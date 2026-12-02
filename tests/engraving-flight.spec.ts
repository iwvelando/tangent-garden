import { test, expect, type Page } from "@playwright/test";
import { choosePreset, openAnimation, playAndPause } from "./helpers";
import { settled } from "./gallery-helpers";
import { openExportSettings } from "./helpers";
import { deflateRawSync } from "node:zlib";
import { readFile } from "node:fs/promises";
import { decodePng } from "./png";
import { pngStill } from "./spatial-family-helpers";
import {
  decodedFrame,
  decodeVideo,
  frameDifference,
  probe as probeVideo,
} from "./video";
import { wireStudy } from "./study-link-wire";
import {
  cameraSource,
  composedProgress,
  flightLoops,
} from "../web/camera-composition";
import { sampleFamily, type PreparedFamily } from "../web/family-motion";
import { keyViewport, type PlanarPath } from "../web/planar-path";
import type { FamilySettings } from "../web/planar-family";
import type { Frame } from "../web/types";
import {
  sampleSpatialFamily,
  type SpatialFamilySettings,
} from "../web/spatial/family";
import { animationCamera } from "../web/spatial/animation";
import type { CameraPath } from "../web/spatial/path";

// Key-view flights over finite engravings: one progress moves the members
// and the camera; a phrase's views are its whole camera.

test("a phrase owns its camera; a flight over the still or beside a reveal takes the key-view path", () => {
  expect(cameraSource("phrase", "path")).toBe("phrase");
  expect(cameraSource("phrase", "hold")).toBe("phrase");
  expect(cameraSource("path", "hold")).toBe("path");
  expect(cameraSource("path", "current")).toBe("path");
  expect(cameraSource("reveal", "path")).toBe("path");
  expect(cameraSource("window", "path")).toBe("path");
  expect(cameraSource("reveal", "hold")).toBe("held");
  expect(cameraSource("window", "current")).toBe("held");
  // Only a flight over the frozen still returns to its start.
  expect(flightLoops("path")).toBe(true);
  for (const motion of ["reveal", "window", "phrase"]) {
    expect(flightLoops(motion)).toBe(false);
  }
});

test("the shared progress rests at the far end going back and forth and wraps in a loop", () => {
  // Independent expectations: an 8-second back-and-forth rests 1/8 of the
  // timeline at its far end, traveling the rest at a steady rate.
  const setup = { duration: 8, pace: "steady" as const };
  const backAndForth = { ...setup, repeat: "back-and-forth" as const };
  const rest = 1 / 8;
  for (const t of [0, 0.1, 0.25, 0.4]) {
    expect(composedProgress(t, backAndForth)).toBeCloseTo(
      Math.min(1, (2 * t) / (1 - rest)),
      12,
    );
  }
  expect(composedProgress(0.5, backAndForth)).toBe(1);
  expect(composedProgress(1, backAndForth)).toBe(0);
  for (const t of [0, 0.3, 0.7, 1]) {
    expect(composedProgress(t, { ...setup, repeat: "once" })).toBe(t);
    expect(composedProgress(t, { ...setup, repeat: "loop" })).toBe(t);
  }
  // Eased, the ends are still exact.
  const eased = { duration: 8, pace: "ease" as const, repeat: "loop" as const };
  expect(composedProgress(0, eased)).toBe(0);
  expect(composedProgress(1, eased)).toBe(1);
  expect(composedProgress(0.5, eased)).toBeCloseTo(0.5, 12);
});

// A planar family of five members; the frames are placeholders, since
// sampling composes the held members without reading their geometry.
const planarFrame = {} as Frame;
const planarSettings = (
  presentation: FamilySettings["presentation"],
): FamilySettings => ({
  enabled: true,
  target: "a",
  from: 0,
  to: 1,
  count: 5,
  selected: 2,
  presentation,
});
const planarMembers = Array.from({ length: 5 }, (_, id) => ({
  id,
  value: id / 4,
  frame: planarFrame,
}));
const fit = { cx: 0, cy: 0, scale: 100, span: 10 };
const planarPath: PlanarPath = {
  style: "steady",
  keys: [
    { name: "Left", x: -2, y: 0, zoom: 2 },
    { name: "Right", x: 2, y: 1, zoom: 2 },
  ],
};
const prepared = (
  mode: "reveal" | "window" | "path",
  presentation: FamilySettings["presentation"],
  repeat: "once" | "back-and-forth" | "loop" = "once",
): PreparedFamily => ({
  settings: planarSettings(presentation),
  members: planarMembers,
  setup: {
    mode,
    width: 2,
    duration: 4,
    repeat,
    pace: "steady",
    camera: mode === "path" ? "hold" : "path",
    path: planarPath,
  },
  view: fit,
  flight: { path: planarPath, fit, cyclic: repeat === "loop" },
});

