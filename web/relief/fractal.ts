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
import {
  askedColors,
  colorsProblem,
  openingBands,
  openingColors,
  type StepColors,
} from "./colors";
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
// the plane's span the levels were chosen at, and, when the levels step
// (#745), the layers each rises above the one below, whether they rise
// away from the set, whether the bands between them fill as terraces
// (#747), and the filaments assigned to them (#750). The view and c are
// the study's own.
export type ContourSettings = {
  plane: "parameter" | "dynamical";
  field: "smooth" | "distance";
  first: number;
  step: number;
  count: number;
  across: number;
  iterations: number;
  span: number;
  rise?: LevelRise;
};
export type LevelRise = {
  layers: number;
  away?: boolean;
  terraces?: boolean;
  colors?: StepColors;
};
// The layers a level rises when stepping is turned on: two 0.2 mm layers
// cover the color below more surely than one.
export const openingRise: LevelRise = { layers: 2 };
// The most layers a link carries; Go bounds the rise itself at 20 mm,
// whatever the layer height.
export const maxRiseLayers = 1e6;
// Whether a draft's levels can step: raised lines of a contour of two or
// more levels. Elsewhere the setting hides, and a kept rise waits unsent.
export const steppable = (
  d: FractalDraft | undefined,
  treatment: "raised" | "recessed",
): d is Extract<FractalDraft, { kind: "contour" }> =>
  d?.kind === "contour" && treatment === "raised" && d.count >= 2;

// A draft whose rise can be linked: while the setting hides, layers,
// filaments or bands left unusable return to the opening ones, since a link
// would carry them with nowhere to enter them (as settledClimb does for a
// climb). Usable ones wait as they are, even for more levels than remain.
export function settledRise(
  d: FractalDraft,
  treatment: "raised" | "recessed",
): FractalDraft {
  const shown: boolean = steppable(d, treatment);
  if (d.kind !== "contour" || !d.rise || shown) return d;
  const { layers, colors } = d.rise;
  const badLayers = !(
    Number.isInteger(layers) &&
    layers >= 1 &&
    layers <= maxRiseLayers
  );
  const badColors = !!colors && !!colorsProblem(colors, maxLevels, "level");
  if (!badLayers && !badColors) return d;
  return {
    ...d,
    rise: {
      ...d.rise,
      ...(badLayers && { layers: openingRise.layers }),
      ...(badColors && {
        colors: colors.bands
          ? {
              ...colors,
              // Levels itself may hold more than any relief's.
              bands: openingBands(Math.min(d.count, maxLevels)).bands,
            }
          : { ...colors, filaments: openingColors(d.count).filaments },
      }),
    },
  };
}

// A stepped relief's request (physical.LevelSteps), sent only where the
// levels can step.
export function fractalSteps(
  d: FractalDraft,
  treatment: "raised" | "recessed",
): Omit<LevelRise, "colors"> | undefined {
  if (!steppable(d, treatment) || !d.rise) return undefined;
  const { colors: _, ...rise } = d.rise;
  return rise;
}

// The filaments' request (physical.StepColors), sent only with the steps;
// the floor's own filament only where there is a floor.
export function fractalColors(
  d: FractalDraft,
  treatment: "raised" | "recessed",
  floor: number,
): StepColors | undefined {
  const c =
    fractalSteps(d, treatment) && d.kind === "contour" && d.rise?.colors;
  return c ? askedColors(c, floor) : undefined;
}

// Each figure's generations a relief offers: engine/recursive's, but for
// the triangle's 13th, whose 4,782,969 corners pass the points a relief
// holds at any size (physical.MaxPlanarPoints). A study at 13 opens the
// workshop at 12, and keeps 13 unless another is chosen there.
export const recursiveGenerations = { sierpinski: 12, koch: 10 } as const;
// The samples across a contour's square view: up to engine/escape's
// MaxContourSide. 4,096 is the most a phone was seen to prepare; past it
// the memory note says so (fractalMemory).
export const acrossChoices = [640, 1280, 2048, 4096, 8192, 16384];
export const iterationChoices = [64, 256, 1024, 2048];
// physical.MaxFractalLevels.
export const maxLevels = 128;

// The opening levels of a plane's field. Equipotentials (ν) crowd near the
// set, so successive levels soon pass closer than a printable gap; one
// level of the distance estimate hugs the set with fjords about twice its
// distance wide. It opens at 0.6% of the view's span, to two significant
// figures, as one level; equipotentials open as three levels from 3 (Julia)
// or 5 (Mandelbrot), outer curves a plaque holds apart (#562).
export function openingContour(
  plane: "parameter" | "dynamical",
  field: "smooth" | "distance",
  span: number,
) {
  if (field === "smooth")
    return { first: plane === "parameter" ? 5 : 3, step: 1, count: 3, span };
  const first = Number((0.006 * span).toPrecision(2));
  return { first, step: first, count: 1, span };
}

