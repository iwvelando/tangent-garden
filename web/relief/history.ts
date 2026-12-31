// A loop's history in relief (#783; physical/history.go): the outlines it has at
// chosen times as it shrinks, each at a height of its own. The setting a link
// saves, what is wrong with it before Go is asked, the report Go returns, and
// the words for them.
import { tiered } from "../help";
import { wait } from "../engraving-progress";
import { count, percent, plural, readout } from "../number-format";
import type { ShortenRequest } from "../shorten/model";
import type { SchemaOf } from "../study-link";
import type { ClimbMember, ClimbOrder } from "./climb";
import {
  askedColors,
  colorsProblem,
  colorsSchema,
  type StepColors,
} from "./colors";
import type { ReliefPhysical, ReliefSource } from "./model";
import { basinStage, type BasinStage } from "./basins";
import { lightStage, type LightStage } from "./light";
import { visitStage, type VisitStage } from "./visits";
import {
  askedRiser,
  riserFields,
  wholeChamfer,
  type RiserProfile,
} from "./risers";

export type HistoryForm = "ridges" | "filled";
export type HistoryStart = "loop" | "inside" | "inward" | "share";
// physical.History. Count outlines, an even step of a round loop's radius apart,
// from start (from is its share of the extinction time where it is a "share") to
// until, a share too. Order is "up" for the first outline low. Heights step
// evenly or follow time, from the relief to high. The rest is a terraced climb's
// (climb.ts); only ridges have a riser.
export type History = {
  form: HistoryForm;
  count: number;
  start: HistoryStart;
  from?: number;
  until: number;
  order: ClimbOrder;
  heights: "steps" | "time";
  high: number;
  riser?: RiserProfile;
  chamfer?: number;
  colors?: StepColors;
};
// The signature flower's opening: every outline shows, and each band of them
// takes a filament of its own.
export const openingHistory: History = {
  form: "ridges",
  count: 6,
  start: "loop",
  until: 0.96,
  order: "up",
  heights: "steps",
  high: 9.2,
  // What openingBands gives six.
  colors: {
    floor: 1,
    frame: "layer",
    bands: [
      { from: 1, filament: 2 },
      { from: 4, filament: 3 },
      { from: 6, filament: 4 },
    ],
  },
};
// physical.maxHistory.
export const maxOutlines = 64;

export const historySchema: SchemaOf<History> = {
  fields: {
    form: { options: { ridges: true, filled: true } },
    count: { range: [2, maxOutlines] },
    start: {
      options: { loop: true, inside: true, inward: true, share: true },
    },
    from: { optional: { range: [0, 1] } },
    until: { range: [0, 1] },
    order: { options: { up: true, down: true } },
    heights: { options: { steps: true, time: true } },
    high: { range: [0, 2000] },
    colors: { optional: colorsSchema },
    ...riserFields,
  },
};
export const wholeOutlines = (n: number) =>
  Number.isInteger(n) && n >= 2 && n <= maxOutlines;

// The loop a relief freezes: the study's own request, without times.
export type LoopRequest = Omit<ShortenRequest, "times">;

// The history a relief is asked for, each value only where it applies.
export function historyOf(
  source: ReliefSource,
  p: Pick<ReliefPhysical, "history">,
): Omit<History, "colors"> | undefined {
  if (source.kind !== "loop") return undefined;
  const { colors: _, riser, chamfer, from, ...h } = p.history ?? openingHistory;
  return {
    ...h,
    ...(h.start === "share" && { from: from ?? 0 }),
    ...(h.form === "ridges" && askedRiser({ riser, chamfer })),
  };
}
export const historyColors = (
  source: ReliefSource,
  p: Pick<ReliefPhysical, "history" | "floor">,
): StepColors | undefined =>
  source.kind === "loop" && p.history?.colors
    ? askedColors(p.history.colors, p.floor)
    : undefined;

