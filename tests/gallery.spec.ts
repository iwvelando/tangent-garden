import { readdirSync, readFileSync } from "node:fs";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { choosePreset, examplesButton } from "./helpers";
import { gallery, heading, journeyTitles, settled } from "./gallery-helpers";
import { presets } from "../web/presets";
import { spatialPresets } from "../web/spatial/presets";
import { tesseractPresets } from "../web/tesseract/presets";
import { waitForThumbnail } from "../scripts/thumbnail-readiness.mjs";

test("thumbnail readiness reports the card, busy state and both fingerprints", async ({
  page,
}) => {
  await page.setContent(
    '<div class="spatial-stage" aria-busy="true" data-config="{}"></div>',
  );
  const example = { exampleSlug: "sample-surface", fingerprint: "5465b825" };
  // Even a matching fingerprint cannot make unfinished geometry ready.
  await expect(waitForThumbnail(page, "3d", example, 250)).rejects.toThrow(
    /sample-surface.*aria-busy=true.*expected=5465b825.*observed=5465b825/,
  );
  await page.locator(".spatial-stage").evaluate((stage) => {
    stage.setAttribute("aria-busy", "false");
  });
  await expect(
    waitForThumbnail(page, "3d", { ...example, fingerprint: "00000000" }, 250),
  ).rejects.toThrow(
    /sample-surface.*aria-busy=false.*expected=00000000.*observed=5465b825/,
  );
  await expect(
    waitForThumbnail(page, "3d", { exampleSlug: example.exampleSlug }, 250),
  ).rejects.toThrow(/sample-surface.*expected=undefined/);
  await waitForThumbnail(page, "3d", example, 1000);
});

for (const dimension of ["2d", "3d", "4d"] as const)
  test(`all journeys are available from the ${dimension} gallery`, async ({
    page,
  }) => {
    await page.goto(dimension === "2d" ? "/" : `/?study=${dimension}`);
    await settled(page);
    await examplesButton(page).click();
    for (const title of journeyTitles)
      await expect(
        gallery(page).getByRole("button", { name: title, exact: true }),
      ).toBeVisible();
    await gallery(page)
      .getByRole("button", { name: journeyTitles[2], exact: true })
      .click();
    const preview = page.getByRole("dialog", {
      name: journeyTitles[2],
      exact: true,
    });
    for (const title of [
      "Clifford attractor",
      "De Jong attractor",
      "Lorenz's two wings",
    ]) {
      await expect(preview.locator(".journey-art")).toHaveAttribute(
        "aria-busy",
        "false",
      );
      await expect(
        preview.getByRole("heading", { name: title, exact: true }),
      ).toBeVisible();
      await expect(
        preview.getByRole("button", { name: "Pause", exact: true }),
      ).toHaveCount(0);
      await expect(preview.locator("svg text")).toHaveCount(0);
      expect(
        await page.evaluate(() => {
          const ids = [...document.querySelectorAll("[id]")].map((e) => e.id);
          return ids.filter((id, i) => ids.indexOf(id) !== i);
        }),
      ).toEqual([]);
      if (title !== "Lorenz's two wings")
        await preview
          .getByRole("button", { name: "Next step", exact: true })
          .click();
    }
    // Transient preview steps do not navigate away from the original notebook.
    expect(new URL(page.url()).searchParams.get("study")).toBe(
      dimension === "2d" ? null : dimension,
    );
    await page.keyboard.press("Escape");
    await expect(preview).toBeHidden();
    await expect(examplesButton(page)).toBeFocused();
    await settled(page);
  });

