import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { decodeVideo, frameDifference, probe } from "./video";
import {
  closesLoop,
  drawnKey,
  type DetailPiece,
  flightCamera,
  flightError,
  keyView,
  type ViewFrame,
} from "../web/view-flight";
import type { PlanarPath } from "../web/planar-path";
import { pieceAt } from "../web/key-views";
import {
  defaultLace,
  lacePage,
  laceFlightPieces,
  laceRequest,
  laceScale,
  type LaceStudy,
} from "../web/lace/model";
import {
  defaultGarden,
  gardenFlightPieces,
  gardenPage,
  gardenRequest,
  gardenScale,
  type GardenStudy,
  type GardenWindow,
} from "../web/garden/model";
import type { PlotCamera } from "../web/planar-link";

// Key-view flights over the standalone drawings: the hyperbolic lace, the
// Apollonian garden and curve shortening. Each keeps one manual camera
// offset from a fixed frame; a flight samples its camera at the motion's
// progress, and with detail draws each frame from a piece refined to its
// own stretch of the route.

const frame: ViewFrame = { cx: 0, cy: 0, scale: 350 };
const path = (keys: [number, number, number][], extra = {}): PlanarPath => ({
  style: "steady",
  keys: keys.map(([x, y, zoom], k) => ({ name: `V${k + 1}`, x, y, zoom })),
  ...extra,
});

test("a drawn key is the plane point at the page's middle and the camera's zoom", () => {
  // Plot's camera: the page's middle shows −x/(scale·zoom), y/(scale·zoom).
  const camera = { x: -700, y: 350, zoom: 4 };
  const key = drawnKey(camera, frame);
  expect(key).toEqual({ name: "", x: 0.5, y: 0.25, zoom: 4 });
  expect(keyView(key, frame)).toEqual(camera);
  // Curve shortening's frame is its seed's center at its own scale.
  const seed = { cx: 2, cy: -1, scale: 120 };
  expect(keyView(drawnKey({ x: 30, y: -60, zoom: 2 }, seed), seed)).toEqual({
    x: 30,
    y: -60,
    zoom: 2,
  });
});

test("a flight's camera is each key's exactly at its time, and its zoom moves in log", () => {
  const p = path(
    [
      [0, 0, 1],
      [0.6, -0.2, 16],
      [-0.3, 0.4, 2],
    ],
    { style: "smooth" },
  );
  p.keys[2].leg = 3;
  expect(flightCamera(p, frame, 0)).toEqual(keyView(p.keys[0], frame));
  // The second view is reached a quarter of the way: legs 1 and 3.
  expect(flightCamera(p, frame, 0.25)).toEqual(keyView(p.keys[1], frame));
  expect(flightCamera(p, frame, 1)).toEqual(keyView(p.keys[2], frame));
  // Halfway along a steady leg from 1× to 16×, log zoom is halfway: 4×.
  const steady = path([
    [0, 0, 1],
    [0.6, -0.2, 16],
  ]);
  expect(flightCamera(steady, frame, 0.5).zoom).toBeCloseTo(4, 12);
});

test("a camera-only flight loops only when its last view is its first", () => {
  const open = path([
    [0, 0, 1],
    [0.5, 0, 4],
  ]);
  expect(closesLoop(open)).toBe(false);
  const closed = path([
    [0, 0, 1],
    [0.5, 0, 4],
    [0, 0, 1],
  ]);
  expect(closesLoop(closed)).toBe(true);
  // A cyclic flight passes its seam: both ends are the first view.
  expect(flightCamera(closed, frame, 0, true)).toEqual(
    flightCamera(closed, frame, 1, true),
  );
});

test("a flight's views keep to the drawing's zoom range, named by view", () => {
  expect(
    flightError(
      path([
        [0, 0, 1],
        [0, 0, 100],
      ]),
    ),
  ).toBeNull();
  expect(flightError(path([[0, 0, 1]]))).toEqual({
    field: "Key views",
    message: "need at least two views to fly between.",
  });
  expect(
    flightError(
      path([
        [0, 0, 1],
        [0, 0, 150],
      ]),
    ),
  ).toEqual({
    field: "View 2",
    message: "zooms past 100×, the drawing's limit.",
  });
  expect(
    flightError(
      path([
        [Number.NaN, 0, 1],
        [0, 0, 2],
      ]),
    ),
  ).toEqual({ field: "View 1", message: "is outside the drawing's limits." });
  expect(
    flightError(
      path([
        [0, 0, 0.05],
        [0, 0, 2],
      ]),
    ),
  ).toEqual({ field: "View 1", message: "is outside the drawing's limits." });
});

// The model rectangle a camera shows on a page at a scale.
function shown(
  c: PlotCamera,
  page: { width: number; height: number },
  scale: number,
) {
  const k = scale * c.zoom;
  return {
    xMin: (-page.width / 2 - c.x) / k,
    xMax: (page.width / 2 - c.x) / k,
    yMin: (c.y - page.height / 2) / k,
    yMax: (c.y + page.height / 2) / k,
  };
}
const inside = (r: GardenWindow, w: GardenWindow) =>
  r.xMin >= w.xMin && r.xMax <= w.xMax && r.yMin >= w.yMin && r.yMax <= w.yMax;
// A demanding path: from 2× near the center down to 100× at the rim and
// across, then back out.
const dive = path([
  [0, 0, 2],
  [0.9, 0.1, 100],
  [-0.2, 0.95, 40],
  [0, 0, 2],
]);
// A tour at 8× and closer across the disk: its window is far smaller than
// the disk, so only the union of its frames' windows covers it.
const tour = path([
  [-0.6, 0, 8],
  [0.6, 0.3, 8],
  [0, -0.7, 16],
]);
// Frames far denser than the preparation samples.
const dense = (p: PlanarPath, f: ViewFrame) =>
  Array.from({ length: 20001 }, (_, k) => flightCamera(p, f, k / 20000));

