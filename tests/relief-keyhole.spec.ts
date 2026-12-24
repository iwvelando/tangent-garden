import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { defaultProfiles, profileValues } from "../web/print-settings";
import { presetStudy } from "../web/planar-link";
import {
  defaultMount,
  fasteners,
  mountBacking,
  mountDimensions,
  mountField,
  mountOf,
  mountProblem,
} from "../web/relief/keyhole";
import { mountLabels } from "../web/relief/KeyholeView";
import { writeStudyLink } from "../web/study-link";
import { wireStudy } from "./study-link-wire";
import { middle, readPdf } from "./pdf-read";
import { readModel, unzip } from "./threemf";

// A relief's hidden keyhole (docs/usage.md, A hidden keyhole): consent to
// thicken, the seat suggested above the center of mass, prepared through
// the worker, its report and cutaway motion, the saved package's seat,
// a return to a flat back, interference and its recovery under each
// control, a turn on the wall, and links. The seat's mathematics are
// physical/keyhole_test.go's.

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
const prepare = (d: Locator) =>
  d.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
async function open(page: Page) {
  await page.goto("/");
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
// A control's own error, under it.
const errorOf = (d: Locator, label: string) =>
  d
    .locator(".field", { has: d.page().getByLabel(label, { exact: true }) })
    .getByRole("alert");
// The fastener's ink in the throat's cutaway.
const fastenerInk = (d: Locator) =>
  d
    .getByRole("img", { name: "Cutaway through the throat's middle" })
    .locator("rect")
    .nth(1)
    .getAttribute("fill", { timeout: 5_000 });
async function played(d: Locator) {
  await d.getByRole("button", { name: /^Play/ }).click();
  await expect(d.getByRole("button", { name: "Play again" })).toBeVisible({
    timeout: 10_000,
  });
}
const shot = (page: Page, name: string) =>
  process.env.KEYHOLE_SHOTS
    ? page.screenshot({ path: `${process.env.KEYHOLE_SHOTS}/${name}.png` })
    : Promise.resolve();

test("a hidden keyhole asks to thicken the back, seats a pan-head screw above the center of mass, saves it, and gives way to a flat back", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const d = await open(page);
  await field(d, "Diameter (mm)").fill("200");
  await field(d, "Back").selectOption("keyhole");
  // Derived from a #6 pan head with 0.5 mm a side: the depth from the
  // 2.4 mm head, the 1 mm window and the 0.2 mm sag, a whole layer.
  await d.getByText("Seat position and dimensions").click();
  await expect(d.getByTestId("keyhole-dimensions")).toHaveText(
    "Entry 7.6, throat 4.5, chamber 8.6 wide and 3.6 deep, in millimeters, from the fastener and fit.",
  );
  const thicken = field(d, "Thicken the back");
  await expect(thicken).not.toBeChecked();
  await expect(
    d.getByText("The seat needs a 7.2 mm back, 5.6 mm more than the floor."),
  ).toBeVisible();
  // Without consent the back is refused under its control.
  await prepare(d);
  await expect(
    d
      .locator(".check-setting + .field-error, .field-error")
      .filter({ hasText: "allow the back to thicken" }),
  ).toBeVisible({ timeout: 60_000 });
  await thicken.check();
  await prepare(d);
  await prepared(d);
  await expect(
    d.getByRole("group", { name: "Face shown" }).getByRole("button", {
      name: "Back",
    }),
  ).toHaveAttribute("aria-pressed", "true");
  const report = d.getByRole("region", { name: "Hidden keyhole" });
  await expect(d.getByTestId("keyhole-backing")).toContainText(
    "Back 7.2 mm: 1.6 mm asked, 7.2 mm for the seat, 5.6 mm more, adding",
  );
  await expect(d.getByTestId("keyhole-hang")).toContainText(", suggested.");
  await expect(d.getByTestId("keyhole-hang")).toContainText(
    "above the center of mass, level",
  );
  await expect(report.locator("li[data-ok=false]")).toHaveCount(0);
  await expect(report).toContainText("first roof layer 29, Z 5.8 mm");
  await expect(d.locator(".lace-workshop-verdict")).not.toContainText("Not");
  // The suggestion is shown beside the empty seat fields.
  await expect(field(d, "Seat x (mm)")).toHaveValue("");
  await expect(d.locator(".keyhole-suggest .note")).toContainText(
    "above the center of mass",
  );
  // The cutaway: held 6 mm off the head (standoff 2.5, head 2.4) with the
  // entry over the fastener, the shank's 0.5 mm rest and 10 mm slide up;
  // it ends pulled against the head's underside, 0.5 mm off the wall.
  const g = d
    .getByRole("img", { name: "Cutaway through the throat's middle" })
    .locator("g");
  const start = await g.getAttribute("transform");
  const [z0, y0] = await placed(g);
  expect(z0).toBeCloseTo(10.9, 9);
  expect(y0).toBeCloseTo(-10, 9);
  expect(await fastenerInk(d)).toBe("#bc562e");
  await shot(page, "seated-start");
  const slider = d.getByRole("slider", { name: "Lowering" });
  const before = (await slider.boundingBox())!.x;
  await played(d);
  expect((await slider.boundingBox())!.x).toBe(before);
  const [z1, y1] = await placed(g);
  expect(z1).toBeCloseTo(0.5, 9);
  expect(y1).toBeCloseTo(0.5, 9);
  expect(await fastenerInk(d)).toBe("#bc562e");
  await shot(page, "seated-end");
  await slider.fill("0");
  expect(await g.getAttribute("transform")).toBe(start);
  // The front is the plaque's own top view.
  await d
    .getByRole("group", { name: "Face shown" })
    .getByRole("button", { name: "Front" })
    .click();
  await expect(
    d.getByRole("img", { name: "Cutaway through the throat's middle" }),
  ).toHaveCount(0);
  // The saved package: the back on the bed, the lip's top at 2 mm and the
  // roof at 5.6 mm, 8.4 mm in all; its settings keep the floor asked and
  // the seat to suggest again.
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    d.getByRole("button", { name: /^Save 3MF/ }).click(),
  ]);
  const file = await readFile((await download.path())!);
  const m = readModel(file);
  expect(m.unit).toBe("millimeter");
  expect(m.bodies).toBe(1);
  expect(m.low).toBe(0);
  expect(m.size[2]).toBeCloseTo(8.4, 9);
  expect(m.settings.design.floor).toBe(1.6);
  expect(m.settings.mount).toEqual({
    kind: "keyhole",
    thicken: true,
    travel: 10,
    entry: 7.6,
    throat: 4.5,
    chamber: 8.6,
    lip: 2,
    depth: 3.6,
    skin: 1.6,
    sag: 0.2,
    fastener: {
      name: "#6 pan-head screw",
      head: 6.6,
      headHeight: 2.4,
      shank: 3.5,
    },
  });
  const xml = unzip(file).get("3D/3dmodel.model")!.toString("utf8");
  for (const z of ["2", "5.6"])
    expect(xml).toMatch(new RegExp(`<vertex x="[^"]+" y="[^"]+" z="${z}"`));

  // A flat back prepares the plaque alone, and the keyhole comes back as
  // it was edited.
  await field(d, "Fit a side (mm)").fill("0.6");
  await field(d, "Back").selectOption("flat");
  await expect(field(d, "Fit a side (mm)")).toHaveCount(0);
  await prepare(d);
  await prepared(d);
  await expect(report).toHaveCount(0);
  await expect(d.getByRole("group", { name: "Face shown" })).toHaveCount(0);
  await expect(d.getByRole("region", { name: "Solid report" })).toContainText(
    "200 × 200 × 2.8 mm",
  );
  await field(d, "Back").selectOption("keyhole");
  await expect(field(d, "Fit a side (mm)")).toHaveValue("0.6");
  await expect(field(d, "Thicken the back")).toBeChecked();
  // Returning keeps the seat with the study.
  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(d).toBeHidden();
  await page.getByRole("button", { name: "Make physical…" }).click();
  await expect(field(relief(page), "Back")).toHaveValue("keyhole");
  await expect(field(relief(page), "Fit a side (mm)")).toHaveValue("0.6");
});

