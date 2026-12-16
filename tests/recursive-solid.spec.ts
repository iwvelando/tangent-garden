import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { wireStudy } from "./study-link-wire";
import { writeStudyLink } from "../web/study-link";
import { decodedFrame, decodeVideo, probe } from "./video";
import { chooseColorScheme } from "./helpers";
import { checkSplitWorkspace, splitSizes } from "./workspace-checks";
import { colorSchemes } from "../web/color-schemes";
import {
  addressOf,
  axisTable,
  cellOf,
  generationInks,
  mengerPresets,
  openingView,
  sharesAt,
  slots,
  type MengerView,
} from "../web/recursive-solid/model";
import {
  clipScale,
  mengerBasis,
  pickCell,
} from "../web/recursive-solid/viewer";
import { plotPalette } from "../web/palette";

// The Menger study (#565) over the 3D notebook, through the real worker:
// entry and return, the drawing against the construction's closed forms,
// selection against an independent brute-force ray cast and the drawn
// pixels, superseded edits, the carving's motion with steady controls,
// links, stills and movies, the inks under every scheme, the cut's row and
// the layouts. The surface's own invariants are engine3/recursive's and
// scripts/test-wasm.mjs's; the print's are physical/recursive_test.go's
// and recursive-solid-physical.spec.ts's.

const dialog = (page: Page) =>
  page.getByRole("dialog", { name: "The Menger construction" });
const art = (page: Page) => dialog(page).locator("#recursive-solid-artwork");
const summary = (page: Page) => dialog(page).locator(".garden-summary");
const squares = (n: number) => 2 * 20 ** n + 4 * 8 ** n;

async function ready(page: Page) {
  await expect(summary(page)).toHaveAttribute("data-current", "true", {
    timeout: 30_000,
  });
  await expect(art(page)).toHaveAttribute("aria-busy", "false");
}
async function open(page: Page, title = mengerPresets[0].title) {
  if (!page.url().includes("study=3d")) await page.goto("/?study=3d");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  await gallery
    .locator(`[data-solid-example][data-example-title="${title}"]`)
    .click();
  await gallery.waitFor({ state: "hidden" });
  await ready(page);
  return dialog(page);
}

// Records every carving and view the drawing shows from now on, a frame at a
// time: a short motion that ends where it began can be over between two
// polls on a slow runner (#855).
type Frame = { carving: number; yaw: number; cut: string; view: string };
async function watchFrames(page: Page) {
  await art(page).evaluate((el) => {
    const frames: unknown[] = [];
    (window as any).frames = frames;
    new MutationObserver(() => {
      const { carving, cut, view } = (el as HTMLElement).dataset;
      frames.push({
        carving: Number(carving),
        yaw: JSON.parse(view!).yaw,
        cut,
        view,
      });
    }).observe(el, {
      attributes: true,
      attributeFilter: ["data-carving", "data-cut", "data-view"],
    });
  });
  return (): Promise<Frame[]> => page.evaluate(() => (window as any).frames);
}

