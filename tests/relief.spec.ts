import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { inflateRawSync } from "node:zlib";
import { presetGarden } from "../web/garden/model";
import { defaultProfiles, profileValues } from "../web/print-settings";
import { presetStudy } from "../web/planar-link";
import { writeStudyLink } from "../web/study-link";
import { wireStudy } from "./study-link-wire";
import { record } from "./threemf";
import { checkSplitWorkspace, splitSizes } from "./workspace-checks";

// Make physical for planar linework: a 2D study's curves, a finite
// engraving's members and the Apollonian garden's circles on a round
// plaque. Entry and exact return, preparing, the report, invalidation,
// refusals under their controls, the saved 3MF read back independently,
// links and the split layout. The solid's mathematics are
// physical/planar_test.go's.

const relief = (page: Page) =>
  page.getByRole("dialog", { name: "A printable relief" });
const field = (w: Locator, label: string) =>
  w.getByLabel(label, { exact: true });
// Waits for the job in flight, then for its report.
async function prepared(d: Locator) {
  await expect(d.locator(".lace-workshop-view")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 90_000 },
  );
  await expect(d.getByRole("status")).toContainText("Prepared");
  return d.getByRole("region", { name: "Solid report" });
}
async function example(page: Page, title: string) {
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const g = page.getByRole("dialog", { name: "Notebook examples" });
  await g.locator(`[data-example-title="${title}"]`).first().click();
  await g.waitFor({ state: "hidden" });
}
async function openGarden(page: Page) {
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const g = page.getByRole("dialog", { name: "Notebook examples" });
  await g.locator('[data-garden-example="0"]').click();
  await g.waitFor({ state: "hidden" });
  const d = page.getByRole("dialog", { name: "The Apollonian garden" });
  await expect(d.locator("svg[aria-busy]").first()).toHaveAttribute(
    "aria-busy",
    "false",
  );
  return d;
}

// A zip's entries by name, read with Node's inflate alone.
function unzip(data: Buffer) {
  let end = data.length - 22;
  while (end >= 0 && data.readUInt32LE(end) !== 0x06054b50) end--;
  const entries = data.readUInt16LE(end + 10);
  let at = data.readUInt32LE(end + 16);
  const out = new Map<string, Buffer>();
  for (let i = 0; i < entries; i++) {
    const method = data.readUInt16LE(at + 10);
    const size = data.readUInt32LE(at + 20);
    const nameLength = data.readUInt16LE(at + 28);
    const extra = data.readUInt16LE(at + 30);
    const comment = data.readUInt16LE(at + 32);
    const local = data.readUInt32LE(at + 42);
    const name = data.toString("utf8", at + 46, at + 46 + nameLength);
    const start =
      local +
      30 +
      data.readUInt16LE(local + 26) +
      data.readUInt16LE(local + 28);
    const raw = data.subarray(start, start + size);
    out.set(name, method === 8 ? inflateRawSync(raw) : Buffer.from(raw));
    at += 46 + nameLength + extra + comment;
  }
  return out;
}
const entity = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
// The 3MF's model: unit, settings, triangles, extent and bodies.
function readModel(file: Buffer) {
  const xml = unzip(file).get("3D/3dmodel.model")!.toString("utf8");
  expect(xml).not.toMatch(/&#/);
  const meta = (name: string) =>
    entity(xml.match(new RegExp(`<metadata name="${name}">([^<]*)<`))![1]);
  const v = [
    ...xml.matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g),
  ].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])]);
  const t = [
    ...xml.matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g),
  ].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])]);
  const parent = v.map((_, i) => i);
  const find = (x: number): number =>
    parent[x] === x ? x : (parent[x] = find(parent[x]));
  for (const [a, b, c] of t) {
    parent[find(a)] = find(b);
    parent[find(b)] = find(c);
  }
  const lo = [0, 1, 2].map((i) => Math.min(...v.map((p) => p[i])));
  const hi = [0, 1, 2].map((i) => Math.max(...v.map((p) => p[i])));
  return {
    unit: xml.match(/<model unit="([^"]+)"/)?.[1],
    title: meta("Title"),
    // Long settings are a part of their own (physical.MaxMetadataText).
    settings: JSON.parse(record(file, "settings")!),
    triangles: t.length,
    size: [0, 1, 2].map((i) => hi[i] - lo[i]),
    bodies: new Set(v.map((_, i) => find(i))).size,
  };
}
async function save(page: Page, d: Locator, name: RegExp) {
  const download = page.waitForEvent("download");
  await d.getByRole("button", { name }).click();
  const saved = await download;
  return {
    name: saved.suggestedFilename(),
    model: readModel(await readFile((await saved.path())!)),
  };
}

