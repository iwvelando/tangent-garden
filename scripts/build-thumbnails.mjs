// Draws the example gallery's thumbnails from the built site: each 2D example
// as its plot's own SVG (a complex loom example as its source and image
// planes side by side, an Apollonian garden or hyperbolic lace as its
// drawing, the Mandelbrot and Julia sets and a loom's two panels as a WebP per
// theme of both planes, a zoetrope as a WebP per theme of the view through its slits), and
// each 3D example as a small WebP per theme (three bodies in
// space, an SVG drawing, as its SVG like a 2D one), just as the
// example first appears (or, for a loom example that names one, at another
// map parameter of its motion). Run `make thumbnails` after adding or changing a
// preset, look at the gallery, and commit web/examples.
//
// 2D thumbnails keep the drawing's geometry, rounded to whole units of the
// plot's 1000 × 760 frame, with each color replaced by its role in the plot's
// palette (web/palette.ts) so the thumbnail follows the theme. Strokes are
// thickened so they survive a quarter-scale picture.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { generateGallery } from "./thumbnail-gallery.mjs";
import { chromium } from "@playwright/test";
import { preview } from "vite";
import { waitForThumbnail } from "./thumbnail-readiness.mjs";

const stroke = 2.5;
// Release WebGL resources and workers before a long run of spatial cards
// can accumulate them in one page. Each batch opens from the same notebook.
const spatialBatchSize = 15;
// Each palette color, in either theme, by its role.
const roles = Object.fromEntries(
  [
    ...readFileSync("web/palette.ts", "utf8").matchAll(
      /(\w+): "(#[0-9a-f]{6})"/g,
    ),
  ].map(([, role, color]) => [color, role]),
);

