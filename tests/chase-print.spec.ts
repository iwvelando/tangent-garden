import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { choosePreset } from "./helpers";
import { wireStudy } from "./study-link-wire";
import { readModel, unzip } from "./threemf";
import {
  chaseMoment,
  chaseNote,
  chaseRun,
  defaultChasePhysical,
  endingText,
  momentText,
  openingChase,
  pursuerInk,
  type ChasePhysical,
} from "../web/paths/chase";
import { remedyText, withRemedy } from "../web/paths/flight";
import {
  pathSolidRequest,
  spatialPathSource,
  type ChaseReport,
} from "../web/paths/model";
import { hex, lineColor } from "../web/spatial/palette";
import { spatialPresets } from "../web/spatial/presets";
import { presetStudy, spatialStudy } from "../web/spatial/link";
import { checkSplitWorkspace } from "./workspace-checks";

// Make physical for a pursuit's paths (#795): the catalog's piece through the
// real worker, paths joined, kept apart and printed separately, following one
// back to its start, links and what an edited chase opens on. The mathematics are
// engine3/chase_test.go's and physical/chase_test.go's.

const whirlpool = "A whirlpool of eight pursuers";
const four = "Four pursuers on a tetrahedron";
const preset = (name: string) =>
  spatialPresets.findIndex((p) => p.name === name);
const config = (name: string) => presetStudy(preset(name)).config;
const print = () =>
  structuredClone(spatialPresets[preset(whirlpool)].physical) as ChasePhysical;
const captured = (time: number) => ({
  capture: { time, pursuer: 1, target: 2 },
  exhausted: false,
  end: time,
});

const workshop = (page: Page) =>
  page.getByRole("dialog", { name: "A printable chase" });
const field = (w: Locator, name: string) => w.getByLabel(name, { exact: true });
const make = (page: Page) =>
  page
    .locator(".app:visible")
    .getByRole("button", { name: "Make physical…" })
    .click();
async function enter(page: Page, name: string) {
  await page.goto("/?study=3d");
  await choosePreset(page, { label: name });
  await make(page);
  const w = workshop(page);
  await expect(w).toBeVisible();
  return w;
}
async function prepared(w: Locator, verdict = /^Validated/) {
  await expect(w.locator(".paths-view")).toHaveAttribute("aria-busy", "false", {
    timeout: 60_000,
  });
  await expect(w.locator(".paths-canvas")).not.toHaveAttribute("data-stale");
  await expect(w.locator(".paths-verdict")).toHaveText(verdict);
}
const prepare = (w: Locator) =>
  w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
async function saved(page: Page, w: Locator) {
  const download = page.waitForEvent("download");
  await w.getByRole("button", { name: /^Save (3MF|all pieces)/ }).click();
  return readFile((await (await download).path())!);
}
const partNames = (file: Buffer) =>
  [
    ...unzip(file)
      .get("3D/3dmodel.model")!
      .toString("utf8")
      .matchAll(/<object [^>]*name="([^"]*)"/g),
  ].map((m) => m[1]);

test("a chase is asked for by its pursuit and interval, and only a chase says how paths meet", () => {
  const p = print();
  const c = config(whirlpool);
  const q = pathSolidRequest(spatialPathSource(c)!, {
    ...p,
    omit: ["chase/2"],
    posts: [{ member: "chase/1", t: 1, diameter: 5 }],
  });
  expect(q.sources).toEqual([
    {
      kind: "chase",
      chase: {
        pursuit: c.pursuit,
        start: 0,
        end: 3.216455,
        tilt: [0, 0],
        meet: "join",
      },
      omit: ["chase/2"],
    },
  ]);
  expect(q.posts).toHaveLength(1);
  // Sampling, constructions, layers and the view never reach it.
  const other = { ...c, samples: 300, lines: 2, allPaths: false };
  expect(pathSolidRequest(spatialPathSource(other)!, p)).toEqual(
    pathSolidRequest(spatialPathSource(c)!, p),
  );
  // Printed separately, each path stands on a foot of its own, not on posts.
  const apart = pathSolidRequest(spatialPathSource(c)!, {
    ...p,
    separate: { fit: 0.15, end: 0.2 },
    posts: [{ member: "chase/1", t: 1, diameter: 5 }],
  });
  expect(apart.separate).toEqual({ fit: 0.15, end: 0.2 });
  expect(apart).not.toHaveProperty("posts");
  // A field or a knot that kept these settings reads none of them.
  const flight = pathSolidRequest(
    spatialPathSource(config("Two Wings of Chaos"))!,
    { ...p, separate: { fit: 0.15, end: 0.2 } },
  );
  expect(flight.sources[0]).toMatchObject({ kind: "flight" });
  expect(JSON.stringify(flight)).not.toContain("meet");
  expect(flight).not.toHaveProperty("separate");
});

