import { test, expect, type Page } from "@playwright/test";
import { choosePreset, examplesButton } from "./helpers";
import {
  ready,
  settled,
  definition,
  field,
  phi,
  errorsStayUnderTheirFields,
} from "./scalar-field-helpers";
import { wireStudy } from "./study-link-wire";

// Scalar fields of the 2D notebook and the previews its examples open:
// curve and construction parameters, maps, the loom, three bodies and Newton.
// The parser's contract is in tests/scalar-field-helpers.ts.

test("loom map, exclusion and motion endpoints share Go scalar expressions", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (q: any, ...rest: any[]) {
      if (q.action === "loom" && !q.pointOnly)
        (window as any).loomScalarRequest = q.loom;
      if (q.action === "scalars")
        setTimeout(() => send.call(this, q, ...rest), 200);
      else return send.call(this, q, ...rest);
    };
  });
  await page.goto("/");
  await settled(page);
  await page
    .getByRole("button", { name: "Open complex loom", exact: true })
    .click();
  const d = page.getByRole("dialog", { name: "The complex loom" });
  await expect(d.locator(".loom-panes")).toHaveAttribute("aria-busy", "false");
  await d.getByLabel("Complex map", { exact: true }).selectOption("mobius");
  await d.getByText("Map settings", { exact: true }).click();
  await d
    .getByRole("textbox", { name: "Map parameter", exact: true })
    .fill("phi/10");
  await d
    .getByRole("textbox", { name: "Pole exclusion radius", exact: true })
    .fill("pi/100");
  await expect(d.locator(".loom-panes")).toHaveAttribute("aria-busy", "false");
  expect(
    await page.evaluate(() => (window as any).loomScalarRequest.mapParameter),
  ).toBe(phi / 10);
  expect(
    await page.evaluate(
      () => (window as any).loomScalarRequest.exclusionRadius,
    ),
  ).toBe(Math.PI / 100);
  await d.getByLabel("Motion", { exact: true }).selectOption("map");
  await d
    .getByRole("textbox", { name: "Map motion from", exact: true })
    .fill("1/10");
  await d
    .getByRole("textbox", { name: "Map motion to", exact: true })
    .fill("phi/2");
  await d.getByLabel("Motion progress", { exact: true }).fill("0.5");
  await expect(d.locator(".loom-panes")).toHaveAttribute("aria-busy", "false");
  expect(
    await page.evaluate(() => (window as any).loomScalarRequest.mapParameter),
  ).toBe(0.1 + (phi / 2 - 0.1) / 2);
});

// The exponential and the composite keep s in their own field, wrap; the
// power keeps its s in fold.
for (const [map, name, key] of [
  ["exp-power", "composite", "wrap"],
  ["exp", "exponential", "wrap"],
  ["power", "power", "fold"],
] as const)
  test(`the ${name}'s map parameter shares Go scalar expressions in its own field`, async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const send = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (q: any, ...rest: any[]) {
        if (q.action === "loom" && !q.pointOnly)
          (window as any).loomScalarRequest = q.loom;
        return send.call(this, q, ...rest);
      };
    });
    await page.goto("/");
    await settled(page);
    await page
      .getByRole("button", { name: "Open complex loom", exact: true })
      .click();
    const d = page.getByRole("dialog", { name: "The complex loom" });
    await expect(d.locator(".loom-panes")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    await d.getByLabel("Complex map", { exact: true }).selectOption(map);
    await d.getByText("Map settings", { exact: true }).click();
    await d
      .getByRole("textbox", { name: "Map parameter", exact: true })
      .fill("1/phi");
    await expect(d.locator(".loom-panes")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    await expect
      .poll(() =>
        page.evaluate((key) => (window as any).loomScalarRequest[key], key),
      )
      .toBe(1 / phi);
    for (const other of ["mapParameter", "wrap", "fold"].filter(
      (k) => k !== key,
    ))
      expect(
        await page.evaluate(
          (other) => other in (window as any).loomScalarRequest,
          other,
        ),
        other,
      ).toBe(false);
  });

