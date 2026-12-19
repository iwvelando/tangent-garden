import { test, expect } from "@playwright/test";
import { choosePreset } from "./helpers";
import { errorsStayUnderTheirFields, field, phi } from "./scalar-field-helpers";

// Scalar fields of the 4D notebook, its journeys and the section workshop.
// The parser's contract is in tests/scalar-field-helpers.ts.

test("tesseract parameters accept constants, reject variables, and discard stale edits", async ({
  page,
}) => {
  await page.goto("/?study=4d");
  const stage = page.locator(".tesseract-stage");
  const settle = () => expect(stage).toHaveAttribute("aria-busy", "false");
  await settle();
  for (const name of ["xy", "xz", "yz", "xw", "yw", "zw"]) {
    await page
      .getByRole("textbox", { name: `${name} angle`, exact: true })
      .fill("pi/4");
  }
  await page
    .getByRole("textbox", { name: "4D eye distance", exact: true })
    .fill("2*e");
  await settle();
  let q = JSON.parse((await stage.getAttribute("data-config"))!);
  expect(q.angles).toEqual(Array(6).fill(Math.PI / 4));
  expect(q.distance).toBe(2 * Math.E);
  await page
    .getByRole("combobox", { name: "View of the tesseract" })
    .selectOption("stereo");
  await page
    .getByRole("textbox", { name: "Projection window radius" })
    .fill("2*phi");
  await settle();
  q = JSON.parse((await stage.getAttribute("data-config"))!);
  expect(q.clip).toBe(2 * phi);
  await page
    .getByRole("combobox", { name: "View of the tesseract" })
    .selectOption("section");
  await page.getByRole("textbox", { name: "Slice offset h" }).fill("1/phi");
  await page.getByRole("textbox", { name: "Section spread" }).fill("pi");
  await settle();
  q = JSON.parse((await stage.getAttribute("data-config"))!);
  expect(q.slice).toBe(1 / phi);
  expect(q.spread).toBe(Math.PI);
  for (const bad of ["t", "x", "a", "1/0"]) {
    await page.getByRole("textbox", { name: "Slice offset h" }).fill(bad);
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Export image" }),
    ).toBeDisabled();
  }
  await page.getByRole("textbox", { name: "Slice offset h" }).fill("pi/8");
  await choosePreset(page, { label: "A cube beyond a cube" });
  await settle();
  q = JSON.parse((await stage.getAttribute("data-config"))!);
  expect(q.slice).toBe(0);
  expect(q.angles).toEqual([0, 0, 0, 0, 0, 0]);
});

test("square-root journey fields share scalar parsing, preserve overlapping edits and discard replaced evaluations", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage;
    (window as any).pendingRootScalars = 0;
    Worker.prototype.postMessage = function (q: any, ...rest: any[]) {
      if (q.action !== "scalars") return send.call(this, q, ...rest);
      (window as any).pendingRootScalars++;
      const finished = ({ data }: MessageEvent) => {
        if (data.id !== q.id) return;
        (window as any).pendingRootScalars--;
        this.removeEventListener("message", finished);
      };
      this.addEventListener("message", finished);
      setTimeout(() => send.call(this, q, ...rest), 250);
    };
  });
  await page.goto("/?study=4d");
  const stage = page.locator(".tesseract-stage");
  const settle = () => expect(stage).toHaveAttribute("aria-busy", "false");
  const config = async () =>
    JSON.parse((await stage.getAttribute("data-config"))!);
  await settle();
  await choosePreset(page, { label: "The second time around" });
  await settle();
  await page.getByText("Journey endpoints", { exact: true }).click();
  for (const [name, text, key, value] of [
    ["Radius r", "phi", "radius", phi],
    ["Center offset", "phi/2", "offset", phi / 2],
    ["Center direction", "-pi/3", "direction", -Math.PI / 3],
    ["Trace start", "pi/4", "from", Math.PI / 4],
    ["Trace end", "3*pi", "to", 3 * Math.PI],
  ] as const) {
    const input = field(page, name);
    await input.fill(text);
    await settle();
    expect((await config()).root[key]).toBe(value);
    for (const bad of ["t", "x", "a", "1/0"]) {
      await input.fill(bad);
      await expect(page.getByRole("alert")).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Export image" }),
      ).toBeDisabled();
    }
    await input.fill(text);
    await settle();
  }
  await field(page, "Radius r").fill("sqrt(2)");
  await field(page, "Trace start").fill("pi/3");
  await page.getByRole("spinbutton", { name: "Path intervals" }).fill("129");
  await settle();
  expect((await config()).root).toEqual({
    radius: Math.SQRT2,
    offset: phi / 2,
    direction: -Math.PI / 3,
    sheet: "plus",
    from: Math.PI / 3,
    to: 3 * Math.PI,
  });
  const drawn = JSON.parse(
    (await page.locator("#tesseract-orthographic > desc").textContent())!,
  ).root;
  expect(drawn.parameter).toBe(Math.PI / 3);
  // R = max |z| = r(1 + k) frames the norm, √(R² + R).
  const far = Math.SQRT2 * (1 + phi / 2);
  expect(drawn.normBound).toBeCloseTo(Math.sqrt(far * far + far), 12);
  expect(drawn.intervals).toBe(129);

  await field(page, "Radius r").fill("e");
  await expect
    .poll(() => page.evaluate(() => (window as any).pendingRootScalars))
    .toBeGreaterThan(0);
  await choosePreset(page, { label: "The second time around" });
  await expect
    .poll(() => page.evaluate(() => (window as any).pendingRootScalars))
    .toBe(0);
  await settle();
  expect((await config()).root).toEqual({
    radius: 1.6,
    sheet: "plus",
    from: 0,
    to: 4 * Math.PI,
  });
});

