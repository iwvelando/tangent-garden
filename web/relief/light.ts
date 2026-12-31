// The light on a ray study's receiver in relief (#791; physical/light.go): the setting a
// link saves, what is wrong with it before Go is asked, the report Go returns with its
// sections and marks, and the words for them.
import { tiered } from "../help";
import { wait } from "../engraving-progress";
import { count, percent, plural, readout } from "../number-format";
import type { SchemaOf } from "../study-link";
import type { SpatialConfig } from "../spatial/types";
import {
  askedColors,
  colorsProblem,
  colorsSchema,
  type StepColors,
} from "./colors";
import { receivesLight } from "./formats";
import type { ReliefPhysical, ReliefSource } from "./model";
import { maxTerraces, visitBlur, wholeTerraces } from "./visits";

export type LightTransfer = "linear" | "log";
// How high the light stands at full height and how far each bin of it spreads, in
// millimeters; whether height is in proportion to it or to its logarithm; the contrast of
// a logarithm and the light at full height, absent for automatic, in the study's own unit;
// how far cells may split; whether the plaque is seen from the other side; and the
// terraces the height is cut into, absent for a smooth surface, with their filaments.
export type LightSetting = {
  high: number;
  blur: number;
  transfer: LightTransfer;
  contrast?: number;
  full?: number;
  levels: number;
  back?: boolean;
  terraces?: number;
  colors?: StepColors;
};

export const maxLightLevels = 16;
export const maxLight = 1e12;
export const openingLight: LightSetting = {
  high: 6,
  blur: 1,
  transfer: "linear",
  levels: 8,
};
type Cut = Pick<LightSetting, "terraces" | "colors">;
// The dim light on the floor, and the bright curves over it.
export const openingLightCut: Cut = {
  terraces: 5,
  colors: {
    floor: 1,
    bands: [
      { from: 1, filament: 2 },
      { from: 3, filament: 3 },
    ],
  },
};
// The setting cut as asked, or smooth.
export const cutLight = (
  { terraces: _, colors: __, ...l }: LightSetting,
  cut?: Cut,
): LightSetting => ({ ...l, ...(cut && structuredClone(cut)) });

export const lightSchema: SchemaOf<LightSetting> = {
  fields: {
    high: { range: [0, 2000] },
    blur: { range: visitBlur },
    transfer: { options: { linear: true, log: true } },
    contrast: { optional: { range: [0, maxLight] } },
    full: { optional: { range: [0, maxLight] } },
    levels: { range: [0, maxLightLevels] },
    back: { optional: "boolean" },
    terraces: { optional: { range: [1, maxTerraces] } },
    colors: { optional: colorsSchema },
  },
};
export const wholeLightLevels = (n: number) =>
  Number.isInteger(n) && n >= 0 && n <= maxLightLevels;

// physical.ReceiverSource: what decides where the light goes, and no more.
export type ReceiverFrozen = {
  surface: Pick<
    SpatialConfig["surface"],
    | "kind"
    | "a"
    | "b"
    | "c"
    | "uMin"
    | "uMax"
    | "vMin"
    | "vMax"
    | "uSamples"
    | "vSamples"
    | "curves"
    | "reverse"
  >;
  rays: Pick<
    SpatialConfig["rays"],
    | "interaction"
    | "n1"
    | "n2"
    | "light"
    | "azimuth"
    | "elevation"
    | "source"
    | "length"
  > & {
    receiver: Omit<SpatialConfig["rays"]["receiver"], "refineView" | "refine">;
  };
};
// What a 3D study offers Make physical here: the light on its receiver.
export function receiverRelief(
  c: SpatialConfig,
  name: string,
): (ReliefSource & { kind: "receiver" }) | undefined {
  if (!receivesLight(c)) return undefined;
  const { surface: s, rays: r } = c;
  const { refineView: _, refine: __, ...receiver } = r.receiver;
  return {
    kind: "receiver",
    name,
    receiver: {
      surface: {
        kind: s.kind,
        a: s.a,
        b: s.b,
        c: s.c,
        uMin: s.uMin,
        uMax: s.uMax,
        vMin: s.vMin,
        vMax: s.vMax,
        uSamples: s.uSamples,
        vSamples: s.vSamples,
        curves: s.curves,
        reverse: s.reverse,
      },
      rays: {
        interaction: r.interaction,
        n1: r.n1,
        n2: r.n2,
        light: r.light,
        azimuth: r.azimuth,
        elevation: r.elevation,
        source: { ...r.source },
        length: r.length,
        receiver: { ...receiver },
      },
    },
  };
}

