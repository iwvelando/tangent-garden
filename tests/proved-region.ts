// The reduction behind the proved-region tests of the curated topology
// events (spatial-events.spec.ts, spatial-event-catalog.spec.ts): every
// accepted sample of a lattice is compared with a story's extent on each
// axis, once, through the greatest |coordinate| the samples reach. It fails
// exactly where a matcher per sample, expect(|v|).toBeLessThanOrEqual(e),
// failed: inclusive at the bound, and on any NaN, which Math.max-style
// reductions must not drop. An empty set breaks no bound, as no matcher ran.
export type Axis = "x" | "y" | "z";
export type Point = [number, number, number];
export type Field = (x: number, y: number, z: number) => number;
const axes = ["x", "y", "z"] as const;

// Each axis's greatest |coordinate| and the first sample that reaches it;
// −∞ and null when there are no samples. A NaN coordinate is kept once seen.
export interface Reach {
  samples: number;
  axes: Record<Axis, { reached: number; at: Point | null }>;
}

// A broken bound: a sample beyond the extent, or an extent the samples fall
// short of by the slack or more. `at` is the witness, the sample that
// reaches furthest on that axis.
export interface BoundFault {
  axis: Axis;
  kind: "beyond" | "loose";
  extent: number;
  reached: number;
  at: Point | null;
}

function accumulator() {
  const reach: Reach = {
    samples: 0,
    axes: {
      x: { reached: -Infinity, at: null },
      y: { reached: -Infinity, at: null },
      z: { reached: -Infinity, at: null },
    },
  };
  const { x: rx, y: ry, z: rz } = reach.axes;
  const take = (
    r: { reached: number; at: Point | null },
    v: number,
    p: () => Point,
  ) => {
    // Replace on a greater or NaN value; never replace a NaN.
    const a = Math.abs(v);
    if (r.reached !== r.reached || a <= r.reached) return;
    r.reached = a;
    r.at = p();
  };
  return {
    reach,
    add(x: number, y: number, z: number) {
      reach.samples++;
      let point: Point | undefined;
      const p = () => (point ??= [x, y, z]);
      take(rx, x, p);
      take(ry, y, p);
      take(rz, z, p);
    },
  };
}

export function reachOf(samples: Iterable<Point>): Reach {
  const acc = accumulator();
  for (const [x, y, z] of samples) acc.add(x, y, z);
  return acc.reach;
}

// The reach of the samples of xs × ys × zs (in that nesting order) that the
// field does not put above c: F > c rejects a sample, so F = c, and a NaN
// field value, are accepted.
export function latticeReach(
  field: Field,
  c: number,
  xs: readonly number[],
  ys: readonly number[] = xs,
  zs: readonly number[] = xs,
): Reach {
  const acc = accumulator();
  for (const x of xs)
    for (const y of ys)
      for (const z of zs) if (!(field(x, y, z) > c)) acc.add(x, y, z);
  return acc.reach;
}

// The bounds the reach breaks: beyond when |v| ≤ e fails for its furthest
// sample (vacuous without samples), loose when e − reached < slack fails
// (always, without samples).
export function boundFaults(
  reach: Reach,
  extent: Record<Axis, number>,
  slack: number | Record<Axis, number>,
): BoundFault[] {
  const faults: BoundFault[] = [];
  for (const axis of axes) {
    const { reached, at } = reach.axes[axis],
      e = extent[axis],
      s = typeof slack === "number" ? slack : slack[axis];
    if (at !== null && !(reached <= e))
      faults.push({ axis, kind: "beyond", extent: e, reached, at });
    if (!(e - reached < s))
      faults.push({ axis, kind: "loose", extent: e, reached, at });
  }
  return faults;
}
