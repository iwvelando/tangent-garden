import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { deflateRawSync } from "node:zlib";
import { openShapeAnimation, openShapeExport } from "./helpers";
import { wireStudy } from "./study-link-wire";
import { decodeVideo, frameDifference, probe } from "./video";
import { projector } from "../web/tesseract/Drawing";
import { presetStudy, tesseractStudy } from "../web/tesseract/link";
import { LinkError } from "../web/study-link";
import { tesseractPresets } from "../web/tesseract/presets";
import {
  motions,
  sample,
  type Config,
  type Result,
  type View,
} from "../web/tesseract/types";
import {
  flightViews,
  keyFromDrawing,
  paneFlight,
  tesseractPathError,
  type TesseractKeyView,
  type TesseractPath,
} from "../web/tesseract/path";

// Key-view flights in the 4D notebook: the turntable camera of each pane
// flown through named views, beside or without the object's own motion.

const preset = (name: string) => {
  const found = tesseractPresets.find((p) => p.name === name);
  if (!found) throw new Error(`No preset ${name}`);
  return structuredClone(found.config);
};
const crystal = () => preset("A crystal and its companion");
const hopf = () => preset("A circle over every point");
const root = () => preset("The second time around");
const key = (
  name: string,
  v: Partial<TesseractKeyView> = {},
): TesseractKeyView => ({
  name,
  yaw: 0,
  pitch: 0,
  zoom: 1,
  panX: 0,
  panY: 0,
  turns: 0,
  ...v,
});
const path = (keys: TesseractKeyView[], more: Partial<TesseractPath> = {}) =>
  ({ style: "steady", keys, ...more }) as TesseractPath;
const plain = ({ yaw, pitch, zoom, panX, panY }: View): View => ({
  yaw,
  pitch,
  zoom,
  panX,
  panY,
});
// Where the drawing puts a point of the projected scene, for a study whose
// framing radius is r: the notebook's own projector.
const at = (config: Config, view: View, p: [number, number, number], r = 2) =>
  projector({ radius: r } as Result, config, view)(p);

test("the flight is offered by every study beside its own motions, before a phrase, and holds the geometry", () => {
  for (const { config } of tesseractPresets) {
    const choices = motions(config);
    const flight = choices.find((m) => m.value === "path");
    expect(flight, config.object).toMatchObject({
      label: "Fly through key views",
      loops: true,
    });
    // A phrase stays last; the flight comes just before it, after the
    // object's own motions.
    const index = choices.indexOf(flight!);
    expect(index).toBe(
      choices.length - (choices.at(-1)!.value === "phrase" ? 2 : 1),
    );
    // Its frames are the study itself, at every progress.
    for (const p of [0, 0.37, 1])
      expect(sample(config, "path", p)).toEqual(config);
  }
});

test("a flight stands exactly at each view, turning the shorter way plus whole turns", () => {
  const c = crystal();
  const keys = [
    key("A", { yaw: 3, pitch: 0.2, zoom: 1, panX: 4, panY: -6 }),
    key("B", { yaw: -3, pitch: -0.4, zoom: 4, panX: 0, panY: 0, leg: 3 }),
    key("C", { yaw: -3, pitch: 1.2, zoom: 0.5, panX: -9, panY: 2, turns: -1 }),
  ];
  const flight = path(keys);
  // Views are reached at 0, 3/4 and 1 of the way, by their legs' times.
  expect(plain(paneFlight(flight, 0, "view", false))).toEqual(plain(keys[0]));
  expect(plain(paneFlight(flight, 0.75, "view", false))).toEqual(
    plain(keys[1]),
  );
  expect(plain(paneFlight(flight, 1, "view", false))).toEqual(plain(keys[2]));
  // From yaw 3 to −3 the shorter way crosses π: 2π − 6 radians, steadily.
  const mid = paneFlight(flight, 0.375, "view", false);
  expect(mid.yaw).toBeCloseTo(3 + (2 * Math.PI - 6) / 2, 12);
  expect(mid.pitch).toBeCloseTo(-0.1, 12);
  // Zoom is geometric: halfway from 1× to 4× is 2×.
  expect(mid.zoom).toBeCloseTo(2, 12);
  // Yaw is unwrapped along the path: B stands at 3 + (2π − 6). C is at
  // the same angle, so its leg is a whole turn back: halfway, half a turn
  // the negative way from B.
  const last = paneFlight(flight, 0.875, "view", false);
  expect(last.yaw).toBeCloseTo(3 + (2 * Math.PI - 6) - Math.PI, 12);
  void c;
});

