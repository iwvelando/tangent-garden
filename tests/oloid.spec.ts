import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { wireStudy } from "./study-link-wire";
import { writeStudyLink } from "../web/study-link";
import { baselineV2 } from "../web/study-link-baselines-v2";
import { decodedFrame, decodeVideo, probe } from "./video";
import { chooseColorScheme } from "./helpers";
import { engines, watchEngines } from "./engines";
import { checkSplitWorkspace, splitSizes } from "./workspace-checks";
import { colorSchemes } from "../web/color-schemes";
import {
  oloidInks,
  oloidLimits,
  oloidPresets,
  openingView,
  presetOloid,
  type OloidView,
} from "../web/oloid/model";
import { cameraOf, project, type Extent } from "../web/oloid/viewer";

// The rolling oloid (#732) over the 3D notebook, through the real worker:
// entry and return; the roll's readouts against closed forms; every drawn
// instant resting on the floor, on both sides of each seam, against the
// body written out here from its definition; a seek drawing the same
// footprint whatever was played before it; stale frames and abandoned
// rolls; the footprint fixed to the floor while the camera and the body
// move; links; stills and a decoded movie; steady controls while
// scrubbing; the inks; the layouts. The roll's own invariants are
// oloid/*_test.go's and scripts/test-wasm.mjs's.

const dialog = (page: Page) =>
  page.getByRole("dialog", { name: "The rolling oloid" });
const art = (page: Page) => dialog(page).locator("#oloid-artwork");
const summary = (page: Page) => dialog(page).locator(".garden-summary");

async function ready(page: Page) {
  await expect(summary(page)).toHaveAttribute("data-current", "true", {
    timeout: 30_000,
  });
  await expect(art(page)).toHaveAttribute("aria-busy", "false", {
    timeout: 30_000,
  });
}
async function open(page: Page, title = oloidPresets[0].title) {
  if (!page.url().includes("study=3d")) await page.goto("/?study=3d");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  await gallery
    .locator(`[data-oloid-example][data-example-title="${title}"]`)
    .click();
  await gallery.waitFor({ state: "hidden" });
  await ready(page);
  return dialog(page);
}
const readoutOf = (page: Page, region: string, name: string) =>
  dialog(page)
    .getByRole("region", { name: region })
    .locator(`[data-readout="${name}"] dd`);
// A readout's number: the interface writes a true minus sign.
const parse = (text: string | null) => Number(text!.replace(/−/g, "-"));
const numbers = async (page: Page, name: string): Promise<number[]> =>
  JSON.parse((await art(page).getAttribute(name))!);
// Seeks to a share of the timeline and waits for its exact instant.
async function seek(page: Page, p: number) {
  await dialog(page)
    .getByRole("slider", { name: "Animation progress" })
    .fill(String(p));
  await expect(art(page)).toHaveAttribute("aria-busy", "false");
}

// The ruling at φ in a unit body's local frame, from the definition:
// sheet 0 has t = π/3 + (2π/3)u² and cos s = cos t / (1 − cos t); sheet k
// is its image under S^k, (x, y, z) ↦ (−x, −z, y), ends exchanged on odd
// sheets so P1 stays on C1.
function ruling(phi: number) {
  const f = ((phi % 4) + 4) % 4;
  const k = Math.min(3, Math.floor(f));
  const u = f - k;
  const t = Math.PI / 3 + ((2 * Math.PI) / 3) * u * u;
  const cs = Math.min(1, Math.cos(t) / (1 - Math.cos(t)));
  let a = [-0.5 + Math.cos(t), Math.sin(t), 0];
  let b = [0.5 + cs, 0, Math.sqrt(Math.max(0, 1 - cs * cs))];
  for (let j = 0; j < k; j++) {
    a = [-a[0], -a[2], a[1]];
    b = [-b[0], -b[2], b[1]];
  }
  return k % 2 ? [b, a] : [a, b];
}
const posed = (pose: number[], p: number[], r: number) =>
  [0, 1, 2].map(
    (i) =>
      r *
        (pose[3 * i] * p[0] + pose[3 * i + 1] * p[1] + pose[3 * i + 2] * p[2]) +
      pose[9 + i],
  );
const support = (n: number[]) =>
  Math.max(
    -0.5 * n[0] + Math.hypot(n[0], n[1]),
    0.5 * n[0] + Math.hypot(n[0], n[2]),
  );

