import { test, expect, type Page, type Locator } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { decodedFrame, decodeVideo, probe } from "./video";
import { wireStudy } from "./study-link-wire";
import { chooseColorScheme } from "./helpers";
import {
  checkSplitWorkspace,
  checkStagePlayer,
  splitSizes,
} from "./workspace-checks";

// Three bodies in space (T4.2, #556): the study's model and camera rules
// worked by hand, then its production path in the browser through the real
// worker: entry from the 3D gallery over the retained study, moments
// against the immutable history under each frame and camera mode, the
// camera's independence from the physics, edits of every component,
// refusals and restoration, a terminal encounter, links and exports. The
// integration's laws, limits and reference agreement are engine/threebody's
// tests.

const title = "Three bodies in space";
const triple = "A pair tipped by a distant third";
const twisted = "A figure-eight twisted out of its plane";
const lifted = "Burrau's problem, lifted into space";
const flat = "The figure-eight, seen in space";

type V = { x: number; y: number; z: number };
type View = {
  yaw: number;
  pitch: number;
  zoom: number;
  panX: number;
  panY: number;
};
// A point on the page by the record's frame and a view, written out from
// the turntable's rows rather than taken from the page's code.
function onPage(
  frame: { center: V; radius: number },
  view: View,
  r: V,
  o: V = { x: 0, y: 0, z: 0 },
) {
  const d = {
    x: r.x - o.x - frame.center.x,
    y: r.y - o.y - frame.center.y,
    z: r.z - o.z - frame.center.z,
  };
  const [c, s, a, b] = [
    Math.cos(view.yaw),
    Math.sin(view.yaw),
    Math.cos(view.pitch),
    Math.sin(view.pitch),
  ];
  const right = c * d.x + s * d.z,
    up = b * s * d.x + a * d.y - b * c * d.z;
  const u = (view.zoom * 760) / (2.32 * frame.radius);
  return { x: 500 + (right + view.panX) * u, y: 380 - (up + view.panY) * u };
}
// The center of mass of bodies 1 and 2, the pair frame's origin.
const pairCenter = (masses: number[], rs: V[]) => {
  const m = masses[0] + masses[1];
  return {
    x: (masses[0] * rs[0].x + masses[1] * rs[1].x) / m,
    y: (masses[0] * rs[0].y + masses[1] * rs[1].y) / m,
    z: (masses[0] * rs[0].z + masses[1] * rs[1].z) / m,
  };
};

test("refusals, the orbit and the camera's moves follow their rules", async () => {
  const {
    refusedSpaceField,
    shownView,
    switchSpaceConfiguration,
    spaceConfigurationStudy,
    spacePresets,
  } = await import("../web/threebody/space-model");
  const { orbitBy, panBy, zoomAt, keyView } =
    await import("../web/threebody/SpaceDrawing");
  // A refusal names the control: a coordinate its own, z included.
  expect(refusedSpaceField("bodies.1.position.z")).toBe("position-1-z");
  expect(refusedSpaceField("bodies.2.velocity.z")).toBe("velocity-2-z");
  expect(refusedSpaceField("bodies.2.velocity")).toBe("velocity-2-x");
  expect(refusedSpaceField("duration")).toBe("duration");
  expect(refusedSpaceField("samples")).toBeUndefined();
  // The orbit turns from the manual camera by the motion's progress, a
  // whole turn by its end; held, or outside a motion, the manual camera.
  const v = { yaw: 0.4, pitch: 0.3, zoom: 2, panX: 0.1, panY: -0.2 };
  expect(shownView(v, "orbit", 0.25)).toEqual({ ...v, yaw: 0.4 + Math.PI / 2 });
  expect(shownView(v, "orbit", undefined)).toBe(v);
  expect(shownView(v, "hold", 0.25)).toBe(v);
  // A configuration switch takes the new case's state, frame, camera mode
  // and view, and keeps the trails, path, triangle and weight.
  const s = {
    ...spaceConfigurationStudy("inclined-triple"),
    trail: "whole" as const,
    window: 7,
    ghost: false,
    triangle: true,
    weight: "bold" as const,
    duration: 5,
  };
  const next = switchSpaceConfiguration(s, "spatial-pythagorean");
  expect(next).toEqual({
    ...spaceConfigurationStudy("spatial-pythagorean"),
    trail: "whole",
    window: 7,
    ghost: false,
    triangle: true,
    weight: "bold",
  });
  expect(spacePresets.map((p) => p.study.configuration)).toEqual([
    "inclined-triple",
    "twisted-eight",
    "spatial-pythagorean",
    "twisted-eight",
    "woven-shell",
    "polar-shell",
    "earth-moon-sun",
    "figure-eight-in-plane",
  ]);
  // A drag orbits by 0.008 radians a pixel and stops short of overhead.
  expect(orbitBy(v, 100, 0)).toEqual({ ...v, yaw: 0.4 + 0.8 });
  expect(orbitBy(v, 0, 1000).pitch).toBe(1.5);
  // Zooming keeps the page point under the pointer showing the same place,
  // and panning moves the drawing by the page distance dragged.
  const frame = {
    center: { x: 0.2, y: -0.1, z: 0.3 },
    radius: 2,
    follow: false,
  };
  const p = { x: 0.7, y: -0.4, z: 0.25 };
  const at = onPage(frame, v, p);
  const zoomed = zoomAt(frame, v, at, 2.5);
  expect(zoomed.zoom).toBe(5);
  const after = onPage(frame, zoomed, p);
  expect(after.x).toBeCloseTo(at.x, 9);
  expect(after.y).toBeCloseTo(at.y, 9);
  const panned = onPage(frame, panBy(frame, v, 30, -12), p);
  expect(panned.x - at.x).toBeCloseTo(30, 9);
  expect(panned.y - at.y).toBeCloseTo(-12, 9);
  expect(zoomAt(frame, v, at, 1e6).zoom).toBe(100);
  expect(zoomAt(frame, v, at, 1e-6).zoom).toBe(0.2);
  expect(keyView(frame, v, "ArrowLeft", false)!.yaw).toBeCloseTo(0.3, 12);
  expect(keyView(frame, v, "ArrowUp", true)!.panY).toBeCloseTo(
    -0.2 + (2 * 0.05) / 2,
    12,
  );
  expect(keyView(frame, v, "a", false)).toBeUndefined();
});

