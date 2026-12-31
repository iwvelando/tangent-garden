// The local verification of a change (scripts/verify-change.mjs, #880):
// the route a plan takes, the stages its units map onto, and the runner's
// behavior on a pass, a failure, a cancellation, a vanished test, a busy
// preview port, a candidate that changes during the run and regenerated
// artwork. Git fixtures start it from an untracked file, a moved base and
// an unknown dependency; real plans of this repository check that no
// selected unit is lost between the planner and the runner.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { treeSource } from "./verify-graph.mjs";
import * as policy from "./verify-plan-policy.mjs";
import { makePlan, planChanges, widen } from "./verify-plan.mjs";
import { workingTree } from "./pre-pr.mjs";
import {
  changeRecord,
  goMissing,
  handoff,
  preparePlan,
  route,
  runChange,
  specsSeen,
  stagesFor,
  stageUnits,
  verifyChange,
} from "./verify-change.mjs";
import { checkingCode } from "./verify-reuse.mjs";

const root = join(import.meta.dirname, "..");
const repoSource = (() => {
  let cached;
  return () =>
    (cached ??= treeSource(
      workingTree((args, env) =>
        execFileSync("git", args, { cwd: root, encoding: "utf8", env }),
      ),
      root,
    ));
})();
const m = (path) => ({ status: "M", path });
// A plan of this repository for the given changes, as makePlan writes it.
const planOf = (changes, over = {}) => {
  const core = planChanges({
    changes,
    source: repoSource(),
    base: repoSource,
    policy,
  });
  return {
    schema: "tangent-garden/verification-plan",
    version: 1,
    planner: { version: 2, revision: "p" },
    policy: { version: policy.policyVersion, revision: "q" },
    mode: "local",
    source: {
      head: "h".repeat(40),
      candidateTree: "c".repeat(40),
      working: { staged: 0, unstaged: 1, untracked: 0 },
    },
    base: {
      ref: "origin/main",
      commit: "b".repeat(40),
      mergeBase: "b".repeat(40),
      tree: "d".repeat(40),
      moved: 0,
    },
    changes,
    ...core,
    additions: [],
    ...over,
  };
};
const nonLocal = (plan) =>
  [
    ...new Set([
      ...plan.selected.map((s) => s.unit),
      ...plan.additions.map((a) => a.unit),
    ]),
  ]
    .filter((u) => u !== "full" && !u.startsWith("local:"))
    .sort();

// ---------------------------------------------------------------------------
// The route.

test("each kind of plan takes its own route", () => {
  assert.equal(route(planOf([m("docs/usage.md")])).kind, "none");
  const durations = route(planOf([m("tests/test-durations.json")]));
  assert.equal(durations.kind, "durations");
  assert.equal(durations.command, "make check-durations");
  assert.equal(route(planOf([m("web/recursive/paths.ts")])).kind, "affected");
  assert.equal(route(planOf([m("tests/png.ts")])).kind, "affected");
  const full = route(planOf([m("package.json")]));
  assert.equal(full.kind, "full");
  assert.equal(full.command, "make pre-pr");
  assert.match(full.reasons.join(" "), /dependencies/);
  // A plan with no trustworthy comparison has no source.
  const unsafe = route({
    ...planOf([m("docs/usage.md")]),
    source: null,
    full: { reasons: [{ path: null, reason: "unsafe comparison: x" }] },
  });
  assert.equal(unsafe.kind, "full");
});

test("a reviewer's widening changes the route: full, or more than durations", () => {
  const at = "2026-12-18T00:00:00Z";
  const isolated = planOf([m("web/recursive/paths.ts")]);
  const asked = widen(isolated, {
    unit: "full",
    reason: "shared risk",
    role: "reviewer",
    at,
  });
  assert.equal(route(asked).kind, "full");
  assert.match(route(asked).reasons.join(" "), /reviewer.*shared risk/);
  const prePr = widen(isolated, {
    unit: "local:pre-pr",
    reason: "deliberate full run",
    role: "reviewer",
    at,
  });
  assert.equal(route(prePr).kind, "full");
  const durations = widen(planOf([m("tests/test-durations.json")]), {
    unit: "chromium:tests/gallery.spec.ts",
    reason: "check",
    role: "reviewer",
    at,
  });
  assert.equal(route(durations).kind, "affected");
});

// ---------------------------------------------------------------------------
// Stages: every selected unit in exactly one stage.

const stageFor = (stages, name) =>
  [
    ...stages.quick,
    stages.scripts,
    stages.go,
    stages.build,
    stages.wasm,
    stages.thumbnails,
    ...stages.after,
  ].find((s) => s?.name === name);

test("an isolated change runs its units, the invariants and the artwork", () => {
  const plan = planOf([m("web/recursive/paths.ts")]);
  const stages = stagesFor(plan, { darwin: true, parallel: true });
  assert.deepEqual(
    stages.quick.map((s) => s.args),
    [["format-check"], ["typecheck"], ["vet"]],
  );
  assert.equal(stages.go, null);
  assert.deepEqual(stages.build.args, ["build"]);
  assert.deepEqual(stages.wasm.args, ["test-wasm", "SKIP_WASM=1"]);
  // Full regeneration stays, by the owner's decision in #875.
  assert.equal(stages.thumbnails.name, "thumbnails");
  assert.equal(stages.thumbnails.artwork, "full");
  const chromium = stageFor(stages, "test-browser");
  assert.deepEqual(chromium.args, [
    "test-browser",
    "SKIP_BUILD=1",
    "REPORTER=dot,json",
  ]);
  const files = chromium.env.TEST_FILES.split(" ");
  assert.ok(files.includes("tests/recursive.spec.ts"));
  assert.ok(files.includes("tests/csp.spec.ts"));
  assert.ok(files.includes("tests/gallery.spec.ts"));
  assert.ok(!files.includes("tests/tesseract-loop.spec.ts"));
  assert.ok(chromium.env.PLAYWRIGHT_JSON_OUTPUT_NAME);
  // Always this build on a preview of its own, never BASE_URL's site.
  assert.equal(chromium.preview, true);
  assert.ok(!("BASE_URL" in chromium.env));
  // The rebuild after regenerated artwork comes before the browsers.
  assert.equal(stages.after[0].onlyIfChanged, true);
  assert.deepEqual(stages.after[0].args, ["build", "SKIP_WASM=1"]);
  assert.equal(stageFor(stages, "test-webkit"), undefined);
  assert.deepEqual(stages.gaps, []);
});

test("no selected unit is lost between the plan and the stages", () => {
  for (const changes of [
    [m("web/recursive/paths.ts")],
    [m("web/paths/viewer.ts")],
    [m("tests/png.ts")],
    [m("engine/expr/expr.go")],
    // Go only the print functions reach (#918): part of the browsers.
    [m("physical/climb.go")],
    // A relief's settings, which every page loads (#924).
    [m("web/relief/climb.ts")],
    [m("web/engine.worker.ts")],
    [m("scripts/verification-cost.mjs")],
    [m("tests/test-durations.json")],
    // #768's change set: physical mesh validation and the shared viewer.
    [
      m("physical/mesh.go"),
      m("physical/mesh_test.go"),
      m("web/paths/viewer.ts"),
      m("web/relief/model.ts"),
    ],
  ]) {
    const plan = planOf(changes);
    const stages = stagesFor(plan, { darwin: true, parallel: true });
    assert.deepEqual(
      stageUnits(stages),
      nonLocal(plan),
      changes.map((c) => c.path).join(" "),
    );
  }
});

test("Go packages, script tests and spec files are named exactly", () => {
  const plan = planOf([
    m("physical/mesh.go"),
    m("scripts/verification-cost.mjs"),
    m("tests/mobile-inputs.spec.ts"),
  ]);
  const stages = stagesFor(plan, { darwin: true, parallel: false });
  const go = plan.selected
    .filter((s) => s.unit.startsWith("go:"))
    .map((s) => s.unit.slice(3));
  assert.ok(go.includes("physical"));
  assert.deepEqual(stages.go.args, ["test-go", `GO_PACKAGES=${go.join(" ")}`]);
  assert.ok(stages.go.env.RACE_TIMINGS);
  assert.ok(
    stages.scripts.args[1].startsWith("SCRIPT_TESTS=") &&
      stages.scripts.args[1].includes("scripts/verification-cost.test.mjs"),
  );
  const webkit = stageFor(stages, "test-webkit");
  assert.deepEqual(webkit.args.slice(0, 3), [
    "test-webkit",
    "SKIP_BUILD=1",
    "REPORTER=dot,json",
  ]);
  assert.ok(
    webkit.env.TEST_FILES.split(" ").includes("tests/mobile-inputs.spec.ts"),
  );
  assert.equal(webkit.preview, true);
  // Off macOS, WebKit is a gap left to CI's webkit job, never a pass.
  const linux = stagesFor(plan, { darwin: false, parallel: true });
  assert.equal(stageFor(linux, "test-webkit"), undefined);
  assert.match(linux.gaps.join(" "), /WebKit.*CI/);
  assert.ok(linux.skipped.some((u) => u.startsWith("webkit:")));
});

test("a reviewer's test-only strengthening runs that spec and its format", () => {
  const plan = widen(planOf([m("tests/lace.spec.ts")]), {
    unit: "chromium:tests/lace-view.spec.ts",
    reason: "shares the lace drawing",
    role: "reviewer",
    at: "2026-12-18T00:00:00Z",
  });
  const stages = stagesFor(plan, { darwin: true, parallel: true });
  assert.deepEqual(
    stages.quick.map((s) => s.args[0]),
    ["format-check"],
  );
  assert.equal(stages.thumbnails, null);
  assert.equal(stages.wasm, null);
  const files = stageFor(stages, "test-browser").env.TEST_FILES.split(" ");
  // The plan's own selection (the spec, and any that name it) and the
  // reviewer's addition, and nothing more.
  assert.deepEqual(
    files,
    nonLocal(plan)
      .filter((u) => u.startsWith("chromium:"))
      .map((u) => u.slice(9)),
  );
  assert.ok(files.includes("tests/lace.spec.ts"));
  assert.ok(files.includes("tests/lace-view.spec.ts"));
  assert.ok(files.length < 6, files.join(" "));
  // Browsers need a build; no artwork means no rebuild either.
  assert.deepEqual(stages.build.args, ["build"]);
  assert.ok(!stages.after.some((s) => s.onlyIfChanged));
});

// ---------------------------------------------------------------------------
// What ran, from the reports.

// Evidence that a unit ran is its own project's or pass's result, never
// another's (#880 review): a spec file counts for WebKit only from WebKit
// tests, and a Go package only when every pass that lists it ran it in a
// complete record.
test("the reports show which spec files ran, in which project", () => {
  const t = (projectName, status = "expected") => ({
    status,
    projectName,
    results: [],
    annotations: [],
  });
  const report = {
    suites: [
      {
        file: "a.spec.ts",
        title: "a.spec.ts",
        specs: [{ title: "t", tests: [t("chromium", "skipped")] }],
      },
      {
        file: "mobile-inputs.spec.ts",
        title: "mobile-inputs.spec.ts",
        specs: [{ title: "t", tests: [t("chromium")] }],
      },
      { file: "b.spec.ts", title: "b.spec.ts", specs: [] },
    ],
  };
  // A file whose tests were all skipped ran; one with no test did not.
  assert.deepEqual(
    [...specsSeen(report, "chromium")],
    ["chromium:tests/a.spec.ts", "chromium:tests/mobile-inputs.spec.ts"],
  );
  // Chromium's results are no evidence for WebKit.
  assert.deepEqual([...specsSeen(report, "webkit")], []);
  // An entry with no project, or no reported outcome, is evidence of
  // nothing; a skip that was reported counts.
  const bare = (tests) => ({
    suites: [{ file: "mobile-inputs.spec.ts", specs: [{ tests }] }],
  });
  assert.deepEqual([...specsSeen(bare([{}]), "webkit")], []);
  assert.deepEqual(
    [...specsSeen(bare([{ projectName: "webkit" }]), "webkit")],
    [],
  );
  assert.deepEqual(
    [
      ...specsSeen(
        bare([{ projectName: "webkit", status: "skipped" }]),
        "webkit",
      ),
    ],
    ["webkit:tests/mobile-inputs.spec.ts"],
  );
});

