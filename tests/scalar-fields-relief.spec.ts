import { test, expect, type Locator } from "@playwright/test";
import { choosePreset } from "./helpers";

// Scalar fields of the relief workshop: the plaque, fractal and climbing
// reliefs and the hidden keyhole.
// The parser's contract is in tests/scalar-field-helpers.ts.

test("the plaque workshop's lengths share scalar parsing, preserve overlapping edits and keep their text across a return", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (value: string) => {
          (window as any).copied = value;
        },
      },
    });
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (q: any, ...rest: any[]) {
      if (q.action !== "scalars") return send.call(this, q, ...rest);
      setTimeout(() => send.call(this, q, ...rest), 250);
    };
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page.locator('[data-lace-example="0"]').click();
  const d = page.getByRole("dialog", { name: "Hyperbolic lace" });
  await expect(d.locator("#lace-artwork")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await d.getByRole("button", { name: "Make physical…" }).click();
  const w = d.locator("section.lace-workshop-controls");
  const input = (label: string) => w.getByLabel(label, { exact: true });
  const prepare = w.getByRole("button", { name: "Prepare solid" });
  const share = d.getByRole("button", { name: "Copy link", exact: true });
  await w.getByText("Minimums the checks use", { exact: true }).click();
  await w.getByText("Printer bed and slicing", { exact: true }).click();
  await w.getByLabel("Rim", { exact: true }).selectOption("crop");
  await w.getByLabel("Eye", { exact: true }).selectOption("tab");
  // Each length accepts constants and refuses variables, under its field.
  for (const [label, text] of [
    ["Opening (mm)", "2*2"],
    ["Around it (mm)", "phi"],
    ["Turn (°)", "pi"],
    ["Root (mm)", "3^2"],
    ["Diameter (mm)", "40*pi"],
    ["Line width (mm)", "phi"],
    ["Floor (mm)", "e/2"],
    ["Relief (mm)", "sqrt(2)"],
    ["Crop radius (of the disk)", "1/sqrt(2)"],
    ["Grid step (mm)", "1/4"],
    ["Minimum wall (mm)", "phi"],
    ["Minimum raised line (mm)", "phi"],
    ["Minimum gap (mm)", "pi/3"],
    ["Minimum floor (mm)", "1"],
    ["Finest wall (mm)", "2*0.42"],
    ["Finest gap (mm)", "0.4"],
    ["Finest height step (mm)", "0.2"],
    ["Bed width (mm)", "256"],
    ["Bed depth (mm)", "2^8"],
    ["Build height (mm)", "250"],
    ["Nozzle (mm)", "0.4"],
    ["Extrusion width (mm)", "0.42"],
    ["Layer height (mm)", "1/5"],
    ["First layer (mm)", "0.2"],
  ] as const) {
    for (const bad of ["t", "x", "a", "1/0"]) {
      await input(label).fill(bad);
      await expect(
        w
          .locator(".field", { has: page.getByLabel(label, { exact: true }) })
          .locator(".field-error"),
      ).toBeVisible();
      await expect(prepare).toBeDisabled();
      await expect(share).toBeDisabled();
    }
    await input(label).fill(text);
  }
  // Overlapping edits: each resolves into the latest settings.
  await input("Diameter (mm)").fill("30*pi");
  await input("Line width (mm)").fill("2.5");
  await input("Minimum gap (mm)").fill("1.25");
  await expect(prepare).toBeEnabled();
  await share.click();
  await expect(d.getByText("Link copied", { exact: true })).toBeVisible();
  const link: string = await page.evaluate(() => (window as any).copied);
  const { wireStudy } = await import("./study-link-wire");
  const physical = wireStudy(new URL(link).hash.slice(3)).lace.physical;
  const phi = (1 + Math.sqrt(5)) / 2;
  expect(physical).toMatchObject({
    diameter: 30 * Math.PI,
    line: 2.5,
    floor: Math.E / 2,
    relief: Math.SQRT2,
    clip: 1 / Math.sqrt(2),
    grid: 0.25,
    eye: { style: "tab", opening: 4, material: phi, turn: Math.PI, root: 9 },
    profile: {
      wall: phi,
      strut: phi,
      gap: 1.25,
      floor: 1,
      xyDetail: 0.84,
      envelope: [256, 256, 250],
      layerHeight: 0.2,
    },
  });
  // The text typed stays across a return to the lace and back.
  await page.getByRole("button", { name: "Back to the lace" }).click();
  await d.getByRole("button", { name: "Make physical…" }).click();
  await expect(input("Diameter (mm)")).toHaveValue("30*pi");
  await expect(input("Relief (mm)")).toHaveValue("sqrt(2)");
  // Emptied optional lengths are automatic: absent from the settings; a
  // hole in the rim keeps the tab's root aside and takes its own frame.
  await input("Grid step (mm)").fill("");
  await input("Around it (mm)").fill("");
  await w.getByLabel("Eye", { exact: true }).selectOption("rim");
  await input("Frame (mm)").fill("2*5");
  await expect(prepare).toBeEnabled();
  await page.evaluate(() => delete (window as any).copied);
  await share.click();
  await expect
    .poll(() => page.evaluate(() => (window as any).copied))
    .toBeTruthy();
  const again = wireStudy(
    new URL(await page.evaluate(() => (window as any).copied)).hash.slice(3),
  ).lace.physical;
  expect("grid" in again).toBe(false);
  expect(again.eye).toEqual({
    style: "rim",
    opening: 4,
    turn: Math.PI,
    root: 9,
    band: 10,
  });
});

