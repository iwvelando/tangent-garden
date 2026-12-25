// Compares a pull request run's verification plan with what its exhaustive
// checks actually did (#879): every test's outcome by tree, run, attempt
// and environment, beside whether the plan selected it. Collection starts
// with the planner and runs on every pull request. It has no authority over
// what runs or whether a run passes: the owner decided in #877 that these
// runs stay exhaustive, so it shows when a local plan left out a check.
//
//   node scripts/verify-observe.mjs --ci --out FILE
//       In CI's `observe` job: this run's plan, jobs and test reports.
//   make verification-observations ARGS="--runs 1400-1500 --summary FILE"
//       Collects the runs' observations into a compact summary that
//       outlives the artifacts; --merge FILE keeps an earlier summary's
//       records, --from-summary FILE replays one with no network.
//
// It reads GitHub's API with GET requests through `gh`, and JSON out of
// artifact archives with `unzip -p`. It never runs anything a pull request
// supplied. A problem collecting evidence is a gap in the observation,
// never a failed check: the command always exits 0 in CI.
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import { jobFailure, jobKind, testedTree } from "./verification-cost.mjs";

export const observationSchema = "tangent-garden/verification-observation";
export const observationVersion = 1;
export const summarySchema = "tangent-garden/verification-observations";
export const summaryVersion = 1;
const planSchema = "tangent-garden/verification-plan";
const goModule = "tangentgarden";

const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const ms = (iso) => Date.parse(iso);
const cap = (items, n) => items.slice(0, n);

// ---------------------------------------------------------------------------
// Results, one per test, with no output, errors or attachments.

const statusOf = {
  expected: "passed",
  unexpected: "failed",
  flaky: "flaky",
  skipped: "skipped",
};

// A Playwright JSON report's tests, as units of the plan: `env` is the
// project (chromium or webkit).
export function chromiumResults(report, { env, attempt }) {
  const out = [];
  const walk = (suite, file, titles) => {
    for (const spec of suite.specs ?? [])
      for (const t of spec.tests ?? []) {
        const notes = [
          ...(t.annotations ?? []),
          ...(t.results ?? []).flatMap((r) => r.annotations ?? []),
        ];
        const skip = notes.find((a) => a.type === "skip" || a.type === "fixme");
        out.push({
          unit: `${env}:tests/${file}`,
          env,
          test: [...titles, spec.title].join(" › "),
          status: statusOf[t.status] ?? "unknown",
          retries: Math.max(0, (t.results ?? []).length - 1),
          attempt,
          ...(t.status === "skipped" && {
            reason: skip?.description ?? "skipped",
          }),
        });
      }
    for (const child of suite.suites ?? [])
      walk(child, file, [...titles, child.title]);
  };
  for (const suite of report.suites ?? [])
    walk(suite, suite.file, [suite.title ?? suite.file]);
  return out;
}

// A Go shard's record (scripts/go-race.mjs, RACE_TIMINGS) for one pass.
export function goResults(record, { attempt }) {
  const env = record.mode === "native" ? "go-native" : "go-race";
  const out = [];
  // A record that did not finish says so itself, for its whole shard: the
  // packages it never reached are not in it, and another shard's results
  // or exemptions for the same package must not speak for it (#888).
  if (record.complete !== true)
    out.push({
      unit: null,
      env,
      test: `shard ${record.shard ?? "?"}`,
      status: "incomplete",
      attempt,
    });
  for (const [pkg, p] of Object.entries(record.packages ?? {})) {
    const dir = pkg === goModule ? "" : pkg.replace(`${goModule}/`, "");
    const unit = `go:${dir}`;
    const failed = new Set(p.failed ?? []);
    const skipped = p.skipped ?? {};
    for (const name of Object.keys(p.tests ?? {}))
      out.push({
        unit,
        env,
        test: name,
        status:
          p.ok === undefined
            ? "unknown"
            : failed.has(name)
              ? "failed"
              : Object.hasOwn(skipped, name)
                ? "skipped"
                : "passed",
        attempt,
        ...(Object.hasOwn(skipped, name) && {
          reason: String(skipped[name] || "skipped"),
        }),
      });
    // A target the race pass leaves out by design (scripts/go-race-exempt.json,
    // proved by scripts/raceguard): evidence the pass accounted for it,
    // not a result of running it, and only from a record that finished.
    if (record.complete === true)
      for (const name of p.exempt ?? [])
        out.push({ unit, env, test: name, status: "exempt", attempt });
    // A test the package planned that left no result, in a record that
    // finished, was never run.
    if (record.complete === true && p.ok !== undefined)
      for (const name of p.planned ?? [])
        if (
          !Object.hasOwn(p.tests ?? {}, name) &&
          !Object.hasOwn(p.unfinished ?? {}, name)
        )
          out.push({
            unit,
            env,
            test: name,
            status: "failed",
            attempt,
            reason: "planned, but no result",
          });
    // A test the step's limit cut off failed with its shard.
    for (const name of Object.keys(p.unfinished ?? {}))
      out.push({
        unit,
        env,
        test: name,
        status: "failed",
        attempt,
        reason: "cut off",
      });
    if (
      p.ok === false &&
      !failed.size &&
      !Object.keys(p.unfinished ?? {}).length
    )
      out.push({
        unit,
        env,
        test: "(package)",
        status: "failed",
        attempt,
        reason: "the package failed with no failing test",
      });
  }
  return out;
}

// ---------------------------------------------------------------------------
// The comparison.

const testKinds = new Set(["chromium", "go", "webkit", "check"]);
const unitKind = (unit) => unit.slice(0, unit.indexOf(":"));
// The environments a unit's results come from.
const envsOf = (unit) =>
  ({
    chromium: ["chromium"],
    webkit: ["webkit"],
    go: ["go-native", "go-race"],
  })[unitKind(unit)] ?? [];
const kindOfEnv = (env) => (env.startsWith("go-") ? "go" : env);
// docs/contributing.md, Observing plans against exhaustive runs, states these.
const limits = { failures: 500, flaky: 200, skips: 200, unobserved: 500 };

function planProblem(plan) {
  if (!plan) return "no verification plan was recorded for this run";
  if (plan.schema !== planSchema || plan.version !== 1)
    return `the plan is not a ${planSchema} v1 manifest`;
  if (plan.error) return `the plan could not be made: ${plan.error}`;
  if (!Array.isArray(plan.selected)) return "the plan lists no selection";
  return null;
}

