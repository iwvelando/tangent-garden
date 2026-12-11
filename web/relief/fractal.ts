// Finite fractal reliefs (#562 research, behind ?research=562): what the
// recursive geometry and Mandelbrot and Julia previews hand the relief
// workshop, as the workshop edits it, and the source request Go builds
// from (physical/fractal.go). A recursive generation is exact finite
// geometry; a contour is a named level set of the sampled field, never
// the set's boundary.
import type { EscapeCamera, EscapeStudy } from "../escape/study";
import { tiered } from "../help";
import type { RecursiveStudy } from "../recursive/model";
import type { FractalSource, ReliefSource } from "./model";

export const fractalResearch = () =>
  new URLSearchParams(location.search).get("research") === "562";

export type FractalDraft =
  | {
      kind: "recursive";
      family: "sierpinski" | "koch";
      generation: number;
      ratio: number;
    }
  | {
      kind: "contour";
      plane: "parameter" | "dynamical";
      c: { x: number; y: number };
      cameras: Record<"parameter" | "dynamical", EscapeCamera>;
      field: "smooth" | "distance";
      first: number;
      step: number;
      count: number;
      across: number;
      iterations: number;
    };

// Each figure's generations the engine admits (engine/recursive).
export const recursiveGenerations = { sierpinski: 13, koch: 10 } as const;
// The samples across a contour's square view: up to engine/escape's
// 4,096 a side.
export const acrossChoices = [640, 1280, 2048, 4096];
export const iterationChoices = [64, 256, 1024, 2048];

// The opening level of a plane's field. Equipotentials (ν) crowd near the
// set, so successive levels soon pass closer than a printable gap; one
// level of the distance estimate hugs the set with fjords about twice its
// distance wide. It opens at 0.6% of the view's span, to two significant
// figures, as one level; equipotentials open as three levels from 3 (Julia)
// or 5 (Mandelbrot), outer curves a plaque holds apart (#562).
function openingLevel(
  plane: "parameter" | "dynamical",
  field: "smooth" | "distance",
  span: number,
) {
  if (field === "smooth")
    return { first: plane === "parameter" ? 5 : 3, step: 1, count: 3 };
  const first = Number((0.006 * span).toPrecision(2));
  return { first, step: first, count: 1 };
}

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

export function escapeRelief(study: EscapeStudy, name: string): ReliefSource {
  return {
    kind: "fractal",
    name,
    draft: {
      kind: "contour",
      plane: "dynamical",
      c: { ...study.c },
      cameras: {
        parameter: { ...study.parameter },
        dynamical: { ...study.dynamical },
      },
      field: "distance",
      ...openingLevel("dynamical", "distance", study.dynamical.span),
      across: 4096,
      iterations: Math.max(256, study.iterations),
    },
  };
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
    ...openingLevel(plane, field, d.cameras[plane].span),
  };
}

// The levels a draft names: first, first + step, …
export const draftLevels = (
  d: Extract<FractalDraft, { kind: "contour" }>,
): number[] => Array.from({ length: d.count }, (_, i) => d.first + i * d.step);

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
  return undefined;
}

export const fractalHelp = {
  family: "The figure whose finite generation is printed.",
  generation: tiered(
    "The generation printed: 0–13 for the triangle, 0–10 for the snowflake.",
    "Every piece of that generation becomes a line along its outline, exactly; deeper generations soon fall below the printer's minimums.",
  ),
  ratio: "The triangle's ratio: 1/4 to 1/2; at 1/2 pieces meet at corners.",
  plane: "The parameter (Mandelbrot) or dynamical (Julia) plane, as framed.",
  field: tiered(
    "Smoothed escape ν (equipotentials) or the distance estimate.",
    "A contour is a level set of the sampled field, never the set's boundary. The distance estimate is within about a factor of 2 of the true distance.",
  ),
  first: "The first level drawn; deeper levels lie nearer the set.",
  step: "The spacing between successive levels: above 0.",
  count: "How many levels are drawn: 1–12.",
  across: tiered(
    "Samples across the square view: up to 4,096.",
    "Each contour point lies within √2 samples' spacing of the field's level set when each cell's corners settle it; finer views tighten that bound.",
  ),
  iterations: tiered(
    "The cap on each sample's iterations.",
    "A contour that reaches samples the cap left undecided is left open there and fails its check.",
  ),
};
