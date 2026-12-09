import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { checkSplitWorkspace, splitSizes } from "./workspace-checks";
import { wireStudy } from "./study-link-wire";
import { decodedFrame, decodeVideo, probe } from "./video";
import { pageBytes } from "./page-bytes";
import { point, type View } from "../web/escape/model";
import {
  NEWTON_CLASSES,
  type NewtonOrbit,
  type NewtonRoot,
} from "../web/newton/model";
import { newtonColor, newtonSwatches } from "../web/newton/palette";

// Newton basins through the real worker: entry and return, numerics
// against the orbit evaluator, dragging and typing roots, their identities,
// links, playback and exports.

const dialog = (page: Page) =>
  page.getByRole("dialog", { name: "Newton basins" });
const pane = (page: Page) => dialog(page).locator('[data-pane="newton"]');
const figure = (page: Page) => dialog(page).locator("#newton-plane");

async function settled(page: Page) {
  await expect(pane(page)).toHaveAttribute("data-status", /^(final|stopped)$/, {
    timeout: 30000,
  });
}

async function open(page: Page, name = "Three roots") {
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  await gallery
    .locator(`[data-newton-example][data-example-title="${name}"]`)
    .click();
  await gallery.waitFor({ state: "hidden" });
  await expect(dialog(page)).toBeVisible();
  await settled(page);
}

const json = async (page: Page, key: string) =>
  JSON.parse((await pane(page).getAttribute(`data-${key}`)) ?? "null");

// Plane point → page coordinates in the plane.
async function screen(page: Page, p: { x: number; y: number }) {
  const box = (await figure(page).boundingBox())!;
  const cam = await json(page, "camera");
  const scale = box.width / cam.span;
  return {
    x: box.x + box.width / 2 + (p.x - cam.center.x) * scale,
    y: box.y + box.height / 2 - (p.y - cam.center.y) * scale,
  };
}

// The color the palette gives one start, from the orbit evaluator's own
// result for it rather than from any field.
function expected(o: NewtonOrbit, palette: "bands" | "shaded" = "bands") {
  const f = {
    class: Uint8Array.of(NEWTON_CLASSES.indexOf(o.sample.class)),
    iterate: Int32Array.of(o.sample.iterate),
    period: Int32Array.of(o.sample.period),
    smooth: Float64Array.of(o.sample.smooth ?? NaN),
    distance: Float64Array.of(NaN),
    root: Uint8Array.of(o.sample.root),
  };
  return newtonColor(f, 0, palette, false, newtonSwatches(false)).map(
    Math.round,
  );
}
const orbitAt = (
  page: Page,
  roots: NewtonRoot[],
  z: { x: number; y: number },
  iterations: number,
) =>
  page.evaluate(
    (q) => (window as any).__newton.orbit(q) as Promise<NewtonOrbit>,
    { roots, start: z, iterations },
  );