// A private port lets a second checkout run its own preview.
export async function buildThumbnails(options = {}) {
  const server = await preview({
    preview: { host: "127.0.0.1", port: 0, strictPort: true },
  });
  try {
    options.signal?.throwIfAborted();
    const browser = await chromium.launch();
    const stop = () => browser.close();
    options.signal?.addEventListener("abort", stop, { once: true });
    try {
      const port = server.httpServer.address().port;
      await generateGallery({
        ...options,
        draw: (name, out, recorded) =>
          drawNotebook(browser, port, name, out, recorded),
      });
      console.log("Wrote thumbnails and web/examples/thumbnails.json.");
    } finally {
      options.signal?.removeEventListener("abort", stop);
      await browser.close();
    }
  } finally {
    await server.close();
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await buildThumbnails({ parallel: false });

async function openNotebook(browser, port, notebook) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
    colorScheme: "light",
    reducedMotion: "reduce",
  });
  await page.goto(
    `http://127.0.0.1:${port}/${notebook === "2d" ? "" : `?study=${notebook}`}`,
  );
  return {
    page,
    button: page.getByRole("button", { name: "Browse notebook examples" }),
    gallery: page.getByRole("dialog", { name: "Notebook examples" }),
  };
}
async function drawNotebook(browser, port, notebook, out, recorded) {
  let { page, button, gallery } = await openNotebook(browser, port, notebook);
  try {
    await button.click();
    const examples = await gallery
      .locator("[data-example]")
      .evaluateAll((cards) =>
        cards
          .map((c) => ({ ...c.dataset }))
          .sort((a, b) => a.example - b.example),
      );
    await page.keyboard.press("Escape");
    for (const [index, example] of examples.entries()) {
      if (notebook === "3d" && index > 0 && index % spatialBatchSize === 0) {
        await page.close();
        ({ page, button, gallery } = await openNotebook(
          browser,
          port,
          notebook,
        ));
      }
      try {
        await button.click();
        await gallery.locator(`[data-example="${example.example}"]`).click();
        await gallery.waitFor({ state: "hidden" });
      } catch (cause) {
        throw new Error(
          `Could not select thumbnail ${notebook}/${example.exampleSlug}.`,
          { cause },
        );
      }
      await waitForThumbnail(page, notebook, example);
      const name = example.exampleSlug;
      if (name in recorded[notebook])
        throw new Error(`Two examples are named ${name}.`);
      recorded[notebook][name] = example.fingerprint;
      if (notebook === "2d") {
        const svg = await page.evaluate(planarThumbnail, {
          name,
          stroke,
          roles,
        });
        writeFileSync(`${out}/2d/${name}.svg`, svg + "\n");
      } else
        for (const theme of ["light", "dark"]) {
          await page.emulateMedia({ colorScheme: theme });
          // Two frames for the theme to reach the canvas.
          await page.evaluate(
            () =>
              new Promise((done) =>
                requestAnimationFrame(() => requestAnimationFrame(done)),
              ),
          );
          const data = await page.evaluate(
            notebook === "4d" ? tesseractThumbnail : spatialThumbnail,
          );
          writeFileSync(
            `${out}/${notebook}/${name}-${theme}.webp`,
            Buffer.from(data.split(",")[1], "base64"),
          );
        }
      await page.emulateMedia({ colorScheme: "light" });
      console.log(`${notebook} ${name}`);
    }
    // The complex loom's authored families open the loom over the study.
    if (notebook === "2d") {
      await button.click();
      const looms = await gallery
        .locator("[data-loom-example]")
        .evaluateAll((cards) =>
          cards
            .map((c) => ({ ...c.dataset }))
            .sort((a, b) => a.loomExample - b.loomExample),
        );
      await page.keyboard.press("Escape");
      for (const example of looms) {
        await button.click();
        await gallery
          .locator(`[data-loom-example="${example.loomExample}"]`)
          .click();
        await gallery.waitFor({ state: "hidden" });
        const loom = page.getByRole("dialog", { name: "The complex loom" });
        await loom
          .locator(".loom-panes[aria-busy=false]")
          .waitFor({ timeout: 60_000 });
        const name = example.exampleSlug;
        if (name in recorded["2d"])
          throw new Error(`Two examples are named ${name}.`);
        recorded["2d"][name] = example.fingerprint;
        // An animated example may show another frame of its motion, named
        // by its map parameter, which the scrubber reaches between the
        // motion's entered endpoints.
        if (example.thumbnailParameter !== undefined) {
          const value = +example.thumbnailParameter;
          const [from, to] = await Promise.all(
            ["Map motion from", "Map motion to"].map(async (label) =>
              Number(
                await loom.getByLabel(label, { exact: true }).inputValue(),
              ),
            ),
          );
          await loom
            .getByLabel("Motion progress", { exact: true })
            .fill(String((value - from) / (to - from)));
          // Wait for the numeric intent, then its ready drawing below;
          // visible readout precision does not determine the saved frame.
          await page.waitForFunction(
            (value) =>
              Number(
                document
                  .querySelector("dialog.loom .loom-parameter input")
                  ?.getAttribute("aria-valuetext"),
              ) === value,
            value,
            { timeout: 60_000 },
          );
          await loom
            .locator(".loom-panes[aria-busy=false]")
            .waitFor({ timeout: 60_000 });
        }
        // The hollow markers of points sharing the selected image are a
        // readout, not part of the source's drawing.
        await page.evaluate(() => {
          for (const e of document.querySelectorAll(
            "dialog.loom [data-translate]",
          ))
            e.remove();
        });
        const plane = (pane) =>
          page.evaluate(planarThumbnail, {
            name: `${name}-${pane}`,
            stroke,
            roles,
            selector: `dialog.loom [data-pane="${pane}"]`,
          });
        const source = await plane("source");
        const image = await plane("image");
        writeFileSync(`${out}/2d/${name}.svg`, loomPair(source, image) + "\n");
        await loom
          .getByRole("button", { name: "Return to study", exact: true })
          .click();
        await loom.waitFor({ state: "hidden" });
        console.log(`2d ${name}`);
      }
    }
    // The Apollonian garden's, hyperbolic lace's, curve shortening's, three
    // bodies' and recursive geometry's authored studies open over the 2D
    // study, and three bodies in space over the 3D study; each thumbnail is
    // its SVG drawing, or that of the workspace that opens over it.
    const overlays =
      {
        "2d": [
          ["garden", "The Apollonian garden", "#garden-artwork"],
          ["lace", "Hyperbolic lace", "#lace-artwork"],
          ["shorten", "Curves that smooth themselves", "#shorten-artwork"],
          ["threebody", "Three bodies", "#threebody-artwork"],
          // Its dialog is named for the figure it opens with.
          [
            "recursive",
            /^The (Sierpiński triangle|Koch snowflake)$/,
            "#recursive-artwork",
          ],
        ],
        "3d": [
          ["threebody", "Three bodies in space", "#threebody-space-artwork"],
        ],
      }[notebook] ?? [];
    for (const [kind, title, selector] of overlays) {
      await button.click();
      const overlays = await gallery
        .locator(`[data-${kind}-example]`)
        .evaluateAll(
          (cards, key) =>
            cards
              .map((c) => ({ ...c.dataset, index: +c.dataset[key] }))
              .sort((a, b) => a.index - b.index),
          `${kind}Example`,
        );
      await page.keyboard.press("Escape");
      for (const example of overlays) {
        await button.click();
        await gallery
          .locator(`[data-${kind}-example="${example.index}"]`)
          .click();
        await gallery.waitFor({ state: "hidden" });
        const dialog = page.getByRole("dialog", { name: title });
        await dialog
          .locator(`${selector}[aria-busy=false]`)
          .waitFor({ timeout: 60_000 });
        const name = example.exampleSlug;
        if (name in recorded[notebook])
          throw new Error(`Two examples are named ${name}.`);
        recorded[notebook][name] = example.fingerprint;
        if (example.over) {
          // The view through a zoetrope's slits is made of pixels.
          const over = page.locator(`dialog.${example.over}`);
          for (const theme of ["light", "dark"]) {
            await page.emulateMedia({ colorScheme: theme });
            await over
              .locator(`canvas#${example.over}-artwork[aria-busy=false]`)
              .waitFor({ timeout: 60_000 });
            // Two frames for the theme's colors to reach the canvas.
            await page.evaluate(
              () =>
                new Promise((done) =>
                  requestAnimationFrame(() => requestAnimationFrame(done)),
                ),
            );
            const data = await page.evaluate(spatialThumbnail, {
              id: `${example.over}-artwork`,
            });
            writeFileSync(
              `${out}/${notebook}/${name}-${theme}.webp`,
              Buffer.from(data.split(",")[1], "base64"),
            );
          }
          await page.emulateMedia({ colorScheme: "light" });
          await page.keyboard.press("Escape");
          await over.waitFor({ state: "hidden" });
        } else {
          const svg = await page.evaluate(planarThumbnail, {
            name,
            stroke,
            roles,
            selector,
          });
          writeFileSync(`${out}/${notebook}/${name}.svg`, svg + "\n");
        }
        await dialog
          .getByRole("button", { name: "Return to study", exact: true })
          .click();
        await dialog.waitFor({ state: "hidden" });
        console.log(`${notebook} ${name}`);
      }
    }
    // The Mandelbrot and Julia sets' authored studies open over the 2D
    // study; each thumbnail is both planes side by side, a WebP per theme,
    // since the drawing is made of pixels.
    if (notebook === "2d") {
      await button.click();
      const escapes = await gallery
        .locator("[data-escape-example]")
        .evaluateAll((cards) =>
          cards
            .map((c) => ({ ...c.dataset, index: +c.dataset.escapeExample }))
            .sort((a, b) => a.index - b.index),
        );
      await page.keyboard.press("Escape");
      for (const example of escapes) {
        await button.click();
        await gallery
          .locator(`[data-escape-example="${example.index}"]`)
          .click();
        await gallery.waitFor({ state: "hidden" });
        const dialog = page.getByRole("dialog", {
          name: "Mandelbrot and Julia sets",
        });
        const name = example.exampleSlug;
        if (name in recorded[notebook])
          throw new Error(`Two examples are named ${name}.`);
        recorded[notebook][name] = example.fingerprint;
        for (const theme of ["light", "dark"]) {
          await page.emulateMedia({ colorScheme: theme });
          for (const plane of ["parameter", "dynamical"])
            await dialog
              .locator(`[data-pane="${plane}"][data-status="final"]`)
              .waitFor({ timeout: 120_000 });
          // Two frames for the theme's colors to reach the canvases.
          await page.evaluate(
            () =>
              new Promise((done) =>
                requestAnimationFrame(() => requestAnimationFrame(done)),
              ),
          );
          const data = await page.evaluate(escapeThumbnail);
          writeFileSync(
            `${out}/2d/${name}-${theme}.webp`,
            Buffer.from(data.split(",")[1], "base64"),
          );
        }
        await page.emulateMedia({ colorScheme: "light" });
        await dialog
          .getByRole("button", { name: "Return to study", exact: true })
          .click();
        await dialog.waitFor({ state: "hidden" });
        console.log(`2d ${name}`);
      }
    }
    // Newton basins open over the 2D study likewise; each thumbnail is the
    // basins as they open, without the roots' handles or the orbit, a WebP
    // per theme.
    if (notebook === "2d") {
      await button.click();
      const newtons = await gallery
        .locator("[data-newton-example]")
        .evaluateAll((cards) =>
          cards
            .map((c) => ({ ...c.dataset, index: +c.dataset.newtonExample }))
            .sort((a, b) => a.index - b.index),
        );
      await page.keyboard.press("Escape");
      for (const example of newtons) {
        await button.click();
        await gallery
          .locator(`[data-newton-example="${example.index}"]`)
          .click();
        await gallery.waitFor({ state: "hidden" });
        const dialog = page.getByRole("dialog", { name: "Newton basins" });
        const name = example.exampleSlug;
        if (name in recorded[notebook])
          throw new Error(`Two examples are named ${name}.`);
        recorded[notebook][name] = example.fingerprint;
        for (const theme of ["light", "dark"]) {
          await page.emulateMedia({ colorScheme: theme });
          await dialog
            .locator('[data-pane="newton"][data-status="final"]')
            .waitFor({ timeout: 120_000 });
          // Two frames for the theme's colors to reach the canvas.
          await page.evaluate(
            () =>
              new Promise((done) =>
                requestAnimationFrame(() => requestAnimationFrame(done)),
              ),
          );
          const data = await page.evaluate(newtonThumbnail);
          writeFileSync(
            `${out}/2d/${name}-${theme}.webp`,
            Buffer.from(data.split(",")[1], "base64"),
          );
        }
        await page.emulateMedia({ colorScheme: "light" });
        await dialog
          .getByRole("button", { name: "Return to study", exact: true })
          .click();
        await dialog.waitFor({ state: "hidden" });
        console.log(`2d ${name}`);
      }
    }
    // A relief's example opens Make physical over its own study; its
    // thumbnail is the prepared relief as it opens, tilted under its light.
    if (notebook === "2d") {
      await button.click();
      const reliefs = await gallery
        .locator("[data-relief-example]")
        .evaluateAll((cards) =>
          cards
            .map((c) => ({ ...c.dataset, index: +c.dataset.reliefExample }))
            .sort((a, b) => a.index - b.index),
        );
      await page.keyboard.press("Escape");
      for (const example of reliefs) {
        await button.click();
        await gallery
          .locator(`[data-relief-example="${example.index}"]`)
          .click();
        await gallery.waitFor({ state: "hidden" });
        const dialog = page.getByRole("dialog", { name: "A printable relief" });
        const name = example.exampleSlug;
        if (name in recorded[notebook])
          throw new Error(`Two examples are named ${name}.`);
        recorded[notebook][name] = example.fingerprint;
        for (const theme of ["light", "dark"]) {
          await page.emulateMedia({ colorScheme: theme });
          // A drawing that follows its settings shows a draft first, on a coarser
          // grid; the report comes with the prepared solid.
          await dialog
            .getByRole("region", { name: /solid report$/i })
            .first()
            .waitFor({ timeout: 120_000 });
          await dialog
            .locator("#relief-artwork[aria-busy=false]")
            .waitFor({ timeout: 120_000 });
          // Two frames for the theme's colors to reach the canvas.
          await page.evaluate(
            () =>
              new Promise((done) =>
                requestAnimationFrame(() => requestAnimationFrame(done)),
              ),
          );
          // A loom hangs as two panels, side by side.
          const pair = await dialog.locator("#relief-artwork-2").count();
          const data = pair
            ? await page.evaluate(pairThumbnail)
            : await page.evaluate(spatialThumbnail, { id: "relief-artwork" });
          writeFileSync(
            `${out}/2d/${name}-${theme}.webp`,
            Buffer.from(data.split(",")[1], "base64"),
          );
        }
        await page.emulateMedia({ colorScheme: "light" });
        await dialog
          .getByRole("button", { name: "Return to study", exact: true })
          .click();
        await dialog.waitFor({ state: "hidden" });
        // One whose loop evolves, whose loom hangs or whose basins stand opens over
        // its study, which closes in turn.
        const flow = page.getByRole("dialog", {
          name: /^(Curves that smooth themselves|The complex loom|Newton basins)$/,
        });
        if (await flow.isVisible()) {
          await flow
            .getByRole("button", { name: "Return to study", exact: true })
            .click();
          await flow.waitFor({ state: "hidden" });
        }
        console.log(`2d ${name}`);
      }
    }
    // The Menger construction's authored studies open over the 3D study;
    // each thumbnail is the shaded drawing as it opens, a WebP per theme.
    if (notebook === "3d") {
      await button.click();
      const solids = await gallery
        .locator("[data-solid-example]")
        .evaluateAll((cards) =>
          cards
            .map((c) => ({ ...c.dataset, index: +c.dataset.solidExample }))
            .sort((a, b) => a.index - b.index),
        );
      await page.keyboard.press("Escape");
      for (const example of solids) {
        await button.click();
        await gallery
          .locator(`[data-solid-example="${example.index}"]`)
          .click();
        await gallery.waitFor({ state: "hidden" });
        const dialog = page.getByRole("dialog", {
          name: "The Menger construction",
        });
        const name = example.exampleSlug;
        if (name in recorded[notebook])
          throw new Error(`Two examples are named ${name}.`);
        recorded[notebook][name] = example.fingerprint;
        for (const theme of ["light", "dark"]) {
          await page.emulateMedia({ colorScheme: theme });
          await dialog
            .locator("#recursive-solid-artwork[aria-busy=false]")
            .waitFor({ timeout: 120_000 });
          // Two frames for the theme's colors to reach the canvas.
          await page.evaluate(
            () =>
              new Promise((done) =>
                requestAnimationFrame(() => requestAnimationFrame(done)),
              ),
          );
          const data = await page.evaluate(spatialThumbnail, {
            id: "recursive-solid-artwork",
          });
          writeFileSync(
            `${out}/3d/${name}-${theme}.webp`,
            Buffer.from(data.split(",")[1], "base64"),
          );
        }
        await page.emulateMedia({ colorScheme: "light" });
        await dialog
          .getByRole("button", { name: "Return to study", exact: true })
          .click();
        await dialog.waitFor({ state: "hidden" });
        console.log(`3d ${name}`);
      }
    }
    // The rolling oloid's authored studies likewise open over the 3D study;
    // each thumbnail is the drawing as it opens, at the roll's end.
    if (notebook === "3d") {
      await button.click();
      const oloids = await gallery
        .locator("[data-oloid-example]")
        .evaluateAll((cards) =>
          cards
            .map((c) => ({ ...c.dataset, index: +c.dataset.oloidExample }))
            .sort((a, b) => a.index - b.index),
        );
      await page.keyboard.press("Escape");
      for (const example of oloids) {
        await button.click();
        await gallery
          .locator(`[data-oloid-example="${example.index}"]`)
          .click();
        await gallery.waitFor({ state: "hidden" });
        const dialog = page.getByRole("dialog", {
          name: "The rolling oloid",
        });
        const name = example.exampleSlug;
        if (name in recorded[notebook])
          throw new Error(`Two examples are named ${name}.`);
        recorded[notebook][name] = example.fingerprint;
        for (const theme of ["light", "dark"]) {
          await page.emulateMedia({ colorScheme: theme });
          await dialog
            .locator("#oloid-artwork[aria-busy=false]")
            .waitFor({ timeout: 120_000 });
          // Two frames for the theme's colors to reach the canvas.
          await page.evaluate(
            () =>
              new Promise((done) =>
                requestAnimationFrame(() => requestAnimationFrame(done)),
              ),
          );
          const data = await page.evaluate(spatialThumbnail, {
            id: "oloid-artwork",
          });
          writeFileSync(
            `${out}/3d/${name}-${theme}.webp`,
            Buffer.from(data.split(",")[1], "base64"),
          );
        }
        await page.emulateMedia({ colorScheme: "light" });
        await dialog
          .getByRole("button", { name: "Return to study", exact: true })
          .click();
        await dialog.waitFor({ state: "hidden" });
        console.log(`3d ${name}`);
      }
    }
  } finally {
    await page.close();
  }
}

