import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { readModel, unzip } from "./threemf";

// The finite recursive solid research preview (#564), through the real
// worker: it opens only behind ?research=564; the opening solid stands on
// its corner on a disk and validates; Cancel ends a generation-4 job and
// nothing is applied; an edit makes the drawing stale until prepared again;
// the saved 3MF reads back independently with the construction's counts;
// a face stance drops the base and shows the tunnels' overhang; and the
// web cutoff refuses validation one step below the profile's wall. The
// mathematics are engine3/recursive and physical/recursive_test.go's.

const preview = (page: Page) =>
  page.getByRole("dialog", { name: "A finite Menger construction" });
const field = (w: Locator, name: string) => w.getByLabel(name, { exact: true });
const validated = "Validated: every required check passes.";

async function prepared(w: Locator) {
  await expect(w.locator(".paths-view")).toHaveAttribute("aria-busy", "false", {
    timeout: 90_000,
  });
  await expect(w.locator(".paths-canvas")).not.toHaveAttribute("data-stale");
  await expect(w.locator(".paths-verdict")).toBeVisible({ timeout: 90_000 });
  return w.locator(".paths-verdict");
}
async function prepare(w: Locator) {
  await w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  return prepared(w);
}
async function setLength(w: Locator, name: string, value: string) {
  const input = field(w, name);
  await input.fill(value);
  await input.blur();
}

test("the preview opens only behind its research parameter", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".app:visible").first()).toBeVisible();
  await expect(preview(page)).toHaveCount(0);
  await page.goto("/?research=564");
  const w = preview(page);
  await expect(await prepared(w)).toHaveText(validated);
  await expect(w.locator(".paths-canvas")).toHaveAttribute(
    "data-triangles",
    String(2 * (2 * 8000 + 4 * 512)),
  );
  await expect(w.getByTestId("recursive-provenance")).toContainText(
    "8,000 cells of 3 mm",
  );
  await expect(w.getByRole("list", { name: "The solid" })).toContainText(
    "Exposed by generation 3",
  );
  await w.getByRole("button", { name: "Close preview" }).click();
  await expect(preview(page)).toHaveCount(0);
});

test("cancel ends a deep job; an edit is stale until prepared", async ({
  page,
}) => {
  await page.goto("/?research=564");
  const w = preview(page);
  await prepared(w);
  await field(w, "Generation").selectOption("4");
  await expect(w.locator(".paths-canvas")).toHaveAttribute(
    "data-stale",
    "true",
  );
  await expect(w.getByRole("button", { name: /^Save 3MF/ })).toBeDisabled();
  await w.getByRole("button", { name: "Prepare solid" }).click();
  await expect(w.getByRole("button", { name: "Cancel" })).toBeEnabled();
  await w.getByRole("button", { name: "Cancel" }).click();
  await expect(w.getByRole("status")).toHaveText(
    "Canceled; nothing was prepared. Settings changed: prepare again before saving.",
  );
  await expect(w.locator(".paths-canvas")).toHaveAttribute(
    "data-stale",
    "true",
  );
  // The last prepared solid, generation 3, is still what is drawn.
  await expect(w.getByTestId("recursive-provenance")).toContainText(
    "Generation 3",
  );
});

test("the saved file is the solid, with its construction", async ({ page }) => {
  await page.goto("/?research=564");
  const w = preview(page);
  await field(w, "Generation").selectOption("2");
  await expect(await prepare(w)).toHaveText(validated);
  const download = page.waitForEvent("download");
  await w.getByRole("button", { name: /^Save 3MF/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("menger-generation-2-81mm-corner.3mf");
  const bytes = await readFile((await file.path())!);
  const model = readModel(bytes);
  expect(model.unit).toBe("millimeter");
  expect(model.parts).toBe(2);
  expect(model.settings.source).toEqual({
    name: "Menger construction, generation 2",
    family: "menger",
    depth: 2,
  });
  // Standing on a corner on its base: a√3 tall above the base's top.
  const base = 4 - 3;
  expect(model.size[2]).toBeCloseTo(81 * Math.sqrt(3) + base, 6);
  const xml = unzip(bytes).get("3D/3dmodel.model")!.toString("utf8");
  const source = JSON.parse(
    xml
      .match(/<metadata name="tg:source">([^<]*)</)![1]
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&"),
  );
  expect(source).toMatchObject({
    family: "menger",
    depth: 2,
    cells: 400,
    squares: 1056,
    genus: 81,
    cell: 9,
  });
  // The first part is the solid drawn, its triangles those the drawing
  // counts; the second is the base.
  const meshes = xml.split("<mesh>").slice(1);
  expect(meshes).toHaveLength(2);
  expect([...meshes[0].matchAll(/<triangle /g)].length).toBe(
    Number(await w.locator(".paths-canvas").getAttribute("data-triangles")),
  );
  expect(
    Number(await w.locator(".paths-canvas").getAttribute("data-triangles")),
  ).toBe(2 * (2 * 400 + 4 * 64));
});

test("a face stance drops the base and shows the tunnels' overhang", async ({
  page,
}) => {
  await page.goto("/?research=564");
  const w = preview(page);
  await prepared(w);
  await field(w, "Stand on").selectOption("face");
  await expect(field(w, "Stand on a disk base")).not.toBeChecked();
  await expect(await prepare(w)).toHaveText(validated);
  const overhang = w.getByRole("list", { name: "Notes" }).locator("li");
  await expect(overhang).toHaveAttribute("data-status", "warn");
  await expect(overhang).toContainText("the widest bridging 27 mm");
  await field(w, "Stand on").selectOption("corner");
  await expect(field(w, "Stand on a disk base")).toBeChecked();
});

test("the web cutoff is the profile's wall", async ({ page }) => {
  await page.goto("/?research=564");
  const w = preview(page);
  await prepared(w);
  await field(w, "Stand on").selectOption("face");
  // Generation 3 needs 2 mm cells: a 54 mm cube validates, 53.9 does not.
  await setLength(w, "Cube edge (mm)", "54");
  await expect(await prepare(w)).toHaveText(validated);
  await setLength(w, "Cube edge (mm)", "53.9");
  const verdict = await prepare(w);
  await expect(verdict).toHaveText("Not validated: thinnest web.");
  await expect(
    w.getByRole("list", { name: "Against the printer" }).locator("li").first(),
  ).toContainText("Enlarge the cube to at least 54 mm");
});