test("frames fit their declared samples, the pair frame follows its pair, and the plane's disc is the declared one", async () => {
  const { spaceFrameOf, originAt, planeDisc, spaceGeometryOf } =
    await import("../web/threebody/SpaceDrawing");
  const v = (x: number, y: number, z: number) => ({ x, y, z });
  // Three samples: all close at first, then body 3 far out along z.
  const positions = [
    [v(-1, 0, 0), v(1, 0, 0), v(0, 1, 0)],
    [v(-1, 0.5, 0), v(1, 0.5, 0), v(0, 1, 0)],
    [v(-0.5, 0, 0), v(1.5, 0, 0), v(0, 0, 9)],
  ];
  const velocities = [v(0, -1, 0), v(0, 1, 0), v(0, 0, 0)];
  const h = {
    times: [0, 1, 2],
    available: 3,
    paths: [0, 1, 2].map((i) => ({
      positions: positions.map((p) => p[i]),
      velocities: positions.map(() => velocities[i]),
    })),
    final: { time: 2, positions: positions[2], velocities },
    diagnostics: { plane: { center: v(0, 0, 0), normal: v(0, 0, 2) } },
  } as any;
  const masses = [0.25, 0.25, 0.5];
  // The whole history fits body 3's flight; the close dance leaves it out.
  const whole = spaceFrameOf(h, masses, "whole");
  expect(whole.center).toEqual(v(0.25, 0.5, 4.5));
  expect(whole.radius).toBeCloseTo(Math.hypot(2.5, 1, 9) / 2, 12);
  const close = spaceFrameOf(h, masses, "close");
  expect(close.center).toEqual(v(0, 0.5, 0));
  expect(close.radius).toBeCloseTo(Math.hypot(2, 1, 0) / 2, 12);
  // The pair frame measures bodies 1 and 2 from their center of mass.
  const pair = spaceFrameOf(h, masses, "pair");
  expect(pair.follow).toBe(true);
  expect(originAt(h, masses, true, 2)).toEqual(v(0.5, 0, 0));
  expect(originAt(h, masses, false, 2)).toEqual(v(0, 0, 0));
  expect(pair.center).toEqual(v(0, 0, 0));
  expect(pair.radius).toBeCloseTo(1, 12);
  // Drawn in the pair frame, the pair's samples stand symmetric about the
  // page's middle at every moment, however the pair moves.
  const view = { yaw: 0, pitch: 0, zoom: 1, panX: 0, panY: 0 };
  const g = spaceGeometryOf(h, masses, pair, view);
  for (let k = 0; k < 3; k++) {
    expect(g.xy[0][2 * k] + g.xy[1][2 * k]).toBeCloseTo(1000, 3);
    expect(g.xy[0][2 * k + 1] + g.xy[1][2 * k + 1]).toBeCloseTo(760, 3);
  }
  // The disc: the history's plane through the shown center of mass, or,
  // following the pair, the plane of its starting orbit through the origin.
  expect(planeDisc(h, masses, whole, 2)).toEqual({
    center: v(0.25, 0, 4.5),
    normal: v(0, 0, 1),
    radius: whole.radius,
  });
  expect(planeDisc(h, masses, pair, 2)).toEqual({
    center: v(0, 0, 0),
    normal: v(0, 0, 1),
    radius: pair.radius,
  });
});

test("a trail keeps samples half a page unit apart and stays within that of every sample", async () => {
  const { spaceFrameOf, spaceGeometryOf } =
    await import("../web/threebody/SpaceDrawing");
  // Part of a helix in 4,000 samples, a fifth of a page unit apart or so,
  // drawn tilted.
  const n = 4000;
  const at = (k: number, phase: number) => {
    const t = (k / (n - 1)) * 0.6 * Math.PI + phase;
    return { x: Math.cos(t), y: Math.sin(t), z: (0.05 * k) / n };
  };
  const path = (phase: number) => ({
    positions: Array.from({ length: n }, (_, k) => at(k, phase)),
    velocities: Array.from({ length: n }, () => ({ x: 0, y: 0, z: 0 })),
  });
  const paths = [0, 2, 4].map(path);
  const h = {
    times: Array.from({ length: n }, (_, k) => k),
    available: n,
    paths,
    final: {
      time: n - 1,
      positions: paths.map((p) => p.positions[n - 1]),
      velocities: paths.map((p) => p.velocities[n - 1]),
    },
  } as any;
  const masses = [1 / 3, 1 / 3, 1 / 3];
  const frame = spaceFrameOf(h, masses, "whole");
  const g = spaceGeometryOf(h, masses, frame, {
    yaw: 0.4,
    pitch: 0.7,
    zoom: 1,
    panX: 0,
    panY: 0,
  });
  const xy = g.xy[0],
    kept = [...g.kept[0]];
  expect(kept[0]).toBe(0);
  expect(kept.at(-1)).toBe(n - 1);
  const p = (k: number) => [xy[2 * k], xy[2 * k + 1]];
  for (let j = 1; j < kept.length - 1; j++) {
    const [a, b] = [p(kept[j - 1]), p(kept[j])];
    expect(Math.hypot(b[0] - a[0], b[1] - a[1])).toBeGreaterThanOrEqual(0.5);
  }
  // Every sample left out lies within about half a unit of the chord that
  // replaces it.
  let worst = 0;
  for (let j = 1; j < kept.length; j++) {
    const [a, b] = [p(kept[j - 1]), p(kept[j])];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let k = kept[j - 1] + 1; k < kept[j]; k++) {
      const q = p(k);
      const d = len
        ? Math.abs(
            (b[0] - a[0]) * (a[1] - q[1]) - (a[0] - q[0]) * (b[1] - a[1]),
          ) / len
        : Math.hypot(q[0] - a[0], q[1] - a[1]);
      worst = Math.max(worst, d);
    }
  }
  expect(worst).toBeLessThanOrEqual(0.6);
  expect(kept.length).toBeLessThan(n);
});

const art = (d: Locator) => d.locator("#threebody-space-artwork");
const ready = (d: Locator) =>
  expect(art(d)).toHaveAttribute("aria-busy", "false", { timeout: 30_000 });
