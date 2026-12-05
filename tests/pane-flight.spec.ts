import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { decodeVideo, frameDifference, probe as probeVideo } from "./video";
import { fitDialog, leafFit } from "./fourier-fit-checks";
import {
  flies,
  paneCamera,
  paneFlight,
  paneKey,
  pairedFlightError,
  refitKeys,
  type PairedPath,
} from "../web/pane-flight";

// Key-view flights over paired, independently framed panes: each key holds
// both panes, each pane flies about its own frame, and a locked pane holds.

type Pane = "source" | "image";
const frames = {
  source: { cx: 0, cy: 0, scale: 200 },
  // The image's framing differs in center and scale, as a map's does.
  image: { cx: 3, cy: -1, scale: 25 },
};
const path = (panes?: Pane): PairedPath<Pane> => ({
  style: "steady",
  keys: [
    {
      name: "Whole",
      source: { x: 0, y: 0, zoom: 1 },
      image: { x: 3, y: -1, zoom: 1 },
    },
    {
      name: "Close",
      source: { x: 1, y: 0.5, zoom: 4 },
      image: { x: 5, y: 2, zoom: 0.5 },
      leg: 3,
    },
  ],
  ...(panes && { panes }),
});

test("a pane key is the point at the pane's middle and its zoom about the pane's own frame", () => {
  // The page's middle shows frame.cx − x/(scale·zoom), frame.cy + y/(…).
  const camera = { x: -400, y: 200, zoom: 2 };
  const key = paneKey(camera, frames.source);
  expect(key).toEqual({ x: 1, y: 0.5, zoom: 2 });
  expect(paneCamera(key, frames.source)).toEqual(camera);
  // The same plane point in the image's frame takes another offset.
  expect(paneCamera({ x: 3, y: -1, zoom: 3 }, frames.image)).toEqual({
    x: -0,
    y: 0,
    zoom: 3,
  });
});

test("each pane flies its own keys about its own frame, exactly at each key", () => {
  const p = path();
  for (const pane of ["source", "image"] as const) {
    expect(paneFlight(p, pane, frames[pane], 0)).toEqual(
      paneCamera(p.keys[0][pane], frames[pane]),
    );
    expect(paneFlight(p, pane, frames[pane], 1)).toEqual(
      paneCamera(p.keys[1][pane], frames[pane]),
    );
  }
  // Halfway along a steady leg, log zoom is halfway: the source zooms in
  // (1 → 4 gives 2) while the image zooms out (1 → 0.5 gives √½).
  const source = paneFlight(p, "source", frames.source, 0.5);
  const image = paneFlight(p, "image", frames.image, 0.5);
  expect(source.zoom).toBeCloseTo(2, 12);
  expect(image.zoom).toBeCloseTo(Math.SQRT1_2, 12);
  // The framed point comes straight toward the middle: it stays on the
  // segment between the two keys' points in each pane.
  for (const [pane, cam] of [
    ["source", source],
    ["image", image],
  ] as const) {
    const at = paneKey(cam, frames[pane]);
    const [a, b] = [p.keys[0][pane], p.keys[1][pane]];
    const t = (at.x - a.x) / (b.x - a.x);
    expect(t).toBeGreaterThan(0);
    expect(t).toBeLessThan(1);
    expect(at.y).toBeCloseTo(a.y + (b.y - a.y) * t, 12);
  }
});

test("a locked pane is the only one that flies", () => {
  expect(flies(path(), "source")).toBe(true);
  expect(flies(path(), "image")).toBe(true);
  expect(flies(path("image"), "source")).toBe(false);
  expect(flies(path("image"), "image")).toBe(true);
});

test("refitting a pane keeps its recorded views where they were in the plane", () => {
  const p = path();
  const wider = { cx: 10, cy: 10, scale: 50 };
  const keys = refitKeys(p.keys, "source", frames.source, wider);
  keys.forEach((key, k) => {
    // The same point at the middle, drawn at the same page scale.
    expect(key.source.x).toBe(p.keys[k].source.x);
    expect(key.source.y).toBe(p.keys[k].source.y);
    expect(key.source.zoom * wider.scale).toBeCloseTo(
      p.keys[k].source.zoom * frames.source.scale,
      9,
    );
    // The other pane and the view's own fields are untouched.
    expect(key.image).toEqual(p.keys[k].image);
    expect(key.name).toBe(p.keys[k].name);
    expect(key.leg).toBe(p.keys[k].leg);
  });
});

