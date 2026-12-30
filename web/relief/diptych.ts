// A complex loom's two planes as a pair of panels (#784; physical/diptych.go): the
// settings a link saves, what each panel is asked for, the report Go returns with every
// line's places, and the words for both. The two panels share every setting but their
// frames, so each is asked for with the whole of them.
import { tiered } from "../help";
import { memberCount, type LoomRequest } from "../loom/model";
import { count, plural, readout } from "../number-format";
import type { SchemaOf } from "../study-link";
import {
  openingLevels,
  wholeLevels,
  type Climb,
  type ClimbOrder,
} from "./climb";
import {
  askedColors,
  colorsProblem,
  colorsSchema,
  openingBands,
  type StepColors,
} from "./colors";
import type { ReliefPhysical, ReliefSource } from "./model";
import {
  askedRiser,
  riserFields,
  wholeChamfer,
  type RiserProfile,
} from "./risers";

export type LoomPane = "source" | "image";
export type Frame = { x: number; y: number; radius: number };
// Reading is what a height tells: which line it is, or where along the one selected.
// First is the panel that hangs first. Scale lets each plane fill its panel, or gives
// both one scale. Source and image are the disk each panel holds, in its plane's units,
// absent for all its lines. Levels cuts a climb along one line into landings; lines that
// each have a height have a landing each.
export type Diptych = {
  reading: "line" | "parameter";
  order: ClimbOrder;
  first: LoomPane;
  scale: "own" | "shared";
  high: number;
  levels?: number;
  colors?: StepColors;
  riser?: RiserProfile;
  chamfer?: number;
  source?: Frame;
  image?: Frame;
};

export type LoomSource = Extract<ReliefSource, { kind: "loom" }>;
export const panes: readonly LoomPane[] = ["source", "image"];
export const otherPane = (p: LoomPane): LoomPane =>
  p === "source" ? "image" : "source";
export const paneNames = {
  source: "Source plane",
  image: "Image plane",
} as const;

// As many as any climb takes (climb.ts).
const maxLandings = 1000;
const frame: SchemaOf<Frame> = {
  fields: {
    x: { range: [-1e8, 1e8] },
    y: { range: [-1e8, 1e8] },
    radius: { range: [0, 1e8] },
  },
};
export const diptychSchema: SchemaOf<Diptych> = {
  fields: {
    reading: { options: { line: true, parameter: true } },
    order: { options: { up: true, down: true } },
    first: { options: { source: true, image: true } },
    scale: { options: { own: true, shared: true } },
    high: { range: [0, 2000] },
    levels: { optional: { range: [2, maxLandings] } },
    colors: { optional: colorsSchema },
    ...riserFields,
    source: { optional: frame },
    image: { optional: frame },
  },
};

const linesOf = (q: LoomRequest) => memberCount(q.source);
// Twelve millimeters over the low rise, or two ordinary layers a line where they are
// many.
export const openingDiptych = (q?: LoomRequest): Diptych => {
  const n = q ? linesOf(q) : 2;
  return {
    reading: n > 1 ? "line" : "parameter",
    order: "up",
    first: "source",
    scale: "own",
    high: Math.round(10 * (1.2 + Math.max(12, 0.4 * (n - 1)))) / 10,
  };
};

// The reading in force: one line alone has no others to stand among.
export const readingOf = (source: LoomSource, d: Diptych) =>
  linesOf(source.loom) > 1 ? d.reading : "parameter";
// How many landings the panels are cut into, if they are.
export const landingsOf = (source: LoomSource, d: Diptych) =>
  readingOf(source, d) === "line" ? linesOf(source.loom) : d.levels;

export type PanelRequest = Pick<
  Diptych,
  "reading" | "order" | "first" | "scale" | "source" | "image"
