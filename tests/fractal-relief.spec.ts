import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { escapePresets } from "../web/escape/study";
import {
  contourSettings,
  escapeRelief,
  settledRise,
  type ContourSettings,
  type LevelRise,
} from "../web/relief/fractal";
import { defaultRelief } from "../web/relief/model";
import { plotPalette } from "../web/palette";
import { filamentInk } from "../web/plaque-view";
import { defaultProfiles, profileValues } from "../web/print-settings";
import { planarStudy, presetStudy } from "../web/planar-link";
import { recursivePresets } from "../web/recursive/model";
import { readStudyLink, writeStudyLink } from "../web/study-link";
import { chooseColorScheme } from "./helpers";
import { readModel, unzip } from "./threemf";
import { wireStudy } from "./study-link-wire";

// Finite fractal reliefs (#563), through the real worker: Make physical in
// the recursive geometry and Mandelbrot and Julia headers opens the relief
// workshop with the source's own controls; a Sierpiński generation and a
// Julia set's distance contour prepare, validate and save a 3MF recording
// the fractal request; returning keeps the settings with the study, and a
// link reopens them; refusals name their control and leave the last solid
// recoverable; Cancel ends source and solid work alike. The mathematics
// are physical/fractal_test.go's.

const workshop = (page: Page) =>
  page.getByRole("dialog", { name: "A printable relief" });
const field = (w: Locator, name: string) => w.getByLabel(name, { exact: true });
const validated = "Validated: every required check passes.";
const prepareButton = (w: Locator) =>
  w.getByRole("button", { name: /^Prepare (solid|again)$/ });
const rgbOf = (h: string) =>
  [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const report = (w: Locator) => w.getByRole("region", { name: "Solid report" });

async function prepared(w: Locator) {
  await expect(w.locator(".lace-workshop-view")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 90_000 },
  );
  const verdict = w.locator(".lace-workshop-verdict");
  await expect(verdict).toBeVisible({ timeout: 90_000 });
  await expect(report(w)).not.toHaveAttribute("data-stale");
  return verdict;
}

async function openExample(
  page: Page,
  kind: "recursive" | "escape",
  title: string,
) {
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  await gallery
    .locator(`[data-${kind}-example][data-example-title="${title}"]`)
    .click();
  await gallery.waitFor({ state: "hidden" });
}

async function copiedLink(page: Page, w: Locator) {
  await page.evaluate(() => ((window as any).copied = undefined));
  await w.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).copied))
    .toBeTruthy();
  return new URL(await page.evaluate(() => (window as any).copied as string));
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          (window as any).copied = value;
        },
      },
    }),
  );
});

test("a Sierpiński generation prints as exact outlines, records its request, and returns its generation to the study", async ({
  page,
}) => {
  await openExample(page, "recursive", "Triangles made of triangles");
  const preview = page.getByRole("dialog", { name: /Sierpiński triangle/ });
  const entry = preview.getByRole("button", { name: "Make physical…" });
  await entry.click();
  const w = workshop(page);
  // The figure is the study's; its generation and ratio are edited here.
  await expect(field(w, "Figure")).toHaveCount(0);
  await field(w, "Generation").selectOption("3");
  await expect(w.locator(".eyebrow").first()).toContainText(
    "Sierpiński triangle generation 3",
  );
  await field(w, "Diameter (mm)").fill("100");
  await prepareButton(w).click();
  await expect(await prepared(w)).toHaveText(validated);
  const source = w.getByTestId("fractal-report");
  await expect(source).toContainText(
    "27 pieces, 27 outlines of 81 exact points",
  );
  await expect(source).toContainText("recursive/1");
  const download = page.waitForEvent("download");
  await w.getByRole("button", { name: "Save 3MF ↓" }).click();
  const model = readModel(await readFile((await (await download).path())!));
  // The package records the request, never the outlines it expands to.
  expect(model.settings.source).toEqual({
    kind: "recursive",
    name: "Sierpiński triangle generation 3",
    recursive: { family: "sierpinski", generation: 3, ratio: 0.5 },
  });
  expect(model.settings.diameter).toBe(100);
  expect(model.settings.tolerance).toBe(0.2);
  expect(model.source.adapter).toBe("fractal-relief/1");
  expect(model.bodies).toBe(1);

  // Returning keeps the generation and the settings with the study.
  await w.getByRole("button", { name: "Return to study" }).click();
  await expect(w).toHaveCount(0);
  await expect(entry).toBeFocused();
  await expect(preview.getByText(/generation 3\b/).first()).toBeVisible();
  await entry.click();
  await expect(field(w, "Generation")).toHaveValue("3");
  await expect(field(w, "Diameter (mm)")).toHaveValue("100");
});

test("a Julia set prints as a named level set of its field; an unresolved level fails", async ({
  page,
}) => {
  // Four preparations at 4,096 samples across: about 22 s each on a CI
  // runner, past the default 60 s.
  test.setTimeout(240_000);
  await openExample(page, "escape", "Douady's rabbit");
  await page.getByRole("button", { name: "Make physical…" }).click();
  const w = workshop(page);
  // Opening prepares one distance level at once.
  await expect(await prepared(w)).toHaveText(validated);
  const levels = w.getByRole("list", { name: "Contour levels" });
  await expect(levels.getByRole("listitem")).toHaveCount(1);
  await expect(levels).toContainText("E = ");
  const source = w.getByTestId("fractal-report");
  await expect(source).toContainText("escape/1");
  await expect(source).toContainText("Julia plane");
  // Levels a step apart carry no arithmetic tail: 0.1 + 0.2 is 0.3.
  await field(w, "First level").fill("0.1");
  await field(w, "Level step").fill("0.2");
  await field(w, "Levels").fill("3");
  await prepareButton(w).click();
  await prepared(w);
  await expect(levels.locator("li")).toHaveCount(3);
  expect(
    await levels
      .locator("li")
      .evaluateAll((li) => li.map((l) => l.getAttribute("data-level"))),
  ).toEqual(["0.1", "0.3", "0.5"]);
  // The other plane recomputes the source from its own view.
  await field(w, "Plane").selectOption("parameter");
  await prepareButton(w).click();
  await expect(await prepared(w)).toHaveText(validated);
  await expect(source).toContainText("Mandelbrot plane");
  expect(JSON.parse((await source.getAttribute("data-view"))!)).toEqual({
    center: { x: -0.65, y: 0 },
    span: 3.3,
    width: 4096,
    height: 4096,
  });
  await field(w, "Plane").selectOption("dynamical");
  // A level deep enough to meet samples the cap left without a value is
  // left open there, and its check fails rather than close it.
  await field(w, "Field").selectOption("smooth");
  await field(w, "Iterations").selectOption("64");
  await field(w, "First level").fill("20");
  await field(w, "Levels").fill("1");
  await prepareButton(w).click();
  await expect(await prepared(w)).not.toHaveText(validated);
  await expect(levels).toContainText("into samples without a value");
});

