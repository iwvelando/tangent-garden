// For each broad product change: what each review push touched, and whether
// the shipped rule would take anything from CI for it at all.
//   git fetch origin +refs/pull/<n>/head:refs/research/923/<n> ...
//   node research/923/pushes.mjs > research/923/data/pushes.json
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { trustedProblems } from "../../scripts/verify-reuse.mjs";

const data = (f) =>
  JSON.parse(readFileSync(join(import.meta.dirname, "data", f), "utf8"));
const git = (...a) => execFileSync("git", a, { encoding: "utf8" }).trim();
const wanted = new Set(data("replay.json").rows.map((r) => r.pr));
const commits = new Map(data("plans.json").commits.map((c) => [c.pr, c.sha]));
// Tests, recorded durations and Markdown: what the follow-up exceptions cover.
const outside = (p) =>
  /^tests\//.test(p) ||
  /_test\.go$/.test(p) ||
  /^scripts\/.*\.test\.mjs$/.test(p) ||
  /\.md$/.test(p) ||
  /^scripts\/go-(race|local)-durations\.json$/.test(p);
const out = data("timelines.json")
  .filter((r) => wanted.has(r.pr))
  .map((r) => {
    const sha = commits.get(r.pr);
    const pushes = r.heads.slice(1).map((h, i) => {
      const files = git("diff", "--name-only", r.heads[i].sha, h.sha).split(
        "\n",
      );
      return {
        head: h.sha,
        files: files.length,
        application: files.filter((p) => !outside(p)).length,
      };
    });
    return {
      pr: r.pr,
      refused: trustedProblems({
        cwd: process.cwd(),
        base: git("rev-parse", `${sha}^`),
        tree: git("rev-parse", `${sha}^{tree}`),
        names: [],
      }),
      pushes,
    };
  });
console.log(JSON.stringify(out, null, 1));
