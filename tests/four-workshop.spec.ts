import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { deflateRawSync } from "node:zlib";
import { chooseNotebook, choosePreset } from "./helpers";
import { wireStudy } from "./study-link-wire";
import { readModel, unzip } from "./threemf";
import { checkSplitWorkspace, splitSizes } from "./workspace-checks";

// Make physical for the 4D notebook's dual pairs, through the real worker:
// a one-plane section opens the section workshop, a shadow the path
// workshop as a framework. Entry where the descriptor admits it and exact
// return; the configuration, a base, refusals under their fields; the
// framework's members, crossing policy and provenance; the saved 3MF and
// its tg:source read back independently; the 3D camera never reaching the
// print while the 4D rotation does; links old, new and damaged; and the
// split layout. The mathematics are engine4/print_test.go's and
// physical/section_test.go's and framework_test.go's.

const section = (page: Page) =>
  page.getByRole("dialog", { name: "A true section" });
const framework = (page: Page) =>
  page.getByRole("dialog", { name: "A projected framework" });
const field = (w: Locator, name: string) => w.getByLabel(name, { exact: true });
const validated = "Validated: every required check passes.";
const notebook = (page: Page) => page.locator(".app:visible");
const entryButton = (page: Page) =>
  notebook(page).getByRole("button", { name: "Make physical…" });
// Waits for the solid the settings ask for.
async function prepared(w: Locator) {
  await expect(w.locator(".paths-view")).toHaveAttribute("aria-busy", "false", {
    timeout: 90_000,
  });
  await expect(w.locator(".paths-canvas")).not.toHaveAttribute("data-stale");
  await expect(w.locator(".paths-verdict")).toBeVisible({ timeout: 90_000 });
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
  const xml = unzip(bytes).get("3D/3dmodel.model")!.toString("utf8");
  const source = JSON.parse(
    xml
      .match(/<metadata name="tg:source">([^<]*)</)![1]
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&"),
  );
  return {
    name: file.suggestedFilename(),
    bytes,
    model: readModel(bytes),
    source,
  };
}
async function openPreset(page: Page, label: string) {
  await page.goto("/?study=4d");
  await choosePreset(page, { label });
  await expect(entryButton(page)).toBeEnabled({ timeout: 60_000 });
  await entryButton(page).click();
}
// A 4D study by link: a preset's study, edited.
async function openLink(page: Page, name: string, edit: (s: any) => void) {
  const { presetStudy } = await import("../web/tesseract/link");
  const { tesseractPresets } = await import("../web/tesseract/presets");
  const study = structuredClone(
    presetStudy(tesseractPresets.findIndex((p) => p.name === name)),
  ) as any;
  edit(study);
  await page.goto("/");
  await page.goto(`/?study=4d#s=${token(study)}`);
}
const token = (study: object) =>
  deflateRawSync(JSON.stringify({ v: 1, notebook: "4d", study })).toString(
    "base64url",
  );
const copyLinks = (page: Page) =>
  page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          (window as any).copied = value;
        },
      },
    }),
  );
async function copied(page: Page, button: Locator) {
  await page.evaluate(() => delete (window as any).copied);
  await button.click();
  await expect
    .poll(() => page.evaluate(() => (window as any).copied))
    .toBeTruthy();
  const link: string = await page.evaluate(() => (window as any).copied);
  return { link, study: wireStudy(new URL(link).hash.slice(3)) };
}