test("a fractal relief's ratio and levels take constants and refuse variables", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const open = async (kind: string, title: string) => {
    await page.goto("/");
    await page
      .getByRole("button", { name: "Browse notebook examples" })
      .click();
    const gallery = page.getByRole("dialog", { name: "Notebook examples" });
    await gallery
      .locator(`[data-${kind}-example][data-example-title="${title}"]`)
      .click();
    await gallery.waitFor({ state: "hidden" });
    await page
      .getByRole("dialog", { name: /Sierpiński|Mandelbrot/ })
      .getByRole("button", { name: "Make physical…" })
      .click();
    return page.getByRole("dialog", { name: "A printable relief" });
  };
  const check = async (w: Locator, label: string, text: string) => {
    const input = w.getByLabel(label, { exact: true });
    const prepare = w.getByRole("button", { name: /^Prepare (solid|again)$/ });
    for (const bad of ["t", "x", "a", "1/0"]) {
      await input.fill(bad);
      await expect(input).toHaveAttribute("aria-invalid", "true");
      await expect(w.getByRole("alert")).toBeVisible();
      await expect(prepare).toBeDisabled();
    }
    await input.fill(text);
    await expect(input).not.toHaveAttribute("aria-invalid", "true");
    await expect(prepare).toBeEnabled();
  };
  let w = await open("recursive", "Triangles made of triangles");
  await check(w, "Ratio", "1/e");
  await w.getByLabel("Generation", { exact: true }).selectOption("2");
  await w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await expect(w.getByTestId("fractal-report")).toContainText(
    `ratio ${(1 / Math.E).toPrecision(4)}`,
    { timeout: 60_000 },
  );
  w = await open("escape", "Douady's rabbit");
  // The first level is the value entered, exactly, tail and all; later
  // levels lose only the arithmetic's tail.
  await check(w, "First level", "0.1+0.2");
  await check(w, "Level step", "1/2^5");
  await w.getByLabel("Levels", { exact: true }).fill("2");
  await w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  const levels = w.getByRole("list", { name: "Contour levels" });
  await expect(levels.locator("li").first()).toHaveAttribute(
    "data-level",
    String(0.1 + 0.2),
    { timeout: 60_000 },
  );
  await expect(levels.locator("li").nth(1)).toHaveAttribute(
    "data-level",
    "0.33125",
  );
});

