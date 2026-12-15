// The zoetrope: one period of a three-body history cut into pictures and
// set around a slotted drum (docs/mathematics.md, A three-body zoetrope).
// Go (zoetrope.Plan) works out every length, position and sightline; the
// page draws them, turns the drum and exports it.
import { tiered } from "../help";
import { count as formatCount } from "../number-format";
import { conform, type SchemaOf } from "../study-link";
import type { ThreeBodyRequest } from "../threebody/model";
import type { Vec } from "../types";
import { zoetropePhysicalLink, type ZoetropePhysical } from "./physical";

// zoetrope.Design: the first picture's time, the count, the drum and the
// eye in millimeters, how the pictures are drawn, and the light inside.
export type ZoetropeDrum = {
  start: number;
  count: number;
  radius: number;
  tileHeight: number;
  gap: number;
  slit: number;
  slitHeight: number;
  wall: number;
  distance: number;
  height: number;
  upright: boolean;
  body: number;
  line: number;
  margin: number;
  light: number;
};
// Through the slits, the same nearer, the plan, or the pictures laid flat.
export type ZoetropeShow = "slits" | "closer" | "above" | "flat";
export const throughSlits = (show: ZoetropeShow) =>
  show === "slits" || show === "closer";
// What a three-body study keeps of its drum: the drum, how it turns, how
// many turns its movie takes, and how it is shown. Whether the view
// flickers is never saved: it always opens steady.
export type ZoetropeStudy = {
  drum: ZoetropeDrum;
  // Turns a second, and whether it turns clockwise from above, which plays
  // the orbit backward.
  speed: number;
  clockwise: boolean;
  turns: number;
  show: ZoetropeShow;
  color: boolean;
  // Open over the study, as a link can save it.
  open?: boolean;
  // The print's settings, once Make physical has been opened.
  physical?: ZoetropePhysical;
};
export type ZoetropeRequest = {
  history: ThreeBodyRequest;
  period: number;
  drum: ZoetropeDrum;
};

// As zoetrope.Opening.
export const defaultZoetrope: ZoetropeStudy = {
  drum: {
    start: 0,
    count: 16,
    radius: 90,
    tileHeight: 52,
    gap: 4,
    slit: 3,
    slitHeight: 40,
    wall: 2,
    distance: 350,
    height: 145,
    upright: true,
    body: 7.5,
    line: 1.2,
    margin: 1.5,
    light: 3,
  },
  speed: 0.75,
  clockwise: false,
  turns: 6,
  show: "slits",
  color: true,
};

export const zoetropeLimits = {
  // zoetrope's own bound, where drawing the pictures flat takes seconds.
  count: [3, 100_000] as [number, number],
  // Slower, a picture stays for seconds and nothing seems to move; faster,
  // a turn takes fewer than six screen refreshes.
  speed: [0.01, 10] as [number, number],
  // A movie of 7,200 frames at 15 a second, at the greatest speed.
  turns: [1, 4800] as [number, number],
} as const;

export type Drum = {
  count: number;
  radius: number;
  shell: number;
  wall: number;
  slit: number;
  slitBottom: number;
  slitTop: number;
  tileHeight: number;
  distance: number;
  height: number;
};
export type Strip = {
  style: {
    upright: boolean;
    margin: number;
    body: number;
    line: number;
    stretch: number;
  };
  tileWidth: number;
  tileHeight: number;
  ids: string[];
  times: number[];
  places: Vec[][];
  paths: [Vec[], Vec[], Vec[]];
  marks: [Vec[][], Vec[][], Vec[][]];
  center: Vec;
  scale: number;
  size: number;
  clearance: number;
  leap: number;
};
export type ZoetropeBuild = {
  drum: Drum;
  optics: {
    stretch: number;
    blur: number;
    open: number;
    eyeLow: number;
    eyeHigh: number;
    edge: number;
    pictures: number;
    degrees: number;
    tileWidth: number;
    straight: number;
    overJoints: boolean;
  };
  strip: Strip;
  distinct: number;
  light: { paper: number; ink: number; veil: number; contrast: number };
  view: { columns: number; edge: number; table: number[] };
};
export type ZoetropeReport = {
  loop: {
    start: number;
    count: number;
    period: number;
    eligible: boolean;
    reason?: string;
    tolerance: number;
    position: number;
    velocity: number;
    asked: number;
    unlabeled: number;
    trade: [number, number, number];
    end: number;
  };
  build?: ZoetropeBuild;
};

// The drum's drawing has the notebooks' page, as its stills and movies do.
export const zoetropePage = { width: 1000, height: 760 };
// The wall above the slits, and the floor's thickness, mm: drawn, never
// seen through.
export const rim = 6;
export const floor = 3;

