import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { chooseColorScheme } from "./helpers";
import { wireStudy } from "./study-link-wire";
import { readItems, readModel, record, unzip } from "./threemf";

// Make physical for three bodies (T4.3, #557) through the real worker: a
// planar history raised into a space-time braid and a spatial history's
// own paths, entered from the studies and returned to them; the history's
// interval and time axis, edited and refused under their fields; bodies
// left out; a history that ends at an encounter; the saved 3MF read back
// independently, its centerlines checked against the history's own
// starting state and the time axis; links open and closed; and the
// palette. The mapping's mathematics are engine/threebody's paths tests,
// and the solids physical/orbits_test.go's.

const eight = "Three bodies share a figure-eight";
const triple = "A pair tipped by a distant third";
const inPlane = "The figure-eight, seen in space";

async function openStudy(page: Page, url: string, name: string, title: string) {
  await page.goto(url);
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  await gallery
    .locator(`[data-threebody-example][data-example-title="${name}"]`)
    .click();
  await gallery.waitFor({ state: "hidden" });
  const d = page.getByRole("dialog", { name: title });
  await expect(d.getByRole("button", { name: "Make physical…" })).toBeEnabled({
    timeout: 60_000,
  });
  return d;
}
const planar = (page: Page, name = eight) =>
  openStudy(page, "/", name, "Three bodies");
const spatial = (page: Page, name = triple) =>
  openStudy(page, "/?study=3d", name, "Three bodies in space");
async function enter(page: Page, d: Locator, title: string) {
  await d.getByRole("button", { name: "Make physical…" }).click();
  const w = page.getByRole("dialog", { name: title });
  await expect(w).toBeVisible();
  return w;
}
const field = (w: Locator, name: string) => w.getByLabel(name, { exact: true });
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
  return { name: file.suggestedFilename(), model: readModel(bytes) };
}
const validated = "Validated: every required check passes.";

