import { test, expect, type Locator, type Page } from "@playwright/test";

// The quaternion Julia slice research preview (#566), through the real
// worker pool and the 3D notebook's renderer: it opens only behind
// ?research=566 and draws a closed shell with its sections; an edit
// replaces the drawing, and an invalid one leaves it with the message;
// scrubbing draws the motion's frame at that progress, never the entered
// slice, with steady buttons, and Back to study returns to it; playback
// advances. The mathematics are engine4/quaternion's tests.

const preview = (page: Page) =>
  page.getByRole("dialog", { name: "A quaternion Julia slice" });
const field = (w: Locator, name: string) =>
  w.locator("label.field", { hasText: name }).locator("input, select").first();
const canvas = (w: Locator) => w.locator('canvas[data-kind="quaternion"]');

async function settled(w: Locator) {
  await expect(w.locator(".paths-view")).toHaveAttribute("aria-busy", "false", {
    timeout: 60_000,
  });
  return w.getByTestId("q-readout");
}

test("the preview opens only behind its research parameter", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".app:visible").first()).toBeVisible();
  await expect(preview(page)).toHaveCount(0);
  await page.goto("/?research=566");
  const w = preview(page);
  await expect(canvas(w)).toHaveAttribute("data-triangles", /^[1-9]\d*$/, {
    timeout: 60_000,
  });
  const readout = await settled(w);
  await expect(readout).toContainText(/in 1 piece, 1 closed/);
  await expect(readout).toContainText(
    /certified members by a trap ball of period 1/,
  );
  await w.getByRole("button", { name: "Close preview" }).click();
  await expect(preview(page)).toHaveCount(0);
});

test("edits replace the drawing; an invalid one keeps it with the message", async ({
  page,
}) => {
  await page.goto("/?research=566");
  const w = preview(page);
  await expect(canvas(w)).toHaveAttribute("data-triangles", /^[1-9]/, {
    timeout: 60_000,
  });
  await settled(w);
  const before = await canvas(w).getAttribute("data-triangles");
  // c = −1 is real: its set turns the basilica about the real axis.
  await field(w, "c, 1 part").fill("-1");
  await field(w, "c, i part").fill("0");
  await expect(canvas(w)).not.toHaveAttribute("data-triangles", before!, {
    timeout: 60_000,
  });
  await expect(await settled(w)).toContainText(/trap ball of period 2/);
  const shown = await canvas(w).getAttribute("data-triangles");
  await field(w, "c, j part").fill("5");
  await expect(w.getByRole("alert")).toContainText("|c| ≤ 4", {
    timeout: 60_000,
  });
  await expect(canvas(w)).toHaveAttribute("data-triangles", shown!);
});

test("scrubbing draws the motion's frame with steady buttons", async ({
  page,
}) => {
  await page.goto("/?research=566");
  const w = preview(page);
  await expect(canvas(w)).toHaveAttribute("data-triangles", /^[1-9]/, {
    timeout: 60_000,
  });
  await settled(w);
  await field(w, "Animate").selectOption("passage");
  const reach = Number(await field(w, "Passage reach E").inputValue());
  // Record every change of the buttons' disabled state while scrubbing.
  await page.evaluate(() => {
    const changes: string[] = [];
    (window as any).buttonChanges = changes;
    new MutationObserver((records) => {
      for (const r of records)
        changes.push((r.target as HTMLElement).textContent ?? "");
    }).observe(document.querySelector("dialog")!, {
      subtree: true,
      attributes: true,
      attributeFilter: ["disabled"],
    });
  });
  const progress = w.getByLabel("Motion progress");
  for (const p of ["0.1", "0.2", "0.3", "0.4"]) await progress.fill(p);
  await expect(canvas(w)).toHaveAttribute("data-progress", "0.4", {
    timeout: 60_000,
  });
  // The first change enables Back to study, once; nothing blinks after.
  expect(await page.evaluate(() => (window as any).buttonChanges)).toEqual([
    "Back to study",
  ]);
  // The passage's end, beyond the reach of the set, is empty.
  await progress.fill("0");
  await expect(canvas(w)).toHaveAttribute("data-progress", "0", {
    timeout: 60_000,
  });
  await expect(canvas(w)).toHaveAttribute("data-triangles", "0");
  expect(reach).toBeGreaterThan(0);
  await w.getByRole("button", { name: "Back to study" }).click();
  await expect(canvas(w)).not.toHaveAttribute("data-progress");
  await expect(canvas(w)).toHaveAttribute("data-triangles", /^[1-9]/, {
    timeout: 60_000,
  });
});

test("playback advances through recomputed frames", async ({ page }) => {
  await page.goto("/?research=566");
  const w = preview(page);
  await expect(canvas(w)).toHaveAttribute("data-triangles", /^[1-9]/, {
    timeout: 60_000,
  });
  await field(w, "Grid cells per side").selectOption("24");
  await settled(w);
  await w.getByRole("button", { name: "Play" }).click();
  const seen = new Set<string>();
  await expect
    .poll(
      async () => {
        const p = await canvas(w).getAttribute("data-progress");
        if (p) seen.add(p);
        return seen.size;
      },
      { timeout: 60_000 },
    )
    .toBeGreaterThan(3);
  await w.getByRole("button", { name: "Pause" }).click();
  await expect(w.getByRole("button", { name: "Play" })).toBeVisible();
});
