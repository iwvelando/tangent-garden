import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import {
  applyTracks,
  availableTargets,
  reveal,
  targetLabel,
  targetValue,
} from "../web/animation";
import { contourNote } from "../web/contour";
import { fitFrame } from "../web/Plot";
import { presets } from "../web/presets";
import type { ContourResult, Result, Vec } from "../web/types";
import {
  exportImage,
  openAnimation,
  choosePreset,
  exampleTitles,
  openExportSettings,
  chooseColorScheme,
  imageButton,
  playAndPause,
} from "./helpers";
import { wireStudy } from "./study-link-wire";
import { pageBytes } from "./page-bytes";

const cassini = "Cassini ovals & the lemniscate";
const circles = "Circles through two points";
const nodalTitles = [
  "Two modes trading places",
  "A lattice changing its mind",
  "An engraving of standing waves",
];
const preset = (title: string) =>
  presets.find((p) => p.title === title)!.config;
async function ready(page: Page, title: string) {
  await page.goto("/");
  await expect(page.locator("#artwork")).toBeVisible();
  await choosePreset(page, { label: title });
  await settled(page);
}
async function settled(page: Page) {
  await expect(page.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await expect(page.locator("#artwork")).toBeVisible();
}
async function definition(page: Page) {
  return JSON.parse((await page.locator("#artwork desc").textContent())!);
}
async function progress(page: Page) {
  return Number(
    await page.locator("#artwork").getAttribute("data-animation-progress"),
  );
}
const input = (page: Page, name: string) =>
  page.getByLabel(name, { exact: true });
const note = (page: Page) => page.getByTestId("contour-note");
const curves = (page: Page) => page.getByTestId("contour-path");
const family = (page: Page) => page.getByTestId("contour-family");
const normals = (page: Page) => page.getByTestId("contour-normal");
const scale = async (page: Page) =>
  Number(await page.locator("#artwork").getAttribute("data-camera-scale"));
// Drawing coordinates of a screen point, from the camera's center and scale.
async function camera(page: Page) {
  const [cx, cy] = (await page
    .locator("#artwork")
    .getAttribute("data-camera-center"))!
    .split(",")
    .map(Number);
  const s = await scale(page);
  return {
    screen: (p: Vec) => ({ x: 500 + (p.x - cx) * s, y: 380 - (p.y - cy) * s }),
    plot: ([x, y]: number[]) => ({
      x: cx + (x - 500) / s,
      y: cy - (y - 380) / s,
    }),
  };
}
// Each drawn contour's vertices in screen units, and whether it is closed.
const drawn = (page: Page, id = "contour-path") =>
  page.getByTestId(id).evaluateAll((all) =>
    all.map((p) => {
      const d = p.getAttribute("d")!;
      return {
        closed: d.endsWith("Z"),
        points: d
          .replace("Z", "")
          .split(/[ML]/)
          .filter(Boolean)
          .map((xy) => xy.split(",").map(Number)),
      };
    }),
  );
const cassiniF = (p: Vec) =>
  ((p.x - 1) ** 2 + p.y ** 2) * ((p.x + 1) ** 2 + p.y ** 2);

test("three nodal studies carry literal equal-eigenvalue modes and full-period animations", () => {
  const pairs = [
    [1, 2],
    [2, 3],
    [3, 5],
  ];
  expect(presets).toHaveLength(88);
  for (const [i, title] of nodalTitles.entries()) {
    const p = presets.find((p) => p.title === title);
    expect(p, title).toBeDefined();
    const [m, n] = pairs[i];
    expect(p!.config.curve.format).toBe("implicit");
    expect(p!.config.curve.implicit.f).toBe(
      `cos(a)*sin(${m}*pi*x)*sin(${n}*pi*y)+sin(a)*sin(${n}*pi*x)*sin(${m}*pi*y)`,
    );
    expect(p!.config.curve.implicit.level).toBe(0);
    expect(p!.animation).toMatchObject({
      mode: "parameters",
      camera: "hold",
      repeat: "loop",
      pace: "steady",
      tracks: [{ target: "a" }],
    });
  }
  expect(preset(nodalTitles[0]).curve.implicit.family.enabled).toBe(false);
  expect(preset(nodalTitles[2]).curve.implicit.family.enabled).toBe(true);
  expect(preset(nodalTitles[2]).curve.implicit).toMatchObject({
    cells: 96,
    stableNormals: true,
  });
});

test("anchored normals are editable, move only the arrows, and travel in a copied link", async ({
  page,
}) => {
  await ready(page, nodalTitles[2]);
  const stable = page.getByRole("checkbox", {
    name: "Anchor contour normals",
    exact: true,
  });
  await expect(stable).toBeChecked();
  const arrows = () =>
    normals(page).evaluateAll((all) => all.map((n) => n.outerHTML));
  const geometry = await drawn(page);
  const anchored = await arrows();
  await stable.uncheck();
  await expect
    .poll(async () => (await definition(page)).curve.implicit.stableNormals)
    .toBe(false);
  await settled(page);
  await expect.poll(arrows).not.toEqual(anchored);
  expect(await drawn(page)).toEqual(geometry);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(page.getByText("Link copied", { exact: true })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  const other = await page.context().newPage();
  await other.goto(link);
  await expect(
    other.getByRole("checkbox", {
      name: "Anchor contour normals",
      exact: true,
    }),
  ).not.toBeChecked();
  await other.close();
  await choosePreset(page, { label: nodalTitles[2] });
  await expect(stable).toBeChecked();
  await settled(page);
  await expect.poll(arrows).toEqual(anchored);
});

for (const theme of ["light", "dark"] as const)
  test(`contour checkbox labels match existing checkbox text in ${theme}`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme: theme });
    await ready(page, nodalTitles[2]);
    const textStyle = async (name: string) =>
      page
        .getByRole("checkbox", { name, exact: true })
        .evaluate((input: HTMLInputElement) => {
          const style = getComputedStyle(input.labels![0]);
          return {
            color: style.color,
            fontSize: style.fontSize,
            fontWeight: style.fontWeight,
          };
        });
    const expected = await textStyle("Family of levels");
    expect(await textStyle("Anchor contour normals")).toEqual(expected);
    // Preserve the ordinary compact checkbox spacing. The drawing's layers
    // now have separate headings, so they are no longer a spacing reference.
    // A 13px row gap also includes the native checkbox's centering inside its
    // label, whose height differs between macOS and Linux.
    const top = (name: string) =>
      page.getByRole("checkbox", { name, exact: true }).evaluate((input) => {
        const r = input.getBoundingClientRect();
        return { y: r.top, height: r.height };
      });
    const family = await top("Family of levels");
    const anchor = await top("Anchor contour normals");
    const ordinary = await page
      .getByRole("checkbox", { name: "Family of levels", exact: true })
      .evaluate(
        (input: HTMLInputElement) =>
          13 +
          input.labels![0].getBoundingClientRect().height -
          input.getBoundingClientRect().height,
      );
    const gap = anchor.y - (family.y + family.height);
    expect(
      Math.abs(gap - ordinary),
      `${gap} beside ${ordinary}`,
    ).toBeLessThanOrEqual(1);
    await page
      .locator(".check-setting")
      .first()
      .screenshot({ path: info.outputPath(`checkbox-${theme}.png`) });
  });

