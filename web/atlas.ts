import { availableTargets, subscript, termLabels } from "./animation";
import type { EngineClient } from "./engine-client";
import {
  AtlasQueue,
  axisRangeError,
  roundedRange,
  whole,
  type AtlasAxis,
  type AtlasCell as QueueCell,
  type AtlasRanges,
  type AtlasSize,
  type AtlasState as QueueState,
} from "./atlas-queue";
import type { PlanarStudy } from "./planar-link";
import { refineBudget } from "./refinement";
import {
  maxTerms,
  refinesBetweenSamples,
  usesPole,
  type Config,
  type Frame,
  type ViewRect,
} from "./types";
import { parameterAt } from "./planar-probe";
import { tiered } from "./help";
import { pathRefusal } from "./atlas-path";
import { phraseTargets } from "./phrase";

export {
  roundedGenerated,
  type AtlasAxis,
  type AtlasRanges,
  type AtlasSize,
} from "./atlas-queue";
const atlasSizeKey = "tangent-garden.atlas-size";
let sizeMemory: AtlasSize = 3;
let sizeLoaded = false;
// A presentation preference, independent of any source study or excursion.
export function atlasGridSize(): AtlasSize {
  if (!sizeLoaded) {
    sizeLoaded = true;
    try {
      sizeMemory = localStorage.getItem(atlasSizeKey) === "5" ? 5 : 3;
    } catch {
      /* Keep the page's preference when browser storage is unavailable. */
    }
  }
  return sizeMemory;
}
export function rememberAtlasGridSize(size: AtlasSize) {
  sizeMemory = size;
  sizeLoaded = true;
  try {
    localStorage.setItem(atlasSizeKey, String(size));
  } catch {
    /* Subsequent excursions still use sizeMemory. */
  }
}
export type AtlasPairId =
  | "roulette"
  | "lissajous"
  | `term-${number}`
  | "level"
  | "pole"
  | "light"
  | "clifford"
  | "dejong";
// What a settled source frame reports about its study, which the config alone
// cannot show: whether an implicit F reads the shape parameter a.
export type AtlasFacts = { usesA?: boolean };
export type AtlasOptions = {
  pair?: AtlasPairId;
  size?: AtlasSize;
  facts?: AtlasFacts;
};
export type AtlasPair = {
  id: AtlasPairId;
  label: string;
  axes: readonly [AtlasAxis, AtlasAxis];
  supports: (config: Config, facts: AtlasFacts) => boolean;
  ranges: (config: Config) => AtlasRanges;
};
// Only Go parses F, so an implicit curve's use of a comes from the frame Go
// returned for that same F.
export function atlasFacts(
  frame: Frame | null | undefined,
  config: Config,
): AtlasFacts {
  return {
    usesA:
      frame?.result.contours?.usesA === true &&
      frame.config.curve.format === "implicit" &&
      frame.config.curve.implicit.f === config.curve.implicit.f &&
      !config.curve.implicit.diskMix &&
      !config.curve.implicit.rectangle &&
      !frame.config.curve.implicit.rectangle &&
      JSON.stringify(frame.config.curve.implicit.disk) ===
        JSON.stringify(config.curve.implicit.disk),
  };
}

// The catalog owns applicability, request paths, labels and defaults.
// No descriptor switches a study's definition or construction to make it fit.
const positiveRange = (v: number, radius: number): [number, number] => {
  if (v === 0) return [0, radius];
  const from = Math.max(Number.MIN_VALUE, v * 0.75);
  return roundedRange(
    from,
    Math.max(v * 1.25, from + Number.MIN_VALUE),
    Math.abs(v),
  );
};
const around = (v: number, least: number): [number, number] => {
  const d = Math.max(Math.abs(v) * 0.25, least);
  return roundedRange(v - d, v + d, Math.max(Math.abs(v), d));
};
// Four whole steps about a whole source divide into both grid sizes.
const wholeAround = (v: number): [number, number] => [v - 2, v + 2];
// The same span, moved the least whole amount that keeps every value on the
// source's side of zero: a Lissajous frequency of 0 flattens the figure.
const wholeBeside = (v: number): [number, number] =>
  v > 0
    ? [Math.max(1, v - 2), Math.max(1, v - 2) + 4]
    : v < 0
      ? [Math.min(-1, v + 2) - 4, Math.min(-1, v + 2)]
      : wholeAround(v);
