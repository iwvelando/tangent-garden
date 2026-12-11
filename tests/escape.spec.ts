import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { checkSplitWorkspace, splitSizes } from "./workspace-checks";
import { wireStudy } from "./study-link-wire";
import { decodedFrame, decodeVideo, probe } from "./video";
import { sampleColor, swatches } from "../web/escape/palette";
import { CLASS_NAMES, point, type Orbit, type View } from "../web/escape/model";
import { pageBytes } from "./page-bytes";
import { poolSize } from "../web/escape/render";

// The Mandelbrot and Julia study through the real worker: entry and
// return, numerics against the orbit evaluator, gestures, links, playback
// and exports.

const dialog = (page: Page) =>
  page.getByRole("dialog", { name: "Mandelbrot and Julia sets" });
const pane = (page: Page, plane: "parameter" | "dynamical") =>
  dialog(page).locator(`[data-pane="${plane}"]`);
const figure = (page: Page, plane: "parameter" | "dynamical") =>
  pane(page, plane).locator(".escape-figure");

async function settled(page: Page, plane: "parameter" | "dynamical") {
  await expect(pane(page, plane)).toHaveAttribute(
    "data-status",
    /^(final|stopped)$/,
    { timeout: 30000 },
  );
}

async function open(page: Page, name = "Douady's rabbit") {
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

const json = async (
  page: Page,
  plane: "parameter" | "dynamical",
  key: string,
) =>
  JSON.parse((await pane(page, plane).getAttribute(`data-${key}`)) ?? "null");

test("the study opens from the gallery and returns", async ({ page }) => {
  await open(page);
  await expect(pane(page, "parameter")).toHaveAttribute("data-status", "final");
  await dialog(page).getByRole("button", { name: "Return to study" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Browse notebook examples" }),
  ).toBeFocused();
});

// Each pane's retained fields agree with the orbit evaluator at the pixel
// centers the view defines, column from the left and row from the top.
test("fields agree with orbits at the pixel centers", async ({ page }) => {
  await open(page);
  const mismatches = await page.evaluate(async () => {
    const hook = (window as any).__escape;
    const names = ["pending", "escaped", "interior", "undecided", "precision"];
    const out: string[] = [];
    for (const plane of ["parameter", "dynamical"]) {
      const state = hook.state(plane);
      const { view } = state.job;
      const d = view.span / view.width;
      for (let k = 0; k < 60; k++) {
        const i = Math.floor(((k * 37) % 60) * (view.width / 60));
        const j = Math.floor(k * (view.height / 60));
        const x = view.center.x + (2 * i + 1 - view.width) * 0.5 * d;
        const y = view.center.y - (2 * j + 1 - view.height) * 0.5 * d;
        const o = await hook.orbit({
          plane,
          c: state.job.c,
          start: { x, y },
          iterations: state.job.iterations,
        });
        const idx = j * view.width + i;
        const cls = names[state.fields.class[idx]];
        if (
          cls !== o.sample.class ||
          state.fields.iterate[idx] !== o.sample.iterate
        )
          out.push(
            `${plane} (${i},${j}): field ${cls}@${state.fields.iterate[idx]}, orbit ${o.sample.class}@${o.sample.iterate}`,
          );
      }
    }
    return out;
  });
  expect(mismatches).toEqual([]);
});

// The class counts are kept as steps arrive, not recounted on every
// render: through a superseded view and a played motion they still equal a
// count of the fields themselves.
test("the class counts follow the fields through supersession and playback", async ({
  page,
}) => {
  await open(page, "The basilica");
  const d = dialog(page);
  const agree = () =>
    page.evaluate(() => {
      const hook = (window as any).__escape;
      return ["parameter", "dynamical"].map((plane) => {
        const s = hook.state(plane);
        const recount = [0, 0, 0, 0, 0, 0];
        for (const c of s.fields.class) recount[c]++;
        return { plane, kept: hook.counts(plane), recount };
      });
    });
  for (const { kept, recount } of await agree()) expect(kept).toEqual(recount);
  // A view superseded mid-way, then the one after it.
  await figure(page, "dynamical").focus();
  await page.keyboard.press("+");
  await page.keyboard.press("+");
  await settled(page, "dynamical");
  for (const { kept, recount } of await agree()) expect(kept).toEqual(recount);
  await d.getByLabel("Duration", { exact: true }).fill("1");
  await d.getByRole("button", { name: "Play motion" }).click();
  await expect(d.getByRole("button", { name: "Play motion" })).toBeVisible({
    timeout: 15_000,
  });
  for (const { kept, recount } of await agree()) expect(kept).toEqual(recount);
  await settled(page, "dynamical");
  for (const { kept, recount } of await agree()) expect(kept).toEqual(recount);
  // The table shows them.
  const julia = (await agree())[1].kept;
  await expect(d.locator('tr[data-class="escaped"] td').nth(1)).toHaveText(
    julia[1].toLocaleString("en-US"),
  );
});

test("a palette repaints without touching the fields", async ({ page }) => {
  await open(page);
  const fingerprint = () =>
    page.evaluate(() => {
      const s = (window as any).__escape.state("dynamical");
      let h = 0;
      for (let i = 0; i < s.fields.class.length; i++)
        h = (h * 31 + s.fields.class[i] * 7 + s.fields.iterate[i]) | 0;
      const px = (
        document.querySelector(
          '[data-pane="dynamical"] canvas',
        ) as HTMLCanvasElement
      )
        .getContext("2d")!
        .getImageData(0, 0, 40, 40).data;
      return { gen: s.generation, h, px: Array.from(px).join(",") };
    });
  const before = await fingerprint();
  await dialog(page)
    .getByRole("combobox", { name: "Palette" })
    .selectOption("ink");
  await expect.poll(async () => (await fingerprint()).px).not.toBe(before.px);
  const after = await fingerprint();
  expect(after.gen).toBe(before.gen);
  expect(after.h).toBe(before.h);
});

// Rapid selections: only the newest parameter's view is drawn last, and
// no pane ever applies an older view after a newer one.
test("a newer parameter supersedes one still refining", async ({ page }) => {
  await open(page);
  const box = (await figure(page, "parameter").boundingBox())!;
  for (const [fx, fy] of [
    [0.3, 0.4],
    [0.55, 0.3],
    [0.62, 0.5],
    [0.45, 0.62],
  ]) {
    await page.mouse.click(box.x + fx * box.width, box.y + fy * box.height);
    await page.waitForTimeout(90);
  }
  await settled(page, "dynamical");
  const selected = await json(page, "parameter", "selected");
  expect(await json(page, "dynamical", "c")).toEqual(selected);
  const applied = await page.evaluate(() => (window as any).__escape.applied);
  for (const plane of ["parameter", "dynamical"]) {
    const gens: number[] = applied[plane];
    for (let k = 1; k < gens.length; k++)
      expect(gens[k]).toBeGreaterThanOrEqual(gens[k - 1]);
  }
  expect(new Set(applied.dynamical).size).toBeGreaterThan(1);
});

test("a pane's gestures move only that pane", async ({ page }) => {
  await open(page);
  const cameras = async () => ({
    parameter: await json(page, "parameter", "camera"),
    dynamical: await json(page, "dynamical", "camera"),
    scroll: await page.evaluate(() => [scrollX, scrollY]),
  });
  const before = await cameras();
  const box = (await figure(page, "dynamical").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    box.x + box.width / 2 + 60,
    box.y + box.height / 2 + 30,
    {
      steps: 5,
    },
  );
  await page.mouse.up();
  const dragged = await cameras();
  expect(dragged.parameter).toEqual(before.parameter);
  expect(dragged.dynamical.center.x).toBeLessThan(before.dynamical.center.x);
  expect(dragged.dynamical.center.y).toBeGreaterThan(before.dynamical.center.y);
  expect(dragged.dynamical.span).toBe(before.dynamical.span);
  // A drag is not a tap: the orbit's start stays.
  expect(await json(page, "dynamical", "selected")).toEqual({ x: 0, y: 0 });
  const p = (await figure(page, "parameter").boundingBox())!;
  await page.mouse.move(p.x + p.width / 2, p.y + p.height / 2);
  await page.mouse.wheel(0, -300);
  await expect
    .poll(async () => (await json(page, "parameter", "camera")).span)
    .toBeLessThan(before.parameter.span);
  const wheeled = await cameras();
  expect(wheeled.dynamical).toEqual(dragged.dynamical);
  expect(wheeled.scroll).toEqual(before.scroll);
});

// Panning uncovers earlier images (the wide context, finished views) under
// the view that refines, never a blank band.
test("panning shows earlier images under the new view", async ({ page }) => {
  await open(page);
  await page.waitForTimeout(500);
  // Two frames after a pan, before the next view can begin (it waits for
  // the camera to settle), the uncovered strip draws the wide context.
  const blank = await page.evaluate(async () => {
    const figure = document.querySelector(
      '[data-pane="dynamical"] .escape-figure',
    ) as HTMLElement;
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    const section = figure.closest("[data-pane]")!;
    const before = section.getAttribute("data-camera");
    for (let k = 0; k < 2; k++)
      figure.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }),
      );
    while (section.getAttribute("data-camera") === before) await frame();
    await frame();
    await frame();
    const canvas = figure.querySelector("canvas") as HTMLCanvasElement;
    const strip = canvas
      .getContext("2d")!
      .getImageData(0, 0, Math.floor(canvas.width / 8), canvas.height).data;
    const first = [strip[0], strip[1], strip[2]].join();
    let same = 0;
    for (let o = 0; o < strip.length; o += 4)
      if ([strip[o], strip[o + 1], strip[o + 2]].join() === first) same++;
    return same / (strip.length / 4);
  });
  expect(blank).toBeLessThan(0.98);
});