// The digit rule and the exposing generation, written here from their
// definitions (docs/mathematics.md, Finite recursive solids).
const keptCell = (c: number[], n: number) => {
  const side = 3 ** n;
  if (c.some((v) => v < 0 || v >= side)) return false;
  for (let p = 1; p < side; p *= 3)
    if (c.filter((v) => Math.floor(v / p) % 3 === 1).length >= 2) return false;
  return true;
};
const exposure = (c: number[], n: number) => {
  const side = 3 ** n;
  if (c.some((v) => v < 0 || v >= side)) return 0;
  for (let g = 1; g <= n; g++)
    if (c.filter((v) => Math.floor(v / 3 ** (n - g)) % 3 === 1).length >= 2)
      return g;
  return -1;
};
// Every boundary square, then the nearest one a ray meets in the half the
// cut keeps: what the drawing shows there, and the cell it bounds.
function bruteHit(
  n: number,
  view: MengerView,
  x: number,
  y: number,
  w: number,
  h: number,
  cut: boolean,
) {
  const side = 3 ** n;
  const b = mengerBasis(view);
  const [sx, sy] = clipScale(view, w, h);
  const a = x / sx + view.panX,
    u = y / sy + view.panY;
  const o = [0, 1, 2].map((k) => b.right[k] * a + b.up[k] * u + b.back[k] * 2);
  const d = [0, 1, 2].map((k) => -b.back[k]);
  const l = Math.hypot(b.back[0], b.back[1]);
  const c = l > 1e-9 ? [b.back[0] / l, b.back[1] / l] : [1, 0];
  const hits: { t: number; cell: number[]; exposed: number }[] = [];
  for (let i = 0; i < side; i++)
    for (let j = 0; j < side; j++)
      for (let k = 0; k < side; k++) {
        const cell = [i, j, k];
        if (!keptCell(cell, n)) continue;
        for (let axis = 0; axis < 3; axis++)
          for (const s of [-1, 1]) {
            const near = [...cell];
            near[axis] += s;
            if (keptCell(near, n)) continue;
            const plane = (cell[axis] + (s > 0 ? 1 : 0)) / side - 0.5;
            if (Math.abs(d[axis]) < 1e-12) continue;
            const t = (plane - o[axis]) / d[axis];
            const p = o.map((v, q) => v + d[q] * t);
            const inside = [0, 1, 2].every(
              (q) =>
                q === axis ||
                (p[q] >= cell[q] / side - 0.5 &&
                  p[q] <= (cell[q] + 1) / side - 0.5),
            );
            if (!inside) continue;
            if (cut && p[0] * c[0] + p[1] * c[1] > 0) continue;
            hits.push({ t, cell, exposed: exposure(near, n) });
          }
      }
  hits.sort((p, q) => p.t - q.t);
  return hits;
}

test.describe("picking", () => {
  // A seeded spread of points over the drawing, whole and cut, at three
  // views and two generations: the lattice walk finds the cell and the
  // exposing generation the nearest boundary square has.
  test("the walk through the lattice finds the square a brute-force cast does", () => {
    let seed = 7;
    const random = () =>
      ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    const views: MengerView[] = [
      openingView,
      { yaw: 0.25, pitch: 0.32, zoom: 1.6, panX: 0.05, panY: -0.04 },
      { yaw: 2.4, pitch: -0.7, zoom: 1.2, panX: 0, panY: 0 },
    ];
    let compared = 0;
    for (const n of [1, 2])
      for (const view of views)
        for (const cut of [false, true])
          for (let i = 0; i < 120; i++) {
            const x = 2 * random() - 1,
              y = 2 * random() - 1;
            const hits = bruteHit(n, view, x, y, 1000, 760, cut);
            const got = pickCell(n, view, x, y, 1000, 760, cut);
            if (!hits.length) {
              expect(got).toBeUndefined();
              continue;
            }
            // Skip points on a seam between squares of different cells.
            if (
              hits.length > 1 &&
              hits[1].t - hits[0].t < 1e-9 &&
              hits[1].cell.join() !== hits[0].cell.join()
            )
              continue;
            expect(got, `${n} ${x} ${y} ${cut}`).toBeDefined();
            expect(got!.cell).toEqual(hits[0].cell);
            expect(got!.exposed).toBe(hits[0].exposed);
            compared++;
          }
    expect(compared).toBeGreaterThan(500);
  });

  test("addresses and cells are inverse, in Go's slot order", () => {
    expect(slots).toHaveLength(20);
    expect(slots.filter((s) => s.includes(1))).toHaveLength(12);
    for (let n = 1; n <= 3; n++)
      for (let i = 0; i < 3 ** n; i += 2)
        for (let j = 0; j < 3 ** n; j += 3)
          for (let k = 0; k < 3 ** n; k++) {
            if (!keptCell([i, j, k], n)) continue;
            expect(cellOf(addressOf([i, j, k], n))).toEqual([i, j, k]);
          }
  });

  // The carving's lattice: at every share 1 the solid's own k/3ⁿ; at a
  // share of 0 each tunnel of that generation has no width; always in
  // order from 0 to 1.
  test("the carving moves lattice lines only, and ends on the solid's lattice", () => {
    for (let n = 0; n <= 4; n++) {
      const side = 3 ** n;
      const whole = axisTable(n, sharesAt(n, n));
      for (let k = 0; k <= side; k++)
        expect(Math.abs(whole[k] - k / side)).toBeLessThan(1e-6);
      for (const t of [0, 0.3, 1, 1.5, 2.9])
        if (t <= n) {
          const table = axisTable(n, sharesAt(t, n));
          for (let k = 1; k <= side; k++)
            expect(table[k]).toBeGreaterThanOrEqual(table[k - 1]);
          expect(table[0]).toBe(0);
          expect(table[side]).toBe(1);
        }
    }
    // The shares ease in and out, e(u) = 3u² − 2u³: a quarter of the way
    // through generation 1, its tunnels are 0.15625 of their full width.
    const quarter = axisTable(1, sharesAt(0.25, 1));
    expect(quarter[1]).toBeCloseTo((1 - 0.15625 / 3) / 2, 6);
    // Generation 2 at t = 1: in each of generation 1's cells the middle
    // line pair coincides, a tunnel of no width, and the side cells halve
    // it, so every face lies where generation 1's does.
    const t = axisTable(2, sharesAt(1, 2));
    expect([...t].map((v) => Math.round(v * 3 * 1e6) / 1e6)).toEqual([
      0, 0.5, 0.5, 1, 1.5, 1.5, 2, 2.5, 2.5, 3,
    ]);
  });
});

