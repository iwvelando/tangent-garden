import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { defaultMount } from "../web/relief/keyhole";
import { middle, readPdf } from "./pdf-read";
import { readModel } from "./threemf";
import { wireStudy } from "./study-link-wire";

// A backed lace disk's hidden keyhole (#759; docs/usage.md, Make a lace
// physical): the relief workshop's Back control, seat, rear view and
// motion in the lace's workshop, through the real worker; the bowl, which
// has no flat back, without the control, its seat set aside and restored;
// openwork refused under Back; each edit making the seat stale until it is
// prepared again; the saved 3MF and a link carrying the seat. The seat's
// mathematics are physical/backing_test.go's and keyhole_test.go's.

const stars = "Seven-pointed stars receding to the rim";

async function openWorkshop(page: Page) {
  await page.goto("/");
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
  await d.getByRole("button", { name: "Make physical…" }).click();
  await expect(d.locator("section.lace-workshop-controls")).toBeVisible();
  // The motif within a clean rim, which every check passes at 120 mm.
  await field(d, "Lines").selectOption("motif");
  await field(d, "Rim").selectOption("rim");
  return d;
}
const field = (w: Locator, label: string) =>
  w.getByLabel(label, { exact: true });
async function prepare(d: Locator) {
  await d.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await expect(d.locator(".lace-workshop-view")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 120_000 },
  );
  await expect(d.getByRole("status")).toContainText("Prepared");
}
const errorOf = (d: Locator, label: string) =>
  d
    .locator(".field", { has: d.page().getByLabel(label, { exact: true }) })
    .getByRole("alert");

test.beforeEach(async ({ page }) => {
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
});