// A finger whose up never arrives (Safari can release a captured touch with
// only lostpointercapture) must not linger as a phantom second finger: the
// next one-finger swipe pans the whole way and never zooms.
test("a lost touch leaves no phantom finger", async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async () => {
    const figure = document.querySelector(
      '[data-pane="dynamical"] .escape-figure',
    ) as HTMLElement;
    const section = figure.closest("[data-pane]")!;
    const r = figure.getBoundingClientRect();
    const send = (type: string, id: number, x: number, primary: boolean) =>
      figure.dispatchEvent(
        new PointerEvent(type, {
          pointerId: id,
          pointerType: "touch",
          isPrimary: primary,
          clientX: r.left + x,
          clientY: r.top + r.height / 2,
          bubbles: true,
        }),
      );
    // A pinch whose second finger is released by capture alone.
    send("pointerdown", 11, 100, true);
    send("pointerdown", 12, 200, false);
    send("lostpointercapture", 12, 200, false);
    send("pointerup", 11, 100, true);
    const frame = () => new Promise((f) => requestAnimationFrame(f));
    await frame();
    const before = JSON.parse(section.getAttribute("data-camera")!);
    // A fresh one-finger swipe of 80 pixels to the right.
    send("pointerdown", 13, 150, true);
    for (let k = 1; k <= 8; k++) send("pointermove", 13, 150 + 10 * k, true);
    send("pointerup", 13, 230, true);
    await frame();
    await frame();
    const after = JSON.parse(section.getAttribute("data-camera")!);
    return {
      span: after.span / before.span,
      moved: ((before.center.x - after.center.x) / before.span) * r.width,
    };
  });
  expect(result.span).toBe(1);
  expect(result.moved).toBeCloseTo(80, 3);
});

