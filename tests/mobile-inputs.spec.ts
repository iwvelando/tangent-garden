import { expect, type Locator, type Page } from "@playwright/test";
import { test } from "./crash-retry";
import { choosePreset, examplesButton } from "./helpers";

const studyStage = (page: Page) =>
  page.locator(
    ".app:visible .plot-wrap[aria-busy], .app:visible .spatial-stage",
  );

// Native iOS keyboard zoom isn't reproduced by desktop browser engines.
// Guard its small-text trigger, including the equation/projection overrides.
async function expectReadableInputs(scope: Locator) {
  const sizes = await scope.evaluate((root) => {
    const fields = root.querySelectorAll(
      'input:not([type="range"]):not([type="checkbox"]):not([type="radio"]), select, textarea',
    );
    return [...fields].flatMap((field) => {
      const { width, height } = field.getBoundingClientRect();
      const style = getComputedStyle(field);
      return width > 0 && height > 0 && style.visibility === "visible"
        ? [
            {
              size: parseFloat(style.fontSize),
              control: field.outerHTML.slice(0, 180),
            },
          ]
        : [];
    });
  });
  expect(sizes.length).toBeGreaterThan(0);
  for (const { size, control } of sizes)
    expect(size, control).toBeGreaterThanOrEqual(16);
}

test.describe("touch input typography", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("focusing gallery search leaves the phone study at its scroll position", async ({
    page,
  }) => {
    // Hold the worker's requests so the study is still drawing while search
    // has focus, as on a slow phone. Its layout then changes behind the open
    // gallery, which scroll anchoring followed in both engines (#523).
    await page.addInitScript(() => {
      const send = Worker.prototype.postMessage;
      const held: [Worker, unknown[]][] = [];
      let holding = true;
      (window as any).releaseWorker = () => {
        holding = false;
        for (const [worker, args] of held.splice(0))
          send.apply(worker, args as Parameters<typeof send>);
      };
      Worker.prototype.postMessage = function (...args: unknown[]) {
        if (holding) held.push([this, args]);
        else send.apply(this, args as Parameters<typeof send>);
      };
    });
    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of ["/", "/?study=3d"]) {
      await page.goto(path);
      await examplesButton(page).click();
      const search = page.getByRole("searchbox", { name: "Search examples" });
      await expect(search).toBeVisible();
      await expect(studyStage(page)).toHaveAttribute("aria-busy", "true");
      const before = await page.evaluate(() => {
        scrollTo(0, 600);
        return scrollY;
      });
      expect(before).toBe(600);
      await search.focus();
      // The notebook's focus reveal is scheduled 150 ms after focus.
      await page.waitForTimeout(300);
      expect(await page.evaluate(() => scrollY), path).toBe(before);
      await page.evaluate(() => (window as any).releaseWorker());
      await expect(studyStage(page)).toHaveAttribute("aria-busy", "false");
      await page.evaluate(
        () =>
          new Promise((done) => requestAnimationFrame(() => setTimeout(done))),
      );
      expect(await page.evaluate(() => scrollY), path).toBe(before);
    }
  });

  for (const width of [390, 844]) {
    test(`inputs avoid the focus-zoom trigger at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 390 });
      for (const path of ["/", "/?study=3d", "/?study=4d"]) {
        await page.goto(path);
        await expect(page.locator(".plot-wrap")).toBeVisible();
        // Include controls tucked into sampling and export disclosures.
        for (const details of await page.locator("aside details").all()) {
          if ((await details.getAttribute("open")) === null)
            await details.locator(":scope > summary").click();
        }
        await expectReadableInputs(page.locator("body"));
        const field = page.locator('aside input[type="text"]:visible').first();
        await field.focus();
        await expectReadableInputs(page.locator("body"));
        await field.blur();
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
        // Keep user-controlled zoom available.
        await expect(page.locator('meta[name="viewport"]')).toHaveAttribute(
          "content",
          "width=device-width, initial-scale=1.0",
        );
        // Count the clicks that reach the trigger. Once, in WebKit, the
        // gallery never opened (#638): a click that lands elsewhere, as the
        // notebook's layout settles under it, is tried again, but one the
        // trigger received without opening the gallery is the product's
        // fault.
        await page.evaluate(() => {
          const w = window as any;
          w.triggerClicks = 0;
          document.addEventListener(
            "click",
            (e) => {
              if (
                (e.target as Element).closest?.(
                  '[aria-label="Browse notebook examples"]',
                )
              )
                w.triggerClicks++;
            },
            true,
          );
        });
        const gallery = page.getByRole("dialog", { name: "Notebook examples" });
        await expect(async () => {
          if (!(await gallery.getByRole("searchbox").isVisible()))
            await examplesButton(page).click({ timeout: 5_000 });
          await expect(gallery.getByRole("searchbox")).toBeVisible({
            timeout: 5_000,
          });
        }).toPass();
        expect(
          await page.evaluate(() => (window as any).triggerClicks),
          `${path}: clicks the trigger received to open the gallery`,
        ).toBe(1);
        await expectReadableInputs(gallery);
        await page.keyboard.press("Escape");
        await expect(gallery).toBeHidden();
      }
      await page.goto("/?study=3d");
      await choosePreset(page, { label: "Viviani's curve, from every side" });
      await expect(
        page.getByLabel("View 1 name", { exact: true }),
      ).toBeVisible();
      await expectReadableInputs(page.locator("body"));
    });
  }
});

test("desktop retains compact input typography", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".equation input").first()).toHaveCSS(
    "font-size",
    "12px",
  );
});

// iOS Safari autosizes long runs of text after a rotation unless the page
// opts out, which enlarged Draw a loop's notes (#641). No desktop engine
// autosizes, and Playwright's WebKit does not even parse the property, so
// the served stylesheet must carry the prefixed opt-out iOS reads, and
// Chromium shows the standard one applied.
test("the page opts out of iOS text autosizing", async ({
  page,
  browserName,
}) => {
  await page.goto("/");
  const sheets = await page.evaluate(() =>
    Promise.all(
      [...document.styleSheets]
        .filter((s) => s.href)
        .map((s) => fetch(s.href!).then((r) => r.text())),
    ),
  );
  expect(sheets.join("\n")).toMatch(
    /(?:^|\})html\{[^}]*-webkit-text-size-adjust:100%;[^}]*\btext-size-adjust:100%/,
  );
  if (browserName === "chromium")
    expect(
      await page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue(
          "text-size-adjust",
        ),
      ),
    ).toBe("100%");
});
