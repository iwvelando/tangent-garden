import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { presetStudy } from "../web/planar-link";
import { presets } from "../web/presets";
import {
  crowdedShare,
  envelopeCrossings,
  sectionAt,
} from "../web/relief/density";
import {
  defaultRelief,
  reliefRequest,
  studyRelief,
  type ReliefPhysical,
} from "../web/relief/model";
import { writeStudyLink } from "../web/study-link";
import { chooseColorScheme } from "./helpers";
import { errorsStayUnderTheirFields } from "./scalar-field-helpers";
import { wireStudy } from "./study-link-wire";
import { readModel } from "./threemf";

// A relief that rises where a study's construction lines crowd (#774): the
// choice and the settings it hides, the drawing that follows them, its section
// and readout, what is saved and what a link carries. The field itself, its
// weights and its solid are physical/density_test.go's.

const cardioid = presets.findIndex((p) => p.title === "Chords & a cardioid");
const relief = (page: Page) =>
  page.getByRole("dialog", { name: "A printable relief" });
const field = (d: Locator, label: string) =>
  d.getByLabel(label, { exact: true });
const surface = (d: Locator) => d.locator("canvas#relief-artwork");
const save = (d: Locator) => d.getByRole("button", { name: "Save 3MF ↓" });
const slider = (d: Locator) => d.getByRole("slider", { name: "Blur radius" });
const set = async (d: Locator, label: string, value: string) => {
  await field(d, label).fill(value);
  await field(d, label).blur();
};
// The surface on screen is the settings' own.
const drawn = (d: Locator, blur?: number) =>
  Promise.all([
    expect(surface(d)).toHaveAttribute("aria-busy", "false", {
      timeout: 30_000,
    }),
    ...(blur === undefined
      ? []
      : [
          expect(surface(d)).toHaveAttribute("data-blur", String(blur), {
            timeout: 30_000,
          }),
        ]),
  ]);
async function prepare(d: Locator) {
  await d.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await expect(d.getByRole("status")).toContainText("Prepared", {
    timeout: 60_000,
  });
  return d.getByRole("region", { name: "Solid report" });
}
const requests = (page: Page) =>
  page.evaluate(() => (window as any).__reliefs as any[]);
const watchRequests = (page: Page) =>
  page.addInitScript(() => {
    const seen: unknown[] = ((window as any).__reliefs = []);
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (m: any, ...rest: any[]) {
      if (m?.planarSolid) seen.push(structuredClone(m.planarSolid));
      return (post as any).call(this, m, ...rest);
    };
  });
const openLink = async (
  page: Page,
  physical: ReliefPhysical,
  study = cardioid,
) => {
  await page.goto("about:blank");
  await page.goto(
    `/?study=2d#s=${await writeStudyLink("2d", { ...presetStudy(study), physical: { ...physical, open: true } })}`,
  );
  return relief(page);
};
const crowded = (density = {}): ReliefPhysical => ({
  ...defaultRelief("curve"),
  density: { blur: 2, high: 6, ...density },
});
const copied = async (page: Page, d: Locator) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await d.getByRole("button", { name: "Copy link" }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain("#s=");
  return new URL(await page.evaluate(() => navigator.clipboard.readText()));
};