// Stepped levels (#745): each level's line rises whole layers above the
// one below it, toward the set by default, the top view inks the steps
// alternately, the report names where filament changes go, and the
// package and a link carry the stepping. Heights are physical/
// stepped_test.go's.
test("a contour's levels step for a color each, and a link keeps the steps", async ({
  page,
}) => {
  test.setTimeout(240_000);
  // Under another color scheme, which the top view and legend follow.
  await page.goto("/");
  await chooseColorScheme(page, "plum");
  await openExample(page, "escape", "Douady's rabbit");
  await page.getByRole("button", { name: "Make physical…" }).click();
  let w = workshop(page);
  await prepared(w);
  const step = w.getByRole("checkbox", { name: "Step the levels" });
  // One level has nothing to step.
  await expect(step).toHaveCount(0);
  await field(w, "Field").selectOption("smooth");
  await field(w, "Samples across").selectOption("1280");
  await expect(step).not.toBeChecked();
  await expect(field(w, "Layers per level")).toHaveCount(0);
  await step.check();
  await expect(field(w, "Layers per level")).toHaveValue("2");
  await expect(field(w, "Rise")).toHaveValue("toward");
  await prepareButton(w).click();
  await expect(await prepared(w)).toHaveText(validated);
  await expect(report(w)).toContainText(
    "Lines rise to 2.8 mm, stepping by level to 3.6 mm, the floor's top at 1.6 mm.",
  );
  await expect(w.getByTestId("step-bands")).toHaveText(
    "Each level rises 0.4 mm (2 layers) inward, toward the set. For a color a level, change filament before layers 15, 17; before layer 9 as well to set the lines apart from the floor.",
  );
  const levels = w.getByRole("list", { name: "Contour levels" });
  await expect(levels.locator("li").nth(0)).toContainText(
    "top at 2.8 mm, layers 9–14.",
  );
  await expect(levels.locator("li").nth(2)).toContainText(
    "top at 3.6 mm, layers 17–18.",
  );
  await expect(w.locator(".legend")).toContainText("Stepped levels");
  // The top view inks the levels alternately in the scheme's inks: both
  // cover the drawing, and the legend's swatches name them.
  const p = plotPalette(false, "plum");
  const rgb = (h: string) =>
    `rgb(${[1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(", ")})`;
  expect(
    await w
      .locator('.legend [data-legend="plan"] .base-dot')
      .evaluateAll((d) => d.map((e) => getComputedStyle(e).backgroundColor)),
  ).toEqual([rgb(p.base), rgb(p.third)]);
  const inked = await w.locator(".lace-workshop-canvas").evaluate(
    (c: HTMLCanvasElement, inks: string[]) => {
      const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
      const rgb = inks.map((h) =>
        [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)),
      );
      const n = rgb.map(() => 0);
      for (let i = 0; i < d.length; i += 4)
        rgb.forEach((c, k) => {
          if (d[i] === c[0] && d[i + 1] === c[1] && d[i + 2] === c[2]) n[k]++;
        });
      return n;
    },
    [p.base, p.third],
  );
  expect(inked[0]).toBeGreaterThan(200);
  expect(inked[1]).toBeGreaterThan(200);
  const download = page.waitForEvent("download");
  await w.getByRole("button", { name: "Save 3MF ↓" }).click();
  const model = readModel(await readFile((await (await download).path())!));
  expect(model.settings.steps).toEqual({ layers: 2 });
  expect(model.size[2]).toBeCloseTo(3.6, 9);
  expect(
    model.source.steps.levels.map((l: { layer: number }) => l.layer),
  ).toEqual([14, 16, 18]);

  // Recessed grooves don't step: the setting hides and the request leaves
  // it out, and raised lines bring it back.
  await field(w, "Treatment").selectOption("recessed");
  await expect(step).toHaveCount(0);
  await prepareButton(w).click();
  await prepared(w);
  await expect(w.getByTestId("step-bands")).toHaveCount(0);
  await field(w, "Treatment").selectOption("raised");
  await expect(step).toBeChecked();
  // Face down would hang the lower levels: refused under the layers.
  await w.getByRole("checkbox", { name: "Face down" }).check();
  await prepareButton(w).click();
  await expect(field(w, "Layers per level")).toHaveAttribute(
    "aria-invalid",
    "true",
    { timeout: 90_000 },
  );
  await expect(w.getByRole("alert")).toContainText("turn off Face down");
  await w.getByRole("checkbox", { name: "Face down" }).uncheck();
  // A rise of no layers is caught before Go is asked.
  await field(w, "Layers per level").fill("0");
  await expect(w.getByRole("alert")).toContainText(
    "Enter a whole number of layers, at least 1.",
  );
  await expect(prepareButton(w)).toBeDisabled();
  await field(w, "Layers per level").fill("1");
  await field(w, "Rise").selectOption("away");

  // The link keeps the steps with the contour, and reopens them.
  const link = await copiedLink(page, w);
  const study = wireStudy(link.hash.slice(3));
  expect(study.escape.physical.contour.rise).toEqual({
    layers: 1,
    away: true,
  });
  await page.goto(link.pathname + link.hash);
  w = workshop(page);
  await expect(step).toBeChecked();
  await expect(field(w, "Layers per level")).toHaveValue("1");
  await expect(field(w, "Rise")).toHaveValue("away");
  await expect(await prepared(w)).toHaveText(validated);
  await expect(w.getByTestId("step-bands")).toContainText(
    "Each level rises 0.2 mm (1 layer) outward, away from the set.",
  );
  // Turned off, the levels share one height again.
  await step.uncheck();
  await prepareButton(w).click();
  await prepared(w);
  await expect(report(w)).toContainText(
    "Lines rise to 2.8 mm, the floor's top at 1.6 mm.",
  );
  expect(
    wireStudy((await copiedLink(page, w)).hash.slice(3)).escape.physical.contour
      .rise,
  ).toBeUndefined();
});

