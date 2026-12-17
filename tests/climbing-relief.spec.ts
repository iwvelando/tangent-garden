import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { presetStudy } from "../web/planar-link";
import { defaultRelief, type ReliefPhysical } from "../web/relief/model";
import { writeStudyLink } from "../web/study-link";
import { chooseColorScheme } from "./helpers";
import { wireStudy } from "./study-link-wire";
import { readModel } from "./threemf";
import { checkSplitWorkspace, splitSizes } from "./workspace-checks";

// Normals that rise to their own centers of curvature (#768): the crown's
// example, the Heights control and when it applies, the tilted view and one
// normal followed in it, what is saved and what a link carries. The solid's
// heights are physical/climb_test.go's.

const relief = (page: Page) =>
  page.getByRole("dialog", { name: "A printable relief" });
const field = (d: Locator, label: string) =>
  d.getByLabel(label, { exact: true });
async function prepared(d: Locator) {
  await expect(d.locator(".lace-workshop-view")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 90_000 },
  );
  await expect(d.getByRole("status")).toContainText("Prepared");
  return d.getByRole("region", { name: "Solid report" });
}
async function prepare(d: Locator) {
  await d.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  return prepared(d);
}
async function openCrown(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const g = page.getByRole("dialog", { name: "Notebook examples" });
  await g.getByRole("searchbox").fill("crown of curvature");
  await g.locator("[data-relief-example]").click();
  await g.waitFor({ state: "hidden" });
  const d = relief(page);
  await prepared(d);
  return d;
}
const tilted = (d: Locator) => d.locator("canvas#relief-artwork");
// The messages posted to the workers that prepare a relief.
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
const openLink = async (page: Page, physical: ReliefPhysical, study = 0) => {
  await page.goto(
    `/?study=2d#s=${await writeStudyLink("2d", { ...presetStudy(study), physical: { ...physical, open: true } })}`,
  );
  return relief(page);
};

test("the crown opens from its card, tilted and validated, and saves the solid it shows", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const d = await openCrown(page);
  await expect(d.locator(".lace-workshop-verdict")).toHaveText(
    "Validated: every required check passes.",
  );
  await expect(field(d, "Heights")).toHaveValue("centers");
  await expect(field(d, "Low rise (mm)")).toHaveValue("1.2");
  await expect(field(d, "High rise (mm)")).toHaveValue("9.2");
  const report = d.getByRole("region", { name: "Solid report" });
  await expect(report).toContainText(
    "The curve and frame stand at 2.8 mm and the evolute at 10.8 mm; each normal climbs from one to the other. The floor's top is at 1.6 mm.",
  );
  await expect(report).toContainText("narrowest of 91 kept");
  await expect(
    report.locator("li", { hasText: "Climb from low to high" }),
  ).toContainText("8 mm, needs 0.2 mm");
  await report.getByText("Construction and work").click();
  await expect(report).toContainText(
    /The top is \d+ regions, each one plane, with 2\d,\d{3} mm² of upright wall/,
  );
  await expect(report).toContainText("54 layers");
  await expect(tilted(d)).toHaveAttribute("aria-busy", "false");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    d.getByRole("button", { name: "Save 3MF ↓" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe(
    "the-crown-of-curvature-raised-200mm.3mf",
  );
  const model = readModel(readFileSync(await download.path()));
  expect(model.unit).toBe("millimeter");
  expect(model.bodies).toBe(1);
  expect(model.low).toBe(0);
  expect(model.size[2]).toBeCloseTo(10.8, 9);
  expect(model.settings.climb).toEqual({ high: 9.2 });
  expect(model.settings.design).toMatchObject({ floor: 1.6, relief: 1.2 });
  expect(String(model.triangles)).toBe(
    await tilted(d).getAttribute("data-triangles"),
  );
  // Returning leaves the ellipse and its normals, and Make physical opens
  // the same crown again.
  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(page.getByLabel("x(t)", { exact: true })).toHaveValue(
    "2*cos(t)",
  );
  const entry = page.getByRole("button", { name: "Make physical…" });
  await expect(entry).toBeEnabled();
  await entry.click();
  await expect(field(relief(page), "High rise (mm)")).toHaveValue("9.2");
});

test("turning, lighting and following a normal change only the view", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await watchRequests(page);
  const d = await openCrown(page);
  const save = d.getByRole("button", { name: "Save 3MF ↓" });
  const asked = (await requests(page)).length;
  const picture = () =>
    tilted(d).evaluate((c: HTMLCanvasElement) => c.toDataURL());
  const before = await picture();
  const box = (await tilted(d).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2, {
    steps: 4,
  });
  await page.mouse.up();
  const turned = await picture();
  expect(turned).not.toBe(before);
  await d.getByLabel("Light from").fill("40");
  await expect.poll(picture).not.toBe(turned);
  // One normal, followed from the curve to its center. The first lies on
  // the long axis: 4.5 units at about 31.9 mm each.
  const follow = d.getByLabel("Follow a normal");
  await follow.fill("1");
  const note = d.getByTestId("followed-normal");
  await expect(note).toContainText("Normal 1 of 48 runs 143 mm");
  await expect(note).toContainText("from 2.8 mm to 10.8 mm high");
  await follow.fill("13");
  await expect(note).toContainText("Normal 13 of 48");
  await expect(d.locator(".relief-followed path").first()).toHaveAttribute(
    "d",
    /^M/,
  );
  // Reset returns the opening view; nothing was prepared or set aside.
  await d.getByRole("button", { name: "Reset view" }).click();
  await d.getByRole("button", { name: "From above" }).click();
  await expect(tilted(d)).toHaveCount(0);
  await expect(d.locator(".lace-workshop-canvas")).toBeVisible();
  await d.getByRole("button", { name: "Tilted" }).click();
  await expect(note).toContainText("Normal 13 of 48");
  await expect(save).toBeEnabled();
  await expect(d.getByRole("status")).not.toContainText("Settings changed");
  expect((await requests(page)).length).toBe(asked);
});

