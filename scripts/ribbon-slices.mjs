// A ribbon's slices (#799, #800): slice packages with Bambu Studio's CLI, supports
// on, and read back what the supports cost and where they touch. Usage:
//
//   RIBBON_REPORT=1 RIBBON_OUT=<dir> go test ./physical -run TestRibbonReport
//   node scripts/ribbon-slices.mjs <dir> [--plate | --off] <name>...
//
// X1C 0.4 machine, 0.20 mm Standard process and Bambu PLA Basic, flattened,
// 15% sparse infill, tree(auto) supports at the profile's 30 degrees. With
// --plate, supports only from the plate; with --off, none. Writes
// <name>.<mode>.toolpaths.json: per layer, the extruded segments by kind.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const [dirArg, ...rest] = process.argv.slice(2);
const dir = path.resolve(dirArg);
const mode = rest.includes("--plate")
  ? "plate"
  : rest.includes("--off")
    ? "off"
    : "tree";
const names = rest.filter((a) => !a.startsWith("--"));
const app = "/Applications/BambuStudio.app";
const cli = path.join(app, "Contents/MacOS/BambuStudio");
const profiles = path.join(app, "Contents/Resources/profiles/BBL");

function byName(type) {
  const out = new Map();
  for (const f of fs.readdirSync(path.join(profiles, type))) {
    if (!f.endsWith(".json")) continue;
    try {
      const j = JSON.parse(
        fs.readFileSync(path.join(profiles, type, f), "utf8"),
      );
      if (j.name) out.set(j.name, j);
    } catch {}
  }
  return out;
}

function flatten(type, name, edit = {}) {
  const all = byName(type);
  const chain = [];
  for (let n = name; n;) {
    const j = all.get(n);
    if (!j) throw new Error(`no ${type} profile ${n}`);
    chain.unshift(j);
    n = j.inherits;
  }
  const out = {};
  for (const j of chain) {
    for (const inc of j.include ?? []) Object.assign(out, all.get(inc));
    Object.assign(out, j);
  }
  delete out.inherits;
  delete out.include;
  Object.assign(out, { name, from: "system", instantiation: "true" }, edit);
  const at = path.join(dir, `profiles-${mode}`, `${type}.json`);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.writeFileSync(at, JSON.stringify(out, null, 2));
  return at;
}

const machine = flatten("machine", "Bambu Lab X1 Carbon 0.4 nozzle");
const proc = flatten("process", "0.20mm Standard @BBL X1C", {
  sparse_infill_density: "15%",
  enable_support: mode === "off" ? "0" : "1",
  support_type: "tree(auto)",
  support_on_build_plate_only: mode === "plate" ? "1" : "0",
});
const filament = flatten("filament", "Bambu PLA Basic @BBL X1C");

// A move as straight pieces: the slicer fits arcs (G2 clockwise, G3
// counterclockwise, about the start plus I, J).
function pieces(g, x, y, nx, ny, arg) {
  if (g !== "2" && g !== "3") return [[x, y, nx, ny]];
  const cx = x + (arg("I") ?? 0),
    cy = y + (arg("J") ?? 0);
  const r = Math.hypot(x - cx, y - cy);
  const from = Math.atan2(y - cy, x - cx);
  let turn = Math.atan2(ny - cy, nx - cx) - from;
  if (g === "2" && turn >= 0) turn -= 2 * Math.PI;
  if (g === "3" && turn <= 0) turn += 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(turn) * r * 2));
  const at = (k) => [
    cx + r * Math.cos(from + (turn * k) / n),
    cy + r * Math.sin(from + (turn * k) / n),
  ];
  return Array.from({ length: n }, (_, k) => [...at(k), ...at(k + 1)]);
}

for (const name of names) {
  const work = path.join(dir, "slices", `${name}-${mode}`);
  fs.mkdirSync(work, { recursive: true });
  for (const f of fs.readdirSync(work))
    if (f.endsWith(".gcode")) fs.rmSync(path.join(work, f));
  const start = Date.now();
  try {
    execFileSync(
      cli,
      [
        ...["--orient", "0", "--arrange", "0", "--slice", "0"],
        ...["--load-settings", `${machine};${proc}`],
        ...["--load-filaments", filament, "--outputdir", work],
        path.join(dir, `${name}.3mf`),
      ],
      { cwd: work, stdio: "pipe", maxBuffer: 1 << 28 },
    );
  } catch (e) {
    console.log(
      `${name} (${mode}): the slicer refused it: ${e.status} ${String(e.stdout).slice(-300)}`,
    );
    continue;
  }
  const file = fs.readdirSync(work).find((f) => f.endsWith(".gcode"));
  const text = fs.readFileSync(path.join(work, file), "utf8");
  const header = (re) => text.match(re)?.[1]?.trim();
  const layers = [];
  const length = {};
  const plastic = {};
  let layer,
    feature = "",
    x = 0,
    y = 0;
  for (const line of text.split("\n")) {
    if (line.startsWith("; Z_HEIGHT:")) {
      layers.push((layer = { z: Number(line.slice(11)), paths: {} }));
      continue;
    }
    if (line.startsWith("; FEATURE:")) {
      feature = line.slice(10).trim();
      continue;
    }
    const m = line.match(/^G([0123])\s(.*)$/);
    if (!m || !layer) continue;
    const arg = (k) => {
      const a = m[2].match(new RegExp(`${k}(-?[\\d.]+)`));
      return a ? Number(a[1]) : undefined;
    };
    const nx = arg("X") ?? x,
      ny = arg("Y") ?? y,
      e = arg("E");
    if (
      e > 0 &&
      (nx !== x || ny !== y) &&
      !/Prime|Custom|Skirt/i.test(feature)
    ) {
      plastic[feature] = (plastic[feature] ?? 0) + e;
      for (const p of pieces(m[1], x, y, nx, ny, arg)) {
        length[feature] =
          (length[feature] ?? 0) + Math.hypot(p[2] - p[0], p[3] - p[1]);
        (layer.paths[feature] ??= []).push(p.map((v) => +v.toFixed(3)));
      }
    }
    x = nx;
    y = ny;
  }
  const grams = (re) =>
    Object.entries(plastic)
      .filter(([f]) => re.test(f))
      .reduce((s, [, e]) => s + e, 0) *
    ((Math.PI * 1.75 ** 2) / 4) *
    1.26e-3;
  console.log(
    JSON.stringify({
      name,
      mode,
      sliced: +((Date.now() - start) / 1000).toFixed(1),
      grams: Number(header(/; total filament weight \[g\] : ([\d.]+)/)),
      support: +grams(/^Support/).toFixed(1),
      time: header(/total estimated time: ([^;\n]+)/),
      layers: layers.length,
      mm: Object.fromEntries(
        Object.entries(length)
          .filter(([f]) => /Support|Overhang|Bridge/.test(f))
          .map(([f, v]) => [f, Math.round(v)]),
      ),
      supportLayers: layers.filter((l) =>
        Object.keys(l.paths).some((f) => /^Support/.test(f)),
      ).length,
    }),
  );
  fs.writeFileSync(
    path.join(dir, `${name}.${mode}.toolpaths.json`),
    JSON.stringify(layers),
  );
}
