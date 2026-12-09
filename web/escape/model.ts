// The escape-time evaluator's request and result types, mirroring
// engine/escape. Classes, iterates, periods, smoothing and the
// distance estimate are numerical fields, independent of any palette.
import type { Vec } from "../types";

export type Plane = "parameter" | "dynamical";

// engine/escape.Class.
export const PENDING = 0;
export const ESCAPED = 1;
export const INTERIOR = 2;
export const UNDECIDED = 3;
export const PRECISION = 4;
export const CLASS_NAMES = [
  "pending",
  "escaped",
  "interior",
  "undecided",
  "precision",
] as const;
export type ClassName = (typeof CLASS_NAMES)[number];

// The admission limits (engine/escape): the per-sample cap, the samples a
// view computed in levels holds (a film frame of 1920 × 1080), the side of
// a still computed in row bands, the share of a budget one step may
// reserve, a dynamical step's setup and the parameter's modulus. A view's
// aggregate budget is the page's: 1,000 M attempts unless the device
// chooses another. A pane's grid holds at most INTERACTIVE_SAMPLES.
export const MAX_ITERATIONS = 2048;
export const DEFAULT_BUDGET = 1_000_000_000;
export const BUDGETS = [50e6, 200e6, 500e6, 1000e6, 2000e6];
export const MAX_SAMPLES = 1920 * 1080;
export const INTERACTIVE_SAMPLES = 1 << 20;
export const MAX_SIDE = 4096;
export const MAX_BUDGET = 500_000_000;
export const MAX_SETUP = 4096;
export const MAX_C = 4;
export const LEVELS = [8, 4, 2, 1] as const;

// A rectangle of width × height square pixels, span wide, about center;
// sample (i, j) is the center of column i from the left and row j from the
// top.
export type View = { center: Vec; span: number; width: number; height: number };

export type StepRequest = {
  plane: Plane;
  view: View;
  c: Vec;
  iterations: number;
  level: number;
  start: number;
  end: number;
  allowance: number;
  remaining: number;
  // Rows [start, end) of a still, taken in row-major order at level 1.
  band?: { start: number; end: number };
};

export type Trap = { center: Vec; radius: number; period: number };

// A step's per-sample fields. An escape-time step carries the distance
// estimate; a Newton-basin step (web/newton) carries each converged
// sample's root ID instead.
export type StepFields = {
  index: Int32Array;
  class: Int32Array;
  iterate: Int32Array;
  period: Int32Array;
  attempts: Int32Array;
  smooth: Float64Array;
  distance?: Float64Array;
  root?: Int32Array;
};

export type Step = {
  count: number;
  next: number;
  done: boolean;
  stopped: boolean;
  attempts: number;
  setup: number;
  trap: Trap | null;
  radius: number;
  version: string;
  fields: StepFields;
};

export type OrbitRequest = {
  plane: Plane;
  c: Vec;
  start: Vec;
  iterations: number;
};

export type Sample = {
  class: ClassName;
  iterate: number;
  period: number;
  attempts: number;
  smooth: number | null;
  distance: number | null;
  bound: number | null;
};

export type Orbit = {
  points: Vec[];
  bounds: number[];
  sample: Sample;
  trap: Trap | null;
  radius: number;
  version: string;
};

// Sample (i, j)'s pixel center, as engine/escape.View.Point computes it.
export function point(v: View, i: number, j: number): Vec {
  const d = v.span / v.width;
  return {
    x: v.center.x + (2 * i + 1 - v.width) * 0.5 * d,
    y: v.center.y - (2 * j + 1 - v.height) * 0.5 * d,
  };
}

// The number of samples level s holds (engine/escape.LevelCount).
export function levelCount(v: View, s: number): number {
  const cols = Math.ceil(v.width / s),
    rows = Math.ceil(v.height / s);
  if (s === LEVELS[0]) return cols * rows;
  const odd = Math.floor(cols / 2);
  return Math.ceil(rows / 2) * odd + Math.floor(rows / 2) * cols;
}
