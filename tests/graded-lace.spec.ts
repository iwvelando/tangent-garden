import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { defaultLace, type LaceStudy } from "../web/lace/model";
import {
  gradeProblem,
  gradeRequest,
  obstructed,
  onBowl,
  openingGrade,
  readBy,
  settledGrade,
  type Grade,
} from "../web/lace/grade";
import {
  bowlMemory,
  defaultPhysical,
  flatDisk,
  lacePhysicalLink,
  physicalProblem,
  settledPhysical,
  solidRequest,
  type LacePhysical,
} from "../web/lace/physical";
import { presetStudy } from "../web/planar-link";
import { writeStudyLink } from "../web/study-link";
import { readModel } from "./threemf";

// A lace whose lines rise by hyperbolic distance, by generation or tile about
// tile (#779): the choice and its fields, the climb turned around, the tilings
// that cannot alternate, what a link and the file carry, and where heights are
// set aside. The heights themselves are physical/grade_test.go's.

const field = (d: Locator, label: string) =>
  d.locator(".lace-workshop").getByLabel(label, { exact: true });
const reverse = (d: Locator) =>
  d.getByRole("button", { name: "Reverse the climb" });
const asking = (d: Locator) =>
  d.getByRole("button", { name: /^Prepare (solid|again)$/ });
async function prepared(d: Locator) {
  await expect(d.locator(".lace-workshop-view")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 90_000 },
  );
  await expect(d.getByRole("status")).toContainText("Prepared");
  await expect(d.getByRole("status")).not.toContainText("Settings changed");
  return d.getByRole("region", { name: "Solid report" });
}
async function prepare(d: Locator) {
  await asking(d).click();
  return prepared(d);
}
const requests = (page: Page) =>
  page.evaluate(() => (window as any).__laces as any[]);
test.beforeEach(({ page }) =>
  page.addInitScript(() => {
    const seen: unknown[] = ((window as any).__laces = []);
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (m: any, ...rest: any[]) {
      if (m?.laceSolid) seen.push(structuredClone(m.laceSolid));
      return (post as any).call(this, m, ...rest);
    };
  }),
);
const shaped = (more: Partial<LacePhysical> = {}): LacePhysical => ({
  ...defaultPhysical("motif"),
  diameter: 100,
  ...more,
});
async function open(
  page: Page,
  physical: LacePhysical,
  lace: Partial<LaceStudy> = {},
) {
  await page.goto("about:blank");
  const study = {
    ...presetStudy(0),
    lace: {
      ...defaultLace,
      depth: 3,
      ...lace,
      physical: { ...physical, open: true },
    },
  };
  await page.goto(`/?study=2d#s=${await writeStudyLink("2d", study)}`);
  const d = page.getByRole("dialog", { name: "Hyperbolic lace" });
  await expect(d.locator("section.lace-workshop-controls")).toBeVisible();
  return d;
}
async function save(page: Page, d: Locator) {
  const download = page.waitForEvent("download");
  await d.getByRole("button", { name: /^Save 3MF/ }).click();
  return readFileSync((await (await download).path())!);
}
const tall = (file: Buffer) => readModel(file).size[2];

