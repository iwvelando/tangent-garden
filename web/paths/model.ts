// A printable path solid (physical/path.go): the request and report Go
// exchanges with the workshop, the settings a study link carries, and the
// sources the 3D and 4D notebooks hand it. Field names follow Go's JSON;
// bulk arrays travel as typed arrays.
import { conform, LinkError, type SchemaOf } from "../study-link";
import {
  defaultProfile,
  defaultProfiles,
  profileLinkSchema,
  profileText,
  profileValues,
  type Profile,
  type ProfileValues,
} from "../print-settings";
import { tiered } from "../help";
import type {
  FieldConfig,
  SpatialConfig,
  SpatialPursuitConfig,
} from "../spatial/types";
import type { FamilyGap, FamilyReport, FamilySlot } from "./family";

import type { Config as TesseractConfig } from "../tesseract/types";
import type {
  FrameworkReport,
  FrameworkSettings,
  FrameworkSource,
  FourRequest,
} from "../tesseract/four-print";

export type Policy = "auto" | "union" | "sweep";

// A source as Go reads it: the spatial notebook's base curve, a vector
// field's trajectories over an interval (./flight.ts), a pursuit's paths over
// one (./chase.ts), a spatial engraving's
// family of curves (./family.ts), the 4D
// weave's complete circles, polylines another source sampled (a
// three-body history's bodies, with the history's record as provenance),
// or a 4D dual pair's projected framework (../tesseract/four-print.ts).
// Omit leaves members out by ID.
export type SpatialPathRequest =
  | { format: "torus"; radius: number; tube: number; p: number; q: number }
  | {
      format: "parametric";
      curve: SpatialConfig["curve"];
    }
  | { format: "harmonic"; harmonic: SpatialConfig["harmonic"] };
export type WeavePathRequest = Pick<
  TesseractConfig,
  "curves" | "count" | "samples" | "clip" | "angles"
> & {
  object: "weave";
  mode: "stereo";
  weave: {
    family: "tori" | "fibers";
    alpha: number;
    spread: number;
    alphaFrom: number;
    alphaTo: number;
  };
};
export type PathPolyline = {
  id: string;
  label?: string;
  closed: boolean;
  points: [number, number, number][];
  error: number;
};
export type PathSource =
  | { kind: "spatial"; spatial: SpatialPathRequest; omit?: string[] }
  | {
      kind: "flight";
      flight: { field: FieldConfig } & FlightPrint;
      omit?: string[];
    }
  | {
      kind: "chase";
      chase: { pursuit: SpatialPursuitConfig } & FlightPrint;
      omit?: string[];
    }
  | { kind: "weave"; weave: WeavePathRequest; omit?: string[] }
  | {
      kind: "polyline";
      polylines: PathPolyline[];
      omit?: string[];
      provenance?: object;
    }
  | { kind: "framework"; framework: FrameworkSource; omit?: string[] }
  | {
      kind: "family";
      family: {
        spatial: SpatialPathRequest;
        target: "radius" | "tube" | "a";
        values: number[];
        meet?: FamilyPrint["meet"];
        ties?: FamilyTies;
      };
      omit?: string[];
    };
// What a family's print keeps beside the solid's settings: whether its members
// print or the study's own curve, whether overlapping tubes join, and the ties:
// rods from each member to the next at evenly spaced places along the curve,
// the first at start, or found where that is absent.
export type FamilyTies = { count: number; start?: number; diameter: number };
export type FamilyPrint = {
  print: "members" | "curve";
  meet: "apart" | "join";
  ties?: FamilyTies;
};
// What a flight's print keeps beside the solid's settings: the interval, in
// the field's own time, and the turns about x and then y, in degrees. A
// pursuit's paths have a meet too: whether they stay apart or join where they
// end together. Only theirs have one.
export type ChaseMeet = "apart" | "join";
export type FlightPrint = {
  start: number;
  end: number;
  tilt: [number, number];
  meet?: ChaseMeet;
};
// Feet keeps the disk under only what it holds: the places the tubes sink into
// it, the posts and the point below the center of mass. Absent, it reaches under
// the whole piece.
export type PathBase = {
  thickness: number;
  sink: number;
  margin: number;
  feet?: boolean;
};
// An upright rod from the bed into a curve, at its parameter t: a flight's or
// a chase's time. member is the curve's ID.
export type PathPost = { member: string; t: number; diameter: number };
// Printing separately: the XY fit on each mating side and the glue well's
// depth below the shoulder, in millimeters, and the members printed as
// one piece on a shared foot, by ID.
export type PathSeparate = { fit: number; end: number; together?: string[] };
export type PathSolidRequest = {
  version: 1;
  sources: PathSource[];
  joints?: [number, number][];
  policy: Policy;
  size: number;
  diameter: number;
  clearance: number;
  tolerance: number;
  grid?: number;
  base?: PathBase;
  posts?: PathPost[];
  separate?: { fit: number; end: number; together?: string[][] };
  profile: Profile;
};

