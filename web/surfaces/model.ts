// #548 research: printable surfaces (physical/surface.go). The request and
// report mirror Go's SurfaceSolidRequest and SurfaceSolid; Go checks
// every limit.
import type { CheckItem, Profile } from "../lace/physical";
import type { SurfaceConfig, ImplicitConfig } from "../spatial/types";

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

export type SurfaceSource = {
  kind: "patch" | "implicit";
  name?: string;
  patch?: SurfacePatch;
  implicit?: SurfaceLevel;
};

export type SurfaceSolidRequest = {
  version: 1;
  source: SurfaceSource;
  treatment: "solid" | "shell";
  side?: "outward" | "inward" | "symmetric";
  thickness?: number;
  size: number;
  tolerance: number;
  orientation?: "study" | "auto";
  base?: SurfaceBase;
  profile: Profile;
};

// Bases under the places the solid touches the bed (physical.SurfaceBase).
export type SurfaceBase = {
  kind: "disk" | "ring";
  thickness: number;
  sink: number;
  margin: number;
};
export const defaultBase: SurfaceBase = {
  kind: "disk",
  thickness: 2.4,
  sink: 1.5,
  margin: 4,
};

export type SurfaceCase = {
  name: string;
  label: string;
  detail: string;
  request: SurfaceSolidRequest;
  validated: boolean;
  fixture?: boolean;
  refused?: boolean;
};

export type SurfaceMeasure = {
  min: number;
  at: [number, number, number];
  rays: number;
  found: boolean;
  reach: number;
};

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
    kind: "patch" | "implicit";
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
  treatment: "solid" | "shell";
  side?: string;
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

// A 3D study the research can print: its patch or level set, as Go reads
// it, or nothing for every other study.
export function studySurface(config: {
  format: string;
  surface?: SurfaceConfig;
  implicit?: ImplicitConfig;
}): SurfaceSource | undefined {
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
  return undefined;
}

// What a request path is called beside its control.
export const surfaceLabels: Record<string, string> = {
  treatment: "Treatment",
  side: "Wall side",
  thickness: "Wall thickness (mm)",
  size: "Size (mm)",
  tolerance: "Tolerance (mm)",
  orientation: "Orientation",
  "base.kind": "Base",
  "base.thickness": "Base thickness (mm)",
  "base.sink": "Sink into the base (mm)",
  "base.margin": "Base margin (mm)",
  "source.patch.a": "Shape a",
  "source.patch.b": "Shape b",
  "source.patch.c": "Shape c",
  "source.patch.uMin": "u from",
  "source.patch.uMax": "u to",
  "source.patch.vMin": "v from",
  "source.patch.vMax": "v to",
  "source.implicit.level": "Level c",
  "source.implicit.a": "Shape a",
  "source.implicit.cells": "Cells",
  "source.implicit.refine": "Refinement levels",
};

// Each kind's shape parameters, as the notebook names them.
export const patchShape: Record<
  SurfacePatch["kind"],
  { a?: string; b?: string; c?: string }
> = {
  ellipsoid: { a: "Semi-axis a", b: "Semi-axis b", c: "Semi-axis c" },
  torus: { a: "Major radius R", b: "Minor radius r" },
  cylinder: { a: "Semi-axis a", b: "Semi-axis b" },
  paraboloid: { a: "Curvature k₁", b: "Curvature k₂" },
  monkey: { a: "Height k" },
  "helicoid-catenoid": { a: "Scale s", b: "Associate angle θ" },
};
