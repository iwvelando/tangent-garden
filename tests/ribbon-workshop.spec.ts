import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { deflateRawSync } from "node:zlib";
import { choosePreset } from "./helpers";
import { wireStudy } from "./study-link-wire";
import { readModel } from "./threemf";
import { checkSplitWorkspace } from "./workspace-checks";

// Make physical for a framed study's ribbon, through the real worker: the
// half-twist example, its edge followed and its file; a seam that does not
// meet, named and mended in one press, and the way back to the study's own; the
// strip's other faults; the ribbon and the curve's tube in each other's place;
// links old and new; and the split layout. The solid's mathematics are
// physical/ribbon_test.go's.

const workshop = (page: Page) =>
  page.getByRole("dialog", { name: "A printable ribbon" });
const tube = (page: Page) =>
  page.getByRole("dialog", { name: "A printable sculpture" });
const field = (w: Locator, name: string) => w.getByLabel(name, { exact: true });
const validated = "Validated: every required check passes.";
const settledNotebook = (page: Page) =>
  expect(page.locator(".app:visible .spatial-stage")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 60_000 },
  );
const entryButton = (page: Page) =>
  page.locator(".app:visible").getByRole("button", { name: "Make physical…" });
async function prepared(w: Locator) {
  await expect(w.locator(".paths-canvas")).not.toHaveAttribute("data-stale", {
    timeout: 90_000,
  });
  await expect(w.locator(".paths-view")).toHaveAttribute("aria-busy", "false", {
    timeout: 90_000,
  });
  return w.locator(".paths-verdict");
}
async function prepare(w: Locator) {
  await w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  return prepared(w);
}
async function choose(page: Page, example: string) {
  await page.goto("/?study=3d");
  await settledNotebook(page);
  await choosePreset(page, { label: example });
  await settledNotebook(page);
}
async function open(page: Page, example: string) {
  await choose(page, example);
  await entryButton(page).click();
  const w = workshop(page);
  await expect(w).toBeVisible();
  return w;
}
async function saved(page: Page, w: Locator) {
  const download = page.waitForEvent("download");
  await w.getByRole("button", { name: /^Save 3MF/ }).click();
  const file = await download;
  const bytes = await readFile((await file.path())!);
  return { name: file.suggestedFilename(), model: readModel(bytes) };
}
async function copied(page: Page, from: Locator) {
  await page.evaluate(() => {
    delete (window as any).copied;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (v: string) => void ((window as any).copied = v),
      },
    });
  });
  await from.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).copied))
    .toBeTruthy();
  const link: string = await page.evaluate(() => (window as any).copied);
  return { link, study: wireStudy(new URL(link).hash.slice(3)) };
}
const token = (study: object) =>
  deflateRawSync(JSON.stringify({ v: 1, notebook: "3d", study })).toString(
    "base64url",
  );
const facts = (w: Locator) => w.locator(".surfaces-facts");
const mends = (w: Locator) =>
  w.getByRole("list", { name: "Ways to mend it" }).getByRole("button");
const edge = (w: Locator) => w.getByRole("slider", { name: "Along the edge" });
const place = (w: Locator) => w.getByTestId("ribbon-follow");
// How much of the drawing is in the ink of the edge followed so far, in each
// theme's first scheme (palette.ts, derived): orange, redder than it is blue.
const followedInk = (w: Locator) =>
  w.locator(".paths-canvas").evaluate((canvas: HTMLCanvasElement) => {
    const flat = document.createElement("canvas");
    flat.width = canvas.width;
    flat.height = canvas.height;
    const c = flat.getContext("2d")!;
    c.drawImage(canvas, 0, 0);
    const { data } = c.getImageData(0, 0, flat.width, flat.height);
    let n = 0;
    for (let i = 0; i < data.length; i += 4)
      if (data[i] > 1.6 * data[i + 2] && data[i] > 1.3 * data[i + 1]) n++;
    return n;
  });

