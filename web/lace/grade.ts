// A lace whose lines stand at different heights (#779; physical/grade.go): by
// hyperbolic distance from a point, by the generation each tile was reflected
// in, or tile about tile. The setting a link saves, when it applies, the
// report Go returns, and the words for them.
import { tiered } from "../help";
import { count, plural, readout } from "../number-format";
import type { ClimbOrder, ClimbReport } from "../relief/climb";
import type { SchemaOf } from "../study-link";
import type { LaceResult } from "./model";
import type { LacePhysical } from "./physical";
import { sidesOf, tilingOf } from "./tilings";

export type GradeBy = "distance" | "generation" | "neighbors";
// Every reading's values are kept while another is chosen. Order is "up" for
// the center, or the first tile, low. High is the rise at the distance full,
// automatic when absent, measured from the first tile's center, or the disk's
// with from; layers, how many printed layers a step rises.
export type Grade = {
  by: GradeBy;
  order: ClimbOrder;
  high: number;
  full?: number;
  from?: "disk";
  layers: number;
  // Whether a bowl takes them too (#780). Links made before one could hold a
  // disk's heights beside a bowl of one height, which opens as it did.
  bowl?: boolean;
};
// Mirrors physical.Grade: the reading's own values alone.
export type GradeRequest = {
  by: GradeBy;
  order: ClimbOrder;
  high?: number;
  full?: number;
  from?: "disk";
  layers?: number;
};

// One step has to say what a whole flight of them does, so neighbors open
// farther apart.
const openingLayers = { distance: 4, generation: 4, neighbors: 10 };
export const openingGrade = (by: GradeBy = "distance"): Grade => ({
  by,
  order: "up",
  high: 6,
  layers: openingLayers[by],
});
// Another reading of the same settings: layers still as they opened open as the
// new reading's, and a value left unusable, whose field may now be hidden, as it
// opened too.
export const readBy = (g: Grade, by: GradeBy): Grade =>
  settledGrade({
    ...g,
    by,
    layers: g.layers === openingLayers[g.by] ? openingLayers[by] : g.layers,
  });

// The most layers a link carries: the tallest climb's in the thinnest. Go
// bounds the rise itself.
const maxLayers = 50_000;
const highs: [number, number] = [0, 2000];
const fulls: [number, number] = [0, 1000];
export const gradeSchema: SchemaOf<Grade> = {
  fields: {
    by: { options: { distance: true, generation: true, neighbors: true } },
    order: { options: { up: true, down: true } },
    high: { range: highs },
    full: { optional: { range: fulls } },
    from: { optional: { options: { disk: true } } },
    layers: { range: [1, maxLayers] },
    // Absent in older links, whose bowls keep one height.
    bowl: { optional: "boolean" },
  },
};

// Why the lines keep one height here, or undefined when they can differ.
export const gradeUnavailable = (
  p: Pick<LacePhysical, "treatment">,
): string | undefined =>
  p.treatment !== "raised"
    ? "Grooves keep one depth. Choose raised lines to rise."
    : undefined;
export const gradeOf = (
  p: Pick<LacePhysical, "treatment" | "shape" | "grade">,
): Grade | undefined =>
  gradeUnavailable(p) || (p.shape === "bowl" && !p.grade?.bowl)
    ? undefined
    : p.grade;
// The heights a bowl takes from the disk it was, and those chosen on one.
export const onBowl = (g: Grade): Grade => ({ ...g, bowl: true });
export function gradeRequest(g: Grade): GradeRequest {
  const { by, order, high, full, from, layers } = g;
  return by === "distance"
    ? {
        by,
        order,
        high,
        ...(full !== undefined && { full }),
        ...(from && { from }),
      }
    : { by, order, layers };
}

// Whether tiles can alternate: an even number must meet at each corner.
export const alternates = (tiling: string) => tilingOf(tiling).q % 2 === 0;
// Go's own refusal (physical/grade.go, readGrade), said before it is asked.
export const cannotAlternate = (tiling: string) =>
  `Neighbors cannot alternate here: ${tilingOf(tiling).around} tiles meet at each corner, and going around them low, high, low, … leaves the last beside the first at the same height. A tiling with an even number at each corner alternates, as {5,4} does.`;

const wholeLayers = (n: number) =>
  Number.isInteger(n) && n >= 1 && n <= maxLayers;
// Neighbors asked for where they cannot alternate: a setting a link still
// holds, for the tiling may change.
export const obstructed = (g: Grade | undefined, tiling: string) =>
  g?.by === "neighbors" && !alternates(tiling)
    ? { field: "grade.by", message: cannotAlternate(tiling) }
    : undefined;
