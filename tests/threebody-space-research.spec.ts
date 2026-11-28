import { expect, test, type Page } from "@playwright/test";

// #555 research: the spatial three-body preview through the real worker,
// only with ?research=555. These are the research's targeted checks, not
// T4.2's suite.

const dialog = (page: Page) =>
  page.getByRole("dialog", { name: "Three bodies in space" });
const status = (page: Page) => dialog(page).locator(".threebody-status");
const facts = (page: Page) => dialog(page).locator(".threebody-facts");
const clock = (page: Page) => dialog(page).locator(".threebody-clock");

// Every message the page sends a worker, counted.
async function countPosts(page: Page) {
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    (window as unknown as { posts: number }).posts = 0;
    Worker.prototype.postMessage = function (
      this: Worker,
      ...args: Parameters<Worker["postMessage"]>
    ) {
      (window as unknown as { posts: number }).posts++;
      return post.apply(this, args);
    };
  });
}
const posts = (page: Page) =>
  page.evaluate(() => (window as unknown as { posts: number }).posts);

async function open(page: Page) {
  await page.goto("/?research=555");
  await expect(dialog(page)).toBeVisible();
  await expect(status(page)).toContainText("reached the end", {
    timeout: 20000,
  });
}
async function choose(page: Page, name: string, end: RegExp) {
  await dialog(page).getByLabel("Configuration").selectOption(name);
  await expect(clock(page)).toContainText(end, { timeout: 20000 });
  await expect(dialog(page).locator("svg")).not.toHaveAttribute(
    "aria-busy",
    "true",
  );
}

// The drawing as it stands: trail vertex counts, markers, layers, text.
async function picture(page: Page) {
  return dialog(page)
    .locator(".threebody-drawing")
    .evaluate((svg) => ({
      trails: [...svg.querySelectorAll('path[data-layer="trail"]')].map(
        (p) => (p.getAttribute("d") ?? "").split(/[ML]/).length - 1,
      ),
      ghost: svg.querySelector('path[data-layer="ghost"]')?.getAttribute("d"),
      ghosts: svg.querySelectorAll('path[data-layer="ghost"]').length,
      heads: [...svg.querySelectorAll("circle")].map(
        (c) => `${c.getAttribute("cx")},${c.getAttribute("cy")}`,
      ),
      plane: svg.querySelectorAll('[data-layer="plane"]').length,
      triangle: svg.querySelectorAll('[data-layer="triangle"]').length,
      text: svg.querySelectorAll("text").length,
    }));
}

test("the preview appears only behind its research gate", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("svg").first()).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
  await page.goto("/?research=552");
  await expect(page.locator("svg").first()).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
});

test("the inclined triple opens from the spatial corpus through the worker", async ({
  page,
}) => {
  await open(page);
  await expect(
    dialog(page).getByLabel("Configuration").locator("option"),
  ).toHaveText([
    "An inclined triple",
    "A twisted figure-eight",
    "Burrau's problem, lifted",
    "The figure-eight, in its plane",
  ]);
  await expect(clock(page)).toHaveText("t = 0 of 100");
  // Focus starts on Return, quietly.
  await expect(
    dialog(page).getByRole("button", { name: "Return to study" }),
  ).toBeFocused();
  const p = await picture(page);
  expect(p.heads).toHaveLength(3);
  expect(p.text).toBe(0);
  expect(p.ghosts).toBe(3);
  expect(p.trails).toEqual([2, 2, 2]);
  expect(p.plane).toBe(1);
  // It opens around the pair, which follows their center.
  await expect(dialog(page).getByLabel("Frame")).toHaveValue("pair");
  await expect(facts(page)).toContainText(
    "Farthest any body is from the history's plane0.376",
  );
  await expect(dialog(page)).toContainText("Observed: over 100 time units");
});

test("a planar case in space never leaves its plane", async ({ page }) => {
  await open(page);
  await choose(page, "figure-eight-in-space", /of 32\.87/);
  await expect(facts(page)).toContainText(
    "Farthest any body is from the history's plane0 at t = 0",
  );
  await expect(facts(page)).toContainText(
    "Angular momentum about the center(0, 0, 0)",
  );
});

