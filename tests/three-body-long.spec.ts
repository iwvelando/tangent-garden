import { test, expect, type Locator, type Page } from "@playwright/test";
import { deflateRawSync } from "node:zlib";
import { readFile } from "node:fs/promises";
import { decodedFrame, decodeVideo, probe } from "./video";
import { wireStudy } from "./study-link-wire";

// Long three-body histories (CAP10, #705): the cubics between kept steps
// worked by hand, then their production path in the browser: the seven long
// examples, progress and stopping, the moment at any time, very long
// trails, twins, late prints, links, stills and movies. The integration,
// its kept steps, memory and limits are engine/threebody's kept_test.go.

const rosette = "A figure-eight turns into a rosette";
const flower = "A twisted eight opens into a flower";
const planarLong = [
  rosette,
  "A distant companion weaves a band",
  "A figure-eight that breaks at last",
];
const spatialLong = [
  flower,
  "A woven shell",
  "A shell woven over the poles",
  "The Earth, the Moon and the Sun",
];

// Three steps of bodies whose coordinates are cubics of time, which the
// kept cubics reproduce exactly.
function cubicHistory(d: 2 | 3) {
  const at = (t: number) => {
    const p: number[] = [],
      v: number[] = [];
    for (let i = 0; i < 3; i++)
      for (let q = 0; q < d; q++) {
        const [a, b, c] = [i + 1, q - 1, 0.5 * i - q];
        p.push(a + b * t + c * t * t + 0.25 * t ** 3);
        v.push(b + 2 * c * t + 0.75 * t * t);
      }
    return [...p, ...v];
  };
  const times = [0, 0.5, 2];
  const vec = (s: number[], o: number) =>
    d === 3 ? { x: s[o], y: s[o + 1], z: s[o + 2] } : { x: s[o], y: s[o + 1] };
  return {
    at,
    history: {
      kept: Float64Array.from(times.flatMap((t) => [t, ...at(t)])),
      times: [],
      available: 3,
      final: { time: 2, positions: [0, 1, 2].map((i) => vec(at(2), d * i)) },
    } as any,
  };
}

test("between kept steps a body follows their cubic, and never past the ends", async () => {
  const { stateAt, stepAt, stepsOf, vectorsAt } =
    await import("../web/threebody/kept");
  const { pastSamples, sampleAt } = await import("../web/threebody/model");
  for (const d of [2, 3] as const) {
    const { at, history } = cubicHistory(d);
    const h = stepsOf(history);
    expect([h.d, h.stride, h.n]).toEqual([d, 1 + 6 * d, 3]);
    for (const t of [0, 0.1, 0.5, 0.77, 1.9, 2]) {
      const s = stateAt(h, t);
      at(t).forEach((x, k) => expect(s[k]).toBeCloseTo(x, 12));
    }
    expect([...stateAt(h, -1)]).toEqual(at(0));
    expect([...stateAt(h, 3)]).toEqual(at(2));
    const v = vectorsAt<any>(h, 1.25);
    expect(v.positions[1].y).toBeCloseTo(at(1.25)[d + 1], 12);
    expect(v.velocities[2].x).toBeCloseTo(at(1.25)[3 * d + 2 * d], 12);
    expect("z" in v.positions[0]).toBe(d === 3);
    expect([0, 0.49, 0.5, 1.9, 2, 9].map((t) => stepAt(h, t))).toEqual([
      0, 0, 1, 1, 2, 2,
    ]);
    expect(sampleAt(history, 0.6)).toBe(1);
    expect(pastSamples(history)).toBe(false);
  }
});

