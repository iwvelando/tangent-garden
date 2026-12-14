import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { heldFeatures, type DetailRegion } from "../web/detail/model";
import type { KeyholeReport, Mount } from "../web/relief/keyhole";
import { seatFeatures, seatProposals } from "../web/relief/seat-sample";
import { record, unzip } from "./threemf";

// A seat's fit sample (#761; docs/usage.md, Print a detail): Print a
// detail in the relief and lace workshops proposes each seat's sample,
// marks it on the back and the top view, records the seat it holds in the
// file and says what the sample leaves out; an unedited seat proposal
// follows the seat when the hardware changes, an edited region is kept.
// The sample's region and the cut are physical/seatsample_test.go's.

const relief = (page: Page) =>
  page.getByRole("dialog", { name: "A printable relief" });
const panel = (d: Locator) => d.getByRole("region", { name: "Print a detail" });
const field = (w: Locator, label: string) =>
  w.getByLabel(label, { exact: true });
const proposals = (d: Locator) =>
  panel(d).getByRole("group", { name: "Start from" }).getByRole("button");
const fitNote = (d: Locator) => panel(d).getByTestId("detail-feature");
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
async function openRelief(page: Page) {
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
async function cut(d: Locator) {
  await expect(panel(d).getByRole("status")).toHaveText(
    /^Cut(, not validated| and validated)/,
    { timeout: 60_000 },
  );
}
async function saveDetail(page: Page, d: Locator) {
  const download = page.waitForEvent("download");
  await panel(d)
    .getByRole("button", { name: /^Save detail 3MF/ })
    .click();
  return readFile((await (await download).path())!);
}
// The model's vertices, all objects together.
function vertices(file: Buffer) {
  const xml = unzip(file).get("3D/3dmodel.model")!.toString("utf8");
  return [...xml.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g)].map(
    (v) => [Number(v[1]), Number(v[2]), Number(v[3])],
  );
}
const within = (r: DetailRegion, p: number[]) => {
  const t = ((r.turn ?? 0) * Math.PI) / 180;
  const x =
    (p[0] - r.center[0]) * Math.cos(t) + (p[1] - r.center[1]) * Math.sin(t);
  const y =
    -(p[0] - r.center[0]) * Math.sin(t) + (p[1] - r.center[1]) * Math.cos(t);
  return (
    Math.abs(x) <= r.size[0] / 2 + 1e-6 && Math.abs(y) <= r.size[1] / 2 + 1e-6
  );
};

// A seat upright at (0, 38), its chamber a 10 × 22 mm box about (0, 32),
// and a pair of them turned 30°.
const mount: Mount = {
  kind: "keyhole",
  travel: 12,
  entry: 9.6,
  throat: 4.6,
  chamber: 10,
  lip: 2,
  depth: 3,
  skin: 1.6,
  fastener: {
    name: "#6 pan-head screw",
    head: 6.6,
    headHeight: 2.4,
    shank: 3.5,
  },
};
const box = (cx: number, cy: number, w: number, h: number) => [
  cx - w / 2,
  cy - h / 2,
  cx + w / 2,
  cy - h / 2,
  cx + w / 2,
  cy + h / 2,
  cx - w / 2,
  cy + h / 2,
];
const seatOf = (
  side: "left" | "right" | undefined,
  x: number,
  sample: DetailRegion,
  grown = false,
) => ({
  ...(side && { side }),
  seat: [x, 38] as [number, number],
  entry: [x, 26] as [number, number],
  anchor: [x, 37.45] as [number, number],
  opening: box(x, 32, 9.6, 21.6),
  chamber: box(x, 32, 10, 22),
  rim: 10,
  skin: 1.6,
  share: 1,
  cutaway: [],
  sample,
  ...(grown && { grown }),
});
const report = (seats: ReturnType<typeof seatOf>[]) =>
  ({
    backing: { flat: 1.6, required: 6.6, total: 6.6, growth: 5, added: 1 },
    seats,
    up: [0, 1],
    bridge: { span: 10, length: 22, height: 5, layer: 25, z: 5, onLayer: true },
  }) as unknown as KeyholeReport;

