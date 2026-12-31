// Newton basins in relief (#790; physical/basins.go): the setting a link saves, what is
// wrong with it before Go is asked, the report Go returns with its sections and the
// outcomes it was classified into, and the words for them.
import { tiered } from "../help";
import { wait } from "../engraving-progress";
import { count, percent, plural, readout } from "../number-format";
import type { SchemaOf } from "../study-link";
import type { NewtonRoot } from "../newton/model";
import {
  askedColors,
  colorsProblem,
  colorsSchema,
  type StepColors,
} from "./colors";
import type { ReliefPhysical, ReliefSource } from "./model";
import { maxTerraces, visitBlur, wholeTerraces } from "./visits";

export type BasinReading = "borders" | "steps";
// What the heights tell; the high rise, a border's width at half its height and the blur
// steps are averaged over, in millimeters; the steps that stand at the floor and at full
// height, absent for automatic; whether places without a count stand at the floor, not at
// full height; and the terraces the height is cut into, absent for a smooth surface, with
// their filaments. Moment is how far along the study's motion the roots were, absent for
// its start: the study's own, which a link needs to freeze the same roots.
export type BasinSetting = {
  reading: BasinReading;
  high: number;
  width: number;
  blur: number;
  from?: number;
  full?: number;
  unsettled?: "floor";
  terraces?: number;
  colors?: StepColors;
  moment?: number;
};

export const maxSteps = 2048;
export const openingBasins: BasinSetting = {
  reading: "borders",
  high: 5,
  width: 2,
  blur: 1,
};
type Cut = Pick<BasinSetting, "terraces" | "colors">;
// A border's crest over its foot, in a second filament; steps by the few, a ground, the
// slopes and the slow heights.
export const openingCuts: Record<BasinReading, Cut> = {
  borders: {
    terraces: 2,
    colors: { floor: 1, bands: [{ from: 1, filament: 2 }] },
  },
  steps: {
    terraces: 8,
    colors: {
      floor: 1,
      bands: [
        { from: 1, filament: 2 },
        { from: 4, filament: 3 },
      ],
    },
  },
};
// The setting cut as asked, or smooth.
export const cutBasins = (
  { terraces: _, colors: __, ...b }: BasinSetting,
  cut?: Cut,
): BasinSetting => ({ ...b, ...(cut && structuredClone(cut)) });

const steps: [number, number] = [0, maxSteps];
export const basinSchema: SchemaOf<BasinSetting> = {
  fields: {
    reading: { options: { borders: true, steps: true } },
    high: { range: [0, 2000] },
    width: { range: visitBlur },
    blur: { range: visitBlur },
    from: { optional: { range: steps } },
    full: { optional: { range: steps } },
    unsettled: { optional: { options: { floor: true } } },
    terraces: { optional: { range: [1, maxTerraces] } },
    colors: { optional: colorsSchema },
    moment: { optional: { range: [0, 1] } },
  },
};

// physical.NewtonSource.
export type NewtonFrozen = {
  roots: NewtonRoot[];
  iterations: number;
  view: { x: number; y: number; span: number };
};
// physical.Basins: the reading's own lengths and counts alone.
export type BasinRequest = {
  reading: BasinReading;
  high: number;
  width?: number;
  blur?: number;
  from?: number;
  full?: number;
  unsettled?: "floor";
  terraces?: number;
};
export function basinsOf(
  source: ReliefSource,
  p: Pick<ReliefPhysical, "basins">,
): BasinRequest | undefined {
  if (source.kind !== "newton" || !p.basins) return undefined;
  const { reading, high, width, blur, from, full, unsettled, terraces } =
    p.basins;
  return {
    reading,
    high,
    ...(reading === "borders"
      ? { width }
      : {
          blur,
          ...(from !== undefined && { from }),
          ...(full !== undefined && { full }),
          ...(unsettled && { unsettled }),
        }),
    ...(terraces !== undefined && { terraces }),
  };
}
// One terrace takes no filaments to tell it from another.
export const basinColors = (
  source: ReliefSource,
  p: Pick<ReliefPhysical, "basins" | "floor">,
): StepColors | undefined =>
  p.basins?.colors && (basinsOf(source, p)?.terraces ?? 0) > 1
    ? askedColors(p.basins.colors, p.floor)
    : undefined;

// What is wrong with the setting, before Go is asked.
export function basinProblem(
  b: BasinSetting,
): { field: string; message: string } | undefined {
  const lengths = ["high", b.reading === "borders" ? "width" : "blur"] as const;
  for (const k of lengths)
    if (!Number.isFinite(b[k]))
      return {
        field: `basins.${k}`,
        message: "Enter a length in millimeters.",
      };
  if (b.reading === "steps") {
    // Go reads 0 as automatic, which an empty field asks for.
    if (b.full !== undefined && !(b.full > 0))
      return {
        field: "basins.full",
        message: "Full height must be above 0 steps; empty is automatic.",
      };
    if (b.full !== undefined && b.full <= (b.from ?? 0))
      return {
        field: "basins.full",
        message: "Full height's steps must be above the floor's.",
      };
  }
  if (!wholeTerraces(b.terraces))
    return {
      field: "basins.terraces",
      message: `Terraces must be a whole number, 1–${count(maxTerraces)}.`,
    };
  return b.colors && (b.terraces ?? 0) > 1
    ? colorsProblem(b.colors, b.terraces!, "landing")
    : undefined;
}