const catalog: readonly AtlasPair[] = [
  {
    id: "roulette",
    label: "Roulette radius / tracing distance",
    axes: [
      {
        key: "radius",
        label: "Rolling radius",
        symbol: "r",
        path: ["curve", "roulette", "radius"],
        track: "rollRadius",
      },
      {
        key: "arm",
        label: "Tracing distance",
        symbol: "d",
        path: ["curve", "roulette", "arm"],
        track: "rollArm",
      },
    ],
    supports: (c) => c.curve.format === "roulette",
    ranges: (c) => ({
      radius: positiveRange(c.curve.roulette.radius, c.curve.roulette.radius),
      arm: positiveRange(c.curve.roulette.arm, c.curve.roulette.radius),
    }),
  },
  {
    id: "lissajous",
    label: "Lissajous frequencies m / n",
    axes: [
      {
        key: "m",
        label: "Frequency m",
        symbol: "m",
        path: ["curve", "lissajous", "frequencyX"],
        track: "lissajousM",
        integer: true,
      },
      {
        key: "n",
        label: "Frequency n",
        symbol: "n",
        path: ["curve", "lissajous", "frequencyY"],
        track: "lissajousN",
        integer: true,
      },
    ],
    // A zero amplitude makes its own frequency dormant.
    supports: ({ curve: { format, lissajous: l } }) =>
      format === "lissajous" &&
      whole(l.frequencyX) &&
      whole(l.frequencyY) &&
      l.amplitudeX > 0 &&
      l.amplitudeY > 0,
    ranges: (c) => ({
      m: wholeBeside(c.curve.lissajous.frequencyX),
      n: wholeBeside(c.curve.lissajous.frequencyY),
    }),
  },
  // One entry per Fourier term; a zero radius makes its frequency dormant,
  // and a single term only retraces its circle.
  ...Array.from({ length: maxTerms }, (_, k): AtlasPair => ({
    id: `term-${k + 1}`,
    label: `Term ${k + 1} frequency / radius`,
    axes: [
      {
        key: "frequency",
        label: termLabels.Frequency(k + 1),
        symbol: `k${subscript(k + 1)}`,
        path: ["curve", "terms", k, "frequency"],
        track: `term${k + 1}Frequency`,
        integer: true,
      },
      {
        key: "radius",
        label: termLabels.Radius(k + 1),
        symbol: `r${subscript(k + 1)}`,
        path: ["curve", "terms", k, "radius"],
        track: `term${k + 1}Radius`,
      },
    ],
    supports: ({ curve: { format, terms } }) =>
      format === "fourier" &&
      terms.length >= 2 &&
      k < terms.length &&
      whole(terms[k].frequency) &&
      terms[k].radius > 0,
    ranges: (c) => ({
      frequency: wholeAround(c.curve.terms[k].frequency),
      radius: positiveRange(c.curve.terms[k].radius, c.curve.terms[k].radius),
    }),
  })),
  {
    id: "level",
    label: "Implicit level c / shape parameter a",
    axes: [
      {
        key: "level",
        label: "Level c",
        symbol: "c",
        path: ["curve", "implicit", "level"],
        track: "contourLevel",
      },
      {
        key: "a",
        label: "Shape parameter a",
        symbol: "a",
        path: ["curve", "a"],
        track: "a",
      },
    ],
    supports: (c, facts) => c.curve.format === "implicit" && !!facts.usesA,
    ranges: (c) => ({
      level: around(c.curve.implicit.level, 0.25),
      a: around(c.curve.a, 0.25),
    }),
  },
  {
    id: "pole",
    label: "Pedal pole x / y",
    axes: [
      {
        key: "x",
        label: "Pole x",
        symbol: "x",
        path: ["pole", "x"],
        track: "poleX",
      },
      {
        key: "y",
        label: "Pole y",
        symbol: "y",
        path: ["pole", "y"],
        track: "poleY",
      },
    ],
    supports: (c) =>
      !["implicit", "attractor"].includes(c.curve.format) &&
      (usesPole(c.kind) || usesPole(c.input)),
    ranges: (c) => ({ x: around(c.pole.x, 1), y: around(c.pole.y, 1) }),
  },
  {
    id: "light",
    label: "Point light x / y",
    axes: [
      {
        key: "x",
        label: "Source x",
        symbol: "x",
        path: ["source", "position", "x"],
        track: "sourceX",
      },
      {
        key: "y",
        label: "Source y",
        symbol: "y",
        path: ["source", "position", "y"],
        track: "sourceY",
      },
    ],
    supports: (c) => {
      const targets = availableTargets(c);
      return targets.includes("sourceX") && targets.includes("sourceY");
    },
    ranges: (c) => ({
      x: around(c.source.position.x, 1),
      y: around(c.source.position.y, 1),
    }),
  },
  ...(["clifford", "dejong"] as const).map((map): AtlasPair => ({
    id: map,
    label: `${map === "clifford" ? "Clifford" : "De Jong"} coefficients a / b`,
    axes: [
      {
        key: "a",
        label: "Coefficient a",
        symbol: "a",
        path: ["curve", "attractor", "a"],
        track: "mapA",
      },
      {
        key: "b",
        label: "Coefficient b",
        symbol: "b",
        path: ["curve", "attractor", "b"],
        track: "mapB",
      },
    ],
    supports: (c) =>
      c.curve.format === "attractor" && c.curve.attractor.map === map,
    ranges: (c) => ({
      a: around(c.curve.attractor.a, 0.25),
      b: around(c.curve.attractor.b, 0.25),
    }),
  })),
];
export const atlasPairs = (config: Config, facts: AtlasFacts = {}) =>
  catalog.filter((p) => p.supports(config, facts));
