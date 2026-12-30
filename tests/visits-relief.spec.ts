import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { presetStudy, type PlanarStudy } from "../web/planar-link";
import { plotPalette } from "../web/palette";
import { filamentInk } from "../web/plaque-view";
import { presets } from "../web/presets";
import {
  defaultRelief,
  reliefLink,
  reliefProblem,
  reliefRequest,
  studyRelief,
} from "../web/relief/model";
import {
  openingVisits,
  placeAlong,
  placeText,
  settledVisits,
  terraced,
  visitProblem,
  visitSection,
  visitStage,
  type VisitReport,
  type VisitSetting,
} from "../web/relief/visits";
import { writeStudyLink } from "../web/study-link";
import { wireStudy } from "./study-link-wire";
import { unzip } from "./threemf";

// An iterated map's visits in relief (#789): the way in from the notebook and back, the
// contrast and the surface changed beside the drawing, the place followed and its
// numbers, what is refused and where, the files, and what a link carries. What is
// counted and how high it stands are physical/visits_test.go's.

const preset = (title: string) =>
  presetStudy(presets.findIndex((p) => p.title === title));
const clifford = () => preset("Clifford attractor");
const relief = (page: Page) =>
  page.getByRole("dialog", { name: "A printable relief" });
const field = (d: Locator, label: string) =>
  d.getByLabel(label, { exact: true });
const errorOf = (page: Page, d: Locator, label: string) =>
  d
    .locator(".field", { has: page.getByLabel(label, { exact: true }) })
    .locator(".field-error");
const surface = (d: Locator, name: "Smooth" | "Terraced") =>
  d
    .getByRole("group", { name: "Surface" })
    .getByRole("button", { name, exact: true });
const canvas = (d: Locator) => d.locator("#relief-artwork");
const passes = "Validated: every required check passes.";
const status = (d: Locator) =>
  d.locator(".lace-workshop-controls").getByRole("status");
async function prepared(d: Locator) {
  await expect(d.locator(".lace-workshop-view")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 90_000 },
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
// The heights of a file's vertices, each once.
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
// A study whose workshop counts little enough to be quick.
const quick = (
  visits: Partial<VisitSetting> = {},
  study = clifford(),
): PlanarStudy => ({
  ...study,
  physical: {
    ...defaultRelief("attractor"),
    visits: { ...openingVisits, blur: 2, iterates: 400_000, ...visits },
  },
});
const link = async (page: Page, study: PlanarStudy) =>
  page.goto(`/?study=2d#s=${await writeStudyLink("2d", study)}`);
const enter = async (page: Page) => {
  const b = page.getByRole("button", { name: "Make physical…" });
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

test("both maps open as fine relief from the notebook, and leave the study as it was", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await watch(page);
  for (const [i, title] of [
    "Clifford attractor",
    "De Jong attractor",
  ].entries()) {
    const study = preset(title);
    await page.goto("about:blank");
    await link(page, study);
    const before = await page
      .locator("#artwork image")
      .getAttribute("href", { timeout: 30_000 });
    const d = await enter(page);
    const report = await prepared(d);
    await expect(d.locator(".lace-workshop-verdict")).toHaveText(passes);
    await expect(report).toContainText(
      "The surface rises from the floor's top",
    );
    const all = await requests(page);
    const whole = all.find((r) => !r.visits?.draft);
    expect(whole.source.kind).toBe("attractor");
    expect(whole.source.studies[0].config.curve.attractor).toEqual(
      study.config.curve.attractor,
    );
    expect(whole.visits).toEqual(openingVisits);
    expect(whole.rim).toBe("open");
    for (const k of ["roles", "tolerance", "climb", "density"])
      expect(whole).not.toHaveProperty(k);
    // Only what a surface of visits has.
    for (const label of [
      "Treatment",
      "Heights",
      "Line width (mm)",
      "Rim",
      "Wall preset",
      "Tolerance (mm)",
      "Face down",
    ])
      await expect(field(d, label)).toHaveCount(0);
    const read = d.getByTestId("visit-readout");
    await expect(read).toContainText("20,000,000, 0 off the plaque");
    await expect(read).toContainText("the busiest place");
    if (i) continue;
    await d.getByRole("button", { name: "Return to study" }).click();
    await expect(page.locator("#artwork image")).toHaveAttribute(
      "href",
      before!,
    );
  }
});

test("the contrast lifts and sinks rare visits as it moves, and only a prepared solid is saved", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await watch(page);
  await link(page, quick());
  const d = await enter(page);
  await prepared(d);
  const alone = async () => {
    const text = await d.getByTestId("visit-readout").innerText();
    return Number(/One visit alone\s+([\d.]+(?:e−\d+)?) mm/.exec(text)![1]);
  };
  const was = await alone();
  await expect(canvas(d)).toHaveAttribute("data-contrast", "5");
  // A slow drag draws as it goes, on one worker, and blinks no button.
  await d.evaluate((root) => {
    const flips: string[] = ((window as any).__flips = []);
    new MutationObserver((all) =>
      all.forEach((m) => {
        const b = m.target as HTMLButtonElement;
        if (!/Save|Prepare|detail/.test(b.textContent ?? ""))
          flips.push(b.textContent ?? "");
      }),
    ).observe(root, {
      subtree: true,
      attributes: true,
      attributeFilter: ["disabled"],
    });
  });
  const slider = d.getByRole("slider", { name: "Contrast" });
  const box = (await slider.boundingBox())!;
  const x = (v: number) => box.x + 8 + ((v + 2) / 5) * (box.width - 16);
  const y = box.y + box.height / 2;
  await page.mouse.move(x(Math.log10(5)), y);
  await page.mouse.down();
  const drawn = new Set<string>();
  for (let v = 0.6; v >= -1.8; v -= 0.2) {
    await page.mouse.move(x(v), y);
    await page.waitForTimeout(120);
    drawn.add((await canvas(d).getAttribute("data-contrast"))!);
  }
  expect(drawn.size, [...drawn].join()).toBeGreaterThan(3);
  await page.mouse.up();
  const asked = await slider.getAttribute("aria-valuetext");
  await expect
    .poll(
      async () =>
        `${await canvas(d).getAttribute("data-contrast")} visits per cell`,
    )
    .toBe(asked);
  await expect(canvas(d)).toHaveAttribute("aria-busy", "false");
  expect(await alone()).toBeGreaterThan(20 * was);
  expect(await page.evaluate(() => (window as any).__flips)).toEqual([]);
  const drafts = (await requests(page)).filter((r) => r.visits.draft);
  expect(drafts.length).toBeGreaterThan(3);
  // The field beside the settings holds the same value.
  await expect(field(d, "Contrast (per cell)")).toHaveValue(
    asked!.split(" ")[0],
  );
  // What was prepared is of other settings now.
  await expect(d.getByRole("button", { name: /^Save 3MF/ })).toBeDisabled();
  await prepare(d);
  const top = heightsOf(await save(page, d, /^Save 3MF ↓$/)).at(-1);
  expect(top).toBeCloseTo(7.6, 4);
});

