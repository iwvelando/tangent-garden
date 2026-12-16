import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { chooseColorScheme } from "./helpers";
import { decodePng } from "./png";
import { wireStudy } from "./study-link-wire";
import { decodedFrame, decodeVideo, probe } from "./video";
import { checkSplitWorkspace, splitSizes } from "./workspace-checks";

// The zoetrope (#735) through the real worker: entered from a three-body
// study and returned to it; the view through the slits against the flat
// pictures, forward, backward and through the wrap; the drum turned by hand;
// motions that do not loop; links; stills and a movie decoded on their own.
// The optics, the phases and the refusals are zoetrope/*_test.go's and
// engine/threebody/loop_test.go's.

const example = "A figure-eight in a slotted drum";
const drum = (page: Page) =>
  page.getByRole("dialog", { name: "A three-body zoetrope" });
const three = (page: Page) =>
  page.getByRole("dialog", { name: "Three bodies" });
const field = (d: Locator, name: string) => d.getByLabel(name, { exact: true });
const art = (d: Locator) => d.locator("#zoetrope-artwork");
const enter = (page: Page) =>
  three(page).getByRole("button", { name: "Open the zoetrope…" });
const shown = async (d: Locator) => {
  await expect(art(d)).toBeVisible();
  await expect(d.locator(".zoetrope-canvas")).toHaveAttribute(
    "aria-busy",
    "false",
  );
};
async function choose(page: Page, title: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page
    .locator(`[data-threebody-example][data-example-title="${title}"]`)
    .click();
}
async function open(page: Page) {
  await choose(page, example);
  const d = drum(page);
  await shown(d);
  return d;
}
const view = (d: Locator, name: string) => d.getByRole("radio", { name });
const turn = (d: Locator) =>
  d.getByRole("slider", { name: "Animation progress" });

type XY = { x: number; y: number };
// Teal, orange and violet inks' centers, weighted by how strongly each
// pixel shows one, between two columns; the orbit is a faint gray-green.
function centers(
  {
    data,
    width,
    height,
  }: { data: ArrayLike<number>; width: number; height: number },
  stride: 3 | 4,
  from = 0.36,
  to = 0.64,
) {
  const sums = [0, 1, 2].map(() => [0, 0, 0]);
  for (let y = 0; y < height; y++)
    for (let x = Math.ceil(width * from); x < width * to; x++) {
      const i = stride * (y * width + x),
        [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      const w = [g - r - 22, r - b - 22, b - g - 22];
      const k = w.indexOf(Math.max(...w));
      if (w[k] <= 0) continue;
      sums[k][0] += w[k];
      sums[k][1] += w[k] * (x + 0.5);
      sums[k][2] += w[k] * (y + 0.5);
    }
  return sums.map(([w, x, y]) => (w > 0 ? { x: x / w, y: y / w } : undefined));
}
// The view as drawn, in pixels.
async function pixels(d: Locator) {
  const url = await d
    .locator("canvas#zoetrope-artwork")
    .evaluate((c) => (c as HTMLCanvasElement).toDataURL("image/png"));
  const {
    width,
    height,
    rgba: data,
  } = decodePng(Buffer.from(url.split(",")[1], "base64"));
  return { width, height, data };
}
// Measured centers against the strip's, unstretched: one scale and one
// origin take every body from the one to the other, neither mirrored, nor
// upside down, nor out of proportion. Returns the worst miss, millimeters.
function fit(measured: (XY | undefined)[], drawn: XY[]) {
  const seen = measured.map((p, i) => {
    expect(p, `mark ${i}`).toBeTruthy();
    return p!;
  });
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  const about = (v: number[]) => v.map((a) => a - mean(v));
  const [mx, my, dx, dy] = [
    about(seen.map((p) => p.x)),
    about(seen.map((p) => -p.y)),
    about(drawn.map((p) => p.x)),
    about(drawn.map((p) => p.y)),
  ];
  const slope = (a: number[], b: number[]) =>
    a.reduce((t, v, i) => t + v * b[i], 0) / b.reduce((t, v) => t + v * v, 0);
  const across = slope(mx, dx),
    up = slope(my, dy);
  expect(up).toBeGreaterThan(0);
  expect(across / up).toBeGreaterThan(0.95);
  expect(across / up).toBeLessThan(1.05);
  return Math.max(
    ...mx.map((x, i) => Math.hypot(x - up * dx[i], my[i] - up * dy[i]) / up),
  );
}
// The flat pictures as an SVG draws them, in millimeters from the middle of
// each picture's lower edge, y up; and where each picture stands on the
// page.
const flat = (svg: string) =>
  [
    ...svg.matchAll(
      /<g data-picture="([^"]+)" transform="translate\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+)\)">(.*?)<\/g>/g,
    ),
  ].map(([, id, x, y, scale, body]) => ({
    id,
    x: +x,
    y: +y,
    scale: +scale,
    bodies: [
      ...body.matchAll(/data-body="(\d)"[^>]* x="([-\d.e]+)" y="([-\d.e]+)"/g),
    ].map(([, i, u, v]) => ({ body: +i, x: +u, y: -v })),
  }));
