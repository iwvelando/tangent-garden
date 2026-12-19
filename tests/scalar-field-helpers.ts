import { expect, type Page } from "@playwright/test";
import { choosePreset } from "./helpers";

// Every numeric curve and construction parameter is a constant expression
// resolved by the Go parser, like the domain bounds: pi, e, phi, arithmetic,
// and functions, but never t, x, or a. Whole-number counts stay numeric.
// The scalar-field specs check this per notebook: scalar-fields.spec.ts for
// the 2D notebook, scalar-fields-3d, -4d and -relief for the rest.
export async function ready(page: Page, preset: string) {
  await page.goto("/");
  await expect(page.locator("#artwork")).toBeVisible();
  await choosePreset(page, { label: preset });
  await settled(page);
}
export async function settled(page: Page) {
  await expect(page.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
}
export async function definition(page: Page) {
  return JSON.parse((await page.locator("#artwork desc").textContent())!);
}
export const field = (page: Page, name: string) =>
  page.getByRole("textbox", { name, exact: true });
export const phi = (1 + Math.sqrt(5)) / 2;
