import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { planarStudy, presetStudy, type PlanarStudy } from "../web/planar-link";
import { presets } from "../web/presets";
import {
  defaultRelief,
  reliefRequest,
  studyRelief,
  type ReliefPhysical,
} from "../web/relief/model";
import { settledClimb } from "../web/relief/climb";
import {
  turnPoint,
  turnSection,
  turnText,
  turnTrack,
  type TurnReport,
} from "../web/relief/turns";
import { readStudyLink, writeStudyLink } from "../web/study-link";
import { readModel } from "./threemf";

// A study's curve that rises with its curvature (#776): the choice, the two
// readings beside the drawing, the place followed along it, what a link and the
// file carry, and what is refused. The heights themselves are
// physical/turns_test.go's.

const relief = (page: Page) =>
  page.getByRole("dialog", { name: "A printable relief" });
const field = (d: Locator, label: string) =>
  d.getByLabel(label, { exact: true });
const note = (d: Locator) => d.getByTestId("followed-turn");
const reading = (d: Locator, name: "Magnitude" | "Signed") =>
  d
    .getByRole("group", { name: "Read curvature by" })
    .getByRole("button", { name });
async function prepared(d: Locator) {
  await expect(d.locator(".lace-workshop-view")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 60_000 },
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

const titled = (title: string) =>
  presetStudy(presets.findIndex((p) => p.title === title));
const rising = (climb: ReliefPhysical["climb"]): ReliefPhysical => ({
  ...defaultRelief("curve"),
  climb,
});
const bent = (
  climb?: ReliefPhysical["climb"],
  curve: Partial<PlanarStudy["config"]["curve"]> = {},
  title = "Ellipse & its evolute",
): PlanarStudy => {
  const study = titled(title);
  return {
    ...study,
    config: {
      ...study.config,
      curve: { ...study.config.curve, ...curve },
    },
    ...(climb && { physical: { ...rising(climb), open: true } }),
  };
};
const open = async (page: Page, study: PlanarStudy) => {
  await page.goto("about:blank");
  await page.goto(`/?study=2d#s=${await writeStudyLink("2d", study)}`);
  return relief(page);
};

test("a curve rises with its curvature, by magnitude and signed", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await watchRequests(page);
  await open(page, titled("Ellipse & its evolute"));
  const entry = page.getByRole("button", { name: "Make physical…" });
  await entry.click();
  let d = relief(page);
  await prepared(d);
  await expect(reading(d, "Signed")).toHaveCount(0);
  await field(d, "Lines").selectOption({ label: "Construction" });
  await field(d, "Heights").selectOption({
    label: "Rise where the curve turns",
  });
  // The curve is drawn alone, so the choice of lines waits.
  await expect(field(d, "Lines")).toHaveCount(0);
  await expect(
    d.getByRole("checkbox", { name: "Construction lines" }),
  ).toHaveCount(0);
  await expect(reading(d, "Magnitude")).toHaveAttribute("aria-pressed", "true");
  const report = await prepare(d);
  const plain = (await requests(page)).at(-1);
  expect(plain.climb).toEqual({ high: 9.2, turns: "magnitude" });
  expect(plain.roles).toEqual(["curve"]);
  await expect(d.locator(".lace-workshop-verdict")).toHaveText(
    "Validated: every required check passes.",
  );
  // (2 cos t, 3 sin t) turns most at its ends, a/b² = 3/4, and least, b/a² =
  // 2/9, at its sides.
  await expect(report).toContainText(
    "Straight stretches stand at 2.8 mm, with the frame, and the curve rises in proportion to how sharply it turns, up to a curvature of 0.75 (a radius of 1.333). The floor's top is at 1.6 mm.",
  );
  await expect(note(d)).toContainText(
    /turns left with curvature 0\.75, a radius of 1\.33\. It stands 10\.8 mm high\.$/,
  );
  const follow = d.getByLabel("Follow the curve");
  await follow.fill("0");
  // 1.6 + 1.2 + 8 × (2/9)/(3/4).
  await expect(note(d)).toHaveText(
    "At t = 0 the curve turns left with curvature 0.222, a radius of 4.5. It stands 5.17 mm high.",
  );
  // Its mark is a dot whatever the drawing's shape, 11 pixels across.
  const dot = (await d.locator(".relief-followed ellipse").boundingBox())!;
  expect(dot.width).toBeCloseTo(11, 0);
  expect(dot.height).toBeCloseTo(11, 0);

  // The other reading is one action: one request, the buttons keep their place
  // and the focus, and the place followed stays.
  const at = await reading(d, "Signed").boundingBox();
  const asked = (await requests(page)).length;
  await reading(d, "Signed").focus();
  await page.keyboard.press("Enter");
  await expect(d.getByTestId("turn-reading")).toContainText("Left turns stand");
  await prepared(d);
  await expect(reading(d, "Signed")).toBeFocused();
  expect(await reading(d, "Signed").boundingBox()).toEqual(at);
  const signed = (await requests(page)).at(-1);
  expect((await requests(page)).length).toBe(asked + 1);
  expect(signed).toEqual({
    ...plain,
    climb: { high: 9.2, turns: "signed" },
  });
  await expect(note(d)).toHaveText(
    "At t = 0 the curve turns left with curvature 0.222, a radius of 4.5. It stands 7.99 mm high, 1.19 mm above neutral.",
  );
  await expect(report).toContainText(
    "Straight stretches stand at the neutral 6.8 mm, with the frame; left turns rise above it and right turns sink below",
  );

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    d.getByRole("button", { name: "Save 3MF ↓" }).click(),
  ]);
  const model = readModel(readFileSync(await download.path()));
  expect(model.bodies).toBe(1);
  expect(model.unit).toBe("millimeter");
  expect(model.size[2]).toBeCloseTo(10.8, 2);
  expect(model.settings.climb).toEqual({ high: 9.2, turns: "signed" });
  expect(model.settings.roles).toEqual(["curve"]);

  // Back in the study nothing changed, and the workshop opens as it was left.
  await d.getByRole("button", { name: "Return to study" }).click();
  await entry.click();
  d = relief(page);
  await prepared(d);
  expect((await requests(page)).at(-1)).toEqual(signed);

  // One height brings back the lines that waited, and the reading comes back
  // with the next rise.
  await field(d, "Heights").selectOption("one");
  await expect(field(d, "Lines")).toHaveValue("construction");
  await expect(reading(d, "Signed")).toHaveCount(0);
  await field(d, "Heights").selectOption("centers");
  await prepare(d);
  expect((await requests(page)).at(-1).climb).toEqual({ high: 9.2 });
  await field(d, "Heights").selectOption("turns");
  await expect(reading(d, "Signed")).toHaveAttribute("aria-pressed", "true");
});

