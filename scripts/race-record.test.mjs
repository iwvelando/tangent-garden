// The planner's own reading of the race pass's record and the accounting of
// a run that changes it (scripts/race-record.mjs, #919).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  exemptionGaps,
  exemptionSkips,
  goCounts,
  parseRaceRecord,
  raceRecordChange,
} from "./race-record.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const recordFile = join(root, "scripts", "go-race-exempt.json");
const text = (exempt, joined = { "m/a": { TestJ: "sha256:1" } }) =>
  JSON.stringify({ exempt, joined }, null, 2);

test("the committed record reads as JSON does", () => {
  const committed = readFileSync(recordFile, "utf8");
  assert.deepEqual(parseRaceRecord(committed), JSON.parse(committed));
});

// Each case is one a lenient reader would take for some record: JSON.parse
// keeps the last of two equal keys, for one.
const malformed = {
  "a package twice": '{"exempt":{"m/a":["TestA"],"m/a":["TestB"]}}',
  "exempt twice": '{"exempt":{"m/a":["TestA"]},"exempt":{}}',
  "joined twice": '{"exempt":{},"joined":{},"joined":{"m/a":{"T":"h"}}}',
  "a join twice": '{"exempt":{},"joined":{"m/a":{"T":"h","T":"g"}}}',
  "a name twice": '{"exempt":{"m/a":["TestA","TestA"]}}',
  "a key spelled with an escape":
    '{"exempt":{"m/a":["TestA"],"m\\u002fa":["TestB"]}}',
  "an unknown key": '{"exempt":{},"extra":{}}',
  "no exempt": '{"joined":{}}',
  "a null": '{"exempt":null}',
  "a null list": '{"exempt":{"m/a":null}}',
  "an empty list": '{"exempt":{"m/a":[]}}',
  "an empty name": '{"exempt":{"m/a":[""]}}',
  "a number": '{"exempt":{"m/a":[1]}}',
  "a name Go never lists": '{"exempt":{"m/a":["BenchmarkA"]}}',
  "a pattern for a name": '{"exempt":{"m/a":["Test.*"]}}',
  "a package pattern": '{"exempt":{"m/...":["TestA"]}}',
  "a trailing comma": '{"exempt":{"m/a":["TestA",]}}',
  "a missing comma": '{"exempt":{"m/a":["TestA" "TestB"]}}',
  "a comment": '{"exempt":{} /* none */}',
  "more after it": '{"exempt":{}}{}',
  "a cut": '{"exempt":{"m/a":["TestA"',
  "a byte order mark": '\ufeff{"exempt":{}}',
  "an undecodable byte": '{"exempt":{"m/a":["Test\ufffd"]}}',
  "a key JavaScript drops": '{"exempt":{"__proto__":["TestA"]}}',
  "a list": "[]",
  nothing: "",
};
test("anything but one plain record is refused", () => {
  for (const [what, bad] of Object.entries(malformed))
    assert.throws(() => parseRaceRecord(bad), Error, what);
});