test("a chase opens on its own end, and an edited one is cut to where it now ends", () => {
  const c = structuredClone(config(whirlpool).pursuit);
  c.pursuers[2].speed = 0;
  const run = chaseRun(c, captured(2.123456789012));
  const own = defaultChasePhysical(run);
  expect(own.omit).toEqual(["chase/3"]);
  expect(own.flight.meet).toBe("join");
  // Short of the capture by less than a millionth of the chase, in few digits.
  expect(own.flight.end).toBeLessThanOrEqual(2.123456789012);
  expect(2.123456789012 - own.flight.end).toBeLessThan(3e-6);
  expect(String(own.flight.end).length).toBeLessThan(10);
  // Kept settings stay while the chase holds them.
  const kept: ChasePhysical = { ...own, size: 77 };
  expect(openingChase(kept, run)).toBe(kept);
  const sooner = chaseRun(c, captured(1.5));
  expect(openingChase(kept, sooner)).toMatchObject({
    size: 77,
    flight: { start: 0, end: 1.5, meet: "join" },
  });
  // A flight's settings, or an interval it has lost, are not a chase's.
  const { meet: _, ...flown } = own.flight;
  expect(openingChase({ ...kept, flight: flown }, run).size).toBe(150);
  expect(
    openingChase({ ...kept, flight: { ...own.flight, start: 1.6 } }, sooner)
      .size,
  ).toBe(150);
  // Every pursuer it kept is gone: those left are printed.
  const two = chaseRun({ ...c, pursuers: c.pursuers.slice(0, 2) });
  expect(
    openingChase({ ...kept, omit: ["chase/1", "chase/2"] }, two),
  ).not.toHaveProperty("omit");
  // A paused reveal offers its moment, never one past the chase's end.
  expect(chaseRun(c, captured(1.5), 2).drawnTo).toBe(1.5);
});

test("each way a chase and its paths can end is said apart from the others", () => {
  const c = config(whirlpool).pursuit;
  expect(chaseNote(chaseRun(c, captured(2)))).toBe(
    "The chase runs from t = 0 to t = 2, when pursuer 2 came within the capture distance of pursuer 3.",
  );
  expect(
    chaseNote(chaseRun(c, { capture: null, exhausted: false, end: 3.3 })),
  ).toBe("The chase runs from t = 0 to t = 3.3, where its interval ends.");
  expect(
    chaseNote(chaseRun(c, { capture: null, exhausted: true, end: 1 })),
  ).toContain("where its steps run out");
  // A link's drawing has not run: its solid says how the chase ended.
  expect(chaseNote(chaseRun(c))).toBe("The chase starts at t = 0.");
  const ends = {
    reason: "capture",
    time: 2,
    capture: { time: 2, pursuer: 1, target: 2 },
    final: true,
    within: 0.3,
    nearest: 9,
    reach: 12,
    met: [["chase/2", "chase/3"]],
  };
  const text = (ending: ChaseReport["ending"]) =>
    endingText({ ...ends, ending } as ChaseReport, 4);
  expect(text("point")).toBe("the paths share one endpoint exactly");
  expect(text("close")).toBe(
    "the paths converge but never reach one point: their ends lie within 12 mm of one another, and the chase stopped at a capture distance of 0.3 mm",
  );
  expect(text("some")).toBe(
    "pursuers 2 and 3 end together, and the rest stop short, up to 12 mm apart",
  );
  // Tube to tube.
  expect(text("apart")).toBe(
    "the paths stop short of one another, the nearest two ends 5 mm apart",
  );
});

test("the moment followed puts everyone between their places at two times", () => {
  const c = {
    times: [0, 1, 2],
    places: [
      [
        [0, 0, 0],
        [10, 0, 0],
        [20, 0, 0],
      ],
      [
        [0, 30, 0],
        [10, 20, 0],
        [20, 4, 0],
      ],
    ],
  } as unknown as ChaseReport;
  const at = chaseMoment(c, 0.25, 4);
  expect(at.time).toBe(0.5);
  expect(at.places).toEqual([
    [5, 0, 0],
    [5, 25, 0],
  ]);
  expect(momentText(at)).toBe("t = 0.5 · nearest two 21 mm apart");
  expect(momentText(chaseMoment(c, 1, 4))).toBe("t = 2 · nearest two touching");
  expect(chaseMoment(c, 1, 4).places[1]).toEqual([20, 4, 0]);
});