test("a study's chords rise where they crowd, drawn at once and saved once prepared", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await watchRequests(page);
  const d = await openLink(page, defaultRelief("curve"));
  await expect(d.getByRole("status")).toContainText("Prepared", {
    timeout: 60_000,
  });
  await expect(field(d, "Heights")).toHaveValue("one");
  await expect(
    field(d, "Heights").locator('option[value="centers"]'),
  ).toHaveAttribute("disabled", "");
  expect((await requests(page)).at(-1)).not.toHaveProperty("density");
  const before = (await requests(page)).length;
  await field(d, "Heights").selectOption("crowd");
  // Drawn without being prepared: one draft, and nothing to save.
  await drawn(d, 2);
  const drafts = (await requests(page)).slice(before);
  expect(drafts).toHaveLength(1);
  expect(drafts[0]).toMatchObject({
    density: { blur: 2, high: 6, draft: true },
    rim: "open",
  });
  expect(drafts[0]).not.toHaveProperty("roles");
  await expect(save(d)).toBeDisabled();
  await expect(d.getByRole("status")).toContainText("Settings changed");
  // What says nothing about a density is gone.
  for (const gone of [
    "Line width (mm)",
    "Relief (mm)",
    "Wall preset",
    "Lines",
    "Rim",
    "Tolerance (mm)",
  ])
    await expect(field(d, gone)).toHaveCount(0);
  for (const gone of [
    "Construction lines",
    "Remove features below the minimums",
    "Face down",
  ])
    await expect(d.getByRole("checkbox", { name: gone })).toHaveCount(0);
  const readout = d.getByTestId("density-readout");
  await expect(readout).toContainText("0.853 lines/mm");
  await expect(readout).toContainText("4.23× even, automatic");
  await expect(readout).toContainText("757 for 119 drawn");

  const report = await prepare(d);
  await expect(d.locator(".lace-workshop-verdict")).toHaveText(
    "Validated: every required check passes.",
  );
  await expect(report).toContainText(
    "The surface rises from the floor's top at 1.6 mm to 7.6 mm, highest where 119 construction lines crowd.",
  );
  await expect(
    report.locator("li", { hasText: "Family fine enough for the blur" }),
  ).toContainText("757 lines");
  expect((await requests(page)).at(-1).density).toEqual({ blur: 2, high: 6 });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    save(d).click(),
  ]);
  const model = readModel(readFileSync(await download.path()));
  expect(model.unit).toBe("millimeter");
  expect(model.bodies).toBe(1);
  expect(model.low).toBe(0);
  expect(model.size[0]).toBeCloseTo(120, 1);
  expect(model.size[2]).toBeCloseTo(7.6, 9);
  expect(model.settings.density).toEqual({ blur: 2, high: 6 });
  expect(String(model.triangles)).toBe(
    await surface(d).getAttribute("data-triangles"),
  );

  // Another height leaves the solid drawn as out of date, waiting for nothing,
  // with no blur to set; coming back finds it as it was.
  await field(d, "Heights").selectOption("one");
  await expect(surface(d)).toHaveAttribute("data-stale", "true");
  await expect(surface(d)).toHaveAttribute("aria-busy", "false");
  await expect(slider(d)).toBeDisabled();
  await expect(slider(d)).toHaveValue("2");
  await field(d, "Heights").selectOption("crowd");
  await expect(surface(d)).not.toHaveAttribute("data-stale", "true");
  await expect(slider(d)).toBeEnabled();
  await expect(save(d)).toBeEnabled();

  // Returning leaves the study's chords, and the choice waits for the next
  // visit.
  await d.getByRole("button", { name: "Return to study" }).click();
  const desc = JSON.parse((await page.locator("#artwork desc").textContent())!);
  expect(desc.lines).toBe(presets[cardioid].config.lines);
  expect(desc.samples).toBe(presets[cardioid].config.samples);
  await page.getByRole("button", { name: "Make physical…" }).click();
  await expect(field(relief(page), "Heights")).toHaveValue("crowd");
  await expect(field(relief(page), "Blur radius (mm)")).toHaveValue("2");
});

test("one height and a rise to centers come back as they were, and only one is ever asked for", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await watchRequests(page);
  // The first study is an ellipse's evolute, whose normals can do either.
  const d = await openLink(
    page,
    { ...defaultRelief("curve"), roles: ["curve"] },
    0,
  );
  await field(d, "Heights").selectOption("centers");
  await set(d, "High rise (mm)", "8");
  await expect(
    d.getByRole("button", { name: /^Prepare (solid|again)$/ }),
  ).toBeEnabled();
  await field(d, "Heights").selectOption("crowd");
  await drawn(d);
  let last = (await requests(page)).at(-1);
  expect(last.density).toMatchObject({ blur: 2, high: 6 });
  expect(last).not.toHaveProperty("climb");
  await set(d, "Blur radius (mm)", "3");
  await set(d, "Full height (× even)", "5/2");
  await field(d, "Height from density").selectOption("log");
  await field(d, "Lines are").selectOption("lines");
  await drawn(d, 3);
  await expect
    .poll(async () => (await requests(page)).at(-1).density)
    .toEqual({
      blur: 3,
      high: 6,
      full: 2.5,
      transfer: "log",
      count: "lines",
      draft: true,
    });
  await expect(d.getByTestId("density-readout")).toContainText("2.5× even");
  await expect(d.getByTestId("density-readout")).not.toContainText("automatic");
  await field(d, "Heights").selectOption("centers");
  await expect(field(d, "High rise (mm)")).toHaveValue("8");
  await prepare(d);
  last = (await requests(page)).at(-1);
  expect(last.climb).toEqual({ high: 8 });
  expect(last).not.toHaveProperty("density");
  await field(d, "Heights").selectOption("crowd");
  await expect(field(d, "Blur radius (mm)")).toHaveValue("3");
  await expect(field(d, "Full height (× even)")).toHaveValue("5/2");
  await field(d, "Heights").selectOption("one");
  await expect(field(d, "Lines")).toHaveValue("curve");
  await prepare(d);
  last = (await requests(page)).at(-1);
  expect(last).not.toHaveProperty("climb");
  expect(last).not.toHaveProperty("density");
  await expect(surface(d)).toHaveCount(0);
});

