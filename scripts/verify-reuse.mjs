// What a reviewer's local run may take from CI instead of running it again
// (#920), and what an implementer's leaves to CI for that run (`leaveToCi`,
// #930). Every pull request run is exhaustive, so once a reviewer has
// pushed a fix, CI runs the same Chromium spec files on the same tree as
// `make verify-change ARGS="--role reviewer"` would, sooner. This module
// decides, spec file by spec file, whether that run proves the obligation,
// and otherwise says why not; scripts/verify-change.mjs runs the rest here.
//
// A credit is never a color. It needs all of:
// - this candidate: a clean working tree, on main as GitHub has it now, and
//   the one open pull request whose head it is;
// - checking code no pull request supplies: every file the planner answers
//   with the full suite, and the modules below, as the base has them;
// - Verify's own pull request run of that head, not canceled, and from each
//   shard's own report the commit it checked out: GitHub's merge of this
//   base and this head, holding exactly this tree;
// - a shard that passed at every attempt, with the one report its latest
//   execution uploaded, holding the spec files this tree's packing gives it
//   and made with the settings the candidate's own listing shows;
// - every case the candidate lists for the file, once, passed the first
//   time: a skip, a retry or an expected failure is not a pass.
//
// Only Chromium spec files qualify: they are most of a local run (2,812 of
// 3,284 s for #916's correction). Go, WebKit and the other checks run
// beside the build and the artwork in a few minutes, so taking them from CI
// would save nothing and lose what only this machine shows.
//
// It reads GitHub with GET requests through `gh`, and JSON out of artifact
// archives. It never runs anything an artifact holds.
//
//   make verification-reuse RUN=<id> [ARGS="--at <UTC time>"]
//       What a past run would have proved for the tree checked out here,
//       at its end or at a time during it. A replay credits nothing.
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { packShards, shardSeconds } from "../tests/shards.ts";
import { stageEnvironment, workingTree } from "./pre-pr.mjs";
import { jobKind, testedTree } from "./verification-cost.mjs";
import {
  artifactAttempt,
  repository,
  sourceAttempts,
  zipJson,
} from "./verify-observe.mjs";
import { chromiumIgnore } from "./verify-plan-policy.mjs";
import { classify } from "./verify-plan.mjs";

const workflow = ".github/workflows/ci.yml";
const runner = "ubuntu-latest";
const project = "chromium";
const ciArguments = ["test", "--reporter=dot,json"];
const short = (sha) => (sha ? String(sha).slice(0, 12) : "unknown");
const fileOf = (unit) => /^chromium:tests\/([^/]+\.spec\.ts)$/.exec(unit)?.[1];
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const canceled = (conclusion) =>
  conclusion === "cancelled" ? "canceled" : conclusion;

// ---------------------------------------------------------------------------
// The checking code.

// This module and scripts/verify-change.mjs, with everything they load.
export const checkingCode = [
  "scripts/go-race-durations.mjs",
  "scripts/go-race.mjs",
  "scripts/pre-pr.mjs",
  "scripts/race-record.mjs",
  "scripts/test-durations.mjs",
  "scripts/verification-cost.mjs",
  "scripts/verify-change.mjs",
  "scripts/verify-graph.mjs",
  "scripts/verify-observe.mjs",
  "scripts/verify-plan-policy.mjs",
  "scripts/verify-plan.mjs",
  "scripts/verify-reuse.mjs",
  "scripts/webkit-relevance.mjs",
  "tests/shards.ts",
];

// A path a credit rests on: that code, and whatever the planner itself
// answers with the full suite (CI, the toolchain, the build, the machinery
// that decides what runs).
export const trustedPath = (path) =>
  checkingCode.includes(path) || classify(path)?.effect === "full";

const git = (cwd, args) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 256 * 2 ** 20,
  });

// The trusted files that differ from the base's: in the candidate, and in
// the copy that is running, which may be another checkout's.
export function trustedProblems({
  cwd,
  base,
  tree,
  running = join(dirname(fileURLToPath(import.meta.url)), ".."),
  names = checkingCode,
}) {
  const out = new Set(
    git(cwd, [
      "diff-tree",
      "-r",
      "-z",
      "--name-only",
      "--no-renames",
      base,
      tree,
    ])
      .split("\0")
      .filter((p) => p && trustedPath(p)),
  );
  for (const name of names) {
    let same = false;
    try {
      same =
        readFileSync(join(running, name), "utf8") ===
        git(cwd, ["show", `${base}:${name}`]);
    } catch {
      // Absent on one side: not the base's.
    }
    if (!same) out.add(name);
  }
  return [...out].sort();
}

// ---------------------------------------------------------------------------
// Cases and shards.

