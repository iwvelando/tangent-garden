import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { plotPalette } from "../web/palette";
import { filamentInk, mix } from "../web/plaque-view";
import { planarStudy, presetStudy } from "../web/planar-link";
import { climbColors, settledClimb } from "../web/relief/climb";
import {
  askedColors,
  colorsProblem,
  filamentNames,
  openingBands,
  openingColors,
  usedFilaments,
  type ColorsReport,
  type StepColors,
} from "../web/relief/colors";
import { defaultRelief, type ReliefPhysical } from "../web/relief/model";
import { readStudyLink, writeStudyLink } from "../web/study-link";
import { wireStudy } from "./study-link-wire";
import { readModel, unzip } from "./threemf";

// A climb's landings in bands of filament (#770): the controls, the print
// shown layer by layer in both views, the change list, and the two files.
// The layers themselves are physical/bands_test.go's.

const relief = (page: Page) =>
  page.getByRole("dialog", { name: "A printable relief" });
const field = (d: Locator, label: string) =>
  d.getByLabel(label, { exact: true });
const tilted = (d: Locator) => d.locator("canvas#relief-artwork");
const flat = (d: Locator) => d.locator(".lace-workshop-canvas");
const prepares = (d: Locator) =>
  d.getByRole("button", { name: /^Prepare (solid|again)$/ });
const bambu = (d: Locator) =>
  d.getByRole("button", { name: /^Save for Bambu Studio/ });
const changes = (d: Locator) =>
  d.getByRole("list", { name: "Each color change" }).locator("li");

async function prepared(d: Locator) {
  await expect(d.locator(".lace-workshop-view")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 90_000 },
  );
  await expect(d.getByRole("status")).toContainText("Prepared");
}
async function prepare(d: Locator) {
  await prepares(d).click();
  await prepared(d);
}
const small = (
  colors?: StepColors,
  more: Partial<ReliefPhysical> = {},
): ReliefPhysical => ({
  ...defaultRelief("curve"),
  simplify: true,
  roles: ["curve", "construction", "construction-lines"],
  climb: { high: 9.2, levels: 6, ...(colors && { colors }) },
  ...more,
});
async function open(page: Page, physical: ReliefPhysical) {
  await page.goto(
    `/?study=2d#s=${await writeStudyLink("2d", { ...presetStudy(0), physical: { ...physical, open: true } })}`,
  );
  const d = relief(page);
  await prepared(d);
  return d;
}
const rgb = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const near = (a: number[], b: number[]) =>
  Math.max(...a.map((v, i) => Math.abs(v - b[i])));
// The share of a canvas drawn in each ink, exactly.
const shares = (canvas: Locator, inks: string[]) =>
  canvas.evaluate((c: HTMLCanvasElement, inks) => {
    const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    const n = inks.map(() => 0);
    for (let i = 0; i < d.length; i += 4)
      inks.forEach((k, j) => {
        if (d[i] === k[0] && d[i + 1] === k[1] && d[i + 2] === k[2]) n[j]++;
      });
    return n.map((v) => v / (d.length / 4));
  }, inks.map(rgb));
// The share of a tilted canvas nearest each ink under the lamp, by hue, since
// the light changes only how bright an ink is.
const hues = (canvas: Locator, inks: string[]) =>
  canvas.evaluate((c: HTMLCanvasElement, inks) => {
    const o = document.createElement("canvas");
    o.width = c.width;
    o.height = c.height;
    const g = o.getContext("2d")!;
    g.drawImage(c, 0, 0);
    const px = g.getImageData(0, 0, o.width, o.height).data;
    const unit = (v: number[]) => {
      const n = Math.hypot(...v) || 1;
      return v.map((x) => x / n);
    };
    const hues = inks.map(unit);
    const n = inks.map(() => 0);
    for (let i = 0; i < px.length; i += 4) {
      const u = unit([px[i], px[i + 1], px[i + 2]]);
      hues.forEach((h, k) => {
        if (Math.hypot(...h.map((v, j) => v - u[j])) < 0.012) n[k]++;
      });
    }
    return n.map((v) => v / (px.length / 4));
  }, inks.map(rgb));
