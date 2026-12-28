// An implicit field's levels in relief (#785; physical/implicit.go): the contours of
// F at chosen values, each at a height that comes from its value. The setting a link
// saves, what is wrong with it before Go is asked, the report Go returns, and the
// words for them.
import { tiered } from "../help";
import { count, plural, readout } from "../number-format";
import type { FamilySettings } from "../planar-family";
import type { SchemaOf } from "../study-link";
import type { Config } from "../types";
import type { ClimbMember, ClimbOrder } from "./climb";
import {
  askedColors,
  colorsProblem,
  colorsSchema,
  openingBands,
  type StepColors,
} from "./colors";
import type { ReliefPhysical, ReliefSource } from "./model";
import {
  askedRiser,
  riserFields,
  wholeChamfer,
  type RiserProfile,
} from "./risers";

export type FieldForm = "filled" | "ridges";
// Which levels stand: the study's own, a family of count from one value to another,
// or both. Order "up" stands higher values of F high, "down" lower ones. Heights
// follow the values, or step evenly, from the relief to high. The rest is a terraced
// climb's (climb.ts); only raised lines have a riser.
export type FieldSetting = {
  form: FieldForm;
  which: "own" | "family" | "both";
  from: number;
  to: number;
  count: number;
  order: ClimbOrder;
  heights: "value" | "steps";
  high: number;
  riser?: RiserProfile;
  chamfer?: number;
  colors?: StepColors;
};
// A family's most levels, as the study's.
export const maxFamilyLevels = 64;

const reach: [number, number] = [-1e300, 1e300];
export const fieldSchema: SchemaOf<FieldSetting> = {
  fields: {
    form: { options: { filled: true, ridges: true } },
    which: { options: { own: true, family: true, both: true } },
    from: { range: reach },
    to: { range: reach },
    count: { range: [2, maxFamilyLevels] },
    order: { options: { up: true, down: true } },
    heights: { options: { value: true, steps: true } },
    high: { range: [0, 2000] },
    colors: { optional: colorsSchema },
    ...riserFields,
  },
};
export const wholeFamily = (n: number) =>
  Number.isInteger(n) && n >= 2 && n <= maxFamilyLevels;

export type FieldSource = Extract<ReliefSource, { kind: "field" }>;
const ownLevel = (source: FieldSource) =>
  source.studies[0].config.curve.implicit.level;
export const listed = (names: string[]) =>
  names.length < 3
    ? names.join(" and ")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

// The levels a setting asks for, ascending, each once. A family's are placed as the
// study's are (engine/contour.go), so that both ends are exact.
export function askedLevels(own: number, f: FieldSetting): number[] {
  const all = f.which === "family" ? [] : [own];
  if (f.which !== "own" && wholeFamily(f.count))
    for (let k = 0; k < f.count; k++) {
      const u = k / (f.count - 1);
      all.push(f.from * (1 - u) + f.to * u);
    }
  // Values that differ by rounding alone are one level: the study's is kept.
  const near = (a: number, b: number) =>
    Math.abs(a - b) <= 1e-12 * Math.max(Math.abs(a), Math.abs(b));
  return all
    .filter((v, i) => !all.slice(0, i).some((u) => near(u, v)))
    .sort((a, b) => a - b);
}

// What a study's relief opens as: the levels it draws, its overlay's where that
// sweeps the level. Those the drawing found closed fill as terraces. Any that is
// open, or that F breaks, leaves them all as lines: the plaque's edge would cut such
// a terrace thin. So does a study with one level alone. Lower values stand high,
// since F is least inside most implicit curves.
export function openingField(
  config: Config,
  family: FamilySettings | undefined,
  closed: boolean,
): FieldSetting {
  const own = config.curve.implicit;
  const swept = family?.enabled && family.target === "contourLevel";
  const { from, to, count: n } = swept ? family : own.family;
  const which = swept ? "family" : own.family.enabled ? "both" : "own";
  const setting: FieldSetting = {
    form: closed && which !== "own" ? "filled" : "ridges",
    which,
    from,
    to,
    count: n,
    order: "down",
    heights: "value",
    high: 9.2,
  };
  if (which === "own") return setting;
  const levels = askedLevels(own.level, setting);
  return levels.length < 2
    ? setting
    : { ...setting, colors: openingBands(levels.length) };
}

// physical.FieldLevels.
export type FieldRequest = Pick<
  FieldSetting,
  "form" | "order" | "heights" | "high" | "riser" | "chamfer"
> & { levels: number[] };
export function fieldOf(
  source: ReliefSource,
  p: Pick<ReliefPhysical, "field">,
): FieldRequest | undefined {
  if (source.kind !== "field" || !p.field) return undefined;
  const { form, order, heights, high, riser, chamfer } = p.field;
  const levels = askedLevels(ownLevel(source), p.field);
  return {
    form,
    levels,
    order,
    heights,
    high,
    ...(form === "ridges" &&
      levels.length > 1 &&
      askedRiser({ riser, chamfer })),
  };
}
export const fieldColors = (
  source: ReliefSource,
  p: Pick<ReliefPhysical, "field" | "floor">,
): StepColors | undefined =>
  p.field?.colors && (fieldOf(source, p)?.levels.length ?? 0) > 1
    ? askedColors(p.field.colors, p.floor)
    : undefined;