// The generation a study opens the workshop at: its own, or the deepest a
// relief offers.
export const openingGeneration = (study: RecursiveStudy) =>
  Number.isInteger(study.generation)
    ? Math.min(study.generation, recursiveGenerations[study.family])
    : study.generation;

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
      generation: openingGeneration(study),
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
          ...openingContour(plane, field, span),
          ...(kept?.rise && { rise: { ...kept.rise } }),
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
    ...openingContour(plane, field, d.cameras[plane].span),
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

// A value left empty, found before Go is asked. A rise that can't apply,
// hidden with its setting, is not asked about.
export function fractalProblem(
  d: FractalDraft,
  treatment: "raised" | "recessed",
  floor = 0,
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
  const rise = fractalSteps(d, treatment);
  if (rise && !(Number.isInteger(rise.layers) && rise.layers >= 1))
    return {
      field: "steps.layers",
      message: "Enter a whole number of layers, at least 1.",
    };
  const colors = fractalColors(d, treatment, floor);
  return colors && colorsProblem(colors, d.count, "level");
}

export const fractalHelp = {
  generation: tiered(
    "The generation printed: 0–12 for the triangle, 0–10 for the snowflake.",
    "Every piece becomes a line along its outline, exactly. Deeper generations soon merge into the lines; generation 12 takes a minute or more and about 2 GB. The triangle's 13th passes the 4,000,000 points a relief holds.",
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
    "Samples across the square view: up to 16,384.",
    "Each contour point lies within √2 samples' spacing of the field's level set when each cell's corners settle it; finer views tighten that bound. Past 4,096 the memory grows fourfold with each doubling: about 2.4 GB at 16,384.",
  ),
  iterations: tiered(
    "The cap on each sample's iterations.",
    "A contour that reaches samples the cap left undecided is left open there and fails its check.",
  ),
  stepped: tiered(
    "Raises each level's line a step above the one before, for a filament change at each step.",
    "The lowest level and the frame keep the relief's height. Recessed grooves and face-down prints don't step. The report names each level's top and its layers.",
  ),
  layers: "Whole layers each level rises: at least 1, up to 20 mm.",
  away: "Inward: levels nearer the set stand higher; outward, farther ones.",
  colors: tiered(
    "Also saves a 3MF for Bambu Studio with each level's filament assigned.",
    "The file holds the floor and a slab for each level as parts, each in its filament; with the floor's own filament, a modifier gives the frame it too. Bambu Studio keeps its own printer and filaments: choose their colors there.",
  ),
  filaments: tiered(
    "Filaments the levels cycle through, lowest first: 2 to the levels.",
    "At most 32, Bambu Studio's limit, or 31 beside the floor's own.",
  ),
  base: tiered(
    "The floor and frame in filament 1, or in the lowest level's.",
    "Their own filament costs a change on every layer of the lowest level, where the frame stands beside it; Floor alone leaves the frame in that level's. Bambu Studio shows the frame's modifier as a translucent ring, and its painting view shows the frame in the lowest level's filament; the slice prints it in the floor's.",
  ),
  terraces: tiered(
    "Fills the bands between levels as flat terraces instead of raising the lines.",
    "Outside every level is the floor; the band past each level stands at that level's top. No level may end inside the plaque or meet samples without a value. An automatic disk shrinks to the view's own when needed. Line width sets only the frame; removing features below the minimums has no effect.",
  ),
};

// About how much memory the worker needs to prepare a draft's relief, in
// bytes, fitted to WebAssembly's footprint (docs/mathematics.md, Fractal
// relief limits and their reasons): 40 MiB, 80 bytes a field node, and
// the source's own. A triangle generation's sides cost 1.75 KiB each up
// to generation 11's 531,441 and 0.86 KiB beyond, where the collector,
// past the bridge's 512 MiB budget, holds the heap near its live data
// (generations 10, 11 and 12 took 379, 980 and 1,889 MiB at 120 mm). A
// snowflake's points cost 64 bytes, its boundary simplifying to a few
// thousand strokes, and a contour's samples 9 bytes (613 MiB at 8,192
// across, 2,441 MiB at 16,384).
export function fractalMemory(
  d: FractalDraft,
  p: { diameter: number; grid?: number },
): number | undefined {
  const step = p.grid ?? 0.2;
  const side = Math.ceil(p.diameter / step) + 5;
  const sides = 3 * 3 ** (d.kind === "recursive" ? d.generation : 0);
  const source =
    d.kind === "contour"
      ? 9 * d.across * d.across
      : d.family === "koch"
        ? 64 * 3 * 4 ** d.generation
        : 1792 * Math.min(sides, 531441) + 880 * Math.max(0, sides - 531441);
  const bytes = 40 * 2 ** 20 + 80 * side * side + source;
  return Number.isFinite(bytes) && step > 0 ? bytes : undefined;
}
// The memory past which the workshop says so before preparing: an iPhone
// prepared generation 10 of the triangle (about 380 MiB) and 4,096
// samples across (about 270 MiB), and closed the page at generation 11
// (about 1 GiB).
export const fractalMemoryNote = 512 * 2 ** 20;
