// node plans.mjs <dir of the planner before> [out.json]
// Plans every case before and now, then every pair of cases and a fixed
// set of larger mixtures with today's planner, and checks the union.
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  Worker,
  isMainThread,
  parentPort,
  workerData,
} from "node:worker_threads";
import { cases } from "./cases.mjs";
import { edit, git } from "./trees.mjs";
const root = git(["rev-parse", "--show-toplevel"]);
const base = process.env.BASE ?? "6628d8d7";
const brief = (p) => {
  const units = p.selected.map((s) => s.unit);
  const n = (k) => units.filter((u) => u.startsWith(k)).length;
  return {
    planner: p.planner.version,
    policy: p.policy.version,
    class: p.class,
    full: p.full?.reasons.map((r) => `${r.path ?? ""}: ${r.reason}`) ?? null,
    chromium: n("chromium:"),
    webkit: n("webkit:"),
    go: n("go:"),
    script: n("script:"),
    check: n("check:"),
    units,
    obligations: p.obligations.map((o) => o.id).sort(),
    gate: p.policyInForce.command,
  };
};
if (!isMainThread) {
  const load = {};
  parentPort.on("message", async ({ id, dir, head }) => {
    const { makePlan } = (load[dir] ??= await import(`${dir}/verify-plan.mjs`));
    parentPort.postMessage({
      id,
      plan: brief(makePlan({ cwd: root, mode: "commit", base, head })),
    });
  });
} else {
  const before = resolve(process.argv[2]);
  const now = resolve(process.env.PLANNER_NOW ?? `${root}/scripts`); // PLANNER_NOW: a broken copy, to see this check fail
  const names = Object.keys(cases);
  const mix = (list) => {
    const files = {};
    for (const n of list)
      for (const [p, f] of Object.entries(cases[n].files)) {
        const was = files[p];
        files[p] = was ? (t) => f(was(t)) : f;
      }
    return edit(base, files);
  };
  const sets = names.map((n) => [n]);
  names.forEach((a, i) => names.slice(i + 1).forEach((b) => sets.push([a, b])));
  // Sixty mixtures of three to six, from a fixed linear congruence.
  let seed = 917;
  const rnd = (k) => (seed = (seed * 48271) % 2147483647) % k;
  for (let i = 0; i < 60; i++) {
    const s = new Set();
    const size = 3 + rnd(4);
    while (s.size < size) s.add(names[rnd(names.length)]);
    sets.push([...s]);
  }
  const jobs = [];
  for (const s of sets) {
    const head = mix(s);
    jobs.push({ set: s, dir: now, head, when: "now" });
    if (s.length === 1)
      jobs.push({ set: s, dir: before, head, when: "before" });
  }
  const pool = Array.from(
    { length: 10 },
    () => new Worker(new URL(import.meta.url), { argv: process.argv.slice(2) }),
  );
  let next = 0,
    left = jobs.length;
  await new Promise((done, fail) =>
    pool.forEach((w) => {
      const give = () =>
        next < jobs.length &&
        w.postMessage({ id: next, ...jobs[next++], set: undefined });
      w.on("error", fail);
      w.on("message", ({ id, plan }) => {
        jobs[id].plan = plan;
        if (--left === 0) done();
        else give();
      });
      give();
    }),
  );
  await Promise.all(pool.map((w) => w.terminate()));
  const get = (s, when) =>
    jobs.find((j) => j.when === when && j.set.join() === s).plan;
  const total = Math.max(...jobs.map((j) => j.plan.chromium));
  const kind = (p) =>
    p.full
      ? "full"
      : p.chromium === 0
        ? "none"
        : p.chromium >= total - 1
          ? "all"
          : "some";
  let wrong = 0;
  const table = names.map((n) => {
    const [b, a] = [get(n, "before"), get(n, "now")];
    const ok = kind(b) === cases[n].before && kind(a) === cases[n].now;
    if (!ok) wrong++;
    console.log(
      `${ok ? "  " : "!!"} ${n.padEnd(14)} before ${kind(b).padEnd(4)} ${b.chromium}+${b.webkit} go ${b.go}  now ${kind(a).padEnd(4)} ${a.chromium}+${a.webkit} go ${a.go}  ${a.gate}`,
    );
    return {
      case: n,
      expected: { before: cases[n].before, now: cases[n].now },
      before: { kind: kind(b), ...b },
      now: { kind: kind(a), ...a },
    };
  });
  // A spec file the mixture itself deletes is owed by nobody.
  const gone = (set) =>
    set.flatMap((n) =>
      Object.entries(cases[n].files)
        .filter(([, f]) => f === null)
        .map(([p]) => p),
    );
  const losses = [];
  for (const j of jobs.filter((j) => j.set.length > 1)) {
    for (const n of j.set) {
      const part = get(n, "now");
      if (part.full && !j.plan.full)
        losses.push([j.set.join("+"), n, "full route"]);
      if (j.plan.full) continue; // runs everything
      for (const u of part.units)
        if (
          !j.plan.units.includes(u) &&
          !gone(j.set).some((p) => u.endsWith(`:${p}`))
        )
          losses.push([j.set.join("+"), n, u]);
      for (const o of part.obligations)
        if (!j.plan.obligations.includes(o))
          losses.push([j.set.join("+"), n, `local:${o}`]);
    }
  }
  const mixes = jobs.filter((j) => j.set.length > 1);
  const routes = Object.groupBy(mixes, (j) => kind(j.plan));
  console.log(
    `${mixes.length} mixtures: ${Object.entries(routes)
      .map(([k, v]) => `${v.length} ${k}`)
      .join(", ")}; ${losses.length} losses; ${wrong} unexpected`,
  );
  for (const l of losses.slice(0, 30)) console.log("  lost:", l.join(" · "));
  if (process.argv[3])
    writeFileSync(
      process.argv[3],
      JSON.stringify(
        {
          base,
          table: table.map(({ before: b, now: a, ...r }) => ({
            ...r,
            before: b,
            now: a,
          })),
          mixtures: mixes.map((j) => ({
            set: j.set,
            kind: kind(j.plan),
            chromium: j.plan.chromium,
          })),
          losses,
        },
        null,
        1,
      ) + "\n",
    );
}