async function save(page: Page, d: Locator, item: RegExp) {
  await d.getByRole("button", { name: "Export image" }).click();
  const download = page.waitForEvent("download");
  await d.getByRole("menuitem", { name: item }).click();
  const file = await download;
  return { name: file.suggestedFilename(), path: (await file.path())! };
}
const recordOf = (svg: string) =>
  JSON.parse(
    /<desc>(.*?)<\/desc>/s
      .exec(svg)![1]
      .replaceAll("&quot;", '"')
      .replaceAll("&gt;", ">")
      .replaceAll("&lt;", "<")
      .replaceAll("&#x27;", "'")
      .replaceAll("&amp;", "&"),
  );
async function strip(page: Page, d: Locator) {
  await view(d, "Laid flat").check();
  const { path } = await save(page, d, /^SVG/);
  const svg = await readFile(path, "utf8");
  const record = recordOf(svg);
  return {
    svg,
    record,
    pictures: flat(svg),
    // As the observer should see them.
    seen: flat(svg).map((p) =>
      p.bodies.map(({ x, y }) => ({
        x: x / record.pictures.style.stretch,
        y,
      })),
    ),
  };
}

test("the gallery opens the drum over its study, which keeps it and takes the focus back", async ({
  page,
}) => {
  const d = await open(page);
  await expect(
    d.getByText("Every body returns to its own start after 10.956804427"),
  ).toBeVisible();
  await field(d, "Pictures").fill("20");
  await expect(d.getByText("Picture  1 of 20")).toBeVisible();
  await field(d, "Slit width").fill("5/2");
  await view(d, "Laid flat").check();
  await shown(d);
  // A refused value is not kept: the last drum that worked is.
  await field(d, "Slit width").fill("80");
  await expect(
    d.getByText("The slits leave no wall between them", { exact: false }),
  ).toBeVisible();
  await expect(field(d, "Slit width")).toHaveAttribute("aria-invalid", "true");
  await expect(d.getByRole("button", { name: "Export image" })).toBeDisabled();
  await d.getByRole("button", { name: "Return to three bodies" }).click();
  await expect(d).toBeHidden();
  await expect(enter(page)).toBeFocused();
  await enter(page).press("Enter");
  await shown(d);
  await expect(field(d, "Pictures")).toHaveValue("20");
  await expect(field(d, "Slit width")).toHaveValue("2.5");
  await expect(view(d, "Laid flat")).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(d).toBeHidden();
  await expect(enter(page)).toBeFocused();
  // The study beneath still prints its braid.
  await three(page).getByRole("button", { name: "Make physical…" }).click();
  await expect(
    page.getByRole("dialog", { name: "A space-time braid" }),
  ).toBeVisible();
});

test("the view through the slits shows each picture in proportion, in order and through the wrap", async ({
  page,
}) => {
  const d = await open(page);
  const { seen, record } = await strip(page, d);
  expect(seen).toHaveLength(16);
  expect(record.pictures.style.stretch).toBeGreaterThan(1.5);
  await view(d, "Up close").check();
  const measured: (XY | undefined)[] = [],
    drawn: XY[] = [];
  const look = async (progress: number, picture: number) => {
    await turn(d).fill(String(progress));
    await expect(art(d)).toHaveAttribute("data-picture", String(picture + 1));
    measured.push(...centers(await pixels(d), 4));
    drawn.push(...seen[picture]);
  };
  for (const k of [0, 3, 6, 9, 13, 15]) await look(k / 16, k);
  // The triangle points up, which alone tells an inverted picture: in the
  // first, straight ahead, its violet is widest at the bottom.
  await turn(d).fill("0");
  const { data, width, height } = await pixels(d);
  const rows: number[] = [];
  for (let y = 0; y < height; y++) {
    let violet = 0;
    for (let x = Math.ceil(width * 0.4); x < width * 0.6; x++) {
      const i = 4 * (y * width + x);
      if (data[i + 2] - data[i + 1] > 25) violet++;
    }
    if (violet) rows.push(violet);
  }
  const part = Math.floor(rows.length / 4),
    sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
  expect(part).toBeGreaterThan(5);
  expect(sum(rows.slice(-part))).toBeGreaterThan(2 * sum(rows.slice(0, part)));
  // Clockwise the orbit runs backward, from the same first picture.
  await field(d, "Direction").selectOption("Clockwise");
  for (const k of [0, 1, 5, 12]) await look(k / 16, (16 - k) % 16);
  expect(fit(measured, drawn)).toBeLessThan(1);
});