// A canvas pixel's color at fractions of its width and height.
async function pixel(page: Page, fx: number, fy: number) {
  return art(page).evaluate(
    (c: HTMLCanvasElement, [fx, fy]) => {
      const copy = document.createElement("canvas");
      copy.width = c.width;
      copy.height = c.height;
      const g = copy.getContext("2d")!;
      g.drawImage(c, 0, 0);
      const d = g.getImageData(
        Math.round(fx * c.width),
        Math.round(fy * c.height),
        1,
        1,
      ).data;
      return [d[0], d[1], d[2]];
    },
    [fx, fy],
  );
}
const canvasHash = (page: Page) =>
  art(page).evaluate((c: HTMLCanvasElement) => {
    const copy = document.createElement("canvas");
    copy.width = c.width;
    copy.height = c.height;
    copy.getContext("2d")!.drawImage(c, 0, 0);
    const d = copy.getContext("2d")!.getImageData(0, 0, c.width, c.height).data;
    let h = 2166136261;
    for (let i = 0; i < d.length; i++) h = Math.imul(h ^ d[i], 16777619);
    return h >>> 0;
  });
const hex = (s: string) =>
  [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
const distance = (a: number[], b: number[]) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
// Where a point in radii falls on the drawing, as fractions of its width
// and height, through the drawing's camera at its own size.
async function onPage(page: Page, point: number[]) {
  const c = await art(page).evaluate((e: HTMLCanvasElement) => ({
    width: e.width,
    height: e.height,
  }));
  const view: OloidView = await numbers(page, "data-view").then(
    (v) => v as unknown as OloidView,
  );
  const extent: Extent = JSON.parse(
    (await art(page).getAttribute("data-extent"))!,
  );
  const pose = await numbers(page, "data-pose");
  const r = Number(await art(page).getAttribute("data-radius"));
  const framing = (await art(page).getAttribute("data-framing")) as
    "roll" | "body";
  const cam = cameraOf(view, framing, extent, pose[9] / r, c.width, c.height);
  const [x, y] = project(cam, point);
  return { fx: (x + 1) / 2, fy: (1 - y) / 2 };
}

test("the study opens over the 3D study and returns to it", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  // The study beneath, by its example's name.
  const trigger = page.locator(".spatial-controls .example-trigger");
  const before = await trigger.textContent();
  const d = await open(page);
  await expect(d).toBeVisible();
  await expect(art(page)).toHaveAttribute("data-frames", "961");
  await expect(art(page)).toHaveAttribute("data-phi", "8");
  await d.getByRole("button", { name: "Return to study", exact: true }).click();
  await expect(d).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveText(before!);
});

// Travel, the footprint's area, the contact line's length, the body's
// area (a sphere's, 4πr²) and volume ((2/3)(2E(3/4) + K(3/4)) r³), each
// scaled by a radius entered as a constant expression.
test("the roll's readouts agree with the closed forms", async ({ page }) => {
  const d = await open(page);
  const travel = 4.83679830462458;
  const volume = 3.0524184684;
  const check = async (r: number) => {
    const value = async (name: string) =>
      parse(await readoutOf(page, "This roll", name).textContent());
    expect(await value("Travel a cycle")).toBeCloseTo(travel * r, 10);
    expect(await value("Total travel")).toBeCloseTo(2 * travel * r, 10);
    expect(await value("Footprint a cycle")).toBeCloseTo(
      4 * Math.PI * r * r,
      8,
    );
    expect(await value("Contact line's length")).toBeCloseTo(
      Math.sqrt(3) * r,
      9,
    );
    expect(await value("Body's surface area")).toBeCloseTo(
      4 * Math.PI * r * r,
      8,
    );
    expect(await value("Body's volume")).toBeCloseTo(volume * r ** 3, 8);
    for (const name of ["Worst height of the lowest point"])
      expect(Math.abs(await value(name))).toBeLessThan(1e-13 * r);
  };
  await check(1);
  await expect(summary(page)).toContainText("floor squares of 1.");
  await d.getByLabel("Radius r", { exact: true }).fill("5/2");
  await ready(page);
  await expect(art(page)).toHaveAttribute("data-radius", "2.5");
  await check(2.5);
  await expect(summary(page)).toContainText("floor squares of 1.");
  await d.getByLabel("Radius r", { exact: true }).fill("0");
  await expect(
    d.getByText("Radius must be from 1e-100 to 1e100."),
  ).toBeVisible();
});

