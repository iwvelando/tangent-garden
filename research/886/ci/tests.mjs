import fs from "node:fs";
const runs = fs.readdirSync("art");
const T = {}; // key -> {native:[], race:[], par:bool}
for (const r of runs) for (let k = 1; k <= 6; k++) for (const mode of ["native", "race"]) {
  const j = JSON.parse(fs.readFileSync(`art/${r}/race-test-timings-${k}/${mode}-timings.json`));
  for (const [p, v] of Object.entries(j.packages)) for (const [t, s] of Object.entries(v.tests)) {
    const key = p.replace("tangentgarden/", "") + " " + t;
    T[key] ??= { native: [], race: [], par: false, skipped: {} };
    T[key][mode].push(s);
    if ((v.parallel ?? []).includes?.(t)) T[key].par = true;
  }
}
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN;
const rows = Object.entries(T).map(([k, v]) => [k, mean(v.native), mean(v.race), v.par, v.native.length, v.race.length]);
fs.writeFileSync("test-means.json", JSON.stringify(rows));
const N = process.argv[2] ?? "native";
const idx = N === "native" ? 1 : 2;
rows.sort((a, b) => (b[idx] || 0) - (a[idx] || 0));
let cum = 0; const tot = rows.reduce((s, r) => s + (r[idx] || 0), 0);
console.log("total", tot.toFixed(0), "tests", rows.length);
for (const r of rows.slice(0, +(process.argv[3] ?? 40))) { cum += r[idx] || 0; console.log(r[0].padEnd(72), r[1].toFixed(1).padStart(7), r[2].toFixed(1).padStart(7), r[3] ? "PAR" : "   ", (100 * cum / tot).toFixed(0) + "%"); }
