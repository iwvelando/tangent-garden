import { expect, type Locator, type Page } from "@playwright/test";

// Screens on which a standalone workspace splits into a stage and a panel:
// phones held sideways, a short desktop window and an ordinary one.
export const splitSizes = [
  { width: 844, height: 390 },
  { width: 667, height: 375 },
  { width: 1280, height: 560 },
  { width: 1440, height: 900 },
];

type Box = { x: number; y: number; width: number; height: number };
const inside = (box: Box, size: { width: number; height: number }) => {
  expect(box.x).toBeGreaterThanOrEqual(-0.5);
  expect(box.y).toBeGreaterThanOrEqual(-0.5);
  expect(box.x + box.width).toBeLessThanOrEqual(size.width + 0.5);
  expect(box.y + box.height).toBeLessThanOrEqual(size.height + 0.5);
};

// The shell's split layout as first seen, before any scroll (docs/
// architecture.md, Workspace shell): the dialog is the window; the way back,
// every drawing and the player are wholly in view without scrolling, the
// drawings at their own proportions and at least `least` pixels tall; the
// panel's first setting is in view beside them; and nothing scrolls but the
// panel, so wheeling it moves neither the drawings, the dialog nor the page.
export async function checkSplitWorkspace(
  page: Page,
  dialog: Locator,
  parts: {
    back: Locator;
    drawings: Locator;
    aspect?: number;
    least: number;
    // Controls that must be wholly in view too: the player, adoption.
    inView: Locator[];
    first: Locator;
  },
) {
  const size = page.viewportSize()!;
  const frame = (await dialog.boundingBox())!;
  expect(Math.abs(frame.x)).toBeLessThan(1);
  expect(Math.abs(frame.y)).toBeLessThan(1);
  expect(Math.abs(frame.width - size.width)).toBeLessThan(1);
  expect(Math.abs(frame.height - size.height)).toBeLessThan(1);
  inside((await parts.back.boundingBox())!, size);
  const drawings = await parts.drawings.all();
  expect(drawings.length).toBeGreaterThan(0);
  const boxes: Box[] = [];
  for (const drawing of drawings) {
    const box = (await drawing.boundingBox())!;
    inside(box, size);
    expect(box.height).toBeGreaterThanOrEqual(parts.least);
    if (parts.aspect)
      expect(Math.abs(box.width / box.height - parts.aspect)).toBeLessThan(
        0.02,
      );
    boxes.push(box);
  }
  for (const control of parts.inView)
    inside((await control.boundingBox())!, size);
  const first = (await parts.first.boundingBox())!;
  inside(first, size);
  // The settings lead on the left, as a notebook's controls do.
  const left = Math.min(...boxes.map((b) => b.x));
  expect(first.x + first.width).toBeLessThanOrEqual(left);
  // The body shown: the lace's workshop hides the lace's own.
  const body = ".workspace-body:not([hidden])";
  const state = () =>
    dialog.evaluate((d, body) => {
      const over = (e: Element) => ({
        down: e.scrollHeight - e.clientHeight,
        across: e.scrollWidth - e.clientWidth,
        top: e.scrollTop,
      });
      return {
        dialog: over(d),
        stage: over(d.querySelector(`${body} > .workspace-stage`)!),
        panel: over(d.querySelector(`${body} > .workspace-panel`)!),
        page: { x: scrollX, y: scrollY },
      };
    }, body);
  const before = await state();
  for (const part of [before.dialog, before.stage]) {
    expect(part.down).toBeLessThanOrEqual(1);
    expect(part.top).toBe(0);
  }
  for (const part of [before.dialog, before.stage, before.panel])
    expect(part.across).toBeLessThanOrEqual(1);
  // Wheel over the panel.
  const panel = (await dialog
    .locator(`${body} > .workspace-panel`)
    .boundingBox())!;
  await page.mouse.move(panel.x + panel.width / 2, panel.y + panel.height / 2);
  await page.mouse.wheel(0, 600);
  await expect
    .poll(async () => (await state()).panel.top)
    .toBeGreaterThanOrEqual(Math.min(600, before.panel.down) - 1);
  const after = await state();
  expect(after.page).toEqual(before.page);
  expect(after.dialog.top).toBe(0);
  expect(after.stage.top).toBe(0);
  for (const [i, drawing] of drawings.entries())
    expect(await drawing.boundingBox()).toEqual(boxes[i]);
  await dialog
    .locator(`${body} > .workspace-panel`)
    .evaluate((e) => (e.scrollTop = 0));
}