test("the half-twist example stands on a disk, its one edge takes two trips, and the file holds the ribbon drawn", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const w = await open(page, "A band with one edge");
  await expect(await prepared(w)).toHaveText(validated);
  await expect(facts(w)).toContainText("joined turned over: it has one edge");
  await expect(facts(w)).toContainText("On 1 base: a disk");
  await expect(mends(w)).toHaveCount(0);
  // Once round it is on the other side, and only twice round is it back. The
  // trail grows over both trips.
  await expect(place(w)).toHaveText("0 of 2 trips round the curve.");
  const inked = [await followedInk(w)];
  expect(inked[0]).toBe(0);
  for (const [at, text] of [
    ["0.25", "0.5 of 2 trips round the curve."],
    ["0.5", "Once round, and on the other side of the strip."],
    ["1", "Back where it began after two trips: this strip has one edge."],
  ]) {
    await edge(w).fill(at);
    await expect(place(w)).toHaveText(text);
    inked.push(await followedInk(w));
    expect(inked.at(-1)!).toBeGreaterThan(inked.at(-2)!);
  }
  // Followed again it starts over, runs on its own and pauses where it is.
  const follow = w.getByRole("button", { name: "Follow the edge" });
  await follow.click();
  await expect.poll(() => edge(w).inputValue().then(Number)).toBeLessThan(0.5);
  await expect.poll(() => edge(w).inputValue().then(Number)).toBeGreaterThan(0);
  await w.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(follow).toBeVisible();
  const held = await edge(w).inputValue();
  await page.waitForTimeout(300);
  expect(await edge(w).inputValue()).toBe(held);

  const { name, model } = await saved(page, w);
  expect(name).toBe("a-band-with-one-edge-ribbon-120mm.3mf");
  expect(model.parts).toBe(2);
  expect(model.low).toBe(0);
  expect(model.settings).toMatchObject({
    treatment: "shell",
    side: "symmetric",
    thickness: 3,
    size: 120,
    orientation: "auto",
    source: {
      kind: "ribbon",
      name: "A band with one edge",
      ribbon: { construction: "framed", frame: { twist: 0.5, width: 0.7 } },
    },
    ribbon: { edge: "square", holds: true },
  });
  await w.getByRole("button", { name: "Return to study" }).click();
  await expect(w).toBeHidden();
  await expect(entryButton(page)).toBeFocused();
});

test("a seam that does not meet is named and left open; each way to mend it is one press, and the study's own one more", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const w = await open(page, "The seam of a carried frame");
  await expect(await prepared(w)).toHaveText("Not validated: seam.");
  await expect(facts(w)).toContainText("open, with sealed ends");
  await expect(w.locator(".paths-mark")).toHaveCount(1);
  await expect(w.locator(".paths-mark")).toHaveClass(/seam/);
  await expect(mends(w)).toHaveText([
    "Spread the return angle along the loop: two edges",
    "Twist it −0.06495 turns: one edge",
    "Twist it 0.4351 turns: two edges",
    "Leave a 1.5 mm gap",
  ]);
  // The exact twist, not the one on the button, is set and prepared at once.
  await mends(w).nth(2).click();
  await expect(w.locator(".paths-verdict")).toHaveText(validated, {
    timeout: 60_000,
  });
  await expect(field(w, "Twist (turns)")).toHaveValue("0.43505351");
  await expect(facts(w)).toContainText("it has two edges");
  await expect(mends(w)).toHaveCount(0);
  const back = w.getByRole("button", { name: "Use the study's twist" });
  await expect(
    w.getByText("The study's twist is 0 turns. Use the study's twist"),
  ).toBeVisible();
  const { model } = await saved(page, w);
  expect(model.settings.ribbon.twist).toBe(0.43505351);
  expect(model.settings.source.ribbon.frame.twist).toBe(0);

  // Back to the study's own, which is stale until it is prepared; then the
  // other ways.
  await back.click();
  await expect(back).toHaveCount(0);
  await expect(field(w, "Twist (turns)")).toHaveValue("0");
  await expect(w.locator(".paths-canvas")).toHaveAttribute(
    "data-stale",
    "true",
  );
  await expect(await prepare(w)).toHaveText("Not validated: seam.");
  await mends(w).first().click();
  await expect(w.locator(".paths-verdict")).toHaveText(validated, {
    timeout: 60_000,
  });
  await expect(field(w, "Closed-loop seam")).toHaveValue("distribute");
  await w.getByRole("button", { name: "Use the study's seam" }).click();
  await prepare(w);
  await mends(w).last().click();
  await expect(w.locator(".paths-verdict")).toHaveText(validated, {
    timeout: 60_000,
  });
  await expect(field(w, "Gap at the seam (mm)")).toHaveValue("1.5");
  await expect(facts(w)).toContainText("open, with sealed ends");

  // The link keeps the study as it was and the print's own beside it, and the
  // notebook is unchanged.
  const { study } = await copied(page, w);
  expect(study.config.frame).toMatchObject({ twist: 0, closure: "seam" });
  expect(study.surfacePhysical).toMatchObject({
    open: true,
    ribbon: { gap: 1.5, holds: true },
  });
  await w.getByRole("button", { name: "Return to study" }).click();
  await expect(
    page.locator(".spatial-controls").getByLabel("Twist (turns)", {
      exact: true,
    }),
  ).toHaveValue("0");
  await entryButton(page).click();
  await expect(field(workshop(page), "Gap at the seam (mm)")).toHaveValue(
    "1.5",
  );
});

