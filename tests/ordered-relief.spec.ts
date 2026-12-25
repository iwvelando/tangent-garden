import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { presetStudy, type PlanarStudy } from "../web/planar-link";
import { presets } from "../web/presets";
import {
  defaultRelief,
  reliefRequest,
  studyRelief,
  type ReliefPhysical,
} from "../web/relief/model";
import { memberPaths, settledClimb } from "../web/relief/climb";
import { writeStudyLink } from "../web/study-link";
import { readModel } from "./threemf";

// An engraving whose members rise in their order (#775): the choice, the
// climb turned around beside the drawing, a member followed through it, what
// a link and the file carry, and where there is no order. The heights
// themselves are physical/order_test.go's.

const relief = (page: Page) =>
  page.getByRole("dialog", { name: "A printable relief" });
const field = (d: Locator, label: string) =>
  d.getByLabel(label, { exact: true });
const note = (d: Locator) => d.getByTestId("followed-member");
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
async function prepare(d: Locator) {
  await d.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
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

const lace = presets.findIndex((p) => p.title === "A lamp's lace");
// Five of the lamp's sixteen places, so that each solid is quick.
const lamp = (
  physical?: ReliefPhysical,
  family: Partial<NonNullable<PlanarStudy["family"]>> = {},
): PlanarStudy => {
  const study = presetStudy(lace);
  return {
    ...study,
    family: { ...study.family!, count: 5, selected: 2, to: 5, ...family },
    ...(physical && { physical: { ...physical, open: true } }),
  };
};
const rising = (climb: ReliefPhysical["climb"]): ReliefPhysical => ({
  ...defaultRelief("engraving"),
  simplify: true,
  climb,
});
const open = async (page: Page, study: PlanarStudy) => {
  await page.goto("about:blank");
  await page.goto(`/?study=2d#s=${await writeStudyLink("2d", study)}`);
  return relief(page);
};

test("an engraving's members rise in order, and the climb turns around", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await watchRequests(page);
  await open(page, lamp());
  const entry = page.getByRole("button", { name: "Make physical…" });
  await expect(entry).toBeEnabled();
  await entry.click();
  let d = relief(page);
  await prepared(d);
  const heights = field(d, "Heights");
  await expect(heights).toHaveValue("one");
  await expect(reverse(d)).toHaveCount(0);
  expect((await requests(page)).at(-1).source).not.toHaveProperty("values");
  await heights.selectOption({ label: "Rise in the engraving's order" });
  await d
    .getByRole("checkbox", { name: "Remove features below the minimums" })
    .check();
  // The lines drawn are the study's own: rising in order chooses none.
  await expect(
    d.getByRole("checkbox", { name: "Construction lines" }),
  ).not.toBeChecked();
  const report = await prepare(d);
  const up = (await requests(page)).at(-1);
  expect(up.climb).toEqual({ high: 9.2, order: "up" });
  expect(up.source.values).toEqual([0, 1.25, 2.5, 3.75, 5]);
  await expect(d.locator(".lace-workshop-verdict")).toHaveText(
    "Validated: every required check passes.",
  );
  await expect(report).toContainText(
    "Members stand by their values, from Source theta θ (radians) = 0 at 2.8 mm to 5 at 10.8 mm. The frame and the curve, which every member draws alike, stay at 2.8 mm. The floor's top is at 1.6 mm.",
  );

  // The first and the last member, followed by name.
  const follow = d.getByLabel("Follow a member");
  await expect(note(d)).toContainText(
    /^Member 1 of 5, Source theta θ \(radians\) = 0, stands 2\.8 mm high, 0% of the way/,
  );
  const line = d.locator(".relief-followed path").first();
  await expect(line).toHaveAttribute("d", /^M/);
  await follow.fill("5");
  await expect(follow).toHaveAttribute(
    "aria-valuetext",
    "member 5 of 5, Source theta θ (radians) = 5",
  );
  await expect(note(d)).toHaveText(
    "Member 5 of 5, Source theta θ (radians) = 5, stands 10.8 mm high, 100% of the way from the first value to the last. No higher member crosses it.",
  );

  // Turned around, the same member stands low: the solid is prepared at once,
  // and the button that asked keeps the focus and stays where it was.
  const place = await reverse(d).boundingBox();
  const asked = (await requests(page)).length;
  await reverse(d).focus();
  await page.keyboard.press("Enter");
  await expect(reverse(d)).toBeFocused();
  await expect(d.getByTestId("climb-ends")).toHaveText(
    "Source theta θ (radians) = 0 stands high and 5 low. Preparing…",
  );
  await prepared(d);
  await expect(d.getByTestId("climb-ends")).toHaveText(
    "Source theta θ (radians) = 0 stands high and 5 low.",
  );
  await expect(reverse(d)).toBeFocused();
  expect(await reverse(d).boundingBox()).toEqual(place);
  const down = (await requests(page)).at(-1);
  expect((await requests(page)).length).toBe(asked + 1);
  expect(down.climb).toEqual({ high: 9.2, order: "down" });
  expect({ ...down, climb: up.climb }).toEqual(up);
  await expect(note(d)).toContainText(
    /^Member 5 of 5, Source theta θ \(radians\) = 5, stands 2\.8 mm high, 100% of the way/,
  );
  await follow.fill("1");
  await expect(note(d)).toContainText(
    "Source theta θ (radians) = 0, stands 10.8 mm high, 0% of the way from the first value to the last. No higher member crosses it.",
  );

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    d.getByRole("button", { name: "Save 3MF ↓" }).click(),
  ]);
  const model = readModel(readFileSync(await download.path()));
  expect(model.bodies).toBe(1);
  expect(model.unit).toBe("millimeter");
  expect(model.size[2]).toBeCloseTo(10.8, 9);
  expect(model.settings.climb).toEqual({ high: 9.2, order: "down" });
  expect(model.settings.source.values).toEqual([0, 1.25, 2.5, 3.75, 5]);
  expect(model.settings.source.labels[4]).toBe("Source theta θ (radians) = 5");

  // Back in the study nothing changed, and the workshop opens as it was left.
  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(field(page.locator("body"), "Family members")).toHaveValue("5");
  await entry.click();
  d = relief(page);
  await prepared(d);
  await expect(field(d, "Heights")).toHaveValue("order");
  expect((await requests(page)).at(-1)).toEqual(down);
});