> & { pane: LoomPane };
// What one panel is asked for.
export function panelOf(
  source: ReliefSource,
  p: Pick<ReliefPhysical, "diptych" | "floor">,
  pane?: LoomPane,
):
  | { panel: PanelRequest; climb: Omit<Climb, "colors">; colors?: StepColors }
  | undefined {
  if (source.kind !== "loom" || !p.diptych) return undefined;
  const d = p.diptych;
  const levels = landingsOf(source, d);
  return {
    panel: {
      pane: pane ?? d.first,
      first: d.first,
      reading: readingOf(source, d),
      order: d.order,
      scale: d.scale,
      ...(d.source && { source: { ...d.source } }),
      ...(d.image && { image: { ...d.image } }),
    },
    climb: {
      high: d.high,
      ...(levels !== undefined && { levels, ...askedRiser(d) }),
    },
    ...(levels !== undefined &&
      d.colors && { colors: askedColors(d.colors, p.floor) }),
  };
}

// What is wrong with the settings, before Go is asked.
export function diptychProblem(source: LoomSource, d: Diptych) {
  if (!Number.isFinite(d.high))
    return {
      field: "climb.high",
      message: "Enter a length in millimeters.",
    };
  for (const pane of panes) {
    const f = d[pane];
    const k =
      f && (["x", "y", "radius"] as const).find((k) => !Number.isFinite(f[k]));
    if (k)
      return {
        field: `panel.${pane}.${k}`,
        message:
          "Enter a number in this plane's units, or clear all three fields for the whole drawing.",
      };
  }
  const levels = landingsOf(source, d);
  if (levels === undefined) return;
  if (!wholeLevels(levels))
    return {
      field: "climb.levels",
      message: "Landings must be a whole number, 2–1,000.",
    };
  if (!wholeChamfer(d))
    return {
      field: "climb.chamfer",
      message: "The chamfer must be a whole number of layers, 1 or more.",
    };
  return d.colors ? colorsProblem(d.colors, levels, "landing") : undefined;
}

// The settings with every value whose field is hidden made one that can be prepared.
export function settledDiptych(
  source: ReliefSource,
  p: ReliefPhysical,
): ReliefPhysical {
  if (source.kind !== "loom") return p;
  if (!p.diptych) return { ...p, diptych: openingDiptych(source.loom) };
  const d = { ...p.diptych };
  if (readingOf(source, d) === "line" && !wholeLevels(d.levels))
    delete d.levels;
  const levels = landingsOf(source, d);
  if (levels === undefined && !wholeChamfer(d)) delete d.chamfer;
  // Bands set for other lines may start past the last of these.
  if (
    d.colors &&
    colorsProblem(
      d.colors,
      wholeLevels(levels) ? (levels ?? openingLevels) : openingLevels,
      "landing",
    ) &&
    (levels === undefined || readingOf(source, d) === "line")
  )
    d.colors = openingBands(levels ?? openingLevels);
  return JSON.stringify(d) === JSON.stringify(p.diptych)
    ? p
    : { ...p, diptych: d };
}

// physical.LoomReport: frames, scales in millimeters to a unit and whether each frame
// was chosen there, of the source and the image in turn; lengths in millimeters.
export type LoomReport = {
  pane: LoomPane;
  first: LoomPane;
  reading: "line" | "parameter";
  order: ClimbOrder;
  selected: number;
  parameter: number;
  frames: [Frame, Frame];
  automatic: [boolean, boolean];
  scales: [number, number];
  members: LoomLine[];
  steps: number;
  // Each line's places by even steps of its parameter: x, y, its own top, the highest
  // line's over it and the solid's. NaN where the loom has no pair of points, and the
  // last two outside the panel.
  track?: Float64Array;
};
export type LoomLine = {
  id: number;
  name: string;
  from: number;
  to: number;
  top: number;
  // It draws nothing on either panel.
  none?: boolean;
  breaks?: { from: number; to: number; reason: BreakReason }[];
  length: number;
  // The share of it past the panel's frame, and of the rest that shows.
  outside: number;
  shown: number;
  // The lines drawn alike here, and how many times it runs over itself.
  same?: number[];
  passes: number;
  // Breaks widened on this panel, which the line's width would close.
  opened?: number;
};
type BreakReason =
  "excluded" | "clipped" | "invalid" | "singular" | "unresolved" | "exhausted";

