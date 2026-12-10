import type { PlotCamera } from "../planar-link";
import { familyOf, recursivePage, type RecursiveResult } from "./model";

// SVG path data for recursive pieces, in page units relative to an anchor
// near the camera's pan, clipped to a window a margin beyond the page. At
// any zoom the numbers drawn stay within the page's scale, where a
// rasterizer places them exactly, and pieces off the page cost no path
// data. Clipping keeps everything inside the window exactly: a triangle is
// clipped as a polygon (Sutherland–Hodgman), whose fill and outline agree
// with the whole triangle's inside the window, a segment as a segment
// (Liang–Barsky). The window's edges lie outside the page, so the edges
// clipping adds are never seen.

// The pan is drawn as an anchor, on a grid of this many page units, and a
// group translation of at most half of it, so the path data is rebuilt
// only when the zoom changes or the pan crosses into another cell.
export const anchorGrid = 250;
// The window, in drawn units: the page with this margin on every side,
// wider than the largest translation.
export const margin = 200;

export type DrawnView = {
  zoom: number;
  // The anchor, in page units, added to every drawn coordinate.
  ax: number;
  ay: number;
};

export function drawnView(camera: PlotCamera): DrawnView & {
  // The group's translation: the pan less the anchor.
  dx: number;
  dy: number;
} {
  const ax = Math.round(camera.x / anchorGrid) * anchorGrid,
    ay = Math.round(camera.y / anchorGrid) * anchorGrid;
  return { zoom: camera.zoom, ax, ay, dx: camera.x - ax, dy: camera.y - ay };
}

const x0 = -margin,
  y0 = -margin,
  x1 = recursivePage.width + margin,
  y1 = recursivePage.height + margin;

const fixed = (v: number) => v.toFixed(2);
const at = (x: number, y: number) => `${fixed(x)} ${fixed(y)}`;

// Node i's points in drawn units, into out (x, y pairs): toScreen's
// projection, plus the anchor, without an object per point.
function projector(r: RecursiveResult, view: DrawnView) {
  const f = familyOf(r.family).frame;
  const k = f.scale * view.zoom;
  const ox = recursivePage.width / 2 + view.ax,
    oy = recursivePage.height / 2 + view.ay;
  const n = 2 * r.arity,
    v = r.points;
  return (i: number, out: number[]) => {
    out.length = 0;
    for (let j = 0; j < r.arity; j++)
      out.push(
        ox + (v[i * n + 2 * j] - f.cx) * k,
        oy - (v[i * n + 2 * j + 1] - f.cy) * k,
      );
    return out;
  };
}

// One Sutherland–Hodgman pass: the polygon's part on the kept side of an
// axis-aligned line.
function clipPass(
  points: number[],
  axis: 0 | 1,
  bound: number,
  keepAbove: boolean,
): number[] {
  const out: number[] = [];
  const n = points.length / 2;
  const inside = (k: number) =>
    keepAbove ? points[2 * k + axis] >= bound : points[2 * k + axis] <= bound;
  for (let k = 0; k < n; k++) {
    const j = (k + n - 1) % n;
    const a = inside(j),
      b = inside(k);
    if (a !== b) {
      const pa = points[2 * j + axis],
        pb = points[2 * k + axis];
      const t = (bound - pa) / (pb - pa);
      const other = 1 - axis;
      const q =
        points[2 * j + other] +
        t * (points[2 * k + other] - points[2 * j + other]);
      if (axis === 0) out.push(bound, q);
      else out.push(q, bound);
    }
    if (b) out.push(points[2 * k], points[2 * k + 1]);
  }
  return out;
}

// A closed polygon clipped to the window.
export function clipPolygon(points: number[]): number[] {
  let p = points;
  let inside = true;
  for (let k = 0; k < p.length; k += 2)
    if (p[k] < x0 || p[k] > x1 || p[k + 1] < y0 || p[k + 1] > y1) {
      inside = false;
      break;
    }
  if (inside) return p;
  p = clipPass(p, 0, x0, true);
  if (p.length) p = clipPass(p, 0, x1, false);
  if (p.length) p = clipPass(p, 1, y0, true);
  if (p.length) p = clipPass(p, 1, y1, false);
  return p;
}