test("on a phone the surface follows a slow drag of the blur, one draft at a time, and nothing moves or blinks", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await watchRequests(page);
  const d = await openLink(page, crowded());
  await expect(d.getByRole("status")).toContainText("Prepared", {
    timeout: 60_000,
  });
  expect(
    await d.evaluate((e) => e.scrollWidth - e.clientWidth),
  ).toBeLessThanOrEqual(0);
  const names = ["Turn the section", "Light from"];
  const boxes = () =>
    Promise.all([
      slider(d).boundingBox(),
      surface(d).boundingBox(),
      ...names.map((n) => d.getByLabel(n, { exact: true }).boundingBox()),
    ]);
  await slider(d).scrollIntoViewIfNeeded();
  const before = await boxes();
  const heading = d.getByRole("heading", { name: "Make physical" });
  const below = (await heading.boundingBox())!.y;
  // Every button's changes, and each blur drawn.
  const seen = await d.evaluateHandle((e) => {
    const changes: string[] = [],
      blurs: string[] = [],
      faded: string[] = [];
    new MutationObserver((m) =>
      m.forEach((x) => {
        const t = x.target as HTMLElement;
        if (x.attributeName === "disabled") changes.push(t.textContent!);
        else if (x.attributeName === "data-blur") blurs.push(t.dataset.blur!);
        else if (t.id === "relief-artwork" && t.dataset.stale)
          faded.push(t.dataset.blur!);
      }),
    ).observe(e, {
      subtree: true,
      attributes: true,
      attributeFilter: ["disabled", "data-blur", "data-stale"],
    });
    return { changes, blurs, faded };
  });
  const sent = (await requests(page)).length;
  const box = before[0]!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.14, y);
  await page.mouse.down();
  for (let k = 0; k < 24; k++) {
    await page.mouse.move(box.x + box.width * (0.16 + 0.02 * k), y);
    await page.waitForTimeout(50);
  }
  // Frames came while the thumb was still held.
  const held = (await seen.jsonValue()).blurs;
  expect(held.length).toBeGreaterThan(3);
  await page.mouse.up();
  const blur = Number(await slider(d).inputValue());
  expect(blur).toBeGreaterThan(6);
  await drawn(d, blur);
  await expect(field(d, "Blur radius (mm)")).toHaveValue(String(blur));
  // Each draft was asked for only once the one before had been drawn.
  const drafts = (await requests(page)).slice(sent);
  const { changes, blurs, faded } = await seen.jsonValue();
  // A surface that only lags the thumb is never drawn as out of date.
  expect(faded).toEqual([]);
  expect(drafts.every((q) => q.density.draft)).toBe(true);
  expect(blurs.length).toBeLessThanOrEqual(drafts.length);
  expect(drafts.length).toBeLessThanOrEqual(blurs.length + 2);
  expect(drafts.at(-1).density.blur).toBe(blur);
  expect(await boxes()).toEqual(before);
  expect((await heading.boundingBox())!.y).toBeCloseTo(below, 1);
  // Saving waits for the next solid, said once.
  expect([...new Set(changes)].length).toBe(changes.length);
  await expect(save(d)).toBeDisabled();
});

