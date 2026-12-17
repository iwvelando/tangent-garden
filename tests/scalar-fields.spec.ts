import { test, expect, type Locator, type Page } from "@playwright/test";
import { choosePreset, examplesButton } from "./helpers";
import { wireStudy } from "./study-link-wire";

// Every numeric curve and construction parameter is a constant expression
// resolved by the Go parser, like the domain bounds: pi, e, phi, arithmetic,
// and functions, but never t, x, or a. Whole-number counts stay numeric.
async function ready(page: Page, preset: string) {
  await page.goto("/");
  await expect(page.locator("#artwork")).toBeVisible();
  await choosePreset(page, { label: preset });
  await settled(page);
}
async function settled(page: Page) {
  await expect(page.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
}
async function definition(page: Page) {
  return JSON.parse((await page.locator("#artwork desc").textContent())!);
}
const field = (page: Page, name: string) =>
  page.getByRole("textbox", { name, exact: true });
const phi = (1 + Math.sqrt(5)) / 2;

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

// Spatial parameters share the same Go scalar parser as planar controls.
// The stage carries no configuration until the engine's first spatial result
// arrives, which can lag on a slow machine. Returning undefined until then
// keeps expect.poll retrying instead of failing on a thrown TypeError.
async function spatialConfig(stage: Locator) {
  const config = await stage.getAttribute("data-config");
  return config ? JSON.parse(config) : undefined;
}

test("spatial radii and tangent reach accept constants and reject variables", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  const stage = page.locator(".spatial-stage");
  await expect(page.locator("#spatial-artwork")).toBeVisible();
  for (const [name, text, key, value] of [
    ["Major radius R", "2*pi", "radius", 2 * Math.PI],
    ["Minor radius r", "phi", "tube", phi],
    ["Tangent reach L", "e", "length", Math.E],
  ] as const) {
    await field(page, name).fill(text);
    await expect
      .poll(async () => (await spatialConfig(stage))?.[key])
      .toBe(value);
    await expect(field(page, name)).toHaveValue(text);
  }
  for (const variable of ["t", "x", "a"]) {
    await field(page, "Tangent reach L").fill(variable);
    await expect(page.getByRole("alert")).toBeVisible();
  }
  await field(page, "Tangent reach L").fill("pi/2");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect
    .poll(async () => (await spatialConfig(stage))?.length)
    .toBe(Math.PI / 2);
});

test("spatial custom domain and shape fields share the bounded scalar parser", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await choosePreset(page, "3");
  const stage = page.locator(".spatial-stage");
  for (const [name, text, key, value] of [
    ["t from", "-pi", "min", -Math.PI],
    ["to", "2*pi", "max", 2 * Math.PI],
    ["Shape parameter a", "phi", "a", phi],
  ] as const) {
    await field(page, name).fill(text);
    await expect
      .poll(async () => (await spatialConfig(stage))?.curve[key])
      .toBe(value);
    await expect(field(page, name)).toHaveValue(text);
  }
  for (const name of ["t from", "to", "Shape parameter a"]) {
    await field(page, name).fill("t");
    await expect(page.getByRole("alert")).toBeVisible();
    await field(page, name).fill(name === "t from" ? "-pi" : "pi");
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
});

test("spatial involute anchor and string lengths share the bounded scalar parser", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await choosePreset(page, "3");
  const stage = page.locator(".spatial-stage");
  await page
    .getByLabel("Construction", { exact: true })
    .selectOption("involute");
  const involute = async () => (await spatialConfig(stage))?.involute;
  // Optional chaining throughout: see spatialConfig.
  for (const [name, text, key, value] of [
    ["Anchor t₀", "pi/2", "anchor", Math.PI / 2],
    ["String length c", "-e", "offset", -Math.E],
  ] as const) {
    await field(page, name).fill(text);
    await expect.poll(async () => (await involute())?.[key]).toBe(value);
    await expect(field(page, name)).toHaveValue(text);
  }
  await page.getByRole("checkbox", { name: "Family of involutes" }).check();
  for (const [name, text, key, value] of [
    ["c from", "-phi", "from", -phi],
    ["c to", "2*pi", "to", 2 * Math.PI],
  ] as const) {
    await field(page, name).fill(text);
    await expect
      .poll(async () => (await involute())?.family?.[key])
      .toBe(value);
  }
  for (const name of ["Anchor t₀", "c from", "c to"]) {
    for (const variable of ["t", "a"]) {
      await field(page, name).fill(variable);
      await expect(page.getByRole("alert")).toBeVisible();
    }
    await field(page, name).fill("1");
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
});