test("a paired path names the view and pane that leave the zoom limits", () => {
  const check = (q: PairedPath<Pane>) =>
    pairedFlightError(q, ["source", "image"], [0.1, 100], {
      source: "source plane",
      image: "image plane",
    });
  expect(check(path())).toBeNull();
  expect(check({ ...path(), keys: path().keys.slice(0, 1) })).toEqual({
    field: "Key views",
    message: "need at least two views to fly between.",
  });
  const deep = path();
  deep.keys[1].image.zoom = 200;
  expect(check(deep)).toEqual({
    field: "View 2",
    message: "zooms the image plane past 100×, its limit.",
  });
  const far = path();
  far.keys[0].source.x = Number.NaN;
  expect(check(far)).toEqual({
    field: "View 1",
    message: "is outside the source plane's limits.",
  });
  // A locked path checks only the pane it flies.
  expect(
    pairedFlightError({ ...deep, panes: "source" }, ["source"], [0.1, 100], {
      source: "source plane",
      image: "image plane",
    }),
  ).toBeNull();
});

// The complex loom, through its workspace.

async function settled(page: Page) {
  await expect(
    page.locator(
      ".app:visible .plot-wrap[aria-busy], .app:visible .spatial-stage",
    ),
  ).toHaveAttribute("aria-busy", "false");
}
async function openLoom(page: Page, title = "Circles opening into a rosette") {
  await page.addInitScript(() => {
    (window as any).loomRequests = 0;
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (q: any, ...rest: any[]) {
      if (q?.action === "loom") (window as any).loomRequests++;
      send.call(this, q, ...rest);
    };
  });
  await page.goto("/");
  await settled(page);
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  await gallery
    .locator(`[data-loom-example][data-example-title="${title}"]`)
    .click();
  await gallery.waitFor({ state: "hidden" });
  const d = page.getByRole("dialog", { name: "The complex loom" });
  await expect(d.locator(".loom-panes")).toHaveAttribute("aria-busy", "false");
  return d;
}
const loomRequests = (page: Page) =>
  page.evaluate(() => (window as any).loomRequests as number);
const pane = (d: Locator, name: Pane) =>
  d.locator(".loom-panes > section").nth(name === "source" ? 0 : 1);
const camera = async (d: Locator, name: Pane) =>
  JSON.parse((await pane(d, name).getAttribute("data-camera"))!);
const framing = async (d: Locator, name: Pane) =>
  JSON.parse((await pane(d, name).getAttribute("data-framing"))!);
const button = (d: Locator, name: string) =>
  d.getByRole("button", { name, exact: true });
// Two views: the panes as they open, then the source zoomed in and moved
// and the image zoomed out, which their independent framings scale
// differently. Returns each view's cameras.
async function recordTwoViews(d: Locator) {
  const views = [];
  await button(d, "+ Add the drawing's view").click();
  views.push({
    source: await camera(d, "source"),
    image: await camera(d, "image"),
  });
  await d.locator('[data-pane="source"]').press("+");
  await d.locator('[data-pane="source"]').press("+");
  await d.locator('[data-pane="source"]').press("ArrowRight");
  await d.locator('[data-pane="image"]').press("-");
  await button(d, "+ Add the drawing's view").click();
  views.push({
    source: await camera(d, "source"),
    image: await camera(d, "image"),
  });
  // Home leaves the manual views apart from both.
  await d.locator('[data-pane="source"]').press("Home");
  await d.locator('[data-pane="image"]').press("Home");
  return views;
}
const close = (
  a: { x: number; y: number; zoom: number },
  b: { x: number; y: number; zoom: number },
) => {
  expect(a.x).toBeCloseTo(b.x, 6);
  expect(a.y).toBeCloseTo(b.y, 6);
  expect(a.zoom).toBeCloseTo(b.zoom, 9);
};

