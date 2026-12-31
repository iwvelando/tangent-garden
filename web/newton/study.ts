// Newton basins: the study's settings, the limits a link is held to, and
// the gallery's authored examples. One descriptor per example holds its
// title, caption, explanation, roots, camera and motion; components read
// it and never branch on an example's name.
import type { Vec } from "../types";
import type { EscapeCamera } from "../escape/study";
import type { ReliefPhysical } from "../relief/model";
import { MAX_COORDINATE, MAX_ROOTS, MIN_ROOTS, type NewtonRoot } from "./model";
import type { NewtonPalette } from "./palette";

// A root with its persistent ID, where it stands and where the motion
// takes it. Its color follows its ID.
export type StudyRoot = { id: number; at: Vec; to: Vec };
export type NewtonStudy = {
  roots: StudyRoot[];
  // The start of the orbit followed.
  start: Vec;
  // The cap on each sample's Newton steps.
  iterations: number;
  palette: NewtonPalette;
  // Whether the plane draws the orbit followed.
  orbit: boolean;
  camera: EscapeCamera;
  // How long the motion takes, in seconds.
  duration: number;
  // Make physical's settings, once opened.
  physical?: ReliefPhysical;
};

// The ranges a study is held to (engine/newton's admission limits): 2 to 8
// roots numbered 1 to 8, each coordinate and motion end within ±4, orbit
// starts within ±12, the camera's center within ±4 and its span above 0
// and at most 16. A pane's precision floor depends on its size, so the
// page raises a span below it.
export const newtonLimits = {
  roots: [MIN_ROOTS, MAX_ROOTS] as const,
  coordinate: MAX_COORDINATE,
  start: 12,
  center: 4,
  span: 16,
  iterations: [64, 256, 1024, 2048],
  duration: [1, 60] as const,
};

// The roots at a point of the motion, from 0 (where they stand) to 1 (their
// ends). Each moves along its own straight segment; the ends are exact.
export function rootsAt(
  study: Pick<NewtonStudy, "roots">,
  p: number,
): NewtonRoot[] {
  return study.roots.map((r) => ({
    id: r.id,
    at:
      p <= 0
        ? r.at
        : p >= 1
          ? r.to
          : {
              x: r.at.x + (r.to.x - r.at.x) * p,
              y: r.at.y + (r.to.y - r.at.y) * p,
            },
  }));
}

// Whether any root moves.
export const moves = (study: Pick<NewtonStudy, "roots">) =>
  study.roots.some((r) => r.at.x !== r.to.x || r.at.y !== r.to.y);

export const withinRoot = (v: Vec) =>
  Number.isFinite(v.x) &&
  Number.isFinite(v.y) &&
  Math.abs(v.x) <= MAX_COORDINATE &&
  Math.abs(v.y) <= MAX_COORDINATE;

// A framing that holds every root, where it stands and where it moves, with
// the basins' structure around them.
export function newtonHome(roots: StudyRoot[]): EscapeCamera {
  const pts = roots.flatMap((r) => [r.at, r.to]).filter(withinRoot);
  if (!pts.length) return { x: 0, y: 0, span: 4 };
  const xs = pts.map((p) => p.x),
    ys = pts.map((p) => p.y);
  const x = (Math.min(...xs) + Math.max(...xs)) / 2,
    y = (Math.min(...ys) + Math.max(...ys)) / 2;
  const w = Math.max(...xs) - Math.min(...xs),
    h = (Math.max(...ys) - Math.min(...ys)) * (1000 / 760);
  const clamp = (v: number) =>
    Math.max(-newtonLimits.center, Math.min(newtonLimits.center, v));
  return {
    x: clamp(x),
    y: clamp(y),
    span: Math.min(newtonLimits.span, Math.max(2.4, 1.9 * Math.max(w, h))),
  };
}

// A dragged position, rounded to the decimal place of about a tenth of a
// pixel, so the fields read as typed values rather than floating-point
// tails. Dividing by an exact power of ten gives the double nearest the
// decimal.
export function snap(v: number, spacing: number) {
  const place = Math.floor(Math.log10(spacing / 10));
  if (place >= 0) return Math.round(v / 10 ** place) * 10 ** place || 0;
  const scale = 10 ** -place;
  return Math.round(v * scale) / scale || 0;
}

// The smallest ID not in use, for a root added.
export function freeId(roots: { id: number }[]): number {
  for (let id = 1; id <= MAX_ROOTS; id++)
    if (!roots.some((r) => r.id === id)) return id;
  return 0;
}

type Example = {
  title: string;
  // The gallery's caption.
  note: string;
  // What the example shows, beside its controls while it is selected.
  explanation: string;
  roots: StudyRoot[];
  camera?: EscapeCamera;
  start?: Vec;
  iterations?: number;
  duration?: number;
};

const unity = (n: number, r = 1, turn = 0): Vec[] =>
  Array.from({ length: n }, (_, k) => ({
    x: r * Math.cos(turn + (2 * Math.PI * k) / n),
    y: r * Math.sin(turn + (2 * Math.PI * k) / n),
  }));
