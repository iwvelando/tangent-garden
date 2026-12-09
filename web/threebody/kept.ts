// A long history's kept steps (engine/threebody's Prepared.Kept; see
// docs/mathematics.md#long-three-body-histories): flat, step after step,
// the time, the three bodies' positions and their velocities, in two or
// three dimensions. Between two kept steps each body follows the cubic
// those define, which Go keeps within 10⁻⁵ of the history, so a moment is
// the same at any speed and a path is smooth at any zoom. Nothing here
// reaches past the first or last kept step.
// This module imports nothing at run time: model.ts reads it.
import type { Vec } from "../types";
import type { Vec3 } from "../spatial/types";

export type Kept = {
  kept?: Float64Array;
  final: { positions: readonly (Vec | Vec3)[] };
};
export type Steps = {
  data: Float64Array;
  // The dimension, the numbers in a step and the steps.
  d: 2 | 3;
  stride: number;
  n: number;
};
const steps = new WeakMap<Float64Array, Steps>();
export function stepsOf(h: Kept): Steps {
  const data = h.kept!;
  let out = steps.get(data);
  if (!out) {
    const d = "z" in h.final.positions[0] ? 3 : 2,
      stride = 1 + 6 * d;
    out = { data, d, stride, n: data.length / stride };
    steps.set(data, out);
  }
  return out;
}