test("a study's normals rise when asked, and one height restores its lines", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await watchRequests(page);
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Make physical…" }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Make physical…" }).click();
  const d = relief(page);
  await prepared(d);
  // The default is the plaque of before: one height, seen from above.
  await expect(field(d, "Heights")).toHaveValue("one");
  await expect(field(d, "Relief (mm)")).toHaveValue("1.2");
  await expect(field(d, "High rise (mm)")).toHaveCount(0);
  await expect(tilted(d)).toHaveCount(0);
  await expect(d.getByRole("button", { name: "Tilted" })).toHaveCount(0);
  expect((await requests(page)).at(-1)).not.toHaveProperty("climb");
  await field(d, "Lines").selectOption("curve");
  await field(d, "Heights").selectOption("centers");
  // Rising draws what rises.
  await expect(field(d, "Lines")).toHaveValue("both");
  await expect(
    d.getByRole("checkbox", { name: "Construction lines" }),
  ).toBeChecked();
  await expect(field(d, "High rise (mm)")).toHaveValue("9.2");
  await d
    .getByRole("checkbox", { name: "Remove features below the minimums" })
    .check();
  const high = field(d, "High rise (mm)");
  await high.fill("3+pi");
  await high.blur();
  // An open rim has no frame to stand anywhere.
  await field(d, "Rim").selectOption("open");
  await expect(await prepare(d)).toContainText(
    "The curve stands at 2.8 mm and the evolute at 7.74159 mm; each normal climbs from one to the other.",
  );
  expect((await requests(page)).at(-1)).toMatchObject({
    climb: { high: 3 + Math.PI },
    roles: ["curve", "construction", "construction-lines"],
  });
  await expect(tilted(d)).toBeVisible();
  // Too low a high rise, no floor and a face on the bed are each refused
  // under their own control.
  await high.fill("1");
  await high.blur();
  await d.getByRole("button", { name: "Prepare solid" }).click();
  await expect(d.getByRole("alert")).toHaveText(
    "The high rise must be above the low rise.",
  );
  await expect(high).toHaveAttribute("aria-invalid", "true");
  await high.fill("6");
  await high.blur();
  const floor = field(d, "Floor (mm)");
  await floor.fill("0");
  await floor.blur();
  await d.getByRole("button", { name: "Prepare solid" }).click();
  await expect(d.getByRole("alert")).toHaveText(
    "A climbing relief needs a floor.",
  );
  await expect(floor).toHaveAttribute("aria-invalid", "true");
  await floor.fill("1.6");
  await floor.blur();
  const down = d.getByRole("checkbox", { name: "Face down" });
  await down.check();
  await d.getByRole("button", { name: "Prepare solid" }).click();
  await expect(d.getByRole("alert")).toHaveText(
    "A climbing relief prints face up.",
  );
  await expect(down).toHaveAttribute("aria-invalid", "true");
  await down.uncheck();
  // Back to one height: the lines chosen before, and the rise kept for the
  // next time.
  await field(d, "Heights").selectOption("one");
  await expect(field(d, "Lines")).toHaveValue("curve");
  await expect(
    d.getByRole("checkbox", { name: "Construction lines" }),
  ).not.toBeChecked();
  await prepare(d);
  expect((await requests(page)).at(-1)).not.toHaveProperty("climb");
  await expect(d.locator(".lace-workshop-canvas")).toBeVisible();
  await field(d, "Heights").selectOption("centers");
  await expect(field(d, "High rise (mm)")).toHaveValue("6");
  // Lines chosen while rising stay as chosen.
  await field(d, "Lines").selectOption("construction");
  await field(d, "Heights").selectOption("one");
  await expect(field(d, "Lines")).toHaveValue("construction");
});

