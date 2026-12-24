import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { choosePreset } from "./helpers";
import { wireStudy } from "./study-link-wire";
import { readModel } from "./threemf";
import { checkSplitWorkspace, splitSizes } from "./workspace-checks";

// Make physical for the 3D notebook's surfaces and level sets: the
// catalog's pieces and ordinary studies through the real worker; entry and
// exact return; the solid and shell treatments, bases and orientation;
// edits, refusals under their fields, cancellation; the saved 3MF read back
// independently; links old and new; and the split layout. The solids'
// mathematics are physical/surface*_test.go's.

const workshop = (page: Page) =>
  page.getByRole("dialog", { name: "A printable surface" });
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
// Waits for the solid the settings ask for.
async function prepared(w: Locator) {
  await expect(w.locator(".paths-view")).toHaveAttribute("aria-busy", "false", {
    timeout: 90_000,
  });
  await expect(w.locator(".paths-canvas")).not.toHaveAttribute("data-stale");
  await expect(w.locator(".paths-verdict")).toBeVisible();
  return w.locator(".paths-verdict");
}
async function prepare(w: Locator) {
  await w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  return prepared(w);
}
async function saved(page: Page, w: Locator) {
  const download = page.waitForEvent("download");
  await w.getByRole("button", { name: /^Save 3MF/ }).click();
  const file = await download;
  const bytes = await readFile((await file.path())!);
  return { name: file.suggestedFilename(), bytes, model: readModel(bytes) };
}
async function open(page: Page, example: string) {
  await page.goto("/?study=3d");
  await settledNotebook(page);
  await choosePreset(page, { label: example });
  await settledNotebook(page);
  await entryButton(page).click();
  const w = workshop(page);
  await expect(w).toBeVisible();
  return w;
}
const facts = (w: Locator) => w.locator(".surfaces-facts");

test("the helicoid staircase opens with its print, saves the file it draws, and returns to the study unchanged", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const w = await open(page, "A helicoid staircase");
  await expect(
    w.getByRole("button", { name: "Return to study" }),
  ).toBeFocused();
  await expect(
    w.getByText("Make physical · A helicoid staircase"),
  ).toBeVisible();
  // It prepares on opening, with the catalog's settings: a 2 mm band
  // centered on the sheet, on a disk. An open sheet offers no solid.
  await expect(await prepared(w)).toHaveText(validated);
  await expect(field(w, "Treatment")).toHaveCount(0);
  await expect(field(w, "Wall side")).toHaveValue("symmetric");
  await expect(field(w, "Wall thickness (mm)")).toHaveValue("2");
  await expect(field(w, "Size (mm)")).toHaveValue("120");
  await expect(field(w, "Base")).toHaveValue("disk");
  await expect(facts(w)).toContainText("a 2 mm wall");
  await expect(facts(w)).toContainText("On 1 base: a disk");
  await expect(w.locator(".paths-legend")).toContainText(
    "Base · the slicer joins the solid sunk into it",
  );
  await w.getByText("Construction and work").click();
  const triangles = Number(
    (await w.locator(".paths-stats").textContent())!
      .match(/([\d,]+) triangles/)![1]
      .replace(/,/g, ""),
  );
  const { name, model } = await saved(page, w);
  expect(name).toBe("a-helicoid-staircase-shell-120mm.3mf");
  expect(model.unit).toBe("millimeter");
  // The sheet and its disk: two parts the slicer joins; the drawing holds
  // both.
  expect(model.parts).toBe(2);
  expect(model.bodies).toBe(2);
  expect(triangles).toBeGreaterThan(0);
  await expect(w.locator(".paths-canvas")).toHaveAttribute(
    "data-triangles",
    String(triangles),
  );
  // The sheet's largest extent is the size; the band adds less than its
  // thickness, and the disk lifts it by its thickness less the sink.
  expect(Math.max(...model.size)).toBeGreaterThan(120.9);
  expect(Math.max(...model.size)).toBeLessThan(123);
  expect(model.low).toBe(0);
  // The settings record the study's surface as Go read it.
  expect(model.settings).toMatchObject({
    version: 1,
    treatment: "shell",
    side: "symmetric",
    thickness: 2,
    size: 120,
    tolerance: 0.05,
    base: { kind: "disk", thickness: 2.4, sink: 1.5, margin: 4 },
    source: {
      kind: "patch",
      name: "A helicoid staircase",
      patch: { kind: "helicoid-catenoid", b: 0, vMin: -1.8, vMax: 1.8 },
    },
  });
  expect(model.settings.source.patch.uMax).toBeCloseTo(2 * Math.PI, 15);

  // An edit is kept when the workshop closes, and the study is unchanged.
  await field(w, "Wall side").selectOption("outward");
  await w.getByRole("button", { name: "Return to study" }).click();
  await expect(w).toBeHidden();
  await expect(entryButton(page)).toBeFocused();
  await entryButton(page).click();
  await expect(field(workshop(page), "Wall side")).toHaveValue("outward");
  await prepared(workshop(page));
  await page.keyboard.press("Escape");
  await expect(workshop(page)).toBeHidden();
  await expect(entryButton(page)).toBeFocused();
});

