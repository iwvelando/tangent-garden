import { expect, test, type Page } from "@playwright/test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { decodedFrame, decodeVideo, probe } from "./video";
import { wireStudy } from "./study-link-wire";
import { sampleColor, swatches } from "../web/escape/palette";
import { CLASS_NAMES, point, type Orbit, type View } from "../web/escape/model";
import { writeStudyLink, LinkError } from "../web/study-link";
import { planarStudy, presetStudy as planarPreset } from "../web/planar-link";
import {
  escapeFlightError,
  flightCamera,
  flownPlanes,
  holdCamera,
  shownCameras,
  type EscapeKey,
  type EscapePath,
} from "../web/escape/flight";
import {
  escapePresets,
  presetEscape,
  type EscapeCamera,
  type EscapeStudy,
} from "../web/escape/study";
import { keyTimes } from "../web/key-views";
import { precisionFloor } from "../web/escape/render";

// Key-view flights over the Mandelbrot and Julia planes: the flight's
// cameras against independent expectations, its links, and the study's
// playback, scrubbing, editor and movie through the real worker.

const key = (
  name: string,
  parameter: EscapeCamera,
  dynamical: EscapeCamera,
  leg?: number,
): EscapeKey => ({
  name,
  parameter,
  dynamical,
  ...(leg !== undefined && { leg }),
});
// Awkward numbers, so a key is returned as stored rather than recomputed.
const keys: EscapeKey[] = [
  key(
    "Whole",
    { x: -0.65, y: 0, span: 3.3 },
    { x: 1 / 7, y: -1 / 9, span: 3.1 },
  ),
  key(
    "Valley",
    { x: -0.7436, y: 0.1318, span: 0.0132 },
    { x: -0.74058, y: 0.13431, span: 0.06 },
    1.7,
  ),
  key(
    "Deeper",
    { x: -0.74364 + 1e-9 / 3, y: 0.13182, span: 1 / 3000 },
    { x: -0.74058, y: 0.134313, span: 3e-3 / 7 },
    0.6,
  ),
];
const path = (over: Partial<EscapePath> = {}): EscapePath => ({
  style: "steady",
  keys,
  ...over,
});

test("each plane stands exactly on its key views, at their times", () => {
  for (const style of ["steady", "smooth"] as const)
    for (const ease of [false, true]) {
      const p = path({ style, ease, easingFactor: 0.8 });
      const times = keyTimes(p);
      for (const plane of ["parameter", "dynamical"] as const)
        times.forEach((t, k) =>
          assert.deepEqual(
            flightCamera(p, plane, t),
            keys[k][plane],
            `${style} ${ease} ${plane} view ${k + 1}`,
          ),
        );
      assert.deepEqual(flightCamera(p, "parameter", 0), keys[0].parameter);
      assert.deepEqual(flightCamera(p, "dynamical", 1), keys[2].dynamical);
    }
});

// Steady legs zoom at a constant rate in log span, and the point a leg ends
// on comes straight to the middle: the center moves linearly in 1/zoom, so
// (center − a)/(b − a) = (s₀ − s)/(s₀ − s₁) with s the span.
test("a steady leg zooms at a constant log rate toward the place it ends on", () => {
  const p = path({ keys: keys.slice(0, 2) });
  const [a, b] = [keys[0].parameter, keys[1].parameter];
  for (const t of [0.1, 0.25, 0.5, 0.9]) {
    const cam = flightCamera(p, "parameter", t);
    const want = Math.exp(
      Math.log(a.span) + (Math.log(b.span) - Math.log(a.span)) * t,
    );
    expect(cam.span / want).toBeCloseTo(1, 12);
    const sigma = (a.span - cam.span) / (a.span - b.span);
    expect((cam.x - a.x) / (b.x - a.x)).toBeCloseTo(sigma, 10);
    expect((cam.y - a.y) / (b.y - a.y)).toBeCloseTo(sigma, 10);
  }
  // The smooth style never zooms beyond a leg's two views.
  const smooth = path({ style: "smooth" });
  for (let t = 0; t <= 1; t += 1 / 64) {
    const cam = flightCamera(smooth, "dynamical", t);
    const leg = t < keyTimes(smooth)[1] ? [0, 1] : [1, 2];
    const spans = leg.map((k) => keys[k].dynamical.span);
    expect(cam.span).toBeGreaterThanOrEqual(Math.min(...spans) * (1 - 1e-12));
    expect(cam.span).toBeLessThanOrEqual(Math.max(...spans) * (1 + 1e-12));
  }
});