// A complex map's thumbnail: its source and image planes side by side, each
// in its own 1000 × 760 frame of a 2000 × 760 picture, with a quiet divider
// between them and no text.
function loomPair(source, image) {
  const plane = (svg, x) => {
    const inner = svg.match(
      /^<svg[^>]*viewBox="0 0 1000 760"[^>]*>(.*)<\/svg>$/s,
    );
    if (!inner) throw new Error("A loom pane is not a 1000 × 760 drawing.");
    return `<svg${x ? ` x="${x}"` : ""} width="1000" height="760" viewBox="0 0 1000 760">${inner[1].replace('<rect width="1000" height="760" class="f-bg"/>', "")}</svg>`;
  };
  return `<svg viewBox="0 0 2000 760" aria-hidden="true" focusable="false"><rect width="2000" height="760" class="f-bg"/>${plane(source, 0)}${plane(image, 1000)}<path d="M1000 60V700" stroke-width="3" class="s-axis"/></svg>`;
}

// Runs in the page: a lean, theme-free copy of the plot, or of the drawing
// the selector names. The thumbnail's own viewport clips it.
async function planarThumbnail({ name, stroke, roles, selector = "#artwork" }) {
  const art = document.querySelector(selector).cloneNode(true);
  // A loom pane's invisible selection targets and clip are not drawing.
  for (const e of art.querySelectorAll("[data-hit-member], defs")) e.remove();
  // A garden circle under a unit across is under a quarter of a thumbnail
  // pixel: leave it out rather than draw a dot.
  for (const e of art.querySelectorAll("circle[data-circle]"))
    if (+e.getAttribute("r") < 1) e.remove();
  // A lace arc under four units across is under a thumbnail pixel, as the
  // outer rings' are by the thousand: leave it out likewise. A loop motif's
  // copy is one subpath of many short arcs, kept or left out whole by the
  // diagonal of its ends' extent, and drawn through its arcs' ends: each
  // arc spans a few units, so the polyline differs by under a tenth of a
  // thumbnail pixel before it is simplified below. (Other drawings' paths,
  // such as contour levels, carry data-level too.)
  const lace = selector === "#lace-artwork";
  for (const e of lace ? art.querySelectorAll("path[data-level]") : []) {
    const kept = [];
    for (const run of e.getAttribute("d").match(/M[^M]*/g) ?? []) {
      const ends = [
        ...run.matchAll(
          /(?:^M|A-?[\d.]+ -?[\d.]+ 0 0 [01] |L)(-?[\d.]+) (-?[\d.]+)/g,
        ),
      ].map((m) => [+m[1], +m[2]]);
      const xs = ends.map((v) => v[0]),
        ys = ends.map((v) => v[1]);
      if (ends.length === 2) {
        if (Math.hypot(xs[1] - xs[0], ys[1] - ys[0]) >= 4) kept.push(run);
      } else if (
        Math.hypot(
          Math.max(...xs) - Math.min(...xs),
          Math.max(...ys) - Math.min(...ys),
        ) >= 4
      )
        kept.push(
          ends.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join(""),
        );
    }
    if (kept.length) e.setAttribute("d", kept.join(""));
    else e.remove();
  }
  // A three-body trail drawn to its history's end covers the faint whole
  // path beneath it: leave that out rather than draw a long one twice.
  for (const e of art.querySelectorAll("path[data-role=ghost]"))
    if (
      [...art.querySelectorAll("path[data-role=trail]")].some(
        (t) => t.getAttribute("d") === e.getAttribute("d"),
      )
    )
      e.remove();
  const round = (v) => {
    const n = Math.round(+v);
    return Object.is(n, -0) ? "0" : String(n);
  };
  const fine = (v) => String(Math.round(+v * 100) / 100);
  const numbers = /-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;
  // Each polyline simplified (Douglas–Peucker) to within 0.6 units, about a
  // seventh of a thumbnail pixel, then rounded to whole units.
  const simplify = (points, from, to, keep) => {
    const [ax, ay] = points[from];
    const [bx, by] = points[to];
    const length = Math.hypot(bx - ax, by - ay);
    let far = 0;
    let index = -1;
    for (let i = from + 1; i < to; i++) {
      const [px, py] = points[i];
      const d = length
        ? Math.abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / length
        : Math.hypot(px - ax, py - ay);
      if (d > far) [far, index] = [d, i];
    }
    if (far > 0.6) {
      simplify(points, from, index, keep);
      keep.add(index);
      simplify(points, index, to, keep);
    }
  };
  // A long three-body path, cubics alone, goes over itself hundreds of
  // times: each cubic that touches only places the path has been, in cells
  // half a thumbnail pixel across, is left out.
  const inkedOnce = (d) => {
    const values = (d.match(numbers) ?? []).map(Number);
    const been = new Set();
    let [x, y] = values;
    let out = `M${round(x)} ${round(y)}`;
    let gap = false;
    for (let i = 2; i + 5 < values.length; i += 6) {
      const c = values.slice(i, i + 6);
      const steps = Math.ceil(
        Math.hypot(c[0] - x, c[1] - y) +
          Math.hypot(c[2] - c[0], c[3] - c[1]) +
          Math.hypot(c[4] - c[2], c[5] - c[3]),
      );
      let fresh = false;
      for (let k = 0; k <= steps; k++) {
        const s = k / Math.max(1, steps);
        const r = 1 - s;
        const at = (q, from) =>
          r ** 3 * from +
          3 * r * r * s * c[q] +
          3 * r * s * s * c[q + 2] +
          s ** 3 * c[q + 4];
        const cell = `${Math.floor(at(0, x) / 2)} ${Math.floor(at(1, y) / 2)}`;
        if (!been.has(cell)) fresh = true;
        been.add(cell);
      }
      if (fresh) {
        if (gap) out += `M${round(x)} ${round(y)}`;
        out += `C${c.map(round).join(" ")}`;
      }
      gap = !fresh;
      [x, y] = [c[4], c[5]];
    }
    return out;
  };
  const path = (d) => {
    if (/^M[^MC]*C[^MA-BD-Za-df-z]*$/.test(d)) return inkedOnce(d);
    if (/[^ML\d\s,.eE+-]/.test(d)) return d.replace(numbers, round);
    return (d.match(/M[^M]*/g) ?? [])
      .map((run) => {
        const values = (run.match(numbers) ?? []).map(Number);
        const points = [];
        for (let i = 0; i + 1 < values.length; i += 2)
          points.push([values[i], values[i + 1]]);
        const keep = new Set([0, points.length - 1]);
        if (points.length > 2) simplify(points, 0, points.length - 1, keep);
        return [...keep]
          .sort((a, b) => a - b)
          .map(
            (i, k) =>
              `${k ? (k === 1 ? "L" : " ") : "M"}${round(points[i][0])} ${round(points[i][1])}`,
          )
          .join("");
      })
      .join("");
  };
  for (const e of art.querySelectorAll("title, desc")) e.remove();
  for (const e of [art, ...art.querySelectorAll("*")]) {
    for (const { name: attr, value } of [...e.attributes]) {
      if (
        /^(id|style|role|class|tabindex|width|height|clip-path|data-.*|aria-.*)$/.test(
          attr,
        ) &&
        !(e !== art && /^(width|height)$/.test(attr))
      )
        e.removeAttribute(attr);
      else if (attr === "stroke" || attr === "fill") {
        const role = roles[value.toLowerCase()];
        if (role) {
          e.removeAttribute(attr);
          e.classList.add(`${attr[0]}-${role}`);
        }
      } else if (attr === "stroke-width")
        e.setAttribute(attr, fine(+value * stroke));
      else if (attr === "d") e.setAttribute(attr, path(value));
      else if (attr === "points")
        e.setAttribute(attr, value.replace(numbers, round));
      else if (/^(x|y|x1|y1|x2|y2|cx|cy|r|rx|ry|width|height)$/.test(attr))
        e.setAttribute(attr, round(value));
      else if (/^(opacity|stroke-opacity|fill-opacity)$/.test(attr))
        e.setAttribute(attr, fine(value));
    }
  }
  // An iterated map's density becomes a mask over the base color, at the
  // thumbnail's resolution rather than one pixel per cell.
  for (const image of art.querySelectorAll("image")) {
    const source = new Image();
    source.src = image.getAttribute("href");
    await source.decode();
    const w = Math.max(1, Math.round(+image.getAttribute("width") * 0.4));
    const h = Math.max(1, Math.round(+image.getAttribute("height") * 0.4));
    const canvas = Object.assign(document.createElement("canvas"), {
      width: w,
      height: h,
    });
    const context = canvas.getContext("2d");
    context.drawImage(source, 0, 0, w, h);
    const pixels = context.getImageData(0, 0, w, h);
    for (let k = 0; k < pixels.data.length; k += 4)
      pixels.data.fill(255, k, k + 3);
    context.putImageData(pixels, 0, 0);
    const ns = "http://www.w3.org/2000/svg";
    const mask = document.createElementNS(ns, "mask");
    mask.id = `density-${name}`;
    const copy = document.createElementNS(ns, "image");
    const rect = document.createElementNS(ns, "rect");
    for (const attr of ["x", "y", "width", "height"]) {
      copy.setAttribute(attr, image.getAttribute(attr));
      rect.setAttribute(attr, image.getAttribute(attr));
    }
    copy.setAttribute("preserveAspectRatio", "none");
    copy.setAttribute("href", canvas.toDataURL("image/png"));
    mask.append(copy);
    rect.setAttribute("class", "f-base");
    rect.setAttribute("mask", `url(#${mask.id})`);
    image.replaceWith(mask, rect);
  }
  art.setAttribute("aria-hidden", "true");
  art.setAttribute("focusable", "false");
  art.removeAttribute("xmlns");
  // Groups left with no attributes add nothing.
  for (const g of art.querySelectorAll("g"))
    if (!g.attributes.length) g.replaceWith(...g.childNodes);
  return new XMLSerializer()
    .serializeToString(art)
    .replace(/ xmlns="[^"]*"/g, "")
    .replace(/>\s+</g, "><");
}

