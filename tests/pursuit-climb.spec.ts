import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { presetStudy, type PlanarStudy } from "../web/planar-link";
import { presets } from "../web/presets";
import { climbOf, settledClimb, type Climb } from "../web/relief/climb";
import {
  defaultRelief,
  reliefProblem,
  reliefRequest,
  studyRelief,
} from "../web/relief/model";
import {
  chaseEnd,
  chaseMoment,
  gapLines,
  lastMoment,
  momentText,
  openingChase,
  type ChaseReport,
} from "../web/relief/pursuit";
import { writeStudyLink } from "../web/study-link";
import { choosePreset } from "./helpers";
import { wireStudy } from "./study-link-wire";
import { readModel, unzip } from "./threemf";

// A pursuit whose arms climb in time (#786): the way in from the notebook and
// back, the clock followed, the times that stand low and high, how each chase
// ends, the files, and what a link carries. The chase and the solid are
// engine/chase_test.go's and physical/pursuit_test.go's.

const preset = (title: string) =>
  presetStudy(presets.findIndex((p) => p.title === title));
const seven = () => preset("Seven pursuers & an evolute");
const relief = (page: Page) =>
  page.getByRole("dialog", { name: "A printable relief" });
const field = (d: Locator, label: string) =>
  d.getByLabel(label, { exact: true });
const errorOf = (page: Page, d: Locator, label: string) =>
  d
    .locator(".field", { has: page.getByLabel(label, { exact: true }) })
    .locator(".field-error");
const followed = (d: Locator) => d.getByTestId("followed-moment");
const ends = (d: Locator) => d.getByTestId("chase-end");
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
const link = async (page: Page, study: PlanarStudy) =>
  page.goto(`/?study=2d#s=${await writeStudyLink("2d", study)}`);
const enter = async (page: Page) => {
  const b = page.getByRole("button", { name: "Make physical…" });
  await expect(b).toBeEnabled({ timeout: 30_000 });
  await b.click();
  return relief(page);
};
// The marks over the drawing: each pursuer, and the lines that join them.
const marks = (d: Locator) =>
  d.locator(".relief-followed").evaluate((svg) => ({
    spots: [...svg.querySelectorAll("ellipse")].map((e) => [
      +e.getAttribute("cx")!,
      +e.getAttribute("cy")!,
    ]),
    edges: (svg.querySelector("path")!.getAttribute("d")!.match(/M/g) ?? [])
      .length,
  }));

test("a pursuit opens as arms on one clock, is followed by the moment, and leaves the study as it was", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await watch(page);
  const study = seven();
  await link(page, study);
  const d = await enter(page);
  const report = await prepared(d);
  await expect(verdict(d)).toHaveText(passes);
  // Named for what is printed, not for the study's construction.
  await expect(d).toContainText("Make physical · Cyclic pursuit");
  const [first] = await requests(page);
  expect(first.source.kind).toBe("pursuit");
  expect(first.source.studies[0].config.curve.pursuit).toEqual(
    study.config.curve.pursuit,
  );
  expect(first.climb).toEqual({ high: 25.2 });
  expect(first).not.toHaveProperty("roles");
  // The chase alone: no other height, line or side to choose.
  for (const label of ["Heights", "Treatment", "Lines", "Face down"])
    await expect(field(d, label)).toHaveCount(0);
  await expect(report).toContainText(
    "7 arms climb with the chase's clock, from 2.8 mm at t = 0 to 26.8 mm at t = 2.302.",
  );
  await expect(ends(d)).toContainText(
    "Every pursuer comes within the capture distance of its target at t = 2.302",
  );
  // 1/sin(π/7), the moment the polygon would close.
  await expect(ends(d)).toContainText(
    "every arm within 0.125 mm of the rest. A full meeting would lie among them, by t = 2.305 at these equal speeds.",
  );
  await report.getByText("Each pursuer's arm").click();
  await expect(
    report.getByRole("list", { name: "Each pursuer" }).getByRole("listitem"),
  ).toHaveCount(7);
  await expect(
    report.getByText("Pursuers 1 and 7 are the first to touch"),
  ).toBeVisible();

  // The clock: every pursuer at one height, r = 1 − t sin(π/7) from the center.
  const clock = field(d, "Follow the chase");
  await expect(followed(d)).toContainText(
    "At t = 0.9208 every pursuer stands 12.4 mm high",
  );
  const opened = await marks(d);
  expect(opened.spots).toHaveLength(7);
  expect(opened.edges).toBe(7);
  await clock.fill("300");
  await expect(followed(d)).toContainText(
    "At t = 1.727 every pursuer stands 20.8 mm high",
  );
  const later = await marks(d);
  const across = (at: number[][]) =>
    Math.max(...at.map(([x]) => x)) - Math.min(...at.map(([x]) => x));
  expect(across(later.spots)).toBeLessThan(0.6 * across(opened.spots));
  await clock.fill("0");
  await expect(followed(d)).toContainText("every pursuer stands 2.8 mm high");
  await clock.press("End");
  await expect(followed(d)).toContainText("every pursuer stands 26.8 mm high");

  // Back to the study, which nothing here changed, and in again as it was left.
  await field(d, "High rise (mm)").fill("12");
  await expect(
    d.locator(".lace-workshop-controls").getByRole("status"),
  ).toContainText("Settings changed");
  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(d).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Make physical…" }),
  ).toBeFocused();
  await enter(page);
  await expect(field(d, "High rise (mm)")).toHaveValue("12");
  await prepared(d);
  expect((await requests(page)).at(-1).source).toEqual(first.source);
});