test("a trail is the history's own Bézier curves, from its moment to its moment", async () => {
  const { stateAt, stepsOf, trace } = await import("../web/threebody/kept");
  const { at, history } = cubicHistory(2);
  const h = stepsOf(history);
  const map = { m: [100, 0, 0, 0, -100, 0], x: 500, y: 380, scale: 100 } as any;
  for (const [from, to] of [
    [0, 2],
    [0.2, 0.3],
    [0.2, 1.7],
    [0.5, 2],
  ]) {
    const points: number[][] = [];
    let last: number[] = [];
    trace(h, map, 1, from, to, {
      moveTo: (x, y) => void (last = [x, y]),
      bezierCurveTo: (a, b, c, d, x, y) => {
        // The curve's points, by its Bernstein form.
        for (let k = 0; k <= 8; k++) {
          const s = k / 8,
            r = 1 - s;
          points.push([
            r ** 3 * last[0] +
              3 * r * r * s * a +
              3 * r * s * s * c +
              s ** 3 * x,
            r ** 3 * last[1] +
              3 * r * r * s * b +
              3 * r * s * s * d +
              s ** 3 * y,
          ]);
        }
        last = [x, y];
      },
    });
    const page = (t: number) => [500 + 100 * at(t)[2], 380 - 100 * at(t)[3]];
    const near = (p: number[], q: number[]) => {
      expect(p[0]).toBeCloseTo(q[0], 8);
      expect(p[1]).toBeCloseTo(q[1], 8);
    };
    near(points[0], page(from));
    near(points.at(-1)!, page(to));
    // Every drawn point is the body's at some moment of the span.
    for (const p of points) {
      let best = Infinity;
      for (let k = 0; k <= 4000; k++) {
        const q = page(from + ((to - from) * k) / 4000);
        best = Math.min(best, Math.hypot(p[0] - q[0], p[1] - q[1]));
      }
      expect(best).toBeLessThan(0.1);
    }
  }
  // Following the pair draws each body from bodies 1 and 2's center.
  const { heads } = await import("../web/threebody/kept");
  const s = stateAt(h, 1);
  const followed = heads(h, { ...map, follow: [0.25, 0.75] }, 1);
  expect(followed[2].x).toBeCloseTo(
    500 + 100 * (s[4] - (0.25 * s[0] + 0.75 * s[2])),
    8,
  );
});

test("only what the page can show is drawn, more of it as the view closes in", async () => {
  const { stepsOf, thin } = await import("../web/threebody/kept");
  const n = 400;
  // A circle at a kept step every 0.05 radians.
  const kept = Float64Array.from(
    Array.from({ length: n }, (_, k) => {
      const t = 0.05 * k,
        c = Math.cos(t),
        s = Math.sin(t);
      return [t, c, s, 2 * c, 2 * s, 0, 0, -s, c, -2 * s, 2 * c, 0, 0];
    }).flat(),
  );
  const h = stepsOf({ kept, final: { positions: [{ x: 0, y: 0 }] } } as any);
  const at = (scale: number) =>
    thin(h, { m: [scale, 0, 0, 0, -scale, 0], x: 0, y: 0, scale });
  const far = at(100),
    close = at(6400);
  for (const t of [far, close])
    for (const body of t) expect([body[0], body.at(-1)]).toEqual([0, n - 1]);
  expect(far[0].length).toBeLessThan(n / 4);
  expect(close[0].length).toBeGreaterThan(2 * far[0].length);
  // A body at rest needs little more than its ends.
  expect(far[2].length).toBeLessThan(12);
});

test("stopping a long history returns to the study shown, keeping its presentation", async () => {
  const { configurationStudy, resumed } =
    await import("../web/threebody/model");
  const { resumedSpace, spaceConfigurationStudy } =
    await import("../web/threebody/space-model");
  const eight = configurationStudy("figure-eight");
  // A duration edited: the state goes back, the presentation stays.
  expect(resumed({ ...eight, duration: 9000, speed: 7, ghost: false }, eight)) //
    .toEqual({ ...eight, speed: 7, ghost: false });
  const edited = { ...eight, duration: 50 };
  expect(resumed({ ...eight, duration: 9000 }, edited)).toEqual(edited);
  // Another configuration: all of it goes, but for what choosing one keeps.
  expect(
    resumed({ ...configurationStudy("woven-band"), weight: "bold" }, eight),
  ).toEqual({
    ...eight,
    trail: "whole",
    window: 12,
    ghost: true,
    weight: "bold",
  });
  const twisted = spaceConfigurationStudy("twisted-eight");
  expect(
    resumedSpace({ ...twisted, duration: 9000, plane: true }, twisted),
  ).toEqual({ ...twisted, plane: true });
});

