import { test, expect, type Page, type Locator } from "@playwright/test";
import { chooseNotebook } from "./helpers";

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

type Point = [number, number];
// Real multi-touch through the DevTools protocol: every finger lands, moves
// in `steps` even steps from its start to its end, and lifts.
async function fingers(page: Page, from: Point[], to: Point[], steps = 8) {
  const cdp = await page.context().newCDPSession(page);
  const points = (t: number) =>
    from.map(([x, y], i) => ({
      x: x + (to[i][0] - x) * t,
      y: y + (to[i][1] - y) * t,
      id: i,
    }));
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: points(0),
  });
  for (let k = 1; k <= steps; k++)
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: points(k / steps),
    });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await cdp.detach();
}
async function center(target: Locator): Promise<Point> {
  const box = (await target.boundingBox())!;
  return [box.x + box.width / 2, box.y + box.height / 2];
}
const plus = ([x, y]: Point, dx: number, dy = 0): Point => [x + dx, y + dy];

// The world point shown at a screen point of the 2D drawing.
async function world(page: Page, [sx, sy]: Point) {
  return page.locator("#artwork").evaluate(
    (svg, [sx, sy]) => {
      const r = svg.getBoundingClientRect();
      const ratio = Math.max(1000 / r.width, 760 / r.height);
      const scale = Number(svg.getAttribute("data-camera-scale"));
      const [cx, cy] = svg
        .getAttribute("data-camera-center")!
        .split(",")
        .map(Number);
      return {
        x: cx + ((sx - (r.left + r.width / 2)) * ratio) / scale,
        y: cy - ((sy - (r.top + r.height / 2)) * ratio) / scale,
        scale,
      };
    },
    [sx, sy],
  );
}

test("2D: pinch zooms about the fingers, two fingers pan, one finger pans", async ({
  page,
}) => {
  await page.goto("/");
  const art = page.locator("#artwork");
  await expect(art).toBeVisible();
  await art.scrollIntoViewIfNeeded();
  const c = await center(art);
  // An off-center pinch keeps the point between the fingers in place.
  const mid = plus(c, 60, 30);
  const before = await world(page, mid);
  await fingers(
    page,
    [plus(mid, -30), plus(mid, 30)],
    [plus(mid, -90), plus(mid, 90)],
  );
  const after = await world(page, mid);
  expect(after.scale / before.scale).toBeCloseTo(3, 1);
  expect(Math.abs(after.x - before.x) * after.scale).toBeLessThan(1.5);
  expect(Math.abs(after.y - before.y) * after.scale).toBeLessThan(1.5);
  // Moving both fingers together pans at the same scale.
  const centered = await art.getAttribute("data-camera-center");
  await fingers(
    page,
    [plus(c, -40), plus(c, 40)],
    [plus(c, 20, 50), plus(c, 100, 50)],
  );
  await expect(art).not.toHaveAttribute("data-camera-center", centered!);
  expect(Number(await art.getAttribute("data-camera-scale"))).toBeCloseTo(
    after.scale,
    6,
  );
  const panned = await art.getAttribute("data-camera-center");
  await fingers(page, [c], [plus(c, -50, -20)]);
  await expect(art).not.toHaveAttribute("data-camera-center", panned!);
});

test("4D: an off-center pinch keeps the point between the fingers in place", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("#artwork")).toBeVisible();
  await chooseNotebook(page, "4d");
  const art = page.locator("#tesseract-artwork");
  await expect(art).toBeVisible();
  await art.scrollIntoViewIfNeeded();
  const view = async () =>
    JSON.parse((await art.locator("desc").textContent())!).view;
  await expect.poll(async () => !!(await view())).toBe(true);
  // The first vertex drawn, and a screen point, in page units of the
  // 1000 × 760 drawing.
  const vertex = async () => {
    const d = (await art
      .locator('path[data-guide="false"]')
      .first()
      .getAttribute("d"))!;
    const [x, y] = d.slice(1).split(/[L ]/)[0].split(",").map(Number);
    return { x, y };
  };
  const box = (await art.boundingBox())!,
    s = Math.min(box.width / 1000, box.height / 760);
  const c = await center(art);
  const mid = plus(c, 50, -40).map(Math.round) as Point;
  const at = {
    x: 500 + (mid[0] - c[0]) / s,
    y: 380 + (mid[1] - c[1]) / s,
  };
  const start = await view(),
    from = await vertex();
  await fingers(
    page,
    [plus(mid, -30), plus(mid, 30)],
    [plus(mid, -90), plus(mid, 90)],
  );
  await expect
    .poll(async () => (await view()).zoom)
    .toBeCloseTo(start.zoom * 3, 1);
  const k = (await view()).zoom / start.zoom,
    to = await vertex();
  expect(Math.abs(to.x - at.x - (from.x - at.x) * k)).toBeLessThan(1.5);
  expect(Math.abs(to.y - at.y - (from.y - at.y) * k)).toBeLessThan(1.5);
});