export type CheckItem = {
  id: string;
  label: string;
  required: boolean;
  status: "pass" | "fail" | "unresolved" | "warn";
  evidence: "exact" | "conservative" | "sampled" | "measured" | "estimated";
  value: number;
  limit: number;
  detail: string;
  hint?: string;
};
export type MemberReport = {
  id: string;
  label: string;
  source: number;
  closed: boolean;
  length: number;
  samples: number;
  error: number;
  evidence: CheckItem["evidence"];
  minRadius: number;
  corners: number;
  base: boolean;
  component: number;
};
export type PathSourceReport = {
  kind: PathSource["kind"];
  members: string[];
  labels: string[];
  omitted: string[];
  clipped: string[];
  family?: FamilySlot[];
};
export type PathMarker = {
  kind: string;
  at: [number, number, number];
  members: number[];
  detail: string;
};
// A screw about the vertical through axis, rising pitch millimeters a
// turn; hand +1 turns counterclockwise seen from above while rising, −1
// clockwise, 0 is a straight lift.
export type Screw = { axis: [number, number]; pitch: number; hand: -1 | 0 | 1 };
// One piece's insertion: down the screw from above the pieces already
// placed, then straight down lift into its pocket (physical.AssemblyStep).
export type AssemblyStep = {
  piece: number;
  screw: Screw;
  turns: number;
  rise: number;
  lift: number;
  gap: number;
};
export type SeparateReport = {
  fit: number;
  end: number;
  depth: number;
  shoulder: number;
  chamfer: number;
  floor: number;
  web: number;
  radius: number;
  grown: number;
  feet: {
    members: number[];
    piece: number;
    center: [number, number];
    radius: number;
    flat: number;
    facing: number;
    bound: number;
    footprint: number;
  }[];
  assembly: {
    found: boolean;
    steps: AssemblyStep[];
    blocked: number[];
    need: number;
    step: number;
    tests: number;
  };
  pieces: {
    name: string;
    members: number[];
    disk: boolean;
    size: [number, number, number];
    print: [number, number, number];
    triangles: number;
    bytes: number;
  }[];
  together: boolean;
};
// One replayed trajectory (physical.FlightReport): its seed from 1, the
// interval, how the whole run ended and whether the interval reaches that,
// and the solver's own error in millimeters.
export type FlightReport = {
  seed: number;
  start: number;
  end: number;
  stop: { time: number; reason: string; steps: number };
  final: boolean;
  solver: number;
  parts: number;
  known: number;
};
// What a pursuit's paths became (physical.PathChase): how the whole chase
// ended, how the printed paths end, which of them meet, each one's gap to the
// next, and where every printed pursuer is at each time. Lengths are
// millimeters; capture counts pursuers from 0.
export type ChaseReport = {
  source: number;
  reason: "capture" | "end" | "exhausted";
  time: number;
  capture: { time: number; pursuer: number; target: number } | null;
  final: boolean;
  within: number;
  meet: ChaseMeet;
  ending: "point" | "close" | "some" | "apart" | "alone";
  nearest: number;
  reach: number;
  met: string[][];
  joined: {
    ids: [string, string];
    distance: number;
    neck: number;
    at: [number, number, number];
    length?: number;
  }[];
  neighbors: FamilyGap[];
  times: number[];
  places: [number, number, number][][];
};
export type PathSolid = {
  validated: boolean;
  checks: CheckItem[];
  mesh: {
    volume: number;
    area: number;
    min: [number, number, number];
    max: [number, number, number];
    components: number;
  };
  members: MemberReport[];
  excluded: string[];
  sources: PathSourceReport[];
  // A joint is the part made of several paths' last turns, where they meet.
  components: {
    members: number[];
    base: boolean;
    volume: number;
    joint?: boolean;
  }[];
  markers: PathMarker[];
  policy: Policy;
  scale: number;
  radius: number;
  grid: number;
  sides: number;
  baseRadius: number;
  offset: [number, number, number];
  settings: PathSolidRequest;
  stats: {
    samples: number;
    candidates: number;
    blocks: number;
    nodes: number;
    evaluations: number;
    triangles: number;
    vertices: number;
    pairTests: number;
    rayTests: number;
    gapTests: number;
    packageBytes: number;
    milliseconds: number;
    memory: number;
    phases: {
      Sample: number;
      Paths: number;
      Build: number;
      Validate: number;
      Package: number;
    };
  };
  separate?: SeparateReport;
  flights?: FlightReport[];
  chase?: ChaseReport;
  family?: FamilyReport;
  // A framework's provenance and what its shadow added.
  framework?: FrameworkReport;
  vertices: Float64Array;
  triangles: Int32Array;
  parts: Int32Array;
  package: Uint8Array;
  // Printed separately, each piece's own file, in separate.pieces' order.
  piecePackages: Uint8Array[];
};