test("a descending interval climbs from its own first member", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await watchRequests(page);
  const d = await open(
    page,
    lamp(rising({ high: 9.2, order: "up" }), { from: 5, to: 0 }),
  );
  await prepared(d);
  expect((await requests(page)).at(-1).source.values).toEqual([
    5, 3.75, 2.5, 1.25, 0,
  ]);
  await expect(note(d)).toContainText(
    /^Member 1 of 5, Source theta θ \(radians\) = 5, stands 2\.8 mm high, 0% of the way/,
  );
  // Which member shows its construction in the study moves no height.
  const report = d.getByRole("region", { name: "Solid report" });
  await report.getByText("Each member's height").click();
  const list = report.getByRole("list", { name: "Each member" });
  await expect(list.getByRole("listitem")).toHaveCount(5);
  await expect(list.getByRole("listitem").nth(1)).toContainText(
    /^Member 2, at 3\.75: 4\.8 mm high, (all|[\d.]+%) of it showing\.$/,
  );
});

test("a member that draws nothing leaves its step empty", async ({ page }) => {
  test.setTimeout(90_000);
  // An ellipse of half-width √a: undefined for the first two members.
  const study = lamp(rising({ high: 9.2, order: "up" }), {
    target: "a",
    from: -1.5,
    to: 2.5,
  });
  const d = await open(page, {
    ...study,
    config: {
      ...study.config,
      kind: "evolute",
      curve: { ...study.config.curve, x: "sqrt(a)*cos(t)", y: "sin(t)" },
    },
  });
  const report = await prepared(d);
  await expect(
    d.getByRole("button", { name: "Save 3MF (not validated) ↓" }),
  ).toBeEnabled();
  await expect(note(d)).toContainText(
    /^Member 1 of 5, Shape parameter a = −1\.5, draws no line here\. Its step, 2\.8 mm high, stays empty\.$/,
  );
  await d.getByLabel("Follow a member").fill("3");
  await expect(note(d)).toContainText("a = 0.5, stands 6.8 mm high, 50% of");
  await expect(report).toContainText("2 of them draw nothing");
});

