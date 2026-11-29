import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { inflateRawSync } from "node:zlib";
import { chooseColorScheme, choosePreset } from "./helpers";
import { wireStudy } from "./study-link-wire";

// Make physical over the 3D and 4D notebooks: a closed knot, an open
// helix and linked rings through the real worker; entry and exact
// return; edits, preparing again, a refusal under its field,
// cancellation, leaving rings out; the saved 3MF read back
// independently; links old and new; and the source's independence from
// the camera. The solids' mathematics are physical/path*_test.go's.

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
// The model's unit, settings, extent and bodies (vertices joined by
// triangles); each mesh numbers its own vertices from 0.
function readModel(file: Buffer) {
  const xml = unzip(file).get("3D/3dmodel.model")!.toString("utf8");
  expect(xml).not.toMatch(/&#/);
  const settings = xml.match(/<metadata name="tg:settings">([^<]*)</)![1];
  let v = 0;
  const t: number[][] = [];
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (const mesh of xml.split("<mesh>").slice(1)) {
    for (const m of mesh.matchAll(
      /<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g,
    ))
      t.push([v + Number(m[1]), v + Number(m[2]), v + Number(m[3])]);
    for (const m of mesh.matchAll(
      /<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g,
    ))
      [1, 2, 3].forEach((k) => {
        lo[k - 1] = Math.min(lo[k - 1], Number(m[k]));
        hi[k - 1] = Math.max(hi[k - 1], Number(m[k]));
      });
    v += [...mesh.matchAll(/<vertex /g)].length;
  }
  const parent = Array.from({ length: v }, (_, i) => i);
  const find = (x: number): number =>
    parent[x] === x ? x : (parent[x] = find(parent[x]));
  for (const [a, b, c] of t) {
    parent[find(a)] = find(b);
    parent[find(b)] = find(c);
  }
  return {
    unit: xml.match(/<model unit="([^"]+)"/)![1],
    settings: JSON.parse(
      settings.replace(/&quot;/g, '"').replace(/&amp;/g, "&"),
    ),
    bodies: new Set(parent.map((_, i) => find(i))).size,
    parts: [...xml.matchAll(/<mesh>/g)].length,
    size: [0, 1, 2].map((k) => hi[k] - lo[k]),
    low: lo[2],
  };
}

const workshop = (page: Page) =>
  page.getByRole("dialog", { name: "A printable sculpture" });
const field = (w: Locator, name: string) => w.getByLabel(name, { exact: true });
// The notebook's drawing has settled.
const settledNotebook = (page: Page) =>
  expect(page.locator(".app:visible .spatial-stage")).toHaveAttribute(
    "aria-busy",
    "false",
  );
