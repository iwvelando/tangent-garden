// Gather #889's compact results from a scratch directory into results/.
//
//   node research/889/collect.mjs SCRATCH
//
// SCRATCH holds scen/<name>/{changed,miss,plan}.json and timings, faults/
// logs, main-a/timings.json, history.json, paths.json and upper-bound.json.
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const s = process.argv[2];
const out = new URL("./results/", import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const read = (p) =>
  existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null;
const scenarios = [];
for (const name of readdirSync(join(s, "scen")).sort()) {
  const d = join(s, "scen", name);
  const plan = read(join(d, "plan.json"));
  const reasons = (plan?.selected ?? []).flatMap((u) => u.reasons ?? []);
  const failed = existsSync(join(d, "full.failed"));
  scenarios.push({
    name,
    patch: name === "s0-noop" ? null : `scenarios/${name}.patch`,
    plan: plan && {
      class: plan.class,
      shell: reasons.some((r) => r.startsWith("every spec: ")),
      areas: [
        ...new Set(
          reasons.flatMap((r) =>
            [...r.matchAll(/is loaded by area (\S+)/g)].map((m) => m[1]),
          ),
        ),
      ].sort(),
      full: plan.full?.reasons?.map((r) => `${r.path}: ${r.reason}`) ?? [],
    },
    fullGeneration: failed
      ? {
          failed: true,
          leftInDestination: readFileSync(join(d, "full.failed"), "utf8")
            .split("\n")
            .filter(Boolean),
        }
      : { seconds: read(join(d, "full", "timings.json"))?.total },
    candidate: failed
      ? null
      : read(join(d, "inc", "timings.json")) && {
          redrew: read(join(d, "inc", "timings.json")).selected,
          seconds: read(join(d, "inc", "timings.json")).total,
        },
    oracleAgainstCommitted: failed ? null : read(join(d, "changed.json")),
    candidateAgainstOracle: failed ? null : read(join(d, "miss.json")),
  });
}
writeFileSync(
  join(out, "scenarios.json"),
  JSON.stringify(scenarios, null, 1) + "\n",
);
const faults = [];
for (const fd of [join(s, "r2", "faults"), join(s, "r2", "faults-loom")])
  for (const f of readdirSync(fd)
    .filter((f) => /^f\d.*\.log$/.test(f) && !f.includes(".build."))
    .sort()) {
    const log = readFileSync(join(fd, f), "utf8");
    faults.push({
      fault: f.replace(/\.log$/, ""),
      seeded: readFileSync(join(fd, f.replace(/\.log$/, ".status")), "utf8")
        .trim()
        .split("\n"),
      passed: +(/(\d+) passed/.exec(log)?.[1] ?? 0),
      failed: +(/(\d+) failed/.exec(log)?.[1] ?? 0),
      failing: [...log.matchAll(/^\s+\d+\) \[chromium\] › (.*?)\s*$/gm)].map(
        (m) => m[1],
      ),
    });
  }
for (const fd of [join(s, "r2", "faults"), join(s, "r2", "faults-loom")])
  for (const f of readdirSync(fd)
    .filter((f) => f.endsWith(".status"))
    .sort()) {
    const name = f.replace(/\.status$/, "");
    if (faults.some((x) => x.fault === name)) continue;
    faults.push({
      fault: name,
      seeded: readFileSync(join(fd, f), "utf8").trim().split("\n"),
      scored: false,
      reason: "the build failed, so the gallery spec did not run",
    });
  }
