import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const script = fileURLToPath(new URL("./test-durations.mjs", import.meta.url));
const spec = (file, ...durations) => ({
  file,
  tests: [{ results: durations.map((duration) => ({ duration })) }],
});

// The spec files a test's checkout has on disk.
const specsOnDisk = (dir, ...files) => {
  mkdirSync(join(dir, "tests"), { recursive: true });
  for (const file of files) writeFileSync(join(dir, "tests", file), "");
};

test("timings belong to the spec that runs a shared helper, including nested describes", () => {
  const dir = mkdtempSync(join(tmpdir(), "tangent-test-durations-"));
  try {
    specsOnDisk(dir, "first.spec.ts", "second.spec.ts", "ordinary.spec.ts");
    const report = join(dir, "report.json");
    writeFileSync(
      report,
      JSON.stringify({
        suites: [
          {
            file: "first.spec.ts",
            specs: [spec("shared.ts", 1500, 500)],
            suites: [{ file: "shared.ts", specs: [spec("shared.ts", 3000)] }],
          },
          { file: "second.spec.ts", specs: [spec("shared.ts", 6000)] },
          { file: "ordinary.spec.ts", specs: [spec("ordinary.spec.ts", 100)] },
        ],
      }),
    );
    const result = spawnSync(process.execPath, [script, report], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(
      JSON.parse(readFileSync(join(dir, "tests/test-durations.json"), "utf8")),
      {
        "first.spec.ts": 5,
        "ordinary.spec.ts": 1,
        "second.spec.ts": 6,
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("several runs average each file over the runs that recorded it", () => {
  const dir = mkdtempSync(join(tmpdir(), "tangent-test-durations-"));
  try {
    specsOnDisk(dir, "both.spec.ts", "late.spec.ts");
    const shard = (run, n, suites) => {
      mkdirSync(join(dir, run, `chromium-test-timings-${n}`), {
        recursive: true,
      });
      writeFileSync(
        join(dir, run, `chromium-test-timings-${n}`, "test-timings.json"),
        JSON.stringify({ suites }),
      );
    };
    const suite = (file, ...durations) => ({
      file,
      specs: [spec(file, ...durations)],
    });
    // Run one has both shards; run two lost the shard that ran "late".
    shard("1", 1, [suite("both.spec.ts", 2000, 2000)]);
    shard("1", 2, [suite("late.spec.ts", 7000)]);
    shard("2", 1, [suite("both.spec.ts", 8000), suite("late.spec.ts", 1000)]);
    shard("2", 2, [suite("late.spec.ts", 2000)]);
    shard("3", 1, [suite("both.spec.ts", 3000)]);
    const result = spawnSync(
      process.execPath,
      [script, join(dir, "1"), join(dir, "2"), join(dir, "3")],
      { cwd: dir, encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(
      JSON.parse(readFileSync(join(dir, "tests/test-durations.json"), "utf8")),
      // both: (4 + 8 + 3) / 3; late: (7 + 3) / 2, its two shards in run
      // two summed as one run.
      { "both.spec.ts": 5, "late.spec.ts": 5 },
    );
    assert.match(result.stdout, /3 runs/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A refresh can miss a shard: canceled, cut off at its limit, or never
// acquired by a runner. Its files keep their previous seconds rather than
// falling back to the average of the rest, which for a heavy file would
// pack it as a fraction of its work (#878). A file no longer on disk keeps
// nothing, and every file a run did record takes its new mean.
test("a refresh missing a shard keeps the previous seconds of files it did not see", () => {
  const dir = mkdtempSync(join(tmpdir(), "tangent-test-durations-"));
  try {
    specsOnDisk(dir, "seen.spec.ts", "heavy.spec.ts", "new.spec.ts");
    writeFileSync(
      join(dir, "tests/test-durations.json"),
      JSON.stringify({
        "seen.spec.ts": 10,
        "heavy.spec.ts": 900,
        "gone.spec.ts": 50,
      }),
    );
    const report = join(dir, "report.json");
    writeFileSync(
      report,
      JSON.stringify({
        suites: [
          { file: "seen.spec.ts", specs: [spec("seen.spec.ts", 20000)] },
          { file: "new.spec.ts", specs: [spec("new.spec.ts", 30000)] },
        ],
      }),
    );
    const result = spawnSync(process.execPath, [script, report], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(
      JSON.parse(readFileSync(join(dir, "tests/test-durations.json"), "utf8")),
      { "heavy.spec.ts": 900, "new.spec.ts": 30, "seen.spec.ts": 20 },
    );
    assert.match(result.stdout, /kept heavy\.spec\.ts/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The durations describe the files that run now. An older run can record
// a file since deleted or renamed; it gets no entry, or a stale weight
// would linger in the schedule.
test("a file no longer on disk gets no duration, even when a run recorded it", () => {
  const dir = mkdtempSync(join(tmpdir(), "tangent-test-durations-"));
  try {
    specsOnDisk(dir, "kept.spec.ts");
    const report = join(dir, "report.json");
    writeFileSync(
      report,
      JSON.stringify({
        suites: [
          { file: "kept.spec.ts", specs: [spec("kept.spec.ts", 4000)] },
          { file: "gone.spec.ts", specs: [spec("gone.spec.ts", 9000)] },
        ],
      }),
    );
    const result = spawnSync(process.execPath, [script, report], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(
      JSON.parse(readFileSync(join(dir, "tests/test-durations.json"), "utf8")),
      { "kept.spec.ts": 4 },
    );
    assert.match(result.stdout, /left out gone\.spec\.ts/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
