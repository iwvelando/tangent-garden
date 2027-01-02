import { test, expect, type Page } from "@playwright/test";
import { wireStudy } from "./study-link-wire";
import { deflateRawSync } from "node:zlib";
import { choosePreset } from "./helpers";
import { presets } from "../web/presets";
import { spatialPresets } from "../web/spatial/presets";
import { tesseractPresets } from "../web/tesseract/presets";
import type { PlanarStudy } from "../web/planar-link";
import type { SpatialStudy } from "../web/spatial/link";
import type { TesseractStudy } from "../web/tesseract/link";
import { defaultPathPhysical } from "../web/paths/model";
import { defaultSectionPhysical } from "../web/sections/model";
import { expectHelpTiers } from "./help-tiers";

// Choosing an example replaces the whole study: its curve, layers, line
// weight, probe, camera and animation setup, every one the example's own or
// the notebook's default, and nothing kept from the study before it. A
// study's every field is what its link carries, so each example is compared
// by its link: chosen after a study edited in every field, and chosen on a
// page that only ever showed examples.
//
// A link reads state, not what the page shows. So each example's visit on
// the page that only shows examples also reads, once the example has
// settled, what it displays of itself: its eyebrow and title as rendered,
// every help's tiers and, in 3D, the weight control (`observe`). These ride
// on the visit the comparison already makes, so every example, new ones
// included, is read once rather than by a walk of its own.

// Links are read here with Node's zlib, independently of the app.
const token = (notebook: string, study: unknown) =>
  deflateRawSync(
    Buffer.from(JSON.stringify({ v: 1, notebook, study })),
  ).toString("base64url");