test("the study opens from the gallery and returns", async ({ page }) => {
  await open(page);
  await expect(pane(page)).toHaveAttribute("data-status", "final");
  await dialog(page).getByRole("button", { name: "Return to study" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Browse notebook examples" }),
  ).toBeFocused();
});

// The retained fields agree with the orbit evaluator at the pixel centers
// the view defines, column from the left and row from the top: class, step
// and root.
test("fields agree with orbits at the pixel centers", async ({ page }) => {
  await open(page, "A stolen cycle");
  const mismatches = await page.evaluate(async (names) => {
    const hook = (window as any).__newton;
    const state = hook.state();
    const { view } = state.job;
    const d = view.span / view.width;
    const out: string[] = [];
    const seen = new Set<string>();
    for (let k = 0; k < 80; k++) {
      const i = Math.floor(((k * 37) % 80) * (view.width / 80));
      const j = Math.floor(k * (view.height / 80));
      const x = view.center.x + (2 * i + 1 - view.width) * 0.5 * d;
      const y = view.center.y - (2 * j + 1 - view.height) * 0.5 * d;
      const o = await hook.orbit({
        roots: state.job.roots,
        start: { x, y },
        iterations: state.job.iterations,
      });
      const idx = j * view.width + i;
      const cls = names[state.fields.class[idx]];
      seen.add(cls);
      if (
        cls !== o.sample.class ||
        state.fields.iterate[idx] !== o.sample.iterate ||
        state.fields.root[idx] !== o.sample.root
      )
        out.push(
          `(${i},${j}): field ${cls}@${state.fields.iterate[idx]} root ${state.fields.root[idx]}, orbit ${o.sample.class}@${o.sample.iterate} root ${o.sample.root}`,
        );
    }
    return { out, seen: [...seen].sort() };
  }, NEWTON_CLASSES);
  expect(mismatches.out).toEqual([]);
  // The view holds converged samples and the cycle's.
  expect(mismatches.seen).toEqual(
    expect.arrayContaining(["converged", "cycle"]),
  );
});

// The class and root counts are kept as steps arrive, not recounted on
// every render: through a superseded view and a played motion they still
// equal a count of the fields themselves.
test("the class and root counts follow the fields through supersession and playback", async ({
  page,
}) => {
  await open(page, "Five-fold star");
  const d = dialog(page);
  const agree = () =>
    page.evaluate(() => {
      const hook = (window as any).__newton;
      const s = hook.state();
      const classes = [0, 0, 0, 0, 0, 0];
      const roots: Record<number, number> = {};
      for (let i = 0; i < s.fields.class.length; i++) {
        classes[s.fields.class[i]]++;
        if (s.fields.class[i] === 1)
          roots[s.fields.root[i]] = (roots[s.fields.root[i]] ?? 0) + 1;
      }
      const kept = hook.counts();
      return {
        kept: { classes: kept.classes, roots: Object.fromEntries(kept.roots) },
        recount: { classes, roots },
      };
    });
  const check = async () => {
    const { kept, recount } = await agree();
    expect(kept).toEqual(recount);
  };
  await check();
  await figure(page).focus();
  await page.keyboard.press("+");
  await page.keyboard.press("+");
  await settled(page);
  await check();
  await d.getByLabel("Duration", { exact: true }).fill("1");
  await d.getByRole("button", { name: "Play motion" }).click();
  await expect(d.getByRole("button", { name: "Play motion" })).toBeVisible({
    timeout: 15_000,
  });
  await check();
  await settled(page);
  await check();
});

test("a palette repaints without touching the fields", async ({ page }) => {
  await open(page);
  const fingerprint = () =>
    page.evaluate(() => {
      const s = (window as any).__newton.state();
      let h = 0;
      for (let i = 0; i < s.fields.class.length; i++)
        h =
          (h * 31 +
            s.fields.class[i] * 7 +
            s.fields.iterate[i] +
            s.fields.root[i] * 3) |
          0;
      const px = (
        document.querySelector("#newton-plane canvas") as HTMLCanvasElement
      )
        .getContext("2d")!
        .getImageData(0, 0, 60, 60).data;
      return { gen: s.generation, h, px: Array.from(px).join(",") };
    });
  const before = await fingerprint();
  await dialog(page)
    .getByRole("combobox", { name: "Palette" })
    .selectOption("shaded");
  await expect.poll(async () => (await fingerprint()).px).not.toBe(before.px);
  const after = await fingerprint();
  expect(after.gen).toBe(before.gen);
  expect(after.h).toBe(before.h);
});

// Dragging a root moves its basin with it: frames follow the drag at a
// coarse stride, and on release the plane refines at the new roots. No
// layer of the old roots stays under the new picture, and no root changes
// its ID or color.
test("dragging a root redraws its basins and keeps every identity", async ({
  page,
}) => {
  await open(page);
  const d = dialog(page);
  const before = await json(page, "roots");
  const from = await screen(page, { x: 1, y: 0 });
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await expect(pane(page)).toHaveAttribute("data-dragging", "1");
  const generation = async () =>
    Number(await pane(page).getAttribute("data-generation"));
  const gen = await generation();
  // Frames follow the drag, each stopping at its stride: a move made while
  // a frame is still out is drawn by the frame after it.
  for (let k = 1; k <= 12; k++) {
    const was = await generation();
    await page.mouse.move(from.x - 12 * k, from.y - 6 * k);
    await expect.poll(generation).toBeGreaterThan(was);
  }
  expect(await generation()).toBeGreaterThan(gen + 2);
  const during = await page.evaluate(
    () => (window as any).__newton.state().job.finest,
  );
  expect(during).toBeGreaterThanOrEqual(1);
  await page.mouse.up();
  await expect(pane(page)).not.toHaveAttribute("data-dragging", /./);
  await settled(page);
  await expect(pane(page)).toHaveAttribute("data-status", "final");
  const after = await json(page, "roots");
  expect(after.map((r: NewtonRoot) => r.id)).toEqual([1, 2, 3]);
  expect(after[1]).toEqual(before[1]);
  expect(after[2]).toEqual(before[2]);
  expect(after[0].at.x).toBeLessThan(0.5);
  expect(after[0].at.y).toBeGreaterThan(0.1);
  // The fields show the dragged position, a short decimal.
  const re = d.getByRole("textbox", { name: "Re r₁", exact: true });
  await expect(re).toHaveValue(String(after[0].at.x));
  expect(String(after[0].at.x).length).toBeLessThan(9);
  await expect(d.getByRole("combobox", { name: "Example" })).toHaveValue("-1");
  // Every root-1 sample now lies nearer the moved root than the field's
  // own first step would put it: the fields are the new roots', checked
  // against the evaluator at a few converged samples.
  const wrong = await page.evaluate(async () => {
    const hook = (window as any).__newton;
    const state = hook.state();
    const { view } = state.job;
    const d = view.span / view.width;
    const out: string[] = [];
    for (let k = 0; k < 30; k++) {
      const i = (k * 131) % view.width,
        j = (k * 71) % view.height;
      const x = view.center.x + (2 * i + 1 - view.width) * 0.5 * d;
      const y = view.center.y - (2 * j + 1 - view.height) * 0.5 * d;
      const o = await hook.orbit({
        roots: state.job.roots,
        start: { x, y },
        iterations: state.job.iterations,
      });
      if (state.fields.root[j * view.width + i] !== o.sample.root)
        out.push(`(${i},${j})`);
    }
    return out;
  });
  expect(wrong).toEqual([]);
  // The handles and the classes table still name the same three roots.
  await expect(d.locator("[data-root]")).toHaveCount(3);
  await expect(d.locator('tr[data-class="root-1"]')).toHaveCount(1);
});

// Rapid edits: only the newest roots' view is drawn last, and the plane
// never applies an older view after a newer one.
test("newer roots supersede a view still refining", async ({ page }) => {
  await open(page);
  const d = dialog(page);
  const re = d.getByRole("textbox", { name: "Re r₃", exact: true });
  for (const v of ["-0.4", "-0.3", "-0.2", "-0.1"]) {
    await re.fill(v);
    await page.waitForTimeout(90);
  }
  await expect.poll(async () => (await json(page, "roots"))[2].at.x).toBe(-0.1);
  await settled(page);
  const applied: number[] = await page.evaluate(
    () => (window as any).__newton.applied,
  );
  for (let k = 1; k < applied.length; k++)
    expect(applied[k]).toBeGreaterThanOrEqual(applied[k - 1]);
  expect(new Set(applied).size).toBeGreaterThan(2);
});

// A root's position takes a constant expression; one past ±4 is refused
// under its own field, the plane keeps its last view, and a correction
// recovers.
test("a root past ±4 is refused by field and recovers", async ({ page }) => {
  await open(page);
  const d = dialog(page);
  const gen = await pane(page).getAttribute("data-generation");
  const im = d.getByRole("textbox", { name: "Im r₂", exact: true });
  await im.fill("4.5");
  await expect(d.getByRole("alert")).toContainText("within ±4");
  await expect(im).toHaveAttribute("aria-invalid", "true");
  await page.waitForTimeout(300);
  expect(await pane(page).getAttribute("data-generation")).toBe(gen);
  await expect(d.getByRole("button", { name: "Play motion" })).toBeDisabled();
  await im.fill("sqrt(3)/2");
  await expect(d.getByRole("alert")).toHaveCount(0);
  await expect
    .poll(async () => (await json(page, "roots"))[1].at.y)
    .toBe(Math.sqrt(3) / 2);
  await settled(page);
});

// Removing a root keeps the others' IDs and colors; an added root takes the
// smallest free ID. Roots typed onto one point make one repeated root,
// colored as the lowest ID, and no sample claims the other.
test("roots keep their identities through removal, addition and coincidence", async ({
  page,
}) => {
  await open(page, "Four roots");
  const d = dialog(page);
  const swatch = (id: number) =>
    d
      .locator(`[data-root-row="${id}"] .swatch`)
      .evaluate((e) => getComputedStyle(e).backgroundColor);
  const third = await swatch(3);
  // By keyboard, focus lands on Add root once the button is gone.
  await d.getByRole("button", { name: "Remove root 2" }).focus();
  await page.keyboard.press("Enter");
  await expect(d.locator("[data-root-row]")).toHaveCount(3);
  await expect(d.getByRole("button", { name: "Add root" })).toBeFocused();
  await expect
    .poll(async () =>
      (await json(page, "roots")).map((r: NewtonRoot) => r.id).sort(),
    )
    .toEqual([1, 3, 4]);
  await settled(page);
  expect(await swatch(3)).toBe(third);
  await d.getByRole("button", { name: "Add root" }).click();
  await expect(d.locator('[data-root-row="2"]')).toHaveCount(1);
  // Root 2 typed onto root 4.
  await d.getByRole("textbox", { name: "Re r₂", exact: true }).fill("0");
  await d.getByRole("textbox", { name: "Im r₂", exact: true }).fill("-1");
  await expect(d.locator("[data-coincident]")).toHaveText(
    "Roots 2 and 4 coincide: one root of multiplicity 2, colored as root 2.",
  );
  await expect
    .poll(
      async () =>
        (await json(page, "roots")).find((r: NewtonRoot) => r.id === 2)?.at,
    )
    .toEqual({ x: 0, y: -1 });
  await settled(page);
  const roots = await page.evaluate(() => {
    const s = (window as any).__newton.state();
    return [...new Set(s.fields.root)].sort();
  });
  expect(roots).toEqual(expect.arrayContaining([1, 2, 3]));
  expect(roots).not.toContain(4);
  await expect(d.locator('tr[data-class="root-4"]')).toHaveCount(0);
  await expect(d.locator('tr[data-class="root-2"]')).toHaveCount(1);
});

test("links reopen the roots, motion, camera and palette, and the budget stays on the device", async ({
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
  await open(page);
  const d = dialog(page);
  await d.getByRole("textbox", { name: "Im r₁", exact: true }).fill("1/8");
  await d.getByRole("textbox", { name: "End Re r₂", exact: true }).fill("-1");
  await d.getByRole("combobox", { name: "Palette" }).selectOption("shaded");
  await d.getByRole("combobox", { name: "Iterations" }).selectOption("1024");
  await d
    .getByRole("combobox", { name: "Budget per view" })
    .selectOption(String(200e6));
  await d.getByLabel("Duration", { exact: true }).fill("5");
  await figure(page).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("+");
  await settled(page);
  const camera = await json(page, "camera");
  await d.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(d.getByText("Link copied", { exact: true })).toBeVisible();
  const link: string = await page.evaluate(() => (window as any).copied);
  const saved = wireStudy(new URL(link).hash.slice(3));
  expect(saved.escape).toBeUndefined();
  expect(saved.newton).toMatchObject({
    palette: "shaded",
    iterations: 1024,
    duration: 5,
    camera: { x: camera.center.x, y: camera.center.y, span: camera.span },
  });
  expect(saved.newton.roots[0]).toEqual({
    id: 1,
    at: { x: 1, y: 0.125 },
    to: { x: 0.25, y: 0.1 },
  });
  expect(saved.newton.roots[1].to).toEqual({ x: -1, y: 0.866025 });
  // The budget is this device's, and playback is never saved.
  expect(JSON.stringify(saved.newton)).not.toMatch(/budget|progress/);
  await page.goto(link);
  await expect(d).toBeVisible();
  await settled(page);
  await expect(
    d.getByRole("textbox", { name: "Im r₁", exact: true }),
  ).toHaveValue("0.125");
  await expect(d.getByRole("combobox", { name: "Palette" })).toHaveValue(
    "shaded",
  );
  await expect(
    d.getByRole("combobox", { name: "Budget per view" }),
  ).toHaveValue(String(200e6));
  expect(await json(page, "camera")).toEqual(camera);
  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(d).toHaveCount(0);
});

// Scrubbing moves every root along its segment and never makes a control
// blink; Play runs once to the exact ends; an edit ends the motion.
test("the motion moves the roots along their segments, and scrubbing keeps every control steady", async ({
  page,
}) => {
  await open(page);
  const d = dialog(page);
  await d.getByLabel("Duration", { exact: true }).fill("2");
  await page.evaluate(() => {
    const changes: string[] = [];
    (window as any).blinks = changes;
    new MutationObserver((records) =>
      records.forEach((r) =>
        changes.push((r.target as HTMLElement).textContent ?? ""),
      ),
    ).observe(document.querySelector("dialog.newton")!, {
      attributes: true,
      attributeFilter: ["disabled"],
      subtree: true,
    });
  });
  const slider = d.getByRole("slider", { name: "Animation progress" });
  const box = (await slider.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let k = 1; k <= 10; k++)
    await page.mouse.move(box.x + (box.width * k) / 20, box.y + box.height / 2);
  await page.mouse.up();
  expect(
    (await page.evaluate(() => (window as any).blinks)).filter(
      (t: string) => !/Stop motion|Resume motion|Play motion/.test(t),
    ),
  ).toEqual([]);
  // A sought frame refines completely at the roots that far along.
  const p = Number(await slider.inputValue());
  expect(p).toBeGreaterThan(0.3);
  await expect
    .poll(async () => (await json(page, "roots"))[0].at.x)
    .toBeCloseTo(1 + (0.25 - 1) * p, 12);
  await settled(page);
  await expect(pane(page)).toHaveAttribute("data-status", "final");
  // Play runs once to the exact end, then stops there.
  await d.getByRole("button", { name: "Resume motion" }).click();
  await expect(d.getByRole("button", { name: "Play motion" })).toBeVisible({
    timeout: 10_000,
  });
  await expect(slider).toHaveValue("1");
  await expect
    .poll(async () => (await json(page, "roots"))[0].at)
    .toEqual({ x: 0.25, y: 0.1 });
  await settled(page);
  // Pause holds the clock; an edit to a root ends the motion.
  await d.getByRole("button", { name: "Play motion" }).click();
  await expect
    .poll(async () => Number(await slider.inputValue()))
    .toBeGreaterThan(0.2);
  await d.getByRole("button", { name: "Pause motion" }).click();
  const held = await slider.inputValue();
  await page.waitForTimeout(400);
  await expect(slider).toHaveValue(held);
  await d.getByRole("textbox", { name: "Im r₃", exact: true }).fill("-0.8");
  await expect(slider).toHaveValue("0");
  await expect
    .poll(async () => (await json(page, "roots"))[0].at)
    .toEqual({ x: 1, y: 0 });
  // A study whose roots all stand still has nothing to play.
  await d.getByRole("textbox", { name: "End Re r₁", exact: true }).fill("1");
  await d.getByRole("textbox", { name: "End Im r₁", exact: true }).fill("0");
  await expect(d.getByRole("button", { name: "Play motion" })).toBeDisabled();
  await expect(d.locator(".escape-clock")).toHaveText(
    "Give a root an end to move it.",
  );
});

// While the roots move, each frame replaces the last only once it reaches
// its stride, so the picture never sharpens through a frame's coarser
// levels; and the quality line holds one text, so nothing beneath moves.
test("moving frames show at one steady resolution and the quality line holds still", async ({
  page,
}) => {
  await open(page);
  const d = dialog(page);
  await d.getByLabel("Duration", { exact: true }).fill("3");
  await page.evaluate(() => {
    const texts = new Set<string>();
    (window as any).qualityTexts = texts;
    const q = document.querySelector('[data-quality="newton"]')!;
    new MutationObserver(() => texts.add(q.textContent ?? "")).observe(q, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    (window as any).__newton.drawn.length = 0;
    (window as any).__newton.painted.length = 0;
  });
  await d.getByRole("button", { name: "Play motion" }).click();
  await expect(d.getByRole("button", { name: "Pause motion" })).toBeVisible();
  await expect(d.getByRole("button", { name: "Play motion" })).toBeVisible({
    timeout: 15_000,
  });
  const drawn: { gen: number; finest?: number; status: string }[] =
    await page.evaluate(() => (window as any).__newton.drawn);
  const frames = drawn.filter((f) => f.finest !== undefined);
  expect(new Set(frames.map((f) => f.gen)).size).toBeGreaterThan(5);
  expect(frames.filter((f) => f.status === "refining")).toEqual([]);
  // Each is painted once, when complete, not level by level.
  const painted: number[] = await page.evaluate(
    () => (window as any).__newton.painted,
  );
  for (const gen of new Set(frames.map((f) => f.gen)))
    expect(
      painted.filter((g) => g === gen),
      `frame ${gen}`,
    ).toHaveLength(1);
  const texts: string[] = await page.evaluate(() => [
    ...(window as any).qualityTexts,
  ]);
  const during = texts.filter((t) => t.includes("Following the roots"));
  expect(new Set(during).size).toBe(1);
});

// A scrub draws its frame at once, at the stride, and refines it once the
// slider rests.
test("a scrubbed frame is drawn at once and refines when the slider rests", async ({
  page,
}) => {
  await open(page);
  const d = dialog(page);
  const slider = d.getByRole("slider", { name: "Animation progress" });
  await slider.focus();
  const gen = Number(await pane(page).getAttribute("data-generation"));
  await page.keyboard.press("ArrowRight");
  // The frame started with the key, not after a delay.
  const started = await page.evaluate(() => {
    const s = (window as any).__newton.state();
    return { gen: s.generation, finest: s.job.finest };
  });
  expect(started.gen).toBeGreaterThan(gen);
  expect(started.finest).toBeGreaterThanOrEqual(1);
  await expect(d.locator('[data-quality="newton"] [role="status"]')).toHaveText(
    "Following the roots",
  );
  await expect(pane(page)).toHaveAttribute("data-status", "final", {
    timeout: 30_000,
  });
  expect(
    await page.evaluate(() => (window as any).__newton.state().job.finest),
  ).toBeUndefined();
  const p = Number(await slider.inputValue());
  expect(p).toBeGreaterThan(0);
  expect((await json(page, "roots"))[0].at.x).toBeCloseTo(
    1 + (0.25 - 1) * p,
    12,
  );
});

// Play pressed just after a seek, before the slider has rested, plays to
// the end: the scrub's rest leaves playback's own frame awaited.
test("playback started just after a seek runs to its end", async ({ page }) => {
  await open(page);
  const d = dialog(page);
  await d.getByLabel("Duration", { exact: true }).fill("2");
  await page.evaluate(async () => {
    const slider = document.querySelector(
      'dialog.newton input[aria-label="Animation progress"]',
    ) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(slider, "0.3");
    slider.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));
    (
      document.querySelector(
        "#newton-playback .animation-buttons button",
      ) as HTMLButtonElement
    ).click();
  });
  await expect(d.getByRole("button", { name: "Pause motion" })).toBeVisible();
  await expect(d.getByRole("button", { name: "Play motion" })).toBeVisible({
    timeout: 10_000,
  });
  await expect(
    d.getByRole("slider", { name: "Animation progress" }),
  ).toHaveValue("1");
});

// A slider dragged slowly and continuously, never resting, keeps drawing
// frames of the roots it passes, though each move comes while a frame is
// still being computed (each worker reply is held back here, as on a
// slower device).
test("a slider dragged without resting keeps drawing new frames", async ({
  page,
}) => {
  await open(page);
  const d = dialog(page);
  await page.evaluate(() => {
    (window as any).__newton.drawn.length = 0;
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (q: any, ...rest: any[]) {
      if (q?.action === "newton" && q.newton?.step)
        setTimeout(() => send.call(this, q, ...rest), 15);
      else return send.call(this, q, ...rest);
    };
  });
  const slider = d.getByRole("slider", { name: "Animation progress" });
  const box = (await slider.boundingBox())!;
  await page.mouse.move(box.x + 4, box.y + box.height / 2);
  await page.mouse.down();
  for (let k = 1; k <= 60; k++) {
    await page.mouse.move(
      box.x + 4 + (box.width * 0.6 * k) / 60,
      box.y + box.height / 2,
    );
    await page.waitForTimeout(40);
  }
  const frames = await page.evaluate(
    () =>
      new Set(
        (window as any).__newton.drawn
          .filter((f: { finest?: number }) => f.finest !== undefined)
          .map((f: { gen: number }) => f.gen),
      ).size,
  );
  await page.mouse.up();
  expect(frames).toBeGreaterThan(3);
});

// When a scrub rests, the frame refines beneath the one drawn: the plane
// never shows a coarser picture of the same roots and view than it already
// had, which read as a flash at each pause of a slow scrub.
test("a frame refining after a scrub never shows coarser than the scrubbed frame", async ({
  page,
}) => {
  await open(page);
  const d = dialog(page);
  const slider = d.getByRole("slider", { name: "Animation progress" });
  await slider.focus();
  type Shown = { gen: number; finest?: number; status: string; stride: number };
  const shown = (): Promise<Shown[]> =>
    page.evaluate(() => (window as any).__newton.drawn);
  for (const _ of [1, 2, 3]) {
    await page.evaluate(() => ((window as any).__newton.drawn.length = 0));
    const was = Number(await pane(page).getAttribute("data-generation"));
    await page.keyboard.press("ArrowRight");
    // Until the refined view of this scrub is drawn: the status left from
    // the view before the key is not this one's.
    await expect
      .poll(
        async () => {
          const gen = Number(await pane(page).getAttribute("data-generation"));
          const last = (await shown()).at(-1);
          return (
            gen > was &&
            (await pane(page).getAttribute("data-status")) === "final" &&
            last?.gen === gen &&
            last.status === "final"
          );
        },
        { timeout: 30_000 },
      )
      .toBe(true);
    // From the key on, each picture drawn is of the scrubbed roots, and none
    // is coarser than one before it: the scrubbed frame at its stride, then
    // its refinement. A slow worker can see the refinement supersede the
    // scrubbed frame before it is drawn; it then sharpens from its first
    // level, as any edit does.
    const after = (await shown()).filter((f) => f.gen > was);
    expect(after.length).toBeGreaterThan(0);
    after.forEach((f, k) =>
      expect(f.stride, JSON.stringify(after)).toBeLessThanOrEqual(
        after[Math.max(0, k - 1)].stride,
      ),
    );
  }
});

// A frame finished and then set aside for the next before any draw keeps
// its pixels: the plane never draws an empty layer, which showed as a
// frame of blank plane while scrubbing slowly in Chrome.
test("a frame set aside before it was drawn still holds its picture", async ({
  page,
}) => {
  await open(page);
  const blank = await page.evaluate(async () => {
    const hook = (window as any).__newton;
    const slider = document.querySelector(
      'dialog.newton input[aria-label="Animation progress"]',
    ) as HTMLInputElement;
    const seek = (v: number) => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(slider, String(v));
      slider.dispatchEvent(new Event("input", { bubbles: true }));
    };
    // Hold every draw back.
    const held: FrameRequestCallback[] = [];
    const raf = window.requestAnimationFrame;
    window.requestAnimationFrame = (cb) => (held.push(cb), 0);
    const settle = async (gen: number) => {
      while (
        hook.state().generation <= gen ||
        hook.state().status === "refining"
      )
        await new Promise((r) => setTimeout(r, 5));
    };
    let gen = hook.state().generation;
    seek(0.2);
    await settle(gen);
    gen = hook.state().generation;
    // Replies come slowly now, so the next frame is still computing when
    // its first step sets the finished one aside, undrawn.
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (q: any, ...rest: any[]) {
      if (q?.action === "newton" && q.newton?.step)
        setTimeout(() => send.call(this, q, ...rest), 40);
      else return send.call(this, q, ...rest);
    };
    seek(0.21);
    while (!hook.applied.some((g: number) => g > gen))
      await new Promise((r) => setTimeout(r, 1));
    if (hook.state().status !== "refining") return "the next frame finished";
    window.requestAnimationFrame = raf;
    for (const cb of held.splice(0)) cb(performance.now());
    const c = document.querySelector(
      "#newton-plane canvas",
    ) as HTMLCanvasElement;
    const row = c
      .getContext("2d")!
      .getImageData(0, c.height >> 1, c.width, 1).data;
    for (let i = 4; i < row.length; i += 4)
      if (row[i] !== row[0] || row[i + 1] !== row[1] || row[i + 2] !== row[2])
        return false;
    return true;
  });
  expect(blank).toBe(false);
});

