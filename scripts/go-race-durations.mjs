// Writes scripts/go-race-durations.json, each Go test's race-pass seconds
// by package, and its native-pass seconds apart (#853), from the timing
// records CI's race shards upload (race-test-timings-<k>, written by
// scripts/go-race.mjs for each pass). Each argument is
// one run: a directory holding its shards' records, or a single record.
// Across runs each test takes the mean of the runs that finished it; a
// test cut off at a shard's time limit counts at least as long as it had
// run. A run missing a shard still counts for the tests its other shards
// ran. `make race-durations RUN="<run id>..."` downloads and averages runs.
import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { durationsFile } from "./go-race.mjs";

// The averaged seconds, { serial: { package: { test: seconds } },
// parallel: { ... }, native: { ... } } in name order. A test is parallel
// if any race record marked it so (it paused for the package's tests that
// run in turn). The native map averages the records of mode "native",
// over the runs that have them, and is left out when no run has one.
// Given the previous durations, a pass that no single run recorded
// completely keeps the previous seconds of every test no run saw: it may
// have been in a missing shard, and falling back to its package's mean
// would pack a heavy test as a fraction of its work (#878). Once one run
// covers every shard of a pass, a test no run saw was renamed or deleted,
// and is dropped.
export function averageRuns(runs, previous) {
  const race = runs.map((run) => run.filter((r) => r.mode !== "native"));
  const nativeRuns = runs.map((run) => run.filter((r) => r.mode === "native"));
  const out = averagePass(race);
  const native = averagePass(nativeRuns);
  if (previous && !covered(race))
    for (const group of ["serial", "parallel"])
      keepUnseen(out[group], previous[group], [out.serial, out.parallel]);
  const merged = {};
  for (const group of [native.serial, native.parallel])
    for (const [pkg, tests] of Object.entries(group))
      Object.assign((merged[pkg] ??= {}), tests);
  if (previous?.native && !covered(nativeRuns))
    keepUnseen(merged, previous.native, [merged]);
  if (Object.keys(merged).length) out.native = sortedPackages(merged);
  out.serial = sortedPackages(out.serial);
  out.parallel = sortedPackages(out.parallel);
  return out;
}

// Whether one run recorded every shard of the pass completely. Shards from
// different runs do not add up: the plan can change between runs, and a
// test can sit in the missing shard each time.
function covered(runs) {
  return runs.some((run) => {
    const complete = new Map();
    for (const record of run) {
      const match = /^(\d+)\/(\d+)$/.exec(record.shard ?? "");
      if (!match || record.complete === false) continue;
      const shards = complete.get(match[2]) ?? new Set();
      complete.set(match[2], shards.add(match[1]));
    }
    return [...complete].some(([n, shards]) => shards.size === Number(n));
  });
}

function keepUnseen(into, previous = {}, seenGroups) {
  const seen = (pkg, name) =>
    seenGroups.some((group) => Object.hasOwn(group[pkg] ?? {}, name));
  for (const [pkg, tests] of Object.entries(previous))
    for (const [name, seconds] of Object.entries(tests))
      if (!seen(pkg, name)) (into[pkg] ??= {})[name] = seconds;
}

const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
function sortedPackages(packages) {
  return Object.fromEntries(
    Object.keys(packages)
      .sort(byName)
      .map((pkg) => [
        pkg,
        Object.fromEntries(
          Object.keys(packages[pkg])
            .sort(byName)
            .map((name) => [name, packages[pkg][name]]),
        ),
      ]),
  );
}

