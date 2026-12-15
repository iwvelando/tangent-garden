import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { readModel } from "./threemf";
import { wireStudy } from "./study-link-wire";

// An openwork lace disk's hanging eye (#764; docs/usage.md, Make a lace
// physical): the Eye control beside Back, a tab grown above the lace and a
// hole in a widened frame, through the real worker; the report, the joint
// and hanging line in the legend, the saved 3MF, stale results, choosing
// none restoring the plaque byte for byte, refusals under their controls,
// the bowl setting the eye aside, and links. The eye's mathematics are
// physical/eye_test.go's.

const flake = "Seven-armed snowflakes, an ornament to print";
const stars = "Seven-pointed stars receding to the rim";

async function openWorkshop(page: Page, title: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  await gallery
    .locator(`[data-lace-example][data-example-title="${title}"]`)
    .click();
  await gallery.waitFor({ state: "hidden" });
  const d = page.getByRole("dialog", { name: "Hyperbolic lace" });
  await expect(d.locator("#lace-artwork")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await d.getByRole("button", { name: "Make physical…" }).click();
  await expect(d.locator("section.lace-workshop-controls")).toBeVisible();
  return d;
}
// The workshop's own fields: the lace's sidebar has a Shape and a legend
// of its own.
const field = (d: Locator, label: string) =>
  d.locator(".lace-workshop").getByLabel(label, { exact: true });
async function prepare(d: Locator) {
  await d.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await expect(d.locator(".lace-workshop-view")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 120_000 },
  );
}
async function prepared(d: Locator) {
  await prepare(d);
  await expect(d.getByRole("status")).toContainText("Prepared");
}
const errorOf = (d: Locator, label: string) =>
  d
    .locator(".field", { has: d.page().getByLabel(label, { exact: true }) })
    .getByRole("alert");
async function save(page: Page, d: Locator) {
  const download = page.waitForEvent("download");
  await d.getByRole("button", { name: /^Save 3MF/ }).click();
  return readFile((await (await download).path())!);
}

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

test("the snowflake ornament grows a tab eye: reported, marked, saved, stale after an edit, and None restores the plaque byte for byte", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const d = await openWorkshop(page, flake);
  const eye = field(d, "Eye");
  await expect(eye).toHaveValue("none");
  await expect(field(d, "Opening (mm)")).toHaveCount(0);
  await prepared(d);
  const plain = await save(page, d);
  const legend = d.locator(".lace-workshop .garden-legend");
  await expect(legend).not.toContainText("Eye's joint");

  await eye.selectOption("tab");
  await expect(field(d, "Opening (mm)")).toHaveValue("4");
  await expect(field(d, "Around it (mm)")).toHaveValue("");
  await expect(field(d, "Turn (°)")).toHaveValue("0");
  await expect(field(d, "Root (mm)")).toHaveValue("");
  await expect(field(d, "Frame (mm)")).toHaveCount(0);
  await expect(d.getByRole("status")).toContainText("Settings changed");
  await prepared(d);
  const report = d.getByRole("region", { name: "Solid report" });
  await expect(report.locator(".lace-workshop-verdict")).toHaveText(
    "Validated: every required check passes.",
  );
  const eyeChecks = report.getByRole("list", { name: "The eye" });
  await expect(eyeChecks.getByRole("listitem")).toHaveCount(4);
  for (const label of [
    "The eye's opening goes through",
    "Material around the opening",
    "The eye joins the lace",
    "The piece hangs as turned",
  ])
    await expect(
      eyeChecks.getByRole("listitem").filter({ hasText: label }),
    ).toContainText("Passes");
  const outline = d.getByTestId("eye-outline");
  await expect(outline).toContainText("A tab rises 8 mm above the lace:");
  await expect(outline).toContainText("mm as it hangs,");
  await expect(d.getByTestId("eye-opening")).toContainText(
    "The 4 mm opening goes through",
  );
  await expect(d.getByTestId("eye-hang")).toContainText("level as turned");
  await expect(legend).toContainText("Eye's joint");
  await expect(legend).toContainText("Hanging line");

  // The file holds the tab: one body, taller by the eye, its settings
  // naming it.
  const withEye = readModel(await save(page, d));
  const without = readModel(plain);
  expect(withEye.bodies).toBe(1);
  expect(withEye.size[0]).toBeCloseTo(without.size[0], 6);
  expect(withEye.size[1] - without.size[1]).toBeCloseTo(8, 1);
  expect(withEye.size[2]).toBe(without.size[2]);
  expect(withEye.settings.eye).toEqual({ style: "tab", opening: 4 });
  expect(without.settings.eye).toBeUndefined();

  // An edit makes it stale until prepared again.
  await field(d, "Opening (mm)").fill("5");
  await expect(d.getByRole("status")).toContainText("Settings changed");
  await expect(report).toHaveAttribute("data-stale", "true");
  await expect(d.getByRole("region", { name: "Hanging eye" })).toHaveAttribute(
    "data-stale",
    "true",
  );

  // None is the plaque as it was, byte for byte; the eye set aside
  // returns with its edit.
  await eye.selectOption("none");
  await expect(field(d, "Opening (mm)")).toHaveCount(0);
  await prepared(d);
  expect(Buffer.compare(await save(page, d), plain)).toBe(0);
  await expect(legend).not.toContainText("Eye's joint");
  await eye.selectOption("tab");
  await expect(field(d, "Opening (mm)")).toHaveValue("5");
});