// A segment clipped to the window, or null when it misses it.
export function clipSegment(
  ax: number,
  ay: number,
  bx: number,
  by: number,
): [number, number, number, number] | null {
  let t0 = 0,
    t1 = 1;
  const dx = bx - ax,
    dy = by - ay;
  for (const [p, q] of [
    [-dx, ax - x0],
    [dx, x1 - ax],
    [-dy, ay - y0],
    [dy, y1 - ay],
  ]) {
    if (p === 0) {
      if (q < 0) return null;
    } else {
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
      if (t0 > t1) return null;
    }
  }
  return [ax + t0 * dx, ay + t0 * dy, ax + t1 * dx, ay + t1 * dy];
}

// Triangles as closed subpaths, each clipped to the window; those wholly
// outside it are left out.
export function trianglesPath(
  r: RecursiveResult,
  nodes: Iterable<number>,
  view: DrawnView,
): string {
  const out: string[] = [];
  const p: number[] = [];
  const drawn = projector(r, view);
  for (const i of nodes) {
    const c = clipPolygon(drawn(i, p));
    if (c.length < 6) continue;
    for (let k = 0; k < c.length; k += 2)
      out.push(`${k ? "L" : "M"}${at(c[k], c[k + 1])}`);
    out.push("Z");
  }
  return out.join("");
}

// Segments as polylines, each clipped to the window; consecutive segments
// that meet join into one run.
export function segmentsPath(
  r: RecursiveResult,
  nodes: Iterable<number>,
  view: DrawnView,
): string {
  const out: string[] = [];
  const p: number[] = [];
  const drawn = projector(r, view);
  let last = "";
  for (const i of nodes) {
    drawn(i, p);
    const c = clipSegment(p[0], p[1], p[2], p[3]);
    if (!c) {
      last = "";
      continue;
    }
    const start = at(c[0], c[1]),
      end = at(c[2], c[3]);
    if (start !== last) out.push(`M${start}`);
    out.push(`L${end}`);
    last = end;
  }
  return out.join("");
}

// The region a closed run of segments bounds, clipped to the window as one
// polygon, for the snowflake's fill.
export function regionPath(
  r: RecursiveResult,
  from: number,
  to: number,
  view: DrawnView,
): string {
  const points: number[] = [];
  const p: number[] = [];
  const drawn = projector(r, view);
  for (let i = from; i < to; i++) {
    drawn(i, p);
    points.push(p[0], p[1]);
  }
  const c = clipPolygon(points);
  if (c.length < 6) return "";
  const out: string[] = [];
  for (let k = 0; k < c.length; k += 2)
    out.push(`${k ? "L" : "M"}${at(c[k], c[k + 1])}`);
  return out.join("") + "Z";
}

// The generation drawn for generation g at a scale of `pixels` device
// pixels per page unit: the deepest whose parents are at least a pixel
// across, so the first generation under a pixel is still drawn as itself,
// and those below it only refine what a pixel cannot show. With no scale
// (a vector still), generation g itself.
export function drawnDepth(
  r: RecursiveResult,
  g: number,
  zoom: number,
  pixels: number | undefined,
): number {
  if (pixels === undefined) return g;
  const f = familyOf(r.family).frame;
  const n = 2 * r.arity;
  for (let k = 0; k < g; k++) {
    // Generation k's pieces are all one size: the first one's.
    const i = r.levels[k] * n;
    const size = Math.hypot(
      r.points[i + 2] - r.points[i],
      r.points[i + 3] - r.points[i + 1],
    );
    if (size * f.scale * zoom * pixels < 1) return k;
  }
  return g;
}

export type PiecePaths = {
  // The generation the paths hold, at most the one asked for.
  depth: number;
  // The fill's opacity for triangles drawn in place of their descendants:
  // the share of each that those descendants cover, (3r²)^(g − depth).
  coverage: number;
  // The seed alone (generation 0 of the triangle), or each branch's pieces,
  // by the first map they descend from.
  seed: string;
  branches: [string, string, string];
  // The snowflake's region, for its fill.
  region: string;
};