// physical.Light: a logarithm's contrast alone is told only of one.
export type LightRequest = Omit<LightSetting, "colors">;
export function lightOf(
  source: ReliefSource,
  p: Pick<ReliefPhysical, "light">,
): LightRequest | undefined {
  if (source.kind !== "receiver" || !p.light) return undefined;
  const { colors: _, contrast, ...l } = p.light;
  return {
    ...l,
    ...(l.transfer === "log" && contrast !== undefined && { contrast }),
  };
}
// One terrace takes no filaments to tell it from another.
export const lightColors = (
  source: ReliefSource,
  p: Pick<ReliefPhysical, "light" | "floor">,
): StepColors | undefined =>
  p.light?.colors && (lightOf(source, p)?.terraces ?? 0) > 1
    ? askedColors(p.light.colors, p.floor)
    : undefined;

// What is wrong with the setting, before Go is asked.
export function lightProblem(
  l: LightSetting,
): { field: string; message: string } | undefined {
  for (const k of ["high", "blur"] as const)
    if (!Number.isFinite(l[k]))
      return { field: `light.${k}`, message: "Enter a length in millimeters." };
  // Go reads 0 as automatic, which an empty field asks for.
  if (l.full !== undefined && !(l.full > 0))
    return {
      field: "light.full",
      message: "Full height must be above 0; empty is automatic.",
    };
  if (l.transfer === "log" && l.contrast !== undefined && !(l.contrast > 0))
    return {
      field: "light.contrast",
      message: "The contrast must be above 0; empty is automatic.",
    };
  if (!wholeLightLevels(l.levels))
    return {
      field: "light.levels",
      message: `Refinement levels must be a whole number, 0–${maxLightLevels}.`,
    };
  if (!wholeTerraces(l.terraces))
    return {
      field: "light.terraces",
      message: `Terraces must be a whole number, 1–${count(maxTerraces)}.`,
    };
  return l.colors && (l.terraces ?? 0) > 1
    ? colorsProblem(l.colors, l.terraces!, "landing")
    : undefined;
}

// Settings that can be prepared and linked: a receiver's relief always has its light, and
// what it hides returns to its opening value where it was left unusable.
export function settledLight(
  source: ReliefSource,
  p: ReliefPhysical,
  opening: ReliefPhysical,
): ReliefPhysical {
  if (source.kind !== "receiver") return p;
  const l = p.light;
  // A contrast is hidden while heights are in proportion.
  const contrast =
    !l ||
    l.transfer === "log" ||
    l.contrast === undefined ||
    (l.contrast > 0 && l.contrast <= maxLight);
  const line = p.line > 0 && p.line <= 20,
    relief = p.relief > 0 && p.relief <= 20,
    tolerance =
      p.tolerance === undefined || (p.tolerance >= 0.001 && p.tolerance <= 1);
  if (l && contrast && line && relief && tolerance) return p;
  const { tolerance: t, ...rest } = p;
  const { contrast: c, ...light } = l ?? openingLight;
  return {
    ...rest,
    line: line ? p.line : opening.line,
    relief: relief ? p.relief : opening.relief,
    ...(tolerance && t !== undefined && { tolerance: t }),
    light: { ...light, ...(contrast && c !== undefined && { contrast: c }) },
  };
}

// physical.LightReport: shares are of the plaque and fluxes in the study's unit, an area
// of the beam or, from a lamp (point), steradians; lengths are in millimeters.
export type LightReport = {
  high: number;
  blur: number;
  transfer: LightTransfer;
  terraces?: number;
  back?: boolean;
  point: boolean;
  contrast: number;
  full: number;
  automaticContrast?: boolean;
  automaticFull?: boolean;
  peak: number;
  clipped: number;
  // No light within the blur, and most of it from cells that land wide.
  dark: number;
  unresolved: number;
  wideShare: number;
  widest: number;
  // The light sent on: on the plaque, past it on the plane, and landing nowhere by cause.
  emitted: number;
  on: number;
  past: number;
  away: number;
  total: number;
  edge: number;
  cells: number;
  deepest: number;
  levels: number;
  bin: number;
  removed?: number;
  filled?: number;
  changed?: number;
  map: { side: number; step: number; off: [number, number] };
  // At every node of the map: 0 lit, 1 dark, 2 unresolved.
  marks?: Uint8Array;
  // sectionTurns sections through the center, a degree apart, each from one edge to the
  // other: at each place the light, the surface's height and its mark.
  sections?: Float64Array;
};
export const markDark = 1;
export const markUnresolved = 2;

const sectionTurns = 180;
const values = 3;
export const lightPlaces = (r: LightReport) =>
  (r.sections?.length ?? 0) / sectionTurns / values;
export type LightPlace = {
  // From 0 to 1 along the section.
  along: number;
  light: number;
  height: number;
  mark: number;
};
export function lightSection(r: LightReport, turn: number): LightPlace[] {
  const n = lightPlaces(r);
  if (!(n >= 2)) return [];
  const row = r.sections!.subarray(turn * n * values, (turn + 1) * n * values);
  return Array.from({ length: n }, (_, i) => ({
    along: i / (n - 1),
    light: row[values * i],
    height: row[values * i + 1],
    mark: row[values * i + 2],
  }));
}
// The place followed along a section; none yet follows its brightest.
export function lightAlong(all: LightPlace[], at: number | undefined) {
  if (!all.length) return undefined;
  if (at === undefined)
    return all.reduce((a, b) => (b.light > a.light ? b : a));
  return all[Math.round(Math.max(0, Math.min(1, at)) * (all.length - 1))];
}

