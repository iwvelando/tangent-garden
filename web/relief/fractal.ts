// Finite fractal reliefs (physical/fractal.go; docs/mathematics.md,
// Finite fractal reliefs): what the recursive geometry and Mandelbrot and
// Julia studies hand the relief workshop, the source as the workshop edits
// it, what a study keeps of it, and the request Go builds from. A
// recursive generation is exact finite geometry; a contour is a named
// level set of the sampled field, never the set's boundary.
import { roundedGenerated } from "../atlas-queue";
import type { EscapeCamera, EscapeStudy } from "../escape/study";
import { tiered } from "../help";
import type { RecursiveStudy } from "../recursive/model";
import type { FractalSource, ReliefSource } from "./model";

export type FractalDraft =
  | {
      kind: "recursive";
      family: "sierpinski" | "koch";
      generation: number;
      ratio: number;
    }
  | ({
      kind: "contour";
      c: { x: number; y: number };
      cameras: Record<"parameter" | "dynamical", EscapeCamera>;
    } & ContourSettings);

// What a Mandelbrot and Julia study keeps of its contour, with the relief's
// settings and in its link: the plane and field, the levels (the first,
// the step between them and how many), the samples across and the cap,
// and the plane's span the levels were chosen at. The view and c are the
// study's own.
export type ContourSettings = {
  plane: "parameter" | "dynamical";
  field: "smooth" | "distance";
  first: number;
  step: number;
  count: number;
  across: number;
  iterations: number;
  span: number;
};

// Each figure's generations the engine admits (engine/recursive); a
// relief refuses the triangle's 13th, past the points it holds
// (physical.MaxPlanarPoints).
export const recursiveGenerations = { sierpinski: 13, koch: 10 } as const;
// The samples across a contour's square view: up to engine/escape's
// 4,096 a side.
export const acrossChoices = [640, 1280, 2048, 4096];
export const iterationChoices = [64, 256, 1024, 2048];
// physical.MaxFractalLevels.
export const maxLevels = 128;

// The opening levels of a plane's field. Equipotentials (ν) crowd near the
// set, so successive levels soon pass closer than a printable gap; one
// level of the distance estimate hugs the set with fjords about twice its
// distance wide. It opens at 0.6% of the view's span, to two significant
// figures, as one level; equipotentials open as three levels from 3 (Julia)
// or 5 (Mandelbrot), outer curves a plaque holds apart (#562).
function openingLevels(
  plane: "parameter" | "dynamical",
  field: "smooth" | "distance",
  span: number,
) {
  if (field === "smooth")
    return { first: plane === "parameter" ? 5 : 3, step: 1, count: 3, span };
  const first = Number((0.006 * span).toPrecision(2));
  return { first, step: first, count: 1, span };
}

// A recursive study's figure, generation and ratio; returning from the
// workshop gives the generation and ratio back to the study.
export function recursiveRelief(
  study: RecursiveStudy,
  name: string,
): ReliefSource {
  return {
    kind: "fractal",
    name,
    draft: {
      kind: "recursive",
      family: study.family,
      generation: study.generation,
      ratio: study.ratio,
    },
  };
}

// A Mandelbrot and Julia study's planes as framed, with the contour it
// keeps. Kept levels follow the span they were chosen at: once the plane's
// view has zoomed, the levels open at that view's opening levels, keeping
// the plane, field, samples and cap. A new contour opens on one distance
// level in the Julia plane, at 4,096 samples across and at least 256
// iterations.
export function escapeRelief(
  study: EscapeStudy,
  name: string,
  kept?: ContourSettings,
): ReliefSource {
  const cameras = {
    parameter: { ...study.parameter },
    dynamical: { ...study.dynamical },
  };
  const plane = kept?.plane ?? "dynamical",
    field = kept?.field ?? "distance";
  const span = cameras[plane].span;
  const settings: ContourSettings =
    kept && kept.span === span
      ? { ...kept }
      : {
          plane,
          field,
          across: kept?.across ?? 4096,
          iterations: kept?.iterations ?? Math.max(256, study.iterations),
          ...openingLevels(plane, field, span),
        };
  return {
    kind: "fractal",
    name,
    draft: { kind: "contour", c: { ...study.c }, cameras, ...settings },
  };
}

// What a study keeps of a contour draft.
export function contourSettings(
  d: Extract<FractalDraft, { kind: "contour" }>,
): ContourSettings {
  const { kind: _, c: __, cameras: ___, ...settings } = d;
  return settings;
}

