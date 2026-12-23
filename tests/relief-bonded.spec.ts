import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { defaultProfiles, profileValues } from "../web/print-settings";
import { presetStudy } from "../web/planar-link";
import { bondedMount, mountOf, mountProblem } from "../web/relief/keyhole";
import { mountLabels } from "../web/relief/KeyholeView";
import { writeStudyLink } from "../web/study-link";
import { wireStudy } from "./study-link-wire";
import { placementPdf } from "../web/placement-guide";
import type { KeyholeReport } from "../web/relief/keyhole";
import { readPdf, type Sheet } from "./pdf-read";
import { readItems, readModel, unzip } from "./threemf";

// A bonded hanger (#763; docs/usage.md, A bonded hanger): the plaque kept
// as the flat one, the hanger and spacers prepared through the worker,
// seen from the side and from behind, saved as their own package, and
// placed with a true-size template; refusals under their controls, a
// return to a flat back, and links. The parts' mathematics are
// physical/fitting_test.go's. Expected values come from the #758 seat's
// defaults: a #6 pan head, 0.5 mm of fit, a 2 mm lip, a 3.6 mm chamber
// and a 1.6 mm skin make a 7.2 mm hanger; the 1 mm standoff window
// holds it 0.5 mm off the wall, so matched spacers stand 7.7 mm.

const relief = (page: Page) =>
  page.getByRole("dialog", { name: "A printable relief" });
const field = (w: Locator, label: string) =>
  w.getByLabel(label, { exact: true });
async function prepared(d: Locator) {
  await expect(d.locator(".lace-workshop-view")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 120_000 },
  );
  await expect(d.getByRole("status")).toContainText("Prepared");
}
const prepare = (d: Locator) =>
  d.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
async function open(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const g = page.getByRole("dialog", { name: "Notebook examples" });
  await g
    .locator(`[data-example-title="Ellipse & its evolute"]`)
    .first()
    .click();
  await g.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Make physical…" }).click();
  const d = relief(page);
  await prepared(d);
  return d;
}
const errorOf = (d: Locator, label: string) =>
  d
    .locator(".field", { has: d.page().getByLabel(label, { exact: true }) })
    .getByRole("alert");
const faces = (d: Locator) => d.getByRole("group", { name: "Face shown" });
const shot = (page: Page, name: string) =>
  process.env.KEYHOLE_SHOTS
    ? page.screenshot({ path: `${process.env.KEYHOLE_SHOTS}/${name}.png` })
    : Promise.resolve();
async function saved(page: Page, button: Locator) {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    button.click(),
  ]);
  return {
    name: download.suggestedFilename(),
    file: await readFile((await download.path())!),
  };
}
// A path's points, from its data: M and L commands.
const points = (d: string) =>
  [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => [
    Number(m[1]),
    Number(m[2]),
  ]);
// A mark's middle, by the extremes of its points.
const centerOf = (pts: [number, number][]) => [
  (Math.min(...pts.map((p) => p[0])) + Math.max(...pts.map((p) => p[0]))) / 2,
  (Math.min(...pts.map((p) => p[1])) + Math.max(...pts.map((p) => p[1]))) / 2,
];