// Generation g's pieces as drawn: a depth-first walk from the seeds, in the
// curve's order, that leaves out every subtree whose bound misses the
// window and stops at the drawn depth. A triangle's descendants lie inside
// it; a segment's lie within √3/6 of its length of it. The snowflake's
// region replaces a left-out run by a path from its start through its ends
// clamped to the window: the run and its replacement lie in the same closed
// half-plane beyond one of the window's sides, so the region inside the
// window is unchanged.
export function piecePaths(
  r: RecursiveResult,
  g: number,
  view: DrawnView,
  pixels: number | undefined,
): PiecePaths {
  const depth = drawnDepth(r, g, view.zoom, pixels);
  const regions = r.arity === 3;
  const coverage = regions ? (3 * (r.ratio ?? 0.5) ** 2) ** (g - depth) : 1;
  const drawn = projector(r, view);
  const out: string[][] = [[], [], [], []];
  const last = ["", "", "", ""];
  const region: number[] = [];
  const p: number[] = [];
  const reach = regions ? 0 : Math.sqrt(3) / 6;
  const clampX = (x: number) => Math.min(x1, Math.max(x0, x));
  const clampY = (y: number) => Math.min(y1, Math.max(y0, y));
  const visit = (i: number, k: number, branch: number) => {
    drawn(i, p);
    let bx0 = Infinity,
      bx1 = -Infinity,
      by0 = Infinity,
      by1 = -Infinity;
    for (let j = 0; j < p.length; j += 2) {
      bx0 = Math.min(bx0, p[j]);
      bx1 = Math.max(bx1, p[j]);
      by0 = Math.min(by0, p[j + 1]);
      by1 = Math.max(by1, p[j + 1]);
    }
    const e = reach * Math.hypot(p[2] - p[0], p[3] - p[1]);
    const lane = branch + 1;
    if (bx1 + e < x0 || bx0 - e > x1 || by1 + e < y0 || by0 - e > y1) {
      // Left out: a break in the strokes, and in the region the run's start
      // and then its ends clamped. The start itself keeps the piece drawn
      // before it whole; its clamped copy alone would cut across the page.
      last[lane] = "";
      if (!regions)
        region.push(
          p[0],
          p[1],
          clampX(p[0]),
          clampY(p[1]),
          clampX(p[2]),
          clampY(p[3]),
        );
      return;
    }
    if (k === depth) {
      if (regions) {
        const c = clipPolygon(p.slice());
        if (c.length >= 6) {
          for (let j = 0; j < c.length; j += 2)
            out[lane].push(`${j ? "L" : "M"}${at(c[j], c[j + 1])}`);
          out[lane].push("Z");
        }
      } else {
        region.push(p[0], p[1]);
        const c = clipSegment(p[0], p[1], p[2], p[3]);
        if (!c) last[lane] = "";
        else {
          const start = at(c[0], c[1]),
            end = at(c[2], c[3]);
          if (start !== last[lane]) out[lane].push(`M${start}`);
          out[lane].push(`L${end}`);
          last[lane] = end;
        }
      }
      return;
    }
    const first = r.levels[k + 1] + (i - r.levels[k]) * r.branching;
    for (let j = 0; j < r.branching; j++)
      visit(first + j, k + 1, branch < 0 ? (regions ? j : branch) : branch);
  };
  for (let s = 0; s < r.levels[1]; s++) visit(s, 0, regions ? -1 : s);
  let regionPath = "";
  if (!regions && region.length >= 6) {
    const c = clipPolygon(region);
    if (c.length >= 6) {
      const d: string[] = [];
      for (let j = 0; j < c.length; j += 2)
        d.push(`${j ? "L" : "M"}${at(c[j], c[j + 1])}`);
      regionPath = d.join("") + "Z";
    }
  }
  return {
    depth,
    coverage,
    seed: out[0].join(""),
    branches: [out[1].join(""), out[2].join(""), out[3].join("")],
    region: regionPath,
  };
}
