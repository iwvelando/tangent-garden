// Make physical for a 3D study's surface patch, level set or framed ribbon
// (physical/surface.go): a closed surface as the solid it encloses or as a
// sealed shell, an open sheet or a ribbon (ribbon.ts) as a band of even
// thickness, optionally on bases. The request and report Go exchanges with the workshop, the
// settings a study link carries, the source a study offers, and the
// controls' labels and help.
import { tiered } from "../help";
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
import { surfaceCapabilities, surfaceNames } from "../spatial/surface";
import type { SurfaceConfig, ImplicitConfig } from "../spatial/types";
import type { SpatialConfig } from "../spatial/types";
import { conform, LinkError, type SchemaOf } from "../study-link";
import {
  defaultRibbonBase,
  ribbonLabels,
  ribbonSchema,
  studyRibbon,
  type RibbonPhysical,
  type RibbonReport,
  type RibbonStudy,
} from "./ribbon";

export type { CheckItem };

// The patch fields Go reads (engine3.SurfaceRequest), without the study's
// offset, normals, focal sheets or geodesics.
export type SurfacePatch = Pick<
  SurfaceConfig,
  | "kind"
  | "a"
  | "b"
  | "c"
  | "uMin"
  | "uMax"
  | "vMin"
  | "vMax"
  | "uSamples"
  | "vSamples"
  | "curves"
  | "reverse"
>;
export type SurfaceLevel = Pick<
  ImplicitConfig,
  "f" | "a" | "level" | "box" | "cells" | "refine"
>;

// The study's surface, frozen as the workshop opens.
export type SurfaceSource = {
  kind: "patch" | "implicit" | "ribbon";
  name?: string;
  patch?: SurfacePatch;
  implicit?: SurfaceLevel;
  ribbon?: RibbonStudy;
};

export type SurfaceTreatment = "solid" | "shell";
export type SurfaceSide = "outward" | "inward" | "symmetric";

// Bases under the places the solid touches the bed (physical.SurfaceBase).
export type SurfaceBase = {
  kind: "disk" | "ring";
  thickness: number;
  sink: number;
  margin: number;
};

// physical.SurfaceSolidRequest.
export type SurfaceSolidRequest = {
  version: 1;
  source: SurfaceSource;
  treatment: SurfaceTreatment;
  side?: SurfaceSide;
  thickness?: number;
  size: number;
  tolerance: number;
  orientation?: "study" | "auto";
  base?: SurfaceBase;
  ribbon?: RibbonPhysical;
  profile: Profile;
};

// What a study link saves of the workshop (docs/permalinks.md): the
// treatment, the shell's side and thickness (kept while a solid is
// chosen), the size and tolerance, a level set's own grid for printing
// (absent: the study's), the orientation (absent: the study's), the bases
// (absent: none), a ribbon's own settings (absent: the study's ribbon, its
// edge square), the profile's values, and whether the workshop is open.
export type SurfacePhysical = {
  version: 1;
  open?: boolean;
  treatment: SurfaceTreatment;
  side: SurfaceSide;
  thickness: number;
  size: number;
  tolerance: number;
  cells?: number;
  orientation?: "auto";
  base?: SurfaceBase;
  ribbon?: RibbonPhysical;
  profile: ProfileValues;
};

export type SurfaceMeasure = {
  min: number;
  at: [number, number, number];
  rays: number;
  found: boolean;
  reach: number;
};