test("a planar flight over the still keeps its presentation and flies the views at the family's progress", () => {
  for (const presentation of ["family", "selected"] as const) {
    const family = prepared("path", presentation);
    for (const t of [0, 0.25, 0.5, 1]) {
      const view = sampleFamily(family, planarFrame, t, 1, false, "owner");
      // The still's own presentation: no motion slices the members.
      expect(view.family!.motion).toBeUndefined();
      expect(view.family!.settings.presentation).toBe(presentation);
      expect(view.camera).toBe("current");
      // Steady, equal zooms: the center moves linearly between the views.
      expect(view.heldView!.cx).toBeCloseTo(-2 + 4 * t, 12);
      expect(view.heldView!.cy).toBeCloseTo(t, 12);
      expect(view.heldView!.scale).toBeCloseTo(200, 12);
    }
    // Exactly the key views at the ends.
    expect(
      sampleFamily(family, planarFrame, 0, 1, false, "o").heldView,
    ).toEqual(keyViewport(planarPath.keys[0], fit));
    expect(
      sampleFamily(family, planarFrame, 1, 1, false, "o").heldView,
    ).toEqual(keyViewport(planarPath.keys[1], fit));
  }
});

test("a planar reveal with the path camera moves members and camera at one progress", () => {
  const family = prepared("reveal", "family", "back-and-forth");
  for (const t of [0, 0.2, 0.4, 0.5, 0.7, 1]) {
    const view = sampleFamily(family, planarFrame, t, 1, false, "o");
    const p = composedProgress(t, family.setup);
    expect(view.progress).toBe(p);
    expect(view.family!.motion).toEqual({
      mode: "reveal",
      width: 2,
      progress: p,
    });
    expect(view.heldView!.cx).toBeCloseTo(-2 + 4 * p, 12);
  }
  // Without the path camera, the held framing stays.
  const held = {
    ...family,
    setup: { ...family.setup, camera: "hold" as const },
    flight: undefined,
  };
  expect(sampleFamily(held, planarFrame, 0.3, 1, false, "o").heldView).toBe(
    fit,
  );
});

// A spatial family of four members about one shared sphere.
const bounds = { center: { x: 1, y: 2, z: 3 }, radius: 2 };
const spatialFrame = (id: number) =>
  ({
    config: {},
    result: { bounds, id },
  }) as unknown as import("../web/spatial/types").Frame;
const spatialMembers = Array.from({ length: 4 }, (_, id) => ({
  id,
  value: id,
  frame: spatialFrame(id),
}));
const spatialSettings = (
  motion: SpatialFamilySettings["motion"],
  presentation: SpatialFamilySettings["presentation"],
): SpatialFamilySettings => ({
  enabled: true,
  target: "tube",
  from: 0.2,
  to: 1,
  count: 4,
  selected: 1,
  presentation,
  motion,
  width: 2,
});
const spatialPath: CameraPath = {
  style: "steady",
  keys: [
    { name: "", yaw: 0, pitch: 0.2, zoom: 1, panX: 0, panY: 0, turns: 0 },
    { name: "", yaw: 1, pitch: -0.4, zoom: 3, panX: 0, panY: 0, turns: 0 },
  ],
};
const held = {
  center: bounds.center,
  radius: 2,
  yaw: 0.5,
  pitch: 0.5,
  zoom: 1,
  panX: 0,
  panY: 0,
} as unknown as import("../web/spatial/renderer").View;

test("a spatial flight shows the still's slots, or a reveal's, under the key-view camera", () => {
  const config = {} as import("../web/spatial/types").SpatialConfig;
  const flight = { path: spatialPath, around: bounds, cyclic: false };
  const setup = {
    duration: 4,
    repeat: "once" as const,
    pace: "steady" as const,
  };
  for (const [presentation, slots] of [
    ["family", [0, 1, 2, 3]],
    ["selected", [1]],
  ] as const) {
    for (const t of [0, 0.5, 1]) {
      const view = sampleSpatialFamily(
        config,
        spatialSettings("path", presentation),
        spatialMembers,
        setup,
        held,
        t,
        1,
        "hold",
        flight,
      );
      expect(view.frame.result.engraving!.visible).toEqual(slots);
      expect(view.path).toBe(spatialPath);
      const camera = animationCamera(view);
      const key = spatialPath.keys[t === 1 ? 1 : 0];
      if (t !== 0.5) {
        expect([camera.yaw, camera.pitch, camera.zoom]).toEqual([
          key.yaw,
          key.pitch,
          key.zoom,
        ]);
      } else {
        expect(camera.yaw).toBeCloseTo(0.5, 12);
        expect(camera.zoom).toBeCloseTo(Math.sqrt(3), 12);
      }
    }
  }
  // A reveal beside the path: the same progress for slots and camera.
  const reveal = sampleSpatialFamily(
    config,
    spatialSettings("reveal", "family"),
    spatialMembers,
    setup,
    held,
    0.5,
    1,
    "hold",
    flight,
  );
  expect(reveal.frame.result.engraving!.visible).toEqual([0, 1]);
  expect(animationCamera(reveal).yaw).toBeCloseTo(0.5, 12);
  // One session's frames share one composed frame for each visible set, so
  // the renderer uploads the members only when the slots change.
  const flown = spatialSettings("path", "family");
  const at = (settings: SpatialFamilySettings, t: number) =>
    sampleSpatialFamily(
      config,
      settings,
      spatialMembers,
      setup,
      held,
      t,
      1,
      "hold",
      flight,
    ).frame;
  expect(at(flown, 0.2)).toBe(at(flown, 0.9));
  const revealing = spatialSettings("reveal", "family");
  expect(at(revealing, 0.4)).toBe(at(revealing, 0.45));
  expect(at(revealing, 0.4)).not.toBe(at(revealing, 0.9));
  expect(at(revealing, 0.9).result.engraving!.visible).toEqual([0, 1, 2]);
  // Another session (its own settings) composes its own.
  expect(at(spatialSettings("path", "family"), 0.2)).not.toBe(at(flown, 0.2));
  // No flight: the held camera, as before.
  const still = sampleSpatialFamily(
    config,
    spatialSettings("reveal", "family"),
    spatialMembers,
    setup,
    held,
    0.5,
    1,
    "current",
  );
  expect(still.path).toBeUndefined();
  expect(animationCamera(still).yaw).toBe(0.5);
});

