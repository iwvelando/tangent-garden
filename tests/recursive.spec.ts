import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { wireStudy } from "./study-link-wire";
import { decodedFrame, decodeVideo, probe } from "./video";
import { chooseColorScheme } from "./helpers";
import {
  familyOf,
  followView,
  toScreen,
  type RecursiveFamily,
  type RecursiveResult,
} from "../web/recursive/model";
import {
  clipPolygon,
  clipSegment,
  drawnView,
  margin,
  piecePaths,
} from "../web/recursive/paths";

// Recursive geometry through the real worker: entry and return, the
// drawing against the engine's counts and geometry, selection and
// ancestry, refusals, superseded edits, the generations' motion, links and
// exports.

const dialog = (page: Page) =>
  page.getByRole("dialog", {
    name: /The (Sierpiński triangle|Koch snowflake)/,
  });
const art = (page: Page) => dialog(page).locator("#recursive-artwork");
const summary = (page: Page) => dialog(page).locator(".garden-summary");

async function ready(page: Page) {
  await expect(summary(page)).toHaveAttribute("data-current", "true", {
    timeout: 20000,
  });
  await expect(art(page)).toHaveAttribute("aria-busy", "false");
}

async function open(page: Page, name = "Triangles made of triangles") {
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  await gallery
    .locator(`[data-recursive-example][data-example-title="${name}"]`)
    .click();
  await gallery.waitFor({ state: "hidden" });
  await ready(page);
  return dialog(page);
}

// The page point of a model point, in client pixels, at the default view.
async function client(
  page: Page,
  family: RecursiveFamily,
  x: number,
  y: number,
) {
  const box = (await art(page).boundingBox())!;
  const p = toScreen(x, y, familyOf(family).frame, 1);
  const k = box.width / 1000;
  return { x: box.x + p.x * k, y: box.y + p.y * k };
}

// Every drawn piece: the closed subpaths of the filled regions by branch,
// or the boundary's vertices by branch.
const pieces = (a: Locator) =>
  a.evaluate((svg) =>
    Array.from(svg.querySelectorAll('[data-role="pieces"]'), (p) => {
      const d = p.getAttribute("d")!;
      return {
        branch: p.getAttribute("data-branch"),
        closed: (d.match(/Z/g) ?? []).length,
        vertices: (d.match(/[ML]/g) ?? []).length,
        moves: (d.match(/M/g) ?? []).length,
        d,
      };
    }),
  );

test("recursive geometry opens over the study and returns to it", async ({
  page,
}) => {
  await page.goto("/");
  const before = await page.locator(".app:visible").getAttribute("class");
  const d = await open(page);
  await expect(d.getByRole("heading", { level: 2 })).toHaveText(
    "The Sierpiński triangle",
  );
  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(d).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Browse notebook examples" }),
  ).toBeFocused();
  expect(await page.locator(".app:visible").getAttribute("class")).toBe(before);
});

// The drawing holds exactly the engine's last generation: 3ⁿ triangles,
// a third from each corner, or the snowflake's 3·4ⁿ segments as three
// closed-up branches.
test("the drawing holds exactly the generation the engine built", async ({
  page,
}) => {
  const d = await open(page);
  await expect(summary(page)).toHaveText(
    "Generation 7: 2,187 triangles, from 3,280 construction nodes in all.",
  );
  const triangles = await pieces(art(page));
  expect(triangles.map((p) => [p.branch, p.closed, p.vertices])).toEqual([
    ["0", 729, 2187],
    ["1", 729, 2187],
    ["2", 729, 2187],
  ]);
  await d.getByLabel("Figure", { exact: true }).selectOption("koch");
  await d.getByLabel("Generation", { exact: true }).fill("5");
  await ready(page);
  await expect(summary(page)).toHaveText(
    "Generation 5: 3,072 segments, from 4,095 construction nodes in all.",
  );
  await expect(art(page)).toHaveAttribute("data-depth", "5");
  const sides = await pieces(art(page));
  // Each side is one continuous polyline: one move, then a vertex per
  // segment end.
  expect(sides.map((p) => [p.branch, p.moves, p.vertices])).toEqual([
    ["0", 1, 1025],
    ["1", 1, 1025],
    ["2", 1, 1025],
  ]);
  const ends = sides.map((s) => {
    const n = s.d.match(/-?[\d.]+ -?[\d.]+/g)!;
    return [n[0], n.at(-1)];
  });
  // Each side ends where the next begins, and the last where the first
  // began: the boundary closes.
  for (let b = 0; b < 3; b++) expect(ends[b][1]).toBe(ends[(b + 1) % 3][0]);
  const top = await client(page, "koch", 0, 1);
  const box = (await art(page).boundingBox())!;
  expect(ends[0][0]).toBe(
    `${(((top.x - box.x) * 1000) / box.width).toFixed(2)} ${(((top.y - box.y) * 1000) / box.width).toFixed(2)}`,
  );
});

