// Decides whether to rerun a `Verify` run's failed jobs because GitHub never
// acquired a hosted runner for them, and reruns them unless told not to. Used
// by .github/workflows/rerun-unacquired.yml when a run completes.
//
// When the macOS pool is short, GitHub cancels a queued job after about 15
// minutes with "The job was not acquired by Runner of type hosted even after
// multiple attempts". No step ran and nothing in the repository failed
// (docs/contributing.md, Upstream failures get no issue), so the run waits for
// capacity instead of for a person. Nothing else is retried: a test failure, a
// timeout during a step and a cancellation by a newer push stay as they are.
//
//   node scripts/rerun-unacquired.mjs <run id> [attempt] [--dry-run]
//
// needs `gh` and GH_REPO (or GITHUB_REPOSITORY); --dry-run only reports.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// A run's first attempt and five reruns: a sixth consecutive unacquired
// attempt, about an hour and a half of waiting, stays failed and visible.
export const MAX_ATTEMPTS = 6;

const notAcquired =
  /The job was not acquired by Runner of type \w+ even after multiple attempts/;

// Jobs whose failure only reports the other jobs' results. A rerun of the
// failed jobs reruns them too.
const reporters = new Set(["verify"]);

const failed = new Set(["failure", "cancelled", "timed_out"]);

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// `api(path)` resolves to the parsed response of a GitHub REST GET.
export async function decide({ repo, runId, attempt, api }) {
  const no = (reason) => ({ rerun: false, reason, jobs: [] });
  const run = await api(`repos/${repo}/actions/runs/${runId}`);
  attempt ??= run.run_attempt;
  if (run.status !== "completed") return no(`The run is ${run.status}.`);
  if (run.run_attempt !== attempt)
    return no(`Attempt ${run.run_attempt} has already replaced ${attempt}.`);
  if (run.conclusion !== "failure")
    return no(`The run concluded ${run.conclusion}.`);
  if (attempt >= MAX_ATTEMPTS)
    return no(
      `This was attempt ${attempt}; the limit is ${MAX_ATTEMPTS}, so it stays failed.`,
    );

  const { total_count: total, jobs } = await api(
    `repos/${repo}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100`,
  );
  if (total !== jobs.length)
    return no(`Only ${jobs.length} of the run's ${total} jobs were read.`);
  const unacquired = [];
  for (const job of jobs) {
    if (!failed.has(job.conclusion) || reporters.has(job.name)) continue;
    if (job.steps.length > 0)
      return no(
        `${job.name} ran ${plural(job.steps.length, "step")} and finished ${job.conclusion}.`,
      );
    const annotations = await api(
      `repos/${repo}/check-runs/${job.id}/annotations`,
    );
    if (!annotations.some((a) => notAcquired.test(a.message)))
      return no(
        `${job.name} finished ${job.conclusion} before any step, without the annotation for a runner never acquired.`,
      );
    unacquired.push(job.name);
  }
  if (unacquired.length === 0)
    return no("No job failed besides those that report the others.");

  // A rerun joins its pull request's concurrency group and would cancel a
  // newer head's run. A fork's branch can share the name, so match the
  // repository too.
  const { workflow_runs: runs } = await api(
    `repos/${repo}/actions/workflows/${run.workflow_id}/runs?event=${run.event}&branch=${encodeURIComponent(run.head_branch)}&per_page=100`,
  );
  const newest = runs.find(
    (r) => r.head_repository?.full_name === run.head_repository?.full_name,
  );
  if (newest && newest.id !== run.id)
    return no(`A newer run ${newest.id} has started for ${run.head_branch}.`);
  // A push or manual run deploys: an older build must not follow a newer one.
  if (run.event !== "pull_request") {
    const branch = await api(
      `repos/${repo}/branches/${encodeURIComponent(run.head_branch)}`,
    );
    if (branch.commit.sha !== run.head_sha)
      return no(`${run.head_branch} has moved on from ${run.head_sha}.`);
  }
  return {
    rerun: true,
    reason: `No runner was acquired for ${unacquired.join(", ")}; rerunning attempt ${attempt}'s failed jobs (attempt ${attempt + 1} of at most ${MAX_ATTEMPTS}).`,
    jobs: unacquired,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const [runId, attemptArg] = args.filter((a) => a !== "--dry-run");
  const repo = process.env.GH_REPO || process.env.GITHUB_REPOSITORY;
  if (!/^\d+$/.test(runId ?? "") || !/^\d*$/.test(attemptArg ?? "") || !repo) {
    console.error(
      "usage: GH_REPO=<owner/name> node scripts/rerun-unacquired.mjs <run id> [attempt] [--dry-run]",
    );
    process.exit(2);
  }
  const gh = (...a) => execFileSync("gh", a, { encoding: "utf8" });
  const api = async (path) => JSON.parse(gh("api", path));
  const decision = await decide({
    repo,
    runId: Number(runId),
    attempt: attemptArg ? Number(attemptArg) : undefined,
    api,
  });
  const verb = decision.rerun
    ? dryRun
      ? "Would rerun"
      : "Rerunning"
    : "Not rerun";
  const line = `${verb}: run ${runId}. ${decision.reason}`;
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
  if (decision.rerun && !dryRun)
    gh(
      "api",
      "-X",
      "POST",
      `repos/${repo}/actions/runs/${runId}/rerun-failed-jobs`,
    );
}