// The picture straight ahead, as the page says it.
const ahead = async (d: Locator) =>
  Number(await art(d).getAttribute("data-picture"));
const isAhead = (d: Locator, k: number) =>
  expect(art(d)).toHaveAttribute("data-picture", String(k));

test("the drum plays forward and backward, turns by key, and stops at its start", async ({
  page,
}) => {
  const d = await open(page);
  const picture = () => ahead(d),
    at = (k: number) => isAhead(d, k);
  const order = async () => {
    // Slowly, so that no picture is skipped between two looks.
    const out: number[] = [];
    await d.getByRole("button", { name: /^(Play|Resume) motion$/ }).click();
    await expect
      .poll(
        async () => {
          const k = await picture();
          if (out.at(-1) !== k) out.push(k);
          return out.length;
        },
        { intervals: [20] },
      )
      .toBeGreaterThan(4);
    await d.getByRole("button", { name: "Pause motion" }).click();
    return out;
  };
  await field(d, "Turns a second").fill("0.2");
  await turn(d).fill("0.85");
  const forward = await order();
  forward.slice(1).forEach((k, i) => expect(k).toBe((forward[i] % 16) + 1));
  await d.getByRole("button", { name: "Stop motion" }).click();
  await at(1);
  await expect(turn(d)).toHaveValue("0");
  await field(d, "Direction").selectOption("Clockwise");
  await at(1);
  const back = await order();
  back.slice(1).forEach((k, i) => expect(k).toBe(((back[i] + 14) % 16) + 1));
  await d.getByRole("button", { name: "Stop motion" }).click();
  await field(d, "Direction").selectOption("Counterclockwise");

  // Arrows turn it a picture at a time, round the wrap; Home returns.
  await art(d).focus();
  await page.keyboard.press("ArrowLeft");
  await at(16);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await at(2);
  await page.keyboard.press("Home");
  await at(1);

  // An impossible speed is refused under its field and stops no drawing.
  await turn(d).fill("0.5");
  await field(d, "Turns a second").fill("50");
  await expect(d.getByText("Turns a second must be 0.01–10.")).toBeVisible();
  await expect(d.getByRole("button", { name: "Resume motion" })).toBeDisabled();
});

test("the drum turns by hand, and a little rocking shows nothing new", async ({
  page,
}) => {
  // Over a hundred whole views, which a runner draws in software.
  test.setTimeout(120_000);
  const d = await open(page);
  const picture = () => ahead(d),
    at = (k: number) => isAhead(d, k);
  await art(d).focus();
  // The near side follows the pointer: rightward is counterclockwise.
  const box = (await art(d).boundingBox())!;
  const y = box.y + box.height / 2,
    x = box.x + box.width / 2;
  const drag = async (by: number) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + by, y, { steps: 10 });
    await page.waitForTimeout(200);
    await page.mouse.up();
  };
  // Rocked a little about the start, no slit passes straight ahead: the
  // picture there stays, and stands still.
  const middle = async () => centers(await pixels(d), 4, 0.43, 0.57);
  const rock = async (picture: number, ...by: number[]) => {
    const before = await middle();
    for (const x of by) {
      await drag(x);
      await at(picture);
      (await middle()).forEach((p, i) => {
        expect(Math.abs(p!.x - before[i]!.x)).toBeLessThan(2);
        expect(Math.abs(p!.y - before[i]!.y)).toBeLessThan(2);
      });
    }
  };
  await rock(1, -12, 8, -6);
  // Likewise after a slit has passed on the way back.
  await page.keyboard.press("Home");
  await drag(box.width * 0.45);
  await drag(-box.width * 0.3);
  await rock(2, 8, -6, 4);
  await expect(turn(d)).not.toHaveValue("0");
  await page.keyboard.press("Home");
  await drag(box.width / 4);
  const after = await picture();
  expect(after).toBeGreaterThan(1);
  expect(after).toBeLessThan(6);
  for (let i = 0; i < 3; i++) await drag(-box.width / 2.2);
  expect(await picture()).toBeGreaterThan(12);
});

