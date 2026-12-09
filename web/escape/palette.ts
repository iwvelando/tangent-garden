// Colors for the escape-time fields. A palette only reads
// the numerical fields; changing it never changes a classification.
import {
  ESCAPED,
  INTERIOR,
  PENDING,
  PRECISION,
  UNDECIDED,
  type Plane,
} from "./model";
import type { Fields } from "./render";

export type PaletteName = "ink" | "bands";
export type RGB = [number, number, number];

export const mix = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

// A cyclic gradient through its stops, t in [0, 1).
function cyclic(stops: RGB[], t: number): RGB {
  const x = (((t % 1) + 1) % 1) * stops.length;
  const k = Math.floor(x);
  return mix(stops[k], stops[(k + 1) % stops.length], x - k);
}

export const hue = (h: number, s: number, l: number): RGB => {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [f(0), f(8), f(4)];
};

export type Swatches = {
  escaped: RGB;
  interior: RGB;
  undecided: RGB;
  precision: RGB;
  orbit: string;
  marker: string;
  trap: string;
};

export function swatches(name: PaletteName, dark: boolean): Swatches {
  const interior: RGB =
    name === "ink"
      ? dark
        ? [52, 60, 112]
        : [34, 40, 74]
      : dark
        ? [6, 6, 10]
        : [16, 14, 24];
  return {
    escaped:
      name === "ink" ? (dark ? [16, 18, 28] : [248, 245, 237]) : [40, 90, 170],
    interior,
    undecided: dark ? [104, 104, 116] : [158, 158, 168],
    precision: dark ? [226, 96, 176] : [196, 52, 140],
    orbit: dark ? "#ffb35c" : "#d2541e",
    marker: dark ? "#ffffff" : "#111111",
    trap: dark ? "#9fe3c4" : "#16825d",
  };
}

const bandStops: RGB[] = [
  [8, 22, 74],
  [32, 107, 203],
  [237, 255, 255],
  [255, 170, 0],
  [120, 26, 8],
];

// The color of one computed sample. spacing is the pixel side in plane
// units, so the ink palette can draw the boundary by the distance
// estimate, measured in pixels.
export function sampleColor(
  f: Fields,
  i: number,
  plane: Plane,
  spacing: number,
  name: PaletteName,
  dark: boolean,
  sw: Swatches,
): RGB {
  const cls = f.class[i];
  if (cls === UNDECIDED) return sw.undecided;
  if (cls === PRECISION) return sw.precision;
  if (cls === INTERIOR) {
    const p = f.period[i];
    // The dynamical plane colors a basin by the phase at which its orbit
    // reached the trap; the parameter plane by the cycle's period.
    const k = plane === "dynamical" && p > 1 ? f.iterate[i] % p : p;
    if (k <= 1 && plane === "parameter") return sw.interior;
    const tint = hue((k * 0.381966) % 1, 0.45, dark ? 0.42 : 0.4);
    return mix(sw.interior, tint, plane === "dynamical" ? 0.45 : 0.35);
  }
  if (cls !== ESCAPED) return sw.undecided;
  const nu = f.smooth[i];
  const de = f.distance[i];
  if (name === "bands") {
    const t = Number.isFinite(nu) ? Math.sqrt(Math.max(0, nu + 1)) / 3.2 : 0;
    return cyclic(bandStops, t);
  }
  // Ink: paper far away, faint bands of the smoothed escape, and ink where
  // the distance estimate comes within a few pixels of the set.
  const px = Number.isFinite(de) ? de / spacing : 0;
  const line = 1 / (1 + (px / 0.9) ** 2);
  const glow = Math.exp(-px / 14) * 0.35;
  const band = Number.isFinite(nu) ? 0.5 + 0.5 * Math.cos(nu * 0.9) : 0;
  const paper = sw.escaped;
  const far: RGB = dark ? [26, 34, 62] : [214, 226, 236];
  const ink: RGB = dark ? [250, 236, 200] : [20, 24, 44];
  const base = mix(paper, far, 0.18 * band + glow);
  return mix(base, ink, Math.min(1, line));
}

export const pendingColor = (dark: boolean): RGB =>
  dark ? [30, 30, 36] : [232, 230, 226];