// Roots numbered from 1, each standing still unless given an end.
const still = (pts: Vec[], ends: Record<number, Vec> = {}): StudyRoot[] =>
  pts.map((at, k) => ({ id: k + 1, at, to: ends[k + 1] ?? at }));
// Six decimals, with no negative zero, which a link would not keep.
const round = (v: Vec): Vec => ({
  x: Math.round(v.x * 1e6) / 1e6 || 0,
  y: Math.round(v.y * 1e6) / 1e6 || 0,
});

const cube = unity(3).map(round);
const fourth = unity(4).map(round);
const fifth = unity(5, 1, Math.PI / 2).map(round);

const examples: Example[] = [
  // The opening study: three roots, one drawn in toward the others.
  {
    title: "Three roots",
    note: "z³ − 1: three basins braided along every boundary.",
    explanation:
      "Each start is colored by the root Newton's method carries it to. Wherever two basins meet, the third is there too: the boundaries are a fractal where all three touch. The motion draws root 1 inward and the braids unwind.",
    roots: still(cube, { 1: { x: 0.25, y: 0.1 } }),
    start: { x: 0.382, y: -0.32 },
  },
  {
    title: "Two roots",
    note: "Cayley's quadratic: two half-planes and a straight boundary.",
    explanation:
      "With two roots Newton's method is a squaring in disguise: each start goes to the nearer root, and the boundary is the line midway between them, where orbits wander forever. Moving a root turns the line.",
    roots: still(
      [
        { x: -1, y: 0 },
        { x: 1, y: 0 },
      ],
      { 2: { x: 0.2, y: 1.1 } },
    ),
    start: { x: -0.03, y: 0.767 },
  },
  {
    title: "A double root",
    note: "Two roots coincide, then part: one basin splits in two.",
    explanation:
      "Roots 1 and 2 begin at the same point, a double root: one basin, colored as root 1, which Newton's method approaches slowly. As root 2 moves away, the shared basin divides, with a fractal seam between the parts.",
    roots: [
      { id: 1, at: { x: 0.8, y: 0 }, to: { x: 0.8, y: 0 } },
      { id: 2, at: { x: 0.8, y: 0 }, to: { x: 0.1, y: 0.9 } },
      { id: 3, at: { x: -1, y: 0 }, to: { x: -1, y: 0 } },
    ],
    start: { x: -0.545, y: 0.348 },
  },
  {
    title: "Four roots",
    note: "z⁴ − 1: a four-fold weave around the center.",
    explanation:
      "Four roots on the unit circle, with the center a point Newton's method throws to infinity. Every boundary point touches all four basins. The motion slides root 1 along the axis toward the center.",
    roots: still(fourth, { 1: { x: 0.35, y: 0.2 } }),
    start: { x: -1.087, y: 1.083 },
  },
  {
    title: "A stolen cycle",
    note: "Roots of z³ − 2z + 2: some starts never reach a root.",
    explanation:
      "For this cubic, Newton's method has an attracting cycle near 0 and 1 that is not a root. Starts in the dark disk and its copies fall into it forever; the evaluator proves it with a disk that maps into itself and holds no root. Nudging root 1 bends the cycle's basin until, near the end, the cycle stops attracting and the basin dissolves.",
    roots: still(
      [
        { x: -1.769292, y: 0 },
        { x: 0.884646, y: 0.589742 },
        { x: 0.884646, y: -0.589742 },
      ],
      { 1: { x: -1.742, y: 0.02 } },
    ),
    camera: { x: 0.3, y: 0, span: 2 },
    start: { x: 0.02, y: 0.03 },
    duration: 12,
  },
  {
    title: "Five-fold star",
    note: "Five roots in a ring, one drifting outward.",
    explanation:
      "Five roots on a circle make a five-armed star of basins meeting at the center. As root 1 drifts out, its arm widens and the others crowd together.",
    roots: still(fifth, { 1: { x: 0, y: 1.8 } }),
    start: { x: -1.412, y: 0.142 },
  },
];

function exampleStudy(e: Example): NewtonStudy {
  return {
    roots: e.roots,
    start: e.start ?? { x: -0.35, y: 0.2 },
    iterations: e.iterations ?? 256,
    palette: "bands",
    orbit: true,
    camera: e.camera ?? newtonHome(e.roots),
    duration: e.duration ?? 10,
  };
}

export const newtonPresets = examples.map((e) => ({
  title: e.title,
  note: e.note,
  explanation: e.explanation,
  study: exampleStudy(e),
}));
export const defaultNewton: NewtonStudy = newtonPresets[0].study;
export const presetNewton = (index: number): NewtonStudy =>
  structuredClone(newtonPresets[index].study);

// The example whose roots, motion included, are the study's, if any.
export const exampleOf = (study: NewtonStudy) =>
  newtonPresets.findIndex(
    (p) => JSON.stringify(p.study.roots) === JSON.stringify(study.roots),
  );