// Each drawn instant, at the samples and between them, on both sides of
// every seam and at both ends: the contact ends lie on the floor and are
// the ruling at φ posed; the direction the pose turns straight down is
// the body's outward normal there; and nothing lies below the floor.
test("every instant drawn rests its contact line on the floor", async ({
  page,
}) => {
  await open(page);
  const shares = [0, 1];
  for (let k = 1; k < 8; k++) shares.push(k / 8 - 0.001, k / 8, k / 8 + 0.001);
  shares.push(0.371, 0.999);
  for (const p of shares) {
    await seek(page, p);
    const phi = Number(await art(page).getAttribute("data-phi"));
    expect(phi).toBeCloseTo(8 * p, 12);
    const pose = await numbers(page, "data-pose"),
      ends = await numbers(page, "data-ends");
    const [p1, p2] = ruling(phi);
    const e1 = posed(pose, p1, 1),
      e2 = posed(pose, p2, 1);
    expect(distance(e1, ends.slice(0, 3))).toBeLessThan(1e-13);
    expect(distance(e2, ends.slice(3))).toBeLessThan(1e-13);
    expect(Math.abs(ends[2]) + Math.abs(ends[5])).toBeLessThan(1e-14);
    const down = [-pose[6], -pose[7], -pose[8]];
    const h = support(down);
    for (const q of [p1, p2])
      expect(
        Math.abs(h - (down[0] * q[0] + down[1] * q[1] + down[2] * q[2])),
      ).toBeLessThan(1e-14);
    expect(
      parse(
        await readoutOf(
          page,
          "At this instant",
          "Height of the lowest point",
        ).textContent(),
      ),
    ).toBeLessThan(1e-13);
  }
});

// The same φ draws the same instant and the same footprint, bit for bit,
// whether reached by a direct seek or after playing, pausing, rewinding
// and seeking elsewhere.
test("a seek draws the same footprint whatever came before it", async ({
  page,
}) => {
  const d = await open(page);
  await d.getByLabel("Duration", { exact: true }).fill("2");
  await seek(page, 0.371);
  const first = {
    pose: await art(page).getAttribute("data-pose"),
    ends: await art(page).getAttribute("data-ends"),
    hash: await canvasHash(page),
  };
  await d.getByRole("button", { name: "Stop roll" }).click();
  await expect(art(page)).toHaveAttribute("data-phi", "8");
  // Play from the end rewinds to the start.
  await d.getByRole("button", { name: "Play roll" }).click();
  await expect
    .poll(async () => Number(await art(page).getAttribute("data-phi")))
    .toBeLessThan(4);
  await expect
    .poll(async () => Number(await art(page).getAttribute("data-phi")))
    .toBeGreaterThan(4);
  await d.getByRole("button", { name: "Pause roll" }).click();
  await seek(page, 0.9);
  await seek(page, 0.1);
  await seek(page, 0.371);
  expect(await art(page).getAttribute("data-pose")).toBe(first.pose);
  expect(await art(page).getAttribute("data-ends")).toBe(first.ends);
  expect(await canvasHash(page)).toBe(first.hash);
});

// A frame computed for the radius before an edit is never drawn: the
// edit ends the motion, and the slow reply that arrives afterwards
// changes nothing.
test("an edit mid-motion drops frames for the old radius", async ({ page }) => {
  await page.addInitScript(() => {
    const Native = window.Worker;
    window.Worker = class extends Native {
      postMessage(data: any) {
        if (data?.action === "oloidFrames")
          setTimeout(() => super.postMessage(data), 600);
        else super.postMessage(data);
      }
    } as any;
  });
  const d = await open(page);
  await d.getByRole("slider", { name: "Animation progress" }).fill("0.437");
  await expect(art(page)).toHaveAttribute("aria-busy", "true");
  await d.getByLabel("Radius r", { exact: true }).fill("2");
  await ready(page);
  await expect(art(page)).toHaveAttribute("data-radius", "2");
  await page.evaluate(() => {
    (window as any).seen = [];
    new MutationObserver(() =>
      (window as any).seen.push(
        document.querySelector("#oloid-artwork")!.getAttribute("data-phi"),
      ),
    ).observe(document.querySelector("#oloid-artwork")!, {
      attributes: true,
      attributeFilter: ["data-phi", "data-pose"],
    });
  });
  await page.waitForTimeout(1200);
  expect(await page.evaluate(() => (window as any).seen)).toEqual([]);
  await expect(art(page)).toHaveAttribute("data-phi", "8");
  const pose = await numbers(page, "data-pose");
  expect(pose[9]).toBeCloseTo(2 * 2 * 4.83679830462458, 9);
});