test("a replaced long request ends its worker, and the next one starts another", async () => {
  const { LatestSession } = await import("../web/latest-session");
  const made: { disposed: boolean; fail?: (e: Error) => void }[] = [];
  const session = new LatestSession<string, string>(
    () => {
      const c: any = {
        disposed: false,
        dispose() {
          c.disposed = true;
          c.fail?.(new Error("closed"));
        },
      };
      made.push(c);
      return c;
    },
    (client: any, q) =>
      q === "long"
        ? new Promise((_, reject) => (client.fail = reject))
        : Promise.resolve(q),
  );
  const told: string[] = [];
  const tell = [
    (r: string) => told.push(r),
    (e: Error) => told.push(e.message),
  ] as const;
  session.update("long", ...tell);
  session.interrupt();
  session.update("short", ...tell);
  await expect.poll(() => told).toEqual(["short"]);
  expect(made.map((c) => c.disposed)).toEqual([true, false]);
  // Nothing in hand: nothing to end.
  session.interrupt();
  expect(made.map((c) => c.disposed)).toEqual([true, false]);
});

test("a history's accuracy is stated only as far as it was compared", async () => {
  const { agreementTo, referenceNote } = await import("../web/threebody/print");
  const a = [
    { within: 1e-6, until: 465 },
    { within: 1e-3, until: 1729 },
  ];
  expect(referenceNote(a, 400)).toBe(
    "Within 1e−6 of a high-precision reference to the end.",
  );
  expect(referenceNote(a, 520)).toBe(
    "Within 0.001 of a high-precision reference to the end.",
  );
  expect(referenceNote(a, 5000)).toBe(
    "Within 0.001 of a high-precision reference until t = 1729. Past that nothing confirms it, and a sensitive history is not reproducible.",
  );
  expect(referenceNote(undefined, 500)).toContain("has not been compared");
  expect(agreementTo(a, 400)).toEqual(a.slice(0, 1));
  expect(agreementTo(a, 520)).toEqual(a);
  expect(agreementTo(a, 5000)).toEqual(a);
});

const artOf = (d: Locator) =>
  d.locator("#threebody-artwork, #threebody-space-artwork");
const ready = (d: Locator, timeout = 60_000) =>
  expect(artOf(d)).toHaveAttribute("aria-busy", "false", { timeout });
const status = (d: Locator) => d.locator(".threebody-status");
const slider = (d: Locator) =>
  d.getByRole("slider", { name: "Animation progress" });
