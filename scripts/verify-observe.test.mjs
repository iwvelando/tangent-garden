// The comparison of a verification plan with exhaustive CI results
// (scripts/verify-observe.mjs, #879): what each run's tests did beside
// what the plan predicted, a seeded missed failure with no production
// fault, the gaps of collection kept apart from verification failures,
// and the durable summary that outlives the artifacts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  artifactAttempt,
  chromiumResults,
  goResults,
  observationMarkdown,
  sourceAttempts,
  mergeSummaries,
  publishSummary,
  readEvidence,
  observe,
  observationSchema,
  summarize,
  summaryMarkdown,
  validObservation,
} from "./verify-observe.mjs";
import { treeSource } from "./verify-graph.mjs";
import * as policy from "./verify-plan-policy.mjs";
import { planChanges } from "./verify-plan.mjs";

const root = join(import.meta.dirname, "..");
const t0 = Date.parse("2026-12-17T10:00:00Z");
const at = (s) => new Date(t0 + s * 1000).toISOString();

// A plan as `make verify-plan` writes it, cut to what the comparison
// reads.
const plan = (over = {}) => ({
  schema: "tangent-garden/verification-plan",
  version: 1,
  planner: { version: 1, revision: "p1" },
  policy: { version: 1, revision: "q1" },
  createdAt: at(5),
  mode: "ci",
  run: { id: 900, attempt: 1, event: "pull_request", pr: 42 },
  source: {
    head: "h".repeat(40),
    merge: "m".repeat(40),
    candidateTree: "t".repeat(40),
  },
  base: { commit: "b".repeat(40) },
  class: "product",
  full: null,
  selected: [
    { unit: "chromium:tests/a.spec.ts", reasons: ["x"] },
    { unit: "chromium:tests/d.spec.ts", reasons: ["x"] },
    { unit: "go:engine", reasons: ["x"] },
    { unit: "check:typecheck", reasons: ["x"] },
  ],
  excluded: [
    { unit: "chromium:tests/b.spec.ts", reason: "y" },
    { unit: "chromium:tests/c.spec.ts", reason: "y" },
    { unit: "webkit:tests/webkit.spec.ts", reason: "y" },
    { unit: "go:physical", reason: "y" },
  ],
  additions: [],
  ...over,
});

const result = (status, retry = 0, annotations = []) => ({
  status,
  retry,
  duration: 1000,
  errors: [],
  stdout: ["private output"],
  annotations,
});
const spec = (title, status, results, annotations = []) => ({
  title,
  tests: [{ status, results, annotations, projectName: "chromium" }],
});
// Shard 1 ran a.spec (one test failing: a selected failure) and b.spec
// (failing: the seeded miss), shard 2 ran c.spec (flaky, and a sanctioned
// skip). Shard 3, which held d.spec, uploaded nothing.
const shard1 = {
  suites: [
    {
      file: "a.spec.ts",
      title: "a.spec.ts",
      specs: [
        spec("a passes", "expected", [result("passed")]),
        spec("a fails", "unexpected", [result("failed"), result("failed", 1)]),
      ],
    },
    {
      file: "b.spec.ts",
      title: "b.spec.ts",
      suites: [
        {
          title: "group",
          specs: [spec("b fails", "unexpected", [result("failed")])],
        },
      ],
    },
  ],
};
const shard2 = {
  suites: [
    {
      file: "c.spec.ts",
      title: "c.spec.ts",
      specs: [
        spec("c flaky", "flaky", [result("failed"), result("passed", 1)]),
        spec(
          "c skipped",
          "skipped",
          [result("skipped")],
          [{ type: "skip", description: "needs a GPU" }],
        ),
      ],
    },
  ],
};
const goRecord = (mode, packages) => ({
  shard: "1/1",
  mode,
  complete: true,
  packages,
});
const goNative = goRecord("native", {
  "tangentgarden/engine": { tests: { TestA: 1 }, ok: true },
  "tangentgarden/physical": {
    tests: { TestX: 2, TestY: 1 },
    ok: false,
    failed: ["TestX"],
  },
});
const goRace = goRecord("race", {
  "tangentgarden/engine": { tests: { TestA: 1 }, ok: true },
  "tangentgarden/physical": { tests: { TestX: 2, TestY: 1 }, ok: true },
});
const job = (name, conclusion, end = 600, attempt = 1) => ({
  name,
  conclusion,
  status: "completed",
  started_at: at(10),
  completed_at: at(end),
  run_attempt: attempt,
});
const jobs = [
  job("changes", "success", 40),
  job("check", "success"),
  job("chromium (1/3)", "failure"),
  job("chromium (2/3)", "success"),
  job("chromium (3/3)", "cancelled"),
  job("go (1/1)", "failure"),
  job("webkit", "skipped"),
];
const run = {
  id: 900,
  attempt: 1,
  event: "pull_request",
  pr: 42,
  headSha: "h".repeat(40),
  testedTree: "t".repeat(40),
};
const results = () => ({
  chromium: [
    ...chromiumResults(shard1, { env: "chromium", attempt: 1 }),
    ...chromiumResults(shard2, { env: "chromium", attempt: 1 }),
  ],
  webkit: [],
  go: [
    ...goResults(goNative, { attempt: 1 }),
    ...goResults(goRace, { attempt: 1 }),
  ],
  artifacts: [
    { name: "chromium-test-timings-1", status: "read" },
    { name: "chromium-test-timings-2", status: "read" },
    { name: "race-test-timings-1", status: "read" },
  ],
});

test("a seeded missed failure is a selection miss; a selected one is not", () => {
  const o = observe({ plan: plan(), run, jobs, results: results() });
  assert.equal(o.schema, observationSchema);
  assert.deepEqual(
    o.misses.map((f) => `${f.unit} ${f.env} ${f.test}`),
    [
      "chromium:tests/b.spec.ts chromium b.spec.ts › group › b fails",
      "go:physical go-native TestX",
    ],
  );
  assert.deepEqual(
    o.failures.filter((f) => f.selected).map((f) => f.test),
    ["a.spec.ts › a fails"],
  );
  assert.equal(o.counts.selected.failed, 1);
  assert.equal(o.counts.omitted.failed, 2);
  // Results carry no output, errors or attachments.
  assert.doesNotMatch(JSON.stringify(o), /private output/);
});

test("flaky, skipped and truly passed results are told apart", () => {
  const o = observe({ plan: plan(), run, jobs, results: results() });
  assert.equal(o.counts.omitted.flaky, 1);
  assert.equal(o.counts.omitted.skipped, 1);
  assert.equal(o.counts.selected.passed, 3); // a passes, Go engine twice
  assert.deepEqual(o.flaky, [
    {
      unit: "chromium:tests/c.spec.ts",
      env: "chromium",
      test: "c.spec.ts › c flaky",
      selected: false,
      attempt: 1,
    },
  ]);
  assert.deepEqual(o.skips, [
    {
      unit: "chromium:tests/c.spec.ts",
      env: "chromium",
      test: "c.spec.ts › c skipped",
      reason: "needs a GPU",
    },
  ]);
});

test("a selected unit without results is unobserved, with the reason", () => {
  const o = observe({ plan: plan(), run, jobs, results: results() });
  const d = o.unobserved.find((u) => u.unit === "chromium:tests/d.spec.ts");
  assert.ok(d, JSON.stringify(o.unobserved));
  assert.equal(d.selected, true);
  assert.match(
    d.reason,
    /chromium \(3\/3\) cancelled|no chromium-test-timings-3/,
  );
  // WebKit was skipped by its own reviewed decision: unobserved, not failed.
  const w = o.unobserved.find((u) => u.unit === "webkit:tests/webkit.spec.ts");
  assert.match(w.reason, /webkit job skipped/);
  assert.equal(o.verdict, "partial");
  assert.ok(o.gaps.some((g) => /chromium-test-timings-3/.test(g)));
});

