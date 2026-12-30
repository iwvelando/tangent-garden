// Lines that rise from the curve to where their neighbors meet them, a
// normal to its center of curvature (#768) and a ray to its real contact with
// the caustic (#772; physical/climb.go): the setting a link saves, when it
// applies, the report Go returns with each line's heights, and the words for
// each construction. An engraving's members may rise in their order instead,
// each at one height (#775; physical/order.go), or a study's curve with its own
// curvature (#776; turns.ts).
import { tiered } from "../help";
import { count, readout } from "../number-format";
import type { SchemaOf } from "../study-link";
import {
  askedColors,
  colorsProblem,
  colorsSchema,
  openingBands,
  type StepColors,
} from "./colors";
import type { ReliefPhysical, ReliefRole, ReliefSource } from "./model";
import {
  askedRiser,
  riserFields,
  wholeChamfer,
  type RiserProfile,
  type RiserReport,
} from "./risers";
import type { TurnReading, TurnReport } from "./turns";
import type { BirthReport } from "./births";
import { openingChase, type ChaseReport } from "./pursuit";
import { openingFlow, type FlowReading, type FlowReport } from "./streamline";
import type { FieldReport } from "./field";
import type { HistoryReport } from "./history";
import type { LoomReport } from "./diptych";

// The rise above the floor at a line's far end, in millimeters; the relief is
// then the rise at the curve. Levels, absent for a smooth climb,
// cuts it into that many landings (#769, physical/landings.go), whose
// filaments are colors (#770). Order, for an engraving, stands each member at
// one height by its value instead: up from the first member, or down from it.
// Turns lets the curve alone rise with its curvature, full being the one that
// stands at the high rise, in 1 over the study's unit, absent for automatic.
// From and to are a pursuit's (#786, pursuit.ts): the times that stand low and high,
// absent for the chase's first and last. A vector field's lines have them too (#787,
// streamline.ts), with flow, what their height tells, absent for time, and fullSpeed,
// the speed that stands at the high rise, absent for automatic.
// Riser shapes the steps between landings (#948, risers.ts), absent for upright
// walls, with chamfer its size in layers where it has one.
export type Climb = {
  high: number;
  levels?: number;
  colors?: StepColors;
  order?: ClimbOrder;
  turns?: TurnReading;
  full?: number;
  from?: number;
  to?: number;
  flow?: FlowReading;
  fullSpeed?: number;
  riser?: RiserProfile;
  chamfer?: number;
};
export type ClimbOrder = "up" | "down";

// One landing: the levels it holds, counted from 1, the heights asked for
// the first and last of them, its top as built, the layers it prints on and
// the area of it that shows.
export type Landing = {
  from: number;
  to: number;
  asked: [number, number];
  top: number;
  first: number;
  layer: number;
  area: number;
  // Where its steps have a profile, its area before they took it; area is then
  // what is left level.
  plan?: number;
};

export type ClimbReport = {
  low: number;
  high: number;
  regions: number;
  walls: number;
  // The tops at the source and target of each role's lines.
  roles: { role: string; from: number; to: number }[];
  lines?: {
    id: string;
    role: string;
    from: [number, number];
    to: [number, number];
    length: number;
    // The share of it inside the disk where no line stands higher.
    shown: number;
    // How a ray meets its caustic. All but a real contact stay low: they run
    // to the disk's edge, and length is how far behind the curve their
    // neighbors cross a virtual one, 0 for the others.
    contact?: "real" | "virtual" | "parallel" | "reflected" | "unsettled";
  }[];
  omitted?: number;
  // The surface's height at evenly spaced points of each line, source to
  // target, one line after another; 0 past the disk.
  profiles?: Float64Array;
  // A terraced climb's: the levels asked for, the layer the floor ends on,
  // the landings something stands at, lowest first, and the levels nothing
  // does.
  levels?: number;
  floorLayer?: number;
  landings?: Landing[];
  empty?: number[];
  // What a profile did to the steps between them.
  riser?: RiserReport;
  // The smooth climb's heights beside profiles, and the way from it to the
  // landings: loose triangles of corners x, y, z, z′. Absent where they are
  // too many to draw.
  smooth?: Float64Array;
  between?: Float32Array;
  // A climb in order's, in place of its lines: each member's value, the top
  // its lines stand at, or would if any were drawn, the share of them no
  // higher member covers, and its points of trace, from one to before another;
  // the roles every member draws alike, which stay low; and trace, the
  // surface along each member as x, y and height in turn, NaN between lines.
  order?: ClimbOrder;
  members?: ClimbMember[];
  shared?: ReliefRole[];
  trace?: Float32Array;
  // A curve's that rises with its curvature, in place of its lines.
  turns?: TurnReport;
  // A packing's that rises by generation, in place of its lines (#777).
  births?: BirthReport;
  // A loop's outlines at their times, in place of its lines, with members as
  // the outlines and their shares of the extinction time as values (#783).
  history?: HistoryReport;
  // An implicit field's levels likewise, their values the members' (#785).
  field?: FieldReport;
  // A pursuit's arms, in place of its lines (#786).
  chase?: ChaseReport;
  // A vector field's lines, likewise (#787).
  flow?: FlowReport;
  // A loom's panel (#784).
  loom?: LoomReport;
};
export type ClimbMember = {
  index: number;
  value: number;
  top: number;
  drawn: boolean;
  shown: number;
  trace: [number, number];
};