// However many journeys there are, they share one scrolling row beside the
// family filters, so the section never grows a misaligned wrap.
const fade = 32;
for (const [width, height] of [
  [360, 844],
  [390, 844],
  [844, 390],
  [1440, 844],
])
  test(`journeys share one scrolling row at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await settled(page);
    await examplesButton(page).click();
    const row = gallery(page).getByRole("group", {
      name: "Try a guided journey",
    });
    const track = row.locator(".gallery-journey-list");
    const buttons = row.getByRole("button");
    await expect(buttons).toHaveText(journeyTitles);
    const boxes = await buttons.evaluateAll((all) =>
      all.map((b) => b.getBoundingClientRect().toJSON()),
    );
    for (const box of boxes) expect(box.top).toBe(boxes[0].top);
    // The reassurance stays in view, outside the scrolling row, however
    // many journeys there are, and describes the group to assistive
    // technology. A phone held upright sets it beside the kicker; a wider
    // screen stacks the two, so the row runs on to the panel's edge.
    const note = row.getByText("Previewing keeps your work", {
      exact: true,
    });
    await expect(note).toBeInViewport({ ratio: 1 });
    await expect(row).toHaveAccessibleDescription("Previewing keeps your work");
    const kicker = (await row
      .getByText("Try a guided journey", { exact: true })
      .boundingBox())!;
    const said = (await note.boundingBox())!;
    const list = (await track.boundingBox())!;
    if (width > 700) {
      expect(said.y).toBeGreaterThanOrEqual(kicker.y + kicker.height);
      expect(Math.abs(said.x - kicker.x)).toBeLessThan(1);
      expect(said.y + said.height).toBeLessThanOrEqual(
        boxes[0].y + boxes[0].height + 1,
      );
      expect(list.x).toBeGreaterThan(
        Math.max(kicker.x + kicker.width, said.x + said.width),
      );
      const panel = await gallery(page)
        .locator(".gallery-body")
        .evaluate((b) => {
          const r = b.getBoundingClientRect();
          return r.left + b.clientLeft + b.clientWidth;
        });
      expect(Math.abs(list.x + list.width - panel)).toBeLessThan(1);
    } else if (width >= 390) {
      // Beside each other, the two texts share a baseline: an empty inline
      // block's bottom edge sits on its line's baseline.
      const baseline = (text: string) =>
        row.getByText(text, { exact: true }).evaluate((e) => {
          const mark = document.createElement("span");
          mark.style.display = "inline-block";
          e.append(mark);
          const y = mark.getBoundingClientRect().bottom;
          mark.remove();
          return y;
        });
      expect(
        Math.abs(
          (await baseline("Try a guided journey")) -
            (await baseline("Previewing keeps your work")),
        ),
      ).toBeLessThan(0.5);
    }
    // At most the kicker line, a wrapped note on the narrowest phones, and
    // a single row of buttons.
    const section = (await row.boundingBox())!;
    expect(section.height).toBeLessThan(
      boxes[0].height + (width < 390 ? 70 : 50),
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    // Only an end with more to scroll to fades, and a scroll settles at a
    // journey's start rather than partway through one.
    const edges = () =>
      track.evaluate((t) => ({
        start: t.hasAttribute("data-more-start"),
        end: t.hasAttribute("data-more-end"),
        mask: getComputedStyle(t).maskImage,
        overflow: t.scrollWidth > t.clientWidth,
      }));
    const rest = await edges();
    expect(rest.start).toBe(false);
    expect(rest.end).toBe(rest.overflow);
    expect(rest.mask === "none").toBe(!rest.overflow);
    if (rest.overflow) {
      await track.evaluate((t) => {
        const b = t.children[1] as HTMLElement;
        t.scrollTo({ left: b.offsetLeft - t.offsetLeft + b.offsetWidth / 3 });
      });
      await expect
        .poll(() =>
          track.evaluate((t, fade) => {
            const left = t.getBoundingClientRect().left;
            const max = t.scrollWidth - t.clientWidth;
            return (
              Math.abs(t.scrollLeft - max) < 1 ||
              [...t.children].some(
                (b) =>
                  Math.abs(b.getBoundingClientRect().left - left - fade) < 1.5,
              )
            );
          }, fade),
        )
        .toBe(true);
      // Scroll events, which mark the ends, arrive on the next frame.
      await expect.poll(async () => (await edges()).start).toBe(true);
    }
    // Keyboard focus brings an offscreen journey fully into the row's view,
    // clear of the fades, with room for its focus ring.
    const last = buttons.last();
    await buttons.first().focus();
    for (let i = 1; i < journeyTitles.length; i++)
      await page.keyboard.press("Tab");
    await expect(last).toBeFocused();
    await expect(last).toBeInViewport({ ratio: 1 });
    await expect(note).toBeInViewport({ ratio: 1 });
    await expect.poll(async () => (await edges()).end).toBe(false);
    const clear = await last.evaluate((b, fade) => {
      const t = b.parentElement!;
      const ring = b.getBoundingClientRect();
      const box = t.getBoundingClientRect();
      const start = t.hasAttribute("data-more-start") ? fade : 0;
      const end = t.hasAttribute("data-more-end") ? fade : 0;
      return (
        ring.left - 5 >= box.left + start &&
        ring.right + 5 <= box.right - end &&
        ring.top - 5 >= box.top &&
        ring.bottom + 5 <= box.bottom
      );
    }, fade);
    expect(clear).toBe(true);
    await last.click();
    await expect(
      page.getByRole("dialog", { name: journeyTitles.at(-1), exact: true }),
    ).toBeVisible();
  });

// The elements a thumbnail drawing draws with: every SVG thumbnail opens
// with a background rectangle (`f-bg`), which alone shows nothing.
const marks =
  "path, line, polyline, polygon, circle, ellipse, image, rect:not(.f-bg)";

// The cards whose picture is missing or unreadable: an image that does not
// decode or has no width, or an inline drawing with no mark of any extent
// beyond its background. A thumbnail is "ready" once a file of its name and fingerprint
// exists, which says nothing about its contents (#909).
function unreadable(cards: Locator) {
  return cards.evaluateAll(
    (all, marks) =>
      Promise.all(
        all.map(async (card) => {
          const slug = card.getAttribute("data-example-slug");
          const img = card.querySelector<HTMLImageElement>(
            ".example-thumb > img",
          );
          if (img) {
            try {
              await img.decode();
            } catch {
              return `${slug}: its image does not decode`;
            }
            return img.naturalWidth > 0 ? null : `${slug}: its image is empty`;
          }
          const svg = card.querySelector(".example-thumb-art > svg");
          if (!svg) return `${slug}: no picture`;
          // A mark draws something when it has extent: a line has width or
          // height, and an empty path has neither. Marks that only define
          // a clip, mask or pattern draw nothing themselves.
          const drawn = [
            ...svg.querySelectorAll<SVGGraphicsElement>(marks),
          ].some((mark) => {
            if (mark.closest("defs, clipPath, mask, pattern, marker, symbol"))
              return false;
            const box = mark.getBBox();
            return box.width > 0 || box.height > 0;
          });
          return drawn
            ? null
            : `${slug}: its drawing shows only its background`;
        }),
      ).then((found) => found.filter((f) => f !== null)),
    marks,
  );
}

// The SVG files that are not a whole drawing: XML that does not parse, a
// drawing with nothing but its background, or an embedded picture that does
// not decode. The gallery's inline drawing cannot show a truncated file,
// since the HTML parser closes whatever the file leaves open.
async function unfinished(page: Page, dir: string) {
  const files = readdirSync(`web/examples/${dir}`)
    .filter((file) => file.endsWith(".svg"))
    .map((file) => [file, readFileSync(`web/examples/${dir}/${file}`, "utf8")]);
  return page.evaluate(
    ([files, marks]) =>
      Promise.all(
        files.map(async ([file, text]) => {
          const svg = new DOMParser().parseFromString(text, "image/svg+xml");
          if (svg.querySelector("parsererror"))
            return `${file}: does not parse`;
          if (svg.documentElement.localName !== "svg")
            return `${file}: is not an SVG`;
          if (!svg.querySelector(marks))
            return `${file}: shows only its background`;
          for (const image of svg.querySelectorAll("image")) {
            const picture = new Image();
            picture.src = image.getAttribute("href") ?? "";
            try {
              await picture.decode();
            } catch {
              return `${file}: its embedded picture does not decode`;
            }
          }
          return null;
        }),
      ).then((found) => found.filter((f) => f !== null)),
    [files, marks] as const,
  );
}

// The pictures cut short: a WebP whose RIFF header gives another length, or
// a PNG embedded in an SVG that does not end with its IEND chunk. Chromium
// draws what a truncated image holds, so one cut in half still decodes.
const iend = Buffer.from("0000000049454e44ae426082", "hex");
function truncated(dir: string) {
  const found: string[] = [];
  for (const file of readdirSync(`web/examples/${dir}`).sort()) {
    const bytes = readFileSync(`web/examples/${dir}/${file}`);
    if (
      file.endsWith(".webp") &&
      (bytes.toString("latin1", 0, 4) !== "RIFF" ||
        bytes.toString("latin1", 8, 12) !== "WEBP" ||
        bytes.readUInt32LE(4) !== bytes.length - 8)
    )
      found.push(file);
    if (file.endsWith(".svg"))
      for (const [, data] of bytes
        .toString("utf8")
        .matchAll(/href="data:image\/png;base64,([^"]*)"/g))
        if (!Buffer.from(data, "base64").subarray(-12).equals(iend))
          found.push(`${file}: its embedded PNG`);
  }
  return found;
}

// A notebook's thumbnails are its directory under web/examples: for each
// example the gallery lists, one SVG or a WebP for each theme. A stray file
// is a picture no card shows, and a slug with both kinds shows whichever its
// notebook's loader prefers, which the generator never leaves. Finder's
// .DS_Store, which Git ignores, is the one file passed over.
function thumbnailFiles(dir: string, slugs: string[]) {
  const listed = new Set(slugs);
  const owned = new Map<string, string[]>();
  const stray: string[] = [];
  for (const file of readdirSync(`web/examples/${dir}`).sort()) {
    if (file === ".DS_Store") continue;
    const slug = /^(.+?)(?:\.svg|-light\.webp|-dark\.webp)$/.exec(file)?.[1];
    if (slug === undefined || !listed.has(slug)) stray.push(file);
    else owned.set(slug, [...(owned.get(slug) ?? []), file]);
  }
  const mixed = slugs
    .map((slug) => [slug, (owned.get(slug) ?? []).join(" ")])
    .filter(
      ([slug, files]) =>
        files !== `${slug}.svg` &&
        files !== `${slug}-dark.webp ${slug}-light.webp`,
    )
    .map(([slug, files]) => `${slug}: ${files || "no file"}`);
  return { stray, mixed };
}

for (const [path, dir, curves, count, titles] of [
  ["/", "2d", 88, 174, presets.map((p) => p.title)],
  ["/?study=3d", "3d", 171, 187, spatialPresets.map((p) => p.name)],
  ["/?study=4d", "4d", 45, 45, tesseractPresets.map((p) => p.name)],
] as const)
  test(`the ${dir.toUpperCase()} gallery shows every example with a current thumbnail`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(path);
    const button = examplesButton(page);
    await expect(button).toHaveAttribute("aria-haspopup", "dialog");
    await button.click();
    const dialog = gallery(page);
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("searchbox", { name: "Search examples" }),
    ).toBeFocused();
    await expect(dialog.locator("[data-example]")).toHaveCount(curves);
    // Each curve card is named for the example its number opens: in its
    // visible title, its accessible name and the title the tests read. The
    // walks choose an example by that number, so a card that showed another
    // example's name and picture would pass them (#873).
    const named = await dialog.locator("[data-example]").evaluateAll((all) =>
      all
        .map((card) => ({
          n: Number(card.getAttribute("data-example")),
          shown: card.querySelector(".example-card-title")?.textContent,
          label: card.getAttribute("aria-label"),
          data: card.getAttribute("data-example-title"),
        }))
        .sort((a, b) => a.n - b.n),
    );
    expect(
      named.map((c) => c.n),
      "curve card numbers",
    ).toEqual(titles.map((_, i) => i));
    for (const key of ["shown", "label", "data"] as const)
      expect(
        named.map((c) => c[key]),
        `each card's ${key} title, by the example it opens`,
      ).toEqual(titles);
    await expect(
      dialog.locator('[data-example][aria-current="true"]'),
    ).toHaveAttribute("data-example", "0");
    // Every card, a curve example or one that opens over the study, shows
    // a thumbnail rendered from its current definition.
    const cards = dialog.locator("[data-example-slug]");
    await expect(cards).toHaveCount(count);
    for (const card of await cards.all()) {
      await card.scrollIntoViewIfNeeded();
      await expect(
        card.locator(".example-thumb"),
        (await card.getAttribute("data-example-title")) ?? "",
      ).toHaveAttribute("data-state", "ready");
    }
    // Each picture decodes, in both themes: a card shows one theme's file
    // at a time, and keeps its thumbnail once loaded.
    expect(await unreadable(cards), "light theme").toEqual([]);
    const images = dialog.locator(".example-thumb > img");
    const light = await images.evaluateAll((all) =>
      all.map((img) => img.getAttribute("src")),
    );
    await page.emulateMedia({ colorScheme: "dark" });
    await expect
      .poll(
        () =>
          images.evaluateAll(
            (all, light) =>
              all.filter((img) => light.includes(img.getAttribute("src")))
                .length,
            light,
          ),
        { message: "images still showing their light-theme file" },
      )
      .toBe(0);
    expect(await unreadable(cards), "dark theme").toEqual([]);
    // The notebook's files are exactly the listed examples' pictures, and
    // the manifest records exactly those examples.
    const slugs = await cards.evaluateAll((all) =>
      all.map((card) => card.getAttribute("data-example-slug")!),
    );
    expect(new Set(slugs).size, "examples sharing a slug").toBe(count);
    const { stray, mixed } = thumbnailFiles(dir, slugs);
    expect(stray, "files no listed example owns").toEqual([]);
    expect(mixed, "examples without exactly one SVG or WebP pair").toEqual([]);
    expect(await unfinished(page, dir), "SVG files").toEqual([]);
    expect(truncated(dir), "pictures cut short").toEqual([]);
    const manifest = JSON.parse(
      readFileSync("web/examples/thumbnails.json", "utf8"),
    ) as Record<string, Record<string, string>>;
    expect(Object.keys(manifest[dir]).sort(), "manifest entries").toEqual(
      [...slugs].sort(),
    );
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(button).toBeFocused();
  });

