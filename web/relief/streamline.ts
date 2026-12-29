// A vector field's lines, standing by the time or by the speed there (#787;
// physical/streamline.go): what the relief opens as, the report Go returns with the
// lines' moments, and the words for both. The setting is the climb's own (climb.ts),
// with the pursuit's two times.
import { tiered } from "../help";
import { count, plural, readout } from "../number-format";
import type { Climb } from "./climb";

// What a line's height tells.
export type FlowReading = "time" | "speed";

// As high as a chase opens, so that the two read alike side by side.
export const openingFlow: Climb = { high: 25.2 };

// Why a line starts or ends where it does, and why a seed has none.
type FlowEnd = "seed" | "cut" | "domain" | "escape" | "singular" | "exhausted";
type FlowPace = { t: number; speed: number };

// physical.FlowReport: times in the study's t, speeds in its units, lengths in
// millimeters on the plaque but a line's distance, and seeds counted from 0.
export type FlowReport = {
  reading: FlowReading;
  // The seeds' own time, and the times that stand low and high.
  seed: number;
  from: number;
  to: number;
  // The speed that stands high, whether it was chosen here, and the lines' mean over
  // their length.
  full: number;
  automatic: boolean;
  mean: number;
  // The share of the lines past the full speed.
  cut: number;
  // Whether the field changes with t.
  timed: boolean;
  solver: number;
  lines: {
    none?: "outside" | "undefined" | "gone";
    from: number;
    to: number;
    back?: FlowEnd;
    ahead?: FlowEnd;
    distance: number;
    length: number;
    top: number;
    fast: FlowPace;
    slow: FlowPace;
    shown: number;
    clipped?: boolean;
    // The share of it along lines already drawn, at their height.
    repeats?: number;
    post?: boolean;
  }[];
  // Even steps of time: each one's time, and for each seed x, y, the speed there, its
  // line's own top, the highest line's over it and the solid's own. NaN where it has
  // no line then, and the last two outside the disk.
  moments?: Float64Array;
};

const values = 6;
const wide = (r: FlowReport) => 1 + values * r.lines.length;
// The steps of time there are, from 0.
export const lastStep = (r: FlowReport) =>
  (r.moments?.length ?? 0) / wide(r) - 1;
// The step shown before any is chosen: well under way.
export const openingStep = (r: FlowReport) => Math.round(0.4 * lastStep(r));

export type FlowPlace = {
  seed: number;
  x: number;
  y: number;
  speed: number;
  top: number;
  over: number;
  surface: number;
};
export type FlowMoment = {
  index: number;
  t: number;
  // How far through the times drawn, 0–1.
  along: number;
  // Each seed's, undefined where it has no line then.
  places: (FlowPlace | undefined)[];
};
export function flowMoment(
  r: FlowReport,
  at: number | undefined,
): FlowMoment | undefined {
  const n = lastStep(r);
  if (!(n >= 1)) return undefined;
  const index = Math.min(at ?? openingStep(r), n);
  const row = r.moments!.subarray(index * wide(r), (index + 1) * wide(r));
  return {
    index,
    t: row[0],
    along: index / n,
    places: r.lines.map((_, seed) => {
      const [x, y, speed, top, over, surface] = row.subarray(
        1 + values * seed,
        1 + values * (seed + 1),
      );
      return Number.isNaN(x)
        ? undefined
        : { seed, x, y, speed, top, over, surface };
    }),
  };
}

// The height a place's reading gives before landings cut it.
export const smoothPlace = (
  r: FlowReport,
  t: number,
  speed: number,
  low: number,
  high: number,
) =>
  low +
  (high - low) *
    (r.reading === "speed"
      ? Math.min(1, speed / r.full)
      : (t - r.from) / (r.to - r.from));

const mm = (v: number) => `${readout(v, 3)} mm`;
const seeds = (at: number[]) => {
  const all = at.map((i) => count(i + 1));
  return all.length < 2
    ? `seed ${all[0]}`
    : `seeds ${all.slice(0, -1).join(", ")} and ${all.at(-1)}`;
};
const capital = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;

// How far a moment lies from the seeds' own.
const sinceSeeds = (r: FlowReport, t: number) => {
  const d = t - r.seed;
  return Math.abs(d) <= 1e-9 * (r.to - r.from)
    ? "at the seeds"
    : `${readout(Math.abs(d), 4)} ${d > 0 ? "after" : "before"} the seeds`;
};

