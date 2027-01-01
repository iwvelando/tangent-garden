import { test, expect, type Locator, type Page } from "@playwright/test";
import { defaultZoetrope } from "../web/zoetrope/model";
import { defaultZoetropePhysical } from "../web/zoetrope/physical";
import { defaultOloid } from "../web/oloid/model";
import { defaultOloidPhysical } from "../web/oloid/physical";
import { defaultPathPhysical } from "../web/paths/model";
import { planarStudy, presetStudy } from "../web/planar-link";
import { defaultNewton } from "../web/newton/study";
import { presets } from "../web/presets";
import {
  defaultMenger,
  defaultRecursivePhysical,
} from "../web/recursive-solid/model";
import { openingBands } from "../web/relief/colors";
import { openingField } from "../web/relief/field";
import { openingHistory } from "../web/relief/history";
import { defaultShorten } from "../web/shorten/model";
import { defaultLoom } from "../web/loom/model";
import { openingDiptych } from "../web/relief/diptych";
import { contourSettings, escapeRelief } from "../web/relief/fractal";
import { defaultMount } from "../web/relief/keyhole";
import { receivesLight } from "../web/relief/formats";
import { defaultRelief } from "../web/relief/model";
import { defaultSectionPhysical } from "../web/sections/model";
import {
  spatialStudy,
  presetStudy as spatialPreset,
} from "../web/spatial/link";
import { LinkError, settleStudy, writeStudyLink } from "../web/study-link";
import { defaultSurfacePhysical, studySurface } from "../web/surfaces/model";
import {
  tesseractStudy,
  presetStudy as fourPreset,
} from "../web/tesseract/link";
import { spatialPresets } from "../web/spatial/presets";
import { defaultEscape } from "../web/escape/study";
import { defaultGarden } from "../web/garden/model";
import { defaultRecursive } from "../web/recursive/model";
import { defaultThreeBody } from "../web/threebody/model";
import { defaultSpaceStudy } from "../web/threebody/space-model";
import { wireStudy } from "./study-link-wire";

// What a link carries of the settings a notebook keeps for Make physical
// (#933). A workshop left with a field blank, or past what a link allows, keeps
// it, so that it can say so; the notebook's own link must open all the same,
// and the workshop's must name the field.

