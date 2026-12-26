// A curve that rises with its own curvature (#776; physical/turns.go): the
// report Go returns with its readings, the point followed along it, and the
// words for both. The setting is the climb's own (climb.ts, Climb.turns).
import { tiered } from "../help";
import { plural, readout } from "../number-format";

// By how sharply the curve turns, or how sharply and which way.
export type TurnReading = "magnitude" | "signed";

// physical.TurnReport: curvatures in 1 over the study's unit, positive where
// the curve turns left as its parameter grows.
export type TurnReport = {
  reading: TurnReading;
  full: number;
  automatic: boolean;
  // The whole turning over the length.
  even: number;
  // The sharpest turn each way that the plaque shows.
  left: number;
  right: number;
  // A straight stretch's top, in millimeters above the bed.
  neutral: number;
  length: number;
  // The shares of the curve past full height, and with no curvature.
  cut: number;
  straight: number;
  count: number;
  places?: {
    kind: "cusp" | "corner" | "jump" | "unresolved";
    member: number;
    at: [number, number];
    t: number;
    open?: boolean;
  }[];
  // Each member's readings in trace, from one to before another.
  members: { index: number; trace: [number, number] }[];
  // x, y, the curve's own top, the highest stretch's there, the curvature, the
  // parameter and the solid's own top, for each reading; NaN between pieces and where there is no curvature.
  trace?: Float64Array;
};
const values = 7;

export type TurnPoint = {
  x: number;
  y: number;
  top: number;
  over: number;
  // The solid's own top there, which a step's profile can raise or cut (#948).
  surface: number;
  curvature: number;
  t: number;
  member: number;
  // How far along the drawn curve it lies, 0–1.
  along: number;
};

// A reading's top before landings cut it, between the two rises.
export const smoothTop = (
  r: TurnReport,
  curvature: number,
  low: number,
  high: number,
) => {
  const q = curvature / r.full;
  return (
    low +
    (high - low) *
      (r.reading === "signed"
        ? (1 + Math.max(-1, Math.min(1, q))) / 2
        : Math.min(1, Math.abs(q)))
  );
};

// The readings as places along the curve, end to end: how far each lies from
// the start, in millimeters, gaps leaving no length. Worked out once a solid.
export type TurnTrack = { along: Float64Array; length: number };
export function turnTrack(r: TurnReport): TurnTrack {
  const n = (r.trace?.length ?? 0) / values;
  const along = new Float64Array(n);
  let sum = 0;
  for (let i = 1; i < n; i++) {
    const step = Math.hypot(
      r.trace![values * i] - r.trace![values * (i - 1)],
      r.trace![values * i + 1] - r.trace![values * (i - 1) + 1],
    );
    if (!Number.isNaN(step)) sum += step;
    along[i] = sum;
  }
  return { along, length: sum };
}

const reading = (r: TurnReport, track: TurnTrack, i: number): TurnPoint => {
  const [x, y, top, over, curvature, t, surface] = r.trace!.subarray(
    values * i,
    values * (i + 1),
  );
  return {
    x,
    y,
    top,
    over,
    surface,
    curvature,
    t,
    member:
      r.members.find((m) => i >= m.trace[0] && i < m.trace[1])?.index ?? 0,
    along: track.length ? track.along[i] / track.length : 0,
  };
};

// The reading nearest a share of the way along, or the sharpest turn's where
// none has been picked.
export function turnPoint(
  r: TurnReport,
  track: TurnTrack,
  share: number | undefined,
): TurnPoint | undefined {
  const n = track.along.length;
  if (!n) return undefined;
  const at = (i: number) => r.trace![values * i + 4];
  let best = -1;
  if (share === undefined) {
    for (let i = 0; i < n; i++)
      if (
        !Number.isNaN(at(i)) &&
        (best < 0 || Math.abs(at(i)) > Math.abs(at(best)))
      )
        best = i;
  } else {
    const want = share * track.length;
    let lo = 0,
      hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (track.along[mid] < want) lo = mid + 1;
      else hi = mid;
    }
    if (
      lo > 0 &&
      want - track.along[lo - 1] < track.along[lo] - want &&
      !Number.isNaN(at(lo - 1))
    )
      lo--;
    // Off a gap, onto the reading beside it.
    while (lo < n - 1 && Number.isNaN(at(lo))) lo++;
    while (lo > 0 && Number.isNaN(at(lo))) lo--;
    best = lo;
  }
  return best < 0 ? undefined : reading(r, track, best);
}

const mm = (v: number) => `${readout(v, 3)} mm`;

