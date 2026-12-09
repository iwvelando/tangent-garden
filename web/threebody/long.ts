// Long histories in transport: those past 100 time units, which the worker
// follows in slices and whose kept steps come back in place of samples
// (kept.ts). Read by the engine client, so it imports nothing.

// The longest history sampled evenly (engine/threebody's sampledDuration).
export const sampledDuration = 100;
export const isLong = (q: { duration: number }) => q.duration > sampledDuration;

// How far a long history has come (engine/threebody.Progress): the fraction
// of its integration done and the steps attempted.
export type FollowProgress = {
  done: boolean;
  fraction: number;
  attempts: number;
};

// A result's kept steps as floats. They arrive so beside the JSON
// (lifted.ts); the few of a history that stops at once arrive within it.
export function conformKept<T extends { kept?: Float64Array | number[] }>(
  h: T,
): T {
  if (Array.isArray(h.kept)) h.kept = Float64Array.from(h.kept);
  return h;
}