test("the request holds the chosen reading's values alone, and the draft keeps the rest", () => {
  const g: Grade = {
    by: "distance",
    order: "down",
    high: 8,
    full: 2,
    from: "disk",
    layers: 5,
  };
  expect(gradeRequest(g)).toEqual({
    by: "distance",
    order: "down",
    high: 8,
    full: 2,
    from: "disk",
  });
  expect(gradeRequest({ ...g, by: "generation" })).toEqual({
    by: "generation",
    order: "down",
    layers: 5,
  });
  // Layers left as they opened follow the reading; edited ones stay.
  expect(readBy(openingGrade("generation"), "neighbors").layers).toBe(10);
  expect(readBy(g, "neighbors")).toEqual({ ...g, by: "neighbors" });

  const lace = { ...defaultLace, tiling: "7,3" } as never;
  expect(solidRequest(lace, shaped())).not.toHaveProperty("grade");
  // A bowl takes the heights chosen on it or on the disk it was. A link made
  // before one could holds a disk's beside a bowl of one height, and opens as it
  // did: they wait there as they do under grooves, where a value left blank
  // cannot hold a link.
  const taken = shaped({ shape: "bowl", grade: onBowl(g) });
  expect(solidRequest(lace, taken).grade).toEqual(gradeRequest(g));
  expect(physicalProblem(taken)).toBeUndefined();
  expect(lacePhysicalLink(JSON.parse(JSON.stringify(taken)), "p")).toEqual(
    taken,
  );
  expect(readBy(onBowl(g), "generation").bowl).toBe(true);
  const { slope: _, ...disk } = solidRequest(lace, {
    ...taken,
    foot: 20,
    stand: "foot",
    slope: 45,
    band: 4,
    lip: 5,
  });
  for (const own of ["shape", "band", "lip", "foot", "stand"])
    expect(disk).toHaveProperty(own);
  expect(flatDisk({ ...disk, slope: 45 }, 3)).toEqual(
    solidRequest(lace, shaped({ grade: { ...g, full: 3 } })),
  );
  // Openwork's band rises with the heights, and the bowl needs less for it.
  const open0 = { shape: "bowl", floor: 0, diameter: 200 } as const;
  expect(
    bowlMemory(shaped({ ...open0, grade: onBowl({ ...g, order: "up" }) })),
  ).toBeLessThan(bowlMemory(shaped(open0))!);
  for (const other of [{ shape: "bowl" }, { treatment: "recessed" }] as const) {
    const p = shaped({ grade: { ...g, high: NaN }, ...other });
    expect(solidRequest(lace, p)).not.toHaveProperty("grade");
    expect(physicalProblem(p)).toBeUndefined();
    expect(settledPhysical(p).grade).toEqual({ ...g, high: 6 });
  }
  expect(settledPhysical(shaped({ grade: { ...g, high: NaN } })).grade).toEqual(
    { ...g, high: NaN },
  );
  expect(gradeProblem({ ...g, high: NaN })?.field).toBe("grade.high");
  // Only an empty distance is automatic, as the help says.
  for (const full of [0, -1])
    expect(gradeProblem({ ...g, full })?.field).toBe("grade.full");
  expect(gradeProblem({ ...g, full: undefined })).toBeUndefined();
  for (const layers of [NaN, 0, 2.5, 1e9]) {
    expect(gradeProblem({ ...g, by: "generation", layers })?.field).toBe(
      "grade.layers",
    );
    expect(settledGrade({ ...g, by: "neighbors", layers }).layers).toBe(10);
  }
  // Another reading hides the last one's fields, where a value no link holds
  // would leave the study's own link unable to open.
  for (const [was, by] of [
    [{ ...g, by: "generation", layers: NaN }, "distance"],
    [{ ...g, by: "generation", layers: 2.5 }, "distance"],
    [{ ...g, high: NaN }, "generation"],
    [{ ...g, high: 2001 }, "generation"],
    [{ ...g, full: -1 }, "neighbors"],
    [{ ...g, full: 1001 }, "neighbors"],
  ] as const) {
    const p = shaped({ grade: readBy(was, by) });
    expect(physicalProblem(p)).toBeUndefined();
    const linked = JSON.parse(JSON.stringify(p));
    expect(lacePhysicalLink(linked, "lace.physical")).toEqual(p);
  }
  // A tiling that cannot alternate bars the solid, never a link.
  for (const [tiling, bars] of [
    ["7,3", true],
    ["3,7", true],
    ["4,5", true],
    ["5,4", false],
  ] as const) {
    const n = openingGrade("neighbors");
    expect(!!obstructed(n, tiling), tiling).toBe(bars);
    expect(obstructed(openingGrade("generation"), tiling)).toBeUndefined();
  }
  expect(
    physicalProblem(shaped({ grade: openingGrade("neighbors") })),
  ).toBeUndefined();
});

