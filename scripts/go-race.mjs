// Runs one shard of the native race pass, so CI can spread it across
// runners: `node scripts/go-race.mjs 2/6` runs the second of six shards.
// With --native it runs the same shard's tests without race detection and
// with coverage, the pass `make check` otherwise runs whole (#749): each
// race job runs its share of both. `make test-go` runs both with --local.
//
// Go lists every test, example and fuzz target of every package, and each
// is packed by its recorded durations (go-race-durations.json), race and
// native, into one shard. Packages run side by side but a package's tests
// run one after another, so a shard lasts about as long as its longest
// package's share: each target goes, heaviest first, to the shard where
// its own package has run least so far in either pass (packShards). A
// target without a recorded race duration counts as its package's mean,
// and one without a native duration as nativeShare of its race estimate,
// or its package's native mean when it records 0 s under race (#878).
// Durations decide only how evenly shards end; every shard computes the
// same plan from the same listing,
// so together they run each target exactly once, and a shard checks that
// the tests Go actually ran are the ones it planned.
//
// With --local (#752) it runs both passes on this machine instead, as
// `make test-go` does: each pass is packed into as many shards as the
// machine budgets by default (localPool), and every shard's package shares of
// both passes run from one pool, longest estimate first, so a long
// package's tests run side by side rather than in turn. Each share still
// checks that it ran exactly the tests it planned. The native shares'
// coverage profiles merge into one line a package. --jobs n sets the
// active slots without changing which tests share a cache entry.
//
// With --local --packages "<dir> <dir>" it runs only those packages, both
// passes and every target of each: `make verify-change` runs the packages
// its plan selects this way (#880). A package Go cannot list fails the run.
//
// RACE_TIMINGS=<file> records the listing time, the run time and each
// test's seconds there, in either pass (CI uploads both;
// scripts/go-race-durations.mjs averages runs into the durations file). RACE_DURATIONS=<file> reads
// durations from another file.
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism, tmpdir, totalmem } from "node:os";
import { createHash } from "node:crypto";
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

