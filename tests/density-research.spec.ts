import { test, expect, type Page } from "@playwright/test";

// The line-density relief's research preview (#773), through the real worker,
// behind ?research=773 only. The mathematics are physical/density_test.go's.
const canvas = (page: Page) => page.locator(".density .paths-canvas");
const readout = (page: Page, name: string) =>
  page
    .locator(".density-readouts dt", { hasText: name })
    .locator("xpath=following-sibling::dd[1]");
async function settled(page: Page) {
  await expect(canvas(page)).toHaveAttribute("data-triangles", /\d/);
  await expect(canvas(page)).toHaveAttribute("aria-busy", "false");
}

test("the surface follows a slow drag of the blur, and no button blinks", async ({
  page,
}) => {
  await page.goto("/?research=773");
  await settled(page);
  await page.evaluate(() => {
    const c = document.querySelector<HTMLElement>(".density .paths-canvas")!;
    const seen = { blurs: [] as string[], blinks: 0 };
    (window as any).seen = seen;
    new MutationObserver((ms) => {
      for (const m of ms)
        if (m.attributeName === "data-blur") seen.blurs.push(c.dataset.blur!);
        else seen.blinks++;
    }).observe(document.querySelector("dialog.density")!, {
      attributes: true,
      subtree: true,
      attributeFilter: ["data-blur", "disabled"],
    });
  });
  const slider = page.getByRole("slider", { name: "Blur radius" });
  await slider.scrollIntoViewIfNeeded();
  const box = (await slider.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.17, y);
  await page.mouse.down();
  for (let i = 1; i <= 30; i++) {
    await page.mouse.move(box.x + box.width * (0.17 + 0.02 * i), y);
    await page.waitForTimeout(60);
  }
  // Before release.
  await expect
    .poll(() => page.evaluate(() => (window as any).seen.blurs.length))
    .toBeGreaterThan(3);
  await page.mouse.up();
  await settled(page);
  expect(await page.evaluate(() => (window as any).seen.blinks)).toBe(0);
  await expect(canvas(page)).toHaveAttribute(
    "data-blur",
    await slider.inputValue(),
  );
});

test("a family's line count moves nothing; a finite set's does, and a plaque without lines is refused", async ({
  page,
}) => {
  await page.goto("/?research=773");
  await settled(page);
  const pick = async (label: string, value: string) => {
    await page.getByLabel(label, { exact: true }).selectOption(value);
    await settled(page);
  };
  const full = () => readout(page, "Full height at").innerText();
  const section = () =>
    page.getByTestId("density-section").locator("path").first();
  const shape = async () =>
    (await section().getAttribute("d"))!
      .split("L")
      .slice(1, -1)
      .map((p) => Number(p.split(" ")[1]));
  const apart = (a: number[], b: number[]) =>
    Math.max(...a.map((v, i) => Math.abs(v - b[i])));
  await expect(readout(page, "Full height at")).toContainText("4.23× even");
  const first = await shape();
  await pick("Lines drawn", "241");
  expect(await full()).toContain("4.23× even");
  // Of 92 for the full height.
  expect(apart(first, await shape())).toBeLessThan(0.5);
  await pick("Study", "uneven");
  expect(apart(first, await shape())).toBeLessThan(0.5);
  await pick("Lines are", "lines");
  expect(apart(first, await shape())).toBeGreaterThan(10);

  await page.getByLabel("Study", { exact: true }).selectOption("nothing");
  await expect(page.getByRole("alert")).toHaveText(
    "No line passes through the plaque.",
  );
  await expect(
    page.getByRole("button", { name: "Prepare solid" }),
  ).toBeDisabled();
  // The next study recovers, and prepares a checked solid with its file.
  await page.getByLabel("Study", { exact: true }).selectOption("envelope");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("button", { name: "Prepare solid" }).click();
  await expect(
    page.getByText("Prepared: every required check passes."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Save 3MF" })).toBeEnabled();
});

test("the preview opens only when asked for", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Browse notebook examples" }),
  ).toBeVisible();
  await expect(page.getByText("Research preview")).toHaveCount(0);
});
