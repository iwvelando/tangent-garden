// Printing separately (physical.SeparateReport, docs/mathematics.md,
// Printing pieces separately): where each piece is drawn along its
// assembly route, and how the route reads as instructions. The route is
// Go's; this only poses the pieces Go made and words the steps.
import { readout } from "../number-format";
import type { PathSolid, SeparateReport } from "./model";

// How far a piece drawn at the start of its insertion sits above its
// seat: its straight seating, then the screw's rise, or, for a straight
// drop, the solid's height.
const travel = (
  st: SeparateReport["assembly"]["steps"][number],
  height: number,
) => st.lift + (st.screw.hand !== 0 ? st.rise : height);

// The frame's extra height above the solid while assembling: a third of
// its height, so that the assembled sculpture keeps most of the frame and
// a piece comes down into view from above it.
export const assemblyAbove = (sep: SeparateReport, height: number) =>
  sep.assembly.found ? height / 3 : 0;

// Each component's motion at a point of the assembly, four numbers a
// component (axis x, axis y, turn in radians, rise in mm), for the
// viewer. At progress p in [0, steps], step k's piece is not yet placed
// while p < k (drawn far away, out of view), descends its route while p
// runs from k to k + 1, and is seated after. The route is run backward:
// down the screw, then straight down into the pocket.
export function assemblyMotions(solid: PathSolid, p: number): Float32Array {
  const out = new Float32Array(64);
  const sep = solid.separate;
  if (!sep?.assembly.found) return out;
  const height = solid.mesh.max[2] - solid.mesh.min[2];
  sep.assembly.steps.forEach((st, k) => {
    const piece = sep.pieces[st.piece];
    const components = new Set(
      piece.members.map((i) => solid.members[i].component),
    );
    let axis = st.screw.axis,
      turn = 0,
      rise = 0;
    if (p < k) rise = 1e5;
    else {
      const u = Math.min(1, p - k);
      const z = (1 - u) * travel(st, height);
      rise = z;
      if (st.screw.hand !== 0 && z > st.lift)
        turn = (st.screw.hand * 2 * Math.PI * (z - st.lift)) / st.screw.pitch;
    }
    if (st.screw.hand === 0) axis = [0, 0];
    for (const c of components)
      if (c < 16) out.set([axis[0], axis[1], turn, rise], 4 * c);
  });
  return out;
}

// Where a screw's axis is, in words: the disk's center, a foot's center,
// or a point measured from the disk's center.
function axisText(sep: SeparateReport, axis: [number, number]) {
  if (Math.hypot(axis[0], axis[1]) < 0.5) return "the disk's center";
  const foot = sep.feet.find(
    (f) => Math.hypot(f.center[0] - axis[0], f.center[1] - axis[1]) < 0.5,
  );
  if (foot) return `the center of ${sep.pieces[foot.piece].name}'s foot`;
  return `a point ${readout(Math.hypot(axis[0], axis[1]), 3)} mm from the disk's center`;
}

// The steps, in order, as instructions: which piece, then how it moves
// into place. Turning is seen from above.
export function assemblySteps(sep: SeparateReport): string[] {
  return sep.assembly.steps.map((st) => {
    const name = sep.pieces[st.piece].name;
    if (st.screw.hand === 0)
      return `${name}: lower it straight into its pocket.`;
    const sense = st.screw.hand > 0 ? "clockwise" : "counterclockwise";
    return `${name}: screw it down ${readout(st.turns, 3)} turns ${sense}, seen from above, about ${axisText(sep, st.screw.axis)}, ${readout(st.screw.pitch, 3)} mm a turn; then press it the last ${readout(st.lift, 2)} mm straight into its pocket.`;
  });
}