test("a backed lace disk hangs from a hidden keyhole suggested above its center, saves the seat, and the bowl sets it aside", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const d = await openWorkshop(page);
  await expect(field(d, "Back")).toHaveValue("flat");
  await field(d, "Back").selectOption("keyhole");
  const thicken = field(d, "Thicken the back");
  await expect(thicken).not.toBeChecked();
  await expect(
    d.getByText("The seat needs a 7.2 mm back, 5.6 mm more than the floor."),
  ).toBeVisible();
  // Without consent, refused under the control that grants it.
  await prepare(d).catch(() => {});
  await expect(
    d.locator(".field-error").filter({ hasText: "allow the back to thicken" }),
  ).toBeVisible({ timeout: 60_000 });
  await thicken.check();
  await prepare(d);
  const faces = d.getByRole("group", { name: "Face shown" });
  await expect(faces.getByRole("button", { name: "Back" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const report = d.getByRole("region", { name: "Hidden keyhole" });
  await expect(d.getByTestId("keyhole-backing")).toContainText(
    "Back 7.2 mm: 1.6 mm asked, 7.2 mm for the seat, 5.6 mm more, adding",
  );
  // The star is symmetric: the seat lies straight above the center.
  await expect(d.getByTestId("keyhole-hang")).toContainText(
    /Seat at \(0, [\d.]+\), suggested\./,
  );
  await expect(report.locator("li[data-ok=false]")).toHaveCount(0);
  await expect(d.locator(".lace-workshop-verdict")).not.toContainText("Not");
  // From behind, the seat and its cutaways side by side, styled as in the
  // relief workshop though this page never opened one: the stages and
  // clearances lists without bullets or indents.
  const rear = d.locator(".keyhole-rear");
  const cut = d.getByRole("img", {
    name: "Cutaway through the throat's middle",
  });
  await expect(cut).toBeVisible();
  const [a, b] = [await rear.boundingBox(), await cut.boundingBox()];
  expect(b!.x).toBeGreaterThan(a!.x + a!.width - 1);
  expect(Math.abs(b!.y - a!.y)).toBeLessThan(2);
  const view = await d.locator(".lace-workshop-view").boundingBox();
  expect(b!.x + b!.width).toBeLessThanOrEqual(view!.x + view!.width + 1);
  const stages = report.locator(".keyhole-stages");
  await expect(stages).toHaveCSS("list-style-type", "none");
  await expect(stages).toHaveCSS("padding-left", "0px");
  await expect(report.locator(".keyhole-clearances")).toHaveCSS(
    "display",
    "grid",
  );
  // Play lowers the plaque.
  await d.getByRole("button", { name: /^Play/ }).click();
  await expect(d.getByRole("button", { name: "Play again" })).toBeVisible({
    timeout: 10_000,
  });
  await faces.getByRole("button", { name: "Front" }).click();
  await expect(d.locator(".lace-workshop-canvas")).toBeVisible();

  // The wall guide on A4 sheets, the same as a relief's: one fastener,
  // and the center of mass the report's drop below it and straight
  // under it, measured on the sheet that prints them.
  const drop = Number(
    (await d.getByTestId("keyhole-hang").textContent())!.match(
      /hangs from the shank ([\d.]+) mm above/,
    )![1],
  );
  await field(d, "Wall guide paper").selectOption("a4");
  const guide = page.waitForEvent("download");
  await d.getByRole("button", { name: "Save wall guide (PDF) ↓" }).click();
  const pdf = readPdf(await readFile((await (await guide).path())!));
  expect(pdf.noScaling).toBe(true);
  for (const sheet of pdf.sheets) {
    expect(Math.abs(sheet.width - 210)).toBeLessThan(1e-3);
    expect(Math.abs(sheet.height - 297)).toBeLessThan(1e-3);
  }
  const drawn = pdf.sheets.find((s) =>
    s.marks.some((m) => m.tag === "Fastener" && m.shown),
  )!;
  const shank = drawn.marks
    .filter((m) => m.tag === "Fastener" && m.points.length === 5)
    .map((m) => middle(m.points))[0];
  const center = drawn.marks.find((m) => m.tag === "Center")!.points;
  // To the report's three figures.
  const c = middle(center);
  expect(Math.abs(c[0] - shank[0])).toBeLessThan(0.01);
  expect(Math.abs(shank[1] - c[1] - drop)).toBeLessThan(0.05 + drop * 1e-3);

  // The saved file: the seat's settings with the floor asked for, and a
  // plaque as thick as the grown back and the relief.
  const download = page.waitForEvent("download");
  await d.getByRole("button", { name: "Save 3MF ↓" }).click();
  const model = readModel(await readFile((await (await download).path())!));
  expect(model.settings.design.floor).toBe(1.6);
  expect(model.settings.mount).toMatchObject({
    kind: "keyhole",
    thicken: true,
    lip: 2,
    skin: 1.6,
  });
  expect(model.settings.mount.seat).toBeUndefined();
  expect(model.unit).toBe("millimeter");
  expect(model.bodies).toBe(1);
  expect(model.size[2]).toBeCloseTo(7.2 + 1.2, 6);

  // A bowl has no flat back: no Back control, and nothing of the seat in
  // its request; back on a disk, the seat returns as it was left.
  await field(
    d.locator("section.lace-workshop-controls"),
    "Shape",
  ).selectOption("bowl");
  await expect(field(d, "Back")).toHaveCount(0);
  await expect(thicken).toHaveCount(0);
  // Its request carries no seat, so it prepares as a bowl.
  await prepare(d);
  await expect(d.getByRole("region", { name: "Hidden keyhole" })).toHaveCount(
    0,
  );
  await expect(d.getByRole("group", { name: "Face shown" })).toHaveCount(0);
  await field(
    d.locator("section.lace-workshop-controls"),
    "Shape",
  ).selectOption("disk");
  await expect(field(d, "Back")).toHaveValue("keyhole");
  await expect(field(d, "Thicken the back")).toBeChecked();

  // Openwork has no backing: refused under Back.
  await field(d, "Floor (mm)").fill("0");
  await d.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await expect(errorOf(d, "Back")).toContainText(
    "An openwork relief has no backing to hide a seat in",
    { timeout: 60_000 },
  );
  // Flat again keeps the drawing and sets the seat aside; the keyhole
  // brings it back as it was left.
  await field(d, "Back").selectOption("flat");
  await expect(errorOf(d, "Back")).toHaveCount(0);
  await expect(field(d, "Thicken the back")).toHaveCount(0);
  await field(d, "Back").selectOption("keyhole");
  await expect(field(d, "Thicken the back")).toBeChecked();
});

test("each edit leaves the seat stale until it is prepared again, and the new solid's seat replaces it", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const d = await openWorkshop(page);
  await field(d, "Back").selectOption("keyhole");
  await field(d, "Thicken the back").check();
  await prepare(d);
  const hang = d.getByTestId("keyhole-hang");
  const before = await hang.textContent();
  const back = d.locator(".keyhole-back");
  await expect(back).not.toHaveAttribute("data-stale");
  // A smaller plaque: the old seat is marked stale and cannot be saved.
  await field(d, "Diameter (mm)").fill("90");
  await expect(back).toHaveAttribute("data-stale", "true");
  await expect(d.getByRole("button", { name: "Save 3MF ↓" })).toBeDisabled();
  await prepare(d);
  await expect(back).not.toHaveAttribute("data-stale");
  const after = await hang.textContent();
  expect(after).not.toBe(before);
  // Its seat lies lower, nearer the smaller plaque's center.
  const y = (s: string | null) =>
    Number(s!.match(/Seat at \(0, ([\d.]+)\)/)![1]);
  expect(y(after)).toBeLessThan(y(before) - 10);
  // A crop: another solid, its own seat once prepared.
  await field(d, "Rim").selectOption("crop");
  await expect(back).toHaveAttribute("data-stale", "true");
  await prepare(d);
  await expect(back).not.toHaveAttribute("data-stale");
});

test("a lace link carries the seat and reopens it; an older link opens flat; a damaged seat is refused by its field", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const d = await openWorkshop(page);
  await field(d, "Back").selectOption("keyhole");
  await field(d, "Thicken the back").check();
  await field(d, "Fastener").selectOption("nail");
  await field(d, "Turn on the wall (°)").fill("30");
  const share = d.getByRole("button", { name: "Copy link", exact: true });
  await expect(share).toBeEnabled();
  await share.click();
  await expect
    .poll(() => page.evaluate(() => (window as any).copied))
    .toBeTruthy();
  const link = new URL(await page.evaluate(() => (window as any).copied));
  const lace = wireStudy(link.hash.slice(3)).lace;
  expect(lace.physical.mount).toEqual({
    ...defaultMount(),
    fastener: { name: "6d common nail", head: 6.8, headHeight: 1, shank: 2.9 },
    thicken: true,
    turn: 30,
  });
  // An emptied length of the seat makes no link and names its field.
  await field(d, "Head (mm)").fill("");
  await expect(share).toBeDisabled();
  await expect(errorOf(d, "Head (mm)")).toContainText(
    "Enter a length in millimeters.",
  );
  await field(d, "Head (mm)").fill("6.8");
  await expect(share).toBeEnabled();
  await page.goto("/");
  await page.goto(link.pathname + link.hash);
  const again = page.getByRole("dialog", { name: "Hyperbolic lace" });
  await expect(field(again, "Back")).toHaveValue("keyhole");
  await expect(field(again, "Turn on the wall (°)")).toHaveValue("30");
  await prepare(again);
  await expect(again.getByTestId("keyhole-hang")).toContainText("suggested.");

  // An older link's settings have no seat: a flat back.
  const { presetStudy } = await import("../web/planar-link");
  const { writeStudyLink } = await import("../web/study-link");
  const { mount: _, ...older } = lace.physical;
  const study = { ...presetStudy(0), lace: { ...lace, physical: older } };
  await page.goto("/");
  await page.goto(`/#s=${await writeStudyLink("2d", study as never)}`);
  const flat = page.getByRole("dialog", { name: "Hyperbolic lace" });
  await expect(field(flat, "Back")).toHaveValue("flat");
  // A damaged seat is refused by its field.
  const damaged = {
    ...study,
    lace: {
      ...lace,
      physical: { ...lace.physical, mount: { ...defaultMount(), fit: -1 } },
    },
  };
  await page.goto("/");
  await page.goto(`/#s=${await writeStudyLink("2d", damaged as never)}`);
  await expect(page.getByText(/lace\.physical\.mount\.fit/)).toBeVisible();
});