test("the full curvature is entered, cut off, refused and cleared", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await watchRequests(page);
  const d = await open(page, bent({ high: 9.2, turns: "magnitude" }));
  const report = await prepared(d);
  const full = field(d, "Full curvature");
  await expect(full).toHaveValue("");
  await full.fill("1/2");
  await full.press("Enter");
  await expect(d.getByRole("status")).toContainText("prepare again");
  await expect(d.getByRole("button", { name: "Save 3MF ↓" })).toBeDisabled();
  await prepare(d);
  expect((await requests(page)).at(-1).climb).toEqual({
    high: 9.2,
    turns: "magnitude",
    full: 0.5,
  });
  await expect(report).toContainText(
    /up to a curvature of 0\.5 \(a radius of 2\)\. [\d.]+% of the curve turns more sharply and is cut off level\./,
  );
  await expect(note(d)).toContainText("It is past full height, cut off level.");
  await full.fill("0");
  await full.press("Enter");
  // 0 is how Go says automatic: the workshop refuses it first.
  await expect(d.getByRole("alert")).toContainText("above 0");
  await expect(full).toHaveAttribute("aria-invalid", "true");
  await full.fill("");
  await full.press("Enter");
  await expect(d.getByRole("alert")).toHaveCount(0);
  await prepare(d);
  expect((await requests(page)).at(-1).climb).toEqual({
    high: 9.2,
    turns: "magnitude",
  });

  // Changing the reading twice applies the last, and Cancel keeps it asked for.
  const before = (await requests(page)).length;
  await reading(d, "Signed").click();
  await reading(d, "Magnitude").click();
  await prepared(d);
  expect(
    (await requests(page)).slice(before).map((q) => q.climb.turns),
  ).toEqual(["signed", "magnitude"]);
  await expect(note(d)).toContainText(/It stands 10\.8 mm high\.$/);
  await reading(d, "Signed").click();
  await d.getByRole("button", { name: "Cancel" }).click();
  await expect(d.getByRole("status")).toContainText("Canceled");
  await expect(reading(d, "Signed")).toHaveAttribute("aria-pressed", "true");
  await expect(d.getByRole("button", { name: "Save 3MF ↓" })).toBeDisabled();
});

