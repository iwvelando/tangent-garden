// An iterated map's visits in relief (#789; physical/visits.go): the setting a link
// saves, what is wrong with it before Go is asked, the report Go returns with its
// sections, and the words for them.
import { tiered } from "../help";
import { wait } from "../engraving-progress";
import { count, percent, plural, readout } from "../number-format";
import type { SchemaOf } from "../study-link";
import {
  askedColors,
  colorsProblem,
  colorsSchema,
  type StepColors,
} from "./colors";
import type { ReliefPhysical, ReliefSource } from "./model";

// How high the busiest place stands and how far each visit spreads, in millimeters;
// the contrast and the density at full height, absent for the busiest place's, in
// visits to a cell of the study's grid; how many visits are counted; and the terraces
// the height is cut into, absent for a smooth surface, with their filaments.
export type VisitSetting = {
  high: number;
  blur: number;
  contrast: number;
  full?: number;
  iterates: number;
  terraces?: number;
  colors?: StepColors;
};

export const maxVisits = 1_000_000_000;
export const maxTerraces = 1000;
export const visitBlur: [number, number] = [0.2, 300];
// Fine enough to show the folds and quiet between them. A print shows the grain of a
// count that a screen hides, so it is of more visits than a study draws.
export const openingVisits: VisitSetting = {
  high: 6,
  blur: 1,
  contrast: 5,
  iterates: 20_000_000,
};
export const openingTerraces = 5;
// A ground, what most of the orbit covers, and its folds. The top terrace is often a
// spot or two, too little for a change of filament.
const openingTerraceColors: StepColors = {
  floor: 1,
  bands: [
    { from: 1, filament: 2 },
    { from: 3, filament: 3 },
  ],
};
export const terraced = (
  v: VisitSetting,
  was?: Pick<VisitSetting, "terraces" | "colors">,
): VisitSetting => ({
  ...v,
  ...(was ?? {
    terraces: openingTerraces,
    colors: structuredClone(openingTerraceColors),
  }),
});

export const visitSchema: SchemaOf<VisitSetting> = {
  fields: {
    high: { range: [0, 2000] },
    blur: { range: visitBlur },
    contrast: { range: [0, maxVisits] },
    full: { optional: { range: [0, maxVisits] } },
    iterates: { range: [1, maxVisits] },
    terraces: { optional: { range: [1, maxTerraces] } },
    colors: { optional: colorsSchema },
  },
};
export const wholeVisits = (n: number) =>
  Number.isInteger(n) && n >= 1 && n <= maxVisits;
export const wholeTerraces = (n: number | undefined) =>
  n === undefined || (Number.isInteger(n) && n >= 1 && n <= maxTerraces);

// physical.Visits.
export type VisitRequest = Omit<VisitSetting, "colors">;
export function visitsOf(
  source: ReliefSource,
  p: Pick<ReliefPhysical, "visits">,
): VisitRequest | undefined {
  if (source.kind !== "attractor" || !p.visits) return undefined;
  const { colors: _, ...v } = p.visits;
  return v;
}
// One terrace takes no filaments to tell it from another.
export const visitColors = (
  source: ReliefSource,
  p: Pick<ReliefPhysical, "visits" | "floor">,
): StepColors | undefined =>
  p.visits?.colors && (visitsOf(source, p)?.terraces ?? 0) > 1
    ? askedColors(p.visits.colors, p.floor)
    : undefined;

// What is wrong with the setting, before Go is asked.
export function visitProblem(
  v: VisitSetting,
): { field: string; message: string } | undefined {
  for (const k of ["high", "blur"] as const)
    if (!Number.isFinite(v[k]))
      return {
        field: `visits.${k}`,
        message: "Enter a length in millimeters.",
      };
  if (!(v.contrast > 0))
    return {
      field: "visits.contrast",
      message: "The contrast must be above 0.",
    };
  // Go reads 0 as automatic, which an empty field asks for.
  if (v.full !== undefined && !(v.full > 0))
    return {
      field: "visits.full",
      message: "Full height must be above 0; empty takes the busiest place.",
    };
  if (!wholeVisits(v.iterates))
    return {
      field: "visits.iterates",
      message: `Visits must be a whole number, 1–${count(maxVisits)}.`,
    };
  if (!wholeTerraces(v.terraces))
    return {
      field: "visits.terraces",
      message: `Terraces must be a whole number, 1–${count(maxTerraces)}.`,
    };
  return v.colors && (v.terraces ?? 0) > 1
    ? colorsProblem(v.colors, v.terraces!, "landing")
    : undefined;
}

// Settings that can be prepared and linked: a map's relief always has its visits, and
// the lengths its visits hide return to their opening ones where they were left
// unusable.
export function settledVisits(
  source: ReliefSource,
  p: ReliefPhysical,
  opening: ReliefPhysical,
): ReliefPhysical {
  if (source.kind !== "attractor") return p;
  const line = p.line > 0 && p.line <= 20,
    relief = p.relief > 0 && p.relief <= 20,
    tolerance =
      p.tolerance === undefined || (p.tolerance >= 0.001 && p.tolerance <= 1);
  if (p.visits && line && relief && tolerance) return p;
  const { tolerance: t, ...rest } = p;
  return {
    ...rest,
    line: line ? p.line : opening.line,
    relief: relief ? p.relief : opening.relief,
    ...(tolerance && t !== undefined && { tolerance: t }),
    visits: p.visits ?? { ...openingVisits },
  };
}

