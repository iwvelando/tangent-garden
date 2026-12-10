import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { readModel, unzip } from "./threemf";
import { mengerPresets } from "../web/recursive-solid/model";

// Make physical for the Menger study (#565), through the real worker: it
// opens over the study with the study's generation; the opening solid
// stands on its corner on a disk and validates; Cancel ends a
// generation-4 job and nothing is applied; an edit makes the drawing stale
// until prepared again; a refused size names its field and recovers; the
// saved 3MF reads back independently with the construction's counts and
// a volume of 20ⁿs³; a face stance drops the base and shows the tunnels'
// overhang; and the web cutoff refuses validation one step below the
// profile's wall. The mathematics are engine3/recursive's and
// physical/recursive_test.go's.

const study = (page: Page) =>
  page.getByRole("dialog", { name: "The Menger construction" });
const workshop = (page: Page) =>
  page.getByRole("dialog", { name: "A finite Menger solid" });
const field = (w: Locator, name: string) => w.getByLabel(name, { exact: true });
const validated = "Validated: every required check passes.";

// The study at a generation, then its workshop.
async function open(page: Page, generation = 3) {
  await page.goto("/?study=3d");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  await gallery
    .locator(
      `[data-solid-example][data-example-title="${mengerPresets[0].title}"]`,
    )
    .click();
  const s = study(page);
  if (generation !== 3)
    await field(s, "Generation").selectOption(String(generation));
  await expect(s.locator(".garden-summary")).toHaveAttribute(
    "data-current",
    "true",
    { timeout: 30_000 },
  );
  await expect(s.locator(".garden-summary")).toContainText(
    `Generation ${generation}:`,
  );
  await s.getByRole("button", { name: "Make physical…" }).click();
  return workshop(page);
}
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
async function setLength(w: Locator, name: string, value: string) {
  const input = field(w, name);
  await input.fill(value);
  await input.blur();
}

test("the workshop prints the study's generation, standing on its corner", async ({
  page,
}) => {
  const w = await open(page);
  await expect(await prepared(w)).toHaveText(validated);
  await expect(w.locator(".paths-canvas")).toHaveAttribute(
    "data-triangles",
    String(2 * (2 * 8000 + 4 * 512)),
  );
  await expect(w.getByTestId("recursive-provenance")).toContainText(
    "8,000 cells of 3 mm",
  );
  await expect(w.getByRole("list", { name: "The solid" })).toContainText(
    "Exposed by generation 3",
  );
  // The workshop opens over the study, which stays mounted: no id of the
  // one may repeat in the other, so each region keeps its own name.
  expect(
    await page.evaluate(() => {
      const ids = [...document.querySelectorAll("[id]")].map((e) => e.id);
      return ids.filter((id, n) => ids.indexOf(id) !== n);
    }),
  ).toEqual([]);
  await expect(w.locator(".paths-controls")).toHaveAccessibleName("The solid");
  await w.getByRole("button", { name: "Return to study" }).click();
  await expect(workshop(page)).toHaveCount(0);
  await expect(study(page)).toBeVisible();
});

test("cancel ends a deep job; an edit is stale until prepared", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const w = await open(page, 4);
  // The workshop prepares as it opens: generation 4 checks 672,768
  // triangles, long enough to cancel. It opens on its corner at 141 mm,
  // within the printer's 250 mm height, with a 1.5 mm wall its 1.74 mm
  // cells pass.
  await expect(field(w, "Stand on")).toHaveValue("corner");
  await expect(field(w, "Stand on a disk base")).toBeChecked();
  await expect(field(w, "Cube edge (mm)")).toHaveValue("141");
  await expect(field(w, "Minimum wall (mm)")).toHaveValue("1.5");
  await expect(w.getByRole("button", { name: "Cancel" })).toBeEnabled();
  await w.getByRole("button", { name: "Cancel" }).click();
  await expect(w.getByRole("status")).toHaveText(
    "Canceled; nothing was prepared.",
  );
  await expect(w.getByRole("button", { name: /^Save 3MF/ })).toBeDisabled();
  await expect(await prepare(w)).toHaveText(validated);
  await setLength(w, "Cube edge (mm)", "200");
  await expect(w.locator(".paths-canvas")).toHaveAttribute(
    "data-stale",
    "true",
  );
  await expect(w.getByRole("button", { name: /^Save 3MF/ })).toBeDisabled();
  await w.getByRole("button", { name: "Prepare solid" }).click();
  await w.getByRole("button", { name: "Cancel" }).click();
  await expect(w.getByRole("status")).toHaveText(
    "Canceled; nothing was prepared. Settings changed: prepare again before saving.",
  );
  // The solid last prepared, at 141 mm, is still what is drawn, and it
  // fits the bed standing on its corner.
  await expect(w.getByTestId("recursive-provenance")).toContainText(
    "160,000 cells of 1.741 mm",
  );
});