// `results.artifacts` lists each report the run should have, as
// { name, kind ("chromium", "go", "webkit"), shard, status, passes }:
// status "read", or why it could not be: missing, empty, expired,
// unreadable, or uploaded by another attempt.
export function observe({
  plan,
  run,
  jobs,
  results,
  gaps: given = [],
  replayed = false,
}) {
  const gaps = [...given];
  const problem = planProblem(plan);
  const testJobs = jobs.filter((j) => testKinds.has(jobKind(j.name).kind));
  const header = {
    schema: observationSchema,
    version: observationVersion,
    run: {
      id: run.id,
      attempt: run.attempt,
      event: run.event ?? null,
      pr: run.pr ?? null,
      headSha: run.headSha ?? null,
      testedTree: run.testedTree ?? null,
    },
    replayed,
    jobs: testJobs
      .map((j) => ({
        name: j.name,
        conclusion: j.conclusion,
        attempt: j.sourceAttempt ?? j.run_attempt ?? null,
      }))
      .sort((a, b) => order(a.name, b.name)),
  };
  const empty = { passed: 0, failed: 0, flaky: 0, skipped: 0, unknown: 0 };
  if (problem) {
    gaps.push(problem);
    return {
      ...header,
      plan: null,
      verdict: "unavailable",
      live: false,
      widening: "unknown",
      additions: [],
      planBeforeResults: null,
      treeMatches: null,
      runMatches: null,
      counts: { selected: { ...empty }, omitted: { ...empty } },
      failureCount: 0,
      missCount: 0,
      predictionMissCount: 0,
      truncated: false,
      failures: [],
      misses: [],
      predictionMisses: [],
      flaky: [],
      skips: [],
      unobserved: [],
      check: null,
      gaps,
    };
  }

  // Provenance: the plan must be this run's, made before its results, for
  // the tree it tested. Anything else is kept, apart from live evidence.
  const runMatches =
    plan.run?.id === undefined || plan.run?.id === null
      ? null
      : plan.run.id === run.id;
  if (runMatches === false)
    gaps.push(`the plan was made for run ${plan.run.id}, not run ${run.id}`);
  const finished = testJobs
    .filter((j) => j.completed_at && j.conclusion !== "skipped")
    .map((j) => ms(j.completed_at));
  const planBeforeResults =
    finished.length && plan.createdAt
      ? ms(plan.createdAt) <= Math.min(...finished)
      : null;
  if (planBeforeResults === false)
    gaps.push("the plan was made after the first test job finished");
  const treeMatches =
    run.testedTree && plan.source?.candidateTree
      ? run.testedTree === plan.source.candidateTree
      : null;
  if (treeMatches === false)
    gaps.push(
      `the plan's tree ${plan.source.candidateTree.slice(0, 12)} is not the tested tree ${run.testedTree.slice(0, 12)}`,
    );
  if (treeMatches === null) gaps.push("the tested tree is unknown");

  // Widening: a live plan made in CI cannot see what a reviewer added
  // locally. A saved widened plan counts only on the tree it was made for.
  const additions = (plan.additions ?? []).map((a) => ({
    unit: a.unit,
    role: a.role ?? null,
    at: a.at ?? null,
  }));
  const widening = !replayed
    ? additions.length
      ? "joined"
      : "unknown"
    : !additions.length
      ? "none"
      : treeMatches === true
        ? "joined"
        : "unmatched";
  const full =
    Boolean(plan.full) || plan.selected.some((s) => s.unit === "full");
  const predicted = new Set(plan.selected.map((s) => s.unit));
  const effective = new Set([
    ...predicted,
    ...(widening === "joined" ? additions.map((a) => a.unit) : []),
  ]);
  const chosen = (unit, set) => full || set.has("full") || set.has(unit);
  const inventory = [
    ...plan.selected.map((s) => s.unit),
    ...(plan.excluded ?? []).map((e) => e.unit),
  ].filter((u) => u !== "full");

  const all = [...results.chromium, ...results.webkit, ...results.go];
  const counts = { selected: { ...empty }, omitted: { ...empty } };
  const failures = [];
  const flaky = [];
  const skips = [];
  for (const r of all) {
    if (r.status === "exempt") continue;
    if (r.status === "incomplete") {
      gaps.push(`${r.env} ${r.test} stopped before it finished`);
      continue;
    }
    const selected = chosen(r.unit, effective);
    counts[selected ? "selected" : "omitted"][r.status] += 1;
    if (r.status === "failed")
      failures.push({
        unit: r.unit,
        env: r.env,
        test: r.test,
        selected,
        inPrediction: chosen(r.unit, predicted),
        attempt: r.attempt,
        ...(r.reason && { reason: r.reason }),
      });
    if (r.status === "flaky")
      flaky.push({
        unit: r.unit,
        env: r.env,
        test: r.test,
        selected,
        attempt: r.attempt,
      });
    if (r.status === "skipped")
      skips.push({ unit: r.unit, env: r.env, test: r.test, reason: r.reason });
  }

  // `check` runs formatting, vet, types, the engine's checks, the script
  // tests and the build in one step: its outcome is one result, compared
  // with the parts of it the plan selected. A failure outside its test
  // step (checkout, installation, a lost runner) is infrastructure, never
  // a missed test (#878's classes).
  const checkJob = jobs.find((j) => j.name === "check");
  const partsOf = (set) =>
    full || set.has("full")
      ? ["full"]
      : [...set]
          .filter((u) => u.startsWith("check:") || u.startsWith("script:"))
          .map((u) => u.slice(u.indexOf(":") + 1))
          .sort();
  const checkParts = partsOf(effective);
  const predictedParts = partsOf(predicted);
  let check = null;
  if (checkJob) {
    const failure = jobFailure(checkJob);
    const actionable = failure?.actionable === true;
    const attribute = (parts) =>
      !failure
        ? checkJob.conclusion === "success"
          ? "passed"
          : "not run"
        : !actionable
          ? "infrastructure"
          : parts[0] === "full"
            ? "selected"
            : parts.length
              ? "partly selected"
              : "omitted";
    check = {
      conclusion: checkJob.conclusion,
      selected: checkParts,
      predicted: predictedParts,
      ...(failure && { failure: failure.class }),
      attribution: attribute(checkParts),
      predictionAttribution: attribute(predictedParts),
    };
    if (actionable && (!checkParts.length || !predictedParts.length))
      failures.push({
        unit: "check",
        env: "check",
        test: "make check",
        selected: checkParts.length > 0,
        inPrediction: predictedParts.length > 0,
        attempt: checkJob.sourceAttempt ?? checkJob.run_attempt ?? null,
        reason: failure.class,
      });
  }

  // Coverage, environment by environment: every report each test job
  // should have left, and every unit of the plan in every environment
  // that runs it.
  const why = { chromium: [], go: [], webkit: [] };
  const reports = results.artifacts ?? [];
  for (const j of jobs) {
    const { kind, shard } = jobKind(j.name);
    if (!["chromium", "go", "webkit"].includes(kind)) continue;
    const name =
      kind === "chromium"
        ? `chromium-test-timings-${shard}`
        : kind === "go"
          ? `race-test-timings-${shard}`
          : "webkit-test-report";
    if (j.conclusion === "skipped") {
      why[kind].push(
        kind === "webkit"
          ? "webkit job skipped (changes found nothing WebKit sees)"
          : `${j.name} skipped`,
      );
      continue;
    }
    const a = reports.find((x) => x.name === name);
    const status =
      a?.status ??
      `missing from attempt ${j.sourceAttempt ?? j.run_attempt ?? run.attempt}`;
    if (status !== "read") {
      const line = `${j.name} ${j.conclusion ?? j.status}; ${name} ${status}`;
      why[kind].push(line);
      gaps.push(line);
    } else if (kind === "go")
      for (const pass of ["native", "race"])
        if (!(a.passes ?? ["native", "race"]).includes(pass)) {
          const line = `${name} holds no ${pass} record`;
          why.go.push(line);
          gaps.push(line);
        }
  }
  const seen = new Set(all.map((r) => `${r.unit} ${r.env}`));
  const unobserved = [];
  const unobservedByEnv = new Map();
  for (const unit of inventory)
    for (const env of envsOf(unit)) {
      if (seen.has(`${unit} ${env}`)) continue;
      const reasons = why[kindOfEnv(env)];
      unobserved.push({
        unit,
        env,
        selected: chosen(unit, effective),
        reason: reasons.length
          ? reasons.join("; ")
          : "no report named a result for it",
      });
      if (!reasons.length || !reasons.every((r) => /skipped/.test(r)))
        unobservedByEnv.set(env, (unobservedByEnv.get(env) ?? 0) + 1);
    }
  for (const [env, n] of unobservedByEnv)
    if (!why[kindOfEnv(env)].length)
      gaps.push(`${n} unit${n === 1 ? "" : "s"} reported no result in ${env}`);

  failures.sort(
    (a, b) =>
      order(a.unit, b.unit) || order(a.env, b.env) || order(a.test, b.test),
  );
  const misses = failures.filter((f) => !f.selected);
  const predictionMisses = failures.filter((f) => !f.inPrediction);
  const truncated =
    failures.length > limits.failures ||
    flaky.length > limits.flaky ||
    skips.length > limits.skips ||
    unobserved.length > limits.unobserved;
  const live =
    !replayed &&
    runMatches === true &&
    planBeforeResults === true &&
    treeMatches === true;
  return {
    ...header,
    plan: {
      class: plan.class ?? null,
      full,
      planner: plan.planner ?? null,
      policy: plan.policy ?? null,
      createdAt: plan.createdAt ?? null,
      run: plan.run ?? null,
      candidateTree: plan.source?.candidateTree ?? null,
      base: plan.base?.commit ?? null,
      selected: predicted.size,
      additions: additions.length,
    },
    verdict: gaps.length ? "partial" : "complete",
    live,
    widening,
    additions,
    planBeforeResults,
    treeMatches,
    runMatches,
    counts,
    failureCount: failures.length,
    missCount: misses.length,
    predictionMissCount: predictionMisses.length,
    flakyCount: flaky.length,
    skipCount: skips.length,
    unobservedCount: unobserved.length,
    truncated,
    failures: cap(failures, limits.failures),
    misses: cap(misses, limits.failures),
    predictionMisses: cap(predictionMisses, limits.failures),
    flaky: cap(flaky, limits.flaky),
    skips: cap(skips, limits.skips),
    unobserved: cap(unobserved, limits.unobserved),
    check,
    gaps,
  };
}

