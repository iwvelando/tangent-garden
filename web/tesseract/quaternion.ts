// A quaternion Julia set, sliced (engine4/quaternion, docs/mathematics.md,
// quaternion Julia slices): the study's own settings, the engine's reply,
// and how its motions move them. The 4D notebook's angles and slice
// offset h place the 3-plane; the shell is drawn by the 3D notebook's
// renderer (./MeshPlot.tsx).
import type { SpatialResult } from "../spatial/types";

export type Quat = [number, number, number, number];

export type QuaternionJulia = {
  // c = c₀ + c₁i + c₂j + c₃k, real part first.
  c: Quat;
  // The drawn box's half-width: the slice is sampled over [−w, w]³.
  window: number;
  // Grid cells along each side (even), iterations per sample, the shell's
  // smoothed escape count N and how many grid-plane sections to draw.
  cells: number;
  cap: number;
  level: number;
  sections: number;
  // The radius of the small circle c travels round in the "orbit" motion.
  orbit: number;
  // A slice passage's progress, which only the sampler sets: the engine
  // then places the slice at h = E(2p − 1), with E the shell's reach.
  passage?: number;
};

export type QuaternionCounts = {
  escaped: number;
  interior: number;
  undecided: number;
  precision: number;
  pending: number;
  attempts: number;
  within: number;
  solving: number;
  // Vertices placed by the samples' interpolant once the attempts ran out.
  unsolved: number;
};

// The slice's accounting (engine4/quaternion.Slice).
export type QuaternionSlice = {
  version: string;
  request: {
    c: Quat;
    angles: [number, number, number, number, number, number];
    slice: number;
    window: number;
    cells: number;
    cap: number;
    level: number;
    budget: number;
    sections: number;
    solve: number;
    passage?: number;
  };
  plane: { origin: Quat; frame: [Quat, Quat, Quat]; normal: Quat };
  radius: number;
  trap: { center: Quat; radius: number; period: number; cycle: number } | null;
  setup: number;
  counts: QuaternionCounts;
  stopped: boolean;
  spacing: number;
  vertices: number;
  // A passage frame's reach E, past which every slice misses the shell;
  // clipped where the shell reaches past the largest window.
  extent?: { reach: number; clipped: boolean };
};

export type QuaternionResult = {
  slice: QuaternionSlice;
  spatial: SpatialResult;
};

// The engine's fixed limits (engine4/quaternion), which help states.
export const quaternionLimits = {
  cells: { min: 4, max: 256 },
  cap: { min: 4, max: 2048 },
  sections: { min: 0, max: 25 },
  budget: 1_000_000_000,
} as const;

// A playback or export frame's shell needs only F = min(ν, N + 2): sampled
// with the cap ⌈N⌉ + 3 it is the full cap's, bit for bit, and only the
// classification of the inside is left undecided.
export const frameCap = (q: QuaternionJulia) =>
  Math.min(q.cap, Math.ceil(q.level) + 3);

// c carried once round a circle of radius ρ through c, in the plane of
// its real part and its imaginary direction (i for a real c), starting
// and ending at c: c + ρ((cos 2πp − 1) + sin 2πp · u).
export function orbitAt(q: QuaternionJulia, p: number): Quat {
  const v = Math.hypot(q.c[1], q.c[2], q.c[3]);
  const u = v > 0 ? q.c.slice(1).map((x) => x / v) : [1, 0, 0];
  const a = 2 * Math.PI * p,
    dr = q.orbit * (Math.cos(a) - 1),
    di = q.orbit * Math.sin(a);
  return [
    q.c[0] + dr,
    q.c[1] + di * u[0],
    q.c[2] + di * u[1],
    q.c[3] + di * u[2],
  ];
}
