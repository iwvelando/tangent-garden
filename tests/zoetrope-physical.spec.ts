import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { colorSchemes } from "../web/color-schemes";
import { detailInks } from "../web/detail/DetailPanel";
import { threeBodyPresets } from "../web/threebody/model";
import { defaultZoetrope } from "../web/zoetrope/model";
import {
  defaultZoetropePhysical,
  printInks,
  zoetropePhysicalLink,
} from "../web/zoetrope/physical";
import { wireStudy } from "./study-link-wire";
import { readItems, readModel, record, unzip } from "./threemf";
import { checkSplitWorkspace, splitSizes } from "./workspace-checks";

// Make physical for the zoetrope (#736), through the real worker: it opens
// over the drum and returns to it; its three files read back independently to
// the drum's dimensions and every tile in order; the traced view shows the
// pictures; a refusal names its field; edits are stale until prepared; a
// detail of the axle is cut from the files' own surface; and the study's link
// keeps the settings. The mechanism and sight lines are
// physical/zoetrope_test.go's, the bridge scripts/test-wasm.mjs's.

const example = "A figure-eight in a slotted drum";
const drum = (page: Page) =>
  page.getByRole("dialog", { name: "A three-body zoetrope" });
const workshop = (page: Page) =>
  page.getByRole("dialog", { name: "A zoetrope to print" });
const field = (w: Locator, name: string) => w.getByLabel(name, { exact: true });
const canvas = (w: Locator) => w.locator(".paths-frame > .paths-canvas");
const look = (w: Locator) => w.locator(".zoetrope-look");
const validated = "Validated: every required check passes.";

