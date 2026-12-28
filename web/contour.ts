import { count as formatCount } from "./number-format";
import type { ContourResult } from "./types";
import { plural } from "./number-format";

// Whether every contour of what is drawn is closed, and F breaks nowhere.
export const closedLevels = (
  drawn: ({ contours?: ContourResult } | null | undefined)[],
) =>
  drawn.length > 0 &&
  drawn.every((d) => {
    const r = d?.contours;
    return (
      !!r &&
      !r.nonfinite &&
      !r.discontinuities.length &&
      [r.curve, ...r.family].every((l) => l.contours.every((c) => c.closed))
    );
  });

// What the curve's level set consists of, and where F could not be drawn
// through: poles or jumps, and points where it is not a number.
export function contourNote(result: ContourResult) {
  const contours = result.curve.contours;
  const closed = contours.filter((c) => c.closed).length;
  const open = contours.length - closed;
  // A disk mode's open contours end on its boundary.
  const cut =
    result.disk || result.diskMix
      ? "ending on the disk's boundary or the window's edge"
      : result.rectangle
        ? "ending on the rectangle's boundary"
        : "cut off at the window's edge or beside cells left out";
  const shape =
    contours.length === 0
      ? result.diskMix || result.rectangle
        ? "No one-dimensional contour is traced at this level."
        : "F does not cross the level anywhere in the window, so there is no curve here. A level F only touches, at an isolated point or along a fold, is not drawn."
      : contours.length === 1
        ? closed
          ? "The curve is one closed contour."
          : `The curve is one open contour, ${cut}.`
        : !open
          ? `The curve has ${contours.length} closed contours.`
          : !closed
            ? `The curve has ${contours.length} open contours, ${cut}.`
            : `The curve has ${contours.length} contours: ${closed} closed and ${open} open, ${cut}.`;
  const notes = [shape];
  if (result.discontinuities.length)
    notes.push(
      `F changes sign without reaching the level across ${plural(result.discontinuities.length, "grid edge")}, marked ×: a pole or a jump, not a curve, so no contour is drawn there.`,
    );
  if (result.nonfinite)
    notes.push(
      `F is not a finite number at ${plural(result.nonfinite, "grid point")} of ${formatCount((result.columns + 1) * (result.rows + 1))}; the cells beside them are left out.`,
    );
  return notes.join(" ");
}