test("check is compared as one job, with the parts the plan selected", () => {
  const failing = jobs.map((j) =>
    j.name === "check"
      ? {
          ...job("check", "failure"),
          runner_name: "GitHub Actions 1",
          steps: [
            {
              name: "Run make check SKIP_RACE=1 SKIP_COVER=1",
              status: "completed",
              conclusion: "failure",
              started_at: at(20),
              completed_at: at(500),
            },
          ],
        }
      : j,
  );
  const o = observe({ plan: plan(), run, jobs: failing, results: results() });
  assert.deepEqual(o.check, {
    conclusion: "failure",
    failure: "tests",
    selected: ["typecheck"],
    predicted: ["typecheck"],
    attribution: "partly selected",
    predictionAttribution: "partly selected",
  });
  const none = observe({
    plan: plan({
      selected: plan().selected.filter((s) => !s.unit.startsWith("check:")),
    }),
    run,
    jobs: failing,
    results: results(),
  });
  assert.equal(none.check.attribution, "omitted");
  assert.ok(none.misses.some((m) => m.unit === "check"));
});

test("a full plan can miss nothing, and additions count as selected", () => {
  const full = observe({
    plan: plan({
      class: "full",
      full: { reasons: [{ reason: "z" }] },
      selected: [{ unit: "full", reasons: [] }],
      excluded: [],
    }),
    run,
    jobs,
    results: results(),
  });
  assert.deepEqual(full.misses, []);
  assert.equal(full.counts.omitted.failed, 0);
  const widened = observe({
    plan: plan({
      additions: [
        { unit: "chromium:tests/b.spec.ts", reason: "r", role: "reviewer" },
      ],
    }),
    run,
    jobs,
    results: results(),
  });
  assert.deepEqual(
    widened.misses.map((m) => m.unit),
    ["go:physical"],
  );
  // The original prediction would have missed it.
  assert.deepEqual(
    widened.predictionMisses.map((m) => m.unit),
    ["chromium:tests/b.spec.ts", "go:physical"],
  );
});

test("collection problems are gaps, never verification failures", () => {
  const missing = observe({ plan: null, run, jobs, results: results() });
  assert.equal(missing.verdict, "unavailable");
  assert.match(missing.gaps.join(" "), /no verification plan/);
  assert.deepEqual(missing.misses, []);
  const broken = observe({
    plan: {
      schema: "tangent-garden/verification-plan",
      version: 1,
      error: "boom",
    },
    run,
    jobs,
    results: results(),
  });
  assert.equal(broken.verdict, "unavailable");
  assert.match(broken.gaps.join(" "), /could not be made: boom/);
  const alien = observe({
    plan: { schema: "other", version: 9 },
    run,
    jobs,
    results: results(),
  });
  assert.equal(alien.verdict, "unavailable");
});

test("a plan made after results, or for another tree, is flagged", () => {
  const late = observe({
    plan: plan({ createdAt: at(700) }),
    run,
    jobs,
    results: results(),
  });
  assert.equal(late.planBeforeResults, false);
  assert.ok(late.gaps.some((g) => /after the first test job finished/.test(g)));
  const other = observe({
    plan: plan(),
    run: { ...run, testedTree: "x".repeat(40) },
    jobs,
    results: results(),
  });
  assert.equal(other.treeMatches, false);
  assert.ok(other.gaps.some((g) => /tested tree/.test(g)));
  const ok = observe({ plan: plan(), run, jobs, results: results() });
  assert.equal(ok.planBeforeResults, true);
  assert.equal(ok.treeMatches, true);
});

test("an observation's shape is validated before it is kept", () => {
  const o = observe({ plan: plan(), run, jobs, results: results() });
  assert.equal(validObservation(o), true);
  assert.equal(validObservation({ ...o, schema: "x" }), false);
  assert.equal(validObservation({ ...o, run: { id: "900; rm -rf" } }), false);
  assert.equal(validObservation({ ...o, misses: "x" }), false);
});

test("the summary keeps records the artifacts no longer hold", () => {
  const o = observe({ plan: plan(), run, jobs, results: results() });
  const first = summarize(
    [
      { status: "observed", observation: o },
      { status: "superseded", run: { id: 899, attempt: 1, pr: 42 } },
      {
        status: "missing",
        run: { id: 898, attempt: 1, pr: 41 },
        reason: "no verification-plan artifact",
      },
    ],
    { collectedAt: at(900) },
  );
  assert.equal(first.schema, "tangent-garden/verification-observations");
  assert.equal(first.totals.observed, 1);
  assert.equal(first.totals.misses, 2);
  assert.equal(first.totals.superseded, 1);
  assert.equal(first.totals.missing, 1);
  // Later, run 900's artifacts expire: the earlier record stands.
  const later = summarize(
    [
      {
        status: "missing",
        run: { id: 900, attempt: 1, pr: 42 },
        reason: "expired",
      },
      { status: "observed", observation: { ...o, run: { ...o.run, id: 901 } } },
    ],
    { collectedAt: at(2000) },
  );
  const merged = mergeSummaries(first, later);
  assert.deepEqual(
    merged.records.map((r) => `${r.run.id} ${r.status}`),
    ["898 missing", "899 superseded", "900 observed", "901 observed"],
  );
  assert.equal(merged.totals.observed, 2);
  assert.match(summaryMarkdown(merged), /Selection misses: 4/);
});

// ---------------------------------------------------------------------------
// The CI step and the collector, end to end through a stand-in for `gh`.

