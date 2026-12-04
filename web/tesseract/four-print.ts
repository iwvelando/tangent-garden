// #550 research: the two physical readings of a 4D dual pair, as Go reads
// them (physical/section.go, physical/framework.go). A true section prints
// as the convex solid it is; a shadow prints as a framework of straight
// tubes through the path builder. Only the 4D study's definition reaches a
// request: its rotation, projection, plane and selection, never its 3D
// camera. Nothing here is linked or saved with a study.
import type { Profile } from "../lace/physical";
import type { CheckItem, PathSolidRequest } from "../paths/model";
import type { Config } from "./types";

export type FourRequest = Pick<Config, "mode" | "angles"> & {
  object: "cell24" | "cell16";
  distance?: number;
  slice?: number;
  count?: number;
  spread?: number;
  cell24?: Config["cell24"];
  cell16?: Config["cell16"];
};
export type Configuration = "primal" | "dual";
export type SectionSolidRequest = {
  version: 1;
  source: { name?: string; section: FourRequest; configuration: Configuration };
  size: number;
  orientation?: "study" | "auto";
  profile: Profile;
};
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
  settings: SectionSolidRequest;
  stats: {
    triangles: number;
    pairTests: number;
    packageBytes: number;
    milliseconds: number;
    memory: number;
  };
  vertices: Float64Array;
  triangles: Int32Array;
  // Each triangle's facet.
  parts: Int32Array;
  package: Uint8Array;
};

export type FrameworkMembers = "cell" | "primal" | "dual" | "both";
export type FrameworkSource = {
  shadow: FourRequest;
  members: FrameworkMembers;
  crossings: "refuse" | "join";
  rest?: "study" | "hull";
};
type Pair = { members: [number, number]; ids: [string, string] };
export type FrameworkCrossing = Pair & {
  kind: "crossing" | "near";
  at: [number, number, number];
  distance: number;
};
export type FrameworkReport = {
  source: number;
  object: "cell24" | "cell16";
  projection: "orthographic" | "perspective";
  distance?: number;
  angles: number[];
  show: FrameworkMembers;
  policy: "refuse" | "join";
  rest: "study" | "hull";
  rotation: number[][];
  joints: (Pair & { point: string })[];
  manufactured: FrameworkCrossing[];
  crossings: FrameworkCrossing[];
  coincidences: {
    kind:
      "point" | "vertices" | "edges" | "vertex-edge" | "crossing" | "overlap";
    ids: string[];
    points?: string[];
    at: [number, number, number];
    members: number[];
  }[];
  junction: { angle: number; at: [number, number, number]; members: number[] };
};

export type FourCase = {
  name: string;
  label: string;
  detail: string;
  kind: "section" | "framework";
  section?: SectionSolidRequest;
  path?: PathSolidRequest;
  validated: boolean;
  fixture?: boolean;
  refused?: boolean;
};

// The 4D definition a print reads from a dual pair's study: the section
// request for a plane, or the shadow for a framework. Undefined for any
// other object; a family of planes is sent as it is, for Go to refuse.
export type FourSource =
  | { kind: "section"; section: FourRequest }
  | { kind: "framework"; shadow: FourRequest };
export function fourSource(c: Config): FourSource | undefined {
  if (c.object !== "cell24" && c.object !== "cell16") return undefined;
  const pair = c.object === "cell24" ? c.cell24 : c.cell16;
  if (!pair) return undefined;
  const base: FourRequest = {
    object: c.object,
    mode: c.mode,
    angles: [...c.angles] as Config["angles"],
    [c.object]: { ...pair },
  };
  if (c.mode === "section")
    return {
      kind: "section",
      section: { ...base, slice: c.slice, count: c.count, spread: c.spread },
    };
  if (c.mode === "orthographic" || c.mode === "perspective")
    return {
      kind: "framework",
      shadow: {
        ...base,
        ...(c.mode === "perspective" && { distance: c.distance }),
      },
    };
  return undefined;
}

// What a configuration is called, by object.
export const configurationName = (
  object: "cell24" | "cell16",
  c: Configuration,
) =>
  ({
    cell24: { primal: "24-cell", dual: "dual 24-cell" },
    cell16: { primal: "tesseract", dual: "16-cell" },
  })[object][c];
