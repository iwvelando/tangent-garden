// Slices #782's packages with Bambu Studio's CLI, as climb-slices.mjs does:
// X1C 0.4 machine, 0.20 mm Standard process, Bambu PLA Basic, 15% sparse
// infill, supports off. Usage:
//
//   node scripts/strata-slices.mjs <dir> <name>... [--app <bambu-studio-app>]
//
// It leaves <dir>/slices/<name>.gcode, which strata-check.py reads, and prints
// each one's layers, weight, time and the layers that bridge or overhang.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const args = process.argv.slice(2);
const at = args.indexOf("--app");
const app = at < 0 ? "/Applications/BambuStudio.app" : args.splice(at, 2)[1];
const [dir, ...names] = [path.resolve(args[0]), ...args.slice(1)];
const profiles = path.join(app, "Contents/Resources/profiles/BBL");
const out = path.join(dir, "slices");
fs.mkdirSync(out, { recursive: true });

// The CLI does not resolve `inherits` or `include`.
function flatten(type, name, edit = {}) {
  const all = new Map();
  for (const f of fs.readdirSync(path.join(profiles, type))) {
    if (!f.endsWith(".json")) continue;
    const j = JSON.parse(fs.readFileSync(path.join(profiles, type, f), "utf8"));
    if (j.name) all.set(j.name, j);
  }
  const chain = [];
  for (let n = name; n; n = all.get(n).inherits) chain.unshift(all.get(n));
  const flat = {};
  for (const j of chain) {
    for (const inc of j.include ?? []) Object.assign(flat, all.get(inc));
    Object.assign(flat, j);
  }
  delete flat.inherits;
  delete flat.include;
  Object.assign(flat, { name, from: "system", instantiation: "true" }, edit);
  const file = path.join(out, `${type}.json`);
  fs.writeFileSync(file, JSON.stringify(flat));
  return file;
}
const machine = flatten("machine", "Bambu Lab X1 Carbon 0.4 nozzle");
const process_ = flatten("process", "0.20mm Standard @BBL X1C", {
  sparse_infill_density: "15%",
  enable_support: "0",
});
const filament = flatten("filament", "Bambu PLA Basic @BBL X1C");

await Promise.all(
  names.map(async (name) => {
    const work = path.join(out, name);
    fs.mkdirSync(work, { recursive: true });
    await promisify(execFile)(
      path.join(app, "Contents/MacOS/BambuStudio"),
      ["--orient", "0", "--arrange", "0", "--slice", "0"].concat([
        "--load-settings",
        `${machine};${process_}`,
        "--load-filaments",
        filament,
        "--outputdir",
        work,
        path.join(dir, `${name}.3mf`),
      ]),
      { cwd: work, maxBuffer: 1 << 28 },
    );
    const made = fs.readdirSync(work).find((f) => f.endsWith(".gcode"));
    const text = fs.readFileSync(path.join(work, made), "utf8");
    fs.writeFileSync(path.join(out, `${name}.gcode`), text);
    const head = (re) => text.match(re)?.[1]?.trim() ?? "?";
    const layers = [];
    let layer = 0;
    const bridges = new Set();
    const overhangs = new Set();
    for (const line of text.split("\n")) {
      if (line.startsWith("; Z_HEIGHT:"))
        layers.push((layer = Number(line.slice(11))));
      else if (line === "; FEATURE: Overhang wall") overhangs.add(layer);
      else if (line === "; FEATURE: Bridge") bridges.add(layer);
    }
    console.log(
      `${name}: ${layers.length} layers to ${Math.max(...layers)} mm, ${head(/total filament weight \[g\] : (.*)/)} g, ${head(/total estimated time: (.*)/)}, overhanging walls on ${overhangs.size} layers, bridges on ${bridges.size}`,
    );
  }),
);
