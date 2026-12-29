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
  flowCells,
  flowMoment,
  flowNote,
  flowRow,
  flowText,
  lastStep,
  openingFlow,
  speedLines,
  type FlowReport,
} from "../web/relief/streamline";
import { writeStudyLink } from "../web/study-link";
import { choosePreset } from "./helpers";
import { wireStudy } from "./study-link-wire";
import { readModel, unzip } from "./threemf";

// A vector field whose lines stand by time or by speed (#787): the way in from the
// notebook and back, the reading changed beside the drawing, the times and the full
// speed, the moment followed with its values, the files, and what a link carries. The
// lines and the solid are engine/flow_test.go's and physical/streamline_test.go's.

const preset = (title: string) =>
  presetStudy(presets.findIndex((p) => p.title === title));
const pendulum = () => preset("Pendulum phase portrait");
const relief = (page: Page) =>
  page.getByRole("dialog", { name: "A printable relief" });
const field = (d: Locator, label: string) =>
  d.getByLabel(label, { exact: true });
const errorOf = (page: Page, d: Locator, label: string) =>
  d
    .locator(".field", { has: page.getByLabel(label, { exact: true }) })
    .locator(".field-error");
const followed = (d: Locator) => d.getByTestId("followed-flow");
const tell = (d: Locator, name: "Time" | "Speed") =>
  d
    .getByRole("group", { name: "Heights tell" })
    .getByRole("button", { name, exact: true });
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
const link = async (page: Page, study: PlanarStudy) =>
  page.goto(`/?study=2d#s=${await writeStudyLink("2d", study)}`);
const enter = async (page: Page) => {
  const b = page.getByRole("button", { name: "Make physical…" });
  await expect(b).toBeEnabled({ timeout: 30_000 });
  await b.click();
  return relief(page);
};
const spots = (d: Locator) =>
  d
    .locator(".relief-followed")
    .evaluate((svg) =>
      [...svg.querySelectorAll("ellipse")].map((e) => [
        +e.getAttribute("cx")!,
        +e.getAttribute("cy")!,
      ]),
    );

test("a vector field opens as lines on one clock, tells its speed at a press, and leaves the study as it was", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await watch(page);
  const study = pendulum();
  await link(page, study);
  const d = await enter(page);
  const report = await prepared(d);
  await expect(d.locator(".lace-workshop-verdict")).toHaveText(passes);
  await expect(d).toContainText("Make physical · Vector field");
  const [first] = await requests(page);
  expect(first.source.kind).toBe("flow");
  expect(first.source.studies[0].config.curve.field).toEqual(
    study.config.curve.field,
  );
  expect(first.climb).toEqual({ high: 25.2, flow: "time" });
  expect(first).not.toHaveProperty("roles");
  for (const label of [
    "Heights",
    "Treatment",
    "Lines",
    "Face down",
    "Full speed",
  ])
    await expect(field(d, label)).toHaveCount(0);
  await expect(report).toContainText(
    "7 lines climb with time along the flow, from 2.8 mm at t = 0 to 26.8 mm at t = 9.2.",
  );
  await report.getByText("Each seed's line").click();
  const rows = report
    .getByRole("list", { name: "Each seed" })
    .getByRole("listitem");
  await expect(rows).toHaveCount(7);
  // Over the top, and out of the circle of radius 7; at the bottom |v| = 2.8.
  await expect(rows.nth(5)).toContainText("to the escape circle, at t = 2.");
  await expect(rows.nth(5)).toContainText("fastest at 2.8,");

  // One moment is one height on every line, and the values are each seed's own.
  await expect(followed(d)).toContainText(
    "At t = 3.68, 5 lines all stand 12.4 mm high.",
  );
  expect(await spots(d)).toHaveLength(5);
  const clock = field(d, "Follow the flow");
  await clock.fill("0");
  await expect(followed(d)).toContainText("7 lines all stand 2.8 mm high.");
  await d.getByText("Every seed at t = 0").click();
  const table = d.getByRole("table", { name: "Every seed at this moment" });
  const value = (seed: number) => table.getByRole("row").nth(seed);
  // Its orbit takes less time than the study, so a second turn runs over the first.
  await expect(value(1)).toHaveText(/^1\s*1\.2\s*2\.8 mm, covered$/);
  await expect(value(7)).toHaveText(/^7\s*2\.8\s*2\.8 mm$/);

  // The same lines by speed, asked for beside the drawing: |(y, −sin x)| = |y| at
  // the bottom, out of 2.8 over a rise of 24.
  await tell(d, "Speed").click();
  await prepared(d);
  await expect(tell(d, "Speed")).toHaveAttribute("aria-pressed", "true");
  const second = (await requests(page)).at(-1);
  expect(second.climb).toEqual({ high: 25.2, flow: "speed" });
  expect(second.source).toEqual(first.source);
  await expect(report).toContainText(
    "7 lines stand by speed, from 2.8 mm at rest to 26.8 mm at 2.8.",
  );
  await expect(clock).toHaveValue("0");
  await expect(value(1)).toHaveText(/^1\s*1\.2\s*13\.1 mm$/);
  await expect(value(7)).toHaveText(/^7\s*2\.8\s*26\.8 mm$/);
  await clock.press("End");
  await expect(value(6)).toContainText("Ended");
  await expect(d.locator(".lace-workshop-verdict")).toHaveText(passes);

  // Back to the study, which nothing here changed, and in again as it was left.
  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(d).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Make physical…" }),
  ).toBeFocused();
  await enter(page);
  await prepared(d);
  await expect(tell(d, "Speed")).toHaveAttribute("aria-pressed", "true");
  expect((await requests(page)).at(-1)).toEqual(second);
});