export const atlasPair = (id: AtlasPairId) => catalog.find((p) => p.id === id)!;
// Why this pair cannot become a path (atlas-path.ts), or null. Only phrase
// parameters move; the implicit pair, offered when Go reports that F reads
// a, also needs F to read a visibly, as for any phrase.
export function atlasPathRefusal(
  config: Config,
  pair: AtlasPairId,
): string | null {
  return pathRefusal(atlasPair(pair).axes, phraseTargets(config));
}
export const atlasControlHelp = {
  pair: "Only pairs used by your current study are offered.",
  size: "Includes both range endpoints.",
  framing: tiered(
    "Compare shapes separately or at one scale.",
    "Shared-scale artwork appears together after every variant finishes or is marked unavailable. Ready cells can already be inspected. Independent fits appear progressively.",
  ),
};
export const atlasRangeHelp =
  "Constant expressions; endpoints must be finite and increasing.";
export const atlasWholeRangeHelp = tiered(
  "Whole numbers, spaced evenly across the grid.",
  "To minus from must be a multiple of 2 for 3 × 3, or of 4 for 5 × 5. Constant expressions are accepted.",
);
export const atlasEntryHelp = tiered(
  "Compare nearby parameter choices for supported definitions.",
  "Supported: roulette radius and arm; whole Lissajous frequencies; a Fourier term's whole frequency and radius; implicit level and a, when F uses a; active pedal pole or Cartesian point light; Clifford or De Jong coefficients. Curves allow 256 lines; the previews and one inspection share one study's work limit. Previews cap quality; inspection restores it.",
);
export type AtlasCell = QueueCell<Frame>;
export type AtlasState = QueueState<Frame>;
export function atlasDefaults(
  config: Config,
  pair: AtlasPairId = atlasPairs(config)[0]?.id ?? "roulette",
): AtlasRanges {
  return atlasPair(pair).ranges(config);
}
const implicitPreviewCells = { 3: 256, 5: 160 } as const;
export function atlasPreviewConfig(config: Config, size: AtlasSize): Config {
  const preview = structuredClone(config);
  preview.lines = Math.min(config.lines, size === 3 ? 128 : 64);
  if (config.curve.format === "attractor") {
    const a = preview.curve.attractor;
    a.iterates = Math.min(a.iterates, 50000);
    a.discard = Math.min(a.discard, 1000);
    a.cells = Math.min(a.cells, 128);
  } else if (config.curve.format === "implicit") {
    // A level set's work is its grid; samples and refinement are dormant.
    const v = preview.curve.implicit;
    v.cells = Math.min(v.cells, implicitPreviewCells[size]);
    return preview;
  } else {
    preview.samples = Math.min(config.samples, size === 3 ? 2000 : 1000);
    // Thumbnail refinement is expensive and resolves detail below their size.
    preview.adaptive = false;
    preview.adaptiveView = false;
    preview.adaptiveFrame = false;
  }
  // Preserve absent false flags, too, when no refinement was requested.
  if (!config.adaptive) {
    preview.adaptive = config.adaptive;
    preview.adaptiveView = config.adaptiveView;
    preview.adaptiveFrame = config.adaptiveFrame;
  }
  return preview;
}

