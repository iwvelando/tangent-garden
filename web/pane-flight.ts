// A camera flown through key views over paired 2D panes, each framed on its
// own: the complex loom's source and image planes, Draw a loop's outline and
// preview. A key view holds every pane's view; a path flies every pane or
// just one, and the others hold their manual views. Each pane is flown about
// its own frame as a 2D camera path is (planar-path.ts), so panes framed at
// different scales still pass their views together. This is the pane-camera
// adapter later consumers reuse: it knows a pane's frame and a camera offset
// from it, never the page's scroll, an atlas tile or the browser's zoom. See
// mathematics.md#key-view-flights-over-paired-panes.
import {
  easingError,
  keysError,
  type KeyBase,
  type PathError,
  type PathStyle,
} from "./key-views";
import { planarPathView, type PlanarPath } from "./planar-path";

// A pane's view: the point of its plane at the pane's middle, and its zoom
// relative to the pane's frame.
export type PaneKey = { x: number; y: number; zoom: number };
// A key holds every pane's view: by default a PaneKey; a consumer whose
// panes keep their cameras otherwise (the Mandelbrot and Julia planes' spans)
// keeps them as its own view type.
export type PairedKey<P extends string, V = PaneKey> = KeyBase & {
  [pane in P]: V;
};
export type PairedPath<P extends string, V = PaneKey> = {
  style: PathStyle;
  keys: PairedKey<P, V>[];
  ease?: boolean;
  easingFactor?: number;
  // The one pane that flies; absent, every pane does.
  panes?: P;
};
// The frame a pane's camera is offset from: the plane point at the page's
// middle and the page units per unit of the plane.
export type PaneFrame = { cx: number; cy: number; scale: number };
// A pane's camera, offset from its frame in page units, as the loom's
// panes, Plot and Draw a loop's panes keep it.
export type PaneOffset = { x: number; y: number; zoom: number };

export const flies = <P extends string>(path: { panes?: P }, pane: P) =>
  path.panes === undefined || path.panes === pane;

export function paneKey(camera: PaneOffset, frame: PaneFrame): PaneKey {
  const s = frame.scale * camera.zoom;
  return {
    x: frame.cx - camera.x / s,
    y: frame.cy + camera.y / s,
    zoom: camera.zoom,
  };
}
export function paneCamera(key: PaneKey, frame: PaneFrame): PaneOffset {
  const s = frame.scale * key.zoom;
  return {
    x: -(key.x - frame.cx) * s,
    y: (key.y - frame.cy) * s,
    zoom: key.zoom,
  };
}

// One pane's keys as a 2D camera path.
const panePath = <P extends string>(
  path: PairedPath<P>,
  pane: P,
): PlanarPath => ({
  style: path.style,
  ...(path.ease !== undefined && { ease: path.ease }),
  ...(path.easingFactor !== undefined && { easingFactor: path.easingFactor }),
  keys: path.keys.map((key) => ({
    name: key.name,
    ...(key.leg !== undefined && { leg: key.leg }),
    ...key[pane],
  })),
});
// The pane's camera at progress p ∈ [0, 1]: exactly a key's at its time.
// Zoom is sampled against a unit frame, so a key's zoom comes back as it
// was stored, and only then is placed in the pane's own frame.
export function paneFlight<P extends string>(
  path: PairedPath<P>,
  pane: P,
  frame: PaneFrame,
  p: number,
): PaneOffset {
  const view = planarPathView(
    panePath(path, pane),
    { cx: 0, cy: 0, scale: 1, span: 1 },
    p,
  );
  return paneCamera({ x: view.cx, y: view.cy, zoom: view.scale }, frame);
}

// A pane's new frame keeps every recorded view where it was in the plane,
// drawn at the same page scale.
export function refitKeys<P extends string, K extends PairedKey<P>>(
  keys: K[],
  pane: P,
  from: PaneFrame,
  to: PaneFrame,
): K[] {
  const ratio = from.scale / to.scale;
  return keys.map((key) => ({
    ...key,
    [pane]: { ...key[pane], zoom: key[pane].zoom * ratio },
  }));
}

// Why a path cannot fly, naming the field, or null: each pane it flies must
// hold a finite view within that pane's zoom range.
export function pairedFlightError<P extends string>(
  path: PairedPath<P>,
  panes: P[],
  [least, most]: [number, number],
  label: Record<P, string>,
): PathError | null {
  const easing = easingError(path);
  if (easing) return easing;
  return keysError(path.keys, (key, name) => {
    for (const pane of panes) {
      const v = key[pane];
      if (!v || ![v.x, v.y, v.zoom].every(Number.isFinite) || v.zoom < least)
        return {
          field: name,
          message: `is outside the ${label[pane]}'s limits.`,
        };
      if (v.zoom > most)
        return {
          field: name,
          message: `zooms the ${label[pane]} past ${most}×, its limit.`,
        };
    }
    return null;
  });
}
