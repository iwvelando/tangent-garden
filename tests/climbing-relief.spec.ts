import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { presetStudy } from "../web/planar-link";
import { climbOf } from "../web/relief/climb";
import {
  defaultRelief,
  reliefProblem,
  type ReliefPhysical,
  type ReliefSource,
} from "../web/relief/model";
import {
  clearStarts,
  fittingRisers,
  riserText,
  type RiserReport,
} from "../web/relief/risers";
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
  await g.locator('[data-relief-example="0"]').click();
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

test("a wall that closes on the way to the landings never passes for level ground", async () => {
  const { pairedCorners } = await import("../web/paths/viewer");
  const read = (points: number[][]) => {
    const f = new Float32Array(
      pairedCorners(new Float32Array(points.flat()), () => [0, 0, 0]),
    );
    return { normal: [...f.slice(3, 6)], to: [...f.slice(7, 9)] };
  };
  // Corners along one upright wall about 97 mm out, as 32-bit numbers round
  // them: flat at the landings' end, where it must keep the wall's normal.
  const on = (u: number) => [97.1234567 - 0.3 * u, 12.7654321 + 0.7 * u];
  let rounded = 0;
  for (let k = 1; k < 40; k++) {
    const [a, b, c] = [on(0), on(k / 41), on(k / 57 + 0.2)];
    const [p, q, r] = [a, b, c].map((x) => x.map(Math.fround));
    if ((q[0] - p[0]) * (r[1] - p[1]) !== (q[1] - p[1]) * (r[0] - p[0]))
      rounded++;
    const wall = read([
      [...a, 5, 6],
      [...b, 5.5, 6],
      [...c, 5.9, 6],
    ]);
    expect(wall.normal[2]).toBe(0);
    expect(wall.to).toEqual(wall.normal.slice(0, 2));
  }
  expect(rounded).toBeGreaterThan(10);
  // A slope turns level, and a riser of no height faces as it will.
  const slope = read([
    [0, 0, 5, 6],
    [2, 0, 5.4, 6],
    [0, 2, 5, 6],
  ]);
  expect(slope.normal[2]).toBeCloseTo(4, 5);
  expect(slope.normal[0]).toBeCloseTo(-0.8, 5);
  expect(slope.to.map(Math.abs)).toEqual([0, 0]);
  const riser = read([
    [90, 1, 5, 4],
    [90, 3, 5, 4],
    [90, 3, 5, 6],
  ]);
  expect(riser.normal).toEqual([4, 0, 0]);
  expect(riser.to).toEqual([4, 0]);
});

// Two pictures of one size, as the share of pixels that differ by more than
// a tenth of the range in any channel.
const differing = (page: Page, a: string, b: string) =>
  page.evaluate(
    async ([a, b]) => {
      const read = async (url: string) => {
        const image = new Image();
        image.src = url;
        await image.decode();
        const c = document.createElement("canvas");
        c.width = image.width;
        c.height = image.height;
        const g = c.getContext("2d")!;
        g.drawImage(image, 0, 0);
        return g.getImageData(0, 0, c.width, c.height).data;
      };
      const [x, y] = [await read(a), await read(b)];
      if (x.length !== y.length) return 1;
      let off = 0;
      for (let i = 0; i < x.length; i += 4)
        if ([0, 1, 2].some((k) => Math.abs(x[i + k] - y[i + k]) > 25)) off++;
      return (4 * off) / x.length;
    },
    [a, b],
  );