// Through the 3D notebook's worker, renderer and panel.
const stage3d = (page: Page) => page.locator(".spatial-stage");
const settled3d = (page: Page) =>
  expect(stage3d(page)).toHaveAttribute("aria-busy", "false", {
    timeout: 60000,
  });
const record3d = async (page: Page) =>
  JSON.parse((await stage3d(page).getAttribute("data-engraving"))!);
const camera3d = async (page: Page) =>
  JSON.parse((await stage3d(page).getAttribute("data-camera"))!);
const family3d = async (page: Page) =>
  JSON.parse((await stage3d(page).getAttribute("data-family"))!);
async function seek3d(page: Page, to: number) {
  await page
    .getByRole("slider", { name: "Animation progress" })
    .fill(String(to));
  await expect(stage3d(page)).toHaveAttribute("data-progress", String(to), {
    timeout: 60000,
  });
}
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
// Counts the engine requests the page sends to any worker.
const countRequests = (page: Page) =>
  page.addInitScript(() => {
    (window as any).requests = 0;
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (data: any, options?: any) {
      if (typeof data?.action === "string") (window as any).requests++;
      post.call(this, data, options);
    };
  });
const requests = (page: Page) =>
  page.evaluate(() => (window as any).requests as number);
async function copiedStudy(page: Page) {
  await button(page, "Copy link").click();
  await expect(page.getByText("Link copied", { exact: true })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  return { link, study: wireStudy(new URL(link).hash.slice(3)) };
}
const range = (a: number, b: number) =>
  Array.from({ length: b - a + 1 }, (_, i) => a + i);

test("views recorded over “A knot remembers” fly over its still, beside a reveal, and leave its phrase as authored", async ({
  page,
}) => {
  test.slow();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await countRequests(page);
  await page.goto("/?study=3d");
  await settled3d(page);
  await choosePreset(page, { label: "A knot remembers" });
  await settled3d(page);
  const panel = page.locator("#spatial-animation-section");
  if ((await panel.getAttribute("open")) === null)
    await panel.locator(":scope > summary").click();
  const motion = page.getByLabel("Family motion", { exact: true });
  await expect(motion).toHaveValue("phrase");
  const authored = (await family3d(page)).phrase;
  // A flight over the still: the path is the camera.
  await motion.selectOption("path");
  await expect(panel).toContainText(
    "Fly the camera through your key views over the family as the still shows it.",
  );
  await expect(
    page.getByLabel("Animation camera", { exact: true }),
  ).toHaveCount(0);
  await page.getByLabel("Pace", { exact: true }).selectOption("steady");
  await page.getByLabel("Duration (seconds)", { exact: true }).fill("4");
  // Three views recorded from the drawing.
  const add = button(page, "+ Add the drawing's view");
  await add.click();
  const canvas = page.locator("#spatial-artwork");
  await canvas.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
  await page.keyboard.press("+");
  await add.click();
  await canvas.focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
  await page.keyboard.press("+");
  await page.keyboard.press("+");
  await add.click();
  await expect(page.getByLabel("View 3 name", { exact: true })).toBeVisible();
  const { study } = await copiedStudy(page);
  // The link keeps the views, the timing and the chosen composition. As
  // with any phrase, it records the family's only while it is the motion;
  // the study keeps it untouched.
  expect(study.family.motion).toBe("path");
  expect(study.family.phrase).toBeUndefined();
  expect((await family3d(page)).phrase).toEqual(authored);
  expect(study.animation.duration).toBe(4);
  expect(study.animation.pace).toBe("steady");
  const keys = study.animation.path.keys;
  expect(keys).toHaveLength(3);
  expect(keys[1].yaw).not.toBe(keys[0].yaw);
  expect(keys[2].zoom).toBeGreaterThan(keys[1].zoom);
  const before = await requests(page);
  await playAndPause(page);
  const all = range(0, 15);
  const at = (k: number) => [keys[k].yaw, keys[k].pitch, keys[k].zoom];
  const shown = async () => {
    const c = await camera3d(page);
    return [c.yaw, c.pitch, c.zoom];
  };
  // Each view exactly at its time; seeking backward lands between.
  for (const [value, k] of [
    [0, 0],
    [0.5, 1],
    [1, 2],
  ] as const) {
    await seek3d(page, value);
    expect(await shown()).toEqual(at(k));
    expect((await record3d(page)).visible).toEqual(all);
  }
  await seek3d(page, 0.25);
  const between = await shown();
  expect(between[2]).toBeGreaterThan(keys[0].zoom);
  expect(between[2]).toBeLessThan(keys[1].zoom);
  expect((await record3d(page)).visible).toEqual(all);
  // Frozen members: nothing was asked of the engine.
  expect(await requests(page)).toBe(before);
  // Stop returns to the study and its own camera.
  await button(page, "Stop").click();
  await expect(stage3d(page)).not.toHaveAttribute("data-mode", /./);
  // The selected member alone stays alone through the flight.
  await page
    .getByLabel("Family presentation", { exact: true })
    .selectOption("selected");
  await settled3d(page);
  await playAndPause(page);
  await seek3d(page, 0.5);
  expect((await record3d(page)).visible).toEqual([7]);
  expect(await shown()).toEqual(at(1));
  await button(page, "Stop").click();
  await page
    .getByLabel("Family presentation", { exact: true })
    .selectOption("family");
  await settled3d(page);
  // Beside a reveal, members and camera stand at one progress.
  await motion.selectOption("reveal");
  const camera = page.getByLabel("Animation camera", { exact: true });
  await camera.selectOption("path");
  await expect(panel).toContainText(
    "Flies your key views as the members change, both at one progress.",
  );
  await playAndPause(page);
  for (const [value, k, slots] of [
    [0, 0, [0]],
    [0.5, 1, range(0, 7)],
    [1, 2, all],
  ] as const) {
    await seek3d(page, value);
    expect(await shown()).toEqual(at(k));
    expect((await record3d(page)).visible).toEqual(slots);
  }
  await page
    .getByRole("button", { name: /^(Stop|Back to study)$/, exact: true })
    .click();
  // The family's own camera choice travels in the link, apart from the
  // notebook's animation camera, which older links' families never flew.
  const beside = (await copiedStudy(page)).study;
  expect(beside.family.motion).toBe("reveal");
  expect(beside.family.camera).toBe("path");
  expect(beside.animation.path.keys).toEqual(keys);
  // The phrase plays its own views as authored: the key views never
  // reach it, and choosing it lets the path camera go.
  await motion.selectOption("phrase");
  await expect(camera).toHaveCount(0);
  expect((await family3d(page)).phrase).toEqual(authored);
  expect((await family3d(page)).camera).toBeUndefined();
  await playAndPause(page);
  await seek3d(page, 0.3);
  expect((await camera3d(page)).zoom).toBe(1.4);
  expect((await record3d(page)).visible).toEqual([7]);
  expect(await requests(page)).toBe(before);
  await page
    .getByRole("button", { name: /^(Stop|Back to study)$/, exact: true })
    .click();
  await motion.selectOption("reveal");
  await expect(camera).toHaveValue("hold");
});

// The 2D notebook: the lamp's lace, sixteen caustics with member 5
// selected.
const art = (page: Page) => page.locator("#artwork");
async function camera2d(page: Page) {
  const svg = art(page);
  const scale = Number(await svg.getAttribute("data-camera-scale"));
  const [cx, cy] = (await svg.getAttribute("data-camera-center"))!
    .split(",")
    .map(Number);
  return { scale, cx, cy };
}
const shownMembers = (page: Page) =>
  art(page)
    .locator("[data-family-member]")
    .evaluateAll((ns) =>
      ns.map((n) => Number(n.getAttribute("data-family-member"))),
    );
function expectView(
  shown: { scale: number; cx: number; cy: number },
  view: { scale: number; cx: number; cy: number },
) {
  expect(shown.scale / view.scale).toBeCloseTo(1, 9);
  expect(shown.cx).toBeCloseTo(view.cx, 9);
  expect(shown.cy).toBeCloseTo(view.cy, 9);
}
// Zooms the still in toward a point of the page, as a wheel does.
async function zoomToward(page: Page, u: number, v: number, steps: number) {
  const box = (await art(page).boundingBox())!;
  await page.mouse.move(box.x + u * box.width, box.y + v * box.height);
  for (let k = 0; k < steps; k++) await page.mouse.wheel(0, -300);
  await settled(page);
}
async function openLamp(page: Page) {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await countRequests(page);
  await page.goto("/");
  await choosePreset(page, { label: "A lamp's lace" });
  await settled(page);
  await openAnimation(page);
}

test("a planar family flies its recorded views over its still, beside a reveal, and loops only once its path closes", async ({
  page,
}) => {
  test.slow();
  await openLamp(page);
  const animate = page.getByLabel("Animate", { exact: true });
  await animate.selectOption("path");
  await expect(
    page.getByLabel("Animation camera", { exact: true }),
  ).toHaveCount(0);
  await page.getByLabel("Repeat", { exact: true }).selectOption("once");
  await page.getByLabel("Pace", { exact: true }).selectOption("steady");
  await page.getByLabel("Duration (seconds)", { exact: true }).fill("4");
  const add = button(page, "+ Add the drawing's view");
  const views = [await camera2d(page)];
  await add.click();
  await zoomToward(page, 0.7, 0.4, 3);
  views.push(await camera2d(page));
  await add.click();
  await zoomToward(page, 0.3, 0.6, 4);
  views.push(await camera2d(page));
  await add.click();
  expect(views[1].scale).toBeGreaterThan(views[0].scale);
  expect(views[2].scale).toBeGreaterThan(views[1].scale);
  const { study } = await copiedStudy(page);
  expect(study.family.animation).toMatchObject({
    mode: "path",
    duration: 4,
    repeat: "once",
    pace: "steady",
  });
  expect(study.family.animation.path.keys).toHaveLength(3);
  const before = await requests(page);
  await playAndPause(page);
  const slider = page.getByRole("slider", {
    name: "Animation progress",
    exact: true,
  });
  const all = range(0, 15);
  const seek = async (value: number) => {
    await slider.fill(String(value));
    await expect
      .poll(
        async () =>
          JSON.parse((await art(page).locator("desc").first().textContent())!)
            .animation?.progress,
      )
      .toBe(value);
  };
  // The views exactly at their times, as recorded from the still.
  for (const [value, k] of [
    [0, 0],
    [0.5, 1],
    [1, 2],
  ] as const) {
    await seek(value);
    expectView(await camera2d(page), views[k]);
    expect(await shownMembers(page)).toEqual(all);
  }
  // Seeking backward lands between the first two.
  await seek(0.25);
  const between = await camera2d(page);
  expect(between.scale).toBeGreaterThan(views[0].scale);
  expect(between.scale).toBeLessThan(views[1].scale);
  expect(await requests(page)).toBe(before);
  await page
    .getByRole("button", { name: /^(Stop|Back to study)$/, exact: true })
    .click();
  // Stop returns to the still's own camera, as it was left.
  expectView(await camera2d(page), views[2]);
  // The selected member alone stays alone through the flight.
  await page
    .getByLabel("Family presentation", { exact: true })
    .selectOption("selected");
  await settled(page);
  await playAndPause(page);
  await seek(0.5);
  expect(await shownMembers(page)).toEqual([4]);
  expectView(await camera2d(page), views[1]);
  await button(page, "Stop").click();
  await page
    .getByLabel("Family presentation", { exact: true })
    .selectOption("family");
  await settled(page);
  // Beside a reveal, members and camera stand at one progress.
  await animate.selectOption("reveal");
  const camera = page.getByLabel("Animation camera", { exact: true });
  await camera.selectOption("path");
  await playAndPause(page);
  for (const [value, k, members] of [
    [0, 0, [0]],
    [0.5, 1, range(0, 7)],
    [1, 2, all],
  ] as const) {
    await seek(value);
    expectView(await camera2d(page), views[k]);
    expect(await shownMembers(page)).toEqual(members);
  }
  await page
    .getByRole("button", { name: /^(Stop|Back to study)$/, exact: true })
    .click();
  expect(await requests(page)).toBe(before);
  // A phrase opens at a held view: its views are its camera.
  await animate.selectOption("phrase");
  await expect(camera).toHaveValue("hold");
  await expect(camera.locator("option[value=path]")).toHaveCount(0);
  // Returning to the flight finds the views where they were.
  await animate.selectOption("path");
  await expect(page.getByLabel("View 3 name", { exact: true })).toBeVisible();
  // A loop must close: the last view must be the first.
  const repeat = page.getByLabel("Repeat", { exact: true });
  await repeat.selectOption("loop");
  await button(page, "Play animation").click();
  await expect(page.getByRole("alert")).toContainText(
    "Make the last key view the first, or choose Back and forth.",
  );
  await button(page, "+ Return to view 1").click();
  await playAndPause(page);
  await seek(1);
  expectView(await camera2d(page), views[0]);
  // Back in reveal, a loop is no longer offered.
  await button(page, "Stop").click();
  await animate.selectOption("reveal");
  await expect(repeat).toHaveValue("back-and-forth");
  await expect(repeat.locator("option[value=loop]")).toHaveCount(0);
});

// The lamp's lace from a link: a reveal beside two views of equal zoom,
// whose centers move linearly with the shared progress.
async function lampLink(page: Page, animation: object) {
  const { presets } = await import("../web/presets");
  const { presetStudy } = await import("../web/planar-link");
  const study = presetStudy(
    presets.findIndex((p) => p.title === "A lamp's lace"),
  );
  study.family!.animation = {
    ...study.family!.animation!,
    ...animation,
  } as never;
  await countRequests(page);
  await page.goto(
    `/#s=${deflateRawSync(
      Buffer.from(JSON.stringify({ v: 1, notebook: "2d", study })),
    ).toString("base64url")}`,
  );
  await settled(page);
  await openAnimation(page);
}
const sideways = {
  style: "steady",
  keys: [
    { name: "West", x: -0.4, y: 0.1, zoom: 2 },
    { name: "East", x: 0.5, y: -0.2, zoom: 2 },
  ],
};

test("a planar reveal's movie flies its views with the members, frame by frame, without the engine", async ({
  page,
}) => {
  test.slow();
  await page.addInitScript(() => {
    (window as any).exportSVGs = [];
    const create = URL.createObjectURL;
    URL.createObjectURL = function (blob: Blob | MediaSource) {
      if (blob instanceof Blob && blob.type === "image/svg+xml")
        void blob.text().then((text) => (window as any).exportSVGs.push(text));
      return create.call(this, blob);
    };
  });
  await lampLink(page, {
    mode: "reveal",
    camera: "path",
    duration: 1.5,
    repeat: "once",
    pace: "steady",
    path: sideways,
  });
  await expect(
    page.getByLabel("Animation camera", { exact: true }),
  ).toHaveValue("path");
  await expect(page.getByLabel("View 2 name", { exact: true })).toHaveValue(
    "East",
  );
  await openExportSettings(page);
  await page.getByLabel("Export resolution", { exact: true }).fill("1");
  await page.getByLabel("Export quality", { exact: true }).fill("80");
  await page
    .getByLabel("Export frame rate", { exact: true })
    .selectOption("15");
  const before = await requests(page);
  const download = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Export MP4 video", exact: false })
    .click();
  const path = (await (await download).path())!;
  expect((await download).suggestedFilename()).toContain("family-reveal");
  expect(await requests(page)).toBe(before);
  const svgs: string[] = await page.evaluate(() => (window as any).exportSVGs);
  // 1.5 seconds at 15 frames a second: frame i stands at progress i/22.
  expect(svgs).toHaveLength(23);
  const frames = await page.evaluate(
    (svgs) =>
      svgs.map((text) => {
        const doc = new DOMParser().parseFromString(text, "image/svg+xml");
        return {
          members: [...doc.querySelectorAll("[data-family-member]")].map((n) =>
            Number(n.getAttribute("data-family-member")),
          ),
          view: JSON.parse(doc.querySelector("desc")!.textContent!).animation
            .heldView,
        };
      }),
    svgs,
  );
  const [west, east] = sideways.keys;
  const scale = frames[0].view.scale;
  frames.forEach(({ members, view }, i) => {
    const p = i / 22;
    // Independent expectations: the reveal's prefix, and the center moving
    // linearly between two views of one zoom.
    expect(members, `frame ${i}`).toEqual(range(0, Math.floor(p * 15)));
    expect(view.cx, `frame ${i}`).toBeCloseTo(
      west.x + (east.x - west.x) * p,
      9,
    );
    expect(view.cy, `frame ${i}`).toBeCloseTo(
      west.y + (east.y - west.y) * p,
      9,
    );
    expect(view.scale / scale).toBeCloseTo(1, 12);
  });
  expect(frames[22].view).toMatchObject({ cx: east.x, cy: east.y });
  const p = probeVideo(path);
  expect(p).not.toBeNull();
  expect(p!.frames).toBe(23);
  expect(p!.durations.reduce((a, b) => a + b, 0)).toBe(1500);
  const decoded = await decodeVideo(page, await readFile(path));
  expect(decoded.duration).toBeCloseTo(1.5, 3);
  // The camera has moved and the family has grown: the ends differ.
  const rgb = decodedFrame(path, 1000, 760, 0)!;
  const first = new Uint8Array(1000 * 760 * 4);
  for (let i = 0; i < 1000 * 760; i++)
    first.set(rgb.subarray(3 * i, 3 * i + 3), 4 * i);
  expect(
    frameDifference(path, 1000, 760, 22, first)!.unmatchedInk,
  ).toBeGreaterThan(0.05);
});

test("canceling a family flight's export abandons the file and returns to the still", async ({
  page,
}) => {
  await lampLink(page, {
    mode: "path",
    camera: "hold",
    duration: 8,
    repeat: "once",
    pace: "steady",
    path: sideways,
  });
  const still = await camera2d(page);
  await openExportSettings(page);
  await page
    .getByLabel("Export frame rate", { exact: true })
    .selectOption("60");
  let downloads = 0;
  page.on("download", () => downloads++);
  await page
    .getByRole("button", { name: "Export MP4 video", exact: false })
    .click();
  const cancel = button(page, "Cancel export");
  // The views cannot change under an export.
  await expect(page.getByLabel("View 1 name", { exact: true })).toBeDisabled();
  await cancel.click();
  await expect(cancel).toHaveCount(0);
  await expect(button(page, "Stop")).toBeDisabled();
  await page.waitForTimeout(1500);
  expect(downloads).toBe(0);
  expectView(await camera2d(page), still);
  expect(await shownMembers(page)).toEqual(range(0, 15));
  // An edit afterward flies from the start, over the still.
  await page.getByLabel("View 1 name", { exact: true }).fill("Far west");
  await playAndPause(page);
  await expect(page.locator(".animation-values")).toContainText("Far west");
  expect(await shownMembers(page)).toEqual(range(0, 15));
});

// The knot's family from a link, flown over its still.
async function openKnot(page: Page, study: unknown) {
  await countRequests(page);
  await page.goto(
    `/?study=3d#s=${deflateRawSync(
      Buffer.from(JSON.stringify({ v: 1, notebook: "3d", study })),
    ).toString("base64url")}`,
  );
  await settled3d(page);
  const panel = page.locator("#spatial-animation-section");
  if ((await panel.getAttribute("open")) === null)
    await panel.locator(":scope > summary").click();
}
async function knotFlight(motion = "path") {
  const { presetStudy } = await import("../web/spatial/link");
  const s = presetStudy(0);
  s.config.construction = "orthotomic";
  s.config.samples = 240;
  s.config.lines = 12;
  s.config.adaptive = false;
  return {
    ...s,
    family: {
      enabled: true,
      target: "tube" as const,
      from: 0.3,
      to: 1.2,
      count: 5,
      selected: 2,
      presentation: "family" as const,
      motion,
      width: 3,
    },
    animation: {
      ...s.animation,
      mode: "reveal" as const,
      camera: "hold" as const,
      duration: 1,
      repeat: "once" as const,
      pace: "steady" as const,
      path: {
        style: "steady" as const,
        keys: [
          {
            name: "",
            yaw: 0.3,
            pitch: 0.75,
            zoom: 1,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "",
            yaw: 1.4,
            pitch: 0.2,
            zoom: 1.8,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "",
            yaw: 2.6,
            pitch: -0.4,
            zoom: 1.2,
            panX: 0,
            panY: 0,
            turns: 0,
          },
        ],
      },
    },
  };
}

test("a 3D family flight's movie matches its seeks frame for frame without the engine", async ({
  page,
}) => {
  test.slow();
  await openKnot(page, await knotFlight());
  await expect(page.getByLabel("Family motion", { exact: true })).toHaveValue(
    "path",
  );
  await button(page, "Play animation").click();
  await expect(button(page, "Replay")).toBeVisible();
  const refs: Uint8Array[] = [];
  for (const t of [0, 0.5, 1]) {
    await seek3d(page, t);
    await settled3d(page);
    expect((await record3d(page)).visible).toEqual(range(0, 4));
    refs.push(decodePng(await pngStill(page)).rgba);
  }
  await page
    .getByRole("button", { name: /^(Stop|Back to study)$/, exact: true })
    .click();
  const { open } = await import("./helpers");
  await open(page, "#spatial-export-settings");
  await page
    .getByRole("slider", { name: "Export resolution", exact: true })
    .fill("1");
  await page
    .locator("#spatial-animation-section")
    .getByLabel("Export frame rate", { exact: true })
    .selectOption("15");
  await page
    .getByRole("slider", { name: "Export quality", exact: true })
    .fill("100");
  const before = await requests(page);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Export MP4 video/ }).click();
  const path = (await (await download).path())!;
  expect(await requests(page)).toBe(before);
  const p = probeVideo(path);
  expect(p).toMatchObject({ width: 1000, height: 760, frames: 15 });
  expect(p!.durations.reduce((a, b) => a + b, 0)).toBe(1000);
  // Frames 0, 7 and 14 stand at the three views: each matches its own seek
  // within the encoder's loss, which grows with the ink a closer view
  // shows, and lies far from the other views' seeks.
  for (const [k, index] of [0, 7, 14].entries()) {
    const d = frameDifference(path, 1000, 760, index, refs[k])!;
    expect(d.meanDifference).toBeLessThan(5);
    expect(d.unmatchedInk).toBeLessThan(0.03);
    for (const [j, other] of refs.entries())
      if (j !== k)
        expect(
          frameDifference(path, 1000, 760, index, other)!.meanDifference,
        ).toBeGreaterThan(2 * d.meanDifference);
  }
  expect(
    frameDifference(path, 1000, 760, 14, refs[0])!.unmatchedInk,
  ).toBeGreaterThan(0.05);
  const decoded = await decodeVideo(page, await readFile(path));
  expect(decoded.duration).toBeCloseTo(1, 3);
});