test("choosing a card loads its example and closes the gallery", async ({
  page,
}) => {
  await page.goto("/");
  await settled(page);
  const before = await heading(page).locator(".eyebrow").innerText();
  await choosePreset(page, { label: "Chords & a cardioid" });
  await settled(page);
  await expect(page.locator(".example-current")).toHaveText(
    "Chords & a cardioid",
  );
  await expect(heading(page).locator(".eyebrow")).not.toHaveText(before);
  await expect(examplesButton(page)).toBeFocused();
  await examplesButton(page).click();
  await expect(gallery(page).locator('[aria-current="true"]')).toHaveAttribute(
    "data-example-title",
    "Chords & a cardioid",
  );
});

test("dismissing the gallery keeps the current study", async ({ page }) => {
  await page.goto("/");
  await settled(page);
  await page
    .getByRole("textbox", { name: "x(t)", exact: true })
    .fill("3*cos(t)");
  await expect(page.locator(".example-current")).toHaveText("Custom study");
  await examplesButton(page).click();
  await expect(gallery(page).locator('[aria-current="true"]')).toHaveCount(0);
  await gallery(page).getByRole("button", { name: "Close" }).click();
  await expect(gallery(page)).toBeHidden();
  await expect(
    page.getByRole("textbox", { name: "x(t)", exact: true }),
  ).toHaveValue("3*cos(t)");
});