test("views and the section belong to the drawing alone, and the section marks the envelope", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await watchRequests(page);
  const d = await openLink(page, crowded());
  await expect(d.getByRole("status")).toContainText("Prepared", {
    timeout: 60_000,
  });
  const asked = (await requests(page)).length;
  const picture = () =>
    surface(d).evaluate((c: HTMLCanvasElement) => c.toDataURL());
  const pictures = new Set([await picture()]);
  for (const name of ["In profile", "From above"]) {
    const b = d.getByRole("button", { name });
    await b.click();
    await expect(b).toHaveAttribute("aria-pressed", "true");
    pictures.add(await picture());
  }
  expect(pictures.size).toBe(3);
  // The cardioid crosses the vertical through its middle twice, and the
  // plaque's own horizontal at its cusp and its far side.
  const section = d.getByTestId("density-section");
  await expect(section.locator(".relief-crossing")).toHaveCount(2);
  const shape = await section.locator("path").first().getAttribute("d");
  const mark = d.locator(".relief-followed path");
  const marked = await mark.getAttribute("d");
  await d.getByLabel("Turn the section", { exact: true }).fill("40");
  await expect(section.locator("path").first()).not.toHaveAttribute(
    "d",
    shape!,
  );
  await expect(mark).not.toHaveAttribute("d", marked!);
  await d.getByRole("button", { name: "Reset view" }).click();
  await expect(d.getByRole("button", { name: "Tilted" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(save(d)).toBeEnabled();
  expect((await requests(page)).length).toBe(asked);
});

test("a blank or refused value waits under its own field, and a hidden one holds nothing back", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await watchRequests(page);
  const d = await openLink(page, defaultRelief("curve"));
  await expect(d.getByRole("status")).toContainText("Prepared", {
    timeout: 60_000,
  });
  const prepares = d.getByRole("button", { name: /^Prepare (solid|again)$/ });
  const copy = d.getByRole("button", { name: "Copy link" });
  // A width left empty is gone with its field.
  await set(d, "Line width (mm)", "");
  await expect(prepares).toBeDisabled();
  await field(d, "Heights").selectOption("crowd");
  await expect(prepares).toBeEnabled();
  await drawn(d, 2);
  const blur = field(d, "Blur radius (mm)");
  await set(d, "Blur radius (mm)", "");
  await expect(blur).toHaveAttribute("aria-invalid", "true");
  await expect(prepares).toBeDisabled();
  await expect(copy).toBeDisabled();
  // Go refuses a draft as it would the solid, under the field it names.
  await set(d, "Blur radius (mm)", "0.1");
  await expect(d.getByRole("alert")).toHaveText(
    "The blur's radius must be 0.2–300 mm.",
  );
  await expect(blur).toHaveAttribute("aria-invalid", "true");
  // Grooves have no such rise: the bad blur goes with its field.
  await field(d, "Treatment").selectOption("recessed");
  await expect(field(d, "Heights")).toBeDisabled();
  await expect(d.getByRole("alert")).toHaveCount(0);
  await expect(field(d, "Groove width (mm)")).toHaveValue("2");
  await prepare(d);
  expect((await requests(page)).at(-1)).not.toHaveProperty("density");
  await field(d, "Treatment").selectOption("raised");
  await expect(field(d, "Heights")).toHaveValue("crowd");
  await expect(blur).toHaveValue("2");
  // A part of the drawing no line reaches is refused there.
  await d.getByText("Part of the drawing", { exact: true }).click();
  await set(d, "Disk center x", "40");
  await set(d, "Disk center y", "0");
  await set(d, "Disk radius", "1");
  await expect(d.getByRole("alert")).toHaveText(
    "No line passes through the plaque.",
  );
  await expect(field(d, "Disk radius")).toHaveAttribute("aria-invalid", "true");
});

for (const width of [1440, 390])
  test(`its paired fields stay level under their helps and errors at ${width} px`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 900 });
    const d = await openLink(page, crowded());
    await drawn(d, 2);
    const refused = await errorsStayUnderTheirFields(
      page,
      "density",
      ".relief .workspace-panel",
    );
    // Diameter, floor, rise, blur and full height, at least.
    expect(refused).toBeGreaterThanOrEqual(5);
    for (const pair of await d.locator(".workspace-panel .pair").all()) {
      if (!(await pair.isVisible())) continue;
      const level = () =>
        pair
          .locator(":scope > .field > :is(input, select)")
          .evaluateAll((els) =>
            els.map((e) => {
              const p = e.closest(".pair")!.getBoundingClientRect();
              const r = e.getBoundingClientRect();
              return [Math.round(r.x - p.x), Math.round(r.y - p.y)];
            }),
          );
      const before = await level();
      expect(new Set(before.map(([, y]) => y)).size).toBe(1);
      for (const help of await pair.locator(".help-toggle").all()) {
        await help.click();
        const more = pair.getByRole("button", { name: "Show more" });
        if (await more.count()) await more.first().click();
        expect(await level()).toEqual(before);
        await help.click();
      }
    }
  });