test("the times stand low and high where they are put, and a wrong one is refused under its field", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await watch(page);
  await link(page, seven());
  const d = await enter(page);
  await prepared(d);
  const [from, to] = [field(d, "Starts at t"), field(d, "Ends at t")];
  await expect(from).toHaveValue("");
  await from.fill("1/2");
  await to.fill("sqrt(2)");
  await to.blur();
  await expect(
    d.locator(".lace-workshop-controls").getByRole("status"),
  ).toContainText("Settings changed: prepare again before saving.");
  // What is drawn is still the last prepared, and says so.
  await expect(d.locator("#relief-artwork")).toHaveAttribute(
    "data-stale",
    "true",
  );
  const report = await prepare(d);
  expect((await requests(page)).at(-1).climb).toEqual({
    high: 25.2,
    from: 0.5,
    to: Math.SQRT2,
  });
  await expect(report).toContainText(
    "from 2.8 mm at t = 0.5 to 26.8 mm at t = 1.414",
  );
  await expect(ends(d)).toContainText(
    "The climb is cut at t = 1.414, with the chase still running. The arms end up to",
  );
  await expect(ends(d)).toContainText("nothing made up between them");

  // Past the capture, the arms stop where the chase does, short of the top.
  await from.fill("");
  await to.fill("3");
  await prepare(d);
  await expect(report).toContainText("to 21.2 mm at t = 2.302");
  await expect(ends(d)).toContainText(
    "The high rise, at t = 3, is never reached.",
  );

  // Backward is refused here, and a start after the end by Go.
  await from.fill("4");
  await from.blur();
  await expect(errorOf(page, d, "Ends at t")).toHaveText(
    "The ending time must come after the starting time.",
  );
  await to.fill("5");
  await to.blur();
  await d.getByRole("button", { name: /^Prepare/ }).click();
  await expect(errorOf(page, d, "Starts at t")).toHaveText(
    "The chase is over at t = 2.30211: start before it.",
  );
  // Cleared, the times are the chase's again, and a canceled solid can be asked
  // for anew.
  await from.fill("");
  await to.fill("");
  await to.blur();
  await expect(errorOf(page, d, "Starts at t")).toHaveCount(0);
  await field(d, "Grid step (mm)").fill("0.05");
  await d.getByRole("button", { name: /^Prepare/ }).click();
  await d.getByRole("button", { name: "Cancel" }).click();
  await expect(
    d.locator(".lace-workshop-controls").getByRole("status"),
  ).toContainText("Canceled");
  await field(d, "Grid step (mm)").fill("");
  await prepare(d);
  await expect(report).toContainText("to 26.8 mm at t = 2.302");
});

