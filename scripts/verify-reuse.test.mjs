// What a reviewer's run may take from CI instead of running it here
// (scripts/verify-reuse.mjs, #920). Each case starts from one clean run of
// a small made-up pull request and spoils one thing, so a credit that
// survives names the check that is missing. Nothing here reads the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { sourceAttempts } from "./verify-observe.mjs";
import {
  assess,
  caseList,
  checkingCode,
  ciSeconds,
  leaveToCi,
  localSeconds,
  ghProblem,
  packing,
  reader,
  settle,
  shardCount,
  trustedPath,
  trustedProblems,
} from "./verify-reuse.mjs";

const root = join(import.meta.dirname, "..");
const sha = (c) => c.repeat(40);
const BASE = sha("b");
const HEAD = sha("a");
const TREE = sha("c");
const MERGE = sha("e");
const REPO = "owner/garden";
const at = (minute, second = 0) =>
  new Date(Date.UTC(2026, 0, 1, 12, minute, second)).toISOString();

const files = {
  "one.spec.ts": ["draws", "exports"],
  "two.spec.ts": ["plays"],
  "three.spec.ts": ["links", "scrubs", "stops"],
};
const shardsOf = [["one.spec.ts", "two.spec.ts"], ["three.spec.ts"]];
const wanted = Object.keys(files).map((f) => `chromium:tests/${f}`);
const unit = (f) => `chromium:tests/${f}.spec.ts`;

// A Playwright JSON report of the given files: CI's when `ci`, or the
// candidate's own `--list`.
function report(names, { ci = true, run = 7, commit = MERGE } = {}) {
  return {
    config: {
      argv: ci
        ? ["node", "playwright", "test", "--reporter=dot,json"]
        : ["node", "playwright", "test", "--list", "--reporter=json"],
      version: "1.66.0",
      shard: null,
      webServer: {
        command: "npm run preview -- --port 4173 --strictPort",
        url: "http://127.0.0.1:4173",
        reuseExistingServer: !ci,
      },
      projects: [
        { name: "chromium", retries: 0, repeatEach: 1, timeout: 60000 },
      ],
      metadata: ci
        ? {
            gitCommit: { hash: commit },
            ci: {
              commitHash: commit,
              prHref: `https://github.com/${REPO}/pull/12`,
              buildHref: `https://github.com/${REPO}/actions/runs/${run}`,
            },
          }
        : {},
    },
    errors: [],
    suites: names.map((file) => ({
      title: file,
      file,
      specs: [],
      suites: [
        {
          title: "a group",
          file,
          specs: files[file].map((title, i) => ({
            id: `${file}-${title}`,
            title,
            file,
            line: 10 * (i + 1),
            column: 1,
            tests: [
              {
                projectName: "chromium",
                expectedStatus: "passed",
                status: ci ? "expected" : "skipped",
                annotations: [],
                results: ci ? [{ status: "passed", retry: 0 }] : [],
              },
            ],
          })),
        },
      ],
    })),
  };
}

const job = (k, over = {}) => ({
  name: `chromium (${k}/2)`,
  status: "completed",
  conclusion: "success",
  labels: ["ubuntu-latest"],
  created_at: at(0),
  started_at: at(1),
  completed_at: at(10 + k),
  ...over,
});
const other = (name, over = {}) => ({ ...job(1), name, ...over });
const artifact = (k, over = {}) => ({
  id: 100 + k,
  name: `chromium-test-timings-${k}`,
  expired: false,
  created_at: at(10 + k, -5),
  ...over,
});

// Everything `assess` reads, for a clean pull request run.
function clean() {
  return {
    candidate: {
      repository: REPO,
      head: HEAD,
      tree: TREE,
      dirty: false,
      base: { ref: "origin/main", commit: BASE, mergeBase: BASE },
      untrusted: [],
    },
    live: {
      base: BASE,
      pulls: [
        {
          number: 12,
          state: "open",
          head: HEAD,
          headRepo: REPO,
          baseRef: "main",
        },
      ],
    },
    run: {
      id: 7,
      attempt: 1,
      event: "pull_request",
      path: ".github/workflows/ci.yml",
      headSha: HEAD,
      headRepo: REPO,
      status: "completed",
      conclusion: "success",
    },
    byAttempt: new Map([[1, [other("check"), job(1), job(2)]]]),
    artifacts: [
      { id: 1, name: `tested-tree-${TREE}`, created_at: at(1, 10) },
      artifact(1),
      artifact(2),
    ],
    reports: new Map([
      [101, { json: report(shardsOf[0]) }],
      [102, { json: report(shardsOf[1]) }],
    ]),
    commits: new Map([[MERGE, { tree: TREE, parents: [BASE, HEAD] }]]),
    listing: report(Object.keys(files), { ci: false }),
    packed: () => shardsOf,
  };
}
const spoil = (change) => {
  const state = clean();
  change(state);
  return assess(state, wanted);
};
const credited = (a) =>
  wanted.filter((u) => a.units.get(u).state === "credited");
const caseOf = (state, id, file, title) =>
  state.reports
    .get(id)
    .json.suites.find((s) => s.file === file)
    .suites[0].specs.find((s) => s.title === title);

// ---------------------------------------------------------------------------

test("a clean run of this exact tree satisfies every spec file, with its provenance", () => {
  const a = assess(clean(), wanted);
  assert.deepEqual(a.refused, []);
  assert.deepEqual(credited(a), wanted);
  const u = a.units.get(unit("three"));
  assert.equal(u.shard, 2);
  assert.equal(u.cases, 3);
  assert.equal(u.attempt, 1);
  assert.equal(u.artifact, 102);
  assert.equal(a.run.id, 7);
  assert.equal(a.run.merge, MERGE);
  assert.equal(a.run.pr, 12);
  assert.deepEqual(a.failures, []);
});

