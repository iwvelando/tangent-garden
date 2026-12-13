import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { record, unzip } from "./threemf";

// Print a detail (#717): a region of a prepared solid saved at its actual
// size. Entry from the workshops, the region in context and dragged,
// proposals, refusals, stale settings, return, and the saved file read
// back beside the whole piece's at the same coordinates. The cut's
// mathematics are physical/detail_test.go's.

const stars = "Seven-pointed stars receding to the rim";

async function openLace(page: Page) {
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  await gallery
    .locator(`[data-lace-example][data-example-title="${stars}"]`)
    .click();
  await gallery.waitFor({ state: "hidden" });
  const d = page.getByRole("dialog", { name: "Hyperbolic lace" });
  await expect(d.locator("#lace-artwork")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  return d;
}
const workshop = (d: Locator) => d.locator("section.lace-workshop-controls");
const panel = (d: Locator) => d.getByRole("region", { name: "Print a detail" });
const field = (w: Locator, label: string) =>
  w.getByLabel(label, { exact: true });

// An 80 mm plaque of the motif alone, as tests/lace-physical.spec.ts
// prepares it.
async function prepareLace(d: Locator) {
  await d.getByRole("button", { name: "Make physical…" }).click();
  const w = workshop(d);
  await field(w, "Lines").selectOption("motif");
  await field(w, "Diameter (mm)").fill("80");
  await w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await expect(w.getByRole("status")).toContainText("Prepared", {
    timeout: 60_000,
  });
  return w;
}

// The model's meshes: each object's vertices and triangles, its name, and
// the build items' translations.
function meshes(file: Buffer) {
  const xml = unzip(file).get("3D/3dmodel.model")!.toString("utf8");
  const objects = [
    ...xml.matchAll(
      /<object id="(\d+)" type="model"(?: name="([^"]*)")?><mesh>(.*?)<\/mesh>/gs,
    ),
  ].map((m) => ({
    id: Number(m[1]),
    name: m[2],
    vertices: [
      ...m[3].matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g),
    ].map((v) => [Number(v[1]), Number(v[2]), Number(v[3])]),
    triangles: [
      ...m[3].matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g),
    ].map((t) => [Number(t[1]), Number(t[2]), Number(t[3])]),
  }));
  const items = [
    ...xml.matchAll(/<item objectid="(\d+)" transform="([^"]+)"\/>/g),
  ].map((m) => ({
    object: Number(m[1]),
    translate: m[2].split(" ").map(Number).slice(9),
  }));
  return {
    unit: xml.match(/<model unit="([^"]+)"/)![1],
    title: xml.match(/<metadata name="Title">([^<]*)</)?.[1],
    objects,
    items,
  };
}

// Whether a point lies on one of a region's planes.
function onRegion(
  r: {
    center: number[];
    size: number[];
    turn?: number;
    bottom?: number;
    top?: number;
  },
  p: number[],
) {
  const t = ((r.turn ?? 0) * Math.PI) / 180;
  const x =
    (p[0] - r.center[0]) * Math.cos(t) + (p[1] - r.center[1]) * Math.sin(t);
  const y =
    -(p[0] - r.center[0]) * Math.sin(t) + (p[1] - r.center[1]) * Math.cos(t);
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  return (
    near(Math.abs(x), r.size[0] / 2) ||
    near(Math.abs(y), r.size[1] / 2) ||
    (r.bottom !== undefined && near(p[2], r.bottom)) ||
    (r.top !== undefined && near(p[2], r.top))
  );
}
const within = (
  r: { center: number[]; size: number[]; turn?: number },
  p: number[],
) => {
  const t = ((r.turn ?? 0) * Math.PI) / 180;
  const x =
    (p[0] - r.center[0]) * Math.cos(t) + (p[1] - r.center[1]) * Math.sin(t);
  const y =
    -(p[0] - r.center[0]) * Math.sin(t) + (p[1] - r.center[1]) * Math.cos(t);
  return (
    Math.abs(x) <= r.size[0] / 2 + 1e-6 && Math.abs(y) <= r.size[1] / 2 + 1e-6
  );
};