test("a slow pursuer caught early leaves the arms apart, on the same clock, and the landings take filaments", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await choosePreset(page, { label: "The Slow One Is Caught" });
  const d = relief(page);
  const report = await prepared(d);
  await expect(verdict(d)).toHaveText(passes);
  await expect(ends(d)).toContainText(
    "Pursuer 2 comes within the capture distance of pursuer 3 at t = 2.059, which stops the chase for everyone. The arms end up to 16.9 mm apart, with nothing made up between them.",
  );
  await expect(ends(d)).not.toContainText("Equal speeds");
  await report.getByText("Each pursuer's arm").click();
  const arms = report.getByRole("list", { name: "Each pursuer" });
  await expect(arms).toContainText("Pursuer 2, at speed 1, runs 97.9 mm");
  await expect(arms).toContainText("Pursuer 3, at speed 0.8, runs 78.3 mm");
  await expect(followed(d)).toContainText("having run 31.3 to 39.2 mm");

  // The file says how the chase ended, for each pursuer.
  const model = readModel(await save(page, d, /^Save 3MF/));
  expect(model.bodies).toBe(1);
  expect(model.settings.source.kind).toBe("pursuit");
  expect(model.settings.climb).toEqual({ high: 25.2, to: 2.3021 });
  const { chase } = model.source;
  expect(chase).toMatchObject({ stop: "capture", pair: [1, 2] });
  expect(chase.together).toBe(false);
  expect(chase.arms.map((a: { speed: number }) => a.speed)).toEqual([
    1, 1, 0.8, 1, 1, 1, 1,
  ]);
  expect(chase.arms[2].length).toBeCloseTo(0.8 * chase.arms[0].length, 6);

  // Cut into landings, each a stretch of equal time, with filaments.
  await field(d, "Climb").selectOption("terraces");
  await d
    .getByRole("checkbox", { name: /^A filament for each|filament/i })
    .first()
    .check();
  await prepare(d);
  await expect(field(d, "Show a landing")).toBeVisible();
  // The times are kept with the landings.
  await expect(field(d, "Ends at t")).toHaveValue("2.3021");
  await expect(followed(d)).toContainText("every pursuer stands 12.4 mm high");
  const project = await save(page, d, /^Save for Bambu Studio/);
  expect(unzip(project).has("Metadata/model_settings.config")).toBe(true);
});

test("a link carries the times, and an older one opens a pursuit without any", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text: string) => ((window as any).copied = text),
      },
    }),
  );
  await watch(page);
  const study = {
    ...seven(),
    physical: {
      ...defaultRelief("pursuit"),
      open: true,
      // Grooves, kept from another study: arms are raised, and named so.
      treatment: "recessed" as const,
      climb: { high: 14, from: 0.25, to: 2.5 },
    },
  };
  await link(page, study);
  const d = relief(page);
  await prepared(d);
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    d.getByRole("button", { name: /^Save 3MF/ }).click(),
  ]);
  expect(file.suggestedFilename()).toBe("cyclic-pursuit-raised-120mm.3mf");
  await expect(field(d, "Starts at t")).toHaveValue("0.25");
  await expect(field(d, "Ends at t")).toHaveValue("2.5");
  expect((await requests(page)).at(-1).climb).toEqual({
    high: 14,
    from: 0.25,
    to: 2.5,
  });
  await d.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).copied))
    .toBeTruthy();
  const saved = wireStudy(
    new URL(await page.evaluate(() => (window as any).copied)).hash.slice(3),
  );
  expect(saved.physical).toEqual(study.physical);

  // One whose settings came before there were times, or a climb at all.
  const { climb: _, ...without } = study.physical;
  await page.goto("about:blank");
  await link(page, { ...study, physical: without });
  await prepared(relief(page));
  expect((await requests(page)).at(-1).climb).toEqual({ high: 25.2 });
});

