// What verification costs and where the wait goes (#878): the model behind
// `make verification-report` and `make schedule-report`. Everything here is
// a pure function of GitHub's REST API objects (runs, jobs and their steps,
// artifacts), the timing artifacts CI uploads, and local pre-PR records,
// so small offline fixtures test it (scripts/verification-cost.test.mjs).
// scripts/verification-report.mjs fetches the inputs, read-only.
//
// Units are seconds unless a name says minutes; times are ISO strings.
// Attribution the inputs cannot establish is null or "unknown", never 0:
// a job with no steps has no known phases, an expired artifact has no
// known tests. docs/contributing.md, Verification cost, describes the
// report and when to act on it.
import {
  packShards as packFiles,
  shardSeconds as fileShardSeconds,
} from "../tests/shards.ts";
import { averageRuns } from "./go-race-durations.mjs";
import {
  ciCores,
  estimator,
  nativeEstimator,
  packShards as packTargets,
  planFromGuard,
  shardSeconds as goShardSeconds,
} from "./go-race.mjs";
import { meanDurations } from "./test-durations.mjs";

export const reportSchema = "tangent-garden/verification-report";
export const summarySchema = "tangent-garden/verification-summary";
export const schemaVersion = 1;

const ms = (iso) => Date.parse(iso);
const between = (a, b) => (ms(b) - ms(a)) / 1000;
const round = (s) => (s === null ? null : Math.round(s * 100) / 100);
const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// A job's kind and shard from its name in .github/workflows/ci.yml.
export function jobKind(name) {
  const shard = /^(chromium|go) \((\d+)\/(\d+)\)$/.exec(name);
  if (shard)
    return {
      kind: shard[1],
      shard: Number(shard[2]),
      shards: Number(shard[3]),
    };
  const known = [
    "changes",
    "observe",
    "check",
    "webkit",
    "verify",
    "reuse",
    "deploy",
    "smoke",
    "alert",
  ];
  return { kind: known.includes(name) ? name : "other" };
}

