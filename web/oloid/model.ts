// The rolling oloid (docs/spatial-study.md, The oloid rolling over its
// footprint): the study's state, its authored examples, its controls'
// labels and help, its inks, its requests and replies (package oloid,
// through cmd/wasm/oloid.go) and its link schema. The source, a version
// and a radius, is what a print of the same oloid freezes.
import { tiered } from "../help";
import { schemeInks, type ColorScheme } from "../color-schemes";
import { plotPalette } from "../palette";
import { conform, flags, LinkError, type SchemaOf } from "../study-link";
import type { Repeat } from "../timing";
import { oloidPhysicalLink, type OloidPhysical } from "./physical";

// oloid.Version: the body, local frame, ruling parameter φ and floor
// placement docs/mathematics.md defines.
export const oloidVersion = 1;

// The frozen source (oloid.Source): circles of this radius in the body's
// local frame, C1 in z = 0 about (−r/2, 0, 0) and C2 in y = 0 about
// (r/2, 0, 0), the centroid at the origin.
export type OloidSource = { version: 1; radius: number };

// The engine's bounds (oloid/study.go), repeated for the controls and a
// link's schema; Go checks every request again.
export const oloidLimits = {
  radius: [1e-100, 1e100] as const,
  cycles: [1, 100] as const,
  samples: [1, 4000] as const,
  zoom: [0.25, 40] as const,
  pitch: 1.55,
  // Any part of any roll reaches the page's middle: the longest, 100
  // cycles, ends about 243 radii from its own middle.
  pan: 250,
  duration: [0.1, 3600] as const,
};

// oloid.RollRequest and oloid.FramesRequest.
export type RollRequest = {
  source: OloidSource;
  cycles: number;
  samples: number;
};
export type FramesRequest = { source: OloidSource; phi: number[] };

// The frames at some instants (oloidFrames, and the roll's own): per
// instant φ, the pose (R row-major, then T: 12), the contact segment's
// floor ends (E1 on C1, then E2 on C2: 6), the envelope's fraction along
// the segment (±Infinity where the line does not turn), the support
// residual and the slip at the two difference steps.
export type Frames = {
  phi: Float64Array;
  poses: Float64Array;
  ends: Float64Array;
  envelope: Float64Array;
  support: Float64Array;
  slip: Float64Array;
};
export type FramesReply = Frames & {
  version: number;
  source: OloidSource;
  count: number;
  prepare: number;
};
// The roll (oloidRoll): its frames at oloid.Grid, the body's rulings over
// one cycle (P1, P2 and the outward normal, 9 each, in the local frame)
// and its circles (C1 then C2, closed, 3 a point), and the summary.
export type RollReply = Frames & {
  version: number;
  source: OloidSource;
  cycles: number;
  samples: number;
  frames: number;
  chords: number;
  panels: number;
  travel: number;
  closure: number;
  strip: number;
  sheets: [number, number, number, number];
  area: number;
  volume: number;
  rulingLength: number;
  worst: { support: number; slip: [number, number] };
  slipSteps: [number, number];
  memory: number;
  // Milliseconds the worker took, its start aside.
  prepare: number;
  rulings: Float64Array;
  circles: Float64Array;
};

// One instant of the roll, as drawn: its φ and its arrays' slices.
export type Instant = {
  phi: number;
  pose: Float64Array;
  ends: Float64Array;
  envelope: number;
  support: number;
  slip: [number, number];
};
export const instantOf = (f: Frames, i: number): Instant => ({
  phi: f.phi[i],
  pose: f.poses.subarray(12 * i, 12 * i + 12),
  ends: f.ends.subarray(6 * i, 6 * i + 6),
  envelope: f.envelope[i],
  support: f.support[i],
  slip: [f.slip[2 * i], f.slip[2 * i + 1]],
});

// What the drawing shows. The floor's grid is the floor reference; the
// rest are the roll's.
export type OloidLayers = {
  body: boolean;
  circles: boolean;
  contact: boolean;
  strip: boolean;
  traces: boolean;
  centroid: boolean;
  envelope: boolean;
  floor: boolean;
};
// The turntable over the floor, z up: yaw and pitch as the 3D notebook
// turns, zoom over the framing's fit, and the pan in radii on the page.
export type OloidView = {
  yaw: number;
  pitch: number;
  zoom: number;
  panX: number;
  panY: number;
};
// The whole roll in a fixed frame, or the body followed along the floor.
export type Framing = "roll" | "body";
// Playing the roll: how long the whole roll takes, how it repeats, and whether the
// camera holds the reader's view or orbits once about the vertical.
export type OloidMotion = {
  duration: number;
  repeat: Repeat;
  camera: "hold" | "orbit";
};
export type OloidStudy = {
  family: "oloid";
  source: OloidSource;
  cycles: number;
  // Contact lines a quarter cycle (a sheet of the surface).
  samples: number;
  framing: Framing;
  layers: OloidLayers;
  view: OloidView;
  motion: OloidMotion;
  // Make physical's settings, once it has been opened; absent from links
  // made before it.
  physical?: OloidPhysical;
};