// Terraces (#747): the bands between levels rise in place of the lines,
// the band past each level at that level's top, where the levels bound
// regions in the plaque. Where they don't, the box is off and says why,
// and a request for terraces there is refused under it. The package and a
// link carry the fill. Heights are physical/terrace_test.go's.
test("a contour's bands fill as terraces where its levels bound regions", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await openExample(page, "escape", "Douady's rabbit");
  await page.getByRole("button", { name: "Make physical…" }).click();
  let w = workshop(page);
  await prepared(w);
  const terraces = w.getByRole("checkbox", { name: "Fill as terraces" });
  await field(w, "Field").selectOption("smooth");
  await field(w, "Samples across").selectOption("1280");
  await expect(terraces).toHaveCount(0);
  await w.getByRole("checkbox", { name: "Step the levels" }).check();
  await expect(terraces).not.toBeChecked();
  await expect(terraces).toBeEnabled();
  await terraces.check();
  await prepareButton(w).click();
  await expect(await prepared(w)).toHaveText(validated);
  await expect(report(w)).toContainText(
    "Terraces rise from 2.8 mm past the first level, stepping by band to 3.6 mm, the floor's top at 1.6 mm outside every level.",
  );
  await expect(w.getByTestId("step-bands")).toHaveText(
    "Each terrace rises 0.4 mm (2 layers) inward, toward the set. For a color a terrace, change filament before layers 15, 17; before layer 9 as well to set the terraces apart from the floor.",
  );
  const levels = w.getByRole("list", { name: "Contour levels" });
  await expect(levels.locator("li").nth(0)).toContainText(
    "the terrace past it at 2.8 mm, layers 9–14.",
  );
  await expect(w.locator(".legend")).toContainText("Terraces");
  await expect(report(w)).toContainText(
    "Terrace edges follow the sampled field, within",
  );
  // No line gaps to check: the line checks are left out.
  await expect(report(w)).not.toContainText("Gaps between raised lines");
  const download = page.waitForEvent("download");
  await w.getByRole("button", { name: "Save 3MF ↓" }).click();
  const model = readModel(await readFile((await (await download).path())!));
  expect(model.settings.steps).toEqual({ layers: 2, terraces: true });
  expect(model.source.steps.fill).toBe("terraces");
  expect(model.size[2]).toBeCloseTo(3.6, 9);

  // Changing the rise keeps the fill.
  await field(w, "Rise").selectOption("away");
  await expect(terraces).toBeChecked();
  await field(w, "Rise").selectOption("toward");

  // The link keeps the fill with the steps, and reopens it.
  const link = await copiedLink(page, w);
  expect(wireStudy(link.hash.slice(3)).escape.physical.contour.rise).toEqual({
    layers: 2,
    terraces: true,
  });
  await page.goto(link.pathname + link.hash);
  w = workshop(page);
  await expect(terraces).toBeChecked();
  await expect(await prepared(w)).toHaveText(validated);
  await expect(w.getByTestId("step-bands")).toContainText("Each terrace");

  // Levels that meet samples the cap left without a value bound no
  // regions there: asked anyway, the relief is refused under the box.
  await field(w, "Iterations").selectOption("64");
  await field(w, "First level").fill("20");
  await prepareButton(w).click();
  await expect(terraces).toHaveAttribute("aria-invalid", "true", {
    timeout: 90_000,
  });
  const reason =
    "Level ν = 20 meets samples without a value: raise the iterations, or choose a level farther from the set.";
  await expect(w.getByRole("alert")).toHaveText(reason);
  // Unticked, the lines step; the box then stays off, saying why.
  await terraces.uncheck();
  await prepareButton(w).click();
  await prepared(w);
  await expect(terraces).toBeDisabled();
  await expect(terraces).toHaveAccessibleDescription(reason);
  await expect(report(w)).toContainText("stepping by level");
  // Settings it doesn't depend on keep the reason; others clear it.
  await field(w, "Layers per level").fill("3");
  await expect(terraces).toBeDisabled();
  await field(w, "First level").fill("3");
  await expect(terraces).toBeEnabled();
});