test("Heights says where a rise does not apply, and sends none", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await watchRequests(page);
  const { presets } = await import("../web/presets");
  const pedal = presets.findIndex((p) => p.title === "Ellipse & its pedal");
  const d = await openLink(
    page,
    { ...defaultRelief("curve"), climb: { high: 5 } },
    pedal,
  );
  await prepared(d);
  const heights = field(d, "Heights");
  await expect(heights).toBeDisabled();
  await expect(heights).toHaveValue("one");
  await expect(
    d.getByText(
      "Only an evolute's normals can rise, each to its own center of curvature.",
    ),
  ).toBeVisible();
  expect((await requests(page)).at(-1)).not.toHaveProperty("climb");
  // Grooves keep one depth; the rise returns with raised lines.
  const crown = await openLink(page, {
    ...defaultRelief("curve"),
    treatment: "recessed",
    climb: { high: 5 },
  });
  await prepared(crown);
  await expect(field(crown, "Heights")).toBeDisabled();
  await expect(
    crown.getByText("Grooves keep one depth. Choose raised lines to rise."),
  ).toBeVisible();
  await field(crown, "Treatment").selectOption("raised");
  await expect(field(crown, "Heights")).toHaveValue("centers");
  const high = field(crown, "High rise (mm)");
  await expect(high).toHaveValue("5");
  // Left empty, it holds the solid back under its own field; where no line
  // rises that field is gone, and neither the solid nor a link waits for it.
  const prepares = crown.getByRole("button", {
    name: /^Prepare (solid|again)$/,
  });
  const copy = crown.getByRole("button", { name: "Copy link" });
  await high.fill("");
  await high.blur();
  await expect(high).toHaveAttribute("aria-invalid", "true");
  await expect(prepares).toBeDisabled();
  await expect(copy).toBeDisabled();
  await field(crown, "Treatment").selectOption("recessed");
  await expect(high).toHaveCount(0);
  await expect(crown.getByRole("alert")).toHaveCount(0);
  await expect(prepares).toBeEnabled();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await copy.click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain("#s=");
  const url = new URL(
    await page.evaluate(() => navigator.clipboard.readText()),
  );
  expect(wireStudy(url.hash.slice(3)).physical).toMatchObject({
    treatment: "recessed",
    climb: { high: 9.2 },
  });
  await field(crown, "Treatment").selectOption("raised");
  await expect(field(crown, "Heights")).toHaveValue("centers");
  await expect(high).toHaveValue("9.2");
  await expect(prepares).toBeEnabled();
});

test("a normal past the disk is said to lie outside it, not under higher lines", async ({
  page,
}) => {
  test.setTimeout(120_000);
  // The ellipse's upper right alone: normal 25 starts at its far end, (−2, 0).
  const d = await openLink(page, {
    ...defaultRelief("curve"),
    roles: ["curve", "construction", "construction-lines"],
    climb: { high: 5 },
    disk: { x: 1.2, y: 1.9, radius: 1 },
  });
  await prepared(d);
  const follow = d.getByLabel("Follow a normal");
  const note = d.getByTestId("followed-normal");
  const marked = d.locator(".relief-followed path");
  await follow.fill("25");
  await expect(note).toContainText("Normal 25 of 48");
  await expect(note).toContainText("It lies outside the disk.");
  await expect(note).not.toContainText("Higher lines cover");
  await expect(marked).toHaveAttribute("d", "");
  await follow.fill("7");
  await expect(note).toContainText("Normal 7 of 48");
  await expect(note).not.toContainText("outside");
  await expect(marked).toHaveAttribute("d", /^M/);
});

