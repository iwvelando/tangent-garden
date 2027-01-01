// Make physical for a pursuit's paths (docs/mathematics.md#printed-chases):
// what its workshop opens on, how the chase and the printed paths ended in
// words, and the inks the notebook draws each pursuer in. Its interval, tilt and
// posts are a flight's (./flight.ts), replayed from the pursuit by Go
// (engine3/chase.go, physical/chase.go).
import type { ColorScheme } from "../color-schemes";
import { tiered } from "../help";
import { readout } from "../number-format";
import { hex, lineColor } from "../spatial/palette";
import type {
  SpatialPursuitConfig,
  SpatialPursuitResult,
} from "../spatial/types";
import {
  beneath,
  flightBase,
  type FlightPhysical,
  type FlightRun,
} from "./flight";
import {
  defaultPathPhysical,
  type ChaseMeet,
  type ChaseReport,
  type PathPhysical,
} from "./model";

// How a chase ended, pursuers from 0: unknown until the notebook or a solid has
// followed it.
export type ChaseEnd = Pick<ChaseReport, "reason" | "time" | "capture">;
// A chase's print always says how its paths meet.
export type ChasePhysical = FlightPhysical & {
  flight: { meet: ChaseMeet };
};

// The run as the notebook drew it. Everyone stops at once.
export function chaseRun(
  c: SpatialPursuitConfig,
  result?: Pick<SpatialPursuitResult, "capture" | "exhausted" | "end">,
  drawnTo?: number,
): FlightRun {
  const ended: ChaseEnd | undefined = result && {
    reason: result.capture ? "capture" : result.exhausted ? "exhausted" : "end",
    time: result.end,
    capture: result.capture,
  };
  return {
    min: c.min,
    max: c.max,
    ends: c.pursuers.map(() => ({
      time: ended?.time ?? c.max,
      reason: ended?.reason ?? "end",
    })),
    resting: c.pursuers.map((p) => p.speed === 0),
    chase: { ended },
    ...(drawnTo !== undefined && {
      drawnTo: Math.min(drawnTo, ended?.time ?? c.max),
    }),
  };
}
export const pursuerId = (i: number) => `chase/${i + 1}`;

// Where a chase's print can end: with the chase, in few digits.
const lastTime = (run: FlightRun) => {
  const end = run.chase?.ended?.time ?? run.max;
  return end === run.max || end <= run.min
    ? run.max
    : beneath(end, end - run.min);
};
// A chase's opening print: every pursuer that moves, to where the chase ends,
// joined there.
export function defaultChasePhysical(run: FlightRun): ChasePhysical {
  const diameter = 4;
  const still = run.resting.flatMap((s, i) => (s ? [pursuerId(i)] : []));
  return {
    ...defaultPathPhysical("spatial"),
    size: 150,
    diameter,
    clearance: 1,
    base: flightBase(diameter),
    ...(still.length &&
      still.length < run.resting.length && { omit: still.sort() }),
    flight: {
      start: run.min,
      end: lastTime(run),
      tilt: [0, 0],
      meet: "join",
    },
  };
}

// The settings a chase's workshop opens with: the kept ones, cut to where an
// edited chase now ends, or its own where they are not a chase's or hold none of
// its interval or pursuers.
export function openingChase(
  kept: PathPhysical | undefined,
  run: FlightRun,
): ChasePhysical {
  const own = defaultChasePhysical(run);
  const f = kept?.flight;
  const stop = lastTime(run);
  if (!f?.meet || f.end <= run.min || f.start >= stop) return own;
  const as = kept as ChasePhysical;
  const some = run.ends.some((_, i) => !kept?.omit?.includes(pursuerId(i)));
  if (some && f.end <= stop) return as;
  const { omit, ...rest } = as;
  return {
    ...rest,
    ...((some ? omit : own.omit) && { omit: some ? omit : own.omit }),
    flight: { ...as.flight, end: Math.min(f.end, stop) },
  };
}

// The notebook's own inks: the first pursuer the curve's, the others from one
// family ink toward the other, in chase order.
export const pursuerInk = (
  i: number,
  n: number,
  dark: boolean,
  scheme: ColorScheme,
) =>
  hex(
    i === 0
      ? lineColor(2, 0, dark, scheme)
      : lineColor(3, n > 2 ? (i - 1) / (n - 2) : 0, dark, scheme),
  );

const t = (v: number) => `t = ${readout(v, 6)}`;
const number = (id: string) => id.split("/")[1];
// "Pursuers 1, 3 and 4"
export const pursuers = (ids: readonly string[]) => {
  const n = ids.map(number);
  return n.length === 1
    ? `Pursuer ${n[0]}`
    : `Pursuers ${n.slice(0, -1).join(", ")} and ${n.at(-1)}`;
};
const captured = (c: NonNullable<ChaseEnd["capture"]>) =>
  `pursuer ${c.pursuer + 1} came within the capture distance of pursuer ${c.target + 1}`;

