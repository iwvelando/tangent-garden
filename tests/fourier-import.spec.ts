// Use current curve fits a closed source in its own parameter by default,
// with exact terms where the source has them, and states the limit of each
// onward action a selection exceeds.
import { test, expect, type Locator, type Page } from "@playwright/test";
import { choosePreset } from "./helpers";
import { settled } from "./gallery-helpers";
import { leafFit, openFit } from "./fourier-fit-checks";
import { presets } from "../web/presets";
import {
  defaultShorten,
  loopSource,
  shortenRequest,
} from "../web/shorten/model";

const loops = presets.findIndex((p) => p.title === "Loops upon loops");
const ripples = presets.findIndex(
  (p) => p.title === "Ripples hidden between samples",
);

async function importPreset(page: Page, index: number) {
  await page.goto("/");
  await choosePreset(page, index);
  await settled(page);
  const dialog = await openFit(page);
  await dialog
    .getByRole("button", { name: "Use current curve", exact: true })
    .click();
  await expect(adopt(dialog)).toBeEnabled({ timeout: 30_000 });
  return dialog;
}

const adopt = (dialog: Locator) =>
  dialog.getByRole("button", { name: "Adopt fitted study", exact: true });
const parameter = (dialog: Locator) =>
  dialog.getByLabel("Fit parameter", { exact: true });
const error = (dialog: Locator) => dialog.getByTestId("fit-error");
const terms = (dialog: Locator) =>
  dialog.getByLabel("Total terms", { exact: true });
const action = (dialog: Locator, name: string) =>
  dialog.getByRole("button", { name, exact: true });

async function definition(page: Page) {
  return JSON.parse((await page.locator("#artwork desc").textContent())!);
}

// The relative error the readout shows, as a number.
async function relativeError(dialog: Locator) {
  const text = (await error(dialog).textContent())!.replace(/−/g, "-");
  if (text.includes("no error where checked")) return 0;
  return Number(/error at most ([0-9.e+-]+) of the extent/.exec(text)![1]);
}

type T = { frequency: number; radius: number; phase: number };
function byFrequency(terms: T[]) {
  const out = new Map<number, [number, number]>();
  for (const t of terms) {
    const [x, y] = out.get(t.frequency) ?? [0, 0];
    out.set(t.frequency, [
      x + t.radius * Math.cos(t.phase),
      y + t.radius * Math.sin(t.phase),
    ]);
  }
  return out;
}
function expectSameCurve(got: T[], want: T[], tolerance: number) {
  const g = byFrequency(got),
    w = byFrequency(want);
  for (const [f, [x, y]] of w) {
    const [gx, gy] = g.get(f) ?? [0, 0];
    expect(Math.hypot(gx - x, gy - y), `frequency ${f}`).toBeLessThan(
      tolerance,
    );
  }
  for (const [f, [x, y]] of g)
    if (!w.has(f))
      expect(Math.hypot(x, y), `extra frequency ${f}`).toBeLessThan(tolerance);
}

test("Loops upon loops comes back as its own terms, drawn as finely as the preset", async ({
  page,
}) => {
  const dialog = await importPreset(page, loops);
  await expect(parameter(dialog)).toHaveValue("source");
  await expect(error(dialog)).toContainText("The curve's own terms, exact");
  // Rounding, as e-notation.
  expect(await relativeError(dialog)).toBeLessThan(1e-13);
  await expect(dialog.getByText(/7,145 \/ 16,384 points/)).toBeVisible();
  await terms(dialog).selectOption("16");
  await expect(adopt(dialog)).toBeEnabled({ timeout: 30_000 });
  await adopt(dialog).click();
  await settled(page);
  await expect
    .poll(async () => (await definition(page)).curve.terms.length)
    .toBe(6);
  const adopted = await definition(page);
  expectSameCurve(
    adopted.curve.terms,
    presets[loops].config.curve.terms,
    1e-12,
  );
  expect(adopted.samples).toBe(8193);
});