test("a braid from the planar study: validated, saved, edited, refused and returned", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const d = await planar(page);
  const entry = d.getByRole("button", { name: "Make physical…" });
  const w = await enter(page, d, "A space-time braid");
  await expect(
    w.getByRole("button", { name: "Return to study" }),
  ).toBeFocused();
  await expect(await prepared(w)).toHaveText(validated);
  await expect(field(w, "Start (time)")).toHaveValue("0");
  await expect(field(w, "End (time)")).toHaveValue("10.96");
  await expect(field(w, "Time axis (length per time)")).toHaveValue("0.4");
  await expect(
    w.getByRole("checkbox", { name: "Stand on a disk base" }),
  ).toBeChecked();
  // The scale and each error stand apart, in millimeters.
  const report = w.getByRole("list", { name: "From the history to the solid" });
  await expect(report).toContainText("1 length unit is");
  await expect(report).toContainText("the time axis rises");
  await expect(report).toContainText(
    "of an independent reference until t = 100",
  );
  await expect(report).toContainText("of the dense solution between samples");
  await expect(report).toContainText("swept with");

  // The file: three open strands, each the history from its own starting
  // position, rising z = λt, and the history's record.
  const braid = await saved(page, w);
  expect(braid.name).toBe("figure-eight-120mm.3mf");
  expect(braid.model.parts).toBe(2);
  const source = braid.model.settings.sources[0];
  expect(source.kind).toBe("polyline");
  expect(source.polylines.map((p: { id: string }) => p.id)).toEqual([
    "body/1",
    "body/2",
    "body/3",
  ]);
  const record = source.provenance;
  expect(record).toMatchObject({
    kind: "three-body-print",
    configuration: { name: "figure-eight" },
    edited: false,
    interval: { start: 0, end: 10.96, final: false },
    construction: { kind: "space-time", lift: 0.4 },
    terminal: { reason: "end" },
    reference: { within: 5e-9, until: 100 },
  });
  for (const [i, p] of source.polylines.entries()) {
    expect(p.closed).toBe(false);
    const start = record.bodies[i].position;
    expect(p.points[0]).toEqual([start.x, start.y, 0]);
    expect(p.points.at(-1)[2]).toBe(0.4 * 10.96);
    for (let k = 1; k < p.points.length; k++)
      expect(p.points[k][2]).toBeGreaterThan(p.points[k - 1][2]);
    expect(p.error).toBeLessThanOrEqual(record.paths.tolerance);
  }

  // A time axis that does not rise, or rises too steeply, is refused
  // under its field, and nothing is prepared.
  const lift = field(w, "Time axis (length per time)");
  for (const [value, message] of [
    ["0", "The time axis must rise"],
    ["-0.4", "The time axis must rise"],
    ["101", "at most 100 lengths per time unit"],
  ]) {
    await lift.fill(value);
    await w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
    await expect(w.locator(".field-error")).toContainText(message);
    await expect(w.getByRole("button", { name: /^Save 3MF/ })).toBeDisabled();
  }
  await lift.fill("2/5");
  // An interval past the history is refused under its end.
  await field(w, "End (time)").fill("40");
  await w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await expect(w.locator(".field-error")).toContainText(
    "The history ends at t = 32.8704",
  );
  await field(w, "End (time)").fill("2*10.96");
  // A tube too thick for the braid's spacing collides: reported, never
  // moved apart.
  await field(w, "Tube diameter (mm)").fill("16");
  await expect(await prepare(w)).toContainText("clearance between curves");
  await field(w, "Tube diameter (mm)").fill("4");
  await expect(await prepare(w)).toHaveText(validated);
  expect(
    (await saved(page, w)).model.settings.sources[0].provenance,
  ).toMatchObject({
    interval: { start: 0, end: 21.92 },
    construction: { lift: 0.4 },
  });

  // Returning gives focus back to the study's entry; reopened, the
  // settings are kept.
  await w.getByRole("button", { name: "Return to study" }).click();
  await expect(w).toHaveCount(0);
  await expect(entry).toBeFocused();
  const again = await enter(page, d, "A space-time braid");
  await expect(field(again, "End (time)")).toHaveValue("21.92");
  await prepared(again);
  await again.getByRole("button", { name: "Return to study" }).click();
  // An edit of the initial state keeps the print; Restore brings back the
  // configuration's state, and its print with it.
  await d
    .locator('fieldset.threebody-body[data-body="3"]')
    .getByLabel("Velocity x", { exact: true })
    .fill("0.94");
  await expect(entry).toBeEnabled({ timeout: 60_000 });
  const edited = await enter(page, d, "A space-time braid");
  await expect(field(edited, "End (time)")).toHaveValue("21.92");
  await expect(edited.locator(".paths-history")).toContainText(
    "Its state is edited",
  );
  await prepared(edited);
  await edited.getByRole("button", { name: "Return to study" }).click();
  await d.getByRole("button", { name: /^Restore / }).click();
  await expect(entry).toBeEnabled({ timeout: 60_000 });
  const restored = await enter(page, d, "A space-time braid");
  await expect(field(restored, "End (time)")).toHaveValue("10.96");
  await restored.getByRole("button", { name: "Cancel" }).click();
  // Another configuration replaces the state, and the print with it.
  await restored.getByRole("button", { name: "Return to study" }).click();
  await d
    .getByLabel("Configuration", { exact: true })
    .selectOption("lagrange-equal");
  const helix = await enter(page, d, "A space-time braid");
  await expect(field(helix, "End (time)")).toHaveValue("14.32");
  await expect(await prepared(helix)).toHaveText(validated);
});