// Scrubbed slowly with the pointer, the drum keeps up before release, and no
// button changes but Stop, which the start alone disables.
test("the drum keeps up with a slow scrub, and no button blinks", async ({
  page,
}) => {
  const d = await open(page);
  await turn(d).fill("0.05");
  const bar = (await turn(d).boundingBox())!;
  await d.evaluate((root) => {
    const changes: string[] = ((window as any).changes = []);
    new MutationObserver((list) => {
      for (const { target } of list) changes.push(target.textContent ?? "");
    }).observe(root, {
      subtree: true,
      attributes: true,
      attributeFilter: ["disabled"],
    });
  });
  await page.mouse.move(bar.x + bar.width * 0.1, bar.y + bar.height / 2);
  await page.mouse.down();
  const passed = new Set<number>();
  for (let i = 1; i <= 20; i++) {
    await page.mouse.move(
      bar.x + bar.width * (0.1 + 0.03 * i),
      bar.y + bar.height / 2,
    );
    passed.add(await ahead(d));
  }
  expect(passed.size).toBeGreaterThan(8);
  await page.mouse.up();
  expect(await page.evaluate(() => (window as any).changes)).toEqual([]);
});

// A movie draws its own frames alone: the view beneath stands still, and is
// not drawn again for each step of the progress.
test("an export leaves the standing view undrawn", async ({ page }) => {
  const d = await open(page);
  const settings = d.locator("#zoetrope-export-settings");
  if (!(await settings.evaluate((e) => (e as HTMLDetailsElement).open)))
    await settings.locator("summary").click();
  await d.getByRole("slider", { name: "Export resolution" }).fill("0.5");
  await field(d, "Export frame rate").selectOption("15");
  await field(d, "Turns in the movie").fill("1");
  await page.evaluate(() => {
    const drawn = ((window as any).drawn = { live: 0, file: 0 });
    const draw = WebGL2RenderingContext.prototype.drawArrays;
    WebGL2RenderingContext.prototype.drawArrays = function (...a) {
      drawn[(this.canvas as HTMLCanvasElement).isConnected ? "live" : "file"]++;
      return draw.apply(this, a);
    };
  });
  const download = page.waitForEvent("download");
  await d.getByRole("button", { name: /^Export (MP4|animated WebP)/ }).click();
  await download;
  const drawn = await page.evaluate(() => (window as any).drawn);
  expect(drawn.file).toBe(20);
  expect(drawn.live).toBeLessThan(5);
});

test("the legend's inks are the pictures', in either theme and any scheme", async ({
  page,
}) => {
  const inks = async (d: Locator) => {
    const fills = (e: Element[]) => e.map((p) => p.getAttribute("fill"));
    await view(d, "Laid flat").check();
    const drawn = await d
      .locator('#zoetrope-artwork defs path[id^="zoetrope-mark"]')
      .evaluateAll(fills);
    expect(await d.locator(".zoetrope-legend path").evaluateAll(fills)).toEqual(
      drawn,
    );
    expect(new Set(drawn).size).toBe(3);
    return drawn;
  };
  await page.emulateMedia({ colorScheme: "dark" });
  const first = await inks(await open(page));
  await page.goto("/");
  await chooseColorScheme(page, "plum");
  expect(await inks(await open(page))).not.toEqual(first);
  // Without color they share one ink, and their shapes still differ.
  const d = drum(page);
  await field(d, "Color each body").uncheck();
  const marks = await d
    .locator(".zoetrope-legend path")
    .evaluateAll((e) =>
      e.map((p) => [p.getAttribute("fill"), p.getAttribute("d")]),
    );
  expect(new Set(marks.map((m) => m[0])).size).toBe(1);
  expect(new Set(marks.map((m) => m[1])).size).toBe(3);
});

// Turned back and forth by hand, a line of sight keeps its last glimpse:
// the slit that last crossed it, whichever way. Against a walk followed
// crossing by crossing.
test("a drum turned back keeps each last glimpse until another slit passes", async () => {
  const { lastSlit, turnedTo } = await import("../web/zoetrope/model");
  let seed = 735;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const pitch = 0.4;
  for (let walk = 0; walk < 200; walk++) {
    const middle = random() * pitch;
    let path = { turned: 0, clockwise: false, backs: [] as number[] };
    // Long turned counterclockwise.
    let last = Math.floor((0 - middle) / pitch);
    for (let step = 0; step < 60; step++) {
      // Mostly a trembling hand, now and then a long turn.
      const by = (random() - 0.5) * (random() < 0.2 ? 5 : 0.5) * pitch;
      const from = path.turned,
        to = from + by;
      const crossed = [];
      for (let j = -200; j <= 200; j++) {
        const at = middle + j * pitch;
        if (at > Math.min(from, to) && at <= Math.max(from, to))
          crossed.push(j);
      }
      if (crossed.length) last = by > 0 ? crossed.at(-1)! : crossed[0];
      path = turnedTo(path, to);
      expect(lastSlit(path, middle, pitch), `walk ${walk}, step ${step}`).toBe(
        last,
      );
    }
  }
});

