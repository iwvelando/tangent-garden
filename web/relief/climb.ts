// Lines that rise from the curve to their own centers of curvature (#768;
// physical/climb.go): the setting a link saves, when it applies, the report
// Go returns with each line's heights, and the controls' words.
import { tiered } from "../help";
import type { SchemaOf } from "../study-link";
import type { ReliefPhysical, ReliefRole, ReliefSource } from "./model";

// The rise above the floor at a center of curvature, in millimeters; the
// relief is then the rise at the curve.
export type Climb = { high: number };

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
};

// The rise of the reference crown (docs/mathematics.md, Climbing reliefs):
// eight millimeters over the default relief.
export const openingClimb: Climb = { high: 9.2 };

// What rising draws: the curve, the centers and the normals between them.
export const climbRoles: ReliefRole[] = [
  "curve",
  "construction",
  "construction-lines",
];

export const climbSchema: SchemaOf<Climb> = {
  fields: { high: { range: [0, 2000] } },
};

// Why lines cannot rise here, or undefined when they can.
export function climbUnavailable(
  source: ReliefSource,
  p: Pick<ReliefPhysical, "treatment">,
): string | undefined {
  if (
    (source.kind !== "curve" && source.kind !== "engraving") ||
    source.studies.some((s) => s.config.kind !== "evolute")
  )
    return "Only an evolute's normals can rise, each to its own center of curvature.";
  if (p.treatment !== "raised")
    return "Grooves keep one depth. Choose raised lines to rise.";
  return undefined;
}

// The climb a relief is asked for: none where it does not apply.
export const climbOf = (
  source: ReliefSource,
  p: Pick<ReliefPhysical, "treatment" | "climb">,
): Climb | undefined =>
  p.climb && !climbUnavailable(source, p) ? { ...p.climb } : undefined;

// Settings whose rise can be prepared and linked: where no line may rise its
// field is gone, so a rise left empty there returns to the opening one
// rather than hold the solid back with nowhere to enter it.
export const settledClimb = (
  source: ReliefSource,
  p: ReliefPhysical,
): ReliefPhysical =>
  p.climb && !Number.isFinite(p.climb.high) && climbUnavailable(source, p)
    ? { ...p, climb: { ...openingClimb } }
    : p;

export const climbHelp = {
  heights: tiered(
    "One height for every line, or normals that rise to their centers of curvature.",
    "A normal rises evenly from the curve to its center, where the evolute stands. Where lines cross the higher one shows, solid to the floor. Only an evolute's raised normals rise. They need a floor and print face up.",
  ),
  low: "The curve's and frame's rise: above 0, at most 20 mm.",
  high: tiered(
    "The evolute's height above the floor: above the low rise, at most 2,000 mm.",
    "A top past the printer's build height fails the build envelope check.",
  ),
};
