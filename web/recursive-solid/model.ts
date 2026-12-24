// Finite recursive solids (docs/spatial-study.md, Recursive solids): the
// Menger construction's study and its print. The study's request and the
// surface Go returns for its drawing (engine3/recursive); the request and
// report of its print (physical/recursive.go); the study's state, its
// authored examples, its pieces' addresses, the carving motion's lattice,
// the generations' inks, its controls' labels and help, and its link
// schema.
import { tiered } from "../help";
import { type CheckItem } from "../lace/physical";
import {
  defaultProfile,
  defaultProfiles,
  physicalVersion,
  profileLinkSchema,
  profileText,
  profileValues,
  type Profile,
  type ProfileLength,
  type ProfileValues,
} from "../print-settings";
import { count, readout } from "../number-format";
import { schemeInks, type ColorScheme } from "../color-schemes";
import { conform, LinkError, type SchemaOf } from "../study-link";
import type { Repeat } from "../timing";
import { defaultSurfaceBase, type SurfaceBase } from "../surfaces/model";

export type { CheckItem };

// recursive.MaxDepth: generation 5's print check ran out of WebAssembly's
// memory, and its drawing alone is twenty times generation 4's
// (docs/mathematics.md, Finite recursive solids).
export const maxDepth = 4;

// recursive.Request.
export type MengerRequest = { family: "menger"; depth: number };

// The drawing's surface (tangentGardenRecursiveSurface): lattice vertices
// in cell units, two triangles per unit square, each triangle's exposing
// generation and the kept cell it bounds, (x·side + y)·side + z.
export type MengerSurface = {
  version: string;
  family: "menger";
  depth: number;
  side: number;
  admission: {
    cells: number;
    squares: number;
    triangles: number;
    vertices: number;
    genus: number;
  };
  lattice: Int32Array;
  triangles: Int32Array;
  exposed: Int32Array;
  cell: Int32Array;
};

export type RecursiveBase = SurfaceBase & { kind: "disk" };
export type Stance = "face" | "corner";

// physical.RecursiveSolidRequest.
export type RecursiveSolidRequest = {
  version: 1;
  source: { name?: string; family: "menger"; depth: number };
  size: number;
  orientation?: Stance;
  base?: RecursiveBase;
  profile: Profile;
};

// physical.RecursiveSolid, with the drawing's arrays from the worker.
export type RecursiveSolid = {
  validated: boolean;
  checks: CheckItem[];
  mesh: {
    volume: number;
    area: number;
    components: number;
    pairTests: number;
  };
  construction: {
    family: string;
    generator: string;
    depth: number;
    cells: number;
    squares: number;
    vertices: number;
    genus: number;
    cell: number;
  };
  dimensions: [number, number, number];
  orientation: {
    kind: Stance;
    contact: number;
    overhang: number;
    share: number;
    bridge: number;
    unrested: number;
  };
  bases: { kind: "disk"; outer: number; contacts: number }[];
  lowest: number;
  stats: {
    triangles: number;
    pairTests: number;
    packageBytes: number;
    milliseconds: number;
    phases: [number, number, number, number];
    memory: number;
  };
  // From the worker: views on one transferred buffer. Parts holds each
  // triangle's generation, depth + 1 for a base's.
  vertices: Float64Array;
  triangles: Int32Array;
  parts: Int32Array;
  package: Uint8Array;
};

// Make physical's settings, which the study keeps and a link carries; open
// says the workshop is open over the study. The generation is the study's.
export type RecursivePhysical = {
  version: 1;
  open?: boolean;
  size: number;
  orientation: Stance;
  base?: RecursiveBase;
  profile: ProfileValues;
};