async function openDrum(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page
    .locator(`[data-threebody-example][data-example-title="${example}"]`)
    .click();
  const d = drum(page);
  await expect(d.locator(".zoetrope-canvas")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  return d;
}
async function enter(page: Page) {
  await drum(page).getByRole("button", { name: "Make physical…" }).click();
  return workshop(page);
}
async function prepared(w: Locator) {
  await expect(w.locator(".paths-view")).toHaveAttribute("aria-busy", "false", {
    timeout: 60_000,
  });
  await expect(w.locator("[data-stale]")).toHaveCount(0);
  await expect(w.locator(".paths-verdict")).toBeVisible();
  return w.locator(".paths-verdict");
}
async function prepare(w: Locator) {
  await w.getByRole("button", { name: /^Prepare (print|again)$/ }).click();
  return prepared(w);
}
async function setLength(w: Locator, name: string, value: string) {
  await field(w, name).fill(value);
  await field(w, name).blur();
}
async function save(page: Page, w: Locator, what: string) {
  const download = page.waitForEvent("download");
  await w.getByRole("button", { name: `Save ${what} ↓`, exact: true }).click();
  const file = await download;
  return {
    name: file.suggestedFilename(),
    bytes: await readFile((await file.path())!),
  };
}

test("the drum, the stand and the tiles save as three files that fit together", async ({
  page,
}) => {
  await openDrum(page);
  const w = await enter(page);
  await expect(await prepared(w)).toHaveText(validated);
  const files = [];
  for (const what of ["drum", "stand", "tiles"])
    files.push(await save(page, w, what));
  expect(files.map((f) => f.name)).toEqual([
    "zoetrope-figure-eight-16-drum.3mf",
    "zoetrope-figure-eight-16-stand.3mf",
    "zoetrope-figure-eight-16-tiles.3mf",
  ]);
  const models = files.map((f) => readModel(f.bytes));
  // 2 × (90/cos 11.25° + 3 + 2) mm across, drawn within 0.01 mm of round;
  // a 3 mm floor, 96 mm to the slits' tops and a 6 mm rim.
  for (const k of [0, 1]) expect(models[0].size[k]).toBeCloseTo(193.526, 1);
  expect(models[0].size[2]).toBeCloseTo(105, 9);
  expect(models.map((m) => m.bodies)).toEqual([1, 1, 16]);
  // Flat tiles, 2 mm and 0.6 mm of ink.
  expect(models[2].size[2]).toBeCloseTo(2.6, 9);
  for (const m of models) expect(m.unit).toBe("millimeter");
  // One record in every file says where each part goes and in what order.
  const { items, assembly } = readItems(files[2].bytes);
  expect(items.map((i) => i.name)).toEqual(
    Array.from(
      { length: 16 },
      (_, k) => `Tile ${String(k + 1).padStart(2, "0")}`,
    ),
  );
  for (const f of files)
    expect(JSON.parse(record(f.bytes, "assembly")!)).toEqual(assembly);
  expect(assembly.parts).toHaveLength(18);
  expect(assembly.times[0]).toBe(0);
  // Seen from above, each tile stands a sixteenth of a turn clockwise of the
  // one before it, and the first a sixteenth clockwise of the last.
  const angle = (k: number) => {
    const t = assembly.parts[2 + (k % 16)].toDrum;
    expect(Math.hypot(t[9], t[10])).toBeCloseTo(92.6, 9);
    // Its face looks to the axis and its top is up.
    expect(t.slice(3, 6)).toEqual([0, 0, 1]);
    expect(t[6] * t[9] + t[7] * t[10]).toBeCloseTo(-92.6, 9);
    return Math.atan2(t[10], t[9]);
  };
  for (let k = 0; k < 16; k++) {
    const step = angle(k) - angle(k + 1);
    expect(Math.cos(step - Math.PI / 8)).toBeCloseTo(1, 12);
  }
  // The settings reopen the same drum.
  expect(models[0].settings).toMatchObject({
    base: 2,
    source: { drum: { count: 16, radius: 90, slit: 3 } },
  });
  // Where the filament changes, and how to put it together, are said.
  await expect(w.getByTestId("zoetrope-assembly")).toContainText(
    "at 2 mm, before layer 11",
  );
  await w.getByRole("button", { name: "Return to the zoetrope" }).click();
  await expect(w).toHaveCount(0);
  await expect(
    drum(page).getByRole("button", { name: "Make physical…" }),
  ).toBeFocused();
});

test("the drawings show the files' solids, and the traced view the pictures", async ({
  page,
}) => {
  await openDrum(page);
  const w = await enter(page);
  await prepared(w);
  const triangles = async () =>
    Number(await canvas(w).getAttribute("data-triangles"));
  const set = await triangles();
  const jobs: number[] = [];
  const tiles = await (async () => {
    for (const name of ["Drum", "Stand", "Tiles"]) {
      await field(w, "Show").selectOption(`${name} on the bed`);
      jobs.push(await triangles());
    }
    return jobs[2];
  })();
  // Everything once put together, and the tiles again beside the drum.
  expect(jobs[0] + jobs[1] + 2 * tiles).toBe(set);
  await field(w, "Show").selectOption("Cut open");
  expect(await triangles()).toBe(jobs[0] + jobs[1] + tiles);
  await field(w, "Show").selectOption("Through the slits");
  await expect(canvas(w)).toBeHidden();
  await expect(look(w)).toBeVisible();
  // Straight ahead is picture 1: the ring above, the triangle in the middle,
  // the disk below, dark on light, the ring with its light hole.
  const read = (points: [number, number][]) =>
    look(w).evaluate((c, points) => {
      const { width, height } = c as HTMLCanvasElement;
      const g = (c as HTMLCanvasElement).getContext("2d")!;
      return points.map(
        ([x, y]) =>
          g.getImageData(Math.floor(width * x), Math.floor(height * y), 1, 1)
            .data[0] > 128,
      );
    }, points);
  expect(await read([[0.5, 0.5]])).toEqual([false]);
  // A dark rail stands between picture 1 and each neighbor, as far to one
  // side as to the other, and some ten pictures fit across.
  const rails = await look(w).evaluate((c) => {
    const { width, height } = c as HTMLCanvasElement;
    const { data } = (c as HTMLCanvasElement)
      .getContext("2d")!
      .getImageData(0, 0, width, height);
    const dark = (x: number) => {
      for (let y = Math.ceil(0.15 * height); y < 0.85 * height; y++)
        if (data[4 * (y * width + x)] > 128) return false;
      return true;
    };
    return Array.from({ length: width }, (_, x) => x)
      .filter(dark)
      .map((x) => (x + 0.5) / width);
  });
  const left = Math.max(...rails.filter((x) => x < 0.5)),
    right = Math.min(...rails.filter((x) => x > 0.5));
  expect(Math.abs(left + right - 1)).toBeLessThan(0.004);
  expect(right - left).toBeGreaterThan(0.09);
  expect(right - left).toBeLessThan(0.12);
  // Geometry only, and no id twice.
  await expect(w.locator(".paths-frame text")).toHaveCount(0);
  expect(
    await page.evaluate(() => {
      const ids = [...document.querySelectorAll("[id]")].map((e) => e.id);
      return ids.filter((id, n) => ids.indexOf(id) !== n);
    }),
  ).toEqual([]);
});

test("a refusal names its field, and an edit is stale until prepared", async ({
  page,
}) => {
  // Four preparations and two saves: when a CI shard runs zoetrope.spec.ts
  // beside this file, each takes about twice as long and the default 60 s
  // runs out (#903).
  test.setTimeout(120_000);
  await openDrum(page);
  const w = await enter(page);
  await prepared(w);
  await setLength(w, "Tile thickness (mm)", "12/10");
  await expect(w.locator(".paths-verdict")).toContainText("prepare again");
  await expect(w.getByRole("button", { name: "Save tiles ↓" })).toBeDisabled();
  await expect(
    w.getByRole("button", { name: "Print a detail…" }),
  ).toBeDisabled();
  await expect(await prepare(w)).toHaveText(validated);
  expect(readModel((await save(page, w, "tiles")).bytes).size[2]).toBeCloseTo(
    1.8,
    9,
  );
  await setLength(w, "Spindle diameter (mm)", "40");
  await w.getByRole("button", { name: "Prepare print" }).click();
  const spindle = w
    .locator(".field")
    .filter({ has: page.getByLabel("Spindle diameter (mm)", { exact: true }) });
  await expect(spindle).toContainText("make it thinner");
  // A groove too loose for the rails is refused by its own field, though a
  // wider margin back in the zoetrope would do too.
  await setLength(w, "Spindle diameter (mm)", "12");
  await setLength(w, "Tile clearance (mm)", "1");
  await w.getByRole("button", { name: "Prepare print" }).click();
  await expect(
    w
      .locator(".field")
      .filter({ has: page.getByLabel("Tile clearance (mm)", { exact: true }) }),
  ).toContainText("set the margin to 2.57 mm or more");
  // A check that fails is named, and the file says so.
  await setLength(w, "Tile clearance (mm)", "0.3");
  await w.getByText("Printer bed").click();
  await setLength(w, "Bed width (mm)", "190");
  await expect(await prepare(w)).toContainText(
    "Not validated: drum on the bed.",
  );
  const download = page.waitForEvent("download");
  await w.getByRole("button", { name: "Save drum (not validated) ↓" }).click();
  expect((await download).suggestedFilename()).toContain("-not-validated.3mf");
});

test("tiles past one bed take more files, in order", async ({ page }) => {
  await openDrum(page);
  const w = await enter(page);
  await prepared(w);
  await w.getByText("Printer bed").click();
  await setLength(w, "Bed depth (mm)", "200");
  await setLength(w, "Bed width (mm)", "200");
  await expect(await prepare(w)).toHaveText(validated);
  const names = [];
  for (const what of ["tiles 1–12", "tiles 13–16"])
    names.push(
      ...readItems((await save(page, w, what)).bytes).items.map((i) => i.name),
    );
  expect(names).toHaveLength(16);
  expect(names).toEqual([...names].sort());
  await field(w, "Show").selectOption("Tiles 13–16 on the bed");
  await expect(canvas(w)).toHaveAttribute("data-triangles", /^\d+$/);
});

test("a detail of the axle keeps the files' own surface, as a pair", async ({
  page,
}) => {
  await openDrum(page);
  const w = await enter(page);
  await prepared(w);
  const vertices = (b: Buffer) =>
    [
      ...unzip(b)
        .get("3D/3dmodel.model")!
        .toString("utf8")
        .matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g),
    ].map((m) => [m[1], m[2], m[3]].map(Number));
  const own = new Set<string>();
  for (const what of ["drum", "stand"])
    for (const v of vertices((await save(page, w, what)).bytes))
      own.add(v.join(" "));
  await w.getByRole("button", { name: "Print a detail…" }).click();
  const p = w.getByRole("group", { name: "Start from" });
  await expect(p.getByRole("button")).toHaveText([
    "The axle's fit",
    "A tile's pocket",
    "A slit's roof",
  ]);
  await expect(w.getByRole("status")).toHaveText("Cut and validated.");
  await expect(w.locator(".detail-region-box")).toHaveCount(1);
  const download = page.waitForEvent("download");
  await w.getByRole("button", { name: "Save detail 3MF ↓" }).click();
  const bytes = await readFile((await (await download).path())!);
  const { region, pieces } = JSON.parse(record(bytes, "detail")!);
  expect(pieces.map((q: { name: string }) => q.name)).toEqual([
    "Drum",
    "Stand",
  ]);
  let kept = 0;
  for (const [x, y, z] of vertices(bytes))
    if (
      Math.abs(Math.abs(x) - region.size[0] / 2) > 1e-6 &&
      Math.abs(Math.abs(y) - region.size[1] / 2) > 1e-6
    ) {
      expect(own.has([x, y, z].join(" "))).toBe(true);
      kept++;
    }
  expect(kept).toBeGreaterThan(100);
  // A pocket and a slit are the drum's alone.
  for (const name of ["A tile's pocket", "A slit's roof"]) {
    await p.getByRole("button", { name }).click();
    await expect(w.getByRole("status")).toHaveText("Cut and validated.");
    await expect(
      w.getByRole("group", { name: "Pieces" }).getByRole("checkbox", {
        name: "Stand",
      }),
    ).not.toBeChecked();
  }
  await w.getByRole("button", { name: "Back to the whole piece" }).click();
  await expect(
    w.getByRole("button", { name: "Print a detail…" }),
  ).toBeFocused();
});