test("a history that stops at an encounter prints to its end and no further", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const d = await planar(page);
  await d.getByLabel("Configuration", { exact: true }).selectOption("head-on");
  await expect(d.getByRole("button", { name: "Make physical…" })).toBeEnabled({
    timeout: 60_000,
  });
  const w = await enter(page, d, "A space-time braid");
  await prepared(w);
  // The interval opens held within the history.
  await expect(field(w, "End (time)")).toHaveValue(/^0\.41/);
  await expect(w.locator(".paths-history .note").first()).toContainText(
    "where bodies 1 and 2 meet the encounter floor",
  );
  const record = (await saved(page, w)).model.settings.sources[0].provenance;
  expect(record.terminal.reason).toBe("encounter");
  expect(record.interval.final).toBe(true);
  // The strands of the falling pair meet where the history stops.
  await expect(w.locator(".paths-verdict")).toContainText(
    "clearance between curves",
  );
});

// A long history records every point of its strands in the settings:
// past lib3mf's metadata limit they are saved as a part of their own,
// related from the model, and read back whole (#744).
test("a long history's settings are saved in a part of their own", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const d = await planar(page);
  const w = await enter(page, d, "A space-time braid");
  await prepared(w);
  // The whole history at the finest path error.
  await field(w, "End (time)").fill("32");
  await field(w, "Path error (mm)").fill("0.002");
  await expect(await prepare(w)).toHaveText(validated);
  const download = page.waitForEvent("download");
  await w.getByRole("button", { name: /^Save 3MF/ }).click();
  const bytes = await readFile((await (await download).path())!);
  const parts = unzip(bytes);
  expect(
    parts.get("3D/3dmodel.model")!.toString("utf8").includes("tg:settings"),
  ).toBe(false);
  expect(
    parts.get("Metadata/tangent-garden/settings.json")!.toString("utf8"),
  ).toBe(record(bytes, "settings"));
  const source = readModel(bytes).settings.sources[0];
  expect(source.provenance.interval).toMatchObject({ start: 0, end: 32 });
  for (const p of source.polylines) expect(p.points.at(-1)[2]).toBe(0.4 * 32);
});

test("an orbit from the spatial study, a body left out, and a choreography that cannot part", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const d = await spatial(page);
  const w = await enter(page, d, "An orbital sculpture");
  await expect(await prepared(w)).toHaveText(validated);
  await expect(field(w, "Time axis (length per time)")).toHaveCount(0);
  await expect(w.locator(".paths-history-report")).not.toContainText(
    "time axis",
  );
  const orbit = (await saved(page, w)).model;
  expect(orbit.bodies).toBe(3);
  const record = orbit.settings.sources[0].provenance;
  expect(record.construction.kind).toBe("spatial");
  const start = record.bodies[2].position;
  expect(orbit.settings.sources[0].polylines[2].points[0]).toEqual([
    start.x,
    start.y,
    start.z,
  ]);

  // Leaving a body out samples the others again to their own extent.
  const bodies = w.getByRole("group", { name: "Bodies to print" });
  await bodies.getByRole("checkbox", { name: "Body 3" }).uncheck();
  await expect(await prepare(w)).toHaveText(validated);
  const two = (await saved(page, w)).model;
  expect(two.settings.sources[0].omit).toEqual(["body/3"]);
  expect(two.bodies).toBe(2);
  expect(two.settings.sources[0].provenance.paths.extent).toBeLessThan(
    record.paths.extent,
  );
  await w.getByRole("button", { name: "Return to study" }).click();

  // The in-plane figure-eight's bodies trace one self-crossing curve: the
  // note says so and the checks fail; nothing separates them.
  await d
    .getByLabel("Configuration", { exact: true })
    .selectOption("figure-eight-in-plane");
  await expect(d.getByRole("button", { name: "Make physical…" })).toBeEnabled({
    timeout: 60_000,
  });
  const flat = await enter(page, d, "An orbital sculpture");
  await expect(flat.locator(".paths-history")).toContainText(
    "The three bodies trace one curve",
  );
  const verdict = await prepared(flat);
  await expect(verdict).toContainText("strands of one curve");
  await expect(verdict).toContainText("clearance between curves");
});