test("curved 4D radii share scalar parsing and invalidate superseded definitions", async ({
  page,
}) => {
  await page.goto("/?study=4d");
  const stage = page.locator(".tesseract-stage");
  const settle = () => expect(stage).toHaveAttribute("aria-busy", "false");
  await settle();
  await choosePreset(page, { label: "A ring in passing" });
  await page
    .getByRole("textbox", { name: "Core radius R", exact: true })
    .fill("phi");
  await page
    .getByRole("textbox", { name: "Tube radius r", exact: true })
    .fill("pi/8");
  await page
    .getByRole("textbox", { name: "Slice offset h", exact: true })
    .fill("1/e");
  await page
    .getByRole("textbox", { name: "Section spread", exact: true })
    .fill("phi/4");
  await settle();
  let q = JSON.parse((await stage.getAttribute("data-config"))!);
  expect(q.radius).toBe(phi);
  expect(q.tube).toBe(Math.PI / 8);
  expect(q.slice).toBe(1 / Math.E);
  expect(q.spread).toBe(phi / 4);
  for (const name of ["Core radius R", "Tube radius r"]) {
    for (const bad of ["t", "x", "a", "1/0"]) {
      await page.getByRole("textbox", { name, exact: true }).fill(bad);
      await expect(page.getByRole("alert")).toBeVisible();
    }
    await page
      .getByRole("textbox", { name, exact: true })
      .fill(name === "Core radius R" ? "phi" : "pi/8");
  }
  await page
    .getByRole("textbox", { name: "Core radius R", exact: true })
    .fill("e");
  await choosePreset(page, { label: "A sphere in passing" });
  await page
    .getByRole("textbox", { name: "4-ball radius R", exact: true })
    .fill("2*phi");
  await settle();
  q = JSON.parse((await stage.getAttribute("data-config"))!);
  expect(q.object).toBe("ball");
  expect(q.radius).toBe(2 * phi);
  await page
    .getByRole("textbox", { name: "4-ball radius R", exact: true })
    .fill("a");
  await expect(page.getByRole("alert")).toBeVisible();
  await choosePreset(page, { label: "A sphere in passing" });
  await settle();
  expect(JSON.parse((await stage.getAttribute("data-config"))!).radius).toBe(2);
});

