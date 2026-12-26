import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  baseline,
  chromiumTimings,
  goTimings,
  inventory,
  jobKind,
  localStages,
  overlap,
  prTimeline,
  readSummary,
  scheduleHealth,
  selectArtifacts,
  stageOverlap,
  stepPhase,
  summarizeRun,
  testedTree,
  writeSummary,
} from "./verification-cost.mjs";

// Small offline fixtures in the shapes GitHub's REST API and the timing
// artifacts give (#878). Times are seconds after t0.
const t0 = Date.parse("2026-12-16T23:00:00Z");
const at = (s) => new Date(t0 + s * 1000).toISOString();
const step = (name, from, to, conclusion = "success") => ({
  name,
  status: "completed",
  conclusion,
  started_at: at(from),
  completed_at: at(to),
});
let ids = 1;
const job = (
  name,
  {
    created = 0,
    started = created + 5,
    completed,
    conclusion = "success",
    steps,
    runner = "GitHub Actions 1",
    attempt = 1,
  },
) => ({
  id: ids++,
  name,
  run_attempt: attempt,
  status: "completed",
  conclusion,
  created_at: at(created),
  started_at: at(started),
  completed_at: at(completed),
  runner_name: runner,
  steps: steps ?? [step("Set up job", started, started + 1)],
});
// A Chromium shard: setup, install, the test step, uploads and teardown.
const chromium = (k, start, tests, { conclusion = "success", ...rest } = {}) =>
  job(`chromium (${k}/12)`, {
    created: start - 5,
    started: start,
    completed: start + 120 + tests + 3,
    conclusion,
    ...rest,
    steps: [
      step("Set up job", start, start + 1),
      step("Run actions/checkout@abc", start + 1, start + 3),
      step("Run make install", start + 3, start + 10),
      step("Run make build", start + 10, start + 60),
      step("Install Chromium", start + 60, start + 100),
      step("Install ffmpeg", start + 100, start + 120),
      step(
        "Run npx playwright test --reporter=dot,json",
        start + 120,
        start + 120 + tests,
        conclusion,
      ),
      step(
        "Run actions/upload-artifact@cf4",
        start + 120 + tests,
        start + 120 + tests + 2,
      ),
      step("Complete job", start + 120 + tests + 2, start + 120 + tests + 3),
    ],
  });
const run = (id, number, extra = {}) => ({
  id,
  run_number: number,
  run_attempt: 1,
  event: "pull_request",
  head_branch: "topic",
  head_sha: `sha${id}`,
  status: "completed",
  conclusion: "success",
  created_at: at(0),
  pull_requests: [],
  ...extra,
});
const verifyJob = (end, conclusion = "success") =>
  job("verify", {
    created: end,
    started: end + 2,
    completed: end + 5,
    conclusion,
  });

test("jobs and steps are classified by name, unknown names as other", () => {
  assert.deepEqual(jobKind("chromium (3/12)"), {
    kind: "chromium",
    shard: 3,
    shards: 12,
  });
  assert.deepEqual(jobKind("go (2/6)"), { kind: "go", shard: 2, shards: 6 });
  assert.deepEqual(jobKind("webkit"), { kind: "webkit" });
  assert.deepEqual(jobKind("lint"), { kind: "other" });
  assert.equal(stepPhase("chromium", "Run npx playwright test --x"), "tests");
  assert.equal(
    stepPhase("go", "Run make test-go-native NATIVE_SHARD=1/6"),
    "native",
  );
  // The native step's name in archived runs before #887.
  assert.equal(
    stepPhase("go", "Run make test-go-cover COVER_SHARD=1/6"),
    "native",
  );
  assert.equal(stepPhase("go", "Run make test-go-race RACE_SHARD=1/6"), "race");
  assert.equal(stepPhase("webkit", "Run make test-webkit"), "tests");
  assert.equal(stepPhase("check", "Run make check SKIP_RACE=1"), "tests");
  assert.equal(stepPhase("chromium", "Install Chromium"), "install");
  assert.equal(stepPhase("webkit", "Run brew install ffmpeg"), "install");
  assert.equal(stepPhase("chromium", "Run make build"), "build");
  assert.equal(stepPhase("chromium", "Run actions/checkout@abc"), "setup");
  assert.equal(
    stepPhase("chromium", "Run actions/upload-artifact@x"),
    "upload",
  );
  assert.equal(
    stepPhase("chromium", "Post Run actions/checkout@x"),
    "teardown",
  );
  assert.equal(stepPhase("chromium", "Run something new"), "other");
});

test("a run separates elapsed time from aggregate job time, and acquisition from setup and tests", () => {
  const summary = summarizeRun({
    run: run(1, 100),
    attempts: [
      {
        attempt: 1,
        jobs: [chromium(1, 10, 600), chromium(2, 40, 300), verifyJob(763)],
      },
    ],
  });
  const [a] = summary.attempts;
  // Created at 5, the last job ends at 768.
  assert.equal(a.elapsed, 763);
  // Two shards ran side by side: 723 + 423 + verify's 3.
  assert.equal(a.runnerSeconds, 723 + 423 + 3);
  assert.equal(a.queueSeconds, 5 + 5 + 2);
  const shard = a.jobs.find((j) => j.name === "chromium (1/12)");
  assert.equal(shard.queue, 5);
  assert.deepEqual(shard.phases, {
    setup: 3,
    install: 67,
    build: 50,
    tests: 600,
    upload: 2,
    teardown: 1,
    other: 0,
  });
  assert.equal(a.lastJob, "chromium (1/12)");
  assert.equal(a.conclusion, "success");
});

// The `observe` job compares the run with its verification plan after the
// tests (#879). It is evidence collection, not verification: it ends after
// everything else and can fail without failing the run, so it stays out of
// the elapsed time, runner time, failures and verdict, and its own runner
// seconds are reported apart.
test("the observe job's time and failures stay apart from verification", () => {
  const observeJob = (conclusion) =>
    job("observe", { created: 770, started: 775, completed: 830, conclusion });
  for (const conclusion of ["success", "failure"]) {
    const summary = summarizeRun({
      run: run(1, 100),
      attempts: [
        {
          attempt: 1,
          jobs: [
            chromium(1, 10, 600),
            chromium(2, 40, 300),
            verifyJob(763),
            observeJob(conclusion),
          ],
        },
      ],
    });
    const [a] = summary.attempts;
    assert.equal(jobKind("observe").kind, "observe");
    assert.equal(a.elapsed, 763, conclusion);
    assert.equal(a.runnerSeconds, 723 + 423 + 3, conclusion);
    assert.equal(a.observeSeconds, 55, conclusion);
    assert.deepEqual(a.failures, [], conclusion);
    assert.equal(a.lastJob, "chromium (1/12)");
    assert.equal(a.conclusion, "success");
  }
});

// A rerun of failed jobs lists every job again under the new attempt;
// those it carried over keep the earlier attempt's times, so they end
// before the new attempt created them. They count once, in the attempt
// that ran them.
test("a rerun attempt counts only the jobs it ran again", () => {
  const first = [
    chromium(1, 10, 600),
    chromium(2, 10, 900, { conclusion: "failure" }),
    verifyJob(1033, "failure"),
  ];
  const carried = (j) => ({ ...j, run_attempt: 2, created_at: at(3000) });
  const second = [
    carried(first[0]),
    chromium(2, 3010, 800, { attempt: 2 }),
    verifyJob(3933),
  ];
  const summary = summarizeRun({
    run: run(2, 101, { run_attempt: 2 }),
    attempts: [
      { attempt: 1, jobs: first },
      { attempt: 2, jobs: second },
    ],
  });
  const [one, two] = summary.attempts;
  assert.equal(one.conclusion, "failure");
  assert.deepEqual(
    two.jobs.map((j) => j.name),
    ["chromium (2/12)", "verify"],
  );
  assert.equal(two.carried, 1);
  assert.equal(two.runnerSeconds, 923 + 3);
  // The rerun's own span, from its first job's creation.
  assert.equal(two.elapsed, 3938 - 3005);
  // The test failure is actionable, and the time to it counts from the run.
  assert.deepEqual(one.failures, [
    {
      job: "chromium (2/12)",
      class: "tests",
      step: "Run npx playwright test --reporter=dot,json",
      at: 1033,
      actionable: true,
    },
  ]);
  assert.equal(summary.firstActionableFailure, 1033);
});