// The settings version a link and a package record
// (physical.PathSettingsVersion).
export const pathVersion = 1;

// What a 3D or 4D study link saves of the workshop (docs/permalinks.md):
// the solid's settings, the members left out by ID, a flight's interval, tilt
// and posts, a framework's own settings, a family's, the profile's values, and whether the workshop is open. The
// grid is absent for an automatic step, the base when the sculpture
// stands on the bed, the framework's settings until a framework's
// workshop has opened. Lengths are millimeters.
export type PathPhysical = {
  version: 1;
  open?: boolean;
  policy: Policy;
  size: number;
  diameter: number;
  clearance: number;
  tolerance: number;
  grid?: number;
  base?: PathBase;
  separate?: PathSeparate;
  omit?: string[];
  flight?: FlightPrint;
  posts?: PathPost[];
  framework?: FrameworkSettings;
  family?: FamilyPrint;
  profile: ProfileValues;
};
export type PathSourceKind = "spatial" | "weave" | "framework";

// A new workshop's settings: a knot or trajectory 120 mm across in a 4 mm
// tube; a weave, whose inner rings crowd, 160 mm across in a 2.5 mm tube;
// a framework 120 mm across in a 3 mm tube. Each starts at the profile's
// gap and a 0.02 mm path error, built automatically, on the first
// printer.
export const defaultPathPhysical = (kind: PathSourceKind): PathPhysical => ({
  version: pathVersion,
  policy: "auto",
  size: kind === "weave" ? 160 : 120,
  diameter: kind === "weave" ? 2.5 : kind === "framework" ? 3 : 4,
  clearance: defaultProfiles[0].gap,
  tolerance: 0.02,
  profile: profileValues(defaultProfiles[0]),
});
// A base a new choice starts with: 3 mm thick, reaching 4 mm past the
// tubes, the lowest tube sunk a quarter of its diameter.
export const defaultBase = (diameter: number): PathBase => ({
  thickness: 3,
  sink: Math.min(3, diameter / 4),
  margin: 4,
});

// Printing separately in a link: Go checks the members again.
export const separateSchema: SchemaOf<PathSeparate> = {
  fields: {
    fit: { range: [0, 0.5] },
    end: { range: [0, 1] },
    together: { optional: { list: "text", max: 15 } },
  },
};
// Printing separately starts with 0.15 mm of fit on each side, between
// the issue's 0.10 and 0.20 mm, and a 0.2 mm glue well: one layer.
export const defaultSeparate = (): PathSeparate => ({ fit: 0.15, end: 0.2 });

