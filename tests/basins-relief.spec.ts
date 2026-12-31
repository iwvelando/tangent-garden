import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import {
  defaultNewton,
  newtonPresets,
  rootsAt,
  type NewtonStudy,
} from "../web/newton/study";
import { rootColor } from "../web/newton/palette";
import { presetStudy } from "../web/planar-link";
import {
  basinAlong,
  basinProblem,
  basinSection,
  basinStage,
  basinText,
  cutBasins,
  longestBasin,
  markName,
  openingBasins,
  openingCuts,
  settledBasins,
  type BasinReport,
  type BasinSetting,
} from "../web/relief/basins";
import {
  defaultRelief,
  reliefLink,
  reliefProblem,
  reliefRequest,
  type ReliefSource,
} from "../web/relief/model";
import { outcomeMap } from "../web/relief/outcomes";
import { writeStudyLink } from "../web/study-link";
import { wireStudy } from "./study-link-wire";
import { unzip } from "./threemf";

// Newton basins in relief (#790): the way in from their page and back, the two readings
// and their controls beside the drawing, where a start ends, what is refused and where,
// the files, and what a link carries. What is classified, where borders lie and how high
// each reading stands are physical/basins_test.go's.

const page2 = (page: Page) =>
  page.getByRole("dialog", { name: "Newton basins" });
const relief = (page: Page) =>
  page.getByRole("dialog", { name: "A printable relief" });
const field = (d: Locator, label: string) =>
  d.getByLabel(label, { exact: true });
const errorOf = (page: Page, d: Locator, label: string) =>
  d
    .locator(".field", { has: page.getByLabel(label, { exact: true }) })
    .locator(".field-error");
const choose = (d: Locator, group: string, name: string) =>
  d.getByRole("group", { name: group }).getByRole("button", { name });
const canvas = (d: Locator) => d.locator("#relief-artwork");
const passes = "Validated: every required check passes.";
const status = (d: Locator) =>
  d.locator(".lace-workshop-controls").getByRole("status");
async function prepared(d: Locator) {
  await expect(d.locator(".lace-workshop-view")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 60_000 },
  );
  await expect(status(d)).toContainText("Prepared");
  return d.getByRole("region", { name: "Solid report" });
}
const prepare = async (d: Locator) => {
  await d.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  return prepared(d);
};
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
const heightsOf = (file: Buffer) =>
  [
    ...new Set(
      [
        ...unzip(file)
          .get("3D/3dmodel.model")!
          .toString("utf8")
          .matchAll(/<vertex [^>]*z="([^"]+)"/g),
      ].map((m) => Math.round(Number(m[1]) * 1e4) / 1e4),
    ),
  ].sort((a, b) => a - b);
const stolen = newtonPresets.find((p) => p.title === "A stolen cycle")!.study;
const having = (
  basins: Partial<BasinSetting> = {},
  newton: NewtonStudy = defaultNewton,
  open = false,
) => ({
  ...presetStudy(0),
  newton: {
    ...newton,
    physical: {
      ...defaultRelief("newton"),
      ...(open && { open }),
      diameter: 60,
      basins: { ...openingBasins, ...basins },
    },
  },
});
const link = async (page: Page, study: object) =>
  page.goto(`/?study=2d#s=${await writeStudyLink("2d", study as never)}`);
const enter = async (page: Page) => {
  const b = page2(page).getByRole("button", { name: "Make physical…" });
  await expect(b).toBeEnabled({ timeout: 30_000 });
  await b.click();
  return relief(page);
};
const slide = (d: Locator, label: string, value: number) =>
  field(d, label).evaluate((input: HTMLInputElement, v) => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, String(v));
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, value);