test("a lace plaque's rim prints as a detail at its actual size", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("./");
  const d = await openLace(page);
  const w = await prepareLace(d);
  // The whole piece's file, for comparison.
  let download = page.waitForEvent("download");
  await w.getByRole("button", { name: "Save 3MF ↓" }).click();
  const whole = await readFile((await (await download).path())!);

  await w.getByRole("button", { name: "Print a detail…" }).click();
  const p = panel(d);
  await expect(p).toBeVisible();
  await expect(workshop(d)).toHaveCount(0);
  // Focus moves to the way back, and returns to the entry from it.
  await expect(
    p.getByRole("button", { name: "Back to the whole piece" }),
  ).toBeFocused();
  // The rim is the first proposal: centered at the top, reaching past it.
  await expect(p.getByRole("group", { name: "Start from" })).toContainText(
    "The rim",
  );
  await expect(field(p, "Center x")).toHaveValue("0");
  await expect(field(p, "Width")).toHaveValue("20");
  await expect(p.getByRole("status")).toHaveText("Cut and validated.", {
    timeout: 30_000,
  });
  // The region is drawn over the whole piece, the specimen beside it.
  await expect(d.locator(".detail-region-overlay polygon")).toHaveCount(1);
  await expect(
    p.getByRole("img", { name: "What the region keeps, its cut faces marked" }),
  ).toBeVisible();
  await expect(p.getByRole("list", { name: "Legend" })).toContainText(
    "Cut faces",
  );

  download = page.waitForEvent("download");
  await p.getByRole("button", { name: "Save detail 3MF ↓" }).click();
  const saved = await download;
  expect(saved.suggestedFilename()).toBe(
    "hyperbolic-lace-7-3-raised-80mm-detail.3mf",
  );
  const file = await readFile((await saved.path())!);
  const m = meshes(file);
  const all = meshes(whole);
  expect(m.unit).toBe("millimeter");
  expect(m.title).toBe("Hyperbolic lace {7,3}, raised, 80 mm, detail");
  expect(m.objects).toHaveLength(1);
  // Its settings are the whole piece's; its record, the region and where
  // the piece sat.
  expect(JSON.parse(record(file, "settings")!)).toEqual(
    JSON.parse(record(whole, "settings")!),
  );
  const rec = JSON.parse(record(file, "detail")!);
  expect(rec.kind).toBe("detail");
  expect(rec.pieces[0].whole).toEqual(all.items[0].translate);
  expect(rec.pieces[0].lowered).toBe(0);
  // On the bed where the whole sat: no lowering, z untouched.
  expect(m.items[0].translate[2]).toBe(0);
  // Every vertex is the whole piece's own, at the same coordinates, or
  // lies on the region's planes; all lie within it.
  const own = new Set(all.objects[0].vertices.map((v) => v.join(" ")));
  let ownCount = 0;
  for (const v of m.objects[0].vertices) {
    expect(within(rec.region, v)).toBe(true);
    if (own.has(v.join(" "))) ownCount++;
    else expect(onRegion(rec.region, v)).toBe(true);
  }
  expect(ownCount).toBeGreaterThan(100);
  // The floor still reaches the bed and the lines their full height.
  const z = m.objects[0].vertices.map((v) => v[2]);
  expect(Math.min(...z)).toBe(0);
  expect(Math.max(...z)).toBeCloseTo(2.8, 10);

  // Back to the intact whole piece: its controls, drawing and file.
  await p.getByRole("button", { name: "Back to the whole piece" }).click();
  await expect(panel(d)).toHaveCount(0);
  await expect(workshop(d)).toBeVisible();
  await expect(
    workshop(d).getByRole("button", { name: "Print a detail…" }),
  ).toBeFocused();
  await expect(d.locator(".detail-region-overlay")).toHaveCount(0);
  await expect(
    workshop(d).getByRole("button", { name: "Save 3MF ↓" }),
  ).toBeEnabled();
});