test("a lace rises by distance, turns around at once, and returns to one height byte for byte", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const d = await open(page, shaped(), {
    isometry: { offset: 0.3, direction: 0.5, rotation: 0 },
  });
  await prepare(d);
  await expect(field(d, "Heights")).toHaveValue("one");
  await expect(reverse(d)).toHaveCount(0);
  expect((await requests(page)).at(-1)).not.toHaveProperty("grade");
  const flat = await save(page, d);

  await field(d, "Heights").selectOption({ label: "Rise by distance" });
  await expect(field(d, "Relief (mm)")).toHaveCount(0);
  await expect(field(d, "Low rise (mm)")).toHaveValue("1.2");
  await expect(field(d, "High rise (mm)")).toHaveValue("6");
  await expect(field(d, "Full height at")).toHaveValue("");
  await expect(field(d, "Layers per step")).toHaveCount(0);
  await expect(d.getByRole("status")).toContainText("Settings changed");
  const report = await prepare(d);
  const up = (await requests(page)).at(-1);
  expect(up.grade).toEqual({ by: "distance", order: "up", high: 6 });
  await expect(d.locator(".lace-workshop-verdict")).toHaveText(
    "Validated: every required check passes.",
  );
  await expect(report).toContainText(
    /Lines stand from [\d.]+ mm to 7\.6 mm, by hyperbolic distance from the first tile's center\. The lace's edge is [\d.]+ to [\d.]+ away, and full height is reached at [\d.]+\. The floor's top is at 1\.6 mm\./,
  );
  await expect(d.getByTestId("grade-ends")).toHaveText(
    /^The lace stands low at the first tile's center and high a distance of [\d.]+ from it\.$/,
  );
  // Tilted, with the point it is measured from marked; no landings to show.
  await expect(d.locator(".relief-tilted canvas")).toBeVisible();
  const spot = d.locator(".relief-followed ellipse");
  await expect(spot).toHaveCount(1);
  await expect(d.locator(".lace-workshop .garden-legend")).toContainText(
    "First tile's center",
  );
  await expect(d.getByLabel("Show a landing")).toHaveCount(0);
  const was = await spot.getAttribute("cx");

  // From the disk's center the mark moves there, and its edge is all one
  // distance away or not, as the tiles fall.
  await field(d, "Measured from").selectOption({ label: "The disk's center" });
  await prepare(d);
  expect((await requests(page)).at(-1).grade).toEqual({
    by: "distance",
    order: "up",
    high: 6,
    from: "disk",
  });
  expect(await spot.getAttribute("cx")).not.toBe(was);
  await expect(d.getByTestId("grade-ends")).toContainText(
    "low at the disk's center",
  );

  // Turned around, it prepares at once and the button keeps its place.
  const place = await reverse(d).boundingBox();
  await reverse(d).focus();
  await page.keyboard.press("Enter");
  await expect(d.getByTestId("grade-ends")).toContainText(
    "high at the disk's center",
  );
  await prepared(d);
  expect((await requests(page)).at(-1).grade.order).toBe("down");
  await expect(reverse(d)).toBeFocused();
  expect(await reverse(d).boundingBox()).toEqual(place);

  // From above, over the same drawing's legend.
  await d.getByRole("button", { name: "From above" }).click();
  await expect(d.locator(".lace-workshop-canvas")).toBeVisible();
  const legend = d.locator(".lace-workshop .garden-legend");
  for (const name of ["Low", "High", "Disk's center", "Floor"])
    await expect(legend).toContainText(name);
  expect(tall(flat)).toBeCloseTo(2.8, 9);
  // No line passes the very center, where it would be 7.6.
  expect(tall(await save(page, d))).toBeGreaterThan(6.5);

  // One height is the plaque it was, and the values wait for the choice.
  await field(d, "Heights").selectOption({ label: "One height" });
  await expect(field(d, "High rise (mm)")).toHaveCount(0);
  await prepare(d);
  expect((await save(page, d)).equals(flat)).toBe(true);
  await field(d, "Heights").selectOption({ label: "Rise by distance" });
  await expect(field(d, "Measured from")).toHaveValue("disk");
});