// Waits for the solid the settings ask for.
async function prepared(w: Locator) {
  await expect(w.locator(".paths-view")).toHaveAttribute("aria-busy", "false", {
    timeout: 60_000,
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
async function enter(page: Page) {
  await page
    .locator(".app:visible")
    .getByRole("button", { name: "Make physical…" })
    .click();
  const w = workshop(page);
  await expect(w).toBeVisible();
  return w;
}

test("a knot from the 3D notebook, edited, saved and returned", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("/?study=3d");
  await settledNotebook(page);
  const entry = page
    .locator(".app:visible")
    .getByRole("button", { name: "Make physical…" });
  const w = await enter(page);
  await expect(
    w.getByRole("button", { name: "Return to study" }),
  ).toBeFocused();
  // Prepared on opening.
  await expect(await prepared(w)).toHaveText(
    "Validated: every required check passes.",
  );
  await expect(w.locator(".paths-legend")).toContainText("The tube, closed");
  const knot = await saved(page, w);
  expect(knot.name).toBe("trefoil-2-3-120mm.3mf");
  expect(knot.model.unit).toBe("millimeter");
  expect(knot.model.bodies).toBe(1);
  expect(knot.model.low).toBeCloseTo(0, 6);
  // The largest extent is the size, the tube included.
  expect(Math.max(...knot.model.size)).toBeCloseTo(120, 1);
  expect(knot.model.settings).toMatchObject({
    policy: "auto",
    size: 120,
    diameter: 4,
    clearance: 1,
    sources: [{ kind: "spatial", spatial: { format: "torus", p: 2, q: 3 } }],
  });

  // An edit marks the drawing stale and holds Save until prepared again.
  await field(w, "Tube diameter (mm)").fill("6/2");
  await expect(w.locator(".paths-canvas")).toHaveAttribute(
    "data-stale",
    "true",
  );
  await expect(w.getByRole("button", { name: /^Save 3MF/ })).toBeDisabled();
  await expect(w.getByRole("status")).toContainText("prepare again");
  await prepare(w);
  expect((await saved(page, w)).model.settings.diameter).toBe(3);

  // A refusal is named under its field, and nothing is prepared.
  await field(w, "Tube diameter (mm)").fill("70");
  await w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await expect(w.locator(".field-error")).toContainText(
    "Tube diameter must be 0.4–20 mm",
  );
  await expect(w.getByRole("button", { name: /^Save 3MF/ })).toBeDisabled();
  await field(w, "Tube diameter (mm)").fill("3");
  await expect(w.locator(".field-error")).toHaveCount(0);

  // On a base: the exact disk is a second part of the one object.
  await w.getByRole("checkbox", { name: "Stand on a disk base" }).check();
  await prepare(w);
  const based = await saved(page, w);
  expect(based.model.parts).toBe(2);
  expect(based.model.bodies).toBe(2);
  expect(based.model.settings.base).toEqual({
    thickness: 3,
    sink: 0.75,
    margin: 4,
  });
  await expect(w.locator(".paths-legend")).toContainText("Base");

  // Returning leaves the study as it was, its entry focused.
  await w.getByRole("button", { name: "Return to study" }).click();
  await expect(w).toHaveCount(0);
  await expect(entry).toBeFocused();
  await expect(page.locator(".app:visible .example-trigger")).toContainText(
    "Trefoil · (2, 3)",
  );
  // Reopened, it keeps the settings.
  const again = await enter(page);
  await expect(field(again, "Tube diameter (mm)")).toHaveValue("3");
  await expect(
    again.getByRole("checkbox", { name: "Stand on a disk base" }),
  ).toBeChecked();
});

test("an open helix prints with capped ends", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/?study=3d");
  await choosePreset(page, { label: "Helix · a ribbon staircase" });
  await settledNotebook(page);
  // The pieces take their inks from the chosen color scheme.
  await chooseColorScheme(page, "plum");
  const w = await enter(page);
  await expect(await prepared(w)).toHaveText(
    "Validated: every required check passes.",
  );
  await expect(w.locator(".paths-legend")).toContainText(
    "The tube, its open ends capped",
  );
  const { plotPalette } = await import("../web/palette");
  const hex = plotPalette(false, "plum").base;
  const rgb = `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(", ")})`;
  await expect(w.locator(".paths-legend .paths-swatch").first()).toHaveCSS(
    "background-color",
    rgb,
  );
  const helix = await saved(page, w);
  expect(helix.name).toBe("helix-a-ribbon-staircase-120mm.3mf");
  expect(helix.model.bodies).toBe(1);
  expect(Math.max(...helix.model.size)).toBeCloseTo(120, 1);
  expect(helix.model.settings.sources[0].spatial).toMatchObject({
    format: "parametric",
    curve: { x: "2*cos(t)", y: "2*sin(t)", z: "a*t/3" },
  });
  await w.locator("summary", { hasText: "Curves" }).click();
  await expect(w.locator(".paths-members")).toContainText("open, capped");
});

test("linked rings from the 4D weave stay separate pieces", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.goto("/?study=4d");
  await choosePreset(page, { label: "Rings from a sphere" });
  const w = await enter(page);
  await expect(await prepared(w)).toHaveText(
    "Validated: every required check passes.",
  );
  const rings = w.getByRole("list", { name: "Rings" }).getByRole("checkbox");
  await expect(rings).toHaveCount(30);
  await expect(w.locator(".paths-pieces")).toContainText(
    "30 of 30 kept; 10 rings the window clips are left out",
  );
  const all = await saved(page, w);
  expect(all.name).toBe("rings-from-a-sphere-160mm.3mf");
  expect(all.model.bodies).toBe(30);
  expect(all.model.settings).toMatchObject({ size: 160, diameter: 2.5 });

  // Two rings left out: never fused, the rest still separate.
  await rings.nth(0).uncheck();
  await rings.nth(5).uncheck();
  await expect(w.locator(".paths-pieces")).toContainText("28 of 30 kept");
  await prepare(w);
  const some = await saved(page, w);
  expect(some.model.bodies).toBe(28);
  expect(some.model.settings.sources[0].omit).toEqual([
    "weave/latitude/0/fiber/0",
    "weave/latitude/0/fiber/5",
  ]);
  // Every ring left out is refused under the list.
  await w.getByRole("button", { name: "Keep all" }).click();
  for (const box of await rings.all()) await box.uncheck();
  await w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await expect(w.locator(".field-error")).toContainText("keep at least one");
  await w.getByRole("button", { name: "Keep all" }).click();

  // The union field for thirty rings would pass the node ceiling: it is
  // refused before its work, saying what to change.
  await field(w, "Construction").selectOption("union");
  await w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await expect(w.getByRole("alert")).toHaveText(
    "Too large to prepare: the field nodes would pass its ceiling. Choose Automatic, a coarser grid step, a smaller size or fewer pieces.",
  );
  await field(w, "Construction").selectOption("auto");

  // A preparation is canceled: nothing new is prepared.
  await field(w, "Tube diameter (mm)").fill("2.4");
  await w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await expect(w.locator(".paths-view")).toHaveAttribute("aria-busy", "true");
  await w.getByRole("button", { name: "Cancel" }).click();
  await expect(w.getByRole("status")).toContainText(
    "Canceled; nothing was prepared.",
  );
  await expect(w.locator(".paths-view")).toHaveAttribute("aria-busy", "false");
  await expect(w.locator(".paths-canvas")).toHaveAttribute(
    "data-stale",
    "true",
  );

  // The paired views offer no entry: only the stereographic loom prints.
  await w.getByRole("button", { name: "Return to study" }).click();
  await choosePreset(page, { label: "A circle over every point" });
  await expect(
    page
      .locator(".app:visible")
      .getByRole("button", { name: "Make physical…" }),
  ).toHaveCount(0);
});