test("terraces cut the climb into landings, and a slider runs from the smooth slopes to them under one camera", async ({
  page,
}) => {
  test.setTimeout(150_000);
  await watchRequests(page);
  const d = await openCrown(page);
  const picture = () =>
    tilted(d).evaluate((c: HTMLCanvasElement) => c.toDataURL());
  await expect(field(d, "Climb")).toHaveValue("smooth");
  await expect(field(d, "Landings")).toHaveCount(0);
  await expect(d.getByLabel("Smooth to terraced")).toHaveCount(0);
  await expect(d.getByLabel("Show a landing")).toHaveCount(0);
  await expect(d.getByTestId("landing-note")).toHaveCount(0);
  // A view of the maker's own, kept throughout.
  await tilted(d).focus();
  for (const key of ["ArrowLeft", "ArrowLeft", "ArrowUp", "+"])
    await page.keyboard.press(key);
  // Beside the terraces' own notes the drawing is smaller: hold its size.
  await tilted(d).evaluate((c) => {
    Object.assign((c.parentElement as HTMLElement).style, {
      width: "480px",
      height: "360px",
    });
  });
  await page.waitForTimeout(100);
  const slopes = await picture();
  await field(d, "Climb").selectOption("terraces");
  await expect(field(d, "Landings")).toHaveValue("6");
  const report = await prepare(d);
  expect((await requests(page)).at(-1)).toMatchObject({
    climb: { high: 9.2, levels: 6 },
  });
  await expect(d.locator(".lace-workshop-verdict")).toHaveText(
    "Validated: every required check passes.",
  );
  await expect(report).toContainText(
    "The curve and frame stand at 2.8 mm and the evolute at 10.8 mm; each normal climbs from one to the other in 6 landings.",
  );
  await expect(
    report.locator("li", { hasText: "Rise per landing" }),
  ).toContainText("1.6 mm, needs 0.2 mm");
  await report.getByText("Each landing's layers").click();
  await expect(
    report.getByRole("list", { name: "Each landing" }).locator("li"),
  ).toHaveText([
    /^2\.8 mm high, layers 9–14; 2,9\d\d mm² shows\.$/,
    /^4\.4 mm high, layers 15–22; 1,5\d\d mm² shows\.$/,
    /^6 mm high, layers 23–30; 1,4\d\d mm² shows\.$/,
    /^7\.6 mm high, layers 31–38; 1,6\d\d mm² shows\.$/,
    /^9\.2 mm high, layers 39–46; 1,3\d\d mm² shows\.$/,
    /^10\.8 mm high, layers 47–54; 8\d\d mm² shows\.$/,
  ]);
  // The slider's smooth end is the smooth solid as it was, its last step
  // all but the landings' own solid, and the frame never moves.
  const slide = d.getByLabel("Smooth to terraced");
  const note = d.getByTestId("landing-note");
  await expect(slide).toHaveValue("100");
  const landings = await picture();
  const frame = await tilted(d).boundingBox();
  await slide.fill("0");
  await expect(note).toContainText(
    "Drawn as the smooth climb; the file holds the landings.",
  );
  // Measured: 0.06%, against 4.3% between the two solids.
  expect(await differing(page, slopes, await picture())).toBeLessThan(0.003);
  expect(await differing(page, slopes, landings)).toBeGreaterThan(0.02);
  await slide.fill("50");
  await expect(note).toContainText("Drawn 50% terraced");
  const between = await picture();
  expect(await differing(page, slopes, between)).toBeGreaterThan(0.008);
  expect(await differing(page, landings, between)).toBeGreaterThan(0.008);
  await slide.fill("99");
  expect(await differing(page, landings, await picture())).toBeLessThan(0.006);
  expect(await tilted(d).boundingBox()).toEqual(frame);
  // None of it reaches the file, which holds the landings on whole layers.
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    d.getByRole("button", { name: "Save 3MF ↓" }).click(),
  ]);
  const model = readModel(readFileSync(await download.path()));
  expect(model.bodies).toBe(1);
  expect(model.size[2]).toBeCloseTo(10.8, 9);
  expect(model.settings.climb).toEqual({ high: 9.2, levels: 6 });
  expect(String(model.triangles)).toBe(
    await tilted(d).getAttribute("data-triangles"),
  );
  // Smooth again, with the same view.
  await d.getByRole("button", { name: "Reset view" }).click();
  await expect(slide).toHaveValue("100");
  await field(d, "Climb").selectOption("smooth");
  await expect(field(d, "Landings")).toHaveCount(0);
  await prepare(d);
  expect((await requests(page)).at(-1).climb).toEqual({ high: 9.2 });
  await expect(slide).toHaveCount(0);
});

