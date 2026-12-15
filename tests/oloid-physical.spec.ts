import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { readItems, readModel, record } from "./threemf";
import { wireStudy } from "./study-link-wire";
import { checkSplitWorkspace, splitSizes } from "./workspace-checks";
import { colorSchemes } from "../web/color-schemes";
import { presetOloid } from "../web/oloid/model";
import {
  defaultOloidPhysical,
  oloidPhysicalLink,
  printInks,
} from "../web/oloid/physical";

// Make physical for the rolling oloid (#733), through the real worker: it
// opens over the study; the halves validate and say where the seam crosses
// the track; one piece marks the lines its supports touch; the saved file
// reads back independently to the two circles' dimensions, the same bytes
// from another phase and camera; a refusal names its field; edits are stale
// until prepared; and the study's link keeps the settings. The geometry is
// physical/oloid_test.go's and scripts/test-wasm.mjs's.

const study = (page: Page) =>
  page.getByRole("dialog", { name: "The rolling oloid" });
const workshop = (page: Page) =>
  page.getByRole("dialog", { name: "An oloid that rolls" });
const field = (w: Locator, name: string) => w.getByLabel(name, { exact: true });
const validated = "Validated: every required check passes.";
const canvas = (w: Locator) => w.locator(".paths-canvas");
const track = (w: Locator) => w.locator(".oloid-track");

async function openStudy(page: Page) {
  await page.goto("/?study=3d");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page.locator('[data-oloid-example="0"]').click();
  const s = study(page);
  await expect(s.locator("#oloid-artwork")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 30_000 },
  );
  return s;
}
async function enter(page: Page) {
  await study(page).getByRole("button", { name: "Make physical…" }).click();
  return workshop(page);
}
async function prepared(w: Locator) {
  await expect(w.locator(".paths-view")).toHaveAttribute("aria-busy", "false", {
    timeout: 60_000,
  });
  await expect(w.locator("[data-stale]")).toHaveCount(0);
  await expect(w.locator(".paths-verdict")).toBeVisible();
  return w.locator(".paths-verdict");
}
async function prepare(w: Locator) {
  await w.getByRole("button", { name: /^Prepare (print|again)$/ }).click();
  return prepared(w);
}
async function setLength(w: Locator, name: string, value: string) {
  await field(w, name).fill(value);
  await field(w, name).blur();
}
async function save(page: Page, w: Locator) {
  const download = page.waitForEvent("download");
  await w.getByRole("button", { name: /^Save 3MF/ }).click();
  const file = await download;
  return {
    name: file.suggestedFilename(),
    bytes: await readFile((await file.path())!),
  };
}

test("two halves open validated, with the seam on the track", async ({
  page,
}) => {
  await openStudy(page);
  const w = await enter(page);
  await expect(await prepared(w)).toHaveText(validated);
  await expect(field(w, "Circle radius (mm)")).toHaveValue("30");
  await expect(field(w, "Print as")).toHaveValue("halves");
  await expect(w.getByRole("list", { name: "Notes" })).toContainText(
    "twice a cycle a whole line lies in it",
  );
  // The track: two whole lines in the seam a cycle, and C1's edge.
  await field(w, "Show").selectOption("track");
  await expect(track(w)).toBeVisible();
  await expect(canvas(w)).toBeHidden();
  const seams = track(w).locator('[data-mark="seam"]');
  expect(
    await seams.evaluateAll((e) =>
      e.map((x) => Number((x as HTMLElement).dataset.phi)),
    ),
  ).toEqual([0, 2, 4]);
  await expect(track(w).locator('[data-mark="edge"]')).toHaveCount(1);
  await expect(track(w).locator('[data-mark="support"]')).toHaveCount(0);
  // Each line is √3 r long, at one scale both ways.
  const [x1, y1, x2, y2] = await seams
    .first()
    .evaluate((e) => ["x1", "y1", "x2", "y2"].map((k) => +e.getAttribute(k)!));
  expect(Math.hypot(x2 - x1, y2 - y1)).toBeCloseTo(30 * Math.sqrt(3), 6);
  // The cycle's length beside the radius is how far the drawn lines travel.
  const last = await seams
    .last()
    .evaluate((e) => ["x1", "y1"].map((k) => +e.getAttribute(k)!));
  const cycle = Math.hypot(last[0] - x1, last[1] - y1);
  expect(cycle).toBeGreaterThan(100);
  await expect(w.getByTestId("oloid-size")).toContainText(
    `rolling ${cycle.toFixed(1)} mm a cycle`,
  );
  // Geometry only: no words in the drawing but its title.
  await expect(track(w).locator("text")).toHaveCount(0);
  expect(
    await page.evaluate(() => {
      const ids = [...document.querySelectorAll("[id]")].map((e) => e.id);
      return ids.filter((id, n) => ids.indexOf(id) !== n);
    }),
  ).toEqual([]);
  await w.getByRole("button", { name: "Return to study" }).click();
  await expect(workshop(page)).toHaveCount(0);
  await expect(
    study(page).getByRole("button", { name: "Make physical…" }),
  ).toBeFocused();
});