// What a moment shows: its time, and the fastest and slowest there with their
// heights.
export function flowText(r: FlowReport, m: FlowMoment): string {
  const here = m.places.filter((p) => p !== undefined);
  // Every seed starts together, so a moment off that needs no telling at t = 0.
  const when = `At t = ${readout(m.t, 4)}${r.seed || r.from < r.seed ? `, ${sinceSeeds(r, m.t)}` : ""}`;
  if (!here.length) return `${when}, no line is left to follow.`;
  const by = [...here].sort((a, b) => b.speed - a.speed);
  const [fast, slow] = [by[0], by.at(-1)!];
  const time = r.reading === "time";
  const level = time
    ? ` ${here.length === 1 ? `${capital(seeds([fast.seed]))} stands` : `${count(here.length)} lines all stand`} ${mm(here[0].top)} high.`
    : "";
  const place = (p: FlowPlace) =>
    `at ${readout(p.speed, 3)}${time ? "" : `, ${mm(p.top)} high`}`;
  const paces =
    here.length === 1
      ? ` Seed ${count(fast.seed + 1)} moves ${place(fast)}.`
      : fast.speed - slow.speed <= 1e-6 * fast.speed
        ? ` Every seed moves ${place(fast)}.`
        : ` Seed ${count(fast.seed + 1)} is the fastest, ${place(fast)}; seed ${count(slow.seed + 1)} the slowest, ${place(slow)}.`;
  return `${when}${time ? "," : "."}${time ? level.replace(/^ ./, (s) => s.toLowerCase()) : level}${paces}`;
}
// Room for the most that is ever said.
export const longestFlow = (r: FlowReport): string =>
  `At t = ${readout(-0.12345, 4)}, 0.1234 before the seeds. ${count(r.lines.length)} lines all stand 99.9 mm high. Seed 16 is the fastest, at 0.0123, 99.9 mm high; seed 15 the slowest, at 0.0123, 99.9 mm high.`;

// One seed's values at a moment, for the table beside the drawing.
export const flowCells = (
  r: FlowReport,
  m: FlowMoment,
  seed: number,
): [speed: string, height: string] => {
  const p = m.places[seed];
  if (r.lines[seed].none) return ["No line", ""];
  if (!p) return [m.t < r.lines[seed].from ? "Not yet" : "Ended", ""];
  return [
    readout(p.speed, 3),
    `${mm(p.top)}${p.over > p.top + 0.03 ? ", covered" : ""}`,
  ];
};

// Each seed's speed over the times drawn, as paths across a thousand units: the
// greatest at the top, or the full speed where it is less.
export function speedLines(r: FlowReport): { lines: string[]; full?: number } {
  const n = lastStep(r);
  const all = Array.from({ length: n + 1 }, (_, k) => flowMoment(r, k)!);
  let most = 0;
  for (const m of all)
    for (const p of m.places) most = Math.max(most, p?.speed ?? 0);
  if (r.reading === "speed") most = Math.min(most, 1.25 * r.full);
  most = Math.max(most, Number.MIN_VALUE);
  const near = (v: number) => Math.round(v * 100) / 100;
  const Y = (speed: number) => near(98 - 94 * Math.min(1, speed / most));
  return {
    lines: r.lines.map((_, i) => {
      let on = false,
        d = "";
      all.forEach((m, k) => {
        const p = m.places[i];
        if (p) d += `${on ? "L" : "M"}${near((1000 * k) / n)} ${Y(p.speed)}`;
        on = !!p;
      });
      return d;
    }),
    ...(r.reading === "speed" && r.full < most && { full: Y(r.full) }),
  };
}

// Where the lines stand, for the report.
export function flowTops(
  r: FlowReport,
  low: number,
  high: number,
  rest: number,
  framed: boolean,
  landings?: number,
) {
  const lines = r.lines.filter((l) => !l.none).length;
  const steps = landings
    ? ` Heights take the nearest of ${plural(landings, "landing")}.`
    : "";
  const how =
    r.reading === "time"
      ? `${plural(lines, "line")} climb${lines === 1 ? "s" : ""} with time along the flow, from ${mm(low)} at t = ${readout(r.from, 4)} to ${mm(high)} at t = ${readout(r.to, 4)}.`
      : `${plural(lines, "line")} stand${lines === 1 ? "s" : ""} by speed, from ${mm(low)} at rest to ${mm(high)} at ${readout(r.full, 4)}.${r.cut ? ` ${readout(100 * r.cut, 2)}% of ${lines === 1 ? "it" : "them"} runs faster and is cut off level.` : ""}`;
  return `${how}${steps}${framed ? ` The frame stands at ${mm(low)}.` : ""} The floor's top is at ${mm(rest)}.`;
}