// Settings that can be prepared and linked: a relief of basins always has its setting,
// and the lengths it hides return to their opening ones where they were left unusable.
export function settledBasins(
  source: ReliefSource,
  p: ReliefPhysical,
  opening: ReliefPhysical,
): ReliefPhysical {
  if (source.kind !== "newton") return p;
  const b = p.basins ?? openingBasins;
  // The other reading's: its field is not there to correct.
  const hidden = b.reading === "borders" ? "blur" : "width";
  const kept = b[hidden] >= visitBlur[0] && b[hidden] <= visitBlur[1];
  // As are the counts a border has none of.
  const counted = (v = 0) => v >= 0 && v <= maxSteps;
  const unread =
    b.reading === "borders" &&
    (!counted(b.from) ||
      !counted(b.full) ||
      (b.full !== undefined && !(b.full > (b.from ?? 0))));
  const line = p.line > 0 && p.line <= 20,
    relief = p.relief > 0 && p.relief <= 20,
    tolerance =
      p.tolerance === undefined || (p.tolerance >= 0.001 && p.tolerance <= 1);
  if (p.basins && kept && !unread && line && relief && tolerance) return p;
  const { tolerance: t, ...rest } = p;
  const { from, full, ...basins } = b;
  return {
    ...rest,
    line: line ? p.line : opening.line,
    relief: relief ? p.relief : opening.relief,
    ...(tolerance && t !== undefined && { tolerance: t }),
    basins: {
      ...basins,
      ...(!kept && { [hidden]: openingBasins[hidden] }),
      ...(!unread && from !== undefined && { from }),
      ...(!unread && full !== undefined && { full }),
    },
  };
}

// physical.BasinReport: shares are of the plaque, lengths in millimeters.
export type BasinReport = {
  reading: BasinReading;
  high: number;
  width?: number;
  blur?: number;
  terraces?: number;
  evaluator: string;
  iterations: number;
  samples: number;
  on: number;
  spacing: number;
  outcomes: { root: number; members: number[]; share: number }[];
  // The starts that settle at no root: on a cycle, by proof, of these periods; and those
  // without a verdict.
  cycle: number;
  periods?: number[];
  undecided: number;
  precision: number;
  critical: number;
  // Border points, when the heights tell them.
  borders?: number;
  cycleBorders?: number;
  bridged?: number;
  // The steps at the floor, at full height and to a terrace, and what was found.
  from: number;
  full: number;
  automaticFrom?: boolean;
  automaticFull?: boolean;
  each?: number;
  least: number;
  peak: number;
  below?: number;
  clipped?: number;
  unsettled: number;
  at?: "full" | "floor";
  removed?: number;
  filled?: number;
  changed?: number;
  map: { side: number; step: number; off: [number, number] };
  // The outcome at every node of the map: a root's number, 0 for none known, or 255 for
  // a cycle.
  marks?: Uint8Array;
  // sectionTurns sections through the center, a degree apart, each from one edge to the
  // other: at each place the steps, NaN for no count, its outcome, the distance to the
  // nearest border and the surface's height.
  sections?: Float64Array;
};
export const markCycle = 255;

const sectionTurns = 180;
const values = 4;
export const basinPlaces = (r: BasinReport) =>
  (r.sections?.length ?? 0) / sectionTurns / values;
export type BasinPlace = {
  // From 0 to 1 along the section.
  along: number;
  steps: number;
  mark: number;
  border: number;
  height: number;
};
export function basinSection(r: BasinReport, turn: number): BasinPlace[] {
  const n = basinPlaces(r);
  if (!(n >= 2)) return [];
  const row = r.sections!.subarray(turn * n * values, (turn + 1) * n * values);
  return Array.from({ length: n }, (_, i) => ({
    along: i / (n - 1),
    steps: row[values * i],
    mark: row[values * i + 1],
    border: row[values * i + 2],
    height: row[values * i + 3],
  }));
}
// The place followed along a section; none yet follows its highest.
export function basinAlong(all: BasinPlace[], at: number | undefined) {
  if (!all.length) return undefined;
  if (at === undefined)
    return all.reduce((a, b) => (b.height > a.height ? b : a));
  return all[Math.round(Math.max(0, Math.min(1, at)) * (all.length - 1))];
}

