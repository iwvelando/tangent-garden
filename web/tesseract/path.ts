// A 4D study's camera path: each pane's turntable camera flown through key
// views, with the object's own motion or over the study held as drawn
// (mathematics.md#4d-key-view-flights). The list of views, the legs' times
// and the easing are shared with the other notebooks (../key-views.ts); this
// module says what a 4D key view is and how a pane's camera moves between
// two of them.
//
// A pane's camera (Plot.tsx) turns the projected scene about the origin by
// yaw and pitch, scales it by 310·zoom/r, where r is the result's framing
// radius, and pans it in page units. It never rolls and its pitch stays
// within ±1.5 rad, so yaw and pitch describe every orientation it can take
// without a singularity and are interpolated directly, as the 3D notebook's
// are. Everything is measured in units of r, so a frame whose radius
// changes keeps its views. A flat pane (a coordinate diagram) has fixed
// axes and flies only its pan and zoom.
import { tiered } from "../help";
import {
  easingError,
  hermite,
  keysError,
  legHelp,
  locate,
  maxKeys,
  moveKeys,
  removeKeys,
  slopes,
  type KeyBase,
  type PathError,
  type PathStyle,
} from "../key-views";
import { objects } from "./objects";
import { maxTurns, pitchLimit, zoomLimits } from "./phrase";
import type { Config, View } from "./types";

export { keyLabel, pathLeg, pathStyles, type PathStyle } from "../key-views";

// A key view: the drawing's own camera, the whole turns added to the leg
// arriving at it (every 3D pane turns them), and in paired views the second
// pane's camera.
export type TesseractKeyView = KeyBase &
  View & {
    turns: number;
    companion?: View;
  };
export type TesseractPath = {
  style: PathStyle;
  ease?: boolean;
  easingFactor?: number;
  keys: TesseractKeyView[];
};
export const defaultTesseractPath: TesseractPath = {
  style: "steady",
  keys: [],
};
// The first view has no leg before it, so neither turns nor leg time.
export const asFirst = ({ leg: _, ...key }: TesseractKeyView) => ({
  ...key,
  turns: 0,
});
export const moveKey = (path: TesseractPath, k: number, to: number) => {
  const keys = moveKeys(path.keys, k, to, asFirst);
  return keys === path.keys ? path : { ...path, keys };
};
export const removeKey = (path: TesseractPath, k: number) => ({
  ...path,
  keys: removeKeys(path.keys, k, asFirst),
});

const plain = ({ yaw, pitch, zoom, panX, panY }: View): View => ({
  yaw,
  pitch,
  zoom,
  panX,
  panY,
});
// Whether the study shows a second pane, and whether a pane is flat.
const paired = (c: Config) =>
  c.mode === "paired" && !!objects[c.object].pairedModes;
export function paneFlat(c: Config, pane: "view" | "diagram"): boolean {
  const d = objects[c.object];
  const mode = paired(c) ? d.pairedModes![pane === "view" ? 0 : 1] : c.mode;
  return !!d.flat?.({ ...c, mode });
}
// The drawing's views as a key view: in paired views both panes.
export function keyFromDrawing(
  c: Config,
  view: View,
  diagramView: View,
): TesseractKeyView {
  return {
    name: "",
    turns: 0,
    ...plain(view),
    ...(paired(c) && { companion: plain(diagramView) }),
  };
}

const outside = (v: View) =>
  ![v.yaw, v.pitch, v.zoom, v.panX, v.panY].every(Number.isFinite) ||
  Math.abs(v.pitch) > pitchLimit ||
  v.zoom < zoomLimits[0] ||
  v.zoom > zoomLimits[1];
// Why a path cannot fly, naming the field, or null. The field and the
// message read as one sentence.
export function tesseractPathError(path: TesseractPath): PathError | null {
  const easing = easingError(path);
  if (easing) return easing;
  return keysError(path.keys, (key, name, k) => {
    if (outside(key))
      return {
        field: name,
        message: "is outside the drawing's orbit and zoom limits.",
      };
    if (key.companion && outside(key.companion))
      return {
        field: name,
        message:
          "has a second camera outside the drawing's orbit and zoom limits.",
      };
    if (k === 0 && key.turns !== 0)
      return {
        field: `${name} turns`,
        message: "must be 0: the first view has no leg before it.",
      };
    if (!Number.isInteger(key.turns) || Math.abs(key.turns) > maxTurns)
      return {
        field: `${name} turns`,
        message: `must be a whole number from −${maxTurns} to ${maxTurns}.`,
      };
    return null;
  });
}

// The page's right and up directions in the scene, as Drawing.tsx's
// projector turns it; a flat pane's are the diagram's own axes.
function basis(yaw: number, pitch: number, flat: boolean) {
  if (flat)
    return {
      right: [1, 0, 0],
      up: [0, 1, 0],
    };
  const c = Math.cos(yaw),
    s = Math.sin(yaw),
    a = Math.cos(pitch),
    b = Math.sin(pitch);
  return { right: [c, 0, s], up: [b * s, a, -b * c] };
}
// The projection's scale at 1× for a radius of 1 (Drawing.tsx).
const scale = 310;
// The point a view draws in the middle of the page, in units of the framing
// radius, on the plane through the origin facing the camera.
function framed(v: View, flat: boolean) {
  const { right, up } = basis(v.yaw, v.pitch, flat),
    x = -v.panX / (scale * v.zoom),
    y = v.panY / (scale * v.zoom);
  return right.map((r, i) => x * r + y * up[i]);
}