test("a plane the path leaves out holds its manual camera", () => {
  const study: EscapeStudy = {
    ...presetEscape(0),
    motion: { ...presetEscape(0).motion, mode: "path" },
    path: path({ panes: "parameter" }),
  };
  expect(flownPlanes(study)).toEqual(["parameter"]);
  const shown = shownCameras(study, 0.5);
  expect(shown.dynamical).toEqual(study.dynamical);
  expect(shown.parameter).toEqual(flightCamera(study.path!, "parameter", 0.5));
  // Without a flight, neither plane flies.
  expect(flownPlanes(presetEscape(0))).toEqual([]);
  expect(
    flownPlanes({ ...presetEscape(0), camera: "path", path: path() }),
  ).toEqual(["parameter", "dynamical"]);
});

// A frame's camera is held above the precision floor for the size it is
// drawn at, and says so; a camera above the floor comes back untouched.
test("a frame past the precision floor is held there and marked", () => {
  const size = { width: 800, height: 608 };
  const fine = { x: -0.74, y: 0.13, span: 1e-6 };
  expect(holdCamera(fine, size)).toEqual({ camera: fine, held: false });
  const deep = { x: -0.74, y: 0.13, span: 1e-12 };
  const held = holdCamera(deep, size);
  expect(held.held).toBe(true);
  expect(held.camera.x).toBe(deep.x);
  expect(held.camera.y).toBe(deep.y);
  const floor = precisionFloor(held.camera, held.camera.span, 800, 608);
  expect(held.camera.span / 800).toBeGreaterThanOrEqual(floor);
  expect(held.camera.span / 800).toBeLessThan(floor * 1.001);
  // A larger frame holds further out.
  expect(
    holdCamera(deep, { width: 1500, height: 1140 }).camera.span /
      held.camera.span,
  ).toBeCloseTo(1500 / 800, 12);
});

test("a flight names what keeps it from playing", () => {
  const study = (p: EscapePath): EscapeStudy => ({
    ...presetEscape(0),
    camera: "path",
    path: p,
  });
  expect(escapeFlightError(study(path()))).toBeNull();
  expect(escapeFlightError(study(path({ keys: keys.slice(0, 1) })))).toEqual({
    field: "Key views",
    message: "need at least two views to fly between.",
  });
  const far = structuredClone(keys);
  far[1].dynamical.span = 0;
  expect(escapeFlightError(study(path({ keys: far })))).toEqual({
    field: "View 2",
    message: "is outside the Julia plane's limits.",
  });
  // A plane the path leaves out is not checked.
  expect(
    escapeFlightError(study(path({ keys: far, panes: "parameter" }))),
  ).toBeNull();
  expect(
    escapeFlightError(study(path({ ease: true, easingFactor: 2 }))),
  ).toEqual({ field: "Easing factor", message: "must be from 0 to 1." });
});