test("Make physical prints the study's curves, saves the 3MF it draws, and returns to the study unchanged", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.goto("/");
  await example(page, "Ellipse & its evolute");
  const x = page.getByLabel("x(t)", { exact: true });
  await x.fill("2*cos(t)");
  const entry = page.getByRole("button", { name: "Make physical…" });
  await expect(entry).toBeEnabled();
  await entry.click();
  const d = relief(page);
  await expect(
    d.getByRole("button", { name: "Return to study" }),
  ).toBeFocused();
  // It prepares on opening, with both of the study's curves.
  const report = await prepared(d);
  await expect(field(d, "Lines")).toHaveValue("both");
  await expect(report).toContainText("2 paths drawn");
  await expect(report.getByRole("list", { name: "The solid" })).toContainText(
    "Closed two-manifold",
  );
  await expect(
    report.getByRole("list", { name: "Against the printer" }),
  ).toContainText("Source approximation");
  // The evolute's cusps touch the ellipse at 120 mm with 2 mm lines: a
  // failing check, saved only as not validated.
  await expect(report.locator(".lace-workshop-verdict")).toContainText(
    "Not validated",
  );
  // Lines can be one role alone.
  await field(d, "Lines").selectOption("curve");
  await expect(d.getByRole("status")).toContainText(
    "Settings changed: prepare again",
  );
  await expect(d.getByRole("button", { name: /^Save 3MF/ })).toBeDisabled();
  await d.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  const curve = await prepared(d);
  await expect(curve).toContainText("1 path drawn");
  await expect(curve.locator(".lace-workshop-verdict")).toHaveText(
    "Validated: every required check passes.",
  );
  await curve.getByText("Construction and work").click();
  const triangles = Number(
    (await curve.textContent())!
      .match(/([\d,]+) triangles/)![1]
      .replace(/,/g, ""),
  );
  await expect(d.locator(".lace-workshop-canvas")).toHaveAttribute(
    "data-triangles",
    String(triangles),
  );
  const { name, model } = await save(page, d, /^Save 3MF ↓$/);
  expect(name).toBe("ellipse-its-evolute-raised-120mm.3mf");
  expect(model.unit).toBe("millimeter");
  expect(model.triangles).toBe(triangles);
  expect(model.bodies).toBe(1);
  // The plaque's edge is a polygon within 0.01 grid steps of the circle.
  expect(Math.abs(model.size[0] - 120)).toBeLessThan(0.005);
  expect(model.size[2]).toBeCloseTo(2.8, 10);
  // The settings record the study as the engine read it, which builds the
  // file again.
  expect(model.settings).toMatchObject({
    version: 1,
    diameter: 120,
    rim: "frame",
    roles: ["curve"],
    tolerance: 0.05,
    source: { kind: "curve", name: "Ellipse & its evolute" },
  });
  expect(model.settings.source.studies).toHaveLength(1);
  expect(model.settings.source.studies[0].curve).toMatchObject({
    format: "parametric",
    x: "2*cos(t)",
  });
  expect(model.settings.disk).toBeUndefined();

  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(d).toBeHidden();
  await expect(entry).toBeFocused();
  await expect(x).toHaveValue("2*cos(t)");
  // Reopening keeps the settings; a preparation is never kept.
  await entry.click();
  await expect(field(relief(page), "Lines")).toHaveValue("curve");
  await page.keyboard.press("Escape");
  await expect(relief(page)).toBeHidden();
  await expect(entry).toBeFocused();
});

