import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { stageEnvironment } from "./pre-pr.mjs";
import {
  checkDiscovery,
  checkRan,
  ciCores,
  durationsFile,
  estimator,
  exemptFile,
  inventory,
  localPlan,
  localPool,
  mergeRuns,
  localSlots,
  nativeEstimator,
  nativeShare,
  packShards,
  packagePatterns,
  packageRuns,
  parseShard,
  planFromGuard,
  raceShare,
  runGuard,
  runPattern,
  shardSeconds,
  strayParallel,
} from "./go-race.mjs";

// `go test -list .` prints a package's names and then its status line.
const listing = `TestB
TestA
ExampleParse
FuzzExpr
BenchmarkMesh
ok  	tangentgarden/engine	0.4s
?   	tangentgarden/cmd/wasm	[no test files]
TestA
TestC_underscore
ok  	tangentgarden/engine3	0.3s
`;

const key = ({ pkg, name }) => `${pkg} ${name}`;
const targets = (pkg, ...names) => names.map((name) => ({ pkg, name }));

test("the inventory names each test, example and fuzz target with its package, in a fixed order", () => {
  assert.deepEqual(inventory(listing).map(key), [
    "tangentgarden/engine ExampleParse",
    "tangentgarden/engine FuzzExpr",
    "tangentgarden/engine TestA",
    "tangentgarden/engine TestB",
    "tangentgarden/engine3 TestA",
    "tangentgarden/engine3 TestC_underscore",
  ]);
  assert.throws(() => inventory("TestOrphan\n"), /no package/);
});

// What the guard (scripts/raceguard) reports for each package: the
// targets in its test files, its proved exemptions and its top-level
// parallel group.
const guarded = (packages) => ({
  packages: Object.fromEntries(
    Object.entries(packages).map(([pkg, p]) => [
      pkg,
      {
        targets: p.targets ?? [],
        exempt: p.exempt ?? [],
        parallel: p.parallel ?? [],
        concurrent: p.parallel ?? [],
      },
    ]),
  ),
  problems: [],
});

test("Go's listing and the guard's reading of the test files must name the same targets", () => {
  const listed = inventory(
    "TestA\nTestΔ\nok  \tm/p\t0.1s\nTestB\nok  \tm/q\t0.1s\n",
  );
  const report = guarded({
    "m/p": { targets: ["TestA", "TestΔ"] },
    "m/q": { targets: ["TestB"] },
    "m/r": { targets: [] },
  });
  assert.doesNotThrow(() => checkDiscovery(listed, report));
  // A name one side drops, as inventory() once dropped non-ASCII names.
  const dropped = inventory("TestA\nok  \tm/p\t0.1s\nTestB\nok  \tm/q\t0.1s\n");
  assert.throws(
    () => checkDiscovery(dropped, report),
    /m\/p: the listing and the test files differ; in the test files only: TestΔ/,
  );
  assert.throws(
    () =>
      checkDiscovery(
        listed,
        guarded({ "m/p": { targets: ["TestA", "TestΔ"] } }),
      ),
    /m\/q: the listing and the test files differ; listed only: TestB/,
  );
});

const planOf = (packages) => planFromGuard(guarded(packages));

test("a package's top-level parallel tests share a shard, whatever their durations", () => {
  const all = [
    ...targets("p", "TestP1", "TestP2", "TestP3", "TestS1", "TestS2"),
    ...targets("q", "TestQ1", "TestQ2"),
  ];
  const plan = planOf({
    p: { parallel: ["TestP1", "TestP2", "TestP3"] },
    q: { parallel: ["TestQ1", "TestQ2"] },
  });
  const records = {
    // Each alone would go to a shard of its own.
    heavy: {
      serial: {
        p: { TestP1: 50, TestP2: 50, TestP3: 50 },
        q: { TestQ1: 9, TestQ2: 9 },
      },
    },
    // No timings at all: a new group.
    blank: {},
    // Stale: recorded serial, or recorded under other names.
    stale: {
      serial: { p: { TestP1: 1, TestOld: 90 } },
      parallel: { q: { TestQ9: 5 } },
    },
  };
  for (const [name, durations] of Object.entries(records))
    for (const n of [2, 3, 6, 12]) {
      const shards = packShards(all, durations, n, plan);
      for (const [pkg, group] of [
        ["p", ["TestP1", "TestP2", "TestP3"]],
        ["q", ["TestQ1", "TestQ2"]],
      ]) {
        const homes = shards
          .map((s, k) =>
            s.some((t) => t.pkg === pkg && group.includes(t.name)) ? k : -1,
          )
          .filter((k) => k >= 0);
        assert.equal(
          homes.length,
          1,
          `${name}, ${n} shards: ${pkg}'s group in ${homes}`,
        );
      }
      assert.deepEqual(shards.flat().map(key).sort(), all.map(key).sort());
    }
});

test("a test recorded serial that now joins its package's group is charged as parallel there", () => {
  const all = targets("p", "TestHeavy", "TestP");
  const plan = planOf({ p: { parallel: ["TestHeavy", "TestP"] } });
  const durations = {
    serial: { p: { TestHeavy: 100 } },
    parallel: { p: { TestP: 40 } },
  };
  const estimate = estimator(all, durations, plan);
  assert.equal(estimate.parallel({ pkg: "p", name: "TestHeavy" }), true);
  const [only] = packShards(all, durations, 1, plan);
  // Together they take their longest, as Go overlaps them.
  assert.equal(shardSeconds(only, estimate, 4), 100);
});

test("an exempt target runs natively only: its race seconds never weigh, its native seconds do", () => {
  const all = [
    ...targets("p", "TestHeavy", "TestA", "TestB"),
    ...targets("q", "TestQ"),
  ];
  const plan = planOf({ p: { exempt: ["TestHeavy"] } });
  assert.deepEqual(raceShare(all, plan).map(key), [
    "p TestA",
    "p TestB",
    "q TestQ",
  ]);
  // Recorded at 900 s under race before it was exempt: stale, and ignored.
  const durations = {
    serial: { p: { TestHeavy: 900, TestA: 10, TestB: 10 }, q: { TestQ: 10 } },
    native: { p: { TestHeavy: 100, TestA: 2, TestB: 2 }, q: { TestQ: 2 } },
  };
  const shards = packShards(all, durations, 2, plan);
  const race = estimator(all, durations, plan);
  const native = nativeEstimator(all, durations, plan);
  assert.equal(race.time({ pkg: "p", name: "TestHeavy" }), 0);
  assert.equal(native.time({ pkg: "p", name: "TestHeavy" }), 100);
  // Its 100 native seconds over nativeShare (400) still outweigh the rest,
  // so it gets a shard to itself; nothing else waits on its race time.
  const heavy = shards.find((s) => s.some((t) => t.name === "TestHeavy"));
  assert.deepEqual(heavy.map(key), ["p TestHeavy"]);
  assert.equal(shardSeconds(raceShare(heavy, plan), race, 4), 0);
  // An unrecorded exempt test counts at its package's native mean, never 0.
  const fresh = [...all, ...targets("p", "TestNew")];
  const freshPlan = planOf({ p: { exempt: ["TestHeavy", "TestNew"] } });
  assert.equal(
    nativeEstimator(fresh, durations, freshPlan).time({
      pkg: "p",
      name: "TestNew",
    }),
    (100 + 2 + 2) / 3,
  );
  assert.equal(
    estimator(fresh, durations, freshPlan).time({ pkg: "p", name: "TestNew" }),
    0,
  );
  // Without a plan, nothing is exempt: today's estimates.
  assert.equal(
    estimator(all, durations).time({ pkg: "p", name: "TestHeavy" }),
    900,
  );
});

test("a test that pauses for t.Parallel outside its package's planned group fails the run", () => {
  const plan = planOf({ p: { parallel: ["TestP1", "TestP2"] } });
  assert.deepEqual(strayParallel("p", ["TestP1", "TestP2"], plan), []);
  assert.deepEqual(strayParallel("p", ["TestP1", "TestX"], plan), ["TestX"]);
  assert.deepEqual(strayParallel("q", ["TestQ"], plan), ["TestQ"]);
});