test("typing a blur never falls back to an older surface", async ({ page }) => {
  test.setTimeout(90_000);
  const d = await openLink(page, crowded());
  await expect(d.getByRole("status")).toContainText("Prepared", {
    timeout: 60_000,
  });
  await set(d, "Blur radius (mm)", "3");
  await drawn(d, 3);
  const seen = await d.evaluateHandle((e) => {
    const blurs: string[] = [];
    new MutationObserver(() => {
      const c = e.querySelector<HTMLElement>("#relief-artwork");
      blurs.push(c?.dataset.blur ?? "none");
    }).observe(e, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-blur"],
    });
    return blurs;
  });
  const blur = field(d, "Blur radius (mm)");
  await blur.fill("");
  await blur.pressSequentially("4.5", { delay: 60 });
  await blur.blur();
  await drawn(d, 4.5);
  const blurs = new Set(await seen.jsonValue());
  expect(blurs.has("4.5")).toBe(true);
  // Not the prepared solid's 2 mm, nor nothing.
  for (const old of ["2", "none"]) expect(blurs.has(old), old).toBe(false);
  // Once prepared, the next edit starts from that solid.
  await prepare(d);
  await set(d, "Blur radius (mm)", "5");
  await drawn(d, 5);
});

test("canceling leaves the drawing, and leaving ends its drafts", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    const live = ((window as any).__live = new Set());
    const post = Worker.prototype.postMessage,
      end = Worker.prototype.terminate;
    Worker.prototype.postMessage = function (m: any, ...rest: any[]) {
      if (m?.planarSolid) live.add(this);
      return (post as any).call(this, m, ...rest);
    };
    Worker.prototype.terminate = function () {
      live.delete(this);
      return end.call(this);
    };
  });
  const d = await openLink(page, crowded());
  await expect(d.getByRole("status")).toContainText("Prepared", {
    timeout: 60_000,
  });
  await set(d, "Blur radius (mm)", "1");
  await drawn(d, 1);
  await d.getByRole("button", { name: "Prepare solid" }).click();
  await d.getByRole("button", { name: "Cancel" }).click();
  await expect(d.getByRole("status")).toContainText("Canceled");
  await drawn(d, 1);
  await expect(save(d)).toBeDisabled();
  await prepare(d);
  await expect(save(d)).toBeEnabled();
  await set(d, "Blur radius (mm)", "0.9");
  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(d).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => (window as any).__live.size))
    .toBe(0);
});

test("a link carries the density, older links open without one, and a damaged one is refused", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const all = {
    blur: 2.5,
    high: 4,
    full: 3,
    count: "lines",
    transfer: "log",
  } as const;
  const d = await openLink(page, crowded(all));
  await drawn(d, 2.5);
  await expect(field(d, "Lines are")).toHaveValue("lines");
  await expect(field(d, "Height from density")).toHaveValue("log");
  await set(d, "High rise (mm)", "5");
  const url = await copied(page, d);
  expect(wireStudy(url.hash.slice(3)).physical).toMatchObject({
    open: true,
    density: { ...all, high: 5 },
  });
  await page.goto("about:blank");
  await page.goto(url.pathname + url.search + url.hash);
  await drawn(relief(page), 2.5);
  await expect(field(relief(page), "High rise (mm)")).toHaveValue("5");
  for (const density of [
    { blur: 0.1, high: 6 },
    { blur: 2, high: 2001 },
    { blur: 2 },
    { blur: 2, high: 6, count: "points" },
    { blur: 2, high: 6, kernel: "gaussian" },
  ]) {
    await openLink(page, { ...defaultRelief("curve"), density } as never);
    await expect(page.getByText(/physical\.density/)).toBeVisible();
    await expect(relief(page)).toHaveCount(0);
  }
});

test("a hidden seat goes behind the surface, and a detail cuts through it", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const d = await openLink(page, crowded());
  await field(d, "Back").selectOption("keyhole");
  await d.getByRole("checkbox", { name: "Thicken the back" }).check();
  await prepare(d);
  await expect(d.locator(".lace-workshop-verdict")).toHaveText(
    "Validated: every required check passes.",
  );
  await d.getByRole("button", { name: "Back", exact: true }).click();
  await expect(surface(d)).toHaveCount(0);
  await expect(slider(d)).toHaveCount(0);
  await d.getByRole("button", { name: "Front", exact: true }).click();
  await expect(surface(d)).toBeVisible();
  await d.getByRole("button", { name: "Print a detail…" }).click();
  const p = d.getByRole("region", { name: "Print a detail" });
  await expect(d.locator(".detail-region-overlay polygon")).toHaveCount(1);
  for (const [name, value] of [
    ["Center x", "0"],
    ["Center y", "40"],
    ["Width", "30"],
    ["Depth", "30"],
  ])
    await set(p, name, value);
  await expect(p.getByRole("status")).toHaveText("Cut and validated.", {
    timeout: 60_000,
  });
  await p.getByRole("button", { name: "Back to the whole piece" }).click();
  await expect(surface(d)).toBeVisible();
});

