import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { presetStudy, type PlanarStudy } from "../web/planar-link";
import { presets } from "../web/presets";
import { openingBands } from "../web/relief/colors";
import {
  askedLevels,
  fieldProblem,
  levelShape,
  levelText,
  openingField,
  saddleNote,
  settledField,
  type FieldReport,
  type FieldSetting,
  type FieldSource,
} from "../web/relief/field";
import {
  defaultRelief,
  reliefRequest,
  studyRelief,
  type ReliefPhysical,
} from "../web/relief/model";
import { writeStudyLink } from "../web/study-link";
import { wireStudy } from "./study-link-wire";
import { readModel, unzip } from "./threemf";

// An implicit field's levels on a plaque (#785): the way in from the notebook and
// back, both forms and both ways up, the contact at Cassini's saddle, a pole that
// cannot be filled and what is offered instead, the two files, and what a link
// carries. The levels, contacts and solids are engine/level_field_test.go's and
// physical/implicit_test.go's.

const preset = (title: string) =>
  presetStudy(presets.findIndex((p) => p.title === title));
const cassini = () => preset("Cassini ovals & the lemniscate");
const relief = (page: Page) =>
  page.getByRole("dialog", { name: "A printable relief" });
const field = (d: Locator, label: string) =>
  d.getByLabel(label, { exact: true });
const errorOf = (page: Page, d: Locator, label: string) =>
  d
    .locator(".field", { has: page.getByLabel(label, { exact: true }) })
    .locator(".field-error");
const followed = (d: Locator) => d.getByTestId("followed-member");
const verdict = (d: Locator) => d.locator(".lace-workshop-verdict");
const passes = "Validated: every required check passes.";
async function prepared(d: Locator) {
  await expect(d.locator(".lace-workshop-view")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 90_000 },
  );
  await expect(
    d.locator(".lace-workshop-controls").getByRole("status"),
  ).toContainText("Prepared");
  return d.getByRole("region", { name: "Solid report" });
}
const watch = (page: Page) =>
  page.addInitScript(() => {
    const seen: unknown[] = ((window as any).__reliefs = []);
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (m: any, ...rest: any[]) {
      if (m?.planarSolid) seen.push(structuredClone(m.planarSolid));
      return (post as any).call(this, m, ...rest);
    };
  });
const requests = (page: Page) =>
  page.evaluate(() => (window as any).__reliefs as any[]);
const save = async (page: Page, d: Locator, name: RegExp) => {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    d.getByRole("button", { name }).click(),
  ]);
  return readFileSync(await download.path());
};
const link = async (page: Page, study: PlanarStudy) =>
  page.goto(`/?study=2d#s=${await writeStudyLink("2d", study)}`);
const enter = async (page: Page) => {
  const b = page.getByRole("button", { name: "Make physical…" });
  await expect(b).toBeEnabled({ timeout: 30_000 });
  await b.click();
  return relief(page);
};

test("a Cassini study's levels open as islands, name the contact at its saddle, turn over, and leave the study as it was", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await watch(page);
  const study = cassini();
  await link(page, study);
  const d = await enter(page);
  const report = await prepared(d);
  await expect(verdict(d)).toHaveText(passes);
  // The levels as the study draws them, its own among them.
  const first = (await requests(page)).at(-1);
  expect(first.source.kind).toBe("field");
  expect(first.source.studies).toHaveLength(1);
  expect(first.source.studies[0].config.curve.implicit).toEqual(
    study.config.curve.implicit,
  );
  expect(first.field.levels).toHaveLength(10);
  for (const [k, v] of [0.2, 0.5, 0.8, 1, 1.1, 1.4, 1.7, 2, 2.3, 2.6].entries())
    expect(first.field.levels[k]).toBeCloseTo(v, 12);
  expect(first.field).toMatchObject({
    form: "filled",
    order: "down",
    heights: "value",
    high: 9.2,
  });
  expect(first.design).not.toHaveProperty("simplify");
  for (const gone of ["Treatment", "Lines", "Face down", "Riser profile"])
    await expect(field(d, gone)).toHaveCount(0);
  await expect(report).toContainText(
    "10 levels, from F = 0.2 at 10.8 mm to F = 2.6 at 2.8 mm, in proportion to F.",
  );
  await expect(d.getByTestId("field-note")).toHaveText(
    "Lines join or part at F = 1, at (0, 0).",
  );
  // Two islands below the saddle's level, touching at it, and one past it.
  const at = async (k: number) => {
    await d.getByLabel("Follow a level").fill(String(k));
    return followed(d);
  };
  await expect(await at(3)).toHaveText(
    /^Level 3 of 10, F = 0\.8, stands 8\.8 mm high: two islands\.$/,
  );
  await expect(await at(4)).toHaveText(
    /^Level 4 of 10, F = 1, stands 8\.2 mm high: two islands touching at one point, \(0, 0\)\. The contact has no width: F has a saddle there\. The tips stop within 0\.5 mm of it\.$/,
  );
  await expect(await at(5)).toHaveText(/F = 1\.1, stands .*: one island\.$/);
  await d.getByRole("button", { name: "From above" }).click();
  await expect(d.locator(".garden-legend")).toContainText("Contact (ring)");
  await d.getByRole("button", { name: "Tilted" }).click();

  // Turned over, the same levels are hollows at the other heights.
  await expect(d.getByTestId("climb-ends")).toHaveText(
    "Lower values of F stand high, and higher ones low.",
  );
  await d.getByRole("button", { name: "Reverse the climb" }).click();
  await expect(d.getByTestId("climb-ends")).toContainText("Preparing…");
  await prepared(d);
  await expect(verdict(d)).toHaveText(passes);
  const turned = (await requests(page)).at(-1);
  expect(turned).toEqual({
    ...first,
    field: { ...first.field, order: "up" },
  });
  await expect(followed(d)).toHaveText(
    /^Level 5 of 10, F = 1\.1, .*: one hollow\.$/,
  );

  // Back to the study, whose drawing and view never changed; the settings wait.
  await field(d, "Levels in the family").fill("5");
  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(d).toHaveCount(0);
  const entry = page.getByRole("button", { name: "Make physical…" });
  await expect(entry).toBeFocused();
  await expect(field(page.locator("body"), "Level count")).toHaveValue("9");
  await entry.click();
  await expect(field(relief(page), "Levels in the family")).toHaveValue("5");
});