// The ellipse and its normals at 200 mm (#766), whose narrow openings once
// had no triangulation with removal on. The openings' geometry is
// physical/planar_test.go's; here the maker is told what fails, what removal
// did about it, and saves a solid that is whole.
test("an ellipse's crowded normals print once their narrow openings are removed", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.goto("/");
  await example(page, "Ellipse & its evolute");
  for (const [label, value] of [
    ["x(t)", "2*cos(t)"],
    ["y(t)", "3*sin(t)"],
    ["Numerical samples", "1000"],
    ["Construction lines", "48"],
  ])
    await page.getByLabel(label, { exact: true }).first().fill(value);
  await page.getByRole("button", { name: "Make physical…" }).click();
  const d = relief(page);
  await prepared(d);
  await field(d, "Diameter (mm)").fill("200");
  await d.getByRole("checkbox", { name: "Construction lines" }).check();
  const again = d.getByRole("button", { name: /^Prepare (solid|again)$/ });
  await again.click();
  const gaps = (r: Locator) =>
    r
      .getByRole("list", { name: "Against the printer" })
      .getByRole("listitem")
      .filter({ hasText: "Gaps between raised lines" });
  const plain = await prepared(d);
  await expect(plain).toContainText("50 paths drawn");
  await expect(gaps(plain)).toContainText(
    "119 cells: 61 fail (41 vanished), 8 unresolved",
  );
  await expect(gaps(plain)).toContainText(
    "Turn on Remove features below the minimums",
  );
  await d
    .getByRole("checkbox", { name: "Remove features below the minimums" })
    .check();
  await again.click();
  const removed = await prepared(d);
  await expect(removed.locator(".lace-workshop-verdict")).toHaveText(
    "Validated: every required check passes.",
  );
  await expect(gaps(removed)).toContainText("Passes");
  await expect(gaps(removed)).toContainText(
    "narrowest of 91 kept; 28 narrower than 1 mm filled, 41 more covered by the lines",
  );
  await expect(gaps(removed)).not.toContainText("fail");
  // On a phone held sideways the settings are narrow: a long check wraps
  // its name, never its verdict's one word.
  await page.setViewportSize({ width: 844, height: 390 });
  const broken = await removed
    .locator(".lace-check-head strong")
    .evaluateAll((els) =>
      els.flatMap((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getClientRects().length > 1 ? [el.textContent] : [];
      }),
    );
  expect(broken).toEqual([]);
  await page.setViewportSize({ width: 1440, height: 1000 });
  const { name, model } = await save(page, d, /^Save 3MF ↓$/);
  expect(name).toBe("ellipse-its-evolute-raised-200mm.3mf");
  expect(model.bodies).toBe(1);
  expect(model.size[0]).toBeCloseTo(200, 1);
  expect(model.settings).toMatchObject({
    diameter: 200,
    design: { simplify: true },
    roles: ["curve", "construction", "construction-lines"],
  });
  // The step is the one asked for, never one chosen to get past a fault.
  expect(model.settings.grid).toBe(0.2);
});

test("canceled or superseded relief jobs never apply", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/");
  await example(page, "Ellipse & its evolute");
  await page.getByRole("button", { name: "Make physical…" }).click();
  const d = relief(page);
  const report = await prepared(d);
  const summary = report.locator(".note").first();
  const before = await summary.textContent();
  const save = d.getByRole("button", { name: /^Save 3MF/ });
  const prepare = d.getByRole("button", { name: /^Prepare (solid|again)$/ });
  // Cancel ends the job: the earlier preparation stays, unchanged.
  await field(d, "Diameter (mm)").fill("250");
  await prepare.click();
  await d.getByRole("button", { name: "Cancel" }).click();
  await expect(d.getByRole("status")).toHaveText(
    "Canceled; nothing was prepared. Settings changed: prepare again before saving.",
  );
  await expect(d.getByRole("button", { name: "Cancel" })).toBeDisabled();
  await page.waitForTimeout(3000);
  await expect(d.getByRole("status")).not.toContainText("Prepared");
  await expect(summary).toHaveText(before!);
  await expect(save).toBeDisabled();
  // A job whose settings change while it runs answers the old settings:
  // its plaque is shown as stale, and cannot be saved.
  await prepare.click();
  await field(d, "Diameter (mm)").fill("90");
  await expect(d.getByRole("status")).toContainText("Prepared", {
    timeout: 90_000,
  });
  await expect(save).toBeDisabled();
  await expect(report.locator(".lace-workshop-verdict")).toContainText(
    "Settings changed since",
  );
  await expect(d.locator(".lace-workshop-canvas")).toHaveAttribute(
    "data-stale",
    "true",
  );
});

test("an engraving prints every member; a disk without lines, or half entered, is refused under its control", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await page.goto("/");
  await example(page, "A lamp's lace");
  await page.getByRole("button", { name: "Make physical…" }).click();
  const d = relief(page);
  const report = await prepared(d);
  await expect(d.locator(".note").first()).toContainText(
    "engraving's 16 members",
  );
  await expect(report).toContainText("16 of 16 members drawn");
  await expect(report).toContainText("Every member drawn");
  // A disk half entered names its empty field; an engine refusal names
  // the radius.
  await d.getByText("Part of the drawing", { exact: true }).click();
  await field(d, "Disk center x").fill("5");
  await expect(
    d.getByText(/Enter a number in the study's units/),
  ).toBeVisible();
  await expect(
    d.getByRole("button", { name: /^Prepare (solid|again)$/ }),
  ).toBeDisabled();
  await field(d, "Disk center y").fill("5");
  await field(d, "Disk radius").fill("0.5");
  await d.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await expect(d.getByText("No chosen line lies inside the disk.")).toBeVisible(
    {
      timeout: 60_000,
    },
  );
  await expect(field(d, "Disk radius")).toHaveAttribute("aria-invalid", "true");
  // Emptied, the disk is the whole drawing again.
  for (const f of ["Disk center x", "Disk center y", "Disk radius"])
    await field(d, f).fill("");
  await expect(
    d.getByRole("button", { name: /^Prepare (solid|again)$/ }),
  ).toBeEnabled();
  const { model } = await save(page, d, /^Save 3MF/);
  expect(model.settings.source.kind).toBe("engraving");
  expect(model.settings.source.studies).toHaveLength(16);
  expect(model.settings.source.labels[0]).toBe("Source theta θ (radians) = 0");
});