test("a bonded hanger keeps the plaque, stands it off the wall on a hanger and matched spacers, and saves the parts and their template", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const d = await open(page);
  await field(d, "Diameter (mm)").fill("200");
  await prepare(d);
  await prepared(d);
  const flat = await saved(page, d.getByRole("button", { name: /^Save 3MF/ }));
  await field(d, "Back").selectOption("bonded");
  // Nothing asks to thicken: the back stays as it is.
  await expect(field(d, "Thicken the back")).toHaveCount(0);
  await expect(field(d, "Seats")).toHaveCount(0);
  await expect(field(d, "Bond (mm)")).toHaveValue("0.2");
  await expect(field(d, "Spacer diameter (mm)")).toHaveValue("20");
  await expect(field(d, "Spacer height (mm)")).toHaveValue("");
  await prepare(d);
  await prepared(d);
  await expect(faces(d).getByRole("button", { name: "Side" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const report = d.getByRole("region", { name: "Bonded hanger" });
  await expect(d.getByTestId("keyhole-backing")).toContainText(
    "Back 1.6 mm as asked. The hanger is 30 × 40 mm and 7.2 mm thick; the spacers 7.7 mm tall, matched.",
  );
  await expect(d.getByTestId("keyhole-backing")).toContainText(
    "a hidden keyhole would grow the back 5.6 mm to 7.2 mm, adding",
  );
  await expect(d.getByTestId("bonded-spacers")).toContainText(
    "100 mm apart and",
  );
  await expect(d.getByTestId("bonded-spacers")).toContainText(
    "the left presses on the wall 50%, the right 50%",
  );
  await expect(d.getByTestId("bonded-spacers")).toContainText(
    "The back stands 7.9 mm off the wall,",
  );
  await expect(report.locator("li[data-ok=false]")).toHaveCount(0);
  await expect(d.locator(".lace-workshop-verdict")).not.toContainText("Not");
  await expect(d.locator(".keyhole-suggest .note").last()).toContainText(
    "below the fastener",
  );

  // From the side: the spacers stand on the wall, the hanger is held
  // 0.5 mm off it by the head, and the plaque's back lies 7.9 mm out.
  const near = d.getByRole("img", {
    name: "The spacers from the side, 40 mm of the wall",
  });
  const spacer = near.locator("[data-spacer]");
  expect(Number(await spacer.getAttribute("x"))).toBeCloseTo(0, 6);
  expect(Number(await spacer.getAttribute("width"))).toBeCloseTo(7.7, 6);
  const hanger = d
    .getByRole("img", { name: "The hanger from the side, 40 mm of the wall" })
    .locator("[data-hanger]");
  const hx = points((await hanger.getAttribute("d"))!).map((p) => p[0]);
  expect(Math.min(...hx)).toBeCloseTo(0.5, 3);
  expect(Math.max(...hx)).toBeCloseTo(7.7, 3);
  const plaque = near.locator("[data-plaque]");
  const px = points((await plaque.getAttribute("d"))!).map((p) => p[0]);
  expect(Math.min(...px)).toBeCloseTo(7.9, 3);
  expect(Math.max(...px)).toBeCloseTo(7.9 + 2.8, 3);
  // The hidden keyhole's back, dashed: 7.2 mm deep from the lip's face.
  const ghost = near.locator("[data-ghost]");
  expect(
    Math.max(...points((await ghost.getAttribute("d"))!).map((p) => p[0])),
  ).toBeGreaterThan(7.2);
  await expect(d.getByTestId("bonded-side-legend")).toContainText(
    "stands 7.9 mm off the wall",
  );
  await shot(page, "bonded-side");

  // From behind: the hanger's wall face up close, and on the whole back
  // the hanger and both spacers.
  await faces(d).getByRole("button", { name: "Back" }).click();
  await expect(
    d.getByRole("img", {
      name: "The seat seen from behind, 30 by 40 millimeters",
    }),
  ).toBeVisible();
  await expect(d.locator("[data-part]")).toHaveCount(3);
  await shot(page, "bonded-back");

  // The plaque's file is the flat one's, its settings recording the
  // hanger; the parts are their own package.
  const plate = await saved(page, d.getByRole("button", { name: /^Save 3MF/ }));
  const pm = readModel(plate.file),
    fm = readModel(flat.file);
  expect(pm.size).toEqual(fm.size);
  expect(
    unzip(plate.file)
      .get("3D/3dmodel.model")!
      .toString("utf8")
      .split("<mesh>")[1],
  ).toBe(
    unzip(flat.file)
      .get("3D/3dmodel.model")!
      .toString("utf8")
      .split("<mesh>")[1],
  );
  expect(pm.settings.mount).toMatchObject({
    kind: "bonded",
    bond: 0.2,
    pads: { size: 20 },
  });
  expect(pm.settings.design.floor).toBe(1.6);
  const kit = await saved(
    page,
    d.getByRole("button", { name: "Save hanger and spacers (3MF) ↓" }),
  );
  expect(kit.name).toMatch(/-hanger-and-spacers\.3mf$/);
  const items = readItems(kit.file);
  expect(items.items.map((i) => i.name)).toEqual([
    "Hanger",
    "Left spacer",
    "Right spacer",
  ]);
  expect(items.assembly.kind).toBe("bonded-hanger");
  expect(items.assembly.bond).toBe(0.2);
  const km = readModel(kit.file);
  expect(km.unit).toBe("millimeter");
  expect(km.bodies).toBe(3);
  // Each part stands on its wall face: its lowest point printed at z = 0.
  const xml = unzip(kit.file).get("3D/3dmodel.model")!.toString("utf8");
  const heights = xml
    .split("<mesh>")
    .slice(1)
    .map((m, k) => {
      const zs = [...m.matchAll(/ z="([^"]+)"/g)].map((v) => Number(v[1]));
      const lift = items.items[k].transform[11];
      return [Math.min(...zs) + lift, Math.max(...zs) - Math.min(...zs)];
    });
  for (const [low] of heights) expect(low).toBeCloseTo(0, 9);
  expect(heights.map((h) => h[1])).toEqual([
    expect.closeTo(7.2, 9),
    expect.closeTo(7.7, 9),
    expect.closeTo(7.7, 9),
  ]);

  // The placement template: the plaque's outline at true size, each
  // window about its part as seen from behind, and Up at the rim's top.
  await field(d, "Guide paper").selectOption("full");
  const tpl = await saved(
    page,
    d.getByRole("button", { name: "Save placement template (PDF) ↓" }),
  );
  expect(tpl.name).toMatch(/-placement-template-full\.pdf$/);
  const pdf = readPdf(tpl.file);
  expect(pdf.noScaling).toBe(true);
  const [sheet]: Sheet[] = pdf.sheets;
  const ring = sheet.marks.find((m) => m.tag === "Outline")!.points;
  const [ox, oy] = centerOf(ring);
  const r =
    (Math.max(...ring.map((p) => p[0])) - Math.min(...ring.map((p) => p[0]))) /
    2;
  expect(r).toBeCloseTo(100, 1);
  const windows = sheet.marks.filter((m) => m.tag === "Window");
  expect(windows).toHaveLength(3);
  // The hanger's window: 31 × 41 mm, on the centerline, above the middle.
  const hw = windows[0].points;
  const w = Math.max(...hw.map((p) => p[0])) - Math.min(...hw.map((p) => p[0]));
  const h = Math.max(...hw.map((p) => p[1])) - Math.min(...hw.map((p) => p[1]));
  expect(w).toBeCloseTo(31, 3);
  expect(h).toBeCloseTo(41, 3);
  const [hx0, hy0] = centerOf(hw);
  expect(hx0 - ox).toBeCloseTo(0, 1);
  expect(hy0).toBeGreaterThan(oy + 40);
  // The spacers' windows: 21 mm across, level, 100 mm apart, below.
  const sw = windows.slice(1).map((m) => centerOf(m.points));
  expect(Math.abs(sw[0][0] - sw[1][0])).toBeCloseTo(100, 2);
  expect(sw[0][1]).toBeCloseTo(sw[1][1], 3);
  expect(sw[0][1]).toBeLessThan(oy);
  const up = centerOf(sheet.marks.find((m) => m.tag === "Up")!.points);
  expect(up[0] - ox).toBeCloseTo(0, 3);
  expect(up[1] - oy).toBeGreaterThan(100);
  const words = sheet.texts.map((t) => t.text).join(" ");
  expect(words).toContain("Up: the tape on the edge");
  expect(words).toContain("Placement template");

  // A flat back prepares the plaque alone; the hanger returns as edited.
  await field(d, "Spacer diameter (mm)").fill("18");
  await expect(d.getByRole("status")).toContainText("Settings changed");
  await field(d, "Back").selectOption("flat");
  await prepare(d);
  await prepared(d);
  await expect(report).toHaveCount(0);
  await expect(faces(d)).toHaveCount(0);
  await field(d, "Back").selectOption("bonded");
  await expect(field(d, "Spacer diameter (mm)")).toHaveValue("18");
  // A hidden keyhole from the hanger keeps its fastener and footprint.
  await field(d, "Fastener").selectOption("nail");
  await field(d, "Back").selectOption("keyhole");
  await expect(field(d, "Fastener")).toHaveValue("nail");
  await expect(field(d, "Bond (mm)")).toHaveCount(0);
});

test("misplaced spacers fail the checks that name them, openwork is refused under Back, face down takes the hanger, and each refusal reaches its control", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const d = await open(page);
  await field(d, "Diameter (mm)").fill("200");
  await field(d, "Back").selectOption("bonded");
  // Both spacers to one side of the fastener: the plaque would turn.
  await d.getByText("Hanger and spacers' places and dimensions").click();
  await field(d, "Spacers x (mm)").fill("25");
  await field(d, "Spacers y (mm)").fill("-20");
  await field(d, "Spacer spread (mm)").fill("24");
  await prepare(d);
  await prepared(d);
  await expect(d.locator(".lace-workshop-verdict")).toContainText(
    "Not validated",
  );
  await expect(
    d.getByText("The spacers lie either side of the hanger"),
  ).toBeVisible();
  await d.getByRole("button", { name: "Use the suggested spacers" }).click();
  await field(d, "Spacer spread (mm)").fill("");
  await prepare(d);
  await prepared(d);
  await expect(d.locator(".lace-workshop-verdict")).not.toContainText("Not");
  // Spacers narrower apart than across are refused under the spread.
  await field(d, "Spacer spread (mm)").fill("15");
  await prepare(d);
  await expect(errorOf(d, "Spacer spread (mm)")).toContainText(
    "more than 20 mm, their size",
    { timeout: 60_000 },
  );
  await field(d, "Spacer spread (mm)").fill("");
  // Openwork has no floor under the hanger.
  await field(d, "Floor (mm)").fill("0");
  await prepare(d);
  await expect(errorOf(d, "Back")).toContainText(
    "A bonded hanger needs a floor under its whole face",
    { timeout: 60_000 },
  );
  await field(d, "Floor (mm)").fill("1.6");
  // Face down, the plaque prints art down; the hanger still goes on its
  // back.
  await field(d, "Treatment").selectOption("recessed");
  await field(d, "Face down").check();
  await prepare(d);
  await prepared(d);
  await expect(d.getByRole("region", { name: "Bonded hanger" })).toBeVisible();
  await expect(
    d.getByRole("button", { name: "Save hanger and spacers (3MF) ↓" }),
  ).toBeEnabled();
});

test("a link reopens the bonded hanger as saved, and a damaged spacer names its field", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          (window as any).copied = value;
        },
      },
    }),
  );
  const d = await open(page);
  await field(d, "Back").selectOption("bonded");
  await field(d, "Bond (mm)").fill("0.5");
  await field(d, "Spacer height (mm)").fill("9");
  await field(d, "Turn on the wall (°)").fill("30");
  const share = d.getByRole("button", { name: "Copy link", exact: true });
  await expect(share).toBeEnabled();
  await share.click();
  await expect
    .poll(() => page.evaluate(() => (window as any).copied))
    .toBeTruthy();
  const link = new URL(await page.evaluate(() => (window as any).copied));
  expect(wireStudy(link.hash.slice(3)).physical.mount).toEqual({
    ...bondedMount(),
    bond: 0.5,
    pads: { size: 20, height: 9 },
    turn: 30,
  });
  await page.goto(link.pathname + link.hash);
  const again = relief(page);
  await expect(field(again, "Back")).toHaveValue("bonded");
  await expect(field(again, "Spacer height (mm)")).toHaveValue("9");
  await prepared(again);
  await expect(
    faces(again).getByRole("button", { name: "Side" }),
  ).toHaveAttribute("aria-pressed", "true");
  // Taller than matched: the engine was sent the entered height.
  await expect(again.getByTestId("keyhole-backing")).toContainText(
    "the spacers 9 mm tall.",
  );
  const physical = {
    version: 1,
    open: true,
    treatment: "raised",
    diameter: 100,
    line: 2,
    floor: 1.6,
    relief: 1.2,
    rim: "frame",
    profile: profileValues(defaultProfiles[0]),
  };
  const study = presetStudy(0);
  await page.goto(
    `/#s=${await writeStudyLink("2d", { ...study, physical: { ...physical, mount: { ...bondedMount(), pads: { size: -1 } } } } as never)}`,
  );
  await expect(page.getByText(/physical\.mount\.pads\.size/)).toBeVisible();
  await expect(relief(page)).toHaveCount(0);
});