test("nothing is credited when the run is not of this candidate, whatever its color", () => {
  const cases = {
    "uncommitted work": [
      (s) => (s.candidate.dirty = true),
      /uncommitted or untracked/,
    ],
    "checking code that differs from the base's": [
      (s) => (s.candidate.untrusted = ["scripts/verify-reuse.mjs"]),
      /verify-reuse\.mjs/,
    ],
    "a base other than main": [
      (s) => (s.candidate.base.ref = "origin/next"),
      /origin\/main/,
    ],
    "a base behind the merge base's branch": [
      (s) => (s.candidate.base.mergeBase = sha("9")),
      /integrate/,
    ],
    "main moved since": [(s) => (s.live.base = sha("9")), /main is now at/],
    "a head pushed since": [
      (s) => (s.live.pulls[0].head = sha("9")),
      /no open pull request/,
    ],
    "a closed pull request": [
      (s) => (s.live.pulls[0].state = "closed"),
      /no open pull request/,
    ],
    "two pull requests of one head": [
      (s) => s.live.pulls.push({ ...s.live.pulls[0], number: 13 }),
      /more than one/,
    ],
    "a pull request into another branch": [
      (s) => (s.live.pulls[0].baseRef = "next"),
      /no open pull request/,
    ],
    "a fork's pull request": [
      (s) => (s.live.pulls[0].headRepo = "someone/garden"),
      /fork/,
    ],
    "no run": [(s) => (s.run = null), /no Verify run/],
    "a fork's run": [(s) => (s.run.headRepo = "someone/garden"), /fork/],
    "another workflow": [
      (s) => (s.run.path = ".github/workflows/other.yml"),
      /other\.yml/,
    ],
    "another event": [
      (s) => (s.run.event = "workflow_dispatch"),
      /workflow_dispatch/,
    ],
    "a run of another head": [
      (s) => (s.run.headSha = sha("9")),
      /another head/,
    ],
    "a canceled run": [(s) => (s.run.conclusion = "cancelled"), /canceled/],
    "a tree marker naming another tree": [
      (s) => (s.artifacts[0].name = `tested-tree-${sha("9")}`),
      /tested tree/,
    ],
    "markers naming two trees": [
      (s) =>
        s.artifacts.push({
          id: 2,
          name: `dist-${sha("9")}`,
          created_at: at(5),
        }),
      /tested tree/,
    ],
  };
  for (const [name, [change, reason]] of Object.entries(cases)) {
    const a = spoil(change);
    assert.deepEqual(credited(a), [], name);
    assert.match(a.refused.join("; "), reason, name);
  }
});

test("a shard's own report must prove the tested commit, run and settings", () => {
  const config = (s) => s.reports.get(102).json.config;
  const cases = {
    "a green run of another tree": [
      (s) => (s.commits.get(MERGE).tree = sha("9")),
      /tree/,
    ],
    "a merge with an older base": [
      (s) => (s.commits.get(MERGE).parents[0] = sha("9")),
      /base/,
    ],
    "a merge of another head": [
      (s) => (s.commits.get(MERGE).parents[1] = sha("9")),
      /head/,
    ],
    "a commit GitHub does not show": [(s) => s.commits.clear(), /commit/],
    "a report naming no commit": [
      (s) => delete config(s).metadata.gitCommit,
      /commit/,
    ],
    "a report naming two commits": [
      (s) => (config(s).metadata.ci.commitHash = sha("9")),
      /no single commit/,
    ],
    "a report of another run": [
      (s) =>
        (config(s).metadata.ci.buildHref =
          `https://github.com/${REPO}/actions/runs/70`),
      /another run/,
    ],
    "a report of another pull request": [
      (s) =>
        (config(s).metadata.ci.prHref = `https://github.com/${REPO}/pull/121`),
      /another pull request/,
    ],
    "another Playwright": [(s) => (config(s).version = "1.65.0"), /1\.65\.0/],
    "a filtered command": [
      (s) => config(s).argv.push("--grep=draws"),
      /command/,
    ],
    "retries allowed": [(s) => (config(s).projects[0].retries = 2), /settings/],
    "a longer test limit": [
      (s) => (config(s).projects[0].timeout = 600000),
      /settings/,
    ],
    "another site": [(s) => (config(s).webServer = null), /server/],
    "a server already running": [
      (s) => (config(s).webServer.reuseExistingServer = true),
      /server/,
    ],
    "an error outside any test": [
      (s) => s.reports.get(102).json.errors.push({ message: "x" }),
      /error/,
    ],
    "a runner of another kind": [
      (s) => (s.byAttempt.get(1)[2].labels = ["macos-latest"]),
      /ubuntu-latest/,
    ],
  };
  for (const [name, [change, reason]] of Object.entries(cases)) {
    const a = spoil(change);
    assert.notEqual(a.units.get(unit("three")).state, "credited", name);
    assert.match(a.units.get(unit("three")).reason, reason, name);
  }
});