// A member's line as two paths, what shows of it and what lies under higher
// members, both at its own height. at places a point in the drawing.
export function memberPaths(
  trace: Float32Array,
  m: Pick<ClimbMember, "trace" | "top">,
  at: (x: number, y: number, z: number) => string,
): [shown: string, under: string] {
  let shown = "",
    under = "";
  let was: { at: string; under: boolean } | undefined;
  // Which path the step before went to, if this one goes on from it.
  let before: boolean | undefined;
  for (let i = m.trace[0]; i < m.trace[1]; i++) {
    const z = trace[3 * i + 2];
    if (Number.isNaN(z)) {
      was = before = undefined;
      continue;
    }
    const here = {
      at: at(trace[3 * i], trace[3 * i + 1], m.top),
      under: z > m.top + 1e-3,
    };
    if (was) {
      // A step belongs to what lies under where either end does.
      const covered = was.under || here.under;
      const next = `${covered === before ? "" : `M${was.at}`}L${here.at}`;
      if (covered) under += next;
      else shown += next;
      before = covered;
    }
    was = here;
  }
  return [shown, under];
}

// The rise of the reference crown (docs/mathematics.md, Climbing reliefs):
// eight millimeters over the default relief.
export const openingClimb: Climb = { high: 9.2 };
// How many landings terraces open with: at that rise, eight 0.2 mm layers
// each.
export const openingLevels = 6;
export const maxClimbLevels = 1000;

// A construction whose lines can rise, in the words of its choice under
// Heights, its report and the line followed.
export type Riser = {
  choice: string;
  // The curve its lines rise to, one of them, those that climb, and where
  // each ends.
  crest: string;
  line: string;
  climbers: string;
  end: string;
  // Construction lines that always stay low.
  low?: string;
};
const light: Riser = {
  choice: "Rise to the caustic",
  crest: "caustic",
  line: "ray",
  climbers: "each ray with a real contact",
  end: "its contact with the caustic",
  low: "incident light",
};
const normals: Riser = {
  choice: "Rise to the centers of curvature",
  crest: "evolute",
  line: "normal",
  climbers: "each normal",
  end: "its center of curvature",
};
const risers: Record<string, Riser | undefined> = {
  evolute: normals,
  catacaustic: light,
  diacaustic: light,
};
// A source's own, or, where its lines cannot rise, the evolute's, whose choice
// is then shown disabled.
export const riserOf = (source: ReliefSource): Riser =>
  ((source.kind === "curve" || source.kind === "engraving") &&
    risers[source.studies[0]?.config.kind ?? ""]) ||
  normals;

// Why a ray stays low, after its height.
export function whyLow(line: NonNullable<ClimbReport["lines"]>[number]) {
  switch (line.contact) {
    case "virtual":
      return `Its neighbors would cross it ${readout(line.length, 3)} mm behind the curve, where no light goes.`;
    case "parallel":
      return "Its neighbors run parallel to it, and never cross it.";
    case "reflected":
      return "No light passes the curve here: it is totally reflected.";
    case "unsettled":
      return "It turns too sharply here to settle where its neighbors cross it.";
    default:
      return undefined;
  }
}

// What rising draws: the curve, the far ends and the lines between them.
export const climbRoles: ReliefRole[] = [
  "curve",
  "construction",
  "construction-lines",
];

export const climbSchema: SchemaOf<Climb> = {
  fields: {
    high: { range: [0, 2000] },
    levels: { optional: { range: [2, maxClimbLevels] } },
    colors: { optional: colorsSchema },
    order: { optional: { options: { up: true, down: true } } },
    turns: { optional: { options: { magnitude: true, signed: true } } },
    // Any positive number: about the largest there is.
    full: { optional: { range: [0, 1.7e308] } },
    from: { optional: { range: [-1.7e308, 1.7e308] } },
    to: { optional: { range: [-1.7e308, 1.7e308] } },
    flow: { optional: { options: { time: true, speed: true } } },
    fullSpeed: { optional: { range: [0, 1.7e308] } },
    ...riserFields,
  },
};