for (const construction of ["tangent-foot", "orthotomic"])
  test(`spatial ${construction} pole coordinates share the bounded scalar parser`, async ({
    page,
  }) => {
    await page.goto("/?study=3d");
    await page
      .getByLabel("Construction", { exact: true })
      .selectOption(construction);
    const stage = page.locator(".spatial-stage");
    for (const [axis, expression, value] of [
      ["x", "pi/2", Math.PI / 2],
      ["y", "-e", -Math.E],
      ["z", "phi", phi],
    ] as const) {
      await field(page, `Pole ${axis}`).fill(expression);
      await expect
        .poll(async () => (await spatialConfig(stage))?.pole?.[axis])
        .toBe(value);
      await expect(field(page, `Pole ${axis}`)).toHaveValue(expression);
      for (const variable of ["t", "x", "a"]) {
        await field(page, `Pole ${axis}`).fill(variable);
        await expect(page.getByRole("alert")).toBeVisible();
      }
      await field(page, `Pole ${axis}`).fill(expression);
      await expect(page.getByRole("alert")).toHaveCount(0);
    }
  });

test("spatial involute input anchor and string share the bounded scalar parser", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await page.getByLabel("Built on", { exact: true }).selectOption("involute");
  const stage = page.locator(".spatial-stage");
  // Optional chaining throughout: see spatialConfig.
  const unwinding = async () => (await spatialConfig(stage))?.unwinding;
  for (const [name, text, key, value] of [
    ["Input anchor t₀", "pi/3", "anchor", Math.PI / 3],
    ["Input string c", "-e/2", "offset", -Math.E / 2],
  ] as const) {
    await field(page, name).fill(text);
    await expect.poll(async () => (await unwinding())?.[key]).toBe(value);
    await expect(field(page, name)).toHaveValue(text);
    for (const variable of ["t", "x", "a"]) {
      await field(page, name).fill(variable);
      await expect(page.getByRole("alert")).toBeVisible();
    }
    await field(page, name).fill(text);
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
});

test("spatial coil input radius, angle and turns share the bounded scalar parser", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await page.getByLabel("Built on", { exact: true }).selectOption("coil");
  const stage = page.locator(".spatial-stage");
  // Optional chaining throughout: see spatialConfig.
  const coil = async () => (await spatialConfig(stage))?.coil;
  for (const [name, text, key, value] of [
    ["Coil radius d", "e/10", "radius", Math.E / 10],
    ["Coil angle θ₀", "-pi/4", "angle", -Math.PI / 4],
    ["Coil turns", "phi*4", "turns", ((1 + Math.sqrt(5)) / 2) * 4],
  ] as const) {
    await field(page, name).fill(text);
    await expect.poll(async () => (await coil())?.[key]).toBe(value);
    await expect(field(page, name)).toHaveValue(text);
    for (const variable of ["t", "x", "a"]) {
      await field(page, name).fill(variable);
      await expect(page.getByRole("alert")).toBeVisible();
    }
    await field(page, name).fill(text);
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
});

test("the shadow's plane shares the bounded scalar parser", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await page.getByLabel("Shadow on", { exact: true }).selectOption("z");
  const stage = page.locator(".spatial-stage");
  // Optional chaining throughout: see spatialConfig.
  const at = async () => (await spatialConfig(stage))?.shadow?.at;
  await field(page, "Plane at c").fill("-pi");
  await expect.poll(at).toBe(-Math.PI);
  await expect(field(page, "Plane at c")).toHaveValue("-pi");
  for (const variable of ["t", "x", "a"]) {
    await field(page, "Plane at c").fill(variable);
    await expect(page.getByRole("alert")).toBeVisible();
  }
  await field(page, "Plane at c").fill("-2*e");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect.poll(at).toBe(-2 * Math.E);
});

test("spatial inversion center, radius and derived pole share the bounded scalar parser", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await page
    .getByLabel("Construction", { exact: true })
    .selectOption("inversion");
  await page
    .getByLabel("Curve to invert", { exact: true })
    .selectOption("orthotomic");
  const stage = page.locator(".spatial-stage");
  // Optional chaining throughout: see spatialConfig.
  const at = async (path: readonly string[]) => {
    let o: unknown = await spatialConfig(stage);
    for (const k of path) o = (o as Record<string, unknown> | undefined)?.[k];
    return o;
  };
  for (const [name, text, value, path] of [
    ["Center x", "pi/2", Math.PI / 2, ["inversion", "center", "x"]],
    ["Center y", "-e", -Math.E, ["inversion", "center", "y"]],
    ["Center z", "phi", phi, ["inversion", "center", "z"]],
    ["Sphere radius R", "e/2", Math.E / 2, ["inversion", "radius"]],
    ["Pole z", "-pi", -Math.PI, ["pole", "z"]],
  ] as const) {
    await field(page, name).fill(text);
    await expect.poll(() => at(path)).toBe(value);
    await expect(field(page, name)).toHaveValue(text);
    for (const variable of ["t", "x", "a"]) {
      await field(page, name).fill(variable);
      await expect(page.getByRole("alert")).toBeVisible();
    }
    await field(page, name).fill(text);
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
});