async function saved(page: Page, button: Locator) {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    button.click(),
  ]);
  return {
    name: download.suggestedFilename(),
    data: readFileSync(await download.path()),
  };
}

test("a ground and three bands open over any number of landings, and a request says only what applies", () => {
  const from = (n: number) => openingBands(n).bands!.map((b) => b.from);
  expect(from(6)).toEqual([1, 4, 6]);
  expect(from(12)).toEqual([1, 7, 11]);
  expect(from(2)).toEqual([1, 2]);
  expect(from(NaN)).toEqual([1, 2]);
  // A count left blank opens a cycle that a usable count can prepare.
  expect(openingColors(NaN)).toEqual({ filaments: 2, base: true });
  expect(openingColors(6)).toEqual({ filaments: 3, base: true });
  for (let n = 2; n <= 1000; n++)
    expect(colorsProblem(openingBands(n), n, "landing")).toBeUndefined();
  const c = openingBands(6);
  expect(usedFilaments(c)).toEqual([1, 2, 3, 4]);
  expect(askedColors(c, 0)).toEqual({ bands: c.bands, frame: "layer" });
  // A climb without landings, or a study without a climb, sends none.
  const curve = { kind: "curve", name: "x", studies: [] } as never;
  expect(climbColors(curve, small(c))).toEqual(c);
  const smooth = small(c);
  delete smooth.climb!.levels;
  expect(climbColors(curve, smooth)).toBeUndefined();
  expect(
    climbColors(curve, small(c, { treatment: "recessed" })),
  ).toBeUndefined();
  // Bands left unusable where no line rises return to the opening ones.
  const broken = small(
    {
      ...c,
      bands: [
        { from: 1, filament: 2 },
        { from: NaN, filament: 3 },
      ],
    },
    { treatment: "recessed" },
  );
  expect(settledClimb(curve, broken).climb!.colors).toEqual(c);
});

test("a link carries the bands, older links have none, and a damaged one is refused by its field", async () => {
  const read = async (colors: unknown) => {
    const link = await writeStudyLink("2d", {
      ...presetStudy(0),
      physical: small(colors as StepColors),
    });
    return planarStudy((await readStudyLink(link)).study).physical!.climb;
  };
  const bands = [
    { from: 1, filament: 4 },
    { from: 5, filament: 2 },
  ];
  const c = { floor: 3, frame: "layer", bands };
  expect(await read(c)).toEqual({
    high: 9.2,
    levels: 6,
    colors: c,
  });
  expect(await read(undefined)).toEqual({
    high: 9.2,
    levels: 6,
  });
  for (const [damaged, at] of [
    [{ floor: 1 }, "filaments"],
    [{ bands: [] }, "bands"],
    [{ bands, filaments: 3 }, "bands"],
    [{ bands, floor: 33 }, "floor"],
    [{ bands, floor: 1.5 }, "floor"],
    [{ bands, frame: "own" }, "frame"],
    [{ bands: [{ from: 2, filament: 1 }] }, "bands.0.from"],
    [{ bands: [bands[0], { from: 1, filament: 1 }] }, "bands.1.from"],
    [{ bands: [bands[0], { from: 2.5, filament: 1 }] }, "bands.1.from"],
    [{ bands: [{ from: 1, filament: 0 }] }, "bands[0].filament"],
    [{ filaments: 3, floor: 2 }, "floor"],
  ] as const)
    await expect(read(damaged), at).rejects.toThrow(
      `physical.climb.colors.${at}`,
    );
});

