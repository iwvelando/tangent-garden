// Plans each of the last merges on main with the planner checked out here:
// its class, route, Chromium files and whether it owes artwork.
//   node research/923/plans.mjs <rev> <count> > research/923/data/plans.json
import { execFile, execFileSync } from "node:child_process";
import { cpus, tmpdir } from "node:os";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { effectiveUnits } from "../../scripts/verify-plan.mjs";
import { route } from "../../scripts/verify-change.mjs";
import { localSeconds } from "../../scripts/verify-reuse.mjs";

const [rev = "origin/main", count = "60"] = process.argv.slice(2);
const git = (...args) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 2 ** 28 }).trim();
const commits = git("log", rev, `-${count}`, "--first-parent", "--format=%H %s")
  .split("\n")
  .map((l) => ({ sha: l.slice(0, 40), subject: l.slice(41) }));
// One schedule for every row, so the estimates compare.
const durations = JSON.parse(git("show", `${rev}:tests/test-durations.json`));
const dir = mkdtempSync(join(tmpdir(), "plans-"));
const plan = ({ sha }) =>
  new Promise((done, fail) => {
    const file = join(dir, `${sha}.json`);
    execFile(
      "node",
      [
        "scripts/verify-plan.mjs",
        "--base",
        `${sha}^`,
        "--head",
        sha,
        "--json",
        file,
      ],
      { maxBuffer: 2 ** 28 },
      (error, _, stderr) =>
        error
          ? fail(new Error(`${sha}: ${stderr}`))
          : done(JSON.parse(readFileSync(file, "utf8"))),
    );
  });
const out = [];
let next = 0;
await Promise.all(
  Array.from({ length: Math.max(2, cpus().length - 4) }, async () => {
    while (next < commits.length) {
      const i = next++;
      const p = await plan(commits[i]);
      const units = [...effectiveUnits(p)].map((u) => u.unit ?? u);
      const chromium = units.filter((u) => u.startsWith("chromium:"));
      const files = git(
        "diff",
        "--name-only",
        `${commits[i].sha}^`,
        commits[i].sha,
      ).split("\n");
      out[i] = {
        sha: commits[i].sha.slice(0, 12),
        pr: Number(/\(#(\d+)\)$/.exec(commits[i].subject)?.[1]) || null,
        subject: commits[i].subject,
        class: p.class,
        route: route(p).kind,
        chromium: chromium.length,
        webkit: units.filter((u) => u.startsWith("webkit:")).length,
        go: units.filter((u) => u.startsWith("go:")).length,
        chromiumLocalSeconds: Math.round(localSeconds(chromium, durations)),
        owesArtwork: (p.local ?? p.obligations ?? []).some(
          (o) => (o.id ?? o) === "thumbnails",
        ),
        artworkFiles: files.filter((f) => f.startsWith("web/examples/")).length,
        productFiles: files.filter(
          (f) =>
            /^(web|engine|cmd|public|physical)\//.test(f) &&
            !f.startsWith("web/examples/") &&
            !f.endsWith("_test.go"),
        ).length,
      };
    }
  }),
);
rmSync(dir, { recursive: true });
console.log(
  JSON.stringify({ rev: git("rev-parse", rev), commits: out }, null, 1),
);
