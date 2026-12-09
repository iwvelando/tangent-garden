// Three bodies in space as a study: the configuration, its initial state
// and duration once edited, and how it is played and drawn. The history is
// engine/threebody's SpatialPrepared (spatial.ts), sampled at the planar
// study's fixed physical times; its limits are the planar study's, measured
// in space.
import { tiered } from "../help";
import type { LineWeight } from "../line-weight";
import { pitchLimit } from "../named-views";
import { readout } from "../number-format";
import {
  spaceConfigurations,
  turned,
  type SpaceCameraMode,
  type SpaceFraming,
  type SpaceName,
  type SpaceView,
} from "./space-configurations";
import { threeBodyLimits, threeBodySamples, type Trail } from "./model";
import type { HistoryPhysical } from "./print";
import type {
  SpatialBodies,
  SpatialBody,
  SpatialCase,
  SpatialRequest,
} from "./spatial";
export type {
  SpaceCameraMode,
  SpaceFraming,
  SpaceName,
  SpaceView,
} from "./space-configurations";

// The study: the configuration it starts from, its initial state once
// edited (absent, the configuration's own) and its duration once edited
// (absent, the configuration's), then playback, presentation and the
// manual camera. Nothing here is ever recentered or renormalized.
export type SpaceStudy = {
  configuration: SpaceName;
  bodies?: SpatialBodies;
  duration?: number;
  // Physical time units per second of playback and of the movie.
  speed: number;
  trail: Trail;
  window: number;
  ghost: boolean;
  triangle: boolean;
  // The history's best-fit plane, faintly.
  plane: boolean;
  framing: SpaceFraming;
  camera: SpaceCameraMode;
  view: SpaceView;
  weight: LineWeight;
  // Opening on the history's last moment, for a path that is the artwork;
  // absent, on its first.
  opens?: "end";
  // Make physical's settings for this history, and whether the workshop
  // is open (web/threebody/print.ts).
  physical?: HistoryPhysical;
};

export const spaceLimits = {
  ...threeBodyLimits,
  // The manual camera's zoom, and the pitch it stops short of overhead at.
  zoom: [0.2, 100] as [number, number],
  pitch: pitchLimit,
} as const;

// A configuration's study: its own playback, presentation and camera, at
// regular weight unless it asks for another.
export function spaceConfigurationStudy(name: SpaceName): SpaceStudy {
  return {
    configuration: name,
    weight: "regular",
    ...structuredClone(spaceConfigurations[name].defaults),
  };
}
export const defaultSpaceStudy = spaceConfigurationStudy("inclined-triple");
// The view a configuration opens at, which Reset view and Home return to.
export const openingView = (name: SpaceName): SpaceView =>
  structuredClone(spaceConfigurations[name].defaults.view);

// The authored studies, in the 3D examples gallery. Each opens over the
// notebook's study without replacing it, and takes nothing from it.
export const spacePresets: {
  title: string;
  note: string;
  study: SpaceStudy;
}[] = [
  // In the frame that follows the pair, zoomed out to keep body 3 in view.
  {
    title: "A pair tipped by a distant third",
    note: "A tight pair and a third body on an orbit tilted by 60°: the pair's orbit tips and stretches, then returns",
    study: spaceConfigurationStudy("inclined-triple"),
  },
  {
    title: "A figure-eight twisted out of its plane",
    note: "Two bodies of the figure-eight nudged up and down: the eight keeps its shape while its plane tips over",
    study: spaceConfigurationStudy("twisted-eight"),
  },
  // The camera turns once while the close passes play.
  {
    title: "Burrau's problem, lifted into space",
    note: "The 3 : 4 : 5 problem with the lightest body given an upward speed: the close passes leave every plane",
    study: spaceConfigurationStudy("spatial-pythagorean"),
  },
  // Three times as long, the twisted eight's tipping plane comes around.
  {
    title: "A twisted eight opens into a flower",
    note: "The twisted figure-eight for 300 time units: its plane tips all the way over and around, petal by petal",
    study: {
      ...spaceConfigurationStudy("twisted-eight"),
      duration: 300,
      speed: 10,
      trail: "whole",
      weight: "fine",
      opens: "end",
      view: turned(2.1, 0.9, 2),
    },
  },
  {
    title: "A woven shell",
    note: "A light body on a tilted orbit about a pair: its plane keeps turning, and 600 time units weave a shell",
    study: spaceConfigurationStudy("woven-shell"),
  },
  {
    title: "A shell woven over the poles",
    note: "A light body crosses the poles of a stretched pair's orbit for 900 time units, weaving a globe",
    study: spaceConfigurationStudy("polar-shell"),
  },
  {
    title: "The Earth, the Moon and the Sun",
    note: "Thirty-eight years beside the Earth: the Sun turns the Moon's ellipse and tips its orbit",
    study: spaceConfigurationStudy("earth-moon-sun"),
  },
  {
    title: "The figure-eight, seen in space",
    note: "The planar choreography at z = 0, bit for bit the planar history: turn it to see it edge on",
    study: spaceConfigurationStudy("figure-eight-in-plane"),
  },
];
export const presetSpace = (index: number): SpaceStudy =>
  structuredClone(spacePresets[index].study);