test("the generations' inks are distinct under every scheme and theme", () => {
  const lab = (hex: string) => {
    const lin = [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    const xyz = [
      (0.4124 * lin[0] + 0.3576 * lin[1] + 0.1805 * lin[2]) / 0.95047,
      0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2],
      (0.0193 * lin[0] + 0.1192 * lin[1] + 0.9505 * lin[2]) / 1.08883,
    ].map((t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116));
    return [
      116 * xyz[1] - 16,
      500 * (xyz[0] - xyz[1]),
      200 * (xyz[1] - xyz[2]),
    ];
  };
  for (const { id } of colorSchemes)
    for (const dark of [false, true]) {
      const inks = [
        ...generationInks(dark, id),
        plotPalette(dark, id).incident,
      ];
      for (let i = 0; i < inks.length; i++)
        for (let j = i + 1; j < inks.length; j++) {
          const [p, q] = [lab(inks[i]), lab(inks[j])];
          // CIE76: at 12 two flat swatches read as different colors.
          expect(
            Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]),
            `${id} ${dark} ${inks[i]} ${inks[j]}`,
          ).toBeGreaterThan(12);
        }
    }
});

test("the study opens over the 3D study and returns to it", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  // The notebook's own study, which the Menger study opens over.
  const current = page.locator(".spatial-controls .example-current");
  await expect(current).not.toBeEmpty();
  const before = await current.innerText();
  const d = await open(page);
  await expect(d.locator(".garden-intro")).toContainText(
    "never the infinite sponge",
  );
  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(current).toHaveText(before);
  await expect(
    page.locator(".spatial-controls .example-trigger"),
  ).toBeFocused();
});

// Each generation the select offers draws exactly the boundary Go built:
// two triangles per unit square, 2·20ⁿ + 4·8ⁿ squares, with its genus.
test("the drawing holds exactly the generation's boundary", async ({
  page,
}) => {
  const d = await open(page);
  const genus = [0, 5, 81, 1409, 26433];
  for (const n of [0, 1, 2, 4, 3]) {
    await d.getByLabel("Generation", { exact: true }).selectOption(String(n));
    await ready(page);
    await expect(art(page)).toHaveAttribute("data-depth", String(n));
    await expect(art(page)).toHaveAttribute(
      "data-triangles",
      String(2 * squares(n)),
    );
    await expect(summary(page)).toContainText(
      `bounded by ${squares(n).toLocaleString("en-US")} squares; its surface has genus ${genus[n].toLocaleString("en-US")}`,
    );
    const legend = d.locator(".garden-legend .legend-entry:not(.legend-off)");
    await expect(legend).toHaveCount(n + 1);
  }
});