test("a 3D family flight loops only once its last view is its first", async ({
  page,
}) => {
  const study = await knotFlight();
  study.animation.repeat = "loop" as never;
  await openKnot(page, study);
  await expect(page.getByLabel("Repeat", { exact: true })).toHaveValue("loop");
  await button(page, "Play animation").click();
  await expect(page.locator("#spatial-animation-section")).toContainText(
    "the camera at the end is not the camera at the start. Make the last key view the first, with whole turns, or choose Back and forth.",
  );
  await button(page, "+ Return to view 1").click();
  const before = await requests(page);
  await playAndPause(page);
  await seek3d(page, 1);
  const end = await camera3d(page);
  expect([end.yaw, end.pitch, end.zoom]).toEqual([0.3, 0.75, 1]);
  expect(await requests(page)).toBe(before);
  // A reveal cannot return to its start: no loop is offered.
  await button(page, "Stop").click();
  await page
    .getByLabel("Family motion", { exact: true })
    .selectOption("reveal");
  await expect(
    page.getByLabel("Repeat", { exact: true }).locator("option[value=loop]"),
  ).toHaveCount(0);
});

// A family on main held its view whatever the notebook's animation camera
// was, so an older link whose source flew key views still holds.
test("an older 3D link's family holds its view though the notebook's camera flew key views", async ({
  page,
}) => {
  const study = await knotFlight("reveal");
  study.animation.camera = "path" as never;
  await openKnot(page, study);
  const camera = page.getByLabel("Animation camera", { exact: true });
  await expect(camera).toHaveValue("hold");
  await playAndPause(page);
  const views = [];
  for (const t of [0, 0.5, 1]) {
    await seek3d(page, t);
    const c = await camera3d(page);
    views.push([c.yaw, c.pitch, c.zoom]);
  }
  expect(views[1]).toEqual(views[0]);
  expect(views[2]).toEqual(views[0]);
  // Without views, it plays as before rather than asking for them.
  study.animation.path.keys = [];
  await page.goto("about:blank");
  await openKnot(page, study);
  await playAndPause(page);
  await seek3d(page, 1);
  expect((await record3d(page)).visible).toEqual(range(0, 4));
});

