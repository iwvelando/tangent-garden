// Three bodies in space: one descriptor per case of the Go spatial corpus
// (engine/threebody/spatial_corpus.go), which owns the masses, initial
// states, sources and the separate periodicity, stability and
// observed-evidence statements. Here each case has its short explanation,
// the playback, presentation and camera it opens with, and the print Make
// physical opens with (web/threebody/print.ts), with a note when bodies'
// traces coincide. Components read these and never branch on a
// configuration's name.
import type { PrintDefaults } from "./print";
export const spaceNames = [
  "inclined-triple",
  "twisted-eight",
  "spatial-pythagorean",
  "woven-shell",
  "polar-shell",
  "earth-moon-sun",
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
  weight?: "fine";
  opens?: "end";
};
export const turned = (yaw: number, pitch: number, zoom = 1): SpaceView => ({
  yaw,
  pitch,
  zoom,
  panX: 0,
  panY: 0,
});

export const spaceConfigurations: Record<
  SpaceName,
  {
    explanation: string;
    defaults: Defaults;
    print: PrintDefaults;
    coincident?: string;
  }
> = {
  // The pair frame zoomed out, so body 3's orbit crosses the drawing while
  // the pair's tipping orbit stays readable.
  "inclined-triple": {
    explanation:
      "A tight pair circles while a third body orbits it on a plane tilted by 60°. The third body's pull slowly tips the pair's orbit and stretches it: its eccentricity grows as the tilt falls, then both come back.",
    // The pair's first two and a half orbits and half the third body's:
    // three separate open pieces that validate.
    print: { start: 0, end: 7, size: 150, diameter: 2, base: false },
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
    // The three bodies nearly share one path, so the print opens on body 1's
    // eight after its plane has tipped, wide enough to clear its double point.
    print: {
      start: 60,
      end: 71,
      size: 200,
      diameter: 2,
      base: false,
      omit: ["body/2", "body/3"],
    },
    coincident:
      "The three bodies follow nearly the same eight, so printed together their tubes overlap: the print opens with one period of body 1, from t = 60, once the plane has tipped.",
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
    // Up to the history's 10⁻⁶ horizon. The close passes coil tighter than
    // a printable tube, and the checks say so.
    print: { start: 0, end: 21.6, size: 150, diameter: 2, base: false },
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
  // Long histories, drawn fine, opening where they end: their artwork is
  // the whole path. The pair's two bodies share a path, so a print keeps
  // the light body's, whose turns never quite meet.
  "woven-shell": {
    explanation:
      "A light body circles a close pair on a steeply tilted orbit. The pair's pull turns the orbit's plane about its axis, so the path never repeats: over 600 time units it weaves a shell.",
    print: {
      start: 0,
      end: 8,
      size: 150,
      diameter: 2,
      base: false,
      omit: ["body/1", "body/2"],
    },
    coincident:
      "Bodies 1 and 2 circle on nearly one path, so printed together their tubes overlap: the print opens with one orbit of body 3.",
    defaults: {
      speed: 15,
      trail: "whole",
      window: 12,
      ghost: true,
      triangle: false,
      plane: false,
      framing: "whole",
      camera: "hold",
      view: turned(0.25, 0.6, 1.9),
      weight: "fine",
      opens: "end",
    },
  },
  "polar-shell": {
    explanation:
      "A light body crosses over the poles of a close pair on stretched orbits. The tilt sways and the plane turns by itself, weaving a globe over 900 time units.",
    print: {
      start: 0,
      end: 9,
      size: 150,
      diameter: 2,
      base: false,
      omit: ["body/1", "body/2"],
    },
    coincident:
      "Bodies 1 and 2 pass over the same ground again and again, so their tubes overlap: the print opens with one orbit of body 3.",
    defaults: {
      speed: 20,
      trail: "whole",
      window: 12,
      ghost: true,
      triangle: false,
      plane: false,
      framing: "whole",
      camera: "hold",
      view: turned(0.2, 0.25, 1.9),
      weight: "fine",
      opens: "end",
    },
  },
  // The Moon about the Earth, the frame moving with them. The trail is the
  // nine years its ellipse takes to turn, seen nearly along its plane.
  "earth-moon-sun": {
    explanation:
      "The Earth (body 1), the Moon (2) and the Sun (3) at their real masses and distances, for 38 years. The frame moves with the Earth and the Moon: the Sun's pull turns the Moon's ellipse forward and tips its orbit's plane backward.",
    print: {
      start: 0,
      end: 6,
      size: 150,
      diameter: 2,
      base: false,
      omit: ["body/2", "body/3"],
    },
    coincident:
      "Beside their path around the Sun, the Moon stays within a tube's width of the Earth: the print opens with the Earth's year alone.",
    defaults: {
      speed: 2,
      trail: "window",
      window: 56,
      ghost: false,
      triangle: false,
      plane: false,
      framing: "pair",
      camera: "hold",
      view: turned(0.3, 1.3, 1.9),
      weight: "fine",
      opens: "end",
    },
  },
  "figure-eight-in-plane": {
    explanation:
      "The planar figure-eight placed at z = 0. It is the planar study's history bit for bit and never leaves its plane: turn it to see it edge on.",
    print: { start: 0, end: 10.96, size: 150, diameter: 2, base: false },
    coincident:
      "The three bodies trace one curve, which crosses itself in its plane, so no print of it validates. The 2D study's braid raises this dance along time so its strands part.",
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
