import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import {
  defaultGarden,
  gardenPresets,
  presetGarden,
  type GardenStudy,
} from "../web/garden/model";
import { presetStudy } from "../web/planar-link";
import { birthPaths, circleText, settledBirths } from "../web/relief/births";
import {
  defaultRelief,
  gardenRelief,
  reliefProblem,
  reliefRequest,
  type ReliefPhysical,
} from "../web/relief/model";
import { writeStudyLink } from "../web/study-link";
import { readModel } from "./threemf";

// A packing whose circles rise by the generation they were born in (#777): the
// choice, the climb turned around, a circle followed to the three it was born
// between, an inversive view, what a link and the file carry, and where nothing
// rises. The heights themselves are physical/births_test.go's.

const relief = (page: Page) =>
  page.getByRole("dialog", { name: "A printable relief" });
const field = (d: Locator, label: string) =>
  d.getByLabel(label, { exact: true });
const note = (d: Locator) => d.getByTestId("followed-circle");
const reverse = (d: Locator) =>
  d.getByRole("button", { name: "Reverse the climb" });
async function prepared(d: Locator) {
  await expect(d.locator(".lace-workshop-view")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 90_000 },
  );
  await expect(d.getByRole("status")).toContainText("Prepared");
  return d.getByRole("region", { name: "Solid report" });
}
const asking = (d: Locator) =>
  d.getByRole("button", { name: /^Prepare (solid|again)$/ });