test("search and families narrow the gallery", async ({ page }) => {
  await page.goto("/");
  await examplesButton(page).click();
  const dialog = gallery(page);
  const cards = dialog.locator("[data-example]:visible");
  await dialog
    .getByRole("searchbox", { name: "Search examples" })
    .fill("ellipse");
  // Titles, captions, and families all match.
  for (const text of await cards.allTextContents())
    expect(text.toLowerCase()).toContain("ellipse");
  await expect(
    dialog.locator('[data-example-title="Ellipse & its evolute"]'),
  ).toBeVisible();
  await expect(
    dialog.locator('[data-example-title="Chords of four"]'),
  ).toBeHidden();
  await dialog.getByRole("searchbox", { name: "Search examples" }).fill("zzzz");
  await expect(cards).toHaveCount(0);
  await expect(dialog.getByText("No examples match")).toBeVisible();
  await dialog.getByRole("searchbox", { name: "Search examples" }).fill("");
  const family = dialog
    .getByRole("group", { name: "Example family" })
    .getByRole("button", { name: /^Rolling/ });
  await family.click();
  await expect(family).toHaveAttribute("aria-pressed", "true");
  const titles = await cards.evaluateAll((c) =>
    c.map((e) => (e as HTMLElement).dataset.exampleTitle!),
  );
  expect(titles.length).toBeGreaterThan(2);
  expect(titles).toContain("Flower & a rolling circle");
  expect(titles).not.toContain("Ellipse & its evolute");
  // Enter in the search box takes the first match.
  await dialog
    .getByRole("searchbox", { name: "Search examples" })
    .fill("flower");
  await dialog
    .getByRole("searchbox", { name: "Search examples" })
    .press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page.locator(".example-current")).toHaveText(
    "Flower & a rolling circle",
  );
});