// Returning while a long roll is computed discards it; the study opens
// again afresh.
test("returning during a roll cancels it", async ({ page }) => {
  await page.addInitScript(() => {
    const Native = window.Worker;
    window.Worker = class extends Native {
      postMessage(data: any) {
        if (data?.action === "oloidRoll")
          setTimeout(() => super.postMessage(data), 800);
        else super.postMessage(data);
      }
    } as any;
  });
  await page.goto("/?study=3d");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page
    .getByRole("dialog", { name: "Notebook examples" })
    .locator(`[data-oloid-example="0"]`)
    .click();
  await expect(art(page)).toHaveAttribute("aria-busy", "true");
  await dialog(page)
    .getByRole("button", { name: "Return to study", exact: true })
    .click();
  await expect(dialog(page)).toHaveCount(0);
  await open(page);
  await expect(art(page)).toHaveAttribute("data-frames", "961");
});

// How far the page's color at the middle of the contact line, which is drawn
// over everything, is from the contact line's ink.
async function contactInked(page: Page) {
  const ends = await numbers(page, "data-ends");
  const r = Number(await art(page).getAttribute("data-radius"));
  const { fx, fy } = await onPage(
    page,
    [0, 1, 2].map((k) => (ends[k] + ends[3 + k]) / 2 / r),
  );
  for (const f of [fx, fy]) {
    expect(f).toBeGreaterThan(0.01);
    expect(f).toBeLessThan(0.99);
  }
  return distance(
    await pixel(page, fx, fy),
    hex(oloidInks(false, "default").contact),
  );
}

// The camera cuts nothing off: however long the roll, however far out the
// view and wherever the body it follows, everything drawn lies between the
// clip planes.
test("no view cuts the roll in depth", () => {
  for (const cycles of [1, 2, 10, 100]) {
    const travel = 4.83679830462458 * cycles;
    const extent: Extent = {
      x: [-1.5, travel + 1.5],
      y: [-1.78, 1.78],
      top: 2.25,
      points: [-1.5, travel + 1.5].flatMap((x) =>
        [-1.5, 1.5].flatMap((y) => [x, y, 0, x, y, 2]),
      ),
    };
    for (const framing of ["roll", "body"] as const)
      for (const zoom of [oloidLimits.zoom[0], 1, oloidLimits.zoom[1]])
        for (const pitch of [-oloidLimits.pitch, 0, 0.5, oloidLimits.pitch])
          for (let turn = 0; turn < 8; turn++)
            for (const body of [0, travel]) {
              const yaw = 0.35 + (turn * Math.PI) / 4;
              const view = { ...openingView, yaw, pitch, zoom };
              const cam = cameraOf(view, framing, extent, body, 1000, 760);
              // The grid reaches up to two radii past the roll, and the
              // envelope three contact lines from its own.
              for (const x of [-3.5, travel + 3.5])
                for (const y of [-7, 7])
                  for (const z of [0, 2.25])
                    expect(
                      Math.abs(project(cam, [x, y, z])[2]),
                      JSON.stringify({ cycles, framing, view, body }),
                    ).toBeLessThan(1);
            }
  }
});

// On the page: a long roll's start and end are both drawn, and so are the
// default roll's when the view is zoomed all the way out.
test("a long roll and a far view draw the roll to both ends", async ({
  page,
}) => {
  const d = await open(page);
  const bothEnds = async () => {
    for (const p of [0, 1]) {
      await seek(page, p);
      expect(await contactInked(page)).toBeLessThan(60);
    }
  };
  await art(page).focus();
  for (let k = 0; k < 16; k++) await page.keyboard.press("-");
  expect(JSON.parse((await art(page).getAttribute("data-view"))!).zoom).toBe(
    0.25,
  );
  await bothEnds();
  await art(page).focus();
  await page.keyboard.press("Home");
  await d.getByLabel("Cycles", { exact: true }).fill("30");
  await ready(page);
  await bothEnds();
});

// Zooming keeps the point under the pointer, at the far end of a long roll
// too: the pan reaches every part of it.
test("a long roll's end can be zoomed into", async ({ page }) => {
  const d = await open(page);
  await d.getByLabel("Cycles", { exact: true }).fill("100");
  await d.getByLabel("Contact lines a quarter", { exact: true }).fill("20");
  await ready(page);
  const ends = await numbers(page, "data-ends");
  const point = [0, 1, 2].map((k) => (ends[k] + ends[3 + k]) / 2);
  const before = await onPage(page, point);
  const b = (await art(page).boundingBox())!;
  await page.mouse.move(b.x + before.fx * b.width, b.y + before.fy * b.height);
  for (let k = 0; k < 30; k++) await page.mouse.wheel(0, -100);
  await expect
    .poll(
      async () =>
        JSON.parse((await art(page).getAttribute("data-view"))!).zoom as number,
    )
    .toBeGreaterThan(15);
  const after = await onPage(page, point);
  // The pointer's whole-pixel position, magnified twentyfold, is half a
  // twentieth of the page.
  expect(Math.abs(after.fx - before.fx)).toBeLessThan(0.05);
  expect(Math.abs(after.fy - before.fy)).toBeLessThan(0.05);
});