test("a hole in the rim widens the frame: refused on a floor and on whole tiles, sized in a link, and set aside by the bowl", async ({
  page,
}) => {
  test.setTimeout(300_000);
  const d = await openWorkshop(page, stars);
  await field(d, "Lines").selectOption("motif");
  // A backed plaque hangs by its back: refused under Eye.
  await field(d, "Eye").selectOption("rim");
  await expect(field(d, "Frame (mm)")).toHaveValue("");
  await expect(field(d, "Root (mm)")).toHaveCount(0);
  await prepare(d);
  await expect(errorOf(d, "Eye")).toContainText(
    "An eye grows from open lace: set the floor to 0",
  );
  // Openwork of whole tiles has no frame to hold the hole.
  await field(d, "Floor (mm)").fill("0");
  await prepare(d);
  await expect(errorOf(d, "Eye")).toContainText(
    "Whole tiles have no frame to hold a hole",
  );
  await field(d, "Rim").selectOption("rim");
  await prepared(d);
  await expect(
    d
      .getByRole("region", { name: "Solid report" })
      .locator(".lace-workshop-verdict"),
  ).toHaveText("Validated: every required check passes.");
  await expect(d.getByTestId("eye-outline")).toContainText(
    "The frame widens from 2 mm to 8 mm to hold the opening",
  );
  await expect(d.getByTestId("eye-outline")).toContainText(
    "the lace keeps its cut.",
  );
  // A frame too narrow for the hole and its material, under its field.
  await field(d, "Frame (mm)").fill("6");
  await prepare(d);
  await expect(errorOf(d, "Frame (mm)")).toContainText("at least 8 mm");
  await field(d, "Frame (mm)").fill("9");
  await field(d, "Turn (°)").fill("15");

  // The bowl keeps its hollow: the eye waits for the disk.
  await field(d, "Shape").selectOption("bowl");
  await expect(field(d, "Eye")).toHaveCount(0);
  await field(d, "Shape").selectOption("disk");
  await expect(field(d, "Eye")).toHaveValue("rim");
  await expect(field(d, "Frame (mm)")).toHaveValue("9");

  const share = d.getByRole("button", { name: "Copy link", exact: true });
  await expect(share).toBeEnabled();
  await share.click();
  await expect
    .poll(() => page.evaluate(() => (window as any).copied))
    .toBeTruthy();
  const link = new URL(await page.evaluate(() => (window as any).copied));
  const lace = wireStudy(link.hash.slice(3)).lace;
  expect(lace.physical.eye).toEqual({
    style: "rim",
    opening: 4,
    band: 9,
    turn: 15,
  });
  // An emptied opening makes no link and names its field.
  await field(d, "Opening (mm)").fill("");
  await expect(share).toBeDisabled();
  await expect(errorOf(d, "Opening (mm)")).toContainText(
    "Enter a length in millimeters.",
  );
  await page.goto("/");
  await page.goto(link.pathname + link.hash);
  const again = page.getByRole("dialog", { name: "Hyperbolic lace" });
  await expect(field(again, "Eye")).toHaveValue("rim");
  await expect(field(again, "Frame (mm)")).toHaveValue("9");
  await expect(field(again, "Turn (°)")).toHaveValue("15");
  await prepared(again);
  await expect(again.getByTestId("eye-outline")).toContainText(
    "from 2 mm to 9 mm",
  );

  // An older link has no eye; a damaged one is refused by its field.
  const { presetStudy } = await import("../web/planar-link");
  const { writeStudyLink } = await import("../web/study-link");
  const { eye: _, ...older } = lace.physical;
  const study = { ...presetStudy(0), lace: { ...lace, physical: older } };
  await page.goto("/");
  await page.goto(`/#s=${await writeStudyLink("2d", study as never)}`);
  await expect(
    field(page.getByRole("dialog", { name: "Hyperbolic lace" }), "Eye"),
  ).toHaveValue("none");
  const damaged = {
    ...study,
    lace: {
      ...lace,
      physical: { ...lace.physical, eye: { style: "tab", opening: -1 } },
    },
  };
  await page.goto("/");
  await page.goto(`/#s=${await writeStudyLink("2d", damaged as never)}`);
  await expect(page.getByText(/lace\.physical\.eye\.opening/)).toBeVisible();
});

test("on an upright phone the eye's fields sit in pairs within the panel", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const d = await openWorkshop(page, flake);
  await field(d, "Eye").selectOption("tab");
  const panel = (await d
    .locator(".lace-workshop > .workspace-panel")
    .boundingBox())!;
  for (const [a, b] of [
    ["Opening (mm)", "Around it (mm)"],
    ["Turn (°)", "Root (mm)"],
  ]) {
    const left = (await field(d, a).boundingBox())!;
    const right = (await field(d, b).boundingBox())!;
    expect(Math.abs(left.y - right.y)).toBeLessThan(1);
    expect(right.x).toBeGreaterThan(left.x + left.width);
    expect(left.x).toBeGreaterThanOrEqual(panel.x - 1);
    expect(right.x + right.width).toBeLessThanOrEqual(
      panel.x + panel.width + 1,
    );
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});
