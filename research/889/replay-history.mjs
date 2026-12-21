// Historical replay for #889: for each first-parent commit on a range of
// main, plan the commit against its parent with the current planner and
// policy, and list the gallery files the commit actually changed.
//
//   node research/889/replay-history.mjs FROM..TO OUT.json
//
// The current policy is applied to old trees, so a plan says what today's
// planner would have reached, not what ran at the time.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [range, out] = process.argv.slice(2);
const git = (...a) => execFileSync("git", a, { encoding: "utf8" }).trim();
const commits = git("rev-list", "--first-parent", "--reverse", range)
  .split("\n")
  .filter(Boolean);
const dir = mkdtempSync(join(tmpdir(), "889-replay-"));
const rows = [];
for (const c of commits) {
  const subject = git("log", "-1", "--format=%s", c);
  const examples = git(
    "diff",
    "--no-renames",
    "--name-status",
    `${c}^`,
    c,
    "--",
    "web/examples",
  )
    .split("\n")
    .filter(Boolean)
    .map((l) => l.split("\t"));
  const json = join(dir, `${c}.json`);
  let plan = null;
  let error = null;
  try {
    execFileSync(
      "node",
      [
        "scripts/verify-plan.mjs",
        "--base",
        `${c}^`,
        "--head",
        c,
        "--json",
        json,
      ],
      { stdio: "ignore" },
    );
    const p = JSON.parse(readFileSync(json, "utf8"));
    plan = {
      class: p.class,
      classes: p.classes,
      full: (Array.isArray(p.full) ? p.full : (p.full?.reasons ?? [])).map(
        (f) => `${f.path ?? ""}: ${f.reason}`,
      ),
      capabilities: (p.capabilities ?? []).map((x) => x.name),
      obligations: (p.obligations ?? []).map((o) => o.id),
      changes: (p.changes ?? []).map((x) => `${x.status} ${x.path}`),
      // Where the change reaches the app: the shell every page loads, or
      // only the lazily loaded areas named (from the selected specs'
      // reasons, which is how the planner records it).
      shell: (p.selected ?? []).some((u) =>
        (u.reasons ?? []).some((r) => r.startsWith("every spec: ")),
      ),
      shellReason:
        (p.selected ?? [])
          .flatMap((u) => u.reasons ?? [])
          .find((r) => r.startsWith("every spec: "))
          ?.slice(12) ?? null,
      areas: [
        ...new Set(
          (p.selected ?? []).flatMap((u) =>
            (u.reasons ?? []).flatMap((r) =>
              [...r.matchAll(/is loaded by area (\S+)/g)].map((m) => m[1]),
            ),
          ),
        ),
      ].sort(),
    };
  } catch (e) {
    error = String(e.message).slice(0, 300);
  }
  rows.push({ commit: c, subject, examples, plan, error });
  process.stderr.write(`${c.slice(0, 8)} ${plan ? plan.class : "ERROR"}\n`);
}
writeFileSync(out, JSON.stringify(rows, null, 1) + "\n");
