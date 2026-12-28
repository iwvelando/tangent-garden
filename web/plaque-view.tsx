// What every plaque workshop draws and reports (the lace's and planar
// reliefs'): the solid's top view from its actual triangles, its legend,
// and its checks with their evidence. Geometry only in the view; labels
// stay outside it.
import { useLayoutEffect, useRef } from "react";
import { LegendEntries } from "./Legend";
import type { CheckItem, LaceSolid } from "./lace/physical";
import { plural, readout } from "./number-format";
import { plotPalette } from "./palette";

type Scheme = Parameters<typeof plotPalette>[1];
type Palette = ReturnType<typeof plotPalette>;

// The parts of a prepared plaque the view and legend read.
export type PlaqueShape = Pick<
  LaceSolid,
  | "vertices"
  | "triangles"
  | "levels"
  | "faceDown"
  | "radius"
  | "simplifiedAt"
  | "narrow"
  | "problems"
  | "fusedAt"
>;

// The checks of the solid as a mesh, whatever the printer.
export const geometryChecks = new Set([
  "closed",
  "oriented",
  "components",
  "degenerate",
  "intersections",
]);
// Checks whose value and limit are lengths.
const lengths = new Set([
  "eye-opening",
  "eye-material",
  "eye-joint",
  "line",
  "floor",
  "relief",
  "cells",
  "envelope",
  "layers-low",
  "layers-high",
  "layers-peak",
  "climb",
  "landing-rise",
  "ridge",
  "approximation",
  "nested",
  "tread",
  "terrace-widths",
  "terrace-gaps",
]);

// The inks of a stepped plan's tops, lowest first: the motif's ink and a
// third family's, alternating as filament changes at each step would.
export const stepInk = (p: Palette, rank: number) =>
  rank % 2 ? p.third : p.base;

// The ink of filament f, counted from 1, in a pre-colored relief (#750):
// the motif's, the third family's and the derived curve's, as the
// stepped view alternates the first two, then even mixes of neighbors
// around that cycle, each round halving the steps, so that each of
// Bambu Studio's 32 filaments has an ink of its own.
export function filamentInk(p: Palette, f: number): string {
  let cycle = [p.base, p.third, p.derived];
  const inks = [...cycle];
  while (inks.length < f) {
    const next: string[] = [];
    for (const [i, a] of cycle.entries()) {
      const m = mix(a, cycle[(i + 1) % cycle.length], 0.5);
      inks.push(m);
      next.push(a, m);
    }
    cycle = next;
  }
  return inks[f - 1];
}

// The floor's ink: opaque, mixed toward the background, so that the thin
// strokes hiding seams between triangles never show as a mesh.
export const floorInk = (p: Palette) => mix(p.line, p.bg, 0.25);

// A climbing relief's ink at s of the way from its low top to its high one
// (#768): the curve's, to the derived curve's, whose crest it is.
export const climbInk = (p: Palette, s: number) => mix(p.derived, p.base, s);

// The ink of a plaque's failures. On a climb the derived curve's is the
// crest's own.
const failInk = (p: Palette, climbing: boolean) =>
  climbing ? p.probeTangent : p.derived;