// The adopted study is an ordinary Fourier study: its link carries the
// terms and the samples, and opens them unchanged.
test("an adopted import's link opens it as adopted", async ({ page }) => {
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
  const dialog = await importPreset(page, ripples);
  await adopt(dialog).click();
  await settled(page);
  await expect
    .poll(async () => (await definition(page)).curve.format)
    .toBe("fourier");
  const adopted = await definition(page);
  await page.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => typeof (window as any).copied))
    .toBe("string");
  const link: string = await page.evaluate(() => (window as any).copied);
  await page.goto("/");
  await page.goto(
    new URL(link).pathname + new URL(link).search + new URL(link).hash,
  );
  await settled(page);
  const opened = await definition(page);
  expect(opened.curve.terms).toEqual(adopted.curve.terms);
  expect(opened.samples).toBe(adopted.samples);
});

test("Ripples hidden between samples comes back as two terms, sampled in its own parameter", async ({
  page,
}) => {
  const dialog = await importPreset(page, ripples);
  await expect(error(dialog)).toContainText(
    "Sampled in the curve's own parameter",
  );
  expect(await relativeError(dialog)).toBeLessThan(1e-13);
  await expect(dialog.getByText(/8,193 \/ 16,384 points/)).toBeVisible();
  await adopt(dialog).click();
  await settled(page);
  await expect
    .poll(async () => (await definition(page)).curve.format)
    .toBe("fourier");
  const adopted = await definition(page);
  expectSameCurve(
    adopted.curve.terms,
    [
      { frequency: 1, radius: 1, phase: 0 },
      { frequency: 233, radius: 0.03, phase: 0 },
    ],
    1e-12,
  );
  expect(adopted.samples).toBe(32 * 233 + 1);
});

test("arc length is a named choice, never substituted, and its error shows", async ({
  page,
}) => {
  const dialog = await importPreset(page, loops);
  await parameter(dialog).selectOption("arc-length");
  await expect(error(dialog)).toContainText("Fitted by arc length", {
    timeout: 30_000,
  });
  await expect(adopt(dialog)).toBeEnabled({ timeout: 30_000 });
  // About 1% of the extent at eight terms: arc length needs far more here.
  expect(await relativeError(dialog)).toBeGreaterThan(5e-3);
  await parameter(dialog).selectOption("source");
  await expect(error(dialog)).toContainText("exact", { timeout: 30_000 });
  // A drawing has no parameter of its own to choose.
  await page.goto("/");
  const leaf = await leafFit(page, 8);
  await expect(parameter(leaf)).toHaveCount(0);
  await expect(error(leaf)).toContainText("Fitted by arc length");
});

test("an edit refits the polygon by arc length; undo restores the source's own terms", async ({
  page,
}) => {
  const dialog = await importPreset(page, loops);
  const capture = dialog.getByTestId("stroke-reference");
  await capture.focus();
  await capture.press("ArrowUp");
  await expect(error(dialog)).toContainText(
    "Arc length of the edited outline",
    { timeout: 30_000 },
  );
  await expect(parameter(dialog)).toBeDisabled();
  await expect(parameter(dialog)).toHaveValue("arc-length");
  await dialog
    .getByRole("button", { name: "Undo correction", exact: true })
    .click();
  await expect(error(dialog)).toContainText("The curve's own terms, exact", {
    timeout: 30_000,
  });
  await expect(parameter(dialog)).toBeEnabled();
  // Restore after an edit imports the source again too, and an edit undone
  // while it is still fitting leaves no trace.
  await capture.press("ArrowUp");
  await expect(error(dialog)).toContainText("edited outline", {
    timeout: 30_000,
  });
  await capture.press("ArrowDown");
  await dialog
    .getByRole("button", { name: "Undo correction", exact: true })
    .click();
  await expect(adopt(dialog)).toBeEnabled({ timeout: 30_000 });
  await expect(error(dialog)).toContainText("edited outline");
  await dialog
    .getByRole("button", { name: "Restore original outline", exact: true })
    .click();
  await expect(error(dialog)).toContainText("The curve's own terms, exact", {
    timeout: 30_000,
  });
});