const status = (d: Locator) => d.locator(".threebody-status");
const slider = (d: Locator) =>
  d.getByRole("slider", { name: "Animation progress" });
const bodyField = (d: Locator, body: number, label: string) =>
  d
    .locator(`fieldset.threebody-body[data-body="${body}"]`)
    .getByLabel(label, { exact: true });
const refusal = (d: Locator, text: RegExp | string) =>
  d.locator(".field-error", { hasText: text });
const fact = (d: Locator, name: string) =>
  d.locator(".threebody-facts dt", { hasText: name }).locator("+ dd");
async function settled3d(page: Page) {
  await expect(page.locator(".spatial-stage")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 30_000 },
  );
}
async function openStudy(page: Page, name = triple) {
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  await gallery
    .locator(`[data-threebody-example][data-example-title="${name}"]`)
    .click();
  await gallery.waitFor({ state: "hidden" });
  const d = page.getByRole("dialog", { name: title });
  await ready(d);
  return d;
}
// The drawing's parts: each body's trail vertex count, its marker's page
// position, fill and drawing order, and the ghosts, plane, triangle and any
// text.
async function picture(d: Locator) {
  return art(d).evaluate((svg) => ({
    trails: [...svg.querySelectorAll("path[data-role=trail]")].map(
      (p) => (p.getAttribute("d") ?? "").split(/[ML]/).length - 1,
    ),
    trailPaths: [...svg.querySelectorAll("path[data-role=trail]")].map((p) =>
      p.getAttribute("d"),
    ),
    heads: Object.fromEntries(
      [...svg.querySelectorAll("circle[data-role=body]")].map((c) => [
        Number(c.getAttribute("data-body")),
        {
          x: Number(c.getAttribute("cx")),
          y: Number(c.getAttribute("cy")),
          fill: c.getAttribute("fill"),
        },
      ]),
    ) as Record<number, { x: number; y: number; fill: string }>,
    order: [...svg.querySelectorAll("circle[data-role=body]")].map((c) =>
      Number(c.getAttribute("data-body")),
    ),
    ghost: svg.querySelector("path[data-role=ghost]")?.getAttribute("d"),
    ghosts: svg.querySelectorAll("path[data-role=ghost]").length,
    plane: svg.querySelectorAll("[data-role=plane]").length,
    triangle: svg.querySelectorAll("[data-role=triangle]").length,
    text: svg.querySelectorAll("text").length,
  }));
}
// The still's SVG and its record.
async function still(page: Page, d: Locator) {
  const download = page.waitForEvent("download");
  await d.getByRole("button", { name: /Export image/ }).click();
  await page.getByRole("menuitem", { name: /SVG/ }).click();
  const file = await download;
  const svg = Buffer.concat(
    await (await file.createReadStream()).toArray(),
  ).toString("utf8");
  const record = JSON.parse(
    svg
      .match(/<desc>([^<]*)<\/desc>/)![1]
      .replaceAll("&quot;", '"')
      .replaceAll("&amp;", "&"),
  );
  return { svg, record };
}
async function seek(d: Locator, p: number) {
  await slider(d).fill(String(p));
  await expect(slider(d)).toHaveValue(String(p));
  await ready(d);
}
// Every message the page sends a worker, counted.
async function countPosts(page: Page) {
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    (window as any).posts = 0;
    Worker.prototype.postMessage = function (
      this: Worker,
      ...args: Parameters<Worker["postMessage"]>
    ) {
      (window as any).posts++;
      return post.apply(this, args);
    };
  });
}
const posts = (page: Page) => page.evaluate(() => (window as any).posts);
// Where each marker stands by the record: the shown state through the
// shown camera, from the frame's origin at that moment.
function expectedHeads(record: any) {
  const masses = record.bodies.map((b: any) => b.mass);
  const o = record.frame.follows
    ? pairCenter(masses, record.shown.positions)
    : undefined;
  return record.shown.positions.map((r: V) =>
    onPage(record.frame, record.shownView, r, o),
  );
}
async function expectHeadsAtRecord(d: Locator, record: any) {
  const { heads, order } = await picture(d);
  expectedHeads(record).forEach((at: { x: number; y: number }, i: number) => {
    expect(heads[i + 1].x).toBeCloseTo(at.x, 1);
    expect(heads[i + 1].y).toBeCloseTo(at.y, 1);
  });
  // Markers are drawn farthest first, so the nearest covers the others:
  // toward the viewer is (−cos φ sin ψ, sin φ, cos φ cos ψ).
  const { yaw, pitch } = record.shownView;
  const toward = (r: V) =>
    -Math.cos(pitch) * Math.sin(yaw) * r.x +
    Math.sin(pitch) * r.y +
    Math.cos(pitch) * Math.cos(yaw) * r.z;
  const masses = record.bodies.map((b: any) => b.mass);
  const o = record.frame.follows
    ? pairCenter(masses, record.shown.positions)
    : { x: 0, y: 0, z: 0 };
  const depth = (i: number) => {
    const r = record.shown.positions[i - 1];
    return toward({ x: r.x - o.x, y: r.y - o.y, z: r.z - o.z });
  };
  for (let j = 1; j < order.length; j++)
    expect(depth(order[j])).toBeGreaterThanOrEqual(depth(order[j - 1]) - 1e-9);
}

test("the study opens from the 3D gallery over an untouched study and returns to it", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await settled3d(page);
  const samples = page.getByLabel("Curve samples", { exact: true });
  const before = await samples.inputValue();
  const d = await openStudy(page);
  // The opening view: faint whole paths, the plane, the markers and
  // one-vertex trails, geometry only, in the pair's frame.
  const p = await picture(d);
  expect(Object.keys(p.heads)).toEqual(["1", "2", "3"]);
  expect(p.ghosts).toBe(3);
  expect(p.trails).toEqual([1, 1, 1]);
  expect(p.plane).toBe(1);
  expect(p.triangle).toBe(0);
  expect(p.text).toBe(0);
  await expect(d.getByLabel("Frame", { exact: true })).toHaveValue("pair");
  await expect(d.locator(".threebody-frame-note")).toContainText(
    "Following the center of mass of bodies 1 and 2",
  );
  await expect(status(d)).toHaveText(
    "The integration reached the end at t = 100.",
  );
  await expect(
    fact(d, "Farthest any body is from the history's plane"),
  ).toHaveText(/^0\.376 at t = /);
  await d.getByRole("button", { name: "Return to study", exact: true }).click();
  await expect(d).toBeHidden();
  await expect(samples).toHaveValue(before);
  await expect(
    page.getByRole("button", { name: "Browse notebook examples" }),
  ).toBeFocused();
});

