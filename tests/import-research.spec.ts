// #583 research: high-detail curve import behind ?research=583. Without the
// parameter, Draw a loop refuses the reported presets as on main.
import { test, expect, type Page } from "@playwright/test";
import { choosePreset } from "./helpers";
import { settled } from "./gallery-helpers";
import { openFit } from "./fourier-fit-checks";
import { presets } from "../web/presets";

const loops = presets.findIndex((p) => p.title === "Loops upon loops");
const ripples = presets.findIndex(
  (p) => p.title === "Ripples hidden between samples",
);

async function importPreset(page: Page, index: number, research = true) {
  await page.goto(research ? "/?research=583" : "/");
  await choosePreset(page, index);
  await settled(page);
  const dialog = await openFit(page);
  return dialog;
}

const useCurve = (dialog: ReturnType<Page["locator"]>) =>
  dialog.getByRole("button", { name: "Use current curve", exact: true });

async function definition(page: Page) {
  return JSON.parse((await page.locator("#artwork desc").textContent())!);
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

test("without the research parameter, the reported presets still refuse", async ({
  page,
}) => {
  const dialog = await importPreset(page, loops, false);
  await expect(dialog.getByTestId("import-research")).toHaveCount(0);
  await useCurve(dialog).click();
  await expect(dialog.getByText(/within 4096 outline points/)).toBeVisible();
  await expect(dialog.getByTestId("import-research-readout")).toHaveCount(0);
});

test("the source parameter imports Loops upon loops with its own terms", async ({
  page,
}) => {
  const dialog = await importPreset(page, loops);
  await expect(dialog.getByTestId("import-research")).toBeVisible();
  await useCurve(dialog).click();
  const adopt = dialog.getByRole("button", { name: "Adopt fitted study" });
  await expect(adopt).toBeEnabled({ timeout: 30_000 });
  const readout = dialog.getByTestId("import-research-readout");
  await expect(readout).toContainText("source parameter");
  await expect(readout).toContainText("6 terms available");
  await expect(readout).toContainText("fastest selected 256");
  await expect(readout).toContainText("refused: frequency 256");
  // The independent check reads a rounding-sized error, as e-notation.
  await expect(readout).toContainText(/Independent error[0-9.]+e−1[3-6] of/);
  await expect(dialog.getByText(/7,145 \/ 16,384 points/)).toBeVisible();
  await adopt.click();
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
  // Drawn as finely as the preset itself is.
  expect(adopted.samples).toBe(8193);
});

test("Ripples hidden between samples comes back as two terms", async ({
  page,
}) => {
  const dialog = await importPreset(page, ripples);
  await useCurve(dialog).click();
  await expect(
    dialog.getByRole("button", { name: "Adopt fitted study" }),
  ).toBeEnabled({ timeout: 30_000 });
  const readout = dialog.getByTestId("import-research-readout");
  await expect(readout).toContainText("3 terms available");
  await expect(readout).toContainText("fastest selected 233");
  await dialog.getByRole("button", { name: "Adopt fitted study" }).click();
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
});

test("analytic terms refuse an expression rather than substituting", async ({
  page,
}) => {
  const dialog = await importPreset(page, ripples);
  await dialog
    .getByLabel("Representation", { exact: true })
    .selectOption("analytic");
  await useCurve(dialog).click();
  await expect(
    dialog.getByText(/analytic terms need a Fourier, Lissajous or roulette/i),
  ).toBeVisible({ timeout: 30_000 });
  await expect(
    dialog.getByRole("button", { name: "Adopt fitted study" }),
  ).toBeDisabled();
});

test("arc length at the raised caps imports, and its error is visible", async ({
  page,
}) => {
  const dialog = await importPreset(page, loops);
  await dialog
    .getByLabel("Representation", { exact: true })
    .selectOption("arc-length");
  await useCurve(dialog).click();
  await expect(
    dialog.getByRole("button", { name: "Adopt fitted study" }),
  ).toBeEnabled({ timeout: 30_000 });
  const readout = dialog.getByTestId("import-research-readout");
  await expect(readout).toContainText("arc length");
  // About 1% of the extent: arc length needs far more than 16 terms here.
  await expect(readout).toContainText(/Independent error0\.01\d* of/);
});

test("an edit refits the polygon by arc length; undo restores the source import", async ({
  page,
}) => {
  const dialog = await importPreset(page, loops);
  await useCurve(dialog).click();
  await expect(
    dialog.getByRole("button", { name: "Adopt fitted study" }),
  ).toBeEnabled({ timeout: 30_000 });
  const readout = dialog.getByTestId("import-research-readout");
  await expect(readout).toContainText("source parameter");
  const capture = dialog.getByTestId("stroke-reference");
  await capture.focus();
  await capture.press("ArrowUp");
  await expect(readout).toContainText("arc length of the outline polygon", {
    timeout: 30_000,
  });
  await expect(readout).toContainText("correction");
  await dialog
    .getByRole("button", { name: "Undo correction", exact: true })
    .click();
  await expect(readout).toContainText("source parameter", { timeout: 30_000 });
  await expect(readout).toContainText("undo");
  await expect(readout).toContainText("6 terms available");
});
