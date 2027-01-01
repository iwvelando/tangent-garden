// Make physical for a spatial engraving (docs/mathematics.md#printed-families):
// the family the notebook shows, frozen as its source curve and the exact values
// its members take, and what the workshop keeps about printing it. Types mirror
// Go's JSON (physical/family.go). Every curve is evaluated again from this
// request; no drawn point reaches the solid.
import { tiered } from "../help";
import { distinctReadouts, plural, readout } from "../number-format";
import { familyValues } from "../planar-family";
import {
  familyValue,
  spatialFamilyBudget,
  type SpatialFamilySettings,
} from "../spatial/family";
import type { SpatialConfig } from "../spatial/types";
import {
  defaultPathPhysical,
  spatialPathSource,
  type FamilyPrint,
  type PathPhysical,
  type PathSource,
} from "./model";
import type { Turn } from "./viewer";

export type FamilyPhysical = PathPhysical & { family: FamilyPrint };

export type FamilySlot = {
  id: string;
  label: string;
  value: number;
  status: "printed" | "omitted" | "missing" | "repeat";
  reason?: string;
  of?: string;
};
export type FamilyGap = {
  members: [number, number];
  ids: [string, string];
  distance: number;
  gap: number;
  ends: [[number, number, number], [number, number, number]];
  view: [number, number, number];
  linking?: number;
};
export type FamilyRemedy = {
  kind: "omit" | "diameter" | "size";
  step: number;
  omit: string[];
  size: number;
  diameter: number;
};
export type FamilyReport = {
  source: number;
  target: string;
  slots: FamilySlot[];
  neighbors: FamilyGap[];
  joined: {
    ids: [string, string];
    distance: number;
    neck: number;
    at: [number, number, number];
  }[];
  ties: { t: number; rods: number }[];
  remedies: FamilyRemedy[];
};

// A family as the workshop prints it: its source, its values in order, the
// member the notebook has selected, and what its curves and their parameter are
// called.
export type FamilyEntry = {
  source: Extract<PathSource, { kind: "family" }>;
  values: number[];
  selected: number;
  noun: "knot" | "curve";
  parameter: string;
};

const parameters = {
  radius: "torus radius",
  tube: "tube radius",
  a: "a",
} as const;

// The family a study's engraving shows, or undefined where it shows none that
// Make physical prints: engraving off, a surface's grids, or settings the
// engraving itself refuses.
export function familyEntry(
  c: SpatialConfig,
  f: SpatialFamilySettings | undefined,
): FamilyEntry | undefined {
  if (!f?.enabled || spatialFamilyBudget(c, f).error) return undefined;
  const { target } = f;
  const curve = spatialPathSource(c);
  if (
    curve?.kind !== "spatial" ||
    (target !== "radius" && target !== "tube" && target !== "a")
  )
    return undefined;
  const values = familyValues(f, familyValue(c, target));
  return {
    source: {
      kind: "family",
      family: { spatial: curve.spatial, target, values },
    },
    values,
    selected: f.selected,
    noun: target === "a" ? "curve" : "knot",
    parameter: parameters[target],
  };
}

export const slotId = (i: number) => `family/${i + 1}`;
export const slotNumber = (id: string) => Number(id.split("/")[1]);
// "knots 1, 4 and 7"
export const slotList = (ids: readonly string[], noun: string) => {
  const n = ids.map(slotNumber).sort((a, b) => a - b);
  return n.length === 1
    ? `${noun} ${n[0]}`
    : `${noun}s ${n.slice(0, -1).join(", ")} and ${n.at(-1)}`;
};

const opening = (): FamilyPrint => ({ print: "members", meet: "apart" });
export const defaultFamilyPhysical = (): FamilyPhysical => ({
  ...defaultPathPhysical("spatial"),
  size: 180,
  family: opening(),
});

// The settings a family's workshop opens with. A link made before families
// printed, with the workshop open, holds the study's own curve, and still
// does. Settings kept from another print gain the family; where a changed
// family has lost every member they kept, all are printed.
export function openingFamily(
  kept: PathPhysical | undefined,
  family: FamilyEntry,
): FamilyPhysical {
  if (!kept) return defaultFamilyPhysical();
  const own: FamilyPrint =
    kept.family ?? (kept.open ? { print: "curve", meet: "apart" } : opening());
  const { omit, ...rest } = kept;
  const some = family.values.some((_, i) => !omit?.includes(slotId(i)));
  return { ...rest, ...(omit && some && { omit }), family: own };
}