test("the garden prints its packing in whole circles, and a view no circle holds offers no print", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.goto("/");
  const g = await openGarden(page);
  const entry = g.getByRole("button", { name: "Make physical…" });
  await entry.click();
  const d = relief(page);
  const report = await prepared(d);
  await expect(report.locator(".lace-workshop-verdict")).toHaveText(
    "Validated: every required check passes.",
  );
  const [, kept, total] = (await report.textContent())!.match(
    /([\d,]+) of ([\d,]+) circles kept/,
  )!;
  expect(Number(kept.replace(/,/g, ""))).toBeGreaterThan(4);
  expect(Number(kept.replace(/,/g, ""))).toBeLessThan(
    Number(total.replace(/,/g, "")),
  );
  await expect(d.locator(".garden-legend")).toContainText("Left out");
  // It opens filling the gaps that close, keeping every circle whose
  // inside holds the gap, and says so.
  await expect(
    d.getByRole("checkbox", { name: "Remove features below the minimums" }),
  ).toBeChecked();
  await expect(report).toContainText("Features below the minimums removed");
  // No lines, rim or disk: the enclosing circle is the rim.
  await expect(field(d, "Lines")).toHaveCount(0);
  await expect(field(d, "Rim")).toHaveCount(0);
  const { name, model } = await save(page, d, /^Save 3MF/);
  expect(name).toMatch(/^apollonian-garden-.*-raised-120mm\.3mf$/);
  expect(model.settings.source.kind).toBe("garden");
  expect(model.settings.source.garden.window).toBeUndefined();
  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(entry).toBeFocused();
  // Inverted about a point where two circles touch, the packing is a strip.
  await g.getByRole("checkbox", { name: "Invert in a circle" }).check();
  await expect(entry).toHaveCount(0);
});