test("interference shows where it happens and each refusal names its control and the way back", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const d = await open(page);
  // 200 mm across, where the ellipse's lines pass every check.
  await field(d, "Diameter (mm)").fill("200");
  await field(d, "Back").selectOption("keyhole");
  await field(d, "Thicken the back").check();
  const report = d.getByRole("region", { name: "Hidden keyhole" });
  const failing = report.locator("li[data-ok=false]").first();
  // Canceled while it builds: nothing applies, the flat solid stays.
  await prepare(d);
  await d.getByRole("button", { name: "Cancel" }).click();
  await expect(d.getByRole("status")).toContainText(
    "Canceled; nothing was prepared.",
  );
  await expect(report).toHaveCount(0);
  await expect(d.getByRole("region", { name: "Solid report" })).toContainText(
    "Settings changed since",
  );
  // A standoff past the window: the head meets the roof.
  await field(d, "Standoff (mm)").fill("5");
  await prepare(d);
  await prepared(d);
  await expect(failing).toContainText("The head fits between lip and roof");
  await expect(d.locator(".lace-workshop-verdict")).toContainText(
    "Not validated",
  );
  await played(d);
  expect(await fastenerInk(d)).toBe("#cc291f");
  await shot(page, "fails-depth");
  await field(d, "Standoff (mm)").fill("");
  // An entry narrower than the head: it cannot enter.
  await d.getByText("Seat position and dimensions").click();
  await field(d, "Entry (mm)").fill("6");
  await prepare(d);
  await prepared(d);
  await expect(failing).toContainText("The head enters");
  await played(d);
  expect(await fastenerInk(d)).toBe("#cc291f");
  await shot(page, "fails-enter");
  // A throat as wide as the entry is refused under its control.
  await field(d, "Throat (mm)").fill("6");
  await prepare(d);
  await expect(errorOf(d, "Throat (mm)")).toContainText(
    "The throat must be narrower than the entry",
    {
      timeout: 60_000,
    },
  );
  await field(d, "Throat (mm)").fill("");
  await field(d, "Entry (mm)").fill("");
  // A seat off the plaque, refused under its control, then the suggestion.
  await field(d, "Seat x (mm)").fill("0");
  await expect(d.getByRole("button", { name: /^Prepare/ })).toBeDisabled();
  await field(d, "Seat y (mm)").fill("98");
  await prepare(d);
  await expect(errorOf(d, "Seat x (mm)")).toContainText(
    "leaves the plaque by",
    { timeout: 60_000 },
  );
  await d.getByRole("button", { name: "Use the suggested seat" }).click();
  await expect(field(d, "Seat y (mm)")).toHaveValue("");
  await prepare(d);
  await prepared(d);
  await expect(d.locator(".lace-workshop-verdict")).not.toContainText("Not");
  // A seat below the center of mass: it would turn over.
  await field(d, "Seat x (mm)").fill("0");
  await field(d, "Seat y (mm)").fill("-30");
  await prepare(d);
  await prepared(d);
  await expect(d.getByTestId("keyhole-hang")).toContainText(
    "below the center of mass, and turns over",
  );
  await expect(
    d
      .getByRole("region", { name: "Solid report" })
      .getByText("The seat hangs above the center of mass"),
  ).toBeVisible();
  await expect(d.locator(".lace-workshop-verdict")).toContainText(
    "Not validated",
  );
  // Face down would hang the lip over the chamber.
  await field(d, "Face down").check();
  await prepare(d);
  await expect(errorOf(d, "Back")).toContainText(
    "A hidden seat prints art up",
    { timeout: 60_000 },
  );
});