test("a pursuer keeps the notebook's ink under every scheme, whoever is left out", () => {
  for (const scheme of ["default", "cobalt"] as const)
    for (const dark of [false, true]) {
      const inks = Array.from({ length: 8 }, (_, i) =>
        pursuerInk(i, 8, dark, scheme),
      );
      expect(inks[0]).toBe(hex(lineColor(2, 0, dark, scheme)));
      expect(inks[7]).toBe(hex(lineColor(3, 1, dark, scheme)));
      expect(new Set(inks).size).toBe(8);
    }
});

test("a link carries a chase, and one made before chases printed opens without", () => {
  const study = presetStudy(preset(whirlpool));
  const apart = {
    ...print(),
    flight: { ...print().flight, meet: "apart" },
    separate: { fit: 0.15, end: 0.2, together: ["chase/2", "chase/4"] },
  };
  for (const physical of [print(), apart])
    expect(
      spatialStudy(JSON.parse(JSON.stringify({ ...study, physical }))).physical,
    ).toEqual(physical);
  const { physical: _, ...older } = study;
  expect(spatialStudy(older)).not.toHaveProperty("physical");
  for (const [change, says] of [
    [{ flight: { ...print().flight, meet: "touch" } }, "flight.meet"],
    [{ separate: { fit: 2, end: 0.2 } }, "separate.fit"],
    [
      { separate: { fit: 0.1, end: 0.2, together: ["x".repeat(65)] } },
      "separate.together[0]",
    ],
  ] as const)
    expect(() =>
      spatialStudy({ ...study, physical: { ...print(), ...change } }),
    ).toThrow(says);
});

test("joining the paths takes printing separately with it", () => {
  const p: ChasePhysical = {
    ...print(),
    flight: { ...print().flight, end: 3, meet: "apart" },
    separate: { fit: 0.15, end: 0.2 },
  };
  const m = {
    kind: "join" as const,
    start: 0,
    end: 3.2,
    size: 180,
    diameter: 5,
    omit: null,
    meet: "join" as const,
  };
  expect(remedyText(m, p)).toBe("Join the paths where they end, at t = 3.2");
  const joined = withRemedy(p, m);
  expect(joined.flight).toMatchObject({ end: 3.2, meet: "join" });
  expect(joined).not.toHaveProperty("separate");
  const thin = { ...m, kind: "diameter" as const, meet: "apart" as const };
  expect(withRemedy(p, thin).separate).toEqual(p.separate);
});

test("the whirlpool opens on its recipe, and its file names every pursuer's own part in order", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const w = await enter(page, whirlpool);
  await prepared(w);
  await expect(field(w, "End (time)")).toHaveValue("3.216455");
  await expect(field(w, "Where paths end together")).toHaveValue("join");
  const report = w.getByRole("list", { name: "From the chase to the solid" });
  await expect(report).toContainText("8 paths of the whole chase");
  await expect(report).toContainText("converge but never reach one point");
  await expect(
    w.getByRole("list", { name: "Gaps between paths" }).getByRole("button"),
  ).toHaveCount(8);
  const file = await saved(page, w);
  expect(partNames(file).slice(0, 10)).toEqual([
    ...Array.from({ length: 8 }, (_, i) => `Pursuer ${i + 1}`),
    "Joint",
    "Base",
  ]);
  const model = readModel(file);
  // Each path closed on its own, though they overlap where they are joined.
  expect(model.parts).toBe(10);
  expect(model.bodies).toBe(10);
  // The size, and the millimeter of disk below the lowest tube.
  expect(Math.max(...model.size)).toBeCloseTo(181, 0);
  // What the page draws them in stays on the page.
  const xml = unzip(file).get("3D/3dmodel.model")!.toString("utf8");
  expect(xml).not.toMatch(/color|basematerials|pid=/i);

  // Following one pursuer pales the rest and keeps its ink; the moment runs back
  // to everyone's start.
  const ink = await w.evaluate(
    (d) =>
      getComputedStyle(
        [...d.querySelectorAll(".paths-legend li")]
          .find((li) => li.textContent === "Pursuer 3")!
          .querySelector(".paths-swatch")!,
      ).backgroundColor,
  );
  await w.getByLabel("Follow").selectOption({ label: "Pursuer 3" });
  const legend = w.getByRole("list", { name: "Pieces" });
  await expect(legend.getByRole("listitem").first()).toHaveText("Pursuer 3");
  await expect(legend.locator(".paths-swatch").first()).toHaveCSS(
    "background-color",
    ink,
  );
  await expect(w.locator(".paths-mark.now")).toHaveCount(0);
  await field(w, "Moment").fill("0");
  await expect(w.locator(".paths-mark.now")).toHaveCount(1);
  await expect(w.getByTestId("chase-moment")).toHaveText(
    /^t = 0 · nearest two \d+(\.\d+)? mm apart$/,
  );
  await w.getByLabel("Follow").selectOption({ label: "Every pursuer" });
  await expect(w.locator(".paths-mark.now")).toHaveCount(8);
  // Looking between two neighbors follows both.
  await w.getByRole("button", { name: /^Pursuers 8 and 1/ }).click();
  await expect(legend).toContainText("Pursuer 8");
  await expect(legend).toContainText("Pursuer 1");
  await expect(legend).not.toContainText("Pursuer 2");
});