// The pieces a frame at progress p is drawn from, and their requests.
const pieceFor = <Q>(pieces: DetailPiece<Q>[], p: number) =>
  pieces[pieceAt(pieces, p)];
// Every frame of a flight is drawn from a piece whose window holds the
// view, refined about as finely as the frame's own static view: at its
// own level, or one half-octave coarser where it leaves a piece between
// samples. own is the frame's own static request.
function coversEachFrame(
  route: PlanarPath,
  pieces: DetailPiece<{ window?: GardenWindow; minRadius?: number }>[],
  page: { width: number; height: number },
  scale: number,
  own: (c: PlotCamera) => { window?: GardenWindow; minRadius?: number },
  // The square holding everything drawn, if any: a window is clamped one
  // cell beyond it, as a static view's is.
  reach = Infinity,
) {
  let deepest = 0;
  const faults: string[] = [];
  for (let k = 0; k <= 20000; k++) {
    const p = k / 20000,
      c = flightCamera(route, frame, p);
    const mine = own(c);
    if (!mine.window) continue;
    deepest = Math.max(deepest, c.zoom);
    const q = pieceFor(pieces, p).request;
    // Leaving a plain stretch between samples, a frame past √2 is drawn
    // plain until the next sample: a half-octave coarser, below 2×.
    if (!q.window) {
      if (!(c.zoom < 2)) faults.push(`${p}: plain at ${c.zoom}×`);
      continue;
    }
    const v = shown(c, page, scale);
    const clipped = {
      xMin: Math.max(v.xMin, -reach),
      xMax: Math.min(v.xMax, reach),
      yMin: Math.max(v.yMin, -reach),
      yMax: Math.min(v.yMax, reach),
    };
    if (!inside(clipped, q.window)) faults.push(`${p}: outside its window`);
    if (!(q.minRadius! <= mine.minRadius! * Math.SQRT2 * (1 + 1e-12)))
      faults.push(`${p}: coarser than a half-octave`);
  }
  expect(faults).toEqual([]);
  return deepest;
}
// A tour from the whole disk out to the rim and back: 1× to 9.6× at the
// right, 1.6× near the top, 26× at the left rim, then the whole disk.
const rim = path([
  [0, 0, 1],
  [0.894, 0.034, 9.64],
  [0.013, 0.836, 1.57],
  [-0.971, 0.011, 26],
  [0, 0, 1],
]);

test("with zoom detail, each piece of a lace flight is refined to its own frames, as deeply as they zoom", () => {
  const lace: LaceStudy = { ...structuredClone(defaultLace), detail: true };
  for (const route of [rim, dive, tour]) {
    const pieces = laceFlightPieces(lace, route, false);
    const deepest = coversEachFrame(
      route,
      pieces,
      lacePage,
      laceScale,
      (c) => laceRequest({ ...lace, view: c }),
      1,
    );
    expect(deepest).toBeGreaterThan(8);
    // Each window stays near one view: a few of its frames' widths, so a
    // piece costs about what a static view does.
    for (const q of pieces) {
      const w = q.request.window;
      if (!w) continue;
      const level = Math.round(
        2 *
          Math.log2(
            laceRequest({ ...lace, view: { x: 0, y: 0, zoom: 1.5 } })
              .minRadius! / q.request.minRadius!,
          ) +
          1,
      );
      const view = lacePage.width / (laceScale * 2 ** (level / 2));
      expect(w.xMax - w.xMin).toBeLessThan(4 * view);
    }
    // Pieces follow one another over the whole flight.
    expect(pieces[0].from).toBe(0);
    expect(pieces.at(-1)!.to).toBe(1);
    pieces.slice(1).forEach((q, k) => expect(q.from).toBe(pieces[k].to));
  }
  // The rim tour's closest view is drawn at its own detail, which a
  // single request at the widest frame's level, plain at 1×, never was.
  const pieces = laceFlightPieces(lace, rim, false);
  const at26 = laceRequest({ ...lace, view: keyView(rim.keys[3], frame) });
  expect(pieceFor(pieces, 0.75).request.minRadius).toBe(at26.minRadius);
  // Stretches below √2 draw the plain patch, merged into one piece each,
  // never the manual view's detail, however it is zoomed.
  const zoomed = { ...lace, view: { x: 8849, y: 96, zoom: 26 } };
  expect(pieceFor(laceFlightPieces(zoomed, rim, false), 0).request).toEqual(
    laceRequest({ ...lace, view: { x: 0, y: 0, zoom: 1 } }),
  );
  // Without detail, or moved off center, the whole flight is one piece:
  // the static request.
  expect(laceFlightPieces({ ...lace, detail: false }, rim, false)).toEqual([
    expect.objectContaining({
      from: 0,
      to: 1,
      request: laceRequest({ ...lace, detail: false }),
    }),
  ]);
  const moved = {
    ...lace,
    isometry: { offset: 0.3, direction: 0, rotation: 0 },
  };
  expect(laceFlightPieces(moved, rim, false)).toHaveLength(1);
  // Beside the lace's own motion, the whole patch: the motion moves the
  // tiles through any window.
  expect(laceFlightPieces(lace, rim, false, true)).toEqual([
    expect.objectContaining({
      from: 0,
      to: 1,
      request: laceRequest({ ...lace, detail: false }),
    }),
  ]);
});