const relief = {
  ...defaultRelief("curve"),
  disk: { x: 0, y: 0, radius: 1 },
  tolerance: 0.1,
  grid: 0.3,
  mount: { ...defaultMount(), seat: [0, 20] as [number, number], spread: 40 },
  climb: { high: 9, levels: 6, colors: openingBands(6) },
  density: { blur: 2, high: 6, full: 3 },
};
const history = {
  ...defaultPathPhysical("spatial"),
  history: { start: 0, end: 5, lift: 1 },
};
const chase = presets.findIndex(
  (p) => p.title === "Seven pursuers & an evolute",
);
const swing = presets.findIndex((p) => p.title === "Pendulum phase portrait");
const clifford = presets.findIndex((p) => p.title === "Clifford attractor");
const cassini = presets.findIndex(
  (p) => p.title === "Cassini ovals & the lemniscate",
);
const surface = spatialPresets.findIndex((p) => studySurface(p.config));
const flown = spatialPresets.findIndex((p) => p.name === "Two Wings of Chaos");
const chased = spatialPresets.findIndex(
  (p) => p.name === "A whirlpool of eight pursuers",
);
const engraved = spatialPresets.findIndex((p) => p.name === "A knot remembers");
const lit = spatialPresets.findIndex((p) => receivesLight(p.config));
const contour = contourSettings(
  escapeRelief(defaultEscape, "Set").draft as never,
);
const groups: [
  string,
  "2d" | "3d" | "4d",
  (physical: unknown) => object,
  object,
][] = [
  ["physical", "2d", (physical) => ({ ...presetStudy(0), physical }), relief],
  [
    "physical",
    "2d",
    (physical) => ({ ...presetStudy(cassini), physical }),
    {
      ...defaultRelief("field"),
      field: {
        ...openingField(presets[cassini].config, undefined, true),
        riser: "foot",
        chamfer: 3,
      },
    },
  ],
  [
    "physical",
    "2d",
    (physical) => ({ ...presetStudy(chase), physical }),
    {
      ...defaultRelief("pursuit"),
      climb: { high: 9, from: 0.5, to: 2, levels: 4, riser: "foot" },
    },
  ],
  [
    "physical",
    "2d",
    (physical) => ({ ...presetStudy(swing), physical }),
    {
      ...defaultRelief("flow"),
      climb: { high: 9, from: -0.5, to: 2, flow: "speed", fullSpeed: 2 },
    },
  ],
  [
    "physical",
    "2d",
    (physical) => ({ ...presetStudy(clifford), physical }),
    {
      ...defaultRelief("attractor"),
      visits: {
        high: 9,
        blur: 2,
        contrast: 3,
        full: 40,
        iterates: 500_000,
        terraces: 4,
      },
    },
  ],
  [
    "newton.physical",
    "2d",
    (physical) => ({
      ...presetStudy(0),
      newton: { ...defaultNewton, physical },
    }),
    {
      ...defaultRelief("newton"),
      basins: {
        reading: "steps",
        high: 9,
        width: 3,
        blur: 2,
        from: 1,
        full: 12,
        unsettled: "floor",
        terraces: 4,
      },
    },
  ],
  [
    "garden.physical",
    "2d",
    (physical) => ({
      ...presetStudy(0),
      garden: { ...defaultGarden, physical },
    }),
    {
      ...defaultRelief("garden"),
      births: { order: "down", layers: 3, colors: openingBands(4) },
    },
  ],
  [
    "shorten.physical",
    "2d",
    (physical) => ({
      ...presetStudy(0),
      shorten: { ...defaultShorten, physical },
    }),
    {
      ...defaultRelief("loop"),
      history: {
        ...openingHistory,
        start: "share",
        from: 0.1,
        riser: "foot",
        chamfer: 3,
      },
    },
  ],
  [
    "loom.physical",
    "2d",
    (physical) => ({
      ...presetStudy(0),
      loom: { ...defaultLoom(presetStudy(0).config), physical },
    }),
    {
      ...defaultRelief("loom"),
      diptych: {
        ...openingDiptych(),
        levels: 4,
        riser: "foot",
        chamfer: 3,
        image: { x: 1, y: -2, radius: 3 },
      },
    },
  ],
  [
    "escape.physical",
    "2d",
    (physical) => ({
      ...presetStudy(0),
      escape: { ...defaultEscape, physical },
    }),
    {
      ...defaultRelief("fractal"),
      contour: { ...contour, rise: { layers: 2, colors: { filaments: 3 } } },
    },
  ],
  [
    "recursive.physical",
    "2d",
    (physical) => ({
      ...presetStudy(0),
      recursive: { ...defaultRecursive, physical },
    }),
    defaultRelief("fractal"),
  ],
  [
    "threeBody.physical",
    "2d",
    (physical) => ({
      ...presetStudy(0),
      threeBody: { ...defaultThreeBody, physical },
    }),
    history,
  ],
  [
    "threeBody.zoetrope",
    "2d",
    (zoetrope) => ({
      ...presetStudy(0),
      threeBody: { ...defaultThreeBody, zoetrope },
    }),
    { ...defaultZoetrope, physical: defaultZoetropePhysical },
  ],
  [
    "physical",
    "3d",
    (physical) => ({ ...spatialPreset(0), physical }),
    defaultPathPhysical("spatial"),
  ],
  // A printed flight's interval, tilt, disk and posts (#794).
  [
    "physical",
    "3d",
    (physical) => ({ ...spatialPreset(flown), physical }),
    spatialPresets[flown].physical!,
  ],
  // A printed chase's interval and disk, its paths apart and separate (#795).
  [
    "physical",
    "3d",
    (physical) => ({ ...spatialPreset(chased), physical }),
    {
      ...spatialPresets[chased].physical!,
      flight: { ...spatialPresets[chased].physical!.flight!, meet: "apart" },
      separate: { fit: 0.15, end: 0.2 },
    },
  ],
  // A printed engraving's members, ties and disk (#796).
  [
    "physical",
    "3d",
    (physical) => ({ ...spatialPreset(engraved), physical }),
    {
      ...spatialPresets[engraved].physical!,
      family: {
        print: "members",
        meet: "apart",
        ties: { count: 3, start: 1, diameter: 3 },
      },
    },
  ],
  [
    "surfacePhysical",
    "3d",
    (surfacePhysical) => ({ ...spatialPreset(surface), surfacePhysical }),
    defaultSurfacePhysical(studySurface(spatialPresets[surface].config)!),
  ],
  [
    "lightPhysical",
    "3d",
    (lightPhysical) => ({ ...spatialPreset(lit), lightPhysical }),
    {
      ...defaultRelief("receiver"),
      light: {
        high: 9,
        blur: 2,
        transfer: "log",
        contrast: 0.5,
        full: 12,
        levels: 6,
        terraces: 4,
      },
    },
  ],
  [
    "threeBody.physical",
    "3d",
    (physical) => ({
      ...spatialPreset(0),
      threeBody: { ...defaultSpaceStudy, physical },
    }),
    { ...defaultPathPhysical("spatial"), history: { start: 0, end: 5 } },
  ],
  [
    "recursiveSolid.physical",
    "3d",
    (physical) => ({
      ...spatialPreset(0),
      recursiveSolid: { ...defaultMenger, physical },
    }),
    defaultRecursivePhysical(2),
  ],
  [
    "oloid.physical",
    "3d",
    (physical) => ({
      ...spatialPreset(0),
      oloid: { ...defaultOloid, physical },
    }),
    defaultOloidPhysical,
  ],
  [
    "physical",
    "4d",
    (physical) => ({ ...fourPreset(0), physical }),
    defaultPathPhysical("weave"),
  ],
  [
    "sectionPhysical",
    "4d",
    (sectionPhysical) => ({ ...fourPreset(0), sectionPhysical }),
    defaultSectionPhysical(),
  ],
];
const readers = { "2d": planarStudy, "3d": spatialStudy, "4d": tesseractStudy };

