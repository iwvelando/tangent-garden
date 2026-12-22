import { test, expect, type Locator } from "@playwright/test";
import { choosePreset } from "./helpers";
import { errorsStayUnderTheirFields, field, phi } from "./scalar-field-helpers";

// Scalar fields of the 3D notebook, its cut and the surface workshop.
// The parser's contract is in tests/scalar-field-helpers.ts.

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

// Where a refusal is shown is wiring, not parsing (scalar-fields.spec.ts):
// here the coil input's radius and angle, and a cut's normals and offset,
// which the cut's own check also refuses (#904).
for (const width of [1440, 390])
  test(`a refused 3D scalar shows its error under its own field at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/?study=3d");
    await choosePreset(page, { label: "A coiled cord round a trefoil" });
    await expect(page.locator(".spatial-stage")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    expect(await errorsStayUnderTheirFields(page, "3D")).toBeGreaterThanOrEqual(
      2,
    );
    // The cut and the see-through sheets are checked in the browser too. A
    // second plane's fields have names of their own.
    const cut = page.locator(".spatial-cut");
    await cut.getByRole("checkbox", { name: "Cut with a plane" }).check();
    await cut.getByRole("button", { name: "Add a plane" }).click();
    expect(await errorsStayUnderTheirFields(page, "Cut", ".spatial-cut")).toBe(
      8,
    );
    // A value only that check refuses stands under its field as well.
    const second = cut.getByRole("group", { name: "Plane 2" });
    for (const [name, text, message] of [
      ["Normal y", "2e5", "Cut plane 2 normal y: must be within ±100000."],
      ["Offset d", "", "Cut plane 2 offset d: must be a finite number."],
    ]) {
      const input = second.getByLabel(name, { exact: true });
      const was = await input.inputValue();
      await input.fill(text);
      await expect(page.getByRole("alert")).toHaveText([message]);
      await expect(
        second
          .locator(".field")
          .filter({ has: page.getByLabel(name, { exact: true }) })
          .getByRole("alert"),
      ).toHaveText(message);
      await expect(input).toHaveAttribute("aria-invalid", "true");
      await input.fill(was);
      await expect(page.getByRole("alert")).toHaveCount(0);
    }
    // Text that does not parse hides no other refusal: a zero normal is
    // still named at the panel's foot, and another field's under itself.
    await second.getByLabel("Offset d", { exact: true }).fill("t");
    for (const axis of ["x", "y", "z"])
      await second.getByLabel(`Normal ${axis}`, { exact: true }).fill("0");
    await expect(page.getByRole("alert")).toHaveText([
      /^Cut plane 2 offset d: t is not allowed/,
      "Cut plane 2 normal: must not be zero.",
    ]);
    await second.getByLabel("Normal x", { exact: true }).fill("2e5");
    await expect(page.getByRole("alert")).toHaveText([
      "Cut plane 2 normal x: must be within ±100000.",
      /^Cut plane 2 offset d: t is not allowed/,
    ]);
    await second.getByLabel("Normal x", { exact: true }).fill("1");
    await second.getByLabel("Offset d", { exact: true }).fill("0");
    await expect(page.getByRole("alert")).toHaveCount(0);
    await page.getByLabel("Sheets", { exact: true }).selectOption("through");
    const opacity = field(page, "Opacity α");
    for (const [text, message] of [
      ["t", /^Sheet opacity α: t is not allowed/],
      ["0.9", /^Sheet opacity α: must be from 0\.05 to 0\.8\.$/],
    ] as const) {
      await opacity.fill(text);
      await expect(page.getByRole("alert")).toHaveText([message]);
      await expect(
        page.locator(".field").filter({ has: opacity }).getByRole("alert"),
      ).toHaveText(message);
    }
  });
