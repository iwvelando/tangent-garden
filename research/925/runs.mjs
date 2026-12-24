// The heads of recent merged pull requests, each with its Verify run and
// how much of that run's Chromium had passed when the next head was pushed.
// GET requests only; it keeps times, names and outcomes.
//   node research/925/runs.mjs <first pr> > research/925/data/runs.json
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

const repo = "iwvelando/tangent-garden";
const cache = ".verification/research-925";
mkdirSync(cache, { recursive: true });
const api = (path) => {
  const file = join(
    cache,
    createHash("sha256").update(path).digest("hex").slice(0, 32),
  );
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  const out = execFileSync("gh", ["api", "--method", "GET", path], {
    encoding: "utf8",
    maxBuffer: 2 ** 28,
  });
  writeFileSync(file, out);
  return JSON.parse(out);
};
const pages = (path, key) => {
  const out = [];
  for (let page = 1; ; page++) {
    const got = api(`${path}&per_page=100&page=${page}`);
    const items = key ? got[key] : got;
    out.push(...items);
    if (items.length < 100) return out;
  }
};
const first = Number(process.argv[2] ?? 700);
const pulls = pages(`repos/${repo}/pulls?state=closed&sort=created`).filter(
  (p) => p.merged_at && p.number >= first,
);
const runs = pages(
  `repos/${repo}/actions/workflows/ci.yml/runs?event=pull_request&created=>=2026-12-10`,
  "workflow_runs",
);
const t = (s) => Date.parse(s) / 1000;
const out = [];
for (const p of pulls.sort((a, b) => a.number - b.number)) {
  const own = runs
    .filter(
      (r) =>
        r.head_branch === p.head.ref &&
        t(r.created_at) >= t(p.created_at) - 60 &&
        t(r.created_at) <= t(p.merged_at),
    )
    .sort((a, b) => t(a.created_at) - t(b.created_at));
  const heads = own.map((r, i) => {
    const next = own.slice(i + 1).find((n) => n.head_sha !== r.head_sha);
    const cut = next ? t(next.created_at) : null;
    const jobs = pages(
      `repos/${repo}/actions/runs/${r.id}/attempts/1/jobs?x=1`,
      "jobs",
    );
    const chromium = jobs.filter((j) => /^chromium/.test(j.name));
    const passedBy = (at) =>
      chromium.filter(
        (j) =>
          j.conclusion === "success" &&
          (at === null || t(j.completed_at) <= at),
      ).length;
    return {
      sha: r.head_sha,
      run: r.id,
      created: r.created_at,
      attempts: r.run_attempt,
      conclusion: r.conclusion,
      shards: chromium.length,
      passed: passedBy(null),
      passedAtNextPush: next ? passedBy(cut) : null,
      minutesToNextPush: next
        ? +((cut - t(r.created_at)) / 60).toFixed(1)
        : null,
      chromiumEnd: chromium.length
        ? +(
            (Math.max(...chromium.map((j) => t(j.completed_at) || 0)) -
              t(r.created_at)) /
            60
          ).toFixed(1)
        : null,
      ended: +((t(r.updated_at) - t(r.created_at)) / 60).toFixed(1),
    };
  });
  out.push({
    pr: p.number,
    title: p.title,
    merge: p.merge_commit_sha,
    author: p.user.login,
    opened: p.created_at,
    merged: p.merged_at,
    heads,
  });
}
console.log(JSON.stringify(out, null, 1));