test("a link saves the workshop over its drum and reopens it", async ({
  page,
}) => {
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
  const d = await openDrum(page);
  await field(d, "Pictures").fill("15");
  let w = await enter(page);
  await prepared(w);
  await setLength(w, "Tile clearance (mm)", "0.25");
  await w.getByRole("button", { name: "Copy link" }).click();
  await expect(w.getByText("Link copied", { exact: true })).toBeVisible();
  const link: string = await page.evaluate(() => (window as any).copied);
  const saved = wireStudy(new URL(link).hash.slice(3)).threeBody.zoetrope;
  expect(saved.drum.count).toBe(15);
  expect(saved.open).toBe(true);
  expect(saved.physical).toMatchObject({ fit: 0.25, base: 2, open: true });
  await page.goto(link);
  w = workshop(page);
  await expect(await prepared(w)).toHaveText(validated);
  await expect(field(w, "Tile clearance (mm)")).toHaveValue("0.25");
  await expect(w.getByTestId("zoetrope-assembly")).toContainText("1 to 15");
  // Back on the drum its settings stay, and a print opened again has them.
  await setLength(w, "Spindle clearance (mm)", "0.5");
  await w.getByRole("button", { name: "Return to the zoetrope" }).click();
  await expect(field(drum(page), "Pictures")).toHaveValue("15");
  w = await enter(page);
  await expect(field(w, "Spindle clearance (mm)")).toHaveValue("0.5");
  // A field left empty or out of a link's range is not kept.
  for (const value of ["", "5000"]) {
    await setLength(w, "Spindle clearance (mm)", value);
    await expect(w.getByRole("button", { name: "Copy link" })).toBeDisabled();
    await w.getByRole("button", { name: "Return to the zoetrope" }).click();
    w = await enter(page);
    await expect(field(w, "Spindle clearance (mm)")).toHaveValue("0.5");
  }
});

