// Make physical for a 4D dual pair's section (physical/section.go): one
// plane's true section of the primal or the dual, printed as the convex
// solid it is, optionally on a disk base. The request and report Go
// exchanges with the workshop, the settings a study link carries, and the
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
import { defaultSurfaceBase, type SurfaceBase } from "../surfaces/model";
import { conform, type SchemaOf } from "../study-link";
import {
  configurationName,
  type Configuration,
  type FourRequest,
} from "../tesseract/four-print";

export type { CheckItem, Configuration };

// A disk under the solid's contact (physical.SurfaceBase): a convex
// section's contact surrounds no hole, so it is never a ring.
export type SectionBase = SurfaceBase & { kind: "disk" };

// physical.SectionSolidRequest.
export type SectionSolidRequest = {
  version: 1;
  source: { name?: string; section: FourRequest; configuration: Configuration };
  size: number;
  orientation?: "study" | "auto";
  base?: SectionBase;
  profile: Profile;
};

// What a study link saves of the workshop (docs/permalinks.md): the
// configuration whose section prints, the size, the orientation (absent:
// the study's), the base (absent: none), the profile's values, and
// whether the workshop is open.
export type SectionPhysical = {
  version: 1;
  open?: boolean;
  configuration: Configuration;
  size: number;
  orientation?: "auto";
  base?: SectionBase;
  profile: ProfileValues;
};

// physical.SectionSolid, with the drawing's arrays from the worker.
export type SectionSolid = {
  validated: boolean;
  checks: CheckItem[];
  mesh: { volume: number; area: number; components: number };
  section: {
    id: string;
    object: "cell24" | "cell16";
    configuration: Configuration;
    angles: number[];
    level: number;
    dimension: number;
    vertices: number;
    edges: number;
    facets: number;
    origins: [number, number][];
    vertexCells: number[][];
    facetVertices: number[][];
    facetCells: number[][];
    band: number;
  };
  scale: number;
  rotation: number[][];
  offset: [number, number, number];
  dimensions: [number, number, number];
  width: { min: number; direction: [number, number, number] };
  shortest: number;
  orientation: {
    kind: "study" | "auto";
    facet: number;
    cells: number[];
    overhang: number;
    share: number;
    candidates: number[];
  };
  bases: {
    kind: "disk";
    center: [number, number];
    inner: number;
    outer: number;
    volume: number;
    contacts: number;
  }[];
  lowest: number;
  markers: { kind: string; at: [number, number, number]; detail: string }[];
  settings: SectionSolidRequest;
  stats: {
    triangles: number;
    pairTests: number;
    packageBytes: number;
    milliseconds: number;
    memory: number;
  };
  // From the worker: views on one transferred buffer. Parts holds each
  // triangle's facet, and the section's facet count for a base's.
  vertices: Float64Array;
  triangles: Int32Array;
  parts: Int32Array;
  package: Uint8Array;
};

// A base a new choice starts with: the surface workshop's, 2.4 mm thick,
// the solid sunk 1.5 mm into it, reaching 4 mm past the contact.
export const defaultSectionBase: SectionBase = {
  ...defaultSurfaceBase,
  kind: "disk",
};

// A new workshop's settings: the primal's section, 80 mm across, resting
// on the facet with the least overhang, on the first printer.
export const defaultSectionPhysical = (): SectionPhysical => ({
  version: physicalVersion,
  configuration: "primal",
  size: 80,
  orientation: "auto",
  profile: profileValues(defaultProfiles[0]),
});

// The request Go builds the solid from: the section as frozen, the
// settings, and the profile's citations when its id names a default.
export function sectionRequest(
  section: FourRequest,
  name: string,
  p: SectionPhysical,
): SectionSolidRequest {
  return {
    version: physicalVersion,
    source: {
      name,
      section: structuredClone(section),
      configuration: p.configuration,
    },
    size: p.size,
    ...(p.orientation && { orientation: p.orientation }),
    ...(p.base && { base: { ...p.base } }),
    profile: {
      ...structuredClone(p.profile),
      sources: structuredClone(defaultProfile(p.profile.id)?.sources ?? []),
    },
  };
}