// What a step does: runner setup, package installation, the build, the
// tests (for a Go shard, its native or race pass), uploads, teardown, or
// other for a step no rule knows.
export function stepPhase(kind, name) {
  // test-go-cover is the native step's name in runs before #887.
  if (kind === "go" && /^Run make test-go-(native|cover)\b/.test(name))
    return "native";
  if (kind === "go" && /^Run make test-go-race\b/.test(name)) return "race";
  if (
    (kind === "chromium" || kind === "smoke") &&
    /^Run npx playwright test\b/.test(name)
  )
    return "tests";
  if (kind === "webkit" && /^Run make test-webkit\b/.test(name)) return "tests";
  if (kind === "check" && /^Run make check\b/.test(name)) return "tests";
  if (
    /^Install |^Run make install$|^Run npm ci$|^Run npx playwright install\b|^Run brew install\b/.test(
      name,
    )
  )
    return "install";
  if (/^Run make build$/.test(name)) return "build";
  if (/(upload|download)-artifact@/.test(name)) return "upload";
  if (/^Post |^Complete job$/.test(name)) return "teardown";
  if (
    /^Set up job$|actions\/(checkout|setup-[a-z]+|cache)(\/restore)?@|^Run playwright=\$\(|^Run actions\/cache/.test(
      name,
    )
  )
    return "setup";
  return "other";
}

const phaseNames = [
  "setup",
  "install",
  "build",
  "tests",
  "upload",
  "teardown",
  "other",
];
// Steps' phases: Go's two passes both count as tests, and are kept apart.
function phases(kind, steps) {
  if (!steps?.length) return { phases: null, passes: null };
  const out = Object.fromEntries(phaseNames.map((p) => [p, 0]));
  const passes = {};
  for (const s of steps) {
    if (!s.started_at || !s.completed_at) continue;
    const phase = stepPhase(kind, s.name);
    const seconds = Math.max(0, between(s.started_at, s.completed_at));
    if (phase === "native" || phase === "race") {
      passes[phase] = (passes[phase] ?? 0) + seconds;
      out.tests += seconds;
    } else out[phase] += seconds;
  }
  for (const p of phaseNames) out[p] = round(out[p]);
  return {
    phases: out,
    passes: Object.keys(passes).length
      ? Object.fromEntries(
          Object.entries(passes).map(([k, v]) => [k, round(v)]),
        )
      : null,
  };
}

// Job and step limits in minutes, from the workflow: { chromium: 28,
// "go:race": 19, ... }. A run from an older revision may have had others.
export function workflowLimits(text) {
  const limits = {};
  const body = text.slice(text.search(/^jobs:\n/m));
  for (const block of body.split(/^(?=  [\w-]+:\n)/m).slice(1)) {
    const name = /^  ([\w-]+):/.exec(block)[1];
    const kind =
      name === "race" ? "go" : name === "browser" ? "chromium" : name;
    const job = /^    timeout-minutes: (\d+)$/m.exec(block);
    if (job) limits[kind] = Number(job[1]);
    for (const m of block.matchAll(
      /^      - (?:name: (.+)|run: (.+))\n(?:        .*\n)*?        timeout-minutes: (\d+)$/gm,
    )) {
      const step = m[1] ? m[1] : `Run ${m[2]}`;
      const phase = stepPhase(kind, step);
      limits[`${kind}:${phase === "other" ? step : phase}`] = Number(m[3]);
    }
  }
  return limits;
}

const aggregateKinds = new Set(["verify", "deploy", "smoke", "alert", "reuse"]);
const nearLimit = (seconds, minutes) =>
  minutes !== undefined && seconds !== null && seconds >= minutes * 60 - 15;

// Why a job did not succeed. Actionable failures are the change's to fix:
// a failing test or build, or a limit reached. Install, service and runner
// failures are infrastructure; a canceled job is superseded or stopped.
function failureOf(job, normalized, limits, runCreated, runCancelled = false) {
  if (!["failure", "cancelled", "timed_out"].includes(job.conclusion))
    return null;
  if (aggregateKinds.has(normalized.kind)) return null;
  const base = {
    job: job.name,
    at: round(between(runCreated, job.completed_at)),
  };
  const steps = job.steps ?? [];
  const timedStep = steps.find((s) =>
    nearLimit(
      s.started_at && s.completed_at
        ? between(s.started_at, s.completed_at)
        : null,
      limits[`${normalized.kind}:${stepPhase(normalized.kind, s.name)}`],
    ),
  );
  if (nearLimit(normalized.seconds, limits[normalized.kind]) || timedStep)
    return {
      ...base,
      class: "timeout",
      step: timedStep?.name ?? null,
      actionable: true,
    };
  // No runner and no steps: never acquired (GitHub cancels a job no
  // runner takes in time) or lost, unless a newer head canceled the run.
  if ((!steps.length || !job.runner_name) && !runCancelled)
    return { ...base, class: "runner", step: null, actionable: false };
  if (job.conclusion === "cancelled" || runCancelled)
    return { ...base, class: "cancelled", step: null, actionable: false };
  const failed = steps.find((s) => s.conclusion === "failure");
  if (!failed)
    return { ...base, class: "unknown", step: null, actionable: false };
  const phase = stepPhase(normalized.kind, failed.name);
  const cls =
    phase === "tests" || phase === "native" || phase === "race"
      ? "tests"
      : phase === "build"
        ? "build"
        : phase === "install"
          ? "install"
          : phase === "setup" || phase === "upload" || phase === "teardown"
            ? "service"
            : "unknown";
  return {
    job: base.job,
    class: cls,
    step: failed.name,
    at: base.at,
    actionable: cls === "tests" || cls === "build",
  };
}

// Why one job did not succeed, by the classes above, or null when it did:
// for a reader that has a job but no run summary (scripts/verify-observe.mjs).
export function jobFailure(job, { limits = {}, runCreated } = {}) {
  return failureOf(
    job,
    normalizeJob(job),
    limits,
    runCreated ?? job.created_at ?? job.started_at,
  );
}

// A job no runner took (no runner name, no steps) spent its whole span
// waiting: queue, and no runner time.
function normalizeJob(job) {
  const { kind, shard = null } = jobKind(job.name);
  const { phases: p, passes } = phases(kind, job.steps);
  const unacquired = !job.runner_name && !job.steps?.length;
  const started = unacquired
    ? (job.completed_at ?? null)
    : (job.started_at ?? null);
  const completed = job.completed_at ?? null;
  return {
    name: job.name,
    kind,
    shard,
    conclusion: job.conclusion ?? null,
    runner: job.runner_name || null,
    created: job.created_at,
    started,
    completed,
    queue: started
      ? round(Math.max(0, between(job.created_at, started)))
      : null,
    seconds:
      started && completed
        ? round(Math.max(0, between(started, completed)))
        : null,
    phases: p,
    passes,
  };
}

// A rerun attempt lists every job again; one it carried over keeps the
// earlier attempt's times, so it ended before this attempt created it.
const carriedOver = (job) =>
  job.completed_at &&
  job.created_at &&
  ms(job.completed_at) < ms(job.created_at);

// One run: each attempt's jobs, elapsed and aggregate times, and failures.
// `limits` (workflowLimits) lets a job that reached its limit count as a
// timeout; without it such a job is only canceled or failed.
export function summarizeRun({ run, attempts, limits = {} }) {
  const out = [];
  // GitHub can say a run is in progress before its jobs list shows
  // anything unfinished; until the run completes, its latest attempt is
  // pending, whatever its visible jobs say.
  const latestAttempt = Math.max(
    run.run_attempt ?? 1,
    ...attempts.map((a) => a.attempt),
  );
  const unfinishedRun = Boolean(run.status) && run.status !== "completed";
  for (const { attempt, jobs } of [...attempts].sort(
    (a, b) => a.attempt - b.attempt,
  )) {
    const carried = attempt > 1 ? jobs.filter(carriedOver) : [];
    // The `observe` job (#879) collects evidence after the tests and can
    // fail without failing the run: it stays out of every measure of
    // verification, and its runner seconds are reported apart.
    const isObserve = (j) => jobKind(j.name).kind === "observe";
    const observation = jobs.filter(
      (j) => !carried.includes(j) && isObserve(j) && j.started_at,
    );
    const own = jobs.filter((j) => !carried.includes(j) && !isObserve(j));
    const skipped = own
      .filter((j) => j.conclusion === "skipped")
      .map((j) => j.name);
    // A job not yet done (queued or running) leaves the attempt pending:
    // no completion, no verdict, nothing for the completed statistics.
    const unfinished = own.filter(
      (j) =>
        j.conclusion !== "skipped" &&
        (j.status !== "completed" || !j.completed_at),
    );
    const executed = own.filter(
      (j) =>
        j.conclusion !== "skipped" && j.started_at && !unfinished.includes(j),
    );
    const normalized = executed.map(normalizeJob);
    const failures = executed
      .map((j, i) =>
        failureOf(
          j,
          normalized[i],
          limits,
          run.created_at,
          run.conclusion === "cancelled",
        ),
      )
      .filter(Boolean)
      .sort((a, b) => a.at - b.at || order(a.job, b.job));
    const pending =
      unfinished.length > 0 || (unfinishedRun && attempt === latestAttempt);
    const created = [...normalized, ...unfinished.map(normalizeJob)].map((j) =>
      ms(j.created),
    );
    const first = created.length ? Math.min(...created) : null;
    const last =
      normalized.length && !pending
        ? Math.max(...normalized.map((j) => ms(j.completed)))
        : null;
    const testJobs = normalized.filter(
      (j) => !aggregateKinds.has(j.kind) && j.completed,
    );
    const lastJob = testJobs.length
      ? testJobs.reduce((a, b) => (ms(b.completed) > ms(a.completed) ? b : a))
          .name
      : null;
    const verify = normalized.find((j) => j.kind === "verify");
    const conclusion = pending
      ? null
      : (verify?.conclusion ??
        (failures.some((f) => f.class !== "cancelled")
          ? "failure"
          : failures.length ||
              normalized.some((j) => j.conclusion === "cancelled")
            ? "cancelled"
            : normalized.length
              ? "success"
              : null));
    const sum = (f) => round(normalized.reduce((s, j) => s + (f(j) ?? 0), 0));
    out.push({
      attempt,
      status: pending ? "pending" : "completed",
      pending: unfinished.map((j) => j.name),
      created: first === null ? null : new Date(first).toISOString(),
      completed: last === null ? null : new Date(last).toISOString(),
      elapsed:
        first === null || last === null ? null : round((last - first) / 1000),
      runnerSeconds: sum((j) => j.seconds),
      queueSeconds: sum((j) => j.queue),
      testSeconds: sum((j) => j.phases?.tests),
      observeSeconds: observation.length
        ? round(
            observation
              .map(normalizeJob)
              .reduce((t, j) => t + (j.seconds ?? 0), 0),
          )
        : null,
      unknownPhases: normalized
        .filter((j) => j.phases === null)
        .map((j) => j.name),
      lastJob,
      conclusion,
      // The required check's own verdict: positive evidence of a pass.
      verify: pending ? null : (verify?.conclusion ?? null),
      carried: carried.length,
      skipped,
      jobs: normalized,
      failures,
    });
  }
  const actionable = out.flatMap((a) =>
    a.failures.filter((f) => f.actionable).map((f) => f.at),
  );
  return {
    id: run.id,
    number: run.run_number ?? null,
    event: run.event,
    branch: run.head_branch ?? null,
    headSha: run.head_sha,
    pr: run.pull_requests?.[0]?.number ?? null,
    created: run.created_at,
    status: run.status ?? null,
    conclusion: run.conclusion ?? null,
    // The head's tree, and the tree the run tested (its merge with main for
    // a pull request), filled in from the commit and the build artifact.
    trees: { head: null, tested: null, evidence: "none" },
    attempts: out,
    firstActionableFailure: actionable.length ? Math.min(...actionable) : null,
  };
}

// A run's spans, one per attempt, and its jobs' waiting and running spans.
const spans = (summary) =>
  summary.attempts
    .filter((a) => a.created && a.completed)
    .map((a) => [ms(a.created), ms(a.completed)]);
const jobSpans = (summary) =>
  summary.attempts.flatMap((a) =>
    a.jobs
      .filter((j) => j.completed)
      .map((j) => [ms(j.created), ms(j.completed)]),
  );

function union(intervals) {
  const sorted = intervals
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  const merged = [];
  for (const [a, b] of sorted)
    if (merged.length && a <= merged.at(-1)[1])
      merged.at(-1)[1] = Math.max(merged.at(-1)[1], b);
    else merged.push([a, b]);
  return merged;
}
const length = (intervals) =>
  union(intervals).reduce((s, [a, b]) => s + (b - a), 0) / 1000;
const clip = (intervals, [from, to]) =>
  intervals
    .map(([a, b]) => [Math.max(a, from), Math.min(b, to)])
    .filter(([a, b]) => b > a);

// For each run, whether other runs had jobs waiting or running during its
// span, which ones, and the most such jobs at once. Runners are shared
// with the account's other repositories, which this cannot see.
export function overlap(summaries) {
  const result = new Map();
  for (const r of summaries) {
    const mine = spans(r);
    const others = [];
    const runs = new Set();
    for (const o of summaries) {
      if (o.id === r.id) continue;
      for (const s of jobSpans(o))
        for (const span of mine)
          if (s[0] < span[1] && s[1] > span[0]) {
            others.push([Math.max(s[0], span[0]), Math.min(s[1], span[1])]);
            runs.add(o.id);
          }
    }
    const events = others
      .flatMap(([a, b]) => [
        [a, 1],
        [b, -1],
      ])
      .sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    let now = 0;
    let peak = 0;
    for (const [, d] of events) peak = Math.max(peak, (now += d));
    result.set(r.id, {
      overlapping: runs.size > 0,
      runs: [...runs].sort((a, b) => a - b),
      peakOtherJobs: peak,
    });
  }
  return result;
}

// The timing artifacts to read: the newest unexpired artifact of each
// name, as `gh run download` takes, and the attempt whose shard job was
// running when it was uploaded, or null when none matches.
const artifactKinds = {
  "chromium-test-timings": "chromium",
  "race-test-timings": "go",
};
export function selectArtifacts(artifacts, jobs, pattern) {
  const newest = new Map();
  for (const a of artifacts) {
    if (!pattern.test(a.name)) continue;
    const prev = newest.get(a.name);
    if (
      !prev ||
      ms(a.created_at) > ms(prev.created_at) ||
      (ms(a.created_at) === ms(prev.created_at) && a.id > prev.id)
    )
      newest.set(a.name, a);
  }
  return [...newest.values()]
    .sort((a, b) => order(a.name, b.name))
    .map((a) => {
      const m = /^(.*)-(\d+)$/.exec(a.name);
      const kind = m ? artifactKinds[m[1]] : undefined;
      const owner = jobs.find((j) => {
        const k = jobKind(j.name);
        if (!m || k.shard !== Number(m[2]) || (kind && k.kind !== kind))
          return false;
        if (!j.started_at || !j.completed_at) return false;
        const t = ms(a.created_at);
        return t >= ms(j.started_at) && t <= ms(j.completed_at) + 120_000;
      });
      return {
        name: a.name,
        id: a.id,
        attempt: owner ? owner.run_attempt : null,
        expired: Boolean(a.expired),
      };
    });
}

// One Chromium shard's Playwright JSON report: each file's seconds, first
// attempts apart from retries, and each test's. A helper can declare tests
// for several spec files, so the top-level suite names the file.
export function chromiumTimings(report) {
  const files = {};
  const tests = [];
  const walk = (suite, file, titles) => {
    for (const spec of suite.specs ?? [])
      for (const t of spec.tests ?? []) {
        const results = t.results ?? [];
        const first = results
          .filter((r) => !r.retry)
          .reduce((s, r) => s + r.duration / 1000, 0);
        const all = results.reduce((s, r) => s + r.duration / 1000, 0);
        const f = (files[file] ??= {
          seconds: 0,
          firstTry: 0,
          retries: 0,
          tests: 0,
          failed: 0,
          flaky: 0,
        });
        f.seconds += all;
        f.firstTry += first;
        f.retries += all - first;
        f.tests++;
        if (t.status === "unexpected") f.failed++;
        if (t.status === "flaky") f.flaky++;
        tests.push({
          file,
          title: [...titles, spec.title].join(" › "),
          seconds: round(all),
          status: t.status ?? null,
        });
      }
    for (const child of suite.suites ?? [])
      walk(child, file, [...titles, child.title]);
  };
  for (const suite of report.suites ?? []) walk(suite, suite.file, []);
  for (const f of Object.values(files))
    for (const k of ["seconds", "firstTry", "retries"]) f[k] = round(f[k]);
  tests.sort(
    (a, b) =>
      b.seconds - a.seconds || order(a.file, b.file) || order(a.title, b.title),
  );
  return {
    startTime: report.stats?.startTime ?? null,
    seconds:
      report.stats?.duration === undefined
        ? null
        : round(report.stats.duration / 1000),
    files,
    tests,
  };
}

// One Go shard's record (scripts/go-race.mjs, RACE_TIMINGS) for one pass.
export function goTimings(record) {
  const [shard, shards] = (record.shard ?? "").split("/").map(Number);
  const tests = [];
  for (const [pkg, p] of Object.entries(record.packages ?? {})) {
    for (const [name, seconds] of Object.entries(p.tests ?? {}))
      tests.push({ pkg, name, seconds, finished: true });
    for (const [name, seconds] of Object.entries(p.unfinished ?? {}))
      tests.push({ pkg, name, seconds, finished: false });
  }
  tests.sort((a, b) => order(a.pkg, b.pkg) || order(a.name, b.name));
  return {
    shard: shard || null,
    shards: shards || null,
    pass: record.mode === "native" ? "native" : "race",
    listSeconds: record.listSeconds ?? null,
    runSeconds: record.runSeconds ?? null,
    predictedSeconds: record.predictedSeconds ?? null,
    complete: record.complete ?? null,
    tests,
  };
}

// Local stages overlap (#845): their wall time is the union of their spans,
// never their sum. A reviewer's wait for CI (`ci-evidence`, #920) is wall
// time and no stage's work.
export function stageOverlap(record) {
  const timed = record.stages.filter(
    (s) => s.offset !== undefined && s.offset !== null,
  );
  const wall = length(
    timed.map((s) => [s.offset * 1000, (s.offset + s.seconds) * 1000]),
  );
  const waits = timed.filter((t) => t.name === "ci-evidence");
  const total = (list) => list.reduce((s, t) => s + t.seconds, 0);
  const sum = total(timed) - total(waits);
  return {
    wallSeconds: round(wall),
    stageSeconds: round(sum),
    overlapSeconds: round(total(timed) - wall),
  };
}

// The tree a run tested. A pull request run builds and tests the merge of
// its head into main, not the head, and its check job uploads that build
// as dist-<tree> (.github/workflows/ci.yml) when it passes. Before
// `make check` it also uploads a marker, tested-tree-<tree>, which names
// the tree whatever the outcome (#897). Both names stay in the run's
// artifact list after the files expire. One tree among them is the
// evidence, the build's when there is one; none, or two or more, leave it
// unknown. Only the build is trusted to deploy (`reuse`, `deploy`).
export function testedTree(artifacts) {
  const named = (pattern) =>
    new Set(artifacts.map((a) => pattern.exec(a.name)?.[1]).filter(Boolean));
  const built = named(/^dist-([0-9a-f]{40})$/);
  const marked = named(/^tested-tree-([0-9a-f]{40})$/);
  const trees = new Set([...built, ...marked]);
  if (trees.size === 1)
    return {
      tree: [...trees][0],
      evidence: built.size ? "build-artifact" : "tree-marker",
    };
  return { tree: null, evidence: trees.size ? "ambiguous" : "none" };
}

// A local pre-PR record beside the CI runs of its trees: the one it
// started with and the one it ended with (thumbnails can change it). A run
// that tested that tree is in `testedBy`, with its outcome; one whose
// verify job passed verified it (`verifiedBy`). A run whose head has the
// tree but tested another merge with main (`tested: false`), or whose
// tested tree is unknown (`tested: null`), is the same branch state, not
// proof that CI verified what ran here.
export function localStages(record, summaries) {
  const which = (tree) =>
    tree === record.startTree && tree === record.endTree
      ? "start-and-end"
      : tree === record.startTree
        ? "start"
        : tree === record.endTree
          ? "end"
          : null;
  const matches = [];
  for (const s of summaries) {
    const { head = null, tested = null } = s.trees ?? {};
    const by = (tested && which(tested)) || (head && which(head));
    if (!by) continue;
    matches.push({
      run: s.id,
      record: by,
      head: Boolean(head) && which(head) !== null,
      tested: tested === null ? null : which(tested) !== null,
      outcome: outcomeOf(s),
    });
  }
  return {
    // make pre-pr's record, or make verify-change's with its route (#880).
    kind:
      record.schema === "tangent-garden/verify-change-record"
        ? "verify-change"
        : "pre-pr",
    ...(record.route && { route: record.route.kind }),
    head: record.head,
    startTree: record.startTree,
    endTree: record.endTree,
    startedAt: record.startedAt,
    ok: record.ok,
    failed: record.failed,
    build: record.build,
    totalSeconds: record.totalSeconds,
    ...stageOverlap(record),
    // Spec files CI proved instead of this run: never run here.
    fromCi: record.reuse?.credited?.length
      ? {
          files: record.reuse.credited.length,
          run: record.reuse.run?.id ?? null,
          waitedSeconds: round(
            record.stages.find((s) => s.name === "ci-evidence")?.seconds ?? 0,
          ),
        }
      : null,
    // Chromium spec files an implementer's run left to CI (#930): not run
    // here, and no pass.
    pending: record.leftToCi?.units?.length
      ? { files: record.leftToCi.units.length }
      : null,
    stages: record.stages,
    matches,
    testedBy: matches.filter((m) => m.tested === true).map((m) => m.run),
    verifiedBy: matches
      .filter((m) => m.tested === true && m.outcome === "success")
      .map((m) => m.run),
  };
}

// A run's verdict: success when an attempt's verify job passed, else its
// conclusion, or pending while it runs.
function outcomeOf(summary) {
  if (summary.attempts.some((a) => a.verify === "success")) return "success";
  if (summary.attempts.some((a) => a.status === "pending")) return "pending";
  return summary.conclusion ?? summary.attempts.at(-1)?.conclusion ?? "unknown";
}

// A pull request's path from handoff to merge. The implementer opens the
// PR at the handoff (docs/contributing.md, Review, completion and
// downstream handoff), so the head its first run tests is the handoff
// and later heads are the reviewer's pushes. The interval starts at the
// recorded exploration approval when one is given, else at the PR's
// opening, which leaves out final local verification.
export function prTimeline({
  pr,
  runs,
  main = null,
  approvedAt = null,
  handoffAt = null,
}) {
  const sorted = [...runs].sort((a, b) => ms(a.created) - ms(b.created));
  const from = approvedAt ?? pr.created;
  const lastDone = sorted
    .flatMap((r) => r.attempts.map((a) => a.completed))
    .filter(Boolean);
  const to =
    pr.merged ?? (lastDone.length ? lastDone.sort().at(-1) : pr.created);
  const handoff = ms(handoffAt ?? pr.created) + 60_000;
  const heads = [];
  for (const r of sorted) {
    let head = heads.find((h) => h.sha === r.headSha);
    if (!head)
      heads.push((head = { sha: r.headSha, firstRun: r.created, runs: [] }));
    const lastCompleted = r.attempts
      .map((a) => a.completed)
      .filter(Boolean)
      .sort()
      .at(-1);
    const superseded =
      r.conclusion === "cancelled" &&
      sorted.some(
        (o) =>
          o.id !== r.id &&
          ms(o.created) > ms(r.created) &&
          lastCompleted &&
          ms(o.created) <= ms(lastCompleted),
      );
    head.runs.push({
      id: r.id,
      attempts: r.attempts.length,
      conclusion: r.conclusion,
      superseded,
    });
  }
  heads.forEach((h, i) => {
    const early = ms(h.firstRun) <= handoff;
    const nextEarly = heads[i + 1] && ms(heads[i + 1].firstRun) <= handoff;
    h.role = early ? (nextEarly ? "before-handoff" : "handoff") : "review";
  });
  const failures = sorted
    .filter((r) => r.firstActionableFailure !== null)
    .map((r) => {
      const t = ms(r.created) + r.firstActionableFailure * 1000;
      const f = r.attempts
        .flatMap((a) => a.failures)
        .find((x) => x.actionable && x.at === r.firstActionableFailure);
      return {
        at: new Date(t).toISOString(),
        run: r.id,
        job: f?.job ?? null,
        class: f?.class ?? null,
      };
    })
    .sort((a, b) => ms(a.at) - ms(b.at));
  // Green is a completed, successful attempt on the PR's own head: a head
  // pushed since inherits nothing from the one before it.
  const finalHead = pr.headSha ?? heads.at(-1)?.sha;
  const greenAttempt = sorted
    .filter((r) => r.headSha === finalHead)
    .flatMap((r) =>
      r.attempts.filter(
        (a) =>
          a.status === "completed" && a.verify === "success" && a.completed,
      ),
    )
    .sort((a, b) => ms(a.completed) - ms(b.completed))[0];
  const pending = sorted.some(
    (r) =>
      r.status !== "completed" ||
      r.attempts.some((a) => a.status === "pending"),
  );
  const since = (iso) => round(between(from, iso));
  const ci = sorted.flatMap(spans);
  const interval = [ms(from), ms(to)];
  const sum = (f) =>
    round(
      sorted.reduce(
        (s, r) => s + r.attempts.reduce((t, a) => t + (f(a) ?? 0), 0),
        0,
      ),
    );
  let mainOut = null;
  if (main) {
    const first = main.attempts[0];
    const reuse = first?.jobs.find((j) => j.kind === "reuse");
    const reused =
      first?.skipped.includes("check") && reuse?.conclusion === "success"
        ? true
        : first?.jobs.some((j) => j.kind === "check")
          ? false
          : null;
    mainOut = { run: main.id, reused, elapsed: first?.elapsed ?? null };
  }
  return {
    pr: pr.number,
    // What the timeline was built from, so a summary can rebuild it.
    inputs: {
      pr: {
        number: pr.number,
        created: pr.created,
        merged: pr.merged ?? null,
        mergeCommit: pr.mergeCommit ?? null,
        headSha: pr.headSha ?? null,
      },
      runs: sorted.map((r) => r.id),
      main: main?.id ?? null,
      approvedAt,
      handoffAt,
    },
    pending,
    interval: {
      from: approvedAt ? "exploration-approval" : "pr-opened",
      to: pr.merged ? "merged" : "last-run",
      start: from,
      end: to,
      seconds: round(between(from, to)),
    },
    heads,
    reviewPushes: heads.filter((h) => h.role === "review").length,
    reruns: sorted.reduce((s, r) => s + r.attempts.length - 1, 0),
    firstActionableFailure: failures[0]
      ? { ...failures[0], seconds: since(failures[0].at) }
      : null,
    green: greenAttempt
      ? { at: greenAttempt.completed, seconds: since(greenAttempt.completed) }
      : null,
    ciSeconds: round(length(ci)),
    withoutCiSeconds: round(between(from, to) - length(clip(ci, interval))),
    runnerSeconds: sum((a) => a.runnerSeconds),
    queueSeconds: sum((a) => a.queueSeconds),
    testSeconds: sum((a) => a.testSeconds),
    main: mainOut,
  };
}

// Median, 90th percentile (nearest rank) and maximum.
export function stats(values) {
  const v = values
    .filter((x) => x !== null && x !== undefined)
    .sort((a, b) => a - b);
  if (!v.length) return { median: null, p90: null, max: null, n: 0 };
  const rank = (p) => v[Math.max(0, Math.ceil(p * v.length) - 1)];
  return { median: rank(0.5), p90: rank(0.9), max: v.at(-1), n: v.length };
}

// A run set's baseline: pull request runs that ran to completion (not
// canceled), each at its first attempt, which runs every job; a rerun
// attempt runs only the jobs it repeats, and counts apart. PR timelines
// when given.
export function baseline(summaries, timelines = []) {
  // Only runs GitHub has finished, whose first attempt completed.
  const complete = summaries.filter(
    (r) =>
      r.event === "pull_request" &&
      r.status === "completed" &&
      r.conclusion !== "cancelled" &&
      r.attempts[0]?.status === "completed",
  );
  const finals = complete.map((r) => r.attempts[0]).filter(Boolean);
  const count = (items) =>
    Object.fromEntries(
      [
        ...items.reduce((m, k) => m.set(k, (m.get(k) ?? 0) + 1), new Map()),
      ].sort((a, b) => b[1] - a[1] || order(a[0], b[0])),
    );
  const kinds = {};
  for (const a of finals)
    for (const j of a.jobs) (kinds[j.kind] ??= []).push(j);
  const overlaps = overlap(summaries);
  return {
    runs: summaries.length,
    byEvent: count(summaries.map((r) => `${r.event} ${r.conclusion}`)),
    elapsed: stats(finals.map((a) => a.elapsed)),
    runnerMinutes: stats(finals.map((a) => round(a.runnerSeconds / 60))),
    queue: stats(finals.flatMap((a) => a.jobs.map((j) => j.queue))),
    lastJobs: count(finals.map((a) => a.lastJob).filter(Boolean)),
    jobs: Object.fromEntries(
      Object.entries(kinds)
        .sort((a, b) => order(a[0], b[0]))
        .map(([k, jobs]) => [
          k,
          {
            seconds: stats(jobs.map((j) => j.seconds)),
            tests: stats(jobs.map((j) => j.phases?.tests ?? null)),
            setup: stats(
              jobs.map((j) =>
                j.phases
                  ? round(j.phases.setup + j.phases.install + j.phases.build)
                  : null,
              ),
            ),
            queue: stats(jobs.map((j) => j.queue)),
          },
        ]),
    ),
    // Each cause once per attempt it stopped: a superseded run cancels
    // every job, which is one cancellation, not eighteen.
    failures: count(
      summaries.flatMap((r) =>
        r.attempts.flatMap((a) => [...new Set(a.failures.map((f) => f.class))]),
      ),
    ),
    reruns: summaries.filter((r) => r.attempts.length > 1).length,
    rerunRunnerMinutes: round(
      summaries.reduce(
        (t, r) =>
          t + r.attempts.slice(1).reduce((u, a) => u + a.runnerSeconds, 0),
        0,
      ) / 60,
    ),
    overlap: {
      isolated: complete.filter((r) => !overlaps.get(r.id).overlapping).length,
      overlapping: complete.filter((r) => overlaps.get(r.id).overlapping)
        .length,
    },
    prs: timelines.length
      ? {
          count: timelines.length,
          interval: stats(timelines.map((t) => t.interval.seconds)),
          firstActionableFailure: stats(
            timelines.map((t) => t.firstActionableFailure?.seconds ?? null),
          ),
          green: stats(timelines.map((t) => t.green?.seconds ?? null)),
          reviewPushes: stats(timelines.map((t) => t.reviewPushes)),
          reruns: stats(timelines.map((t) => t.reruns)),
          ciSeconds: stats(timelines.map((t) => t.ciSeconds)),
          withoutCiSeconds: stats(timelines.map((t) => t.withoutCiSeconds)),
        }
      : null,
  };
}

// A compact, versioned summary the report reads back once the runs'
// timing artifacts have expired: every run's attempts and jobs, the PR
// timelines with what each was built from, the gaps, every spec file and
// the `top` of each test ranking, with the totals before truncation, and
// where it was collected from (`collection`: repository, time, tool
// revision, cohort, limits and the weights' hashes). It names no runner
// machine.
export function writeSummary(
  { runs, timelines = [], gaps = [], inventory = null, collection = null },
  { top = 100 } = {},
) {
  return (
    JSON.stringify({
      schema: summarySchema,
      version: schemaVersion,
      collection,
      runs: runs.map((r) => ({
        ...r,
        attempts: r.attempts.map((a) => ({
          ...a,
          jobs: a.jobs.map(({ runner, ...j }) => j),
        })),
      })),
      timelines,
      gaps,
      inventory: inventory && {
        ...inventory,
        tests: inventory.tests.slice(0, top),
        goTests: inventory.goTests.slice(0, top),
        // A summary read from a summary keeps its source's totals.
        totals: inventory.totals ?? {
          specFiles: inventory.specFiles.length,
          tests: inventory.tests.length,
          goTests: inventory.goTests.length,
        },
        kept: {
          tests: Math.min(top, inventory.tests.length),
          goTests: Math.min(top, inventory.goTests.length),
        },
      },
    }) + "\n"
  );
}
export function readSummary(text) {
  const parsed = JSON.parse(text);
  if (parsed.schema !== summarySchema || parsed.version !== schemaVersion)
    throw new Error(
      `not a version ${schemaVersion} verification summary (${summarySchema})`,
    );
  return parsed;
}

const mean = (values) =>
  values.length ? values.reduce((s, v) => s + v, 0) / values.length : null;

// The ranked inventory: each spec file, test and Go target's mean seconds
// over the runs that recorded it, beside what the schedule records for
// it (null when it records nothing). `runs` holds each run's parsed
// Chromium and Go timings; `recorded` the two durations files.
export function inventory(runs, recorded) {
  const files = new Map();
  const tests = new Map();
  const goTests = new Map();
  for (const run of runs) {
    const fileSeconds = new Map();
    const testSeconds = new Map();
    for (const t of run.chromium ?? []) {
      for (const [file, f] of Object.entries(t.files)) {
        const prev = fileSeconds.get(file) ?? { seconds: 0, retries: 0 };
        fileSeconds.set(file, {
          seconds: prev.seconds + f.seconds,
          retries: prev.retries + f.retries,
        });
      }
      for (const x of t.tests) {
        const key = `${x.file}\0${x.title}`;
        testSeconds.set(key, (testSeconds.get(key) ?? 0) + x.seconds);
      }
    }
    for (const [file, f] of fileSeconds) {
      const e = files.get(file) ?? { seconds: [], retries: [] };
      e.seconds.push(f.seconds);
      e.retries.push(f.retries);
      files.set(file, e);
    }
    for (const [key, s] of testSeconds)
      tests.set(key, [...(tests.get(key) ?? []), s]);
    const seen = new Map();
    for (const g of run.go ?? [])
      for (const t of g.tests) {
        const key = `${t.pkg} ${t.name}`;
        const e = seen.get(key) ?? { pkg: t.pkg, name: t.name };
        e[g.pass] = Math.max(e[g.pass] ?? 0, t.seconds);
        seen.set(key, e);
      }
    for (const [key, e] of seen) {
      const g = goTests.get(key) ?? {
        pkg: e.pkg,
        name: e.name,
        race: [],
        native: [],
        runs: 0,
      };
      if (e.race !== undefined) g.race.push(e.race);
      if (e.native !== undefined) g.native.push(e.native);
      g.runs++;
      goTests.set(key, g);
    }
  }
  const raceRecord = (pkg, name) =>
    recorded.go?.serial?.[pkg]?.[name] ??
    recorded.go?.parallel?.[pkg]?.[name] ??
    null;
  const specFiles = [...files]
    .map(([file, e]) => ({
      file,
      seconds: round(mean(e.seconds)),
      runs: e.seconds.length,
      retries: round(mean(e.retries)),
      recorded: recorded.chromium?.[file] ?? null,
    }))
    .sort((a, b) => b.seconds - a.seconds || order(a.file, b.file));
  const testList = [...tests]
    .map(([key, s]) => {
      const [file, title] = key.split("\0");
      return { file, title, seconds: round(mean(s)), runs: s.length };
    })
    .sort(
      (a, b) =>
        b.seconds - a.seconds ||
        order(a.file, b.file) ||
        order(a.title, b.title),
    );
  const goList = [...goTests.values()]
    .map((g) => ({
      pkg: g.pkg,
      name: g.name,
      race: g.race.length ? round(mean(g.race)) : null,
      native: g.native.length ? round(mean(g.native)) : null,
      runs: g.runs,
      recorded: raceRecord(g.pkg, g.name),
    }))
    .sort(
      (a, b) =>
        Math.max(b.race ?? 0, b.native ?? 0) -
          Math.max(a.race ?? 0, a.native ?? 0) ||
        order(a.pkg, b.pkg) ||
        order(a.name, b.name),
    );
  const packages = new Map();
  for (const g of goList) {
    const p = packages.get(g.pkg) ?? {
      pkg: g.pkg,
      race: 0,
      native: 0,
      tests: 0,
    };
    p.race += g.race ?? 0;
    p.native += g.native ?? 0;
    p.tests++;
    packages.set(g.pkg, p);
  }
  return {
    specFiles,
    tests: testList,
    goTests: goList,
    goPackages: [...packages.values()]
      .map((p) => ({ ...p, race: round(p.race), native: round(p.native) }))
      .sort(
        (a, b) =>
          Math.max(b.race, b.native) - Math.max(a.race, a.native) ||
          order(a.pkg, b.pkg),
      ),
  };
}

// Thresholds for acting on the schedule (docs/contributing.md, Schedule
// maintenance). A refresh earns a pull request of its own only when it
// moves the predicted slowest shard of a part by a minute or more. Then a
// shard measured two minutes or more past what it is packed by is
// concentrated cost, and the slowest shard three minutes or more past the
// mean in each of the latest three comparable runs is sustained imbalance.
// Measured drift a refresh would not cure is reported, not acted on. A
// timeout or a broken margin needs action whatever a refresh would save.
export const thresholds = {
  concentratedSeconds: 120,
  gainSeconds: 60,
  imbalanceSeconds: 180,
  imbalanceRuns: 3,
};

// Minutes to a tenth, the same wherever a prediction is printed.
export const minutes1 = (m) => (Math.round(m * 10) / 10).toFixed(1);

// Chromium's margin, as tests/shards.spec.ts computes it: a minute and a
// half of setup, the slowest shard's files on two workers, and a third
// more for a slow runner, at least 5 minutes inside the job's limit.
const chromiumPredicted = (slowest) => 1.5 + (slowest / 60) * (4 / 3);
// Go's, as scripts/go-race.test.mjs computes it: setup and listing, and
// half again for a slow runner, inside each step's limit.
const goPredicted = {
  race: (s) => (20 + 60 + s * 1.5) / 60,
  native: (s) => (60 + s * 1.5) / 60,
};

// Concentrated cost, drift and sustained imbalance in one part (Chromium,
// or a Go pass): `planned` and `truth` time a shard and an item at the
// current weights and at the measured means, `gaps` are each run's slowest
// shard past its mean (newest run first), and `gain` what a refresh is
// predicted to save.
function judge({ label, pass, before, planned, truth, name, gaps, gain }) {
  const signals = [];
  const helps = gain >= thresholds.gainSeconds;
  before.forEach((shard, i) => {
    const excess = truth.shard(shard) - planned.shard(shard);
    if (excess < thresholds.concentratedSeconds) return;
    const top = shard
      .map((f) => [f, truth.item(f) - planned.item(f)])
      .filter(([, d]) => d > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([f, d]) => `${name(f)} (+${Math.round(d)} s)`);
    signals.push({
      kind: helps ? "concentrated-cost" : "drift",
      severity: helps ? "maintenance" : "info",
      ...(pass && { pass }),
      shard: i + 1,
      excessSeconds: round(excess),
      detail:
        `${label} shard ${i + 1} is measured ${Math.round(excess)} s past what it is packed by: ${top.join(", ")}` +
        (helps
          ? `; a refresh is predicted to save ${Math.round(gain)} s`
          : `; a refresh would save ${Math.round(gain)} s, so it waits for other evidence`),
    });
  });
  const latest = gaps.slice(0, thresholds.imbalanceRuns);
  if (
    helps &&
    !signals.some((s) => s.kind === "concentrated-cost") &&
    latest.length === thresholds.imbalanceRuns &&
    latest.every((g) => g >= thresholds.imbalanceSeconds)
  )
    signals.push({
      kind: "imbalance",
      severity: "maintenance",
      ...(pass && { pass }),
      detail: `in each of the latest ${latest.length} runs the slowest ${label} shard ran ${Math.round(Math.min(...latest))} s or more past the mean; a refresh is predicted to save ${Math.round(gain)} s`,
    });
  return signals;
}

function timeoutSignals(jobs, limits) {
  const signals = [];
  for (const job of jobs) {
    if (job.status !== "completed" || !job.completed_at) continue;
    const n = normalizeJob(job);
    const failure = failureOf(job, n, limits, job.created_at);
    if (failure?.class === "timeout")
      signals.push({
        kind: "timeout",
        severity: "urgent",
        detail: `${job.name} reached its limit${failure.step ? ` in "${failure.step}"` : ""} (${Math.round(n.seconds / 60)} min)`,
      });
  }
  return signals;
}

const noData = (part) => ({
  kind: "no-data",
  severity: "unknown",
  detail: `${part}: no comparable run with usable timings, so nothing is known of its health, which is not the same as healthy`,
});

// Whether the Chromium and Go schedules need attention, from comparable
// runs' timing artifacts, newest run first. Each part packs the current
// files or targets by the current weights (before) and by weights
// refreshed from the runs (after), and evaluates both at the runs'
// measured means, which stand in for the truth; a file or target no run
// measured keeps its current weight or the packer's estimate. Each part
// counts only runs that measured it. `jobs` are recent runs' jobs, whether
// or not their timings are usable, for limits actually reached.
export function scheduleHealth({
  files,
  durations,
  shards,
  limitMinutes,
  runs,
  jobs = [],
  limits = { chromium: limitMinutes },
  go = null,
}) {
  const signals = [...timeoutSignals(jobs, limits)];
  // A run counts for a part only when it recorded some test's time there.
  const chromiumRuns = runs.filter((r) =>
    (r.chromium ?? []).some((t) => Object.keys(t.files).length),
  );
  let chromium = null;
  if (files.length && !chromiumRuns.length) signals.push(noData("Chromium"));
  if (chromiumRuns.length) {
    const onDisk = new Set(files);
    const perRun = chromiumRuns.map((r) => {
      const seconds = {};
      for (const t of r.chromium)
        for (const [f, s] of Object.entries(t.files))
          seconds[f] = (seconds[f] ?? 0) + s.seconds;
      return seconds;
    });
    const { durations: refreshed } = meanDurations(perRun, durations, (f) =>
      onDisk.has(f),
    );
    const known = files.filter((f) => durations[f] !== undefined);
    const average = known.length
      ? known.reduce((s, f) => s + durations[f], 0) / known.length
      : 1;
    const weight = (f) => durations[f] ?? average;
    const measured = (f) => refreshed[f] ?? weight(f);
    const timeMap = (f) => Object.fromEntries(files.map((x) => [x, f(x)]));
    const before = packFiles(files, durations, shards);
    const after = packFiles(files, refreshed, shards);
    const truth = timeMap(measured);
    const slowest = (packing, times) =>
      Math.max(...packing.map((s) => fileShardSeconds(s, times)));
    const b = slowest(before, truth);
    const a = slowest(after, truth);
    const marginMinutes = limitMinutes - 5;
    if (chromiumPredicted(b) > marginMinutes)
      signals.push({
        kind: "margin",
        severity: "urgent",
        detail: `the slowest Chromium shard is predicted at ${minutes1(round(chromiumPredicted(b)))} min on a slow runner, past ${marginMinutes} (the ${limitMinutes}-minute limit less 5)${chromiumPredicted(a) <= marginMinutes ? "; a refresh would restore the margin" : "; a refresh alone would not restore it"}`,
      });
    const gaps = perRun.map((seconds) => {
      const times = timeMap((f) => seconds[f] ?? measured(f));
      const each = before.map((s) => fileShardSeconds(s, times));
      return Math.max(...each) - mean(each);
    });
    signals.push(
      ...judge({
        label: "Chromium",
        before,
        planned: {
          shard: (s) => fileShardSeconds(s, timeMap(weight)),
          item: weight,
        },
        truth: { shard: (s) => fileShardSeconds(s, truth), item: measured },
        name: (f) => f,
        gaps,
        gain: b - a,
      }),
    );
    chromium = {
      runs: chromiumRuns.length,
      before: {
        slowest: round(b),
        predictedMinutes: round(chromiumPredicted(b)),
      },
      after: {
        slowest: round(a),
        predictedMinutes: round(chromiumPredicted(a)),
      },
      gain: round(b - a),
      marginMinutes,
      gaps: gaps.map(round),
      unrecorded: files
        .filter((f) => durations[f] === undefined)
        .map((f) => ({
          file: f,
          estimate: round(average),
          observed: refreshed[f] ?? null,
        })),
      drift: files
        .filter((f) => refreshed[f] !== undefined)
        .map((f) => ({
          file: f,
          weight: round(weight(f)),
          observed: refreshed[f],
          delta: round(refreshed[f] - weight(f)),
        }))
        .sort(
          (x, y) =>
            Math.abs(y.delta) - Math.abs(x.delta) || order(x.file, y.file),
        )
        .slice(0, 10),
      refreshed,
    };
  }
  const goPart = go ? goHealth(go, signals) : null;
  const severities = new Set(signals.map((s) => s.severity));
  const recommendation = severities.has("urgent")
    ? "act-now"
    : severities.has("maintenance")
      ? "maintenance"
      : severities.has("unknown")
        ? "unknown"
        : "no-action";
  return {
    recommendation,
    signals,
    measured: {
      chromium: chromiumRuns.length,
      race: goPart ? goPart.race.runs : null,
      native: goPart ? goPart.native.runs : null,
    },
    chromium,
    go: goPart,
    thresholds,
  };
}

// The plan the newest run recorded (scripts/go-race.mjs, #888): the
// targets its race pass left out and each package's parallel group. Runs
// come newest first. Runs from before the guard recorded none, and ran
// every target in both passes.
function recordedPlan(runs) {
  for (const run of runs)
    for (const r of run)
      if (r.plan) {
        const packages = {};
        for (const [pkg, names] of Object.entries(r.plan.exempt ?? {}))
          (packages[pkg] ??= {}).exempt = names;
        for (const [pkg, names] of Object.entries(r.plan.groups ?? {}))
          (packages[pkg] ??= {}).parallel = names;
        return planFromGuard({ packages });
      }
  return undefined;
}

// The Go half: race and native shares of each of CI's race shards, each
// pass from the runs that recorded it.
function goHealth({ durations, runs, shards, limits, plan: given }, signals) {
  // The checkout's own plan, when the caller could make it, else the
  // newest run's.
  const plan = given ?? recordedPlan(runs);
  const key = (t) => `${t.pkg} ${t.name}`;
  const seen = new Map();
  for (const run of runs)
    for (const r of run)
      for (const t of goTimings(r).tests)
        seen.set(key(t), { pkg: t.pkg, name: t.name });
  for (const group of ["serial", "parallel", "native"])
    for (const [pkg, tests] of Object.entries(durations[group] ?? {}))
      for (const name of Object.keys(tests))
        if (!seen.has(`${pkg} ${name}`))
          seen.set(`${pkg} ${name}`, { pkg, name });
  const all = [...seen.values()].sort(
    (a, b) => order(a.pkg, b.pkg) || order(a.name, b.name),
  );
  const out = { unrecorded: [] };
  const measures = (r) =>
    Object.values(r.packages ?? {}).some(
      (p) =>
        Object.keys(p.tests ?? {}).length ||
        Object.keys(p.unfinished ?? {}).length,
    );
  const isPass = (pass) => (r) =>
    (r.mode === "native" ? "native" : "race") === pass && measures(r);
  const usable = runs.filter((run) => run.some(measures));
  const refreshed = averageRuns(usable, durations);
  const before = packTargets(all, durations, shards, plan);
  const after = packTargets(all, refreshed, shards, plan);
  for (const pass of ["race", "native"]) {
    const passRuns = usable.filter((run) => run.some(isPass(pass)));
    out[pass] = { runs: passRuns.length };
    if (!passRuns.length) {
      signals.push(noData(`Go ${pass}`));
      continue;
    }
    const make = pass === "race" ? estimator : nativeEstimator;
    const planned = make(all, durations, plan);
    const truth = make(all, refreshed, plan);
    const slow = (packing) =>
      Math.max(...packing.map((s) => goShardSeconds(s, truth, ciCores)));
    const b = slow(before);
    const a = slow(after);
    const limit = limits[pass];
    if (goPredicted[pass](b) > limit)
      signals.push({
        kind: "margin",
        severity: "urgent",
        pass,
        detail: `the slowest Go ${pass} share is predicted at ${minutes1(round(goPredicted[pass](b)))} min on a slow runner, past its ${limit}-minute step limit`,
      });
    const gaps = passRuns.map((run) => {
      const own = make(all, averageRuns([run], refreshed), plan);
      const each = before.map((s) => goShardSeconds(s, own, ciCores));
      return Math.max(...each) - mean(each);
    });
    signals.push(
      ...judge({
        label: `Go ${pass}`,
        pass,
        before,
        planned: {
          shard: (s) => goShardSeconds(s, planned, ciCores),
          item: planned.time,
        },
        truth: {
          shard: (s) => goShardSeconds(s, truth, ciCores),
          item: truth.time,
        },
        name: (t) => `${t.pkg.replace(/^tangentgarden\//, "")} ${t.name}`,
        gaps,
        gain: b - a,
      }),
    );
    out[pass] = {
      runs: passRuns.length,
      before: {
        slowest: round(b),
        predictedMinutes: round(goPredicted[pass](b)),
      },
      after: {
        slowest: round(a),
        predictedMinutes: round(goPredicted[pass](a)),
      },
      gain: round(b - a),
      gaps: gaps.map(round),
      limitMinutes: limit,
    };
  }
  const recordedRace = (t) =>
    durations.serial?.[t.pkg]?.[t.name] ??
    durations.parallel?.[t.pkg]?.[t.name];
  out.unrecorded = all
    .filter(
      (t) =>
        recordedRace(t) === undefined &&
        !plan?.exempt.has(`${t.pkg} ${t.name}`),
    )
    .map(key);
  for (const run of runs)
    for (const r of run)
      if (r.complete === false)
        signals.push({
          kind: "timeout",
          severity: "urgent",
          detail: `Go ${r.mode === "native" ? "native" : "race"} shard ${r.shard} stopped at its step limit`,
        });
  return out;
}