export function rgbCss([r, g, b]: RGB) {
  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
}

// Paints the image from the fields. Samples on the grid of the finest
// complete level (stride `finest`) show their own color; every other pixel
// is interpolated bilinearly from that grid, so a view still refining, or
// one its budget stopped, reads as a uniformly coarser picture rather than
// stripes of exact and stand-in pixels. Only samples on that grid are
// drawn as their own: a partly computed finer level is not shown.
export function paint(
  image: ImageData,
  f: Fields,
  width: number,
  height: number,
  plane: Plane,
  spacing: number,
  name: PaletteName,
  dark: boolean,
  finest: number,
) {
  const sw = swatches(name, dark);
  paintWith(image, f, width, height, finest, pendingColor(dark), (k) =>
    sampleColor(f, k, plane, spacing, name, dark, sw),
  );
}

// paint, with each computed sample's color from `color`: shared with the
// Newton basins (web/newton/palette.ts).
export function paintWith(
  image: ImageData,
  f: Fields,
  width: number,
  height: number,
  finest: number,
  blank: RGB,
  color: (k: number) => RGB,
) {
  const px = image.data;
  const s = Math.max(1, finest);
  // The grid's colors first.
  for (let j = 0; j < height; j += s)
    for (let i = 0; i < width; i += s) {
      const k = j * width + i;
      const rgb = f.class[k] === PENDING ? blank : color(k);
      const o = 4 * k;
      px[o] = rgb[0];
      px[o + 1] = rgb[1];
      px[o + 2] = rgb[2];
      px[o + 3] = 255;
    }
  if (s === 1) return;
  const lastI = Math.floor((width - 1) / s) * s,
    lastJ = Math.floor((height - 1) / s) * s;
  for (let j = 0; j < height; j++) {
    const j0 = j - (j % s),
      j1 = Math.min(j0 + s, lastJ),
      fy = j1 > j0 ? (j - j0) / (j1 - j0) : 0;
    for (let i = 0; i < width; i++) {
      if (i % s === 0 && j % s === 0) continue;
      const i0 = i - (i % s),
        i1 = Math.min(i0 + s, lastI),
        fx = i1 > i0 ? (i - i0) / (i1 - i0) : 0;
      const a = 4 * (j0 * width + i0),
        b = 4 * (j0 * width + i1),
        c = 4 * (j1 * width + i0),
        d = 4 * (j1 * width + i1);
      const o = 4 * (j * width + i);
      for (let ch = 0; ch < 3; ch++) {
        const top = px[a + ch] + (px[b + ch] - px[a + ch]) * fx;
        const bottom = px[c + ch] + (px[d + ch] - px[c + ch]) * fx;
        px[o + ch] = top + (bottom - top) * fy;
      }
      px[o + 3] = 255;
    }
  }
}

// Paints one step's samples: at the coarsest level each over the block it
// stands for (nothing is drawn yet), at finer levels only its own pixel,
// over the interpolation of the level before.
export function paintStep(
  image: ImageData,
  f: Fields,
  index: Int32Array,
  level: number,
  width: number,
  height: number,
  plane: Plane,
  spacing: number,
  name: PaletteName,
  dark: boolean,
) {
  const sw = swatches(name, dark);
  paintStepWith(image, index, level, width, height, (k) =>
    sampleColor(f, k, plane, spacing, name, dark, sw),
  );
}

// paintStep, with each sample's color from `color`.
export function paintStepWith(
  image: ImageData,
  index: Int32Array,
  level: number,
  width: number,
  height: number,
  color: (k: number) => RGB,
) {
  const px = image.data;
  const block = level === 8 ? 8 : 1;
  for (let n = 0; n < index.length; n++) {
    const k = index[n];
    const i = k % width,
      j = (k - i) / width;
    const rgb = color(k);
    for (let y = j; y < Math.min(height, j + block); y++)
      for (let x = i; x < Math.min(width, i + block); x++) {
        const o = 4 * (y * width + x);
        px[o] = rgb[0];
        px[o + 1] = rgb[1];
        px[o + 2] = rgb[2];
        px[o + 3] = 255;
      }
  }
}