// The faces of a climb's top, the plan above the floor: each plane's
// triangles together, filled from the low ink to the high along its slope.
function drawClimb(
  g: CanvasRenderingContext2D,
  X: (x: number) => number,
  Y: (y: number) => number,
  p: Palette,
  v: Float64Array,
  t: Int32Array,
  rest: number,
  { low, high }: { low: number; high: number },
  // The one landing to show, by its top; the rest fades (#769).
  landing?: number,
) {
  const planes = new Map<
    string,
    { gx: number; gy: number; z0: number; t: number[] }
  >();
  for (let i = 0; i < t.length; i += 3) {
    const a = 3 * t[i],
      b = 3 * t[i + 1],
      d = 3 * t[i + 2];
    if (v[a + 2] <= rest || v[b + 2] <= rest || v[d + 2] <= rest) continue;
    const ux = v[b] - v[a],
      uy = v[b + 1] - v[a + 1],
      uz = v[b + 2] - v[a + 2],
      wx = v[d] - v[a],
      wy = v[d + 1] - v[a + 1],
      wz = v[d + 2] - v[a + 2];
    const cross = ux * wy - uy * wx;
    // A wall, or a sliver too thin to have a slope of its own: the planes
    // beside it cover it.
    if (cross <= 1e-9) continue;
    const gx = (uz * wy - uy * wz) / cross,
      gy = (ux * wz - uz * wx) / cross;
    const z0 = v[a + 2] - gx * v[a] - gy * v[a + 1];
    const key = `${Math.round(gx * 1e5)} ${Math.round(gy * 1e5)} ${Math.round(z0 * 1e3)}`;
    let plane = planes.get(key);
    if (!plane) planes.set(key, (plane = { gx, gy, z0, t: [] }));
    plane.t.push(a, b, d);
  }
  g.lineWidth = 0.6;
  for (const q of planes.values()) {
    g.beginPath();
    for (let i = 0; i < q.t.length; i += 3) {
      const [a, b, d] = [q.t[i], q.t[i + 1], q.t[i + 2]];
      g.moveTo(X(v[a]), Y(v[a + 1]));
      g.lineTo(X(v[b]), Y(v[b + 1]));
      g.lineTo(X(v[d]), Y(v[d + 1]));
      g.closePath();
    }
    const slope = q.gx * q.gx + q.gy * q.gy;
    const shade = (s: number) =>
      landing === undefined || Math.abs(q.z0 - landing) < 1e-6
        ? climbInk(p, s)
        : mix(climbInk(p, s), p.bg, 0.28);
    let ink: string | CanvasGradient = shade(
      Math.max(0, Math.min(1, (q.z0 - low) / Math.max(1e-9, high - low))),
    );
    if (slope > 1e-12) {
      // The points nearest the center where the plane is low and high.
      const to = (z: number) => {
        const k = (z - q.z0) / slope;
        return [X(k * q.gx), Y(k * q.gy)] as const;
      };
      const ramp = g.createLinearGradient(...to(low), ...to(high));
      // Beside one landing alone its slopes fade with the rest.
      const end = (s: number) =>
        landing === undefined
          ? climbInk(p, s)
          : mix(climbInk(p, s), p.bg, 0.28);
      ramp.addColorStop(0, end(0));
      ramp.addColorStop(1, end(1));
      ink = ramp;
    }
    g.fillStyle = ink;
    g.fill();
    g.strokeStyle = ink;
    g.stroke();
  }
}

// A height field's ink at s of the way from the floor to its full height: up
// from the floor's through a climb's low ink, so that the least rise shows.
export const fieldInk = (p: Palette, s: number) =>
  s < 0.2
    ? mix(climbInk(p, 0), floorInk(p), 5 * s)
    : climbInk(p, (s - 0.2) / 0.8);

// The faces of a height field's top (#774), or a smoothly graded lace's (#779),
// by their mean height.
function drawField(
  g: CanvasRenderingContext2D,
  X: (x: number) => number,
  Y: (y: number) => number,
  p: Palette,
  v: Float64Array,
  t: Int32Array,
  { low, high }: { low: number; high: number },
  inkAt = fieldInk,
) {
  const shades = 96;
  const faces: number[][] = Array.from({ length: shades + 1 }, () => []);
  for (let i = 0; i < t.length; i += 3) {
    const a = 3 * t[i],
      b = 3 * t[i + 1],
      d = 3 * t[i + 2];
    if (Math.min(v[a + 2], v[b + 2], v[d + 2]) < low - 1e-9) continue;
    if (
      (v[b] - v[a]) * (v[d + 1] - v[a + 1]) -
        (v[b + 1] - v[a + 1]) * (v[d] - v[a]) <=
      0
    )
      continue;
    const s = ((v[a + 2] + v[b + 2] + v[d + 2]) / 3 - low) / (high - low);
    faces[Math.round(shades * Math.max(0, Math.min(1, s)))].push(a, b, d);
  }
  g.lineWidth = 0.6;
  for (const [s, f] of faces.entries()) {
    g.beginPath();
    for (let i = 0; i < f.length; i++) {
      const c = f[i];
      if (i % 3) g.lineTo(X(v[c]), Y(v[c + 1]));
      else g.moveTo(X(v[c]), Y(v[c + 1]));
      if (i % 3 === 2) g.closePath();
    }
    g.fillStyle = g.strokeStyle = inkAt(p, s / shades);
    g.fill();
    g.stroke();
  }
}