test("each generation is a landing, and an openwork disk hangs by its eye", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const d = await open(
    page,
    shaped({
      floor: 0,
      relief: 2,
      rim: "rim",
      clip: 0.72,
      simplify: true,
      eye: { style: "tab", opening: 4 },
      grade: openingGrade("generation"),
    }),
  );
  const report = await prepare(d);
  expect((await requests(page)).at(-1).grade).toEqual({
    by: "generation",
    order: "up",
    layers: 4,
  });
  await expect(d.locator(".lace-workshop-verdict")).toHaveText(
    "Validated: every required check passes.",
  );
  await expect(report).toContainText("The frame stands at 2 mm.");
  await report.getByText("Each generation's height").click();
  const each = report
    .getByRole("list", { name: "Each generation" })
    .getByRole("listitem");
  await expect(each.nth(0)).toHaveText("The first tile: 2 mm high.");
  await expect(each.nth(1)).toHaveText("Generation 1: 7 tiles, 2.8 mm high.");
  // The rail beside the drawing shows one, and names it.
  await d.getByLabel("Show a landing").fill("2");
  await expect(d.getByTestId("landing-note")).toHaveText(
    /^Landing 2 of \d, generation 1, stands 2\.8 mm high\. It prints on layers 11–14, and [\d,]+ mm² of it shows\.$/,
  );
  // No floor to name in either view.
  const legend = d.locator(".lace-workshop .garden-legend");
  await expect(legend).toContainText("First tile's center");
  await expect(legend.getByText("Floor", { exact: true })).toBeHidden();
  await expect(d.getByTestId("eye-hang")).toContainText("level as turned");

  // Layers must be whole, said before Go is asked.
  const asked = (await requests(page)).length;
  await field(d, "Layers per step").fill("2.5");
  await expect(d.getByRole("alert")).toHaveText(
    "Layers per step must be a whole number, 1 or more.",
  );
  await expect(asking(d)).toBeDisabled();
  await field(d, "Layers per step").fill("3");
  await expect(asking(d)).toBeEnabled();
  expect((await requests(page)).length).toBe(asked);

  // Canceled, the drawing stays the last one, stale, and can be asked again.
  await asking(d).click();
  await d.getByRole("button", { name: "Cancel" }).click();
  await expect(d.getByRole("status")).toContainText("Canceled");
  await expect(d.locator(".relief-tilted canvas")).toHaveAttribute(
    "data-stale",
    "true",
  );
  await prepare(d);
  await expect(each.nth(1)).toHaveText("Generation 1: 7 tiles, 2.6 mm high.");
});

test("{5,4} alternates; elsewhere the tiles about one corner show why neighbors cannot", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const d = await open(page, shaped());
  await prepare(d);
  await field(d, "Heights").selectOption({ label: "Alternate neighbors" });
  await expect(d.getByRole("alert")).toHaveText(
    "Neighbors cannot alternate here: three tiles meet at each corner, and going around them low, high, low, … leaves the last beside the first at the same height. A tiling with an even number at each corner alternates, as {5,4} does.",
  );
  await expect(asking(d)).toBeDisabled();
  const ring = d.locator(".lace-obstruction");
  await expect(ring).toHaveAttribute("data-ring", "3");
  for (const [height, n] of [
    ["low", 1],
    ["high", 1],
    ["none", 1],
  ] as const)
    await expect(ring.locator(`[data-height="${height}"]`)).toHaveCount(n);
  await expect(d.locator(".lace-workshop .garden-legend")).toContainText(
    "Beside both",
  );
  // It bars the solid, not the study's link, and any other choice frees it.
  await expect(d.getByRole("button", { name: "Copy link" })).toBeEnabled();
  await field(d, "Heights").selectOption({ label: "Rise by generation" });
  await expect(ring).toHaveCount(0);
  await expect(field(d, "Layers per step")).toHaveValue("4");
  await expect(asking(d)).toBeEnabled();

  const four = await open(
    page,
    shaped({ grade: openingGrade("neighbors"), simplify: true }),
    { tiling: "5,4" },
  );
  const report = await prepare(four);
  await expect(four.locator(".lace-obstruction")).toHaveCount(0);
  await expect(report).toContainText(
    /\d+ tiles stand at 4\.8 mm and \d+ at 2\.8 mm, neighbor about neighbor\. Shared sides stay low\./,
  );
  await expect(four.getByTestId("grade-ends")).toHaveText(
    "The first tile stands low and its neighbors high.",
  );
  // Sides alone have nothing to alternate: Go says so under Lines.
  await field(four, "Lines").selectOption("sides");
  await asking(four).click();
  await expect(
    four
      .locator(".field", { has: page.getByLabel("Lines", { exact: true }) })
      .getByRole("alert"),
  ).toContainText("nothing to alternate");
});

