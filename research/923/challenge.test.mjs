// Tries to break an early or transferred CI run, against the shipped rule
// and runner with nothing reimplemented. Each case starts from evidence that
// proves everything (#916's handoff, run 50929652306) or from a real failed
// or slow run, spoils one thing, and checks which work returns here.
//   node --test research/923/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assess,
  asOf,
  localSeconds,
  reader,
  settle,
} from "../../scripts/verify-reuse.mjs";
import { workingTree } from "../../scripts/pre-pr.mjs";
import {
  route,
  runChange,
  stagesFor,
  verifyChange,
} from "../../scripts/verify-change.mjs";
import { effectiveUnits, makePlan, widen } from "../../scripts/verify-plan.mjs";
import { load } from "./capture.mjs";

const root = join(import.meta.dirname, "../..");
const HANDOFF = 50929652306; // #916, 420a775a
const CORRECTION = 50933213666; // #916, a2a50dea
const RERUN = 50898070238; // #913, failed, then passed on a rerun
const count = (s) =>
  [...assess(s.state, s.wanted).units.values()].filter(
    (u) => u.state === "credited",
  ).length;
const reasons = (s) => [
  ...new Set(
    [...assess(s.state, s.wanted).units.values()]
      .map((u) => u.reason)
      .filter(Boolean),
  ),
];
const spoil = (id, f) => {
  const s = load(id);
  f(s.state, s);
  return s;
};
const refusedAll = (id, f, why) => {
  const s = spoil(id, f);
  assert.equal(count(s), 0);
  assert.match(reasons(s).join("\n"), why);
};

test("control: the handoff's own run proves all 250 files, and the correction's its own", () => {
  assert.equal(count(load(HANDOFF)), 250);
  assert.equal(count(load(CORRECTION)), 250);
});

test("a draft proves as much as a ready pull request, and marking it ready starts no run", async () => {
  const s = load(HANDOFF);
  const { candidate, live, run } = s.state;
  const answer = (path) => {
    if (/branches\/main$/.test(path)) return { commit: { sha: live.base } };
    if (/\/pulls\?/.test(path))
      return live.pulls.map((p) => ({
        number: p.number,
        state: "open",
        draft: true,
        head: { sha: p.head, repo: { full_name: p.headRepo } },
        base: { ref: "main" },
      }));
    if (/workflows\/ci.yml\/runs/.test(path))
      return {
        workflow_runs: [
          {
            id: run.id,
            run_number: 1,
            run_attempt: 1,
            event: "pull_request",
            path: run.path,
            head_sha: run.headSha,
            head_repository: { full_name: run.headRepo },
            status: "queued",
            conclusion: null,
          },
        ],
      };
    throw new Error(path);
  };
  const r = reader({
    repo: candidate.repository,
    candidate: () => candidate,
    listing: () => s.state.listing,
    packed: s.state.packed,
    api: async (p) => answer(p),
  });
  assert.deepEqual(await r.refusal(), []);
  const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
  // No `types`, so opened, synchronize and reopened: not ready_for_review.
  assert.match(ci, /\n {2}pull_request:\n {2}workflow_dispatch:/);
  assert.doesNotMatch(ci, /\.draft/);
});

test("a rerun that passes does not clear the shard that failed", () => {
  const s = load(RERUN);
  assert.equal(s.info.conclusion, "success");
  assert.equal(count(s), 229);
  assert.match(reasons(s).join(), /a rerun does not clear/);
});

test("a superseding push ends the old head's evidence, finished or canceled", () => {
  const next = "f".repeat(40);
  refusedAll(
    HANDOFF,
    (st) => (st.live.pulls[0].head = next),
    /no open pull request/,
  );
  refusedAll(HANDOFF, (st) => (st.run.conclusion = "cancelled"), /canceled/);
  // The correction's tree gets nothing from the handoff's green run.
  const fix = load(CORRECTION).state.candidate;
  refusedAll(
    HANDOFF,
    (st) => (st.candidate.tree = fix.tree),
    /another tested tree|it tested tree/,
  );
});

test("a moved base takes every credit, before or after it is fetched", () => {
  const moved = "e".repeat(40);
  refusedAll(HANDOFF, (st) => (st.live.base = moved), /fetch and integrate/);
  refusedAll(
    HANDOFF,
    (st) => (st.candidate.base.commit = moved),
    /main has moved/,
  );
});

test("a tested merge that is not this head on this base proves nothing", () => {
  for (const [f, why] of [
    [(c) => (c.tree = "d".repeat(40)), /it tested tree/],
    [(c) => (c.parents[0] = "d".repeat(40)), /another base/],
    [(c) => (c.parents[1] = "d".repeat(40)), /another head/],
  ])
    refusedAll(HANDOFF, (st) => st.commits.forEach(f), why);
});