// A draft's opening levels for another plane or field.
export function withPlaneField(
  d: Extract<FractalDraft, { kind: "contour" }>,
  plane: "parameter" | "dynamical",
  field: "smooth" | "distance",
): FractalDraft {
  return {
    ...d,
    plane,
    field,
    ...openingLevels(plane, field, d.cameras[plane].span),
  };
}

// The levels a draft names: first, first + step, …, each without the
// arithmetic's rounding tail (0.1 + 0.2 is 0.3). The first is the value
// entered, exactly; the rest keep 15 significant digits at most, which
// every double preserves, so a meaningful level such as π/100 + 1/32 is
// never replaced by a 16-digit neighbor (docs/contributing.md, Generated
// numeric defaults).
export const draftLevels = (
  d: Extract<FractalDraft, { kind: "contour" }>,
): number[] =>
  Array.from({ length: d.count }, (_, i) =>
    i === 0
      ? d.first
      : roundedGenerated(
          d.first + i * d.step,
          Math.abs(d.first) + Math.abs(i * d.step),
          15,
        ),
  );

export function fractalSourceOf(d: FractalDraft): FractalSource {
  if (d.kind === "recursive")
    return {
      kind: "recursive",
      recursive: {
        family: d.family,
        generation: d.generation,
        ratio: d.ratio,
      },
    };
  const cam = d.cameras[d.plane];
  return {
    kind: "contour",
    contour: {
      plane: d.plane,
      c: { ...d.c },
      view: {
        center: { x: cam.x, y: cam.y },
        span: cam.span,
        width: d.across,
        height: d.across,
      },
      iterations: d.iterations,
      field: d.field,
      levels: draftLevels(d),
    },
  };
}

// What a draft prints, for the title, the file and the package.
export function fractalName(d: FractalDraft): string {
  if (d.kind === "recursive")
    return `${d.family === "koch" ? "Koch snowflake" : "Sierpiński triangle"} generation ${d.generation}`;
  const plane = d.plane === "parameter" ? "Mandelbrot" : "Julia";
  const what = d.field === "smooth" ? "equipotentials" : "distance contours";
  return `${plane} ${what}`;
}

// A value left empty, found before Go is asked.
export function fractalProblem(
  d: FractalDraft,
): { field: string; message: string } | undefined {
  if (d.kind === "recursive")
    return Number.isFinite(d.ratio)
      ? undefined
      : { field: "source.recursive.ratio", message: "Enter a ratio." };
  if (!Number.isFinite(d.first))
    return { field: "source.contour.levels.0", message: "Enter a level." };
  if (!Number.isFinite(d.step) || d.step <= 0)
    return {
      field: "source.contour.step",
      message: "Enter a level step above 0.",
    };
  if (!Number.isInteger(d.count) || d.count < 1 || d.count > maxLevels)
    return {
      field: "source.contour.levels",
      message: `Enter a whole number of levels from 1 to ${maxLevels}.`,
    };
  return undefined;
}

export const fractalHelp = {
  generation: tiered(
    "The generation printed: 0–12 for the triangle, 0–10 for the snowflake.",
    "Every piece becomes a line along its outline, exactly. Deeper generations soon merge into the lines; generation 12 takes a minute or more and about 2 GB, and 13 passes the 4,000,000 points a relief holds.",
  ),
  ratio: "The triangle's ratio: 1/4 to 1/2; at 1/2 pieces meet at corners.",
  plane: "The parameter (Mandelbrot) or dynamical (Julia) plane, as framed.",
  field: tiered(
    "Smoothed escape ν (equipotentials) or the distance estimate.",
    "A contour is a level set of the sampled field, never the set's boundary. The distance estimate is within about a factor of 2 of the true distance.",
  ),
  first: "The first level drawn; deeper levels lie nearer the set.",
  step: "The spacing between successive levels: above 0.",
  count: tiered(
    "How many levels are drawn: 1–128.",
    "Each level is one pass over every sample; 128 at 4,096 samples across take about a minute.",
  ),
  across: tiered(
    "Samples across the square view: up to 4,096.",
    "Each contour point lies within √2 samples' spacing of the field's level set when each cell's corners settle it; finer views tighten that bound.",
  ),
  iterations: tiered(
    "The cap on each sample's iterations.",
    "A contour that reaches samples the cap left undecided is left open there and fails its check.",
  ),
};