test("a link's impossible print is refused by its field", async () => {
  const { planarStudy, presetStudy } = await import("../web/planar-link");
  const study = threeBodyPresets.find((p) => p.study.zoetrope)!.study;
  const open = (physical: unknown) =>
    planarStudy({
      ...presetStudy(0),
      threeBody: {
        ...study,
        zoetrope: { ...structuredClone(defaultZoetrope), physical },
      },
    } as any);
  expect(() => open(defaultZoetropePhysical)).not.toThrow();
  for (const [change, path] of [
    [{ base: 0 }, "base"],
    [{ fit: -1 }, "fit"],
    [{ spindle: 3000 }, "spindle"],
    [{ paper: 1 }, "paper"],
    [{ version: 2 }, "version"],
    [
      { profile: { ...defaultZoetropePhysical.profile, wall: -1 } },
      "profile.wall",
    ],
  ] as const)
    expect(() => open({ ...defaultZoetropePhysical, ...change })).toThrow(
      `threeBody.zoetrope.physical.${path}`,
    );
  expect(zoetropePhysicalLink(defaultZoetropePhysical, "x").fit).toBe(0.3);
  // A link from before the print opens as it did.
  const { threeBody } = planarStudy({
    ...presetStudy(0),
    threeBody: { ...study, zoetrope: structuredClone(defaultZoetrope) },
  } as any);
  expect(threeBody!.zoetrope).toEqual(defaultZoetrope);
});

