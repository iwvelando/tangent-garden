// A relief that rises where a study's construction lines crowd (#774;
// physical/density.go): the setting a link saves, when it applies, the report
// Go returns with its sections, and the controls' words.
import { tiered } from "../help";
import { climbOf } from "./climb";
import type { ReliefPhysical, ReliefSource } from "./model";
import type { SchemaOf } from "../study-link";

// How far each line spreads and the rise at full density, in millimeters;
// full, absent for automatic, is that density as a multiple of even density.
// Lines are samples of a family, or a finite set, and height is in proportion
// to density, or to its logarithm.
export type Crowding = {
  blur: number;
  high: number;
  full?: number;
  count?: "family" | "lines";
  transfer?: "linear" | "log";
};

// physical.DensityReport: densities in lines per millimeter.
export type DensityReport = {
  blur: number;
  high: number;
  transfer: "linear" | "log";
  // The study's lines, and those the field was summed over.
  drawn: number;
  lines: number;
  pitch: number;
  resolved: boolean;
  // The share of the rise that the lines beside a family's breaks can move.
  stray: number;
  even: number;
  crowded: number;
  peak: number;
  full: number;
  // The plaque's shares above full density and at none.
  clipped: number;
  empty: number;
  // The density along sectionTurns lines through the center, a degree apart,
  // each from one edge to the other; and the study's derived curve in
  // millimeters, x and y in turn, NaN across a gap.
  sections?: Float32Array;
  envelope?: Float32Array;
};

// The values the owner accepted with the definition (#773), at 120 mm.
export const openingCrowding: Crowding = { blur: 2, high: 6 };
export const blurRange: [number, number] = [0.2, 300];
export const maxFull = 10_000;

export const crowdingSchema: SchemaOf<Crowding> = {
  fields: {
    blur: { range: blurRange },
    high: { range: [0, 2000] },
    full: { optional: { range: [0, maxFull] } },
    count: { optional: { options: { family: true, lines: true } } },
    transfer: { optional: { options: { linear: true, log: true } } },
  },
};

// Why no line may crowd here, or undefined when they can. A study without
// straight construction lines is refused by Go, which knows.
export function crowdingUnavailable(
  source: ReliefSource,
  p: Pick<ReliefPhysical, "treatment">,
): string | undefined {
  if (source.kind !== "curve" && source.kind !== "engraving")
    return "Only a study's construction lines can crowd.";
  if (p.treatment !== "raised")
    return "Grooves keep one depth. Choose raised lines to rise.";
  return undefined;
}

// The crowding a relief is asked for: none where it does not apply, or where
// a link also asks for a climb.
export const crowdingOf = (
  source: ReliefSource,
  p: Pick<ReliefPhysical, "treatment" | "climb" | "density">,
): Crowding | undefined =>
  p.density && !climbOf(source, p) && !crowdingUnavailable(source, p)
    ? p.density
    : undefined;

const within = (v: number, low: number, high: number) => v >= low && v <= high;

// Settings that can be prepared and linked whichever fields show. While lines
// crowd, the flat relief's own fields are gone, and while they do not, the
// crowding's are; a value left unusable in a field that is gone returns to
// its opening one, as a climb's does (settledClimb).
export function settledCrowding(
  source: ReliefSource,
  p: ReliefPhysical,
  opening: ReliefPhysical,
): ReliefPhysical {
  if (!p.density) return p;
  if (crowdingOf(source, p)) {
    const line = p.line > 0 && within(p.line, 0, 20),
      relief = p.relief > 0 && within(p.relief, 0, 20),
      tolerance = p.tolerance === undefined || within(p.tolerance, 0.001, 1);
    if (line && relief && tolerance) return p;
    const { tolerance: t, ...rest } = p;
    return {
      ...rest,
      line: line ? p.line : opening.line,
      relief: relief ? p.relief : opening.relief,
      ...(tolerance && t !== undefined && { tolerance: t }),
    };
  }
  const { blur, high, full, ...rest } = p.density;
  const goodBlur = within(blur, ...blurRange),
    goodHigh = high > 0 && within(high, 0, 2000),
    goodFull = full === undefined || (full > 0 && within(full, 0, maxFull));
  if (goodBlur && goodHigh && goodFull) return p;
  return {
    ...p,
    density: {
      blur: goodBlur ? blur : openingCrowding.blur,
      high: goodHigh ? high : openingCrowding.high,
      ...(goodFull && full !== undefined && { full }),
      ...rest,
    },
  };
}