// The last kept step at or before t.
export function stepAt(h: Steps, t: number) {
  let lo = 0,
    hi = h.n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (h.data[mid * h.stride] <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

// Every coordinate at t, held within the history: the 3d positions, then
// the 3d velocities.
export function stateAt(h: Steps, t: number): Float64Array {
  const { data, stride } = h,
    c = 3 * h.d,
    out = new Float64Array(2 * c);
  const k = stepAt(h, t),
    a = k * stride,
    b = a + stride;
  const span = k + 1 < h.n ? data[b] - data[a] : 0;
  const s = span > 0 ? (t - data[a]) / span : 0;
  if (!(s > 0)) {
    out.set(data.subarray(a + 1, b));
    return out;
  }
  const h00 = (1 + 2 * s) * (1 - s) * (1 - s),
    h10 = s * (1 - s) * (1 - s) * span,
    h01 = s * s * (3 - 2 * s),
    h11 = s * s * (s - 1) * span;
  const g00 = (6 * s * s - 6 * s) / span,
    g10 = 3 * s * s - 4 * s + 1,
    g11 = 3 * s * s - 2 * s;
  for (let q = 0; q < c; q++) {
    const p0 = data[a + 1 + q],
      v0 = data[a + 1 + c + q],
      p1 = data[b + 1 + q],
      v1 = data[b + 1 + c + q];
    out[q] = h00 * p0 + h10 * v0 + h01 * p1 + h11 * v1;
    out[c + q] = g00 * (p0 - p1) + g10 * v0 + g11 * v1;
  }
  return out;
}
// The same as the bodies' vectors, in the history's dimension.
export function vectorsAt<V extends Vec | Vec3>(h: Steps, t: number) {
  const s = stateAt(h, t),
    { d } = h;
  const take = (o: number) =>
    [0, 1, 2].map((i) => {
      const x = s[o + d * i],
        y = s[o + d * i + 1];
      return (d === 3 ? { x, y, z: s[o + d * i + 2] } : { x, y }) as V;
    });
  return { positions: take(0), velocities: take(3 * d) };
}

// How a history lands on the page: a linear map of each position, measured
// from the center of mass of bodies 1 and 2 (by their shares of its mass)
// when the frame follows them.
export type PageMap = {
  // The page's x and y per unit x, y and z.
  m: [number, number, number, number, number, number];
  x: number;
  y: number;
  // Page units per length.
  scale: number;
  follow?: [number, number];
};
// Body i's coordinate q at offset o of a state, from the frame's origin.
const coordinate = (
  s: Float64Array,
  o: number,
  i: number,
  q: number,
  d: number,
  f?: [number, number],
) => s[o + d * i + q] - (f ? f[0] * s[o + q] + f[1] * s[o + d + q] : 0);

// The steps each body's path needs on the page: the cubic over those left
// out stays within a twentieth of a page unit of them. Kept for the history
// at each doubling of the scale.
const thinned = new WeakMap<Steps, Map<string, Int32Array[]>>();
export function thin(h: Steps, map: PageMap): Int32Array[] {
  const level = Math.ceil(Math.log2(map.scale));
  const key = `${level} ${map.follow ?? ""}`;
  let known = thinned.get(h);
  if (!known) thinned.set(h, (known = new Map()));
  const found = known.get(key);
  if (found) return found;
  const tolerance = 0.05 / 2 ** level,
    { d, stride, data } = h,
    c = 3 * d;
  const out = [0, 1, 2].map((i) => {
    const at = (k: number, o: number, q: number) =>
      coordinate(data, k * stride + 1 + o, i, q, d, map.follow);
    const fits = (a: number, b: number) => {
      const ta = data[a * stride],
        span = data[b * stride] - ta;
      for (const part of [0.25, 0.5, 0.75]) {
        const k = Math.max(
          a + 1,
          Math.min(b - 1, a + Math.round(part * (b - a))),
        );
        const s = (data[k * stride] - ta) / span;
        const h00 = (1 + 2 * s) * (1 - s) * (1 - s),
          h10 = s * (1 - s) * (1 - s) * span,
          h01 = s * s * (3 - 2 * s),
          h11 = s * s * (s - 1) * span;
        for (let q = 0; q < d; q++)
          if (
            Math.abs(
              h00 * at(a, 0, q) +
                h10 * at(a, c, q) +
                h01 * at(b, 0, q) +
                h11 * at(b, c, q) -
                at(k, 0, q),
            ) > tolerance
          )
            return false;
      }
      return true;
    };
    const keep = [0];
    let a = 0;
    for (let b = 2; b < h.n; b++)
      if (b - a > 64 || !fits(a, b)) {
        a = b - 1;
        keep.push(a);
      }
    if (h.n > 1) keep.push(h.n - 1);
    return Int32Array.from(keep);
  });
  if (known.size >= 6) known.clear();
  known.set(key, out);
  return out;
}

// A body on the page: where, and how fast.
type PagePoint = [x: number, y: number, vx: number, vy: number];
function pagePoint(
  h: Steps,
  map: PageMap,
  i: number,
  s: Float64Array,
  o: number,
): PagePoint {
  const { d } = h,
    { m } = map,
    c = 3 * d;
  let x = map.x,
    y = map.y,
    vx = 0,
    vy = 0;
  for (let q = 0; q < d; q++) {
    const p = coordinate(s, o, i, q, d, map.follow),
      v = coordinate(s, o + c, i, q, d, map.follow);
    x += m[q] * p;
    y += m[3 + q] * p;
    vx += m[q] * v;
    vy += m[3 + q] * v;
  }
  return [x, y, vx, vy];
}
// Where each body is drawn at t.
export function heads(h: Steps, map: PageMap, t: number) {
  const s = stateAt(h, t);
  return [0, 1, 2].map((i) => {
    const [x, y] = pagePoint(h, map, i, s, 0);
    return { x, y };
  });
}

// What a path draws on: a canvas's, or the text of an SVG path.
export type Pen = Pick<CanvasRenderingContext2D, "moveTo" | "bezierCurveTo">;
// Body i's path from time from to time to, as cubics through its thinned
// steps, starting and ending at those moments themselves.
export function trace(
  h: Steps,
  map: PageMap,
  i: number,
  from: number,
  to: number,
  pen: Pen,
) {
  const keep = thin(h, map)[i],
    { stride, data } = h;
  let lo = 0,
    hi = keep.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (data[keep[mid] * stride] <= from) lo = mid + 1;
    else hi = mid;
  }
  let p = pagePoint(h, map, i, stateAt(h, from), 0),
    at = from;
  pen.moveTo(p[0], p[1]);
  const on = (q: PagePoint, t: number) => {
    const w = (t - at) / 3;
    pen.bezierCurveTo(
      p[0] + w * p[2],
      p[1] + w * p[3],
      q[0] - w * q[2],
      q[1] - w * q[3],
      q[0],
      q[1],
    );
    p = q;
    at = t;
  };
  for (; lo < keep.length; lo++) {
    const k = keep[lo] * stride;
    if (data[k] >= to) break;
    on(pagePoint(h, map, i, data, k + 1), data[k]);
  }
  if (to > at) on(pagePoint(h, map, i, stateAt(h, to), 0), to);
}
const fixed = (v: number) => Math.round(v * 100) / 100;
export function pathText(
  h: Steps,
  map: PageMap,
  i: number,
  from: number,
  to: number,
) {
  const parts: string[] = [];
  trace(h, map, i, from, to, {
    moveTo: (x, y) => parts.push(`M${fixed(x)} ${fixed(y)}`),
    bezierCurveTo: (a, b, c, d, x, y) =>
      parts.push(
        `C${fixed(a)} ${fixed(b)} ${fixed(c)} ${fixed(d)} ${fixed(x)} ${fixed(y)}`,
      ),
  });
  return parts.join("");
}

// What a still or movie says of the moments between a long history's kept
// steps.
export const keptRecord =
  "cubic Hermite through the kept positions and velocities, within the lesser of 1e-5 and 1e-4 of the closest pair's separation";
