// #585 research: writes the standalone workspaces' preset requests, exactly
// as their builders give them to the worker, for the Go capacity report
// (engine/capacity_workspace_report_test.go) and the device bench
// (?research=585). Vite resolves the models' imports, which Node cannot.
//
//   node scripts/capacity-fixtures.mjs
import { writeFile } from "node:fs/promises";
import { createServer } from "vite";

const server = await createServer({
  logLevel: "silent",
  server: { ws: false },
});
try {
  const lace = await server.ssrLoadModule("/web/lace/model.ts");
  const garden = await server.ssrLoadModule("/web/garden/model.ts");
  const loom = await server.ssrLoadModule("/web/loom/model.ts");
  const shorten = await server.ssrLoadModule("/web/shorten/model.ts");
  const { presets } = await server.ssrLoadModule("/web/presets.ts");
  const out = {
    lace: lace.lacePresets.map((p, i) => ({
      title: p.title,
      request: lace.laceRequest(lace.presetLace(i)),
    })),
    garden: garden.gardenPresets.map((p, i) => ({
      title: p.title,
      request: garden.gardenRequest(garden.presetGarden(i)),
    })),
    // The Loom opens over the notebook's study; the first preset's.
    loom: loom.loomPresets.map((p, i) => ({
      title: p.title,
      request: loom.loomFrame(loom.presetLoom(i, presets[0].config), 1),
    })),
    shorten: shorten.shortenPresets.map((p, i) => {
      const study = shorten.presetShorten(i);
      return {
        title: p.title,
        contours: study.contours,
        spacing: study.spacing,
        request: shorten.shortenRequest(study, []),
      };
    }),
  };
  await writeFile(
    "engine/testdata/capacity-workspaces.json",
    JSON.stringify(out, null, 1) + "\n",
  );
} finally {
  await server.close();
}