test("the 3D gallery offers every spatial three-body study with a current thumbnail, beside the notebook's own", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  const cards = gallery.locator("[data-threebody-example]");
  await expect(cards).toHaveCount(8);
  expect(
    await cards.evaluateAll((c) =>
      c.map((e) => e.getAttribute("data-example-title")),
    ),
  ).toEqual([
    triple,
    twisted,
    lifted,
    "A twisted eight opens into a flower",
    "A woven shell",
    "A shell woven over the poles",
    "The Earth, the Moon and the Sun",
    flat,
  ]);
  for (const card of await cards.all()) {
    await card.scrollIntoViewIfNeeded();
    await expect(card.locator(".example-thumb")).toHaveAttribute(
      "data-state",
      "ready",
    );
    await expect(card.locator(".example-thumb svg text")).toHaveCount(0);
  }
  // The 2D gallery's three bodies are the planar study's own.
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await expect(
    gallery.locator(`[data-threebody-example][data-example-title="${triple}"]`),
  ).toHaveCount(0);
});

test("first, intermediate and last moments are the history's, through each frame and camera", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.goto("/?study=3d");
  const d = await openStudy(page);
  const first = await still(page, d);
  const { record } = first;
  expect(first.svg).not.toMatch(/<text/);
  expect(record.kind).toBe("three-bodies-in-space");
  expect(record.configuration).toBe("inclined-triple");
  expect(record.edited).toBe(false);
  expect(record.samples).toMatchObject({ count: 20000, available: 20000 });
  expect(record.frame.follows).toEqual([1, 2]);
  // The first moment is the initial state itself, in the pair's frame.
  expect(record.shown).toMatchObject({ sample: 0, time: 0 });
  record.shown.positions.forEach((v: V, i: number) =>
    expect(v).toEqual(record.bodies[i].position),
  );
  await expectHeadsAtRecord(d, record);
  // The pair frame keeps the pair's center where the frame put it.
  const inks = Object.values((await picture(d)).heads).map((h) => h.fill);
  expect(new Set(inks).size).toBe(3);
  for (const p of [0.4, 1]) {
    await seek(d, p);
    const { record: r } = await still(page, d);
    if (p === 1) {
      expect(r.shown.time).toBe(r.final.time);
      expect(r.shown.positions).toEqual(r.final.positions);
    } else {
      const k = Math.floor((p * 100) / (100 / 19999) + 1e-9);
      expect(r.shown.sample).toBe(k);
      expect(r.shown.time).toBeCloseTo((100 * k) / 19999, 12);
    }
    await expectHeadsAtRecord(d, r);
    // Each body keeps its ink wherever it has moved.
    expect(Object.values((await picture(d)).heads).map((h) => h.fill)).toEqual(
      inks,
    );
  }
  // The whole history's frame, and then the orbit: an intermediate moment
  // is drawn through the view turned by its progress, and the history
  // does not change.
  await d.getByLabel("Frame", { exact: true }).selectOption("whole");
  await d
    .getByLabel("Camera while playing", { exact: true })
    .selectOption("orbit");
  await seek(d, 0.25);
  const { record: turned } = await still(page, d);
  expect(turned.frame.follows).toBeUndefined();
  expect(turned.camera).toBe("orbit");
  expect(turned.shownView.yaw).toBeCloseTo(turned.view.yaw + Math.PI / 2, 12);
  expect(turned.shownView.pitch).toBe(turned.view.pitch);
  await expectHeadsAtRecord(d, turned);
  // Stop returns to the manual camera.
  await d.getByRole("button", { name: "Stop motion" }).click();
  await expect(art(d)).toHaveAttribute(
    "data-view",
    JSON.stringify(turned.view),
  );
});

test("turning, panning and zooming move the drawing, never the physics or the worker", async ({
  page,
}) => {
  await countPosts(page);
  await page.goto("/?study=3d");
  const d = await openStudy(page, twisted);
  await seek(d, 0.3);
  const { record: before } = await still(page, d);
  const facts = await d.locator(".threebody-facts").innerText();
  const sent = await posts(page);
  const drawn = await picture(d);
  const box = (await art(d).boundingBox())!;
  // A drag orbits, shift-drag pans, the wheel zooms, keys and named views
  // turn.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    box.x + box.width / 2 + 120,
    box.y + box.height / 2 + 40,
  );
  await page.mouse.up();
  const orbited = await picture(d);
  expect(orbited.ghost).not.toBe(drawn.ghost);
  await page.keyboard.down("Shift");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 50, box.y + box.height / 2);
  await page.mouse.up();
  await page.keyboard.up("Shift");
  await page.mouse.wheel(0, -200);
  await art(d).focus();
  await page.keyboard.press("ArrowLeft");
  await d.getByRole("button", { name: "Top", exact: true }).click();
  const { record: after } = await still(page, d);
  expect(after.shownView).not.toEqual(before.shownView);
  expect(after.shownView.pitch).toBe(1.5);
  expect(after.shown).toEqual(before.shown);
  expect(after.final).toEqual(before.final);
  expect(after.quality).toEqual(before.quality);
  await expectHeadsAtRecord(d, after);
  expect(await d.locator(".threebody-facts").innerText()).toBe(facts);
  await expect(slider(d)).toHaveValue("0.3");
  // Home and Reset view return to the opening view.
  await art(d).focus();
  await page.keyboard.press("Home");
  const { record: home } = await still(page, d);
  expect(home.view).toEqual({
    yaw: 2.1,
    pitch: 0.9,
    zoom: 1.5,
    panX: 0,
    panY: 0,
  });
  expect((await picture(d)).ghost).toBe(drawn.ghost);
  // Exports count no worker messages; the camera asked for nothing.
  expect(await posts(page)).toBe(sent);
});