test("landings gather members, and every choice of heights keeps its own", async ({
  page,
}) => {
  test.setTimeout(150_000);
  await watchRequests(page);
  const d = await open(page, lamp(rising({ high: 9.2, order: "down" })));
  await prepared(d);
  await expect(
    d.getByRole("slider", { name: "Smooth to terraced" }),
  ).toHaveCount(0);
  await field(d, "Climb").selectOption({ label: "Landings" });
  // One to a member, as they come.
  await expect(field(d, "Landings")).toHaveValue("5");
  await field(d, "Landings").fill("3");
  await d.getByRole("checkbox", { name: "Assign filaments" }).check();
  await prepare(d);
  const last = (await requests(page)).at(-1);
  expect(last.climb).toEqual({ high: 9.2, levels: 3, order: "down" });
  expect(last).toHaveProperty("colors");
  await expect(d.getByTestId("landing-note")).toHaveText(
    /^3 landings, from 2\.8 mm to 10\.8 mm high\. Show one to see its height, layers and area\.$/,
  );
  await expect(d.getByRole("button", { name: /^Reverse/ })).toBeEnabled();

  // One height, and back: the climb returns as it was.
  await field(d, "Heights").selectOption("one");
  await expect(reverse(d)).toBeDisabled();
  await prepare(d);
  expect((await requests(page)).at(-1)).not.toHaveProperty("climb");
  await expect(reverse(d)).toHaveCount(0);
  await field(d, "Heights").selectOption("order");
  await prepare(d);
  expect((await requests(page)).at(-1).climb).toEqual(last.climb);
  // Rays that rise are another climb: no order goes with them, and the lines
  // they chose leave with them.
  await field(d, "Heights").selectOption("centers");
  await expect(
    d.getByRole("checkbox", { name: "Construction lines" }),
  ).toBeChecked();
  await prepare(d);
  expect((await requests(page)).at(-1).climb).toEqual({ high: 9.2, levels: 3 });
  await expect(d.getByLabel("Follow a ray")).toBeVisible();
  await field(d, "Heights").selectOption("order");
  await expect(
    d.getByRole("checkbox", { name: "Construction lines" }),
  ).not.toBeChecked();
});

test("turning around twice applies only the last, and Cancel keeps the climb asked for", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await watchRequests(page);
  const d = await open(page, lamp(rising({ high: 9.2, order: "up" })));
  await prepared(d);
  const before = (await requests(page)).length;
  await reverse(d).click();
  await reverse(d).click();
  await prepared(d);
  expect(
    (await requests(page)).slice(before).map((q) => q.climb.order),
  ).toEqual(["down", "up"]);
  await expect(note(d)).toContainText("stands 2.8 mm high, 0%");
  await reverse(d).click();
  await d.getByRole("button", { name: "Cancel" }).click();
  await expect(d.getByRole("status")).toContainText("Canceled");
  await expect(d.getByTestId("climb-ends")).toContainText(
    "Source theta θ (radians) = 0 stands high",
  );
  await expect(d.getByRole("button", { name: "Save 3MF ↓" })).toBeDisabled();
  await prepare(d);
  await expect(note(d)).toContainText("stands 10.8 mm high, 0%");
});

