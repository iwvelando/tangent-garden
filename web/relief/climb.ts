// Lines that rise from the curve to their own centers of curvature (#768;
// physical/climb.go): the setting a link saves, when it applies, the report
// Go returns with each line's heights, and the controls' words.
import { tiered } from "../help";
import { count, readout } from "../number-format";
import type { SchemaOf } from "../study-link";
import {
  askedColors,
  colorsProblem,
  colorsSchema,
  openingBands,
  type StepColors,
} from "./colors";
import type { ReliefPhysical, ReliefRole, ReliefSource } from "./model";

// The rise above the floor at a center of curvature, in millimeters; the
// relief is then the rise at the curve. Levels, absent for a smooth climb,
// cuts it into that many landings (#769, physical/landings.go), whose
// filaments are colors (#770).
export type Climb = { high: number; levels?: number; colors?: StepColors };

// One landing: the levels it holds, counted from 1, the heights asked for
// the first and last of them, its top as built, the layers it prints on and
// the area of it that shows.
export type Landing = {
  from: number;
  to: number;
  asked: [number, number];
  top: number;
  first: number;
  layer: number;
  area: number;
};

export type ClimbReport = {
  low: number;
  high: number;
  regions: number;
  walls: number;
  // The tops at the source and target of each role's lines.
  roles: { role: string; from: number; to: number }[];
  lines?: {
    id: string;
    role: string;
    from: [number, number];
    to: [number, number];
    length: number;
    // The share of it inside the disk where no line stands higher.
    shown: number;
  }[];
  omitted?: number;
  // The surface's height at evenly spaced points of each line, source to
  // target, one line after another; 0 past the disk.
  profiles?: Float64Array;
  // A terraced climb's: the levels asked for, the layer the floor ends on,
  // the landings something stands at, lowest first, and the levels nothing
  // does.
  levels?: number;
  floorLayer?: number;
  landings?: Landing[];
  empty?: number[];
  // The smooth climb's heights beside profiles, and the way from it to the
  // landings: loose triangles of corners x, y, z, z′. Absent where they are
  // too many to draw.
  smooth?: Float64Array;
  between?: Float32Array;
};

// The rise of the reference crown (docs/mathematics.md, Climbing reliefs):
// eight millimeters over the default relief.
export const openingClimb: Climb = { high: 9.2 };
// How many landings terraces open with: at that rise, eight 0.2 mm layers
// each.
export const openingLevels = 6;
export const maxClimbLevels = 1000;

// What rising draws: the curve, the centers and the normals between them.
export const climbRoles: ReliefRole[] = [
  "curve",
  "construction",
  "construction-lines",
];

export const climbSchema: SchemaOf<Climb> = {
  fields: {
    high: { range: [0, 2000] },
    levels: { optional: { range: [2, maxClimbLevels] } },
    colors: { optional: colorsSchema },
  },
};

// A count of landings a request may carry.
export const wholeLevels = (levels: number | undefined) =>
  levels === undefined ||
  (Number.isInteger(levels) && levels >= 2 && levels <= maxClimbLevels);

// Why lines cannot rise here, or undefined when they can.
export function climbUnavailable(
  source: ReliefSource,
  p: Pick<ReliefPhysical, "treatment">,
): string | undefined {
  if (
    (source.kind !== "curve" && source.kind !== "engraving") ||
    source.studies.some((s) => s.config.kind !== "evolute")
  )
    return "Only an evolute's normals rise to centers of curvature.";
  if (p.treatment !== "raised")
    return "Grooves keep one depth. Choose raised lines to rise.";
  return undefined;
}

// The climb a relief is asked for: none where it does not apply.
export const climbOf = (
  source: ReliefSource,
  p: Pick<ReliefPhysical, "treatment" | "climb">,
): Omit<Climb, "colors"> | undefined => {
  if (!p.climb || climbUnavailable(source, p)) return undefined;
  const { colors: _, ...climb } = p.climb;
  return climb;
};
// Its landings' filaments, asked for beside it.
export const climbColors = (
  source: ReliefSource,
  p: Pick<ReliefPhysical, "treatment" | "climb" | "floor">,
): StepColors | undefined =>
  climbOf(source, p)?.levels !== undefined && p.climb!.colors
    ? askedColors(p.climb!.colors, p.floor)
    : undefined;

// Settings whose rise can be prepared and linked: where no line may rise its
// fields are gone, so a rise or a count of landings left unusable there
// returns to the opening one rather than hold the solid back with nowhere to
// enter it.
export function settledClimb(
  source: ReliefSource,
  p: ReliefPhysical,
): ReliefPhysical {
  const c = p.climb;
  const bad =
    c?.colors &&
    wholeLevels(c.levels) &&
    colorsProblem(c.colors, c.levels ?? openingLevels, "landing");
  if (
    !c ||
    (Number.isFinite(c.high) && wholeLevels(c.levels) && !bad) ||
    !climbUnavailable(source, p)
  )
    return p;
  const levels = wholeLevels(c.levels) ? c.levels : openingLevels;
  return {
    ...p,
    climb: {
      high: Number.isFinite(c.high) ? c.high : openingClimb.high,
      ...(levels !== undefined && { levels }),
      ...(c.colors && {
        colors: colorsProblem(c.colors, levels ?? openingLevels, "landing")
          ? openingBands(levels ?? openingLevels)
          : c.colors,
      }),
    },
  };
}

// A landing's layers, as a slicer counts them.
export const landingLayers = (l: Landing) =>
  l.first === l.layer
    ? `layer ${count(l.layer)}`
    : `layers ${count(l.first)}–${count(l.layer)}`;

export const landingArea = (l: Landing) =>
  `${l.area < 100 ? readout(l.area, 3) : count(Math.round(l.area))} mm²`;

// What was asked for where a landing stands: nothing to say when it stands
// as asked, for one level.
export function landingAsked(l: Landing) {
  const [low, high] = l.asked.map((v) => readout(v, 4));
  if (l.to > l.from)
    return ` It holds levels ${count(l.from)} to ${count(l.to)}, asked for at ${low} to ${high} mm, which share its top layer.`;
  return Math.abs(l.top - l.asked[0]) > 1e-6
    ? ` It was asked for at ${low} mm, and ends on a whole layer.`
    : "";
}

export const climbHelp = {
  heights: tiered(
    "One height, normals that rise to their centers of curvature, or a rise where lines crowd.",
    "Only an evolute's normals rise, evenly from the curve to its center; where two cross, the higher shows. Where lines crowd, height is instead how much construction line lies near each point, blurred, so crossings add up. Both need raised lines and a floor, and print face up.",
  ),
  low: "The curve's and frame's rise: above 0, at most 20 mm.",
  high: tiered(
    "The evolute's height above the floor: above the low rise, at most 2,000 mm.",
    "A top past the printer's build height fails the build envelope check.",
  ),
  shape: tiered(
    "Smooth slopes, or level landings between the two rises.",
    "A point stands on the landing whose asked height is nearest, the higher on a tie. The first and last landings are half as long as the others.",
  ),
  levels: tiered(
    "How many landings, an equal rise apart: 2–1,000.",
    "Each top moves to the nearest whole layer above the floor. Landings that share a layer become one, and the report names them. Changing layers moves tops, never the landings' edges.",
  ),
};