// A weave past the member ceiling is refused before any solid, yet its
// rings are listed, so that leaving some out prepares it.
test("rings past the member ceiling can be left out before any solid", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await page.goto("/?study=4d");
  await choosePreset(page, { label: "Rings from a sphere" });
  const app = page.locator(".app:visible");
  await app
    .getByRole("spinbutton", { name: "Latitudes", exact: true })
    .fill("9");
  await app
    .getByRole("spinbutton", { name: "Fibers per latitude", exact: true })
    .fill("10");
  await expect(
    app.locator('#tesseract-artwork path[data-role="fiber"]'),
  ).toHaveCount(90);
  const w = await enter(page);
  await expect(w.locator(".paths-view")).toHaveAttribute("aria-busy", "false", {
    timeout: 60_000,
  });
  await expect(w.getByRole("alert")).toHaveText(
    "Too large to prepare: the members would pass its ceiling. Choose Automatic, a coarser grid step, a smaller size or fewer pieces.",
  );
  const rings = w.getByRole("list", { name: "Rings" }).getByRole("checkbox");
  await expect(rings).toHaveCount(70);
  await expect(w.locator(".paths-pieces")).toContainText(
    "70 of 70 kept; 20 rings the window clips are left out",
  );
  for (let i = 0; i < 6; i++) await rings.nth(i).uncheck();
  await expect(w.locator(".paths-pieces")).toContainText("64 of 70 kept");
  await prepare(w);
  await expect(w.getByRole("alert")).toHaveCount(0);
  expect((await saved(page, w)).model.bodies).toBe(64);
});