// The turntable over the cube, whose edge is 1 and whose center is the
// origin: yaw and pitch as the 3D notebook turns, zoom, and the pan in
// cube edges.
export type MengerView = {
  yaw: number;
  pitch: number;
  zoom: number;
  panX: number;
  panY: number;
};
// Playing the generations: how long the carving from the cube to the
// study's generation takes, how it repeats, and whether the camera holds
// the reader's view or orbits once about the vertical.
export type MengerMotion = {
  duration: number;
  repeat: Repeat;
  camera: "hold" | "orbit";
};
export type MengerStudy = {
  family: "menger";
  // 0 to maxDepth.
  generation: number;
  view: MengerView;
  // Cut away the half nearer the viewer (the drawing only).
  cut: boolean;
  // The selected piece: its slot (an index into slots) at each generation
  // from the first, so its length is the piece's generation.
  selected?: number[];
  motion: MengerMotion;
  physical?: RecursivePhysical;
};

// Bounds against an untrusted link and runaway gestures. Zoom: at 40 one
// cell of generation 4 spans half the drawing's height, past which only
// flat faces fill it; at 0.5 the cube is half its opening size. Duration:
// the planar notebook's motion bound, far past any wait.
export const mengerLimits = {
  zoom: [0.5, 40] as const,
  pitch: 1.55,
  pan: 2,
  duration: [0.1, 3600] as const,
};
export const mengerPage = { width: 1000, height: 760 };

// The child offsets of a cell, in the order Go lists them
// (recursive.Slots): every offset in {0, 1, 2}³ with at most one
// coordinate equal to 1, lexicographically. Eight corners, twelve edges.
export const slots: [number, number, number][] = (() => {
  const s: [number, number, number][] = [];
  for (let a = 0; a < 3; a++)
    for (let b = 0; b < 3; b++)
      for (let c = 0; c < 3; c++)
        if ((a === 1 ? 1 : 0) + (b === 1 ? 1 : 0) + (c === 1 ? 1 : 0) <= 1)
          s.push([a, b, c]);
  return s;
})();
export const slotOf = ([a, b, c]: readonly number[]) =>
  slots.findIndex(([x, y, z]) => x === a && y === b && z === c);
export const pieceKind = (slot: number) =>
  slots[slot].includes(1) ? "edge" : "corner";

// A piece's cell on its own generation's lattice, from its address.
export function cellOf(address: readonly number[]): [number, number, number] {
  const c: [number, number, number] = [0, 0, 0];
  for (const s of address)
    for (let k = 0; k < 3; k++) c[k] = 3 * c[k] + slots[s][k];
  return c;
}
// The address of a kept cell of generation n.
export function addressOf(cell: readonly number[], n: number): number[] {
  const out: number[] = [];
  for (let g = n - 1; g >= 0; g--) {
    const p = 3 ** g;
    out.push(slotOf(cell.map((v) => Math.floor(v / p) % 3)));
  }
  return out;
}
// Whether a cell of generation n is kept: no ternary digit position holds
// two or more 1s among its coordinates. Outside the lattice, never.
export function kept(x: number, y: number, z: number, n: number) {
  const side = 3 ** n;
  if ([x, y, z].some((v) => v < 0 || v >= side)) return false;
  for (let p = 1; p < side; p *= 3) {
    const ones =
      (Math.floor(x / p) % 3 === 1 ? 1 : 0) +
      (Math.floor(y / p) % 3 === 1 ? 1 : 0) +
      (Math.floor(z / p) % 3 === 1 ? 1 : 0);
    if (ones >= 2) return false;
  }
  return true;
}
// The generation whose removal exposed a kept cell's face toward an empty
// neighbor of generation n: 0 when the neighbor lies outside the cube,
// otherwise the first generation (most significant digit first) at which
// the neighbor has two or more 1s.
export function exposedBy(x: number, y: number, z: number, n: number) {
  const side = 3 ** n;
  if ([x, y, z].some((v) => v < 0 || v >= side)) return 0;
  for (let g = 1; g <= n; g++) {
    const p = 3 ** (n - g);
    const ones = [x, y, z].filter((v) => Math.floor(v / p) % 3 === 1).length;
    if (ones >= 2) return g;
  }
  return -1;
}

