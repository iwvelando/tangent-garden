// Reads one past Verify run into the state the shipped rule decides on
// (scripts/verify-reuse.mjs), through its own reader. GET requests only, and
// every answer is kept under .verification/research-917 (ignored by Git).
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { packing, reader } from "../../scripts/verify-reuse.mjs";
import { repository } from "../../scripts/verify-observe.mjs";

const repo = repository(process.env);
const cache = process.env.RESEARCH_CACHE ?? ".verification/research-917";
mkdirSync(cache, { recursive: true });
const git = (...a) =>
  execFileSync("git", a, { encoding: "utf8", maxBuffer: 2 ** 28 });
let active = 0;
const waiting = [];
const slot = async () => {
  if (active >= 24) await new Promise((r) => waiting.push(r));
  active++;
};
const free = () => (active--, waiting.shift()?.());
const api = async (path, { raw = false } = {}) => {
  const file = join(
    cache,
    createHash("sha256").update(path).digest("hex").slice(0, 32),
  );
  if (existsSync(file))
    return raw ? readFileSync(file) : JSON.parse(readFileSync(file, "utf8"));
  await slot();
  try {
    const out = await new Promise((done, fail) =>
      execFile(
        "gh",
        ["api", "--method", "GET", path],
        { encoding: "buffer", maxBuffer: 2 ** 28, timeout: 60_000 },
        (e, o, s) =>
          e ? fail(Object.assign(e, { stderr: String(s) })) : done(o),
      ),
    );
    writeFileSync(file, out);
    return raw ? out : JSON.parse(out);
  } finally {
    free();
  }
};

export const names = (rev) =>
  git("ls-tree", "--name-only", rev, "tests/")
    .split("\n")
    .map((p) => p.slice(6));

// The listing a live run takes from `npx playwright test --list` is built
// from the run's own reports, so this cannot see a missing case.
export async function stateOf(id) {
  const info = await api(`repos/${repo}/actions/runs/${id}`);
  // The tested tree, from GitHub's merge commit named by a shard's report.
  let named = null;
  const candidate = {
    repository: repo,
    get tree() {
      return named;
    },
    dirty: false,
    cwd: process.cwd(),
  };
  const watching = async (path, options) => {
    const got = await api(path, options);
    if (/\/git\/commits\//.test(path)) named ??= got.tree.sha;
    return got;
  };
  const r = reader({
    repo,
    candidate: () => candidate,
    listing: () => ({}),
    packed: () => [],
    api: watching,
  });
  // `replay` copies the candidate before the commit is read, so ask twice:
  // the second time every answer is cached and the tree is known.
  let state = await r.replay(Number(id)).catch(() => null);
  if (!state?.candidate.tree) state = await r.replay(Number(id));
  const merge = [...state.commits.entries()][0];
  if (!merge) return { info, error: "no shard report names a commit" };
  const [, { tree, parents }] = merge;

  const durations = JSON.parse(
    git("show", `${parents[1]}:tests/test-durations.json`),
  );
  state.candidate.tree = tree;
  state.packed = packing(names(parents[1]), durations);
  const first = [...state.reports.values()].find((x) => x.json)?.json;
  state.listing = {
    config: { ...first.config, webServer: { ...first.config.webServer } },
    suites: [...state.reports.values()].flatMap((x) => x.json?.suites ?? []),
  };
  return {
    info,
    state,
    tree,
    durations,
    wanted: state
      .packed(1)
      .flat()
      .map((f) => `chromium:tests/${f}`),
  };
}