// An observation read from an artifact is data a pull request's run
// wrote: keep it only when its shape is right.
const isInt = (x) => Number.isInteger(x) && x >= 0;
const isList = (x) => Array.isArray(x);
const isEntry = (e) =>
  e &&
  typeof e.unit === "string" &&
  e.unit.length < 300 &&
  (e.test === undefined || typeof e.test === "string");
export function validObservation(o) {
  return Boolean(
    o &&
    o.schema === observationSchema &&
    o.version === observationVersion &&
    o.run &&
    isInt(o.run.id) &&
    isInt(o.run.attempt) &&
    ["complete", "partial", "unavailable"].includes(o.verdict) &&
    o.counts?.selected &&
    o.counts?.omitted &&
    ["failures", "misses", "flaky", "skips", "unobserved", "gaps"].every((k) =>
      isList(o[k]),
    ) &&
    [...o.failures, ...o.misses, ...o.flaky, ...o.unobserved].every(isEntry) &&
    o.gaps.every((g) => typeof g === "string"),
  );
}

// ---------------------------------------------------------------------------
// The durable summary: one compact record per run attempt.

// A replay of an attempt is kept beside its live observation.
const recordKey = (r) =>
  `${r.run.id}-${r.run.attempt}${r.replayed ? "-replay" : ""}`;
// A stored record copies only the fields an observation may carry, each
// of its type and at most 300 characters: the record is data a pull
// request's run wrote, and it is kept where others will read it.
const text = (x) => (typeof x === "string" ? x.slice(0, 300) : null);
const num = (x) => (Number.isFinite(x) ? x : null);
const bool = (x) => (typeof x === "boolean" ? x : null);
const countsOf = (c) =>
  Object.fromEntries(
    ["passed", "failed", "flaky", "skipped", "unknown"].map((k) => [
      k,
      num(c?.[k]) ?? 0,
    ]),
  );
