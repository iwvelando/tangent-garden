// Reports what verification cost and where the wait went (#878), from
// Verify runs, their attempts, jobs and steps, the timing artifacts CI
// uploads, and local `make pre-pr` and `make verify-change` records.
// Read-only: it only sends GET
// requests through `gh api`, and reads JSON out of artifact archives with
// `unzip -p`, never extracting or running anything from them.
//
//   make verification-report PR="867 865"       pull request timelines
//   make verification-report RUNS=1245-1300      a range of run numbers
//   make schedule-report [RUN="<id>..."]         whether the shard
//                                                schedules need attention
//
// Options (ARGS="..."): --json FILE writes the full report; --summary FILE
// a compact summary (gzipped when FILE ends .gz) that --from-summary FILE
// reads back after the artifacts expire, independent of this machine's
// history; --no-timings skips the timing artifacts; --approved PR=TIME
// counts a PR's interval from its exploration approval. A live report
// includes the local records under .verification/pre-pr and
// .verification/verify-change that match a run's trees; --pre-pr FILE adds
// one of either whatever it matches, and
// --all-local shows the rest. For the schedule, --count N comparable runs
// (5) from at most --examine N recent ones (20). Completed attempts,
// commits and artifact contents are cached under .verification/cache
// (VERIFICATION_DIR moves both). docs/contributing.md, Verification cost,
// describes the output and when to act on it.
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { gunzipSync, gzipSync } from "node:zlib";
import { specFiles } from "../tests/shards.ts";
import { planFromGuard, runGuard } from "./go-race.mjs";
import {
  baseline,
  chromiumTimings,
  goTimings,
  inventory,
  localStages,
  minutes1,
  overlap,
  prTimeline,
  readSummary,
  reportSchema,
  scheduleHealth,
  schemaVersion,
  selectArtifacts,
  summarizeRun,
  testedTree,
  workflowLimits,
  writeSummary,
} from "./verification-cost.mjs";

const run = promisify(execFile);
// Local state: the cache and make pre-pr's records (VERIFICATION_DIR moves
// both, as the tests do).
const stateDir = () => process.env.VERIFICATION_DIR ?? ".verification";

// One GET through gh, cached on disk when `cache` says the answer can no
// longer change: a completed attempt's jobs, a commit, an artifact's
// contents. A run's artifact list changes when it is rerun, so it is never
// cached.
async function gh(path, { cache = false, raw = false } = {}) {
  const cacheDir = join(stateDir(), "cache");
  const key = join(
    cacheDir,
    createHash("sha256").update(path).digest("hex").slice(0, 32),
  );
  const file = raw ? `${key}.bin` : `${key}.json`;
  if (cache && existsSync(file))
    return raw ? readFileSync(file) : JSON.parse(readFileSync(file, "utf8"));
  const { stdout } = await run("gh", ["api", "--method", "GET", path], {
    encoding: raw ? "buffer" : "utf8",
    maxBuffer: 256 * 2 ** 20,
  });
  if (cache) {
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(file, stdout);
  }
  return raw ? stdout : JSON.parse(stdout);
}

// At most `n` requests at once.
async function pool(items, n, f) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await f(items[i], i);
      }
    }),
  );
  return out;
}

function repository() {
  if (process.env.GH_REPO) return process.env.GH_REPO;
  const url = execFileSync("git", ["remote", "get-url", "origin"], {
    encoding: "utf8",
  }).trim();
  const m = /github\.com[:/](.+?)(?:\.git)?$/.exec(url);
  if (!m)
    throw new Error(
      `cannot tell the GitHub repository from ${url}; set GH_REPO`,
    );
  return m[1];
}

// Verify's runs, newest first, until `until` says stop.
async function listRuns(repo, query, until = () => false) {
  const runs = [];
  for (let page = 1; page <= 50; page++) {
    const { workflow_runs: batch } = await gh(
      `repos/${repo}/actions/workflows/ci.yml/runs?per_page=100&page=${page}${query}`,
    );
    runs.push(...batch);
    if (batch.length < 100 || until(batch)) break;
  }
  return runs;
}