// A tap on a triangle selects it; its explanation names the map and the
// composite; its ancestors select their own pieces.
test("a tap selects the piece under it and explains the maps that made it", async ({
  page,
}) => {
  const d = await open(page);
  // The generation-7 triangle at the lower-left corner: address 2·2·…·2,
  // the seed scaled by 1/128 about that corner. Its centroid lies 1/128 of
  // the way from the corner to the center.
  const corner = { x: -Math.sqrt(3) / 2, y: -0.5 };
  const at = await client(
    page,
    "sierpinski",
    (corner.x * 127) / 128,
    (corner.y * 127) / 128,
  );
  await page.mouse.click(at.x, at.y);
  const about = d.locator(".garden-about");
  await expect(about.getByRole("heading")).toHaveText("Triangle 2·2·2·2·2·2·2");
  await expect(about).toContainText("Generation 7 · side 0.01353");
  await expect(about).toContainText(
    "The lower left map made it from triangle 2·2·2·2·2·2: it scales its parent by 1/2 toward the parent's lower left corner.",
  );
  // Every map scales about the same corner, so their composite does too.
  await expect(about).toContainText(
    "scale everything by 0.007813 about (−0.866, −0.5)",
  );
  await expect(art(page)).toHaveAttribute("data-selected", "2186");
  await d.getByRole("button", { name: "Triangle 2·2", exact: true }).click();
  await expect(about.getByRole("heading")).toHaveText("Triangle 2·2");
  // The button chosen left the list: focus moves to the piece's name.
  await expect(about.getByRole("heading")).toBeFocused();
  await expect(about).toContainText("Generation 2 · side 0.433");
  // Its pieces are offered too.
  await d.getByRole("button", { name: "Triangle 2·2·3", exact: true }).click();
  await expect(about.getByRole("heading")).toHaveText("Triangle 2·2·3");
  await d.getByRole("button", { name: "Next triangle" }).click();
  await expect(about.getByRole("heading")).toHaveText("Triangle 2·3·1");
  await d.getByRole("button", { name: "Clear selection" }).click();
  await expect(d.getByText("No triangle selected.")).toBeVisible();
  await expect(art(page)).toHaveAttribute("data-selected", "-1");
});

test("a Koch segment explains its bump and the parent it replaced", async ({
  page,
}) => {
  const d = await open(page, "A snowflake grows");
  // The first bump's apex on the left side, generation 1, at (−√3/2, 1/2):
  // generation 5's segments meeting there are 1·2·4·4·4·4 and 1·3·1·1·1·1.
  const at = await client(page, "koch", -Math.sqrt(3) / 2 + 0.004, 0.5);
  await page.mouse.click(at.x, at.y);
  const about = d.locator(".garden-about");
  await expect(about.getByRole("heading")).toHaveText(
    /^Segment 1·(2·4·4·4·4|3·1·1·1·1)$/,
  );
  await expect(about).toContainText("its parent scaled by 1/3");
  await expect(about).toContainText("scale it by 1/243");
  await expect(art(page).locator('[data-role="parent"]')).toHaveCount(1);
  await d.getByRole("button", { name: "Seed segment 1", exact: true }).click();
  await expect(about).toContainText("One of the seed triangle's three sides");
});

