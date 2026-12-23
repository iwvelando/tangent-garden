// Make physical for the rolling oloid (docs/spatial-study.md, Make the oloid
// physical): the print's settings, its request and report
// (physical/oloid.go), its inks, its controls' labels and help, and its link
// schema.
import { tiered } from "../help";
import { schemeInks, type ColorScheme } from "../color-schemes";
import { type CheckItem } from "../lace/physical";
import {
  defaultProfile,
  defaultProfiles,
  physicalVersion,
  profileLinkSchema,
  profileText,
  profileValues,
  type Profile,
  type ProfileLength,
  type ProfileValues,
} from "../print-settings";
import { readout } from "../number-format";
import { plotPalette } from "../palette";
import { conform, LinkError, type SchemaOf } from "../study-link";
import type { OloidSource } from "./model";

export type { CheckItem };

export type Strategy = "halves" | "whole";
export type Rest = "middle" | "seam";
export type Pins = { diameter: number; depth: number };

// The settings the study keeps and a link carries; open says the workshop is
// open over the study. The source is the study's; radius is the printed
// circles', in mm. Pins absent follow the size.
export type OloidPhysical = {
  version: 1;
  open?: boolean;
  radius: number;
  tolerance: number;
  strategy: Strategy;
  rest: Rest;
  support: number;
  pins?: Pins;
  fit: number;
  profile: ProfileValues;
};

// physical.OloidSolidRequest. Each strategy sends only what it reads.
export type OloidSolidRequest = {
  version: 1;
  source: OloidSource;
  radius: number;
  tolerance: number;
  strategy: Strategy;
  rest?: Rest;
  support?: number;
  pins?: Pins;
  fit?: number;
  profile: Profile;
};

export type MarkKind = "seam" | "rest" | "support" | "facets";
export type Mark = { kind: MarkKind; from: number; to: number };
export type PrintMesh = {
  vertices: Float64Array;
  triangles: Int32Array;
  parts: Int32Array;
};
// physical.OloidSolid, with the drawings' arrays from the worker: what the
// file holds, on the bed, and the assembled body in its own frame. Parts
// name each triangle's piece (partNames).
export type OloidSolid = PrintMesh & {
  validated: boolean;
  checks: CheckItem[];
  dimensions: [number, number, number];
  surface: {
    samples: number;
    gap: number;
    area: number;
    volume: number;
    analyticArea: number;
    analyticVolume: number;
  };
  roll: { phases: number; height: number; extent: number };
  track: {
    marks: Mark[];
    supported: number;
    strip: number;
    stripArea: number;
    facetLimit: number;
  };
  joint?: {
    pin: number;
    depth: number;
    fitted: boolean;
    hole: number;
    length: number;
    holes: [number, number];
    wall: number;
    seam: number;
    step: number;
    edge: number;
    cutArea: number;
    copies: 1 | 2;
  };
  settings: OloidSolidRequest;
  stats: {
    triangles: number;
    pairTests: number;
    packageBytes: number;
    milliseconds: number;
    memory: number;
  };
  together: PrintMesh;
  package: Uint8Array;
};

// The slicers' own support angles, from horizontal: Bambu Studio's
// support_threshold_angle on the X1-Carbon's 0.20 mm Standard, and
// PrusaSlicer's support_material_threshold on the MK3S's 0.15 mm QUALITY.
const supportAngles: Record<string, number> = {
  "bambu-x1c-0.4": 30,
  "prusa-mk3s-0.4": 50,
};
export const supportAngle = (id: string) => supportAngles[id] ?? 30;

export const defaultOloidPhysical: OloidPhysical = {
  version: physicalVersion,
  radius: 30,
  tolerance: 0.01,
  strategy: "halves",
  rest: "middle",
  support: supportAngle(defaultProfiles[0].id),
  fit: 0.3,
  profile: profileValues(defaultProfiles[0]),
};