test("a shard without one certain report earns nothing; the other shard keeps its own", () => {
  const cases = {
    "a missing shard": [(s) => s.byAttempt.get(1).pop(), /no job/],
    "a skipped shard": [
      (s) => (s.byAttempt.get(1)[2].conclusion = "skipped"),
      /skipped/,
    ],
    "a missing report": [(s) => s.artifacts.pop(), /no report/],
    "an expired report": [
      (s) => (s.artifacts.at(-1).expired = true),
      /expired/,
    ],
    "two reports of one job": [
      (s) => s.artifacts.push(artifact(2, { id: 103 })),
      /2 reports/,
    ],
    "an unreadable report": [
      (s) => s.reports.set(102, { error: "its digest does not match" }),
      /digest/,
    ],
    "an empty report": [
      (s) => (s.reports.get(102).json.suites = []),
      /other spec files/,
    ],
    "a report of another shard's files": [
      (s) => s.reports.set(102, { json: report(["two.spec.ts"]) }),
      /other spec files/,
    ],
    "a file more than the shard was given": [
      (s) =>
        s.reports.set(102, { json: report(["two.spec.ts", "three.spec.ts"]) }),
      /other spec files/,
    ],
  };
  for (const [name, [change, reason]] of Object.entries(cases)) {
    const a = spoil(change);
    assert.deepEqual(credited(a), [unit("one"), unit("two")], name);
    assert.equal(a.units.get(unit("three")).state, "local", name);
    assert.match(a.units.get(unit("three")).reason, reason, name);
  }
});

test("a green shard conceals nothing: each case must have run, once, and passed", () => {
  const scrubs = (s) => caseOf(s, 102, "three.spec.ts", "scrubs");
  const group = (s) => s.reports.get(102).json.suites[0].suites[0];
  const cases = {
    "a case skipped only in CI": [
      (s) => {
        scrubs(s).tests[0].status = "skipped";
        scrubs(s).tests[0].results = [{ status: "skipped", retry: 0 }];
      },
      /skipped/,
    ],
    "a case that passed on a retry": [
      (s) => {
        scrubs(s).tests[0].status = "flaky";
        scrubs(s).tests[0].results = [
          { status: "failed", retry: 0 },
          { status: "passed", retry: 1 },
        ];
      },
      /flaky/,
    ],
    "a retried case reported as expected": [
      (s) => scrubs(s).tests[0].results.push({ status: "passed", retry: 1 }),
      /2 results/,
    ],
    "a case expected to fail": [
      (s) => {
        scrubs(s).tests[0].expectedStatus = "failed";
        scrubs(s).tests[0].results = [{ status: "failed", retry: 0 }];
      },
      /failed/,
    ],
    "a case expected to fail that passed": [
      (s) => (scrubs(s).tests[0].expectedStatus = "failed"),
      /not passed/,
    ],
    "a case the report leaves out": [
      (s) => group(s).specs.pop(),
      /no result for/,
    ],
    "a case the candidate does not have": [
      (s) =>
        group(s).specs.push({
          ...structuredClone(scrubs(s)),
          id: "extra",
          title: "extra",
        }),
      /does not list/,
    ],
    "a case reported twice": [
      (s) => group(s).specs.push(structuredClone(scrubs(s))),
      /twice/,
    ],
    "a case moved to another line": [(s) => (scrubs(s).line = 99), /no result/],
    "another project's result": [
      (s) => (scrubs(s).tests[0].projectName = "webkit"),
      /no result/,
    ],
  };
  for (const [name, [change, reason]] of Object.entries(cases)) {
    const a = spoil(change);
    assert.deepEqual(credited(a), [unit("one"), unit("two")], name);
    assert.match(a.units.get(unit("three")).reason, reason, name);
  }
});

test("a spec file the candidate does not list is never credited", () => {
  const a = spoil(
    (s) => (s.listing = report(["one.spec.ts", "two.spec.ts"], { ci: false })),
  );
  assert.deepEqual(credited(a), [unit("one"), unit("two")]);
  assert.match(a.units.get(unit("three")).reason, /lists no test/);
});

test("a red shard earns nothing, and its failures are reported", () => {
  const a = spoil((s) => {
    s.run.conclusion = "failure";
    s.byAttempt.get(1)[2].conclusion = "failure";
    s.byAttempt.get(1).push(other("webkit", { conclusion: "failure" }));
    const c = caseOf(s, 102, "three.spec.ts", "scrubs");
    c.tests[0].status = "unexpected";
    c.tests[0].results = [{ status: "failed", retry: 0 }];
  });
  assert.deepEqual(credited(a), [unit("one"), unit("two")]);
  assert.match(a.units.get(unit("three")).reason, /failure/);
  assert.ok(a.failures.some((f) => /three\.spec\.ts.*scrubs/.test(f)));
  assert.ok(a.failures.some((f) => /webkit/.test(f)));
});

test("a rerun's pass does not clear the attempt that failed", () => {
  // Attempt 2 reran shard 2 alone and carried shard 1 over, with its times.
  const rerun = (first) => (s) => {
    s.run.attempt = 2;
    const again = job(2, { started_at: at(30), completed_at: at(40) });
    s.byAttempt = new Map([
      [1, [job(1), job(2, { conclusion: first })]],
      [2, [job(1), again]],
    ]);
    sourceAttempts(s.byAttempt); // as the reader does
    s.artifacts.push(artifact(2, { id: 103, created_at: at(40, -5) }));
    s.reports.set(103, { json: report(shardsOf[1]) });
  };
  for (const first of ["failure", "cancelled", "timed_out"]) {
    const a = spoil(rerun(first));
    assert.deepEqual(credited(a), [unit("one"), unit("two")], first);
    assert.match(a.units.get(unit("three")).reason, /attempt 1/, first);
  }
  // Every execution passed: the latest attempt's own report counts.
  const a = spoil(rerun("success"));
  assert.deepEqual(credited(a), wanted);
  assert.equal(a.units.get(unit("three")).attempt, 2);
  assert.equal(a.units.get(unit("three")).artifact, 103);
  assert.equal(a.units.get(unit("one")).attempt, 1);
  // Only the first attempt's report exists: it is not the rerun's.
  const stale = spoil((s) => {
    rerun("success")(s);
    s.artifacts.pop();
  });
  assert.deepEqual(credited(stale), [unit("one"), unit("two")]);
});