test("the parts keep their own inks under every scheme, and the legend names them", async ({
  page,
}) => {
  for (const dark of [false, true])
    for (const { id } of colorSchemes) {
      const { background, ...k } = printInks(dark, id);
      // Told apart at a glance, and from a detail's region drawn over them.
      const inks = [k.drum, k.stand, k.tile, k.ink];
      const apart = (a: string, b: string) =>
        Math.hypot(
          ...[1, 3, 5].map(
            (i) =>
              parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16),
          ),
        );
      for (const [i, a] of inks.entries())
        for (const b of inks.slice(i + 1))
          expect(apart(a, b)).toBeGreaterThan(50);
      const { region } = detailInks(dark, id);
      for (const a of [k.drum, k.stand])
        expect(apart(a, region)).toBeGreaterThan(50);
      expect(inks).not.toContain(background);
    }
  await openDrum(page);
  const w = await enter(page);
  await prepared(w);
  const legend = w.getByRole("list", { name: "The drawing's inks" });
  const rows: Record<string, string[]> = {
    "Drum and tiles": [
      "Drum",
      "Stand",
      "Tiles, in a light filament",
      "Their ink, in a dark one",
    ],
    "Through the slits": [
      "Tiles, in a light filament",
      "Their ink and the drum, in black",
    ],
    "Stand on the bed": ["Stand"],
  };
  for (const [show, names] of Object.entries(rows)) {
    await field(w, "Show").selectOption(show);
    await expect(legend.getByRole("listitem")).toHaveText(names);
  }
});

for (const size of splitSizes)
  test(`the workshop opens split at ${size.width} × ${size.height}, with its drawing's controls in view`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await openDrum(page);
    const w = await enter(page);
    await prepared(w);
    await checkSplitWorkspace(page, w, {
      back: w.getByRole("button", {
        name: "Return to the zoetrope",
        exact: true,
      }),
      drawings: canvas(w),
      aspect: 4 / 3,
      least: 130,
      inView: [field(w, "Show"), w.getByRole("button", { name: "Reset view" })],
      first: w.locator(".workspace-panel :is(input, select)").first(),
    });
  });

test("an upright phone leads with the drawing, and choosing one moves nothing", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await openDrum(page);
  const w = await enter(page);
  await prepared(w);
  const at = async () => [
    await field(w, "Show").evaluate((e) => {
      const b = e.getBoundingClientRect();
      return [b.x, b.y];
    }),
    await w.getByRole("button", { name: "Reset view" }).evaluate((e) => {
      const b = e.getBoundingClientRect();
      return [b.right, b.y];
    }),
  ];
  const was = await at();
  for (const show of [
    "Cut open",
    "Through the slits",
    "Drum on the bed",
    "Tiles on the bed",
    "Drum and tiles",
  ]) {
    await field(w, "Show").selectOption(show);
    expect(await at()).toEqual(was);
    expect(
      await w.evaluate((e) => e.scrollWidth - e.clientWidth),
    ).toBeLessThanOrEqual(0);
  }
});