// The carving motion (docs/mathematics.md, Carving the generations). At
// time t from 0 to n, generation g's tunnels are open by the share
// ease(t − (g − 1)), clamped to 0–1: a tunnel's width is that share of a
// third of its cell. Each lattice line k of generation n then lies at
// axisTable(n, shares)[k] along each axis, in cube edges from 0 to 1: at
// every share 1 that is k/3ⁿ, the solid's own lattice, and at share 0 a
// generation's tunnels have no width, so the cells around them draw
// exactly the generation before.
export const ease = (s: number) => {
  const u = Math.min(1, Math.max(0, s));
  return u * u * (3 - 2 * u);
};
export function sharesAt(t: number, n: number): number[] {
  return Array.from({ length: n }, (_, g) => ease(t - g));
}
export function axisTable(n: number, shares: readonly number[]) {
  const side = 3 ** n;
  const out = new Float32Array(side + 1);
  for (let k = 0; k < side; k++) {
    let at = 0,
      width = 1;
    for (let g = 0; g < n; g++) {
      const r = shares[g] / 3;
      const d = Math.floor(k / 3 ** (n - 1 - g)) % 3;
      const side = (1 - r) / 2;
      at += width * (d === 0 ? 0 : d === 1 ? side : side + r);
      width *= d === 1 ? r : side;
    }
    out[k] = at;
  }
  out[side] = 1;
  return out;
}
// The generation the motion stands at, and what to call it: a whole
// generation, or the one whose tunnels are opening.
export const carvingAt = (progress: number, n: number) =>
  Math.min(n, Math.max(0, progress * n));
export function carvingLabel(t: number) {
  const whole = Math.round(t);
  return Math.abs(t - whole) < 1e-9
    ? `Generation ${count(whole)}`
    : `Carving generation ${count(Math.ceil(t))}`;
}

// Each generation's ink, distinct under every scheme and theme: the
// scheme's primary, secondary, third and fourth inks, then its
// construction ink, except in the default paper theme, where that ink is
// too near the primary and the 3D axes' gold takes its place. The base of
// a print is drawn in the neutral incident ink.
export function generationInks(dark: boolean, scheme: ColorScheme): string[] {
  const k = schemeInks(scheme, dark);
  const fifth = scheme === "default" && !dark ? "#a16b1d" : k[2];
  return [k[0], k[1], k[3], k[4], fifth];
}

export const generationName = (g: number) =>
  g === 0 ? "The cube's own faces" : `Exposed by generation ${count(g)}`;

// Its counts, exactly: 20ⁿ cells of edge 3⁻ⁿ, 2·20ⁿ + 4·8ⁿ unit squares,
// and the genus (21·20ⁿ + 38·8ⁿ − 59)/133.
export const mengerCounts = (n: number) => ({
  cells: 20 ** n,
  squares: 2 * 20 ** n + 4 * 8 ** n,
  genus: (21 * 20 ** n + 38 * 8 ** n - 59) / 133,
});
export function summary(n: number) {
  const c = mengerCounts(n);
  return `Generation ${count(n)}: ${count(c.cells)} ${c.cells === 1 ? "cube" : "cubes"} a ${count(3 ** n)}${n ? "th" : ""} of the edge${n ? "" : " itself"}, bounded by ${count(c.squares)} squares; its surface has genus ${count(c.genus)}.`;
}

const ordinal = (n: number) =>
  ({ 1: "first", 2: "second", 3: "third", 4: "fourth" })[n] ?? `${n}th`;
