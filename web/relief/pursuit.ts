// A pursuit whose arms climb in time (#786; physical/pursuit.go): what its relief
// opens as, the report Go returns with the chase's moments, and the words for both.
// The setting is the climb's own (climb.ts), with the times that stand low and
// high.
import { tiered } from "../help";
import { count, plural, readout } from "../number-format";
import type { Climb } from "./climb";

// Twenty-four millimeters over the lowest rise: steep enough for the arms to read as
// one hill from the side.
export const openingChase: Climb = { high: 25.2 };

// physical.ChaseReport: times in the study's t, lengths in millimeters on the
// plaque but an arm's distance and speed, and pursuers counted from 0.
export type ChaseReport = {
  from: number;
  to: number;
  // The last moment drawn, and the last computed.
  end: number;
  known: number;
  stop: "capture" | "cut" | "domain" | "exhausted";
  // The pursuer nearest its target at the end, and how near.
  pair: [number, number];
  gap: number;
  // The farthest two arms' ends lie apart, and whether all print as one.
  spread: number;
  together: boolean;
  // When equal speeds would have brought all together, at the latest.
  meetsBy?: number;
  solver: number;
  arms: {
    speed: number;
    distance: number;
    length: number;
    top: number;
    shown: number;
    cut?: boolean;
    post?: boolean;
  }[];
  // The lowest place where two arms' sides touch.
  contact?: {
    arms: [number, number];
    t: number;
    at: [number, number];
    top: number;
  };
  // Even steps of time: each one's time, the height the clock gives, and for each
  // pursuer x, y, the highest arm's top over it and the solid's own, both NaN
  // outside the disk.
  moments?: Float64Array;
};

const wide = (r: ChaseReport) => 2 + 4 * r.arms.length;
// The steps of time there are, from 0.
export const lastMoment = (r: ChaseReport) =>
  (r.moments?.length ?? 0) / wide(r) - 1;
// The moment shown before any is chosen: well under way, the pursuers still apart.
export const openingMoment = (r: ChaseReport) =>
  Math.round(0.4 * lastMoment(r));

export type ChaseMoment = {
  index: number;
  t: number;
  // How far through the arms, 0–1.
  along: number;
  top: number;
  places: { x: number; y: number; over: number; surface: number }[];
  // Each pursuer's distance to its target.
  gaps: number[];
};
export function chaseMoment(
  r: ChaseReport,
  at: number | undefined,
): ChaseMoment | undefined {
  const n = lastMoment(r);
  if (!(n >= 1)) return undefined;
  const index = Math.min(at ?? openingMoment(r), n);
  const row = r.moments!.subarray(index * wide(r), (index + 1) * wide(r));
  const places = r.arms.map((_, i) => {
    const [x, y, over, surface] = row.subarray(2 + 4 * i, 6 + 4 * i);
    return { x, y, over, surface };
  });
  return {
    index,
    t: row[0],
    along: index / n,
    top: row[1],
    places,
    gaps: places.map((p, i) => {
      const q = places[(i + 1) % places.length];
      return Math.hypot(q.x - p.x, q.y - p.y);
    }),
  };
}

// The height the clock gives before landings cut it.
export const smoothMoment = (
  r: ChaseReport,
  t: number,
  low: number,
  high: number,
) => low + ((high - low) * (t - r.from)) / (r.to - r.from);

const mm = (v: number) => `${readout(v, 3)} mm`;
const names = (at: number[]) => {
  const all = at.map((i) => count(i + 1));
  return all.length < 2
    ? `pursuer ${all[0]}`
    : `pursuers ${all.slice(0, -1).join(", ")} and ${all.at(-1)}`;
};
const capital = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;
// One length, or from the least to the most where they differ.
const between = (all: number[]) => {
  const [a, b] = [Math.min(...all), Math.max(...all)];
  return b - a <= 1e-3 * b ? mm(b) : `${readout(a, 3)} to ${readout(b, 3)} mm`;
};

// What a moment shows: its height, how far the pursuers have run by then, and the
// nearest to its target.
export function momentText(r: ChaseReport, m: ChaseMoment): string {
  const share = r.end > r.from ? (m.t - r.from) / (r.end - r.from) : 0;
  const ran = between(r.arms.map((a) => a.length * share));
  const least = Math.min(...m.gaps),
    most = Math.max(...m.gaps);
  const near =
    most - least <= 1e-3 * most
      ? `Each is ${mm(most)} from its target.`
      : `${capital(names([m.gaps.indexOf(least)]))} is nearest its target, ${mm(least)} away.`;
  const under = m.places.flatMap((p, i) => (p.over > m.top + 0.03 ? [i] : []));
  const covered = under.length
    ? ` ${under.length === r.arms.length ? "Higher arms stand over them here." : `Higher arms stand over ${names(under)} here.`}`
    : "";
  return `At t = ${readout(m.t, 4)} every pursuer stands ${mm(m.top)} high, having run ${ran}. ${near}${covered}`;
}
// Room for the most that is ever said.
export const longestMoment = (r: ChaseReport): string =>
  `At t = ${readout(-0.12345, 4)} every pursuer stands 99.9 mm high, having run 88.8 to 99.9 mm. ${capital(names([r.arms.length - 1]))} is nearest its target, 0.0999 mm away. Higher arms stand over ${names(r.arms.map((_, i) => i).slice(1))} here.`;