test("arrow keys move between cards", async ({ page }) => {
  await page.goto("/");
  await examplesButton(page).click();
  const dialog = gallery(page);
  // Reading order, which groups examples by family.
  const cards = dialog.locator("[data-example]");
  await cards.nth(0).focus();
  await page.keyboard.press("ArrowRight");
  await expect(cards.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(cards.nth(0)).toBeFocused();
  // Down lands in the next row, below.
  const top = (await cards.nth(0).boundingBox())!.y;
  await page.keyboard.press("ArrowDown");
  const below = page.locator("[data-example]:focus");
  expect((await below.boundingBox())!.y).toBeGreaterThan(top);
  // End reaches the last card of all, recursive geometry's ancestry in 2D.
  await page.keyboard.press("End");
  await expect(dialog.locator(".example-card:visible").last()).toBeFocused();
  await expect(page.locator(".example-card:focus")).toHaveAttribute(
    "data-recursive-example",
    "3",
  );
});

for (const path of ["/", "/?study=3d"])
  test(`previous and next step through the ${path === "/" ? "2D" : path.endsWith("4d") ? "4D" : "3D"} examples`, async ({
    page,
  }) => {
    await page.goto(path);
    const titles = await page.locator(".example-current").innerText();
    await page.getByRole("button", { name: "Next example" }).click();
    await expect(page.locator(".example-current")).not.toHaveText(titles);
    await page.getByRole("button", { name: "Previous example" }).click();
    await expect(page.locator(".example-current")).toHaveText(titles);
    // Wraps around at the start.
    await page.getByRole("button", { name: "Previous example" }).click();
    await examplesButton(page).click();
    // Cards are grouped by family, so find the last preset by index.
    const cards = gallery(page).locator("[data-example]");
    await expect(
      gallery(page).locator(`[data-example="${(await cards.count()) - 1}"]`),
    ).toHaveAttribute("aria-current", "true");
  });

// However many families a notebook has, a phone keeps them to one row that
// scrolls sideways, upright or on its side, so the pictures keep the
// screen; the row itself never widens the dialog.
for (const [width, height] of [
  [390, 844],
  [844, 390],
] as const)
  test(`the gallery's families stay one scrolling row on a ${width} × ${height} phone`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/?study=3d");
    await examplesButton(page).click();
    const row = gallery(page).locator(".gallery-families");
    await expect(row).toBeVisible();
    const tops = await row
      .getByRole("button")
      .evaluateAll((buttons) =>
        buttons.map((b) => Math.round(b.getBoundingClientRect().top)),
      );
    expect(tops.length).toBeGreaterThan(8);
    expect(new Set(tops).size).toBe(1);
    const [scroll, client] = await row.evaluate((r) => [
      r.scrollWidth,
      r.clientWidth,
    ]);
    expect(scroll).toBeGreaterThan(client);
    expect(
      await gallery(page).evaluate((d) => d.scrollWidth - d.clientWidth),
    ).toBeLessThanOrEqual(0);
    // The last family scrolls into reach, and the pictures fill most of
    // what the head leaves.
    const last = row.getByRole("button").last();
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    const grid = (await gallery(page)
      .locator(".gallery-grid-wrap")
      .boundingBox())!;
    expect(grid.height).toBeGreaterThan(height * 0.4);
  });