test("a Go package ran only when each pass that lists it ran it, completely", () => {
  const record = (over = {}) => ({
    complete: true,
    planned: {
      race: ["tangentgarden/engine", "tangentgarden/physical"],
      native: ["tangentgarden/engine", "tangentgarden/physical"],
    },
    race: {
      "tangentgarden/engine": { tests: { TestA: 1 } },
      "tangentgarden/physical": { tests: { TestP: 1 } },
    },
    native: {
      "tangentgarden/engine": { tests: { TestA: 1 } },
      "tangentgarden/physical": { tests: { TestP: 1 } },
    },
    ...over,
  });
  const units = ["go:engine", "go:physical"];
  assert.deepEqual(goMissing(record(), units), []);
  // Only the race pass ran: the native pass is missing.
  assert.deepEqual(goMissing(record({ native: {} }), units), [
    "go:engine (native)",
    "go:physical (native)",
  ]);
  // A pass that does not list a package (build tags) owes nothing for it.
  assert.deepEqual(
    goMissing(
      record({
        planned: {
          race: ["tangentgarden/engine"],
          native: ["tangentgarden/engine", "tangentgarden/physical"],
        },
        race: { "tangentgarden/engine": { tests: { TestA: 1 } } },
      }),
      units,
    ),
    [],
  );
  // An incomplete record, an empty package, or one Go never listed.
  assert.deepEqual(goMissing(record({ complete: false }), ["go:engine"]), [
    "go:engine (the record is incomplete)",
  ]);
  assert.deepEqual(
    goMissing(
      record({
        native: {
          "tangentgarden/engine": { tests: {} },
          "tangentgarden/physical": { tests: { TestP: 1 } },
        },
      }),
      units,
    ),
    ["go:engine (native)"],
  );
  assert.deepEqual(goMissing(record(), ["go:nowhere"]), [
    "go:nowhere (Go listed no tests)",
  ]);
  assert.deepEqual(goMissing(null, ["go:engine"]), ["go:engine (no record)"]);
  // A package whose race-pass targets are all exempt (#888) ran nothing
  // there by design: the record names them, so it owes nothing more.
  const exempt = record({
    race: {
      "tangentgarden/engine": { tests: {}, exempt: ["TestA"] },
      "tangentgarden/physical": { tests: {} },
    },
  });
  assert.deepEqual(goMissing(exempt, units), ["go:physical (race)"]);
  // A planned test that never ran is still due, exemptions or not, and a
  // native pass owes every target.
  const due = record({
    race: {
      "tangentgarden/engine": {
        tests: { TestA: 1 },
        planned: ["TestA", "TestB"],
        exempt: ["TestC"],
      },
      "tangentgarden/physical": { tests: { TestP: 1 }, planned: ["TestP"] },
    },
    native: {
      "tangentgarden/engine": { tests: {}, exempt: ["TestA"] },
      "tangentgarden/physical": { tests: { TestP: 1 } },
    },
  });
  assert.deepEqual(goMissing(due, units), [
    "go:engine (race)",
    "go:engine (native)",
  ]);
});

// ---------------------------------------------------------------------------
// The runner, with stand-ins for the commands.