test("an action beyond its ±64 waits and says why; fewer terms open it", async ({
  page,
}) => {
  const dialog = await importPreset(page, loops);
  await terms(dialog).selectOption("6");
  await expect(adopt(dialog)).toBeEnabled({ timeout: 30_000 });
  const note = dialog.locator(".fit-limit-note");
  await expect(note).toHaveText(
    "Smoothing, weaving and following its roots take frequencies within ±64: choose 5 terms or fewer.",
  );
  for (const name of [
    "Weave into lace",
    "Smooth into a circle",
    "Follow its roots",
  ])
    await expect(action(dialog, name)).toBeDisabled();
  await terms(dialog).selectOption("5");
  await expect(adopt(dialog)).toBeEnabled({ timeout: 30_000 });
  await expect(note).toHaveCount(0);
  await expect(action(dialog, "Weave into lace")).toBeEnabled();
  await action(dialog, "Weave into lace").click();
  const lace = page.getByRole("dialog", { name: "Hyperbolic lace" });
  await expect(lace.getByTestId("lace-loop-note")).toHaveText(
    /^Your loop, 5 terms\./,
    { timeout: 30_000 },
  );
});

test("Follow its roots takes the five terms within its limit", async ({
  page,
}) => {
  const dialog = await importPreset(page, loops);
  await terms(dialog).selectOption("5");
  await expect(adopt(dialog)).toBeEnabled({ timeout: 30_000 });
  await action(dialog, "Follow its roots").click();
  await expect(page).toHaveURL(/study=4d/);
  await expect(page.locator(".tesseract-stage")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await expect(page.locator(".loop-entry")).toHaveText(/^Your loop, 5 terms\./);
  const meta = JSON.parse(
    (await page.locator("#tesseract-artwork > desc").textContent())!,
  );
  expect(meta.config.root.terms).toHaveLength(5);
  expect(
    Math.max(...meta.config.root.terms.map((t: T) => Math.abs(t.frequency))),
  ).toBe(64);
});

// Shortening evolves an outline of at most 4,096 points; an imported one can
// hold 16,384. Smoothing a selection within ±64 then offers the outline only
// when Shortening can take it, and says why when it cannot.
test("Shortening offers an imported outline only within its own point limit", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await choosePreset(page, ripples);
  await settled(page);
  await page
    .getByRole("combobox", { name: "Definition", exact: true })
    .selectOption("polar");
  // A simple ringed loop, finer than 4,096 points can follow.
  await page.getByLabel("r(t)", { exact: true }).fill("1 + 0.05*cos(200*t)");
  await settled(page);
  const dialog = await openFit(page);
  await dialog
    .getByRole("button", { name: "Use current curve", exact: true })
    .click();
  await expect(adopt(dialog)).toBeEnabled({ timeout: 30_000 });
  await expect(dialog.getByText(/4,241 \/ 16,384 points/)).toBeVisible();
  await terms(dialog).selectOption("2");
  await expect(adopt(dialog)).toBeEnabled({ timeout: 30_000 });
  await action(dialog, "Smooth into a circle").click();
  const smoothing = page.getByRole("dialog", {
    name: "Curves that smooth themselves",
  });
  const loop = smoothing.getByLabel("Your loop", { exact: true });
  await expect(loop).toHaveValue("terms", { timeout: 30_000 });
  const drawn = loop.locator("option").last();
  await expect(drawn).toHaveText("As drawn, 4,241 points (at most 4,096)");
  await expect(drawn).toBeDisabled();
});

// A study that chose its outline before a longer one arrived, as when Draw a
// loop opened from Shortening returns an import, evolves the terms instead.
test("an outline beyond Shortening's points evolves as its terms", () => {
  const ring = (n: number) =>
    Array.from({ length: n }, (_, j) => ({
      x: Math.cos((2 * Math.PI * j) / n),
      y: Math.sin((2 * Math.PI * j) / n),
    }));
  const loopTerms = [
    { frequency: 0, radius: 0, phase: 0 },
    { frequency: 1, radius: 1, phase: 0 },
  ];
  const study = (n: number) => ({
    ...defaultShorten,
    family: "loop" as const,
    loopTerms,
    loopPoints: ring(n),
    loopSource: "outline" as const,
  });
  expect(loopSource(study(4096))).toBe("outline");
  expect(shortenRequest(study(4096), [0]).loop?.loop.points).toHaveLength(4096);
  expect(loopSource(study(4097))).toBe("terms");
  expect(shortenRequest(study(4097), [0]).loop?.loop).toEqual({
    terms: loopTerms,
  });
});
