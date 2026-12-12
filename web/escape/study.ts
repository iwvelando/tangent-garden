// The Mandelbrot and Julia study: its settings, the limits a link is held
// to, and the gallery's authored examples. One descriptor per example
// holds its title, caption, explanation, parameter, cameras and motion;
// components read it and never branch on an example's name.
import type { EscapePhysical } from "../relief/model";
import type { Vec } from "../types";
import { BUDGETS, DEFAULT_BUDGET, MAX_C } from "./model";
import type { EscapePath } from "./flight";
import type { PaletteName } from "./palette";

// A plane's camera: the center of the pane and its width in plane units.
export type EscapeCamera = { x: number; y: number; span: number };
// The parameter moves along the straight segment from the study's c to
// `to`, in `duration` seconds; with mode "path", c holds and the planes
// fly through the study's key views instead (flight.ts), `to` kept for
// when c moves again.
export type EscapeMotion = { to: Vec; duration: number; mode?: "path" };
export type EscapeStudy = {
  // The selected parameter, and the start of the orbit followed in the
  // dynamical plane.
  c: Vec;
  start: Vec;
  // The cap on each sample's attempts.
  iterations: number;
  palette: PaletteName;
  // Whether the Julia plane draws the orbit followed.
  orbit: boolean;
  parameter: EscapeCamera;
  dynamical: EscapeCamera;
  motion: EscapeMotion;
  // The key-view flight beside c's motion, and the flight's key views.
  camera?: "path";
  path?: EscapePath;
  // Make physical's settings, once opened, with the contour it keeps
  // (relief/fractal.ts).
  physical?: EscapePhysical;
};

// The ranges a study is held to (engine/escape's admission limits): the
// parameter and the motion's end within |c| ≤ 4, orbit starts within ±12,
// camera centers within ±4 and spans above 0 and at most 16. A pane's
// precision floor depends on its size, so the page raises a span below it.
export const escapeLimits = {
  c: MAX_C,
  start: 12,
  center: 4,
  span: 16,
  iterations: [64, 256, 1024, 2048],
  duration: [1, 60] as const,
};

// Every escape-time drawing is a 1000 × 760 page, as the notebook's are:
// a pane, a still at 1 to 4 times it and a movie frame at 0.5 to 1.5 times.
export const escapePage = { width: 1000, height: 760 };

export const parameterHome: EscapeCamera = { x: -0.65, y: 0, span: 3.3 };
// The filled Julia set lies within |z| ≤ (1 + √(1 + 4|c|))/2.
export function dynamicalHome(c: Vec): EscapeCamera {
  const r = (1 + Math.sqrt(1 + 4 * Math.hypot(c.x, c.y))) / 2;
  return { x: 0, y: 0, span: Math.min(escapeLimits.span, 2.75 * r) };
}

// The parameter shown at a point of the motion, from 0 (the study's c) to
// 1 (the motion's end). The ends are exact.
export function motionC(study: EscapeStudy, p: number): Vec {
  if (p <= 0) return study.c;
  if (p >= 1) return study.motion.to;
  const { c, motion } = study;
  return {
    x: c.x + (motion.to.x - c.x) * p,
    y: c.y + (motion.to.y - c.y) * p,
  };
}

export const withinC = (c: Vec) =>
  Number.isFinite(c.x) && Number.isFinite(c.y) && Math.hypot(c.x, c.y) <= MAX_C;

type Example = {
  title: string;
  // The gallery's caption.
  note: string;
  // What the example shows, beside its controls while its c is selected.
  explanation: string;
  c: Vec;
  to: Vec;
  parameter?: EscapeCamera;
  dynamical?: EscapeCamera;
  iterations?: number;
  orbit?: boolean;
  // A key-view flight as the motion, c held: its views, the first of which
  // the study opens on, and its duration.
  flight?: { path: EscapePath; duration: number };
};

