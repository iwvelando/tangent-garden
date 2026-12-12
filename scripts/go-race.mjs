// Runs one shard of the native race pass, so CI can spread it across
// runners: `node scripts/go-race.mjs 2/6` runs the second of six shards.
// With --native it runs the same shard's tests without race detection and
// with coverage, the pass `make check` otherwise runs whole (#749): each
// race job runs its share of both. `make test-go` runs both unsharded.
//
// Go lists every test, example and fuzz target of every package, and each
// is packed by its recorded duration (go-race-durations.json) into one
// shard. Packages run side by side but a package's tests run one after
// another, so a shard lasts about as long as its longest package's share:
// each target goes, longest first, to the shard where its own package has
// run least so far. A target without a recorded duration counts as its
// package's mean. Every shard computes the same plan from the same listing,
// so together they run each target exactly once, and a shard checks that
// the tests Go actually ran are the ones it planned.
//
// RACE_TIMINGS=<file> records the listing time, the run time and each
// test's seconds there (CI uploads it; scripts/go-race-durations.mjs
// averages runs into the durations file). RACE_DURATIONS=<file> reads
// durations from another file.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export const durationsFile = join(
  dirname(fileURLToPath(import.meta.url)),
  "go-race-durations.json",
);

export function parseShard(spec) {
  const match = /^(\d+)\/(\d+)$/.exec(spec ?? "");
  const [k, n] = match ? [Number(match[1]), Number(match[2])] : [0, 0];
  if (!(n >= 1 && k >= 1 && k <= n))
    throw new Error(`The shard must be k/n with 1 ≤ k ≤ n, not "${spec}"`);
  return [k, n];
}

const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const byTarget = (a, b) => order(a.pkg, b.pkg) || order(a.name, b.name);

// `go test -list .` prints each package's names and then its status line
// (ok, ?, or FAIL and the package). Benchmarks are left out: -run never
// starts them. Go lists only the examples it runs, those with output.
export function inventory(listing) {
  const found = new Map();
  let pending = [];
  for (const line of listing.split("\n")) {
    if (/^(Test|Example|Fuzz)\w*$/.test(line)) {
      pending.push(line);
      continue;
    }
    const status = /^(?:ok|\?|FAIL)\s+(\S+)/.exec(line);
    if (!status) continue;
    for (const name of pending)
      found.set(`${status[1]} ${name}`, { pkg: status[1], name });
    pending = [];
  }
  if (pending.length)
    throw new Error(`go test -list printed ${pending[0]} under no package`);
  return [...found.values()].sort(byTarget);
}

// The share of a test's race time it takes natively, for a native shard's
// estimate: physical, the package that sets the shards' length, took 474
// to 912 s in a whole native pass on CI's runners (#749), against 3,795 s
// recorded under race; the other long packages take less of theirs.
export const nativeShare = 0.25;

// The cores of CI's runners. Plans use this whatever machine computes them,
// so a shard reproduced locally runs the tests it runs on CI.
export const ciCores = 4;

// Each target's estimated seconds and whether it runs in parallel. A
// target's seconds are its recorded duration, or else the mean of its
// package's recorded targets, or of all recorded targets for a package with
// none; an unrecorded target runs in turn. The durations file holds
// { serial: { package: { test: seconds } }, parallel: { ... } }. Durations
// of names Go no longer lists count for none.
export function estimator(all, durations) {
  const find = (group, { pkg, name }) => {
    const packages = durations[group] ?? {};
    return Object.hasOwn(packages, pkg) && Object.hasOwn(packages[pkg], name)
      ? packages[pkg][name]
      : undefined;
  };
  const recorded = (t) => find("serial", t) ?? find("parallel", t);
  const sum = new Map();
  const count = new Map();
  let total = 0;
  let known = 0;
  for (const t of all) {
    const s = recorded(t);
    if (s === undefined) continue;
    sum.set(t.pkg, (sum.get(t.pkg) ?? 0) + s);
    count.set(t.pkg, (count.get(t.pkg) ?? 0) + 1);
    total += s;
    known++;
  }
  const overall = known ? total / known : 1;
  return {
    time: (t) =>
      recorded(t) ??
      (count.has(t.pkg) ? sum.get(t.pkg) / count.get(t.pkg) : overall),
    parallel: (t) => find("parallel", t) !== undefined,
  };
}

// A package's share of a shard. Go runs its tests in turn, then its
// parallel tests together, as many at once as there are cores: together
// they take their longest or their total over the cores, whichever is more.
const emptyChain = { serial: 0, longest: 0, sum: 0 };
const extend = (chain, seconds, parallel) =>
  parallel
    ? {
        ...chain,
        longest: Math.max(chain.longest, seconds),
        sum: chain.sum + seconds,
      }
    : { ...chain, serial: chain.serial + seconds };
const chainSeconds = ({ serial, longest, sum }, cores) =>
  serial + Math.max(longest, sum / cores);

