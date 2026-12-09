// Colors for the Newton-basin fields. A palette only reads the numerical
// fields; changing it never changes a classification. Each root keeps one
// color by its ID, whatever else changes, so a basin is recognizable as
// its root moves.
import {
  hue,
  mix,
  paintWith,
  paintStepWith,
  pendingColor,
  type RGB,
} from "../escape/palette";
import type { Fields } from "../escape/render";
import { CONVERGED, CRITICAL, CYCLE, PRECISION, UNDECIDED } from "./model";

export type NewtonPalette = "shaded" | "bands";

// The roots' colors by ID, 1 to 8: hues spaced so that any few of them
// stay apart, clear of the gray and magenta that mark unresolved samples.
const rootHues: RGB[] = [
  [214, 69, 65],
  [52, 116, 186],
  [236, 186, 52],
  [76, 160, 92],
  [150, 98, 182],
  [238, 132, 46],
  [64, 176, 178],
  [150, 110, 82],
];
export function rootColor(id: number, dark: boolean): RGB {
  const c = rootHues[(id - 1 + rootHues.length) % rootHues.length];
  return dark ? mix(c, [255, 255, 255], 0.08) : c;
}

export type NewtonSwatches = {
  // Where basins darken toward their boundaries.
  shadow: RGB;
  cycle: RGB;
  undecided: RGB;
  precision: RGB;
  critical: RGB;
  marker: string;
  // The light around a root's handle.
  halo: string;
  orbit: string;
  disk: string;
};

export function newtonSwatches(dark: boolean): NewtonSwatches {
  return {
    shadow: dark ? [8, 8, 14] : [22, 20, 32],
    cycle: dark ? [44, 50, 92] : [30, 34, 64],
    undecided: dark ? [104, 104, 116] : [158, 158, 168],
    precision: dark ? [226, 96, 176] : [196, 52, 140],
    critical: dark ? [255, 244, 190] : [255, 236, 150],
    marker: dark ? "#ffffff" : "#111111",
    halo: dark ? "#111111" : "#ffffff",
    orbit: dark ? "#ffffff" : "#111111",
    disk: dark ? "#9fe3c4" : "#16825d",
  };
}

// How far toward the shadow a converged sample is drawn, from its smoothed
// count ν (or its step of certification where ν is absent): near the root
// almost its pure color, darkening toward the basins' boundary, where
// orbits take longest.
const depth = (nu: number) => 1 - 1 / (1 + (nu / 7) ** 1.5);

export function newtonColor(
  f: Fields,
  i: number,
  name: NewtonPalette,
  dark: boolean,
  sw: NewtonSwatches,
): RGB {
  const cls = f.class[i];
  if (cls === CONVERGED) {
    const base = rootColor(f.root![i], dark);
    const nu = Number.isFinite(f.smooth[i]) ? f.smooth[i] : f.iterate[i];
    if (name === "bands") {
      // A light and a dark band for each step it takes.
      const band = 0.5 + 0.5 * Math.cos(2 * Math.PI * nu);
      const lit = mix(base, [255, 255, 255], 0.18 * band);
      return mix(lit, sw.shadow, 0.25 * (1 - band) + 0.55 * depth(nu));
    }
    const d = depth(nu);
    // A sheen near the root, then down toward the shadow.
    return mix(
      mix(base, [255, 255, 255], 0.22 * (1 - d) ** 3),
      sw.shadow,
      0.9 * d,
    );
  }
  if (cls === CYCLE) {
    const p = f.period[i];
    const k = p > 1 ? f.iterate[i] % p : 0;
    // Tinted by the phase at which the orbit reached the trap, darkening
    // with the steps it took, as a basin does.
    const tinted = mix(sw.cycle, hue((k * 0.381966) % 1, 0.45, 0.42), 0.3);
    return mix(tinted, sw.shadow, 0.6 * depth(f.iterate[i]));
  }
  if (cls === UNDECIDED) return sw.undecided;
  if (cls === PRECISION) return sw.precision;
  if (cls === CRITICAL) return sw.critical;
  return sw.undecided;
}

// Paints the image from the fields, as the escape-time panes are painted:
// the finest complete level's samples, with the pixels between
// interpolated.
export function paintNewton(
  image: ImageData,
  f: Fields,
  width: number,
  height: number,
  name: NewtonPalette,
  dark: boolean,
  finest: number,
) {
  const sw = newtonSwatches(dark);
  paintWith(image, f, width, height, finest, pendingColor(dark), (k) =>
    newtonColor(f, k, name, dark, sw),
  );
}

export function paintNewtonStep(
  image: ImageData,
  f: Fields,
  index: Int32Array,
  level: number,
  width: number,
  height: number,
  name: NewtonPalette,
  dark: boolean,
) {
  const sw = newtonSwatches(dark);
  paintStepWith(image, index, level, width, height, (k) =>
    newtonColor(f, k, name, dark, sw),
  );
}