// A canvas pixel's color, read through a 2D copy of the drawing.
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
const hue = ([r, g, b]: number[]) => {
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b);
  if (max === min) return 0;
  const h =
    max === r
      ? (g - b) / (max - min)
      : max === g
        ? 2 + (b - r) / (max - min)
        : 4 + (r - g) / (max - min);
  return (((h * 60) % 360) + 360) % 360;
};
const hex = (s: string) =>
  [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
const hueGap = (a: number, b: number) =>
  Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

// Where the center of the cube's face nearest the viewer falls, as
// fractions of a drawing's width and height: generation 1's tunnel opens
// there.
function faceCenter(view: MengerView, width: number, height: number) {
  const b = mengerBasis(view);
  const face = [0, 1, 2]
    .flatMap((axis) =>
      [-1, 1].map((s) => {
        const p = [0, 0, 0];
        p[axis] = s * 0.5;
        return p;
      }),
    )
    .sort(
      (p, q) =>
        q.reduce((m, v, k) => m + v * b.back[k], 0) -
        p.reduce((m, v, k) => m + v * b.back[k], 0),
    )[0];
  const [sx, sy] = clipScale(view, width, height);
  const x = (face.reduce((m, v, k) => m + v * b.right[k], 0) - view.panX) * sx,
    y = (face.reduce((m, v, k) => m + v * b.up[k], 0) - view.panY) * sy;
  return { fx: (x + 1) / 2, fy: (1 - y) / 2 };
}

// A tap selects the cube the brute-force cast names, says which generation
// exposed the face tapped, and that face is drawn in that generation's
// ink; its ancestors select the blocks that hold it.
test("a tap selects the cube under it and the face's generation", async ({
  page,
}) => {
  const d = await open(page);
  const box = (await art(page).boundingBox())!;
  const inks = generationInks(false, "default");
  const view = openingView;
  let checked = 0;
  for (const [x, y] of [
    [0.1, 0.25],
    [-0.2, 0.1],
    [0.32, -0.3],
    [-0.05, -0.12],
    [0.0, 0.42],
  ]) {
    const hits = bruteHit(3, view, x, y, box.width, box.height, false);
    if (!hits.length) continue;
    await page.mouse.click(
      box.x + ((x + 1) / 2) * box.width,
      box.y + ((1 - y) / 2) * box.height,
    );
    const address = addressOf(hits[0].cell, 3);
    const last = slots[address[2]];
    await expect(d.locator(".garden-about h3")).toHaveText(
      `Generation 3 · ${last.includes(1) ? "edge" : "corner"} (${last.join(", ")})`,
    );
    await expect(d.locator(".garden-about")).toContainText(
      hits[0].exposed === 0
        ? "one of the cube's own"
        : `exposed by generation ${hits[0].exposed}`,
    );
    // The drawn pixel there is that generation's ink, shaded, so it is
    // nearest that ink in hue. The selection recedes the rest, so the
    // pixel is read with nothing selected.
    await d.getByRole("button", { name: "Clear selection" }).click();
    const seen = await pixel(page, (x + 1) / 2, (1 - y) / 2);
    const nearest = inks
      .map((ink, g) => ({ g, gap: hueGap(hue(hex(ink)), hue(seen)) }))
      .sort((p, q) => p.gap - q.gap)[0].g;
    expect(nearest, `${x},${y}: ${seen}`).toBe(hits[0].exposed);
    checked++;
  }
  expect(checked).toBeGreaterThanOrEqual(4);
  // Ancestors select the generation-1 and generation-2 blocks.
  await page.mouse.click(box.x + box.width * 0.55, box.y + box.height * 0.375);
  const ancestry = d.getByRole("group", { name: "Ancestors" });
  await expect(ancestry.getByRole("button")).toHaveCount(2);
  await ancestry.getByRole("button").first().click();
  await expect(d.locator(".garden-about h3")).toHaveText(/^Generation 1 · /);
  await expect(d.locator(".garden-about h3")).toBeFocused();
  await expect(d.locator(".garden-about")).toContainText(
    "400 cubes of generation 3",
  );
  // A tap off the cube clears the selection.
  await page.mouse.click(box.x + 4, box.y + 4);
  await expect(d.locator(".recursive-selection")).toContainText(
    "No cube selected.",
  );
});

test("edits during generation settle on the newest request", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const Native = window.Worker;
    window.Worker = class extends Native {
      postMessage(data: any) {
        if (data?.action === "recursiveSurface")
          setTimeout(() => super.postMessage(data), 250);
        else super.postMessage(data);
      }
    } as any;
  });
  const d = await open(page);
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as any).seen = seen;
    new MutationObserver(() =>
      seen.push(
        document
          .querySelector("#recursive-solid-artwork")!
          .getAttribute("data-depth")!,
      ),
    ).observe(document.querySelector("#recursive-solid-artwork")!, {
      attributes: true,
      attributeFilter: ["data-depth"],
    });
  });
  const generation = d.getByLabel("Generation", { exact: true });
  for (const n of ["4", "1", "4", "2"]) {
    await generation.selectOption(n);
    await page.waitForTimeout(60);
  }
  // A turn and the cut while the reply is pending change only the view.
  await art(page).focus();
  await page.keyboard.press("ArrowLeft");
  await d.getByLabel("Cut away the near half").check();
  await ready(page);
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => (window as any).seen)).toEqual(["2"]);
  await expect(art(page)).toHaveAttribute(
    "data-triangles",
    String(2 * squares(2)),
  );
});