test("A crystal meeting its own dual prints its true section, saves the file it draws, and returns to the study unchanged", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await openPreset(page, "A crystal meeting its own dual");
  const w = section(page);
  await expect(
    w.getByRole("button", { name: "Return to study" }),
  ).toBeFocused();
  await expect(
    w.getByText("Make physical · A crystal meeting its own dual"),
  ).toBeVisible();
  // It prepares on opening: the 24-cell's section, resting on a facet.
  await expect(await prepared(w)).toHaveText(validated);
  await expect(field(w, "Section of")).toHaveValue("primal");
  await expect(field(w, "Size (mm)")).toHaveValue("80");
  await expect(field(w, "Orientation")).toHaveValue("auto");
  const facts = w.getByTestId("section-provenance");
  await expect(facts).toContainText(
    "The 24-cell's section by w = 0 after the 4D rotation: 32 vertices, 48 edges and 18 facets, V − E + F = 2.",
  );
  await expect(facts).toContainText(
    "Every vertex is where an edge of the 24-cell crosses the plane.",
  );
  await expect(w.locator(".paths-canvas")).toHaveAttribute(
    "data-kind",
    "section",
  );
  const gem = await saved(page, w);
  expect(gem.name).toBe(
    "a-crystal-meeting-its-own-dual-24-cell-section-80mm.3mf",
  );
  expect(gem.model.unit).toBe("millimeter");
  expect(gem.model.bodies).toBe(1);
  expect(gem.model.settings).toMatchObject({
    size: 80,
    orientation: "auto",
    source: {
      name: "A crystal meeting its own dual",
      configuration: "primal",
      section: { object: "cell24", mode: "section", slice: 0, count: 1 },
    },
  });
  // Only the 4D definition reaches the request: no camera, no layers.
  expect(JSON.stringify(gem.model.settings)).not.toMatch(
    /yaw|pitch|zoom|camera|layers|diagramView/,
  );
  expect(Math.max(...gem.model.size)).toBeCloseTo(80, 6);
  expect(gem.model.low).toBe(0);
  // The section's own incidence travels in the file.
  expect(gem.source.facets).toBe(18);
  expect(gem.source.facetCells).toHaveLength(18);
  expect(gem.source.origins).toHaveLength(32);

  // An edit waits for Prepare; returning keeps it and the study.
  await field(w, "Size (mm)").fill("2*45");
  await field(w, "Size (mm)").blur();
  await expect(w.getByRole("status")).toContainText(
    "Settings changed: prepare again before saving.",
  );
  await expect(w.getByRole("button", { name: /^Save 3MF/ })).toBeDisabled();
  await w.getByRole("button", { name: "Return to study" }).click();
  await expect(w).toHaveCount(0);
  await expect(entryButton(page)).toBeFocused();
  await expect(
    notebook(page).getByRole("button", { name: "Browse notebook examples" }),
  ).toContainText("A crystal meeting its own dual");
  await entryButton(page).click();
  await expect(field(section(page), "Size (mm)")).toHaveValue("90");
  await page.keyboard.press("Escape");
  await expect(section(page)).toHaveCount(0);
  await expect(entryButton(page)).toBeFocused();
});

test("the dual's section, a disk base, refusals under their fields, and the study's own plane", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await openPreset(page, "A crystal meeting its own dual");
  const w = section(page);
  await prepared(w);
  // The dual's section by the same plane.
  await field(w, "Section of").selectOption("dual");
  await expect(await prepare(w)).toHaveText(validated);
  await expect(w.getByTestId("section-provenance")).toContainText(
    "The dual 24-cell's section",
  );
  // A disk base under the facet it rests on: a second part of the file.
  await w.getByLabel("Stand on a disk base").check();
  await expect(field(w, "Base thickness (mm)")).toHaveValue("2.4");
  await expect(field(w, "Sink into the base (mm)")).toHaveValue("1.5");
  await expect(field(w, "Base margin (mm)")).toHaveValue("4");
  await expect(await prepare(w)).toHaveText(validated);
  await expect(w.locator(".paths-legend")).toContainText(
    "Base · the slicer joins the solid sunk into it",
  );
  await expect(
    w.getByRole("list", { name: "Against the printer" }),
  ).toContainText("Bases: 1 disk and 0 rings, 2.4 mm thick");
  const based = await saved(page, w);
  expect(based.model.settings).toMatchObject({
    source: { configuration: "dual" },
    base: { kind: "disk", thickness: 2.4, sink: 1.5, margin: 4 },
  });
  expect(based.model.parts).toBe(2);
  // A sink deeper than the base is refused under its field; an empty one
  // never reaches Go.
  await field(w, "Sink into the base (mm)").fill("3");
  await field(w, "Sink into the base (mm)").blur();
  await w.getByRole("button", { name: "Prepare again" }).click();
  await expect(
    w
      .locator(".field")
      .filter({ hasText: "Sink into the base (mm)" })
      .getByRole("alert"),
  ).toContainText("no deeper than the base");
  await field(w, "Size (mm)").fill("");
  await expect(
    w.locator(".field").filter({ hasText: "Size (mm)" }).getByRole("alert"),
  ).toContainText("Enter a length in millimeters.");
  await expect(
    w.getByRole("button", { name: /^Prepare (solid|again)$/ }),
  ).toBeDisabled();
  await field(w, "Size (mm)").fill("80");
  await field(w, "Sink into the base (mm)").fill("1.5");
  await w.getByLabel("Stand on a disk base").uncheck();
  await w.getByRole("button", { name: "Return to study" }).click();

  // Beyond the dual 24-cell the study's plane misses it: refused, naming
  // the study, which the edit has made its own.
  const offset = notebook(page).getByLabel("Slice offset h", { exact: true });
  await offset.fill("1.2");
  await offset.blur();
  await expect(entryButton(page)).toBeEnabled({ timeout: 60_000 });
  await entryButton(page).click();
  const refused = section(page);
  await expect(refused.getByRole("alert")).toContainText(
    "24-cell and its dual: The plane misses the dual 24-cell at this offset",
  );
  await expect(refused.locator(".paths-verdict")).toHaveCount(0);
  // The 24-cell still meets it there.
  await field(refused, "Section of").selectOption("primal");
  await expect(await prepare(refused)).toHaveText(validated);
  await page.keyboard.press("Escape");

  // A family of planes has no physical reading: no entry.
  await notebook(page).getByLabel("Section count", { exact: true }).fill("3");
  await notebook(page)
    .getByLabel("Section count", { exact: true })
    .press("Tab");
  await expect(entryButton(page)).toHaveCount(0);
});