test("while a leg zooms, the point it frames comes straight to the middle of the page", () => {
  const c = crystal();
  // B frames the point (0.5 r, 0.25 r, 0) at 4×, seen from the front.
  const r = 2;
  const target: [number, number, number] = [0.5 * r, 0.25 * r, 0];
  const a = key("A");
  const b0 = key("B", { zoom: 4, yaw: 0.6, pitch: -0.3 });
  const [x, y] = at(c, b0, target, r);
  const b = { ...b0, panX: 500 - x, panY: 380 - y };
  expect(at(c, b, target, r)[0]).toBeCloseTo(500, 9);
  expect(at(c, b, target, r)[1]).toBeCloseTo(380, 9);
  const flight = path([a, b]);
  // B frames the target's foot on the plane through the origin facing it:
  // the target less its depth along B's line of sight.
  const back = [
    -Math.cos(b.pitch) * Math.sin(b.yaw),
    Math.sin(b.pitch),
    Math.cos(b.pitch) * Math.cos(b.yaw),
  ];
  const depth = target.reduce((sum, t, i) => sum + t * back[i], 0);
  const foot = target.map((t, i) => t - depth * back[i]);
  // At every frame, some point of the segment from the origin (A's framed
  // point) to that foot is drawn at the middle of the page.
  for (const p of [0.1, 0.3, 0.5, 0.7, 0.9]) {
    const view = paneFlight(flight, p, "view", false);
    let best = Infinity,
      where = 0;
    for (let k = 0; k <= 2000; k++) {
      const s = k / 2000;
      const [u, v] = at(
        c,
        view,
        foot.map((t) => t * s) as [number, number, number],
        r,
      );
      const d = Math.hypot(u - 500, v - 380);
      if (d < best) [best, where] = [d, s];
    }
    expect(best, `p = ${p}`).toBeLessThan(0.05);
    // It moves linearly in 1/zoom: at zoom z on a leg from 1× to 4×, the
    // share (1 − 1/z)/(1 − 1/4) of the way.
    const z = 4 ** p;
    expect(where, `p = ${p}`).toBeCloseTo((1 - 1 / z) / (1 - 1 / 4), 3);
  }
  // The framing radius never moves a view: the flown view draws the same
  // page at any radius, scaled with the drawing.
  const v = paneFlight(flight, 0.4, "view", false);
  const small = at(c, v, [0.3, -0.2, 0.1], 1),
    big = at(c, v, [0.6, -0.4, 0.2], 2);
  expect(small[0]).toBeCloseTo(big[0], 9);
  expect(small[1]).toBeCloseTo(big[1], 9);
});

test("smooth passes through each view without leaving the range of its two neighbors", () => {
  const keys = [
    key("A", { pitch: 0, zoom: 1 }),
    key("B", { pitch: 0.5, zoom: 2 }),
    key("C", { pitch: 0.5, zoom: 6 }),
    key("D", { pitch: -0.5, zoom: 1 }),
  ];
  const smooth = path(keys, { style: "smooth" });
  for (let k = 0; k <= 300; k++) {
    const p = k / 300,
      v = paneFlight(smooth, p, "view", false);
    expect(v.pitch).toBeLessThanOrEqual(0.5 + 1e-12);
    expect(v.pitch).toBeGreaterThanOrEqual(-0.5 - 1e-12);
    expect(v.zoom).toBeLessThanOrEqual(6 + 1e-9);
  }
  // Between B and C pitch is flat, so smooth holds it there.
  expect(paneFlight(smooth, 0.5, "view", false).pitch).toBeCloseTo(0.5, 12);
  // Easing keeps the views and their times but rests at each.
  const eased = path(keys, { ease: true });
  expect(plain(paneFlight(eased, 1 / 3, "view", false))).toEqual(
    plain(keys[1]),
  );
  const near = (q: number) => paneFlight(eased, q, "view", false).pitch;
  expect(Math.abs(near(1 / 3 - 1e-3) - 0.5)).toBeLessThan(
    Math.abs(paneFlight(path(keys), 1 / 3 - 1e-3, "view", false).pitch - 0.5) /
      10,
  );
});