test("one piece marks the lines its supports touch", async ({ page }) => {
  await openStudy(page);
  const w = await enter(page);
  await prepared(w);
  await field(w, "Print as").selectOption("whole");
  await expect(field(w, "Pin clearance (mm)")).toHaveCount(0);
  await expect(await prepare(w)).toHaveText(validated);
  const notes = w.getByRole("list", { name: "Notes" });
  await expect(notes).toContainText(
    "13.8% of the rolling surface faces down within 30°",
  );
  await field(w, "Show").selectOption("track");
  const support = track(w).locator('[data-mark="support"]');
  await expect(track(w).locator('[data-mark="rest"]')).toHaveCount(1);
  const share = () =>
    support.evaluateAll((e) =>
      e
        .map(
          (x) =>
            Number((x as HTMLElement).dataset.to) -
            Number((x as HTMLElement).dataset.phi),
        )
        .reduce((a, b) => a + b, 0),
    );
  const at30 = await share();
  expect(at30).toBeGreaterThan(0.2);
  // Rolling keeps areas, and the whole surface, 4π r², rolls once a cycle: the
  // supported region drawn is the share of it the note gives.
  const drawn = await support.evaluateAll((e) =>
    e.reduce((sum, x) => {
      const v = x
        .getAttribute("d")!
        .match(/-?[\d.]+(?:e-?\d+)?/g)!
        .map(Number);
      let twice = 0;
      for (let i = 0; i < v.length; i += 2) {
        const j = (i + 2) % v.length;
        twice += v[i] * v[j + 1] - v[j] * v[i + 1];
      }
      return sum + Math.abs(twice) / 2;
    }, 0),
  );
  expect(drawn / (4 * Math.PI * 30 * 30)).toBeCloseTo(0.138, 2);
  // A steeper support angle reaches more of the track.
  await setLength(w, "Support angle (°)", "50");
  await prepare(w);
  expect(await share()).toBeGreaterThan(at30 * 1.2);
  // There is nothing to put together.
  expect(
    await field(w, "Show")
      .locator("option")
      .evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value)),
  ).toEqual(["bed", "track"]);
});

test("the support angle follows the printer until it is set", async ({
  page,
}) => {
  await openStudy(page);
  const w = await enter(page);
  await prepared(w);
  await field(w, "Print as").selectOption("whole");
  const angle = field(w, "Support angle (°)"),
    printer = field(w, "Printer");
  await expect(angle).toHaveValue("30");
  await printer.selectOption({ label: "Original Prusa i3 MK3S+" });
  await expect(angle).toHaveValue("50");
  await setLength(w, "Support angle (°)", "40");
  await prepare(w);
  await printer.selectOption({ label: "Bambu Lab X1-Carbon" });
  await expect(w.getByText("Bed 256 × 256 × 250 mm.")).toBeVisible();
  await expect(angle).toHaveValue("40");
});