// Runs in the page: the Mandelbrot and Julia planes side by side, each in
// its own 480 × 365 frame of a 968 × 365 picture, with a quiet gap.
function escapeThumbnail() {
  const [w, h, gap] = [480, 365, 8];
  const canvas = Object.assign(document.createElement("canvas"), {
    width: 2 * w + gap,
    height: h,
  });
  const context = canvas.getContext("2d");
  context.imageSmoothingQuality = "high";
  ["parameter", "dynamical"].forEach((plane, k) => {
    const source = document.querySelector(`[data-pane="${plane}"] canvas`);
    context.drawImage(source, k * (w + gap), 0, w, h);
  });
  return canvas.toDataURL("image/webp", 0.8);
}

// Runs in the page: a loom's two panels, whole, side by side in the order they hang.
function pairThumbnail() {
  const [w, h, gap] = [480, 365, 8];
  const canvas = Object.assign(document.createElement("canvas"), {
    width: 2 * w + gap,
    height: h,
  });
  const context = canvas.getContext("2d");
  context.imageSmoothingQuality = "high";
  ["relief-artwork", "relief-artwork-2"].forEach((id, k) => {
    const source = document.getElementById(id);
    // The drawing's own ground, from its corner, beside the square it fills.
    context.drawImage(source, 0, 0, 1, 1, k * (w + gap), 0, w, h);
    context.drawImage(source, k * (w + gap) + (w - h) / 2, 0, h, h);
  });
  return canvas.toDataURL("image/webp", 0.82);
}