// Filaments (#750): a stepped relief's levels take filaments of their own
// in a second file for Bambu Studio, its parts each carrying one, while
// the core 3MF is unchanged. Under another color scheme, the top view and
// legend ink each filament. The parts are physical/colors_test.go's.
test("a stepped contour's levels take filaments of their own in a file for Bambu Studio", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await page.goto("/");
  await chooseColorScheme(page, "plum");
  await openExample(page, "escape", "Douady's rabbit");
  await page.getByRole("button", { name: "Make physical…" }).click();
  let w = workshop(page);
  await prepared(w);
  const assign = w.getByRole("checkbox", { name: "Assign filaments" });
  const bambu = w.getByRole("button", { name: /^Save for Bambu Studio/ });
  await field(w, "Field").selectOption("smooth");
  await field(w, "Samples across").selectOption("1280");
  await expect(assign).toHaveCount(0);
  await w.getByRole("checkbox", { name: "Step the levels" }).check();
  await w.getByRole("checkbox", { name: "Fill as terraces" }).check();
  await expect(assign).not.toBeChecked();
  await expect(bambu).toHaveCount(0);
  await assign.check();
  await expect(field(w, "Filaments")).toHaveValue("3");
  await expect(field(w, "Floor and frame")).toHaveValue("own");
  // Nothing to save until the relief is prepared with its filaments.
  await expect(bambu).toBeDisabled();
  await prepareButton(w).click();
  await expect(await prepared(w)).toHaveText(validated);
  await expect(w.getByTestId("filament-note")).toHaveText(
    "The terraces cycle through filaments 2–4, lowest first; filament 1 prints the floor and frame. At 0.2 mm layers, Bambu Studio changes filament 8 times, purging about 1.2–6.3 g besides its prime tower. Each layer of the lowest level, beside the frame, takes one, so finer layers take more.",
  );
  const levels = w.getByRole("list", { name: "Contour levels" });
  await expect(levels.locator("li").nth(0)).toContainText(
    "layers 9–14, filament 2.",
  );
  await expect(levels.locator("li").nth(2)).toContainText(
    "layers 17–18, filament 4.",
  );
  // The legend's swatches and the top view's inks: each filament covers
  // part of the drawing.
  const p = plotPalette(false, "plum");
  const inks = [1, 2, 3, 4].map((f) => filamentInk(p, f));
  expect(new Set(inks).size).toBe(4);
  await expect(w.locator(".legend")).toContainText("Filaments 1–4");
  for (const entry of ["plan", "rest"])
    await expect(w.locator(`.legend [data-legend="${entry}"]`)).toBeHidden();
  const rgb = (h: string) =>
    `rgb(${[1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(", ")})`;
  expect(
    await w
      .locator('.legend [data-legend="filaments"] .base-dot')
      .evaluateAll((d) => d.map((e) => getComputedStyle(e).backgroundColor)),
  ).toEqual(inks.map(rgb));
  const counted = (ks: string[]) =>
    w
      .locator(".lace-workshop-canvas")
      .evaluate((c: HTMLCanvasElement, inks: string[]) => {
        const d = c
          .getContext("2d")!
          .getImageData(0, 0, c.width, c.height).data;
        const rgb = inks.map((h) =>
          [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)),
        );
        const n = rgb.map(() => 0);
        for (let i = 0; i < d.length; i += 4)
          rgb.forEach((c, k) => {
            if (d[i] === c[0] && d[i + 1] === c[1] && d[i + 2] === c[2]) n[k]++;
          });
        return n;
      }, ks);
  for (const n of await counted(inks)) expect(n).toBeGreaterThan(200);
  // The Bambu Studio button carries a stripe of each filament's ink, its
  // label on the panel's color.
  const stripes = await bambu.evaluate(
    (b) => getComputedStyle(b).backgroundImage,
  );
  expect(
    stripes
      .match(/rgb\(\d+, \d+, \d+\)/g)!
      .filter((c, i, a) => a.indexOf(c) === i),
  ).toEqual(inks.map(rgb));
  // The light theme's panel, whatever the color scheme.
  expect(
    await bambu.evaluate(
      (b) => getComputedStyle(b.firstElementChild!).backgroundColor,
    ),
  ).toBe(rgb("#f8f7f2"));
  // The frame, past the clip radius, is in the floor's filament: across
  // its band, on the horizontal through the center.
  const frame = await w.locator(".lace-workshop-canvas").evaluate(
    (c: HTMLCanvasElement, at: number[]) => {
      const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
      const y = Math.round(c.height / 2);
      return at.map((f) => {
        const x = c.width - 8 - Math.round((c.width / 2 - 8) * f);
        const i = 4 * (y * c.width + x);
        return `rgb(${d[i]}, ${d[i + 1]}, ${d[i + 2]})`;
      });
    },
    [0.005, 0.01, 0.015, 0.02, 0.03],
  );
  // Nearest the floor's ink, within the seams' antialiasing.
  const channels = (c: string) => c.match(/\d+/g)!.map(Number);
  const far = (a: string, b: string) =>
    Math.max(...channels(a).map((v, i) => Math.abs(v - channels(b)[i])));
  for (const c of frame) {
    expect(far(c, rgb(inks[0]))).toBeLessThanOrEqual(8);
    for (const other of inks.slice(1))
      expect(far(c, rgb(other))).toBeGreaterThan(24);
  }

  // The core 3MF leaves the filaments out; the Bambu Studio file holds
  // them, one part per slab and the frame's modifier.
  let download = page.waitForEvent("download");
  await w.getByRole("button", { name: "Save 3MF ↓" }).click();
  let file = await readFile((await (await download).path())!);
  expect(readModel(file).settings.colors).toBeUndefined();
  expect(unzip(file).has("Metadata/model_settings.config")).toBe(false);
  download = page.waitForEvent("download");
  await bambu.click();
  const saved = await download;
  expect(saved.suggestedFilename()).toBe(
    "julia-equipotentials-raised-120mm-filaments.3mf",
  );
  file = await readFile((await saved.path())!);
  const model = readModel(file);
  expect(model.settings.colors).toEqual({ filaments: 3, base: true });
  expect(model.settings.steps).toEqual({ layers: 2, terraces: true });
  const config = unzip(file)
    .get("Metadata/model_settings.config")!
    .toString("utf8");
  expect(
    [
      ...config.matchAll(
        /<part id="\d+" subtype="(\w+)">\s*<metadata key="name" value="([^"]+)"\/>\s*<metadata key="extruder" value="(\d+)"/g,
      ),
    ].map((m) => [m[1], m[2], Number(m[3])]),
  ).toEqual([
    ["normal_part", "Floor", 1],
    ["normal_part", "Terrace 1", 2],
    ["normal_part", "Terrace 2", 3],
    ["normal_part", "Terrace 3", 4],
    ["modifier_part", "Frame", 1],
  ]);
  const xml = unzip(file).get("3D/3dmodel.model")!.toString("utf8");
  expect(xml).toContain('type="other" name="Frame"');

  // The rise and the fill keep the filaments.
  await field(w, "Rise").selectOption("away");
  await w.getByRole("checkbox", { name: "Fill as terraces" }).uncheck();
  await expect(assign).toBeChecked();
  await expect(field(w, "Filaments")).toHaveValue("3");
  await w.getByRole("checkbox", { name: "Fill as terraces" }).check();
  await field(w, "Rise").selectOption("toward");
  // More filaments than levels are caught before Go is asked.
  await field(w, "Filaments").fill("4");
  await expect(w.getByRole("alert")).toHaveText(
    "Filaments is a whole number from 2 to the number of levels, 3.",
  );
  await expect(field(w, "Filaments")).toHaveAttribute("aria-invalid", "true");
  await expect(prepareButton(w)).toBeDisabled();
  await field(w, "Filaments").fill("2");
  // The floor and frame in the lowest level's filament: no modifier, and
  // two changes.
  await field(w, "Floor and frame").selectOption("lowest");
  // Bambu Studio's 32 filaments bound them without the floor's own too.
  await field(w, "Levels").fill("33");
  await field(w, "Filaments").fill("33");
  await expect(w.getByRole("alert")).toHaveText(
    "Bambu Studio holds at most 32 filaments.",
  );
  await expect(field(w, "Filaments")).toHaveAttribute("aria-invalid", "true");
  await field(w, "Filaments").fill("2");
  await field(w, "Levels").fill("3");
  await prepareButton(w).click();
  await prepared(w);
  await expect(w.getByTestId("filament-note")).toHaveText(
    "The terraces cycle through filaments 1–2, lowest first; the floor and frame print in the lowest's. At 0.2 mm layers, Bambu Studio changes filament 2 times, purging about 0.31–1.6 g besides its prime tower.",
  );
  await expect(w.locator(".legend")).toContainText("Filaments 1–2");

  // The link keeps the filaments with the steps, and reopens them.
  const link = await copiedLink(page, w);
  expect(wireStudy(link.hash.slice(3)).escape.physical.contour.rise).toEqual({
    layers: 2,
    terraces: true,
    colors: { filaments: 2 },
  });
  await page.goto(link.pathname + link.hash);
  w = workshop(page);
  await expect(assign).toBeChecked();
  await expect(field(w, "Filaments")).toHaveValue("2");
  await expect(field(w, "Floor and frame")).toHaveValue("lowest");
  await expect(await prepared(w)).toHaveText(validated);
  await expect(bambu).toBeEnabled();

  // Openwork has no floor to take a filament of its own: the choice hides
  // and the request leaves it out.
  await field(w, "Floor and frame").selectOption("own");
  await field(w, "Floor (mm)").fill("0");
  await expect(field(w, "Floor and frame")).toHaveCount(0);
  await prepareButton(w).click();
  await prepared(w);
  await expect(w.getByTestId("filament-note")).toContainText(
    "The terraces cycle through filaments 1–2, lowest first; the frame prints in the lowest's.",
  );
  // Turned off, no second file is offered.
  await assign.uncheck();
  await expect(bambu).toHaveCount(0);
});