// What is wrong with the setting, before Go is asked.
export function historyProblem(h: History) {
  if (!wholeOutlines(h.count))
    return {
      field: "history.count",
      message: `Outlines must be a whole number, 2–${maxOutlines}.`,
    };
  if (!Number.isFinite(h.high))
    return {
      field: "history.high",
      message: "Enter a length in millimeters.",
    };
  for (const k of ["from", "until"] as const) {
    if (k === "from" && h.start !== "share") continue;
    const v = h[k] ?? 0;
    if (!(v >= 0 && v < 1) || (k === "until" && v === 0))
      return {
        field: `history.${k}`,
        message:
          k === "from"
            ? "Enter a share of the extinction time, from 0 to below 1."
            : "Enter a share of the extinction time, above 0 and below 1.",
      };
  }
  if (h.form === "ridges" && !wholeChamfer(h))
    return {
      field: "history.chamfer",
      message: "The chamfer must be a whole number of layers, 1 or more.",
    };
  return h.colors && colorsProblem(h.colors, h.count, "landing");
}
// Settings that can be prepared and linked: where a value's field is gone, one
// left unusable goes with it.
export function settledHistory(
  source: ReliefSource,
  p: ReliefPhysical,
): ReliefPhysical {
  if (source.kind !== "loop") return p;
  const h = p.history ?? openingHistory;
  const { from, chamfer, ...rest } = h;
  const idleFrom =
    h.start !== "share" && from !== undefined && !(from >= 0 && from < 1);
  const idleChamfer = h.form !== "ridges" && !wholeChamfer(h);
  if (p.history && !idleFrom && !idleChamfer) return p;
  return {
    ...p,
    history: {
      ...rest,
      ...(from !== undefined && !idleFrom && { from }),
      ...(chamfer !== undefined && !idleChamfer && { chamfer }),
    },
  };
}

// physical.HistoryReport: the extinction time in the loop's own units, the share
// of it the solver followed, and each outline in the order of time; lengths and
// areas on the plaque in millimeters. Reason says why they do not nest, if not.
export type HistoryReport = {
  form: HistoryForm;
  order: ClimbOrder;
  heights: "steps" | "time";
  extinction: number;
  end: number;
  nested: boolean;
  reason?: string;
  outlines: {
    t: number;
    share: number;
    square: number;
    area: number;
    radius: number;
    error: number;
    top: number;
    layer: number;
  }[];
  steps: {
    relation: "inside" | "close" | "cross" | "outside";
    gap: number;
    need: number;
    beyond?: number;
    outside?: number;
  }[];
};
// physical.HistoryRefusal: the pair that does not nest, by their places from 1,
// and the starts that would for this loop, each with the share it comes at.
export type HistoryRefusal = {
  pair: [number, number];
  step: HistoryReport["steps"][number];
  offers: { start: "inside" | "inward"; from: number }[];
};
// physical.Stage: what a preparation is about to do. A loop may be followed three
// times, so that each shows how far off another is; left is about how many
// seconds of that remain, 0 when nothing is known yet.
export type HistoryStage = {
  name: "follow" | "nesting" | "solid";
  step: number;
  of: number;
  left: number;
};
export function stageText(
  s: HistoryStage | VisitStage | BasinStage | LightStage,
) {
  if (s.name === "visits") return visitStage(s);
  if (s.name === "basins" || s.name === "borders") return basinStage(s);
  if (s.name === "light") return lightStage(s);
  if (s.name === "solid") return "Building the solid…";
  if (s.name === "nesting") return "Looking for times that nest…";
  const left = s.left >= 2 ? `, about ${wait(s.left)} left` : "";
  return s.step === 1
    ? "Following the loop…"
    : `Following it more closely, ${count(s.step)} of ${count(s.of)}${left}…`;
}

// What Go refused can become: ridges at the same times, or a start that nests.
export const offered = (r: HistoryRefusal) => [
  { name: "Ridges at these times", change: { form: "ridges" as const } },
  ...r.offers.map((o) => ({
    name:
      o.start === "inside"
        ? `The loop, then times from ${percent(o.from)} of T`
        : o.from
          ? `Times from ${percent(o.from)} of T, when it only moves inward`
          : "Every time: it only moves inward",
    change: { start: o.start },
  })),
];

const mm = (v: number) => `${readout(v, 4)} mm`;
const atTime = (o: HistoryReport["outlines"][number]) =>
  o.share === 0 ? "the loop itself" : `t = ${readout(o.share, 3)} T`;

