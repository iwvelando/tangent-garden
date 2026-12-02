// The complex loom's key-view flight: both panes' views at each key, each
// pane flown about its own reference framing (pane-flight.ts). It flies over
// the stationary drawing (motion "path") or beside point traversal or map
// motion (camera "path"), all at the loom's one progress. See
// mathematics.md#key-view-flights-over-paired-panes.
import { cameraSource } from "../camera-composition";
import { tiered } from "../help";
import { maxKeys } from "../key-views";
import {
  flies,
  paneCamera,
  paneFlight,
  pairedFlightError,
  type PairedKey,
  type PairedPath,
} from "../pane-flight";
import type { PlotCamera } from "../planar-link";
import type { LoomFraming, LoomStudy } from "./model";

export type LoomPane = "source" | "image";
export const loomPanes: LoomPane[] = ["source", "image"];
export type LoomKeyView = PairedKey<LoomPane>;
export type LoomPath = PairedPath<LoomPane>;
export const defaultLoomPath: LoomPath = { style: "steady", keys: [] };
// A pane's manual zoom range, which its views keep to: the loom's geometry
// is computed once for the study, never again for a closer view.
export const loomZoomRange: [number, number] = [0.1, 100];
export const paneLabel: Record<LoomPane, string> = {
  source: "source plane",
  image: "image plane",
};

// Whether frames take the key-view path's cameras.
export const flown = (s: Pick<LoomStudy, "motion" | "camera">) =>
  cameraSource(s.motion?.mode === "path" ? "path" : "loom", s.camera ?? "") ===
  "path";

// The panes a study's path flies.
export const flownPanes = (path: LoomPath) =>
  loomPanes.filter((pane) => flies(path, pane));

// Why the study's flight cannot play, naming its field, or null.
export function loomPathError(s: LoomStudy) {
  if (!flown(s)) return null;
  const path = s.path ?? defaultLoomPath;
  return pairedFlightError(path, flownPanes(path), loomZoomRange, paneLabel);
}

// Each pane's camera at progress p: the flight's for a pane it flies, the
// manual view for one it holds.
export function loomCameras(
  s: LoomStudy,
  framing: { source: LoomFraming; image: LoomFraming },
  p: number,
): { source: PlotCamera; image: PlotCamera } {
  const path = s.path ?? defaultLoomPath;
  const at = (pane: LoomPane) =>
    flies(path, pane) && path.keys.length >= 2
      ? paneFlight(path, pane, framing[pane], p)
      : s.views[pane];
  return { source: at("source"), image: at("image") };
}

// A key's cameras, for Show.
export const keyCameras = (
  key: LoomKeyView,
  framing: { source: LoomFraming; image: LoomFraming },
) => ({
  source: paneCamera(key.source, framing.source),
  image: paneCamera(key.image, framing.image),
});

export const loomFlightHelp = {
  motion: tiered(
    "Fly both panes through your key views. The drawing and marker stay fixed.",
    "Each leg takes its share of the duration by its leg time. Each pane flies about its own framing, so the two panes zoom independently.",
  ),
  camera: tiered(
    "Hold your views, or fly the panes through your key views as the motion plays.",
    "Both stand at one progress. Stop returns each pane to its manual view.",
  ),
  panes: tiered(
    "Which panes fly. A pane that doesn't fly keeps its manual view.",
    "Every key view records both panes, so you can change this without recording again. Show sets only the panes that fly.",
  ),
  keys: tiered(
    `Up to ${maxKeys} views, each of both panes. To adjust one, show it, move the panes, and set it again.`,
    `Views zoom from ${loomZoomRange[0]}× to ${loomZoomRange[1]}× of each pane's framing, as the panes do by hand. Fit keeps the views where they are in the plane.`,
  ),
};