// Its levels take bands of filament as a climb's landings do (#770), and a
// cycle can leave the frame in its own layers'.
test("a stepped contour's levels group in bands, printed layer by layer from above", async ({
  page,
}) => {
  test.setTimeout(150_000);
  await openExample(page, "escape", "Douady's rabbit");
  await page.getByRole("button", { name: "Make physical…" }).click();
  const w = workshop(page);
  await prepared(w);
  await field(w, "Field").selectOption("smooth");
  await field(w, "Samples across").selectOption("1280");
  await w.getByRole("checkbox", { name: "Step the levels" }).check();
  await w.getByRole("checkbox", { name: "Assign filaments" }).check();
  await expect(field(w, "Coloring")).toHaveValue("cycle");
  await field(w, "Floor and frame").selectOption("floor");
  await prepareButton(w).click();
  await expect(await prepared(w)).toHaveText(validated);
  await expect(w.getByTestId("filament-note")).toHaveText(
    "The levels cycle through filaments 2–4, lowest first; filament 1 prints the floor, and the frame prints in the lowest's. At 0.2 mm layers, Bambu Studio changes filament 3 times, purging about 0.46–2.4 g besides its prime tower.",
  );
  await field(w, "Coloring").selectOption("bands");
  await expect(field(w, "Frame")).toHaveValue("layer");
  await w.getByRole("button", { name: "Remove the top band" }).click();
  await field(w, "Band 2 starts at").fill("3");
  const { filamentInk: ink } = await import("../web/plaque-view");
  await expect(field(w, "Band 2 starts at")).toHaveValue("3");
  await prepareButton(w).click();
  await expect(await prepared(w)).toHaveText(validated);
  await expect(w.getByTestId("filament-note")).toHaveCount(0);
  await expect(
    w.getByRole("list", { name: "Each color change" }).locator("li"),
  ).toHaveText([
    "Start with filament 1 for the floor, layers 1–8.",
    "Before layer 9, at 1.6 mm, change to filament 2 for levels 1–2 and the frame.",
    "Before layer 17, at 3.2 mm, change to filament 3 for level 3.",
  ]);
  const top = rgbOf(ink(plotPalette(false), 3));
  const drawn = () =>
    w
      .locator(".lace-workshop-canvas")
      .evaluate((c: HTMLCanvasElement, [r, g, b]) => {
        const d = c
          .getContext("2d")!
          .getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let i = 0; i < d.length; i += 4)
          if (d[i] === r && d[i + 1] === g && d[i + 2] === b) n++;
        return n;
      }, top);
  expect(await drawn()).toBeGreaterThan(200);
  await w.getByLabel("Print to layer").fill("16");
  expect(await drawn()).toBe(0);
  await w.getByLabel("Print to layer").fill("17");
  expect(await drawn()).toBeGreaterThan(200);
  const link = await copiedLink(page, w);
  expect(
    wireStudy(link.hash.slice(3)).escape.physical.contour.rise.colors,
  ).toEqual({
    floor: 1,
    frame: "layer",
    bands: [
      { from: 1, filament: 2 },
      { from: 3, filament: 3 },
    ],
  });
});