test("a climbing relief's two rises take constants and refuse variables", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await page.getByRole("button", { name: "Make physical…" }).click();
  const w = page.getByRole("dialog", { name: "A printable relief" });
  await w.getByLabel("Heights", { exact: true }).selectOption("centers");
  const prepare = w.getByRole("button", { name: /^Prepare (solid|again)$/ });
  for (const [label, text] of [
    ["Low rise (mm)", "phi"],
    ["High rise (mm)", "2*pi"],
  ] as const) {
    const input = w.getByLabel(label, { exact: true });
    for (const bad of ["t", "x", "a", "1/0"]) {
      await input.fill(bad);
      await expect(input).toHaveAttribute("aria-invalid", "true");
      await expect(prepare).toBeDisabled();
    }
    await input.fill("");
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(prepare).toBeDisabled();
    await input.fill(text);
    await input.blur();
    await expect(input).not.toHaveAttribute("aria-invalid", "true");
    await expect(prepare).toBeEnabled();
    await expect(input).toHaveValue(text);
  }
  await prepare.click();
  await expect(w.getByRole("region", { name: "Solid report" })).toContainText(
    "the evolute at 7.88319 mm",
    { timeout: 60_000 },
  );
});

test("a field's levels take constants from end to end and refuse variables", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await choosePreset(page, { label: "Where Two Islands Meet" });
  const w = page.getByRole("dialog", { name: "A printable relief" });
  const prepare = w.getByRole("button", { name: /^Prepare (solid|again)$/ });
  await expect(prepare).toBeEnabled({ timeout: 60_000 });
  for (const [label, text] of [
    ["Levels from", "1/pi"],
    ["Levels to", "sqrt(3)"],
    ["Low rise (mm)", "phi"],
    ["High rise (mm)", "4*pi"],
  ] as const) {
    const input = w.getByLabel(label, { exact: true });
    for (const bad of ["t", "x", "a", "1/0", ""]) {
      await input.fill(bad);
      await expect(input).toHaveAttribute("aria-invalid", "true");
      await expect(prepare).toBeDisabled();
    }
    await input.fill(text);
    await input.blur();
    await expect(input).not.toHaveAttribute("aria-invalid", "true");
    await expect(prepare).toBeEnabled();
    await expect(input).toHaveValue(text);
  }
  await prepare.click();
  // Whole layers nearest 1.6 + 4π and 1.6 + φ.
  await expect(w.getByRole("region", { name: "Solid report" })).toContainText(
    "from F = 0.3183 at 14.2 mm to F = 1.732 at 3.2 mm",
    { timeout: 60_000 },
  );
});

test("a rise where lines crowd takes constants and refuses variables, and an emptied full height is automatic", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await page.getByRole("button", { name: "Make physical…" }).click();
  const w = page.getByRole("dialog", { name: "A printable relief" });
  await w.getByLabel("Heights", { exact: true }).selectOption("crowd");
  const prepare = w.getByRole("button", { name: /^Prepare (solid|again)$/ });
  for (const [label, text] of [
    ["High rise (mm)", "2*pi"],
    ["Blur radius (mm)", "phi"],
    ["Full height (× even)", "7/2"],
  ] as const) {
    const input = w.getByLabel(label, { exact: true });
    for (const bad of ["t", "x", "a", "1/0"]) {
      await input.fill(bad);
      await expect(input).toHaveAttribute("aria-invalid", "true");
      await expect(prepare).toBeDisabled();
    }
    await input.fill("");
    // Full height alone may be left out.
    if (label.startsWith("Full")) await expect(prepare).toBeEnabled();
    else await expect(prepare).toBeDisabled();
    await input.fill(text);
    await input.blur();
    await expect(input).not.toHaveAttribute("aria-invalid", "true");
    await expect(prepare).toBeEnabled();
    await expect(input).toHaveValue(text);
  }
  await prepare.click();
  await expect(w.getByRole("region", { name: "Solid report" })).toContainText(
    "to 7.8832 mm",
    { timeout: 60_000 },
  );
  await expect(w.getByTestId("density-readout")).toContainText("3.5× even");
  await expect(w.locator("#relief-artwork")).toHaveAttribute(
    "data-blur",
    String((1 + Math.sqrt(5)) / 2),
  );
});