const clock = () => {
  let t = 0;
  return () => (t += 1000);
};
// A stand-in for the commands: each stage passes unless named in `fail`,
// and one named in `hang` waits until the run is stopped.
function fakeRun({ fail = [], hang = [], onRun = () => {} } = {}) {
  const calls = [];
  const run = async (s, { signal }) => {
    calls.push(s.name);
    onRun(s);
    if (hang.includes(s.name))
      await new Promise((done) =>
        signal.addEventListener("abort", done, { once: true }),
      );
    await new Promise((done) => setImmediate(done));
    return !fail.includes(s.name);
  };
  return { run, calls };
}
// Reports in which every selected file and package ran.
const reportOf = (s) => ({
  suites: s.env.TEST_FILES.split(" ").map((f) => ({
    file: f.replace(/^tests\//, ""),
    title: f,
    specs: [
      {
        title: "t",
        tests: [{ status: "expected", projectName: s.browser, results: [] }],
      },
    ],
  })),
});
const goRecordOf = (units) => {
  const pkgs = units.map((u) => `tangentgarden/${u.slice(3)}`);
  const pass = Object.fromEntries(
    pkgs.map((p) => [p, { tests: { TestA: 1 } }]),
  );
  return {
    complete: true,
    planned: { race: pkgs, native: pkgs },
    race: pass,
    native: pass,
  };
};
const reportsFor = (stages) => ({
  readReport: reportOf,
  readGo: () => goRecordOf(stages.go?.units ?? []),
});
const harness = (plan, over = {}) => {
  const stages = stagesFor(plan, { darwin: true, parallel: true });
  return {
    stages,
    now: clock(),
    digest: () => "same",
    dirty: () => "",
    changedSince: () => [],
    log: () => {},
    ...reportsFor(stages),
    ...over,
  };
};
const goPlan = () =>
  planOf([m("engine/newton/newton.go"), m("scripts/verification-cost.mjs")]);

test("a passing run runs every stage once and records what ran", async () => {
  const plan = planOf([m("web/recursive/paths.ts")]);
  const { run, calls } = fakeRun();
  const h = harness(plan);
  const r = await runChange({ ...h, run });
  assert.equal(r.ok, true, r.failed);
  assert.deepEqual(r.notRun, []);
  assert.equal(r.rebuilt, false);
  assert.ok(!calls.includes("rebuild"));
  // The build comes before the checks that read it, the browsers last.
  assert.ok(calls.indexOf("build") < calls.indexOf("test-wasm"));
  assert.ok(calls.indexOf("build") < calls.indexOf("thumbnails"));
  assert.ok(calls.indexOf("thumbnails") < calls.indexOf("test-browser"));
  assert.deepEqual(r.vanished, []);
  assert.deepEqual(r.executed, nonLocal(plan));
});

test("regenerated artwork rebuilds the app before the browsers", async () => {
  const plan = planOf([m("web/recursive/paths.ts")]);
  let digest = "before";
  const { run, calls } = fakeRun({
    onRun: (s) => {
      if (s.name === "thumbnails") digest = "after";
    },
  });
  const r = await runChange({ ...harness(plan), run, digest: () => digest });
  assert.equal(r.ok, true);
  assert.equal(r.rebuilt, true);
  assert.ok(calls.indexOf("rebuild") > calls.indexOf("thumbnails"));
  assert.ok(calls.indexOf("rebuild") < calls.indexOf("test-browser"));
});

test("a failure stops the run and names what did not run", async () => {
  const plan = goPlan();
  const { run, calls } = fakeRun({ fail: ["test-go"], hang: ["build"] });
  const r = await runChange({ ...harness(plan), run });
  assert.equal(r.ok, false);
  assert.equal(r.failed, "test-go");
  assert.equal(r.canceled, false);
  // The build was stopped when Go failed, and nothing after it started.
  assert.ok(!calls.includes("test-wasm"));
  assert.ok(!calls.includes("test-browser"));
  assert.ok(r.notRun.includes("test-browser"));
  assert.ok(r.notRun.includes("build"));
  assert.ok(!r.notRun.includes("test-go"));
  // Only Go failed; what its failure stopped is recorded as stopped.
  const failed = r.results.filter((x) => !x.ok && !x.stopped);
  assert.deepEqual(
    failed.map((x) => x.name),
    ["test-go"],
  );
  for (const x of r.results.filter((x) => x.stopped))
    assert.ok(r.notRun.includes(x.name), x.name);
  // Stopped (started, then stopped) apart from never started.
  assert.ok(r.stopped.includes("build"));
  assert.ok(r.notStarted.includes("test-browser"));
  assert.ok(!r.notStarted.includes("build"));
});

test("a canceled run stops every stage and records that it was canceled", async () => {
  const plan = goPlan();
  const controller = new AbortController();
  const { run, calls } = fakeRun({
    hang: ["test-go"],
    onRun: (s) => {
      if (s.name === "test-go") setImmediate(() => controller.abort());
    },
  });
  const r = await runChange({ ...harness(plan), run, controller });
  assert.equal(r.ok, false);
  assert.equal(r.canceled, true);
  assert.equal(r.failed, "interrupted");
  assert.ok(!calls.includes("test-browser"));
  assert.ok(r.notRun.includes("test-browser"));
  assert.ok(r.notRun.includes("test-go"));
});

test("a selected spec file or Go package missing from its report fails", async () => {
  const plan = goPlan();
  const h = harness(plan);
  const { run } = fakeRun();
  const lost = "tests/csp.spec.ts";
  const r = await runChange({
    ...h,
    run,
    readReport: (s) => {
      const report = h.readReport(s);
      report.suites = report.suites.filter((x) => x.title !== lost);
      return report;
    },
  });
  assert.equal(r.ok, false);
  assert.equal(r.failed, "test-browser");
  assert.deepEqual(r.vanished, [`chromium:${lost}`]);

  const r2 = await runChange({
    ...harness(plan),
    run: fakeRun().run,
    readGo: () => ({
      ...goRecordOf(["go:engine/newton", "go:physical"]),
      native: {},
    }),
  });
  assert.equal(r2.failed, "test-go");
  assert.deepEqual(r2.vanished, [
    "go:engine/newton (native)",
    "go:physical (native)",
  ]);
  // Evidence that cannot be read fails its stage, and stops its peers.
  const r4 = await runChange({
    ...harness(plan),
    run: fakeRun().run,
    readGo: () => JSON.parse("{"),
  });
  assert.equal(r4.ok, false);
  assert.equal(r4.failed, "test-go");
  assert.match(r4.messages.join(" "), /could not be read/);
  assert.ok(r4.notStarted.includes("test-browser"));
  // No report at all is a vanished stage too, not a pass.
  const r3 = await runChange({
    ...harness(plan),
    run: fakeRun().run,
    readReport: () => null,
  });
  assert.equal(r3.failed, "test-browser");
  assert.ok(r3.vanished.length > 1);
});

// A change to which targets the race pass leaves out (#919): the run must
// bear out each one, from what the passes recorded rather than what they
// planned.
// The record is the tests' own, on both sides, so an ordinary edit of the
// committed one changes nothing here.
const recordPath = policy.raceRecord.path;
const fixtureRecord = JSON.stringify({
  exempt: {
    "tangentgarden/engine/expr": ["TestExpr"],
    "tangentgarden/engine4": ["TestFour", "TestFourMore"],
    "tangentgarden/physical": ["TestSolid", "TestSolidMore"],
    "tangentgarden/zoetrope": ["TestSight", "TestStrip"],
  },
  joined: { "tangentgarden/physical": { TestReport: "sha256:1" } },
});
const withRecord = (text) => {
  const source = repoSource();
  return {
    ...source,
    read: (p) => (p === recordPath ? text : source.read(p)),
  };
};
const kept = ["TestSight", "TestStrip"];
const exemptionPlan = (edit, others = []) => {
  const after = JSON.parse(fixtureRecord);
  edit(after.exempt);
  const changes = [m(recordPath), ...others.map(m)];
  return planOf(changes, {
    ...planChanges({
      changes,
      source: withRecord(JSON.stringify(after)),
      base: () => withRecord(fixtureRecord),
      policy,
    }),
  });
};
const zoetrope = "tangentgarden/zoetrope";
// Both passes' record of the plan's packages, with zoetrope's targets as
// the change leaves them: `exempt` natively only, `raced` in both.
const zoetropeRan = (plan, { exempt, raced }) => {
  const record = goRecordOf(
    plan.selected.map((s) => s.unit).filter((u) => u.startsWith("go:")),
  );
  const tests = (names) => Object.fromEntries(names.map((n) => [n, 1]));
  record.race = {
    ...record.race,
    [zoetrope]: { tests: tests(raced), planned: raced, exempt, ok: true },
  };
  record.native = {
    ...record.native,
    [zoetrope]: {
      tests: tests([...exempt, ...raced]),
      planned: [...exempt, ...raced],
      ok: true,
    },
  };
  return record;
};

test("a record change takes the affected route: its Go packages, the guard and the runner's tests", () => {
  const plan = exemptionPlan((e) => e[zoetrope].push("TestDrum"));
  assert.equal(route(plan).kind, "affected");
  const stages = stagesFor(plan, { darwin: true, parallel: true });
  assert.deepEqual(stages.go.args, [
    "test-go",
    "GO_PACKAGES=scripts/raceguard zoetrope",
  ]);
  assert.equal(stages.build, null);
  assert.equal(stages.thumbnails, null);
  assert.deepEqual(stages.after, []);
  // Beside product code it keeps that code's route, artwork and browsers.
  const mixed = exemptionPlan(
    (e) => e[zoetrope].push("TestDrum"),
    ["web/recursive/paths.ts"],
  );
  const both = stagesFor(mixed, { darwin: true, parallel: true });
  assert.ok(both.thumbnails && both.build);
  assert.ok(both.after.some((s) => s.name === "test-browser"));
  assert.match(both.go.args[1], /zoetrope/);
  // Anyone can still ask for everything.
  for (const role of ["implementer", "reviewer"])
    assert.equal(
      route({
        ...plan,
        additions: [{ unit: "full", reason: "shared risk", role }],
      }).kind,
      "full",
    );
});

test("a run must show each changed exemption, by what ran", async () => {
  const added = exemptionPlan((e) => e[zoetrope].push("TestDrum"));
  const run = async (plan, record) =>
    runChange({
      ...harness(plan),
      run: fakeRun().run,
      readGo: () => record,
    });
  const exempt = [...kept, "TestDrum"];
  const fine = await run(
    added,
    zoetropeRan(added, { exempt, raced: ["TestA"] }),
  );
  assert.equal(fine.ok, true, fine.messages.join(" "));
  assert.equal(fine.go.race.exempt, exempt.length);
  // The race pass still ran it.
  const raced = await run(
    added,
    zoetropeRan(added, { exempt: kept, raced: ["TestA", "TestDrum"] }),
  );
  assert.equal(raced.failed, "test-go");
  assert.match(raced.vanished.join(" "), /zoetrope TestDrum/);

  const returned = exemptionPlan((e) => {
    e[zoetrope] = [kept[0]];
  });
  const back = await run(
    returned,
    zoetropeRan(returned, { exempt: [kept[0]], raced: [kept[1]] }),
  );
  assert.equal(back.ok, true, back.messages.join(" "));
  // Dropped from the record, and lost by the race pass.
  const lost = await run(
    returned,
    zoetropeRan(returned, { exempt: kept, raced: ["TestA"] }),
  );
  assert.equal(lost.failed, "test-go");
  assert.match(
    lost.vanished.join(" "),
    new RegExp(`${kept[1]} \\(returned to race, but no race result\\)`),
  );
  // A run cut short proves nothing of it, and says so.
  const cut = zoetropeRan(added, { exempt, raced: ["TestA"] });
  const stopped = await run(added, { ...cut, complete: false });
  assert.equal(stopped.failed, "test-go");
  assert.equal(stopped.go.complete, false);
});

test("the record and the section count each pass's targets apart", async () => {
  const plan = exemptionPlan((e) => e[zoetrope].push("TestDrum"));
  const go = zoetropeRan(plan, {
    exempt: [...kept, "TestDrum"],
    raced: ["TestA", "TestS"],
  });
  go.race[zoetrope].skipped = { TestS: "needs a printer" };
  const h = harness(plan, { readGo: () => go });
  const result = await runChange({ ...h, run: fakeRun().run });
  const record = changeRecord(result, {
    plan,
    route: route(plan),
    stages: h.stages,
    role: "implementer",
    head: "h".repeat(40),
    startTree: "c".repeat(40),
    endTree: "c".repeat(40),
    startedAt: "2026-12-22T00:00:00.000Z",
    darwin: true,
  });
  assert.deepEqual(record.plan.raceRecord, plan.raceRecord);
  assert.deepEqual(record.go.race, {
    discovered: 6,
    exempt: 3,
    passed: 2,
    skipped: 1,
    failed: 0,
    missing: 0,
  });
  const text = handoff(record);
  assert.match(text, /Race record.*natively only from now.*zoetrope TestDrum/);
  assert.match(
    text,
    /race: 6 targets, 3 exempt, 2 passed, 1 skipped, 0 failed, 0 with no result/,
  );
  assert.match(text, /native: 6 targets, 0 exempt/);
  // Every changed target ran, so none is named as skipped, nor set apart
  // from others that have their results.
  assert.doesNotMatch(text, /not shown to run/);
  assert.match(
    text,
    /TestDrum\. Every changed target has the results it owes\./,
  );
  assert.deepEqual(record.raceSkips, []);
  // One that only skips ran nowhere: named, with its reason (#920 reads it).
  const skipped = structuredClone(go);
  skipped.native[zoetrope].skipped = { TestDrum: "not here" };
  const quiet = await runChange({
    ...harness(plan, { readGo: () => skipped }),
    run: fakeRun().run,
  });
  assert.equal(quiet.ok, true);
  const told = changeRecord(quiet, {
    plan,
    route: route(plan),
    stages: h.stages,
    role: "implementer",
    head: "h".repeat(40),
    startTree: "c".repeat(40),
    endTree: "c".repeat(40),
    startedAt: "2026-12-22T00:00:00.000Z",
    darwin: true,
  });
  assert.deepEqual(told.raceSkips, [
    { pkg: zoetrope, test: "TestDrum", pass: "native", reason: "not here" },
  ]);
  assert.match(
    handoff(told),
    /not shown to run: zoetrope TestDrum \(native: not here\)\. Every other changed target has/,
  );
  // The same targets in another layout: none changed, so nothing is claimed.
  const same = exemptionPlan(() => {});
  const relaid = handoff({ ...record, plan: { ...record.plan, ...same } });
  assert.match(relaid, /the same targets, written differently\.$/m);
  // A refused record is a reason of the full route, never a narrowing.
  const joined = planOf([m(recordPath)], {
    ...planChanges({
      changes: [m(recordPath)],
      source: withRecord('{"exempt":{}}'),
      base: () => withRecord(fixtureRecord),
      policy,
    }),
  });
  assert.equal(route(joined).kind, "full");
  assert.match(route(joined).reasons.join(" "), /reviewed as joining/);
});

test("a candidate that changes during the run is stale, not verified", async () => {
  const plan = planOf([m("tests/lace.spec.ts")]);
  let changed = [];
  const { run } = fakeRun({
    onRun: (s) => {
      if (s.name === "build") changed = ["web/recursive/paths.ts"];
    },
  });
  const r = await runChange({
    ...harness(plan),
    run,
    changedSince: () => changed,
  });
  assert.equal(r.ok, false);
  assert.equal(r.failed, "stale");
  assert.match(r.messages.join(" "), /web\/recursive\/paths\.ts/);
});

test("a candidate that changes after the browsers start is stale too", async () => {
  // The tree is compared again when everything has run (#917): the last
  // stages take most of a run, and what they tested is what they started on.
  const plan = planOf([m("web/engine.worker.ts")]);
  let changed = [];
  const { run, calls } = fakeRun({
    onRun: (s) => {
      if (s.name === "test-webkit") changed = ["web/recursive/paths.ts"];
    },
  });
  const r = await runChange({
    ...harness(plan),
    run,
    changedSince: () => changed,
  });
  assert.equal(calls.at(-1), "test-webkit");
  assert.equal(r.ok, false);
  assert.equal(r.failed, "stale");
  assert.match(r.messages.join(" "), /web\/recursive\/paths\.ts/);
});

test("regenerated gallery files must be committed", async () => {
  const plan = planOf([m("web/recursive/paths.ts")]);
  const r = await runChange({
    ...harness(plan),
    run: fakeRun().run,
    dirty: () => " M web/examples/thumbnails.json\n",
  });
  assert.equal(r.ok, false);
  assert.equal(r.failed, "gallery");
});

// ---------------------------------------------------------------------------
// The record and the handoff.

test("the handoff names the comparison, the plan, the results, the evidence owed and CI", () => {
  const plan = widen(
    planOf([m("web/recursive/paths.ts")], {
      base: {
        ref: "origin/main",
        commit: "b".repeat(40),
        mergeBase: "e".repeat(40),
        tree: "d".repeat(40),
        moved: 2,
      },
    }),
    {
      unit: "chromium:tests/lace.spec.ts",
      reason: "shares the drawing",
      role: "reviewer",
      at: "2026-12-18T00:00:00Z",
    },
  );
  plan.additions.push({
    unit: "webkit:tests/webkit.spec.ts",
    reason: "focus after a tap",
    role: "reviewer",
    at: "2026-12-18T00:00:00Z",
  });
  const stages = stagesFor(plan, {
    darwin: false,
    parallel: true,
    platform: "linux",
  });
  const record = changeRecord(
    {
      ok: false,
      failed: "test-browser",
      canceled: false,
      notRun: ["test-webkit"],
      rebuilt: false,
      times: [
        { name: "build", seconds: 40, offset: 0, ok: true },
        { name: "test-browser", seconds: 90, offset: 60, ok: false },
        { name: "verify-change", seconds: 150 },
      ],
      results: [],
      executed: ["check:build"],
      vanished: [],
      messages: [],
    },
    {
      plan,
      planFile: ".verification/plans/x.json",
      route: route(plan),
      stages,
      role: "reviewer",
      head: "h".repeat(40),
      startTree: "c".repeat(40),
      endTree: "c".repeat(40),
      startedAt: "2026-12-18T00:00:00.000Z",
      darwin: false,
    },
  );
  assert.equal(record.schema, "tangent-garden/verify-change-record");
  assert.equal(record.ok, false);
  assert.equal(record.base.moved, 2);
  assert.match(record.gaps.join(" "), /moved 2 commits/);
  assert.match(record.gaps.join(" "), /WebKit/);
  const text = handoff(record);
  for (const pattern of [
    /cccccccccccc/, // candidate tree
    /bbbbbbbbbbbb/, // base
    /eeeeeeeeeeee/, // merge base
    new RegExp(`policy ${policy.policyVersion}`),
    /reviewer.*chromium:tests\/lace\.spec\.ts.*shares the drawing/,
    /failed at test-browser/,
    /Never started: test-webkit/,
    /exploration/i,
    /both themes/,
    /pending/i,
    /CI/,
  ])
    assert.match(text, pattern);
  // Nothing private: no absolute paths.
  assert.doesNotMatch(text, /\/Users\/|\/home\/|\/private\//);
});

// ---------------------------------------------------------------------------
// From a Git working tree, end to end, with stand-ins for the commands.

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "verify-change-"));
  const run = (...args) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  run("init", "-q", "-b", "main");
  run("config", "user.email", "test@example.com");
  run("config", "user.name", "Test");
  run("config", "commit.gpgsign", "false");
  const write = (files) => {
    for (const [path, text] of Object.entries(files)) {
      const full = join(dir, path);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, text);
    }
  };
  const commit = (files, message) => {
    write(files);
    run("add", "--all");
    run("commit", "-q", "-m", message);
  };
  return {
    dir,
    run,
    write,
    commit,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}
const seed = {
  // The records go where Git ignores them, as in this repository.
  ".gitignore": "/.verification/\n",
  Makefile: "test-scripts:\n\tnode --test scripts/a.test.mjs\n",
  "docs/a.md": "a\n",
  "tests/helper.ts": "export const h = 1;\n",
  "tests/a.spec.ts": 'import { h } from "./helper";\n',
  "tests/b.spec.ts": "test();\n",
  "scripts/a.test.mjs": "1;\n",
};
const inRepo = (r, over = {}) => {
  const ran = [];
  return {
    ran,
    options: {
      cwd: r.dir,
      env: { VERIFICATION_DIR: join(r.dir, ".verification") },
      log: () => {},
      darwin: true,
      parallel: false,
      run: async (s) => {
        ran.push(s.args.join(" "));
        return true;
      },
      now: clock(),
      readReport: reportOf,
      readGo: (s) => goRecordOf(s.units),
      ...over,
    },
  };
};

