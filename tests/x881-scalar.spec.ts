import { test, expect, type Locator, type Page } from "@playwright/test";

// Research for #881, not for merge: scalar-fields.spec.ts's implicit-field
// test as it stands (all three refused variables) and reduced to one, "a",
// which every other expression evaluator in the app binds.
const field = (page: Page, name: string) =>
  page.getByRole("textbox", { name, exact: true });
const phi = (1 + Math.sqrt(5)) / 2;
async function spatialConfig(stage: Locator) {
  const config = await stage.getAttribute("data-config");
  return config ? JSON.parse(config) : undefined;
}

test("x881: implicit fields refuse t, x and a", async ({ page }) => {
  await page.goto("/?study=3d");
  await page
    .getByLabel("Spatial definition", { exact: true })
    .selectOption("implicit");
  const stage = page.locator(".spatial-stage");
  // Optional chaining throughout: see spatialConfig.
  const at = async (path: readonly string[]) => {
    let o: unknown = await spatialConfig(stage);
    for (const k of path) o = (o as Record<string, unknown> | undefined)?.[k];
    return o;
  };
  for (const [name, text, value, path] of [
    ["Level c", "e/2", Math.E / 2, ["level"]],
    ["Shape parameter a", "sqrt(3)", Math.sqrt(3), ["a"]],
    ["x from", "-pi/2", -Math.PI / 2, ["box", "xMin"]],
    ["x to", "phi", phi, ["box", "xMax"]],
    ["y from", "-e/2", -Math.E / 2, ["box", "yMin"]],
    ["y to", "sqrt(2)", Math.SQRT2, ["box", "yMax"]],
    ["z from", "-1/phi", -1 / phi, ["box", "zMin"]],
    ["z to", "e/2", Math.E / 2, ["box", "zMax"]],
    ["Normal x", "1/e", 1 / Math.E, ["sections", "normal", "x"]],
    ["Normal y", "phi", phi, ["sections", "normal", "y"]],
    ["Normal z", "pi", Math.PI, ["sections", "normal", "z"]],
    ["First offset d₀", "-1/phi", -1 / phi, ["sections", "from"]],
    ["Last offset d₁", "pi/4", Math.PI / 4, ["sections", "to"]],
  ] as const) {
    await field(page, name).fill(text);
    await expect.poll(() => at(["implicit", ...path])).toBe(value);
    await expect(field(page, name)).toHaveValue(text);
    for (const variable of ["t", "x", "a"]) {
      await field(page, name).fill(variable);
      await expect(page.getByRole("alert")).toBeVisible();
    }
    await field(page, name).fill(text);
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
});

test("x881: implicit fields refuse a", async ({ page }) => {
  await page.goto("/?study=3d");
  await page
    .getByLabel("Spatial definition", { exact: true })
    .selectOption("implicit");
  const stage = page.locator(".spatial-stage");
  // Optional chaining throughout: see spatialConfig.
  const at = async (path: readonly string[]) => {
    let o: unknown = await spatialConfig(stage);
    for (const k of path) o = (o as Record<string, unknown> | undefined)?.[k];
    return o;
  };
  for (const [name, text, value, path] of [
    ["Level c", "e/2", Math.E / 2, ["level"]],
    ["Shape parameter a", "sqrt(3)", Math.sqrt(3), ["a"]],
    ["x from", "-pi/2", -Math.PI / 2, ["box", "xMin"]],
    ["x to", "phi", phi, ["box", "xMax"]],
    ["y from", "-e/2", -Math.E / 2, ["box", "yMin"]],
    ["y to", "sqrt(2)", Math.SQRT2, ["box", "yMax"]],
    ["z from", "-1/phi", -1 / phi, ["box", "zMin"]],
    ["z to", "e/2", Math.E / 2, ["box", "zMax"]],
    ["Normal x", "1/e", 1 / Math.E, ["sections", "normal", "x"]],
    ["Normal y", "phi", phi, ["sections", "normal", "y"]],
    ["Normal z", "pi", Math.PI, ["sections", "normal", "z"]],
    ["First offset d₀", "-1/phi", -1 / phi, ["sections", "from"]],
    ["Last offset d₁", "pi/4", Math.PI / 4, ["sections", "to"]],
  ] as const) {
    await field(page, name).fill(text);
    await expect.poll(() => at(["implicit", ...path])).toBe(value);
    await expect(field(page, name)).toHaveValue(text);
    for (const variable of ["a"]) {
      await field(page, name).fill(variable);
      await expect(page.getByRole("alert")).toBeVisible();
    }
    await field(page, name).fill(text);
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
});