test("the crown's landings open as a ground and three bands with three changes, in a file of their own", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const d = await open(page, small());
  const assign = d.getByRole("checkbox", { name: "Assign filaments" });
  await expect(assign).not.toBeChecked();
  await expect(bambu(d)).toHaveCount(0);
  await expect(d.getByLabel("Print to layer")).toHaveCount(0);
  const plain = await saved(
    page,
    d.getByRole("button", { name: "Save 3MF ↓" }),
  );
  await assign.check();
  await expect(field(d, "Coloring")).toHaveValue("bands");
  await expect(field(d, "Frame")).toHaveValue("layer");
  await expect(field(d, "Floor filament")).toHaveValue("1");
  await expect(field(d, "Band 1 filament")).toHaveValue("2");
  await expect(field(d, "Band 2 starts at")).toHaveValue("4");
  await expect(field(d, "Band 3 starts at")).toHaveValue("6");
  await expect(bambu(d)).toBeDisabled();
  await prepare(d);
  await expect(changes(d)).toHaveText([
    "Start with filament 1 for the floor, layers 1–8.",
    "Before layer 9, at 1.6 mm, change to filament 2 for landings 1–3 and the frame.",
    "Before layer 31, at 6 mm, change to filament 3 for landings 4–5.",
    "Before layer 47, at 9.2 mm, change to filament 4 for landing 6.",
  ]);
  await expect(d.getByTestId("color-plan")).toContainText(
    "0.2 mm layers after a first of 0.2 mm",
  );
  await expect(d.getByTestId("color-within")).toHaveCount(0);
  const report = d.getByRole("region", { name: "Solid report" });
  await expect(
    report.locator("li", { hasText: "Colors on whole layers" }),
  ).toContainText("each filament starts between two layers");
  await expect(d.locator(".legend")).toContainText("2: frame, landings 1–3");

  // The portable file is the one from before; the other holds the parts.
  const same = await saved(page, d.getByRole("button", { name: "Save 3MF ↓" }));
  expect(same.data.equals(plain.data)).toBe(true);
  const file = await saved(page, bambu(d));
  expect(file.name).toMatch(/-filaments\.3mf$/);
  expect(readModel(file.data).settings.colors).toEqual(openingBands(6));
  const config = unzip(file.data)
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
    ["normal_part", "Band 1", 2],
    ["normal_part", "Band 2", 3],
    ["normal_part", "Band 3", 4],
  ]);
});

test("the print stops at any layer, in that layer's filament, in both views", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const d = await open(page, small(openingBands(6)));
  const slide = d.getByLabel("Print to layer");
  const note = d.getByTestId("layer-note");
  await expect(slide).toHaveValue("54");
  await expect(note).toHaveText(
    "54 layers, with 3 filament changes between them. Move the slider to stop the print at a layer.",
  );
  const p = plotPalette(false);
  const inks = [1, 2, 3, 4].map((f) => filamentInk(p, f));
  const seen = () => hues(tilted(d), inks);
  const frame = await tilted(d).boundingBox();
  const all = await seen();
  for (const v of all) expect(v).toBeGreaterThan(0.02);
  // Where two inks meet a few pixels mix toward a third: 0.24% at most here,
  // measured with no layer of it printed, against 2.9% for the least of the
  // four. Not printed is under a tenth of that filament's share.
  const absent = (now: number[], k: number) =>
    expect(now[k], `filament ${k + 1}`).toBeLessThan(0.1 * all[k]);
  await slide.fill("46");
  await expect(note).toHaveText(
    "Layer 46 of 54 ends 9.2 mm high, in filament 3.",
  );
  absent(await seen(), 3);
  await slide.fill("47");
  await expect(note).toHaveText(
    "Layer 47 of 54 ends 9.4 mm high, in filament 4. Filament 3 ends below it.",
  );
  expect((await seen())[3]).toBeGreaterThan(0.4 * all[3]);
  await slide.fill("30");
  const low = await seen();
  expect(low[1]).toBeGreaterThan(all[1]);
  absent(low, 2);
  absent(low, 3);
  await slide.fill("8");
  const ground = await seen();
  expect(ground[0]).toBeGreaterThan(all[0]);
  for (const k of [1, 2, 3]) absent(ground, k);
  expect(await tilted(d).boundingBox()).toEqual(frame);

  // From above the same layer shows, and each filament only from its change.
  await d.getByRole("button", { name: "From above" }).click();
  await expect(slide).toHaveValue("8");
  for (const [layer, last] of [
    [8, 0],
    [9, 1],
    [30, 1],
    [31, 2],
    [46, 2],
    [47, 3],
    [54, 3],
  ]) {
    await slide.fill(String(layer));
    const drawn = await shares(flat(d), inks);
    drawn.forEach((v, k) =>
      k <= last
        ? expect(v, `layer ${layer}, filament ${k + 1}`).toBeGreaterThan(0.001)
        : // A stray blended pixel aside.
          expect(v, `layer ${layer}, filament ${k + 1}`).toBeLessThan(1e-4),
    );
  }
  // One landing alone keeps its filament.
  await d.getByLabel("Show a landing").fill("6");
  const alone = await shares(flat(d), inks);
  expect(alone[3]).toBeGreaterThan(0.001);
  expect(Math.max(alone[1], alone[2])).toBeLessThan(1e-4);
});