// A pre-colored relief's filaments as the top view draws them: each
// top's, ascending as the tops are, the floor's (0 for openwork), and,
// when the frame takes the floor's filament through a modifier, the
// modifier's inner radius, inside which the tops keep their own.
export type TopFilaments = {
  tops: number[];
  floor: number;
  frame?: { filament: number; inner: number };
  // A sloped face's by height (#948): each filament up to a top, ascending.
  slopes?: { top: number; filament: number }[];
};

// How much of its filament's ink a sloped face keeps.
const slopeShare = 0.72;
// The sloped faces of a pre-colored relief from above, cut level where the
// filament changes and paler than the flats beside them.
function drawSlopes(
  g: CanvasRenderingContext2D,
  X: (x: number) => number,
  Y: (y: number) => number,
  v: Float64Array,
  t: Int32Array,
  rest: number,
  slopes: { top: number; filament: number }[],
  inkAt: (filament: number) => string,
) {
  const faces: number[][][] = [];
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, d] = [3 * t[i], 3 * t[i + 1], 3 * t[i + 2]];
    if (v[a + 2] <= rest || v[b + 2] <= rest || v[d + 2] <= rest) continue;
    if (v[a + 2] === v[b + 2] && v[b + 2] === v[d + 2]) continue;
    const cross =
      (v[b] - v[a]) * (v[d + 1] - v[a + 1]) -
      (v[b + 1] - v[a + 1]) * (v[d] - v[a]);
    if (cross > 1e-9)
      faces.push([a, b, d].map((k) => [v[k], v[k + 1], v[k + 2]]));
  }
  if (!faces.length) return;
  // The part of a face on one side of a height.
  const cut = (face: number[][], z: number, side: 1 | -1) =>
    face.flatMap((p, i) => {
      const q = face[(i + 1) % face.length];
      const u = side * (p[2] - z),
        w = side * (q[2] - z);
      const out = u >= 0 ? [p] : [];
      if (u * w < 0) out.push(p.map((c, k) => c + (u / (u - w)) * (q[k] - c)));
      return out;
    });
  let below = -Infinity;
  for (const s of slopes) {
    g.beginPath();
    for (const face of faces) {
      const part = cut(cut(face, below, 1), s.top, -1);
      part.forEach((p, i) =>
        i ? g.lineTo(X(p[0]), Y(p[1])) : g.moveTo(X(p[0]), Y(p[1])),
      );
      if (part.length) g.closePath();
    }
    g.fillStyle = g.strokeStyle = inkAt(s.filament);
    g.lineWidth = 0.6;
    g.fill();
    g.stroke();
    below = s.top;
  }
}