const turn = 2 * Math.PI;
// Where the drum stands at a share of a turn since the motion's start, in
// radians counterclockwise from above. It starts half a pitch past its
// first slit, so that the picture straight ahead stands whole.
export const turnedAt = (
  turns: number,
  { count }: { count: number },
  clockwise: boolean,
) => (clockwise ? -1 : 1) * (Math.PI / count + turn * turns);
// The same, undone: turns since the start, whole turns and all.
export const turnsAt = (
  turned: number,
  { count }: { count: number },
  clockwise: boolean,
) => ((clockwise ? -turned : turned) - Math.PI / count) / turn;
// How the drum came to its angle: which way it last went, and where it
// turned back before that, oldest first, when a hand rocked it. Before the
// first of those it had gone the one way for long.
export type Turning = { turned: number; clockwise: boolean; backs: number[] };
// Turnings back remembered: a hand that rocks the drum ever less, this many
// times over, has long since stopped crossing slits.
export const mostBacks = 16;
export function turnedTo(path: Turning, to: number): Turning {
  if (to === path.turned) return path;
  const clockwise = to < path.turned;
  const backs =
    clockwise === path.clockwise
      ? [...path.backs]
      : [...path.backs, path.turned].slice(-mostBacks);
  // Past where the turn before last began, it is as if neither turning back
  // had happened: this turn has crossed all they did.
  for (
    let before = backs.at(-2);
    before !== undefined && (clockwise ? to <= before : to >= before);
    before = backs.at(-2)
  )
    backs.splice(-2);
  return { turned: to, clockwise, backs };
}
// The slit, counted on turn after turn, that last crossed a line of sight
// slit 0 crosses at an angle: the last one within the latest of the turns
// that crossed any. The view's program does the same (observer.ts).
export function lastSlit(path: Turning, middle: number, pitch: number) {
  let { turned: end, clockwise } = path;
  for (let i = path.backs.length - 1; ; i--) {
    // Plus 0, since rounding up can give −0.
    const j = (clockwise ? Math.ceil : Math.floor)((end - middle) / pitch) + 0;
    if (i < 0) return j;
    const at = middle + j * pitch,
      start = path.backs[i];
    if (clockwise ? at <= start : at >= start) return j;
    end = start;
    clockwise = !clockwise;
  }
}
// The picture last shown straight ahead, from 0.
export function pictureAt(b: ZoetropeBuild, path: Turning) {
  const { columns, edge, table } = b.view,
    n = b.drum.count,
    pitch = turn / n;
  const c = Math.min(
    columns - 1,
    Math.floor(((b.optics.straight / edge) * 0.5 + 0.5) * columns),
  );
  // At rest on a slit either way of rounding shows the same picture.
  const slack = (path.clockwise ? 1e-3 : -1e-3) * pitch;
  const j = lastSlit(
    path,
    (table[8 * c] + table[8 * c + 1]) / 2 + slack,
    pitch,
  );
  return ((j % n) + n) % n;
}

// One picture's drawing as SVG path data, in millimeters from the middle of
// its lower edge, y down: the orbit, and each body's mark about its center.
export const mark = (v: number) => Math.round(v * 1000) / 1000;
const contour = (pts: Vec[]) =>
  pts.map(({ x, y }, i) => `${i ? "L" : "M"}${mark(x)} ${mark(-y)}`).join("") +
  "Z";
export const orbitPaths = (s: Strip) =>
  s.style.line > 0 ? s.paths.map(contour) : [];
export const markPaths = (s: Strip) =>
  s.marks.map((m) => m.map(contour).join(""));
// The orbit stops a line's width short of each body: the half axes of the
// ellipse it clears.
export const clearing = (s: Strip) => {
  const r = s.style.body / 2 + s.style.line;
  return { x: r * s.style.stretch, y: r };
};

// The record an export carries: the history and its loop, the drum and its
// optics, and the one transform and reading order its pictures share. A
// picture's place in the ring, and its time, follow from its number.
export function zoetropeRecord(
  source: {
    history: ThreeBodyRequest;
    configuration: { name: string; title: string; source: string };
    edited: boolean;
  },
  loop: ZoetropeReport["loop"],
  b: ZoetropeBuild,
) {
  const s = b.strip;
  return {
    kind: "zoetrope",
    units: "millimeters; times in the history's units",
    configuration: source.configuration,
    edited: source.edited,
    bodies: source.history.bodies,
    duration: source.history.duration,
    loop: {
      start: loop.start,
      period: loop.period,
      phases: "t = start + k·period/count for picture k + 1, k = 0 … count − 1",
      position: loop.position,
      velocity: loop.velocity,
      tolerance: loop.tolerance,
    },
    drum: b.drum,
    optics: b.optics,
    pictures: {
      count: s.ids.length,
      ids: "picture/1 … picture/count",
      pitch: s.tileWidth,
      height: s.tileHeight,
      style: s.style,
      marks: ["disk", "ring", "triangle, pointing up"],
      center: s.center,
      scale: s.scale,
      transform: s.style.upright
        ? "(u, v) = (−(y − center.y), x − center.x); drawn at (stretch·scale·u, height/2 + scale·v) from the middle of the picture's lower edge, right and up"
        : "(u, v) = (x − center.x, y − center.y); drawn at (stretch·scale·u, height/2 + scale·v) from the middle of the picture's lower edge, right and up",
      order:
        "facing the wall from inside the drum, pictures 1, 2, 3, … run left to right; picture k + 1's middle is at azimuth 90° − k·360°/count, counterclockwise from above, with slit k + 1 opposite",
      forward: "turning counterclockwise from above",
    },
  };
}
// Every picture's number, time and bodies, for the strip's vector file.
export const pictureList = (s: Strip) =>
  s.ids.map((id, k) => ({ id, time: s.times[k], bodies: s.places[k] }));