const offsetText = (s: number) => `(${slots[s].map(count).join(", ")})`;
// A selected piece's name and what it says.
export function pieceName(address: readonly number[]) {
  if (!address.length) return "The whole cube";
  const s = address[address.length - 1];
  return `Generation ${count(address.length)} · ${pieceKind(s)} ${offsetText(s)}`;
}
export function explain(address: readonly number[], n: number) {
  const k = address.length;
  const s = address[k - 1];
  const kind = pieceKind(s);
  const within = 20 ** (n - k);
  return {
    facts: `A cube a ${count(3 ** k)}th of the edge, cell (${cellOf(address).map(count).join(", ")}) of the ${count(3 ** k)} × ${count(3 ** k)} × ${count(3 ** k)} lattice; ${within === 1 ? "one cube" : `${count(within)} cubes`} of generation ${count(n)}.`,
    text:
      kind === "corner"
        ? `The ${ordinal(k)} cut kept it as a corner of its parent, at ${offsetText(s)}: a corner touches three of its parent's faces.`
        : `The ${ordinal(k)} cut kept it as an edge of its parent, at ${offsetText(s)}: an edge lies between two corners, its middle on two of its parent's faces.`,
  };
}

// Make physical's defaults: a corner sinks deeper than a surface's
// contact, so its section, an equilateral triangle of circumradius
// sink·√2, is a stronger joint.
export const defaultRecursiveBase: RecursiveBase = {
  ...defaultSurfaceBase,
  kind: "disk",
  sink: 3,
  thickness: 4,
  margin: 10,
};
// A generation's opening print on the first printer, standing on its
// corner on a disk. Up to generation 3, an 81 mm cube: generation 3's
// cells are 3 mm, past the 2 mm wall. On its corner a cube of edge a
// stands a√3 above the corner, which sinks to 1 mm above the bed, so the
// 250 mm build height holds at most a 143.8 mm cube, and generation 4's
// cells there are at most 1.78 mm. So generation 4 opens at 141 mm
// (1.74 mm cells, 245 mm tall) with the minimum wall it was sliced at,
// 1.5 mm, above the printer's finest 0.84 mm.
export const defaultRecursivePhysical = (depth: number): RecursivePhysical => {
  const profile = profileValues(defaultProfiles[0]);
  return {
    version: physicalVersion,
    size: depth >= 4 ? 141 : 81,
    orientation: "corner",
    base: { ...defaultRecursiveBase },
    profile: depth >= 4 ? { ...profile, wall: 1.5 } : profile,
  };
};

export const defaultMotion: MengerMotion = {
  duration: 8,
  repeat: "once",
  camera: "orbit",
};
// The opening view looks down the body diagonal a little off its axis, so
// three faces and their tunnels show.
export const openingView: MengerView = {
  yaw: 0.62,
  pitch: 0.5,
  zoom: 1,
  panX: 0,
  panY: 0,
};
export const defaultMenger: MengerStudy = {
  family: "menger",
  generation: 3,
  view: openingView,
  cut: false,
  motion: defaultMotion,
};

export const mengerPresets: readonly {
  title: string;
  note: string;
  study: MengerStudy;
}[] = [
  {
    // The signature: generation 3, carved from the cube as it turns.
    title: "A sponge carved from a cube",
    note: "Twenty of twenty-seven cubes kept, three times over: 8,000 cubes, each face in the ink of the cut that exposed it.",
    study: defaultMenger,
  },
  {
    // Generation 4 with the near half cut away, a little closer than the
    // opening view, the camera holding while the tunnels open.
    title: "Through the tunnels",
    note: "Generation 4 with the near half cut away: 160,000 cubes, and tunnels of four sizes crossing inside.",
    study: {
      ...defaultMenger,
      generation: 4,
      cut: true,
      view: { ...openingView, zoom: 1.15 },
      motion: { duration: 12, repeat: "once", camera: "hold" },
    },
  },
  {
    // Generation 3 seen down its body diagonal, as it stands to print.
    title: "Balanced on a corner",
    note: "The body diagonal upright, as the sponge prints: every face leans 54.7° from the bed.",
    study: {
      ...defaultMenger,
      view: { yaw: Math.PI / 4, pitch: 0.6155, zoom: 1, panX: 0, panY: 0 },
    },
  },
  {
    // Generation 3 with the corner of the nearest corner selected, zoomed
    // toward it.
    title: "A corner of a corner",
    note: "The second cut's corner of the first cut's corner: its 20 cubes lit, and its ancestor one tap away.",
    study: {
      ...defaultMenger,
      selected: [2, 2],
      view: { ...openingView, zoom: 1.8, panX: -0.1, panY: 0.09 },
    },
  },
];
export const presetMenger = (index: number): MengerStudy =>
  structuredClone(mengerPresets[index].study);