test("general Möbius coefficients share Go scalar expressions", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (q: any, ...rest: any[]) {
      if (q.action === "loom" && !q.pointOnly)
        (window as any).loomScalarRequest = q.loom;
      return send.call(this, q, ...rest);
    };
  });
  await page.goto("/");
  await settled(page);
  await page
    .getByRole("button", { name: "Open complex loom", exact: true })
    .click();
  const d = page.getByRole("dialog", { name: "The complex loom" });
  await expect(d.locator(".loom-panes")).toHaveAttribute("aria-busy", "false");
  await d.getByLabel("Complex map", { exact: true }).selectOption("fractional");
  await d.getByText("Map settings", { exact: true }).click();
  for (const [name, text] of [
    ["Im a", "phi"],
    ["Re b", "-pi/4"],
    ["Im c", "e/10"],
    ["Re d", "sqrt(2)"],
  ])
    await d.getByRole("textbox", { name, exact: true }).fill(text);
  await expect(d.locator(".loom-panes")).toHaveAttribute("aria-busy", "false");
  await expect
    .poll(() =>
      page.evaluate(() => (window as any).loomScalarRequest.coefficients),
    )
    .toEqual({
      a: { x: 2, y: phi },
      b: { x: -Math.PI / 4, y: -1 },
      c: { x: 0, y: Math.E / 10 },
      d: { x: Math.SQRT2, y: 1 },
    });
});

