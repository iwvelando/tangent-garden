// The hidden keyhole (#757, #758, #759) and the bonded hanger's parts
// (#763): slice the keyhole corpus with Bambu Studio's CLI and read
// the G-code. Usage:
//
//   KEYHOLE_REPORT=1 KEYHOLE_OUT=<dir> go test ./physical -run TestKeyholeReport
//   node scripts/keyhole-slices.mjs <dir> [<bambu-studio-app>]
//
// The X1C 0.4 machine, 0.20 mm Standard process and Bambu PLA Basic
// profiles bundled with the app are flattened (the CLI does not resolve
// `inherits` or `include`), with sparse infill 15% and supports off. Each
// package is sliced in its own working directory, since the CLI writes
// result.json there. From the G-code it reports the header's weight and
// time, any support, and each bridge layer: its height, its extent and the
// directions of its extrusions, which say whether the roof bridges across
// the chamber's short direction. The CLI neither orients nor arranges the
// part: each is printed as its package places it.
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
  const file = path.join(dir, "profiles", `${type}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(out, null, 2));
  return file;
}

const machine = flatten("machine", "Bambu Lab X1 Carbon 0.4 nozzle");
const proc = flatten("process", "0.20mm Standard @BBL X1C", {
  sparse_infill_density: "15%",
  enable_support: "0",
});
const filament = flatten("filament", "Bambu PLA Basic @BBL X1C");

// A pre-colored package names its parts' filaments in Bambu Studio's
// per-part config: the CLI then needs one filament profile for each, here
// all PLA Basic, since only the toolpaths are read.
function filaments(file) {
  const raw = fs.readFileSync(file);
  // The config's name and its extruder keys are stored uncompressed in
  // the zip's directory only when stored, so read them from the inflated
  // entries.
  const text = unzipText(raw, "Metadata/model_settings.config");
  if (!text) return filament;
  const most = Math.max(
    1,
    ...[...text.matchAll(/key="extruder" value="(\d+)"/g)].map((m) =>
      Number(m[1]),
    ),
  );
  // Identical profiles fail the CLI's filament grouping: each copy gets a
  // color of its own.
  const base = JSON.parse(fs.readFileSync(filament, "utf8"));
  const colors = ["#FFFFFF", "#161616", "#898989", "#00AE42", "#0A2989"];
  return Array.from({ length: most }, (_, i) => {
    const f = path.join(dir, "profiles", `filament-${i + 1}.json`);
    fs.writeFileSync(
      f,
      JSON.stringify(
        { ...base, filament_colour: [colors[i % colors.length]] },
        null,
        2,
      ),
    );
    return f;
  }).join(";");
}

// One zip entry's text, read with Node's inflate.
function unzipText(data, name) {
  let end = data.length - 22;
  while (end >= 0 && data.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) return undefined;
  const entries = data.readUInt16LE(end + 10);
  let at = data.readUInt32LE(end + 16);
  for (let i = 0; i < entries; i++) {
    const method = data.readUInt16LE(at + 10);
    const size = data.readUInt32LE(at + 20);
    const n = data.readUInt16LE(at + 28);
    const extra = data.readUInt16LE(at + 30);
    const comment = data.readUInt16LE(at + 32);
    const local = data.readUInt32LE(at + 42);
    if (data.toString("utf8", at + 46, at + 46 + n) === name) {
      const start =
        local +
        30 +
        data.readUInt16LE(local + 26) +
        data.readUInt16LE(local + 28);
      const raw = data.subarray(start, start + size);
      return (method === 8 ? zlib.inflateRawSync(raw) : raw).toString("utf8");
    }
    at += 46 + n + extra + comment;
  }
  return undefined;
}

function slice(file) {
  const work = path.join(dir, "slices", path.basename(file, ".3mf"));
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  const start = Date.now();
  execFileSync(
    cli,
    [
      // As authored: no automatic orientation or arrangement.
      "--orient",
      "0",
      "--arrange",
      "0",
      "--slice",
      "0",
      "--load-settings",
      `${machine};${proc}`,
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

// Reads the G-code: header totals, then per layer the features, and for
// bridges the extent and the length-weighted directions of extrusions.
function read(gcode) {
  const text = fs.readFileSync(gcode, "utf8");
  const header = (re) => text.match(re)?.[1];
  const out = {
    weight: Number(header(/; total filament weight \[g\] : ([\d.]+)/)),
    time: header(/; model printing time: ([^;\n]+)/)?.trim(),
    total: header(/total estimated time: ([^;\n]+)/)?.trim(),
    support: 0,
    layers: 0,
    bridges: [],
    firstLayer: null,
  };
  let z = 0,
    layer = 0,
    feature = "",
    x = 0,
    y = 0,
    relative = false;
  let bridge = null;
  let wasExtruding = false;
  const starts = [];
  const first = { lo: [Infinity, Infinity], hi: [-Infinity, -Infinity] };
  const close = () => {
    if (bridge && bridge.length > 0) out.bridges.push(bridge);
    bridge = null;
  };
  for (const line of text.split("\n")) {
    if (line.startsWith("; Z_HEIGHT:")) {
      close();
      z = Number(line.slice(11));
      layer++;
      out.layers = layer;
      continue;
    }
    if (line.startsWith("; FEATURE:")) {
      close();
      feature = line.slice(10).trim();
      if (/^Support/.test(feature)) out.support++;
      if (/Bridge/.test(feature))
        bridge = {
          feature,
          layer,
          z,
          length: 0,
          lo: [Infinity, Infinity],
          hi: [-Infinity, -Infinity],
          angles: new Map(),
        };
      continue;
    }
    if (line.startsWith("M83")) relative = true;
    const m = line.match(/^G([0123])\s(.*)$/);
    if (!m) continue;
    const arg = (k) => {
      const a = m[2].match(new RegExp(`${k}(-?[\\d.]+)`));
      return a ? Number(a[1]) : undefined;
    };
    const nx = arg("X") ?? x,
      ny = arg("Y") ?? y,
      e = arg("E");
    const extruding = e !== undefined && e > 0 && relative;
    // Where each wall's extrusion starts after a move: its seam.
    if (extruding && !wasExtruding && /wall/i.test(feature))
      starts.push({ layer, z, feature, x, y });
    wasExtruding = extruding;
    if (extruding && layer === 1 && feature === "Outer wall") {
      for (const [p, q] of [
        [x, y],
        [nx, ny],
      ]) {
        first.lo = [Math.min(first.lo[0], p), Math.min(first.lo[1], q)];
        first.hi = [Math.max(first.hi[0], p), Math.max(first.hi[1], q)];
      }
    }
    if (extruding && bridge) {
      const len = Math.hypot(nx - x, ny - y);
      if (len > 0) {
        bridge.length += len;
        for (const [p, q] of [
          [x, y],
          [nx, ny],
        ]) {
          bridge.lo = [Math.min(bridge.lo[0], p), Math.min(bridge.lo[1], q)];
          bridge.hi = [Math.max(bridge.hi[0], p), Math.max(bridge.hi[1], q)];
        }
        // The extrusion's direction, folded to [0, 180), in 15° bins.
        const a =
          (((Math.atan2(ny - y, nx - x) * 180) / Math.PI + 360) % 180) | 0;
        const bin = Math.round(a / 15) * 15;
        bridge.angles.set(bin % 180, (bridge.angles.get(bin % 180) ?? 0) + len);
      }
    }
    x = nx;
    y = ny;
  }
  close();
  // The seams on the seat's walls: wall starts inside the roof's bridge
  // (the first bridge over the chamber, between the lip and the skin),
  // grown by a millimeter, at or below the roof.
  const roof = out.bridges.find(
    (b) => b.z > 1.5 && b.hi[0] - b.lo[0] < 40 && b.hi[1] - b.lo[1] < 40,
  );
  if (roof) {
    out.roof = {
      layer: roof.layer,
      z: roof.z,
      center: [(roof.lo[0] + roof.hi[0]) / 2, (roof.lo[1] + roof.hi[1]) / 2],
    };
    out.seams = starts
      .filter(
        (s) =>
          s.layer < roof.layer &&
          s.x >= roof.lo[0] - 1 &&
          s.x <= roof.hi[0] + 1 &&
          s.y >= roof.lo[1] - 1 &&
          s.y <= roof.hi[1] + 1,
      )
      .map((s) => ({
        ...s,
        x: +(s.x - out.roof.center[0]).toFixed(2),
        y: +(s.y - out.roof.center[1]).toFixed(2),
      }));
  }
  out.firstLayer = {
    center: [(first.lo[0] + first.hi[0]) / 2, (first.lo[1] + first.hi[1]) / 2],
    size: [first.hi[0] - first.lo[0], first.hi[1] - first.lo[1]],
  };
  out.bridges = out.bridges.map((b) => ({
    ...b,
    // Directions by extruded length, longest first (pairs, since an
    // object would reorder integer keys).
    angles: [...b.angles]
      .sort((p, q) => q[1] - p[1])
      .map(([k, v]) => [k, +v.toFixed(1)]),
    lo: b.lo.map((v) => +v.toFixed(2)),
    hi: b.hi.map((v) => +v.toFixed(2)),
    length: +b.length.toFixed(1),
  }));
  return out;
}

const files = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith(".3mf"))
  .sort();
const results = {};
for (const f of files) {
  const { gcode, seconds } = slice(path.join(dir, f));
  const r = read(gcode);
  results[f] = { ...r, sliceSeconds: seconds };
  console.log(
    `${f.padEnd(34)} ${String(r.weight).padStart(7)} g  ${String(r.time).padEnd(12)} layers ${r.layers}  support ${r.support}  bridge layers ${new Set(r.bridges.map((b) => b.layer)).size}`,
  );
}
fs.writeFileSync(
  path.join(dir, "slices.json"),
  JSON.stringify(results, null, 2),
);