test("each piece of a garden flight is refined to its own frames, inverted too", () => {
  const garden: GardenStudy = {
    ...structuredClone(defaultGarden),
    detail: true,
  };
  for (const route of [rim, dive, tour]) {
    const pieces = gardenFlightPieces(garden, route, false);
    coversEachFrame(
      route,
      pieces,
      gardenPage,
      gardenScale,
      (c) => gardenRequest({ ...garden, view: c }),
      1,
    );
  }
  // A stretch below √2 is the whole packing, never the manual view's
  // detail, however it is zoomed.
  const zoomed = { ...garden, view: { x: 3000, y: 96, zoom: 26 } };
  expect(pieceFor(gardenFlightPieces(zoomed, rim, false), 0).request).toEqual(
    gardenRequest({ ...garden, view: { x: 0, y: 0, zoom: 1 } }),
  );
  // Without detail the packing is whole: one piece, the static request.
  expect(gardenFlightPieces({ ...garden, detail: false }, rim, false)).toEqual([
    expect.objectContaining({
      from: 0,
      to: 1,
      request: gardenRequest({ ...garden, detail: false }),
    }),
  ]);
  // The inversive view always needs a window: each frame's, at level 0
  // without detail.
  const inverted: GardenStudy = {
    ...garden,
    detail: false,
    inversion: { x: 0, y: 1, radius: 1 },
  };
  const pieces = gardenFlightPieces(inverted, dive, false);
  coversEachFrame(dive, pieces, gardenPage, gardenScale, (c) =>
    gardenRequest({ ...inverted, view: c }),
  );
  for (const q of pieces) expect(q.request.minRadius).toBe(inverted.minRadius);
});

// Links: each workspace's flight fields round-trip, older links hold their
// view, and a flight motion needs its views and takes no animation camera.
test("a lace link carries its flight, and older links hold their view", async () => {
  const { planarStudy, presetStudy } = await import("../web/planar-link");
  const { readStudyLink, writeStudyLink, LinkError } =
    await import("../web/study-link");
  const { presetLace, defaultLaceMotion } = await import("../web/lace/model");
  const ordinary = presetStudy(0);
  const lace = presetLace(0);
  const old = planarStudy({ ...ordinary, lace }).lace!;
  for (const k of ["path", "camera"]) expect(k in old).toBe(false);
  expect(old.motion?.mode).toBeUndefined();
  const flown = {
    ...lace,
    motion: { ...(lace.motion ?? defaultLaceMotion), mode: "path" as const },
    path: dive,
  };
  const beside = { ...lace, camera: "path" as const, path: dive };
  for (const study of [flown, beside]) {
    const decoded = await readStudyLink(
      await writeStudyLink("2d", planarStudy({ ...ordinary, lace: study })),
    );
    expect(planarStudy(decoded.study).lace).toEqual(study);
  }
  const refused = (study: unknown) => {
    try {
      planarStudy({ ...ordinary, lace: study });
    } catch (e) {
      return e instanceof LinkError ? e.field : "other";
    }
    return null;
  };
  const { path: _, ...pathless } = flown;
  expect(refused(pathless)).toBe("lace.path");
  expect(refused({ ...flown, camera: "path" })).toBe("lace.camera");
  expect(refused({ ...beside, camera: "orbit" })).toBe("lace.camera");
  expect(
    refused({
      ...beside,
      path: { ...dive, keys: [{ ...dive.keys[0], leg: 2 }, dive.keys[1]] },
    }),
  ).toBe("lace.path.keys[0].leg");
});

const stars = "Seven-pointed stars receding to the rim";
const glide = "A tile glides to the center and back";
const workspaces = {
  lace: { dialog: "Hyperbolic lace", art: "#lace-artwork" },
  garden: { dialog: "The Apollonian garden", art: "#garden-artwork" },
  shorten: { dialog: "Curves that smooth themselves", art: "#shorten-artwork" },
};
// Opens an example of a workspace, counting the engine requests it makes
// by action.
async function openWorkspace(
  page: Page,
  kind: keyof typeof workspaces,
  title: string,
) {
  await page.addInitScript(() => {
    const counts: Record<string, number> = {};
    (window as any).engineRequests = counts;
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (q: any, ...rest: any[]) {
      if (q?.action) counts[q.action] = (counts[q.action] ?? 0) + 1;
      // Each patch's cutoff, which says how deeply it was refined.
      if (q?.action === "lace")
        ((window as any).laceRadii ??= []).push(q.lace?.minRadius ?? null);
      send.call(this, q, ...rest);
    };
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  await gallery
    .locator(`[data-${kind}-example][data-example-title="${title}"]`)
    .click();
  await gallery.waitFor({ state: "hidden" });
  const d = page.getByRole("dialog", { name: workspaces[kind].dialog });
  await expect(d.locator(workspaces[kind].art)).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 30_000 },
  );
  return d;
}
const openLace = (page: Page, title = stars) =>
  openWorkspace(page, "lace", title);
const requests = (page: Page) =>
  page.evaluate(() => ({ ...(window as any).engineRequests }));
const cameraOf = async (art: Locator) => {
  const [x, y] = (await art.getAttribute("data-pan"))!.split(",").map(Number);
  return { x, y, zoom: Number(await art.getAttribute("data-zoom")) };
};
// Zooms the drawing by its keys, and pans it right by its arrow keys.
async function moveView(art: Locator, zoomIn: number, right = 0) {
  await art.focus();
  for (let i = 0; i < zoomIn; i++) await art.press("+");
  for (let i = 0; i < right; i++) await art.press("ArrowRight");
}
async function seekTo(d: Locator, time: string) {
  await d.getByRole("slider", { name: "Animation progress" }).fill(time);
  await expect(d.locator(".garden-view")).toHaveAttribute(
    "data-motion-time",
    time,
  );
}