test("a flat diagram's camera flies only its pan and zoom, about fixed axes", () => {
  const c = { ...root(), mode: "diagram" as const };
  // The source diagram is flat: yaw and pitch never turn it.
  const target: [number, number, number] = [0.4, -0.6, 0];
  const a = key("A", { yaw: 1, pitch: 0.4 });
  const b0 = key("B", { zoom: 3, yaw: -2, pitch: -1, turns: 2 });
  const [x, y] = at(c, b0, target);
  const b = { ...b0, panX: 500 - x, panY: 380 - y };
  const flight = path([a, b]);
  for (const p of [0.25, 0.5, 0.75]) {
    const view = paneFlight(flight, p, "view", false, true);
    // The framed point stays on the line from the origin to the target.
    const s = Math.min(1, Math.max(0, p));
    let best = Infinity;
    for (let k = 0; k <= 2000; k++) {
      const [u, v] = at(
        c,
        view,
        target.map((t) => (t * k) / 2000) as [number, number, number],
      );
      best = Math.min(best, Math.hypot(u - 500, v - 380));
    }
    expect(best, `p = ${s}`).toBeLessThan(0.05);
  }
});

test("each key carries both panes of a paired study; a key without the second pane holds it", () => {
  const c = hopf();
  expect(c.mode).toBe("paired");
  const view = { yaw: 0.5, pitch: 0.2, zoom: 1.5, panX: 3, panY: -4 },
    diagramView = { yaw: -0.7, pitch: 0.6, zoom: 2, panX: 0, panY: 9 };
  // A key taken from the drawing carries both panes in paired views...
  expect(keyFromDrawing(c, view, diagramView)).toEqual({
    name: "",
    turns: 0,
    ...view,
    companion: diagramView,
  });
  // ...and only the drawing's own view otherwise.
  expect(keyFromDrawing(crystal(), view, diagramView)).toEqual({
    name: "",
    turns: 0,
    ...view,
  });
  const second = { yaw: 2, pitch: -0.4, zoom: 3, panX: 0, panY: 0 };
  const flight = path([
    key("A", { companion: diagramView }),
    key("B", { yaw: 1, turns: 1, companion: second }),
  ]);
  const held = { view, diagramView };
  const end = flightViews(flight, c, 1, false, held);
  expect(plain(end.view)).toEqual(plain(flight.keys[1]));
  expect(plain(end.diagramView)).toEqual(second);
  // Turns apply to every 3D pane: the base sphere turns a whole turn more
  // than the shorter way too.
  const mid = flightViews(flight, c, 0.5, false, held);
  const shorter = second.yaw - diagramView.yaw;
  expect(mid.diagramView.yaw).toBeCloseTo(
    diagramView.yaw + (shorter + 2 * Math.PI) / 2,
    12,
  );
  // One key without its second pane: that pane keeps its manual view.
  const partial = path([key("A"), flight.keys[1]]);
  for (const p of [0, 0.5, 1])
    expect(flightViews(partial, c, p, false, held).diagramView).toEqual(
      diagramView,
    );
  // A single-pane study ignores a key's second pane.
  expect(flightViews(flight, crystal(), 1, false, held).diagramView).toEqual(
    diagramView,
  );
});

test("a closed path in a loop passes its seam as any other view", () => {
  const a = key("A", { pitch: 0.1 }),
    keys = [
      a,
      key("B", { pitch: 0.6, yaw: 1 }),
      key("C", { pitch: -0.3, yaw: 2 }),
      { ...a, name: "A again", turns: 1 },
    ];
  const smooth = path(keys, { style: "smooth" });
  const h = 1e-6;
  const rate = (p: number) =>
    (paneFlight(smooth, p + h, "view", true).pitch -
      paneFlight(smooth, p - h, "view", true).pitch) /
    (2 * h);
  const leaving = (paneFlight(smooth, h, "view", true).pitch - 0.1) / h,
    arriving = (0.1 - paneFlight(smooth, 1 - h, "view", true).pitch) / h;
  expect(leaving).toBeCloseTo(arriving, 3);
  // Open, the ends keep their own slopes.
  const open = (paneFlight(smooth, h, "view", false).pitch - 0.1) / h;
  expect(Math.abs(open - leaving)).toBeGreaterThan(1e-3);
  void rate;
});

