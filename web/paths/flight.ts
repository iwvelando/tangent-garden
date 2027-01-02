// Make physical for a vector field's trajectories
// (docs/mathematics.md#printed-flights): the interval of the run a print
// holds, its tilt and its posts, what the workshop asks Go about them, and
// what each answer changes. Types mirror Go's JSON (engine3/flight.go,
// physical/flightfit.go, physical/stand.go). A flight is replayed from this
// request every time; no drawn point reaches the solid.
import { tiered } from "../help";
import { readout } from "../number-format";
import type { FieldConfig, SpatialFieldResult } from "../spatial/types";
import type { ChaseEnd } from "./chase";
import {
  defaultPathPhysical,
  type ChaseMeet,
  type FlightPrint,
  type PathBase,
  type PathPhysical,
  type PathPost,
} from "./model";

export type FlightPhysical = PathPhysical & { flight: FlightPrint };

// The questions Go answers in place of a solid (cmd/wasm/pathsolid.go).
export type FlightQuestion = "fit" | "stretches" | "post";
export type FlightRemedy = {
  kind: "end" | "start" | "diameter" | "size" | "omit" | "join";
  start: number;
  end: number;
  size: number;
  diameter: number;
  omit: string[] | null;
  // A chase's alone.
  meet?: ChaseMeet;
};
export type FlightFit = {
  clear: boolean;
  run: number;
  whole: boolean;
  stop: number;
  remedies: FlightRemedy[];
};
export type FlightStretch = { start: number; end: number; length: number };
export type PostSuggestion = {
  post: PathPost | null;
  before: number;
  after: number;
};
export type FlightAnswers = {
  fit: FlightFit;
  stretches: FlightStretch[];
  post: PostSuggestion;
};

// The run as the notebook drew it: its interval, where each seed stopped and
// why, which seeds rest, and how far a paused reveal had drawn it. A pursuit's
// (./chase.ts) says it is one, and how it ended where that is known.
export type FlightRun = {
  min: number;
  max: number;
  ends: { time: number; reason: string }[];
  resting: boolean[];
  drawnTo?: number;
  chase?: { ended?: ChaseEnd };
};
export const flightRun = (
  f: FieldConfig,
  result?: Pick<SpatialFieldResult, "ends" | "resting">,
  drawnTo?: number,
): FlightRun => ({
  min: f.min,
  max: f.max,
  ends:
    result?.ends.map(({ time, reason }) => ({ time, reason })) ??
    f.seeds.map(() => ({ time: f.max, reason: "end" })),
  resting: result?.resting.slice() ?? f.seeds.map(() => false),
  ...(drawnTo !== undefined && { drawnTo }),
});
export const seedId = (i: number) => `flight/${i + 1}`;
export const seedLabel = (id: string) => {
  const [kind, n] = id.split("/");
  return `${kind === "chase" ? "Pursuer" : "Seed"} ${n}`;
};

// The disk a flight stands on: under only what it holds, the lowest tube sunk
// half its width with a millimeter of disk left below.
export const flightBase = (diameter: number): PathBase => ({
  thickness: diameter / 2 + 1,
  sink: diameter / 2,
  margin: 4,
  feet: true,
});

// A generated time in short decimals: whole steps of a power of ten, digits
// decades below the run's length, no floating-point tail.
const timeStep = (span: number, digits: number) =>
  10 ** (Math.floor(Math.log10(span)) - digits);
const shortTime = (steps: number, step: number) =>
  Number((steps * step).toPrecision(12));
// Short of a stop by under a millionth of the run, without the solver's last
// digits.
export const beneath = (t: number, span: number) => {
  const step = timeStep(span, 6);
  return shortTime(Math.floor(t / step), step);
};
// The time a reveal of the run has drawn to.
export const revealedTo = (
  f: Pick<FieldConfig, "min" | "max">,
  progress: number,
) => {
  const step = timeStep(f.max - f.min, 3);
  return shortTime(
    Math.round((f.min + progress * (f.max - f.min)) / step),
    step,
  );
};