export const mengerRequest = (s: MengerStudy): MengerRequest => ({
  family: "menger",
  depth: s.generation,
});

export function recursiveRequest(
  depth: number,
  p: RecursivePhysical,
): RecursiveSolidRequest {
  return {
    version: physicalVersion,
    source: {
      name: `Menger construction, generation ${depth}`,
      family: "menger",
      depth,
    },
    size: p.size,
    orientation: p.orientation,
    ...(p.base && { base: { ...p.base } }),
    profile: {
      ...structuredClone(p.profile),
      sources: structuredClone(defaultProfile(p.profile.id)?.sources ?? []),
    },
  };
}

export function recursiveLabel(field: string): string | undefined {
  const labels: Record<string, string> = {
    "source.depth": "Generation",
    size: "Cube edge (mm)",
    orientation: "Stand on",
    "base.kind": "Base",
    "base.thickness": "Base thickness (mm)",
    "base.sink": "Sink into the base (mm)",
    "base.margin": "Base margin (mm)",
    "profile.envelope.0": "Bed width (mm)",
    "profile.envelope.1": "Bed depth (mm)",
    "profile.envelope.2": "Build height (mm)",
    "profile.wall": "Minimum wall (mm)",
    "profile.gap": "Minimum gap (mm)",
    "profile.xyDetail": "Finest wall (mm)",
    "profile.xyGap": "Finest gap (mm)",
  };
  return labels[field];
}

export const recursiveMinimums: ProfileLength[] = [
  "wall",
  "gap",
  "xyDetail",
  "xyGap",
];

export function recursiveProblem(
  p: RecursivePhysical,
): { field: string; message: string } | undefined {
  const values: [string, number | undefined][] = [
    ["size", p.size],
    ...(p.base
      ? ([
          ["base.thickness", p.base.thickness],
          ["base.sink", p.base.sink],
          ["base.margin", p.base.margin],
        ] as [string, number][])
      : []),
    ...p.profile.envelope.map(
      (v, i) => [`profile.envelope.${i}`, v] as [string, number],
    ),
    ...recursiveMinimums.map(
      (k) => [`profile.${k}`, p.profile[k]] as [string, number],
    ),
  ];
  for (const [field, v] of values)
    if (v === undefined || !Number.isFinite(v))
      return { field, message: "Enter a length in millimeters." };
  return undefined;
}

// The study's help: the essentials first, the limits the engine enforces.
export const mengerHelp = {
  generation: tiered(
    `How many times the cube is cut into 27 and its center and six face centers removed: 0–${maxDepth}.`,
    "Generation n keeps 20ⁿ cubes, so each costs twenty times the last. Generation 5's 13 million triangles are more than the browser engine's memory holds while checking a print.",
  ),
  duration: "Seconds from the whole cube to the study's generation: 0.1–3,600.",
  repeat: "Plays once, loops, or carves and fills back and forth.",
  camera: tiered(
    "Hold your view while carving, or orbit once about the vertical.",
    "Orbiting turns your view a whole turn by the end; Stop returns to it.",
  ),
  progress: tiered(
    "Where the carving stands; drag to seek while paused.",
    "Between whole generations the next one's tunnels open from no width to a third of their cell. Only at a whole generation is the drawing that generation's solid.",
  ),
};

