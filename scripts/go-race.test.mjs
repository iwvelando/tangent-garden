import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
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
import {
  checkRan,
  durationOf,
  inventory,
  packShards,
  packageRuns,
  parseShard,
  runPattern,
  shardSeconds,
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

test("the shards together plan every target exactly once, whatever the order it was listed in", () => {
  const all = inventory(listing);
  const durations = { "tangentgarden/engine": { TestA: 5, TestB: 2 } };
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
    a: { T10: 10, T9: 9, T8: 8, T1: 1 },
    b: { U6: 6, U5: 5 },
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
  const time = durationOf(all, durations);
  assert.equal(shardSeconds(shards[0], time, 4), 11);
  assert.equal(shardSeconds(shards[1], time, 4), 17);
});

test("equal durations break ties by shard total, then by the lowest shard", () => {
  const all = targets("p", "TestA", "TestB", "TestC", "TestD");
  const shards = packShards(all, {}, 3).map((s) => s.map(key));
  assert.deepEqual(shards, [["p TestA", "p TestD"], ["p TestB"], ["p TestC"]]);
});

test("an unseen test counts as its package's mean, and a new package as the overall mean", () => {
  const durations = {
    old: { TestSlow: 100, TestFast: 20, TestRemoved: 1000 },
    other: { TestOther: 3 },
  };
  const all = [
    ...targets("old", "TestFast", "TestNew", "TestSlow"),
    ...targets("other", "TestOther"),
    ...targets("fresh", "TestBrandNew"),
  ];
  // TestRemoved no longer exists, so it counts toward no mean.
  const time = durationOf(all, durations);
  assert.equal(time({ pkg: "old", name: "TestNew" }), 60);
  assert.equal(time({ pkg: "fresh", name: "TestBrandNew" }), 41);
  assert.equal(time({ pkg: "old", name: "TestSlow" }), 100);
  // With no durations at all every target counts the same.
  assert.equal(shardSeconds(all, durationOf(all, {}), 1), 5);
});

test("a shard's time schedules its packages' chains, longest first, on the runner's cores", () => {
  const durations = { a: { T: 10 }, b: { T: 6 }, c: { T: 5 }, d: { T: 4 } };
  const all = ["a", "b", "c", "d"].flatMap((p) => targets(p, "T"));
  const time = durationOf(all, durations);
  assert.equal(shardSeconds(all, time, 4), 10);
  // Two cores: a=10 | b=6, then c joins b (11), then d joins a (14).
  assert.equal(shardSeconds(all, time, 2), 14);
  assert.equal(shardSeconds(all, time, 1), 25);
  assert.equal(shardSeconds([], time, 4), 0);
});

test("a shard runs only the packages it was given, longest chain first, each with its own names", () => {
  const durations = { a: { TestA: 1, TestAB: 1 }, b: { TestShared: 9 } };
  const shard = [
    ...targets("a", "TestA", "TestAB"),
    ...targets("b", "TestShared"),
  ];
  const time = durationOf(shard, durations);
  assert.deepEqual(packageRuns(shard, time), [
    { pkg: "b", names: ["TestShared"] },
    { pkg: "a", names: ["TestA", "TestAB"] },
  ]);
  assert.deepEqual(packageRuns([], time), []);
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

// A scratch module for real Go discovery: one test name in two packages,
// names that prefix each other, examples with and without output (Go lists
// and runs only the first), a fuzz target with seeds, a benchmark, a
// package without tests and a test that fails on request.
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
];
const script = fileURLToPath(new URL("./go-race.mjs", import.meta.url));

function runShard(dir, shard, env = {}) {
  const timings = join(dir, `timings-${shard.replace("/", "-")}.json`);
  const result = spawnSync(process.execPath, [script, shard], {
    cwd: dir,
    encoding: "utf8",
    env: {
      ...process.env,
      RACE_DURATIONS: join(dir, "durations.json"),
      RACE_TIMINGS: timings,
      ...env,
    },
  });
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
    // Both TestShared lead their packages, so the two go to different
    // shards: a's to shard 1, then b's to the emptier shard 2.
    writeFileSync(
      join(dir, "durations.json"),
      JSON.stringify({
        "scratch/a": { TestShared: 10, TestA: 1 },
        "scratch/b": { TestShared: 10, TestB: 1 },
      }),
    );
    for (const n of [3, 9]) {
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

    // A test counts the time its parallel subtests take.
    const whole = runShard(dir, "1/1");
    const seconds = whole.record.packages["scratch/b"].tests;
    assert.ok(seconds.TestParallelChildren >= 0.5, JSON.stringify(seconds));

    // A failing test fails its shard, and its output reaches the log.
    const failing = runShard(dir, "1/1", { SCRATCH_FAIL: "1" });
    assert.notEqual(failing.result.status, 0);
    assert.match(failing.result.stdout, /--- FAIL: TestB/);
    assert.match(failing.result.stdout, /failing on request/);
    assert.match(failing.result.stdout, /FAIL\s+scratch\/b/);
    assert.match(failing.result.stdout, /ok\s+scratch\/a/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