const duration = (d: Locator) => d.getByLabel("Duration", { exact: true });
const following = (d: Locator) => d.locator(".threebody-following");
async function openExample(page: Page, notebook: "2d" | "3d", name: string) {
  await page.goto(notebook === "3d" ? "/?study=3d" : "/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  await gallery
    .locator(`[data-threebody-example][data-example-title="${name}"]`)
    .click();
  await gallery.waitFor({ state: "hidden" });
  const d = page.getByRole("dialog", { name: /^Three bodies/ });
  await ready(d);
  return d;
}
// A study opened by its link.
async function openLink(
  page: Page,
  notebook: "2d" | "3d",
  threeBody: object,
  wait = true,
) {
  const { presetStudy } =
    notebook === "2d"
      ? await import("../web/planar-link")
      : await import("../web/spatial/link");
  const token = deflateRawSync(
    JSON.stringify({
      v: 1,
      notebook,
      study: { ...presetStudy(0), threeBody },
    }),
  ).toString("base64url");
  await page.goto(`/${notebook === "3d" ? "?study=3d" : ""}#s=${token}`);
  const d = page.getByRole("dialog", { name: /^Three bodies/ });
  if (wait) await ready(d);
  return d;
}
const heads = (d: Locator) =>
  artOf(d).evaluate((svg) =>
    [...svg.querySelectorAll("[data-role=body]")].map((c) => [
      Number(c.getAttribute("cx")),
      Number(c.getAttribute("cy")),
    ]),
  );
const trails = (d: Locator) =>
  artOf(d).evaluate((svg) =>
    [...svg.querySelectorAll("[data-role=trail]")].map((p) =>
      p.getAttribute("d")!,
    ),
  );
async function seek(d: Locator, p: number) {
  await slider(d).fill(String(p));
  await expect(slider(d)).toHaveValue(String(p));
  await ready(d);
}
async function still(page: Page, d: Locator) {
  const download = page.waitForEvent("download");
  await d.getByRole("button", { name: /Export image/ }).click();
  await page.getByRole("menuitem", { name: /SVG/ }).click();
  const svg = Buffer.concat(
    await (await (await download).createReadStream()).toArray(),
  ).toString("utf8");
  const record = JSON.parse(
    svg
      .match(/<desc>([^<]*)<\/desc>/)![1]
      .replaceAll("&quot;", '"')
      .replaceAll("&amp;", "&"),
  );
  return { svg, record };
}

for (const [notebook, names] of [
  ["2d", planarLong],
  ["3d", spatialLong],
] as const)
  for (const name of names)
    test(`${name}: opens on its artwork, smooth and to its end`, async ({
      page,
    }) => {
      const d = await openExample(page, notebook, name);
      // The whole motion has played: curves, not polygons, to the end.
      await expect(slider(d)).toHaveValue("1");
      await expect(status(d)).toContainText("reached the end");
      await expect(d.locator(".threebody-reference")).toContainText(
        /^Within \S+ of a high-precision reference to the end\.$/,
      );
      const drawn = await trails(d);
      expect(drawn).toHaveLength(3);
      for (const t of drawn) expect(t).not.toContain("L");
      const curves = Math.max(...drawn.map((t) => t.split("C").length - 1));
      expect(curves).toBeGreaterThan(400);
      // The artwork fills the page: some trail spans more than half of it.
      const span = await artOf(d).evaluate((svg) =>
        Math.max(
          ...[...svg.querySelectorAll<SVGPathElement>("[data-role=trail]")].map(
            (p) => p.getBBox().height,
          ),
        ),
      );
      expect(span).toBeGreaterThan(notebook === "2d" ? 400 : 250);
      // Play starts over; Stop rests at the start.
      await d.getByRole("button", { name: "Play motion" }).click();
      await expect
        .poll(async () => Number(await slider(d).inputValue()))
        .toBeLessThan(0.5);
      await d.getByRole("button", { name: "Stop motion" }).click();
      await expect(slider(d)).toHaveValue("0");
      expect((await trails(d)).every((t) => !t.includes("C"))).toBe(true);
    });

test("the moment at a time is the same however it is reached, and between steps too", async ({
  page,
}) => {
  const { configurationStudy } = await import("../web/threebody/model");
  const d = await openLink(page, "2d", {
    ...configurationStudy("turning-eight"),
    duration: 120,
  });
  await seek(d, 0.5);
  const half = await heads(d);
  const trail = await trails(d);
  // A thousandth of the motion, less than a kept step, moves the bodies.
  await seek(d, 0.501);
  const on = await heads(d);
  expect(on).not.toEqual(half);
  on.forEach(([x, y], i) =>
    expect(Math.hypot(x - half[i][0], y - half[i][1])).toBeLessThan(60),
  );
  await seek(d, 0.9);
  await seek(d, 0.5);
  expect(await heads(d)).toEqual(half);
  expect(await trails(d)).toEqual(trail);
  // Each trail ends at its body.
  trail.forEach((t, i) => {
    const [x, y] = t.split(/[MC ]/).slice(-2).map(Number);
    expect([x, y]).toEqual(half[i]);
  });
  // The still is that moment, its record the long history's.
  const { svg, record } = await still(page, d);
  for (const t of trail) expect(svg).toContain(t);
  expect(record.time).toBeCloseTo(60, 9);
  expect(record.shown.time).toBeCloseTo(60, 9);
  expect(record.samples).toBeUndefined();
  expect(record.kept.steps).toBeGreaterThan(300);
  expect(record.method.attempts).toBe(20_000_000);
  // A moving window follows it.
  await d.getByLabel("Trail", { exact: true }).selectOption("window");
  await d.getByLabel("Trail length", { exact: true }).fill("5");
  await ready(d);
  const short = await trails(d);
  short.forEach((t, i) => expect(t.length).toBeLessThan(trail[i].length / 5));
});

test("a long history shows its progress, stops, and never holds up an edit", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const d = await openExample(
    page,
    "3d",
    "Burrau's problem, lifted into space",
  );
  const before = await duration(d).inputValue();
  const opening = await heads(d);
  await duration(d).fill("10000");
  await expect(following(d)).toContainText(/Following the bodies: \d+% of t =/);
  const bar = d.getByRole("progressbar", { name: "Integration progress" });
  await expect
    .poll(async () => Number(await bar.getAttribute("value")), {
      timeout: 60_000,
    })
    .toBeGreaterThan(0.005);
  // Over the drawing, which stays, and inside it.
  const box = (await following(d).boundingBox())!,
    view = (await artOf(d).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(view.x);
  expect(box.x + box.width).toBeLessThanOrEqual(view.x + view.width);
  expect(box.y).toBeGreaterThanOrEqual(view.y);
  await following(d).getByRole("button", { name: "Stop" }).click();
  await expect(following(d)).toHaveCount(0);
  await expect(duration(d)).toHaveValue(before);
  await ready(d);
  expect(await heads(d)).toEqual(opening);
  await expect(d.locator(".study-error")).toHaveCount(0);
  // A configuration chosen meanwhile goes back too.
  await duration(d).fill("10000");
  await expect(following(d)).toBeVisible();
  // An edit in the middle of a long run is answered at once.
  const began = Date.now();
  await duration(d).fill("30");
  await expect(status(d)).toContainText("reached the end at t = 30");
  expect(Date.now() - began).toBeLessThan(10_000);
  await expect(following(d)).toHaveCount(0);
  await ready(d);
});

test("stopping returns to the drawing, though its paths are on canvases over its plane", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { spaceConfigurationStudy } =
    await import("../web/threebody/space-model");
  const d = await openLink(page, "3d", {
    ...spaceConfigurationStudy("spatial-pythagorean"),
    duration: 600,
    plane: true,
  });
  // The plane lies under the canvases, in a drawing of its own.
  await expect(d.locator("svg.threebody-canvas")).toHaveCount(1);
  await expect(d.locator("canvas.threebody-canvas")).toHaveCount(4);
  await duration(d).fill("10000");
  await following(d).getByRole("button", { name: "Stop" }).click();
  await expect(duration(d)).toHaveValue("600");
  await expect(artOf(d)).toBeFocused();
});

