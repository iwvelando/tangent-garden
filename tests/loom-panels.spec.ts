import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { defaultLoom, loomRelief, type LoomStudy } from "../web/loom/model";
import { planarStudy, presetStudy } from "../web/planar-link";
import {
  loomPlace,
  loomRow,
  openingDiptych,
  settledDiptych,
  type LoomReport,
} from "../web/relief/diptych";
import {
  defaultRelief,
  openingLoom,
  reliefProblem,
  reliefRequest,
} from "../web/relief/model";
import { writeStudyLink } from "../web/study-link";
import { choosePreset } from "./helpers";
import { wireStudy } from "./study-link-wire";
import { readModel, unzip } from "./threemf";

// A complex loom's two planes as a pair of panels (#784): the way in from the loom and
// back, both panels asked for alike, one line and place followed on both, the files, and
// what a link carries. The panels themselves are physical/diptych_test.go's.

const base = presetStudy(0);
const framing = { cx: 0, cy: 0, scale: 100 };
const loomOf = (change: Partial<LoomStudy> = {}): LoomStudy => ({
  ...defaultLoom(base.config),
  framing: { source: framing, image: { ...framing, scale: 50 } },
  ...change,
});
const relief = (page: Page) =>
  page.getByRole("dialog", { name: "A printable relief" });
const field = (d: Locator, label: string) =>
  d.getByLabel(label, { exact: true });
const errorOf = (page: Page, d: Locator, label: string) =>
  d
    .locator(".field", { has: page.getByLabel(label, { exact: true }) })
    .locator(".field-error");
const followed = (d: Locator) => d.getByTestId("followed-loom");
const report = (d: Locator, pane: "Source" | "Image") =>
  d.getByRole("region", { name: `${pane} plane, solid report` });
const status = (d: Locator) =>
  d.locator(".lace-workshop-controls").getByRole("status");
async function prepared(d: Locator) {
  await expect(d.locator(".lace-workshop-view")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 90_000 },
  );
  await expect(status(d)).toContainText("Prepared");
}
const prepare = async (d: Locator) => {
  await d.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await prepared(d);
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
const save = async (page: Page, d: Locator, name: string) => {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    d.getByRole("button", { name, exact: true }).click(),
  ]);
  return {
    file: download.suggestedFilename(),
    bytes: readFileSync(await download.path()),
  };
};
const link = async (page: Page, loom: LoomStudy) =>
  page.goto(
    `/?study=2d#s=${await writeStudyLink("2d", { ...base, loom } as never)}`,
  );
const enter = async (page: Page) => {
  const loom = page.getByRole("dialog", { name: "The complex loom" });
  const b = loom.getByRole("button", { name: "Make physical…" });
  await expect(b).toBeEnabled();
  await b.click();
  return relief(page);
};
const spots = (d: Locator, pane: "source" | "image") =>
  d
    .locator(`.relief-panel[data-pane=${pane}] .relief-followed ellipse`)
    .count();

