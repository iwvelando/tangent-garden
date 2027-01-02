// Make physical for a framed study's ribbon (physical/ribbon.go,
// docs/mathematics.md#printed-ribbons): what the study offers, the print's own
// settings and how they depart from the study's, the changes that mend a seam,
// a fold or a piece that tips, and the edge followed in the drawing.
import { tiered } from "../help";
import { plural, readout } from "../number-format";
import type { SpatialConfig } from "../spatial/types";
import type { SchemaOf } from "../study-link";
import type { SurfaceBase, SurfacePhysical } from "./model";

// The study's fields its ribbon depends on, as Go reads them (engine3.Request).
export type RibbonStudy = Pick<
  SpatialConfig,
  | "format"
  | "construction"
  | "input"
  | "pole"
  | "unwinding"
  | "coil"
  | "harmonic"
  | "curve"
  | "radius"
  | "tube"
  | "p"
  | "q"
  | "samples"
  | "lines"
  | "frame"
>;

// The print's own (physical.RibbonSettings): a round edge (absent: square), a
// gap at the seam in millimeters (absent: none), and the half-width, twist and
// closure that stand in for the study's (absent: the study's). Holds widens
// the base's margin as far as it takes for the piece to stand.
export type RibbonPhysical = {
  edge?: "round";
  gap?: number;
  width?: number;
  twist?: number;
  closure?: "seam" | "distribute";
  holds?: boolean;
};

export type RibbonRemedy = {
  kind: "twist" | "spread" | "gap" | "width" | "base";
  twist: number;
  gap: number;
  width: number;
  margin: number;
  turned: boolean;
};

// physical.RibbonReport.
export type RibbonReport = {
  loop: boolean;
  closed: boolean;
  turned: boolean;
  edge: "square" | "round";
  width: number;
  length: number;
  edgeLength: number;
  twist: number;
  holonomy: number;
  correction: number;
  seam: number;
  residual: number;
  mismatch: number;
  remedies: RibbonRemedy[];
  circuits: number;
  linking: number;
  swept: number;
  bend: number;
  stations: number;
  across: number;
  poses: { kind: "study" | "auto"; overhang: number; height: number }[];
  tip: number;
};

// A curve Go evaluates at any parameter; a trajectory or a pursuer's path is
// known at its samples alone.
const formats: ReadonlySet<string> = new Set([
  "torus",
  "parametric",
  "harmonic",
]);

// The ribbon a study draws, as Go reads it, or nothing where it has none.
export function studyRibbon(c: SpatialConfig): RibbonStudy | undefined {
  if (c.construction !== "framed" || !(c.frame.width > 0)) return;
  if (!formats.has(c.format)) return;
  return structuredClone({
    format: c.format,
    construction: c.construction,
    input: c.input,
    pole: c.pole,
    unwinding: c.unwinding,
    coil: c.coil,
    harmonic: c.harmonic,
    curve: c.curve,
    radius: c.radius,
    tube: c.tube,
    p: c.p,
    q: c.q,
    samples: c.samples,
    lines: c.lines,
    frame: c.frame,
  });
}

// The base a ribbon starts on: support leaves rough patches, so it stands at
// its least overhang, deep enough in a disk to hold its narrow contact, and its
// settings start with the disk as wide as it takes (holds).
export const defaultRibbonBase: SurfaceBase = {
  kind: "disk",
  thickness: 3,
  sink: 2,
  margin: 4,
};

// What stands in for the study's value, set beside it: the study's own value
// is no departure.
export type RibbonOwn = "width" | "twist" | "closure";
export const ribbonValue = <K extends RibbonOwn>(
  study: RibbonStudy,
  r: RibbonPhysical | undefined,
  k: K,
) => r?.[k] ?? study.frame[k];
export function withRibbon(
  p: SurfacePhysical,
  study: RibbonStudy,
  change: RibbonPhysical,
): SurfacePhysical {
  const r: RibbonPhysical = { ...p.ribbon, ...change };
  for (const k of ["width", "twist", "closure"] as const)
    if (r[k] === study.frame[k]) delete r[k];
  for (const k of ["edge", "gap"] as const) if (r[k] === undefined) delete r[k];
  if (!r.holds) delete r.holds;
  // Empty or zero, the gap is none.
  if (r.gap !== undefined && !(r.gap > 0 || r.gap < 0)) delete r.gap;
  const { ribbon: _, ...rest } = p;
  return Object.keys(r).length ? { ...rest, ribbon: r } : rest;
}

