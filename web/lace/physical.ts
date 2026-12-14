// A printable plaque made from a lace study (physical/lace.go): the
// request and report Go exchanges with the workshop, the default printer
// profiles, and the physical settings a study link carries.
import type { LaceRequest } from "./model";
import { LinkError, type SchemaOf } from "../study-link";
import {
  mountOf,
  mountProblem,
  type KeyholeReport,
  type Mount,
  type MountDraft,
} from "../relief/keyhole";
import {
  eyeLabels,
  eyeOf,
  eyeProblem,
  type Eye,
  type EyeDraft,
  type EyeReport,
} from "./eye";

// Mirrors physical.Profile: machine, process, calibrated limits and the
// object's requested minima, kept apart, with their sources.
export type Profile = {
  version: 1;
  id: string;
  name: string;
  envelope: [number, number, number];
  nozzle: number;
  extrusionWidth: number;
  layerHeight: number;
  firstLayer: number;
  xyDetail: number;
  xyGap: number;
  zDetail: number;
  calibrated: boolean;
  wall: number;
  strut: number;
  floor: number;
  gap: number;
  sources: {
    fields: string;
    value: string;
    document: string;
    revision: string;
  }[];
};
// A profile as a link carries it: every value, without the citations,
// which belong to the default profile with its id.
export type ProfileValues = Omit<Profile, "sources">;
// The length fields of a profile, each one control.
export type ProfileLength = Exclude<
  keyof ProfileValues,
  "version" | "id" | "name" | "calibrated" | "envelope"
>;

export type Treatment = "raised" | "recessed";
export type Lines = "motif" | "sides" | "both";
export type Rim = "motif" | "rim" | "crop";
// A flat plaque, or the same lace on a hollow hemispherical bowl.
export type Shape = "disk" | "bowl";
// How a bowl prints: on its lip, mouth down, or on its foot, mouth up.
export type Stand = "lip" | "foot";

// The physical settings version a link and a package record
// (physical.SettingsVersion).
export const physicalVersion = 1;

// What a study link saves of the workshop (docs/permalinks.md): the
// plaque's design and the profile's values, and whether the workshop is
// open. Clip is absent for an automatic clean rim and the grid for an
// automatic step. Lengths are millimeters; clip is a fraction of the
// disk's radius. Shape is absent for a disk; a bowl's band and lip are
// absent when automatic, and kept while the disk is chosen. A disk's
// hidden seat (relief/keyhole.ts) is absent for a flat back, and kept
// while the bowl is chosen; so is its hanging eye (lace/eye.ts), absent
// for none.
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
  // The package's tg:settings, which a detail's file carries too.
  settings: unknown;
  vertices: Float64Array;
  triangles: Int32Array;
  package: Uint8Array;
  // A bonded hanger's parts as their own package (#763).
  fitting?: Uint8Array;
};

// physical.DefaultProfiles, mirrored for the controls: Go sees only the
// profile a request carries.
const bambuSources: Profile["sources"] = [
  {
    fields: "envelope x, y",
    value: "256 × 256 mm",
    document:
      "Bambu Lab X1-Carbon Technical Specifications (build volume 256 × 256 × 256 mm³)",
    revision: "manufacturer PDF",
  },
  {
    fields: "envelope z",
    value: "250 mm",
    document:
      "Bambu Studio machine profile fdm_machine_common printable_height, inherited by Bambu Lab X1 Carbon 0.4 nozzle (printable_area 256×256, bed_exclude_area 18×28 at the origin)",
    revision: "bambulab/BambuStudio@23a33758933e712c6041e1f8f135f7d6b50004aa",
  },
  {
    fields: "nozzle",
    value: "0.4 mm",
    document:
      "Technical Specifications (included nozzle); machine profile nozzle_diameter",
    revision:
      "manufacturer PDF; bambulab/BambuStudio@23a33758933e712c6041e1f8f135f7d6b50004aa",
  },
  {
    fields: "extrusion width, layer, first layer",
    value: "0.42, 0.2, 0.2 mm",
    document:
      "process 0.20mm Standard @BBL X1C → fdm_process_single_0.20 → fdm_process_common: outer_wall_line_width, layer_height, initial_layer_print_height",
    revision: "bambulab/BambuStudio@23a33758933e712c6041e1f8f135f7d6b50004aa",
  },
  {
    fields: "positioning",
    value: "not published",
    document:
      "Technical Specifications list tool-head speed 500 mm/s and acceleration 20 m/s², and a Micro Lidar without a resolution; no positioning precision",
    revision: "manufacturer PDF",
  },
  {
    fields: "xyDetail, xyGap, zDetail",
    value: "0.84, 0.4, 0.2 mm",
    document:
      "uncalibrated estimates: two extrusion widths, the nozzle, one layer",
    revision: "#543 research default",
  },
];
const prusaSettings =
  "prusa3d/PrusaSlicer-settings-prusa-fff@058c542282d5a512dcc73fc8be9288fc253ddcfd, PrusaResearch/2.5.16.ini";
const prusaGuide =
  "help.prusa3d.com/article/modeling-with-3d-printing-in-mind_164135";