test("an overlap is called one where it happens; a remedy waits for the settings it was found for; an entry's fault stays under it", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const w = await open(page, "The seam of a carried frame");
  await prepared(w);
  // An edit makes the remedies found for the last ribbon wait.
  await field(w, "Half-width w").fill("0.9");
  await expect(mends(w).first()).toBeDisabled();
  await expect(
    w.getByText("The study's half-width is 0.3. Use the study's width"),
  ).toBeVisible();
  await field(w, "Closed-loop seam").selectOption("distribute");
  await expect(await prepare(w)).toHaveText("Not validated: overlap.");
  const overlap = w.locator(".paths-checks li", { hasText: "Overlap" });
  await expect(overlap).toHaveAttribute("data-status", "fail");
  await expect(overlap).toContainText(/passes through itself in \d+ places/);
  const places = Number((await overlap.textContent())!.match(/in (\d+)/)![1]);
  await expect(w.locator(".paths-mark.overlap")).toHaveCount(places);
  await expect(w.locator(".paths-mark:not(.overlap)")).toHaveCount(0);

  // Folded at its bends and its seam open, each fault has its own remedies.
  await field(w, "Half-width w").fill("2");
  await field(w, "Closed-loop seam").selectOption("seam");
  await expect(await prepare(w)).toHaveText(/^Not validated: .*seam.*bend/);
  await expect(
    w.getByRole("list", { name: "Ways to end the fold" }).getByRole("button"),
  ).toHaveText([/^Narrow it to w = /]);
  await expect(mends(w).filter({ hasText: "Narrow" })).toHaveCount(0);
  await expect(mends(w).first()).toBeEnabled();
  await field(w, "Closed-loop seam").selectOption("distribute");

  await field(w, "Half-width w").fill("0");
  await w.getByRole("button", { name: "Prepare solid" }).click();
  await expect(field(w, "Half-width w")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(w.getByRole("alert")).toHaveText("Give the ribbon a width.");
  await field(w, "Half-width w").fill("");
  await expect(w.getByRole("alert")).toHaveText("Enter a number.");
  await field(w, "Half-width w").fill("0.3");
  // Canceled, a build changes nothing, and it can be asked for again.
  await field(w, "Tolerance (mm)").fill("0.006");
  await w.getByRole("button", { name: "Prepare solid" }).click();
  await w.getByRole("button", { name: "Cancel" }).click();
  await expect(w.getByText("Canceled; nothing was prepared.")).toBeVisible();
  await expect(w.locator(".paths-canvas")).toHaveAttribute(
    "data-stale",
    "true",
  );
  await field(w, "Tolerance (mm)").fill("0.05");
  await expect(await prepare(w)).toHaveText(validated);
});