const mm = (v: number) => `${readout(v, 3)} mm`;
export const stepped = (v: number) =>
  `${readout(v, 3)} step${readout(v, 3) === "1" ? "" : "s"}`;
// What a root is called: those in one place by all their numbers.
export const rootName = (r: BasinReport, mark: number) => {
  const members = r.outcomes.find((o) => o.root === mark)?.members ?? [mark];
  return `${members.length > 1 ? "roots" : "root"} ${members.join(" and ")}`;
};
export const markName = (r: BasinReport, mark: number) =>
  mark === markCycle
    ? "Cycle"
    : mark
      ? rootName(r, mark).replace(/^r/, "R")
      : "Undecided";

// Where a start ends, and why the surface stands as high as it does there.
export function basinText(r: BasinReport, p: BasinPlace) {
  const stands = `The surface stands ${mm(p.height)} above the bed.`;
  const ends =
    p.mark === markCycle
      ? "This start falls into a cycle that is no root"
      : p.mark
        ? `This start settles at ${rootName(r, p.mark)}`
        : "Where this start settles is not decided";
  if (r.reading === "borders")
    return `${ends}. ${Number.isFinite(p.border) ? `The nearest border is ${mm(p.border)} away. ` : ""}${stands}`;
  const cut = p.steps > r.full * (1 + 1e-9) ? ", past full height" : "";
  return Number.isNaN(p.steps)
    ? `${ends}. Too few starts near it settle to count their steps. ${stands}`
    : `${ends}. Those near it take ${stepped(p.steps)} on average${cut}. ${stands}`;
}
// Room for the most that is ever said.
export const longestBasin = (r: BasinReport) =>
  [
    { steps: 2047.9, mark: markCycle },
    { steps: NaN, mark: markCycle },
  ]
    .map((p) => basinText(r, { ...p, along: 0, border: 99.99, height: 99.99 }))
    .reduce((a, b) => (b.length > a.length ? b : a));

// Where the surface stands, for the report.
export const basinTops = (
  r: BasinReport,
  rest: number,
  top: number,
  landings: number | undefined,
) =>
  `The surface rises from the floor's top at ${readout(rest)} mm to ${readout(top, 5)} mm${landings ? ` in ${plural(landings, "terrace")}` : ""}, highest ${r.reading === "borders" ? "where basins meet" : "where starts take longest to settle"}.`;

// The stage of a long classification.
export type BasinStage = {
  name: "basins" | "borders";
  step: number;
  of: number;
  left: number;
};
export const basinStage = (s: BasinStage) =>
  `${s.name === "borders" ? "Finding borders" : "Following starts"}, ${percent(s.step / s.of)}${s.left >= 2 ? `, about ${wait(s.left)} left` : ""}…`;

export const basinHelp = {
  floor: "Material under the surface: above 0, at most 20 mm.",
  high: tiered(
    "The rise at full height: above 0, at most 2,000 mm.",
    "It is measured from the floor's top. Terraces need a layer each.",
  ),
  width: tiered(
    "How wide a border's ridge is at half its height: 0.2–300 mm.",
    "The height falls away with the distance to the nearest border alone. Borders closer than this run together. One under the finest wall fails its check.",
  ),
  blur: tiered(
    "The radius steps are averaged over: 0.2–300 mm.",
    "Next to a border the steps grow without end, in spikes finer than any nozzle. The average keeps their ridge and smooths its grain.",
  ),
  from: tiered(
    "The steps that stand at the floor; empty is automatic: 0–2,048.",
    "Places that take fewer stand at the floor too. Automatic is the whole number below the fewest found.",
  ),
  full: tiered(
    "Steps at full height; empty is automatic. Above 0, at most 2,048.",
    "Slower places are cut off level. Automatic is what all but the slowest hundredth of the plaque needs. In terraces it is enough for each to stand for a whole number of steps.",
  ),
  terraces: {
    borders: tiered(
      "Even levels above the floor: 1–1,000, a layer each.",
      "Each place takes the nearest level, on a whole layer. Islands and pits too small to print take the level around them; the notes count them.",
    ),
    steps: tiered(
      "Even levels above the floor: 1–1,000, a layer each.",
      "A terrace holds the places that take more steps than the one below it stands for, and no more than its own. Islands and pits too small to print take the level around them; the notes count them.",
    ),
  },
  unsettled: tiered(
    "Where places that settle at no root stand.",
    "A cycle never settles, and undecided starts outlast the study's iterations, so full height is the default. The floor sets them apart from slow basins. The drawing marks them either way.",
  ),
  disk: tiered(
    "The part of the plane the plaque holds; empty is the study's view.",
    "The view's own disk is centered with it and touches the top and bottom of its 1000 by 760 frame. The center must lie within ±4 and the radius be above 0 and at most 8.",
  ),
  grid: "The surface's grid step: 0.05–1 mm; empty takes a sixth of the ridge or the blur, at most 0.5 mm.",
};