test("missing, expired or misattributed shard evidence returns that shard here and no other", () => {
  const of = (st) =>
    st.artifacts.find((a) => a.name === "chromium-test-timings-3");
  const third = load(HANDOFF).state.packed(12)[2].length;
  for (const f of [
    (st) => (st.artifacts = st.artifacts.filter((a) => a !== of(st))),
    (st) => (of(st).expired = true),
    (st) => st.reports.set(of(st).id, { error: "its digest does not match" }),
    (st) =>
      (st.reports.get(of(st).id).json.config.metadata.ci.buildHref =
        "https://github.com/x/actions/runs/1"),
  ])
    assert.equal(count(spoil(HANDOFF, f)), 250 - third);
});

test("another platform, browser version or settings is not this environment", () => {
  refusedAll(
    HANDOFF,
    (st) => st.byAttempt.get(1).forEach((j) => (j.labels = ["macos-latest"])),
    /did not run on ubuntu-latest/,
  );
  refusedAll(
    HANDOFF,
    (st) =>
      st.reports.forEach(
        (r) => (r.json.config = { ...r.json.config, version: "1.0.0" }),
      ),
    /it ran Playwright 1\.0\.0/,
  );
});

test("a skipped or runnerless WebKit job neither proves WebKit nor costs Chromium its proof", () => {
  const s = spoil(
    HANDOFF,
    (st) =>
      (st.byAttempt.get(1).find((j) => j.name === "webkit").conclusion =
        "skipped"),
  );
  assert.equal(count(s), 250);
  const a = assess(s.state, ["webkit:tests/webkit.spec.ts"]);
  assert.equal(a.units.get("webkit:tests/webkit.spec.ts").state, "local");
});

test("untrusted evidence: a fork, a push run or a pull request that edits the checking code", () => {
  refusedAll(
    HANDOFF,
    (st) => (st.live.pulls[0].headRepo = "someone/fork"),
    /fork/,
  );
  refusedAll(
    HANDOFF,
    (st) => (st.run.event = "workflow_dispatch"),
    /started by workflow_dispatch/,
  );
  refusedAll(
    HANDOFF,
    (st) => (st.candidate.untrusted = ["scripts/verify-reuse.mjs"]),
    /not the base's/,
  );
});

test("a skip, a retry or a dropped case hidden in a green shard returns its file here", () => {
  const first = (st) => {
    let found;
    const walk = (x) => {
      for (const t of x.specs ?? []) found ??= { x, t };
      (x.suites ?? []).forEach(walk);
    };
    [...st.reports.values()][0].json.suites.forEach(walk);
    return found;
  };
  // The listing shares the report's objects, so spoil a copy.
  const separate = (st) => (st.listing = structuredClone(st.listing));
  for (const f of [
    ({ t }) => (t.tests[0].status = "skipped"),
    ({ t }) => (
      (t.tests[0].status = "flaky"),
      t.tests[0].results.push({ status: "passed", retry: 1 })
    ),
    ({ x, t }) => (x.specs = x.specs.filter((o) => o !== t)),
  ])
    assert.equal(
      count(spoil(HANDOFF, (st) => (separate(st), f(first(st))))),
      249,
    );
});

test("CI that cannot be read: three tries, then everything here", async () => {
  const s = load(HANDOFF);
  let tries = 0;
  const r = await settle({
    gather: async () => (
      tries++,
      Promise.reject(
        Object.assign(new Error("HTTP 503"), { stderr: "HTTP 503" }),
      )
    ),
    wanted: s.wanted,
    localSeconds: (u) => localSeconds(u, s.durations),
    ciSeconds: () => 60,
    sleep: async () => {},
  });
  assert.equal(tries, 3);
  assert.equal(r.owed.length, 250);
});

test("a second look after the clock moves on gives no credit it could not give at the time", () => {
  const s = load(HANDOFF);
  const start = Math.min(
    ...s.state.byAttempt.get(1).map((j) => Date.parse(j.created_at)),
  );
  const at = (m) =>
    [
      ...assess(asOf(s.state, start + m * 60000), s.wanted).units.values(),
    ].filter((u) => u.state === "credited").length;
  assert.equal(at(5), 0);
  assert.ok(at(17) > 0 && at(17) < 250);
  assert.equal(at(21), 250);
});

// ---------------------------------------------------------------------------
// The handoff, on #869's plan under the policy in force: a broad product
// change on the affected route.

const plan = (() => {
  let p;
  return () =>
    (p ??= makePlan({ cwd: root, base: "20d31747^", head: "20d31747" }));
})();
const chromiumOf = (stages) =>
  stages.after.flatMap((s) => s.units).filter((u) => u.startsWith("chromium:"));