// physical.Density.share: a density's part of the high rise, for q times full
// density.
export const crowdedShare = (transfer: "linear" | "log", q: number) => {
  const v = Math.max(0, Math.min(1, q));
  return transfer === "log" ? Math.log1p(99 * v) / Math.log1p(99) : v;
};

export const sectionTurns = 180;
// One section's densities, from one edge to the other.
export const sectionAt = (sections: Float32Array, turn: number) => {
  const n = sections.length / sectionTurns;
  return sections.subarray(turn * n, (turn + 1) * n);
};

// The surface along a section, as the tilted view marks it: the way it runs and
// its heights in millimeters.
export function sectionLine(
  r: DensityReport,
  solid: { radius: number; levels: { Rest: number } },
  turn: number,
) {
  if (!r.sections) return undefined;
  const a = (turn * Math.PI) / sectionTurns;
  const at = [solid.radius * Math.cos(a), solid.radius * Math.sin(a)];
  return {
    line: { from: [-at[0], -at[1]], to: at },
    heights: Array.from(
      sectionAt(r.sections, turn),
      (v) => solid.levels.Rest + r.high * crowdedShare(r.transfer, v / r.full),
    ),
  };
}

// Where the derived curve crosses the line through the center at this turn,
// in millimeters along it.
export function envelopeCrossings(
  envelope: Float32Array,
  turn: number,
  radius: number,
): number[] {
  const a = (turn * Math.PI) / sectionTurns,
    c = Math.cos(a),
    s = Math.sin(a);
  const out: number[] = [];
  let u = NaN,
    v = NaN;
  for (let i = 0; i < envelope.length; i += 2) {
    const x = envelope[i],
      y = envelope[i + 1];
    const p = c * x + s * y,
      q = c * y - s * x;
    // A step across a quarter of the plaque joins two branches.
    if (v < 0 !== q < 0 && Math.hypot(p - u, q - v) < radius / 2) {
      const at = u + (v / (v - q)) * (p - u);
      if (Math.abs(at) <= radius) out.push(at);
    }
    u = p;
    v = q;
  }
  return out;
}

export const crowdingHelp = {
  floor: "Material under the surface: above 0, at most 20 mm.",
  high: "The rise at full density: above 0, at most 2,000 mm.",
  blur: tiered(
    "How far each line spreads: a radius of 0.2–300 mm.",
    "A ridge stands about a third of the blur from the curve the lines touch, on the side more of them reach, and is about twice the blur wide. A narrower blur makes thinner, denser ridges; one that leaves them under the finest wall fails its check.",
  ),
  transfer: tiered(
    "In proportion to density, or to its logarithm.",
    "In proportion, twice the lines stand twice as high. By the logarithm a tenth of full density stands at half height: sparse places rise, and ridges stand out less.",
  ),
  full: tiered(
    "Density at full height, times even density; empty is automatic.",
    "Even density is the drawing's line length spread evenly over its own disk. Automatic is the density that a tenth of the length exceeds. Denser places are cut off level. Above 0, at most 10,000.",
  ),
  count: tiered(
    "Samples of one family, or a finite set of separate lines.",
    "Samples share their family between them, so drawing more changes nothing. In a finite set each line counts once: lines bunched by the curve's pace stand higher, and a repeated line counts twice.",
  ),
  grid: "The field's sampling step: 0.05–1 mm; empty takes a sixth of the blur, at most 0.5 mm.",
};