test("every bonded field the engine refuses has a label, and the request carries the hanger and leaves the seat's pair and consent out", () => {
  for (const f of [
    "mount.bond",
    "mount.seats",
    "mount.pads",
    "mount.pads.size",
    "mount.pads.spread",
    "mount.pads.height",
    "mount.pads.at",
    "mount.pads.at.0",
    "mount.pads.at.1",
  ])
    expect(mountLabels[f], f).toBeTruthy();
  const layers = { firstLayer: 0.2, layerHeight: 0.2 };
  const m = mountOf(
    { ...bondedMount(), seats: 2, spread: 80, thicken: true },
    layers,
  );
  expect(m).toMatchObject({
    kind: "bonded",
    bond: 0.2,
    pads: { size: 20 },
    lip: 2,
    depth: 3.6,
    skin: 1.6,
  });
  expect(m).not.toHaveProperty("seats");
  expect(m).not.toHaveProperty("thicken");
  expect(
    mountProblem({ ...bondedMount(), pads: { size: 20, at: [1, NaN] } })?.field,
  ).toBe("mount.pads.at.1");
  expect(mountProblem({ ...bondedMount(), bond: NaN })?.field).toBe(
    "mount.bond",
  );
});

test("the placement template shows the back from behind: a part right of the fastener's line on the wall lies left of it on the page, and up the wall is up the page", () => {
  // A plaque of radius 100 turned 90° clockwise on the wall: the wall's
  // up is the art's −x, and its right the art's +y. A hanger at art
  // (−60, 30) lies 60 mm up the wall and 30 mm to the wall's right as seen
  // from the front, so from behind 30 mm to the page's left. Spacers at
  // art (40, ±25) lie 40 mm down the wall, 25 mm either side.
  const square = (cx: number, cy: number, w: number, h: number) => [
    cx - w / 2,
    cy - h / 2,
    cx + w / 2,
    cy - h / 2,
    cx + w / 2,
    cy + h / 2,
    cx - w / 2,
    cy + h / 2,
  ];
  const circle = (cx: number, cy: number, r: number) =>
    Array.from({ length: 72 }, (_, i) => [
      cx + r * Math.cos((i * Math.PI) / 36),
      cy + r * Math.sin((i * Math.PI) / 36),
    ]).flat();
  const part = (
    name: string,
    c: [number, number],
    outline: number[],
    area: number,
  ) => ({
    name,
    center: c,
    wall: [0, 0],
    outline,
    height: 7,
    area,
    contact: area,
    rim: 10,
    volume: 1,
  });
  const report = {
    up: [-1, 0],
    seats: [
      {
        opening: [],
        chamber: [],
        entry: [-50, 30],
        sample: { size: [40, 30] },
      },
    ],
    bonded: {
      bond: 0.2,
      spread: 50,
      gap: 7.9,
      matched: 7.7,
      parts: [
        part("Hanger", [-60, 30], square(-60, 30, 40, 30), 1200),
        part("Left spacer", [40, 25], circle(40, 25, 10), 100 * Math.PI),
        part("Right spacer", [40, -25], circle(40, -25, 10), 100 * Math.PI),
      ],
    },
  } as unknown as KeyholeReport;
  const [sheet] = readPdf(
    placementPdf(
      {
        report,
        mount: { lip: 2, depth: 3.6, skin: 1.6 },
        radius: 100,
        title: "T",
      },
      "full",
    ).bytes,
  ).sheets;
  const [ox, oy] = centerOf(
    sheet.marks.find((m) => m.tag === "Outline")!.points,
  );
  const windows = sheet.marks
    .filter((m) => m.tag === "Window")
    .map((m) => centerOf(m.points));
  expect(windows[0][0] - ox).toBeCloseTo(-30, 6);
  expect(windows[0][1] - oy).toBeCloseTo(60, 6);
  // The spacers 40 mm down the wall, level, either side.
  expect(windows[1][1] - oy).toBeCloseTo(-40, 6);
  expect(windows[2][1] - oy).toBeCloseTo(-40, 6);
  expect(windows[1][0] - ox).toBeCloseTo(-25, 6);
  expect(windows[2][0] - ox).toBeCloseTo(25, 6);
});