test("a reviewer's plan already owes every Chromium file an implementer would leave to CI", () => {
  const p = plan();
  assert.equal(route(p).kind, "affected");
  const owed = [...effectiveUnits(p)].filter((u) => u.startsWith("chromium:"));
  assert.ok(owed.length > 200);
  const reviewer = stagesFor(p, {
    darwin: true,
    parallel: true,
    reportDir: "r",
    reuse: true,
  });
  assert.deepEqual(
    owed.filter((u) => !chromiumOf(reviewer).includes(u)),
    [],
  );
});

test("the gallery check and a file widened by hand never leave this machine", () => {
  const unit = "chromium:tests/relief.spec.ts";
  const p = widen(plan(), {
    unit,
    reason: "shared risk",
    role: "reviewer",
    at: "2026-12-22T00:00:00Z",
  });
  const s = stagesFor(p, {
    darwin: true,
    parallel: true,
    reportDir: "r",
    reuse: true,
  });
  const ci = s.after.find((x) => x.fromCi).units;
  const here = s.after.find((x) => x.name === "test-browser");
  assert.ok(!ci.includes(unit) && here.units.includes(unit));
  assert.ok(!ci.includes("chromium:tests/gallery.spec.ts"));
  assert.ok(
    [...here.units, ...here.extra].includes("chromium:tests/gallery.spec.ts"),
  );
});

test("a drawing that regeneration changes ends the run before CI is asked, so an early draft proves nothing for it", async () => {
  const stages = stagesFor(plan(), {
    darwin: true,
    parallel: true,
    reportDir: "r",
    reuse: true,
  });
  let asked = 0;
  let drawn = 0;
  const seen = (s) => ({
    suites: [...s.units, ...(s.extra ?? [])].map((u) => ({
      file: u.replace(/^\w+:tests\//, ""),
      specs: [{ tests: [{ projectName: s.browser, status: "expected" }] }],
    })),
  });
  const r = await runChange({
    stages: { ...stages, go: null },
    run: async (s) => (s.name === "thumbnails" && drawn++, true),
    now: () => 0,
    digest: () => String(drawn),
    dirty: () => (drawn ? " M web/examples/x.webp\n" : ""),
    changedSince: () => [],
    readReport: seen,
    readGo: () => null,
    log: () => {},
    settle: async () => (
      asked++,
      {
        credited: [],
        owed: [],
        refused: [],
        failures: [],
        run: null,
        waited: 0,
        canceled: false,
      }
    ),
  });
  assert.equal(r.ok, false);
  assert.equal(r.failed, "gallery");
  assert.equal(asked, 0);
});

test("today an implementer's run asks CI nothing", () => {
  const src = execFileSync(
    "git",
    ["show", "fde8975d:scripts/verify-change.mjs"],
    { cwd: root, encoding: "utf8" },
  );
  assert.match(src, /if \(opts\.role === "reviewer"\) \{\n {4}const units/);
});

test("closing and reopening a draft mid-run costs its canceled shards their proof for good", () => {
  const s = spoil(HANDOFF, (st) => {
    st.others = [
      {
        ...st.byAttempt.get(1).find((j) => j.name === "chromium (3/12)"),
        conclusion: "cancelled",
        run: 1,
        attempt: 1,
      },
    ];
  });
  assert.equal(count(s), 250 - s.state.packed(12)[2].length);
});

test("before a merge, only a reviewer's record of exactly this tree counts", async () => {
  const dir = mkdtempSync(join(tmpdir(), "recheck-"));
  try {
    const lines = [];
    const records = join(dir, "verify-change");
    mkdirSync(records);
    const tree = workingTree((args, env) =>
      execFileSync("git", args, { cwd: root, encoding: "utf8", env }),
    );
    const record = {
      schema: "tangent-garden/verify-change-record",
      role: "implementer",
      ok: true,
      candidate: { tree },
    };
    const ask = async (r) => {
      writeFileSync(join(records, "a.json"), JSON.stringify(r));
      return verifyChange({
        argv: ["--recheck"],
        cwd: root,
        env: { ...process.env, VERIFICATION_DIR: dir },
        log: (l) => lines.push(l),
        evidence: () => assert.fail("CI is not asked"),
      });
    };
    assert.equal((await ask(record)).code, 1);
    assert.match(lines.at(-1), /only an implementer's/);
    const other = { tree: "0".repeat(40) };
    assert.equal(
      (await ask({ ...record, role: "reviewer", candidate: other })).code,
      1,
    );
    assert.match(lines.at(-1), /no reviewer's record/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
