import { test, expect, type Page } from "@playwright/test";

// Opening a field's help pushes down only what lies below it: the field
// beside it in a pair keeps its place, and paired controls stay level even
// when one label wraps. Each notebook's examples and the settings that
// reveal a pair cover every pair with help, at a desktop and a phone width.
// The notebooks have a spec file each (layout-pairs-2d, -3d and -4d), so a
// change to one notebook's pairs can run its sweep alone, and the sweep's
// time grows per notebook as examples are added.
//
// A setup is named, so that a failure says which example or setting
// showed the pair.
export type Setup = { name: string; run: () => Promise<unknown> };

// A visible pair's controls, named by their labels, at their offsets from
// the pair, since clicking may scroll the sidebar.
// Its row comes from the pair's structure, not its offset, so a control
// displaced however far is still compared with the others in its row: a
// pair's columns are fixed and each field spans the same rows, so the n-th
// field of a pair with c columns is in row floor(n / c).
type Box = { control: string; row: number; x: number; y: number };

// Opens every help toggle of every visible pair after each setup, and its
// Show more, and returns how many it opened. A failure names the notebook,
// the setup, the pair, the help and whether its Show more was open, with
// every control's offset before and after. `time`, when given, receives the
// milliseconds spent in setups and in the sweep after them.
export async function sweepPairs(
  page: Page,
  notebook: string,
  setups: Setup[],
  scope = "aside",
  time?: { setup: number; sweep: number },
) {
  let checked = 0;
  for (const setup of setups) {
    const start = performance.now();
    await setup.run();
    const ready = performance.now();
    if (time) time.setup += ready - start;
    for (const pair of await page.locator(`${scope} .pair`).all()) {
      if (!(await pair.isVisible())) continue;
      const controls = pair.locator(":scope > .field > :is(input, select)");
      const boxes = async () =>
        (await controls.evaluateAll((els) =>
          els.map((e) => {
            const input = e as HTMLInputElement;
            const control =
              input.labels?.[0]?.innerText.trim().split("\n")[0] ||
              e.getAttribute("aria-label") ||
              e.id ||
              e.tagName.toLowerCase();
            const field = e.closest(".field")!;
            const pair = field.parentElement!;
            const columns = getComputedStyle(pair)
              .gridTemplateColumns.split(" ")
              .filter(Boolean).length;
            const cells = [...pair.children].filter(
              (c) => getComputedStyle(c).display !== "none",
            );
            const r = e.getBoundingClientRect();
            const p = pair.getBoundingClientRect();
            return {
              control,
              row: Math.floor(cells.indexOf(field) / columns),
              x: Math.round(r.x - p.x),
              y: Math.round(r.y - p.y),
            };
          }),
        )) as Box[];
      const before = await boxes();
      const where = `${notebook} · ${setup.name} · pair [${before
        .map((b) => b.control)
        .join(" | ")}]`;
      // Controls sharing a row are level.
      for (const a of before)
        for (const b of before)
          if (a !== b && a.row === b.row)
            expect(
              b.y,
              `${where}: ${b.control} is not level with ${a.control} on first paint`,
            ).toBe(a.y);
      for (const toggle of await pair.locator(".help-toggle").all()) {
        const topic = await toggle.getAttribute("aria-label");
        await toggle.click();
        const help = page.locator(
          `#${await toggle.getAttribute("aria-controls")}`,
        );
        await expect(help, `${where}: ${topic} opens`).toBeVisible();
        expect(
          await boxes(),
          `${where}: opening ${topic} moved a control in the pair`,
        ).toEqual(before);
        // A help's Show more opens below both controls too.
        const more = help.locator(".help-more");
        if (await more.count()) {
          await more.click();
          await expect(
            help.locator(".hint-more"),
            `${where}: ${topic}'s Show more opens`,
          ).toBeVisible();
          expect(
            await boxes(),
            `${where}: ${topic}'s Show more moved a control in the pair`,
          ).toEqual(before);
        }
        await toggle.click();
        checked++;
      }
    }
    if (time) time.sweep += performance.now() - ready;
  }
  return checked;
}

// One width's sweep for a notebook's test: each spec file declares its own
// tests at 1440 and 390 px, so their results belong to that file.
export async function sweepNotebook(
  page: Page,
  notebook: string,
  width: number,
  setups: (page: Page) => Promise<Setup[]>,
) {
  await page.setViewportSize({ width, height: 1000 });
  const list = await setups(page);
  // The sweep grows with every example; a fixed limit runs out as the
  // gallery grows. A setup and its sweep take up to about two and a half
  // seconds locally and 4.5 on CI, whose software WebGL makes each
  // reload of a WebGL notebook slow, so six is ample. This helper names no
  // notebook, so that the planner selects each notebook's sweep by its own
  // words (docs/contributing.md, Verification plan).
  test.setTimeout(60_000 + 6_000 * list.length);
  const time = { setup: 0, sweep: 0 };
  const opened = await sweepPairs(page, notebook, list, "aside", time);
  // The count is in the report, to compare runs and notice a sweep that
  // stops reaching pairs, with the time its setups took apart from the
  // helps it opened.
  test.info().annotations.push({
    type: "helps opened",
    description: `${opened} after ${list.length} setups`,
  });
  test.info().annotations.push({
    type: "seconds",
    description: `setups ${(time.setup / 1000).toFixed(1)}, sweep ${(time.sweep / 1000).toFixed(1)}`,
  });
  // Guard against a sweep that silently finds nothing.
  expect(
    opened,
    `${notebook}'s sweep opened too few helps`,
  ).toBeGreaterThanOrEqual(3);
}
