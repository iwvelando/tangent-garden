import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { inflateRawSync } from "node:zlib";

// #546 research preview, behind ?research=546: printable spatial paths
// through the real worker. The gate, a validated knot, linked fibers as
// separate pieces, a refusal under its field, a newer edit replacing an
// older job, the saved 3MF read back independently, and return. The
// solids' mathematics are physical/path_test.go's.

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
// The model's unit, settings and bodies (vertices joined by triangles).
function readModel(file: Buffer) {
  const xml = unzip(file).get("3D/3dmodel.model")!.toString("utf8");
  expect(xml).not.toMatch(/&#/);
  const settings = xml.match(/<metadata name="tg:settings">([^<]*)</)![1];
  // Each mesh numbers its own vertices from 0.
  let v = 0;
  const t: number[][] = [];
  for (const mesh of xml.split("<mesh>").slice(1)) {
    for (const m of mesh.matchAll(
      /<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g,
    ))
      t.push([v + Number(m[1]), v + Number(m[2]), v + Number(m[3])]);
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
    triangles: t.length,
  };
}

const preview = (page: Page) =>
  page.getByRole("dialog", { name: "Knots and linked rings as solids" });
// Waits for the solid that matches the controls.
async function settled(d: Locator) {
  await expect(d.locator(".paths-view")).not.toHaveAttribute(
    "aria-busy",
    "true",
    {
      timeout: 60_000,
    },
  );
  await expect(d.locator(".paths-verdict")).toBeVisible();
  await expect(d.locator(".paths-verdict")).not.toContainText("previous");
}
async function saved(page: Page, d: Locator) {
  const download = page.waitForEvent("download");
  await d.getByRole("button", { name: "Save 3MF" }).click();
  const file = await download;
  return {
    name: file.suggestedFilename(),
    model: readModel(await readFile((await file.path())!)),
  };
}

test("the preview appears only with the gate", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Browse notebook examples" }),
  ).toBeVisible();
  await expect(preview(page)).toHaveCount(0);
});

test("a knot, linked fibers, a refusal and return", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/?research=546");
  const d = preview(page);
  await settled(d);
  await expect(d.locator(".paths-verdict")).toHaveText(
    "Validated: every required check passes.",
  );
  await expect(d.locator(".paths-legend li")).toHaveCount(1);
  const knot = await saved(page, d);
  expect(knot.name).toBe("trefoil-auto.3mf");
  expect(knot.model.unit).toBe("millimeter");
  expect(knot.model.bodies).toBe(1);
  expect(knot.model.settings).toMatchObject({
    policy: "auto",
    size: 100,
    diameter: 5,
  });

  // On a base: the exact disk is a second part of the one object.
  await d.getByLabel("Stand on a disk base").check();
  await settled(d);
  await expect(d.locator(".paths-verdict")).toHaveText(
    "Validated: every required check passes.",
  );
  const based = await saved(page, d);
  expect(based.model.parts).toBe(2);
  expect(based.model.bodies).toBe(2);
  expect(based.model.settings.base).toMatchObject({ thickness: 3 });

  // Two linked fibers, swept: two pieces, never fused into one file.
  await d.getByLabel("Case").selectOption({ label: "Two linked fibers" });
  await settled(d);
  await d.getByLabel("Construction").selectOption("sweep");
  await settled(d);
  await expect(d.locator(".paths-legend li")).toHaveCount(2);
  const rings = await saved(page, d);
  expect(rings.model.bodies).toBe(2);
  expect(rings.model.settings.policy).toBe("sweep");

  // A refused diameter is named under its field; the drawn solid stays.
  const diameter = d.getByLabel("Tube diameter (mm)");
  await diameter.fill("60");
  await expect(d.locator(".field-error")).toContainText("Tube diameter", {
    timeout: 30_000,
  });
  await expect(d.locator(".paths-legend li")).toHaveCount(2);

  // A newer edit replaces an older job: the drawn solid is the last one's.
  await diameter.fill("2");
  await diameter.fill("2.5");
  await settled(d);
  expect((await saved(page, d)).model.settings.diameter).toBe(2.5);

  // A narrow miss is drawn, marked and not validated.
  await d
    .getByLabel("Case")
    .selectOption({ label: "Two paths that narrowly miss" });
  await settled(d);
  await expect(d.locator(".paths-verdict")).toContainText(
    "Not validated: clearance between curves",
  );
  await expect(d.locator(".paths-mark")).not.toHaveCount(0);

  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(d).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Browse notebook examples" }),
  ).toBeVisible();
});