test("failures are attributed to tests, install, service, runner or timeout, and otherwise unknown", () => {
  const install = chromium(1, 10, 100);
  install.conclusion = "failure";
  install.steps[4].conclusion = "failure";
  const upload = chromium(2, 10, 100);
  upload.conclusion = "failure";
  upload.steps[7].conclusion = "failure";
  const lost = job("chromium (3/12)", {
    completed: 400,
    conclusion: "failure",
    runner: "",
    steps: [],
  });
  // The job's 28-minute limit, reached.
  const timedOut = chromium(4, 10, 28 * 60 - 120, { conclusion: "cancelled" });
  // macOS runners sometimes never come: GitHub cancels the job after 15
  // minutes with no runner and no steps. That wait is queue, not runner
  // time, and the cause is the runner, not a cancellation.
  const unacquired = job("webkit", {
    created: 10,
    started: 10,
    completed: 910,
    conclusion: "cancelled",
    runner: "",
    steps: [],
  });
  const unexplained = job("go (1/6)", {
    completed: 100,
    conclusion: "failure",
    steps: [step("Set up job", 5, 6)],
  });
  const summary = summarizeRun({
    run: run(3, 102, { conclusion: "failure" }),
    attempts: [
      {
        attempt: 1,
        jobs: [install, upload, lost, timedOut, unacquired, unexplained],
      },
    ],
    limits: { chromium: 28 },
  });
  const classes = Object.fromEntries(
    summary.attempts[0].failures.map((f) => [f.job, [f.class, f.actionable]]),
  );
  assert.deepEqual(classes, {
    "chromium (1/12)": ["install", false],
    "chromium (2/12)": ["service", false],
    "chromium (3/12)": ["runner", false],
    "chromium (4/12)": ["timeout", true],
    webkit: ["runner", false],
    "go (1/6)": ["unknown", false],
  });
  const webkit = summary.attempts[0].jobs.find((j) => j.name === "webkit");
  assert.equal(webkit.queue, 900);
  assert.equal(webkit.seconds, 0);
  // In a run a newer head canceled, the same job is only canceled.
  const superseded = summarizeRun({
    run: run(4, 103, { conclusion: "cancelled" }),
    attempts: [{ attempt: 1, jobs: [unacquired] }],
  });
  assert.equal(superseded.attempts[0].failures[0].class, "cancelled");
  // A job with no steps has no known phases: unknown, never zero.
  const job3 = summary.attempts[0].jobs.find(
    (j) => j.name === "chromium (3/12)",
  );
  assert.equal(job3.phases, null);
});

test("runs overlap when another run's jobs wait or execute during their span", () => {
  const a = summarizeRun({
    run: run(10, 200),
    attempts: [{ attempt: 1, jobs: [chromium(1, 10, 600)] }],
  });
  const b = summarizeRun({
    run: run(11, 201, { created_at: at(500) }),
    attempts: [
      { attempt: 1, jobs: [chromium(1, 510, 300), chromium(2, 520, 300)] },
    ],
  });
  const c = summarizeRun({
    run: run(12, 202, { created_at: at(5000) }),
    attempts: [{ attempt: 1, jobs: [chromium(1, 5010, 300)] }],
  });
  const result = overlap([a, b, c]);
  assert.deepEqual(result.get(10), {
    overlapping: true,
    runs: [11],
    peakOtherJobs: 2,
  });
  assert.deepEqual(result.get(11), {
    overlapping: true,
    runs: [10],
    peakOtherJobs: 1,
  });
  assert.deepEqual(result.get(12), {
    overlapping: false,
    runs: [],
    peakOtherJobs: 0,
  });
  // A job that only waits for a runner during c's span still overlaps it:
  // it was ready, and the runners were taken.
  const waiting = summarizeRun({
    run: run(13, 203, { created_at: at(5100) }),
    attempts: [
      {
        attempt: 1,
        jobs: [job("check", { created: 5100, started: 5500, completed: 5600 })],
      },
    ],
  });
  assert.deepEqual(overlap([c, waiting]).get(12), {
    overlapping: true,
    runs: [13],
    peakOtherJobs: 1,
  });
});

// A shard rerun uploads its timings again under the same name. Use the
// newest unexpired one, as `gh run download` does, and say which attempt
// it came from; an expired one is unknown, never empty.
test("each timing artifact is the newest of its name, matched to its attempt", () => {
  const first = chromium(2, 10, 900, { conclusion: "failure" });
  const rerun = chromium(2, 3010, 800, { attempt: 2 });
  const artifacts = [
    {
      id: 1,
      name: "chromium-test-timings-2",
      created_at: at(1032),
      expired: false,
    },
    {
      id: 2,
      name: "chromium-test-timings-2",
      created_at: at(3932),
      expired: false,
    },
    {
      id: 3,
      name: "chromium-test-timings-1",
      created_at: at(732),
      expired: true,
    },
    { id: 4, name: "dist-abc", created_at: at(300), expired: false },
  ];
  assert.deepEqual(
    selectArtifacts(artifacts, [first, rerun], /^chromium-test-timings-/),
    [
      { name: "chromium-test-timings-1", id: 3, attempt: null, expired: true },
      { name: "chromium-test-timings-2", id: 2, attempt: 2, expired: false },
    ],
  );
});

const result = (duration, status = "passed", retry = 0) => ({
  duration: duration * 1000,
  status,
  retry,
  startTime: at(0),
});
const report = (suites, startTime = at(100)) => ({
  stats: { startTime, duration: 1000 },
  suites,
});
const suite = (file, tests) => ({
  file,
  specs: tests.map(([title, results, status = "expected"]) => ({
    title,
    file,
    tests: [{ status, results }],
  })),
});

test("Chromium timings separate first attempts from retries, by file and test", () => {
  const timings = chromiumTimings(
    report([
      suite("a.spec.ts", [
        ["steady", [result(30)]],
        ["flaky", [result(20, "failed"), result(25, "passed", 1)], "flaky"],
      ]),
      suite("b.spec.ts", [
        ["broken", [result(5, "failed"), result(6, "failed", 1)], "unexpected"],
      ]),
    ]),
  );
  assert.deepEqual(timings.files["a.spec.ts"], {
    seconds: 75,
    firstTry: 50,
    retries: 25,
    tests: 2,
    failed: 0,
    flaky: 1,
  });
  assert.deepEqual(timings.files["b.spec.ts"], {
    seconds: 11,
    firstTry: 5,
    retries: 6,
    tests: 1,
    failed: 1,
    flaky: 0,
  });
  assert.deepEqual(
    timings.tests.map((t) => [t.file, t.title, t.seconds]),
    [
      ["a.spec.ts", "flaky", 45],
      ["a.spec.ts", "steady", 30],
      ["b.spec.ts", "broken", 11],
    ],
  );
});

test("Go timings give each test's seconds by pass, and say whether the shard finished", () => {
  const record = {
    shard: "2/6",
    mode: "native",
    listSeconds: 30,
    runSeconds: 300,
    predictedSeconds: 250,
    complete: false,
    packages: {
      p: {
        tests: { TestA: 3, TestB: 0 },
        unfinished: { TestC: 90 },
        parallel: ["TestA"],
      },
    },
  };
  assert.deepEqual(goTimings(record), {
    shard: 2,
    shards: 6,
    pass: "native",
    listSeconds: 30,
    runSeconds: 300,
    predictedSeconds: 250,
    complete: false,
    tests: [
      { pkg: "p", name: "TestA", seconds: 3, finished: true },
      { pkg: "p", name: "TestB", seconds: 0, finished: true },
      { pkg: "p", name: "TestC", seconds: 90, finished: false },
    ],
  });
});

