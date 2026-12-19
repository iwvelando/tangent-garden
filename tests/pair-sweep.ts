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
type Box = { control: string; x: number; y: number };

// Opens every help toggle of every visible pair after each setup, and its
// Show more, and returns how many it opened. A failure names the notebook,
// the setup, the pair, the help and whether its Show more was open, with
// every control's offset before and after.
export async function sweepPairs(
  page: Page,
  notebook: string,
  setups: Setup[],
  scope = "aside",
) {
  let checked = 0;
  for (const setup of setups) {
    await setup.run();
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
            const r = e.getBoundingClientRect();
            const p = e.closest(".pair")!.getBoundingClientRect();
            return {
              control,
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
          if (a.x !== b.x && Math.abs(a.y - b.y) < 30)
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
  // seconds locally and four and a half on CI, whose software WebGL
  // makes each reload of the 3D notebook slow, so six is ample.
  test.setTimeout(60_000 + 6_000 * list.length);
  const opened = await sweepPairs(page, notebook, list);
  // The count is in the report, to compare runs and notice a sweep that
  // stops reaching pairs.
  test.info().annotations.push({
    type: "helps opened",
    description: `${opened} after ${list.length} setups`,
  });
  // Guard against a sweep that silently finds nothing.
  expect(
    opened,
    `${notebook}'s sweep opened too few helps`,
  ).toBeGreaterThanOrEqual(3);
}