const unpack = (href: string) => wireStudy(/#s=(.*)$/.exec(href)![1]);

export type Notebook<Study> = {
  name: "2d" | "3d" | "4d";
  url: string;
  stage: string;
  count: number;
  // The example the edited study starts from.
  start: string | { label: string };
  // Every field of the study, changed from what any example opens with.
  edit: (study: Study) => Study;
  // Checks example i's study against its own definition, which the
  // notebook's defaults fill in.
  own: (i: number, study: Study) => void;
  // Reads what example i shows of itself once settled, softly, each message
  // naming the example, so one example's fault doesn't hide another's.
  observe: (page: Page, i: number) => Promise<void>;
};
export const app = (page: Page) => page.locator(".app:visible");
const soft = expect.configure({ soft: true });
// The example has settled before it is read, so each item is read once,
// not waited for: a wrong value fails at once with the example's name, and
// the chunk goes on to the next example rather than spending its budget.
// Every example's sidebar holds help, so a sweep that finds none is a fault.
async function observeHelp(page: Page, where: string) {
  soft(
    await expectHelpTiers(page, where),
    `${where} has helps`,
  ).toBeGreaterThan(0);
}
// The heading: the eyebrow as displayed, since innerText applies the
// stylesheet's text-transform, so a lost uppercase fails as well as a wrong
// line, and the title's text. A missing item reads as null. evaluateAll reads
// what is there without waiting for more, so a page still drawing answers late
// rather than losing an item to a limit of its own (#958).
export async function heading(page: Page) {
  return app(page)
    .locator(".plot-heading")
    .evaluateAll((found) => {
      const h = found.length === 1 ? found[0] : null;
      return {
        eyebrow:
          h?.querySelector<HTMLElement>(".eyebrow")?.innerText.trim() ?? null,
        title:
          h?.querySelector("h1")?.textContent?.replace(/\s+/g, " ").trim() ??
          null,
      };
    });
}
// The weight the Lines control shows, read the same way.
export async function shownWeight(page: Page) {
  return app(page)
    .getByRole("group", { name: "Lines" })
    .getByLabel("Weight", { exact: true })
    .evaluateAll((found) =>
      found.length === 1 ? (found[0] as HTMLSelectElement).value : null,
    );
}

export const planar: Notebook<PlanarStudy> = {
  name: "2d",
  url: "/",
  stage: ".plot-wrap",
  count: presets.length,
  start: "0",
  edit: (s) => ({
    ...s,
    length: 1.7,
    stop: true,
    poleKind: "orthotomic",
    layers: {
      ...s.layers,
      lines: false,
      definitionGuides: false,
      rollingGuides: false,
      axes: true,
    },
    camera: { x: 0.25, y: -0.5, zoom: 1.6 },
    weight: "bold",
    probe: { enabled: true, position: 0.3 },
    animation: {
      mode: "parameters",
      camera: "fit",
      duration: 23,
      tracks: [{ target: "a", from: "1", to: "2" }],
      repeat: "back-and-forth",
      pace: "ease",
      probeMotion: "length",
      path: {
        style: "smooth",
        keys: [
          { name: "Near", x: 0, y: 0, zoom: 2 },
          { name: "Far", x: 30, y: -20, zoom: 0.5 },
        ],
      },
    },
  }),
  own: (i, s) => {
    const p = presets[i];
    expect(s.config).toEqual(p.config);
    expect(s.probe).toEqual(p.probe ?? { enabled: false, position: 0.5 });
    expect(s.stop).toBe(!!p.stop);
    expect(s.animation).toMatchObject(
      p.animation ?? { mode: "reveal", repeat: "once", tracks: [] },
    );
  },
  // Each 2D example names itself in its own words above the construction.
  observe: async (page, i) => {
    const where = `2d example ${i} (${presets[i].title})`;
    const { eyebrow } = await heading(page);
    soft(eyebrow, `${where} eyebrow`).toBe(presets[i].note.toUpperCase());
    await observeHelp(page, where);
  },
};
// The gyroid's shape parameter a is a target in every implicit example,
// so its track would be kept by one whose surface does not use a.
export const spatial: Notebook<SpatialStudy> = {
  name: "3d",
  url: "/?study=3d",
  stage: ".spatial-stage",
  count: spatialPresets.length,
  start: { label: "A gyroid, cut open" },
  edit: (s) => ({
    ...s,
    layers: { ...s.layers, surface: false, box: false },
    view: { yaw: 1.1, pitch: 0.2, zoom: 1.4, panX: 0.1, panY: -0.1 },
    animation: {
      ...s.animation,
      mode: "parameters",
      camera: "fit",
      duration: 23,
      tracks: [{ target: "implicitA", from: "1", to: "3" }],
      repeat: "back-and-forth",
      pace: "ease",
      path: {
        style: "smooth",
        keys: [
          {
            name: "Near",
            yaw: 0.3,
            pitch: 0.75,
            zoom: 2,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "Far",
            yaw: 1.2,
            pitch: 0.2,
            zoom: 0.5,
            panX: 0,
            panY: 0,
            turns: 1,
          },
        ],
      },
      ride: { i: 3, j: 4, follow: 0.5, turn: 0.7 },
    },
    probe: { ...s.probe, enabled: true, position: 0.3, across: 0.7 },
    cut: {
      enabled: true,
      normal: { x: 1, y: 0, z: 0 },
      offset: 0.5,
      cuts: "all",
      edge: false,
    },
    sight: {
      sheets: "through",
      opacity: 0.6,
      hidden: "dashed",
      weight: "bold",
    },
    projection: "chosen",
    lensAngle: 35,
  }),
  // A flight's camera path is flown with the geometry fixed, or as the
  // camera while its tracks move it (presets.ts's Flight).
  own: (i, s) => {
    const p = spatialPresets[i],
      f = p.flight;
    expect(s.config).toEqual(p.config);
    // A preset brings its own print settings, or none.
    expect(s.physical).toEqual(p.physical);
    expect(s.probe.enabled).toBe(!!p.probe?.enabled);
    expect(s.projection).toBe(p.projection ?? "orthographic");
    const a = s.animation;
    expect(a.repeat).toBe(p.timing?.repeat ?? f?.repeat ?? "once");
    expect(a.pace).toBe(p.timing?.pace ?? f?.pace ?? "steady");
    if (p.timing) expect(a.duration).toBe(p.timing.duration);
    if (!f) {
      expect(a).toMatchObject({ mode: "reveal", camera: "hold", tracks: [] });
      return;
    }
    expect(a.duration).toBe(f.duration);
    expect(a.path).toEqual(f.path);
    // A phrase is the whole motion, its camera its own.
    if (f.phrase) {
      expect(a.mode).toBe("phrase");
      expect(a.phrase).toEqual(f.phrase);
      return;
    }
    expect(a).not.toHaveProperty("phrase");
    if (!f.animate) {
      expect(a.mode).toBe("path");
      return;
    }
    expect(a.mode).toBe(f.animate.mode);
    expect(a.camera).toBe(f.ride ? "ride" : (f.camera ?? "path"));
    if (f.ride) expect(a.ride).toEqual(f.ride);
    expect(a.tracks).toEqual(f.animate.tracks ?? []);
    expect(a.probeMotion).toBe(f.animate.probe ?? "stays");
  },
  // The construction titles the drawing and the example's detail stands
  // above it. The weight control shows the example's own weight or the
  // default: the comparison above reads the weight from state, so it can't
  // see a control that doesn't follow it.
  observe: async (page, i) => {
    const p = spatialPresets[i],
      where = `3d example ${i} (${p.name})`;
    const { eyebrow, title } = await heading(page);
    soft(title, `${where} title`).toBe(spatialTitle(p.name));
    soft(eyebrow, `${where} eyebrow`).toBe(p.detail.toUpperCase());
    await observeHelp(page, where);
    // The control's own value, read once; a missing control reads as null.
    const weight = await shownWeight(page);
    soft(weight, `${where} weight`).toBe(p.sight?.weight ?? "regular");
  },
};
export const tesseract: Notebook<TesseractStudy> = {
  name: "4d",
  url: "/?study=4d",
  stage: ".tesseract-stage",
  count: tesseractPresets.length,
  start: "0",
  edit: (s) => ({
    ...s,
    layers: { ...s.layers, guides: false, faces: false, weight: "bold" },
    view: { yaw: 1.1, pitch: 0.2, zoom: 1.4, panX: 0.1, panY: -0.1 },
    diagramView: { yaw: -0.4, pitch: 0.6, zoom: 0.8, panX: 0, panY: 0.2 },
    duration: 23,
    repeat: "back-and-forth",
    pace: "ease",
    // Make physical's settings, of a framework and of a section.
    physical: {
      ...defaultPathPhysical("framework"),
      size: 77,
      framework: { members: "both", crossings: "join", rest: "study" },
    },
    sectionPhysical: { ...defaultSectionPhysical(), size: 77 },
  }),
  own: (i, s) => {
    const p = tesseractPresets[i];
    // A preset brings its own print settings, or none.
    expect(s.physical).toEqual(p.physical);
    expect(s.sectionPhysical).toEqual(p.sectionPhysical);
    // An angle such as asin(1/√3) may differ by its last bit between Node's
    // math library and the browser's.
    const { angles, ...config } = s.config;
    expect(config).toEqual({ ...p.config, angles: undefined });
    angles.forEach((angle, k) =>
      expect(angle).toBeCloseTo(p.config.angles[k], 15),
    );
    expect(s.motion).toBe(p.motion);
    expect(s.repeat).toBe(p.repeat ?? "once");
    expect(s.pace).toBe(p.pace ?? "steady");
  },
  // A 4D example is titled by its own name.
  observe: async (page, i) => {
    const where = `4d example ${i} (${tesseractPresets[i].name})`;
    const { title } = await heading(page);
    soft(title, `${where} title`).toBe(tesseractPresets[i].name);
    await observeHelp(page, where);
  },
};

// The construction each 3D example draws titles the drawing, not the
// example: its <h1> is this, while the eyebrow above it is the example's
// own detail. Written out by name, independently of the app's reading of
// the configuration, so a branch lost from that reading fails the walk. A
// new example drawing a construction other than the tangent-line ribbon
// needs its name in the right list. (Kept here, the walk's one reader, so
// its example names don't count as the words of a helper of their own.)
const involutes = [
  "A staircase's shadow, unwinding",
  "Unwinding a staircase",
  "A knot shedding filaments",
  "Filaments off a cusp",
  "A helix's string, always level",
  "A helix unwound into a veil",
  "Strings swung round a three-cornered hat",
  "A string swept across a four-cornered crown",
];
const inversions = [
  "A rippling ring, inverted, and its shadow",
  "A staircase drawn into a sphere",
  "A trefoil turned inside out",
  "Inverted perpendiculars",
  "A rose that misses the center",
  "Three petals from a deltoid's feet",
];
const framed = [
  "A band around the trefoil",
  "Strands braided on a helix",
  "The seam of a carried frame",
  "A six-stranded rope round a trefoil",
  "Four strands wound round a cinquefoil",
  "A braided cable running to the horizon",
  "A coiled trefoil, near and far",
  "Threads twisted round a coiled helix",
  "A ribbon twisted forty times along a trefoil",
  "A band with one edge",
];
const ruled = [
  "A harmonic loom",
  "Chords across the trefoil",
  "Chords of a rising helix",
  "Chords across a knot's reflection",
  "A screw band coiled round a ring",
  "Treads folding into cones round a ring",
  "Round a hyperboloid's throat",
];
const canals = [
  "Six currents braided into a tower",
  "A coiled cord round a trefoil",
  "A tube around the trefoil",
  "A frame riding inside a tube",
  "A necklace of spheres",
  "Beads that lose their envelope",
  "Viviani's curve, from every side",
  "A horn of perpendicular feet",
  "Where a helix's tangents land",
  "A trefoil's string, unwound",
  "Beads running around a trefoil",
  "Inside a trefoil's tube",
  "Down a torus's tunnel",
  "An engraved trefoil tube",
  "A Lissajous knot, seen from three sides",
  "A beaded trefoil wound with spiral stripes",
  "A cord twisted round a spring",
  "A rhumb line spiraling into its pole",
  "A cage of rings round a (3, 4) knot",
  "A spring of tubing closed into a ring",
  "A coiled tube running into the distance",
  "A seashell growing on its spiral",
  "A tube through a deltoid's reflections",
];
const surfaces = [
  "A torus revealing its centers",
  "A sphere collapsing to one focus",
  "The focal sheets of an ellipsoid",
  "An elliptic cylinder and its evolute",
  "An ellipsoid hiding its centers",
  "The whole focal surface of an ellipsoid",
  "An ellipsoid with a corner cut away",
  "An ellipsoid's centers, sliced to its middle",
  "An ellipsoid's parallel surface",
  "A spheroid's evolute, spun about its axis",
  "The curvature of an ellipsoid's focal sheet",
  "Where an ellipsoid's curvatures meet",
  "Through an ellipsoid's umbilic",
  "Centers of curvature inside an ellipsoid",
  "The cuspidal edges of a parallel surface",
  "The ridges of an ellipsoid",
  "A monkey saddle",
];
const threads = [
  "Threads finding their way around a torus",
  "A torus woven from one point",
  "Great circles through a pole",
  "A thread that keeps its way as a stair opens",
  "Helices rising round a cylinder",
  "Every thread from an umbilic meets at the opposite one",
  "One thread weaves a band round an ellipsoid",
  "A straight thread across a saddle",
];
const arrows = [
  "The arrow that came home turned",
  "An arrow carried along a torus thread",
  "Threads that find the hole",
  "An arrow carried round a spherical star",
  "A star's turn growing with its area",
  "An arrow that keeps its way as a stair opens",
];
const minimal = [
  "A staircase becoming a throat",
  "A spiral ramp opening into a funnel",
  "A double helix of centers unwinding",
  "A stair's offset folding along two helices",
  "A helicoid staircase",
  "A catenoid's throat",
  "Midway from helicoid to catenoid",
  "A catenoid coiling past its seam",
];
const mirrors = [
  "A paraboloid gathering light",
  "A tilted beam folding into coma",
  "A spherical bowl's cusped caustic",
  "An ellipsoid refocusing its lamp",
  "A cup's nephroid",
  "A cup's nephroid on its floor",
  "A lamp sealed in an ellipsoid",
  "Following light into a trough",
  "Riding a ray through coma",
  "Where a tilted dish focuses sharply",
  "An astigmatic dish's folded caustics",
  "A half-turn mirror opening into a throat",
];
const interfaces = [
  "A glass ellipsoid focusing a beam",
  "A glass dome's ring of light",
  "A glass dome's luminous ring, close up",
  "A lamp in water over air",
  "Conic sections cut from a cone of light",
  "A deltoid of light beneath a monkey saddle",
];
const levels = [
  "A sphere and its latitudes",
  "The spiric sections of Perseus",
  "Villarceau circles",
  "Two drops meeting",
  "A double torus",
  "The tanglecube",
  "A gyroid, cut open",
  "A thread between two drops",
  "A Klein bottle passing through itself",
  "A Schwarz surface breathing",
  "A gyroid peeled and regrown",
  "A Klein bottle in twenty-four slices",
  "Spiric sections through three nested tori",
  "Where a Klein bottle's neck passes through its wall",
  "A ring through a sphere",
  "Two drops become one",
  "The instant a handle appears",
  "The tanglecube's three events",
  "Two handles open at once",
];
function spatialTitle(label: string): string {
  return label === "A knot through perpendiculars" ||
    label === "A cinquefoil strung to its center" ||
    label === "A trefoil's perpendicular feet, swept at any t" ||
    label === "A deltoid's feet, through its cusps" ||
    label === "A trefoil's feet and their shadow" ||
    label === "A tilting circle's cardioid, face on"
    ? "Tangent-foot curve"
    : label === "A coil hidden between samples" ||
        label === "A trefoil's osculating circle, all the way round" ||
        label === "Epicycles drawing a cinquefoil" ||
        label === "An osculating circle gliding round Viviani's window" ||
        label === "A spring folded into a cusp" ||
        label === "Wheels within wheels" ||
        label === "A corridor of loops" ||
        label === "A dandelion clock"
      ? "A curve in space"
      : label === "Half-turns around a helix" ||
          label === "A rippling rose's mirror images, face on"
        ? "Tangent-line orthotomic"
        : involutes.includes(label)
          ? "Filaments unwound from a curve"
          : inversions.includes(label)
            ? "A curve inverted in a sphere"
            : framed.includes(label) ||
                label === "A ribbon along Rössler's band"
              ? "A ribbon carried by a frame"
              : ruled.includes(label)
                ? "A surface of straight threads"
                : canals.includes(label)
                  ? "A surface enveloping spheres"
                  : label === "Lorenz's two wings" ||
                      label === "Two Wings of Chaos" ||
                      label === "One turn of a vortex" ||
                      label === "A row of seeds wound up by a vortex" ||
                      label === "Spirals into a tiny sink"
                    ? "Paths that follow a field"
                    : label === "Four pursuers on a tetrahedron" ||
                        label === "A chase untangling a trefoil" ||
                        label === "A whirlpool of eight pursuers"
                      ? "Pursuers closing in space"
                      : surfaces.includes(label)
                        ? "A surface and its centers of curvature"
                        : threads.includes(label)
                          ? "Threads that go straight on a surface"
                          : arrows.includes(label)
                            ? "An arrow carried along a surface"
                            : minimal.includes(label)
                              ? "A minimal surface bent, not stretched"
                              : mirrors.includes(label)
                                ? "A mirror and its caustics"
                                : interfaces.includes(label)
                                  ? "An interface and its caustics"
                                  : levels.includes(label)
                                    ? "A level surface and its sections"
                                    : [
                                          "A knot remembers",
                                          "A surface remembers its bending",
                                        ].includes(label)
                                      ? "Finite spatial engraving"
                                      : "A ribbon of tangent lines";
}

// Some examples take several seconds to draw, more when tests run side by
// side.
export async function settled(page: Page, stage: string) {
  await expect(page.locator(stage)).toHaveAttribute("aria-busy", "false", {
    timeout: 30_000,
  });
}
// The study as its link carries it.
async function linked(page: Page) {
  const copied = app(page).getByText("Link copied", { exact: true });
  await expect(copied).toHaveCount(0);
  await app(page)
    .getByRole("button", { name: "Copy link", exact: true })
    .click();
  await expect(copied).toBeVisible();
  const study = unpack(
    await page.evaluate(() => navigator.clipboard.readText()),
  );
  // The notice is dismissed by a press elsewhere, so the next copy shows its
  // own.
  await page.mouse.click(1, 1);
  return study;
}
// Opens a link and waits until the whole study is applied, every edit
// surviving it. A heavy 3D example can take longer than the default wait
// to load and read its link when tests run side by side.
async function openLink<S>(page: Page, n: Notebook<S>, link: string, study: S) {
  await page.goto(`${n.url}#s=${link}`);
  await expect
    .poll(() => page.evaluate(() => location.hash), { timeout: 30_000 })
    .toBe("");
  await settled(page, n.stage);
  await expect.poll(() => linked(page), { timeout: 30_000 }).toEqual(study);
}

// Examples first to last, in tests of a few each, so each test stays
// within CI's limit.
export function walk<S>(n: Notebook<S>, first = 0, last = n.count - 1) {
  const chunk = 15;
  for (let from = first; from <= last; from += chunk) {
    const to = Math.min(from + chunk - 1, last);
    test(`${n.name}: examples ${from}–${to} replace the whole study`, async ({
      page,
      context,
    }) => {
      // Each comparison settles an opening on two pages and restores an
      // edited study. Allow for spatial draws in a loaded browser shard.
      test.setTimeout(
        n.name === "3d" ? 60_000 + 20_000 * (to - from + 1) : 240_000,
      );
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      // The edited study, made from an example's own link.
      await page.goto(n.url);
      await choosePreset(page, n.start);
      await settled(page, n.stage);
      const edited = n.edit(await linked(page));
      const link = token(n.name, edited);
      // A page that only ever shows examples.
      const plain = await context.newPage();
      await plain.goto(n.url);
      await settled(plain, n.stage);
      for (let i = from; i <= to; i++) {
        await choosePreset(plain, String(i));
        await settled(plain, n.stage);
        await n.observe(plain, i);
        const expected = await linked(plain);
        n.own(i, expected);
        await openLink(page, n, link, edited);
        await choosePreset(page, String(i));
        await settled(page, n.stage);
        expect(await linked(page), `example ${i}`).toEqual(expected);
      }
    });
  }
}
