// A packing whose circles rise by the generation they were born in (#777;
// physical/births.go): the setting a link saves, when it applies, the report Go
// returns with each generation's height and each circle's place, and the words
// for them.
import type { GardenRequest } from "../garden/model";
import { tiered } from "../help";
import { count, plural, readout } from "../number-format";
import type { SchemaOf } from "../study-link";
import type { ClimbOrder } from "./climb";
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

// Order is "up" for the seed circles low, "down" for them high; layers, how
// many of the printer's each generation stands past the one before. The relief
// is the lowest generation's rise. Riser, chamfer and colors are a terraced
// climb's (climb.ts).
export type Births = {
  order: ClimbOrder;
  layers: number;
  riser?: RiserProfile;
  chamfer?: number;
  colors?: StepColors;
};
export const openingBirths: Births = { order: "up", layers: 4 };

// The most layers a link carries: the tallest climb's in the thinnest. Go
// bounds the rise itself.
const maxBirthLayers = 50_000;
export const birthsSchema: SchemaOf<Births> = {
  fields: {
    order: { options: { up: true, down: true } },
    layers: { range: [1, maxBirthLayers] },
    colors: { optional: colorsSchema },
    ...riserFields,
  },
};

// physical.BirthReport. Rim is the place in circles of the one that holds the
// rest; circles has birthNumbers for each that prints, in the order of birth.
export type BirthReport = {
  order: ClimbOrder;
  layers: number;
  rim: number;
  generations: Generation[];
  circles: Float64Array;
};
export type Generation = {
  generation: number;
  circles: number;
  left: number;
  top: number;
};
const birthNumbers = 9;

export const wholeLayers = (layers: number) =>
  Number.isInteger(layers) && layers >= 1 && layers <= maxBirthLayers;
// How many generations a packing may have, its seeds' the first: as many
// landings, at most.
export const generationsOf = (g: Pick<GardenRequest, "depth">) => g.depth + 1;

// Why circles cannot rise by generation here, or undefined when they can.
export function birthsUnavailable(
  source: ReliefSource,
  p: Pick<ReliefPhysical, "treatment">,
): string | undefined {
  if (source.kind !== "garden")
    return "Only a garden's circles are born in generations.";
  if (p.treatment !== "raised")
    return "Grooves keep one depth. Choose raised lines to rise.";
  return undefined;
}
// The births a relief is asked for: none where they do not apply.
export function birthsOf(
  source: ReliefSource,
  p: Pick<ReliefPhysical, "treatment" | "births">,
): Omit<Births, "colors"> | undefined {
  if (!p.births || birthsUnavailable(source, p)) return undefined;
  const { colors: _, riser, chamfer, ...births } = p.births;
  return { ...births, ...askedRiser({ riser, chamfer }) };
}
export const birthColors = (
  source: ReliefSource,
  p: Pick<ReliefPhysical, "treatment" | "births" | "floor">,
): StepColors | undefined =>
  birthsOf(source, p) && p.births!.colors
    ? askedColors(p.births!.colors, p.floor)
    : undefined;

// What is wrong with the setting, before Go is asked.
export function birthsProblem(b: Births, generations: number) {
  if (!wholeLayers(b.layers))
    return {
      field: "births.layers",
      message: "Layers per generation must be a whole number, 1 or more.",
    };
  if (!wholeChamfer(b))
    return {
      field: "births.chamfer",
      message: "The chamfer must be a whole number of layers, 1 or more.",
    };
  return b.colors && colorsProblem(b.colors, generations, "landing");
}
// Settings that can be prepared and linked: where the fields are gone, a value
// left unusable returns to the opening one.
export function settledBirths(
  source: ReliefSource,
  p: ReliefPhysical,
): ReliefPhysical {
  const b = p.births;
  if (!b || !birthsUnavailable(source, p)) return p;
  const generations =
    source.kind === "garden" ? generationsOf(source.garden) : 2;
  if (!birthsProblem(b, generations)) return p;
  const { chamfer, colors, ...rest } = b;
  return {
    ...p,
    births: {
      ...rest,
      layers: wholeLayers(b.layers) ? b.layers : openingBirths.layers,
      ...(chamfer !== undefined && wholeChamfer(b) && { chamfer }),
      ...(colors && {
        colors: colorsProblem(colors, generations, "landing")
          ? openingBands(generations)
          : colors,
      }),
    },
  };
}

// A circle that prints: its number in the packing, from 0, as the garden counts
// it, and the three it was born between, by theirs.
export type BornCircle = {
  number: number;
  generation: number;
  curvature: number;
  x: number;
  y: number;
  radius: number;
  between: number[];
};
export const circlesPrinted = (r: Pick<BirthReport, "circles">) =>
  r.circles.length / birthNumbers;
