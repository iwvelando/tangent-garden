// #585 research: the capacity bench behind ?research=585. It runs fixtures
// on its own workers, draws each through the production renderer and
// reports a table; candidate ceilings apply only on those workers. Without
// the parameter the notebook opens as on main.
import { test, expect } from "@playwright/test";

test("the notebook opens as usual without the research parameter", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("#artwork")).toBeVisible();
  await expect(page.getByText("Capacity bench (#585 research)")).toHaveCount(0);
});

test("the bench runs a ladder through the real worker and renderer", async ({
  page,
}) => {
  test.slow();
  await page.goto("/?research=585");
  await expect(
    page.getByRole("heading", { name: "Capacity bench (#585 research)" }),
  ).toBeVisible();
  // Only the {3,7} lace: 1,000 tiles, then the 2,000 candidate, which
  // production refuses and the bench's worker admits.
  for (const box of await page.getByRole("checkbox").all()) await box.uncheck();
  await page
    .getByRole("checkbox", { name: /\{3,7\} stars at depth 11/ })
    .check();
  await page.getByRole("combobox").selectOption("6");
  await page.getByRole("button", { name: "Run selected" }).click();
  // A partial table cannot be copied while the run continues.
  await expect(
    page.getByRole("button", { name: "Copy results" }),
  ).toBeDisabled();
  await expect(page.getByRole("status")).toHaveText("Done.", {
    timeout: 120_000,
  });
  const rows = page.locator(".bench-results tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("1000 tiles");
  await expect(rows.nth(1)).toContainText("2000 tiles");
  for (const r of await rows.all()) await expect(r).toContainText("ok");
  // The last run is drawn by the lace's own still.
  const art = page.locator(".bench-art svg");
  await expect(art).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Copy results" }),
  ).toBeEnabled();
  const copy = await page.locator("textarea").inputValue();
  expect(copy).toContain("| {3,7} stars at depth 11 | 2000 tiles |");
});