test("2D: gestures wait while an animation holds the camera", async ({
  page,
}) => {
  await page.goto("/");
  const art = page.locator("#artwork");
  await expect(art).toBeVisible();
  await page.getByRole("spinbutton", { name: "Duration (seconds)" }).fill("30");
  await page.getByRole("button", { name: "Play animation" }).click();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await art.scrollIntoViewIfNeeded();
  const scale = await art.getAttribute("data-camera-scale");
  const c = await center(art);
  await fingers(page, [plus(c, -30), plus(c, 30)], [plus(c, -90), plus(c, 90)]);
  await expect(art).toHaveAttribute("data-camera-scale", scale!);
});

for (const dimension of ["3d", "4d"] as const)
  test(`${dimension.toUpperCase()}: pinch zooms, two fingers pan, one finger orbits`, async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator("#artwork")).toBeVisible();
    await chooseNotebook(page, dimension);
    const art = page.locator(
      dimension === "3d" ? "#spatial-artwork" : "#tesseract-artwork",
    );
    await expect(art).toBeVisible();
    const view = async () =>
      dimension === "3d"
        ? JSON.parse((await art.getAttribute("data-view"))!)
        : JSON.parse((await art.locator("desc").textContent())!).view;
    await expect.poll(async () => !!(await view())).toBe(true);
    await art.scrollIntoViewIfNeeded();
    const c = await center(art);
    const start = await view();
    await fingers(
      page,
      [plus(c, -30), plus(c, 30)],
      [plus(c, -60), plus(c, 60)],
    );
    await expect
      .poll(async () => (await view()).zoom)
      .toBeCloseTo(start.zoom * 2, 1);
    const zoomed = await view();
    await fingers(
      page,
      [plus(c, -40), plus(c, 40)],
      [plus(c, 0, 40), plus(c, 80, 40)],
    );
    await expect.poll(async () => (await view()).panX).not.toBe(zoomed.panX);
    const panned = await view();
    expect(panned.panY).not.toBe(zoomed.panY);
    expect(panned.yaw).toBe(zoomed.yaw);
    expect(panned.zoom).toBeCloseTo(zoomed.zoom, 9);
    await fingers(page, [c], [plus(c, 60)]);
    await expect.poll(async () => (await view()).yaw).not.toBe(panned.yaw);
    expect((await view()).zoom).toBeCloseTo(zoomed.zoom, 9);
  });

// Raw touch points through the DevTools protocol, for gestures whose fingers
// land, move and lift at different times.
async function touches(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (
    type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel",
    points: { id: number; at: Point }[],
  ) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: points.map(({ id, at: [x, y] }) => ({ id, x, y })),
    });
  return { send, detach: () => cdp.detach() };
}