test("a path names the field that keeps it from flying", () => {
  const ok = path([key("A"), key("B", { yaw: 1 })]);
  expect(tesseractPathError(ok)).toBeNull();
  expect(tesseractPathError(path([key("A")]))).toEqual({
    field: "Key views",
    message: "need at least two views to fly between.",
  });
  expect(tesseractPathError(path([key("A"), key("B", { zoom: 9 })]))).toEqual({
    field: "View 2",
    message: "is outside the drawing's orbit and zoom limits.",
  });
  expect(
    tesseractPathError(path([key("A"), key("B", { pitch: -1.6 })])),
  ).toMatchObject({ field: "View 2" });
  expect(
    tesseractPathError(
      path([
        key("A"),
        key("B", {
          companion: { yaw: 0, pitch: 0, zoom: 0.1, panX: 0, panY: 0 },
        }),
      ]),
    ),
  ).toEqual({
    field: "View 2",
    message: "has a second camera outside the drawing's orbit and zoom limits.",
  });
  expect(tesseractPathError(path([key("A", { turns: 1 }), key("B")]))).toEqual({
    field: "View 1 turns",
    message: "must be 0: the first view has no leg before it.",
  });
  expect(
    tesseractPathError(path([key("A"), key("B", { turns: 0.5 })])),
  ).toEqual({
    field: "View 2 turns",
    message: "must be a whole number from −8 to 8.",
  });
  expect(
    tesseractPathError(path([key("A"), key("B", { leg: 20 })])),
  ).toMatchObject({ field: "View 2 leg time" });
  expect(
    tesseractPathError(path([key("A"), key("B")], { easingFactor: 2 })),
  ).toMatchObject({ field: "Easing factor" });
});

test("links carry the key views and the path camera; older links open without them", () => {
  const study = presetStudy(
    tesseractPresets.findIndex((p) => p.name === "A crystal and its companion"),
  );
  // An older link: nothing of a flight.
  const older = tesseractStudy(JSON.parse(JSON.stringify(study)));
  expect(older).not.toHaveProperty("path");
  expect(older).not.toHaveProperty("camera");
  const flight = path([
    key("Front"),
    key("Close", { yaw: 1, zoom: 3, panX: 20, turns: 1, leg: 2 }),
  ]);
  // The flight over the still, a loop included.
  const flown = { ...study, motion: "path", repeat: "loop", path: flight };
  expect(tesseractStudy(flown)).toMatchObject({ motion: "path", path: flight });
  // The path camera beside the object's own motion.
  const beside = { ...study, camera: "path", path: flight };
  expect(tesseractStudy(beside)).toMatchObject({
    motion: "double",
    camera: "path",
    path: flight,
  });
  // A dormant path travels, even one that could not fly yet.
  const dormant = { ...study, path: path([key("Only")]) };
  expect(tesseractStudy(dormant).path).toEqual(dormant.path);
  // A paired study's second pane and easing travel too.
  const hopfStudy = presetStudy(
    tesseractPresets.findIndex((p) => p.name === "A circle over every point"),
  );
  const both = path(
    [
      key("A", { companion: { yaw: 0, pitch: 0, zoom: 1, panX: 0, panY: 0 } }),
      key("B", { companion: { yaw: 1, pitch: 1, zoom: 2, panX: 5, panY: 0 } }),
    ],
    { style: "smooth", ease: true, easingFactor: 0.8 },
  );
  expect(
    tesseractStudy({ ...hopfStudy, motion: "path", path: both }).path,
  ).toEqual(both);
});

