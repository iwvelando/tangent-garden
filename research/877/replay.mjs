// node replay.mjs <repo root with planner> <mirror> : plans each failed run's tested merge under today's planner and policy.
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import {
  Worker,
  isMainThread,
  parentPort,
  workerData,
} from "node:worker_threads";
const [root, mirror] = process.argv.slice(2);
const env = {
  ...process.env,
  GIT_AUTHOR_NAME: "r",
  GIT_AUTHOR_EMAIL: "r@example.invalid",
  GIT_COMMITTER_NAME: "r",
  GIT_COMMITTER_EMAIL: "r@example.invalid",
  GIT_AUTHOR_DATE: "2026-12-25T00:00:00Z",
  GIT_COMMITTER_DATE: "2026-12-25T00:00:00Z",
};
const git = (...a) =>
  execFileSync("git", a, {
    cwd: mirror,
    encoding: "utf8",
    env,
    maxBuffer: 2 ** 28,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
if (!isMainThread) {
  const { makePlan } = await import(`${root}/scripts/verify-plan.mjs`);
  const policy = await import(`${root}/scripts/verify-plan-policy.mjs`);
  const policyFor = (rev) => {
    const s = new Set(git("ls-tree", "-r", "--name-only", rev).split("\n"));
    const has = (p) => s.has(p);
    return {
      ...policy,
      engineBoundaries: Object.fromEntries(
        Object.entries(policy.engineBoundaries).map(([n, b]) => [
          n,
          { ...b, consumers: b.consumers.filter(has) },
        ]),
      ),
      rules: policy.rules.map((r) =>
        r.units
          ? {
              ...r,
              units: r.units.filter(
                (u) => !u.startsWith("script:") || has(u.slice(7)),
              ),
            }
          : r,
      ),
    };
  };
  parentPort.on("message", ({ i, base, head, merge }) => {
    try {
      const m =
        merge ??
        git(
          "commit-tree",
          git("merge-tree", "--write-tree", base, head).split("\n")[0],
          "-p",
          base,
          "-p",
          head,
          "-m",
          "m",
        );
      const p = makePlan({
        cwd: mirror,
        mode: "merge",
        head: m,
        policy: policyFor(m),
      });
      parentPort.postMessage({
        i,
        m,
        tree: p.source?.candidateTree,
        class: p.class,
        classes: p.classes,
        full:
          p.full?.reasons.map((r) => `${r.path ?? ""}: ${r.reason}`) ?? null,
        units: p.selected.map((s) => s.unit),
        paths: p.changes.map((c) => c.path),
        inv:
          p.inventory &&
          Object.fromEntries(
            Object.entries(p.inventory).map(([k, v]) => [
              k,
              Array.isArray(v) ? v.length : v,
            ]),
          ),
      });
    } catch (e) {
      parentPort.postMessage({
        i,
        error: String(e.stderr || e.message).slice(0, 300),
      });
    }
  });
} else {
  const jobs = JSON.parse(readFileSync(process.argv[4]));
  const out = process.argv[5];
  const pool = Array.from(
    { length: 8 },
    () => new Worker(new URL(import.meta.url), { argv: process.argv.slice(2) }),
  );
  let next = 0,
    left = jobs.length;
  const res = new Array(jobs.length);
  await new Promise((done) => {
    for (const w of pool) {
      const go = () => {
        if (next < jobs.length) {
          const i = next++;
          w.postMessage({ i, ...jobs[i] });
        }
      };
      w.on("message", (r) => {
        res[r.i] = { ...jobs[r.i], ...r };
        if (--left === 0) done();
        else go();
      });
      go();
    }
  });
  for (const w of pool) w.terminate();
  writeFileSync(out, JSON.stringify(res));
  console.log(
    "planned",
    res.length,
    "errors",
    res.filter((r) => r.error).length,
    [...new Set(res.filter((r) => r.error).map((r) => r.error))].slice(0, 5),
  );
}