// A complex map's picture is the change it makes, so its thumbnail pairs the
// source plane with the image plane, twice as wide as other thumbnails. An
// animated preset may show another frame of its motion, named by its map
// parameter: its more striking end, or a frame between that tells it apart
// from a static example of the same map.
const thumbnailParameters: Record<string, string> = {
  "Circles folded into ellipses": "1",
  "A quintic rosette grown into a shell": "1",
  "A squared grid grown into a web": "0.55",
  "A strip curled into rings": "1",
  "Circles folded into a flower": "0.3",
};
test("complex-map thumbnails pair the source and image planes, twice as wide", async ({
  page,
}) => {
  await page.goto("/");
  await settled(page);
  await examplesButton(page).click();
  const section = gallery(page).getByRole("region", { name: "Complex maps" });
  const cards = section.locator("[data-loom-example]");
  await expect(cards).toHaveCount(20);
  const images: Record<string, string> = {};
  for (const card of await cards.all()) {
    const title = (await card.getAttribute("data-example-title"))!;
    await card.scrollIntoViewIfNeeded();
    const thumb = card.locator(".example-thumb");
    await expect(thumb).toHaveAttribute("data-state", "ready");
    const art = thumb.locator(".example-thumb-art > svg");
    await expect(art).toHaveAttribute("viewBox", "0 0 2000 760");
    await expect(art.locator("text")).toHaveCount(0);
    const panes = art.locator(":scope > svg");
    await expect(panes).toHaveCount(2);
    expect(
      await panes.evaluateAll((all) =>
        all.map((p) => [
          p.getAttribute("x") ?? "0",
          p.getAttribute("width"),
          p.getAttribute("viewBox"),
        ]),
      ),
      title,
    ).toEqual([
      ["0", "1000", "0 0 1000 760"],
      ["1000", "1000", "0 0 1000 760"],
    ]);
    // Each plane draws its own geometry: even the strip that opens on the
    // identity, whose two planes would be one picture at its start.
    const [source, image] = await panes.evaluateAll((all) =>
      all.map((p) => p.innerHTML),
    );
    expect(source, title).not.toBe(image);
    images[title] = image;
    expect(source.length, title).toBeGreaterThan(200);
    expect(image.length, title).toBeGreaterThan(200);
    const box = (await thumb.boundingBox())!;
    expect(Math.abs(box.width / box.height - 2000 / 760), title).toBeLessThan(
      0.02,
    );
    expect(await card.getAttribute("data-thumbnail-parameter"), title).toBe(
      thumbnailParameters[title] ?? null,
    );
  }
  // The web's growth is not drawn as the static web it ends on.
  expect(images["A squared grid grown into a web"]).not.toBe(
    images["A squared grid wrapped into a web"],
  );
});