test("the basins open as a relief of the study's own roots, and leave it as it was", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await watch(page);
  await link(page, { ...presetStudy(0), newton: defaultNewton });
  const d = await enter(page);
  const report = await prepared(d);
  await expect(d.locator(".lace-workshop-verdict")).toHaveText(passes);
  await expect(report).toContainText("highest where basins meet");
  const whole = (await requests(page)).find((r) => !r.basins?.draft);
  expect(whole.source).toMatchObject({
    kind: "newton",
    newton: { roots: rootsAt(defaultNewton, 0), iterations: 256 },
  });
  expect(whole.source.newton.view.span).toBeCloseTo(
    defaultNewton.camera.span,
    9,
  );
  // The reading's own settings alone.
  expect(whole.basins).toEqual({ reading: "borders", high: 5, width: 2 });
  for (const label of ["Treatment", "Line width (mm)", "Rim", "Tolerance (mm)"])
    await expect(field(d, label)).toHaveCount(0);
  await expect(d.getByTestId("basin-readout")).toContainText(/Root 3\s*\d/);
  // Steps: another drawing at once, with its own controls.
  await expect(field(d, "Full height")).toHaveCount(0);
  await choose(d, "Heights tell", "Steps to settle").click();
  await expect(canvas(d)).toHaveAttribute("data-reading", "steps");
  await expect(field(d, "Ridge width (mm)")).toHaveCount(0);
  await expect(d.getByTestId("basin-readout")).toContainText(
    /Full height at\s*\d[\d.]* steps, 1% of the plaque takes more/,
  );
  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(relief(page)).toHaveCount(0);
  const back = page2(page).getByRole("button", { name: "Make physical…" });
  await expect(back).toBeFocused();
  // The settings are kept with the study.
  await back.click();
  await expect(choose(relief(page), "Heights tell", "Steps")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("the drawing follows a slow drag of the ridge and of full height, and blinks nothing", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await link(page, having({}, defaultNewton, true));
  const d = relief(page);
  await prepared(d);
  await d.evaluate((root) => {
    const flips: string[] = ((window as any).__flips = []);
    new MutationObserver((all) =>
      all.forEach((m) => {
        const text = (m.target as HTMLElement).textContent ?? "";
        if (!/Save|Prepare|detail/.test(text)) flips.push(text);
      }),
    ).observe(root, {
      subtree: true,
      attributes: true,
      attributeFilter: ["disabled"],
    });
  });
  const drag = async (name: string, attribute: string, to: number) => {
    const slider = d.getByRole("slider", { name });
    const box = (await slider.boundingBox())!;
    const y = box.y + box.height / 2;
    const share = await slider.evaluate(
      (e: HTMLInputElement) => (+e.value - +e.min) / (+e.max - +e.min),
    );
    const x = (s: number) => box.x + 8 + s * (box.width - 16);
    await page.mouse.move(x(share), y);
    await page.mouse.down();
    const drawn = new Set<string>();
    for (let i = 1; i <= 10; i++) {
      await page.mouse.move(x(share + ((to - share) * i) / 10), y);
      await page.waitForTimeout(150);
      drawn.add((await canvas(d).getAttribute(attribute))!);
    }
    await page.mouse.up();
    expect(drawn.size, [...drawn].join()).toBeGreaterThan(3);
    await expect
      .poll(() => canvas(d).getAttribute(attribute))
      .toBe(await slider.inputValue());
  };
  await drag("Ridge width", "data-width", 0.8);
  await choose(d, "Heights tell", "Steps to settle").click();
  await expect(canvas(d)).toHaveAttribute("data-reading", "steps");
  await drag("Full height", "data-full", 0.05);
  expect(await page.evaluate(() => (window as any).__flips)).toEqual([]);
  // The field beside the settings holds the same value; what was prepared is stale.
  await expect(field(d, "Full height (steps)")).toHaveValue(
    await d.getByRole("slider", { name: "Full height" }).inputValue(),
  );
  await expect(d.getByRole("button", { name: /^Save 3MF/ })).toBeDisabled();
});

test("each reading keeps its own terraces and filaments, on whole layers", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await link(page, having({}, defaultNewton, true));
  const d = relief(page);
  await prepared(d);
  await choose(d, "Surface", "Terraced").click();
  await expect(field(d, "Terraces")).toHaveValue("2");
  await choose(d, "Heights tell", "Steps to settle").click();
  await expect(field(d, "Terraces")).toHaveValue("8");
  await expect(d.getByTestId("basin-readout")).toContainText(
    /Each terrace\s*2 steps/,
  );
  await field(d, "Terraces").fill("5");
  await choose(d, "Heights tell", "Basin borders").click();
  await expect(field(d, "Terraces")).toHaveValue("2");
  await choose(d, "Heights tell", "Steps to settle").click();
  await expect(field(d, "Terraces")).toHaveValue("5");
  await choose(d, "Surface", "Smooth").click();
  await expect(field(d, "Terraces")).toHaveCount(0);
  await choose(d, "Heights tell", "Basin borders").click();
  await choose(d, "Surface", "Terraced").click();
  await expect(d.getByTestId("landing-note")).toContainText("2 landings");
  await prepare(d);
  await expect(d.locator(".lace-workshop-verdict")).toHaveText(passes);
  expect(heightsOf(await save(page, d, /^Save 3MF ↓$/))).toEqual([
    0, 1.6, 4.2, 6.6,
  ]);
  const inked = unzip(await save(page, d, /^Save for Bambu Studio ↓$/));
  expect(inked.has("Metadata/model_settings.config")).toBe(true);
});

