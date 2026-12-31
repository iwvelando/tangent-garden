// The line-density reliefs' slices (#773, #774): slice packages with Bambu
// Studio's CLI and read the profile back out of the toolpaths. Usage:
//
//   DENSITY_REPORT=1 DENSITY_OUT=<dir> go test ./physical -run TestDensityReport
//   node scripts/density-slices.mjs <dir> <name>...
//
// A map's visits (#789) are read the same way, from VISITS_REPORT=1 VISITS_OUT=<dir>
// and TestVisitsReport, and Newton basins (#790) from BASINS_REPORT=1 BASINS_OUT=<dir> and
// TestBasinsReport.
//
// X1C 0.4 machine, 0.20 mm Standard process and Bambu PLA Basic, flattened,
// 15% sparse infill, supports off. For each package: weight, time, layers,
// bridges, overhangs and supports, and along x = 0 the height of the last
// layer whose extrusion covers each place, against the field's own section.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const dir = path.resolve(process.argv[2] ?? ".");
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

function read(gcode, section) {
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
      ny = arg("Y") ?? y;
    if (
      arg("E") > 0 &&
      (nx !== x || ny !== y) &&
      !/Prime|Custom|Skirt/i.test(feature)
    ) {
      layer.features[feature] =
        (layer.features[feature] ?? 0) + Math.hypot(nx - x, ny - y);
      for (const p of moves(m[1], x, y, nx, ny, arg)) {
        layer.path.push(p);
        if (layers.length === 1 && feature === "Outer wall")
          rim.push([p[2], p[3]]);
      }
    }
    x = nx;
    y = ny;
  }
  // The slicer moves a part on its plate: the disk's center is the middle
  // of its first outer wall.
  const [cx, cy] = [0, 1].map((k) => {
    const v = rim.map((p) => p[k]);
    return (Math.min(...v) + Math.max(...v)) / 2;
  });
  const { radius, heights, contacts } = section;
  const n = heights.length - 1;
  // Half an extrusion's width.
  const bead = 0.22;
  const built = heights.map(() => 0);
  for (const l of layers)
    for (const [ax, ay, bx, by] of l.path) {
      // Where this extrusion covers x = 0: the part of it within a bead.
      const x0 = ax - cx,
        dx = bx - ax;
      let lo = 0,
        hi = 1;
      if (Math.abs(dx) < 1e-9) {
        if (Math.abs(x0) > bead) continue;
      } else {
        const t = [(-bead - x0) / dx, (bead - x0) / dx].sort((a, b) => a - b);
        lo = Math.max(0, t[0]);
        hi = Math.min(1, t[1]);
        if (hi < lo) continue;
      }
      const ys = [lo, hi]
        .map((t) => ay - cy + t * (by - ay))
        .sort((a, b) => a - b);
      const i0 = Math.ceil((((ys[0] - bead) / radius + 1) * n) / 2),
        i1 = Math.floor((((ys[1] + bead) / radius + 1) * n) / 2);
      for (let i = Math.max(0, i0); i <= Math.min(n, i1); i++)
        built[i] = Math.max(built[i], l.z);
    }
  const at = (i) => (radius * (2 * i)) / n - radius;
  const inner = heights
    .map((h, i) => ({ y: at(i), h, b: built[i] }))
    .filter((p) => Math.abs(p.y) < radius - 1);
  const flat = inner.filter((p, i) => {
    const q = inner[i - 1] ?? p,
      r = inner[i + 1] ?? p;
    return Math.abs(r.h - q.h) / Math.max(1e-9, r.y - q.y) < 0.5;
  });
  const rms = (ps) =>
    +Math.sqrt(
      ps.reduce((s, p) => s + (p.b - p.h) ** 2, 0) / ps.length,
    ).toFixed(3);
  // The crest nearest each place the envelope crosses.
  const crests = (contacts ?? [])
    .filter((c) => Math.abs(c) < radius - 2)
    .map((c) => {
      const near = inner.filter((p) => Math.abs(p.y - c) < 3);
      const top = Math.max(...near.map((p) => p.b));
      const on = near.filter((p) => p.b === top);
      const want = near.reduce((a, p) => (p.h > a.h ? p : a));
      return {
        envelope: +c.toFixed(2),
        asked: { y: +want.y.toFixed(2), z: +want.h.toFixed(2) },
        built: {
          y: +((on[0].y + on.at(-1).y) / 2).toFixed(2),
          z: top,
          width: +(on.at(-1).y - on[0].y).toFixed(2),
        },
      };
    });
  const over = (re) =>
    layers.flatMap((l, i) =>
      Object.entries(l.features)
        .filter(([f]) => re.test(f))
        .map(([f, mm]) => `${i + 1} (${l.z} mm): ${f} ${Math.round(mm)} mm`),
    );
  return {
    weight: Number(header(/; total filament weight \[g\] : ([\d.]+)/)),
    total: header(/total estimated time: ([^;\n]+)/)?.trim(),
    layers: layers.length,
    lastZ: layers.at(-1).z,
    profile: { rms: rms(inner), gentle: rms(flat) },
    crests,
    bridges: over(/^(Bridge|Overhang)/),
    supports: over(/^Support/).length,
    built: inner
      .filter((_, i) => i % 6 === 0)
      .map((p) => [+p.y.toFixed(1), +p.h.toFixed(2), p.b]),
  };
}

for (const name of process.argv.slice(3)) {
  const { gcode, seconds } = slice(path.join(dir, `${name}.3mf`));
  const section = JSON.parse(
    fs.readFileSync(path.join(dir, `${name}.section.json`), "utf8"),
  );
  const r = { name, sliced: +seconds.toFixed(1), ...read(gcode, section) };
  const { built, ...short } = r;
  console.log(JSON.stringify(short));
  fs.writeFileSync(path.join(dir, `${name}.slices.json`), JSON.stringify(r));
}