test("a new configuration keeps the drum, from its own start", async () => {
  const { configurationStudy, replaced } =
    await import("../web/threebody/model");
  const { defaultZoetrope } = await import("../web/zoetrope/model");
  const was = {
    ...configurationStudy("figure-eight"),
    zoetrope: {
      ...defaultZoetrope,
      drum: { ...defaultZoetrope.drum, start: 3, count: 20 },
    },
  };
  const next = replaced(configurationStudy("lagrange-equal"), was);
  expect(next.configuration).toBe("lagrange-equal");
  expect(next.zoetrope).toEqual({
    ...was.zoetrope,
    drum: { ...was.zoetrope.drum, start: 0 },
  });
  expect(
    replaced(
      configurationStudy("lagrange-equal"),
      configurationStudy("figure-eight"),
    ),
  ).not.toHaveProperty("zoetrope");
});

test("the view opens steady, and the flickering one warns first", async ({
  page,
}) => {
  const d = await open(page);
  await expect(field(d, "Light")).toHaveValue("steady");
  await expect(
    d.getByText("Flickering flashes about 12 times a second"),
  ).toBeVisible();
  const brightness = async () => {
    const { data } = await pixels(d);
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += data[i + 1];
    return sum / (data.length / 4);
  };
  // Held, every line of sight keeps its last glimpse; as it comes, a
  // moment lights only the slits open then.
  const steady = await brightness();
  await field(d, "Light").selectOption("flickering");
  expect(await brightness()).toBeLessThan(0.75 * steady);
});

// However many pictures pass in a frame, a flickering movie is as bright:
// white paper stays at its own shade, neither washed out nor dimmed. At 15
// frames a second, 2.1, 10.7 and 26.7 pictures pass in each.
test("a fast flickering movie keeps its paper's shade", async ({ page }) => {
  test.setTimeout(120_000);
  const d = await open(page);
  const settings = d.locator("#zoetrope-export-settings");
  if (!(await settings.evaluate((e) => (e as HTMLDetailsElement).open)))
    await settings.locator("summary").click();
  await d.getByLabel("Export format", { exact: true }).selectOption("mp4");
  await d.getByRole("slider", { name: "Export resolution" }).fill("0.5");
  await field(d, "Export frame rate").selectOption("15");
  await field(d, "Light").selectOption("flickering");
  await field(d, "Mark size").fill("3");
  for (const [count, speed, turns] of [
    [16, 2, 1],
    [16, 10, 5],
    [40, 10, 5],
  ]) {
    await field(d, "Pictures").fill(String(count));
    await shown(d);
    await field(d, "Turns a second").fill(String(speed));
    await field(d, "Turns in the movie").fill(String(turns));
    const download = page.waitForEvent("download");
    await d.getByRole("button", { name: /^Export MP4 video/ }).click();
    const path = (await (await download).path())!;
    if (!probe(path)) return;
    const data = decodedFrame(path, 500, 380, 3)!;
    // The paper is the brightest thing in the middle of the picture.
    const greens: number[] = [];
    for (let y = 130; y < 250; y++)
      for (let x = 200; x < 300; x++) greens.push(data[3 * (y * 500 + x) + 1]);
    greens.sort((a, b) => a - b);
    const brightest = greens[Math.floor(greens.length * 0.98)];
    const which = `${count} pictures at ${speed} turns a second`;
    expect(brightest, which).toBeGreaterThan(220);
    expect(brightest, which).toBeLessThan(245);
  }
});

test("a lost graphics context says so, and its return draws the view again", async ({
  page,
}) => {
  const d = await open(page);
  await turn(d).fill("0.3");
  const canvas = d.locator("canvas.zoetrope-canvas");
  const picture = () =>
    canvas.evaluate((c) => (c as HTMLCanvasElement).toDataURL("image/png"));
  const before = await picture();
  await canvas.evaluate((c) => {
    const lost = (c as HTMLCanvasElement)
      .getContext("webgl2")!
      .getExtension("WEBGL_lose_context")!;
    (window as any).lost = lost;
    lost.loseContext();
  });
  await expect(d.getByText("The 3D graphics context was lost")).toBeVisible();
  // The plan needs none, and a setting changed meanwhile reaches the view.
  await view(d, "From above").check();
  await expect(art(d)).toBeVisible();
  await view(d, "Through the slits").check();
  await field(d, "Color each body").uncheck();
  await field(d, "Color each body").check();
  await page.evaluate(() => (window as any).lost.restoreContext());
  await shown(d);
  await expect(d.getByText("The 3D graphics context was lost")).toHaveCount(0);
  await expect.poll(async () => (await picture()) === before).toBe(true);
});