// What a point followed shows: where it is, how it turns and how high that
// stands it.
export function turnText(
  r: TurnReport,
  p: TurnPoint,
  // The member's name, where there are several curves.
  of?: string,
): string {
  const k = Math.abs(p.curvature);
  const where = `At t = ${readout(p.t, 4)}${of ? ` on ${of}` : ""}`;
  const way = p.curvature > 0 ? "left" : "right";
  const turns = k
    ? `the curve turns ${way} with curvature ${readout(k, 3)}, a radius of ${readout(1 / k, 3)}`
    : "the curve runs straight, with no curvature";
  const off = p.top - r.neutral;
  const stands =
    r.reading === "signed"
      ? Math.abs(off) < 5e-4
        ? `, at the neutral height, ${mm(p.top)}.`
        : `. It stands ${mm(p.top)} high, ${mm(Math.abs(off))} ${off > 0 ? "above" : "below"} neutral.`
      : `. It stands ${mm(p.top)} high.`;
  const past =
    k > r.full * (1 + 1e-6) ? " It is past full height, cut off level." : "";
  const covered =
    p.over > p.top + 0.03
      ? ` A higher stretch stands over it here, at ${mm(p.over)}.`
      : Math.abs(p.surface - p.top) > 0.03
        ? ` A step's slope makes it ${mm(p.surface)} here.`
        : "";
  return `${where} ${turns}${stands}${past}${covered}`;
}

// What the places without curvature are, for the note beside their marks.
export function placesText(r: TurnReport): string | undefined {
  if (!r.count) return undefined;
  const names = {
    cusp: ["cusp", "cusps"],
    corner: ["corner", "corners"],
    jump: ["jump in curvature", "jumps in curvature"],
    unresolved: ["unresolved place", "unresolved places"],
  } as const;
  const kinds = (Object.keys(names) as (keyof typeof names)[])
    .map((k) => {
      const n = r.places!.filter((p) => p.kind === k).length;
      return n ? plural(n, names[k][0], names[k][1]) : "";
    })
    .filter(Boolean);
  return `${kinds.join(", ")} marked: curvature has no value there, unlike on a straight stretch, where it is 0. Each side keeps its own height.`;
}

// Where the curve stands, for the report.
export function turnTops(
  r: TurnReport,
  rest: number,
  framed: boolean,
  landings?: number,
) {
  const full = `${readout(r.full, 4)} (a radius of ${readout(1 / r.full, 4)})`;
  const frame = framed ? ", with the frame" : "";
  const cut = r.cut
    ? ` ${readout(100 * r.cut, 2)}% of the curve turns more sharply and is cut off level.`
    : "";
  const how =
    r.reading === "signed"
      ? `Straight stretches stand at the neutral ${mm(r.neutral)}${frame}; left turns rise above it and right turns sink below, in proportion up to a curvature of ${full}.`
      : `Straight stretches stand at ${mm(r.neutral)}${frame}, and the curve rises in proportion to how sharply it turns, up to a curvature of ${full}.`;
  const steps = landings
    ? ` Heights take the nearest of ${plural(landings, "landing")}.`
    : "";
  return `${how}${cut}${steps} The floor's top is at ${readout(rest)} mm.`;
}

// Heights along the whole curve, end to end, as the section draws them: the
// surface's as closed shapes, one for each piece, and the curve's own line. X
// and Y place a share of the way along and a height.
export function turnSection(
  r: TurnReport,
  track: TurnTrack,
  X: (along: number) => number,
  Y: (z: number) => number,
): { surface: string; own: string } {
  const n = track.along.length;
  // A hundredth of the drawing's own units.
  const near = (v: number) => Math.round(v * 100) / 100;
  // More points than the drawing has columns say nothing more.
  const every = Math.max(1, Math.floor(n / 4000));
  let surface = "",
    own = "",
    from = -1,
    last = "";
  const close = () => {
    if (from >= 0) surface += `L${last} ${Y(0)}Z`;
    from = -1;
  };
  for (let i = 0; i < n; i++) {
    const top = r.trace![values * i + 2];
    if (Number.isNaN(top)) {
      close();
      continue;
    }
    const ends = i + 1 >= n || Number.isNaN(r.trace![values * (i + 1) + 2]);
    if (from >= 0 && !ends && i % every) continue;
    const x = String(near(X(track.along[i] / track.length)));
    const y = near(Y(r.trace![values * i + 6]));
    if (from < 0) surface += `M${x} ${Y(0)}`;
    surface += `L${x} ${y}`;
    own += `${from < 0 ? "M" : "L"}${x} ${near(Y(top))}`;
    from = i;
    last = x;
  }
  close();
  return { surface, own };
}

export const turnHelp = {
  reading: {
    magnitude: "Sharper turns stand higher, whichever way they go.",
    signed:
      "Left turns stand above the neutral height, right turns below it, as the curve's parameter grows.",
  },
  low: tiered(
    "The curve's least rise: above 0, at most 20 mm.",
    "By magnitude, straight stretches and the frame stand here. Signed, the sharpest right turns do, so there is always material under them.",
  ),
  high: tiered(
    "The rise at full curvature: above the low, at most 2,000 mm.",
    "Signed, left turns reach it, and straight stretches and the frame stand halfway between the two rises.",
  ),
  full: tiered(
    "The curvature at full height, 1 over the radius; empty is automatic.",
    "In 1 over the study's unit, above 0. Automatic is the sharpest turn, or four times the even curvature, the whole turning over the length, where a cusp or tight corner is far sharper. Sharper turns are cut off level.",
  ),
};