type Case = { name: string; text: string; value: number; path: string[] };
const studies: {
  preset: string;
  setup?: (page: Page) => Promise<void>;
  cases: Case[];
}[] = [
  {
    preset: "Hypotrochoid & its evolute",
    cases: [
      {
        name: "Fixed radius R",
        text: "2*e",
        value: 2 * Math.E,
        path: ["curve", "roulette", "fixedRadius"],
      },
      {
        name: "Rolling radius r",
        text: "phi",
        value: phi,
        path: ["curve", "roulette", "radius"],
      },
      {
        name: "Tracing distance d",
        text: "e",
        value: Math.E,
        path: ["curve", "roulette", "arm"],
      },
      {
        name: "Phase φ (radians)",
        text: "pi/2",
        value: Math.PI / 2,
        path: ["curve", "roulette", "phase"],
      },
    ],
  },
  {
    preset: "Flower & a rolling circle",
    cases: [
      {
        name: "Circle radius ρ",
        text: "phi/10",
        value: phi / 10,
        path: ["rolling", "radius"],
      },
      {
        name: "Tracing distance ℓ",
        text: "e/10",
        value: Math.E / 10,
        path: ["rolling", "arm"],
      },
      {
        name: "Phase ψ (radians)",
        text: "-pi",
        value: -Math.PI,
        path: ["rolling", "phase"],
      },
    ],
  },
  {
    preset: "Ellipse rolling on an ellipse",
    cases: [
      {
        name: "Rolling t from",
        text: "-pi",
        value: -Math.PI,
        path: ["rolling", "curve", "min"],
      },
      {
        name: "Rolling t to",
        text: "pi",
        value: Math.PI,
        path: ["rolling", "curve", "max"],
      },
      {
        name: "Contact starts at t",
        text: "-pi/phi",
        value: -Math.PI / phi,
        path: ["rolling", "curve", "start"],
      },
      {
        name: "Tracing point x",
        text: "e/2",
        value: Math.E / 2,
        path: ["rolling", "point", "x"],
      },
      {
        name: "Tracing point y",
        text: "-1/phi",
        value: -1 / phi,
        path: ["rolling", "point", "y"],
      },
    ],
  },
  {
    preset: "Ellipse & its evolute",
    cases: [
      {
        name: "Shape parameter a",
        text: "phi",
        value: phi,
        path: ["curve", "a"],
      },
    ],
  },
  {
    preset: "Ellipse & its pedal",
    cases: [
      { name: "Pole x", text: "-phi", value: -phi, path: ["pole", "x"] },
      { name: "Pole y", text: "e/10", value: Math.E / 10, path: ["pole", "y"] },
    ],
  },
  {
    preset: "Light inside a circle",
    cases: [
      {
        name: "Source x",
        text: "1/e",
        value: 1 / Math.E,
        path: ["source", "position", "x"],
      },
      {
        name: "Source y",
        text: "-1/phi",
        value: -1 / phi,
        path: ["source", "position", "y"],
      },
    ],
  },
  {
    preset: "Light inside a circle",
    setup: async (page) => {
      await page
        .getByRole("combobox", { name: "Source coordinates" })
        .selectOption("polar");
    },
    cases: [
      {
        name: "Source radius r",
        text: "phi/2",
        value: phi / 2,
        path: ["source", "radius"],
      },
      {
        name: "Source theta θ (radians)",
        text: "pi/2",
        value: Math.PI / 2,
        path: ["source", "theta"],
      },
    ],
  },
  {
    preset: "Parallel light & a circle",
    cases: [
      {
        name: "Travel direction (degrees)",
        text: "180/pi",
        value: 180 / Math.PI,
        path: ["source", "angle"],
      },
    ],
  },
  {
    preset: "Through a parabola",
    cases: [
      {
        name: "Incident index n₁",
        text: "phi",
        value: phi,
        path: ["nIncident"],
      },
      {
        name: "Transmitted n₂",
        text: "sqrt(2)",
        value: Math.SQRT2,
        path: ["nTransmitted"],
      },
    ],
  },
  {
    preset: "Flower & its offset",
    cases: [
      {
        name: "Offset distance d",
        text: "-1/e",
        value: -1 / Math.E,
        path: ["distance"],
      },
    ],
  },
  {
    preset: "Flower & its offset stack",
    cases: [
      {
        name: "First offset distance",
        text: "-pi/4",
        value: -Math.PI / 4,
        path: ["stack", "from"],
      },
      {
        name: "Last offset distance",
        text: "e/4",
        value: Math.E / 4,
        path: ["stack", "to"],
      },
    ],
  },
  {
    preset: "Hyperbola into a lemniscate",
    cases: [
      {
        name: "Inversion center x",
        text: "-phi/10",
        value: -phi / 10,
        path: ["inversion", "center", "x"],
      },
      {
        name: "Inversion center y",
        text: "e/10",
        value: Math.E / 10,
        path: ["inversion", "center", "y"],
      },
      {
        name: "Inversion radius R",
        text: "sqrt(phi)",
        value: Math.sqrt(phi),
        path: ["inversion", "radius"],
      },
    ],
  },
  {
    preset: "Lissajous 3 : 2 & its pedal",
    cases: [
      {
        name: "Amplitude A",
        text: "phi",
        value: phi,
        path: ["curve", "lissajous", "amplitudeX"],
      },
      {
        name: "Amplitude B",
        text: "e/2",
        value: Math.E / 2,
        path: ["curve", "lissajous", "amplitudeY"],
      },
      {
        name: "Frequency m",
        text: "sqrt(2)",
        value: Math.SQRT2,
        path: ["curve", "lissajous", "frequencyX"],
      },
      {
        name: "Frequency n",
        text: "-pi",
        value: -Math.PI,
        path: ["curve", "lissajous", "frequencyY"],
      },
      {
        name: "Phase φ (radians)",
        text: "pi/3",
        value: Math.PI / 3,
        path: ["curve", "lissajous", "phase"],
      },
    ],
  },
  {
    preset: "Epicycles, turned inside out",
    cases: [
      {
        name: "Frequency k₁",
        text: "phi",
        value: phi,
        path: ["curve", "terms", "0", "frequency"],
      },
      {
        name: "Radius r₂",
        text: "1/e",
        value: 1 / Math.E,
        path: ["curve", "terms", "1", "radius"],
      },
      {
        name: "Phase φ₃",
        text: "-pi/4",
        value: -Math.PI / 4,
        path: ["curve", "terms", "2", "phase"],
      },
    ],
  },
  {
    preset: "Four chasers at unequal speeds",
    cases: [
      {
        name: "Start x₁",
        text: "sqrt(2)",
        value: Math.SQRT2,
        path: ["curve", "pursuit", "pursuers", "0", "x"],
      },
      {
        name: "Start y₃",
        text: "-phi",
        value: -phi,
        path: ["curve", "pursuit", "pursuers", "2", "y"],
      },
      {
        name: "Speed v₄",
        text: "e/2",
        value: Math.E / 2,
        path: ["curve", "pursuit", "pursuers", "3", "speed"],
      },
      {
        name: "Capture distance ε",
        text: "pi/100",
        value: Math.PI / 100,
        path: ["curve", "pursuit", "capture"],
      },
    ],
  },
  {
    preset: "Van der Pol limit cycle",
    cases: [
      {
        name: "Seed x₁",
        text: "-sqrt(2)",
        value: -Math.SQRT2,
        path: ["curve", "field", "seeds", "0", "x"],
      },
      {
        name: "Seed y₂",
        text: "phi",
        value: phi,
        path: ["curve", "field", "seeds", "1", "y"],
      },
      {
        name: "Escape radius R",
        text: "2*pi",
        value: 2 * Math.PI,
        path: ["curve", "field", "escape"],
      },
    ],
  },
  {
    preset: "Cassini ovals & the lemniscate",
    cases: [
      {
        name: "Level c",
        text: "phi",
        value: phi,
        path: ["curve", "implicit", "level"],
      },
      {
        name: "Window y to",
        text: "sqrt(3)",
        value: Math.sqrt(3),
        path: ["curve", "implicit", "window", "yMax"],
      },
      {
        name: "Levels from",
        text: "1/e",
        value: 1 / Math.E,
        path: ["curve", "implicit", "family", "from"],
      },
    ],
  },
  // A derived input shows its own pole or offset distance when the
  // construction does not.
  {
    preset: "Rolling on an ellipse's pedal",
    cases: [
      {
        name: "Pole y",
        text: "sqrt(2)/10",
        value: Math.SQRT2 / 10,
        path: ["pole", "y"],
      },
    ],
  },
  {
    preset: "Ellipse & its evolute",
    setup: async (page: Page) => {
      await page
        .getByRole("button", { name: "inversion", exact: true })
        .click();
      await page
        .getByRole("combobox", { name: "Construct on" })
        .selectOption("offset");
    },
    cases: [
      {
        name: "Offset distance d",
        text: "-1/e",
        value: -1 / Math.E,
        path: ["distance"],
      },
      {
        name: "Inversion radius R",
        text: "sqrt(3)",
        value: Math.sqrt(3),
        path: ["inversion", "radius"],
      },
    ],
  },
  {
    preset: "Clifford attractor",
    setup: (page: Page) =>
      page
        .getByRole("checkbox", { name: "Fit the window to the iterates" })
        .uncheck(),
    cases: [
      {
        name: "Coefficient a",
        text: "-sqrt(2)",
        value: -Math.SQRT2,
        path: ["curve", "attractor", "a"],
      },
      {
        name: "Coefficient d",
        text: "1/phi",
        value: 1 / phi,
        path: ["curve", "attractor", "d"],
      },
      {
        name: "Start y₀",
        text: "pi/30",
        value: Math.PI / 30,
        path: ["curve", "attractor", "start", "y"],
      },
      {
        name: "Window y to",
        text: "sqrt(3)",
        value: Math.sqrt(3),
        path: ["curve", "attractor", "window", "yMax"],
      },
    ],
  },
  {
    preset: "Unwinding a circle",
    cases: [
      {
        name: "Initial string offset c",
        text: "pi",
        value: Math.PI,
        path: ["offset"],
      },
    ],
  },
];