// Each pursuer's distance to its target over the time drawn, as paths across a
// thousand units, the greatest at the top.
export function gapLines(r: ChaseReport): string[] {
  const n = lastMoment(r);
  const all = Array.from({ length: n + 1 }, (_, k) => chaseMoment(r, k)!.gaps);
  const most = Math.max(...all.flat(), 1e-9);
  const near = (v: number) => Math.round(v * 100) / 100;
  return r.arms.map((_, i) =>
    all
      .map(
        (gaps, k) =>
          `${k ? "L" : "M"}${near((1000 * k) / n)} ${near(98 - (94 * gaps[i]) / most)}`,
      )
      .join(""),
  );
}

// Where the arms stand, for the report.
export function chaseTops(
  r: ChaseReport,
  low: number,
  rest: number,
  framed: boolean,
  landings?: number,
) {
  const top = r.arms[0].top;
  const steps = landings ? ` over ${plural(landings, "landing")}` : "";
  return `${plural(r.arms.length, "arm")} climb${r.arms.length === 1 ? "s" : ""} with the chase's clock, from ${mm(low)} at t = ${readout(r.from, 4)} to ${mm(top)} at t = ${readout(r.end, 4)}${steps}.${framed ? ` The frame stands at ${mm(low)}.` : ""} The floor's top is at ${mm(rest)}.`;
}

// How it ends, and what is known of what was not drawn.
export function chaseEnd(r: ChaseReport): string {
  const [a, b] = r.pair.map((i) => names([i]));
  const t = readout(r.end, 4);
  const last = chaseMoment(r, lastMoment(r));
  // From a regular start all are caught at once, and none is first.
  const caught =
    last && Math.max(...last.gaps) - Math.min(...last.gaps) <= 1e-3 * r.gap
      ? `Every pursuer comes within the capture distance of its target at t = ${t}`
      : `${capital(a)} comes within the capture distance of ${b} at t = ${t}`;
  const apart = `The arms end up to ${mm(r.spread)} apart, with nothing made up between them.`;
  const by = r.meetsBy === undefined ? "" : readout(r.meetsBy, 4);
  const short =
    r.to > r.end + 1e-9 * Math.abs(r.to)
      ? ` The high rise, at t = ${readout(r.to, 4)}, is never reached.`
      : "";
  // The polygon the pursuers form never grows, and equal speeds bound the time.
  const how = r.together
    ? `${caught}, which stops the chase with every arm within ${mm(r.spread)} of the rest. A full meeting would lie among them${by && `, by t = ${by} at these equal speeds`}.`
    : `${
        r.stop === "capture"
          ? `${caught}, which stops the chase for everyone.`
          : r.stop === "cut"
            ? `The climb is cut at t = ${t}, with the chase still running.`
            : r.stop === "domain"
              ? `The study ends at t = ${t}, with the chase still running.`
              : `The solver ran out of steps at t = ${t}, with the chase still running.`
      } ${apart}${by && ` Equal speeds would bring them all together by t = ${by}.`}`;
  return `${how}${short}`;
}
export const contactText = (r: ChaseReport) =>
  r.contact
    ? `${capital(names([...r.contact.arms].sort((a, b) => a - b)))} are the first to touch, ${mm(r.contact.top)} high.`
    : "No two arms touch.";
// Each pursuer's line of the list.
export const armRow = (r: ChaseReport, i: number) => {
  const a = r.arms[i];
  const shown =
    a.shown >= 1
      ? "all of it showing"
      : `${readout(Math.min(99, 100 * a.shown), 2)}% of it showing`;
  return a.post
    ? `Pursuer ${count(i + 1)} hardly moves here: a post, ${mm(a.top)} high.`
    : `Pursuer ${count(i + 1)}, at speed ${readout(a.speed, 4)}, runs ${mm(a.length)}, ${shown}${a.cut ? "; cut at the disk" : ""}.`;
};

export const chaseHelp = {
  from: tiered(
    "The time that stands low; empty is the chase's start.",
    "In the study's t, from its domain's start to before the chase ends. Arms begin where the pursuers are then.",
  ),
  to: tiered(
    "The time that stands high; empty is the chase's end.",
    "Any later time. Past the chase's end the arms stop lower, where it stops, so two plaques can share one scale of time.",
  ),
  low: "The start's and frame's rise: above 0, at most 20 mm.",
  high: tiered(
    "The arms' height at the ending time: above the low, at most 2,000 mm.",
    "Height is in proportion to time, so all the pursuers of a moment stand level. A top past the printer's build height fails the build envelope check.",
  ),
  disk: tiered(
    "The part of the plane the plaque holds, in the study's units; empty is every arm.",
    "Arms are cut at the disk's edge, and keep the heights of their own times inside it.",
  ),
};