// A tie's width follows the tube's until it is given its own.
export const withTies = (p: FamilyPhysical, count: number): FamilyPhysical => {
  const { ties, ...rest } = p.family;
  return {
    ...p,
    family:
      count === 0
        ? rest
        : {
            ...rest,
            ties: { diameter: p.diameter, ...ties, count },
          },
  };
};
// The settings after one of Go's changes.
export function withFamilyRemedy(
  p: FamilyPhysical,
  m: FamilyRemedy,
): FamilyPhysical {
  const { omit: _, ...rest } = p;
  const ties = p.family.ties;
  return {
    ...rest,
    size: m.size,
    diameter: m.diameter,
    tolerance: Math.min(p.tolerance, m.diameter / 4),
    ...(m.omit.length && { omit: [...m.omit] }),
    ...(p.base && {
      base: { ...p.base, sink: Math.min(p.base.sink, m.diameter) },
    }),
    ...(ties && {
      family: {
        ...p.family,
        ties: { ...ties, diameter: Math.min(ties.diameter, m.diameter) },
      },
    }),
  };
}
const ordinal = (n: number) =>
  `${n}${n % 100 > 10 && n % 100 < 14 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
// Each change as its button says it.
export function familyRemedyText(
  m: FamilyRemedy,
  p: FamilyPhysical,
  family: FamilyEntry,
  slots: readonly FamilySlot[],
): string {
  switch (m.kind) {
    case "diameter":
      return `Thin the tube to ${readout(m.diameter, 3)} mm`;
    case "size":
      return `Enlarge to ${readout(m.size, 3)} mm`;
    case "omit": {
      if (m.step === 1)
        return `Leave out ${slotList(
          m.omit.filter((id) => !p.omit?.includes(id)),
          family.noun,
        )}`;
      const kept = slots.filter(
        (s) => s.status === "printed" && !m.omit.includes(s.id),
      );
      return `Keep every ${ordinal(m.step)} ${family.noun}: ${slotList(
        kept.map((s) => s.id),
        family.noun,
      ).replace(/^\w+ /, "")}`;
    }
  }
}

// How close two neighbors come, and whether they are linked.
export function gapText(g: FamilyGap, joined: boolean): string {
  const linked = g.linking
    ? `, linked ${Math.abs(g.linking) === 1 ? "once" : plural(Math.abs(g.linking), "time")}`
    : "";
  return joined
    ? "joined"
    : g.gap < 0
      ? `overlapping${linked}`
      : `${readout(g.gap, 3)} mm${linked}`;
}

// The turntable that looks along a direction from the solid, drawn upright
// (viewer.ts, turnBasis): toward is where the viewer stands.
export const turnToward = (toward: readonly number[], zoom: number): Turn => ({
  yaw: Math.atan2(-toward[0], -toward[1]),
  pitch: Math.max(
    -1.55,
    Math.min(1.55, Math.asin(Math.max(-1, Math.min(1, toward[2])))),
  ),
  zoom,
});

export const familyRange = (family: FamilyEntry) => {
  const [from, to] = distinctReadouts([
    family.values[0],
    family.values[family.values.length - 1],
  ]);
  return `${plural(family.values.length, `${family.noun}`)}, ${family.parameter} ${family.parameter === "a" ? "= " : ""}${from} to ${to}.`;
};

const labels: Record<string, string> = {
  "sources.0.family.ties.count": "Ties",
  "sources.0.family.ties.start": "First tie at (t)",
  "sources.0.family.ties.diameter": "Tie width (mm)",
  "sources.0.family.meet": "Where tubes overlap",
};
export const familyLabel = (
  field: string,
  family: FamilyEntry,
): string | undefined =>
  field === "sources.0.omit" || field === "sources.0.family.values"
    ? family.noun === "knot"
      ? "Knots to print"
      : "Curves to print"
    : labels[field];

// Each control's help: the essentials, then the limits Go enforces
// (physical/family.go).
export const familyHelp = {
  print: tiered(
    "The engraving's members, or the study's own curve by itself.",
    "The members are the values the engraving shows. The study's own curve is the one left when engraving is off, scaled to the size by itself.",
  ),
  size: tiered(
    "The whole family's largest extent, base left out: 10–300 mm.",
    "Members left out still count, so a knot keeps its size whether it prints alone or among the others. Nothing is stretched, and nothing is shrunk to fit the printer.",
  ),
  meet: tiered(
    "Keep overlapping tubes a failed check, or join them into one piece.",
    "Joined tubes must overlap with a neck as wide as the minimum tube. Tubes that only come close still fail, unless another tube fills the space between them.",
  ),
  ties: tiered(
    "Rods from each member to the next, at 0–360 places along the curve.",
    "Each place joins the points with the same t on every printed member. The places are evenly spaced in t. A rod must clear every strand it does not hold, and every other rod, by the clearance.",
  ),
  start: "Where the first tie stands; empty finds the lowest clear places.",
  width: "From the minimum tube up to the tube's own.",
  members: tiered(
    "The members this print keeps, by their place in the engraving.",
    "Leaving one out changes nothing about the others' size or place. Equal values print once. A member with a gap or no curve keeps its number and says why.",
  ),
};