test("every localized lift geometric field accepts constants and rejects variables", async ({
  page,
}) => {
  await page.goto("/?study=4d");
  const stage = page.locator(".tesseract-stage");
  const settle = () => expect(stage).toHaveAttribute("aria-busy", "false");
  await settle();
  await choosePreset(page, { label: "The missing middle" });
  await settle();
  await page
    .getByRole("combobox", { name: "View operation", exact: true })
    .selectOption("lifted");
  await settle();
  await page.getByText("Lift motion endpoints", { exact: true }).click();
  const fields: [string, string, string, number?][] = [
    ["Lift center x", "phi", "center", 0],
    ["Lift center y", "-1/e", "center", 1],
    ["Lift center z", "pi/8", "center", 2],
    ["Lift support radius L", "pi/2", "support"],
    ["Lift height A", "1/e", "height"],
    ["Presentation xw angle", "pi/6", "angle"],
    ["Drift start x", "-pi", "from", 0],
    ["Drift start y", "1/e", "from", 1],
    ["Drift start z", "phi/4", "from", 2],
    ["Drift end x", "pi", "to", 0],
    ["Drift end y", "-1/e", "to", 1],
    ["Drift end z", "-phi/4", "to", 2],
    ["Support start", "1/e", "radiusFrom"],
    ["Support end", "phi", "radiusTo"],
  ];
  const expected = [
    phi,
    -1 / Math.E,
    Math.PI / 8,
    Math.PI / 2,
    1 / Math.E,
    Math.PI / 6,
    -Math.PI,
    1 / Math.E,
    phi / 4,
    Math.PI,
    -1 / Math.E,
    -phi / 4,
    1 / Math.E,
    phi,
  ];
  for (const [i, [name, expression, key, index]] of fields.entries()) {
    const input = page.getByRole("textbox", { name, exact: true });
    await input.fill(expression);
    await settle();
    const l = JSON.parse((await stage.getAttribute("data-config"))!).lift;
    expect(index === undefined ? l[key] : l[key][index]).toBe(expected[i]);
    for (const bad of ["t", "x", "a", "1/0"]) {
      await input.fill(bad);
      await expect(page.getByRole("alert")).toBeVisible();
    }
    await input.fill(expression);
    await settle();
  }
  await page
    .getByRole("textbox", { name: "Lift height A", exact: true })
    .fill("pi");
  await choosePreset(page, { label: "The missing middle" });
  await settle();
  expect(
    JSON.parse((await stage.getAttribute("data-config"))!).lift.height,
  ).toBe(0.32);
});

test("every shell bypass geometric field shares scalar parsing and supersedes stale edits", async ({
  page,
}) => {
  await page.goto("/?study=4d");
  const stage = page.locator(".tesseract-stage");
  const settle = () => expect(stage).toHaveAttribute("aria-busy", "false");
  await settle();
  await choosePreset(page, { label: "Beside the wall" });
  await settle();
  const fields: [string, string, string, number, number?][] = [
    ["Inner radius a", "1/phi", "inner", 1 / phi],
    ["Outer radius b", "phi", "outer", phi],
    ["Fourth-coordinate extent ε", "1/e", "extent", 1 / Math.E],
    ["Route height H", "pi", "height", Math.PI],
    ["Outside point x", "pi", "outside", Math.PI, 0],
    ["Outside point y", "phi", "outside", phi, 1],
    ["Outside point z", "e", "outside", Math.E, 2],
    ["Route position s", "1/phi", "position", 1 / phi],
    ["First comparison w", "pi", "w1", Math.PI],
    ["Second comparison w", "-e", "w2", -Math.E],
  ];
  for (const [name, expression, key, value, index] of fields) {
    const input = page.getByRole("textbox", { name, exact: true });
    await input.fill(expression);
    await settle();
    const q = JSON.parse((await stage.getAttribute("data-config"))!).bypass;
    expect(index === undefined ? q[key] : q[key][index]).toBe(value);
    for (const bad of ["t", "x", "a", "1/0"]) {
      await input.fill(bad);
      await expect(page.getByRole("alert")).toBeVisible();
    }
    await input.fill(expression);
    await settle();
  }
  await page
    .getByRole("textbox", { name: "Route height H", exact: true })
    .fill("phi");
  await choosePreset(page, { label: "Beside the wall" });
  await settle();
  expect(
    JSON.parse((await stage.getAttribute("data-config"))!).bypass.height,
  ).toBe(1.2);
});

test("every spherical weave geometric field shares scalar parsing and supersedes stale edits", async ({
  page,
}) => {
  await page.goto("/?study=4d");
  const stage = page.locator(".tesseract-stage");
  const settle = () => expect(stage).toHaveAttribute("aria-busy", "false");
  await settle();
  await choosePreset(page, { label: "Tori between two circles" });
  await settle();
  await page.getByText("Latitude motion endpoints", { exact: true }).click();
  const config = async () =>
    JSON.parse((await stage.getAttribute("data-config"))!);
  const fields: [string, string, (c: any) => number, number][] = [
    [
      "Central latitude α",
      "pi/4 + 1/e/10",
      (c) => c.weave.alpha,
      Math.PI / 4 + 1 / Math.E / 10,
    ],
    ["Latitude spread", "1/phi", (c) => c.weave.spread, 1 / phi],
    ["Latitude start", "pi/6", (c) => c.weave.alphaFrom, Math.PI / 6],
    ["Latitude end", "pi/3", (c) => c.weave.alphaTo, Math.PI / 3],
    ["Projection window radius", "e", (c) => c.clip, Math.E],
    ["xw angle", "pi/5", (c) => c.angles[3], Math.PI / 5],
  ];
  for (const [name, expression, read, value] of fields) {
    const input = page.getByRole("textbox", { name, exact: true });
    await input.fill(expression);
    await settle();
    expect(read(await config())).toBe(value);
    for (const bad of ["t", "x", "a", "1/0"]) {
      await input.fill(bad);
      await expect(page.getByRole("alert")).toBeVisible();
    }
    await input.fill(expression);
    await settle();
  }
  await page
    .getByRole("textbox", { name: "Central latitude α", exact: true })
    .fill("pi/3");
  await choosePreset(page, { label: "Tori between two circles" });
  await settle();
  expect((await config()).weave.alpha).toBe(Math.PI / 4);
});