// The implementer opens the PR at handoff, so its first head is the
// handoff and later heads are review pushes. The interval runs from the
// exploration approval when one is given, otherwise from the PR's opening.
test("a PR timeline separates the handoff from review pushes and main's reuse", () => {
  const opened = 0;
  const handoff = summarizeRun({
    run: run(20, 300, { head_sha: "h1", created_at: at(5) }),
    attempts: [
      {
        attempt: 1,
        jobs: [
          chromium(1, 10, 600, { conclusion: "failure" }),
          verifyJob(733, "failure"),
        ],
      },
    ],
  });
  const superseded = summarizeRun({
    run: run(21, 301, {
      head_sha: "h2",
      created_at: at(2000),
      conclusion: "cancelled",
    }),
    attempts: [
      {
        attempt: 1,
        jobs: [
          job("chromium (1/12)", {
            created: 2005,
            started: 2010,
            completed: 2110,
            conclusion: "cancelled",
          }),
        ],
      },
    ],
  });
  const review = summarizeRun({
    run: run(22, 302, { head_sha: "h3", created_at: at(2100) }),
    attempts: [{ attempt: 1, jobs: [chromium(1, 2110, 600), verifyJob(2833)] }],
  });
  const main = summarizeRun({
    run: run(23, 303, {
      event: "push",
      head_branch: "main",
      head_sha: "m1",
      created_at: at(3000),
    }),
    attempts: [
      {
        attempt: 1,
        jobs: [
          job("reuse", { created: 3000, completed: 3010 }),
          job("check", {
            created: 3010,
            started: 3010,
            completed: 3010,
            conclusion: "skipped",
            steps: [],
          }),
        ],
      },
    ],
  });
  const timeline = prTimeline({
    pr: { number: 7, created: at(opened), merged: at(2900), mergeCommit: "m1" },
    runs: [review, handoff, superseded],
    main,
  });
  assert.equal(timeline.interval.from, "pr-opened");
  assert.equal(timeline.interval.seconds, 2900);
  assert.deepEqual(
    timeline.heads.map((h) => [h.sha, h.role]),
    [
      ["h1", "handoff"],
      ["h2", "review"],
      ["h3", "review"],
    ],
  );
  assert.equal(timeline.reviewPushes, 2);
  assert.deepEqual(timeline.heads[1].runs[0].superseded, true);
  assert.equal(timeline.firstActionableFailure.seconds, 733);
  assert.equal(timeline.green.seconds, 2838);
  assert.equal(timeline.main.reused, true);
  // CI ran from 5 to 738 for the handoff, and from 2005 to 2838 for the
  // review pushes; between, and after green until the merge, the PR waited
  // on no CI while the reviewer worked.
  assert.equal(timeline.ciSeconds, 733 + 833);
  // With a recorded approval the interval starts there instead.
  const approved = prTimeline({
    pr: { number: 7, created: at(0), merged: at(2900), mergeCommit: "m1" },
    runs: [handoff, superseded, review],
    main,
    approvedAt: at(-3600),
  });
  assert.equal(approved.interval.from, "exploration-approval");
  assert.equal(approved.interval.seconds, 6500);
});

// Local stages run side by side (#845); their times overlap and never add
// to the total. The union of their spans is the wall time.
test("local pre-PR stages report their overlap rather than a sum", () => {
  const record = {
    stages: [
      { name: "test-go", offset: 0, seconds: 300 },
      { name: "vet", offset: 0, seconds: 20 },
      { name: "build", offset: 20, seconds: 60 },
      { name: "thumbnails", offset: 80, seconds: 400 },
      { name: "test-browser", offset: 480, seconds: 900 },
    ],
    totalSeconds: 1380,
  };
  assert.deepEqual(stageOverlap(record), {
    wallSeconds: 1380,
    stageSeconds: 1680,
    overlapSeconds: 300,
  });
});

// A record made before committing tested a tree that only the later
// commit has; it is found by the tree at its end, after thumbnails.
test("a local record pairs with the CI runs of the tree it tested", () => {
  const record = {
    head: "parent",
    startTree: "before-thumbnails",
    endTree: "committed",
    ok: true,
    failed: null,
    build: "rebuilt",
    totalSeconds: 100,
    stages: [
      { name: "test-go", offset: 0, seconds: 60, ok: true },
      { name: "build", offset: 0, seconds: 40, ok: true },
      { name: "test-browser", offset: 60, seconds: 40, ok: true },
    ],
  };
  const withTrees = (id, head, tested) => ({
    ...summarizeRun({ run: run(id, id), attempts: [] }),
    trees: { head, tested, evidence: "build-artifact" },
  });
  const local = localStages(record, [
    withTrees(50, "c1-tree", "committed"),
    withTrees(51, "other", "other"),
  ]);
  assert.deepEqual(local.verifiedBy, [50]);
  assert.equal(local.build, "rebuilt");
  assert.deepEqual(
    [local.wallSeconds, local.stageSeconds, local.overlapSeconds],
    [100, 140, 40],
  );
  // Unknown trees match nothing.
  assert.deepEqual(
    localStages(record, [withTrees(52, null, null)]).matches,
    [],
  );
});

test("a run set gives medians and tails, failure classes and the slowest jobs", () => {
  const summaries = [600, 700, 800, 900, 2000].map((tests, i) =>
    summarizeRun({
      run: run(30 + i, 400 + i, { created_at: at(i * 10000) }),
      attempts: [
        {
          attempt: 1,
          jobs: [
            chromium(1, i * 10000 + 10, tests),
            chromium(2, i * 10000 + 10, 100),
          ],
        },
      ],
    }),
  );
  const b = baseline(summaries);
  assert.equal(b.runs, 5);
  assert.deepEqual(b.elapsed, { median: 928, p90: 2128, max: 2128, n: 5 });
  assert.deepEqual(b.lastJobs, { "chromium (1/12)": 5 });
});

// Compact summaries keep what the report needs after the artifacts and
// logs expire, and read back to the same report.
test("a compact summary reads back to the same report", () => {
  const summaries = [
    summarizeRun({
      run: run(40, 500),
      attempts: [{ attempt: 1, jobs: [chromium(1, 10, 600), verifyJob(733)] }],
    }),
  ];
  const text = writeSummary({ runs: summaries, timelines: [] });
  const back = readSummary(text);
  assert.deepEqual(baseline(back.runs), baseline(summaries));
  // It names no runner machine, and keeps everything else.
  const unnamed = summaries.map((r) => ({
    ...r,
    attempts: r.attempts.map((a) => ({
      ...a,
      jobs: a.jobs.map(({ runner, ...j }) => j),
    })),
  }));
  assert.deepEqual(back.runs, unnamed);
  assert.ok(!text.includes("GitHub Actions 1"));
  // The rankings keep their head; every spec file stays.
  const long = writeSummary(
    {
      runs: [],
      inventory: {
        specFiles: [{ file: "a.spec.ts" }, { file: "b.spec.ts" }],
        tests: [{ title: "1" }, { title: "2" }, { title: "3" }],
        goTests: [{ name: "T1" }, { name: "T2" }],
        goPackages: [],
      },
    },
    { top: 1 },
  );
  assert.deepEqual(readSummary(long).inventory, {
    specFiles: [{ file: "a.spec.ts" }, { file: "b.spec.ts" }],
    tests: [{ title: "1" }],
    goTests: [{ name: "T1" }],
    goPackages: [],
    totals: { specFiles: 2, tests: 3, goTests: 2 },
    kept: { tests: 1, goTests: 1 },
  });
  assert.throws(
    () => readSummary('{"schema":"other"}'),
    /verification summary/,
  );
});