// What the heights cannot tell, and what they are of.
export function flowNote(r: FlowReport): string {
  const of = (why: string) =>
    r.lines.flatMap((l, i) => (l.none === why ? [i] : []));
  const says: string[] = [];
  for (const [why, one, many] of [
    [
      "outside",
      "is outside the escape circle",
      "are outside the escape circle",
    ],
    ["undefined", "has no value of the field", "have no value of the field"],
    ["gone", "has no line at these times", "have no line at these times"],
  ] as const) {
    const at = of(why);
    if (at.length)
      says.push(
        `${capital(seeds(at))} ${at.length > 1 ? many : one}, so no time or speed is read there.`,
      );
  }
  const still = r.lines.flatMap((l, i) => (l.post ? [i] : []));
  if (still.length)
    says.push(
      r.reading === "time"
        ? `${capital(seeds(still))} ${still.length > 1 ? "stay" : "stays"} put, so time cannot be read along ${still.length > 1 ? "them: posts stand" : "it: a post stands"} at the last moment's height.`
        : `${capital(seeds(still))} ${still.length > 1 ? "stay put, and are posts" : "stays put, and is a post"}.`,
    );
  if (r.timed)
    says.push(
      "The field changes with t, so these are the paths of moving points, not the streamlines of one moment.",
    );
  if (
    r.reading === "time" &&
    r.lines.some((l) => !l.none && !l.post && again(l))
  )
    says.push("Where a line passes over itself, its later pass shows.");
  return says.join(" ");
}
// Whether most of a line lies under others, or under its own later passes.
const again = (l: FlowReport["lines"][number]) => l.shown < 0.7;

const ends: Record<FlowEnd, (t: string) => string> = {
  seed: () => "its seed",
  cut: (t) => `t = ${t}`,
  domain: (t) => `the study's end, t = ${t}`,
  escape: (t) => `the escape circle, at t = ${t}`,
  singular: (t) => `where the field breaks down, at t = ${t}`,
  exhausted: (t) => `the solver's last step, at t = ${t}`,
};
// Each seed's line of the list.
export const flowRow = (r: FlowReport, i: number): string => {
  const l = r.lines[i];
  const name = `Seed ${count(i + 1)}`;
  if (l.none)
    return `${name} ${{ outside: "is outside the escape circle: no line.", undefined: "is where the field has no value: no line.", gone: "has no line at these times." }[l.none]}`;
  if (l.post) return `${name} stays put: a post, ${mm(l.top)} high.`;
  const pace =
    l.fast.speed - l.slow.speed <= 1e-6 * l.fast.speed
      ? `always at ${readout(l.fast.speed, 3)}`
      : `slowest at ${readout(l.slow.speed, 3)}, t = ${readout(l.slow.t, 3)}, and fastest at ${readout(l.fast.speed, 3)}, t = ${readout(l.fast.t, 3)}`;
  const shared =
    (l.repeats ?? 0) > 0.999
      ? "it runs along a line already drawn"
      : l.repeats
        ? `${readout(Math.max(1, 100 * l.repeats), 2)}% of it runs along lines already drawn, `
        : "";
  if (l.repeats! > 0.999)
    return `${name} runs ${mm(l.length)}, ${pace}; ${shared}.`;
  const shown =
    l.shown > 0.995
      ? "all of it showing"
      : `${readout(Math.min(99, 100 * l.shown), 2)}% of it showing`;
  return `${name} runs ${mm(l.length)}, from ${ends[l.back!](readout(l.from, 4))} to ${ends[l.ahead!](readout(l.to, 4))}, ${pace}; ${shared}${shown}${l.clipped ? ", cut at the disk" : ""}.`;
};

export const flowHelp = {
  reading: {
    time: "One moment is one height on every line, and time climbs along the flow.",
    speed:
      "Fast stretches stand high, and a line sinks low where it slows to rest.",
  },
  from: tiered(
    "The time lines are drawn from; empty is the seeds' own.",
    "In the study's t. An earlier time follows each line back from its seed. By time it stands low.",
  ),
  to: tiered(
    "The time lines are drawn to; empty is the study's end.",
    "Any later time, past the study's end too, at most 100,000 after the start. Left empty it is the last moment any line lasts. By time it stands high.",
  ),
  low: tiered(
    "The lines' least rise: above 0, at most 20 mm.",
    "The frame stands here, with the first moment by time, or rest by speed.",
  ),
  high: tiered(
    "The greatest rise: above the low, at most 2,000 mm.",
    "The ending time stands here, or the full speed. Heights between are in proportion. A top past the printer's build height fails the build envelope check.",
  ),
  full: tiered(
    "The speed at full height; empty is automatic.",
    "In the study's units, above 0. Automatic is the fastest, or four times the lines' mean speed where a pole makes some far faster. Faster stretches are cut off level. Enter one speed on two plaques to compare them.",
  ),
  disk: tiered(
    "The part of the plane the plaque holds, in the study's units; empty is every line.",
    "Lines are cut at the disk's edge, and keep their own times' or speeds' heights inside it.",
  ),
};