// A single drawing's player in the split stage as it plays (docs/
// architecture.md, Standalone workspace shell): Play becomes Pause without
// moving the scrubber, which rests until paused and seeks again then; the
// drawing and the way back stay where they were, wholly in view. A
// notebook's preview player seeks only once played (`seeksIdle: false`).
export async function checkStagePlayer(
  page: Page,
  parts: {
    back: Locator;
    drawing: Locator;
    play: Locator;
    pause: Locator;
    slider: Locator;
    seeksIdle?: boolean;
  },
) {
  const size = page.viewportSize()!;
  const drawing = (await parts.drawing.boundingBox())!;
  const scrubber = (await parts.slider.boundingBox())!;
  if (parts.seeksIdle === false) await expect(parts.slider).toBeDisabled();
  else await expect(parts.slider).toBeEnabled();
  await parts.play.click();
  await expect(parts.pause).toBeVisible();
  await expect(parts.slider).toBeDisabled();
  expect(await parts.slider.boundingBox()).toEqual(scrubber);
  expect(await parts.drawing.boundingBox()).toEqual(drawing);
  inside((await parts.back.boundingBox())!, size);
  inside(drawing, size);
  await parts.pause.click();
  await expect(parts.slider).toBeEnabled();
  expect(await parts.slider.boundingBox()).toEqual(scrubber);
}

// Split screens taller than wide (a tablet held upright, a tall window):
// the stage is narrower than 13:10, so a single drawing's notes sit
// beneath it.
export const tallSplitSizes = [
  { width: 768, height: 1024 },
  { width: 820, height: 1180 },
];

// A single drawing in a split stage too narrow for its notes beside it
// (docs/architecture.md, Standalone workspace shell): the drawing takes the
// stage's width at its proportions, and its notes, then the player, follow
// it directly rather than at the stage's foot, all wholly in view.
export async function checkFigureBeneath(
  page: Page,
  dialog: Locator,
  parts: { drawing: Locator; notes: Locator; player: Locator },
) {
  const size = page.viewportSize()!;
  const stage = (await dialog
    .locator(".workspace-body:not([hidden]) > .workspace-stage")
    .boundingBox())!;
  const drawing = (await parts.drawing.boundingBox())!,
    notes = (await parts.notes.boundingBox())!,
    player = (await parts.player.boundingBox())!;
  for (const box of [drawing, notes, player]) inside(box, size);
  // Beneath, and as wide as the stage allows (its padding and the view's).
  expect(notes.y).toBeGreaterThanOrEqual(drawing.y + drawing.height - 1);
  expect(drawing.width).toBeGreaterThan(stage.width - 40);
  // Directly: the room left over falls below the player.
  expect(notes.y - (drawing.y + drawing.height)).toBeLessThan(24);
  expect(player.y - (notes.y + notes.height)).toBeLessThan(32);
}

// A guided journey in the shell (docs/architecture.md, Guided journeys),
// split: the step's copy leads the panel beside its drawing, and the way
// back, the step navigation, the step's control, the player and Open study
// are all in view on first opening, with nothing but the panel scrolling.
export async function checkSplitJourney(page: Page, dialog: Locator) {
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  await checkSplitWorkspace(page, dialog, {
    back: button("Return to my study"),
    drawings: dialog.locator(".journey-art"),
    least: 120,
    inView: [
      button("Previous step"),
      button("Next step"),
      button("Open study"),
      dialog.locator('.journey-control[data-current="true"]'),
      dialog.locator(".journey-drawing .playback"),
    ],
    first: dialog.locator('.journey-copy[data-current="true"]'),
  });
}

// Upright on a phone (stacked): the journey scrolls as one, its step's copy,
// then the drawing, then the control. The way back and the step navigation
// lead in the bar, above anything that changes; Open study sticks to the
// bottom, in view at any scroll.
export async function checkStackedJourney(page: Page, dialog: Locator) {
  const size = page.viewportSize()!;
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  const frame = (await dialog.boundingBox())!;
  expect(Math.abs(frame.width - size.width)).toBeLessThan(1);
  expect(Math.abs(frame.height - size.height)).toBeLessThan(1);
  const box = async (l: Locator) => (await l.boundingBox())!;
  const copy = await box(dialog.locator('.journey-copy[data-current="true"]'));
  const art = await box(dialog.locator(".journey-art"));
  const control = await box(
    dialog.locator('.journey-control[data-current="true"]'),
  );
  const next = await box(button("Next step"));
  expect(next.y + next.height).toBeLessThanOrEqual(copy.y);
  expect(copy.y + copy.height).toBeLessThanOrEqual(art.y);
  expect(art.y + art.height).toBeLessThanOrEqual(control.y);
  // The drawing starts on the first screen, across its width.
  expect(art.y).toBeLessThan(size.height * 0.6);
  expect(art.width).toBeGreaterThan(size.width - 40);
  for (const name of ["Return to my study", "Previous step", "Next step"])
    await expect(button(name)).toBeInViewport({ ratio: 1 });
  for (const top of [0, 1e6]) {
    await dialog.evaluate((d, top) => (d.scrollTop = top), top);
    await expect(button("Open study")).toBeInViewport({ ratio: 1 });
  }
  await dialog.evaluate((d) => (d.scrollTop = 0));
  expect(
    await dialog.evaluate((d) => d.scrollWidth - d.clientWidth),
  ).toBeLessThanOrEqual(1);
}