export const spaceBodies = (s: SpaceStudy, c: SpatialCase): SpatialBodies =>
  s.bodies ?? c.bodies;
export const spaceDuration = (s: SpaceStudy, c: SpatialCase) =>
  s.duration ?? c.duration;
export const spaceEdited = (s: SpaceStudy) =>
  s.bodies !== undefined || s.duration !== undefined;

export function spaceRequest(s: SpaceStudy, c: SpatialCase): SpatialRequest {
  return {
    bodies: structuredClone(spaceBodies(s, c)),
    duration: spaceDuration(s, c),
    samples: threeBodySamples,
  };
}

// The study a configuration switch leaves: the new configuration's state,
// duration, framing, camera mode, speed, plane and view; the trails, faint
// path, triangle and weight as they were.
export function switchSpaceConfiguration(
  s: SpaceStudy,
  name: SpaceName,
): SpaceStudy {
  return {
    ...spaceConfigurationStudy(name),
    trail: s.trail,
    window: s.window,
    ghost: s.ghost,
    triangle: s.triangle,
    weight: s.weight,
  };
}

// The study that stopping a long history leaves, as the planar study's
// resumed.
export function resumedSpace(s: SpaceStudy, was: SpaceStudy): SpaceStudy {
  const { bodies, duration, physical, ...now } = s;
  if (s.configuration !== was.configuration)
    return {
      ...was,
      trail: s.trail,
      window: s.window,
      ghost: s.ghost,
      triangle: s.triangle,
      weight: s.weight,
    };
  return {
    ...now,
    ...(was.bodies && { bodies: was.bodies }),
    ...(was.duration !== undefined && { duration: was.duration }),
    ...(was.physical && { physical: was.physical }),
  };
}

export const spaceMassTotal = (bodies: readonly SpatialBody[]) =>
  bodies.reduce((t, b) => t + b.mass, 0);
export const spaceMassesTotalOne = (bodies: readonly SpatialBody[]) =>
  Math.abs(spaceMassTotal(bodies) - 1) <= threeBodyLimits.massSlack;

// The study field an engine refusal names, by the request's paths: a
// coordinate its own control, a vector (the speed, a close start) its x.
export function refusedSpaceField(path: string) {
  const m = /^bodies\.(\d)\.(mass|position|velocity)(?:\.(x|y|z))?$/.exec(path);
  if (m) return `${m[2]}-${m[1]}-${m[3] ?? "x"}`;
  return path === "duration" ? "duration" : undefined;
}

// The camera shown at progress p of a motion: the manual camera held, or
// turned by p of a whole turn about the vertical axis, in the direction the
// 3D notebook's orbit animation turns. Outside a motion, the manual one.
export function shownView(
  view: SpaceView,
  mode: SpaceCameraMode,
  progress: number | undefined,
): SpaceView {
  if (progress === undefined || mode === "hold") return view;
  return { ...view, yaw: view.yaw + 2 * Math.PI * progress };
}

const L = spaceLimits;
export const spaceHelp = {
  configuration: tiered(
    "A spatial reference configuration; choosing one restores its whole initial state.",
    "Each is in the planar study's units: total mass 1 and G = 1. The figure-eight in its plane is the planar study's history at z = 0. Periodicity, stability and what the integration observed are stated separately below.",
  ),
  units: tiered(
    "G = 1 and the masses total 1; nothing you enter is rescaled or recentered.",
    `Each mass is at least ${readout(L.minMass)}. Every coordinate lies within ±${L.coordinate}, speeds are at most ${L.speed}, and no two bodies start closer than ${L.start}, all measured in space. A time unit is √(L³/GM) for the unit length L.`,
  ),
  position: `Starting coordinate, within ±${L.coordinate}.`,
  velocity: `Starting velocity component; the speed in space is at most ${L.speed}.`,
  framing: tiered(
    "Fit the whole history, the close dance, or follow bodies 1 and 2.",
    "The close dance fits the moments when every body is within 2 of the center of mass. Following the pair moves the frame with the center of mass of bodies 1 and 2 and fits only them, so body 3 can leave it. Each frame is fixed for the history.",
  ),
  camera: tiered(
    "While the motion plays, hold your view or orbit once around the vertical axis.",
    "Orbiting turns from your view by the motion's progress, a whole turn by its end; Stop returns to your view. Neither changes the history.",
  ),
  plane: tiered(
    "Draws the history's best-fit plane faintly, as a disc.",
    "The plane through the center of mass that the bodies stay nearest to; following the pair, the plane of the pair's starting orbit.",
  ),
};