test("each seat proposes its sample, and the region holds a seat only while it holds the whole chamber at full backing height", () => {
  const sample = {
    center: [0, 32.000000000000004],
    size: [30, 40],
    turn: 0,
  } as DetailRegion;
  const one = report([seatOf(undefined, 0, sample)]);
  const [p] = seatProposals(one);
  expect(p).toEqual({
    id: "seat",
    label: "The seat",
    region: { center: [0, 32], size: [30, 40] },
  });
  const [f] = seatFeatures(one, mount);
  expect(heldFeatures(p.region, [f])).toEqual([f]);
  expect(f.note).toBe(
    "A fit sample of the seat: try the #6 pan-head screw in its entry, slide and capture. It leaves out the rest of the piece, so it says nothing of balance, tilt or what the seat holds.",
  );
  expect(f.record).toMatchObject({
    kind: "keyhole seat",
    label: "The seat",
    seat: [0, 38],
    entry: [0, 26],
    fastener: mount.fastener,
    footprint: { travel: 12, entry: 9.6, throat: 4.6, chamber: 10 },
    backing: 6.6,
    bridge: { layer: 25, z: 5, span: 10 },
  });
  // Moved until the chamber's top edge, at y 43, lies outside: not held.
  const moved = (dy: number) => ({
    ...p.region,
    center: [0, 32 + dy] as [number, number],
  });
  expect(heldFeatures(moved(-8.9), [f])).toEqual([f]);
  expect(heldFeatures(moved(-9.1), [f])).toEqual([]);
  // Narrower than the chamber, or cut short of the backing's top or
  // above the bed: not a fit sample.
  expect(heldFeatures({ ...p.region, size: [9.9, 40] }, [f])).toEqual([]);
  expect(heldFeatures({ ...p.region, top: 6.5 }, [f])).toEqual([]);
  expect(heldFeatures({ ...p.region, top: 6.6 }, [f])).toEqual([f]);
  expect(heldFeatures({ ...p.region, bottom: 0.1 }, [f])).toEqual([]);
  expect(heldFeatures({ ...p.region, bottom: 0 }, [f])).toEqual([f]);
  // Turned a quarter, the 22 mm chamber no longer fits 30 across.
  expect(heldFeatures({ ...p.region, turn: 90, size: [21, 40] }, [f])).toEqual(
    [],
  );
  expect(heldFeatures({ ...p.region, turn: 90, size: [23, 40] }, [f])).toEqual([
    f,
  ]);

  // A pair: each seat its own proposal, named as seen from the front, a
  // grown sample said so.
  const pair = report([
    seatOf("left", -30, { center: [-30, 32], size: [30, 40] }),
    seatOf("right", 30, { center: [30, 32], size: [34.5, 40] }, true),
  ]);
  expect(seatProposals(pair).map((q) => [q.id, q.label])).toEqual([
    ["seat-left", "The left seat"],
    ["seat-right", "The right seat"],
  ]);
  const fs = seatFeatures(pair, mount);
  expect(fs[1].note).toContain("A fit sample of the right seat:");
  expect(fs[1].note).toContain(
    "It grows to 34.5 × 40 mm to hold the chamber and the wall around it.",
  );
  expect(fs[0].note).not.toContain("grows");
  expect(fs[1].record).toMatchObject({
    side: "right",
    label: "The right seat",
  });
  // A region over both holds both.
  expect(
    heldFeatures({ center: [0, 32], size: [100, 40] }, fs).map((x) => x.id),
  ).toEqual(["seat-left", "seat-right"]);
  // A fastener with no name is the reader's.
  const { name: _, ...unnamed } = mount.fastener;
  expect(seatFeatures(one, { ...mount, fastener: unnamed })[0].note).toContain(
    "try your fastener in its entry",
  );
});