test("a still the device cannot draw whole is refused, not cropped", async ({
  page,
}) => {
  const d = await open(page);
  let downloads = 0;
  page.on("download", () => downloads++);
  await page.evaluate(() =>
    Object.defineProperty(
      WebGL2RenderingContext.prototype,
      "drawingBufferWidth",
      { configurable: true, get: () => 1024 },
    ),
  );
  await d.getByRole("button", { name: "Export image" }).click();
  await d.getByRole("menuitem", { name: /^PNG/ }).click();
  await expect(
    d.getByRole("alert").getByText("Choose a smaller size", { exact: false }),
  ).toBeVisible();
  expect(downloads).toBe(0);
});

// From 100 m away the drum's round edges are as smooth as from near: the
// circles a line of sight crosses are found without losing digits.
test("a distant eye sees the pictures' edge unbroken", async ({ page }) => {
  const d = await open(page);
  await field(d, "Eye distance").fill("100000");
  await field(d, "Eye height").fill("40000");
  await expect(
    d.getByText("No eye height shows a whole picture"),
  ).toBeVisible();
  await shown(d);
  const { data, width, height } = await pixels(d);
  // Where the drum's dark gray gives way to a picture, paper or mark, down
  // each column.
  const wall = (i: number) =>
    data[i + 1] < 135 &&
    Math.max(data[i], data[i + 1], data[i + 2]) -
      Math.min(data[i], data[i + 1], data[i + 2]) <
      8;
  const edge: number[] = [];
  for (let x = Math.ceil(width * 0.1); x < width * 0.9; x++) {
    let y = 0;
    while (y < height && wall(4 * (y * width + x))) y++;
    edge.push(y);
  }
  expect(Math.min(...edge)).toBeGreaterThan(height * 0.1);
  expect(Math.max(...edge)).toBeLessThan(height * 0.9);
  const jumps = edge.slice(1).map((y, i) => Math.abs(y - edge[i]));
  expect(Math.max(...jumps)).toBeLessThan(4);
});

test("an edit made just before returning is kept", async ({ page }) => {
  const d = await open(page);
  // In one task, before Go can have answered.
  await d.evaluate((root) => {
    const input = [...root.querySelectorAll("input")].find(
      (e) => e.labels?.[0]?.textContent === "Slit width",
    )!;
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, "5/2");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    [...root.querySelectorAll("button")]
      .find((e) => e.textContent === "Return to three bodies")!
      .click();
  });
  await expect(d).toBeHidden();
  await expect(enter(page)).toBeFocused();
  await enter(page).click();
  await shown(d);
  await expect(field(d, "Slit width")).toHaveValue("2.5");
});