test("a loom flight flies both panes over the stationary drawing, asks nothing of the engine, and Stop restores the manual views", async ({
  page,
}) => {
  const d = await openLoom(page);
  await d.getByLabel("Motion", { exact: true }).selectOption("path");
  await expect(d.getByLabel("Animation camera", { exact: true })).toHaveCount(
    0,
  );
  // Too few views: Play waits and says why.
  await expect(button(d, "Play flight")).toBeDisabled();
  await expect(d.locator(".field-error")).toContainText(
    "Key views need at least two views to fly between.",
  );
  const views = await recordTwoViews(d);
  expect(views[1].source.zoom).toBeCloseTo(1.44, 12);
  expect(views[1].image.zoom).toBeCloseTo(1 / 1.2, 12);
  await d.getByLabel("Flight duration", { exact: true }).fill("0.6");
  const marker = await d
    .locator(".loom-correspondence")
    .getAttribute("data-parameter");
  const geometry = await d
    .locator('[data-pane="image"] [data-member="0"]')
    .getAttribute("d");
  const before = await loomRequests(page);
  await button(d, "Play flight").click();
  await expect(button(d, "Play flight")).toBeVisible();
  // At the end, each pane stands at the last view, exactly as recorded.
  close(await camera(d, "source"), views[1].source);
  close(await camera(d, "image"), views[1].image);
  expect(await loomRequests(page)).toBe(before);
  expect(
    await d.locator(".loom-correspondence").getAttribute("data-parameter"),
  ).toBe(marker);
  // A flown pane's own view, gestures and Fit wait for Stop.
  await expect(button(d, "Fit source")).toBeDisabled();
  await d.locator('[data-pane="image"]').press("+");
  close(await camera(d, "image"), views[1].image);
  // Seeking back to the start shows the first view.
  await d.getByLabel("Flight progress", { exact: true }).fill("0");
  close(await camera(d, "source"), views[0].source);
  close(await camera(d, "image"), views[0].image);
  await d.getByLabel("Flight progress", { exact: true }).fill("0.5");
  const middle = await camera(d, "source");
  expect(middle.zoom).toBeCloseTo(1.2, 9);
  expect(await loomRequests(page)).toBe(before);
  await button(d, "Stop flight").click();
  // Stop returns the flight to its start, ready to play again.
  await expect(d.getByLabel("Flight progress", { exact: true })).toHaveValue(
    "0",
  );
  expect(await camera(d, "source")).toEqual({ x: 0, y: 0, zoom: 1 });
  expect(await camera(d, "image")).toEqual({ x: 0, y: 0, zoom: 1 });
  // The drawing is the one the flight began over.
  expect(
    await d.locator('[data-pane="image"] [data-member="0"]').getAttribute("d"),
  ).toBe(geometry);
  await expect(button(d, "Fit source")).toBeEnabled();
});