test("terraces stand on whole layers with their filaments, and smooth again gives them back", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await watch(page);
  await link(page, quick());
  const d = await enter(page);
  await prepared(d);
  await expect(surface(d, "Smooth")).toHaveAttribute("aria-pressed", "true");
  await expect(field(d, "Terraces")).toHaveCount(0);
  await surface(d, "Terraced").click();
  await expect(field(d, "Terraces")).toHaveValue("5");
  // The drawing follows, filaments and all, before anything is prepared.
  await expect(d.getByTestId("landing-note")).toContainText("5 landings");
  await expect(d.getByLabel("Show a landing")).toBeVisible();
  const report = await prepare(d);
  await expect(d.locator(".lace-workshop-verdict")).toHaveText(passes);
  await expect(report).toContainText("in 5 terraces");
  const files = unzip(await save(page, d, /^Save for Bambu Studio ↓$/));
  expect(files.has("Metadata/model_settings.config")).toBe(true);
  const heights = heightsOf(await save(page, d, /^Save 3MF ↓$/));
  expect(heights).toEqual([0, 1.6, 2.8, 4, 5.2, 6.4, 7.6]);
  // Another count is kept through a smooth surface and back.
  await field(d, "Terraces").fill("3");
  await surface(d, "Smooth").click();
  await expect(d.getByTestId("landing-note")).toHaveCount(0);
  await surface(d, "Terraced").click();
  await expect(field(d, "Terraces")).toHaveValue("3");
  // One left empty is not.
  await field(d, "Terraces").fill("");
  await surface(d, "Smooth").click();
  await surface(d, "Terraced").click();
  await expect(field(d, "Terraces")).toHaveValue("5");
});