// One pane's camera at progress p ∈ [0, 1], each leg taking its share of
// the duration by its time. At a view it is that view exactly. Between
// views, yaw (unwrapped along the path: each leg the shorter way, a half
// turn the negative way, plus its whole turns), pitch and log zoom follow
// the path's style, and the framed point moves linearly in 1/zoom (or in
// time on a leg that keeps its zoom), so a point zoomed toward comes
// straight to the middle of the page. A cyclic path (a loop's, whose last
// view is its first) passes its seam smoothly. pane "diagram" reads each
// key's second pane.
export function paneFlight(
  path: TesseractPath,
  p: number,
  pane: "view" | "diagram",
  cyclic: boolean,
  flat = false,
): View {
  const views = path.keys.map((k) =>
    plain(pane === "view" ? k : (k.companion ?? k)),
  );
  const n = views.length;
  if (n < 2) return views[0];
  const { h, i, f, end } = locate(path, p);
  if (end) return views[n - 1];
  if (f === 0) return views[i];
  const yaw = [views[0].yaw];
  for (let k = 1; k < n; k++) {
    const d = views[k].yaw - yaw[k - 1];
    const wrapped = d - 2 * Math.PI * Math.round(d / (2 * Math.PI));
    yaw.push(yaw[k - 1] + wrapped + 2 * Math.PI * path.keys[k].turns);
  }
  const pitch = views.map((v) => v.pitch),
    lz = views.map((v) => Math.log(v.zoom));
  const along = (y: number[]) =>
    path.style === "smooth"
      ? hermite(y, slopes(y, h, cyclic), h[i], i, f)
      : y[i] + (y[i + 1] - y[i]) * f;
  const v = { yaw: along(yaw), pitch: along(pitch), lz: along(lz) };
  const a = framed(views[i], flat),
    b = framed(views[i + 1], flat);
  const span = lz[i + 1] - lz[i];
  const sigma =
    span === 0 ? f : Math.expm1(-(v.lz - lz[i])) / Math.expm1(-span);
  const t = a.map((x, c) => x + (b[c] - x) * sigma);
  // Pan so that the framed point is in the middle of the page.
  const zoom = Math.exp(v.lz),
    { right, up } = basis(v.yaw, v.pitch, flat),
    dot = (r: number[]) => r[0] * t[0] + r[1] * t[1] + r[2] * t[2];
  return {
    yaw: v.yaw,
    pitch: v.pitch,
    zoom,
    panX: -scale * zoom * dot(right),
    panY: scale * zoom * dot(up),
  };
}

// Both panes' cameras at progress p. The second pane flies only in paired
// views, and only when every key holds it; otherwise it keeps its manual
// view, held.diagramView.
export function flightViews(
  path: TesseractPath,
  c: Config,
  p: number,
  cyclic: boolean,
  held: { view: View; diagramView: View },
): { view: View; diagramView: View } {
  return {
    view: paneFlight(path, p, "view", cyclic, paneFlat(c, "view")),
    diagramView:
      paired(c) && path.keys.every((k) => k.companion)
        ? paneFlight(path, p, "diagram", cyclic, paneFlat(c, "diagram"))
        : held.diagramView,
  };
}

// Added to Smooth's help in a loop.
export const smoothLoopHelp =
  "In a loop it also passes without stopping through the view where it ends and starts again.";
export const flightHelp = {
  mode: tiered(
    "Fly the camera through your key views in order. The study stays as drawn.",
    "Each leg takes its share of the duration by its leg time and turns the shorter way around unless you add turns. While a leg zooms, the framed place comes straight to the middle. In paired views each view holds both panes.",
  ),
  camera: tiered(
    "Flies the camera through your key views in order while the object moves.",
    "The views and the motion stand at the same progress, so Pace and Repeat time both. Each leg turns the shorter way around unless you add turns. In paired views each view holds both panes.",
  ),
  hold: "Keeps your current orbit, pan, and zoom throughout, including export.",
  steady:
    "Each leg turns, tilts and zooms at a steady rate, changing course only at a view.",
  smooth: tiered(
    "The camera passes through each view without stopping, blending its turning, tilting and zoom.",
    "It never goes beyond the two views of a leg, so it rests at a view that is a turning point. With two views it is Steady.",
  ),
  turns: tiered(
    `Whole turns added to the shorter way, from −${maxTurns} to ${maxTurns}.`,
    "Turns are counted from the previous view, in every 3D pane; positive turns go the way Rotate view does. A flat diagram never turns. Exactly half a turn goes the negative way unless a turn is added.",
  ),
  leg: legHelp,
  keys: tiered(
    `Up to ${maxKeys} views. Add the drawing's view; to adjust one, show it, change the drawing, and set it again.`,
    "In paired views a view holds both panes; one added before pairing leaves the other pane as you left it. Views zoom from 0.2× to 8×, and a flat diagram flies only its pan and zoom.",
  ),
};