// The pins a size is fitted with (physical.fittedPins), to start from when
// setting them by hand.
export const fittedPins = (p: OloidPhysical): Pins => {
  const d = Math.max(
    Math.min((2 * p.radius) / 15, 4),
    p.profile.strut,
    p.profile.xyDetail,
  );
  const round = (v: number) => Math.round(100 * v) / 100;
  return Number.isFinite(d)
    ? { diameter: round(d), depth: round(1.25 * d) }
    : { diameter: 4, depth: 5 };
};

export const oloidPrintRequest = (
  source: OloidSource,
  p: OloidPhysical,
): OloidSolidRequest => ({
  version: physicalVersion,
  source: { ...source },
  radius: p.radius,
  tolerance: p.tolerance,
  strategy: p.strategy,
  ...(p.strategy === "whole"
    ? { rest: p.rest, support: p.support }
    : { ...(p.pins && { pins: { ...p.pins } }), fit: p.fit }),
  profile: {
    ...structuredClone(p.profile),
    sources: structuredClone(defaultProfile(p.profile.id)?.sources ?? []),
  },
});

// Seconds the print should take at a pace of milliseconds a triangle pair.
// The mesh check is nearly all of a long one, and its pairs grow as the
// radius over the tolerance: measured 24 times that for one piece and 38 for
// a half, from 10⁻³ to 10⁻⁵ mm (docs/mathematics.md).
export const expectedSeconds = (p: OloidPhysical, pace: number) =>
  ((p.strategy === "whole" ? 24 : 38) * p.radius * pace) / p.tolerance / 1000;

export const oloidPrintMinimums: ProfileLength[] = [
  "wall",
  "strut",
  "xyDetail",
  "layerHeight",
  "firstLayer",
];

const printLabels: Record<string, string> = {
  radius: "Circle radius (mm)",
  tolerance: "Surface tolerance (mm)",
  strategy: "Print as",
  rest: "Rest on",
  support: "Support angle (°)",
  "pins.diameter": "Pin diameter (mm)",
  "pins.depth": "Hole depth (mm)",
  fit: "Pin clearance (mm)",
  "profile.envelope.0": "Bed width (mm)",
  "profile.envelope.1": "Bed depth (mm)",
  "profile.envelope.2": "Build height (mm)",
  "profile.wall": "Minimum wall (mm)",
  "profile.strut": "Minimum pin (mm)",
  "profile.xyDetail": "Finest wall (mm)",
  "profile.layerHeight": "Layer height (mm)",
  "profile.firstLayer": "First layer (mm)",
};
export const oloidPrintLabel = (field: string): string | undefined =>
  printLabels[field];

// A required value left empty, found before Go is asked, by its field; Go
// checks every range.
export function oloidPrintProblem(
  p: OloidPhysical,
): { field: string; message: string } | undefined {
  const values: [string, number][] = [
    ["radius", p.radius],
    ...((p.strategy === "whole"
      ? [["support", p.support]]
      : [
          ...(p.pins
            ? [
                ["pins.diameter", p.pins.diameter],
                ["pins.depth", p.pins.depth],
              ]
            : []),
          ["fit", p.fit],
        ]) as [string, number][]),
    ["tolerance", p.tolerance],
    ...p.profile.envelope.map(
      (v, i) => [`profile.envelope.${i}`, v] as [string, number],
    ),
    ...oloidPrintMinimums.map(
      (k) => [`profile.${k}`, p.profile[k]] as [string, number],
    ),
  ];
  for (const [field, v] of values)
    if (!Number.isFinite(v))
      return {
        field,
        message:
          field === "support"
            ? "Enter an angle in degrees."
            : "Enter a length in millimeters.",
      };
  return undefined;
}