test("an untracked spec file is planned and run, and the record and handoff are written", async () => {
  const r = repo();
  try {
    r.commit(seed, "seed");
    r.run("update-ref", "refs/remotes/origin/main", "HEAD");
    r.write({ "tests/new.spec.ts": "test();\n" });
    const { ran, options } = inRepo(r);
    const result = await verifyChange({ argv: [], ...options });
    assert.equal(result.code, 0, result.record?.failed);
    assert.equal(result.record.route.kind, "affected");
    assert.equal(result.record.candidate.working.untracked, 1);
    assert.ok(
      ran.some((c) => c.startsWith("test-browser")),
      ran.join("\n"),
    );
    const dir = join(r.dir, ".verification", "verify-change");
    const files = readdirSync(dir);
    assert.ok(files.some((f) => f.endsWith(".json")));
    assert.ok(files.some((f) => f.endsWith(".md")));
    const record = JSON.parse(
      readFileSync(
        join(
          dir,
          files.find((f) => f.endsWith(".json")),
        ),
        "utf8",
      ),
    );
    assert.ok(record.executed.includes("chromium:tests/new.spec.ts"));
  } finally {
    r.cleanup();
  }
});

test("a moved base is a gap in the record, with the change still its own", async () => {
  const r = repo();
  try {
    r.commit(seed, "seed");
    r.run("switch", "-q", "-c", "work");
    r.commit({ "tests/b.spec.ts": "test(2);\n" }, "mine");
    r.run("switch", "-q", "main");
    r.commit({ "docs/a.md": "moved on\n" }, "main moves");
    r.run("update-ref", "refs/remotes/origin/main", "main");
    r.run("switch", "-q", "work");
    const { options } = inRepo(r);
    const result = await verifyChange({ argv: [], ...options });
    assert.equal(result.record.base.moved, 1);
    assert.match(result.record.gaps.join(" "), /moved 1 commit/);
    assert.deepEqual(
      result.record.plan.changes.map((c) => c.path),
      ["tests/b.spec.ts"],
    );
  } finally {
    r.cleanup();
  }
});

test("an unknown dependency falls back to make pre-pr, the deliberate full route", async () => {
  const r = repo();
  try {
    r.commit(seed, "seed");
    r.run("update-ref", "refs/remotes/origin/main", "HEAD");
    r.write({ "notes.txt": "a path no rule classifies\n" });
    const { ran, options } = inRepo(r);
    const result = await verifyChange({ argv: [], ...options });
    assert.equal(result.record.route.kind, "full");
    assert.deepEqual(ran, ["pre-pr"]);
    assert.match(handoff(result.record), /make pre-pr/);
    // And with no base to compare with at all.
    r.run("update-ref", "-d", "refs/remotes/origin/main");
    const again = inRepo(r);
    const unsafe = await verifyChange({ argv: [], ...again.options });
    assert.deepEqual(again.ran, ["pre-pr"]);
    assert.match(unsafe.record.route.reasons.join(" "), /unsafe/);
  } finally {
    r.cleanup();
  }
});

test("Markdown alone runs nothing; durations alone run make check-durations", async () => {
  const r = repo();
  try {
    r.commit(
      { ...seed, "tests/test-durations.json": '{"a.spec.ts": 1}\n' },
      "seed",
    );
    r.run("update-ref", "refs/remotes/origin/main", "HEAD");
    r.write({ "docs/a.md": "edited\n" });
    const docs = inRepo(r);
    const result = await verifyChange({ argv: [], ...docs.options });
    assert.equal(result.code, 0);
    assert.deepEqual(docs.ran, []);
    assert.match(handoff(result.record), /links/);
    r.run("checkout", "--", "docs/a.md");
    r.write({ "tests/test-durations.json": '{"a.spec.ts": 2}\n' });
    const durations = inRepo(r);
    await verifyChange({ argv: [], ...durations.options });
    assert.deepEqual(durations.ran, ["check-durations"]);
  } finally {
    r.cleanup();
  }
});

test("a failing stage makes the command fail, with a truthful record", async () => {
  const r = repo();
  try {
    r.commit(seed, "seed");
    r.run("update-ref", "refs/remotes/origin/main", "HEAD");
    r.write({ "tests/helper.ts": "export const h = 2;\n" });
    const { options } = inRepo(r, {
      run: async (s) => s.name !== "test-browser",
    });
    const result = await verifyChange({ argv: [], ...options });
    assert.equal(result.code, 1);
    assert.equal(result.record.ok, false);
    assert.equal(result.record.failed, "test-browser");
    assert.match(handoff(result.record), /failed at test-browser/);
  } finally {
    r.cleanup();
  }
});

test("a saved plan's additions run; a stale one is refused", async () => {
  const r = repo();
  try {
    r.commit(seed, "seed");
    r.run("update-ref", "refs/remotes/origin/main", "HEAD");
    r.write({ "tests/b.spec.ts": "test(2);\n" });
    const tree = () =>
      workingTree((args, env) =>
        execFileSync("git", args, { cwd: r.dir, encoding: "utf8", env }),
      );
    const current = makePlan({ cwd: r.dir, tree });
    const widened = widen(current, {
      unit: "chromium:tests/a.spec.ts",
      reason: "shares the helper",
      role: "reviewer",
      at: "2026-12-18T00:00:00Z",
    });
    // Kept from the saved plan of the same tree.
    const kept = preparePlan({ current, saved: widened });
    assert.deepEqual(
      kept.additions.map((a) => a.unit),
      ["chromium:tests/a.spec.ts"],
    );
    // Named with --plan, it must still describe this tree. It is kept
    // where Git ignores it, or it would change the tree itself.
    mkdirSync(join(r.dir, ".verification"), { recursive: true });
    const file = join(r.dir, ".verification", "plan.json");
    writeFileSync(file, JSON.stringify(widened));
    const { ran, options } = inRepo(r);
    const ok = await verifyChange({
      argv: ["--plan", file, "--role", "reviewer"],
      ...options,
    });
    assert.equal(ok.code, 0);
    assert.equal(ok.record.role, "reviewer");
    assert.ok(ok.record.executed.includes("chromium:tests/a.spec.ts"));
    assert.ok(ran.length > 0);
    r.write({ "tests/b.spec.ts": "test(3);\n" });
    const stale = inRepo(r);
    await assert.rejects(
      verifyChange({ argv: ["--plan", file], ...stale.options }),
      /stale.*plan again/s,
    );
    assert.deepEqual(stale.ran, []);
  } finally {
    r.cleanup();
  }
});

// The saved plan of this tree goes stale when only the base moves (a
// fetch). Its additions then cannot run, so the run says which, in its log
// and its gaps, and leaves the saved plan as it was: overwriting it with
// the fresh plan erased a reviewer's widening without a word, even on a
// dry run (#880 review).
test("a stale saved plan's additions are named as not run, and the saved plan is kept", async () => {
  const r = repo();
  try {
    r.commit(seed, "seed");
    r.run("update-ref", "refs/remotes/origin/main", "HEAD");
    r.write({ "tests/b.spec.ts": "test(2);\n" });
    const tree = () =>
      workingTree((args, env) =>
        execFileSync("git", args, { cwd: r.dir, encoding: "utf8", env }),
      );
    const current = makePlan({ cwd: r.dir, tree });
    const widened = widen(current, {
      unit: "chromium:tests/a.spec.ts",
      reason: "shares the helper",
      role: "reviewer",
      at: "2026-12-18T00:00:00Z",
    });
    // Where make verify-plan keeps the plan of this tree.
    const file = join(
      r.dir,
      ".verification",
      "plans",
      `${current.source.candidateTree}.json`,
    );
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(widened));
    // main moves on; the working tree and its merge base do not.
    const moved = r.run(
      "commit-tree",
      "-p",
      "HEAD",
      "-m",
      "moved",
      "HEAD^{tree}",
    );
    r.run("update-ref", "refs/remotes/origin/main", moved);
    const logged = [];
    const dry = inRepo(r, { log: (s) => logged.push(s) });
    await verifyChange({ argv: ["--dry-run"], ...dry.options });
    assert.match(
      logged.join("\n"),
      /chromium:tests\/a\.spec\.ts.*stale|stale.*chromium:tests\/a\.spec\.ts/s,
    );
    assert.deepEqual(
      JSON.parse(readFileSync(file, "utf8")).additions.map((a) => a.unit),
      ["chromium:tests/a.spec.ts"],
    );
    const { options } = inRepo(r);
    const result = await verifyChange({ argv: [], ...options });
    assert.ok(!result.record.executed.includes("chromium:tests/a.spec.ts"));
    assert.match(
      result.record.gaps.join(" "),
      /chromium:tests\/a\.spec\.ts.*not run/,
    );
    assert.match(handoff(result.record), /chromium:tests\/a\.spec\.ts/);
    assert.deepEqual(
      JSON.parse(readFileSync(file, "utf8")).additions.map((a) => a.unit),
      ["chromium:tests/a.spec.ts"],
    );
  } finally {
    r.cleanup();
  }
});

// A saved plan is evidence of what someone added, not of what the change
// needs: the fresh plan decides, and only the saved plan's additions are
// replayed, each validated as a widening of the fresh one (#880 review).
test("a saved plan contributes only valid additions; its own selection is never trusted", async () => {
  const r = repo();
  try {
    r.commit(seed, "seed");
    r.run("update-ref", "refs/remotes/origin/main", "HEAD");
    r.write({ "tests/b.spec.ts": "test(2);\n" });
    const tree = () =>
      workingTree((args, env) =>
        execFileSync("git", args, { cwd: r.dir, encoding: "utf8", env }),
      );
    const widened = widen(makePlan({ cwd: r.dir, tree }), {
      unit: "chromium:tests/a.spec.ts",
      reason: "shares the helper",
      role: "reviewer",
      at: "2026-12-18T00:00:00Z",
    });
    mkdirSync(join(r.dir, ".verification"), { recursive: true });
    const file = join(r.dir, ".verification", "plan.json");
    // Same identities, but the selection emptied and the class changed.
    writeFileSync(
      file,
      JSON.stringify({
        ...widened,
        full: null,
        selected: [],
        obligations: [],
        class: "docs",
      }),
    );
    const { options } = inRepo(r);
    const result = await verifyChange({ argv: ["--plan", file], ...options });
    assert.equal(result.record.route.kind, "affected");
    assert.ok(result.record.executed.includes("chromium:tests/b.spec.ts"));
    assert.ok(result.record.executed.includes("chromium:tests/a.spec.ts"));
    // An addition the fresh plan does not know is refused.
    writeFileSync(
      file,
      JSON.stringify({
        ...widened,
        additions: [
          {
            unit: "chromium:tests/nowhere.spec.ts",
            reason: "x",
            role: "reviewer",
          },
        ],
      }),
    );
    const bad = inRepo(r);
    await assert.rejects(
      verifyChange({ argv: ["--plan", file], ...bad.options }),
      /nowhere\.spec\.ts/,
    );
    assert.deepEqual(bad.ran, []);
    // Committing the change keeps the tree: the plan still applies, and
    // the record names the new head with nothing uncommitted.
    writeFileSync(file, JSON.stringify(widened));
    r.run("add", "tests/b.spec.ts");
    r.run("commit", "-q", "-m", "change");
    const after = inRepo(r);
    const committed = await verifyChange({
      argv: ["--plan", file],
      ...after.options,
    });
    assert.equal(committed.record.candidate.head, r.run("rev-parse", "HEAD"));
    assert.deepEqual(committed.record.candidate.working, {
      staged: 0,
      unstaged: 0,
      untracked: 0,
    });
    assert.ok(committed.record.executed.includes("chromium:tests/a.spec.ts"));
  } finally {
    r.cleanup();
  }
});