const revisionOf = (r) =>
  r ? { version: num(r.version), revision: text(r.revision) } : null;
const runOf = (r) => ({
  id: num(r?.id),
  attempt: num(r?.attempt),
  pr: num(r?.pr),
  ...(r?.headSha !== undefined && { headSha: text(r.headSha) }),
  ...(r?.testedTree !== undefined && { testedTree: text(r.testedTree) }),
});
const missOf = (m) => ({
  unit: text(m.unit),
  env: text(m.env),
  test: text(m.test),
  attempt: num(m.attempt),
});
function compact(entry) {
  if (entry.status !== "observed")
    return {
      status: entry.status,
      run: runOf(entry.run),
      ...(entry.reason && { reason: text(entry.reason) }),
    };
  const o = entry.observation;
  return {
    status: "observed",
    run: runOf(o.run),
    plan: o.plan && {
      class: text(o.plan.class),
      full: bool(o.plan.full),
      planner: revisionOf(o.plan.planner),
      policy: revisionOf(o.plan.policy),
      createdAt: text(o.plan.createdAt),
      candidateTree: text(o.plan.candidateTree),
      base: text(o.plan.base),
      selected: num(o.plan.selected),
      additions: num(o.plan.additions),
    },
    verdict: text(o.verdict),
    // Live evidence is the run's own plan, made before its results, for
    // the tree it tested; a replay or a mismatch is kept apart.
    live: o.live === true,
    replayed: o.replayed === true,
    widening: text(o.widening) ?? "unknown",
    planBeforeResults: bool(o.planBeforeResults),
    treeMatches: bool(o.treeMatches),
    runMatches: bool(o.runMatches),
    counts: {
      selected: countsOf(o.counts.selected),
      omitted: countsOf(o.counts.omitted),
    },
    misses: cap(o.misses, 50).map(missOf),
    missCount: num(o.missCount) ?? o.misses.length,
    predictionMissCount:
      num(o.predictionMissCount) ??
      (Array.isArray(o.predictionMisses) ? o.predictionMisses.length : null),
    failureCount: num(o.failureCount) ?? o.failures.length,
    flakyCount: num(o.flakyCount) ?? o.flaky.length,
    skipCount: num(o.skipCount) ?? o.skips.length,
    unobservedCount: num(o.unobservedCount) ?? o.unobserved.length,
    truncated: o.truncated === true || o.misses.length > 50,
    check: o.check && {
      conclusion: text(o.check.conclusion),
      attribution: text(o.check.attribution),
      predictionAttribution: text(o.check.predictionAttribution),
      ...(o.check.failure && { failure: text(o.check.failure) }),
      selected: Array.isArray(o.check.selected)
        ? cap(o.check.selected, 30).map(text)
        : [],
    },
    gaps: cap(o.gaps, 10).map(text),
  };
}
// Totals count live evidence; what is not live is counted beside it.
function totals(records) {
  const t = {
    runs: new Set(records.map((r) => r.run.id)).size,
    observed: 0,
    live: 0,
    notLive: 0,
    misses: 0,
    notLiveMisses: 0,
    failures: 0,
    partial: 0,
    superseded: 0,
    cancelled: 0,
    missing: 0,
    pending: 0,
    "before planner": 0,
  };
  for (const r of records) {
    if (r.status === "observed") {
      t.observed++;
      if (r.live) {
        t.live++;
        t.misses += r.missCount;
        t.failures += r.failureCount;
      } else {
        t.notLive++;
        t.notLiveMisses += r.missCount;
      }
      if (r.verdict !== "complete") t.partial++;
    } else t[r.status] = (t[r.status] ?? 0) + 1;
  }
  return t;
}
export function summarize(
  entries,
  { collectedAt, repository = null, from = null },
) {
  const records = entries
    .map(compact)
    .sort((a, b) => a.run.id - b.run.id || a.run.attempt - b.run.attempt);
  return {
    schema: summarySchema,
    version: summaryVersion,
    repository,
    collectedAt,
    from,
    records,
    totals: totals(records),
  };
}
// Keeps every record either summary holds; an observed record outlives a
// later collection that found its artifacts gone.
export function mergeSummaries(older, newer) {
  const byKey = new Map(older.records.map((r) => [recordKey(r), r]));
  for (const r of newer.records) {
    const prev = byKey.get(recordKey(r));
    if (prev?.status === "observed" && r.status !== "observed") continue;
    byKey.set(recordKey(r), r);
  }
  const records = [...byKey.values()].sort(
    (a, b) => a.run.id - b.run.id || a.run.attempt - b.run.attempt,
  );
  return {
    ...newer,
    records,
    totals: totals(records),
    from: older.from ?? newer.from,
  };
}
export function readSummary(path) {
  const raw = readFileSync(path);
  const text = path.endsWith(".gz")
    ? gunzipSync(raw).toString("utf8")
    : raw.toString("utf8");
  const s = JSON.parse(text);
  if (s.schema !== summarySchema || s.version !== summaryVersion)
    throw new Error(
      `${path} is not a ${summarySchema} v${summaryVersion} summary`,
    );
  return s;
}
export function writeSummaryFile(path, summary) {
  const text = JSON.stringify(summary) + "\n";
  writeFileSync(path, path.endsWith(".gz") ? gzipSync(text) : text);
}