// The wide cards tile their section evenly: one to a row on a phone held
// upright, two on its side and three on a desktop, never leaving a column
// empty or the page wider than the screen.
for (const [width, height, perRow] of [
  [1280, 800, 3],
  [390, 844, 1],
  [844, 390, 2],
] as const)
  test(`complex-map cards tile their section evenly at ${width} × ${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await settled(page);
    await examplesButton(page).click();
    await gallery(page)
      .locator(".gallery-families")
      .getByRole("button", { name: /^Complex maps/ })
      .click();
    const section = gallery(page).getByRole("region", {
      name: "Complex maps",
    });
    const grid = (await section.locator(".gallery-grid").boundingBox())!;
    const boxes = await section
      .locator("[data-loom-example]")
      .evaluateAll((all) => all.map((c) => c.getBoundingClientRect().toJSON()));
    expect(boxes).toHaveLength(20);
    const rows = new Map<number, DOMRect[]>();
    for (const b of boxes)
      rows.set(Math.round(b.top), [...(rows.get(Math.round(b.top)) ?? []), b]);
    const counts = [...rows.values()].map((r) => r.length);
    expect(
      counts.slice(0, -1).every((n) => n === perRow),
      `${counts}`,
    ).toBe(true);
    expect(counts.at(-1)).toBeLessThanOrEqual(perRow);
    // A full row reaches across the grid.
    const first = rows.values().next().value!;
    expect(first[0].left - grid.x).toBeLessThan(1);
    expect(grid.x + grid.width - first.at(-1)!.right).toBeLessThan(1);
    for (const b of boxes)
      expect(Math.abs(b.width - first[0].width)).toBeLessThan(1);
    expect(
      await gallery(page).evaluate((d) => d.scrollWidth - d.clientWidth),
    ).toBeLessThanOrEqual(0);
  });

for (const colorScheme of ["light", "dark"] as const)
  test(`the gallery fills a phone screen without sideways scrolling in ${colorScheme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme });
    await page.goto("/");
    await examplesButton(page).click();
    const box = (await gallery(page).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(
      await gallery(page).evaluate((d) => d.scrollWidth - d.clientWidth),
    ).toBeLessThanOrEqual(0);
    // Thumbnails take the theme's paper, not a fixed color.
    const card = gallery(page).locator('[data-example="0"] .example-thumb');
    await expect(card).toHaveAttribute("data-state", "ready");
    const [paper, thumb] = await card.evaluate((t) => [
      getComputedStyle(t.closest(".app")!).getPropertyValue("--paper").trim(),
      getComputedStyle(t).backgroundColor,
    ]);
    const probe = await page.evaluate((c) => {
      const d = document.createElement("div");
      d.style.color = c;
      document.body.append(d);
      const v = getComputedStyle(d).color;
      d.remove();
      return v;
    }, paper);
    expect(thumb).toBe(probe);
  });

test("planar thumbnail fingerprints include authored layer visibility", async ({
  page,
}) => {
  const p = presets.find((p) => p.title === "A lamp's lace")!;
  let hash = 0x811c9dc5;
  for (const c of JSON.stringify({
    config: p.config,
    family: p.family,
    layers: p.layers,
  }))
    hash = Math.imul(hash ^ c.codePointAt(0)!, 0x01000193) >>> 0;
  await page.goto("/");
  await examplesButton(page).click();
  await expect(
    gallery(page).getByRole("button", { name: "A lamp's lace", exact: true }),
  ).toHaveAttribute("data-fingerprint", hash.toString(16).padStart(8, "0"));
});