// Whether a study is refined between samples; Go ignores the flag elsewhere.
const refines = (c: Config) =>
  !!c.adaptive && refinesBetweenSamples(c.curve.format);
// An inspection refined to its view is computed twice: as the study, then
// refined to the view.
const inspections = (c: Config) =>
  c.curve.format !== "attractor" && refines(c) && c.adaptiveView ? 2 : 1;
export const atlasWorkLimit = {
  5: "This study exceeds the 5 × 5 atlas work limit. Choose 3 × 3, or reduce samples, lines, family members, trajectories, pursuers, or refinement in your study.",
  3: "This study exceeds the atlas work limit. Reduce samples, lines, family members, trajectories, pursuers, or refinement in your study, then try again.",
} as const;
// Reserve N capped previews and one original-quality inspection: the
// points, attractor iterations and densities, and level-set grids they
// retain. These are counts, not timings; fitted densities traverse iterates
// twice. An implicit request evaluates F at most at (cells + 1)² grid
// points; its crossings and refined points are bounded by Go per request.
// A curve's work is admitted by Go when the atlas generates: the previews'
// and one inspection's estimates (engine.Work), summed, within one study's
// engine.MaxWork (ParameterAtlas).
export function atlasBudget(
  config: Config,
  size: AtlasSize = 3,
  facts: AtlasFacts = {},
): {
  points: number;
  iterations: number;
  density: number;
  grid: number;
  error?: string;
} {
  const preview = atlasPreviewConfig(config, size);
  const n = size * size;
  const density = config.curve.format === "attractor";
  const implicit = config.curve.format === "implicit";
  const reserve = (c: Config) => {
    if (implicit)
      return {
        points: 0,
        iterations: 0,
        density: 0,
        grid: (c.curve.implicit.cells + 1) ** 2,
      };
    if (density) {
      const a = c.curve.attractor;
      return {
        points: c.lines + 1,
        iterations: a.discard + a.iterates * (a.fit ? 2 : 1),
        density: a.cells ** 2,
        grid: 0,
      };
    }
    const family =
      c.kind === "offset" && c.stack.enabled
        ? c.stack.count
        : c.kind === "envelope" && c.envelope.mode === "circle"
          ? 2
          : 0;
    const format = c.curve.format;
    const generated =
      format === "field"
        ? c.curve.field.seeds.length
        : format === "pursuit"
          ? c.curve.pursuit.pursuers.length
          : 1;
    const paths = 2 + (c.input === "curve" ? 0 : 1) + family + generated - 1;
    const points =
      paths * (c.samples + (refines(c) ? refineBudget : 0)) +
      (generated > 1 ? generated * c.lines : 0) +
      (format === "field" ? 21 * 21 : 0);
    return { points, iterations: 0, density: 0, grid: 0 };
  };
  const full = reserve(config),
    small = reserve(preview);
  const passes = inspections(config);
  const totals = {
    points: n * small.points + full.points,
    iterations: n * small.iterations + full.iterations,
    density: n * small.density + full.density,
    grid: n * small.grid + full.grid,
  };
  const over =
    (size !== 3 && size !== 5) ||
    config.lines > 256 ||
    n * preview.lines + passes * config.lines > 2560 ||
    totals.points > 500000 ||
    totals.iterations > 20000000 ||
    totals.density > 2000000 ||
    totals.grid > 2000000;
  const error = !atlasPairs(config, facts).length
    ? "This study has no curated parameter pair. Your study is kept."
    : !over
      ? undefined
      : size === 5 && !atlasBudget(config, 3, facts).error
        ? atlasWorkLimit[5]
        : atlasWorkLimit[3];
  return { ...totals, error };
}
export function atlasRangeError(
  ranges: AtlasRanges,
  pair: AtlasPairId = "roulette",
  size: AtlasSize = 3,
) {
  return axisRangeError(ranges, atlasPair(pair).axes, size);
}