// A count of landings a request may carry.
export const wholeLevels = (levels: number | undefined) =>
  levels === undefined ||
  (Number.isInteger(levels) && levels >= 2 && levels <= maxClimbLevels);

// Why lines cannot rise here, or undefined when they can.
export function climbUnavailable(
  source: ReliefSource,
  p: Pick<ReliefPhysical, "treatment">,
): string | undefined {
  if (
    (source.kind !== "curve" && source.kind !== "engraving") ||
    source.studies.some((s) => !risers[s.config.kind])
  )
    return "Only an evolute's normals and a caustic's rays rise to where their neighbors meet them.";
  if (p.treatment !== "raised")
    return "Grooves keep one depth. Choose raised lines to rise.";
  return undefined;
}

// Why members cannot rise in order here, or undefined when they can. An
// engraving of one value alone is refused by Go, which names it.
export function orderUnavailable(
  source: ReliefSource,
  p: Pick<ReliefPhysical, "treatment">,
): string | undefined {
  if (source.kind !== "engraving" || !source.values)
    return "Only an engraving's members have an order to rise in.";
  if (p.treatment !== "raised")
    return "Grooves keep one depth. Choose raised lines to rise.";
  return undefined;
}
// Why a curve cannot rise with its curvature here, or undefined when it can.
// One that is straight throughout is refused by Go.
export function turnsUnavailable(
  source: ReliefSource,
  p: Pick<ReliefPhysical, "treatment">,
): string | undefined {
  if (source.kind !== "curve" && source.kind !== "engraving")
    return "Only a study's curve rises with its curvature.";
  if (p.treatment !== "raised")
    return "Grooves keep one depth. Choose raised lines to rise.";
  return undefined;
}
// Why the climb kept with a relief does not apply here, if it does not.
const climbIdle = (
  source: ReliefSource,
  p: Pick<ReliefPhysical, "treatment" | "climb">,
) =>
  // A pursuit's arms climb in time, and a vector field's lines by time or speed,
  // whatever else is set.
  source.kind === "pursuit" || source.kind === "flow"
    ? undefined
    : (p.climb?.order
        ? orderUnavailable
        : p.climb?.turns
          ? turnsUnavailable
          : climbUnavailable)(source, p);

// A full curvature a request may carry.
const wholeFull = (full: number | undefined) =>
  full === undefined || (Number.isFinite(full) && full > 0);

// The climb a relief is asked for: none where it does not apply.
export const climbOf = (
  source: ReliefSource,
  p: Pick<ReliefPhysical, "treatment" | "climb">,
): Omit<Climb, "colors"> | undefined => {
  if (!p.climb || climbIdle(source, p)) return undefined;
  const {
    colors: _,
    riser,
    chamfer,
    order,
    turns,
    full,
    from,
    to,
    flow = "time",
    fullSpeed,
    ...rest
  } = p.climb;
  // Times belong to a pursuit or a vector field, and the other readings to other
  // sources.
  const climb =
    source.kind === "pursuit" || source.kind === "flow"
      ? {
          ...rest,
          ...(from !== undefined && { from }),
          ...(to !== undefined && { to }),
          ...(source.kind === "flow" && { flow }),
          ...(source.kind === "flow" &&
            flow === "speed" &&
            fullSpeed !== undefined && { fullSpeed }),
        }
      : {
          ...rest,
          ...(order && { order }),
          ...(turns && { turns }),
          ...(full !== undefined && { full }),
        };
  // Only the steps between landings have a profile.
  return climb.levels === undefined
    ? climb
    : { ...climb, ...askedRiser({ riser, chamfer }) };
};
// Its landings' filaments, asked for beside it.
export const climbColors = (
  source: ReliefSource,
  p: Pick<ReliefPhysical, "treatment" | "climb" | "floor">,
): StepColors | undefined =>
  climbOf(source, p)?.levels !== undefined && p.climb!.colors
    ? askedColors(p.climb!.colors, p.floor)
    : undefined;