test("flower geometry fields share scalar parsing and preserve overlapping edits", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (q: any, ...rest: any[]) {
      if (q.action === "scalars")
        setTimeout(() => send.call(this, q, ...rest), 200);
      else return send.call(this, q, ...rest);
    };
  });
  await page.goto("/?study=4d");
  const stage = page.locator(".tesseract-stage");
  const settle = () => expect(stage).toHaveAttribute("aria-busy", "false");
  await settle();
  await choosePreset(page, { label: "A flower below, a bouquet above" });
  await settle();
  for (const [name, text, value, key] of [
    ["Central latitude α", "pi/4", Math.PI / 4, "alpha"],
    ["Flower amplitude A", "1/phi/2", 1 / phi / 2, "amplitude"],
  ] as const) {
    await field(page, name).fill(text);
    await settle();
    expect(
      JSON.parse((await stage.getAttribute("data-config"))!).weave[key],
    ).toBe(value);
    for (const bad of ["t", "x", "a", "1/0"]) {
      await field(page, name).fill(bad);
      await expect(page.getByRole("alert")).toBeVisible();
    }
    await field(page, name).fill(text);
    await settle();
  }
  await field(page, "Central latitude α").fill("pi/3");
  await field(page, "Flower amplitude A").fill("pi/12");
  await page.getByRole("spinbutton", { name: "Petals", exact: true }).fill("7");
  await settle();
  expect(
    JSON.parse((await stage.getAttribute("data-config"))!).weave,
  ).toMatchObject({ alpha: Math.PI / 3, amplitude: Math.PI / 12, petals: 7 });
  await field(page, "Flower amplitude A").fill("pi/9");
  await choosePreset(page, { label: "A circle over every point" });
  await settle();
  expect(
    JSON.parse((await stage.getAttribute("data-config"))!).weave.path,
  ).toBeUndefined();
});

test("a carried point's starting phase shares scalar parsing, and an example drops its pending entry", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (q: any, ...rest: any[]) {
      if (q.action === "scalars")
        setTimeout(() => send.call(this, q, ...rest), 200);
      else return send.call(this, q, ...rest);
    };
  });
  await page.goto("/?study=4d");
  const stage = page.locator(".tesseract-stage");
  const settle = () => expect(stage).toHaveAttribute("aria-busy", "false");
  const weave = async () =>
    JSON.parse((await stage.getAttribute("data-config"))!).weave;
  await settle();
  await choosePreset(page, { label: "Eight laps, one turn of phase" });
  await settle();
  await field(page, "Starting phase φ₀").fill("-pi/phi");
  await settle();
  expect((await weave()).phase).toBe(-Math.PI / phi);
  for (const bad of ["t", "x", "a", "1/0"]) {
    await field(page, "Starting phase φ₀").fill(bad);
    await expect(page.getByRole("alert")).toBeVisible();
  }
  await field(page, "Starting phase φ₀").fill("e");
  await choosePreset(page, { label: "Eight laps, one turn of phase" });
  await settle();
  await page.waitForTimeout(400);
  expect((await weave()).phase).toBe(Math.PI);
});

test("a Hopf neighborhood's width shares scalar parsing, and an example drops its pending entry", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (q: any, ...rest: any[]) {
      if (q.action === "scalars")
        setTimeout(() => send.call(this, q, ...rest), 200);
      else return send.call(this, q, ...rest);
    };
  });
  await page.goto("/?study=4d");
  const stage = page.locator(".tesseract-stage");
  const settle = () => expect(stage).toHaveAttribute("aria-busy", "false");
  const weave = async () =>
    JSON.parse((await stage.getAttribute("data-config"))!).weave;
  await settle();
  await choosePreset(page, { label: "A short stretch, an opening fan" });
  await settle();
  await field(page, "Neighborhood width").fill("1/phi/4");
  await settle();
  expect((await weave()).width).toBe(1 / phi / 4);
  for (const bad of ["t", "x", "a", "1/0"]) {
    await field(page, "Neighborhood width").fill(bad);
    await expect(page.getByRole("alert")).toBeVisible();
  }
  await field(page, "Neighborhood width").fill("pi/30");
  await choosePreset(page, { label: "A short stretch, an opening fan" });
  await settle();
  await page.waitForTimeout(400);
  expect((await weave()).width).toBe(0.12);
});