test("the shards together plan every target exactly once, whatever the order it was listed in", () => {
  const all = inventory(listing);
  const durations = {
    serial: { "tangentgarden/engine": { TestA: 5, TestB: 2 } },
  };
  for (const n of [1, 2, 3, 6, 7]) {
    const shards = packShards(all, durations, n);
    assert.equal(shards.length, n);
    const planned = shards.flat().map(key).sort();
    assert.deepEqual(planned, all.map(key), `${n} shards`);
    const shuffled = [...all].reverse();
    assert.deepEqual(packShards(shuffled, durations, n), shards, `${n} again`);
  }
});

test("a package's tests are packed longest first, each into the shard where that package's chain is shortest", () => {
  // engine's chain: 10 → shard 1, 9 → shard 2, 8 → shard 2 (9 < 10), 1 → shard 1.
  const durations = {
    serial: { a: { T10: 10, T9: 9, T8: 8, T1: 1 }, b: { U6: 6, U5: 5 } },
  };
  const all = [
    ...targets("a", "T1", "T8", "T9", "T10"),
    ...targets("b", "U5", "U6"),
  ];
  const shards = packShards(all, durations, 2);
  // b's chains are both empty when U6 comes, so the shard with less time
  // in all takes it: shard 1 (10) rather than shard 2 (17).
  assert.deepEqual(
    shards.map((s) => s.map(key)),
    [
      ["a T1", "a T10", "b U6"],
      ["a T8", "a T9", "b U5"],
    ],
  );
  const estimate = estimator(all, durations);
  assert.equal(shardSeconds(shards[0], estimate, 4), 11);
  assert.equal(shardSeconds(shards[1], estimate, 4), 17);
});

test("equal durations break ties by shard total, then by the lowest shard", () => {
  const all = targets("p", "TestA", "TestB", "TestC", "TestD");
  const shards = packShards(all, {}, 3).map((s) => s.map(key));
  assert.deepEqual(shards, [["p TestA", "p TestD"], ["p TestB"], ["p TestC"]]);
  // b's test would end as soon in either shard; shard 2 has less in all.
  const two = [...targets("a", "T10"), ...targets("b", "U6")];
  const durations = { serial: { a: { T10: 10 }, b: { U6: 6 } } };
  assert.deepEqual(
    packShards(two, durations, 2).map((s) => s.map(key)),
    [["a T10"], ["b U6"]],
  );
});

test("an unseen test counts as its package's mean, and a new package as the overall mean", () => {
  const durations = {
    serial: {
      old: { TestSlow: 100, TestRemoved: 1000 },
      other: { TestOther: 3 },
    },
    parallel: { old: { TestFast: 20 } },
  };
  const all = [
    ...targets("old", "TestFast", "TestNew", "TestSlow"),
    ...targets("other", "TestOther"),
    ...targets("fresh", "TestBrandNew"),
  ];
  // TestRemoved no longer exists, so it counts toward no mean.
  const { time, parallel } = estimator(all, durations);
  assert.equal(time({ pkg: "old", name: "TestNew" }), 60);
  assert.equal(time({ pkg: "fresh", name: "TestBrandNew" }), 41);
  assert.equal(time({ pkg: "old", name: "TestSlow" }), 100);
  assert.equal(time({ pkg: "old", name: "TestFast" }), 20);
  // An unseen test is taken to run in turn.
  assert.equal(parallel({ pkg: "old", name: "TestFast" }), true);
  assert.equal(parallel({ pkg: "old", name: "TestNew" }), false);
  // With no durations at all every target counts the same.
  assert.equal(shardSeconds(all, estimator(all, {}), 1), 5);
});

test("a test that skips under race is packed by its native seconds, so such tests spread over the shards (#853)", () => {
  // A, B and C skip their work under race, so their race time is about 0,
  // yet natively each outweighs X, Y and Z, whose native share is a
  // quarter of their race time.
  const durations = {
    serial: { p: { A: 0, B: 0, C: 0, X: 10, Y: 10, Z: 10 } },
    native: { p: { A: 20, B: 20, C: 20, X: 2.5 } },
  };
  const all = targets("p", "A", "B", "C", "X", "Y", "Z");
  const shards = packShards(all, durations, 3).map((s) => s.map(key));
  for (const s of shards) {
    assert.equal(s.filter((t) => /p [ABC]$/.test(t)).length, 1, `${s}`);
    assert.equal(s.filter((t) => /p [XYZ]$/.test(t)).length, 1, `${s}`);
  }
  // Placement weighs the native share too: q's long Q would end shard 1's
  // native share later than p's whole share ends on shard 2.
  const mixed = {
    serial: { p: { A: 0, B: 0 }, q: { Q: 200 } },
    native: { p: { A: 20, B: 20 }, q: { Q: 50 } },
  };
  assert.deepEqual(
    packShards([...targets("p", "A", "B"), ...targets("q", "Q")], mixed, 2).map(
      (s) => s.map(key),
    ),
    [["q Q"], ["p A", "p B"]],
  );
  // Recorded native seconds where there are some, else nativeShare of the
  // race estimate.
  const native = nativeEstimator(all, durations);
  assert.equal(native.time({ pkg: "p", name: "A" }), 20);
  assert.equal(native.time({ pkg: "p", name: "Y" }), 2.5);
  // A native share's estimate follows the native seconds; the race
  // share's still the race seconds.
  const first = packShards(all, durations, 3)[0];
  assert.equal(shardSeconds(first, native, 1), 22.5);
  assert.equal(shardSeconds(first, estimator(all, durations), ciCores), 10);
});

// Discovery never depends on the record (#878): Go lists the targets, and
// whatever the durations say, every one is planned in exactly one shard.
// Records go stale between maintenance refreshes, so each case is one a
// pull request can meet: new and renamed tests, a deleted test still
// recorded, a refresh that missed a shard, a test far heavier than
// recorded, tests measured at 0 s, and race-skipped tests.
const recordedTargets = (durations) =>
  ["serial", "parallel"].flatMap((group) =>
    Object.entries(durations[group] ?? {}).flatMap(([pkg, t]) =>
      Object.keys(t).map((name) => ({ pkg, name })),
    ),
  );
const mapDurations = (durations, f) =>
  Object.fromEntries(
    Object.entries(durations).map(([group, packages]) => [
      group,
      Object.fromEntries(
        Object.entries(packages).map(([pkg, t]) => [
          pkg,
          Object.fromEntries(
            Object.entries(t).map(([name, s]) => f(group, pkg, name, s)),
          ),
        ]),
      ),
    ]),
  );

test("every Go target is planned exactly once, whatever the durations record", () => {
  const recorded = JSON.parse(readFileSync(durationsFile, "utf8"));
  const all = [
    ...recordedTargets(recorded),
    ...targets("tangentgarden/physical", "TestBrandNew"),
    ...targets("tangentgarden/fresh", "TestFresh"),
  ];
  const [heavy] = recordedTargets(recorded);
  const records = {
    missing: {},
    partial: mapDurations(recorded, (g, pkg, name, s) => [
      name,
      pkg.length % 2 ? s : undefined,
    ]),
    renamed: mapDurations(recorded, (g, pkg, name, s) => [`Old${name}`, s]),
    deleted: {
      ...recorded,
      serial: { ...recorded.serial, gone: { TestGone: 5000 } },
    },
    heavy: mapDurations(recorded, (g, pkg, name, s) => [
      name,
      pkg === heavy.pkg && name === heavy.name ? s * 100 : s,
    ]),
    zero: mapDurations(recorded, (g, pkg, name) => [name, 0]),
    raceSkipped: mapDurations(recorded, (g, pkg, name, s) => [
      name,
      g !== "native" && pkg === "tangentgarden/physical" ? 0 : s,
    ]),
  };
  const want = all.map(key).sort();
  for (const [name, durations] of Object.entries(records))
    for (const n of [2, 6])
      assert.deepEqual(
        packShards(all, durations, n).flat().map(key).sort(),
        want,
        `${name}, ${n} shards`,
      );
});