test("a local addition that a command can run runs, even on a Markdown change", async () => {
  const r = repo();
  try {
    r.commit(
      {
        ...seed,
        "web/examples/thumbnails.json": "{}\n",
        "tests/webkit.spec.ts": "test();\n",
      },
      "seed",
    );
    r.run("update-ref", "refs/remotes/origin/main", "HEAD");
    r.write({ "docs/a.md": "edited\n" });
    const tree = () =>
      workingTree((args, env) =>
        execFileSync("git", args, { cwd: r.dir, encoding: "utf8", env }),
      );
    const plan = widen(makePlan({ cwd: r.dir, tree }), {
      unit: "local:thumbnails",
      reason: "check the gallery",
      role: "reviewer",
      at: "2026-12-18T00:00:00Z",
    });
    assert.equal(route(plan).kind, "affected");
    const stages = stagesFor(plan, { darwin: true });
    assert.equal(stages.thumbnails?.artwork, "full");
    assert.ok(stages.build);
    const webkit = widen(makePlan({ cwd: r.dir, tree }), {
      unit: "local:webkit",
      reason: "Safari focus",
      role: "reviewer",
      at: "2026-12-18T00:00:00Z",
    });
    assert.equal(route(webkit).kind, "affected");
    const w = stagesFor(webkit, { darwin: true }).after.find(
      (s) => s.name === "test-webkit",
    );
    assert.deepEqual(w?.extra, ["webkit:tests/webkit.spec.ts"]);
    assert.equal(w.env.TEST_FILES, "tests/webkit.spec.ts");
  } finally {
    r.cleanup();
  }
});

// The full route ran a check of a tree that a stage changed under it: the
// record must not pass it (#880 review).
test("a candidate that changes during the full route fails, with its record", async () => {
  const r = repo();
  try {
    r.commit(seed, "seed");
    r.run("update-ref", "refs/remotes/origin/main", "HEAD");
    r.write({ "notes.txt": "a path no rule classifies\n" });
    const { options } = inRepo(r, {
      run: async (s) => {
        if (s.name === "pre-pr") r.write({ "docs/probe.md": "written\n" });
        return true;
      },
    });
    const result = await verifyChange({ argv: [], ...options });
    assert.equal(result.record.route.kind, "full");
    assert.equal(result.code, 1);
    assert.equal(result.record.failed, "stale");
    assert.match(result.record.messages.join(" "), /docs\/probe\.md/);
    const dir = join(r.dir, ".verification", "verify-change");
    assert.ok(readdirSync(dir).some((f) => f.endsWith(".json")));
  } finally {
    r.cleanup();
  }
});

test("a named base reaches make check-durations", async () => {
  const r = repo();
  try {
    r.commit(
      { ...seed, "tests/test-durations.json": '{"a.spec.ts": 1}\n' },
      "seed",
    );
    const base = r.run("rev-parse", "HEAD");
    r.run("update-ref", "refs/remotes/origin/main", "HEAD~0");
    r.commit({ "docs/a.md": "moved on\n" }, "main moves");
    r.run("update-ref", "refs/remotes/origin/main", "HEAD");
    r.run("switch", "-q", "-c", "work", base);
    r.write({ "tests/test-durations.json": '{"a.spec.ts": 2}\n' });
    const { ran, options } = inRepo(r);
    const result = await verifyChange({ argv: ["--base", base], ...options });
    assert.equal(result.record.route.kind, "durations");
    assert.deepEqual(ran, [`check-durations BASE=${base}`]);
  } finally {
    r.cleanup();
  }
});

test("every full route owes the both-theme inspection, and names make pre-pr's own record", async () => {
  const r = repo();
  try {
    r.commit(seed, "seed");
    // No base at all: an unsafe comparison, which plans the full suite.
    const { options } = inRepo(r, {
      run: async (s) => {
        // make pre-pr writes its record where the stage says, then fails.
        writeFileSync(
          s.env.PRE_PR_RECORD,
          JSON.stringify({
            schema: "tangent-garden/pre-pr-record",
            ok: false,
            failed: "test-browser",
            notRun: ["test-webkit"],
            stages: [
              { name: "test-browser", offset: 9, seconds: 5, ok: false },
            ],
          }),
        );
        return false;
      },
    });
    const result = await verifyChange({ argv: [], ...options });
    assert.equal(result.record.route.kind, "full");
    assert.ok(
      result.record.evidence.owed.some((o) => /both themes/.test(o.text)),
    );
    assert.equal(result.record.inner.failed, "test-browser");
    assert.deepEqual(result.record.inner.notRun, ["test-webkit"]);
    const text = handoff(result.record);
    assert.match(
      text,
      /make pre-pr failed at test-browser; not run: test-webkit/,
    );
    assert.match(text, /both themes/);
  } finally {
    r.cleanup();
  }
});

// The full route's cost is make pre-pr's: its stages, overlap and build go
// into the record that make verification-report reads, under this run's
// verdict and identities (#880 review).
test("the full route's record carries make pre-pr's own stages to the cost report", async () => {
  const { localStages } = await import("./verification-cost.mjs");
  const r = repo();
  try {
    r.commit(seed, "seed");
    r.run("update-ref", "refs/remotes/origin/main", "HEAD");
    r.write({ "notes.txt": "a path no rule classifies\n" });
    const inner = (extra = {}) => ({
      schema: "tangent-garden/pre-pr-record",
      ok: true,
      failed: null,
      notRun: [],
      build: "reused",
      totalSeconds: 100,
      stages: [
        { name: "build", offset: 0, seconds: 80, ok: true },
        { name: "test-go", offset: 0, seconds: 90, ok: true },
        { name: "test-browser", offset: 90, seconds: 10, ok: true },
      ],
      ...extra,
    });
    const runWith = (record, write = () => {}) =>
      inRepo(r, {
        run: async (s) => {
          if (record)
            writeFileSync(s.env.PRE_PR_RECORD, JSON.stringify(record));
          write();
          return record ? record.ok : true;
        },
      }).options;
    const passed = await verifyChange({ argv: [], ...runWith(inner()) });
    const local = localStages(passed.record, []);
    assert.equal(local.kind, "verify-change");
    assert.equal(local.route, "full");
    assert.equal(local.stageSeconds, 180);
    assert.equal(local.wallSeconds, 100);
    assert.equal(local.overlapSeconds, 80);
    assert.equal(local.build, "reused");
    assert.deepEqual(
      passed.record.stages.map((s) => s.name),
      ["build", "test-go", "test-browser"],
    );
    // The outer verdict stands: the inner run passed, the tree changed.
    const stale = await verifyChange({
      argv: [],
      ...runWith(inner(), () => r.write({ "docs/probe.md": "x\n" })),
    });
    assert.equal(stale.record.ok, false);
    assert.equal(stale.record.failed, "stale");
    assert.equal(localStages(stale.record, []).stageSeconds, 180);
    rmSync(join(r.dir, "docs", "probe.md"));
    // Without a usable inner record, the wrapper's own stage stands.
    const bare = await verifyChange({ argv: [], ...runWith(null) });
    assert.deepEqual(
      bare.record.stages.map((s) => s.name),
      ["pre-pr"],
    );
    assert.equal(bare.record.build, null);
  } finally {
    r.cleanup();
  }
});

test("the section keeps every unit run, behind a summary, and tells stopped from never started", () => {
  const plan = planOf([m("engine/newton/newton.go")]);
  const stages = stagesFor(plan, { darwin: true, parallel: true });
  const record = changeRecord(
    {
      ok: false,
      failed: "test-go",
      canceled: false,
      notRun: ["build", "test-browser"],
      stopped: ["build"],
      notStarted: ["test-browser"],
      rebuilt: null,
      times: [{ name: "verify-change", seconds: 9 }],
      results: [],
      executed: nonLocal(plan),
      vanished: [],
      messages: [],
    },
    {
      plan,
      route: route(plan),
      stages,
      role: "implementer",
      head: "h".repeat(40),
      startTree: "c".repeat(40),
      endTree: "c".repeat(40),
      darwin: true,
    },
  );
  const text = handoff(record);
  assert.match(text, /Stopped: build/);
  assert.match(text, /Never started: test-browser/);
  assert.match(text, /<details>/);
  // Every unit is in the section, however many.
  for (const u of nonLocal(plan))
    assert.ok(text.includes(u.slice(u.indexOf(":") + 1)), u);
});

// The gallery spec opens all three notebooks; every change that reaches
// what the app loads owes artwork, so its route runs that spec after the
// regeneration. A product input the app never loads owes none, and still
// runs the product invariants (#880 review).
test("every route that reaches the app runs the gallery check after its artwork", () => {
  for (const changes of [
    [m("LICENSE")],
    [{ status: "A", path: "web/not-yet-imported.ts" }],
  ]) {
    const plan = planOf(changes);
    assert.equal(plan.class, "product", changes[0].path);
    assert.ok(!plan.obligations.some((o) => o.id === "thumbnails"));
    const stages = stagesFor(plan, { darwin: true });
    assert.equal(stages.thumbnails, null, changes[0].path);
    const files = stages.after
      .find((s) => s.name === "test-browser")
      .env.TEST_FILES.split(" ");
    assert.ok(!files.includes("tests/gallery.spec.ts"), changes[0].path);
    assert.ok(files.includes("tests/csp.spec.ts"), changes[0].path);
  }
  for (const changes of [
    [m("web/recursive/paths.ts")],
    [m("web/paths/viewer.ts")],
    [m("engine/newton/newton.go")],
    [m("web/engine.worker.ts")],
    [m("public/robots.txt")],
  ]) {
    const plan = planOf(changes);
    assert.equal(route(plan).kind, "affected", changes[0].path);
    const stages = stagesFor(plan, { darwin: true });
    assert.ok(stages.thumbnails, changes[0].path);
    const chromium = stages.after.find((s) => s.name === "test-browser");
    assert.ok(
      chromium.env.TEST_FILES.split(" ").includes("tests/gallery.spec.ts"),
      changes[0].path,
    );
  }
});

test("a dry run shows the route and runs nothing", async () => {
  const r = repo();
  try {
    r.commit(seed, "seed");
    r.run("update-ref", "refs/remotes/origin/main", "HEAD");
    r.write({ "tests/b.spec.ts": "test(2);\n" });
    const lines = [];
    const { ran, options } = inRepo(r, { log: (s) => lines.push(s) });
    const result = await verifyChange({ argv: ["--dry-run"], ...options });
    assert.equal(result.code, 0);
    assert.deepEqual(ran, []);
    assert.match(lines.join("\n"), /test-browser.*tests\/b\.spec\.ts/s);
    assert.ok(!existsSync(join(r.dir, ".verification", "verify-change")));
  } finally {
    r.cleanup();
  }
});

test("a dry run can show a commit's route; running one is refused", async () => {
  const r = repo();
  try {
    r.commit(seed, "seed");
    r.run("update-ref", "refs/remotes/origin/main", "HEAD");
    r.commit({ "tests/b.spec.ts": "test(2);\n" }, "change");
    const commit = r.run("rev-parse", "HEAD");
    r.run("checkout", "-q", "HEAD~1");
    const lines = [];
    const { ran, options } = inRepo(r, { log: (s) => lines.push(s) });
    const result = await verifyChange({
      argv: ["--dry-run", "--head", commit],
      ...options,
    });
    assert.equal(result.code, 0);
    assert.deepEqual(ran, []);
    assert.equal(result.plan.source.head, commit);
    assert.match(lines.join("\n"), /tests\/b\.spec\.ts/);
    // A commit other than the working tree cannot be run here.
    await assert.rejects(
      verifyChange({ argv: ["--head", commit], ...options }),
      /--head.*--dry-run/,
    );
    assert.deepEqual(ran, []);
  } finally {
    r.cleanup();
  }
});

// ---------------------------------------------------------------------------
// The boundaries with Make and Playwright, for real.

test("Make passes the selection to Go, the script tests and the browsers", () => {
  const dry = (...args) =>
    execFileSync("make", ["-n", "--no-print-directory", ...args], {
      cwd: root,
      encoding: "utf8",
    });
  assert.match(
    dry("test-go-local", "GO_PACKAGES=engine engine/newton"),
    /go-race\.mjs --local\s.*--packages "engine engine\/newton"/,
  );
  const scripts = dry("test-scripts", "SCRIPT_TESTS=scripts/a.test.mjs");
  assert.match(scripts, /^node .*--test scripts\/a\.test\.mjs\s*$/m);
  // With no selection, every script test runs, this file included.
  assert.match(dry("test-scripts"), /scripts\/verify-change\.test\.mjs/);
  assert.match(
    dry("test-browser", "SKIP_BUILD=1", "REPORTER=dot,json"),
    /npx playwright test --reporter=dot,json/,
  );
});