test("spatial harmonic center, term, and domain fields share the bounded scalar parser", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await page
    .getByLabel("Spatial definition", { exact: true })
    .selectOption("harmonic");
  const stage = page.locator(".spatial-stage");
  // Optional chaining throughout: see spatialConfig.
  const at = async (path: readonly (string | number)[]) => {
    let o: unknown = await spatialConfig(stage);
    for (const k of path) o = (o as Record<string, unknown> | undefined)?.[k];
    return o;
  };
  const term = (k: number, ...rest: string[]) => [
    "harmonic",
    "terms",
    k,
    ...rest,
  ];
  // The default harmonic trefoil keeps turning under every value below.
  for (const [name, text, value, path] of [
    ["c₀ x", "pi/2", Math.PI / 2, ["harmonic", "center", "x"]],
    ["c₀ y", "-e", -Math.E, ["harmonic", "center", "y"]],
    ["c₀ z", "phi", phi, ["harmonic", "center", "z"]],
    ["Frequency ω₁", "sqrt(2)", Math.SQRT2, term(0, "frequency")],
    ["A₁ x", "1/phi", 1 / phi, term(0, "cosine", "x")],
    ["A₁ y", "e/10", Math.E / 10, term(0, "cosine", "y")],
    ["A₁ z", "-pi/10", -Math.PI / 10, term(0, "cosine", "z")],
    ["B₁ x", "1/e", 1 / Math.E, term(0, "sine", "x")],
    ["B₁ y", "phi/2", phi / 2, term(0, "sine", "y")],
    ["B₁ z", "-1/pi", -1 / Math.PI, term(0, "sine", "z")],
    ["Frequency ω₃", "-pi", -Math.PI, term(2, "frequency")],
    ["B₃ z", "e/5", Math.E / 5, term(2, "sine", "z")],
    ["t from", "-pi", -Math.PI, ["harmonic", "min"]],
    ["to", "3*pi/2", (3 * Math.PI) / 2, ["harmonic", "max"]],
  ] as const) {
    await field(page, name).fill(text);
    await expect.poll(() => at(path)).toBe(value);
    await expect(field(page, name)).toHaveValue(text);
    for (const variable of ["t", "x", "a"]) {
      await field(page, name).fill(variable);
      await expect(page.getByRole("alert")).toBeVisible();
    }
    await field(page, name).fill(text);
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
});

test("spatial frame reference, angle, twist, width and distance share the bounded scalar parser", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await page.getByLabel("Construction", { exact: true }).selectOption("framed");
  const stage = page.locator(".spatial-stage");
  // Optional chaining throughout: see spatialConfig.
  const at = async (path: readonly string[]) => {
    let o: unknown = await spatialConfig(stage);
    for (const k of path) o = (o as Record<string, unknown> | undefined)?.[k];
    return o;
  };
  for (const [name, text, value, path] of [
    ["N₀ x", "pi/2", Math.PI / 2, ["frame", "reference", "x"]],
    ["N₀ y", "-e", -Math.E, ["frame", "reference", "y"]],
    ["N₀ z", "phi", phi, ["frame", "reference", "z"]],
    ["Angle θ₀", "-pi/3", -Math.PI / 3, ["frame", "angle"]],
    ["Twist (turns)", "e", Math.E, ["frame", "twist"]],
    ["Half-width w", "1/phi", 1 / phi, ["frame", "width"]],
    ["Offset d", "pi/5", Math.PI / 5, ["frame", "offset"]],
  ] as const) {
    await field(page, name).fill(text);
    await expect.poll(() => at(path)).toBe(value);
    await expect(field(page, name)).toHaveValue(text);
    for (const variable of ["t", "x", "a"]) {
      await field(page, name).fill(variable);
      await expect(page.getByRole("alert")).toBeVisible();
    }
    await field(page, name).fill(text);
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
});