test("a pole opens as lines, cannot be filled, and one press brings the lines back", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await watch(page);
  await link(page, preset("Circles through two points"));
  const d = await enter(page);
  await prepared(d);
  await expect(field(d, "Form")).toHaveValue("ridges");
  await expect(d.getByTestId("field-note")).toContainText(
    /^F jumps past −2 without reaching it, as at a pole, .* from the center\. Raised lines show the levels; they cannot be filled\./,
  );
  await d.getByRole("button", { name: "From above" }).click();
  await expect(d.locator(".garden-legend")).toContainText("Break in F (cross)");
  await field(d, "Form").selectOption("filled");
  await d.getByRole("button", { name: /^Prepare/ }).click();
  await expect(errorOf(page, d, "Form")).toHaveText(
    /^F jumps past −2 without reaching it, as at a pole, .* Filled, a terrace would end there at no level's edge\.$/,
    { timeout: 60_000 },
  );
  const offer = d.getByRole("group", { name: "What would work" });
  await offer.getByRole("button").click();
  await expect(offer).toHaveCount(0);
  await prepared(d);
  await expect(verdict(d)).toHaveText(passes);
  expect((await requests(page)).at(-1).field.form).toBe("ridges");
});

test("which levels stand is chosen here, a family needs its fields, and a canceled preparation can be asked again", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await watch(page);
  await link(page, cassini());
  const d = await enter(page);
  await d.getByRole("button", { name: "Cancel" }).click();
  await expect(
    d.locator(".lace-workshop-controls").getByRole("status"),
  ).toHaveText("Canceled; nothing was prepared.");
  await field(d, "Levels to").fill("0.2");
  await expect(errorOf(page, d, "Levels to")).toHaveText(
    "The last level must differ from the first.",
  );
  await field(d, "Levels to").fill("2.6");
  await field(d, "Levels in the family").fill("1");
  await expect(errorOf(page, d, "Levels in the family")).toHaveText(
    "Levels must be a whole number, 2–64.",
  );
  // The study's level alone is one height, and needs no family.
  await field(d, "Levels").selectOption("own");
  for (const gone of [
    "Levels from",
    "Heights",
    "High rise (mm)",
    "Assign filaments",
  ])
    await expect(field(d, gone)).toHaveCount(0);
  await field(d, "Grid step (mm)").fill("0.4");
  await d.getByRole("button", { name: /^Prepare/ }).click();
  const report = await prepared(d);
  await expect(verdict(d)).toHaveText(passes);
  const asked = (await requests(page)).at(-1);
  expect(asked.field.levels).toEqual([1]);
  expect(asked).not.toHaveProperty("colors");
  await expect(report).toContainText("Level F = 1 stands at 2.8 mm.");
  await expect(
    d.getByRole("button", { name: "Reverse the climb" }),
  ).toHaveCount(0);
});