// Sloped steps (#948): landing 3 ends on layer 30, and the slope up to landing 4
// starts in the next filament on layer 31. Where a slope runs past a landing the
// change falls partway up it, which the plan says, with a way round it.
test("a change crossing a slope is shown and named, and a foot avoids it", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const sloped = (colors?: StepColors) =>
    small(colors, {
      climb: {
        high: 9.2,
        levels: 6,
        riser: "slope",
        ...(colors && { colors }),
      },
    });
  const d = await open(page, sloped());
  const plain = await saved(
    page,
    d.getByRole("button", { name: "Save 3MF ↓" }),
  );
  await d.getByRole("checkbox", { name: "Assign filaments" }).check();
  await prepare(d);
  const same = await saved(page, d.getByRole("button", { name: "Save 3MF ↓" }));
  expect(same.data.equals(plain.data)).toBe(true);
  await expect(changes(d)).toHaveText([
    "Start with filament 1 for the floor, layers 1–8.",
    "Before layer 9, at 1.6 mm, change to filament 2 for landings 1–3 and the frame.",
    /^Before layer 31, at 6 mm, change to filament 3 for landings 4–5\. It crosses \d+(\.\d)? mm of slopes\.$/,
    /^Before layer 47, at 9\.2 mm, change to filament 4 for landing 6\. It crosses \d+ mm of slopes\.$/,
  ]);
  await expect(d.getByTestId("color-slopes")).toContainText(
    "2 changes fall partway up slopes that run past a landing, so those faces show two filaments. Each layer still prints in one. A band that starts at landing 2 crosses none.",
  );
  // The first layer above landing 3 is sloped all round it, in filament 3, and
  // no layer below shows it.
  const p = plotPalette(false);
  const inks = [1, 2, 3, 4].map((f) => filamentInk(p, f));
  const slide = d.getByLabel("Print to layer");
  await slide.fill("30");
  const before = await hues(tilted(d), inks);
  const frame = await tilted(d).boundingBox();
  await slide.fill("31");
  const after = await hues(tilted(d), inks);
  expect(after[2]).toBeGreaterThan(before[2] + 0.02);
  expect(await tilted(d).boundingBox()).toEqual(frame);
  await d.getByRole("button", { name: "From above" }).click();
  // Its slopes are paler than its flats, and drawn as far as they are printed.
  const pale = inks.map((k) => mix(k, p.bg, 0.72));
  await slide.fill("30");
  expect((await shares(flat(d), pale))[2]).toBeLessThan(1e-4);
  await slide.fill("31");
  expect((await shares(flat(d), pale))[2]).toBeGreaterThan(0.001);
  await slide.fill("54");
  for (const v of (await shares(flat(d), pale)).slice(1))
    expect(v).toBeGreaterThan(0.001);

  await d.getByRole("button", { name: "Use a foot chamfer" }).click();
  await expect(field(d, "Riser profile")).toHaveValue("foot");
  await expect(field(d, "Chamfer (layers)")).toHaveValue("2");
  await prepare(d);
  await expect(d.getByTestId("color-slopes")).toHaveCount(0);
  await expect(changes(d)).toHaveText([
    "Start with filament 1 for the floor, layers 1–8.",
    "Before layer 9, at 1.6 mm, change to filament 2 for landings 1–3 and the frame.",
    "Before layer 31, at 6 mm, change to filament 3 for landings 4–5.",
    "Before layer 47, at 9.2 mm, change to filament 4 for landing 6.",
  ]);
});