test("a loom hangs as two panels asked for alike, followed together, and returns as it was", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await watch(page);
  // Five circles about zero under z²: Circle 3's radius is 1.2.
  const loom = loomOf({ selected: 2, parameter: Math.PI / 3 });
  loom.source = { ...loom.source, kind: "concentric", count: 5, radius: 2 };
  await link(page, loom);
  const d = await enter(page);
  await prepared(d);
  await expect(status(d)).toContainText(
    "every required check passes on both panels",
  );
  await expect(d).toContainText("Make physical · Complex loom, w = z²");
  const [source, image] = await requests(page);
  expect(source.panel).toEqual({
    pane: "source",
    first: "source",
    reading: "line",
    order: "up",
    scale: "own",
  });
  expect({ ...image, panel: { ...image.panel, pane: "source" } }).toEqual(
    source,
  );
  expect(source.source.loom).toMatchObject({
    map: "square",
    selected: 2,
    parameter: Math.PI / 3,
  });
  expect(source.climb).toEqual({ high: 13.2, levels: 5 });
  for (const label of ["Treatment", "Lines", "Face down", "Heights", "Climb"])
    await expect(field(d, label)).toHaveCount(0);

  // The loom's own line and place, and their image: 1.2² = 1.44 at twice the angle.
  await expect(followed(d)).toHaveText(
    /^Circle 3 of 5 at t = 1\.04\d* stands 8\.8 mm high on both panels: source \(0\.6\d*, 1\.0\d*\); image \(−0\.7\d*, 1\.2\d*\)\.$/,
  );
  expect(await spots(d, "source")).toBe(1);
  expect(await spots(d, "image")).toBe(1);
  // One unbroken stroke on each, under higher lines too.
  for (const pane of ["source", "image"]) {
    const drawn = d.locator(
      `.relief-panel[data-pane=${pane}] .relief-followed path`,
    );
    await expect(drawn).toHaveCount(1);
    expect((await drawn.getAttribute("d"))!.match(/M/g)).toHaveLength(1);
    expect(await drawn.getAttribute("stroke-dasharray")).toBeNull();
  }
  await field(d, "Follow a line").fill("5");
  await field(d, "Source parameter").fill("0");
  await expect(followed(d)).toHaveText(
    "Circle 5 of 5 at t = 0 stands 14.8 mm high on both panels: source (2, 0); image (4, 0).",
  );
  for (const pane of ["Source", "Image"] as const) {
    await expect(report(d, pane)).toContainText(
      "Each of 5 lines stands at a height of its own, 2.8 mm to 14.8 mm, the same on both panels.",
    );
    await report(d, pane).getByText("Each line", { exact: true }).click();
  }
  await expect(
    report(d, "Source").getByRole("list", { name: "Each line" }),
  ).toContainText("Circle 1: 2.8 mm high; all of it shows.");
  await expect(
    report(d, "Image").getByRole("list", { name: "Each line" }),
  ).toContainText("Circle 1: 2.8 mm high; runs 2 times over the same path");

  // One panel alone, from above, and both again; no solid is asked for.
  const panels = d.getByRole("group", { name: "Panels" });
  await panels.getByRole("button", { name: "Image plane" }).click();
  await expect(d.locator(".relief-panel")).toHaveCount(0);
  await expect(followed(d)).toHaveText(
    "Circle 5 of 5 at t = 0 stands 14.8 mm high: image (4, 0).",
  );
  await panels.getByRole("button", { name: "Both" }).click();
  await d.getByRole("button", { name: "From above" }).click();
  await expect(d.locator(".relief-panel canvas")).toHaveCount(2);
  expect(await requests(page)).toHaveLength(2);

  // Turned around, on both.
  await d.getByRole("button", { name: "Reverse the climb" }).click();
  await prepared(d);
  await expect(d.getByTestId("climb-ends")).toHaveText(
    "Circle 1 stands high and Circle 5 low.",
  );
  await expect(followed(d)).toContainText("stands 2.8 mm high on both panels");
  const again = (await requests(page)).slice(-2);
  expect(again.map((q) => [q.panel.pane, q.panel.order])).toEqual([
    ["source", "down"],
    ["image", "down"],
  ]);

  // Back to the loom, which nothing here changed, and in again as it was left.
  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(d).toBeHidden();
  const under = page.getByRole("dialog", { name: "The complex loom" });
  await expect(
    under.getByRole("button", { name: "Make physical…" }),
  ).toBeFocused();
  await expect(under).toContainText("t = 1.04");
  await enter(page);
  await prepared(d);
  expect((await requests(page)).slice(-2)).toEqual(again);
});