// Runs in the page: the Newton basins' plane in a 480 × 365 frame.
function newtonThumbnail() {
  const canvas = Object.assign(document.createElement("canvas"), {
    width: 480,
    height: 365,
  });
  const context = canvas.getContext("2d");
  context.imageSmoothingQuality = "high";
  context.drawImage(
    document.querySelector('[data-pane="newton"] canvas'),
    0,
    0,
    480,
    365,
  );
  return canvas.toDataURL("image/webp", 0.8);
}

// Runs in the page: a 3D canvas (the notebook's, or the one named),
// cropped to the gallery's frame.
function spatialThumbnail({ id = "spatial-artwork" } = {}) {
  const source = document.getElementById(id);
  const [w, h] = [480, Math.round((480 * 760) / 1000)];
  const scale = Math.max(w / source.width, h / source.height);
  const canvas = Object.assign(document.createElement("canvas"), {
    width: w,
    height: h,
  });
  const context = canvas.getContext("2d");
  context.imageSmoothingQuality = "high";
  const [sw, sh] = [w / scale, h / scale];
  context.drawImage(
    source,
    (source.width - sw) / 2,
    (source.height - sh) / 2,
    sw,
    sh,
    0,
    0,
    w,
    h,
  );
  return canvas.toDataURL("image/webp", 0.82);
}