test("an engraving with one value has no order, which Heights says", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const d = await open(
    page,
    lamp(rising({ high: 9.2, order: "up" }), { from: 1, to: 1 }),
  );
  await expect(d.getByRole("alert")).toHaveText(
    "Nothing climbs here: every member's value is 1. Give the engraving two different ends, or choose another height.",
  );
  await expect(field(d, "Heights")).toHaveAttribute("aria-invalid", "true");
  await field(d, "Heights").selectOption("one");
  await expect(d.getByRole("alert")).toHaveCount(0);
  await prepare(d);
});

test("a member's line breaks where it is covered, however long it is", () => {
  const top = 5;
  // Two lines: one covered in its middle, then one apart from it, clear.
  const heights = [5, 5, 8, 8, 5, 5, NaN, 5, 5];
  const trace = Float32Array.from(
    heights.flatMap((z, i) => (Number.isNaN(z) ? [z, z, z] : [i, 0, z])),
  );
  const flat = (x: number, y: number, z: number) => `${x} ${y + z}`;
  const all = { trace: [0, heights.length] as [number, number], top };
  expect(memberPaths(trace, all, flat)).toEqual([
    "M0 5L1 5M4 5L5 5M7 5L8 5",
    "M1 5L2 5L3 5L4 5",
  ]);
  // Only its own part of the trace is drawn.
  expect(memberPaths(trace, { trace: [7, 9], top }, flat)).toEqual([
    "M7 5L8 5",
    "",
  ]);
  // The view redraws the line at every turn, and one of two members may hold
  // half of the 200,000 points a report traces. Joining them by searching the
  // path so far took 12 seconds; it is a fraction of one.
  const n = 100_000;
  const long = Float32Array.from({ length: 3 * n }, (_, i) =>
    i % 3 === 2 ? 5 : 90 * Math.sin(i / 99),
  );
  const start = performance.now();
  const [clear, under] = memberPaths(
    long,
    { trace: [0, n], top },
    (x, y) => `${x / 3} ${y / 3}`,
  );
  expect(performance.now() - start).toBeLessThan(4000);
  expect(clear.match(/L/g)).toHaveLength(n - 1);
  expect(clear.match(/M/g)).toHaveLength(1);
  expect(under).toBe("");
});

test("links with and without an order ask for what they always did", async ({
  page,
}) => {
  test.setTimeout(90_000);
  // An evolute's engraving that already rose, without an order.
  const study = lamp(rising({ high: 7 }), { target: "a", from: 1, to: 2 });
  const evolutes: PlanarStudy = {
    ...study,
    config: {
      ...study.config,
      kind: "evolute",
      curve: { ...study.config.curve, x: "a*cos(t)" },
    },
  };
  const source = studyRelief(evolutes, "x")!;
  if (source.kind !== "engraving") throw new Error(source.kind);
  const old = reliefRequest(source, rising({ high: 7 }));
  expect(old.climb).toEqual({ high: 7 });
  expect(old.source).not.toHaveProperty("values");
  const ordered = reliefRequest(source, rising({ high: 7, order: "down" }));
  expect(ordered.climb).toEqual({ high: 7, order: "down" });
  expect(ordered.source.values).toEqual([1, 1.25, 1.5, 1.75, 2]);

  // The engraving turned off, or grooves chosen, leaves no order to climb in;
  // an unusable rise with no field to show it settles without losing it.
  const single = studyRelief(
    { ...evolutes, family: { ...evolutes.family!, enabled: false } },
    "x",
  )!;
  if (single.kind !== "curve") throw new Error(single.kind);
  const kept = rising({ high: NaN, order: "down" });
  expect(reliefRequest(single, kept)).not.toHaveProperty("climb");
  expect(settledClimb(single, kept).climb).toEqual({
    high: 9.2,
    order: "down",
  });
  const d = await open(page, {
    ...lamp(rising({ high: 9.2, order: "up" })),
    family: { ...lamp().family!, enabled: false },
  });
  await prepared(d);
  await expect(field(d, "Heights")).toHaveValue("one");
  await expect(
    field(d, "Heights").locator('option[value="order"]'),
  ).toHaveCount(0);
});
