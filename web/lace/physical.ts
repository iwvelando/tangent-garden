// A printable plaque made from a lace study (physical/lace.go): the
// request and report Go exchanges with the workshop, and the physical
// settings a study link carries. The printer profiles every workshop shares
// are in print-settings.ts.
import type { LaceRequest } from "./model";
import {
  defaultProfile,
  defaultProfiles,
  physicalVersion,
  profileLengths,
  profileLinkSchema,
  profileText,
  profileValues,
  type Profile,
  type ProfileValues,
  type Treatment,
} from "../print-settings";
import { conform, LinkError, type SchemaOf } from "../study-link";
import {
  mountOf,
  mountProblem,
  mountSchema,
  mountText,
  type KeyholeReport,
  type Mount,
  type MountDraft,
} from "../relief/keyhole";
import {
  eyeLabels,
  eyeOf,
  eyeProblem,
  eyeSchema,
  type Eye,
  type EyeDraft,
  type EyeReport,
} from "./eye";
import {
  gradeLabels,
  gradeOf,
  gradeProblem,
  gradeRequest,
  gradeSchema,
  gradeWhole,
  settledGrade,
  type Grade,
  type GradeReport,
  type GradeRequest,
} from "./grade";

export type Lines = "motif" | "sides" | "both";
export type Rim = "motif" | "rim" | "crop";
// A flat plaque, or the same lace on a hollow hemispherical bowl.
export type Shape = "disk" | "bowl";
// How a bowl prints: on its lip, mouth down, or on its foot, mouth up.
export type Stand = "lip" | "foot";

// What a study link saves of the workshop (docs/permalinks.md): the
// plaque's design and the profile's values, and whether the workshop is
// open. Clip is absent for an automatic clean rim and the grid for an
// automatic step. Lengths are millimeters; clip is a fraction of the
// disk's radius. Shape is absent for a disk; a bowl's band and lip are
// absent when automatic, and kept while the disk is chosen. A disk's
// hidden seat (relief/keyhole.ts) is absent for a flat back, and kept
// while the bowl is chosen; so is its hanging eye (lace/eye.ts), absent
// for none. Grade is absent for one height, and kept while grooves are chosen, or
// a bowl that took none (lace/grade.ts).
export type LacePhysical = {
  version: 1;
  open?: boolean;
  treatment: Treatment;
  diameter: number;
  line: number;
  floor: number;
  relief: number;
  lines: Lines;
  rim: Rim;
  clip?: number;
  simplify?: boolean;
  faceDown?: boolean;
  grid?: number;
  shape?: Shape;
  band?: number;
  lip?: number;
  // A bowl's foot: its diameter (absent for none) and how it stands
  // (absent on its lip).
  foot?: number;
  stand?: Stand;
  // A bowl's overhang limit in degrees from vertical, its relief's sides
  // sloping to it (absent for upright sides).
  slope?: number;
  profile: ProfileValues;
  mount?: MountDraft;
  eye?: EyeDraft;
  grade?: Grade;
};

export type LaceSolidRequest = {
  version: 1;
  lace: LaceRequest;
  diameter: number;
  design: {
    treatment: Treatment;
    line: number;
    floor: number;
    relief: number;
    simplify?: boolean;
    faceDown?: boolean;
  };
  lines: Lines;
  rim: Rim;
  clip?: number;
  grid?: number;
  profile: Profile;
  shape?: "bowl";
  band?: number;
  lip?: number;
  foot?: number;
  stand?: Stand;
  slope?: number;
  // A disk's hidden seat (physical.Mount).
  mount?: Mount;
  // An openwork disk's hanging eye (physical.Eye).
  eye?: Eye;
  // A disk's lines at different heights (physical.Grade).
  grade?: GradeRequest;
};