// Each target's estimated seconds in the native pass: its recorded native
// seconds (the durations file's native map, from the native steps' own
// records, #853), or else nativeShare of its race estimate. A test that
// skips its work under race records about 0 there, yet can be among its
// package's heaviest natively, so a race record of 0 says nothing of its
// native work: without native seconds of its own, such a test takes its
// package's native mean, else the mean of all native seconds, else
// nativeShare of its package's race mean, as if unrecorded. Missing data
// never counts as no work (#878).
export function nativeEstimator(all, durations) {
  const race = estimator(all, durations);
  const native = durations.native ?? {};
  const recorded = (t) =>
    Object.hasOwn(native, t.pkg) && Object.hasOwn(native[t.pkg], t.name)
      ? native[t.pkg][t.name]
      : undefined;
  const mean = (values) =>
    values.length
      ? values.reduce((sum, s) => sum + s, 0) / values.length
      : undefined;
  const packageMeans = new Map(
    Object.entries(native).map(([pkg, tests]) => [
      pkg,
      mean(Object.values(tests)),
    ]),
  );
  const overall = mean(Object.values(native).flatMap(Object.values));
  return {
    parallel: race.parallel,
    time: (t) => {
      const seconds = recorded(t);
      if (seconds !== undefined) return seconds;
      const raceSeconds = race.time(t);
      if (raceSeconds > 0) return raceSeconds * nativeShare;
      return (
        packageMeans.get(t.pkg) ??
        overall ??
        // No Go test is named "", so this is the package's race mean.
        race.time({ pkg: t.pkg, name: "" }) * nativeShare
      );
    },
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

// The targets split into n shards. CI runs each shard's share of both
// passes, the native one in a step of its own, so each target weighs the
// more of its race seconds and its native seconds over nativeShare (a
// native second counting as 1 / nativeShare race seconds). Heaviest first
// (ties by package and name), each goes to the shard where the later of
// its package's two shares, so weighed, would end soonest, then the shard
// with the least weight in all, then the lowest one. Without native
// records the native share is nativeShare of the race share, and the plan
// is the race durations' alone.
export function packShards(all, durations, n) {
  return packTargets(
    all,
    estimator(all, durations),
    n,
    nativeEstimator(all, durations),
  );
}

function packTargets(all, { time, parallel }, n, native) {
  const nativeTime = native ? (t) => native.time(t) / nativeShare : time;
  const weight = (t) => Math.max(time(t), nativeTime(t));
  const shards = Array.from({ length: n }, () => ({
    total: 0,
    chains: new Map(),
    nativeChains: new Map(),
    targets: [],
  }));
  const longest = [...all].sort(
    (a, b) => weight(b) - weight(a) || byTarget(a, b),
  );
  const grow = (chains, t, seconds) =>
    extend(chains.get(t.pkg) ?? emptyChain, seconds, parallel(t));
  for (const t of longest) {
    let best;
    let bestEnd;
    for (const s of shards) {
      const end = Math.max(
        chainSeconds(grow(s.chains, t, time(t)), ciCores),
        chainSeconds(grow(s.nativeChains, t, nativeTime(t)), ciCores),
      );
      if (!best || end < bestEnd || (end === bestEnd && s.total < best.total)) {
        best = s;
        bestEnd = end;
      }
    }
    best.chains.set(t.pkg, grow(best.chains, t, time(t)));
    best.nativeChains.set(t.pkg, grow(best.nativeChains, t, nativeTime(t)));
    best.total += weight(t);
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

// The memory a race-detecting test binary may take locally: CI's runners
// hold four at once in 16 GiB, and physical's largest relief tests come
// near that share under the race detector.
export const localBinaryBytes = 4 * 2 ** 30;

// Local slots: one per core, at most one per localBinaryBytes of memory.
export function localSlots(
  cores = availableParallelism(),
  memory = totalmem(),
) {
  return Math.max(1, Math.min(cores, Math.floor(memory / localBinaryBytes)));
}

// Leave about a quarter of the CPUs for other work (#845). Use the same
// -run patterns and coverage paths when GO_JOBS changes: rebalancing on
// every change of concurrency would throw away the Go test cache.
export function localPool(
  jobs,
  cores = availableParallelism(),
  memory = totalmem(),
) {
  const shards = localSlots(Math.round(cores * 0.75), memory);
  const slots = jobs ?? shards;
  if (!(Number.isInteger(slots) && slots >= 1))
    throw new Error(`--jobs needs a whole number of slots, at least 1`);
  return { slots, shards };
}

// [race, coverage] seconds from the local timing record (#845). A zero
// race time can mean the entire case runs only under coverage. Keep these
// measurements separate from the estimates that decide CI membership.
const localTimes = JSON.parse(
  readFileSync(new URL("./go-local-durations.json", import.meta.url), "utf8"),
);
function localEstimator(all, durations, pass) {
  const fallback = estimator(all, durations);
  const nativeFallback = nativeEstimator(all, durations);
  return {
    parallel: fallback.parallel,
    time: (t) => {
      const pair = localTimes[t.pkg]?.[t.name];
      // The measured package took roughly half its recorded CI race
      // seconds. Put both passes on the CI scale for cross-package order.
      return pair
        ? 2 * pair[pass === "race" ? 0 : 1]
        : (pass === "race" ? fallback : nativeFallback).time(t);
    },
  };
}

// Both passes' runs for the local pool: each pass packed into n shards as
// CI packs it, each shard's share of a package one run, with its estimated
// seconds, longest first.
export function localPlan(race, native, durations, n) {
  const runs = [];
  for (const [pass, all] of [
    ["race", race],
    ["native", native],
  ]) {
    const estimate = localEstimator(all, durations, pass);
    packTargets(all, estimate, n).forEach((targets, k) => {
      for (const [pkg, chain] of chains(targets, estimate))
        runs.push({
          pass,
          shard: k + 1,
          pkg,
          names: targets
            .filter((t) => t.pkg === pkg)
            .map((t) => t.name)
            .sort(),
          seconds: chainSeconds(chain, ciCores),
        });
    });
  }
  return runs.sort(
    (a, b) =>
      b.seconds - a.seconds ||
      order(a.pass, b.pass) ||
      order(a.pkg, b.pkg) ||
      a.shard - b.shard,
  );
}

// Coverage profiles of runs of the same packages merged, block by block: a
// block counts as covered when any run covered it. Each package's covered
// and total statements, as go test -cover counts them.
export function mergeCoverage(profiles) {
  const blocks = new Map();
  for (const profile of profiles)
    for (const line of profile.split("\n")) {
      const m = /^(.+):(\d+\.\d+,\d+\.\d+) (\d+) (\d+)$/.exec(line);
      if (!m) continue;
      const block = `${m[1]}:${m[2]}`;
      const seen = blocks.get(block);
      blocks.set(block, {
        file: m[1],
        statements: Number(m[3]),
        covered: (seen?.covered ?? false) || Number(m[4]) > 0,
      });
    }
  const packages = new Map();
  for (const { file, statements, covered } of blocks.values()) {
    const pkg = file.slice(0, file.lastIndexOf("/"));
    const p = packages.get(pkg) ?? { covered: 0, total: 0 };
    p.total += statements;
    if (covered) p.covered += statements;
    packages.set(pkg, p);
  }
  return packages;
}

// An anchored -run pattern. An empty one would run every test.
export function runPattern(names) {
  if (!names.length)
    throw new Error("A run pattern needs names: no names would run every test");
  return `^(${names.join("|")})$`;
}

// A plan's Go packages (directories of this module) as `go test`
// patterns: each one directory, never a pattern that could widen it
// (`...`) or leave the module.
export function packagePatterns(dirs) {
  if (!dirs.length) throw new Error("--packages needs at least one package");
  return dirs.map((dir) => {
    if (dir === ".") return ".";
    if (
      !/^[\w-]+(?:\/[\w.-]+)*$/.test(dir) ||
      dir
        .split("/")
        .some((part) => part === "." || part === ".." || part.includes("..."))
    )
      throw new Error(`not a package directory of this module: "${dir}"`);
    return `./${dir}`;
  });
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
function runPackage(
  { pkg, names },
  entry,
  children,
  native,
  { profile, quiet } = {},
) {
  const child = spawn(
    "go",
    [
      "test",
      native ? "-cover" : "-race",
      ...(profile ? [`-coverprofile=${profile}`] : []),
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
  const notes = new Map();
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
    if (action === "output" || action === "build-output") {
      lines.push({ test, text: event.Output });
      // A top-level test's last message line: a skip's reason.
      const said = /^\s+\S+\.go:\d+: (.*)$/.exec(
        (event.Output ?? "").trimEnd(),
      );
      if (test && !test.includes("/") && said)
        notes.set(test, said[1].trim().slice(0, 200));
    } else if (!test) {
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
        if (action === "skip")
          (entry.skipped ??= {})[test] = notes.get(test) || "skipped";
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
          ? !quiet && !test && !/^(PASS|=== |coverage: )/.test(text)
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
      // The package's outcome and its failing top-level tests, for the
      // record (a build failure or a plan mismatch fails it with none).
      entry.ok = ok;
      entry.failed = [...failed]
        .map(top)
        .filter((t, i, all) => all.indexOf(t) === i)
        .sort();
      done(ok);
    });
  });
}

// `go test -list .` for every package, building the pass's test binaries,
// which its runs then reuse.
function listTargets(native, patterns = ["./..."]) {
  return new Promise((done, fail) => {
    const child = spawn(
      "go",
      ["test", native ? "-cover" : "-race", "-list", ".", ...patterns],
      { stdio: ["ignore", "pipe", "inherit"] },
    );
    let out = "";
    child.stdout.setEncoding("utf8").on("data", (d) => (out += d));
    child.on("close", (code) =>
      code === 0
        ? done(inventory(out))
        : fail(new Error(`go test -list failed (${code})`)),
    );
  });
}

// Strips the timing record's working state from a package entry.
const recorded = ({ running, parallel, ...entry }) =>
  parallel?.size ? { ...entry, parallel: [...parallel].sort() } : entry;

async function runLocal(args, durations) {
  const at = args.indexOf("--jobs");
  const { slots, shards } = localPool(
    at >= 0 ? Number(args[at + 1]) : undefined,
  );
  const chosen = args.indexOf("--packages");
  const patterns =
    chosen >= 0
      ? packagePatterns((args[chosen + 1] ?? "").split(/\s+/).filter(Boolean))
      : undefined;
  const started = performance.now();
  const [race, native] = await Promise.all([
    listTargets(false, patterns),
    listTargets(true, patterns),
  ]);
  if (!race.length) throw new Error("go test -list found no tests");
  const runs = localPlan(race, native, durations, shards);
  const packages = new Set(race.map((t) => t.pkg)).size;
  console.log(
    `Go race and native passes: ${race.length} and ${native.length} tests in ${packages} packages, ` +
      `${runs.length} runs on ${slots} slots; listing took ${Math.round((performance.now() - started) / 1000)} s`,
  );
  // Profiles at paths fixed by the checkout and the run, so that Go's
  // test cache can answer a run that has not changed.
  const profiles = join(
    tmpdir(),
    `tangent-garden-cover-${createHash("sha256").update(process.cwd()).digest("hex").slice(0, 12)}`,
  );
  mkdirSync(profiles, { recursive: true });
  // Each pass's listed packages: a package a pass's build leaves no tests
  // in owes that pass nothing (make verify-change reads this, #880).
  const listed = (targets) => [...new Set(targets.map((t) => t.pkg))].sort();
  const record = {
    mode: "local",
    slots,
    runSeconds: 0,
    complete: false,
    planned: { race: listed(race), native: listed(native) },
    race: {},
    native: {},
  };
  // Each package's runs left in each pass, and its native profiles.
  const left = new Map();
  for (const r of runs) {
    const k = `${r.pass} ${r.pkg}`;
    left.set(k, (left.get(k) ?? 0) + 1);
  }
  const failed = new Set();
  const seconds = new Map();
  const runStart = performance.now();
  const timings = process.env.RACE_TIMINGS;
  const save = () => {
    record.runSeconds = round((performance.now() - runStart) / 1000);
    if (timings) writeFileSync(timings, JSON.stringify(record, null, 2) + "\n");
  };
  const children = new Set();
  for (const signal of ["SIGINT", "SIGTERM"])
    process.on(signal, () => {
      for (const child of children) child.kill(signal);
      process.exit(signal === "SIGINT" ? 130 : 143);
    });
  const profileOf = (r) =>
    join(profiles, `${r.shard}-${r.pkg.replaceAll("/", "_")}.out`);
  const finish = (r) => {
    const k = `${r.pass} ${r.pkg}`;
    left.set(k, left.get(k) - 1);
    if (left.get(k) > 0 || failed.has(k)) return;
    // The package's last run in this pass: one line for it.
    const took = `${seconds.get(k).toFixed(1)}s`;
    if (r.pass === "race") {
      console.log(`ok  \t${r.pkg}\t${took}\trace`);
      return;
    }
    const shares = runs.filter((x) => x.pass === "native" && x.pkg === r.pkg);
    const merged = mergeCoverage(
      shares.map((x) => {
        try {
          return readFileSync(profileOf(x), "utf8");
        } catch {
          return "";
        }
      }),
    ).get(r.pkg);
    const coverage =
      merged && merged.total
        ? `coverage: ${((100 * merged.covered) / merged.total).toFixed(1)}% of statements`
        : "coverage: [no statements]";
    console.log(`ok  \t${r.pkg}\t${took}\t${coverage}`);
  };
  const queue = [...runs];
  const worker = async () => {
    for (let r; (r = queue.shift());) {
      const pass = record[r.pass];
      const entry = { tests: {}, running: new Map(), parallel: new Set() };
      const native = r.pass === "native";
      const ok = await runPackage(r, entry, children, native, {
        profile: native ? profileOf(r) : undefined,
        quiet: true,
      });
      const k = `${r.pass} ${r.pkg}`;
      if (!ok) failed.add(k);
      seconds.set(k, Math.max(seconds.get(k) ?? 0, entry.seconds ?? 0));
      const kept = (pass[r.pkg] ??= { tests: {} });
      Object.assign(kept.tests, entry.tests);
      if (entry.parallel.size)
        kept.parallel = [
          ...new Set([...(kept.parallel ?? []), ...entry.parallel]),
        ].sort();
      finish(r);
      save();
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(slots, runs.length) }, worker),
  );
  record.complete = true;
  save();
  rmSync(profiles, { recursive: true, force: true });
  console.log(
    `Go race and native passes ran in ${Math.round(record.runSeconds)} s` +
      (failed.size ? `; failed: ${[...failed].sort().join(", ")}` : ""),
  );
  if (failed.size) process.exitCode = 1;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--local")) {
    const durationsPath = process.env.RACE_DURATIONS ?? durationsFile;
    const durations = existsSync(durationsPath)
      ? JSON.parse(readFileSync(durationsPath, "utf8"))
      : {};
    return runLocal(args, durations);
  }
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
  const estimate = (native ? nativeEstimator : estimator)(all, durations);
  const mine = packShards(all, durations, n)[k - 1];
  const runs = packageRuns(mine, estimate);
  const slots = availableParallelism();
  const predicted = shardSeconds(mine, estimate, slots);
  const unseen = mine.filter(({ pkg, name }) =>
    native
      ? durations.native?.[pkg]?.[name] === undefined
      : durations.serial?.[pkg]?.[name] === undefined &&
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
        const { running, parallel, failed, ok, ...entry } = e;
        if (parallel.size) entry.parallel = [...parallel].sort();
        if (ok !== undefined) entry.ok = ok;
        if (ok === false) entry.failed = failed;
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