test("a loom flight can fly one pane, keeps recorded views through Fit, and reorders and edits its views", async ({
  page,
}) => {
  const d = await openLoom(page);
  await d.getByLabel("Motion", { exact: true }).selectOption("path");
  const views = await recordTwoViews(d);
  // The image alone flies; the source keeps its manual view and gestures.
  await d.getByLabel("Panes", { exact: true }).selectOption("image");
  await d.locator('[data-pane="source"]').press("ArrowDown");
  const held = await camera(d, "source");
  await d.getByLabel("Flight duration", { exact: true }).fill("0.3");
  await button(d, "Play flight").click();
  await expect(button(d, "Play flight")).toBeVisible();
  expect(await camera(d, "source")).toEqual(held);
  close(await camera(d, "image"), views[1].image);
  await expect(button(d, "Fit source")).toBeEnabled();
  await expect(button(d, "Fit image")).toBeDisabled();
  await d.locator('[data-pane="source"]').press("ArrowDown");
  expect((await camera(d, "source")).y).toBe(held.y + 25);
  await button(d, "Stop flight").click();
  // Show sets only the panes that fly.
  const source = await camera(d, "source");
  await button(d, "Show view 2").click();
  expect(await camera(d, "source")).toEqual(source);
  close(await camera(d, "image"), views[1].image);
  // Fit reframes the image; the recorded views stay where they were in the
  // plane, so showing one draws the same place at the same page scale.
  const { paneKey } = await import("../web/pane-flight");
  const was = paneKey(views[1].image, await framing(d, "image"));
  const oldScale = (await framing(d, "image")).scale;
  await d.locator('[data-pane="image"]').press("+");
  await d.locator('[data-pane="image"]').press("ArrowLeft");
  await button(d, "Fit image").click();
  await button(d, "Show view 2").click();
  const after = await framing(d, "image");
  const now = paneKey(await camera(d, "image"), after);
  expect(now.x).toBeCloseTo(was.x, 9);
  expect(now.y).toBeCloseTo(was.y, 9);
  expect(now.zoom * after.scale).toBeCloseTo(was.zoom * oldScale, 6);
  // Reorder: the second view becomes the first and loses its leg time.
  await d.getByLabel("View 2 leg time", { exact: true }).fill("2");
  await d.getByLabel("View 2 name", { exact: true }).fill("Close");
  await button(d, "Move view 2 up").click();
  await expect(d.getByLabel("View 1 name", { exact: true })).toHaveValue(
    "Close",
  );
  await expect(d.getByLabel("View 2 leg time", { exact: true })).toHaveValue(
    "1",
  );
  // A view beyond the pane's zoom limit is refused, naming view and pane.
  await d.locator('[data-pane="image"]').press("Home");
  for (let i = 0; i < 30; i++)
    await d.locator('[data-pane="image"]').press("+");
  await button(d, "Set view 2 to the drawing's view").click();
  await expect(button(d, "Play flight")).toBeEnabled();
  await d.locator('[data-pane="image"]').press("Home");
  await button(d, "Fit image").click();
  await expect(button(d, "Play flight")).toBeEnabled();
});

test("a loom path camera flies beside traversal and map motion at one progress, and the movie matches its seeks", async ({
  page,
}) => {
  const d = await openLoom(page, "Circles through infinity");
  await expect(d.getByLabel("Motion", { exact: true })).toHaveValue("map");
  await d.getByLabel("Animation camera", { exact: true }).selectOption("path");
  const views = await recordTwoViews(d);
  await d.getByLabel("Traversal duration", { exact: true }).fill("0.4");
  await button(d, "Play map motion").click();
  await expect(button(d, "Play map motion")).toBeVisible();
  close(await camera(d, "source"), views[1].source);
  close(await camera(d, "image"), views[1].image);
  // Seeking the map motion seeks the camera with it.
  await d.getByLabel("Motion progress", { exact: true }).fill("0");
  await expect(d.locator(".loom-panes")).toHaveAttribute("aria-busy", "false");
  close(await camera(d, "source"), views[0].source);
  const { decodePng } = await import("./png");
  const still = async () => {
    await d.getByRole("button", { name: "Export image", exact: false }).click();
    await d
      .getByRole("menuitemradio", { name: "2000 × 760", exact: true })
      .click();
    const download = page.waitForEvent("download");
    await d.getByRole("menuitem", { name: /^PNG/ }).click();
    return decodePng(await readFile((await (await download).path())!)).rgba;
  };
  const refs = [await still()];
  await d.getByLabel("Motion progress", { exact: true }).fill("1");
  await expect(d.locator(".loom-panes")).toHaveAttribute("aria-busy", "false");
  close(await camera(d, "image"), views[1].image);
  refs.push(await still());
  await button(d, "Stop map motion").click();
  expect(await camera(d, "source")).toEqual({ x: 0, y: 0, zoom: 1 });
  // Stop seeks the map back to its start; let that frame arrive, since a
  // seek landing during an export supersedes its frame (#640).
  await expect(d.locator(".loom-panes")).toHaveAttribute("aria-busy", "false");
  const settings = d.locator("#loom-export-settings");
  if (!(await settings.evaluate((e) => (e as HTMLDetailsElement).open)))
    await settings.locator(":scope > summary").click();
  await d.getByLabel("Export resolution", { exact: true }).evaluate((input) => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, "1");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await d.getByLabel("Export frame rate", { exact: true }).selectOption("15");
  await d.getByLabel("Export format", { exact: true }).selectOption("mp4");
  const download = page.waitForEvent("download");
  await d.getByRole("button", { name: /^Export MP4 video/ }).click();
  const path = (await (await download).path())!;
  const bytes = await readFile(path);
  expect(bytes.includes(Buffer.from('"camera":"path"'))).toBe(true);
  const p = probeVideo(path);
  if (p) {
    expect(p).toMatchObject({ width: 2000, height: 760, frames: 6 });
    for (const [index, k] of [
      [0, 0],
      [5, 1],
    ]) {
      const own = frameDifference(path, 2000, 760, index, refs[k])!;
      const other = frameDifference(path, 2000, 760, index, refs[1 - k])!;
      expect(own.unmatchedInk).toBeLessThan(0.03);
      expect(other.meanDifference).toBeGreaterThan(2 * own.meanDifference);
    }
  }
  const decoded = await decodeVideo(page, bytes);
  expect(decoded.duration).toBeCloseTo(0.4, 3);
  // The manual views were never written.
  expect(await camera(d, "source")).toEqual({ x: 0, y: 0, zoom: 1 });
});