test("stopping returns to an example as it opens", async ({ page }) => {
  const d = await openExample(page, "2d", rosette);
  const drawn = await trails(d);
  await duration(d).fill("10000");
  await following(d).getByRole("button", { name: "Stop" }).click();
  await expect(duration(d)).toHaveValue("500");
  await ready(d);
  await expect(slider(d)).toHaveValue("1");
  expect(await trails(d)).toEqual(drawn);
});

for (const [notebook, at] of [
  ["2d", "figure-eight"],
  ["3d", "figure-eight-in-plane"],
] as const)
  test(`a drawing still zooms by the wheel as a history grows very long and short again (${notebook})`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const { configurationStudy } = await import("../web/threebody/model");
    const { spaceConfigurationStudy } =
      await import("../web/threebody/space-model");
    const d = await openLink(
      page,
      notebook,
      at === "figure-eight"
        ? configurationStudy(at)
        : spaceConfigurationStudy(at),
    );
    const span = async () => {
      const [a, b] = await heads(d);
      return Math.hypot(a[0] - b[0], a[1] - b[1]);
    };
    const zooms = async () => {
      const before = await span();
      const box = (await artOf(d).boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel(0, -240);
      await expect.poll(span).toBeGreaterThan(1.05 * before);
    };
    await zooms();
    for (const [time, canvases] of [
      ["4000", 4],
      ["30", 0],
    ] as const) {
      await duration(d).fill(time);
      await expect(status(d)).toContainText(`reached the end at t = ${time}`, {
        timeout: 60_000,
      });
      await ready(d);
      await expect(d.locator("canvas.threebody-canvas")).toHaveCount(canvases);
      await zooms();
    }
  });

