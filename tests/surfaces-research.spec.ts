import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { chooseNotebook, choosePreset } from "./helpers";
import { readModel } from "./threemf";

// #548 research preview, behind ?research=548: printable surfaces through
// the real worker. The gate, a validated sheet saved and read back, a
// sealed shell's void, a failed offset marked, a refusal under its field,
// a newer case replacing an older job, the 3D notebook's own study, and
// return. The solids' mathematics are physical/surface_test.go's.

const preview = (page: Page) =>
  page.getByRole("dialog", { name: "Sheets and closed surfaces as solids" });
// Waits for the solid that matches the controls.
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
  return {
    name: file.suggestedFilename(),
    model: readModel(await readFile((await file.path())!)),
  };
}
const validated = "Validated: every required check passes.";

test("the preview and its notebook entry appear only with the gate", async ({
  page,
}) => {
  await page.goto("/");
  await chooseNotebook(page, "3d");
  await choosePreset(page, { label: "The tanglecube" });
  await expect(
    page.getByRole("button", { name: "Browse notebook examples" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Make physical (research)…" }),
  ).toHaveCount(0);
  await expect(preview(page)).toHaveCount(0);
});

test("a sheet, a sealed shell, a fold, a refusal and return", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await page.goto("/?research=548");
  const d = preview(page);
  await settled(d);
  await expect(d.getByLabel("Case")).toHaveValue("helicoid");
  await expect(d.locator(".paths-verdict")).toHaveText(validated);
  const sheet = await saved(page, d);
  expect(sheet.name).toBe("helicoid-shell.3mf");
  expect(sheet.model.unit).toBe("millimeter");
  expect(sheet.model.bodies).toBe(1);
  expect(sheet.model.settings).toMatchObject({
    treatment: "shell",
    side: "symmetric",
    thickness: 2,
    size: 120,
  });
  // The source surface's largest extent is the size; the band adds less
  // than its thickness.
  expect(Math.max(...sheet.model.size)).toBeGreaterThan(120);
  expect(Math.max(...sheet.model.size)).toBeLessThan(122.1);
  expect(sheet.model.low).toBe(0);

  // A sealed spherical shell: the outer wall and its void are two
  // bodies of the file, the void declared.
  await d.getByLabel("Case").selectOption("sphere-shell");
  await settled(d);
  await expect(d.locator(".paths-verdict")).toHaveText(validated);
  await expect(d.locator(".paths-legend")).toContainText("sealed void");
  await expect(d.locator(".surfaces-facts")).toContainText("1 sealed void");
  const shell = await saved(page, d);
  expect(shell.model.bodies).toBe(2);

  // Grown past its hole, a torus's offset folds: not validated, marked.
  await d.getByLabel("Case").selectOption("torus-fold");
  await settled(d);
  await expect(d.locator(".paths-verdict")).toContainText(
    "Not validated: offset within the bend",
  );
  await expect(
    d.locator('.paths-checks li[data-status="fail"]', {
      hasText: "Offset within the bend",
    }),
  ).toContainText("the offset folds");
  await expect(d.locator(".paths-marks circle").first()).toBeAttached();

  // A wall too thin to accept is refused under its own control, and the
  // last solid stays drawn, marked as before the refusal.
  await d.getByLabel("Case").selectOption("catenoid");
  await settled(d);
  const thickness = d.getByLabel("Wall thickness (mm)");
  await thickness.fill("0.1");
  await thickness.blur();
  await expect(thickness).toHaveAttribute("aria-invalid", "true");
  await expect(
    d
      .locator(".field")
      .filter({ hasText: "Wall thickness (mm)" })
      .getByRole("alert"),
  ).toHaveText("Thickness must be 0.2–50 mm and at most half the size.");
  await expect(d.locator(".paths-verdict")).toContainText("Refused");
  await thickness.fill("2");
  await thickness.blur();
  await settled(d);
  await expect(d.locator(".paths-verdict")).toHaveText(validated);

  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(preview(page)).toHaveCount(0);
});

test("a newer case replaces an older job", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/?research=548");
  const d = preview(page);
  await settled(d);
  // The tanglecube takes seconds; the catenoid, chosen at once, is shown,
  // and the tanglecube's reply never is.
  const seen = new Set<string>();
  await page.exposeFunction("seenTriangles", (n: string) => seen.add(n));
  await page.evaluate(() => {
    const canvas = document.querySelector(".paths-canvas")!;
    new MutationObserver(() =>
      (
        window as unknown as { seenTriangles: (n: string) => void }
      ).seenTriangles(canvas.getAttribute("data-triangles") ?? ""),
    ).observe(canvas, {
      attributes: true,
      attributeFilter: ["data-triangles"],
    });
  });
  await d.getByLabel("Case").selectOption("tanglecube");
  await page.waitForTimeout(600);
  await d.getByLabel("Case").selectOption("catenoid");
  await settled(d);
  await expect(d.locator(".surfaces-facts")).toContainText(
    "open patch, u seam welded",
  );
  // Long enough for the abandoned tanglecube to have finished.
  await page.waitForTimeout(5000);
  expect([...seen]).not.toContain("136176");
  await expect(d.locator(".surfaces-facts")).toContainText("open patch");
});

test("the 3D notebook prints its own level set", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/?research=548");
  await preview(page).getByRole("button", { name: "Return to study" }).click();
  await chooseNotebook(page, "3d");
  await choosePreset(page, { label: "The tanglecube" });
  await page.getByRole("button", { name: "Make physical (research)…" }).click();
  const d = preview(page);
  await settled(d);
  await expect(d.getByLabel("Case")).toHaveValue("study");
  await expect(d.getByLabel("Case").locator("option:checked")).toHaveText(
    "This study · The tanglecube",
  );
  await expect(d.locator(".surfaces-facts")).toContainText(
    "level set: genus 5",
  );
  // The notebook's 48 cells leave the faces farther than 0.15 mm from the
  // level set; 64 bring them within it.
  await expect(d.locator(".paths-verdict")).toHaveText(
    "Not validated: surface accuracy.",
  );
  await expect(d.locator('.paths-checks li[data-status="fail"]')).toContainText(
    "Use more cells",
  );
  await d.getByLabel("Cells").fill("64");
  await settled(d);
  await expect(d.locator(".paths-verdict")).toHaveText(validated);
  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(preview(page)).toHaveCount(0);
});