// The progress help says that playback and scrubbing draw coarser frames
// than a movie, and its link opens the movie's export settings, brings them
// into view and focuses them, while the drawing stays where it is.
test("the progress help links playback's coarser frames to the movie export", async ({
  page,
}) => {
  await open(page);
  const d = dialog(page);
  const drawing = figure(page);
  await d.getByRole("button", { name: "About Animation progress" }).click();
  const help = d.locator(".playback .hint");
  await expect(help).toBeVisible();
  const before = (await drawing.boundingBox())!;
  await expect(help.locator(".hint-brief")).toContainText(
    "Playback and scrubbing draw coarser frames; an exported movie has full detail.",
  );
  const settings = d.locator("#newton-export-settings");
  await expect(settings).not.toHaveAttribute("open", "");
  await help.getByRole("button", { name: "exported movie" }).click();
  await expect(settings).toHaveAttribute("open", "");
  await expect(settings.locator("summary")).toBeFocused();
  await expect(settings.locator("summary")).toBeInViewport();
  expect(await drawing.boundingBox()).toEqual(before);
  // The section stays open next time, as when its summary is clicked.
  expect(
    await page.evaluate(() =>
      JSON.parse(localStorage.getItem("tangent-garden.sections") ?? "{}"),
    ),
  ).toMatchObject({ "newton-export": true });
});