// A prepared bowl (physical.BowlReport), in millimeters: the cavity's and
// design sphere's radii, the lip and band, the flare, footprint, opening
// and height; the chord budget and what refinement measured; and the
// solid's marks carried to its outside (x, y, z; problems add a radius).
export type BowlReport = {
  inner: number;
  design: number;
  lip: number;
  band: number;
  plain: number;
  // The foot's diameter (0 for none) and how the file stands.
  foot: number;
  stand: Stand;
  flare: number;
  footprint: number;
  opening: number;
  height: number;
  chord: number;
  wrap: { rounds: number; split: number; chord: number };
  // A sloped relief (absent when upright): its overhang limit in degrees,
  // the greatest inset a side took, the cells of the void that hold the
  // minimum gap and how many the slopes narrowed, the area of sides still
  // past the limit, and marks of the sides whose slope found no room.
  slope?: number;
  inset?: number;
  cells?: number;
  narrowed?: number;
  overhang?: number;
  limited?: number[] | null;
  // The point a graded lace is read from, on the outside, and how high the
  // sphere's center stands (absent mouth down, 0).
  from?: number[] | null;
  center?: number;
  problems: number[] | null;
  narrow: number[] | null;
  fused: number[] | null;
  simplified: number[] | null;
};

export type CheckItem = {
  id: string;
  label: string;
  required: boolean;
  status: "pass" | "fail" | "unresolved" | "warn";
  evidence: "exact" | "conservative" | "sampled" | "measured";
  hint?: string;
  value: number;
  limit: number;
  detail: string;
};

export type LaceSolid = {
  validated: boolean;
  checks: CheckItem[];
  mesh: {
    closed: boolean;
    oriented: boolean;
    components: number;
    volume: number;
    area: number;
    min: [number, number, number];
    max: [number, number, number];
    selfIntersections: number;
    touching: number;
    pairTests: number;
    unresolved: boolean;
  };
  cells: {
    need: number;
    allowance: number;
    count: number;
    failed: number;
    unresolved: number;
    vanished: number;
    fused: number[][] | null;
    narrowArea: number;
  };
  problems:
    | {
        x: number;
        y: number;
        radius: number;
        status: string;
        vanished: boolean;
      }[]
    | null;
  narrow: number[] | null;
  fusedAt: number[] | null;
  source: {
    tiles: number;
    strokes: number;
    pieces: number;
    beyondDepth: number;
    nearRim: number;
    stopped: string;
    pending: number;
    coverage: number;
  };
  cutoff: {
    admitted: number;
    tiles: number[] | null;
    reason: "manufacturing" | "clip" | "source";
    radius: number;
    rounds: number;
    failedRounds: number;
    unresolved: number;
    leastScale: number;
  };
  stats: {
    strokes: number;
    nodes: number;
    evaluations: number;
    vertices: number;
    triangles: number;
    pairTests: number;
    meshBytes: number;
    packageBytes: number;
    workingBytes: number;
    millis: Record<string, number>;
    deviation: number;
    specks: number;
    chord: number;
    // The worker's Go memory after the build, its peak (WebAssembly
    // memory only grows).
    memory?: number;
  };
  scale: number;
  // The solid was turned over for printing: (x, y, z) → (x, −y, H − z).
  faceDown: boolean;
  grid: number;
  simplified: { removedArea: number; filledArea: number };
  simplifiedAt: number[] | null;
  clip: number;
  radius: number;
  levels: { Plan: number; Rest: number };
  bowl?: BowlReport;
  // A disk's hidden seat, when the request has one.
  keyhole?: KeyholeReport;
  // An openwork disk's hanging eye, when the request has one.
  eye?: EyeReport;
  // What raising the lines did, when the request has it; levels.Plan is then
  // the low rise's.
  grade?: GradeReport;
  // The package's tg:settings, which a detail's file carries too.
  settings: unknown;
  vertices: Float64Array;
  triangles: Int32Array;
  package: Uint8Array;
  // A bonded hanger's parts as their own package (#763).
  fitting?: Uint8Array;
};