test("a cycle is told apart from every root, and stands where it is put", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await link(page, having({ reading: "steps", high: 6 }, stolen, true));
  const d = relief(page);
  await prepared(d);
  const read = d.getByTestId("basin-readout");
  await expect(read).toContainText(/Cycle\s*[\d.]+%, returning every 2 steps/);
  await expect(read).toContainText(/No count\s*[\d.]+%.*at full height/);
  await expect(d.locator('[data-legend="outcome-255"]')).toHaveText("Cycle");
  // Along the real axis, which runs through the cycle's own basin about 0.
  await slide(d, "Turn the section", 0);
  const told = d.getByTestId("followed-basin");
  await slide(d, "Follow the section", Math.round(128 * (1 - 0.3 / 0.8)));
  await expect(told).toHaveText(
    "This start falls into a cycle that is no root. Too few starts near it settle to count their steps. The surface stands 7.6 mm above the bed.",
  );
  await field(d, "Places that never settle").selectOption("floor");
  await expect(told).toContainText("The surface stands 1.6 mm above the bed.");
  await expect(read).toContainText("on the floor");
});

test("a refusal names its field, and a long classification says how far it is and stops", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const ring = Array.from({ length: 8 }, (_, k) => {
    const at = {
      x: Math.cos((Math.PI * k) / 4),
      y: Math.sin((Math.PI * k) / 4),
    };
    return { id: k + 1, at, to: at };
  });
  await link(
    page,
    having({ reading: "steps" }, { ...defaultNewton, roots: ring }, true),
  );
  const d = relief(page);
  await prepared(d);
  const prep = d.getByRole("button", { name: /^Prepare (solid|again)$/ });
  for (const [label, bad, says, good] of [
    ["Full height (steps)", "0", "above 0", ""],
    ["Blur radius (mm)", "", "Enter a length", "1"],
    // Found by Go, as the drawing follows.
    ["Floor (steps)", "500", "No place needs more than", ""],
    ["Disk radius", "9", "at most 8", ""],
  ] as const) {
    if (label === "Disk radius")
      await d.getByText("Part of the drawing").click();
    if (label === "Disk radius")
      for (const k of ["x", "y"]) await field(d, `Disk center ${k}`).fill("0");
    await field(d, label).fill(bad);
    await field(d, label).blur();
    await expect(errorOf(page, d, label)).toContainText(says);
    await field(d, label).fill(good);
    await field(d, label).blur();
    if (label === "Disk radius")
      for (const k of ["x", "y"]) await field(d, `Disk center ${k}`).fill("");
    await expect(errorOf(page, d, label)).toHaveCount(0);
  }
  await choose(d, "Heights tell", "Basin borders").click();
  await field(d, "Diameter (mm)").fill("300");
  await prep.click();
  await expect(status(d)).toContainText(
    /(Following starts|Finding borders), \d/,
  );
  await d.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(status(d)).toContainText("Canceled; nothing was prepared.");
  await field(d, "Diameter (mm)").fill("40");
  await prepare(d);
  await expect(d.locator(".lace-workshop-verdict")).toHaveText(passes);
});

