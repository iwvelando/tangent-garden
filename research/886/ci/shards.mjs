import fs from "node:fs";
const runs = fs.readdirSync("art");
const rows = [];
const pkgTot = {}; // pkg -> mode -> [sum seconds over runs]
for (const r of runs) for (let k = 1; k <= 6; k++) for (const mode of ["native", "race"]) {
  const f = `art/${r}/race-test-timings-${k}/${mode}-timings.json`;
  if (!fs.existsSync(f)) { rows.push([r, k, mode, "missing"]); continue; }
  const j = JSON.parse(fs.readFileSync(f));
  let slowPkg = null, slow = 0;
  for (const [p, v] of Object.entries(j.packages)) {
    if (v.seconds > slow) { slow = v.seconds; slowPkg = p; }
    pkgTot[p] ??= { native: 0, race: 0, nr: new Set(), pkgSecs: {native:[],race:[]} };
    pkgTot[p][mode] += Object.values(v.tests).reduce((a, b) => a + b, 0);
    pkgTot[p].nr.add(r);
  }
  rows.push([r, k, mode, j.listSeconds, j.predictedSeconds, j.runSeconds, j.complete, slowPkg?.replace("tangentgarden/",""), slow]);
}
const by = (m, i) => rows.filter(x => x[2] === m && x[3] !== "missing").map(x => x[i]);
const q = a => { a = [...a].sort((x, y) => x - y); return { min: a[0], med: a[Math.floor(a.length / 2)], p90: a[Math.floor(a.length * 0.9)], max: a.at(-1), n: a.length, sum: Math.round(a.reduce((s,x)=>s+x,0)) }; };
for (const m of ["native", "race"]) {
  console.log(m, "list", q(by(m, 3)), "\n   run", q(by(m, 5)), "\n   run/pred", q(rows.filter(x=>x[2]===m&&x[3]!=="missing").map(x => +(x[5] / x[4]).toFixed(2))));
  const sp = {}; for (const x of rows.filter(x=>x[2]===m)) sp[x[7]] = (sp[x[7]] ?? 0) + 1; console.log("   slowest pkg per shard", sp);
}
console.log("incomplete", rows.filter(x => x[6] === false).length);
console.log("per-run mean test-seconds by package (sum of top-level test seconds / runs):");
const n = runs.length;
for (const [p, v] of Object.entries(pkgTot).sort((a, b) => b[1].race - a[1].race)) console.log(p.replace("tangentgarden/","").padEnd(24), "race", (v.race / n).toFixed(0).padStart(6), "native", (v.native / n).toFixed(0).padStart(6), "ratio", (v.race / v.native).toFixed(1));