test("lines are followed back from their seeds, a full speed is entered, and a wrong value is refused under its field", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await watch(page);
  await link(page, pendulum());
  const d = await enter(page);
  const report = await prepared(d);
  const [from, to] = [field(d, "Starts at t"), field(d, "Ends at t")];
  await expect(from).toHaveValue("");
  await from.fill("-pi/2");
  await to.fill("3");
  await to.blur();
  await expect(status(d)).toContainText(
    "Settings changed: prepare again before saving.",
  );
  await expect(d.locator("#relief-artwork")).toHaveAttribute(
    "data-stale",
    "true",
  );
  await prepare(d);
  expect((await requests(page)).at(-1).climb).toEqual({
    high: 25.2,
    from: -Math.PI / 2,
    to: 3,
    flow: "time",
  });
  await expect(report).toContainText(
    "from 2.8 mm at t = −1.571 to 26.8 mm at t = 3.",
  );
  await field(d, "Follow the flow").fill("0");
  await expect(followed(d)).toContainText(
    "At t = −1.571, 1.571 before the seeds",
  );

  // Backward is refused here, and a start past the study's end by Go.
  await to.fill("-2");
  await to.blur();
  await expect(errorOf(page, d, "Ends at t")).toHaveText(
    "The ending time must come after the starting time.",
  );
  await to.fill("");
  await from.fill("10");
  await from.blur();
  await d.getByRole("button", { name: /^Prepare/ }).click();
  await expect(errorOf(page, d, "Starts at t")).toHaveText(
    "The study ends at t = 9.2: start before it, or enter a later ending time.",
  );

  // By speed, a full one of its own cuts the faster lines off level.
  await from.fill("");
  await from.blur();
  await tell(d, "Speed").click();
  await prepared(d);
  const full = field(d, "Full speed");
  await full.fill("0");
  await full.blur();
  await expect(errorOf(page, d, "Full speed")).toHaveText(
    "The full speed must be above 0; empty chooses it automatically.",
  );
  await full.fill("sqrt(4)");
  await full.blur();
  await prepare(d);
  expect((await requests(page)).at(-1).climb).toEqual({
    high: 25.2,
    flow: "speed",
    fullSpeed: 2,
  });
  await expect(report).toContainText("to 26.8 mm at 2.");
  await expect(report).toContainText(
    "of them runs faster and is cut off level",
  );

  // Canceled, it can be asked for anew.
  await field(d, "Grid step (mm)").fill("0.05");
  await d.getByRole("button", { name: /^Prepare/ }).click();
  await d.getByRole("button", { name: "Cancel" }).click();
  await expect(status(d)).toContainText("Canceled");
  await field(d, "Grid step (mm)").fill("");
  await prepare(d);
});