const values = 5;
export type LoomPlace = {
  t: number;
  // Absent where the loom has no pair of points.
  at?: { x: number; y: number; top: number; over: number; surface: number };
};
// The line followed, by its place among those drawn: the loom's own selection until one
// is chosen. And the step of its parameter, the loom's own too.
export const followedLoom = (r: LoomReport, line?: number) =>
  Math.min(
    line ??
      Math.max(
        0,
        r.members.findIndex((m) => m.id === r.selected),
      ),
    r.members.length - 1,
  );
export function followedStep(r: LoomReport, line: number, step?: number) {
  if (step !== undefined) return Math.min(step, r.steps);
  const { from, to } =
    r.members[
      Math.max(
        0,
        r.members.findIndex((m) => m.id === r.selected),
      )
    ];
  return Math.max(
    0,
    Math.min(
      r.steps,
      Math.round((r.steps * (r.parameter - from)) / (to - from)),
    ),
  );
}
export function loomPlace(r: LoomReport, line: number, k: number): LoomPlace {
  const { from, to } = r.members[line];
  const t = k === r.steps ? to : from + ((to - from) * k) / r.steps;
  const i = (line * (r.steps + 1) + k) * values;
  const [x, y, top, over, surface] = r.track!.subarray(i, i + values);
  return Number.isNaN(x) ? { t } : { t, at: { x, y, top, over, surface } };
}

// A line as one path at its own height, whole under the lines above it, so that only the
// loom's own breaks and the panel's frame part it.
export function loomPath(
  r: LoomReport,
  line: number,
  at: (x: number, y: number, z: number) => string,
): string {
  let out = "";
  let was: string | undefined;
  let on = false;
  for (let k = 0; k <= r.steps; k++) {
    const p = loomPlace(r, line, k).at;
    if (!p || Number.isNaN(p.over)) {
      was = undefined;
      on = false;
      continue;
    }
    const here = at(p.x, p.y, p.top);
    if (was) out += `${on ? "" : `M${was}`}L${here}`;
    on = !!was;
    was = here;
  }
  return out;
}

const mm = (v: number) => `${readout(v, 3)} mm`;
const point = (f: Frame, scale: number, p: { x: number; y: number }) =>
  `(${readout(f.x + p.x / scale, 3)}, ${readout(f.y + p.y / scale, 3)})`;

// Where the followed place is on each panel, and its one height.
export function pairText(
  reports: readonly LoomReport[],
  line: number,
  k: number,
): string {
  const r = reports[0];
  const l = r.members[line];
  const { t, at } = loomPlace(r, line, k);
  const name = `${l.name}${r.members.length > 1 ? ` of ${count(r.members.length)}` : ""} at t = ${readout(t, 4)}`;
  if (l.none)
    return `${l.name} has no image, so neither panel holds it. Its height, ${mm(l.top)}, stays empty.`;
  if (!at)
    return `${name} has no image: ${why(l, t)}. Both panels are open there.`;
  const places = panes.map((pane) => {
    const own = reports.find((x) => x.pane === pane);
    if (!own) return "";
    const i = pane === "source" ? 0 : 1;
    const p = loomPlace(own, line, k).at!;
    const where = point(own.frames[i], own.scales[i], p);
    const state = Number.isNaN(p.over)
      ? ", outside the frame"
      : own.members[line].opened && p.surface < p.top - 0.03
        ? ", in the opening beside it"
        : p.over > p.top + 0.03
          ? ", under a higher line"
          : "";
    return `${pane} ${where}${state}`;
  });
  return `${name} stands ${mm(at.top)} high${reports.length > 1 ? " on both panels" : ""}: ${places.filter(Boolean).join("; ")}.`;
}
export const longestPair = (reports: readonly LoomReport[]) => {
  const long = reports[0].members.reduce(
    (a, m) => (m.name.length > a.length ? m.name : a),
    "",
  );
  const far = "(−0.000123, −0.000123), in the opening beside it";
  return `${long} of 64 at t = −0.00012 stands 99.9 mm high on both panels: ${reports.map((r) => `${r.pane} ${far}`).join("; ")}.`;
};
const reasons: Record<BreakReason, string> = {
  excluded: "it lies in the disk excluded about the pole",
  clipped: "it lies past the map's window",
  invalid: "the source has no value there",
  singular: "the source has no regular point there",
  unresolved: "the loom could not settle it there",
  exhausted: "the loom's work limit stopped there",
};
const why = (l: LoomLine, t: number) => {
  const b = l.breaks?.find((b) => t >= b.from && t <= b.to);
  return b ? reasons[b.reason] : "the map has none there";
};