test("a pair climbs along one line, takes frames of its own, and refuses under each field", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await watch(page);
  // z + 1/z over a grid with a line through the pole.
  const loom = loomOf({
    map: "joukowski",
    mapParameter: 1,
    exclusionRadius: 0.3,
    selected: 1,
    parameter: -2,
  });
  loom.source = { ...loom.source, kind: "grid", xCount: 3, yCount: 3 };
  await link(page, loom);
  const d = await enter(page);
  await prepared(d);
  await expect(report(d, "Image")).toContainText(
    "2 lines cross the disk excluded about the pole; both panels are left open there",
  );
  // The middle vertical line, in its gap.
  await field(d, "Source parameter").fill("120");
  await expect(followed(d)).toHaveText(
    "Vertical 2 of 6 at t = 0 has no image: it lies in the disk excluded about the pole. Both panels are open there.",
  );
  expect((await spots(d, "source")) + (await spots(d, "image"))).toBe(0);

  await field(d, "Heights tell").selectOption("parameter");
  await field(d, "Climb").selectOption("terraces");
  await field(d, "Landings").fill("4");
  await d.getByText("Part of each plane").click();
  await d.getByRole("button", { name: "As the loom shows" }).click();
  await expect(field(d, "Source radius")).toHaveValue("3.8");
  await expect(field(d, "Image radius")).toHaveValue("7.6");
  await field(d, "Image radius").fill("2*pi");
  await field(d, "Image radius").blur();
  await field(d, "Hangs first").selectOption("image");
  await field(d, "Scale").selectOption("shared");
  await prepare(d);
  const [first, second] = (await requests(page)).slice(-2);
  expect(first.panel).toEqual({
    pane: "image",
    first: "image",
    reading: "parameter",
    order: "up",
    scale: "shared",
    source: { x: 0, y: 0, radius: 3.8 },
    image: { x: 0, y: 0, radius: 2 * Math.PI },
  });
  expect(second.panel.pane).toBe("source");
  expect(first.climb).toEqual({ high: 13.2, levels: 4 });
  await expect(d.locator(".relief-panel").first()).toHaveAttribute(
    "data-pane",
    "image",
  );
  await expect(field(d, "Follow a line")).toHaveCount(0);
  await expect(report(d, "Image")).toContainText(
    "Vertical 2 climbs with its own parameter from 2.8 mm to 14.8 mm, alike on both panels, in 4 landings.",
  );
  await expect(report(d, "Image")).toContainText("as on the other panel");

  // Each value is refused under its own field, here or by Go.
  await field(d, "Image radius").fill("");
  await field(d, "Image radius").blur();
  await expect(errorOf(page, d, "Image radius")).toHaveText(
    "Enter a number in this plane's units, or clear all three fields for the whole drawing.",
  );
  await d.getByRole("button", { name: "All the lines" }).click();
  await expect(field(d, "Source radius")).toHaveValue("");
  await field(d, "Heights tell").selectOption("line");
  await field(d, "High rise (mm)").fill("1.5");
  await field(d, "High rise (mm)").blur();
  await d.getByRole("button", { name: /^Prepare/ }).click();
  await expect(errorOf(page, d, "High rise (mm)")).toContainText(
    "6 lines need a layer each between the low and high rises.",
  );

  // Canceled between or during its panels, it can be asked for anew.
  await field(d, "High rise (mm)").fill("10");
  await field(d, "Grid step (mm)").fill("0.05");
  await field(d, "Grid step (mm)").blur();
  await d.getByRole("button", { name: /^Prepare/ }).click();
  await d.getByRole("button", { name: "Cancel" }).click();
  await expect(status(d)).toContainText("Canceled");
  await field(d, "Grid step (mm)").fill("");
  await prepare(d);
  await expect(status(d)).toContainText("on both panels");
});