// The formats whose base curve is evaluated (engine3.PathEvaluator). A vector
// field's trajectories and a pursuit's paths are replayed instead
// (engine3.FlightRequest and ChaseRequest).
const printableFormats = new Set(["torus", "parametric", "harmonic"]);
// The 3D study's base curve, frozen: only what defines it. Constructions,
// sampling, views and the camera never reach the solid. Undefined when the
// study's curve cannot be printed.
export function spatialPathSource(
  c: SpatialConfig,
): Extract<PathSource, { kind: "spatial" | "flight" | "chase" }> | undefined {
  if (c.format === "pursuit")
    return {
      kind: "chase",
      chase: {
        pursuit: structuredClone(c.pursuit),
        start: c.pursuit.min,
        end: c.pursuit.max,
        tilt: [0, 0],
        meet: "apart",
      },
    };
  if (c.format === "field")
    return {
      kind: "flight",
      flight: {
        field: structuredClone(c.field),
        start: c.field.min,
        end: c.field.max,
        tilt: [0, 0],
      },
    };
  if (!printableFormats.has(c.format)) return undefined;
  const spatial: SpatialPathRequest =
    c.format === "torus"
      ? {
          format: "torus",
          radius: c.radius,
          tube: c.tube,
          p: c.p,
          q: c.q,
        }
      : c.format === "parametric"
        ? { format: "parametric", curve: structuredClone(c.curve) }
        : { format: "harmonic", harmonic: structuredClone(c.harmonic) };
  return { kind: "spatial", spatial };
}
// What a 3D study's curve is called when no example names it.
export const spatialCurveName = (c: SpatialConfig) =>
  c.format === "torus"
    ? `Torus knot (${c.p}, ${c.q})`
    : c.format === "harmonic"
      ? "Harmonic curve"
      : c.format === "field"
        ? "Vector-field flight"
        : c.format === "pursuit"
          ? "Pursuit"
          : "Parametric curve";
// The 4D weave's sources, frozen: the 4D rotation, latitudes and window
// that choose its circles. The 3D camera never reaches the solid.
export function weavePathSource(
  c: TesseractConfig,
): Extract<PathSource, { kind: "weave" }> | undefined {
  if (c.object !== "weave" || c.mode !== "stereo" || !c.weave) return;
  const w = c.weave;
  return {
    kind: "weave",
    weave: {
      object: "weave",
      mode: "stereo",
      curves: c.curves,
      count: c.count,
      samples: c.samples,
      clip: c.clip,
      angles: [...c.angles] as TesseractConfig["angles"],
      weave: {
        family: w.family,
        alpha: w.alpha,
        spread: w.spread,
        alphaFrom: w.alphaFrom,
        alphaTo: w.alphaTo,
      },
    },
  };
}

// A 4D dual pair's shadow as a framework source, frozen: the shadow and
// the framework's settings (../tesseract/four-print.ts).
export const frameworkPathSource = (
  shadow: FourRequest,
  settings: FrameworkSettings,
): Extract<PathSource, { kind: "framework" }> => ({
  kind: "framework",
  framework: { shadow: structuredClone(shadow), ...settings },
});

// A flight's own print, without what only a chase reads.
const flown = ({ meet: _, ...print }: FlightPrint) => print;
// The request Go builds the solid from: the frozen source with the members
// left out, a flight's interval and tilt, a framework's settings, and the profile's citations when its
// id names a default.
export const pathSolidRequest = (
  source: PathSource,
  p: PathPhysical,
): PathSolidRequest => ({
  version: pathVersion,
  sources: [
    {
      ...structuredClone(source),
      ...(source.kind === "framework" &&
        p.framework && {
          framework: { ...source.framework, ...p.framework },
        }),
      ...(source.kind === "flight" &&
        p.flight && {
          flight: structuredClone({ ...source.flight, ...flown(p.flight) }),
        }),
      ...(source.kind === "chase" &&
        p.flight?.meet && {
          chase: structuredClone({ ...source.chase, ...p.flight }),
        }),
      ...(source.kind === "family" &&
        p.family && {
          family: {
            ...structuredClone(source.family),
            meet: p.family.meet,
            ...(p.family.ties && { ties: { ...p.family.ties } }),
          },
        }),
      ...(p.omit?.length ? { omit: [...p.omit] } : {}),
    } as PathSource,
  ],
  policy: p.policy,
  size: p.size,
  diameter: p.diameter,
  clearance: p.clearance,
  tolerance: p.tolerance,
  ...(p.grid !== undefined && p.policy !== "sweep" && { grid: p.grid }),
  ...(p.base && { base: { ...p.base } }),
  ...((source.kind === "flight" || source.kind === "chase") &&
    p.base &&
    !(source.kind === "chase" && p.separate) &&
    p.posts?.length && { posts: p.posts.map((q) => ({ ...q })) }),
  ...(p.separate &&
    p.base &&
    (source.kind === "chase" || source.kind === "polyline") && {
      separate: {
        fit: p.separate.fit,
        end: p.separate.end,
        ...(p.separate.together?.length && {
          together: [[...p.separate.together]],
        }),
      },
    }),
  profile: {
    ...structuredClone(p.profile),
    sources: structuredClone(defaultProfile(p.profile.id)?.sources ?? []),
  },
});