test("spatial canal radius shares the bounded scalar parser", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await page.getByLabel("Construction", { exact: true }).selectOption("canal");
  const stage = page.locator(".spatial-stage");
  // Optional chaining throughout: see spatialConfig.
  const at = async (path: readonly string[]) => {
    let o: unknown = await spatialConfig(stage);
    for (const k of path) o = (o as Record<string, unknown> | undefined)?.[k];
    return o;
  };
  for (const [name, text, value, path] of [
    ["Tube radius R", "1/(2*phi)", 1 / (2 * phi), ["canal", "radius"]],
    ["Angle θ₀", "pi/5", Math.PI / 5, ["frame", "angle"]],
    ["N₀ y", "e", Math.E, ["frame", "reference", "y"]],
  ] as const) {
    await field(page, name).fill(text);
    await expect.poll(() => at(path)).toBe(value);
    await expect(field(page, name)).toHaveValue(text);
    for (const variable of ["t", "x", "a"]) {
      await field(page, name).fill(variable);
      await expect(page.getByRole("alert")).toBeVisible();
    }
    await field(page, name).fill(text);
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
});

test("spatial vector-field seeds, escape and time share the bounded scalar parser", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await page
    .getByLabel("Spatial definition", { exact: true })
    .selectOption("field");
  const stage = page.locator(".spatial-stage");
  // Optional chaining throughout: see spatialConfig.
  const at = async (path: readonly string[]) => {
    let o: unknown = await spatialConfig(stage);
    for (const k of path) o = (o as Record<string, unknown> | undefined)?.[k];
    return o;
  };
  for (const [name, text, value, path] of [
    ["Seed y₂", "phi/2", phi / 2, ["field", "seeds", "1", "y"]],
    ["Seed z₁", "-1/e", -1 / Math.E, ["field", "seeds", "0", "z"]],
    ["Escape radius R", "4*pi", 4 * Math.PI, ["field", "escape"]],
    ["to", "3*pi", 3 * Math.PI, ["field", "max"]],
    ["Shape parameter a", "1/phi", 1 / phi, ["field", "a"]],
  ] as const) {
    await field(page, name).fill(text);
    await expect.poll(() => at(path)).toBe(value);
    await expect(field(page, name)).toHaveValue(text);
    for (const variable of ["t", "x", "a"]) {
      await field(page, name).fill(variable);
      await expect(page.getByRole("alert")).toBeVisible();
    }
    await field(page, name).fill(text);
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
});

test("spatial polygon vertices and the arrow's angle share the bounded scalar parser", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await choosePreset(page, {
    label: "An arrow carried round a spherical star",
  });
  const stage = page.locator(".spatial-stage");
  // Optional chaining throughout: see spatialConfig.
  const at = async (path: readonly string[]) => {
    let o: unknown = await spatialConfig(stage);
    for (const k of path) o = (o as Record<string, unknown> | undefined)?.[k];
    return o;
  };
  const transport = ["surface", "geodesics", "transport"] as const;
  for (const [name, text, value, path] of [
    ["Vertex 2 u", "phi/2", phi / 2, [...transport, "vertices", "1", "u"]],
    ["Vertex 4 v", "-1/e", -1 / Math.E, [...transport, "vertices", "3", "v"]],
    ["Arrow angle α (°)", "45*phi", 45 * phi, [...transport, "angle"]],
  ] as const) {
    await field(page, name).fill(text);
    await expect.poll(() => at(path)).toBe(value);
    await expect(field(page, name)).toHaveValue(text);
    for (const variable of ["t", "x", "a"]) {
      await field(page, name).fill(variable);
      await expect(page.getByRole("alert")).toBeVisible();
    }
    await field(page, name).fill(text);
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
});

test("spatial pursuer starts, speeds, capture and time share the bounded scalar parser", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await page
    .getByLabel("Spatial definition", { exact: true })
    .selectOption("pursuit");
  const stage = page.locator(".spatial-stage");
  // Optional chaining throughout: see spatialConfig.
  const at = async (path: readonly string[]) => {
    let o: unknown = await spatialConfig(stage);
    for (const k of path) o = (o as Record<string, unknown> | undefined)?.[k];
    return o;
  };
  for (const [name, text, value, path] of [
    ["Start x₂", "phi/2", phi / 2, ["pursuit", "pursuers", "1", "x"]],
    ["Start y₃", "-1/e", -1 / Math.E, ["pursuit", "pursuers", "2", "y"]],
    ["Start z₁", "sqrt(2)/2", Math.SQRT1_2, ["pursuit", "pursuers", "0", "z"]],
    ["Speed v₄", "pi/3", Math.PI / 3, ["pursuit", "pursuers", "3", "speed"]],
    [
      "Capture distance ε",
      "1/(100*pi)",
      1 / (100 * Math.PI),
      ["pursuit", "capture"],
    ],
    ["to", "sqrt(3)", Math.sqrt(3), ["pursuit", "max"]],
  ] as const) {
    await field(page, name).fill(text);
    await expect.poll(() => at(path)).toBe(value);
    await expect(field(page, name)).toHaveValue(text);
    for (const variable of ["t", "x", "a"]) {
      await field(page, name).fill(variable);
      await expect(page.getByRole("alert")).toBeVisible();
    }
    await field(page, name).fill(text);
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
});

