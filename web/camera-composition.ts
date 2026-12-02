// How a key-view flight composes with another motion over frozen geometry:
// which camera a frame takes, and the one progress that moves both. The
// finite engravings of the 2D and 3D notebooks use it; later camera
// consumers compose their own motions the same way. See
// mathematics.md#key-view-flights-over-engravings.
import { progressAt, type Pace, type Repeat } from "./timing";

// Where a frame's camera comes from. An authored phrase's views are its
// whole camera, so neither a key-view path nor a held view overrides them,
// and choosing another motion never rewrites the stored phrase. A flight
// over the still ("path" motion) and the path camera beside another motion
// both fly the key views. Otherwise the camera holds a view.
export type CameraSource = "phrase" | "path" | "held";
export function cameraSource(motion: string, camera: string): CameraSource {
  if (motion === "phrase") return "phrase";
  if (motion === "path" || camera === "path") return "path";
  return "held";
}

// Only a flight over the frozen still can return to its start: a reveal or
// a moving window ends elsewhere, and a phrase checks its own closure.
export const flightLoops = (motion: string) => motion === "path";

// The progress at a time on the timeline, which both the motion and the
// camera stand at. Back and forth reserves a visible rest at the far end:
// the rest and both legs fit inside the declared duration, independent of
// rendering or seeking history. A loop wraps without one.
export function composedProgress(
  time: number,
  setup: { duration: number; repeat: Repeat; pace: Pace },
) {
  if (setup.repeat !== "back-and-forth")
    return progressAt(time, setup.repeat, setup.pace);
  const rest = Math.min(1 / setup.duration, 0.25);
  const travel = Math.min(
    1,
    progressAt(time, "back-and-forth", "steady") / (1 - rest),
  );
  return progressAt(travel, "once", setup.pace);
}