test("the lace flies the camera alone through key views, asking the engine for nothing", async ({
  page,
}) => {
  const d = await openLace(page);
  const art = d.locator("#lace-artwork");
  await d.getByLabel("Motion", { exact: true }).selectOption("path");
  // Two views: the opening one, and a closer one panned off center.
  await d.getByRole("button", { name: "+ Add the drawing's view" }).click();
  await expect(d.getByText("Key views need at least two views")).toBeVisible();
  await expect(d.getByRole("button", { name: "Play motion" })).toBeDisabled();
  await moveView(art, 4, 3);
  const close = await cameraOf(art);
  expect(close.zoom).toBeGreaterThan(2);
  await d.getByRole("button", { name: "+ Add the drawing's view" }).click();
  // The manual view goes home; the flight never writes it.
  await d.getByRole("button", { name: "Reset view" }).click();
  await expect(art).toHaveAttribute("data-zoom", "1");
  await d.getByLabel("Duration", { exact: true }).fill("1");
  await d.getByLabel("Repeat", { exact: true }).selectOption("once");
  const before = await requests(page);
  await seekTo(d, "1");
  expect(await cameraOf(art)).toEqual(close);
  await seekTo(d, "0.5");
  // Halfway along a steady leg, log zoom is halfway.
  expect((await cameraOf(art)).zoom).toBeCloseTo(Math.sqrt(close.zoom), 9);
  await seekTo(d, "0");
  expect(await cameraOf(art)).toEqual({ x: 0, y: 0, zoom: 1 });
  // The flight holds the camera: keys and Reset view wait.
  await moveView(art, 2);
  await expect(art).toHaveAttribute("data-zoom", "1");
  await expect(d.getByRole("button", { name: "Reset view" })).toBeDisabled();
  // A seek leaves it paused at 0, to resume.
  await d.getByRole("button", { name: "Resume motion" }).click();
  await expect(d.getByRole("button", { name: "Play motion" })).toBeVisible({
    timeout: 5000,
  });
  // Once played, it holds its last view until Stop.
  expect(await cameraOf(art)).toEqual(close);
  expect(await requests(page)).toEqual(before);
  await d.getByRole("button", { name: "Stop motion" }).click();
  await expect(art).toHaveAttribute("data-zoom", "1");
  // A loop needs the last view to be the first.
  await d.getByLabel("Repeat", { exact: true }).selectOption("loop");
  await d.getByRole("button", { name: "Play motion" }).click();
  await expect(d.getByText(/Loop needs the last key view/)).toBeVisible();
  await d.getByRole("button", { name: "+ Return to view 1" }).click();
  await d.getByRole("button", { name: "Play motion" }).click();
  await expect(d.getByRole("button", { name: "Pause motion" })).toBeVisible();
  await d.getByRole("button", { name: "Stop motion" }).click();
  expect(await requests(page)).toEqual(before);
});

test("with zoom detail, the lace's flight alone draws each view at its own detail", async ({
  page,
}) => {
  const d = await openLace(page);
  const art = d.locator("#lace-artwork");
  const plain = await art.getAttribute("data-tiles");
  await d.getByLabel("Deeper tiles when zoomed in").check();
  await d.getByLabel("Motion", { exact: true }).selectOption("path");
  await d.getByRole("button", { name: "+ Add the drawing's view" }).click();
  await moveView(art, 12, 6);
  const close = await cameraOf(art);
  await d.getByRole("button", { name: "+ Add the drawing's view" }).click();
  await d.getByRole("button", { name: "Reset view" }).click();
  await d.getByLabel("Repeat", { exact: true }).selectOption("once");
  await expect(art).toHaveAttribute("aria-busy", "false");
  const before = await requests(page);
  await seekTo(d, "1");
  await expect(art).toHaveAttribute("aria-busy", "false");
  expect(await cameraOf(art)).toEqual(close);
  // The close view's piece is refined as deeply as that view on its own.
  const radii: (number | null)[] = await page.evaluate(
    () => (window as any).laceRadii,
  );
  const own = laceRequest({ ...defaultLace, detail: true, view: close });
  expect(own.minRadius).toBeDefined();
  expect(radii).toContain(own.minRadius);
  const deep = await art.getAttribute("data-tiles");
  expect(deep).not.toBe(plain);
  // The opening view, at 1×, is the plain patch.
  await seekTo(d, "0");
  await expect(art).toHaveAttribute("aria-busy", "false");
  await expect(art).toHaveAttribute("data-tiles", plain!);
  // The same time draws the same piece again.
  await seekTo(d, "1");
  await expect(art).toHaveAttribute("aria-busy", "false");
  await expect(art).toHaveAttribute("data-tiles", deep!);
  expect((await requests(page)).lace - (before.lace ?? 0)).toBeGreaterThan(1);
  // Stop returns to the manual view.
  await d.getByRole("button", { name: "Stop motion" }).click();
  expect(await cameraOf(art)).toEqual({ x: 0, y: 0, zoom: 1 });
});

test("beside the lace's own motion, a flight with zoom detail draws the whole patch, which the motion moves", async ({
  page,
}) => {
  const d = await openLace(page, glide);
  const art = d.locator("#lace-artwork");
  const plain = await art.getAttribute("data-tiles");
  await d.getByLabel("Deeper tiles when zoomed in").check();
  await d.getByLabel("Animation camera", { exact: true }).selectOption("path");
  await moveView(art, 3);
  await d.getByRole("button", { name: "+ Add the drawing's view" }).click();
  await moveView(art, 4, 4);
  const close = await cameraOf(art);
  await d.getByRole("button", { name: "+ Add the drawing's view" }).click();
  await expect(art).toHaveAttribute("aria-busy", "false");
  // The manual view has its own detail.
  expect(await art.getAttribute("data-tiles")).not.toBe(plain);
  await d.getByLabel("Repeat", { exact: true }).selectOption("once");
  const before = await requests(page);
  await seekTo(d, "0.5");
  await expect(art).toHaveAttribute("aria-busy", "false");
  // The motion moves tiles through any window, so the flight draws the
  // whole patch, not the manual view's window.
  await expect(art).toHaveAttribute("data-tiles", plain!);
  await seekTo(d, "1");
  await expect(art).toHaveAttribute("aria-busy", "false");
  expect(await cameraOf(art)).toEqual(close);
  await seekTo(d, "0.25");
  await expect(art).toHaveAttribute("aria-busy", "false");
  await expect(art).toHaveAttribute("data-tiles", plain!);
  const after = await requests(page);
  // The whole patch, asked for once, and the motion's frames from it.
  expect((after.lace ?? 0) - (before.lace ?? 0)).toBe(1);
  expect((after.laceFrame ?? 0) - (before.laceFrame ?? 0)).toBeGreaterThan(0);
  // Stop returns to the manual view, which is the second key's.
  await d.getByRole("button", { name: "Stop motion" }).click();
  expect(await cameraOf(art)).toEqual(close);
});