test("spatial surface shape, domain, offset and reach share the bounded scalar parser", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await page
    .getByLabel("Spatial definition", { exact: true })
    .selectOption("surface");
  const stage = page.locator(".spatial-stage");
  // Optional chaining throughout: see spatialConfig.
  const at = async (path: readonly string[]) => {
    let o: unknown = await spatialConfig(stage);
    for (const k of path) o = (o as Record<string, unknown> | undefined)?.[k];
    return o;
  };
  const fields = [
    ["Major radius R", "phi", phi, ["surface", "a"]],
    ["Minor radius r", "1/e", 1 / Math.E, ["surface", "b"]],
    ["u from", "-pi/4", -Math.PI / 4, ["surface", "uMin"]],
    ["u to", "3*pi/2", (3 * Math.PI) / 2, ["surface", "uMax"]],
    ["v from", "-pi/3", -Math.PI / 3, ["surface", "vMin"]],
    ["v to", "sqrt(2)", Math.SQRT2, ["surface", "vMax"]],
    ["Offset d", "-1/pi", -1 / Math.PI, ["surface", "offset"]],
    ["Normal reach ℓ", "-sqrt(3)", -Math.sqrt(3), ["surface", "reach"]],
  ] as const;
  const check = async (
    name: string,
    text: string,
    value: number,
    path: readonly string[],
  ) => {
    await field(page, name).fill(text);
    await expect.poll(() => at(path)).toBe(value);
    await expect(field(page, name)).toHaveValue(text);
    for (const variable of ["t", "x", "a"]) {
      await field(page, name).fill(variable);
      await expect(page.getByRole("alert")).toBeVisible();
    }
    await field(page, name).fill(text);
    await expect(page.getByRole("alert")).toHaveCount(0);
  };
  for (const [name, text, value, path] of fields)
    await check(name, text, value, path);
  // Each kind names its own shape fields.
  await page.getByLabel("Surface", { exact: true }).selectOption("ellipsoid");
  for (const [name, text, value, key] of [
    ["Axis a", "pi/2", Math.PI / 2, "a"],
    ["Axis b", "e/2", Math.E / 2, "b"],
    ["Axis c", "1/phi", 1 / phi, "c"],
  ] as const)
    await check(name, text, value, ["surface", key]);
  await page.getByLabel("Surface", { exact: true }).selectOption("paraboloid");
  for (const [name, text, value, key] of [
    ["Curvature k₁", "-pi", -Math.PI, "a"],
    ["Curvature k₂", "sqrt(5)", Math.sqrt(5), "b"],
  ] as const)
    await check(name, text, value, ["surface", key]);
  await page.getByLabel("Surface", { exact: true }).selectOption("monkey");
  await check("Height k", "-e/3", -Math.E / 3, ["surface", "a"]);
  await page.getByLabel("Surface", { exact: true }).selectOption("cylinder");
  for (const [name, text, value, key] of [
    ["Semi-axis a", "2*pi/3", (2 * Math.PI) / 3, "a"],
    ["Semi-axis b", "phi-1", phi - 1, "b"],
  ] as const)
    await check(name, text, value, ["surface", key]);
  await page
    .getByLabel("Surface", { exact: true })
    .selectOption("helicoid-catenoid");
  for (const [name, text, value, key] of [
    ["Scale s", "1/phi", 1 / phi, "a"],
    ["Associate angle θ", "pi/3", Math.PI / 3, "b"],
    ["u to", "3*pi", 3 * Math.PI, "uMax"],
    ["v from", "-e", -Math.E, "vMin"],
  ] as const)
    await check(name, text, value, ["surface", key]);
});