test("a pole narrower than a line opens on the source panel, and leaves the image its size", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await choosePreset(page, { label: "A grid turned about two fixed points" });
  const d = await enter(page);
  await prepared(d);
  await expect(report(d, "Source")).toContainText(
    "both panels are left open there, and 2 breaks are widened on this one, which the line's width would close",
  );
  await expect(report(d, "Image")).not.toContainText("widened");
  // y = 0 runs through the pole at −1, step 60 of its 240. A step before it, the line
  // is drawn in the loom and open in the solid.
  await field(d, "Follow a line").fill("26");
  await field(d, "Source parameter").fill("60");
  await expect(followed(d)).toContainText(
    "it lies in the disk excluded about the pole",
  );
  await field(d, "Source parameter").fill("57");
  await expect(followed(d)).toContainText(
    "source (−1.05, 0), in the opening beside it; image (41, 0), outside the frame",
  );
  // Parted by the pole alone.
  expect(
    (await d
      .locator(".relief-panel[data-pane=source] .relief-followed path")
      .getAttribute("d"))!.match(/M/g),
  ).toHaveLength(2);
});

test("the example saves its two panels as files of their own", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await choosePreset(page, { label: "Thirteen Circles and Their Squares" });
  const d = relief(page);
  await prepared(d);
  await expect(followed(d)).toContainText("Circle 4 of 13 at t = 1.57");
  await d
    .getByRole("checkbox", { name: /filament/i })
    .first()
    .check();
  await prepare(d);
  const tops: number[][] = [];
  for (const [i, pane] of ["source", "image"].entries()) {
    const { file, bytes } = await save(page, d, `Save the ${pane} panel ↓`);
    expect(file).toBe(`complex-loom-w-z2-${i + 1}-${pane}-raised-120mm.3mf`);
    const model = readModel(bytes);
    expect(model.bodies).toBe(1);
    expect(model.settings.panel.pane).toBe(pane);
    expect(model.source.loom).toMatchObject({ pane, selected: 3 });
    tops.push(model.source.loom.members.map((m: { top: number }) => m.top));
    const project = await save(
      page,
      d,
      `Save the ${pane} panel for Bambu Studio ↓`,
    );
    expect(project.file).toBe(file.replace(".3mf", "-filaments.3mf"));
    expect(unzip(project.bytes).has("Metadata/model_settings.config")).toBe(
      true,
    );
  }
  expect(tops[0]).toHaveLength(13);
  expect(new Set(tops[0]).size).toBe(13);
  expect(tops[1]).toEqual(tops[0]);
  // The loom lies beneath, and closes in turn.
  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(
    page.getByRole("dialog", { name: "The complex loom" }),
  ).toBeVisible();
});

test("a link opens the pair as it was left, and one without it opens the loom", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text: string) => ((window as any).copied = text),
      },
    }),
  );
  await watch(page);
  const loom = loomOf({ selected: 1 });
  loom.source = { ...loom.source, count: 3 };
  await link(page, loom);
  const d = await enter(page);
  await prepared(d);
  await field(d, "Hangs first").selectOption("image");
  await field(d, "Scale").selectOption("shared");
  await prepare(d);
  const asked = (await requests(page)).slice(-2);
  await d.getByRole("button", { name: "Copy link" }).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).copied))
    .toBeTruthy();
  const copied: string = await page.evaluate(() => (window as any).copied);
  await page.goto("about:blank");
  await page.goto(copied);
  await prepared(relief(page));
  expect((await requests(page)).slice(-2)).toEqual(asked);
});

test("a pair's settings keep older links as they were and are refused by name", async () => {
  const loom = loomOf();
  const read = async (loom: object) =>
    planarStudy(
      wireStudy(await writeStudyLink("2d", { ...base, loom } as never)),
    ).loom;
  expect(await read(loom)).toEqual(loom);
  const source = loomRelief(loom)!;
  const physical = openingLoom(source);
  expect(physical.diptych!.high).toBe(13.2);
  expect(await read({ ...loom, physical })).toEqual({ ...loom, physical });
  for (const [change, path] of [
    [{ reading: "image" }, "reading"],
    [{ first: "both" }, "first"],
    [{ scale: "" }, "scale"],
    [{ levels: 2.5 }, "levels"],
    [{ source: { x: 0, y: 0, radius: -1 } }, "source.radius"],
    [{ high: 2001 }, "high"],
  ] as const) {
    const bad = {
      ...physical,
      diptych: { ...physical.diptych, ...change },
    };
    expect(() =>
      planarStudy({ ...base, loom: { ...loom, physical: bad } }),
    ).toThrow(new RegExp(`loom\.physical\.diptych\.${path}`));
  }
  // Without framing there is nothing to freeze yet.
  expect(loomRelief({ ...loom, framing: undefined })).toBeUndefined();
});