// physical.SurfaceSolid, with the drawing's arrays from the worker.
export type SurfaceSolid = {
  validated: boolean;
  checks: CheckItem[];
  mesh: {
    closed: boolean;
    components: number;
    volume: number;
    area: number;
    selfIntersections: number;
    touching: number;
    pairTests: number;
  };
  source: {
    kind: "patch" | "implicit" | "ribbon";
    closed: boolean;
    seams: string[];
    poles: number;
    grid: [number, number];
    chordError: number;
    components: {
      triangles: number;
      euler: number;
      genus: number;
      closed: boolean;
      orientable: boolean;
    }[];
    inside?: "below" | "above";
  };
  treatment: SurfaceTreatment;
  side?: SurfaceSide;
  band: [number, number];
  voids: number;
  scale: number;
  dimensions: [number, number, number];
  wall: SurfaceMeasure;
  gap: SurfaceMeasure;
  volume: { mesh: number; expected: number; formula: string };
  markers: { kind: string; at: [number, number, number]; detail: string }[];
  orientation: {
    kind: "study" | "auto";
    down: [number, number, number];
    overhang: number;
    share: number;
  };
  bases: {
    kind: "disk" | "ring";
    center: [number, number];
    inner: number;
    outer: number;
    volume: number;
    contacts: number;
  }[];
  lowest: number;
  ribbon?: RibbonReport;
  settings: SurfaceSolidRequest;
  stats: {
    samples: number;
    evaluations: number;
    triangles: number;
    vertices: number;
    pairTests: number;
    rayTests: number;
    packageBytes: number;
    milliseconds: number;
    phases: {
      Source: number;
      Build: number;
      Validate: number;
      Measure: number;
      Package: number;
    };
    memory: number;
  };
  // From the worker: views on one transferred buffer.
  vertices: Float64Array;
  triangles: Int32Array;
  parts: Int32Array;
  package: Uint8Array;
};

// What a 3D study offers Make physical: its patch, level set or ribbon, as Go
// reads it, or nothing for every other study.
export function studySurface(config: SpatialConfig): SurfaceSource | undefined {
  if (config.format === "surface" && config.surface) {
    const s = config.surface;
    return {
      kind: "patch",
      patch: {
        kind: s.kind,
        a: s.a,
        b: s.b,
        c: s.c,
        uMin: s.uMin,
        uMax: s.uMax,
        vMin: s.vMin,
        vMax: s.vMax,
        uSamples: s.uSamples,
        vSamples: s.vSamples,
        curves: s.curves,
        reverse: s.reverse,
      },
    };
  }
  if (config.format === "implicit" && config.implicit) {
    const q = config.implicit;
    return {
      kind: "implicit",
      implicit: {
        f: q.f,
        a: q.a,
        level: q.level,
        box: { ...q.box },
        cells: q.cells,
        refine: q.refine,
      },
    };
  }
  const ribbon = studyRibbon(config);
  return ribbon && { kind: "ribbon", ribbon };
}

// What a study's surface is called when no example names it.
export const surfaceName = (source: SurfaceSource) =>
  source.patch
    ? surfaceNames[source.patch.kind]
    : source.ribbon
      ? "Framed ribbon"
      : "Level set";

// Whether the source can enclose a solid: a level set always (Go reports
// one that does not close), a patch when its kind's chart can close.
export const surfaceCloses = (source: SurfaceSource) =>
  source.kind === "implicit" ||
  (!!source.patch && surfaceCapabilities[source.patch.kind].physical.closes);

// A base a new choice starts with: 2.4 mm thick, the solid sunk 1.5 mm
// into it, reaching 4 mm past each contact.
export const defaultSurfaceBase: SurfaceBase = {
  kind: "disk",
  thickness: 2.4,
  sink: 1.5,
  margin: 4,
};

// A new workshop's settings: 100 mm across on the first printer; a patch
// as a 2 mm shell centered on it, within 0.05 mm, and a level set filled,
// within its grid's 0.15 mm. A ribbon is 3 mm thick and stands at its least
// overhang on a disk.
export const defaultSurfacePhysical = (
  source: SurfaceSource,
): SurfacePhysical => ({
  version: physicalVersion,
  treatment: source.kind === "implicit" ? "solid" : "shell",
  side: "symmetric",
  thickness: 2,
  size: 100,
  tolerance: source.kind === "implicit" ? 0.15 : 0.05,
  ...(source.kind === "ribbon" && {
    thickness: 3,
    size: 120,
    orientation: "auto" as const,
    base: defaultRibbonBase,
    ribbon: { holds: true },
  }),
  profile: profileValues(defaultProfiles[0]),
});