for (const [index, title] of nodalTitles.entries()) {
  test(`${title}: its own animation keeps enabled geometry, pauses, scrubs, stops, and invalidates on edit`, async ({
    page,
  }) => {
    await ready(page, title);
    const original = await definition(page);
    const opening = await drawn(page);
    expect(opening.length).toBeGreaterThan(0);
    expect(opening.flatMap((c) => c.points).length).toBeGreaterThan(40);
    await expect(normals(page)).toHaveCount(preset(title).lines);
    await expect(page.locator("#artwork text")).toHaveCount(0);
    await expect(page.locator("#artwork")).not.toHaveAttribute(
      "data-animation-progress",
    );
    await openAnimation(page);
    await page
      .getByRole("button", { name: "Play animation", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Pause", exact: true }),
    ).toBeVisible();
    await expect(page.locator(".animation-error")).toHaveCount(0);
    await expect.poll(() => progress(page)).toBeGreaterThan(0.01);
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    const paused = await progress(page);
    await expect.poll(() => progress(page)).toBe(paused);
    await page.getByRole("slider", { name: "Animation progress" }).fill("0.25");
    await expect(page.locator("#artwork")).toHaveAttribute(
      "data-animation-progress",
      "0.25",
    );
    const quarter = await definition(page);
    expect(quarter.curve.a).toBeCloseTo(original.curve.a + Math.PI / 2, 12);
    expect(await drawn(page)).not.toEqual(opening);
    await expect(normals(page)).toHaveCount(preset(title).lines);
    if (index === 2) expect(await family(page).count()).toBeGreaterThan(6);
    else await expect(family(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Resume", exact: true }).click();
    await expect.poll(() => progress(page)).not.toBe(0.25);
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await settled(page);
    expect(await definition(page)).toEqual(original);
    expect(await drawn(page)).toEqual(opening);
    await page
      .getByRole("button", { name: "Play animation", exact: true })
      .click();
    await expect.poll(() => progress(page)).toBeGreaterThan(0);
    await input(page, "Shape parameter a").fill("pi/7");
    await expect
      .poll(async () => (await definition(page)).curve.a)
      .toBeCloseTo(Math.PI / 7, 12);
    await expect(page.locator("#artwork")).not.toHaveAttribute(
      "data-animation-progress",
    );
    await input(page, "Level c").fill("1/10");
    await expect
      .poll(async () => (await definition(page)).curve.implicit.level)
      .toBe(0.1);
    await input(page, "Grid cells").fill("96");
    await expect
      .poll(async () => (await definition(page)).curve.implicit.cells)
      .toBe(96);
    await settled(page);
    expect((await drawn(page)).flatMap((c) => c.points).length).toBeGreaterThan(
      40,
    );
    // Copy the edited study, then replace it with an example before opening
    // its link in another tab. Read the link with an independent decoder.
    await page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.getByRole("button", { name: "Copy link", exact: true }).click();
    await expect(page.getByText("Link copied", { exact: true })).toBeVisible();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    const saved = wireStudy(link.split("#s=")[1]);
    expect(saved.config.curve.implicit.cells).toBe(96);
    expect(saved.config.curve.implicit.level).toBe(0.1);
    await choosePreset(page, { label: title });
    await expect.poll(() => definition(page)).toEqual(original);
    const other = await page.context().newPage();
    await other.goto(link);
    await expect.poll(() => other.evaluate(() => location.hash)).toBe("");
    await expect.poll(() => definition(other)).toEqual(saved.config);
    expect(await drawn(other)).not.toEqual(opening);
    await other.close();
  });
}

test("pending scalar edits cannot overwrite any nodal preset replacement", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage;
    (window as any).holdNodalScalars = false;
    (window as any).releaseNodalScalar = null;
    Worker.prototype.postMessage = function (message: any, ...rest: any[]) {
      if ((window as any).holdNodalScalars && message.action === "scalars")
        (window as any).releaseNodalScalar = () =>
          send.call(this, message, ...rest);
      else send.call(this, message, ...rest);
    };
  });
  await ready(page, cassini);
  for (const title of nodalTitles) {
    await page.evaluate(() => {
      (window as any).holdNodalScalars = true;
      (window as any).releaseNodalScalar = null;
    });
    await input(page, "Level c").fill("pi/13");
    await expect
      .poll(() => page.evaluate(() => !!(window as any).releaseNodalScalar))
      .toBe(true);
    await choosePreset(page, { label: title });
    await page.evaluate(() => {
      (window as any).holdNodalScalars = false;
      (window as any).releaseNodalScalar();
    });
    await expect(input(page, "Level c")).toHaveValue("0");
    await expect.poll(() => definition(page)).toEqual(preset(title));
    // Round-trip a fresh scalar request so the superseded reply has arrived.
    await input(page, "Shape parameter a").fill("pi/7");
    await expect
      .poll(async () => (await definition(page)).curve.a)
      .toBeCloseTo(Math.PI / 7, 12);
    expect((await definition(page)).curve.implicit.level).toBe(0);
  }
});

test("nodal still exports preserve the actual paths, nearby levels and metadata", async ({
  page,
}) => {
  await ready(page, nodalTitles[2]);
  const live = await page
    .locator("#artwork path")
    .evaluateAll((all) => all.map((p) => p.getAttribute("d")));
  const download = page.waitForEvent("download");
  await exportImage(page, "SVG");
  const svg = await readFile((await (await download).path())!, "utf8");
  const saved = await page.evaluate((s) => {
    const doc = new DOMParser().parseFromString(s, "image/svg+xml");
    return {
      config: JSON.parse(doc.querySelector("desc")!.textContent!),
      paths: [...doc.querySelectorAll("path")].map((p) => p.getAttribute("d")),
      text: doc.querySelectorAll("text").length,
    };
  }, svg);
  expect(saved.config).toEqual(preset(nodalTitles[2]));
  expect(saved.paths).toEqual(live);
  expect(saved.paths.length).toBeGreaterThan(12);
  expect(saved.text).toBe(0);
});

test("a full-period nodal WebP decodes with exact duration and matching endpoints", async ({
  page,
}) => {
  await ready(page, nodalTitles[2]);
  await imageButton(page).click();
  await page
    .getByRole("menuitemradio", { name: "1000 × 760", exact: true })
    .click();
  const stillDownload = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: /^PNG image/ }).click();
  const still = await readFile((await (await stillDownload).path())!);
  const opening = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 250;
    canvas.height = 190;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 0, 0, 250, 190);
    return Array.from(ctx.getImageData(0, 0, 250, 190).data);
  }, still.toString("base64"));
  await openExportSettings(page);
  await input(page, "Repeat").selectOption("once");
  await input(page, "Duration (seconds)").fill(".4");
  await input(page, "Export frame rate").selectOption("15");
  await input(page, "Export resolution").fill("1");
  await input(page, "Export format").selectOption("webp");
  await input(page, "Export quality").fill("100");
  await input(page, "Loop exported animation").uncheck();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Export animated WebP/ }).click();
  const bytes = await readFile((await (await download).path())!);
  const frames = await page.evaluate(async (data) => {
    const decoder = new (window as any).ImageDecoder({
      data: new Uint8Array(data),
      type: "image/webp",
    });
    await decoder.tracks.ready;
    const out: { duration: number; pixels: number[] }[] = [];
    const canvas = document.createElement("canvas");
    canvas.width = 250;
    canvas.height = 190;
    const ctx = canvas.getContext("2d")!;
    for (let i = 0; i < decoder.tracks.selectedTrack.frameCount; i++) {
      const { image } = await decoder.decode({ frameIndex: i });
      ctx.drawImage(image, 0, 0, 250, 190);
      out.push({
        duration: image.duration / 1000,
        pixels: Array.from(ctx.getImageData(0, 0, 250, 190).data),
      });
      image.close();
    }
    decoder.close();
    return out;
  }, pageBytes(bytes));
  expect(frames).toHaveLength(6);
  expect(frames.reduce((s, f) => s + f.duration, 0)).toBe(400);
  const difference = (a: number[], b: number[]) =>
    a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
  expect(difference(frames[0].pixels, opening)).toBeLessThan(0.3);
  expect(difference(frames[0].pixels, frames[5].pixels)).toBeLessThan(0.15);
  expect(difference(frames[0].pixels, frames[2].pixels)).toBeGreaterThan(0.5);
  await expect.poll(() => definition(page)).toEqual(preset(nodalTitles[2]));
});

for (const theme of ["light", "dark"] as const)
  test(`nodal artwork stays readable at phone width in ${theme} with an alternate palette`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: theme });
    await ready(page, nodalTitles[0]);
    await chooseColorScheme(page, "cobalt");
    for (const title of nodalTitles) {
      await choosePreset(page, { label: title });
      await expect.poll(() => definition(page)).toEqual(preset(title));
      await settled(page);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(390);
      await expect(page.locator("#artwork text")).toHaveCount(0);
      await page.locator("#artwork").screenshot({
        path: info.outputPath(`${nodalTitles.indexOf(title)}-${theme}.png`),
      });
    }
  });