test("without WebGL the view from above draws the settings' own terraces and filaments, before they are prepared", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      kind: string,
      ...rest: any[]
    ) {
      return this.id === "relief-artwork" && kind === "webgl"
        ? null
        : (get as any).call(this, kind, ...rest);
    } as never;
  });
  const { terraces, colors } = terraced(openingVisits);
  await link(page, quick({ contrast: 0.5, terraces, colors }));
  const d = await enter(page);
  await prepared(d);
  await expect(d.getByText(/^The tilted view:/)).toBeVisible();
  const p = plotPalette(false);
  // The parts of the drawing in the lower and the upper band's filaments.
  const bands = () =>
    d.locator(".lace-workshop-canvas").evaluate(
      (c: HTMLCanvasElement, inks) => {
        const px = c.getContext("2d")!.getImageData(0, 0, c.width, c.height);
        return inks.map((ink) => {
          let n = 0;
          for (let i = 0; i < px.data.length; i += 4)
            if (ink.every((v, k) => Math.abs(px.data[i + k] - v) < 2)) n++;
          return n / (c.width * c.height);
        });
      },
      [2, 3].map((f) => {
        const ink = filamentInk(p, f);
        return [1, 3, 5].map((i) => parseInt(ink.slice(i, i + 2), 16));
      }),
    );
  const [low, high] = await bands();
  expect(Math.min(low, high)).toBeGreaterThan(0.01);
  // Eight terraces put more of the plaque in the upper band, and only the drawing
  // has them yet.
  await field(d, "Terraces").fill("8");
  await expect(d.getByTestId("landing-note")).toContainText("8 landings");
  await expect(d.getByRole("button", { name: /^Save 3MF/ })).toBeDisabled();
  await expect.poll(async () => (await bands())[1]).toBeGreaterThan(1.2 * high);
  expect((await bands())[0]).toBeGreaterThan(0.001);
  // One of the draft's own is picked, and the rest fade.
  await slide(d, "Show a landing", 7);
  await expect.poll(async () => (await bands())[0]).toBeLessThan(0.0005);
  expect((await bands())[1]).toBeGreaterThan(0);
});

test("the section tells what stands at a place and why", async ({ page }) => {
  test.setTimeout(120_000);
  await link(page, quick());
  const d = await enter(page);
  await prepared(d);
  const told = d.getByTestId("followed-visits");
  // It opens on the busiest place of the section.
  await expect(told).toContainText(
    /^[\d,]+ visits within 2 mm, [\d.]+ per cell/,
  );
  const dot = () =>
    d.locator(".relief-followed ellipse").getAttribute("cx").then(Number);
  const from = await dot();
  await slide(d, "Follow the section", 2);
  await expect(told).toHaveText(
    "No visit comes within 2 mm. The floor is bare here, 1.6 mm above the bed.",
  );
  expect(await dot()).not.toBeCloseTo(from, 1);
  const held = await told.innerText();
  // Another section, half way along: through the plaque's center, in the folds.
  await slide(d, "Turn the section", 20);
  await slide(d, "Follow the section", 128);
  await expect(told).not.toHaveText(held);
  await expect(field(d, "Turn the section")).toHaveAttribute(
    "aria-valuetext",
    "20 degrees",
  );
});

test("a refusal names its field, a count can be canceled, and what is late is dropped", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await link(page, quick());
  const d = await enter(page);
  await prepared(d);
  const prep = d.getByRole("button", { name: /^Prepare (solid|again)$/ });
  // Found before Go is asked.
  for (const [label, bad, says, good] of [
    ["Visits counted", "0", "1–1,000,000,000", "400000"],
    ["Contrast (per cell)", "0", "above 0", "5"],
    ["Full height (per cell)", "0", "above 0", ""],
    ["High rise (mm)", "", "Enter a length", "6"],
  ] as const) {
    await field(d, label).fill(bad);
    await field(d, label).blur();
    await expect(errorOf(page, d, label)).toContainText(says);
    await expect(prep).toBeDisabled();
    await field(d, label).fill(good);
    await field(d, label).blur();
    await expect(errorOf(page, d, label)).toHaveCount(0);
  }
  // Found by Go, as the drawing follows.
  await surface(d, "Terraced").click();
  await field(d, "Terraces").fill("31");
  await expect(errorOf(page, d, "Terraces")).toContainText("a layer each");
  await field(d, "Terraces").fill("4");
  await expect(errorOf(page, d, "Terraces")).toHaveCount(0);
  // A long count says how far it is, and stops.
  await field(d, "Visits counted").fill("1000000000");
  await prep.click();
  await expect(status(d)).toContainText(/Counting visits, \d/, {
    timeout: 30_000,
  });
  await d.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(status(d)).toContainText("Canceled; nothing was prepared.");
  await field(d, "Visits counted").fill("400000");
  await prepare(d);
  await expect(d.locator(".lace-workshop-verdict")).toHaveText(passes);
});