// A smooth route that returns to its first view: a loop passes its seam
// smoothly, which reshapes the legs at both ends, so its pieces differ.
const seam: PlanarPath = { ...rim, style: "smooth" };
for (const kind of ["lace", "garden"] as const)
  test(`changing Repeat to or from Loop while a ${kind} flight with detail is held draws each time from the new route's pieces`, async ({
    page,
  }) => {
    const { planarStudy, presetStudy } = await import("../web/planar-link");
    const { writeStudyLink } = await import("../web/study-link");
    const { presetLace, defaultLaceMotion } = await import("../web/lace/model");
    const { presetGarden } = await import("../web/garden/model");
    const lace = presetLace(0);
    const study =
      kind === "lace"
        ? {
            lace: {
              ...lace,
              detail: true,
              motion: {
                ...(lace.motion ?? defaultLaceMotion),
                mode: "path" as const,
                repeat: "once" as const,
                duration: 1,
              },
              path: seam,
            },
          }
        : {
            garden: {
              ...presetGarden(0),
              detail: true,
              motion: "path" as const,
              reveal: { duration: 1, repeat: "once" as const },
              path: seam,
            },
          };
    await page.goto(
      `/#s=${await writeStudyLink("2d", planarStudy({ ...presetStudy(0), ...study }))}`,
    );
    const d = page.getByRole("dialog", { name: workspaces[kind].dialog });
    const art = d.locator(workspaces[kind].art);
    const stop = d.getByRole("button", { name: /^Stop (motion|flight)$/ });
    await expect(art).toHaveAttribute("aria-busy", "false", {
      timeout: 30_000,
    });
    // The camera and what is drawn at a time.
    const drawnAt = async (time: string) => {
      await seekTo(d, time);
      await expect(art).toHaveAttribute("aria-busy", "false");
      return {
        camera: await cameraOf(art),
        drawn: await art.evaluate(
          (svg) =>
            svg.getAttribute("data-tiles") ??
            String(svg.querySelectorAll("circle, path").length),
        ),
      };
    };
    for (const [from, to] of [
      ["once", "loop"],
      ["loop", "back-and-forth"],
    ]) {
      await d.getByLabel("Repeat", { exact: true }).selectOption(from);
      // Held part way along, then the route's seam changes.
      await drawnAt("0.92");
      await d.getByLabel("Repeat", { exact: true }).selectOption(to);
      const held = await drawnAt("0.1");
      // The same time from a fresh flight on the new route.
      await stop.click();
      await drawnAt("0.5");
      expect(await drawnAt("0.1")).toEqual(held);
      await stop.click();
    }
  });

// A flight cannot fly until it has its views; scrubbing it meanwhile keeps
// the manual view, in every workspace, with and without detail.
for (const [kind, title, detail] of [
  ["lace", stars, "Deeper tiles when zoomed in"],
  [
    "garden",
    "A rose window made only of circles",
    "Finer circles when zoomed in",
  ],
  ["shorten", "A flower remembering a circle", undefined],
] as const)
  test(`scrubbing a ${kind} flight that has too few views keeps the manual view`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const d = await openWorkspace(page, kind, title);
    const art = d.locator(workspaces[kind].art);
    const slider = d.getByRole("slider", { name: "Animation progress" });
    const stop = d.getByRole("button", { name: /^Stop (motion|flight)$/ });
    // Scrubs to a time, which holds the flight, and Stops.
    const scrubbed = async (time: string) => {
      await slider.fill(time);
      await expect(stop).toBeEnabled();
      await expect(art).toHaveAttribute("aria-busy", "false");
      const camera = await cameraOf(art);
      await stop.click();
      return camera;
    };
    await moveView(art, 2);
    const manual = await cameraOf(art);
    await d.getByLabel("Motion", { exact: true }).selectOption("path");
    await expect(
      d.getByText("Key views need at least two views"),
    ).toBeVisible();
    expect(await scrubbed("0.5")).toEqual(manual);
    if (detail) {
      await d.getByLabel(detail).check();
      await expect(art).toHaveAttribute("aria-busy", "false");
      expect(await scrubbed("0.5")).toEqual(manual);
    }
    // One view is still too few to fly.
    await d.getByRole("button", { name: "+ Add the drawing's view" }).click();
    await moveView(art, 2);
    const moved = await cameraOf(art);
    expect(await scrubbed("0.25")).toEqual(moved);
    expect(errors).toEqual([]);
  });

const rose = "A rose window made only of circles";
// The drawing's shapes, which a flight over a frozen packing never changes.
const shapes = (art: Locator) =>
  art.evaluate((svg) => svg.querySelectorAll("circle, path").length);