test("a relief's seat prints as a fit sample: proposed first, marked on the back and the front, recorded in its file, and following the seat when the hardware changes", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const d = await openRelief(page);
  // A flat relief offers a detail too, without a seat.
  await d.getByRole("button", { name: "Print a detail…" }).click();
  await expect(proposals(d).first()).toHaveText("The rim");
  await expect(proposals(d).filter({ hasText: "seat" })).toHaveCount(0);
  await cut(d);
  await panel(d)
    .getByRole("button", { name: "Back to the whole piece" })
    .click();
  await expect(
    d.getByRole("button", { name: "Print a detail…" }),
  ).toBeFocused();

  await field(d, "Back").selectOption("keyhole");
  await field(d, "Thicken the back").check();
  await prepare(d);
  await prepared(d);
  let download = page.waitForEvent("download");
  await d.getByRole("button", { name: /^Save 3MF/ }).click();
  const whole = await readFile((await (await download).path())!);
  const backing = JSON.parse(record(whole, "settings")!);
  expect(backing.mount.fastener.name).toBe("#6 pan-head screw");

  await d.getByRole("button", { name: "Print a detail…" }).click();
  // The seat comes first; the region is its 30 × 40 mm sample, upright.
  await expect(proposals(d).first()).toHaveText("The seat");
  await expect(field(panel(d), "Width")).toHaveValue("30");
  await expect(field(panel(d), "Depth")).toHaveValue("40");
  await expect(field(panel(d), "Turn")).toHaveValue("0");
  await expect(field(panel(d), "Center x")).toHaveValue("0");
  await expect(fitNote(d)).toHaveText(
    "A fit sample of the seat: try the #6 pan-head screw in its entry, slide and capture. It leaves out the rest of the piece, so it says nothing of balance, tilt or what the seat holds.",
  );
  await cut(d);
  // The back stays to choose, and its whole back marks the region.
  const faces = d.getByRole("group", { name: "Face shown" });
  await expect(faces.getByRole("button", { name: "Back" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const marked = d
    .getByRole("img", { name: "The plaque's back, seen from behind" })
    .locator("[data-detail-region]");
  await expect(marked).toHaveCount(1);
  // The window is the rear view's close view: 30 across, 40 up the wall.
  const at = await marked.boundingBox();
  expect(at!.height / at!.width).toBeCloseTo(40 / 30, 1);
  await faces.getByRole("button", { name: "Front" }).click();
  await expect(d.locator(".detail-region-overlay polygon")).toHaveCount(1);

  let file = await saveDetail(page, d);
  expect(JSON.parse(record(file, "settings")!)).toEqual(backing);
  const rec = JSON.parse(record(file, "detail")!);
  expect(rec.features).toHaveLength(1);
  expect(rec.features[0]).toMatchObject({
    kind: "keyhole seat",
    label: "The seat",
    fastener: { name: "#6 pan-head screw" },
  });
  expect(rec.features[0].backing).toBeCloseTo(7.2, 12);
  // Its material: the region's, from the bed to the art above the back.
  const v = vertices(file);
  for (const p of v) expect(within(rec.region, p)).toBe(true);
  const z = v.map((p) => p[2]);
  expect(Math.min(...z)).toBe(0);
  expect(Math.max(...z)).toBeGreaterThan(7.2);
  // The chamber's roof, 5.6 mm up (lip 2, depth 3.6), is kept.
  expect(z.some((h) => Math.abs(h - 5.6) < 1e-9)).toBe(true);

  // Moved off the seat, the sample no longer holds it.
  const y = Number(await field(panel(d), "Center y").inputValue());
  await field(panel(d), "Center y").fill(String(y - 30));
  await expect(fitNote(d)).toHaveCount(0);
  await cut(d);
  file = await saveDetail(page, d);
  expect(JSON.parse(record(file, "detail")!).features).toBeUndefined();
  await proposals(d).first().click();
  await expect(fitNote(d)).toHaveCount(1);

  // New hardware and a longer travel: the unedited seat proposal follows
  // the seat.
  await panel(d)
    .getByRole("button", { name: "Back to the whole piece" })
    .click();
  await field(d, "Fastener").selectOption({ label: "6d common nail" });
  await field(d, "Slide (mm)").fill("24");
  await prepare(d);
  await prepared(d);
  await d.getByRole("button", { name: "Print a detail…" }).click();
  await expect(fitNote(d)).toContainText("try the 6d common nail");
  const y2 = Number(await field(panel(d), "Center y").inputValue());
  // The seat stays where it was suggested, or near; the middle of its
  // travel lies 7 mm further down.
  expect(Math.abs(y2 - (y - 7))).toBeLessThan(3);
  await cut(d);
  file = await saveDetail(page, d);
  expect(JSON.parse(record(file, "detail")!).features[0]).toMatchObject({
    fastener: { name: "6d common nail" },
    footprint: { travel: 24 },
  });
  // An edited region is the person's: kept through another preparation.
  await field(panel(d), "Width").fill("33");
  await panel(d)
    .getByRole("button", { name: "Back to the whole piece" })
    .click();
  await field(d, "Slide (mm)").fill("20");
  await prepare(d);
  await prepared(d);
  await d.getByRole("button", { name: "Print a detail…" }).click();
  await expect(field(panel(d), "Width")).toHaveValue("33");
  await expect(field(panel(d), "Center y")).toHaveValue(String(y2));
});

test("a pair turned on the wall proposes each seat squared to the wall, and the back shows the seat proposed", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const d = await openRelief(page);
  await field(d, "Diameter (mm)").fill("200");
  await field(d, "Back").selectOption("keyhole");
  await field(d, "Thicken the back").check();
  await field(d, "Seats").selectOption("2");
  await field(d, "Turn on the wall (°)").fill("30");
  await prepare(d);
  await prepared(d);
  await d.getByRole("button", { name: "Print a detail…" }).click();
  // The seats first, then the plaque's own.
  await expect(proposals(d)).toHaveText([
    "The left seat",
    "The right seat",
    "The rim",
    "A narrow gap",
    "The center",
  ]);
  await expect(field(panel(d), "Turn")).toHaveValue("-30");
  await expect(fitNote(d)).toContainText("A fit sample of the left seat:");
  const seats = d.getByRole("group", { name: "Seat shown" });
  await expect(seats.getByRole("button", { name: "Left" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await proposals(d).nth(1).click();
  await expect(fitNote(d)).toContainText("A fit sample of the right seat:");
  await expect(seats.getByRole("button", { name: "Right" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await cut(d);
  await expect(panel(d).getByRole("status")).toHaveText("Cut and validated.");
  const file = await saveDetail(page, d);
  const rec = JSON.parse(record(file, "detail")!);
  expect(rec.region.turn).toBe(-30);
  expect(rec.features.map((f: { side: string }) => f.side)).toEqual(["right"]);
});

test("a lace disk's seat is proposed first", async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  await gallery
    .locator(
      `[data-lace-example][data-example-title="Seven-pointed stars receding to the rim"]`,
    )
    .click();
  await gallery.waitFor({ state: "hidden" });
  const d = page.getByRole("dialog", { name: "Hyperbolic lace" });
  await expect(d.locator("#lace-artwork")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await d.getByRole("button", { name: "Make physical…" }).click();
  await field(d, "Lines").selectOption("motif");
  await field(d, "Rim").selectOption("rim");
  await field(d, "Back").selectOption("keyhole");
  await field(d, "Thicken the back").check();
  await prepare(d);
  await prepared(d);
  await d.getByRole("button", { name: "Print a detail…" }).click();
  await expect(proposals(d).first()).toHaveText("The seat");
  await expect(fitNote(d)).toContainText("A fit sample of the seat:");
  await expect(
    d.getByRole("group", { name: "Face shown" }).getByRole("button", {
      name: "Back",
    }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    d
      .getByRole("img", { name: "The plaque's back, seen from behind" })
      .locator("[data-detail-region]"),
  ).toHaveCount(1);
  await cut(d);
  await expect(panel(d).getByRole("status")).toHaveText("Cut and validated.");
});
