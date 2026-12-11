// The Mandelbrot and Julia planes' key-view flight: each key holds both
// planes' cameras, {x, y, span} as the study keeps them, and each plane
// flies its own keys as a planar camera path with zoom 1/span against a
// unit frame (pane-flight.ts, planar-path.ts). It flies over a still c
// (motion "path") or beside c's segment (camera "path"), at the motion's one
// progress. Every frame is evaluated afresh at its camera, so the only bound
// on a view's depth is the precision floor, which a frame is held at for the
// size it is drawn. See mathematics.md#key-view-flights-over-the-mandelbrot-and-julia-planes.
import { cameraSource } from "../camera-composition";
import { tiered } from "../help";
import {
  keysError,
  locate,
  maxKeys,
  easingError,
  type PathError,
} from "../key-views";
import { flies, type PairedKey, type PairedPath } from "../pane-flight";
import { planarPathView } from "../planar-path";
import { readout } from "../number-format";
import type { Plane } from "./model";
import { precisionFloor } from "./render";
import { escapeLimits, type EscapeCamera, type EscapeStudy } from "./study";

export type EscapeKey = PairedKey<Plane, EscapeCamera>;
export type EscapePath = PairedPath<Plane, EscapeCamera>;
export const escapePlanes: Plane[] = ["parameter", "dynamical"];
export const defaultEscapePath: EscapePath = { style: "steady", keys: [] };
export const planeLabel: Record<Plane, string> = {
  parameter: "Mandelbrot plane",
  dynamical: "Julia plane",
};

// Whether frames take the key-view path's cameras, and whether c moves.
export const flightOn = (s: Pick<EscapeStudy, "motion" | "camera">) =>
  cameraSource(s.motion.mode ?? "c", s.camera ?? "") === "path";
export const cMoves = (s: Pick<EscapeStudy, "motion">) =>
  s.motion.mode !== "path";

// The planes a study's flight flies; none without a flight.
export const flownPlanes = (s: EscapeStudy): Plane[] =>
  flightOn(s)
    ? escapePlanes.filter((plane) => flies(s.path ?? defaultEscapePath, plane))
    : [];

// The planes whose picture changes over the motion: a flown plane, and the
// Julia plane while c moves.
export const movingPlanes = (s: EscapeStudy): Plane[] =>
  escapePlanes.filter(
    (plane) =>
      flownPlanes(s).includes(plane) || (plane === "dynamical" && cMoves(s)),
  );

const within = (v: EscapeCamera | undefined) =>
  !!v &&
  [v.x, v.y, v.span].every(Number.isFinite) &&
  Math.abs(v.x) <= escapeLimits.center &&
  Math.abs(v.y) <= escapeLimits.center &&
  v.span > 0 &&
  v.span <= escapeLimits.span;

// Why the study's flight cannot play, naming its field, or null: each plane
// it flies holds a camera within the study's camera limits at every view.
export function escapeFlightError(s: EscapeStudy): PathError | null {
  if (!flightOn(s)) return null;
  const path = s.path ?? defaultEscapePath;
  const easing = easingError(path);
  if (easing) return easing;
  const planes = flownPlanes(s);
  return keysError(path.keys, (key, name) => {
    for (const plane of planes)
      if (!within(key[plane]))
        return {
          field: name,
          message: `is outside the ${planeLabel[plane]}'s limits.`,
        };
    return null;
  });
}

// A plane's camera at progress p ∈ [0, 1]: at a view's time, that view's
// own camera; between, log span follows the path's style and the framed
// point moves linearly in 1/span, so the place a leg ends on comes straight
// to the middle.
export function flightCamera(
  path: EscapePath,
  plane: Plane,
  p: number,
): EscapeCamera {
  const keys = path.keys;
  if (keys.length < 2) return keys[0][plane];
  const { i, f, end } = locate(path, p);
  if (end) return keys[keys.length - 1][plane];
  if (f === 0) return keys[i][plane];
  const view = planarPathView(
    {
      style: path.style,
      ...(path.ease !== undefined && { ease: path.ease }),
      ...(path.easingFactor !== undefined && {
        easingFactor: path.easingFactor,
      }),
      keys: keys.map((key) => ({
        name: key.name,
        ...(key.leg !== undefined && { leg: key.leg }),
        x: key[plane].x,
        y: key[plane].y,
        zoom: 1 / key[plane].span,
      })),
    },
    { cx: 0, cy: 0, scale: 1, span: 1 },
    p,
  );
  return { x: view.cx, y: view.cy, span: view.span };
}

// Each plane's camera at progress p: the flight's for a plane it flies, the
// manual camera for one it holds.
export function shownCameras(
  s: EscapeStudy,
  p: number,
): Record<Plane, EscapeCamera> {
  const flown = flownPlanes(s);
  const path = s.path ?? defaultEscapePath;
  const at = (plane: Plane) =>
    flown.includes(plane) && path.keys.length >= 2
      ? flightCamera(path, plane, p)
      : s[plane];
  return { parameter: at("parameter"), dynamical: at("dynamical") };
}

// A camera held within the admitted centers and spans, and above the
// precision floor for its pixels; held says the floor raised it. A camera
// already within them comes back as it was.
export function holdCamera(
  cam: EscapeCamera,
  size: { width: number; height: number } | undefined,
): { camera: EscapeCamera; held: boolean } {
  const L = escapeLimits;
  const x = Math.max(-L.center, Math.min(L.center, cam.x));
  const y = Math.max(-L.center, Math.min(L.center, cam.y));
  let span = Math.min(L.span, cam.span);
  let held = false;
  if (size) {
    // Raising the span can carry the view's magnitude into the next binade,
    // whose floor is twice as far: check again at the raised span.
    for (let k = 0; k < 3; k++) {
      const floor = precisionFloor({ x, y }, span, size.width, size.height);
      const least = floor * size.width * (1 + 1e-9);
      if (span >= least) break;
      span = least;
      held = true;
    }
  }
  return {
    camera:
      x === cam.x && y === cam.y && span === cam.span ? cam : { x, y, span },
    held,
  };
}

// A view's camera in words, for a key's hint.
export const describeCamera = (v: EscapeCamera) =>
  `span ${readout(v.span)}, centered at (${readout(v.x)}, ${readout(v.y)})`;

export const escapeFlightHelp = {
  motion: tiered(
    "Move c along its segment, or fly the planes through your key views with c held.",
    "Each leg takes its share of the duration by its leg time. Every frame is computed afresh at its own view, down to float64's precision floor.",
  ),
  camera: tiered(
    "Hold the planes' views, or fly them through your key views as c moves.",
    "Both stand at one progress. Stop returns each plane to its manual view.",
  ),
  panes: tiered(
    "Which planes fly. A plane that doesn't fly keeps its manual view.",
    "Every key view records both planes, so you can change this without recording again. Show sets only the planes that fly.",
  ),
  keys: tiered(
    `Up to ${maxKeys} views, each of both planes. To adjust one, show it, move the planes, and set it again.`,
    "A view is a center and a span within each plane's limits. A frame deeper than float64 resolves at its size holds at the precision floor, and the quality line says so.",
  ),
  moviePlane: tiered(
    "Which plane the movie films.",
    "The Julia plane moves with c or the flight; the Mandelbrot plane only when the flight flies it.",
  ),
};
