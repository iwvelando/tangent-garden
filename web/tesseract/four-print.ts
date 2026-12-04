// Make physical for a 4D dual pair (docs/tesseracts.md, Make physical): the
// two physical readings Go makes of the study (physical/section.go and
// physical/framework.go). A one-plane section prints as the convex solid
// it is, in the section workshop (../sections/); a shadow prints as a
// framework of straight tubes, in the path workshop (../paths/). Only the
// 4D study's definition reaches a request: its rotation, projection,
// plane and selection, never its 3D camera. What is offered comes from the
// object's descriptor (objects.ts, physical).
import { objects } from "./objects";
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

// The framework's own settings (physical.FrameworkSource): which members
// print, what a crossing the shadow makes becomes, and how it rests.
export type FrameworkMembers = "cell" | "primal" | "dual" | "both";
export type FrameworkSettings = {
  members: FrameworkMembers;
  crossings: "refuse" | "join";
  rest: "study" | "hull";
};
export type FrameworkSource = FrameworkSettings & { shadow: FourRequest };
type Pair = { members: [number, number]; ids: [string, string] };
export type FrameworkCrossing = Pair & {
  kind: "crossing" | "near";
  at: [number, number, number];
  distance: number;
};
// physical.FrameworkReport: the source joints, named by the source point
// they meet at, the joints made for printing apart from them, what the
// projection adds, and the widest junction angle that fails.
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

// The 4D definition a print reads from a dual pair's study: the section
// request for one plane, or the shadow for a framework. Undefined for an
// object without Make physical, a family of planes and a stereographic
// view, which have no physical reading.
export type FourSource =
  | { kind: "section"; section: FourRequest }
  | { kind: "framework"; shadow: FourRequest };
export function fourSource(c: Config): FourSource | undefined {
  const d = objects[c.object];
  const key = d.parameterKey;
  if (!d.physical || (key !== "cell24" && key !== "cell16")) return undefined;
  const pair = c[key];
  if (!pair) return undefined;
  const base: FourRequest = {
    object: key,
    mode: c.mode,
    angles: [...c.angles] as Config["angles"],
    [key]: { selected: pair.selected, view: pair.view },
  };
  if (c.mode === "section")
    return c.count === 1
      ? { kind: "section", section: { ...base, slice: c.slice, count: 1 } }
      : undefined;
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

// What a configuration of the object is called.
export const configurationName = (
  object: "cell24" | "cell16",
  c: Configuration,
) => objects[object].physical!.configurations[c];

// The members a framework of the object may print, the selected cell's
// view first.
export const frameworkOffered = (object: "cell24" | "cell16") =>
  objects[object].physical!.framework;

// A new framework's settings: the selected cell's view from a study
// showing one cell, the first whole configuration offered from one showing
// the crystal, refusing crossings and resting on its hull.
export function defaultFramework(shadow: FourRequest): FrameworkSettings {
  const offered = frameworkOffered(shadow.object);
  const pair = shadow[shadow.object];
  return {
    members:
      pair?.view === "crystal"
        ? (offered.find((m) => m !== "cell") ?? "cell")
        : "cell",
    crossings: "refuse",
    rest: "hull",
  };
}