test("roots stopped partway are the ones printed, and a link reopens at that moment", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await watch(page);
  await link(page, having({ moment: 0.5 }, defaultNewton, true));
  const d = relief(page);
  await prepared(d);
  const asked = (await requests(page)).at(-1);
  expect(asked.source.newton.roots).toEqual(rootsAt(defaultNewton, 0.5));
  expect(asked.basins).not.toHaveProperty("moment");
  await d.getByRole("button", { name: "Return to study" }).click();
  const n = page2(page);
  const progress = n.getByRole("slider", { name: /progress/i });
  await expect(progress).toHaveValue("0.5");
  // Another moment replaces it.
  await progress.press("Home");
  const d2 = await enter(page);
  await prepared(d2);
  expect((await requests(page)).at(-1).source.newton.roots).toEqual(
    rootsAt(defaultNewton, 0),
  );
});

const source: ReliefSource = {
  kind: "newton",
  name: "Newton basins",
  newton: {
    roots: rootsAt(defaultNewton, 0),
    iterations: 256,
    view: { x: 0, y: 0, span: 4 },
  },
};

test("the setting, its problems and what a link keeps", async () => {
  const p = defaultRelief("newton");
  const asked = reliefRequest(source as any, p);
  expect(asked.basins).toEqual({ reading: "borders", high: 5, width: 2 });
  expect(asked).toMatchObject({ rim: "open", design: { treatment: "raised" } });
  // Settings chosen for another kind of source, or for the other reading, do not reach it.
  expect(
    reliefRequest(source as any, {
      ...p,
      treatment: "recessed",
      simplify: true,
      faceDown: true,
      tolerance: 0.2,
      climb: { high: 9 },
      visits: { high: 6, blur: 1, contrast: 5, iterates: 10 },
      basins: { ...openingBasins, from: 2, full: 9, unsettled: "floor" },
    }),
  ).toEqual(asked);
  const steps = { ...openingBasins, reading: "steps" as const };
  const cut = (n?: number) =>
    reliefRequest(source as any, {
      ...p,
      basins: cutBasins(
        { ...steps, from: 2, unsettled: "floor" },
        { ...openingCuts.steps, terraces: n },
      ),
    });
  expect(cut(8).basins).toEqual({
    reading: "steps",
    high: 5,
    blur: 1,
    from: 2,
    unsettled: "floor",
    terraces: 8,
  });
  expect(cut(8).colors).toMatchObject({ floor: 1 });
  expect(cut(1).colors).toBeUndefined();
  // A floor of 0 steps is asked for; an empty one is Go's to choose.
  expect(
    reliefRequest(source as any, { ...p, basins: { ...steps, from: 0 } })
      .basins,
  ).toHaveProperty("from", 0);
  for (const [change, at] of [
    [{ high: NaN }, "high"],
    [{ blur: NaN }, "blur"],
    [{ full: 0 }, "full"],
    [{ from: 9, full: 9 }, "full"],
    [{ terraces: 2.5 }, "terraces"],
  ] as [Partial<BasinSetting>, string][])
    expect(basinProblem({ ...steps, ...change })?.field).toBe(`basins.${at}`);
  expect(basinProblem({ ...openingBasins, width: NaN })?.field).toBe(
    "basins.width",
  );
  expect(reliefProblem(p, false, source)).toBeUndefined();
  // Values hidden here cannot hold it back.
  const settled = settledBasins(
    source,
    {
      ...p,
      line: NaN,
      tolerance: 7,
      basins: { ...openingBasins, blur: NaN, from: 5, full: 3 },
    },
    p,
  );
  expect(settled).toMatchObject({ line: 2 });
  expect(settled.basins).toEqual(openingBasins);
  expect(settled).not.toHaveProperty("tolerance");
  // Nor can counts past any limit, whose fields a border does not show, spoil a link.
  for (const count of [{ from: 5000 }, { from: -1 }, { full: 5000 }]) {
    const basins = { ...openingBasins, ...count };
    const link = settledBasins(source, { ...p, basins }, p);
    expect(reliefLink(link, "newton.physical").basins).toEqual(openingBasins);
  }
  expect(settledBasins(source, p, p)).toBe(p);
  // What a link keeps, and refuses.
  const study = having({ ...steps, ...openingCuts.steps, moment: 0.25 });
  expect(
    (wireStudy(await writeStudyLink("2d", study as never)).newton as any)
      .physical,
  ).toEqual(study.newton.physical);
  for (const bad of [
    { terraces: 1.5 },
    { width: 0.1 },
    { reading: "speed" as never },
    { full: 3000 },
    { moment: 2 },
  ])
    expect(() =>
      reliefLink(having(bad).newton.physical, "newton.physical"),
    ).toThrow(/newton\.physical\.basins\./);
});