function chains(targets, { time, parallel }) {
  const byPackage = new Map();
  for (const t of targets)
    byPackage.set(
      t.pkg,
      extend(byPackage.get(t.pkg) ?? emptyChain, time(t), parallel(t)),
    );
  return byPackage;
}

// The targets split into n shards. Longest first (ties by package and
// name), each goes to the shard where its package's share would end
// soonest, then the shard with the least time in all, then the lowest one.
export function packShards(all, durations, n) {
  const estimate = estimator(all, durations);
  const { time, parallel } = estimate;
  const shards = Array.from({ length: n }, () => ({
    total: 0,
    chains: new Map(),
    targets: [],
  }));
  const longest = [...all].sort((a, b) => time(b) - time(a) || byTarget(a, b));
  for (const t of longest) {
    let best;
    let bestEnd;
    for (const s of shards) {
      const chain = extend(
        s.chains.get(t.pkg) ?? emptyChain,
        time(t),
        parallel(t),
      );
      const end = chainSeconds(chain, ciCores);
      if (!best || end < bestEnd || (end === bestEnd && s.total < best.total)) {
        best = s;
        bestEnd = end;
      }
    }
    best.chains.set(
      t.pkg,
      extend(best.chains.get(t.pkg) ?? emptyChain, time(t), parallel(t)),
    );
    best.total += time(t);
    best.targets.push(t);
  }
  return shards.map((s) => s.targets.sort(byTarget));
}

// A shard's packages with their names, longest share first (the order the
// shard starts them in), ties by package.
export function packageRuns(targets, estimate) {
  return [...chains(targets, estimate)]
    .map(([pkg, chain]) => ({ pkg, seconds: chainSeconds(chain, ciCores) }))
    .sort((a, b) => b.seconds - a.seconds || order(a.pkg, b.pkg))
    .map(({ pkg }) => ({
      pkg,
      names: targets
        .filter((t) => t.pkg === pkg)
        .map((t) => t.name)
        .sort(),
    }));
}

// A shard's estimated seconds on `cores` cores: its packages' shares,
// longest first, each started on the first free core, as the shard runs
// them.
export function shardSeconds(targets, estimate, cores) {
  const slots = new Array(cores).fill(0);
  const shares = [...chains(targets, estimate).values()]
    .map((chain) => chainSeconds(chain, cores))
    .sort((a, b) => b - a);
  for (const seconds of shares) {
    const free = slots.indexOf(Math.min(...slots));
    slots[free] += seconds;
  }
  return Math.max(0, ...slots);
}

// An anchored -run pattern. An empty one would run every test.
export function runPattern(names) {
  if (!names.length)
    throw new Error("A run pattern needs names: no names would run every test");
  return `^(${names.join("|")})$`;
}

export function checkRan(planned, ran) {
  const p = new Set(planned);
  const r = new Set(ran);
  return {
    missing: [...p].filter((name) => !r.has(name)).sort(),
    extra: [...r].filter((name) => !p.has(name)).sort(),
  };
}

const round = (s) => Math.round(s * 100) / 100;
// The seconds a test has run by `now` (ms), less the time it was paused.
const active = ({ start, paused, since }, now) =>
  (now - start - paused - (since === null ? 0 : now - since)) / 1000;
const top = (test) => test.split("/")[0];