// Stop seeks the map motion back to its start through the loom's debounced
// update. A movie begun before that update is sent used to have its frame
// superseded by it, and ended with no file and no message (#640): the
// update now waits for the movie, which asks for it once it ends.
test("a loom movie exported at once after Stop finishes, and the start frame follows it", async ({
  page,
}) => {
  // Hold each loom request a moment once asked, so that the movie's first
  // frame is still on its way when the update's 120 ms delay ends.
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (q: any, ...rest: any[]) {
      if (q?.action === "loom" && (window as any).slowLoom)
        setTimeout(() => send.call(this, q, ...rest), 300);
      else send.call(this, q, ...rest);
    };
  });
  const d = await openLoom(page, "Circles through infinity");
  await expect(d.getByLabel("Motion", { exact: true })).toHaveValue("map");
  await d.getByLabel("Traversal duration", { exact: true }).fill("0.3");
  const settings = d.locator("#loom-export-settings");
  if (!(await settings.evaluate((e) => (e as HTMLDetailsElement).open)))
    await settings.locator(":scope > summary").click();
  await d.getByLabel("Export frame rate", { exact: true }).selectOption("15");
  await d.getByLabel("Export format", { exact: true }).selectOption("mp4");
  const progress = d.getByLabel("Motion progress", { exact: true });
  await progress.fill("1");
  await expect(d.locator(".loom-panes")).toHaveAttribute("aria-busy", "false");
  const requests = await loomRequests(page);
  const download = page.waitForEvent("download", { timeout: 30_000 });
  await d.evaluate(async (dialog) => {
    (window as any).slowLoom = true;
    const named = (name: RegExp) =>
      [...dialog.querySelectorAll("button")].find((b) =>
        name.test(b.getAttribute("aria-label") ?? b.textContent ?? ""),
      )!;
    named(/^Stop map motion$/).click();
    await new Promise((done) => setTimeout(done, 40));
    named(/^Export MP4 video/).click();
  });
  const bytes = await readFile((await (await download).path())!);
  expect(bytes.length).toBeGreaterThan(0);
  // The start frame Stop asked for arrives after the movie (the panes stay
  // busy until the frame shown is the study's), and nothing reports a
  // failure.
  await expect(progress).toHaveValue("0");
  await expect(d.locator(".loom-panes")).toHaveAttribute("aria-busy", "false");
  await expect(d.getByRole("alert")).toHaveCount(0);
  expect(await loomRequests(page)).toBeGreaterThan(requests);
  // A still asks for the frame on screen the same way, and Stop's update
  // waits for it too.
  await page.evaluate(() => ((window as any).slowLoom = false));
  await progress.fill("1");
  await expect(d.locator(".loom-panes")).toHaveAttribute("aria-busy", "false");
  await d.getByRole("button", { name: "Export image", exact: false }).click();
  const still = page.waitForEvent("download", { timeout: 30_000 });
  await d.evaluate(async (dialog) => {
    (window as any).slowLoom = true;
    [...dialog.querySelectorAll("button")]
      .find((b) => b.textContent === "Stop map motion")!
      .click();
    await new Promise((done) => setTimeout(done, 40));
    dialog.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click();
  });
  expect((await (await still).path())!).toBeTruthy();
  await expect(progress).toHaveValue("0");
  await expect(d.locator(".loom-panes")).toHaveAttribute("aria-busy", "false");
  await expect(d.getByRole("alert")).toHaveCount(0);
});