// Each field's label, units included, by its request path: errors are
// shown under the control with that label. The section's own fields are
// the study's, frozen.
export function sectionLabel(field: string): string | undefined {
  const labels: Record<string, string> = {
    "source.configuration": "Section of",
    size: "Size (mm)",
    orientation: "Orientation",
    base: "Base",
    "base.kind": "Base",
    "base.thickness": "Base thickness (mm)",
    "base.sink": "Sink into the base (mm)",
    "base.margin": "Base margin (mm)",
    "profile.envelope.0": "Bed width (mm)",
    "profile.envelope.1": "Bed depth (mm)",
    "profile.envelope.2": "Build height (mm)",
    "profile.wall": "Minimum wall (mm)",
    "profile.xyDetail": "Finest wall (mm)",
  };
  return labels[field];
}

// The profile's fields the workshop shows: the wall the least width needs.
export const sectionMinimums: ProfileLength[] = ["wall", "xyDetail"];

// A required value left empty, or not yet a number, found before Go is
// asked, by its field; Go checks every range.
export function sectionProblem(
  p: SectionPhysical,
): { field: string; message: string } | undefined {
  const values: [string, number | undefined][] = [
    ["size", p.size],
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
    ...sectionMinimums.map(
      (k) => [`profile.${k}`, p.profile[k]] as [string, number],
    ),
  ];
  for (const [field, v] of values)
    if (v === undefined || !Number.isFinite(v))
      return { field, message: "Enter a length in millimeters." };
  return undefined;
}

// Each control's help: the essentials first, the engine's limits stated
// (physical/section.go and surfacebase.go, validate).
export const sectionHelp = {
  configuration: (object: "cell24" | "cell16") =>
    tiered(
      `Print the ${configurationName(object, "primal")}'s section or the ${configurationName(object, "dual")}'s, cut by the study's plane.`,
      "Both lie in the same plane at the same offset. A plane that misses the chosen one, or only touches it at a point, an edge or a face, is refused: none of those is a volume.",
    ),
  size: tiered(
    "The solid's largest extent as it stands on the bed: 10–300 mm.",
    "Its proportions are the section's own. A solid larger than the printer's bed fails the build volume check; it is never shrunk to fit.",
  ),
  orientation: tiered(
    "Stand the solid as the study shows it, z up, or on the facet with the least overhang.",
    "Overhang is the area of facets facing down within 45° of vertical. Where facets tie, the larger one rests on the bed.",
  ),
  base: tiered(
    "A disk under the facet, edge or corner the solid stands on, or none.",
    "The solid sinks into the disk, an exact second part of the file that the slicer joins to it. A convex section's contact surrounds no hole, so it never needs a ring.",
  ),
  baseThickness: "The base's thickness: 0.4–20 mm.",
  sink: "Depth into the base: 0.1–10 mm, at most the base's thickness.",
  margin: "How far the base reaches past the contact: 0–50 mm.",
  printer: tiered(
    "The bed and minimums the checks use; it never changes the solid's shape.",
    "Choosing another printer keeps the requested minimums. The printers' finest values are uncalibrated estimates. A link and the file carry every value, never only the printer's name.",
  ),
};

// The workshop's settings in a study link; Go checks every range again.
const sectionSchema: SchemaOf<SectionPhysical> = {
  fields: {
    version: { range: [physicalVersion, physicalVersion] },
    open: { optional: "boolean" },
    configuration: { options: { primal: true, dual: true } },
    size: { range: [10, 300] },
    orientation: { optional: { options: { auto: true } } },
    base: {
      optional: {
        fields: {
          kind: { options: { disk: true } },
          thickness: { range: [0.4, 20] },
          sink: { range: [0.1, 10] },
          margin: { range: [0, 50] },
        },
      },
    },
    profile: profileLinkSchema,
  },
};
export function sectionPhysicalLink(
  value: unknown,
  path: string,
): SectionPhysical {
  const out = conform<SectionPhysical>(value, sectionSchema, undefined, path);
  profileText(out.profile, `${path}.profile`);
  return out;
}

// A safe file name: the study's name, the configuration and size.
export const sectionFileName = (
  name: string,
  object: "cell24" | "cell16",
  p: SectionPhysical,
  validated: boolean,
) =>
  `${[name, configurationName(object, p.configuration), "section"]
    .join(" ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(
      /^-|-$/g,
      "",
    )}-${readout(p.size)}mm${validated ? "" : "-not-validated"}.3mf`;