test("the study's own section: the 3D camera never reaches the print, the 4D rotation does", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await openPreset(page, "A tesseract meeting its dual");
  let w = section(page);
  await expect(await prepared(w)).toHaveText(validated);
  // Cut corner first, the tesseract's section is an octahedron.
  await expect(w.getByTestId("section-provenance")).toContainText(
    "6 vertices, 12 edges and 8 facets",
  );
  const before = await saved(page, w);
  await page.keyboard.press("Escape");

  // Turn the notebook's 3D camera to a named view: the same file, byte for
  // byte.
  await notebook(page)
    .getByRole("button", { name: "Top", exact: true })
    .click();
  await entryButton(page).click();
  w = section(page);
  await prepared(w);
  const after = await saved(page, w);
  expect(after.bytes.equals(before.bytes)).toBe(true);
  await page.keyboard.press("Escape");

  // A 4D rotation edit in the study changes it.
  const xw = notebook(page).getByLabel("xw angle", { exact: true });
  await xw.fill("0.8");
  await xw.blur();
  await expect(entryButton(page)).toBeEnabled({ timeout: 60_000 });
  await entryButton(page).click();
  w = section(page);
  await prepared(w);
  const turned = await saved(page, w);
  expect(turned.bytes.equals(before.bytes)).toBe(false);
  expect(turned.model.settings.source.section.angles[3]).toBe(0.8);
});

test("Cube within a cube prints the whole tesseract, joined only where its edges meet in four dimensions", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await openPreset(page, "Cube within a cube, and its dual");
  const w = framework(page);
  await expect(
    w.getByRole("button", { name: "Return to study" }),
  ).toBeFocused();
  await expect(await prepared(w)).toHaveText(validated);
  // The descriptor offers the cell's view and every whole configuration;
  // a study showing the crystal starts from the whole tesseract.
  await expect(field(w, "Print")).toHaveValue("primal");
  await expect(field(w, "Print").locator("option")).toHaveText([
    "The selected cell, its diagonals and the dual's edges from its center",
    "The whole tesseract",
    "The whole 16-cell",
    "Both whole configurations",
  ]);
  await expect(field(w, "Where the shadow crosses")).toHaveValue("refuse");
  await expect(field(w, "On the bed")).toHaveValue("hull");
  // What a framework cannot be is not offered.
  await expect(field(w, "Construction")).toHaveCount(0);
  await expect(field(w, "Path error (mm)")).toHaveCount(0);
  await expect(w.getByRole("group", { name: "Pieces to print" })).toHaveCount(
    0,
  );
  await expect(w.getByTestId("framework-provenance")).toContainText(
    "32 edges of the whole tesseract, through the perspective shadow, joined at 96 pairs where they meet in four dimensions, at 16 source points.",
  );
  await expect(w.getByTestId("framework-manufactured")).toHaveCount(0);
  const frame = await saved(page, w);
  expect(frame.model.settings).toMatchObject({
    policy: "auto",
    size: 120,
    diameter: 3,
    sources: [
      {
        kind: "framework",
        framework: {
          members: "primal",
          crossings: "refuse",
          rest: "hull",
          shadow: { object: "cell16", mode: "perspective", distance: 2.5 },
        },
      },
    ],
  });
  expect(frame.source.joints).toHaveLength(96);
  expect(frame.source.manufactured).toEqual([]);
  expect(
    new Set(frame.source.joints.map((j: { point: string }) => j.point)).size,
  ).toBe(16);

  // On a disk base, the edges lying on the bed sink into it.
  await w.getByLabel("Stand on a disk base").check();
  await expect(await prepare(w)).toHaveText(validated);
  await expect(w.locator(".paths-evidence")).toContainText("with a base");
  await page.keyboard.press("Escape");
  await expect(entryButton(page)).toBeFocused();
});