// Each field's label, units included, by its request path: an error is
// shown under the control with that label.
const labels: Record<string, string> = {
  policy: "Construction",
  size: "Size (mm)",
  diameter: "Tube diameter (mm)",
  clearance: "Clearance (mm)",
  tolerance: "Path error (mm)",
  grid: "Grid step (mm)",
  "base.thickness": "Base thickness (mm)",
  "base.sink": "Sink (mm)",
  "base.margin": "Base margin (mm)",
  separate: "Print pieces separately",
  "separate.fit": "Fit per side (mm)",
  "separate.end": "Glue well (mm)",
  "separate.together.0": "Print together",
  "sources.0.omit": "Pieces to print",
  "sources.0.framework.members": "Print",
  "sources.0.framework.crossings": "Where the shadow crosses",
  "sources.0.framework.rest": "On the bed",
  "profile.wall": "Minimum wall (mm)",
  "profile.strut": "Minimum tube (mm)",
  "profile.gap": "Minimum gap (mm)",
  "profile.xyDetail": "Finest wall (mm)",
  "profile.xyGap": "Finest gap (mm)",
  "profile.zDetail": "Finest height step (mm)",
  "profile.envelope.0": "Bed width (mm)",
  "profile.envelope.1": "Bed depth (mm)",
  "profile.envelope.2": "Build height (mm)",
};
export const pathLabel = (field: string): string | undefined => labels[field];

// The profile's fields the workshop shows: the requested minimums, then
// the printer's finest values.
export const pathMinimums = ["strut", "gap"] as const;
export const pathFinest = ["xyDetail", "xyGap"] as const;

// A flight's own values left empty, found before Go is asked.
function flightProblem(
  p: PathPhysical,
): { field: string; message: string } | undefined {
  if (!p.flight) return undefined;
  const { start, end, tilt, meet } = p.flight;
  const at = `sources.0.${meet ? "chase" : "flight"}`;
  const values: [string, number][] = [
    [`${at}.start`, start],
    [`${at}.end`, end],
    [`${at}.tilt.0`, tilt[0]],
    [`${at}.tilt.1`, tilt[1]],
    ...(p.base
      ? (p.posts ?? []).flatMap((q, i): [string, number][] => [
          [`posts.${i}.t`, q.t],
          [`posts.${i}.diameter`, q.diameter],
        ])
      : []),
  ];
  for (const [field, v] of values)
    if (!Number.isFinite(v)) return { field, message: "Enter a number." };
  return undefined;
}

// A family's ties left empty or not whole, found before Go is asked.
function familyProblem(
  p: PathPhysical,
): { field: string; message: string } | undefined {
  const ties = p.family?.print === "members" ? p.family.ties : undefined;
  if (!ties) return undefined;
  const at = "sources.0.family.ties";
  if (!Number.isInteger(ties.count) || ties.count < 1 || ties.count > maxTies)
    return {
      field: `${at}.count`,
      message: `Ties must be a whole number from 0 to ${maxTies}.`,
    };
  return Number.isFinite(ties.diameter)
    ? undefined
    : {
        field: `${at}.diameter`,
        message: "Enter a length in millimeters.",
      };
}

