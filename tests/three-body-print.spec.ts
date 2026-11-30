import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { chooseColorScheme } from "./helpers";
import { wireStudy } from "./study-link-wire";
import { readModel } from "./threemf";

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
