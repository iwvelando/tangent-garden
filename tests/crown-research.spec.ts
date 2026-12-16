import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { readModel } from "./threemf";

// The climbing relief's research preview (#767), behind ?research=767: the
// real worker's solid, what it says of itself, and its saved file.

const open = async (page: Page) => {
  await page.goto("/?research=767");
  await expect(page.getByRole("status")).toHaveText(
    "Prepared: every required check passes.",
    { timeout: 60_000 },
  );
};
const row = (page: Page, name: string) =>
  page.locator(`.crown-readouts dt:text-is("${name}") + dd`);

test("the crown climbs to 10.8 mm, keeps its openings and saves what it shows", async ({
  page,
}) => {
  await open(page);
  await expect(row(page, "Highest top")).toHaveText("10.8 mm");
  await expect(page.getByText(/narrowest of 91 kept/)).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Save 3MF" }).click(),
  ]);
  const model = readModel(readFileSync(await download.path()));
  expect(model.unit).toBe("millimeter");
  expect(model.bodies).toBe(1);
  expect(model.low).toBe(0);
  expect(model.size[2]).toBeCloseTo(10.8, 6);
  expect(model.settings.climb).toEqual({ high: 9.2, method: "partition" });
});

test("the same two lines, reversed and reordered, make the same solid", async ({
  page,
}) => {
  await open(page);
  const volume = async (study: string) => {
    await page.getByLabel("Study").selectOption(study);
    await expect(page.getByRole("status")).toHaveText("Preparing the solid…");
    await expect(page.getByRole("status")).toHaveText(/^Prepared/);
    return [
      await row(page, "Volume").textContent(),
      await row(page, "Highest top").textContent(),
    ];
  };
  expect(await volume("reversed")).toEqual(await volume("crossing"));
});

test("the preview is reachable only by its address", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("The Crown of Curvature")).toHaveCount(0);
});