test("the garden flies the camera alone over the whole packing, asking the engine for nothing", async ({
  page,
}) => {
  const d = await openWorkspace(page, "garden", rose);
  const art = d.locator("#garden-artwork");
  const whole = await shapes(art);
  await d.getByLabel("Motion", { exact: true }).selectOption("path");
  // A flight replaces the reveal: no animation camera beside it.
  await expect(d.getByLabel("Animation camera", { exact: true })).toHaveCount(
    0,
  );
  await d.getByRole("button", { name: "+ Add the drawing's view" }).click();
  await moveView(art, 5, 2);
  const close = await cameraOf(art);
  await d.getByRole("button", { name: "+ Add the drawing's view" }).click();
  await d.getByRole("button", { name: "Reset view" }).click();
  await d.getByLabel("Flight duration", { exact: true }).fill("1");
  await d.getByLabel("Repeat", { exact: true }).selectOption("once");
  const before = await requests(page);
  await seekTo(d, "1");
  expect(await cameraOf(art)).toEqual(close);
  // Every circle at every time: the flight reveals nothing.
  await expect(art).not.toHaveAttribute("data-count");
  expect(await shapes(art)).toBe(whole);
  await seekTo(d, "0.5");
  expect((await cameraOf(art)).zoom).toBeCloseTo(Math.sqrt(close.zoom), 9);
  await expect(d.locator(".garden-reveal-status")).toContainText(
    "View 1 → View 2",
  );
  await d.getByRole("button", { name: "Stop flight" }).click();
  expect(await cameraOf(art)).toEqual({ x: 0, y: 0, zoom: 1 });
  expect(await requests(page)).toEqual(before);
});

test("with finer circles, the garden's flight alone draws its close view from its own piece", async ({
  page,
}) => {
  const d = await openWorkspace(page, "garden", rose);
  const art = d.locator("#garden-artwork");
  const whole = await shapes(art);
  await d.getByLabel("Finer circles when zoomed in").check();
  await d.getByLabel("Motion", { exact: true }).selectOption("path");
  await d.getByRole("button", { name: "+ Add the drawing's view" }).click();
  await moveView(art, 10, 2);
  const close = await cameraOf(art);
  await d.getByRole("button", { name: "+ Add the drawing's view" }).click();
  await d.getByRole("button", { name: "Reset view" }).click();
  await d.getByLabel("Repeat", { exact: true }).selectOption("once");
  await expect(art).toHaveAttribute("aria-busy", "false");
  const before = await requests(page);
  await seekTo(d, "1");
  await expect(art).toHaveAttribute("aria-busy", "false");
  expect(await cameraOf(art)).toEqual(close);
  // The close view's own circles, not the whole packing enlarged.
  const deep = await shapes(art);
  expect(deep).not.toBe(whole);
  await seekTo(d, "0");
  await expect(art).toHaveAttribute("aria-busy", "false");
  expect(await shapes(art)).toBe(whole);
  await seekTo(d, "1");
  await expect(art).toHaveAttribute("aria-busy", "false");
  expect(await shapes(art)).toBe(deep);
  const after = await requests(page);
  expect((after.garden ?? 0) - (before.garden ?? 0)).toBeGreaterThan(0);
});

test("beside the garden's glide, a flight draws each frame from its inverted piece, and the glide moves it", async ({
  page,
}) => {
  const d = await openWorkspace(page, "garden", rose);
  const art = d.locator("#garden-artwork");
  await d.getByRole("checkbox", { name: "Invert in a circle" }).check();
  await expect(art).toHaveAttribute("aria-busy", "false");
  await d.getByLabel("Motion", { exact: true }).selectOption("glide");
  await d.getByLabel("Animation camera", { exact: true }).selectOption("path");
  await d.getByRole("button", { name: "+ Add the drawing's view" }).click();
  await moveView(art, 3, 3);
  const close = await cameraOf(art);
  await d.getByRole("button", { name: "+ Add the drawing's view" }).click();
  await d.getByLabel("Repeat", { exact: true }).selectOption("once");
  await expect(art).toHaveAttribute("aria-busy", "false");
  const before = await requests(page);
  await seekTo(d, "0.5");
  await expect(art).toHaveAttribute("aria-busy", "false");
  const drawn = await shapes(art);
  await seekTo(d, "1");
  expect(await cameraOf(art)).toEqual(close);
  // The same time draws the same frame again.
  await seekTo(d, "0.5");
  await expect(art).toHaveAttribute("aria-busy", "false");
  expect(await shapes(art)).toBe(drawn);
  const after = await requests(page);
  // The pieces under the inversive view, each asked for once.
  expect((after.garden ?? 0) - (before.garden ?? 0)).toBeGreaterThan(0);
  expect((after.gardenFrame ?? 0) - (before.gardenFrame ?? 0)).toBeGreaterThan(
    0,
  );
  // Turning the view off keeps a flight, but a glide needs the view.
  await d.getByRole("button", { name: "Stop glide" }).click();
  await d.getByLabel("Motion", { exact: true }).selectOption("path");
  await d.getByRole("checkbox", { name: "Invert in a circle" }).uncheck();
  await expect(d.getByLabel("Motion", { exact: true })).toHaveValue("path");
});

test("a garden link carries its flight, and older links hold their view", async () => {
  const { planarStudy, presetStudy } = await import("../web/planar-link");
  const { readStudyLink, writeStudyLink, LinkError } =
    await import("../web/study-link");
  const { presetGarden } = await import("../web/garden/model");
  const ordinary = presetStudy(0);
  const garden = presetGarden(0);
  const old = planarStudy({ ...ordinary, garden }).garden!;
  for (const k of ["path", "camera", "motion"]) expect(k in old).toBe(false);
  const flown = { ...garden, motion: "path" as const, path: dive };
  const beside = { ...garden, camera: "path" as const, path: dive };
  for (const study of [flown, beside]) {
    const decoded = await readStudyLink(
      await writeStudyLink("2d", planarStudy({ ...ordinary, garden: study })),
    );
    expect(planarStudy(decoded.study).garden).toEqual(study);
  }
  const refused = (study: unknown) => {
    try {
      planarStudy({ ...ordinary, garden: study });
    } catch (e) {
      return e instanceof LinkError ? e.field : "other";
    }
    return null;
  };
  const { path: _, ...pathless } = flown;
  expect(refused(pathless)).toBe("garden.path");
  expect(refused({ ...flown, camera: "path" })).toBe("garden.camera");
});

