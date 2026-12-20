// Replays scripts/go-race.mjs's packer for candidate race-eligibility rules.
// node model.mjs <repo> [zoetropeRaceFactor] [json-out]
import { readFileSync, writeFileSync } from "node:fs";
const repo = process.argv[2];
const { packShards, shardSeconds, estimator, nativeEstimator, ciCores } = await import(`${repo}/scripts/go-race.mjs`);
const durations = JSON.parse(readFileSync(`${repo}/scripts/go-race-durations.json`, "utf8"));
const zf = Number(process.argv[3] ?? 5);
const all = ["serial", "parallel", "native"].flatMap((g) => Object.entries(durations[g]).flatMap(([pkg, t]) => Object.keys(t).map((name) => ({ pkg, name }))));
const uniq = [...new Map(all.map((t) => [t.pkg + " " + t.name, t])).values()];
const P = "tangentgarden/";
// Tests with concurrency: top-level parallel, or parallel subtests (found by reading the sources at d4002769).
// Corrected by the static classifier (classify/main.go): engine's parallel subtests come from checkCopies.
const parallelSubtests = new Set([P + "engine TestScaledPresetsDrawTheOriginalsImage", P + "engine TestTranslatedPresetsDrawTheOriginalsImage", P + "engine3 TestSimilarPresets", P + "engine3 TestStencilWeightCacheConcurrent",
  P + "physical TestZoetropeOtherDrums", P + "physical TestZoetropeEyeHeights", P + "physical TestZoetropeFailingChecks", P + "physical TestZoetropeNotes"]);
const zoetropeSkipped = [...parallelSubtests].filter((k) => k.includes("physical "));
const isPar = (t) => Object.hasOwn(durations.parallel[t.pkg] ?? {}, t.name);
const key = (t) => t.pkg + " " + t.name;
const clone = () => JSON.parse(JSON.stringify(durations));
function dropRace(d, keep) {
  for (const g of ["serial", "parallel"]) for (const [pkg, tests] of Object.entries(d[g])) for (const name of Object.keys(tests)) if (!keep({ pkg, name })) tests[name] = 0;
  return d;
}
function addZoetropeRace(d) {
  for (const k of zoetropeSkipped) { const [pkg, name] = k.split(" "); d.serial[pkg][name] = (d.native[pkg]?.[name] ?? 0) * zf; }
  return d;
}
const concurrent = (t) => isPar(t) || parallelSubtests.has(key(t));
const unsafePkg = (t) => t.pkg === P + "cmd/wasm/lift";
const noConcurrencyPkgs = new Set([...new Set(uniq.map((t) => t.pkg))].filter((p) => ![P + "engine", P + "engine3", P + "physical", P + "cmd/wasm/lift"].includes(p)));
const candidates = {
  "C0 current": clone(),
  "C1 current + zoetrope parallel builds under race": addZoetropeRace(clone()),
  "C2 package rule: no race for packages without concurrency or unsafe": addZoetropeRace(dropRace(clone(), (t) => !noConcurrencyPkgs.has(t.pkg))),
  "C3 test rule: race only for concurrent tests and lift": addZoetropeRace(dropRace(clone(), (t) => concurrent(t) || unsafePkg(t))),
  "C3b test rule, lift by native checkptr": addZoetropeRace(dropRace(clone(), (t) => concurrent(t))),
};
// Native without coverage: measured local cover/no-cover ratios (#886).
const coverRatio = { [P + "engine3"]: 1.21, [P + "physical"]: 1.18, [P + "engine"]: 1.10, [P + "engine/shorten"]: 1.09 };
const noCover = (d) => { for (const [pkg, tests] of Object.entries(d.native)) if (coverRatio[pkg]) for (const n of Object.keys(tests)) tests[n] /= coverRatio[pkg]; return d; };
candidates["C0 + native without coverage"] = noCover(clone());
candidates["C3 + native without coverage"] = noCover(addZoetropeRace(dropRace(clone(), (t) => concurrent(t) || unsafePkg(t))));
const setup = 10, listN = 30, listR = 32, slow = 1.5;
const out = {};
for (const [name, d] of Object.entries(candidates)) {
  const race = estimator(uniq, d), nat = nativeEstimator(uniq, d);
  const raceTotal = uniq.reduce((s, t) => s + race.time(t), 0), natTotal = uniq.reduce((s, t) => s + nat.time(t), 0);
  out[name] = { raceTotal: Math.round(raceTotal), nativeTotal: Math.round(natTotal), shards: {} };
  for (const n of [6, 5, 4, 3, 2]) {
    const shards = packShards(uniq, d, n);
    const r = shards.map((s) => shardSeconds(s, race, ciCores)), v = shards.map((s) => shardSeconds(s, nat, ciCores));
    const job = shards.map((_, i) => setup + listN + v[i] + listR + r[i]);
    out[name].shards[n] = {
      slowestRace: Math.round(Math.max(...r)), slowestNative: Math.round(Math.max(...v)),
      raceStepSlow: +((20 + 60 + slow * Math.max(...r)) / 60).toFixed(1), nativeStepSlow: +((60 + slow * Math.max(...v)) / 60).toFixed(1),
      jobMean: +(Math.max(...job) / 60).toFixed(1), runnerMin: +(job.reduce((a, b) => a + b, 0) / 60).toFixed(0),
      fits: 20 + 60 + slow * Math.max(...r) <= 19 * 60 && 60 + slow * Math.max(...v) <= 9 * 60,
    };
  }
}
console.log("zoetrope race factor", zf, "noConcurrency packages", [...noConcurrencyPkgs].length);
for (const [n, o] of Object.entries(out)) {
  console.log(`\n${n}: race ${o.raceTotal} s, native ${o.nativeTotal} s (recorded means)`);
  for (const [k, s] of Object.entries(o.shards)) console.log(`  ${k} shards: slowest race ${s.slowestRace} s, native ${s.slowestNative} s; slow-runner steps race ${s.raceStepSlow}/19 native ${s.nativeStepSlow}/9 min ${s.fits ? "fit" : "EXCEED"}; slowest job ${s.jobMean} min; runner ${s.runnerMin} min`);
}
if (process.argv[4]) writeFileSync(process.argv[4], JSON.stringify(out, null, 1));