// A new workshop's settings: a 120 mm raised plaque of whole tiles on
// the first printer, its lines as the study draws them.
export const defaultPhysical = (lines: Lines): LacePhysical => ({
  version: physicalVersion,
  treatment: "raised",
  diameter: 120,
  line: 2,
  floor: 1.6,
  relief: 1.2,
  lines,
  rim: "motif",
  profile: profileValues(defaultProfiles[0]),
});
// The settings in a study link: absent until the workshop is opened. Go
// checks every range again, and the exclusive ones.
const lacePhysicalSchema: SchemaOf<LacePhysical> = {
  fields: {
    version: { range: [physicalVersion, physicalVersion] },
    open: { optional: "boolean" },
    treatment: { options: { raised: true, recessed: true } },
    diameter: { range: [10, 300] },
    line: { range: [0, 20] },
    floor: { range: [0, 20] },
    relief: { range: [0, 20] },
    lines: { options: { motif: true, sides: true, both: true } },
    rim: { options: { motif: true, rim: true, crop: true } },
    clip: { optional: { range: [0.05, 0.98] } },
    simplify: { optional: "boolean" },
    faceDown: { optional: "boolean" },
    grid: { optional: { range: [0.05, 1] } },
    // Absent in older links, which open a disk.
    shape: { optional: { options: { disk: true, bowl: true } } },
    band: { optional: { range: [0, 80] } },
    lip: { optional: { range: [0, 150] } },
    foot: { optional: { range: [0, 300] } },
    stand: { optional: { options: { lip: true, foot: true } } },
    // Absent in older links, whose bowls keep upright sides.
    slope: { optional: { range: [0, 90] } },
    profile: profileLinkSchema,
    // Absent in older links and for a flat back.
    mount: { optional: mountSchema },
    // Absent in older links and for no eye.
    eye: { optional: eyeSchema },
    // Absent in older links and for one height.
    grade: { optional: gradeSchema },
  },
};
export function lacePhysicalLink(value: unknown, path: string): LacePhysical {
  // Settings from a newer version name what to do.
  const v = value as { version?: unknown; profile?: { version?: unknown } };
  for (const [field, version, supported] of [
    [`${path}.version`, v?.version, physicalVersion],
    [`${path}.profile.version`, v?.profile?.version, 1],
  ] as const)
    if (typeof version === "number" && version > supported)
      throw new LinkError(
        field,
        `${field} ${version} is newer than this version of Tangent Garden reads (${supported}): open the link in a newer version.`,
      );
  const out = conform<LacePhysical>(value, lacePhysicalSchema, undefined, path);
  // Text is bounded as Go bounds it.
  profileText(out.profile, `${path}.profile`);
  mountText(out.mount, `${path}.mount`);
  if (!gradeWhole(out.grade))
    throw new LinkError(
      `${path}.grade.layers`,
      `${path}.grade.layers must be a whole number of layers.`,
    );
  return out;
}
// What the study draws: the motif, the tile sides, or both.
export const studyLines = (s: { edges: boolean; motif: boolean }): Lines =>
  s.edges ? (s.motif ? "both" : "sides") : "motif";
// A crop needs a radius; one chosen without it starts at 0.8 of the disk.
export const cropClip = 0.8;

// The plaque's source: the lace's generation settings and static
// isometry. The view's window and zoom detail never reach the solid.
export const frozenSource = (q: LaceRequest): LaceRequest => {
  const { window: _w, minRadius: _m, ...rest } = q;
  return structuredClone(rest);
};