test("a link carries the edited rise, older links open at one height and a damaged one is refused", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const d = await openCrown(page);
  const high = field(d, "High rise (mm)");
  await high.fill("7.5");
  await high.blur();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await d.getByRole("button", { name: "Copy link" }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain("#s=");
  const url = new URL(
    await page.evaluate(() => navigator.clipboard.readText()),
  );
  expect(wireStudy(url.hash.slice(3)).physical).toMatchObject({
    open: true,
    diameter: 200,
    relief: 1.2,
    climb: { high: 7.5 },
  });
  await page.goto("about:blank");
  await page.goto(url.pathname + url.search + url.hash);
  const again = relief(page);
  await prepared(again);
  await expect(field(again, "High rise (mm)")).toHaveValue("7.5");
  await expect(tilted(again)).toBeVisible();

  const old = await openLink(page, defaultRelief("curve"));
  await prepared(old);
  await expect(field(old, "Heights")).toHaveValue("one");
  await expect(tilted(old)).toHaveCount(0);

  for (const climb of [{ high: 2001 }, { high: 5, low: 1 }, {}]) {
    const token = await writeStudyLink("2d", {
      ...presetStudy(0),
      physical: { ...defaultRelief("curve"), climb, open: true },
    } as never);
    await page.goto("about:blank");
    await page.goto(`/?study=2d#s=${token}`);
    await expect(page.getByText(/physical\.climb/)).toBeVisible();
    await expect(relief(page)).toHaveCount(0);
  }
});

test("a canceled rise leaves the last solid, and preparing again finishes it", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const d = await openCrown(page);
  const was = await tilted(d).getAttribute("data-triangles");
  await field(d, "Grid step (mm)").fill("0.3");
  await field(d, "Grid step (mm)").blur();
  await d.getByRole("button", { name: "Prepare solid" }).click();
  await d.getByRole("button", { name: "Cancel" }).click();
  await expect(d.getByRole("status")).toContainText("Canceled");
  await expect(tilted(d)).toHaveAttribute("data-triangles", was!);
  await expect(tilted(d)).toHaveAttribute("data-stale", "true");
  await prepare(d);
  expect(await tilted(d).getAttribute("data-triangles")).not.toBe(was);
  await expect(tilted(d)).not.toHaveAttribute("data-stale", "true");
});