// A Playwright report's Chromium cases: each file's, by id, position and
// full title, with every result reported for it.
export function caseList(report) {
  const out = new Map();
  const walk = (suite, file, titles) => {
    for (const spec of suite.specs ?? [])
      for (const t of spec.tests ?? []) {
        if (t.projectName !== project) continue;
        const key = `${spec.id} ${spec.line}:${spec.column} ${[...titles, spec.title].join(" › ")}`;
        const cases = out.get(file) ?? new Map();
        cases.set(key, [...(cases.get(key) ?? []), t]);
        out.set(file, cases);
      }
    for (const child of suite.suites ?? [])
      walk(child, file, [...titles, child.title]);
  };
  for (const suite of report?.suites ?? []) walk(suite, suite.file, []);
  return out;
}
const titleOf = (key) => key.split(" ").slice(2).join(" ");

// Why one case is no pass, or null.
function caseProblem(tests) {
  if (tests.length !== 1) return "is reported twice";
  const [t] = tests;
  if (t.status !== "expected") return `is ${t.status ?? "unknown"} in CI`;
  if (t.results?.length !== 1)
    return `has ${plural(t.results?.length ?? 0, "result")} in CI`;
  if (t.expectedStatus !== "passed" || t.results[0].status !== "passed")
    return `is ${t.results[0].status} in CI, not passed`;
  return null;
}

// Why a file's cases in a report do not prove the candidate's, or null.
function fileProblem(listed, reported) {
  if (!listed?.size) return "the candidate lists no test in it";
  for (const [key] of listed)
    if (!reported?.has(key)) return `CI has no result for “${titleOf(key)}”`;
  for (const [key, tests] of reported) {
    if (!listed.has(key))
      return `CI ran “${titleOf(key)}”, which the candidate does not list`;
    const problem = caseProblem(tests);
    if (problem) return `“${titleOf(key)}” ${problem}`;
  }
  return null;
}