// How far the chase goes, for the note under the interval.
export function chaseNote(run: FlightRun, ended?: ChaseEnd): string {
  const e = run.chase?.ended ?? ended;
  const still = run.resting.flatMap((s, i) => (s ? [pursuerId(i)] : []));
  const rest = still.length
    ? ` ${pursuers(still)} ${still.length > 1 ? "never move" : "never moves"}.`
    : "";
  if (!e) return `The chase starts at ${t(run.min)}.${rest}`;
  const why =
    e.reason === "capture" && e.capture
      ? `, when ${captured(e.capture)}`
      : e.reason === "exhausted"
        ? ", where its steps run out"
        : ", where its interval ends";
  return `The chase runs from ${t(run.min)} to ${t(e.time)}${why}.${rest}`;
}

// How the printed paths end: at a point, near one, some together, or apart,
// the gap then being what their tubes leave.
export function endingText(c: ChaseReport, diameter: number): string {
  const mm = (v: number) => `${readout(v, 3)} mm`;
  switch (c.ending) {
    case "alone":
      return "one path, ending alone";
    case "point":
      return "the paths share one endpoint exactly";
    case "close":
      return `the paths converge but never reach one point: their ends lie within ${mm(c.reach)} of one another${c.capture && c.final ? `, and the chase stopped at a capture distance of ${mm(c.within)}` : ""}`;
    case "some":
      return `${c.met.map((m) => pursuers(m).toLowerCase()).join("; ")} end together, and the rest stop short, up to ${mm(c.reach)} apart`;
    case "apart":
      return `the paths stop short of one another, the nearest two ends ${mm(c.nearest - diameter)} apart`;
  }
}

// Everyone's place at one moment, u from 0 to 1 along the interval: the time,
// and how near the closest pursuer is to the next, tube to tube.
export function chaseMoment(c: ChaseReport, u: number, diameter: number) {
  const n = c.times.length - 1,
    k = Math.min(n - 1, Math.floor(u * n)),
    w = u * n - k;
  const between = (a: number, b: number) => a * (1 - w) + b * w;
  const places = c.places.map(
    (p) =>
      [0, 1, 2].map((x) => between(p[k][x], p[k + 1][x])) as [
        number,
        number,
        number,
      ],
  );
  let gap = Infinity;
  if (places.length > 1)
    places.forEach((p, i) => {
      const q = places[(i + 1) % places.length];
      gap = Math.min(
        gap,
        Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) - diameter,
      );
    });
  return { time: between(c.times[k], c.times[k + 1]), places, gap };
}
export function momentText(m: ReturnType<typeof chaseMoment>): string {
  const at = `t = ${readout(m.time, 3)}`;
  return m.gap === Infinity
    ? at
    : `${at} · nearest two ${m.gap > 0 ? `${readout(m.gap, 3)} mm apart` : "touching"}`;
}

const labels: Record<string, string> = {
  "sources.0.chase.start": "Start (time)",
  "sources.0.chase.end": "End (time)",
  "sources.0.chase.tilt.0": "Tilt about x (°)",
  "sources.0.chase.tilt.1": "Tilt about y (°)",
  "sources.0.chase.meet": "Where paths end together",
  "sources.0.chase.pursuers": "Pursuers to print",
  "sources.0.omit": "Pursuers to print",
  separate: "Print paths separately",
};
export const chaseLabel = (field: string): string | undefined => labels[field];

// Each control's help: the essentials, then the limits Go enforces
// (engine3/chase.go, physical/chase.go).
export const chaseHelp = {
  start: tiered(
    "The print's first moment, before its end.",
    "Any time from the chase's own start. The interval is cut from the chase as it was solved, so moving the start changes nothing about the paths after it.",
  ),
  end: tiered(
    "The print's last moment: at most where the chase stops.",
    "A chase stops for everyone when one pursuer comes within the capture distance of the next. Nothing carries the paths on to a meeting point.",
  ),
  meet: tiered(
    "Join the paths where they end together, or keep every path apart.",
    "Joined tubes must overlap at their ends with a neck as wide as the minimum tube. The joint excuses only that common end: paths that come within the clearance anywhere else still fail.",
  ),
  pursuers: tiered(
    "The paths the piece keeps, each its own tube.",
    "The chase is always solved whole, so leaving one out changes none of the others. A pursuer that never moves has no path.",
  ),
  separate: tiered(
    "Each path prints alone on a keyed foot that glues into a pocket of the disk.",
    "At most 15 paths, each reaching the disk at one end. The checks look for an order and a turning path that seats every one without touching the others.",
  ),
  post: tiered(
    "Where along its path the post meets the tube, as a time.",
    "A post is an upright rod from the bed into the tube, a part of its own. It must clear every other path and post by the clearance. It stays where it is when the interval changes.",
  ),
};