for (const viewport of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
])
  test(`its progress stays in view beside the duration being edited (${viewport.width} wide)`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const d = await openExample(
      page,
      "3d",
      "Burrau's problem, lifted into space",
    );
    await duration(d).scrollIntoViewIfNeeded();
    await duration(d).fill("10000");
    const stop = following(d).getByRole("button", { name: "Stop" });
    await expect(stop).toBeInViewport({ ratio: 1 });
    await expect(duration(d)).toBeInViewport({ ratio: 1 });
    // Split, it lies over the drawing.
    if (viewport.width > viewport.height) {
      const box = (await following(d).boundingBox())!,
        view = (await artOf(d).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(view.x);
      expect(box.x + box.width).toBeLessThanOrEqual(view.x + view.width);
    }
    await stop.click();
    await expect(following(d)).toHaveCount(0);
  });

test("a long history stopped before its first drawing offers to try again", async ({
  page,
}) => {
  const { spaceConfigurationStudy } =
    await import("../web/threebody/space-model");
  const study = {
    ...spaceConfigurationStudy("spatial-pythagorean"),
    duration: 10000,
    speed: 100,
  };
  const d = await openLink(page, "3d", study, false);
  await following(d).getByRole("button", { name: "Stop" }).click();
  const waiting = d.locator(".garden-placeholder");
  await expect(waiting).toContainText("Stopped before the history was ready.");
  await expect(following(d)).toHaveCount(0);
  await expect(d.locator(".study-error")).toHaveCount(0);
  const again = waiting.getByRole("button", { name: "Try again" });
  await expect(again).toBeFocused();
  await again.click();
  await expect(following(d)).toBeVisible();
  // Another configuration answers at once.
  await d
    .getByLabel("Configuration", { exact: true })
    .selectOption("figure-eight-in-plane");
  await ready(d);
  await expect(following(d)).toHaveCount(0);
});

test("a history past the reference, or from an edited state, says so", async ({
  page,
}) => {
  const { configurationStudy } = await import("../web/threebody/model");
  const d = await openLink(page, "2d", {
    ...configurationStudy("broken-triangle"),
    duration: 250,
  });
  const note = d.locator(".threebody-reference");
  await expect(note).toHaveText(
    "Within 0.001 of a high-precision reference until t = 178. Past that nothing confirms it, and a sensitive history is not reproducible.",
  );
  await d
    .locator('fieldset.threebody-body[data-body="1"]')
    .getByLabel("Velocity x", { exact: true })
    .fill("-0.4");
  await ready(d);
  await expect(note).toContainText("has not been compared with a reference");
  // A sampled history reads as it did.
  await duration(d).fill("100");
  await ready(d);
  await expect(note).toHaveCount(0);
  await expect(
    d.locator(".threebody-facts dt", { hasText: "Samples" }),
  ).toHaveCount(1);
});

