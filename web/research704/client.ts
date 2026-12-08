import type {
  ThreeBodyPair,
  ThreeBodyPrepared,
  ThreeBodyRequest,
  ThreeBodyTwin,
} from "../threebody/model";
import type { SpatialPrepared, SpatialRequest } from "../threebody/spatial";

export type LongRequest = {
  request?: ThreeBodyRequest;
  spatial?: SpatialRequest;
  twin?: ThreeBodyTwin;
  tolerance?: number;
};
// How far a long history has come: the fraction of its time, the steps
// attempted and the steps kept.
export type LongProgress = {
  done: boolean;
  fraction: number;
  attempts: number;
  nodes: number;
};
export type LongResult = ThreeBodyPrepared | ThreeBodyPair | SpatialPrepared;

// A long result in the study's shape: no samples, the kept steps instead.
export function conformLong(result: any, spatial: boolean): LongResult {
  const one = (h: any) => {
    h.times = [0, h.final.time];
    h.paths = [];
    h.stepErrors = [];
    if (spatial) h.space = true;
    return h;
  };
  if (result.reference) {
    one(result.reference);
    one(result.twin);
    return result;
  }
  return one(result);
}