const report = (over: Partial<ChaseReport> = {}): ChaseReport => ({
  from: 0,
  to: 2,
  end: 2,
  known: 2,
  stop: "capture",
  pair: [0, 1],
  gap: 0,
  spread: 0.1,
  together: true,
  solver: 0,
  arms: [
    { speed: 1, distance: 2, length: 20, top: 9, shown: 1 },
    { speed: 0.5, distance: 1, length: 10, top: 9, shown: 0.5 },
  ],
  // Two along a line, 30 mm apart, meeting at the end.
  moments: new Float64Array([
    0, 1, 0, 0, 1, 1, 30, 0, 1, 1, 1, 5, 10, 0, 5, 5, 25, 0, 9, 9, 2, 9, 20, 0,
    9, 9, 20, 0, 9, 9,
  ]),
  ...over,
});

test("a moment reads every pursuer from one row", () => {
  const r = report();
  expect(lastMoment(r)).toBe(2);
  const m = chaseMoment(r, 1)!;
  expect(m).toMatchObject({ index: 1, t: 1, along: 0.5, top: 5 });
  expect(m.gaps).toEqual([15, 15]);
  expect(momentText(r, m)).toBe(
    "At t = 1 every pursuer stands 5 mm high, having run 5 to 10 mm. Each is 15 mm from its target. Higher arms stand over pursuer 2 here.",
  );
  // Past the end of a shorter chase prepared since.
  expect(chaseMoment(r, 400)!.t).toBe(2);
  expect(chaseMoment(report({ moments: undefined }), 0)).toBeUndefined();
  expect(gapLines(r)).toEqual(Array(2).fill("M0 4L500 51L1000 98"));
});

test("each end is told apart from the others", () => {
  const apart = { together: false, spread: 12 };
  const says = (over: Partial<ChaseReport>) => chaseEnd(report(over));
  expect(says({})).toContain("A full meeting would lie among them.");
  expect(says({ ...apart })).toContain(
    "which stops the chase for everyone. The arms end up to 12 mm apart",
  );
  expect(says({ ...apart, stop: "cut" })).toContain(
    "The climb is cut at t = 2",
  );
  expect(says({ ...apart, stop: "domain" })).toContain(
    "The study ends at t = 2",
  );
  expect(says({ ...apart, stop: "exhausted" })).toContain(
    "The solver ran out of steps at t = 2",
  );
  expect(says({ to: 3 })).toContain("at t = 3, is never reached");
  expect(says({ meetsBy: 2.1 })).toContain("by t = 2.1 at these equal");
  expect(says({ ...apart, stop: "cut", meetsBy: 2.1 })).toContain(
    "Equal speeds would bring them all together by t = 2.1.",
  );
});

test("times stay with a pursuit, and a pursuit keeps only its own climb", () => {
  const source = studyRelief(seven(), "seven")!;
  const other = studyRelief(presetStudy(0), "ellipse")!;
  const p = defaultRelief("pursuit");
  const climb: Climb = {
    high: 9,
    from: 1,
    to: 2,
    order: "up",
    turns: "signed",
    full: 2,
  };
  expect(climbOf(source, { ...p, climb })).toEqual({ high: 9, from: 1, to: 2 });
  expect(climbOf(other, { ...p, climb: { high: 9, from: 1, to: 2 } })).toEqual({
    high: 9,
  });
  const { climb: _, ...bare } = p;
  expect(settledClimb(source, bare).climb).toEqual(openingChase);
  expect(settledClimb(other, bare)).not.toHaveProperty("climb");
  expect(
    reliefProblem({ ...p, climb: { high: 9, from: 2, to: 2 } }, false, source),
  ).toMatchObject({ field: "climb.to" });
  expect(
    reliefRequest(source, { ...p, treatment: "recessed", faceDown: true }),
  ).toMatchObject({ design: { treatment: "raised" } });
  // What a curve's own rise left unusable has no field here to mend it in.
  const left: Climb = { high: 9, turns: "signed", full: 0 };
  expect(reliefProblem({ ...p, climb: left }, false, other)).toMatchObject({
    field: "climb.full",
  });
  expect(reliefProblem({ ...p, climb: left }, false, source)).toBeUndefined();
});