// Each attempt's jobs. An attempt before the latest is finished; the
// latest is once the run is.
async function attemptsOf(repo, r) {
  const latest = r.run_attempt ?? 1;
  const done = (attempt) => attempt < latest || r.status === "completed";
  return pool(
    Array.from({ length: r.run_attempt ?? 1 }, (_, i) => i + 1),
    3,
    async (attempt) => {
      const jobs = [];
      for (let page = 1; ; page++) {
        const { jobs: batch } = await gh(
          `repos/${repo}/actions/runs/${r.id}/attempts/${attempt}/jobs?per_page=100&page=${page}`,
          { cache: done(attempt) },
        );
        jobs.push(...batch);
        if (batch.length < 100) break;
      }
      return { attempt, jobs };
    },
  );
}

// What went wrong, in a line: gh's own message when it gave one.
const firstLine = (error) =>
  String(error.stderr || error.message)
    .split("\n")
    .find((line) => line.trim()) ?? "unknown error";

// A run's artifact list: fetched every time, since a rerun adds to it.
const artifactsOf = async (repo, r) =>
  (await gh(`repos/${repo}/actions/runs/${r.id}/artifacts?per_page=100`))
    .artifacts;

// The JSON files of a run's timing artifacts, each the newest of its name,
// and what became of each: read, expired, unavailable or unreadable.
async function timingsOf(repo, r, attempts, artifacts, gaps) {
  const jobs = attempts.flatMap((a) => a.jobs);
  const pick = selectArtifacts(
    artifacts,
    jobs,
    /^(chromium-test-timings|race-test-timings)-\d+$/,
  );
  const out = { chromium: [], go: [], artifacts: [] };
  const status = new Map();
  await pool(pick, 4, async (a) => {
    if (a.expired) {
      status.set(a.name, "expired");
      gaps.push(`run ${r.id}: ${a.name} expired`);
      return;
    }
    let zip;
    try {
      zip = await gh(`repos/${repo}/actions/artifacts/${a.id}/zip`, {
        cache: true,
        raw: true,
      });
    } catch (error) {
      status.set(a.name, "unavailable");
      gaps.push(`run ${r.id}: ${a.name} unavailable (${firstLine(error)})`);
      return;
    }
    const dir = mkdtempSync(join(tmpdir(), "verification-zip-"));
    try {
      const path = join(dir, "artifact.zip");
      writeFileSync(path, zip);
      const members = execFileSync("unzip", ["-Z1", path], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      })
        .split("\n")
        .filter((m) => /^[\w.-]+\.json$/.test(m));
      const parsed = members.map((member) =>
        JSON.parse(
          execFileSync("unzip", ["-p", path, member], {
            encoding: "utf8",
            maxBuffer: 256 * 2 ** 20,
          }),
        ),
      );
      if (!parsed.length) throw new Error("no JSON inside");
      let observed = 0;
      for (const json of parsed)
        if (a.name.startsWith("chromium")) {
          const t = chromiumTimings(json);
          observed += Object.keys(t.files).length;
          out.chromium.push(t);
        } else {
          observed += goTimings(json).tests.length;
          out.go.push(json);
        }
      // Readable but holding no test: no measurement, though one empty
      // shard among others is no fault.
      status.set(a.name, observed ? "read" : "empty");
      if (!observed) gaps.push(`run ${r.id}: ${a.name} recorded no test`);
    } catch (error) {
      status.set(a.name, "unreadable");
      gaps.push(`run ${r.id}: ${a.name} unreadable (${firstLine(error)})`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  out.artifacts = pick.map((a) => ({ ...a, status: status.get(a.name) }));
  // Missing shards are unknown, never zero work.
  const ran = jobs.filter((j) => j.started_at && j.conclusion !== "skipped");
  const total = (re) =>
    Math.max(0, ...ran.map((j) => Number(re.exec(j.name)?.[1] ?? 0)));
  for (const [prefix, re] of [
    ["chromium-test-timings", /^chromium \(\d+\/(\d+)\)$/],
    ["race-test-timings", /^go \(\d+\/(\d+)\)$/],
  ]) {
    const n = total(re);
    for (let k = 1; k <= n; k++)
      if (!pick.some((a) => a.name === `${prefix}-${k}`))
        gaps.push(`run ${r.id}: no ${prefix}-${k}`);
  }
  return out;
}

// Each run's attempts, summary, trees and timings. The tested tree comes
// from the run's build artifact; the head's tree from its commit, cached.
async function collect(repo, runs, { timings, limits, gaps, trees = false }) {
  return pool(runs, 4, async (r) => {
    const attempts = await attemptsOf(repo, r);
    const summary = summarizeRun({ run: r, attempts, limits });
    const artifacts = await artifactsOf(repo, r);
    if (trees) {
      const tested = testedTree(artifacts);
      let head = null;
      try {
        head = (
          await gh(`repos/${repo}/git/commits/${r.head_sha}`, { cache: true })
        ).tree.sha;
      } catch {
        gaps.push(`run ${r.id}: the tree of ${r.head_sha} is unknown`);
      }
      summary.trees = { head, tested: tested.tree, evidence: tested.evidence };
    }
    const t =
      timings && r.status === "completed"
        ? await timingsOf(repo, r, attempts, artifacts, gaps)
        : null;
    if (t) summary.artifacts = t.artifacts;
    return { raw: r, attempts, summary, timings: t };
  });
}

// Local records: those named, or every one in the state directory, of
// make pre-pr and of make verify-change (#880).
const localSchemas = [
  "tangent-garden/pre-pr-record",
  "tangent-garden/verify-change-record",
];
function localRecords(paths) {
  const files = paths.length
    ? paths
    : ["pre-pr", "verify-change"].flatMap((name) => {
        const dir = join(stateDir(), name);
        return existsSync(dir)
          ? readdirSync(dir)
              .filter((f) => f.endsWith(".json"))
              .sort()
              .map((f) => join(dir, f))
          : [];
      });
  return files
    .map((f) => JSON.parse(readFileSync(f, "utf8")))
    .filter((r) => localSchemas.includes(r.schema));
}

const minutes = (s) =>
  s === null || s === undefined ? "unknown" : `${(s / 60).toFixed(1)} min`;
const stat = (s, unit = minutes) =>
  s.n
    ? `median ${unit(s.median)}, p90 ${unit(s.p90)}, max ${unit(s.max)} (${s.n})`
    : "unknown";

function printReport(report, log) {
  const b = report.baseline;
  log(
    `Verification report: ${b.runs} Verify runs${report.timelines.length ? `, ${report.timelines.length} pull requests` : ""}`,
  );
  log(
    `  runs by event and outcome: ${Object.entries(b.byEvent)
      .map(([k, v]) => `${k} ${v}`)
      .join(", ")}`,
  );
  log(
    `  completed PR runs, first attempt (${b.overlap.isolated} isolated, ${b.overlap.overlapping} overlapping another run):`,
  );
  log(`    elapsed: ${stat(b.elapsed)}`);
  log(
    `    runner time: ${stat(b.runnerMinutes, (m) => `${Math.round(m)} min`)}`,
  );
  log(
    `    waiting for a runner, per job: ${stat(b.queue, (s) => `${Math.round(s)} s`)}`,
  );
  log(
    `    job that finished last: ${
      Object.entries(b.lastJobs)
        .map(([k, v]) => `${k} ×${v}`)
        .join(", ") || "none"
    }`,
  );
  for (const [kind, j] of Object.entries(b.jobs))
    if (!["verify", "reuse", "changes"].includes(kind))
      log(
        `    ${kind}: job ${minutes(j.seconds.median)} (p90 ${minutes(j.seconds.p90)}), tests ${minutes(j.tests.median)}, setup ${minutes(j.setup.median)}, queue ${Math.round(j.queue.median ?? 0)} s`,
      );
  log(
    `  failures by cause: ${
      Object.entries(b.failures)
        .map(([k, v]) => `${k} ${v}`)
        .join(", ") || "none"
    }; runs rerun: ${b.reruns}, ${Math.round(b.rerunRunnerMinutes)} runner min`,
  );
  for (const t of report.timelines) {
    const f = t.firstActionableFailure;
    log(
      `  PR #${t.pr}: ${t.interval.from === "pr-opened" ? "opened" : "approved"} to ${t.interval.to === "merged" ? "merge" : "last run"} ${minutes(t.interval.seconds)}; ` +
        `first actionable failure ${f ? `${minutes(f.seconds)} (${f.job})` : "none"}; green ${t.green ? minutes(t.green.seconds) : t.pending ? "pending, CI still running" : "never"}; ` +
        `review pushes ${t.reviewPushes}, reruns ${t.reruns}; CI ran ${minutes(t.ciSeconds)}, no CI ${minutes(t.withoutCiSeconds)}; ` +
        `runner time ${minutes(t.runnerSeconds)}; main ${t.main ? (t.main.reused ? "reused the PR's build" : t.main.reused === false ? "ran the suite again" : "unknown") : "not found"}`,
    );
  }
  for (const l of report.local)
    log(
      `  local ${l.kind} on ${l.head.slice(0, 8)}: ${minutes(l.wallSeconds)} wall, ${minutes(l.stageSeconds)} of stages (${minutes(l.overlapSeconds)} overlapping); build ${l.build ?? "unknown"}; ${l.ok ? (l.pending ? "passed what it ran" : "passed") : `failed at ${l.failed}`}` +
        (l.pending
          ? `, with ${l.pending.files} Chromium spec file${l.pending.files === 1 ? "" : "s"} ${l.ok ? "pending in CI, " : ""}not run here`
          : "") +
        (l.fromCi
          ? `; ${l.fromCi.files} spec files taken from CI run ${l.fromCi.run}, not run here (waited ${minutes(l.fromCi.waitedSeconds)})`
          : "") +
        (l.matches.length
          ? `; CI runs: ${l.matches
              .map(
                (m) =>
                  `${m.run} (${m.record} tree; ${m.tested === true ? "CI tested it" : m.tested === false ? "same head, CI tested its merge with main" : "same head, tested tree unknown"})`,
              )
              .join(", ")}`
          : "; no CI run of its trees"),
    );
  if (report.inventory) {
    const inv = report.inventory;
    log("  costliest spec files (mean s over runs, recorded weight):");
    for (const f of inv.specFiles.slice(0, 8))
      log(
        `    ${f.file} ${Math.round(f.seconds)} s (${f.recorded ?? "unrecorded"})`,
      );
    log("  costliest tests:");
    for (const t of inv.tests.slice(0, 5))
      log(`    ${t.file} › ${t.title} ${Math.round(t.seconds)} s`);
    log("  costliest Go tests (race s, native s):");
    for (const t of (inv.goTests ?? []).slice(0, 5))
      log(
        `    ${t.pkg.replace(/^tangentgarden\//, "")} ${t.name} ${t.race ?? "?"}, ${t.native ?? "?"}`,
      );
  }
  if (report.gaps.length) {
    log(
      `  unknown (${report.gaps.length}): ${report.gaps.slice(0, 6).join("; ")}${report.gaps.length > 6 ? "; ..." : ""}`,
    );
  }
}

function parseArgs(argv) {
  const opts = {
    prs: [],
    runs: [],
    numbers: null,
    prePr: [],
    approved: {},
    timings: true,
    json: null,
    summary: null,
    fromSummary: null,
    count: 5,
    examine: 20,
    allLocal: false,
  };
  const rest = [...argv];
  if (rest[0] === "schedule") opts.mode = rest.shift();
  while (rest.length) {
    const a = rest.shift();
    const value = () => {
      if (!rest.length) throw new Error(`${a} needs a value`);
      return rest.shift();
    };
    if (a === "--pr")
      opts.prs.push(
        ...value()
          .split(/[\s,]+/)
          .filter(Boolean)
          .map(Number),
      );
    else if (a === "--run")
      opts.runs.push(
        ...value()
          .split(/[\s,]+/)
          .filter(Boolean)
          .map(Number),
      );
    else if (a === "--runs") {
      const m = /^(\d+)-(\d+)$/.exec(value());
      if (!m)
        throw new Error(
          "--runs takes run numbers as FIRST-LAST, such as 1245-1300",
        );
      opts.numbers = [Number(m[1]), Number(m[2])];
    } else if (a === "--pre-pr") opts.prePr.push(value());
    else if (a === "--approved") {
      const [pr, time] = value().split("=");
      if (!time || Number.isNaN(Date.parse(time)))
        throw new Error("--approved takes PR=ISO-TIME");
      opts.approved[Number(pr)] = new Date(time).toISOString();
    } else if (a === "--no-timings") opts.timings = false;
    else if (a === "--all-local") opts.allLocal = true;
    else if (a === "--json") opts.json = value();
    else if (a === "--summary") opts.summary = value();
    else if (a === "--from-summary") opts.fromSummary = value();
    else if (a === "--count") opts.count = Number(value());
    else if (a === "--examine") opts.examine = Number(value());
    else throw new Error(`unknown option ${a}`);
  }
  return opts;
}

async function report(opts, log) {
  const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
  const limits = workflowLimits(workflow);
  const gaps = [];
  let collected = [];
  let timelines = [];
  let savedInventory = null;
  let collection = null;
  let repo = null;
  if (opts.fromSummary) {
    const bytes = readFileSync(opts.fromSummary);
    const summary = readSummary(
      (opts.fromSummary.endsWith(".gz") ? gunzipSync(bytes) : bytes).toString(
        "utf8",
      ),
    );
    collected = summary.runs.map((s) => ({ summary: s, timings: null }));
    timelines = summary.timelines ?? [];
    savedInventory = summary.inventory ?? null;
    collection = summary.collection ?? null;
    repo = collection?.repository ?? null;
    gaps.push(...(summary.gaps ?? []));
  } else {
    repo = repository();
    const raw = new Map();
    if (opts.numbers) {
      const [first, last] = opts.numbers;
      for (const r of await listRuns(
        repo,
        "",
        (batch) => batch.at(-1).run_number < first,
      ))
        if (r.run_number >= first && r.run_number <= last) raw.set(r.id, r);
    }
    for (const id of opts.runs)
      raw.set(id, await gh(`repos/${repo}/actions/runs/${id}`));
    const prs = await pool(opts.prs, 3, (n) =>
      gh(`repos/${repo}/pulls/${n}`, {}),
    );
    const prRuns = new Map();
    for (const pr of prs) {
      const created = Date.parse(pr.created_at);
      const end = pr.merged_at ? Date.parse(pr.merged_at) : Date.now();
      const runs = (
        await listRuns(
          repo,
          `&event=pull_request&branch=${encodeURIComponent(pr.head.ref)}`,
        )
      ).filter(
        (r) =>
          Date.parse(r.created_at) >= created - 60_000 &&
          Date.parse(r.created_at) <= end + 60_000,
      );
      // main's run of the merge: a push, or a manual run where the merge
      // came from a workflow's token (Dependabot's, #738).
      const main = pr.merge_commit_sha
        ? ((
            await listRuns(repo, `&branch=main&head_sha=${pr.merge_commit_sha}`)
          )
            .filter((r) => r.event !== "pull_request")
            .at(-1) ?? null)
        : null;
      prRuns.set(pr.number, { runs, main });
      for (const r of runs) raw.set(r.id, r);
      if (main) raw.set(main.id, main);
      // Other runs while this one waited, for overlap.
      // GitHub's date filter takes whole seconds.
      const iso = (t) => new Date(t).toISOString().replace(/\.\d+Z$/, "Z");
      for (const r of await listRuns(
        repo,
        `&created=${iso(created - 3600_000)}..${iso(end + 3600_000)}`,
      ))
        raw.set(r.id, r);
    }
    collected = await collect(repo, [...raw.values()], {
      timings: opts.timings,
      limits,
      gaps,
      trees: true,
    });
    const byId = new Map(collected.map((c) => [c.summary.id, c.summary]));
    timelines = prs.map((pr) => {
      const { runs, main } = prRuns.get(pr.number);
      return prTimeline({
        pr: {
          number: pr.number,
          created: pr.created_at,
          merged: pr.merged_at,
          mergeCommit: pr.merge_commit_sha,
          headSha: pr.head.sha,
        },
        runs: runs.map((r) => byId.get(r.id)),
        main: main ? byId.get(main.id) : null,
        approvedAt: opts.approved[pr.number] ?? null,
      });
    });
  }
  const summaries = collected.map((c) => c.summary);
  const overlaps = overlap(summaries);
  // Local records: named ones always; in a live report also those in the
  // state directory that match a run's trees, or all with --all-local. A
  // replay reads only the records named, never this machine's history.
  const named = opts.prePr.length > 0;
  const local =
    named || !opts.fromSummary
      ? localRecords(opts.prePr)
          .map((r) => localStages(r, summaries))
          .filter((l) => named || opts.allLocal || l.matches.length)
      : [];
  const withTimings = collected.filter((c) => c.timings);
  const durations = {
    chromium: JSON.parse(readFileSync("tests/test-durations.json", "utf8")),
    go: JSON.parse(readFileSync("scripts/go-race-durations.json", "utf8")),
  };
  const toolRevision = execFileSync("git", ["rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
  // Where the data came from: this collection, or the summary's.
  if (!opts.fromSummary)
    collection = {
      repository: repo,
      collectedAt: new Date().toISOString(),
      toolRevision,
      // The collector's own code, which can differ from the revision.
      toolHash: createHash("sha256")
        .update(
          ["verification-cost.mjs", "verification-report.mjs"]
            .map((f) => readFileSync(join("scripts", f), "utf8"))
            .join("\0"),
        )
        .digest("hex"),
      cohort: {
        runNumbers: opts.numbers,
        runIds: opts.runs,
        prs: opts.prs,
        approved: opts.approved,
        timings: opts.timings,
      },
      limits,
      weights: Object.fromEntries(
        ["tests/test-durations.json", "scripts/go-race-durations.json"].map(
          (f) => [
            f,
            createHash("sha256").update(readFileSync(f)).digest("hex"),
          ],
        ),
      ),
    };
  const result = {
    schema: reportSchema,
    version: schemaVersion,
    generatedAt: new Date().toISOString(),
    repository: repo,
    toolRevision,
    replay: Boolean(opts.fromSummary),
    collection,
    runs: summaries.map((s) => ({ ...s, overlap: overlaps.get(s.id) })),
    timelines,
    baseline: baseline(summaries, timelines),
    local,
    inventory: withTimings.length
      ? inventory(
          withTimings.map((c) => ({
            chromium: c.timings.chromium,
            go: c.timings.go.map(goTimings),
          })),
          durations,
        )
      : savedInventory,
    gaps: [...new Set(gaps)].sort(),
  };
  printReport(result, log);
  if (opts.json) {
    writeFileSync(opts.json, JSON.stringify(result, null, 1) + "\n");
    log(`  full report in ${opts.json}`);
  }
  if (opts.summary) {
    const text = writeSummary({
      runs: summaries,
      timelines,
      gaps: result.gaps,
      inventory: result.inventory,
      collection,
    });
    writeFileSync(
      opts.summary,
      opts.summary.endsWith(".gz") ? gzipSync(text, { level: 9 }) : text,
    );
    log(`  compact summary in ${opts.summary}`);
  }
  return result;
}

// The schedule's health from comparable runs: completed pull request runs,
// not canceled, whose every Chromium and Go shard's timings were read,
// newest first; or the runs named (RUN=), with whatever they recorded.
// Every run examined on the way counts for timeouts, comparable or not.
async function schedule(opts, log) {
  const repo = repository();
  const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
  const limits = workflowLimits(workflow);
  const browser = workflow.match(/^  browser:[\s\S]*?(?=^  \w)/m)[0];
  const race = workflow.match(/^  race:[\s\S]*?(?=^  \w)/m)[0];
  const shards = Number(/total: \[(\d+)\]/.exec(browser)[1]);
  const goShards = Number(/total: \[(\d+)\]/.exec(race)[1]);
  const gaps = [];
  const named = opts.runs.length > 0;
  const candidates = named
    ? await pool(opts.runs, 3, (id) => gh(`repos/${repo}/actions/runs/${id}`))
    : (
        await listRuns(repo, "&event=pull_request&status=completed", () => true)
      ).slice(0, opts.examine);
  const expected = [
    ...Array.from(
      { length: shards },
      (_, i) => `chromium-test-timings-${i + 1}`,
    ),
    ...Array.from({ length: goShards }, (_, i) => `race-test-timings-${i + 1}`),
  ];
  const chosen = [];
  const examined = [];
  for (const r of candidates) {
    if (!named && chosen.length >= opts.count) break;
    const [c] = await collect(repo, [r], { timings: true, limits, gaps });
    examined.push(c);
    const read = new Set(
      (c.timings?.artifacts ?? [])
        .filter((a) => a.status === "read" || a.status === "empty")
        .map((a) => a.name),
    );
    const whole = expected.every((n) => read.has(n));
    if (named) {
      if (!whole) gaps.push(`run ${r.id}: not every shard's timings were read`);
      chosen.push(c);
    } else if (r.conclusion !== "cancelled" && whole) chosen.push(c);
  }
  if (!named && chosen.length < opts.count)
    gaps.push(
      `only ${chosen.length} of the ${opts.count} comparable runs wanted among the ${examined.length} examined`,
    );
  // The race pass's plan as this checkout makes it (scripts/raceguard,
  // #888): its exemptions and groups, which the durations do not decide.
  let plan;
  try {
    plan = planFromGuard(await runGuard());
  } catch (error) {
    gaps.push(
      `the guard could not plan the race pass (${String(error.message).split("\n")[0]}); judged by the newest run's recorded plan`,
    );
  }
  const health = scheduleHealth({
    files: specFiles(/webkit\.spec\.ts$/),
    durations: JSON.parse(readFileSync("tests/test-durations.json", "utf8")),
    shards,
    limitMinutes: limits.chromium,
    limits,
    runs: chosen.map((c) => ({ chromium: c.timings?.chromium ?? [] })),
    jobs: examined.flatMap((c) => c.attempts.flatMap((a) => a.jobs)),
    go: {
      durations: JSON.parse(
        readFileSync("scripts/go-race-durations.json", "utf8"),
      ),
      // Newest first, named runs too: a fallback plan is the newest run's.
      runs: [...chosen]
        .sort((a, b) => b.summary.id - a.summary.id)
        .map((c) => c.timings?.go ?? []),
      shards: goShards,
      plan,
      limits: { race: limits["go:race"], native: limits["go:native"] },
    },
  });
  const ids = chosen.map((c) => c.summary.id);
  log(
    `Schedule report from ${ids.length} runs, newest first: ${ids.join(" ") || "none"} (${examined.length} examined for timeouts)`,
  );
  const m = health.measured;
  log(
    `  runs with usable timings: Chromium ${m.chromium}, Go race ${m.race}, Go native ${m.native}`,
  );
  if (health.chromium) {
    const c = health.chromium;
    log(
      `  Chromium, ${shards} shards: slowest predicted ${minutes(c.before.slowest)} now, ${minutes(c.after.slowest)} after a refresh ` +
        `(${minutes1(c.before.predictedMinutes)} and ${minutes1(c.after.predictedMinutes)} min with setup and a slow runner; margin line ${c.marginMinutes} min)`,
    );
    for (const u of c.unrecorded)
      log(
        `    unrecorded ${u.file}: packed at ${Math.round(u.estimate)} s, measured ${u.observed === null ? "not yet" : `${u.observed} s`}`,
      );
    for (const d of c.drift.slice(0, 5))
      log(`    ${d.file}: packed at ${d.weight} s, measured ${d.observed} s`);
  }
  for (const pass of ["race", "native"]) {
    const g = health.go?.[pass];
    if (!g?.before) continue;
    log(
      `  Go ${pass}, ${goShards} shards: slowest share ${minutes(g.before.slowest)} now, ${minutes(g.after.slowest)} after a refresh ` +
        `(${minutes1(g.before.predictedMinutes)} and ${minutes1(g.after.predictedMinutes)} min on a slow runner; step limit ${g.limitMinutes})`,
    );
  }
  for (const s of health.signals)
    log(`  ${s.severity}: ${s.kind}: ${s.detail}`);
  const run = ids.join(" ");
  const saves = [
    health.chromium && `${Math.round(health.chromium.gain)} s on Chromium`,
    health.go?.race?.gain !== undefined &&
      `${Math.round(health.go.race.gain)} s on Go race`,
    health.go?.native?.gain !== undefined &&
      `${Math.round(health.go.native.gain)} s on Go native`,
  ].filter(Boolean);
  const advice = {
    "act-now": `Act now: fix the cause, or refresh, split or move tests in one narrow pull request (docs/contributing.md, Schedule maintenance).`,
    maintenance: `A maintenance refresh is warranted, in one narrow pull request: make test-durations RUN="${run}" and make race-durations RUN="${run}", then make schedule-report RUN="${run}" again for the prediction after.`,
    "no-action": `No action: no timeout or broken margin, and nothing a refresh would cure. A refresh is predicted to save ${saves.join(", ")}; it needs ${health.thresholds.gainSeconds} s and evidence beside it.`,
    unknown:
      "Unknown: a part had no usable measurements (below). That is not the same as healthy.",
  };
  log(advice[health.recommendation]);
  const allGaps = [...new Set(gaps)].sort();
  if (allGaps.length)
    log(
      `  unknown (${allGaps.length}): ${allGaps.slice(0, 6).join("; ")}${allGaps.length > 6 ? "; ..." : ""}`,
    );
  const result = {
    schema: `${reportSchema}/schedule`,
    version: schemaVersion,
    generatedAt: new Date().toISOString(),
    runs: ids,
    examined: examined.map((c) => c.summary.id),
    artifacts: Object.fromEntries(
      examined.map((c) => [c.summary.id, c.timings?.artifacts ?? []]),
    ),
    ...health,
    gaps: allGaps,
  };
  if (opts.json) {
    writeFileSync(opts.json, JSON.stringify(result, null, 1) + "\n");
    log(`  full report in ${opts.json}`);
  }
  return result;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const log = (s) => console.log(s);
  if (opts.mode === "schedule") await schedule(opts, log);
  else {
    if (
      !opts.prs.length &&
      !opts.runs.length &&
      !opts.numbers &&
      !opts.fromSummary
    )
      throw new Error(
        'usage: make verification-report PR="<number>..." | RUNS=<first>-<last> | ARGS="--run <id> | --from-summary FILE"',
      );
    await report(opts, log);
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
