// A hanging eye grown from an openwork lace disk's rim (#764,
// physical/eye.go): the request Go grows it from, what a study link keeps
// of it, and the report Go returns.
import type { SchemaOf } from "../study-link";
import { tiered } from "../help";

export type EyeStyle = "tab" | "rim";

// Mirrors physical.Eye. Lengths are millimeters, the turn degrees
// counterclockwise. Material, root and band are absent when automatic,
// the turn when 0; a tab has no band and a hole in the rim no root.
export type Eye = {
  style: EyeStyle;
  turn?: number;
  opening: number;
  material?: number;
  root?: number;
  band?: number;
};

// What a study link keeps: the request's fields, a tab's root and a hole's
// band both kept while the other style is chosen, so that switching back
// restores them.
export type EyeDraft = Eye;

// Mirrors physical.EyeReport.
export type EyeReport = {
  style: EyeStyle;
  up: [number, number];
  center: [number, number];
  opening: number;
  material: number;
  root: number;
  band: number;
  frame: number;
  rim: number;
  top: number;
  added: number;
  size: [number, number];
  before: [number, number];
  shrink: number;
  filled: number;
  closed: number;
  fillet: number;
  through: boolean;
  hole: number;
  least: number;
  roots: [number, number];
  joint: number;
  jointAt: number[] | null;
  mass: [number, number];
  pivot: [number, number];
  drop: number;
  tilt: number;
};

// A new eye: a tab with a 4 mm opening, everything else automatic.
export const defaultEye = (): EyeDraft => ({ style: "tab", opening: 4 });

// The request Go grows: the draft without the other style's dimension.
export function eyeOf(d: EyeDraft): Eye {
  const { root, band, ...rest } = d;
  return {
    ...rest,
    ...(d.style === "tab" && root !== undefined && { root }),
    ...(d.style === "rim" && band !== undefined && { band }),
  };
}

// The eye in a study link, bounded as Go bounds its lengths (300 mm, a
// defense against untrusted links), which it checks again.
const length: { range: [number, number] } = { range: [0, 300] };
export const eyeSchema: SchemaOf<EyeDraft> = {
  fields: {
    style: { options: { tab: true, rim: true } },
    turn: { optional: "number" },
    opening: length,
    material: { optional: length },
    root: { optional: length },
    band: { optional: length },
  },
};

// Each field's label, by its request path.
export const eyeLabels: Record<string, string> = {
  eye: "Eye",
  "eye.style": "Eye",
  "eye.turn": "Turn (°)",
  "eye.opening": "Opening (mm)",
  "eye.material": "Around it (mm)",
  "eye.root": "Root (mm)",
  "eye.band": "Frame (mm)",
};

// Each control's help: the essentials first, the engine's limits stated
// (physical/eye.go, eyeRefusal).
export const eyeHelp = {
  style: tiered(
    "Grows an eye from openwork's rim to hang it by a cord or hook.",
    "A tab grows above the rim; a hole in the rim widens the frame to hold it, and needs a clean rim or crop. Only raised openwork on a disk takes an eye, and not with a seat in the back.",
  ),
  turn: tiered(
    "How far the art is turned on the wall, counterclockwise, in degrees.",
    "The eye sits at the wall's top, on the line through the center of mass, so the piece hangs as turned.",
  ),
  opening: "The hole's diameter: above 0, at most 300 mm.",
  material: tiered(
    "Material around the hole; empty uses the minimum wall.",
    "Above 0, at most 300 mm. The check needs the minimum wall all around.",
  ),
  root: tiered(
    "Where the tab meets the lace; empty tapers it to a point.",
    "Above 0, at most 300 mm. The tab sinks half a line into the outermost lace, its corners rounded and filleted into it, and must be joined at least the minimum wall across.",
  ),
  band: tiered(
    "The widened frame's width; empty fits the hole and its material.",
    "At least the opening plus twice the material, at most 300 mm and within the plaque. A clean rim grows outward and keeps its cut; a crop draws its lace smaller.",
  ),
};

// A required value left empty, or not yet a number, found before Go is
// asked, by its field; Go checks every range.
export function eyeProblem(
  e: EyeDraft,
): { field: string; message: string } | undefined {
  if (!Number.isFinite(e.opening))
    return { field: "eye.opening", message: "Enter a length in millimeters." };
  if (e.turn !== undefined && !Number.isFinite(e.turn))
    return { field: "eye.turn", message: "Enter a number of degrees." };
  return undefined;
}