// A contour left with one level has nothing to step: the setting hides
// and the request leaves it out, as for recessed grooves, so the report
// names no filament changes, and an unfinished layers field, hidden with
// it, blocks nothing. More levels bring it back.
test("a contour of one level leaves its kept steps out", async ({ page }) => {
  test.setTimeout(150_000);
  await openExample(page, "escape", "Douady's rabbit");
  await page.getByRole("button", { name: "Make physical…" }).click();
  let w = workshop(page);
  await prepared(w);
  const step = w.getByRole("checkbox", { name: "Step the levels" });
  await field(w, "Samples across").selectOption("1280");
  await field(w, "Field").selectOption("smooth");
  await step.check();
  await field(w, "Layers per level").fill("");
  await expect(prepareButton(w)).toBeDisabled();
  await field(w, "Treatment").selectOption("recessed");
  await expect(prepareButton(w)).toBeEnabled();
  // Its link opens, carrying the opening layers in place of none (#932).
  const link = await copiedLink(page, w);
  await page.goto(link.pathname + link.hash);
  w = workshop(page);
  await expect(field(w, "Treatment")).toHaveValue("recessed");
  await field(w, "Treatment").selectOption("raised");
  await expect(field(w, "Layers per level")).toHaveValue("2");
  await field(w, "Field").selectOption("distance");
  await expect(step).toHaveCount(0);
  await prepareButton(w).click();
  await prepared(w);
  await expect(w.getByTestId("step-bands")).toHaveCount(0);
  await expect(report(w)).not.toContainText("stepping by level");
  await expect(w.locator(".legend")).not.toContainText("Stepped levels");
  await field(w, "Field").selectOption("smooth");
  await expect(step).toBeChecked();
});

// A rise left unfinished and then hidden, by grooves or by a single level,
// must not reach a link its schema refuses (#932).
test("a hidden rise left unfinished opens from its link; a usable one is kept", async () => {
  const rabbit = escapePresets.find((p) => p.title === "Douady's rabbit")!;
  const cycle = { filaments: 3, base: true };
  const bands = [
    { from: 1, filament: 2 },
    { from: 3, filament: 3 },
  ];
  const drafted = (rise: LevelRise, count: number) => {
    const source = escapeRelief(rabbit.study, "x");
    if (source.kind !== "fractal" || source.draft.kind !== "contour")
      throw new Error("not a contour");
    return { ...source.draft, field: "smooth" as const, count, rise };
  };
  const settle = (
    rise: LevelRise,
    treatment: "raised" | "recessed",
    count: number,
  ) => {
    const d = drafted(rise, count);
    return contourSettings(settledRise(d, treatment) as typeof d);
  };
  const reopened = async (contour: ContourSettings, treatment: string) => {
    const link = await writeStudyLink("2d", {
      ...presetStudy(0),
      escape: {
        ...structuredClone(rabbit.study),
        physical: { ...defaultRelief("fractal"), treatment, contour },
      },
    } as never);
    return planarStudy((await readStudyLink(link)).study).escape!.physical!
      .contour!.rise;
  };
  const from = (v: number) => ({ bands: [bands[0], { from: v, filament: 3 }] });
  for (const [treatment, count] of [
    ["recessed", 3],
    ["raised", 1],
  ] as const) {
    const read = (rise: LevelRise) =>
      reopened(settle(rise, treatment, count), treatment);
    // Each value a field can be left with, and what comes back.
    for (const layers of [NaN, 0, 1.5, 2e6])
      expect(await read({ layers, away: true, colors: cycle })).toEqual({
        layers: 2,
        away: true,
        colors: cycle,
      });
    for (const filaments of [NaN, 1, 2.5, 33])
      expect(
        await read({ layers: 4, colors: { filaments, base: true } }),
      ).toEqual({
        layers: 4,
        colors: { filaments: count < 3 ? 2 : 3, base: true },
      });
    for (const start of [NaN, 1, 2.5])
      expect(
        (await read({ layers: 4, terraces: true, colors: from(start) }))!
          .terraces,
      ).toBe(true);
    // A usable rise waits as it was, though one level could not take its
    // filaments.
    for (const rise of [
      { layers: 5, away: true, colors: cycle },
      { layers: 1, colors: { floor: 4, bands } },
    ])
      expect(await read(rise)).toEqual(rise);
  }
  // Settling settles, whatever Levels holds: the workshop does it on every
  // render, so a result still unusable would never stop rendering.
  for (const count of [NaN, 0, 1, 128, 1200, 5000])
    for (const colors of [from(NaN), { filaments: NaN, base: true }]) {
      const d = drafted({ layers: NaN, colors }, count);
      const once = settledRise(d, "recessed");
      expect(once).not.toBe(d);
      expect(settledRise(once, "recessed")).toBe(once);
    }
  // Where the fields show, an unfinished value is left for them to report.
  expect(settle({ layers: NaN }, "raised", 3).rise!.layers).toBeNaN();
});