/** The planar atlas: the shared queue (atlas-queue.ts) over PlanarStudy. */
export class ParameterAtlas extends AtlasQueue<PlanarStudy, Frame, ViewRect> {
  constructor(
    private engine: Pick<EngineClient, "compute" | "work"> &
      Partial<Pick<EngineClient, "dispose">>,
    changed: (state: AtlasState) => void,
  ) {
    super(engine, changed);
  }
  generate(
    study: PlanarStudy,
    ranges: AtlasRanges,
    options: AtlasOptions = {},
  ) {
    const pair =
      options.pair ??
      atlasPairs(study.config, options.facts)[0]?.id ??
      "roulette";
    const descriptor = atlasPair(pair);
    const size = options.size ?? 3;
    const facts = options.facts ?? {};
    this.begin(
      study,
      descriptor.axes,
      ranges,
      size,
      () =>
        atlasBudget(study.config, size, facts).error ??
        (!descriptor?.supports(study.config, facts)
          ? "This study has no curated parameter pair for that choice."
          : undefined) ??
        atlasRangeError(ranges, pair, size)?.message,
    );
  }
  protected geometry(frame: Frame) {
    return frame.result;
  }
  // Go estimates every variant's preview and full-quality inspection
  // (engine.Work); the previews' sum and the costliest inspection, twice when
  // refined to its view, must keep within one study's engine.MaxWork. A
  // refused 5 × 5 grid names 3 × 3 when its variants, the 5 × 5 grid's
  // every other row and column, would fit. A level set's or a density's
  // work is its grid or iterates (atlasBudget).
  protected admit(study: PlanarStudy, cells: readonly AtlasCell[]) {
    const format = study.config.curve.format;
    if (format === "implicit" || format === "attractor") return undefined;
    const size = this.size;
    const variants = cells.map((_, i) => this.variant(i).config);
    // The 3 × 3 grid's variants: the 5 × 5 grid's even rows and columns.
    const inSmaller = (_: unknown, i: number) =>
      (i % 5) % 2 === 0 && Math.floor(i / 5) % 2 === 0;
    const smaller = size === 5 ? variants.filter(inSmaller) : [];
    const n = variants.length;
    return this.engine
      .work(
        [
          ...variants.map((c) => atlasPreviewConfig(c, size)),
          ...variants,
          ...smaller.map((c) => atlasPreviewConfig(c, 3)),
        ],
        study.bounds,
      )
      .then(({ work, max }) => {
        const passes = inspections(study.config);
        const total = (previews: number[], full: number[]) =>
          previews.reduce((a, b) => a + b, 0) + passes * Math.max(...full);
        if (total(work.slice(0, n), work.slice(n, 2 * n)) <= max)
          return undefined;
        const fits =
          size === 5 &&
          total(work.slice(2 * n), work.slice(n, 2 * n).filter(inSmaller)) <=
            max;
        return atlasWorkLimit[fits ? 5 : 3];
      });
  }
  protected request(
    study: PlanarStudy,
    index: number,
    selection: { view?: ViewRect } | null,
  ) {
    const resolved = this.state.cells[index].frame?.config ?? study.config;
    const config = selection
      ? study.config
      : atlasPreviewConfig(study.config, this.size);
    return this.engine.compute(config, study.bounds, {
      diagnostics: study.probe.enabled,
      ...(selection &&
        study.probe.enabled &&
        study.probe.between && {
          probe: {
            t: parameterAt(
              resolved.curve.min,
              resolved.curve.max,
              study.probe.position,
            ),
          },
        }),
      ...(selection?.view && { view: selection.view }),
    });
  }
}