// The request Go builds the plaque from: the settings, with the profile's
// citations when its id names a default (they cite that default's
// values, which an edited value no longer matches).
export const solidRequest = (
  lace: LaceRequest,
  p: LacePhysical,
  grade = gradeOf(p),
): LaceSolidRequest => ({
  version: physicalVersion,
  lace,
  diameter: p.diameter,
  design: {
    treatment: p.treatment,
    line: p.line,
    floor: p.floor,
    relief: p.relief,
    ...(p.simplify && { simplify: true }),
    // A bowl always prints mouth down.
    ...(p.faceDown && p.shape !== "bowl" && { faceDown: true }),
  },
  lines: p.lines,
  rim: p.rim,
  ...(p.rim !== "motif" && p.clip !== undefined && { clip: p.clip }),
  ...(p.grid !== undefined && { grid: p.grid }),
  ...(p.shape === "bowl" && {
    shape: "bowl" as const,
    ...(p.band !== undefined && { band: p.band }),
    ...(p.lip !== undefined && { lip: p.lip }),
    // Standing on its foot needs the foot.
    ...(p.foot !== undefined && {
      foot: p.foot,
      ...(p.stand === "foot" && { stand: "foot" as const }),
    }),
    ...(p.slope !== undefined && { slope: p.slope }),
  }),
  // A bowl has no flat back: its seat waits for the disk.
  ...(p.mount && p.shape !== "bowl" && { mount: mountOf(p.mount, p.profile) }),
  // A bowl keeps its hollow: its eye waits for the disk too.
  ...(p.eye && p.shape !== "bowl" && { eye: eyeOf(p.eye) }),
  ...(grade && { grade: gradeRequest(grade) }),
  profile: {
    ...structuredClone(p.profile),
    sources: structuredClone(defaultProfile(p.profile.id)?.sources ?? []),
  },
});

// The flat disk of a bowl's request: the same lace, size and heights without the
// fields a bowl alone has. Full is the distance an automatic full height came to
// on the bowl, so that one place in the lace stands alike on both.
export const flatDisk = (
  q: LaceSolidRequest,
  full?: number,
): LaceSolidRequest => {
  const {
    shape: _s,
    band: _b,
    lip: _l,
    foot: _f,
    stand: _t,
    slope: _o,
    ...disk
  } = q;
  return disk.grade?.by === "distance" && full !== undefined
    ? { ...disk, grade: { ...disk.grade, full } }
    : disk;
};

// Each field's label, units included, by its request path: errors are
// shown under the control with that label.
export function physicalLabel(
  field: string,
  p: Pick<LacePhysical, "treatment" | "rim" | "shape" | "grade">,
): string | undefined {
  const raised = p.treatment === "raised";
  const labels: Record<string, string> = {
    shape: "Shape",
    band: "Plain band (mm)",
    lip: "Lip width (mm)",
    foot: "Foot (mm)",
    stand: "Stands on",
    slope: "Overhang limit (°)",
    "design.faceDown": "Face down",
    diameter: "Diameter (mm)",
    "design.treatment": "Treatment",
    "design.line": raised ? "Line width (mm)" : "Groove width (mm)",
    "design.floor": "Floor (mm)",
    "design.relief": gradeOf(p)
      ? "Low rise (mm)"
      : raised
        ? "Relief (mm)"
        : "Depth (mm)",
    lines: "Lines",
    rim: "Rim",
    clip:
      p.rim === "crop"
        ? "Crop radius (of the disk)"
        : "Rim radius (of the disk)",
    grid: "Grid step (mm)",
    "profile.envelope.0": "Bed width (mm)",
    "profile.envelope.1": "Bed depth (mm)",
    "profile.envelope.2": "Build height (mm)",
    "profile.nozzle": "Nozzle (mm)",
    "profile.extrusionWidth": "Extrusion width (mm)",
    "profile.layerHeight": "Layer height (mm)",
    "profile.firstLayer": "First layer (mm)",
    "profile.xyDetail": "Finest wall (mm)",
    "profile.xyGap": "Finest gap (mm)",
    "profile.zDetail": "Finest height step (mm)",
    "profile.wall": "Minimum wall (mm)",
    "profile.strut": "Minimum raised line (mm)",
    "profile.floor": "Minimum floor (mm)",
    "profile.gap": "Minimum gap (mm)",
    ...eyeLabels,
    ...gradeLabels,
  };
  return labels[field];
}