// Every number in a group, by the way to it.
const numbers = (v: unknown, at: (string | number)[] = []): (typeof at)[] =>
  typeof v === "number"
    ? [at]
    : typeof v === "object" && v !== null
      ? Object.entries(v).flatMap(([k, x]) =>
          numbers(x, [...at, Array.isArray(v) ? Number(k) : k]),
        )
      : [];
const withNumber = (v: object, at: (string | number)[], value: number) => {
  const out = structuredClone(v) as any;
  at.slice(0, -1).reduce((o, k) => o[k], out)[at.at(-1)!] = value;
  return out;
};

test("every kept workshop value that a link refuses is settled in the link alone", () => {
  let settled = 0;
  for (const [path, notebook, study, opening] of groups) {
    const read = readers[notebook] as (v: unknown) => unknown;
    const name = `${notebook} ${path}`;
    // The group is one its notebook reads, and is kept as it is.
    const whole = study(opening);
    expect(() => read(whole), name).not.toThrow();
    expect(settleStudy(notebook, whole), name).toEqual(whole);
    for (const at of numbers(opening))
      for (const bad of [NaN, 1e12, -1e12]) {
        const left = withNumber(opening, at, bad);
        const kept = structuredClone(study(left));
        let refused = false;
        try {
          read(study(left));
        } catch (e) {
          refused = e instanceof LinkError;
        }
        const out = settleStudy(notebook, study(left));
        const where = `${name} ${at.join(".")} = ${bad}`;
        expect(() => read(out), where).not.toThrow();
        // What was entered stays where it was entered.
        expect(study(left), where).toEqual(kept);
        if (!refused) expect(out, where).toEqual(study(left));
        else settled++;
        // The workshop's own link names it instead.
        if (refused)
          expect(
            () => settleStudy(notebook, study({ ...left, open: true })),
            where,
          ).toThrow(LinkError);
      }
  }
  expect(settled).toBeGreaterThan(300);
});