// The file's own dimensions, and that nothing of the study's phase, camera
// or layers reaches it: the same bytes from two.
test("the saved file is the circles' oloid, whatever the study shows", async ({
  page,
}) => {
  const s = await openStudy(page);
  const w = await enter(page);
  await prepared(w);
  const first = await save(page, w);
  expect(first.name).toBe("oloid-r30mm-halves.3mf");
  const model = readModel(first.bytes);
  expect(model.unit).toBe("millimeter");
  expect(model.bodies).toBe(4);
  expect(model.settings).toMatchObject({
    version: 1,
    source: { version: 1, radius: 1 },
    radius: 30,
    strategy: "halves",
  });
  const { items, assembly } = readItems(first.bytes);
  expect(items.map((i) => i.name)).toEqual([
    "Half A",
    "Half B",
    "Pin 1",
    "Pin 2",
  ]);
  expect(assembly).toMatchObject({ body: "oloid", radius: 30, copies: 1 });
  expect(assembly.parts).toHaveLength(4);
  expect(assembly.evidence).toContain("not observed on a print");

  await w.getByRole("button", { name: "Return to study" }).click();
  const art = s.locator("#oloid-artwork");
  await s.getByRole("slider", { name: "Animation progress" }).fill("0.37");
  await expect(art).toHaveAttribute("aria-busy", "false");
  await art.focus();
  for (const k of ["ArrowLeft", "ArrowUp", "+", "Shift+ArrowRight"])
    await page.keyboard.press(k);
  await field(s, "Framing").selectOption("body");
  await enter(page);
  await prepared(w);
  const second = await save(page, w);
  expect(second.bytes.equals(first.bytes)).toBe(true);

  await field(w, "Print as").selectOption("whole");
  await prepare(w);
  const whole = await save(page, w);
  expect(whole.name).toBe("oloid-r30mm-one-piece.3mf");
  const one = readModel(whole.bytes);
  expect(one.bodies).toBe(1);
  // Resting in the middle of a sheet it stands √2 r tall.
  expect(Math.abs(one.size[2] - 30 * Math.SQRT2)).toBeLessThan(0.02);
  expect(JSON.parse(record(whole.bytes, "source")!)).toMatchObject({
    body: "oloid",
    radius: 30,
    rest: 0.5,
  });
});

test("pins follow the size until they are set", async ({ page }) => {
  await openStudy(page);
  const w = await enter(page);
  await prepared(w);
  const joint = w.getByTestId("oloid-joint");
  await expect(joint).toContainText("Two pins 4 mm across and 9.5 mm long");
  await setLength(w, "Circle radius (mm)", "15");
  await prepare(w);
  await expect(joint).toContainText("Two pins 2 mm across and 4.5 mm long");
  // Turned off, the fields open with the pins in use, which then stay.
  await field(w, "Fit the pins to the size").uncheck();
  await expect(field(w, "Pin diameter (mm)")).toHaveValue("2");
  await expect(field(w, "Hole depth (mm)")).toHaveValue("2.5");
  await setLength(w, "Circle radius (mm)", "20");
  await prepare(w);
  await expect(joint).toContainText("Two pins 2 mm across");
  // The pins in use, where a hole's depth does not follow from the rounded
  // diameter.
  await field(w, "Fit the pins to the size").check();
  await prepare(w);
  await expect(joint).toContainText("2.67 mm across");
  await expect(joint).toContainText("holes 3.33 mm deep");
  await field(w, "Fit the pins to the size").uncheck();
  await expect(field(w, "Pin diameter (mm)")).toHaveValue("2.67");
  await expect(field(w, "Hole depth (mm)")).toHaveValue("3.33");
  // Past the bed, the file holds one half to print twice.
  await field(w, "Fit the pins to the size").check();
  await setLength(w, "Circle radius (mm)", "80");
  await expect(await prepare(w)).toHaveText(validated);
  await expect(joint).toContainText("one half: print the file twice");
  expect((await save(page, w)).name).toBe("oloid-r80mm-half-print-twice.3mf");
});