const seams = {
  seam: "left as the frame returns",
  distribute: "spread along the loop",
} as const;
// How the print departs from its study, a line for each.
export function ribbonDepartures(
  study: RibbonStudy,
  r: RibbonPhysical | undefined,
): { field: RibbonOwn; text: string }[] {
  if (!r) return [];
  const turns = (v: number) => `${readout(v, 9)} ${v === 1 ? "turn" : "turns"}`;
  const out: { field: RibbonOwn; text: string }[] = [];
  if (r.width !== undefined)
    out.push({
      field: "width",
      text: `The study's half-width is ${readout(study.frame.width, 6)}.`,
    });
  if (r.twist !== undefined)
    out.push({
      field: "twist",
      text: `The study's twist is ${turns(study.frame.twist)}.`,
    });
  if (r.closure !== undefined)
    out.push({
      field: "closure",
      text: `In the study the return angle is ${seams[study.frame.closure]}.`,
    });
  return out;
}

// What each remedy is called on its button, a twist to four digits, and the
// settings it gives, to every digit.
export function ribbonRemedyText(m: RibbonRemedy, based: boolean): string {
  const edges = m.turned ? "one edge" : "two edges";
  switch (m.kind) {
    case "spread":
      return `Spread the return angle along the loop: ${edges}`;
    case "twist":
      return `Twist it ${readout(m.twist, 4)} ${Math.abs(m.twist) === 1 ? "turn" : "turns"}: ${edges}`;
    case "gap":
      return `Leave a ${readout(m.gap, 4)} mm gap`;
    case "width":
      return `Narrow it to w = ${readout(m.width, 4)}`;
    case "base":
      return based
        ? `Widen the base's margin to ${readout(m.margin, 4)} mm`
        : `Stand it on a disk, with a ${readout(m.margin, 4)} mm margin`;
  }
}
export function withRibbonRemedy(
  p: SurfacePhysical,
  study: RibbonStudy,
  m: RibbonRemedy,
): SurfacePhysical {
  switch (m.kind) {
    case "spread":
      return withRibbon(p, study, { closure: "distribute" });
    case "twist":
      return withRibbon(p, study, { twist: m.twist });
    case "gap":
      return withRibbon(p, study, { gap: m.gap });
    case "width":
      return withRibbon(p, study, { width: m.width });
    case "base":
      return {
        ...p,
        base: { ...(p.base ?? defaultRibbonBase), margin: m.margin },
      };
  }
}

// The finished strip in a sentence or two.
export function ribbonShape(r: RibbonReport): string {
  const winds =
    r.linking === 0
      ? ""
      : ` ${r.turned ? "It" : "Each"} winds ${Math.abs(r.linking) === 1 ? "once" : `${Math.abs(r.linking)} times`} about the curve, ${r.linking > 0 ? "right" : "left"}-handed.`;
  const size = `A ${readout(r.width, 3)} mm wide strip along ${readout(r.length, 4)} mm of curve`;
  if (!r.closed)
    return `${size}, open, with sealed ends${r.loop ? "" : ": the curve does not return"}.`;
  return r.turned
    ? `${size}, joined turned over: it has one edge, ${readout(r.edgeLength, 4)} mm long.${winds}`
    : `${size}, joined the same way up: it has two edges, ${readout(r.edgeLength / 2, 4)} mm each on average.${winds}`;
}

// What each pose leaves to support.
export function ribbonPoses(r: RibbonReport): string {
  const [study, least] = r.poses;
  const pose = (p: (typeof r.poses)[number]) =>
    `${readout(Math.round(p.overhang))} mm² of overhang, ${readout(p.height, 3)} mm tall`;
  return study.overhang === least.overhang
    ? `No pose overhangs less than the study's: ${pose(study)}.`
    : `As the study stands: ${pose(study)}. Least overhang: ${pose(least)}.`;
}

