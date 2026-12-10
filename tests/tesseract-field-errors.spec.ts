import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { tesseractPresets } from "../web/tesseract/presets";
import { fieldLabel } from "../web/tesseract/fields";
import type { TesseractStudy } from "../web/tesseract/link";
import { initialView, type Config } from "../web/tesseract/types";
import { studyHref, writeStudyLink } from "../web/study-link";
import { choosePreset } from "./helpers";

// An error is shown where it can be fixed: under the control it names,
// marked invalid, as the page's one alert. The drawing keeps the previous
// valid study, marked as such, as the 3D notebook does.
const stage = (page: Page) => page.locator(".tesseract-stage");
const textbox = (page: Page, name: string) =>
  page.getByRole("textbox", { name, exact: true });
const control = (page: Page, name: string) =>
  page.getByLabel(name, { exact: true });
const fieldOf = (page: Page, name: string) =>
  page.locator(".field").filter({ has: control(page, name) });
async function settled(page: Page) {
  await expect(stage(page)).toHaveAttribute("aria-busy", "false");
}
const preset = (name: string) =>
  String(tesseractPresets.findIndex((p) => p.name === name));
async function shownAt(page: Page, name: string, text: string | RegExp) {
  await expect(page.getByRole("alert")).toHaveCount(1);
  await expect(fieldOf(page, name).getByRole("alert")).toContainText(text);
  await expect(control(page, name)).toHaveAttribute("aria-invalid", "true");
  await expect(fieldOf(page, name).getByRole("alert")).toBeInViewport({
    ratio: 1,
  });
  await expect(page.locator("#tesseract-artwork")).toBeVisible();
  await expect(stage(page).locator(".stale-study")).toHaveText(
    "Previous valid study",
  );
  await expect(stage(page).locator(".error")).toHaveCount(0);
}