test("a very long whole trail is drawn as it grows, as a whole one would be", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { configurationStudy } = await import("../web/threebody/model");
  const d = await openLink(page, "2d", {
    ...configurationStudy("figure-eight"),
    duration: 4000,
    trail: "whole",
    ghost: false,
    speed: 100,
    weight: "fine",
  });
  const canvases = d.locator(".threebody-canvas");
  // The faint paths', and one for each body's trail.
  await expect(canvases).toHaveCount(4);
  expect(await trails(d)).toEqual([]);
  const ink = () =>
    canvases.last().evaluate((c: HTMLCanvasElement) => {
      const copy = document.createElement("canvas");
      copy.width = 200;
      copy.height = 152;
      const ctx = copy.getContext("2d")!;
      ctx.drawImage(c, 0, 0, 200, 152);
      return [...ctx.getImageData(0, 0, 200, 152).data];
    });
  const some = (p: number[]) => p.filter((v, i) => i % 4 === 3 && v > 8).length;
  expect(some(await ink())).toBe(0);
  // Grown in steps, then drawn at once.
  for (const p of [0.001, 0.002, 0.003, 0.004]) await seek(d, p);
  const grown = await ink();
  expect(some(grown)).toBeGreaterThan(200);
  await seek(d, 0);
  expect(some(await ink())).toBe(0);
  await seek(d, 0.004);
  const whole = await ink();
  const off = whole.filter((v, i) => Math.abs(v - grown[i]) > 40).length;
  expect(off).toBeLessThan(0.01 * whole.length);
  // A pan moves it with the bodies.
  await artOf(d).focus();
  await page.keyboard.press("ArrowLeft");
  expect(
    (await ink()).filter((v, i) => Math.abs(v - whole[i]) > 40).length,
  ).toBeGreaterThan(off);
  // The still draws it as curves.
  const { svg } = await still(page, d);
  expect(svg.match(/data-role="trail"/g)).toHaveLength(3);
  expect(svg).not.toContain("<image");
});

test("a long comparison ends where the first history does, its separation the integration's", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { configurationStudy } = await import("../web/threebody/model");
  const d = await openLink(page, "2d", {
    ...configurationStudy("turning-eight"),
    twin: { body: 0, kind: "velocity", axis: "x", size: 1e-7, conserve: true },
    duration: 150,
  });
  const facts = d.locator(".threebody-comparison");
  await expect(facts).toContainText(/t = 0 to 150, [\d,]+ shared steps/);
  const apart = async () =>
    Number(
      await d.locator(".threebody-separation").getAttribute("data-separation"),
    );
  // Far below the cubics' 10⁻⁵.
  await seek(d, 0.1);
  expect(await apart()).toBeGreaterThan(1e-8);
  expect(await apart()).toBeLessThan(1e-5);
  await expect(artOf(d).locator("[data-role=twin-trail]")).toHaveCount(3);
  // A twin that collides first: the comparison stops there.
  await d.getByLabel("Size", { exact: true }).fill("0.01");
  await duration(d).fill("450");
  await expect(status(d)).toContainText(
    "The twin stopped at a close encounter",
    { timeout: 60_000 },
  );
  await expect(facts).toContainText("the twin stopped first");
  await seek(d, 0.99);
  await expect(d.locator(".threebody-separation")).toContainText(
    /Compared until t = 36\d/,
  );
});