// What is wrong with the setting, before Go is asked.
export function fieldProblem(source: FieldSource, f: FieldSetting) {
  if (f.which !== "own") {
    for (const k of ["from", "to"] as const)
      if (!Number.isFinite(f[k]))
        return { field: `field.${k}`, message: "Enter a value of F." };
    if (!wholeFamily(f.count))
      return {
        field: "field.count",
        message: `Levels must be a whole number, 2–${maxFamilyLevels}.`,
      };
    if (f.from === f.to)
      return {
        field: "field.to",
        message: "The last level must differ from the first.",
      };
  }
  const n = askedLevels(ownLevel(source), f).length;
  if (n < 2) return;
  if (!Number.isFinite(f.high))
    return { field: "field.high", message: "Enter a length in millimeters." };
  if (f.form === "ridges" && !wholeChamfer(f))
    return {
      field: "field.chamfer",
      message: "The chamfer must be a whole number of layers, 1 or more.",
    };
  return f.colors && colorsProblem(f.colors, n, "level");
}
// Settings that can be prepared and linked: a value left unusable where its field is
// gone returns to what the study opens on.
export function settledField(
  source: ReliefSource,
  p: ReliefPhysical,
): ReliefPhysical {
  if (source.kind !== "field") return p;
  const opening = openingField(source.studies[0].config, undefined, false);
  if (!p.field) return { ...p, field: opening };
  const f = { ...p.field };
  if (f.which === "own") {
    if (![f.from, f.to].every(Number.isFinite))
      [f.from, f.to] = [opening.from, opening.to];
    if (!wholeFamily(f.count)) f.count = opening.count;
    if (!Number.isFinite(f.high)) f.high = opening.high;
  }
  if ((f.form !== "ridges" || f.which === "own") && !wholeChamfer(f))
    delete f.chamfer;
  return JSON.stringify(f) === JSON.stringify(p.field) ? p : { ...p, field: f };
}

// physical.FieldReport: the levels ascending, with places in the study's own units
// and, as at, on the plaque in millimeters. Islands are closed loops with what
// stands past the level inside, hollows with it outside; open lines are cut by the
// disk, and ends of them stop inside it.
export type FieldReport = {
  form: FieldForm;
  order: ClimbOrder;
  heights: FieldSetting["heights"];
  fillable: boolean;
  reason?: string;
  levels: {
    level: number;
    top: number;
    layer: number;
    reached: boolean;
    islands: number;
    hollows: number;
    open: number;
    ends?: number;
    contacts?: number[];
    cells: number;
    settled: boolean;
  }[];
  contacts?: {
    x: number;
    y: number;
    at: [number, number];
    level: number;
    arms: number;
    short?: number;
  }[];
  saddles?: { x: number; y: number; at: [number, number]; value: number }[];
  jumps?: number[];
  jumpCount?: number;
};
// physical.FieldRefusal: what stands in the way of filling.
export type FieldRefusal = { jumps: number; ends: number };

const mm = (v: number) => `${readout(v, 4)} mm`;
const small = ["no", "one", "two", "three", "four", "five", "six"];
const several = (n: number, one: string, many = `${one}s`) =>
  `${small[n] ?? count(n)} ${n === 1 ? one : many}`;
const point = (p: { x: number; y: number }) =>
  // A saddle found to rounding reads as the round number it is.
  `(${[p.x, p.y].map((v) => readout(Math.abs(v) < 1e-9 ? 0 : v, 4)).join(", ")})`;

// Which values stand low, for the note beside Reverse the climb, as asked for.
export const fieldEnds = (order: ClimbOrder) =>
  order === "up"
    ? "Higher values of F stand high, and lower ones low."
    : "Lower values of F stand high, and higher ones low.";

// What one level is on the plaque.
export function levelShape(f: FieldReport, i: number) {
  const l = f.levels[i];
  if (!l.reached) return "never reached here";
  const parts =
    f.form === "filled"
      ? [
          l.islands && several(l.islands, "island"),
          l.hollows && several(l.hollows, "hollow"),
        ]
      : [
          l.islands + l.hollows &&
            several(l.islands + l.hollows, "closed loop"),
        ];
  parts.push(
    l.open &&
      several(l.open, "line that the disk cuts", "lines that the disk cuts"),
  );
  const n = l.contacts?.length ?? 0;
  const at =
    n === 0
      ? ""
      : n === 1
        ? ` touching at one point, ${point(f.contacts![l.contacts![0]])}`
        : ` touching at ${several(n, "point")}`;
  return `${listed(parts.filter((p) => !!p) as string[])}${at}`;
}