// PlaqueTopView draws the solid's upward faces from its actual triangles:
// the plan's top in the motif's ink (a stepped plan's tops, by rank, in
// alternating inks), the rest's in a pale ink, then what decorate adds
// (the source left out, faintly), simplified detail, failing cells, narrow
// gaps and fused pieces. Geometry only.
export function PlaqueTopView({
  solid,
  dark,
  scheme,
  stale,
  decorate,
  tops,
  filaments,
  climb,
  smooth,
  field,
  landing,
  lost,
  extent,
}: {
  solid: PlaqueShape;
  dark: boolean;
  scheme: Scheme;
  stale: boolean;
  // The drawing's half width in millimeters when the solid reaches past
  // its plaque's radius (a lace eye's tab); the radius otherwise.
  extent?: number;
  // A stepped plan's tops, ascending (#745).
  tops?: number[];
  // Their filaments, when assigned (#750): the tops, floor and frame in
  // each filament's ink.
  filaments?: TopFilaments;
  // A climbing relief's lowest and highest tops (#768), between which its
  // ink runs from the curve's to the derived curve's.
  climb?: { low: number; high: number };
  // Whether that top is curved throughout, with no planes to fill (#779).
  smooth?: boolean;
  // A height field's floor and full height (#774), whose top has no planes.
  field?: { low: number; high: number };
  // The top of the one landing it shows, when one is picked (#769).
  landing?: number;
  // Landings whose flats their steps' profile took (#948), marked.
  lost?: { x: number; y: number }[];
  // Draws over the tops, in millimeters through X and Y, k pixels to a
  // millimeter.
  decorate?: (
    g: CanvasRenderingContext2D,
    X: (x: number) => number,
    Y: (y: number) => number,
    k: number,
    p: Palette,
  ) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const size = Math.round(c.clientWidth * devicePixelRatio) || 800;
    c.width = size;
    c.height = size;
    const g = c.getContext("2d")!;
    const p = plotPalette(dark, scheme);
    g.fillStyle = p.bg;
    g.fillRect(0, 0, size, size);
    const R = solid.radius;
    const k = (size / 2 - 8) / Math.max(R, extent ?? 0);
    const X = (x: number) => size / 2 + x * k;
    const Y = (y: number) => size / 2 - y * k;
    // A solid turned over for printing is drawn as designed, face up:
    // the turn (x, y, z) → (x, −y, H − z) is its own inverse.
    const H = Math.max(solid.levels.Plan, solid.levels.Rest);
    const v = solid.faceDown
      ? solid.vertices.map((x, i) =>
          i % 3 === 1 ? -x : i % 3 === 2 ? H - x : x,
        )
      : solid.vertices;
    const t = solid.triangles;
    const planZ = solid.levels.Plan,
      restZ = solid.levels.Rest;
    const f = filaments && tops?.length === filaments.tops.length && filaments;
    // With one landing picked, the others' filaments fade as their own inks
    // do (drawClimb).
    const shown = (ink: string, z: number) =>
      landing === undefined || Math.abs(z - landing) < 1e-6
        ? ink
        : mix(ink, p.bg, 0.28);
    const inks: [number, string][] = [
      [restZ, f ? filamentInk(p, f.floor || 1) : floorInk(p)],
      ...(tops?.length
        ? tops.map((z, r): [number, string] => [
            z,
            f ? shown(filamentInk(p, f.tops[r]), z) : stepInk(p, r),
          ])
        : climb || field
          ? []
          : [[planZ, p.base] as [number, string]]),
    ];
    // The frame's modifier gives the lowest tops past its inner radius
    // the floor's filament: they are drawn again there, clipped.
    const overlay =
      f && f.frame && tops?.length
        ? inks.push([
            tops[0],
            shown(filamentInk(p, f.frame.filament), tops[0]),
          ]) - 1
        : -1;
    for (const [n, [z, ink]] of inks.entries()) {
      g.save();
      if (f && f.frame && n === overlay) {
        g.beginPath();
        g.arc(X(0), Y(0), R * k + 8, 0, 2 * Math.PI);
        g.arc(X(0), Y(0), f.frame.inner * k, 0, 2 * Math.PI, true);
        g.clip();
      }
      g.beginPath();
      for (let i = 0; i < t.length; i += 3) {
        const a = 3 * t[i],
          b = 3 * t[i + 1],
          d = 3 * t[i + 2];
        if (v[a + 2] !== z || v[b + 2] !== z || v[d + 2] !== z) continue;
        const cross =
          (v[b] - v[a]) * (v[d + 1] - v[a + 1]) -
          (v[b + 1] - v[a + 1]) * (v[d] - v[a]);
        if (cross <= 0) continue;
        g.moveTo(X(v[a]), Y(v[a + 1]));
        g.lineTo(X(v[b]), Y(v[b + 1]));
        g.lineTo(X(v[d]), Y(v[d + 1]));
        g.closePath();
      }
      g.fillStyle = ink;
      g.fill();
      g.strokeStyle = ink;
      g.lineWidth = 0.6;
      g.stroke();
      g.restore();
    }
    if (f && f.slopes)
      drawSlopes(g, X, Y, v, t, restZ, f.slopes, (n) =>
        mix(
          filamentInk(p, n),
          p.bg,
          landing === undefined ? slopeShare : 0.28 * slopeShare,
        ),
      );
    if (climb && smooth) drawField(g, X, Y, p, v, t, climb, climbInk);
    else if (climb && !f) drawClimb(g, X, Y, p, v, t, restZ, climb, landing);
    if (field) drawField(g, X, Y, p, v, t, field);
    decorate?.(g, X, Y, k, p);
    // What removing features below the minimums changed.
    if (solid.simplifiedAt) {
      g.fillStyle = p.incident;
      for (let i = 0; i < solid.simplifiedAt.length; i += 2)
        g.fillRect(
          X(solid.simplifiedAt[i]) - 1,
          Y(solid.simplifiedAt[i + 1]) - 1,
          2,
          2,
        );
    }
    g.strokeStyle = p.probeNormal;
    g.lineWidth = 1.5;
    for (const c of lost ?? []) {
      g.beginPath();
      g.arc(X(c.x), Y(c.y), 4, 0, 2 * Math.PI);
      g.stroke();
    }
    // Narrow gaps, failing cells and fused pieces.
    if (solid.narrow) {
      g.fillStyle = p.probe;
      for (let i = 0; i < solid.narrow.length; i += 2)
        g.fillRect(X(solid.narrow[i]) - 1, Y(solid.narrow[i + 1]) - 1, 2, 2);
    }
    g.strokeStyle = failInk(p, !!climb);
    g.lineWidth = 2;
    for (const c of solid.problems ?? []) {
      g.beginPath();
      g.arc(X(c.x), Y(c.y), Math.max(4, c.radius * k), 0, 2 * Math.PI);
      g.stroke();
    }
    if (solid.fusedAt) {
      g.fillStyle = failInk(p, !!climb);
      for (let i = 0; i < solid.fusedAt.length; i += 2) {
        g.beginPath();
        g.arc(
          X(solid.fusedAt[i]),
          Y(solid.fusedAt[i + 1]),
          2.5,
          0,
          2 * Math.PI,
        );
        g.fill();
      }
    }
  }, [
    solid,
    decorate,
    dark,
    scheme,
    tops,
    filaments,
    climb,
    smooth,
    field,
    landing,
    lost,
    extent,
  ]);
  return (
    <canvas
      ref={canvas}
      className="lace-workshop-canvas"
      data-stale={stale || undefined}
      data-triangles={solid.triangles.length / 3}
      role="img"
      aria-label={
        stale
          ? "Top view of the plaque last prepared, before the settings changed"
          : "Top view of the prepared plaque"
      }
    />
  );
}