// A flight's opening print: every seed that moves, over the whole run or to
// the first stop, as the field's axes stand.
export function defaultFlightPhysical(run: FlightRun): FlightPhysical {
  const span = run.max - run.min;
  const still = run.ends.map(
    (e, i) => run.resting[i] || !(e.time > run.min + 1e-6 * span),
  );
  const every = still.every(Boolean);
  const stop = Math.min(
    run.max,
    ...run.ends.filter((_, i) => every || !still[i]).map((e) => e.time),
  );
  const omit = every ? [] : still.flatMap((s, i) => (s ? [seedId(i)] : []));
  const diameter = 4;
  return {
    ...defaultPathPhysical("spatial"),
    size: 180,
    diameter,
    base: flightBase(diameter),
    ...(omit.length && { omit: omit.sort() }),
    flight: {
      start: run.min,
      end: stop === run.max || stop <= run.min ? run.max : beneath(stop, span),
      tilt: [0, 0],
    },
  };
}

// The settings a flight's workshop opens with: the kept ones, or for a study
// whose interval has since moved off them, or that never printed a flight,
// the opening print's own. Where the study has lost every seed they kept, those
// left are printed.
export function openingFlight(
  kept: PathPhysical | undefined,
  run: FlightRun,
): FlightPhysical {
  const own = defaultFlightPhysical(run);
  if (
    !kept?.flight ||
    kept.flight.meet ||
    kept.flight.end <= run.min ||
    kept.flight.start >= run.max
  )
    return own;
  if (run.ends.some((_, i) => !kept.omit?.includes(seedId(i))))
    return kept as FlightPhysical;
  const { omit: _, ...rest } = kept as FlightPhysical;
  return { ...rest, ...(own.omit && { omit: own.omit }) };
}

// A tube's new width, taking along the disk and the posts that still follow
// the old one.
export function withDiameter<P extends PathPhysical>(
  p: P,
  diameter: number,
): P {
  const was = flightBase(p.diameter);
  const follows =
    p.flight &&
    p.base &&
    p.base.sink === was.sink &&
    p.base.thickness === was.thickness;
  const { thickness, sink } = flightBase(diameter);
  return {
    ...p,
    diameter,
    ...(follows && { base: { ...p.base!, thickness, sink } }),
    ...(p.flight &&
      p.posts && {
        posts: p.posts.map((q) =>
          q.diameter === p.diameter || q.diameter > diameter
            ? { ...q, diameter }
            : q,
        ),
      }),
  };
}

const over = (p: PathPhysical, start: number, end: number, omit: string[]) =>
  p.posts?.filter((q) => q.t < start || q.t > end || omit.includes(q.member)) ??
  [];
// The posts an interval or a seed left out would leave standing under
// nothing, numbered from 1.
export const lostPosts = (p: PathPhysical, m: Omit<FlightRemedy, "kind">) => {
  const lost = over(p, m.start, m.end, m.omit ?? []);
  return (p.posts ?? []).flatMap((q, i) => (lost.includes(q) ? [i + 1] : []));
};
// The settings after one of Go's changes. Posts left under nothing go.
export function withRemedy(
  p: FlightPhysical,
  m: Omit<FlightRemedy, "kind">,
): FlightPhysical {
  const lost = over(p, m.start, m.end, m.omit ?? []);
  const { omit: _, posts, separate, ...rest } = p;
  const kept = posts?.filter((q) => !lost.includes(q));
  return {
    ...withDiameter(
      {
        ...rest,
        ...(kept?.length && { posts: kept }),
        // Joined paths are one piece.
        ...(separate && m.meet !== "join" && { separate }),
      },
      m.diameter,
    ),
    size: m.size,
    tolerance: Math.min(p.tolerance, m.diameter / 4),
    ...(m.omit?.length && { omit: [...m.omit] }),
    flight: {
      ...p.flight,
      start: m.start,
      end: m.end,
      ...(p.flight.meet && m.meet && { meet: m.meet }),
    },
  };
}
export const withStretch = (p: FlightPhysical, s: FlightStretch) =>
  withRemedy(p, {
    start: s.start,
    end: s.end,
    size: p.size,
    diameter: p.diameter,
    omit: p.omit ?? [],
  });