// The request Go builds the solid from: the source as frozen, with a
// level set's grid for printing, the settings, and the profile's
// citations when its id names a default.
export function surfaceRequest(
  source: SurfaceSource,
  name: string,
  p: SurfacePhysical,
): SurfaceSolidRequest {
  // A ribbon is a band centered on its sheet, whatever a study before it kept.
  const ribbon = source.kind === "ribbon";
  const shell = ribbon || p.treatment === "shell";
  return {
    version: physicalVersion,
    source: {
      kind: source.kind,
      name,
      ...(source.patch && { patch: { ...source.patch } }),
      ...(source.implicit && {
        implicit: {
          ...source.implicit,
          box: { ...source.implicit.box },
          ...(p.cells !== undefined && { cells: p.cells }),
        },
      }),
      ...(source.ribbon && { ribbon: structuredClone(source.ribbon) }),
    },
    treatment: shell ? "shell" : "solid",
    ...(shell && {
      side: ribbon ? "symmetric" : p.side,
      thickness: p.thickness,
    }),
    ...(ribbon && p.ribbon && { ribbon: { ...p.ribbon } }),
    size: p.size,
    tolerance: p.tolerance,
    ...(p.orientation && { orientation: p.orientation }),
    ...(p.base && { base: { ...p.base } }),
    profile: {
      ...structuredClone(p.profile),
      sources: structuredClone(defaultProfile(p.profile.id)?.sources ?? []),
    },
  };
}

// Each field's label, units included, by its request path: errors are
// shown under the control with that label. The source's own fields are
// the study's, frozen; only a level set's grid is the workshop's.
export function surfaceLabel(field: string): string | undefined {
  const labels: Record<string, string> = {
    treatment: "Treatment",
    side: "Wall side",
    thickness: "Wall thickness (mm)",
    size: "Size (mm)",
    tolerance: "Tolerance (mm)",
    "source.implicit.cells": "Cells for printing",
    cells: "Cells for printing",
    orientation: "Orientation",
    base: "Base",
    "base.kind": "Base",
    "base.thickness": "Base thickness (mm)",
    "base.sink": "Sink into the base (mm)",
    "base.margin": "Base margin (mm)",
    "profile.envelope.0": "Bed width (mm)",
    "profile.envelope.1": "Bed depth (mm)",
    "profile.envelope.2": "Build height (mm)",
    "profile.nozzle": "Nozzle (mm)",
    "profile.extrusionWidth": "Extrusion width (mm)",
    "profile.layerHeight": "Layer height (mm)",
    "profile.firstLayer": "First layer (mm)",
    "profile.xyDetail": "Finest wall (mm)",
    "profile.xyGap": "Finest gap (mm)",
    "profile.zDetail": "Finest height step (mm)",
    "profile.wall": "Minimum wall (mm)",
    "profile.strut": "Minimum raised line (mm)",
    "profile.floor": "Minimum floor (mm)",
    "profile.gap": "Minimum gap (mm)",
    ...Object.fromEntries(
      Object.entries(ribbonLabels).map(([k, v]) => [`ribbon.${k}`, v]),
    ),
  };
  return labels[field];
}

const profileLengths: readonly ProfileLength[] = [
  "wall",
  "strut",
  "gap",
  "floor",
  "xyDetail",
  "xyGap",
  "zDetail",
  "nozzle",
  "extrusionWidth",
  "layerHeight",
  "firstLayer",
];

// A required value left empty, or not yet a number, found before Go is
// asked, by its field; Go checks every range.
export function surfaceProblem(
  p: SurfacePhysical,
  ribbon = false,
): { field: string; message: string } | undefined {
  for (const k of ribbon ? (["width", "twist"] as const) : [])
    if (p.ribbon?.[k] !== undefined && !Number.isFinite(p.ribbon[k]))
      return { field: `ribbon.${k}`, message: "Enter a number." };
  const values: [string, number | undefined][] = [
    ["size", p.size],
    ...(ribbon || p.treatment === "shell"
      ? ([["thickness", p.thickness]] as [string, number][])
      : []),
    ["tolerance", p.tolerance],
    ...(p.base
      ? ([
          ["base.thickness", p.base.thickness],
          ["base.sink", p.base.sink],
          ["base.margin", p.base.margin],
        ] as [string, number][])
      : []),
    ...p.profile.envelope.map(
      (v, i) => [`profile.envelope.${i}`, v] as [string, number],
    ),
    ...profileLengths.map(
      (k) => [`profile.${k}`, p.profile[k]] as [string, number],
    ),
  ];
  for (const [field, v] of values)
    if (v === undefined || !Number.isFinite(v))
      return { field, message: "Enter a length in millimeters." };
  return undefined;
}