test("turned on the wall, the slot runs up the wall and the seat lies above the center of mass", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const d = await open(page);
  await field(d, "Back").selectOption("keyhole");
  await field(d, "Thicken the back").check();
  await field(d, "Turn on the wall (°)").fill("90");
  await prepare(d);
  await prepared(d);
  // A quarter turn counterclockwise: the wall's up is the art's +x.
  const hang = d.getByTestId("keyhole-hang");
  await expect(hang).toContainText(", suggested.");
  const [x, y] = (await hang.textContent())!
    .match(/Seat at \(([^,]+), ([^)]+)\)/)!
    .slice(1)
    .map((v) => Number(v.replace("−", "-")));
  expect(x).toBeGreaterThan(30);
  // On the ellipse's axis, but for the sampled solid's residue.
  expect(y).toBe(0);
  // Drawn as it hangs, the slot runs up the rear view.
  const box = await d
    .getByRole("img", {
      name: "The seat seen from behind, 30 by 40 millimeters",
    })
    .locator("path")
    .first()
    .boundingBox();
  expect(box!.height).toBeGreaterThan(box!.width);
  await shot(page, "turned");
  // Upright, a seat right of the middle and above it lies left of the
  // middle and above it from behind.
  await field(d, "Turn on the wall (°)").fill("0");
  await d.getByText("Seat position and dimensions").click();
  await field(d, "Seat x (mm)").fill("30");
  await field(d, "Seat y (mm)").fill("20");
  await prepare(d);
  await prepared(d);
  const whole = d.getByRole("img", {
    name: "The plaque's back, seen from behind",
  });
  const plaque = (await whole.locator("circle").boundingBox())!;
  const chamber = (await whole.locator("path").first().boundingBox())!;
  const mid = (b: typeof plaque) => [b.x + b.width / 2, b.y + b.height / 2];
  const [px, py] = mid(plaque);
  const [cx, cy] = mid(chamber);
  expect(cx).toBeLessThan(px - (plaque.width * 25) / 120);
  expect(cy).toBeLessThan(py);
});