test("a link saves the relief's settings and reopens the workshop; older and damaged links keep opening", async ({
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
  await page.goto("/");
  await page.getByRole("button", { name: "Make physical…" }).click();
  let d = relief(page);
  await prepared(d);
  await field(d, "Diameter (mm)").fill("2*50");
  await field(d, "Rim").selectOption("open");
  await field(d, "Tolerance (mm)").fill("0.02");
  const share = d.getByRole("button", { name: "Copy link", exact: true });
  await expect(share).toBeEnabled();
  await share.click();
  await expect
    .poll(() => page.evaluate(() => (window as any).copied))
    .toBeTruthy();
  const link: string = await page.evaluate(() => (window as any).copied);
  const physical = {
    version: 1,
    open: true,
    treatment: "raised",
    diameter: 100,
    line: 2,
    floor: 1.6,
    relief: 1.2,
    rim: "open",
    tolerance: 0.02,
    profile: profileValues(defaultProfiles[0]),
  };
  expect(wireStudy(new URL(link).hash.slice(3)).physical).toEqual(physical);
  await page.goto(new URL(link).pathname + new URL(link).hash);
  d = relief(page);
  await expect(field(d, "Diameter (mm)")).toHaveValue("100");
  await expect(field(d, "Rim")).toHaveValue("open");
  await prepared(d);
  // Returning keeps the settings with the study, closed.
  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(d).toBeHidden();

  // A garden's settings open over the garden.
  const study = presetStudy(0);
  const garden = {
    ...presetGarden(0),
    physical: { ...physical, rim: undefined, diameter: 150 },
  };
  delete (garden.physical as { rim?: string }).rim;
  await page.goto(
    `/#s=${await writeStudyLink("2d", { ...study, garden } as never)}`,
  );
  d = relief(page);
  await expect(field(d, "Diameter (mm)")).toHaveValue("150");
  await expect(d.getByText(/Make physical · Apollonian garden/)).toBeVisible();
  await prepared(d);
  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(
    page.getByRole("dialog", { name: "The Apollonian garden" }),
  ).toBeVisible();

  // Older links have no settings and open the study alone; a damaged one
  // names its field.
  await page.goto(`/#s=${await writeStudyLink("2d", study)}`);
  await expect(page.getByLabel("x(t)", { exact: true })).toBeVisible();
  await expect(relief(page)).toHaveCount(0);
  await page.goto(
    `/#s=${await writeStudyLink("2d", { ...study, physical: { ...physical, rim: "crop" } } as never)}`,
  );
  await expect(page.getByText(/physical\.rim/)).toBeVisible();
  await expect(relief(page)).toHaveCount(0);
});

// The panel's spacing: the disk's disclosure keeps the checkboxes' own gap
// below it, and construction lines join the print only when chosen.
test("construction lines print when chosen, and the disk's disclosure keeps the checkboxes' spacing", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.goto("/");
  await page.getByRole("button", { name: "Make physical…" }).click();
  const d = relief(page);
  const report = await prepared(d);
  const row = (name: string) =>
    d
      .getByRole("checkbox", { name })
      .locator("xpath=ancestor::*[contains(@class,'check-setting')][1]");
  const disk = (await d.locator(".relief-disk").boundingBox())!;
  const remove = (await row(
    "Remove features below the minimums",
  ).boundingBox())!;
  const face = (await row("Face down").boundingBox())!;
  const below = remove.y - (disk.y + disk.height);
  const between = face.y - (remove.y + remove.height);
  expect(Math.abs(below - between)).toBeLessThanOrEqual(2);
  // Off at first: two paths, the ellipse and its evolute.
  const lines = d.getByRole("checkbox", { name: "Construction lines" });
  await expect(lines).not.toBeChecked();
  await expect(report).toContainText("2 paths drawn");
  await lines.check();
  await d.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  const withLines = await prepared(d);
  const paths = Number(
    (await withLines.textContent())!.match(/(\d+) paths drawn/)![1],
  );
  expect(paths).toBeGreaterThan(2);
  // The Lines choice keeps them.
  await field(d, "Lines").selectOption("curve");
  await expect(lines).toBeChecked();
  await d.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await prepared(d);
  const { model } = await save(page, d, /^Save 3MF/);
  expect(model.settings.roles).toEqual(["curve", "construction-lines"]);
});

// The gallery's 3D printable filter lists exactly the 2D studies and
// gardens Make physical is offered for: curves with a parameter, and
// packings, inverted ones only where a circle holds the rest. A listed example
// shows the entry; another shows none, never a disabled one.
test("the 2D gallery's 3D printable filter lists where Make physical is offered", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { presets } = await import("../web/presets");
  const { gardenPresets } = await import("../web/garden/model");
  const { reliefFormats } = await import("../web/relief/formats");
  const studies = presets.filter((p) => reliefFormats(p.config));
  const unlisted = presets.find((p) => !reliefFormats(p.config))!;
  expect(studies.length).toBeLessThan(presets.length);
  const gardens = gardenPresets.filter((p) => !p.study.inversion || p.held);
  expect(gardens.length).toBeLessThan(gardenPresets.length);
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  await gallery.getByRole("button", { name: /^3D printable/ }).click();
  const titles = await gallery
    .locator("[data-example-title]")
    .evaluateAll((e) => e.map((x) => (x as HTMLElement).dataset.exampleTitle!));
  for (const p of studies) expect(titles).toContain(p.title);
  for (const p of gardens) expect(titles).toContain(p.title);
  expect(titles).toContain("The Crown of Curvature");
  expect(titles).not.toContain(unlisted.title);
  const strips = gardenPresets.filter((p) => p.study.inversion && !p.held);
  expect(strips.map((p) => p.title)).toEqual([
    "A rose window unrolled into a strip",
  ]);
  for (const p of strips) expect(titles).not.toContain(p.title);
  await page.keyboard.press("Escape");
  await example(page, unlisted.title);
  await expect(
    page.getByRole("button", { name: "Make physical…" }),
  ).toHaveCount(0);
});

// The standalone workspace shell: on first opening at a short or sideways
// screen, the way back and the plaque are in view beside its settings.
for (const size of splitSizes)
  test(`the relief workshop opens split at ${size.width} × ${size.height}: settings beside the plaque, nothing to scroll first`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(size);
    await page.goto("/");
    await page.getByRole("button", { name: "Make physical…" }).click();
    const d = relief(page);
    await prepared(d);
    await checkSplitWorkspace(page, d, {
      back: d.getByRole("button", { name: "Return to study", exact: true }),
      drawings: d.locator(".lace-workshop-canvas"),
      aspect: 1,
      least: 130,
      inView: [],
      first: d.locator(".workspace-panel :is(input, select)").first(),
    });
  });