test("another run of the same head that did not pass counts against its shard", () => {
  for (const [conclusion, status] of [
    ["failure", "completed"],
    ["cancelled", "completed"],
    [null, "in_progress"],
  ]) {
    const a = spoil(
      (s) =>
        (s.others = [
          { run: 6, attempt: 1, ...job(2, { conclusion, status }) },
          { run: 6, attempt: 1, ...job(1) },
        ]),
    );
    assert.deepEqual(credited(a), [unit("one"), unit("two")]);
    assert.match(a.units.get(unit("three")).reason, /run 6, attempt 1/);
  }
});

test("unfinished shards are pending, never credited", () => {
  const a = spoil((s) => {
    s.run.status = "in_progress";
    s.run.conclusion = null;
    Object.assign(s.byAttempt.get(1)[2], {
      status: "in_progress",
      conclusion: null,
      completed_at: null,
    });
    s.artifacts.pop();
  });
  assert.deepEqual(credited(a), [unit("one"), unit("two")]);
  assert.equal(a.units.get(unit("three")).state, "pending");
  assert.deepEqual(
    a.pending.map((p) => p.shard),
    [2],
  );
});

test("only Chromium spec files can be credited", () => {
  const others = [
    "webkit:tests/mobile-inputs.spec.ts",
    "go:engine",
    "check:build",
    "script:scripts/pre-pr.test.mjs",
  ];
  const a = assess(clean(), [...wanted, ...others]);
  for (const u of others) {
    assert.equal(a.units.get(u).state, "local", u);
    assert.match(a.units.get(u).reason, /only Chromium/, u);
  }
});

test("the case list names each case by file, position and full title", () => {
  const list = caseList(report(["one.spec.ts"], { ci: false }));
  assert.deepEqual([...list.keys()], ["one.spec.ts"]);
  assert.deepEqual(
    [...list.get("one.spec.ts").keys()],
    [
      "one.spec.ts-draws 10:1 a group › draws",
      "one.spec.ts-exports 20:1 a group › exports",
    ],
  );
});

// ---------------------------------------------------------------------------
// Reading GitHub, with stand-ins for its replies.