test("a link reopens the keyhole as saved; an older link opens a flat back, and a damaged seat names its field", async ({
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
  const d = await open(page);
  await field(d, "Back").selectOption("keyhole");
  await field(d, "Thicken the back").check();
  await field(d, "Fastener").selectOption("nail");
  await field(d, "Turn on the wall (°)").fill("-45");
  await d.getByText("Seat position and dimensions").click();
  await field(d, "Seat x (mm)").fill("-10");
  await field(d, "Seat y (mm)").fill("20");
  await field(d, "Chamber depth (mm)").fill("3");
  const share = d.getByRole("button", { name: "Copy link", exact: true });
  await expect(share).toBeEnabled();
  await share.click();
  await expect
    .poll(() => page.evaluate(() => (window as any).copied))
    .toBeTruthy();
  const link = new URL(await page.evaluate(() => (window as any).copied));
  expect(wireStudy(link.hash.slice(3)).physical.mount).toEqual({
    ...defaultMount(),
    fastener: { name: "6d common nail", head: 6.8, headHeight: 1, shank: 2.9 },
    thicken: true,
    turn: -45,
    seat: [-10, 20],
    depth: 3,
  });
  await page.goto(link.pathname + link.hash);
  const again = relief(page);
  await expect(field(again, "Back")).toHaveValue("keyhole");
  await expect(field(again, "Fastener")).toHaveValue("nail");
  await expect(field(again, "Turn on the wall (°)")).toHaveValue("-45");
  await prepared(again);
  await expect(again.getByTestId("keyhole-hang")).toContainText(
    "Seat at (−10, 20).",
  );
  // An older link's settings have no seat: a flat back.
  const physical = {
    version: 1,
    open: true,
    treatment: "raised",
    diameter: 100,
    line: 2,
    floor: 1.6,
    relief: 1.2,
    rim: "frame",
    profile: profileValues(defaultProfiles[0]),
  };
  const study = presetStudy(0);
  await page.goto(
    `/#s=${await writeStudyLink("2d", { ...study, physical } as never)}`,
  );
  await expect(field(relief(page), "Back")).toHaveValue("flat");
  await prepared(relief(page));
  await expect(
    relief(page).getByRole("region", { name: "Hidden keyhole" }),
  ).toHaveCount(0);
  // A damaged seat is refused by its field.
  await page.goto(
    `/#s=${await writeStudyLink("2d", { ...study, physical: { ...physical, mount: { ...defaultMount(), fit: -1 } } } as never)}`,
  );
  await expect(page.getByText(/physical\.mount\.fit/)).toBeVisible();
  await expect(relief(page)).toHaveCount(0);
});

test("every field the engine refuses has a label in the workshop", () => {
  // physical/keyhole.go's and planar.go's refusals of a seat, by field.
  for (const f of [
    "mount",
    "mount.kind",
    "mount.seat",
    "mount.turn",
    "mount.thicken",
    "mount.travel",
    "mount.entry",
    "mount.throat",
    "mount.chamber",
    "mount.lip",
    "mount.depth",
    "mount.skin",
    "mount.sag",
    "mount.fastener.head",
    "mount.fastener.headHeight",
    "mount.fastener.shank",
    "mount.fastener.standoff",
    "mount.fastener.name",
  ])
    expect(mountLabels[f], f).toBeTruthy();
});

test("the seat's dimensions follow the fastener and fit up to whole layers, entered ones win, and a refusal reaches the control that sized it", () => {
  const layers = { firstLayer: 0.2, layerHeight: 0.2 };
  // A #8 pan head: its lip, head, window and sag reach 6.1 mm, so the roof
  // rises to the 6.2 mm layer boundary.
  const pan8 = defaultMount(fasteners[1]);
  expect(mountDimensions(pan8, layers)).toEqual({
    entry: 8.9,
    throat: 5.2,
    chamber: 9.9,
    depth: 4.2,
  });
  expect(mountBacking(pan8, layers)).toBe(7.8);
  // Another profile's layers: 5.6 mm rises to 0.25 + 36 × 0.15.
  expect(
    mountDimensions(defaultMount(), { firstLayer: 0.25, layerHeight: 0.15 })
      .depth,
  ).toBe(3.65);
  expect(mountDimensions({ ...pan8, entry: 10, depth: 3 }, layers)).toEqual({
    entry: 10,
    throat: 5.2,
    chamber: 9.9,
    depth: 3,
  });
  // The request: no turn upright, no standoff for the window's middle.
  const f = pan8.fastener;
  expect(
    mountOf(
      { ...pan8, thicken: true, turn: 0, fastener: { ...f, standoff: 0 } },
      layers,
    ),
  ).toEqual({
    kind: "keyhole",
    thicken: true,
    travel: 10,
    entry: 8.9,
    throat: 5.2,
    chamber: 9.9,
    depth: 4.2,
    lip: 2,
    skin: 1.6,
    sag: 0.2,
    fastener: f,
  });
  // Domains the workshop alone holds.
  const m = defaultMount();
  for (const [draft, field] of [
    [{ ...m, fit: 0 }, "mount.fit"],
    [{ ...m, window: -0.1 }, "mount.window"],
    [{ ...m, sag: -0.1 }, "mount.sag"],
    [{ ...m, turn: NaN }, "mount.turn"],
    [{ ...m, travel: NaN }, "mount.travel"],
    [{ ...m, fastener: { ...m.fastener, shank: 6.6 } }, "mount.fastener.head"],
  ] as const)
    expect(mountProblem(draft)?.field).toBe(field);
  expect(mountProblem(m)).toBeUndefined();
  // Go's refusal of a derived dimension belongs to the fit or window.
  for (const k of ["entry", "throat", "chamber"]) {
    expect(mountField(`mount.${k}`, m)).toBe("mount.fit");
    expect(mountField(`mount.${k}`, { ...m, [k]: 8 })).toBe(`mount.${k}`);
  }
  expect(mountField("mount.depth", m)).toBe("mount.window");
  expect(mountField("mount.depth", { ...m, depth: 3 })).toBe("mount.depth");
  expect(mountField("mount.lip", m)).toBe("mount.lip");
  expect(mountField("mount.chamber", undefined)).toBe("mount.chamber");
});

// A pre-colored relief takes the seat too (#759): its file for Bambu
// Studio cuts the portable solid's seat into the Floor part, grown to the
// backing, and every level stands on it. The parts are
// physical/backing_test.go's.
test("a stepped relief with filaments of its own hangs from the same seat in its file for Bambu Studio", async ({
  page,
}) => {
  test.setTimeout(300_000);
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  await gallery
    .locator(`[data-escape-example][data-example-title="Douady's rabbit"]`)
    .click();
  await gallery.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Make physical…" }).click();
  const d = relief(page);
  await prepared(d);
  await field(d, "Field").selectOption("smooth");
  await field(d, "Samples across").selectOption("1280");
  await d.getByRole("checkbox", { name: "Step the levels" }).check();
  await d.getByRole("checkbox", { name: "Assign filaments" }).check();
  await field(d, "Back").selectOption("keyhole");
  await field(d, "Thicken the back").check();
  await prepare(d);
  await prepared(d);
  await expect(d.locator(".lace-workshop-verdict")).not.toContainText("Not");
  await expect(
    d
      .getByRole("region", { name: "Hidden keyhole" })
      .locator("li[data-ok=false]"),
  ).toHaveCount(0);
  const hang = await d.getByTestId("keyhole-hang").textContent();
  const download = page.waitForEvent("download");
  await d.getByRole("button", { name: /^Save for Bambu Studio/ }).click();
  const file = await readFile((await (await download).path())!);
  const model = readModel(file);
  expect(model.settings.mount).toMatchObject({
    kind: "keyhole",
    thicken: true,
  });
  expect(model.settings.design.floor).toBe(1.6);
  // The Floor part: from the bed to the grown back, 7.2 mm.
  const xml = unzip(file).get("3D/3dmodel.model")!.toString("utf8");
  const floor = xml.match(
    /<object id="\d+" type="model" name="Floor">[\s\S]*?<\/object>/,
  )![0];
  const zs = [
    ...floor.matchAll(/<vertex x="[^"]+" y="[^"]+" z="([^"]+)"/g),
  ].map((m) => Number(m[1]));
  expect(Math.min(...zs)).toBe(0);
  expect(Math.max(...zs)).toBeCloseTo(7.2, 9);
  // The seat's own heights: the lip's top and the chamber's roof.
  expect(zs).toContain(2);
  expect(zs.some((z) => Math.abs(z - 5.6) < 1e-9)).toBe(true);
  // The seat shown is the one the file holds: preparing again changes
  // nothing.
  await prepare(d);
  await prepared(d);
  expect(await d.getByTestId("keyhole-hang").textContent()).toBe(hang);
});