// A size still being read when the pins are set by hand is the one they fit.
test("pins set by hand wait for a size still being read", async ({ page }) => {
  await openStudy(page);
  const w = await enter(page);
  await prepared(w);
  // Both in one task, so the size cannot have been read in between.
  await w.evaluate((root) => {
    const named = (text: string) =>
      [...root.querySelectorAll("label")].find(
        (l) => l.textContent?.trim() === text,
      )!.control as HTMLInputElement;
    const radius = named("Circle radius (mm)");
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(radius, "15");
    radius.dispatchEvent(new Event("input", { bubbles: true }));
    named("Fit the pins to the size").click();
  });
  await expect(field(w, "Pin diameter (mm)")).toHaveValue("2");
  await expect(field(w, "Hole depth (mm)")).toHaveValue("2.5");
  await expect(field(w, "Circle radius (mm)")).toHaveValue("15");
});

test("a refusal names its field and an edit is stale until prepared", async ({
  page,
}) => {
  await openStudy(page);
  const w = await enter(page);
  await prepared(w);
  for (const [name, value, says] of [
    ["Circle radius (mm)", "0", "above 0 and at most 2,000 mm"],
    ["Surface tolerance (mm)", "0.000001", "0.00001 to 10 mm"],
    ["Pin clearance (mm)", "11", "0 to 10 mm"],
  ] as const) {
    const was = await field(w, name).inputValue();
    await setLength(w, name, value);
    await expect(canvas(w)).toHaveAttribute("data-stale", "true");
    await expect(w.getByRole("button", { name: /^Save 3MF/ })).toBeDisabled();
    await w.getByRole("button", { name: /^Prepare (print|again)$/ }).click();
    await expect(
      w.locator(".field", { hasText: name }).getByRole("alert"),
    ).toContainText(says);
    await setLength(w, name, was);
  }
  // Undone, the drawing is the settings' own again.
  await expect(canvas(w)).not.toHaveAttribute("data-stale");
  // Prepare waits for a constant expression still being read.
  await field(w, "Circle radius (mm)").fill("sqrt(2)*20");
  await w.getByRole("button", { name: /^Prepare (print|again)$/ }).click();
  await prepared(w);
  await expect(w.getByTestId("oloid-size")).toContainText("84.85");
});

// A fine tolerance is allowed and takes a while: it says how long, and
// Cancel ends it with the last print kept.
test("a fine tolerance says how long it takes and cancels", async ({
  page,
}) => {
  await openStudy(page);
  const w = await enter(page);
  await prepared(w);
  await setLength(w, "Surface tolerance (mm)", "0.00001");
  await w.getByRole("button", { name: "Prepare print" }).click();
  await expect(w.getByRole("status")).toContainText(
    /about .* (seconds|minutes?)/,
  );
  await w.getByRole("button", { name: "Cancel" }).click();
  await expect(w.getByRole("status")).toContainText("Canceled");
  await expect(w.locator(".paths-view")).toHaveAttribute("aria-busy", "false");
  await expect(canvas(w)).toHaveAttribute("data-stale", "true");
  await setLength(w, "Surface tolerance (mm)", "0.01");
  await expect(canvas(w)).not.toHaveAttribute("data-stale");
});

test("a link saves the workshop and reopens it", async ({ page }) => {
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
  await openStudy(page);
  const w = await enter(page);
  await prepared(w);
  await setLength(w, "Circle radius (mm)", "25");
  await field(w, "Print as").selectOption("whole");
  await field(w, "Rest on").selectOption("seam");
  await setLength(w, "Support angle (°)", "40");
  await w.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(w.getByText("Link copied", { exact: true })).toBeVisible();
  const link: string = await page.evaluate(() => (window as any).copied);
  const saved = wireStudy(new URL(link).hash.slice(3));
  expect(saved.oloid.physical).toEqual({
    ...defaultOloidPhysical,
    open: true,
    radius: 25,
    strategy: "whole",
    rest: "seam",
    support: 40,
  });
  await page.goto("about:blank");
  await page.goto(link);
  await expect(await prepared(workshop(page))).toHaveText(validated);
  await expect(field(workshop(page), "Circle radius (mm)")).toHaveValue("25");
  await expect(field(workshop(page), "Rest on")).toHaveValue("seam");
  // The print itself rests there: on φ = 0, met again at the cycle's end.
  await field(workshop(page), "Show").selectOption("track");
  expect(
    await track(workshop(page))
      .locator('[data-mark="rest"]')
      .evaluateAll((e) => e.map((x) => Number((x as HTMLElement).dataset.phi))),
  ).toEqual([0, 4]);
  // Returned to, the study keeps the settings but its link opens the study.
  await workshop(page).getByRole("button", { name: "Return to study" }).click();
  await study(page)
    .getByRole("button", { name: "Copy link", exact: true })
    .click();
  await expect(
    study(page).getByText("Link copied", { exact: true }),
  ).toBeVisible();
  const again = wireStudy(
    new URL(await page.evaluate(() => (window as any).copied)).hash.slice(3),
  );
  expect(again.oloid.physical.open).toBeUndefined();
  expect(again.oloid.physical.radius).toBe(25);
});