test("links refuse a flight without views, views beyond the drawing's limits, and a path camera a phrase or flight already owns", () => {
  const study = presetStudy(
    tesseractPresets.findIndex((p) => p.name === "A crystal and its companion"),
  );
  const ok = path([key("A"), key("B", { yaw: 1 })]);
  const refused = (value: unknown, field: string, message?: RegExp) => {
    let error: unknown;
    try {
      tesseractStudy(value);
    } catch (e) {
      error = e;
    }
    expect(error, field).toBeInstanceOf(LinkError);
    expect((error as LinkError).field).toBe(field);
    if (message) expect((error as LinkError).message).toMatch(message);
  };
  refused({ ...study, motion: "path" }, "path", /needs key views/);
  // Too few views to fly still opens: Play names the problem.
  expect(
    tesseractStudy({ ...study, motion: "path", path: path([key("A")]) }).path
      ?.keys,
  ).toHaveLength(1);
  refused({ ...study, camera: "path" }, "path", /needs key views/);
  refused({ ...study, camera: "hold" }, "camera");
  refused({ ...study, camera: "path", motion: "path", path: ok }, "camera");
  const phrased = presetStudy(
    tesseractPresets.findIndex((p) => p.motion === "phrase"),
  );
  refused({ ...phrased, camera: "path", path: ok }, "camera");
  refused(
    { ...study, path: path([key("A"), key("B", { zoom: 9 })]) },
    "path.keys[1].zoom",
  );
  refused(
    { ...study, path: path([key("A"), key("B", { turns: 0.5 })]) },
    "path.keys[1].turns",
  );
  refused({ ...study, path: { ...ok, style: "wobbly" } }, "path.style");
  refused(
    {
      ...study,
      path: path([
        key("A"),
        key("B", {
          companion: { yaw: 0, pitch: 2, zoom: 1, panX: 0, panY: 0 },
        }),
      ]),
    },
    "path.keys[1].companion.pitch",
  );
});

// Through the notebook: the real worker, engine, drawing and exporter.
const stage = (page: Page) => page.locator(".tesseract-stage");
const settled = (page: Page) =>
  expect(stage(page)).toHaveAttribute("aria-busy", "false");
const panel = (page: Page) => page.locator("#shape-animation-section");
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const animationError = (page: Page) =>
  page.locator("#shape-animation-section .animation-error");
const shownConfig = async (page: Page): Promise<Config> =>
  JSON.parse((await stage(page).getAttribute("data-config"))!);
