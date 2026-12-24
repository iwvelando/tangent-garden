// node research/917/runners.mjs [--read out.json] — runner minutes for each
// pull request's Verify runs. Every job of every attempt that had a runner
// counts from its start to its end, and a job a rerun carried over counts
// once. Reads data/runners.json, or GitHub (GET only) with --read.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const runs = {
  "#916": [50929652306, 50933213666],
  "#931": [51179702482, 51182116671],
  "#934": [51216510219, 51217423492, 51217585590],
  "#937": [51408819700, 51411764197],
};
const at = "repos/iwvelando/tangent-garden/actions/runs";
const get = (path) =>
  JSON.parse(
    execFileSync("gh", ["api", "--method", "GET", path], {
      encoding: "utf8",
      maxBuffer: 2 ** 28,
    }),
  );
function read() {
  return Object.entries(runs).flatMap(([pr, ids]) =>
    ids.map((id) => {
      const run = get(`${at}/${id}`);
      const seen = new Map();
      for (let a = 1; a <= run.run_attempt; a++)
        for (const j of get(`${at}/${id}/attempts/${a}/jobs?per_page=100`).jobs)
          if (j.runner_name)
            seen.set(
              `${j.name} ${j.started_at}`,
              (Date.parse(j.completed_at) - Date.parse(j.started_at)) / 1000,
            );
      return {
        pr,
        run: id,
        attempts: run.run_attempt,
        conclusion: run.conclusion,
        jobs: seen.size,
        seconds: [...seen.values()].reduce((x, y) => x + y, 0),
      };
    }),
  );
}
const live = process.argv[2] === "--read";
const rows = live
  ? read()
  : JSON.parse(
      readFileSync(join(import.meta.dirname, "data/runners.json"), "utf8"),
    );
if (live && process.argv[3])
  writeFileSync(process.argv[3], JSON.stringify(rows, null, 1) + "\n");
for (const r of rows)
  console.log(
    r.pr,
    r.run,
    `${r.attempts} attempt(s)`,
    r.conclusion.padEnd(9),
    `${r.jobs} jobs`,
    (r.seconds / 60).toFixed(1),
    "min",
  );
for (const pr of Object.keys(runs)) {
  const mine = rows.filter((r) => r.pr === pr),
    sum = (l) => Math.round(l.reduce((x, r) => x + r.seconds, 0) / 60);
  console.log(
    `${pr}: ${sum(mine)} min, ${sum(mine.filter((r) => r.conclusion === "cancelled"))} in canceled runs`,
  );
}