// Deep generations draw their sub-pixel pieces as ancestors, and say so;
// Follow selection frames a selected piece at a quarter of the drawing's
// height, where every piece of the generation is drawn, page-sized.
test("Follow selection frames deep pieces, which are then drawn in full", async ({
  page,
}) => {
  const d = await open(page);
  await d.getByLabel("Generation", { exact: true }).fill("12");
  await ready(page);
  const depth = Number(await art(page).getAttribute("data-depth"));
  expect(depth).toBeLessThan(12);
  await expect(d.locator(".recursive-detail")).toHaveText(
    `Under a pixel, triangles are drawn as their generation-${depth} ancestors, shaded to the share they cover. Zoom in to see them.`,
  );
  // As many closed triangles as generation `depth` holds, shaded.
  const coarse = await pieces(art(page));
  expect(coarse.reduce((n, p) => n + p.closed, 0)).toBe(3 ** depth);
  expect(
    await art(page)
      .locator('[data-role="pieces"]')
      .first()
      .getAttribute("fill-opacity"),
  ).toBe(String((3 / 4) ** (12 - depth)));
  await d.getByLabel("Follow selection").check();
  await d.getByRole("button", { name: "Next triangle" }).click();
  // Triangle 1·…·1, the seed scaled by 2⁻¹² about its top vertex: side
  // √3·2⁻¹², its box centered at (0, 1 − 0.75·2⁻¹²).
  await expect(d.locator(".garden-about").getByRole("heading")).toHaveText(
    `Triangle ${Array(12).fill(1).join("·")}`,
  );
  const s = 2 ** -12;
  const zoom = 760 / 4 / (Math.sqrt(3) * s * 440);
  await expect
    .poll(async () => Number(await art(page).getAttribute("data-zoom")))
    .toBeCloseTo(zoom, 6);
  const [x, y] = (await art(page).getAttribute("data-pan"))!
    .split(",")
    .map(Number);
  expect(x).toBeCloseTo(0, 6);
  expect(y).toBeCloseTo((1 - 0.75 * s - 0.25) * 440 * zoom, 3);
  // Framed, the generation is drawn itself, with page-sized numbers only.
  await expect(art(page)).toHaveAttribute("data-depth", "12");
  await expect(d.locator(".recursive-detail")).toBeHidden();
  for (const p of await pieces(art(page)))
    for (const v of p.d.match(/-?[\d.]+/g) ?? [])
      expect(Math.abs(Number(v))).toBeLessThanOrEqual(1000 + 200);
  await expect(art(page).locator('[data-role="selected"]')).toHaveCount(1);
  // A manual pan stays; the next selection frames again.
  await art(page).focus();
  await page.keyboard.press("ArrowRight");
  const panned = await art(page).getAttribute("data-pan");
  await page.waitForTimeout(400);
  await expect(art(page)).toHaveAttribute("data-pan", panned!);
  await d.getByRole("button", { name: "Next triangle" }).click();
  await expect
    .poll(async () => (await art(page).getAttribute("data-pan"))!.split(",")[0])
    .not.toBe(panned!.split(",")[0]);
  // Turning it off returns to the view from before.
  await d.getByLabel("Follow selection").uncheck();
  await expect(art(page)).toHaveAttribute("data-zoom", "1");
  await expect(art(page)).toHaveAttribute("data-pan", "0,0");
});

test("generation and ratio refusals name their field and recover", async ({
  page,
}) => {
  const d = await open(page);
  const generation = d.getByLabel("Generation", { exact: true });
  await generation.fill("14");
  await expect(d.getByText("Enter a generation from 0 to 13.")).toBeVisible();
  await generation.fill("0");
  await ready(page);
  await expect(summary(page)).toHaveText(
    "Generation 0: 1 triangle, from 1 construction node in all.",
  );
  const ratio = d.getByRole("textbox", { name: "Ratio", exact: true });
  await ratio.fill("0.6");
  await ratio.blur();
  await expect(d.getByText("ratio must be from 1/4 to 1/2.")).toBeVisible();
  // Both ends are admitted, as constant expressions.
  for (const text of ["1/4", "1/2"]) {
    await ratio.fill(text);
    await ratio.blur();
    await ready(page);
    await expect(d.getByRole("alert")).toHaveCount(0);
  }
  await generation.fill("2");
  await ready(page);
  await expect(summary(page)).toHaveText(
    "Generation 2: 9 triangles, from 13 construction nodes in all.",
  );
});

// The snowflake stops at generation 10; switching to it lowers a higher
// generation and clears a selection, which named a triangle.
test("changing the figure keeps the generation within range and clears the selection", async ({
  page,
}) => {
  const d = await open(page, "One triangle and its ancestors");
  await d.getByLabel("Generation", { exact: true }).fill("12");
  await ready(page);
  await expect(d.locator(".garden-about")).toBeVisible();
  // A view deep into the triangle means nothing for the snowflake: the
  // figure opens whole, and following returns there too.
  await d.getByLabel("Follow selection").check();
  await expect
    .poll(async () => Number(await art(page).getAttribute("data-zoom")))
    .toBeGreaterThan(5);
  await d.getByLabel("Figure", { exact: true }).selectOption("koch");
  await ready(page);
  await expect(art(page)).toHaveAttribute("data-zoom", "1");
  await expect(art(page)).toHaveAttribute("data-pan", "0,0");
  await expect(d.getByLabel("Follow selection")).toBeChecked();
  await expect(d.getByLabel("Generation", { exact: true })).toHaveValue("10");
  await expect(d.getByText("No segment selected.")).toBeVisible();
  await expect(d.getByRole("textbox", { name: "Ratio" })).toHaveCount(0);
  // The ratio is kept for the triangle.
  await d.getByLabel("Figure", { exact: true }).selectOption("sierpinski");
  await ready(page);
  await expect(d.getByRole("textbox", { name: "Ratio" })).toHaveValue("0.5");
});