test("seeking and turning select and project samples without the worker", async ({
  page,
}) => {
  await countPosts(page);
  await open(page);
  const buttons = dialog(page).locator("#threebody-space-playback button");
  await page.evaluate(() => {
    const log: string[] = [];
    (window as unknown as { log: string[] }).log = log;
    const watch = new MutationObserver((m) =>
      m.forEach((r) => log.push((r.target as Element).textContent ?? "")),
    );
    document
      .querySelectorAll("#threebody-space-playback button")
      .forEach((b) =>
        watch.observe(b, { attributes: true, attributeFilter: ["disabled"] }),
      );
  });
  const before = await posts(page);
  const slider = dialog(page).getByRole("slider");
  const box = (await slider.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 20; i++)
    await page.mouse.move(box.x + (box.width * i) / 20, box.y + box.height / 2);
  await page.mouse.up();
  // Scrubbing moved no button but Stop, which follows the thumb leaving the
  // start, and asked the worker for nothing.
  const log = await page.evaluate(
    () => (window as unknown as { log: string[] }).log,
  );
  expect(log.every((b) => b === "Stop motion")).toBe(true);
  expect(log.length).toBeLessThanOrEqual(1);
  await expect(buttons.first()).toBeEnabled();
  expect(await posts(page)).toBe(before);
  await slider.fill("1");
  await expect(clock(page)).toHaveText("t = 100 of 100");
  // A 12-unit window of 20,000 samples over 100 units holds 2,401 samples;
  // the page keeps at most those, never the whole history.
  const end = await picture(page);
  expect(end.trails[0]).toBeGreaterThan(50);
  expect(end.trails[0]).toBeLessThanOrEqual(2401);
  await dialog(page).getByLabel("Trail", { exact: true }).selectOption("whole");
  expect((await picture(page)).trails[0]).toBeGreaterThan(end.trails[0]);
  // Turning the camera moves the drawing, not the physics.
  const shown = await facts(page).innerText();
  const drawing = dialog(page).locator(".threebody-drawing");
  const d = await drawing.boundingBox();
  await page.mouse.move(d!.x + d!.width / 2, d!.y + d!.height / 2);
  await page.mouse.down();
  await page.mouse.move(d!.x + d!.width / 2 + 120, d!.y + d!.height / 2 + 40);
  await page.mouse.up();
  const turned = await picture(page);
  expect(turned.ghost).not.toBe(end.ghost);
  expect(await facts(page).innerText()).toBe(shown);
  await expect(clock(page)).toHaveText("t = 100 of 100");
  expect(await posts(page)).toBe(before);
  await dialog(page).getByLabel("Triangle between the bodies").check();
  expect((await picture(page)).triangle).toBe(1);
  await dialog(page).getByLabel("The history's plane, faintly").uncheck();
  expect((await picture(page)).plane).toBe(0);
});

test("the latest configuration's history wins", async ({ page }) => {
  await open(page);
  const pick = dialog(page).getByLabel("Configuration");
  await pick.selectOption("spatial-pythagorean");
  await pick.selectOption("twisted-eight");
  await expect(clock(page)).toHaveText("t = 0 of 100", { timeout: 20000 });
  await expect(dialog(page)).toContainText(
    "Source: the figure-eight, bodies 1 and 2 given vertical velocities",
  );
  await expect(facts(page)).toContainText(
    "Farthest any body is from the history's plane0.574",
  );
});

test("playback runs the physical clock once and stops at the end", async ({
  page,
}) => {
  await open(page);
  await choose(page, "spatial-pythagorean", /of 43\.12/);
  await dialog(page).getByLabel("Speed").fill("40");
  const before = await picture(page);
  await dialog(page).getByRole("button", { name: "Play motion" }).click();
  await expect(
    dialog(page).getByRole("button", { name: "Pause motion" }),
  ).toBeVisible();
  await page.waitForTimeout(300);
  expect((await picture(page)).heads).not.toEqual(before.heads);
  await expect(
    dialog(page).getByRole("button", { name: "Play motion" }),
  ).toBeVisible({ timeout: 15000 });
  await expect(clock(page)).toHaveText(/^t = 43\.12\d* of 43\.12\d*$/);
  await dialog(page).getByRole("button", { name: "Stop motion" }).click();
  await expect(clock(page)).toHaveText(/^t = 0 of 43\.12/);
});

test("Return closes the preview", async ({ page }) => {
  await open(page);
  await dialog(page).getByRole("button", { name: "Return to study" }).click();
  await expect(dialog(page)).toHaveCount(0);
});

// Two fingers zoom about the drawing and never turn it: the ghost grows
// without changing its shape.
test("a pinch zooms without turning", async ({ page }) => {
  await open(page);
  const svg = dialog(page).locator(".threebody-drawing");
  const shape = () =>
    svg.evaluate((s) => {
      const b = (
        s.querySelector('path[data-layer="ghost"]') as SVGGraphicsElement
      ).getBBox();
      return { w: b.width, h: b.height };
    });
  const before = await shape();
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
      fire("pointerdown", 1, cx - 40, cy);
      fire("pointerdown", 2, cx + 40, cy);
      for (let k = 1; k <= 10; k++) {
        fire("pointermove", 1, cx - 40 - 4 * k, cy - k);
        fire("pointermove", 2, cx + 40 + 4 * k, cy + k);
      }
      fire("pointerup", 1, cx - 80, cy - 10);
      fire("pointerup", 2, cx + 80, cy + 10);
    },
    { cx, cy },
  );
  const after = await shape();
  // The fingers end twice as far apart.
  expect(after.w / before.w).toBeCloseTo(2, 1);
  expect(after.h / before.h).toBeCloseTo(2, 1);
});

// The evidence fits its column at a desktop width and on a phone held
// sideways, with no sideways scrolling.
for (const size of [
  { width: 1440, height: 1000 },
  { width: 832, height: 440 },
])
  test(`the evidence fits its column at ${size.width}×${size.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await open(page);
    const over = await dialog(page).evaluate((d) => {
      const a = d.querySelector("aside")!;
      const dl = a.querySelector(".threebody-facts")!;
      return {
        dialog: d.scrollWidth - d.clientWidth,
        facts: dl.scrollWidth - dl.clientWidth,
        right:
          dl.getBoundingClientRect().right - a.getBoundingClientRect().right,
      };
    });
    expect(over.dialog).toBeLessThanOrEqual(0);
    expect(over.facts).toBeLessThanOrEqual(0);
    expect(over.right).toBeLessThanOrEqual(0.5);
  });