test("spatial mirror light, source and ray length share the bounded scalar parser", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await page
    .getByLabel("Spatial definition", { exact: true })
    .selectOption("rays");
  const stage = page.locator(".spatial-stage");
  // Optional chaining throughout: see spatialConfig.
  const at = async (path: readonly string[]) => {
    let o: unknown = await spatialConfig(stage);
    for (const k of path) o = (o as Record<string, unknown> | undefined)?.[k];
    return o;
  };
  const check = async (
    name: string,
    text: string,
    value: number,
    path: readonly string[],
  ) => {
    await field(page, name).fill(text);
    await expect.poll(() => at(path)).toBe(value);
    await expect(field(page, name)).toHaveValue(text);
    for (const variable of ["t", "x", "a"]) {
      await field(page, name).fill(variable);
      await expect(page.getByRole("alert")).toBeVisible();
    }
    await field(page, name).fill(text);
    await expect(page.getByRole("alert")).toHaveCount(0);
  };
  for (const [name, text, value, path] of [
    ["Major radius R", "phi", phi, ["surface", "a"]],
    ["u to", "3*pi/2", (3 * Math.PI) / 2, ["surface", "uMax"]],
    ["Azimuth α (°)", "180/pi", 180 / Math.PI, ["rays", "azimuth"]],
    ["Elevation β (°)", "-60-e", -60 - Math.E, ["rays", "elevation"]],
    ["Ray length ℓ", "sqrt(2)", Math.SQRT2, ["rays", "length"]],
  ] as const)
    await check(name, text, value, path);
  await page.getByLabel("Light", { exact: true }).selectOption("point");
  for (const [name, text, value, key] of [
    ["Source x", "-pi/4", -Math.PI / 4, "x"],
    ["Source y", "1/e", 1 / Math.E, "y"],
    ["Source z", "2*phi", 2 * phi, "z"],
  ] as const)
    await check(name, text, value, ["rays", "source", key]);
  // An interface's indices, and a receiver's plane, window and center.
  await page.getByLabel("Interaction", { exact: true }).selectOption("refract");
  await page.getByLabel("Receiver", { exact: true }).selectOption("y");
  for (const [name, text, value, path] of [
    ["Index n₁", "sqrt(2)", Math.SQRT2, ["rays", "n1"]],
    ["Index n₂", "phi", phi, ["rays", "n2"]],
    ["Plane at c", "-pi", -Math.PI, ["rays", "receiver", "at"]],
    ["Window size s", "2*e", 2 * Math.E, ["rays", "receiver", "size"]],
    ["Center z", "1/phi", 1 / phi, ["rays", "receiver", "c1"]],
    ["Center x", "-e/2", -Math.E / 2, ["rays", "receiver", "c2"]],
    ["Tilt (°)", "180/pi", 180 / Math.PI, ["rays", "receiver", "tilt"]],
  ] as const)
    await check(name, text, value, path);
});

test("spatial implicit fields share the bounded scalar parser", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await page
    .getByLabel("Spatial definition", { exact: true })
    .selectOption("implicit");
  const stage = page.locator(".spatial-stage");
  // Optional chaining throughout: see spatialConfig.
  const at = async (path: readonly string[]) => {
    let o: unknown = await spatialConfig(stage);
    for (const k of path) o = (o as Record<string, unknown> | undefined)?.[k];
    return o;
  };
  for (const [name, text, value, path] of [
    ["Level c", "e/2", Math.E / 2, ["level"]],
    ["Shape parameter a", "sqrt(3)", Math.sqrt(3), ["a"]],
    ["x from", "-pi/2", -Math.PI / 2, ["box", "xMin"]],
    ["x to", "phi", phi, ["box", "xMax"]],
    ["y from", "-e/2", -Math.E / 2, ["box", "yMin"]],
    ["y to", "sqrt(2)", Math.SQRT2, ["box", "yMax"]],
    ["z from", "-1/phi", -1 / phi, ["box", "zMin"]],
    ["z to", "e/2", Math.E / 2, ["box", "zMax"]],
    ["Normal x", "1/e", 1 / Math.E, ["sections", "normal", "x"]],
    ["Normal y", "phi", phi, ["sections", "normal", "y"]],
    ["Normal z", "pi", Math.PI, ["sections", "normal", "z"]],
    ["First offset d₀", "-1/phi", -1 / phi, ["sections", "from"]],
    ["Last offset d₁", "pi/4", Math.PI / 4, ["sections", "to"]],
  ] as const) {
    await field(page, name).fill(text);
    await expect.poll(() => at(["implicit", ...path])).toBe(value);
    await expect(field(page, name)).toHaveValue(text);
    for (const variable of ["t", "x", "a"]) {
      await field(page, name).fill(variable);
      await expect(page.getByRole("alert")).toBeVisible();
    }
    await field(page, name).fill(text);
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
});