test("the section workshop's lengths share scalar parsing and preserve overlapping edits", async ({
  page,
}) => {
  test.setTimeout(150_000);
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
  await page.goto("/?study=4d");
  await choosePreset(page, { label: "A crystal meeting its own dual" });
  await page
    .locator(".app:visible")
    .getByRole("button", { name: "Make physical…" })
    .click();
  const w = page.getByRole("dialog", { name: "A true section" });
  const input = (label: string) => w.getByLabel(label, { exact: true });
  const prepare = w.getByRole("button", { name: /^Prepare (solid|again)$/ });
  const share = w.getByRole("button", { name: "Copy link", exact: true });
  await expect(w.locator(".paths-verdict")).toBeVisible({ timeout: 60_000 });
  await w.getByRole("checkbox", { name: "Stand on a disk base" }).check();
  await w.getByText("Minimums the checks use", { exact: true }).click();
  await w.getByText("Printer bed", { exact: true }).click();
  // Each length accepts constants and refuses variables, under its field.
  for (const [label, text] of [
    ["Size (mm)", "25*pi"],
    ["Base thickness (mm)", "e"],
    ["Sink into the base (mm)", "phi"],
    ["Base margin (mm)", "sqrt(10)"],
    ["Minimum wall (mm)", "phi"],
    ["Finest wall (mm)", "2*0.42"],
    ["Bed width (mm)", "256"],
    ["Bed depth (mm)", "2^8"],
    ["Build height (mm)", "250"],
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
  await input("Size (mm)").fill("24*pi");
  await input("Sink into the base (mm)").fill("1.25");
  await input("Minimum wall (mm)").fill("1.25");
  await expect(prepare).toBeEnabled();
  await share.click();
  await expect
    .poll(() => page.evaluate(() => (window as any).copied))
    .toBeTruthy();
  const link: string = await page.evaluate(() => (window as any).copied);
  const { wireStudy } = await import("./study-link-wire");
  const physical = wireStudy(new URL(link).hash.slice(3)).sectionPhysical;
  expect(physical).toMatchObject({
    size: 24 * Math.PI,
    base: {
      kind: "disk",
      thickness: Math.E,
      sink: 1.25,
      margin: Math.sqrt(10),
    },
    profile: {
      wall: 1.25,
      xyDetail: 0.84,
      envelope: [256, 256, 250],
    },
  });
  // The edits prepare a validated solid.
  await prepare.click();
  await expect(w.locator(".paths-verdict")).toHaveText(
    "Validated: every required check passes.",
    { timeout: 60_000 },
  );
});

test("a quaternion slice's c, window and level take constants and refuse variables", async ({
  page,
}) => {
  await page.goto("/?study=4d");
  const stage = page.locator(".tesseract-stage");
  const settle = () =>
    expect(stage).toHaveAttribute("aria-busy", "false", { timeout: 60_000 });
  await settle();
  await choosePreset(page, { label: "A cardioid's Julia body" });
  await settle();
  const field = (name: string) =>
    page.getByRole("textbox", { name, exact: true });
  await field("Parameter c 1").fill("-1/e");
  await field("Parameter c j").fill("1/(2*phi)");
  await field("Window half-width").fill("phi");
  await field("Shell level N").fill("4*e");
  await settle();
  const q = JSON.parse((await stage.getAttribute("data-config"))!).quaternion;
  expect(q.c).toEqual([-1 / Math.E, 0.6, 1 / (2 * phi), 0]);
  expect(q.window).toBe(phi);
  expect(q.level).toBe(4 * Math.E);
  for (const name of ["Parameter c k", "Window half-width", "Shell level N"])
    for (const bad of ["t", "x", "a", "1/0"]) {
      await field(name).fill(bad);
      await expect(page.getByRole("alert")).toBeVisible();
      await field(name).fill(name === "Parameter c k" ? "0" : "phi");
    }
});

// Where a refusal is shown is wiring, not parsing (scalar-fields.spec.ts):
// here the tesseract's paired rotation angles.
for (const width of [1440, 390])
  test(`a refused 4D scalar shows its error under its own field at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/?study=4d");
    await expect(page.locator(".tesseract-stage")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    expect(await errorsStayUnderTheirFields(page, "4D")).toBeGreaterThanOrEqual(
      6,
    );
  });
