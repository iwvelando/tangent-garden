// A natural check of the planner's claim about a correction: of the Chromium
// spec files a correction does not select, which failed on the corrected
// tree in CI's first attempt? Reads the failed shards' own reports.
//   node research/925/oracle.mjs > research/925/data/oracle.json
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { effectiveUnits, makePlan } from "../../scripts/verify-plan.mjs";
import { artifactJson } from "../../scripts/verify-observe.mjs";
import { policyFor } from "./policy.mjs";

const repo = "iwvelando/tangent-garden";
const data = (f) =>
  JSON.parse(readFileSync(join(import.meta.dirname, "data", f), "utf8"));
const gh = (p) =>
  JSON.parse(
    execFileSync("gh", ["api", "--method", "GET", p], {
      encoding: "utf8",
      maxBuffer: 2 ** 28,
    }),
  );
const rows = data("corrections.json").rows.filter((r) => r.latest || r.step);
const runs = new Map(
  data("runs.json").flatMap((p) => p.heads.map((h) => [h.sha, h])),
);
const out = [];
for (const r of rows) {
  const run = runs.get(r.to);
  const row = {
    pr: r.pr,
    from: r.from.slice(0, 12),
    to: r.to.slice(0, 12),
    kept: r.kept,
    whole: r.whole.chromium,
    shardsPassed: run.passed,
    failures: [],
  };
  if (run.passed < 12) row.shardsNotPassed = 12 - run.passed;
  if (r.kept && run.passed < 12 && run.passed) {
    const jobs = gh(
      `repos/${repo}/actions/runs/${run.run}/attempts/1/jobs?per_page=100`,
    ).jobs.filter(
      (j) => /^chromium/.test(j.name) && j.conclusion === "failure",
    );
    const arts = gh(
      `repos/${repo}/actions/runs/${run.run}/artifacts?per_page=100`,
    ).artifacts;
    const delta = effectiveUnits(
      makePlan({ base: r.from, head: r.to, policy: policyFor(r.from, r.to) }),
    );
    for (const j of jobs) {
      const k = /\((\d+)\//.exec(j.name)[1];
      const a = arts
        .filter((x) => new RegExp(`chromium-test-timings-${k}$`).test(x.name))
        .sort((x, y) => Date.parse(x.created_at) - Date.parse(y.created_at))
        .find(
          (x) => Date.parse(x.created_at) >= Date.parse(j.started_at) - 1000,
        );
      if (!a || a.expired) {
        row.failures.push({
          shard: k,
          unread: a ? "expired" : arts.map((x) => x.name).slice(0, 4),
        });
        continue;
      }
      const got = artifactJson(repo, a.id);
      const report = got.suites
        ? got
        : (Object.values(got).find((x) => x?.suites) ?? got[0]?.json ?? {});
      if (!report.suites) {
        row.failures.push({ shard: k, unread: Object.keys(got).slice(0, 4) });
        continue;
      }
      const walk = (s, file) => {
        for (const sp of s.specs ?? [])
          for (const t of sp.tests)
            if (t.status === "unexpected") {
              const unit = `chromium:tests/${file}`;
              row.failures.push({
                shard: k,
                unit,
                title: sp.title,
                omittedByCorrection: !delta.has(unit),
                error: String(t.results.at(-1)?.error?.message ?? "")
                  .replace(/\u001b\[\d+m/g, "")
                  .split("\n")[0]
                  .slice(0, 200),
              });
            }
        for (const c of s.suites ?? []) walk(c, file);
      };
      for (const s of report.suites) walk(s, s.file);
    }
  }
  out.push(row);
}
console.log(JSON.stringify(out, null, 1));