test("a disk's heights go onto its bowl and back, grooves set them aside, and an upright phone fits the fields", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const d = await open(page, shaped({ grade: openingGrade() }));
  const pair = await Promise.all(
    ["High rise (mm)", "Full height at"].map((l) => field(d, l).boundingBox()),
  );
  expect(Math.abs(pair[0]!.y - pair[1]!.y)).toBeLessThan(1);
  expect(pair[1]!.x + pair[1]!.width).toBeLessThanOrEqual(390);
  await field(d, "High rise (mm)").fill("9");
  await expect(asking(d)).toBeEnabled(); // once Go has read it
  await field(d, "Shape").selectOption("bowl");
  await expect(field(d, "Heights")).toHaveValue("distance");
  await expect(field(d, "High rise (mm)")).toHaveValue("9");
  await field(d, "Shape").selectOption("disk");
  await expect(field(d, "High rise (mm)")).toHaveValue("9");
  await field(d, "Treatment").selectOption("recessed");
  await expect(field(d, "Heights")).toBeDisabled();
  await expect(d.locator(".lace-workshop")).toContainText(
    "Grooves keep one depth.",
  );
  await field(d, "Treatment").selectOption("raised");
  await prepare(d);
  expect((await requests(page)).at(-1).grade.high).toBe(9);
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
  await d.getByRole("button", { name: "Back to the lace" }).click();
  await expect(d.locator("#lace-artwork")).toBeVisible();
  await d.getByRole("button", { name: "Make physical…" }).click();
  await expect(field(d, "High rise (mm)")).toHaveValue("9");
});

test("a bowl's lines rise out from its hollow, turn around at once, and stand beside their flat disk", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const d = await open(
    page,
    shaped({ shape: "bowl", diameter: 80, simplify: true }),
    { isometry: { offset: 0.3, direction: 0.5, rotation: 0 } },
  );
  const view = d.locator(".lace-bowl-canvas[data-show=printed]");
  const disk = d.locator(".lace-bowl-canvas[data-show=disk]");
  const pair = d.getByRole("button", { name: "Beside the disk" });
  const legend = d.locator(".lace-bowl-legend");
  await prepare(d);
  expect((await requests(page)).at(-1)).not.toHaveProperty("grade");
  await expect(reverse(d)).toHaveCount(0);
  await expect(pair).toHaveCount(0);
  const flat = await save(page, d);

  await field(d, "Heights").selectOption({ label: "Rise by distance" });
  const report = await prepare(d);
  const asked = (await requests(page)).at(-1);
  expect(asked).toMatchObject({
    shape: "bowl",
    grade: { by: "distance", order: "up", high: 6 },
  });
  await expect(d.locator(".lace-workshop-verdict")).toHaveText(
    "Validated: every required check passes.",
  );
  await expect(report).toContainText(
    /Heights stand out from the hollow, square to its wall\. Lines stand from [\d.]+ mm to 7\.6 mm, by hyperbolic distance from the first tile's center\./,
  );
  // No printed layer follows a height of the lace, so none is listed or shown.
  await expect(report).not.toContainText("Highest top in layers");
  await expect(d.getByLabel("Show a landing")).toHaveCount(0);
  await expect(d.getByRole("group", { name: "View" })).toHaveCount(0);
  for (const name of ["Low", "High", "Floor", "First tile's center"])
    await expect(legend.getByText(name, { exact: true })).toBeVisible();

  // Turned around it prepares at once, and the button keeps its place.
  const place = await reverse(d).boundingBox();
  await reverse(d).click();
  await expect(d.getByTestId("grade-ends")).toContainText(
    "high at the first tile's center",
  );
  await prepared(d);
  expect((await requests(page)).at(-1).grade.order).toBe("down");
  expect(await reverse(d).boundingBox()).toEqual(place);

  // The disk of the same settings, without the bowl's own, turned with it.
  await field(d, "Overhang limit (°)").fill("50");
  await prepare(d);
  const before = (await requests(page)).length;
  await pair.click();
  await expect(pair).toHaveAttribute("aria-pressed", "true");
  await expect(disk).toBeVisible({ timeout: 60_000 });
  const { shape, slope, ...same } = (await requests(page)).at(-2);
  expect([shape, slope]).toEqual(["bowl", 50]);
  // At the distance the bowl's own full height came to.
  const sent = (await requests(page)).slice(before);
  expect(sent).toEqual([
    { ...same, grade: { ...same.grade, full: expect.any(Number) } },
  ]);
  await expect(report).toContainText(
    `full height is reached at ${Number(sent[0].grade.full.toPrecision(3))}`,
  );
  await expect(view).toBeVisible();
  const [left, right] = [await disk.boundingBox(), await view.boundingBox()];
  expect(right!.x).toBeGreaterThan(left!.x + left!.width);
  expect(Math.abs(right!.width - left!.width)).toBeLessThan(1);
  expect(Math.abs(right!.y - left!.y)).toBeLessThan(1);
  const drawn = (c: Locator) =>
    c.evaluate((e) => (e as HTMLCanvasElement).toDataURL());
  const was = [await drawn(disk), await drawn(view)];
  await disk.focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => drawn(disk)).not.toBe(was[0]);
  expect(await drawn(view)).not.toBe(was[1]);
  // Other settings leave both stale; the next bowl brings its own disk.
  await field(d, "High rise (mm)").fill("5");
  for (const c of [disk, view])
    await expect(c).toHaveAttribute("data-stale", "true");
  await prepare(d);
  await expect(disk).toBeVisible({ timeout: 60_000 });
  await expect(disk).not.toHaveAttribute("data-stale", "true");
  expect((await requests(page)).at(-1).grade.high).toBe(5);
  await pair.click();
  await expect(disk).toHaveCount(0);

  // One height is the bowl it was, byte for byte.
  await field(d, "Heights").selectOption({ label: "One height" });
  await field(d, "Overhang limit (°)").fill("");
  await prepare(d);
  await expect(pair).toHaveCount(0);
  expect((await save(page, d)).equals(flat)).toBe(true);
});

