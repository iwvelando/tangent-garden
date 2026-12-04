import { test, expect } from "@playwright/test";
import {
  choosePreset,
  examplesButton,
  scriptedKeyboard,
  shownAboveKeyboard,
} from "./helpers";
import { gallery, journeyTitles, settled } from "./gallery-helpers";
import {
  journey,
  journeyDrawingReady,
  startJourney,
  journeyReady,
  excursion,
  experiment,
} from "./journey-helpers";
import {
  checkSplitJourney,
  checkStackedJourney,
  checkStagePlayer,
  splitSizes,
} from "./workspace-checks";
import * as composition from "../web/tesseract/Composition";

// Journey layout: paired captions, the workspace shell at each split size,
// every authored step, and phone layouts beside the keyboard and on narrow
// screens. Split from the other journey specs (tests/journey-helpers.ts).

test("paired pane captions preserve descriptor order, labels and layout positions", () => {
  for (const [object, labels] of [
    ["weave", ["Base sphere S²", "Fibers in space"]],
    ["bypass", ["XYZ shadow", "Coordinate diagram"]],
    ["root", ["Source z · value w", "The path in 4D"]],
  ] as const)
    for (const layout of ["columns", "rows"] as const) {
      const positions =
        layout === "rows" ? ["top", "bottom"] : ["left", "right"];
      expect(composition.paneCaptions(object, layout)).toEqual(
        labels.map(
          (label, index) => `${index + 1} / ${label} (${positions[index]})`,
        ),
      );
    }
});

// The workspace shell (docs/architecture.md, Reversible journey previews):
// a planar, a spatial and a 4D journey, every step at each split size and
// upright on a phone, then the stage player as it plays.
for (const title of [journeyTitles[0], journeyTitles[1], journeyTitles[4]])
  for (const size of [...splitSizes, { width: 390, height: 844 }])
    test(`${title} fits the workspace shell at ${size.width} × ${size.height}`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      await page.goto("/");
      const d = await excursion(page, title);
      const split = size.width > 700 || size.width > size.height;
      for (let i = 0; i < 3; i++) {
        if (i) {
          await d
            .getByRole("button", { name: "Next step", exact: true })
            .click();
          await expect(d.locator(".journey-step")).toHaveText(
            `Step ${i + 1} of 3`,
          );
          await journeyDrawingReady(d, title);
        }
        if (split) await checkSplitJourney(page, d);
        else await checkStackedJourney(page, d);
      }
      if (split)
        await checkStagePlayer(page, {
          seeksIdle: false,
          back: d.getByRole("button", {
            name: "Return to my study",
            exact: true,
          }),
          drawing: d.locator(".journey-art"),
          play: d.getByRole("button", { name: "Play animation", exact: true }),
          pause: d.getByRole("button", { name: "Pause", exact: true }),
          slider: d.getByRole("slider", {
            name: "Animation progress",
            exact: true,
          }),
        });
    });

