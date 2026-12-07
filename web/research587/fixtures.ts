// #587 research bench fixtures (?research=587). Each movie fixture is a
// study link opened in the real notebook inside a frame, exported through
// its own controls with ?r587= naming the variant; the probe in the frame
// records the stages. Nothing here is reachable without the parameter.
import { presetStudy } from "../planar-link";
import { presets } from "../presets";
import { familyBudget, familyDefaults } from "../planar-family";
import { atlasBudget } from "../atlas";
import { spatialPresets } from "../spatial/presets";
import { presetStudy as presetSpatialStudy } from "../spatial/link";
import { spatialFamilyBudget, spatialFamilyDefaults } from "../spatial/family";
import { loomPresets, presetLoom } from "../loom/model";
import { presetEscape, escapePresets } from "../escape/study";
import { writeStudyLink } from "../study-link";
import type { LineWeight } from "../line-weight";

export type Variant = { label: string; r587: string };
export type MovieFixture = {
  id: string;
  kind: "loom" | "julia";
  title: string;
  settings: string;
  variants: Variant[];
  // The export's settings, chosen in the notebook's own controls.
  format: "mp4" | "webp";
  fps: number;
  scale: number;
  // The Julia view budget this device keeps (escape/study.ts).
  budget?: number;
  // Cancel once this share of frames is done, then export again.
  restart?: number;
  study: () => object;
};

const loomIndex = (title: string) =>
  loomPresets.findIndex((p) => p.title === title);
const escapeIndex = (title: string) =>
  escapePresets.findIndex((p) => p.title === title);

// A planar study opening the loom on a preset, with its motion and weight.
function loomStudy(
  title: string,
  extra: (loom: ReturnType<typeof presetLoom>) => object,
  weight: LineWeight = "regular",
) {
  const base = presetStudy(0);
  const loom = presetLoom(loomIndex(title), base.config);
  return { ...base, weight, loom: { ...loom, ...extra(loom) } };
}

const loomVariants: Variant[] = [
  { label: "markup → DOM → text (main)", r587: "probe" },
  { label: "markup directly", r587: "loom-direct" },
];
const juliaVariants: Variant[] = [
  { label: "fresh fields per frame (main)", r587: "probe" },
  { label: "export-owned fields", r587: "julia-reuse" },
];

const key = (zoom: number, x = 0) => ({
  name: "",
  source: { x, y: 0, zoom },
  image: { x: -x, y: 0, zoom: 1 / zoom },
});

export const movieFixtures: MovieFixture[] = [
  {
    id: "loom-traversal",
    kind: "loom",
    title: "Loom: a marker over a fixed grid",
    settings:
      "A square grid, curved; traversal 2 s; MP4 30 fps at 2× (4000 × 1520)",
    variants: loomVariants,
    format: "mp4",
    fps: 30,
    scale: 2,
    study: () =>
      loomStudy(loomPresets[1].title, () => ({
        motion: undefined,
        duration: 2,
      })),
  },
  {
    id: "loom-flight",
    kind: "loom",
    title: "Loom: a camera flight over the grid",
    settings: "Same drawing; two key views, 2 s; MP4 30 fps at 2×",
    variants: loomVariants,
    format: "mp4",
    fps: 30,
    scale: 2,
    study: () =>
      loomStudy(loomPresets[1].title, () => ({
        motion: { mode: "path" },
        duration: 2,
        path: {
          style: "smooth",
          keys: [key(1), { ...key(2.5, 0.4), leg: 1 }],
        },
      })),
  },
  {
    id: "loom-map",
    kind: "loom",
    title: "Loom: a map that changes the geometry",
    settings:
      "Circles curled into a nautilus; map motion 2 s; MP4 30 fps at 2×",
    variants: loomVariants,
    format: "mp4",
    fps: 30,
    scale: 2,
    study: () =>
      loomStudy("Circles curled into a nautilus", () => ({ duration: 2 })),
  },
  {
    id: "loom-pole",
    kind: "loom",
    title: "Loom: a pole gap at a non-default weight",
    settings:
      "Circles through infinity (Möbius, excluded pole disk); bold lines; map motion 2 s; MP4 30 fps at 2×",
    variants: loomVariants,
    format: "mp4",
    fps: 30,
    scale: 2,
    study: () =>
      loomStudy("Circles through infinity", () => ({ duration: 2 }), "bold"),
  },
  {
    id: "julia-disk",
    kind: "julia",
    title: "Julia: the unit disk breaking into dust",
    settings:
      "The unit disk, c 0 → 0.3; 2 s; MP4 15 fps at 1.5× (1500 × 1140); budget 1,000 M",
    variants: juliaVariants,
    format: "mp4",
    fps: 15,
    scale: 1.5,
    budget: 1000e6,
    study: () => juliaStudy("The unit disk", "ink"),
  },
  {
    id: "julia-stopped",
    kind: "julia",
    title: "Julia: budget-stopped frames after complete ones, bands palette",
    settings:
      "Douady's rabbit, its motion; 2 s; MP4 15 fps at 1.5×; budget 50 M; bands palette",
    variants: juliaVariants,
    format: "mp4",
    fps: 15,
    scale: 1.5,
    budget: 50e6,
    study: () => juliaStudy("Douady's rabbit", "bands"),
  },
  {
    id: "julia-restart",
    kind: "julia",
    title: "Julia: canceled at 40% and exported again",
    settings: "The unit disk; 2 s; MP4 15 fps at 1.5×; budget 1,000 M",
    variants: juliaVariants,
    format: "mp4",
    fps: 15,
    scale: 1.5,
    budget: 1000e6,
    restart: 0.4,
    study: () => juliaStudy("The unit disk", "ink"),
  },
];