// A required value left empty, or not yet a number, found before Go is
// asked, by its field; Go checks every range.
export function pathProblem(
  p: PathPhysical,
): { field: string; message: string } | undefined {
  const values: [string, number | undefined][] = [
    ["size", p.size],
    ["diameter", p.diameter],
    ["clearance", p.clearance],
    ["tolerance", p.tolerance],
    ...(p.base
      ? ([
          ["base.thickness", p.base.thickness],
          ["base.sink", p.base.sink],
          ["base.margin", p.base.margin],
        ] as [string, number][])
      : []),
    ...(p.separate && p.base
      ? ([
          ["separate.fit", p.separate.fit],
          ["separate.end", p.separate.end],
        ] as [string, number][])
      : []),
    ...[...pathMinimums, ...pathFinest].map(
      (k) => [`profile.${k}`, p.profile[k]] as [string, number],
    ),
    ...p.profile.envelope.map(
      (v, i) => [`profile.envelope.${i}`, v] as [string, number],
    ),
  ];
  for (const [field, v] of values)
    if (v === undefined || !Number.isFinite(v))
      return { field, message: "Enter a length in millimeters." };
  return flightProblem(p) ?? familyProblem(p);
}

// Each control's help: the essentials first, the engine's limits stated
// (physical/pathsolid.go, validate).
export const pathHelp = {
  size: tiered(
    "The sculpture's largest extent, base left out: 10–300 mm.",
    "The curves are scaled as one, never stretched, so their proportions stay the study's. A sculpture taller or wider than the printer's bed fails the build envelope check; it is never shrunk to fit.",
  ),
  diameter: tiered(
    "The tube's width: 0.4–20 mm, at most half the size.",
    "Every point within half the diameter of a curve is solid. A tube thinner than the profile's minimum tube fails its check.",
  ),
  clearance: tiered(
    "The least gap between curves kept apart: 0.1–20 mm.",
    "Linked rings and strands of one curve must keep it to print free; a gap below the profile's minimum gap fails its check.",
  ),
  tolerance: tiered(
    "How far the tube's centerline may stray from the curve: 0.002–0.5 mm.",
    "At most a quarter of the diameter. A circle's error is exact; a curve's is sampled.",
  ),
  policy: tiered(
    "How each piece is built; automatic suits every piece.",
    "Automatic sweeps a smooth lone tube and builds the union field where a curve bends tighter than the tube. The union field samples the solid on a grid; the swept tube follows each curve with rings and folds at tight bends.",
  ),
  grid: tiered(
    "The union field's sampling step: 0.05–2 mm; empty chooses it.",
    "At most half the diameter. An empty step follows the tube within a quarter of its radius, coarser when the triangles would pass their ceiling.",
  ),
  base: tiered(
    "Stands the sculpture on an exact disk, a second part of the file.",
    "The slicer joins the tubes sunk into the disk; tubes clear of it stay apart.",
  ),
  thickness: "The disk's height: 0.4–20 mm.",
  sink: tiered(
    "How deep the lowest tube sits in the disk.",
    "0 mm up to the tube's diameter, and no deeper than the disk is thick.",
  ),
  margin: "How far the disk reaches past the tubes: 0–50 mm.",
  separate: tiered(
    "Each strand prints alone on a keyed foot that glues into a pocket of the disk.",
    "Up to three strands. A foot's top sits flush with the disk; its flat sets the angle. The checks look for an order and a turning path that seats every strand without touching the others.",
  ),
  fit: tiered(
    "The gap per side between a foot and its pocket: 0–0.5 mm.",
    "0.10 mm fits snugly, 0.20 mm easily; glue fills the rest.",
  ),
  end: tiered(
    "The glue well's depth under each foot: 0–1 mm.",
    "The foot rests on the pocket's shoulder, which sets its height; the well below holds the glue.",
  ),
  printer: tiered(
    "The bed and minimums the checks use; it never changes the sculpture's shape.",
    "Choosing another printer keeps the requested minimums. The printers' finest values are uncalibrated estimates. A link and the file carry every value.",
  ),
  members: tiered(
    "Which edges become tubes: the selected cell's view, or a whole configuration.",
    "The cell's view is its edges, its diagonals and the dual's edges from its center. Edges join only where they meet in four dimensions. A shadow that lays one edge along another, as some turns of the 16-cell do, fails Edges apart near their vertices.",
  ),
  crossings: tiered(
    "Refuse tubes the shadow brings together, or join them as made for printing.",
    "Edges that cross in the shadow do not meet in four dimensions. Joined, each such crossing is listed apart from the source's joints, in the report and the file, and must leave a neck as thick as the minimum tube; a near miss still fails.",
  ),
  rest: tiered(
    "Stand the framework as the study shows it, z up, or on its widest flat side.",
    "The widest flat side is the face of the shadow's convex hull holding the most edge length, so the most tubes lie on the bed.",
  ),
  pieces: tiered(
    "The rings the sculpture keeps; each stays a separate piece.",
    "At most 64 rings print at once. Rings the window clips are never printed: they have no complete image in space.",
  ),
};