// With every request held back by the worker, quick edits settle on the
// last one: no superseded reply is drawn after it.
test("edits during generation settle on the newest request", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const Native = window.Worker;
    window.Worker = class extends Native {
      postMessage(data: any) {
        if (data?.action === "recursive")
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
          .querySelector("#recursive-artwork")!
          .getAttribute("data-shown")!,
      ),
    ).observe(document.querySelector("#recursive-artwork")!, {
      attributes: true,
      attributeFilter: ["data-shown"],
    });
  });
  const generation = d.getByLabel("Generation", { exact: true });
  for (const n of ["3", "8", "5", "2"]) {
    await generation.fill(n);
    await page.waitForTimeout(140);
  }
  await ready(page);
  await expect(summary(page)).toContainText("Generation 2: 9 triangles");
  await page.waitForTimeout(800);
  const seen: string[] = await page.evaluate(() => (window as any).seen);
  // Every earlier request was superseded before its reply: none is drawn.
  expect(seen).toEqual(["2"]);
  expect((await pieces(art(page))).reduce((n, p) => n + p.closed, 0)).toBe(9);
});

// The slider steps through whole generations with a cut at each; it never
// makes a control blink; Play runs once and ends on the last generation.
test("the generations play with a cut at each, and scrubbing keeps every control steady", async ({
  page,
}) => {
  const d = await open(page, "A snowflake grows");
  await d.getByLabel("Duration", { exact: true }).fill("1.5");
  await page.evaluate(() => {
    const changes: string[] = [];
    (window as any).blinks = changes;
    new MutationObserver((records) =>
      records.forEach((r) =>
        changes.push((r.target as HTMLElement).textContent ?? ""),
      ),
    ).observe(document.querySelector("dialog.recursive")!, {
      attributes: true,
      attributeFilter: ["disabled"],
      subtree: true,
    });
  });
  const slider = d.getByRole("slider", { name: "Animation progress" });
  const box = (await slider.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let k = 1; k <= 12; k++) {
    await page.mouse.move(box.x + (box.width * k) / 20, box.y + box.height / 2);
    const p = Number(await slider.inputValue());
    // Six generations, 0 to 5, each an equal sixth of the timeline.
    const g = Math.min(5, Math.floor(p * 6));
    await expect(art(page)).toHaveAttribute("data-shown", String(g));
    // Exactly the generation's segments, 3·4ᵍ, with the one before beneath.
    const drawn = await pieces(art(page));
    expect(drawn.reduce((n, s) => n + s.vertices - s.moves, 0)).toBe(
      3 * 4 ** g,
    );
    await expect(art(page).locator('[data-role="ghost"]')).toHaveCount(
      g > 0 ? 1 : 0,
    );
  }
  await page.mouse.up();
  expect(
    (await page.evaluate(() => (window as any).blinks)).filter(
      (t: string) =>
        !/Stop generations|Resume generations|Play generations/.test(t),
    ),
  ).toEqual([]);
  await expect(d.locator(".garden-reveal-status")).toContainText(
    /Generation \d of 5, [\d,]+ segments · Paused/,
  );
  await d.getByRole("button", { name: "Resume generations" }).click();
  await expect(d.getByRole("button", { name: "Play generations" })).toBeVisible(
    { timeout: 10_000 },
  );
  await expect(slider).toHaveValue("1");
  await expect(art(page)).toHaveAttribute("data-shown", "5");
  await expect(art(page).locator('[data-role="ghost"]')).toHaveCount(0);
  // An edit ends a paused motion.
  await d.getByRole("button", { name: "Play generations" }).click();
  await d.getByRole("button", { name: "Pause generations" }).click();
  await d.getByLabel("Generation", { exact: true }).fill("4");
  await expect(slider).toHaveValue("0");
  await ready(page);
  await expect(art(page)).toHaveAttribute("data-shown", "4");
});