// The level followed in the drawing: its value and height, what it is there, and
// what the print makes of a contact.
export function levelText(f: FieldReport, m: ClimbMember) {
  const i = m.index,
    l = f.levels[i];
  const head = `Level ${count(i + 1)} of ${count(f.levels.length)}, F = ${readout(l.level, 4)}, `;
  if (!l.reached)
    return `${head}is never reached here. Its step, ${mm(l.top)} high, stays empty.`;
  const contact = l.contacts?.length
    ? f.form === "filled"
      ? ` The contact has no width: F has a saddle there. The tips stop within ${readout(Math.max(...l.contacts.map((c) => f.contacts![c].short ?? 0)), 2)} mm of it.`
      : " The contact has no width: F has a saddle there. The lines cross it at their own width."
    : "";
  const covered =
    m.shown === 1
      ? ""
      : ` Higher levels cover ${m.shown ? `${readout(Math.min(99, 100 * (1 - m.shown)), 2)}%` : "all"} of it.`;
  return `${head}stands ${mm(l.top)} high: ${levelShape(f, i)}.${contact}${covered}`;
}

// Where the levels stand, for the report.
export function fieldTops(f: FieldReport, rest: number, framed: boolean) {
  const [first, last] = [f.levels[0], f.levels.at(-1)!];
  const each =
    f.levels.length === 1
      ? `Level F = ${readout(first.level, 4)} stands at ${mm(first.top)}.`
      : `${plural(f.levels.length, "level")}, from F = ${readout(first.level, 4)} at ${mm(first.top)} to F = ${readout(last.level, 4)} at ${mm(last.top)}, ${f.heights === "value" ? "in proportion to F" : "an even step apart"}.`;
  return `${each}${framed ? ` The frame stands at ${mm(Math.min(first.top, last.top))}.` : ""} The floor's top is at ${mm(rest)}.`;
}
// Each level's line of the list.
export const levelRow = (f: FieldReport, i: number) =>
  `F = ${readout(f.levels[i].level, 4)}: ${mm(f.levels[i].top)} high, ${levelShape(f, i)}.`;

// The values at which loops join or part, each once, and where.
export function saddleNote(f: FieldReport) {
  const values = new Map<string, NonNullable<FieldReport["saddles"]>>();
  for (const s of f.saddles ?? []) {
    const v = readout(Math.abs(s.value) < 1e-12 ? 0 : s.value, 4);
    values.set(v, [...(values.get(v) ?? []), s]);
  }
  if (!values.size) return "";
  const all = [...values]
    .slice(0, 4)
    .map(([v, at]) =>
      at.length === 1
        ? `F = ${v}, at ${point(at[0])}`
        : `F = ${v}, at ${several(at.length, "point")}`,
    );
  return `Lines join or part at ${listed(all)}${values.size > 4 ? `, and at ${several(values.size - 4, "other value")}` : ""}.`;
}
// What the marks on the view from above are, if there are any.
export const fieldMarked = (f: FieldReport) =>
  [
    f.contacts?.length && "Contact (ring)",
    f.jumps?.length && "Break in F (cross)",
  ]
    .filter(Boolean)
    .join(", ") || undefined;
// Why terraces do not hold these levels, if they do not.
export const fillNote = (f: FieldReport) =>
  f.reason
    ? `${f.reason} Raised lines show the levels; they cannot be filled.`
    : f.form === "ridges"
      ? "F is continuous across these levels, so they can be filled too."
      : "";

export const fieldHelp = {
  form: tiered(
    "The steps between levels filled as terraces, or each level as a raised line.",
    "Each point of a terrace stands on the last level its own F has passed, so every edge is a level. F must be continuous across them: at a pole, or where a level meets points without a value, only lines stand.",
  ),
  which: tiered(
    "The level the study draws, a family of levels, or both.",
    "They open as the study draws them, and changing them here leaves the study alone. Levels the plaque never reaches are named in the report.",
  ),
  from: "The first level: any value of F.",
  to: "The last level: any other value of F.",
  count: tiered(
    `How many levels, evenly spaced in F: 2–${maxFamilyLevels}.`,
    "Each ends on a printer's layer of its own. Many of them need a higher rise.",
  ),
  heights: tiered(
    "Height in proportion to F, or even steps.",
    "In proportion, equal heights are equal changes in F. Levels close in value may then need a higher rise to keep a layer each.",
  ),
  low: "The lowest level's and frame's rise: above 0, at most 20 mm.",
  high: tiered(
    "The highest level's rise: above the low one, at most 2,000 mm.",
    "It is measured from the floor's top. A top past the printer's build height fails the build envelope check.",
  ),
  disk: tiered(
    "The part of the plane the plaque holds, in the study's units; empty is every closed level.",
    "Where a level leaves the study's window, empty is the largest disk inside it. A membrane fills the plaque to its own edge. Lines beyond the disk are cut at its edge.",
  ),
};