// Each pane's view as drawn, by its operation.
async function shownViews(page: Page): Promise<Record<string, View>> {
  const desc = JSON.parse(
    (await page.locator("#tesseract-artwork > desc").textContent())!,
  );
  return desc.views
    ? Object.fromEntries(
        desc.views.map((v: { operation: string; view: View }) => [
          v.operation,
          v.view,
        ]),
      )
    : { [desc.operation]: desc.view };
}
async function seek(page: Page, progress: number) {
  const time = String(Math.round(progress * 1000) / 1000);
  await page.getByRole("slider", { name: "Animation progress" }).fill(time);
  await expect(stage(page)).toHaveAttribute("data-time", time);
  await settled(page);
}
async function openStudy(page: Page, study: unknown) {
  await page.goto(
    `/?study=4d#s=${deflateRawSync(
      Buffer.from(JSON.stringify({ v: 1, notebook: "4d", study })),
    ).toString("base64url")}`,
  );
  await expect(page).not.toHaveURL(/#s=/);
  await settled(page);
  await openShapeAnimation(page);
}
// An example's study, played once unless the test says otherwise.
const studyOf = (name: string, extra: object = {}) => ({
  ...presetStudy(tesseractPresets.findIndex((p) => p.name === name)),
  repeat: "once",
  ...extra,
});
const close = (a: View, b: View, digits = 9) => {
  for (const k of ["yaw", "pitch", "zoom", "panX", "panY"] as const)
    expect(a[k], k).toBeCloseTo(b[k], digits);
};
// Counts the 4D engine requests the page makes from now on.
async function countEngineRequests(page: Page) {
  await page.addInitScript(() => {
    const Native = window.Worker;
    Object.assign(window, { engineRequests: 0 });
    window.Worker = class extends Native {
      postMessage(data: any, options?: any) {
        if (data?.action === "tesseract") (window as any).engineRequests++;
        super.postMessage(data, options);
      }
    } as typeof Worker;
  });
  return () => page.evaluate(() => (window as any).engineRequests as number);
}
// The link the notebook writes now, read back.
async function linked(page: Page) {
  await button(page, "Copy link").click();
  await expect(page.getByText("Link copied", { exact: true })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  return wireStudy(new URL(link).hash.slice(3));
}

test("a crystal flies through views recorded from the drawing, with no engine requests, and Stop restores the view", async ({
  page,
  context,
}) => {
  test.setTimeout(120000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const requests = await countEngineRequests(page);
  await openStudy(
    page,
    studyOf("A crystal and its companion", { duration: 2 }),
  );
  await panel(page).getByLabel("Animate", { exact: true }).selectOption("path");
  // No camera choice: the flight is the camera.
  await expect(
    panel(page).getByLabel("Animation camera", { exact: true }),
  ).toHaveCount(0);
  const add = button(page, "+ Add the drawing's view");
  await add.click();
  // Turn and zoom the drawing with the keyboard, then add that view.
  const art = page.locator("#tesseract-artwork");
  await art.focus();
  for (const key of ["ArrowRight", "ArrowRight", "ArrowUp", "+", "+"])
    await art.press(key);
  await settled(page);
  const second =
    (await shownViews(page)).crystal ??
    Object.values(await shownViews(page))[0];
  await add.click();
  await panel(page).getByLabel("View 2 turns", { exact: true }).fill("1");
  const manual = Object.values(await shownViews(page))[0];
  const study = await linked(page);
  expect(study.motion).toBe("path");
  expect(study).not.toHaveProperty("camera");
  const flight: TesseractPath = study.path;
  expect(flight.keys).toHaveLength(2);
  close(flight.keys[1], second);
  expect(flight.keys[1].turns).toBe(1);
  // The counter sees the notebook's own requests.
  const before = await requests();
  expect(before).toBeGreaterThan(0);
  await button(page, "Play animation").click();
  await expect(button(page, "Replay")).toBeVisible({ timeout: 30000 });
  const stages: Record<number, string> = {
    0: "View 1",
    0.25: "View 1 → View 2",
    1: "View 2",
  };
  for (const p of [0.25, 0.6, 0, 1]) {
    await seek(page, p);
    close(
      Object.values(await shownViews(page))[0],
      paneFlight(flight, p, "view", false),
    );
    // The drawing is the study as drawn.
    expect(await shownConfig(page)).toEqual(study.config);
    if (stages[p])
      await expect(page.locator(".flight-stage")).toHaveText(stages[p]);
  }
  expect(await requests()).toBe(before);
  await button(page, "Back to study").click();
  await settled(page);
  close(Object.values(await shownViews(page))[0], manual);
});

test("a section's crystal passage flies the path camera at the motion's own progress", async ({
  page,
}) => {
  test.setTimeout(120000);
  const flight = path([
    key("Wide", { yaw: 0.3, pitch: 0.35 }),
    key("Close", { yaw: 1.2, pitch: -0.2, zoom: 2.5, panX: 40, panY: -30 }),
    key("Above", { yaw: 1.4, pitch: 1.3, zoom: 1.2, leg: 2 }),
  ]);
  const study = studyOf("A crystal meeting its own dual", {
    duration: 2,
    pace: "ease",
    camera: "path",
    path: flight,
  });
  await openStudy(page, study);
  await expect(
    panel(page).getByLabel("Animation camera", { exact: true }),
  ).toHaveValue("path");
  await button(page, "Play animation").click();
  await button(page, "Pause").click();
  for (const t of [0.2, 0.5, 0.8]) {
    await seek(page, t);
    // Pace eases the timeline; the motion and the camera both stand there.
    const p = (1 - Math.cos(Math.PI * t)) / 2;
    expect(await shownConfig(page)).toEqual(sample(study.config, "crystal", p));
    close(
      Object.values(await shownViews(page))[0],
      paneFlight(flight, p, "view", false),
    );
  }
  // Stop restores the manual view, and the drawing's motion with it.
  await button(page, "Stop").click();
  await settled(page);
  close(Object.values(await shownViews(page))[0], study.view);
  expect(await shownConfig(page)).toEqual(study.config);
  // Holding the view again: playback keeps it throughout.
  await panel(page)
    .getByLabel("Animation camera", { exact: true })
    .selectOption("hold");
  await button(page, "Play animation").click();
  await button(page, "Pause").click();
  await seek(page, 0.5);
  close(Object.values(await shownViews(page))[0], study.view);
});

test("a paired Hopf study flies both panes; Show sets both, and a view without the second pane holds it", async ({
  page,
}) => {
  test.setTimeout(120000);
  const base = studyOf("A circle over every point");
  const flight = path(
    [
      key("Start", { ...base.view, companion: { ...base.diagramView } }),
      key("Turned", {
        yaw: 1.5,
        pitch: 0.6,
        zoom: 1.6,
        turns: 1,
        companion: { yaw: -1, pitch: 1, zoom: 2, panX: 20, panY: 0 },
      }),
    ],
    { style: "smooth", ease: true },
  );
  await openStudy(page, { ...base, duration: 2, camera: "path", path: flight });
  await button(page, "Play animation").click();
  await button(page, "Pause").click();
  for (const p of [0.3, 0.7]) {
    await seek(page, p);
    const views = await shownViews(page);
    // The base sphere's pane is the second; both stand at p.
    const expected = flightViews(flight, base.config, p, false, base);
    close(views.stereo, expected.view);
    close(views.base, expected.diagramView);
    expect((await shownConfig(page)).weave!.trace).toBeCloseTo(p, 12);
  }
  // Show returns to the study and sets both panes.
  await button(page, "Stop").click();
  await button(page, "Show view 2").click();
  await settled(page);
  const shown = await shownViews(page);
  close(shown.stereo, flight.keys[1]);
  close(shown.base, flight.keys[1].companion!);
  // A view without the second pane leaves it where it was put.
  const partial = path([key("Start"), flight.keys[1]]);
  await openStudy(page, {
    ...base,
    duration: 2,
    camera: "path",
    path: partial,
  });
  await button(page, "Play animation").click();
  await button(page, "Pause").click();
  await seek(page, 0.5);
  const views = await shownViews(page);
  close(views.base, base.diagramView);
  close(views.stereo, paneFlight(partial, 0.5, "view", false));
});

test("a root journey's lift pane turns while its flat diagram only pans and zooms", async ({
  page,
}) => {
  test.setTimeout(120000);
  const base = studyOf("The second time around");
  const flight = path([
    key("A", { ...base.view, companion: { ...base.diagramView } }),
    key("B", {
      yaw: 2,
      pitch: -0.5,
      zoom: 2,
      turns: 1,
      companion: { yaw: 3, pitch: 1, zoom: 3, panX: 60, panY: -20 },
    }),
  ]);
  await openStudy(page, { ...base, duration: 2, motion: "path", path: flight });
  await button(page, "Play animation").click();
  await expect(button(page, "Replay")).toBeVisible({ timeout: 30000 });
  await seek(page, 0.5);
  const views = await shownViews(page);
  const expected = flightViews(flight, base.config, 0.5, false, base);
  close(views.orthographic, expected.view);
  close(views.diagram, expected.diagramView);
  // The diagram's flight is its pan and zoom about fixed axes.
  close(views.diagram, paneFlight(flight, 0.5, "diagram", false, true));
});

test("a phrase keeps its own camera; flying instead leaves the phrase as authored", async ({
  page,
  context,
}) => {
  test.setTimeout(120000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const film = studyOf("A bouquet answers its path");
  expect(film.motion).toBe("phrase");
  await openStudy(page, film);
  await expect(
    panel(page).getByLabel("Animation camera", { exact: true }),
  ).toHaveCount(0);
  await panel(page).getByLabel("Animate", { exact: true }).selectOption("path");
  await button(page, "+ Add the drawing's view");
  await button(page, "+ Add the drawing's view").click();
  await button(page, "+ Add the drawing's view").click();
  const flown = await linked(page);
  expect(flown.motion).toBe("path");
  expect(flown.phrase).toEqual(film.phrase);
  await panel(page)
    .getByLabel("Animate", { exact: true })
    .selectOption("phrase");
  const back = await linked(page);
  expect(back.phrase).toEqual(film.phrase);
  // The path stays with the study, but the phrase owns the camera.
  expect(back.path.keys).toHaveLength(2);
  expect(back).not.toHaveProperty("camera");
});

test("a flight loops only when its last view is its first, and Play names a path that cannot fly", async ({
  page,
}) => {
  test.setTimeout(120000);
  const base = studyOf("A crystal and its companion", { duration: 1 });
  await openStudy(page, {
    ...base,
    motion: "path",
    path: path([key("Only")]),
  });
  await button(page, "Play animation").click();
  await expect(animationError(page)).toHaveText(
    "Key views need at least two views to fly between.",
  );
  const open = path([key("A"), key("B", { yaw: 1, zoom: 2 })]);
  await openStudy(page, {
    ...base,
    motion: "path",
    repeat: "loop",
    path: open,
  });
  await button(page, "Play animation").click();
  await expect(animationError(page)).toContainText(
    "Repeat can loop only motion that ends where it starts",
  );
  await button(page, "+ Return to view 1").click();
  await button(page, "Play animation").click();
  await expect(button(page, "Pause")).toBeVisible();
  await expect(animationError(page)).toHaveCount(0);
  await button(page, "Pause").click();
  // A whole turn beside a closed flight loops too.
  await button(page, "Stop").click();
  await panel(page)
    .getByLabel("Animate", { exact: true })
    .selectOption("double");
  await panel(page)
    .getByLabel("Animation camera", { exact: true })
    .selectOption("path");
  await panel(page).getByLabel("Repeat", { exact: true }).selectOption("loop");
  await button(page, "Play animation").click();
  await expect(button(page, "Pause")).toBeVisible();
  await expect(animationError(page)).toHaveCount(0);
});

test("a flight's MP4 opens and ends on the frames playback shows", async ({
  page,
}) => {
  test.setTimeout(180000);
  const flight = path([
    key("A", { yaw: 0.3, pitch: 0.35 }),
    key("B", { yaw: 2, pitch: 1.2, zoom: 3, panX: 80, panY: 40, turns: 1 }),
  ]);
  await openStudy(
    page,
    studyOf("A crystal and its companion", {
      duration: 0.4,
      motion: "path",
      path: flight,
    }),
  );
  await button(page, "Play animation").click();
  await expect(button(page, "Replay")).toBeVisible({ timeout: 60000 });
  const stills: Buffer[] = [];
  for (const p of [0, 1]) {
    await seek(page, p);
    stills.push(await still(page));
  }
  await button(page, "Back to study").click();
  await openShapeExport(page);
  await page.getByLabel("Export format", { exact: true }).selectOption("mp4");
  await page.getByLabel("Export frame rate").selectOption("15");
  await page
    .getByRole("slider", { name: "Export resolution", exact: true })
    .fill("2");
  await page
    .getByRole("slider", { name: "Export quality", exact: true })
    .fill("100");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /Export MP4/ }).click();
  const file = await download;
  const saved = (await file.path())!;
  const data = probe(saved);
  if (data) {
    expect(data.frames).toBe(6);
    expect(data.durations.reduce((a, b) => a + b, 0)).toBe(400);
  }
  const video = await decodeVideo(page, await readFile(saved));
  expect(video.duration).toBeCloseTo(0.4, 3);
  const match = (k: number, reference: Buffer) =>
    frameDifference(saved, 2000, 1520, k, reference);
  const ends = [match(0, stills[0]), match(5, stills[1])];
  const crossed = [match(0, stills[1]), match(5, stills[0])];
  if (ends[0] && ends[1] && crossed[0] && crossed[1]) {
    for (const d of ends) {
      expect(d.meanDifference).toBeLessThan(
        Math.min(...crossed.map((c) => c.meanDifference)) / 3,
      );
      expect(d.unmatchedInk).toBeLessThan(0.05);
    }
    for (const d of crossed) expect(d.unmatchedInk).toBeGreaterThan(0.3);
  }
});

async function still(page: Page) {
  await page.getByRole("button", { name: "Export image" }).click();
  const event = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: /^PNG image/ }).click();
  const png = await readFile((await (await event).path())!);
  const rgba = await page.evaluate(async (input) => {
    const image = new Image();
    image.src = `data:image/png;base64,${input}`;
    await image.decode();
    const c = document.createElement("canvas");
    c.width = image.width;
    c.height = image.height;
    const g = c.getContext("2d")!;
    g.drawImage(image, 0, 0);
    const data = g.getImageData(0, 0, c.width, c.height).data;
    let text = "";
    for (let i = 0; i < data.length; i += 0x8000)
      text += String.fromCharCode(...data.subarray(i, i + 0x8000));
    return btoa(text);
  }, png.toString("base64"));
  return Buffer.from(rgba, "base64");
}