test("links reopen the figure, generation, ratio, selection and view", async ({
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
  const d = await open(page, "One triangle and its ancestors");
  const ratio = d.getByRole("textbox", { name: "Ratio", exact: true });
  await ratio.fill("1/3");
  await ratio.blur();
  await ready(page);
  await d.getByLabel("Duration", { exact: true }).fill("5");
  await d.getByLabel("Repeat", { exact: true }).selectOption("back-and-forth");
  await art(page).focus();
  await page.keyboard.press("+");
  await page.keyboard.press("ArrowLeft");
  const zoom = await art(page).getAttribute("data-zoom");
  const pan = await art(page).getAttribute("data-pan");
  await d.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(d.getByText("Link copied", { exact: true })).toBeVisible();
  const link: string = await page.evaluate(() => (window as any).copied);
  const saved = wireStudy(new URL(link).hash.slice(3));
  expect(saved.newton).toBeUndefined();
  expect(saved.recursive).toEqual({
    family: "sierpinski",
    generation: 5,
    ratio: 1 / 3,
    selected: [1, 2, 0, 2, 1],
    view: {
      x: Number(pan!.split(",")[0]),
      y: Number(pan!.split(",")[1]),
      zoom: Number(zoom),
    },
    motion: { duration: 5, repeat: "back-and-forth" },
    weight: "regular",
  });
  await page.goto(link);
  await ready(page);
  await expect(d.getByRole("textbox", { name: "Ratio" })).toHaveValue(
    "0.3333333333333333",
  );
  await expect(d.locator(".garden-about").getByRole("heading")).toHaveText(
    "Triangle 2·3·1·3·2",
  );
  await expect(art(page)).toHaveAttribute("data-zoom", zoom!);
  await expect(art(page)).toHaveAttribute("data-pan", pan!);
  await expect(d.getByLabel("Repeat", { exact: true })).toHaveValue(
    "back-and-forth",
  );
});

async function save(page: Page, d: Locator, format: "SVG" | "PNG") {
  const download = page.waitForEvent("download");
  await d.getByRole("button", { name: "Export image" }).click();
  await page.getByRole("menuitem", { name: new RegExp(format) }).click();
  return (await download).path();
}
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

// The SVG holds the live drawing's own vector pieces, no text; the PNG is
// named a raster of them; both carry the study's record.
test("stills are the live drawing's vector pieces, or a raster of them, with the record", async ({
  page,
}) => {
  const d = await open(page, "One triangle and its ancestors");
  const live = await art(page).evaluate((svg) =>
    Array.from(svg.querySelectorAll("path"), (p) => ({
      role: p.getAttribute("data-role"),
      d: p.getAttribute("d"),
      fill: p.getAttribute("fill"),
    })),
  );
  const text = await readFile((await save(page, d, "SVG"))!, "utf8");
  const exported = await page.evaluate((t) => {
    const doc = new DOMParser().parseFromString(t, "image/svg+xml");
    return {
      desc: JSON.parse(doc.querySelector("svg > desc")!.textContent!),
      paths: Array.from(doc.querySelectorAll("path"), (p) => ({
        role: p.getAttribute("data-role"),
        d: p.getAttribute("d"),
        fill: p.getAttribute("fill"),
      })),
      text: doc.querySelectorAll("text").length,
      viewBox: doc.documentElement.getAttribute("viewBox"),
    };
  }, text);
  expect(exported.viewBox).toBe("0 0 1000 760");
  expect(exported.text).toBe(0);
  expect(exported.paths).toEqual(live);
  expect(exported.desc).toMatchObject({
    kind: "recursive-geometry",
    version: "recursive/1",
    family: "sierpinski",
    generation: 5,
    ratio: 0.5,
    triangles: 243,
    nodes: 364,
    selected: { address: [1, 2, 0, 2, 1], generation: 5 },
    representation: "vector: every piece of the generation in view, as paths",
  });
  expect(exported.desc.maps).toHaveLength(3);
  const png = await readFile((await save(page, d, "PNG"))!);
  expect(pngText(png)).toMatchObject({
    kind: "recursive-geometry",
    triangles: 243,
    representation:
      "raster: pixels drawn from the vector pieces; detail under a pixel drawn as the ancestors it refines",
  });
});

// The legend's swatches are the drawing's fills, under another scheme too.
test("legend swatches follow the drawing's colors under a color scheme", async ({
  page,
}) => {
  for (const scheme of ["default", "cobalt"]) {
    // The scheme is the notebook's, chosen before the figure opens over it.
    await page.goto("/");
    if (scheme !== "default") await chooseColorScheme(page, scheme);
    await open(page);
    const fills = await art(page).evaluate((svg) =>
      Array.from(svg.querySelectorAll('[data-role="pieces"]'), (p) =>
        p.getAttribute("fill"),
      ),
    );
    const swatches = await dialog(page)
      .locator(".recursive-swatch:not([data-ancestors])")
      .evaluateAll((s) =>
        s.map((e) => {
          const c = getComputedStyle(e).backgroundColor.match(/\d+/g)!;
          return `#${c
            .slice(0, 3)
            .map((v) => Number(v).toString(16).padStart(2, "0"))
            .join("")}`;
        }),
      );
    expect(swatches).toEqual(fills);
    if (scheme === "cobalt") expect(fills[0]).not.toBe("#186b6b");
  }
});

// Each movie frame is the generation of its time, cut where it changes:
// the seed fills the center at the start, the last generation leaves it
// empty at the end.
test("the movie runs from the seed to the last generation", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const d = await open(page);
  await d.getByLabel("Duration", { exact: true }).fill("1");
  const settings = d.locator("#recursive-export-settings");
  if (!(await settings.evaluate((e) => (e as HTMLDetailsElement).open)))
    await settings.locator("summary").click();
  await d.getByLabel("Export format", { exact: true }).selectOption("mp4");
  await d.getByRole("slider", { name: "Export resolution" }).fill("0.5");
  await d.getByLabel("Export frame rate", { exact: true }).selectOption("15");
  const download = page.waitForEvent("download");
  await d.getByRole("button", { name: /^Export MP4 video/ }).click();
  const path = (await (await download).path())!;
  const bytes = await readFile(path);
  expect(bytes.includes(Buffer.from('"kind":"recursive-geometry"'))).toBe(true);
  const timing = probe(path);
  if (timing) {
    expect(timing.frames).toBe(15);
    expect([timing.width, timing.height]).toEqual([500, 380]);
  }
  expect((await decodeVideo(page, bytes)).duration).toBeCloseTo(1, 2);
  // The center of the seed triangle, (0, 0), at half the page's size.
  const c = toScreen(0, 0, familyOf("sierpinski").frame, 1);
  const i = Math.round(c.x / 2),
    j = Math.round(c.y / 2);
  const background = [0xf3, 0xf1, 0xea],
    seed = [0x18, 0x6b, 0x6b];
  for (const [frame, want] of [
    [0, seed],
    [14, background],
  ] as const) {
    const rgb = decodedFrame(path, 500, 380, frame);
    if (!rgb) continue;
    const p = 3 * (j * 500 + i);
    const got = [rgb[p], rgb[p + 1], rgb[p + 2]];
    expect(
      got.every((v, ch) => Math.abs(v - want[ch]) < 40),
      `frame ${frame}: ${got} vs ${want}`,
    ).toBe(true);
  }
});