test("scrubbing never makes a button blink", async ({ page }) => {
  await page.goto("/?study=3d");
  const d = await openStudy(page, lifted);
  await page.evaluate(() => {
    const log: string[] = [];
    (window as any).blinks = log;
    const dialog = document.querySelector("dialog.threebody")!;
    new MutationObserver((m) =>
      m.forEach((r) => log.push((r.target as Element).textContent ?? "")),
    ).observe(dialog, {
      subtree: true,
      attributes: true,
      attributeFilter: ["disabled"],
    });
  });
  const box = (await slider(d).boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 20; i++)
    await page.mouse.move(box.x + (box.width * i) / 20, box.y + box.height / 2);
  await page.mouse.up();
  expect(await page.evaluate(() => (window as any).blinks)).toEqual([
    "Stop motion",
  ]);
  await expect(art(d)).toHaveAttribute("aria-busy", "false");
});

test("playback runs the physical clock once with the orbit, pauses, resumes and stops on the manual camera", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  const d = await openStudy(page, lifted);
  await expect(
    d.getByLabel("Camera while playing", { exact: true }),
  ).toHaveValue("orbit");
  await d.getByLabel("Speed", { exact: true }).fill("20");
  const opening = await art(d).getAttribute("data-view");
  const before = (await picture(d)).heads;
  await d.getByRole("button", { name: "Play motion" }).click();
  await d.getByRole("button", { name: "Pause motion" }).click();
  const paused = (await picture(d)).heads;
  expect(paused).not.toEqual(before);
  // Paused mid-orbit, the camera has turned from the manual one.
  expect(await art(d).getAttribute("data-view")).not.toBe(opening);
  await expect(d.locator(".threebody-clock")).toContainText("Paused");
  await page.waitForTimeout(300);
  expect((await picture(d)).heads).toEqual(paused);
  await d.getByRole("button", { name: "Resume motion" }).click();
  await expect(d.getByRole("button", { name: "Play motion" })).toBeVisible({
    timeout: 10_000,
  });
  await expect(slider(d)).toHaveValue("1");
  await expect(d.locator(".threebody-clock")).toContainText(
    /t = 43\.12\d* of 43\.12/,
  );
  await d.getByRole("button", { name: "Stop motion" }).click();
  await expect(slider(d)).toHaveValue("0");
  expect((await picture(d)).heads).toEqual(before);
  expect(await art(d).getAttribute("data-view")).toBe(opening);
});

test("edits change one value at a time, z included, are refused by field, and Restore brings back the configuration", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  const d = await openStudy(page, flat);
  // In its plane: thickness 0 and angular momentum along z only.
  await expect(
    fact(d, "Farthest any body is from the history's plane"),
  ).toHaveText("0");
  const { record: planar } = await still(page, d);
  // Lifting the body that starts at the center of mass keeps the angular
  // momentum zero, so the dance only tilts into another plane; lifting
  // another gives it angular momentum, and the history leaves every plane.
  await bodyField(d, 3, "Velocity z").fill("0.1");
  await ready(d);
  await expect(d.locator(".threebody-edited")).toContainText(
    "Edited from The figure-eight, in its plane.",
  );
  const { record: tilted } = await still(page, d);
  expect(tilted.edited).toBe(true);
  tilted.bodies.forEach((b: any, i: number) =>
    expect(b).toEqual(
      i === 2
        ? {
            ...planar.bodies[i],
            velocity: { ...planar.bodies[i].velocity, z: 0.1 },
          }
        : planar.bodies[i],
    ),
  );
  expect(tilted.quality.thickness).toBeLessThan(1e-12);
  await bodyField(d, 1, "Velocity z").fill("0.1");
  await ready(d);
  const { record: lifted } = await still(page, d);
  expect(lifted.bodies[0].velocity.z).toBe(0.1);
  expect(lifted.quality.thickness).toBeGreaterThan(0.01);
  expect(
    Math.hypot(
      lifted.quality.angularMomentum.x,
      lifted.quality.angularMomentum.y,
    ),
  ).toBeGreaterThan(1e-3);
  // Each component of each body edits its own value.
  for (const [body, label, value, kind, axis] of [
    [1, "Position z", "0.05", "position", "z"],
    [2, "Position x", "-0.9", "position", "x"],
    [2, "Velocity y", "0.4", "velocity", "y"],
  ] as const) {
    await bodyField(d, body, label).fill(value);
    await ready(d);
    const { record } = await still(page, d);
    expect(record.bodies[body - 1][kind][axis]).toBe(Number(value));
  }
  // A coordinate out of range is refused under its own field, z too, and
  // the drawing stays.
  await bodyField(d, 2, "Position z").fill("101");
  await expect(refusal(d, /within ±100/)).toBeVisible();
  await expect(bodyField(d, 2, "Position z")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(d.getByRole("button", { name: "Copy link" })).toBeDisabled();
  await bodyField(d, 1, "Mass").fill("0.5");
  await expect(refusal(d, "The masses must total 1")).toBeVisible();
  await d.getByRole("button", { name: /^Restore / }).click();
  await ready(d);
  await expect(bodyField(d, 2, "Position z")).toHaveValue("0");
  await expect(bodyField(d, 1, "Mass")).not.toHaveValue("0.5");
  await expect(
    fact(d, "Farthest any body is from the history's plane"),
  ).toHaveText("0");
  const { record: restored } = await still(page, d);
  expect(restored.bodies).toEqual(planar.bodies);
  expect(restored.edited).toBe(false);
});

test("a configuration chosen while a value is pending is not overwritten by it, and the newest one wins", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (
      this: Worker,
      ...args: Parameters<Worker["postMessage"]>
    ) {
      setTimeout(() => post.apply(this, args), 150);
    };
  });
  await page.goto("/?study=3d");
  const d = await openStudy(page, flat);
  await bodyField(d, 1, "Position z").fill("0.1");
  const pick = d.getByLabel("Configuration", { exact: true });
  await pick.selectOption("spatial-pythagorean");
  await pick.selectOption("twisted-eight");
  await ready(d);
  await page.waitForTimeout(1200);
  await expect(d.locator(".threebody-edited")).toHaveCount(0);
  await expect(bodyField(d, 1, "Position z")).toHaveValue("0");
  await expect(
    fact(d, "Farthest any body is from the history's plane"),
  ).toHaveText(/^0\.574/);
});