test("the implicit presets are Cassini ovals and circles through two points", () => {
  const ovals = preset(cassini);
  expect(ovals.curve.format).toBe("implicit");
  expect(ovals.curve.a).toBe(1);
  expect(ovals.curve.implicit).toEqual({
    f: "((x-a)^2+y^2)*((x+a)^2+y^2)",
    level: 1,
    family: { enabled: true, from: 0.2, to: 2.6, count: 9 },
    window: { xMin: -2, xMax: 2, yMin: -1.5, yMax: 1.5 },
    cells: 160,
  });
  expect(ovals.lines).toBe(48);
  const pole = preset(circles);
  expect(pole.curve.implicit.f).toBe("y/(x^2+y^2-a^2)");
  expect(pole.curve.implicit.family).toEqual({
    enabled: true,
    from: -2,
    to: 2,
    count: 9,
  });
  expect(pole.curve.implicit.window).toEqual({
    xMin: -2.5,
    xMax: 2.5,
    yMin: -2,
    yMax: 2,
  });
});

test("the level, window, family, and grid are animatable, and so is a", () => {
  const config = preset(cassini);
  const targets = availableTargets(config);
  expect(targets.slice(0, 9)).toEqual([
    "contourLevel",
    "windowXMin",
    "windowXMax",
    "windowYMin",
    "windowYMax",
    "levelsFrom",
    "levelsTo",
    "levelsCount",
    "contourCells",
  ]);
  // F may use a; the domain and samples play no part, and neither does
  // any construction.
  expect(targets).toContain("a");
  expect(targets).toContain("lines");
  for (const t of ["min", "max", "samples", "poleX", "offset"] as const)
    expect(targets).not.toContain(t);
  expect(availableTargets({ ...config, kind: "pedal" }).includes("poleX")).toBe(
    false,
  );
  const single = {
    ...config,
    curve: {
      ...config.curve,
      implicit: {
        ...config.curve.implicit,
        family: { ...config.curve.implicit.family, enabled: false },
      },
    },
  };
  expect(availableTargets(single)).not.toContain("levelsFrom");
  expect(targetLabel("contourLevel")).toBe("Level c");
  expect(targetLabel("windowYMax")).toBe("Window y to");
  expect(targetLabel("levelsCount")).toBe("Level count");
  expect(targetLabel("contourCells")).toBe("Grid cells");
  expect(targetValue(config, "contourLevel", 1)).toBe(1);
  expect(targetValue(config, "windowXMin", 1)).toBe(-2);
  expect(targetValue(config, "levelsTo", 1)).toBe(2.6);
  expect(targetValue(config, "contourCells", 1)).toBe(160);
  const tracks = [
    { target: "contourLevel" as const, from: 1, to: Math.PI / 4 },
    { target: "windowXMax" as const, from: 2, to: Math.E },
    { target: "levelsCount" as const, from: 9, to: 4 },
    { target: "contourCells" as const, from: 160, to: 40 },
    { target: "a" as const, from: 1, to: 1.2 },
  ];
  const end = applyTracks(config, tracks, 1, 1).config;
  expect(end.curve.implicit.level).toBe(Math.PI / 4);
  expect(end.curve.implicit.window.xMax).toBe(Math.E);
  expect(end.curve.implicit.family.count).toBe(4);
  expect(end.curve.implicit.cells).toBe(40);
  expect(end.curve.a).toBe(1.2);
  // Counts are whole numbers throughout.
  const mid = applyTracks(config, tracks, 0.3, 1).config;
  expect(Number.isInteger(mid.curve.implicit.family.count)).toBe(true);
  expect(Number.isInteger(mid.curve.implicit.cells)).toBe(true);
  expect(applyTracks(config, tracks, 0, 1).config).toEqual(config);
  expect(config.curve.implicit.level).toBe(1);
});

test("the contour note counts pieces, poles, and undefined points", () => {
  const result = (
    closed: boolean[],
    discontinuities = 0,
    nonfinite = 0,
  ): ContourResult => ({
    window: { xMin: 0, xMax: 1, yMin: 0, yMax: 1 },
    columns: 10,
    rows: 10,
    curve: {
      level: 1,
      contours: closed.map((c) => ({ points: [], closed: c })),
    },
    family: [],
    normals: [],
    discontinuities: Array.from({ length: discontinuities }, () => ({
      x: 0,
      y: 0,
    })),
    nonfinite,
    usesA: false,
  });
  expect(contourNote(result([]))).toBe(
    "F does not cross the level anywhere in the window, so there is no curve here. A level F only touches, at an isolated point or along a fold, is not drawn.",
  );
  expect(contourNote(result([true]))).toBe("The curve is one closed contour.");
  expect(contourNote(result([false]))).toBe(
    "The curve is one open contour, cut off at the window's edge or beside cells left out.",
  );
  expect(contourNote(result([true, true]))).toBe(
    "The curve has 2 closed contours.",
  );
  expect(contourNote(result([false, false, false]))).toBe(
    "The curve has 3 open contours, cut off at the window's edge or beside cells left out.",
  );
  expect(contourNote(result([true, false, true], 1, 1))).toBe(
    "The curve has 3 contours: 2 closed and 1 open, cut off at the window's edge or beside cells left out. " +
      "F changes sign without reaching the level across 1 grid edge, marked ×: a pole or a jump, not a curve, so no contour is drawn there. " +
      "F is not a finite number at 1 grid point of 121; the cells beside them are left out.",
  );
  expect(contourNote(result([true], 1312))).toContain("1,312 grid edges");
});

test("reveal draws every contour along together; the window frames the drawing", () => {
  const point = (x: number, y = 0): Vec => ({ x, y });
  const contours: ContourResult = {
    window: { xMin: -4, xMax: 4, yMin: -1, yMax: 3 },
    columns: 8,
    rows: 4,
    curve: {
      level: 1,
      contours: [
        { points: [0, 1, 2, 3].map((x) => point(x)), closed: true },
        { points: [point(0, 1), point(1, 1)], closed: false },
      ],
    },
    family: [
      {
        level: 2,
        contours: [
          {
            points: [0, 1, 2, 3, 4, 5, 6, 7].map((x) => point(x)),
            closed: true,
          },
        ],
      },
    ],
    normals: [0, 1, 2, 3].map((x) => ({ point: point(x), gradient: point(1) })),
    discontinuities: [point(9, 9)],
    nonfinite: 0,
    usesA: false,
  };
  const result: Result = {
    base: [],
    derived: [],
    virtual: [],
    rays: [],
    family: [],
    circles: [],
    rolling: [],
    contours,
    warnings: [],
    invalid: 0,
  };
  const half = reveal(result, 0.5);
  const shown = half.contours!;
  // A partly drawn loop is open until it is complete.
  expect(shown.curve.contours.map((c) => [c.points.length, c.closed])).toEqual([
    [2, false],
    [1, false],
  ]);
  expect(shown.family[0].contours[0].points).toHaveLength(4);
  expect(shown.normals.map((n) => n.point.x)).toEqual([0, 1]);
  expect(shown.window).toEqual(contours.window);
  expect(shown.discontinuities).toEqual(contours.discontinuities);
  expect(reveal(result, 0).contours!.normals).toEqual([]);
  expect(reveal(result, 1)).toEqual(result);
  // The window frames the drawing, wherever the contours are, and a pole
  // left over from another construction does not.
  const config = { ...preset(cassini), kind: "pedal" as const };
  config.pole = { x: 30, y: 0 };
  const frame = fitFrame(result, config);
  expect(frame.cx).toBe(0);
  expect(frame.cy).toBe(1);
  expect(frame.span).toBe(8);
});

