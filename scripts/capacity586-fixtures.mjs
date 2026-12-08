// #586 research: captures the exact engine request every 3D and 4D preset
// sends to Go, by running the page's own worker (web/engine.worker.ts, as
// the dev server serves it) against a real WASM engine, as
// scripts/preset-hashes.mjs does, and recording the JSON each bridge
// function receives. Each 3D preset that suggests a scan range also gets
// the scan Scan for changes starts with the panel's defaults (17 samples,
// 5 bisections, rechecks and critical points on). The Go capacity reports
// read the result:
//
//   make wasm && node scripts/capacity586-fixtures.mjs
//
// writes engine3/testdata/capacity586.json and
// engine4/testdata/capacity586.json. Nothing from this branch merges.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { Script, createContext, runInThisContext } from "node:vm";
import { createServer } from "vite";

runInThisContext(readFileSync("public/wasm_exec.js", "utf8"));
const go = new globalThis.Go();
const { instance } = await WebAssembly.instantiate(
  readFileSync("public/engine.wasm"),
  go.importObject,
);
void go.run(instance);

const server = await createServer({
  logLevel: "silent",
  server: { ws: false },
});
let spatialPresets, tesseractPresets, worker;
try {
  ({ spatialPresets } = await server.ssrLoadModule("/web/spatial/presets.ts"));
  ({ tesseractPresets } = await server.ssrLoadModule(
    "/web/tesseract/presets.ts",
  ));
  worker = await server.transformRequest(
    "/web/engine.worker.ts?worker_file&type=classic",
  );
} finally {
  await server.close();
}

let seen;
const record = (name) => (json) => {
  seen = JSON.parse(json);
  return globalThis[name](json);
};
let answer;
const self = { postMessage: (reply) => answer(reply) };
const context = createContext({
  importScripts: () => {},
  self,
  tangentGardenScalars: globalThis.tangentGardenScalars,
  tangentGardenSpatial: record("tangentGardenSpatial"),
  tangentGardenTesseract: record("tangentGardenTesseract"),
  structuredClone,
});
new Script(`${worker.code}\nready = Promise.resolve();`).runInContext(context);
const ask = async (request) => {
  seen = undefined;
  const reply = await new Promise((done) => {
    answer = done;
    void self.onmessage({ data: { id: 1, base: "", ...request } });
  });
  const error = reply.error ?? reply.result?.error;
  if (error) throw new Error(`${request.name}: refused: ${error}`);
  if (!seen) throw new Error(`${request.name}: no engine request was made`);
  return seen;
};

const spatial = {},
  scans = {},
  tesseract = {};
for (const p of spatialPresets) {
  const q = await ask({ name: p.name, action: "spatial", spatial: p.config });
  spatial[p.name] = q;
  if (p.scan && q.format === "implicit")
    scans[p.name] = {
      implicit: q.implicit,
      axis: p.scan.axis,
      from: p.scan.from,
      to: p.scan.to,
      samples: 17,
      depth: 5,
      recheck: true,
      critical: true,
    };
}
for (const p of tesseractPresets)
  tesseract[p.name] = await ask({
    name: p.name,
    action: "tesseract",
    tesseract: p.config,
  });

const write = (path, value) =>
  writeFileSync(path, JSON.stringify(value, null, 1) + "\n");
mkdirSync("engine4/testdata", { recursive: true });
write("engine3/testdata/capacity586.json", { spatial, scans });
write("engine4/testdata/capacity586.json", tesseract);
console.log(
  `${Object.keys(spatial).length} spatial presets, ${Object.keys(scans).length} scans, ${Object.keys(tesseract).length} 4D presets`,
);
process.exit(0);
