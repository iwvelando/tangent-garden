// The climbing crown's slices (#768): slice the report's corpus
// with Bambu Studio's CLI and read the toolpaths. Usage:
//
//   CLIMB_REPORT=1 CLIMB_OUT=<dir> go test ./physical -run TestClimbReport
//   node scripts/climb-slices.mjs <dir> [<bambu-studio-app>]
//
// X1C 0.4 machine, 0.20 mm Standard process and Bambu PLA Basic, flattened
// (the CLI does not resolve `inherits` or `include`), 15% sparse infill,
// supports off, each package where its file places it. For each it reports
// the header's weight and time; the layers; which layers hold bridges or
// overhanging walls; the layers whose outer wall is a twentieth longer or
// shorter than the one below; the last layer's height and its toolpaths' extent;
// how far the last layer's outer wall runs from the evolute, and how near
// each of the evolute's four cusps, where the package's own
// scale puts them, the last layer's extrusion comes.
//
// TestBandReport writes the same crown with its landings' filaments assigned
// (#770). Each package's parts then get a PLA Basic of their own color, and
// the report adds every change of filament and the layer it is made in, the
// layers holding two, apart from the filament loaded before the first layer,
// with what the header says was flushed and spent on the prime tower.
//
// It writes the bands under each riser profile too (#948), as
// crown-bands-<profile>. Beside crown-bands in the same directory, each layer
// about a change then has the filament its first outer wall prints in, and how
// far, at most in nine tenths of it, that wall runs from the square crown's.
//
// TestCausticReport writes a mirror's and a lens's rays rising to their
// caustic (#772), each with <package>.crest.json beside it: the crest's own
// points, worked out from the optics, and the places to come near, its cusps
// and open ends. They stand in for the evolute's.
//
// TestOrderReport writes engravings whose members rise in order (#775), with
// the member at the top as the crest.
//
// TestBirthsReport writes packings whose circles rise by generation (#777),
// with the circles at the top as the crest, and one with its filaments assigned.
//
// TestGradeReport writes graded laces (#779), GRADE_REPORT=1 and GRADE_OUT=<dir>,
// with no crest: only their weight, time, layers, bridges and overhangs count.
//
// So does TestHistoryReport (#783), HISTORY_REPORT=1 and HISTORY_OUT=<dir>: a
// loop's outlines in every form, with their filaments assigned.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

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
  // Such as {"initial_layer_print_height": "0.28"}, for a file made for it.
  ...JSON.parse(process.env.CLIMB_PROCESS ?? "{}"),
});
const filament = flatten("filament", "Bambu PLA Basic @BBL X1C");

// One zip entry's text, by the archive's directory.
function unzipText(data, name) {
  let at = data.readUInt32LE(data.lastIndexOf("PK\x05\x06") + 16);
  while (data.readUInt32LE(at) === 0x02014b50) {
    const [size, n, extra, comment, local] = [
      data.readUInt32LE(at + 20),
      data.readUInt16LE(at + 28),
      data.readUInt16LE(at + 30),
      data.readUInt16LE(at + 32),
      data.readUInt32LE(at + 42),
    ];
    if (data.toString("utf8", at + 46, at + 46 + n) === name) {
      const from =
        local +
        30 +
        data.readUInt16LE(local + 26) +
        data.readUInt16LE(local + 28);
      const raw = data.subarray(from, from + size);
      return (
        data.readUInt16LE(at + 10) === 8 ? zlib.inflateRawSync(raw) : raw
      ).toString("utf8");
    }
    at += 46 + n + extra + comment;
  }
  return "";
}

// A profile for each filament a package's parts name. Identical ones fail
// the CLI's grouping, so each has a color of its own.
const spools = ["#FFFFFF", "#161616", "#898989", "#00AE42", "#0A2989"];
function filaments(file) {
  const config = unzipText(
    fs.readFileSync(file),
    "Metadata/model_settings.config",
  );
  const used = [...config.matchAll(/key="extruder" value="(\d+)"/g)].map((m) =>
    Number(m[1]),
  );
  if (!used.length) return filament.file;
  return Array.from({ length: Math.max(...used) }, (_, i) => {
    const at = path.join(dir, "profiles", `filament-${i + 1}.json`);
    fs.writeFileSync(
      at,
      JSON.stringify({
        ...filament.profile,
        filament_colour: [spools[i % spools.length]],
      }),
    );
    return at;
  }).join(";");
}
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
      filaments(file),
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
const evoluteCusps = (scale) => [
  [2.5 * scale, 0],
  [-2.5 * scale, 0],
  [0, (5 / 3) * scale],
  [0, (-5 / 3) * scale],
];