export function circleAt(
  r: Pick<BirthReport, "circles">,
  i: number,
): BornCircle {
  const [number, generation, curvature, x, y, radius, ...between] =
    r.circles.subarray(birthNumbers * i, birthNumbers * (i + 1));
  return {
    number,
    generation,
    curvature,
    x,
    y,
    radius,
    between: between.filter((k) => k >= 0).sort((a, b) => a - b),
  };
}
// The place in the report of a circle by its number, or of the first born after
// it where it does not print, so that the one followed stays the same when the
// climb turns around or the plaque changes.
export function placeOf(r: Pick<BirthReport, "circles">, number: number) {
  const n = circlesPrinted(r);
  for (let i = 0; i < n; i++)
    if (r.circles[birthNumbers * i] >= number) return i;
  return n - 1;
}
// The circle followed before any is picked: the first born between three
// others.
export const openingCircle = (r: Pick<BirthReport, "circles">) => {
  const n = circlesPrinted(r);
  for (let i = 0; i < n; i++)
    if (r.circles[birthNumbers * i + 1] > 0) return r.circles[birthNumbers * i];
  return 0;
};

// The circle at a place and those it was born between, each at its own top, as
// two paths. at places a point in the drawing.
export function birthPaths(
  r: Pick<BirthReport, "circles" | "generations">,
  i: number,
  at: (x: number, y: number, z: number) => string,
): [own: string, between: string] {
  const steps = 96;
  const whole = (c: BornCircle) => {
    let d = "";
    const z = r.generations[c.generation].top;
    for (let k = 0; k < steps; k++) {
      const a = (2 * Math.PI * k) / steps;
      d += `${k ? "L" : "M"}${at(c.x + c.radius * Math.cos(a), c.y + c.radius * Math.sin(a), z)}`;
    }
    return `${d}Z`;
  };
  const c = circleAt(r, i);
  const own = whole(c);
  const printed = c.between
    .map((k) => circleAt(r, placeOf(r, k)))
    .filter((b, j) => b.number === c.between[j]);
  return [own, printed.map(whole).join("")];
}

const listed = (names: string[]) =>
  names.length < 3
    ? names.join(" and ")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
// The last generation that prints.
export const latest = (r: Pick<BirthReport, "generations">) =>
  r.generations.filter((g) => g.circles > 0).at(-1)!;

// The circle followed, for the note under the drawing.
export function circleText(r: BirthReport, i: number) {
  const c = circleAt(r, i);
  const seed = c.generation === 0;
  const holds = i === r.rim;
  const born = seed
    ? "is a seed circle"
    : `was born in generation ${count(c.generation)}, between circles ${listed(c.between.map((k) => count(k + 1)))}`;
  const rest = !holds
    ? ""
    : seed
      ? " and holds all the others"
      : ", and holds all the others";
  return `Circle ${count(c.number + 1)}, curvature ${readout(c.curvature, 6)}, ${born}${rest}. It is ${readout(c.radius, 3)} mm in radius and stands ${readout(r.generations[c.generation].top, 3)} mm high.`;
}

// Which end of the packing stands low, for the note beside Reverse the climb,
// as asked for: the drawing may still be on its way.
export function birthEnds(r: BirthReport, order: ClimbOrder) {
  const rim = circleAt(r, r.rim).generation;
  const held = rim
    ? ` The circle that holds the rest is of generation ${count(rim)}.`
    : "";
  return `The seed circles stand ${order === "up" ? "low" : "high"} and generation ${count(latest(r).generation)} ${order === "up" ? "high" : "low"}.${held}`;
}

// Where the generations stand, for the report.
export function birthTops(r: BirthReport, rest: number) {
  const seeds = r.generations[0],
    last = latest(r);
  const mm = (v: number) => `${readout(v, 4)} mm`;
  const step = Math.abs(last.top - seeds.top) / last.generation;
  const among =
    circleAt(r, r.rim).number === 0 ? ", the enclosing one among them," : "";
  return `The seed circles${among} stand at ${mm(seeds.top)}, and each generation after them ${mm(step)} ${r.order === "up" ? "higher" : "lower"}, to generation ${count(last.generation)} at ${mm(last.top)}. The floor's top is at ${mm(rest)}.`;
}
export function generationText(g: Generation) {
  const name = g.generation
    ? `Generation ${count(g.generation)}`
    : "The seed circles";
  const small = `${count(g.left)} ${g.left === 1 ? "is" : "are"} too small`;
  return g.circles
    ? `${name}: ${plural(g.circles, "circle")}, ${readout(g.top, 4)} mm high${g.left ? `; ${small}` : ""}.`
    : `${name}: none prints; ${small}.`;
}
// The generation a landing holds, by its place among those that stand.
export const landingGeneration = (r: BirthReport, top: number) =>
  r.generations.find((g) => g.circles > 0 && Math.abs(g.top - top) < 1e-6)
    ?.generation;

export const birthHelp = {
  heights: tiered(
    "One height, or a rise with each generation of circles.",
    "A circle stands by the generation it was born in, whatever its size. Where circles touch, the higher shows over its whole width. The enclosing circle is a seed, not a frame. Rising needs raised lines and a floor, and prints face up.",
  ),
  low: "The lowest generation's rise: above 0, at most 20 mm.",
  layers: tiered(
    "How many printed layers each generation rises: a whole number, 1 or more.",
    "Every step is alike, so another generation adds one and moves no other. The whole climb may rise at most 2,000 mm, and a top past the printer's build height fails the build envelope check.",
  ),
};