async function prepare(d: Locator) {
  await asking(d).click();
  return prepared(d);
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
const rising = (births: ReliefPhysical["births"]): ReliefPhysical => ({
  ...defaultRelief("garden"),
  births,
});
const open = async (
  page: Page,
  garden: Partial<GardenStudy>,
  physical?: ReliefPhysical,
) => {
  await page.goto("about:blank");
  const study = {
    ...presetStudy(0),
    garden: {
      ...defaultGarden,
      ...garden,
      ...(physical && { physical: { ...physical, open: true } }),
    },
  };
  await page.goto(`/?study=2d#s=${await writeStudyLink("2d", study)}`);
  return physical
    ? relief(page)
    : page.getByRole("dialog", { name: "The Apollonian garden" });
};

test("a packing rises by generation, and the climb turns around", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await watchRequests(page);
  const g = await open(page, { seed: "-6,11,14,15" });
  const entry = g.getByRole("button", { name: "Make physical…" });
  await entry.click();
  let d = relief(page);
  await prepared(d);
  await expect(field(d, "Heights")).toHaveValue("one");
  await expect(reverse(d)).toHaveCount(0);
  expect((await requests(page)).at(-1)).not.toHaveProperty("births");
  await field(d, "Heights").selectOption({ label: "Rise by generation" });
  await expect(field(d, "Layers per generation")).toHaveValue("4");
  const report = await prepare(d);
  const up = (await requests(page)).at(-1);
  expect(up.births).toEqual({ order: "up", layers: 4 });
  expect(up).not.toHaveProperty("climb");
  await expect(d.locator(".lace-workshop-verdict")).toHaveText(
    "Validated: every required check passes.",
  );
  await expect(report).toContainText(
    "The seed circles, the enclosing one among them, stand at 2.8 mm, and each generation after them 0.8 mm higher, to generation 6 at 7.6 mm. The floor's top is at 1.6 mm.",
  );
  await expect(d.getByTestId("climb-ends")).toHaveText(
    "The seed circles stand low and generation 6 high.",
  );

  // One circle, and the three it was born between, drawn dashed.
  const follow = d.getByLabel("Follow a circle");
  await follow.fill("5");
  await expect(note(d)).toHaveText(
    /^Circle 5, curvature 86, was born in generation 1, between circles 2, 3 and 4\. It is [\d.]+ mm in radius and stands 3\.6 mm high\.$/,
  );
  const line = d.locator(".relief-followed path");
  await expect(line).toHaveCount(2);
  expect((await line.nth(1).getAttribute("d"))!.match(/M/g)).toHaveLength(3);
  await follow.fill("1");
  await expect(note(d)).toHaveText(
    /^Circle 1, curvature −6, is a seed circle and holds all the others\. It is 57 mm in radius and stands 2\.8 mm high\.$/,
  );
  await expect(line).toHaveCount(1);
  // The most recent that prints.
  await follow.fill(await follow.getAttribute("max").then((v) => v!));
  await expect(note(d)).toContainText(
    /was born in generation 6, .* stands 7\.6 mm high/,
  );

  // Turned around, the same circle stands low: the solid is prepared at once,
  // and the button that asked keeps the focus and stays where it was.
  const place = await reverse(d).boundingBox();
  const drawn = await line.first().getAttribute("d");
  await reverse(d).focus();
  await page.keyboard.press("Enter");
  await expect(d.getByTestId("climb-ends")).toHaveText(
    "The seed circles stand high and generation 6 low. Preparing…",
  );
  await prepared(d);
  await expect(reverse(d)).toBeFocused();
  expect(await reverse(d).boundingBox()).toEqual(place);
  // Its line moves with it, before anything else redraws the view.
  await expect(line.first()).not.toHaveAttribute("d", drawn!);
  const down = (await requests(page)).at(-1);
  expect(down).toEqual({ ...up, births: { order: "down", layers: 4 } });
  await expect(note(d)).toContainText(
    /was born in generation 6, .* stands 2\.8 mm high/,
  );
  await expect(report).toContainText(
    "stand at 7.6 mm, and each generation after them 0.8 mm lower, to generation 6 at 2.8 mm.",
  );
  await report.getByText("Each generation's height").click();
  const list = report.getByRole("list", { name: "Each generation" });
  await expect(list.getByRole("listitem").first()).toHaveText(
    /^The seed circles: 4 circles, 7\.6 mm high\.$/,
  );
  await expect(list.getByRole("listitem").last()).toHaveText(
    /^Generation 12: none prints; \d+ (is|are) too small\.$/,
  );

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    d.getByRole("button", { name: "Save 3MF ↓" }).click(),
  ]);
  const model = readModel(readFileSync(await download.path()));
  expect(model.bodies).toBe(1);
  expect(model.unit).toBe("millimeter");
  expect(model.size[2]).toBeCloseTo(7.6, 9);
  expect(model.settings.births).toEqual({ order: "down", layers: 4 });
  expect(model.settings.source.garden.seed).toBe("-6,11,14,15");

  // Back in the garden nothing changed, and the workshop opens as it was left.
  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(entry).toBeFocused();
  await entry.click();
  d = relief(page);
  await prepared(d);
  await expect(field(d, "Heights")).toHaveValue("births");
  expect((await requests(page)).at(-1)).toEqual(down);
});