test("edits wait for Prepare; a refusal names its field; canceled and superseded jobs never apply", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const w = await open(page, "A catenoid's throat");
  await expect(await prepared(w)).toHaveText(validated);
  const save = w.getByRole("button", { name: /^Save 3MF/ });
  const before = await facts(w).textContent();
  // An edit marks the solid as before it, and Save waits.
  await field(w, "Wall thickness (mm)").fill("3");
  await expect(w.getByRole("status")).toContainText(
    "Settings changed: prepare again",
  );
  await expect(save).toBeDisabled();
  await expect(w.locator(".paths-canvas")).toHaveAttribute(
    "data-stale",
    "true",
  );
  // Go refuses a wall thinner than 0.2 mm under its own control.
  await field(w, "Wall thickness (mm)").fill("0.1");
  await w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  const thickness = field(w, "Wall thickness (mm)");
  await expect(thickness).toHaveAttribute("aria-invalid", "true");
  await expect(
    w
      .locator(".field", { has: page.getByLabel("Wall thickness (mm)") })
      .getByRole("alert"),
  ).toHaveText("Thickness must be 0.2–50 mm and at most half the size.");
  // An empty length is asked for before Go is.
  await thickness.fill("");
  await expect(
    w.getByRole("button", { name: /^Prepare (solid|again)$/ }),
  ).toBeDisabled();
  await expect(
    w
      .locator(".field", { has: page.getByLabel("Wall thickness (mm)") })
      .getByRole("alert"),
  ).toHaveText("Enter a length in millimeters.");
  await thickness.fill("2");
  await expect(facts(w)).toHaveText(before!);
  await expect(save).toBeEnabled();
  // Cancel ends the job: the earlier solid stays.
  await field(w, "Size (mm)").fill("140");
  await w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await w.getByRole("button", { name: "Cancel" }).click();
  await expect(w.getByRole("status")).toHaveText(
    "Canceled; nothing was prepared. Settings changed: prepare again before saving.",
  );
  await page.waitForTimeout(2000);
  await expect(facts(w)).toHaveText(before!);
  await expect(save).toBeDisabled();
  // A job whose settings change while it runs answers the old settings:
  // its solid is drawn as stale and cannot be saved.
  await w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await field(w, "Size (mm)").fill("90");
  await expect(w.getByRole("status")).toContainText("Prepared", {
    timeout: 90_000,
  });
  await expect(save).toBeDisabled();
  await expect(w.locator(".paths-verdict")).toContainText(
    "Settings changed since",
  );
  await expect(w.locator(".paths-canvas")).toHaveAttribute(
    "data-stale",
    "true",
  );
});

// A study by link: a preset's study with its surface or settings edited.
async function openLink(page: Page, name: string, edit: (s: any) => void) {
  const { presetStudy } = await import("../web/spatial/link");
  const { spatialPresets } = await import("../web/spatial/presets");
  const { writeStudyLink } = await import("../web/study-link");
  const study = structuredClone(
    presetStudy(spatialPresets.findIndex((p) => p.name === name)),
  ) as any;
  edit(study);
  await page.goto(`/?study=3d#s=${await writeStudyLink("3d", study)}`);
  await settledNotebook(page);
}