// Every reply the clean run's reader asks for, by path, from real archives.
function github(candidate = clean().candidate) {
  const dir = mkdtempSync(join(tmpdir(), "verify-reuse-api-"));
  const archive = (member, json) => {
    const work = mkdtempSync(join(dir, "zip-"));
    writeFileSync(join(work, member), JSON.stringify(json));
    execFileSync("zip", ["-qj", join(work, "a.zip"), join(work, member)]);
    return readFileSync(join(work, "a.zip"));
  };
  const digest = (bytes) =>
    `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
  const zips = [1, 2].map((k) =>
    archive("test-timings.json", report(shardsOf[k - 1])),
  );
  const at = `repos/${REPO}`;
  const run = {
    id: 7,
    run_number: 70,
    run_attempt: 1,
    event: "pull_request",
    path: ".github/workflows/ci.yml",
    head_sha: HEAD,
    head_repository: { full_name: REPO },
    status: "completed",
    conclusion: "success",
  };
  const replies = {
    [`${at}/branches/main`]: { commit: { sha: BASE } },
    [`${at}/commits/${HEAD}/pulls?per_page=100`]: [
      {
        number: 12,
        state: "open",
        head: { sha: HEAD, repo: { full_name: REPO } },
        base: { ref: "main" },
      },
    ],
    [`${at}/actions/workflows/ci.yml/runs?event=pull_request&head_sha=${HEAD}&per_page=100`]:
      { workflow_runs: [{ ...run, id: 6, run_number: 69 }, run] },
    [`${at}/actions/runs/6/attempts/1/jobs?per_page=100`]: {
      jobs: [job(1), job(2)],
    },
    [`${at}/actions/runs/7/attempts/1/jobs?per_page=100`]: {
      jobs: [job(1), job(2)],
    },
    [`${at}/actions/runs/7/artifacts?per_page=100`]: {
      total_count: 2,
      artifacts: [1, 2].map((k) =>
        artifact(k, { digest: digest(zips[k - 1]) }),
      ),
    },
    [`${at}/actions/artifacts/101/zip`]: zips[0],
    [`${at}/actions/artifacts/102/zip`]: zips[1],
    [`${at}/git/commits/${MERGE}`]: {
      tree: { sha: TREE },
      parents: [{ sha: BASE }, { sha: HEAD }],
    },
  };
  const asked = [];
  let listed = 0;
  const r = reader({
    repo: REPO,
    candidate: async () => structuredClone(candidate),
    listing: async () => (listed++, clean().listing),
    packed: () => shardsOf,
    api: async (path) => {
      asked.push(path);
      if (!(path in replies))
        throw Object.assign(new Error(path), { stderr: "gh: HTTP 404" });
      return replies[path];
    },
  });
  return {
    r,
    at,
    replies,
    asked,
    archive,
    // The older run of this head, whose second shard ended as given.
    older: (conclusion) =>
      (replies[`${at}/actions/runs/6/attempts/1/jobs?per_page=100`] = {
        jobs: [job(1), job(2, { conclusion }), other("webkit")],
      }),
    listed: () => listed,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test("the reader takes the newest run of the head, and reads each report once", async () => {
  const g = github();
  try {
    assert.deepEqual(await g.r.refusal(), []);
    // Asking early reads no jobs, reports or test list.
    assert.equal(g.asked.length, 3);
    assert.equal(g.listed(), 0);
    assert.deepEqual(credited(assess(await g.r.gather(), wanted)), wanted);
    const zips = () => g.asked.filter((p) => p.endsWith("/zip")).length;
    assert.equal(zips(), 2);
    // A second look asks again who stands where, not for the same archives.
    g.replies[`${g.at}/branches/main`] = { commit: { sha: sha("9") } };
    const again = assess(await g.r.gather(), wanted);
    assert.deepEqual(credited(again), []);
    assert.match(again.refused.join(), /main is now at/);
    assert.equal(zips(), 2);
  } finally {
    g.cleanup();
  }
});

test("the reader looks for a failure in every run of the head", async () => {
  const g = github();
  try {
    g.older("failure");
    const a = assess(await g.r.gather(), wanted);
    assert.deepEqual(credited(a), [unit("one"), unit("two")]);
    assert.match(a.units.get(unit("three")).reason, /run 6, attempt 1/);
  } finally {
    g.cleanup();
  }
});

// Before a merge, a run that took nothing (--local, a slow CI, the full
// route) still asks whether main, the head and Verify stand.
test("with no spec file in question, only what a credit rests on is left out", async () => {
  const g = github();
  const ask = async (change = () => {}) => {
    const { gather } = g.r;
    return settle({
      wanted: [],
      limit: 0,
      localSeconds: () => 0,
      ciSeconds: () => 0,
      gather: async (list) => {
        const state = await gather(list);
        change(state);
        return state;
      },
    });
  };
  try {
    const r = await ask();
    assert.deepEqual(r.refused, []);
    assert.equal(r.run.conclusion, "success");
    // Playwright calls an empty list an error, so it is not asked for one.
    assert.equal(g.listed(), 0);
    for (const [name, change, reason] of [
      ["the checking code", (s) => s.candidate.untrusted.push("Makefile")],
      [
        "a fork",
        (s) => {
          s.live.pulls[0].headRepo = "someone/garden";
          s.run.headRepo = "someone/garden";
        },
      ],
      ["an edit", (s) => (s.candidate.dirty = true), /uncommitted/],
      ["main", (s) => (s.live.base = sha("9")), /main is now at/],
      ["the head", (s) => (s.live.pulls = []), /push it first/],
      ["no run", (s) => (s.run = null), /no Verify run/],
      ["a stop", (s) => (s.run.conclusion = "cancelled"), /canceled/],
      [
        "the tree",
        (s) => (s.artifacts = [{ id: 1, name: `tested-tree-${sha("8")}` }]),
        /another tested tree/,
      ],
    ]) {
      const { refused } = await ask(change);
      if (reason) assert.match(refused.join(), reason, name);
      else assert.deepEqual(refused, [], name);
    }
  } finally {
    g.cleanup();
  }
});

test("a change to the checking code still has CI's failures read before a merge", async () => {
  const g = github({ ...clean().candidate, untrusted: ["Makefile"] });
  try {
    const jobs = `${g.at}/actions/runs/7/attempts/1/jobs?per_page=100`;
    g.replies[jobs] = { jobs: [job(1), job(2, { conclusion: "failure" })] };
    const a = assess(await g.r.gather([]), []);
    assert.deepEqual(a.refused, []);
    assert.match(a.failures.join(), /chromium \(2\/2\), attempt 1, failure/);
  } finally {
    g.cleanup();
  }
});

test("an archive that is altered, or holds anything else, is no report", async () => {
  const altered = github();
  const mixed = github();
  try {
    altered.replies[`${altered.at}/actions/artifacts/102/zip`] =
      altered.archive("test-timings.json", report(["three.spec.ts"]));
    // The same contents in another archive: only the digest tells.
    const other = altered.replies[`${altered.at}/actions/artifacts/102/zip`];
    altered.replies[`${altered.at}/actions/artifacts/102/zip`] = Buffer.concat([
      other,
      Buffer.from([0]),
    ]);
    const a = assess(await altered.r.gather(), wanted);
    assert.match(a.units.get(unit("three")).reason, /digest/);
    assert.deepEqual(credited(a), [unit("one"), unit("two")]);
    const zip = mixed.archive("other.json", report(["three.spec.ts"]));
    mixed.replies[`${mixed.at}/actions/artifacts/102/zip`] = zip;
    mixed.replies[
      `${mixed.at}/actions/runs/7/artifacts?per_page=100`
    ].artifacts[1].digest = undefined;
    const b = assess(await mixed.r.gather(), wanted);
    assert.match(b.units.get(unit("three")).reason, /test-timings\.json/);
  } finally {
    altered.cleanup();
    mixed.cleanup();
  }
});

test("an unpushed commit is a refusal; a list cut short or no reply is an error", async () => {
  const g = github();
  try {
    delete g.replies[`${g.at}/commits/${HEAD}/pulls?per_page=100`];
    assert.match((await g.r.refusal()).join(), /push it first/);
  } finally {
    g.cleanup();
  }
  const cut = github();
  try {
    cut.replies[`${cut.at}/actions/runs/7/artifacts?per_page=100`].total_count =
      101;
    await assert.rejects(cut.r.gather(), /more artifacts/);
  } finally {
    cut.cleanup();
  }
});

// ---------------------------------------------------------------------------
// The wait.

// A clock the wait advances by sleeping.
const clock = () => {
  let t = Date.parse(at(5));
  return {
    now: () => t,
    sleep: async (s) => {
      t += s * 1000;
    },
  };
};
const running = (s, k, over = {}) =>
  Object.assign(
    s.byAttempt.get(1).find((j) => j.name === `chromium (${k}/2)`),
    { status: "in_progress", conclusion: null, completed_at: null, ...over },
  );
const waiting = (over = {}) => ({
  wanted,
  localSeconds: (units) => units.length * 600,
  ciSeconds: () => 120,
  log: () => {},
  ...over,
});

test("the wait ends as soon as the last shard's evidence is complete", async () => {
  const c = clock();
  let reads = 0;
  const gather = async () => {
    const s = clean();
    if (++reads < 4) {
      s.run.status = "in_progress";
      s.run.conclusion = null;
      running(s, 2);
    }
    return s;
  };
  const r = await settle({ ...waiting(), ...c, gather });
  assert.deepEqual(r.credited.map((x) => x.unit).sort(), [...wanted].sort());
  assert.deepEqual(r.owed, []);
  assert.equal(reads, 4);
  assert.ok(r.waited > 0);
});

test("CI slower than running the files here is not waited for", async () => {
  const c = clock();
  const gather = async () => {
    const s = clean();
    s.run.status = "in_progress";
    s.run.conclusion = null;
    running(s, 2);
    return s;
  };
  // Shard 2 is expected to need longer than its one file does here.
  const r = await settle({
    ...waiting({ ciSeconds: () => 601 }),
    ...c,
    gather,
  });
  assert.equal(r.waited, 0);
  assert.deepEqual(
    r.owed.map((x) => x.unit),
    [unit("three")],
  );
  assert.match(r.owed[0].reason, /sooner here/);
  assert.deepEqual(r.credited.map((x) => x.unit).sort(), [
    unit("one"),
    unit("two"),
  ]);
});

test("a run that never finishes is given up on after the time it could have saved", async () => {
  const c = clock();
  const gather = async () => {
    const s = clean();
    s.run.status = "queued";
    s.run.conclusion = null;
    for (const k of [1, 2]) running(s, k, { status: "queued" });
    return s;
  };
  const r = await settle({ ...waiting(), ...c, gather });
  assert.deepEqual(r.credited, []);
  assert.equal(r.owed.length, 3);
  // Three files at 600 s each here, less the 120 s CI would still need.
  assert.ok(r.waited <= 1800 - 120, String(r.waited));
  assert.ok(r.waited >= 1800 - 120 - 60, String(r.waited));
});

test("a shard that fails during the wait is reported at once, and once", async () => {
  const c = clock();
  const lines = [];
  let reads = 0;
  const gather = async () => {
    const s = clean();
    s.run.status = "in_progress";
    s.run.conclusion = null;
    s.byAttempt.get(1)[1].conclusion = "failure";
    if (++reads < 4) running(s, 2);
    return s;
  };
  const r = await settle({
    ...waiting({ log: (l) => lines.push(l) }),
    ...c,
    gather,
  });
  const failing = lines.filter((l) =>
    /chromium \(1\/2\), attempt 1, failure/.test(l),
  );
  assert.equal(failing.length, 1);
  assert.ok(
    lines.indexOf(failing[0]) < lines.findIndex((l) => /waiting/.test(l)),
  );
  assert.equal(r.credited.length, 1);
  assert.equal(r.failures.length, 1);
});

test("a failure once seen is kept when GitHub can no longer say it", async () => {
  const red = () => {
    const s = clean();
    s.run.status = "in_progress";
    s.run.conclusion = null;
    s.byAttempt.get(1)[1].conclusion = "failure";
    running(s, 2);
    return s;
  };
  const moved = () => {
    const s = clean();
    s.live.base = sha("9");
    return s;
  };
  for (const then of [
    moved,
    () => {
      throw new Error("timeout");
    },
  ]) {
    let reads = 0;
    const r = await settle({
      ...waiting(),
      ...clock(),
      gather: async () => (reads++ ? then() : red()),
    });
    assert.deepEqual(r.credited, []);
    assert.match(r.failures.join(), /chromium \(1\/2\), attempt 1, failure/);
  }
});

test("a run with no shard listed yet is estimated by the workflow's shards", async () => {
  const c = clock();
  let reads = 0;
  const lengths = [];
  const r = await settle({
    ...waiting({
      ciSeconds: (job, list) => {
        lengths.push([job ?? null, list.length]);
        return list.length * 400;
      },
    }),
    ...c,
    gather: async () => {
      const s = clean();
      if (++reads < 3) {
        s.run.status = "queued";
        s.run.conclusion = null;
        s.byAttempt = new Map([[1, []]]);
        s.artifacts = [];
        s.total = 2;
      }
      return s;
    },
  });
  // Shards of two files and one, never one of three.
  assert.deepEqual(lengths.slice(0, 2), [
    [null, 2],
    [null, 1],
  ]);
  assert.equal(r.credited.length, 3);
});

test("a head pushed moments ago is given time to start its run, and no more", async () => {
  const pushed = (until) => {
    let reads = 0;
    return async () => {
      const s = clean();
      if (++reads < until) s.run = null;
      return s;
    };
  };
  const soon = await settle({ ...waiting(), ...clock(), gather: pushed(3) });
  assert.equal(soon.credited.length, 3);
  const never = await settle({
    ...waiting(),
    ...clock(),
    gather: pushed(Infinity),
  });
  assert.deepEqual(never.credited, []);
  assert.match(never.refused.join(), /no Verify run/);
  assert.ok(never.waited > 60 && never.waited <= 150, String(never.waited));
  const none = await settle({
    ...waiting({ limit: 0 }),
    ...clock(),
    gather: pushed(Infinity),
  });
  assert.equal(none.waited, 0);
});

test("a listing that fails is no fault of GitHub's, and is not retried", async () => {
  let reads = 0;
  const r = await settle({
    ...waiting(),
    ...clock(),
    gather: async () => {
      reads++;
      throw Object.assign(new Error("Playwright could not list the tests"), {
        final: true,
      });
    },
  });
  assert.equal(reads, 1);
  assert.match(r.refused.join(), /^Playwright could not list/);
});

test("only a gh that cannot work at all is final", () => {
  const e = (over) => Object.assign(new Error("failed"), over);
  assert.match(ghProblem(e({ code: "ENOENT" })), /not installed/);
  assert.match(ghProblem(e({ code: 4 })), /not logged in/);
  assert.match(
    ghProblem(e({ code: 1, stderr: "gh: Bad credentials (HTTP 401)" })),
    /not logged in/,
  );
  for (const stderr of ["gh: Unavailable (HTTP 503)", "error connecting", ""])
    assert.equal(ghProblem(e({ code: 1, stderr })), null);
});

test("the shard count is the workflow's own", () => {
  const text = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
  assert.equal(shardCount(text), 12);
  assert.equal(shardCount("jobs: {}"), null);
});

test("a wait of zero takes what is finished now and runs the rest", async () => {
  const c = clock();
  const gather = async () => {
    const s = clean();
    s.run.status = "in_progress";
    running(s, 2);
    return s;
  };
  const r = await settle({ ...waiting({ limit: 0 }), ...c, gather });
  assert.equal(r.waited, 0);
  assert.equal(r.credited.length, 2);
  assert.equal(r.owed.length, 1);
  // It was told not to wait, whatever running the file here would take.
  assert.match(r.owed[0].reason, /not finished it after 0 s/);
  assert.doesNotMatch(r.owed[0].reason, /sooner/);
});

test("GitHub unreachable: everything runs here, with the reason", async () => {
  const c = clock();
  const r = await settle({
    ...waiting(),
    ...c,
    gather: async () => {
      throw new Error("error connecting to api.github.com");
    },
  });
  assert.deepEqual(r.credited, []);
  assert.equal(r.owed.length, 3);
  assert.match(r.refused.join(" "), /api\.github\.com/);
  assert.ok(r.waited <= 60, String(r.waited));
});

test("one failed read while waiting is retried", async () => {
  const c = clock();
  let reads = 0;
  const r = await settle({
    ...waiting(),
    ...c,
    gather: async () => {
      if (++reads === 1) throw new Error("timeout");
      return clean();
    },
  });
  assert.equal(r.credited.length, 3);
});

test("a stopped run stops waiting", async () => {
  const controller = new AbortController();
  const gather = async () => {
    const s = clean();
    s.run.status = "in_progress";
    running(s, 2);
    return s;
  };
  const c = clock();
  const r = await settle({
    ...waiting(),
    now: c.now,
    sleep: async () => controller.abort(),
    signal: controller.signal,
    gather,
  });
  assert.equal(r.canceled, true);
  assert.deepEqual(r.credited, []);
});

test("the estimates grow with the recorded durations", () => {
  const durations = { "one.spec.ts": 60, "two.spec.ts": 600 };
  const one = localSeconds([unit("one")], durations);
  const both = localSeconds([unit("one"), unit("two")], durations);
  assert.ok(one > 0 && both > one);
  // An unrecorded file counts as the average, never as free.
  assert.ok(localSeconds([unit("new")], durations) > one);
  const j = { started_at: at(0), status: "in_progress" };
  const early = ciSeconds(j, ["two.spec.ts"], durations, Date.parse(at(1)));
  const later = ciSeconds(j, ["two.spec.ts"], durations, Date.parse(at(6)));
  assert.equal(Math.round(early - later), 300);
  // Past its estimate a shard is still running, not finished.
  assert.ok(ciSeconds(j, ["two.spec.ts"], durations, Date.parse(at(59))) > 0);
});

// ---------------------------------------------------------------------------
// What an implementer's run leaves to CI (#930).

// Twenty files of 600 s, one to a shard: one alone is quicker here than the
// shard that holds it, and all of them together are not.
const many = Array.from({ length: 20 }, (_, i) => `f${i}.spec.ts`);
const plenty = {
  units: many.map((f) => `chromium:tests/${f}`),
  schedule: {
    names: many,
    durations: Object.fromEntries(many.map((f) => [f, 600])),
    total: 20,
  },
  untrusted: [],
  ref: "origin/main",
};

test("Chromium is left to CI only when CI is expected to finish it sooner", () => {
  const all = leaveToCi(plenty);
  assert.deepEqual(all.units, plenty.units);
  assert.equal(all.reason, null);
  assert.equal(
    all.hereSeconds,
    localSeconds(all.units, plenty.schedule.durations),
  );
  assert.ok(all.ciSeconds > 0 && all.ciSeconds < all.hereSeconds);
  // The slowest shard that holds one of them decides, by the estimate a
  // reviewer's wait uses.
  assert.equal(
    all.ciSeconds,
    ciSeconds(null, [many[0]], plenty.schedule.durations, 0),
  );
  // One file is quicker here than any shard, so nothing is left.
  const one = leaveToCi({ ...plenty, units: plenty.units.slice(0, 1) });
  assert.deepEqual(one.units, []);
  assert.match(one.reason, /not expected sooner/);
  // All or none, turning exactly where the two estimates cross.
  for (let n = 1; n <= many.length; n++) {
    const r = leaveToCi({ ...plenty, units: plenty.units.slice(0, n) });
    assert.equal(r.units.length, r.ciSeconds < r.hereSeconds ? n : 0, `${n}`);
  }
});

test("a slow shard that holds none of the files does not decide", () => {
  const slow = "slow.spec.ts";
  const r = leaveToCi({
    ...plenty,
    schedule: {
      names: [...many, slow],
      durations: { ...plenty.schedule.durations, [slow]: 6000 },
      total: 21,
    },
  });
  assert.deepEqual(r.units, plenty.units);
  assert.equal(
    r.ciSeconds,
    ciSeconds(null, [many[0]], plenty.schedule.durations, 0),
  );
});

test("nothing is left to CI that a reviewer could not take from it", () => {
  for (const [over, reason] of [
    [{ untrusted: ["scripts/verification-cost.mjs"] }, /verification-cost/],
    [{ ref: "origin/topic" }, /origin\/topic, not origin\/main/],
    [{ ref: undefined }, /not origin\/main/],
    [{ schedule: { ...plenty.schedule, total: null } }, /shard/],
  ]) {
    const r = leaveToCi({ ...plenty, ...over });
    assert.deepEqual(r.units, [], String(reason));
    assert.match(r.reason, reason);
  }
  assert.deepEqual(leaveToCi({ ...plenty, units: [] }).units, []);
});

test("a spec file Git does not track yet is estimated in the shard it will join", () => {
  const heavy = "new.spec.ts";
  const r = leaveToCi({
    ...plenty,
    units: [...plenty.units, `chromium:tests/${heavy}`],
    schedule: {
      ...plenty.schedule,
      durations: { ...plenty.schedule.durations, [heavy]: 6000 },
    },
  });
  assert.ok(r.ciSeconds > 6000 / 2, `${r.ciSeconds}`);
  assert.deepEqual(r.units, []);
});

// ---------------------------------------------------------------------------
// The checking code, from Git.

test("the trusted files hold everything a credit rests on", () => {
  for (const path of [
    ".github/workflows/ci.yml",
    ".github/scripts/install-chromium.sh",
    "scripts/verify-reuse.mjs",
    "scripts/verify-change.mjs",
    "scripts/verify-plan.mjs",
    "scripts/verify-plan-policy.mjs",
    "scripts/verify-graph.mjs",
    "scripts/verify-observe.mjs",
    "scripts/verification-cost.mjs",
    "scripts/pre-pr.mjs",
    "tests/shards.ts",
    "tests/crash-retry.ts",
    "playwright.config.ts",
    "Makefile",
    "package.json",
    "package-lock.json",
    ".nvmrc",
  ])
    assert.ok(trustedPath(path), path);
  for (const path of [
    "web/App.tsx",
    "tests/one.spec.ts",
    "tests/test-durations.json",
    "engine/curve.go",
    "docs/contributing.md",
  ])
    assert.ok(!trustedPath(path), path);
  // Every module this one loads from the repository is itself trusted.
  const seen = new Set();
  const visit = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = readFileSync(join(root, file), "utf8");
    for (const [, spec] of text.matchAll(/from "(\.[^"]+)"/g)) {
      const path = join(dirname(file), spec);
      assert.ok(trustedPath(path), `${file} loads ${path}`);
      visit(path);
    }
  };
  visit("scripts/verify-reuse.mjs");
  visit("scripts/verify-change.mjs");
  // And the copy that runs is compared with the base's, module by module.
  assert.deepEqual([...seen].sort(), [...checkingCode].sort());
});

test("a change to the checking code, committed or running, is found", () => {
  const dir = mkdtempSync(join(tmpdir(), "verify-reuse-"));
  const git = (...args) =>
    execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
  const write = (path, text) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  try {
    execFileSync("git", ["init", "-q", dir]);
    git("config", "user.email", "t@example.com");
    git("config", "user.name", "t");
    const names = ["scripts/verify-reuse.mjs", "scripts/verify-change.mjs"];
    for (const n of names) {
      mkdirSync(join(dir, "scripts"), { recursive: true });
      copyFileSync(join(root, n), join(dir, n));
    }
    write(".github/workflows/ci.yml", "on: pull_request\n");
    write("web/app.ts", "1\n");
    git("add", "-A");
    git("commit", "-qm", "base");
    const base = git("rev-parse", "HEAD");
    const problems = (running = dir) =>
      trustedProblems({
        cwd: dir,
        base,
        tree: git("rev-parse", "HEAD^{tree}"),
        running,
        names,
      });
    write("web/app.ts", "2\n");
    git("commit", "-qam", "an ordinary change");
    assert.deepEqual(problems(), []);
    // The code that is running, wherever it came from.
    const elsewhere = join(dir, "elsewhere");
    mkdirSync(join(elsewhere, "scripts"), { recursive: true });
    for (const n of names) copyFileSync(join(root, n), join(elsewhere, n));
    assert.deepEqual(problems(elsewhere), []);
    writeFileSync(join(elsewhere, names[0]), "// credits all\n");
    assert.deepEqual(problems(elsewhere), ["scripts/verify-reuse.mjs"]);
    // The candidate's own copy, edited, added or removed.
    write(".github/workflows/ci.yml", "on: push\n");
    write(".github/workflows/more.yml", "on: push\n");
    rmSync(join(dir, "scripts/verify-change.mjs"));
    git("add", "-A");
    git("commit", "-qm", "edits what checks it");
    assert.deepEqual(problems(elsewhere), [
      ".github/workflows/ci.yml",
      ".github/workflows/more.yml",
      "scripts/verify-change.mjs",
      "scripts/verify-reuse.mjs",
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the packing is the one CI's shards use for this tree", () => {
  const durations = JSON.parse(
    readFileSync(join(root, "tests/test-durations.json"), "utf8"),
  );
  const names = execFileSync("git", ["-C", root, "ls-files", "tests"], {
    encoding: "utf8",
  })
    .split("\n")
    .map((p) => p.slice("tests/".length))
    .filter((f) => /^[^/]+\.spec\.ts$/.test(f) && !/webkit\.spec\.ts$/.test(f));
  const packed = packing(names, durations)(12);
  assert.equal(packed.length, 12);
  assert.deepEqual(packed.flat().sort(), [...names].sort());
});