test("family flight links keep their views, composition and timing, and refuse what cannot play", async () => {
  const { presets } = await import("../web/presets");
  const { presetStudy, planarStudy } = await import("../web/planar-link");
  const { readStudyLink, writeStudyLink } = await import("../web/study-link");
  const lamp = presetStudy(
    presets.findIndex((p) => p.title === "A lamp's lace"),
  );
  // The preset's own setup has no path, and still opens as it did.
  expect(lamp.family!.animation!.path).toBeUndefined();
  expect(planarStudy(lamp)).toEqual(lamp);
  const flown = structuredClone(lamp);
  flown.family!.animation = {
    ...flown.family!.animation!,
    mode: "path",
    repeat: "loop",
    path: {
      style: "smooth",
      ease: true,
      easingFactor: 0.75,
      keys: [
        { name: "West", x: -0.4, y: 0.1, zoom: 2 },
        { name: "East", x: 0.5, y: -0.2, zoom: 3, leg: 2 },
      ],
    },
  };
  const read = await readStudyLink(await writeStudyLink("2d", flown));
  expect(planarStudy(read.study).family).toEqual(flown.family);
  const beside = structuredClone(flown);
  beside.family!.animation = {
    ...beside.family!.animation!,
    mode: "window",
    camera: "path",
    repeat: "back-and-forth",
  };
  expect(planarStudy(beside).family).toEqual(beside.family);
  const refused = (change: (a: any) => void, message: RegExp) => {
    const s = structuredClone(flown) as any;
    change(s.family.animation);
    expect(() => planarStudy(s)).toThrow(message);
  };
  // Only a flight over the still returns to its start.
  refused(
    (a) => (a.mode = "reveal"),
    /family\.animation\.repeat loops only a flight through key views/,
  );
  // A phrase's views are its camera.
  refused((a) => {
    a.mode = "phrase";
    a.repeat = "once";
    a.camera = "path";
    a.phrase = {
      opening: { first: 1, last: 16 },
      phases: [{ name: "Hold", duration: 1, pace: "steady" }],
    };
  }, /family\.animation\.camera cannot fly key views while a phrase plays/);
  refused(
    (a) => (a.path.keys[1].zoom = 2000),
    /family\.animation\.path\.keys\[1\]\.zoom/,
  );
  refused(
    (a) => (a.path.keys[0].leg = 2),
    /family\.animation\.path\.keys\[0\]\.leg must be 1/,
  );
  refused((a) => (a.camera = "fit"), /family\.animation\.camera/);

  // The 3D notebook keeps the views in its animation and the motion in
  // the family, which loops while it flies over the still.
  const { spatialStudy } = await import("../web/spatial/link");
  const knot = await knotFlight();
  const looped = structuredClone(knot);
  looped.animation.repeat = "loop" as never;
  const again = spatialStudy(
    (await readStudyLink(await writeStudyLink("3d", looped))).study,
  );
  expect(again.family).toEqual(looped.family);
  expect(again.animation.path).toEqual(looped.animation.path);
  expect(again.animation.repeat).toBe("loop");
  expect(() =>
    spatialStudy({
      ...looped,
      family: { ...looped.family, motion: "reveal" },
    }),
  ).toThrow(/animation\.repeat loops only/);
  expect(() =>
    spatialStudy({
      ...looped,
      family: { ...looped.family, enabled: false },
    }),
  ).toThrow(/animation\.repeat loops only/);
  // The family's path camera beside a reveal is its own field.
  const revealed = await knotFlight("reveal");
  (revealed.family as any).camera = "path";
  expect(
    spatialStudy(
      (await readStudyLink(await writeStudyLink("3d", revealed))).study,
    ).family,
  ).toEqual(revealed.family);
  expect(() =>
    spatialStudy({
      ...revealed,
      family: { ...revealed.family, motion: "phrase" },
    }),
  ).toThrow(/family\.camera cannot fly key views while a phrase plays/);
});