test("a closed torus prints as a sealed shell or filled; a folded offset is marked; an open band refuses a solid under Treatment", async ({
  page,
}) => {
  test.setTimeout(180_000);
  // The whole torus: both seams close it.
  await openLink(page, "A torus revealing its centers", (s) => {
    s.config.surface.vMin = 0;
    s.config.surface.vMax = 2 * Math.PI;
  });
  await entryButton(page).click();
  const w = workshop(page);
  // A study without settings starts from the defaults: a 2 mm shell
  // centered on the surface, 100 mm across, sealed with one void.
  await expect(await prepared(w)).toHaveText(validated);
  await expect(w.getByText("Make physical · Torus")).toBeVisible();
  await expect(field(w, "Treatment")).toHaveValue("shell");
  await expect(field(w, "Size (mm)")).toHaveValue("100");
  await expect(field(w, "Base")).toHaveValue("none");
  await expect(facts(w)).toContainText("with 1 sealed void");
  await expect(facts(w)).toContainText("its u and v seam welded");
  await expect(w.locator(".paths-legend")).toContainText(
    "The sealed void's wall, inside",
  );
  expect((await saved(page, w)).model.bodies).toBe(2);
  // Filled, it is one body, and the shell's controls leave.
  await field(w, "Treatment").selectOption("solid");
  await expect(field(w, "Wall side")).toHaveCount(0);
  await expect(field(w, "Wall thickness (mm)")).toHaveCount(0);
  await expect(await prepare(w)).toHaveText(validated);
  await expect(facts(w)).toContainText(", filled.");
  const solid = await saved(page, w);
  expect(solid.name).toBe("torus-solid-100mm.3mf");
  expect(solid.model.bodies).toBe(1);
  expect(solid.model.settings.side).toBeUndefined();
  expect(solid.model.settings.thickness).toBeUndefined();
  // Grown inward past the tube's radius, the offset folds: not validated,
  // and marked where it does.
  await field(w, "Treatment").selectOption("shell");
  await field(w, "Wall side").selectOption("inward");
  await field(w, "Wall thickness (mm)").fill("40");
  await expect(await prepare(w)).toContainText(
    "Not validated: offset within the bend",
  );
  await expect(
    w.locator('.paths-checks li[data-status="fail"]', {
      hasText: "Offset within the bend",
    }),
  ).toBeVisible();
  await expect(w.locator(".paths-marks circle").first()).toBeAttached();
  await expect(w.locator(".paths-legend")).toContainText("Where a check fails");
  await expect(
    w.getByRole("button", { name: "Save 3MF (not validated) ↓" }),
  ).toBeEnabled();

  // The preset's own band has open rims: a link's solid is refused under
  // Treatment, and a shell then prints.
  const { defaultProfiles, profileValues } =
    await import("../web/print-settings");
  await openLink(page, "A torus revealing its centers", (s) => {
    s.surfacePhysical = {
      version: 1,
      treatment: "solid",
      side: "symmetric",
      thickness: 2,
      size: 100,
      tolerance: 0.05,
      profile: profileValues(defaultProfiles[0]),
    };
  });
  await entryButton(page).click();
  const band = workshop(page);
  const treatment = field(band, "Treatment");
  await expect(treatment).toHaveAttribute("aria-invalid", "true", {
    timeout: 60_000,
  });
  await expect(
    band
      .locator(".field", { has: page.getByLabel("Treatment") })
      .getByRole("alert"),
  ).toContainText("Only a closed surface encloses a solid");
  await treatment.selectOption("shell");
  await expect(await prepare(band)).toHaveText(validated);
  await expect(facts(band)).toContainText("An open patch, its u seam welded");
});

test("a level set prints filled on its own grid; the tanglecube stands on four disks", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const w = await open(page, "The tanglecube");
  // The catalog prints it on 64 cells, on a disk under each lowest lobe.
  await expect(await prepared(w)).toHaveText(validated);
  await expect(field(w, "Treatment")).toHaveCount(0);
  await expect(field(w, "Wall thickness (mm)")).toHaveCount(0);
  await expect(field(w, "Cells for printing")).toHaveValue("64");
  await expect(facts(w)).toContainText("A level set of 1 piece (genus 5)");
  await expect(facts(w)).toContainText("On 4 bases: a disk");
  await expect(w.locator(".paths-legend")).toContainText("Bases · the slicer");
  const four = await saved(page, w);
  expect(four.name).toBe("the-tanglecube-solid-80mm.3mf");
  expect(four.model.parts).toBe(5);
  expect(four.model.settings.source.implicit.cells).toBe(64);
  // Empty is the study's own grid, 48 cells: its faces stray farther than
  // 0.15 mm from the level set.
  await field(w, "Cells for printing").fill("");
  await expect(w.getByText("Empty: the study's 48 cells.")).toBeVisible();
  await expect(await prepare(w)).toHaveText("Not validated: surface accuracy.");
  // Past the mesher's grid, Go refuses under the field.
  await field(w, "Cells for printing").fill("200");
  await w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await expect(field(w, "Cells for printing")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await w.getByRole("button", { name: "Return to study" }).click();

  // A level set without the catalog's settings starts filled, at 100 mm.
  await choosePreset(page, { label: "A sphere and its latitudes" });
  await settledNotebook(page);
  await entryButton(page).click();
  const sphere = workshop(page);
  await expect(await prepared(sphere)).toHaveText(validated);
  await expect(field(sphere, "Size (mm)")).toHaveValue("100");
  await expect(field(sphere, "Tolerance (mm)")).toHaveValue("0.15");
  await expect(field(sphere, "Cells for printing")).toHaveValue("");
  await expect(facts(sphere)).toContainText(", filled.");
});

