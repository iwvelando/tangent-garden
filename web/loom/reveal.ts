// The complex loom's reveal: the frozen source family and its image drawn
// together, member by member in source order, each at uniform source
// parameter. It keeps exactly the entries Go returned, never interpolating
// or resampling, so a partial member stops at one computed source/image
// pair in both panes and every gap stays open. See
// mathematics.md#revealing-the-loom.
import { tiered } from "../help";
import type { LoomMarker, LoomMember, LoomResult } from "./model";

export const revealHelp = {
  motion: tiered(
    "Draw both planes thread by thread; each image point appears with its source point.",
    "Threads draw in source order at one source-parameter pace across the family. The thread being drawn is highlighted, with its newest point marked; gaps and excluded disks stay open. Stop shows the whole drawing again.",
  ),
  progress: "Seek the same reveal time used by playback and export.",
  duration:
    "0.1–3,600 seconds at uniform source-parameter pace through the threads.",
};

export type LoomReveal = {
  result: LoomResult;
  // The last revealed entry, which carries the marker while the drawing
  // grows; absent at progress 1, where the study's own marker returns.
  marker?: LoomMarker;
};

// How many of a member's entries lie at or before the front, whose family
// position is `front`: an entry at t sits at before + (t − min).
function kept(at: number[], before: number, min: number, front: number) {
  let lo = 0,
    hi = at.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (before + (at[mid] - min) <= front) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// The drawing at progress p, 0–1. Each member takes the share of p its
// returned interval max − min has of the family's total, so the front moves
// at one source-parameter pace through the whole family. Completed members
// are the returned members themselves; members the front has not reached
// are left out. A derived path's base curve, which shares the first
// member's parameter, is revealed to the same front.
export function loomReveal(result: LoomResult, p: number): LoomReveal {
  if (!(p < 1)) return { result };
  const progress = Math.max(0, p);
  const total = result.members.reduce((s, m) => s + (m.max - m.min), 0);
  const front = progress * total;
  const members: LoomMember[] = [];
  let before = 0,
    marker: LoomMarker | undefined;
  for (const m of result.members) {
    const n = kept(m.at, before, m.min, front);
    if (n === 0) break;
    if (n === m.at.length) members.push(m);
    else {
      const last = m.at[n - 1];
      members.push({
        ...m,
        at: m.at.slice(0, n),
        source: m.source.slice(0, n),
        image: m.image.slice(0, n),
        critical: m.critical.slice(0, n),
        // The gaps the front has entered.
        intervals: m.intervals.filter((g) => g.from <= last),
      });
    }
    marker = {
      member: m.id,
      parameter: m.at[n - 1],
      source: m.source[n - 1],
      image: m.image[n - 1],
      critical: m.critical[n - 1],
    };
    before += m.max - m.min;
  }
  const first = result.members[0];
  const base =
    result.base && first
      ? kept(result.base.at, 0, first.min, front)
      : undefined;
  return {
    result: {
      ...result,
      members,
      ...(result.base &&
        base !== undefined && {
          base:
            base === result.base.at.length
              ? result.base
              : {
                  at: result.base.at.slice(0, base),
                  points: result.base.points.slice(0, base),
                },
        }),
    },
    marker,
  };
}