// A solid's preparation is bounded by the engine's ceilings and stopped by
// Cancel, not by the time limit on other calculations: a slow device can
// take more than 30 s over a weave at the member ceiling (#613).
test("a long preparation is not cut off by the calculation time limit", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage;
    const held: [Worker, unknown[]][] = [];
    const hold = new Set(["pathSolid"]);
    (window as any).hold = (action: string) => hold.add(action);
    (window as any).heldCount = () => held.length;
    (window as any).release = () => {
      hold.clear();
      for (const [worker, args] of held.splice(0))
        send.apply(worker, args as Parameters<typeof send>);
    };
    Worker.prototype.postMessage = function (...args: unknown[]) {
      if (hold.has((args[0] as { action?: string })?.action ?? ""))
        held.push([this, args]);
      else send.apply(this, args as Parameters<typeof send>);
    };
  });
  await page.clock.install();
  await page.goto("/?study=3d");
  await settledNotebook(page);
  const w = await enter(page);
  await expect
    .poll(() => page.evaluate(() => (window as any).heldCount()))
    .toBe(1);
  await page.clock.fastForward("02:00");
  await expect(w.locator(".paths-view")).toHaveAttribute("aria-busy", "true");
  await expect(w.getByRole("alert")).toHaveCount(0);
  await expect(w.getByRole("status")).toContainText("Preparing the solid");
  await page.evaluate(() => (window as any).release());
  await expect(await prepared(w)).toHaveText(
    "Validated: every required check passes.",
  );
  await expect(w.getByRole("alert")).toHaveCount(0);

  // The notebook's own calculations keep their 30 s limit.
  await w.getByRole("button", { name: "Return to study" }).click();
  await expect(w).toBeHidden();
  await page.evaluate(() => (window as any).hold("spatial"));
  await choosePreset(page, { label: "Viviani's curve, from every side" });
  await expect
    .poll(() => page.evaluate(() => (window as any).heldCount()))
    .toBeGreaterThan(0);
  await page.clock.fastForward("00:31");
  await expect(
    page.locator(".app:visible").getByRole("alert").first(),
  ).toContainText("Calculation timed out");
});

test("the camera never reaches the solid", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/?study=3d");
  await settledNotebook(page);
  let w = await enter(page);
  await prepared(w);
  const first = await saved(page, w);
  await w.getByRole("button", { name: "Return to study" }).click();
  // Orbit the notebook's camera, and the workshop's turntable.
  const stage = page.locator(".app:visible .spatial-stage canvas").first();
  const box = (await stage.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    box.x + box.width / 2 + 120,
    box.y + box.height / 2 + 60,
    {
      steps: 6,
    },
  );
  await page.mouse.up();
  await settledNotebook(page);
  w = await enter(page);
  await prepared(w);
  const turn = (await w.locator(".paths-canvas").boundingBox())!;
  await page.mouse.move(turn.x + 50, turn.y + 50);
  await page.mouse.down();
  await page.mouse.move(turn.x + 200, turn.y + 90, { steps: 4 });
  await page.mouse.up();
  const second = await saved(page, w);
  expect(second.bytes.equals(first.bytes)).toBe(true);
});

test("links carry the settings, open or closed; older links open without them", async ({
  page,
}) => {
  test.setTimeout(120_000);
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
  await page.goto("/?study=3d");
  await settledNotebook(page);
  const w = await enter(page);
  await prepared(w);
  await field(w, "Size (mm)").fill("100");
  await field(w, "Printer").selectOption({ index: 1 });
  const share = w.getByRole("button", { name: "Copy link", exact: true });
  await expect(share).toBeEnabled();
  await share.click();
  await expect
    .poll(() => page.evaluate(() => (window as any).copied))
    .toBeTruthy();
  const link: string = await page.evaluate(() => (window as any).copied);
  const study = wireStudy(new URL(link).hash.slice(3));
  expect(study.physical).toMatchObject({
    version: 1,
    open: true,
    policy: "auto",
    size: 100,
    diameter: 4,
    profile: { id: "prusa-mk3s-0.4" },
  });
  // An empty required field makes no link.
  await field(w, "Size (mm)").fill("");
  await expect(share).toBeDisabled();
  await field(w, "Size (mm)").fill("100");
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
  expect(wireStudy(new URL(closed).hash.slice(3)).physical).toEqual({
    ...study.physical,
    open: undefined,
  });

  // The open link opens the workshop over its study.
  await page.goto("/");
  await page.goto(link);
  const reopened = workshop(page);
  await expect(reopened).toBeVisible();
  await expect(field(reopened, "Size (mm)")).toHaveValue("100");
  await expect(field(reopened, "Printer")).toHaveValue("1");
  await prepared(reopened);
  await reopened.getByRole("button", { name: "Return to study" }).click();
  await expect(reopened).toHaveCount(0);

  // A link made before the workshop opens the study alone, and the
  // workshop then starts from its defaults.
  const { physical: _, ...older } = study;
  const { deflateRawSync } = await import("node:zlib");
  const token = deflateRawSync(
    JSON.stringify({ v: 1, notebook: "3d", study: older }),
  ).toString("base64url");
  await page.goto("/");
  await page.goto(`/#s=${token}`);
  await settledNotebook(page);
  await expect(workshop(page)).toHaveCount(0);
  const fresh = await enter(page);
  await expect(field(fresh, "Size (mm)")).toHaveValue("120");
  await expect(field(fresh, "Printer")).toHaveValue("0");
});