// The ranked inventory for the browser and Go investigations: costly spec
// files and tests across runs, and Go tests by pass, with what the
// schedule records for each, unknown when nothing does.
test("the inventory ranks costly files, tests and Go targets, and marks unrecorded ones", () => {
  const runs = [
    {
      chromium: [
        chromiumTimings(
          report([
            suite("heavy.spec.ts", [["slow", [result(300)]]]),
            suite("new.spec.ts", [["fresh", [result(100)]]]),
          ]),
        ),
      ],
      go: [],
    },
    {
      chromium: [
        chromiumTimings(
          report([suite("heavy.spec.ts", [["slow", [result(500)]]])]),
        ),
      ],
      go: [
        goTimings({
          shard: "1/6",
          mode: "race",
          packages: { p: { tests: { TestBig: 60 } } },
        }),
      ],
    },
  ];
  const inv = inventory(runs, {
    chromium: { "heavy.spec.ts": 350 },
    go: { serial: {}, parallel: {} },
  });
  assert.deepEqual(inv.specFiles, [
    { file: "heavy.spec.ts", seconds: 400, runs: 2, retries: 0, recorded: 350 },
    { file: "new.spec.ts", seconds: 100, runs: 1, retries: 0, recorded: null },
  ]);
  assert.deepEqual(inv.tests[0], {
    file: "heavy.spec.ts",
    title: "slow",
    seconds: 400,
    runs: 2,
  });
  assert.deepEqual(inv.goTests, [
    {
      pkg: "p",
      name: "TestBig",
      race: 60,
      native: null,
      runs: 1,
      recorded: null,
    },
  ]);
});

// The schedule report predicts the slowest shard before and after a
// refresh and says when to act. A new spec file runs at the packer's
// estimate, so an ordinary one needs nothing; a heavy one does.
const scheduleInput = (extra = {}) => {
  const files = [
    "a.spec.ts",
    "b.spec.ts",
    "c.spec.ts",
    "d.spec.ts",
    "new.spec.ts",
  ];
  const durations = {
    "a.spec.ts": 300,
    "b.spec.ts": 300,
    "c.spec.ts": 300,
    "d.spec.ts": 300,
  };
  const observed = (seconds) => ({
    chromium: [
      chromiumTimings(
        report(
          Object.entries(seconds).map(([file, s]) =>
            suite(file, [["t", [result(s)]]]),
          ),
        ),
      ),
    ],
  });
  return {
    files,
    durations,
    shards: 2,
    limitMinutes: 28,
    runs: [1, 2, 3].map(() =>
      observed({
        "a.spec.ts": 300,
        "b.spec.ts": 310,
        "c.spec.ts": 290,
        "d.spec.ts": 300,
        "new.spec.ts": 320,
        ...extra,
      }),
    ),
    jobs: [],
  };
};

test("a new spec file near the estimate needs no schedule change", () => {
  const health = scheduleHealth(scheduleInput());
  assert.equal(health.recommendation, "no-action");
  assert.deepEqual(health.signals, []);
  assert.deepEqual(health.chromium.unrecorded, [
    { file: "new.spec.ts", estimate: 300, observed: 320 },
  ]);
  assert.ok(Math.abs(health.chromium.gain) < 60);
});

test("a heavy new file is concentrated cost, and a refresh is predicted to help", () => {
  const health = scheduleHealth(scheduleInput({ "new.spec.ts": 600 }));
  assert.equal(health.recommendation, "maintenance");
  assert.deepEqual(
    health.signals.map((s) => [s.kind, s.severity]),
    [["concentrated-cost", "maintenance"]],
  );
  assert.match(health.signals[0].detail, /new\.spec\.ts/);
  assert.ok(health.chromium.after.slowest < health.chromium.before.slowest);
});

test("a shard past its margin or an actual timeout needs action now", () => {
  const heavy = scheduleHealth(scheduleInput({ "new.spec.ts": 2400 }));
  assert.equal(heavy.recommendation, "act-now");
  assert.ok(
    heavy.signals.some((s) => s.kind === "margin" && s.severity === "urgent"),
  );
  const input = scheduleInput();
  input.jobs = [chromium(1, 10, 28 * 60 - 120, { conclusion: "cancelled" })];
  const timedOut = scheduleHealth(input);
  assert.equal(timedOut.recommendation, "act-now");
  assert.ok(timedOut.signals.some((s) => s.kind === "timeout"));
});

test("missing timings are unknown, not zero work", () => {
  const input = scheduleInput();
  input.runs = [];
  const health = scheduleHealth(input);
  assert.equal(health.recommendation, "unknown");
  assert.match(health.signals[0].detail, /no comparable run/);
});

test("the fixtures' shapes match the workflow's job and step names", () => {
  const workflow = readFileSync(
    fileURLToPath(new URL("../.github/workflows/ci.yml", import.meta.url)),
    "utf8",
  );
  for (const name of [
    "npx playwright test --reporter=dot,json",
    "make test-go-native NATIVE_SHARD",
    "make test-go-race RACE_SHARD",
    "make test-webkit",
    "make check SKIP_RACE=1 SKIP_NATIVE=1",
    "name: Install Chromium",
    "name: Install ffmpeg",
    "name: chromium (${{ matrix.shard }}/${{ matrix.total }})",
    "name: go (${{ matrix.shard }}/${{ matrix.total }})",
  ])
    assert.ok(workflow.includes(name), name);
});

// Drift spread over many files: no shard is two minutes past its plan, yet
// in every run the slowest shard ends three minutes after the mean, and
// packing by measured means is predicted to save minutes.
test("sustained imbalance with no single cause calls for maintenance", () => {
  const measured = [336, 60, 100, 179, 66, 268, 329, 112, 124];
  const files = measured.map((_, i) => `f${i}.spec.ts`);
  const runs = [1, 2, 3].map(() => ({
    chromium: [
      chromiumTimings(
        report(
          files.map((file, i) => suite(file, [["t", [result(measured[i])]]])),
        ),
      ),
    ],
  }));
  const health = scheduleHealth({
    files,
    durations: Object.fromEntries(files.map((f) => [f, 200])),
    shards: 3,
    limitMinutes: 28,
    runs,
  });
  assert.equal(health.recommendation, "maintenance");
  assert.deepEqual(
    health.signals.map((s) => s.kind),
    ["imbalance"],
  );
  assert.deepEqual(health.chromium.gaps, [192, 192, 192]);
  assert.ok(health.chromium.gain >= 60);
  // Two runs are not yet sustained.
  assert.deepEqual(
    scheduleHealth({
      files,
      durations: Object.fromEntries(files.map((f) => [f, 200])),
      shards: 3,
      limitMinutes: 28,
      runs: runs.slice(0, 2),
    }).signals,
    [],
  );
});

// The Go half compares each race shard's race and native shares the same
// way. A test that skips under race, recorded at 0 s there with no native
// seconds, is packed at its package's native mean. Several measured far past
// that in one shard are concentrated cost, which a refresh cures by dealing
// them out; one alone is a run no core can share, so the same excess is
// drift that no refresh would shorten (#878, #853).
test("race-skipped Go tests heavy natively are concentrated cost when a refresh helps", () => {
  // Tests in name order alternate between the two shards, so the odd ones,
  // of which the first `skips` skip under race, share shard 1.
  const names = Array.from(
    { length: 16 },
    (_, i) => `T${String(i + 1).padStart(2, "0")}`,
  );
  const health = (skips, seconds) => {
    const skipped = new Set(
      names.filter((_, i) => i % 2 === 0).slice(0, skips),
    );
    const native = (n) => (skipped.has(n) ? 230 : seconds);
    const pick = (side, f) =>
      Object.fromEntries(
        names.filter((_, i) => i % 2 === side).map((n) => [n, f(n)]),
      );
    const race = (n) => (skipped.has(n) ? 0 : 10);
    const run = [0, 1].flatMap((side) =>
      [
        ["race", race],
        ["native", native],
      ].map(([mode, f]) => ({
        shard: `${side + 1}/2`,
        mode,
        complete: true,
        packages: { p: { tests: pick(side, f) } },
      })),
    );
    return scheduleHealth({
      files: [],
      durations: {},
      shards: 12,
      limitMinutes: 28,
      runs: [],
      go: {
        durations: {
          serial: { p: Object.fromEntries(names.map((n) => [n, race(n)])) },
          native: {
            p: Object.fromEntries(
              names.filter((n) => !skipped.has(n)).map((n) => [n, seconds]),
            ),
          },
        },
        runs: [run, run, run],
        shards: 2,
        limits: { race: 19, native: 19 },
      },
    });
  };
  // Packed at the native mean of 70 s, all eight share shard 1: 1,840 s over
  // four cores, 460, against 140 as packed. Dealt out, no shard passes 300.
  const cured = health(8, 70);
  assert.equal(cured.recommendation, "maintenance");
  assert.deepEqual(
    cured.signals.map((s) => [s.kind, s.pass]),
    [["concentrated-cost", "native"]],
  );
  assert.match(cured.signals[0].detail, /p T01 \(\+160 s\)/);
  assert.equal(cured.go.native.gain, 160);
  // One such test sets its shard's length wherever it is: drift only.
  const alone = health(1, 2);
  assert.equal(alone.recommendation, "no-action");
  assert.deepEqual(
    alone.signals.map((s) => [s.kind, s.severity]),
    [["drift", "info"]],
  );
});

