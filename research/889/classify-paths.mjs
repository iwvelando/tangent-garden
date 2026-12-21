// Per-path reach for #889: for each first-parent commit in a range, plan
// each changed path on its own (scripts/verify-plan.mjs planChanges, on the
// commit's own tree) and record whether it expands to full, reaches the
// shell, reaches only named areas, or owes no artwork.
//
//   node research/889/classify-paths.mjs FROM..TO OUT.json
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { planChanges, treeChanges } from "../../scripts/verify-plan.mjs";
import { treeSource } from "../../scripts/verify-graph.mjs";

const [range, out] = process.argv.slice(2);
const git = (...a) => execFileSync("git", a, { encoding: "utf8" }).trim();
const commits = git("rev-list", "--first-parent", "--reverse", range)
  .split("\n")
  .filter(Boolean);
const rows = [];
for (const c of commits) {
  const tree = git("rev-parse", `${c}^{tree}`);
  const source = treeSource(tree);
  const changes = treeChanges(`${c}^`, c, process.cwd());
  const paths = [];
  for (const change of changes) {
    const p = planChanges({ changes: [change], source });
    const reasons = p.selected.flatMap((u) => u.reasons);
    const shell = reasons.some((r) => r.startsWith("every spec: "));
    const areas = [
      ...new Set(
        reasons.flatMap((r) =>
          [...r.matchAll(/is loaded by area (\S+)/g)].map((m) => m[1]),
        ),
      ),
    ].sort();
    const artwork = p.obligations.some((o) => o.id === "thumbnails");
    paths.push({
      path: change.path,
      status: change.status,
      kind: p.full
        ? "full"
        : shell
          ? "shell"
          : areas.length
            ? "area"
            : artwork
              ? "artwork"
              : "none",
      areas,
      full: p.full?.reasons.map((r) => r.reason) ?? [],
    });
  }
  rows.push({ commit: c, subject: git("log", "-1", "--format=%s", c), paths });
  process.stderr.write(`${c.slice(0, 8)} ${paths.length}\n`);
}
writeFileSync(out, JSON.stringify(rows, null, 1) + "\n");
