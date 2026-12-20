// node fp-analyze2.mjs <fp.tsv> <ci art dir of one run>  (#886, F005)
// Separates: duplicate arguments (whole-package binary), exact vs upper
// bound fingerprints, groups unsafe to share (verified by reading the tests),
// the potential of a per-binary cache under CI's native placement, and the
// cost existing caches already pay once per binary.
import fs from "node:fs";
const [fpFile, artDir] = process.argv.slice(2);
const rows = fs.readFileSync(fpFile, "utf8").trim().split("\n").map((l) => { const [name, jh, vh, test, nested, s] = l.split("\t"); return { name, jh, test, nested: +nested, s: +s }; });
const top = rows.filter((r) => r.nested === 0);
const denom = top.reduce((a, r) => a + r.s, 0);
// Exact: request types with no field JSON hides (checked by cmd/zzfields).
const exact = /^(physical\.Build(Planar|Lace|Fractal|Zoetrope|Surface|Oloid|Recursive|Section)Solid|engine3\.RunScan|engine3\.NewScan|shorten\.Solve(Loop|Bloom)?|engine4\.Compute)$/;
// Unsafe to share, by reading the tests: reruns under changed package knobs
// (maxScanCells/maxScanCalls), or results with retained mutable state (a
// LoopFilm's checkpoints change on seeks).
const unsafeGroups = { "engine3.RunScan 17999b48d86d414f": "TestScanBudgets lowers maxScanCalls/maxScanCells between calls", "engine3.RunScan 75c4169f141451ec": "TestScanRecheckReserve lowers maxScanCells then maxScanCalls", "shorten.SolveLoop *": "a LoopFilm retains checkpoints that seeks change" };
const shardOf = new Map();
// artDir: a run's downloaded race-test-timings-<k> directories, or a
// placement JSON from placement.mjs (which outlives the artifacts).
if (artDir.endsWith(".json")) { for (const [k, shard] of Object.entries(JSON.parse(fs.readFileSync(artDir, "utf8")))) { const [p, t] = k.split(" "); shardOf.set(p.replace("tangentgarden/", "").split("/").pop() + "." + t, shard); } }
else for (let k = 1; k <= 6; k++) { const j = JSON.parse(fs.readFileSync(`${artDir}/race-test-timings-${k}/native-timings.json`)); for (const [p, v] of Object.entries(j.packages)) for (const t of Object.keys(v.tests)) shardOf.set(p.replace("tangentgarden/", "").split("/").pop() + "." + t, k); }
const groups = new Map(); let jsonerr = 0, jsonerrS = 0, noTest = 0;
for (const r of top) { if (r.jh === "jsonerr") { jsonerr++; jsonerrS += r.s; continue; } if (!r.test) noTest++; const k = r.name + " " + r.jh; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
const acc = { dup: 0, dupExact: 0, potential: 0, potentialExact: 0, potentialSafe: 0, unsafe: 0, unassigned: new Set() };
const list = [];
for (const [k, g] of groups) {
  if (g.length < 2) continue;
  const mean = g.reduce((a, r) => a + r.s, 0) / g.length;
  const dup = (g.length - 1) * mean;
  const byShard = new Map(); for (const r of g) { const s = shardOf.get(r.test) ?? "?"; if (s === "?") acc.unassigned.add(r.test); byShard.set(s, (byShard.get(s) ?? 0) + 1); }
  const pot = [...byShard.values()].reduce((a, n) => a + (n - 1), 0) * mean;
  const isExact = exact.test(k.split(" ")[0]);
  const why = unsafeGroups[k] ?? (k.startsWith("shorten.SolveLoop") ? unsafeGroups["shorten.SolveLoop *"] : null);
  acc.dup += dup; acc.potential += pot; if (isExact) { acc.dupExact += dup; acc.potentialExact += pot; }
  if (why) acc.unsafe += pot; else if (isExact) acc.potentialSafe += pot;
  list.push({ k, n: g.length, mean, dup, pot, isExact, why, shards: [...byShard.entries()].map(([s, n]) => `${s}:${n}`).join(" "), tests: [...new Set(g.map((r) => r.test))] });
}
list.sort((a, b) => b.pot - a.pot);
const pct = (x) => (100 * x / denom).toFixed(1) + "%";
console.log(`denominator: ${top.length} top-level entry calls, ${denom.toFixed(1)} s (local arm64, native, no cover)`);
console.log(`unknowns: ${jsonerr} calls (${jsonerrS.toFixed(1)} s) with unmarshalable arguments, excluded; ${noTest} calls with no Test frame; tests without a CI native shard: ${[...acc.unassigned].join(" ") || "none"}`);
console.log(`duplicate arguments (whole-package binary): ${acc.dup.toFixed(2)} s (${pct(acc.dup)}), exact fingerprints ${acc.dupExact.toFixed(2)} s`);
console.log(`per-binary cache potential under CI native placement: ${acc.potential.toFixed(2)} s (${pct(acc.potential)}), exact ${acc.potentialExact.toFixed(2)} s; unsafe to share ${acc.unsafe.toFixed(2)} s; exact and not known unsafe ${acc.potentialSafe.toFixed(2)} s (${pct(acc.potentialSafe)})`);
console.log("largest per-binary potentials:");
for (const o of list.slice(0, 12)) console.log(`  ${o.pot.toFixed(2).padStart(6)} s  ${o.k} x${o.n} mean ${o.mean.toFixed(2)} [${o.shards}] ${o.isExact ? "exact" : "upper-bound"}${o.why ? " UNSAFE: " + o.why : ""}  ${o.tests.join(" ")}`);
// Existing keyed caches (separateSolid: study and settings; referenceFor:
// seed and resolution): user placement only, since a binary count is not a
// build count.
const caches = { "openingZoetrope (physical)": ["TestZoetropeAxle","TestZoetropeAxleDetail","TestZoetropeLook","TestZoetropeNumbers","TestZoetropeOpeningPrint","TestZoetropePrintsWithoutSupports","TestZoetropeSightKnowsTheOrder","TestZoetropeSightlines","TestZoetropeTilesShowTheHistory","TestZoetropeTilesSlideAndStay"].map((t) => "physical." + t),
  "separateCache (physical)": ["TestDetailOfSeparatePieces","TestSeparateBrokenTriangleAssembles","TestSeparateFeetAndPockets","TestSeparateFileClearsTheReservedCorner","TestSeparateHierarchicalBinaryInterlocks","TestSeparateLagrangeAssembles","TestSeparatePackages","TestSeparateRoutesKeepTheirGap"].map((t) => "physical." + t),
  "references (shorten)": ["TestDefaultSettingsMeetTheShapeTolerance","TestReferenceIsFarFinerThanTheMeasuredErrors","TestShapeErrorsConvergeUnderSpatialRefinement","TestShapeErrorsConvergeUnderTimeRefinement"].map((t) => "shorten." + t) };
for (const [c, users] of Object.entries(caches)) { const sh = new Set(users.map((u) => shardOf.get(u)).filter(Boolean)); console.log(`existing keyed cache ${c}: ${users.length} active user tests placed in ${sh.size} native binaries (${[...sh].sort().join(",")})`); }