// a toward b: an opaque mix of two #rrggbb inks, t of a.
export function mix(a: string, b: string, t: number) {
  const c = (h: string, i: number) =>
    parseInt(h.slice(1 + 2 * i, 3 + 2 * i), 16);
  const ch = (i: number) =>
    Math.round(c(a, i) * t + c(b, i) * (1 - t))
      .toString(16)
      .padStart(2, "0");
  return `#${ch(0)}${ch(1)}${ch(2)}`;
}

// A filament and what it prints, and its legend entry.
export type FilamentName = { filament: number; name: string };
export const filamentEntries = (p: Palette, names: FilamentName[]) =>
  names.map(({ filament, name }) => ({
    key: `filament-${filament}`,
    shown: true,
    content: (
      <>
        <span
          className="base-dot"
          style={{
            background: filamentInk(p, filament),
            borderColor: filamentInk(p, filament),
          }}
        />
        {name ? `${filament}: ${name}` : filament}
      </>
    ),
  }));

export function PlaqueLegend({
  solid,
  dark,
  scheme,
  leftOut,
  stepped,
  terraced,
  filaments,
  bands,
  climbing,
  field,
  eye,
  marked,
  lost,
}: {
  solid: PlaqueShape;
  dark: boolean;
  scheme: Scheme;
  // What the point marked on it is, where one is (#779).
  marked?: string;
  // Whether the view shows source the plaque left out.
  leftOut: boolean;
  // Whether it marks a lace eye's joint and the center of mass it hangs
  // by (lace/EyeView.tsx, drawEye).
  eye?: boolean;
  // Whether the plan's tops step by level, in alternating inks, and
  // whether they are the bands between levels, filled (#747).
  stepped?: boolean;
  terraced?: boolean;
  // How many filaments a pre-colored relief uses (#750): the plan and
  // floor are drawn in their inks instead.
  filaments?: number;
  // Or what each prints, where bands share them (#770).
  bands?: FilamentName[];
  // Whether the lines climb, their inks running from low to high (#768).
  climbing?: boolean;
  // Whether the top is a height field, its ink rising from the floor's (#774).
  field?: boolean;
  // Whether it marks flats a climb's risers took (#948).
  lost?: boolean;
}) {
  const p = plotPalette(dark, scheme);
  const raised = solid.levels.Plan > solid.levels.Rest;
  const swatch = (color: string) => (
    <span
      className="base-dot"
      style={{ background: color, borderColor: color }}
    />
  );
  return (
    <div className="legend garden-legend">
      <LegendEntries
        entries={[
          {
            key: "filaments",
            shown: !!filaments && !bands,
            content: (
              <>
                {Array.from({ length: filaments ?? 0 }, (_, i) => (
                  <span key={i}>{swatch(filamentInk(p, i + 1))}</span>
                ))}
                Filaments 1–{filaments}
              </>
            ),
          },
          ...filamentEntries(p, bands ?? []),
          {
            key: "plan",
            shown: !filaments,
            content: climbing ? (
              <>{swatch(climbInk(p, 0))}Low</>
            ) : field ? (
              <>{swatch(fieldInk(p, 1))}Full height</>
            ) : (
              <>
                {swatch(p.base)}
                {stepped && swatch(stepInk(p, 1))}
                {stepped
                  ? terraced
                    ? "Terraces"
                    : "Stepped levels"
                  : raised
                    ? "Raised lines"
                    : "Grooves"}
              </>
            ),
          },
          // Only on a climb, as the eye's entries below.
          ...(climbing && !filaments
            ? [
                {
                  key: "high",
                  shown: true,
                  content: (
                    <>
                      {swatch(climbInk(p, 1))}
                      High
                    </>
                  ),
                },
              ]
            : []),
          ...(marked
            ? [
                {
                  key: "marked",
                  shown: true,
                  content: (
                    <>
                      {swatch(p.probe)}
                      {marked}
                    </>
                  ),
                },
              ]
            : []),
          {
            key: "rest",
            shown: solid.levels.Rest > 0 && !filaments,
            content: (
              <>
                {swatch(floorInk(p))}
                {raised ? "Floor" : "Slab"}
              </>
            ),
          },
          {
            key: "left-out",
            shown: leftOut,
            content: (
              <>
                {swatch(p.incident)}
                Left out
              </>
            ),
          },
          {
            key: "simplified",
            shown: !!solid.simplifiedAt?.length,
            content: (
              <>
                {swatch(p.incident)}
                Simplified
              </>
            ),
          },
          {
            key: "failing",
            shown: !!solid.problems?.length || !!solid.fusedAt?.length,
            content: (
              <>
                {swatch(failInk(p, !!climbing))}
                Failing
              </>
            ),
          },
          // Only with an eye: every other plaque's legend keeps its
          // entries and spacing.
          ...(eye
            ? [
                {
                  key: "eye-joint",
                  shown: true,
                  content: (
                    <>
                      {swatch(p.third)}
                      Eye's joint
                    </>
                  ),
                },
                {
                  key: "eye-mass",
                  shown: true,
                  content: (
                    <>
                      {swatch(p.probeNormal)}
                      Hanging line
                    </>
                  ),
                },
              ]
            : []),
          ...(lost
            ? [
                {
                  key: "lost",
                  shown: true,
                  content: (
                    <>
                      {swatch(p.probeNormal)}
                      Flats taken
                    </>
                  ),
                },
              ]
            : []),
          {
            key: "narrow",
            shown: !!solid.narrow?.length,
            content: (
              <>
                {swatch(p.probe)}
                Narrow gaps
              </>
            ),
          },
        ]}
      />
    </div>
  );
}

