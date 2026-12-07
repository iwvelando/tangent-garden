// #587 research only (nothing from this branch merges): how close every
// shipped preset's finite engraving and parameter atlas come to each term
// of their admission limits, as they open and at the largest member count,
// and the per-study work estimate Go gives the same preset (engine/work.go,
// from TestResearch587PresetWork). No browser is used.
import { test } from "@playwright/test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const pct = (x: number) =>
  Number.isFinite(x) ? `${(100 * x).toFixed(1)}%` : "—";

test("#587 family and atlas utilization", async () => {
  const { presets } = await import("../web/presets");
  const { familyBudget, familyDefaults, familyTargets, maxMembers } =
    await import("../web/planar-family");
  const { atlasBudget, atlasPairs } = await import("../web/atlas");
  const { spatialPresets } = await import("../web/spatial/presets");
  const { spatialFamilyBudget, spatialFamilyDefaults, spatialFamilyTargets } =
    await import("../web/spatial/family");
  const { spatialAtlasBudget, spatialAtlasPairs } =
    await import("../web/spatial/atlas");
  const { tesseractPresets } = await import("../web/tesseract/presets");
  const { tesseractAtlasBudget, tesseractAtlasPairs } =
    await import("../web/tesseract/atlas");
  const workFile = process.env.RESEARCH587_WORK;
  const goWork: Record<string, [number, number]> =
    workFile && existsSync(workFile)
      ? JSON.parse(readFileSync(workFile, "utf8"))
      : {};
  const lines: string[] = [];
  const log = (s = "") => lines.push(s);

  // Planar engraving: each term against its limit.
  log("## Planar engraving (2D presets with a family target)");
  log(
    "| Preset | Members | Points | Work | Numbers | Grid | Binding | Refused | Go work per member × members |",
  );
  log("| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  let refusedAt = { open: 0, max: 0, offered: 0 };
  const worst: Record<string, [number, string]> = {};
  const note = (term: string, x: number, who: string) => {
    if (!worst[term] || worst[term][0] < x) worst[term] = [x, who];
  };
  for (const p of presets) {
    if (!familyTargets(p.config).length) continue;
    refusedAt.offered++;
    const implicit = p.config.curve.format === "implicit";
    for (const count of [
      familyDefaults(p.config).count,
      maxMembers(p.config),
    ]) {
      const f = { ...familyDefaults(p.config), enabled: true, count };
      const b = familyBudget(p.config, f);
      const shares = {
        points: b.points / (implicit ? 1048576 : 500000),
        work: b.work / (implicit ? 800000000 : 80000000),
        numbers: b.numbers / 4000000,
        grid: b.grid / 2000000,
      };
      const binding = Object.entries(shares).sort((a, b) => b[1] - a[1])[0][0];
      for (const [k, v] of Object.entries(shares))
        note(
          `family ${count === maxMembers(p.config) ? "max" : "default"} ${k}`,
          v,
          p.title,
        );
      if (b.error) refusedAt[count === maxMembers(p.config) ? "max" : "open"]++;
      const go = goWork[p.title];
      log(
        `| ${p.title} | ${count} | ${pct(shares.points)} | ${pct(shares.work)} | ${pct(shares.numbers)} | ${pct(shares.grid)} | ${binding} | ${b.error ? "yes" : "no"} | ${go ? pct(go[0] * count) + " of one study's 160 M" : "—"} |`,
      );
    }
  }
  log();
  log(
    `Planar engraving: ${refusedAt.offered} presets offer it; refused at the default count: ${refusedAt.open}; at the largest count: ${refusedAt.max}.`,
  );

  log();
  log("## Planar atlas (2D presets with a curated pair)");
  log(
    "| Preset | Size | Points | Work | Iterations | Density | Grid | Samples (80,000) | Lines (2,560) | Refused |",
  );
  log("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  const atlasRefused = { 3: 0, 5: 0, offered: 0 };
  for (const p of presets) {
    if (!atlasPairs(p.config, { usesA: true }).length) continue;
    atlasRefused.offered++;
    for (const size of [3, 5] as const) {
      const b = atlasBudget(p.config, size, { usesA: true });
      const n = size * size;
      const preview = Math.min(p.config.samples, size === 3 ? 2000 : 1000);
      const samples = (n * preview + p.config.samples) / 80000;
      const lines =
        (n * Math.min(p.config.lines, size === 3 ? 128 : 64) + p.config.lines) /
        2560;
      const s = {
        points: b.points / 500000,
        work: b.work / 80000000,
        iterations: b.iterations / 20000000,
        density: b.density / 2000000,
        grid: b.grid / 2000000,
      };
      for (const [k, v] of Object.entries(s))
        note(`atlas ${size} ${k}`, v, p.title);
      if (b.error) atlasRefused[size]++;
      log(
        `| ${p.title} | ${size} × ${size} | ${pct(s.points)} | ${pct(s.work)} | ${pct(s.iterations)} | ${pct(s.density)} | ${pct(s.grid)} | ${pct(samples)} | ${pct(lines)} | ${b.error ? "yes" : "no"} |`,
      );
    }
  }
  log();
  log(
    `Planar atlas: ${atlasRefused.offered} presets offer it; refused at 3 × 3: ${atlasRefused[3]}; at 5 × 5: ${atlasRefused[5]}.`,
  );

  log();
  log("## Spatial engraving and atlas (3D presets)");
  log(
    "| Preset | Engraving members | Nodes | Triangles | Points | Numbers | Work | Refused | Atlas 3×3 / 5×5 points | cells | geodesic | grid | sections | Refused 3 / 5 |",
  );
  log(
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  );
  for (const p of spatialPresets) {
    const fam = spatialFamilyTargets(p.config).length
      ? [spatialFamilyDefaults(p.config).count, 32].map((count) => {
          const f = {
            ...spatialFamilyDefaults(p.config),
            enabled: true,
            count,
            width: Math.min(spatialFamilyDefaults(p.config).width, count),
          };
          return { count, b: spatialFamilyBudget(p.config, f) };
        })
      : [];
    const atl = spatialAtlasPairs(p.config, { usesA: true }).length
      ? ([3, 5] as const).map((size) =>
          spatialAtlasBudget(p.config, size, { usesA: true }),
        )
      : [];
    const famText = fam.length
      ? [
          fam.map((x) => x.count).join(" / "),
          fam.map((x) => pct(x.b.nodes / 100000)).join(" / "),
          fam.map((x) => pct(x.b.triangles / 500000)).join(" / "),
          fam.map((x) => pct(x.b.points / 500000)).join(" / "),
          fam.map((x) => pct(x.b.numbers / 4000000)).join(" / "),
          fam.map((x) => pct(x.b.work / 80000000)).join(" / "),
          fam.map((x) => (x.b.error ? "yes" : "no")).join(" / "),
        ]
      : ["—", "", "", "", "", "", ""];
    for (const x of fam) {
      note(
        `spatial family ${x.count === 32 ? "max" : "default"} work`,
        x.b.work / 80000000,
        p.name,
      );
      note(
        `spatial family ${x.count === 32 ? "max" : "default"} numbers`,
        x.b.numbers / 4000000,
        p.name,
      );
      note(
        `spatial family ${x.count === 32 ? "max" : "default"} triangles`,
        x.b.triangles / 500000,
        p.name,
      );
    }
    const atlText = atl.length
      ? [
          atl.map((b) => pct(b.points / 1000000)).join(" / "),
          atl.map((b) => pct(b.cells / 1000000)).join(" / "),
          atl.map((b) => pct(b.geodesic / 2000000)).join(" / "),
          atl.map((b) => pct(b.grid / 400000)).join(" / "),
          atl.map((b) => pct(b.sections / 2000000)).join(" / "),
          atl.map((b) => (b.error ? "yes" : "no")).join(" / "),
        ]
      : ["—", "", "", "", "", ""];
    atl.forEach((b, i) => {
      const size = i ? 5 : 3;
      note(`spatial atlas ${size} points`, b.points / 1000000, p.name);
      note(`spatial atlas ${size} cells`, b.cells / 1000000, p.name);
      note(`spatial atlas ${size} grid`, b.grid / 400000, p.name);
    });
    if (fam.length || atl.length)
      log(`| ${p.name} | ${famText.join(" | ")} | ${atlText.join(" | ")} |`);
  }

  log();
  log("## 4D atlas (4D presets with a pair)");
  log("| Preset | 3 × 3 points (1,000,000) | 5 × 5 | Refused 3 / 5 |");
  log("| --- | --- | --- | --- |");
  for (const p of tesseractPresets) {
    if (!tesseractAtlasPairs(p.config).length) continue;
    const [a, b] = [
      tesseractAtlasBudget(p.config, 3),
      tesseractAtlasBudget(p.config, 5),
    ];
    note("4D atlas 3 points", a.points / 1000000, p.name);
    note("4D atlas 5 points", b.points / 1000000, p.name);
    log(
      `| ${p.name} | ${pct(a.points / 1000000)} | ${pct(b.points / 1000000)} | ${a.error ? "yes" : "no"} / ${b.error ? "yes" : "no"} |`,
    );
  }

  log();
  log("## Largest share of each term, over every preset");
  log("| Term | Largest share | Preset |");
  log("| --- | --- | --- |");
  for (const [k, [v, who]] of Object.entries(worst).sort())
    log(`| ${k} | ${pct(v)} | ${who} |`);
  const text = lines.join("\n");
  writeFileSync(
    process.env.R587_UTIL_OUT ?? "test-results/research587-utilization.md",
    text,
  );
  console.log(text.split("\n").slice(-60).join("\n"));
});
