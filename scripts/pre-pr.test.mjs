import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { digestTree, prePrStages, runPrePr } from "./pre-pr.mjs";

// A runner that records each stage's start and end, lets the event loop
// turn between them so that stages side by side interleave, and fails the
// stages named. A stopped stage ends at once, unsuccessfully.
function fake({ fail = [], digests = ["a", "a"], dirty = "" } = {}) {
  const events = [];
  let clock = 0;
  const turns = { "test-go": 8 };
  return {
    events,
    deps: {
      run: async (stage, { signal }) => {
        events.push(`start ${stage.name}`);
        for (let k = 0; k < (turns[stage.name] ?? 2); k++) {
          if (signal?.aborted) {
            events.push(`stopped ${stage.name}`);
            return false;
          }
          clock += 1;
          await new Promise((r) => setImmediate(r));
        }
        events.push(`end ${stage.name}`);
        return !fail.includes(stage.name);
      },
      digest: () => digests.shift(),
      dirty: () => dirty,
      log: () => {},
      now: () => clock * 1000,
    },
  };
}

const position = (events, e) => {
  const i = events.indexOf(e);
  assert.ok(i >= 0, `${e} in ${events.join(", ")}`);
  return i;
};

test("the stages are check's, each alone, the Go passes beside the quick ones and the build", () => {
  const { together, after } = prePrStages({ darwin: true });
  assert.deepEqual(
    together.map((lane) => lane.map((s) => s.name)),
    [
      ["test-go"],
      [
        "format-check",
        "vet",
        "test-scripts",
        "typecheck",
        "test-wasm",
        "build",
      ],
    ],
  );
  assert.deepEqual(
    after.map((s) => s.name),
    ["thumbnails", "build", "test-browser", "test-webkit"],
  );
  // Each stage after the first build reuses it, unless thumbnails changed
  // what the build reads.
  for (const s of after)
    if (s.name !== "build") assert.ok(s.args.includes("SKIP_BUILD=1"), s.name);
  assert.equal(after[1].onlyIfChanged, true);
  assert.deepEqual(
    prePrStages({ darwin: false }).after.map((s) => s.name),
    ["thumbnails", "build", "test-browser"],
  );
});

test("the Go passes run beside the quick stages; thumbnails and the browsers wait for both", async () => {
  const { events, deps } = fake();
  const result = await runPrePr({ darwin: true, ...deps });
  assert.equal(result.ok, true);
  // Go starts first and is still running when format-check and vet end.
  assert.ok(
    position(events, "end vet") < position(events, "end test-go"),
    events.join(", "),
  );
  assert.ok(
    position(events, "start format-check") < position(events, "end test-go"),
  );
  // The quick lane runs in turn.
  for (const [a, b] of [
    ["format-check", "vet"],
    ["vet", "test-scripts"],
    ["typecheck", "test-wasm"],
    ["test-wasm", "build"],
  ])
    assert.ok(position(events, `end ${a}`) < position(events, `start ${b}`));
  const thumbnails = position(events, "start thumbnails");
  assert.ok(position(events, "end test-go") < thumbnails);
  assert.ok(position(events, "end build") < thumbnails);
  assert.ok(
    position(events, "end thumbnails") < position(events, "start test-browser"),
  );
  assert.ok(
    position(events, "end test-browser") <
      position(events, "start test-webkit"),
  );
  // Thumbnails left the gallery as it was: one build in all.
  assert.equal(events.filter((e) => e === "start build").length, 1);
  // Each stage's seconds, Go's marked as beside the others.
  assert.deepEqual(
    result.times.map((t) => t.name),
    [
      "test-go",
      "format-check",
      "vet",
      "test-scripts",
      "typecheck",
      "test-wasm",
      "build",
      "thumbnails",
      "test-browser",
      "test-webkit",
      "pre-pr",
    ],
  );
  assert.equal(result.times[0].beside, true);
  assert.ok(!result.times[1].beside);
  // Wall seconds: Go's span covers the quick lane's, and the whole run's
  // covers every stage's.
  const seconds = Object.fromEntries(
    result.times.map((t) => [t.name, t.seconds]),
  );
  assert.ok(seconds["test-go"] >= seconds.vet + seconds["format-check"]);
  assert.ok(seconds["pre-pr"] >= seconds["test-go"] + seconds["test-webkit"]);
});

test("thumbnails that change the gallery rebuild before the browsers", async () => {
  const { events, deps } = fake({ digests: ["a", "b"] });
  assert.equal((await runPrePr({ darwin: true, ...deps })).ok, true);
  const builds = events
    .map((e, i) => [e, i])
    .filter(([e]) => e === "start build")
    .map(([, i]) => i);
  assert.equal(builds.length, 2);
  assert.ok(position(events, "end thumbnails") < builds[1]);
  assert.ok(builds[1] < position(events, "start test-browser"));
});

test("a failure stops the stage beside it and every later one, and names them", async () => {
  const { events, deps } = fake({ fail: ["vet"] });
  const result = await runPrePr({ darwin: true, ...deps });
  assert.equal(result.ok, false);
  assert.equal(result.failed, "vet");
  assert.ok(events.includes("stopped test-go"), events.join(", "));
  assert.ok(!events.includes("start test-scripts"));
  assert.ok(!events.includes("start thumbnails"));
  assert.deepEqual(result.notRun, [
    "test-go",
    "test-scripts",
    "typecheck",
    "test-wasm",
    "build",
    "thumbnails",
    "test-browser",
    "test-webkit",
  ]);

  const late = fake({ fail: ["test-browser"] });
  const after = await runPrePr({ darwin: true, ...late.deps });
  assert.equal(after.failed, "test-browser");
  assert.deepEqual(after.notRun, ["test-webkit"]);
});

test("regenerated gallery files left uncommitted fail the run", async () => {
  const { deps } = fake({ dirty: " M web/examples/thumbnails.json\n" });
  const result = await runPrePr({ darwin: false, ...deps });
  assert.equal(result.ok, false);
  assert.equal(result.failed, "gallery");
});

test("a tree's digest follows its files' paths and contents", () => {
  const dir = mkdtempSync(join(tmpdir(), "tangent-pre-pr-"));
  try {
    mkdirSync(join(dir, "a"));
    writeFileSync(join(dir, "a", "x.png"), "one");
    writeFileSync(join(dir, "t.json"), "{}");
    const first = digestTree(dir);
    assert.equal(digestTree(dir), first);
    writeFileSync(join(dir, "a", "x.png"), "two");
    const second = digestTree(dir);
    assert.notEqual(second, first);
    writeFileSync(join(dir, "a", "y.png"), "");
    assert.notEqual(digestTree(dir), second);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