test("zoom stops at the float64 precision floor", async ({ page }) => {
  await open(page);
  await figure(page, "dynamical").focus();
  for (let k = 0; k < 160; k++) await page.keyboard.press("+");
  await expect(dialog(page)).toContainText("Zoom stops here");
  await settled(page, "dynamical");
  await expect(pane(page, "dynamical")).toHaveAttribute("data-status", "final");
  const view = await json(page, "dynamical", "view");
  const d = view.span / view.width;
  const m = Math.max(
    Math.abs(view.center.x) + view.span / 2,
    Math.abs(view.center.y) + (view.height * d) / 2,
    1,
  );
  expect(d).toBeGreaterThanOrEqual(1024 * 2 ** (Math.floor(Math.log2(m)) - 52));
});

test.describe("at a retina pixel ratio", () => {
  test.use({ deviceScaleFactor: 2, viewport: { width: 1440, height: 900 } });
  test("an exhausted budget stays visible as partial quality", async ({
    page,
  }) => {
    await open(page);
    await dialog(page)
      .getByRole("combobox", { name: "Iterations" })
      .selectOption("2048");
    await dialog(page)
      .getByRole("combobox", { name: "Budget per view" })
      .selectOption(String(50e6));
    await dialog(page)
      .getByLabel("Example", { exact: true })
      .selectOption({ label: "Seahorse spirals" });
    // Boundary-heavy: four steps in, nearly every sample nears the set.
    await settled(page, "dynamical");
    await figure(page, "dynamical").focus();
    for (let k = 0; k < 4; k++) await page.keyboard.press("+");
    await expect(pane(page, "dynamical")).toHaveAttribute(
      "data-status",
      "stopped",
      { timeout: 30000 },
    );
    const computed = Number(
      await pane(page, "dynamical").getAttribute("data-computed"),
    );
    const total = Number(
      await pane(page, "dynamical").getAttribute("data-total"),
    );
    expect(computed).toBeLessThan(total);
    expect(
      Number(await pane(page, "dynamical").getAttribute("data-attempts")),
    ).toBeLessThanOrEqual(50_000_000);
    await expect(
      dialog(page).locator('[data-quality="dynamical"]'),
    ).toContainText("Stopped by the budget");
    // Drawn at the finest complete level: each pixel off that grid is the
    // bilinear mean of the grid around it, not a hatch or a stripe.
    const off = await page.evaluate(() => {
      const st = (window as any).__escape.state("dynamical");
      const s = st.complete;
      const canvas = document.querySelector(
        '[data-pane="dynamical"] canvas',
      ) as HTMLCanvasElement;
      const { width, height } = st.job.view;
      if (canvas.width !== width || canvas.height !== height) return [-1, 0];
      const px = canvas
        .getContext("2d")!
        .getImageData(0, 0, width, height).data;
      const at = (i: number, j: number, ch: number) =>
        px[4 * (j * width + i) + ch];
      const errors: number[] = [];
      for (let j = s; j < height - 2 * s; j += 37 * s)
        for (let i = s; i < width - 2 * s; i += 29 * s) {
          const x = i + s / 2,
            y = j + s / 2;
          for (let ch = 0; ch < 3; ch++) {
            const mean =
              (at(i, j, ch) +
                at(i + s, j, ch) +
                at(i, j + s, ch) +
                at(i + s, j + s, ch)) /
              4;
            errors.push(Math.abs(at(x, y, ch) - mean));
          }
        }
      return [s, Math.max(...errors)];
    });
    expect(off[0]).toBeGreaterThanOrEqual(2);
    expect(off[1]).toBeLessThanOrEqual(2);
  });
});

test("an out-of-range parameter is refused by field and recovers", async ({
  page,
}) => {
  await open(page);
  const gen = await pane(page, "dynamical").getAttribute("data-generation");
  const re = dialog(page).getByRole("textbox", { name: "Re c", exact: true });
  await re.fill("5");
  await expect(dialog(page).getByRole("alert")).toContainText("|c| at most 4");
  await page.waitForTimeout(300);
  expect(await pane(page, "dynamical").getAttribute("data-generation")).toBe(
    gen,
  );
  await re.fill("-1");
  await expect(dialog(page).getByRole("alert")).toHaveCount(0);
  await expect
    .poll(async () => (await json(page, "dynamical", "c")).x)
    .toBe(-1);
  await settled(page, "dynamical");
});