for (const study of studies)
  test(`${study.cases.map((c) => c.name).join(", ")} accept constant expressions`, async ({
    page,
  }) => {
    await ready(page, study.preset);
    await study.setup?.(page);
    for (const c of study.cases) {
      await field(page, c.name).fill(c.text);
      await settled(page);
      await expect(page.getByRole("alert")).toHaveCount(0);
      const value = c.path.reduce((o, k) => o[k], await definition(page));
      expect(value).toBeCloseTo(c.value, 14);
      // The field keeps the expression as entered.
      await expect(field(page, c.name)).toHaveValue(c.text);
    }
  });

test("invalid constant expressions name their field and recover", async ({
  page,
}) => {
  await ready(page, "Hypotrochoid & its evolute");
  const phase = field(page, "Phase φ (radians)");
  await phase.fill("t");
  await expect(page.getByRole("alert")).toContainText("Phase φ (radians)");
  await expect(page.getByRole("alert")).toContainText("not allowed");
  await phase.fill("2 pi");
  await expect(page.getByRole("alert")).toContainText("use * for");
  await phase.fill("a");
  await expect(page.getByRole("alert")).toContainText("only allowed in curve");
  await phase.fill("");
  await expect(page.getByRole("alert")).toContainText("finite number");
  await phase.fill("pi/3");
  await settled(page);
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect((await definition(page)).curve.roulette.phase).toBe(Math.PI / 3);
  // Plain decimals keep working exactly.
  await phase.fill("0.25");
  await settled(page);
  expect((await definition(page)).curve.roulette.phase).toBe(0.25);
});