// Follow selection sits clear of the step buttons above it, as it opens,
// on a desktop and a phone.
test("Follow selection has clearance below the step buttons", async ({
  page,
}) => {
  for (const size of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    const d = await open(page);
    const buttons = (await d
      .getByRole("group", { name: "Step through triangles" })
      .boundingBox())!;
    const follow = (await d
      .locator(".garden-follow", { hasText: "Follow selection" })
      .boundingBox())!;
    expect(follow.y - (buttons.y + buttons.height)).toBeGreaterThanOrEqual(10);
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
    "Return to study",
  ]) {
    const b = d.getByRole("button", { name, exact: true });
    await b.scrollIntoViewIfNeeded();
    await expect(b).toBeInViewport();
  }
});

// The drawn paths against the real engine, run here as the worker runs it
// (built by `make build`), with expectations computed directly.
test.describe("drawn paths", () => {
  let engine: (json: string) => any;
  test.beforeAll(async () => {
    const { runInThisContext } = await import("node:vm");
    runInThisContext(readFileSync("public/wasm_exec.js", "utf8"));
    const go = new (globalThis as any).Go();
    const { instance } = await WebAssembly.instantiate(
      readFileSync("public/engine.wasm"),
      go.importObject,
    );
    void go.run(instance);
    engine = (globalThis as any).tangentGardenRecursive;
  });
  const result = (q: object): RecursiveResult => {
    const reply = engine(JSON.stringify(q));
    if (typeof reply === "string") throw new Error(reply);
    return { ...JSON.parse(reply.json), ...reply.fields };
  };
  // Path data as runs of points, each run with whether it closes.
  const runs = (d: string) =>
    (d.match(/M[^M]*/g) ?? []).map((run) => {
      const v = (run.match(/-?[\d.]+/g) ?? []).map(Number);
      const points: [number, number][] = [];
      for (let k = 0; k + 1 < v.length; k += 2) points.push([v[k], v[k + 1]]);
      return { points, closed: run.includes("Z") };
    });
  const W = { x0: -margin, y0: -margin, x1: 1000 + margin, y1: 760 + margin };
  const within = (x: number, y: number, e = 1e-9) =>
    x >= W.x0 - e && x <= W.x1 + e && y >= W.y0 - e && y <= W.y1 + e;
  // Even-odd containment.
  const inside = (pts: [number, number][], x: number, y: number) => {
    let c = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i],
        [xj, yj] = pts[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
        c = !c;
    }
    return c;
  };
  // A small reproducible generator.
  let seed = 12345;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;

  test("segments and triangles are clipped to the window exactly", () => {
    const faults: string[] = [];
    const pairs = (v: number[]) =>
      Array.from(
        { length: v.length / 2 },
        (_, k) => [v[2 * k], v[2 * k + 1]] as [number, number],
      );
    for (let n = 0; n < 300; n++) {
      const a = [random() * 3000 - 1000, random() * 2400 - 800],
        b = [random() * 3000 - 1000, random() * 2400 - 800];
      const c = clipSegment(a[0], a[1], b[0], b[1]);
      // Every point of the segment inside the window is on the clipped
      // part, whose ends are in the window.
      for (let k = 0; k <= 200; k++) {
        const t = k / 200;
        const x = a[0] + t * (b[0] - a[0]),
          y = a[1] + t * (b[1] - a[1]);
        if (!within(x, y, -1e-6)) continue;
        if (!c) {
          faults.push(`${a} ${b}: missed ${x}, ${y}`);
          break;
        }
        const [cx0, cy0, cx1, cy1] = c;
        const along =
          ((x - cx0) * (cx1 - cx0) + (y - cy0) * (cy1 - cy0)) /
          ((cx1 - cx0) ** 2 + (cy1 - cy0) ** 2 || 1);
        if (along < -1e-9 || along > 1 + 1e-9)
          faults.push(`${a} ${b}: ${x}, ${y} off the clipped part`);
      }
      if (c && !(within(c[0], c[1]) && within(c[2], c[3])))
        faults.push(`${a} ${b}: clipped ends ${c}`);
      // A triangle's clipped polygon holds exactly its points in the window.
      const tri = Array.from({ length: 6 }, (_, k) =>
        k % 2 ? random() * 3000 - 1100 : random() * 4000 - 1500,
      );
      const clipped = clipPolygon(tri);
      for (let k = 0; k < 60; k++) {
        const x = random() * 1600 - 300,
          y = random() * 1360 - 300;
        const got = clipped.length >= 6 && inside(pairs(clipped), x, y);
        if (got !== (inside(pairs(tri), x, y) && within(x, y, -1e-9)))
          faults.push(`${tri} at ${x}, ${y}`);
      }
    }
    expect(faults).toEqual([]);
  });

  // Deep in the triangle, the numbers drawn stay page-sized, and every
  // piece reaching the window is drawn: no more, no fewer.
  test("a deep view draws page-sized numbers and exactly the pieces in view", () => {
    const r = result({ family: "sierpinski", generation: 10, ratio: 0.45 });
    const leaf = r.levels[10] + 31415;
    const camera = followView(r, leaf);
    camera.zoom /= 10;
    camera.x /= 10;
    camera.y /= 10;
    expect(camera.zoom).toBeGreaterThan(50);
    const view = drawnView(camera);
    const drawn = piecePaths(r, 10, view, 2);
    expect(drawn.depth).toBe(10);
    const all = runs(drawn.branches.join(""));
    for (const run of all)
      for (const [x, y] of run.points) expect(within(x, y, 0.01)).toBe(true);
    // Directly: the generation's triangles whose drawn box meets the window.
    const f = familyOf("sierpinski").frame;
    let meeting = 0;
    for (let i = r.levels[10]; i < r.levels[11]; i++) {
      const xs: number[] = [],
        ys: number[] = [];
      for (let k = 0; k < 3; k++) {
        const p = toScreen(
          r.points[6 * i + 2 * k],
          r.points[6 * i + 2 * k + 1],
          f,
          view.zoom,
        );
        xs.push(p.x + view.ax);
        ys.push(p.y + view.ay);
      }
      if (
        Math.max(...xs) >= W.x0 &&
        Math.min(...xs) <= W.x1 &&
        Math.max(...ys) >= W.y0 &&
        Math.min(...ys) <= W.y1
      )
        meeting++;
    }
    expect(meeting).toBeGreaterThan(20);
    expect(all.filter((run) => run.closed).length).toBe(meeting);
  });

  // The snowflake's region, built from the drawn depth with left-out runs
  // replaced by their clamped ends, holds exactly the points the whole
  // boundary holds, anywhere in the page.
  test("the snowflake's clipped region holds the same points as its whole boundary", () => {
    const r = result({ family: "koch", generation: 8 });
    for (const [leaf, shrink] of [
      [r.levels[8] + 100000, 30],
      [r.levels[8] + 7, 3],
      [r.levels[8] + 150000, 1],
    ]) {
      const camera = followView(r, leaf);
      camera.zoom /= shrink;
      camera.x /= shrink;
      camera.y /= shrink;
      const view = drawnView(camera);
      const drawn = piecePaths(r, 8, view, undefined);
      const [region] = runs(drawn.region);
      const f = familyOf("koch").frame;
      const whole: [number, number][] = [];
      for (let i = r.levels[8]; i < r.levels[9]; i++) {
        const p = toScreen(r.points[4 * i], r.points[4 * i + 1], f, view.zoom);
        whole.push([p.x + view.ax, p.y + view.ay]);
      }
      for (let k = 0; k < 300; k++) {
        const x = random() * 1000,
          y = random() * 760;
        expect(inside(region.points, x, y), `${leaf} at ${x}, ${y}`).toBe(
          inside(whole, x, y),
        );
      }
    }
  });

  // Zoomed into an early generation, a long segment can reach the page and
  // end beyond the window beside a run that is left out. Its region keeps
  // that segment whole: the fill agrees with the boundary everywhere on the
  // page, but for the path data's rounding to 0.01 units.
  test("the snowflake's region keeps a long segment beside a left-out run", () => {
    const f = familyOf("koch").frame;
    for (const [g, zoom, cx, cy] of [
      [1, 13.18, 0.577, -0.002],
      [1, 8.38, -0.789, -0.047],
      [2, 9.5, 0.62, 0.36],
    ]) {
      const r = result({ family: "koch", generation: g });
      const view = drawnView({
        x: -cx * f.scale * zoom,
        y: (cy - f.cy) * f.scale * zoom,
        zoom,
      });
      const [region] = runs(piecePaths(r, g, view, undefined).region);
      const whole: [number, number][] = [];
      for (let i = r.levels[g]; i < r.levels[g + 1]; i++) {
        const p = toScreen(r.points[4 * i], r.points[4 * i + 1], f, zoom);
        whole.push([p.x + view.ax, p.y + view.ay]);
      }
      const faults: string[] = [];
      for (let x = 5; x < 1000; x += 10)
        for (let y = 5; y < 760; y += 10) {
          const [px, py] = [x - view.dx, y - view.dy];
          if (inside(region?.points ?? [], px, py) === inside(whole, px, py))
            continue;
          let d = Infinity;
          for (let i = 0; i < whole.length; i++) {
            const [ax, ay] = whole[i],
              [bx, by] = whole[(i + 1) % whole.length];
            const t = Math.max(
              0,
              Math.min(
                1,
                ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) /
                  ((bx - ax) ** 2 + (by - ay) ** 2),
              ),
            );
            d = Math.min(
              d,
              Math.hypot(px - ax - t * (bx - ax), py - ay - t * (by - ay)),
            );
          }
          if (d > 0.01) faults.push(`${x}, ${y}`);
        }
      expect(faults, `generation ${g} at zoom ${zoom}`).toEqual([]);
    }
  });

  // At the whole view, triangles under a device pixel are drawn as their
  // ancestors at the first generation under one, shaded to the share of
  // each that the asked generation covers, (3r²)^(g − d).
  test("pieces under a pixel are drawn as ancestors at the share they cover", () => {
    const r = result({ family: "sierpinski", generation: 12, ratio: 0.4 });
    const camera = { x: 0, y: 0, zoom: 1 };
    // Side √3·0.4ᵏ in model units, at 440 page units each and 1 pixel per
    // page unit: under a pixel from k = 8 (0.50 px).
    let d = 0;
    while (Math.sqrt(3) * 0.4 ** d * 440 >= 1) d++;
    expect(d).toBe(8);
    const drawn = piecePaths(r, 12, drawnView(camera), 1);
    expect(drawn.depth).toBe(d);
    expect(drawn.coverage).toBeCloseTo((3 * 0.16) ** (12 - d), 14);
    expect(runs(drawn.branches.join("")).length).toBe(3 ** d);
    // A vector still draws every piece.
    expect(piecePaths(r, 6, drawnView(camera), undefined).depth).toBe(6);
  });
});