// More than any flight has room for; each needs a control of its own.
export const maxPosts = 24;
// Go's maxFamilyTies.
export const maxTies = 360;
const flightSchema: SchemaOf<FlightPrint> = {
  fields: {
    start: { range: [-1e9, 1e9] },
    end: { range: [-1e9, 1e9] },
    tilt: { tuple: { range: [-360, 360] }, length: 2 },
    meet: { optional: { options: { apart: true, join: true } } },
  },
};
const postSchema: SchemaOf<PathPost> = {
  fields: {
    member: "text",
    t: { range: [-1e9, 1e9] },
    diameter: { range: [0.4, 20] },
  },
};
// The workshop's settings in a study link: Go checks every range again,
// and the exclusive ones.
const physicalSchema: SchemaOf<PathPhysical> = {
  fields: {
    version: { range: [pathVersion, pathVersion] },
    open: { optional: "boolean" },
    policy: { options: { auto: true, union: true, sweep: true } },
    size: { range: [10, 300] },
    diameter: { range: [0.4, 20] },
    clearance: { range: [0.1, 20] },
    tolerance: { range: [0.002, 0.5] },
    grid: { optional: { range: [0.05, 2] } },
    base: {
      optional: {
        fields: {
          thickness: { range: [0.4, 20] },
          sink: { range: [0, 20] },
          margin: { range: [0, 50] },
          feet: { optional: "boolean" },
        },
      },
    },
    separate: { optional: separateSchema },
    omit: { optional: { list: "text", max: 64 } },
    flight: { optional: flightSchema },
    posts: { optional: { list: postSchema, max: maxPosts } },
    framework: {
      optional: {
        fields: {
          members: {
            options: { cell: true, primal: true, dual: true, both: true },
          },
          crossings: { options: { refuse: true, join: true } },
          rest: { options: { study: true, hull: true } },
        },
      },
    },
    family: {
      optional: {
        fields: {
          print: { options: { members: true, curve: true } },
          meet: { options: { apart: true, join: true } },
          ties: {
            optional: {
              fields: {
                count: { range: [1, maxTies] },
                start: { optional: { range: [-1e9, 1e9] } },
                diameter: { range: [0.4, 20] },
              },
            },
          },
        },
      },
    },
    profile: profileLinkSchema,
  },
};
export function pathPhysicalLink(value: unknown, path: string): PathPhysical {
  const out = conform<PathPhysical>(value, physicalSchema, undefined, path);
  profileText(out.profile, `${path}.profile`);
  if (!Number.isInteger(out.family?.ties?.count ?? 0))
    throw new LinkError(
      `${path}.family.ties.count`,
      `${path}.family.ties.count must be a whole number.`,
    );
  for (const [at, id] of [
    ...(out.omit ?? []).map((id, i) => [`omit[${i}]`, id]),
    ...(out.posts ?? []).map((q, i) => [`posts[${i}].member`, q.member]),
    ...(out.separate?.together ?? []).map((id, i) => [
      `separate.together[${i}]`,
      id,
    ]),
  ])
    if (id.length > 64)
      throw new LinkError(
        `${path}.${at}`,
        `${path}.${at} must be at most 64 characters.`,
      );
  return out;
}