const size = { range: [0, 1e6] as [number, number] };
const schema: SchemaOf<Omit<ZoetropeStudy, "physical">> = {
  fields: {
    drum: {
      fields: {
        start: { range: [0, 10000] },
        count: { range: [...zoetropeLimits.count] },
        radius: size,
        tileHeight: size,
        gap: size,
        slit: size,
        slitHeight: size,
        wall: size,
        distance: size,
        height: size,
        upright: "boolean",
        body: size,
        line: size,
        margin: size,
        light: size,
      },
    },
    speed: { range: [...zoetropeLimits.speed] },
    clockwise: "boolean",
    turns: { range: [...zoetropeLimits.turns] },
    show: { options: { slits: true, closer: true, above: true, flat: true } },
    color: "boolean",
    open: { optional: "boolean" },
  },
};
// A drum's settings in a study link. Go checks the drum and its print again.
export function zoetropeLink(value: unknown, path: string): ZoetropeStudy {
  const has =
    typeof value === "object" && value !== null && "physical" in value;
  const { physical, ...drum } = (has ? value : {}) as Record<string, unknown>;
  const out = conform<Omit<ZoetropeStudy, "physical">>(
    has ? drum : value,
    schema,
    defaultZoetrope,
    path,
  );
  return physical === undefined
    ? out
    : { ...out, physical: zoetropePhysicalLink(physical, `${path}.physical`) };
}

const L = zoetropeLimits;
// Each numeric setting's label, which its refusals name it by, and help.
export const drumFields = {
  count: [
    "Pictures",
    tiered(
      "How many pictures, and slits, share one orbit: 3 or more.",
      `More pictures make smaller steps, so each body is easier to follow, but narrower pictures. At most ${formatCount(L.count[1])}, and the slits must leave some wall between them.`,
    ),
  ],
  start: [
    "First picture at",
    tiered(
      "The first picture's time, from 0 to one period.",
      "Later pictures follow at equal times. Starting a whole picture later gives the same strip one picture on.",
    ),
  ],
  radius: [
    "Drum radius",
    tiered(
      "From the axis to a picture's middle, mm.",
      "No dimension here can pass 1,000,000 mm.",
    ),
  ],
  tileHeight: ["Picture height", "Each picture's height, mm."],
  slit: [
    "Slit width",
    tiered(
      "Narrower slits are sharper and dimmer, mm.",
      "A picture blurs sideways by about a slit's width as it passes, and not at all up and down.",
    ),
  ],
  slitHeight: ["Slit height", "Taller slits suit more eye heights, mm."],
  gap: ["Gap", "From the pictures' top to the slits, mm."],
  wall: ["Wall", "The slit wall's thickness, mm."],
  distance: ["Eye distance", "From the drum's axis, mm; outside the drum."],
  height: ["Eye height", "Above the pictures' lower edge, mm."],
  body: ["Mark size", "The circle each body's mark fits, mm."],
  line: ["Orbit line", "The orbit's width, mm; 0 leaves it out."],
  margin: ["Margin", "Kept clear inside each picture's edges, mm."],
  light: [
    "Light inside",
    tiered(
      "Times the light falling on the drum's outside, at most 1,000,000.",
      "Between slits the eye sees the drum's black outside, which veils the pictures. A lamp above the drum restores the contrast.",
    ),
  ],
} as const;
export type DrumNumber = keyof typeof drumFields;

export const zoetropeHelp = {
  figure:
    "A standing eight fills a tall, narrow picture; a lying one is drawn much smaller.",
  color:
    "Their shapes tell the bodies apart without it, as in a print with one dark filament.",
  speed: tiered(
    `Turns a second, ${L.speed[0]}–${L.speed[1]}; one turn plays one period.`,
    "The drum shows every picture once a turn, so this sets the pictures a second, not time units a second as for three bodies.",
  ),
  direction: "As seen from above. Clockwise plays the orbit backward.",
  light: tiered(
    "Steady holds each glimpse until the next slit brings another.",
    "Flickering gives every screen refresh the light a real drum would send in that time, dark between slits. It opens steady each time, and a movie uses the choice made here.",
  ),
  turns: `Whole turns in the movie, ${L.turns[0]}–${formatCount(L.turns[1])}; its end meets its start.`,
  progress: "Seek within one turn, which is one period.",
};