test("cusps are marked, and a straight curve has nothing to rise", async ({
  page,
}) => {
  test.setTimeout(90_000);
  let d = await open(
    page,
    bent({ high: 9.2, turns: "signed" }, {}, "Three-cusped curve"),
  );
  const report = await prepared(d);
  await expect(d.getByTestId("turn-places")).toHaveText(
    "3 cusps marked: curvature has no value there, unlike on a straight stretch, where it is 0. Each side keeps its own height.",
  );
  await expect(d.locator(".legend")).toContainText("No curvature");
  await expect(report).toContainText("Places without a curvature");
  // The three, and the place followed.
  await expect(d.locator(".relief-followed ellipse")).toHaveCount(4);

  d = await open(
    page,
    bent({ high: 9.2, turns: "signed" }, { x: "t", y: "2*t" }),
  );
  await expect(d.getByRole("alert")).toHaveText(
    "Nothing rises here: the curve is straight wherever its curvature is known. Choose another height.",
  );
  await expect(field(d, "Heights")).toHaveAttribute("aria-invalid", "true");
  await field(d, "Heights").selectOption("one");
  await expect(d.getByRole("alert")).toHaveCount(0);
});

test("signed landings color each way of turning, the frame with its layers", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await watchRequests(page);
  const d = await open(
    page,
    bent({ high: 9.2, turns: "signed", full: 4 }, {}, "Flower & its offset"),
  );
  await prepared(d);
  await field(d, "Climb").selectOption({ label: "Terraces" });
  // An odd count, whose middle landing is the neutral height.
  await expect(field(d, "Landings")).toHaveValue("5");
  await d.getByRole("checkbox", { name: "Assign filaments" }).check();
  await expect(field(d, "Frame")).toHaveCount(0);
  await prepare(d);
  expect((await requests(page)).at(-1).climb).toEqual({
    high: 9.2,
    turns: "signed",
    full: 4,
    levels: 5,
  });
  await expect(d.getByTestId("landing-note")).toHaveText(
    /^5 landings, from 2\.8 mm to 10\.8 mm high\./,
  );
  await expect(
    d.getByRole("slider", { name: "Smooth to terraced" }),
  ).toBeVisible();
  // The mark goes with the surface between the smooth climb and its landings.
  const mark = d.locator(".relief-followed path").first();
  const landed = await mark.getAttribute("d");
  await d.getByLabel("Follow the curve").fill("400");
  const on = await mark.getAttribute("d");
  expect(on).not.toBe(landed);
  await d.getByLabel("Smooth to terraced").fill("0");
  await expect(mark).not.toHaveAttribute("d", on!);
  // The frame stands up through the first three.
  const plan = d.getByRole("list", { name: "Each color change" });
  await expect(plan.getByRole("listitem").nth(1)).toContainText("the frame");
  await expect(plan.getByRole("listitem").last()).not.toContainText(
    "the frame",
  );
});

test("an engraving's curves share one full curvature, each named", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await watchRequests(page);
  const lace = titled("A lamp's lace");
  const study: PlanarStudy = {
    ...lace,
    config: {
      ...lace.config,
      curve: { ...lace.config.curve, x: "a*cos(t)", y: "a*sin(t)" },
    },
    family: {
      ...lace.family!,
      target: "a",
      count: 3,
      selected: 0,
      from: 1,
      to: 4,
    },
    physical: {
      ...rising({ high: 9.2, turns: "magnitude" }),
      open: true,
    },
  };
  const d = await open(page, study);
  await prepared(d);
  const sent = (await requests(page)).at(-1);
  expect(sent.source.studies).toHaveLength(3);
  expect(sent.source).not.toHaveProperty("values");
  await expect(note(d)).toContainText(
    /^At t = [\d.]+ on Shape parameter a = 1 the curve turns left with curvature 1, a radius of 1\. It stands 10\.8 mm high\.$/,
  );
  await d.getByLabel("Follow the curve").fill("1000");
  // A circle of radius 4 stands at a quarter of the rise.
  await expect(note(d)).toContainText(
    /on Shape parameter a = 4 the curve turns left with curvature 0\.25, a radius of 4\. It stands 4\.8 mm high\.$/,
  );
});