const examples: Example[] = [
  // The opening study: the rabbit's three ears turn into a disk's spirals.
  {
    title: "Douady's rabbit",
    note: "c in the period-3 bulb: three-eared lobes around an attracting cycle of three.",
    explanation:
      "This c lies in a bulb of the Mandelbrot set where the orbit of 0 is drawn into a cycle of three points. Every start in the filled Julia set is drawn into the same cycle, so its lobes meet in threes.",
    c: { x: -0.1226, y: 0.7449 },
    to: { x: -0.3905, y: 0.5868 },
  },
  {
    title: "The unit disk",
    note: "c = 0: z² keeps the unit disk and lets everything else escape.",
    explanation:
      "With c = 0 each step squares z: starts inside the unit circle fall to 0 and starts outside escape. The Julia set is the circle itself, where no finite computation decides. Moving c past ¼ breaks the disk into dust.",
    c: { x: 0, y: 0 },
    to: { x: 0.3, y: 0 },
  },
  {
    title: "The interval",
    note: "c = −2: the filled Julia set collapses to the interval [−2, 2].",
    explanation:
      "At c = −2 the orbit of 0 lands on the repelling fixed point 2, and the filled Julia set is the interval [−2, 2] with no interior: every start off it escapes. It is the Mandelbrot set's leftmost point.",
    c: { x: -2, y: 0 },
    to: { x: -1.25, y: 0 },
  },
  {
    title: "The basilica",
    note: "c = −1: 0 and −1 swap places, a cycle of two.",
    explanation:
      "c = −1 sends 0 to −1 and back again: a superattracting cycle of two. The filled Julia set's lobes are pulled toward it, pinching where they meet.",
    c: { x: -1, y: 0 },
    to: { x: -1.3, y: 0 },
  },
  {
    title: "The airplane",
    note: "c = −1.755: a cycle of three on the real axis, in a winged set.",
    explanation:
      "c = −1.755 lies in the period-3 window of the real axis, a small copy of the Mandelbrot set. Its attracting cycle of three gives a thin, winged filled Julia set.",
    c: { x: -1.755, y: 0 },
    to: { x: -1.77, y: 0.012 },
  },
  {
    title: "A dendrite",
    note: "c = i: no interior, only a branching tree.",
    explanation:
      "The orbit of 0 under c = i lands on a cycle that repels, so nothing attracts: the filled Julia set has no interior and is a branching tree of zero area. Escape colors trace it; its own points are never decided.",
    c: { x: 0, y: 1 },
    to: { x: 0, y: 0.64 },
  },
  {
    title: "Seahorse spirals",
    note: "c near the seahorse valley: the Julia set winds in spirals.",
    explanation:
      "This c lies near the seahorse valley, the cleft between the main cardioid and the period-2 bulb. Close to the Mandelbrot set's boundary, the Julia set winds in double spirals.",
    c: { x: -0.7269, y: 0.1889 },
    to: { x: -0.7455, y: 0.1131 },
  },
  {
    title: "Cantor dust",
    note: "c just past the cusp at ¼: the Julia set breaks into dust.",
    explanation:
      "This c lies just outside the Mandelbrot set, past the cusp at ¼, so the orbit of 0 escapes and the Julia set is a Cantor set: dust, every point isolated, with no interior.",
    c: { x: 0.285, y: 0.013 },
    to: { x: 0.25, y: 0 },
  },
  {
    title: "Seahorse valley",
    note: "The Mandelbrot set's seahorse valley, zoomed 250 times.",
    explanation:
      "The parameter plane, zoomed into the seahorse valley: spirals of small copies of the Mandelbrot set. The selected c lies just outside the set beside them, and the Julia plane opens on z = c, where the Julia set looks like the parameter plane around c. The motion stays outside the set, so the picture changes without breaking.",
    // A segment the orbit of 0 escapes from all along: one crossing the
    // small copies would flip the Julia plane between dust and interior.
    c: { x: -0.74058, y: 0.13431 },
    to: { x: -0.74357, y: 0.13413 },
    parameter: { x: -0.7436, y: 0.1318, span: 0.0132 },
    dynamical: { x: -0.74058, y: 0.13431, span: 0.06 },
    iterations: 2048,
  },
  // A key-view flight: it opens on the twin spirals about c in both
  // planes, zooms out to the whole of each set, and returns.
  twinSpirals(),
];