test("an inversive view prints about the circle that holds its pole, and keeps every birth", async ({
  page,
}) => {
  test.setTimeout(150_000);
  await watchRequests(page);
  const inside = presetGarden(
    gardenPresets.findIndex(
      (p) => p.title === "A window inside its left circle",
    ),
  );
  expect(inside.inversion).toEqual({ x: -0.5, y: 0, radius: 0.5 });
  let d = await open(page, inside, rising({ order: "up", layers: 4 }));
  const report = await prepared(d);
  await expect(d.locator(".lace-workshop-verdict")).toHaveText(
    "Validated: every required check passes.",
  );
  // What the view shows and how far it is zoomed never reach the request.
  const asked = (await requests(page)).at(-1).source.garden;
  expect(asked.inversion).toEqual({ x: -0.5, y: 0, radius: 0.5 });
  expect(asked).not.toHaveProperty("window");
  await expect(report).toContainText("circles kept");
  const follow = d.getByLabel("Follow a circle");
  await follow.fill("1");
  await expect(note(d)).toHaveText(
    /^Circle 1, curvature −1, is a seed circle\. It is \d[\d.]* mm in radius and stands 2\.8 mm high\.$/,
  );
  await follow.fill("2");
  await expect(note(d)).toContainText(
    "Circle 2, curvature 2, is a seed circle and holds all the others.",
  );

  // About a circle of generation 1, the rim stands a step above the seeds.
  d = await open(
    page,
    { inversion: { x: -0.5, y: 0.7, radius: 1 } },
    rising({ order: "up", layers: 4 }),
  );
  await expect(await prepared(d)).toContainText(
    "The seed circles stand at 2.8 mm, and each generation after them 0.8 mm higher",
  );
  await expect(d.getByTestId("climb-ends")).toHaveText(
    /^The seed circles stand low and generation \d+ high\. The circle that holds the rest is of generation 1\.$/,
  );

  // The strip has no rim: the garden offers no print, and a link that asks for
  // one says why.
  const strip = await open(page, {
    inversion: { x: 0, y: 1, radius: 1 },
  });
  await expect(strip.locator("#garden-artwork")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await expect(
    strip.getByRole("button", { name: "Make physical…" }),
  ).toHaveCount(0);
  await field(strip, "Pole x").fill("-1/2");
  await field(strip, "Pole y").fill("0");
  await expect(
    strip.getByRole("button", { name: "Make physical…" }),
  ).toBeEnabled();
  d = await open(
    page,
    { inversion: { x: 0, y: 1, radius: 1 } },
    defaultRelief("garden"),
  );
  await expect(d.getByRole("alert")).toContainText(
    "the pole lies on a circle, which the inversion opens into a line",
  );
});

test("whether an inverted view prints is the study's own, not a glide's frame's or a zoom's", async ({
  page,
}) => {
  const entry = (g: Locator) =>
    g.getByRole("button", { name: "Make physical…" });
  const drawn = (g: Locator) =>
    expect(g.locator("#garden-artwork")).toHaveAttribute("aria-busy", "false");
  // Every change to whether the header holds the entry.
  const watch = (page: Page) =>
    page.evaluate(() => {
      const g = document.querySelector("#garden-artwork")!.closest("dialog")!;
      const has = () =>
        [...g.querySelectorAll("button")].some(
          (b) => b.textContent === "Make physical…",
        );
      const seen = ((window as any).__entry = [has()]);
      new MutationObserver(() => {
        if (has() !== seen.at(-1)) seen.push(has());
      }).observe(g, { childList: true, subtree: true });
    });
  const seen = (page: Page) => page.evaluate(() => (window as any).__entry);
  // The strip's glide lifts its pole off the contact it rests on, and one the
  // other way ends there. Neither moves what prints.
  const strip = gardenPresets.find((p) => p.study.motion === "glide")!.study;
  const back: GardenStudy = {
    ...strip,
    inversion: { x: 0, y: 1.4, radius: 1 },
    glide: { x: 0, y: 1 },
  };
  for (const [garden, prints] of [
    [strip, false],
    [back, true],
  ] as const) {
    const g = await open(page, garden);
    await drawn(g);
    await expect(entry(g)).toHaveCount(prints ? 1 : 0);
    await watch(page);
    const art = g.locator("#garden-artwork");
    for (const at of ["0.25", "0.5"]) {
      const before = await art.innerHTML();
      await g.getByRole("slider", { name: "Animation progress" }).fill(at);
      await expect.poll(() => art.innerHTML()).not.toBe(before);
      await drawn(g);
    }
    expect(await seen(page)).toEqual([prints]);
  }
  // Deep inside the image of a circle of generation 3, which it does not draw.
  const zoom = 16;
  const g = await open(page, {
    inversion: { x: -0.3652, y: -0.8443, radius: 1 },
    view: { x: -0.99 * 350 * zoom, y: 1.966 * 350 * zoom, zoom },
  });
  await drawn(g);
  await expect(entry(g)).toBeEnabled();
  await entry(g).click();
  await expect(await prepared(relief(page))).toContainText("circles");
});

test("on a phone a long name leaves the workshop's header within the screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const d = await open(
    page,
    {
      seed: "-1,3,3,3,3,3,3,3",
      inversion: { x: 0, y: 0, radius: 0.5 },
    },
    defaultRelief("garden"),
  );
  const name = d.locator(".workspace-title .eyebrow");
  await expect(name).toContainText(", inverted");
  const link = d.getByRole("button", { name: "Copy link" });
  // The name is cut short, and nothing beside it moves or wraps for it.
  expect(await name.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
  expect(await d.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
  for (const e of [name, link]) {
    const box = (await e.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(390 - 16 + 0.5);
  }
  const back = d.getByRole("button", { name: "Return to study" });
  expect((await back.boundingBox())!.height).toBeLessThan(40);
});

test("profiles, filaments and refusals go with the generations", async ({
  page,
}) => {
  test.setTimeout(150_000);
  await watchRequests(page);
  const d = await open(page, {}, rising({ order: "up", layers: 3 }));
  await prepared(d);
  await field(d, "Riser profile").selectOption({ label: "Foot chamfer" });
  await field(d, "Chamfer (layers)").fill("3");
  await asking(d).click();
  await expect(d.getByRole("alert")).toContainText("fits at most 2 layers");
  await d.getByRole("button", { name: "Foot chamfer, 2 layers" }).click();
  await d.getByRole("checkbox", { name: "Assign filaments" }).check();
  await prepare(d);
  const last = (await requests(page)).at(-1);
  expect(last.births).toEqual({
    order: "up",
    layers: 3,
    riser: "foot",
    chamfer: 2,
  });
  expect(last.colors.bands[0]).toEqual({ from: 1, filament: 2 });
  await expect(
    d.getByRole("button", { name: /Save for Bambu Studio/ }),
  ).toBeEnabled();
  await expect(d.getByTestId("landing-note")).toHaveText(
    /^7 landings, from 2\.8 mm to 6\.4 mm high\./,
  );
  await d.getByLabel("Show a landing").fill("3");
  await expect(d.getByTestId("landing-note")).toContainText(
    "Landing 3 of 7, generation 2, stands 4 mm high.",
  );

  await field(d, "Layers per generation").fill("1.5");
  await expect(d.getByRole("alert")).toHaveText(
    "Layers per generation must be a whole number, 1 or more.",
  );
  // Grooves keep one depth: the choice waits, and comes back with raised lines.
  await field(d, "Treatment").selectOption("recessed");
  await expect(d.getByRole("alert")).toHaveCount(0);
  await expect(field(d, "Heights")).toBeDisabled();
  await prepare(d);
  expect((await requests(page)).at(-1)).not.toHaveProperty("births");
  await field(d, "Treatment").selectOption("raised");
  await expect(field(d, "Layers per generation")).toHaveValue("4");
  await field(d, "Diameter (mm)").fill("14");
  await asking(d).click();
  await expect(d.getByRole("alert")).toContainText(
    "only the seed circles print",
  );
  await expect(field(d, "Heights")).toHaveAttribute("aria-invalid", "true");
});

test("turning around twice applies only the last, and Cancel keeps the climb asked for", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await watchRequests(page);
  const d = await open(page, {}, rising({ order: "up", layers: 4 }));
  await prepared(d);
  const before = (await requests(page)).length;
  await reverse(d).click();
  await reverse(d).click();
  await prepared(d);
  expect(
    (await requests(page)).slice(before).map((q) => q.births.order),
  ).toEqual(["down", "up"]);
  await expect(d.getByTestId("climb-ends")).toContainText(
    "The seed circles stand low",
  );
  await reverse(d).click();
  await d.getByRole("button", { name: "Cancel" }).click();
  await expect(d.getByRole("status")).toContainText("Canceled");
  await expect(d.getByRole("button", { name: "Save 3MF ↓" })).toBeDisabled();
  await prepare(d);
  await expect(d.getByTestId("climb-ends")).toContainText(
    "The seed circles stand high",
  );
});

test("requests with and without births ask for what they always did", () => {
  const source = gardenRelief(defaultGarden, "x")!;
  if (source.kind !== "garden") throw new Error(source.kind);
  const flat = reliefRequest(source, defaultRelief("garden"));
  expect(flat).not.toHaveProperty("births");
  // A climb kept from elsewhere is not a garden's.
  expect(
    reliefRequest(source, { ...defaultRelief("garden"), climb: { high: 9 } }),
  ).toEqual(flat);
  // Zoom, detail and the glide are the view's.
  const view = {
    ...defaultGarden,
    inversion: { x: -0.5, y: 0, radius: 0.5 },
    motion: "glide" as const,
    glide: { x: 0, y: 1 },
    detail: true,
    view: { x: 9, y: 9, zoom: 30 },
    selected: { curvature: 23, x: 8, y: 12 },
  };
  expect(gardenRelief(view, "x")).toEqual({
    kind: "garden",
    name: "x",
    garden: {
      seed: "-1,2,2,3",
      depth: 12,
      minRadius: 0.002,
      maxCircles: 5000,
      inversion: { x: -0.5, y: 0, radius: 0.5 },
    },
  });
  const bad = rising({ order: "down", layers: NaN });
  expect(reliefProblem(bad, false, source)).toEqual({
    field: "births.layers",
    message: "Layers per generation must be a whole number, 1 or more.",
  });
  // Where its field is hidden, it settles without losing the direction.
  const grooves = { ...bad, treatment: "recessed" as const };
  expect(settledBirths(source, grooves).births).toEqual({
    order: "down",
    layers: 4,
  });
  expect(settledBirths(source, bad)).toBe(bad);
});

test("a followed circle is drawn whole at its own top, its generators beside it", () => {
  // Number, generation, curvature, x, y, radius, and the three between.
  const circles = Float64Array.from(
    [
      [0, 0, -1, 0, 0, 10, -1, -1, -1],
      [1, 0, 2, -5, 0, 5, -1, -1, -1],
      [2, 0, 2, 5, 0, 5, -1, -1, -1],
      [7, 1, 6, 0, 7, 2, 2, 0, 1],
    ].flat(),
  );
  const births = {
    circles,
    generations: [
      { generation: 0, circles: 3, left: 0, top: 2 },
      { generation: 1, circles: 1, left: 1, top: 3 },
    ],
  };
  const seen: [number, number, number][] = [];
  const [own, between] = birthPaths(births, 3, (x, y, z) => {
    seen.push([x, y, z]);
    return `${x} ${y}`;
  });
  expect(own.match(/M/g)).toHaveLength(1);
  expect(own.endsWith("Z")).toBe(true);
  expect(between.match(/M/g)).toHaveLength(3);
  for (const [x, y, z] of seen.slice(0, own.match(/[ML]/g)!.length)) {
    expect(z).toBe(3);
    expect(Math.hypot(x, y - 7)).toBeCloseTo(2, 9);
  }
  for (const [, , z] of seen.slice(own.match(/[ML]/g)!.length))
    expect(z).toBe(2);
  // Named as the garden numbers them, in order.
  expect(circleText({ ...births, order: "up", layers: 5, rim: 0 }, 3)).toBe(
    "Circle 8, curvature 6, was born in generation 1, between circles 1, 2 and 3. It is 2 mm in radius and stands 3 mm high.",
  );
  // A generator that does not print has no circle to draw.
  expect(birthPaths(births, 1, (x, y) => `${x} ${y}`)[1]).toBe("");
});