export function summaryMarkdown(summary) {
  const t = summary.totals;
  const lines = [
    `### Verification plan observations`,
    "",
    `Collected ${summary.collectedAt}: ${t.runs} runs, ${t.observed} attempts observed (${t.live} live, ${t.partial} partial), ${t.superseded} superseded, ${t.cancelled} cancelled, ${t.missing} missing, ${t.pending} pending, ${t["before planner"] ?? 0} before the planner.`,
    `Selection misses: ${t.misses} of ${t.failures} failures in live observations; ${t.notLiveMisses ?? 0} more in ${t.notLive ?? 0} not live.`,
    ...(summary.collection?.requests !== undefined
      ? [`Collection made ${summary.collection.requests} requests.`]
      : []),
  ];
  for (const r of summary.records) {
    if (r.status !== "observed") {
      lines.push(
        `- run ${r.run.id} attempt ${r.run.attempt}${r.run.pr ? ` (#${r.run.pr})` : ""}: ${r.status}${r.reason ? `: ${r.reason}` : ""}`,
      );
      continue;
    }
    const sel = r.counts.selected;
    const om = r.counts.omitted;
    lines.push(
      `- run ${r.run.id} attempt ${r.run.attempt}${r.run.pr ? ` (#${r.run.pr})` : ""}: ${r.verdict}${r.live ? "" : " (not live)"}, plan ${r.plan?.class ?? "?"}; selected ${sel.passed} passed, ${sel.failed} failed, ${sel.flaky} flaky; omitted ${om.passed} passed, ${om.failed} failed; misses ${r.missCount}${r.unobservedCount ? `; ${r.unobservedCount} units unobserved` : ""}`,
    );
    for (const m of r.misses.slice(0, 5))
      lines.push(`  - miss: ${m.unit} (${m.env}) ${m.test}`);
  }
  return lines.join("\n") + "\n";
}

export function observationMarkdown(o) {
  const lines = ["### Verification plan observation", ""];
  if (o.verdict === "unavailable") {
    lines.push(`No comparison: ${o.gaps.join("; ")}.`);
    return lines.join("\n") + "\n";
  }
  const s = o.counts.selected;
  const m = o.counts.omitted;
  lines.push(
    `Run ${o.run.id}, attempt ${o.run.attempt}, tree ${o.run.testedTree?.slice(0, 12) ?? "unknown"}; plan ${o.plan.class}${o.plan.full ? " (full)" : ""}, planner ${o.plan.planner?.version} ${o.plan.planner?.revision}, policy ${o.plan.policy?.version} ${o.plan.policy?.revision}. ${o.verdict === "complete" ? "Complete." : "Partial: see gaps."}`,
    "",
    `| | passed | failed | flaky | skipped | unknown |`,
    `| --- | --- | --- | --- | --- | --- |`,
    `| selected | ${s.passed} | ${s.failed} | ${s.flaky} | ${s.skipped} | ${s.unknown} |`,
    `| omitted | ${m.passed} | ${m.failed} | ${m.flaky} | ${m.skipped} | ${m.unknown} |`,
    "",
    `Selection misses: ${o.missCount ?? o.misses.length}${(o.missCount ?? o.misses.length) > 20 ? " (the first 20 listed)" : ""}; the prediction alone: ${o.predictionMissCount ?? o.predictionMisses.length}`,
  );
  for (const x of o.misses.slice(0, 20))
    lines.push(`- ${x.unit} (${x.env}): ${x.test}`);
  if (o.check)
    lines.push(
      `\n\`check\`: ${o.check.conclusion}, ${o.check.attribution} (the prediction: ${o.check.predictionAttribution}).`,
    );
  if (o.unobserved.length)
    lines.push(
      `\nUnobserved units: ${o.unobservedCount ?? o.unobserved.length} (${o.unobserved.filter((u) => u.selected).length} selected among those listed).`,
    );
  if (o.gaps.length) {
    lines.push("", "Gaps in collection (not verification failures):");
    for (const g of o.gaps.slice(0, 20)) lines.push(`- ${g}`);
  }
  return lines.join("\n") + "\n";
}

// ---------------------------------------------------------------------------
// The evidence branch: the durable copy of the summary, outside main's
// history. It holds observations.json.gz and a README, and each update
// merges with what is there, so a collection never loses a record an
// earlier one kept. Nothing on the branch is ever run.

const evidenceFile = "observations.json.gz";
const evidenceReadme = `# Verification plan observations

This branch holds the durable record of how each pull request run's
verification plan compared with its exhaustive results (#879): one
compact record per run attempt in \`${evidenceFile}\`
(\`tangent-garden/verification-observations\` v1, gzipped JSON). Records
name runs, trees, plan revisions, outcome counts and missed tests; no logs,
paths or machine details.

Plans narrow local runs only: the owner decided in #877 that pull request
runs stay exhaustive. The record shows when a local plan left out a check
it needed.

Read it from a checkout of main:

    make verification-observations ARGS="--from-branch verification-evidence"

The \`Record verification observations\` workflow and
\`make verification-observations ARGS="... --publish verification-evidence"\`
update it. See docs/contributing.md, Verification plan.
`;
const gitIn = (cwd, args, input) =>
  execFileSync("git", args, {
    cwd,
    input,
    encoding: input instanceof Buffer ? undefined : "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: 256 * 2 ** 20,
  });

// The branch's summary, or null when the branch or file is absent.
export function readEvidence({
  cwd = process.cwd(),
  remote = "origin",
  branch,
}) {
  try {
    gitIn(cwd, [
      "fetch",
      "-q",
      remote,
      `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`,
    ]);
  } catch {
    return null;
  }
  let raw;
  try {
    raw = gitIn(
      cwd,
      ["show", `refs/remotes/${remote}/${branch}:${evidenceFile}`],
      Buffer.alloc(0),
    );
  } catch {
    return null;
  }
  const s = JSON.parse(gunzipSync(raw).toString("utf8"));
  if (s.schema !== summarySchema || s.version !== summaryVersion)
    throw new Error(
      `${branch}:${evidenceFile} is not a ${summarySchema} v${summaryVersion} summary`,
    );
  return s;
}

// Merges a summary into the branch and pushes it, fetching and merging
// again when another collection pushed first.
const sameRecords = (a, b) =>
  JSON.stringify(a.records) === JSON.stringify(b.records);

export function publishSummary({
  cwd = process.cwd(),
  remote = "origin",
  branch,
  summary,
  beforePush = () => {},
  attempts = 4,
}) {
  for (let attempt = 1; ; attempt++) {
    const existing = readEvidence({ cwd, remote, branch });
    const parent = existing
      ? gitIn(cwd, ["rev-parse", `refs/remotes/${remote}/${branch}`]).trim()
      : null;
    const merged = existing ? mergeSummaries(existing, summary) : summary;
    // Nothing new: leave the branch as it is.
    if (existing && sameRecords(existing, merged))
      return { commit: null, unchanged: true, summary: merged };
    const blob = (bytes) =>
      gitIn(cwd, ["hash-object", "-w", "--stdin"], Buffer.from(bytes))
        .toString()
        .trim();
    const tree = gitIn(
      cwd,
      ["mktree"],
      Buffer.from(
        `100644 blob ${blob(evidenceReadme)}\tREADME.md\n` +
          `100644 blob ${blob(gzipSync(JSON.stringify(merged) + "\n"))}\t${evidenceFile}\n`,
      ),
    )
      .toString()
      .trim();
    const t = merged.totals;
    const commit = gitIn(
      cwd,
      [
        "commit-tree",
        tree,
        ...(parent ? ["-p", parent] : []),
        "-m",
        `Record verification observations (${t.observed} observed, ${t.misses} misses, ${t.runs} runs)`,
      ],
      Buffer.alloc(0),
    )
      .toString()
      .trim();
    beforePush();
    try {
      gitIn(
        cwd,
        ["push", "-q", remote, `${commit}:refs/heads/${branch}`],
        Buffer.alloc(0),
      );
      return { commit, summary: merged };
    } catch (error) {
      if (attempt >= attempts) throw error;
    }
  }
}

// ---------------------------------------------------------------------------
// GitHub: read-only.

let requests = 0;
function gh(path, { raw = false } = {}) {
  requests++;
  const out = execFileSync("gh", ["api", "--method", "GET", path], {
    encoding: raw ? "buffer" : "utf8",
    maxBuffer: 256 * 2 ** 20,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return raw ? out : JSON.parse(out);
}
const firstLine = (error) =>
  String(error.stderr || error.message || error)
    .trim()
    .split("\n")[0];

// The JSON files inside an artifact's archive, never extracted.
export const artifactJson = (repo, id) =>
  zipJson(gh(`repos/${repo}/actions/artifacts/${id}/zip`, { raw: true }));
export function zipJson(zip) {
  const dir = mkdtempSync(join(tmpdir(), "verify-observe-"));
  try {
    const path = join(dir, "artifact.zip");
    writeFileSync(path, zip);
    return execFileSync("unzip", ["-Z1", path], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    })
      .split("\n")
      .filter((m) => /^[\w.-]+\.json$/.test(m))
      .map((member) => ({
        member,
        json: JSON.parse(
          execFileSync("unzip", ["-p", path, member], {
            encoding: "utf8",
            maxBuffer: 256 * 2 ** 20,
          }),
        ),
      }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const newest = (artifacts, name) =>
  artifacts
    .filter((a) => a.name === name)
    .sort((a, b) => ms(b.created_at) - ms(a.created_at) || b.id - a.id)[0] ??
  null;

// The job a report belongs to, by name: a shard's timings, WebKit's report.
const reportOf = (jobName) => {
  const { kind, shard } = jobKind(jobName);
  if (kind === "chromium") return `chromium-test-timings-${shard}`;
  if (kind === "go") return `race-test-timings-${shard}`;
  if (kind === "webkit") return "webkit-test-report";
  return null;
};
// A rerun lists every job again; one it carried over from an earlier
// attempt has that attempt's times. The attempt a job actually ran in is
// the earliest whose list holds it with the same times.
export function sourceAttempts(byAttempt) {
  const out = new Map();
  for (const [attempt, jobs] of [...byAttempt].sort((a, b) => a[0] - b[0]))
    for (const j of jobs) {
      const key = `${j.name} ${j.started_at} ${j.completed_at}`;
      if (!out.has(key)) out.set(key, attempt);
      j.sourceAttempt = out.get(key);
    }
}
// Which attempt uploaded an artifact: the one whose job of that report was
// running when it arrived. An upload lands as its job ends, so a report
// just after a job's end (within two minutes) is that job's only when no
// other attempt's job of the same report had started since. Anything less
// clear is no attempt's: a gap, never another attempt's evidence.
export function artifactAttempt(artifact, byAttempt) {
  const t = ms(artifact.created_at);
  const runs = [];
  for (const [attempt, jobs] of byAttempt)
    for (const j of jobs)
      if (
        reportOf(j.name) === artifact.name &&
        (j.sourceAttempt ?? attempt) === attempt &&
        j.started_at &&
        j.completed_at
      )
        runs.push({
          attempt,
          start: ms(j.started_at),
          end: ms(j.completed_at),
        });
  const during = runs.filter((r) => r.start <= t && t <= r.end);
  if (during.length) return during.length === 1 ? during[0].attempt : null;
  const after = runs.filter(
    (r) =>
      r.end < t &&
      t - r.end <= 120_000 &&
      !runs.some((o) => o !== r && o.start > r.end && o.start <= t),
  );
  return after.length === 1 ? after[0].attempt : null;
}

// Everything one run attempt's comparison needs, read from GitHub. Each
// test job's report is the one its own attempt uploaded; a report another
// attempt uploaded is a gap, never this attempt's evidence.
export function collectAttempt(repo, id, attempt) {
  const gaps = [];
  const meta = gh(`repos/${repo}/actions/runs/${id}`);
  // Every attempt's jobs, later ones too, to say which attempt made a
  // report that is not this one's.
  const byAttempt = new Map();
  for (let a = 1; a <= Math.max(attempt, meta.run_attempt ?? 1); a++)
    byAttempt.set(
      a,
      gh(`repos/${repo}/actions/runs/${id}/attempts/${a}/jobs?per_page=100`)
        .jobs,
    );
  sourceAttempts(byAttempt);
  const jobs = byAttempt.get(attempt);
  const artifacts = gh(
    `repos/${repo}/actions/runs/${id}/artifacts?per_page=100`,
  ).artifacts;
  const results = { chromium: [], webkit: [], go: [], artifacts: [] };
  for (const j of jobs) {
    const name = reportOf(j.name);
    if (!name || j.conclusion === "skipped") continue;
    const source = j.sourceAttempt ?? attempt;
    const own = artifacts.filter(
      (a) => a.name === name && artifactAttempt(a, byAttempt) === source,
    );
    const a = own.sort(
      (x, y) => ms(y.created_at) - ms(x.created_at) || y.id - x.id,
    )[0];
    const entry = { name, attempt: source, status: "read", passes: [] };
    results.artifacts.push(entry);
    if (!a) {
      const other = artifacts.find((x) => x.name === name);
      entry.status = other
        ? `uploaded by attempt ${artifactAttempt(other, byAttempt) ?? "unknown"}, not attempt ${source}`
        : `missing from attempt ${source}`;
      continue;
    }
    if (a.expired) {
      entry.status = "expired";
      continue;
    }
    try {
      const files = artifactJson(repo, a.id);
      let n = 0;
      for (const { member, json } of files) {
        if (name.startsWith("race")) {
          const r = goResults(json, { attempt: source });
          entry.passes.push(json.mode === "native" ? "native" : "race");
          results.go.push(...r);
          n +=
            r.filter((x) => x.status !== "incomplete").length +
            Object.keys(json.packages ?? {}).length;
        } else {
          const env = name.startsWith("webkit") ? "webkit" : "chromium";
          const r = chromiumResults(json, { env, attempt: source });
          results[env].push(...r);
          n += r.length;
        }
        void member;
      }
      if (!n) entry.status = "empty";
    } catch (error) {
      entry.status = `unreadable (${firstLine(error)})`;
    }
  }
  let plan = null;
  const planArtifact = newest(artifacts, "verification-plan");
  if (planArtifact) {
    if (planArtifact.expired)
      gaps.push("the verification-plan artifact expired");
    else
      try {
        plan = artifactJson(repo, planArtifact.id)[0]?.json ?? null;
      } catch (error) {
        gaps.push(
          `the verification-plan artifact is unreadable (${firstLine(error)})`,
        );
      }
  }
  const run = {
    id,
    attempt,
    event: meta.event,
    pr: meta.pull_requests?.[0]?.number ?? plan?.run?.pr ?? null,
    headSha: meta.head_sha,
    testedTree: testedTree(artifacts).tree,
  };
  return { plan, run, jobs, results, gaps, artifacts };
}

function ciObservation(repo, id, attempt, { plan: given, replayed } = {}) {
  try {
    const c = collectAttempt(repo, id, attempt);
    return observe({ ...c, ...(given && { plan: given }), replayed });
  } catch (error) {
    return observe({
      plan: null,
      run: { id, attempt },
      jobs: [],
      results: { chromium: [], webkit: [], go: [], artifacts: [] },
      gaps: [`the run could not be read: ${firstLine(error)}`],
      replayed,
    });
  }
}

// Verify's pull request runs: one by id, a range of run numbers, one
// pull request's, or the last N days'.
function listRuns(repo, { runs, pr, days, runId }) {
  if (runId) {
    const r = gh(`repos/${repo}/actions/runs/${runId}`);
    return r.event === "pull_request" ? [r] : [];
  }
  const [lo, hi] = runs ? runs.split("-").map(Number) : [0, Infinity];
  const since = days ? Date.now() - days * 86_400_000 : 0;
  const out = [];
  for (let page = 1; page <= 30; page++) {
    const batch = gh(
      `repos/${repo}/actions/workflows/ci.yml/runs?event=pull_request&per_page=100&page=${page}`,
    ).workflow_runs;
    for (const r of batch)
      if (
        r.run_number >= lo &&
        r.run_number <= (hi || Infinity) &&
        ms(r.created_at) >= since &&
        (!pr || r.pull_requests?.some((p) => p.number === pr))
      )
        out.push(r);
    if (
      batch.length < 100 ||
      batch.some((r) => r.run_number < lo || ms(r.created_at) < since)
    )
      break;
  }
  return out;
}

// Each attempt of each run: its stored observation, or one derived from
// its own records, or why there is none. `known` holds records already
// kept (the evidence branch): an observed one is not fetched again.
// A run without a plan predates the planner only when its own `changes`
// job ran no plan step; otherwise the missing plan is a gap.
function planlessEntry(repo, id, attempt, run) {
  let jobs;
  try {
    jobs = gh(
      `repos/${repo}/actions/runs/${id}/attempts/${attempt}/jobs?per_page=100`,
    ).jobs;
  } catch (error) {
    return {
      status: "missing",
      run,
      reason: `no verification-plan artifact, and the jobs are unreadable (${firstLine(error)})`,
    };
  }
  const changes = jobs.find((j) => j.name === "changes");
  if (
    changes?.steps?.length &&
    !changes.steps.some((st) => /verify-plan\.mjs/.test(st.name))
  )
    return { status: "before planner", run };
  return {
    status: "missing",
    run,
    reason: changes?.steps?.length
      ? "no verification-plan artifact, though the plan step ran"
      : "no verification-plan artifact, and whether the plan step ran is unknown",
  };
}

export function collect(repo, list, { known = new Map() } = {}) {
  const entries = [];
  const runs = [...list].sort((a, b) => a.id - b.id);
  for (const r of runs) {
    const pr = r.pull_requests?.[0]?.number ?? null;
    const latest = r.run_attempt ?? 1;
    let artifacts = null;
    const artifactsOf = () =>
      (artifacts ??= gh(
        `repos/${repo}/actions/runs/${r.id}/artifacts?per_page=100`,
      ).artifacts);
    for (let attempt = 1; attempt <= latest; attempt++) {
      const run = { id: r.id, attempt, pr };
      if (known.get(`${r.id}-${attempt}`)?.status === "observed") continue;
      if (attempt === latest && r.status !== "completed") {
        entries.push({ status: "pending", run });
        continue;
      }
      if (attempt === latest && r.conclusion === "cancelled") {
        const newer = list.some(
          (x) => x.id > r.id && x.pull_requests?.some((p) => p.number === pr),
        );
        entries.push({ status: newer ? "superseded" : "cancelled", run });
        continue;
      }
      try {
        artifactsOf();
      } catch (error) {
        // Every attempt left is accounted for, none dropped.
        for (let a = attempt; a <= latest; a++)
          entries.push({
            status: "missing",
            run: { ...run, attempt: a },
            reason: `artifacts unreadable (${firstLine(error)})`,
          });
        break;
      }
      const hasPlan = Boolean(newest(artifacts, "verification-plan"));
      const stored = newest(artifacts, `verification-observation-${attempt}`);
      if (stored?.expired) {
        entries.push({
          status: "missing",
          run,
          reason: `verification-observation-${attempt} expired`,
        });
        continue;
      }
      if (stored) {
        try {
          const o = artifactJson(repo, stored.id)[0]?.json;
          if (
            validObservation(o) &&
            o.run.id === r.id &&
            o.run.attempt === attempt
          )
            entries.push({ status: "observed", observation: o });
          else
            entries.push({
              status: "missing",
              run,
              reason: "the stored observation is malformed",
            });
        } catch (error) {
          entries.push({
            status: "missing",
            run,
            reason: `the stored observation is unreadable (${firstLine(error)})`,
          });
        }
        continue;
      }
      if (!hasPlan) {
        entries.push(planlessEntry(repo, r.id, attempt, run));
        continue;
      }
      // No stored observation (the observe job did not run for this
      // attempt): derive it from the attempt's own records.
      const o = ciObservation(repo, r.id, attempt);
      entries.push(
        o.verdict === "unavailable"
          ? { status: "missing", run, reason: o.gaps.join("; ") }
          : { status: "observed", observation: o },
      );
    }
  }
  return entries;
}

// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const opts = {
    mode: ["collect", "replay"].includes(argv[0]) ? argv[0] : "ci",
  };
  const rest = opts.mode === "ci" ? argv : argv.slice(1);
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    const value = () => rest[++i];
    if (a === "--ci") opts.ci = true;
    else if (a === "--out") opts.out = value();
    else if (a === "--runs") opts.runs = value();
    else if (a === "--pr") opts.pr = Number(value());
    else if (a === "--summary") opts.summary = value();
    else if (a === "--merge") opts.merge = value();
    else if (a === "--from-summary") opts.fromSummary = value();
    else if (a === "--from-branch") opts.fromBranch = value();
    else if (a === "--publish") opts.publish = value();
    else if (a === "--days") opts.days = Number(value());
    else if (a === "--run") opts.run = Number(value());
    else if (a === "--attempt") opts.attempt = Number(value());
    else if (a === "--plan") opts.plan = value();
    else if (a === "--run-id") opts.runId = Number(value());
    else throw new Error(`unknown option ${a}`);
  }
  return opts;
}

export function repository(env, cwd = process.cwd()) {
  if (env.GH_REPO) return env.GH_REPO;
  const url = execFileSync("git", ["remote", "get-url", "origin"], {
    cwd,
    encoding: "utf8",
  }).trim();
  const m = /github\.com[:/](.+?)(?:\.git)?$/.exec(url);
  if (!m)
    throw new Error(
      `cannot tell the GitHub repository from ${url}; set GH_REPO`,
    );
  return m[1];
}

function main(argv, env, log) {
  const opts = parseArgs(argv);
  if (opts.mode === "ci") {
    const id = Number(env.RUN_ID);
    const attempt = Number(env.RUN_ATTEMPT) || 1;
    let o;
    try {
      o = ciObservation(repository(env), id, attempt);
    } catch (error) {
      o = observe({
        plan: null,
        run: { id, attempt },
        jobs: [],
        results: { chromium: [], webkit: [], go: [], artifacts: [] },
        gaps: [firstLine(error)],
      });
    }
    if (opts.out) writeFileSync(opts.out, JSON.stringify(o, null, 2) + "\n");
    const text = observationMarkdown(o);
    log(text);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, text);
    if (o.verdict !== "complete")
      log(
        `::notice::Verification plan observation ${o.verdict}: ${o.gaps.slice(0, 3).join("; ")}`,
      );
    return 0;
  }
  if (opts.mode === "replay") {
    // A plan made now, compared with a past run's results: the recovery
    // when a run's own plan is missing. The observation says so, and its
    // plan postdates the results.
    if (!opts.run || !opts.plan)
      throw new Error("replay needs --run <id> and --plan <plan.json>");
    const o = ciObservation(repository(env), opts.run, opts.attempt || 1, {
      plan: JSON.parse(readFileSync(opts.plan, "utf8")),
      replayed: true,
    });
    if (opts.out) writeFileSync(opts.out, JSON.stringify(o, null, 2) + "\n");
    log(`Replayed with a plan made after the run (${opts.plan}).\n`);
    if (opts.publish) {
      const published = publishSummary({
        branch: opts.publish,
        summary: summarize([{ status: "observed", observation: o }], {
          collectedAt: new Date().toISOString(),
          repository: repository(env),
          from: `replay of run ${opts.run}`,
        }),
      });
      log(
        published.unchanged
          ? `${opts.publish}: nothing new to record.`
          : `${opts.publish}: recorded as ${published.commit.slice(0, 12)}.`,
      );
    }
    log(observationMarkdown(o));
    return 0;
  }
  if (opts.fromSummary || opts.fromBranch) {
    const summary = opts.fromSummary
      ? readSummary(opts.fromSummary)
      : readEvidence({ branch: opts.fromBranch });
    if (!summary) throw new Error(`no summary on ${opts.fromBranch}`);
    log(summaryMarkdown(summary));
    return 0;
  }
  if (!opts.runs && !opts.pr && !opts.days && !opts.runId)
    throw new Error(
      "collect needs --runs FROM-TO, --pr N, --days N or --run-id ID",
    );
  const repo = repository(env);
  // What the evidence branch already holds is not fetched again.
  const stored = opts.publish ? readEvidence({ branch: opts.publish }) : null;
  const earlier =
    opts.merge && existsSync(opts.merge) ? readSummary(opts.merge) : null;
  const known = new Map(
    [...(stored?.records ?? []), ...(earlier?.records ?? [])]
      .filter((r) => !r.replayed)
      .map((r) => [`${r.run.id}-${r.run.attempt}`, r]),
  );
  const entries = collect(repo, listRuns(repo, opts), { known });
  let summary = summarize(entries, {
    collectedAt: new Date().toISOString(),
    repository: repo,
    from: opts.runId
      ? `run ${opts.runId}`
      : opts.runs
        ? `runs ${opts.runs}`
        : opts.pr
          ? `pull request ${opts.pr}`
          : `the last ${opts.days} days`,
  });
  if (earlier) summary = mergeSummaries(earlier, summary);
  if (opts.publish) {
    const published = publishSummary({ branch: opts.publish, summary });
    summary = published.summary;
    log(
      published.unchanged
        ? `${opts.publish}: nothing new to record.`
        : `${opts.publish}: recorded as ${published.commit.slice(0, 12)}.`,
    );
  }
  summary = { ...summary, collection: { requests } };
  if (opts.summary) writeSummaryFile(opts.summary, summary);
  log(summaryMarkdown(summary));
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
  try {
    process.exitCode = main(process.argv.slice(2), process.env, (s) =>
      console.log(s),
    );
  } catch (error) {
    console.error(`verify-observe: ${error.message}`);
    // In CI nothing may fail the run; a collection by hand reports.
    process.exitCode = process.argv.includes("--ci") ? 0 : 2;
  }