function juliaStudy(title: string, palette: "ink" | "bands") {
  const base = presetStudy(0);
  const escape = presetEscape(escapeIndex(title));
  return {
    ...base,
    escape: { ...escape, palette, motion: { ...escape.motion, duration: 2 } },
  };
}

export async function fixtureHref(f: MovieFixture, v: Variant) {
  const token = await writeStudyLink("2d", f.study());
  const url = new URL(location.href);
  url.search = `?r587=${v.r587}`;
  url.hash = `s=${token}`;
  return url.href;
}

// Finite engravings the browser's estimate refuses at their own default
// count, and admitted ones beside them, opened with the estimate skipped
// (?r587=family-measure) so their actual cost is measured.
export type FamilyFixture = {
  id: string;
  title: string;
  preset: string;
  count: number;
  notebook?: "3d";
};
export const familyFixtures: FamilyFixture[] = [
  ["Rolling on an ellipse's pedal", 16],
  ["A sea urchin turned inside out", 16],
  ["An ellipse rounding into a circle", 16],
  ["A crown of cusps in a sunlit cup", 16],
  ["Lissajous √2 : 1, never closing", 16],
  ["Lissajous √2 : 1, never closing", 32],
  ["A roulette's woven petals", 32],
].map(([preset, count]) => ({
  id: `family-${preset}-${count}`,
  title: `Engraving: ${preset}, ${count} members`,
  preset: preset as string,
  count: count as number,
}));

export const spatialFamilyFixtures: FamilyFixture[] = (
  [
    ["The focal sheets of an ellipsoid", 8],
    ["The focal sheets of an ellipsoid", 16],
    ["A helicoid staircase", 12],
    ["A rose that misses the center", 16],
  ] as const
).map(([preset, count]) => ({
  id: `family3-${preset}-${count}`,
  title: `3D engraving: ${preset}, ${count} members`,
  preset,
  count,
  notebook: "3d",
}));

export async function familyHref(f: FamilyFixture) {
  if (f.notebook === "3d") {
    const index = spatialPresets.findIndex((p) => p.name === f.preset);
    const base = presetSpatialStudy(index);
    const defaults = spatialFamilyDefaults(base.config);
    const family = {
      ...defaults,
      enabled: true,
      count: f.count,
      width: Math.min(defaults.width, f.count),
    };
    const token = await writeStudyLink("3d", { ...base, family });
    const url = new URL(location.href);
    url.search = "?study=3d&r587=family-measure";
    url.hash = `s=${token}`;
    return {
      href: url.href,
      budget: { ...spatialFamilyBudget(base.config, family), grid: 0 },
      defaults: defaults.count,
    };
  }
  const index = presets.findIndex((p) => p.title === f.preset);
  const base = presetStudy(index);
  const family = {
    ...familyDefaults(base.config),
    enabled: true,
    count: f.count,
  };
  const token = await writeStudyLink("2d", { ...base, family });
  const url = new URL(location.href);
  url.search = "?r587=family-measure";
  url.hash = `s=${token}`;
  return {
    href: url.href,
    budget: familyBudget(base.config, family, base.probe.enabled),
    defaults: familyDefaults(base.config).count,
  };
}

// Parameter atlases, opened with the estimate skipped
// (?r587=atlas-measure) when it refuses them.
export type AtlasFixture = {
  id: string;
  title: string;
  preset: string;
  size: 3 | 5;
};
export const atlasFixtures: AtlasFixture[] = (
  [
    ["Rolling on an ellipse's pedal", 3],
    ["Rolling on an ellipse's pedal", 5],
    ["Four chasers at unequal speeds", 5],
    ["Clifford attractor", 5],
    ["Lissajous √2 : 1, never closing", 3],
  ] as const
).map(([preset, size]) => ({
  id: `atlas-${preset}-${size}`,
  title: `Atlas: ${preset}, ${size} × ${size}`,
  preset,
  size,
}));

export async function atlasHref(f: AtlasFixture) {
  const index = presets.findIndex((p) => p.title === f.preset);
  const base = presetStudy(index);
  const token = await writeStudyLink("2d", base);
  const url = new URL(location.href);
  url.search = "?r587=atlas-measure";
  url.hash = `s=${token}`;
  return {
    href: url.href,
    budget: {
      ...atlasBudget(base.config, f.size, { usesA: true }),
      samples: base.config.samples,
    },
  };
}