const stub = `#!/usr/bin/env node
const fs = require("fs");
const path = process.argv[process.argv.length - 1];
const routes = JSON.parse(fs.readFileSync(process.env.STUB_GH_ROUTES, "utf8"));
if (process.env.STUB_GH_LOG) fs.appendFileSync(process.env.STUB_GH_LOG, path + "\\n");
for (const [pattern, answer] of routes)
  if (new RegExp(pattern).test(path)) {
    if (answer.fail) { process.stderr.write(answer.fail); process.exit(1); }
    process.stdout.write(answer.file ? fs.readFileSync(answer.file) : JSON.stringify(answer.json));
    process.exit(0);
  }
process.stderr.write("gh stub: no route for " + path);
process.exit(1);
`;
function setup() {
  const dir = mkdtempSync(join(tmpdir(), "verify-observe-test-"));
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin", "gh"), stub);
  chmodSync(join(dir, "bin", "gh"), 0o755);
  const zip = (name, json) => {
    const work = mkdtempSync(join(dir, "zip-"));
    writeFileSync(join(work, name), JSON.stringify(json));
    execFileSync("zip", ["-qj", join(work, "a.zip"), join(work, name)]);
    return join(work, "a.zip");
  };
  const command = (routes, args, env = {}, { cwd = root, argv } = {}) => {
    writeFileSync(join(dir, "routes.json"), JSON.stringify(routes));
    writeFileSync(join(dir, "log.txt"), "");
    return spawnSync(
      argv ? argv[0] : process.execPath,
      argv ? argv.slice(1) : ["scripts/verify-observe.mjs", ...args],
      {
        cwd,
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${join(dir, "bin")}:${process.env.PATH}`,
          STUB_GH_ROUTES: join(dir, "routes.json"),
          STUB_GH_LOG: join(dir, "log.txt"),
          GH_REPO: "o/r",
          ...env,
        },
      },
    );
  };
  const requests = () =>
    readFileSync(join(dir, "log.txt"), "utf8").split("\n").filter(Boolean);
  return {
    dir,
    zip,
    command,
    requests,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}
const artifact = (id, name, created = 100) => ({
  id,
  name,
  created_at: at(created),
  expired: false,
});
const routesFor = (
  s,
  {
    planZip = true,
    extra = [],
    dist = true,
    jobs: runJobs = jobs,
    planned = plan(),
  } = {},
) => [
  ["actions/runs/900/attempts/1/jobs", { json: { jobs: runJobs } }],
  [
    "actions/runs/900/artifacts",
    {
      json: {
        artifacts: [
          ...(planZip ? [artifact(1, "verification-plan", 30)] : []),
          artifact(2, "chromium-test-timings-1"),
          artifact(3, "chromium-test-timings-2"),
          artifact(4, "race-test-timings-1"),
          ...(dist ? [artifact(5, `dist-${"t".repeat(40)}`)] : []),
          ...extra,
        ],
      },
    },
  ],
  [
    "actions/runs/900$",
    {
      json: {
        id: 900,
        run_attempt: 1,
        event: "pull_request",
        head_sha: "h".repeat(40),
        status: "in_progress",
        pull_requests: [{ number: 42 }],
      },
    },
  ],
  ["artifacts/1/zip", { file: s.zip("verification-plan.json", planned) }],
  ["artifacts/2/zip", { file: s.zip("test-timings.json", shard1) }],
  ["artifacts/3/zip", { file: s.zip("test-timings.json", shard2) }],
  ["artifacts/4/zip", { file: s.zip("native-timings.json", goNative) }],
];

// A check job that fails uploads no build, so before #897 its run's
// tested tree was unknown and its observation never live. The marker it
// uploads before `make check` names the tree whatever the outcome.
test("a run whose check failed is live when its tree marker matches the plan", () => {
  const s = setup();
  try {
    const out = join(s.dir, "observation.json");
    const failedCheck = jobs.map((j) =>
      j.name === "check" ? { ...j, conclusion: "failure" } : j,
    );
    // Artifact names carry real, hexadecimal trees.
    const tree = "a".repeat(40);
    const planned = plan({ source: { ...plan().source, candidateTree: tree } });
    const observeWith = (extra) => {
      const r = s.command(
        routesFor(s, { dist: false, jobs: failedCheck, extra, planned }),
        ["--ci", "--out", out],
        { RUN_ID: "900", RUN_ATTEMPT: "1" },
      );
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(readFileSync(out, "utf8"));
    };
    const marked = observeWith([artifact(6, `tested-tree-${tree}`, 20)]);
    assert.equal(marked.run.testedTree, tree);
    assert.equal(marked.treeMatches, true);
    assert.equal(marked.live, true);
    assert.ok(!marked.gaps.includes("the tested tree is unknown"));
    assert.equal(marked.check.conclusion, "failure");
    // Without the marker, as before #897: unknown, and not live.
    const unmarked = observeWith([]);
    assert.equal(unmarked.run.testedTree, null);
    assert.equal(unmarked.live, false);
    assert.ok(unmarked.gaps.includes("the tested tree is unknown"));
    // A marker for another tree is a mismatch, never live.
    const other = observeWith([
      artifact(6, `tested-tree-${"b".repeat(40)}`, 20),
    ]);
    assert.equal(other.treeMatches, false);
    assert.equal(other.live, false);
  } finally {
    s.cleanup();
  }
});

test("the CI step writes the observation and a summary, and never fails", () => {
  const s = setup();
  try {
    const out = join(s.dir, "observation.json");
    const summary = join(s.dir, "summary.md");
    const r = s.command(routesFor(s), ["--ci", "--out", out], {
      RUN_ID: "900",
      RUN_ATTEMPT: "1",
      GITHUB_STEP_SUMMARY: summary,
    });
    assert.equal(r.status, 0, r.stderr);
    const o = JSON.parse(readFileSync(out, "utf8"));
    assert.equal(o.verdict, "partial");
    assert.deepEqual(
      o.misses.map((m) => m.unit),
      ["chromium:tests/b.spec.ts", "go:physical"],
    );
    assert.match(readFileSync(summary, "utf8"), /Selection misses: 2/);

    // No plan artifact, and the API refusing everything: still exit 0.
    const r2 = s.command(
      routesFor(s, { planZip: false }),
      ["--ci", "--out", out],
      { RUN_ID: "900", RUN_ATTEMPT: "1" },
    );
    assert.equal(r2.status, 0);
    assert.equal(JSON.parse(readFileSync(out, "utf8")).verdict, "unavailable");
    const r3 = s.command(
      [[".", { fail: "HTTP 403: Resource not accessible by integration" }]],
      ["--ci", "--out", out],
      { RUN_ID: "900", RUN_ATTEMPT: "1" },
    );
    assert.equal(r3.status, 0);
    const o3 = JSON.parse(readFileSync(out, "utf8"));
    assert.equal(o3.verdict, "unavailable");
    assert.match(o3.gaps.join(" "), /403/);
    // Even a command line it cannot read leaves the job passing.
    const r4 = s.command(routesFor(s), ["--ci", "--no-such-option"], {
      RUN_ID: "900",
      RUN_ATTEMPT: "1",
    });
    assert.equal(r4.status, 0);
    assert.match(r4.stderr, /unknown option/);
  } finally {
    s.cleanup();
  }
});

test("the collector keeps stored observations, notes gaps and writes a durable summary", () => {
  const s = setup();
  try {
    const o = observe({ plan: plan(), run, jobs, results: results() });
    const runs = [
      {
        id: 900,
        run_number: 10,
        run_attempt: 1,
        event: "pull_request",
        status: "completed",
        conclusion: "failure",
        head_sha: "h".repeat(40),
        created_at: at(0),
        pull_requests: [{ number: 42 }],
      },
      {
        id: 899,
        run_number: 9,
        run_attempt: 1,
        event: "pull_request",
        status: "completed",
        conclusion: "cancelled",
        head_sha: "g".repeat(40),
        created_at: at(-100),
        pull_requests: [{ number: 42 }],
      },
      {
        id: 898,
        run_number: 8,
        run_attempt: 1,
        event: "pull_request",
        status: "completed",
        conclusion: "success",
        head_sha: "f".repeat(40),
        created_at: at(-200),
        pull_requests: [{ number: 41 }],
      },
      {
        id: 897,
        run_number: 7,
        run_attempt: 1,
        event: "pull_request",
        status: "in_progress",
        conclusion: null,
        head_sha: "e".repeat(40),
        created_at: at(-50),
        pull_requests: [{ number: 40 }],
      },
    ];
    const routes = [
      ["workflows/ci.yml/runs", { json: { workflow_runs: runs } }],
      [
        "actions/runs/900/artifacts",
        { json: { artifacts: [artifact(11, "verification-observation-1")] } },
      ],
      ["actions/runs/899/artifacts", { json: { artifacts: [] } }],
      [
        "actions/runs/898/artifacts",
        {
          json: {
            artifacts: [
              { ...artifact(12, "verification-observation-1"), expired: true },
            ],
          },
        },
      ],
      ["artifacts/11/zip", { file: s.zip("verification-observation.json", o) }],
    ];
    const file = join(s.dir, "observations.json.gz");
    const r = s.command(routes, [
      "collect",
      "--runs",
      "7-10",
      "--summary",
      file,
    ]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Selection misses: 2/);
    const summary = JSON.parse(gunzipSync(readFileSync(file)).toString("utf8"));
    assert.deepEqual(
      summary.records.map((x) => `${x.run.id} ${x.status}`),
      ["897 pending", "898 missing", "899 superseded", "900 observed"],
    );
    assert.match(summary.records[1].reason, /expired/);
    // A second collection after 900's artifact expired keeps its record.
    const r2 = s.command(
      [
        ["workflows/ci.yml/runs", { json: { workflow_runs: runs } }],
        ["actions/runs/\\d+/artifacts", { json: { artifacts: [] } }],
      ],
      ["collect", "--runs", "7-10", "--summary", file, "--merge", file],
    );
    assert.equal(r2.status, 0, r2.stderr);
    const again = JSON.parse(gunzipSync(readFileSync(file)).toString("utf8"));
    assert.equal(
      again.records.find((x) => x.run.id === 900).status,
      "observed",
    );
    // And it replays with no network at all.
    const r3 = s.command([], ["collect", "--from-summary", file]);
    assert.equal(r3.status, 0, r3.stderr);
    assert.match(r3.stdout, /Selection misses: 2/);
  } finally {
    s.cleanup();
  }
});

// ---------------------------------------------------------------------------
// The workflow: the plan is made before any result, the comparison after,
// and neither can fail Verify, hold a runner at the start of a run, or
// change what runs.

const workflow = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
const jobBlocks = new Map(
  workflow
    .slice(workflow.search(/^jobs:\n/m))
    .split(/^(?=  [\w-]+:)/m)
    .slice(1)
    .map((block) => [block.match(/^  ([\w-]+):/)[1], block]),
);

test("the changes job plans the merge tree before results, and cannot fail on it", () => {
  const changes = jobBlocks.get("changes");
  assert.doesNotMatch(changes, /^    needs:/m, "changes waits for nothing");
  const plan = changes.match(/^      - id: plan\n(?:        .*\n)+/m)?.[0];
  assert.ok(plan, "a plan step");
  assert.match(plan, /continue-on-error: true/);
  assert.match(
    plan,
    /node scripts\/verify-plan\.mjs --ci --json verification-plan\.json/,
  );
  assert.match(changes, /name: verification-plan\n/);
  assert.match(changes, /path: verification-plan\.json/);
  assert.match(changes, /retention-days: 90/);
  // The planner reads the whole tree, not only scripts/.
  assert.doesNotMatch(changes, /sparse-checkout:/);
});

test("the observe job compares after the tests, beside verify, and never decides a run", () => {
  const observeJob = jobBlocks.get("observe");
  assert.ok(observeJob);
  assert.match(
    observeJob,
    /^    needs: \[changes, check, race, browser, webkit\]$/m,
  );
  assert.match(
    observeJob,
    /^    if: \$\{\{ !cancelled\(\) && github\.event_name == 'pull_request' \}\}$/m,
  );
  assert.match(observeJob, /^    continue-on-error: true$/m);
  assert.match(
    observeJob,
    /node scripts\/verify-observe\.mjs --ci --out verification-observation\.json/,
  );
  assert.match(
    observeJob,
    /name: verification-observation-\$\{\{ github\.run_attempt \}\}/,
  );
  assert.match(observeJob, /retention-days: 90/);
  // Read-only, and only its own scripts.
  const permissions = observeJob.match(
    /^    permissions:\n((?:      .*\n)+)/m,
  )[1];
  assert.deepEqual(
    permissions
      .trim()
      .split("\n")
      .map((l) => l.trim())
      .sort(),
    ["actions: read", "contents: read"],
  );
  assert.match(observeJob, /sparse-checkout: \|\n\s+scripts\n\s+tests\n/);
  // Nothing waits on it: not verify, deploy or anything else.
  for (const [name, block] of jobBlocks)
    assert.doesNotMatch(
      block,
      /^    needs: .*\bobserve\b/m,
      `${name} needs observe`,
    );
});

test("the webkit job keeps a JSON report of its tests for the comparison", () => {
  const webkit = jobBlocks.get("webkit");
  assert.match(webkit, /make test-webkit REPORTER=dot,json/);
  assert.match(webkit, /PLAYWRIGHT_JSON_OUTPUT_NAME: webkit-test-report\.json/);
  assert.match(webkit, /name: webkit-test-report\n/);
  const upload = webkit
    .split(/^      - /m)
    .find((st) => /name: webkit-test-report\n/.test(st));
  assert.match(upload, /^if: \$\{\{ !cancelled\(\) \}\}$/m);
  assert.match(upload, /uses: actions\/upload-artifact@/);
});

// ---------------------------------------------------------------------------
// The evidence branch: where the summary outlives the artifacts.

test("a stored record keeps only the typed fields an observation may carry", () => {
  const o = observe({ plan: plan(), run, jobs, results: results() });
  const tampered = {
    ...o,
    evil: "<script>",
    plan: { ...o.plan, class: "x".repeat(5000), extra: { nested: true } },
    misses: [{ ...o.misses[0], test: "y".repeat(5000), payload: "z" }],
    gaps: ["g".repeat(5000)],
  };
  const [record] = summarize([{ status: "observed", observation: tampered }], {
    collectedAt: at(1),
  }).records;
  assert.equal(record.evil, undefined);
  assert.equal(record.plan.extra, undefined);
  assert.equal(record.plan.class.length, 300);
  assert.equal(record.misses[0].payload, undefined);
  assert.equal(record.misses[0].test.length, 300);
  assert.equal(record.gaps[0].length, 300);
});

function remote() {
  const dir = mkdtempSync(join(tmpdir(), "verify-observe-remote-"));
  const git = (cwd, ...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git(dir, "init", "-q", "--bare", "-b", "main", "origin.git");
  const clone = (name) => {
    git(dir, "clone", "-q", join(dir, "origin.git"), name);
    const c = join(dir, name);
    git(c, "config", "user.email", "test@example.com");
    git(c, "config", "user.name", "Test");
    git(c, "config", "commit.gpgsign", "false");
    return c;
  };
  return {
    dir,
    git,
    clone,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test("publishing merges into the evidence branch, and retries when it moved", () => {
  const r = remote();
  try {
    const a = r.clone("a");
    const b = r.clone("b");
    const o = observe({ plan: plan(), run, jobs, results: results() });
    const first = summarize([{ status: "observed", observation: o }], {
      collectedAt: at(1),
    });
    publishSummary({ cwd: a, branch: "verification-evidence", summary: first });
    assert.deepEqual(
      readEvidence({ cwd: b, branch: "verification-evidence" }).records.map(
        (x) => x.run.id,
      ),
      [900],
    );
    // b publishes 901 while a, unaware, publishes 902: a's first push is
    // refused, and it merges b's record before pushing again.
    const second = summarize(
      [
        {
          status: "observed",
          observation: { ...o, run: { ...o.run, id: 902 } },
        },
      ],
      { collectedAt: at(3) },
    );
    let raced = false;
    publishSummary({
      cwd: a,
      branch: "verification-evidence",
      summary: second,
      beforePush: () => {
        if (raced) return;
        raced = true;
        publishSummary({
          cwd: b,
          branch: "verification-evidence",
          summary: summarize(
            [
              {
                status: "missing",
                run: { id: 901, attempt: 1, pr: 7 },
                reason: "expired",
              },
            ],
            { collectedAt: at(2) },
          ),
        });
      },
    });
    const stored = readEvidence({ cwd: b, branch: "verification-evidence" });
    assert.deepEqual(
      stored.records.map((x) => `${x.run.id} ${x.status}`),
      ["900 observed", "901 missing", "902 observed"],
    );
    // A later collection that found 900's artifacts gone keeps its record.
    publishSummary({
      cwd: b,
      branch: "verification-evidence",
      summary: summarize(
        [
          {
            status: "missing",
            run: { id: 900, attempt: 1, pr: 42 },
            reason: "expired",
          },
        ],
        { collectedAt: at(4) },
      ),
    });
    assert.equal(
      readEvidence({ cwd: a, branch: "verification-evidence" }).records[0]
        .status,
      "observed",
    );
    // The branch holds the summary and a README, and nothing from main.
    r.git(a, "fetch", "-q", "origin", "verification-evidence");
    assert.deepEqual(
      r
        .git(a, "ls-tree", "--name-only", "origin/verification-evidence")
        .split("\n"),
      ["README.md", "observations.json.gz"],
    );
    assert.equal(readEvidence({ cwd: a, branch: "missing-branch" }), null);
  } finally {
    r.cleanup();
  }
});

test("the recording workflow runs main's collector on data alone, and writes only the evidence branch", () => {
  const wf = readFileSync(
    join(root, ".github/workflows/observations.yml"),
    "utf8",
  );
  assert.match(
    wf,
    /^on:\n  workflow_run:\n    workflows: \[Verify\]\n    types: \[completed\]\n/m,
  );
  assert.match(wf, /^  schedule:\n    - cron: /m);
  assert.match(wf, /^  workflow_dispatch:/m);
  assert.match(wf, /^permissions: \{\}$/m);
  const job = wf.slice(wf.search(/^jobs:\n/m));
  const permissions = job.match(/^    permissions:\n((?:      .*\n)+)/m)[1];
  assert.deepEqual(
    permissions
      .trim()
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => !l.startsWith("#"))
      .sort(),
    ["actions: read", "contents: write"],
  );
  // The default branch's code: no ref of the run that triggered it.
  assert.doesNotMatch(job, /\bref:/);
  assert.doesNotMatch(job, /head_sha|head_branch|head\.ref/);
  assert.match(
    job,
    /node scripts\/verify-observe\.mjs collect --days "\$DAYS" --publish verification-evidence/,
  );
  assert.match(
    wf,
    /^concurrency:\n  group: verification-observations\n  cancel-in-progress: false$/m,
  );
});

test("a replay compares a plan made later with a past run, and says so", () => {
  const s = setup();
  try {
    const later = join(s.dir, "plan.json");
    writeFileSync(later, JSON.stringify(plan({ createdAt: at(5000) })));
    const out = join(s.dir, "replayed.json");
    const r = s.command(routesFor(s, { planZip: false }), [
      "replay",
      "--run",
      "900",
      "--attempt",
      "1",
      "--plan",
      later,
      "--out",
      out,
    ]);
    assert.equal(r.status, 0, r.stderr);
    const o = JSON.parse(readFileSync(out, "utf8"));
    assert.equal(o.replayed, true);
    assert.equal(o.planBeforeResults, false);
    assert.deepEqual(
      o.misses.map((m) => m.unit),
      ["chromium:tests/b.spec.ts", "go:physical"],
    );
    assert.match(r.stdout, /Replayed with a plan made after the run/);
  } finally {
    s.cleanup();
  }
});

// ---------------------------------------------------------------------------
// From the exploration review: sparse checkouts, attempts, coverage by
// environment, provenance, infrastructure failures, exact totals, the
// public commands and incremental collection.

const sparseOf = (text, job) => {
  const block = job
    ? text.slice(text.search(new RegExp(`^  ${job}:`, "m")))
    : text;
  const m = /sparse-checkout: (?:\|\n((?: {12,}\S.*\n)+)|(\S+))/.exec(block);
  return m[1] ? m[1].trim().split(/\s+/) : [m[2]];
};
// A copy of exactly what a sparse checkout in cone mode holds: the named
// directories and the top-level files.
function sparseCopy(dirs, into) {
  for (const entry of readdirSync(root, { withFileTypes: true }))
    if (entry.isFile()) cpSync(join(root, entry.name), join(into, entry.name));
  for (const d of dirs)
    cpSync(join(root, d), join(into, d), { recursive: true });
}

test("both entry points load from their workflows' own sparse checkouts", () => {
  const s = setup();
  try {
    const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
    const rec = readFileSync(
      join(root, ".github/workflows/observations.yml"),
      "utf8",
    );
    for (const [name, dirs, args] of [
      ["observe", sparseOf(ci, "observe"), ["--ci", "--out", "o.json"]],
      ["record", sparseOf(rec), ["collect", "--runs", "7-10"]],
    ]) {
      const into = mkdtempSync(join(s.dir, `${name}-`));
      sparseCopy(dirs, into);
      const r = s.command(
        [
          ...routesFor(s),
          ["workflows/ci.yml/runs", { json: { workflow_runs: [] } }],
        ],
        args,
        { RUN_ID: "900", RUN_ATTEMPT: "1" },
        {
          cwd: into,
          argv: [process.execPath, "scripts/verify-observe.mjs", ...args],
        },
      );
      assert.equal(r.status, 0, `${name}: ${r.stderr}`);
      assert.doesNotMatch(r.stderr, /ERR_MODULE_NOT_FOUND/, name);
      if (name === "observe")
        assert.equal(
          JSON.parse(readFileSync(join(into, "o.json"), "utf8")).verdict,
          "partial",
        );
    }
  } finally {
    s.cleanup();
  }
});

// Attempt 1's shard failed; attempt 2 reran it and passed, replacing its
// archive. Neither attempt has a stored observation.
const rerunRoutes = (
  s,
  { cancelledLatest = false, storedFirst = null } = {},
) => {
  const shardJob = (attempt) => ({
    name: "chromium (1/1)",
    status: "completed",
    conclusion:
      attempt === 1 ? "failure" : cancelledLatest ? "cancelled" : "success",
    created_at: at(attempt * 600),
    started_at: at(attempt * 600 + 5),
    completed_at: at(attempt * 600 + 480),
    run_attempt: attempt,
  });
  const meta = {
    id: 7,
    run_number: 1294,
    run_attempt: 2,
    status: "completed",
    conclusion: cancelledLatest ? "cancelled" : "success",
    event: "pull_request",
    head_sha: "a".repeat(40),
    created_at: at(0),
    pull_requests: [{ number: 42 }],
  };
  const p = plan({
    run: { id: 7, attempt: 1, event: "pull_request", pr: 42 },
    createdAt: at(30),
    source: { candidateTree: "b".repeat(40) },
    selected: [{ unit: "chromium:tests/a.spec.ts", reasons: ["x"] }],
    excluded: [],
  });
  const report = {
    suites: [
      {
        file: "a.spec.ts",
        title: "a.spec.ts",
        specs: [spec("A", "expected", [result("passed")])],
      },
    ],
  };
  return {
    meta,
    plan: p,
    routes: [
      ["workflows/ci.yml/runs", { json: { workflow_runs: [meta] } }],
      ["actions/runs/7/attempts/1/jobs", { json: { jobs: [shardJob(1)] } }],
      ["actions/runs/7/attempts/2/jobs", { json: { jobs: [shardJob(2)] } }],
      [
        "actions/runs/7/artifacts",
        {
          json: {
            artifacts: [
              artifact(1, "verification-plan", 30),
              // Uploaded by attempt 2's shard, at 1,690 s.
              artifact(2, "chromium-test-timings-1", 1690),
              artifact(3, `dist-${"b".repeat(40)}`, 40),
              ...(storedFirst
                ? [artifact(4, "verification-observation-1", 1100)]
                : []),
            ],
          },
        },
      ],
      ["actions/runs/7$", { json: meta }],
      ["artifacts/1/zip", { file: s.zip("verification-plan.json", p) }],
      ["artifacts/2/zip", { file: s.zip("test-timings.json", report) }],
      ...(storedFirst
        ? [
            [
              "artifacts/4/zip",
              { file: s.zip("verification-observation.json", storedFirst) },
            ],
          ]
        : []),
    ],
  };
};

test("a rerun's attempts are each accounted for, and never credited with another's archive", () => {
  const s = setup();
  try {
    const { routes, plan: p } = rerunRoutes(s);
    const file = join(s.dir, "summary.json");
    const r = s.command(routes, [
      "collect",
      "--runs",
      "1294-1294",
      "--summary",
      file,
    ]);
    assert.equal(r.status, 0, r.stderr);
    const records = JSON.parse(readFileSync(file, "utf8")).records;
    assert.deepEqual(
      records.map((x) => x.run.attempt),
      [1, 2],
    );
    const first = records[0];
    // Attempt 1's own shard archive is gone: a gap, not a pass.
    assert.notEqual(first.verdict, "complete");
    assert.equal(first.counts?.selected.passed ?? 0, 0);
    assert.equal(records[1].status, "observed");
    assert.equal(records[1].counts.selected.passed, 1);

    const planFile = join(s.dir, "plan.json");
    writeFileSync(planFile, JSON.stringify(p));
    const out = join(s.dir, "replay.json");
    const r2 = s.command(routes, [
      "replay",
      "--run",
      "7",
      "--attempt",
      "1",
      "--plan",
      planFile,
      "--out",
      out,
    ]);
    assert.equal(r2.status, 0, r2.stderr);
    const replay = JSON.parse(readFileSync(out, "utf8"));
    assert.equal(replay.jobs[0].conclusion, "failure");
    assert.equal(replay.verdict, "partial");
    assert.equal(replay.counts.selected.passed, 0);
    assert.match(
      replay.gaps.join(" "),
      /chromium-test-timings-1.*attempt 1|attempt 1.*chromium-test-timings-1/,
    );
  } finally {
    s.cleanup();
  }
});

test("a canceled latest attempt keeps its earlier attempts' observations", () => {
  const s = setup();
  try {
    const stored = observe({
      plan: plan(),
      run: { ...run, id: 7, attempt: 1 },
      jobs,
      results: results(),
    });
    const { routes } = rerunRoutes(s, {
      cancelledLatest: true,
      storedFirst: stored,
    });
    const file = join(s.dir, "summary.json");
    const r = s.command(routes, [
      "collect",
      "--runs",
      "1294-1294",
      "--summary",
      file,
    ]);
    assert.equal(r.status, 0, r.stderr);
    const records = JSON.parse(readFileSync(file, "utf8")).records;
    assert.deepEqual(
      records.map((x) => `${x.run.attempt} ${x.status}`),
      ["1 observed", "2 cancelled"],
    );
  } finally {
    s.cleanup();
  }
});

test("the documented replay command works as written", () => {
  const s = setup();
  try {
    const planFile = join(s.dir, "plan.json");
    writeFileSync(planFile, JSON.stringify(plan()));
    const out = join(s.dir, "replayed.json");
    const r = s.command(
      routesFor(s),
      [],
      {},
      {
        argv: [
          "make",
          "-s",
          "verification-replay",
          "RUN=900",
          "ATTEMPT=1",
          `PLAN=${planFile}`,
          `OUT=${out}`,
        ],
      },
    );
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(JSON.parse(readFileSync(out, "utf8")).replayed, true);
    const doc = readFileSync(join(root, "docs/contributing.md"), "utf8");
    assert.match(doc, /make verification-replay RUN=<id> PLAN=plan\.json/);
  } finally {
    s.cleanup();
  }
});

test("Go skips stay skips, with their reasons", () => {
  const record = goRecord("race", {
    "tangentgarden/engine": {
      tests: { TestA: 1, TestS: 0 },
      ok: true,
      skipped: { TestS: "nativeOnly: skipped under race" },
    },
  });
  assert.deepEqual(
    goResults(record, { attempt: 1 }).map((r) =>
      `${r.test} ${r.status} ${r.reason ?? ""}`.trim(),
    ),
    ["TestA passed", "TestS skipped nativeOnly: skipped under race"],
  );
});

// A target scripts/go-race-exempt.json records runs in the native pass
// alone (#888). The race record names it, so a package whose targets are
// all exempt is accounted for in the race pass by design, without
// counting as a passed or skipped test.
test("Go exemptions from race are explicit evidence, apart from passes and skips", () => {
  const record = goRecord("race", {
    "tangentgarden/engine": { tests: {}, ok: true, exempt: ["TestA"] },
    "tangentgarden/physical": {
      tests: { TestX: 2 },
      ok: true,
      exempt: ["TestY"],
    },
  });
  assert.deepEqual(
    goResults(record, { attempt: 1 }).map(
      (r) => `${r.unit} ${r.test} ${r.status}`,
    ),
    [
      "go:engine TestA exempt",
      "go:physical TestX passed",
      "go:physical TestY exempt",
    ],
  );
  const o = observe({
    plan: plan(),
    run,
    jobs,
    results: {
      ...results(),
      go: [
        ...goResults(goNative, { attempt: 1 }),
        ...goResults(record, { attempt: 1 }),
      ],
    },
  });
  assert.equal(
    o.unobserved.filter((u) => u.env === "go-race").length,
    0,
    JSON.stringify(o.unobserved),
  );
  const all = { ...o.counts.selected };
  for (const [k, v] of Object.entries(o.counts.omitted)) all[k] += v;
  assert.equal(all.exempt, undefined);
  assert.ok(Object.values(all).every(Number.isFinite), JSON.stringify(all));
  // A missing race record is still a gap, exemptions or not.
  const missing = observe({
    plan: plan(),
    run,
    jobs,
    results: { ...results(), go: goResults(goNative, { attempt: 1 }) },
  });
  assert.ok(missing.unobserved.some((u) => u.env === "go-race"));
});

// A change to which targets the race pass leaves out is no longer planned
// as everything (#919), so exhaustive CI can catch what its plan missed: a
// failure of a package it names is one the plan would have run, and a
// failure anywhere else is a miss.
test("a failure outside the packages a record change names is a selection miss", () => {
  const source = treeSource("HEAD", root);
  const recordPath = policy.raceRecord.path;
  const returned = "TestReturned";
  const holding = (...names) => ({
    ...source,
    read: (p) =>
      p === recordPath
        ? JSON.stringify({ exempt: { "tangentgarden/physical": names } })
        : source.read(p),
  });
  const { selected, excluded, raceRecord } = planChanges({
    changes: [{ status: "M", path: recordPath }],
    source: holding("TestKept"),
    base: () => holding("TestKept", returned),
    policy,
  });
  assert.deepEqual(raceRecord.removed, {
    "tangentgarden/physical": [returned],
  });
  const o = observe({
    plan: plan({ class: "tests", selected, excluded }),
    run,
    jobs,
    results: {
      ...results(),
      go: [
        ...goResults(goNative, { attempt: 1 }),
        ...goResults(
          goRecord("race", {
            "tangentgarden/physical": {
              tests: { TestX: 1, [returned]: 9 },
              ok: false,
              failed: [returned],
            },
            "tangentgarden/engine": {
              tests: { TestA: 1 },
              ok: false,
              failed: ["TestA"],
            },
          }),
          { attempt: 1 },
        ),
      ],
    },
  });
  const race = (list) =>
    list.filter((f) => f.env === "go-race").map((f) => `${f.unit} ${f.test}`);
  assert.deepEqual(race(o.failures).sort(), [
    "go:engine TestA",
    `go:physical ${returned}`,
  ]);
  assert.deepEqual(race(o.misses), ["go:engine TestA"]);
});

// An exemption is evidence only from a record that finished, and a
// finished record still owes every test it planned (#888 review).
test("an exemption never masks unfinished or missing race work", () => {
  const native = goResults(
    goRecord("native", {
      "tangentgarden/engine": { tests: { TestA: 1, TestB: 1 }, ok: true },
    }),
    { attempt: 1 },
  );
  const observeRace = (record) =>
    observe({
      plan: plan(),
      run,
      jobs,
      results: {
        ...results(),
        go: [...native, ...goResults(record, { attempt: 1 })],
      },
    });
  // Cut off before engine ran: TestB never ran under race.
  const cut = observeRace({
    ...goRecord("race", {
      "tangentgarden/engine": { tests: {}, exempt: ["TestA"] },
    }),
    complete: false,
  });
  assert.ok(
    cut.unobserved.some((u) => u.unit === "go:engine" && u.env === "go-race"),
    JSON.stringify(cut.unobserved),
  );
  // Finished, but TestB, planned, has no result.
  const short = goResults(
    goRecord("race", {
      "tangentgarden/engine": {
        tests: {},
        ok: true,
        planned: ["TestB"],
        exempt: ["TestA"],
      },
    }),
    { attempt: 1 },
  );
  assert.deepEqual(
    short.map((r) => `${r.test} ${r.status}`),
    ["TestA exempt", "TestB failed"],
  );
});

// One finished shard must not speak for another that stopped (#888
// review, round 2): its exemption covers the package's unit, but TestB was
// due in the shard cut short.
test("a shard record cut short is a gap, whatever the other shards hold", () => {
  const engine = "tangentgarden/engine";
  const shard = (k, complete, packages) => ({
    shard: `${k}/2`,
    mode: "race",
    complete,
    packages,
  });
  const native = goResults(
    goRecord("native", {
      [engine]: { tests: { TestA: 1, TestB: 1 }, ok: true },
    }),
    { attempt: 1 },
  );
  const first = { tests: {}, planned: [], exempt: ["TestA"], ok: true };
  const gapsOf = (second) =>
    observe({
      plan: plan(),
      run,
      jobs,
      results: {
        ...results(),
        go: [
          ...native,
          ...goResults(shard(1, true, { [engine]: first }), { attempt: 1 }),
          ...goResults(second, { attempt: 1 }),
        ],
      },
    });
  for (const [label, packages] of Object.entries({
    "stopped while starting the package": {
      [engine]: { tests: {}, planned: ["TestB"] },
    },
    "stopped before reaching it": {},
    "stopped after another package": {
      "tangentgarden/physical": { tests: { TestX: 1 }, ok: true },
    },
  })) {
    const cut = gapsOf(shard(2, false, packages));
    assert.equal(cut.verdict, "partial", label);
    assert.match(
      cut.gaps.join(" "),
      /go-race shard 2\/2 stopped before it finished/,
      label,
    );
  }
  // What a stopped shard did finish still counts.
  const kept = gapsOf(
    shard(2, false, {
      [engine]: { tests: { TestB: 1 }, planned: ["TestB"], ok: true },
    }),
  );
  assert.ok(!kept.unobserved.some((u) => u.unit === "go:engine"));
  const whole = gapsOf(
    shard(2, true, {
      [engine]: { tests: { TestB: 1 }, planned: ["TestB"], ok: true },
    }),
  );
  assert.ok(!whole.gaps.some((g) => /stopped/.test(g)), whole.gaps.join("; "));
});

test("coverage is checked per environment: an empty archive or a missing pass is a gap", () => {
  const empty = observe({
    plan: plan(),
    run,
    jobs,
    results: {
      ...results(),
      artifacts: [
        ...results().artifacts.filter(
          (a) => a.name !== "chromium-test-timings-2",
        ),
        { name: "chromium-test-timings-2", status: "empty" },
      ],
    },
  });
  assert.equal(empty.verdict, "partial");
  assert.match(empty.gaps.join(" "), /chromium-test-timings-2 empty/);
  // A native record for a selected package and no race record.
  const nativeOnly = observe({
    plan: plan(),
    run,
    jobs,
    results: { ...results(), go: goResults(goNative, { attempt: 1 }) },
  });
  const race = nativeOnly.unobserved.find(
    (u) => u.unit === "go:engine" && u.env === "go-race",
  );
  assert.ok(race, JSON.stringify(nativeOnly.unobserved));
  assert.equal(race.selected, true);
  assert.equal(nativeOnly.verdict, "partial");
});

test("evidence of the wrong run, tree or time is kept apart from live totals", () => {
  const other = observe({
    plan: plan({ run: { id: 1, attempt: 1 } }),
    run,
    jobs,
    results: results(),
  });
  assert.equal(other.live, false);
  assert.match(other.gaps.join(" "), /made for run 1/);
  const wrongTree = observe({
    plan: plan(),
    run: { ...run, testedTree: "x".repeat(40) },
    jobs,
    results: results(),
  });
  assert.equal(wrongTree.live, false);
  const good = observe({ plan: plan(), run, jobs, results: results() });
  assert.equal(good.live, true);
  const summary = summarize(
    [
      { status: "observed", observation: good },
      {
        status: "observed",
        observation: { ...wrongTree, run: { ...wrongTree.run, id: 901 } },
      },
    ],
    { collectedAt: at(1) },
  );
  assert.equal(summary.totals.misses, 2);
  assert.equal(summary.totals.notLiveMisses, 2);
  assert.equal(summary.totals.notLive, 1);
});

test("a check job's infrastructure failure is no missed test", () => {
  const broken = {
    ...job("check", "failure"),
    steps: [
      {
        name: "Set up job",
        status: "completed",
        conclusion: "success",
        started_at: at(10),
        completed_at: at(11),
      },
      {
        name: "Run actions/checkout@abc",
        status: "completed",
        conclusion: "failure",
        started_at: at(11),
        completed_at: at(20),
      },
    ],
  };
  const o = observe({
    plan: plan({
      selected: plan().selected.filter((x) => !x.unit.startsWith("check:")),
    }),
    run,
    jobs: jobs.map((j) => (j.name === "check" ? broken : j)),
    results: results(),
  });
  assert.equal(o.check.attribution, "infrastructure");
  assert.ok(!o.misses.some((x) => x.unit === "check"));
});

test("totals are exact before detail is clipped", () => {
  const many = {
    suites: [
      {
        file: "b.spec.ts",
        title: "b.spec.ts",
        specs: Array.from({ length: 501 }, (_, i) =>
          spec(`fails ${i}`, "unexpected", [result("failed")]),
        ),
      },
    ],
  };
  const o = observe({
    plan: plan(),
    run,
    jobs,
    results: {
      ...results(),
      go: [],
      chromium: chromiumResults(many, { env: "chromium", attempt: 1 }),
    },
  });
  assert.equal(o.counts.omitted.failed, 501);
  assert.equal(o.missCount, 501);
  assert.equal(o.misses.length, 500);
  assert.equal(o.truncated, true);
  const [record] = summarize([{ status: "observed", observation: o }], {
    collectedAt: at(1),
  }).records;
  assert.equal(record.missCount, 501);
});

test("a widened plan joins a run only on its own tree, and live runs say widening is unknown", () => {
  const live = observe({ plan: plan(), run, jobs, results: results() });
  assert.equal(live.widening, "unknown");
  const widened = plan({
    additions: [
      {
        unit: "chromium:tests/b.spec.ts",
        reason: "r",
        role: "reviewer",
        at: at(2),
      },
    ],
  });
  const joined = observe({
    plan: widened,
    run,
    jobs,
    results: results(),
    replayed: true,
  });
  assert.equal(joined.widening, "joined");
  assert.deepEqual(joined.additions, [
    { unit: "chromium:tests/b.spec.ts", role: "reviewer", at: at(2) },
  ]);
  const elsewhere = observe({
    plan: widened,
    run: { ...run, testedTree: "x".repeat(40) },
    jobs,
    results: results(),
    replayed: true,
  });
  assert.equal(elsewhere.widening, "unmatched");
});

test("collection skips runs already recorded, writes only changes, and names runs before the planner", () => {
  const r = remote();
  const s = setup();
  try {
    const a = r.clone("a");
    const o = observe({ plan: plan(), run, jobs, results: results() });
    publishSummary({
      cwd: a,
      branch: "verification-evidence",
      summary: summarize([{ status: "observed", observation: o }], {
        collectedAt: at(1),
      }),
    });
    const tip = () =>
      r
        .git(a, "ls-remote", "origin", "refs/heads/verification-evidence")
        .split("\t")[0];
    const before = tip();
    const runs = [
      {
        id: 900,
        run_number: 10,
        run_attempt: 1,
        event: "pull_request",
        status: "completed",
        conclusion: "failure",
        head_sha: "h".repeat(40),
        created_at: at(0),
        pull_requests: [{ number: 42 }],
      },
      {
        id: 880,
        run_number: 8,
        run_attempt: 1,
        event: "pull_request",
        status: "completed",
        conclusion: "success",
        head_sha: "f".repeat(40),
        created_at: at(-300),
        pull_requests: [{ number: 40 }],
      },
    ];
    const routes = [
      ["workflows/ci.yml/runs", { json: { workflow_runs: runs } }],
      ["actions/runs/880/artifacts", { json: { artifacts: [] } }],
      // Its changes job ran no plan step: proof it predates the planner.
      [
        "actions/runs/880/attempts/1/jobs",
        {
          json: {
            jobs: [
              {
                name: "changes",
                steps: [{ name: "Run node scripts/webkit-relevance.mjs" }],
              },
            ],
          },
        },
      ],
    ];
    const res = s.command(
      routes,
      ["collect", "--runs", "1-20", "--publish", "verification-evidence"],
      {},
      {
        cwd: a,
        argv: [
          process.execPath,
          join(root, "scripts/verify-observe.mjs"),
          "collect",
          "--runs",
          "1-20",
          "--publish",
          "verification-evidence",
        ],
      },
    );
    assert.equal(res.status, 0, res.stderr);
    // 900 is on the branch already: no request for its artifacts.
    assert.ok(
      !s.requests().some((p) => p.includes("runs/900/")),
      s.requests().join("\n"),
    );
    const stored = readEvidence({ cwd: a, branch: "verification-evidence" });
    assert.deepEqual(
      stored.records.map((x) => `${x.run.id} ${x.status}`),
      ["880 before planner", "900 observed"],
    );
    assert.notEqual(tip(), before);
    // Nothing new: no new commit.
    const again = tip();
    const res2 = s.command(
      routes,
      [],
      {},
      {
        cwd: a,
        argv: [
          process.execPath,
          join(root, "scripts/verify-observe.mjs"),
          "collect",
          "--runs",
          "1-20",
          "--publish",
          "verification-evidence",
        ],
      },
    );
    assert.equal(res2.status, 0, res2.stderr);
    assert.equal(tip(), again);
    assert.match(res2.stdout, /requests/);
  } finally {
    r.cleanup();
    s.cleanup();
  }
});

test("observation-only steps cannot fail a required job, and a Verify run triggers one run's collection", () => {
  const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
  const changes = jobBlocks.get("changes");
  const steps = changes.split(/^      - /m).slice(1);
  const observationSteps = steps.filter((st) =>
    /setup-node|verify-plan|name: verification-plan/.test(st),
  );
  assert.equal(observationSteps.length, 3);
  for (const st of observationSteps) {
    assert.match(st, /continue-on-error: true/, st);
    assert.match(st, /timeout-minutes: \d+/, st);
  }
  assert.match(changes, /name: verification-plan\n[\s\S]*?overwrite: true/);
  const webkitUpload = jobBlocks
    .get("webkit")
    .split(/^      - /m)
    .find((st) => /name: webkit-test-report/.test(st));
  assert.match(webkitUpload, /continue-on-error: true/);
  assert.match(webkitUpload, /timeout-minutes: \d+/);
  const rec = readFileSync(
    join(root, ".github/workflows/observations.yml"),
    "utf8",
  );
  assert.match(rec, /--run-id "\$RUN_ID"/);
  assert.match(rec, /github\.event\.workflow_run\.event == 'pull_request'/);
  assert.ok(ci);
});

test("a replay is recorded beside the live observation of the same attempt, never over it", () => {
  const live = observe({ plan: plan(), run, jobs, results: results() });
  const widened = plan({
    additions: [
      { unit: "go:physical", reason: "r", role: "reviewer", at: at(2) },
    ],
  });
  const replay = observe({
    plan: widened,
    run,
    jobs,
    results: results(),
    replayed: true,
  });
  const merged = mergeSummaries(
    summarize([{ status: "observed", observation: live }], {
      collectedAt: at(1),
    }),
    summarize([{ status: "observed", observation: replay }], {
      collectedAt: at(2),
    }),
  );
  assert.deepEqual(
    merged.records.map(
      (r) => `${r.run.id} ${r.replayed ? "replay" : "live"} ${r.widening}`,
    ),
    ["900 live unknown", "900 replay joined"],
  );
  assert.equal(merged.totals.live, 1);
});

// ---------------------------------------------------------------------------
// From the second exploration review.

test("a report belongs to the job running when it arrived, and an unclear one to no attempt", () => {
  const t = (m, s = 0) =>
    `2026-12-17T10:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}Z`;
  const shardJob = (start, end) => ({
    name: "chromium (1/1)",
    started_at: start,
    completed_at: end,
  });
  // The first attempt failed at 10:18; its retry ran 10:19 to 10:20.
  const byAttempt = new Map([
    [1, [shardJob(t(10), t(18))]],
    [2, [shardJob(t(19), t(20))]],
  ]);
  sourceAttempts(byAttempt);
  const at_ = (time) =>
    artifactAttempt(
      { name: "chromium-test-timings-1", created_at: time },
      byAttempt,
    );
  assert.equal(at_(t(19, 30)), 2, "during the retry");
  assert.equal(at_(t(18, 30)), 1, "just after the first, before the retry");
  assert.equal(at_(t(21, 0)), 2, "just after the retry");
  assert.equal(at_(t(25, 0)), null, "long after both");
  // Two attempts' jobs both just ended: no single owner.
  const close = new Map([
    [1, [shardJob(t(10), t(18, 0))]],
    [2, [{ ...shardJob(t(18, 10), t(18, 20)), name: "chromium (1/1)" }]],
  ]);
  sourceAttempts(close);
  assert.equal(
    artifactAttempt(
      { name: "chromium-test-timings-1", created_at: t(18, 40) },
      close,
    ),
    2,
    "the first had a later attempt start after it ended",
  );
  // A carried-over job is the attempt that ran it.
  const carried = new Map([
    [1, [shardJob(t(10), t(18))]],
    [2, [shardJob(t(10), t(18))]],
  ]);
  sourceAttempts(carried);
  assert.equal(carried.get(2)[0].sourceAttempt, 1);
  assert.equal(
    artifactAttempt(
      { name: "chromium-test-timings-1", created_at: t(17) },
      carried,
    ),
    1,
  );
});

test("before planner is proven from the run's own jobs; otherwise a missing plan is a gap", () => {
  const s = setup();
  try {
    const meta = (id, number) => ({
      id,
      run_number: number,
      run_attempt: 1,
      event: "pull_request",
      status: "completed",
      conclusion: "success",
      head_sha: "c".repeat(40),
      created_at: at(0),
      pull_requests: [{ number: 50 }],
    });
    const changesJob = (planned) => ({
      name: "changes",
      conclusion: "success",
      steps: [
        { name: "Run node scripts/webkit-relevance.mjs" },
        ...(planned
          ? [
              {
                name: "Run node scripts/verify-plan.mjs --ci --json verification-plan.json",
              },
            ]
          : []),
      ],
    });
    const routes = [
      [
        "workflows/ci.yml/runs",
        { json: { workflow_runs: [meta(950, 20), meta(940, 19)] } },
      ],
      ["actions/runs/9[45]0/artifacts", { json: { artifacts: [] } }],
      [
        "actions/runs/950/attempts/1/jobs",
        { json: { jobs: [changesJob(true)] } },
      ],
      [
        "actions/runs/940/attempts/1/jobs",
        { json: { jobs: [changesJob(false)] } },
      ],
    ];
    const file = join(s.dir, "summary.json");
    const r = s.command(routes, [
      "collect",
      "--runs",
      "19-20",
      "--summary",
      file,
    ]);
    assert.equal(r.status, 0, r.stderr);
    const records = JSON.parse(readFileSync(file, "utf8")).records;
    assert.deepEqual(
      records.map((x) => `${x.run.id} ${x.status}`),
      ["940 before planner", "950 missing"],
    );
    // A run whose artifacts cannot be listed loses none of its attempts.
    const twice = { ...meta(960, 21), run_attempt: 2 };
    const r2 = s.command(
      [
        ["workflows/ci.yml/runs", { json: { workflow_runs: [twice] } }],
        ["actions/runs/960/artifacts", { fail: "HTTP 502" }],
      ],
      ["collect", "--runs", "21-21", "--summary", file],
    );
    assert.equal(r2.status, 0, r2.stderr);
    assert.deepEqual(
      JSON.parse(readFileSync(file, "utf8")).records.map(
        (x) => `${x.run.attempt} ${x.status}`,
      ),
      ["1 missing", "2 missing"],
    );
  } finally {
    s.cleanup();
  }
});

test("a check failure is attributed for the prediction and the widened plan apart", () => {
  const failingCheck = {
    ...job("check", "failure"),
    runner_name: "GitHub Actions 1",
    steps: [
      {
        name: "Run make check SKIP_RACE=1 SKIP_COVER=1",
        status: "completed",
        conclusion: "failure",
        started_at: at(20),
        completed_at: at(500),
      },
    ],
  };
  const noChecks = plan().selected.filter((x) => !x.unit.startsWith("check:"));
  const withAdditions = (units) =>
    observe({
      plan: plan({
        selected: noChecks,
        additions: units.map((unit) => ({
          unit,
          reason: "r",
          role: "reviewer",
          at: at(2),
        })),
      }),
      run,
      jobs: jobs.map((j) => (j.name === "check" ? failingCheck : j)),
      results: { ...results(), go: [] },
      replayed: true,
    });
  const isCheck = (list) => list.filter((x) => x.unit === "check").length;
  const none = withAdditions([]);
  assert.equal(none.check.attribution, "omitted");
  assert.equal(none.check.predictionAttribution, "omitted");
  assert.equal(isCheck(none.misses), 1);
  assert.equal(isCheck(none.predictionMisses), 1);
  const full = withAdditions(["full"]);
  assert.equal(full.check.attribution, "selected");
  assert.equal(full.check.predictionAttribution, "omitted");
  assert.equal(isCheck(full.misses), 0);
  assert.equal(isCheck(full.predictionMisses), 1);
  const part = withAdditions(["check:build"]);
  assert.equal(part.check.attribution, "partly selected");
  assert.equal(part.check.predictionAttribution, "omitted");
  assert.equal(isCheck(part.predictionMisses), 1);
  const [record] = summarize([{ status: "observed", observation: full }], {
    collectedAt: at(1),
  }).records;
  assert.equal(record.check.predictionAttribution, "omitted");
  assert.equal(record.predictionMissCount, full.predictionMissCount);
});

test("the run summary prints exact counts and says how much detail it lists", () => {
  const many = {
    suites: [
      {
        file: "b.spec.ts",
        title: "b.spec.ts",
        specs: Array.from({ length: 501 }, (_, i) =>
          spec(`fails ${i}`, "unexpected", [result("failed")]),
        ),
      },
    ],
  };
  const o = observe({
    plan: plan(),
    run,
    jobs,
    results: {
      ...results(),
      go: [],
      chromium: chromiumResults(many, { env: "chromium", attempt: 1 }),
    },
  });
  assert.match(
    observationMarkdown(o),
    /Selection misses: 501 \(the first 20 listed\)/,
  );
  const doc = readFileSync(join(root, "docs/contributing.md"), "utf8");
  assert.match(doc, /flaky and skipped tests at 200/);
});

test("the changes job has time for its optional steps after its required ones", () => {
  const changes = jobBlocks.get("changes");
  const limit = Number(/^    timeout-minutes: (\d+)$/m.exec(changes)[1]);
  const optional = changes
    .split(/^      - /m)
    .slice(1)
    .filter((st) => /continue-on-error: true/.test(st))
    .map((st) => Number(/timeout-minutes: (\d+)/.exec(st)[1]));
  // The checkout and WebKit decision had 5 minutes on their own.
  assert.ok(
    5 + optional.reduce((a, b) => a + b, 0) <= limit,
    `${optional} in ${limit}`,
  );
});