// The evolute (−5/2 cos³t, 5/3 sin³t), in plate millimeters.
function evolute(scale) {
  const n = 20000;
  return Array.from({ length: n }, (_, k) => {
    const t = (2 * Math.PI * k) / n;
    return [
      -2.5 * Math.cos(t) ** 3 * scale,
      (5 / 3) * Math.sin(t) ** 3 * scale,
    ];
  });
}
// How far, least and most, the crest's printed outer wall runs from its
// line, away from its cusps and ends: one distance all along is a smooth
// wall, whatever joins it.
function crestWall({ crest: e, marks }, path) {
  const cell = ([x, y]) => `${Math.floor(x / 3)},${Math.floor(y / 3)}`;
  const at = new Map();
  for (const p of e) at.set(cell(p), [...(at.get(cell(p)) ?? []), p]);
  const out = [];
  for (const [, , x, y] of path) {
    if (marks.some((c) => Math.hypot(x - c[0], y - c[1]) < 4)) continue;
    let d = Infinity;
    for (const i of [-3, 0, 3])
      for (const j of [-3, 0, 3])
        for (const p of at.get(cell([x + i, y + j])) ?? [])
          d = Math.min(d, Math.hypot(x - p[0], y - p[1]));
    out.push(d);
  }
  // A terraced crest is wider than the evolute's own line.
  if (!out.every(Number.isFinite)) return undefined;
  return [Math.min(...out), Math.max(...out)].map((v) => +v.toFixed(3));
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

function read(gcode, line) {
  const text = fs.readFileSync(gcode, "utf8");
  const header = (re) => text.match(re)?.[1];
  const layers = [];
  const rim = [];
  let layer,
    feature = "",
    x = 0,
    y = 0;
  // Filaments, counted from 1: the one loaded before the first layer, each
  // change after it, and the millimeters extruded to flush at those changes.
  let loaded,
    now,
    flushing = false,
    flushed = 0,
    tower = 0;
  const swaps = [];
  for (const line of text.split("\n")) {
    // T255 unloads at the end, and T1000 up are the machine's own.
    const tool =
      line.match(/^T(\d{1,2})\s*$/) ?? line.match(/^M620 S(\d{1,2})A/);
    if (tool) {
      const next = Number(tool[1]) + 1;
      if (!layer) loaded = next;
      else if (next !== now)
        swaps.push({ layer: layers.length, from: now, to: next });
      now = next;
    }
    if (/^; FLUSH_(START|END)/.test(line)) flushing = line.includes("START");
    if (flushing && layer) {
      const e = line.match(/^G1 .*?E(-?[\d.]+)/);
      if (e) flushed += Number(e[1]);
    }
    if (line.startsWith("; Z_HEIGHT:")) {
      layer = {
        z: Number(line.slice(11)),
        features: {},
        path: [],
        wall: [],
        tools: [],
      };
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
    if (e > 0 && /Prime/i.test(feature) && !flushing) tower += e;
    if (
      e > 0 &&
      (nx !== x || ny !== y) &&
      !/Prime|Custom|Skirt/i.test(feature)
    ) {
      layer.features[feature] =
        (layer.features[feature] ?? 0) + Math.hypot(nx - x, ny - y);
      for (const [ax, ay, bx, by] of moves(m[1], x, y, nx, ny, arg)) {
        layer.path.push([ax, ay, bx, by]);
        if (feature === "Outer wall") {
          layer.wall.push([ax, ay, bx, by]);
          if (layer.tools.at(-1) !== now) layer.tools.push(now);
        }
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
    wall: layers.at(-1).wall.map((p) => p.map((v, k) => v - center[k % 2])),
  };
  const flat = last.path.flatMap(([a, b, c, d]) => [
    [a, b],
    [c, d],
  ]);
  const span = (k) =>
    [0, 1].map(
      (s) => +Math[s ? "max" : "min"](...flat.map((p) => p[k])).toFixed(2),
    );
  const weights = header(/; total filament weight \[g\] : ([\d.,]+)/)
    .split(",")
    .map(Number);
  const grams = (mm) => +((mm * Math.PI * 0.875 ** 2 * 1.26) / 1000).toFixed(2);
  // Every layer's outer wall about the disk's center, for the comparison below.
  const walls = layers.map((l) => ({
    tools: l.tools,
    wall: l.wall.map((p) => p.map((v, k) => v - center[k % 2])),
  }));
  return {
    walls,
    weight: +weights.reduce((a, b) => a + b).toFixed(2),
    ...(weights.length > 1 && {
      weights,
      loaded,
      swaps: swaps.map((s) => `${s.layer}: ${s.from} to ${s.to}`),
      flushed: grams(flushed),
      tower: grams(tower),
    }),
    total: header(/total estimated time: ([^;\n]+)/)?.trim(),
    layers: layers.length,
    lastZ: last.z,
    lastSpan: { x: span(0), y: span(1) },
    cusps: line.marks.map((c) => +near(c, last.path).toFixed(2)),
    crestWall: last.z > 5 ? crestWall(line, last.wall) : undefined,
    bridges: over(/^(Bridge|Overhang)/),
    supports: over(/^Support/).length,
    // A terraced crown's cross-section changes only where a landing ends:
    // these are the first layers its report names (#769).
    changes: layers.flatMap((l, i) => {
      const [a, b] = [layers[i - 1], l].map(
        (x) => x?.features["Outer wall"] ?? 0,
      );
      return i && Math.abs(a - b) > 0.05 * a ? [i + 1] : [];
    }),
  };
}

// The crown's scale, from the report's own disk: (98 − 1 − 1 − 0.4)/3 mm a
// unit at 200 mm.
const scale = Number(process.env.CLIMB_SCALE ?? (98 - 1 - 1 - 0.4) / 3);
const rows = [];
let square;
// How far a layer's outer wall runs from the square crown's: the distance nine
// tenths of its moved length keep within, and the length that moved.
function moved(wall, square) {
  const cell = (x, y) => `${Math.floor(x / 4)},${Math.floor(y / 4)}`;
  const at = new Map();
  for (const s of square) {
    const n = Math.max(1, Math.ceil(Math.hypot(s[2] - s[0], s[3] - s[1]) / 2));
    for (let k = 0; k <= n; k++) {
      const key = cell(
        s[0] + (k / n) * (s[2] - s[0]),
        s[1] + (k / n) * (s[3] - s[1]),
      );
      if (at.get(key)?.at(-1) !== s) at.set(key, [...(at.get(key) ?? []), s]);
    }
  }
  const out = [];
  let length = 0;
  for (const [ax, ay, bx, by] of wall) {
    const long = Math.hypot(bx - ax, by - ay);
    const n = Math.max(1, Math.ceil(long / 0.2));
    for (let k = 0; k < n; k++) {
      const x = ax + ((k + 0.5) / n) * (bx - ax),
        y = ay + ((k + 0.5) / n) * (by - ay);
      let d = 4;
      for (const i of [-4, 0, 4])
        for (const j of [-4, 0, 4])
          for (const [px, py, qx, qy] of at.get(cell(x + i, y + j)) ?? []) {
            const l = (qx - px) ** 2 + (qy - py) ** 2;
            const t = l
              ? Math.max(
                  0,
                  Math.min(
                    1,
                    ((x - px) * (qx - px) + (y - py) * (qy - py)) / l,
                  ),
                )
              : 0;
            d = Math.min(
              d,
              Math.hypot(x - px - t * (qx - px), y - py - t * (qy - py)),
            );
          }
      if (d > 0.05) {
        out.push(d);
        length += long / n;
      }
    }
  }
  out.sort((a, b) => a - b);
  return {
    out: out.length ? +out[Math.floor(0.9 * (out.length - 1))].toFixed(2) : 0,
    mm: Math.round(length),
  };
}
for (const f of fs
  .readdirSync(dir)
  .filter((f) => f.endsWith(".3mf"))
  // The square crown before those compared with it.
  .sort((a, b) => a.slice(0, -4).localeCompare(b.slice(0, -4)))) {
  const { gcode, seconds } = slice(path.join(dir, f));
  const own = path.join(dir, f.replace(/\.3mf$/, ".crest.json"));
  const line = fs.existsSync(own)
    ? JSON.parse(fs.readFileSync(own, "utf8"))
    : { crest: evolute(scale), marks: evoluteCusps(scale) };
  const { walls, ...r } = {
    file: f,
    sliced: +seconds.toFixed(1),
    ...read(gcode, line),
  };
  if (f === "crown-bands.3mf") square = walls;
  if (square && /^crown-bands-(foot|both|slope)\.3mf$/.test(f))
    r.risers = r.swaps
      .map((s) => Number(s.split(":")[0]))
      .flatMap((n) => [n - 1, n, n + 1, n + 4, n + 6, n + 7])
      .filter((n) => n <= walls.length)
      .map((n) => {
        const { out, mm } = moved(walls[n - 1].wall, square[n - 1].wall);
        return `${n}: filament ${walls[n - 1].tools.join("+")}, ${mm} mm of wall up to ${out} mm off`;
      });
  rows.push(r);
  console.log(JSON.stringify(r, null, 1));
}
fs.writeFileSync(path.join(dir, "slices.json"), JSON.stringify(rows, null, 2));