test("choosing an example drops an evaluation still out and takes its own values", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (q: any, ...rest: any[]) {
      if (q.action === "scalars")
        setTimeout(() => send.call(this, q, ...rest), 300);
      else return send.call(this, q, ...rest);
    };
  });
  await open(page);
  const d = dialog(page);
  await d.getByRole("textbox", { name: "Re r₁", exact: true }).fill("-pi/4");
  await d
    .getByRole("combobox", { name: "Example" })
    .selectOption({ label: "Two roots" });
  await page.waitForTimeout(600);
  await settled(page);
  expect((await json(page, "roots")).map((r: NewtonRoot) => r.at)).toEqual([
    { x: -1, y: 0 },
    { x: 1, y: 0 },
  ]);
  await expect(
    d.getByRole("textbox", { name: "Re r₁", exact: true }),
  ).toHaveValue("-1");
  // A refused expression is named under its own field.
  await d.getByRole("textbox", { name: "End Im r₂", exact: true }).fill("1/0");
  await expect(d.locator(".field-error")).toHaveCount(1);
  await expect(
    d.getByRole("textbox", { name: "End Im r₂", exact: true }),
  ).toHaveAttribute("aria-invalid", "true");
  await expect(d.getByRole("button", { name: "Play motion" })).toBeDisabled();
});