test("spatial ruled shift and rate share the bounded scalar parser", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await page.getByLabel("Construction", { exact: true }).selectOption("ruled");
  const stage = page.locator(".spatial-stage");
  // Optional chaining throughout: see spatialConfig.
  const at = async (path: readonly string[]) => {
    let o: unknown = await spatialConfig(stage);
    for (const k of path) o = (o as Record<string, unknown> | undefined)?.[k];
    return o;
  };
  for (const [name, text, value, path] of [
    ["Shift δ", "-pi/3", -Math.PI / 3, ["ruled", "shift"]],
    ["Rate m", "phi", phi, ["ruled", "rate"]],
  ] as const) {
    await field(page, name).fill(text);
    await expect.poll(() => at(path)).toBe(value);
    await expect(field(page, name)).toHaveValue(text);
    for (const variable of ["t", "x", "a"]) {
      await field(page, name).fill(variable);
      await expect(page.getByRole("alert")).toBeVisible();
    }
    await field(page, name).fill(text);
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
});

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

test("the cut plane's normal and offset share the bounded scalar parser", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await expect(page.locator("#spatial-artwork")).toBeVisible();
  const cut = page.getByRole("group", { name: "Cut away" });
  await cut.getByRole("checkbox", { name: "Cut with a plane" }).check();
  const drawn = async () => {
    const value = await page
      .locator("#spatial-artwork")
      .getAttribute("data-cut");
    return value ? JSON.parse(value).plane : undefined;
  };
  for (const [name, text] of [
    ["Normal x", "phi"],
    ["Normal y", "e"],
    ["Normal z", "-pi"],
    ["Offset d", "pi/4"],
  ] as const) {
    await field(page, name).fill(text);
    await expect(field(page, name)).toHaveValue(text);
  }
  // Only the normal's direction counts.
  const length = Math.hypot(phi, Math.E, Math.PI);
  await expect.poll(drawn).toEqual({
    normal: { x: phi / length, y: Math.E / length, z: -Math.PI / length },
    offset: Math.PI / 4,
  });
  for (const name of ["Normal x", "Normal y", "Normal z", "Offset d"]) {
    for (const variable of ["t", "x", "a"]) {
      await field(page, name).fill(variable);
      await expect(page.getByRole("alert").first()).toContainText(
        `Cut ${name.toLowerCase()}`,
      );
    }
    await field(page, name).fill(name === "Offset d" ? "-1/phi" : "1");
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
  await expect.poll(async () => (await drawn())?.offset).toBe(-1 / phi);
});

test("a cut's other planes share the bounded scalar parser", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await expect(page.locator("#spatial-artwork")).toBeVisible();
  const cut = page.getByRole("group", { name: "Cut away" });
  await cut.getByRole("checkbox", { name: "Cut with a plane" }).check();
  await cut.getByRole("button", { name: "Add a plane" }).click();
  const second = cut.getByRole("group", { name: "Plane 2" });
  const input = (name: string) => second.getByLabel(name, { exact: true });
  const drawn = async () => {
    const value = await page
      .locator("#spatial-artwork")
      .getAttribute("data-cut");
    return value ? JSON.parse(value).others?.[0] : undefined;
  };
  for (const [name, text] of [
    ["Normal x", "phi"],
    ["Normal y", "e"],
    ["Normal z", "-pi"],
    ["Offset d", "pi/4"],
  ] as const) {
    await input(name).fill(text);
    await expect(input(name)).toHaveValue(text);
  }
  const length = Math.hypot(phi, Math.E, Math.PI);
  await expect.poll(drawn).toEqual({
    normal: { x: phi / length, y: Math.E / length, z: -Math.PI / length },
    offset: Math.PI / 4,
  });
  for (const name of ["Normal x", "Normal y", "Normal z", "Offset d"]) {
    for (const variable of ["t", "x", "a"]) {
      await input(name).fill(variable);
      await expect(page.getByRole("alert").first()).toContainText(
        `Cut plane 2 ${name.toLowerCase()}`,
      );
    }
    await input(name).fill(name === "Offset d" ? "-1/phi" : "1");
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
  await expect.poll(async () => (await drawn())?.offset).toBe(-1 / phi);
});

test("the see-through opacity shares the bounded scalar parser", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await expect(page.locator("#spatial-artwork")).toBeVisible();
  const box = page.getByRole("group", { name: "See through" });
  await box.getByLabel("Sheets", { exact: true }).selectOption("through");
  const drawn = async () => {
    const value = await page
      .locator("#spatial-artwork")
      .getAttribute("data-sight");
    return value ? JSON.parse(value).opacity : undefined;
  };
  await field(page, "Opacity α").fill("1/phi^3");
  await expect.poll(drawn).toBe(1 / phi ** 3);
  for (const variable of ["t", "x", "a"]) {
    await field(page, "Opacity α").fill(variable);
    await expect(page.getByRole("alert").first()).toContainText(
      "Sheet opacity α",
    );
  }
  await field(page, "Opacity α").fill("pi/10");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect.poll(drawn).toBe(Math.PI / 10);
});