test("the Cassini preset draws the lemniscate, its family, and normals", async ({
  page,
}) => {
  await ready(page, cassini);
  await expect(note(page)).toHaveText("The curve has 2 closed contours.");
  const { screen, plot } = await camera(page);
  const lobes = (await drawn(page)).map((c) => ({
    closed: c.closed,
    points: c.points.map(plot),
  }));
  // The lemniscate's two lobes meet at the origin, a grid point.
  expect(lobes).toHaveLength(2);
  for (const lobe of lobes) {
    expect(lobe.closed).toBe(true);
    const worst = Math.max(
      ...lobe.points.map((p) => Math.abs(cassiniF(p) - 1)),
    );
    expect(worst).toBeLessThan(1e-4);
    const side = Math.sign(lobe.points.find((p) => Math.abs(p.x) > 0.1)!.x);
    expect(lobe.points.every((p) => p.x * side >= -1e-6)).toBe(true);
  }
  // Nine family levels: two ovals each below the lemniscate, one above.
  const members = await drawn(page, "contour-family");
  expect(members).toHaveLength(3 * 2 + 6);
  // Each normal starts on the curve and points up F's gradient.
  const arrows = await normals(page).evaluateAll((all) =>
    all.map((p) =>
      p
        .getAttribute("d")!
        .split("M")[1]
        .split("L")
        .map((xy) => xy.split(",").map(Number)),
    ),
  );
  expect(arrows).toHaveLength(48);
  for (const [tail, tip] of arrows) {
    const p = plot(tail);
    expect(Math.abs(cassiniF(p) - 1)).toBeLessThan(1e-4);
    const g = {
      x:
        2 * (p.x - 1) * ((p.x + 1) ** 2 + p.y ** 2) +
        2 * (p.x + 1) * ((p.x - 1) ** 2 + p.y ** 2),
      y: 2 * p.y * ((p.x + 1) ** 2 + p.y ** 2 + (p.x - 1) ** 2 + p.y ** 2),
    };
    // Very near the saddle the gradient vanishes; elsewhere it is exact.
    if (Math.hypot(g.x, g.y) < 0.05) continue;
    const angle = Math.atan2(-(tip[1] - tail[1]), tip[0] - tail[0]);
    const off = Math.abs(
      ((angle - Math.atan2(g.y, g.x) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI,
    );
    expect(off).toBeLessThan(2e-3);
  }
  // The window's frame.
  const frame = page.getByTestId("contour-window");
  const corner = screen({ x: -2, y: 1.5 });
  expect(Number(await frame.getAttribute("x"))).toBeCloseTo(corner.x, 6);
  expect(Number(await frame.getAttribute("y"))).toBeCloseTo(corner.y, 6);
  expect(Number(await frame.getAttribute("width"))).toBeCloseTo(
    4 * (await scale(page)),
    6,
  );
  // No construction applies: its tabs are disabled, and so are its layers.
  for (const tab of ["evolute", "pedal", "inversion"])
    await expect(
      page.getByRole("button", { name: tab, exact: true }),
    ).toBeDisabled();
  await expect(page.getByText("03 / THE DRAWING")).toBeVisible();
  await expect(page.locator(".legend")).toHaveText("Curve F = c Other levels");
  await expect(page.getByLabel("Numerical samples")).toHaveCount(0);
  await expect(page.getByLabel("t from", { exact: true })).toHaveCount(0);
});

test("the level splits and joins the ovals; the family, grid, and errors", async ({
  page,
}) => {
  await ready(page, cassini);
  await input(page, "Level c").fill("0.9^4");
  await settled(page);
  expect((await definition(page)).curve.implicit.level).toBeCloseTo(0.6561, 15);
  await expect(note(page)).toHaveText("The curve has 2 closed contours.");
  const { plot } = await camera(page);
  const split = (await drawn(page)).map((c) => c.points.map(plot));
  expect(split).toHaveLength(2);
  // Nothing is joined across the saddle.
  for (const oval of split) {
    const side = Math.sign(oval[0].x);
    expect(oval.every((p) => p.x * side > 0)).toBe(true);
  }
  await input(page, "Level c").fill("1.1^4");
  await settled(page);
  await expect(note(page)).toHaveText("The curve is one closed contour.");
  await expect(curves(page)).toHaveCount(1);
  // The family goes; a coarser grid still finds the oval.
  await page.getByRole("checkbox", { name: "Family of levels" }).uncheck();
  await settled(page);
  await expect(family(page)).toHaveCount(0);
  await expect(input(page, "Levels from")).toHaveCount(0);
  await input(page, "Grid cells").fill("8");
  await settled(page);
  expect((await definition(page)).curve.implicit.cells).toBe(8);
  await expect(curves(page)).toHaveCount(1);
  await input(page, "Window x to").fill("0");
  await settled(page);
  await expect(note(page)).toHaveText(
    "The curve is one open contour, cut off at the window's edge or beside cells left out.",
  );
  await page.getByRole("textbox", { name: "F(x, y)" }).fill("x+t");
  await expect(page.getByRole("alert")).toContainText(
    "F(x, y) cannot use t; animate a or the level instead",
  );
  await page.getByRole("textbox", { name: "F(x, y)" }).fill("x+z");
  await expect(page.getByRole("alert")).toContainText(
    'F(x, y): unknown name "z"',
  );
  await page.getByRole("textbox", { name: "F(x, y)" }).fill("x^2+y^2");
  await input(page, "Window x from").fill("1");
  await expect(page.getByRole("alert")).toContainText("the window needs");
  await input(page, "Window x from").fill("-2");
  await input(page, "Level c").fill("-1");
  await settled(page);
  await expect(note(page)).toContainText("F does not cross the level");
  await expect(normals(page)).toHaveCount(0);
  // Constructions come back with a parametrized curve.
  await page
    .getByRole("combobox", { name: "Definition" })
    .selectOption("parametric");
  await settled(page);
  await expect(
    page.getByRole("button", { name: "pedal", exact: true }),
  ).toBeEnabled();
  await expect(curves(page)).toHaveCount(0);
});

test("circles through two points stop at the pole circle", async ({ page }) => {
  await ready(page, circles);
  await expect(note(page)).toHaveText(
    "The curve has 2 open contours, cut off at the window's edge or beside cells left out. " +
      "F changes sign without reaching the level across 312 grid edges, marked ×: a pole or a jump, not a curve, so no contour is drawn there. " +
      "F is not a finite number at 4 grid points of 32,361; the cells beside them are left out.",
  );
  const { plot } = await camera(page);
  // Level 1 is the circle through (±1, 0) about (0, ½): every drawn point
  // is on it, and none on the pole circle x² + y² = 1 in between.
  const arcs = (await drawn(page)).map((c) => c.points.map(plot));
  for (const arc of arcs)
    for (const p of arc) {
      expect(
        Math.abs(Math.hypot(p.x, p.y - 0.5) - Math.sqrt(1.25)),
      ).toBeLessThan(1e-4);
    }
  await expect(normals(page)).toHaveCount(40);
  // Each discontinuity is marked on the pole circle.
  const marks = await page
    .getByTestId("contour-break")
    .evaluateAll((all) =>
      all.map((m) => [
        Number(m.getAttribute("data-x")),
        Number(m.getAttribute("data-y")),
      ]),
    );
  expect(marks).toHaveLength(312);
  for (const [x, y] of marks)
    expect(Math.abs(Math.hypot(x, y) - 1)).toBeLessThan(1e-12);
});

test("an exported implicit curve keeps its contours, family, and normals", async ({
  page,
}) => {
  await ready(page, cassini);
  await input(page, "Level c").fill("pi/4");
  await settled(page);
  const download = page.waitForEvent("download");
  await exportImage(page, "SVG");
  const saved = await download;
  expect(saved.suggestedFilename()).toBe("tangent-garden-implicit.svg");
  const svg = await readFile((await saved.path())!, "utf8");
  const exported = await page.evaluate((s) => {
    const doc = new DOMParser().parseFromString(s, "image/svg+xml");
    const count = (id: string) =>
      doc.querySelectorAll(`[data-testid="${id}"]`).length;
    return {
      config: JSON.parse(doc.querySelector("desc")!.textContent!),
      curves: count("contour-path"),
      family: count("contour-family"),
      normals: count("contour-normal"),
      window: count("contour-window"),
    };
  }, svg);
  expect(exported.config.curve.format).toBe("implicit");
  expect(exported.config.curve.implicit.level).toBe(Math.PI / 4);
  expect(exported.curves).toBe(2);
  expect(exported.family).toBe(await family(page).count());
  expect(exported.normals).toBe(48);
  expect(exported.window).toBe(1);
});

for (const mode of ["hold", "current", "follow", "fit"]) {
  test(`level animation reaches endpoints with ${mode} camera`, async ({
    page,
  }) => {
    await ready(page, cassini);
    const original = (await definition(page)).curve;
    await openAnimation(page);
    await page
      .getByRole("combobox", { name: "Animate", exact: true })
      .selectOption("parameters");
    const parameter = page.getByRole("combobox", {
      name: "Parameter 1",
      exact: true,
    });
    await expect(parameter).toHaveValue("contourLevel");
    await page.getByRole("textbox", { name: "Track 1 to" }).fill("pi/4");
    await page.getByRole("button", { name: "Add parameter" }).click();
    await page
      .getByRole("combobox", { name: "Parameter 2", exact: true })
      .selectOption({ label: "Window x to" });
    await page.getByRole("textbox", { name: "Track 2 to" }).fill("e");
    await page
      .getByRole("combobox", { name: "Animation camera" })
      .selectOption(mode);
    await page
      .getByRole("spinbutton", { name: "Duration (seconds)" })
      .fill(".2");
    await page.getByRole("button", { name: "Play animation" }).click();
    await expect(
      page.getByRole("button", { name: "Replay", exact: true }),
    ).toBeVisible();
    const curve = (await definition(page)).curve;
    expect(curve.implicit.level).toBe(Math.PI / 4);
    expect(curve.implicit.window.xMax).toBe(Math.E);
    // Two ovals at the end, and the window drawn at its animated size.
    await expect(curves(page)).toHaveCount(2);
    expect(
      Number(await page.getByTestId("contour-window").getAttribute("width")),
    ).toBeCloseTo((2 + Math.E) * (await scale(page)), 6);
    await page.getByRole("button", { name: /^(Stop|Back to study)$/ }).click();
    expect((await definition(page)).curve).toEqual(original);
  });
}

test("reveal draws the contours along, pauses, resumes, and an edit cancels", async ({
  page,
}) => {
  await ready(page, cassini);
  const full = (await drawn(page)).map((c) => c.points.length);
  await openAnimation(page);
  await page.getByRole("spinbutton", { name: "Duration (seconds)" }).fill("2");
  await page.getByRole("button", { name: "Play animation" }).click();
  await expect.poll(() => progress(page)).toBeGreaterThan(0.1);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const paused = await progress(page);
  expect(paused).toBeLessThan(1);
  const partial = await drawn(page);
  for (const [k, c] of partial.entries()) {
    expect(c.closed).toBe(false);
    expect(
      Math.abs(c.points.length - Math.ceil(paused * full[k])),
    ).toBeLessThanOrEqual(1);
  }
  const shownNormals = await normals(page).count();
  expect(Math.abs(shownNormals - Math.floor(paused * 48))).toBeLessThanOrEqual(
    1,
  );
  await page.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Replay", exact: true }),
  ).toBeVisible();
  await expect(normals(page)).toHaveCount(48);
  expect((await drawn(page)).every((c) => c.closed)).toBe(true);
  await page.getByRole("button", { name: "Replay", exact: true }).click();
  await expect.poll(() => progress(page)).toBeGreaterThan(0);
  await input(page, "Level c").fill("2");
  await settled(page);
  await expect(page.locator("#artwork")).not.toHaveAttribute(
    "data-animation-progress",
  );
  expect((await definition(page)).curve.implicit.level).toBe(2);
});

for (const theme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    test(`implicit layout in ${theme} at ${width}px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.emulateMedia({ colorScheme: theme });
      await ready(page, circles);
      await expect(note(page)).toBeVisible();
      // Paired fields share one row, even on a phone.
      for (const [a, b] of [
        ["Window x from", "Window x to"],
        ["Window y from", "Window y to"],
        ["Levels from", "Levels to"],
      ]) {
        const [first, second] = await Promise.all(
          [a, b].map(async (name) => (await input(page, name).boundingBox())!),
        );
        expect(Math.abs(first.y - second.y)).toBeLessThan(1);
        expect(first.x).toBeLessThan(second.x);
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await page.screenshot({
        path: testInfo.outputPath(`implicit-${theme}-${width}.png`),
        fullPage: true,
      });
    });
  }
}

// Disk membrane modes (docs/mathematics.md, Disk membrane modes).
const rose = "A drum's rose";
const diskStudies = [
  rose,
  "Rings of a struck drum",
  "Radial lace",
  "Twelvefold membrane",
  "A drum's engraving breathes",
  "A drum's contour map",
];
// Open contours' ends on the drawn boundary circle, in screen units.
async function boundaryEnds(page: Page) {
  const circle = page.getByTestId("disk-boundary");
  const [cx, cy, r] = await Promise.all(
    ["cx", "cy", "r"].map(async (a) => Number(await circle.getAttribute(a))),
  );
  const ends = (await drawn(page))
    .filter((c) => !c.closed)
    .flatMap((c) => [c.points[0], c.points.at(-1)!])
    .map(([x, y]) => Math.abs(Math.hypot(x - cx, y - cy) - r));
  return { onCircle: ends.filter((d) => d < 0.5).length, all: ends.length };
}

test("every implicit study offers the disk field: an edited expression switches to a valid mode and back", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("#artwork")).toBeVisible();
  const titles = await exampleTitles(page);
  for (const t of diskStudies) expect(titles).toContain(t);
  await choosePreset(page, { label: cassini });
  await settled(page);
  const field = page.getByLabel("Field", { exact: true });
  await expect(field).toHaveValue("expression");
  const f = await page.getByRole("textbox", { name: "F(x, y)" }).inputValue();
  // From an edited level, the default mode draws in the window kept.
  await input(page, "Level c").fill("0.1");
  await settled(page);
  const before = await definition(page);
  await field.selectOption("disk");
  await settled(page);
  await expect(note(page)).toContainText("Disk mode (m, k) = (5, 3)");
  await expect(page.getByTestId("disk-boundary")).toHaveCount(1);
  await expect(page.getByRole("alert")).toHaveCount(0);
  const disk = await definition(page);
  expect(disk.curve.implicit.disk).toEqual({ order: 5, ring: 3, radius: 1 });
  expect(disk.curve.implicit.level).toBe(0.1);
  expect(disk.curve.implicit.window).toEqual(before.curve.implicit.window);
  await field.selectOption("expression");
  await settled(page);
  await expect(page.getByRole("textbox", { name: "F(x, y)" })).toHaveValue(f);
  expect(await definition(page)).toEqual(before);
});

test("a disk study draws its nodal lines to an analytic boundary, edits by field, keeps drafts, and shares", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("#artwork")).toBeVisible();
  await choosePreset(page, { label: rose });
  await settled(page);
  await expect(note(page)).toContainText(
    "Disk mode (m, k) = (5, 3): 5 nodal diameters and 2 nodal circles inside the boundary",
  );
  await expect(note(page)).toContainText("ending on the disk's boundary");
  // The legend names the mode's level set, not F's.
  await expect(page.locator(".legend")).toHaveText("Curve u = c Other levels");
  // The boundary is drawn from r = R; every open contour ends on it, two
  // per diameter, and none runs along it.
  const circle = page.getByTestId("disk-boundary");
  await expect(circle).toHaveCount(1);
  expect(Number(await circle.getAttribute("r"))).toBeCloseTo(
    await scale(page),
    6,
  );
  expect(await boundaryEnds(page)).toEqual({ onCircle: 10, all: 10 });
  const field = page.getByLabel("Field", { exact: true });
  await expect(field).toHaveValue("disk");
  await expect(page.getByRole("textbox", { name: "F(x, y)" })).toHaveCount(0);
  // Edits by field, a refusal under its own control, and recovery.
  await input(page, "Order m").fill("3");
  await settled(page);
  await expect(note(page)).toContainText("(m, k) = (3, 3)");
  expect(await boundaryEnds(page)).toEqual({ onCircle: 6, all: 6 });
  await input(page, "Order m").fill("13");
  await expect(page.getByRole("alert")).toContainText(
    "the angular order m is a whole number from 0 to 12",
  );
  await input(page, "Order m").fill("0");
  await input(page, "Ring k").fill("4");
  await settled(page);
  await expect(note(page)).toContainText(
    "no nodal diameters and 3 nodal circles inside the boundary",
  );
  await expect(note(page)).toContainText("The curve has 3 closed contours.");
  await expect(circle).toHaveCount(1);
  await input(page, "Radius R").fill("1/2");
  await settled(page);
  expect((await definition(page)).curve.implicit.disk).toEqual({
    order: 0,
    ring: 4,
    radius: 0.5,
  });
  expect(Number(await circle.getAttribute("r"))).toBeCloseTo(
    (await scale(page)) / 2,
    6,
  );
  // The expression and the mode keep their own values.
  await field.selectOption("expression");
  await settled(page);
  await expect(circle).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "F(x, y)" })).toHaveValue("0");
  expect((await definition(page)).curve.implicit.disk).toBeUndefined();
  await field.selectOption("disk");
  await settled(page);
  expect((await definition(page)).curve.implicit.disk).toEqual({
    order: 0,
    ring: 4,
    radius: 0.5,
  });
  // A copied link reopens the same mode.
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(page.getByText("Link copied", { exact: true })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  const config = await definition(page);
  const other = await page.context().newPage();
  await other.goto(link);
  await expect(other.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  expect(
    JSON.parse((await other.locator("#artwork desc").textContent())!),
  ).toEqual(config);
  await other.close();
});

// A preset replaces the whole study: a mode edited in the previous study
// and set aside for its expression does not return in the next one.
test("a disk mode set aside in one study does not carry into the next", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("#artwork")).toBeVisible();
  await choosePreset(page, { label: rose });
  await settled(page);
  await input(page, "Order m").fill("7");
  await settled(page);
  await expect(note(page)).toContainText("(m, k) = (7, 3)");
  const field = page.getByLabel("Field", { exact: true });
  await field.selectOption("expression");
  await settled(page);
  await choosePreset(page, { label: cassini });
  await settled(page);
  await field.selectOption("disk");
  await settled(page);
  await expect(note(page)).toContainText("Disk mode (m, k) = (5, 3)");
  expect((await definition(page)).curve.implicit.disk).toEqual({
    order: 5,
    ring: 3,
    radius: 1,
  });
});

test("a disk still export keeps the boundary and the traced paths", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("#artwork")).toBeVisible();
  await choosePreset(page, { label: "Radial lace" });
  await settled(page);
  const live = await page
    .locator("#artwork path")
    .evaluateAll((all) => all.map((p) => p.getAttribute("d")));
  const download = page.waitForEvent("download");
  await exportImage(page, "SVG");
  const svg = await readFile((await (await download).path())!, "utf8");
  const saved = await page.evaluate((s) => {
    const doc = new DOMParser().parseFromString(s, "image/svg+xml");
    return {
      paths: [...doc.querySelectorAll("path")].map((p) => p.getAttribute("d")),
      circles: doc.querySelectorAll("[data-testid=disk-boundary]").length,
      text: doc.querySelectorAll("text").length,
    };
  }, svg);
  expect(saved.paths).toEqual(live);
  expect(saved.circles).toBe(1);
  expect(saved.text).toBe(0);
});

test("every disk study plays its own motion from its opening view, with its family and anchored normals on", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("#artwork")).toBeVisible();
  const paths = () =>
    page
      .locator("#artwork path")
      .evaluateAll((all) => all.map((p) => p.getAttribute("d")).join("|"));
  for (const title of diskStudies) {
    const preset = presets.find((p) => p.title === title)!;
    await choosePreset(page, { label: title });
    await settled(page);
    const opening = await definition(page);
    expect(opening).toEqual(preset.config);
    const before = await paths();
    await openAnimation(page);
    await playAndPause(page);
    const slider = page.getByRole("slider", { name: "Animation progress" });
    await slider.evaluate((el: HTMLInputElement) => {
      const set = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!;
      set.call(el, "0.3");
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await expect.poll(paths).not.toBe(before);
    await settled(page);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByTestId("disk-boundary")).toHaveCount(1);
    const frame = await definition(page);
    const track = preset.animation!.tracks[0].target;
    if (track === "a") expect(frame.curve.a).toBeGreaterThan(0);
    else if (track === "contourLevel")
      expect(frame.curve.implicit.level).not.toBe(opening.curve.implicit.level);
    else
      expect(frame.curve.implicit.family.from).toBeGreaterThan(
        opening.curve.implicit.family.from,
      );
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await settled(page);
    expect(await paths()).toBe(before);
  }
});

const diskMixStudies = ["A rose meets a ring", "Two rhythms in a round drum"];

test("the disk superposition keeps its source draft, field errors, and shared still", async ({
  page,
}) => {
  await ready(page, cassini);
  const field = input(page, "Field");
  const source = page.getByRole("textbox", { name: "F(x, y)" });
  await source.fill("x^2 + y^2 - 1");
  await input(page, "Level c").fill("0");
  await settled(page);
  await expect(field.locator("option[value=diskMix]")).toHaveCount(1, {
    timeout: 1500,
  });
  await field.selectOption("diskMix");
  await settled(page);
  await expect(note(page)).toContainText("Artistic coefficient sweep");
  await expect(
    input(page, "Superposition motion").locator('option[value="oscillation"]'),
  ).toHaveText("Membrane oscillation", { timeout: 1500 });
  await input(page, "Amplitude B").fill("-sqrt(1/4)");
  await input(page, "Blend fraction").fill("1/2");
  await settled(page);
  const mixed = await definition(page);
  expect(mixed.curve.implicit.diskMix).toEqual({
    radius: 1,
    motion: "sweep",
    first: 1,
    second: -0.5,
    position: 0.5,
  });
  const live = await curves(page).evaluateAll((paths) =>
    paths.map((p) => p.getAttribute("d")),
  );
  expect(live.length).toBeGreaterThan(0);
  await input(page, "Amplitude B").fill("-2");
  await expect(page.getByRole("alert")).toContainText(
    "amplitude B must be from −1 to 1",
  );
  await input(page, "Amplitude B").fill("-sqrt(1/4)");
  await settled(page);
  await field.selectOption("expression");
  await settled(page);
  await expect(source).toHaveValue("x^2 + y^2 - 1");
  await field.selectOption("diskMix");
  await settled(page);
  expect(await definition(page)).toEqual(mixed);
  await expect(input(page, "Amplitude B")).toHaveValue("-0.5");

  const download = page.waitForEvent("download");
  await exportImage(page, "SVG");
  const svg = await readFile((await (await download).path())!, "utf8");
  const saved = await page.evaluate((s) => {
    const doc = new DOMParser().parseFromString(s, "image/svg+xml");
    return {
      config: JSON.parse(doc.querySelector("desc")!.textContent!),
      paths: [...doc.querySelectorAll("[data-testid=contour-path]")].map((p) =>
        p.getAttribute("d"),
      ),
      circles: doc.querySelectorAll("[data-testid=disk-boundary]").length,
      text: doc.querySelectorAll("text").length,
    };
  }, svg);
  expect(saved).toEqual({ config: mixed, paths: live, circles: 1, text: 0 });

  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(page.getByText("Link copied", { exact: true })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  await page.goto(link);
  await expect(page).not.toHaveURL(/#s=/);
  await settled(page);
  expect(await definition(page)).toEqual(mixed);
  await expect(input(page, "Amplitude B")).toHaveValue("-0.5");
  await field.selectOption("expression");
  await settled(page);
  await choosePreset(page, { label: rose });
  await settled(page);
  await field.selectOption("diskMix");
  await settled(page);
  await expect(input(page, "Amplitude B")).toHaveValue("1");
});

async function scrubContour(page: Page, position: number) {
  await page
    .getByRole("slider", { name: "Animation progress" })
    .evaluate((el: HTMLInputElement, value) => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }, String(position));
}

async function expectSteadyContourScrub(page: Page) {
  const slider = page.getByRole("slider", { name: "Animation progress" });
  await slider.scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const changes: string[] = [];
    const remember = (records: MutationRecord[]) => {
      for (const { target } of records) {
        if (target instanceof HTMLButtonElement)
          changes.push(
            target.getAttribute("aria-label") ?? target.textContent!,
          );
      }
    };
    const observer = new MutationObserver(remember);
    observer.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ["disabled"],
    });
    (window as any).stopFollowingButtons = () => {
      remember(observer.takeRecords());
      observer.disconnect();
      return changes;
    };
  });
  const box = (await slider.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.18, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.45, box.y + box.height / 2, {
    steps: 10,
  });
  await page.mouse.up();
  await settled(page);
  expect(
    await page.evaluate(() => (window as any).stopFollowingButtons()),
  ).toEqual([]);
}

test("both disk superposition presets seek to their direct frame and Stop restores the opening study", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("#artwork")).toBeVisible();
  for (const [index, title] of diskMixStudies.entries()) {
    await choosePreset(page, { label: title });
    await settled(page);
    const opening = await definition(page);
    const geometry = () =>
      curves(page).evaluateAll((paths) =>
        paths.map((p) => p.getAttribute("d")),
      );
    const before = await geometry();
    await openAnimation(page);
    await playAndPause(page);
    await scrubContour(page, 0.18);
    await expect.poll(() => progress(page)).toBeGreaterThan(0);
    await expectSteadyContourScrub(page);
    await scrubContour(page, 0.25);
    await expect
      .poll(
        async () => (await definition(page)).curve.implicit.diskMix.position,
      )
      .toBe(index === 0 ? 0.5 : 1);
    await settled(page);
    const sought = await geometry();
    expect(sought).not.toEqual(before);
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await settled(page);
    expect(await definition(page)).toEqual(opening);
    expect(await geometry()).toEqual(before);
    await input(page, index === 0 ? "Blend fraction" : "Membrane time").fill(
      index === 0 ? ".5" : "1",
    );
    await settled(page);
    expect(await geometry()).toEqual(sought);
  }
});

for (const [index, title] of diskMixStudies.entries())
  test(`${title} exports its two endpoint fields at the requested duration`, async ({
    page,
  }) => {
    await ready(page, title);
    await imageButton(page).click();
    await page
      .getByRole("menuitemradio", { name: "1000 × 760", exact: true })
      .click();
    const still = async () => {
      const download = page.waitForEvent("download");
      if ((await imageButton(page).getAttribute("aria-expanded")) !== "true")
        await imageButton(page).click();
      await page.getByRole("menuitem", { name: /^PNG image/ }).click();
      return (await readFile((await (await download).path())!)).toString(
        "base64",
      );
    };
    const opening = await still();
    await openExportSettings(page);
    await input(page, "Repeat").selectOption("once");
    await input(page, "Duration (seconds)").fill(".4");
    await input(page, "Export frame rate").selectOption("15");
    await input(page, "Export resolution").fill("1");
    await input(page, "Export format").selectOption("webp");
    await input(page, "Export quality").fill("100");
    await input(page, "Loop exported animation").uncheck();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: /^Export animated WebP/ }).click();
    const bytes = await readFile((await (await download).path())!);
    await input(page, index === 0 ? "Blend fraction" : "Membrane time").fill(
      index === 0 ? "1" : "4",
    );
    await settled(page);
    const ending = await still();
    const decoded = await page.evaluate(
      async ({ bytes, opening, ending }) => {
        const decoder = new (window as any).ImageDecoder({
          data: new Uint8Array(bytes),
          type: "image/webp",
        });
        await decoder.tracks.ready;
        const frameCount = decoder.tracks.selectedTrack.frameCount;
        const canvas = document.createElement("canvas");
        canvas.width = 250;
        canvas.height = 190;
        const ctx = canvas.getContext("2d")!;
        const pixels = (image: CanvasImageSource) => {
          ctx.clearRect(0, 0, 250, 190);
          ctx.drawImage(image, 0, 0, 250, 190);
          return ctx.getImageData(0, 0, 250, 190).data;
        };
        const stillPixels = async (data: string) => {
          const image = new Image();
          image.src = `data:image/png;base64,${data}`;
          await image.decode();
          return pixels(image);
        };
        const first = await stillPixels(opening);
        const last = await stillPixels(ending);
        const difference = (a: Uint8ClampedArray, b: Uint8ClampedArray) =>
          a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
        let duration = 0;
        let firstError = 0;
        let lastError = 0;
        for (let i = 0; i < frameCount; i++) {
          const { image } = await decoder.decode({ frameIndex: i });
          duration += image.duration / 1000;
          if (i === 0) firstError = difference(first, pixels(image));
          if (i === frameCount - 1) lastError = difference(last, pixels(image));
          image.close();
        }
        decoder.close();
        return {
          frameCount,
          duration,
          firstError,
          lastError,
          separation: difference(first, last),
        };
      },
      { bytes: pageBytes(bytes), opening, ending },
    );
    expect(decoded.frameCount).toBe(6);
    expect(decoded.duration).toBe(400);
    expect(decoded.separation).toBeGreaterThan(0.5);
    expect(decoded.firstError).toBeLessThan(0.3);
    expect(decoded.lastError).toBeLessThan(0.3);
  });

test("changing motion replaces the incompatible track with valid endpoints", async ({
  page,
}) => {
  await ready(page, diskMixStudies[1]);
  await openAnimation(page);
  const track = input(page, "Parameter 1");
  await expect(track).toHaveValue("diskMixTime", { timeout: 1500 });
  await expect(input(page, "Track 1 to")).toHaveValue("4");
  await input(page, "Superposition motion").selectOption("sweep");
  await settled(page);
  await expect(track).toHaveValue("diskMixBlend");
  await expect(input(page, "Track 1 from")).toHaveValue("0.5");
  await expect(input(page, "Track 1 to")).toHaveValue("1");
  await playAndPause(page);
  await scrubContour(page, 0.5);
  await expect
    .poll(async () => (await definition(page)).curve.implicit.diskMix.position)
    .toBe(0.75);
});

test("the rectangular nodal field edits, restores its source, shares and exports its boundary", async ({
  page,
}) => {
  await ready(page, cassini);
  const field = input(page, "Field");
  const source = input(page, "F(x, y)");
  await source.fill("x^2 + y^2 - 1");
  await input(page, "Window x to").fill("pi");
  await input(page, "Level c").fill("0");
  await settled(page);
  await expect(field.locator("option[value=rectangle]")).toHaveCount(1, {
    timeout: 1500,
  });
  await field.selectOption("rectangle");
  const aspect = input(page, "Aspect ratio W");
  const border = page.getByTestId("rectangle-boundary");
  await expect(aspect).toHaveValue("1.5");
  await expect(input(page, "Window x to")).toHaveCount(0);
  await aspect.fill("phi");
  await expect
    .poll(async () => (await definition(page)).curve.implicit.rectangle?.aspect)
    .toBeCloseTo((1 + Math.sqrt(5)) / 2, 14);
  await settled(page);
  await expect(note(page)).toContainText("artistic");
  await expect(curves(page).first()).toBeVisible();
  const ratio = () =>
    border.evaluate(
      (e) => Number(e.getAttribute("width")) / Number(e.getAttribute("height")),
    );
  expect(await ratio()).toBeCloseTo((1 + Math.sqrt(5)) / 2, 14);
  await aspect.fill("1");
  await expect(note(page)).toContainText("share one eigenvalue");
  await aspect.fill("2 + 1/10");
  await expect(page.getByRole("alert")).toContainText("from 0.5 to 2");
  await aspect.fill("1/2");
  await expect.poll(ratio).toBeCloseTo(0.5, 14);

  await field.selectOption("expression");
  await settled(page);
  await expect(source).toHaveValue("x^2 + y^2 - 1");
  await expect(input(page, "Window x to")).toHaveValue("pi");
  await field.selectOption("rectangle");
  await settled(page);
  await expect.poll(ratio).toBeCloseTo(0.5, 14);
  const saved = await definition(page);
  expect(saved.curve.implicit.rectangle).toEqual({ aspect: 0.5 });
  expect(saved.curve.implicit.window.xMax).toBe(Math.PI);

  const download = page.waitForEvent("download");
  await exportImage(page, "SVG");
  const svg = await readFile((await (await download).path())!, "utf8");
  const exported = await page.evaluate((s) => {
    const doc = new DOMParser().parseFromString(s, "image/svg+xml");
    const boundary = doc.querySelector("[data-testid=rectangle-boundary]")!;
    return {
      config: JSON.parse(doc.querySelector("desc")!.textContent!),
      ratio:
        Number(boundary.getAttribute("width")) /
        Number(boundary.getAttribute("height")),
      paths: doc.querySelectorAll("[data-testid=contour-path]").length,
      text: doc.querySelectorAll("text").length,
    };
  }, svg);
  expect(exported).toEqual({
    config: saved,
    ratio: 0.5,
    paths: await curves(page).count(),
    text: 0,
  });

  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(page.getByText("Link copied", { exact: true })).toBeVisible();
  await page.goto(await page.evaluate(() => navigator.clipboard.readText()));
  await expect(page).not.toHaveURL(/#s=/);
  await settled(page);
  expect(await definition(page)).toEqual(saved);

  await choosePreset(page, { label: nodalTitles[1] });
  await expect(field).toHaveValue("expression");
  await settled(page);
  await expect(border).toHaveCount(0);
  await field.selectOption("rectangle");
  await expect(aspect).toHaveValue("1.5");
});

test("the rectangular aspect animation seeks to the direct field and restores its study", async ({
  page,
}) => {
  await ready(page, "A lattice stretches");
  const border = page.getByTestId("rectangle-boundary");
  const geometry = async () => {
    const { plot } = await camera(page);
    const normalized = async (id: string) =>
      (await drawn(page, id)).map(({ points, closed }) => ({
        closed,
        points: points.map((point) => {
          const p = plot(point);
          return p;
        }),
      }));
    return {
      paths: await normalized("contour-path"),
      family: await normalized("contour-family"),
      width: Number(await border.getAttribute("width")) / (await scale(page)),
    };
  };
  const opening = await definition(page);
  const before = await geometry();
  await openAnimation(page);
  await playAndPause(page);
  await scrubContour(page, 0.18);
  await expect.poll(() => progress(page)).toBeCloseTo(0.18, 3);
  await expectSteadyContourScrub(page);
  await scrubContour(page, 0.5);
  await expect
    .poll(async () => (await definition(page)).curve.implicit.rectangle?.aspect)
    .toBe(1.25);
  await settled(page);
  const sought = await geometry();
  expect(sought.width).toBeCloseTo(1.25, 12);
  expect(sought.paths).not.toEqual(before.paths);
  expect(sought.family.length).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await settled(page);
  expect(await definition(page)).toEqual(opening);
  expect(await geometry()).toEqual(before);
  await input(page, "Aspect ratio W").fill("5/4");
  await settled(page);
  const direct = await geometry();
  expect(direct.width).toBeCloseTo(sought.width, 12);
  for (const [actual, expected] of [
    [direct.paths, sought.paths],
    [direct.family, sought.family],
  ]) {
    expect(actual.map((p) => [p.closed, p.points.length])).toEqual(
      expected.map((p) => [p.closed, p.points.length]),
    );
    let largest = 0;
    for (const [i, path] of actual.entries())
      for (const [j, point] of path.points.entries()) {
        const want = expected[i].points[j];
        largest = Math.max(
          largest,
          Math.hypot(point.x - want.x, point.y - want.y),
        );
      }
    // SVG rounds both camera projections to 0.001 viewBox units.
    expect(largest).toBeLessThan(4e-6);
  }
});

test("rectangle aspect endpoints use Go scalar bounds", async ({ page }) => {
  await ready(page, "A lattice stretches");
  await openAnimation(page);
  await input(page, "Track 1 to").fill("2+1/10");
  await page
    .getByRole("button", { name: "Play animation", exact: true })
    .click();
  await expect(
    page.getByText(/At animation end:.*aspect ratio must be from 0.5 to 2/),
  ).toBeVisible();
  await input(page, "Track 1 to").fill("1/2");
  await playAndPause(page);
  await expect(
    page.getByRole("button", { name: "Resume", exact: true }),
  ).toBeVisible();
});

test("a decoded rectangle movie keeps the opening scale and reaches both aspect endpoints", async ({
  page,
}) => {
  await ready(page, "A lattice stretches");
  await openExportSettings(page);
  await input(page, "Duration (seconds)").fill(".4");
  await input(page, "Export frame rate").selectOption("15");
  await input(page, "Export resolution").fill("1");
  await input(page, "Export format").selectOption("webp");
  await input(page, "Export quality").fill("100");
  await input(page, "Loop exported animation").uncheck();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Export animated WebP/ }).click();
  const bytes = await readFile((await (await download).path())!);
  const decoded = await page.evaluate(async (bytes) => {
    const decoder = new (window as any).ImageDecoder({
      data: new Uint8Array(bytes),
      type: "image/webp",
    });
    await decoder.tracks.ready;
    const count = decoder.tracks.selectedTrack.frameCount;
    const canvas = new OffscreenCanvas(1000, 760);
    const ctx = canvas.getContext("2d")!;
    let duration = 0;
    const bounds: { x: number; y: number; width: number; height: number }[] =
      [];
    for (let i = 0; i < count; i++) {
      const { image } = await decoder.decode({ frameIndex: i });
      duration += image.duration / 1000;
      ctx.drawImage(image, 0, 0, 1000, 760);
      image.close();
      const { data } = ctx.getImageData(0, 0, 1000, 760);
      let left = 1000,
        right = -1,
        top = 760,
        bottom = -1;
      for (let y = 0; y < 760; y++) {
        for (let x = 0; x < 1000; x++) {
          const j = 4 * (y * 1000 + x);
          if (
            Math.abs(data[j] - data[0]) +
              Math.abs(data[j + 1] - data[1]) +
              Math.abs(data[j + 2] - data[2]) <=
            50
          )
            continue;
          left = Math.min(left, x);
          right = Math.max(right, x);
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
        }
      }
      bounds.push({
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
      });
    }
    decoder.close();
    return { duration, bounds };
  }, pageBytes(bytes));
  expect(decoded.duration).toBe(400);
  expect(decoded.bounds).toHaveLength(6);
  for (const [i, b] of decoded.bounds.entries()) {
    const aspect = 2 - (1.5 * i) / 5;
    expect(Math.abs(b.width - 390 * aspect)).toBeLessThan(5);
    expect(Math.abs(b.height - 390)).toBeLessThan(5);
    expect(Math.abs(b.x - 110)).toBeLessThan(4);
    expect(Math.abs(b.y - 185)).toBeLessThan(4);
  }
});

test("a rectangle remains shareable while an unfinished expression window is set aside", async ({
  page,
}) => {
  await ready(page, cassini);
  const field = input(page, "Field");
  const windowEnd = input(page, "Window x to");
  await windowEnd.fill("a");
  await expect(page.getByRole("alert")).toContainText(
    "a is only allowed in curve expressions",
  );
  await field.selectOption("rectangle");
  await expect(page.getByTestId("rectangle-boundary")).toBeVisible();
  await settled(page);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(page.getByText("Link copied", { exact: true })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  const restored = await page.context().newPage();
  await restored.goto(link);
  await expect(restored.getByTestId("rectangle-boundary")).toBeVisible({
    timeout: 2500,
  });
  await field.selectOption("expression");
  await expect(windowEnd).toHaveValue("a");
  await expect(page.getByRole("alert")).toContainText(
    "a is only allowed in curve expressions",
  );
});
