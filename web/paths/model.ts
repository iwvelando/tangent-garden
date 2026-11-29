// #546 research: the printable-path request and report (physical/path.go).
// Field names follow Go's JSON; bulk arrays travel as typed arrays.
import type { Profile } from "../lace/physical";

export type PathSource = {
  kind: "spatial" | "weave";
  // The spatial notebook's and the 4D notebook's own requests; the preview
  // edits only a few of their fields.
  spatial?: Record<string, unknown> & { p?: number; q?: number };
  weave?: Record<string, unknown> & {
    curves?: number;
    weave?: { alpha: number; alphaFrom: number; alphaTo: number };
  };
};
export type PathBase = { thickness: number; sink: number; margin: number };
export type PathSolidRequest = {
  version: number;
  sources: PathSource[];
  joints?: [number, number][];
  policy: "auto" | "union" | "sweep";
  size: number;
  diameter: number;
  clearance: number;
  tolerance: number;
  grid?: number;
  base?: PathBase;
  profile: Profile;
};
export type PathCase = {
  name: string;
  label: string;
  detail: string;
  request: PathSolidRequest;
  validated: boolean;
  // A plain shape kept for evidence, not offered as art.
  fixture?: boolean;
};
export type CheckItem = {
  id: string;
  label: string;
  required: boolean;
  status: "pass" | "fail" | "unresolved" | "warn";
  evidence: "exact" | "conservative" | "sampled" | "measured";
  value: number;
  limit: number;
  detail: string;
  hint?: string;
};
export type MemberReport = {
  id: string;
  source: number;
  closed: boolean;
  length: number;
  samples: number;
  error: number;
  evidence: string;
  minRadius: number;
  base: boolean;
  component: number;
};
export type PathMarker = {
  kind: string;
  at: [number, number, number];
  members: number[];
  detail: string;
};
export type PathSolid = {
  validated: boolean;
  checks: CheckItem[];
  mesh: {
    volume: number;
    area: number;
    min: [number, number, number];
    max: [number, number, number];
    components: number;
  };
  members: MemberReport[];
  excluded: string[];
  components: { members: number[]; base: boolean; volume: number }[];
  markers: PathMarker[];
  policy: "auto" | "union" | "sweep";
  scale: number;
  radius: number;
  grid: number;
  sides: number;
  baseRadius: number;
  settings: PathSolidRequest;
  stats: {
    samples: number;
    candidates: number;
    blocks: number;
    nodes: number;
    evaluations: number;
    triangles: number;
    vertices: number;
    pairTests: number;
    rayTests: number;
    gapTests: number;
    packageBytes: number;
    milliseconds: number;
    memory: number;
    phases: {
      Sample: number;
      Paths: number;
      Build: number;
      Validate: number;
      Package: number;
    };
  };
  vertices: Float64Array;
  triangles: Int32Array;
  parts: Int32Array;
  package: Uint8Array;
};