const prusaSources: Profile["sources"] = [
  {
    fields: "envelope",
    value: "250 × 210 × 210 mm",
    document:
      "PrusaSlicer printer Original Prusa i3 MK3S & MK3S+: bed_shape 0x0,250x0,250x210,0x210 and max_print_height 210",
    revision: prusaSettings,
  },
  {
    fields: "nozzle, layer, first layer, extrusion width",
    value: "0.4, 0.15, 0.2, 0.45 mm",
    document:
      "default_print_profile 0.15mm QUALITY @MK3, resolved through its inherits: layer_height, first_layer_height, external_perimeter_extrusion_width",
    revision: prusaSettings,
  },
  {
    fields: "walls",
    value: "1 perimeter 0.45 mm; 2 perimeters 0.9 mm",
    document:
      "Prusa Knowledge Base, Modeling with 3D printing in mind: walls under one perimeter are not printable; between one and two perimeters not printable",
    revision: prusaGuide,
  },
  {
    fields: "positioning",
    value: "accurate to at least 0.2 mm",
    document:
      "Prusa Knowledge Base, Modeling with 3D printing in mind (tolerances)",
    revision: prusaGuide,
  },
  {
    fields: "xyDetail, xyGap, zDetail",
    value: "0.9, 0.4, 0.15 mm",
    document: "uncalibrated estimates: two perimeters, the nozzle, one layer",
    revision: "#543 research default",
  },
];
export const defaultProfiles: readonly Profile[] = [
  {
    version: 1,
    id: "bambu-x1c-0.4",
    name: "Bambu Lab X1-Carbon, 0.4 mm nozzle, 0.20 mm Standard",
    envelope: [256, 256, 250],
    nozzle: 0.4,
    extrusionWidth: 0.42,
    layerHeight: 0.2,
    firstLayer: 0.2,
    xyDetail: 0.84,
    xyGap: 0.4,
    zDetail: 0.2,
    calibrated: false,
    wall: 2,
    strut: 2,
    floor: 1.2,
    gap: 1,
    sources: bambuSources,
  },
  {
    version: 1,
    id: "prusa-mk3s-0.4",
    name: "Original Prusa i3 MK3S+, 0.4 mm nozzle, 0.15 mm QUALITY",
    envelope: [250, 210, 210],
    nozzle: 0.4,
    extrusionWidth: 0.45,
    layerHeight: 0.15,
    firstLayer: 0.2,
    xyDetail: 0.9,
    xyGap: 0.4,
    zDetail: 0.15,
    calibrated: false,
    wall: 2,
    strut: 2,
    floor: 1.2,
    gap: 1,
    sources: prusaSources,
  },
];

// A profile as a study link carries it, for every workshop (Go checks each
// range again); profileText bounds its id and name as Go does.
export const profileLinkSchema: SchemaOf<ProfileValues> = {
  fields: {
    version: { range: [1, 1] },
    id: "text",
    name: "text",
    envelope: { tuple: { range: [0, 2000] }, length: 3 },
    nozzle: { range: [0, 5] },
    extrusionWidth: { range: [0, 5] },
    layerHeight: { range: [0, 2] },
    firstLayer: { range: [0, 2] },
    xyDetail: { range: [0, 50] },
    xyGap: { range: [0, 50] },
    zDetail: { range: [0, 20] },
    calibrated: "boolean",
    wall: { range: [0, 50] },
    strut: { range: [0, 50] },
    floor: { range: [0, 50] },
    gap: { range: [0, 50] },
  },
};
export function profileText(p: ProfileValues, path: string) {
  if (p.id.length > 64)
    throw new LinkError(
      `${path}.id`,
      `${path}.id must be at most 64 characters.`,
    );
  if (p.name.length > 120)
    throw new LinkError(
      `${path}.name`,
      `${path}.name must be at most 120 characters.`,
    );
}

// The requested minima belong to the object: choosing another printer
// keeps them and takes the rest of its profile.
export const requestedMinima = ["wall", "strut", "floor", "gap"] as const;
export const profileValues = (p: Profile): ProfileValues => {
  const { sources: _, ...values } = structuredClone(p);
  return values;
};
export function withPrinter(
  current: ProfileValues,
  printer: Profile,
): ProfileValues {
  const next = profileValues(printer);
  for (const k of requestedMinima) next[k] = current[k];
  return next;
}
// The default a profile's values started from, if its id names one.
export const defaultProfile = (id: string) =>
  defaultProfiles.find((p) => p.id === id);
// Whether a profile's values differ from its default's.
export function profileEdited(p: ProfileValues) {
  const d = defaultProfile(p.id);
  if (!d) return true;
  const values = profileValues(d);
  return (Object.keys(values) as (keyof ProfileValues)[]).some(
    (k) => JSON.stringify(values[k]) !== JSON.stringify(p[k]),
  );
}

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
  profile: {
    ...structuredClone(p.profile),
    sources: structuredClone(defaultProfile(p.profile.id)?.sources ?? []),
  },
});

// Each field's label, units included, by its request path: errors are
// shown under the control with that label.
export function physicalLabel(
  field: string,
  p: Pick<LacePhysical, "treatment" | "rim">,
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
    "design.relief": raised ? "Relief (mm)" : "Depth (mm)",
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
  };
  return labels[field];
}

// The profile's length fields in the order the workshop shows them.
export const profileLengths: readonly ProfileLength[] = [
  "wall",
  "strut",
  "gap",
  "floor",
  "xyDetail",
  "xyGap",
  "zDetail",
  "nozzle",
  "extrusionWidth",
  "layerHeight",
  "firstLayer",
];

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
    (p.eye && p.shape !== "bowl" ? eyeProblem(p.eye) : undefined)
  );
}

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
  const band =
    p.treatment === "raised" && p.floor > 0 ? p.floor : p.floor + p.relief;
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