test("a print is cut from late in a long history", async ({ page }) => {
  test.setTimeout(180_000);
  const { configurationStudy } = await import("../web/threebody/model");
  const { defaultHistoryPhysical } = await import("../web/threebody/print");
  const { threeBodyConfigurations } =
    await import("../web/threebody/configurations");
  const { readModel } = await import("./threemf");
  const physical = defaultHistoryPhysical(
    threeBodyConfigurations["turning-eight"].print,
    2,
    500,
  );
  const d = await openLink(page, "2d", {
    ...configurationStudy("turning-eight"),
    physical: {
      ...physical,
      history: { ...physical.history, start: 480, end: 490.96 },
    },
  });
  await d.getByRole("button", { name: "Make physical…" }).click();
  const w = page.getByRole("dialog", { name: "A space-time braid" });
  await expect(w.locator(".paths-view")).toHaveAttribute("aria-busy", "false", {
    timeout: 90_000,
  });
  await expect(w.locator(".paths-verdict")).toHaveText(
    "Validated: every required check passes.",
  );
  await expect(
    w.getByRole("list", { name: "From the history to the solid" }),
  ).toContainText("kept steps");
  await expect(w.getByText("The history runs from t = 0 to t = 500")) //
    .toContainText("within 1e−6 of an independent reference until t = 1350.");
  const download = page.waitForEvent("download");
  await w.getByRole("button", { name: /^Save 3MF/ }).click();
  const bytes = await readFile((await (await download).path())!);
  const record = readModel(bytes).settings.sources[0].provenance;
  expect(record).toMatchObject({
    duration: 500,
    interval: { start: 480, end: 490.96, final: false },
    terminal: { reason: "end", time: 500 },
    reference: { within: 1e-6, until: 1350 },
  });
  expect(record.samples).toBeUndefined();
  expect(record.kept.within).toBeGreaterThan(20);
  expect(record.method).toContain("20,000,000");
  // Past the history is refused under its field.
  await w.getByLabel("End (time)", { exact: true }).fill("500.5");
  await w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await expect(
    w.locator(".field-error", { hasText: "The history ends at t = 500" }),
  ).toBeVisible({ timeout: 60_000 });
});

test("a link reopens a long study where it opens, and an older one at its start", async ({
  page,
}) => {
  const d = await openExample(page, "3d", flower);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (t: string) => ((window as any).copied = t) },
    });
  });
  await d.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(d.getByText("Link copied", { exact: true })).toBeVisible();
  const link: string = await page.evaluate(() => (window as any).copied);
  const saved = wireStudy(new URL(link).hash.slice(3)).threeBody;
  expect(saved).toMatchObject({
    configuration: "twisted-eight",
    duration: 300,
    opens: "end",
  });
  expect(JSON.stringify(saved)).not.toMatch(/kept|progress/);
  const drawn = await trails(d);
  await page.goto(link);
  await ready(d);
  expect(await trails(d)).toEqual(drawn);
  const { opens: _, ...older } = saved;
  const o = await openLink(page, "3d", older);
  await expect(slider(o)).toHaveValue("0");
});

test("a long history's movie plays it whole", async ({ page }) => {
  test.setTimeout(180_000);
  const { configurationStudy } = await import("../web/threebody/model");
  const d = await openLink(page, "2d", {
    ...configurationStudy("turning-eight"),
    duration: 200,
    speed: 100,
    ghost: false,
  });
  const settings = d.locator("#threebody-export-settings");
  if (!(await settings.evaluate((e) => (e as HTMLDetailsElement).open)))
    await settings.locator("summary").click();
  await d.getByLabel("Export format", { exact: true }).selectOption("mp4");
  await d.getByRole("slider", { name: "Export resolution" }).fill("0.5");
  await d.getByLabel("Export frame rate", { exact: true }).selectOption("15");
  const download = page.waitForEvent("download", { timeout: 150_000 });
  await d.getByRole("button", { name: /^Export MP4 video/ }).click();
  const path = (await (await download).path())!;
  const timing = probe(path);
  if (timing) expect(timing.frames).toBe(30);
  expect((await decodeVideo(page, await readFile(path))).duration).toBeCloseTo(
    2,
    2,
  );
  // Three bodies alone at first, and by the end the rosette.
  const inked = (n: number) => {
    const rgb = decodedFrame(path, 500, 380, n);
    if (!rgb) return undefined;
    let out = 0;
    for (let k = 0; k < rgb.length; k += 3)
      if ([0, 1, 2].some((c) => Math.abs(rgb[k + c] - rgb[3 * 510 + c]) > 24))
        out++;
    return out / (rgb.length / 3);
  };
  const first = inked(0),
    last = inked(29);
  if (first !== undefined && last !== undefined) {
    expect(first).toBeLessThan(0.02);
    expect(last).toBeGreaterThan(0.1);
  }
});
