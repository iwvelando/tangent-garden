import { test, expect } from "@playwright/test";
import { journeyTitles, settled } from "./gallery-helpers";
import { journeyDrawingReady, excursion } from "./journey-helpers";

// Expanded journey walkthroughs: each step's experiment, playback, pause,
// seek and stop in both themes at desktop and phone sizes. Split from the
// other journey specs (tests/journey-helpers.ts).

for (const title of [journeyTitles[4], journeyTitles[5]])
  for (const colorScheme of ["light", "dark"] as const)
    for (const viewport of [
      { width: 1280, height: 600 },
      { width: 390, height: 844 },
      { width: 844, height: 390 },
    ])
      test(`expanded ${title} walkthrough in ${colorScheme} at ${viewport.width}x${viewport.height}`, async ({
        page,
      }, info) => {
        if (title === journeyTitles[5]) test.setTimeout(120_000);
        await page.setViewportSize(viewport);
        await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
        await page.goto("/");
        await settled(page);
        await page
          .getByLabel("Shape parameter a", { exact: true })
          .fill("2*pi");
        const dialog = await excursion(page, title);
        for (let step = 0; step < 3; step++) {
          await journeyDrawingReady(dialog, title);
          await expect(
            dialog.getByRole("button", { name: "Pause", exact: true }),
          ).toHaveCount(0);
          await expect(dialog.getByRole("textbox")).toHaveCount(1);
          await dialog
            .getByRole("textbox")
            .fill(
              title === journeyTitles[4]
                ? step === 0
                  ? "pi/4"
                  : "1/2"
                : ["15", "0", "pi/4"][step],
            );
          await expect(
            dialog.getByRole("button", { name: "Open study", exact: true }),
          ).toBeEnabled();
          await dialog
            .getByRole("button", { name: "Play animation", exact: true })
            .click();
          const progress = dialog.getByLabel("Animation progress", {
            exact: true,
          });
          await expect
            .poll(async () => Number(await progress.inputValue()))
            .toBeGreaterThan(0.01);
          await dialog
            .getByRole("button", { name: "Pause", exact: true })
            .click();
          await progress.fill("0.5");
          await expect(progress).toHaveValue("0.5");
          await dialog
            .getByRole("button", { name: "Stop", exact: true })
            .click();
          await expect(progress).toHaveValue("0");
          expect(
            await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
          ).toBeLessThanOrEqual(1);
          if (step < 2)
            await dialog
              .getByRole("button", { name: "Next step", exact: true })
              .click();
        }
        if (title === journeyTitles[4]) {
          const panels = dialog.locator("svg[data-representation]");
          await expect(panels).toHaveCount(2);
          await expect(dialog.locator(".paired-view-labels span")).toHaveText([
            `1 / Source z · value w (${viewport.width <= 700 ? "top" : "left"})`,
            `2 / The path in 4D (${viewport.width <= 700 ? "bottom" : "right"})`,
          ]);
          await expect(dialog.locator(".journey-art text")).toHaveCount(0);
          const boxes = await panels.evaluateAll((els) =>
            els.map((el) => {
              const r = el.getBoundingClientRect();
              return { x: r.x, y: r.y, width: r.width, height: r.height };
            }),
          );
          if (viewport.width <= 700)
            expect(boxes[0].y + boxes[0].height).toBeCloseTo(boxes[1].y, 0);
          else expect(boxes[0].x + boxes[0].width).toBeCloseTo(boxes[1].x, 0);
          await panels.last().focus();
          await page.keyboard.press("+");
          await expect
            .poll(
              async () =>
                JSON.parse(
                  (await panels.last().locator(":scope > desc").textContent())!,
                ).view.zoom,
            )
            .toBeGreaterThan(1);
          expect(
            JSON.parse(
              (await panels.first().locator(":scope > desc").textContent())!,
            ).view.zoom,
          ).toBe(1);
        } else await expect(dialog.locator("canvas")).toBeVisible();
        await dialog.screenshot({ path: info.outputPath("exploration.png") });
        await page.keyboard.press("Escape");
        await expect(dialog).toBeHidden();
        await expect(
          page.getByLabel("Shape parameter a", { exact: true }),
        ).toHaveValue("2*pi");
      });