test("a sheet's grid engraving flies its views beside a reveal without the engine", async ({
  page,
}) => {
  await countRequests(page);
  await page.goto("/?study=3d");
  await settled3d(page);
  await choosePreset(page, { label: "A surface remembers its bending" });
  await settled3d(page);
  const panel = page.locator("#spatial-animation-section");
  if ((await panel.getAttribute("open")) === null)
    await panel.locator(":scope > summary").click();
  await expect(page.getByLabel("Family motion", { exact: true })).toHaveValue(
    "reveal",
  );
  const camera = page.getByLabel("Animation camera", { exact: true });
  // The preset keeps its own camera until another is chosen.
  await expect(camera).toHaveValue("current");
  await camera.selectOption("path");
  await page.getByLabel("Repeat", { exact: true }).selectOption("once");
  const add = button(page, "+ Add the drawing's view");
  await add.click();
  const canvas = page.locator("#spatial-artwork");
  await canvas.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("+");
  await add.click();
  const before = await requests(page);
  await playAndPause(page);
  const shown = async () => {
    const c = await camera3d(page);
    return [c.yaw, c.pitch, c.zoom];
  };
  await seek3d(page, 0);
  const first = await shown();
  expect((await record3d(page)).visible).toEqual([0]);
  await seek3d(page, 1);
  const last = await shown();
  expect((await record3d(page)).visible).toEqual(range(0, 31));
  expect(last[0]).not.toBe(first[0]);
  expect(last[2]).toBeGreaterThan(first[2]);
  // Halfway, both stand at one progress: half the slots, between views.
  await seek3d(page, 0.5);
  expect((await record3d(page)).visible).toEqual(range(0, 15));
  const middle = await shown();
  expect(middle[2]).toBeGreaterThan(first[2]);
  expect(middle[2]).toBeLessThan(last[2]);
  expect(await requests(page)).toBe(before);
});