test("stop and seek wait for a pending preparation, and the drawing never mixes histories", async ({
  page,
}) => {
  await page.addInitScript(() => {
    (window as any).hold = false;
    const post = Worker.prototype.postMessage;
    // Only histories wait; scalar fields still settle.
    Worker.prototype.postMessage = function (
      this: Worker,
      ...args: Parameters<Worker["postMessage"]>
    ) {
      const held = (args[0] as any)?.action === "threeBodySpatial";
      const send = () =>
        held && (window as any).hold
          ? setTimeout(send, 50)
          : post.apply(this, args);
      send();
    };
  });
  await page.goto("/?study=3d");
  const d = await openStudy(page, flat);
  await d.getByLabel("Speed", { exact: true }).fill("0.5");
  await d.getByRole("button", { name: "Play motion" }).click();
  await page.evaluate(() => ((window as any).hold = true));
  // An edit ends the motion; while the new history is pending the drawing
  // keeps the old one, busy, the slider waits, and Stop has nothing left.
  await d.getByLabel("Duration", { exact: true }).fill("10");
  await expect(art(d)).toHaveAttribute("aria-busy", "true");
  await expect(slider(d)).toBeDisabled();
  await expect(slider(d)).toHaveValue("0");
  await expect(d.getByRole("button", { name: "Stop motion" })).toBeDisabled();
  await expect(d.getByRole("button", { name: "Play motion" })).toBeDisabled();
  await page.evaluate(() => ((window as any).hold = false));
  await ready(d);
  await expect(status(d)).toHaveText(
    "The integration reached the end at t = 10.",
  );
  await seek(d, 0.5);
  const { record } = await still(page, d);
  expect(record.duration).toBe(10);
  expect(record.shown.time).toBeCloseTo(5, 3);
  await expectHeadsAtRecord(d, record);
});

test("a terminal encounter stops the history, its last interval stays inspectable, and Restore recovers", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  const d = await openStudy(page, triple);
  // Body 2 given body 1's velocity: the pair falls straight together.
  const { record: opening } = await still(page, d);
  const v = opening.bodies[0].velocity;
  for (const axis of ["x", "y", "z"] as const)
    await bodyField(d, 2, `Velocity ${axis}`).fill(String(v[axis]));
  await ready(d);
  await expect(status(d)).toContainText(
    /stopped at a close encounter at t = .*: bodies 1 and 2 came within/,
  );
  await seek(d, 1);
  const { record } = await still(page, d);
  expect(record.terminal.reason).toBe("encounter");
  expect(record.shown.time).toBe(record.final.time);
  expect(record.shown.positions).toEqual(record.final.positions);
  expect(record.final.time).toBeLessThan(100);
  await expectHeadsAtRecord(d, record);
  await d.getByRole("button", { name: "Play motion" }).click();
  await expect(d.getByRole("button", { name: "Play motion" })).toBeVisible({
    timeout: 15_000,
  });
  await d.getByRole("button", { name: /^Restore / }).click();
  await ready(d);
  await expect(status(d)).toHaveText(
    "The integration reached the end at t = 100.",
  );
  await expect(slider(d)).toHaveValue("0");
});

test("links save the study over the 3D study, older links open without it, and malformed fields are refused", async ({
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
  await page.goto("/?study=3d");
  await settled3d(page);
  const d = await openStudy(page, lifted);
  await bodyField(d, 3, "Velocity z").fill("0.02");
  await d.getByLabel("Trail", { exact: true }).selectOption("window");
  await d.getByLabel("Trail length", { exact: true }).fill("2");
  await d.getByRole("checkbox", { name: "Connecting triangle" }).check();
  await d
    .getByRole("checkbox", { name: "The history's plane, faintly" })
    .uncheck();
  await d.getByLabel("Speed", { exact: true }).fill("3");
  await d
    .getByLabel("Camera while playing", { exact: true })
    .selectOption("hold");
  await d.getByLabel("Line weight", { exact: true }).selectOption("fine");
  await d.getByRole("button", { name: "Side", exact: true }).click();
  await ready(d);
  await seek(d, 0.5);
  const drawn = await picture(d);
  await d.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(d.getByText("Link copied", { exact: true })).toBeVisible();
  const link: string = await page.evaluate(() => (window as any).copied);
  expect(new URL(link).searchParams.get("study")).toBe("3d");
  const saved = wireStudy(new URL(link).hash.slice(3));
  expect(saved.threeBody).toMatchObject({
    configuration: "spatial-pythagorean",
    trail: "window",
    window: 2,
    triangle: true,
    plane: false,
    speed: 3,
    framing: "close",
    camera: "hold",
    weight: "fine",
    view: { yaw: Math.PI / 2, pitch: 0, zoom: 1, panX: 0, panY: 0 },
  });
  expect(saved.threeBody.bodies[2].velocity.z).toBe(0.02);
  expect(JSON.stringify(saved.threeBody)).not.toMatch(/progress/);
  await page.goto(link);
  const reopened = page.getByRole("dialog", { name: title });
  await ready(reopened);
  await expect(bodyField(reopened, 3, "Velocity z")).toHaveValue("0.02");
  await seek(reopened, 0.5);
  expect((await picture(reopened)).trailPaths).toEqual(drawn.trailPaths);
  await reopened
    .getByRole("button", { name: "Return to study", exact: true })
    .click();
  await expect(reopened).toBeHidden();
  await settled3d(page);
  const { spatialStudy, presetStudy } = await import("../web/spatial/link");
  // An older link has no threeBody field and opens without the study.
  expect(spatialStudy(presetStudy(0)).threeBody).toBeUndefined();
  for (const [field, value, path] of [
    ["configuration", "figure-eight", "threeBody.configuration"],
    ["bodies", saved.threeBody.bodies.slice(0, 2), "threeBody.bodies"],
    ["duration", 0, "threeBody.duration"],
    ["duration", 10001, "threeBody.duration"],
    ["speed", 0, "threeBody.speed"],
    ["framing", "follow", "threeBody.framing"],
    ["camera", "fly", "threeBody.camera"],
    ["view", { ...saved.threeBody.view, pitch: 2 }, "threeBody.view.pitch"],
    ["view", { ...saved.threeBody.view, zoom: 0 }, "threeBody.view.zoom"],
  ] as const)
    expect(() =>
      spatialStudy({
        ...presetStudy(0),
        threeBody: { ...saved.threeBody, [field]: value },
      }),
    ).toThrow(path);
  const outside = structuredClone(saved.threeBody);
  outside.bodies[1].position.z = 100.5;
  expect(() => spatialStudy({ ...presetStudy(0), threeBody: outside })).toThrow(
    "threeBody.bodies[1].position.z",
  );
});

test("the inks follow the color scheme in the drawing, legend and editor", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await settled3d(page);
  await chooseColorScheme(page, "plum");
  const d = await openStudy(page);
  const fills = Object.values((await picture(d)).heads).map((h) => h.fill);
  const swatches = await d
    .locator(".threebody-legend .threebody-swatch")
    .evaluateAll((s) => s.map((e) => (e as HTMLElement).style.background));
  const editors = await d
    .locator("fieldset.threebody-body legend .threebody-swatch")
    .evaluateAll((s) => s.map((e) => (e as HTMLElement).style.background));
  expect(swatches).toEqual(editors);
  const { plotPalette } = await import("../web/palette");
  const p = plotPalette(false, "plum");
  expect(fills).toEqual([p.base, p.derived, p.third]);
});