const statusWord: Record<CheckItem["status"], string> = {
  pass: "Passes",
  fail: "Fails",
  unresolved: "Unresolved",
  warn: "Note",
};

export function PlaqueChecks({
  title,
  checks,
}: {
  title: string;
  checks: CheckItem[];
}) {
  if (!checks.length) return null;
  return (
    <>
      <h4 className="lace-workshop-group">{title}</h4>
      <ul className="lace-workshop-checks" aria-label={title}>
        {checks.map((c) => (
          <li key={c.id} data-status={c.status}>
            <p className="lace-check-head">
              <span>{c.label}</span>
              <strong>{statusWord[c.status]}</strong>
            </p>
            <p className="lace-check-detail">{checkDetail(c)}</p>
            {c.hint && c.status !== "pass" && (
              <p className="lace-check-hint">{c.hint}</p>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}

// How a length check's limit reads: a bound the value may not pass, the
// height a slicer prints, or the least it needs.
const limitWord = (id: string) =>
  id === "envelope" || id === "approximation"
    ? "at most"
    : id.startsWith("layers-")
      ? "slices to"
      : id === "resolution"
        ? "at most"
        : "needs";
// A check's evidence, a length against its limit, and Go's detail, which
// carries every count.
function checkDetail(c: CheckItem) {
  const evidence = {
    exact: "Exact",
    conservative: "Conservative",
    sampled: "Sampled",
    measured: "Measured",
  }[c.evidence];
  const parts = [evidence];
  // Simplifying judges the grid step itself, a length.
  if (lengths.has(c.id) || (c.id === "resolution" && c.limit > 0))
    parts.push(
      !c.limit
        ? `${readout(c.value, 4)} mm`
        : `${readout(c.value, 4)} mm, ${limitWord(c.id)} ${readout(c.limit, 4)} mm`,
    );
  if (c.detail) parts.push(c.detail);
  return parts.join(" · ");
}

// The verdict over a solid's required checks.
export function plaqueVerdict(checks: CheckItem[], validated: boolean) {
  const required = checks.filter((c) => c.required);
  const failing = required.filter((c) => c.status === "fail").length;
  const unresolved = required.filter((c) => c.status === "unresolved").length;
  return validated
    ? "Validated: every required check passes."
    : `Not validated: ${[
        failing &&
          plural(failing, "required check fails", "required checks fail"),
        unresolved && plural(unresolved, "is unresolved", "are unresolved"),
      ]
        .filter(Boolean)
        .join(" and ")}.`;
}