// c rounds a Misiurewicz point to eight decimals: the orbit of 0 reaches
// the repelling fixed point near −0.51499 + 0.06722i at step 24. About such a point the Mandelbrot set
// and the Julia set of c are asymptotically similar (Tan Lei, 1990): the
// two planes, zoomed in about c, show the same spiral. Each plane's span
// is chosen so the spirals are drawn at about one size.
function twinSpirals(): Example {
  const c = { x: -0.77568377, y: 0.13646737 };
  const twins = {
    name: "Twin spirals",
    parameter: { ...c, span: 0.00025 },
    dynamical: { ...c, span: 0.00094 },
  };
  return {
    title: "Twin spirals",
    note: "A flight about a Misiurewicz point, where the Mandelbrot and Julia sets share one spiral.",
    explanation:
      "This c is a Misiurewicz point, to eight decimals: the orbit of 0 lands on a repelling fixed point. Near such a point the Mandelbrot set and the Julia set of c look alike, so zoomed in about c the two planes show the same spiral. The flight zooms out to the whole of each set and back.",
    c,
    to: { x: -0.7746, y: 0.1374 },
    parameter: twins.parameter,
    dynamical: twins.dynamical,
    iterations: 2048,
    orbit: false,
    flight: {
      duration: 24,
      path: {
        style: "steady",
        ease: true,
        keys: [
          twins,
          {
            name: "The whole sets",
            parameter: parameterHome,
            dynamical: dynamicalHome(c),
          },
          { ...twins },
        ],
      },
    },
  };
}

function exampleStudy(e: Example): EscapeStudy {
  return {
    c: e.c,
    start: { x: 0, y: 0 },
    iterations: e.iterations ?? 1024,
    palette: "bands",
    orbit: e.orbit ?? true,
    parameter: e.parameter ?? parameterHome,
    dynamical: e.dynamical ?? dynamicalHome(e.c),
    motion: e.flight
      ? { to: e.to, duration: e.flight.duration, mode: "path" }
      : { to: e.to, duration: 12 },
    ...(e.flight && { path: e.flight.path }),
  };
}

export const escapePresets = examples.map((e) => ({
  title: e.title,
  note: e.note,
  explanation: e.explanation,
  study: exampleStudy(e),
}));
export const defaultEscape: EscapeStudy = escapePresets[0].study;
export const presetEscape = (index: number): EscapeStudy =>
  structuredClone(escapePresets[index].study);

// The example whose parameter is selected, if any.
export const exampleOf = (c: Vec) =>
  escapePresets.findIndex((p) => p.study.c.x === c.x && p.study.c.y === c.y);

// The view budget is this device's choice, not the study's: links leave
// it out, and it is remembered here when storage allows.
const budgetKey = "tangent-garden.escape-budget";
let budgetMemory: number | undefined;
export function escapeBudget(): number {
  if (budgetMemory === undefined) {
    budgetMemory = DEFAULT_BUDGET;
    try {
      const kept = Number(localStorage.getItem(budgetKey));
      if (BUDGETS.includes(kept)) budgetMemory = kept;
    } catch {
      /* Keep the default when browser storage is unavailable. */
    }
  }
  return budgetMemory;
}
export function rememberEscapeBudget(budget: number) {
  budgetMemory = budget;
  try {
    if (budget === DEFAULT_BUDGET) localStorage.removeItem(budgetKey);
    else localStorage.setItem(budgetKey, String(budget));
  } catch {
    /* This page keeps the choice in budgetMemory. */
  }
}
