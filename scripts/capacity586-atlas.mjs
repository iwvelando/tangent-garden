// #586 research: the spatial and 4D atlas reservations every shipped
// preset makes at 3 × 3 and 5 × 5 (web/spatial/atlas.ts,
// web/tesseract/atlas.ts), which term refuses it, and, for 4D, the
// reservation against the points the engine actually emits for the
// previews and the inspection, through the page's own worker and a real
// WASM engine:
//
//   make wasm && node scripts/capacity586-atlas.mjs
//
// Nothing from this branch merges.
import { readFileSync } from "node:fs";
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
let spatialPresets, tesseractPresets, sa, ta, worker, restore;
try {
  ({ spatialPresets } = await server.ssrLoadModule("/web/spatial/presets.ts"));
  ({ tesseractPresets } = await server.ssrLoadModule(
    "/web/tesseract/presets.ts",
  ));
  sa = await server.ssrLoadModule("/web/spatial/atlas.ts");
  ta = await server.ssrLoadModule("/web/tesseract/atlas.ts");
  ({ restore } = await server.ssrLoadModule("/web/lifted.ts"));
  worker = await server.transformRequest(
    "/web/engine.worker.ts?worker_file&type=classic",
  );
} finally {
  await server.close();
}
let answer;
const self = { postMessage: (reply) => answer(reply) };
const context = createContext({
  importScripts: () => {},
  self,
  tangentGardenScalars: globalThis.tangentGardenScalars,
  tangentGardenSpatial: globalThis.tangentGardenSpatial,
  tangentGardenTesseract: globalThis.tangentGardenTesseract,
  structuredClone,
});
new Script(`${worker.code}\nready = Promise.resolve();`).runInContext(context);
const ask = (request) =>
  new Promise((done) => {
    answer = done;
    void self.onmessage({ data: { id: 1, base: "", ...request } });
  });

const pct = (x, l) => `${Math.round((100 * x) / l)}%`;
console.log(
  "### Spatial atlas reservations\n\n| Preset | Size | Points | Cells | Geodesic | Grid | Sections | Refused by |\n| --- | --- | --- | --- | --- | --- | --- | --- |",
);
for (const p of spatialPresets) {
  for (const size of [3, 5]) {
    // A study whose shape parameter a is live offers its pair: assume so.
    const facts = { usesA: true };
    if (!sa.spatialAtlasPairs(p.config, facts).length) continue;
    const b = sa.spatialAtlasBudget(p.config, size, facts);
    console.log(
      `| ${p.name} | ${size} × ${size} | ${pct(b.points, 1e6)} | ${pct(b.cells, 1e6)} | ${pct(b.geodesic, 2e6)} | ${pct(b.grid, 4e5)} | ${pct(b.sections, 2e6)} | ${b.error ?? ""} |`,
    );
  }
}
console.log(
  "\n### 4D atlas reservations against emitted points\n\n| Preset | Size | Reserved | Emitted (previews + inspection) | Reserved / emitted | Refused by |\n| --- | --- | --- | --- | --- | --- |",
);
for (const p of tesseractPresets) {
  for (const size of [3, 5]) {
    if (!ta.tesseractAtlasPairs(p.config).length) continue;
    const b = ta.tesseractAtlasBudget(p.config, size);
    const preview = ta.tesseractPreviewConfig(p.config, size);
    const emitted = async (c) => {
      const reply = await ask({ action: "tesseract", tesseract: c });
      if (reply.error) return NaN;
      restore(reply.result, reply.lifted);
      return reply.result.emittedPoints;
    };
    const actual =
      size * size * (await emitted(preview)) + (await emitted(p.config));
    console.log(
      `| ${p.name} | ${size} × ${size} | ${b.points.toLocaleString("en-US")} (${pct(b.points, 1e6)}) | ${actual.toLocaleString("en-US")} | ${(b.points / actual).toFixed(2)} | ${b.error ?? ""} |`,
    );
  }
}
process.exit(0);