// A finger keeps hold of what it touched: the world point under each finger
// stays under it as a second finger lands, both pinch, and the first lifts
// while the second drags on. A stale or swapped contact would jump.
test("2D: a second finger joins and leaves a drag without a jump", async ({
  page,
}) => {
  await page.goto("/");
  const art = page.locator("#artwork");
  await expect(art).toBeVisible();
  await art.scrollIntoViewIfNeeded();
  const c = await center(art);
  const t = await touches(page);
  // How far, in page units, the finger has slipped from the world point it
  // held, once the drawing has caught up with the last move.
  const near = (at: Point, expected: { x: number; y: number }) =>
    expect
      .poll(async () => {
        const w = await world(page, at);
        return (
          Math.max(Math.abs(w.x - expected.x), Math.abs(w.y - expected.y)) *
          w.scale
        );
      })
      .toBeLessThan(1.5);
  let one = plus(c, -40, 20);
  const held = await world(page, one);
  await t.send("touchStart", [{ id: 0, at: one }]);
  for (let k = 0; k < 4; k++) {
    one = plus(one, 6, -8);
    await t.send("touchMove", [{ id: 0, at: one }]);
  }
  await near(one, held);
  let two = plus(c, 50, -10);
  const second = await world(page, two);
  await t.send("touchStart", [
    { id: 0, at: one },
    { id: 1, at: two },
  ]);
  // Spread along the line between them: a camera pans and zooms, so only a
  // motion without a turn can keep both points under both fingers.
  const [ux, uy] = [two[0] - one[0], two[1] - one[1]].map(
    (d) => d / Math.hypot(two[0] - one[0], two[1] - one[1]),
  );
  for (let k = 0; k < 6; k++) {
    one = plus(one, -8 * ux, -8 * uy);
    two = plus(two, 10 * ux, 10 * uy);
    await t.send("touchMove", [
      { id: 0, at: one },
      { id: 1, at: two },
    ]);
  }
  await near(one, held);
  await near(two, second);
  // The first finger lifts (touchEnd releases the points it lists); the
  // second drags on alone.
  await page.evaluate(() => {
    const w = window as unknown as { lifted: number[] };
    w.lifted = [];
    addEventListener("pointerup", (e) => w.lifted.push(e.clientX));
  });
  await t.send("touchEnd", [{ id: 0, at: one }]);
  const lifted = await page.evaluate(
    () => (window as unknown as { lifted: number[] }).lifted,
  );
  expect(lifted).toHaveLength(1);
  expect(lifted[0]).toBeCloseTo(one[0], 3);
  for (let k = 0; k < 4; k++) {
    two = plus(two, -12, 9);
    await t.send("touchMove", [{ id: 1, at: two }]);
  }
  await near(two, second);
  await t.send("touchEnd", []);
  await t.detach();
});

// A cancelled touch, as when the system takes it, leaves no contact behind:
// the next finger drags rather than pinching against a ghost.
for (const dimension of ["2d", "3d", "4d"] as const)
  test(`${dimension.toUpperCase()}: a cancelled touch leaves the next drag a drag`, async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.locator("#artwork")).toBeVisible();
    if (dimension !== "2d") await chooseNotebook(page, dimension);
    const art = page.locator(
      {
        "2d": "#artwork",
        "3d": "#spatial-artwork",
        "4d": "#tesseract-artwork",
      }[dimension],
    );
    await expect(art).toBeVisible();
    const view = async () =>
      dimension === "2d"
        ? {
            zoom: Number(await art.getAttribute("data-camera-scale")),
            at: await art.getAttribute("data-camera-center"),
          }
        : dimension === "3d"
          ? JSON.parse((await art.getAttribute("data-view"))!)
          : JSON.parse((await art.locator("desc").textContent())!).view;
    await expect.poll(async () => !!(await view())?.zoom).toBe(true);
    await art.scrollIntoViewIfNeeded();
    const c = await center(art);
    const t = await touches(page);
    await t.send("touchStart", [{ id: 0, at: c }]);
    await t.send("touchMove", [{ id: 0, at: plus(c, 20) }]);
    await t.send("touchCancel", []);
    const start = await view();
    await t.send("touchStart", [{ id: 1, at: plus(c, -60) }]);
    for (let k = 1; k <= 6; k++)
      await t.send("touchMove", [{ id: 1, at: plus(c, -60 + 20 * k) }]);
    await t.send("touchEnd", []);
    await t.detach();
    await expect
      .poll(async () => JSON.stringify(await view()))
      .not.toBe(JSON.stringify(start));
    // A drag moves the view without zooming it.
    expect((await view()).zoom).toBeCloseTo(start.zoom, 9);
  });