test("Playwright runs exactly the named spec files in each project", () => {
  const list = (env) => {
    const r = spawnSync("npx", ["playwright", "test", "--list"], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, ...env },
    });
    assert.equal(r.status, 0, r.stderr);
    return [...r.stdout.matchAll(/^\s*\[(\w+)\] › ([\w.-]+):\d+/gm)].map(
      (x) => `${x[1]} ${x[2]}`,
    );
  };
  // export.spec.ts as a pattern would also match mp4-export.spec.ts.
  const files = new Set(list({ TEST_FILES: "tests/export.spec.ts" }));
  assert.deepEqual([...files], ["chromium export.spec.ts"]);
  const both = new Set(
    list({
      WEBKIT: "1",
      TEST_FILES: "tests/mobile-inputs.spec.ts tests/csp.spec.ts",
    }),
  );
  assert.deepEqual([...both].sort(), [
    "chromium csp.spec.ts",
    "chromium mobile-inputs.spec.ts",
    "webkit mobile-inputs.spec.ts",
  ]);
});

// The web server Playwright would start, as its JSON listing reports it:
// a preview of this build on the stage's own port, never reusing a server
// there, and an empty BASE_URL is no remote site (#880). A BASE_URL that
// names a site still tests that site, as the live smoke test does.
test("Playwright serves this build on the stage's own port, and BASE_URL only names a site", () => {
  const server = (env) => {
    const r = spawnSync(
      "npx",
      ["playwright", "test", "--list", "--reporter=json"],
      {
        cwd: root,
        encoding: "utf8",
        env: {
          ...process.env,
          TEST_FILES: "tests/csp.spec.ts",
          BASE_URL: undefined,
          PREVIEW_PORT: undefined,
          ...env,
        },
      },
    );
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout).config.webServer ?? null;
  };
  const own = server({ PREVIEW_PORT: "5555", BASE_URL: "" });
  assert.equal(own.url, "http://127.0.0.1:5555");
  assert.match(own.command, /--port 5555 --strictPort/);
  assert.equal(own.reuseExistingServer, false);
  assert.equal(server({ BASE_URL: "" }).url, "http://127.0.0.1:4173");
  assert.equal(server({ BASE_URL: "https://example.com" }), null);
});

// The whole path a browser stage takes, for real: stagesFor's stage, the
// runner's environment, Make, the Playwright config, Vite's preview and a
// spec that navigates relatively. An empty BASE_URL gave Playwright an
// empty base URL, and a server already on 4173 would have been tested in
// place of this build (#880 review). Here the runner's own environment
// carries BASE_URL="" and a stray TEST_FILES, and a foreign server holds
// 4173 when it can. Needs Chromium, which CI's check job does not install.
const chromiumReady = await (async () => {
  try {
    const { chromium } = await import("@playwright/test");
    return existsSync(chromium.executablePath());
  } catch {
    return false;
  }
})();
test(
  "a browser stage tests this build on its own preview, navigating relatively",
  {
    skip: chromiumReady ? false : "Chromium is not installed here",
    timeout: 120_000,
  },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "verify-change-browser-"));
    const { createServer } = await import("node:http");
    const foreign = createServer((_, res) => res.end("<title>foreign</title>"));
    const held = await new Promise((done) =>
      foreign
        .once("error", () => done(false))
        .listen(4173, "127.0.0.1", () => done(true)),
    );
    try {
      for (const f of [
        "Makefile",
        "package.json",
        "playwright.config.ts",
        "vite.config.ts",
        "tests/shards.ts",
        "scripts/precompressed-preview.mjs",
        "deploy/content-security-policy.txt",
      ]) {
        mkdirSync(dirname(join(dir, f)), { recursive: true });
        writeFileSync(join(dir, f), readFileSync(join(root, f)));
      }
      execFileSync("ln", ["-s", join(root, "node_modules"), "node_modules"], {
        cwd: dir,
      });
      mkdirSync(join(dir, "dist"));
      writeFileSync(
        join(dir, "dist", "index.html"),
        "<!doctype html><title>this build</title>",
      );
      writeFileSync(
        join(dir, "tests", "nav.spec.ts"),
        `import { expect, test } from "@playwright/test";
test("relative navigation reaches this build", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("this build");
});
`,
      );
      const plan = {
        selected: [{ unit: "chromium:tests/nav.spec.ts", reasons: ["x"] }],
        excluded: [],
        additions: [],
        obligations: [],
      };
      const stage = stagesFor(plan, {
        darwin: false,
        reportDir: join(dir, "reports"),
      }).after.find((s) => s.name === "test-browser");
      writeFileSync(
        join(dir, "run.mjs"),
        `import { makeRunner } from ${JSON.stringify(join(root, "scripts", "pre-pr.mjs"))};
const ok = await makeRunner(() => {}, { cwd: process.cwd() })(
  ${JSON.stringify(stage)},
  { stream: false, signal: new AbortController().signal },
);
process.exit(ok ? 0 : 1);
`,
      );
      // Asynchronously: the foreign server answers from this process.
      const { spawn } = await import("node:child_process");
      const r = await new Promise((done) => {
        const child = spawn(process.execPath, ["run.mjs"], {
          cwd: dir,
          env: {
            ...process.env,
            BASE_URL: "",
            TEST_FILES: "tests/elsewhere.spec.ts",
            CI: "",
          },
        });
        let out = "";
        child.stdout.on("data", (d) => (out += d));
        child.stderr.on("data", (d) => (out += d));
        const limit = setTimeout(() => child.kill("SIGINT"), 90_000);
        child.on("close", (status) => {
          clearTimeout(limit);
          done({ status, stdout: out, stderr: "" });
        });
      });
      assert.equal(r.status, 0, r.stdout + r.stderr);
      const report = JSON.parse(
        readFileSync(join(dir, "reports", "chromium-report.json"), "utf8"),
      );
      assert.deepEqual(
        [...specsSeen(report, "chromium")],
        ["chromium:tests/nav.spec.ts"],
      );
      assert.equal(report.stats.expected, 1);
    } finally {
      if (held) await new Promise((done) => foreign.close(done));
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

// ---------------------------------------------------------------------------
// A reviewer's run and CI's evidence (scripts/verify-reuse.mjs, #920): what
// is taken, what still runs here, and what the record says of each.

const three = {
  ...seed,
  "tests/a.spec.ts": "test();\n",
  "tests/c.spec.ts": "test();\n",
};
// A repository whose change reaches three spec files, and CI's stand-in:
// `answers` are its successive replies, each naming the files it proves.
const reviewed = (answers, over = {}) => {
  const r = repo();
  r.commit(three, "seed");
  r.run("update-ref", "refs/remotes/origin/main", "HEAD");
  r.commit(
    {
      "tests/a.spec.ts": "test(1);\n",
      "tests/b.spec.ts": "test(1);\n",
      "tests/c.spec.ts": "test(1);\n",
    },
    "change",
  );
  const asked = [];
  const run = {
    id: 7,
    attempt: 1,
    pr: 12,
    status: "in_progress",
    conclusion: null,
    merge: "e".repeat(40),
  };
  const evidence = {
    repository: "owner/garden",
    refusal: async () => over.refusal ?? [],
    settle: async ({ wanted, limit }) => {
      const files = answers[Math.min(asked.length, answers.length - 1)];
      asked.push({ wanted, limit });
      const proves = (u) => files.includes(u.slice("chromium:tests/".length));
      return {
        credited: wanted.filter(proves).map((unit) => ({
          unit,
          shard: 1,
          attempt: 1,
          artifact: 101,
          digest: null,
          cases: 2,
        })),
        owed: wanted
          .filter((u) => !proves(u))
          .map((unit) => ({ unit, reason: "its report has expired" })),
        refused: [],
        failures: over.failures ?? [],
        run,
        waited: 40,
        canceled: false,
      };
    },
  };
  const { ran, options } = inRepo(r, {
    evidence: () => evidence,
    ...over.options,
  });
  const files = [];
  const inner = options.run;
  options.run = async (s, o) => {
    if (s.browser) files.push([s.name, s.env.TEST_FILES]);
    return (await inner(s, o)) && !over.fail?.includes(s.name);
  };
  return { r, ran, files, asked, options };
};
const reviewer = (...more) => ["--role", "reviewer", ...more];
const chromium = (...names) => names.map((n) => `chromium:tests/${n}.spec.ts`);

test("a reviewer's run takes what CI proved and runs nothing twice", async () => {
  const f = reviewed([["a.spec.ts", "b.spec.ts", "c.spec.ts"]]);
  try {
    const { code, record } = await verifyChange({
      argv: reviewer(),
      ...f.options,
    });
    assert.equal(code, 0, record.failed);
    assert.deepEqual(f.files, []);
    assert.deepEqual(
      record.reuse.credited.map((c) => c.unit),
      chromium("a", "b", "c"),
    );
    // CI's results are never counted as run here.
    assert.ok(!record.executed.some((u) => u.startsWith("chromium:")));
    assert.ok(record.executed.includes("check:format"));
    const text = handoff(record);
    assert.match(
      text,
      /Satisfied by CI, not run here:\*\* 3 Chromium spec files \(6 cases\)/,
    );
    assert.match(text, /actions\/runs\/7/);
    assert.match(text, /attempt 1/);
    assert.match(text, /Reading CI took 40 s, any wait included/);
    assert.match(text, /\*\*Remote CI:\*\* run 7, attempt 1, was in_progress/);
    assert.match(text, /--recheck/);
    assert.doesNotMatch(/\*\*Ran:\*\*.*/.exec(text)[0], /Chromium/);
  } finally {
    f.r.cleanup();
  }
});

test("what CI does not prove runs here, and the record keeps the two apart", async () => {
  const f = reviewed([["a.spec.ts"]]);
  try {
    const { code, record } = await verifyChange({
      argv: reviewer(),
      ...f.options,
    });
    assert.equal(code, 0, record.failed);
    assert.deepEqual(
      f.files.map(([, list]) => list),
      ["tests/b.spec.ts tests/c.spec.ts"],
    );
    assert.deepEqual(
      record.reuse.credited.map((c) => c.unit),
      chromium("a"),
    );
    assert.deepEqual(
      record.executed.filter((u) => u.startsWith("chromium:")),
      chromium("b", "c"),
    );
    assert.match(handoff(record), /2 .*its report has expired/);
    // The credit was read again after the local work.
    assert.deepEqual(f.asked.at(-1), { wanted: chromium("a"), limit: 0 });
  } finally {
    f.r.cleanup();
  }
});

test("a credit lost by the end of the run is run here", async () => {
  const f = reviewed([["a.spec.ts", "b.spec.ts"], ["b.spec.ts"]]);
  try {
    const { code, record } = await verifyChange({
      argv: reviewer(),
      ...f.options,
    });
    assert.equal(code, 0, record.failed);
    assert.deepEqual(
      f.files.map(([, list]) => list),
      ["tests/c.spec.ts", "tests/a.spec.ts"],
    );
    assert.deepEqual(
      record.reuse.credited.map((c) => c.unit),
      chromium("b"),
    );
    assert.deepEqual(
      record.executed.filter((u) => u.startsWith("chromium:")),
      chromium("a", "c"),
    );
  } finally {
    f.r.cleanup();
  }
});

test("a fallback that fails, or leaves no result, fails the run", async () => {
  const f = reviewed([["a.spec.ts"]], { fail: ["test-browser-owed"] });
  try {
    const { code, record } = await verifyChange({
      argv: reviewer(),
      ...f.options,
    });
    assert.equal(code, 1);
    assert.equal(record.failed, "test-browser-owed");
    assert.match(handoff(record), /failed at test-browser-owed/);
  } finally {
    f.r.cleanup();
  }
  const g = reviewed([["a.spec.ts"]], {
    options: { readReport: () => ({ suites: [] }) },
  });
  try {
    const { code, record } = await verifyChange({
      argv: reviewer(),
      ...g.options,
    });
    assert.equal(code, 1);
    assert.deepEqual(record.vanished, chromium("b", "c"));
  } finally {
    g.r.cleanup();
  }
});

test("a refusal, --local and the implementer's run all run everything here", async () => {
  const everything = ["tests/a.spec.ts tests/b.spec.ts tests/c.spec.ts"];
  const all = ["a.spec.ts", "b.spec.ts", "c.spec.ts"];
  for (const [argv, over, reason] of [
    [reviewer(), { refusal: ["push it first"] }, /push it first/],
    [reviewer("--local"), {}, /--local/],
    [[], {}, null],
  ]) {
    const f = reviewed([all], over);
    try {
      const { code, record } = await verifyChange({ argv, ...f.options });
      assert.equal(code, 0, record.failed);
      assert.deepEqual(
        f.files.map(([, list]) => list),
        everything,
      );
      assert.deepEqual(f.asked, []);
      assert.deepEqual(record.reuse?.credited ?? [], []);
      if (reason) assert.match(handoff(record), reason);
      else assert.equal(record.reuse, null);
    } finally {
      f.r.cleanup();
    }
  }
});

test("a spec file added by hand runs here, and the full route asks CI nothing", async () => {
  const all = ["a.spec.ts", "b.spec.ts", "c.spec.ts"];
  const f = reviewed([all]);
  try {
    const plan = widen(makePlan({ cwd: f.r.dir }), {
      unit: "chromium:tests/b.spec.ts",
      reason: "its shader is this machine's to draw",
      role: "reviewer",
      at: "2026-12-22T00:00:00Z",
    });
    const file = join(f.r.dir, ".verification", "widened.json");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(plan));
    const { record } = await verifyChange({
      argv: reviewer("--plan", file),
      ...f.options,
    });
    assert.deepEqual(
      f.files.map(([, list]) => list),
      ["tests/b.spec.ts"],
    );
    assert.deepEqual(
      record.reuse.credited.map((c) => c.unit),
      chromium("a", "c"),
    );
    const full = widen(plan, {
      unit: "full",
      reason: "shared risk",
      role: "reviewer",
      at: "2026-12-22T00:00:00Z",
    });
    writeFileSync(file, JSON.stringify(full));
    f.asked.length = 0;
    f.ran.length = 0;
    const wide = await verifyChange({
      argv: reviewer("--plan", file),
      ...f.options,
    });
    assert.deepEqual(f.ran, ["pre-pr"]);
    assert.deepEqual(f.asked, []);
    assert.match(wide.record.reuse.refused.join(" "), /full route/);
  } finally {
    f.r.cleanup();
  }
});