// A value no link can hold, before Go is asked.
export function gradeProblem(g: Grade) {
  if (g.by === "distance") {
    if (!Number.isFinite(g.high))
      return { field: "grade.high", message: "Enter a length in millimeters." };
    // Go reads 0 as automatic, which an empty field asks for.
    return g.full === undefined || g.full > 0
      ? undefined
      : {
          field: "grade.full",
          message:
            "The distance of full height must be above 0; empty chooses it automatically.",
        };
  }
  return wholeLayers(g.layers)
    ? undefined
    : {
        field: "grade.layers",
        message: "Layers per step must be a whole number, 1 or more.",
      };
}
// A link's whole layers.
export const gradeWhole = (g: Grade | undefined) =>
  !g || Number.isInteger(g.layers);
// Settings a link can hold: a value it cannot, whose field has gone, returns to
// the opening one.
const holds = ([least, most]: [number, number], v: number) =>
  v >= least && v <= most;
export function settledGrade(g: Grade): Grade {
  const { by, order, from, bowl } = g;
  const open = openingGrade(by);
  return {
    by,
    order,
    high: holds(highs, g.high) ? g.high : open.high,
    ...(g.full !== undefined && holds(fulls, g.full) && { full: g.full }),
    ...(from && { from }),
    layers: wholeLayers(g.layers) ? g.layers : open.layers,
    ...(bowl && { bowl }),
  };
}

// physical.GradeReport. Lengths are millimeters, a bowl's out from its hollow
// along the shell's normal; at is the point distances are measured from, or the
// first tile's center. A bowl lists no landings: no printed layer follows one.
export type GradeReport = {
  by: GradeBy;
  order: ClimbOrder;
  low: number;
  high: number;
  frame: number;
  frameTo: number;
  from?: "disk";
  at: [number, number];
  full?: number;
  // The least and greatest distance around the lace's edge.
  edge?: [number, number];
  chord?: number;
  generations?: TileGeneration[];
  // The tiles low and high.
  neighbors?: [number, number];
  landings?: ClimbReport["landings"];
  loweredAt?: number[];
};
// A generation's tiles that print, those left out or cut to scraps by the rim,
// and its top.
export type TileGeneration = {
  generation: number;
  tiles: number;
  left: number;
  top: number;
};
// The report as the tilted view reads a climb's.
export const gradeClimb = (r: GradeReport): ClimbReport => ({
  low: r.low,
  high: r.high,
  regions: 0,
  walls: 0,
  roles: [],
  ...(r.landings && { landings: r.landings, levels: r.landings.length }),
});

const mm = (v: number) => `${readout(v, 4)} mm`;
const center = (r: Pick<GradeReport, "from">) =>
  r.from ? "the disk's center" : "the first tile's center";

// What a landing holds, by its top, for the note beside Show a landing.
export function landingTiles(r: GradeReport, top: number): string {
  const at = (z: number) => Math.abs(z - top) < 1e-6;
  if (r.neighbors) return at(r.high) ? ", every other tile," : ", the rest,";
  const g = r.generations?.find((x) => x.tiles > 0 && at(x.top));
  return g
    ? g.generation
      ? `, generation ${count(g.generation)},`
      : ", the first tile,"
    : "";
}

// Which end stands low, beside Reverse the climb, as asked for: the drawing may
// still be on its way.
export function gradeEnds(r: GradeReport, order: ClimbOrder) {
  const [low, high] = order === "up" ? ["low", "high"] : ["high", "low"];
  if (r.by === "distance")
    return `The lace stands ${low} at ${center(r)} and ${high} a distance of ${readout(r.full!, 3)} from it.`;
  if (r.by === "neighbors")
    return `The first tile stands ${low} and its neighbors ${high}.`;
  const last = r.generations!.filter((g) => g.tiles > 0).at(-1)!;
  return `The first tile stands ${low} and generation ${count(last.generation)} ${high}.`;
}