// Returning while a generation is still being built discards it: no reply
// reaches the closed study, and it opens again afresh.
test("returning during generation cancels it", async ({ page }) => {
  await page.addInitScript(() => {
    const Native = window.Worker;
    window.Worker = class extends Native {
      postMessage(data: any) {
        if (
          data?.action === "recursiveSurface" &&
          data.recursiveSurface.depth === 4
        )
          setTimeout(() => super.postMessage(data), 600);
        else super.postMessage(data);
      }
    } as any;
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const d = await open(page);
  await d.getByLabel("Generation", { exact: true }).selectOption("4");
  await expect(art(page)).toHaveAttribute("aria-busy", "true");
  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await page.waitForTimeout(1200);
  expect(errors).toEqual([]);
  await open(page);
  await expect(art(page)).toHaveAttribute("data-depth", "3");
});

// The slider carves the cube into the generation: the lattice of its time,
// labeled honestly between whole generations; scrubbing never makes a
// control blink; Play orbits once and ends on the study's own view.
test("the carving plays and scrubs with every control steady", async ({
  page,
}) => {
  const d = await open(page);
  await d.getByLabel("Duration", { exact: true }).fill("1.5");
  await page.evaluate(() => {
    const changes: string[] = [];
    (window as any).blinks = changes;
    new MutationObserver((records) =>
      records.forEach((r) =>
        changes.push((r.target as HTMLElement).textContent ?? ""),
      ),
    ).observe(document.querySelector("dialog.recursive-solid")!, {
      attributes: true,
      attributeFilter: ["disabled"],
      subtree: true,
    });
  });
  const slider = d.getByRole("slider", { name: "Animation progress" });
  const box = (await slider.boundingBox())!;
  const status = d.locator(".garden-reveal-status");
  const opening = JSON.parse((await art(page).getAttribute("data-view"))!);
  // Just past the start the whole cube is drawn: the face's center is the
  // cube's own ink, where at the end generation 1's tunnel opens.
  await slider.fill("0.001");
  const canvasBox = (await art(page).boundingBox())!;
  const center = faceCenter(opening, canvasBox.width, canvasBox.height);
  const base = hue(hex(generationInks(false, "default")[0]));
  expect(Number(await art(page).getAttribute("data-carving"))).toBeLessThan(
    0.05,
  );
  expect(
    hueGap(hue(await pixel(page, center.fx, center.fy)), base),
  ).toBeLessThan(20);
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let k = 1; k <= 12; k++) {
    await page.mouse.move(box.x + (box.width * k) / 14, box.y + box.height / 2);
    const p = Number(await slider.inputValue());
    const t = Number(await art(page).getAttribute("data-carving"));
    expect(t).toBeCloseTo(3 * p, 6);
    await expect(status).toContainText(
      Math.abs(t - Math.round(t)) < 1e-9
        ? `Generation ${Math.round(t)} of 3`
        : `Carving generation ${Math.ceil(t)} of 3`,
    );
  }
  await page.mouse.up();
  expect(
    (await page.evaluate(() => (window as any).blinks)).filter(
      (t: string) =>
        !/Stop generations|Resume generations|Play generations/.test(t),
    ),
  ).toEqual([]);
  const frames = await watchFrames(page);
  await d.getByRole("button", { name: "Resume generations" }).click();
  await expect(d.getByRole("button", { name: "Play generations" })).toBeVisible(
    { timeout: 10_000 },
  );
  // Orbiting: the shown yaw left the reader's while playing.
  expect((await frames()).some((f) => f.yaw !== opening.yaw)).toBe(true);
  await expect(slider).toHaveValue("1");
  await expect(art(page)).toHaveAttribute("data-carving", "3");
  expect(JSON.parse((await art(page).getAttribute("data-view"))!)).toEqual(
    opening,
  );
  expect(
    hueGap(hue(await pixel(page, center.fx, center.fy)), base),
  ).toBeGreaterThan(20);
  // An edit ends a paused motion.
  await d.getByRole("button", { name: "Play generations" }).click();
  await d.getByRole("button", { name: "Pause generations" }).click();
  await d.getByLabel("Generation", { exact: true }).selectOption("2");
  await expect(slider).toHaveValue("0");
  await ready(page);
  await expect(art(page)).toHaveAttribute("data-carving", "2");
});

// Through the tunnels opens with the near half cut away and the camera
// holding: its own motion carves with the cut drawn throughout, from its
// own view, and ends where it began.
test("a preset's motion keeps its cut and its view", async ({ page }) => {
  const d = await open(page, "Through the tunnels");
  await expect(d.getByLabel("Cut away the near half")).toBeChecked();
  const view = await art(page).getAttribute("data-view");
  await d.getByLabel("Duration", { exact: true }).fill("2");
  const frames = await watchFrames(page);
  await d.getByRole("button", { name: "Play generations" }).click();
  // The motion ends on the generation it began from: it is over once a
  // lower one was drawn and Play is offered again.
  await expect
    .poll(async () => (await frames()).some((f) => f.carving < 4))
    .toBe(true);
  await expect(d.getByRole("button", { name: "Play generations" })).toBeVisible(
    { timeout: 10_000 },
  );
  for (const f of await frames()) {
    expect(f.cut).toBe("true");
    expect(f.view).toBe(view);
  }
  await expect(art(page)).toHaveAttribute("data-carving", "4");
  await expect(art(page)).toHaveAttribute("data-cut", "true");
  await expect(art(page)).toHaveAttribute("data-view", view!);
});

test("links reopen the generation, view, cut, selection and motion", async ({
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
  const d = await open(page, "A corner of a corner");
  await d.getByLabel("Generation", { exact: true }).selectOption("4");
  await ready(page);
  await d.getByLabel("Duration", { exact: true }).fill("5");
  await d.getByLabel("Repeat", { exact: true }).selectOption("back-and-forth");
  await d
    .getByLabel("Camera while playing", { exact: true })
    .selectOption("hold");
  await d.getByLabel("Cut away the near half").check();
  await art(page).focus();
  await page.keyboard.press("+");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Shift+ArrowUp");
  const view = JSON.parse((await art(page).getAttribute("data-view"))!);
  await d.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(d.getByText("Link copied", { exact: true })).toBeVisible();
  const link: string = await page.evaluate(() => (window as any).copied);
  const saved = wireStudy(new URL(link).hash.slice(3));
  expect(saved.threeBody).toBeUndefined();
  expect(saved.recursiveSolid).toEqual({
    family: "menger",
    generation: 4,
    view,
    cut: true,
    selected: [2, 2],
    motion: { duration: 5, repeat: "back-and-forth", camera: "hold" },
  });
  await page.goto(link);
  await ready(page);
  await expect(art(page)).toHaveAttribute("data-depth", "4");
  await expect(art(page)).toHaveAttribute("data-view", JSON.stringify(view));
  await expect(d.getByLabel("Cut away the near half")).toBeChecked();
  await expect(d.locator(".garden-about h3")).toHaveText(
    "Generation 2 · corner (0, 0, 2)",
  );
  await expect(d.getByLabel("Repeat", { exact: true })).toHaveValue(
    "back-and-forth",
  );
});

// A link is untrusted: a generation past the limit, or a fractional one,
// is refused by its path before anything is built, and the notebook's own
// study opens alone.
test("a link past the generations is refused by its field", async ({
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
  await d.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(d.getByText("Link copied", { exact: true })).toBeVisible();
  const link: string = await page.evaluate(() => (window as any).copied);
  const study = wireStudy(new URL(link).hash.slice(3));
  for (const [generation, message] of [
    [5, "recursiveSolid.generation must be from 0 to 4."],
    [2.5, "recursiveSolid.generation must be a whole number."],
  ] as const) {
    const token = await writeStudyLink("3d", {
      ...study,
      recursiveSolid: { ...study.recursiveSolid, generation },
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
  const d = await open(page, "A corner of a corner");
  const download = page.waitForEvent("download");
  await d.getByRole("button", { name: "Export image" }).click();
  await page.getByRole("menuitem", { name: /PNG/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("menger-generation-3.png");
  const png = await readFile((await file.path())!);
  // 2× the 1000 × 760 page.
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([2000, 1520]);
  expect(pngText(png)).toMatchObject({
    kind: "menger-construction",
    version: "recursive3/1",
    generation: 3,
    cells: 8000,
    squares: squares(3),
    genus: 1409,
    selected: { address: [2, 2], generation: 2, cell: [0, 0, 8] },
    representation:
      "raster: the generation's boundary squares, shaded by face, drawn at the file's size",
  });
});

// The swatches are the inks the drawing uses, under another scheme too,
// and no two generations share one.
test("legend swatches follow the scheme, each generation its own", async ({
  page,
}) => {
  for (const scheme of ["default", "cobalt"] as const) {
    await page.goto("/?study=3d");
    if (scheme !== "default") await chooseColorScheme(page, scheme);
    const d = await open(page, "Through the tunnels");
    const swatches = await d
      .locator(".garden-legend .recursive-swatch")
      .evaluateAll((s) =>
        s.map((e) => {
          const c = getComputedStyle(e).backgroundColor.match(/\d+/g)!;
          return `#${c
            .slice(0, 3)
            .map((v) => Number(v).toString(16).padStart(2, "0"))
            .join("")}`;
        }),
      );
    expect(swatches).toEqual(generationInks(false, scheme));
    expect(new Set(swatches).size).toBe(5);
    if (scheme === "cobalt") expect(swatches[0]).not.toBe("#186b6b");
  }
});

// The movie runs from the whole cube to the generation: its first frame
// shows the cube's own face where its last shows a tunnel.
test("the movie carves the cube into the generation", async ({ page }) => {
  test.setTimeout(120_000);
  const d = await open(page);
  await d.getByLabel("Duration", { exact: true }).fill("1");
  await d
    .getByLabel("Camera while playing", { exact: true })
    .selectOption("hold");
  const settings = d.locator("#recursive-solid-export-settings");
  if (!(await settings.evaluate((e) => (e as HTMLDetailsElement).open)))
    await settings.locator("summary").click();
  await d.getByLabel("Export format", { exact: true }).selectOption("mp4");
  await d.getByRole("slider", { name: "Export resolution" }).fill("0.5");
  await d.getByLabel("Export frame rate", { exact: true }).selectOption("15");
  const download = page.waitForEvent("download");
  await d.getByRole("button", { name: /^Export MP4 video/ }).click();
  const path = (await (await download).path())!;
  const bytes = await readFile(path);
  expect(bytes.includes(Buffer.from('"kind":"menger-construction"'))).toBe(
    true,
  );
  const timing = probe(path);
  if (timing) {
    expect(timing.frames).toBe(15);
    expect([timing.width, timing.height]).toEqual([500, 380]);
  }
  expect((await decodeVideo(page, bytes)).duration).toBeCloseTo(1, 2);
  // The center of the cube's face toward the viewer, on the page: the
  // middle of a generation-1 tunnel.
  const { fx, fy } = faceCenter(openingView, 500, 380);
  const i = Math.round(fx * 500),
    j = Math.round(fy * 380);
  const base = hue(hex(generationInks(false, "default")[0]));
  const first = decodedFrame(path, 500, 380, 0),
    last = decodedFrame(path, 500, 380, 14);
  if (first && last) {
    const at = (rgb: Uint8Array) => {
      const p = 3 * (j * 500 + i);
      return [rgb[p], rgb[p + 1], rgb[p + 2]];
    };
    expect(hueGap(hue(at(first)), base)).toBeLessThan(20);
    expect(hueGap(hue(at(last)), base)).toBeGreaterThan(20);
  }
});

// The cut sits in line with the legend and Reset view, and ticking it
// moves nothing beside it. Like Reset view it has no help of its own to
// open, so no text appears beside it.
test("the cut's row stays put", async ({ page }) => {
  for (const size of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    await page.goto("/?study=3d");
    const d = await open(page);
    const cut = d.locator(".recursive-cut");
    const reset = d.getByRole("button", { name: "Reset view" });
    const legend = d.locator(".garden-legend");
    const boxes = async () =>
      Promise.all(
        [cut, reset, legend].map(async (l) => (await l.boundingBox())!),
      );
    const before = await boxes();
    if (size.width > 700) {
      // In line: the checkbox's middle is the Reset button's.
      const check = (await d
        .getByLabel("Cut away the near half")
        .boundingBox())!;
      expect(
        Math.abs(
          check.y + check.height / 2 - (before[1].y + before[1].height / 2),
        ),
      ).toBeLessThanOrEqual(2);
    }
    await d.getByLabel("Cut away the near half").check();
    expect(await boxes()).toEqual(before);
    await d.getByLabel("Cut away the near half").uncheck();
    expect(await boxes()).toEqual(before);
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
      drawings: d.locator("#recursive-solid-artwork"),
      aspect: 1000 / 760,
      least: 110,
      inView: [d.getByRole("button", { name: "Play generations" })],
      first: d.locator(".workspace-panel :is(input, select)").first(),
    });
  });

// Held upright, the legend's rows start flush with one another and each
// swatch is centered on its name.
test("the legend's entries line up on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const d = await open(page);
  const entries = await d
    .locator(".garden-legend .legend-entry:not(.legend-off)")
    .evaluateAll((es) =>
      es.map((e) => {
        const box = e.getBoundingClientRect(),
          swatch = e
            .querySelector(".recursive-swatch")!
            .getBoundingClientRect();
        return {
          x: box.x,
          y: box.y,
          middle: box.y + box.height / 2,
          swatch: swatch.y + swatch.height / 2,
        };
      }),
    );
  expect(entries).toHaveLength(4);
  const rows = new Set(entries.map((e) => Math.round(e.y)));
  expect(rows.size).toBeGreaterThan(1);
  for (const e of entries) {
    expect(Math.abs(e.swatch - e.middle)).toBeLessThanOrEqual(1);
    if (
      Math.round(e.y) !== Math.round(entries[0].y) &&
      entries.find((f) => Math.round(f.y) === Math.round(e.y)) === e
    )
      expect(Math.abs(e.x - entries[0].x)).toBeLessThanOrEqual(1);
  }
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
  for (const name of [
    "Play generations",
    "Clear selection",
    "Reset view",
    "Make physical…",
    "Return to study",
  ]) {
    const b = d.getByRole("button", { name, exact: true });
    await b.scrollIntoViewIfNeeded();
    await expect(b).toBeInViewport();
  }
});

// Make physical opens over the study with its generation, and returning
// gives focus back to the study's entry; the workshop's link reopens it.
test("Make physical opens over the study and its link reopens it", async ({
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
  await d.getByLabel("Generation", { exact: true }).selectOption("2");
  await ready(page);
  await d.getByRole("button", { name: "Make physical…" }).click();
  const w = page.getByRole("dialog", { name: "A finite Menger solid" });
  await expect(w.locator(".paths-verdict")).toHaveText(
    "Validated: every required check passes.",
    { timeout: 60_000 },
  );
  await expect(w).toContainText("Generation 2, from the study");
  await w.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(w.getByText("Link copied", { exact: true })).toBeVisible();
  const link: string = await page.evaluate(() => (window as any).copied);
  const saved = wireStudy(new URL(link).hash.slice(3));
  expect(saved.recursiveSolid.generation).toBe(2);
  expect(saved.recursiveSolid.physical).toMatchObject({
    open: true,
    size: 81,
    orientation: "corner",
  });
  await w.getByRole("button", { name: "Return to study" }).click();
  await expect(w).toHaveCount(0);
  await expect(d.getByRole("button", { name: "Make physical…" })).toBeFocused();
  await page.goto(link);
  await expect(
    page.getByRole("dialog", { name: "A finite Menger solid" }),
  ).toBeVisible({ timeout: 30_000 });
});
