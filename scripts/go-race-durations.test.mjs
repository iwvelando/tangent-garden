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
import { averageRuns } from "./go-race-durations.mjs";

const script = fileURLToPath(
  new URL("./go-race-durations.mjs", import.meta.url),
);

// One shard's timing record, as scripts/go-race.mjs writes it.
const record = (shard, packages) => ({
  shard,
  listSeconds: 40,
  runSeconds: 600,
  packages,
});

test("each test takes its mean over the runs that recorded it, by package", () => {
  const first = [
    record("1/2", { a: { tests: { TestShared: 10, TestOnlyA: 1 } } }),
    record("2/2", { b: { tests: { TestShared: 30 } } }),
  ];
  // The second run lost shard 2 (canceled before it uploaded).
  const second = [
    record("1/2", { a: { tests: { TestShared: 20, TestOnlyA: 2 } } }),
  ];
  assert.deepEqual(averageRuns([first, second]), {
    serial: { a: { TestOnlyA: 1.5, TestShared: 15 }, b: { TestShared: 30 } },
    parallel: {},
  });
});

test("a test cut off before it finished counts at least as long as it had run", () => {
  const first = [record("1/1", { a: { tests: { TestSlow: 100, TestB: 2 } } })];
  const second = [
    record("1/1", {
      a: { tests: { TestB: 4 }, unfinished: { TestSlow: 300, TestNew: 50 } },
    }),
  ];
  assert.deepEqual(averageRuns([first, second]), {
    serial: { a: { TestB: 3, TestNew: 50, TestSlow: 300 } },
    parallel: {},
  });
  assert.deepEqual(averageRuns([first]), {
    serial: { a: { TestB: 2, TestSlow: 100 } },
    parallel: {},
  });
});

test("durations are rounded to hundredths, and names no run recorded are dropped", () => {
  const run = [record("1/1", { a: { tests: { TestTiny: 0.0042, T: 1.236 } } })];
  assert.deepEqual(averageRuns([run]), {
    serial: { a: { T: 1.24, TestTiny: 0 } },
    parallel: {},
  });
  assert.deepEqual(averageRuns([]), { serial: {}, parallel: {} });
});

test("a test any run marked parallel is recorded as parallel", () => {
  const first = [
    record("1/1", {
      a: { tests: { TestP: 10, TestS: 1 }, parallel: ["TestP"] },
    }),
  ];
  const second = [
    record("1/1", { a: { unfinished: { TestQ: 5 }, parallel: ["TestQ"] } }),
  ];
  assert.deepEqual(averageRuns([first, second]), {
    serial: { a: { TestS: 1 } },
    parallel: { a: { TestP: 10, TestQ: 5 } },
  });
});

test("the command averages run directories into the durations file", () => {
  const dir = mkdtempSync(join(tmpdir(), "tangent-race-durations-"));
  try {
    for (const [run, seconds] of [
      ["101", 10],
      ["102", 20],
    ]) {
      const shardDir = join(dir, run, "race-test-timings-1");
      mkdirSync(shardDir, { recursive: true });
      writeFileSync(
        join(shardDir, "race-timings.json"),
        JSON.stringify(record("1/1", { a: { tests: { TestA: seconds } } })),
      );
    }
    const out = join(dir, "durations.json");
    const result = spawnSync(
      process.execPath,
      [script, "--out", out, join(dir, "101"), join(dir, "102")],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(readFileSync(out, "utf8")), {
      serial: { a: { TestA: 15 } },
      parallel: {},
    });
    assert.match(result.stdout, /1 test in 1 package from 2 runs/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a native share's records average into their own map, apart from the race durations (#853)", () => {
  const native = (shard, packages) => ({
    ...record(shard, packages),
    mode: "native",
  });
  const first = [
    record("1/1", { a: { tests: { TestSkipped: 0.01, TestB: 8 } } }),
    native("1/1", { a: { tests: { TestSkipped: 40, TestB: 2 } } }),
  ];
  // A run before native records were kept, and one whose native step
  // stopped at its limit with TestSkipped running.
  const second = [
    record("1/1", { a: { tests: { TestSkipped: 0.03, TestB: 10 } } }),
  ];
  const third = [
    record("1/1", { a: { tests: { TestSkipped: 0.02, TestB: 9 } } }),
    native("1/1", {
      a: { tests: { TestB: 4 }, unfinished: { TestSkipped: 70 } },
    }),
  ];
  assert.deepEqual(averageRuns([first, second, third]), {
    serial: { a: { TestB: 9, TestSkipped: 0.02 } },
    parallel: {},
    native: { a: { TestB: 3, TestSkipped: 70 } },
  });
});
