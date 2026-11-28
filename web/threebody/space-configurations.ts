// Three bodies in space: one descriptor per case of the Go spatial corpus
// (engine/threebody/spatial_corpus.go), which owns the masses, initial
// states, sources and the separate periodicity, stability and
// observed-evidence statements. Here each case has its short explanation
// and the playback, presentation and camera it opens with. Components read
// these and never branch on a configuration's name.
export const spaceNames = [
  "inclined-triple",
  "twisted-eight",
  "spatial-pythagorean",
  "figure-eight-in-plane",
] as const;
export type SpaceName = (typeof spaceNames)[number];

// The frame a history is drawn in, fixed per history: the whole history;
// the close dance, the moments every body is near the center of mass; or
// the frame that follows the center of mass of bodies 1 and 2, fitted to
// them, which body 3 may leave.
export type SpaceFraming = "whole" | "close" | "pair";
// The camera while a motion plays, pauses or is sought: the manual camera
// held, or turning once about the vertical axis from it over the motion.
export type SpaceCameraMode = "hold" | "orbit";
// The 3D notebook's manual turntable (web/spatial/scene.ts): yaw about the
// vertical y axis, pitch toward it, zoom, and pan in units of the frame.
export type SpaceView = {
  yaw: number;
  pitch: number;
  zoom: number;
  panX: number;
  panY: number;
};
type Defaults = {
  speed: number;
  trail: "whole" | "window";
  window: number;
  ghost: boolean;
  triangle: boolean;
  plane: boolean;
  framing: SpaceFraming;
  camera: SpaceCameraMode;
  view: SpaceView;
};
const turned = (yaw: number, pitch: number, zoom = 1): SpaceView => ({
  yaw,
  pitch,
  zoom,
  panX: 0,
  panY: 0,
});

export const spaceConfigurations: Record<
  SpaceName,
  { explanation: string; defaults: Defaults }
> = {
  // The pair frame zoomed out, so body 3's orbit crosses the drawing while
  // the pair's tipping orbit stays readable.
  "inclined-triple": {
    explanation:
      "A tight pair circles while a third body orbits it on a plane tilted by 60°. The third body's pull slowly tips the pair's orbit and stretches it: its eccentricity grows as the tilt falls, then both come back.",
    defaults: {
      speed: 4,
      trail: "window",
      window: 12,
      ghost: true,
      triangle: false,
      plane: true,
      framing: "pair",
      camera: "hold",
      view: turned(1.3, 1, 0.55),
    },
  },
  "twisted-eight": {
    explanation:
      "The figure-eight with bodies 1 and 2 nudged out of its plane in opposite directions. The eight keeps its shape while its plane tips over: planar stability says nothing about a twist.",
    defaults: {
      speed: 3,
      trail: "window",
      window: 4,
      ghost: true,
      triangle: false,
      plane: false,
      framing: "whole",
      camera: "hold",
      view: turned(2.1, 0.9, 1.5),
    },
  },
  // The close dance keeps the encounters in view as bodies leave.
  "spatial-pythagorean": {
    explanation:
      "Burrau's 3 : 4 : 5 problem with the lightest body given a small upward speed. The close passes now happen in space, and after about t = 36 the positions are one possible history, not a reproducible one.",
    defaults: {
      speed: 2,
      trail: "whole",
      window: 3,
      ghost: true,
      triangle: false,
      plane: true,
      framing: "close",
      camera: "orbit",
      view: turned(0.5, 0.35),
    },
  },
  "figure-eight-in-plane": {
    explanation:
      "The planar figure-eight placed at z = 0. It is the planar study's history bit for bit and never leaves its plane: turn it to see it edge on.",
    defaults: {
      speed: 2,
      trail: "window",
      window: 3,
      ghost: true,
      triangle: false,
      plane: true,
      framing: "whole",
      camera: "hold",
      view: turned(0.5, 0.35, 1.3),
    },
  },
};
