import type { SpatialFamilySettings } from "./family";
import type { Pace, Repeat } from "../timing";
import type { Cut } from "./cut";
import type { Sight } from "./sight";
import type { CameraPath } from "./path";
import type { Ride } from "./ride";
import type { SpatialPhrase } from "./phrase";
import type { AnimationMode, CameraMode, Track } from "./animation";
import type { SpatialConfig } from "./types";
import { initialView, type Layers, type Projection } from "./scene";
import type { SpatialCamera } from "./link";
import { turnTo } from "../named-views";
import type { Probe, ProbeMotion } from "./probe";
import type { StoryId } from "./story";
import { defaultProfiles, profileValues } from "../print-settings";
import type { SurfaceBase, SurfacePhysical } from "../surfaces/model";
import { defaultRibbonBase } from "../surfaces/ribbon";
import type { PathPhysical } from "../paths/model";
const base: SpatialConfig = {
  format: "torus",
  construction: "developable",
  pole: { x: 1.5, y: 0, z: 1 },
  input: "base",
  unwinding: { anchor: 0, offset: 1 },
  // A coil a third of a unit off the curve, winding eight times round it.
  coil: { radius: 0.3, angle: 0, turns: 8 },
  inversion: { center: { x: 0, y: 0, z: 0 }, radius: 2, input: "base" },
  involute: {
    anchor: 0,
    offset: 0,
    family: { enabled: false, from: -2, to: 2, count: 5 },
  },
  // A harmonic trefoil: two circles turning opposite ways, with a vertical
  // wave. The faster circle is the larger, so the curve never stops.
  harmonic: {
    center: { x: 0, y: 0, z: 0 },
    terms: [
      {
        frequency: 1,
        cosine: { x: 1, y: 0, z: 0 },
        sine: { x: 0, y: 1, z: 0 },
      },
      {
        frequency: -2,
        cosine: { x: 2, y: 0, z: 0 },
        sine: { x: 0, y: 2, z: 0 },
      },
      {
        frequency: 3,
        cosine: { x: 0, y: 0, z: 1 },
        sine: { x: 0, y: 0, z: 0 },
      },
    ],
    min: 0,
    max: 2 * Math.PI,
  },
  // A rotation-minimizing band with one strand, its seam left visible.
  frame: {
    kind: "rotation-minimizing",
    reference: { x: 0, y: 0, z: 1 },
    angle: 0,
    twist: 0,
    offset: 0.5,
    width: 0.3,
    strands: 1,
    closure: "seam",
  },
  // Chords of the curve itself, one radian of parameter ahead; the thread
  // is a ring above the trefoil, used when the partner is switched to it.
  ruled: {
    partner: "chord",
    thread: { x: "2.4*cos(t)", y: "2.4*sin(t)", z: "1.6" },
    rate: 1,
    shift: 1,
  },
  // A tube of constant radius, with four meridians.
  canal: { radius: 0.35, profile: "1", meridians: 4 },
  // The rising vortex V = (−y, x, a): each seed on the unit ring climbs a
  // helix of pitch 2πa.
  field: {
    x: "-y",
    y: "x",
    z: "a",
    seeds: [
      { x: 1, y: 0, z: 0 },
      { x: 0, y: 1, z: 0 },
      { x: -1, y: 0, z: 0 },
      { x: 0, y: -1, z: 0 },
    ],
    escape: 20,
    min: 0,
    max: 4 * Math.PI,
    a: 0.25,
  },
  // Four equal pursuers from a regular tetrahedron, in turn: a quarter turn
  // with a reflection carries each to the next, and they spiral down a
  // paraboloid to a capture near t = 1.62.
  pursuit: {
    pursuers: [
      { x: 1, y: 0, z: Math.SQRT1_2, speed: 1 },
      { x: 0, y: 1, z: -Math.SQRT1_2, speed: 1 },
      { x: -1, y: 0, z: Math.SQRT1_2, speed: 1 },
      { x: 0, y: -1, z: -Math.SQRT1_2, speed: 1 },
    ],
    capture: 0.005,
    min: 0,
    max: 1.75,
  },
  // A whole torus with short normal lines and no offset.
  surface: {
    kind: "torus",
    a: 2,
    b: 0.8,
    c: 0,
    uMin: 0,
    uMax: 2 * Math.PI,
    vMin: 0,
    vMax: 2 * Math.PI,
    uSamples: 72,
    vSamples: 36,
    curves: 12,
    reverse: false,
    offset: 0,
    reach: 0.5,
  },
  // Light falling straight down, or from a lamp above the origin, onto a
  // mirror, or through air into glass; no receiver.
  rays: {
    interaction: "reflect",
    n1: 1,
    n2: 1.5,
    light: "parallel",
    azimuth: 0,
    elevation: -90,
    source: { x: 0, y: 0, z: 3 },
    length: 2,
    receiver: { plane: "none", at: 0, c1: 0, c2: 0, size: 3, bins: 96 },
  },
  // The unit sphere in a slightly larger box, with five circles of latitude.
  implicit: {
    f: "x^2 + y^2 + z^2",
    a: 1,
    level: 1,
    box: {
      xMin: -1.3,
      xMax: 1.3,
      yMin: -1.3,
      yMax: 1.3,
      zMin: -1.3,
      zMax: 1.3,
    },
    cells: 48,
    refine: 0,
    sections: { normal: { x: 0, y: 0, z: 1 }, from: -0.8, to: 0.8, count: 5 },
  },
  radius: 2.4,
  tube: 0.85,
  length: 2.3,
  p: 2,
  q: 3,
  samples: 960,
  lines: 96,
  adaptive: false,
  curve: {
    x: "(2.4+0.85*cos(3*t))*cos(2*t)",
    y: "(2.4+0.85*cos(3*t))*sin(2*t)",
    z: "0.85*sin(3*t)",
    min: 0,
    max: 2 * Math.PI,
    a: 1,
  },
};
// A helix six turns long about y, with a narrow tangent ribbon and every
// ruling the developable allows.
const stairwell: SpatialConfig = {
  ...base,
  format: "parametric",
  length: 0.9,
  lines: 240,
  samples: 1800,
  curve: {
    x: "2*cos(t)",
    y: "a*t/3",
    z: "2*sin(t)",
    a: 1,
    min: -6 * Math.PI,
    max: 6 * Math.PI,
  },
};
// A preset's camera path and duration (see path.ts). Without `animate` it
// is flown with the geometry fixed; with it, as the animation camera of
// that mode, moving the geometry by its tracks.
export type Flight = {
  path: CameraPath;
  duration: number;
  animate?: {
    mode: Exclude<AnimationMode, "orbit" | "path">;
    tracks?: Track[];
    // How the probe moves while parameters vary, when the preset turns it
    // on: it stays unless given.
    probe?: ProbeMotion;
  };
  // A ray to ride while light is traced, in place of flying the path.
  ride?: Ride;
  // The animation camera while the geometry moves, in place of flying the
  // path (whose views are then none).
  camera?: Exclude<CameraMode, "path" | "ride">;
  // How the duration is spent (see timing.ts): once and steady unless
  // given.
  repeat?: Repeat;
  pace?: Pace;
  // A story's level rests beside its event (story.ts's holdPlan).
  holds?: true;
  // A phrase played in place of every other motion (see phrase.ts); its
  // phases set the duration and pace, and its camera is its own.
  phrase?: SpatialPhrase;
};
// A composed opening is also the reveal camera: keep its pan and zoom
// while the fixed geometry is drawn, including detail and perspective views.
// The five vertices of a star {5/2} on the unit sphere at latitude lat,
// every 144° of longitude from u = 0, so each side skips a point.
const starVertices = (lat: number) =>
  [0, 1, 2, 3, 4].map((k) => ({ u: (4 * Math.PI * k) / 5, v: lat }));

const revealInPlace: Flight = {
  duration: 10,
  camera: "current",
  animate: { mode: "reveal" },
  path: { style: "steady", keys: [] },
};

// A detail is easier to follow by approaching it through the complete
// drawing than by revealing a curve that has not yet reached the close view.
// The flight starts on the detail the preset opens with, so Play never cuts
// away from it: out to the whole study, then back in.
function approach(view: SpatialCamera): {
  view: SpatialCamera;
  flight: Flight;
} {
  return {
    view,
    flight: {
      duration: 16,
      repeat: "back-and-forth",
      pace: "ease",
      path: {
        style: "steady",
        keys: [
          { ...view, name: "The detail", turns: 0 },
          {
            ...view,
            name: "The whole study",
            zoom: 1,
            panX: 0,
            panY: 0,
            turns: 0,
          },
        ],
      },
    },
  };
}

// The curated events' opening views: the drops along x seen from above
// their middle, and the handle's axis z seen obliquely, looking into the
// upper dimple.
const dropsView: SpatialCamera = {
  yaw: 0.3,
  pitch: 0.75,
  zoom: 1.9,
  panX: 0,
  panY: 0,
};
const handleView: SpatialCamera = {
  yaw: 0.25,
  pitch: 0.8,
  zoom: 1.8,
  panX: 0,
  panY: 0,
};
// Off the cube's diagonal, so no two drops line up, with the edges and
// faces where the tanglecube's events happen turned toward the reader.
const tangleView: SpatialCamera = {
  yaw: 0.42,
  pitch: 0.42,
  zoom: 1.7,
  panX: 0,
  panY: 0,
};
// From above the flat double torus and a little to the side, so both
// holes and the dimples over them show.
const twoHandlesView: SpatialCamera = {
  yaw: 0.2,
  pitch: -0.75,
  zoom: 1.6,
  panX: 0,
  panY: 0,
};

// The catalog's prints (surfaces/model.ts, docs/spatial-study.md): math art
// made physical, each opening Make physical with its own settings. A shell
// is centered on its sheet; a level set is filled. Each stands on the first
// printer's bed, on a base sunk 1.5 mm into it where it rests.
const onBed = (kind: SurfaceBase["kind"]): SurfaceBase => ({
  kind,
  thickness: 2.4,
  sink: 1.5,
  margin: 4,
});
const printed = (
  settings: Partial<SurfacePhysical> & Pick<SurfacePhysical, "size">,
): SurfacePhysical => ({
  version: 1,
  treatment: "shell",
  side: "symmetric",
  thickness: 2,
  tolerance: 0.05,
  profile: profileValues(defaultProfiles[0]),
  ...settings,
});
// The catalog's sheets stand nearly as they print: z within about 20° of
// upright on the page, seen from 31° above the horizon (see Framing a 3D
// preset in docs/contributing.md).
const printView = (yaw = 0.3, pitch = -1, zoom = 1): SpatialCamera => ({
  ...initialView,
  yaw,
  pitch,
  zoom,
  panX: 0,
  panY: 0,
});
// A sheet of the helicoid-catenoid family to print: its parameter grid
// fine enough for the drawing, without offset or normals.
const printSheet = (
  b: number,
  u: number,
  v: number,
  uSamples: number,
): SpatialConfig => ({
  ...base,
  format: "surface",
  surface: {
    ...base.surface,
    kind: "helicoid-catenoid",
    a: 1,
    b,
    c: 0,
    uMin: -u,
    uMax: u,
    vMin: -v,
    vMax: v,
    uSamples,
    vSamples: 48,
    curves: 25,
    offset: 0,
    reach: 0,
  },
});

// The printed flights (#793) and chases (#795): a tube sunk half its width into a disk under only
// what it holds, a millimeter of disk left below.
const flown = (
  settings: Pick<PathPhysical, "size" | "diameter" | "flight" | "posts">,
): PathPhysical => ({
  version: 1,
  policy: "auto",
  clearance: 1,
  tolerance: 0.02,
  base: {
    thickness: settings.diameter / 2 + 1,
    sink: settings.diameter / 2,
    margin: 4,
    feet: true,
  },
  profile: profileValues(defaultProfiles[0]),
  ...settings,
});