test("the example opens in its filaments and saves both files", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page
    .getByRole("dialog", { name: "Notebook examples" })
    .locator('[data-example-title="Where Two Islands Meet"]')
    .click();
  const d = relief(page);
  await prepared(d);
  await expect(verdict(d)).toHaveText(passes);
  // One filament holds both foci below the saddle, and another each island from
  // it up.
  await expect(
    d.getByRole("list", { name: "Each color change" }).locator("li").nth(2),
  ).toHaveText(/change to filament 3 for landings 4–6\.$/);
  const model = readModel(await save(page, d, /^Save 3MF/));
  expect(model.bodies).toBe(1);
  for (const [k, v] of [120, 120, 14.8].entries())
    expect(Math.abs(model.size[k] - v)).toBeLessThan(0.01);
  expect(model.settings.source.kind).toBe("field");
  expect(model.settings.field.levels).toHaveLength(7);
  const { levels, contacts } = model.source.field;
  expect(levels.map((l: { islands: number }) => l.islands)).toEqual([
    2, 2, 2, 2, 1, 1, 1,
  ]);
  expect(contacts).toHaveLength(1);
  const project = await save(page, d, /^Save for Bambu Studio/);
  expect(
    [
      ...unzip(project)
        .get("Metadata/model_settings.config")!
        .toString("utf8")
        .matchAll(
          /<part[^>]*>\s*<metadata key="name" value="([^"]+)"\/>\s*<metadata key="extruder" value="(\d+)"/g,
        ),
    ].map((m) => [m[1], m[2]]),
  ).toEqual([
    ["Floor", "1"],
    ["Band 1", "2"],
    ["Band 2", "3"],
    ["Band 3", "4"],
  ]);
});

test("a link carries the levels' settings, and one without them opens as the study draws", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text: string) => ((window as any).copied = text),
      },
    }),
  );
  const setting: FieldSetting = {
    ...openingField(cassini().config, undefined, true),
    which: "family",
    from: 0.5,
    to: 1.5,
    count: 3,
    order: "up",
    heights: "steps",
  };
  setting.colors = openingBands(3);
  const physical: ReliefPhysical = {
    ...defaultRelief("field"),
    grid: 0.4,
    field: setting,
  };
  await watch(page);
  await link(page, { ...cassini(), physical: { ...physical, open: true } });
  const d = relief(page);
  await prepared(d);
  expect((await requests(page)).at(-1).field.levels).toEqual([0.5, 1, 1.5]);
  await d.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).copied))
    .toBeTruthy();
  const saved = wireStudy(
    new URL(await page.evaluate(() => (window as any).copied)).hash.slice(3),
  );
  expect(saved.physical).toEqual({ ...physical, open: true });
  expect(saved.config.curve.implicit).toEqual(cassini().config.curve.implicit);

  const { field: _, ...without } = physical;
  await page.goto("about:blank");
  await link(page, { ...cassini(), physical: { ...without, open: true } });
  await prepared(relief(page));
  expect((await requests(page)).at(-1).field).toMatchObject({
    form: "ridges",
    order: "down",
  });
});

const sourceOf = (study: PlanarStudy) =>
  studyRelief(study, "study") as FieldSource;

test("levels are worked out as the study's are, each once, with both ends exact", () => {
  const f = openingField(cassini().config, undefined, true);
  expect(f).toMatchObject({ form: "filled", which: "both", count: 9 });
  expect(f.colors).toEqual(openingBands(10));
  expect(askedLevels(1, { ...f, which: "own" })).toEqual([1]);
  const family = askedLevels(1, { ...f, which: "family" });
  expect([family.length, family[0], family.at(-1)]).toEqual([9, 0.2, 2.6]);
  // Falling, or through the study's own level to within rounding.
  expect(
    askedLevels(1, { ...f, which: "both", from: 2.6, to: 0.2 }),
  ).toHaveLength(10);
  const through = askedLevels(1, { ...f, from: 0.1, to: 1.9, count: 7 });
  expect(through).toHaveLength(7);
  expect(through[3]).toBe(1);
  for (let k = 1; k < through.length; k++)
    expect(through[k]).toBeGreaterThan(through[k - 1]);
});