// A slower or faster runner scales every recorded second alike, and the
// plan compares only sums, maxima and orders, so it does not move. Twice
// as slow scales every sum exactly; another factor rounds sums of
// hundredths differently and can break an exact tie the other way, which
// moves a test between shards but never out of the plan.
test("a uniformly slower runner leaves the Go plan unchanged", () => {
  const recorded = JSON.parse(readFileSync(durationsFile, "utf8"));
  const all = recordedTargets(recorded);
  const twice = mapDurations(recorded, (g, pkg, name, s) => [name, s * 2]);
  assert.deepEqual(packShards(all, twice, 6), packShards(all, recorded, 6));
  const slower = mapDurations(recorded, (g, pkg, name, s) => [name, s * 1.5]);
  assert.deepEqual(
    packShards(all, slower, 6).flat().map(key).sort(),
    all.map(key).sort(),
  );
});

// A test that skips its work under race records about 0 s there, which
// says nothing of its native work. Without native seconds of its own it
// takes its package's native mean, as an unrecorded test takes its
// package's race mean, never 0: thirteen such tests from #768 were packed
// as no native work and all landed in one native shard, which ran 390 s
// against a predicted 231 s (#878).
test("a test at 0 s under race with no native seconds still counts natively", () => {
  const all = targets("p", "Skips", "A", "B");
  const durations = {
    serial: { p: { Skips: 0, A: 8, B: 16 }, q: { Q: 40 } },
    native: { p: { A: 2, B: 4 }, q: { Q: 10 } },
  };
  const native = nativeEstimator(all, durations);
  assert.equal(native.time({ pkg: "p", name: "Skips" }), 3);
  // Recorded native seconds still win, 0 included.
  assert.equal(native.time({ pkg: "p", name: "A" }), 2);
  assert.equal(
    nativeEstimator(all, {
      ...durations,
      native: { ...durations.native, p: { ...durations.native.p, Skips: 0 } },
    }).time({ pkg: "p", name: "Skips" }),
    0,
  );
  // A package with no native seconds takes the mean of all recorded ones.
  const elsewhere = { ...durations, native: { q: { Q: 10 } } };
  assert.equal(
    nativeEstimator(all, elsewhere).time({ pkg: "p", name: "Skips" }),
    10,
  );
  // With no native seconds anywhere, nativeShare of its package's race
  // mean, as for a test not recorded at all.
  const raceOnly = { serial: durations.serial };
  assert.equal(
    nativeEstimator(all, raceOnly).time({ pkg: "p", name: "Skips" }),
    8 * nativeShare,
  );
});

test("with no native seconds recorded, a plan is the race durations' alone", () => {
  const race = {
    serial: { a: { T10: 10, T9: 9, T8: 8, T1: 1 }, b: { U6: 6 } },
  };
  const all = [...targets("a", "T1", "T8", "T9", "T10"), ...targets("b", "U6")];
  // A native record of exactly nativeShare of each race time changes
  // nothing either.
  const quarter = {
    ...race,
    native: { a: { T10: 2.5, T9: 2.25, T8: 2, T1: 0.25 }, b: { U6: 1.5 } },
  };
  for (const n of [2, 3])
    assert.deepEqual(
      packShards(all, quarter, n),
      packShards(all, race, n),
      `${n} shards`,
    );
  assert.equal(
    nativeEstimator(all, race).time({ pkg: "a", name: "T10" }),
    10 * nativeShare,
  );
});

test("a shard's time schedules its packages' chains, longest first, on the runner's cores", () => {
  const durations = {
    serial: { a: { T: 10 }, b: { T: 6 }, c: { T: 5 }, d: { T: 4 } },
  };
  const all = ["a", "b", "c", "d"].flatMap((p) => targets(p, "T"));
  const estimate = estimator(all, durations);
  assert.equal(shardSeconds(all, estimate, 4), 10);
  // Two cores: a=10 | b=6, then c joins b (11), then d joins a (14).
  assert.equal(shardSeconds(all, estimate, 2), 14);
  assert.equal(shardSeconds(all, estimate, 1), 25);
  assert.equal(shardSeconds([], estimate, 4), 0);
});

test("a package's parallel tests overlap: they add their longest or their share of CI's cores, whichever is more", () => {
  // Go runs a package's tests in turn, then its parallel tests together.
  const durations = {
    serial: { a: { S: 10 } },
    parallel: { a: { P1: 8, P2: 8, P3: 8 } },
  };
  const all = targets("a", "P1", "P2", "P3", "S");
  // In turn, P3 would follow S (10 + 8 = 18 against 24). Overlapping, P1 to
  // P3 together take 8, so all three go to shard 2.
  const shards = packShards(all, durations, 2);
  assert.deepEqual(
    shards.map((s) => s.map(key)),
    [["a S"], ["a P1", "a P2", "a P3"]],
  );
  const estimate = estimator(all, durations);
  assert.equal(shardSeconds(shards[1], estimate, 4), 8);
  assert.equal(shardSeconds(all, estimate, 4), 18);
  // Five parallel tests of 4 s on four cores take at least 20 / 4 = 5 s.
  const five = targets("b", "Q1", "Q2", "Q3", "Q4", "Q5");
  const fours = {
    parallel: { b: Object.fromEntries(five.map(({ name }) => [name, 4])) },
  };
  assert.equal(shardSeconds(five, estimator(five, fours), 4), 5);
  // The plan uses CI's four cores whatever runs it, so it is the same on
  // every machine; only the estimate shown follows the cores given.
  assert.equal(shardSeconds(five, estimator(five, fours), 2), 10);
});

test("a shard runs only the packages it was given, longest chain first, each with its own names", () => {
  const durations = {
    serial: { a: { TestA: 1, TestAB: 1 }, b: { TestShared: 9 } },
  };
  const shard = [
    ...targets("a", "TestA", "TestAB"),
    ...targets("b", "TestShared"),
  ];
  const estimate = estimator(shard, durations);
  assert.deepEqual(packageRuns(shard, estimate), [
    { pkg: "b", names: ["TestShared"] },
    { pkg: "a", names: ["TestA", "TestAB"] },
  ]);
  assert.deepEqual(packageRuns([], estimate), []);
});

// One package's share used to be one process, so a native shard lasted as
// long as physical's tests in turn while three of the runner's four cores
// stood idle, and outgrew its step (#853).
test("a native share splits a package longer than an even share of the cores", () => {
  const names = ["A", "B", "C", "D", "E", "F"];
  const durations = {
    serial: { big: Object.fromEntries(names.map((n) => [n, 40])) },
    native: {
      big: Object.fromEntries(names.map((n) => [n, 10])),
      q: { Q: 20 },
    },
  };
  const all = [...targets("big", ...names), ...targets("q", "Q")];
  const native = nativeEstimator(all, durations);
  // 80 s on four cores is 20 each: big's 60 becomes three runs of 20.
  const runs = packageRuns(all, native);
  assert.deepEqual(runs, [
    { pkg: "big", names: ["A", "D"] },
    { pkg: "big", names: ["B", "E"] },
    { pkg: "big", names: ["C", "F"] },
    { pkg: "q", names: ["Q"] },
  ]);
  assert.equal(shardSeconds(all, native, 4), 20);
  // Every name runs once, however the work divides.
  assert.deepEqual(
    runs.flatMap(({ pkg, names }) => names.map((n) => `${pkg} ${n}`)).sort(),
    all.map(key).sort(),
  );
  // Under race a package stays one process, whose tests run in turn.
  const race = estimator(all, durations);
  assert.equal(packageRuns(all, race).length, 2);
  assert.equal(shardSeconds(all, race, 4), 240);
});