const mm = (v: number) => `${readout(v, 3)} mm`;
// Irradiance as the study tells it.
export const lightText = (r: Pick<LightReport, "point">, v: number) =>
  `${readout(v, 3)}${r.point ? " per unit area" : " × the beam"}`;

// Why a place stands as high as it does.
export function placeLight(r: LightReport, p: LightPlace) {
  const stands = `${readout(p.height, 3)} mm above the bed`;
  if (p.mark === markDark)
    return `No light lands within ${mm(r.blur)}. The floor is bare here, ${stands}.`;
  const cut =
    p.light > r.full * (1 + 1e-9) ? ", past full height and cut off" : "";
  const loose =
    p.mark === markUnresolved
      ? " Its rays land too far apart to place it well."
      : "";
  return `The light is ${lightText(r, p.light)}${cut}. The surface stands ${stands}.${loose}`;
}
// Room for the most that is ever said.
export const longestLight = (r: LightReport) =>
  placeLight(r, {
    along: 0,
    light: Math.max(r.peak, r.full) * 1.234567,
    height: 99.99,
    mark: r.unresolved ? markUnresolved : 0,
  });

// Where the light stands, for the report.
export const lightTops = (
  r: LightReport,
  rest: number,
  top: number,
  landings: number | undefined,
) =>
  `The surface rises from the floor's top at ${readout(rest)} mm to ${readout(top, 5)} mm${landings ? ` in ${plural(landings, "terrace")}` : ""}, highest where the light is brightest. ${percent(r.on / r.emitted)} of the light the surface sends on lands on the plaque.`;

// The stage of a long trace.
export type LightStage = {
  name: "light";
  step: number;
  of: number;
  left: number;
};
export const lightStage = (s: LightStage) =>
  `Following light, ${percent(s.step / s.of)}${s.left >= 2 ? `, about ${wait(s.left)} left` : ""}…`;

// The two sides a plaque can be seen from, by the plane's axis while its tilt leaves the
// normal along it.
export function sideNames(receiver: ReceiverFrozen["rays"]["receiver"]) {
  const turned = (receiver.tilt ?? 0) % 360 !== 0;
  const axis = receiver.plane;
  return turned
    ? [`The side its tilted ${axis} axis points to`, "The other side, mirrored"]
    : [`The +${axis} side`, `The −${axis} side, mirrored`];
}

export const lightHelp = {
  floor: "Material under the surface: above 0, at most 20 mm.",
  high: tiered(
    "The rise at full height: above 0, at most 2,000 mm.",
    "It is measured from the floor's top. Terraces need a layer each.",
  ),
  blur: tiered(
    "How far the light spreads: a radius of 0.2–300 mm.",
    "Light grows without bound at a caustic. The blur makes a ridge of it that a nozzle can follow, and loses none. One that leaves a lone thread under the finest wall fails its check.",
  ),
  full: tiered(
    "The light at full height; empty is automatic. At most 10¹².",
    "Above 0, in the study's unit: multiples of the beam, or per unit area from a lamp of unit intensity. Brighter places are cut off level. Automatic is what all but the brightest hundredth of the plaque stays under.",
  ),
  contrast: tiered(
    "Lower it to lift dim light; empty is automatic. At most 10¹².",
    "Above 0. Height is the logarithm of 1 plus light over contrast. Well below the contrast, twice the light stands twice as high. Well above it, each doubling adds the same height. Automatic is a tenth of full height's light.",
  ),
  levels: tiered(
    "How many times a cell of light may split in four: 0–16.",
    "A cell splits where its rays land more than two bins apart, so most stop by themselves. A close crop or a coarse study needs more. It changes how surely light is placed, never what a height means.",
  ),
  back: tiered(
    "Which side of the receiver you look at.",
    "The surface rises toward you. Seen from the other side, left and right change places.",
  ),
  terraces: tiered(
    "Even levels above the floor: 1–1,000, a layer each.",
    "Each place takes the nearest level, the higher on a tie, on a whole layer. Islands and pits too small to print take the level around them; the notes count them.",
  ),
  disk: tiered(
    "The part of the plane the plaque holds; empty is the receiver's window.",
    "In the plane's own coordinates, as the receiver's center. The window's disk touches its four sides. Any part can be chosen, inside the window or not. Light past the plaque is counted apart.",
  ),
  grid: "The surface's grid step: 0.05–1 mm; empty takes a sixth of the blur, at most 0.5 mm.",
};