for (const width of [1280, 390])
  test(`notebook and journey render identical paired captions at width ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/?study=4d");
    await choosePreset(page, { label: "The second time around" });
    await settled(page);
    const notebook = page.locator(".tesseract-stage .paired-view-labels");
    const captions = await notebook.locator("span").allTextContents();
    expect(captions).toHaveLength(2);
    expect(captions.every((caption) => caption.length > 0)).toBe(true);
    const layout = width <= 700 ? "rows" : "columns";
    await expect(notebook).toHaveAttribute("data-layout", layout);
    const dialog = await excursion(page, journeyTitles[4]);
    const preview = dialog.locator(".paired-view-labels");
    // A single-pane step still reserves the two hidden, empty caption slots.
    await expect(preview).toHaveAttribute("aria-hidden", "true");
    await expect(preview.locator("span")).toHaveText(["", ""]);
    for (let step = 0; step < 2; step++)
      await dialog
        .getByRole("button", { name: "Next step", exact: true })
        .click();
    await expect(dialog.locator(".journey-art")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    await expect(preview).toHaveAttribute("data-layout", layout);
    await expect(preview).not.toHaveAttribute("aria-hidden", "true");
    await expect(preview.locator("span")).toHaveText(captions);
    await expect(
      dialog.locator(".journey-art text, .journey-art foreignObject"),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(notebook.locator("span")).toHaveText(captions);
  });

for (const [title, names, controls] of [
  [
    journeyTitles[1],
    [
      "Trefoil · (2, 3)",
      "A knot shedding filaments",
      "A tube around the trefoil",
    ],
    ["Tangent reach L", "c from", "Tube radius R"],
  ],
  [
    journeyTitles[3],
    [
      "A cube beyond a cube",
      "An octahedron within",
      "Hopf circles, flowing forever",
    ],
    ["4D eye distance", "Slice offset h", "Central latitude α"],
  ],
  [
    journeyTitles[4],
    [
      "The heart of a cell",
      "A crystal meeting its own dual",
      "The second time around",
    ],
    ["xw angle", "Slice offset h", "Radius r"],
  ],
  [
    journeyTitles[5],
    [
      "A torus woven from one point",
      "An arrow carried along a torus thread",
      "A staircase becoming a throat",
    ],
    ["Thread length L", "Arrow angle α (°)", "Associate angle θ"],
  ],
] as const)
  test(`journey ${title} presents every authored step, one experiment and opt-in motion`, async ({
    page,
  }, info) => {
    if (title === journeyTitles[5]) test.setTimeout(120_000);
    await page.goto("/");
    const dialog = await excursion(page, title);
    for (const [i, name] of names.entries()) {
      await journeyDrawingReady(dialog, title);
      await expect(
        dialog.getByRole("heading", { name, exact: true }),
      ).toBeVisible();
      if (title === journeyTitles[4])
        await expect(
          dialog.locator('.journey-copy[data-current="true"] p'),
        ).toHaveText(
          [
            /rotate.*fourth coordinate.*3D shadow/i,
            /3D plane.*rotated 4D crystals/i,
            /Pane 1.*input plane z.*value plane w.*Pane 2.*four coordinates.*fourth coordinate/i,
          ][i],
        );
      await expect(dialog.getByRole("textbox")).toHaveCount(1);
      await expect(
        dialog.getByLabel(controls[i], { exact: true }),
      ).toBeVisible();
      await expect(
        dialog.getByRole("button", { name: "Play animation", exact: true }),
      ).toBeEnabled();
      const duplicateIds = await page.evaluate(() => {
        const ids = [...document.querySelectorAll("[id]")].map((e) => e.id);
        return ids.filter((id, n) => ids.indexOf(id) !== n);
      });
      expect(duplicateIds).toEqual([]);
      if (i < 2)
        await dialog
          .getByRole("button", { name: "Next step", exact: true })
          .click();
    }
    await dialog.screenshot({ path: info.outputPath("still.png") });
    await dialog
      .getByRole("button", { name: "Play animation", exact: true })
      .click();
    await expect(
      dialog.getByRole("button", { name: "Pause", exact: true }),
    ).toBeVisible();
    const progress = dialog.getByLabel("Animation progress", { exact: true });
    await expect
      .poll(async () => Number(await progress.inputValue()))
      .toBeGreaterThan(0.03);
    await dialog.getByRole("button", { name: "Pause", exact: true }).click();
    await expect(
      dialog.getByRole("button", { name: "Resume", exact: true }),
    ).toBeVisible();
    await progress.fill("0.6");
    await expect(progress).toHaveValue("0.6");
    await dialog.screenshot({ path: info.outputPath("motion.png") });
    await dialog.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(progress).toHaveValue("0");
    await dialog
      .getByRole("button", { name: "Previous step", exact: true })
      .click();
    await expect(dialog.locator(".journey-art")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    await expect(
      dialog.getByRole("button", { name: "Pause", exact: true }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
  });

// Held sideways on an iPhone, Safari's bar and the keyboard leave a strip
// about 76 pixels tall: the step's field must be in it, uncovered by the
// workspace's bar or Open study,
// and both return once the keyboard closes (docs/architecture.md, Standalone
// workspace shell).
for (const [title, step, label] of [
  [journeyTitles[8], 2, "Slice offset h"],
  [journeyTitles[6], 1, "Minimum radius"],
] as const)
  test(`held sideways, ${label} stays usable above the keyboard`, async ({
    page,
  }) => {
    const keyboard = await scriptedKeyboard(page);
    await page.setViewportSize({ width: 932, height: 430 });
    await page.goto("/");
    const d = await excursion(page, title, step);
    const field = d.getByRole("textbox", { name: label, exact: true });
    await field.focus();
    await keyboard(0, 76);
    await expect
      .poll(async () => {
        const box = (await d.boundingBox())!;
        return [box.y, box.height];
      })
      .toEqual([0, 76]);
    // Wholly in the strip, and what a tap there reaches.
    await expect
      .poll(() =>
        field.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return (
            r.top >= 0 &&
            r.bottom <= 76 &&
            document.elementFromPoint(
              r.left + r.width / 2,
              r.top + r.height / 2,
            ) === el
          );
        }),
      )
      .toBe(true);
    await field.fill("1/4");
    await expect(field).toHaveValue("1/4");
    // Leaving the field brings the bar back while the keyboard closes.
    await field.blur();
    await expect(d.locator(".workspace-header")).toBeVisible();
    await keyboard(0, 430);
    for (const name of ["Return to my study", "Next step", "Open study"])
      await expect(d.getByRole("button", { name, exact: true })).toBeInViewport(
        { ratio: 1 },
      );
  });

test("journey fits a visual viewport the iOS keyboard shortened, with its field in view", async ({
  page,
}) => {
  const keyboard = await scriptedKeyboard(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await startJourney(page);
  await journeyReady(page);
  const sourceX = experiment(page).getByRole("textbox", {
    name: "Source x",
    exact: true,
  });
  await sourceX.focus();
  // Keyboard open: the screen is 420px tall, 260px down the layout viewport.
  await keyboard(260, 420);
  await expect
    .poll(async () => {
      const box = (await journey(page).boundingBox())!;
      return [box.y, box.height];
    })
    .toEqual([260, 420]);
  // The field and its label are brought into view on that screen.
  await expect
    .poll(async () => {
      const box = (await experiment(page)
        .locator(".field")
        .first()
        .boundingBox())!;
      return box.y >= 260 && box.y + box.height <= 680;
    })
    .toBe(true);
  // Above Open study, which sticks to that screen's foot.
  await expect.poll(() => shownAboveKeyboard(sourceX, 260, 680)).toBe(true);
  await expect(sourceX).toBeFocused();
  // A reader who then scrolls away is left there when the keyboard pans
  // again, after the moments that follow focus.
  await page.waitForTimeout(1100);
  await journey(page).evaluate((d) => d.scrollTo(0, 0));
  await keyboard(250, 420);
  await page.waitForTimeout(300);
  expect(await journey(page).evaluate((d) => d.scrollTop)).toBe(0);
  // Closed again: the journey fills the screen as before.
  await sourceX.blur();
  await keyboard(0, 844);
  await expect
    .poll(async () => {
      const box = (await journey(page).boundingBox())!;
      return [box.y, box.height];
    })
    .toEqual([0, 844]);
});

test("journey on a phone keeps swipes off the study behind it and restores its scroll", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await settled(page);
  await page.evaluate(() => scrollTo(0, 600));
  const before = await page.evaluate(() => scrollY);
  expect(before).toBe(600);
  await examplesButton(page).click();
  await expect(gallery(page).locator('input[type="search"]')).toBeFocused();
  // Let the notebook's deferred focus reveal run while the gallery is open.
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => scrollY)).toBe(before);
  await gallery(page)
    .getByRole("button", { name: "Light finding a cusp", exact: true })
    .click();
  await journeyReady(page);
  // Scroll the journey to its end, then keep going: the page behind stays.
  const box = (await journey(page).boundingBox())!;
  // Over the heading, not the drawing, which zooms under the wheel.
  await page.mouse.move(box.x + box.width / 2, box.y + 40);
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(50);
  }
  await expect
    .poll(() =>
      journey(page).evaluate(
        (d) => d.scrollTop + d.clientHeight - d.scrollHeight,
      ),
    )
    .toBeGreaterThanOrEqual(-1);
  expect(await page.evaluate(() => scrollY)).toBe(before);
  // A scroll the keyboard left behind is undone on return.
  await page.evaluate(() => scrollTo(0, 900));
  await journey(page)
    .getByRole("button", { name: "Return to my study", exact: true })
    .click();
  await expect(journey(page)).toBeHidden();
  expect(await page.evaluate(() => scrollY)).toBe(before);
});

for (const colorScheme of ["light", "dark"] as const)
  test(`all journeys stay bounded and static on a narrow screen in ${colorScheme} with an alternate palette`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.addInitScript(() =>
      localStorage.setItem("tangent-garden.color-scheme", "cobalt"),
    );
    await page.goto("/");
    for (const title of journeyTitles) {
      const dialog = await excursion(page, title, 2);
      expect(await dialog.evaluate((d) => d.scrollWidth - d.clientWidth)).toBe(
        0,
      );
      await expect(
        dialog.getByRole("button", {
          name: /^Pause(?: (?:traversal|reveal|motion))?$/,
          exact: true,
        }),
      ).toHaveCount(0);
      await expect(dialog.locator("svg text")).toHaveCount(0);
      const play = dialog.getByRole("button", {
        name: /^(?:Play animation|Play (?:traversal|reveal|motion))$/,
        exact: true,
      });
      await play.scrollIntoViewIfNeeded();
      const box = (await play.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      await dialog.screenshot({ path: info.outputPath(`${title}.png`) });
      await page.keyboard.press("Escape");
    }
  });
