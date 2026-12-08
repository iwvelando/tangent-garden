// #586 research: the capacity bench behind ?research=586. It runs fixtures
// on its own workers, draws each through the production 3D and 4D
// renderers and reports a table; candidate ceilings apply only on those
// workers. Without the parameter the notebook opens as on main.
import { test, expect } from "@playwright/test";

test("the notebook opens as usual without the research parameter", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("#artwork")).toBeVisible();
  await expect(page.getByText("Capacity bench (#586 research)")).toHaveCount(0);
});

test("the bench runs 3D and 4D ladders through the real worker and renderers", async ({
  page,
}) => {
  test.setTimeout(600_000);
  await page.goto("/?research=586");
  await expect(
    page.getByRole("heading", { name: "Capacity bench (#586 research)" }),
  ).toBeVisible();
  for (const box of await page.getByRole("checkbox").all()) await box.uncheck();
  // The root journey: production refuses 4,096 intervals, the 98,304-point
  // candidate admits them.
  await page
    .getByRole("checkbox", { name: /A ripple that grazes zero/ })
    .check();
  await page.getByRole("checkbox", { name: /^The tanglecube/ }).check();
  await page.getByRole("combobox").selectOption("6");
  await page.getByRole("button", { name: "Run selected" }).click();
  await expect(
    page.getByRole("button", { name: "Copy results" }),
  ).toBeDisabled();
  await expect(page.getByRole("status")).toHaveText("Done.", {
    timeout: 540_000,
  });
  const copy = await page.locator("textarea").inputValue();
  const row = (variant: string) =>
    copy.split("\n").find((l) => l.includes(`| ${variant} |`)) ?? "";
  expect(row("2,048 intervals")).toContain("42055 points");
  expect(row("4,096 intervals")).toContain(
    "refused: This path needs more than 65,536 points",
  );
  expect(row("4,096 intervals, 98,304 points")).toContain("82135 points");
  expect(row("4,096 intervals, 131,072 points")).toMatch(/ok \(6 warm\)/);
  for (const v of [
    "64³",
    "73³ (grid 1.5×, 300,000 triangles)",
    "80³ (grid 2×, 400,000 triangles)",
  ]) {
    expect(row(v)).toMatch(/triangles/);
    expect(row(v)).toMatch(/ok \(6 warm\)/);
  }
  // The last fixture, the root journey, is drawn by the 4D notebook's own
  // plot; the 3D ones before it painted and exported stills.
  await expect(page.locator(".bench-art svg#bench-artwork")).toBeVisible();
  expect(row("64³")).toMatch(/\| \d+ \([\d.]+\) \/ \d+ \([\d.]+\) \|/);
});