test("links carry the reading, and older ones ask for what they did", async () => {
  const study = bent({ high: 7, turns: "signed", full: 0.4 });
  const hash = await writeStudyLink("2d", study);
  const back = (await readStudyLink(hash)).study as PlanarStudy;
  expect(back.physical!.climb).toEqual({ high: 7, turns: "signed", full: 0.4 });

  // A link is untrusted: a reading or a full curvature it cannot mean is
  // refused by its path.
  for (const [climb, path] of [
    [{ high: 7, turns: "sideways" }, "physical.climb.turns"],
    [{ high: 7, turns: "signed", full: -1 }, "physical.climb.full"],
    [{ high: 7, turns: "signed", full: null }, "physical.climb.full"],
  ] as const)
    expect(() =>
      planarStudy({ ...study, physical: { ...study.physical, climb } }),
    ).toThrow(path);

  const source = studyRelief(study, "x")!;
  if (source.kind !== "curve") throw new Error(source.kind);
  const old = reliefRequest(source, rising({ high: 7 }));
  expect(old.climb).toEqual({ high: 7 });
  expect(old).not.toHaveProperty("roles");
  // Grooves keep the climb without asking for it; one they hide with a value
  // that cannot be linked settles without losing the reading.
  const grooves: ReliefPhysical = {
    ...rising({ high: 7, turns: "signed", full: -1 }),
    treatment: "recessed",
  };
  expect(reliefRequest(source, grooves)).not.toHaveProperty("climb");
  expect(settledClimb(source, grooves).climb).toEqual({
    high: 7,
    turns: "signed",
  });
});

test("the place followed skips gaps, however the curve is broken", () => {
  // Two pieces of two readings, a gap between them, the second straight, then
  // turning right.
  const gap = Array(7).fill(NaN);
  const r: TurnReport = {
    reading: "signed",
    full: 2,
    automatic: false,
    even: 1,
    left: 1,
    right: -4,
    neutral: 6,
    length: 14,
    cut: 0.1,
    straight: 0,
    count: 0,
    members: [{ index: 0, trace: [0, 5] }],
    trace: Float64Array.from([
      ...[0, 0, 8, 8, 1, 0, 8],
      ...[4, 0, 6, 9, 0, 1, 9],
      ...gap,
      ...[20, 0, 6, 6, 0, 2, 6],
      ...[30, 0, 2, 2, -4, 3, 2],
    ]),
  };
  const track = turnTrack(r);
  expect(track.length).toBe(14);
  const t = (share?: number) => turnPoint(r, track, share)!.t;
  expect([t(), t(0), t(0.28), t(0.3), t(0.9), t(1)]).toEqual([
    3, 0, 1, 2, 3, 3,
  ]);
  expect(turnText(r, turnPoint(r, track, 0.2)!)).toBe(
    "At t = 1 the curve runs straight, with no curvature, at the neutral height, 6 mm. A higher stretch stands over it here, at 9 mm.",
  );
  expect(turnText(r, turnPoint(r, track, 1)!)).toBe(
    "At t = 3 the curve turns right with curvature 4, a radius of 0.25. It stands 2 mm high, 4 mm below neutral. It is past full height, cut off level.",
  );
  // A step's own slope is no higher stretch (#948).
  expect(turnText(r, { ...turnPoint(r, track, 0)!, surface: 8.91 })).toBe(
    "At t = 0 the curve turns left with curvature 1, a radius of 1. It stands 8 mm high, 2 mm above neutral. A step's slope makes it 8.91 mm here.",
  );
  const { surface, own } = turnSection(
    r,
    track,
    (u) => 100 * u,
    (z) => 10 - z,
  );
  expect(own.match(/M/g)).toHaveLength(2);
  expect(surface.match(/Z/g)).toHaveLength(2);
});