test("links carry the print, open or closed; another configuration drops it; older links open without it", async ({
  page,
}) => {
  test.setTimeout(240_000);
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
  const copied = async (button: Locator) => {
    await page.evaluate(() => delete (window as any).copied);
    await button.click();
    await expect
      .poll(() => page.evaluate(() => (window as any).copied))
      .toBeTruthy();
    return (await page.evaluate(() => (window as any).copied)) as string;
  };
  const d = await spatial(page);
  const w = await enter(page, d, "An orbital sculpture");
  await prepared(w);
  await field(w, "End (time)").fill("5");
  await field(w, "Size (mm)").fill("140");
  const link = await copied(
    w.getByRole("button", { name: "Copy link", exact: true }),
  );
  const study = wireStudy(new URL(link).hash.slice(3));
  expect(study.threeBody.configuration).toBe("inclined-triple");
  expect(study.threeBody.physical).toMatchObject({
    open: true,
    size: 140,
    diameter: 2,
    history: { start: 0, end: 5 },
  });
  expect(study.threeBody.physical.history.lift).toBeUndefined();
  expect(study.physical).toBeUndefined();
  await w.getByRole("button", { name: "Return to study" }).click();
  // The study's own link keeps it, closed.
  const closed = await copied(
    d.getByRole("button", { name: "Copy link", exact: true }),
  );
  expect(wireStudy(new URL(closed).hash.slice(3)).threeBody.physical).toEqual({
    ...study.threeBody.physical,
    open: undefined,
  });

  // The open link opens the workshop over its study.
  await page.goto("/");
  await page.goto(link);
  const reopened = page.getByRole("dialog", { name: "An orbital sculpture" });
  await expect(reopened).toBeVisible({ timeout: 60_000 });
  await expect(field(reopened, "End (time)")).toHaveValue("5");
  await expect(field(reopened, "Size (mm)")).toHaveValue("140");
  await expect(await prepared(reopened)).toHaveText(validated);
  await reopened.getByRole("button", { name: "Return to study" }).click();
  const beneath = page.getByRole("dialog", { name: "Three bodies in space" });
  await expect(
    beneath.getByRole("button", { name: "Make physical…" }),
  ).toBeFocused();

  // Another configuration starts from its own print.
  await beneath
    .getByLabel("Configuration", { exact: true })
    .selectOption("twisted-eight");
  const twisted = await enter(page, beneath, "An orbital sculpture");
  await expect(field(twisted, "Start (time)")).toHaveValue("60");
  await expect(
    twisted.getByRole("checkbox", { name: "Body 2" }),
  ).not.toBeChecked();
  await twisted.getByRole("button", { name: "Cancel" }).click();
  await twisted.getByRole("button", { name: "Return to study" }).click();

  // A link made before Make physical opens the study alone, and the print
  // starts from the configuration's.
  const { physical: _, ...older } = study.threeBody;
  const { deflateRawSync } = await import("node:zlib");
  const token = deflateRawSync(
    JSON.stringify({
      v: 1,
      notebook: "3d",
      study: { ...study, threeBody: older },
    }),
  ).toString("base64url");
  await page.goto("/");
  await page.goto(`/?study=3d#s=${token}`);
  const plain = page.getByRole("dialog", { name: "Three bodies in space" });
  await expect(
    plain.getByRole("button", { name: "Make physical…" }),
  ).toBeEnabled({
    timeout: 60_000,
  });
  await expect(
    page.getByRole("dialog", { name: "An orbital sculpture" }),
  ).toHaveCount(0);
  const fresh = await enter(page, plain, "An orbital sculpture");
  await expect(field(fresh, "End (time)")).toHaveValue("7");
  await expect(field(fresh, "Size (mm)")).toHaveValue("150");
});