test("a landing is shown alone in either view, with its height, layers and area", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const d = await openLink(page, {
    ...defaultRelief("curve"),
    simplify: true,
    roles: ["curve", "construction", "construction-lines"],
    climb: { high: 9.2, levels: 6 },
  });
  await prepared(d);
  const picture = () =>
    tilted(d).evaluate((c: HTMLCanvasElement) => c.toDataURL());
  const show = d.getByLabel("Show a landing");
  const note = d.getByTestId("landing-note");
  await expect(note).toHaveText(
    "6 landings, from 2.8 mm to 10.8 mm high. Show one to see its height, layers and area.",
  );
  const all = await picture();
  const frame = await tilted(d).boundingBox();
  await show.fill("6");
  await expect(note).toContainText(
    /^Landing 6 of 6 stands 10\.8 mm high\. It prints on layers 47–54, and [\d.,]+ mm² of it shows\.$/,
  );
  await expect.poll(picture).not.toBe(all);
  // The landing keeps its ink all along the way from the smooth climb.
  await d.getByLabel("Smooth to terraced").fill("30");
  await expect(note).toContainText("Landing 6 of 6");
  await expect(note).toContainText("Drawn 30% terraced");
  await d.getByLabel("Smooth to terraced").fill("100");
  expect(await tilted(d).boundingBox()).toEqual(frame);
  // From above: the crest in its ink, the frame faded toward the page.
  await d.getByRole("button", { name: "From above" }).click();
  await expect(show).toHaveValue("6");
  const { plotPalette } = await import("../web/palette");
  const p = plotPalette(false);
  const { climbInk, mix } = await import("../web/plaque-view");
  const at = (x: number, y: number) =>
    d.locator(".lace-workshop-canvas").evaluate(
      (c: HTMLCanvasElement, [x, y]) => {
        const k = (c.width / 2 - 8) / 60;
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
  // The evolute's cusp, 2.5 units out where the 200 mm crown has 31.87 mm a
  // unit within its 98 mm.
  const cusp = [-2.5 * 31.87 * (58 / 98), 0] as const;
  const frameAt = [0, 59] as const;
  expect(near(await at(...cusp), rgb(climbInk(p, 1)))).toBeLessThan(12);
  expect(
    near(await at(...frameAt), rgb(mix(climbInk(p, 0), p.bg, 0.28))),
  ).toBeLessThan(12);
  await show.fill("1");
  await expect(note).toContainText("Landing 1 of 6 stands 2.8 mm high.");
  expect(near(await at(...frameAt), rgb(climbInk(p, 0)))).toBeLessThan(12);
  // Coarser layers: some levels share one, which the note and report say.
  // 2.8 mm is 7.5 layers after a 0.2 mm first one, and a half goes up.
  await field(d, "Landings").fill("41");
  await d.getByText("Printer bed and slicing").click();
  const layer = field(d, "Layer height (mm)");
  await layer.fill("0.4");
  await layer.blur();
  const report = await prepare(d);
  await show.fill("0");
  await expect(note).toContainText(
    "21 landings of the 41 asked for, from 3 mm to 11 mm high.",
  );
  await expect(
    report.locator("li", { hasText: "levels asked:" }),
  ).toContainText("share layer");
  await show.fill("2");
  await expect(note).toContainText(
    /It holds levels \d to \d, asked for at [\d.]+ to [\d.]+ mm, which share its top layer\./,
  );
});

test("a plaque with the evolute alone is one landing, noted at its own height and validated", async ({
  page,
}) => {
  const d = await openLink(page, {
    ...defaultRelief("curve"),
    simplify: true,
    rim: "open",
    roles: ["construction"],
    climb: { high: 9.2, levels: 6 },
  });
  const report = await prepared(d);
  await expect(d.getByTestId("landing-note")).toHaveText(
    "1 landing of the 6 asked for, 10.8 mm high.",
  );
  await expect(d.getByLabel("Show a landing")).toHaveCount(0);
  await expect(d.locator(".lace-workshop-verdict")).toHaveText(
    "Validated: every required check passes.",
  );
  await expect(
    report.locator("li", { hasText: "Rise per landing" }),
  ).toHaveCount(0);
});

test("landings are a whole number, kept through a smooth climb, and a link carries them", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const d = await openCrown(page);
  await field(d, "Climb").selectOption("terraces");
  const landings = field(d, "Landings");
  const prepares = d.getByRole("button", { name: /^Prepare (solid|again)$/ });
  const copy = d.getByRole("button", { name: "Copy link" });
  for (const bad of ["", "1", "2.5", "1001"]) {
    await landings.fill(bad);
    await expect(landings).toHaveAttribute("aria-invalid", "true");
    await expect(d.getByRole("alert")).toHaveText(
      "Landings must be a whole number, 2–1,000.",
    );
    await expect(prepares).toBeDisabled();
    await expect(copy).toBeDisabled();
  }
  // Smooth has no count to be wrong about; the last good one returns.
  await landings.fill("4");
  await field(d, "Climb").selectOption("smooth");
  await expect(d.getByRole("alert")).toHaveCount(0);
  await expect(prepares).toBeEnabled();
  await field(d, "Climb").selectOption("terraces");
  await expect(landings).toHaveValue("4");
  // One height sets the whole climb aside, landings included.
  await field(d, "Heights").selectOption("one");
  await field(d, "Heights").selectOption("centers");
  await expect(landings).toHaveValue("4");
  // The high rise keeps the count.
  const high = field(d, "High rise (mm)");
  await high.fill("6");
  await high.blur();
  await expect(landings).toHaveValue("4");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await copy.click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain("#s=");
  const url = new URL(
    await page.evaluate(() => navigator.clipboard.readText()),
  );
  expect(wireStudy(url.hash.slice(3)).physical).toMatchObject({
    climb: { high: 6, levels: 4 },
  });
  await page.goto("about:blank");
  await page.goto(url.pathname + url.search + url.hash);
  const again = relief(page);
  await prepared(again);
  await expect(field(again, "Climb")).toHaveValue("terraces");
  await expect(field(again, "Landings")).toHaveValue("4");
  await expect(again.getByTestId("landing-note")).toContainText("4 landings");
  // Where no line may rise the count goes with its field.
  await field(again, "Landings").fill("");
  await expect(
    again.getByRole("button", { name: /^Prepare (solid|again)$/ }),
  ).toBeDisabled();
  await field(again, "Treatment").selectOption("recessed");
  await expect(again.getByRole("alert")).toHaveCount(0);
  await field(again, "Treatment").selectOption("raised");
  await expect(field(again, "Landings")).toHaveValue("6");
});