test("paths kept apart fail where they meet, are offered what settles it, and keep their settings", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (v: string) => void ((window as any).copied = v),
      },
    }),
  );
  const w = await enter(page, four);
  await prepared(w);
  // No example printed it: to the capture, every path joined.
  await expect(field(w, "End (time)")).toHaveValue(/^1\.618\d*$/);
  await field(w, "Where paths end together").selectOption("apart");
  await prepare(w);
  await prepared(w, /^Not validated: clearance between curves/);
  const ways = w.getByRole("list", { name: "Ways to keep it apart" });
  await ways.getByRole("button", { name: /^End at t = / }).click();
  await prepared(w);
  await expect(
    w.getByRole("list", { name: "From the chase to the solid" }),
  ).toContainText("the paths stop short of one another");
  await expect(w.locator(".flight-advice")).toContainText(
    "about as far as they can run and stay apart",
  );
  const end = await field(w, "End (time)").inputValue();
  await w.getByRole("button", { name: "Copy link" }).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).copied))
    .toBeTruthy();
  const link = await page.evaluate(() => (window as any).copied as string);
  expect(
    (wireStudy(link.split("#s=")[1]) as any).physical.flight,
  ).toMatchObject({
    meet: "apart",
    end: Number(end),
  });

  // Returned and entered again, the settings are as they were.
  await w.getByRole("button", { name: "Return to study" }).click();
  await make(page);
  await expect(field(w, "End (time)")).toHaveValue(end);
  await expect(field(w, "Where paths end together")).toHaveValue("apart");

  // A link opens the workshop on them, in a page that never drew the chase.
  const other = await page.context().newPage();
  await other.goto(link);
  await prepared(workshop(other));
  await expect(field(workshop(other), "End (time)")).toHaveValue(end);
  await expect(workshop(other)).toContainText(
    /when pursuer \d came within the capture distance of pursuer \d/,
  );
});

test("paths that reach the disk print separately, and one that never does is named", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const w = await enter(page, four);
  await prepared(w);
  const separately = w.getByLabel("Print paths separately");
  // Joined paths are one piece: there is nothing to print separately.
  await expect(separately).toHaveCount(0);
  await field(w, "Where paths end together").selectOption("apart");
  await field(w, "End (time)").fill("1.4");
  await field(w, "Pursuer 1").uncheck();
  await separately.check();
  await expect(w.getByRole("button", { name: "Add a post" })).toHaveCount(0);
  await prepare(w);
  await expect(w.locator(".check-setting + .field-error")).toContainText(
    "Pursuer 3 never reaches the disk",
  );
  await field(w, "Pursuer 3").uncheck();
  await field(w, "Base thickness (mm)").fill("4");
  await field(w, "Sink (mm)").fill("1");
  await prepare(w);
  await prepared(w);
  await expect(
    w.getByRole("list", { name: "Assembly steps" }).getByRole("listitem"),
  ).toHaveCount(2);
  await expect(
    w.getByRole("group", { name: "Save one piece" }).getByRole("button"),
  ).toHaveText(["Pursuer 2 ↓", "Pursuer 4 ↓", "Disk ↓"]);
  expect(partNames(await saved(page, w)).join()).toContain("Pursuer 2");
  // Joining them again is one piece once more.
  await field(w, "Where paths end together").selectOption("join");
  await expect(separately).toHaveCount(0);
});

test("on a turned phone the chase and its moment stand beside its settings", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 844, height: 390 });
  const w = await enter(page, four);
  await prepared(w);
  await checkSplitWorkspace(page, w, {
    back: w.getByRole("button", { name: "Return to study", exact: true }),
    drawings: w.locator(".paths-canvas"),
    aspect: 4 / 3,
    least: 130,
    inView: [],
    first: w.locator(".workspace-panel :is(input, select)").first(),
  });
  // Upright, nothing is wider than the phone, and a moment's words never move
  // the slider above them.
  await page.setViewportSize({ width: 390, height: 844 });
  const slider = field(w, "Moment");
  await slider.scrollIntoViewIfNeeded();
  const at = await slider.boundingBox();
  await slider.fill("0.4");
  expect(await slider.boundingBox()).toEqual(at);
  expect(await w.evaluate((d) => d.scrollWidth - d.clientWidth)).toBe(0);
});