// Decoded frames against the history: the first, a quarter, the middle and
// the last frame, each body's marker where the history's sample at that
// frame's physical time puts it through that frame's camera.
for (const mode of ["hold", "orbit"] as const)
  test(`the movie's frames are the history's samples through the ${mode} camera`, async ({
    page,
  }) => {
    test.setTimeout(150_000);
    await page.goto("/?study=3d");
    const d = await openStudy(page);
    await d
      .getByLabel("Camera while playing", { exact: true })
      .selectOption(mode);
    // 100 time units at 72 a second, 15 frames a second: 21 frames, so
    // frames 5, 10 and 20 are at progress 0.25, 0.5 and 1.
    await d.getByLabel("Speed", { exact: true }).fill("72");
    const settings = d.locator("#threebody-space-export-settings");
    if (!(await settings.evaluate((e) => (e as HTMLDetailsElement).open)))
      await settings.locator("summary").click();
    await d.getByLabel("Export format", { exact: true }).selectOption("mp4");
    await d.getByRole("slider", { name: "Export resolution" }).fill("0.5");
    await d.getByLabel("Export frame rate", { exact: true }).selectOption("15");
    const records = [];
    for (const p of [0, 0.25, 0.5, 1]) {
      await seek(d, p);
      records.push((await still(page, d)).record);
    }
    await d.getByRole("button", { name: "Stop motion" }).click();
    const download = page.waitForEvent("download");
    await d.getByRole("button", { name: /^Export MP4 video/ }).click();
    const path = (await (await download).path())!;
    const bytes = await readFile(path);
    expect(bytes.includes(Buffer.from('"kind":"three-bodies-in-space"'))).toBe(
      true,
    );
    expect(bytes.includes(Buffer.from(`"camera":"${mode}"`))).toBe(true);
    const frames = 21;
    const timing = probe(path);
    if (timing) expect(timing.frames).toBe(frames);
    expect((await decodeVideo(page, bytes)).duration).toBeCloseTo(100 / 72, 2);
    const near = (a: number[], b: number[]) =>
      a.every((c, i) => Math.abs(c - b[i]) < 48);
    const hex = (s: string) =>
      [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
    for (const [index, record] of [0, 5, 10, 20].map(
      (i, j) => [i, records[j]] as const,
    )) {
      const frame = decodedFrame(path, 500, 380, index);
      if (!frame) continue;
      if (mode === "orbit")
        expect(record.shownView.yaw).toBeCloseTo(
          record.view.yaw + (2 * Math.PI * index) / 20,
          12,
        );
      const heads = expectedHeads(record);
      // Each body's marker center shows its ink, unless a nearer marker
      // covers it.
      const drawnInks = Object.values((await picture(d)).heads).map(
        (h) => h.fill,
      );
      let checked = 0;
      heads.forEach((at: { x: number; y: number }, i: number) => {
        const covered = heads.some(
          (o: { x: number; y: number }, j: number) =>
            j !== i && Math.hypot(o.x - at.x, o.y - at.y) < 24,
        );
        // Body 3 can stand outside the pair's frame.
        const outside = at.x < 20 || at.x > 980 || at.y < 20 || at.y > 740;
        if (covered || outside) return;
        checked++;
        const k = (Math.round(at.y / 2) * 500 + Math.round(at.x / 2)) * 3;
        expect(
          near([frame[k], frame[k + 1], frame[k + 2]], hex(drawnInks[i])),
          `body ${i + 1} at frame ${index}`,
        ).toBe(true);
      });
      expect(checked).toBeGreaterThanOrEqual(2);
    }
  });

for (const [name, viewport] of [
  ["phone portrait", { width: 390, height: 844 }],
  ["phone landscape", { width: 844, height: 390 }],
  ["short desktop", { width: 1280, height: 640 }],
] as const)
  test(`the study fits a ${name} layout with every control reachable`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto("/?study=3d");
    const d = await openStudy(page);
    const over = await d.evaluate((dialog) => ({
      page: dialog.scrollWidth - dialog.clientWidth,
      facts: [...dialog.querySelectorAll(".threebody-facts")].map(
        (f) => f.scrollWidth - f.clientWidth,
      ),
    }));
    expect(over.page).toBeLessThanOrEqual(0);
    over.facts.forEach((f) => expect(f).toBeLessThanOrEqual(0));
    for (const control of [
      d.getByRole("button", { name: "Return to study", exact: true }),
      d.getByRole("button", { name: "Play motion" }),
      slider(d),
      d.getByLabel("Camera while playing", { exact: true }),
      d.getByLabel("Frame", { exact: true }),
      d.getByRole("button", { name: "Isometric", exact: true }),
      d.getByRole("button", { name: "Reset view", exact: true }),
      bodyField(d, 3, "Velocity z"),
      d.getByLabel("Duration", { exact: true }),
      d.getByRole("button", { name: /^Export MP4 video/ }),
    ]) {
      await control.scrollIntoViewIfNeeded();
      await expect(control).toBeInViewport();
    }
    // The three components of a vector sit side by side within the column,
    // each label and control inside its own share.
    const spill = await d
      .locator("fieldset.threebody-body .pair.trio")
      .first()
      .evaluate((pair) => {
        const edge = pair.getBoundingClientRect().right;
        const fields = [...pair.children].map((f) => f.getBoundingClientRect());
        return {
          row: new Set(fields.map((f) => Math.round(f.top))).size,
          over: Math.max(
            ...[...pair.querySelectorAll(".field-label, input")].map(
              (e) => e.getBoundingClientRect().right - edge,
            ),
          ),
          crowded: fields.some((f, i) => i > 0 && f.left < fields[i - 1].right),
        };
      });
    expect(spill).toEqual({ row: 1, over: expect.any(Number), crowded: false });
    expect(spill.over).toBeLessThanOrEqual(0.5);
  });