test("the surface's inks and legend follow the color scheme, tilted and from above without WebGL", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { plotPalette } = await import("../web/palette");
  await page.goto("/");
  await chooseColorScheme(page, "forest");
  // Where the browser cannot draw the surface, the plaque's own top view does.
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
  const d = await openLink(page, crowded());
  await expect(d.getByText(/^The tilted view:/)).toBeVisible({
    timeout: 30_000,
  });
  const p = plotPalette(false, "forest");
  const css = (hex: string) =>
    `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
  const swatch = (name: string) =>
    d
      .locator(".garden-legend .legend-entry", { hasText: name })
      .locator(".base-dot")
      .first()
      .evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(await swatch("Full height")).toBe(css(p.derived));
  expect(await swatch("Low")).toBe(css(p.base));
  const canvas = d.locator(".lace-workshop-canvas");
  await expect(canvas).toBeVisible();
  // The cusp stands at full height; the plaque's rim is floor.
  const at = (x: number) =>
    canvas.evaluate((c: HTMLCanvasElement, x) => {
      const k = (c.width / 2 - 8) / 60;
      return [
        ...c
          .getContext("2d")!
          .getImageData(c.width / 2 + x * k, c.height / 2, 1, 1).data,
      ].slice(0, 3);
    }, x);
  const rgb = (hex: string) =>
    [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const near = (a: number[], b: number[]) =>
    Math.max(...a.map((v, i) => Math.abs(v - b[i])));
  await expect
    .poll(async () => {
      const row = await Promise.all(
        Array.from({ length: 21 }, (_, i) => at(-30 + i)),
      );
      return Math.min(...row.map((c) => near(c, rgb(p.derived))));
    })
    .toBeLessThan(6);
});

test("a density's request names only what it uses, and its section reads the transfer", () => {
  const source = studyRelief(presetStudy(cardioid), "Chords")!;
  const q = reliefRequest(source as never, {
    ...crowded(),
    line: 7,
    relief: 9,
    rim: "frame",
    simplify: true,
    faceDown: true,
    tolerance: 0.5,
    roles: ["curve"],
  });
  expect(q.design).toEqual({
    treatment: "raised",
    line: 2,
    floor: 1.6,
    relief: 1.2,
  });
  expect(q.rim).toBe("open");
  for (const k of ["roles", "tolerance", "climb", "colors"])
    expect(q).not.toHaveProperty(k);
  // A climb the study can make comes first; a groove has neither.
  const evolute = studyRelief(presetStudy(0), "Ellipse")! as never;
  const both = { ...crowded(), climb: { high: 5 } };
  expect(reliefRequest(evolute, both)).not.toHaveProperty("density");
  expect(
    reliefRequest(evolute, { ...both, treatment: "recessed" }),
  ).not.toHaveProperty("density");
  // A tenth of full density: a tenth of the height, or half by the logarithm.
  expect(crowdedShare("linear", 0.1)).toBeCloseTo(0.1, 12);
  expect(crowdedShare("log", 0.1)).toBeCloseTo(
    Math.log10(1 + 99 * 0.1) / 2,
    12,
  );
  expect([crowdedShare("log", 7), crowdedShare("linear", -1)]).toEqual([1, 0]);
  expect([
    ...sectionAt(
      Float32Array.from({ length: 360 }, (_, i) => i),
      3,
    ),
  ]).toEqual([6, 7]);
  // A circle of 10 mm about (5, 0), its gap never joined.
  const circle = Float32Array.from(
    Array.from({ length: 200 }, (_, i) => {
      const a = 0.3 + (i / 199) * (2 * Math.PI - 0.6);
      return i === 100 ? [NaN, NaN] : [5 + 10 * Math.cos(a), 10 * Math.sin(a)];
    }).flat(),
  );
  const crossings = envelopeCrossings(circle, 90, 60).sort((a, b) => a - b);
  expect(crossings).toHaveLength(2);
  expect(crossings[1]).toBeCloseTo(Math.sqrt(75), 1);
  expect(crossings[0]).toBeCloseTo(-Math.sqrt(75), 1);
  expect(envelopeCrossings(circle, 0, 60)).toHaveLength(0);
});