test("a failure CI shows on this tree is in the section, whatever passed here", async () => {
  const f = reviewed([["a.spec.ts"]], {
    failures: ["chromium (2/12) failure: b.spec.ts › plays"],
  });
  try {
    const { record } = await verifyChange({ argv: reviewer(), ...f.options });
    assert.match(
      handoff(record),
      /Failed in CI on this tree.*b\.spec\.ts › plays.*clears/,
    );
    assert.match(
      handoff(record),
      /\*\*Result:\*\* passed here, though CI showed a failure/,
    );
  } finally {
    f.r.cleanup();
  }
});

test("a failure CI showed stays in the record when a later read does not show it", async () => {
  const red = "chromium (2/12), attempt 1, failure: b.spec.ts › plays";
  for (const second of [
    { refused: ["main is now at 999"], credited: [], run: null },
    { refused: ["GitHub could not be read: timeout"], credited: [], run: null },
    // A newer attempt, green.
    { run: { id: 7, attempt: 2, conclusion: "success" } },
  ]) {
    const f = reviewed([["a.spec.ts"]]);
    try {
      const stand = f.options.evidence();
      let asked = 0;
      f.options.evidence = () => ({
        ...stand,
        settle: async (o) => {
          const r = await stand.settle(o);
          return asked++
            ? { ...r, failures: [], ...second }
            : { ...r, failures: [red] };
        },
      });
      const { record } = await verifyChange({ argv: reviewer(), ...f.options });
      assert.deepEqual(record.reuse.failures, [red]);
      const text = handoff(record);
      assert.match(text, /CI showed a failure on this tree/);
      assert.match(text, /attempt 1, failure: b\.spec\.ts › plays/);
    } finally {
      f.r.cleanup();
    }
  }
});

test("the artwork and its gallery check stay here, and an uncommitted drawing ends the wait", async () => {
  const plan = planOf([m("web/recursive/paths.ts")]);
  const stages = stagesFor(plan, { darwin: true, parallel: true, reuse: true });
  const gallery = "chromium:tests/gallery.spec.ts";
  const here = stages.after.find((s) => s.name === "test-browser");
  assert.deepEqual([...here.units, ...here.extra], [gallery]);
  const settled = stages.after.at(-1);
  assert.equal(settled.name, "ci-evidence");
  assert.ok(!settled.units.includes(gallery));
  // Every local stage comes first, and every unit is still in one stage.
  assert.deepEqual(stageUnits(stages), nonLocal(plan));
  const shell = stagesFor(planOf([m("web/engine.worker.ts")]), {
    darwin: true,
    reuse: true,
  }).after.map((s) => s.name);
  assert.ok(shell.includes("test-webkit"));
  assert.equal(shell.at(-1), "ci-evidence");
  const { run } = fakeRun();
  let asked = 0;
  const r = await runChange({
    ...harness(plan),
    stages,
    run,
    dirty: () => " M web/examples/thumbnails.json\n",
    settle: async () => {
      asked++;
      return { credited: [], owed: [], canceled: false };
    },
  });
  assert.equal(r.failed, "gallery");
  assert.equal(asked, 0);
});

test("a run stopped while it waits for CI is canceled, not passed", async () => {
  const f = reviewed([[]]);
  try {
    const controller = new AbortController();
    f.options.evidence = () => ({
      refusal: async () => [],
      settle: async () => {
        controller.abort();
        return { credited: [], owed: [], refused: [], canceled: true };
      },
    });
    const { code, record } = await verifyChange({
      argv: reviewer(),
      ...f.options,
      controller,
    });
    assert.equal(code, 130);
    assert.equal(record.canceled, true);
    assert.deepEqual(f.files, []);
  } finally {
    f.r.cleanup();
  }
});