// Make physical's help, with the limits physical/recursive.go enforces.
export const recursiveHelp = {
  size: tiered(
    "The cube's edge; one cell is the edge divided by 3 for each generation.",
    "The thinnest web and the narrowest channel are both one cell, so the printer's wall and gap set the smallest cube a generation prints at. Above 0 and at most 2,000 mm.",
  ),
  orientation: tiered(
    "On a corner with the body diagonal upright, or on a face, as constructed.",
    "On a corner every face leans 54.7° from the bed, so none overhangs past 45°, but the corner needs a base. On a face the tunnels' ceilings face straight down and need bridges or supports.",
  ),
  base: tiered(
    "A disk under the corner or face the solid stands on, or none.",
    "The solid sinks into the disk, an exact second part of the file that the slicer joins to it.",
  ),
  baseThickness: "The base's thickness: 0.4–20 mm.",
  sink: "Depth into the base: 0.1–10 mm, at most the base's thickness.",
  margin: "How far the base reaches past the contact: 0–50 mm.",
  printer: tiered(
    "The bed and minimums the checks use; it never changes the solid's shape.",
    "Choosing another printer keeps the requested minimums. The printers' finest values are uncalibrated estimates. A link and the file carry every value, never only the printer's name.",
  ),
};

export const recursiveFileName = (
  depth: number,
  p: RecursivePhysical,
  validated: boolean,
) =>
  `menger-generation-${depth}-${readout(p.size)}mm-${p.orientation}${validated ? "" : "-not-validated"}.3mf`;

// A link's study. Go checks the generation, the size and every printer
// value again.
const physicalSchema: SchemaOf<RecursivePhysical> = {
  fields: {
    version: { range: [physicalVersion, physicalVersion] },
    open: { optional: "boolean" },
    size: { range: [0, 2000] },
    orientation: { options: { face: true, corner: true } },
    base: {
      optional: {
        fields: {
          kind: { options: { disk: true } },
          thickness: { range: [0.4, 20] },
          sink: { range: [0.1, 10] },
          margin: { range: [0, 50] },
        },
      },
    },
    profile: profileLinkSchema,
  },
};
const studySchema: SchemaOf<Omit<MengerStudy, "physical">> = {
  fields: {
    family: { options: { menger: true } },
    generation: { range: [0, maxDepth] },
    view: {
      fields: {
        yaw: "number",
        pitch: { range: [-mengerLimits.pitch, mengerLimits.pitch] },
        zoom: { range: [...mengerLimits.zoom] },
        panX: { range: [-mengerLimits.pan, mengerLimits.pan] },
        panY: { range: [-mengerLimits.pan, mengerLimits.pan] },
      },
    },
    cut: "boolean",
    selected: { optional: { list: { range: [0, 19] }, max: maxDepth } },
    motion: {
      fields: {
        duration: { range: [...mengerLimits.duration] },
        repeat: { options: { once: true, loop: true, "back-and-forth": true } },
        camera: { options: { hold: true, orbit: true } },
      },
    },
  },
};
// Every field but selected and physical is required, since every link
// carrying the study writes them all; whole numbers are required where the
// study counts.
export function mengerStudyLink(value: unknown, path: string): MengerStudy {
  const raw =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  const { physical, ...rest } = raw ?? {};
  const out = conform<Omit<MengerStudy, "physical">>(
    raw ? rest : value,
    studySchema,
    undefined,
    path,
  );
  if (!Number.isInteger(out.generation)) throw linkError(`${path}.generation`);
  for (const [i, s] of (out.selected ?? []).entries())
    if (!Number.isInteger(s)) throw linkError(`${path}.selected.${i}`);
  if (physical === undefined) return out;
  const p = conform<RecursivePhysical>(
    physical,
    physicalSchema,
    undefined,
    `${path}.physical`,
  );
  if (!(p.size > 0))
    throw new LinkError(
      `${path}.physical.size`,
      `${path}.physical.size must be above 0 and at most 2000.`,
    );
  profileText(p.profile, `${path}.physical.profile`);
  return { ...out, physical: p };
}
const linkError = (field: string) =>
  new LinkError(field, `${field} must be a whole number.`);