// Which end stands low.
export const diptychEnds = (r: LoomReport, order: ClimbOrder) =>
  r.reading === "line"
    ? `${r.members[0].name} stands ${order === "up" ? "low" : "high"} and ${r.members.at(-1)!.name} ${order === "up" ? "high" : "low"}.`
    : `The line's start stands ${order === "up" ? "low and its end high" : "high and its end low"}.`;

// Where a panel's lines stand, for its report.
export function diptychTops(
  r: LoomReport,
  low: number,
  high: number,
  rest: number,
  framed: boolean,
  landings?: number,
) {
  const i = r.pane === "source" ? 0 : 1;
  const how =
    r.reading === "line"
      ? `Each of ${count(r.members.length)} lines stands at a height of its own, ${mm(low)} to ${mm(high)}, the same on both panels.`
      : `${r.members[0].name} climbs with its own parameter from ${mm(low)} to ${mm(high)}, alike on both panels${landings ? `, in ${plural(landings, "landing")}` : ""}.`;
  return `${how}${framed ? ` The frame stands at ${mm(low)}.` : ""} The floor's top is at ${mm(rest)}. One unit of the ${r.pane} plane is ${mm(r.scales[i])}${r.scales[0] === r.scales[1] ? ", as on the other panel" : ""}.`;
}

// One line of a panel's list.
export function loomRow(r: LoomReport, i: number): string {
  const l = r.members[i];
  const other = (ids: number[]) =>
    ids.map((id) => r.members.find((m) => m.id === id)!.name);
  const says = [
    r.reading === "line" ? `${mm(l.top)} high` : `ends ${mm(l.top)} high`,
  ];
  if (l.none) return `${l.name}: no image; its height, ${mm(l.top)}, is empty.`;
  if (l.breaks?.length)
    says.push(
      `open where ${[...new Set(l.breaks.map((b) => reasons[b.reason]))].join(" or ")}`,
    );
  if (l.outside > 0.9995) says.push("wholly outside the frame");
  else {
    if (l.outside > 0.0005)
      says.push(`${readout(Math.max(1, 100 * l.outside), 2)}% outside`);
    if (l.passes > 1)
      says.push(`runs ${count(l.passes)} times over the same path`);
    if (l.same?.length) {
      const names = other(l.same.slice(0, 3));
      const more = l.same.length - names.length;
      says.push(
        `drawn the same as ${names.join(", ")}${more ? ` and ${count(more)} more` : ""}`,
      );
    }
    says.push(
      l.shown === 0
        ? "wholly under higher lines"
        : l.shown > 0.995
          ? "all of it shows"
          : `${readout(Math.min(99, Math.max(1, 100 * l.shown)), 2)}% shows`,
    );
  }
  return `${l.name}: ${says.join("; ")}.`;
}

export const diptychHelp = {
  reading: tiered(
    "Height tells which line it is, or where along the selected line.",
    "Lines take even steps in the loom's own order, vertical ones before horizontal. A line whose image is hidden, broken or missing keeps its height, and no other moves. Along one line, height is in proportion to its source parameter.",
  ),
  low: tiered(
    "The lowest line's rise: above 0, at most 20 mm.",
    "The frame stands here too. Along one line, it is the rise at the low end.",
  ),
  high: tiered(
    "The highest line's rise: above the low, at most 2,000 mm.",
    "Each line needs a layer of its own between the two. A top past the printer's build height fails the build envelope check.",
  ),
  scale: tiered(
    "Each plane fills its panel, or both share one scale.",
    "One scale takes the wider plane's, so a unit is as long on both panels and the narrower drawing is smaller.",
  ),
  first: "Numbers the panels, and sets which stands on the left.",
  frame: tiered(
    "The part of the plane this panel holds; empty is all its lines.",
    "Center within ±100,000,000 and radius above 0, at most 100,000,000. All its lines leaves out far tails, as the loom's Fit does. Lines past the frame are cut at its edge.",
  ),
} as const;