// A long roll says how long it should take at this device's pace and how
// to stop it; returning ends its worker at once.
test("a long roll gives its wait, and returning stops it", async ({ page }) => {
  await watchEngines(page, 4);
  const d = await open(page);
  await d.getByLabel("Cycles", { exact: true }).fill("100");
  await d.getByLabel("Contact lines a quarter", { exact: true }).fill("1000");
  await expect(summary(page)).toContainText(
    /^Rolling 400,001 contact lines: about \d+ (seconds|minutes) here\. Change a setting or return to the study to stop\.$/,
  );
  await d.getByRole("button", { name: "Return to study", exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  const rolled = (await engines(page)).filter((e) => e.sent.oloidRoll);
  expect(rolled.length).toBeGreaterThan(0);
  expect(rolled.every((e) => e.terminated)).toBe(true);
});

// A link can open with a long roll, the first this page has made: it says
// how long too, and an edit ends it at once rather than waiting for it. An
// edit taken back ends the long roll it began.
test("a long roll never outlives the edit that replaced it", async ({
  page,
}) => {
  await watchEngines(page, 4);
  const rolls = async () =>
    (await engines(page)).filter((e) => e.sent.oloidRoll);
  const study = { ...presetOloid(0), cycles: 100, samples: 1000 };
  const token = await writeStudyLink("3d", {
    ...baselineV2("3d"),
    oloid: study,
  });
  await page.goto(`/?study=3d#s=${token}`);
  const d = dialog(page);
  await expect(summary(page)).toContainText(
    /^Rolling 400,001 contact lines: about \d+ (seconds|minutes) here\. Change a setting or return to the study to stop\.$/,
  );
  await d.getByLabel("Cycles", { exact: true }).fill("1");
  await d.getByLabel("Contact lines a quarter", { exact: true }).fill("30");
  await expect(art(page)).toHaveAttribute("data-frames", "121");
  const [first, ...rest] = await rolls();
  expect(first.first.oloidRoll.oloidRoll.samples).toBe(1000);
  expect(first.terminated).toBe(true);
  expect(rest.at(-1)!.terminated).toBe(false);
  await d.getByLabel("Contact lines a quarter", { exact: true }).fill("4000");
  await expect
    .poll(async () => (await rolls()).at(-1)!.sent.oloidRoll)
    .toBeGreaterThan(1);
  await d.getByLabel("Contact lines a quarter", { exact: true }).fill("30");
  await ready(page);
  expect((await rolls()).every((e) => e.terminated)).toBe(true);
});

// Playing starts smoothly: the frames engine is loaded and has run the
// roll's instants before Play, so the first frames wait for no download,
// compile or first run; Play starts no new engine.
test("the frames engine is warm before Play", async ({ page }) => {
  await watchEngines(page, 4);
  const d = await open(page);
  const frames = async () =>
    (await engines(page)).filter((e) => e.sent.oloidFrames);
  await expect.poll(async () => (await frames()).length).toBe(1);
  const [warm] = await frames();
  expect(warm.first.oloidFrames.oloidFrames.phi.length).toBeGreaterThanOrEqual(
    64,
  );
  const count = (await engines(page)).length;
  await d.getByLabel("Duration", { exact: true }).fill("1");
  await d.getByRole("button", { name: "Play roll" }).click();
  await expect(d.getByRole("button", { name: "Play roll" })).toBeVisible({
    timeout: 10_000,
  });
  expect((await engines(page)).length).toBe(count);
  expect((await frames())[0].sent.oloidFrames).toBeGreaterThan(5);
});

// A point of the footprint stays where it lies on the floor: it is drawn
// in the footprint's ink once the contact line has swept it and never
// before, wherever the body has rolled on to, through turned cameras and
// either framing.
test("the footprint stays fixed to the floor", async ({ page }) => {
  const d = await open(page);
  for (const layer of [
    "Body",
    "Generating circles",
    "Contact line",
    "Circles' traces",
    "Centroid's path",
    "Floor grid",
  ])
    await d.getByLabel(layer, { exact: true }).uncheck();
  // A point 37% of the way along the contact line at φ = 2.5, a sample.
  await seek(page, 2.5 / 8);
  const ends = await numbers(page, "data-ends");
  const point = [0, 1, 2].map((k) => ends[k] + 0.37 * (ends[3 + k] - ends[k]));
  const strip = hex(oloidInks(false, "default").strip);
  const paper = hex(oloidInks(false, "default").background);
  const inked = async () => {
    const { fx, fy } = await onPage(page, point);
    expect(fx).toBeGreaterThan(0.02);
    expect(fx).toBeLessThan(0.98);
    const c = await pixel(page, fx, fy);
    // The footprint is see-through: a pixel on it lies on the blend from
    // the paper to its ink, at least a quarter of the way.
    const d = [0, 1, 2].map((k) => strip[k] - paper[k]),
      e = [0, 1, 2].map((k) => c[k] - paper[k]);
    const t =
      (d[0] * e[0] + d[1] * e[1] + d[2] * e[2]) /
      (d[0] ** 2 + d[1] ** 2 + d[2] ** 2);
    const off = distance(
      e,
      d.map((v) => v * t),
    );
    return t > 0.25 && off < 25;
  };
  await seek(page, 2.4 / 8);
  expect(await inked()).toBe(false);
  for (const p of [2.6 / 8, 0.5, 0.8]) {
    await seek(page, p);
    expect(await inked()).toBe(true);
    await art(page).focus();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowUp");
    expect(await inked()).toBe(true);
  }
  // Following the body, just after it has rolled past the point.
  await seek(page, 2.7 / 8);
  await d.getByLabel("Framing", { exact: true }).selectOption("body");
  await expect(art(page)).toHaveAttribute("data-framing", "body");
  expect(await inked()).toBe(true);
  await art(page).focus();
  await page.keyboard.press("Home");
  expect(await inked()).toBe(true);
});

test("links reopen the source, roll, framing, layers, view and motion", async ({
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
  const d = await open(page);
  await d.getByLabel("Radius r", { exact: true }).fill("3/2");
  await d.getByLabel("Cycles", { exact: true }).fill("3");
  await d.getByLabel("Contact lines a quarter", { exact: true }).fill("40");
  await ready(page);
  await d.getByLabel("Framing", { exact: true }).selectOption("body");
  await d.getByLabel("Envelope of the contact lines", { exact: true }).check();
  await d.getByLabel("Duration", { exact: true }).fill("5");
  await d.getByLabel("Repeat", { exact: true }).selectOption("loop");
  await d
    .getByLabel("Camera while playing", { exact: true })
    .selectOption("orbit");
  await art(page).focus();
  await page.keyboard.press("+");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Shift+ArrowUp");
  const view = JSON.parse((await art(page).getAttribute("data-view"))!);
  await d.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(d.getByText("Link copied", { exact: true })).toBeVisible();
  const link: string = await page.evaluate(() => (window as any).copied);
  const saved = wireStudy(new URL(link).hash.slice(3));
  expect(saved.recursiveSolid).toBeUndefined();
  expect(saved.oloid).toEqual({
    family: "oloid",
    source: { version: 1, radius: 1.5 },
    cycles: 3,
    samples: 40,
    framing: "body",
    layers: {
      body: true,
      circles: true,
      contact: true,
      strip: true,
      traces: true,
      centroid: true,
      envelope: true,
      floor: true,
    },
    view,
    motion: { duration: 5, repeat: "loop", camera: "orbit" },
  });
  await page.goto("about:blank");
  await page.goto(link);
  await ready(page);
  await expect(art(page)).toHaveAttribute("data-radius", "1.5");
  await expect(art(page)).toHaveAttribute("data-frames", "481");
  await expect(art(page)).toHaveAttribute("data-phi", "12");
  await expect(art(page)).toHaveAttribute("data-view", JSON.stringify(view));
  await expect(art(page)).toHaveAttribute("data-framing", "body");
  await expect(
    dialog(page).getByLabel("Envelope of the contact lines", { exact: true }),
  ).toBeChecked();
  await expect(dialog(page).getByLabel("Repeat", { exact: true })).toHaveValue(
    "loop",
  );
});

// A link is untrusted: an impossible source or roll is refused by its
// path before anything is rolled, and the notebook's own study opens
// alone.
test("a link's impossible oloid is refused by its field", async ({ page }) => {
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
  await d.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(d.getByText("Link copied", { exact: true })).toBeVisible();
  const link: string = await page.evaluate(() => (window as any).copied);
  const study = wireStudy(new URL(link).hash.slice(3));
  for (const [change, message] of [
    [
      { source: { version: 1, radius: 0 } },
      "oloid.source.radius must be from 1e-100 to 1e+100.",
    ],
    [{ source: { version: 2, radius: 1 } }, "oloid.source.version must be 1"],
    [{ cycles: 2.5 }, "oloid.cycles must be a whole number."],
    [{ samples: 4001 }, "oloid.samples must be from 1 to 4000."],
  ] as const) {
    const token = await writeStudyLink("3d", {
      ...study,
      oloid: { ...study.oloid, ...change },
    });
    await page.goto(`/?study=3d#s=${token}`);
    await expect(page.locator(".link-notice")).toContainText(message);
    await expect(dialog(page)).toHaveCount(0);
  }
});

function pngText(bytes: Buffer) {
  for (let at = 8; at < bytes.length;) {
    const length = bytes.readUInt32BE(at),
      name = bytes.toString("ascii", at + 4, at + 8);
    if (name === "iTXt") {
      const body = bytes.subarray(at + 8, at + 8 + length).toString("utf8");
      const [keyword, ...rest] = body.split("\0");
      if (keyword === "Tangent Garden")
        return JSON.parse(rest.slice(4).join("\0"));
    }
    at += 12 + length;
  }
  throw new Error("no Tangent Garden metadata");
}

test("a still is the drawing at the file's size, with the record", async ({
  page,
}) => {
  const d = await open(page);
  await seek(page, 0.371);
  const download = page.waitForEvent("download");
  await d.getByRole("button", { name: "Export image" }).click();
  await page.getByRole("menuitem", { name: /PNG/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("oloid-2-cycles.png");
  const png = await readFile((await file.path())!);
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([2000, 1520]);
  const record = pngText(png);
  expect(record).toMatchObject({
    kind: "rolling-oloid",
    version: 1,
    source: { version: 1, radius: 1 },
    cycles: 2,
    samples: 120,
    framing: "roll",
  });
  expect(record.instant.phi).toBeCloseTo(8 * 0.371, 12);
  expect(record.instant.pose).toEqual(await numbers(page, "data-pose"));
  expect(record.frame).toMatch(/^local: C1 in z = 0/);
});

// A fixed-view movie, decoded on its own: its first frame, the frame at
// the end of the first cycle and its last frame each draw the contact
// line where the study draws it at that φ, and not where the others do.
test("a fixed-view movie draws the roll's start, crossover and end", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const d = await open(page);
  for (const layer of ["Body", "Generating circles", "Centroid's path"])
    await d.getByLabel(layer, { exact: true }).uncheck();
  // 33 frames: frame 16 is the middle of the timeline, φ = 4.
  await d.getByLabel("Duration", { exact: true }).fill("2.2");
  const settings = d.locator("#oloid-export-settings");
  if (!(await settings.evaluate((e) => (e as HTMLDetailsElement).open)))
    await settings.locator("summary").click();
  await d.getByLabel("Export format", { exact: true }).selectOption("mp4");
  await d.getByRole("slider", { name: "Export resolution" }).fill("0.5");
  await d.getByLabel("Export frame rate", { exact: true }).selectOption("15");
  // The contact line's middle at each frame's φ, from the study.
  const middles: number[][] = [];
  for (const p of [0, 0.5, 1]) {
    await seek(page, p);
    const e = await numbers(page, "data-ends");
    middles.push([0, 1, 2].map((k) => (e[k] + e[3 + k]) / 2));
  }
  await d.getByRole("button", { name: "Stop roll" }).click();
  const view = JSON.parse((await art(page).getAttribute("data-view"))!);
  const extent: Extent = JSON.parse(
    (await art(page).getAttribute("data-extent"))!,
  );
  const download = page.waitForEvent("download");
  await d.getByRole("button", { name: /^Export MP4 video/ }).click();
  const path = (await (await download).path())!;
  const bytes = await readFile(path);
  expect(bytes.includes(Buffer.from('"kind":"rolling-oloid"'))).toBe(true);
  const timing = probe(path);
  if (timing) {
    expect(timing.frames).toBe(33);
    expect([timing.width, timing.height]).toEqual([500, 380]);
  }
  expect((await decodeVideo(page, bytes)).duration).toBeCloseTo(2.2, 2);
  const contact = hex(oloidInks(false, "default").contact);
  const cam = cameraOf(view, "roll", extent, 0, 500, 380);
  const at = (rgb: Buffer, point: number[]) => {
    const [x, y] = project(cam, point);
    const i = Math.round(((x + 1) / 2) * 500),
      j = Math.round(((1 - y) / 2) * 380);
    const p = 3 * (j * 500 + i);
    return [rgb[p], rgb[p + 1], rgb[p + 2]];
  };
  for (const [frame, k] of [
    [0, 0],
    [16, 1],
    [32, 2],
  ]) {
    const rgb = decodedFrame(path, 500, 380, frame);
    if (!rgb) continue;
    expect(distance(at(rgb, middles[k]), contact)).toBeLessThan(60);
    for (const other of [0, 1, 2].filter((o) => o !== k))
      expect(distance(at(rgb, middles[other]), contact)).toBeGreaterThan(60);
  }
});

// Scrubbing restyles no control: only the play button's words follow the
// thumb. A slow drag draws the exact instants as they arrive, before the
// pointer is released.
test("the roll scrubs with every control steady", async ({ page }) => {
  await page.addInitScript(() => {
    const Native = window.Worker;
    window.Worker = class extends Native {
      postMessage(data: any) {
        if (data?.action === "oloidFrames")
          setTimeout(() => super.postMessage(data), 40);
        else super.postMessage(data);
      }
    } as any;
  });
  const d = await open(page);
  await page.evaluate(() => {
    const changes: string[] = [];
    (window as any).blinks = changes;
    new MutationObserver((records) =>
      records.forEach((r) =>
        changes.push((r.target as HTMLElement).textContent ?? ""),
      ),
    ).observe(document.querySelector("dialog.oloid")!, {
      attributes: true,
      attributeFilter: ["disabled"],
      subtree: true,
    });
  });
  const slider = d.getByRole("slider", { name: "Animation progress" });
  const box = (await slider.boundingBox())!;
  await page.mouse.move(box.x + 4, box.y + box.height / 2);
  await page.mouse.down();
  const drawn = new Set<string>();
  for (let k = 1; k <= 14; k++) {
    await page.mouse.move(box.x + (box.width * k) / 16, box.y + box.height / 2);
    await page.waitForTimeout(80);
    drawn.add((await art(page).getAttribute("data-phi"))!);
  }
  expect(drawn.size).toBeGreaterThan(6);
  await page.mouse.up();
  await expect(art(page)).toHaveAttribute("aria-busy", "false");
  // Stop alone, once, as the thumb leaves the rest; never Play, whose words
  // alone follow the thumb.
  expect(await page.evaluate(() => (window as any).blinks)).toEqual([
    "Stop roll",
  ]);
});

// Each role has an ink of its own under every scheme and theme, and the
// legend's swatches are the drawing's inks.
test("the inks stay distinct, and the legend follows the scheme", async ({
  page,
}) => {
  for (const s of colorSchemes)
    for (const dark of [false, true]) {
      const inks = Object.values(oloidInks(dark, s.id));
      expect(new Set(inks).size).toBe(inks.length);
    }
  await page.goto("/?study=3d");
  await chooseColorScheme(page, "cobalt");
  const d = await open(page);
  const inks = oloidInks(false, "cobalt");
  const swatches = await d
    .locator(".garden-legend .legend-entry:not(.legend-off) .oloid-swatch")
    .evaluateAll((es) =>
      es.map((e) => ({
        ink: (e as HTMLElement).dataset.ink!,
        color: getComputedStyle(e).backgroundColor,
      })),
    );
  expect(swatches.length).toBe(6);
  for (const { ink, color } of swatches) {
    const [r, g, b] = hex(inks[ink as keyof typeof inks]);
    expect(color).toBe(`rgb(${r}, ${g}, ${b})`);
  }
});

for (const size of splitSizes)
  test(`the study fits a split workspace at ${size.width} × ${size.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    const d = await open(page);
    await checkSplitWorkspace(page, d, {
      back: d.getByRole("button", { name: "Return to study", exact: true }),
      drawings: d.locator("#oloid-artwork"),
      aspect: 1000 / 760,
      least: 110,
      inView: [d.getByRole("button", { name: "Play roll" })],
      first: d.locator(".workspace-panel :is(input, select)").first(),
    });
  });

test("stacked on a phone held upright, everything is reachable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const d = await open(page);
  const a = (await art(page).boundingBox())!;
  expect(a.width).toBeGreaterThan(340);
  expect(a.height / a.width).toBeCloseTo(760 / 1000, 1);
  expect(
    await d.evaluate((e) => e.scrollWidth - e.clientWidth),
  ).toBeLessThanOrEqual(1);
  for (const name of ["Play roll", "Reset view", "Return to study"]) {
    const b = d.getByRole("button", { name, exact: true });
    await b.scrollIntoViewIfNeeded();
    await expect(b).toBeInViewport();
  }
  for (const label of ["Radius r", "Framing", "Duration"]) {
    const f = d.getByLabel(label, { exact: true });
    await f.scrollIntoViewIfNeeded();
    await expect(f).toBeInViewport();
  }
});
