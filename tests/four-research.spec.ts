import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { chooseNotebook, choosePreset } from "./helpers";
import { readModel, unzip } from "./threemf";

// #550 research preview, behind ?research=550: true 4D sections and
// projected frameworks through the real worker. The gate, a section saved
// and read back with its incidence, a refusal under its field, a
// framework's provenance, the crossing policy, the notebook's own study,
// and the 3D camera leaving the print unchanged while the 4D rotation
// changes it. The mathematics are engine4/print_test.go's and
// physical/section_test.go's and framework_test.go's.

const preview = (page: Page) =>
  page.getByRole("dialog", { name: "True sections and projected frameworks" });
async function settled(d: Locator) {
  await expect(d.locator(".paths-view")).not.toHaveAttribute(
    "aria-busy",
    "true",
    { timeout: 60_000 },
  );
  await expect(d.locator(".paths-verdict")).toBeVisible();
  await expect(d.locator(".paths-verdict")).not.toContainText("previous");
}
async function saved(page: Page, d: Locator) {
  const download = page.waitForEvent("download");
  await d.getByRole("button", { name: "Save 3MF" }).click();
  const file = await download;
  const bytes = await readFile((await file.path())!);
  return { name: file.suggestedFilename(), bytes, model: readModel(bytes) };
}
const validated = "Validated: every required check passes.";

test("the preview and its notebook entry appear only with the gate", async ({
  page,
}) => {
  await page.goto("/");
  await chooseNotebook(page, "4d");
  await choosePreset(page, { label: "A crystal meeting its own dual" });
  await expect(
    page.getByRole("button", { name: "Browse notebook examples" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Make physical (research)…" }),
  ).toHaveCount(0);
  await expect(preview(page)).toHaveCount(0);
});

test("a section, its refusals, a framework and its crossings", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await page.goto("/?research=550");
  const d = preview(page);
  await settled(d);
  await expect(d.getByLabel("Case")).toHaveValue("meeting-dual-24");
  await expect(d.locator(".paths-verdict")).toHaveText(validated);
  const facts = d.getByTestId("four-provenance");
  await expect(facts).toContainText(
    "32 vertices, 48 edges and 18 facets, V − E + F = 2",
  );
  const gem = await saved(page, d);
  expect(gem.name).toBe("meeting-dual-24-section.3mf");
  expect(gem.model.unit).toBe("millimeter");
  expect(gem.model.bodies).toBe(1);
  expect(gem.model.settings).toMatchObject({
    size: 80,
    orientation: "auto",
    source: { configuration: "primal", section: { object: "cell24" } },
  });
  expect(Math.max(...gem.model.size)).toBeCloseTo(80, 6);
  expect(gem.model.low).toBe(0);
  // The section's own incidence travels in the file.
  const xml = unzip(gem.bytes).get("3D/3dmodel.model")!.toString("utf8");
  const source = JSON.parse(
    xml
      .match(/<metadata name="tg:source">([^<]*)</)![1]
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&"),
  );
  expect(source.facets).toBe(18);
  expect(source.facetCells).toHaveLength(18);
  expect(source.origins).toHaveLength(32);

  // The dual's section by the same plane.
  await d.getByLabel("Section of").selectOption("dual");
  await settled(d);
  await expect(d.locator(".paths-verdict")).toHaveText(validated);
  await expect(facts).toContainText("The dual 24-cell's section");

  // Beyond the dual 24-cell the plane misses: refused under the offset,
  // the last solid still drawn.
  const offset = d.getByLabel("Offset h");
  await offset.fill("1.2");
  await offset.blur();
  await expect(offset).toHaveAttribute("aria-invalid", "true");
  await expect(
    d.locator(".field").filter({ hasText: "Offset h" }).getByRole("alert"),
  ).toContainText("The plane misses the dual 24-cell");
  await expect(d.locator(".paths-verdict")).toContainText("Refused");

  // The tesseract's Schlegel diagram: joined only at its vertices.
  await d.getByLabel("Case").selectOption("cube-within-cube");
  await settled(d);
  await expect(d.locator(".paths-verdict")).toHaveText(validated);
  await expect(facts).toContainText(
    "32 edges of the perspective shadow, joined at 96 pairs where they meet in four dimensions, at 16 source points",
  );
  await expect(d.locator(".paths-canvas")).toHaveAttribute(
    "data-kind",
    "framework",
  );

  // The heart of a cell: two crossings the shadow makes, joined and
  // labeled, or refused.
  await d.getByLabel("Case").selectOption("heart-of-a-cell");
  await settled(d);
  await expect(d.locator(".paths-verdict")).toHaveText(validated);
  await expect(d.getByTestId("four-manufactured").locator("li")).toHaveCount(2);
  await expect(d.getByTestId("four-manufactured")).toContainText("Spoke to");
  await d.getByLabel("Where the shadow crosses").selectOption("refuse");
  await settled(d);
  await expect(d.locator(".paths-verdict")).toContainText(
    "Not validated: clearance between curves",
  );
  await expect(d.getByTestId("four-crossings").locator("li")).toHaveCount(2);
  await expect(d.getByTestId("four-manufactured")).toHaveCount(0);

  // Seen end on, an edge is a point: the source is refused by name.
  await d.getByLabel("Case").selectOption("end-on");
  await expect(d.getByRole("alert")).toContainText("is seen end on");

  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(preview(page)).toHaveCount(0);
});

test("the study's own section: the 3D camera never reaches the print, the 4D rotation does", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await page.goto("/?research=550");
  await preview(page).getByRole("button", { name: "Return to study" }).click();
  await chooseNotebook(page, "4d");
  await choosePreset(page, { label: "A crystal meeting its own dual" });
  const entry = page.getByRole("button", { name: "Make physical (research)…" });
  const open = async () => {
    await entry.click();
    const d = preview(page);
    await settled(d);
    await expect(d.getByLabel("Case")).toHaveValue("study");
    return d;
  };
  let d = await open();
  await expect(d.locator(".paths-verdict")).toHaveText(validated);
  // The notebook's preset is the corpus case.
  await expect(d.getByTestId("four-provenance")).toContainText(
    "32 vertices, 48 edges and 18 facets",
  );
  const before = await saved(page, d);
  await d.getByRole("button", { name: "Return to study" }).click();

  // Turn the notebook's 3D camera to a named view: the print is the same
  // file, byte for byte.
  await page
    .locator(".app:visible")
    .getByRole("button", { name: "Top", exact: true })
    .click();
  d = await open();
  const after = await saved(page, d);
  expect(after.bytes.equals(before.bytes)).toBe(true);

  // A 4D rotation edit changes it.
  await d.locator("summary", { hasText: "4D rotation" }).click();
  const xw = d.getByLabel("Angle xw");
  await xw.fill("0.8");
  await xw.blur();
  // The edit reaches the request once Go has read it; the drawing is busy
  // for at least the quarter second before it prepares.
  await expect(d.locator(".paths-view")).toHaveAttribute("aria-busy", "true");
  await settled(d);
  const turned = await saved(page, d);
  expect(turned.bytes.equals(before.bytes)).toBe(false);
  expect(turned.model.settings).toMatchObject({
    source: { section: { angles: [0.3, 0.2, 0.1, 0.8, 0.5, 0.3] } },
  });
});
