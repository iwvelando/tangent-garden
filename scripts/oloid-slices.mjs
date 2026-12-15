// The oloid's print strategies (#731, #733): slice the corpus with
// Bambu Studio's CLI and read the G-code. Usage:
//
//   OLOID_REPORT=1 OLOID_OUT=<dir> go test ./physical -run TestOloidReport
//   node scripts/oloid-slices.mjs <dir> [<bambu-studio-app>]
//
// The X1C 0.4 machine, 0.20 mm Standard process and Bambu PLA Basic
// profiles bundled with the app are flattened (the CLI does not resolve
// `inherits` or `include`), with sparse infill 15% and supports on (the
// process's own tree, auto, threshold 30°): a candidate that needs none
// gets none. Each package is sliced in its own working directory, since the
// CLI writes result.json there. The CLI neither orients nor arranges: each
// part prints as its package places it. From the G-code it reports the
// header's weight and time; the support's and its interface's extruded
// filament; the first layer's extruded area on the bed; and how many
// layers carry the model's walls.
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
  enable_support: "1",
});
const filament = flatten("filament", "Bambu PLA Basic @BBL X1C");
const diameter = Number([filament.profile.filament_diameter].flat()[0]);
const density = Number([filament.profile.filament_density].flat()[0]);
const gramsPerMm = (Math.PI * diameter * diameter * density) / 4 / 1000;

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

// Reads the G-code: header totals, then the extrusion of each feature.
// The CLI fits arcs (G2/G3) even with arc fitting off: an arc's length is
// taken as its chord, which understates curved support a little.
function read(gcode) {
  const text = fs.readFileSync(gcode, "utf8");
  const header = (re) => text.match(re)?.[1];
  const out = {
    weight: Number(header(/; total filament weight \[g\] : ([\d.]+)/)),
    total: header(/total estimated time: ([^;\n]+)/)?.trim(),
    layers: 0,
    support: 0,
    interface: 0,
    supportLayers: new Set(),
    first: 0,
    firstLines: 0,
  };
  let z = 0,
    layer = 0,
    feature = "",
    x = 0,
    y = 0,
    width = 0.42,
    relative = false;
  for (const line of text.split("\n")) {
    if (line.startsWith("; Z_HEIGHT:")) {
      z = Number(line.slice(11));
      layer++;
      out.layers = layer;
      continue;
    }
    if (line.startsWith("; FEATURE:")) {
      feature = line.slice(10).trim();
      continue;
    }
    if (line.startsWith("; LINE_WIDTH:")) {
      width = Number(line.slice(13));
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
    if (e !== undefined && e > 0 && relative) {
      if (/^Support interface/.test(feature)) out.interface += e;
      else if (/^Support/.test(feature)) out.support += e;
      if (/^Support/.test(feature)) out.supportLayers.add(layer);
      // The model's own first layer: what holds it to the bed.
      if (layer === 1 && !/^Support|Skirt|Brim|Prime|Purge/i.test(feature)) {
        out.first += Math.hypot(nx - x, ny - y) * width;
        out.firstLines++;
      }
    }
    x = nx;
    y = ny;
  }
  return {
    weight: out.weight,
    total: out.total,
    layers: out.layers,
    supportGrams: +(out.support * gramsPerMm).toFixed(2),
    interfaceGrams: +(out.interface * gramsPerMm).toFixed(2),
    supportLayers: out.supportLayers.size,
    firstLayerArea: +out.first.toFixed(1),
  };
}

const files = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith(".3mf"))
  .sort();
const rows = [];
for (const f of files) {
  let r;
  try {
    const { gcode, seconds } = slice(path.join(dir, f));
    r = { file: f, sliced: seconds, ...read(gcode) };
  } catch (e) {
    // The CLI's own message, such as a part off the plate.
    const said = String(e.stdout ?? e.message).match(/\[error\]\s*(.*)/);
    r = { file: f, error: said ? said[1].trim() : String(e.message) };
  }
  rows.push(r);
  console.log(JSON.stringify(r));
}
fs.writeFileSync(path.join(dir, "slices.json"), JSON.stringify(rows, null, 2));