// Settings whose rise can be prepared and linked: where no line may rise its
// fields are gone, so a rise or a count of landings left unusable there
// returns to the opening one rather than hold the solid back with nowhere to
// enter it.
export function settledClimb(
  source: ReliefSource,
  p: ReliefPhysical,
): ReliefPhysical {
  if (source.kind === "pursuit" && !p.climb)
    return { ...p, climb: { ...openingChase } };
  if (source.kind === "flow" && !p.climb)
    return { ...p, climb: { ...openingFlow } };
  const c = p.climb;
  const bad =
    c?.colors &&
    wholeLevels(c.levels) &&
    colorsProblem(c.colors, c.levels ?? openingLevels, "landing");
  if (
    !c ||
    (Number.isFinite(c.high) &&
      wholeLevels(c.levels) &&
      wholeFull(c.full) &&
      wholeFull(c.fullSpeed) &&
      wholeChamfer(c) &&
      !bad) ||
    !climbIdle(source, p)
  )
    return p;
  const levels = wholeLevels(c.levels) ? c.levels : openingLevels;
  return {
    ...p,
    climb: {
      high: Number.isFinite(c.high) ? c.high : openingClimb.high,
      ...(levels !== undefined && { levels }),
      ...(c.colors && {
        colors: colorsProblem(c.colors, levels ?? openingLevels, "landing")
          ? openingBands(levels ?? openingLevels)
          : c.colors,
      }),
      ...(c.order && { order: c.order }),
      ...(c.turns && { turns: c.turns }),
      ...(c.full !== undefined && wholeFull(c.full) && { full: c.full }),
      ...(c.from !== undefined && { from: c.from }),
      ...(c.to !== undefined && { to: c.to }),
      ...(c.flow && { flow: c.flow }),
      ...(c.fullSpeed !== undefined &&
        wholeFull(c.fullSpeed) && { fullSpeed: c.fullSpeed }),
      ...(c.riser && { riser: c.riser }),
      ...(c.chamfer !== undefined && wholeChamfer(c) && { chamfer: c.chamfer }),
    },
  };
}

// A landing's layers, as a slicer counts them.
export const landingLayers = (l: Landing) =>
  l.first === l.layer
    ? `layer ${count(l.layer)}`
    : `layers ${count(l.first)}–${count(l.layer)}`;

const squares = (v: number) => (v < 100 ? readout(v, 3) : count(Math.round(v)));
// What of a landing shows, or of its area is left level by its steps' profile.
export const landingArea = (l: Landing, shows = "shows") =>
  l.plan === undefined
    ? `${squares(l.area)} mm² ${shows}`
    : l.area > 0
      ? `${squares(l.area)} of its ${squares(l.plan)} mm² stays level`
      : `its slopes take all of its ${squares(l.plan)} mm²`;

// What was asked for where a landing stands: nothing to say when it stands
// as asked, for one level.
export function landingAsked(l: Landing) {
  const [low, high] = l.asked.map((v) => readout(v, 4));
  if (l.to > l.from)
    return ` It holds levels ${count(l.from)} to ${count(l.to)}, asked for at ${low} to ${high} mm, which share its top layer.`;
  return Math.abs(l.top - l.asked[0]) > 1e-6
    ? ` It was asked for at ${low} mm, and ends on a whole layer.`
    : "";
}

export const climbHelp = {
  heights: tiered(
    "One height, or a rise that follows the study: where its lines meet, how it turns, where lines crowd.",
    "An evolute's normals rise to centers of curvature, a caustic's rays to their real contacts; where lines cross the higher shows. Incident light stays low, as do rays without one. The curve alone can rise by how sharply it turns. Where lines crowd, height is their length nearby, blurred. All need raised lines and a floor, and print face up.",
  ),
  low: "The curve's and frame's rise: above 0, at most 20 mm.",
  // An engraving's, which may also rise member by member.
  engraving: tiered(
    "One height, members that rise in order, or another rise its lines allow.",
    "In order, each member stands by its value between the first and the last: one end low, the other high. Where members cross, the higher shows. A line every member draws alike stays low. Normals, rays, curvature and crowding rise as a single study's do. All need raised lines and a floor, and print face up.",
  ),
  lowMember: "The lowest member's and frame's rise: above 0, at most 20 mm.",
  highMember: tiered(
    "The highest member's rise above the floor: above the low rise, at most 2,000 mm.",
    "A top past the printer's build height fails the build envelope check.",
  ),
  gather: tiered(
    "A height for each member, or members gathered onto landings.",
    "A member takes the landing nearest its own height, the higher on a tie. Landings end on whole layers and can take filaments of their own.",
  ),
  high: tiered(
    "The evolute's or caustic's height above the floor: above the low rise, at most 2,000 mm.",
    "A top past the printer's build height fails the build envelope check.",
  ),
  shape: tiered(
    "Smooth slopes, or level landings between the two rises.",
    "A point stands on the landing whose asked height is nearest, the higher on a tie. The first and last landings are half as long as the others.",
  ),
  levels: tiered(
    "How many landings, an equal rise apart: 2–1,000.",
    "Each top moves to the nearest whole layer above the floor. Landings that share a layer become one, and the report names them. Changing layers moves tops, never the landings' edges.",
  ),
};
