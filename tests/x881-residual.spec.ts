import { test, expect } from "@playwright/test";
import { choosePreset } from "./helpers";
import { settled } from "./preset-study";
import { lineWeights } from "../web/spatial/sight";
import { spatialPresets } from "../web/spatial/presets";

// Research for #881, not for merge: what stays of the title and weight
// walks once the folded walk (x881-walk.ts) checks every example.

test("x881: 3D examples carry distinct details, and an edit names your own exploration", async ({
  page,
}) => {
  const details = spatialPresets.map((p) => p.detail.toUpperCase());
  expect(new Set(details).size).toBe(spatialPresets.length);
  expect(details).toContain("THREE HARMONICS; THE THREAD PAUSES TWICE");
  await page.goto("/?study=3d");
  const heading = page.locator(".app:visible .plot-heading");
  // One known eyebrow as displayed, independently of the folded walk.
  const harmonic = spatialPresets.find(
    (p) =>
      p.detail.toUpperCase() === "THREE HARMONICS; THE THREAD PAUSES TWICE",
  )!;
  await choosePreset(page, { label: harmonic.name });
  await expect
    .poll(() => heading.locator(".eyebrow").innerText())
    .toBe("THREE HARMONICS; THE THREAD PAUSES TWICE");
  await choosePreset(page, { label: "Helix · a ribbon staircase" });
  await page.getByRole("textbox", { name: "z(t)", exact: true }).fill("t/4");
  await expect(heading.locator(".eyebrow")).toHaveText("YOUR OWN EXPLORATION");
  await expect(
    heading.getByRole("button", { name: "Rotate view" }),
  ).toBeVisible();
  await expect(
    heading.getByRole("button", { name: "Reset view" }),
  ).toBeVisible();
  await expect(page.locator(".spatial-stage")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 120_000 },
  );
  await expect(page.locator(".app:visible .plot-meta .legend")).toContainText(
    /Base curve.*Tangent developable/,
  );
  await expect(heading.getByLabel("Projection", { exact: true })).toHaveValue(
    "orthographic",
  );
});

test("x881: the weight control offers every weight, and an example brings its own", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await settled(page, ".spatial-stage");
  const select = page
    .getByRole("group", { name: "Lines" })
    .getByLabel("Weight", { exact: true });
  await expect(select).toHaveValue("regular");
  await expect(select.locator("option")).toHaveText(
    lineWeights.map((w) => w.label),
  );
  await select.selectOption("bold");
  await expect(select).toHaveValue("bold");
  const weighted = spatialPresets.find(
    (p) => p.sight?.weight && p.sight.weight !== "bold",
  )!;
  await choosePreset(page, { label: weighted.name });
  await settled(page, ".spatial-stage");
  await expect(select).toHaveValue(weighted.sight!.weight);
  await choosePreset(page, 0);
  await expect(select).toHaveValue("regular");
});