export const defaultLayers: OloidLayers = {
  body: true,
  circles: true,
  contact: true,
  strip: true,
  traces: true,
  centroid: true,
  envelope: false,
  floor: true,
};
export const openingView: OloidView = {
  yaw: 0.35,
  pitch: 0.5,
  zoom: 1,
  panX: 0,
  panY: 0,
};
export const defaultMotion: OloidMotion = {
  duration: 16,
  repeat: "once",
  camera: "hold",
};
export const defaultOloid: OloidStudy = {
  family: "oloid",
  source: { version: oloidVersion, radius: 1 },
  cycles: 2,
  samples: 120,
  framing: "roll",
  layers: defaultLayers,
  view: openingView,
  motion: defaultMotion,
};

export const oloidPresets: readonly {
  title: string;
  note: string;
  study: OloidStudy;
}[] = [
  {
    // The signature: two cycles from a fixed camera, the strip laid down
    // under the rocking body.
    title: "An oloid rolling over its footprint",
    note: "The hull of two circles rolls without slipping, its contact line sweeping a winding strip: 4π r² a cycle.",
    study: defaultOloid,
  },
  {
    // Following the body while the camera orbits once.
    title: "Riding along with the oloid",
    note: "The camera follows the body along the floor and circles it once: the body rocks from side to side as it goes.",
    study: {
      ...defaultOloid,
      cycles: 1,
      framing: "body",
      view: { ...openingView, yaw: 0.9, pitch: 0.32, zoom: 1.05 },
      motion: { duration: 10, repeat: "once", camera: "orbit" },
    },
  },
  {
    // From overhead the strip's edges are the circles' arcs, unrolled.
    title: "The footprint from above",
    note: "Seen from overhead, the strip's two edges are the circles' arcs unrolled, and the contact lines envelop a third curve.",
    study: {
      ...defaultOloid,
      layers: { ...defaultLayers, body: false, envelope: true },
      view: { ...openingView, yaw: 0, pitch: 1.55 },
    },
  },
  {
    // Close on the body, a quarter turn in, the circles inside the hull.
    title: "Two circles inside the hull",
    note: "Each circle passes through the other's center; every contact line joins them, √3 r long.",
    study: {
      ...defaultOloid,
      cycles: 1,
      framing: "body",
      view: { yaw: -0.55, pitch: 0.42, zoom: 1.35, panX: 0, panY: 0.1 },
      motion: { duration: 12, repeat: "loop", camera: "hold" },
    },
  },
];
export const presetOloid = (index: number): OloidStudy =>
  structuredClone(oloidPresets[index].study);

export const rollRequest = (s: OloidStudy): RollRequest => ({
  source: { ...s.source },
  cycles: s.cycles,
  samples: s.samples,
});
// The φ the roll ends at, and the φ at a share p of it. The end is
// exact: a cycle's end is a whole multiple of 4.
export const endPhi = (s: { cycles: number }) => 4 * s.cycles;
export const phiAt = (p: number, cycles: number) =>
  p >= 1 ? 4 * cycles : Math.max(0, p) * 4 * cycles;
// The grid sample at φ, when φ is one: the roll's frames hold it exactly.
export function sampleAt(phi: number, samples: number) {
  const i = Math.round(phi * samples);
  return i / samples === phi ? i : undefined;
}
// The quarter (sheet) and cycle a φ lies in, counting from 1; a whole φ
// past the start ends the quarter before it.
export function quarterOf(phi: number) {
  const k = phi > 0 && Number.isInteger(phi) ? phi - 1 : Math.floor(phi);
  return { cycle: Math.floor(k / 4) + 1, quarter: (k % 4) + 1 };
}