const flower = "A flower remembering a circle";

test("curve shortening flies the camera alone over the whole nest, asking the engine for nothing", async ({
  page,
}) => {
  const d = await openWorkspace(page, "shorten", flower);
  const art = d.locator("#shorten-artwork");
  await d.getByLabel("Motion", { exact: true }).selectOption("path");
  // Pacing times the flow, which a flight alone leaves still.
  await expect(d.getByLabel("Pacing", { exact: true })).toHaveCount(0);
  await d.getByRole("button", { name: "+ Add the drawing's view" }).click();
  await moveView(art, 4, 2);
  const close = await cameraOf(art);
  await d.getByRole("button", { name: "+ Add the drawing's view" }).click();
  await d.getByRole("button", { name: "Reset view" }).click();
  await d.getByLabel("Duration", { exact: true }).fill("1");
  const before = await requests(page);
  await seekTo(d, "1");
  expect(await cameraOf(art)).toEqual(close);
  // No moving loop: the nest holds.
  await expect(art).not.toHaveAttribute("data-time");
  await seekTo(d, "0.5");
  expect((await cameraOf(art)).zoom).toBeCloseTo(Math.sqrt(close.zoom), 9);
  await d.getByRole("button", { name: "Resume motion" }).click();
  await expect(d.getByRole("button", { name: "Play motion" })).toBeVisible({
    timeout: 5000,
  });
  expect(await cameraOf(art)).toEqual(close);
  await d.getByRole("button", { name: "Stop motion" }).click();
  expect(await cameraOf(art)).toEqual({ x: 0, y: 0, zoom: 1 });
  expect(await requests(page)).toEqual(before);
  // A loop needs the last view to be the first; Return to view 1 offers it.
  await d.getByLabel("Repeat", { exact: true }).selectOption("loop");
  await expect(d.getByText(/Loop needs the last key view/)).toBeVisible();
  await d.getByRole("button", { name: "+ Return to view 1" }).click();
  await expect(d.getByRole("button", { name: "Play motion" })).toBeEnabled();
});

test("beside curve shortening's flow, the camera flies at the flow's progress, and physical time is the flow's own", async ({
  page,
}) => {
  const d = await openWorkspace(page, "shorten", flower);
  const art = d.locator("#shorten-artwork");
  await d.getByLabel("Animation camera", { exact: true }).selectOption("path");
  await d.getByRole("button", { name: "+ Add the drawing's view" }).click();
  await moveView(art, 3, 2);
  const close = await cameraOf(art);
  await d.getByRole("button", { name: "+ Add the drawing's view" }).click();
  await d.getByRole("button", { name: "Reset view" }).click();
  await seekTo(d, "0.5");
  const flownTime = await art.getAttribute("data-time");
  expect((await cameraOf(art)).zoom).toBeCloseTo(Math.sqrt(close.zoom), 9);
  await seekTo(d, "1");
  expect(await cameraOf(art)).toEqual(close);
  // The same time without the flight shows the same loop.
  await d.getByRole("button", { name: "Stop motion" }).click();
  await d.getByLabel("Animation camera", { exact: true }).selectOption("hold");
  await seekTo(d, "0.5");
  await expect(art).toHaveAttribute("data-time", flownTime!);
  expect(await cameraOf(art)).toEqual({ x: 0, y: 0, zoom: 1 });
});

test("a curve-shortening link carries its flight, and older links hold their view", async () => {
  const { planarStudy, presetStudy } = await import("../web/planar-link");
  const { readStudyLink, writeStudyLink, LinkError } =
    await import("../web/study-link");
  const { presetShorten, defaultShortenMotion } =
    await import("../web/shorten/model");
  const ordinary = presetStudy(0);
  const shorten = presetShorten(0);
  const old = planarStudy({ ...ordinary, shorten }).shorten!;
  for (const k of ["path", "camera"]) expect(k in old).toBe(false);
  const flown = {
    ...shorten,
    motion: { ...defaultShortenMotion, mode: "path" as const },
    path: dive,
  };
  const beside = { ...shorten, camera: "path" as const, path: dive };
  for (const study of [flown, beside]) {
    const decoded = await readStudyLink(
      await writeStudyLink("2d", planarStudy({ ...ordinary, shorten: study })),
    );
    expect(planarStudy(decoded.study).shorten).toEqual(study);
  }
  const refused = (study: unknown) => {
    try {
      planarStudy({ ...ordinary, shorten: study });
    } catch (e) {
      return e instanceof LinkError ? e.field : "other";
    }
    return null;
  };
  const { path: _, ...pathless } = flown;
  expect(refused(pathless)).toBe("shorten.path");
  expect(refused({ ...flown, camera: "path" })).toBe("shorten.camera");
});

// The live drawing rasterized from its vector markup at a target size.
const raster = (art: Locator, width: number, height: number) =>
  art.evaluate(
    async (live, [width, height]) => {
      const svg = live.cloneNode(true) as SVGSVGElement;
      svg.setAttribute("width", String(width));
      svg.setAttribute("height", String(height));
      const url = URL.createObjectURL(
        new Blob([new XMLSerializer().serializeToString(svg)], {
          type: "image/svg+xml",
        }),
      );
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        const c = document.createElement("canvas");
        c.width = width;
        c.height = height;
        c.getContext("2d")!.drawImage(image, 0, 0);
        return Array.from(
          c.getContext("2d")!.getImageData(0, 0, width, height).data,
        );
      } finally {
        URL.revokeObjectURL(url);
      }
    },
    [width, height],
  );