// physical.VisitReport: densities in visits to a cell of the study's grid, lengths in
// millimeters.
export type VisitReport = {
  high: number;
  blur: number;
  contrast: number;
  terraces?: number;
  // The iterates the study draws, and those counted here, on the plaque or in all.
  drawn: number;
  counted: number;
  on: number;
  // The iterate that left the map's bounds and ended the orbit.
  escape?: number;
  cell: number;
  bin: number;
  peak: number;
  full: number;
  automatic: boolean;
  // How high one visit alone stands.
  single: number;
  // The plaque's shares above full density and with no visit near.
  clipped: number;
  empty: number;
  // The islands and pits too small to print that terraces left out.
  removed?: number;
  filled?: number;
  changed?: number;
  // sectionTurns sections through the center, a degree apart, each from one edge to
  // the other: at each place the density, the visits counted within the blur of it,
  // and the surface's height.
  sections?: Float64Array;
};

export const sectionTurns = 180;
const values = 3;
// How many places a section has.
export const placesAcross = (r: VisitReport) =>
  (r.sections?.length ?? 0) / sectionTurns / values;
export type VisitPlace = {
  // From 0 to 1 along the section.
  along: number;
  density: number;
  near: number;
  height: number;
};
export function visitSection(r: VisitReport, turn: number): VisitPlace[] {
  const n = placesAcross(r);
  if (!(n >= 2)) return [];
  const row = r.sections!.subarray(turn * n * values, (turn + 1) * n * values);
  return Array.from({ length: n }, (_, i) => ({
    along: i / (n - 1),
    density: row[values * i],
    near: row[values * i + 1],
    height: row[values * i + 2],
  }));
}
// The place followed along a section; none yet follows its busiest.
export function placeAlong(all: VisitPlace[], at: number | undefined) {
  if (!all.length) return undefined;
  if (at === undefined)
    return all.reduce((a, b) => (b.density > a.density ? b : a));
  return all[Math.round(Math.max(0, Math.min(1, at)) * (all.length - 1))];
}

// physical.Visits.share: a density's part of the high rise.
export const visitShare = (r: VisitReport, density: number) =>
  Math.min(
    1,
    Math.log1p(density / r.contrast) / Math.log1p(r.full / r.contrast),
  );

const mm = (v: number) => `${readout(v, 3)} mm`;
export const perCell = (v: number) => `${readout(v, 3)} per cell`;

// Why a place stands as high as it does.
export function placeText(r: VisitReport, p: VisitPlace) {
  const stands = `${readout(p.height, 3)} mm above the bed`;
  if (!p.near && !p.density)
    return `No visit comes within ${mm(r.blur)}. The floor is bare here, ${stands}.`;
  const cut =
    p.density > r.full * (1 + 1e-9) ? ", past full height and cut off" : "";
  return `${plural(p.near, "visit")} within ${mm(r.blur)}, ${perCell(p.density)}${cut}. The surface stands ${stands}.`;
}
// Room for the most that is ever said.
export const longestPlace = (r: VisitReport) =>
  placeText(r, {
    along: 0,
    near: Math.max(r.counted, 2),
    density: Math.max(r.peak, 0.0001234),
    height: 99.99,
  });

// Where an orbit's visits stand, for the report.
export const visitTops = (
  r: VisitReport,
  rest: number,
  top: number,
  landings: number | undefined,
) =>
  `The surface rises from the floor's top at ${readout(rest)} mm to ${readout(top, 5)} mm${landings ? ` in ${plural(landings, "terrace")}` : ""}, highest where the orbit comes most often. ${count(r.on)} of ${plural(r.counted, "visit")} counted lie on the plaque.`;

// The stage of a long count.
export type VisitStage = {
  name: "visits";
  step: number;
  of: number;
  left: number;
};
export const visitStage = (s: VisitStage) =>
  `Counting visits, ${percent(s.step / s.of)}${s.left >= 2 ? `, about ${wait(s.left)} left` : ""}…`;

export const visitHelp = {
  floor: "Material under the surface: above 0, at most 20 mm.",
  high: tiered(
    "The rise at full height: above 0, at most 2,000 mm.",
    "It is measured from the floor's top. Terraces need a layer each.",
  ),
  blur: tiered(
    "How far each visit spreads: a radius of 0.2–300 mm.",
    "A wider blur smooths the count's grain and joins close folds. One that leaves a lone thread under the finest wall fails its check.",
  ),
  contrast: tiered(
    "Raise it to sink rare visits: above 0, at most 1,000,000,000.",
    "Height is the logarithm of 1 plus density over contrast. Well below the contrast, twice the visits stand twice as high. Well above it, each doubling adds the same height. At 1 the relief follows the drawing's own shading.",
  ),
  full: tiered(
    "The density at full height; empty takes the busiest place's.",
    "In visits to one cell of the study's grid, at the iterates it draws. Denser places are cut off level. Above 0, at most 1,000,000,000.",
  ),
  iterates: tiered(
    "How much of the study's orbit is counted: 1–1,000,000,000.",
    "The orbit starts and discards as the study does, and runs on past the iterates it draws. More visits smooth the grain and take longer. They never change what a height means.",
  ),
  terraces: tiered(
    "Even levels above the floor: 1–1,000, a layer each.",
    "Each place takes the nearest level, the higher on a tie, on a whole layer. Islands and pits too small to print take the level around them; the notes count them.",
  ),
  disk: tiered(
    "The part of the plane the plaque holds, in the study's units; empty holds the whole drawing.",
    "The whole drawing is the least disk around every cell the study draws. Visits that miss the plaque are counted apart. A smaller part takes more visits to stay as smooth.",
  ),
  grid: "The field's sampling step: 0.05–1 mm; empty takes a sixth of the blur, at most 0.5 mm.",
};