test("a place's words and colors come from where its start ends", () => {
  const sections = new Float64Array(180 * 5 * 4);
  // The section at 90 degrees: root 2, a double root, a cycle, no verdict, past the top.
  sections.set(
    [
      3,
      2,
      1.25,
      2.6,
      1,
      4,
      0.5,
      1.9,
      NaN,
      255,
      0.2,
      6.6,
      NaN,
      0,
      0,
      6.6,
    ].concat([20, 2, 0.01, 6.6]),
    90 * 20,
  );
  const marks = new Uint8Array([1, 2, 255, 0]);
  const r = {
    reading: "steps",
    full: 12,
    outcomes: [
      { root: 2, members: [2], share: 0.6 },
      { root: 4, members: [4, 5], share: 0.3 },
    ],
    map: { side: 2, step: 1, off: [0, 0] },
    marks,
    sections,
  } as unknown as BasinReport;
  const all = basinSection(r, 90);
  expect(basinAlong(all, undefined)).toBe(all[2]);
  expect(basinAlong(all, 0.25)).toBe(all[1]);
  expect(all.map((p) => basinText(r, p))).toEqual([
    "This start settles at root 2. Those near it take 3 steps on average. The surface stands 2.6 mm above the bed.",
    "This start settles at roots 4 and 5. Those near it take 1 step on average. The surface stands 1.9 mm above the bed.",
    "This start falls into a cycle that is no root. Too few starts near it settle to count their steps. The surface stands 6.6 mm above the bed.",
    "Where this start settles is not decided. Too few starts near it settle to count their steps. The surface stands 6.6 mm above the bed.",
    "This start settles at root 2. Those near it take 20 steps on average, past full height. The surface stands 6.6 mm above the bed.",
  ]);
  expect(basinText({ ...r, reading: "borders" }, all[0])).toBe(
    "This start settles at root 2. The nearest border is 1.25 mm away. The surface stands 2.6 mm above the bed.",
  );
  const longest = longestBasin(r).length;
  for (const p of all)
    expect(basinText(r, p).length).toBeLessThanOrEqual(longest);
  expect([4, 255, 0].map((m) => markName(r, m))).toEqual([
    "Roots 4 and 5",
    "Cycle",
    "Undecided",
  ]);
  for (const dark of [false, true]) {
    const { texels } = outcomeMap(r, dark);
    const at = (k: number) => [...texels.subarray(4 * k, 4 * k + 3)];
    expect(at(1)).toEqual(rootColor(2, dark).map(Math.trunc));
    // No root's color marks a cycle or an undecided start.
    for (const k of [2, 3])
      for (let id = 1; id <= 8; id++)
        expect(at(k)).not.toEqual(rootColor(id, dark).map(Math.trunc));
  }
  expect(basinStage({ name: "basins", step: 1, of: 4, left: 1 })).toBe(
    "Following starts, 25%…",
  );
  expect(basinStage({ name: "borders", step: 1, of: 4, left: 42 })).toMatch(
    /^Finding borders, 25%, about .+ left…$/,
  );
});