// A size Go refuses is named under its field; a valid one recovers.
test("a refused size names its field and recovers", async ({ page }) => {
  const w = await open(page, 1);
  await prepared(w);
  for (const size of ["0", "2001"]) {
    await setLength(w, "Cube edge (mm)", size);
    await w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
    await expect(
      w.locator(".field", { hasText: "Cube edge (mm)" }).getByRole("alert"),
    ).toContainText(/Cube edge|size|2,000|above 0/i);
    await expect(w.getByRole("button", { name: /^Save 3MF/ })).toBeDisabled();
  }
  await setLength(w, "Cube edge (mm)", "60");
  await expect(await prepare(w)).toHaveText(validated);
});

test("the saved file is the solid, with its construction and volume", async ({
  page,
}) => {
  const w = await open(page, 2);
  await expect(await prepared(w)).toHaveText(validated);
  const download = page.waitForEvent("download");
  await w.getByRole("button", { name: /^Save 3MF/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("menger-generation-2-81mm-corner.3mf");
  const bytes = await readFile((await file.path())!);
  const model = readModel(bytes);
  expect(model.unit).toBe("millimeter");
  expect(model.parts).toBe(2);
  expect(model.settings.source).toEqual({
    name: "Menger construction, generation 2",
    family: "menger",
    depth: 2,
  });
  // Standing on a corner on its base: a√3 tall above the base's top.
  const base = 4 - 3;
  expect(model.size[2]).toBeCloseTo(81 * Math.sqrt(3) + base, 6);
  const xml = unzip(bytes).get("3D/3dmodel.model")!.toString("utf8");
  const source = JSON.parse(
    xml
      .match(/<metadata name="tg:source">([^<]*)</)![1]
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&"),
  );
  expect(source).toMatchObject({
    family: "menger",
    depth: 2,
    cells: 400,
    squares: 1056,
    genus: 81,
    cell: 9,
  });
  // The first part is the solid drawn, its triangles those the drawing
  // counts; the second is the base.
  const meshes = xml.split("<mesh>").slice(1);
  expect(meshes).toHaveLength(2);
  const triangles = Number(
    await w.locator(".paths-canvas").getAttribute("data-triangles"),
  );
  expect([...meshes[0].matchAll(/<triangle /g)].length).toBe(triangles);
  expect(triangles).toBe(2 * (2 * 400 + 4 * 64));
  // Its volume, read back by the divergence theorem over its own
  // triangles, is 20ⁿ cells of edge s = 81/3ⁿ.
  const vertices = [
    ...meshes[0].matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g),
  ].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])]);
  let volume = 0;
  for (const m of meshes[0].matchAll(
    /<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g,
  )) {
    const [a, b, c] = [m[1], m[2], m[3]].map((i) => vertices[Number(i)]);
    volume +=
      (a[0] * (b[1] * c[2] - b[2] * c[1]) -
        a[1] * (b[0] * c[2] - b[2] * c[0]) +
        a[2] * (b[0] * c[1] - b[1] * c[0])) /
      6;
  }
  expect(Math.abs(volume / (400 * 9 ** 3) - 1)).toBeLessThan(1e-9);
});

test("a face stance drops the base and shows the tunnels' overhang", async ({
  page,
}) => {
  const w = await open(page);
  await prepared(w);
  await field(w, "Stand on").selectOption("face");
  await expect(field(w, "Stand on a disk base")).not.toBeChecked();
  await expect(await prepare(w)).toHaveText(validated);
  const overhang = w.getByRole("list", { name: "Notes" }).locator("li");
  await expect(overhang).toHaveAttribute("data-status", "warn");
  await expect(overhang).toContainText("the widest bridging 27 mm");
  await field(w, "Stand on").selectOption("corner");
  await expect(field(w, "Stand on a disk base")).toBeChecked();
});

test("the web cutoff is the profile's wall", async ({ page }) => {
  const w = await open(page);
  await prepared(w);
  await field(w, "Stand on").selectOption("face");
  // Generation 3 needs 2 mm cells: a 54 mm cube validates, 53.9 does not.
  await setLength(w, "Cube edge (mm)", "54");
  await expect(await prepare(w)).toHaveText(validated);
  await setLength(w, "Cube edge (mm)", "53.9");
  const verdict = await prepare(w);
  await expect(verdict).toHaveText("Not validated: thinnest web.");
  await expect(
    w.getByRole("list", { name: "Against the printer" }).locator("li").first(),
  ).toContainText("Enlarge the cube to at least 54 mm");
});

// The cut sits in line with the legend and Reset view, and ticking it
// moves nothing beside it.
test("the workshop's cut row stays put", async ({ page }) => {
  const w = await open(page, 1);
  await prepared(w);
  const cut = field(w, "Cut away the near half");
  const reset = w.getByRole("button", { name: "Reset view" });
  const legend = w.getByRole("list", { name: "The solid" });
  const boxes = async () =>
    Promise.all(
      [cut, reset, legend].map(async (l) => (await l.boundingBox())!),
    );
  const before = await boxes();
  expect(
    Math.abs(
      before[0].y + before[0].height / 2 - (before[1].y + before[1].height / 2),
    ),
  ).toBeLessThanOrEqual(2);
  await cut.check();
  expect(await boxes()).toEqual(before);
});
