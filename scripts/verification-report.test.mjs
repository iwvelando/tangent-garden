// The report command end to end, offline, through a stand-in for the
// GitHub CLI (#878): it answers `gh api --method GET <path>` from routes a
// test gives and logs each request, so a test can see what the command
// asked for and what it made of the answers.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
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

const root = fileURLToPath(new URL("..", import.meta.url));
const t0 = Date.parse("2026-12-16T23:00:00Z");
const at = (s) => new Date(t0 + s * 1000).toISOString();

const stub = `#!/usr/bin/env node
const fs = require("fs");
const path = process.argv[5];
fs.appendFileSync(process.env.STUB_GH_LOG, path + "\\n");
const routes = JSON.parse(fs.readFileSync(process.env.STUB_GH_ROUTES, "utf8"));
for (const [pattern, answer] of routes)
  if (new RegExp(pattern).test(path)) {
    if (answer.fail) {
      process.stderr.write(answer.fail);
      process.exit(1);
    }
    process.stdout.write(answer.file ? fs.readFileSync(answer.file) : JSON.stringify(answer.json));
    process.exit(0);
  }
process.stderr.write("gh stub: no route for " + path);
process.exit(1);
`;

// A scratch directory with the stub on PATH, and a runner for the command.
function setup() {
  const dir = mkdtempSync(join(tmpdir(), "verification-report-test-"));
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin", "gh"), stub);
  chmodSync(join(dir, "bin", "gh"), 0o755);
  const command = (routes, ...args) => {
    writeFileSync(join(dir, "routes.json"), JSON.stringify(routes));
    writeFileSync(join(dir, "log.txt"), "");
    const out = join(dir, "out.json");
    const result = spawnSync(
      process.execPath,
      ["scripts/verification-report.mjs", ...args, "--json", out],
      {
        cwd: root,
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${join(dir, "bin")}:${process.env.PATH}`,
          GH_REPO: "o/r",
          VERIFICATION_DIR: join(dir, "state"),
          STUB_GH_ROUTES: join(dir, "routes.json"),
          STUB_GH_LOG: join(dir, "log.txt"),
        },
      },
    );
    assert.equal(result.status, 0, result.stderr + result.stdout);
    return {
      stdout: result.stdout,
      json: JSON.parse(readFileSync(out, "utf8")),
      requests: readFileSync(join(dir, "log.txt"), "utf8").split("\n"),
    };
  };
  const zip = (name, json) => {
    const work = mkdtempSync(join(dir, "zip-"));
    writeFileSync(join(work, name), JSON.stringify(json));
    execFileSync("zip", ["-qj", join(work, "a.zip"), join(work, name)]);
    return join(work, "a.zip");
  };
  return {
    dir,
    command,
    zip,
    done: () => rmSync(dir, { recursive: true, force: true }),
  };
}

const run = (id, extra = {}) => ({
  id,
  run_number: id,
  run_attempt: 1,
  event: "pull_request",
  head_branch: "topic",
  head_sha: "h1",
  status: "completed",
  conclusion: "success",
  created_at: at(0),
  pull_requests: [],
  ...extra,
});
const step = (name, from, to, conclusion = "success") => ({
  name,
  status: "completed",
  conclusion,
  started_at: at(from),
  completed_at: at(to),
});
const job = (
  name,
  from,
  to,
  { conclusion = "success", attempt = 1, steps } = {},
) => ({
  id: from * 1000 + to,
  name,
  run_attempt: attempt,
  status: "completed",
  conclusion,
  created_at: at(from - 5),
  started_at: at(from),
  completed_at: at(to),
  runner_name: "GitHub Actions 1",
  steps: steps ?? [
    step("Set up job", from, from + 1),
    step(
      "Run npx playwright test --reporter=dot,json",
      from + 1,
      to,
      conclusion,
    ),
  ],
});
const timings = (seconds) => ({
  stats: { startTime: at(0), duration: seconds * 1000 },
  suites: [
    {
      file: "gallery.spec.ts",
      specs: [
        {
          title: "t",
          tests: [
            {
              status: "expected",
              results: [{ duration: seconds * 1000, retry: 0 }],
            },
          ],
        },
      ],
    },
  ],
});
const runsRoute = (query, runs) => [
  `^repos/o/r/actions/workflows/ci.yml/runs\\?per_page=100&page=1${query}`,
  { json: { workflow_runs: runs } },
];

// While a run is still going the report keeps it pending: no green, and
// nothing in the completed statistics.
test("a PR whose CI is still running is pending, not green", () => {
  const { command, done } = setup();
  try {
    const running = run(100, { status: "in_progress", conclusion: null });
    const { stdout, json } = command(
      [
        [
          "^repos/o/r/pulls/9$",
          {
            json: {
              number: 9,
              created_at: at(0),
              merged_at: null,
              merge_commit_sha: null,
              head: { ref: "topic", sha: "h1" },
            },
          },
        ],
        runsRoute("&event=pull_request&branch=topic$", [running]),
        runsRoute("&created=", [running]),
        [
          "^repos/o/r/actions/runs/100/attempts/1/jobs",
          {
            json: {
              // GitHub lists only the finished job so far.
              jobs: [
                job("changes", 5, 15, { steps: [step("Set up job", 5, 15)] }),
              ],
            },
          },
        ],
        ["^repos/o/r/actions/runs/100/artifacts", { json: { artifacts: [] } }],
        ["^repos/o/r/git/commits/h1$", { json: { tree: { sha: "t1" } } }],
      ],
      "--pr",
      "9",
    );
    assert.match(stdout, /PR #9: .*green pending, CI still running/);
    const [timeline] = json.timelines;
    assert.equal(timeline.pending, true);
    assert.equal(timeline.green, null);
    assert.equal(json.runs[0].attempts[0].status, "pending");
    assert.equal(json.baseline.elapsed.n, 0);
  } finally {
    done();
  }
});

// A shard that reached its limit uploads no timings, so its run is no use
// for estimates; the timeout is found all the same.
test("the schedule report finds a timeout in a run with no timings", () => {
  const { command, done } = setup();
  try {
    const failed = run(200, { conclusion: "failure" });
    const { stdout, json } = command(
      [
        runsRoute("&event=pull_request&status=completed$", [failed]),
        [
          "^repos/o/r/actions/runs/200/attempts/1/jobs",
          {
            json: {
              jobs: [
                job("chromium (1/12)", 10, 10 + 28 * 60, {
                  conclusion: "cancelled",
                }),
              ],
            },
          },
        ],
        ["^repos/o/r/actions/runs/200/artifacts", { json: { artifacts: [] } }],
      ],
      "schedule",
      "--examine",
      "5",
    );
    assert.equal(json.recommendation, "act-now");
    assert.ok(
      json.signals.some(
        (s) => s.kind === "timeout" && /chromium \(1\/12\)/.test(s.detail),
      ),
    );
    assert.deepEqual(json.measured, { chromium: 0, race: 0, native: 0 });
    assert.match(stdout, /^Act now/m);
  } finally {
    done();
  }
});

// Every artifact listed, none readable: no measurement at all, which is
// unknown, with each failure among the gaps; never "no action".
test("the schedule report is unknown when no timings can be read", () => {
  const { command, done } = setup();
  try {
    const names = [
      ...Array.from({ length: 12 }, (_, i) => `chromium-test-timings-${i + 1}`),
      ...Array.from({ length: 6 }, (_, i) => `race-test-timings-${i + 1}`),
    ];
    const r = run(300);
    const { stdout, json } = command(
      [
        runsRoute("&event=pull_request&status=completed$", [r]),
        [
          "^repos/o/r/actions/runs/300/attempts/1/jobs",
          { json: { jobs: [job("chromium (1/12)", 10, 600)] } },
        ],
        [
          "^repos/o/r/actions/runs/300/artifacts",
          {
            json: {
              artifacts: names.map((name, i) => ({
                id: i + 1,
                name,
                created_at: at(600),
                expired: false,
              })),
            },
          },
        ],
        [
          "^repos/o/r/actions/artifacts/\\d+/zip$",
          { fail: "HTTP 500: Server Error" },
        ],
      ],
      "schedule",
      "--examine",
      "5",
    );
    assert.equal(json.recommendation, "unknown");
    assert.deepEqual(json.measured, { chromium: 0, race: 0, native: 0 });
    assert.equal(
      json.gaps.filter((g) => /unavailable \(HTTP 500/.test(g)).length,
      18,
    );
    assert.doesNotMatch(stdout, /No action/);
    assert.equal(
      json.artifacts[300].filter((a) => a.status === "unavailable").length,
      18,
    );
  } finally {
    done();
  }
});

// A completed run can be rerun later: its artifact list grows, so it is
// fetched again, while an earlier attempt's jobs and an artifact's
// contents, which never change, come from the cache.
test("a rerun's newer artifact is read on the next invocation with the same cache", () => {
  const { command, zip, done } = setup();
  try {
    const first = job("chromium (1/12)", 10, 600, { conclusion: "failure" });
    const routes = (attempt, artifacts, zips) => [
      [
        "^repos/o/r/actions/runs/400$",
        { json: run(400, { run_attempt: attempt }) },
      ],
      [
        "^repos/o/r/actions/runs/400/attempts/1/jobs",
        { json: { jobs: [first] } },
      ],
      [
        "^repos/o/r/actions/runs/400/attempts/2/jobs",
        {
          json: { jobs: [job("chromium (1/12)", 1000, 1500, { attempt: 2 })] },
        },
      ],
      ["^repos/o/r/actions/runs/400/artifacts", { json: { artifacts } }],
      ...zips,
      ["^repos/o/r/git/commits/h1$", { json: { tree: { sha: "t1" } } }],
    ];
    const a1 = {
      id: 11,
      name: "chromium-test-timings-1",
      created_at: at(599),
      expired: false,
    };
    const a2 = {
      id: 22,
      name: "chromium-test-timings-1",
      created_at: at(1499),
      expired: false,
    };
    const once = command(
      routes(
        1,
        [a1],
        [
          [
            "^repos/o/r/actions/artifacts/11/zip$",
            { file: zip("test-timings.json", timings(500)) },
          ],
        ],
      ),
      "--run",
      "400",
    );
    assert.ok(once.requests.includes("repos/o/r/actions/artifacts/11/zip"));
    assert.deepEqual(
      once.json.runs[0].artifacts,
      [{ ...a1, attempt: 1, status: "read", created_at: undefined }].map(
        ({ created_at, ...a }) => a,
      ),
    );
    const twice = command(
      routes(
        2,
        [a2, a1],
        [
          [
            "^repos/o/r/actions/artifacts/22/zip$",
            { file: zip("test-timings.json", timings(300)) },
          ],
          [
            "^repos/o/r/actions/artifacts/11/zip$",
            { fail: "the stale artifact must not be read" },
          ],
        ],
      ),
      "--run",
      "400",
    );
    assert.ok(
      twice.requests.some((r) =>
        r.startsWith("repos/o/r/actions/runs/400/artifacts?"),
      ),
    );
    assert.ok(twice.requests.includes("repos/o/r/actions/artifacts/22/zip"));
    assert.ok(
      !twice.requests.some((r) => /attempts\/1\/jobs/.test(r)),
      "attempt 1 came from the cache",
    );
    assert.deepEqual(twice.json.runs[0].artifacts, [
      {
        name: "chromium-test-timings-1",
        id: 22,
        attempt: 2,
        expired: false,
        status: "read",
      },
    ]);
    assert.equal(twice.json.inventory.specFiles[0].seconds, 300);
  } finally {
    done();
  }
});

// Archives that hold valid JSON but no test are no measurement: every
// part stays unknown, and each such archive is a gap.
test("the schedule report is unknown when the timings it reads record nothing", () => {
  const { command, zip, dir, done } = setup();
  try {
    const r = run(500);
    const chromiumNames = Array.from(
      { length: 12 },
      (_, i) => `chromium-test-timings-${i + 1}`,
    );
    const goNames = Array.from(
      { length: 6 },
      (_, i) => `race-test-timings-${i + 1}`,
    );
    const emptyChromium = zip("test-timings.json", {
      stats: { startTime: at(0), duration: 0 },
      suites: [],
    });
    const goDir = mkdtempSync(join(dir, "go-empty-"));
    writeFileSync(
      join(goDir, "race-timings.json"),
      JSON.stringify({
        shard: "1/6",
        mode: "race",
        complete: true,
        packages: {},
      }),
    );
    writeFileSync(
      join(goDir, "native-timings.json"),
      JSON.stringify({
        shard: "1/6",
        mode: "native",
        complete: true,
        packages: {},
      }),
    );
    execFileSync("zip", [
      "-qj",
      join(goDir, "a.zip"),
      join(goDir, "race-timings.json"),
      join(goDir, "native-timings.json"),
    ]);
    const names = [...chromiumNames, ...goNames];
    const { stdout, json } = command(
      [
        runsRoute("&event=pull_request&status=completed$", [r]),
        [
          "^repos/o/r/actions/runs/500/attempts/1/jobs",
          { json: { jobs: [job("chromium (1/12)", 10, 600)] } },
        ],
        [
          "^repos/o/r/actions/runs/500/artifacts",
          {
            json: {
              artifacts: names.map((name, i) => ({
                id: i + 1,
                name,
                created_at: at(600),
                expired: false,
              })),
            },
          },
        ],
        [
          "^repos/o/r/actions/artifacts/([1-9]|1[0-2])/zip$",
          { file: emptyChromium },
        ],
        [
          "^repos/o/r/actions/artifacts/1[3-8]/zip$",
          { file: join(goDir, "a.zip") },
        ],
      ],
      "schedule",
      "--count",
      "1",
    );
    assert.deepEqual(json.measured, { chromium: 0, race: 0, native: 0 });
    assert.equal(json.recommendation, "unknown");
    assert.equal(
      json.gaps.filter((g) => /recorded no test/.test(g)).length,
      18,
    );
    assert.doesNotMatch(stdout, /No action/);
  } finally {
    done();
  }
});

// Local records of both commands are read: make pre-pr's and make
// verify-change's (#880), each named for its command, so stage times of
// the local workflow can be compared with the baseline's.
test("local records of make verify-change are read beside make pre-pr's", () => {
  const { dir, done } = setup();
  try {
    const record = (schema, extra = {}) => ({
      schema,
      version: 1,
      head: "a".repeat(40),
      startTree: "s".repeat(40),
      endTree: "s".repeat(40),
      startedAt: at(0),
      ok: true,
      failed: null,
      build: "reused",
      totalSeconds: 100,
      stages: [
        { name: "build", offset: 0, seconds: 60, ok: true },
        { name: "test-browser", offset: 60, seconds: 40, ok: true },
      ],
      ...extra,
    });
    const files = [
      ["pre-pr.json", record("tangent-garden/pre-pr-record")],
      [
        "verify-change.json",
        record("tangent-garden/verify-change-record", {
          route: { kind: "affected", command: "make verify-change" },
        }),
      ],
      [
        "handoff.json",
        record("tangent-garden/verify-change-record", {
          head: "b".repeat(40),
          route: { kind: "affected", command: "make verify-change" },
          leftToCi: {
            units: ["chromium:tests/a.spec.ts", "chromium:tests/b.spec.ts"],
          },
        }),
      ],
      [
        "stopped.json",
        record("tangent-garden/verify-change-record", {
          head: "c".repeat(40),
          ok: false,
          failed: "test-go",
          route: { kind: "affected", command: "make verify-change" },
          leftToCi: { units: ["chromium:tests/a.spec.ts"] },
        }),
      ],
      ["other.json", { schema: "something-else" }],
    ].map(([name, json]) => {
      writeFileSync(join(dir, name), JSON.stringify(json));
      return join(dir, name);
    });
    const out = join(dir, "out.json");
    const result = spawnSync(
      process.execPath,
      [
        "scripts/verification-report.mjs",
        "--from-summary",
        "scripts/fixtures/verification/baseline-runs-1245-1300.json.gz",
        ...files.flatMap((f) => ["--pre-pr", f]),
        "--json",
        out,
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: { ...process.env, VERIFICATION_DIR: join(dir, "state") },
      },
    );
    assert.equal(result.status, 0, result.stderr);
    const local = JSON.parse(readFileSync(out, "utf8")).local;
    assert.deepEqual(
      local.map((l) => [l.kind, l.route ?? null, l.wallSeconds]),
      [
        ["pre-pr", null, 100],
        ["verify-change", "affected", 100],
        ["verify-change", "affected", 100],
        ["verify-change", "affected", 100],
      ],
    );
    // A run that left files to CI never reads as a plain pass (#930).
    const line = (head) =>
      result.stdout.split("\n").find((l) => l.includes(`on ${head}`));
    assert.match(line("aaaaaaaa"), /; passed;/);
    assert.match(
      line("bbbbbbbb"),
      /; passed what it ran, with 2 Chromium spec files pending in CI, not run here;/,
    );
    assert.match(
      line("cccccccc"),
      /; failed at test-go, with 1 Chromium spec file not run here;/,
    );
    assert.match(result.stdout, /local verify-change on aaaaaaaa/);
    assert.match(result.stdout, /local pre-pr on aaaaaaaa/);
  } finally {
    done();
  }
});

// Saving a summary read back from a summary keeps the source's totals.
test("a summary saved from a replay keeps the baseline's totals", () => {
  const { dir, done } = setup();
  try {
    const out = join(dir, "again.json");
    const result = spawnSync(
      process.execPath,
      [
        "scripts/verification-report.mjs",
        "--from-summary",
        "scripts/fixtures/verification/baseline-runs-1245-1300.json.gz",
        "--summary",
        out,
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: { ...process.env, VERIFICATION_DIR: join(dir, "state") },
      },
    );
    assert.equal(result.status, 0, result.stderr);
    const again = JSON.parse(readFileSync(out, "utf8"));
    assert.deepEqual(again.inventory.totals, {
      specFiles: 241,
      tests: 4207,
      goTests: 2461,
    });
    assert.deepEqual(again.inventory.kept, { tests: 100, goTests: 100 });
    assert.equal(again.collection.repository, "iwvelando/tangent-garden");
  } finally {
    done();
  }
});