// Which end stands low, for the note beside Reverse the climb, as asked for.
export function historyEnds(form: HistoryForm, order: ClimbOrder) {
  if (form === "ridges")
    return order === "up"
      ? "The first outline stands low and the last high."
      : "The first outline stands high and the last low.";
  return order === "up"
    ? "The first outline stands low, and later ones rise from it in steps."
    : "The first outline is the rim of a bowl, and later ones step down into it.";
}

// Where the outlines stand, for the report.
export function historyTops(h: HistoryReport, rest: number, framed: boolean) {
  const [first, last] = [h.outlines[0], h.outlines.at(-1)!];
  const step =
    h.heights === "time"
      ? "in proportion to time, and so to the area lost"
      : "an even step apart";
  return `${plural(h.outlines.length, "outline")}, from ${atTime(first)} at ${mm(first.top)} to ${atTime(last)} at ${mm(last.top)}, ${step}. T = ${readout(h.extinction, 4)} is when the loop would vanish.${framed ? ` The frame stands at ${mm(Math.min(first.top, last.top))}.` : ""} The floor's top is at ${mm(rest)}.`;
}
// Each outline's line of the list.
export function outlineRow(
  h: HistoryReport,
  i: number,
  m: Pick<ClimbMember, "shown"> | undefined,
) {
  const o = h.outlines[i];
  const shows =
    m && m.shown < 1
      ? `, ${readout(Math.min(99, 100 * m.shown), 2)}% of it showing`
      : "";
  return `Outline ${count(i + 1)}, ${atTime(o)}: ${mm(o.top)} high, enclosing ${count(Math.round(o.area))} mm²${shows}.`;
}
// The outline followed in the drawing.
export function outlineText(h: HistoryReport, m: ClimbMember) {
  const o = h.outlines[m.index];
  const covered =
    m.shown === 1
      ? h.form === "ridges"
        ? " No higher outline crosses it."
        : ""
      : ` Higher outlines cover ${m.shown ? `${readout(Math.min(99, 100 * (1 - m.shown)), 2)}%` : "all"} of it.`;
  return `Outline ${count(m.index + 1)} of ${count(h.outlines.length)}, ${atTime(o)}, stands ${readout(m.top, 3)} mm high and encloses as much as a circle ${readout(o.radius, 3)} mm in radius.${covered}`;
}
// Why ridges alone show these times, if they do not nest.
export const crossingNote = (h: HistoryReport) =>
  h.reason
    ? `${h.reason} Ridges show both; they cannot be filled.`
    : h.form === "ridges"
      ? "Each outline lies inside the one before, so these times can be filled too."
      : "";

export const historyHelp = {
  form: tiered(
    "Each outline as a raised line, or each one's inside filled as a terrace.",
    "Ridges show any times: where they cross, the higher stands over its whole width. Terraces need every outline strictly inside the one before it, by more than the solver is uncertain. A smaller area is not enough: a notch moves outward as it fills.",
  ),
  count: tiered(
    `How many times of the loop stand on the plaque: 2–${maxOutlines}.`,
    "They are spaced so that a round loop would shrink evenly. Each ends on a layer of its own.",
  ),
  start: tiered(
    "The first time, and whether later ones wait until they fit inside.",
    "Later outlines lie inside the loop only once its deepest notch is passed, if ever. Once no part moves outward, every later outline lies inside the one before.",
  ),
  from: tiered(
    "The first outline's time over T: 0 to below 1.",
    "T is the time at which the loop would vanish, its area over 2π.",
  ),
  until: tiered(
    "The last outline's time over T: below 1.",
    "T is the time at which the loop would vanish, its area over 2π. At 0.96 a round loop has a fifth of its radius left. How near 1 it can come depends on how far the solver follows the loop.",
  ),
  heights: tiered(
    "Even steps, or height in proportion to time.",
    "The loop loses area at a steady rate, 2π per unit of time, so in proportion to time equal heights are equal areas lost. Outlines close in time may then need a higher rise to keep a layer each.",
  ),
  low: "The lowest outline's and frame's rise: above 0, at most 20 mm.",
  high: tiered(
    "The highest outline's rise: above the low one, at most 2,000 mm.",
    "It is measured from the floor's top. A top past the printer's build height fails the build envelope check.",
  ),
};
