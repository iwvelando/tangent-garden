// The climbing crown's slices (#767, research): slice the report's corpus
// with Bambu Studio's CLI and read the toolpaths. Usage:
//
//   CLIMB_REPORT=1 CLIMB_OUT=<dir> go test ./physical -run TestClimbReport
//   node scripts/climb-slices.mjs <dir> [<bambu-studio-app>]
//
// X1C 0.4 machine, 0.20 mm Standard process and Bambu PLA Basic, flattened
// (the CLI does not resolve `inherits` or `include`), 15% sparse infill,
// supports off, each package where its file places it. For each it reports
// the header's weight and time; the layers; which layers hold bridges or
// overhanging walls; the last layer's height and its toolpaths' extent;
// and how near each of the evolute's four cusps, where the package's own
// scale puts them, the last layer's extrusion comes.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const dir = path.resolve(process.argv[2] ?? ".");
const app = process.argv[3] ?? "/Applications/BambuStudio.app";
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

function flatten(type, name, edit = {}, file = type) {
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
  const at = path.join(dir, "profiles", `${file}.json`);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.writeFileSync(at, JSON.stringify(out, null, 2));
  return { file: at, profile: out };
}

const machine = flatten("machine", "Bambu Lab X1 Carbon 0.4 nozzle").file;
const proc = flatten("process", "0.20mm Standard @BBL X1C", {
  sparse_infill_density: "15%",
  enable_support: "0",
});
const filament = flatten("filament", "Bambu PLA Basic @BBL X1C");
function slice(file) {
  const work = path.join(dir, "slices", path.basename(file, ".3mf"));
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  const start = Date.now();
  execFileSync(
    cli,
    [
      "--orient",
      "0",
      "--arrange",
      "0",
      "--slice",
      "0",
      "--load-settings",
      `${machine};${proc.file}`,
      "--load-filaments",
      filament.file,
      "--outputdir",
      work,
      file,
    ],
    { cwd: work, stdio: "pipe", maxBuffer: 1 << 28 },
  );
  const gcode = fs
    .readdirSync(work)
    .filter((f) => f.endsWith(".gcode"))
    .map((f) => path.join(work, f))[0];
  if (!gcode) throw new Error(`no G-code for ${file}`);
  return { gcode, seconds: (Date.now() - start) / 1000 };
}

// The evolute's cusps in plate millimeters: (±5/2, 0) and (0, ±5/3) at the
// crown's scale, about the disk's center.
const cusps = (scale) => [
  [2.5 * scale, 0],
  [-2.5 * scale, 0],
  [0, (5 / 3) * scale],
  [0, (-5 / 3) * scale],
];

// A move as straight pieces: an arc (G2 clockwise, G3 counterclockwise,
// about its start plus I, J) within 0.2 mm steps.
function moves(g, x, y, nx, ny, arg) {
  if (g !== "2" && g !== "3") return [[x, y, nx, ny]];
  const cx = x + (arg("I") ?? 0),
    cy = y + (arg("J") ?? 0);
  const r = Math.hypot(x - cx, y - cy);
  const from = Math.atan2(y - cy, x - cx);
  let turn = Math.atan2(ny - cy, nx - cx) - from;
  if (g === "2" && turn >= 0) turn -= 2 * Math.PI;
  if (g === "3" && turn <= 0) turn += 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(turn) * r * 5));
  const at = (k) => [
    cx + r * Math.cos(from + (turn * k) / n),
    cy + r * Math.sin(from + (turn * k) / n),
  ];
  return Array.from({ length: n }, (_, k) => [...at(k), ...at(k + 1)]);
}

function read(gcode, scale) {
  const text = fs.readFileSync(gcode, "utf8");
  const header = (re) => text.match(re)?.[1];
  const layers = [];
  const rim = [];
  let layer,
    feature = "",
    x = 0,
    y = 0;
  for (const line of text.split("\n")) {
    if (line.startsWith("; Z_HEIGHT:")) {
      layer = { z: Number(line.slice(11)), features: {}, path: [] };
      layers.push(layer);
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
      layer.features[feature] =
        (layer.features[feature] ?? 0) + Math.hypot(nx - x, ny - y);
      for (const [ax, ay, bx, by] of moves(m[1], x, y, nx, ny, arg)) {
        layer.path.push([ax, ay, bx, by]);
        if (layers.length === 1 && feature === "Outer wall") rim.push([bx, by]);
      }
    }
    x = nx;
    y = ny;
  }
  const near = ([px, py], path) =>
    Math.min(
      ...path.map(([ax, ay, bx, by]) => {
        const d = (bx - ax) ** 2 + (by - ay) ** 2;
        const t = d
          ? Math.max(
              0,
              Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / d),
            )
          : 0;
        return Math.hypot(px - ax - t * (bx - ax), py - ay - t * (by - ay));
      }),
    );
  const over = (re) =>
    layers.flatMap((l, i) =>
      Object.entries(l.features)
        .filter(([f]) => re.test(f))
        .map(([f, mm]) => `${i + 1} (${l.z} mm): ${f} ${Math.round(mm)} mm`),
    );
  // The slicer moves a part on its plate: the disk's center is the middle
  // of its first outer wall.
  const center = [0, 1].map((k) => {
    const v = rim.map((p) => p[k]);
    return (Math.min(...v) + Math.max(...v)) / 2;
  });
  const last = {
    ...layers.at(-1),
    path: layers.at(-1).path.map((p) => p.map((v, k) => v - center[k % 2])),
  };
  const flat = last.path.flatMap(([a, b, c, d]) => [
    [a, b],
    [c, d],
  ]);
  const span = (k) =>
    [0, 1].map(
      (s) => +Math[s ? "max" : "min"](...flat.map((p) => p[k])).toFixed(2),
    );
  return {
    weight: Number(header(/; total filament weight \[g\] : ([\d.]+)/)),
    total: header(/total estimated time: ([^;\n]+)/)?.trim(),
    layers: layers.length,
    lastZ: last.z,
    lastSpan: { x: span(0), y: span(1) },
    cusps: cusps(scale).map((c) => +near(c, last.path).toFixed(2)),
    bridges: over(/^(Bridge|Overhang)/),
    supports: over(/^Support/).length,
  };
}

// The crown's scale, from the report's own disk: (98 − 1 − 1 − 0.4)/3 mm a
// unit at 200 mm.
const scale = Number(process.env.CLIMB_SCALE ?? (98 - 1 - 1 - 0.4) / 3);
const rows = [];
for (const f of fs
  .readdirSync(dir)
  .filter((f) => f.endsWith(".3mf"))
  .sort()) {
  const { gcode, seconds } = slice(path.join(dir, f));
  const r = { file: f, sliced: +seconds.toFixed(1), ...read(gcode, scale) };
  rows.push(r);
  console.log(JSON.stringify(r, null, 1));
}
fs.writeFileSync(path.join(dir, "slices.json"), JSON.stringify(rows, null, 2));