test("a split package keeps its parallel tests in one run, and no run is empty", () => {
  const durations = {
    serial: { p: { S1: 9, S2: 8, S3: 7 } },
    parallel: { p: { P1: 8, P2: 8 } },
    native: { p: { S1: 9, S2: 8, S3: 7, P1: 8, P2: 8 } },
  };
  const all = targets("p", "P1", "P2", "S1", "S2", "S3");
  const native = nativeEstimator(all, durations);
  // 40 s in all, 10 a core: the parallel pair together, 8 s, is one unit.
  assert.deepEqual(packageRuns(all, native), [
    { pkg: "p", names: ["S1"] },
    { pkg: "p", names: ["P1", "P2"] },
    { pkg: "p", names: ["S2"] },
    { pkg: "p", names: ["S3"] },
  ]);
  // One test longer than an even share cannot be divided.
  const alone = targets("p", "S1");
  assert.deepEqual(packageRuns(alone, native), [{ pkg: "p", names: ["S1"] }]);
  assert.equal(shardSeconds(alone, native, 4), 9);
  // Work spread over the cores still takes its total over the cores: the
  // pair holds two of them.
  assert.equal(shardSeconds(all, native, 4), 10);
});

test("a package's runs merge into one record, passed only once all of them have", () => {
  const entry = (names, more = {}) => ({
    tests: Object.fromEntries(names.map((n) => [n, 1])),
    running: new Map(),
    parallel: new Set(),
    ...more,
  });
  const planned = ["A", "B", "C"];
  const done = [
    entry(["A", "B"], {
      ok: true,
      failed: [],
      seconds: 2,
      skipped: { B: "x" },
    }),
    entry(["C"], { ok: true, failed: [], seconds: 5 }),
  ];
  assert.deepEqual(mergeRuns(done, planned, 2), {
    tests: { A: 1, B: 1, C: 1 },
    planned,
    seconds: 5,
    ok: true,
    skipped: { B: "x" },
  });
  // A run still to start or finish leaves the outcome open.
  assert.equal(mergeRuns(done.slice(0, 1), planned, 2).ok, undefined);
  const cut = entry(["A"], {
    running: new Map([["B", { start: 0, paused: 0, since: null }]]),
  });
  const open = mergeRuns([cut, done[1]], planned, 2, 4000);
  assert.equal(open.ok, undefined);
  assert.deepEqual(open.unfinished, { B: 4 });
  // A failure in any run fails the package at once, named.
  const bad = entry(["C"], { ok: false, failed: ["C"], seconds: 1 });
  const failed = mergeRuns([cut, bad], planned, 2, 4000);
  assert.equal(failed.ok, false);
  assert.deepEqual(failed.failed, ["C"]);
});

test("a run pattern is anchored and never empty", () => {
  const pattern = new RegExp(runPattern(["TestA", "Example"]));
  assert.ok(pattern.test("TestA"));
  assert.ok(pattern.test("Example"));
  // Anchored, so TestA does not also run TestAB or ExampleParse.
  assert.equal(pattern.test("TestAB"), false);
  assert.equal(pattern.test("ExampleParse"), false);
  // An empty -run would run every test in the package.
  assert.throws(() => runPattern([]), /no names/);
});

test("the tests a package actually ran are compared with its plan", () => {
  assert.deepEqual(checkRan(["TestA", "TestB"], ["TestB", "TestA"]), {
    missing: [],
    extra: [],
  });
  assert.deepEqual(checkRan(["TestA", "TestB"], ["TestA", "TestAB"]), {
    missing: ["TestB"],
    extra: ["TestAB"],
  });
});

test("a shard is k/n with 1 ≤ k ≤ n", () => {
  assert.deepEqual(parseShard("2/3"), [2, 3]);
  for (const bad of ["", "3", "0/3", "4/3", "1/0", "a/b", "1.5/3"])
    assert.throws(() => parseShard(bad), /k\/n/);
});

// What a race job spends beside its tests: checkout and toolchains (about
// 15 s), and listing, which compiles the race test binaries (26 to 52 s
// over 13 runs).
const setupSeconds = 20;
const listingSeconds = 60;
// The recorded durations are means over runs. Against them, the slowest of
// 18 shard runs (three runs of six) took 1.43 times as long, and the
// fastest 0.77 times (#670).
const slowRunner = 1.5;

// The plan this checkout makes, as CI makes it: the guard's targets, its
// proved exemptions and its parallel groups (scripts/raceguard), whatever
// the durations record. Typing the module takes a few seconds; nothing is
// compiled.
let guardReport;
async function committedPlan() {
  guardReport ??= runGuard();
  const report = await guardReport;
  const all = Object.entries(report.packages).flatMap(([pkg, p]) =>
    p.targets.map((name) => ({ pkg, name })),
  );
  return { all, plan: planFromGuard(report) };
}

// A target that runs under race now but recorded little or nothing there
// (it skipped its work under race before #888) until a refresh records it:
// charged at this many times its native seconds, in the placement the
// committed durations make.
const newlyRaced = 5;

test("the recorded durations pack into CI's race shards inside the step's limit on a slow runner", async () => {
  const workflow = readFileSync(
    fileURLToPath(new URL("../.github/workflows/ci.yml", import.meta.url)),
    "utf8",
  );
  const job = /\n  race:\n([\s\S]*?)\n  [a-z]+:\n/.exec(workflow)[1];
  const total = Number(/total: \[(\d+)\]/.exec(job)[1]);
  const stepLimit = Number(
    /run: make test-go-race[^\n]*\n\s+timeout-minutes: (\d+)/.exec(job)[1],
  );
  const jobLimit = Number(/\n    timeout-minutes: (\d+)/.exec(job)[1]);
  assert.ok(
    stepLimit < jobLimit,
    "the step stops before the job, so it uploads",
  );
  const durations = JSON.parse(readFileSync(durationsFile, "utf8"));
  const { all, plan } = await committedPlan();
  assert.ok(plan.exempt.size > 0 && plan.groups.size > 0);
  const estimate = estimator(all, durations, plan);
  const placed = packShards(all, durations, total, plan);
  const fits = (slowest, label) => {
    const predicted = setupSeconds + listingSeconds + slowest * slowRunner;
    assert.ok(
      predicted <= stepLimit * 60,
      `${label}, ${total} shards: slowest ${Math.round(slowest)} s, ${(predicted / 60).toFixed(1)} min on a slow runner`,
    );
  };
  fits(
    Math.max(
      ...placed.map((s) => shardSeconds(raceShare(s, plan), estimate, ciCores)),
    ),
    "as recorded",
  );
  // The same placement, with every raced target whose race record is
  // missing or below its native seconds charged at newlyRaced times them.
  const charged = {
    ...estimate,
    time: (t) => {
      const race =
        durations.serial?.[t.pkg]?.[t.name] ??
        durations.parallel?.[t.pkg]?.[t.name];
      const native = durations.native?.[t.pkg]?.[t.name];
      return native !== undefined &&
        !(race >= native) &&
        !plan.exempt.has(key(t))
        ? native * newlyRaced
        : estimate.time(t);
    },
  };
  fits(
    Math.max(
      ...placed.map((s) => shardSeconds(raceShare(s, plan), charged, ciCores)),
    ),
    `newly raced at ${newlyRaced}× native`,
  );
});

// Each race shard runs its share natively first, in a step of its own
// (#749): listing compiles the plain test binaries, and the share takes
// nativeShare of its race time. physical, which sets the shards' length,
// took 474 to 912 s natively in a whole pass, against 3,795 s recorded
// under race.
test("each race shard's native share fits its own step on a slow runner", async () => {
  const workflow = readFileSync(
    fileURLToPath(new URL("../.github/workflows/ci.yml", import.meta.url)),
    "utf8",
  );
  const job = /\n  race:\n([\s\S]*?)\n  [a-z]+:\n/.exec(workflow)[1];
  const total = Number(/total: \[(\d+)\]/.exec(job)[1]);
  const step = (target) =>
    Number(
      new RegExp(
        `run: make ${target}[^\\n]*\\n\\s+timeout-minutes: (\\d+)`,
      ).exec(job)[1],
    );
  const nativeLimit = step("test-go-native");
  const raceLimit = step("test-go-race");
  const jobLimit = Number(/\n    timeout-minutes: (\d+)/.exec(job)[1]);
  assert.ok(
    nativeLimit + raceLimit < jobLimit,
    "both steps stop before the job, so the race step uploads",
  );
  assert.ok(nativeShare >= 912 / 3795);
  const durations = JSON.parse(readFileSync(durationsFile, "utf8"));
  const { all, plan } = await committedPlan();
  const estimate = nativeEstimator(all, durations, plan);
  const slowest = Math.max(
    ...packShards(all, durations, total, plan).map((s) =>
      shardSeconds(s, estimate, ciCores),
    ),
  );
  const predicted = listingSeconds + slowest * slowRunner;
  assert.ok(
    predicted <= nativeLimit * 60,
    `${total} native shares: ${(predicted / 60).toFixed(1)} min on a slow runner`,
  );
});