test("fields show new values set elsewhere, replacing an expression", async ({
  page,
}) => {
  await ready(page, "Light inside a circle");
  await page
    .getByRole("combobox", { name: "Source coordinates" })
    .selectOption("polar");
  // Type the point and switch back in one task, while Go is still evaluating
  // it: the conversion must use the point just entered.
  await page.evaluate(() => {
    const type = (label: string, text: string) => {
      const input = [...document.querySelectorAll("label")].find(
        (l) => l.textContent === label,
      )!.control as HTMLInputElement;
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    type("Source theta θ (radians)", "pi/2");
    type("Source radius r", "phi");
    const select = [...document.querySelectorAll("label")].find(
      (l) => l.textContent === "Source coordinates",
    )!.control as HTMLSelectElement;
    select.value = "cartesian";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await settled(page);
  const { x, y } = (await definition(page)).source.position;
  expect(x).toBeCloseTo(0, 12);
  expect(y).toBeCloseTo(phi, 12);
  await expect(field(page, "Source y")).toHaveValue(String(y));
  // An expression still being evaluated when a preset is chosen is dropped,
  // not applied to the preset.
  await ready(page, "Ellipse & its evolute");
  await examplesButton(page).click();
  await page.evaluate(() => {
    const control = (label: string) =>
      [...document.querySelectorAll("label")].find(
        (l) => l.textContent === label,
      )!.control as HTMLInputElement & HTMLSelectElement;
    const input = control("Shape parameter a");
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, "2*pi");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector<HTMLButtonElement>('[data-example="4"]')!.click();
  });
  await settled(page);
  expect((await definition(page)).curve.x).toBe("2*(t-sin(t))");
  expect((await definition(page)).curve.a).toBe(1);
  await expect(field(page, "Shape parameter a")).toHaveValue("1");
  // A preset replaces an edited expression with its own value, and an
  // invalid entry does not survive the change either.
  await ready(page, "Hypotrochoid & its evolute");
  await field(page, "Phase φ (radians)").fill("pi");
  await field(page, "Tracing distance d").fill("x");
  await expect(page.getByRole("alert")).toContainText("Tracing distance d");
  await choosePreset(page, { label: "Hypotrochoid & its evolute" });
  await settled(page);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(field(page, "Phase φ (radians)")).toHaveValue("0");
  await expect(field(page, "Tracing distance d")).toHaveValue("3");
});

test("rectangle aspect accepts constants and rejects shape variables", async ({
  page,
}) => {
  await ready(page, "Two modes in a rectangular window");
  const aspect = field(page, "Aspect ratio W");
  await aspect.fill("phi");
  await expect
    .poll(async () => (await definition(page)).curve.implicit.rectangle?.aspect)
    .toBe(phi);
  await aspect.fill("a");
  await expect(page.getByRole("alert")).toContainText(
    "a is only allowed in curve expressions",
  );
  await aspect.fill("pi/2");
  await expect
    .poll(async () => (await definition(page)).curve.implicit.rectangle?.aspect)
    .toBe(Math.PI / 2);
});

test("a three-body twin's size shares scalar parsing, lands beside overlapping edits and yields to a configuration", async ({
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
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page
    .locator(
      '[data-threebody-example][data-example-title="A figure-eight and its twin"]',
    )
    .click();
  const d = page.getByRole("dialog", { name: "Three bodies" });
  const art = d.locator("#threebody-artwork");
  const settle = () =>
    expect(art).toHaveAttribute("aria-busy", "false", { timeout: 30_000 });
  await settle();
  const size = d.getByLabel("Size", { exact: true });
  const x = d
    .locator('fieldset.threebody-body[data-body="2"]')
    .getByLabel("Position x", { exact: true });
  await size.fill("-pi/100");
  await x.fill("1/phi");
  await settle();
  await expect(d.locator(".field-error")).toHaveCount(0);
  const download = page.waitForEvent("download");
  await d.getByRole("button", { name: /Export image/ }).click();
  await page.getByRole("menuitem", { name: /SVG/ }).click();
  const svg = Buffer.concat(
    await (await (await download).createReadStream()).toArray(),
  ).toString("utf8");
  const record = JSON.parse(
    svg
      .match(/<desc>([^<]*)<\/desc>/)![1]
      .replaceAll("&quot;", '"')
      .replaceAll("&amp;", "&"),
  );
  expect(record.twin.perturbation.size).toBe(-Math.PI / 100);
  expect(record.bodies[1].position.x).toBe(1 / phi);
  for (const bad of ["t", "x", "a", "1/0"]) {
    await size.fill(bad);
    await expect(d.locator(".field-error")).toHaveCount(1);
  }
  // A configuration drops the evaluation still out and brings its twin.
  await size.fill("pi/50");
  await d
    .getByLabel("Configuration", { exact: true })
    .selectOption("pythagorean");
  await settle();
  await expect(size).toHaveValue("0.0001");
  await expect(d.locator(".field-error")).toHaveCount(0);
});

test("three-body masses, starting state and duration share scalar parsing and preserve overlapping edits", async ({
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
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page.locator('[data-threebody-example="0"]').click();
  const d = page.getByRole("dialog", { name: "Three bodies" });
  const art = d.locator("#threebody-artwork");
  const settle = () =>
    expect(art).toHaveAttribute("aria-busy", "false", { timeout: 30_000 });
  await settle();
  const of = (body: number, label: string) =>
    d
      .locator(`fieldset.threebody-body[data-body="${body}"]`)
      .getByLabel(label, { exact: true });
  // Typed one after another while each evaluation is still out: every
  // value lands, none overwrites another.
  const entries = [
    [of(1, "Mass"), "1/2", 0.5],
    [of(2, "Mass"), "1/4", 0.25],
    [of(3, "Mass"), "1/4", 0.25],
    [of(1, "Position x"), "-pi/4", -Math.PI / 4],
    [of(2, "Position y"), "1/phi", 1 / phi],
    [of(3, "Velocity x"), "-e/10", -Math.E / 10],
    [d.getByLabel("Duration", { exact: true }), "2*pi", 2 * Math.PI],
  ] as const;
  for (const [input, text] of entries) await input.fill(text);
  await settle();
  await expect(d.locator(".field-error")).toHaveCount(0);
  const download = page.waitForEvent("download");
  await d.getByRole("button", { name: /Export image/ }).click();
  await page.getByRole("menuitem", { name: /SVG/ }).click();
  const svg = Buffer.concat(
    await (await (await download).createReadStream()).toArray(),
  ).toString("utf8");
  const record = JSON.parse(
    svg
      .match(/<desc>([^<]*)<\/desc>/)![1]
      .replaceAll("&quot;", '"')
      .replaceAll("&amp;", "&"),
  );
  expect(record.bodies.map((b: any) => b.mass)).toEqual([0.5, 0.25, 0.25]);
  expect(record.bodies[0].position.x).toBe(-Math.PI / 4);
  expect(record.bodies[1].position.y).toBe(1 / phi);
  expect(record.bodies[2].velocity.x).toBe(-Math.E / 10);
  expect(record.duration).toBe(2 * Math.PI);
  // Variables and nonfinite values are refused under their field.
  for (const [input] of entries.slice(3))
    for (const bad of ["t", "x", "a", "1/0"]) {
      await input.fill(bad);
      await expect(d.locator(".field-error")).toHaveCount(1);
    }
  // Choosing a configuration drops an evaluation still out and takes all
  // of its own values.
  await of(1, "Position x").fill("pi/9");
  await d
    .getByLabel("Configuration", { exact: true })
    .selectOption("hierarchical");
  await settle();
  await expect(of(1, "Position x")).toHaveValue("-0.35");
  await expect(d.locator(".field-error")).toHaveCount(0);
});

test("Newton roots and their motion ends share scalar parsing and preserve overlapping edits", async ({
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
      if (q.action === "scalars")
        setTimeout(() => send.call(this, q, ...rest), 200);
      else return send.call(this, q, ...rest);
    };
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page.locator('[data-newton-example="0"]').click();
  const d = page.getByRole("dialog", { name: "Newton basins" });
  const field = (label: string) => d.getByLabel(label, { exact: true });
  // Typed one after another while each evaluation is still out: every
  // value lands, none overwrites another.
  const entries = [
    [field("Re r₁"), "1/phi", 1 / phi],
    [field("Im r₂"), "sqrt(3)/2", Math.sqrt(3) / 2],
    [field("Re r₃"), "-pi/6", -Math.PI / 6],
    [field("End Re r₂"), "-e/2", -Math.E / 2],
    [field("End Im r₃"), "-1/3", -1 / 3],
  ] as const;
  for (const [input, text] of entries) await input.fill(text);
  await expect(d.locator('[data-pane="newton"]')).toHaveAttribute(
    "data-status",
    /final|stopped/,
    { timeout: 30_000 },
  );
  await expect(d.locator(".field-error")).toHaveCount(0);
  await d.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect(d.getByText("Link copied", { exact: true })).toBeVisible();
  const link: string = await page.evaluate(() => (window as any).copied);
  const roots = wireStudy(new URL(link).hash.slice(3)).newton.roots;
  expect(roots[0].at.x).toBe(1 / phi);
  expect(roots[1].at.y).toBe(Math.sqrt(3) / 2);
  expect(roots[2].at.x).toBe(-Math.PI / 6);
  expect(roots[1].to.x).toBe(-Math.E / 2);
  expect(roots[2].to.y).toBe(-1 / 3);
  // Variables and nonfinite values are refused under their field.
  for (const [input] of entries)
    for (const bad of ["t", "x", "a", "1/0"]) {
      await input.fill(bad);
      await expect(d.locator(".field-error")).toHaveCount(1);
    }
  // Choosing an example drops an evaluation still out and takes all of
  // its own values.
  await field("Re r₁").fill("pi/9");
  await d.getByLabel("Example", { exact: true }).selectOption("1");
  await expect(field("Re r₁")).toHaveValue("-1");
  await page.waitForTimeout(400);
  await expect(field("Re r₁")).toHaveValue("-1");
  await expect(d.locator(".field-error")).toHaveCount(0);
});

// Where a refusal is shown is wiring, not parsing: each field passes its own
// control to the notebook, which shows the error under it. A phone's
// narrower pair must not move either.
for (const width of [1440, 390])
  test(`a refused 2D scalar shows its error under its own field at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    await ready(page, "Hypotrochoid & its evolute");
    expect(await errorsStayUnderTheirFields(page, "2D")).toBeGreaterThanOrEqual(
      2,
    );
  });

// An evaluation still pending when the field changes again is dropped. The
// worker answers in order, but emptying a field takes effect at once with
// no evaluation, so the text before it is still on its way; and a reply
// held back, a value or a refusal, must not land after a later one. The
// test holds the earlier request itself and releases it only once the newer
// edit has taken effect, so no timing decides the order.
test("a pending evaluation never overwrites a newer edit of its field", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage;
    const w = window as any;
    w.hold = new Set<string>();
    w.held = [];
    w.delivered = 0;
    Worker.prototype.postMessage = function (q: any, ...rest: any[]) {
      if (q.action !== "scalars" || !w.hold.has(q.expressions[0]))
        return send.call(this, q, ...rest);
      w.hold.delete(q.expressions[0]);
      const delivered = ({ data }: MessageEvent) => {
        if (data.id !== q.id) return;
        w.delivered++;
        this.removeEventListener("message", delivered);
      };
      this.addEventListener("message", delivered);
      w.held.push(() => send.call(this, q, ...rest));
    };
    w.release = () => {
      for (const go of w.held.splice(0)) go();
    };
  });
  await ready(page, "Hypotrochoid & its evolute");
  const phase = field(page, "Phase φ (radians)");
  const alert = page.getByRole("alert");
  const drawn = () => definition(page).then((d) => d.curve.roulette.phase);
  const hold = (text: string) =>
    page.evaluate((t) => (window as any).hold.add(t), text);
  const held = () => page.evaluate(() => (window as any).held.length);
  const delivered = () => page.evaluate(() => (window as any).delivered);
  // Releases the held request, waits for its reply, then for React to have
  // applied whatever it would apply.
  const release = async (replies: number) => {
    await page.evaluate(() => (window as any).release());
    await expect.poll(delivered).toBe(replies);
    await page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        ),
    );
  };
  // Emptied while its text is evaluated: it stays empty and unfilled.
  await hold("pi/3");
  await phase.fill("pi/3");
  await expect.poll(held).toBe(1);
  await phase.fill("");
  await expect(alert).toContainText("finite number");
  await release(1);
  await expect(phase).toHaveValue("");
  await expect(alert).toContainText("finite number");
  // Answered out of order: the later text is drawn first and stays.
  await hold("pi/5");
  await phase.fill("pi/5");
  await expect.poll(held).toBe(1);
  await phase.fill("pi/7");
  await expect.poll(drawn).toBe(Math.PI / 7);
  await release(2);
  await settled(page);
  await expect(phase).toHaveValue("pi/7");
  expect(await drawn()).toBe(Math.PI / 7);
  // A refusal held back does not land on the valid text after it.
  await hold("x");
  await phase.fill("x");
  await expect.poll(held).toBe(1);
  await phase.fill("pi/9");
  await expect.poll(drawn).toBe(Math.PI / 9);
  await release(3);
  await settled(page);
  await expect(phase).toHaveValue("pi/9");
  await expect(alert).toHaveCount(0);
  expect(await drawn()).toBe(Math.PI / 9);
});