// A floor of 1.65 mm ends a quarter of the way into the ninth 0.2 mm layer. A
// slicer reads that layer at its middle, above the floor, so the floor ends
// on the eighth and prints in its own filament alone.
test("a floor ending inside a layer keeps its own filament in both views", async ({
  page,
}) => {
  const d = await open(page, small(openingBands(6), { floor: 1.65 }));
  await expect(changes(d).nth(1)).toContainText("Before layer 9, at 1.6 mm");
  const inks = [1, 2, 3, 4].map((f) => filamentInk(plotPalette(false), f));
  for (const v of await hues(tilted(d), inks)) expect(v).toBeGreaterThan(0.02);
  await d.getByRole("button", { name: "From above" }).click();
  for (const v of await shares(flat(d), inks)) expect(v).toBeGreaterThan(0.001);
});

test("bands take any filaments, and the frame in the floor's is counted and shown", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const d = await open(page, small(openingBands(6)));
  // Two neighbors in one filament, a reordered crest and a fourth band.
  await field(d, "Band 2 filament").selectOption("2");
  await field(d, "Band 3 filament").selectOption("1");
  const add = d.getByRole("button", { name: "Add a band" });
  await expect(add).toBeDisabled();
  await field(d, "Band 3 starts at").fill("5");
  await add.click();
  await expect(field(d, "Band 4 starts at")).toHaveValue("6");
  await expect(field(d, "Band 4 filament")).toHaveValue("3");
  await field(d, "Frame").selectOption("floor");
  await prepare(d);
  await expect(changes(d)).toHaveText([
    "Start with filament 1 for the floor, layers 1–8.",
    "Before layer 9, at 1.6 mm, change to filament 2 for landings 1–4.",
    "Before layer 39, at 7.6 mm, change to filament 1 for landing 5.",
    "Before layer 47, at 9.2 mm, change to filament 3 for landing 6.",
  ]);
  await expect(d.getByTestId("color-within")).toHaveText(
    "The frame prints in filament 1 beside filament 2 on layers 9–14, so each of those layers holds a change: 9 in all, against 3 with the frame in its own layers' filament. Only the Bambu Studio file can make them.",
  );
  await d.getByLabel("Print to layer").fill("10");
  await expect(d.getByTestId("layer-note")).toHaveText(
    "Layer 10 of 54 ends 2 mm high, in filament 2, with the frame in 1.",
  );
  await d.getByRole("button", { name: "From above" }).click();
  // The frame, at the plaque's edge, in the floor's ink.
  const at = await flat(d).evaluate((c: HTMLCanvasElement) => {
    const k = (c.width / 2 - 8) / 60;
    return [
      ...c
        .getContext("2d")!
        .getImageData(c.width / 2, c.height / 2 - 59 * k, 1, 1).data,
    ].slice(0, 3);
  });
  expect(near(at, rgb(filamentInk(plotPalette(false), 1)))).toBeLessThan(8);
  const file = await saved(page, bambu(d));
  const xml = unzip(file.data).get("3D/3dmodel.model")!.toString("utf8");
  expect(xml).toContain('type="other" name="Frame"');

  // A band past the last landing prints nothing, and says so.
  await field(d, "Landings").fill("5");
  await prepare(d);
  await expect(d.getByTestId("color-plan")).toContainText(
    "Band 4 has no landing to print, so it changes nothing.",
  );
  // An unusable start holds the solid back under its own control.
  for (const bad of ["", "2.5", "4"]) {
    await field(d, "Band 3 starts at").fill(bad);
    await expect(field(d, "Band 3 starts at")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await expect(d.getByRole("alert")).toHaveText(
      "Band 3 starts at a whole landing above 4, where band 2 does.",
    );
    await expect(prepares(d)).toBeDisabled();
  }
  await d.getByRole("button", { name: "Remove the top band" }).click();
  await d.getByRole("button", { name: "Remove the top band" }).click();
  await expect(d.getByRole("alert")).toHaveCount(0);
  await expect(prepares(d)).toBeEnabled();
});

