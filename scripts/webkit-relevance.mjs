// Decides whether CI's `webkit` job runs for a change. Its macOS runners are
// the one runner class whose availability often fails `Verify`, so the job is
// skipped when every path the change touches is on a short, reviewed list of
// paths that cannot affect the WebKit specs or the build they test. Anything
// else runs it, including a kind of file no one has listed yet: this is a
// skip-list, never a list of relevant paths. A change is judged whole: a pull
// request by its merge commit against main, a push by main's previous tip.
// A pull request also skips it when WebKit passed on an earlier head and
// nothing but skip-listed paths changed since. Anything unknown runs the job.
//
//   EVENT=pull_request node scripts/webkit-relevance.mjs
//   EVENT=push BEFORE=<previous tip> node scripts/webkit-relevance.mjs
//
// writes `webkit=true` or `webkit=false` to $GITHUB_OUTPUT (with `base` and
// `head`, the commits a pull request's merge joins), and the reason with the
// changed paths to $GITHUB_STEP_SUMMARY. With GH_REPO, HEAD_REPO, HEAD_BRANCH
// and RUN_ID it reads earlier runs through `gh` to find WebKit's last pass.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// The WebKit project's specs, as playwright.config.ts selects them.
export const webkitSpecs = /(?:webkit|mobile-inputs)\.spec\.ts$/;

// Paths no WebKit spec runs, imports or tests the build of. Each entry needs a
// reason; scripts/webkit-relevance.test.mjs checks that nothing the WebKit
// specs import matches one.
const skipList = [
  // Documentation and instruction-only skills: Markdown outside the app's
  // sources, which no build step, test or thumbnail reads (AGENTS.md).
  (path) => path.endsWith(".md") && !/^(?:web|public)\//.test(path),
  // Scheduling only: how CI packs its Chromium and race shards.
  (path) =>
    path === "tests/test-durations.json" ||
    path === "scripts/go-race-durations.json",
  // Chromium-only spec files: every top-level spec the WebKit project does
  // not select. Its helpers are not specs, so they still run the job.
  (path) => /^tests\/[^/]+\.spec\.ts$/.test(path) && !webkitSpecs.test(path),
  // Go tests, which the WebAssembly engine is never built from.
  (path) => path.endsWith("_test.go"),
];

export const skipListed = (path) => skipList.some((skip) => skip(path));

// `run` is whether the job runs; `relevant` lists the paths that make it.
export function webkitDecision(paths) {
  if (!paths)
    return { run: true, reason: "No comparison for this run.", relevant: [] };
  if (paths.length === 0)
    return { run: true, reason: "The change lists no paths.", relevant: [] };
  const relevant = paths.filter((path) => !skipListed(path));
  if (relevant.length > 0)
    return {
      run: true,
      reason: "The change touches paths that are not skip-listed.",
      relevant,
    };
  return {
    run: false,
    reason: "Every path the change touches is skip-listed.",
    relevant,
  };
}

const zero = /^0+$/;

const git = (cwd, ...args) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });

// The paths that differ between two commits, or null when either is missing.
// Renames count both paths, so moving a WebKit spec away runs it.
export function pathsBetween(from, to, cwd = process.cwd()) {
  try {
    return git(cwd, "diff", "--name-only", "--no-renames", from, to)
      .split("\n")
      .filter(Boolean)
      .sort();
  } catch {
    return null;
  }
}

// The commits a pull request run's merge joins: main and the head.
export function mergeParents(cwd = process.cwd()) {
  const [, base, head, ...rest] = git(
    cwd,
    "rev-list",
    "--parents",
    "-n",
    "1",
    "HEAD",
  )
    .trim()
    .split(" ");
  return head && rest.length === 0 ? { base, head } : null;
}

// The paths a change touches, or null when there is nothing to compare
// against.
export function changedPaths({ event, before, cwd = process.cwd() }) {
  if (event === "pull_request") {
    // GitHub tests the merge of the head into main; its first parent is main.
    const parents = mergeParents(cwd);
    return parents && pathsBetween(parents.base, "HEAD", cwd);
  }
  if (event === "push") {
    if (!before || zero.test(before)) return null;
    try {
      git(cwd, "merge-base", "--is-ancestor", before, "HEAD");
    } catch {
      return null;
    }
    return pathsBetween(before, "HEAD", cwd);
  }
  return null;
}

// A passing `webkit` job uploads an artifact named for the commits its run's
// merge joined, so a later run of the same pull request can tell what changed
// since WebKit last passed.
export const passedArtifact = ({ base, head }) =>
  `webkit-passed-${base}-${head}`;