// A preset may open with its own cut (see cut.ts), its own sight (see
// sight.ts), its own camera path to fly (see Flight), and its own
// projection (with its lens angle when chosen) and manual view (see
// scene.ts), its own layers, and its own probe (see probe.ts); choosing one
// without opens the default for each (link.ts's presetStudy), so nothing of
// the study before it remains.
export const spatialPresets: {
  name: string;
  detail: string;
  config: SpatialConfig;
  cut?: Cut;
  sight?: Sight;
  flight?: Flight;
  // Timing for a fixed-geometry animation without a camera flight.
  timing?: { duration: number; repeat: Repeat; pace: Pace };
  projection?: Projection;
  // The chosen projection's lens angle, in whole degrees.
  lensAngle?: number;
  view?: SpatialCamera;
  // Only the layers it hides, or shows against the default.
  layers?: Partial<Layers>;
  // A preset may open with the probe on at its own point; one without opens
  // with the probe off.
  probe?: Probe;
  // A curated event (story.ts), whose strip it opens with; one without
  // opens with none.
  story?: StoryId;
  family?: SpatialFamilySettings;
  // The range Scan for changes suggests when the example opens
  // (ScanPanel.tsx): the value scanned and its ends. One without suggests
  // a range about the study's own value. Never in a link.
  scan?: { axis: "level" | "a"; from: number; to: number };
  // The printed flights open Make physical with their own interval, tilt, disk
  // and posts (paths/flight.ts), a printed engraving with its members, disk and
  // ties (paths/family.ts), and the catalog's pieces with their own print
  // settings (surfaces/model.ts); every other study starts from the defaults.
  physical?: PathPhysical;
  surfacePhysical?: SurfacePhysical;
}[] = [
  {
    name: "Trefoil · (2, 3)",
    detail: "Three folds, one continuous thread",
    config: base,
  },
  {
    name: "Cinquefoil · (2, 5)",
    detail: "A five-fold tangle of tangent silk",
    config: { ...base, q: 5, tube: 0.7, length: 1.8 },
  },
  {
    name: "Woven orbit · (3, 4)",
    detail: "Three turns around, four through",
    config: { ...base, p: 3, q: 4, tube: 1.1, length: 2.1 },
  },
  {
    name: "Helix · a ribbon staircase",
    detail: "A rising curve and its unfolding tangents",
    config: {
      ...base,
      format: "parametric",
      length: 1.5,
      curve: {
        x: "2*cos(t)",
        y: "2*sin(t)",
        z: "a*t/3",
        a: 1,
        min: -3 * Math.PI,
        max: 3 * Math.PI,
      },
    },
  },
  {
    name: "Lissajous · a spatial weave",
    detail: "Three harmonics; the thread pauses twice",
    config: {
      ...base,
      format: "parametric",
      length: 0.9,
      curve: {
        x: "2*sin(2*t+pi/2)",
        y: "2*sin(3*t)",
        z: "a*sin(5*t)",
        a: 1,
        min: 0,
        max: 2 * Math.PI,
      },
    },
  },
  {
    name: "Unwinding a staircase",
    detail: "Taut strings peel stacked spirals off a helix",
    config: {
      ...base,
      format: "parametric",
      construction: "involute",
      involute: {
        anchor: 0,
        offset: 0,
        family: { enabled: true, from: -4, to: 4, count: 9 },
      },
      lines: 32,
      curve: {
        x: "2*cos(t)",
        y: "2*sin(t)",
        z: "a*t",
        a: 1,
        min: -Math.PI,
        max: Math.PI,
      },
    },
  },
  {
    name: "A knot shedding filaments",
    detail: "Seven strings unwound from a (3, 4) knot",
    view: { ...initialView, zoom: 1.31, panX: 5.25, panY: -10.53 },
    flight: revealInPlace,
    config: {
      ...base,
      p: 3,
      q: 4,
      tube: 1.1,
      construction: "involute",
      involute: {
        anchor: 0,
        offset: 0,
        family: { enabled: true, from: 0, to: 6, count: 7 },
      },
      lines: 30,
    },
  },
  {
    name: "A knot through perpendiculars",
    detail: "A fixed pole meets the trefoil's moving tangents",
    config: {
      ...base,
      construction: "tangent-foot",
      pole: { x: 0, y: 0, z: 2 },
      lines: 36,
    },
  },
  {
    name: "Half-turns around a helix",
    detail: "A pole reflected across each tangent line",
    config: {
      ...base,
      format: "parametric",
      construction: "orthotomic",
      pole: { x: 1.5, y: 0, z: 0 },
      lines: 36,
      curve: {
        x: "2*cos(t)",
        y: "2*sin(t)",
        z: "a*t/2",
        a: 1,
        min: -2 * Math.PI,
        max: 2 * Math.PI,
      },
    },
  },
  {
    name: "A staircase drawn into a sphere",
    detail: "Inversion pulls every distant turn toward the center",
    config: {
      ...base,
      format: "parametric",
      construction: "inversion",
      inversion: { center: { x: 0, y: 0, z: 0 }, radius: 2, input: "base" },
      lines: 48,
      curve: {
        x: "2*cos(t)",
        y: "2*sin(t)",
        z: "a*t/3",
        a: 1,
        min: -6 * Math.PI,
        max: 6 * Math.PI,
      },
    },
  },
  {
    name: "A trefoil turned inside out",
    detail: "Inside and outside trade places across one sphere",
    view: { ...initialView, zoom: 1.18, panX: 0.09, panY: 0.2 },
    flight: revealInPlace,
    config: {
      ...base,
      construction: "inversion",
      inversion: { center: { x: 0, y: 0, z: 0 }, radius: 2.4, input: "base" },
      lines: 48,
    },
  },
  {
    name: "Inverted perpendiculars",
    detail: "A knot's tangent feet, inverted in a sphere",
    config: {
      ...base,
      construction: "inversion",
      pole: { x: 0, y: 0, z: 2 },
      inversion: {
        center: { x: 0, y: 0, z: 0 },
        radius: 2,
        input: "tangent-foot",
      },
      lines: 48,
    },
  },
  {
    name: "A harmonic trefoil",
    detail: "Two circles turning opposite ways, lifted by a wave",
    config: {
      ...base,
      format: "harmonic",
      length: 0.8,
      lines: 36,
    },
  },
  {
    name: "Tilted ellipses · 1 : 3 : −5",
    detail: "Three generating ellipses in three different planes",
    config: {
      ...base,
      format: "harmonic",
      length: 0.6,
      lines: 30,
      harmonic: {
        center: { x: 0, y: 0, z: 0 },
        terms: [
          {
            frequency: 1,
            cosine: { x: 2, y: 0, z: 0 },
            sine: { x: 0, y: 1.6, z: 0.8 },
          },
          {
            frequency: 3,
            cosine: { x: 0, y: 0.4, z: 0 },
            sine: { x: 0, y: 0, z: 0.4 },
          },
          {
            frequency: -5,
            cosine: { x: 0.1, y: 0, z: 0 },
            sine: { x: 0, y: 0.1, z: 0 },
          },
        ],
        min: 0,
        max: 2 * Math.PI,
      },
    },
  },
  {
    name: "An orbit that never closes",
    detail: "Frequencies 1 and φ: an open arc, not forced shut",
    config: {
      ...base,
      format: "harmonic",
      length: 0.35,
      lines: 48,
      harmonic: {
        center: { x: 0, y: 0, z: 0 },
        terms: [
          {
            frequency: 1,
            cosine: { x: 2, y: 0, z: 0 },
            sine: { x: 0, y: 2, z: 0 },
          },
          {
            frequency: (1 + Math.sqrt(5)) / 2,
            cosine: { x: 0, y: 0, z: 0.8 },
            sine: { x: 0.5, y: 0, z: 0 },
          },
        ],
        min: 0,
        max: 6 * Math.PI,
      },
    },
  },
  {
    name: "A band around the trefoil",
    detail: "A transported frame, its return angle spread along the knot",
    config: {
      ...base,
      construction: "framed",
      lines: 72,
      frame: {
        ...base.frame,
        twist: 2,
        width: 0.35,
        offset: 0.7,
        strands: 2,
        closure: "distribute",
      },
    },
  },
  {
    name: "Strands braided on a helix",
    detail: "Three offset threads turning five times around a staircase",
    view: { ...initialView, zoom: 1.25, panX: 0.19, panY: -0.09 },
    flight: revealInPlace,
    config: {
      ...base,
      format: "parametric",
      construction: "framed",
      lines: 48,
      frame: {
        ...base.frame,
        reference: { x: -1, y: 0, z: 0 },
        twist: 5,
        width: 0.12,
        offset: 0.55,
        strands: 3,
      },
      curve: {
        x: "2*cos(t)",
        y: "2*sin(t)",
        z: "a*t/3",
        a: 1,
        min: -3 * Math.PI,
        max: 3 * Math.PI,
      },
    },
  },
  {
    name: "The seam of a carried frame",
    detail: "Carried once around a (3, 4) knot, the frame returns turned",
    config: {
      ...base,
      construction: "framed",
      p: 3,
      q: 4,
      tube: 1.1,
      lines: 48,
      frame: { ...base.frame, width: 0.3, strands: 0 },
    },
  },
  {
    name: "A harmonic loom",
    detail:
      "Two rippling rings, joined across a phase shift by straight threads",
    config: {
      ...base,
      format: "harmonic",
      construction: "ruled",
      lines: 120,
      harmonic: {
        center: { x: 0, y: 0, z: -0.9 },
        terms: [
          {
            frequency: 1,
            cosine: { x: 2, y: 0, z: 0 },
            sine: { x: 0, y: 2, z: 0 },
          },
          {
            frequency: 5,
            cosine: { x: 0, y: 0, z: 0.25 },
            sine: { x: 0, y: 0, z: 0 },
          },
        ],
        min: 0,
        max: 2 * Math.PI,
      },
      ruled: {
        partner: "thread",
        thread: { x: "2*cos(t)", y: "2*sin(t)", z: "0.9+0.25*sin(4*t)" },
        rate: 1,
        shift: 2.4,
      },
    },
  },
  {
    name: "Chords across the trefoil",
    detail: "Each point joined to the point a third of the knot ahead",
    config: {
      ...base,
      construction: "ruled",
      lines: 120,
      ruled: { ...base.ruled, shift: (2 * Math.PI) / 3 },
    },
  },
  {
    name: "Chords of a rising helix",
    detail: "Half-turn chords through the axis, stopping where the helix ends",
    view: { ...initialView, zoom: 1.29, panX: 0.15, panY: -0.06 },
    flight: revealInPlace,
    config: {
      ...base,
      format: "parametric",
      construction: "ruled",
      lines: 96,
      ruled: { ...base.ruled, shift: Math.PI },
      curve: {
        x: "2*cos(t)",
        y: "2*sin(t)",
        z: "a*t/3",
        a: 1,
        min: -3 * Math.PI,
        max: 3 * Math.PI,
      },
    },
  },
  {
    name: "A tube around the trefoil",
    detail:
      "Circles of one radius around the knot, their meridians returning turned",
    config: {
      ...base,
      construction: "canal",
      lines: 48,
      canal: { radius: 0.32, profile: "1", meridians: 4 },
    },
  },
  {
    name: "A necklace of spheres",
    detail:
      "A swelling radius on a helix, each sphere touching along a tilted circle",
    view: { ...initialView, zoom: 1.2, panX: 0.11, panY: 0.09 },
    flight: revealInPlace,
    config: {
      ...base,
      format: "parametric",
      construction: "canal",
      lines: 60,
      canal: { radius: 0.5, profile: "1+0.45*sin(4*t)", meridians: 0 },
      frame: { ...base.frame, reference: { x: -1, y: 0, z: 0 } },
      curve: {
        x: "2*cos(t)",
        y: "2*sin(t)",
        z: "a*t/3",
        a: 1,
        min: -3 * Math.PI,
        max: 3 * Math.PI,
      },
    },
  },
  {
    name: "Beads that lose their envelope",
    detail:
      "Where the radius grows faster than the center moves, the spheres have no envelope",
    config: {
      ...base,
      format: "parametric",
      construction: "canal",
      lines: 72,
      canal: { radius: 0.7, profile: "1+0.8*sin(2*t)", meridians: 0 },
      frame: { ...base.frame, reference: { x: 0, y: 0, z: 1 } },
      curve: {
        x: "t",
        y: "0",
        z: "0",
        a: 1,
        min: -2 * Math.PI,
        max: 2 * Math.PI,
      },
    },
  },
  {
    name: "A rising vortex",
    detail:
      "Four seeds on a ring climb one field as helices, one with its tangent ribbon",
    config: {
      ...base,
      format: "field",
      construction: "developable",
      allPaths: false,
      length: 0.7,
      lines: 72,
    },
  },
  {
    name: "Lorenz's two wings",
    detail:
      "Two seeds a thousandth apart, folded around two unstable equilibria",
    config: {
      ...base,
      format: "field",
      construction: "none",
      allPaths: true,
      samples: 2400,
      lines: 60,
      field: {
        // σ = 10, ρ = a = 28, β = 8/3.
        x: "10*(y-x)",
        y: "x*(a-z)-y",
        z: "x*y-8/3*z",
        seeds: [
          { x: 1, y: 1, z: 20 },
          { x: 1.001, y: 1, z: 20 },
        ],
        escape: 200,
        min: 0,
        max: 30,
        a: 28,
      },
    },
  },
  {
    name: "A ribbon along Rössler's band",
    detail: "One trajectory spiraling out and folding back, carried by a band",
    config: {
      ...base,
      format: "field",
      construction: "framed",
      allPaths: false,
      samples: 2400,
      lines: 120,
      frame: {
        ...base.frame,
        reference: { x: 0, y: 0, z: 1 },
        offset: 0,
        width: 0.35,
        strands: 0,
      },
      field: {
        // a = 0.2, b = 0.2, c = 5.7.
        x: "-y-z",
        y: "x+a*y",
        z: "0.2+z*(x-5.7)",
        seeds: [{ x: 1, y: 1, z: 0 }],
        escape: 100,
        min: 0,
        max: 60,
        a: 0.2,
      },
    },
  },
  {
    name: "Four pursuers on a tetrahedron",
    detail:
      "Each spirals down a paraboloid, a quarter turn and a reflection from the next",
    config: {
      ...base,
      format: "pursuit",
      construction: "none",
      allPaths: true,
      samples: 1200,
      lines: 16,
    },
  },
  {
    name: "A chase untangling a trefoil",
    detail: "Nine equal pursuers start around a knot and close in on a point",
    // The chase lies well inside its bounding sphere from this direction.
    // Keep room for all nine starts on the phone's narrower drawing, too.
    view: { ...initialView, zoom: 1.55 },
    flight: revealInPlace,
    config: {
      ...base,
      format: "pursuit",
      construction: "none",
      allPaths: true,
      samples: 1600,
      lines: 16,
      pursuit: {
        // Nine points along the (2, 3) torus knot, in order, rounded.
        pursuers: [
          { x: 3, y: 0, z: 0, speed: 1 },
          { x: 0.26, y: 1.477, z: 0.866, speed: 1 },
          { x: -1.41, y: 0.513, z: -0.866, speed: 1 },
          { x: -1.5, y: -2.598, z: 0, speed: 1 },
          { x: 1.149, y: -0.964, z: 0.866, speed: 1 },
          { x: 1.149, y: 0.964, z: -0.866, speed: 1 },
          { x: -1.5, y: 2.598, z: 0, speed: 1 },
          { x: -1.41, y: -0.513, z: 0.866, speed: 1 },
          { x: 0.26, y: -1.477, z: -0.866, speed: 1 },
        ],
        capture: 0.005,
        min: 0,
        max: 4,
      },
    },
  },
  {
    name: "A crown of six with a tangent ribbon",
    detail:
      "Six pursuers on a zigzag crown; each tangent points at the one being chased",
    config: {
      ...base,
      format: "pursuit",
      construction: "developable",
      allPaths: false,
      length: 0.25,
      samples: 1200,
      lines: 24,
      pursuit: {
        // A regular hexagon's corners, alternately raised and lowered.
        pursuers: [
          { x: 1, y: 0, z: 0.6, speed: 1 },
          { x: 0.5, y: 0.866, z: -0.6, speed: 1 },
          { x: -0.5, y: 0.866, z: 0.6, speed: 1 },
          { x: -1, y: 0, z: -0.6, speed: 1 },
          { x: -0.5, y: -0.866, z: 0.6, speed: 1 },
          { x: 0.5, y: -0.866, z: -0.6, speed: 1 },
        ],
        capture: 0.005,
        min: 0,
        max: 2.2,
      },
    },
  },
  {
    name: "A torus revealing its centers",
    detail:
      "Inward normals cross the core circle and meet the axis: both focal sheets collapse",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        uSamples: 216,
        // The outer band, so the core circle shows through the gap.
        vMin: -Math.PI / 3,
        vMax: Math.PI / 3,
        vSamples: 24,
        curves: 13,
        reach: -2.8,
      },
    },
  },
  {
    name: "A sphere collapsing to one focus",
    detail: "Every normal runs to the center, both focal sheets with them",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        a: 1.2,
        b: 1.2,
        c: 1.2,
        // Open toward the default view.
        uMin: (4 * Math.PI) / 5,
        uMax: (23 * Math.PI) / 10,
        vMin: -Math.PI / 2,
        vMax: Math.PI / 2,
        uSamples: 216,
        vSamples: 36,
        curves: 10,
        offset: -0.5,
        reach: -1.2,
      },
    },
  },
  {
    name: "The focal sheets of an ellipsoid",
    detail: "Two sheets of centers, folded along cuspidal edges",
    view: { ...initialView, zoom: 1.33, panX: 0, panY: -0.02 },
    flight: revealInPlace,
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        a: 1.5,
        b: 1,
        c: 0.7,
        // The far half, open toward the default view.
        uMin: (11 * Math.PI) / 10,
        uMax: (21 * Math.PI) / 10,
        vMin: -Math.PI / 2,
        vMax: Math.PI / 2,
        uSamples: 150,
        vSamples: 96,
        curves: 12,
        reach: 0,
      },
    },
  },
  {
    name: "An elliptic cylinder and its evolute",
    detail:
      "The centers of curvature sweep the ellipse's evolute along the axis",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "cylinder",
        a: 1.4,
        b: 0.8,
        c: 0,
        uMin: (4 * Math.PI) / 5,
        uMax: (23 * Math.PI) / 10,
        vMin: -1,
        vMax: 1,
        uSamples: 216,
        vSamples: 16,
        curves: 13,
        reach: 0,
      },
    },
  },
  {
    name: "A paraboloid gathering light",
    detail:
      "Light along the axis reflects through one focus: both caustics collapse to it",
    view: { ...initialView, zoom: 1.95, panX: -0.5, panY: 1.23 },
    flight: revealInPlace,
    config: {
      ...base,
      format: "rays",
      surface: {
        ...base.surface,
        kind: "paraboloid",
        a: 0.5,
        b: 0.5,
        c: 0,
        uMin: -1.6,
        uMax: 1.6,
        vMin: -1.6,
        vMax: 1.6,
        uSamples: 150,
        vSamples: 48,
        curves: 9,
      },
      rays: { ...base.rays, length: 2.4 },
    },
  },
  {
    name: "A tilted beam folding into coma",
    detail:
      "Off the axis the focus spreads into two cusped caustic sheets; each ray stops at the first it touches",
    config: {
      ...base,
      format: "rays",
      surface: {
        ...base.surface,
        kind: "paraboloid",
        a: 0.5,
        b: 0.5,
        c: 0,
        uMin: -1.6,
        uMax: 1.6,
        vMin: -1.6,
        vMax: 1.6,
        uSamples: 150,
        vSamples: 96,
        curves: 9,
      },
      rays: {
        ...base.rays,
        azimuth: 0,
        elevation: -70,
        length: 2.4,
        stop: true,
      },
    },
  },
  {
    name: "A spherical bowl's cusped caustic",
    detail:
      "A sphere folds parallel light into a nephroid sheet and a line on its axis",
    view: { ...initialView, zoom: 1.85, panX: -0.37, panY: 0.05 },
    flight: revealInPlace,
    config: {
      ...base,
      format: "rays",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        a: 1.5,
        b: 1.5,
        c: 1.5,
        reverse: true,
        // The far quarter of a sphere, below 70° from its lowest point, so
        // the caustic's cusped profile shows at the cut.
        uMin: Math.PI,
        uMax: 2 * Math.PI,
        vMin: -Math.PI / 2,
        vMax: -Math.PI / 9,
        uSamples: 150,
        vSamples: 48,
        curves: 12,
      },
      rays: { ...base.rays, length: 1.4 },
    },
  },
  {
    name: "An ellipsoid refocusing its lamp",
    detail: "Light from one focus of a spheroid meets again at the other",
    view: { ...initialView, zoom: 1.65, panX: 0, panY: -0.23 },
    flight: revealInPlace,
    config: {
      ...base,
      format: "rays",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        a: 1.25,
        b: 0.75,
        c: 0.75,
        reverse: true,
        // The far half, open toward the default view.
        uMin: Math.PI,
        uMax: 2 * Math.PI,
        vMin: -Math.PI / 2,
        vMax: Math.PI / 2,
        uSamples: 150,
        vSamples: 48,
        curves: 9,
      },
      rays: {
        ...base.rays,
        light: "point",
        source: { x: -1, y: 0, z: 0 },
        length: 0.8,
      },
    },
  },
  {
    name: "A cup's nephroid",
    detail: "Slanting light inside a cylinder folds along a sheet of nephroids",
    view: { ...initialView, zoom: 1.7, panX: -0.07, panY: -0.42 },
    flight: revealInPlace,
    config: {
      ...base,
      format: "rays",
      surface: {
        ...base.surface,
        kind: "cylinder",
        a: 1.5,
        b: 1.5,
        c: 0,
        reverse: true,
        uMin: Math.PI,
        uMax: 2 * Math.PI,
        vMin: -0.5,
        vMax: 0.5,
        uSamples: 216,
        vSamples: 12,
        curves: 13,
      },
      rays: { ...base.rays, azimuth: -90, elevation: -25, length: 1.5 },
    },
  },
  {
    name: "A glass ellipsoid focusing a beam",
    detail:
      "An ellipsoid of eccentricity 1/n refracts a parallel beam exactly through its far focus",
    config: {
      ...base,
      format: "rays",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        // Semi-axes c√(1 − 1/n²) across and c along the axis, n = 1.5: the
        // far focus is c/n below the center.
        a: 1.5 * Math.sqrt(5 / 9),
        b: 1.5 * Math.sqrt(5 / 9),
        c: 1.5,
        // The far half of the upper cap, open toward the default view.
        uMin: Math.PI,
        uMax: 2 * Math.PI,
        vMin: 0.1,
        vMax: Math.PI / 2,
        uSamples: 216,
        vSamples: 36,
        curves: 9,
      },
      rays: { ...base.rays, interaction: "refract", length: 2.9 },
    },
  },
  {
    name: "A glass dome's ring of light",
    detail:
      "A spherical cap focuses its rim short of its center; a plane across the caustic catches a bright ring",
    config: {
      ...base,
      format: "rays",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        a: 1.5,
        b: 1.5,
        c: 1.5,
        // A cap 55° about the pole.
        uMin: 0,
        uMax: 2 * Math.PI,
        vMin: 0.6,
        vMax: Math.PI / 2,
        uSamples: 150,
        vSamples: 60,
        curves: 9,
      },
      rays: {
        ...base.rays,
        interaction: "refract",
        length: 3.2,
        // Between the rim's focus and the paraxial focus, 3 below the
        // pole: the tangential caustic crosses it in a ring.
        receiver: { plane: "z", at: -1.9, c1: 0, c2: 0, size: 0.5, bins: 100 },
      },
    },
  },
  {
    name: "A lamp in water over air",
    detail:
      "Only a cone of the lamp's light escapes the water; the rest is totally reflected, and what escapes seems to leave a smeared virtual lamp",
    view: { ...initialView, zoom: 1.25, panX: -0.17, panY: 0.29 },
    flight: revealInPlace,
    config: {
      ...base,
      format: "rays",
      surface: {
        ...base.surface,
        // The plane z = 0, water (n₁ = 1.33) above, where its normal points,
        // and air (n₂ = 1) beneath.
        kind: "paraboloid",
        a: 0,
        b: 0,
        c: 0,
        uMin: -1.8,
        uMax: 1.8,
        vMin: -1.8,
        vMax: 1.8,
        uSamples: 150,
        vSamples: 96,
        curves: 9,
      },
      rays: {
        ...base.rays,
        interaction: "refract",
        n1: 1.33,
        n2: 1,
        light: "point",
        source: { x: 0, y: 0, z: 1 },
        length: 1.2,
      },
    },
  },
  {
    name: "A cup's nephroid on its floor",
    detail:
      "The light a cup's wall reflects gathers on the floor in a bright cusped curve",
    view: { ...initialView, zoom: 1.55, panX: -0.02, panY: -0.64 },
    flight: revealInPlace,
    config: {
      ...base,
      format: "rays",
      surface: {
        ...base.surface,
        kind: "cylinder",
        a: 1.5,
        b: 1.5,
        c: 0,
        reverse: true,
        uMin: Math.PI,
        uMax: 2 * Math.PI,
        vMin: -0.5,
        vMax: 0.5,
        uSamples: 216,
        vSamples: 12,
        curves: 13,
      },
      rays: {
        ...base.rays,
        azimuth: -90,
        elevation: -25,
        length: 1.5,
        receiver: { plane: "z", at: -0.5, c1: 0, c2: 0, size: 3.2, bins: 160 },
      },
    },
  },
  {
    name: "A sphere and its latitudes",
    detail:
      "The level set x² + y² + z² = 1, meshed on a grid, cut by seven parallel planes in circles of latitude",
    config: {
      ...base,
      format: "implicit",
      implicit: {
        ...base.implicit,
        sections: {
          normal: { x: 0, y: 0, z: 1 },
          from: -0.9,
          to: 0.9,
          count: 7,
        },
      },
    },
  },
  {
    name: "The spiric sections of Perseus",
    detail:
      "Planes parallel to a torus's axis cut it in two circles, two ovals, a lemniscate of Bernoulli, a peanut and an oval",
    config: {
      ...base,
      format: "implicit",
      // A torus of radii R = a = 1 and r = 0.5 (c = r²). The plane x = d
      // touches its inner equator at d = R − r, where, since R = 2r, the
      // section is Bernoulli's lemniscate; it misses the torus past 1.5.
      implicit: {
        f: "(sqrt(x^2 + y^2) - a)^2 + z^2",
        a: 1,
        level: 0.25,
        box: {
          xMin: -1.6,
          xMax: 1.6,
          yMin: -1.6,
          yMax: 1.6,
          zMin: -0.6,
          zMax: 0.6,
        },
        cells: 64,
        refine: 0,
        sections: {
          normal: { x: 1, y: 0, z: 0 },
          from: 0,
          to: 1.25,
          count: 6,
        },
      },
    },
  },
  {
    name: "Villarceau circles",
    detail:
      "A plane tangent to a torus at two points cuts it in two circles, each as wide as the torus's core",
    config: {
      ...base,
      format: "implicit",
      // The bitangent plane through the center, tilted by asin(r/R) = 30°:
      // two circles of radius R = 1 about (0, ±r, 0).
      implicit: {
        f: "(sqrt(x^2 + y^2) - a)^2 + z^2",
        a: 1,
        level: 0.25,
        box: {
          xMin: -1.6,
          xMax: 1.6,
          yMin: -1.6,
          yMax: 1.6,
          zMin: -0.6,
          zMax: 0.6,
        },
        cells: 64,
        refine: 0,
        sections: {
          normal: { x: -0.5, y: 0, z: Math.sqrt(3) / 2 },
          from: 0,
          to: 0,
          count: 1,
        },
      },
    },
  },
  {
    name: "Two drops meeting",
    scan: { axis: "a", from: 0.8, to: 1.2 },
    detail:
      "Points whose distances to two foci multiply to a constant: two drops that join through a saddle as the constant grows",
    config: {
      ...base,
      format: "implicit",
      // Foci at (±a, 0, 0); the drops touch at the origin when c = a⁴, and
      // the plane z = 0 cuts them in Cassini ovals.
      implicit: {
        f: "((x - a)^2 + y^2 + z^2) * ((x + a)^2 + y^2 + z^2)",
        a: 1,
        level: 0.9,
        // Wide enough for the joined drop up to c = 1.4, which reaches
        // |x| ≈ 1.48 and |y|, |z| ≈ 0.59.
        box: {
          xMin: -1.6,
          xMax: 1.6,
          yMin: -0.8,
          yMax: 0.8,
          zMin: -0.8,
          zMax: 0.8,
        },
        cells: 64,
        refine: 0,
        sections: {
          normal: { x: 0, y: 0, z: 1 },
          from: 0,
          to: 0.4,
          count: 3,
        },
      },
    },
  },
  {
    name: "A double torus",
    scan: { axis: "level", from: 0.005, to: 0.1 },
    detail:
      "A thickened figure eight: a closed surface of genus two, cut through its middle to show both holes",
    config: {
      ...base,
      format: "implicit",
      // Points within √c of the lemniscate (x² + y²)² = x² − y², in the
      // sense of G² + z² = c.
      implicit: {
        f: "((x^2 + y^2)^2 - x^2 + y^2)^2 + z^2",
        a: 1,
        level: 0.02,
        box: {
          xMin: -1.3,
          xMax: 1.3,
          yMin: -0.7,
          yMax: 0.7,
          // The surface reaches |z| = sqrt(0.02). Keep the reveal
          // close to it rather than spending half its time in empty space.
          zMin: -0.15,
          zMax: 0.15,
        },
        cells: 96,
        refine: 0,
        sections: {
          normal: { x: 0, y: 0, z: 1 },
          from: 0,
          to: 0,
          count: 1,
        },
      },
    },
    // Filled on a 128-cell grid, flat on the bed without a base.
    surfacePhysical: printed({
      treatment: "solid",
      size: 100,
      tolerance: 0.15,
      cells: 128,
    }),
  },
  {
    name: "The tanglecube",
    scan: { axis: "level", from: -18, to: 4 },
    detail:
      "x⁴ − 5x² + y⁴ − 5y² + z⁴ − 5z² = −11.8: a closed cage of genus five, cut by planes across its diagonal",
    config: {
      ...base,
      format: "implicit",
      // Each term has minimum −6.25; the eight drops around the minima join
      // along the cube's twelve edges once c passes −12.5, so genus 12 − 8 + 1.
      implicit: {
        f: "x^4 - 5*x^2 + y^4 - 5*y^2 + z^4 - 5*z^2",
        a: 1,
        level: -11.8,
        box: {
          xMin: -2.6,
          xMax: 2.6,
          yMin: -2.6,
          yMax: 2.6,
          zMin: -2.6,
          zMax: 2.6,
        },
        cells: 48,
        refine: 0,
        sections: {
          normal: { x: 1, y: 1, z: 1 },
          from: -2,
          to: 2,
          count: 5,
        },
      },
    },
    // Filled on a 64-cell grid, on a disk under each of its four lowest
    // lobes.
    surfacePhysical: printed({
      treatment: "solid",
      size: 80,
      tolerance: 0.15,
      cells: 64,
      base: onBed("disk"),
    }),
  },
  {
    name: "A gyroid, cut open",
    scan: { axis: "level", from: -1.5, to: 1.5 },
    detail:
      "sin x cos y + sin y cos z + sin z cos x = 0 over one period: a surface that divides space into two intertwined labyrinths, cut open by its box and by a diagonal plane",
    config: {
      ...base,
      format: "implicit",
      implicit: {
        f: "sin(x)*cos(y) + sin(y)*cos(z) + sin(z)*cos(x)",
        a: 1,
        level: 0,
        box: {
          xMin: -Math.PI,
          xMax: Math.PI,
          yMin: -Math.PI,
          yMax: Math.PI,
          zMin: -Math.PI,
          zMax: Math.PI,
        },
        cells: 48,
        refine: 0,
        sections: {
          normal: { x: 1, y: 1, z: 1 },
          from: 0,
          to: 0,
          count: 1,
        },
      },
    },
  },
  {
    name: "A thread between two drops",
    detail:
      "Just past c = 1 the Cassini drops join by a waist thinner than a cell: the grid alone sees two drops, and refinement finds the thread",
    config: {
      ...base,
      format: "implicit",
      // The waist has radius √(√c − 1) ≈ 0.07, and no point of the 20-cell
      // grid, whose box is set off the axes, lies inside it. The section at
      // x = 0 finds it on its own finer grid.
      implicit: {
        f: "((x - a)^2 + y^2 + z^2) * ((x + a)^2 + y^2 + z^2)",
        a: 1,
        level: 1.01,
        box: {
          xMin: -1.75,
          xMax: 1.85,
          yMin: -1.18,
          yMax: 1.22,
          // The drops reach |z| = sqrt(1.01)/2. Keep the box
          // off the axes so the grid still misses the thin waist.
          zMin: -0.59,
          zMax: 0.59,
        },
        cells: 20,
        refine: 3,
        sections: {
          normal: { x: 1, y: 0, z: 0 },
          from: -0.6,
          to: 0.6,
          count: 3,
        },
      },
    },
  },
  {
    name: "An ellipsoid hiding its centers",
    detail:
      "The whole focal surface lies inside the shell; a cut plane opens the shell to show it",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        // a² < 2c²: every center of curvature lies inside the ellipsoid,
        // within 0.61 of its quadratic form at the 150 × 96 grid. The whole
        // shell is drawn; the cut, not the domain, opens it.
        a: 1.2,
        b: 1,
        c: 0.9,
        uMin: 0,
        uMax: 2 * Math.PI,
        vMin: -Math.PI / 2,
        vMax: Math.PI / 2,
        uSamples: 150,
        vSamples: 96,
        curves: 12,
        reach: 0,
      },
    },
    // Through the center, slanting across the default view, so the section
    // shows as an ellipse: the shell's near right half is cut away, its
    // parameter curves left standing, and the focal sheets are whole.
    cut: {
      enabled: true,
      normal: { x: 0.66, y: 0.39, z: 0.64 },
      offset: 0,
      cuts: "surface",
      edge: true,
    },
  },
  {
    name: "A lamp sealed in an ellipsoid",
    detail:
      "The whole spheroidal mirror, cut open: every ray from one focus meets again at the other",
    view: { ...initialView, zoom: 1.6, panX: 0, panY: 0 },
    flight: revealInPlace,
    config: {
      ...base,
      format: "rays",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        // Foci at x = ±√(a² − b²) = ±1.
        a: 1.25,
        b: 0.75,
        c: 0.75,
        reverse: true,
        uMin: 0,
        uMax: 2 * Math.PI,
        vMin: -Math.PI / 2,
        vMax: Math.PI / 2,
        uSamples: 216,
        vSamples: 48,
        curves: 9,
      },
      rays: {
        ...base.rays,
        light: "point",
        source: { x: -1, y: 0, z: 0 },
        length: 0.8,
      },
    },
    // Lengthwise through both foci, slanting toward the default view.
    cut: {
      enabled: true,
      normal: { x: 0.3, y: 0.5, z: 1 },
      offset: 0,
      cuts: "surface",
      edge: true,
    },
  },
  {
    name: "A Klein bottle passing through itself",
    detail:
      "Seen through, the neck turns back, pierces its own wall and opens into the body; drawn opaque, only the outside shows",
    config: {
      ...base,
      format: "implicit",
      implicit: {
        // The usual immersion of the Klein bottle (Stewart 1991, as given
        // by MathWorld), with x and y exchanged so that the default view
        // looks along the neck. It meets itself along a curve, where ∇F
        // vanishes.
        f: "(x^2 + y^2 + z^2 + 2*x - 1)*((x^2 + y^2 + z^2 - 2*x - 1)^2 - 8*z^2) + 16*y*z*(x^2 + y^2 + z^2 - 2*x - 1)",
        a: 1,
        level: 0,
        // The surface spans x ∈ [−2.45, 3.05], y ∈ [−2.9, 2.9] and
        // z ∈ [−3.7, 3.7], so the box does not cut it.
        box: {
          xMin: -2.7,
          xMax: 3.3,
          yMin: -3.1,
          yMax: 3.1,
          zMin: -3.9,
          zMax: 3.9,
        },
        // One refinement level closes the slits along the self-intersection
        // as well as finer cells would, at about a third of their time.
        cells: 48,
        refine: 1,
        // Across the bottle's axis: where the neck is inside the body, a
        // plane meets both, one curve within the other.
        sections: {
          normal: { x: 1, y: 0, z: 0 },
          from: -2.1,
          to: 2.7,
          count: 9,
        },
      },
    },
    sight: {
      sheets: "through",
      opacity: 0.3,
      hidden: "dashed",
      weight: "regular",
    },
  },
  {
    name: "Viviani's curve, from every side",
    detail:
      "One curve on a sphere: end-on a circle, side-on a figure-eight, from above a parabola traced twice; then around the point where it crosses itself",
    config: {
      ...base,
      format: "parametric",
      construction: "canal",
      lines: 48,
      canal: { radius: 0.12, profile: "1", meridians: 0 },
      // Viviani's curve (1692): where the sphere x² + y² + z² = 4a² meets
      // the cylinder (x − a)² + y² = a², which touches it inside at
      // (2a, 0, 0). There the curve crosses itself at right angles. Seen
      // along z it is the cylinder's circle; along x, the figure-eight
      // (a lemniscate of Gerono) y² = z²(1 − (z / 2a)²); along y, the
      // parabola x = 2a − z² / 2a, traced there and back.
      curve: {
        x: "a*(1+cos(t))",
        y: "a*sin(t)",
        z: "2*a*sin(t/2)",
        a: 1.5,
        min: -2 * Math.PI,
        max: 2 * Math.PI,
      },
    },
    // The camera's turntable axis is y, so the circle and the figure-eight
    // are seen exactly, level; the parabola needs a view straight down,
    // which the camera stops 4° short of. The crossing at (3, 0, 0) lies on
    // the plane through the study's center (1.5, 0, 0) facing a camera at
    // yaw 0, so panned to the middle there, the camera turns about it.
    flight: {
      duration: 30,
      path: {
        style: "smooth",
        keys: [
          {
            name: "Oblique",
            yaw: 0.6,
            pitch: 0.45,
            zoom: 1.1,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "End-on: a circle",
            yaw: 0,
            pitch: 0,
            zoom: 1.6,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "Side-on: a figure-eight",
            yaw: Math.PI / 2,
            pitch: 0,
            zoom: 1.3,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "Nearly above: a parabola, twice",
            yaw: Math.PI / 2,
            pitch: 1.5,
            zoom: 1.3,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "The crossing",
            yaw: 0,
            pitch: 0.35,
            zoom: 3,
            panX: -1.5,
            panY: 0,
            turns: 0,
          },
          {
            name: "Around the crossing",
            yaw: 0,
            pitch: 0.35,
            zoom: 3,
            panX: -1.5,
            panY: 0,
            turns: 1,
          },
          {
            name: "Oblique again",
            yaw: 0.6,
            pitch: 0.45,
            zoom: 1.1,
            panX: 0,
            panY: 0,
            turns: 0,
          },
        ],
      },
    },
  },
  // Constructions built on a derived curve. A curve through its own pole
  // has a tangent-foot curve with a cusp there (the foot of a perpendicular
  // onto a tangent through the pole is the pole itself, and it stops): on
  // this saddle loop (a closed harmonic curve, so its ends meet at the
  // pole), a cardioid lifted into space, unwound by a family of strings
  // that stop at the cusp from either side.
  {
    name: "Filaments off a cusp",
    detail:
      "The pole sits on the curve, so its perpendicular feet stop in a cusp",
    config: {
      ...base,
      format: "harmonic",
      construction: "involute",
      input: "tangent-foot",
      pole: { x: -1, y: 0, z: 0 },
      harmonic: {
        center: { x: 0, y: 0, z: 0 },
        terms: [
          {
            frequency: 1,
            cosine: { x: 1, y: 0, z: 0 },
            sine: { x: 0, y: 1, z: 0 },
          },
          {
            frequency: 2,
            cosine: { x: 0, y: 0, z: 0 },
            sine: { x: 0, y: 0, z: 0.35 },
          },
        ],
        min: -Math.PI,
        max: Math.PI,
      },
      involute: {
        anchor: 0,
        offset: 0,
        family: { enabled: true, from: -4, to: 4, count: 9 },
      },
      samples: 1200,
      lines: 48,
    },
  },
  // The helix's tangent-foot curve from a point on its axis: the feet lean
  // outward as the tangent climbs, H = r − (b²t/w²)W, so a tube around them
  // flares like a horn while the helix itself stays inside.
  {
    name: "A horn of perpendicular feet",
    detail:
      "A tube around the helix's tangent-foot curve, flaring as it climbs",
    config: {
      ...base,
      format: "parametric",
      construction: "canal",
      input: "tangent-foot",
      pole: { x: 0, y: 0, z: 0 },
      curve: {
        x: "2*cos(t)",
        y: "2*sin(t)",
        z: "t/2",
        min: -4 * Math.PI,
        max: 4 * Math.PI,
        a: 1,
      },
      canal: { radius: 0.22, profile: "1", meridians: 4 },
      samples: 1200,
      lines: 64,
    },
  },
  // Reflect the knot's center in every tangent line of the cinquefoil, then
  // string chords one radian ahead along that reflected curve.
  {
    name: "Chords across a knot's reflection",
    detail: "Chords strung along the cinquefoil's orthotomic from its center",
    config: {
      ...base,
      construction: "ruled",
      input: "orthotomic",
      q: 5,
      pole: { x: 0, y: 0, z: 0 },
    },
  },
  // Constructions built on an involute. A string unwound from the helix
  // (cos t, t, sin t) runs back along each tangent and drops exactly as far
  // as it is long times the climb per unit length, so every string from
  // t₀ = 0 with c = 0 ends on the floor y = 0: the helix's involute is a
  // circle's involute lying flat, threaded here with a thin tube.
  {
    name: "Where a helix's tangents land",
    detail: "Every string unwound from the helix ends on one flat spiral",
    view: { ...initialView, zoom: 1.59, panX: -0.39, panY: 1.84 },
    flight: revealInPlace,
    config: {
      ...base,
      format: "parametric",
      construction: "canal",
      input: "involute",
      unwinding: { anchor: 0, offset: 0 },
      curve: {
        x: "cos(t)",
        y: "t",
        z: "sin(t)",
        min: 0,
        max: 2 * Math.PI,
        a: 1,
      },
      canal: { radius: 0.06, profile: "1", meridians: 4 },
      samples: 1200,
      lines: 48,
    },
  },
  // The whole trefoil unwound from t₀ = 0: the string grows to the knot's
  // full length, so its involute spirals out around the knot, and the tube
  // follows it.
  {
    name: "A trefoil's string, unwound",
    detail: "A tube around the involute of the whole knot, spiraling outward",
    view: { ...initialView, zoom: 1.33, panX: 1.83, panY: -8.17 },
    flight: revealInPlace,
    config: {
      ...base,
      construction: "canal",
      input: "involute",
      unwinding: { anchor: 0, offset: 0 },
      canal: { radius: 0.3, profile: "1", meridians: 4 },
      samples: 1200,
      lines: 48,
    },
  },
  // Viviani's curve, where a cylinder meets a sphere, unwound both ways from
  // t₀ = 2π. An involute's tangent is the base's principal normal, so the
  // tangent developable built on it is ruled along Viviani's normals, with
  // a cusp at the anchor where the string vanishes.
  {
    name: "A sheet of Viviani's normals",
    detail: "A developable on an involute, ruled along the curve's normals",
    view: { ...initialView, zoom: 1.66, panX: -0.11, panY: 0.21 },
    flight: revealInPlace,
    config: {
      ...base,
      format: "parametric",
      construction: "developable",
      length: 1,
      input: "involute",
      unwinding: { anchor: 2 * Math.PI, offset: 0 },
      curve: {
        x: "1+cos(t)",
        y: "sin(t)",
        z: "2*sin(t/2)",
        min: 0,
        max: 4 * Math.PI,
        a: 1,
      },
      samples: 1200,
      lines: 48,
    },
  },
  // A helix x = R cos t, y = ht, z = R sin t, with speed v = √(R² + h²),
  // unwound from t₀ = 0. Its tangent rises at the constant slope h/v and
  // the string runs out at the cusp, s = c, so every point of the involute
  // I_c = r + (c − s)T lies at the cusp's height y = hc/v: the involute is
  // level, the involute of the circle below it. As c runs from −πv to πv
  // its plane climbs the helix from end to end. A level camera sees it
  // edge-on, a line, from every side; the camera turns at that level, then
  // rises to look down on the circle's involute. The turntable's axis is y,
  // the helix's axis, so the edge-on views are exact; the view from above
  // stops 4° short of straight down. Every view frames the axis, panned
  // from the study's center (2.51, 0, 2.51), drawn with c = −πv.
  {
    name: "A helix's string, always level",
    detail:
      "As the string lengthens, its involute climbs the helix in a level plane: edge-on a line from every side, from above a circle's involute",
    config: {
      ...base,
      format: "parametric",
      construction: "involute",
      involute: {
        anchor: 0,
        offset: -Math.PI * Math.sqrt(2.81),
        family: { enabled: false, from: -2, to: 2, count: 5 },
      },
      lines: 40,
      samples: 900,
      curve: {
        x: "1.6*cos(t)",
        y: "a*t/2",
        z: "1.6*sin(t)",
        a: 1,
        min: -Math.PI,
        max: Math.PI,
      },
    },
    flight: {
      duration: 24,
      animate: {
        mode: "parameters",
        tracks: [
          { target: "offset", from: "-pi*sqrt(2.81)", to: "pi*sqrt(2.81)" },
        ],
      },
      path: {
        style: "smooth",
        keys: [
          {
            name: "Edge-on: a level line",
            yaw: 0,
            pitch: 0,
            zoom: 1.4,
            panX: 2.51,
            panY: 0,
            turns: 0,
          },
          {
            name: "Still level from another side",
            yaw: 2.2,
            pitch: 0,
            zoom: 1.4,
            panX: 0.55,
            panY: 0,
            turns: 0,
          },
          {
            name: "From above: a circle's involute",
            yaw: 2.2,
            pitch: 1.5,
            zoom: 1,
            panX: 0.55,
            panY: 3.5,
            turns: 0,
          },
          {
            name: "Oblique",
            yaw: 3,
            pitch: 0.5,
            zoom: 1.1,
            panX: -2.13,
            panY: 1.36,
            turns: 0,
          },
        ],
      },
    },
  },
  // A trough: half a circular cylinder of radius R = 1.5 about z, lit
  // straight down. Every section across the axis is a semicircular mirror
  // under parallel light, so the caustic sheet is a nephroid extruded along
  // the trough, and end-on (along z, the level camera at yaw 0) it is
  // exactly the nephroid, its cusp at the paraxial focus R/2 above the
  // lowest line. The cylinder's other focal branch, along its straight
  // rulings, is at infinity. Traced, light reaches the caustic first near
  // the rims, where it reflects soonest, and last at the cusp. The flight
  // falls into the trough with the light, holds end-on while the nephroid
  // closes, and ends looking down onto the cusp line as the last light
  // arrives. Pans
  // frame the cusp line's middle (0, −0.75, 0) from the study's center
  // (0, −0.944, 0).
  {
    name: "Following light into a trough",
    detail:
      "Light falls into a half-cylinder and folds into a nephroid sheet; the camera follows it in and ends beside the cusp as the last rays arrive",
    config: {
      ...base,
      format: "rays",
      surface: {
        ...base.surface,
        kind: "cylinder",
        a: 1.5,
        b: 1.5,
        c: 0,
        reverse: true,
        uMin: Math.PI,
        uMax: 2 * Math.PI,
        vMin: -1.2,
        vMax: 1.2,
        uSamples: 120,
        vSamples: 16,
        curves: 13,
      },
      rays: { ...base.rays, azimuth: -90, elevation: 0, length: 1.5 },
    },
    flight: {
      duration: 24,
      animate: { mode: "trace" },
      path: {
        style: "smooth",
        keys: [
          {
            name: "Over the trough",
            yaw: 0.7,
            pitch: 0.45,
            zoom: 1,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "End-on: light falling",
            yaw: 0,
            pitch: 0,
            zoom: 1.4,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "End-on: the nephroid closing",
            yaw: 0,
            pitch: 0,
            zoom: 1.4,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "Down onto the cusp",
            yaw: 0.5,
            pitch: 0.8,
            zoom: 2.6,
            panX: 0,
            panY: -0.14,
            turns: 0,
          },
        ],
      },
    },
  },
  // The coma of the tilted beam above, ridden. Light 20° off the
  // paraboloid's axis meets it at u = 0.8, v = 0, in the plane of the tilt
  // (sample (72, 48), a crossing of its curves), and reflects through its
  // two caustic points, where the ray touches each caustic sheet. The camera
  // falls with the light, turns over the mirror and passes both points,
  // about 1.08 and 1.25 along. The rays are drawn 2 long, so with the
  // framing radius 4.36 the camera rests about 1.56 along, just past them.
  {
    name: "Riding a ray through coma",
    detail:
      "Fall with one ray of a tilted beam into a paraboloid, turn at the mirror, and pass through both of its caustic points",
    config: {
      ...base,
      format: "rays",
      surface: {
        ...base.surface,
        kind: "paraboloid",
        a: 0.5,
        b: 0.5,
        c: 0,
        uMin: -1.6,
        uMax: 1.6,
        vMin: -1.6,
        vMax: 1.6,
        uSamples: 96,
        vSamples: 96,
        curves: 9,
      },
      rays: { ...base.rays, azimuth: 0, elevation: -70, length: 2 },
    },
    flight: {
      duration: 20,
      animate: { mode: "trace" },
      path: { style: "steady", keys: [] },
      ride: { i: 72, j: 48, follow: 0.1, turn: 0.2 },
    },
  },
  // A harmonic trefoil carrying a small coil of frequency 233. At 240
  // samples a period each sample lands 7/240 of a turn behind the last on
  // the coil, so the even samples alias it into a slow, smooth seven-fold
  // wave that is not there. Refining between samples finds the coil. Twelve
  // vector sums keep the generating vectors from hiding it.
  {
    name: "A coil hidden between samples",
    detail: "A trefoil wound 233 times, unseen by its even samples",
    config: {
      ...base,
      format: "harmonic",
      construction: "none",
      samples: 240,
      lines: 12,
      adaptive: true,
      harmonic: {
        ...base.harmonic,
        terms: [
          ...base.harmonic.terms,
          {
            frequency: 233,
            cosine: { x: 0, y: 0, z: 0.12 },
            sine: { x: 0.12, y: 0, z: 0 },
          },
        ],
      },
    },
  },
  // Five petals that pass 0.2 to 0.29 above the center of inversion,
  // at t = π/10, 3π/10, π/2, 7π/10 and 9π/10. Each near miss at distance δ
  // throws out a loop about R²/δ across, which the even samples cut with a
  // few long chords and refining draws round.
  {
    name: "A rose that misses the center",
    detail: "Five near misses throw out five loops, drawn round",
    config: {
      ...base,
      format: "parametric",
      construction: "inversion",
      samples: 240,
      lines: 30,
      adaptive: true,
      inversion: {
        center: { x: 0, y: 0, z: 0 },
        radius: 0.6,
        input: "base",
      },
      curve: {
        x: "cos(5*t)*cos(t)",
        y: "cos(5*t)*sin(t)",
        z: "a*(1+0.8*sin(t))",
        a: 0.16,
        min: 0,
        max: Math.PI,
      },
    },
  },
  // The trefoil run on by a, c(t + a), carrying spheres of radius
  // R·ρ(t) = 0.26(1 + 0.85 sin 9t), fixed in t: nine swellings travel the
  // knot, changing shape with its speed. The envelope exists everywhere,
  // since |R′| ≤ 0.26 · 0.85 · 9 ≈ 2 is below the knot's least speed √13.
  // As a runs once around, 0 to 2π, every sphere returns to its place,
  // sample for sample, while the camera circles once through three views
  // and returns to the first: both motions close, so the animation loops.
  {
    name: "Beads running around a trefoil",
    detail:
      "Nine swellings travel the knot and come back to their places as the camera circles once: a seamless loop",
    config: {
      ...base,
      format: "parametric",
      construction: "canal",
      samples: 720,
      lines: 108,
      canal: { radius: 0.26, profile: "1+0.85*sin(9*t)", meridians: 0 },
      curve: {
        x: "(2+cos(3*(t+a)))*cos(2*(t+a))",
        y: "(2+cos(3*(t+a)))*sin(2*(t+a))",
        z: "sin(3*(t+a))",
        a: 0,
        min: 0,
        max: 2 * Math.PI,
      },
    },
    flight: {
      duration: 16,
      repeat: "loop",
      animate: {
        mode: "parameters",
        tracks: [{ target: "a", from: "0", to: "2*pi" }],
      },
      path: {
        style: "smooth",
        keys: [
          {
            name: "Above",
            yaw: 0.3,
            pitch: 0.75,
            zoom: 1.05,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "Low, a third around",
            yaw: 2.4,
            pitch: 0.25,
            zoom: 1.25,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "Two thirds around",
            yaw: 4.5 - 2 * Math.PI,
            pitch: 0.5,
            zoom: 1.1,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "Above",
            yaw: 0.3,
            pitch: 0.75,
            zoom: 1.05,
            panX: 0,
            panY: 0,
            turns: 0,
          },
        ],
      },
    },
  },
  // Schwarz's P surface cos x + cos y + cos z = 0 sits at the middle of a
  // family of levels. Here the level is −1.6 cos a: at a = 0, caps around
  // the box's corners; at a = π/2 the P surface itself, a labyrinth of two
  // equal halves; at a = π a single drop at the center; then back. The
  // pieces pinch apart where the level passes ±1. cos(2π) rounds to exactly
  // 1, so the last frame is the first, bit for bit, and the animation loops.
  {
    name: "A Schwarz surface breathing",
    scan: { axis: "a", from: 0, to: Math.PI },
    detail:
      "cos x + cos y + cos z = −1.6 cos a: corner caps open into Schwarz's labyrinth, close to a drop and return, looping",
    config: {
      ...base,
      format: "implicit",
      implicit: {
        f: "cos(x) + cos(y) + cos(z) + 1.6*cos(a)",
        a: 0,
        level: 0,
        box: {
          xMin: -Math.PI,
          xMax: Math.PI,
          yMin: -Math.PI,
          yMax: Math.PI,
          zMin: -Math.PI,
          zMax: Math.PI,
        },
        cells: 40,
        refine: 0,
        sections: {
          normal: { x: 0, y: 0, z: 1 },
          from: -2.4,
          to: 2.4,
          count: 5,
        },
      },
    },
    flight: {
      duration: 12,
      repeat: "loop",
      camera: "hold",
      animate: {
        mode: "parameters",
        tracks: [{ target: "implicitA", from: "0", to: "2*pi" }],
      },
      path: { style: "steady", keys: [] },
    },
  },
  // The gyroid of "A gyroid, cut open", without its section, and a cut
  // across the cube's diagonal. A peel starts with everything shown and
  // ends with everything hidden, so it cannot loop; back and forth plays
  // it out and back, easing at each end, so it repeats without a jump.
  {
    name: "A gyroid peeled and regrown",
    detail:
      "A diagonal cut peels the gyroid away and lets it grow back, easing at each end: back and forth repeats what cannot loop",
    config: {
      ...base,
      format: "implicit",
      implicit: {
        f: "sin(x)*cos(y) + sin(y)*cos(z) + sin(z)*cos(x)",
        a: 1,
        level: 0,
        box: {
          xMin: -Math.PI,
          xMax: Math.PI,
          yMin: -Math.PI,
          yMax: Math.PI,
          zMin: -Math.PI,
          zMax: Math.PI,
        },
        cells: 48,
        refine: 0,
        sections: {
          normal: { x: 1, y: 1, z: 1 },
          from: 0,
          to: 0,
          count: 0,
        },
      },
    },
    cut: {
      enabled: true,
      normal: { x: 1, y: 1, z: 1 },
      offset: 0,
      cuts: "sheets",
      edge: true,
    },
    flight: {
      duration: 10,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "hold",
      animate: { mode: "cut" },
      path: { style: "steady", keys: [] },
    },
  },
  // The tangent ribbon of a helix six turns long about y, the turntable's
  // own axis, seen from 4° short of straight down its axis. Orthographic, the
  // turns lie on one another as a single ring; through the wide lens each
  // turn is drawn smaller in proportion to its distance from the eye, so the
  // stair falls away to a vanishing point. Choose Orthographic to compare.
  {
    name: "A spiral stair, down its well",
    detail:
      "A helix's tangent ribbon through a wide lens: orthographic, one ring; in perspective, every turn falls away to a vanishing point",
    config: stairwell,
    projection: "wide",
    flight: revealInPlace,
    view: { yaw: 0.3, pitch: 1.5, zoom: 1.2, panX: 0, panY: 0 },
  },
  // The same stair through the normal lens, flown by a camera path. Zoom
  // moves a perspective camera's eye (scene.ts): from outside, over the top
  // and down inside the helix, then tilting to look across its inner wall,
  // the eye 2.11 from the middle and 0.77 from the axis, inside the turns of
  // radius 2; then back out.
  {
    name: "Diving down the stairwell",
    detail:
      "A camera path in perspective: zoom moves the eye, so the flight passes over the stair and down inside it, and back",
    config: stairwell,
    projection: "normal",
    view: { yaw: 0.3, pitch: 0.35, zoom: 0.9, panX: 0, panY: 0 },
    flight: {
      duration: 20,
      repeat: "back-and-forth",
      pace: "ease",
      path: {
        style: "smooth",
        keys: [
          {
            name: "Outside the stair",
            yaw: 0.3,
            pitch: 0.35,
            zoom: 0.9,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "Over the top",
            yaw: 1.3,
            pitch: 1.5,
            zoom: 1.6,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "Inside the top turns",
            yaw: 2.3,
            pitch: 1.5,
            zoom: 4.5,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "Across the inner wall",
            yaw: 3.3,
            pitch: 1.2,
            zoom: 8,
            panX: 0,
            panY: 0,
            turns: 0,
          },
        ],
      },
    },
  },
  // The trefoil's tube with y as the knot's axis, seen through the wide lens
  // from inside its central hole: the eye is 1.16 radius / zoom = 1.46 from
  // the middle, inside the knot's least distance from its axis, 2.4 − 0.85.
  // A steady leg of one whole turn turns the camera about the axis, and its
  // last frame is its first, so it loops.
  {
    name: "Inside a trefoil's tube",
    detail:
      "A wide lens in the knot's central hole, turning once about its axis: the tube passes overhead, beside and far away",
    config: {
      ...base,
      format: "parametric",
      construction: "canal",
      lines: 48,
      canal: { radius: 0.32, profile: "1", meridians: 4 },
      curve: {
        x: "(2.4+0.85*cos(3*t))*cos(2*t)",
        y: "0.85*sin(3*t)",
        z: "(2.4+0.85*cos(3*t))*sin(2*t)",
        a: 1,
        min: 0,
        max: 2 * Math.PI,
      },
    },
    sight: {
      sheets: "opaque",
      opacity: 0.35,
      hidden: "hide",
      weight: "regular",
      depth: "taper",
    },
    projection: "wide",
    view: { yaw: 1.2, pitch: 0.3, zoom: 3, panX: 0, panY: 0 },
    flight: {
      duration: 30,
      repeat: "loop",
      path: {
        style: "steady",
        keys: [
          {
            name: "In the hole",
            yaw: 1.2,
            pitch: 0.3,
            zoom: 3,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "Once around",
            yaw: 1.2,
            pitch: 0.3,
            zoom: 3,
            panX: 0,
            panY: 0,
            turns: 1,
          },
        ],
      },
    },
  },
  // The probe while parameters vary. A helix (cos t, at, sin t) about the
  // drawing's vertical has κ = 1/(1 + a²) and τ = −a/(1 + a²) everywhere
  // (its hand reverses with a): as a runs from −0.35 to 0.35 its three
  // turns each way press flat into one circle, where the osculating circle
  // is the curve and τ = 0, and rise with the other hand. The probe stays
  // at t = 0.
  {
    name: "A helix pressed through its circle",
    detail:
      "The pitch reverses: the coils press into one circle, which the osculating circle becomes, as the torsion passes through zero",
    config: {
      ...base,
      format: "parametric",
      length: 0.9,
      curve: {
        x: "cos(t)",
        y: "a*t",
        z: "sin(t)",
        a: -0.35,
        min: -3 * Math.PI,
        max: 3 * Math.PI,
      },
    },
    probe: { enabled: true, position: 0.5, target: "curve", across: 0.5 },
    flight: {
      duration: 12,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "hold",
      animate: {
        mode: "parameters",
        tracks: [{ target: "a", from: "-0.35", to: "0.35" }],
        probe: "stays",
      },
      path: { style: "steady", keys: [] },
    },
  },
  // (t, at², t³) at t = 0 has r′ = (1, 0, 0), r″ = (0, 2a, 0) and
  // r‴ = (0, 0, 6), so κ = 2|a| and τ = 3/a there: as the bend flattens the
  // torsion runs off to infinity while it falls to zero elsewhere, and at
  // a = 0 the curve is planar with an inflection where the probe stands,
  // flat, its frame undefined. N flips from +y to −y as a changes sign.
  {
    name: "A twisted cubic losing its bend",
    detail:
      "As the bend at its middle fades, the torsion there races off to infinity, the frame whips over, and at the turn it is flat",
    config: {
      ...base,
      format: "parametric",
      length: 0.7,
      curve: {
        x: "t",
        y: "a*t^2",
        z: "t^3",
        a: 1,
        min: -1,
        max: 1,
      },
    },
    probe: { enabled: true, position: 0.5, target: "curve", across: 0.5 },
    flight: {
      duration: 14,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "hold",
      animate: {
        mode: "parameters",
        tracks: [{ target: "a", from: "1", to: "-1" }],
        probe: "stays",
      },
      path: { style: "steady", keys: [] },
    },
  },
  // The base trefoil's tube swells while the probe rides the knot from
  // start to end and back, its frame and circle reading each frame.
  {
    name: "A trefoil breathing under a moving probe",
    detail:
      "The tube radius swells while the probe rides the knot out and back, its frame and osculating circle reshaped as it goes",
    config: { ...base, tube: 0.5, length: 1.6 },
    probe: { enabled: true, position: 0, target: "curve", across: 0.5 },
    flight: {
      duration: 16,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "hold",
      animate: {
        mode: "parameters",
        tracks: [{ target: "tube", from: "0.5", to: "1.3" }],
        probe: "along",
      },
      path: { style: "steady", keys: [] },
    },
  },
  // One trefoil, reparameterized: s = t + ½ sin t sin a is increasing in t
  // (ds/dt ≥ ½), fixes s at 0 and 2π, and returns at a = 2π, so the knot
  // never moves while its samples, and the rulings at them, flow along it.
  // Keeping its share of the length, the probe stays at one point of the
  // knot with steady κ and τ while its t wanders; it loops.
  {
    name: "A knot reparameterized in place",
    detail:
      "Only the parameterization moves: rulings flow along a fixed trefoil while the probe, held by its share of the length, stays put",
    config: {
      ...base,
      format: "parametric",
      length: 1.4,
      lines: 72,
      curve: {
        x: "sin(t+0.5*sin(t)*sin(a))+2*sin(2*(t+0.5*sin(t)*sin(a)))",
        y: "cos(t+0.5*sin(t)*sin(a))-2*cos(2*(t+0.5*sin(t)*sin(a)))",
        z: "-sin(3*(t+0.5*sin(t)*sin(a)))",
        a: 0,
        min: 0,
        max: 2 * Math.PI,
      },
    },
    probe: { enabled: true, position: 0.3, target: "curve", across: 0.5 },
    flight: {
      duration: 12,
      repeat: "loop",
      camera: "hold",
      animate: {
        mode: "parameters",
        tracks: [{ target: "a", from: "0", to: "2*pi" }],
        probe: "length",
      },
      path: { style: "steady", keys: [] },
    },
  },
  // Line weights (see sight.ts): studies whose many lines hairlines blur
  // into one tone or lose at export size. Each opens with the probe off, so
  // it draws as its picture whatever was chosen before.
  {
    name: "A cinquefoil strung to its center",
    detail:
      "Two hundred forty perpendiculars from the knot's tangent lines to one pole, a fan of fine strokes under the knot",
    config: {
      ...base,
      q: 5,
      tube: 0.7,
      construction: "tangent-foot",
      pole: { x: 0, y: 0, z: 0 },
      lines: 240,
    },
    sight: { sheets: "opaque", opacity: 0.35, hidden: "hide", weight: "fine" },
    probe: { enabled: false, position: 0.5, target: "curve", across: 0.5 },
  },
  {
    name: "An engraved trefoil tube",
    detail:
      "A hundred fifty contact circles in bold strokes, their far halves and the knot inside dashed through the tube",
    config: {
      ...base,
      construction: "canal",
      lines: 150,
      canal: { radius: 0.32, profile: "1", meridians: 8 },
    },
    sight: {
      sheets: "opaque",
      opacity: 0.35,
      hidden: "dashed",
      weight: "bold",
    },
    probe: { enabled: false, position: 0.5, target: "curve", across: 0.5 },
  },
  {
    name: "A helix unwound into a veil",
    detail:
      "Five involutes peeled off a rising helix by two hundred forty taut strings, heavier filaments over a fine veil",
    view: { ...initialView, zoom: 1.38, panX: 0, panY: -0.83 },
    flight: revealInPlace,
    config: {
      ...base,
      format: "parametric",
      construction: "involute",
      involute: {
        anchor: 0,
        offset: 0,
        family: { enabled: true, from: -3, to: 3, count: 5 },
      },
      lines: 240,
      curve: {
        x: "2*cos(t)",
        y: "2*sin(t)",
        z: "0.6*t",
        a: 1,
        min: -2 * Math.PI,
        max: 2 * Math.PI,
      },
    },
    sight: { sheets: "opaque", opacity: 0.35, hidden: "hide", weight: "fine" },
    probe: { enabled: false, position: 0.5, target: "curve", across: 0.5 },
  },
  // A deltoid, (2 cos t + cos 2t, 2 sin t − sin 2t), lifted into a
  // three-cornered hat by z = 0.06 sin 3t + 0.6 cos 3t: its corners rise
  // to z = 0.6 and stay regular, since z′ = 0.18 there, but the tangent
  // turns through half a turn within a few samples of each. The free end of
  // every string swings round a half circle of radius |c − s| there, and
  // refining between samples draws each swing round. Four strings of 1 to 5
  // are unwound from t₀ = 1, on the brim between two corners.
  {
    name: "Strings swung round a three-cornered hat",
    detail:
      "Four involutes unwound from a lifted deltoid, each swinging a half circle round every sharp corner",
    config: {
      ...base,
      format: "parametric",
      construction: "involute",
      samples: 240,
      lines: 48,
      adaptive: true,
      involute: {
        anchor: 1,
        offset: 0,
        family: { enabled: true, from: 1, to: 5, count: 4 },
      },
      curve: {
        x: "2*cos(t)+cos(2*t)",
        y: "2*sin(t)-sin(2*t)",
        z: "0.06*sin(3*t)+0.6*cos(3*t)",
        a: 1,
        min: 0,
        max: 2 * Math.PI,
      },
    },
    flight: revealInPlace,
    view: { yaw: 0.5, pitch: 0.75, zoom: 1, panX: 0, panY: 0 },
  },
  // An astroid, (3 cos t + cos 3t, 3 sin t − sin 3t), lifted into a
  // four-cornered crown by z = 0.08 sin 4t + 0.5 cos 4t, regular at its
  // raised corners (z′ = 0.32). One string unwound from t₀ = 0.3 is
  // lengthened from −8 to 8 and back: its involute sweeps across the crown,
  // and at every corner its end swings a half circle, drawn round in every
  // frame.
  {
    name: "A string swept across a four-cornered crown",
    detail:
      "As the string lengthens, its involute sweeps across a lifted astroid, swinging round each raised corner",
    config: {
      ...base,
      format: "parametric",
      construction: "involute",
      samples: 240,
      lines: 40,
      adaptive: true,
      involute: {
        anchor: 0.3,
        offset: -8,
        family: { enabled: false, from: -8, to: 8, count: 5 },
      },
      curve: {
        x: "3*cos(t)+cos(3*t)",
        y: "3*sin(t)-sin(3*t)",
        z: "0.08*sin(4*t)+0.5*cos(4*t)",
        a: 1,
        min: 0,
        max: 2 * Math.PI,
      },
    },
    view: { yaw: 1, pitch: 0.8, zoom: 1, panX: 0, panY: 0 },
    flight: {
      duration: 16,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "fit",
      animate: {
        mode: "parameters",
        tracks: [{ target: "offset", from: "-8", to: "8" }],
      },
      path: { style: "steady", keys: [] },
    },
  },
  // A Lissajous knot (Bogle, Hearst, Jones and Stoilov, 1994): each
  // coordinate a cosine of its own whole frequency, here 3, 2 and 7 with
  // phases 0.7, 0.2 and 0. Seen along each axis, as the Front, Side and Top
  // named views see it, it is a Lissajous figure: x against y at 3 : 2,
  // z against y at 7 : 2, and x against z at 3 : 7 (Top stops 4° short of
  // overhead, so that one is seen very slightly foreshortened). It opens
  // in the isometric view, at equal angles to all three.
  {
    name: "A Lissajous knot, seen from three sides",
    detail:
      "A tube on a 3 : 2 : 7 Lissajous knot; from the front, the side and the top, three Lissajous figures",
    config: {
      ...base,
      format: "parametric",
      construction: "canal",
      samples: 1200,
      lines: 36,
      canal: { radius: 0.1, profile: "1", meridians: 0 },
      curve: {
        x: "2*cos(3*t+0.7)",
        y: "2*cos(2*t+0.2)",
        z: "2*cos(7*t)",
        a: 1,
        min: 0,
        max: 2 * Math.PI,
      },
    },
    flight: revealInPlace,
    view: { ...turnTo(initialView, "isometric"), zoom: 1.1 },
  },
  // Six strands laid round the trefoil at a distance of 0.32, carried by
  // its rotation-minimizing frame, its return angle spread along the knot
  // so the rope closes. Each strand turns 40 times about the knot, about
  // six samples a turn; refining between samples draws every turn round.
  {
    name: "A six-stranded rope round a trefoil",
    detail:
      "Six strands twisted forty times about a carried frame, laid into a closed rope",
    config: {
      ...base,
      construction: "framed",
      samples: 240,
      lines: 24,
      adaptive: true,
      frame: {
        ...base.frame,
        twist: 40,
        width: 0,
        offset: 0.32,
        strands: 6,
        closure: "distribute",
      },
    },
  },
  // Four strands round a (2, 5) knot, each turning 36 times about it,
  // about seven samples a turn, swelling from 0.12 to 0.45 away from the
  // knot and back. The twist is a whole number of turns, so every strand
  // closes in every frame; refining between samples keeps every coil round
  // as it widens.
  {
    name: "Four strands wound round a cinquefoil",
    detail:
      "Offset strands coiled thirty-six times about the knot, swelling away from it and back",
    config: {
      ...base,
      construction: "framed",
      q: 5,
      tube: 0.6,
      samples: 240,
      lines: 24,
      adaptive: true,
      frame: {
        ...base.frame,
        twist: 36,
        width: 0,
        offset: 0.12,
        strands: 4,
        closure: "distribute",
      },
    },
    flight: {
      duration: 16,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "hold",
      animate: {
        mode: "parameters",
        tracks: [{ target: "distance", from: "0.12", to: "0.45" }],
      },
      path: { style: "steady", keys: [] },
    },
  },
  // A screw band bent into a ring: straight treads join the core circle of
  // radius 2 to a partner thread that coils 24 times round it at a distance
  // of 0.7, so the band turns once per coil. Ten samples a coil; refining
  // between samples draws every coil of the thread round.
  {
    name: "A screw band coiled round a ring",
    detail:
      "Straight treads from a circle to a thread coiling twenty-four times round it",
    config: {
      ...base,
      format: "parametric",
      construction: "ruled",
      samples: 240,
      lines: 121,
      adaptive: true,
      adaptiveSurface: true,
      curve: {
        x: "2*cos(t)",
        y: "2*sin(t)",
        z: "0",
        a: 1,
        min: 0,
        max: 2 * Math.PI,
      },
      ruled: {
        partner: "thread",
        thread: {
          x: "(2+0.7*cos(24*t))*cos(t)",
          y: "(2+0.7*cos(24*t))*sin(t)",
          z: "0.7*sin(24*t)",
        },
        rate: 1,
        shift: 0,
      },
    },
    flight: revealInPlace,
    view: { ...turnTo(initialView, "isometric"), zoom: 1.1 },
  },
  // The same kind of band with thirty coils, eight samples a coil. Its
  // treads reach ahead along the thread by the shift δ, from straight
  // spokes at δ = 0 to a whole coil ahead at δ = π/15, where each tread
  // sweeps a cone; the thread is the same in every frame, and refining
  // between samples keeps it round throughout.
  {
    name: "Treads folding into cones round a ring",
    detail:
      "A coiled thread's treads reaching one coil ahead along it and back",
    config: {
      ...base,
      format: "parametric",
      construction: "ruled",
      samples: 240,
      lines: 121,
      adaptive: true,
      adaptiveSurface: true,
      curve: {
        x: "2*cos(t)",
        y: "2*sin(t)",
        z: "0",
        a: 1,
        min: 0,
        max: 2 * Math.PI,
      },
      ruled: {
        partner: "thread",
        thread: {
          x: "(2+0.6*cos(30*t))*cos(t)",
          y: "(2+0.6*cos(30*t))*sin(t)",
          z: "0.6*sin(30*t)",
        },
        rate: 1,
        shift: 0,
      },
    },
    view: { ...turnTo(initialView, "isometric"), zoom: 1.1 },
    flight: {
      duration: 12,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: {
        mode: "parameters",
        tracks: [{ target: "shift", from: "0", to: "pi/15" }],
      },
      path: { style: "steady", keys: [] },
    },
  }, // A tube round the trefoil swelling into nine beads, R = 0.3(1 +
  // 0.35 sin 9t), with twelve meridians wound 30 times about the knot, the
  // frame's return angle spread along it so every stripe closes. About
  // eight samples a turn; refining between samples draws every stripe as a
  // smooth spiral over the beads, and refining the surface with them keeps
  // the skin's flat facets from hiding the stripes where it is concave.
  {
    name: "A beaded trefoil wound with spiral stripes",
    detail:
      "Twelve meridians wound thirty times about a tube that swells into nine beads",
    config: {
      ...base,
      construction: "canal",
      samples: 240,
      lines: 12,
      adaptive: true,
      adaptiveSurface: true,
      canal: { radius: 0.3, profile: "1+0.35*sin(9*t)", meridians: 12 },
      frame: { ...base.frame, twist: 30, closure: "distribute" },
    },
  },
  // A tube of radius R = 0.3(1 + 0.2 sin 5t) round a helix that coils five
  // times about the vertical, about 51 long. Its six meridians twist 30
  // times along it, eight samples a turn, steep as a cord's strands, and
  // unwind until they follow the carried frame and back; the helix is
  // open, so every frame ends without a seam, and refining between samples
  // keeps each strand smooth. The surface is refined with the strands, or
  // the flat facets between rings would hide them on each coil's inside.
  {
    name: "A cord twisted round a spring",
    detail:
      "Six meridians twisted thirty times along a tube coiled five times, unwinding and back",
    config: {
      ...base,
      format: "parametric",
      construction: "canal",
      samples: 240,
      lines: 12,
      adaptive: true,
      adaptiveSurface: true,
      canal: { radius: 0.3, profile: "1+0.2*sin(5*t)", meridians: 6 },
      frame: { ...base.frame, reference: { x: 0, y: 1, z: 0 }, twist: 30 },
      curve: {
        x: "1.6*cos(t)",
        y: "0.3*t",
        z: "1.6*sin(t)",
        a: 1,
        min: -5 * Math.PI,
        max: 5 * Math.PI,
      },
    },
    view: { ...turnTo(initialView, "front"), pitch: 0.3, zoom: 1.1 },
    flight: {
      duration: 14,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: {
        mode: "parameters",
        tracks: [{ target: "twist", from: "30", to: "0" }],
      },
      path: { style: "steady", keys: [] },
    },
  },
  // The ellipsoid of "The focal sheets of an ellipsoid", whole, with its
  // shell and parameter curves hidden so that both sheets show entire. The
  // ellipsoid's four umbilics, where κ₁ = κ₂, lie in its xz-plane, and
  // the two sheets meet at their centers; each sheet folds along cuspidal
  // edges in the planes of symmetry.
  {
    name: "The whole focal surface of an ellipsoid",
    detail:
      "Its shell hidden: two sheets of centers, meeting at the centers of its four umbilics",
    view: { ...initialView, zoom: 1.24, panX: 0, panY: 0 },
    flight: revealInPlace,
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        a: 1.5,
        b: 1,
        c: 0.7,
        uMin: 0,
        uMax: 2 * Math.PI,
        vMin: -Math.PI / 2,
        vMax: Math.PI / 2,
        uSamples: 120,
        vSamples: 120,
        curves: 12,
        reach: 0,
      },
    },
    layers: { surface: false, curves: false },
  },
  // The (3, 4) torus knot's tube, drawn by its contact circles and
  // meridians alone. The distributed seam closes every meridian.
  {
    name: "A cage of rings round a (3, 4) knot",
    detail: "A tube's contact circles and meridians, its skin left off",
    config: {
      ...base,
      p: 3,
      q: 4,
      tube: 1.1,
      construction: "canal",
      lines: 120,
      canal: { radius: 0.3, profile: "1", meridians: 6 },
      frame: { ...base.frame, closure: "distribute" },
    },
    layers: { surface: false, frames: false },
  },
  // The Klein bottle of "A Klein bottle passing through itself", drawn by
  // its sections alone, across its axis and seen from the isometric side.
  // Where the neck has passed inside the body, a plane meets both, and one
  // curve lies within the other.
  {
    name: "A Klein bottle in twenty-four slices",
    detail:
      "Its sections alone: where the neck runs inside the body, one curve lies within another",
    view: {
      ...turnTo(initialView, "isometric"),
      zoom: 1.55,
      panX: -0.26,
      panY: 0.04,
    },
    flight: revealInPlace,
    config: {
      ...base,
      format: "implicit",
      implicit: {
        f: "(x^2 + y^2 + z^2 + 2*x - 1)*((x^2 + y^2 + z^2 - 2*x - 1)^2 - 8*z^2) + 16*y*z*(x^2 + y^2 + z^2 - 2*x - 1)",
        a: 1,
        level: 0,
        box: {
          xMin: -2.7,
          xMax: 3.3,
          yMin: -3.1,
          yMax: 3.1,
          zMin: -3.9,
          zMax: 3.9,
        },
        cells: 48,
        refine: 1,
        sections: {
          normal: { x: 1, y: 0, z: 0 },
          from: -2.3,
          to: 2.9,
          count: 24,
        },
      },
    },
    layers: { surface: false, planes: false, box: false },
  },
  // A tube of radius 0.6 about the circle of radius 2 in the xz-plane, seen
  // through a 140° lens from inside. Yaw π with pan 2 puts the target on the
  // core circle at (2, 0, 0), looking along its tangent +z; at zoom 1.5 the
  // eye is d = 1.16 · 2.6 / (1.5 tan 70°) = 0.73 behind it, 0.13 off the
  // core, inside the tube. Its rings crowd toward the bend and the far side
  // of the ring shows through the see-through wall. The pan turns with the
  // yaw, so one whole turn of yaw carries the target once around the core
  // circle: a steady leg of one turn flies the tunnel's length, and its
  // last frame is its first, so it loops. Strokes taper with depth: even
  // strokes give the near rings, swept large past the eye, the same
  // weight as the far ones, so the rings look unevenly drawn.
  {
    name: "Down a torus's tunnel",
    detail:
      "A 140° lens inside a ring-shaped tube, flying once around it: the near rings sweep past the page's edges while the far side of the ring glows through the wall",
    config: {
      ...base,
      format: "parametric",
      construction: "canal",
      lines: 144,
      canal: { radius: 0.6, profile: "1", meridians: 12 },
      curve: {
        x: "2*cos(t)",
        y: "0",
        z: "2*sin(t)",
        a: 1,
        min: 0,
        max: 2 * Math.PI,
      },
    },
    sight: {
      sheets: "through",
      opacity: 0.25,
      hidden: "faint",
      weight: "regular",
      depth: "taper",
    },
    layers: { frames: false, seam: false },
    projection: "chosen",
    lensAngle: 140,
    view: { yaw: Math.PI, pitch: 0, zoom: 1.5, panX: 2, panY: 0 },
    flight: {
      duration: 24,
      repeat: "loop",
      path: {
        style: "steady",
        keys: [
          {
            name: "Inside the tube",
            yaw: Math.PI,
            pitch: 0,
            zoom: 1.5,
            panX: 2,
            panY: 0,
            turns: 0,
          },
          {
            name: "Once around",
            yaw: Math.PI,
            pitch: 0,
            zoom: 1.5,
            panX: 2,
            panY: 0,
            turns: 1,
          },
        ],
      },
    },
  },
  // r = (sin t + 2 sin 2t, cos t − 2 cos 2t, −sin 3t). At t = π, the probe's
  // sample (480 of 960), r = (0, −3, 0), r′ = (3, 0, 3) and r″ = (0, 9, 0):
  // T = (1, 0, 1)/√2, N = (0, 1, 0), B = (−1, 0, 1)/√2, κ = 1/2 and τ = −2/9.
  // N is the turntable's vertical axis, so every level view holds it: at
  // yaw π/4 the camera looks at the osculating circle face on, along B, and
  // at 3π/4 and −π/4 along ∓T, where the circle is the segment from the
  // point to its diameter's far end, 2/κ = 4 above it. Each steady leg is a
  // quarter turn the shorter way, so the last view is the first after one
  // whole turn, and the flight loops.
  {
    name: "A trefoil's osculating circle, all the way round",
    detail:
      "The camera circles a knot probed on its outer lobe: face on, the osculating circle hugs the bend; edge on, looking down the tangent, it is a straight segment along the normal",
    config: {
      ...base,
      format: "parametric",
      construction: "none",
      samples: 960,
      curve: {
        x: "sin(t) + 2*sin(2*t)",
        y: "cos(t) - 2*cos(2*t)",
        z: "-sin(3*t)",
        a: 1,
        min: 0,
        max: 2 * Math.PI,
      },
    },
    probe: { enabled: true, position: 0.5, target: "curve", across: 0.5 },
    view: { yaw: Math.PI / 4, pitch: 0, zoom: 1, panX: 0, panY: 0 },
    flight: {
      duration: 24,
      repeat: "loop",
      path: {
        style: "steady",
        keys: [
          {
            name: "Face on: the osculating circle",
            yaw: Math.PI / 4,
            pitch: 0,
            zoom: 1,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "Edge on, looking along T",
            yaw: (3 * Math.PI) / 4,
            pitch: 0,
            zoom: 1,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "Face on, from the other side",
            yaw: (-3 * Math.PI) / 4,
            pitch: 0,
            zoom: 1,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "Edge on, looking back along T",
            yaw: -Math.PI / 4,
            pitch: 0,
            zoom: 1,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "Face on again",
            yaw: Math.PI / 4,
            pitch: 0,
            zoom: 1,
            panX: 0,
            panY: 0,
            turns: 0,
          },
        ],
      },
    },
  },
  // A loxodrome, or rhumb line: the course on the unit sphere that crosses
  // every meridian at the same angle, here with longitude λ and latitude
  // atan(sinh(kλ)), k = 0.16, from the equator to within 0.005 of the
  // north pole on the z axis. Seen along z (yaw 0, pitch 0) it is the
  // spiral of radius sech(kλ) at angle λ, which near the pole is the
  // logarithmic spiral 2e^(−kλ): zooming in by e^(2πk) ≈ 2.73 draws the
  // same spiral turned once more. The tube's radius shrinks in proportion,
  // so it keeps that likeness. The longitude is λ = a·t² for t in [0, 1],
  // with a = 37 (almost six turns), so the samples thin toward the pole,
  // still about 200 a turn there; evenly spaced in λ, three quarters of
  // them would crowd within 0.1 of the pole and the robust framing would
  // fit the pole alone. The flight drops above the pole in a short
  // leg, sinks in over a long one at zoom 1 to 8 with the pole held in the
  // middle of the page, where a steady path zooms by equal factors in
  // equal times, so the spiral seems to turn steadily inward, and returns
  // quickly. The last view is the first, so it loops.
  {
    name: "A rhumb line spiraling into its pole",
    detail:
      "A course that keeps one compass bearing winds without end into the pole; the camera drops above it, sinks in slowly as the spiral seems to turn, then pulls back",
    config: {
      ...base,
      format: "parametric",
      construction: "canal",
      samples: 2400,
      lines: 24,
      canal: { radius: 0.045, profile: "1/cosh(5.92*t^2)", meridians: 0 },
      curve: {
        x: "cos(a*t^2)/cosh(0.16*a*t^2)",
        y: "sin(a*t^2)/cosh(0.16*a*t^2)",
        z: "tanh(0.16*a*t^2)",
        a: 37,
        min: 0,
        max: 1,
      },
    },
    view: { yaw: 0.75, pitch: 0.45, zoom: 1, panX: 0, panY: 0 },
    // The frame's arms keep one length, long beside the pole's narrow turns,
    // and the seam marks only where the frame starts and ends.
    layers: { frames: false, seam: false },
    flight: {
      duration: 30,
      repeat: "loop",
      path: {
        style: "steady",
        keys: [
          {
            name: "Beside the sphere",
            yaw: 0.75,
            pitch: 0.45,
            zoom: 1,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "Above the pole",
            yaw: 0,
            pitch: 0,
            zoom: 1,
            panX: 0.0771,
            panY: 0.0945,
            turns: 0,
            leg: 1,
          },
          {
            name: "Into the spiral",
            yaw: 0,
            pitch: 0,
            zoom: 8,
            panX: 0.0771,
            panY: 0.0945,
            turns: 0,
            leg: 6,
          },
          {
            name: "Beside the sphere again",
            yaw: 0.75,
            pitch: 0.45,
            zoom: 1,
            panX: 0,
            panY: 0,
            turns: 0,
            leg: 0.8,
          },
        ],
      },
    },
  },
  // Curve-probe highlights on harmonic and field studies (see probe.ts).
  // The (2, 5) torus knot (2 + 0.8 cos 5t)(cos 2t x̂ + sin 2t ẑ) + 0.8 sin 5t ŷ
  // is a sum of turning vectors: cos 5t (cos 2t, sin 2t) splits into
  // circles turning at 7 and −3, so the knot is a circle of radius 2 at
  // frequency 2, two of radius 0.4 at 7 and −3, and an upright segment at
  // 5. The probe rides it once round, carrying the whole chain.
  {
    name: "Epicycles drawing a cinquefoil",
    detail:
      "Four turning vectors, end to end, trace a five-fold torus knot as the probe carries their chain once round",
    config: {
      ...base,
      format: "harmonic",
      construction: "none",
      samples: 1200,
      lines: 12,
      harmonic: {
        center: { x: 0, y: 0, z: 0 },
        terms: [
          {
            frequency: 2,
            cosine: { x: 2, y: 0, z: 0 },
            sine: { x: 0, y: 0, z: 2 },
          },
          {
            frequency: 7,
            cosine: { x: 0.4, y: 0, z: 0 },
            sine: { x: 0, y: 0, z: 0.4 },
          },
          {
            frequency: -3,
            cosine: { x: 0.4, y: 0, z: 0 },
            sine: { x: 0, y: 0, z: 0.4 },
          },
          {
            frequency: 5,
            cosine: { x: 0, y: 0, z: 0 },
            sine: { x: 0, y: 0.8, z: 0 },
          },
        ],
        min: 0,
        max: 2 * Math.PI,
      },
    },
    probe: { enabled: true, position: 0, target: "curve", across: 0.5 },
    // The chain is drawn where the probe stands, not at every
    // representative sample.
    layers: { vectors: false, ellipses: false },
    view: { yaw: 0.6, pitch: 0.85, zoom: 1, panX: 0, panY: 0 },
    flight: {
      duration: 20,
      repeat: "loop",
      camera: "hold",
      animate: { mode: "probe" },
      path: { style: "steady", keys: [] },
    },
  },
  // A point vortex about the y-axis, (x′, z′) = (−z, x)/(x² + z²), with a
  // steady rise y′ = a: a seed at radius ρ circles at angular speed 1/ρ², so
  // the seeds set out along the x-axis lie at time t on the spiral θ = t/ρ²,
  // all at height a·t. Seeds spaced evenly in 1/ρ² (to four decimals) keep
  // neighbors an equal angle 0.04t apart, so the timeline is an evenly
  // turning polygonal spiral. The probe rides the innermost trajectory, and its
  // timeline winds up behind it.
  {
    name: "A row of seeds wound up by a vortex",
    detail:
      "Twelve seeds set out in a line; the inner ones circle fastest, and the line joining them winds into a rising spiral",
    config: {
      ...base,
      format: "field",
      construction: "none",
      allPaths: true,
      samples: 2400,
      lines: 12,
      field: {
        x: "-z/(x^2+z^2)",
        y: "a",
        z: "x/(x^2+z^2)",
        seeds: Array.from({ length: 12 }, (_, k) => ({
          x: Number((1 / Math.sqrt(0.55 - 0.04 * k)).toFixed(4)),
          y: 0,
          z: 0,
        })),
        escape: 20,
        min: 0,
        max: 16,
        a: 0.12,
      },
    },
    probe: { enabled: true, position: 0, target: "curve", across: 0.5 },
    layers: { arrows: false },
    view: { yaw: 0.5, pitch: 0.6, zoom: 1, panX: 0, panY: 0 },
    flight: {
      duration: 16,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "hold",
      animate: { mode: "probe" },
      path: { style: "steady", keys: [] },
    },
  },
  // The shell of "An ellipsoid hiding its centers" with the octant facing
  // the default view cut away: x < 0, y > 0 and z > 0, hidden beyond all
  // three planes through the center. The cut reaches every sheet, so the
  // notch goes through the shell and through both sheets of centers inside
  // it, and the edge outlines each.
  {
    name: "An ellipsoid with a corner cut away",
    detail:
      "Three planes through its center take one octant from the shell and from both sheets of centers nested inside it",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        a: 1.2,
        b: 1,
        c: 0.9,
        uMin: 0,
        uMax: 2 * Math.PI,
        vMin: -Math.PI / 2,
        vMax: Math.PI / 2,
        uSamples: 150,
        vSamples: 96,
        curves: 12,
        reach: 0,
      },
    },
    cut: {
      enabled: true,
      normal: { x: -1, y: 0, z: 0 },
      offset: 0,
      cuts: "sheets",
      edge: true,
      others: [
        { normal: { x: 0, y: 1, z: 0 }, offset: 0 },
        { normal: { x: 0, y: 0, z: 1 }, offset: 0 },
      ],
      beyond: "every",
    },
  },
  // The focal surface of "The whole focal surface of an ellipsoid" kept
  // between z = ±0.04, hidden beyond either plane. One sheet crosses the
  // principal plane z = 0 in the evolute of the ellipse x²/a² + y²/b² = 1,
  // (ax)^(2/3) + (by)^(2/3) = (a² − b²)^(2/3). The other folds back on
  // itself along the ellipse with semi-axes (a² − c²)/a and (b² − c²)/b, a
  // cuspidal edge lying in the plane, so the slab keeps a band of it inside
  // that ellipse, about h^(2/3) wide for a slab of half-thickness h.
  {
    name: "An ellipsoid's centers, sliced to its middle",
    detail:
      "Kept within a thin slab: one sheet of centers leaves the evolute of the middle ellipse, the other a band along a second ellipse, where it folds back on itself",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        a: 1.5,
        b: 1,
        c: 0.7,
        uMin: 0,
        uMax: 2 * Math.PI,
        vMin: -Math.PI / 2,
        vMax: Math.PI / 2,
        uSamples: 120,
        vSamples: 120,
        curves: 12,
        reach: 0,
      },
    },
    layers: { surface: false, curves: false },
    cut: {
      enabled: true,
      normal: { x: 0, y: 0, z: 1 },
      offset: 0.04,
      cuts: "all",
      edge: true,
      others: [{ normal: { x: 0, y: 0, z: -1 }, offset: 0.04 }],
      beyond: "any",
    },
  },
  // Strokes that taper with depth (see sight.ts): through a lens each
  // stroke is its weight's width on the plane through the view's target,
  // and wider or thinner as it is nearer the eye or farther from it.
  //
  // Three strands laid round a helix of radius 2 and twenty turns, 44 long
  // along z, each strand turning twice a coil. The wide lens looks along
  // the axis from beside its near end (yaw −0.8, pitch 0.4), the target
  // panned out toward that end so the eye passes close to the first coil,
  // whose strokes sweep off the page several times their weight; the far
  // coils narrow toward the vanishing point.
  {
    name: "A braided cable running to the horizon",
    detail:
      "Three strands coiled round a long helix, seen from beside its near end: heavy where it sweeps past the eye, thinning to a thread at its vanishing point",
    config: {
      ...base,
      format: "parametric",
      construction: "framed",
      samples: 900,
      lines: 24,
      adaptive: true,
      frame: {
        ...base.frame,
        reference: { x: -1, y: 0, z: 0 },
        twist: 40,
        width: 0,
        offset: 0.3,
        strands: 3,
      },
      curve: {
        x: "2*cos(t)",
        y: "2*sin(t)",
        z: "0.7*a*t",
        a: 1,
        min: -10 * Math.PI,
        max: 10 * Math.PI,
      },
    },
    sight: {
      sheets: "opaque",
      opacity: 0.35,
      hidden: "hide",
      weight: "bold",
      depth: "taper",
    },
    layers: { frames: false, seam: false },
    projection: "wide",
    ...approach({ yaw: -0.8, pitch: 0.4, zoom: 2, panX: 9, panY: 5 }),
  },
  // Six strands coiled forty times round the trefoil, seen close through
  // the normal lens: the lobe nearest the eye is drawn in heavy strokes and
  // the far side of the knot, seen through its middle, in fine ones.
  {
    name: "A coiled trefoil, near and far",
    detail:
      "Six strands twisted round a trefoil, close through a lens: heavy where the knot comes toward you, fine across its far side",
    config: {
      ...base,
      construction: "framed",
      samples: 240,
      lines: 24,
      adaptive: true,
      frame: {
        ...base.frame,
        twist: 40,
        width: 0,
        offset: 0.32,
        strands: 6,
        closure: "distribute",
      },
    },
    sight: {
      sheets: "opaque",
      opacity: 0.35,
      hidden: "hide",
      weight: "bold",
      depth: "taper",
    },
    layers: { frames: false, seam: false },
    projection: "normal",
    flight: revealInPlace,
    view: { yaw: 0.8, pitch: 0.7, zoom: 1.5, panX: 0.3, panY: -0.2 },
  },
  // Viviani's curve, where the sphere of radius 2 about the origin meets
  // the cylinder of radius 1 through its center: κ = √(13 + 3 cos t)/
  // (3 + cos t)^{3/2} and τ = 6 cos(t/2)/(13 + 3 cos t) change all the way
  // round, so the frame and osculating circle never rest. The probe stands
  // between its 240 samples, at every t, and glides round the window.
  {
    name: "An osculating circle gliding round Viviani's window",
    detail:
      "The probe stands at every t, not only at samples: its frame and circle swell, shrink and tip smoothly as the curvature and torsion change",
    config: {
      ...base,
      format: "parametric",
      construction: "none",
      samples: 240,
      lines: 24,
      curve: {
        x: "1+cos(t)",
        y: "sin(t)",
        z: "2*sin(t/2)",
        a: 1,
        min: -2 * Math.PI,
        max: 2 * Math.PI,
      },
    },
    probe: {
      enabled: true,
      position: 0.1,
      target: "curve",
      across: 0.5,
      between: true,
    },
    sight: {
      sheets: "opaque",
      opacity: 0.35,
      hidden: "hide",
      weight: "bold",
    },
    view: { yaw: 0.7, pitch: 0.45, zoom: 1, panX: 0, panY: 0 },
    flight: {
      duration: 20,
      repeat: "loop",
      camera: "hold",
      animate: { mode: "probe" },
      path: { style: "steady", keys: [] },
    },
  },
  // The trefoil's tangent feet from a pole above its center, as in "A knot
  // through perpendiculars", with the probe standing between the knot's
  // samples: its tangent, the perpendicular from the pole and the foot
  // slide continuously round the knot, tracing the tangent-foot curve.
  {
    name: "A trefoil's perpendicular feet, swept at any t",
    detail:
      "The probe slides round the knot through every t between samples, the tangent, the perpendicular from the pole and its foot following it",
    config: {
      ...base,
      construction: "tangent-foot",
      pole: { x: 0, y: 0, z: 2 },
      samples: 240,
      lines: 24,
    },
    probe: {
      enabled: true,
      position: 0,
      target: "curve",
      across: 0.5,
      between: true,
    },
    flight: {
      duration: 24,
      repeat: "loop",
      camera: "hold",
      animate: { mode: "probe" },
      path: { style: "steady", keys: [] },
    },
  },
  // The ellipsoid (1.5, 1, 0.7) of "The focal sheets of an ellipsoid",
  // offset inward along its outward normal and seen from above its open
  // half. A parallel surface shares the ellipsoid's normals and centers of
  // curvature, so its radii of curvature are the ellipsoid's less d. The
  // probe stands on the offset over the bottom of the bowl, (0, −1, 0) on
  // the ellipsoid (u = 3π/2, v = 0: row 32 and column 40 of 80), where the
  // ellipsoid's radii are a²/b = 2.25 and c²/b = 0.49. As d sweeps from
  // −0.1 to −0.9 the offset meets the second focal sheet there at
  // d = −0.49, a cuspidal edge: κ₂ runs off to infinity and returns with
  // the opposite sign as the offset turns inside out. Near the ends of the
  // long axis, where c²/a ≈ 0.33 and b²/a ≈ 0.67, it folds sooner. The
  // focal sheets are hidden, so that the offset faces the camera, and the
  // probe's centers mark them.
  {
    name: "An ellipsoid's parallel surface",
    detail:
      "A surface offset along its normals keeps every center of curvature, and folds along cuspidal edges where it meets the focal sheets",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        a: 1.5,
        b: 1,
        c: 0.7,
        // The far half, open toward the default view.
        uMin: (11 * Math.PI) / 10,
        uMax: (21 * Math.PI) / 10,
        vMin: -Math.PI / 2,
        vMax: Math.PI / 2,
        uSamples: 80,
        vSamples: 80,
        curves: 12,
        offset: -0.25,
        reach: 0,
      },
    },
    layers: { focal1: false, focal2: false },
    view: { yaw: 0.3, pitch: 1, zoom: 1.6, panX: 0, panY: 0 },
    probe: { enabled: true, position: 0.4, target: "offset", across: 0.5 },
    flight: {
      duration: 14,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: {
        mode: "parameters",
        tracks: [{ target: "surfaceOffset", from: "-0.1", to: "-0.9" }],
        probe: "stays",
      },
      path: { style: "steady", keys: [] },
    },
  },
  // An oblate spheroid (1.2, 1.2, 0.6), the half behind its axis, seen
  // side on. Its meridians are ellipses, so the centers of the
  // meridian curvature, its second focal sheet, sweep the ellipse's
  // evolute, (0.9 cos³v, −1.8 sin³v) at c = 0.6, around the axis: a
  // spindle whose rim, over the equator, is a cuspidal edge. The first
  // sheet, the parallels' centers, is a stretch of the axis and is hidden.
  // The probe stands on the second sheet over the meridian u = 7π/20
  // (row 15 of 60), at v = π/6 (column 48 of 72). The sheet's normal is
  // the meridian's tangent, and its curvatures are the evolute's own and
  // its parallel's. As c sweeps from 0.6 to 0.95 the spindle shortens
  // from 2(a² − c²)/c = 3.6 to about 1.1 tall, while its rim, (a² − c²)/a,
  // draws in from 0.9 to 0.45.
  {
    name: "A spheroid's evolute, spun about its axis",
    detail:
      "The meridians' centers of curvature sweep the ellipse's evolute around the axis, a spindle with a cuspidal rim",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        a: 1.2,
        b: 1.2,
        c: 0.6,
        // The half behind the axis, open toward the view.
        uMin: Math.PI / 10,
        uMax: (11 * Math.PI) / 10,
        vMin: -Math.PI / 2,
        vMax: Math.PI / 2,
        uSamples: 60,
        vSamples: 72,
        curves: 10,
        offset: 0,
        reach: 0,
      },
    },
    layers: { focal1: false },
    // Side on, a little above, with the axis upright.
    view: { yaw: 0, pitch: -1.35, zoom: 0.9, panX: 0, panY: 0 },
    probe: { enabled: true, position: 0.25, target: "focal2", across: 2 / 3 },
    flight: {
      duration: 14,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: {
        mode: "parameters",
        tracks: [{ target: "surfaceC", from: "0.6", to: "0.95" }],
        probe: "stays",
      },
      path: { style: "steady", keys: [] },
    },
  },
  // The ellipsoid (1.5, 1, 0.7) of "The focal sheets of an ellipsoid",
  // with only its first sheet of centers shown. The probe rides that sheet
  // along u at v ≈ 0.39 (column 60 of 96). Its 100 rows put u = 3π/2 and
  // 2π, in the planes of symmetry x = 0 and y = 0, on rows 40 and 90:
  // ridges of the ellipsoid, where κ₁ is stationary along its own line of
  // curvature, so that the sheet folds back in a cuspidal edge. Nearing
  // one the sheet's own centers rush in to the probe's point, and on it the
  // sheet has no tangent plane.
  {
    name: "The curvature of an ellipsoid's focal sheet",
    detail:
      "Riding one sheet of centers, whose own centers rush in at its cuspidal edges",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        a: 1.5,
        b: 1,
        c: 0.7,
        // The far half, open toward the default view.
        uMin: (11 * Math.PI) / 10,
        uMax: (21 * Math.PI) / 10,
        vMin: -Math.PI / 2,
        vMax: Math.PI / 2,
        uSamples: 100,
        vSamples: 96,
        curves: 12,
        offset: 0,
        reach: 0,
      },
    },
    layers: { focal2: false },
    // Between samples, so that played it glides over the edges rather than
    // stepping from row to row. Progress 0.4 and 0.9 still land on them.
    probe: {
      enabled: true,
      position: 0,
      target: "focal1",
      across: 0.625,
      betweenGrid: true,
    },
    flight: {
      duration: 20,
      repeat: "back-and-forth",
      pace: "steady",
      camera: "hold",
      animate: { mode: "probe" },
      path: { style: "steady", keys: [] },
    },
  },
  // A tube around a coil of the trefoil (torus knot p = 2, q = 3), a
  // third of a unit off the knot and twisted 36 times round it: a coiled
  // cord. The coil turns in the knot's rotation-minimizing frame, whose
  // holonomy is spread along the loop, so a whole number of turns closes
  // the coil and the tube around it. Played, the turns wind up from 0,
  // where the coil runs alongside the knot, to 36 turns.
  {
    name: "A coiled cord round a trefoil",
    detail:
      "A tube around a coil that winds 36 times round the knot, closing on itself; played, the cord winds up from a straight line beside it",
    config: {
      ...base,
      construction: "canal",
      input: "coil",
      coil: { radius: 0.34, angle: 0, turns: 36 },
      canal: { radius: 0.085, profile: "1", meridians: 0 },
      frame: { ...base.frame, closure: "distribute" },
      samples: 960,
      adaptive: true,
      adaptiveSurface: true,
      lines: 72,
    },
    layers: { connectors: false, circles: false, frames: false, seam: false },
    probe: { enabled: false, position: 0.5, target: "curve", across: 0.5 },
    view: { yaw: 0, pitch: 0.55, zoom: 1.1, panX: 0, panY: 0 },
    flight: {
      duration: 16,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: {
        mode: "parameters",
        tracks: [{ target: "inputTurns", from: "0", to: "36" }],
      },
      path: { style: "steady", keys: [] },
    },
  },
  // A coiled coil: a coil 0.6 off the helix (2 cos t, t/2, 2 sin t),
  // upright about the turntable's axis, winding ten times round it over
  // its two turns,
  // and three strands of a framed construction twisted seventy times round
  // that coil. Each thread lies in the coil's own rotation-minimizing
  // frame, as the coil lies in the helix's.
  {
    name: "Threads twisted round a coiled helix",
    detail:
      "Three threads twisted round a coil that itself winds round a helix, like a rope or a supercoiled loop",
    config: {
      ...base,
      format: "parametric",
      construction: "framed",
      input: "coil",
      coil: { radius: 0.6, angle: 0, turns: 10 },
      curve: {
        x: "2*cos(t)",
        y: "t/2",
        z: "2*sin(t)",
        a: 1,
        min: 0,
        max: 4 * Math.PI,
      },
      frame: {
        ...base.frame,
        twist: 70,
        width: 0,
        offset: 0.13,
        strands: 3,
        closure: "distribute",
      },
      samples: 1200,
      lines: 24,
    },
    layers: { frames: false, seam: false, connectors: false },
    sight: {
      sheets: "opaque",
      opacity: 0.35,
      hidden: "hide",
      weight: "bold",
    },
    flight: revealInPlace,
    view: { yaw: 0.5, pitch: 0.3, zoom: 1.15, panX: 0, panY: 0 },
  },
  // The ellipsoid (1.5, 1, 0.7) of "The focal sheets of an ellipsoid",
  // probed on its meridian u = 2π (row 135 of 150), in the plane y = 0 of
  // its longest and shortest axes. That meridian holds two of its four
  // umbilics, at sin v = ±√((b² − c²)/(a² − c²)) ≈ ±0.538, which 72 steps
  // over v put within 2·10⁻³ of columns 23 and 49: plotted along v, κ₁
  // and κ₂ touch there, at −ac/b³. The probe stands on the upper one, so
  // along u, through it, they touch only at the probe's mark.
  {
    name: "Where an ellipsoid's curvatures meet",
    detail:
      "Down one meridian the two principal curvatures close in and touch twice, at umbilics",
    view: { ...initialView, zoom: 1.65, panX: 0, panY: 0 },
    flight: revealInPlace,
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        a: 1.5,
        b: 1,
        c: 0.7,
        // The far half, open toward the default view.
        uMin: (11 * Math.PI) / 10,
        uMax: (21 * Math.PI) / 10,
        vMin: -Math.PI / 2,
        vMax: Math.PI / 2,
        uSamples: 150,
        vSamples: 72,
        curves: 12,
        offset: 0,
        reach: 0,
      },
    },
    layers: { focal1: false, focal2: false },
    probe: {
      enabled: true,
      position: 0.9,
      target: "surface",
      across: 49 / 72,
      plots: "both",
    },
  },
  // A tube of radius 0.11 round a coil 0.45 off a ring of radius 2,
  // winding forty times round it: about six samples a turn. Refining the
  // surface along the curve adds rings wherever the coil, its meridians
  // and the tube's seams gain points, so the tube follows every turn round.
  {
    name: "A spring of tubing closed into a ring",
    detail:
      "A tube around a coil that winds forty times round a ring, every turn drawn round",
    config: {
      ...base,
      format: "parametric",
      construction: "canal",
      curve: {
        x: "(2+0.45*cos(40*t))*cos(t)",
        y: "(2+0.45*cos(40*t))*sin(t)",
        z: "0.45*sin(40*t)",
        a: 1,
        min: 0,
        max: 2 * Math.PI,
      },
      canal: { radius: 0.11, profile: "1", meridians: 4 },
      frame: { ...base.frame, closure: "distribute" },
      samples: 240,
      lines: 24,
      adaptive: true,
      adaptiveSurface: true,
    },
    layers: { circles: false, frames: false, seam: false },
    flight: revealInPlace,
    view: { yaw: 0, pitch: 0.7, zoom: 1.05, panX: 0, panY: 0 },
  },
  // A ribbon of half-width 0.22 along the trefoil, carried by its
  // rotation-minimizing frame and twisted forty times, the return angle
  // spread along the knot so it closes: six samples a twist. Refined along
  // the curve, the ribbon gains cross-sections wherever its edges gain
  // points, and every twist turns smoothly.
  {
    name: "A ribbon twisted forty times along a trefoil",
    detail:
      "A narrow band carried round the knot, turning forty times about it as it goes",
    config: {
      ...base,
      construction: "framed",
      samples: 240,
      lines: 24,
      adaptive: true,
      adaptiveSurface: true,
      frame: {
        ...base.frame,
        twist: 40,
        width: 0.22,
        offset: 0,
        strands: 0,
        closure: "distribute",
      },
    },
    layers: { frames: false, seam: false, rulings: false },
    flight: revealInPlace,
    view: { ...turnTo(initialView, "isometric"), zoom: 1.1 },
  },
  // Dashes measured on the page (see sight.ts): a tube of radius 0.5 round
  // a helix of radius 2 and six turns, seen through the wide lens from
  // beside its near end, as the braided cable is. The core inside the tube
  // and the far halves of its 72 contact circles and four meridians are
  // dashed through the wall, one dash every 1% of the page's shorter side
  // from the coil sweeping past the eye to the last one at the vanishing
  // point.
  {
    name: "A coiled tube running into the distance",
    detail:
      "Its core and the far side of every ring dashed through the wall, each dash one length from the nearest coil to the farthest",
    config: {
      ...base,
      format: "parametric",
      construction: "canal",
      samples: 600,
      lines: 72,
      canal: { radius: 0.5, profile: "1", meridians: 4 },
      curve: {
        x: "2*cos(t)",
        y: "2*sin(t)",
        z: "0.7*a*t",
        a: 1,
        min: -6 * Math.PI,
        max: 6 * Math.PI,
      },
    },
    sight: {
      sheets: "opaque",
      opacity: 0.35,
      hidden: "dashed",
      weight: "regular",
      dashes: "page",
    },
    layers: { frames: false, seam: false },
    projection: "wide",
    ...approach({ yaw: -0.8, pitch: 0.4, zoom: 1.6, panX: 5, panY: 3 }),
  },
  // Fading behind each layer (see sight.ts): three tori about one core
  // circle of radius 2, of tube radii 0.3, 0.65 and 1, as one level set,
  // F = (r² − 0.3²)(r² − 0.65²)(r² − 1) with r the distance from the core. Each
  // plane x = d meets every torus it reaches in a spiric section of
  // Perseus, one inside the next; seen through, a section behind one wall
  // is faint, behind two half that, and behind three or more a quarter.
  {
    name: "Spiric sections through three nested tori",
    detail:
      "Planes across three tori, one inside the next, cut nested ovals, peanuts and lemniscates; each wall in front of a curve fades it once more",
    config: {
      ...base,
      format: "implicit",
      implicit: {
        f: "((sqrt(x^2 + y^2) - 2)^2 + z^2 - 0.09)*((sqrt(x^2 + y^2) - 2)^2 + z^2 - 0.4225)*((sqrt(x^2 + y^2) - 2)^2 + z^2 - 1)",
        a: 1,
        level: 0,
        box: {
          xMin: -3.2,
          xMax: 3.2,
          yMin: -3.2,
          yMax: 3.2,
          zMin: -1.2,
          zMax: 1.2,
        },
        // As fine as the Klein bottle's: finer cells look the same here
        // and take twice the time.
        cells: 48,
        refine: 1,
        sections: {
          normal: { x: 1, y: 0, z: 0 },
          from: -2.75,
          to: 2.75,
          count: 11,
        },
      },
    },
    sight: {
      sheets: "through",
      opacity: 0.2,
      hidden: "faint",
      weight: "regular",
      fade: "each",
    },
    layers: { planes: false, box: false },
    flight: revealInPlace,
    view: { yaw: 0.55, pitch: 0.6, zoom: 1.3, panX: 0, panY: 0 },
  },
  // Refinement to the view (see engine3/view.go): a cardioid,
  // (3 cos t − 1.5 cos 2t, 3 sin t − 1.5 sin 2t), lifted by 0.5 cos 2t,
  // which stops at its cusp at t = 0, wound with a coil of radius 0.01
  // turning 100 times round its course, in planes x = const that face the
  // cusp. The cardioid leaves the cusp at about 3.6|t|, so within about
  // t = ±0.28 the coil, at speed 1, outruns it and closes into loops;
  // farther out it is drawn into a spring. The view opens 70×
  // closer on the loops.
  {
    name: "A spring folded into a cusp",
    detail:
      "A coil a few thousandths of a cardioid's size closes into loops where the curve stops, seen 70 times closer",
    config: {
      ...base,
      format: "harmonic",
      construction: "none",
      samples: 600,
      lines: 12,
      adaptive: true,
      adaptiveView: true,
      harmonic: {
        center: { x: 0, y: 0, z: 0 },
        terms: [
          {
            frequency: 1,
            cosine: { x: 3, y: 0, z: 0 },
            sine: { x: 0, y: 3, z: 0 },
          },
          {
            frequency: 2,
            cosine: { x: -1.5, y: 0, z: 0.5 },
            sine: { x: 0, y: -1.5, z: 0 },
          },
          {
            frequency: 100,
            cosine: { x: 0, y: 0.01, z: 0 },
            sine: { x: 0, y: 0, z: 0.01 },
          },
        ],
        min: 0,
        max: 2 * Math.PI,
      },
    },
    layers: { vectors: false, ellipses: false },
    ...approach({
      yaw: -0.9,
      pitch: 0.4,
      zoom: 70,
      panX: -0.6164,
      panY: 0.5875,
    }),
  },
  // Refinement along a flight (see path.ts's flightPieces): four circles,
  // each riding the one before, turning 1, 6, 36 and 216 times round the
  // domain, each a third the radius of the last, in planes that differ
  // from one wheel to the next. Each turns faster than the wheels it rides
  // on, so it curls into loops; the smallest, 1/27 the size of the first,
  // pass about eleven samples each, enough that no turn between samples
  // is taken for a cusp. The flight descends about t = 0.9 from the whole
  // to one curl, 79 times closer, each frame refined to what it shows.
  {
    name: "Wheels within wheels",
    detail:
      "Four circles, each riding the last and turning six times as fast, flown into from the whole to a single curl",
    config: {
      ...base,
      format: "harmonic",
      construction: "none",
      samples: 2400,
      lines: 12,
      adaptive: true,
      adaptiveView: true,
      harmonic: {
        center: { x: 0, y: 0, z: 0 },
        terms: [
          {
            frequency: 1,
            cosine: { x: 3, y: 0, z: 0 },
            sine: { x: 0, y: 3, z: 0 },
          },
          {
            frequency: 6,
            cosine: { x: 0, y: 0, z: 1 },
            sine: { x: 1, y: 0, z: 0 },
          },
          {
            frequency: 36,
            cosine: { x: 0, y: 1 / 3, z: 0 },
            sine: { x: 0, y: 0, z: 1 / 3 },
          },
          {
            frequency: 216,
            cosine: { x: 1 / 9, y: 0, z: 0 },
            sine: { x: 0, y: 1 / 9, z: 0 },
          },
        ],
        min: 0,
        max: 2 * Math.PI,
      },
    },
    layers: { vectors: false, ellipses: false },
    // The curve alone, without the probe a study before may have left on.
    probe: { enabled: false, position: 0.5, target: "curve", across: 0.5 },
    // Each view frames the curve about t = 0.9, ever closer: the first the
    // whole, the next two the point the next wheel turns about, the last two
    // the curve itself.
    flight: {
      duration: 30,
      path: {
        style: "smooth",
        keys: [
          {
            name: "Four wheels",
            yaw: 0.3,
            pitch: 0.75,
            zoom: 1,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "Six loops",
            yaw: 0.6,
            pitch: 0.9,
            zoom: 3.2,
            panX: -1.5293,
            panY: -2.2931,
            turns: 0,
          },
          {
            name: "Thirty-six",
            yaw: 0.2,
            pitch: 0.5,
            zoom: 9.5,
            panX: -1.1922,
            panY: -1.8723,
            turns: 0,
          },
          {
            name: "Two hundred sixteen",
            yaw: -0.3,
            pitch: 0.9,
            zoom: 28,
            panX: -0.876,
            panY: -0.6004,
            turns: 0,
          },
          {
            name: "A single curl",
            yaw: 0.9,
            pitch: 0.3,
            zoom: 79.4,
            panX: -1.4445,
            panY: -2.4904,
            turns: 0,
          },
        ],
      },
    },
  },
  // Zooming toward the detail under the pointer (see zoom.ts): a helix of
  // radius 2 rising 0.7 a radian through six turns, wound with a circle of
  // radius 0.3 turning 24 times a turn in the planes through its axis. The
  // circle, at speed 7.2, outruns the helix (about 2.1), so it closes into
  // 144 loops. The wide lens looks down the axis from inside the near
  // turns, so loops stand at every depth from beside the eye to the
  // vanishing point, and each can be zoomed into, refined to the view.
  {
    name: "A corridor of loops",
    detail:
      "A helix wound with 144 loops, seen down its axis from inside; point at any loop, near or far, and zoom into it",
    config: {
      ...base,
      format: "parametric",
      construction: "none",
      samples: 2400,
      lines: 12,
      adaptive: true,
      adaptiveView: true,
      curve: {
        x: "(2 + 0.3*cos(24*t))*cos(t)",
        y: "(2 + 0.3*cos(24*t))*sin(t)",
        z: "0.7*a*t + 0.3*sin(24*t)",
        a: 1,
        min: -6 * Math.PI,
        max: 6 * Math.PI,
      },
    },
    probe: { enabled: false, position: 0.5, target: "curve", across: 0.5 },
    // Strokes taper with depth, so near loops read nearer.
    sight: {
      sheets: "opaque",
      opacity: 0.35,
      hidden: "hide",
      weight: "regular",
      depth: "taper",
    },
    projection: "wide",
    ...approach({ yaw: 0.1, pitch: 0.08, zoom: 1.6, panX: 0, panY: 0 }),
  },
  // Framing by the points between samples (engine3/refine.go, Reach): a
  // spiral turning seven times over the unit sphere from pole to pole,
  // r = 1 + 1.2a·exp(−1200(1 − cos(60t − π/10))) from the center, with a
  // seed every 2π/60. Each tip, at r = 1 + 1.2a, lies a quarter of a step
  // past one of the 300 samples, about 1/2000 wide in t, so the samples
  // and their derivatives' stencils, never nearer it than 0.004, see less
  // than 10⁻¹² of it; refinement finds every seed between samples.
  {
    name: "A dandelion clock",
    detail:
      "Sixty seeds on a spiral round a sphere, each finer than the step between samples, found by refinement and framed whole; play to grow them",
    config: {
      ...base,
      format: "parametric",
      construction: "none",
      samples: 300,
      lines: 12,
      adaptive: true,
      adaptiveView: true,
      adaptiveFrame: true,
      curve: {
        x: "(1 + 1.2*a*exp(-1200*(1 - cos(60*t - pi/10))))*sin(t/2)*cos(7*t)",
        y: "(1 + 1.2*a*exp(-1200*(1 - cos(60*t - pi/10))))*sin(t/2)*sin(7*t)",
        z: "(1 + 1.2*a*exp(-1200*(1 - cos(60*t - pi/10))))*cos(t/2)",
        a: 1,
        min: 0,
        max: 2 * Math.PI,
      },
    },
    probe: { enabled: false, position: 0.5, target: "curve", across: 0.5 },
    view: { yaw: 0.5, pitch: 0.35, zoom: 1, panX: 0, panY: 0 },
    // The seeds grow from the sphere to their full length and back,
    // framed all along as they are at full length.
    flight: {
      duration: 8,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "hold",
      animate: {
        mode: "parameters",
        tracks: [{ target: "a", from: "0", to: "1" }],
      },
      path: { style: "steady", keys: [] },
    },
  },
  // A quarter of the ellipsoid (1.5, 1, 0.7) about the meridian u = 2π,
  // seen from inside, with the probe standing between its grid samples.
  // Its umbilics lie in the plane y = 0 where sin v = √((b² − c²)/(a² −
  // c²)), v ≈ 0.5684, which falls between columns 16 and 17 of 24. The
  // probe starts on the upper umbilic at u = 2π (row 30 of 60): both
  // curvatures are −1.05, every direction is principal, and no direction
  // or circle is drawn. Played, it runs through every u at that v, its
  // circles closing to one as it nears the umbilic, and its principal
  // directions turn a quarter turn as it crosses.
  {
    name: "Through an ellipsoid's umbilic",
    detail:
      "Where both principal curvatures agree, every direction is principal; gliding through it, the principal directions turn a quarter turn",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        a: 1.5,
        b: 1,
        c: 0.7,
        // A quarter about the umbilics' meridian, open toward the view.
        uMin: (7 * Math.PI) / 4,
        uMax: (9 * Math.PI) / 4,
        vMin: -Math.PI / 2,
        vMax: Math.PI / 2,
        uSamples: 60,
        vSamples: 24,
        curves: 12,
        offset: 0,
        reach: 0,
      },
    },
    layers: { focal1: false, focal2: false },
    view: { yaw: 2, pitch: 0.36, zoom: 2, panX: 0, panY: 0 },
    probe: {
      enabled: true,
      position: 0.5,
      target: "surface",
      across: (Math.asin(Math.sqrt(0.51 / 1.76)) + Math.PI / 2) / Math.PI,
      betweenGrid: true,
    },
    flight: {
      duration: 16,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: { mode: "probe" },
      path: { style: "steady", keys: [] },
    },
  },
  // The hyperboloid x² + z² − y²/c² = 1 with c = 1.25, about the vertical,
  // as the lines (cos t − s sin t, cs, −sin t − s cos t) from s = −0.6 on a
  // ring below to s = 1.4 on a ring above. Its throat, s = 0, lies at u = 0.3 along every
  // ruling, between the grid's columns 7 and 8 of 24, and the probe stands
  // on it between samples. There the parallel and the meridian are the
  // principal directions, with κ = −1 round the throat (its circle is the
  // throat itself) and 1/c² = 0.64 along the meridian's vertex, so
  // K = −1/c² = −0.64, the most negative on each ruling. Played, the probe
  // glides once round the throat, its readout holding still.
  {
    name: "Round a hyperboloid's throat",
    detail:
      "Straight rulings between two rings pass closest to the axis on a circle, where the surface bends most sharply",
    config: {
      ...base,
      // The ring below as one harmonic, (cos t + 0.6 sin t, −0.75,
      // 0.6 cos t − sin t), so the surface closes and the probe's glide
      // loops.
      format: "harmonic",
      construction: "ruled",
      samples: 480,
      lines: 48,
      harmonic: {
        center: { x: 0, y: -0.75, z: 0 },
        terms: [
          {
            frequency: 1,
            cosine: { x: 1, y: 0, z: 0.6 },
            sine: { x: 0.6, y: 0, z: -1 },
          },
        ],
        min: 0,
        max: 2 * Math.PI,
      },
      ruled: {
        partner: "thread",
        thread: {
          x: "cos(t)-1.4*sin(t)",
          y: "1.75",
          z: "-sin(t)-1.4*cos(t)",
        },
        rate: 1,
        shift: 0,
      },
    },
    // From a little above, the probe a little to the left of the front.
    view: { yaw: 3.3, pitch: 0.3, zoom: 0.9, panX: 0, panY: 0 },
    probe: {
      enabled: true,
      position: 0.125,
      target: "surface",
      across: 0.3,
      betweenGrid: true,
      plots: "around",
    },
    flight: {
      duration: 16,
      repeat: "loop",
      pace: "steady",
      camera: "current",
      animate: { mode: "probe" },
      path: { style: "steady", keys: [] },
    },
  },
  // The Klein bottle of "A Klein bottle passing through itself", close on
  // the circle where the neck passes through the wall: centered x = 1, its
  // radius √2, in the plane z = 0. The default turn looks along the neck,
  // and the pan centers (1, 0.9, 0), inside the circle toward the eye's
  // up. Seen through, the doubled layer within the circle ends on it, and
  // each sheet runs on through it. Played, the camera draws back to the
  // whole bottle and returns.
  {
    name: "Where a Klein bottle's neck passes through its wall",
    detail:
      "Close on the circle where the neck pierces the body, each sheet running on through it: one closed, one-sided surface",
    ...approach({
      ...initialView,
      zoom: 2.2,
      panX: -0.669,
      panY: -0.799,
    }),
    config: {
      ...base,
      format: "implicit",
      implicit: {
        f: "(x^2 + y^2 + z^2 + 2*x - 1)*((x^2 + y^2 + z^2 - 2*x - 1)^2 - 8*z^2) + 16*y*z*(x^2 + y^2 + z^2 - 2*x - 1)",
        a: 1,
        level: 0,
        box: {
          xMin: -2.7,
          xMax: 3.3,
          yMin: -3.1,
          yMax: 3.1,
          zMin: -3.9,
          zMax: 3.9,
        },
        cells: 48,
        refine: 1,
        sections: { normal: { x: 1, y: 0, z: 0 }, from: 0, to: 0, count: 0 },
      },
    },
    sight: {
      sheets: "through",
      opacity: 0.4,
      hidden: "dashed",
      weight: "regular",
    },
    layers: { planes: false, box: false },
  },
  // A ring and a sphere as one level set, F = T·S: the torus T = 0 of
  // radii 2 and 0.65 about y, and the sphere S = 0 of radius 2, through
  // the ring's core circle. They cross along two circles, y = ±0.64 on
  // ρ = 1.9, near square to each other, and each is meshed whole through
  // them: the note reads two closed pieces, of genus 1 and 0. The box is
  // a little off center, so no crossing lies in a grid plane. The planes
  // across y cut the sphere in one circle and the ring in up to two.
  {
    name: "A ring through a sphere",
    detail:
      "Two surfaces in one equation, crossing along two circles: each is whole, a ring of genus 1 and a sphere of genus 0",
    view: { ...initialView, pitch: 0.32, zoom: 1.6 },
    flight: revealInPlace,
    config: {
      ...base,
      format: "implicit",
      implicit: {
        f: "((x^2 + y^2 + z^2 + 3.5775)^2 - 16*(x^2 + z^2))*(x^2 + y^2 + z^2 - 4)",
        a: 1,
        level: 0,
        box: {
          xMin: -2.93,
          xMax: 2.87,
          yMin: -2.23,
          yMax: 2.17,
          zMin: -2.91,
          zMax: 2.89,
        },
        cells: 48,
        refine: 1,
        sections: {
          normal: { x: 0, y: 1, z: 0 },
          from: -1.8,
          to: 1.8,
          count: 7,
        },
      },
    },
    sight: {
      sheets: "through",
      opacity: 0.3,
      hidden: "dashed",
      weight: "regular",
    },
    layers: { planes: false, box: false },
  },
  // The trefoil's tube, opaque, with the knot inside it drawn faint and
  // the curve probe dashed wherever the wall hides it: its point, its
  // Frenet frame and its osculating circle, whose radius is larger than
  // the tube's, so the circle leaves through the wall and returns. The
  // probe stands between samples, so it glides; played, it rides once
  // round the knot and loops.
  {
    name: "A frame riding inside a tube",
    detail:
      "Inside an opaque tube, the knot's Frenet frame and osculating circle ride round, the circle passing out through the wall and back",
    config: {
      ...base,
      construction: "canal",
      lines: 48,
      canal: { radius: 0.32, profile: "1", meridians: 4 },
    },
    view: { yaw: 0, pitch: 0.2, zoom: 1.1, panX: 0, panY: 0 },
    probe: {
      enabled: true,
      position: 0.1,
      target: "curve",
      across: 0.5,
      between: true,
    },
    sight: {
      sheets: "opaque",
      opacity: 0.35,
      hidden: "faint",
      weight: "regular",
      probe: "dashed",
    },
    flight: {
      duration: 24,
      repeat: "loop",
      pace: "steady",
      camera: "current",
      animate: { mode: "probe" },
      path: { style: "steady", keys: [] },
    },
  },
  // The whole ellipsoid (1.5, 1, 0.7), opaque, seen from outside. Its
  // normal X_u × X_v points outward, so both principal centers and both
  // normal-section circles lie inward, mostly inside the shell; the probe
  // is dashed wherever the shell hides it. It stands between grid samples
  // at the umbilics' latitude, sin v = √((b² − c²)/(a² − c²)), on
  // u ∈ [π/2, 5π/2], so played back and forth it passes both upper
  // umbilics, at u = π and 2π, where its two circles become one.
  {
    name: "Centers of curvature inside an ellipsoid",
    detail:
      "Each point's two principal circles and centers lie within the closed shell, merging into one at the umbilics",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        a: 1.5,
        b: 1,
        c: 0.7,
        uMin: Math.PI / 2,
        uMax: (5 * Math.PI) / 2,
        vMin: -Math.PI / 2,
        vMax: Math.PI / 2,
        uSamples: 96,
        vSamples: 48,
        curves: 12,
        offset: 0,
        reach: 0,
      },
    },
    layers: { focal1: false, focal2: false },
    view: { yaw: 0.88, pitch: 0.35, zoom: 1.4, panX: 0, panY: 0 },
    probe: {
      enabled: true,
      position: 0.375,
      target: "surface",
      across: (Math.asin(Math.sqrt(0.51 / 1.76)) + Math.PI / 2) / Math.PI,
      betweenGrid: true,
    },
    sight: {
      sheets: "opaque",
      opacity: 0.35,
      hidden: "hide",
      weight: "regular",
      probe: "dashed",
    },
    flight: {
      duration: 20,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: { mode: "probe" },
      path: { style: "steady", keys: [] },
    },
  },
  // The parabolic dish z = (x² + y²)/4 over [−1.5, 1.5]², a mirror under
  // parallel light tilted θ = 30° from its axis, with the light probe
  // standing between grid samples on y = 0. Its normal leans φ, tan φ =
  // x/2, and where φ = θ/2 the angle of incidence is θ/2 too, so
  // Coddington's tangential and sagittal powers agree at cos²(θ/2): the
  // light leaves along the axis, stigmatic, from x* = 2 tan 15° ≈ 0.5359,
  // between rows 32 and 33 of 48, to a focus 1/cos²15° ≈ 1.072 above it,
  // where the two caustic sheets touch. The probe opens there, seen from
  // the side, along −y and a little above, with the sheets see-through and
  // the probe dashed behind them; the representative reflected rays are
  // hidden so that the probe's own stand out. Played, it glides back and
  // forth across the dish at y = 0, its two foci parting along the caustic
  // sheets on either side and meeting again at x*.
  {
    name: "Where a tilted dish focuses sharply",
    detail:
      "Slanting light reaches a single sharp focus only where it leaves the dish along its axis; there the two caustic sheets touch",
    config: {
      ...base,
      format: "rays",
      surface: {
        ...base.surface,
        kind: "paraboloid",
        a: 0.5,
        b: 0.5,
        c: 0,
        uMin: -1.5,
        uMax: 1.5,
        vMin: -1.5,
        vMax: 1.5,
        uSamples: 48,
        vSamples: 48,
        curves: 9,
      },
      rays: { ...base.rays, azimuth: 0, elevation: -60, length: 1.6 },
    },
    layers: { reflected: false, virtual: false },
    view: { yaw: 0, pitch: -1.35, zoom: 2, panX: -0.421, panY: -0.145 },
    sight: {
      sheets: "through",
      opacity: 0.35,
      hidden: "faint",
      weight: "regular",
      probe: "dashed",
    },
    probe: {
      enabled: true,
      position: (2 * Math.tan(Math.PI / 12) + 1.5) / 3,
      target: "light",
      across: 0.5,
      betweenGrid: true,
    },
    flight: {
      duration: 16,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: { mode: "probe" },
      path: { style: "steady", keys: [] },
    },
  },
  // A seashell: spheres of radius 0.42t on the conical logarithmic spiral
  // t(cos θ, −1.1, sin θ), θ = ln(t)/a, a = 0.12, t being the distance from
  // the axis. Its axis is y, the turntable's axis. Scaling the spiral by k
  // turns it by ln(k)/a about y, so a whorl is the one before it e^{2πa} ≈
  // 2.12 times larger, and the tube, its radius in proportion to t, grows
  // with it. Samples are even in t, so every frame spreads them over the
  // shell alike, most on its outer whorls. The domain end runs from 1 to
  // e^{4πa}, two whorls on, while the camera circles the shell, looks down
  // into its spire and returns to where it began, never zoomed in past the
  // fitted framing, where fitting is whole. Every frame is fitted to the
  // views, so the shell, 4.5 times wider at the end, stays on the page;
  // two whorls on it is the shell it started as, scaled and turned twice
  // about its axis, so the last frame draws almost exactly the first.
  {
    name: "A seashell growing on its spiral",
    detail:
      "A tube swelling along a logarithmic spiral: each whorl is the last one scaled, so the shell keeps its shape as it grows",
    view: { ...initialView, yaw: 0.6, pitch: 0.35 },
    config: {
      ...base,
      format: "parametric",
      construction: "canal",
      lines: 96,
      samples: 900,
      canal: { radius: 0.42, profile: "t", meridians: 6 },
      frame: { ...base.frame, reference: { x: 0, y: 1, z: 0 } },
      curve: {
        x: "t*cos(ln(t)/a)",
        y: "-1.1*t",
        z: "t*sin(ln(t)/a)",
        a: 0.12,
        // About eight whorls in from t = 1, where the apex is under a pixel.
        min: 0.0025,
        max: 1,
      },
    },
    flight: {
      duration: 20,
      animate: {
        mode: "parameters",
        tracks: [{ target: "max", from: "1", to: "exp(0.48*pi)" }],
      },
      path: {
        style: "smooth",
        fit: true,
        keys: [
          {
            name: "From the side",
            yaw: 0.6,
            pitch: 0.35,
            zoom: 1,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "Around the aperture",
            yaw: 2.4,
            pitch: 0.1,
            zoom: 1,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "Down into the spire",
            yaw: 3.6,
            pitch: 1.3,
            zoom: 1,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "From the side again",
            yaw: 0.6,
            pitch: 0.35,
            zoom: 1,
            panX: 0,
            panY: 0,
            turns: 1,
          },
        ],
      },
    },
  },
  // The deltoid (2cos t + cos 2t, 2sin t − sin 2t) lifted by z = cos(3t)/2
  // keeps its three cusps, where r′ = 0 and r″ ≠ 0. Its tangent line turns
  // smoothly through each, so the feet of the perpendiculars from the
  // center below it trace one closed three-leaved curve.
  {
    name: "A deltoid's feet, through its cusps",
    detail:
      "Perpendicular feet on a lifted deltoid's tangents, running smoothly through all three cusps",
    view: { ...initialView, yaw: 0, pitch: 0.45 },
    flight: revealInPlace,
    config: {
      ...base,
      format: "parametric",
      construction: "tangent-foot",
      pole: { x: 0, y: 0, z: 0 },
      curve: {
        x: "2*cos(t)+cos(2*t)",
        y: "2*sin(t)-sin(2*t)",
        z: "cos(3*t)/2",
        min: -1,
        max: 2 * Math.PI - 1,
        a: 1,
      },
      samples: 1200,
      lines: 48,
    },
  },
  // The same lifted deltoid, written as its three harmonics so that it
  // closes, and its orthotomic from its center, the half-turn of the center
  // about each tangent line, threaded with a tube that runs on through the
  // three cusps of the curve beneath.
  {
    name: "A tube through a deltoid's reflections",
    detail:
      "A tube around the center's half-turns about a lifted deltoid's tangents, whole through its cusps",
    layers: { vectors: false, ellipses: false },
    view: { ...initialView, yaw: 0, pitch: 0.45 },
    flight: revealInPlace,
    config: {
      ...base,
      format: "harmonic",
      construction: "canal",
      input: "orthotomic",
      pole: { x: 0, y: 0, z: 0 },
      harmonic: {
        center: { x: 0, y: 0, z: 0 },
        terms: [
          {
            frequency: 1,
            cosine: { x: 2, y: 0, z: 0 },
            sine: { x: 0, y: 2, z: 0 },
          },
          {
            frequency: 2,
            cosine: { x: 1, y: 0, z: 0 },
            sine: { x: 0, y: -1, z: 0 },
          },
          {
            frequency: 3,
            cosine: { x: 0, y: 0, z: 0.5 },
            sine: { x: 0, y: 0, z: 0 },
          },
        ],
        min: -1,
        max: 2 * Math.PI - 1,
      },
      canal: { radius: 0.16, profile: "1", meridians: 8 },
      samples: 1200,
      lines: 72,
    },
  },
  // The lifted deltoid's tangent feet from its center, inverted in the
  // sphere of radius 1.4 about (0, 0, −1.12), on the axis level with the
  // feet at the three cusps, (0.84, 0, −1.12) and its turns by 2π/3. They
  // lie within 2% of the feet's closest approach to the center, so their
  // images lie out near the tips of three petals. Inversion is continuous
  // away from its center, and the feet run on through the cusps, so each
  // petal is whole through its cusp's image.
  {
    name: "Three petals from a deltoid's feet",
    detail:
      "A lifted deltoid's tangent feet inverted in a sphere: three petals, each running smoothly through a cusp's image",
    layers: { vectors: false, ellipses: false },
    view: { ...initialView, yaw: 0, pitch: 0.45 },
    flight: revealInPlace,
    config: {
      ...base,
      format: "harmonic",
      construction: "inversion",
      pole: { x: 0, y: 0, z: 0 },
      inversion: {
        center: { x: 0, y: 0, z: -1.12 },
        radius: 1.4,
        input: "tangent-foot",
      },
      harmonic: {
        center: { x: 0, y: 0, z: 0 },
        terms: [
          {
            frequency: 1,
            cosine: { x: 2, y: 0, z: 0 },
            sine: { x: 0, y: 2, z: 0 },
          },
          {
            frequency: 2,
            cosine: { x: 1, y: 0, z: 0 },
            sine: { x: 0, y: -1, z: 0 },
          },
          {
            frequency: 3,
            cosine: { x: 0, y: 0, z: 0.5 },
            sine: { x: 0, y: 0, z: 0 },
          },
        ],
        min: -1,
        max: 2 * Math.PI - 1,
      },
      samples: 1200,
      lines: 48,
    },
  },
  // The helix r = (2 cos t, at, 2 sin t) climbs at a constant slope, so
  // its shadow on the floor y = −3 is the circle of radius 2, and the
  // strings unwound from it cast the circle's involutes with every length
  // shortened by 2/√(4 + a²). The circle's own involutes, with the same
  // lengths, lie beside them. Played, the helix flattens to the circle
  // (a = 0) and back, and the two families close onto one.
  {
    name: "A staircase's shadow, unwinding",
    detail:
      "Strings unwound from a helix cast spirals on the floor beside the circle's own involutes, meeting them as the helix flattens",
    view: { ...initialView, yaw: 0.3, pitch: 0.6, zoom: 1.25 },
    flight: {
      duration: 12,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: {
        mode: "parameters",
        tracks: [{ target: "a", from: "1.2", to: "0" }],
      },
      path: { style: "steady", keys: [] },
    },
    config: {
      ...base,
      format: "parametric",
      construction: "involute",
      involute: {
        anchor: 0,
        offset: 0,
        family: { enabled: true, from: -3, to: 3, count: 7 },
      },
      lines: 24,
      samples: 1200,
      curve: {
        x: "2*cos(t)",
        y: "a*t",
        z: "2*sin(t)",
        a: 1.2,
        min: -Math.PI,
        max: Math.PI,
      },
      shadow: { plane: "y", at: -3 },
    },
  },
  // The trefoil's tangent feet from a pole on its axis, cast on the wall
  // z = −2.5 behind it beside the pedal of the trefoil's shadow from the
  // pole's shadow, the origin. The pedal does not see the pole's height; the
  // feet do. Played, the pole falls through the knot and the cast feet
  // swing round the fixed pedal.
  {
    name: "A trefoil's feet and their shadow",
    detail:
      "The feet of perpendiculars on a trefoil's tangents, cast on the wall behind it beside the pedal of the knot's shadow",
    view: { ...initialView, yaw: 0.3, pitch: 0.7, zoom: 1.15 },
    flight: {
      duration: 12,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: {
        mode: "parameters",
        tracks: [{ target: "poleZ", from: "2", to: "-2" }],
      },
      path: { style: "steady", keys: [] },
    },
    config: {
      ...base,
      construction: "tangent-foot",
      pole: { x: 0, y: 0, z: 2 },
      lines: 36,
      shadow: { plane: "z", at: -2.5 },
    },
  },
  // A ring of radius 2 rippling five times up and down by a, inverted in
  // the sphere of radius 1.5 about (0.6, 0, 0). Its shadow on the floor
  // y = −2.5 is the circle, whose inversion in the circle about (0.6, 0) is another
  // circle; the image's shadow ripples about it wherever the ring leaves
  // the center's height. Played, the ripples die away and the two meet.
  {
    name: "A rippling ring, inverted, and its shadow",
    detail:
      "A ring's image in a sphere casts a rippling loop around the circle inversion of its shadow, settling onto it as the ring flattens",
    view: { ...initialView, yaw: 0.3, pitch: 0.6, zoom: 1.2 },
    flight: {
      duration: 12,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: {
        mode: "parameters",
        tracks: [{ target: "a", from: "0.8", to: "0" }],
      },
      path: { style: "steady", keys: [] },
    },
    config: {
      ...base,
      format: "parametric",
      construction: "inversion",
      inversion: {
        center: { x: 0.6, y: 0, z: 0 },
        radius: 1.5,
        input: "base",
      },
      lines: 36,
      samples: 1200,
      curve: {
        x: "2*cos(t)",
        y: "a*sin(5*t)",
        z: "2*sin(t)",
        a: 0.8,
        min: 0,
        max: 2 * Math.PI,
      },
      shadow: { plane: "y", at: -2.5 },
    },
  },
  // A circle of radius 2 standing in the plane y = 0, tilted by a about
  // the x axis, with the pole on it at (2, 0, 0). Its tangent feet lie in
  // its own plane, where they trace the circle's cardioid; on the floor
  // y = −2.5 the cardioid casts a squashed copy. The circle's shadow is an
  // ellipse, whose pedal from the pole's shadow is another curve: a pedal
  // does not survive a squash. The grid shows the floor face on: the
  // ellipse's pedal with its feet as the 2D notebook draws them, the cast
  // cardioid, and the two over each other. Played, the circle lies flat and
  // the two become one cardioid.
  {
    name: "A tilting circle's cardioid, face on",
    detail:
      "Beside the 3D drawing, the floor seen face on: the pedal of a circle's shadow and the shadow of its cardioid, meeting as the circle lies flat",
    view: { ...initialView, yaw: 0.3, pitch: 0.6, zoom: 1.2 },
    flight: {
      duration: 12,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: {
        mode: "parameters",
        tracks: [{ target: "a", from: "0.9", to: "0" }],
      },
      path: { style: "steady", keys: [] },
    },
    config: {
      ...base,
      format: "parametric",
      construction: "tangent-foot",
      pole: { x: 2, y: 0, z: 0 },
      lines: 36,
      samples: 1200,
      curve: {
        x: "2*cos(t)",
        y: "2*sin(t)*sin(a)",
        z: "2*sin(t)*cos(a)",
        a: 0.9,
        min: 0,
        max: 2 * Math.PI,
      },
      shadow: { plane: "y", at: -2.5, grid: true },
    },
  },
  // A three-petaled rose of radius 2 on the floor's plane y = 0, rippling
  // across it by a, and its orthotomic from the pole (0.5, 0, 0.3): the pole
  // reflected in each tangent line. On the floor y = −2.5 the grid shows,
  // face on, the 2D orthotomic of the rose's shadow with its mirror lines,
  // the shadow of the 3D orthotomic, and both together. Played, the ripple
  // dies away and the two orthotomics close onto one.
  {
    name: "A rippling rose's mirror images, face on",
    detail:
      "Beside the 3D drawing, a rose's shadow seen face on with its 2D orthotomic and the shadow of its 3D one, closing together as the rose flattens",
    view: { ...initialView, yaw: 0.3, pitch: 0.6, zoom: 1.2 },
    flight: {
      duration: 12,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: {
        mode: "parameters",
        tracks: [{ target: "a", from: "0.4", to: "0" }],
      },
      path: { style: "steady", keys: [] },
    },
    config: {
      ...base,
      format: "parametric",
      construction: "orthotomic",
      pole: { x: 0.5, y: 0, z: 0.3 },
      lines: 36,
      samples: 1200,
      curve: {
        x: "2*cos(3*t)*cos(t)",
        y: "a*sin(6*t)",
        z: "2*cos(3*t)*sin(t)",
        a: 0.4,
        min: 0,
        max: Math.PI,
      },
      shadow: { plane: "y", at: -2.5, grid: true },
    },
  },
  // The ellipsoid (1.5, 1, 0.7) of "An ellipsoid's parallel surface",
  // whole, drawn only by its parameter curves, and offset inward with its
  // cuspidal edges located: where d is one of the ellipsoid's radii of
  // curvature, the offset meets that focal sheet and folds back sharply.
  // The radii are smallest at the ends of the long axis, c²/a ≈ 0.33 and
  // b²/a ≈ 0.67, then c²/b = 0.49 at (0, ±1, 0). At d = −1.2 the offset
  // is a cushion bounded by four closed edges: two on focal sheet 1
  // ringing the ends of the long axis, two on sheet 2 round the short axis.
  // As d sweeps to −0.35 the first pair vanishes at d ≈ −0.67, and the
  // second closes in on the equator, reconnects at (0, ±1, 0) at d = −0.49
  // into two rings round the ends of the long axis, and shrinks toward
  // them.
  {
    name: "The cuspidal edges of a parallel surface",
    detail:
      "An ellipsoid offset inward folds sharply along curves where the offset equals a radius of curvature",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        a: 1.5,
        b: 1,
        c: 0.7,
        uMin: 0,
        uMax: 2 * Math.PI,
        vMin: -Math.PI / 2,
        vMax: Math.PI / 2,
        uSamples: 96,
        vSamples: 96,
        curves: 12,
        offset: -1.2,
        reach: 0,
        edges: true,
      },
    },
    layers: { surface: false, focal1: false, focal2: false },
    view: { yaw: 0.3, pitch: 1, zoom: 1.6, panX: 0, panY: 0 },
    sight: {
      sheets: "through",
      opacity: 0.45,
      hidden: "faint",
      weight: "regular",
    },
    flight: {
      duration: 14,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: {
        mode: "parameters",
        tracks: [{ target: "surfaceOffset", from: "-1.2", to: "-0.35" }],
      },
      path: { style: "steady", keys: [] },
    },
  },
  // The ellipsoid (1.5, b, 0.7), whole, with its ridges located: where a
  // principal curvature is extremal along its own line of curvature. They
  // are its three principal sections, in its planes of symmetry: the
  // equator and the ellipse x = 0 (split by the poles) whole, and the
  // ellipse y = 0 broken at the four umbilics it holds, where its ridge
  // passes from κ₂ (toward the poles) to κ₁ (round the ends of the long
  // axis). Over each ridge its focal sheet folds back in a gold cuspidal
  // edge, which lies in the same plane. Both sheets and the shell are seen
  // through. As b sweeps from 1.25 to 0.85 the umbilics slide down from
  // near the poles toward the ends of the long axis, the κ₂ arcs of y = 0
  // lengthen as the κ₁ arcs shorten, and the first sheet stretches into a
  // tall spindle whose rim is the fold over the ridge x = 0.
  {
    name: "The ridges of an ellipsoid",
    detail:
      "Where a curvature is extremal along its own line, the sheet of centers above folds back in a cuspidal edge",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        a: 1.5,
        b: 1.25,
        c: 0.7,
        uMin: 0,
        uMax: 2 * Math.PI,
        vMin: -Math.PI / 2,
        vMax: Math.PI / 2,
        uSamples: 96,
        vSamples: 96,
        curves: 12,
        offset: 0,
        reach: 0,
        ridges: true,
      },
    },
    layers: { curves: false },
    view: { ...initialView, zoom: 1.2, panX: 0, panY: 0 },
    sight: {
      sheets: "through",
      opacity: 0.35,
      hidden: "faint",
      weight: "regular",
    },
    flight: {
      duration: 16,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: {
        mode: "parameters",
        tracks: [{ target: "surfaceB", from: "1.25", to: "0.85" }],
      },
      path: { style: "steady", keys: [] },
    },
  },
  // Light falling straight down into a dish cut from the ellipsoid
  // (1.5, b, 1), within 47° of its lowest point, mirrored on its inside.
  // Its radii of curvature there differ, so the light gathers on two
  // caustic sheets rather than at a focus, and each sheet folds back along
  // cuspidal edges over the dish's planes of symmetry: caustic 1 over
  // y = 0 and caustic 2 over x = 0, each split by the pole, where the
  // chart has no normal. The sheets are seen through, the incident rays
  // hidden, and each reflected ray stops at the first caustic it reaches.
  // As b sweeps from 1 to 1.4 and back, two stigmatic points, where the
  // sheets touch, enter the dish at its rim (b ≈ 1.03) and slide toward
  // its center along y = 0, and the fold over y = 0 passes from caustic 1
  // to caustic 2 at each, while both sheets shrink toward the axis.
  {
    name: "An astigmatic dish's folded caustics",
    detail:
      "Light falling into a dish with unequal curvatures gathers on two caustic sheets, each folding back sharply along its cuspidal edges",
    config: {
      ...base,
      format: "rays",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        a: 1.5,
        b: 1,
        c: 1,
        reverse: true,
        uMin: 0,
        uMax: 2 * Math.PI,
        vMin: -Math.PI / 2,
        vMax: -0.75,
        uSamples: 120,
        vSamples: 60,
        curves: 9,
      },
      rays: { ...base.rays, length: 1.2, stop: true, edges: true },
    },
    layers: { incident: false },
    view: { ...initialView, yaw: 0.5, pitch: 0.3, zoom: 1.1 },
    sight: {
      sheets: "through",
      opacity: 0.35,
      hidden: "faint",
      weight: "regular",
    },
    flight: {
      duration: 16,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: {
        mode: "parameters",
        tracks: [{ target: "surfaceB", from: "1", to: "1.4" }],
      },
      path: { style: "steady", keys: [] },
    },
  },
  {
    name: "Conic sections cut from a cone of light",
    detail:
      "A glass ellipsoid gathers a beam through its far focus into a cone of light; a screen turning beneath it catches an ellipse, a parabola, then a hyperbola",
    config: {
      ...base,
      format: "rays",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        // Descartes' lens, as in A glass ellipsoid focusing a beam, over its
        // whole upper cap: the light leaves the far focus, 1 below the
        // center, in a round cone about 44° wide.
        a: 1.5 * Math.sqrt(5 / 9),
        b: 1.5 * Math.sqrt(5 / 9),
        c: 1.5,
        uMin: 0,
        uMax: 2 * Math.PI,
        vMin: 0.1,
        vMax: Math.PI / 2,
        uSamples: 216,
        vSamples: 60,
        curves: 9,
      },
      rays: {
        ...base.rays,
        interaction: "refract",
        length: 2.9,
        // A screen 0.8 past the focus, turned about x: the cone meets it
        // in an ellipse up to 46°, a parabola there, a hyperbola beyond.
        receiver: {
          plane: "z",
          at: -1.8,
          c1: 0,
          c2: 0,
          size: 4,
          bins: 200,
          tilt: 20,
        },
      },
    },
    layers: { incident: false },
    // From in front and above, with z upright enough that the screen is
    // seen leaning away beneath the lens.
    view: {
      ...initialView,
      yaw: -0.45,
      pitch: -1,
      zoom: 1.3,
      panX: -1,
      panY: 1.4,
    },
    sight: {
      sheets: "opaque",
      opacity: 0.35,
      hidden: "faint",
      weight: "regular",
    },
    flight: {
      duration: 12,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: {
        mode: "parameters",
        tracks: [{ target: "receiverTilt", from: "20", to: "75" }],
      },
      path: { style: "steady", keys: [] },
    },
  },
  // Four logarithmic spirals shrink toward a fixed seed at the origin.
  // Lengths are in units of 2^-40; the reveal keeps this opening view.
  {
    name: "Spirals into a tiny sink",
    detail:
      "Four paths wind toward a fixed fifth seed, at a scale of 2⁻⁴⁰ units",
    flight: revealInPlace,
    config: {
      ...base,
      format: "field",
      construction: "none",
      allPaths: true,
      samples: 720,
      lines: 24,
      length: 0.5 * 2 ** -40,
      // Inactive construction lengths use the same units as the seeds.
      canal: { ...base.canal, radius: 2 ** -44 },
      frame: { ...base.frame, width: 2 ** -44, offset: 2 ** -44 },
      coil: { ...base.coil, radius: 2 ** -44 },
      unwinding: { ...base.unwinding, offset: 2 ** -40 },
      involute: {
        ...base.involute,
        family: { ...base.involute.family, from: -(2 ** -40), to: 2 ** -40 },
      },
      inversion: { ...base.inversion, radius: 2 ** -40 },
      pole: { x: 2 ** -40, y: 0, z: 2 ** -40 },
      ruled: {
        ...base.ruled,
        thread: { x: "2^-40*cos(t)", y: "2^-40*sin(t)", z: "2^-40" },
      },
      field: {
        x: "-a*x-y",
        y: "x-a*y",
        z: "-a*z",
        seeds: [
          { x: 2 ** -40, y: 0, z: 2 ** -41 },
          { x: 0, y: 2 ** -40, z: -(2 ** -41) },
          { x: -(2 ** -40), y: 0, z: 2 ** -41 },
          { x: 0, y: -(2 ** -40), z: -(2 ** -41) },
          { x: 0, y: 0, z: 0 },
        ],
        escape: 4 * 2 ** -40,
        min: 0,
        max: 6 * Math.PI,
        a: 0.12,
      },
    },
  },
  // Face-on to a glass cap's receiver, looking into its bright circular
  // fold. The screen starts at z = -1.9 and moves down to -2.05 while
  // the camera holds this opening view; the still refines to the page.
  {
    name: "A glass dome's luminous ring, close up",
    detail:
      "A bright circular fold of refracted light, watched closely as the screen passes through it",
    config: {
      ...base,
      format: "rays",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        a: 1.5,
        b: 1.5,
        c: 1.5,
        uMin: 0,
        uMax: 2 * Math.PI,
        vMin: 0.6,
        vMax: Math.PI / 2,
        uSamples: 150,
        vSamples: 60,
        curves: 9,
      },
      rays: {
        ...base.rays,
        interaction: "refract",
        length: 3.2,
        receiver: {
          plane: "z",
          at: -1.9,
          c1: 0,
          c2: 0,
          size: 0.5,
          bins: 64,
          refine: 2,
          refineView: true,
        },
      },
    },
    view: { yaw: 0, pitch: 0, zoom: 12, panX: 0, panY: 0 },
    layers: {
      surface: false,
      curves: false,
      focal1: false,
      focal2: false,
      incident: false,
      reflected: false,
      virtual: false,
    },
    flight: {
      duration: 12,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: {
        mode: "parameters",
        tracks: [{ target: "receiverAt", from: "-1.9", to: "-2.05" }],
      },
      path: { style: "steady", keys: [] },
    },
  },
  // Six equally spaced seeds climb two turns about y. Each helix has its
  // own narrow tube; Play reveals all six together in this opening view.
  {
    name: "Six currents braided into a tower",
    detail:
      "Six seeds climb a vortex, each wrapped in its own tube, weaving a hollow tower",
    // Look from (3, 2, 5), with y upright and both sides of the braid visible.
    view: {
      yaw: -Math.atan2(3, 5),
      pitch: Math.atan2(2, Math.hypot(3, 5)),
      zoom: 1.15,
      panX: 0,
      panY: 0,
    },
    layers: { arrows: false, circles: false, frames: false, seam: false },
    flight: revealInPlace,
    config: {
      ...base,
      format: "field",
      construction: "canal",
      allPaths: true,
      samples: 960,
      lines: 48,
      canal: { radius: 0.07, profile: "1", meridians: 2 },
      field: {
        x: "-z",
        y: "a",
        z: "x",
        seeds: [
          [1.2, 0],
          [0.6, 0.6 * Math.sqrt(3)],
          [-0.6, 0.6 * Math.sqrt(3)],
          [-1.2, 0],
          [-0.6, -0.6 * Math.sqrt(3)],
          [0.6, -0.6 * Math.sqrt(3)],
        ].map(([x, z]) => ({
          x,
          y: -Math.PI / 2,
          z,
        })),
        escape: 10,
        min: 0,
        max: 4 * Math.PI,
        a: 0.25,
      },
    },
  },
  // Six equal pursuers start on an alternating high/low crown. Every path
  // carries a tangent ribbon and casts its own shadow onto y = -1.1.
  // Play reveals the six ribbons and their shadows in the opening view.
  {
    name: "A crown chasing six shadows",
    detail:
      "Six pursuers curl inward with six tangent ribbons, their spirals traced again on the floor",
    // Look from (3, 4, 5), down onto the crown and its horizontal shadow plane.
    view: {
      yaw: -Math.atan2(3, 5),
      pitch: Math.atan2(4, Math.hypot(3, 5)),
      zoom: 1.15,
      panX: 0,
      panY: 0,
    },
    layers: { polygons: false },
    flight: revealInPlace,
    config: {
      ...base,
      format: "pursuit",
      construction: "developable",
      allPaths: true,
      length: 0.3,
      samples: 960,
      lines: 24,
      pursuit: {
        pursuers: [
          [1.4, 0],
          [0.7, 0.7 * Math.sqrt(3)],
          [-0.7, 0.7 * Math.sqrt(3)],
          [-1.4, 0],
          [-0.7, -0.7 * Math.sqrt(3)],
          [0.7, -0.7 * Math.sqrt(3)],
        ].map(([x, z], k) => ({
          x,
          y: k % 2 === 0 ? 0.55 : -0.55,
          z,
          speed: 1,
        })),
        capture: 0.005,
        min: 0,
        max: 2.5,
      },
      shadow: { plane: "y", at: -1.1, allPaths: true },
    },
  },
  // A beam falls straight down through a glass monkey saddle,
  // z = 1.2(u³ − 3uv²). Its flat point turns the light least, so focal
  // distances grow toward the center and a level screen catches three
  // cusped folds, a deltoid that shrinks as the screen sinks from 1.6 to 3
  // below. 960 bins, each cell split up to twice where its light lands
  // coarsely.
  {
    name: "A deltoid of light beneath a monkey saddle",
    detail:
      "A glass monkey saddle bends a beam into three cusped folds of light, which close in as the screen beneath it sinks",
    config: {
      ...base,
      format: "rays",
      surface: {
        ...base.surface,
        kind: "monkey",
        a: 1.2,
        b: 0,
        c: 0,
        uMin: -0.5,
        uMax: 0.5,
        vMin: -0.5,
        vMax: 0.5,
        uSamples: 120,
        vSamples: 120,
        curves: 9,
      },
      rays: {
        ...base.rays,
        interaction: "refract",
        length: 1.6,
        receiver: {
          plane: "z",
          at: -1.6,
          c1: 0,
          c2: 0,
          size: 1.2,
          bins: 960,
          refine: 2,
        },
      },
    },
    view: { yaw: 0, pitch: 0, zoom: 5.5, panX: 0, panY: 0 },
    layers: {
      surface: false,
      curves: false,
      focal1: false,
      focal2: false,
      incident: false,
      reflected: false,
      virtual: false,
    },
    sight: {
      sheets: "opaque",
      opacity: 0.35,
      hidden: "faint",
      weight: "regular",
    },
    flight: {
      duration: 12,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: {
        mode: "parameters",
        tracks: [{ target: "receiverAt", from: "-1.6", to: "-3" }],
      },
      path: { style: "steady", keys: [] },
    },
  },
  // Sixteen geodesics leave one point of the outer equator of the ring
  // torus R = 2, r = 0.8, within 15° of 65° from the parallel. Each keeps
  // Clairaut's ρ cos ψ = 2.8 cos β: a thread whose constant exceeds
  // R − r = 1.2 (β below about 64.6°) turns back before the inner equator
  // and weaves a band round the outside, and one below it winds through the
  // hole, so the fan straddles the two. Play reveals every thread along its
  // arc length together; the eighth, at 64.1°, is selected.
  {
    name: "Threads finding their way around a torus",
    detail:
      "Nearby directions part: some weave a band outside, others wind through the hole",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        uSamples: 96,
        vSamples: 48,
        reach: 0,
        geodesics: {
          u: 0,
          v: 0,
          direction: 65,
          spread: 30,
          count: 16,
          length: 60,
          samples: 2000,
          selected: 8,
        },
      },
    },
    layers: { curves: false, focal1: false, focal2: false },
    sight: {
      sheets: "through",
      opacity: 0.35,
      hidden: "faint",
      weight: "regular",
    },
    // The torus's second focal sheet, its axis, sets the bounds; the
    // threads fill the view.
    view: { ...initialView, zoom: 2.3, panX: 0, panY: 0 },
    flight: { ...revealInPlace, duration: 14 },
  },
  // The same torus without its surface: a ring of 32 geodesics from one
  // point of the outer equator, each 30 long, every direction at once. The
  // threads near the parallel stay in the outer band, the steep ones wind
  // through the hole, and between them the textile thickens where threads
  // turn back.
  {
    name: "A torus woven from one point",
    detail:
      "Thirty-two geodesics in every direction, drawn without the surface",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        uSamples: 96,
        vSamples: 48,
        reach: 0,
        geodesics: {
          u: 0,
          v: 0,
          direction: 0,
          spread: 360,
          count: 32,
          length: 30,
          samples: 1500,
          selected: 1,
        },
      },
    },
    layers: {
      surface: false,
      curves: false,
      normals: false,
      focal1: false,
      focal2: false,
    },
    // The torus's second focal sheet, its axis, sets the bounds; the
    // threads fill the view.
    view: { ...initialView, zoom: 2.3, panX: 0, panY: 0 },
    flight: { ...revealInPlace, duration: 12 },
  },
  // Thirteen great circles of a sphere of radius 1.2 leave the equator at
  // u = 0 within 60° of north, each one whole turn, 2πr, long. Every one
  // passes through the antipode (−1.2, 0, 0) halfway round and closes on
  // its start; the selected middle one, due north, runs over both poles.
  {
    name: "Great circles through a pole",
    detail:
      "A fan of great circles from one point meets again at its antipode and closes",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        a: 1.2,
        b: 1.2,
        c: 1.2,
        uMin: 0,
        uMax: 2 * Math.PI,
        vMin: -Math.PI / 2,
        vMax: Math.PI / 2,
        uSamples: 72,
        vSamples: 36,
        reach: 0,
        geodesics: {
          u: 0,
          v: 0,
          direction: 90,
          spread: 120,
          count: 13,
          length: 2 * Math.PI * 1.2,
          samples: 720,
          selected: 7,
        },
      },
    },
    layers: { curves: false, focal1: false, focal2: false },
    sight: {
      sheets: "through",
      opacity: 0.35,
      hidden: "faint",
      weight: "regular",
    },
    flight: { ...revealInPlace, duration: 10 },
  },
  // An arrow carried around the octant triangle of the unit sphere, from
  // (1, 0, 0) to (0, 1, 0), (0, 0, 1) and back along quarter great circles.
  // It leaves along the first side, +y, keeps whatever it arrives with at
  // each corner, and comes home along +z: turned +π/2, the octant's area
  // times the curvature. Twelve reference arrows, four to a side, show it
  // carried parallel; the fan's one thread, a whole great circle that the
  // study needs, is hidden. The view looks down the diagonal (1, 1, 1),
  // and the reveal holds the returned arrow beside the first.
  {
    name: "The arrow that came home turned",
    detail:
      "Carried around a spherical triangle without turning, an arrow returns rotated a quarter turn",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        a: 1,
        b: 1,
        c: 1,
        uMin: 0,
        uMax: 2 * Math.PI,
        vMin: -Math.PI / 2,
        vMax: Math.PI / 2,
        uSamples: 72,
        vSamples: 36,
        reach: 0,
        geodesics: {
          u: 0,
          v: 0,
          direction: 0,
          spread: 0,
          count: 1,
          length: 2 * Math.PI,
          samples: 720,
          selected: 1,
          transport: { path: "triangle", angle: 0, size: 0.33, arrows: 12 },
        },
      },
    },
    layers: {
      curves: false,
      focal1: false,
      focal2: false,
      threads: false,
      selected: false,
    },
    sight: {
      sheets: "through",
      opacity: 0.35,
      hidden: "faint",
      weight: "regular",
    },
    view: { ...initialView, yaw: -0.785, pitch: 0.615, zoom: 1 },
    flight: { ...revealInPlace, duration: 12 },
  },
  // An arrow carried along one thread winding through a torus's hole, at a
  // right angle to it. Along a geodesic a carried arrow keeps its angle to
  // the path, so it turns in space only as the thread does. The thread's
  // 38 units end on the side of the tube facing the view, so the arrow
  // finishes in sight.
  {
    name: "An arrow carried along a torus thread",
    detail:
      "Along a geodesic a carried arrow keeps its angle to the path while turning in space",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        uSamples: 96,
        vSamples: 48,
        reach: 0,
        geodesics: {
          u: 0,
          v: 0,
          direction: 50,
          spread: 0,
          count: 1,
          length: 38,
          samples: 1900,
          selected: 1,
          transport: { path: "thread", angle: 90, size: 0.5, arrows: 24 },
        },
      },
    },
    layers: { curves: false, focal1: false, focal2: false, threads: false },
    sight: {
      sheets: "through",
      opacity: 0.35,
      hidden: "faint",
      weight: "regular",
    },
    view: { ...initialView, zoom: 2.3, panX: 0, panY: 0 },
    flight: { ...revealInPlace, duration: 14 },
  },
  // An arrow carried round a five-pointed star of great-circle arcs on the
  // unit sphere: its vertices at latitude π/4, every 144° of longitude, so
  // each side skips a point. The star winds twice round its middle
  // pentagon and once round each point, so the signed area it encloses,
  // counted with those turns, is 1.166 (Gauss–Bonnet: 4π less the turns
  // at its five corners), and the arrow, leaving along the first side,
  // comes home turned by that many radians, +66.8°. Fifteen reference
  // arrows, three to a side, show it carried parallel; each side's
  // chevron shows the way round, counterclockwise seen from above. The
  // fan's one thread, which the study needs, is hidden. The view looks
  // down on the pole from 0.3 rad toward +y, the star nearly face on, and
  // the reveal holds the returned arrow beside the first.
  {
    name: "An arrow carried round a spherical star",
    detail:
      "A star of great-circle arcs winds twice round its middle, and turns the arrow by the area it winds",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        a: 1,
        b: 1,
        c: 1,
        uMin: 0,
        uMax: 2 * Math.PI,
        vMin: -Math.PI / 2,
        vMax: Math.PI / 2,
        uSamples: 72,
        vSamples: 36,
        reach: 0,
        geodesics: {
          u: 0,
          v: 0,
          direction: 0,
          spread: 0,
          count: 1,
          length: 2 * Math.PI,
          samples: 1500,
          selected: 1,
          transport: {
            path: "polygon",
            angle: 0,
            size: 0.3,
            arrows: 15,
            vertices: starVertices(Math.PI / 4),
          },
        },
      },
    },
    layers: {
      curves: false,
      focal1: false,
      focal2: false,
      threads: false,
      selected: false,
    },
    sight: {
      sheets: "through",
      opacity: 0.35,
      hidden: "faint",
      weight: "regular",
    },
    view: { ...initialView, yaw: 0, pitch: 0.3, zoom: 1 },
    flight: { ...revealInPlace, duration: 15 },
  },
  // The same star while its points spread from latitude π/3 toward π/9.
  // The area it winds grows from 0.448 to 4.456, and the arrow's turn with
  // it, from +25.7° past a half turn, near latitude 27°, to −104.7°: the
  // area less a whole turn. The arrow stands where it came home, beside
  // the first reference arrow.
  {
    name: "A star's turn growing with its area",
    detail:
      "As a spherical star spreads toward the equator, the arrow carried round it comes home turned further",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        a: 1,
        b: 1,
        c: 1,
        uMin: 0,
        uMax: 2 * Math.PI,
        vMin: -Math.PI / 2,
        vMax: Math.PI / 2,
        uSamples: 72,
        vSamples: 36,
        reach: 0,
        geodesics: {
          u: 0,
          v: 0,
          direction: 0,
          spread: 0,
          count: 1,
          length: 2 * Math.PI,
          samples: 1500,
          selected: 1,
          transport: {
            path: "polygon",
            angle: 0,
            size: 0.3,
            arrows: 5,
            vertices: starVertices(Math.PI / 3),
          },
        },
      },
    },
    layers: {
      curves: false,
      focal1: false,
      focal2: false,
      threads: false,
      selected: false,
    },
    sight: {
      sheets: "through",
      opacity: 0.35,
      hidden: "faint",
      weight: "regular",
    },
    view: { ...initialView, yaw: 0, pitch: 0.3, zoom: 1 },
    flight: {
      duration: 12,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: {
        mode: "parameters",
        tracks: [1, 2, 3, 4, 5].map((k) => ({
          target: `vertex${k}V` as const,
          from: "pi/3",
          to: "pi/9",
        })),
      },
      path: { style: "steady", keys: [] },
    },
  },
  // A short film over one torus study. Nine geodesics 40 long leave one
  // point of the outer equator of the ring torus R = 2, r = 0.8, at
  // 44°–56° from the parallel, an arrow carried at a right angle along the
  // middle one. Each keeps Clairaut's ρ cos ψ = 2.8 cos β, which for every
  // one of them exceeds R − r = 1.2, so the fan turns back before the
  // inner equator and weaves a band round the outside. The fan thins to
  // its middle thread, which turns steeper: at 62° it still turns back, at
  // 64.4° (just short of arccos(3/7) ≈ 64.6°) it hugs the inner equator,
  // and at 67° it winds through the hole, which the camera circles once
  // before the fan returns.
  {
    name: "Threads that find the hole",
    detail:
      "A fan of geodesics weaves round a torus; one thread turns steeper until it slips through the hole",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        uSamples: 96,
        vSamples: 48,
        reach: 0,
        geodesics: {
          u: 0,
          v: 0,
          direction: 50,
          spread: 12,
          count: 9,
          length: 40,
          samples: 2000,
          selected: 5,
          transport: { path: "thread", angle: 90, size: 0.45, arrows: 12 },
        },
      },
    },
    layers: { curves: false, focal1: false, focal2: false },
    sight: {
      sheets: "through",
      opacity: 0.35,
      hidden: "faint",
      weight: "regular",
    },
    view: { ...initialView, zoom: 2.3, panX: 0, panY: 0 },
    flight: {
      duration: 25,
      path: { style: "steady", keys: [] },
      phrase: {
        target: "geodesicDirection",
        opening: 0,
        phases: [
          {
            name: "Threads leave one point",
            duration: 5,
            pace: "ease",
            reveal: 1,
          },
          {
            name: "Follow one thread",
            duration: 3,
            pace: "ease",
            layers: { threads: false, references: false },
            view: {
              yaw: 0.3,
              pitch: 0.95,
              zoom: 2.3,
              panX: 0,
              panY: 0,
              turns: 0,
            },
          },
          {
            name: "It turns back nearer the hole",
            duration: 4,
            pace: "ease",
            key: "62",
          },
          {
            name: "Onto the inner equator",
            duration: 3,
            pace: "ease",
            key: "64.4",
          },
          { name: "Through the hole", duration: 2, pace: "ease", key: "67" },
          {
            name: "All the way round",
            duration: 4,
            pace: "ease",
            view: {
              yaw: 0.3,
              pitch: 0.95,
              zoom: 2.3,
              panX: 0,
              panY: 0,
              turns: 1,
            },
          },
          {
            name: "Back to the fan",
            duration: 4,
            pace: "ease",
            key: "50",
            layers: { threads: true, references: true },
            view: "entry",
          },
        ],
      },
    },
  },
  // A helicoid's stair, u in [−0.85π, 0.85π] and v in [−1.2, 1.2], bent
  // through the associated family into a catenoid's neck and back: the
  // associate angle θ runs from 0 to π/2. Every angle has the metric
  // E = G = cosh²v, F = 0, so each of the grid's 25 curves each way keeps
  // its length while the surface moves. A whole turn would cross itself
  // near the neck (θ above about 1.06, where a sheet meets its mirror
  // image in v a turn away; see docs/mathematics.md), so the patch spans
  // 1.7π of u, under the 1.78π that v ±1.2 allows, and the neck keeps an
  // open slit: the patch's two ends, never joined. Seen from a little
  // above, the axis upright.
  {
    name: "A staircase becoming a throat",
    detail:
      "A helicoid bends into a catenoid; every grid curve keeps its length",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "helicoid-catenoid",
        a: 1,
        b: 0,
        c: 0,
        uMin: -0.85 * Math.PI,
        uMax: 0.85 * Math.PI,
        vMin: -1.2,
        vMax: 1.2,
        uSamples: 96,
        vSamples: 48,
        curves: 25,
        offset: 0,
        reach: 0,
      },
    },
    view: { ...initialView, yaw: 0.6, pitch: -1.15, zoom: 1, panX: 0, panY: 0 },
    flight: {
      duration: 12,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: {
        mode: "parameters",
        tracks: [{ target: "surfaceB", from: "0", to: "pi/2" }],
      },
      path: { style: "steady", keys: [] },
    },
  },
  // One side of the stair, v in [0, 1.6] over a whole turn, u in [−π, π]:
  // a spiral ramp whose inner edge is the axis. Bent through the family it
  // opens into a funnel, the half of a catenoid above its waist, whose
  // circle the ramp's inner edge becomes (radius sin θ). With v on one
  // side a sheet has no mirror image to meet, so the ramp never crosses
  // itself; its two ends meet only at π/2, along one meridian, unjoined.
  {
    name: "A spiral ramp opening into a funnel",
    detail:
      "One side of the stair bends into half a neck, its edge on the axis becoming the waist",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "helicoid-catenoid",
        a: 1,
        b: 0,
        c: 0,
        uMin: -Math.PI,
        uMax: Math.PI,
        vMin: 0,
        vMax: 1.6,
        uSamples: 120,
        vSamples: 32,
        curves: 21,
        offset: 0,
        reach: 0,
      },
    },
    view: { ...initialView, yaw: 0.4, pitch: -0.7, zoom: 1, panX: 0, panY: 0 },
    flight: {
      duration: 12,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: {
        mode: "parameters",
        tracks: [{ target: "surfaceB", from: "0", to: "pi/2" }],
      },
      path: { style: "steady", keys: [] },
    },
  },
  // Half a turn of the stair, u in [−0.45π, 0.45π] and v in [−1.2, 1.2],
  // as a mirror lit straight down on the side its reversed normal faces
  // (v > 0), each ray stopped at its first caustic point. A vertical line
  // meets the full helicoid every half turn, so a span below π leaves no
  // step above another: at every angle nothing drawn is in shadow or
  // blocked (engine3 TestMinimalOpticsPresetsShadowFree). Play bends it
  // through the family, θ from 0 to π/2 and back: the real caustic, a
  // ribbon wrapping the half turn, gathers onto the axis below the
  // opening throat, as the catenoid's inside focuses axial light.
  {
    name: "A half-turn mirror opening into a throat",
    detail:
      "Light from above falls on half a turn of the stair and gathers on the axis as it bends into a neck",
    config: {
      ...base,
      format: "rays",
      surface: {
        ...base.surface,
        kind: "helicoid-catenoid",
        a: 1,
        b: 0,
        c: 0,
        uMin: -0.45 * Math.PI,
        uMax: 0.45 * Math.PI,
        vMin: -1.2,
        vMax: 1.2,
        uSamples: 120,
        vSamples: 60,
        curves: 13,
        offset: 0,
        reach: 0,
        reverse: true,
      },
      rays: {
        ...base.rays,
        azimuth: 0,
        elevation: -90,
        length: 3,
        stop: true,
      },
    },
    view: { ...initialView, yaw: 0.6, pitch: -1.15 },
    flight: {
      duration: 12,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: {
        mode: "parameters",
        tracks: [{ target: "surfaceB", from: "0", to: "pi/2" }],
      },
      path: { style: "steady", keys: [] },
    },
  },
  // Fifteen geodesics leave the helicoid's stair (u in [−0.85π, 0.85π], v
  // in [−1.2, 1.2], a patch that never crosses itself) at (−2.4, 1), aimed
  // 26.7°–73.3° below the parallel, toward the axis. Each keeps Clairaut's
  // cosh v cos ψ = cosh 1 cos β: those within about 49.6° of the parallel
  // keep a constant above 1, turn back before v = 0 (the catenoid's neck)
  // and the steeper ones cross it, so the fan parts in two; every thread
  // stops where it reaches the patch's edge. The eighth, at −50°, is
  // selected. Play bends the stair into a catenoid and back, θ from 0 to
  // π/2: every member shares the metric, so each thread keeps its route in
  // (u, v) and its length while the surface moves.
  {
    name: "A thread that keeps its way as a stair opens",
    detail:
      "Geodesics keep their route on a helicoid as it bends into a catenoid",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "helicoid-catenoid",
        a: 1,
        b: 0,
        c: 0,
        uMin: -0.85 * Math.PI,
        uMax: 0.85 * Math.PI,
        vMin: -1.2,
        vMax: 1.2,
        uSamples: 96,
        vSamples: 48,
        curves: 13,
        offset: 0,
        reach: 0,
        geodesics: {
          u: -2.4,
          v: 1,
          direction: -50,
          spread: 50,
          count: 15,
          length: 12,
          samples: 1200,
          selected: 8,
        },
      },
    },
    layers: { curves: false, focal1: false, focal2: false },
    sight: {
      sheets: "through",
      opacity: 0.35,
      hidden: "faint",
      weight: "regular",
    },
    view: { ...initialView, yaw: 0.6, pitch: -1.15, zoom: 1, panX: 0, panY: 0 },
    flight: {
      duration: 12,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: {
        mode: "parameters",
        tracks: [{ target: "surfaceB", from: "0", to: "pi/2" }],
      },
      path: { style: "steady", keys: [] },
    },
  },
  // One geodesic of the stair above, over u in [−2.67, 2.67], just inside
  // its ±0.85π: the fan's eighth, at −50°, the longest from that start. It
  // crosses the neck and would reach the edge u = 2.67 after about 5.9, so
  // it ends at 5.8, in sight. It carries an arrow
  // at a right angle to it, with twelve reference arrows behind it. Play
  // bends the stair into a catenoid and back: the members are isometric,
  // so the thread keeps its route in (u, v) and the arrow its components
  // along X_u and X_v, at a right angle to the thread, while both turn in
  // space.
  {
    name: "An arrow that keeps its way as a stair opens",
    detail:
      "An arrow carried along a geodesic keeps its place on the surface while a helicoid bends into a catenoid",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "helicoid-catenoid",
        a: 1,
        b: 0,
        c: 0,
        uMin: -2.67,
        uMax: 2.67,
        vMin: -1.2,
        vMax: 1.2,
        uSamples: 96,
        vSamples: 48,
        curves: 13,
        offset: 0,
        reach: 0,
        geodesics: {
          u: -2.4,
          v: 1,
          direction: -50,
          spread: 0,
          count: 1,
          length: 5.8,
          samples: 1160,
          selected: 1,
          transport: { path: "thread", angle: 90, size: 0.45, arrows: 12 },
        },
      },
    },
    layers: { curves: false, focal1: false, focal2: false, threads: false },
    sight: {
      sheets: "through",
      opacity: 0.35,
      hidden: "faint",
      weight: "regular",
    },
    view: { ...initialView, yaw: 0.6, pitch: -1.15, zoom: 1, panX: 0, panY: 0 },
    flight: {
      duration: 12,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: {
        mode: "parameters",
        tracks: [{ target: "surfaceB", from: "0", to: "pi/2" }],
      },
      path: { style: "steady", keys: [] },
    },
  },
  // The helicoid's stair, u in [−0.85π, 0.85π] and v in [−0.9, 0.9], with
  // its two focal sheets X ± cosh²v n drawn see-through and sparse, and its
  // ridge located: κ = ±1/cosh²v is stationary along its lines of
  // curvature only on the waist v = 0, here the stair's axis. Over it both
  // sheets fold back in cuspidal edges, the helices (±cos u, ±sin u, u) of
  // radius 1: a double helix of centers around the stair. Seen from the
  // side, the axis upright. Play bends the stair into a catenoid and back,
  // θ from 0 to π/2: the edges' radii become 1 ± sin θ and their pitch
  // 2π cos θ, so one unwinds into the cusp circle of radius 2 round the
  // neck and the other, with its whole sheet, falls into the axis, where
  // the note reports it collapsed to a curve. The patch spans under the
  // 1.78π of u at which a member would cross itself.
  {
    name: "A double helix of centers unwinding",
    detail:
      "A helicoid's sheets of centers fold along two helices; bent into a catenoid, one opens round the neck and one falls into the axis",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "helicoid-catenoid",
        a: 1,
        b: 0,
        c: 0,
        uMin: -0.85 * Math.PI,
        uMax: 0.85 * Math.PI,
        vMin: -0.9,
        vMax: 0.9,
        uSamples: 96,
        vSamples: 36,
        curves: 9,
        offset: 0,
        reach: 0,
        focal: true,
        ridges: true,
      },
    },
    sight: {
      sheets: "through",
      opacity: 0.15,
      hidden: "faint",
      weight: "regular",
    },
    view: { ...initialView, yaw: 0, pitch: -1.3, zoom: 1.1, panX: 0, panY: 0 },
    flight: {
      duration: 12,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: {
        mode: "parameters",
        tracks: [{ target: "surfaceB", from: "0", to: "pi/2" }],
      },
      path: { style: "steady", keys: [] },
    },
  },
  // The same stair, v in [−1.2, 1.2], offset by d = 2.5 along its normal.
  // Its curvatures are ±1/cosh²v, so the offset has passed its focal sheet
  // wherever cosh²v < d, about the waist, and turned inside out there; it
  // folds back along the two u-lines v = ±acosh √d, which on the stair are
  // helices about its axis, drawn in gold. Play draws d in to 0.6 and back:
  // the edges close in on the waist, meet there as d reaches 1, the waist's
  // own radius of curvature, and vanish, the offset no longer folded.
  {
    name: "A stair's offset folding along two helices",
    detail:
      "Offset past its waist's radius of curvature, a helicoid folds back along two edges that close in and vanish",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "helicoid-catenoid",
        a: 1,
        b: 0,
        c: 0,
        uMin: -0.85 * Math.PI,
        uMax: 0.85 * Math.PI,
        vMin: -1.2,
        vMax: 1.2,
        uSamples: 96,
        vSamples: 48,
        curves: 13,
        offset: 2.5,
        reach: 0,
        edges: true,
      },
    },
    sight: {
      sheets: "through",
      opacity: 0.25,
      hidden: "faint",
      weight: "regular",
    },
    view: { ...initialView, yaw: 0, pitch: -1.3, zoom: 1.1, panX: 0, panY: 0 },
    flight: {
      duration: 10,
      repeat: "back-and-forth",
      pace: "ease",
      camera: "current",
      animate: {
        mode: "parameters",
        tracks: [{ target: "surfaceOffset", from: "2.5", to: "0.6" }],
      },
      path: { style: "steady", keys: [] },
    },
  },
  // Twenty-four geodesics leave one point of the waist of the elliptic
  // cylinder a = 1.4, b = 0.8, at u = 4.7, facing the view, in every
  // direction, each 30 long. Unrolled flat, the cylinder is a strip and
  // each thread a straight line, so each winds as a helix of its own pitch,
  // across the seam of the whole turn of u, until it reaches the rim
  // v = ±2. The shallowest, 7.5° from the waist, wind about twice round;
  // the first of them is selected. Play reveals them along their length.
  {
    name: "Helices rising round a cylinder",
    detail:
      "Geodesics from one point wind round a cylinder until they leave its rim",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "cylinder",
        a: 1.4,
        b: 0.8,
        c: 0,
        uMin: 0,
        uMax: 2 * Math.PI,
        vMin: -2,
        vMax: 2,
        uSamples: 96,
        vSamples: 24,
        curves: 13,
        offset: 0,
        reach: 0,
        geodesics: {
          u: 4.7,
          v: 0,
          direction: 0,
          spread: 360,
          count: 24,
          length: 30,
          samples: 2000,
          selected: 1,
        },
      },
    },
    layers: { curves: false, focal1: false, focal2: false },
    sight: {
      sheets: "through",
      opacity: 0.35,
      hidden: "faint",
      weight: "regular",
    },
    view: { ...initialView, yaw: 0, pitch: -1.3, zoom: 1, panX: 0, panY: 0 },
    flight: { ...revealInPlace, duration: 12 },
  },
  // Twenty-four geodesics leave an umbilic of the ellipsoid with semi-axes
  // 1.7, 1.3 and 0.7 in every direction. Since a² − b² = b² − c², its four
  // umbilics lie at latitude π/4 on the meridians u = 0 and π, where the
  // two principal curvatures agree. Every geodesic from an umbilic passes
  // through the opposite one, after the same length: half the perimeter of
  // the principal ellipse through them, of semi-axes 1.7 and 0.7, about
  // 3.935394. The threads spread over the surface and close again at
  // (−1.7, 0, −0.7)/√2; each keeps Joachimsthal's p·D = ac. It opens on
  // an oblique view with both umbilics in sight, and Play reveals the
  // threads along their length together while the camera swings round to
  // look into the opposite umbilic as they arrive there.
  {
    name: "Every thread from an umbilic meets at the opposite one",
    detail:
      "Geodesics leaving an umbilic of an ellipsoid in every direction all close at its opposite",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        a: 1.7,
        b: 1.3,
        c: 0.7,
        uMin: 0,
        uMax: 2 * Math.PI,
        vMin: -Math.PI / 2,
        vMax: Math.PI / 2,
        uSamples: 96,
        vSamples: 48,
        curves: 13,
        offset: 0,
        reach: 0,
        geodesics: {
          u: 0,
          v: Math.PI / 4,
          direction: 0,
          spread: 360,
          count: 24,
          length: 3.9354,
          samples: 1200,
          selected: 12,
        },
      },
    },
    layers: { curves: false, focal1: false, focal2: false },
    sight: {
      sheets: "through",
      opacity: 0.35,
      hidden: "faint",
      weight: "regular",
    },
    // The focal sheets, hidden, set the bounds; the ellipsoid fills the view.
    view: {
      ...initialView,
      yaw: 0.251,
      pitch: -0.744,
      zoom: 2,
      panX: 0,
      panY: 0,
    },
    flight: {
      duration: 12,
      animate: { mode: "reveal" },
      path: {
        style: "steady",
        keys: [
          {
            name: "Both umbilics",
            yaw: 0.251,
            pitch: -0.744,
            zoom: 2,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "Into the opposite umbilic",
            yaw: 2.078,
            pitch: -0.176,
            zoom: 2,
            panX: 0,
            panY: 0,
            turns: 0,
          },
        ],
      },
    },
  },
  // One geodesic 96 long on the ellipsoid with semi-axes 1.6, 1.1 and
  // 0.7, leaving (u, v) = (0, 0.3) at 85°, nearly up its meridian. It never
  // closes: it winds round the shortest axis, about twelve times, swinging
  // between two lines of curvature, which bound the band it weaves. Along it Joachimsthal's
  // product of the distance from the center to the tangent plane and the
  // semi-diameter along the thread stays constant. Play draws it out along
  // its length.
  {
    name: "One thread weaves a band round an ellipsoid",
    detail:
      "A single geodesic never closes, filling a band between two lines of curvature",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "ellipsoid",
        a: 1.6,
        b: 1.1,
        c: 0.7,
        uMin: 0,
        uMax: 2 * Math.PI,
        vMin: -Math.PI / 2,
        vMax: Math.PI / 2,
        uSamples: 96,
        vSamples: 48,
        curves: 13,
        offset: 0,
        reach: 0,
        geodesics: {
          u: 0,
          v: 0.3,
          direction: 85,
          spread: 0,
          count: 1,
          length: 96,
          samples: 9600,
          selected: 1,
        },
      },
    },
    layers: { curves: false, focal1: false, focal2: false },
    sight: {
      sheets: "through",
      opacity: 0.35,
      hidden: "faint",
      weight: "regular",
    },
    view: { ...initialView, yaw: 0.5, pitch: -1, zoom: 1.8, panX: 0, panY: 0 },
    flight: { ...revealInPlace, duration: 16 },
  },
  // Twenty-five geodesics leave (−1.1, −0.5) on the saddle z = (u² − v²)/2
  // in every direction, each 5 long. The selected thirteenth leaves at β,
  // along (1, 1, −0.6): the saddle's straight line u − v = −0.6, which lies
  // on it and so is a geodesic, and stays straight across the patch. Its
  // neighbors bend away from it, rising or falling, until they reach the
  // patch's edge. It opens looking down on the fan, where the straight
  // thread is a straight diagonal, and Play reveals the threads along their
  // length while the camera turns to look along the saddle edge-on, where
  // they rise and fall with its curve.
  {
    name: "A straight thread across a saddle",
    detail:
      "One geodesic runs along a straight line lying on a saddle; its neighbors bend away",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "paraboloid",
        a: 1,
        b: -1,
        c: 0,
        uMin: -1.5,
        uMax: 1.5,
        vMin: -1.5,
        vMax: 1.5,
        uSamples: 48,
        vSamples: 48,
        curves: 13,
        offset: 0,
        reach: 0,
        geodesics: {
          u: -1.1,
          v: -0.5,
          // From unit X_u = (1, 0, −1.1)/√2.21 toward the perpendicular on
          // X_v's side, the angle of (1, 1, −0.6).
          direction: 43.37547810254174,
          spread: 360,
          count: 25,
          length: 5,
          samples: 1000,
          selected: 13,
        },
      },
    },
    layers: { curves: false, focal1: false, focal2: false },
    sight: {
      sheets: "through",
      opacity: 0.35,
      hidden: "faint",
      weight: "regular",
    },
    view: {
      ...initialView,
      yaw: 0.131,
      pitch: -0.086,
      zoom: 2.6,
      panX: 0,
      panY: 0,
    },
    flight: {
      duration: 12,
      animate: { mode: "reveal" },
      path: {
        style: "steady",
        keys: [
          {
            name: "From above: the fan",
            yaw: 0.131,
            pitch: -0.086,
            zoom: 2.6,
            panX: 0,
            panY: 0,
            turns: 0,
          },
          {
            name: "Edge-on: the saddle's curve",
            yaw: -1.373,
            pitch: -0.08,
            zoom: 2.6,
            panX: 0,
            panY: 0,
            turns: 0,
          },
        ],
      },
    },
  },
  // The topology theater's two curated events (story.ts): each opens at
  // its before state in [−2, 2]³, which holds every level the story covers,
  // with one section plane through the event. Its film moves the level
  // from the before state to the after state, resting at each (holds),
  // while the camera draws back from the event to the whole surface. With
  // 56 cells the origin is a grid point, where the singular point is met
  // by one vertex.
  {
    name: "Two drops become one",
    scan: { axis: "level", from: 0.64, to: 1.44 },
    detail:
      "Two drops touch at one point at c = 1 and join through a neck above it",
    story: "two-drops",
    config: {
      ...base,
      format: "implicit",
      implicit: {
        f: "((x-1)^2+y^2+z^2)*((x+1)^2+y^2+z^2)",
        a: 1,
        level: 0.84,
        box: {
          xMin: -2,
          xMax: 2,
          yMin: -2,
          yMax: 2,
          zMin: -2,
          zMax: 2,
        },
        cells: 56,
        refine: 0,
        // z = 0 cuts the drops in Cassini ovals: two, then the lemniscate
        // of Bernoulli at c = 1, then one.
        sections: { normal: { x: 0, y: 0, z: 1 }, from: 0, to: 0, count: 1 },
      },
    },
    view: dropsView,
    flight: {
      duration: 14,
      holds: true,
      animate: {
        mode: "parameters",
        tracks: [{ target: "level", from: "0.84", to: "1.16" }],
      },
      path: {
        style: "steady",
        keys: [
          { ...dropsView, name: "Close to the event", turns: 0 },
          {
            ...dropsView,
            name: "The joined drop",
            yaw: 0.55,
            pitch: 0.55,
            zoom: 1.35,
            turns: 0,
          },
        ],
      },
    },
  },
  {
    name: "The instant a handle appears",
    scan: { axis: "level", from: 0.64, to: 1.44 },
    detail:
      "As c falls through 1, a sphere's two dimples meet at its center and open into a torus",
    story: "handle",
    config: {
      ...base,
      format: "implicit",
      implicit: {
        f: "(x^2+y^2-1)^2+z^2",
        a: 1,
        level: 1.16,
        box: {
          xMin: -2,
          xMax: 2,
          yMin: -2,
          yMax: 2,
          zMin: -2,
          zMax: 2,
        },
        cells: 56,
        refine: 0,
        // y = 0 holds the axis: the meridian, a peanut, then a figure
        // eight through the origin at c = 1, then two ovals.
        sections: { normal: { x: 0, y: 1, z: 0 }, from: 0, to: 0, count: 1 },
      },
    },
    view: handleView,
    flight: {
      duration: 14,
      holds: true,
      animate: {
        mode: "parameters",
        tracks: [{ target: "level", from: "1.16", to: "0.84" }],
      },
      path: {
        style: "steady",
        keys: [
          { ...handleView, name: "Into a dimple", turns: 0 },
          {
            ...handleView,
            name: "Through the new hole",
            yaw: 0.1,
            pitch: 0.35,
            zoom: 1.3,
            turns: 0,
          },
        ],
      },
    },
  },
  // The topology theater's stories with several events, or several
  // critical points at one (story.ts). The tanglecube opens with its eight
  // drops in [−3, 3]³, which holds every level up to 4; its film raises
  // the level through all three events, resting at each side, while the
  // camera turns a sixth of the way about the cube and draws back as the
  // surface grows to fill it. z = 0 holds four of the edge saddles and
  // four of the face saddles, so its section is born at the first event,
  // four ovals join into a ring at the second, and the ring's hole closes
  // at the third.
  {
    name: "The tanglecube's three events",
    scan: { axis: "level", from: -20, to: 4 },
    detail:
      "Eight drops join into a cage of genus five, its six windows close into a hollow shell, and the hollow vanishes",
    story: "tanglecube",
    config: {
      ...base,
      format: "implicit",
      implicit: {
        f: "x^4 - 5*x^2 + y^4 - 5*y^2 + z^4 - 5*z^2",
        a: 1,
        level: -15,
        box: {
          xMin: -3,
          xMax: 3,
          yMin: -3,
          yMax: 3,
          zMin: -3,
          zMax: 3,
        },
        // As fine a mesh as 48 cells at this size, with every side's
        // narrowing feature over five cells wide, and half the work per
        // frame of the film.
        cells: 32,
        refine: 0,
        sections: { normal: { x: 0, y: 0, z: 1 }, from: 0, to: 0, count: 1 },
      },
    },
    view: tangleView,
    // Sheets seen through, so the hollow inside the shell and its
    // vanishing show from outside.
    sight: {
      sheets: "through",
      opacity: 0.6,
      hidden: "faint",
      weight: "regular",
    },
    flight: {
      duration: 20,
      holds: true,
      animate: {
        mode: "parameters",
        tracks: [{ target: "level", from: "-15", to: "2" }],
      },
      path: {
        style: "steady",
        keys: [
          { ...tangleView, name: "The eight drops", turns: 0 },
          {
            ...tangleView,
            name: "Around the closing cage",
            yaw: 0.42 + Math.PI / 3,
            pitch: 0.5,
            zoom: 1.3,
            turns: 0,
          },
        ],
      },
    },
  },
  // The double torus's two holes open at one level, c = 1/16, in a box
  // that holds every level up to 0.1. It opens on the dimpled sphere
  // above the event, cut by z = 0; its film lowers the level through it.
  {
    name: "Two handles open at once",
    scan: { axis: "level", from: 0.01, to: 0.1 },
    detail:
      "As c falls through 1/16, a flat sphere's two pairs of dimples meet at once and open into a double torus",
    story: "two-handles",
    config: {
      ...base,
      format: "implicit",
      implicit: {
        f: "((x^2 + y^2)^2 - x^2 + y^2)^2 + z^2",
        a: 1,
        level: 0.09,
        box: {
          xMin: -1.3,
          xMax: 1.3,
          yMin: -0.7,
          yMax: 0.7,
          zMin: -0.4,
          zMax: 0.4,
        },
        // As fine a mesh as 96 cells at this size, the holes and the gaps
        // between the dimples nearly eight cells wide at the sides' levels,
        // and less than half the work per frame.
        cells: 64,
        refine: 0,
        sections: { normal: { x: 0, y: 0, z: 1 }, from: 0, to: 0, count: 1 },
      },
    },
    view: twoHandlesView,
    flight: {
      duration: 14,
      holds: true,
      animate: {
        mode: "parameters",
        tracks: [{ target: "level", from: "0.09", to: "0.04" }],
      },
      path: {
        style: "steady",
        keys: [
          { ...twoHandlesView, name: "Over the dimples", turns: 0 },
          {
            ...twoHandlesView,
            name: "Through both holes",
            yaw: -0.15,
            pitch: -1.05,
            zoom: 1.5,
            turns: 0,
          },
        ],
      },
    },
  },
  // Sixteen full trefoils and their orthotomics, changing tube radius. Only
  // the selected member has guides. Play is an engraving phrase over this
  // frozen set: it opens on the whole print, withdraws into member 8 as the
  // camera closes in, shows its perpendiculars and pole, then turns once
  // about the knot and pulls back as the family returns, keeping member 8's
  // perpendiculars and pole in view through the orbit. It ends at the
  // opening view with them still shown; Stop restores the still.
  {
    name: "A knot remembers",
    timing: { duration: 3, repeat: "once", pace: "ease" },
    detail: "Sixteen shapes held in one spatial engraving",
    config: {
      ...base,
      construction: "orthotomic",
      samples: 720,
      lines: 12,
      adaptive: false,
      pole: { x: 0, y: 0, z: 0 },
    },
    family: {
      enabled: true,
      target: "tube",
      from: 0.15,
      to: 1.3,
      count: 16,
      selected: 7,
      presentation: "family",
      motion: "phrase",
      width: 4,
      phrase: {
        opening: { first: 1, last: 16 },
        phases: [
          {
            name: "Withdraw into one knot",
            duration: 3,
            pace: "ease",
            members: { first: 8, last: 8 },
            view: { ...initialView, zoom: 1.4, turns: 0 },
          },
          {
            name: "Its perpendiculars and pole",
            duration: 2.5,
            pace: "ease",
            layers: { connectors: true, pole: true },
          },
          {
            name: "The family returns",
            duration: 4.5,
            pace: "ease",
            members: { first: 1, last: 16 },
            view: { ...initialView, turns: 1 },
          },
        ],
      },
    },
    view: { ...initialView },
    layers: { connectors: false, pole: false },
    // Its print: every third knot of the sixteen, both ends among them, 6 mm
    // apart, on a disk and tied where the knots are lowest, one above another.
    physical: {
      version: 1,
      policy: "auto",
      size: 180,
      diameter: 4,
      clearance: 1,
      tolerance: 0.02,
      base: { thickness: 3, sink: 2, margin: 4, feet: true },
      omit: [2, 3, 5, 6, 8, 9, 11, 12, 14, 15].map((n) => `family/${n}`).sort(),
      family: {
        print: "members",
        meet: "apart",
        ties: { count: 3, diameter: 3 },
      },
      profile: profileValues(defaultProfiles[0]),
    },
  },
  // Thirty-two associate patches keep the same metric while bending through
  // theta in [0, pi/2]. Only grid curves open; the selected member can show
  // its ordinary sheet and normals. Reveal samples this frozen set.
  {
    name: "A surface remembers its bending",
    detail: "Thirty-two minimal-surface grids held in one print",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "helicoid-catenoid",
        a: 1,
        b: 0,
        c: 0,
        uMin: -0.85 * Math.PI,
        uMax: 0.85 * Math.PI,
        vMin: -1.2,
        vMax: 1.2,
        uSamples: 48,
        vSamples: 24,
        curves: 5,
        offset: 0,
        reach: 0.3,
      },
    },
    family: {
      enabled: true,
      target: "surfaceB",
      from: 0,
      to: Math.PI / 2,
      count: 32,
      selected: 7,
      presentation: "family",
      motion: "reveal",
      width: 3,
    },
    flight: {
      ...revealInPlace,
      duration: 6,
      repeat: "back-and-forth",
      pace: "steady",
    },
    view: { ...initialView, yaw: 0.6, pitch: -1.15 },
    layers: { surface: false, normals: false },
  },
  // The catalog's sheets (see printed). Two whole turns of the helicoid,
  // u in [−2π, 2π] and v in [−1.8, 1.8]: a stair around its axis, standing
  // on a disk under it. Its outer treads overhang steeply, so the slicer
  // adds supports beneath them.
  {
    name: "A helicoid staircase",
    detail: "Two turns of a minimal stair, printed as a 2 mm band on a disk",
    config: printSheet(0, 2 * Math.PI, 1.8, 192),
    flight: revealInPlace,
    view: printView(),
    surfacePhysical: printed({ size: 120, base: onBed("disk") }),
  },
  // The catenoid at θ = π/2 exactly, v in [−1.3, 1.3]: its u ends meet, so
  // the print welds the seam and the throat stands on a ring under its
  // lower rim.
  {
    name: "A catenoid's throat",
    detail: "The catenoid, its seam welded, printed as a 2 mm band on a ring",
    config: printSheet(Math.PI / 2, Math.PI, 1.3, 96),
    flight: revealInPlace,
    view: printView(0, -1.1),
    surfacePhysical: printed({ size: 100, base: onBed("ring") }),
  },
  // Halfway through the associate family, θ = π/4: one sheet bent between
  // stair and throat, never stretched, standing on a disk at its corner.
  {
    name: "Midway from helicoid to catenoid",
    detail: "The associate surface at θ = π/4, printed on a disk at its corner",
    config: printSheet(Math.PI / 4, Math.PI, 1.2, 96),
    flight: revealInPlace,
    view: printView(),
    surfacePhysical: printed({ size: 100, base: onBed("disk") }),
  },
  // Near the catenoid, θ = 1.35, u over 1.2 turns and v in [−0.5, 0.5]: the
  // narrow band coils once past its seam, one lap rising over the last
  // with room between them. At v ±0.65 the laps come within the printer's
  // gap; at ±0.7 they cross.
  {
    name: "A catenoid coiling past its seam",
    detail: "Near the catenoid, one lap rises over the last; printed on a disk",
    config: printSheet(1.35, 1.2 * Math.PI, 0.5, 144),
    flight: revealInPlace,
    view: printView(),
    surfacePhysical: printed({ size: 80, base: onBed("disk") }),
  },
  // z = k(x³ − 3xy²) at k = 0.5 over the square [−1, 1]²: three valleys and
  // three ridges. Make physical stands it on the edge with the least
  // overhang, a fifth of its overhang upright, on a disk.
  {
    name: "A monkey saddle",
    detail:
      "Three valleys and three ridges, printed as a 2.4 mm sheet stood on its edge",
    config: {
      ...base,
      format: "surface",
      surface: {
        ...base.surface,
        kind: "monkey",
        a: 0.5,
        b: 0,
        c: 0,
        uMin: -1,
        uMax: 1,
        vMin: -1,
        vMax: 1,
        uSamples: 72,
        vSamples: 72,
        curves: 13,
        offset: 0,
        reach: 0,
      },
    },
    // Its focal sheets reach far past it; the print is the sheet alone.
    layers: { focal1: false, focal2: false },
    flight: revealInPlace,
    view: printView(-0.675, -0.64, 3),
    surfacePhysical: printed({
      thickness: 2.4,
      size: 100,
      orientation: "auto",
      base: onBed("disk"),
    }),
  },
  // Lorenz's system from a start chosen so that its first six turns, three on
  // each wing, pass no closer than a printed tube needs (#793). The stop is part
  // of the piece: a fortieth of a time unit more halves the air between its
  // strands. Posts stand under the two places that sag most.
  {
    name: "Two Wings of Chaos",
    detail:
      "Six turns of Lorenz's flow, three on each wing, with air between every strand: made to be printed",
    view: printView(-0.1, -1.4, 1.25),
    config: {
      ...base,
      format: "field",
      construction: "none",
      allPaths: true,
      samples: 2400,
      lines: 24,
      field: {
        // σ = 10, ρ = a = 28, β = 8/3.
        x: "10*(y-x)",
        y: "x*(a-z)-y",
        z: "x*y-8/3*z",
        seeds: [{ x: -1.32, y: -2.43, z: 13.43 }],
        escape: 200,
        min: 0,
        max: 4.5,
        a: 28,
      },
    },
    layers: { arrows: false },
    flight: revealInPlace,
    physical: flown({
      size: 180,
      diameter: 6,
      flight: { start: 0, end: 4.5, tilt: [-24, -16] },
      posts: [
        { member: "flight/1", t: 0.235, diameter: 6 },
        { member: "flight/1", t: 3.691, diameter: 6 },
      ],
    }),
  },
  // The rising vortex once round, as steep as it is wide: four helices that
  // never meet, standing on their own feet.
  {
    name: "One turn of a vortex",
    detail:
      "Four seeds climb one full turn together, a staircase of air made to be printed",
    view: printView(0, -1.35),
    config: {
      ...base,
      format: "field",
      construction: "none",
      allPaths: true,
      lines: 24,
      field: { ...base.field, a: 1, max: 2 * Math.PI },
    },
    layers: { arrows: false },
    flight: revealInPlace,
    physical: flown({
      size: 160,
      diameter: 7,
      flight: { start: 0, end: 2 * Math.PI, tilt: [0, 0] },
    }),
  },
  // Eight equal pursuers on a zigzag crown, four of them low. An eighth of a turn
  // with a reflection carries each to the next, so their heights fall off as the
  // seventh power of their distance to the axis, nearly, and they wind together in
  // one plane: the low four are the legs of what the others fall into.
  {
    name: "A whirlpool of eight pursuers",
    detail:
      "Four fall and four climb, each running at the next until all eight wind together: made to be printed",
    view: printView(0.35, -1, 0.95),
    config: {
      ...base,
      format: "pursuit",
      construction: "none",
      allPaths: true,
      samples: 1600,
      lines: 24,
      pursuit: {
        pursuers: [
          [1, 0],
          [Math.SQRT1_2, Math.SQRT1_2],
          [0, 1],
          [-Math.SQRT1_2, Math.SQRT1_2],
          [-1, 0],
          [-Math.SQRT1_2, -Math.SQRT1_2],
          [0, -1],
          [Math.SQRT1_2, -Math.SQRT1_2],
        ].map(([x, y], k) => ({ x, y, z: k % 2 ? -1.2 : 1.2, speed: 1 })),
        capture: 0.005,
        min: 0,
        max: 3.3,
      },
    },
    layers: { polygons: false },
    flight: revealInPlace,
    physical: flown({
      size: 180,
      diameter: 5,
      flight: { start: 0, end: 3.216455, tilt: [0, 0], meet: "join" },
    }),
  },
  // A band round a circle, turned half a turn as it goes: its two ends meet
  // turned over, so its edge passes every place twice before it returns. Play
  // draws it round until they meet. Its print stands on its edge in a disk.
  {
    name: "A band with one edge",
    detail:
      "Half a turn joins a ring to itself turned over: in Make physical, follow its edge twice round to come back",
    view: {
      ...initialView,
      yaw: -0.5,
      pitch: -0.9,
      zoom: 1.3,
      panX: 0,
      panY: 0,
    },
    config: {
      ...base,
      format: "harmonic",
      construction: "framed",
      samples: 480,
      lines: 48,
      harmonic: {
        center: { x: 0, y: 0, z: 0 },
        terms: [
          {
            frequency: 1,
            cosine: { x: 2, y: 0, z: 0 },
            sine: { x: 0, y: 2, z: 0 },
          },
        ],
        min: 0,
        max: 2 * Math.PI,
      },
      frame: {
        ...base.frame,
        reference: { x: 1, y: 0, z: 0 },
        twist: 0.5,
        width: 0.7,
        strands: 0,
        closure: "distribute",
      },
    },
    layers: { frames: false, seam: false, vectors: false, ellipses: false },
    flight: revealInPlace,
    surfacePhysical: printed({
      size: 120,
      thickness: 3,
      orientation: "auto",
      base: defaultRibbonBase,
      ribbon: { holds: true },
    }),
  },
];