test("The heart of a cell joins its two crossings for printing; refused, they fail the clearance", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await openPreset(page, "The heart of a cell");
  const w = framework(page);
  await expect(await prepared(w)).toHaveText(validated);
  // A whole 24-cell is never offered: the note says why.
  await expect(field(w, "Print")).toHaveCount(0);
  await expect(w.getByText("A whole 24-cell's 96 edges")).toBeVisible();
  await expect(field(w, "Where the shadow crosses")).toHaveValue("join");
  const made = w.getByTestId("framework-manufactured").locator("li");
  await expect(made).toHaveCount(2);
  await expect(made.first()).toContainText("Spoke to");
  await expect(w.locator(".paths-legend")).toContainText(
    "Joined for printing, not in four dimensions",
  );
  await expect(w.locator(".paths-mark.made")).toHaveCount(2);
  const joined = await saved(page, w);
  expect(joined.source.manufactured).toHaveLength(2);
  expect(joined.source.policy).toBe("join");

  await field(w, "Where the shadow crosses").selectOption("refuse");
  await expect(await prepare(w)).toContainText(
    "Not validated: clearance between curves",
  );
  await expect(w.getByTestId("framework-crossings").locator("li")).toHaveCount(
    2,
  );
  await expect(w.getByTestId("framework-manufactured")).toHaveCount(0);
  await expect(w.locator(".paths-mark.made")).toHaveCount(0);
  await expect(
    w.getByRole("button", { name: "Save 3MF (not validated) ↓" }),
  ).toBeEnabled();
});

test("settings kept from another source start the framework afresh where they cannot apply", async ({
  page,
}) => {
  test.setTimeout(180_000);
  // A 24-cell study kept a whole configuration and a swept tube (from a
  // tesseract's framework and a weave): its framework prints its selected
  // cell, built automatically, keeping the crossing policy, and validates.
  await openLink(page, "The heart of a cell", (s) => {
    s.physical = {
      ...s.physical,
      policy: "sweep",
      framework: { members: "both", crossings: "join", rest: "hull" },
    };
  });
  await expect(entryButton(page)).toBeEnabled({ timeout: 60_000 });
  await entryButton(page).click();
  const w = framework(page);
  await expect(await prepared(w)).toHaveText(validated);
  await expect(w.getByText("A whole 24-cell's 96 edges")).toBeVisible();
  const kept = await saved(page, w);
  expect(kept.model.settings).toMatchObject({
    policy: "auto",
    sources: [{ framework: { members: "cell", crossings: "join" } }],
  });
});

test("entry follows the descriptor; an edge seen end on refuses the shadow by name, and a fold fails", async ({
  page,
}) => {
  test.setTimeout(180_000);
  // The opening tesseract has no physical reading.
  await page.goto("/?study=4d");
  await chooseNotebook(page, "4d");
  await expect(
    notebook(page).getByRole("button", { name: "Browse notebook examples" }),
  ).toBeVisible();
  await expect(entryButton(page)).toHaveCount(0);
  // The unrotated tesseract shadowed down w: its eight edges along w are
  // points.
  await openLink(page, "Cube within a cube, and its dual", (s) => {
    s.config.mode = "orthographic";
    s.config.angles = [0, 0, 0, 0, 0, 0];
  });
  await expect(entryButton(page)).toBeEnabled({ timeout: 60_000 });
  await entryButton(page).click();
  const w = framework(page);
  await expect(w.getByRole("alert")).toContainText("is seen end on");
  await expect(w.getByRole("alert")).toContainText("Tesseract and its dual: ");
  // The same shadow of the 16-cell folds: ±e_w share the origin, and the
  // edges from one lie along those from the other.
  await field(w, "Print").selectOption("dual");
  const verdict = await prepare(w);
  await expect(verdict).toContainText("Not validated:");
  await expect(verdict).toContainText("edges apart near their vertices");
  await expect(
    w.getByRole("list", { name: "Against the printer" }),
  ).toContainText("fold together");
});

