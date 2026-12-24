// What each reviewer correction reaches, against what its whole pull
// request owes, under today's rules. For every later head F and earlier
// head H of a merged pull request:
//   whole    the plan of F against its merge base, which is what is owed
//   earlier  the plan of H against the same base
//   delta    the plan of F against H, the only thing that could say which
//            of H's results still stand
//   node research/925/corrections.mjs > research/925/data/corrections.json
import { execFileSync } from "node:child_process";
import { cpus } from "node:os";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { effectiveUnits, makePlan } from "../../scripts/verify-plan.mjs";
import { localSeconds, trustedPath } from "../../scripts/verify-reuse.mjs";
import { policyFor } from "./policy.mjs";

const git = (...a) =>
  execFileSync("git", a, { encoding: "utf8", maxBuffer: 2 ** 28, stdio: ["ignore", "pipe", "pipe"] }).trim();
const here = import.meta.dirname;

if (isMainThread) {
  const pulls = JSON.parse(readFileSync(join(here, "data/runs.json"), "utf8"));
  const jobs = [];
  const shas = new Set();
  for (const p of pulls) {
    if (p.heads.length < 2) continue;
    const heads = [...new Set(p.heads.map((h) => h.sha))];
    heads.forEach((s) => shas.add(s));
    const last = heads.at(-1);
    heads.slice(0, -1).forEach((h, i) =>
      jobs.push({ pr: p.pr, title: p.title, merge: p.merge, from: h, to: last, handoff: i === 0, latest: i === heads.length - 2 }),
    );
    // And each push against the one before it.
    heads.slice(0, -2).forEach((h, i) =>
      jobs.push({ pr: p.pr, title: p.title, merge: p.merge, from: h, to: heads[i + 1], step: true }),
    );
  }
  const missing = [...shas].filter((s) => {
    try { git("cat-file", "-e", `${s}^{commit}`); return false; } catch { return true; }
  });
  if (missing.length) git("fetch", "-q", "--no-tags", "origin", ...missing);
  const out = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.max(2, Math.floor(cpus().length * 0.6)) }, () =>
      new Promise((done, fail) => {
        const w = new Worker(new URL(import.meta.url), { workerData: {} });
        const give = () => {
          if (next >= jobs.length) { w.terminate(); done(); return; }
          w.postMessage({ i: next, job: jobs[next++] });
        };
        w.on("message", ({ i, row }) => { out[i] = row; give(); });
        w.on("error", fail);
        give();
      }),
    ),
  );
  console.log(JSON.stringify({ rules: git("rev-parse", "--short=12", "HEAD:scripts/verify-plan-policy.mjs"), rows: out }, null, 1));
} else {
  void workerData;
  const durations = JSON.parse(readFileSync(join(here, "../../tests/test-durations.json"), "utf8"));
  const main = git("rev-parse", "origin/main");
  void main;
  parentPort.on("message", ({ i, job }) => {
    const { from, to, merge } = job;
    const baseTip = git("rev-parse", `${merge}^`);
    const mb = (h) => git("merge-base", h, baseTip);
    const [b0, b1] = [mb(from), mb(to)];
    const policy = policyFor(b1, from, to);
    const describe = (p) => {
      const units = [...effectiveUnits(p)];
      const chromium = units.filter((u) => u.startsWith("chromium:"));
      const shell = p.selected.some((s) => s.reasons.some((r) => r.startsWith("every spec: ")));
      return {
        class: p.class,
        full: p.full?.reasons.map((r) => `${r.path}: ${r.reason}`).slice(0, 3) ?? null,
        shell,
        chromium: chromium.length,
        seconds: Math.round(localSeconds(chromium, durations)),
        webkit: units.filter((u) => u.startsWith("webkit:")).length,
        go: units.filter((u) => u.startsWith("go:")).length,
        artwork: p.obligations.some((o) => o.id === "thumbnails"),
        units: chromium,
      };
    };
    const plan = (base, head) => describe(makePlan({ base, head, policy }));
    const whole = plan(b1, to);
    const earlier = plan(b0, from);
    const delta = plan(from, to);
    const paths = git("diff-tree", "-r", "--name-only", "--no-renames", from, to).split("\n").filter(Boolean);
    const machinery = git("diff-tree", "-r", "--name-only", "--no-renames", b1, to).split("\n").filter((p) => p && trustedPath(p));
    const kept = delta.full ? [] : whole.units.filter((u) => !delta.units.includes(u));
    const strip = ({ units, ...rest }) => (void units, rest);
    parentPort.postMessage({
      i,
      row: {
        ...job, sameBase: b0 === b1, machinery,
        paths: paths.slice(0, 60), pathCount: paths.length,
        whole: strip(whole), earlier: strip(earlier), delta: strip(delta),
        kept: kept.length, keptSeconds: Math.round(localSeconds(kept, durations)),
      },
    });
  });
}