// A required value left empty, or not yet a number, found before Go is
// asked, by its field; Go checks every range.
export function physicalProblem(
  p: LacePhysical,
): { field: string; message: string } | undefined {
  const values: [string, number | undefined][] = [
    ["diameter", p.diameter],
    ["design.line", p.line],
    ["design.floor", p.floor],
    ["design.relief", p.relief],
    ...(p.rim === "crop"
      ? [["clip", p.clip] as [string, number | undefined]]
      : []),
    ...p.profile.envelope.map(
      (v, i) => [`profile.envelope.${i}`, v] as [string, number],
    ),
    ...profileLengths.map(
      (k) => [`profile.${k}`, p.profile[k]] as [string, number],
    ),
  ];
  for (const [field, v] of values)
    if (v === undefined || !Number.isFinite(v))
      return {
        field,
        message:
          field === "clip"
            ? "Enter a fraction of the disk's radius."
            : "Enter a length in millimeters.",
      };
  return (
    (p.mount && p.shape !== "bowl" ? mountProblem(p.mount) : undefined) ??
    (p.eye && p.shape !== "bowl" ? eyeProblem(p.eye) : undefined) ??
    (gradeOf(p) ? gradeProblem(p.grade!) : undefined)
  );
}

// Settings whose heights can be linked while grooves, or a bowl that took none,
// hide them.
export const settledPhysical = (p: LacePhysical): LacePhysical =>
  p.grade && !gradeOf(p) ? { ...p, grade: settledGrade(p.grade) } : p;

// About how much memory the worker needs to prepare a bowl, in bytes: its
// field grid at the chosen or automatic step, about 50 bytes a node at its
// peak, and some 40 MiB besides. Fitted to the browser worker's measured
// peaks for the star lace at 120–300 mm (#629); an estimate, not a bound.
// Undefined for a disk or an unreadable length.
export function bowlMemory(p: LacePhysical): number | undefined {
  if (p.shape !== "bowl") return undefined;
  // The lip's default: the band's level (physical.bandLevel), or the
  // minimum wall when that is wider.
  const wall = Math.max(p.profile.wall, p.profile.xyDetail);
  const g = gradeOf(p);
  const band =
    p.treatment === "raised" && p.floor > 0
      ? p.floor
      : g?.by === "distance" && g.order === "up"
        ? g.high // openwork's band, at the ideal boundary's height
        : p.floor + p.relief;
  const lip = p.lip ?? Math.max(band, wall);
  const design = p.diameter / 2 - lip + p.floor;
  const step = p.grid ?? 0.2;
  const n = Math.ceil((4 * design) / step) + 5;
  const bytes = n * n * 50 + 40 * 2 ** 20;
  return Number.isFinite(bytes) && design > 0 && step > 0 ? bytes : undefined;
}
// The memory past which the workshop says so before preparing a bowl: a
// phone may close the page well before a desktop browser would.
export const bowlMemoryNote = 256 * 2 ** 20;

// A preparation the page did not live to finish leaves this mark, so the
// workshop can say why the page reloaded (a phone closes a page that runs
// out of memory, with no message). Storage denial only loses the note.
// The relief workshop (web/relief/Workshop.tsx) keeps its own mark, so
// each workshop names only its own.
const preparingKey = "tangent-garden.lace-solid-preparing";
export const reliefPreparingKey = "tangent-garden.relief-preparing";
export function markPreparing(what: string | null, key = preparingKey) {
  try {
    if (what === null) localStorage.removeItem(key);
    else localStorage.setItem(key, what);
  } catch {
    // Storage denied: nothing to say later.
  }
}
export function takePreparing(key = preparingKey): string | null {
  try {
    const what = localStorage.getItem(key);
    localStorage.removeItem(key);
    return what;
  } catch {
    return null;
  }
}