// A tap follows that start: its steps are drawn and listed with their
// residuals, and the disk that certified the root is drawn; the orbit can
// be hidden.
test("a tap follows a start's Newton steps to the disk that decides it", async ({
  page,
}) => {
  await open(page, "Two roots");
  const d = dialog(page);
  const at = await screen(page, { x: 1.5, y: 0.25 });
  await page.mouse.click(at.x, at.y);
  await expect(d.locator("[data-orbit-class]")).toHaveAttribute(
    "data-orbit-class",
    "converged",
  );
  await expect(d.locator(".escape-facts dd").nth(1)).toContainText(
    "converges to root 2",
  );
  const steps = d.locator(".newton-steps tbody tr");
  expect(await steps.count()).toBeGreaterThan(1);
  // The residual |p(z₀)| = |z₀² − 1| for roots ±1.
  const start = await json(page, "selected");
  const residual = Math.hypot(
    start.x * start.x - start.y * start.y - 1,
    2 * start.x * start.y,
  );
  const shown = Number(
    (await steps.nth(0).locator("td").nth(1).innerText()).replace("−", "-"),
  );
  expect(shown).toBeCloseTo(residual, 2);
  await expect(d.locator("[data-disk]")).toHaveCount(1);
  await expect(d.locator("[data-orbit]")).toHaveCount(1);
  await d.getByRole("checkbox", { name: "Show the orbit" }).uncheck();
  await expect(d.locator("[data-orbit]")).toHaveCount(0);
  await expect(d.locator("[data-disk]")).toHaveCount(0);
});