test("a settled value opens as its workshop would, and nothing beside it changes", () => {
  const of = (physical: unknown) =>
    (settleStudy("2d", { ...presetStudy(0), physical }) as any).physical;
  expect(of({ ...relief, diameter: NaN, line: 3 })).toEqual({
    ...relief,
    diameter: 120,
    line: 3,
  });
  // A disk is whole or the whole drawing.
  const { disk: _, ...automatic } = relief;
  expect(of({ ...relief, disk: { x: 1, y: NaN, radius: 2 } })).toEqual(
    automatic,
  );
  expect(of({ ...relief, density: { blur: NaN, high: 4 } }).density).toEqual({
    blur: 2,
    high: 4,
  });
  expect(of({ ...relief, climb: { high: NaN, levels: 3 } }).climb).toEqual({
    high: 9.2,
    levels: 3,
  });
  // Several at once, each on its own.
  expect(of({ ...relief, floor: NaN, relief: 1e9, grid: NaN })).toEqual(
    (({ grid: _, ...r }) => ({ ...r, floor: 1.6, relief: 1.2 }))(relief),
  );
  // A refusal elsewhere in the study is not this one's to settle.
  const bent = { ...presetStudy(0), length: 1e99, physical: relief };
  expect(settleStudy("2d", bent)).toEqual(bent);
});

const workshop = (page: Page) =>
  page.getByRole("dialog", { name: "A printable relief" });
const copy = async (page: Page, from: Locator | Page) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await from.getByRole("button", { name: "Copy link" }).click();
};
const linked = async (page: Page) => {
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain("#s=");
  return new URL(await page.evaluate(() => navigator.clipboard.readText()));
};

test("a contour left with a blank diameter still links from its notebook, and keeps the blank", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto(
    `/?study=2d#s=${await writeStudyLink("2d", { ...presetStudy(0), escape: { ...defaultEscape, physical: { ...defaultRelief("fractal"), contour: { ...contour, across: 640 }, open: true } } })}`,
  );
  const w = workshop(page);
  const diameter = w.getByLabel("Diameter (mm)", { exact: true });
  await expect(diameter).toHaveValue("120", { timeout: 60_000 });
  await diameter.fill("");
  await diameter.blur();
  await expect(w.getByRole("button", { name: "Copy link" })).toBeDisabled();
  await w.getByRole("button", { name: "Return to study" }).click();
  const notebook = page.getByRole("dialog").filter({
    has: page.getByRole("button", { name: "Make physical…" }),
  });
  await copy(page, notebook);
  const url = await linked(page);
  expect((wireStudy(url.hash.slice(3)) as any).escape.physical.diameter).toBe(
    120,
  );
  // The workshop still says what is missing.
  await notebook.getByRole("button", { name: "Make physical…" }).click();
  await expect(diameter).toHaveValue("");
  await expect(diameter).toHaveAttribute("aria-invalid", "true");
  await page.goto("about:blank");
  await page.goto(url.pathname + url.search + url.hash);
  await expect(
    page.getByRole("button", { name: "Make physical…" }).last(),
  ).toBeEnabled({ timeout: 60_000 });
  await expect(page.getByText("This link couldn’t be opened.")).toHaveCount(0);
});

test("a planar study does the same, and the workshop's own link names a value past its range", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await page.getByRole("button", { name: "Make physical…" }).click();
  const w = workshop(page);
  await expect(w.getByRole("status")).toContainText("Prepared", {
    timeout: 60_000,
  });
  const diameter = w.getByLabel("Diameter (mm)", { exact: true });
  await diameter.fill("1e9");
  await diameter.blur();
  await copy(page, w);
  await expect(w.getByRole("alert")).toHaveText(
    "Diameter (mm) must be from 10 to 300.",
  );
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("");
  await diameter.fill("150");
  await diameter.blur();
  await w.getByText("Minimums the checks use", { exact: true }).click();
  const wall = w.getByLabel("Minimum wall (mm)", { exact: true });
  await wall.fill("");
  await wall.blur();
  await w.getByRole("button", { name: "Return to study" }).click();
  await copy(page, page);
  const url = await linked(page);
  const physical = (wireStudy(url.hash.slice(3)) as any).physical;
  expect(physical.diameter).toBe(150);
  expect(physical.profile.wall).toBe(defaultRelief("curve").profile.wall);
  expect(physical).not.toHaveProperty("open");
});