test("a relief's hidden keyhole takes constants in every length and refuses variables; emptied ones are derived or suggested", async ({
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
  const w = page.getByRole("dialog", { name: "A printable relief" });
  await w.getByLabel("Back", { exact: true }).selectOption("keyhole");
  await w.getByText("Seat position and dimensions", { exact: true }).click();
  const prepare = w.getByRole("button", { name: /^Prepare (solid|again)$/ });
  const share = w.getByRole("button", { name: "Copy link", exact: true });
  for (const [label, text] of [
    ["Head (mm)", "2*3.3"],
    ["Head height (mm)", "12/5"],
    ["Shank (mm)", "7/2"],
    ["Standoff (mm)", "e"],
    ["Fit a side (mm)", "1/2"],
    ["Slide (mm)", "2*5"],
    ["Lip (mm)", "sqrt(4)"],
    ["Residual floor (mm)", "phi"],
    ["Turn on the wall (°)", "pi"],
    ["Seat x (mm)", "-pi"],
    ["Seat y (mm)", "30+pi"],
    ["Entry (mm)", "8"],
    ["Throat (mm)", "9/2"],
    ["Chamber width (mm)", "3^2"],
    ["Chamber depth (mm)", "4"],
    ["Standoff window (mm)", "1"],
    ["Sag allowance (mm)", "1/5"],
  ] as const) {
    const input = w.getByLabel(label, { exact: true });
    for (const bad of ["t", "x", "a", "1/0"]) {
      await input.fill(bad);
      await expect(input).toHaveAttribute("aria-invalid", "true");
      await expect(prepare).toBeDisabled();
      await expect(share).toBeDisabled();
    }
    await input.fill(text);
    await expect(input).not.toHaveAttribute("aria-invalid", "true");
  }
  await expect(prepare).toBeEnabled();
  const copied = async () => {
    await page.evaluate(() => delete (window as any).copied);
    await share.click();
    await expect
      .poll(() => page.evaluate(() => (window as any).copied))
      .toBeTruthy();
    const { wireStudy } = await import("./study-link-wire");
    return wireStudy(
      new URL(await page.evaluate(() => (window as any).copied)).hash.slice(3),
    ).physical.mount;
  };
  const phi = (1 + Math.sqrt(5)) / 2;
  expect(await copied()).toEqual({
    kind: "keyhole",
    fastener: { head: 6.6, headHeight: 2.4, shank: 3.5, standoff: Math.E },
    fit: 0.5,
    travel: 10,
    lip: 2,
    skin: phi,
    window: 1,
    sag: 0.2,
    turn: Math.PI,
    seat: [-Math.PI, 30 + Math.PI],
    entry: 8,
    throat: 4.5,
    chamber: 9,
    depth: 4,
  });
  // Emptied: the seat suggested, the dimensions derived, the standoff the
  // window's middle; half a seat is refused under its empty coordinate.
  for (const label of [
    "Standoff (mm)",
    "Entry (mm)",
    "Throat (mm)",
    "Chamber width (mm)",
    "Chamber depth (mm)",
    "Seat x (mm)",
  ])
    await w.getByLabel(label, { exact: true }).fill("");
  await expect(prepare).toBeDisabled();
  await expect(
    w
      .locator(".field", {
        has: page.getByLabel("Seat x (mm)", { exact: true }),
      })
      .getByRole("alert"),
  ).toContainText("or clear both for the suggested seat");
  await w.getByLabel("Seat y (mm)", { exact: true }).fill("");
  await expect(prepare).toBeEnabled();
  const mount = await copied();
  for (const k of ["seat", "entry", "throat", "chamber", "depth"])
    expect(k in mount, k).toBe(false);
  expect("standoff" in mount.fastener).toBe(false);
});

test("a chase's times take constants from end to end and refuse variables", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await choosePreset(page, { label: "Seven Climb as One" });
  const w = page.getByRole("dialog", { name: "A printable relief" });
  const prepare = w.getByRole("button", { name: /^Prepare (solid|again)$/ });
  await expect(prepare).toBeEnabled({ timeout: 60_000 });
  for (const [label, text] of [
    ["Starts at t", "1/pi"],
    ["Ends at t", "sqrt(3)"],
  ] as const) {
    const input = w.getByLabel(label, { exact: true });
    for (const bad of ["t", "x", "a", "1/0"]) {
      await input.fill(bad);
      await expect(input).toHaveAttribute("aria-invalid", "true");
      await expect(prepare).toBeDisabled();
    }
    // Empty is the chase's own.
    await input.fill("");
    await expect(prepare).toBeEnabled();
    await input.fill(text);
    await input.blur();
    await expect(input).not.toHaveAttribute("aria-invalid", "true");
    await expect(prepare).toBeEnabled();
    await expect(input).toHaveValue(text);
  }
  await prepare.click();
  await expect(w.getByRole("region", { name: "Solid report" })).toContainText(
    "from 2.8 mm at t = 0.3183 to 26.8 mm at t = 1.732",
    { timeout: 60_000 },
  );
});