// A still is computed afresh at its own size: each pixel is the color of
// its own pixel center's orbit, as the orbit evaluator classifies it.
test("a still is computed at its target size and agrees with the evaluator", async ({
  page,
}) => {
  await open(page);
  const d = dialog(page);
  await d.getByRole("button", { name: "Export image" }).click();
  await page.getByRole("menuitemradio", { name: "1000 × 760" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: /PNG · basins/ }).click();
  const bytes = await readFile((await (await download).path())!);
  expect(bytes.includes(Buffer.from('"study":"newton"'))).toBe(true);
  expect(bytes.includes(Buffer.from('"version":"newton/1"'))).toBe(true);
  const camera = await json(page, "camera");
  const roots: NewtonRoot[] = await json(page, "roots");
  const view: View = { ...camera, width: 1000, height: 760 };
  const pixels = await page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(
      new Blob([new Uint8Array(data)], { type: "image/png" }),
    );
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    return {
      width: bitmap.width,
      height: bitmap.height,
      data: Array.from(
        ctx.getImageData(0, 0, bitmap.width, bitmap.height).data,
      ),
    };
  }, pageBytes(bytes));
  expect([pixels.width, pixels.height]).toEqual([1000, 760]);
  const wrong: string[] = [];
  for (let k = 0; k < 48; k++) {
    const i = (k * 211) % 1000,
      j = (k * 97 + 13) % 760;
    const o = await orbitAt(page, roots, point(view, i, j), 256);
    const want = expected(o);
    const p = 4 * (j * 1000 + i);
    const got = pixels.data.slice(p, p + 3);
    if (got.some((v, ch) => Math.abs(v - want[ch]) > 1))
      wrong.push(`(${i},${j}) ${o.sample.class}: ${got} vs ${want}`);
  }
  expect(wrong).toEqual([]);
});