// Each change as its button says it.
export function remedyText(m: FlightRemedy, p: FlightPhysical): string {
  const gone = lostPosts(p, m);
  const posts = gone.length
    ? `, without post${gone.length > 1 ? "s" : ""} ${gone.join(" and ")}`
    : "";
  const t = (v: number) => readout(v, 6);
  switch (m.kind) {
    case "join":
      return `Join the paths where they end${m.end !== p.flight.end ? `, at t = ${t(m.end)}` : ""}`;
    case "end":
      return `End at t = ${t(m.end)}${posts}`;
    case "start":
      return `Start at t = ${t(m.start)}${posts}`;
    case "diameter":
      return `Thin the tube to ${readout(m.diameter, 3)} mm`;
    case "size":
      return `Enlarge to ${readout(m.size, 3)} mm`;
    case "omit": {
      const left = (m.omit ?? []).filter((id) => !p.omit?.includes(id));
      return `Leave out ${left.map((id) => seedLabel(id).toLowerCase()).join(" and ")}${m.end < p.flight.end ? ` and end at t = ${t(m.end)}` : ""}${posts}`;
    }
  }
}

const endings: Record<string, string> = {
  escape: "where it leaves the escape sphere",
  singular: "where the field stops being finite or changes too fast to follow",
  exhausted: "where its steps run out",
};
// How far the run goes, for the note under the interval.
export function runNote(run: FlightRun): string {
  const t = (v: number) => `t = ${readout(v, 6)}`;
  const stops = run.ends.flatMap((e, i) =>
    run.resting[i]
      ? [`Seed ${i + 1} rests where it starts.`]
      : e.reason !== "end"
        ? [
            e.time > run.min
              ? `Seed ${i + 1} stops at ${t(e.time)}, ${endings[e.reason] ?? "early"}.`
              : `Seed ${i + 1} has no path.`,
          ]
        : [],
  );
  return [`The run goes from ${t(run.min)} to ${t(run.max)}.`, ...stops].join(
    " ",
  );
}

const labels: Record<string, string> = {
  "sources.0.flight.start": "Start (time)",
  "sources.0.flight.end": "End (time)",
  "sources.0.flight.tilt.0": "Tilt about x (°)",
  "sources.0.flight.tilt.1": "Tilt about y (°)",
  "sources.0.flight.seeds": "Seeds to print",
  "sources.0.omit": "Seeds to print",
};
export const flightLabel = (field: string): string | undefined => {
  const post = /^posts\.(\d+)\.(t|diameter|member)$/.exec(field);
  if (post)
    return `Post ${Number(post[1]) + 1} ${post[2] === "diameter" ? "width (mm)" : "at (time)"}`;
  return field === "posts" ? "Posts" : labels[field];
};

// Each control's help: the essentials, then the limits Go enforces
// (engine3/flight.go, physical/posts.go).
export const flightHelp = {
  start: tiered(
    "The print's first moment, before its end.",
    "Any time from the run's own start. The interval is cut from the run as it was solved, so moving the start changes nothing about the path after it.",
  ),
  end: tiered(
    "The print's last moment: at most where the run stops.",
    "A run that leaves its escape sphere, meets a singular point or spends its steps prints only up to that moment. Nothing continues it.",
  ),
  tilt: tiered(
    "Turns the flight to stand differently, within ±360°.",
    "About x first, then y. A tilt changes the piece's proportions, so its scale and gaps change with it. Turning it on the bed is left to the slicer.",
  ),
  seeds: tiered(
    "The trajectories the piece keeps, each its own tube.",
    "A seed left out is not solved, so where it stops no longer matters. Trajectories that come closer than the clearance fail their check, since they may fuse.",
  ),
  feet: tiered(
    "Keeps the disk to the contacts, the posts and the balance point.",
    "Off, the disk reaches under the whole piece.",
  ),
  post: tiered(
    "Where along the flight the post meets it, as a time.",
    "A post is an upright rod from the bed into the tube, a part of its own. It must clear every other strand and post by the clearance. It stays where it is when the interval changes.",
  ),
  width: "The rod's width: the minimum tube up to the tube's own.",
  add: tiered(
    "Adds a post where it stiffens the flight most.",
    "The place comes from a bending estimate, among those that clear every other strand. You can move the post afterwards.",
  ),
  stretches: tiered(
    "Lists the longest intervals whose strands keep the clearance at this size, tube and tilt.",
    "Almost no interval chosen at random keeps the clearance on a chaotic run. The search tries up to 600 starts along the whole run and lists at most five.",
  ),
};