// A phone held sideways gives the drawing the stage's height that the
// player leaves, its notes (legend, named views, status) beside it, and it
// stays put while the settings scroll beside it.
test("a phone held sideways shows the drawing at the stage's height beside the settings and its notes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 932, height: 430 });
  await page.goto("/?study=3d");
  const d = await openStudy(page);
  const drawing = (await art(d).boundingBox())!;
  const stage = (await d.locator(".workspace-stage").boundingBox())!;
  const play = (await d
    .getByRole("button", { name: "Play motion" })
    .boundingBox())!;
  // From the stage's top to just above the player.
  expect(drawing.y - stage.y).toBeLessThan(24);
  expect(play.y - (drawing.y + drawing.height)).toBeLessThan(32);
  // The notes column scrolls on its own if it must; the legend and named
  // views lead it.
  for (const note of [
    d.locator(".threebody-legend"),
    d.getByRole("button", { name: "Isometric", exact: true }),
    status(d),
  ]) {
    await note.scrollIntoViewIfNeeded();
    await expect(note).toBeInViewport({ ratio: 1 });
    expect((await note.boundingBox())!.x).toBeGreaterThanOrEqual(
      drawing.x + drawing.width,
    );
  }
  // Deep in the settings it is still where it was, as is everything else.
  expect(await art(d).boundingBox()).toEqual(drawing);
  await bodyField(d, 2, "Velocity z").scrollIntoViewIfNeeded();
  await expect(bodyField(d, 2, "Velocity z")).toBeInViewport();
  expect(await art(d).boundingBox()).toEqual(drawing);
});

// Two fingers zoom about the drawing and never turn it: the ghost grows
// without changing its shape.
test("a pinch zooms without turning", async ({ page }) => {
  await page.goto("/?study=3d");
  const d = await openStudy(page, twisted);
  const svg = art(d);
  const shape = () =>
    svg.evaluate((s) => {
      const b = (
        s.querySelector('path[data-role="ghost"]') as SVGGraphicsElement
      ).getBBox();
      return { w: b.width, h: b.height };
    });
  const view = async () => JSON.parse((await svg.getAttribute("data-view"))!);
  const before = await shape(),
    turned = await view();
  const box = (await svg.boundingBox())!;
  const cx = box.x + box.width / 2,
    cy = box.y + box.height / 2;
  await svg.evaluate(
    (s, { cx, cy }) => {
      const fire = (type: string, id: number, x: number, y: number) =>
        s.dispatchEvent(
          new PointerEvent(type, {
            pointerId: id,
            pointerType: "touch",
            clientX: x,
            clientY: y,
            bubbles: true,
            isPrimary: id === 1,
          }),
        );
      // One finger stays while the other moves out, so the point between
      // them moves too: it pans, and nothing turns.
      fire("pointerdown", 1, cx - 40, cy);
      fire("pointerdown", 2, cx + 40, cy);
      for (let k = 1; k <= 10; k++)
        fire("pointermove", 2, cx + 40 + 8 * k, cy + 2 * k);
      fire("pointerup", 1, cx - 40, cy);
      fire("pointerup", 2, cx + 120, cy + 20);
    },
    { cx, cy },
  );
  const after = await shape(),
    zoomed = await view();
  // The fingers end √(160² + 20²)/80 ≈ 2.02 times as far apart.
  expect(after.w / before.w).toBeCloseTo(Math.hypot(160, 20) / 80, 1);
  expect(after.h / before.h).toBeCloseTo(Math.hypot(160, 20) / 80, 1);
  expect(zoomed.yaw).toBe(turned.yaw);
  expect(zoomed.pitch).toBe(turned.pitch);
});

// The standalone workspace shell (docs/architecture.md, Standalone workspace
// shell): on first opening at a short or sideways screen, the way back, the
// drawing and its player are in view beside the settings, which alone scroll.
for (const size of splitSizes)
  test(`three bodies in space opens split at ${size.width} × ${size.height}: settings beside the drawing, nothing to scroll first`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(size);
    await page.goto("/?study=3d");
    const d = await openStudy(page);
    await checkSplitWorkspace(page, d, {
      back: d.getByRole("button", { name: "Return to study", exact: true }),
      drawings: d.locator("#threebody-space-artwork"),
      aspect: 1000 / 760,
      least: 110,
      inView: [d.getByRole("button", { name: "Play motion" })],
      first: d.locator(".workspace-panel :is(input, select)").first(),
    });
  });

// The stage's player beside the settings: playing leaves the drawing, the
// scrubber and the way back where they were, and the scrubber rests until
// paused, as in the notebooks.
for (const size of [
  { width: 844, height: 390 },
  { width: 667, height: 375 },
])
  test(`three bodies in space: the player plays in place at ${size.width} × ${size.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await page.goto("/?study=3d");
    const d = await openStudy(page);
    await checkStagePlayer(page, {
      back: d.getByRole("button", { name: "Return to study", exact: true }),
      drawing: d.locator("#threebody-space-artwork"),
      play: d.getByRole("button", { name: "Play motion" }),
      pause: d.getByRole("button", { name: "Pause motion" }),
      slider: d.getByLabel("Animation progress", { exact: true }),
    });
  });
