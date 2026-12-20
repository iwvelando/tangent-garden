// Corrected C3 model for #886 F001. Replays scripts/go-race.mjs's packer.
// - Race set: the static classifier's output (classify/out.txt), exactly.
// - A package's top-level parallel tests (the only set Go lets overlap across
//   tests) are packed as ONE unit; self-contained concurrent tests (serial
//   parent with parallel subtests, or own goroutines) are packed singly.
// - Weights: "committed" (scripts/go-race-durations.json) or "recent" (means
//   over the 11 retained CI runs, test-means.json).
// - New race tests (the zoetrope four) at an assumed factor × native, or
//   "unknown" (no race record: the packer's package-mean rule).
// node model2.mjs <repo> <committed|recent> <factor|unknown>
import { readFileSync } from "node:fs";
const [repo, weights, zfArg] = process.argv.slice(2);
const { packShards, shardSeconds, estimator, nativeEstimator, ciCores } = await import(`${repo}/scripts/go-race.mjs`);
const P = "tangentgarden/";
let d;
if (weights === "committed") d = JSON.parse(readFileSync(`${repo}/scripts/go-race-durations.json`, "utf8"));
else {
  const rows = JSON.parse(readFileSync(new URL("../ci/test-means.json", import.meta.url)));
  d = { serial: {}, parallel: {}, native: {} };
  for (const [k, n, r, par] of rows) {
    const [pkg, name] = [P + k.split(" ")[0], k.split(" ")[1]];
    (d[par ? "parallel" : "serial"][pkg] ??= {})[name] = +r.toFixed(2);
    (d.native[pkg] ??= {})[name] = +n.toFixed(2);
  }
}
const concurrent = new Set();
let pkg = null;
for (const line of readFileSync(new URL("../classify/out.txt", import.meta.url), "utf8").split("\n")) {
  const m = /^(\S+): unsafe=(\w+)/.exec(line);
  if (m) { pkg = P + m[1]; continue; }
  const t = /^\s+(Test\w+)/.exec(line);
  if (t) concurrent.add(pkg + " " + t[1]);
}
const unsafePkgs = new Set([P + "cmd/wasm/lift"]);
const isTopParallel = (p, n) => Object.hasOwn(d.parallel[p] ?? {}, n);
const all = [...new Map(["serial", "parallel", "native"].flatMap((g) => Object.entries(d[g]).flatMap(([p, t]) => Object.keys(t).map((n) => [p + " " + n, { pkg: p, name: n }])))).values()];
const zoetrope = ["TestZoetropeOtherDrums", "TestZoetropeEyeHeights", "TestZoetropeFailingChecks", "TestZoetropeNotes"].map((n) => P + "physical " + n);
// Race: keep classifier set and unsafe packages; zero the rest.
for (const g of ["serial", "parallel"]) for (const [p, tests] of Object.entries(d[g])) for (const n of Object.keys(tests)) if (!concurrent.has(p + " " + n) && !unsafePkgs.has(p)) tests[n] = 0;
for (const k of zoetrope) {
  const [p, n] = k.split(" ");
  if (zfArg === "unknown") delete d.serial[p][n]; else d.serial[p][n] = d.native[p][n] * Number(zfArg);
}
// Group each package's top-level parallel tests into one serial pseudo-target.
const chain = (xs) => Math.max(0, ...xs) && Math.max(Math.max(...xs), xs.reduce((a, b) => a + b, 0) / ciCores);
const groups = [];
const targets = [];
const byPkg = new Map();
for (const t of all) if (isTopParallel(t.pkg, t.name)) { if (!byPkg.has(t.pkg)) byPkg.set(t.pkg, []); byPkg.get(t.pkg).push(t); } else targets.push(t);
const d2 = JSON.parse(JSON.stringify(d));
for (const [p, ts] of byPkg) {
  const race = chain(ts.map((t) => d.parallel[p][t.name])), nat = chain(ts.map((t) => d.native[p]?.[t.name] ?? 0));
  for (const t of ts) { delete d2.parallel[p][t.name]; delete d2.native[p]?.[t.name]; }
  const name = "GROUP(" + ts.length + " top-level parallel)";
  (d2.serial[p] ??= {})[name] = race; (d2.native[p] ??= {})[name] = nat;
  targets.push({ pkg: p, name });
  groups.push(`${p.replace(P, "")}: ${ts.length} tests, race ${race.toFixed(0)} s, native ${nat.toFixed(0)} s as one unit`);
}
const race = estimator(targets, d2), nat = nativeEstimator(targets, d2);
const sum = (f) => targets.reduce((s, t) => s + f.time(t), 0);
console.log(`weights ${weights}, new-race factor ${zfArg}; groups: ${groups.join("; ")}`);
console.log(`aggregate: race ${sum(race).toFixed(0)} s, native ${sum(nat).toFixed(0)} s`);
const late = [1.0, 1.34]; // 1.34 = the largest run/predicted ratio seen in the 66 retained race steps
for (const n of [6, 5, 4, 3]) {
  const shards = packShards(targets, d2, n);
  const r = shards.map((s) => shardSeconds(s, race, ciCores)), v = shards.map((s) => shardSeconds(s, nat, ciCores));
  const worstR = Math.max(...r), worstV = Math.max(...v);
  const runner = shards.reduce((a, _, i) => a + 10 + 30 + v[i] + 32 + r[i], 0) / 60;
  const slowR = (20 + 60 + 1.5 * worstR) / 60, slowV = (60 + 1.5 * worstV) / 60;
  console.log(`  ${n} shards: worst race ${worstR.toFixed(0)} s (slow ${slowR.toFixed(1)}/19, ×1.34 late on means ${((20 + 60 + 1.34 * worstR) / 60).toFixed(1)}), worst native ${worstV.toFixed(0)} s (slow ${slowV.toFixed(1)}/9), runner ${runner.toFixed(0)} min, ${slowR <= 19 && slowV <= 9 ? "fits current steps" : "EXCEEDS current steps"}`);
}