async function tesseractThumbnail() {
  const drawn = document.getElementById("tesseract-artwork");
  // A quaternion slice's shell is a WebGL canvas framed as the SVG page
  // would be: its middle, at the card's proportions.
  if (drawn instanceof HTMLCanvasElement) {
    const [w, h] = [480, 365];
    const scale = Math.max(w / drawn.width, h / drawn.height);
    const canvas = Object.assign(document.createElement("canvas"), {
      width: w,
      height: h,
    });
    const context = canvas.getContext("2d");
    context.imageSmoothingQuality = "high";
    const [sw, sh] = [w / scale, h / scale];
    context.drawImage(
      drawn,
      (drawn.width - sw) / 2,
      (drawn.height - sh) / 2,
      sw,
      sh,
      0,
      0,
      w,
      h,
    );
    return canvas.toDataURL("image/webp", 0.88);
  }
  const svg = drawn.cloneNode(true);
  // A paired study's thumbnail shows its result's own panel, which has
  // the card's proportions.
  const panel = svg.querySelector("svg[data-primary-panel]");
  if (panel)
    svg.setAttribute(
      "viewBox",
      ["x", "y", "width", "height"].map((k) => panel.getAttribute(k)).join(" "),
    );
  svg.setAttribute("width", "480");
  svg.setAttribute("height", "365");
  const canvas = Object.assign(document.createElement("canvas"), {
    width: 480,
    height: 365,
  });
  const url = URL.createObjectURL(
    new Blob([new XMLSerializer().serializeToString(svg)], {
      type: "image/svg+xml",
    }),
  );
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    canvas.getContext("2d").drawImage(image, 0, 0);
    return canvas.toDataURL("image/webp", 0.88);
  } finally {
    URL.revokeObjectURL(url);
  }
}