test("a link carries the setting, and one that reopens the workshop draws it", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const study = quick({ contrast: 0.5, terraces: 4, full: 20 });
  study.physical!.open = true;
  await link(page, study);
  const d = relief(page);
  await prepared(d);
  await expect(field(d, "Contrast (per cell)")).toHaveValue("0.5");
  await expect(field(d, "Full height (per cell)")).toHaveValue("20");
  await expect(field(d, "Terraces")).toHaveValue("4");
  await expect(d.getByTestId("visit-readout")).toContainText("Busiest place");
});

const source = (study = clifford()) => studyRelief(study, "Visits")!;

test("the setting, its problems and what a link keeps", async () => {
  const p = { ...defaultRelief("attractor") };
  const s = source();
  expect(s.kind).toBe("attractor");
  const asked = reliefRequest(s as any, p);
  expect(asked.visits).toEqual(openingVisits);
  expect(asked.colors).toBeUndefined();
  expect(asked.design).toMatchObject({ treatment: "raised", floor: 1.6 });
  // Settings chosen for another kind of source do not reach a map's.
  const other = {
    ...p,
    treatment: "recessed" as const,
    simplify: true,
    faceDown: true,
    tolerance: 0.2,
    climb: { high: 9 },
    density: { blur: 2, high: 6 },
  };
  expect(reliefRequest(s as any, other)).toEqual(asked);
  // One terrace has no filaments to tell apart.
  const cut = (n: number) =>
    reliefRequest(s as any, {
      ...p,
      visits: { ...terraced(openingVisits), terraces: n },
    });
  expect(cut(5).colors).toMatchObject({ floor: 1 });
  expect(cut(1).colors).toBeUndefined();
  for (const [change, at] of [
    [{ iterates: 1.5 }, "visits.iterates"],
    [{ iterates: 1_000_000_001 }, "visits.iterates"],
    [{ terraces: 0 }, "visits.terraces"],
    [{ terraces: 2.5 }, "visits.terraces"],
    [{ contrast: NaN }, "visits.contrast"],
    [{ full: 0 }, "visits.full"],
    [{ blur: NaN }, "visits.blur"],
  ] as [Partial<VisitSetting>, string][])
    expect(visitProblem({ ...openingVisits, ...change })?.field).toBe(at);
  expect(reliefProblem(p, false, s)).toBeUndefined();
  // Values hidden here cannot hold it back.
  const settled = settledVisits(
    s,
    { ...p, line: NaN, relief: 0, tolerance: 7, visits: undefined },
    defaultRelief("attractor"),
  );
  expect(settled).toMatchObject({
    line: 2,
    relief: 1.2,
    visits: openingVisits,
  });
  expect(settled).not.toHaveProperty("tolerance");
  expect(settledVisits(s, p, p)).toBe(p);
  // What a link keeps, and refuses.
  const study = quick(terraced(openingVisits));
  expect(wireStudy(await writeStudyLink("2d", study)).physical).toEqual(
    study.physical,
  );
  for (const bad of [{ iterates: 2.5 }, { terraces: 1.5 }, { blur: 0.1 }])
    expect(() => reliefLink(quick(bad).physical, "physical")).toThrow(
      /physical\.visits\./,
    );
});

test("a place's words come from its own numbers", () => {
  const sections = new Float64Array(180 * 5 * 3);
  // The section at 90 degrees: bare, a lone visit, busy, past full height, bare.
  sections.set(
    [0, 0, 1.6, 0.08, 1, 1.65, 12, 214, 5.25, 40, 1234, 7.6, 0, 0, 1.6],
    90 * 15,
  );
  const r = {
    blur: 1,
    contrast: 5,
    full: 30,
    counted: 5000,
    peak: 40,
    sections,
  } as VisitReport;
  const all = visitSection(r, 90);
  expect(all).toHaveLength(5);
  expect(placeAlong(all, undefined)).toBe(all[3]);
  expect(placeAlong(all, 0.5)).toBe(all[2]);
  expect(all.map((p) => placeText(r, p))).toEqual([
    "No visit comes within 1 mm. The floor is bare here, 1.6 mm above the bed.",
    "1 visit within 1 mm, 0.08 per cell. The surface stands 1.65 mm above the bed.",
    "214 visits within 1 mm, 12 per cell. The surface stands 5.25 mm above the bed.",
    "1,234 visits within 1 mm, 40 per cell, past full height and cut off. The surface stands 7.6 mm above the bed.",
    "No visit comes within 1 mm. The floor is bare here, 1.6 mm above the bed.",
  ]);
  expect(visitStage({ name: "visits", step: 250, of: 1000, left: 1 })).toBe(
    "Counting visits, 25%…",
  );
  expect(visitStage({ name: "visits", step: 250, of: 1000, left: 42 })).toMatch(
    /^Counting visits, 25%, about .+ left…$/,
  );
});