test("two seats share the weight level, show either seat from behind, and the wall guide puts their fasteners where they hang", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const d = await open(page);
  await field(d, "Diameter (mm)").fill("200");
  await field(d, "Back").selectOption("keyhole");
  await field(d, "Thicken the back").check();
  // One seat has no spread; two offer it, empty for half the diameter.
  await expect(field(d, "Spread (mm)")).toHaveCount(0);
  await field(d, "Seats").selectOption("2");
  await expect(field(d, "Spread (mm)")).toHaveValue("");
  await prepare(d);
  await prepared(d);
  const report = d.getByRole("region", { name: "Hidden keyhole" });
  await expect(d.getByTestId("keyhole-hang")).toContainText(
    "Two seats centered at (",
  );
  await expect(d.getByTestId("keyhole-hang")).toContainText(
    ", suggested. It hangs from both fasteners as turned",
  );
  await expect(d.getByTestId("keyhole-pair")).toContainText(
    "Fasteners 100 mm apart, level, suggested; from 10.6 mm to",
  );
  await expect(d.getByTestId("keyhole-pair")).toContainText(
    "the left carries 50%, the right 50%.",
  );
  await expect(report.locator("li[data-ok=false]")).toHaveCount(0);
  await expect(d.locator(".lace-workshop-verdict")).not.toContainText("Not");
  // From behind, both chambers on the whole back; the close view and the
  // cutaway follow the seat chosen.
  const seats = d.getByRole("group", { name: "Seat shown" });
  await expect(seats.getByRole("button", { name: "Left" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const whole = d.getByRole("img", {
    name: "The plaque's back, seen from behind",
  });
  await expect(whole.locator("g")).toHaveCount(2);
  const plaqueAt = () => whole.locator("circle").getAttribute("cx");
  const left = await plaqueAt();
  await seats.getByRole("button", { name: "Right" }).click();
  await expect(seats.getByRole("button", { name: "Right" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // Seen from behind, the right seat lies on the left, so the plaque's
  // center lies to its right: 100 mm further right than about the left.
  expect(Number(await plaqueAt()) - Number(left)).toBeCloseTo(100, 6);
  await shot(page, "pair-back");
  // Entered: a spread and a center, prepared; too narrow a spread is
  // refused under its field, naming the least.
  await d.getByText("Seat position and dimensions").click();
  await field(d, "Seat x (mm)").fill("0");
  await field(d, "Seat y (mm)").fill("40");
  await field(d, "Spread (mm)").fill("8");
  await prepare(d);
  await expect(errorOf(d, "Spread (mm)")).toContainText(
    "more than 8.6 mm, the chamber's width",
    { timeout: 60_000 },
  );
  await field(d, "Spread (mm)").fill("120");
  await prepare(d);
  await prepared(d);
  await expect(d.getByTestId("keyhole-pair")).toContainText(
    "Fasteners 120 mm apart, level;",
  );
  // The guide on one full-size page: the fasteners 120 mm apart, level,
  // and the plaque's center 40.5 mm below their middle (the seats' 40 and
  // the shank's 0.5 mm rest at the throat's end), measured in the file.
  await field(d, "Wall guide paper").selectOption("full");
  const [guide] = await Promise.all([
    page.waitForEvent("download"),
    d.getByRole("button", { name: "Save wall guide (PDF) ↓" }).click(),
  ]);
  expect(guide.suggestedFilename()).toMatch(/-wall-guide-full\.pdf$/);
  if (process.env.KEYHOLE_SHOTS)
    await guide.saveAs(`${process.env.KEYHOLE_SHOTS}/wall-guide-full.pdf`);
  const pdf = readPdf(await readFile((await guide.path())!));
  expect(pdf.sheets).toHaveLength(1);
  const sheet = pdf.sheets[0];
  expect(sheet.images).toBe(1);
  const shanks = sheet.marks
    .filter((m) => m.tag === "Fastener" && m.points.length === 5)
    .map((m) => ({
      at: middle(m.points),
      w: middle(m.points)[0] - Math.min(...m.points.map((p) => p[0])),
    }))
    .filter((c) => Math.abs(c.w - 1.75) < 1e-3)
    .map((c) => c.at);
  expect(shanks).toHaveLength(2);
  expect(Math.abs(shanks[1][0] - shanks[0][0] - 120)).toBeLessThan(1e-3);
  expect(Math.abs(shanks[1][1] - shanks[0][1])).toBeLessThan(1e-3);
  const plaque = middle(sheet.marks.find((m) => m.tag === "Outline")!.points);
  expect(Math.abs(plaque[0] - (shanks[0][0] + shanks[1][0]) / 2)).toBeLessThan(
    0.01,
  );
  expect(Math.abs(plaque[1] - shanks[0][1] + 40.5)).toBeLessThan(0.01);
  // The paper is remembered on this device.
  await d.getByRole("button", { name: "Return to study" }).click();
  await page.getByRole("button", { name: "Make physical…" }).click();
  await expect(field(relief(page), "Wall guide paper")).toHaveValue("full");
  // The package's settings keep the pair as entered.
  const back = relief(page);
  await prepared(back);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    back.getByRole("button", { name: /^Save 3MF/ }).click(),
  ]);
  const m = readModel(await readFile((await download.path())!));
  expect(m.settings.mount).toMatchObject({
    seats: 2,
    spread: 120,
    seat: [0, 40],
  });
  // One seat again: no spread, one seat in the report.
  await field(back, "Seats").selectOption("1");
  await expect(field(back, "Spread (mm)")).toHaveCount(0);
  await prepare(back);
  await prepared(back);
  await expect(back.getByTestId("keyhole-hang")).toContainText(
    "Seat at (0, 40).",
  );
  await expect(back.getByTestId("keyhole-pair")).toHaveCount(0);
});

test("a link keeps two seats and their spread; a damaged count names its field", () => {
  const two = { ...defaultMount(), seats: 2 as const, spread: 90 };
  expect(mountOf(two, profileValues(defaultProfiles[0]))).toMatchObject({
    seats: 2,
    spread: 90,
  });
  // A spread left over from two seats never reaches one seat's request.
  const { seats: _, ...one } = two;
  expect(mountOf(one, profileValues(defaultProfiles[0]))).not.toHaveProperty(
    "spread",
  );
  expect(mountProblem({ ...two, spread: NaN })?.field).toBe("mount.spread");
});

test("a link opens two seats and their spread as saved, and a damaged count names its field", async ({
  page,
}) => {
  const physical = {
    version: 1,
    open: true,
    treatment: "raised",
    diameter: 120,
    line: 2,
    floor: 1.6,
    relief: 1.2,
    rim: "frame",
    profile: profileValues(defaultProfiles[0]),
    mount: { ...defaultMount(), thicken: true, seats: 2, spread: 50 },
  };
  const study = presetStudy(0);
  await page.goto(
    `/#s=${await writeStudyLink("2d", { ...study, physical } as never)}`,
  );
  const d = relief(page);
  await expect(field(d, "Seats")).toHaveValue("2");
  await expect(field(d, "Spread (mm)")).toHaveValue("50");
  await prepared(d);
  await expect(d.getByTestId("keyhole-pair")).toContainText(
    "Fasteners 50 mm apart, level;",
  );
  await page.goto(
    `/#s=${await writeStudyLink("2d", { ...study, physical: { ...physical, mount: { ...physical.mount, seats: 3 } } } as never)}`,
  );
  await expect(page.getByText(/physical\.mount\.seats/)).toBeVisible();
  await expect(relief(page)).toHaveCount(0);
});