// Exports a 1.4 s MP4 at 15 fps and half size, played once: 21 frames at
// times i/20, and checks the first, middle and last against seeks.
async function movieMatchesSeeks(
  page: Page,
  d: Locator,
  art: Locator,
  settings: string,
  // The ink H.264 may soften away from a frame's own seek: the lace's
  // hairlines lose up to 0.2 of it in predicted frames (lace-motion.spec.ts),
  // the garden's circles almost none.
  residue: number,
) {
  const references = new Map<string, number[]>();
  // Seeking backward, since a slider at 0 cannot be moved to 0.
  for (const t of ["1", "0.95", "0.55", "0.5", "0.05", "0"]) {
    await seekTo(d, t);
    await expect(art).toHaveAttribute("aria-busy", "false");
    references.set(t, await raster(art, 500, 380));
  }
  const panel = d.locator(settings);
  if (!(await panel.evaluate((e) => (e as HTMLDetailsElement).open)))
    await panel.locator("summary").click();
  await d.getByLabel("Export format", { exact: true }).selectOption("mp4");
  await d.getByRole("slider", { name: "Export resolution" }).fill("0.5");
  await d.getByLabel("Export frame rate", { exact: true }).selectOption("15");
  const download = page.waitForEvent("download");
  await d.getByRole("button", { name: /^Export MP4 video/ }).click();
  const path = (await (await download).path())!;
  const bytes = await readFile(path);
  const timing = probe(path);
  if (timing) expect([timing.width, timing.height]).toEqual([500, 380]);
  expect((await decodeVideo(page, bytes)).duration).toBeCloseTo(1.4, 3);
  // Each checked frame is nearer its own time's seek than its neighbors'.
  for (const [frame, own, other] of [
    [0, "0", "0.05"],
    [10, "0.5", "0.55"],
    [20, "1", "0.95"],
  ] as const) {
    const near = frameDifference(path, 500, 380, frame, references.get(own)!);
    if (!near) continue;
    const far = frameDifference(path, 500, 380, frame, references.get(other)!)!;
    expect(near.meanDifference).toBeLessThan(6);
    expect(near.unmatchedInk).toBeLessThan(residue);
    expect(far.unmatchedInk).toBeGreaterThan(near.unmatchedInk + 0.1);
  }
  return bytes;
}

test("a lace movie flown beside its motion with detail matches the seeks frame for frame", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const d = await openLace(page, glide);
  const art = d.locator("#lace-artwork");
  await d.getByLabel("Deeper tiles when zoomed in").check();
  await d.getByLabel("Animation camera", { exact: true }).selectOption("path");
  await moveView(art, 3);
  await d.getByRole("button", { name: "+ Add the drawing's view" }).click();
  await moveView(art, 3, 4);
  await d.getByRole("button", { name: "+ Add the drawing's view" }).click();
  await expect(art).toHaveAttribute("aria-busy", "false");
  await d.getByLabel("Duration", { exact: true }).fill("1.4");
  await d.getByLabel("Repeat", { exact: true }).selectOption("once");
  const before = await requests(page);
  // The whole patch's hairlines toward the rim soften in predicted frames
  // (measured up to 0.27 of the ink), while a neighbor's seek differs by
  // 0.51–0.80 of it.
  const bytes = await movieMatchesSeeks(
    page,
    d,
    art,
    "#lace-export-settings",
    0.35,
  );
  // Beside the motion, the whole patch: once for the seeks, and once on
  // the movie's own worker, which an edit during the export cannot close.
  expect((await requests(page)).lace - before.lace).toBe(2);
  expect(bytes.includes(Buffer.from('"camera":"path"'))).toBe(true);
});

test("a lace movie flown alone with detail draws each frame from its piece, as the seeks do", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const d = await openLace(page);
  const art = d.locator("#lace-artwork");
  await d.getByLabel("Deeper tiles when zoomed in").check();
  await d.getByLabel("Motion", { exact: true }).selectOption("path");
  await d.getByRole("button", { name: "+ Add the drawing's view" }).click();
  await moveView(art, 8, 3);
  await d.getByRole("button", { name: "+ Add the drawing's view" }).click();
  await d.getByLabel("Duration", { exact: true }).fill("1.4");
  await d.getByLabel("Repeat", { exact: true }).selectOption("once");
  const before = await requests(page);
  // Refined hairlines toward the rim soften further in predicted frames
  // (measured 0.11–0.27 of the ink), while a neighbor's seek differs by
  // 0.53–0.60 of it.
  await movieMatchesSeeks(page, d, art, "#lace-export-settings", 0.35);
  // The pieces, for the seeks and again on the movie's own worker.
  expect((await requests(page)).lace - (before.lace ?? 0)).toBeGreaterThan(2);
});

test("a garden movie flown alone matches the seeks frame for frame", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const d = await openWorkspace(page, "garden", rose);
  const art = d.locator("#garden-artwork");
  await d.getByLabel("Motion", { exact: true }).selectOption("path");
  await d.getByRole("button", { name: "+ Add the drawing's view" }).click();
  await moveView(art, 6, 3);
  await d.getByRole("button", { name: "+ Add the drawing's view" }).click();
  await d.getByLabel("Flight duration", { exact: true }).fill("1.4");
  await d.getByLabel("Repeat", { exact: true }).selectOption("once");
  const before = await requests(page);
  // A reveal's first frame would miss most of the circles.
  await movieMatchesSeeks(page, d, art, "#garden-export-settings", 0.02);
  expect(await requests(page)).toEqual(before);
});