for (const [width, height] of [
  [1440, 1000],
  [390, 844],
] as const)
  test(`an engine error appears under the field it names (${width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/?study=4d");
    await choosePreset(page, preset("Beside the wall"));
    await settled(page);
    // Its pair neighbor does not move: compared with the field itself,
    // since the page may scroll to bring the error into view.
    const offset = async () => {
      const a = (await textbox(page, "Inner radius a").boundingBox())!;
      const b = (await textbox(page, "Outer radius b").boundingBox())!;
      return [a.x - b.x, a.y - b.y, a.width, a.height];
    };
    const before = await offset();
    await textbox(page, "Outer radius b").fill("0.5");
    await shownAt(page, "Outer radius b", "must exceed a");
    expect(await offset()).toEqual(before);
    await textbox(page, "Outer radius b").fill("2");
    await settled(page);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(control(page, "Outer radius b")).not.toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

test("a constant that does not parse is shown under its field", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?study=4d");
  await settled(page);
  await textbox(page, "xw angle").fill("t");
  await shownAt(page, "xw angle", /t/);
});

test("an error naming no field appears under the control just changed", async ({
  page,
}) => {
  await page.goto("/?study=4d");
  await choosePreset(page, preset("Beside the wall"));
  await settled(page);
  // The outside point's radius must exceed b: a limit of the two together.
  await textbox(page, "Outer radius b").fill("4");
  await shownAt(page, "Outer radius b", "Outside point radius");
});

// Every field the engine names in a validation error has a control that
// shows the error: each study is opened from a link, with one field out of
// range, and its error must stand under the control with this label. The
// labels are written out here, not derived from the notebook's own table
// (web/tesseract/fields.ts).
type Case = [
  field: string,
  preset: (c: Config) => boolean,
  change: (c: Config) => void,
  label: string,
];
const object = (o: Config["object"], mode?: Config["mode"]) => (c: Config) =>
  c.object === o && (!mode || c.mode === mode);
const cases: Case[] = [
  // A quaternion Julia slice's own fields (engine4/quaternion), with its
  // whole c's limit shown under the group's first part.
  [
    "quaternion.c",
    object("quaternion"),
    (c) => (c.quaternion!.c = [3, 3, 0, 0]),
    "Parameter c 1",
  ],
  [
    "quaternion.window",
    object("quaternion"),
    (c) => (c.quaternion!.window = 0),
    "Window half-width",
  ],
  [
    "quaternion.cells",
    object("quaternion"),
    (c) => (c.quaternion!.cells = 15),
    "Grid cells per side",
  ],
  [
    "quaternion.cells",
    object("quaternion"),
    (c) => (c.quaternion!.cells = 64.5),
    "Grid cells per side",
  ],
  [
    "quaternion.cap",
    object("quaternion"),
    (c) => (c.quaternion!.cap = 3000),
    "Iterations per sample",
  ],
  [
    "quaternion.level",
    object("quaternion"),
    (c) => (c.quaternion!.level = 254),
    "Shell level N",
  ],
  [
    "quaternion.sections",
    object("quaternion"),
    (c) => (c.quaternion!.sections = 26),
    "Sections",
  ],
  [
    "quaternion.orbit",
    object("quaternion"),
    (c) => (c.quaternion!.orbit = 2),
    "Circle radius",
  ],
  ["slice", object("quaternion"), (c) => (c.slice = 9), "Slice offset h"],
  ["angles.3", object("quaternion"), (c) => (c.angles[3] = 2e6), "xw angle"],
  ["root.radius", object("root"), (c) => (c.root!.radius = 5), "Radius r"],
  [
    "root.offset",
    object("root"),
    (c) => (c.root!.offset = 1.02),
    "Center offset",
  ],
  [
    "root.direction",
    object("root"),
    (c) => (c.root!.direction = 7),
    "Center direction",
  ],
  ["root.from", object("root"), (c) => (c.root!.from = -1), "Trace start"],
  ["root.to", object("root"), (c) => (c.root!.to = 13), "Trace end"],
  // A higher root: a fractional degree, a turn beyond its roots, the minus
  // sheet at odd degree (not a root there) and an end past 2πn.
  ["root.degree", object("root"), (c) => (c.root!.degree = 2.5), "Degree n"],
  [
    "root.branch",
    object("root"),
    (c) => {
      c.root!.degree = 3;
      c.root!.branch = 4;
    },
    "Initial sheet",
  ],
  [
    "root.sheet",
    object("root"),
    (c) => {
      c.root!.degree = 3;
      c.root!.sheet = "minus";
    },
    "Initial sheet",
  ],
  [
    "root.to",
    object("root"),
    (c) => {
      c.root!.degree = 3;
      c.root!.to = 7 * Math.PI;
    },
    "Trace end",
  ],
  // A noncircular source path: its own fields, its terms under Source
  // path, a pass through 0 under Center offset and a journey over budget
  // under Path intervals.
  [
    "root.frequency",
    object("root"),
    (c) => Object.assign(c.root!, { path: "ripple", frequency: 2.5 }),
    "Frequency m",
  ],
  [
    "root.offset",
    object("root"),
    (c) => Object.assign(c.root!, { path: "ripple", ripple: 1, frequency: 2 }),
    "Center offset",
  ],
  [
    "root.terms",
    object("root"),
    (c) => Object.assign(c.root!, { path: "fourier", terms: [] }),
    "Source path",
  ],
  [
    "root.terms.1.frequency",
    object("root"),
    (c) =>
      Object.assign(c.root!, {
        path: "fourier",
        terms: [
          { frequency: 1, radius: 1, phase: 0 },
          { frequency: 0.5, radius: 0.2, phase: 0 },
        ],
      }),
    "Source path",
  ],
  [
    "samples",
    object("root"),
    (c) => {
      c.samples = 4096;
      Object.assign(c.root!, {
        path: "fourier",
        terms: [
          { frequency: 1, radius: 1, phase: 0 },
          { frequency: 64, radius: 0.5, phase: 0 },
        ],
      });
    },
    "Path intervals",
  ],
  ["samples", object("root"), (c) => (c.samples = 63), "Path intervals"],
  ["samples", object("root"), (c) => (c.samples = 64.5), "Path intervals"],
  [
    "angles.4",
    object("tesseract", "perspective"),
    (c) => (c.angles[4] = 2e6),
    "yw angle",
  ],
  [
    "distance",
    object("tesseract", "perspective"),
    (c) => (c.distance = 2),
    "4D eye distance",
  ],
  [
    "grid",
    object("tesseract", "perspective"),
    (c) => (c.grid = 13),
    "Face grid lines",
  ],
  [
    "clip",
    object("tesseract", "stereo"),
    (c) => (c.clip = 1),
    "Projection window radius",
  ],
  [
    "samples",
    object("tesseract", "stereo"),
    (c) => (c.samples = 7),
    "Arc samples",
  ],
  [
    "slice",
    object("tesseract", "section"),
    (c) => (c.slice = 4.1),
    "Slice offset h",
  ],
  [
    "spread",
    object("tesseract", "section"),
    (c) => (c.spread = 5),
    "Section spread",
  ],
  [
    "count",
    object("tesseract", "section"),
    (c) => (c.count = 26),
    "Section count",
  ],
  ["radius", object("ball"), (c) => (c.radius = 0), "4-ball radius R"],
  ["tube", object("tube"), (c) => (c.tube = 9), "Tube radius r"],
  ["curves", object("ball"), (c) => (c.curves = 2), "Curves per direction"],
  // Whole-number counts are checked in the worker, before Go.
  ["curves", object("ball"), (c) => (c.curves = 4.5), "Curves per direction"],
  ["samples", object("lift"), (c) => (c.samples = 40.5), "Thread samples"],
  ["count", object("weave"), (c) => (c.count = 2.5), "Latitudes"],
  ["samples", object("tube"), (c) => (c.samples = 300), "Curve samples"],
  ["slice", object("ball"), (c) => (c.slice = 99), "Slice offset h"],
  ["count", object("tube"), (c) => (c.count = 0), "Section count"],
  [
    "lift.center.1",
    object("lift"),
    (c) => (c.lift!.center[1] = 21),
    "Lift center y",
  ],
  [
    "lift.support",
    object("lift"),
    (c) => (c.lift!.support = 0),
    "Lift support radius L",
  ],
  [
    "lift.height",
    object("lift"),
    (c) => (c.lift!.height = 11),
    "Lift height A",
  ],
  ["lift.to.0", object("lift"), (c) => (c.lift!.to[0] = -30), "Drift end x"],
  [
    "lift.radiusFrom",
    object("lift"),
    (c) => (c.lift!.radiusFrom = 21),
    "Support start",
  ],
  ["samples", object("lift"), (c) => (c.samples = 7), "Thread samples"],
  [
    "bypass.inner",
    object("bypass"),
    (c) => (c.bypass!.inner = 0),
    "Inner radius a",
  ],
  [
    "bypass.extent",
    object("bypass"),
    (c) => (c.bypass!.extent = 6),
    "Fourth-coordinate extent ε",
  ],
  [
    "bypass.height",
    object("bypass"),
    (c) => (c.bypass!.height = -1),
    "Route height H",
  ],
  [
    "bypass.position",
    object("bypass"),
    (c) => (c.bypass!.position = 2),
    "Route position s",
  ],
  [
    "bypass.outside.2",
    object("bypass"),
    (c) => (c.bypass!.outside[2] = 21),
    "Outside point z",
  ],
  [
    "bypass.w2",
    object("bypass"),
    (c) => (c.bypass!.w2 = 21),
    "Second comparison w",
  ],
  ["samples", object("bypass"), (c) => (c.samples = 300), "Shell samples"],
  ["count", object("weave"), (c) => (c.count = 10), "Latitudes"],
  [
    "curves",
    (c) => c.weave?.family === "tori",
    (c) => (c.curves = 0),
    "Curves per direction",
  ],
  [
    "curves",
    (c) => c.weave?.family === "fibers",
    (c) => (c.curves = 17),
    "Fibers per latitude",
  ],
  ["samples", object("weave"), (c) => (c.samples = 7), "Arc samples"],
  ["clip", object("weave"), (c) => (c.clip = 13), "Projection window radius"],
  [
    "weave.spread",
    (c) => c.object === "weave" && c.count > 1,
    (c) => (c.weave!.spread = 2),
    "Latitude spread",
  ],
  [
    "weave.alpha",
    object("weave"),
    (c) => (c.weave!.alpha = 1.6),
    "Central latitude α",
  ],
  [
    "weave.alphaTo",
    object("weave"),
    (c) => (c.weave!.alphaTo = 1.6),
    "Latitude end",
  ],
  ["angles.3", object("weave"), (c) => (c.angles[3] = 2e6), "xw angle"],
  // Base sphere and fibers names its own counts and selection, and keeps
  // the projection window.
  [
    "curves",
    object("weave", "paired"),
    (c) => (c.curves = 65),
    "Fibers on the latitude",
  ],
  [
    "weave.selected",
    object("weave", "paired"),
    (c) => (c.weave!.selected = 20),
    "Selected fiber",
  ],
  [
    "clip",
    object("weave", "paired"),
    (c) => (c.clip = 1),
    "Projection window radius",
  ],
  [
    "weave.alpha",
    object("weave", "paired"),
    (c) => (c.weave!.alpha = -1),
    "Central latitude α",
  ],
  // The worker checks whole numbers before Go; the latitude count, which
  // the paired view does not use, cannot block it.
  [
    "weave.selected",
    object("weave", "paired"),
    (c) => {
      c.weave!.selected = 2.5;
      c.count = 2.5;
    },
    "Selected fiber",
  ],
  [
    "curves",
    object("weave", "paired"),
    (c) => (c.curves = 4.5),
    "Fibers on the latitude",
  ],
  [
    "weave.amplitude",
    (c) => c.weave?.path === "flower",
    (c) => {
      c.weave!.amplitude = -0.1;
    },
    "Flower amplitude A",
  ],
  [
    "weave.petals",
    (c) => c.weave?.path === "flower",
    (c) => {
      c.weave!.petals = 0;
    },
    "Petals",
  ],
  [
    "weave.petals",
    (c) => c.weave?.path === "flower",
    (c) => {
      c.weave!.petals = 2.5;
    },
    "Petals",
  ],
  [
    "curves",
    (c) => c.weave?.path === "flower",
    (c) => {
      c.curves = 65;
    },
    "Fibers on the flower",
  ],
  // A carried point's starting phase.
  [
    "weave.phase",
    (c) => !!c.weave?.transport,
    (c) => (c.weave!.phase = 1e6),
    "Starting phase φ₀",
  ],
  // A neighborhood's width and fiber count, and the path's count, which
  // under a neighborhood names its points.
  [
    "weave.width",
    (c) => c.weave?.sampling === "neighborhood",
    (c) => (c.weave!.width = 0),
    "Neighborhood width",
  ],
  [
    "weave.width",
    (c) => c.weave?.sampling === "neighborhood",
    (c) => (c.weave!.width = 1.5),
    "Neighborhood width",
  ],
  [
    "weave.nearby",
    (c) => c.weave?.sampling === "neighborhood",
    (c) => (c.weave!.nearby = 2.5),
    "Fibers in the neighborhood",
  ],
  [
    "weave.nearby",
    (c) => c.weave?.sampling === "neighborhood",
    (c) => (c.weave!.nearby = 33),
    "Fibers in the neighborhood",
  ],
  [
    "curves",
    (c) => c.weave?.sampling === "neighborhood",
    (c) => (c.curves = 65),
    "Points on the Lissajous curve",
  ],
  // The 24-cell: a fractional cell is refused by the worker, by name, and
  // its rotation fields are the shared angle controls.
  [
    "cell24.selected",
    object("cell24"),
    (c) => (c.cell24!.selected = 2.5),
    "Selected cell",
  ],
  ["angles.1", object("cell24"), (c) => (c.angles[1] = 2e6), "xz angle"],
  [
    "distance",
    (c) => c.object === "cell24" && c.mode === "perspective",
    (c) => (c.distance = 2),
    "4D eye distance",
  ],
  [
    "count",
    (c) => c.object === "cell24" && c.mode === "section",
    (c) => (c.count = 2.5),
    "Section count",
  ],
  [
    "count",
    (c) => c.object === "cell24" && c.mode === "section",
    (c) => (c.count = 26),
    "Section count",
  ],
  [
    "slice",
    (c) => c.object === "cell24" && c.mode === "section",
    (c) => (c.slice = 2.9),
    "Slice offset h",
  ],
  [
    "spread",
    (c) => c.object === "cell24" && c.mode === "section",
    (c) => (c.spread = 2.9),
    "Section spread",
  ],
  // The tesseract and its 16-cell, under its own selection label and the
  // tesseract's radius-2 limits.
  [
    "cell16.selected",
    object("cell16"),
    (c) => (c.cell16!.selected = 1.5),
    "Selected cube",
  ],
  [
    "distance",
    (c) => c.object === "cell16" && c.mode === "perspective",
    (c) => (c.distance = 2),
    "4D eye distance",
  ],
  [
    "slice",
    (c) => c.object === "cell16" && c.mode === "section",
    (c) => (c.slice = 4.1),
    "Slice offset h",
  ],
  [
    "spread",
    (c) => c.object === "cell16" && c.mode === "section",
    (c) => (c.spread = 4.1),
    "Section spread",
  ],
];

const study = (
  config: Config,
  motion: TesseractStudy["motion"],
  phrase?: TesseractStudy["phrase"],
) =>
  ({
    config,
    // A phrase example's link carries its phrase.
    ...(phrase ? { phrase } : {}),
    layers: { edges: true, guides: true, faces: true, selectedSection: 0 },
    view: initialView,
    diagramView: initialView,
    motion,
    duration: 12,
  }) satisfies TesseractStudy;

test("validation errors stand under the control they name", async ({
  page,
}) => {
  test.setTimeout(120_000);
  for (const [path, which, change, label] of cases) {
    const found = tesseractPresets.find((p) => which(p.config));
    expect(found, path).toBeDefined();
    const config = structuredClone(found!.config);
    change(config);
    const token = await writeStudyLink(
      "4d",
      study(config, found!.motion, found!.phrase),
    );
    await page.goto("about:blank");
    await page.goto(
      studyHref("http://localhost/?study=4d", "4d", token).replace(
        "http://localhost",
        "",
      ),
    );
    await expect(page.getByRole("alert"), path).toHaveCount(1);
    const field = page.locator(".field").filter({
      has: page.locator(".field-label > label").getByText(label, {
        exact: true,
      }),
    });
    await expect(
      field.getByRole("alert"),
      `${path} under ${label}`,
    ).toHaveCount(1);
    await expect(
      field.locator("input, select, textarea").first(),
      path,
    ).toHaveAttribute("aria-invalid", "true");
  }
});

// Every field the engine's own validation table names (engine4's
// fielderror_test.go) has a control, for the object it belongs to.
test("every field the engine names has a control", () => {
  const go = readFileSync("engine4/fielderror_test.go", "utf8");
  const rows = [
    ...go.matchAll(
      /^\t\t\{"([^"]+)", "([^"]+)", func\(\) Request \{ (?:q := |return )?(\w+)/gm,
    ),
  ];
  expect(rows.length).toBeGreaterThan(40);
  const builders: Record<string, Config["object"]> = {
    request: "tesseract",
    section: "tesseract",
    curvedRequest: "ball",
    weaving: "weave",
    paired: "weave",
    lift: "lift",
    route: "bypass",
    cell24Request: "cell24",
    cell24Perspective: "cell24",
    cell16Request: "cell16",
    root: "root",
  };
  for (const [, name, path, builder] of rows) {
    const o =
      /curvedRequest/.test(builder) && /tube/.test(name)
        ? "tube"
        : builders[builder];
    expect(o, name).toBeDefined();
    const config = structuredClone(
      tesseractPresets.find(
        (p) =>
          p.config.object === o &&
          (builder !== "paired" || p.config.mode === "paired"),
      )!.config,
    );
    expect(fieldLabel(config, path), `${name}: ${path}`).toEqual(
      expect.any(String),
    );
  }
});

// Every field the quaternion engine's validation table names has a
// control, but the attempts in all and the vertex search, which are the
// engine's own and never the study's.
test("every field the quaternion engine names has a control", () => {
  const go = readFileSync("engine4/quaternion/slice_test.go", "utf8");
  const rows = [...go.matchAll(/^\t\t\{"([^"]+)", func\(q \*Request\)/gm)];
  expect(rows.length).toBeGreaterThan(10);
  const config = structuredClone(
    tesseractPresets.find((p) => p.config.object === "quaternion")!.config,
  );
  for (const [, field] of rows) {
    if (field === "budget" || field === "solve") continue;
    const path = /^(angles|slice)/.test(field) ? field : `quaternion.${field}`;
    expect(fieldLabel(config, path), path).toEqual(expect.any(String));
  }
});

const openedStudy = async (
  page: Page,
  which: (c: Config) => boolean,
  change: (c: Config) => void,
) => {
  const found = tesseractPresets.find((p) => which(p.config))!;
  const config = structuredClone(found.config);
  change(config);
  const token = await writeStudyLink(
    "4d",
    study(config, found.motion, found.phrase),
  );
  await page.goto(
    studyHref("http://localhost/?study=4d", "4d", token).replace(
      "http://localhost",
      "",
    ),
  );
};

// With no valid study yet, the drawing asks for one.
test("a study opened invalid asks for its definition", async ({ page }) => {
  await openedStudy(page, object("bypass"), (c) => (c.bypass!.inner = 0));
  await expect(page.getByRole("alert")).toHaveCount(1);
  await expect(fieldOf(page, "Inner radius a").getByRole("alert")).toHaveCount(
    1,
  );
  await expect(stage(page)).toContainText(
    "Check the study definition to begin.",
  );
  await expect(stage(page).getByRole("alert")).toHaveCount(0);
});

// An error that no field shows stands after the study's controls, compact,
// never over the drawing.
for (const [width, height] of [
  [1440, 1000],
  [390, 844],
] as const)
  test(`an error no field shows stands after the controls, in view (${width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await openedStudy(
      page,
      object("bypass"),
      (c) => (c.bypass!.outside = [1.5, 0, 0]),
    );
    const alert = page.getByRole("alert");
    await expect(alert).toHaveCount(1);
    await expect(alert).toContainText("Outside point radius");
    await expect(page.locator("aside").getByRole("alert")).toHaveCount(1);
    await expect(page.locator(".field").getByRole("alert")).toHaveCount(0);
    expect((await alert.boundingBox())!.height).toBeLessThan(120);
    // Brought into view, wherever the controls end.
    // Whole, and clear of the screen's edge.
    await expect(alert).toBeInViewport({ ratio: 1 });
    const box = (await alert.boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(
      page.viewportSize()!.height - 16,
    );
    // On a desktop only the sidebar scrolls; the drawing stays put.
    if (width > 700) expect(await page.evaluate(() => window.scrollY)).toBe(0);
  });
