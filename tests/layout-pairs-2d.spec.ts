import { test, expect, type Page } from "@playwright/test";
import { choosePreset, exampleTitles, openAnimation } from "./helpers";
import { sweepNotebook, type Setup } from "./pair-sweep";

// The 2D notebook's pairs: every example, polar source coordinates, a
// phrase's third parameter and an unfitted iterated map's window
// (tests/pair-sweep.ts).
async function setups(page: Page): Promise<Setup[]> {
  await page.goto("/");
  await expect(page.locator("#artwork")).toBeVisible();
  const labels = await exampleTitles(page);
  // Each study's own pairs appear once it settles; sweeping before then
  // would find them mounting under it.
  const settled = () =>
    expect(page.locator(".plot-wrap")).toHaveAttribute("aria-busy", "false");
  const setups: Setup[] = labels.map((label) => ({
    name: label,
    run: async () => {
      await choosePreset(page, { label });
      await settled();
    },
  }));
  setups.push({
    name: "Light inside a circle, polar source coordinates",
    run: async () => {
      await choosePreset(page, { label: "Light inside a circle" });
      await page
        .getByRole("combobox", { name: "Source coordinates" })
        .selectOption("polar");
      await settled();
    },
  });
  // A phrase's third parameter pairs the second and third end values.
  setups.push({
    name: "A caustic gathered into a focus, a phrase's third parameter",
    run: async () => {
      await choosePreset(page, { label: "A caustic gathered into a focus" });
      await settled();
      await openAnimation(page);
      await page
        .getByRole("button", { name: "+ Add a parameter", exact: true })
        .click();
      await expect(
        page.getByRole("textbox", { name: "Phase 1 key 3", exact: true }),
      ).toBeVisible();
    },
  });
  // An iterated map's window appears only when it is not fitted.
  setups.push({
    name: "Clifford attractor, window not fitted",
    run: async () => {
      await choosePreset(page, { label: "Clifford attractor" });
      await page
        .getByRole("checkbox", { name: "Fit the window to the iterates" })
        .uncheck();
      await settled();
    },
  });
  return setups;
}

for (const width of [1440, 390])
  test(`help text in paired fields moves neither neighbor at ${width}px in 2D`, async ({
    page,
  }) => {
    await sweepNotebook(page, "2D", width, setups);
  });