// The steps' profile (#948): what a setting asks Go for, where it applies.
test("a riser is asked for only between landings, with a size only where it has one", () => {
  const source: ReliefSource = {
    kind: "curve",
    name: "",
    studies: [presetStudy(0)],
  };
  const asked = (climb: object) =>
    climbOf(source, { treatment: "raised", climb: { high: 9.2, ...climb } });
  expect(asked({ levels: 6 })).toEqual({ high: 9.2, levels: 6 });
  expect(asked({ levels: 6, riser: "foot", chamfer: 3 })).toEqual({
    high: 9.2,
    levels: 6,
    riser: "foot",
    chamfer: 3,
  });
  // A size not given is the opening one, and one left behind is not sent.
  expect(asked({ levels: 6, riser: "both" })).toMatchObject({ chamfer: 2 });
  expect(asked({ levels: 6, riser: "slope", chamfer: 3 })).toEqual({
    high: 9.2,
    levels: 6,
    riser: "slope",
  });
  expect(asked({ levels: 6, chamfer: 3 })).toEqual({ high: 9.2, levels: 6 });
  expect(asked({ riser: "foot", chamfer: 3 })).toEqual({ high: 9.2 });
  const problem = (climb: object) =>
    reliefProblem({
      ...defaultRelief("curve"),
      climb: { high: 9.2, levels: 6, ...climb },
    })?.field;
  for (const chamfer of [NaN, 0, 1.5, -2])
    expect(problem({ riser: "foot", chamfer })).toBe("climb.chamfer");
  expect(problem({ riser: "foot", chamfer: 1 })).toBeUndefined();
  expect(problem({ riser: "slope", chamfer: NaN })).toBeUndefined();
});

