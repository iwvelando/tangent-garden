// Three bodies in space: the Newtonian problem of three point masses in
// three dimensions, G = 1 (engine/threebody's SpatialRequest and
// SpatialPrepared; see docs/mathematics.md#three-bodies-in-space). The
// same driver integrates the plane, so the planar study's terminal reasons,
// budgets and sample plan mean the same here.
import type { Vec3 } from "../spatial/types";
import type { ThreeBodyTerminal } from "./model";
import type { Agreement } from "./print";

export type SpatialBody = { mass: number; position: Vec3; velocity: Vec3 };
export type SpatialBodies = [SpatialBody, SpatialBody, SpatialBody];
export type SpatialRequest = {
  bodies: SpatialBody[];
  duration: number;
  samples: number;
};
// One spatial reference configuration (engine/threebody.SpatialCase), in
// the planar study's units. planar names the planar case it derives from;
// an embedded case is that planar case at z = 0, unchanged.
export type SpatialCase = {
  name: string;
  title: string;
  source: string;
  planar?: string;
  embedded?: boolean;
  bodies: SpatialBodies;
  duration: number;
  periodicity: string;
  stability: string;
  observed: string;
  agreement?: Agreement[];
};
export type SpatialPrepared = {
  // #704 research: a long history's kept steps, in place of samples.
  kept?: Float64Array;
  space?: boolean;
  times: number[];
  available: number;
  paths: { positions: Vec3[]; velocities: Vec3[] }[];
  stepErrors: number[];
  final: { time: number; positions: Vec3[]; velocities: Vec3[] };
  terminal: ThreeBodyTerminal;
  accepted: number;
  rejected: number;
  attempts: number;
  diagnostics: {
    energy: number;
    energyError: number;
    momentumError: number;
    angularError: number;
    centerError: number;
    closest: number;
    closestTime: number;
    stepError: number;
    tolerance: number;
    floor: number;
    retainedBytes: number;
    // About the center of mass, at the start.
    angularMomentum: Vec3;
    // The history's best-fit plane, and the farthest any body is from it.
    plane: { center: Vec3; normal: Vec3 };
    thickness: number;
    thicknessTime: number;
  };
};