test("what a pair asks for follows its lines", () => {
  const many = loomOf();
  many.source = { ...many.source, kind: "grid", xCount: 32, yCount: 32 };
  const source = loomRelief(many)!;
  if (source.kind !== "loom") throw new Error("no loom");
  // Sixty-four lines, two 0.2 mm layers each over the low rise.
  expect(openingDiptych(source.loom).high).toBe(26.4);
  const p = openingLoom(source);
  expect(reliefRequest(source, p).climb).toEqual({ high: 26.4, levels: 64 });
  expect(reliefRequest(source, p, "image").panel!.pane).toBe("image");
  // One curve has no other line to stand among, whatever was chosen for a family.
  const one = loomOf();
  one.source = { ...one.source, kind: "curve" };
  const curve = loomRelief(one)!;
  const q = reliefRequest(curve as never, p);
  expect(q.panel!.reading).toBe("parameter");
  expect(q.climb).toEqual({ high: 26.4 });
  // Filaments cycled over more lines than there are now start again as bands; other
  // settings stay.
  const few = loomOf();
  few.source = { ...few.source, count: 4 };
  const settled = settledDiptych(loomRelief(few)!, {
    ...p,
    diptych: {
      ...p.diptych!,
      colors: { filaments: 6 },
    },
  });
  expect(settled.diptych!.colors!.filaments).toBeUndefined();
  expect(settled.diptych!.colors!.bands).toHaveLength(3);
  expect(settled.diptych!.high).toBe(26.4);
  expect(
    reliefProblem(
      { ...p, diptych: { ...p.diptych!, high: NaN } },
      false,
      source,
    )?.field,
  ).toBe("climb.high");
  expect(defaultRelief("loom").diptych).toBeTruthy();
});

test("a line's row says what the panel makes of it", () => {
  const member = {
    id: 0,
    name: "Circle 1",
    from: 0,
    to: 1,
    top: 2.8,
    length: 100,
    outside: 0,
    shown: 1,
    passes: 1,
  };
  const r = {
    reading: "line",
    steps: 2,
    members: [
      { ...member, breaks: [{ from: 0, to: 0.2, reason: "clipped" }] },
      { ...member, id: 1, name: "Circle 2", same: [0], shown: 0, passes: 3 },
      { ...member, id: 2, name: "Circle 3", outside: 1 },
      { ...member, id: 3, name: "Circle 4", none: true },
    ],
    track: new Float64Array([
      NaN,
      NaN,
      NaN,
      NaN,
      NaN,
      1,
      2,
      2.8,
      2.8,
      2.8,
      3,
      4,
      2.8,
      NaN,
      NaN,
    ]),
  } as unknown as LoomReport;
  expect(loomRow(r, 0)).toBe(
    "Circle 1: 2.8 mm high; open where it lies past the map's window; all of it shows.",
  );
  expect(loomRow(r, 1)).toBe(
    "Circle 2: 2.8 mm high; runs 3 times over the same path; drawn the same as Circle 1; wholly under higher lines.",
  );
  expect(loomRow(r, 2)).toBe(
    "Circle 3: 2.8 mm high; wholly outside the frame.",
  );
  expect(loomRow(r, 3)).toBe(
    "Circle 4: no image; its height, 2.8 mm, is empty.",
  );
  expect(loomPlace(r, 0, 0)).toEqual({ t: 0 });
  expect(loomPlace(r, 0, 1).at).toMatchObject({ x: 1, y: 2, top: 2.8 });
});