test("a backed lace disk takes a bonded hanger: the disk unchanged, seen from the side, its parts saved, and the bowl sets it aside", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const d = await openWorkshop(page);
  await prepare(d);
  const [flat] = await Promise.all([
    page.waitForEvent("download"),
    d.getByRole("button", { name: /^Save 3MF/ }).click(),
  ]);
  const flatModel = readModel(await readFile((await flat.path())!));
  await field(d, "Back").selectOption("bonded");
  await expect(field(d, "Thicken the back")).toHaveCount(0);
  await prepare(d);
  const faces = d.getByRole("group", { name: "Face shown" });
  await expect(faces.getByRole("button", { name: "Side" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(
    d.getByRole("img", {
      name: "The spacers from the side, 40 mm of the wall",
    }),
  ).toBeVisible();
  await expect(d.getByRole("region", { name: "Bonded hanger" })).toBeVisible();
  await expect(d.locator(".lace-workshop-verdict")).not.toContainText("Not");
  // The disk's own file keeps the flat disk's size; the hanger and
  // spacers are their own.
  const [plaque] = await Promise.all([
    page.waitForEvent("download"),
    d.getByRole("button", { name: /^Save 3MF/ }).click(),
  ]);
  const m = readModel(await readFile((await plaque.path())!));
  expect(m.size).toEqual(flatModel.size);
  expect(m.settings.mount.kind).toBe("bonded");
  const [kit] = await Promise.all([
    page.waitForEvent("download"),
    d.getByRole("button", { name: "Save hanger and spacers (3MF) ↓" }).click(),
  ]);
  expect(kit.suggestedFilename()).toMatch(/-hanger-and-spacers\.3mf$/);
  expect(readModel(await readFile((await kit.path())!)).bodies).toBe(3);
  await faces.getByRole("button", { name: "Back" }).click();
  await expect(d.locator("[data-part]")).toHaveCount(3);
  // A bowl has no flat back; the hanger returns with the disk.
  const shape = field(d.locator("section.lace-workshop-controls"), "Shape");
  await shape.selectOption("bowl");
  await expect(field(d, "Back")).toHaveCount(0);
  await shape.selectOption("disk");
  await expect(field(d, "Back")).toHaveValue("bonded");
});