test("the pieces take the bodies' inks under another color scheme", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.goto("/");
  await chooseColorScheme(page, "cobalt");
  const d = await planar(page);
  // The study's legend names each body in its ink.
  const study = await d
    .locator(".threebody-legend li[data-body] .threebody-swatch")
    .evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor));
  expect(study).toHaveLength(3);
  const w = await enter(page, d, "A space-time braid");
  await prepared(w);
  const pieces = await w
    .getByRole("group", { name: "Bodies to print" })
    .locator(".paths-swatch")
    .evaluateAll((els) => els.map((e) => getComputedStyle(e).backgroundColor));
  expect(pieces).toEqual(study);
});

// Printing separately (#639) through the real worker, from Lagrange's
// triangle with one heavy body: the route's steps, the assembly scrubber
// that never makes a control blink, the file of every piece and one
// piece's own file read back independently, a fit refused under its
// field, and the link. The geometry, routes and packages are
// physical/separate_test.go's.
test("pieces printed separately: steps, scrubber, files, refusal and link", async ({
  page,
}) => {
  test.setTimeout(300_000);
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
  const copied = async (button: Locator) => {
    await page.evaluate(() => delete (window as any).copied);
    await button.click();
    await expect
      .poll(() => page.evaluate(() => (window as any).copied))
      .toBeTruthy();
    return (await page.evaluate(() => (window as any).copied)) as string;
  };
  const d = await planar(page, "A light pair beside a heavy body");
  const w = await enter(page, d, "A space-time braid");
  await expect(await prepared(w)).toHaveText(validated);
  const option = w.getByRole("checkbox", {
    name: "Print trajectories separately",
  });
  await expect(option).not.toBeChecked();
  await expect(w.getByLabel("Fit per side (mm)")).toHaveCount(0);
  await option.check();
  await expect(field(w, "Fit per side (mm)")).toHaveValue("0.15");
  await expect(field(w, "Glue well (mm)")).toHaveValue("0.2");
  await expect(await prepare(w)).toHaveText(validated);

  const steps = w.getByRole("list", { name: "Assembly steps" }).locator("li");
  await expect(steps).toHaveText([
    "Body 3: lower it straight into its pocket.",
    /^Body 2: screw it down 2\.\d+ turns clockwise, seen from above, about the disk's center, 58 mm a turn; then press it the last 1\.8 mm straight into its pocket\.$/,
    "Body 1: lower it straight into its pocket.",
  ]);
  await expect(w.locator(".paths-legend")).toContainText(
    "Base · each foot glues into its pocket",
  );

  // Scrubbing the assembly never enables, disables or restyles a button.
  const scrubber = w.getByRole("slider", { name: "Assembly" });
  await expect(scrubber).toHaveAttribute("aria-valuetext", "Assembled");
  await w.evaluate((root) => {
    (window as any).blinks = [];
    new MutationObserver((ms) =>
      (window as any).blinks.push(...ms.map((m) => m.attributeName)),
    ).observe(root, {
      subtree: true,
      attributes: true,
      attributeFilter: ["disabled", "class"],
    });
  });
  const box = (await scrubber.boundingBox())!;
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2);
  await page.mouse.down();
  for (let k = 10; k >= 0; k--)
    await page.mouse.move(box.x + (box.width * k) / 10, box.y + box.height / 2);
  await page.mouse.up();
  await expect(scrubber).toHaveAttribute(
    "aria-valuetext",
    "Step 1 of 3: Body 3",
  );
  await scrubber.fill("1.5");
  await expect(scrubber).toHaveAttribute(
    "aria-valuetext",
    "Step 2 of 3: Body 2",
  );
  expect(
    await page.evaluate(() =>
      ((window as any).blinks as string[]).filter((a) => a === "disabled"),
    ),
  ).toEqual([]);

  // Every piece in one file: four objects, each its own build item,
  // standing on the bed; the strands' feet at z = 0.
  const all = page.waitForEvent("download");
  await w.getByRole("button", { name: "Save all pieces ↓" }).click();
  const file = await all;
  expect(file.suggestedFilename()).toBe(
    "lagrange-s-triangle-one-heavy-body-120mm-pieces.3mf",
  );
  const bytes = await readFile((await file.path())!);
  const pieces = readItems(bytes);
  expect(pieces.items.map((i) => i.name)).toEqual([
    "Body 1",
    "Body 2",
    "Body 3",
    "Disk",
  ]);
  // The strands' feet stand 1.4 mm up in the assembled frame (the 3 mm
  // disk less the 1.6 mm pocket); their items bring them down to the bed.
  expect(pieces.items.map((i) => i.transform[11])).toEqual([
    -1.4, -1.4, -1.4, -0,
  ]);
  expect(pieces.names).toContain("Body 2, foot");
  expect(pieces.assembly.kind).toBe("separate-pieces");
  expect(pieces.assembly.assembly.steps).toHaveLength(3);
  const model = readModel(bytes);
  expect(model.parts).toBe(7);
  expect(model.settings.separate).toEqual({ fit: 0.15, end: 0.2 });
  // One piece alone.
  const one = page.waitForEvent("download");
  await w.getByRole("button", { name: "Body 2 ↓" }).click();
  const body = await one;
  expect(body.suggestedFilename()).toBe(
    "lagrange-s-triangle-one-heavy-body-120mm-body-2.3mf",
  );
  const alone = readItems(await readFile((await body.path())!));
  expect(alone.items.map((i) => i.name)).toEqual(["Body 2"]);

  // A fit past 0.5 mm is refused under its field.
  await field(w, "Fit per side (mm)").fill("0.6");
  await w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await expect(w.getByText("Fit must be 0–0.5 mm per side.")).toBeVisible({
    timeout: 60_000,
  });
  await field(w, "Fit per side (mm)").fill("0.1");

  // The link keeps the option and its values, and reopens with them.
  const link = await copied(
    w.getByRole("button", { name: "Copy link", exact: true }),
  );
  const study = wireStudy(new URL(link).hash.slice(3));
  expect(study.threeBody.physical.separate).toEqual({ fit: 0.1, end: 0.2 });
  await page.goto("/");
  await page.goto(link);
  const reopened = page.getByRole("dialog", { name: "A space-time braid" });
  await expect(reopened).toBeVisible({ timeout: 60_000 });
  await expect(
    reopened.getByRole("checkbox", { name: "Print trajectories separately" }),
  ).toBeChecked();
  await expect(field(reopened, "Fit per side (mm)")).toHaveValue("0.1");
  await expect(await prepared(reopened)).toHaveText(validated);
});