test("a riser too tall for its step is offered the sizes and profiles that fit", () => {
  const names = (riser: "foot" | "both", chamfer: number, least: number) =>
    fittingRisers({ riser, chamfer }, least).map((c) => c.name);
  expect(names("foot", 9, 8)).toEqual([
    "Foot chamfer, 7 layers",
    "Both edges, 3 layers",
    "Full slope",
    "Square",
  ]);
  expect(names("both", 4, 8)).toEqual([
    "Both edges, 3 layers",
    "Foot chamfer, 4 layers",
    "Full slope",
    "Square",
  ]);
  // Two layers hold a foot of one, and one holds neither.
  expect(names("both", 1, 2)).toEqual([
    "Foot chamfer, 1 layer",
    "Full slope",
    "Square",
  ]);
  expect(names("foot", 1, 1)).toEqual(["Full slope", "Square"]);
  const report: RiserReport = {
    kind: "slope",
    length: 1231.8,
    least: 8,
    crossed: [0, 12.3, 36, 77.6, 140.3],
    lost: [{ x: 0, y: 0, top: 6 }],
    lostArea: 1.234,
  };
  expect(clearStarts(report, 6)).toEqual([2]);
  expect(clearStarts({ ...report, crossed: undefined }, 4)).toEqual([2, 3, 4]);
  expect(riserText(report, 90, 100)).toBe(
    "Every step is one 45° slope from the upper landing's edge down, over 1,232 mm of edge. 90% of the landings stays level. 1 flat, 1.23 mm² in all, is left thinner than the finest wall; the drawing from above marks it.",
  );
});

test("the crown's steps take each profile under one camera, and the files hold it", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await watchRequests(page);
  const d = await openLink(page, {
    ...defaultRelief("curve"),
    simplify: true,
    roles: ["curve", "construction", "construction-lines"],
    climb: { high: 9.2, levels: 6 },
  });
  await prepared(d);
  const profile = field(d, "Riser profile"),
    chamfer = field(d, "Chamfer (layers)"),
    report = d.getByRole("region", { name: "Solid report" });
  // Older links and new terraces open square, with no size to enter.
  await expect(profile).toHaveValue("square");
  await expect(chamfer).toHaveCount(0);
  await expect(d.getByTestId("riser-report")).toHaveCount(0);
  await d.getByLabel("Light from").fill("120");
  await tilted(d).focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press("+");
  const picture = () =>
    tilted(d).evaluate((c: HTMLCanvasElement) => c.toDataURL());
  const looks = new Set([await picture()]);
  const file = async () => {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      d.getByRole("button", { name: "Save 3MF ↓" }).click(),
    ]);
    return readModel(readFileSync(await download.path()));
  };
  const square = await file();
  for (const [value, size, climb, says] of [
    ["foot", "2", { riser: "foot", chamfer: 2 }, "a 0.4 mm foot at 45°, over"],
    ["both", "2", { riser: "both", chamfer: 2 }, "its upper edge cut back"],
    ["slope", undefined, { riser: "slope" }, "one 45° slope"],
  ] as const) {
    await profile.selectOption(value);
    if (size) await expect(chamfer).toHaveValue(size);
    else await expect(chamfer).toHaveCount(0);
    await expect(d.getByTestId("chamfer-size")).toHaveCount(size ? 1 : 0);
    await prepare(d);
    expect((await requests(page)).at(-1).climb).toEqual({
      high: 9.2,
      levels: 6,
      ...climb,
    });
    await expect(d.getByTestId("riser-report")).toContainText(says);
    await expect(report).toContainText("Validated");
    await expect(d.getByLabel("Light from")).toHaveValue("120");
    looks.add(await picture());
    const model = await file();
    expect(model.settings.climb).toEqual({ high: 9.2, levels: 6, ...climb });
    expect(model.size).toEqual(square.size);
    expect(model.low).toBe(0);
    expect(String(model.triangles)).toBe(
      await tilted(d).getAttribute("data-triangles"),
    );
  }
  expect(looks.size).toBe(4);
  // A landing says what of it stays level, and the way from the smooth climb
  // still runs.
  await d.getByLabel("Show a landing").fill("3");
  await expect(d.getByTestId("landing-note")).toContainText(
    /Landing 3 of 6 stands 6 mm high\. It prints on layers 23–30, and \d+ of its \d+ mm² stays level\./,
  );
  await d.getByLabel("Show a landing").fill("0");
  const whole = await picture();
  await d.getByLabel("Smooth to terraced").fill("40");
  expect(await picture()).not.toBe(whole);
  await d.getByLabel("Smooth to terraced").fill("100");
  expect(await picture()).toBe(whole);
  // Smooth slopes set the shape aside, and terraces bring it back.
  await field(d, "Climb").selectOption("smooth");
  await expect(profile).toHaveCount(0);
  await field(d, "Climb").selectOption("terraces");
  await expect(profile).toHaveValue("slope");
});