test("the region follows a drag, and refusals and stale settings say why", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("./");
  const d = await openLace(page);
  const w = await prepareLace(d);
  await w.getByRole("button", { name: "Print a detail…" }).click();
  const p = panel(d);
  await expect(p.getByRole("status")).toHaveText("Cut and validated.", {
    timeout: 30_000,
  });
  const y0 = Number(await field(p, "Center y").inputValue());
  // Dragging the region down the drawing moves its center down.
  const box = (await d
    .locator(".detail-region-overlay polygon")
    .boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    box.x + box.width / 2 + 30,
    box.y + box.height / 2 + 40,
    {
      steps: 5,
    },
  );
  await page.mouse.up();
  // A touch on the region is the drag's, not the page's: iOS Safari
  // scrolls under a finger on an SVG shape whatever its touch-action, so
  // the touch's default is stopped, and the overlay's root says none.
  expect(
    await d.locator(".detail-region-overlay polygon").evaluate((el) => {
      const e = new Event("touchstart", { bubbles: true, cancelable: true });
      el.dispatchEvent(e);
      return e.defaultPrevented;
    }),
  ).toBe(true);
  await expect(d.locator(".detail-region-overlay")).toHaveCSS(
    "touch-action",
    "none",
  );
  const x1 = Number(await field(p, "Center x").inputValue());
  const y1 = Number(await field(p, "Center y").inputValue());
  expect(x1).toBeGreaterThan(0);
  expect(y1).toBeLessThan(y0);
  await expect(p.getByRole("status")).toHaveText("Cut and validated.", {
    timeout: 30_000,
  });
  // Edits made while a cut runs never leave an older region's detail:
  // the saved file is cut by the region the fields show.
  await field(p, "Width").fill("14");
  await field(p, "Depth").fill("9");
  await field(p, "Turn").fill("30");
  await expect(p.getByRole("status")).toHaveText("Cut and validated.", {
    timeout: 30_000,
  });
  const download = page.waitForEvent("download");
  await p.getByRole("button", { name: "Save detail 3MF ↓" }).click();
  const rec = JSON.parse(
    record(await readFile((await (await download).path())!), "detail")!,
  );
  expect(rec.region).toEqual({
    center: [x1, y1],
    size: [14, 9],
    turn: 30,
  });

  // A region off the plaque is refused, and nothing can be saved.
  await field(p, "Center x").fill("500");
  await expect(p.getByText("The region holds none of the piece")).toBeVisible({
    timeout: 30_000,
  });
  await expect(
    p.getByRole("button", { name: /Save detail 3MF/ }),
  ).toBeDisabled();
  // An empty required length names its field.
  await field(p, "Width").fill("");
  await expect(p.getByText("Enter the region's width.")).toBeVisible();

  // Another proposal replaces the region.
  await p.getByRole("button", { name: "The center" }).click();
  await expect(field(p, "Center x")).toHaveValue("0");
  await expect(p.getByRole("status")).toHaveText("Cut and validated.", {
    timeout: 30_000,
  });

  // Back, an edit makes the prepared solid stale: no detail until it is
  // prepared again; the region is kept.
  await p.getByRole("button", { name: "Back to the whole piece" }).click();
  await field(workshop(d), "Diameter (mm)").fill("90");
  await expect(
    workshop(d).getByRole("button", { name: "Print a detail…" }),
  ).toBeDisabled();
  await workshop(d)
    .getByRole("button", { name: /^Prepare (solid|again)$/ })
    .click();
  await expect(workshop(d).getByRole("status")).toContainText("Prepared", {
    timeout: 60_000,
  });
  await workshop(d).getByRole("button", { name: "Print a detail…" }).click();
  await expect(field(panel(d), "Center x")).toHaveValue("0");
  await expect(panel(d).getByRole("status")).toHaveText("Cut and validated.", {
    timeout: 30_000,
  });

  // Face down, the file's y runs opposite the drawing's: the rim at the
  // drawing's top lies at the file's −y.
  await panel(d)
    .getByRole("button", { name: "Back to the whole piece" })
    .click();
  await workshop(d).getByRole("checkbox", { name: "Face down" }).check();
  await workshop(d)
    .getByRole("button", { name: /^Prepare (solid|again)$/ })
    .click();
  await expect(workshop(d).getByRole("status")).toContainText("Prepared", {
    timeout: 60_000,
  });
  await workshop(d).getByRole("button", { name: "Print a detail…" }).click();
  await panel(d).getByRole("button", { name: "The rim" }).click();
  expect(Number(await field(panel(d), "Center y").inputValue())).toBeLessThan(
    -30,
  );
  await expect(panel(d).getByRole("status")).toHaveText("Cut and validated.", {
    timeout: 30_000,
  });
  const top = (await d
    .locator(".detail-region-overlay polygon")
    .boundingBox())!;
  const art = (await d.locator(".lace-workshop-canvas").boundingBox())!;
  expect(top.y + top.height).toBeLessThan(art.y + art.height / 4);
});