// Chromium's shard count in ci.yml, which a run that has listed no job yet
// will use: a credit needs the candidate's workflow to be the base's.
export const shardCount = (text) =>
  Number(
    /name: chromium \(\$\{\{[\s\S]*?\n +total: \[(\d+)\]/.exec(text)?.[1],
  ) || null;

// The spec files CI's packing gives each of `total` shards.
export const packing = (names, durations) => (total) =>
  packShards(
    names.filter((f) => f.endsWith(".spec.ts") && !chromiumIgnore.test(f)),
    durations,
    total,
  );

const settingsOf = (config) =>
  JSON.stringify(
    (config?.projects ?? []).map(({ name, retries, repeatEach, timeout }) => ({
      name,
      retries,
      repeatEach,
      timeout,
    })),
  );

// Why a shard's report is not of this run, made as the workflow makes it,
// or null. The commit it names is checked apart.
function reportProblem(json, { run, pr, listing }) {
  const config = json?.config;
  if (!config) return "its report holds no settings";
  const ci = config.metadata?.ci ?? {};
  const commit = config.metadata?.gitCommit?.hash;
  if (!commit || ci.commitHash !== commit)
    return "its report names no single commit";
  if (!String(ci.buildHref).endsWith(`/actions/runs/${run.id}`))
    return "its report is another run's";
  if (!String(ci.prHref).endsWith(`/pull/${pr}`))
    return "its report is another pull request's";
  if (config.version !== listing.config?.version)
    return `it ran Playwright ${config.version}, not ${listing.config?.version}`;
  const args = config.argv?.slice(2) ?? [];
  if (JSON.stringify(args) !== JSON.stringify(ciArguments))
    return `its command was not the workflow's (${args.join(" ")})`;
  if (settingsOf(config) !== settingsOf(listing.config) || config.shard)
    return "its settings are not the candidate's";
  const server = config.webServer;
  if (
    !server ||
    server.reuseExistingServer !== false ||
    server.command !== listing.config?.webServer?.command
  )
    return "it did not serve its own build (server)";
  if (json.errors?.length) return "it reported an error outside any test";
  return null;
}

// ---------------------------------------------------------------------------
// The decision.

// Problems that leave nothing to credit, the first kind found. With no spec
// file in question (`crediting` false: --recheck after a run that took
// nothing), whose code decides a credit, or wrote the reports, does not
// matter; where main, the head and the run stand still does.
function refusals(
  { candidate: c, live, run, artifacts },
  { early, crediting = true } = {},
) {
  if (c.dirty)
    return ["the candidate has uncommitted or untracked work CI never saw"];
  if (crediting && c.untrusted.length)
    return [
      `what decides a credit is not the base's: ${c.untrusted.slice(0, 5).join(", ")}${c.untrusted.length > 5 ? ` and ${c.untrusted.length - 5} more` : ""}`,
    ];
  if (c.base?.ref !== "origin/main")
    return [`the plan compares ${c.base?.ref ?? "nothing"}, not origin/main`];
  if (c.base.mergeBase !== c.base.commit)
    return ["main has moved since the merge base: integrate it first"];
  if (live.base !== c.base.commit)
    return [
      `main is now at ${short(live.base)}, not ${short(c.base.commit)}: fetch and integrate it`,
    ];
  const pulls = live.pulls.filter(
    (p) => p.state === "open" && p.head === c.head && p.baseRef === "main",
  );
  if (!pulls.length)
    return [
      `no open pull request into main has ${short(c.head)} as its head: push it first`,
    ];
  if (pulls.length > 1)
    return [`more than one open pull request has the head ${short(c.head)}`];
  if (crediting && pulls[0].headRepo !== c.repository)
    return ["the pull request comes from a fork"];
  if (early) return [];
  if (!run) return [`no Verify run of ${short(c.head)} yet`];
  if (crediting && run.headRepo !== c.repository)
    return ["the run is a fork's"];
  if (run.path !== workflow) return [`the run is of ${run.path}`];
  if (run.event !== "pull_request")
    return [`the run was started by ${run.event}, not the pull request`];
  if (run.headSha !== c.head) return ["the run is of another head"];
  if (run.conclusion === "cancelled") return ["the run was canceled"];
  // The names can only contradict: any step can upload one, so what a
  // shard tested comes from its own report and GitHub's commit.
  const named = testedTree(artifacts);
  if (named.evidence !== "none" && named.tree !== c.tree)
    return [
      `the run names another tested tree (${named.tree ? short(named.tree) : "more than one"})`,
    ];
  return [];
}

// One shard: `proved` with its cases, `pending`, or `local` with why.
function assessShard(k, total, files, state, pr) {
  const { candidate, run, byAttempt, artifacts, reports, commits } = state;
  const name = `chromium (${k}/${total})`;
  const jobs = (byAttempt.get(run.attempt) ?? []).filter(
    (j) => j.name === name,
  );
  const local = (reason) => ({ state: "local", reason, shard: k });
  if (!jobs.length)
    return run.status === "completed"
      ? local("the run has no job of this shard")
      : { state: "pending", job: null };
  if (jobs.length > 1) return local(`the run has ${jobs.length} such jobs`);
  const [job] = jobs;
  const source = job.sourceAttempt ?? run.attempt;
  // An earlier execution that did not pass is evidence too: a rerun's pass
  // does not clear it.
  for (const [attempt, list] of byAttempt)
    for (const j of list)
      if (
        j.name === name &&
        attempt < run.attempt &&
        (j.sourceAttempt ?? attempt) !== source &&
        j.conclusion !== "success"
      )
        return local(
          `attempt ${attempt} ended ${canceled(j.conclusion) ?? j.status}, which a rerun does not clear`,
        );
  // So is another run of this head: a pull request closed and reopened, say.
  for (const o of state.others ?? [])
    if (o.name === name && o.conclusion !== "success")
      return local(
        `run ${o.run}, attempt ${o.attempt}, of this head ended ${canceled(o.conclusion) ?? o.status}`,
      );
  if (job.status !== "completed") return { state: "pending", job };
  if (job.conclusion !== "success")
    return local(`the shard ended ${canceled(job.conclusion)}`);
  if (!job.labels?.includes(runner))
    return local(`it did not run on ${runner}`);
  const own = artifacts.filter(
    (a) =>
      a.name === `chromium-test-timings-${k}` &&
      artifactAttempt(a, byAttempt) === source,
  );
  if (!own.length) return local(`no report from attempt ${source}`);
  if (own.length > 1) return local(`${own.length} reports from one attempt`);
  if (own[0].expired) return local("its report has expired");
  const read = reports.get(own[0].id);
  if (!read?.json) return local(`its report: ${read?.error ?? "not read"}`);
  const problem = reportProblem(read.json, {
    run,
    pr,
    listing: state.listing,
  });
  if (problem) return local(problem);
  const merge = read.json.config.metadata.gitCommit.hash;
  const commit = commits.get(merge);
  if (!commit) return local(`GitHub shows no commit ${short(merge)}`);
  if (commit.tree !== candidate.tree)
    return local(
      `it tested tree ${short(commit.tree)}, not ${short(candidate.tree)}`,
    );
  if (
    commit.parents.length !== 2 ||
    commit.parents[0] !== candidate.base.commit
  )
    return local(`it tested a merge with another base`);
  if (commit.parents[1] !== candidate.head)
    return local(`it tested a merge of another head`);
  const cases = caseList(read.json);
  const reported = [...cases.keys()].sort().join(" ");
  if (reported !== [...files].sort().join(" "))
    return local("its report holds other spec files than the shard was given");
  return {
    state: "proved",
    cases,
    merge,
    provenance: {
      shard: k,
      attempt: source,
      artifact: own[0].id,
      digest: own[0].digest ?? null,
    },
  };
}

// What CI shows failing on this tree, beside anything credited.
function failuresOf({ run, byAttempt, artifacts, reports }) {
  const out = [];
  for (const j of byAttempt.get(run.attempt) ?? []) {
    if (j.status !== "completed") continue;
    if (["success", "skipped", "neutral"].includes(j.conclusion)) continue;
    const { kind, shard } = jobKind(j.name);
    const source = j.sourceAttempt ?? run.attempt;
    const tests = [];
    if (kind === project)
      for (const a of artifacts) {
        if (a.name !== `chromium-test-timings-${shard}`) continue;
        if (artifactAttempt(a, byAttempt) !== source) continue;
        for (const [file, cases] of caseList(reports.get(a.id)?.json))
          for (const [key, list] of cases)
            if (list.some((t) => t.status === "unexpected"))
              tests.push(`${file} › ${titleOf(key)}`);
      }
    out.push(
      `${j.name}, attempt ${source}, ${canceled(j.conclusion)}${tests.length ? `: ${tests.slice(0, 20).join("; ")}` : ""}`,
    );
  }
  return out;
}

// Files that run here, by reason, with the shards a reason is about.
export function groupReasons(owed) {
  const groups = new Map();
  for (const { reason, shard } of owed) {
    const g = groups.get(reason) ?? { n: 0, shards: new Set() };
    g.n++;
    if (shard) g.shards.add(shard);
    groups.set(reason, g);
  }
  return [...groups].map(([reason, { n, shards }]) => {
    const list = [...shards].sort((a, b) => a - b);
    return `${plural(n, "spec file")}${list.length ? ` (shard${list.length === 1 ? "" : "s"} ${list.join(", ")})` : ""}: ${reason}`;
  });
}

// What the evidence in `state` proves of the `wanted` units. Pure.
export function assess(state, wanted) {
  const units = new Map();
  const { candidate, live, run } = state;
  const refused = refusals(state, { crediting: wanted.length > 0 });
  const pr = live.pulls.find(
    (p) => p.state === "open" && p.head === candidate.head,
  )?.number;
  const summary = run && {
    id: run.id,
    attempt: run.attempt,
    pr: pr ?? null,
    status: run.status,
    conclusion: run.conclusion ?? null,
    merge: null,
  };
  const result = {
    refused,
    run: summary,
    units,
    pending: [],
    failures: [],
    // Nothing else is against it: the run may only be about to start.
    unstarted:
      refused.length > 0 && !run && !refusals(state, { early: true }).length,
  };
  if (refused.length) {
    for (const u of wanted)
      units.set(u, { state: "local", reason: refused.join("; ") });
    return result;
  }
  result.failures = failuresOf(state);
  const listed = caseList(state.listing);
  const totals = new Set(
    (state.byAttempt.get(run.attempt) ?? [])
      .map((j) => jobKind(j.name))
      .filter((j) => j.kind === project)
      .map((j) => j.shards),
  );
  const total =
    totals.size === 1
      ? [...totals][0]
      : !totals.size && run.status !== "completed"
        ? (state.total ?? null)
        : null;
  const packed = total ? state.packed(total) : [];
  const shards = packed.map((files, i) => ({
    files,
    ...assessShard(i + 1, total, files, state, pr),
  }));
  const nowhere =
    run.status !== "completed" && !totals.size
      ? { state: "pending" }
      : { state: "local", reason: "no shard of the run was given it" };
  for (const unit of wanted) {
    const file = fileOf(unit);
    if (!file) {
      units.set(unit, {
        state: "local",
        reason: "only Chromium spec files are taken from CI",
      });
      continue;
    }
    const s = shards.find((x) => x.files.includes(file));
    if (!s) units.set(unit, nowhere);
    else if (s.state !== "proved")
      units.set(unit, {
        state: s.state,
        ...(s.reason && { reason: s.reason, shard: s.shard }),
      });
    else {
      const problem = fileProblem(listed.get(file), s.cases.get(file));
      units.set(
        unit,
        problem
          ? { state: "local", reason: problem }
          : {
              state: "credited",
              cases: listed.get(file).size,
              ...s.provenance,
            },
      );
    }
  }
  summary.merge = shards.find((s) => s.merge)?.merge ?? null;
  const waitingFor = (files) =>
    wanted.filter(
      (u) => units.get(u).state === "pending" && files.includes(fileOf(u)),
    );
  result.pending = shards
    .map((s, i) => ({ shard: i + 1, job: s.job, files: s.files }))
    .filter((s) => waitingFor(s.files).length);
  return result;
}

// ---------------------------------------------------------------------------
// Waiting or running it here.

const secondsOf = (files, durations) => {
  const known = Object.values(durations);
  const mean = known.length
    ? known.reduce((a, b) => a + b, 0) / known.length
    : 60;
  return Object.fromEntries(files.map((f) => [f, durations[f] ?? mean]));
};

// How long the spec files take in a local run, from CI's recorded seconds.
// #916's two runs took 2,805 and 2,812 s here for files recorded at 21,899
// s in all: four faster workers. On a slower machine the estimate is low,
// so the run stops waiting too soon, which costs time and proves the same.
const localPace = 0.13;
export function localSeconds(units, durations) {
  const each = secondsOf(units.map(fileOf).filter(Boolean), durations);
  return localPace * Object.values(each).reduce((a, b) => a + b, 0);
}

// How much longer a shard is expected to run: its setup, about a minute and
// a half, and its files on CI's two workers. A shard past its estimate, or
// one no runner has taken, could end any time or not at all; the wait's own
// limit covers that.
const shardSetup = 90;
export function ciSeconds(job, files, durations, now) {
  const expected =
    shardSetup + shardSeconds(files, secondsOf(files, durations));
  const elapsed =
    job?.status === "in_progress" && job.started_at
      ? (now - Date.parse(job.started_at)) / 1000
      : 0;
  return Math.max(30, expected - elapsed);
}

// Which of `units` an implementer's run leaves to the pull request's own CI
// (#930): all of them when its slowest shard that holds one is expected to
// finish sooner than they would here, else none, with the reason. Both
// estimates are the ones `settle` waits by, for a run not started yet. It
// reads nothing from GitHub and proves nothing: a reviewer's run owes every
// unit left. So what that run could not take from CI is not left to it.
export function leaveToCi({ units, schedule, untrusted, ref }) {
  const { names, durations, total } = schedule;
  const none = (reason, seconds = {}) => ({
    units: [],
    reason,
    hereSeconds: null,
    ciSeconds: null,
    ...seconds,
  });
  if (untrusted.length)
    return none(
      `a reviewer could take nothing from CI: what decides that is not the base's: ${untrusted.slice(0, 5).join(", ")}${untrusted.length > 5 ? ` and ${untrusted.length - 5} more` : ""}`,
    );
  if (ref !== "origin/main")
    return none(`the plan compares ${ref ?? "nothing"}, not origin/main`);
  if (!total) return none("the workflow names no Chromium shard count");
  const files = units.map(fileOf);
  const holding = packing(
    [...new Set([...names, ...files])],
    durations,
  )(total).filter((shard) => files.some((f) => shard.includes(f)));
  if (!holding.length) return none("no shard would hold them");
  const seconds = {
    hereSeconds: localSeconds(units, durations),
    ciSeconds: Math.max(
      ...holding.map((shard) => ciSeconds(null, shard, durations, 0)),
    ),
  };
  return seconds.ciSeconds < seconds.hereSeconds
    ? { units, reason: null, ...seconds }
    : none(
        `CI is not expected sooner (about ${Math.ceil(seconds.ciSeconds / 60)} min, against ${Math.ceil(seconds.hereSeconds / 60)} here)`,
        seconds,
      );
}

const poll = 30;
const retries = 3;
// How long a head just pushed is given to start its run.
const startSeconds = 120;

// Takes what CI has proved, waiting for shards still running only while
// they are expected to end sooner than their files would have here, counted
// from when the wait began, or for `limit` seconds. A merge waits for CI
// anyway, so what this bounds is the reviewer's own verdict.
export async function settle({
  gather,
  wanted,
  localSeconds: here,
  ciSeconds: there,
  limit = null,
  now = Date.now,
  sleep = (s, signal) =>
    new Promise((done) => {
      const timer = setTimeout(done, s * 1000);
      signal?.addEventListener("abort", () => (clearTimeout(timer), done()), {
        once: true,
      });
    }),
  signal,
  log = () => {},
}) {
  const start = now();
  const waited = () => Math.round((now() - start) / 1000);
  let budget = null;
  let failed = 0;
  // Every failure seen, whatever a later read can still show.
  const seen = new Set();
  const give = (a, reason) => {
    const credited = [];
    const owed = [];
    for (const unit of wanted) {
      const u = a.units.get(unit);
      if (u.state === "credited") {
        const { state, ...rest } = u;
        void state;
        credited.push({ unit, ...rest });
      } else
        owed.push({
          unit,
          reason: u.reason ?? reason,
          ...(u.shard && { shard: u.shard }),
        });
    }
    return {
      credited,
      owed,
      refused: a.refused,
      failures: [...seen],
      run: a.run,
      waited: waited(),
      canceled: false,
    };
  };
  const none = (reason, stopped = false) => ({
    credited: [],
    owed: wanted.map((unit) => ({ unit, reason })),
    refused: [reason],
    failures: [...seen],
    run: null,
    waited: waited(),
    canceled: stopped,
  });
  for (;;) {
    if (signal?.aborted) return none("the run was stopped", true);
    let a;
    try {
      a = assess(await gather(wanted), wanted);
      failed = 0;
    } catch (error) {
      if (error.final) return none(error.message);
      const why = String(error.stderr || error.message)
        .trim()
        .split("\n")[0];
      if (++failed >= retries) return none(`GitHub could not be read: ${why}`);
      await sleep(5 * failed, signal);
      continue;
    }
    for (const f of a.failures)
      if (!seen.has(f)) {
        seen.add(f);
        log(`verify-change: CI shows a failure on this tree: ${f}`);
      }
    if (
      a.unstarted &&
      waited() < Math.min(startSeconds, limit ?? here(wanted))
    ) {
      await sleep(poll, signal);
      continue;
    }
    const pending = wanted.filter((u) => a.units.get(u).state === "pending");
    if (!pending.length) return give(a);
    budget ??= limit ?? here(pending);
    const remaining = a.pending.length
      ? Math.max(...a.pending.map((s) => there(s.job, s.files)))
      : there(null, pending.map(fileOf));
    if (limit === null ? waited() + remaining >= budget : waited() >= budget)
      return give(
        a,
        `CI had not finished it after ${waited()} s, ${limit === null ? "and it is expected sooner here" : "all the wait it was given"}`,
      );
    log(
      `verify-change: ${plural(pending.length, "spec file")} still running in CI, about ${Math.ceil(remaining / 60)} min; waiting up to ${Math.ceil((budget - waited()) / 60)} min more rather than running them here`,
    );
    await sleep(poll, signal);
  }
}

// ---------------------------------------------------------------------------
// Reading GitHub and the candidate.

// Why `gh` cannot work at all, however often it is asked, or null for an
// error that may pass.
export const ghProblem = ({ code, stderr = "" }) =>
  code === "ENOENT"
    ? "GitHub could not be read: gh is not installed"
    : code === 4 || /HTTP 401/.test(stderr)
      ? "GitHub could not be read: gh is not logged in"
      : null;

const gh = (path, { raw = false } = {}) =>
  new Promise((done, fail) =>
    execFile(
      "gh",
      ["api", "--method", "GET", path],
      {
        encoding: raw ? "buffer" : "utf8",
        maxBuffer: 256 * 2 ** 20,
        timeout: 60_000,
      },
      (error, out, stderr) => {
        if (error) {
          Object.assign(error, { stderr: String(stderr ?? "") });
          const problem = ghProblem(error);
          fail(
            problem
              ? Object.assign(new Error(problem), { final: true })
              : error,
          );
        } else done(raw ? out : JSON.parse(out));
      },
    ),
  );
// Absent is an answer, a commit GitHub was never given; no reply is not.
const orAbsent = (promise, absent) =>
  promise.catch((error) => {
    if (/HTTP (?:404|422)/.test(error.stderr ?? "")) return absent;
    throw error;
  });

// One archive's report, whole and as GitHub recorded it, or why not.
function readReport(artifact, zip) {
  const digest = `sha256:${createHash("sha256").update(zip).digest("hex")}`;
  if (artifact.digest && artifact.digest !== digest)
    return { error: "its digest does not match" };
  try {
    const found = zipJson(zip);
    return found.length === 1 && found[0].member === "test-timings.json"
      ? { json: found[0].json }
      : { error: "it is not one test-timings.json" };
  } catch (error) {
    return { error: `unreadable (${String(error.message).split("\n")[0]})` };
  }
}

// The working directory, as the evidence must describe it.
export function candidateState({ cwd, base, repo, running }) {
  const tree = workingTree((args, env) =>
    execFileSync("git", args, { cwd, encoding: "utf8", env }),
  );
  const head = git(cwd, ["rev-parse", "HEAD"]).trim();
  return {
    repository: repo,
    head,
    tree,
    dirty: tree !== git(cwd, ["rev-parse", "HEAD^{tree}"]).trim(),
    base: base && {
      ref: base.ref,
      commit: base.commit,
      mergeBase: base.mergeBase,
    },
    untrusted: base
      ? trustedProblems({
          cwd,
          base: base.commit,
          tree,
          ...(running && { running }),
        })
      : [],
  };
}

// The candidate's own list of the cases in `files`, from Playwright.
export const listCases = ({ cwd, files }) =>
  new Promise((done, fail) => {
    const { env } = stageEnvironment(process.env, {
      args: [],
      env: { TEST_FILES: files.join(" ") },
    });
    execFile(
      "npx",
      ["playwright", "test", "--list", "--reporter=json"],
      { cwd, env, encoding: "utf8", maxBuffer: 256 * 2 ** 20 },
      (error, out) => {
        try {
          const report = JSON.parse(out);
          if (report.errors?.length)
            throw new Error(report.errors[0].message ?? "a spec did not load");
          done(report);
        } catch (problem) {
          // Asking GitHub again would not help.
          fail(
            Object.assign(
              new Error(
                `Playwright could not list the candidate's tests: ${String((error ?? problem).message).split("\n")[0]}`,
              ),
              { final: true },
            ),
          );
        }
      },
    );
  });

// The recorded durations and spec files of the tree checked out in `cwd`.
export function scheduleOf(cwd) {
  const path = join(cwd, "tests", "test-durations.json");
  const durations = existsSync(path)
    ? JSON.parse(readFileSync(path, "utf8"))
    : {};
  const names = git(cwd, ["ls-files", "tests"])
    .split("\n")
    .filter((p) => /^tests\/[^/]+\.spec\.ts$/.test(p))
    .map((p) => p.slice("tests/".length));
  const ci = join(cwd, workflow);
  const total = existsSync(ci) ? shardCount(readFileSync(ci, "utf8")) : null;
  return { durations, names, total };
}

// A reader of everything `assess` needs, afresh at each call. Reports and
// commits do not change once read, so they are kept by artifact and commit.
export function reader({
  repo,
  candidate,
  listing,
  packed,
  total = null,
  api = gh,
}) {
  const reports = new Map();
  const commits = new Map();
  const at = `repos/${repo}`;
  const jobsOf = async (run) =>
    new Map(
      await Promise.all(
        Array.from({ length: run.attempt }, async (_, i) => [
          i + 1,
          (
            await api(
              `${at}/actions/runs/${run.id}/attempts/${i + 1}/jobs?per_page=100`,
            )
          ).jobs,
        ]),
      ),
    );
  // Every attempt's shards in the head's other runs, for what they failed.
  const shardsOf = async (runs) =>
    (
      await Promise.all(
        runs.map(async (run) =>
          [...(await jobsOf(run))].flatMap(([attempt, jobs]) =>
            jobs
              .filter((j) => jobKind(j.name).kind === project)
              .map((j) => ({ ...j, run: run.id, attempt })),
          ),
        ),
      )
    ).flat();
  const readRun = async (run) => {
    const byAttempt = await jobsOf(run);
    sourceAttempts(byAttempt);
    const listed = await api(
      `${at}/actions/runs/${run.id}/artifacts?per_page=100`,
    );
    if (listed.total_count > listed.artifacts.length)
      throw new Error(`run ${run.id} has more artifacts than one page lists`);
    const { artifacts } = listed;
    const done = new Set(
      (byAttempt.get(run.attempt) ?? [])
        .filter((j) => jobKind(j.name).kind === project)
        .filter((j) => j.status === "completed")
        .map((j) => `chromium-test-timings-${jobKind(j.name).shard}`),
    );
    await Promise.all(
      artifacts
        .filter((a) => done.has(a.name) && !a.expired && !reports.has(a.id))
        .map(async (a) =>
          reports.set(
            a.id,
            readReport(
              a,
              await api(`${at}/actions/artifacts/${a.id}/zip`, { raw: true }),
            ),
          ),
        ),
    );
    const named = new Set(
      [...reports.values()]
        .map((r) => r.json?.config?.metadata?.gitCommit?.hash)
        .filter((h) => /^[0-9a-f]{40}$/.test(h ?? "") && !commits.has(h)),
    );
    for (const h of named) {
      const c = await orAbsent(api(`${at}/git/commits/${h}`), null);
      if (c)
        commits.set(h, {
          tree: c.tree.sha,
          parents: c.parents.map((p) => p.sha),
        });
    }
    return { byAttempt, artifacts };
  };
  const runOf = (r) => ({
    id: r.id,
    attempt: r.run_attempt ?? 1,
    event: r.event,
    path: r.path,
    headSha: r.head_sha,
    headRepo: r.head_repository?.full_name ?? null,
    status: r.status,
    conclusion: r.conclusion,
  });
  // The candidate, main, the pull request and its newest run.
  const standing = async () => {
    const c = await candidate();
    const state = {
      candidate: c,
      live: { base: null, pulls: [] },
      run: null,
      byAttempt: new Map(),
      artifacts: [],
      reports,
      commits,
      packed,
      total,
    };
    const [main, pulls, runs] = await Promise.all([
      api(`${at}/branches/main`),
      orAbsent(api(`${at}/commits/${c.head}/pulls?per_page=100`), []),
      api(
        `${at}/actions/workflows/ci.yml/runs?event=pull_request&head_sha=${c.head}&per_page=100`,
      ),
    ]);
    state.live = {
      base: main.commit.sha,
      pulls: pulls.map((p) => ({
        number: p.number,
        state: p.state,
        head: p.head.sha,
        headRepo: p.head.repo?.full_name ?? null,
        baseRef: p.base.ref,
      })),
    };
    const [newest, ...older] = runs.workflow_runs
      .sort((a, b) => b.run_number - a.run_number)
      .map(runOf);
    return { ...state, run: newest ?? null, older };
  };
  return {
    // Why there can be no credit at all, before the run's results matter:
    // a run just pushed may not have started.
    async refusal() {
      return refusals(await standing(), { early: true });
    },
    async gather(wanted) {
      const crediting = wanted?.length !== 0;
      const state = await standing();
      // Nothing more to read when these alone refuse.
      if (refusals(state, { crediting }).length) return state;
      const [cases, others, read] = await Promise.all([
        // Playwright reports a list of no files as an error.
        crediting ? listing() : {},
        shardsOf(state.older),
        readRun(state.run),
      ]);
      return { ...state, ...read, others, listing: cases };
    },
    // A past run, with the pull request and main taken as it had them.
    async replay(id) {
      const c = await candidate();
      const run = runOf(await api(`${at}/actions/runs/${id}`));
      const read = await readRun(run);
      const merges = [...commits.values()];
      const base = merges[0]?.parents[0] ?? null;
      const pr = Number(
        /\/pull\/(\d+)$/.exec(
          [...reports.values()].find((r) => r.json)?.json.config.metadata?.ci
            ?.prHref,
        )?.[1],
      );
      return {
        candidate: {
          ...c,
          head: run.headSha,
          base: { ref: "origin/main", commit: base, mergeBase: base },
          untrusted: base
            ? trustedProblems({ cwd: c.cwd, base, tree: c.tree, names: [] })
            : [],
        },
        live: {
          base,
          pulls: [
            {
              number: pr,
              state: "open",
              head: run.headSha,
              headRepo: run.headRepo,
              baseRef: "main",
            },
          ],
        },
        run,
        ...read,
        reports,
        commits,
        packed,
        listing: await listing(),
      };
    },
  };
}

// ---------------------------------------------------------------------------
// The replay.

// The state as it stood at a time during the run's latest attempt.
export function asOf(state, time) {
  const byAttempt = new Map(
    [...state.byAttempt].map(([attempt, jobs]) => [
      attempt,
      jobs.map((j) =>
        attempt === state.run.attempt &&
        j.completed_at &&
        Date.parse(j.completed_at) > time
          ? {
              ...j,
              status:
                Date.parse(j.started_at) <= time ? "in_progress" : "queued",
              conclusion: null,
              completed_at: null,
            }
          : j,
      ),
    ]),
  );
  const open = byAttempt
    .get(state.run.attempt)
    .some((j) => j.status !== "completed");
  return {
    ...state,
    byAttempt,
    artifacts: state.artifacts.filter((a) => Date.parse(a.created_at) <= time),
    run: open
      ? { ...state.run, status: "in_progress", conclusion: null }
      : state.run,
  };
}

async function main(argv, log) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!["--run", "--at", "--json"].includes(a) || i + 1 >= argv.length)
      throw new Error(`unknown option ${a}, or it needs a value`);
    opts[a.slice(2)] = argv[++i];
  }
  if (!Number(opts.run)) throw new Error("name a run: --run <id>");
  const time = opts.at ? Date.parse(opts.at) : null;
  if (Number.isNaN(time)) throw new Error("--at needs a UTC time");
  const cwd = process.cwd();
  const repo = repository(process.env);
  const { durations, names } = scheduleOf(cwd);
  const packed = packing(names, durations);
  const files = packed(1).flat();
  const wanted = files.map((f) => `chromium:tests/${f}`);
  const started = performance.now();
  const r = reader({
    repo,
    candidate: () => ({ ...candidateState({ cwd, repo }), cwd }),
    listing: () => listCases({ cwd, files }),
    packed,
  });
  let state = await r.replay(Number(opts.run));
  if (time) state = asOf(state, time);
  const a = assess(state, wanted);
  const by = (s) => wanted.filter((u) => a.units.get(u).state === s);
  log(
    `Replay of run ${a.run.id}, attempt ${a.run.attempt}${time ? `, as of ${new Date(time).toISOString()}` : ""}, against tree ${short(state.candidate.tree)}. It credits nothing: main and the pull request are taken as the run had them.`,
  );
  log(
    `Would be satisfied: ${by("credited").length} of ${wanted.length} Chromium spec files (${by("credited").reduce((n, u) => n + a.units.get(u).cases, 0)} cases); pending ${by("pending").length}; run here ${by("local").length}.`,
  );
  for (const line of groupReasons(by("local").map((u) => a.units.get(u))))
    log(`- ${line}`);
  for (const f of a.failures) log(`- failing in CI: ${f}`);
  log(
    `Estimated here: ${Math.round(localSeconds([...by("pending"), ...by("local")], durations))} s. Reading took ${((performance.now() - started) / 1000).toFixed(1)} s.`,
  );
  if (opts.json) {
    const { writeFileSync } = await import("node:fs");
    writeFileSync(
      opts.json,
      JSON.stringify({ ...a, units: Object.fromEntries(a.units) }, null, 2) +
        "\n",
    );
  }
  return 0;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main(process.argv.slice(2), (s) => console.log(s))
    .then((code) => (process.exitCode = code))
    .catch((error) => {
      console.error(`verify-reuse: ${error.message}`);
      process.exitCode = 2;
    });