// Each control's help: the essentials first, the engine's limits stated
// (physical/surface.go and surfacebase.go, validate).
export const surfaceHelp = {
  treatment: tiered(
    "A shell of even thickness, or the solid a closed surface encloses.",
    "A solid needs the kind's whole chart, closed by its seams and poles; a patch with an open edge prints only as a shell. A closed surface's shell is sealed, with one void inside.",
  ),
  side: tiered(
    "Where the wall lies: outward, inward or centered on the surface.",
    "On a closed surface outward and inward name the sides of what it encloses; on an open sheet they follow the normal, so reversing the study's Normal moves the wall.",
  ),
  thickness: "The wall's thickness: 0.2–50 mm, at most half the size.",
  size: tiered(
    "The surface's largest extent: 10–300 mm.",
    "A shell's wall grows past it. A solid larger than the printer's bed fails the build envelope check; it is never shrunk to fit.",
  ),
  tolerance: {
    patch: tiered(
      "How far the print may stray from the surface: 0.002–1 mm.",
      "The print grid grows until its sampled error is within it, up to 250,000 samples.",
    ),
    implicit: tiered(
      "How far the print may stray from the level set: 0.002–1 mm.",
      "The level set keeps its grid's triangles; the accuracy check measures them against it, and fails when they stray further.",
    ),
  },
  cells: tiered(
    "Cells along the box's longest side: 4–128; empty is the study's.",
    "The level set's own grid for printing, at most 262,144 cells in all. A finer grid follows the surface more closely and takes longer.",
  ),
  orientation: tiered(
    "Stand the solid as the study shows it, z up, or turned to the least overhang.",
    "Overhang is the area facing down within 45° of vertical, above what rests on the bed or sinks into a base. Automatic tries 258 directions and keeps the study's unless a turn does clearly better.",
  ),
  base: tiered(
    "A disk under each place the solid touches the bed, a ring under a rim, or none.",
    "Contacts within the sink of the lowest point share a base when they are joined or within 3 mm. A ring goes only where the contact surrounds a hole; elsewhere a disk.",
  ),
  baseThickness: "The base's thickness: 0.4–20 mm.",
  sink: "Depth into the bases: 0.1–10 mm, at most the base's thickness.",
  margin: "How far each base reaches past the solid: 0–50 mm.",
  printer: tiered(
    "The bed and minimums the checks use; it never changes the solid's shape.",
    "Choosing another printer keeps the requested minimums. The printers' finest values are uncalibrated estimates. A link and the file carry every value, never only the printer's name.",
  ),
};

// The workshop's settings in a study link; Go checks every range again.
const surfaceSchema: SchemaOf<SurfacePhysical> = {
  fields: {
    version: { range: [physicalVersion, physicalVersion] },
    open: { optional: "boolean" },
    treatment: { options: { solid: true, shell: true } },
    side: { options: { outward: true, inward: true, symmetric: true } },
    thickness: { range: [0.2, 50] },
    size: { range: [10, 300] },
    tolerance: { range: [0.002, 1] },
    cells: { optional: { range: [4, 128] } },
    orientation: { optional: { options: { auto: true } } },
    base: {
      optional: {
        fields: {
          kind: { options: { disk: true, ring: true } },
          thickness: { range: [0.4, 20] },
          sink: { range: [0.1, 10] },
          margin: { range: [0, 50] },
        },
      },
    },
    ribbon: { optional: ribbonSchema },
    profile: profileLinkSchema,
  },
};
export function surfacePhysicalLink(
  value: unknown,
  path: string,
): SurfacePhysical {
  const out = conform<SurfacePhysical>(value, surfaceSchema, undefined, path);
  if (out.cells !== undefined && !Number.isInteger(out.cells))
    throw new LinkError(
      `${path}.cells`,
      `${path}.cells must be a whole number.`,
    );
  profileText(out.profile, `${path}.profile`);
  return out;
}

// A safe file name: the study's name, the treatment and size.
export const surfaceFileName = (
  name: string,
  p: SurfacePhysical,
  validated: boolean,
  ribbon = false,
) =>
  `${name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(
      /^-|-$/g,
      "",
    )}-${ribbon ? "ribbon" : p.treatment}-${readout(p.size)}mm${validated ? "" : "-not-validated"}.3mf`;