test("a link's impossible print is refused by its field", () => {
  const path = "oloid.physical";
  const good = { ...defaultOloidPhysical };
  expect(oloidPhysicalLink(good, path)).toEqual(good);
  for (const [change, message] of [
    [{ radius: 0 }, "radius must be above 0"],
    [{ radius: 2001 }, "radius must be from 0 to 2000"],
    [{ tolerance: 0 }, "tolerance must be from 0.00001 to 10"],
    [{ strategy: "thirds" }, "strategy"],
    [{ support: 91 }, "support must be from 0 to 90"],
    [{ pins: { diameter: 0, depth: 2 } }, "pins.diameter must be above 0"],
    [{ extra: 1 }, "extra"],
  ] as const)
    expect(
      () => oloidPhysicalLink({ ...good, ...change }, path),
      JSON.stringify(change),
    ).toThrow(message);
  // A study saved before the workshop has none.
  expect(presetOloid(0).physical).toBeUndefined();
});

// The inks one drawing shows stay apart from each other and the page in every
// scheme and theme, and the legend shows the drawing's own.
test("the marks keep their own inks, and the legend names them", async ({
  page,
}) => {
  const channels = (hex: string) =>
    [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  for (const scheme of colorSchemes)
    for (const dark of [false, true]) {
      const inks = printInks(dark, scheme.id);
      // Those one drawing shows together.
      for (const roles of [
        ["halfA", "halfB", "line", "background"],
        ["surface", "support", "line", "halfB", "background"],
      ] as const)
        for (const [i, a] of roles.entries())
          for (const b of roles.slice(i + 1)) {
            const p = channels(inks[a]),
              q = channels(inks[b]);
            expect(
              Math.hypot(...p.map((v, k) => v - q[k])),
              `${scheme.id} ${dark} ${a} ${b}`,
            ).toBeGreaterThan(30);
          }
    }
  await page.emulateMedia({ colorScheme: "dark" });
  await openStudy(page);
  const w = await enter(page);
  await prepared(w);
  await field(w, "Print as").selectOption("whole");
  await prepare(w);
  await field(w, "Show").selectOption("track");
  const swatch = w
    .getByRole("list", { name: "The drawing's inks" })
    .locator("li", { hasText: "Supports touch here" })
    .locator(".paths-swatch");
  const drawn = track(w).locator('[data-mark="support"]').first();
  expect(
    await swatch.evaluate((e) => getComputedStyle(e).backgroundColor),
  ).toBe(await drawn.evaluate((e) => getComputedStyle(e).fill));
});

// The choice of drawing sits beside Reset view, and changing it moves
// neither.
test("choosing a drawing moves no control beside it", async ({ page }) => {
  await openStudy(page);
  const w = await enter(page);
  await prepared(w);
  const show = field(w, "Show"),
    reset = w.getByRole("button", { name: "Reset view" });
  const boxes = async () => [
    await show.boundingBox(),
    await reset.boundingBox(),
  ];
  const before = await boxes();
  for (const view of ["together", "open", "track", "bed"]) {
    await show.selectOption(view);
    expect(await boxes(), view).toEqual(before);
  }
});

// Cut open along the pins' plane, the assembled halves stand one on the
// other. The bed's layout, cut there, would keep one of them.
test("cut open, one half stands on the other", async ({ page }) => {
  await openStudy(page);
  const w = await enter(page);
  await prepared(w);
  await field(w, "Show").selectOption("open");
  await expect(canvas(w)).toHaveAttribute("data-show", "open");
  const halves = await canvas(w).evaluate((c: HTMLCanvasElement) => {
    const copy = document.createElement("canvas");
    copy.width = c.width;
    copy.height = c.height;
    const g = copy.getContext("2d")!;
    g.drawImage(c, 0, 0);
    const { data } = g.getImageData(0, 0, c.width, c.height);
    // Blue against red tells the two inks apart under any shading.
    const part = (sign: number) => {
      let n = 0,
        y = 0;
      for (let i = 0; i < data.length; i += 4)
        if (sign * (data[i + 2] - data[i]) > 20) {
          n++;
          y += Math.floor(i / 4 / c.width);
        }
      return { share: n / (c.width * c.height), y: y / n / c.height };
    };
    return { a: part(1), b: part(-1) };
  });
  expect(halves.a.share).toBeGreaterThan(0.05);
  expect(halves.b.share).toBeGreaterThan(0.05);
  // Half A lies above the cut, and half B below it.
  expect(halves.b.y - halves.a.y).toBeGreaterThan(0.1);
});

// Facets coarser than a quarter layer are marked on the track where a line
// would roll on a flat, and only then named in the legend.
test("coarse facets are marked on the track", async ({ page }) => {
  await openStudy(page);
  const w = await enter(page);
  await prepared(w);
  await field(w, "Show").selectOption("track");
  const flats = track(w).locator('[data-mark="facets"]');
  const named = w
    .getByRole("list", { name: "The drawing's inks" })
    .locator("li", { hasText: "Rolls on flats" });
  await expect(flats).toHaveCount(0);
  await expect(named).toHaveCount(0);
  await setLength(w, "Surface tolerance (mm)", "0.4");
  await expect(await prepare(w)).toHaveText(validated);
  expect(await flats.count()).toBeGreaterThan(4);
  await expect(named).toHaveCount(1);
  await expect(w.getByRole("list", { name: "Notes" })).toContainText(
    "Set the surface tolerance to 0.05 mm or less.",
  );
});

for (const size of splitSizes)
  test(`the workshop opens split at ${size.width} × ${size.height}, with both its drawings' controls in view`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await openStudy(page);
    const w = await enter(page);
    await prepared(w);
    const parts = {
      back: w.getByRole("button", { name: "Return to study", exact: true }),
      aspect: 4 / 3,
      least: 130,
      inView: [field(w, "Show"), w.getByRole("button", { name: "Reset view" })],
      first: w.locator(".workspace-panel :is(input, select)").first(),
    };
    await checkSplitWorkspace(page, w, { ...parts, drawings: canvas(w) });
    // The menu is wide enough for its longest choice, at the size an iPhone
    // sets it.
    expect(
      await field(w, "Show").evaluate((e) => {
        e.style.fontSize = "16px";
        const given = e.getBoundingClientRect().width;
        const free = e.cloneNode(true) as HTMLElement;
        free.style.cssText +=
          ";position:absolute;width:max-content;max-width:none;flex:none";
        e.parentElement!.append(free);
        const wanted = free.getBoundingClientRect().width;
        free.remove();
        return wanted - given;
      }),
    ).toBeLessThanOrEqual(1);
    await field(w, "Show").selectOption("track");
    await expect(track(w)).toBeVisible();
    for (const l of [track(w), ...parts.inView]) {
      const box = (await l.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(size.width);
      expect(box.y + box.height).toBeLessThanOrEqual(size.height);
    }
  });

test("an upright phone leads with the drawing and never scrolls sideways", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await openStudy(page);
  const w = await enter(page);
  await prepared(w);
  for (const strategy of ["halves", "whole"]) {
    await field(w, "Print as").selectOption(strategy);
    await expect(await prepare(w)).toHaveText(validated);
    for (const view of ["bed", "track"]) {
      await field(w, "Show").selectOption(view);
      expect(
        await w.evaluate((e) => e.scrollWidth - e.clientWidth),
      ).toBeLessThanOrEqual(0);
    }
  }
  const show = (await field(w, "Show").boundingBox())!;
  const reset = (await w
    .getByRole("button", { name: "Reset view" })
    .boundingBox())!;
  expect(show.x + show.width).toBeLessThanOrEqual(reset.x);
});