test("loom links carry the flight, refuse incoherent ones and open older links holding their views", async () => {
  const { planarStudy, presetStudy } = await import("../web/planar-link");
  const { presetLoom } = await import("../web/loom/model");
  const base = presetStudy(0);
  const loom = presetLoom(0, base.config);
  const key = (zoom: number) => ({
    name: "",
    source: { x: 0, y: 0, zoom },
    image: { x: 1, y: 0, zoom },
  });
  const study = (extra: object) =>
    planarStudy(
      JSON.parse(JSON.stringify({ ...base, loom: { ...loom, ...extra } })),
    ).loom!;
  // Older links: no camera, path or flight; nothing flies.
  const old = study({});
  expect(old.camera).toBeUndefined();
  expect(old.path).toBeUndefined();
  const path = {
    style: "smooth",
    keys: [key(1), { ...key(3), leg: 2 }],
    panes: "image",
  };
  expect(study({ motion: { mode: "path" }, path })).toMatchObject({
    motion: { mode: "path" },
    path,
  });
  expect(study({ camera: "path", path }).camera).toBe("path");
  // Too few views still open; Play names them.
  expect(
    study({ camera: "path", path: { style: "steady", keys: [] } }).path!.keys,
  ).toEqual([]);
  expect(() => study({ motion: { mode: "path" } })).toThrow(
    /needs its key views/,
  );
  expect(() =>
    study({ motion: { mode: "path" }, camera: "path", path }),
  ).toThrow(/takes no animation camera/);
  expect(() =>
    study({
      camera: "path",
      path: { style: "steady", keys: [key(1), key(200)] },
    }),
  ).toThrow();
  expect(() =>
    study({
      camera: "path",
      path: { style: "steady", keys: [{ ...key(1), leg: 2 }, key(1)] },
    }),
  ).toThrow(/first view has no leg/);
  expect(() => study({ motion: { mode: "map" } })).toThrow();
});

// Draw a loop: the outline and the preview fly over the preview's timeline.

const view = async (f: Locator, name: "outline" | "preview") =>
  JSON.parse(
    (await f
      .locator(name === "outline" ? ".fit-draft" : ".fit-result")
      .getAttribute("data-view"))!,
  );
const sameView = (
  a: { cx: number; cy: number; scale: number },
  b: { cx: number; cy: number; scale: number },
) => {
  expect(a.cx).toBeCloseTo(b.cx, 9);
  expect(a.cy).toBeCloseTo(b.cy, 9);
  expect(a.scale / b.scale).toBeCloseTo(1, 9);
};
async function openFlight(f: Locator) {
  const section = f.locator(".fit-flight");
  if (!(await section.evaluate((e) => (e as HTMLDetailsElement).open)))
    await section.locator(":scope > summary").click();
}
// Records the panes at home, then the outline zoomed in and the preview
// zoomed in and moved; returns to the fitted views. Returns each view.
async function recordFitViews(f: Locator) {
  const outlinePane = f.getByRole("img", { name: /outline/ }).first();
  const previewPane = f.getByRole("group", { name: "Fitted preview view" });
  const views = [];
  await button(f, "+ Add the drawing's view").click();
  views.push({
    outline: await view(f, "outline"),
    preview: await view(f, "preview"),
  });
  await outlinePane.press("+");
  await previewPane.press("+");
  await previewPane.press("+");
  await previewPane.press("ArrowLeft");
  await button(f, "+ Add the drawing's view").click();
  views.push({
    outline: await view(f, "outline"),
    preview: await view(f, "preview"),
  });
  await button(f, "Fit outline").click();
  await button(f, "Fit preview").click();
  return views;
}

