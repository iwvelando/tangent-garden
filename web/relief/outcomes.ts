// Where the starts of Newton basins end, in the study's own inks, over a drawing of their
// relief (#790): the tilted view's tint and the top view's.
import { newtonSwatches, rootColor } from "../newton/palette";
import type { OutcomeMap } from "../paths/viewer";
import { markCycle, type BasinReport } from "./basins";
import { markDark, markUnresolved, type LightReport } from "./light";
import { mix } from "../plaque-view";
import type { PlotPalette } from "../palette";

// Where a start ends, in the ink the study draws it in: its root's, or a cycle's or an
// undecided start's own.
export const outcomeInk = (mark: number, dark: boolean) =>
  mark === markCycle
    ? newtonSwatches(dark).cycle
    : mark
      ? rootColor(mark, dark)
      : newtonSwatches(dark).undecided;

// The outcomes over the plaque, for a drawing to tint its surface with.
export function outcomeMap(r: BasinReport, dark: boolean): OutcomeMap {
  const { side, step, off } = r.map;
  const texels = new Uint8Array(4 * side * side);
  const inks = Array.from({ length: 256 }, (_, m) => outcomeInk(m, dark));
  r.marks!.forEach((m, k) => {
    texels.set(inks[m], 4 * k);
    texels[4 * k + 3] = 255;
  });
  return { texels, side, step, off };
}

const rgb = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

// Where a receiver's light is dark or unresolved, over a surface whose own ink tells its
// height (#791). The lit places keep that ink.
export const darkInk = (p: PlotPalette) => mix(p.incident, p.bg, 0.5);
export const unresolvedInk = (p: PlotPalette) => p.probeTangent;
export function lightMap(r: LightReport, p: PlotPalette): OutcomeMap {
  const { side, step, off } = r.map;
  const texels = new Uint8Array(4 * side * side);
  const dark = rgb(darkInk(p)),
    unresolved = rgb(unresolvedInk(p));
  r.marks!.forEach((m, k) => {
    const ink =
      m === markDark ? dark : m === markUnresolved ? unresolved : undefined;
    if (!ink) return;
    texels.set(ink, 4 * k);
    texels[4 * k + 3] = 255;
  });
  return { texels, side, step, off };
}

// Lays the outcomes over a top view, in millimeters through X and Y.
export function tintPlaque(
  g: CanvasRenderingContext2D,
  X: (x: number) => number,
  Y: (y: number) => number,
  k: number,
  { texels, side, step, off }: OutcomeMap,
  radius: number,
) {
  const c = document.createElement("canvas");
  c.width = c.height = side;
  // Rows run up the plaque, and down an image.
  const image = new ImageData(side, side);
  for (let j = 0; j < side; j++)
    image.data.set(
      texels.subarray(4 * side * j, 4 * side * (j + 1)),
      4 * side * (side - 1 - j),
    );
  c.getContext("2d")!.putImageData(image, 0, 0);
  const half = (side * step) / 2;
  g.save();
  g.beginPath();
  g.arc(X(0), Y(0), radius * k, 0, 2 * Math.PI);
  g.clip();
  g.globalAlpha = 0.55;
  g.imageSmoothingEnabled = false;
  g.drawImage(
    c,
    X(off[0] - half),
    Y(off[1] + half),
    2 * half * k,
    2 * half * k,
  );
  g.restore();
}