// Timeouts are judged against the workflow's own limits.
test("the workflow's job and step limits are read from ci.yml", async () => {
  const { workflowLimits } = await import("./verification-cost.mjs");
  const limits = workflowLimits(
    readFileSync(
      fileURLToPath(new URL("../.github/workflows/ci.yml", import.meta.url)),
      "utf8",
    ),
  );
  for (const [key, minutes] of Object.entries({
    chromium: 28,
    go: 30,
    "go:race": 19,
    "go:native": 9,
    "chromium:install": 9,
    webkit: 30,
    check: 20,
  }))
    assert.equal(limits[key], minutes, key);
});

// Wave X's baseline (#878): Verify runs 1245–1300 and eight PRs, kept as a
// compact summary after their timing artifacts expire, with a readable
// manifest beside it. Batch F compares with these numbers; this keeps them
// reproducible offline. Each PR timeline is rebuilt from the stored runs
// and the inputs it records, not read back. #867 is the isolated control
// and #856 the overlapping one, both checked by hand against the API:
// #856's runs met Dependabot's #857, and its WebKit job waited 15 minutes
// for a macOS runner twice before a third attempt.
test("the committed baseline summary reproduces the Wave X baseline", async () => {
  const { gunzipSync } = await import("node:zlib");
  const fixture = (name) =>
    fileURLToPath(new URL(`./fixtures/verification/${name}`, import.meta.url));
  const summary = readSummary(
    gunzipSync(
      readFileSync(fixture("baseline-runs-1245-1300.json.gz")),
    ).toString("utf8"),
  );
  const byId = new Map(summary.runs.map((r) => [r.id, r]));
  const timelines = summary.timelines.map(({ inputs }) =>
    prTimeline({
      pr: inputs.pr,
      runs: inputs.runs.map((id) => byId.get(id)),
      main: inputs.main === null ? null : byId.get(inputs.main),
      approvedAt: inputs.approvedAt,
      handoffAt: inputs.handoffAt,
    }),
  );
  assert.deepEqual(timelines, summary.timelines);
  const b = baseline(summary.runs, timelines);
  assert.equal(b.runs, 56);
  assert.deepEqual(b.elapsed, { median: 1304, p90: 1464, max: 1546, n: 35 });
  assert.deepEqual(b.overlap, { isolated: 33, overlapping: 2 });
  assert.deepEqual(b.failures, {
    runner: 7,
    cancelled: 6,
    tests: 6,
    timeout: 3,
    install: 1,
  });
  assert.deepEqual(b.prs.firstActionableFailure, {
    median: 1461,
    p90: 2157,
    max: 2157,
    n: 5,
  });
  const byPr = Object.fromEntries(timelines.map((t) => [t.pr, t]));
  for (const t of timelines) assert.equal(t.interval.from, "pr-opened");
  const isolated = byPr[867];
  assert.deepEqual(
    [
      isolated.interval.seconds,
      isolated.firstActionableFailure.seconds,
      isolated.green.seconds,
      isolated.reviewPushes,
      isolated.reruns,
      isolated.ciSeconds,
      isolated.main.reused,
    ],
    [3346, 1250, 3315, 0, 1, 2249, true],
  );
  const overlapping = byPr[856];
  assert.deepEqual(
    [
      overlapping.interval.seconds,
      overlapping.firstActionableFailure,
      overlapping.green.seconds,
      overlapping.reviewPushes,
      overlapping.reruns,
      overlapping.ciSeconds,
    ],
    [7365, null, 7340, 1, 2, 5033],
  );
  const runs = overlap(summary.runs);
  const [handoff, review] = overlapping.heads;
  assert.equal(handoff.role, "handoff");
  assert.equal(review.role, "review");
  assert.equal(runs.get(review.runs[0].id).overlapping, true);
  assert.equal(runs.get(handoff.runs[0].id).overlapping, false);
  // Main reused #856's build; Dependabot's merge ran the suite again.
  assert.equal(byPr[857].main.reused, false);
  // Two runs tested a merge tree other than their head's (#878 review).
  const differ = summary.runs
    .filter(
      (r) => r.trees.head && r.trees.tested && r.trees.head !== r.trees.tested,
    )
    .map((r) => r.number)
    .sort();
  assert.deepEqual(differ, [1273, 1274]);
  // The manifest describes this summary.
  const manifest = JSON.parse(
    readFileSync(fixture("baseline-runs-1245-1300.manifest.json"), "utf8"),
  );
  assert.deepEqual(manifest.collection.weights, summary.collection.weights);
  assert.deepEqual(manifest.cohorts, {
    runs: 56,
    completedPullRequestFirstAttempts: 35,
    pullRequestTimelines: 8,
    timelinesWithAnActionableFailure: 5,
    intervalStart: manifest.cohorts.intervalStart,
  });
  assert.deepEqual(manifest.inventory.totals, summary.inventory.totals);
});

