// The quaternion Julia slice research preview's request and reply
// (engine4/quaternion, cmd/wasm/quaternion.go). Research only, behind
// ?research=566: nothing here is a study link or a public interface.
import type { SpatialResult } from "../spatial/types";

export type Quat = [number, number, number, number];

export type SliceRequest = {
  c: Quat;
  // xy, xz, yz, xw, yw, zw, radians, in the 4D notebook's order.
  angles: [number, number, number, number, number, number];
  slice: number;
  window: number;
  cells: number;
  cap: number;
  level: number;
  budget: number;
  sections: number;
  // Root steps per vertex on the escape count itself; 0 interpolates.
  solve: number;
};

export type Counts = {
  escaped: number;
  interior: number;
  undecided: number;
  precision: number;
  pending: number;
  attempts: number;
  within: number;
  solving: number;
};

export type SliceSummary = {
  version: string;
  request: SliceRequest;
  plane: { origin: Quat; frame: [Quat, Quat, Quat]; normal: Quat };
  radius: number;
  trap: { center: Quat; radius: number; period: number; cycle: number } | null;
  setup: number;
  counts: Counts;
  stopped: boolean;
  spacing: number;
  vertices: number;
};

export type SliceReply = {
  slice: SliceSummary;
  spatial: SpatialResult;
  timings: { prepare: number; bytes: number };
};