test("lying down and standing are compared, and the base widens until the piece stands", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const w = await open(page, "A band around the trefoil");
  await expect(await prepared(w)).toHaveText(validated);
  const poses = w.getByTestId("ribbon-poses");
  await expect(poses).toContainText("As the study stands:");
  const area = async (pose: string) =>
    Number(
      (await poses.textContent())!
        .match(new RegExp(`${pose}: ([\\d,]+) mm²`))![1]
        .replace(/,/g, ""),
    );
  expect(await area("Least overhang")).toBeLessThan(
    (await area("As the study stands")) / 2,
  );
  const stands = w.locator(".paths-checks li", { hasText: "How it stands" });
  await expect(stands).toHaveAttribute("data-status", "pass");
  const widen = w.getByLabel("Widen it until the piece stands");
  await expect(widen).toBeChecked();
  await widen.uncheck();
  await prepare(w);
  await expect(stands).toHaveAttribute("data-status", "warn");
  const steady = w
    .getByRole("list", { name: "Ways to steady it" })
    .getByRole("button");
  const margin = (await steady.textContent())!.match(/to ([\d.]+) mm/)![1];
  await steady.click();
  await expect(stands).toHaveAttribute("data-status", "pass", {
    timeout: 60_000,
  });
  await expect(field(w, "Base margin (mm)")).toHaveValue(margin);
});

test("the ribbon and its curve's tube take each other's place, each with settings of its own, and links open the one they hold", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const w = await open(page, "A band around the trefoil");
  await prepared(w);
  await field(w, "Size (mm)").fill("90");
  await field(w, "What prints").selectOption("tube");
  const t = tube(page);
  await expect(t).toBeVisible();
  await expect(w).toHaveCount(0);
  await expect(t.locator(".paths-verdict")).toBeVisible({ timeout: 60_000 });
  await field(t, "Tube diameter (mm)").fill("7");
  const { link, study } = await copied(page, t);
  expect(study.physical).toMatchObject({ open: true, diameter: 7 });
  expect(study.surfacePhysical).toMatchObject({ size: 90 });
  await field(t, "What prints").selectOption("ribbon");
  await expect(workshop(page)).toBeVisible();
  await expect(t).toHaveCount(0);
  await expect(field(workshop(page), "Size (mm)")).toHaveValue("90");
  await field(workshop(page), "What prints").selectOption("tube");
  await expect(field(tube(page), "Tube diameter (mm)")).toHaveValue("7");
  // The notebook opens again on the one left last.
  await page.keyboard.press("Escape");
  await expect(tube(page)).toHaveCount(0);
  await entryButton(page).click();
  await expect(tube(page)).toBeVisible();

  await page.goto("/");
  await page.goto(link);
  await expect(tube(page)).toBeVisible();
  // A link made before ribbons printed holds the tube's settings alone, and
  // its study still opens on them.
  const { surfacePhysical: _, ...older } = study;
  older.physical = { ...older.physical, open: undefined };
  await page.goto("/");
  await page.goto(`/?study=3d#s=${token(older)}`);
  await settledNotebook(page);
  await entryButton(page).click();
  await expect(field(tube(page), "Tube diameter (mm)")).toHaveValue("7");
  // One with a setting no ribbon has names it.
  await page.goto("/");
  await page.goto(
    `/?study=3d#s=${token({ ...study, surfacePhysical: { ...study.surfacePhysical, ribbon: { edge: "sharp" } } })}`,
  );
  await expect(page.getByText(/surfacePhysical\.ribbon\.edge/)).toBeVisible();
});

test("a trajectory's ribbon, known at its samples alone, is not offered; its tube is", async ({
  page,
}) => {
  await choose(page, "A ribbon along Rössler's band");
  await entryButton(page).click();
  const flight = page.getByRole("dialog", { name: "A printable flight" });
  await expect(flight).toBeVisible();
  await expect(field(flight, "What prints")).toHaveCount(0);
});

for (const size of [
  { width: 1024, height: 600 },
  { width: 844, height: 390 },
])
  test(`the ribbon workshop opens split at ${size.width} × ${size.height}, its edge followed beside its settings`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(size);
    const d = await open(page, "A band with one edge");
    await prepared(d);
    await checkSplitWorkspace(page, d, {
      back: d.getByRole("button", { name: "Return to study", exact: true }),
      drawings: d.locator(".paths-canvas"),
      aspect: 4 / 3,
      least: 130,
      inView: [],
      first: d.locator(".workspace-panel :is(input, select)").first(),
    });
    await edge(d).fill("0.5");
    await expect(place(d)).toBeInViewport();
    await expect(d.locator(".paths-canvas")).toBeInViewport();
  });