// The command itself, offline: it reads the compact summary, prints the
// timelines and writes the versioned report, with no network.
test("the report command reads a compact summary and writes its versioned JSON", async () => {
  const { spawnSync } = await import("node:child_process");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const root = fileURLToPath(new URL("..", import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), "verification-report-"));
  try {
    const out = join(dir, "report.json");
    const result = spawnSync(
      process.execPath,
      [
        "scripts/verification-report.mjs",
        "--from-summary",
        "scripts/fixtures/verification/baseline-runs-1245-1300.json.gz",
        "--json",
        out,
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: { ...process.env, GH_TOKEN: "", GH_REPO: "" },
      },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      /PR #867: opened to merge 55\.8 min; first actionable failure 20\.8 min \(chromium \(2\/12\)\)/,
    );
    assert.match(result.stdout, /isolated, 2 overlapping/);
    const report = JSON.parse(readFileSync(out, "utf8"));
    assert.equal(report.schema, "tangent-garden/verification-report");
    assert.equal(report.version, 1);
    assert.equal(report.runs.length, 56);
    assert.ok(
      report.runs.every((r) => typeof r.overlap.overlapping === "boolean"),
    );
    assert.ok(
      report.gaps.length > 0,
      "missing artifacts are listed, not dropped",
    );
    assert.ok(!JSON.stringify(report).includes(root), "no local path");
    // A replay names where the data came from, and reads no local records.
    assert.equal(report.replay, true);
    assert.equal(report.repository, "iwvelando/tangent-garden");
    assert.equal(report.collection.cohort.prs.length, 8);
    assert.deepEqual(report.local, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A run still going is pending: no completion, no verdict and no green,
// and it stays out of the completed statistics (#878 review).
test("a run with jobs still running is pending, never green", () => {
  const changes = job("changes", { created: 0, started: 2, completed: 10 });
  const running = {
    ...job("check", { created: 0, started: 3, completed: 0 }),
    status: "in_progress",
    conclusion: null,
    completed_at: null,
  };
  const queued = {
    ...job("go (1/6)", { created: 0, completed: 0 }),
    status: "queued",
    conclusion: null,
    started_at: null,
    completed_at: null,
  };
  const summary = summarizeRun({
    run: run(60, 700, {
      status: "in_progress",
      conclusion: null,
      head_sha: "h1",
    }),
    attempts: [{ attempt: 1, jobs: [changes, running, queued] }],
  });
  const [a] = summary.attempts;
  assert.equal(a.status, "pending");
  assert.equal(a.completed, null);
  assert.equal(a.elapsed, null);
  assert.equal(a.conclusion, null);
  assert.deepEqual(a.pending, ["check", "go (1/6)"]);
  assert.equal(baseline([summary]).elapsed.n, 0);
  const timeline = prTimeline({
    pr: { number: 9, created: at(0), merged: null, headSha: "h1" },
    runs: [summary],
  });
  assert.equal(timeline.green, null);
  assert.equal(timeline.pending, true);
  // A head pushed since the last green run inherits no green.
  const green = summarizeRun({
    run: run(61, 701, { head_sha: "h1" }),
    attempts: [{ attempt: 1, jobs: [chromium(1, 10, 100), verifyJob(233)] }],
  });
  const later = prTimeline({
    pr: { number: 9, created: at(0), merged: null, headSha: "h2" },
    runs: [green],
  });
  assert.equal(later.green, null);
  assert.equal(
    prTimeline({
      pr: { number: 9, created: at(0), merged: null, headSha: "h1" },
      runs: [green],
    }).green.seconds,
    238,
  );
});

// A pull request run tests the merge of its head into main, not the head:
// the tree its check job built (dist-<tree>) is the evidence. Two or more
// such trees in one run, or none, leave it unknown (#878 review).
test("a run's tested tree comes from its build artifact, never from its head", () => {
  const tree = (n) => n.repeat(40);
  const dist = (t, expired = false) => ({
    id: 1,
    name: `dist-${t}`,
    created_at: at(0),
    expired,
  });
  assert.deepEqual(
    testedTree([dist(tree("a"), true), { name: "chromium-test-timings-1" }]),
    {
      tree: tree("a"),
      evidence: "build-artifact",
    },
  );
  assert.deepEqual(testedTree([dist(tree("a")), dist(tree("b"))]), {
    tree: null,
    evidence: "ambiguous",
  });
  assert.deepEqual(testedTree([]), { tree: null, evidence: "none" });
});

// A check job that fails uploads no build, but names its tree first in a
// marker that cannot fail the job (#897). The marker and the build must
// agree; anything else is never a single tested tree.
test("a run's tested tree comes from its tree marker when check uploaded no build", () => {
  const tree = (n) => n.repeat(40);
  const named = (name, expired = false) => ({
    id: 1,
    name,
    created_at: at(0),
    expired,
  });
  assert.deepEqual(testedTree([named(`tested-tree-${tree("a")}`, true)]), {
    tree: tree("a"),
    evidence: "tree-marker",
  });
  // With the build too, the build is the evidence: they name one tree.
  assert.deepEqual(
    testedTree([named(`tested-tree-${tree("a")}`), named(`dist-${tree("a")}`)]),
    { tree: tree("a"), evidence: "build-artifact" },
  );
  assert.deepEqual(
    testedTree([named(`tested-tree-${tree("a")}`), named(`dist-${tree("b")}`)]),
    { tree: null, evidence: "ambiguous" },
  );
  assert.deepEqual(
    testedTree([
      named(`tested-tree-${tree("a")}`),
      named(`tested-tree-${tree("b")}`),
    ]),
    { tree: null, evidence: "ambiguous" },
  );
  // Only whole names count: a short or suffixed one is no tree.
  assert.deepEqual(testedTree([named(`tested-tree-${"a".repeat(12)}`)]), {
    tree: null,
    evidence: "none",
  });
});

// Deployment and main's reuse of a pull request's build trust only the
// build a passing check uploaded, never the marker (#897).
test("reuse and deploy read only dist-<tree>; the marker cannot fail check", () => {
  const workflow = readFileSync(
    fileURLToPath(new URL("../.github/workflows/ci.yml", import.meta.url)),
    "utf8",
  );
  const job = (name) => {
    const m = new RegExp(
      `^  ${name}:\\n([\\s\\S]*?)(?=^  [\\w-]+:\\n|(?![\\s\\S]))`,
      "m",
    ).exec(workflow);
    assert.ok(m, `job ${name}`);
    return m[1];
  };
  const reuse = job("reuse");
  assert.match(reuse, /actions\/artifacts\?name=dist-\$tree&/);
  assert.doesNotMatch(reuse, /tested-tree/);
  const deploy = job("deploy");
  assert.match(deploy, /name: dist-\$\{\{ needs\.check\.outputs\.tree/);
  assert.doesNotMatch(deploy, /tested-tree/);
  const check = job("check");
  const steps = check.split(/\n      - /).slice(1);
  const at = (pattern) => steps.findIndex((s) => pattern.test(s));
  const marker = at(/name: tested-tree-/);
  assert.ok(marker > 0, "check uploads a tree marker");
  assert.ok(marker < at(/run: make install/), "before installation");
  assert.ok(marker < at(/run: make check /), "before make check");
  assert.match(steps[marker], /continue-on-error: true/);
  assert.match(steps[marker], /timeout-minutes: \d/);
  // The marker names the tree the build is uploaded under.
  const tree = at(/id: tree/);
  assert.ok(tree >= 0 && tree < marker);
  assert.match(
    steps[marker],
    /tested-tree-\$\{\{ steps\.tree\.outputs\.sha \}\}/,
  );
  const dist = at(/name: dist-/);
  assert.match(steps[dist], /dist-\$\{\{ steps\.tree\.outputs\.sha \}\}/);
  assert.doesNotMatch(steps[dist], /continue-on-error|if:/);
});

// A local record matches a run that tested one of its trees. A run whose
// head has the tree but whose merge tree differs, or is unknown, is the
// same branch state, never proof that CI verified that tree.
test("local records match the trees CI tested, apart from matching heads", () => {
  const record = {
    head: "parent",
    startTree: "start",
    endTree: "end",
    ok: true,
    failed: null,
    build: "reused",
    totalSeconds: 10,
    stages: [{ name: "build", offset: 0, seconds: 10, ok: true }],
  };
  const withTrees = (id, head, tested) => ({
    ...summarizeRun({ run: run(id, id, { head_sha: `c${id}` }), attempts: [] }),
    trees: { head, tested, evidence: tested ? "build-artifact" : "none" },
  });
  const local = localStages(record, [
    withTrees(70, "end", "end"),
    withTrees(71, "end", "merged-with-main"),
    withTrees(72, "start", null),
    withTrees(73, "other", "other"),
  ]);
  assert.deepEqual(local.matches, [
    { run: 70, record: "end", head: true, tested: true, outcome: "success" },
    { run: 71, record: "end", head: true, tested: false, outcome: "success" },
    { run: 72, record: "start", head: true, tested: null, outcome: "success" },
  ]);
  assert.deepEqual(local.verifiedBy, [70]);
});

// What a reviewer's run took from CI (#920) is counted apart from what ran
// there, and the wait for it is no stage's work.
test("a local record's files taken from CI are no local observation", () => {
  const record = {
    schema: "tangent-garden/verify-change-record",
    route: { kind: "affected" },
    head: "c1",
    startTree: "t",
    endTree: "t",
    ok: true,
    stages: [
      { name: "test-go", offset: 0, seconds: 100, ok: true },
      { name: "ci-evidence", offset: 100, seconds: 300, ok: true },
      { name: "test-browser-owed", offset: 400, seconds: 50, ok: true },
    ],
    executed: ["chromium:tests/b.spec.ts"],
    reuse: {
      run: { id: 70, attempt: 2 },
      credited: [{ unit: "chromium:tests/a.spec.ts" }],
    },
  };
  const local = localStages(record, []);
  assert.deepEqual(local.fromCi, { files: 1, run: 70, waitedSeconds: 300 });
  assert.equal(local.wallSeconds, 450);
  assert.equal(local.stageSeconds, 150);
  assert.equal(local.overlapSeconds, 0);
  // A record that asked CI nothing says nothing of it.
  const { reuse, ...plain } = record;
  void reuse;
  assert.equal(localStages(plain, []).fromCi, null);
});

// What an implementer's run left to CI (#930) is no local observation.
test("a local record's files left pending in CI are counted apart", () => {
  const record = {
    schema: "tangent-garden/verify-change-record",
    route: { kind: "affected" },
    head: "c1",
    startTree: "t",
    endTree: "t",
    ok: true,
    stages: [{ name: "test-go", offset: 0, seconds: 100, ok: true }],
    executed: ["go:engine"],
    leftToCi: {
      units: ["chromium:tests/a.spec.ts", "chromium:tests/b.spec.ts"],
    },
  };
  assert.deepEqual(localStages(record, []).pending, { files: 2 });
  assert.equal(
    localStages({ ...record, leftToCi: { units: [] } }, []).pending,
    null,
  );
  assert.equal(localStages({ ...record, leftToCi: null }, []).pending, null);
});

// Measured drift that a refresh cannot improve is reported, not acted on:
// two one-file shards weighted at 200 s and measured at 350 s each.
test("drift a refresh would not improve is reported without calling for maintenance", () => {
  const files = ["a.spec.ts", "b.spec.ts"];
  const runs = [1, 2, 3].map(() => ({
    chromium: [
      chromiumTimings(
        report(files.map((f) => suite(f, [["t", [result(350)]]]))),
      ),
    ],
  }));
  const health = scheduleHealth({
    files,
    durations: { "a.spec.ts": 200, "b.spec.ts": 200 },
    shards: 2,
    limitMinutes: 28,
    runs,
  });
  assert.equal(health.recommendation, "no-action");
  assert.deepEqual(
    health.signals.map((s) => [s.kind, s.severity]),
    [
      ["drift", "info"],
      ["drift", "info"],
    ],
  );
  assert.equal(health.chromium.gain, 0);
});

// Persistence is judged on the latest three comparable runs, newest first,
// while estimates use all of them: two older balanced runs do not hide an
// imbalance the latest three share.
test("imbalance in the latest three runs is sustained, whatever older runs show", () => {
  const measured = [336, 60, 100, 179, 66, 268, 329, 112, 124];
  const files = measured.map((_, i) => `f${i}.spec.ts`);
  const runOf = (seconds) => ({
    chromium: [
      chromiumTimings(
        report(files.map((f, i) => suite(f, [["t", [result(seconds[i])]]]))),
      ),
    ],
  });
  const flat = files.map(() => 200);
  const health = scheduleHealth({
    files,
    durations: Object.fromEntries(files.map((f) => [f, 200])),
    shards: 3,
    limitMinutes: 28,
    runs: [
      runOf(measured),
      runOf(measured),
      runOf(measured),
      runOf(flat),
      runOf(flat),
    ],
  });
  assert.deepEqual(health.chromium.gaps, [192, 192, 192, 0, 0]);
  assert.equal(health.recommendation, "maintenance");
  assert.deepEqual(
    health.signals.map((s) => s.kind),
    ["imbalance"],
  );
  // An older imbalance the latest runs no longer show is not sustained.
  const old = scheduleHealth({
    files,
    durations: Object.fromEntries(files.map((f) => [f, 200])),
    shards: 3,
    limitMinutes: 28,
    runs: [runOf(flat), runOf(measured), runOf(measured), runOf(measured)],
  });
  assert.ok(!old.signals.some((s) => s.kind === "imbalance"));
});

// Each pass needs its own measurements: a run with no Go records says
// nothing about Go, and a pass with none is unknown, not healthy.
test("a pass with no usable measurements is unknown", () => {
  const input = scheduleInput();
  input.go = {
    durations: { serial: { p: { A: 10 } }, native: { p: { A: 2 } } },
    runs: [[], []],
    shards: 2,
    limits: { race: 19, native: 9 },
  };
  const health = scheduleHealth(input);
  assert.deepEqual(health.measured, { chromium: 3, race: 0, native: 0 });
  assert.equal(health.recommendation, "unknown");
  assert.ok(
    health.signals.some(
      (s) => s.kind === "no-data" && /Go race/.test(s.detail),
    ),
  );
  // An urgent finding still wins.
  input.jobs = [chromium(1, 10, 28 * 60 - 120, { conclusion: "cancelled" })];
  assert.equal(scheduleHealth(input).recommendation, "act-now");
});

// Go's passes are judged for sustained imbalance as Chromium's shards are.
// Recorded alike at 300 s, the plan runs A and C in one shard and B and D
// in the other. A and C grew by 100 s together, less than concentrated
// cost, while B and D fell to 100 s: one shard ends 250 s past the mean.
test("sustained imbalance in a Go pass calls for maintenance", () => {
  const records = (k, race) => [
    {
      shard: `${k}/2`,
      mode: "race",
      complete: true,
      packages: { p: { tests: race } },
    },
    {
      shard: `${k}/2`,
      mode: "native",
      complete: true,
      packages: {
        p: { tests: Object.fromEntries(Object.keys(race).map((t) => [t, 1])) },
      },
    },
  ];
  const run = [
    ...records(1, { A: 345, C: 355 }),
    ...records(2, { B: 100, D: 100 }),
  ];
  const health = scheduleHealth({
    files: [],
    durations: {},
    shards: 12,
    limitMinutes: 28,
    runs: [],
    go: {
      durations: {
        serial: { p: { A: 300, B: 300, C: 300, D: 300 } },
        native: { p: { A: 1, B: 1, C: 1, D: 1 } },
      },
      runs: [run, run, run],
      shards: 2,
      limits: { race: 19, native: 9 },
    },
  });
  assert.deepEqual(health.go.race.gaps, [250, 250, 250]);
  assert.deepEqual(
    health.signals.map((s) => [s.kind, s.pass]),
    [["imbalance", "race"]],
  );
  assert.equal(health.recommendation, "maintenance");
  assert.ok(health.go.race.gain >= 60);
});

// The race shards' records carry the plan they ran (#888): targets the
// race pass leaves out, and each package's parallel group. Once a refresh
// drops an exempt target's race seconds, it must not count as an
// unrecorded race test at its package's mean, in a step it never runs in.
test("a Go schedule is judged by the plan its runs recorded", () => {
  const plan = { exempt: { p: ["E"] }, groups: {} };
  const records = (k, race, withPlan) => [
    {
      shard: `${k}/2`,
      mode: "race",
      complete: true,
      ...(withPlan && { plan }),
      packages: {
        p: { tests: race, ...(withPlan && k === 1 && { exempt: ["E"] }) },
      },
    },
    {
      shard: `${k}/2`,
      mode: "native",
      complete: true,
      ...(withPlan && { plan }),
      packages: {
        p: {
          tests: Object.fromEntries(
            [...Object.keys(race), ...(k === 1 ? ["E"] : [])].map((t) => [
              t,
              1,
            ]),
          ),
        },
      },
    },
  ];
  const health = (withPlan) => {
    const run = [
      ...records(1, { A: 100 }, withPlan),
      ...records(2, { B: 100 }, withPlan),
    ];
    return scheduleHealth({
      files: [],
      durations: {},
      shards: 12,
      limitMinutes: 28,
      runs: [],
      go: {
        durations: {
          serial: { p: { A: 100, B: 100 } },
          native: { p: { A: 1, B: 1, E: 1 } },
        },
        runs: [run, run, run],
        shards: 2,
        limits: { race: 19, native: 9 },
      },
    });
  };
  // Without the plan, E counts at p's race mean beside A or B.
  const unplanned = health(false);
  assert.equal(unplanned.go.race.before.slowest, 200);
  assert.deepEqual(unplanned.go.unrecorded, ["p E"]);
  const judged = health(true);
  assert.equal(
    judged.go.race.before.slowest,
    100,
    JSON.stringify(judged.go.race),
  );
  assert.deepEqual(judged.go.unrecorded, []);
});

// Runs come newest first, so a changed plan is the newest run's (#888
// review): an older run's exemption must not hide a test the newest raced.
// A plan the caller passes (the guard on the checkout) wins over both.
test("a Go schedule is judged by the newest plan, or the one it is given", () => {
  const run = (plan, raced) => [
    {
      shard: "1/1",
      mode: "race",
      complete: true,
      plan,
      packages: {
        p: { tests: raced, ...(plan.exempt.p && { exempt: ["E"] }) },
      },
    },
    {
      shard: "1/1",
      mode: "native",
      complete: true,
      plan,
      packages: { p: { tests: { A: 1, E: 1 } } },
    },
  ];
  const none = run({ exempt: {}, groups: {} }, { A: 10, E: 800 });
  const older = run({ exempt: { p: ["E"] }, groups: {} }, { A: 10 });
  const health = (runs, plan) =>
    scheduleHealth({
      files: [],
      durations: {},
      shards: 12,
      limitMinutes: 28,
      runs: [],
      go: {
        durations: {
          serial: { p: { A: 10, E: 800 } },
          native: { p: { A: 1, E: 1 } },
        },
        runs,
        shards: 1,
        limits: { race: 19, native: 9 },
        ...(plan && { plan }),
      },
    });
  const newest = health([none, older]);
  assert.equal(newest.go.race.before.slowest, 810);
  assert.equal(newest.recommendation, "act-now");
  assert.equal(health([older, none]).go.race.before.slowest, 10);
  const given = health([none, older], {
    exempt: new Set(["p E"]),
    groups: new Map(),
  });
  assert.equal(given.go.race.before.slowest, 10);
});

// A package whose targets all run natively only appears in the durations'
// native map alone; a run that missed its shard must not drop its native
// share from the prediction.
test("a target known only from native durations keeps its native share", () => {
  const plan = { exempt: { q: ["N"] }, groups: {} };
  const partial = [
    {
      shard: "1/2",
      mode: "race",
      complete: true,
      plan,
      packages: { p: { tests: { A: 10 } } },
    },
    {
      shard: "1/2",
      mode: "native",
      complete: true,
      plan,
      packages: { p: { tests: { A: 1 } } },
    },
  ];
  const health = scheduleHealth({
    files: [],
    durations: {},
    shards: 12,
    limitMinutes: 28,
    runs: [],
    go: {
      durations: {
        serial: { p: { A: 10 } },
        native: { p: { A: 1 }, q: { N: 300 } },
      },
      runs: [partial, partial, partial],
      shards: 2,
      limits: { race: 19, native: 9 },
    },
  });
  assert.ok(
    health.go.native.before.slowest >= 300,
    JSON.stringify(health.go.native),
  );
});

// GitHub can report a run in progress before its jobs list shows anything
// unfinished: the latest attempt stays pending until the run completes,
// and green needs verify's success, not merely no visible failure.
test("an unfinished workflow is pending even when every visible job succeeded", () => {
  const changes = job("changes", { created: 0, started: 2, completed: 10 });
  const summary = summarizeRun({
    run: run(62, 702, {
      status: "in_progress",
      conclusion: null,
      head_sha: "h1",
    }),
    attempts: [{ attempt: 1, jobs: [changes] }],
  });
  assert.equal(summary.attempts[0].status, "pending");
  assert.equal(summary.attempts[0].conclusion, null);
  const timeline = prTimeline({
    pr: { number: 9, created: at(0), merged: null, headSha: "h1" },
    runs: [summary],
  });
  assert.equal(timeline.green, null);
  assert.equal(timeline.pending, true);
  // A completed attempt without a verify job is no green either.
  const noVerify = summarizeRun({
    run: run(63, 703, { head_sha: "h1" }),
    attempts: [{ attempt: 1, jobs: [chromium(1, 10, 100)] }],
  });
  assert.equal(
    prTimeline({
      pr: { number: 9, created: at(0), merged: null, headSha: "h1" },
      runs: [noVerify],
    }).green,
    null,
  );
  // A rerun still going leaves the earlier, finished attempt as it was.
  const first = [
    chromium(1, 10, 100, { conclusion: "failure" }),
    verifyJob(233, "failure"),
  ];
  const rerunning = summarizeRun({
    run: run(64, 704, {
      status: "in_progress",
      conclusion: null,
      run_attempt: 2,
    }),
    attempts: [
      { attempt: 1, jobs: first },
      { attempt: 2, jobs: [] },
    ],
  });
  assert.deepEqual(
    rerunning.attempts.map((a) => [a.status, a.conclusion]),
    [
      ["completed", "failure"],
      ["pending", null],
    ],
  );
});

// A run that tested the tree is not a pass: failed and canceled runs stay
// among the matches with their outcome, and only a successful one
// verified the tree.
test("only a successful run verifies a local tree; others are tested only", () => {
  const record = {
    head: "p",
    startTree: "t",
    endTree: "t",
    ok: true,
    failed: null,
    build: "reused",
    totalSeconds: 1,
    stages: [],
  };
  const withOutcome = (id, conclusion, jobs) => ({
    ...summarizeRun({
      run: run(id, id, { conclusion }),
      attempts: [{ attempt: 1, jobs }],
    }),
    trees: { head: "h", tested: "t", evidence: "build-artifact" },
  });
  const local = localStages(record, [
    withOutcome(80, "success", [chromium(1, 10, 100), verifyJob(233)]),
    withOutcome(81, "failure", [
      chromium(1, 10, 100, { conclusion: "failure" }),
      verifyJob(233, "failure"),
    ]),
    withOutcome(82, "cancelled", [
      job("chromium (1/12)", {
        created: 0,
        completed: 50,
        conclusion: "cancelled",
      }),
    ]),
  ]);
  assert.deepEqual(
    local.matches.map((m) => [m.run, m.tested, m.outcome]),
    [
      [80, true, "success"],
      [81, true, "failure"],
      [82, true, "cancelled"],
    ],
  );
  assert.deepEqual(local.testedBy, [80, 81, 82]);
  assert.deepEqual(local.verifiedBy, [80]);
});

// A readable file with nothing in it is no measurement: a part counts a
// run only when it recorded some test's time. A single empty shard among
// others, and recorded zeros, still count.
test("timings that record no test are no measurement", () => {
  const input = scheduleInput();
  const empty = { chromium: [chromiumTimings(report([]))] };
  input.runs = [empty, empty];
  input.go = {
    durations: { serial: { p: { A: 10 } }, native: { p: { A: 2 } } },
    runs: [
      [
        { shard: "1/2", mode: "race", complete: true, packages: {} },
        { shard: "1/2", mode: "native", complete: true, packages: {} },
      ],
    ],
    shards: 2,
    limits: { race: 19, native: 9 },
  };
  const health = scheduleHealth(input);
  assert.deepEqual(health.measured, { chromium: 0, race: 0, native: 0 });
  assert.equal(health.recommendation, "unknown");
  // One empty shard beside a measured one, and a test recorded at 0 s.
  input.runs = [
    {
      chromium: [
        chromiumTimings(report([])),
        chromiumTimings(report([suite("a.spec.ts", [["t", [result(300)]]])])),
      ],
    },
  ];
  input.go.runs = [
    [
      {
        shard: "1/2",
        mode: "race",
        complete: true,
        packages: { p: { tests: { A: 0 } } },
      },
      {
        shard: "1/2",
        mode: "native",
        complete: true,
        packages: { p: { tests: { A: 0 } } },
      },
    ],
  ];
  assert.deepEqual(scheduleHealth(input).measured, {
    chromium: 1,
    race: 1,
    native: 1,
  });
});

// Saving a summary read from a summary keeps the source's totals and says
// how many entries it actually holds.
test("re-saving a truncated summary keeps its source totals", () => {
  const inventory = {
    specFiles: [{ file: "a.spec.ts" }],
    tests: [{ title: "1" }, { title: "2" }, { title: "3" }],
    goTests: [{ name: "T1" }, { name: "T2" }],
    goPackages: [],
  };
  const once = readSummary(writeSummary({ runs: [], inventory }, { top: 2 }));
  const twice = readSummary(
    writeSummary({ runs: [], inventory: once.inventory }, { top: 100 }),
  );
  assert.deepEqual(twice.inventory.totals, {
    specFiles: 1,
    tests: 3,
    goTests: 2,
  });
  assert.deepEqual(twice.inventory.kept, { tests: 2, goTests: 2 });
});