// The planner may only take for a record what the guard does: its reader is
// stricter, never looser.
test("the guard refuses every malformed record the planner could have narrowed", () => {
  const dir = mkdtempSync(join(tmpdir(), "race-record-"));
  try {
    const guard = join(dir, "raceguard");
    const built = spawnSync(
      "go",
      ["build", "-o", guard, "./scripts/raceguard"],
      {
        cwd: root,
        encoding: "utf8",
      },
    );
    assert.equal(built.status, 0, built.stderr);
    writeFileSync(join(dir, "go.mod"), "module m\n\ngo 1.25\n");
    writeFileSync(
      join(dir, "a_test.go"),
      'package a\n\nimport "testing"\n\nfunc TestA(t *testing.T) {}\n',
    );
    const run = (record) => {
      const file = join(dir, "record.json");
      writeFileSync(file, record);
      return spawnSync(guard, ["-C", dir, "-record", file], {
        encoding: "utf8",
      });
    };
    const fine = run('{"exempt":{"m":["TestA"]},"joined":{}}');
    assert.equal(fine.status, 0, fine.stderr);
    for (const [what, bad] of Object.entries(malformed))
      assert.notEqual(run(bad).status, 0, what);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a change of the record is which targets it adds and returns to race", () => {
  const before = text({ "m/a": ["TestA", "TestB"], "m/b": ["TestC"] });
  const of = (exempt, joined) => raceRecordChange(before, text(exempt, joined));
  assert.deepEqual(
    of({ "m/a": ["TestA", "TestB", "TestD"], "m/b": ["TestC"] }),
    {
      added: { "m/a": ["TestD"] },
      removed: {},
      exempt: { "m/a": 3 },
    },
  );
  // A renamed test, and a package that keeps none.
  assert.deepEqual(of({ "m/a": ["TestB", "TestA2"] }), {
    added: { "m/a": ["TestA2"] },
    removed: { "m/a": ["TestA"], "m/b": ["TestC"] },
    exempt: { "m/a": 2, "m/b": 0 },
  });
  // Order and layout say nothing.
  assert.deepEqual(
    raceRecordChange(
      before,
      JSON.stringify({
        joined: { "m/a": { TestJ: "sha256:1" } },
        exempt: { "m/b": ["TestC"], "m/a": ["TestB", "TestA"] },
      }),
    ),
    { added: {}, removed: {}, exempt: {} },
  );
});

test("a change of the reviewed joins, or a side that does not read, is refused", () => {
  const before = text({ "m/a": ["TestA"] });
  for (const joined of [
    {},
    { "m/a": { TestJ: "sha256:2" } },
    { "m/a": { TestJ: "sha256:1", TestK: "sha256:3" } },
    { "m/b": { TestJ: "sha256:1" } },
  ])
    assert.match(
      raceRecordChange(before, text({ "m/a": ["TestA"] }, joined)).refused,
      /join/,
    );
  assert.match(raceRecordChange(before, "{").refused, /candidate/);
  assert.match(raceRecordChange("{", before).refused, /base/);
  assert.match(raceRecordChange(null, before).refused, /base/);
  assert.match(raceRecordChange(before, null).refused, /candidate/);
});

// A finished local record (go-race.mjs --local) of one package.
const ran = (over = {}) => ({
  complete: true,
  planned: { race: ["m/a"], native: ["m/a"] },
  race: {
    "m/a": {
      tests: { TestB: 1 },
      planned: ["TestB"],
      exempt: ["TestA"],
      ok: true,
    },
  },
  native: {
    "m/a": {
      tests: { TestA: 1, TestB: 1 },
      planned: ["TestA", "TestB"],
      ok: true,
    },
  },
  ...over,
});
const gaps = (record, added, removed = {}) =>
  exemptionGaps(record, { added, removed });

test("a run shows an added exemption natively alone and a returned one in both passes", () => {
  assert.deepEqual(gaps(ran(), { "m/a": ["TestA"] }), []);
  assert.deepEqual(gaps(ran(), {}, { "m/a": ["TestB"] }), []);
  // A target the change removed from the package owes nothing.
  assert.deepEqual(gaps(ran(), {}, { "m/a": ["TestGone"] }), []);
  // Recorded as exempt, yet the pass still planned it.
  assert.deepEqual(gaps(ran(), { "m/a": ["TestB"] }), [
    "m/a TestB (recorded as exempt, but not left out of the race pass)",
  ]);
  // Exempt and never run natively: it ran nowhere.
  const nowhere = ran();
  delete nowhere.native["m/a"].tests.TestA;
  assert.deepEqual(gaps(nowhere, { "m/a": ["TestA"] }), [
    "m/a TestA (no native result)",
  ]);
  // Returned to race, and still left out or without a result there.
  assert.deepEqual(gaps(ran(), {}, { "m/a": ["TestA"] }), [
    "m/a TestA (returned to race, but no race result)",
  ]);
  // A package the run never reached.
  assert.deepEqual(gaps(ran(), { "m/b": ["TestX"] }), [
    "m/b TestX (recorded as exempt, but not left out of the race pass)",
    "m/b TestX (no native result)",
  ]);
  assert.deepEqual(gaps(null, { "m/a": ["TestA"] }), ["m/a TestA (no record)"]);
});

test("no target of a changed package may leave the race pass unrecorded", () => {
  const change = {
    added: { "m/a": ["TestA"] },
    removed: {},
    exempt: { "m/a": 1 },
  };
  assert.deepEqual(exemptionGaps(ran(), change), []);
  // Neither planned nor exempt: the pass lost it without a word.
  const lost = ran();
  lost.native["m/a"].tests.TestC = 1;
  lost.native["m/a"].planned.push("TestC");
  assert.deepEqual(exemptionGaps(lost, change), [
    "m/a TestC (neither owed to the race pass nor exempt)",
  ]);
  // More left out than the record holds.
  const wide = ran();
  wide.race["m/a"].exempt.push("TestB");
  assert.deepEqual(exemptionGaps(wide, change), [
    "m/a (the race pass left out 2 targets, but 1 are recorded)",
  ]);
  // A package that keeps none may build differently in each pass.
  const none = ran();
  none.race["m/a"] = { tests: { TestA: 1 }, planned: ["TestA"], ok: true };
  assert.deepEqual(
    exemptionGaps(none, {
      added: {},
      removed: { "m/a": ["TestA"] },
      exempt: { "m/a": 0 },
    }),
    [],
  );
});

test("the counts keep exempt, skipped, failed and missing targets apart, by pass", () => {
  const record = ran({
    race: {
      "m/a": {
        tests: { TestB: 1, TestC: 0, TestD: 1 },
        planned: ["TestB", "TestC", "TestD", "TestE"],
        exempt: ["TestA"],
        failed: ["TestD"],
        skipped: { TestC: "needs a printer" },
      },
      "m/b": { tests: {}, planned: [], exempt: ["TestX", "TestY"] },
    },
  });
  assert.deepEqual(goCounts(record), {
    complete: true,
    race: {
      discovered: 7,
      exempt: 3,
      passed: 1,
      skipped: 1,
      failed: 1,
      missing: 1,
    },
    native: {
      discovered: 2,
      exempt: 0,
      passed: 2,
      skipped: 0,
      failed: 0,
      missing: 0,
    },
  });
  assert.equal(goCounts({ ...record, complete: false }).complete, false);
  assert.equal(goCounts(null), null);
});

test("a changed target that only skipped is named with its pass and reason", () => {
  const record = ran();
  record.native["m/a"].skipped = { TestA: "not here" };
  record.race["m/a"].skipped = { TestB: "needs a printer" };
  assert.deepEqual(
    exemptionSkips(record, {
      added: { "m/a": ["TestA"] },
      removed: { "m/a": ["TestB"] },
    }),
    [
      { pkg: "m/a", test: "TestA", pass: "native", reason: "not here" },
      { pkg: "m/a", test: "TestB", pass: "race", reason: "needs a printer" },
    ],
  );
  // A skip of a target the change does not touch is only counted.
  assert.deepEqual(exemptionSkips(record, { added: {}, removed: {} }), []);
  assert.deepEqual(exemptionSkips(null, { added: {}, removed: {} }), []);
});

test("a join named by a key JavaScript drops is refused, not lost", () => {
  assert.throws(
    () => parseRaceRecord('{"exempt":{},"joined":{"m/a":{"__proto__":"x"}}}'),
    /__proto__/,
  );
});
