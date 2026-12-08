// A long history's kept steps (engine/threebody's LongPrepared): flat, step
// after step, the time, the three bodies' positions and their velocities.
// Between two kept steps each body follows the cubic those define, which Go
// keeps within 10⁻⁵ of the history, so a moment is exact at any speed and a
// path is smooth at any zoom.
import type { Frame } from "../threebody/Drawing";

export type Kept = { kept?: Float64Array };
// The three-body page (threeBodyPage).
const width = 1000,
  height = 760;

export const dimensionOf = (h: { space?: boolean }) => (h.space ? 3 : 2);
export type Nodes = { data: Float64Array; d: 2 | 3; stride: number; n: number };
const cache = new WeakMap<Float64Array, Nodes>();
export function nodesOf(h: { kept?: Float64Array; space?: boolean }): Nodes {
  const data = h.kept!;
  let out = cache.get(data);
  if (!out) {
    const d = dimensionOf(h),
      stride = 1 + 6 * d;
    out = { data, d, stride, n: data.length / stride };
    cache.set(data, out);
  }
  return out;
}
export const timeOf = (h: Nodes, k: number) => h.data[k * h.stride];

// The last kept step at or before t.
export function nodeAt(h: Nodes, t: number) {
  let lo = 0,
    hi = h.n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (timeOf(h, mid) <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

// Every coordinate at t: the 3d positions, then the 3d velocities.
export function stateAt(h: Nodes, t: number): Float64Array {
  const c = 3 * h.d,
    k = Math.max(0, Math.min(h.n - 2, nodeAt(h, t))),
    out = new Float64Array(2 * c);
  const a = k * h.stride,
    b = a + (h.n > 1 ? h.stride : 0),
    span = h.data[b] - h.data[a];
  if (!(span > 0)) {
    out.set(h.data.subarray(a + 1, a + 1 + 2 * c));
    return out;
  }
  const s = Math.max(0, Math.min(1, (t - h.data[a]) / span));
  if (s === 0 || s === 1) {
    const at = s ? b : a;
    out.set(h.data.subarray(at + 1, at + 1 + 2 * c));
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
    const p0 = h.data[a + 1 + q],
      v0 = h.data[a + 1 + c + q],
      p1 = h.data[b + 1 + q],
      v1 = h.data[b + 1 + c + q];
    out[q] = h00 * p0 + h10 * v0 + h01 * p1 + h11 * v1;
    out[c + q] = g00 * (p0 - p1) + g10 * v0 + g11 * v1;
  }
  return out;
}
export function vectorsAt(h: Nodes, t: number) {
  const s = stateAt(h, t),
    d = h.d;
  const take = (o: number) =>
    [0, 1, 2].map((i) => ({
      x: s[o + d * i],
      y: s[o + d * i + 1],
      ...(d === 3 && { z: s[o + d * i + 2] }),
    }));
  return { positions: take(0), velocities: take(3 * d) } as {
    positions: { x: number; y: number; z: number }[];
    velocities: { x: number; y: number; z: number }[];
  };
}

// How a history lands on the page: a linear map of the position, measured
// from the center of mass of bodies 1 and 2 when the frame follows them.
export type PageMap = {
  m: [number, number, number, number, number, number];
  x: number;
  y: number;
  // Page units per length, for the drawing tolerance.
  scale: number;
  follow?: [number, number];
};
export const planarMap = (
  f: Frame,
  zoom: number,
  pan: { x: number; y: number },
): PageMap => {
  const k = f.k * zoom;
  return {
    m: [k, 0, 0, 0, -k, 0],
    x: width / 2 - f.cx * k + pan.x,
    y: height / 2 + f.cy * k + pan.y,
    scale: k,
  };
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

// The steps each body's path needs on the page: a cubic over the steps left
// out stays within a twentieth of a page unit of them. Kept for the history
// at each doubling of the scale.
const thinned = new WeakMap<Nodes, Map<string, Int32Array[]>>();
export function thin(h: Nodes, map: PageMap): Int32Array[] {
  const level = Math.ceil(Math.log2(map.scale));
  const key = `${level} ${map.follow ?? ""}`;
  let byKey = thinned.get(h);
  if (!byKey) thinned.set(h, (byKey = new Map()));
  const known = byKey.get(key);
  if (known) return known;
  const tol = 0.05 / 2 ** level,
    { d, stride, data } = h,
    c = 3 * d;
  const out = [0, 1, 2].map((i) => {
    const at = (k: number, o: number, q: number) =>
      coordinate(data, k * stride + 1 + o, i, q, d, map.follow);
    const fits = (a: number, b: number) => {
      const ta = data[a * stride],
        span = data[b * stride] - ta;
      for (const part of [0.25, 0.5, 0.75]) {
        const k = Math.min(
          b - 1,
          Math.max(a + 1, a + Math.round(part * (b - a))),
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
            ) > tol
          )
            return false;
      }
      return true;
    };
    const kept = [0];
    let a = 0;
    for (let b = 2; b < h.n; b++)
      if (b - a > 64 || !fits(a, b)) {
        a = b - 1;
        kept.push(a);
      }
    if (h.n > 1) kept.push(h.n - 1);
    return Int32Array.from(kept);
  });
  if (byKey.size > 6) byKey.clear();
  byKey.set(key, out);
  return out;
}

export type Sink = {
  moveTo: (x: number, y: number) => void;
  bezierCurveTo: (
    a: number,
    b: number,
    c: number,
    d: number,
    x: number,
    y: number,
  ) => void;
};
// Body i's path on the page from t0 to t1, as cubics.
export function span(
  h: Nodes,
  map: PageMap,
  i: number,
  t0: number,
  t1: number,
  sink: Sink,
) {
  const kept = thin(h, map)[i],
    { d, stride, data } = h,
    c = 3 * d,
    { m } = map;
  const page = (
    s: Float64Array,
    o: number,
  ): [number, number, number, number] => {
    const p = [0, 0, 0],
      v = [0, 0, 0];
    for (let q = 0; q < d; q++) {
      p[q] = coordinate(s, o, i, q, d, map.follow);
      v[q] = coordinate(s, o + c, i, q, d, map.follow);
    }
    return [
      m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + map.x,
      m[3] * p[0] + m[4] * p[1] + m[5] * p[2] + map.y,
      m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
      m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    ];
  };
  let lo = 0,
    hi = kept.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (data[kept[mid] * stride] <= t0) lo = mid + 1;
    else hi = mid;
  }
  let from = page(stateAt(h, t0), 0),
    ta = t0;
  sink.moveTo(from[0], from[1]);
  const to = (p: [number, number, number, number], tb: number) => {
    const w = (tb - ta) / 3;
    sink.bezierCurveTo(
      from[0] + w * from[2],
      from[1] + w * from[3],
      p[0] - w * p[2],
      p[1] - w * p[3],
      p[0],
      p[1],
    );
    from = p;
    ta = tb;
  };
  for (; lo < kept.length; lo++) {
    const t = data[kept[lo] * stride];
    if (t >= t1) break;
    to(page(data, kept[lo] * stride + 1), t);
  }
  if (t1 > ta) to(page(stateAt(h, t1), 0), t1);
}
const fixed = (v: number) => Math.round(v * 100) / 100;
export function spanText(
  h: Nodes,
  map: PageMap,
  i: number,
  t0: number,
  t1: number,
) {
  const parts: string[] = [];
  span(h, map, i, t0, t1, {
    moveTo: (x, y) => parts.push(`M${fixed(x)} ${fixed(y)}`),
    bezierCurveTo: (...v) => parts.push(`C${v.map(fixed).join(" ")}`),
  });
  return parts.join("");
}
// Where body i is drawn at t, and how deep in space.
export function pageAt(h: Nodes, map: PageMap, i: number, t: number) {
  const s = stateAt(h, t),
    p = [0, 0, 0];
  for (let q = 0; q < h.d; q++) p[q] = coordinate(s, 0, i, q, h.d, map.follow);
  return {
    x: map.m[0] * p[0] + map.m[1] * p[1] + map.m[2] * p[2] + map.x,
    y: map.m[3] * p[0] + map.m[4] * p[1] + map.m[5] * p[2] + map.y,
  };
}
// The cubics a whole drawing of the history takes.
export const cubics = (h: Nodes, map: PageMap) =>
  thin(h, map).reduce((n, k) => n + k.length - 1, 0);
