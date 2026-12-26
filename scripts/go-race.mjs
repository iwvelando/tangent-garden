// Runs one shard of the native race pass, so CI can spread it across
// runners: `node scripts/go-race.mjs 2/6` runs the second of six shards.
// With --native it runs the same shard's tests without race detection, the
// pass `make check` otherwise runs whole (#749): each race job runs its
// share of both. `make test-go` runs both with --local. The native pass
// builds without coverage instrumentation, which nothing read and which
// made it 1.09 to 1.21 times as long (#886, #887); --native --cover adds it back for
// one shard on request (`make test-go-cover COVER_SHARD=k/n`).
//
// Go lists every test, example and fuzz target of every package, and each
// is packed by its recorded durations (go-race-durations.json), race and
// native, into one shard. Under race, packages run side by side but a
// package's tests run one after another, so a shard lasts about as long as
// its longest package's share. A native share is spread over the cores: a
// package longer than an even part of it runs as several processes
// (packageRuns, #853). Each target goes, heaviest first, to the shard
// where the later of the two would end soonest (packShards). A
// target without a recorded race duration counts as its package's mean,
// and one without a native duration as nativeShare of its race estimate,
// or its package's native mean when it records 0 s under race (#878).
// Durations decide only how evenly shards end; every shard computes the
// same plan from the same listing,
// so together they run each target exactly once natively, and once under
// race unless the record scripts/go-race-exempt.json exempts it and the
// guard (scripts/raceguard) proves the exemption from the source on this
// run (#888). A package's top-level parallel tests are placed together. A
// shard checks that the tests Go actually ran are the ones it planned.
//
// With --local (#752) it runs both passes on this machine instead, as
// `make test-go` does: each pass is packed into as many shards as the
// machine budgets by default (localPool), and every shard's package shares of
// both passes run from one pool, longest estimate first, so a long
// package's tests run side by side rather than in turn. Each share still
// checks that it ran exactly the tests it planned. --jobs n sets the
// active slots without changing which tests share a cache entry.
//
// With --local --packages "<dir> <dir>" it runs only those packages, both
// passes and every target of each: `make verify-change` runs the packages
// its plan selects this way (#880). A package Go cannot list fails the run,
// and so does an entry of the record the guard cannot prove, whichever
// package it is of (#919).
//
// RACE_TIMINGS=<file> records the listing time, the run time and each
// test's seconds there, in either pass (CI uploads both;
// scripts/go-race-durations.mjs averages runs into the durations file). RACE_DURATIONS=<file> reads
// durations from another file.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism, totalmem } from "node:os";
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
// starts them. Go lists only the examples it runs, those with output. A
// Go name is Unicode letters, digits and underscores: JavaScript's \w is
// ASCII alone, even with the u flag, and once dropped TestΔ from both
// passes (#888).
export function inventory(listing) {
  const found = new Map();
  let pending = [];
  for (const line of listing.split("\n")) {
    if (/^(Test|Example|Fuzz)[\p{L}\p{Nd}_]*$/u.test(line)) {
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

// Go's listing against the guard's own reading of the test files
// (scripts/raceguard): each package must name the same targets, so a
// target the listing's parser drops, or one the guard cannot see, stops
// the pass instead of going unrun or unproved.
export function checkDiscovery(listed, report, pass = "race") {
  const byPkg = new Map();
  for (const t of listed) {
    if (!byPkg.has(t.pkg)) byPkg.set(t.pkg, new Set());
    byPkg.get(t.pkg).add(t.name);
  }
  const pkgs = new Set([...byPkg.keys(), ...Object.keys(report.packages)]);
  const problems = [];
  for (const pkg of [...pkgs].sort()) {
    const names = byPkg.get(pkg) ?? new Set();
    const p = report.packages[pkg];
    const source = new Set(
      (pass === "native" ? p?.nativeTargets : p?.targets) ?? [],
    );
    const listedOnly = [...names].filter((n) => !source.has(n)).sort();
    const sourceOnly = [...source].filter((n) => !names.has(n)).sort();
    if (listedOnly.length || sourceOnly.length)
      problems.push(
        `${pkg}: the ${pass === "native" ? "native " : ""}listing and the test files differ` +
          (listedOnly.length ? `; listed only: ${listedOnly.join(" ")}` : "") +
          (sourceOnly.length
            ? `; in the test files only: ${sourceOnly.join(" ")}`
            : ""),
      );
  }
  if (problems.length) throw new Error(problems.join("\n"));
}

// The plan's inputs from the guard's report: the targets that run in the
// native pass alone, and each package's top-level parallel group, which
// runs in one race invocation. Recorded durations decide neither.
export function planFromGuard(report) {
  const exempt = new Set();
  const groups = new Map();
  for (const [pkg, p] of Object.entries(report.packages)) {
    for (const name of p.exempt ?? []) exempt.add(`${pkg} ${name}`);
    if (p.parallel?.length) groups.set(pkg, new Set(p.parallel));
  }
  return { exempt, groups };
}

const isExempt = (plan, t) => plan?.exempt.has(`${t.pkg} ${t.name}`) ?? false;
const inGroup = (plan, t) => plan?.groups.get(t.pkg)?.has(t.name) ?? false;

// A shard's targets that run under race: all but the exempt.
export function raceShare(targets, plan) {
  return targets.filter((t) => !isExempt(plan, t));
}

// The top-level tests that paused for t.Parallel outside the package's
// planned group: tests Go overlaps, that could have been placed apart.
export function strayParallel(pkg, paused, plan) {
  const group = plan?.groups.get(pkg) ?? new Set();
  return [...paused].filter((name) => !group.has(name)).sort();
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
export function estimator(all, durations, plan) {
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
    // An exempt target's race seconds are stale: it no longer runs there.
    if (s === undefined || isExempt(plan, t)) continue;
    sum.set(t.pkg, (sum.get(t.pkg) ?? 0) + s);
    count.set(t.pkg, (count.get(t.pkg) ?? 0) + 1);
    total += s;
    known++;
  }
  const overall = known ? total / known : 1;
  return {
    time: (t) =>
      isExempt(plan, t)
        ? 0
        : (recorded(t) ??
          (count.has(t.pkg) ? sum.get(t.pkg) / count.get(t.pkg) : overall)),
    parallel: (t) => inGroup(plan, t) || find("parallel", t) !== undefined,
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
export function nativeEstimator(all, durations, plan) {
  const race = estimator(all, durations, plan);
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
    // Native shares run a long package as several processes (packageRuns).
    split: true,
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

// A native second's weight against a race second when a shard's two shares
// are compared: the race step's limit is about twice the native step's.
const nativeWeight = 2;

// The targets split into n shards. CI runs each shard's share of both
// passes, the native one in a step of its own, so a shard ends, for
// placing, at its race share's end or at nativeWeight times its native
// share's, whichever is later. Heaviest first (ties by package and name),
// each target goes to the shard that would then end soonest, then the one
// with the least weight in all, then the lowest one. Without native
// records the native share is nativeShare of the race share, and the plan
// is the race durations' alone.
//
// With a plan from the guard, an exempt target weighs only its native
// seconds, and a package's top-level parallel group is placed as one unit,
// so Go can overlap all of it in one race invocation.
export function packShards(all, durations, n, plan) {
  return packTargets(
    all,
    estimator(all, durations, plan),
    n,
    nativeEstimator(all, durations, plan),
    plan,
  );
}

// The units packing places: each package's parallel group together, and
// every other target alone.
function units(all, plan) {
  const out = [];
  const groups = new Map();
  for (const t of [...all].sort(byTarget)) {
    if (!inGroup(plan, t)) {
      out.push([t]);
      continue;
    }
    if (!groups.has(t.pkg)) {
      groups.set(t.pkg, []);
      out.push(groups.get(t.pkg));
    }
    groups.get(t.pkg).push(t);
  }
  return out;
}

// Without `native` (the local pool, whose passes are packed apart) a shard
// ends with the placed package's own share, a run of its own.
function packTargets(all, { time, parallel }, n, native, plan) {
  const grow = (chain, unit, seconds) =>
    unit.reduce(
      (c, t) => extend(c, seconds(t), parallel(t)),
      chain ?? emptyChain,
    );
  const alone = (unit, seconds) =>
    chainSeconds(grow(emptyChain, unit, seconds), ciCores);
  const work = (unit, seconds) => unit.reduce((sum, t) => sum + seconds(t), 0);
  const shards = Array.from({ length: n }, () => ({
    total: 0,
    chains: new Map(),
    // Each pass's work in all, and the native pass's longest unit.
    race: 0,
    native: 0,
    longest: 0,
    targets: [],
  }));
  const items = units(all, plan).map((unit) => {
    const raceAlone = alone(unit, time);
    const nativeAlone = native ? alone(unit, native.time) : 0;
    return {
      unit,
      race: work(unit, time),
      native: native ? work(unit, native.time) : 0,
      nativeAlone,
      w: Math.max(raceAlone, nativeWeight * nativeAlone),
    };
  });
  // The package's race tests run in turn, its native tests over the cores.
  const end = (s, item) => {
    const chain = chainSeconds(
      grow(s.chains.get(item.unit[0].pkg), item.unit, time),
      ciCores,
    );
    if (!native) return chain;
    return Math.max(
      chain,
      (s.race + item.race) / ciCores,
      nativeWeight * Math.max(s.longest, item.nativeAlone),
      (nativeWeight * (s.native + item.native)) / ciCores,
    );
  };
  items.sort((a, b) => b.w - a.w || byTarget(a.unit[0], b.unit[0]));
  for (const item of items) {
    let best;
    let bestEnd;
    for (const s of shards) {
      const at = end(s, item);
      if (!best || at < bestEnd || (at === bestEnd && s.total < best.total)) {
        best = s;
        bestEnd = at;
      }
    }
    const { pkg } = item.unit[0];
    best.chains.set(pkg, grow(best.chains.get(pkg), item.unit, time));
    best.race += item.race;
    best.native += item.native;
    best.longest = Math.max(best.longest, item.nativeAlone);
    best.total += item.w;
    best.targets.push(...item.unit);
  }
  return shards.map((s) => s.targets.sort(byTarget));
}

// A shard's `go test` runs, longest first (the order the shard starts them
// in), ties by package. Under race, one a package: its long tests run
// parallel subtests, which already spread, and one binary has taken 3.5 GB.
//
// An estimate that splits (the native pass's) spreads the shard's work over
// CI's cores instead: a package longer than an even part of it is dealt out
// test by test, its parallel tests staying together, and what lands on one
// core is one run. In a single run, physical's native tests took as long as
// the whole step while the runner's other cores stood idle (#853).
export function packageRuns(targets, estimate) {
  return timedRuns(targets, estimate, ciCores).map(({ pkg, names }) => ({
    pkg,
    names,
  }));
}

function timedRuns(targets, estimate, cores) {
  const seconds = (unit) =>
    chainSeconds(chains(unit, estimate).get(unit[0].pkg), cores);
  const byPackage = new Map();
  for (const t of [...targets].sort(byTarget))
    byPackage.set(t.pkg, [...(byPackage.get(t.pkg) ?? []), t]);
  const whole = [...byPackage.values()];
  const runs = estimate.split ? spread(whole, estimate) : whole;
  return runs
    .map((unit) => ({
      pkg: unit[0].pkg,
      names: unit.map((t) => t.name).sort(),
      seconds: seconds(unit),
    }))
    .sort((a, b) => b.seconds - a.seconds || order(a.pkg, b.pkg));
}

// Packages dealt over CI's cores: each core's share of each is one run.
function spread(whole, { time, parallel }) {
  const work = (unit) => unit.reduce((sum, t) => sum + time(t), 0);
  const even = whole.reduce((sum, unit) => sum + work(unit), 0) / ciCores;
  const items = whole.flatMap((unit) => {
    if (work(unit) <= even) return [unit];
    const group = unit.filter(parallel);
    return [
      ...(group.length ? [group] : []),
      ...unit.filter((t) => !parallel(t)).map((t) => [t]),
    ];
  });
  const cores = Array.from({ length: ciCores }, () => ({
    seconds: 0,
    runs: new Map(),
  }));
  for (const item of items
    .map((unit) => ({ unit, w: work(unit) }))
    .sort((a, b) => b.w - a.w || byTarget(a.unit[0], b.unit[0]))) {
    const { pkg } = item.unit[0];
    const core = cores.reduce((a, b) => (b.seconds < a.seconds ? b : a));
    core.seconds += item.w;
    core.runs.set(pkg, [...(core.runs.get(pkg) ?? []), ...item.unit]);
  }
  return cores.flatMap((core) => [...core.runs.values()]);
}

// A shard's estimated seconds on `cores` cores: its runs, longest first,
// each started on the first free core, as the shard runs them. A split
// share takes no less than all its work over the cores: a parallel group
// holds more than the one it started on.
export function shardSeconds(targets, estimate, cores) {
  const slots = new Array(cores).fill(0);
  for (const { seconds } of timedRuns(targets, estimate, cores)) {
    const free = slots.indexOf(Math.min(...slots));
    slots[free] += seconds;
  }
  const work = estimate.split
    ? targets.reduce((sum, t) => sum + estimate.time(t), 0) / cores
    : 0;
  return Math.max(work, ...slots);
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
// -run patterns when GO_JOBS changes: rebalancing on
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

// [race, native] seconds from the local timing record (#845), measured
// while the native pass still built with coverage, so its native seconds
// run a little long (#887). A zero race time can mean the entire case runs
// only natively. Keep these measurements separate from the estimates that
// decide CI membership.
const localTimes = JSON.parse(
  readFileSync(new URL("./go-local-durations.json", import.meta.url), "utf8"),
);
function localEstimator(all, durations, pass, plan) {
  const fallback = estimator(all, durations, plan);
  const nativeFallback = nativeEstimator(all, durations, plan);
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
export function localPlan(race, native, durations, n, plan) {
  const runs = [];
  for (const [pass, all] of [
    ["race", raceShare(race, plan)],
    ["native", native],
  ]) {
    const estimate = localEstimator(all, durations, pass, plan);
    packTargets(all, estimate, n, undefined, plan).forEach((targets, k) => {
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

// Each pass's build flags: race detection, or none for the native pass.
// Coverage instruments the native build only on request (#887): nothing
// read the routine pass's percentages, and the counters made it 1.09 to
// 1.21 times as long (#886). Listing builds with the same flags as the runs, so
// the runs reuse its test binaries.
export function buildFlags(native, cover = false) {
  if (cover && !native)
    throw new Error(
      "--cover needs --native: the race pass never measures coverage",
    );
  return native ? (cover ? ["-cover"] : []) : ["-race"];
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
  { cover, quiet, plan } = {},
) {
  const child = spawn(
    "go",
    [
      "test",
      ...buildFlags(native, cover),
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
      // A test Go overlapped with others that was planned apart from its
      // package's parallel group: races between them could go unseen.
      const stray = strayParallel(pkg, entry.parallel, plan);
      if (stray.length) {
        ok = false;
        shown.push({
          text: `${pkg}: ${stray.join(" ")} ran in parallel but was planned outside the package's parallel group; scripts/raceguard did not see how it reaches t.Parallel\n`,
        });
      }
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
      ["test", ...buildFlags(native), "-list", ".", ...patterns],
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

// The guard's report for the patterns (scripts/raceguard): it proves the
// recorded exemptions from current source, finds each package's parallel
// group, and reads each pass's targets from the test files. Any problem
// stops the pass before it runs anything. `--exempt <file>` reads the
// record from another file, for the runner's own tests: an argument, never
// the environment, so nothing an outer command leaves set can change which
// targets a verification runs under race (#888 review).
export const exemptFile = join(
  dirname(fileURLToPath(import.meta.url)),
  "go-race-exempt.json",
);
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function runGuard(patterns, record = exemptFile) {
  return new Promise((done, fail) => {
    const child = spawn("go", guardArgs(patterns, record), {
      cwd: repoRoot,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8").on("data", (d) => (out += d));
    child.stderr.setEncoding("utf8").on("data", (d) => (err += d));
    child.on("close", (code) =>
      code === 0
        ? done(JSON.parse(out))
        : fail(
            new Error(
              `scripts/raceguard refused the plan:\n${(err || out).trim()}`,
            ),
          ),
    );
  });
}

function guardArgs(patterns, record) {
  return [
    "run",
    "./scripts/raceguard",
    "-C",
    process.cwd(),
    "-record",
    resolve(record),
    ...(patterns ?? []),
  ];
}

// The record `--exempt <file>` names, else the repository's.
function recordArg(args) {
  const at = args.indexOf("--exempt");
  if (at < 0) return exemptFile;
  if (!args[at + 1]) throw new Error("--exempt needs a file");
  return args[at + 1];
}

// The plan's exemptions and groups by package, for the timing records.
function planRecord(plan) {
  const exempt = {};
  for (const k of [...plan.exempt].sort()) {
    const i = k.indexOf(" ");
    (exempt[k.slice(0, i)] ??= []).push(k.slice(i + 1));
  }
  const groups = Object.fromEntries(
    [...plan.groups].sort().map(([pkg, names]) => [pkg, [...names].sort()]),
  );
  return { exempt, groups };
}

// Strips the timing record's working state from a package entry.
const recorded = ({ running, parallel, ...entry }) =>
  parallel?.size ? { ...entry, parallel: [...parallel].sort() } : entry;

// One package's entry in a shard's record, from the runs of it that have
// started, out of `count`: their tests together, the seconds of the longest,
// and an outcome once every run has one, or as soon as one fails. A test
// still running is recorded with the seconds it had run by `now` (ms).
export function mergeRuns(entries, planned, count, now = Date.now()) {
  const out = { tests: {}, planned };
  const parallel = new Set();
  const failed = new Set();
  const skipped = {};
  const unfinished = {};
  for (const e of entries) {
    Object.assign(out.tests, e.tests);
    Object.assign(skipped, e.skipped);
    for (const name of e.parallel) parallel.add(name);
    for (const name of e.failed ?? []) failed.add(name);
    for (const [name, span] of e.running)
      unfinished[name] = round(active(span, now));
    if (e.seconds !== undefined)
      out.seconds = Math.max(out.seconds ?? 0, e.seconds);
  }
  if (Object.keys(skipped).length) out.skipped = skipped;
  if (parallel.size) out.parallel = [...parallel].sort();
  if (entries.some((e) => e.ok === false)) {
    out.ok = false;
    out.failed = [...failed].sort();
  } else if (entries.length === count && entries.every((e) => e.ok))
    out.ok = true;
  if (Object.keys(unfinished).length) out.unfinished = unfinished;
  return out;
}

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
  // Given packages, the guard proves only their entries of the record, so
  // it also reads the whole module: an entry that no longer holds anywhere
  // stops this run as it would a whole one (#919). It takes a few seconds.
  const [race, native, report] = await Promise.all([
    listTargets(false, patterns),
    listTargets(true, patterns),
    runGuard(patterns, recordArg(args)),
    patterns && runGuard(undefined, recordArg(args)),
  ]);
  if (!race.length) throw new Error("go test -list found no tests");
  checkDiscovery(race, report, "race");
  checkDiscovery(native, report, "native");
  const plan = planFromGuard(report);
  const runs = localPlan(race, native, durations, shards, plan);
  const packages = new Set(race.map((t) => t.pkg)).size;
  const exempt = race.length - raceShare(race, plan).length;
  console.log(
    `Go race and native passes: ${race.length - exempt} and ${native.length} tests in ${packages} packages` +
      (exempt
        ? ` (${exempt} run natively only, scripts/go-race-exempt.json)`
        : "") +
      `, ${runs.length} runs on ${slots} slots; listing took ${Math.round((performance.now() - started) / 1000)} s`,
  );
  // Each pass's listed packages: a package a pass's build leaves no tests
  // in owes that pass nothing (make verify-change reads this, #880).
  const listed = (targets) => [...new Set(targets.map((t) => t.pkg))].sort();
  const record = {
    mode: "local",
    slots,
    runSeconds: 0,
    complete: false,
    planned: { race: listed(race), native: listed(native) },
    plan: planRecord(plan),
    race: {},
    native: {},
  };
  // The race pass's exempt targets, named where its results go: what it
  // did not run by design, apart from what it ran or skipped.
  // What each package owes each pass is named too (`planned`), so a reader
  // can tell a package that ran everything due from one cut short.
  for (const t of race)
    if (!raceShare([t], plan).length)
      ((record.race[t.pkg] ??= { tests: {}, planned: [] }).exempt ??= []).push(
        t.name,
      );
  // Each package's runs left in each pass.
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
  const finish = (r) => {
    const k = `${r.pass} ${r.pkg}`;
    left.set(k, left.get(k) - 1);
    if (left.get(k) > 0 || failed.has(k)) return;
    // The package's last run in this pass: one line for it.
    console.log(`ok  \t${r.pkg}\t${seconds.get(k).toFixed(1)}s\t${r.pass}`);
  };
  const queue = [...runs];
  const worker = async () => {
    for (let r; (r = queue.shift());) {
      const pass = record[r.pass];
      const entry = { tests: {}, running: new Map(), parallel: new Set() };
      const ok = await runPackage(r, entry, children, r.pass === "native", {
        quiet: true,
        plan,
      });
      const k = `${r.pass} ${r.pkg}`;
      if (!ok) failed.add(k);
      seconds.set(k, Math.max(seconds.get(k) ?? 0, entry.seconds ?? 0));
      const kept = (pass[r.pkg] ??= { tests: {} });
      Object.assign(kept.tests, entry.tests);
      // The package's outcome over its runs: what was due, whether every run
      // passed, and which tests failed or skipped.
      kept.planned = [...new Set([...(kept.planned ?? []), ...r.names])].sort();
      kept.ok = (kept.ok ?? true) && ok;
      if (entry.failed?.length)
        kept.failed = [
          ...new Set([...(kept.failed ?? []), ...entry.failed]),
        ].sort();
      if (entry.skipped) kept.skipped = { ...kept.skipped, ...entry.skipped };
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
  console.log(
    `Go race and native passes ran in ${Math.round(record.runSeconds)} s` +
      (failed.size ? `; failed: ${[...failed].sort().join(", ")}` : ""),
  );
  if (failed.size) process.exitCode = 1;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--local")) {
    if (args.includes("--cover"))
      throw new Error(
        "--cover measures one native shard (make test-go-cover); the local pool runs without coverage",
      );
    const durationsPath = process.env.RACE_DURATIONS ?? durationsFile;
    const durations = existsSync(durationsPath)
      ? JSON.parse(readFileSync(durationsPath, "utf8"))
      : {};
    return runLocal(args, durations);
  }
  const native = args.includes("--native");
  const cover = args.includes("--cover");
  const flags = buildFlags(native, cover);
  const [k, n] = parseShard(
    args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--exempt"),
  );
  const pass = native ? (cover ? "Native (coverage)" : "Native") : "Race";
  const durationsPath = process.env.RACE_DURATIONS ?? durationsFile;
  const durations = existsSync(durationsPath)
    ? JSON.parse(readFileSync(durationsPath, "utf8"))
    : {};
  const started = performance.now();
  // The guard types the module while Go lists it.
  const guard = runGuard(undefined, recordArg(args)).then(
    (report) => ({ report }),
    (error) => ({ error }),
  );
  // Listing builds the test binaries the run then reuses.
  const listing = await new Promise((done, fail) => {
    const child = spawn("go", ["test", ...flags, "-list", ".", "./..."], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    let out = "";
    child.stdout.setEncoding("utf8").on("data", (d) => (out += d));
    child.on("close", (code) =>
      code === 0
        ? done(out)
        : fail(new Error(`go test -list failed (${code})`)),
    );
  });
  const { report, error } = await guard;
  if (error) throw error;
  const listSeconds = (performance.now() - started) / 1000;
  const all = inventory(listing);
  if (!all.length) throw new Error("go test -list found no tests");
  checkDiscovery(all, report, native ? "native" : "race");
  const plan = planFromGuard(report);
  // Coverage is reported a package at a time, so it keeps each whole.
  const estimate = {
    ...(native ? nativeEstimator : estimator)(all, durations, plan),
    ...(cover && { split: false }),
  };
  const mine = packShards(all, durations, n, plan)[k - 1];
  const share = native ? mine : raceShare(mine, plan);
  const runs = packageRuns(share, estimate);
  // Each package's runs, and what they owe between them.
  const owed = new Map();
  for (const { pkg, names } of runs) {
    const o = owed.get(pkg) ?? { count: 0, names: [] };
    owed.set(pkg, { count: o.count + 1, names: [...o.names, ...names].sort() });
  }
  const slots = availableParallelism();
  const predicted = shardSeconds(share, estimate, slots);
  const unseen = share.filter(({ pkg, name }) =>
    native
      ? durations.native?.[pkg]?.[name] === undefined
      : durations.serial?.[pkg]?.[name] === undefined &&
        durations.parallel?.[pkg]?.[name] === undefined,
  ).length;
  const exempt = mine.length - raceShare(mine, plan).length;
  console.log(
    `${pass} shard ${k}/${n}: ${share.length} of ${all.length} tests in ${owed.size} packages` +
      (runs.length > owed.size ? ` (${runs.length} runs)` : "") +
      `, ` +
      `about ${Math.round(predicted)} s on ${slots} cores` +
      (unseen ? ` (${unseen} with no recorded duration)` : "") +
      (exempt
        ? native
          ? ` (${exempt} run in this pass alone)`
          : `; ${exempt} more run natively only (scripts/go-race-exempt.json)`
        : "") +
      `; listing took ${Math.round(listSeconds)} s`,
  );

  const record = {
    shard: `${k}/${n}`,
    mode: native ? "native" : "race",
    // Coverage slows the pass, so its seconds are not the routine pass's.
    ...(cover ? { cover: true } : {}),
    go: execFileSync("go", ["env", "GOVERSION"], { encoding: "utf8" }).trim(),
    cores: slots,
    listSeconds: round(listSeconds),
    predictedSeconds: round(predicted),
    runSeconds: 0,
    complete: false,
    plan: planRecord(plan),
  };
  // The race pass's exempt targets in this shard, named where its results
  // go: what it did not run by design, apart from what it ran or skipped.
  const exemptHere = new Map();
  if (!native)
    for (const t of mine)
      if (!share.includes(t))
        exemptHere.set(t.pkg, [...(exemptHere.get(t.pkg) ?? []), t.name]);
  const runStart = performance.now();
  const timings = process.env.RACE_TIMINGS;
  // Written as packages finish and every half minute, so a shard stopped at
  // its time limit still leaves what it measured; a test cut off is
  // recorded with the seconds it had run.
  const begun = new Map();
  const save = () => {
    record.runSeconds = round((performance.now() - runStart) / 1000);
    if (!timings) return;
    const packages = {};
    for (const [pkg, names] of exemptHere)
      packages[pkg] = {
        tests: {},
        ...(owed.has(pkg) ? {} : { ok: true, planned: [] }),
        exempt: [...names].sort(),
      };
    for (const [pkg, entries] of begun) {
      const { count, names } = owed.get(pkg);
      packages[pkg] = {
        ...mergeRuns(entries, names, count),
        ...(exemptHere.has(pkg) && { exempt: packages[pkg].exempt }),
      };
    }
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
      const entry = { tests: {}, running: new Map(), parallel: new Set() };
      begun.set(run.pkg, [...(begun.get(run.pkg) ?? []), entry]);
      if (!(await runPackage(run, entry, children, native, { cover, plan })))
        ok = false;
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