test("a sheet's shell settings, kept as the study becomes a level set, print it filled", async ({
  page,
}) => {
  test.setTimeout(180_000);
  // The staircase's settings are a shell; the study then becomes a level
  // set, which offers no Treatment and prints only filled.
  const w = await open(page, "A helicoid staircase");
  await prepared(w);
  await w.getByRole("button", { name: "Return to study" }).click();
  await expect(w).toBeHidden();
  await page
    .locator(".app:visible")
    .getByLabel("Spatial definition", { exact: true })
    .selectOption("implicit");
  await settledNotebook(page);
  await entryButton(page).click();
  const level = workshop(page);
  await expect(field(level, "Treatment")).toHaveCount(0);
  await prepared(level);
  await expect(level.getByRole("alert")).toHaveCount(0);
  await expect(facts(level)).toContainText(", filled.");
  // The size, tolerance and base carry over (the sheet's 0.05 mm is finer
  // than the level set's grid, which the accuracy check says); the solid
  // is what the file records.
  await expect(field(level, "Size (mm)")).toHaveValue("120");
  await expect(field(level, "Tolerance (mm)")).toHaveValue("0.05");
  await expect(field(level, "Base")).toHaveValue("disk");
  const { model } = await saved(page, level);
  expect(model.settings.treatment).toBe("solid");
  expect(model.settings.thickness).toBeUndefined();
});

test("bases follow the choice, and the monkey saddle turns to its least overhang", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const w = await open(page, "A catenoid's throat");
  await expect(await prepared(w)).toHaveText(validated);
  // A ring under the rim, a disk when asked, none at all.
  await expect(facts(w)).toContainText("On 1 base: a ring");
  await field(w, "Base").selectOption("disk");
  await prepare(w);
  await expect(facts(w)).toContainText("On 1 base: a disk");
  await field(w, "Base").selectOption("none");
  await expect(field(w, "Base thickness (mm)")).toHaveCount(0);
  await prepare(w);
  await expect(facts(w)).not.toContainText("base");
  await expect(w.locator(".paths-legend")).not.toContainText("Base");
  const bare = await saved(page, w);
  expect(bare.model.parts).toBe(1);
  expect(bare.model.low).toBe(0);
  // A new base starts from the defaults; a sink deeper than the base is
  // refused under its own field.
  await field(w, "Base").selectOption("ring");
  await expect(field(w, "Base thickness (mm)")).toHaveValue("2.4");
  await expect(field(w, "Sink into the base (mm)")).toHaveValue("1.5");
  await expect(field(w, "Base margin (mm)")).toHaveValue("4");
  await field(w, "Sink into the base (mm)").fill("5");
  await w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await expect(field(w, "Sink into the base (mm)")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await w.getByRole("button", { name: "Return to study" }).click();

  // The monkey saddle stands on its edge: less overhangs than upright.
  await choosePreset(page, { label: "A monkey saddle" });
  await settledNotebook(page);
  await entryButton(page).click();
  const m = workshop(page);
  await expect(await prepared(m)).toHaveText(validated);
  await expect(field(m, "Orientation")).toHaveValue("auto");
  const share = async () =>
    Number(
      (await facts(m).textContent())!.match(/([\d.]+)% of its surface/)![1],
    );
  await expect(facts(m)).toContainText("Turned to the least overhang");
  const turned = await share();
  await field(m, "Orientation").selectOption("study");
  await prepare(m);
  await expect(facts(m)).toContainText("As the study stands");
  expect(await share()).toBeGreaterThan(turned);
});