test("the climb's inks and legend follow the color scheme in both views", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { plotPalette } = await import("../web/palette");
  await page.goto("/");
  await chooseColorScheme(page, "forest");
  const d = await openCrown(page);
  const p = plotPalette(false, "forest");
  const swatch = (name: string) =>
    d
      .locator(".garden-legend .legend-entry", { hasText: name })
      .locator(".base-dot")
      .first()
      .evaluate((e) => getComputedStyle(e).backgroundColor);
  const css = (hex: string) =>
    `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
  for (const view of ["Tilted", "From above"]) {
    await d.getByRole("button", { name: view }).click();
    expect(await swatch("Low")).toBe(css(p.base));
    expect(await swatch("High")).toBe(css(p.derived));
  }
  // From above, the crown's middle normals run from the low ink to the high
  // one: the ellipse's end is the low ink's and the evolute's cusp the high.
  const at = (x: number, y: number) =>
    d.locator(".lace-workshop-canvas").evaluate(
      (c: HTMLCanvasElement, [x, y]) => {
        const k = (c.width / 2 - 8) / 100;
        return [
          ...c
            .getContext("2d")!
            .getImageData(c.width / 2 + x * k, c.height / 2 - y * k, 1, 1).data,
        ].slice(0, 3);
      },
      [x, y] as const,
    );
  const rgb = (hex: string) =>
    [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const near = (a: number[], b: number[]) =>
    Math.max(...a.map((v, i) => Math.abs(v - b[i])));
  // 31.87 mm a unit: the cusp at −2.5 and the frame, 99 mm out.
  expect(near(await at(-2.5 * 31.87, 0), rgb(p.derived))).toBeLessThan(12);
  expect(near(await at(0, 99), rgb(p.base))).toBeLessThan(12);
});

test("a hidden seat goes behind a climb, and a detail cuts through its slopes", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const d = await openCrown(page);
  await field(d, "Back").selectOption("keyhole");
  await d.getByRole("checkbox", { name: "Thicken the back" }).check();
  const report = await prepare(d);
  await expect(d.locator(".lace-workshop-verdict")).toHaveText(
    "Validated: every required check passes.",
  );
  // The floor grew to the seat's backing, 1.6 to 6.6 mm, and every top with
  // it: the rises above it are as asked.
  await expect(report).toContainText(
    /The curve and frame stand at ([\d.]+) mm and the evolute at/,
  );
  const [low, high, rest] = (await report.textContent())!
    .match(
      /frame stand at ([\d.]+) mm and the evolute at ([\d.]+) mm.*?floor's top is at ([\d.]+) mm/,
    )!
    .slice(1)
    .map(Number);
  expect(rest).toBeGreaterThan(1.6);
  expect(low - rest).toBeCloseTo(1.2, 6);
  expect(high - rest).toBeCloseTo(9.2, 6);
  // The back is drawn in place of either front view.
  await d.getByRole("button", { name: "Back", exact: true }).click();
  await expect(tilted(d)).toHaveCount(0);
  await expect(d.getByRole("button", { name: "Tilted" })).toHaveCount(0);
  await d.getByRole("button", { name: "Front", exact: true }).click();
  await expect(tilted(d)).toBeVisible();
  // A detail places its region from above, then cuts the crown's middle.
  await d.getByRole("button", { name: "Print a detail…" }).click();
  const p = d.getByRole("region", { name: "Print a detail" });
  await expect(d.locator(".detail-region-overlay polygon")).toHaveCount(1);
  for (const [name, value] of [
    ["Center x", "20"],
    ["Center y", "15"],
    ["Width", "40"],
    ["Depth", "40"],
  ]) {
    await field(p, name).fill(value);
    await field(p, name).blur();
  }
  await expect(p.getByRole("status")).toHaveText("Cut and validated.", {
    timeout: 60_000,
  });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    p.getByRole("button", { name: "Save detail 3MF ↓" }).click(),
  ]);
  const model = readModel(readFileSync(await download.path()));
  expect(model.size[0]).toBeCloseTo(40, 6);
  expect(model.size[2]).toBeLessThanOrEqual(high + 1e-9);
  expect(model.size[2]).toBeGreaterThan(low);
  expect(model.settings.climb).toEqual({ high: 9.2 });
  await p.getByRole("button", { name: "Back to the whole piece" }).click();
  await expect(tilted(d)).toBeVisible();
});

for (const size of splitSizes)
  test(`the tilted crown opens split at ${size.width} × ${size.height}, its settings beside it`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(size);
    const d = await openCrown(page);
    await checkSplitWorkspace(page, d, {
      back: d.getByRole("button", { name: "Return to study", exact: true }),
      drawings: tilted(d),
      aspect: 4 / 3,
      least: 130,
      inView: [],
      first: d.locator(".workspace-panel :is(input, select)").first(),
    });
  });

test("on a phone the tilted view and its sliders fit the width, and the followed line stays on the relief", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 375, height: 812 });
  const d = await openCrown(page);
  expect(
    await d.evaluate((e) => e.scrollWidth - e.clientWidth),
  ).toBeLessThanOrEqual(0);
  const frame = (await tilted(d).boundingBox())!;
  expect(frame.width / frame.height).toBeCloseTo(4 / 3, 1);
  for (const name of ["Light from", "Follow a normal"]) {
    const box = (await d.getByLabel(name).boundingBox())!;
    expect(box.width).toBeGreaterThan(120);
    expect(box.x + box.width).toBeLessThanOrEqual(375);
  }
  // The overlay shares the canvas's frame, so the marked line runs along
  // raised lines: every point of it lies on the drawing, not the page.
  const overlay = (await d.locator(".relief-followed").boundingBox())!;
  expect(Math.abs(overlay.width - frame.width)).toBeLessThan(1);
  expect(Math.abs(overlay.height - frame.height)).toBeLessThan(1);
  // Scrubbing the normal never disables or restyles a button.
  const changes = await d.evaluateHandle((e) => {
    const seen: string[] = [];
    new MutationObserver((m) =>
      m.forEach((x) => seen.push((x.target as HTMLElement).textContent!)),
    ).observe(e, {
      subtree: true,
      attributes: true,
      attributeFilter: ["disabled"],
    });
    return seen;
  });
  const slider = (await d.getByLabel("Follow a normal").boundingBox())!;
  const y = slider.y + slider.height / 2;
  await page.mouse.move(slider.x + slider.width * 0.15, y);
  await page.mouse.down();
  for (let k = 2; k < 10; k++)
    await page.mouse.move(slider.x + (slider.width * k) / 10, y);
  await page.mouse.up();
  await expect(d.getByTestId("followed-normal")).toContainText(
    /^Normal (39|4\d) of 48/,
  );
  expect(await changes.jsonValue()).toEqual([]);
});
