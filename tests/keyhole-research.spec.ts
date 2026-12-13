import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { readModel, unzip } from "./threemf";

// #757 research: the hidden keyhole behind ?research=757. The gate, the
// seat prepared through the worker on a 200 mm relief, its report and
// cutaway motion, the counterexamples, a refusal under its control and the
// saved package's seat. The seat's mathematics are physical/keyhole_test.go's.

const relief = (page: Page) =>
  page.getByRole("dialog", { name: "A printable relief" });
const field = (w: Locator, label: string) =>
  w.getByLabel(label, { exact: true });
async function prepared(d: Locator) {
  await expect(d.locator(".lace-workshop-view")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 120_000 },
  );
  await expect(d.getByRole("status")).toContainText("Prepared");
}
async function open(page: Page, url: string) {
  await page.goto(url);
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const g = page.getByRole("dialog", { name: "Notebook examples" });
  await g
    .locator(`[data-example-title="Ellipse & its evolute"]`)
    .first()
    .click();
  await g.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Make physical…" }).click();
  const d = relief(page);
  await prepared(d);
  return d;
}
// The relief's placement in the cutaway: translate(z, y), mm.
async function placed(g: Locator) {
  const m = (await g.getAttribute("transform"))!.match(
    /translate\(([-\d.e]+) ([-\d.e]+)\)/,
  )!;
  return [Number(m[1]), Number(m[2])];
}
// The fastener's ink in the throat's cutaway.
const fastenerInk = (d: Locator) =>
  d
    .getByRole("img", { name: "Cutaway through the throat's middle" })
    .locator("rect")
    .nth(1)
    .getAttribute("fill", { timeout: 5_000 });
const shot = (page: Page, name: string) =>
  process.env.KEYHOLE_SHOTS
    ? page.screenshot({ path: `${process.env.KEYHOLE_SHOTS}/${name}.png` })
    : Promise.resolve();

test("without the research flag the workshop offers no back", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const d = await open(page, "/");
  await expect(field(d, "Back")).toHaveCount(0);
});

test("a hidden keyhole seats a pan-head screw on a 200 mm relief, and the saved package holds the seat", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const d = await open(page, "/?research=757");
  await field(d, "Diameter (mm)").fill("200");
  await field(d, "Back").selectOption("keyhole");
  await expect(field(d, "Seat y (mm)")).toHaveValue("78");
  await d.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await prepared(d);
  const report = d.getByRole("region", { name: "Hidden keyhole" });
  await expect(report).toContainText(
    "Backing 6.6 mm: 1.6 mm asked, 6.6 mm for the seat, 5 mm more",
  );
  await expect(report.locator("li[data-ok=false]")).toHaveCount(0);
  await expect(report).toContainText("first roof layer 26, Z 5.2 mm");
  // The cutaway moves the relief as Play runs: it starts held off the wall
  // (the standoff 2.3 and head 2.4 mm, and 6 mm clear) with the entry over
  // the fastener, 12.55 mm up, and ends pulled against the head's
  // underside, 0.3 mm off, seated: the fastener's axis at the seat's 78
  // and the shank's 0.55 mm of rest.
  const g = d
    .getByRole("img", { name: "Cutaway through the throat's middle" })
    .locator("g");
  const start = await g.getAttribute("transform");
  const [z0, y0] = await placed(g);
  expect(z0).toBeCloseTo(10.7, 9);
  expect(y0).toBeCloseTo(78.55 - 12.55, 9);
  expect(await fastenerInk(d)).toBe("#bc562e");
  await shot(page, "seated-start");
  const slider = d.getByRole("slider", { name: "Lowering" });
  const before = (await slider.boundingBox())!.x;
  await d.getByRole("button", { name: "Play" }).click();
  await expect(d.getByRole("button", { name: "Play again" })).toBeVisible({
    timeout: 10_000,
  });
  // The button's new label leaves the slider where it was.
  expect((await slider.boundingBox())!.x).toBe(before);
  const [z1, y1] = await placed(g);
  expect(z1).toBeCloseTo(0.3, 9);
  expect(y1).toBeCloseTo(78.55, 9);
  expect(await fastenerInk(d)).toBe("#bc562e");
  await shot(page, "seated-end");
  // Scrubbing back to the start restores the first frame.
  await d.getByRole("slider", { name: "Lowering" }).fill("0");
  expect(await g.getAttribute("transform")).toBe(start);
  // The saved package: the seat's lip top at 2 mm and roof at 5 mm, the
  // back on the bed, 7.8 mm in all.
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    d.getByRole("button", { name: /^Save 3MF/ }).click(),
  ]);
  const file = await readFile((await download.path())!);
  const m = readModel(file);
  expect(m.unit).toBe("millimeter");
  expect(m.bodies).toBe(1);
  expect(m.low).toBe(0);
  expect(m.size[2]).toBeCloseTo(7.8, 9);
  expect(m.settings.mount.seat).toEqual([0, 78]);
  expect(m.settings.design.floor).toBe(1.6);
  const xml = unzip(file).get("3D/3dmodel.model")!.toString("utf8");
  for (const z of ["2", "5"])
    expect(xml).toMatch(new RegExp(`<vertex x="[^"]+" y="[^"]+" z="${z}"`));
});

test("a head too large to enter and one that slips through fail their stages", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const d = await open(page, "/?research=757");
  await field(d, "Back").selectOption("keyhole");
  const report = d.getByRole("region", { name: "Hidden keyhole" });
  for (const [fastener, fails] of [
    ["roofing", "The head enters"],
    ["finishing", "The lip holds the head"],
  ]) {
    await field(d, "Fastener").selectOption(fastener);
    await d.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
    await prepared(d);
    await expect(report.locator("li[data-ok=false]").first()).toContainText(
      fails,
    );
    await expect(d.locator(".lace-workshop-verdict")).toContainText(
      "Not validated",
    );
    await d.getByRole("button", { name: "Play" }).click();
    await expect(d.getByRole("button", { name: "Play again" })).toBeVisible({
      timeout: 10_000,
    });
    // A failing stage ends in the diagnostic ink.
    expect(await fastenerInk(d)).toBe("#cc291f");
    await shot(page, `fails-${fastener}`);
  }
  // A throat as wide as the entry is refused under its control.
  await d.getByText("Seat dimensions").click();
  await field(d, "Throat (mm)").fill("9.6");
  await d.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await expect(
    d.getByText("The throat must be narrower than the entry"),
  ).toBeVisible({
    timeout: 60_000,
  });
});