const passedName = /^webkit-passed-([0-9a-f]{40})-([0-9a-f]{40})$/;

// The newest earlier run of this pull request's branch, from the same
// repository, whose `webkit` passed: { id, base, head }, or null. `api(path)`
// resolves to the parsed response of a GitHub REST GET.
export async function lastWebkitPass({
  api,
  repo,
  headRepo,
  headBranch,
  runId,
}) {
  const { workflow_runs: runs } = await api(
    `repos/${repo}/actions/workflows/ci.yml/runs?event=pull_request&branch=${encodeURIComponent(headBranch)}&per_page=20`,
  );
  for (const run of runs) {
    if (run.head_repository?.full_name !== headRepo || run.id >= runId)
      continue;
    const { artifacts } = await api(
      `repos/${repo}/actions/runs/${run.id}/artifacts?per_page=100`,
    );
    for (const { name } of artifacts) {
      const match = name.match(passedName);
      if (match) return { id: run.id, base: match[1], head: match[2] };
    }
  }
  return null;
}

// The whole decision. A pull request whose change is relevant still skips
// `webkit` when WebKit passed on an earlier head of it and nothing but
// skip-listed paths has changed since, on the head or on main: the tree under
// test then differs from one WebKit passed only where WebKit cannot see.
export async function decideWebkit({
  event,
  before,
  cwd = process.cwd(),
  api,
  repo,
  headRepo,
  headBranch,
  runId,
}) {
  const paths = changedPaths({ event, before, cwd });
  const decision = { ...webkitDecision(paths), paths: paths ?? [] };
  const parents = event === "pull_request" ? mergeParents(cwd) : null;
  if (parents) Object.assign(decision, parents);
  if (!decision.run || !parents || !api || !headBranch) return decision;

  let pass;
  try {
    pass = await lastWebkitPass({ api, repo, headRepo, headBranch, runId });
  } catch (error) {
    decision.reason += ` Earlier runs could not be read (${error.message.split("\n")[0]}).`;
    return decision;
  }
  if (!pass) return decision;
  const onHead = pathsBetween(pass.head, parents.head, cwd);
  const onMain = pathsBetween(pass.base, parents.base, cwd);
  if (!onHead || !onMain) {
    decision.reason += ` WebKit passed in run ${pass.id}, whose commits are no longer here.`;
    return decision;
  }
  const since = [...new Set([...onHead, ...onMain])].sort();
  const relevant = since.filter((path) => !skipListed(path));
  if (relevant.length > 0) {
    decision.reason += ` WebKit passed in run ${pass.id}, but paths that are not skip-listed changed since.`;
    decision.relevant = relevant;
    return decision;
  }
  return {
    ...decision,
    run: false,
    reason: `WebKit passed in run ${pass.id}, at ${pass.head.slice(0, 7)} merged into main at ${pass.base.slice(0, 7)}, and every path changed since is skip-listed.`,
    relevant: [],
    paths: since,
  };
}

function summary({ run, reason, relevant, paths }) {
  const list = (items) =>
    items
      .slice(0, 50)
      .map((path) => `- \`${path}\``)
      .join("\n") +
    (items.length > 50 ? `\n- and ${items.length - 50} more` : "");
  if (!run)
    return `### webkit skipped\n\n${reason} Nothing WebKit runs or builds from changed (scripts/webkit-relevance.mjs):\n\n${paths.length ? list(paths) : "- no path"}\n`;
  return `### webkit runs\n\n${reason}${relevant.length ? `\n\n${list(relevant)}` : ""}\n`;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const env = process.env;
  let decision;
  try {
    decision = await decideWebkit({
      event: env.EVENT,
      before: env.BEFORE,
      repo: env.GH_REPO,
      headRepo: env.HEAD_REPO,
      headBranch: env.HEAD_BRANCH,
      runId: Number(env.RUN_ID),
      api:
        env.GH_REPO &&
        (async (path) =>
          JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf8" }))),
    });
  } catch (error) {
    decision = {
      run: true,
      reason: `The change could not be read (${error.message.split("\n")[0]}).`,
      relevant: [],
      paths: [],
    };
  }
  console.log(summary(decision));
  const outputs = [`webkit=${decision.run}`];
  if (decision.base)
    outputs.push(`base=${decision.base}`, `head=${decision.head}`);
  if (env.GITHUB_OUTPUT)
    appendFileSync(env.GITHUB_OUTPUT, outputs.map((o) => `${o}\n`).join(""));
  if (env.GITHUB_STEP_SUMMARY)
    appendFileSync(env.GITHUB_STEP_SUMMARY, summary(decision));
}
