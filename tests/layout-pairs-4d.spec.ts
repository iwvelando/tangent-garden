import { test, type Page } from "@playwright/test";
import { choosePreset } from "./helpers";
import { sweepNotebook, type Setup } from "./pair-sweep";

// The 4D notebook's pairs: its examples, and the lift and latitude motion
// endpoints (tests/pair-sweep.ts).
async function setups(page: Page): Promise<Setup[]> {
  const setups: Setup[] = [];
  for (const preset of [
    "A cube beyond a cube",
    "Spherical loom",
    "An octahedron within",
    "Section garden",
    "A sphere in passing",
    "A ring in passing",
    "The missing middle",
    "Beside the wall",
    "Rings from a sphere",
    "Tori between two circles",
  ])
    setups.push({
      name: preset,
      run: async () => {
        await page.goto("/?study=4d");
        await choosePreset(page, { label: preset });
      },
    });
  setups.push({
    name: "The missing middle, lift motion endpoints",
    run: async () => {
      await page.goto("/?study=4d");
      await choosePreset(page, { label: "The missing middle" });
      await page
        .getByRole("combobox", { name: "View operation", exact: true })
        .selectOption("lifted");
      await page.getByText("Lift motion endpoints", { exact: true }).click();
    },
  });
  setups.push({
    name: "Tori between two circles, latitude motion endpoints",
    run: async () => {
      await page.goto("/?study=4d");
      await choosePreset(page, { label: "Tori between two circles" });
      await page
        .getByText("Latitude motion endpoints", { exact: true })
        .click();
    },
  });
  return setups;
}

for (const width of [1440, 390])
  test(`help text in paired fields moves neither neighbor at ${width}px in 4D`, async ({
    page,
  }) => {
    await sweepNotebook(page, "4D", width, setups);
  });