test("spatial engraving endpoints share scalar expressions and preserve source drafts", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await choosePreset(page, { label: "A knot remembers" });
  const stage = page.locator(".spatial-stage");
  await expect(stage).toHaveAttribute("aria-busy", "false");
  const radius = field(page, "Major radius R");
  await radius.fill("12/5");
  await field(page, "Family from").fill("pi/10");
  await field(page, "Family to").fill("phi/2");
  await page.getByText("Family members", { exact: true }).click();
  await expect
    .poll(async () =>
      JSON.parse((await stage.getAttribute("data-family")) ?? "{}"),
    )
    .toMatchObject({ from: Math.PI / 10, to: phi / 2 });
  await expect(stage).toHaveAttribute("aria-busy", "false");
  await page
    .getByRole("checkbox", { name: "Finite engraving", exact: true })
    .uncheck();
  await expect(radius).toHaveValue("12/5");
  await page
    .getByRole("checkbox", { name: "Finite engraving", exact: true })
    .check();
  await expect(field(page, "Family from")).toHaveValue("pi/10");
  await field(page, "Family to").fill("t");
  await page.getByText("Family members", { exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Copy link", exact: true }),
  ).toBeDisabled();
  await expect(
    field(page, "Family to").locator("..").getByRole("alert"),
  ).toBeVisible();
  // A preset wins over a scalar evaluation begun in the old family.
  await field(page, "Family to").fill("pi/3");
  await choosePreset(page, { label: "Trefoil · (2, 3)" });
  // The trefoil admits no target, so an engraving left on would still show
  // its switch: none appears, before or after the study settles.
  const engraving = page.getByRole("checkbox", {
    name: "Finite engraving",
    exact: true,
  });
  await expect(engraving).toHaveCount(0);
  await expect(stage).toHaveAttribute("aria-busy", "false");
  await expect(engraving).toHaveCount(0);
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

test("the surface workshop's lengths share scalar parsing and preserve overlapping edits", async ({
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
  await page.goto("/?study=3d");
  await choosePreset(page, { label: "The tanglecube" });
  const entry = page
    .locator(".app:visible")
    .getByRole("button", { name: "Make physical…" });
  await entry.click();
  const w = page.getByRole("dialog", { name: "A printable surface" });
  const input = (label: string) => w.getByLabel(label, { exact: true });
  const prepare = w.getByRole("button", { name: /^Prepare (solid|again)$/ });
  const share = w.getByRole("button", { name: "Copy link", exact: true });
  await expect(w.locator(".paths-verdict")).toBeVisible({ timeout: 60_000 });
  await w.getByText("Minimums the checks use", { exact: true }).click();
  await w.getByText("Printer bed", { exact: true }).click();
  // Each length accepts constants and refuses variables, under its field.
  for (const [label, text] of [
    ["Size (mm)", "25*pi"],
    ["Tolerance (mm)", "1/8"],
    ["Cells for printing", "2^6"],
    ["Base thickness (mm)", "e"],
    ["Sink into the base (mm)", "phi"],
    ["Base margin (mm)", "sqrt(10)"],
    ["Minimum wall (mm)", "phi"],
    ["Minimum gap (mm)", "pi/3"],
    ["Finest wall (mm)", "2*0.42"],
    ["Finest gap (mm)", "0.4"],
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
  await input("Minimum gap (mm)").fill("1.25");
  await expect(prepare).toBeEnabled();
  await share.click();
  await expect
    .poll(() => page.evaluate(() => (window as any).copied))
    .toBeTruthy();
  const link: string = await page.evaluate(() => (window as any).copied);
  const { wireStudy } = await import("./study-link-wire");
  const physical = wireStudy(new URL(link).hash.slice(3)).surfacePhysical;
  const phi = (1 + Math.sqrt(5)) / 2;
  expect(physical).toMatchObject({
    size: 24 * Math.PI,
    tolerance: 0.125,
    cells: 64,
    base: { thickness: Math.E, sink: 1.25, margin: Math.sqrt(10) },
    profile: {
      wall: phi,
      gap: 1.25,
      xyDetail: 0.84,
      envelope: [256, 256, 250],
    },
  });
  // An emptied grid is the study's: absent from the settings.
  await input("Cells for printing").fill("");
  await expect(prepare).toBeEnabled();
  await page.evaluate(() => delete (window as any).copied);
  await share.click();
  await expect
    .poll(() => page.evaluate(() => (window as any).copied))
    .toBeTruthy();
  const again = wireStudy(
    new URL(await page.evaluate(() => (window as any).copied)).hash.slice(3),
  ).surfacePhysical;
  expect("cells" in again).toBe(false);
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
