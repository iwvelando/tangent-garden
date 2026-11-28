// #555 research: the spatial three-body history (engine/threebody's
// SpatialRequest and SpatialPrepared), behind ?research=555 only.
import type { Vec3 } from "../spatial/types";
import type { ThreeBodyTerminal } from "./model";

export type SpatialBody = { mass: number; position: Vec3; velocity: Vec3 };
export type SpatialRequest = {
  bodies: SpatialBody[];
  duration: number;
  samples: number;
};
export type SpatialCase = {
  name: string;
  title: string;
  source: string;
  planar?: string;
  bodies: SpatialBody[];
  duration: number;
  periodicity: string;
  stability: string;
  observed: string;
};
export type SpatialPrepared = {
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
    angularMomentum: Vec3;
    plane: { center: Vec3; normal: Vec3 };
    thickness: number;
    thicknessTime: number;
  };
};