test("an openwork bowl by generation has steps of its own, and an older link's bowl keeps one height", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const settings = shaped({
    shape: "bowl",
    diameter: 90,
    floor: 0,
    relief: 2,
    rim: "crop",
    clip: 0.72,
    simplify: true,
    grade: onBowl(openingGrade("generation")),
  });
  const d = await open(page, settings);
  await expect(field(d, "Layers per step")).toHaveValue("4");
  const report = await prepare(d);
  expect((await requests(page)).at(-1).grade).toEqual({
    by: "generation",
    order: "up",
    layers: 4,
  });
  await expect(report).toContainText(
    "The frame stands at 2 mm. The band runs from there to the 2 mm lip.",
  );
  await expect(report.getByText("Each landing's layers")).toHaveCount(0);
  await report.getByText("Each generation's height").click();
  await expect(
    report
      .getByRole("list", { name: "Each generation" })
      .getByRole("listitem")
      .nth(1),
  ).toHaveText("Generation 1: 7 tiles, 2.8 mm high.");
  await expect(
    d.locator(".lace-bowl-legend").getByText("Floor", { exact: true }),
  ).toBeHidden();

  // Asked for beside the disk and stopped, no disk arrives.
  const pair = d.getByRole("button", { name: "Beside the disk" });
  await pair.click();
  await expect(d.getByText("Preparing the flat disk…")).toBeVisible();
  await pair.click();
  await expect(d.locator(".lace-beside")).toHaveCount(0);

  // One that failed is tried again when asked for again.
  await page.evaluate(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (m: any, ...rest: any[]) {
      Worker.prototype.postMessage = post;
      const laceSolid = { ...m.laceSolid, diameter: -1 };
      return (post as any).call(this, { ...m, laceSolid }, ...rest);
    };
  });
  await pair.click();
  const beside = d.locator(".lace-beside");
  await expect(beside).toContainText(/The flat disk: .*[Dd]iameter/);
  await pair.click();
  await pair.click();
  await expect(beside.locator("[data-show=disk]")).toBeVisible({
    timeout: 60_000,
  });
  await pair.click();

  // Before a bowl could take them, its link could hold a disk's heights unseen.
  const { bowl: _, ...hidden } = settings.grade!;
  const old = await open(page, { ...settings, grade: hidden });
  await expect(field(old, "Heights")).toHaveValue("one");
  await expect(field(old, "Relief (mm)")).toHaveValue("2");
  await prepare(old);
  expect((await requests(page)).at(-1)).not.toHaveProperty("grade");
  await field(old, "Shape").selectOption("disk");
  await expect(field(old, "Heights")).toHaveValue("generation");
});