// Where the lace stands, for the report.
export function gradeTops(
  r: GradeReport,
  rest: number,
  framed: boolean,
  // An openwork bowl's lip, which its band runs to.
  lip?: number,
) {
  const floor = rest ? ` The floor's top is at ${mm(rest)}.` : "";
  const frame = framed
    ? r.frameTo - r.frame > 0.005
      ? ` The frame runs from ${mm(r.frame)} to ${mm(r.frameTo)}, by its own distance.`
      : ` The frame stands at ${mm(r.frame)}.`
    : "";
  const band =
    lip === undefined
      ? ""
      : ` The band runs from there to the ${readout(lip, 3)} mm lip.`;
  if (r.by === "distance") {
    const [near, far] = r.edge!;
    const around =
      far - near < 0.005
        ? `all ${readout(far, 3)} away`
        : `${readout(near, 3)} to ${readout(far, 3)} away`;
    return `Lines stand from ${mm(r.low)} to ${mm(r.high)}, by hyperbolic distance from ${center(r)}. The lace's edge is ${around}, and full height is reached at ${readout(r.full!, 3)}.${frame}${band}${floor}`;
  }
  if (r.by === "neighbors")
    return `${plural(r.neighbors![1], "tile")} ${r.neighbors![1] === 1 ? "stands" : "stand"} at ${mm(r.high)} and ${count(r.neighbors![0])} at ${mm(r.low)}, neighbor about neighbor. Shared sides stay low.${frame}${band}${floor}`;
  return `Each tile stands by its reflections from the first, from ${mm(r.low)} to ${mm(r.high)}.${frame}${band}${floor}`;
}
// What a bowl's heights are measured from, before them.
export const shellHeights =
  "Heights stand out from the hollow, square to its wall.";
export function tileGenerationText(g: TileGeneration) {
  const name = g.generation
    ? `Generation ${count(g.generation)}`
    : "The first tile";
  const left = `${count(g.left)} left out`;
  if (!g.tiles) return `${name}: none prints; ${left}.`;
  return `${name}: ${g.generation ? `${plural(g.tiles, "tile")}, ` : ""}${mm(g.top)} high${g.left ? `; ${left}` : ""}.`;
}

// The tiles about the corner nearest the middle of the disk that the patch
// completes, in order around it, each beside the next; none where it completes
// no corner. Of an odd number, the last meets the first.
export function cornerRing(r: LaceResult): number[] {
  const p = sidesOf(r),
    q = tilingOf(r.tiling).q;
  let corner = -1,
    near = Infinity;
  r.vertex.forEach((v, i) => {
    const d = Math.hypot(v.x, v.y);
    if (r.vertexTiles[i] === q && d < near) [corner, near] = [i, d];
  });
  if (corner < 0) return [];
  const at = r.vertex[corner];
  const around: [number, number][] = [];
  for (let i = 0; i < r.center.length; i++)
    if (r.corners.slice(p * i, p * (i + 1)).includes(corner)) {
      const c = r.center[i];
      around.push([Math.atan2(c.y - at.y, c.x - at.x), i]);
    }
  return around.sort((a, b) => a[0] - b[0]).map(([, i]) => i);
}

export const gradeLabels: Record<string, string> = {
  grade: "Heights",
  "grade.by": "Heights",
  "grade.order": "Heights",
  "grade.high": "High rise (mm)",
  "grade.full": "Full height at",
  "grade.from": "Measured from",
  "grade.layers": "Layers per step",
};

// Each control's help: the essentials first, the engine's limits stated
// (physical/grade.go, validate).
export const gradeHelp = {
  by: tiered(
    "One height, or lines that rise by distance, generation or neighbor.",
    "Distance is the hyperbolic plane's own, so the disk's rim is infinitely far. A generation counts reflections from the first tile, and a shared side takes its earlier tile's. Neighbors alternate only where an even number of tiles meets at each corner. Where lines cross, the higher shows. Rising needs raised lines, and a disk printed face up.",
  ),
  shell: tiered(
    "One height, or lines that rise out of the bowl by distance, generation or neighbor.",
    "Each is read on the flat disk, then stands square to the bowl's wall, so the hollow stays round. Printed layers cut across the lace, so a filament change follows the print's height, not one height of the lace. Neighbors need an even number of tiles at each corner. Rising needs raised lines.",
  ),
  shellLayers: tiered(
    "A step's thickness, in layer heights: a whole number, 1 or more.",
    "It is measured out from the bowl's wall. The printed layers cut across it.",
  ),
  low: "The lowest lines' rise: above 0, at most 20 mm.",
  high: tiered(
    "Rise at full height: above the low, at most 2,000 mm.",
    "A top past the printer's build height fails the build envelope check.",
  ),
  full: tiered(
    "The hyperbolic distance where lines stop rising; empty is the lace's edge.",
    "Above 0. Lines farther away keep full height. The report says what an empty one came to.",
  ),
  from: tiered(
    "The lace's own first tile, or the disk's middle.",
    "They are one point until the lace is moved. The first tile's center carries its heights along; the disk's leaves them in place while the lace passes under.",
  ),
  layers: tiered(
    "How many printed layers a step rises: a whole number, 1 or more.",
    "Every step is alike, so a deeper lace adds steps and moves none. The whole rise may be at most 2,000 mm.",
  ),
};