// Inks by role, distinct under every scheme and theme: C1 and its trace
// in the scheme's primary, C2 and its trace in its secondary, the strip
// in its construction ink, the contact line in its fourth family's and
// the envelope in its third's; the body and the centroid's path are
// neutral, and the floor's grid the axes' quiet ink.
export function oloidInks(dark: boolean, scheme: ColorScheme) {
  const k = schemeInks(scheme, dark);
  const p = plotPalette(dark, scheme);
  return {
    background: p.bg,
    c1: k[0],
    c2: k[1],
    strip: k[2],
    envelope: k[3],
    contact: k[4],
    body: p.incident,
    centroid: p.text,
    floor: p.axis,
  };
}
export type OloidInks = ReturnType<typeof oloidInks>;

export const layerNames: Record<keyof OloidLayers, string> = {
  body: "Body",
  circles: "Generating circles",
  contact: "Contact line",
  strip: "Footprint",
  traces: "Circles' traces",
  centroid: "Centroid's path",
  envelope: "Envelope of the contact lines",
  floor: "Floor grid",
};

// The study's help: the essentials first, the limits the engine enforces.
export const oloidHelp = {
  radius: tiered(
    "Each circle's radius: 1e-100 to 1e100.",
    "Every length scales with it: a cycle travels 4.8368 r and sweeps 4π r². Accepts constants such as sqrt(2).",
  ),
  cycles: tiered(
    "How many cycles to roll: 1–100.",
    "A cycle returns the body to its starting orientation, moved on along the floor; each repeats the footprint.",
  ),
  samples: tiered(
    "Contact lines each quarter cycle: 1–4,000.",
    "They sample the footprint and the body's surface. Every shown instant is exact, between samples too.",
  ),
  framing: tiered(
    "Fix the camera on the whole roll, or follow the body along the floor.",
    "Following keeps the body's forward motion still on the page; its sideways rocking still shows.",
  ),
  duration: "Seconds the whole roll takes to play: 0.1–3,600.",
  repeat: "Plays once, loops, or rolls there and back.",
  camera: tiered(
    "Hold your view while rolling, or orbit once about the vertical.",
    "Orbiting turns your view a whole turn by the end; Stop returns to it.",
  ),
  progress: tiered(
    "Where the roll stands; drag to seek while paused.",
    "Each position is drawn exactly, whatever was played before it: the footprint up to that instant and the body resting on its contact line.",
  ),
};

export const oloidLabel = (field: string): string | undefined =>
  (
    ({
      "source.radius": "Radius r",
      "source.version": "Radius r",
      cycles: "Cycles",
      samples: "Contact lines a quarter",
    }) as Record<string, string>
  )[field];

// A link's study. Go checks the source, cycles and samples again.
const studySchema: SchemaOf<Omit<OloidStudy, "physical">> = {
  fields: {
    family: { options: { oloid: true } },
    source: {
      fields: {
        version: { range: [oloidVersion, oloidVersion] },
        radius: { range: [...oloidLimits.radius] },
      },
    },
    cycles: { range: [...oloidLimits.cycles] },
    samples: { range: [...oloidLimits.samples] },
    framing: { options: { roll: true, body: true } },
    layers: flags(defaultLayers),
    view: {
      fields: {
        yaw: "number",
        pitch: { range: [-oloidLimits.pitch, oloidLimits.pitch] },
        zoom: { range: [...oloidLimits.zoom] },
        panX: { range: [-oloidLimits.pan, oloidLimits.pan] },
        panY: { range: [-oloidLimits.pan, oloidLimits.pan] },
      },
    },
    motion: {
      fields: {
        duration: { range: [...oloidLimits.duration] },
        repeat: { options: { once: true, loop: true, "back-and-forth": true } },
        camera: { options: { hold: true, orbit: true } },
      },
    },
  },
};
// Every field but physical is required, since every link carrying the study
// writes them all; whole numbers are required where the study counts.
export function oloidStudyLink(value: unknown, path: string): OloidStudy {
  const raw =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  const version = (raw?.source as Record<string, unknown> | undefined)?.version;
  if (version !== oloidVersion)
    throw new LinkError(
      `${path}.source.version`,
      `${path}.source.version must be ${oloidVersion}: this oloid was saved by a newer version of the garden.`,
    );
  const { physical, ...rest } = raw ?? {};
  const out = conform<Omit<OloidStudy, "physical">>(
    raw ? rest : value,
    studySchema,
    undefined,
    path,
  );
  for (const field of ["cycles", "samples"] as const)
    if (!Number.isInteger(out[field]))
      throw new LinkError(
        `${path}.${field}`,
        `${path}.${field} must be a whole number.`,
      );
  return physical === undefined
    ? out
    : { ...out, physical: oloidPhysicalLink(physical, `${path}.physical`) };
}