// Runs one package's share and prints what `go test` would without -v: the
// package's result line, and the output of each failing test. Its tests'
// seconds go into `entry` as they finish.
function runPackage({ pkg, names }, entry, children, native) {
  const child = spawn(
    "go",
    [
      "test",
      native ? "-cover" : "-race",
      "-json",
      "-timeout",
      "20m",
      "-run",
      runPattern(names),
      pkg,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  children.add(child);
  const lines = [];
  const failed = new Set();
  const ran = new Set();
  entry.running = new Map();
  createInterface({ input: child.stdout }).on("line", (line) => {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      lines.push({ text: `${line}\n` });
      return;
    }
    const { Action: action, Test: test } = event;
    if (action === "output" || action === "build-output")
      lines.push({ test, text: event.Output });
    else if (!test) {
      if (["pass", "fail", "skip"].includes(action))
        entry.seconds = event.Elapsed;
    } else if (!test.includes("/")) {
      // A test's seconds run from its start to its end, less any time it
      // spent paused as a parallel test. Go's Elapsed would leave out the
      // time a test waits for its own parallel subtests.
      const at = Date.parse(event.Time);
      const span = entry.running.get(test);
      if (action === "run") {
        ran.add(test);
        entry.running.set(test, { start: at, paused: 0, since: null });
      } else if (!span) return;
      else if (action === "pause") {
        span.since = at;
        entry.parallel.add(test);
      } else if (action === "cont" && span.since !== null) {
        span.paused += at - span.since;
        span.since = null;
      } else if (["pass", "fail", "skip"].includes(action)) {
        entry.tests[test] = round(active(span, at));
        entry.running.delete(test);
        if (action === "fail") failed.add(test);
      }
    }
  });
  return new Promise((done) => {
    child.on("close", (code) => {
      children.delete(child);
      entry.running.clear();
      let ok = code === 0;
      const shown = lines.filter(({ test, text }) =>
        ok
          ? !test && !/^(PASS|=== |coverage: )/.test(text)
          : (!test || failed.has(top(test))) && !text.startsWith("=== "),
      );
      if (ok) {
        const { missing, extra } = checkRan(names, ran);
        if (missing.length || extra.length) {
          ok = false;
          shown.push({
            text:
              `${pkg}: the tests run differ from the plan` +
              (missing.length ? `; not run: ${missing.join(" ")}` : "") +
              (extra.length ? `; not planned: ${extra.join(" ")}` : "") +
              "\n",
          });
        }
      }
      process.stdout.write(shown.map(({ text }) => text).join(""));
      done(ok);
    });
  });
}

async function main() {
  const args = process.argv.slice(2);
  const native = args.includes("--native");
  const [k, n] = parseShard(args.find((a) => !a.startsWith("--")));
  const pass = native ? "Native" : "Race";
  const durationsPath = process.env.RACE_DURATIONS ?? durationsFile;
  const durations = existsSync(durationsPath)
    ? JSON.parse(readFileSync(durationsPath, "utf8"))
    : {};
  const started = performance.now();
  // Listing builds the test binaries the run then reuses.
  const listing = execFileSync(
    "go",
    ["test", native ? "-cover" : "-race", "-list", ".", "./..."],
    {
      encoding: "utf8",
      maxBuffer: 1 << 24,
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  const listSeconds = (performance.now() - started) / 1000;
  const all = inventory(listing);
  if (!all.length) throw new Error("go test -list found no tests");
  const estimate = estimator(all, durations);
  const mine = packShards(all, durations, n)[k - 1];
  const runs = packageRuns(mine, estimate);
  const slots = availableParallelism();
  const predicted =
    shardSeconds(mine, estimate, slots) * (native ? nativeShare : 1);
  const unseen = mine.filter(
    ({ pkg, name }) =>
      durations.serial?.[pkg]?.[name] === undefined &&
      durations.parallel?.[pkg]?.[name] === undefined,
  ).length;
  console.log(
    `${pass} shard ${k}/${n}: ${mine.length} of ${all.length} tests in ${runs.length} packages, ` +
      `about ${Math.round(predicted)} s on ${slots} cores` +
      (unseen ? ` (${unseen} with no recorded duration)` : "") +
      `; listing took ${Math.round(listSeconds)} s`,
  );

  const record = {
    shard: `${k}/${n}`,
    mode: native ? "native" : "race",
    go: execFileSync("go", ["env", "GOVERSION"], { encoding: "utf8" }).trim(),
    cores: slots,
    listSeconds: round(listSeconds),
    predictedSeconds: round(predicted),
    runSeconds: 0,
    complete: false,
    packages: {},
  };
  const runStart = performance.now();
  const timings = process.env.RACE_TIMINGS;
  // Written as packages finish and every half minute, so a shard stopped at
  // its time limit still leaves what it measured; a test cut off is
  // recorded with the seconds it had run.
  const save = () => {
    const now = performance.now();
    record.runSeconds = round((now - runStart) / 1000);
    if (!timings) return;
    const packages = Object.fromEntries(
      Object.entries(record.packages).map(([pkg, e]) => {
        const { running, parallel, ...entry } = e;
        if (parallel.size) entry.parallel = [...parallel].sort();
        const unfinished = Object.fromEntries(
          [...running].map(([name, span]) => [
            name,
            round(active(span, Date.now())),
          ]),
        );
        return [
          pkg,
          Object.keys(unfinished).length ? { ...entry, unfinished } : entry,
        ];
      }),
    );
    writeFileSync(
      timings,
      JSON.stringify({ ...record, packages }, null, 2) + "\n",
    );
  };
  const children = new Set();
  for (const signal of ["SIGINT", "SIGTERM"])
    process.on(signal, () => {
      save();
      for (const child of children) child.kill(signal);
      process.exit(signal === "SIGINT" ? 130 : 143);
    });
  const timer = setInterval(save, 30_000).unref();

  const queue = [...runs];
  let ok = true;
  const worker = async () => {
    for (let run; (run = queue.shift());) {
      const entry = (record.packages[run.pkg] = {
        tests: {},
        running: new Map(),
        parallel: new Set(),
      });
      if (!(await runPackage(run, entry, children, native))) ok = false;
      save();
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(slots, runs.length) }, worker),
  );
  clearInterval(timer);
  record.complete = true;
  save();
  console.log(
    runs.length
      ? `${pass} shard ${k}/${n} ran in ${Math.round(record.runSeconds)} s`
      : `${pass} shard ${k}/${n} has no tests to run`,
  );
  if (!ok) process.exitCode = 1;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