test("links carry each workshop's settings, open or closed; older and damaged links open without it", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await copyLinks(page);
  await openPreset(page, "A crystal meeting its own dual");
  const w = section(page);
  await prepared(w);
  await field(w, "Section of").selectOption("dual");
  await field(w, "Size (mm)").fill("2*45");
  await field(w, "Orientation").selectOption("study");
  await w.getByLabel("Stand on a disk base").check();
  await field(w, "Printer").selectOption({ index: 1 });
  const share = w.getByRole("button", { name: "Copy link", exact: true });
  await expect(share).toBeEnabled();
  const open = await copied(page, share);
  expect(open.study.sectionPhysical).toEqual({
    version: 1,
    open: true,
    configuration: "dual",
    size: 90,
    base: { kind: "disk", thickness: 2.4, sink: 1.5, margin: 4 },
    profile: expect.objectContaining({ id: "prusa-mk3s-0.4" }),
  });
  expect(open.study.physical).toBeUndefined();
  await w.getByRole("button", { name: "Return to study" }).click();
  // The notebook's link keeps them, closed.
  const closed = await copied(
    page,
    notebook(page).getByRole("button", { name: "Copy link", exact: true }),
  );
  expect(closed.study.sectionPhysical).toEqual({
    ...open.study.sectionPhysical,
    open: undefined,
  });
  // The open link opens the workshop over its study.
  await page.goto("/");
  await page.goto(open.link);
  const reopened = section(page);
  await expect(reopened).toBeVisible();
  await expect(field(reopened, "Section of")).toHaveValue("dual");
  await expect(field(reopened, "Size (mm)")).toHaveValue("90");
  await expect(field(reopened, "Orientation")).toHaveValue("study");
  await expect(reopened.getByLabel("Stand on a disk base")).toBeChecked();
  await expect(field(reopened, "Printer")).toHaveValue("1");
  await expect(await prepared(reopened)).toHaveText(validated);
  await page.keyboard.press("Escape");

  // A framework's settings travel in physical, with its own three.
  await openPreset(page, "Eight cubes, eight centers");
  const f = framework(page);
  await prepared(f);
  await field(f, "On the bed").selectOption("study");
  const frame = await copied(
    page,
    f.getByRole("button", { name: "Copy link", exact: true }),
  );
  expect(frame.study.physical).toMatchObject({
    open: true,
    size: 150,
    diameter: 4,
    framework: { members: "cell", crossings: "refuse", rest: "study" },
  });
  await page.goto("/");
  await page.goto(frame.link);
  await expect(field(framework(page), "On the bed")).toHaveValue("study");
  await expect(field(framework(page), "Print")).toHaveValue("cell");
  await page.keyboard.press("Escape");

  // A link made before Make physical opens the study alone, and the
  // workshop starts from the defaults.
  const { sectionPhysical: _, ...older } = open.study;
  await page.goto("/");
  await page.goto(`/?study=4d#s=${token(older)}`);
  await expect(entryButton(page)).toBeEnabled({ timeout: 60_000 });
  await expect(section(page)).toHaveCount(0);
  await entryButton(page).click();
  await expect(field(section(page), "Size (mm)")).toHaveValue("80");
  await expect(field(section(page), "Section of")).toHaveValue("primal");
  await page.keyboard.press("Escape");
  // A damaged one names its field.
  for (const [key, damaged] of [
    [
      "sectionPhysical.configuration",
      {
        ...open.study,
        sectionPhysical: {
          ...open.study.sectionPhysical,
          configuration: "both",
        },
      },
    ],
    [
      "sectionPhysical.base.kind",
      {
        ...open.study,
        sectionPhysical: {
          ...open.study.sectionPhysical,
          base: { ...open.study.sectionPhysical.base, kind: "ring" },
        },
      },
    ],
    [
      "physical.framework.crossings",
      {
        ...frame.study,
        physical: {
          ...frame.study.physical,
          framework: { ...frame.study.physical.framework, crossings: "weld" },
        },
      },
    ],
  ] as const) {
    await page.goto("/");
    await page.goto(`/?study=4d#s=${token(damaged)}`);
    await expect(
      page.getByText(new RegExp(key.replace(/\./g, "\\."))),
    ).toBeVisible();
    await expect(section(page)).toHaveCount(0);
    await expect(framework(page)).toHaveCount(0);
  }
});

// The standalone workspace shell (docs/architecture.md, Standalone workspace
// shell): on first opening at a short or sideways screen, the way back and
// the solid's drawing are in view beside its settings, which alone scroll.
for (const size of splitSizes)
  test(`the section workshop opens split at ${size.width} × ${size.height}: settings beside the drawing, nothing to scroll first`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(size);
    await openPreset(page, "A tesseract meeting its dual");
    const d = section(page);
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