// The movie's frames show the basins along the motion: an independent
// decoder reads its frame count and duration, and its first and last
// frames have the colors of the opening and the ending roots' orbits.
test("the movie's first and last frames show the motion's ends", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await open(page);
  const d = dialog(page);
  await d.getByLabel("Duration", { exact: true }).fill("1");
  const settings = d.locator("#newton-export-settings");
  if (!(await settings.evaluate((e) => (e as HTMLDetailsElement).open)))
    await settings.locator("summary").click();
  await d.getByLabel("Export format", { exact: true }).selectOption("mp4");
  await d.getByRole("slider", { name: "Export resolution" }).fill("0.5");
  await d.getByLabel("Export frame rate", { exact: true }).selectOption("15");
  const download = page.waitForEvent("download");
  await d.getByRole("button", { name: /^Export MP4 video/ }).click();
  const path = (await (await download).path())!;
  const bytes = await readFile(path);
  expect(bytes.includes(Buffer.from('"study":"newton"'))).toBe(true);
  const timing = probe(path);
  if (timing) {
    expect(timing.frames).toBe(15);
    expect([timing.width, timing.height]).toEqual([500, 380]);
  }
  expect((await decodeVideo(page, bytes)).duration).toBeCloseTo(1, 2);
  const camera = await json(page, "camera");
  const view: View = { ...camera, width: 500, height: 380 };
  const start: NewtonRoot[] = await json(page, "roots");
  const end = start.map((r) =>
    r.id === 1 ? { id: 1, at: { x: 0.25, y: 0.1 } } : r,
  );
  for (const [frame, roots] of [
    [0, start],
    [14, end],
  ] as const) {
    const rgb = decodedFrame(path, 500, 380, frame);
    if (!rgb) continue;
    // Pixels in each basin's interior, each its own orbit's color.
    for (const [i, j] of [
      [120, 60],
      [120, 320],
      [430, 190],
    ]) {
      const o = await orbitAt(page, roots, point(view, i, j), 256);
      const want = expected(o);
      const p = 3 * (j * 500 + i);
      const got = [rgb[p], rgb[p + 1], rgb[p + 2]];
      expect(
        got.every((v, ch) => Math.abs(v - want[ch]) < 40),
        `frame ${frame} (${i},${j}) ${o.sample.class}: ${got} vs ${want}`,
      ).toBe(true);
    }
  }
  await expect(d.getByRole("button", { name: "Play motion" })).toBeEnabled();
});

