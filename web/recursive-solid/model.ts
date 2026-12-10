// Research preview (#564): a finite Menger generation printed as a solid
// (physical/recursive.go). The request and report Go exchanges with the
// preview, its controls' labels and help. Only `?research=564` opens it;
// no study link carries it.
import { tiered } from "../help";
import {
  defaultProfile,
  defaultProfiles,
  physicalVersion,
  profileValues,
  type CheckItem,
  type Profile,
  type ProfileLength,
  type ProfileValues,
} from "../lace/physical";
import { readout } from "../number-format";
import { defaultSurfaceBase, type SurfaceBase } from "../surfaces/model";

export type { CheckItem };

// recursive.MaxDepth.
export const maxDepth = 4;

export type RecursiveBase = SurfaceBase & { kind: "disk" };
export type Stance = "face" | "corner";

// physical.RecursiveSolidRequest.
export type RecursiveSolidRequest = {
  version: 1;
  source: { name?: string; family: "menger"; depth: number };
  size: number;
  orientation?: Stance;
  base?: RecursiveBase;
  profile: Profile;
};

// The preview's settings.
export type RecursiveSettings = {
  depth: number;
  size: number;
  orientation: Stance;
  base?: RecursiveBase;
  profile: ProfileValues;
};

// physical.RecursiveSolid, with the drawing's arrays from the worker.
export type RecursiveSolid = {
  validated: boolean;
  checks: CheckItem[];
  mesh: {
    volume: number;
    area: number;
    components: number;
    pairTests: number;
  };
  construction: {
    family: string;
    generator: string;
    depth: number;
    cells: number;
    squares: number;
    vertices: number;
    genus: number;
    cell: number;
  };
  dimensions: [number, number, number];
  orientation: {
    kind: Stance;
    contact: number;
    overhang: number;
    share: number;
    bridge: number;
  };
  bases: { kind: "disk"; outer: number; contacts: number }[];
  lowest: number;
  stats: {
    triangles: number;
    pairTests: number;
    packageBytes: number;
    milliseconds: number;
    phases: [number, number, number, number];
    memory: number;
  };
  // From the worker: views on one transferred buffer. Parts holds each
  // triangle's generation, depth + 1 for a base's.
  vertices: Float64Array;
  triangles: Int32Array;
  parts: Int32Array;
  package: Uint8Array;
};

// A corner sinks deeper than a surface's contact, so its section, an
// equilateral triangle of circumradius sink·√2, is a stronger joint.
export const defaultRecursiveBase: RecursiveBase = {
  ...defaultSurfaceBase,
  kind: "disk",
  sink: 3,
  thickness: 4,
  margin: 10,
};

// The preview opens on generation 3, an 81 mm cube (3 mm cells), standing
// on its corner on a disk.
export const defaultRecursiveSettings = (): RecursiveSettings => ({
  depth: 3,
  size: 81,
  orientation: "corner",
  base: { ...defaultRecursiveBase },
  profile: profileValues(defaultProfiles[0]),
});

export function recursiveRequest(p: RecursiveSettings): RecursiveSolidRequest {
  return {
    version: physicalVersion,
    source: {
      name: `Menger construction, generation ${p.depth}`,
      family: "menger",
      depth: p.depth,
    },
    size: p.size,
    orientation: p.orientation,
    ...(p.base && { base: { ...p.base } }),
    profile: {
      ...structuredClone(p.profile),
      sources: structuredClone(defaultProfile(p.profile.id)?.sources ?? []),
    },
  };
}

export function recursiveLabel(field: string): string | undefined {
  const labels: Record<string, string> = {
    "source.depth": "Generation",
    size: "Cube edge (mm)",
    orientation: "Stand on",
    "base.kind": "Base",
    "base.thickness": "Base thickness (mm)",
    "base.sink": "Sink into the base (mm)",
    "base.margin": "Base margin (mm)",
    "profile.envelope.0": "Bed width (mm)",
    "profile.envelope.1": "Bed depth (mm)",
    "profile.envelope.2": "Build height (mm)",
    "profile.wall": "Minimum wall (mm)",
    "profile.gap": "Minimum gap (mm)",
    "profile.xyDetail": "Finest wall (mm)",
    "profile.xyGap": "Finest gap (mm)",
  };
  return labels[field];
}

export const recursiveMinimums: ProfileLength[] = [
  "wall",
  "gap",
  "xyDetail",
  "xyGap",
];

export function recursiveProblem(
  p: RecursiveSettings,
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
    ...recursiveMinimums.map(
      (k) => [`profile.${k}`, p.profile[k]] as [string, number],
    ),
  ];
  for (const [field, v] of values)
    if (v === undefined || !Number.isFinite(v))
      return { field, message: "Enter a length in millimeters." };
  return undefined;
}

export const recursiveHelp = {
  depth: tiered(
    `How many times the cube is cut and its center and face-center cells removed: 0–${maxDepth}.`,
    "Generation n keeps 20ⁿ cells; each costs twenty times the last. Generation 5 runs out of the browser engine's memory while checking its 13 million triangles.",
  ),
  size: tiered(
    "The cube's edge; one cell is the edge divided by 3 for each generation.",
    "The thinnest web and the narrowest channel are both one cell, so the profile's wall and gap set the smallest cube a generation prints at. Above 0 and at most 2,000 mm.",
  ),
  orientation: tiered(
    "On a face, as constructed, or on a corner with the body diagonal vertical.",
    "On a face, the tunnels' ceilings face straight down and need bridges or supports. On a corner every face leans 54.7° from the horizontal, so none overhangs past 45°, but the corner needs a base.",
  ),
  base: tiered(
    "A disk under the corner or face the solid stands on, or none.",
    "The solid sinks into the disk, an exact second part of the file that the slicer joins to it.",
  ),
  baseThickness: "The base's thickness: 0.4–20 mm.",
  sink: "Depth into the base: 0.1–10 mm, at most the base's thickness.",
  margin: "How far the base reaches past the contact: 0–50 mm.",
  printer: tiered(
    "The bed and minimums the checks use; it never changes the solid's shape.",
    "Choosing another printer keeps the requested minimums. The printers' finest values are uncalibrated estimates.",
  ),
};

export const recursiveFileName = (p: RecursiveSettings, validated: boolean) =>
  `menger-generation-${p.depth}-${readout(p.size)}mm-${p.orientation}${validated ? "" : "-not-validated"}.3mf`;
