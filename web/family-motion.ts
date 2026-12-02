import { tiered } from "./help";
import type { AnimationView, Viewport } from "./animation";
import type { Frame } from "./types";
import type { FamilySettings } from "./planar-family";
import type { Pace, Repeat } from "./timing";
import type { FamilyMember } from "./planar-family";
import type { PlanarEngravingPhrase } from "./planar-engraving";
import { composedProgress } from "./camera-composition";
import { planarPathView, type Fit, type PlanarPath } from "./planar-path";
import { plainZoom } from "./refinement";
import { maxKeys } from "./key-views";

export type FamilyMotion =
  | {
      mode: "reveal" | "window";
      width: number;
      progress: number;
    }
  // An engraving phrase's span of member numbers, from 1, both included
  // (engraving-phrase.ts).
  | { mode: "phrase"; first: number; last: number; progress: number };

// Slice the frozen slots, including unavailable ones. The returned references
// share the prepared geometry; neither seek nor playback makes engine requests.
export function familyMotionMembers<T = FamilyMember>(
  members: readonly T[],
  motion: FamilyMotion,
) {
  if (motion.mode === "phrase")
    return members.slice(motion.first - 1, motion.last);
  const n = members.length;
  const p = Math.max(0, Math.min(1, motion.progress));
  if (motion.mode === "reveal")
    return members.slice(0, Math.min(n, 1 + Math.floor(p * (n - 1))));
  const width = Math.max(1, Math.min(n, motion.width));
  const start =
    p === 1 ? n - width : Math.min(n - width, Math.floor(p * (n - width + 1)));
  return members.slice(start, start + width);
}

export type FamilyAnimation = {
  // "path" flies the key views over the still, its presentation unchanged
  // (camera-composition.ts).
  mode: FamilyMotion["mode"] | "path";
  // The phases a phrase plays, present once one has been chosen or linked.
  // Another mode leaves it as it is, for when the phrase is chosen again.
  phrase?: PlanarEngravingPhrase;
  // The key views a flight takes, about the family's shared framing,
  // present once one has been recorded or linked. A phrase never reads
  // them: its views are its own.
  path?: PlanarPath;
  width: number;
  duration: number;
  // Only a flight over the still loops.
  repeat: Repeat;
  pace: Pace;
  // "path" flies the key views beside a reveal or a moving band.
  camera: "hold" | "current" | "path";
};
export const defaultFamilyAnimation: FamilyAnimation = {
  mode: "reveal",
  width: 3,
  duration: 8,
  repeat: "once",
  pace: "steady",
  camera: "hold",
};
export type FamilyComposition = {
  settings: FamilySettings;
  members: readonly FamilyMember[];
  motion?: FamilyMotion;
};
export type PreparedFamily = FamilyComposition & {
  setup: FamilyAnimation;
  view: Viewport;
  // Present only while flying key views: the path when playback began, the
  // family's shared framing its views were taken about, and whether a loop
  // passes its seam smoothly.
  flight?: { path: PlanarPath; fit: Fit; cyclic: boolean };
};
// The members and the camera stand at one progress (camera-composition.ts).
export const familyProgressAt = composedProgress;
// Members are held as prepared, so a flight over them zooms only as far as
// the plain drawing does.
export const familyFlightZoom = plainZoom;
export function sampleFamily(
  family: PreparedFamily,
  frame: Frame,
  time: number,
  length: number,
  stop: boolean,
  owner: string,
): AnimationView {
  const progress = familyProgressAt(time, family.setup);
  const flight = family.flight;
  return {
    frame,
    final: frame,
    mode: "reveal",
    camera: "current",
    heldView: flight
      ? planarPathView(flight.path, flight.fit, progress, flight.cyclic)
      : family.view,
    progress,
    time,
    length,
    stop,
    owner,
    complete: family.setup.repeat === "once" && time === 1,
    family: {
      settings: family.settings,
      members: family.members,
      // A flight over the still keeps its presentation; a phrase samples
      // its own frames (planar-engraving.ts).
      ...(family.setup.mode !== "path" && {
        motion: {
          mode: family.setup.mode as "reveal" | "window",
          width: family.setup.width,
          progress,
        },
      }),
    },
  };
}

// The help a flight over a family gives, with the notebook's plain zoom
// limit: flying over the still, or beside the members' motion.
export const familyFlightHelp = (zoom: number) =>
  tiered(
    "Fly the camera through your key views over the family as the still shows it.",
    `Members are prepared once and never recalculated, so views zoom up to ${zoom}×. The whole family or the selected member stays as shown. Loop needs the last view to be the first. A phrase keeps its own views.`,
  );
export const familyCameraHelp = (zoom: number) =>
  tiered(
    "Flies your key views as the members change, both at one progress.",
    `Views zoom up to ${zoom}×, since members are not recalculated. Going back and forth, the camera rests at the last view with the members. Only a flight over the still loops.`,
  );
export const familyKeysHelp = (zoom: number) =>
  tiered(
    `Up to ${maxKeys} views. Add the drawing's view; to adjust one, show it, change the drawing, and set it again.`,
    `Leg times move with their view; a view that becomes the first loses its own. Views are taken about the whole family's framing, so stepping members never moves them, and zoom up to ${zoom}×.`,
  );

const motionDetails =
  "Members are prepared once. A reveal starts with the first member; a band starts with its first window. Unavailable members keep their slots. Back and forth rests at the end for one second, or a quarter of shorter durations.";
export const familyMotionHelp = {
  reveal: tiered(
    "Reveal the finite family one member at a time.",
    motionDetails,
  ),
  window: tiered(
    "Move a fixed-width band through the finite family.",
    motionDetails,
  ),
  phrase: tiered(
    "Show spans of the family, its layers and camera through labeled phases you arrange.",
    "Members are prepared once and never recomputed, so phases cannot move a parameter. Layers change at phase starts; views zoom up to 20×. Each phase lasts at least 0.1 seconds, with 1–12 phases and at most 3600 seconds in total. Stop restores your study.",
  ),
  opening: "Members shown as the phrase opens.",
  members: tiered(
    "Members shown as the phase ends; empty holds the span.",
    "Whole numbers from 1 to the family size, the first no greater than the last. During the phase each end moves one member at a time. Unavailable members keep their places and draw nothing.",
  ),
  width: "Show 1–32 consecutive members, up to the family size.",
  construction: tiered(
    "Apply enabled construction layers to every visible member.",
    "Otherwise, only the fixed selected member shows its construction while visible. This includes incident rays, backward extensions, and source or pole markers. The layer toggles still choose what is drawn.",
  ),
};