// A still shows the view it was asked for: dragging a root while it is
// computed discards it, with no file.
test("a root moved during a still discards it", async ({ page }) => {
  await open(page);
  const d = dialog(page);
  let saved = false;
  page.on("download", () => (saved = true));
  await d.getByRole("button", { name: "Export image" }).click();
  await page.getByRole("menuitemradio", { name: "4000 × 3040" }).click();
  await page.getByRole("menuitem", { name: /PNG · basins/ }).click();
  await expect(d.locator(".escape-clock")).toContainText(/Exporting/);
  await figure(page).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(d.locator(".escape-clock")).not.toContainText(/Exporting/);
  await page.waitForTimeout(500);
  expect(saved).toBe(false);
});

for (const size of splitSizes)
  test(`split layout at ${size.width} × ${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    await open(page);
    await checkSplitWorkspace(page, dialog(page), {
      back: dialog(page).getByRole("button", { name: "Return to study" }),
      drawings: figure(page),
      aspect: 1000 / 760,
      least: 100,
      inView: [
        dialog(page).getByRole("button", { name: "Play motion" }),
        dialog(page).getByRole("slider", { name: "Animation progress" }),
      ],
      first: dialog(page).getByLabel("Example", { exact: true }),
    });
  });

test("stacked on a phone held upright", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const a = (await figure(page).boundingBox())!;
  expect(a.width).toBeGreaterThan(340);
  expect(a.height / a.width).toBeCloseTo(760 / 1000, 1);
  const across = await dialog(page).evaluate(
    (d) => d.scrollWidth - d.clientWidth,
  );
  expect(across).toBeLessThanOrEqual(1);
});

// A touch that loses its capture ends the drag, so the next touch pans
// rather than moving the root.
test("a lost touch ends a root's drag", async ({ page }) => {
  await open(page);
  const from = await screen(page, { x: 1, y: 0 });
  const plane = figure(page);
  const fire = (type: string, x: number, y: number) =>
    plane.dispatchEvent(type, {
      pointerId: 7,
      pointerType: "touch",
      isPrimary: true,
      clientX: x,
      clientY: y,
      bubbles: true,
    });
  await fire("pointerdown", from.x, from.y);
  await expect(pane(page)).toHaveAttribute("data-dragging", "1");
  await fire("lostpointercapture", from.x, from.y);
  await expect(pane(page)).not.toHaveAttribute("data-dragging", /./);
});

// Each example's card shows its current picture, one per theme, and names
// the family.
test("every example's card shows its current picture in either theme", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  const cards = gallery.locator("[data-newton-example]");
  await expect(cards).toHaveCount(6);
  await expect(
    gallery.getByRole("region", { name: "Newton basins" }),
  ).toBeVisible();
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const card of await cards.all()) {
      await card.scrollIntoViewIfNeeded();
      const thumb = card.locator(".example-thumb");
      await expect(
        thumb,
        (await card.getAttribute("data-example-title"))!,
      ).toHaveAttribute("data-state", "ready");
      await expect(thumb.locator("img")).toHaveAttribute(
        "src",
        new RegExp(`-${theme}(-[\\w-]+)?\\.webp`),
      );
    }
  }
});

// The motion's ends are the roots and their ends, exactly, even where
// r₀ + (r₁ − r₀) rounds away from r₁.
test("the motion starts and ends exactly on its roots", async () => {
  const { rootsAt, presetNewton } = await import("../web/newton/study");
  const study = {
    ...presetNewton(0),
    roots: [
      { id: 1, at: { x: 1 / 37, y: 1 / 37 }, to: { x: -3 / 29, y: -7 / 29 } },
      { id: 4, at: { x: 0.5, y: 0 }, to: { x: 0.5, y: 0 } },
    ],
  };
  expect(1 / 37 + (-3 / 29 - 1 / 37)).not.toBe(-3 / 29);
  expect(rootsAt(study, 0)).toEqual([
    { id: 1, at: study.roots[0].at },
    { id: 4, at: study.roots[1].at },
  ]);
  expect(rootsAt(study, 1)).toEqual([
    { id: 1, at: study.roots[0].to },
    { id: 4, at: study.roots[1].to },
  ]);
  const half = rootsAt(study, 0.5)[0].at;
  expect(half.x).toBeCloseTo((1 / 37 - 3 / 29) / 2, 15);
  expect(half.y).toBeCloseTo((1 / 37 - 7 / 29) / 2, 15);
});

// A dragged position is the decimal nearest it at a tenth of a pixel,
// with no floating-point tail.
test("a dragged root lands on a short decimal", async () => {
  const { snap } = await import("../web/newton/study");
  expect(snap(0.30000000000000004, 0.004)).toBe(0.3);
  expect(snap(-1.23456789, 0.004)).toBe(-1.2346);
  expect(snap(1.23456789, 0.04)).toBe(1.235);
  expect(snap(-0.00001, 0.004)).toBe(0);
  expect(Object.is(snap(-0.00001, 0.004), -0)).toBe(false);
  expect(snap(123.4, 200)).toBe(120);
});

// The plane's views share the Mandelbrot and Julia sets' pool size.
test("the worker pool is the Mandelbrot and Julia sets' size", async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(Navigator.prototype, "hardwareConcurrency", {
      get: () => 20,
    }),
  );
  await open(page);
  expect(await page.evaluate(() => (window as any).__newton.workers)).toBe(12);
});
