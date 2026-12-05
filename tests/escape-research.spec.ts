import { expect, test, type Page } from "@playwright/test";
import { checkSplitWorkspace, splitSizes } from "./workspace-checks";

// #558 research: the Mandelbrot and Julia preview through the real worker,
// only with ?research=558. These are the research's targeted checks, not
// F2's suite.

const dialog = (page: Page) =>
  page.getByRole("dialog", { name: "Mandelbrot and Julia planes" });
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

async function open(page: Page) {
  await page.goto("/?research=558");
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

test("the preview appears only behind the research gate", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("svg").first()).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
  await open(page);
  await expect(pane(page, "parameter")).toHaveAttribute("data-status", "final");
  await dialog(page).getByRole("button", { name: "Return to study" }).click();
  await expect(dialog(page)).toHaveCount(0);
});

// Each pane's retained fields agree with the orbit evaluator at the pixel
// centers the view defines, column from the left and row from the top.
test("fields agree with orbits at the pixel centers", async ({ page }) => {
  await open(page);
  const mismatches = await page.evaluate(async () => {
    const hook = (window as any).__escape558;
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

test("a palette repaints without touching the fields", async ({ page }) => {
  await open(page);
  const fingerprint = () =>
    page.evaluate(() => {
      const s = (window as any).__escape558.state("dynamical");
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
  await dialog(page).getByLabel("Palette").selectOption("ink");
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
  const applied = await page.evaluate(
    () => (window as any).__escape558.applied,
  );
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
  await expect(dialog(page)).toContainText("at the float64 precision floor");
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
    await dialog(page).getByLabel("Iterations per sample").selectOption("2048");
    await dialog(page).getByLabel("Budget per view").selectOption(String(50e6));
    await dialog(page)
      .getByLabel("Example", { exact: true })
      .selectOption({ label: "Spirals, c = −0.7269 + 0.1889i" });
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
      const st = (window as any).__escape558.state("dynamical");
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
  const re = dialog(page).getByLabel("Re c");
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
      aspect: 4 / 3,
      least: 100,
      inView: [],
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