// The routine native pass builds without coverage wherever it runs, and
// coverage stays one command away (#887): what each Make target would run.
// The dry runs see only their own arguments: CI's check job runs this test
// under `make check SKIP_RACE=1 SKIP_NATIVE=1`, which an inherited
// environment or MAKEFLAGS would hand to every target here (#887 review).
test("routine Go passes build without coverage, and make test-go-cover measures it on request", () => {
  const { env } = stageEnvironment(process.env, { args: [] });
  const dry = (...args) => {
    const r = spawnSync("make", ["-n", ...args], {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      encoding: "utf8",
      env,
    });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const workflow = readFileSync(
    fileURLToPath(new URL("../.github/workflows/ci.yml", import.meta.url)),
    "utf8",
  );
  // CI's native step and its check job, as the workflow writes them.
  const nativeStep = /run: make (test-go-native NATIVE_SHARD=)\$\{\{/.exec(
    workflow,
  );
  assert.ok(nativeStep, "the race job's native step runs test-go-native");
  const checkStep = /run: make check (SKIP_RACE=1 SKIP_NATIVE=1)\n/.exec(
    workflow,
  );
  assert.ok(checkStep, "check leaves both Go passes to the race job");
  for (const args of [
    ["test-go-native", "NATIVE_SHARD=2/6"],
    ["test-go-native"],
    ["test-go"],
    ["test-go", "SKIP_RACE=1"],
    ["test-go", "GO_PACKAGES=engine physical"],
  ]) {
    const commands = dry(...args);
    assert.match(commands, /go test|go-race\.mjs/, args.join(" "));
    assert.doesNotMatch(commands, /-cover\b/, args.join(" "));
  }
  assert.match(
    dry("test-go-native", "NATIVE_SHARD=2/6"),
    /^node scripts\/go-race\.mjs --native 2\/6$/m,
  );
  assert.doesNotMatch(
    dry("test-go", ...checkStep[1].split(" ")),
    /go test|go-race\.mjs/,
  );
  // On request: the whole module, chosen packages, or one CI shard's share.
  assert.match(
    dry("test-go-cover"),
    /^go test -cover -timeout 20m \.\/\.\.\.$/m,
  );
  assert.match(
    dry("test-go-cover", "GO_PACKAGES=engine physical"),
    /^go test -cover -timeout 20m \.\/engine \.\/physical$/m,
  );
  assert.match(
    dry("test-go-cover", "COVER_SHARD=2/6"),
    /^node scripts\/go-race\.mjs --native --cover 2\/6$/m,
  );
});

test("each race job records its native share's timings and uploads them with the race step's", () => {
  const workflow = readFileSync(
    fileURLToPath(new URL("../.github/workflows/ci.yml", import.meta.url)),
    "utf8",
  );
  const job = /\n  race:\n([\s\S]*?)\n  [a-z]+:\n/.exec(workflow)[1];
  const env = (target) =>
    /RACE_TIMINGS: (\S+)/.exec(
      new RegExp(`run: make ${target}[^\\n]*\\n([\\s\\S]*?)\\n      - `).exec(
        job,
      )[1],
    )?.[1];
  const native = env("test-go-native");
  const race = env("test-go-race");
  assert.ok(native && race && native !== race, `${native} ${race}`);
  const upload =
    /name: race-test-timings-[^\n]*\n\s+path: \|?\n?([\s\S]*?)\n\s+if-no-files-found/.exec(
      job,
    )[1];
  for (const file of [native, race]) assert.match(upload, new RegExp(file));
});

test("local race and native passes use separate timings without changing CI", () => {
  const pkg = "tangentgarden/physical";
  const skipped = [
    "TestLaceBowlLargestAtFullDetail",
    "TestFractalSmallDeepTriangle",
    "TestFractalDeepTriangleBuilds",
    "TestFractalDeepKochPackage",
    "TestFractalDeepTriangleKeepsItsPieces",
    "TestColoredTerraceParts",
  ];
  const race = targets(
    pkg,
    ...skipped,
    "TestSurfaceImplicitRefusals",
    "TestSimplifyThroughTheBuilder",
  );
  const durations = JSON.parse(readFileSync(durationsFile, "utf8"));
  const ci = packShards(race, durations, 3);
  const plan = localPlan(race, race, durations, 3);
  const cost = (pass, name) =>
    localPlan(targets(pkg, name), targets(pkg, name), durations, 1).find(
      (r) => r.pass === pass,
    ).seconds;
  for (const name of skipped) {
    assert.equal(cost("race", name), 0);
    assert.ok(cost("native", name) > 0, name);
  }
  for (const [pass, a, b] of [
    ["native", skipped[0], skipped[1]],
    ["race", "TestSurfaceImplicitRefusals", "TestSimplifyThroughTheBuilder"],
  ]) {
    assert.ok(
      !plan.some(
        (r) => r.pass === pass && r.names.includes(a) && r.names.includes(b),
      ),
    );
  }
  assert.deepEqual(packShards(race, durations, 3), ci);
});

test("local grouping stays stable when limiting active jobs, leaving CPU headroom by default", () => {
  const GiB = 2 ** 30;
  const budget = localPool(undefined, 16, 64 * GiB);
  assert.deepEqual(budget, { slots: 12, shards: 12 });
  assert.deepEqual(localPool(5, 16, 64 * GiB), { slots: 5, shards: 12 });
  assert.deepEqual(localPool(undefined, 16, 16 * GiB), { slots: 4, shards: 4 });
  assert.deepEqual(localPool(undefined, 1, 2 * GiB), { slots: 1, shards: 1 });
  for (const n of [0, -2, NaN, 2.5])
    assert.throws(() => localPool(n), /--jobs/);
});

// The local mode (#752) runs both passes on one machine from one pool.
test("a local pool takes a slot per core, at most one per 4 GiB of memory", () => {
  const GiB = 2 ** 30;
  assert.equal(localSlots(18, 128 * GiB), 18);
  assert.equal(localSlots(16, 32 * GiB), 8);
  assert.equal(localSlots(8, 33 * GiB), 8);
  assert.equal(localSlots(4, 3 * GiB), 1);
});

test("a local plan runs every target of each pass exactly once, longest run first", () => {
  const race = [
    ...targets("tangentgarden/physical", "TestLong", "TestMid", "TestShort"),
    ...targets("tangentgarden/engine", "TestA", "TestB"),
  ];
  // The native pass lists its own targets: a build tag can differ.
  const native = [...race, ...targets("tangentgarden/physical", "TestNoRace")];
  const durations = {
    serial: {
      "tangentgarden/physical": { TestLong: 100, TestMid: 40, TestShort: 30 },
      "tangentgarden/engine": { TestA: 20, TestB: 10 },
    },
  };
  const runs = localPlan(race, native, durations, 3);
  for (const [pass, all] of [
    ["race", race],
    ["native", native],
  ]) {
    const planned = runs
      .filter((r) => r.pass === pass)
      .flatMap((r) => r.names.map((name) => `${r.pkg} ${name}`));
    assert.deepEqual(planned.sort(), all.map(key).sort(), pass);
  }
  // physical's tests spread over the shards rather than running in turn.
  assert.equal(
    runs.filter((r) => r.pass === "race" && r.pkg.endsWith("physical")).length,
    3,
  );
  const seconds = runs.map((r) => r.seconds);
  assert.deepEqual(
    seconds,
    [...seconds].sort((a, b) => b - a),
  );
  assert.deepEqual(runs[0], {
    pass: "race",
    shard: runs[0].shard,
    pkg: "tangentgarden/physical",
    names: ["TestLong"],
    seconds: 100,
  });
  const nativeLong = runs.find(
    (r) => r.pass === "native" && r.names.includes("TestLong"),
  );
  assert.equal(nativeLong.seconds, 100 * nativeShare);
});

test("locally too, exempt targets run natively only and a parallel group shares one run", () => {
  const race = [
    ...targets("p", "TestHeavy", "TestP1", "TestP2", "TestP3", "TestS"),
    ...targets("q", "TestQ"),
  ];
  const plan = planOf({
    p: { exempt: ["TestHeavy"], parallel: ["TestP1", "TestP2", "TestP3"] },
  });
  const durations = {
    serial: { p: { TestHeavy: 500, TestS: 5 } },
    parallel: { p: { TestP1: 40, TestP2: 40, TestP3: 40 } },
  };
  for (const n of [2, 3, 6]) {
    const runs = localPlan(race, race, durations, n, plan);
    const names = (pass) =>
      runs
        .filter((r) => r.pass === pass)
        .flatMap((r) => r.names.map((name) => `${r.pkg} ${name}`))
        .sort();
    assert.deepEqual(names("native"), race.map(key).sort(), `${n}`);
    assert.deepEqual(
      names("race"),
      race
        .map(key)
        .filter((k) => k !== "p TestHeavy")
        .sort(),
      `${n}`,
    );
    const group = runs.filter(
      (r) => r.pass === "race" && r.names.some((x) => x.startsWith("TestP")),
    );
    assert.equal(group.length, 1, `${n}: the group in ${group.length} runs`);
    assert.deepEqual(
      group[0].names.filter((x) => x.startsWith("TestP")),
      ["TestP1", "TestP2", "TestP3"],
    );
  }
});

// A scratch module for real Go discovery: one test name in two packages,
// names that prefix each other, examples with and without output (Go lists
// and runs only the first), a fuzz target with seeds, a benchmark, a
// package without tests, a test that fails on request, and a package that
// lists a test but on request runs none.
const scratch = {
  "go.mod": "module scratch\n\ngo 1.22\n",
  "a/a.go": 'package a\n\nfunc Hello() string { return "hello" }\n',
  "a/a_test.go": `package a

import (
	"fmt"
	"testing"
)

func TestShared(t *testing.T) {}
func TestA(t *testing.T)      {}
func TestAB(t *testing.T)     { t.Run("sub", func(t *testing.T) {}) }

func ExampleHello() {
	fmt.Println(Hello())
	// Output: hello
}

func Example_quiet() { _ = Hello() }

func FuzzSeeds(f *testing.F) {
	f.Add(1)
	f.Add(2)
	f.Fuzz(func(t *testing.T, n int) {})
}

func BenchmarkHello(b *testing.B) {
	for range b.N {
		Hello()
	}
}
`,
  "b/b_test.go": `package b

import (
	"os"
	"testing"
	"time"
)

func TestShared(t *testing.T) {}

// Paused while the package's other tests run in turn.
func TestTopParallel(t *testing.T) {
	t.Parallel()
}

// Go's Elapsed for a test leaves out the time it waits for its parallel
// subtests, so the recorded duration has to come from the test's own span.
func TestParallelChildren(t *testing.T) {
	for _, name := range []string{"one", "two"} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			time.Sleep(600 * time.Millisecond)
		})
	}
}

func TestB(t *testing.T) {
	if os.Getenv("SCRATCH_FAIL") != "" {
		t.Fatal("failing on request")
	}
}
`,
  "c/c.go": "package c\n",
  // Names past ASCII, which the listing's parser once dropped (#888).
  "u/u_test.go": `package u

import (
	"fmt"
	"testing"
)

func TestΔ(t *testing.T)  {}
func Test𝔸２(t *testing.T) {}
func Test中文(t *testing.T) {}
func FuzzΣ(f *testing.F)  { f.Fuzz(func(t *testing.T, b []byte) {}) }
func Example_κι()         { fmt.Println("κ") // Output: κ
}
`,
  "e/e_test.go": `package e

import (
	"os"
	"testing"
)

// Skipped with a reason, which the record keeps (scripts/verify-observe.mjs).
func TestSkipped(t *testing.T) {
	t.Skip("needs a printer")
}

// Fails when SCRATCH_COVER names another coverage mode than the binary was
// built with ("" for none). Go's test cache keys on the variable.
func TestCoverMode(t *testing.T) {
	if want, ok := os.LookupEnv("SCRATCH_COVER"); ok && testing.CoverMode() != want {
		t.Fatalf("coverage mode %q, want %q", testing.CoverMode(), want)
	}
}
`,
  "d/d_test.go": `package d

import (
	"flag"
	"os"
	"testing"
)

// Lists TestD, but on request exits without running it, as a package
// whose run differs from its listing would.
func TestMain(m *testing.M) {
	flag.Parse()
	if os.Getenv("SCRATCH_DROP") != "" && flag.Lookup("test.list").Value.String() == "" {
		os.Exit(0)
	}
	os.Exit(m.Run())
}

func TestD(t *testing.T) {}
`,
};
const everyTarget = [
  "scratch/a ExampleHello",
  "scratch/a FuzzSeeds",
  "scratch/a TestA",
  "scratch/a TestAB",
  "scratch/a TestShared",
  "scratch/b TestB",
  "scratch/b TestParallelChildren",
  "scratch/b TestShared",
  "scratch/b TestTopParallel",
  "scratch/d TestD",
  "scratch/e TestCoverMode",
  "scratch/e TestSkipped",
  "scratch/u Example_κι",
  "scratch/u FuzzΣ",
  "scratch/u TestΔ",
  "scratch/u Test中文",
  "scratch/u Test𝔸２",
];
const script = fileURLToPath(new URL("./go-race.mjs", import.meta.url));

function runShard(dir, shard, env = {}, flags = []) {
  const timings = join(dir, `timings-${shard.replace("/", "-")}.json`);
  const result = spawnSync(
    process.execPath,
    [script, "--exempt", join(dir, "exempt.json"), ...flags, shard],
    {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        RACE_DURATIONS: join(dir, "durations.json"),
        RACE_TIMINGS: timings,
        ...env,
      },
    },
  );
  if (!existsSync(timings)) return { result, record: null, ran: [] };
  const record = JSON.parse(readFileSync(timings, "utf8"));
  const ran = Object.entries(record.packages).flatMap(([pkg, p]) =>
    Object.keys(p.tests).map((name) => `${pkg} ${name}`),
  );
  return { result, record, ran };
}

test("with real Go discovery, the shards together run every target exactly once", () => {
  const dir = mkdtempSync(join(tmpdir(), "tangent-go-race-"));
  try {
    for (const [file, text] of Object.entries(scratch)) {
      mkdirSync(join(dir, file, ".."), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
    writeFileSync(join(dir, "exempt.json"), '{"exempt":{},"joined":{}}');
    // Both TestShared lead their packages, so the two go to different
    // shards: a's to shard 1, then b's to the emptier shard 2.
    writeFileSync(
      join(dir, "durations.json"),
      JSON.stringify({
        serial: {
          "scratch/a": { TestShared: 10, TestA: 1 },
          "scratch/b": { TestShared: 10, TestB: 1 },
        },
      }),
    );
    for (const n of [3, 12]) {
      const ran = [];
      for (let k = 1; k <= n; k++) {
        const shard = runShard(dir, `${k}/${n}`);
        assert.equal(shard.result.status, 0, shard.result.stdout);
        assert.equal(typeof shard.record.listSeconds, "number");
        assert.equal(typeof shard.record.runSeconds, "number");
        // A shard given nothing runs nothing rather than everything.
        if (k > everyTarget.length)
          assert.deepEqual(shard.ran, [], `${k}/${n}`);
        ran.push(...shard.ran);
      }
      assert.deepEqual(ran.sort(), everyTarget, `${n} shards`);
    }
    const first = runShard(dir, "1/3");
    assert.ok(first.ran.includes("scratch/a TestShared"));
    assert.ok(!first.ran.includes("scratch/b TestShared"));

    // A test counts the time its parallel subtests take, and a parallel
    // test is marked as one.
    const whole = runShard(dir, "1/1").record.packages["scratch/b"];
    assert.ok(whole.tests.TestParallelChildren >= 0.5, JSON.stringify(whole));
    assert.deepEqual(whole.parallel, ["TestTopParallel"]);
    // Its time paused, waiting for TestParallelChildren, does not count.
    assert.ok(whole.tests.TestTopParallel < 0.3, JSON.stringify(whole));

    // A failing test fails its shard, and its output reaches the log.
    const failing = runShard(dir, "1/1", { SCRATCH_FAIL: "1" });
    assert.notEqual(failing.result.status, 0);
    assert.match(failing.result.stdout, /--- FAIL: TestB/);
    assert.match(failing.result.stdout, /failing on request/);
    assert.match(failing.result.stdout, /FAIL\s+scratch\/b/);
    assert.match(failing.result.stdout, /ok\s+scratch\/a/);
    // A skipped test keeps its seconds and is named, with its reason.
    const skips = runShard(dir, "1/1").record.packages["scratch/e"];
    assert.deepEqual(skips.skipped, { TestSkipped: "needs a printer" });
    assert.equal(typeof skips.tests.TestSkipped, "number");
    assert.equal(skips.ok, true);
    // The record names each package's outcome and its failing tests, which
    // the verification plan's comparison joins (scripts/verify-observe.mjs).
    assert.equal(failing.record.packages["scratch/b"].ok, false);
    assert.deepEqual(failing.record.packages["scratch/b"].failed, ["TestB"]);
    assert.equal(failing.record.packages["scratch/a"].ok, true);
    assert.equal(failing.record.packages["scratch/a"].failed, undefined);

    // A package that passes without running a planned test fails its shard.
    // TestMain reads SCRATCH_DROP before m.Run, where Go's test cache does
    // not see it, so this run bypasses the cache.
    const dropped = runShard(dir, "1/1", {
      SCRATCH_DROP: "1",
      GOFLAGS: "-count=1",
    });
    assert.notEqual(dropped.result.status, 0, dropped.result.stdout);
    assert.match(
      dropped.result.stdout,
      /scratch\/d: the tests run differ from the plan; not run: TestD\n/,
    );
    assert.match(dropped.result.stdout, /ok\s+scratch\/a/);
    // No test failed, but the package did.
    assert.equal(dropped.record.packages["scratch/d"].ok, false);
    assert.deepEqual(dropped.record.packages["scratch/d"].failed, []);

    // The native pass runs the same plan without race detection or
    // coverage (#887): together its shards run every target once.
    const native = [];
    for (let k = 1; k <= 3; k++) {
      const shard = runShard(dir, `${k}/3`, { SCRATCH_COVER: "" }, [
        "--native",
      ]);
      assert.equal(shard.result.status, 0, shard.result.stdout);
      assert.match(shard.result.stdout, new RegExp(`^Native shard ${k}/3: `));
      assert.equal(shard.record.mode, "native");
      assert.equal(shard.record.cover, undefined);
      assert.doesNotMatch(shard.result.stdout, /coverage: /);
      native.push(...shard.ran);
    }
    assert.deepEqual(native.sort(), everyTarget);
    // Coverage on request (make test-go-cover COVER_SHARD=k/n): the same
    // targets, built with coverage and marked so in the record.
    const covered = runShard(dir, "1/1", { SCRATCH_COVER: "set" }, [
      "--native",
      "--cover",
    ]);
    assert.equal(covered.result.status, 0, covered.result.stdout);
    assert.match(covered.result.stdout, /^Native \(coverage\) shard 1\/1: /);
    assert.match(covered.result.stdout, /ok\s+scratch\/a\s.*coverage: /);
    assert.equal(covered.record.cover, true);
    assert.deepEqual(covered.ran.sort(), everyTarget);
    // The probe sees the difference: the routine pass would fail it.
    const probe = runShard(dir, "1/1", { SCRATCH_COVER: "set" }, ["--native"]);
    assert.notEqual(probe.result.status, 0, probe.result.stdout);
    assert.match(probe.result.stdout, /coverage mode "", want "set"/);
    const raced = runShard(dir, "1/1", { SCRATCH_COVER: "" });
    assert.equal(raced.result.status, 0, raced.result.stdout);
    assert.doesNotMatch(raced.result.stdout, /coverage: /);
    // The race pass never measures coverage, and a refused flag runs nothing.
    const refused = runShard(dir, "1/1", {}, ["--cover"]);
    assert.notEqual(refused.result.status, 0);
    assert.match(refused.result.stderr, /--cover needs --native/);
    assert.doesNotMatch(refused.result.stdout, /shard 1\/1: /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The packages a verification plan selects, as `go test` patterns: each
// one directory of this module, never a pattern that could widen or
// escape it (#880).
test("selected packages become exact package patterns", () => {
  assert.deepEqual(packagePatterns(["engine", "engine/newton", "cmd/wasm"]), [
    "./engine",
    "./engine/newton",
    "./cmd/wasm",
  ]);
  assert.deepEqual(packagePatterns(["."]), ["."]);
  for (const bad of [[], ["../x"], ["/abs"], ["engine/..."], ["a b"], [""]])
    assert.throws(() => packagePatterns(bad), /package/, JSON.stringify(bad));
});

test("with real Go discovery, the local mode runs every target of both passes exactly once", () => {
  const dir = mkdtempSync(join(tmpdir(), "tangent-go-local-"));
  try {
    for (const [file, text] of Object.entries(scratch)) {
      mkdirSync(join(dir, file, ".."), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
    writeFileSync(join(dir, "durations.json"), "{}");
    writeFileSync(join(dir, "exempt.json"), '{"exempt":{},"joined":{}}');
    const local = (env = {}, flags = []) => {
      const timings = join(dir, "local.json");
      rmSync(timings, { force: true });
      const result = spawnSync(
        process.execPath,
        [
          script,
          "--local",
          "--jobs",
          "3",
          "--exempt",
          join(dir, "exempt.json"),
          ...flags,
        ],
        {
          cwd: dir,
          encoding: "utf8",
          env: {
            ...process.env,
            RACE_DURATIONS: join(dir, "durations.json"),
            RACE_TIMINGS: timings,
            ...env,
          },
        },
      );
      // A run that fails while listing writes no record.
      const record = existsSync(timings)
        ? JSON.parse(readFileSync(timings, "utf8"))
        : null;
      const ran = (pass) =>
        Object.entries(record[pass])
          .flatMap(([pkg, p]) => Object.keys(p.tests).map((n) => `${pkg} ${n}`))
          .sort();
      return { result, record, ran };
    };
    // Neither pass builds with coverage (#887).
    const run = local({ SCRATCH_COVER: "" });
    assert.equal(run.result.status, 0, run.result.stdout);
    assert.equal(run.record.mode, "local");
    assert.equal(run.record.slots, 3);
    assert.deepEqual(run.ran("race"), everyTarget);
    assert.deepEqual(run.ran("native"), everyTarget);
    // One line a package and pass, naming the pass.
    assert.doesNotMatch(run.result.stdout, /coverage/);
    assert.match(run.result.stdout, /^ok\s+scratch\/a\s+[\d.]+s\tnative$/m);
    assert.match(run.result.stdout, /^ok\s+scratch\/a\s+[\d.]+s\trace$/m);
    assert.equal(run.result.stdout.match(/^ok\s+scratch\/a\s/gm).length, 2);
    assert.match(run.result.stdout, /^ok\s+scratch\/d\s.*race/m);
    // Coverage is a native shard's on request, not the pool's.
    const covering = local({}, ["--cover"]);
    assert.notEqual(covering.result.status, 0);
    assert.match(covering.result.stderr, /make test-go-cover/);
    assert.equal(covering.record, null);

    // The record keeps each package's outcome, as a shard's does: what was
    // due, whether it passed, and its skips (#888 review).
    assert.equal(run.record.race["scratch/e"].ok, true);
    assert.deepEqual(run.record.race["scratch/e"].skipped, {
      TestSkipped: "needs a printer",
    });
    assert.deepEqual(run.record.native["scratch/a"].planned, [
      "ExampleHello",
      "FuzzSeeds",
      "TestA",
      "TestAB",
      "TestShared",
    ]);
    const failing = local({ SCRATCH_FAIL: "1" });
    assert.notEqual(failing.result.status, 0);
    for (const pass of ["race", "native"]) {
      assert.equal(failing.record[pass]["scratch/b"].ok, false, pass);
      assert.deepEqual(failing.record[pass]["scratch/b"].failed, ["TestB"]);
    }
    assert.match(failing.result.stdout, /--- FAIL: TestB/);
    assert.match(failing.result.stdout, /failing on request/);
    assert.match(failing.result.stdout, /FAIL\s+scratch\/b/);

    // `make verify-change` runs the packages a plan selects, both passes
    // and every target of each, and nothing else (#880).
    const chosen = local({}, ["--packages", "a d"]);
    assert.equal(chosen.result.status, 0, chosen.result.stdout);
    const only = (pkgs) =>
      everyTarget.filter((t) => pkgs.includes(t.split(" ")[0]));
    assert.deepEqual(chosen.ran("race"), only(["scratch/a", "scratch/d"]));
    assert.deepEqual(chosen.ran("native"), only(["scratch/a", "scratch/d"]));
    assert.ok(only(["scratch/a"]).length && only(["scratch/d"]).length);
    // The record names what each pass listed, so a reader can tell a
    // pass that ran nothing from one that had nothing to run.
    assert.deepEqual(chosen.record.planned, {
      race: ["scratch/a", "scratch/d"],
      native: ["scratch/a", "scratch/d"],
    });
    // The record holds as a whole or not at all: an entry of a package the
    // run was not given stops it too, before anything runs (#919).
    const recordOf = (record) =>
      writeFileSync(join(dir, "exempt.json"), JSON.stringify(record));
    for (const [record, why] of [
      [
        { exempt: { "scratch/b": ["TestTopParallel"] } },
        /scratch\/b TestTopParallel cannot be exempt from race/,
      ],
      [
        { exempt: { "scratch/b": ["TestGone"] } },
        /scratch\/b TestGone is recorded as exempt, but Go does not list it/,
      ],
      [
        { exempt: { "scratch/gone": ["TestA"] } },
        /scratch\/gone is recorded, but Go does not list it/,
      ],
    ]) {
      recordOf(record);
      const refused = local({}, ["--packages", "a d"]);
      assert.notEqual(refused.result.status, 0, String(why));
      assert.match(refused.result.stderr, why);
      assert.equal(refused.record, null);
    }
    recordOf({ exempt: {}, joined: {} });
    // A package Go cannot find fails the run rather than running nothing.
    const missing = local({}, ["--packages", "a nowhere"]);
    assert.notEqual(missing.result.status, 0);
    assert.equal(missing.record, null);

    const dropped = local({ SCRATCH_DROP: "1", GOFLAGS: "-count=1" });
    assert.notEqual(dropped.result.status, 0, dropped.result.stdout);
    assert.match(
      dropped.result.stdout,
      /scratch\/d: the tests run differ from the plan; not run: TestD\n/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The guard's record with real Go: exempt targets run in the native pass
// alone and are named in the race pass's records; a package's top-level
// parallel group runs in one race invocation; and a record the guard
// cannot prove stops the pass before anything runs (#888).
test("with real Go discovery, recorded exemptions run natively only and a refused record runs nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "tangent-go-exempt-"));
  try {
    for (const [file, text] of Object.entries(scratch)) {
      mkdirSync(join(dir, file, ".."), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
    writeFileSync(join(dir, "durations.json"), "{}");
    const exempt = [
      "scratch/a ExampleHello",
      "scratch/a TestA",
      "scratch/u TestΔ",
    ];
    const record = (entries) =>
      writeFileSync(
        join(dir, "exempt.json"),
        JSON.stringify({
          exempt: Object.groupBy(entries, (k) => k.split(" ")[0]),
          joined: {},
        }).replace(/"scratch\/[a-z] ([^"]+)"/g, '"$1"'),
      );
    record(exempt);
    const raced = [];
    const named = [];
    for (let k = 1; k <= 3; k++) {
      const shard = runShard(dir, `${k}/3`);
      assert.equal(
        shard.result.status,
        0,
        shard.result.stdout + shard.result.stderr,
      );
      raced.push(...shard.ran);
      for (const [pkg, p] of Object.entries(shard.record.packages))
        named.push(...(p.exempt ?? []).map((n) => `${pkg} ${n}`));
      assert.deepEqual(shard.record.plan.groups, {
        "scratch/b": ["TestTopParallel"],
      });
      assert.deepEqual(shard.record.plan.exempt, {
        "scratch/a": ["ExampleHello", "TestA"],
        "scratch/u": ["TestΔ"],
      });
    }
    assert.deepEqual(
      raced.sort(),
      everyTarget.filter((t) => !exempt.includes(t)),
    );
    assert.deepEqual(named.sort(), exempt);
    const native = [];
    for (let k = 1; k <= 3; k++)
      native.push(...runShard(dir, `${k}/3`, {}, ["--native"]).ran);
    assert.deepEqual(native.sort(), everyTarget);

    // Locally too, and the record names them where the race results go.
    const timings = join(dir, "local.json");
    const local = spawnSync(
      process.execPath,
      [script, "--local", "--jobs", "2", "--exempt", join(dir, "exempt.json")],
      {
        cwd: dir,
        encoding: "utf8",
        env: {
          ...process.env,
          RACE_DURATIONS: join(dir, "durations.json"),
          RACE_TIMINGS: timings,
        },
      },
    );
    assert.equal(local.status, 0, local.stdout + local.stderr);
    const localRecord = JSON.parse(readFileSync(timings, "utf8"));
    const localRan = (pass) =>
      Object.entries(localRecord[pass])
        .flatMap(([pkg, p]) => Object.keys(p.tests).map((n) => `${pkg} ${n}`))
        .sort();
    assert.deepEqual(
      localRan("race"),
      everyTarget.filter((t) => !exempt.includes(t)),
    );
    assert.deepEqual(localRan("native"), everyTarget);
    assert.deepEqual(localRecord.race["scratch/a"].exempt, [
      "ExampleHello",
      "TestA",
    ]);
    assert.match(local.stdout, /3 run natively only/);

    // A record of a test that calls t.Parallel: refused, and nothing runs.
    record([...exempt, "scratch/b TestTopParallel"]);
    for (const flags of [[], ["--native"]]) {
      const refused = runShard(dir, "1/1", {}, flags);
      assert.notEqual(refused.result.status, 0);
      assert.match(
        refused.result.stderr,
        /scratch\/b TestTopParallel cannot be exempt from race: it reaches testing Parallel/,
      );
      assert.equal(refused.record, null);
    }
    // The record comes from the argument alone: an inherited RACE_EXEMPT
    // naming another record changes nothing (#888 review).
    writeFileSync(join(dir, "fine.json"), '{"exempt":{},"joined":{}}');
    const inherited = runShard(dir, "1/1", {
      RACE_EXEMPT: join(dir, "fine.json"),
    });
    assert.notEqual(inherited.result.status, 0);
    assert.match(inherited.result.stderr, /TestTopParallel cannot be exempt/);
    // A renamed or removed test still recorded: refused too.
    record([...exempt, "scratch/a TestRenamed"]);
    const stale = runShard(dir, "1/1");
    assert.notEqual(stale.result.status, 0);
    assert.match(
      stale.result.stderr,
      /TestRenamed is recorded as exempt, but Go does not list it/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