function averagePass(runs) {
  const tests = new Map();
  const entry = (pkg, name) => {
    const key = `${pkg} ${name}`;
    if (!tests.has(key))
      tests.set(key, {
        pkg,
        name,
        total: 0,
        runs: 0,
        atLeast: 0,
        parallel: false,
      });
    return tests.get(key);
  };
  for (const run of runs) {
    const finished = new Map();
    for (const record of run)
      for (const [pkg, p] of Object.entries(record.packages ?? {})) {
        for (const [name, s] of Object.entries(p.tests ?? {})) {
          const e = entry(pkg, name);
          finished.set(e, Math.max(finished.get(e) ?? 0, s));
        }
        for (const [name, s] of Object.entries(p.unfinished ?? {})) {
          const e = entry(pkg, name);
          e.atLeast = Math.max(e.atLeast, s);
        }
        for (const name of p.parallel ?? []) entry(pkg, name).parallel = true;
      }
    for (const [e, s] of finished) {
      e.total += s;
      e.runs++;
    }
  }
  const out = { serial: {}, parallel: {} };
  const sorted = [...tests.values()].sort(
    (a, b) =>
      (a.pkg < b.pkg ? -1 : a.pkg > b.pkg ? 1 : 0) ||
      (a.name < b.name ? -1 : 1),
  );
  for (const e of sorted) {
    const mean = e.runs ? e.total / e.runs : 0;
    (out[e.parallel ? "parallel" : "serial"][e.pkg] ??= {})[e.name] =
      Math.round(Math.max(mean, e.atLeast) * 100) / 100;
  }
  return out;
}

// A run's records: the argument itself, or every .json file beneath it.
function records(path) {
  const files = statSync(path).isDirectory()
    ? readdirSync(path, { recursive: true })
        .filter((name) => name.endsWith(".json"))
        .sort()
        .map((name) => join(path, name))
    : [path];
  return files.map((file) => JSON.parse(readFileSync(file, "utf8")));
}

// The tests the new durations hold only from the previous ones.
function keptTests(previous, durations, runs) {
  if (!previous) return [];
  const seen = new Set();
  for (const record of runs.flat())
    for (const [pkg, p] of Object.entries(record.packages ?? {}))
      for (const name of [
        ...Object.keys(p.tests ?? {}),
        ...Object.keys(p.unfinished ?? {}),
      ])
        seen.add(`${pkg} ${name}`);
  const kept = new Set();
  for (const group of ["serial", "parallel", "native"])
    for (const [pkg, tests] of Object.entries(durations[group] ?? {}))
      for (const name of Object.keys(tests))
        if (!seen.has(`${pkg} ${name}`)) kept.add(`${pkg} ${name}`);
  return [...kept].sort();
}

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

function main(args) {
  let out = durationsFile;
  const paths = [];
  for (let i = 0; i < args.length; i++)
    if (args[i] === "--out") out = args[++i];
    else paths.push(args[i]);
  if (!paths.length || !out) {
    console.error(
      "usage: node scripts/go-race-durations.mjs [--out file] <run dir | record.json>...",
    );
    process.exit(2);
  }
  const runs = paths.map(records);
  for (const [i, run] of runs.entries()) {
    const shards = run
      .map(
        (r) =>
          `${r.shard} ${Math.round(r.listSeconds)}+${Math.round(r.runSeconds)} s${r.complete ? "" : " (incomplete)"}`,
      )
      .join(", ");
    console.log(`${paths[i]}: listing+run ${shards}`);
  }
  const previous = existsSync(out)
    ? JSON.parse(readFileSync(out, "utf8"))
    : undefined;
  const durations = averageRuns(runs, previous);
  const kept = keptTests(previous, durations, runs);
  if (kept.length)
    console.log(
      `kept the previous seconds of ${plural(kept.length, "test")} no run recorded, since a shard was missing: ${kept.slice(0, 5).join(", ")}${kept.length > 5 ? ", ..." : ""}`,
    );
  writeFileSync(out, JSON.stringify(durations, null, 2) + "\n");
  const tests = [durations.serial, durations.parallel].flatMap((group) =>
    Object.entries(group).flatMap(([pkg, t]) =>
      Object.values(t).map((s) => [pkg, s]),
    ),
  );
  const packages = new Set(tests.map(([pkg]) => pkg)).size;
  const seconds = tests.reduce((sum, [, s]) => sum + s, 0);
  const parallel = Object.values(durations.parallel).reduce(
    (sum, t) => sum + Object.keys(t).length,
    0,
  );
  console.log(
    `${plural(tests.length, "test")} in ${plural(packages, "package")} from ${plural(runs.length, "run")}, ${Math.round(seconds)} s` +
      (parallel ? `; ${parallel} parallel` : ""),
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main(process.argv.slice(2));
