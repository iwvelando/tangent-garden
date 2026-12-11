import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { readModel } from "./threemf";

// The finite fractal relief research preview (#562), through the real
// worker: Make physical appears in the recursive geometry and Mandelbrot
// and Julia headers only behind ?research=562; the relief workshop opens
// over them with the source's own controls; a Sierpiński generation and a
// Julia set's equipotentials prepare, validate and save a 3MF that reads
// back independently with the source's provenance; a level that reaches
// undecided samples is refused validation; Cancel ends a job; returning
// leaves the preview as it was. The mathematics are physical/fractal_test.go's.

const workshop = (page: Page) =>
  page.getByRole("dialog", { name: "A printable relief" });
const field = (w: Locator, name: string) => w.getByLabel(name, { exact: true });
const validated = "Validated: every required check passes.";

async function prepared(w: Locator) {
  await expect(w.locator(".lace-workshop-view")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 90_000 },
  );
  const verdict = w.locator(".lace-workshop-verdict");
  await expect(verdict).toBeVisible({ timeout: 90_000 });
  await expect(
    w.getByRole("region", { name: "Solid report" }),
  ).not.toHaveAttribute("data-stale");
  return verdict;
}

async function openExample(
  page: Page,
  kind: "recursive" | "escape",
  title: string,
  research = true,
) {
  await page.goto(research ? "/?research=562" : "/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  await gallery
    .locator(`[data-${kind}-example][data-example-title="${title}"]`)
    .click();
  await gallery.waitFor({ state: "hidden" });
}

test("Make physical appears only behind the research parameter", async ({
  page,
}) => {
  await openExample(page, "recursive", "Triangles made of triangles", false);
  const preview = page.getByRole("dialog", { name: /Sierpiński triangle/ });
  await expect(preview).toBeVisible();
  await expect(
    preview.getByRole("button", { name: "Make physical…" }),
  ).toHaveCount(0);
  await openExample(page, "escape", "Douady's rabbit", false);
  await expect(
    page.getByRole("button", { name: "Make physical…" }),
  ).toHaveCount(0);
});

test("a Sierpiński generation prints as exact outlines and saves its provenance", async ({
  page,
}) => {
  await openExample(page, "recursive", "Triangles made of triangles");
  const preview = page.getByRole("dialog", { name: /Sierpiński triangle/ });
  await preview.getByRole("button", { name: "Make physical…" }).click();
  const w = workshop(page);
  await expect(field(w, "Figure")).toHaveValue("sierpinski");
  // Generation 3 at ratio 1/2 fits the default 120 mm plaque.
  await field(w, "Generation").selectOption("3");
  // The title follows the source as edited.
  await expect(w.locator(".eyebrow").first()).toContainText(
    "Sierpiński triangle generation 3",
  );
  await w.getByRole("button", { name: "Prepare solid" }).click();
  await expect(await prepared(w)).toHaveText(validated);
  const report = w.getByTestId("fractal-report");
  await expect(report).toContainText(
    "27 pieces, 27 outlines of 81 exact points",
  );
  await expect(report).toContainText("recursive/1");
  const download = page.waitForEvent("download");
  await w.getByRole("button", { name: "Save 3MF ↓" }).click();
  const file = await (await download).path();
  const settings = readModel(await readFile(file!)).settings;
  expect(settings.source.kind).toBe("polyline");
  expect(settings.source.polylines).toHaveLength(27);
  expect(settings.source.provenance.adapter).toBe("fractal-relief/0");
  expect(settings.source.provenance.source.recursive).toEqual({
    family: "sierpinski",
    generation: 3,
    ratio: 0.5,
  });
  // Generation 5 is physically undersized: its holes fail.
  await field(w, "Generation").selectOption("5");
  await w.getByRole("button", { name: "Prepare solid" }).click();
  await expect(await prepared(w)).not.toHaveText(validated);
  await w.getByRole("button", { name: "Return to study" }).click();
  await expect(w).toHaveCount(0);
  await expect(preview).toBeVisible();
  await expect(
    preview.getByRole("button", { name: "Make physical…" }),
  ).toBeFocused();
});

test("a Julia set prints as a named level set; an unresolved level fails", async ({
  page,
}) => {
  await openExample(page, "escape", "Douady's rabbit");
  await page.getByRole("button", { name: "Make physical…" }).click();
  const w = workshop(page);
  // Opening prepares at once.
  await expect(await prepared(w)).toHaveText(validated);
  // One level of the distance estimate, hugging the set.
  const levels = w.getByRole("list", { name: "Contour levels" });
  await expect(levels.getByRole("listitem")).toHaveCount(1);
  await expect(levels).toContainText("E = ");
  await expect(w.getByTestId("fractal-report")).toContainText("escape/1");
  await expect(w.getByTestId("fractal-report")).toContainText("Julia plane");
  // The other plane recomputes the source from its own view.
  await field(w, "Plane").selectOption("parameter");
  await w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await expect(await prepared(w)).toHaveText(validated);
  await expect(w.getByTestId("fractal-report")).toContainText(
    "Mandelbrot plane",
  );
  // Its view is the Mandelbrot pane's as framed, not the Julia pane's.
  const view = JSON.parse(
    (await w.getByTestId("fractal-report").getAttribute("data-view"))!,
  );
  expect(view).toEqual({
    center: { x: -0.65, y: 0 },
    span: 3.3,
    width: 4096,
    height: 4096,
  });
  await field(w, "Plane").selectOption("dynamical");
  // A level deep enough to meet samples the cap left without a value is
  // left open there, and its check fails rather than close it.
  await field(w, "Field").selectOption("smooth");
  await field(w, "Iterations").selectOption("64");
  const first = field(w, "First level");
  await first.fill("20");
  await first.blur();
  await field(w, "Levels").selectOption("1");
  await w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await expect(await prepared(w)).not.toHaveText(validated);
  await expect(levels).toContainText("into samples without a value");
});

test("cancel ends a job; nothing is applied", async ({ page }) => {
  await openExample(page, "escape", "Douady's rabbit");
  await page.getByRole("button", { name: "Make physical…" }).click();
  const w = workshop(page);
  await prepared(w);
  await field(w, "Samples across").selectOption("4096");
  await field(w, "Iterations").selectOption("2048");
  await w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await w.getByRole("button", { name: "Cancel" }).click();
  await expect(w.getByRole("status").first()).toContainText("Canceled");
  await expect(w.getByRole("region", { name: "Solid report" })).toHaveAttribute(
    "data-stale",
    "true",
  );
});