writeFileSync(join(out, "faults.json"), JSON.stringify(faults, null, 1) + "\n");
const interrupts = [];
for (const d of ["int-term", "int-kill", "int-kill2", "int-stub"]) {
  const dir = join(s, "r2", d);
  if (!existsSync(dir)) continue;
  const text = (f) =>
    existsSync(join(dir, f)) ? readFileSync(join(dir, f), "utf8").trim() : null;
  interrupts.push({
    run: d,
    signal: d === "int-kill" || d === "int-kill2" ? "KILL" : "TERM",
    afterSeconds: d === "int-stub" ? 2 : 40,
    harnessTest:
      d === "int-stub"
        ? "a stand-in generator that fails on its second call"
        : undefined,
    unrelatedProcess: text("unrelated.txt"),
    exit: text("generate.log")?.split("\n").at(-1),
    destinationAgainstCommitted: text("compare.txt")?.split("\n")[0],
    stagingLeft: text("leftover.txt")?.split("\n").filter(Boolean).length ?? 0,
    orphanBrowsers:
      text("orphans.txt")?.split("\n").filter(Boolean).length ?? 0,
    ownedProcesses: text("owned.txt")?.split("\n").filter(Boolean).length ?? 0,
    // Recovery counts only with a successful second run that wrote its own
    // timings for every card (the seeded copy held none).
    recoveryExit:
      /^exit (\d+)$/m.exec(text("recover.log") ?? "")?.[1] ??
      `not recorded; the log ends: ${text("recover.log")?.split("\n").at(-1)}`,
    recoveryCards:
      read(join(dir, "gallery", "timings.json"))?.cards?.length ?? 0,
    recovery: text("recover-compare.txt")?.split("\n")[0] ?? null,
  });
}
writeFileSync(
  join(out, "interrupts.json"),
  JSON.stringify(interrupts, null, 1) + "\n",
);
const timings = {};
for (const r of ["main-a", "main-b", "main-serial"]) {
  const t = read(join(s, r, "timings.json"));
  const by = {};
  for (const c of t.cards) (by[c.notebook] ??= []).push(c.at);
  timings[r] = {
    parallel: t.parallel,
    total: +t.total.toFixed(1),
    notebooks: Object.fromEntries(
      Object.entries(by).map(([k, v]) => [
        k,
        {
          cards: v.length,
          first: +Math.min(...v).toFixed(1),
          last: +Math.max(...v).toFixed(1),
        },
      ]),
    ),
  };
}
writeFileSync(
  join(out, "timings.json"),
  JSON.stringify(timings, null, 1) + "\n",
);
writeFileSync(
  join(out, "history-plans.json.gz"),
  gzipSync(readFileSync(join(s, "history.json"))),
);
writeFileSync(
  join(out, "history-paths.json.gz"),
  gzipSync(readFileSync(join(s, "paths.json"))),
);
writeFileSync(
  join(out, "upper-bound.json"),
  readFileSync(join(s, "upper-bound.json")),
);
// The probes added for the second round: what a kept gallery carries, a
// stale build, the planner's inputs, the swap and the guards. Local paths
// are replaced by placeholders.
const scrub = (t) =>
  t.replaceAll(s, "<scratch>").replaceAll(process.cwd(), "<checkout>");
const r2 = (f) => join(s, "r2", f);
const kept = {};
for (const k of ["keep-none", "keep-3d"]) {
  const t = existsSync(r2(`${k}.txt`))
    ? readFileSync(r2(`${k}.txt`), "utf8")
    : null;
  if (t) kept[k] = scrub(t).trim().split("\n");
}
writeFileSync(join(out, "kept.json"), JSON.stringify(kept, null, 1) + "\n");
if (existsSync(r2("stale.txt")))
  writeFileSync(
    join(out, "stale-build.json"),
    JSON.stringify(
      scrub(readFileSync(r2("stale.txt"), "utf8"))
        .trim()
        .split("\n"),
      null,
      1,
    ) + "\n",
  );
const probes = {};
for (const f of readdirSync(r2("planner")).sort()) {
  const p = read(join(r2("planner"), f));
  const rs = (p.selected ?? []).flatMap((u) => u.reasons ?? []);
  probes[f.replace(/\.json$/, "")] = {
    class: p.class,
    full: (p.full?.reasons ?? []).map((r) => r.reason),
    shell: rs.some((r) => r.startsWith("every spec: ")),
    areas: [
      ...new Set(
        rs.flatMap((r) =>
          [...r.matchAll(/is loaded by area (\S+)/g)].map((m) => m[1]),
        ),
      ),
    ],
    obligations: (p.obligations ?? []).map((o) => o.id),
    changes: (p.changes ?? []).map((c) => `${c.status} ${c.path}`),
    chromium: (p.selected ?? []).filter((u) => u.unit.startsWith("chromium:"))
      .length,
  };
}
writeFileSync(
  join(out, "planner-probes.json"),
  JSON.stringify(probes, null, 1) + "\n",
);
writeFileSync(
  join(out, "swap.json"),
  scrub(readFileSync(r2("swap.json"), "utf8")),
);
writeFileSync(
  join(out, "guards.txt"),
  scrub(readFileSync(r2("guards.txt"), "utf8")),
);
console.log(`${scenarios.length} scenarios, ${faults.length} faults`);