test("links carry the settings, open or closed; older and damaged links open without the workshop", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          (window as any).copied = value;
        },
      },
    }),
  );
  const w = await open(page, "Midway from helicoid to catenoid");
  await prepared(w);
  await field(w, "Size (mm)").fill("2*45");
  await field(w, "Orientation").selectOption("auto");
  await field(w, "Printer").selectOption({ index: 1 });
  const share = w.getByRole("button", { name: "Copy link", exact: true });
  await expect(share).toBeEnabled();
  await share.click();
  await expect
    .poll(() => page.evaluate(() => (window as any).copied))
    .toBeTruthy();
  const link: string = await page.evaluate(() => (window as any).copied);
  const study = wireStudy(new URL(link).hash.slice(3));
  expect(study.surfacePhysical).toMatchObject({
    version: 1,
    open: true,
    treatment: "shell",
    side: "symmetric",
    size: 90,
    orientation: "auto",
    base: { kind: "disk" },
    profile: { id: "prusa-mk3s-0.4" },
  });
  // An empty required field makes no link.
  await field(w, "Size (mm)").fill("");
  await expect(share).toBeDisabled();
  await field(w, "Size (mm)").fill("90");
  await w.getByRole("button", { name: "Return to study" }).click();

  // The notebook's link keeps them, closed.
  await page.evaluate(() => delete (window as any).copied);
  await page
    .locator(".app:visible")
    .getByRole("button", { name: "Copy link", exact: true })
    .click();
  await expect
    .poll(() => page.evaluate(() => (window as any).copied))
    .toBeTruthy();
  const closed: string = await page.evaluate(() => (window as any).copied);
  expect(wireStudy(new URL(closed).hash.slice(3)).surfacePhysical).toEqual({
    ...study.surfacePhysical,
    open: undefined,
  });

  // The open link opens the workshop over its study.
  await page.goto("/");
  await page.goto(link);
  const reopened = workshop(page);
  await expect(reopened).toBeVisible();
  await expect(field(reopened, "Size (mm)")).toHaveValue("90");
  await expect(field(reopened, "Orientation")).toHaveValue("auto");
  await expect(field(reopened, "Printer")).toHaveValue("1");
  await expect(await prepared(reopened)).toHaveText(validated);
  await reopened.getByRole("button", { name: "Return to study" }).click();
  await expect(reopened).toHaveCount(0);

  // A link made before the workshop opens the study alone, and the
  // workshop starts from the defaults.
  const { surfacePhysical: _, ...older } = study;
  const { deflateRawSync } = await import("node:zlib");
  const token = (s: object) =>
    deflateRawSync(JSON.stringify({ v: 1, notebook: "3d", study: s })).toString(
      "base64url",
    );
  await page.goto("/");
  await page.goto(`/?study=3d#s=${token(older)}`);
  await settledNotebook(page);
  await expect(workshop(page)).toHaveCount(0);
  await entryButton(page).click();
  const fresh = workshop(page);
  await expect(field(fresh, "Size (mm)")).toHaveValue("100");
  await expect(field(fresh, "Base")).toHaveValue("none");
  await page.keyboard.press("Escape");
  // A damaged one names its field.
  await page.goto("/");
  await page.goto(
    `/?study=3d#s=${token({ ...study, surfacePhysical: { ...study.surfacePhysical, side: "both" } })}`,
  );
  await expect(page.getByText(/surfacePhysical\.side/)).toBeVisible();
  await expect(workshop(page)).toHaveCount(0);
});

// The standalone workspace shell (docs/architecture.md, Standalone workspace
// shell): on first opening at a short or sideways screen, the way back and
// the solid's drawing are in view beside its settings, which alone scroll.
for (const size of splitSizes)
  test(`the surface workshop opens split at ${size.width} × ${size.height}: settings beside the drawing, nothing to scroll first`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(size);
    const d = await open(page, "A catenoid's throat");
    await prepared(d);
    await checkSplitWorkspace(page, d, {
      back: d.getByRole("button", { name: "Return to study", exact: true }),
      drawings: d.locator(".paths-canvas"),
      aspect: 4 / 3,
      least: 130,
      inView: [],
      first: d.locator(".workspace-panel :is(input, select)").first(),
    });
  });