// The gallery's 3D printable filter lists exactly the examples Make
// physical is offered for: every curve given by a formula in 3D, every
// stereographic weave in 4D. A listed example shows the entry; another
// shows none, never a disabled one.
const printableCases = [
  {
    notebook: "3d",
    module: "../web/spatial/presets",
    offered: (p: any) =>
      ["torus", "parametric", "harmonic"].includes(p.config.format),
    listed: ["Trefoil · (2, 3)", "A harmonic loom"],
    unlisted: "A sphere collapsing to one focus",
  },
  {
    notebook: "4d",
    module: "../web/tesseract/presets",
    offered: (p: any) =>
      p.config.object === "weave" && p.config.mode === "stereo",
    listed: ["Tori between two circles"],
    unlisted: "A circle over every point",
  },
] as const;
for (const c of printableCases)
  test(`the ${c.notebook.toUpperCase()} gallery's 3D printable filter lists where Make physical is offered`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const module = await import(c.module);
    const list = (module.spatialPresets ?? module.tesseractPresets) as {
      name: string;
    }[];
    const printable = list.filter(c.offered).map((p) => p.name);
    expect(printable.length).toBeGreaterThan(0);
    expect(printable.length).toBeLessThan(list.length);
    await page.goto(`/?study=${c.notebook}`);
    await page
      .getByRole("button", { name: "Browse notebook examples" })
      .click();
    const gallery = page.getByRole("dialog", { name: "Notebook examples" });
    const filter = gallery.getByRole("button", { name: /^3D printable/ });
    await expect(filter).toHaveText(`3D printable ${printable.length}`);
    await filter.click();
    const cards = gallery.locator("[data-example-title]");
    await expect(cards).toHaveCount(printable.length);
    // The gallery groups its cards by family.
    expect(
      (
        await cards.evaluateAll((e) =>
          e.map((x) => (x as HTMLElement).dataset.exampleTitle!),
        )
      ).sort(),
    ).toEqual([...printable].sort());
    await page.keyboard.press("Escape");
    const entry = page
      .locator(".app:visible")
      .getByRole("button", { name: "Make physical…" });
    for (const name of c.listed) {
      expect(printable).toContain(name);
      await choosePreset(page, { label: name });
      await expect(entry).toBeEnabled();
    }
    expect(printable).not.toContain(c.unlisted);
    await choosePreset(page, { label: c.unlisted });
    await expect(entry).toHaveCount(0);
  });

// Before any solid, the note stands in the drawing's frame, not beside
// it; canceling the first preparation leaves it there.
test("the note before the first solid stands in the drawing", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("/?study=4d");
  await choosePreset(page, { label: "Rings from a sphere" });
  const w = await enter(page);
  await w.getByRole("button", { name: "Cancel" }).click();
  await expect(w.getByRole("status")).toContainText("Canceled");
  const note = w.locator(".paths-view .garden-placeholder");
  await expect(note).toHaveText("Choose the settings, then prepare the solid.");
  const box = (await note.boundingBox())!,
    canvas = (await w.locator(".paths-canvas").boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(canvas.y - 1);
  expect(box.y + box.height).toBeLessThanOrEqual(canvas.y + canvas.height + 1);
  await prepare(w);
  await expect(note).toHaveCount(0);
});
