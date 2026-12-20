// Stale, unknown and invalidated cases for #886 F001 round 2.
// Packs on what the durations file would know, then charges the shards the
// costs actually incurred (assumed where unmeasured), with the grouped rule.
// node model3.mjs <repo>
import { readFileSync } from "node:fs";
const repo = process.argv[2];
const { packShards, shardSeconds, estimator, nativeEstimator, ciCores } = await import(`${repo}/scripts/go-race.mjs`);
const P = "tangentgarden/";
const committed = JSON.parse(readFileSync(`${repo}/scripts/go-race-durations.json`, "utf8"));
const concurrent = new Set(); let pkg;
for (const line of readFileSync(new URL("../classify/out.txt", import.meta.url), "utf8").split("\n")) { const m = /^(\S+): unsafe/.exec(line); if (m) { pkg = P + m[1]; continue; } const t = /^\s+(Test\w+)/.exec(line); if (t) concurrent.add(pkg + " " + t[1]); }
const zoe = ["TestZoetropeOtherDrums", "TestZoetropeEyeHeights", "TestZoetropeFailingChecks", "TestZoetropeNotes"];
const climb13 = Object.entries(committed.serial[P + "physical"]).filter(([n, s]) => n.startsWith("TestClimb") && s === 0 && (committed.native[P + "physical"][n] ?? 0) > 0).map(([n]) => n);
const all = [...new Map(["serial", "parallel", "native"].flatMap((g) => Object.entries(committed[g]).flatMap(([p, t]) => Object.keys(t).map((n) => [p + " " + n, { pkg: p, name: n }])))).values()];
const clone = (x) => JSON.parse(JSON.stringify(x));
const chain = (xs) => (xs.length ? Math.max(Math.max(...xs), xs.reduce((a, b) => a + b, 0) / ciCores) : 0);
// Steady rule: race kept for classifier set and lift, zoetrope at f×native.
function rule(d, { keepRace = (t) => concurrent.has(t.pkg + " " + t.name) || t.pkg === P + "cmd/wasm/lift", zf = 3.5 } = {}) {
  for (const g of ["serial", "parallel"]) for (const [p, ts] of Object.entries(d[g])) for (const n of Object.keys(ts)) if (!keepRace({ pkg: p, name: n })) ts[n] = 0;
  for (const n of zoe) d.serial[P + "physical"][n] = committed.native[P + "physical"][n] * zf;
  return d;
}
function group(d) {
  const out = clone(d); const targets = [];
  const par = new Map();
  for (const t of all) if (Object.hasOwn(d.parallel[t.pkg] ?? {}, t.name)) { (par.get(t.pkg) ?? par.set(t.pkg, []).get(t.pkg)).push(t); } else targets.push(t);
  for (const [p, ts] of par) { const r = chain(ts.map((t) => d.parallel[p][t.name])), v = chain(ts.map((t) => d.native[p]?.[t.name] ?? 0)); for (const t of ts) { delete out.parallel[p][t.name]; delete out.native[p]?.[t.name]; } out.serial[p]["GROUP"] = r; out.native[p]["GROUP"] = v; targets.push({ pkg: p, name: "GROUP" }); }
  return { d: out, targets };
}
function evaluate(label, known, actual, n = 6) {
  const K = group(known), A = group(actual);
  const shards = packShards(K.targets, K.d, n);
  const rA = estimator(A.targets, A.d), vA = nativeEstimator(A.targets, A.d);
  const r = shards.map((s) => shardSeconds(s, rA, ciCores)), v = shards.map((s) => shardSeconds(s, vA, ciCores));
  const wr = Math.max(...r), wv = Math.max(...v);
  const runner = shards.reduce((a, _, i) => a + 10 + 30 + v[i] + 32 + r[i], 0) / 60;
  console.log(`${label}: worst race ${wr.toFixed(0)} s = ${((80 + 1.5 * wr) / 60).toFixed(1)}/19 slow min; worst native ${wv.toFixed(0)} s = ${((60 + 1.5 * wv) / 60).toFixed(1)}/9 (threshold 320 s); runner ${runner.toFixed(0)} min${(80 + 1.5 * wr) / 60 > 19 || wv > 320 ? "  <-- EXCEEDS" : ""}`);
}
const steady = rule(clone(committed));
evaluate("S1 steady state (known = actual)", steady, steady);
// S2: zoetrope four unrecorded under race (packed at package mean), actual 3.5x.
const s2k = clone(steady); for (const n of zoe) delete s2k.serial[P + "physical"][n];
evaluate("S2 zoetrope race unrecorded, actual 3.5x native", s2k, steady);
// S3: 13 TestClimb tests arrive new (no records), default race (not yet exempt), actual race 5x native.
const s3a = clone(steady); for (const n of climb13) s3a.serial[P + "physical"][n] = committed.native[P + "physical"][n] * 5;
const s3k = clone(s3a); for (const n of climb13) { delete s3k.serial[P + "physical"][n]; delete s3k.native[P + "physical"][n]; }
evaluate(`S3 ${climb13.length} new TestClimb, default race 5x, unrecorded`, s3k, s3a);
// S3b: same, exemption recorded in the PR that adds them (race 0), native still unrecorded.
const s3bk = clone(steady); for (const n of climb13) delete s3bk.native[P + "physical"][n];
evaluate(`S3b same, exemption recorded in their PR, native unrecorded`, s3bk, steady);
// C0 reference for S3b's native issue (today's policy, same 13 new).
const c0 = clone(committed); const c0k = clone(c0); for (const n of climb13) delete c0k.native[P + "physical"][n];
evaluate(`C0 today with the same 13 native unrecorded (the #768 case)`, c0k, c0);
// S4: physical invalidated -> whole package under race; skipped tests at r x native.
for (const r of [3.16, 5]) {
  const a = clone(steady); const k = clone(steady);
  for (const [n, s] of Object.entries(committed.serial[P + "physical"])) { const real = s > 0 ? s : committed.native[P + "physical"][n] * r; a.serial[P + "physical"][n] = real; k.serial[P + "physical"][n] = s > 0 ? s : 0; }
  evaluate(`S4 physical falls back to full race (skipped tests at ${r}x native, packed as recorded)`, k, a);
  evaluate(`S4' same, after maintenance records it`, a, a);
}
// S5: engine3 falls back to full race (today's engine3 race).
const s5 = clone(steady); for (const g of ["serial", "parallel"]) Object.assign(s5[g][P + "engine3"], committed[g][P + "engine3"]);
evaluate("S5 engine3 falls back to full race (recorded)", s5, s5);
