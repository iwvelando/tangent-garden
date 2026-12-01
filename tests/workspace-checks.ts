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
        // The stage shown: an atlas shows its grid or its variant.
        stage: over(
          d.querySelector(`${body} > .workspace-stage:not([hidden])`)!,
        ),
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

// A parameter atlas in the shell (docs/architecture.md, Standalone workspace
// shell), split, from first opening on a settled grid: the bar holds Cancel
// atlas and both views; the settings lead the panel beside the grid, whose
// first cell is wholly in view; the grid's region alone scrolls the cells,
// and moves neither the panel, the dialog nor the page, as the panel moves
// no cell. Where the stage is large the whole 3 × 3 grid is in view at
// once. Inspecting a cell shows it in the stage beside the same settings,
// at its proportions (`aspect`), with Adopt variant in view; Atlas grid
// returns to the grid where it was scrolled, the cell still selected.
export async function checkSplitAtlas(
  page: Page,
  dialog: Locator,
  aspect: number,
) {
  const size = page.viewportSize()!;
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  const tab = (name: string) => dialog.getByRole("tab", { name, exact: true });
  const region = dialog.locator(".atlas-grid-scroll");
  const panel = dialog.locator(".workspace-panel");
  const first = dialog.getByLabel("Parameter pair", { exact: true });
  await expect(region).toBeVisible();
  await checkSplitWorkspace(page, dialog, {
    back: button("Cancel atlas"),
    drawings: region,
    least: 150,
    inView: [
      tab("Atlas grid"),
      tab("Selected variant"),
      dialog.locator(".atlas-cell").first(),
    ],
    first,
  });
  const scrolls = () =>
    dialog.evaluate((d) => ({
      region: d.querySelector(".atlas-grid-scroll")!.scrollTop,
      panel: d.querySelector(".workspace-panel")!.scrollTop,
      dialog: d.scrollTop,
      page: [scrollX, scrollY],
      over: (() => {
        const r = d.querySelector(".atlas-grid-scroll")!;
        return {
          down: r.scrollHeight - r.clientHeight,
          across: r.scrollWidth - r.clientWidth,
        };
      })(),
    }));
  const before = await scrolls();
  expect(before.over.across).toBeLessThanOrEqual(1);
  if (size.width >= 1440 && size.height >= 900)
    expect(before.over.down).toBeLessThanOrEqual(1);
  const firstSetting = (await first.boundingBox())!;
  if (before.over.down > 1) {
    const box = (await region.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 120);
    await expect.poll(async () => (await scrolls()).region).toBeGreaterThan(0);
    const after = await scrolls();
    expect(after.panel).toBe(before.panel);
    expect(after.dialog).toBe(0);
    expect(after.page).toEqual(before.page);
    expect(await first.boundingBox()).toEqual(firstSetting);
  }
  const scrolled = (await scrolls()).region;
  // Inspect a cell shown in the region where it rests, without scrolling
  // it as a pointer would not, then return to the grid.
  const cells = await dialog.locator(".atlas-cell > button").all();
  let chosen = -1;
  for (const [i, cell] of cells.entries()) {
    const box = (await cell.boundingBox())!;
    const r = (await region.boundingBox())!;
    if (
      box.y + box.height / 2 > r.y &&
      box.y + box.height / 2 < r.y + r.height
    ) {
      chosen = i;
      break;
    }
  }
  expect(chosen).toBeGreaterThanOrEqual(0);
  await cells[chosen].evaluate((b: HTMLElement) => b.click());
  await expect(tab("Selected variant")).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(button("Adopt variant")).toBeEnabled({ timeout: 60_000 });
  const art = dialog.locator(".atlas-inspected-art");
  await expect(art).toBeVisible();
  await checkSplitWorkspace(page, dialog, {
    back: button("Cancel atlas"),
    drawings: art,
    aspect,
    least: 120,
    inView: [button("Adopt variant"), tab("Atlas grid")],
    first,
  });
  expect(await first.boundingBox()).toEqual(firstSetting);
  await tab("Atlas grid").click();
  await expect(region).toBeVisible();
  await expect.poll(async () => (await scrolls()).region).toBe(scrolled);
  await expect(cells[chosen]).toHaveAttribute("aria-pressed", "true");
  await expect(panel).toBeVisible();
}

// Upright on a phone (stacked): the atlas scrolls as one. Its intro and
// Parameter pair lead, then the grid, then the rest of the settings; an
// inspected variant leads the same way, with Adopt variant stuck to the
// bottom, in view at any scroll.
export async function checkStackedAtlas(page: Page, dialog: Locator) {
  const size = page.viewportSize()!;
  const box = async (l: Locator) => (await l.boundingBox())!;
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  const frame = await box(dialog);
  expect(Math.abs(frame.width - size.width)).toBeLessThan(1);
  expect(Math.abs(frame.height - size.height)).toBeLessThan(1);
  const pair = await box(dialog.getByLabel("Parameter pair", { exact: true }));
  const cell = await box(dialog.locator(".atlas-cell").first());
  const grid = await box(dialog.getByLabel("Grid size", { exact: true }));
  expect(pair.y + pair.height).toBeLessThanOrEqual(cell.y);
  expect(cell.y + cell.height).toBeLessThanOrEqual(grid.y);
  // The grid starts on the first screen.
  expect(cell.y).toBeLessThan(size.height * 0.6);
  await expect(button("Cancel atlas")).toBeInViewport({ ratio: 1 });
  expect(
    await dialog.evaluate((d) => d.scrollWidth - d.clientWidth),
  ).toBeLessThanOrEqual(1);
  await dialog.locator(".atlas-cell > button").first().click();
  const adopt = button("Adopt variant");
  await expect(adopt).toBeEnabled({ timeout: 60_000 });
  const art = await box(dialog.locator(".atlas-inspected-art"));
  expect(pair.y + pair.height).toBeLessThanOrEqual(art.y);
  expect(art.y + art.height).toBeLessThanOrEqual(
    (await box(dialog.getByLabel("Grid size", { exact: true }))).y,
  );
  expect(art.width).toBeGreaterThan(size.width - 40);
  for (const top of [0, 1e6]) {
    await dialog.evaluate((d, top) => (d.scrollTop = top), top);
    await expect(adopt).toBeInViewport({ ratio: 1 });
  }
  await dialog.evaluate((d) => (d.scrollTop = 0));
}