test("--recheck holds only while the tree, the credits and a green Verify do", async () => {
  const all = ["a.spec.ts", "b.spec.ts", "c.spec.ts"];
  const f = reviewed([all]);
  try {
    await verifyChange({ argv: reviewer(), ...f.options });
    const lines = [];
    const recheck = async (reply) => {
      lines.length = 0;
      const { code } = await verifyChange({
        argv: ["--recheck"],
        ...f.options,
        log: (s) => lines.push(s),
        evidence: () => ({
          refusal: async () => [],
          settle: async ({ wanted }) => ({
            credited: wanted.map((unit) => ({ unit })),
            owed: [],
            refused: [],
            failures: [],
            run: {
              id: 7,
              attempt: 1,
              pr: 12,
              status: "completed",
              conclusion: "success",
            },
            ...reply(wanted),
          }),
        }),
      });
      return [code, lines.join("\n")];
    };
    const held = await recheck(() => ({}));
    assert.equal(held[0], 0, held[1]);
    assert.match(held[1], /3 .*still hold/);
    const run = (over) => ({
      run: {
        id: 7,
        attempt: 1,
        pr: 12,
        status: "completed",
        conclusion: "success",
        ...over,
      },
    });
    for (const [reply, reason] of [
      [() => run({ status: "in_progress", conclusion: null }), /in_progress/],
      [() => run({ conclusion: "failure" }), /failure/],
      [
        () => ({ refused: ["main is now at 999"], run: null }),
        /main is now at 999/,
      ],
      [
        (wanted) => ({
          credited: wanted.slice(1).map((unit) => ({ unit })),
          owed: [{ unit: wanted[0], reason: "attempt 1 ended failure" }],
        }),
        /a\.spec\.ts.*attempt 1 ended failure/,
      ],
    ]) {
      const [code, text] = await recheck(reply);
      assert.equal(code, 1, text);
      assert.match(text, reason);
    }
    // An edit since: no record describes this tree.
    f.r.write({ "tests/a.spec.ts": "test(2);\n" });
    const [code, text] = await recheck(() => ({}));
    assert.equal(code, 1);
    assert.match(text, /no reviewer's record/);
  } finally {
    f.r.cleanup();
  }
});

test("--recheck goes by the reviewer's newest finished record of the tree", async () => {
  const f = reviewed([["a.spec.ts", "b.spec.ts", "c.spec.ts"]]);
  try {
    const dir = join(f.r.dir, ".verification", "verify-change");
    const green = () => ({
      refusal: async () => [],
      settle: async ({ wanted }) => ({
        credited: wanted.map((unit) => ({ unit })),
        owed: [],
        refused: [],
        failures: [],
        run: { id: 9, attempt: 1, conclusion: "success" },
      }),
    });
    const { record } = await verifyChange({ argv: reviewer(), ...f.options });
    // The records of this tree, oldest first.
    const recheck = async (...records) => {
      rmSync(dir, { recursive: true, force: true });
      mkdirSync(dir, { recursive: true });
      records.forEach((over, i) =>
        writeFileSync(
          join(dir, `2026-01-0${i + 1}-x.json`),
          JSON.stringify({ ...record, ...over }),
        ),
      );
      const lines = [];
      const { code } = await verifyChange({
        argv: ["--recheck"],
        ...f.options,
        log: (l) => lines.push(l),
        evidence: green,
      });
      return [code, lines.join("\n")];
    };
    const failed = { ok: false, failed: "test-webkit" };
    const canceled = { ok: false, canceled: true, failed: "interrupted" };
    const passedThenFailed = await recheck({}, failed);
    assert.equal(passedThenFailed[0], 1, passedThenFailed[1]);
    assert.match(passedThenFailed[1], /failed at test-webkit/);
    assert.equal((await recheck(failed, {}))[0], 0);
    const only = await recheck({ role: "implementer" });
    assert.equal(only[0], 1, only[1]);
    assert.match(only[1], /only an implementer's/);
    // A newer implementer's record does not stand in for the reviewer's.
    assert.equal((await recheck(failed, { role: "implementer" }))[0], 1);
    // A canceled run finished nothing: named, and the pass before it stands.
    const stopped = await recheck({}, canceled);
    assert.equal(stopped[0], 0, stopped[1]);
    assert.match(stopped[1], /canceled/);
    assert.equal((await recheck(canceled))[0], 1);
    const nothing = await recheck({ reuse: null });
    assert.equal(nothing[0], 0);
    assert.match(nothing[1], /nothing was taken from CI/);
  } finally {
    f.r.cleanup();
  }
});

test("one failed read at the start leaves the question open; no gh closes it", async () => {
  const all = ["a.spec.ts", "b.spec.ts", "c.spec.ts"];
  for (const [error, taken] of [
    [
      Object.assign(new Error("Command failed: gh api"), {
        stderr: "gh: No server is currently available (HTTP 503)",
      }),
      3,
    ],
    [Object.assign(new Error("gh is not installed"), { final: true }), 0],
  ]) {
    const f = reviewed([all]);
    try {
      const stand = f.options.evidence();
      f.options.evidence = () => ({
        ...stand,
        refusal: async () => {
          throw error;
        },
      });
      const { code, record } = await verifyChange({
        argv: reviewer(),
        ...f.options,
      });
      assert.equal(code, 0, record.failed);
      assert.equal(record.reuse.credited.length, taken);
      assert.equal(f.files.length, taken ? 0 : 1);
      assert.equal(f.asked.length, taken ? 1 : 0);
      if (!taken) assert.match(handoff(record), /gh is not installed/);
    } finally {
      f.r.cleanup();
    }
  }
});

test("--wait takes minutes, and only a number of them", async () => {
  const f = reviewed([["a.spec.ts", "b.spec.ts", "c.spec.ts"]]);
  try {
    await verifyChange({ argv: reviewer("--wait", "2"), ...f.options });
    assert.equal(f.asked[0].limit, 120);
    for (const bad of ["soon", "-1"])
      await assert.rejects(
        verifyChange({ argv: reviewer("--wait", bad), ...f.options }),
        /--wait/,
      );
  } finally {
    f.r.cleanup();
  }
});

// ---------------------------------------------------------------------------
// An implementer's run and the Chromium spec files it leaves to the pull
// request's own CI (#930): pending, owed by the reviewer's run, never passed.

// `reviewed`'s repository, with the estimate standing in: CI sooner, or not.
const handedOff = (over = {}) =>
  reviewed([["a.spec.ts", "b.spec.ts", "c.spec.ts"]], {
    ...over,
    options: {
      expect: ({ units }) => ({
        units,
        reason: null,
        hereSeconds: 2880,
        ciSeconds: 1020,
        ...over.expect,
      }),
      ...over.options,
    },
  });

test("an implementer's run leaves Chromium pending when CI is expected sooner", async () => {
  const f = handedOff();
  try {
    const lines = [];
    const { code, record } = await verifyChange({
      ...f.options,
      log: (s) => lines.push(s),
    });
    assert.equal(code, 0, record.failed);
    // None ran, CI was asked nothing, and the rest ran here.
    assert.deepEqual(f.files, []);
    assert.deepEqual(f.asked, []);
    assert.ok(record.executed.includes("check:format"));
    assert.deepEqual(record.leftToCi.units, chromium("a", "b", "c"));
    // Pending is never passed: not run, not credited, not in the summary.
    assert.ok(!record.executed.some((u) => u.startsWith("chromium:")));
    assert.equal(record.reuse, null);
    const text = handoff(record);
    assert.doesNotMatch(/\*\*Ran:\*\*.*/.exec(text)[0], /Chromium/);
    assert.match(
      text,
      /\*\*Pending in CI, not run here:\*\* 3 Chromium spec files.*17 min.*48/,
    );
    assert.match(
      text,
      /\*\*Result:\*\* passed for what ran here; 3 Chromium spec files are pending in CI, not passed\./,
    );
    assert.match(
      text,
      /Owed: The reviewer's `make verify-change ARGS="--role reviewer"` on the final head.*--recheck/,
    );
    for (const u of chromium("a", "b", "c")) assert.ok(text.includes(u), u);
    assert.match(
      lines.at(-1),
      /passed here; 3 Chromium spec files are pending in CI, not passed/,
    );
  } finally {
    f.r.cleanup();
  }
});

test("--local, a slower CI, a failed estimate and a hand-added file run here", async () => {
  const everything = ["tests/a.spec.ts tests/b.spec.ts tests/c.spec.ts"];
  for (const [argv, over, reason] of [
    [["--local"], {}, /--local/],
    [
      [],
      { expect: { units: [], reason: "CI is not expected sooner" } },
      /not expected sooner/,
    ],
    [
      [],
      {
        options: {
          expect: () => {
            throw new Error("no schedule");
          },
        },
      },
      /no schedule/,
    ],
  ]) {
    const f = handedOff(over);
    try {
      const lines = [];
      const { code, record } = await verifyChange({
        argv,
        ...f.options,
        log: (s) => lines.push(s),
      });
      assert.equal(code, 0, record.failed);
      assert.deepEqual(
        f.files.map(([, list]) => list),
        everything,
      );
      assert.deepEqual(record.leftToCi.units, []);
      assert.match(record.leftToCi.reason, reason);
      assert.match(lines.join("\n"), reason);
      assert.doesNotMatch(handoff(record), /ending in CI/);
      assert.match(handoff(record), /\*\*Result:\*\* passed\./);
    } finally {
      f.r.cleanup();
    }
  }
  const f = handedOff();
  try {
    const plan = widen(makePlan({ cwd: f.r.dir }), {
      unit: "chromium:tests/b.spec.ts",
      reason: "its shader is this machine's to draw",
      role: "implementer",
      at: "2026-12-23T00:00:00Z",
    });
    const file = join(f.r.dir, ".verification", "widened.json");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(plan));
    const { record } = await verifyChange({
      argv: ["--plan", file],
      ...f.options,
    });
    assert.deepEqual(
      f.files.map(([, list]) => list),
      ["tests/b.spec.ts"],
    );
    assert.deepEqual(record.leftToCi.units, chromium("a", "c"));
    assert.deepEqual(
      record.executed.filter((u) => u.startsWith("chromium:")),
      chromium("b"),
    );
  } finally {
    f.r.cleanup();
  }
});

test("a reviewer's run never leaves a file pending, and other routes never ask", async () => {
  const never = () => {
    throw new Error("asked for an estimate");
  };
  // CI proves nothing, so the reviewer runs all three.
  const f = reviewed([[]], { options: { expect: never } });
  try {
    const { code, record } = await verifyChange({
      argv: reviewer(),
      ...f.options,
    });
    assert.equal(code, 0, record.failed);
    assert.equal(record.leftToCi, null);
    assert.deepEqual(
      record.executed.filter((u) => u.startsWith("chromium:")),
      chromium("a", "b", "c"),
    );
    f.r.write({ "package.json": "{}\n" });
    f.ran.length = 0;
    const full = await verifyChange(f.options);
    assert.deepEqual(f.ran, ["pre-pr"]);
    assert.equal(full.record.leftToCi, null);
  } finally {
    f.r.cleanup();
  }
});

test("a run that failed or was stopped hands nothing to CI", async () => {
  for (const stop of [false, true]) {
    const f = handedOff();
    try {
      const controller = new AbortController();
      const inner = f.options.run;
      f.options.run = async (s, o) => {
        const ok = await inner(s, o);
        if (s.name !== "format-check") return ok;
        if (stop) controller.abort();
        return false;
      };
      const lines = [];
      const { code, record } = await verifyChange({
        ...f.options,
        controller,
        log: (s) => lines.push(s),
      });
      assert.equal(code, stop ? 130 : 1);
      const text = handoff(record);
      assert.match(
        text,
        /\*\*Not run:\*\* 3 Chromium spec files.*did not pass.*run it again/,
      );
      assert.doesNotMatch(text, /ending in CI/);
      assert.doesNotMatch(text, /Owed: The reviewer's/);
      assert.doesNotMatch(lines.at(-1), /ending in CI/);
    } finally {
      f.r.cleanup();
    }
  }
});

test("a run stopped only for its own pictures still names what it left pending", () => {
  const plan = planOf([m("web/engine.worker.ts")]);
  const stages = stagesFor(plan, { darwin: true, leave: true });
  const text = handoff(
    changeRecord(
      {
        ok: false,
        failed: "gallery",
        times: [{ name: "verify-change", seconds: 1 }],
        results: [],
        notRun: [],
        executed: [],
        vanished: [],
        messages: [],
      },
      {
        plan,
        route: route(plan),
        stages,
        role: "implementer",
        darwin: true,
        leftToCi: {
          units: stages.pending,
          reason: null,
          hereSeconds: 2880,
          ciSeconds: 1020,
        },
      },
    ),
  );
  assert.match(text, /\*\*Result:\*\* failed at gallery/);
  assert.match(text, /\*\*Pending in CI, not run here:\*\* 2\d\d /);
  assert.match(text, /Owed: The reviewer's/);
});

test("on a real broad plan the reviewer's run owes every file left pending", () => {
  for (const path of [
    "web/main.tsx",
    "web/study-link.ts",
    "engine/expr/expr.go",
    "web/engine.worker.ts",
  ]) {
    const plan = planOf([m(path)]);
    const given = stagesFor(plan, { darwin: true, leave: true });
    const taken = stagesFor(plan, { darwin: true, reuse: true });
    const owed = taken.after.find((s) => s.fromCi).units;
    assert.ok(given.pending.length > 200, `${path}: ${given.pending.length}`);
    assert.deepEqual(given.pending, owed, path);
    // Nothing lost: pending or in one stage, and nothing in both.
    assert.deepEqual(stageUnits(given), nonLocal(plan), path);
    const ran = [
      ...given.quick,
      given.scripts,
      given.go,
      given.build,
      given.wasm,
      ...given.after,
    ]
      .filter(Boolean)
      .flatMap((s) => s.units);
    assert.ok(!ran.some((u) => given.pending.includes(u)), path);
    // What stays: the gallery check beside the artwork, and WebKit.
    const everything = stagesFor(plan, { darwin: true });
    assert.deepEqual(
      stageFor(given, "test-webkit")?.units,
      stageFor(everything, "test-webkit")?.units,
    );
    if (given.thumbnails) {
      const here = stageFor(given, "test-browser");
      assert.deepEqual(
        [...here.units, ...here.extra],
        ["chromium:tests/gallery.spec.ts"],
      );
    }
  }
});

test("a build only for the browsers is not made when they are left to CI", () => {
  const plan = planOf([m("tests/lace.spec.ts")]);
  assert.ok(!nonLocal(plan).some((u) => u === "check:build"));
  assert.ok(stagesFor(plan, { darwin: true }).build);
  assert.ok(stagesFor(plan, { darwin: true, reuse: true }).build);
  const left = stagesFor(plan, { darwin: true, leave: true });
  assert.ok(left.pending.length);
  assert.equal(left.build, null);
  assert.ok(!left.after.some((s) => s.browser));
});

test("from Git alone: a change to the checking code keeps everything here, one on main does not", async () => {
  const r = repo();
  const names = Array.from({ length: 24 }, (_, i) => `tests/f${i}.spec.ts`);
  const each = (text) => Object.fromEntries(names.map((f) => [f, text]));
  const here = (f) => readFileSync(join(root, f), "utf8");
  try {
    r.commit(
      {
        ...seed,
        ...each("test();\n"),
        ...Object.fromEntries(checkingCode.map((f) => [f, here(f)])),
        ".github/workflows/ci.yml": here(".github/workflows/ci.yml"),
        "tests/test-durations.json": JSON.stringify(
          Object.fromEntries(names.map((f) => [f.slice(6), 600])),
        ),
      },
      "seed",
    );
    r.run("update-ref", "refs/remotes/origin/main", "HEAD");
    r.run("checkout", "-q", "-b", "topic");
    r.commit(each("test(1);\n"), "change");
    const { options } = inRepo(r);
    const dry = async () =>
      (await verifyChange({ argv: ["--dry-run"], ...options })).leftToCi;
    assert.equal((await dry()).units.length, 24, (await dry()).reason);
    // What main has gained since the merge base is not this change's.
    r.run("checkout", "-q", "main");
    r.commit({ "scripts/pre-pr.mjs": "0;\n" }, "main moves");
    r.run("update-ref", "refs/remotes/origin/main", "HEAD");
    r.run("checkout", "-q", "topic");
    assert.equal((await dry()).units.length, 24, (await dry()).reason);
    // An uncommitted edit to a module a credit rests on, which the planner
    // does not answer with the full suite.
    const edited = "scripts/verification-cost.mjs";
    r.write({ [edited]: `${here(edited)}// edited\n` });
    const kept = await dry();
    assert.deepEqual(kept.units, []);
    assert.match(kept.reason, /not the base's: scripts\/verification-cost/);
  } finally {
    r.cleanup();
  }
});

test("--recheck refuses a pending handoff nobody reviewed, and an older head's record", async () => {
  const f = handedOff();
  try {
    const lines = [];
    const green = () => ({
      refusal: async () => [],
      settle: async ({ wanted }) => ({
        credited: wanted.map((unit) => ({ unit })),
        owed: [],
        refused: [],
        failures: [],
        run: { id: 7, attempt: 1, conclusion: "success" },
      }),
    });
    const recheck = async () => {
      lines.length = 0;
      const { code } = await verifyChange({
        argv: ["--recheck"],
        ...f.options,
        log: (s) => lines.push(s),
        evidence: green,
      });
      return [code, lines.join("\n")];
    };
    await verifyChange(f.options);
    // CI is green and the head unchanged: the implementer's run still
    // proves none of the three.
    const [code, text] = await recheck();
    assert.equal(code, 1, text);
    assert.match(text, /only an implementer's, which left 3 .*pending/);
    await verifyChange({ argv: reviewer(), ...f.options });
    assert.equal((await recheck())[0], 0, lines.join("\n"));
    // A push that touches only Markdown is another head all the same.
    f.r.commit({ "docs/a.md": "b\n" }, "docs");
    const [later, why] = await recheck();
    assert.equal(later, 1);
    assert.match(why, /no reviewer's record of tree/);
  } finally {
    f.r.cleanup();
  }
});