test("the example turns from speed to time and back, and its file holds what its heights tell", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await watch(page);
  await page.goto("/");
  await choosePreset(page, { label: "Round a Stone, by Speed" });
  const d = relief(page);
  await prepared(d);
  await expect(d.locator(".lace-workshop-verdict")).toHaveText(passes);
  // Removal leaves the slits between the lines open, and its help says so.
  await d
    .getByRole("button", { name: "About removing features below the minimums" })
    .click();
  await expect(d).toContainText("fills closed openings too small to print");
  const opened = (await requests(page)).at(-1);
  // Drops let go side by side: nearest the stone, one falls behind.
  await expect(followed(d)).toContainText("seed 8 the slowest");
  await tell(d, "Time").click();
  await prepared(d);
  await expect(followed(d)).toContainText("14 lines all stand");
  await tell(d, "Speed").click();
  await prepared(d);
  expect((await requests(page)).at(-1)).toEqual(opened);
  await field(d, "Climb").selectOption("terraces");
  await d
    .getByRole("checkbox", { name: /filament/i })
    .first()
    .check();
  await prepare(d);
  // The reading is kept with the landings.
  expect((await requests(page)).at(-1).climb).toMatchObject({
    flow: "speed",
    levels: 6,
  });
  const project = await save(page, d, /^Save for Bambu Studio/);
  expect(unzip(project).has("Metadata/model_settings.config")).toBe(true);
  await field(d, "Climb").selectOption("smooth");
  await prepare(d);
  const model = readModel(await save(page, d, /^Save 3MF/));
  expect(model.bodies).toBe(1);
  expect(model.settings.climb).toEqual({ high: 13.2, flow: "speed" });
  const { flow } = model.source;
  expect(flow).toMatchObject({ reading: "speed", automatic: true, seed: 0 });
  expect(flow.lines).toHaveLength(14);
  // Beside the stone the nearest lines run at nearly 2, and slowest before it.
  expect(flow.full).toBeGreaterThan(1.6);
  expect(flow.full).toBeLessThan(2);
  expect(flow.lines[6].slow.speed).toBeLessThan(0.8);
});

test("a link carries the reading, the times and the full speed, and an older one opens by time", async ({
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
    ...pendulum(),
    physical: {
      ...defaultRelief("flow"),
      open: true,
      // Grooves, kept from another study: lines are raised, and named so.
      treatment: "recessed" as const,
      climb: {
        high: 14,
        from: -0.5,
        to: 4,
        flow: "speed" as const,
        fullSpeed: 3,
      },
    },
  };
  await link(page, study);
  const d = relief(page);
  await prepared(d);
  await expect(field(d, "Full speed")).toHaveValue("3");
  expect((await requests(page)).at(-1).climb).toEqual(study.physical.climb);
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    d.getByRole("button", { name: /^Save 3MF/ }).click(),
  ]);
  expect(file.suggestedFilename()).toBe("vector-field-raised-120mm.3mf");
  await d.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).copied))
    .toBeTruthy();
  const saved = wireStudy(
    new URL(await page.evaluate(() => (window as any).copied)).hash.slice(3),
  );
  expect(saved.physical).toEqual(study.physical);

  // Settings kept from before a vector field could be printed.
  const { climb: _, ...without } = study.physical;
  await page.goto("about:blank");
  await link(page, { ...study, physical: without });
  await prepared(relief(page));
  expect((await requests(page)).at(-1).climb).toEqual({
    high: 25.2,
    flow: "time",
  });
});

const NONE = [NaN, NaN, NaN, NaN, NaN, NaN];
const line = {
  back: "seed",
  ahead: "domain",
  distance: 2,
  length: 20,
} as const;
const report = (over: Partial<FlowReport> = {}): FlowReport => ({
  reading: "time",
  seed: 0,
  from: 0,
  to: 2,
  full: 4,
  automatic: true,
  mean: 1,
  cut: 0,
  timed: false,
  solver: 0,
  lines: [
    {
      ...line,
      from: 0,
      to: 2,
      top: 9,
      fast: { t: 2, speed: 3 },
      slow: { t: 0, speed: 1 },
      shown: 1,
    },
    {
      ...line,
      from: 0,
      to: 1,
      ahead: "escape",
      top: 5,
      fast: { t: 0, speed: 2 },
      slow: { t: 1, speed: 2 },
      shown: 0.5,
    },
    {
      none: "outside",
      from: 0,
      to: 0,
      distance: 0,
      length: 0,
      top: 0,
      fast: { t: 0, speed: 0 },
      slow: { t: 0, speed: 0 },
      shown: 0,
    },
  ],
  // A time, then x, y, speed, top, the highest over it and the solid's own for each.
  moments: new Float64Array(
    [
      [0, 0, 0, 1, 1, 1, 1, 30, 0, 2, 1, 4, 4, ...NONE],
      [1, 5, 0, 2, 5, 5, 5, 25, 0, 2, 5, 5, 5, ...NONE],
      [2, 9, 0, 3, 9, 9, 9, ...NONE, ...NONE],
    ].flat(),
  ),
  ...over,
});