// Following the edge. The mesh's parts give each edge triangle its place, 1 + i
// + side·n past station i of n. Followed from station 0 of one side, a joined
// strip's other side comes next when it is turned over and never when it is
// not; an open strip's is walked back from its far end.
export const ribbonTrips = (r: RibbonReport) => (r.closed && !r.turned ? 1 : 2);
// The parts to draw: 0 a face, then 1 and on along the edge as it is followed,
// one more for an edge that is never reached and two more for a base.
export function edgeParts(
  parts: Int32Array,
  r: RibbonReport,
  side: 0 | 1,
): Int32Array {
  const n = r.stations;
  return parts.map((part) => {
    if (part === 0) return 0;
    if (part > 2 * n) return 2 * n + 2;
    const place = (part - 1 + side * n) % (2 * n);
    if (place < n) return 1 + place;
    if (!r.closed) return 1 + n + (2 * n - 1 - place);
    return r.turned ? 1 + place : 2 * n + 1;
  });
}
// The side whose start faces the viewer, so that following it begins in sight.
export function nearerSide(
  solid: { vertices: Float64Array; triangles: Int32Array; parts: Int32Array },
  r: RibbonReport,
  toward: readonly number[],
): 0 | 1 {
  const depth = [0, 0];
  const first = Math.max(1, r.stations / 24);
  solid.parts.forEach((part, t) => {
    if (part === 0 || part > 2 * r.stations) return;
    const side = part > r.stations ? 1 : 0;
    if (part - 1 - side * r.stations >= first) return;
    const v = 3 * solid.triangles[3 * t];
    for (let k = 0; k < 3; k++)
      depth[side] += toward[k] * solid.vertices[v + k];
  });
  return depth[1] > depth[0] ? 1 : 0;
}
// Where the follower is, in words.
export function followText(r: RibbonReport, progress: number): string {
  const trips = ribbonTrips(r);
  const at = progress * trips;
  if (!r.closed)
    return progress >= 1
      ? "There and back: an open strip's edge turns the corner at each end."
      : `${readout(at, 2)} of 2 lengths of the curve.`;
  if (progress >= 1)
    return r.turned
      ? "Back where it began after two trips: this strip has one edge."
      : "Back where it began after one trip: the other edge was never touched.";
  if (r.turned && Math.abs(at - 1) < 0.01)
    return "Once round, and on the other side of the strip.";
  return `${readout(at, 2)} of ${plural(trips, "trip")} round the curve.`;
}

export const ribbonHelp = {
  prints: tiered(
    "The ribbon the study draws, or its curve as a round tube.",
    "Each keeps settings of its own. The tube is the study's base curve, whatever the ribbon is built on.",
  ),
  width: tiered(
    "Spans −w to w along D, in the study's units, above 0.",
    "The whole strip is scaled to the size, so a wider ribbon prints its curve a little smaller. A strip wider than its bend prints only where its twist carries it past itself.",
  ),
  twist: tiered(
    "Turns of D about the tangent, within ±100.",
    "A closed strip is joined where its ends meet: after whole turns the same way up, after an odd number of half turns turned over, with one edge. Anything between leaves its ends apart.",
  ),
  closure: tiered(
    "Leave the seam as the carried frame returns, or spread its angle along the loop.",
    "On most closed curves the frame comes back turned. Spread evenly, that angle closes the strip at every whole and half turn of twist.",
  ),
  edge: tiered(
    "Square, or a half circle as thick as the wall.",
    "A round edge reaches half the wall further out on each side, and can need a little more support.",
  ),
  holds: tiered(
    "Widens the margin, up to 50 mm, until the piece stands without its supports.",
    "The least overhang often rests beside the piece's weight. Standing means tipping 11° before it falls, estimated as if solid.",
  ),
  gap: tiered(
    "Empty joins the seam; a length leaves it open by that much.",
    "Up to 1,000 mm and under half the curve's length, shared between the two ends, which are then sealed. Too small a gap fails the narrowest gap check.",
  ),
  thickness: tiered(
    "The ribbon's thickness: 0.2–50 mm, at most half the size.",
    "Half lies on each side of the sheet, along its own normal: a half twist carries one side onto the other, so neither can have more.",
  ),
  size: tiered(
    "The ribbon's largest extent: 10–300 mm.",
    "Its thickness grows past it. A ribbon larger than the printer's bed fails the build volume check; it is never shrunk to fit.",
  ),
  tolerance: tiered(
    "How far the print may stray from the ribbon: 0.002–1 mm.",
    "The mesh grows until its sampled error, on the faces and the narrow edge, is within it, up to a million triangles. A very fine one can take a minute or more.",
  ),
};

export const ribbonLabels: Record<string, string> = {
  width: "Half-width w",
  twist: "Twist (turns)",
  closure: "Closed-loop seam",
  edge: "Edge",
  gap: "Gap at the seam (mm)",
};

export const ribbonSchema: SchemaOf<RibbonPhysical> = {
  fields: {
    edge: { optional: { options: { round: true } } },
    gap: { optional: { range: [0, 1000] } },
    width: { optional: { range: [0, 1e5] } },
    twist: { optional: { range: [-100, 100] } },
    closure: { optional: { options: { seam: true, distribute: true } } },
    holds: { optional: "boolean" },
  },
};