test("cycling is there too, and smooth slopes and the link keep the bands", async ({
  page,
}) => {
  test.setTimeout(150_000);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const d = await open(page, small(openingBands(6)));
  await field(d, "Band 2 starts at").fill("3");
  // Smooth slopes have no landings to color; terraces bring them back.
  await field(d, "Climb").selectOption("smooth");
  await expect(
    d.getByRole("checkbox", { name: "Assign filaments" }),
  ).toHaveCount(0);
  await expect(bambu(d)).toHaveCount(0);
  await field(d, "Climb").selectOption("terraces");
  await expect(field(d, "Band 2 starts at")).toHaveValue("3");
  await d.getByRole("button", { name: "Copy link" }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain("#s=");
  const url = new URL(
    await page.evaluate(() => navigator.clipboard.readText()),
  );
  expect(wireStudy(url.hash.slice(3)).physical.climb.colors.bands).toEqual([
    { from: 1, filament: 2 },
    { from: 3, filament: 3 },
    { from: 6, filament: 4 },
  ]);
  await field(d, "Coloring").selectOption("cycle");
  await expect(field(d, "Filaments")).toHaveValue("3");
  await expect(field(d, "Floor and frame")).toHaveValue("floor");
  await field(d, "Floor and frame").selectOption("own");
  await field(d, "Filaments").fill("7");
  await expect(d.getByRole("alert")).toHaveText(
    "Filaments is a whole number from 2 to the number of landings, 6.",
  );
  await field(d, "Filaments").fill("3");
  await prepare(d);
  await expect(changes(d)).toHaveCount(7);
  await expect(d.getByTestId("color-within")).toContainText(
    "11 in all, against 6",
  );
  // An open rim has no frame to choose for.
  await field(d, "Rim").selectOption("open");
  await expect(
    field(d, "Floor and frame").locator('option[value="floor"]'),
  ).toHaveCount(0);
  await field(d, "Coloring").selectOption("bands");
  await expect(field(d, "Frame")).toHaveCount(0);
});

test("every slider keeps its name above its track, level with its neighbors at any width", async ({
  page,
}) => {
  const d = await open(page, small(openingBands(6)));
  const rows = () =>
    d.locator(".relief-sliders label").evaluateAll((labels) =>
      labels.map((l) => {
        const [name, track] = ["span", "input"].map((k) =>
          l.querySelector(k)!.getBoundingClientRect(),
        );
        return {
          name: l.textContent,
          above: track.top >= name.bottom - 1,
          left: Math.abs(track.left - name.left),
          past: track.right - l.getBoundingClientRect().right,
          top: track.top,
        };
      }),
    );
  for (const view of ["Tilted", "From above"]) {
    await d.getByRole("button", { name: view }).click();
    for (const [width, height] of [
      [1920, 1080],
      [1440, 1000],
      [1100, 800],
      [844, 390],
      [440, 796],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height });
      const all = await rows();
      expect(all.length).toBe(view === "Tilted" ? 5 : 2);
      for (const [i, s] of all.entries()) {
        const at = `${s.name} at ${width}`;
        expect(s.above, at).toBe(true);
        expect(s.left, at).toBeLessThan(6);
        expect(s.past, at).toBeLessThan(0.5);
        // Tracks less than a track's own height apart share a row.
        for (const o of all.slice(i + 1))
          if (Math.abs(o.top - s.top) < 24)
            expect(Math.abs(o.top - s.top), `${at}, ${o.name}`).toBeLessThan(1);
      }
    }
  }
});

test("a legend names neighbors in one filament as one run", () => {
  const run = (from: number, to: number, filament: number) => ({
    from,
    to,
    filament,
    first: 0,
    last: 0,
    top: 0,
  });
  const report = (...bands: ReturnType<typeof run>[]) =>
    ({ floorLayer: 8, floor: 1, frame: 2, bands }) as unknown as ColorsReport;
  expect(
    filamentNames(report(run(1, 3, 2), run(4, 5, 2), run(6, 6, 2)), "landing"),
  ).toEqual([
    { filament: 1, name: "floor" },
    { filament: 2, name: "frame, landings 1–6" },
  ]);
  // Apart, they stay two runs.
  expect(
    filamentNames(report(run(1, 3, 2), run(4, 5, 3), run(6, 6, 2)), "landing"),
  ).toEqual([
    { filament: 1, name: "floor" },
    { filament: 2, name: "frame, landings 1–3, landing 6" },
    { filament: 3, name: "landings 4–5" },
  ]);
});