test("a moment reads every seed from one row, and says where a line has ended", () => {
  const r = report();
  expect(lastStep(r)).toBe(2);
  const m = flowMoment(r, 1)!;
  expect(m).toMatchObject({ index: 1, t: 1, along: 0.5 });
  expect(m.places.map((p) => p?.x)).toEqual([5, 25, undefined]);
  expect(flowText(r, m)).toBe(
    "At t = 1, 2 lines all stand 5 mm high. Every seed moves at 2.",
  );
  expect(flowText(r, flowMoment(r, 0)!)).toBe(
    "At t = 0, 2 lines all stand 1 mm high. Seed 2 is the fastest, at 2; seed 1 the slowest, at 1.",
  );
  const speed = report({ reading: "speed" });
  expect(flowText(speed, flowMoment(speed, 2)!)).toBe(
    "At t = 2. Seed 1 moves at 3, 9 mm high.",
  );
  const cells = (k: number) =>
    r.lines.map((_, i) => flowCells(r, flowMoment(r, k)!, i));
  expect(cells(0)).toEqual([
    ["1", "1 mm"],
    ["2", "1 mm, covered"],
    ["No line", ""],
  ]);
  expect(cells(2)[1]).toEqual(["Ended", ""]);
  // Past the end of a shorter flow prepared since.
  expect(flowMoment(r, 400)!.t).toBe(2);
  expect(flowMoment(report({ moments: undefined }), 0)).toBeUndefined();
  // Speeds 1, 2 and 3 of a greatest 3, each line only where it is.
  expect(speedLines(r)).toEqual({
    lines: ["M0 66.67L500 35.33L1000 4", "M0 35.33L500 35.33", ""],
  });
  // Past the full speed the curve is cut a little above it.
  expect(speedLines(report({ reading: "speed", full: 2 })).full).toBe(22.8);
});

test("the report tells why a seed has no line, no time or no steady field", () => {
  const r = report();
  expect(flowNote(r)).toBe(
    "Seed 3 is outside the escape circle, so no time or speed is read there. Where a line passes over itself, its later pass shows.",
  );
  const [a, b] = r.lines;
  const still = report({ lines: [a, { ...b, post: true, shown: 1 }] });
  expect(flowNote(still)).toBe(
    "Seed 2 stays put, so time cannot be read along it: a post stands at the last moment's height.",
  );
  expect(flowNote({ ...still, reading: "speed" })).toBe(
    "Seed 2 stays put, and is a post.",
  );
  expect(flowNote(report({ lines: [a], timed: true }))).toBe(
    "The field changes with t, so these are the paths of moving points, not the streamlines of one moment.",
  );
  expect(flowNote(report({ lines: [a] }))).toBe("");
  expect(flowRow(r, 0)).toBe(
    "Seed 1 runs 20 mm, from its seed to the study's end, t = 2, slowest at 1, t = 0, and fastest at 3, t = 2; all of it showing.",
  );
  expect(flowRow(r, 1)).toBe(
    "Seed 2 runs 20 mm, from its seed to the escape circle, at t = 1, always at 2; 50% of it showing.",
  );
  expect(flowRow(report({ lines: [{ ...a, repeats: 1 }] }), 0)).toContain(
    "it runs along a line already drawn.",
  );
});

test("a reading stays with a vector field, which keeps only its own climb", () => {
  const source = studyRelief(pendulum(), "pendulum")!;
  const other = studyRelief(presetStudy(0), "ellipse")!;
  const chase = studyRelief(preset("Seven pursuers & an evolute"), "seven")!;
  const p = defaultRelief("flow");
  const climb: Climb = {
    high: 9,
    from: 1,
    to: 2,
    order: "up",
    turns: "signed",
    full: 2,
    flow: "speed",
    fullSpeed: 3,
  };
  expect(climbOf(source, { ...p, climb })).toEqual({
    high: 9,
    from: 1,
    to: 2,
    flow: "speed",
    fullSpeed: 3,
  });
  // By time a full speed waits.
  expect(climbOf(source, { ...p, climb: { ...climb, flow: "time" } })).toEqual({
    high: 9,
    from: 1,
    to: 2,
    flow: "time",
  });
  const own: Climb = { high: 9, flow: "speed", fullSpeed: 3 };
  for (const s of [other, chase])
    expect(climbOf(s, { ...p, climb: own })).toEqual({ high: 9 });
  const { climb: _, ...bare } = p;
  expect(settledClimb(source, bare).climb).toEqual(openingFlow);
  expect(
    reliefProblem({ ...p, climb: { ...own, fullSpeed: 0 } }, false, source),
  ).toMatchObject({ field: "climb.fullSpeed" });
  // One left unusable has no field by time, or in another study, to mend it in.
  const left: Climb = { ...own, flow: "time", fullSpeed: 0 };
  expect(reliefProblem({ ...p, climb: left }, false, source)).toBeUndefined();
  expect(
    reliefProblem({ ...p, climb: { ...own, fullSpeed: 0 } }, false, chase),
  ).toBeUndefined();
  expect(
    reliefRequest(source, { ...p, treatment: "recessed", faceDown: true }),
  ).toMatchObject({ design: { treatment: "raised" } });
});