test("links carry a flight and refuse one they cannot fly", async () => {
  const ordinary = planarPreset(0);
  const base = presetEscape(0);
  for (const escape of [
    { ...base, camera: "path" as const, path: path() },
    {
      ...base,
      motion: { ...base.motion, mode: "path" as const },
      path: path({ style: "smooth", ease: true, panes: "dynamical" }),
    },
  ]) {
    const saved = planarStudy({ ...ordinary, escape });
    assert.deepEqual(saved.escape, escape);
    const decoded = await import("../web/study-link").then(async (m) =>
      m.readStudyLink(await writeStudyLink("2d", saved)),
    );
    assert.deepEqual(planarStudy(decoded.study).escape, escape);
  }
  // An older link has no flight and opens as before.
  const older = planarStudy({ ...ordinary, escape: base }).escape!;
  assert.equal("path" in older, false);
  assert.equal("camera" in older, false);
  assert.equal("mode" in older.motion, false);
  const longName = structuredClone(keys);
  longName[0].name = "x".repeat(61);
  const firstLeg = structuredClone(keys);
  firstLeg[0].leg = 2;
  const deep = structuredClone(keys);
  deep[2].parameter.span = 0;
  const wide = structuredClone(keys);
  wide[1].dynamical.span = 17;
  const outside = structuredClone(keys);
  outside[1].parameter.x = 4.5;
  for (const [patch, field] of [
    [{ motion: { ...base.motion, mode: "path" } }, "escape.path"],
    [
      {
        motion: { ...base.motion, mode: "path" },
        camera: "path",
        path: path(),
      },
      "escape.camera",
    ],
    [{ motion: { ...base.motion, mode: "spin" } }, "escape.motion.mode"],
    [{ camera: "path" }, "escape.path"],
    [{ camera: "orbit", path: path() }, "escape.camera"],
    [
      { camera: "path", path: path({ keys: longName }) },
      "escape.path.keys[0].name",
    ],
    [
      { camera: "path", path: path({ keys: firstLeg }) },
      "escape.path.keys[0].leg",
    ],
    [
      { camera: "path", path: path({ keys: deep }) },
      "escape.path.keys[2].parameter.span",
    ],
    [
      { camera: "path", path: path({ keys: wide }) },
      "escape.path.keys[1].dynamical.span",
    ],
    [
      { camera: "path", path: path({ keys: outside }) },
      "escape.path.keys[1].parameter.x",
    ],
    [
      { camera: "path", path: { ...path(), panes: "both" } },
      "escape.path.panes",
    ],
  ] as const)
    assert.throws(
      () =>
        planarStudy({
          ...ordinary,
          escape: { ...base, ...(patch as object) },
        }),
      (e: LinkError) => e instanceof LinkError && e.field === field,
      field,
    );
});

// ——— Through the page ———

const dialog = (page: Page) =>
  page.getByRole("dialog", { name: "Mandelbrot and Julia sets" });
const pane = (page: Page, plane: "parameter" | "dynamical") =>
  dialog(page).locator(`[data-pane="${plane}"]`);
const figure = (page: Page, plane: "parameter" | "dynamical") =>
  pane(page, plane).locator(".escape-figure");
const json = async (
  page: Page,
  plane: "parameter" | "dynamical",
  attr: string,
) =>
  JSON.parse((await pane(page, plane).getAttribute(`data-${attr}`)) ?? "null");
const flat = (c: { center: { x: number; y: number }; span: number }) => ({
  x: c.center.x,
  y: c.center.y,
  span: c.span,
});

async function settled(page: Page, plane: "parameter" | "dynamical") {
  await expect(pane(page, plane)).toHaveAttribute(
    "data-status",
    /^(final|stopped)$/,
    { timeout: 30000 },
  );
}

async function openLink(page: Page, escape: EscapeStudy) {
  const token = await writeStudyLink("2d", {
    ...planarPreset(0),
    escape,
  });
  await page.goto("about:blank");
  await page.goto(`/#s=${token}`);
  await expect(dialog(page)).toBeVisible();
  await settled(page, "parameter");
  await settled(page, "dynamical");
}

async function openExample(page: Page, name: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  await gallery
    .locator(`[data-escape-example][data-example-title="${name}"]`)
    .click();
  await gallery.waitFor({ state: "hidden" });
  await expect(dialog(page)).toBeVisible();
  await settled(page, "parameter");
  await settled(page, "dynamical");
}