// The hierarchical triple's inner binary cannot be separated: the
// workshop says so and offers to print it together on one foot, which a
// link keeps and Print apart drops.
test("strands no route separates print together on one foot", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const d = await planar(page, "A binary and a distant companion");
  const w = await enter(page, d, "A space-time braid");
  await prepared(w);
  await w
    .getByRole("checkbox", { name: "Print trajectories separately" })
    .check();
  await expect(await prepare(w)).toHaveText(
    "Not validated: feet, assembly route.",
  );
  await expect(w.locator(".paths-evidence")).toContainText(
    "No straight lift or screw separates Body 1 and Body 2.",
  );
  await w
    .getByRole("button", { name: "Print Body 1 and Body 2 together" })
    .click();
  await expect(
    w.getByText("Body 1 and Body 2 print together on one foot."),
  ).toBeVisible();
  await expect(await prepare(w)).toHaveText(validated);
  await expect(
    w.getByRole("list", { name: "Assembly steps" }).locator("li"),
  ).toHaveText([
    "Body 3: lower it straight into its pocket.",
    "Body 1 with Body 2: lower it straight into its pocket.",
  ]);
  await expect(
    w.getByRole("button", { name: "Body 1 with Body 2 ↓" }),
  ).toBeVisible();
  await w.getByRole("button", { name: "Print apart" }).click();
  await expect(w.getByText("print together on one foot")).toHaveCount(0);
});