// Each picture is decorative: its button keeps its name, its geometry stays in
// its box, and its inks are the current scheme's.
async function expectIcons(buttons: Locator, names: (string | RegExp)[]) {
  await expect(buttons).toHaveText(names);
  for (const button of await buttons.all()) {
    const icon = button.locator("svg.icon");
    await expect(icon).toHaveAttribute("aria-hidden", "true");
    const fits = await icon.evaluate((svg) => {
      const box = (svg as unknown as SVGGraphicsElement).getBBox();
      return (
        box.width > 8 &&
        box.height > 6 &&
        box.x >= -0.5 &&
        box.y >= -0.5 &&
        box.x + box.width <= 24.5 &&
        box.y + box.height <= 24.5
      );
    });
    expect(fits, await button.textContent()).toBe(true);
  }
}

test("construction, entry and journey buttons carry scheme-colored pictures", async ({
  page,
}) => {
  await page.goto("/");
  await settled(page);
  await expectIcons(
    page.getByRole("group", { name: "Construction" }).getByRole("button"),
    [
      /evolute/i,
      /involute/i,
      /catacaustic/i,
      /diacaustic/i,
      /pedal/i,
      /offset/i,
      /rolling/i,
      /envelope/i,
      /inversion/i,
    ],
  );
  for (const name of [
    "Explore parameter atlas",
    "Draw a loop",
    "Open complex loom",
  ])
    await expect(
      page.getByRole("button", { name, exact: true }).locator("svg.icon"),
    ).toHaveCount(1);
  const tab = page
    .getByRole("group", { name: "Construction" })
    .getByRole("button", { name: "Catacaustic" });
  const inks = () =>
    tab.evaluate((b) => {
      const s = getComputedStyle(b);
      return {
        base: s.getPropertyValue("--base-ink"),
        drawn: getComputedStyle(b.querySelector("svg.icon .b")!).stroke,
      };
    });
  const before = await inks();
  await page.getByRole("button", { name: /color scheme/i }).click();
  await page.getByRole("menuitemradio").last().click();
  await expect.poll(async () => (await inks()).base).not.toBe(before.base);
  await expect.poll(async () => (await inks()).drawn).not.toBe(before.drawn);
  await page.keyboard.press("Escape");
  await examplesButton(page).click();
  await expectIcons(
    gallery(page)
      .getByRole("group", { name: "Try a guided journey" })
      .getByRole("button"),
    journeyTitles,
  );
});

test("the harmonic fit entry draws a knot and the chain that traces it", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await settled(page);
  const icon = page
    .getByRole("button", { name: "Fit into harmonic terms", exact: true })
    .locator("svg.icon");
  await expect(icon).toHaveAttribute("aria-hidden", "true");
  await expect(icon.locator(".b")).toHaveCount(1);
  await expect(icon.locator(".d")).toHaveCount(1);
  const fits = await icon.evaluate((svg) => {
    const box = (svg as unknown as SVGGraphicsElement).getBBox();
    return (
      box.width > 8 &&
      box.height > 6 &&
      box.x >= -0.5 &&
      box.y >= -0.5 &&
      box.x + box.width <= 24.5 &&
      box.y + box.height <= 24.5
    );
  });
  expect(fits).toBe(true);
  const inks = () =>
    icon.evaluate((svg) => {
      const s = getComputedStyle(svg);
      return [
        s.getPropertyValue("--base-ink"),
        getComputedStyle(svg.querySelector(".b")!).stroke,
      ];
    });
  const before = await inks();
  await page.getByRole("button", { name: /color scheme/i }).click();
  await page.getByRole("menuitemradio").last().click();
  await expect.poll(async () => (await inks())[0]).not.toBe(before[0]);
  await expect.poll(async () => (await inks())[1]).not.toBe(before[1]);
});

for (const notebook of ["3D", "4D"])
  test(`the ${notebook} atlas entry carries the same picture`, async ({
    page,
  }) => {
    await page.goto("/");
    await settled(page);
    await page
      .getByRole("radio", { name: `${notebook} studies`, exact: true })
      .click();
    await expect(
      page
        .getByRole("button", { name: "Explore parameter atlas", exact: true })
        .locator("svg.icon"),
    ).toHaveCount(1);
  });