test("a chamfer its steps cannot hold is refused under its field, with the sizes that fit", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await watchRequests(page);
  const d = await openLink(page, {
    ...defaultRelief("curve"),
    simplify: true,
    roles: ["curve", "construction", "construction-lines"],
    climb: { high: 9.2, levels: 6, riser: "both", chamfer: 4 },
  });
  const chamfer = field(d, "Chamfer (layers)"),
    fits = d.getByRole("group", { name: "Risers that fit" });
  await expect(d.getByRole("alert")).toHaveText(
    "The least step here rises 8 layers, 1.6 mm: a foot and an equal cut fits at most 3 layers.",
    { timeout: 30_000 },
  );
  await expect(chamfer).toHaveAttribute("aria-invalid", "true");
  await expect(fits.getByRole("button")).toHaveText([
    "Both edges, 3 layers",
    "Foot chamfer, 4 layers",
    "Full slope",
    "Square",
  ]);
  await fits.getByRole("button", { name: "Both edges, 3 layers" }).click();
  await expect(chamfer).toHaveValue("3");
  await expect(d.getByTestId("chamfer-size")).toHaveText(
    "Each chamfer runs 0.6 mm out and as far up, at 45°.",
  );
  await expect(fits).toHaveCount(0);
  await prepare(d);
  // Thicker layers leave fewer to a step: the size kept no longer fits.
  await d.getByText("Printer bed and slicing").click();
  const layer = field(d, "Layer height (mm)");
  await layer.fill("0.4");
  await layer.blur();
  await expect(chamfer).toHaveValue("3");
  await d.getByRole("button", { name: "Prepare again" }).click();
  await expect(d.getByRole("alert")).toContainText("rises 4 layers, 1.6 mm", {
    timeout: 30_000,
  });
  await expect(chamfer).toHaveValue("3");
  await chamfer.fill("");
  await expect(d.getByRole("alert")).toHaveText(
    "The chamfer must be a whole number of layers, 1 or more.",
  );
  await expect(
    d.getByRole("button", { name: /^Prepare (solid|again)$/ }),
  ).toBeDisabled();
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
  await expect(heights).toHaveValue("one");
  await expect(heights.locator('option[value="centers"]')).toHaveAttribute(
    "disabled",
    "",
  );
  await expect(
    d.getByText(
      "Only an evolute's normals and a caustic's rays rise to where their neighbors meet them.",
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

test("on a phone a slow drag from smooth to terraced draws as it goes, and leaves every control in place", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 375, height: 812 });
  const d = await openLink(page, {
    ...defaultRelief("curve"),
    roles: ["curve", "construction", "construction-lines"],
    climb: { high: 9.2, levels: 6 },
  });
  await prepared(d);
  expect(
    await d.evaluate((e) => e.scrollWidth - e.clientWidth),
  ).toBeLessThanOrEqual(0);
  const names = [
    "Light from",
    "Smooth to terraced",
    "Show a landing",
    "Follow a normal",
  ];
  const boxes = () =>
    Promise.all(names.map(async (n) => (await d.getByLabel(n).boundingBox())!));
  const slide = d.getByLabel("Smooth to terraced");
  await slide.scrollIntoViewIfNeeded();
  const before = await boxes();
  for (const box of before) {
    expect(box.width).toBeGreaterThan(120);
    expect(box.x + box.width).toBeLessThanOrEqual(375);
  }
  const heading = d.getByRole("heading", { name: "Make physical" });
  const below = (await heading.boundingBox())!.y;
  // Reset view follows the slider off its end, once; nothing else changes.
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
  const box = before[1];
  const y = box.y + box.height / 2;
  const line = d.locator(".relief-followed path");
  const drawn = new Set<string>();
  await page.mouse.move(box.x + box.width - 8, y);
  await page.mouse.down();
  for (let k = 9; k >= 1; k--) {
    await page.mouse.move(box.x + (box.width * k) / 10, y);
    await page.waitForTimeout(60);
    drawn.add((await line.getAttribute("d"))!);
  }
  expect(drawn.size).toBeGreaterThan(7);
  await page.mouse.up();
  expect(await boxes()).toEqual(before);
  expect((await heading.boundingBox())!.y).toBeCloseTo(below, 1);
  expect(await changes.jsonValue()).toEqual(["Reset view"]);
});
