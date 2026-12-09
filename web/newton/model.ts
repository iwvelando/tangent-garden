// The Newton-basin evaluator's request and result types, mirroring
// engine/newton. Classes, iterates, root IDs, periods and the smoothed
// count are numerical fields, independent of any palette.
import type { Vec } from "../types";
import type { View } from "../escape/model";

// A root of the polynomial, with its persistent ID (engine/newton.Root).
export type NewtonRoot = { id: number; at: Vec };

// engine/newton.Class.
export const PENDING = 0;
export const CONVERGED = 1;
export const CYCLE = 2;
export const UNDECIDED = 3;
export const PRECISION = 4;
export const CRITICAL = 5;
export const NEWTON_CLASSES = [
  "pending",
  "converged",
  "cycle",
  "undecided",
  "precision",
  "critical",
] as const;
export type NewtonClassName = (typeof NEWTON_CLASSES)[number];

// The admission limits (engine/newton): 2 to 8 roots, numbered 1 to 8, each
// coordinate within ±4; the per-sample cap; and the most a step spends
// searching for cycle traps, which each step reserves.
export const MIN_ROOTS = 2;
export const MAX_ROOTS = 8;
export const MAX_COORDINATE = 4;
export const NEWTON_MAX_ITERATIONS = 2048;
export const NEWTON_MAX_SETUP = (MAX_ROOTS - 2) * (2048 + 2048);

export type NewtonStepRequest = {
  view: View;
  roots: NewtonRoot[];
  iterations: number;
  level: number;
  start: number;
  end: number;
  allowance: number;
  remaining: number;
  band?: { start: number; end: number };
};

// A distinct root and its contraction disk: inside it Newton's map draws
// every point toward the root. Members are the IDs of coincident roots;
// the disk carries the lowest. An infinite radius (every root coincident)
// arrives as null.
export type Disk = {
  id: number;
  members: number[];
  center: Vec;
  multiplicity: number;
  radius: number | null;
};

// A verified trap of a cycle that is not a root.
export type Trap = {
  center: Vec;
  radius: number;
  period: number;
  cycle: number;
};

export type NewtonOrbitRequest = {
  roots: NewtonRoot[];
  start: Vec;
  iterations: number;
};

export type NewtonSample = {
  class: NewtonClassName;
  iterate: number;
  root: number;
  period: number;
  attempts: number;
  smooth: number | null;
  bound: number | null;
};

export type NewtonOrbit = {
  points: Vec[];
  bounds: number[];
  // |p(z_n)| for the monic p; null where it overflows float64.
  residuals: (number | null)[];
  sample: NewtonSample;
  disk: Disk | null;
  trap: Trap | null;
  version: string;
};