export const oloidPrintHelp = {
  radius: tiered(
    "The printed circles' radius. The oloid is three radii long and two across.",
    "Above 0 and at most 2,000 mm. It is the print's size alone; the study's own radius r is not in millimeters. Halves too long to lie on the bed together are saved as one half, to print twice.",
  ),
  strategy: tiered(
    "Two halves print without supports; one piece has no seam to glue.",
    "All of an oloid's surface rolls, so each way marks its track. The halves leave a glued seam, which two contact lines a cycle lie along. One piece leaves a flat strip where it stood and scars where supports touched.",
  ),
  fitted: tiered(
    "Pins 2/15 of the radius across, from the printer's minimum to 4 mm.",
    "Their holes are 1.25 times as deep, set as far apart as the walls allow. Wider holes than about 4.5 mm have roofs a slicer fills with supports.",
  ),
  pin: "Above 0 mm, within the half.",
  depth: "Each half's hole: above 0.25 mm, within the half.",
  fit: tiered(
    "How much wider a hole is than its pin: 0–10 mm.",
    "A looser pin goes in more easily but lets one half sit farther over the other, a step the roll feels. The report gives the largest. The default is an estimate, not calibrated to your printer.",
  ),
  rest: tiered(
    "The contact line it stands on while printing.",
    "In the middle of a sheet it stands √2 radii tall and needs slightly less support; at a line between two sheets, two radii tall. By symmetry the four lines of each kind are alike.",
  ),
  support: tiered(
    "Surface leaning less than this from horizontal gets supports: 0–90°.",
    "Match your slicer's setting: Bambu Studio's is 30° and PrusaSlicer's 50° on these printers. It only marks where supports will touch; the slicer builds them.",
  ),
  tolerance: tiered(
    "How far the true surface may stand outside the flat facets: 0.00001–10 mm.",
    "A quarter layer or less hides the facets among the printed layers. Coarser, the report says so, and the track marks any lines that would roll on flats. A much finer surface takes longer to check.",
  ),
  printer: tiered(
    "The bed, layers and minimums the checks use, and the support angle.",
    "It never changes the oloid's shape. Choosing another printer keeps the requested minimums. The printers' finest values are uncalibrated estimates.",
  ),
};

export const oloidFileName = (s: OloidSolid) =>
  `oloid-r${readout(s.settings.radius)}mm-${
    s.settings.strategy === "whole"
      ? "one-piece"
      : s.joint?.copies === 2
        ? "half-print-twice"
        : "halves"
  }${s.validated ? "" : "-not-validated"}.3mf`;

// The print's inks by role, distinct under every scheme and theme, each the
// study's own for the nearest thing: the two halves in C1's and C2's; the
// seam, the line one piece stands on and the pins in the contact line's;
// where supports touch in the envelope's; one piece's rolling surface and the
// track in the footprint's.
export function printInks(dark: boolean, scheme: ColorScheme) {
  const k = schemeInks(scheme, dark);
  const p = plotPalette(dark, scheme);
  return {
    background: p.bg,
    halfA: k[0],
    halfB: k[1],
    support: k[3],
    line: k[4],
    surface: k[2],
  };
}
export type PrintInks = ReturnType<typeof printInks>;

const positive = [0, 2000] as const;
const physicalSchema: SchemaOf<OloidPhysical> = {
  fields: {
    version: { range: [physicalVersion, physicalVersion] },
    open: { optional: "boolean" },
    radius: { range: [...positive] },
    tolerance: { range: [0.00001, 10] },
    strategy: { options: { halves: true, whole: true } },
    rest: { options: { middle: true, seam: true } },
    support: { range: [0, 90] },
    pins: {
      optional: {
        fields: {
          diameter: { range: [...positive] },
          depth: { range: [...positive] },
        },
      },
    },
    fit: { range: [0, 10] },
    profile: profileLinkSchema,
  },
};
// A link's print settings. Go checks every value again.
export function oloidPhysicalLink(value: unknown, path: string): OloidPhysical {
  const p = conform<OloidPhysical>(value, physicalSchema, undefined, path);
  for (const [field, v] of [
    ["radius", p.radius],
    ["pins.diameter", p.pins?.diameter],
    ["pins.depth", p.pins?.depth],
  ] as const)
    if (v !== undefined && !(v > 0))
      throw new LinkError(
        `${path}.${field}`,
        `${path}.${field} must be above 0 and at most 2000.`,
      );
  profileText(p.profile, `${path}.profile`);
  return p;
}