// A strand printed separately and the disk it seats in: one region about
// its foot cuts both, each printed apart at its own height, in the frame
// they assemble in.
test("a strand's foot and its pocket print as a mating pair", async ({
  page,
}) => {
  test.setTimeout(300_000);
  await page.goto("./");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  await gallery
    .locator(
      `[data-threebody-example][data-example-title="A light pair beside a heavy body"]`,
    )
    .click();
  await gallery.waitFor({ state: "hidden" });
  const d = page.getByRole("dialog", { name: "Three bodies" });
  await d
    .getByRole("button", { name: "Make physical…" })
    .click({ timeout: 60_000 });
  const w = page.getByRole("dialog", { name: "A space-time braid" });
  const ready = async () => {
    await expect(w.locator(".paths-view")).toHaveAttribute(
      "aria-busy",
      "false",
      { timeout: 90_000 },
    );
    await expect(w.locator(".paths-canvas")).not.toHaveAttribute("data-stale");
  };
  await ready();
  await w
    .getByRole("checkbox", { name: "Print trajectories separately" })
    .check();
  await w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await ready();
  let download = page.waitForEvent("download");
  await w.getByRole("button", { name: /^Save all pieces/ }).click();
  const whole = await readFile((await (await download).path())!);

  await w.getByRole("button", { name: "Print a detail…" }).click();
  const p = panel(w);
  const proposals = p.getByRole("group", { name: "Start from" });
  await expect(proposals.getByRole("button")).toHaveCount(3);
  await expect(proposals.getByRole("button").first()).toHaveText(/'s foot$/);
  await expect(p.getByRole("status")).toHaveText("Cut and validated.", {
    timeout: 60_000,
  });
  // Only the strand and the disk are kept; the region is drawn as a box.
  const kept = p.getByRole("group", { name: "Pieces" }).getByRole("checkbox");
  await expect(kept).toHaveCount(4);
  await expect(kept.and(page.locator(":checked"))).toHaveCount(2);
  await expect(w.locator(".detail-region-box")).toHaveCount(1);
  await expect(p.getByRole("list", { name: "Legend" })).toContainText("Disk");

  download = page.waitForEvent("download");
  await p.getByRole("button", { name: "Save detail 3MF ↓" }).click();
  const file = await readFile((await (await download).path())!);
  const m = meshes(file);
  const all = meshes(whole);
  const rec = JSON.parse(record(file, "detail")!);
  expect(m.items).toHaveLength(2);
  expect(rec.pieces.map((q: { name: string }) => q.name)).toContain("Disk");
  // Each piece prints at the height its whole piece printed at.
  const wholeItems = JSON.parse(record(whole, "assembly")!).pieces as {
    name: string;
    print: number[];
  }[];
  for (const [k, piece] of (
    rec.pieces as { name: string; lowered: number }[]
  ).entries()) {
    expect(piece.lowered).toBe(0);
    const was = wholeItems.find((q) => q.name === piece.name)!;
    // −0 and 0 alike: the page's JSON writes −0 as 0.
    expect(m.items[k].translate[2] + 0).toBe(was.print[2] + 0);
  }
  // Every vertex is a whole piece's own, at the same coordinates, or on
  // the region.
  const own = new Set(
    all.objects.flatMap((o) => o.vertices.map((v) => v.join(" "))),
  );
  let ownCount = 0;
  for (const o of m.objects)
    for (const v of o.vertices) {
      if (own.has(v.join(" "))) ownCount++;
      else expect(onRegion(rec.region, v)).toBe(true);
    }
  expect(ownCount).toBeGreaterThan(100);

  await p.getByRole("button", { name: "Back to the whole piece" }).click();
  await expect(w.locator(".detail-region-box")).toHaveCount(0);
  await expect(
    w.getByRole("button", { name: /^Save all pieces/ }),
  ).toBeEnabled();
});