for (const size of splitSizes)
  test(`split layout at ${size.width} × ${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    await open(page);
    await checkSplitWorkspace(page, dialog(page), {
      back: dialog(page).getByRole("button", { name: "Return to study" }),
      drawings: dialog(page).locator(".escape-figure"),
      aspect: 1000 / 760,
      least: 100,
      // The player stays in view beneath the panes.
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
  const a = (await figure(page, "parameter").boundingBox())!;
  const b = (await figure(page, "dynamical").boundingBox())!;
  expect(a.width).toBeGreaterThan(340);
  expect(b.y).toBeGreaterThan(a.y + a.height);
  const across = await dialog(page).evaluate(
    (d) => d.scrollWidth - d.clientWidth,
  );
  expect(across).toBeLessThanOrEqual(1);
});

// The color the palette gives one sample, computed from the orbit
// evaluator's own result for that point rather than from any field.
function expected(
  o: Orbit,
  plane: "parameter" | "dynamical",
  spacing: number,
  palette: "bands" | "ink" = "bands",
  dark = false,
) {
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
    palette,
    dark,
    swatches(palette, dark),
  ).map(Math.round);
}
const orbitAt = (
  page: Page,
  c: { x: number; y: number },
  z: { x: number; y: number },
  iterations: number,
) =>
  page.evaluate((q) => (window as any).__escape.orbit(q) as Promise<Orbit>, {
    plane: "dynamical" as const,
    c,
    start: z,
    iterations,
  });

test("links reopen the parameter, cameras, motion and palette, and the budget stays on the device", async ({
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
  await d.getByRole("textbox", { name: "Im c", exact: true }).fill("sqrt(2)/2");
  await d.getByRole("textbox", { name: "End Re c", exact: true }).fill("-1/2");
  await d.getByRole("combobox", { name: "Palette" }).selectOption("ink");
  await d.getByRole("combobox", { name: "Iterations" }).selectOption("256");
  await d
    .getByRole("combobox", { name: "Budget per view" })
    .selectOption(String(200e6));
  await d.getByLabel("Duration", { exact: true }).fill("5");
  await figure(page, "dynamical").focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("+");
  await settled(page, "dynamical");
  const camera = await json(page, "dynamical", "camera");
  await d.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(d.getByText("Link copied", { exact: true })).toBeVisible();
  const link: string = await page.evaluate(() => (window as any).copied);
  const saved = wireStudy(new URL(link).hash.slice(3));
  expect(saved.threeBody).toBeUndefined();
  expect(saved.escape).toMatchObject({
    c: { x: -0.1226, y: Math.SQRT1_2 },
    palette: "ink",
    iterations: 256,
    motion: { to: { x: -0.5, y: 0.5868 }, duration: 5 },
    dynamical: { x: camera.center.x, y: camera.center.y, span: camera.span },
  });
  // The budget is this device's, and playback is never saved.
  expect(JSON.stringify(saved.escape)).not.toMatch(/budget|progress/);
  await page.goto(link);
  await expect(d).toBeVisible();
  await settled(page, "dynamical");
  await expect(
    d.getByRole("textbox", { name: "Im c", exact: true }),
  ).toHaveValue(String(Math.SQRT1_2));
  await expect(d.getByRole("combobox", { name: "Palette" })).toHaveValue("ink");
  await expect(
    d.getByRole("combobox", { name: "Budget per view" }),
  ).toHaveValue(String(200e6));
  expect(await json(page, "dynamical", "camera")).toEqual(camera);
  expect((await json(page, "dynamical", "view")).span).toBe(camera.span);
  // Return leaves the notebook's own study as it was.
  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(d).toHaveCount(0);
});

test("the motion moves c along its segment, and scrubbing keeps every control steady", async ({
  page,
}) => {
  await open(page, "The unit disk");
  const d = dialog(page);
  await d.getByLabel("Duration", { exact: true }).fill("2");
  // Every disabled change on the study's buttons while the slider is
  // dragged across the timeline.
  await page.evaluate(() => {
    const changes: string[] = [];
    (window as any).blinks = changes;
    new MutationObserver((records) =>
      records.forEach((r) =>
        changes.push((r.target as HTMLElement).textContent ?? ""),
      ),
    ).observe(document.querySelector("dialog.escape")!, {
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
  // A sought frame refines completely at the parameter that far along.
  const p = Number(await slider.inputValue());
  expect(p).toBeGreaterThan(0.3);
  await expect
    .poll(async () => (await json(page, "dynamical", "c")).x)
    .toBeCloseTo(0.3 * p, 12);
  await settled(page, "dynamical");
  await expect(pane(page, "dynamical")).toHaveAttribute("data-status", "final");
  await expect(d.locator("[data-shown-c]")).toHaveCount(1);
  // Play runs once to the exact end, then stops there.
  await d.getByRole("button", { name: "Resume motion" }).click();
  await expect(d.getByRole("button", { name: "Play motion" })).toBeVisible({
    timeout: 10_000,
  });
  await expect(slider).toHaveValue("1");
  await expect
    .poll(async () => json(page, "dynamical", "c"))
    .toEqual({
      x: 0.3,
      y: 0,
    });
  await settled(page, "dynamical");
  // Pause holds the clock; an edit to c ends the motion and returns to
  // the selected c.
  await d.getByRole("button", { name: "Play motion" }).click();
  await expect
    .poll(async () => Number(await slider.inputValue()))
    .toBeGreaterThan(0.2);
  await d.getByRole("button", { name: "Pause motion" }).click();
  const held = await slider.inputValue();
  await page.waitForTimeout(400);
  await expect(slider).toHaveValue(held);
  await expect(d.getByRole("button", { name: "Resume motion" })).toBeVisible();
  await d.getByRole("textbox", { name: "Im c", exact: true }).fill("1/8");
  await expect(slider).toHaveValue("0");
  await expect(d.locator("[data-shown-c]")).toHaveCount(0);
  await expect
    .poll(async () => json(page, "dynamical", "c"))
    .toEqual({
      x: 0,
      y: 0.125,
    });
  await d.getByRole("textbox", { name: "Im c", exact: true }).fill("0");
  // Play again to the end, then Stop returns to the selected c.
  await d.getByRole("button", { name: "Play motion" }).click();
  await expect(d.getByRole("button", { name: "Play motion" })).toBeVisible({
    timeout: 10_000,
  });
  await expect(slider).toHaveValue("1");
  // Stop returns to the selected c.
  await d.getByRole("button", { name: "Stop motion" }).click();
  await expect(slider).toHaveValue("0");
  await expect
    .poll(async () => json(page, "dynamical", "c"))
    .toEqual({
      x: 0,
      y: 0,
    });
  await expect(d.locator("[data-shown-c]")).toHaveCount(0);
});

// While c moves, each Julia frame replaces the last only once it reaches
// its stride, so the picture never sharpens through a frame's coarser
// levels; and the Julia quality line holds one text, so nothing beneath
// moves.
test("moving frames show at one steady resolution and the quality line holds still", async ({
  page,
}) => {
  await open(page, "The basilica");
  const d = dialog(page);
  await d.getByLabel("Duration", { exact: true }).fill("3");
  await page.evaluate(() => {
    const texts = new Set<string>();
    (window as any).qualityTexts = texts;
    const q = document.querySelector('[data-quality="dynamical"]')!;
    new MutationObserver(() => texts.add(q.textContent ?? "")).observe(q, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    (window as any).__escape.drawn.length = 0;
    (window as any).__escape.painted.length = 0;
  });
  await d.getByRole("button", { name: "Play motion" }).click();
  await expect(d.getByRole("button", { name: "Pause motion" })).toBeVisible();
  await expect(d.getByRole("button", { name: "Play motion" })).toBeVisible({
    timeout: 15_000,
  });
  const drawn: { gen: number; finest?: number; status: string }[] =
    await page.evaluate(() => (window as any).__escape.drawn);
  const frames = drawn.filter((f) => f.finest !== undefined);
  expect(new Set(frames.map((f) => f.gen)).size).toBeGreaterThan(5);
  expect(frames.filter((f) => f.status === "refining")).toEqual([]);
  // Each is painted once, when complete, not level by level.
  const painted: number[] = await page.evaluate(
    () => (window as any).__escape.painted,
  );
  for (const gen of new Set(frames.map((f) => f.gen)))
    expect(
      painted.filter((g) => g === gen),
      `frame ${gen}`,
    ).toHaveLength(1);
  const texts: string[] = await page.evaluate(() => [
    ...(window as any).qualityTexts,
  ]);
  const during = texts.filter((t) => t.includes("Following c"));
  expect(new Set(during).size).toBe(1);
});

// A scrub draws its frame at once, at the stride, and refines it once the
// slider rests.
test("a scrubbed frame is drawn at once and refines when the slider rests", async ({
  page,
}) => {
  await open(page, "The unit disk");
  const d = dialog(page);
  const slider = d.getByRole("slider", { name: "Animation progress" });
  await slider.focus();
  const gen = Number(
    await pane(page, "dynamical").getAttribute("data-generation"),
  );
  await page.keyboard.press("ArrowRight");
  // The frame started with the key, not after a delay.
  const started = await page.evaluate(() => {
    const s = (window as any).__escape.state("dynamical");
    return { gen: s.generation, finest: s.job.finest };
  });
  expect(started.gen).toBeGreaterThan(gen);
  expect(started.finest).toBeGreaterThanOrEqual(1);
  await expect(
    d.locator('[data-quality="dynamical"] [role="status"]'),
  ).toHaveText("Following c");
  await expect(pane(page, "dynamical")).toHaveAttribute(
    "data-status",
    "final",
    { timeout: 30_000 },
  );
  expect(
    await page.evaluate(
      () => (window as any).__escape.state("dynamical").job.finest,
    ),
  ).toBeUndefined();
  const p = Number(await slider.inputValue());
  expect(p).toBeGreaterThan(0);
  expect((await json(page, "dynamical", "c")).x).toBeCloseTo(0.3 * p, 12);
});

// Play pressed just after a seek, before the slider has rested, plays to
// the end: the scrub's rest leaves playback's own frame awaited.
test("playback started just after a seek runs to its end", async ({ page }) => {
  await open(page, "The unit disk");
  const d = dialog(page);
  await d.getByLabel("Duration", { exact: true }).fill("2");
  await page.evaluate(async () => {
    const slider = document.querySelector(
      'dialog.escape input[aria-label="Animation progress"]',
    ) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(slider, "0.3");
    slider.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));
    (
      document.querySelector(
        "#escape-playback .animation-buttons button",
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
// frames of the parameters it passes, though each move comes while a frame
// is still being computed (each worker reply is held back here, as on a
// slower device).
test("a slider dragged without resting keeps drawing new frames", async ({
  page,
}) => {
  await open(page, "The unit disk");
  const d = dialog(page);
  await page.evaluate(() => {
    (window as any).__escape.drawn.length = 0;
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (q: any, ...rest: any[]) {
      if (q?.action === "escape" && q.escape?.step)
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
        (window as any).__escape.drawn
          .filter((f: { finest?: number }) => f.finest !== undefined)
          .map((f: { gen: number }) => f.gen),
      ).size,
  );
  await page.mouse.up();
  expect(frames).toBeGreaterThan(3);
});

// When a scrub rests, the frame refines beneath the one drawn: the Julia
// plane never shows a coarser picture of the same parameter and view than
// it already had, which reads as a flash at each pause of a slow scrub.
test("a frame refining after a scrub never shows coarser than the scrubbed frame", async ({
  page,
}) => {
  await open(page, "The unit disk");
  const d = dialog(page);
  const slider = d.getByRole("slider", { name: "Animation progress" });
  await slider.focus();
  type Shown = { gen: number; finest?: number; status: string; stride: number };
  const shown = (): Promise<Shown[]> =>
    page.evaluate(() => (window as any).__escape.drawn);
  const julia = pane(page, "dynamical");
  for (const _ of [1, 2, 3]) {
    await page.evaluate(() => ((window as any).__escape.drawn.length = 0));
    const was = Number(await julia.getAttribute("data-generation"));
    await page.keyboard.press("ArrowRight");
    // Until the refined view of this scrub is drawn: the status left from
    // the view before the key is not this one's.
    await expect
      .poll(
        async () => {
          const gen = Number(await julia.getAttribute("data-generation"));
          const last = (await shown()).at(-1);
          return (
            gen > was &&
            (await julia.getAttribute("data-status")) === "final" &&
            last?.gen === gen &&
            last.status === "final"
          );
        },
        { timeout: 30_000 },
      )
      .toBe(true);
    // From the key on, each picture drawn is of the scrubbed parameter, and
    // none is coarser than one before it: the scrubbed frame at its stride,
    // then its refinement. A slow worker can see the refinement supersede
    // the scrubbed frame before it is drawn; it then sharpens from its
    // first level, as any edit does.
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
// its pixels: the Julia plane never draws an empty layer, a frame of blank
// plane while scrubbing slowly.
test("a frame set aside before it was drawn still holds its picture", async ({
  page,
}) => {
  await open(page, "The unit disk");
  const blank = await page.evaluate(async () => {
    const hook = (window as any).__escape;
    const state = () => hook.state("dynamical");
    const slider = document.querySelector(
      'dialog.escape input[aria-label="Animation progress"]',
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
      while (state().generation <= gen || state().status === "refining")
        await new Promise((r) => setTimeout(r, 5));
    };
    let gen = state().generation;
    seek(0.2);
    await settle(gen);
    gen = state().generation;
    // Replies come slowly now, so the next frame is still computing when
    // its first step sets the finished one aside, undrawn.
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (q: any, ...rest: any[]) {
      if (q?.action === "escape" && q.escape?.step)
        setTimeout(() => send.call(this, q, ...rest), 40);
      else return send.call(this, q, ...rest);
    };
    seek(0.21);
    while (!hook.applied.dynamical.some((g: number) => g > gen))
      await new Promise((r) => setTimeout(r, 1));
    if (state().status !== "refining") return "the next frame finished";
    window.requestAnimationFrame = raf;
    for (const cb of held.splice(0)) cb(performance.now());
    const c = document.querySelector(
      "#escape-dynamical canvas",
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
  const drawing = figure(page, "dynamical");
  await d.getByRole("button", { name: "About Animation progress" }).click();
  const help = d.locator(".playback .hint");
  await expect(help).toBeVisible();
  const before = (await drawing.boundingBox())!;
  await expect(help.locator(".hint-brief")).toContainText(
    "Playback and scrubbing draw coarser frames; an exported movie has full detail.",
  );
  const settings = d.locator("#escape-export-settings");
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
  ).toMatchObject({ "escape-export": true });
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
  await d.getByRole("textbox", { name: "Re c", exact: true }).fill("-pi/4");
  await d
    .getByRole("combobox", { name: "Example" })
    .selectOption({ label: "The basilica" });
  await page.waitForTimeout(600);
  expect(await json(page, "parameter", "selected")).toEqual({ x: -1, y: 0 });
  await expect(
    d.getByRole("textbox", { name: "Re c", exact: true }),
  ).toHaveValue("-1");
  await settled(page, "dynamical");
  expect(await json(page, "dynamical", "c")).toEqual({ x: -1, y: 0 });
  // A refused expression is named under its own field.
  await d.getByRole("textbox", { name: "End Im c", exact: true }).fill("1/0");
  await expect(d.locator(".field-error")).toHaveCount(1);
  await expect(
    d.getByRole("textbox", { name: "End Im c", exact: true }),
  ).toHaveAttribute("aria-invalid", "true");
  await expect(d.getByRole("button", { name: "Play motion" })).toBeDisabled();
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
  await page.getByRole("menuitem", { name: /PNG · Julia plane/ }).click();
  const bytes = await readFile((await (await download).path())!);
  expect(bytes.includes(Buffer.from('"study":"escape"'))).toBe(true);
  expect(bytes.includes(Buffer.from('"plane":"dynamical"'))).toBe(true);
  const camera = await json(page, "dynamical", "camera");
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
  const c = await json(page, "dynamical", "c");
  const wrong: string[] = [];
  for (let k = 0; k < 48; k++) {
    const i = (k * 211) % 1000,
      j = (k * 97 + 13) % 760;
    const o = await orbitAt(page, c, point(view, i, j), 1024);
    const want = expected(o, "dynamical", view.span / view.width);
    const at = 4 * (j * 1000 + i);
    const got = pixels.data.slice(at, at + 3);
    if (got.some((v, ch) => Math.abs(v - want[ch]) > 1))
      wrong.push(`(${i},${j}) ${o.sample.class}: ${got} vs ${want}`);
  }
  expect(wrong).toEqual([]);
});

// The movie's frames show the Julia plane along the motion: an independent
// decoder reads its frame count and duration, and its first and last
// frames' centers have the colors of c = 0's and c = 0.3's orbits there.
test("the movie's first and last frames show the motion's ends", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await open(page, "The unit disk");
  const d = dialog(page);
  await d.getByLabel("Duration", { exact: true }).fill("1");
  const settings = d.locator("#escape-export-settings");
  if (!(await settings.evaluate((e) => (e as HTMLDetailsElement).open)))
    await settings.locator("summary").click();
  await d.getByLabel("Export format", { exact: true }).selectOption("mp4");
  await d.getByRole("slider", { name: "Export resolution" }).fill("0.5");
  await d.getByLabel("Export frame rate", { exact: true }).selectOption("15");
  // The export owns one image and one set of fields, repainted and cleared
  // for every frame, where each frame once allocated its own (#587).
  await page.evaluate(() => {
    const w = window as any;
    w.frameImages = 0;
    const Base = ImageData;
    w.ImageData = class extends Base {
      constructor(...args: any[]) {
        super(...(args as [number, number]));
        if (this.width === 500 && this.height === 380) w.frameImages++;
      }
    };
  });
  const download = page.waitForEvent("download");
  await d.getByRole("button", { name: /^Export MP4 video/ }).click();
  const path = (await (await download).path())!;
  expect(await page.evaluate(() => (window as any).frameImages)).toBe(1);
  const bytes = await readFile(path);
  expect(bytes.includes(Buffer.from('"study":"escape"'))).toBe(true);
  const timing = probe(path);
  if (timing) {
    expect(timing.frames).toBe(15);
    expect([timing.width, timing.height]).toEqual([500, 380]);
  }
  expect((await decodeVideo(page, bytes)).duration).toBeCloseTo(1, 2);
  const camera = await json(page, "dynamical", "camera");
  const view: View = { ...camera, width: 500, height: 380 };
  for (const [frame, c] of [
    [0, { x: 0, y: 0 }],
    [14, { x: 0.3, y: 0 }],
  ] as const) {
    const rgb = decodedFrame(path, 500, 380, frame);
    if (!rgb) continue;
    // A block of pixels about the center, each its own orbit's color.
    for (const [i, j] of [
      [250, 190],
      [262, 190],
      [250, 200],
    ]) {
      const o = await orbitAt(page, c, point(view, i, j), 1024);
      const want = expected(o, "dynamical", view.span / view.width);
      const at = 3 * (j * 500 + i);
      const got = [rgb[at], rgb[at + 1], rgb[at + 2]];
      expect(
        got.every((v, ch) => Math.abs(v - want[ch]) < 40),
        `frame ${frame} (${i},${j}) ${o.sample.class}: ${got} vs ${want}`,
      ).toBe(true);
    }
  }
  await expect(d.getByRole("button", { name: "Play motion" })).toBeEnabled();
});

// A still shows the view it was asked for: moving the pane while it is
// computed discards it, with no file.
test("a pane moved during a still discards it", async ({ page }) => {
  await open(page);
  const d = dialog(page);
  let saved = false;
  page.on("download", () => (saved = true));
  await d.getByRole("button", { name: "Export image" }).click();
  await page.getByRole("menuitemradio", { name: "4000 × 3040" }).click();
  await page.getByRole("menuitem", { name: /PNG · Mandelbrot plane/ }).click();
  await expect(d.locator(".escape-clock")).toContainText(/Exporting/);
  await figure(page, "parameter").focus();
  await page.keyboard.press("ArrowLeft");
  await expect(d.locator(".escape-clock")).not.toContainText(/Exporting/);
  await expect(d.getByRole("button", { name: "Play motion" })).toBeEnabled();
  await page.waitForTimeout(500);
  expect(saved).toBe(false);
});

// A movie keeps the view, parameter and colors it started with: moving a
// pane while it is computed changes neither the file nor whether it is
// saved. Only Cancel or Return discards it, as in the other studies.
test("a pane moved during a movie export leaves the movie to finish", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await open(page, "The unit disk");
  const d = dialog(page);
  await d.getByLabel("Duration", { exact: true }).fill("3");
  const settings = d.locator("#escape-export-settings");
  if (!(await settings.evaluate((e) => (e as HTMLDetailsElement).open)))
    await settings.locator("summary").click();
  await d.getByLabel("Export format", { exact: true }).selectOption("mp4");
  await d.getByRole("slider", { name: "Export resolution" }).fill("0.5");
  await d.getByLabel("Export frame rate", { exact: true }).selectOption("15");
  const camera = await json(page, "dynamical", "camera");
  const download = page.waitForEvent("download", { timeout: 90_000 });
  await d.getByRole("button", { name: /^Export MP4 video/ }).click();
  await expect(d.locator(".escape-clock")).toContainText(/Exporting/);
  await figure(page, "dynamical").focus();
  await page.keyboard.press("ArrowLeft");
  // The pan landed while the movie was still being computed.
  await expect(d.locator(".escape-clock")).toContainText(/Exporting/);
  expect((await json(page, "dynamical", "camera")).center.x).toBeLessThan(
    camera.center.x,
  );
  const bytes = await readFile((await (await download).path())!);
  // Its record holds the view it started with.
  const view = `"view":{"center":${JSON.stringify(camera.center)}`;
  expect(bytes.includes(Buffer.from(view))).toBe(true);
});

// Each example's card shows its current picture, one per theme, wide like
// a pair of planes, and names the family.
test("every example's card shows its current picture in either theme", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  const cards = gallery.locator("[data-escape-example]");
  await expect(cards).toHaveCount(10);
  await expect(
    gallery.getByRole("region", { name: "Mandelbrot and Julia sets" }),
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
      await expect(thumb).toHaveClass(/wide/);
      await expect(thumb.locator("img")).toHaveAttribute(
        "src",
        new RegExp(`-${theme}(-[\\w-]+)?\\.webp`),
      );
    }
  }
});

// The motion's ends are the selected c and the end entered, exactly, even
// where c₀ + (c₁ − c₀) rounds away from c₁.
test("the motion starts and ends exactly on its parameters", async () => {
  const { motionC, presetEscape } = await import("../web/escape/study");
  const study = {
    ...presetEscape(0),
    c: { x: 1 / 37, y: 1 / 37 },
    motion: { to: { x: -3 / 29, y: -7 / 29 }, duration: 12 },
  };
  expect(study.c.x + (study.motion.to.x - study.c.x)).not.toBe(-3 / 29);
  expect(motionC(study, 0)).toEqual(study.c);
  expect(motionC(study, 1)).toEqual(study.motion.to);
  const half = motionC(study, 0.5);
  expect(half.x).toBeCloseTo((1 / 37 - 3 / 29) / 2, 15);
  expect(half.y).toBeCloseTo((1 / 37 - 7 / 29) / 2, 15);
});

// A movie's frames are computed one after another: each frame's fields
// are dropped once it is painted, so memory stays flat however long the
// movie (it once grew by a whole frame's fields every frame).
// A movie's frames share fields the export owns: each frame starts from
// them cleared to what fresh fields hold, and a set of the wrong size is
// never used.
test("a frame started on an export's fields starts from them cleared", async () => {
  const { Pool, Progressive, newFields } = await import("../web/escape/render");
  const renderer = new Progressive(new Pool([]), () => {});
  const job = {
    plane: "dynamical" as const,
    view: { center: { x: 0, y: 0 }, span: 4, width: 4, height: 3 },
    c: { x: 0, y: 0 },
    iterations: 64,
    budget: 1e6,
  };
  const owned = newFields(12);
  owned.class.fill(3);
  owned.iterate.fill(7);
  owned.period.fill(2);
  owned.smooth.fill(1.5);
  owned.distance.fill(0.25);
  renderer.start(job, owned);
  const fields = renderer.state!.fields;
  expect(fields.class).toBe(owned.class);
  expect(fields).toEqual(newFields(12));
  renderer.start(job, newFields(10));
  expect(renderer.state!.fields.class).not.toBe(owned.class);
  expect(renderer.state!.fields).toEqual(newFields(12));
  renderer.dispose();
});

test("a movie export retains no earlier frame's fields", async ({ page }) => {
  test.setTimeout(180_000);
  await open(page, "The unit disk");
  const d = dialog(page);
  await d.getByLabel("Duration", { exact: true }).fill("4");
  const settings = d.locator("#escape-export-settings");
  if (!(await settings.evaluate((e) => (e as HTMLDetailsElement).open)))
    await settings.locator("summary").click();
  await d.getByLabel("Export format", { exact: true }).selectOption("mp4");
  await d.getByRole("slider", { name: "Export resolution" }).fill("1.25");
  await d.getByLabel("Export frame rate", { exact: true }).selectOption("15");
  const cdp = await page.context().newCDPSession(page);
  const retained = async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    const usage = (await cdp.send("Runtime.getHeapUsage")) as {
      backingStorageSize?: number;
    };
    return (usage.backingStorageSize ?? 0) / 2 ** 20;
  };
  const before = await retained();
  await d.getByRole("button", { name: /^Export MP4 video/ }).click();
  // Halfway through 60 frames of 1250 × 950, each frame's fields 30 MiB.
  await expect(d.locator(".escape-clock")).toContainText(
    /Exporting.*([5-9]\d)%/,
    {
      timeout: 120_000,
    },
  );
  expect(await retained()).toBeLessThan(before + 300);
  await d.getByRole("button", { name: "Cancel export" }).click();
});

// During the motion each frame stops at its playback stride, so nothing
// refines between frames, the stride holds steady, and the Julia column of
// the classes gives each frame's shares rather than counts that churn.
test("playback frames stop at a steady stride and the classes give shares", async ({
  page,
}) => {
  await open(page, "The basilica");
  const d = dialog(page);
  await d.getByLabel("Duration", { exact: true }).fill("3");
  await page.evaluate(() => {
    const seen: [number, number | undefined, number, string][] = [];
    (window as any).frames = seen;
    const look = () => {
      const s = (window as any).__escape.state("dynamical");
      if (s) seen.push([s.generation, s.job.finest, s.complete, s.status]);
      if (seen.length < 4000) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await d.getByRole("button", { name: "Play motion" }).click();
  await expect(d.getByRole("button", { name: "Pause motion" })).toBeVisible();
  const row = (name: string) => d.locator(`tr[data-class="${name}"] td`).nth(1);
  await expect(row("escaped")).toContainText("%");
  await expect(row("pending")).toHaveText("—");
  await expect(d.getByRole("button", { name: "Play motion" })).toBeVisible({
    timeout: 15_000,
  });
  const frames: [number, number | undefined, number, string][] =
    await page.evaluate(() => (window as any).frames);
  const played = frames.filter(([, finest]) => finest !== undefined);
  expect(played.length).toBeGreaterThan(10);
  // No frame computes past its stride.
  for (const [g, finest, complete] of played)
    expect(complete === 0 || complete >= finest!, `frame ${g}`).toBe(true);
  // The stride changes rarely, not frame to frame.
  const strides = new Map(played.map(([g, finest]) => [g, finest]));
  const list = [...strides.values()];
  const changes = list.filter((f, i) => i > 0 && f !== list[i - 1]).length;
  expect(changes).toBeLessThanOrEqual(3);
  // Once the motion ends, the last frame refines and the column counts.
  await settled(page, "dynamical");
  await expect(row("escaped")).not.toContainText("%");
});

test("the orbit can be hidden and shown again", async ({ page }) => {
  await open(page);
  const d = dialog(page);
  await expect(d.locator("[data-orbit]")).toHaveCount(1);
  await d.getByRole("checkbox", { name: "Show the orbit" }).uncheck();
  await expect(d.locator("[data-orbit]")).toHaveCount(0);
  await expect(d.locator("[data-trap]")).toHaveCount(0);
  await d.getByRole("checkbox", { name: "Show the orbit" }).check();
  await expect(d.locator("[data-orbit]")).toHaveCount(1);
});

// Both planes' views share one fewer worker than the cores, leaving one for
// the page, and at most twelve (docs/mathematics.md, "The worker pool").
test("the worker pool leaves a core for the page and stops at twelve", async ({
  page,
}) => {
  expect([1, 2, 3, 7, 8, 12, 13, 14, 18, 64].map((n) => poolSize(n))).toEqual([
    1, 1, 2, 6, 7, 11, 12, 12, 12, 12,
  ]);
  await page.addInitScript(() =>
    Object.defineProperty(Navigator.prototype, "hardwareConcurrency", {
      get: () => 20,
    }),
  );
  await open(page);
  expect(await page.evaluate(() => (window as any).__escape.workers)).toBe(12);
});