test("a study opens by what its drawing holds", () => {
  // Open contours, or a break in F, stand as lines; so does one level.
  expect(openingField(cassini().config, undefined, false).form).toBe("ridges");
  const pool = preset("Two modes trading places");
  const one = openingField(pool.config, pool.family, true);
  expect(one).toMatchObject({ form: "ridges", which: "own" });
  expect(one).not.toHaveProperty("colors");
  // An overlay that sweeps the level gives its own members.
  const foci = preset("Contours around two foci");
  expect(openingField(foci.config, foci.family, true)).toMatchObject({
    form: "filled",
    which: "family",
    from: 0.15,
    to: 2.6,
    count: 8,
  });
  expect(sourceOf(foci).kind).toBe("field");
  // Settings kept from a curve ask nothing of a field, nor a field's of a curve.
  const kept = { ...defaultRelief("field"), field: one };
  const curve = studyRelief(presetStudy(0), "curve")!;
  expect(
    reliefRequest(curve as Exclude<typeof curve, { kind: "fractal" }>, kept),
  ).not.toHaveProperty("field");
  const climbed = reliefRequest(sourceOf(cassini()), {
    ...kept,
    treatment: "recessed",
    faceDown: true,
    roles: ["curve"],
    climb: { high: 9 },
  });
  expect(climbed).not.toHaveProperty("climb");
  expect(climbed).not.toHaveProperty("roles");
  expect(climbed.design).toMatchObject({ treatment: "raised" });
  expect(climbed.design).not.toHaveProperty("faceDown");
});

test("a setting's problems are named, and what a hidden field left behind is settled", () => {
  const source = sourceOf(cassini());
  const f = openingField(cassini().config, undefined, true);
  for (const [change, at] of [
    [{ from: NaN }, "field.from"],
    [{ to: Infinity }, "field.to"],
    [{ count: 1 }, "field.count"],
    [{ count: 2.5 }, "field.count"],
    [{ count: 65 }, "field.count"],
    [{ to: f.from }, "field.to"],
    [{ high: NaN }, "field.high"],
    [{ form: "ridges", riser: "foot", chamfer: 1.5 }, "field.chamfer"],
  ] as [Partial<FieldSetting>, string][])
    expect(fieldProblem(source, { ...f, ...change })?.field).toBe(at);
  expect(fieldProblem(source, f)).toBeUndefined();
  const own: FieldSetting = {
    ...f,
    which: "own",
    from: NaN,
    count: NaN,
    high: NaN,
    form: "ridges",
    riser: "foot",
    chamfer: 0.5,
  };
  expect(fieldProblem(source, own)).toBeUndefined();
  const settled = settledField(source, {
    ...defaultRelief("field"),
    field: own,
  }).field!;
  expect(settled).toMatchObject({ from: 0.2, to: 2.6, count: 9, high: 9.2 });
  expect(settled).not.toHaveProperty("chamfer");
  const whole = { ...defaultRelief("field"), field: f };
  expect(settledField(source, whole)).toBe(whole);
});

test("a level is described by what it is on the plaque", () => {
  const level = {
    level: -2,
    top: 4.4,
    layer: 22,
    reached: true,
    islands: 1,
    hollows: 1,
    open: 0,
    cells: 160,
    settled: true,
  };
  const f: FieldReport = {
    form: "filled",
    order: "down",
    heights: "value",
    fillable: true,
    levels: [
      level,
      { ...level, level: -1, islands: 0, hollows: 0, open: 3 },
      { ...level, level: 0, islands: 4, hollows: 0, contacts: [0, 1, 2, 3] },
      { ...level, level: 9, reached: false, islands: 0, hollows: 0 },
    ],
    contacts: [0, 1, 2, 3].map((k) => ({
      x: k,
      y: 0,
      at: [k, 0] as [number, number],
      level: 2,
      arms: 4,
      short: 0.4949,
    })),
    saddles: [
      { x: 1e-17, y: 2, at: [0, 60], value: -4 },
      { x: 1, y: 0, at: [30, 0], value: 3.0000000001 },
      { x: -1, y: 0, at: [-30, 0], value: 3 },
    ],
  };
  expect(f.levels.map((_, i) => levelShape(f, i))).toEqual([
    "one island and one hollow",
    "three lines that the disk cuts",
    "four islands touching at four points",
    "never reached here",
  ]);
  expect(levelShape({ ...f, form: "ridges" }, 0)).toBe("two closed loops");
  const member = {
    value: 9,
    top: 4.4,
    drawn: true,
    trace: [0, 0] as [number, number],
  };
  expect(levelText(f, { ...member, index: 3, shown: 0 })).toBe(
    "Level 4 of 4, F = 9, is never reached here. Its step, 4.4 mm high, stays empty.",
  );
  expect(
    levelText({ ...f, form: "ridges" }, { ...member, index: 0, shown: 0.75 }),
  ).toBe(
    "Level 1 of 4, F = −2, stands 4.4 mm high: two closed loops. Higher levels cover 25% of it.",
  );
  expect(saddleNote(f)).toBe(
    "Lines join or part at F = −4, at (0, 2) and F = 3, at two points.",
  );
  expect(saddleNote({ ...f, saddles: undefined })).toBe("");
});