test("a contour leaving the view stays open at its edge", async ({ page }) => {
  test.setTimeout(150_000);
  // The rabbit's Julia pane zoomed onto part of its boundary.
  const rabbit = escapePresets.find((p) => p.title === "Douady's rabbit")!;
  const escape = {
    ...structuredClone(rabbit.study),
    dynamical: { x: 0.2, y: 0.4, span: 0.6 },
  };
  await page.goto(
    `/#s=${await writeStudyLink("2d", { ...presetStudy(0), escape } as never)}`,
  );
  await page
    .getByRole("dialog", { name: "Mandelbrot and Julia sets" })
    .getByRole("button", { name: "Make physical…" })
    .click();
  const w = workshop(page);
  await prepared(w);
  const levels = w.getByRole("list", { name: "Contour levels" });
  await expect(levels).toContainText(
    /open pieces? \(\d+ ends at the view's edge\)/,
  );
});

test("a link saves a fractal relief's settings and reopens the workshop", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const profile = profileValues(defaultProfiles[0]);
  // Recursive geometry: the generation is the study's.
  await openExample(page, "recursive", "Triangles made of triangles");
  await page.getByRole("button", { name: "Make physical…" }).click();
  let w = workshop(page);
  await field(w, "Generation").selectOption("2");
  await field(w, "Diameter (mm)").fill("90");
  let link = await copiedLink(page, w);
  let study = wireStudy(link.hash.slice(3));
  expect(study.recursive.generation).toBe(2);
  expect(study.recursive.physical).toEqual({
    version: 1,
    open: true,
    treatment: "raised",
    diameter: 90,
    line: 2,
    floor: 1.6,
    relief: 1.2,
    rim: "frame",
    tolerance: 0.2,
    profile,
  });
  await page.goto(link.pathname + link.hash);
  w = workshop(page);
  await expect(field(w, "Diameter (mm)")).toHaveValue("90");
  await expect(field(w, "Generation")).toHaveValue("2");
  await prepared(w);
  await w.getByRole("button", { name: "Return to study" }).click();
  const triangle = page.getByRole("dialog", { name: /Sierpiński triangle/ });
  await expect(triangle).toBeVisible();
  // Open belongs to the link, never the study: the preview's own link
  // keeps the settings, closed.
  link = await copiedLink(page, triangle);
  const { open: _, ...closed } = study.recursive.physical;
  expect(wireStudy(link.hash.slice(3)).recursive.physical).toEqual(closed);

  // Escape time: the contour's settings, with the span they were chosen at.
  await openExample(page, "escape", "Douady's rabbit");
  await page.getByRole("button", { name: "Make physical…" }).click();
  w = workshop(page);
  await prepared(w);
  await field(w, "Levels").fill("2");
  link = await copiedLink(page, w);
  study = wireStudy(link.hash.slice(3));
  const contour = study.escape.physical.contour;
  expect(contour).toMatchObject({
    plane: "dynamical",
    field: "distance",
    count: 2,
    across: 4096,
    // The rabbit's own cap, at least 256.
    iterations: 1024,
    span: study.escape.dynamical.span,
  });
  expect(contour.step).toBe(contour.first);
  await page.goto(link.pathname + link.hash);
  w = workshop(page);
  await expect(field(w, "Levels")).toHaveValue("2");
  await prepared(w);
  await expect(
    w.getByRole("list", { name: "Contour levels" }).getByRole("listitem"),
  ).toHaveCount(2);

  // Kept levels follow the span they were chosen at: once the plane has
  // zoomed, the levels reopen at that view's opening level.
  const zoomed = {
    ...study.escape,
    dynamical: { ...study.escape.dynamical, span: 1 },
  };
  await page.goto(
    `/#s=${await writeStudyLink("2d", { ...presetStudy(0), escape: zoomed } as never)}`,
  );
  w = workshop(page);
  await expect(field(w, "Levels")).toHaveValue("1");
  await expect(field(w, "First level")).toHaveValue("0.006");
  await expect(field(w, "Iterations")).toHaveValue("1024");

  // A damaged link names its field; the study beneath still opens.
  const damaged = {
    ...study.escape,
    physical: {
      ...study.escape.physical,
      contour: { ...contour, field: "palette" },
    },
  };
  await page.goto(
    `/#s=${await writeStudyLink("2d", { ...presetStudy(0), escape: damaged } as never)}`,
  );
  await expect(
    page.getByText(/escape\.physical\.contour\.field/),
  ).toBeVisible();
  await expect(workshop(page)).toHaveCount(0);
  // An older link has no settings, and Make physical starts from the
  // defaults.
  const recursive = structuredClone(recursivePresets[0].study);
  await page.goto(
    `/#s=${await writeStudyLink("2d", { ...presetStudy(0), recursive } as never)}`,
  );
  await page
    .getByRole("dialog", { name: /Sierpiński triangle/ })
    .getByRole("button", { name: "Make physical…" })
    .click();
  await expect(field(workshop(page), "Diameter (mm)")).toHaveValue("120");
});

test("a refusal names its control and leaves the last solid recoverable", async ({
  page,
}) => {
  test.setTimeout(150_000);
  await openExample(page, "recursive", "Triangles made of triangles");
  await page
    .getByRole("dialog", { name: /Sierpiński triangle/ })
    .getByRole("button", { name: "Make physical…" })
    .click();
  const w = workshop(page);
  await field(w, "Generation").selectOption("3");
  await prepareButton(w).click();
  await expect(await prepared(w)).toHaveText(validated);
  // Generation 12's pieces at 10 mm lie within the incidence distance of
  // each other: refused under Generation, with advice that applies.
  await field(w, "Generation").selectOption("12");
  await field(w, "Diameter (mm)").fill("10");
  await prepareButton(w).click();
  await expect(w.getByRole("alert")).toContainText("choose a larger plaque", {
    timeout: 90_000,
  });
  await expect(field(w, "Generation")).toHaveAttribute("aria-invalid", "true");
  await expect(report(w)).toHaveAttribute("data-stale", "true");
  // The solid prepared before is still there for its own settings.
  await field(w, "Generation").selectOption("3");
  await field(w, "Diameter (mm)").fill("120");
  await expect(report(w)).not.toHaveAttribute("data-stale");
  await expect(w.getByRole("button", { name: "Save 3MF ↓" })).toBeEnabled();
  // Lines narrower than the minimum wall, with features below the
  // minimums removed, would all be removed: refused under the line width.
  await field(w, "Line width (mm)").fill("1");
  await w.getByLabel("Remove features below the minimums").check();
  await prepareButton(w).click();
  await expect(w.getByRole("alert")).toContainText("minimum wall");
  await expect(field(w, "Line width (mm)")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await field(w, "Line width (mm)").fill("2");
  await w.getByLabel("Remove features below the minimums").uncheck();
  await expect(report(w)).not.toHaveAttribute("data-stale");
});

test("no relief offers generation 13, which no plaque holds; a study there keeps it", async ({
  page,
}) => {
  const recursive = {
    ...structuredClone(recursivePresets[0].study),
    family: "sierpinski",
    generation: 13,
  };
  await page.goto(
    `/#s=${await writeStudyLink("2d", { ...presetStudy(0), recursive } as never)}`,
  );
  const preview = page.getByRole("dialog", { name: /Sierpiński triangle/ });
  const entry = preview.getByRole("button", { name: "Make physical…" });
  await entry.click();
  const w = workshop(page);
  // Its 4,782,969 corners pass the points a relief holds at any size.
  await expect(field(w, "Generation")).toHaveValue("12");
  expect(
    await field(w, "Generation")
      .locator("option")
      .evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value)),
  ).toEqual(Array.from({ length: 13 }, (_, g) => String(g)));
  // Its memory note shows, so it waits for Prepare rather than start.
  await expect(w.locator(".relief-memory")).toContainText("about 1870 MiB");
  await expect(w.locator(".lace-workshop-verdict")).toHaveCount(0);
  await expect(w.getByRole("button", { name: "Cancel" })).toBeDisabled();
  // Returning unchanged leaves the study at 13; a generation chosen here
  // returns to it.
  await w.getByRole("button", { name: "Return to study" }).click();
  await expect(preview.getByText(/generation 13\b/).first()).toBeVisible();
  await entry.click();
  await field(w, "Generation").selectOption("11");
  await w.getByRole("button", { name: "Return to study" }).click();
  await expect(preview.getByText(/generation 11\b/).first()).toBeVisible();
});