test("Draw a loop flies both panes beside the circles, never moving the outline or the fit, and Stop returns their own views", async ({
  page,
}) => {
  await page.goto("/");
  await settled(page);
  const f = await leafFit(page, 8);
  await openFlight(f);
  await f.getByLabel("Animation camera", { exact: true }).selectOption("path");
  await expect(button(f, "Play circles")).toBeDisabled();
  await expect(f.locator(".fit-flight .field-error")).toContainText(
    "need at least two views",
  );
  const views = await recordFitViews(f);
  expect(views[1].preview.scale / views[0].preview.scale).toBeCloseTo(2.56, 9);
  const home = {
    outline: await view(f, "outline"),
    preview: await view(f, "preview"),
  };
  const outline = await f
    .locator("[data-testid=stroke-reference] polygon")
    .getAttribute("points");
  const residuals = await f.getByTestId("fit-residuals").textContent();
  // Mid-flight, pause and check the panes wait for Stop.
  await button(f, "Play circles").click();
  await button(f, "Pause circles").click();
  const paused = await view(f, "preview");
  await f.getByRole("group", { name: "Fitted preview view" }).press("+");
  expect(await view(f, "preview")).toEqual(paused);
  // The flying outline takes no keys: neither a vertex step nor a zoom.
  const capture = f.getByTestId("stroke-reference");
  const selected = await capture.getAttribute("data-selected-point");
  const pausedOutline = await view(f, "outline");
  await capture.press("]");
  await capture.press("+");
  await expect(capture).toHaveAttribute("data-selected-point", selected!);
  expect(await view(f, "outline")).toEqual(pausedOutline);
  await expect(button(f, "Fit outline")).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  // Seek the end: both panes stand at the last view.
  await f.getByLabel("Preview position", { exact: true }).fill("1");
  sameView(await view(f, "outline"), views[1].outline);
  sameView(await view(f, "preview"), views[1].preview);
  await f.getByLabel("Preview position", { exact: true }).fill("0");
  sameView(await view(f, "preview"), views[0].preview);
  await button(f, "Stop circles").click();
  expect(await view(f, "outline")).toEqual(home.outline);
  expect(await view(f, "preview")).toEqual(home.preview);
  expect(
    await f
      .locator("[data-testid=stroke-reference] polygon")
      .getAttribute("points"),
  ).toBe(outline);
  await expect(f.getByTestId("fit-residuals")).toHaveText(residuals!);
  // Show sets the panes that fly; with the preview alone, the outline
  // keeps its own view.
  await f.getByLabel("Panes", { exact: true }).selectOption("preview");
  await button(f, "Show view 2").click();
  expect(await view(f, "outline")).toEqual(home.outline);
  sameView(await view(f, "preview"), views[1].preview);
  // A refit keeps the views where they are in the plane, and ends a flight.
  await button(f, "Fit preview").click();
  await f.getByLabel("Motion", { exact: true }).selectOption("path");
  await button(f, "Play flight").click();
  await f.getByLabel("Total terms", { exact: true }).selectOption("12");
  await expect(
    f.getByRole("button", { name: "Adopt fitted study" }),
  ).toBeEnabled();
  await expect(button(f, "Play flight")).toBeVisible();
  expect(await view(f, "outline")).toEqual(home.outline);
  // The flight ended with the refit, and seeks again only once it plays.
  await expect(
    f.getByLabel("Preview position", { exact: true }),
  ).toBeDisabled();
  await button(f, "Play flight").click();
  await expect(button(f, "Play flight")).toBeVisible();
  sameView(await view(f, "preview"), views[1].preview);
});