test("motions that do not return are explained, and their study is left alone", async ({
  page,
}) => {
  await choose(page, "Three bodies share a figure-eight");
  const t = three(page);
  await expect(enter(page)).toBeEnabled();
  // Cut short of one period.
  await field(t, "Duration").fill("9");
  await expect(t.locator("#threebody-artwork")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await enter(page).click();
  const d = drum(page);
  await expect(
    d.getByRole("status").getByText("before one period is complete"),
  ).toBeVisible();
  await expect(d.getByRole("button", { name: "Play motion" })).toBeDisabled();
  await expect(
    d.getByRole("button", { name: /^Export/ }).first(),
  ).toBeDisabled();
  await expect(
    d.getByRole("button", { name: /^Export MP4 video/ }),
  ).toBeDisabled();
  await d.getByRole("button", { name: "Return to three bodies" }).click();
  // Nudged off the orbit: it comes near, and that is not a loop.
  await t.getByRole("button", { name: "Restore Figure-eight" }).click();
  const first = t.locator('fieldset.threebody-body[data-body="1"]');
  await field(first, "Velocity x").fill("0.35");
  await expect(t.locator("#threebody-artwork")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await enter(page).click();
  await expect(
    d.getByRole("status").getByText("The motion does not return"),
  ).toBeVisible();
  await d.getByRole("button", { name: "Return to three bodies" }).click();
  await expect(field(first, "Velocity x")).toHaveValue("0.35");
  await expect(t.getByRole("button", { name: "Play motion" })).toBeEnabled();
  // With no known period there is nothing to look for.
  await field(t, "Configuration").selectOption("pythagorean");
  await expect(
    t.getByText("A zoetrope repeats forever", { exact: false }),
  ).toContainText("not periodic");
  await expect(enter(page)).toHaveCount(0);
  // Any other motion that returns fills a drum.
  await field(t, "Configuration").selectOption("lagrange-routh");
  await expect(enter(page)).toBeEnabled();
  await enter(page).click();
  await shown(d);
  await expect(d.getByText("Every body returns")).toBeVisible();
});

test("a link saves the drum open over its study, steady and at its start", async ({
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
  let d = await open(page);
  await field(d, "Pictures").fill("18");
  await field(d, "First picture at").fill("1/4");
  await field(d, "Direction").selectOption("Clockwise");
  await field(d, "Light").selectOption("flickering");
  await view(d, "From above").check();
  await shown(d);
  await turn(d).fill("0.4");
  await d.getByRole("button", { name: "Copy link" }).click();
  await expect(d.getByText("Link copied", { exact: true })).toBeVisible();
  const link: string = await page.evaluate(() => (window as any).copied);
  const saved = wireStudy(new URL(link).hash.slice(3)).threeBody;
  expect(saved.configuration).toBe("figure-eight");
  expect(saved.zoetrope).toMatchObject({
    drum: { count: 18, start: 0.25, slit: 3 },
    clockwise: true,
    show: "above",
    open: true,
  });
  expect(JSON.stringify(saved.zoetrope)).not.toMatch(/flicker|progress/);
  await page.goto(link);
  d = drum(page);
  await shown(d);
  await expect(field(d, "Pictures")).toHaveValue("18");
  await expect(field(d, "Light")).toHaveValue("steady");
  await expect(turn(d)).toHaveValue("0");
  await d.getByRole("button", { name: "Return to three bodies" }).click();
  await expect(enter(page)).toBeFocused();

  const { planarStudy, presetStudy } = await import("../web/planar-link");
  for (const [change, path] of [
    [{ drum: { ...saved.zoetrope.drum, count: 2 } }, "drum.count"],
    [{ drum: { ...saved.zoetrope.drum, slit: -1 } }, "drum.slit"],
    [{ drum: { ...saved.zoetrope.drum, paper: 1 } }, "drum.paper"],
    [{ speed: 0 }, "speed"],
    [{ turns: 1e9 }, "turns"],
    [{ show: "paper" }, "show"],
  ] as const)
    expect(() =>
      planarStudy({
        ...presetStudy(0),
        threeBody: { ...saved, zoetrope: { ...saved.zoetrope, ...change } },
      }),
    ).toThrow(`threeBody.zoetrope.${path}`);
});

test("the strip's still holds every picture at one pitch, one frame and its own time", async ({
  page,
}) => {
  const d = await open(page);
  const { record, pictures } = await strip(page, d);
  expect(record.kind).toBe("zoetrope");
  const { pitch, height, center, scale, style } = record.pictures;
  expect(pitch).toBeCloseTo(2 * 90 * Math.tan(Math.PI / 16), 9);
  expect(record.pictures.count).toBe(16);
  expect(pictures.map((p) => p.id)).toEqual(
    Array.from({ length: 16 }, (_, k) => `picture/${k + 1}`),
  );
  // One pitch along each row, one scale throughout, rows one under another.
  pictures.forEach((p, k) => {
    expect(p.scale).toBe(pictures[0].scale);
    const column = k % 8;
    expect(p.x - pictures[0].x).toBeCloseTo(column * pitch * p.scale, 6);
    expect(p.y).toBe(pictures[k - column].y);
    expect(p.bodies.map((b) => b.body)).toEqual([1, 2, 3]);
  });
  expect(pictures[8].y).toBeGreaterThan(
    pictures[0].y + height * pictures[0].scale,
  );
  // The first picture is the study's own starting state under the declared
  // transform, body by body; and half a period on the figure-eight is its
  // own mirror image.
  const place = ({ x, y }: XY) => ({
    x: -(y - center.y) * scale * style.stretch,
    y: (x - center.x) * scale + height / 2,
  });
  for (const [k, at] of [
    [0, (p: XY) => p],
    [8, (p: XY) => ({ x: -p.x, y: p.y })],
  ] as const)
    record.bodies.forEach((b: { position: XY }, i: number) => {
      const want = place(at(b.position)),
        got = pictures[k].bodies[i];
      expect(got.x).toBeCloseTo(want.x, 5);
      expect(got.y).toBeCloseTo(want.y, 5);
    });
  // Times are evenly spaced, and the period's end is not repeated.
  const times = record.list.map((p: { time: number }) => p.time);
  times.forEach((t: number, k: number) =>
    expect(t).toBeCloseTo((k * record.loop.period) / 16, 9),
  );
  // A PNG of the same page, at twice its size.
  const { path, name } = await save(page, d, /^PNG/);
  expect(name).toBe("zoetrope-16-pictures-flat.png");
  const png = decodePng(await readFile(path));
  expect([png.width, png.height]).toEqual([2000, 1520]);
  // Body 1's teal disk, at its place in the first, middle and last pictures.
  for (const k of [0, 8, 15]) {
    const p = pictures[k],
      b = p.bodies[0];
    const i =
      4 *
      (Math.round(2 * (p.y - b.y * p.scale)) * png.width +
        Math.round(2 * (p.x + b.x * p.scale)));
    expect([...png.rgba.slice(i, i + 3)]).toEqual([0x18, 0x6b, 0x6b]);
  }
});

test("a canceled movie leaves no file, and the next one decodes to whole turns", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const d = await open(page);
  const { seen } = await strip(page, d);
  await view(d, "Up close").check();
  const settings = d.locator("#zoetrope-export-settings");
  if (!(await settings.evaluate((e) => (e as HTMLDetailsElement).open)))
    await settings.locator("summary").click();
  await d.getByLabel("Export format", { exact: true }).selectOption("mp4");
  await d.getByRole("slider", { name: "Export resolution" }).fill("0.5");
  await field(d, "Export frame rate").selectOption("15");
  const start = d.getByRole("button", { name: /^Export MP4 video/ });

  // Too many turns for a file are refused before any work.
  await field(d, "Turns in the movie").fill("4800");
  await expect(d.getByText("a file has at most 7,200")).toBeVisible();
  await expect(start).toBeDisabled();

  let downloads = 0;
  page.on("download", () => downloads++);
  await field(d, "Turns in the movie").fill("60");
  await start.click();
  await expect(d.getByText(/^Exporting MP4…/)).toBeVisible();
  await d.getByRole("button", { name: "Cancel export" }).click();
  await expect(d.getByText(/^Exporting MP4…/)).toHaveCount(0);

  // 32 frames a turn: two a picture, the even ones half a pitch past its
  // slit, where it stands whole straight ahead. Clockwise, so backward.
  await field(d, "Direction").selectOption("Clockwise");
  await field(d, "Turns a second").fill(String(15 / 32));
  await field(d, "Turns in the movie").fill("2");
  const download = page.waitForEvent("download");
  await start.click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("zoetrope-16-pictures-turning.mp4");
  const path = (await file.path())!;
  const bytes = await readFile(path);
  expect(bytes.includes(Buffer.from('"kind":"zoetrope"'))).toBe(true);
  expect((await decodeVideo(page, bytes)).duration).toBeCloseTo(64 / 15, 2);
  const timing = probe(path);
  if (timing) {
    expect(timing.frames).toBe(64);
    const measured: (XY | undefined)[] = [],
      drawn: XY[] = [];
    for (const [frame, k] of [
      [0, 0],
      [8, 12],
      [16, 8],
      [30, 1],
      [32, 0],
      [62, 1],
    ]) {
      const data = decodedFrame(path, 500, 380, frame)!;
      measured.push(...centers({ data, width: 500, height: 380 }, 3));
      drawn.push(...seen[k]);
    }
    expect(fit(measured, drawn)).toBeLessThan(1.2);
  }
  expect(downloads).toBe(1);
  await expect(d.getByRole("button", { name: "Play motion" })).toBeEnabled();
});

test("the workspace fits wide screens and an upright phone", async ({
  page,
}) => {
  const d = await open(page);
  for (const size of splitSizes) {
    await page.setViewportSize(size);
    await checkSplitWorkspace(page, d, {
      back: d.getByRole("button", { name: "Return to three bodies" }),
      drawings: art(d),
      aspect: 1000 / 760,
      least: 120,
      inView: [d.locator("#zoetrope-playback")],
      first: d.getByText("The loop", { exact: true }),
    });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  for (const name of [
    "Through the slits",
    "Up close",
    "From above",
    "Laid flat",
  ]) {
    await view(d, name).check();
    const box = (await art(d).boundingBox())!;
    expect(box.width).toBeGreaterThan(340);
    expect(
      await d.evaluate((e) => e.scrollWidth - e.clientWidth),
    ).toBeLessThanOrEqual(0);
  }
  // Its four buttons share the bar, none lying over the next.
  const bar = await d
    .getByRole("banner")
    .getByRole("button")
    .evaluateAll((e) =>
      e.map((x) => x.getBoundingClientRect()).map((b) => [b.left, b.right]),
    );
  expect(bar).toHaveLength(4);
  for (let i = 1; i < bar.length; i++)
    expect(bar[i][0] - bar[i - 1][1]).toBeGreaterThanOrEqual(6);
  for (const name of ["Eye height", "Light inside", "Margin"]) {
    await field(d, name).scrollIntoViewIfNeeded();
    await expect(field(d, name)).toBeInViewport();
  }
});