// Records, every display frame, each plane's view as its state holds it:
// its generation, the stride it stops at (a moving frame's) and its span.
async function watchFrames(page: Page) {
  await page.evaluate(() => {
    const w = window as any;
    w.watched = { parameter: [], dynamical: [] };
    const look = () => {
      for (const plane of ["parameter", "dynamical"]) {
        const s = w.__escape.state(plane);
        const list = w.watched[plane];
        if (s && list.at(-1)?.[0] !== s.generation)
          list.push([s.generation, s.job.finest, s.job.view.span]);
      }
      if (w.watched.parameter.length < 4000) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
}
// The distinct moving frames a plane computed: views stopping at a stride.
const movingFrames = async (page: Page, plane: "parameter" | "dynamical") =>
  (
    await page.evaluate(
      (plane) => (window as any).watched[plane] as [number, number, number][],
      plane,
    )
  ).filter(([, finest]) => finest !== undefined);

// A quick flight between shallow views, at a low cap.
const quick = (over: Partial<EscapeStudy> = {}): EscapeStudy => ({
  ...presetEscape(0),
  iterations: 256,
  parameter: keys[0].parameter,
  dynamical: { x: 0.1, y: 0.2, span: 2.5 },
  motion: { to: { x: -0.39, y: 0.59 }, duration: 2, mode: "path" },
  path: path({
    keys: [
      keys[0],
      key(
        "Closer",
        { x: -0.5, y: 0.5, span: 0.4 },
        { x: -0.3, y: 0.1, span: 0.7 },
      ),
    ],
  }),
  ...over,
});

const flight = "Twin spirals";

test("the flight example opens on its first view and plays to its last, exactly", async ({
  page,
}) => {
  await openExample(page, flight);
  const d = dialog(page);
  const study = escapePresets.find((p) => p.title === flight)!.study;
  const first = study.path!.keys[0],
    last = study.path!.keys.at(-1)!;
  // The opened study's own cameras are its first view.
  for (const plane of ["parameter", "dynamical"] as const) {
    expect(flat(await json(page, plane, "camera"))).toEqual(first[plane]);
    expect(flat(await json(page, plane, "view"))).toEqual(first[plane]);
  }
  await expect(d.getByRole("combobox", { name: "Motion" })).toHaveValue("path");
  await d.getByLabel("Duration", { exact: true }).fill("2");
  await watchFrames(page);
  await d.getByRole("button", { name: "Play motion" }).click();
  await expect(d.getByRole("button", { name: "Pause motion" })).toBeVisible();
  await expect(d.locator(".escape-clock")).toContainText("→");
  await expect(d.getByRole("button", { name: "Play motion" })).toBeVisible({
    timeout: 20_000,
  });
  const slider = d.getByRole("slider", { name: "Animation progress" });
  await expect(slider).toHaveValue("1");
  // Each plane computed frames of its own along the way, at their spans,
  // never only enlarging an earlier picture.
  for (const plane of ["parameter", "dynamical"] as const) {
    const frames = await movingFrames(page, plane);
    expect(frames.length, plane).toBeGreaterThan(10);
    expect(new Set(frames.map(([, , span]) => span)).size).toBeGreaterThan(10);
  }
  // The end holds the last view, refined at it, until Stop.
  for (const plane of ["parameter", "dynamical"] as const) {
    expect(flat(await json(page, plane, "camera"))).toEqual(last[plane]);
    await settled(page, plane);
    expect(flat(await json(page, plane, "view"))).toEqual(last[plane]);
  }
  await expect(d.locator(".escape-clock")).toContainText(last.name || "View");
  await d.getByRole("button", { name: "Stop motion" }).click();
  for (const plane of ["parameter", "dynamical"] as const)
    expect(flat(await json(page, plane, "camera"))).toEqual(study[plane]);
});

test("scrubbing a flight keeps every control steady and refines where it rests", async ({
  page,
}) => {
  const study = quick();
  await openLink(page, study);
  const d = dialog(page);
  await page.evaluate(() => {
    const changes: string[] = [];
    (window as any).blinks = changes;
    new MutationObserver((records) =>
      records.forEach((r) =>
        changes.push(
          ((r.target as HTMLElement).textContent ?? "") +
            ((r.target as HTMLElement).getAttribute("aria-label") ?? ""),
        ),
      ),
    ).observe(document.querySelector("dialog.escape")!, {
      attributes: true,
      attributeFilter: ["disabled"],
      subtree: true,
    });
  });
  const slider = d.getByRole("slider", { name: "Animation progress" });
  const box = (await slider.boundingBox())!;
  await watchFrames(page);
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let k = 1; k <= 12; k++) {
    await page.mouse.move(box.x + (box.width * k) / 20, box.y + box.height / 2);
    await page.waitForTimeout(30);
  }
  await page.mouse.up();
  // Both flown planes drew frames while the slider moved.
  for (const plane of ["parameter", "dynamical"] as const)
    expect(
      (await movingFrames(page, plane)).length,
      plane,
    ).toBeGreaterThanOrEqual(2);
  expect(
    (await page.evaluate(() => (window as any).blinks)).filter(
      (t: string) => !/Stop motion|Resume motion|Play motion/.test(t),
    ),
  ).toEqual([]);
  // The sought frame refines completely at the flight's camera there.
  const p = Number(await slider.inputValue());
  expect(p).toBeGreaterThan(0.4);
  for (const plane of ["parameter", "dynamical"] as const) {
    // The slider's value as text, so to rounding of the progress it holds.
    const want = flightCamera(study.path!, plane, p);
    const close = (a: EscapeCamera) =>
      Math.abs(a.x - want.x) <= 1e-12 * want.span &&
      Math.abs(a.y - want.y) <= 1e-12 * want.span &&
      Math.abs(a.span / want.span - 1) <= 1e-12;
    await expect
      .poll(async () => close(flat(await json(page, plane, "view"))))
      .toBe(true);
    await settled(page, plane);
    await expect(pane(page, plane)).toHaveAttribute("data-status", "final");
  }
  // A flown plane's gestures wait while the flight shows.
  const before = await json(page, "parameter", "camera");
  await figure(page, "parameter").focus();
  await page.keyboard.press("+");
  await page.keyboard.press("ArrowLeft");
  expect(await json(page, "parameter", "camera")).toEqual(before);
  // Pause holds the clock, and Resume carries on from there.
  await d.getByRole("button", { name: "Resume motion" }).click();
  await expect
    .poll(async () => Number(await slider.inputValue()))
    .toBeGreaterThan(p);
  await d.getByRole("button", { name: "Pause motion" }).click();
  const held = await slider.inputValue();
  await page.waitForTimeout(400);
  await expect(slider).toHaveValue(held);
  await expect(d.getByRole("button", { name: "Resume motion" })).toBeVisible();
  // Fit returns its plane to the manual camera, fitted, and ends the flight.
  await pane(page, "dynamical").getByRole("button", { name: "Fit" }).click();
  await expect(slider).toHaveValue("0");
  expect(flat(await json(page, "parameter", "camera"))).toEqual(
    study.parameter,
  );
});

// Stop during playback: no frame of the flight is drawn after it, and each
// plane settles at its manual camera.
test("a stopped flight leaves no stale frame", async ({ page }) => {
  const study = quick({ motion: { ...quick().motion, duration: 6 } });
  await openLink(page, study);
  const d = dialog(page);
  await d.getByRole("button", { name: "Play motion" }).click();
  const slider = d.getByRole("slider", { name: "Animation progress" });
  await expect
    .poll(async () => Number(await slider.inputValue()))
    .toBeGreaterThan(0.1);
  await d.getByRole("button", { name: "Stop motion" }).click();
  const stopped = await page.evaluate(() => {
    const hook = (window as any).__escape;
    return {
      parameter: hook.applied.parameter.length,
      dynamical: hook.applied.dynamical.length,
    };
  });
  for (const plane of ["parameter", "dynamical"] as const) {
    await settled(page, plane);
    expect(flat(await json(page, plane, "view"))).toEqual(study[plane]);
    expect(flat(await json(page, plane, "camera"))).toEqual(study[plane]);
  }
  // Every view applied after Stop is the manual one.
  const after = await page.evaluate((from) => {
    const hook = (window as any).__escape;
    return (["parameter", "dynamical"] as const).map((plane) => {
      const gens: number[] = hook.applied[plane].slice(from[plane]);
      const last = hook.state(plane);
      return {
        rising: gens.every((g, i) => i === 0 || g >= gens[i - 1]),
        finest: last.job.finest,
      };
    });
  }, stopped);
  for (const a of after) {
    expect(a.rising).toBe(true);
    expect(a.finest).toBeUndefined();
  }
});

test("the flight beside c's motion moves both at one progress", async ({
  page,
}) => {
  const study = quick({
    motion: { to: { x: -0.39, y: 0.59 }, duration: 2 },
    camera: "path",
  });
  await openLink(page, study);
  const d = dialog(page);
  await expect(
    d.getByRole("combobox", { name: "Animation camera" }),
  ).toHaveValue("path");
  await d.getByRole("button", { name: "Play motion" }).click();
  await expect(d.getByRole("button", { name: "Play motion" })).toBeVisible({
    timeout: 20_000,
  });
  const last = study.path!.keys.at(-1)!;
  await settled(page, "dynamical");
  expect(await json(page, "dynamical", "c")).toEqual(study.motion.to);
  for (const plane of ["parameter", "dynamical"] as const)
    expect(flat(await json(page, plane, "view"))).toEqual(last[plane]);
  // Hold views keeps the manual cameras through the motion.
  await d.getByRole("button", { name: "Stop motion" }).click();
  await d
    .getByRole("combobox", { name: "Animation camera" })
    .selectOption("hold");
  await d.getByRole("button", { name: "Play motion" }).click();
  await expect(d.getByRole("button", { name: "Play motion" })).toBeVisible({
    timeout: 20_000,
  });
  for (const plane of ["parameter", "dynamical"] as const)
    expect(flat(await json(page, plane, "camera"))).toEqual(study[plane]);
});

test("Return to view 1 appends the whole first view and survives a link", async ({
  page,
}) => {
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
  const study = quick({ path: path({ keys: keys.slice(0, 1) }) });
  await openLink(page, study);
  const d = dialog(page);
  const add = d.getByRole("button", { name: "+ Add the drawing's view" });
  const back = d.getByRole("button", { name: "+ Return to view 1" });
  await expect(back).toBeDisabled();
  // A view of the drawing as it stands, after moving each pane by hand.
  await figure(page, "parameter").focus();
  await page.keyboard.press("+");
  await figure(page, "dynamical").focus();
  await page.keyboard.press("ArrowRight");
  const manual = {
    parameter: flat(await json(page, "parameter", "camera")),
    dynamical: flat(await json(page, "dynamical", "camera")),
  };
  await add.click();
  await expect(back).toBeEnabled();
  // The two actions wrap as one group, with a gap between them.
  const [a, b] = [(await add.boundingBox())!, (await back.boundingBox())!];
  const sameRow = Math.abs(a.y - b.y) < 2;
  if (sameRow) expect(b.x - (a.x + a.width)).toBeGreaterThanOrEqual(6);
  else expect(b.y - (a.y + a.height)).toBeGreaterThanOrEqual(6);
  await back.click();
  await expect(d.getByRole("textbox", { name: "View 3 name" })).toHaveValue(
    keys[0].name,
  );
  // The manual views are untouched.
  for (const plane of ["parameter", "dynamical"] as const)
    expect(flat(await json(page, plane, "camera"))).toEqual(manual[plane]);
  await d.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(d.getByText("Link copied", { exact: true })).toBeVisible();
  const link: string = await page.evaluate(() => (window as any).copied);
  const saved = wireStudy(new URL(link).hash.slice(3)).escape;
  expect(saved.path.keys).toHaveLength(3);
  expect(saved.path.keys[2]).toEqual({
    name: keys[0].name,
    parameter: keys[0].parameter,
    dynamical: keys[0].dynamical,
  });
  expect(saved.path.keys[1]).toMatchObject(manual);
  await page.goto("about:blank");
  await page.goto(link);
  await settled(page, "dynamical");
  await d.getByRole("button", { name: "Play motion" }).click();
  await expect(d.getByRole("button", { name: "Play motion" })).toBeVisible({
    timeout: 20_000,
  });
  for (const plane of ["parameter", "dynamical"] as const)
    expect(flat(await json(page, plane, "camera"))).toEqual(keys[0][plane]);
  // At the ceiling the return is unavailable.
  for (let k = 3; k < 12; k++) await add.click();
  await expect(add).toBeDisabled();
  await expect(back).toBeDisabled();
});

test("a flight held at the precision floor says so", async ({ page }) => {
  // The deep view is far below any pane's floor: a link may carry it.
  const study = quick({
    path: path({
      keys: [
        keys[0],
        key(
          "Too deep",
          { x: -0.74, y: 0.13, span: 1e-14 },
          { x: 0.1, y: 0.2, span: 2.5 },
        ),
      ],
      panes: "parameter",
    }),
  });
  await openLink(page, study);
  const d = dialog(page);
  await d.getByRole("button", { name: "Play motion" }).click();
  await expect(d.getByRole("button", { name: "Play motion" })).toBeVisible({
    timeout: 20_000,
  });
  await settled(page, "parameter");
  await expect(d.locator('[data-quality="parameter"]')).toContainText(
    "The flight holds here",
  );
  const view = await json(page, "parameter", "view");
  const floor = precisionFloor(view.center, view.span, view.width, view.height);
  expect(view.span / view.width).toBeGreaterThanOrEqual(floor);
  expect(view.span / view.width).toBeLessThan(floor * 1.001);
  expect(view.center).toEqual({ x: -0.74, y: 0.13 });
  await expect(d.locator('[data-quality="dynamical"]')).not.toContainText(
    "holds here",
  );
});

function expected(o: Orbit, plane: "parameter" | "dynamical", spacing: number) {
  const f = {
    class: Uint8Array.of(CLASS_NAMES.indexOf(o.sample.class)),
    iterate: Int32Array.of(o.sample.iterate),
    period: Int32Array.of(o.sample.period),
    smooth: Float64Array.of(o.sample.smooth ?? NaN),
    distance: Float64Array.of(o.sample.distance ?? NaN),
  };
  return sampleColor(
    f,
    0,
    plane,
    spacing,
    "bands",
    false,
    swatches("bands", false),
  ).map(Math.round);
}

// The movie of a flight over the Mandelbrot plane: its first and last
// frames are the first and last views, each pixel its own orbit's color.
test("a flight's movie films the plane it flies, from view to view", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const study = quick({
    motion: { ...quick().motion, duration: 1 },
    path: { ...quick().path!, panes: "parameter" },
  });
  await openLink(page, study);
  const d = dialog(page);
  // The plane is chosen only while the Mandelbrot plane flies, and starts
  // on the plane that moves.
  const plane = d.getByRole("combobox", { name: "Movie plane" });
  await expect(plane).toHaveValue("parameter");
  const settings = d.locator("#escape-export-settings");
  if (!(await settings.evaluate((e) => (e as HTMLDetailsElement).open)))
    await settings.locator("summary").click();
  await d.getByLabel("Export format", { exact: true }).selectOption("mp4");
  await d.getByRole("slider", { name: "Export resolution" }).fill("0.5");
  await d.getByLabel("Export frame rate", { exact: true }).selectOption("15");
  const download = page.waitForEvent("download");
  await d.getByRole("button", { name: /^Export MP4 video/ }).click();
  const file = (await (await download).path())!;
  const bytes = await readFile(file);
  expect(bytes.includes(Buffer.from('"plane":"parameter"'))).toBe(true);
  expect(bytes.includes(Buffer.from('"path":'))).toBe(true);
  const timing = probe(file);
  if (timing) expect(timing.frames).toBe(15);
  expect((await decodeVideo(page, bytes)).duration).toBeCloseTo(1, 2);
  for (const [frame, cam] of [
    [0, study.path!.keys[0].parameter],
    [14, study.path!.keys[1].parameter],
  ] as const) {
    const rgb = decodedFrame(file, 500, 380, frame);
    if (!rgb) continue;
    const view: View = {
      center: { x: cam.x, y: cam.y },
      span: cam.span,
      width: 500,
      height: 380,
    };
    for (const [i, j] of [
      [250, 190],
      [120, 90],
      [400, 300],
    ]) {
      const z = point(view, i, j);
      const o: Orbit = await page.evaluate(
        (q) => (window as any).__escape.orbit(q),
        // The parameter plane's sample at a pixel is the orbit started there
        // (as the panes' own fields are checked in escape.spec.ts).
        { plane: "parameter", c: { x: 0, y: 0 }, start: z, iterations: 256 },
      );
      const want = expected(o, "parameter", view.span / view.width);
      const at = 3 * (j * 500 + i);
      const got = [rgb[at], rgb[at + 1], rgb[at + 2]];
      expect(
        got.every((v, ch) => Math.abs(v - want[ch]) < 40),
        `frame ${frame} (${i},${j}) ${o.sample.class}: ${got} vs ${want}`,
      ).toBe(true);
    }
  }
  // Holding the Mandelbrot plane, the choice goes and the movie is the
  // Julia plane's.
  await d.getByRole("combobox", { name: "Panes" }).selectOption("dynamical");
  await expect(plane).toHaveCount(0);
});

// From an edited c motion to a flight and back through the controls: the
// flight starts without views and names why it cannot play, Show sets only
// the planes that fly, and c's segment returns as it was.
test("switching to a flight and back keeps c's motion, and Show sets the planes that fly", async ({
  page,
}) => {
  await openExample(page, "The basilica");
  const d = dialog(page);
  await d.getByRole("textbox", { name: "End Re c", exact: true }).fill("-1.2");
  await expect(d.locator("[data-motion-segment]")).toHaveCount(1);
  const motion = d.getByRole("combobox", { name: "Motion", exact: true });
  await motion.selectOption("path");
  await expect(d.getByRole("textbox", { name: "End Re c" })).toHaveCount(0);
  await expect(
    d.getByRole("combobox", { name: "Animation camera" }),
  ).toHaveCount(0);
  await expect(d.locator("[data-motion-segment]")).toHaveCount(0);
  await expect(d.locator(".path-views ~ .field-error")).toHaveText(
    "Key views need at least two views to fly between.",
  );
  await expect(d.getByRole("button", { name: "Play motion" })).toBeDisabled();
  const add = d.getByRole("button", { name: "+ Add the drawing's view" });
  await add.click();
  const opened = {
    parameter: flat(await json(page, "parameter", "camera")),
    dynamical: flat(await json(page, "dynamical", "camera")),
  };
  for (const plane of ["parameter", "dynamical"] as const) {
    await figure(page, plane).focus();
    await page.keyboard.press("+");
    await page.keyboard.press("+");
  }
  await add.click();
  await expect(d.getByRole("button", { name: "Play motion" })).toBeEnabled();
  const zoomed = {
    parameter: flat(await json(page, "parameter", "camera")),
    dynamical: flat(await json(page, "dynamical", "camera")),
  };
  // Only the Mandelbrot plane flies: Show view 1 returns it alone.
  await d.getByRole("combobox", { name: "Panes" }).selectOption("parameter");
  await d.getByRole("button", { name: "Show view 1" }).click();
  expect(flat(await json(page, "parameter", "camera"))).toEqual(
    opened.parameter,
  );
  expect(flat(await json(page, "dynamical", "camera"))).toEqual(
    zoomed.dynamical,
  );
  // Back to c's motion: its end is as it was edited, and the views stay for
  // the Animation camera.
  await motion.selectOption("c");
  await expect(
    d.getByRole("textbox", { name: "End Re c", exact: true }),
  ).toHaveValue("-1.2");
  await expect(d.locator("[data-motion-segment]")).toHaveCount(1);
  await expect(d.getByRole("textbox", { name: "View 1 name" })).toHaveCount(0);
  await d
    .getByRole("combobox", { name: "Animation camera" })
    .selectOption("path");
  await expect(d.getByRole("textbox", { name: "View 2 name" })).toBeVisible();
  await expect(d.getByRole("combobox", { name: "Panes" })).toHaveValue(
    "parameter",
  );
});