test("cancel ends source and solid work alike; the last solid stays", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await openExample(page, "escape", "Douady's rabbit");
  await page.getByRole("button", { name: "Make physical…" }).click();
  let w = workshop(page);
  await prepared(w);
  // Sampling 4,096 × 4,096 points to 2,048 iterations: still the source.
  const cap = await field(w, "Iterations").inputValue();
  await field(w, "Iterations").selectOption("2048");
  await prepareButton(w).click();
  await w.getByRole("button", { name: "Cancel" }).click();
  await expect(w.getByRole("status").first()).toContainText("Canceled");
  await expect(report(w)).toHaveAttribute("data-stale", "true");
  await field(w, "Iterations").selectOption(cap);
  await expect(report(w)).not.toHaveAttribute("data-stale");

  // Generation 11's 531,441 strokes: the source is ready in milliseconds,
  // and the solid takes many seconds.
  await w.getByRole("button", { name: "Return to study" }).click();
  await openExample(page, "recursive", "Triangles made of triangles");
  await page.getByRole("button", { name: "Make physical…" }).click();
  w = workshop(page);
  await field(w, "Generation").selectOption("3");
  await prepareButton(w).click();
  await prepared(w);
  await field(w, "Generation").selectOption("11");
  await prepareButton(w).click();
  await expect(w.locator(".lace-workshop-view")).toHaveAttribute(
    "aria-busy",
    "true",
  );
  await page.waitForTimeout(1500);
  await w.getByRole("button", { name: "Cancel" }).click();
  await expect(w.getByRole("status").first()).toContainText("Canceled");
  await field(w, "Generation").selectOption("3");
  await expect(report(w)).not.toHaveAttribute("data-stale");
});

test("a preparation that closed the page is named when the workshop opens again", async ({
  page,
}) => {
  const key = "tangent-garden.relief-preparing";
  await openExample(page, "recursive", "Triangles made of triangles");
  const entry = page
    .getByRole("dialog", { name: /Sierpiński triangle/ })
    .getByRole("button", { name: "Make physical…" });
  await entry.click();
  let w = workshop(page);
  // While a job runs its mark is kept; a finished job clears it.
  await field(w, "Generation").selectOption("11");
  await prepareButton(w).click();
  await expect
    .poll(() => page.evaluate((k) => localStorage.getItem(k), key))
    .toBe(
      JSON.stringify({
        what: "Sierpiński triangle generation 11, 120 mm across",
        less: "An earlier generation needs less.",
      }),
    );
  await w.getByRole("button", { name: "Cancel" }).click();
  expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBeNull();
  await field(w, "Generation").selectOption("3");
  await prepareButton(w).click();
  await prepared(w);
  expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBeNull();
  // A page that closed mid-preparation leaves the mark behind; the next
  // workshop names it once.
  await page.evaluate((k) => {
    localStorage.setItem(
      k,
      JSON.stringify({
        what: "Sierpiński triangle generation 11, 240 mm across",
        less: "An earlier generation needs less.",
      }),
    );
  }, key);
  await w.getByRole("button", { name: "Return to study" }).click();
  await entry.click();
  w = workshop(page);
  await expect(w.getByRole("status").first()).toContainText(
    "The last preparation, Sierpiński triangle generation 11, 240 mm across, closed the page before it finished: this device most likely ran out of memory. An earlier generation needs less.",
  );
  expect(await page.evaluate((k) => localStorage.getItem(k), key)).toBeNull();
  // It waits for Prepare rather than start the same work again.
  await expect(w.locator(".lace-workshop-verdict")).toHaveCount(0);
  await expect(prepareButton(w)).toBeEnabled();
});

test("a deep generation or a fine contour says how much memory it needs", async ({
  page,
}) => {
  const note = (w: Locator) => w.locator(".relief-memory");
  await openExample(page, "recursive", "Triangles made of triangles");
  await page
    .getByRole("dialog", { name: /Sierpiński triangle/ })
    .getByRole("button", { name: "Make physical…" })
    .click();
  let w = workshop(page);
  // Generation 10, which an iPhone prepared: about 370 MiB, unsaid.
  await field(w, "Generation").selectOption("10");
  await expect(note(w)).toHaveCount(0);
  // Generation 11: 40 MiB, 605² nodes at 80 bytes and 531,441 sides at
  // 1.75 KiB, to the nearest 10 MiB.
  await field(w, "Generation").selectOption("11");
  await expect(note(w)).toHaveText(
    "This relief needs about 980 MiB of memory to prepare; a phone may close the page first.",
  );
  await w.getByRole("button", { name: "Return to study" }).click();
  await openExample(page, "escape", "Douady's rabbit");
  await page
    .getByRole("dialog", { name: "Mandelbrot and Julia sets" })
    .getByRole("button", { name: "Make physical…" })
    .click();
  w = workshop(page);
  await expect(note(w)).toHaveCount(0);
  // 8,192 samples across at 9 bytes each: about 640 MiB.
  await field(w, "Samples across").selectOption("8192");
  await expect(note(w)).toHaveText(
    "This relief needs about 640 MiB of memory to prepare; a phone may close the page first.",
  );
});