test("a flow's times and full speed take constants and refuse variables", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await choosePreset(page, { label: "Round a Stone, by Speed" });
  const w = page.getByRole("dialog", { name: "A printable relief" });
  const prepare = w.getByRole("button", { name: /^Prepare (solid|again)$/ });
  await expect(prepare).toBeEnabled({ timeout: 60_000 });
  for (const [label, text] of [
    ["Starts at t", "-1/pi"],
    ["Ends at t", "2*pi"],
    ["Full speed", "sqrt(3)"],
  ] as const) {
    const input = w.getByLabel(label, { exact: true });
    for (const bad of ["t", "x", "a", "1/0"]) {
      await input.fill(bad);
      await expect(input).toHaveAttribute("aria-invalid", "true");
      await expect(prepare).toBeDisabled();
    }
    // Empty is the flow's own.
    await input.fill("");
    await expect(prepare).toBeEnabled();
    await input.fill(text);
    await input.blur();
    await expect(input).not.toHaveAttribute("aria-invalid", "true");
    await expect(prepare).toBeEnabled();
    await expect(input).toHaveValue(text);
  }
  await prepare.click();
  await expect(w.getByRole("region", { name: "Solid report" })).toContainText(
    "from 2.8 mm at rest to 14.8 mm at 1.732.",
    { timeout: 60_000 },
  );
});

test("a map's visits take constants and refuse variables, and an empty full height is automatic", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await choosePreset(page, { label: "Where an Orbit Lingers" });
  const w = page.getByRole("dialog", { name: "A printable relief" });
  const prepare = w.getByRole("button", { name: /^Prepare (solid|again)$/ });
  await expect(prepare).toBeEnabled({ timeout: 60_000 });
  // A count small enough to be quick.
  await w.getByLabel("Visits counted", { exact: true }).fill("300000");
  for (const [label, text] of [
    ["High rise (mm)", "2*pi"],
    ["Blur radius (mm)", "phi+1"],
    ["Contrast (per cell)", "e/2"],
    ["Full height (per cell)", "4*pi"],
  ] as const) {
    const input = w.getByLabel(label, { exact: true });
    for (const bad of ["t", "x", "a", "1/0"]) {
      await input.fill(bad);
      await expect(input).toHaveAttribute("aria-invalid", "true");
      await expect(prepare).toBeDisabled();
    }
    await input.fill(text);
    await input.blur();
    await expect(input).not.toHaveAttribute("aria-invalid", "true");
    await expect(prepare).toBeEnabled();
    await expect(input).toHaveValue(text);
  }
  await prepare.click();
  await expect(w.getByRole("region", { name: "Solid report" })).toContainText(
    "from the floor's top at 1.6 mm to 7.8832 mm",
    { timeout: 60_000 },
  );
  const read = w.getByTestId("visit-readout");
  await expect(read).toContainText("12.6 per cell");
  await expect(read).toContainText("Busiest place");
  await w.getByLabel("Full height (per cell)", { exact: true }).fill("");
  await expect(read).toContainText("the busiest place", { timeout: 30_000 });
});