test("Draw a loop from the root journey flies over the clearance ring without moving the source path or its roots", async ({
  page,
}) => {
  await page.goto("/?study=4d");
  const stage = page.locator(".tesseract-stage");
  await expect(stage).toHaveAttribute("aria-busy", "false");
  const { choosePreset } = await import("./helpers");
  await choosePreset(page, { label: "A drawn leaf around zero" });
  await expect(stage).toHaveAttribute("aria-busy", "false");
  const meta = async () =>
    JSON.parse(
      (await page.locator("#tesseract-artwork > desc").textContent())!,
    );
  const kept = await meta();
  await page.getByRole("button", { name: "Draw a new loop…" }).click();
  const f = fitDialog(page);
  await button(f, "Use current loop").click();
  await f.getByLabel("Total terms", { exact: true }).selectOption("4");
  const follow = button(f, "Follow its roots");
  await expect(follow).toBeEnabled();
  const rings = f.locator("circle.fit-branch-point");
  await expect(rings).toHaveCount(2);
  const ring = async () =>
    Promise.all(
      (await rings.all()).map(async (r) => [
        await r.getAttribute("cx"),
        await r.getAttribute("cy"),
      ]),
    );
  const before = await ring();
  await openFlight(f);
  await f.getByLabel("Motion", { exact: true }).selectOption("path");
  await recordFitViews(f);
  await button(f, "Play flight").click();
  await expect(button(f, "Play flight")).toBeVisible();
  // The ring's place in the plane is the clearance computation's; the
  // flight moves only the views around it.
  expect(await ring()).toEqual(before);
  await button(f, "Stop flight").click();
  await follow.click();
  await expect
    .poll(async () => (await meta()).config.root.terms.length)
    .toBe(4);
  const { terms: _, ...rest } = (await meta()).config.root;
  const { terms: __, ...was } = kept.config.root;
  expect(rest).toEqual(was);
});

// The spatial fit: its one drawing flies the 3D notebook's key views.

test("the spatial fit's key views are editable, fly alone or beside the reveal, survive a refit and Show sets the drawing's view", async ({
  page,
}) => {
  await page.addInitScript(() => {
    (window as any).spatialRequests = 0;
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (q: any, ...rest: any[]) {
      if (q?.action && q.action !== "loom") (window as any).spatialRequests++;
      send.call(this, q, ...rest);
    };
  });
  await page.goto("/?study=3d");
  await expect(page.locator(".spatial-stage")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await page.getByRole("button", { name: "Fit into harmonic terms" }).click();
  const d = page.locator(".harmonic-fit");
  await expect(d).toHaveAttribute("data-pending", "false");
  const art = d.locator(".journey-art");
  const camera = async () =>
    JSON.parse((await art.getAttribute("data-camera"))!);
  // The flight's settings sit in the panel beside Terms.
  await d.locator(".fit-flight > summary").click();
  // It opens as before: the reveal, with the turn around as its camera.
  await expect(d.getByLabel("Animate", { exact: true })).toHaveValue("reveal");
  await expect(d.getByLabel("Animation camera", { exact: true })).toHaveValue(
    "path",
  );
  await expect(d.getByLabel("View 1 name", { exact: true })).toHaveValue(
    "Opening view",
  );
  await expect(d.getByLabel("View 2 name", { exact: true })).toHaveValue(
    "One turn around",
  );
  // A refit keeps the views as edited.
  await d.getByLabel("View 2 name", { exact: true }).fill("Around");
  await d.getByLabel("Terms", { exact: true }).selectOption("3");
  await expect(d).toHaveAttribute("data-count", "3");
  await expect(d).toHaveAttribute("data-pending", "false");
  await expect(d.getByLabel("View 2 name", { exact: true })).toHaveValue(
    "Around",
  );
  // Record a closer view and show the first: the drawing takes its view.
  const opening = await camera();
  const canvas = art.locator("canvas").first();
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -400);
  await expect
    .poll(async () => (await camera()).zoom)
    .toBeGreaterThan(opening.zoom);
  await button(d, "+ Add the drawing's view").click();
  const closer = await camera();
  await button(d, "Show view 1").click();
  await expect
    .poll(async () => (await camera()).zoom)
    .toBeCloseTo(opening.zoom, 9);
  // Fly alone over the fit: no engine requests while it plays.
  await d.getByLabel("Animate", { exact: true }).selectOption("path");
  await expect(d.getByLabel("Animation camera", { exact: true })).toHaveCount(
    0,
  );
  const before = await page.evaluate(() => (window as any).spatialRequests);
  await button(d, "Play animation").click();
  await expect(d.getByText("Complete", { exact: true })).toBeVisible({
    timeout: 30000,
  });
  const end = await camera();
  expect(end.zoom).toBeCloseTo(closer.zoom, 6);
  expect(end.yaw).toBeCloseTo(closer.yaw, 6);
  expect(await page.evaluate(() => (window as any).spatialRequests)).toBe(
    before,
  );
  await button(d, "Back to study").click();
  await expect
    .poll(async () => (await camera()).zoom)
    .toBeCloseTo(opening.zoom, 9);
});
