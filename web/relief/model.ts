// Make physical for planar linework (physical/planar.go): a 2D study's
// curves or levels, a finite engraving's members or an Apollonian garden's circles
// raised or engraved on a round plaque. The request and report Go
// exchanges with the workshop, the settings a study link carries, the
// sources the notebook and the garden admit, and the controls' labels and
// help.
import { applyTracks, targetLabel, targetValue } from "../animation";
import {
  gardenRequest,
  type GardenRequest,
  type GardenStudy,
} from "../garden/model";
import { tiered } from "../help";
import { type CheckItem, type LaceSolid } from "../lace/physical";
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
  type Treatment,
} from "../print-settings";
import { readout } from "../number-format";
import { familyBudget, familyValues } from "../planar-family";
import type { PlanarStudy } from "../planar-link";
import { conform, LinkError, type SchemaOf } from "../study-link";
import type { Bounds, Config } from "../types";
import {
  bondedMount,
  defaultMount,
  mountOf,
  mountSchema,
  mountText,
  type KeyholeReport,
  type Mount,
  type MountDraft,
} from "./keyhole";
import {
  climbColors,
  climbOf,
  climbSchema,
  openingClimb,
  openingLevels,
  wholeLevels,
  type Climb,
  type ClimbReport,
} from "./climb";
import {
  birthColors,
  birthsOf,
  birthsProblem,
  birthsSchema,
  generationsOf,
  openingBirths,
  wholeLayers,
  type Births,
} from "./births";
import {
  crowdingOf,
  crowdingSchema,
  openingCrowding,
  type Crowding,
  type DensityReport,
} from "./density";
import {
  acrossChoices,
  iterationChoices,
  maxLevels,
  maxRiseLayers,
  openingContour,
  openingRise,
  type ContourSettings,
  type LevelRise,
} from "./fractal";
import { reliefFormats } from "./formats";
import type { LoomRequest } from "../loom/model";
import {
  diptychProblem,
  diptychSchema,
  openingDiptych,
  panelOf,
  type Diptych,
  type LoomPane,
  type PanelRequest,
} from "./diptych";
import { openingChase } from "./pursuit";
import { openingFlow } from "./streamline";
import {
  historyColors,
  historyOf,
  historyProblem,
  historySchema,
  openingHistory,
  wholeOutlines,
  type History,
  type LoopRequest,
} from "./history";
import {
  openingVisits,
  visitColors,
  visitProblem,
  visitSchema,
  visitsOf,
  wholeTerraces,
  wholeVisits,
  type VisitReport,
  type VisitRequest,
  type VisitSetting,
} from "./visits";
import {
  basinColors,
  basinProblem,
  basinSchema,
  basinsOf,
  openingBasins,
  type BasinReport,
  type BasinRequest,
  type BasinSetting,
  type NewtonFrozen,
} from "./basins";
import {
  lightColors,
  lightOf,
  lightProblem,
  lightSchema,
  openingLight,
  wholeLightLevels,
  type LightReport,
  type LightRequest,
  type LightSetting,
  type ReceiverFrozen,
} from "./light";
import {
  fieldColors,
  fieldOf,
  fieldProblem,
  fieldSchema,
  openingField,
  wholeFamily,
  type FieldRequest,
  type FieldSetting,
} from "./field";
import { wholeChamfer } from "./risers";
import {
  colorsProblem,
  colorsSchema,
  colorsText,
  type ColorsReport,
  type StepColors,
} from "./colors";

export type ReliefKind =
  | "curve"
  | "engraving"
  | "garden"
  | "loop"
  | "field"
  | "pursuit"
  | "flow"
  | "loom"
  | "attractor"
  | "newton"
  | "receiver";
export type ReliefRole = "curve" | "construction" | "construction-lines";
export type ReliefRim = "frame" | "open";

// What a study link saves of the workshop (docs/permalinks.md): the
// plaque's design, the lines and rim, the source disk (absent: automatic),
// the tolerance and grid (absent: automatic), the profile's values, and
// whether the workshop is open, a hidden seat in the back (absent: flat),
// and lines that rise to their centers of curvature, member by member, with
// their curvature or where they crowd (absent: one height).
// A garden has no roles, rim or disk; its circles may rise by the generation
// they were born in instead (births.ts).
export type ReliefPhysical = {
  version: 1;
  open?: boolean;
  treatment: Treatment;
  diameter: number;
  line: number;
  floor: number;
  relief: number;
  roles?: ReliefRole[];
  rim?: ReliefRim;
  disk?: { x: number; y: number; radius: number };
  tolerance?: number;
  simplify?: boolean;
  faceDown?: boolean;
  grid?: number;
  profile: ProfileValues;
  mount?: MountDraft;
  climb?: Climb;
  density?: Crowding;
  births?: Births;
  // A loop's outlines by their times (history.ts), which no other source has.
  history?: History;
  // An implicit field's levels by their values (field.ts), likewise.
  field?: FieldSetting;
  // A loom's two panels (diptych.ts), likewise.
  diptych?: Diptych;
  // An iterated map's visits (visits.ts), likewise.
  visits?: VisitSetting;
  // A polynomial's Newton basins (basins.ts), likewise.
  basins?: BasinSetting;
  // A receiver's light (light.ts), likewise.
  light?: LightSetting;
};

// The frozen source: a study's or an engraving's members as the notebook
// sends them to its engine, each with its bounds as entered, or a garden's
// static packing.
export type ReliefSource =
  | {
      kind: "curve" | "engraving";
      name: string;
      studies: { config: Config; bounds: Bounds }[];
      labels?: string[];
      // An engraving's values of the parameter that changes, as computed.
      values?: number[];
      // The members whose construction lines are drawn; absent, all.
      lines?: number[];
    }
  | { kind: "garden"; name: string; garden: GardenRequest }
  // A loop that shrinks by curve shortening, as its study asks its solver for
  // it.
  | { kind: "loop"; name: string; loop: LoopRequest }
  // An implicit study, whose field's levels stand.
  | {
      kind: "field";
      name: string;
      studies: { config: Config; bounds: Bounds }[];
    }
  // A pursuit, whose arms climb in time (pursuit.ts).
  | {
      kind: "pursuit";
      name: string;
      studies: { config: Config; bounds: Bounds }[];
    }
  // A vector field, whose lines stand by time or speed (streamline.ts).
  | {
      kind: "flow";
      name: string;
      studies: { config: Config; bounds: Bounds }[];
    }
  // An iterated map, whose visits stand by how many there are (visits.ts).
  | {
      kind: "attractor";
      name: string;
      studies: { config: Config; bounds: Bounds }[];
    }
  // A polynomial's plane under Newton's method (basins.ts), with the view its study
  // shows.
  | { kind: "newton"; name: string; newton: NewtonFrozen }
  // A ray study in space, whose receiver stands by the light on it (light.ts).
  | { kind: "receiver"; name: string; receiver: ReceiverFrozen }
  // A complex loom, whose two planes are a pair of panels (diptych.ts), with the part
  // of each its own drawing shows.
  | {
      kind: "loom";
      name: string;
      loom: LoomRequest;
      shown: Record<LoomPane, { x: number; y: number; radius: number }>;
    }
  | {
      kind: "fractal";
      name: string;
      draft: import("./fractal").FractalDraft;
    };

// A finite fractal source (physical.FractalSource): a recursive
// generation's outlines, or named level sets of an escape-time field at a
// view's pixel centers.
export type FieldView = {
  center: { x: number; y: number };
  span: number;
  width: number;
  height: number;
};
export type FractalSource =
  | {
      kind: "recursive";
      name?: string;
      recursive: {
        family: "sierpinski" | "koch";
        generation: number;
        ratio: number;
      };
    }
  | {
      kind: "contour";
      name?: string;
      contour: {
        plane: "parameter" | "dynamical";
        c: { x: number; y: number };
        view: FieldView;
        iterations: number;
        field: "smooth" | "distance";
        levels: number[];
      };
    };

// The worker's message for a fractal relief: the source and the relief's
// settings, as a planar relief takes them.
export type FractalSolidMessage = Omit<
  PlanarSolidMessage,
  "source" | "roles"
> & {
  source: FractalSource;
  steps?: Omit<LevelRise, "colors">;
  colors?: StepColors;
};

// A stepped relief's heights and color bands (physical.StepsReport): each
// level's rank in the rise order, its top in millimeters, the layer the
// top ends on and the first layer of its color band, counted from 1.
export type StepsReport = {
  layers: number;
  step: number;
  away?: boolean;
  terraces?: boolean;
  floor: number;
  levels: {
    level: number;
    rank: number;
    top: number;
    layer: number;
    from: number;
  }[];
};

// A contour level's report (physical.LevelContour).
export type LevelReport = {
  level: number;
  pieces: {
    closed: boolean;
    start?: string;
    end?: string;
    depth: number;
  }[];
  loops: number;
  open: number;
  edgeEnds: number;
  unresolved: number;
  ambiguous: number;
  points: number;
  maxDepth: number;
};

// physical.FractalSolid: a planar relief's report and the source's.
export type FractalSolid = Omit<PlanarSolid, "source"> & {
  source: Omit<PlanarSolid["source"], "kind"> & { kind: string };
  fractal: {
    version: string;
    kind: "recursive" | "contour";
    steps?: StepsReport;
    colors?: ColorsReport;
    // Whether a contour's levels can fill as terraces (#747), and why not.
    terraces?: { available: boolean; reason?: string };
    recursive?: {
      version: string;
      family: string;
      depth: number;
      ratio?: number;
      primitives: number;
      paths: number;
      points: number;
      hausdorff: number;
    };
    contour?: {
      version: string;
      plane: string;
      c?: { x: number; y: number };
      view: FieldView;
      iterations: number;
      field: string;
      spacing: number;
      declared: number;
      classes: {
        escaped: number;
        unsmoothed: number;
        interior: number;
        undecided: number;
        precision: number;
      };
      levels: LevelReport[];
    };
    work: { samples: number; attempts: number; points: number; millis: number };
  };
};

// The fractal relief's request: the source as the workshop edits it, and
// the plaque's settings.
export function fractalRequest(
  fractal: FractalSource,
  name: string,
  p: ReliefPhysical,
  steps?: Omit<LevelRise, "colors">,
  colors?: StepColors,
): FractalSolidMessage {
  const {
    source: _,
    roles: __,
    ...rest
  } = reliefRequest({ kind: "curve", name, studies: [] }, p);
  return {
    ...rest,
    source: { ...structuredClone(fractal), name },
    ...(steps && { steps: { ...steps } }),
    ...(steps && colors && { colors: { ...colors } }),
  };
}

// The worker's message: the request, its studies still to resolve.
export type PlanarSolidMessage = {
  version: 1;
  source: {
    kind: ReliefKind;
    name?: string;
    studies?: { config: Config; bounds: Bounds }[];
    labels?: string[];
    values?: number[];
    lines?: number[];
    garden?: GardenRequest;
    loop?: LoopRequest;
    loom?: LoomRequest;
    newton?: NewtonFrozen;
    receiver?: ReceiverFrozen;
  };
  roles?: ReliefRole[];
  disk?: { x: number; y: number; radius: number };
  diameter: number;
  design: {
    treatment: Treatment;
    line: number;
    floor: number;
    relief: number;
    simplify?: boolean;
    faceDown?: boolean;
  };
  rim?: ReliefRim;
  grid?: number;
  tolerance?: number;
  profile: Profile;
  // A hidden seat in the back (physical.Mount).
  mount?: Mount;
  // Lines that rise to their targets (physical.Climb, #768).
  climb?: Omit<Climb, "colors">;
  // Circles that rise by generation (physical.Births, #777).
  births?: Omit<Births, "colors">;
  // A loop's outlines at their times (physical.History, #783).
  history?: Omit<History, "colors">;
  // A field's levels (physical.FieldLevels, #785).
  field?: FieldRequest;
  // Which of a loom's planes this is, and what the two share (physical.Panel, #784).
  panel?: PanelRequest;
  // Its landings' filaments (physical.StepColors, #770).
  colors?: StepColors;
  // Height where the lines crowd (physical.Density, #774); a draft is for the
  // drawing alone, unchecked and without a file.
  density?: Crowding & { draft?: boolean };
  // An iterated map's visits (physical.Visits, #789), a draft likewise.
  visits?: VisitRequest & { draft?: boolean };
  // A polynomial's Newton basins (physical.Basins, #790), likewise.
  basins?: BasinRequest & { draft?: boolean };
  // A receiver's light (physical.Light, #791), likewise.
  light?: LightRequest & { draft?: boolean };
};

// physical.PlanarSolid: the lace's report's shared parts, with the
// source's paths, members, cutoff and approximation.
export type PlanarSolid = Pick<
  LaceSolid,
  | "validated"
  | "checks"
  | "mesh"
  | "cells"
  | "problems"
  | "narrow"
  | "fusedAt"
  | "stats"
  | "faceDown"
  | "grid"
  | "simplified"
  | "simplifiedAt"
  | "radius"
  | "levels"
  | "vertices"
  | "triangles"
  | "package"
> & {
  // A stepped or climbing relief's highest top (#745, #768), above
  // levels.Plan.
  top?: number;
  // A climbing relief's report (#768).
  climb?: ClimbReport;
  // A line-density relief's (#774).
  density?: DensityReport;
  // An iterated map's (#789), with a climb of its terraces where it has any.
  visits?: VisitReport;
  // Newton basins' (#790), likewise.
  basins?: BasinReport;
  // A receiver's light (#791), likewise.
  light?: LightReport;
  // Its landings' filaments (#770); a contour's are in its source's report.
  colors?: ColorsReport;
  // The pre-colored package, when the request asked for filaments (#750).
  project?: Uint8Array;
  // The package's tg:settings, which a detail's file carries too.
  settings: unknown;
  // The hidden seat, when the request has one.
  keyhole?: KeyholeReport;
  // A bonded hanger's parts as their own package (#763).
  fitting?: Uint8Array;
  source: {
    kind: ReliefKind;
    members: number;
    paths: number;
    omitted: number;
    points: number;
    strokes: number;
    pieces: number;
    virtual: number;
    clipped: number;
  };
  paths: {
    id: string;
    label?: string;
    member: number;
    role: string;
    points: number;
    vertices: number;
    length: number;
    error: number;
    piece: number;
    clipped?: boolean;
    radius?: number;
  }[];
  members?: {
    index: number;
    label?: string;
    status: "kept" | "outside" | "unavailable";
    paths: number;
    detail?: string;
  }[];
  cutoff?: {
    admitted: number;
    total: number;
    radius: number;
    rounds: number;
    left?: string[];
    circles?: number[];
  };
  approximation: {
    source: number;
    simplify: number;
    bound: number;
    unresolved: number;
  };
  disk: { x: number; y: number; radius: number };
  automatic: boolean;
  scale: number;
  clip: number;
  tolerance: number;
};
export type { CheckItem };

// What a 2D study offers Make physical: its finite engraving's members
// when one is on and computable, else the study itself; nothing for a
// curve without a parameter or with another overlay open.
export function studyRelief(
  study: PlanarStudy,
  name: string,
): ReliefSource | undefined {
  const c = study.config;
  if (!reliefFormats(c)) return undefined;
  // An overlay's members of another field would be other studies: the study's own
  // field stands.
  if (
    c.curve.format === "implicit" ||
    c.curve.format === "pursuit" ||
    c.curve.format === "field" ||
    c.curve.format === "attractor"
  )
    return {
      kind: (
        {
          implicit: "field",
          pursuit: "pursuit",
          field: "flow",
          attractor: "attractor",
        } as const
      )[c.curve.format],
      name,
      studies: [{ config: structuredClone(c), bounds: { ...study.bounds } }],
    };
  const f = study.family;
  if (f?.enabled && !familyBudget(c, f).error) {
    const current = targetValue(c, f.target, study.length);
    const values = familyValues(f, current);
    return {
      kind: "engraving",
      name,
      studies: values.map((v) => ({
        config: applyTracks(
          c,
          [{ target: f.target, from: v, to: v }],
          0,
          study.length,
        ).config,
        bounds: { ...study.bounds },
      })),
      labels: values.map((v) => `${targetLabel(f.target)} = ${readout(v)}`),
      values,
      // As the notebook draws them: the selected member's, or every
      // member's.
      ...(!f.allConstruction && { lines: [f.selected] }),
    };
  }
  return {
    kind: "curve",
    name,
    studies: [{ config: structuredClone(c), bounds: { ...study.bounds } }],
  };
}

// A garden's packing as the plaque draws it: the static request, without a
// view's window or detail, or a glide. An inversive view prints about the
// circle that holds its pole; Go refuses one that no circle holds.
export function gardenRelief(garden: GardenStudy, name: string): ReliefSource {
  const {
    window: _,
    keep: __,
    glide: ___,
    ...request
  } = gardenRequest({ ...garden, detail: false });
  return { kind: "garden", name, garden: request };
}

// The lines a study draws: its curve and its construction, as its layers
// show them.
export const studyRoles = (layers: {
  base: boolean;
  derived: boolean;
}): ReliefRole[] | undefined =>
  layers.base && layers.derived
    ? undefined
    : layers.derived
      ? ["construction"]
      : ["curve"];

// A new workshop's settings: a 120 mm raised plaque on the first printer,
// a study's framed at its edge. A fractal's tolerance is 0.2 mm: a
// contour's declared error is √2 samples' spacing, and the relief admits
// half its tolerance for it, at 4,096 samples across about 0.07 mm on a
// 120 mm plaque of the rabbit's Julia plane, over the 0.05 mm default's
// half; 0.2 mm stays under the nozzle (#562).
export const defaultRelief = (
  kind: ReliefKind | "fractal",
  roles?: ReliefRole[],
): ReliefPhysical => ({
  version: physicalVersion,
  treatment: "raised",
  diameter: 120,
  line: 2,
  floor: 1.6,
  relief: 1.2,
  ...(kind !== "garden" && { rim: "frame" as const }),
  ...(kind === "fractal" && { tolerance: 0.2 }),
  // A garden fills the gaps that close between its circles, keeping every
  // circle whose own inside holds the gap.
  ...(kind === "garden" && { simplify: true }),
  // A loop's outlines crowd where they cross, and its ridges close up there.
  ...(kind === "loop" && {
    simplify: true,
    history: structuredClone(openingHistory),
  }),
  // Raised levels close up where they crowd.
  ...(kind === "field" && { simplify: true }),
  // As a chase's arms do toward its end.
  ...(kind === "pursuit" && { simplify: true, climb: { ...openingChase } }),
  // Or a flow's lines where it narrows.
  ...(kind === "flow" && { simplify: true, climb: { ...openingFlow } }),
  // Or a loom's where many cross.
  ...(kind === "loom" && { simplify: true, diptych: openingDiptych() }),
  ...(kind === "attractor" && { visits: { ...openingVisits } }),
  ...(kind === "newton" && { basins: { ...openingBasins } }),
  ...(kind === "receiver" && { light: { ...openingLight } }),
  ...(kind !== "garden" && roles && { roles }),
  profile: profileValues(defaultProfiles[0]),
});

// A study's new settings. closed says that its drawing found every level of an
// implicit field closed.
export const openingFor = (
  source: ReliefSource,
  study: PlanarStudy,
  closed = false,
): ReliefPhysical =>
  source.kind === "field"
    ? {
        ...defaultRelief("field"),
        field: openingField(study.config, study.family, closed),
      }
    : defaultRelief(source.kind, studyRoles(study.layers));

// A loom's new settings, as many layers high as its lines need.
export const openingLoom = (source: ReliefSource): ReliefPhysical => ({
  ...defaultRelief("loom"),
  ...(source.kind === "loom" && { diptych: openingDiptych(source.loom) }),
});

// What a kept relief's settings open on, group by group, for a link to take in
// place of a value it cannot carry (study-link.ts, settleStudy).
export function openingRelief(
  kind: ReliefKind | "fractal",
  p: ReliefPhysical,
): ReliefPhysical {
  const bonded = p.mount?.kind === "bonded";
  return {
    ...defaultRelief(kind),
    climb: { ...openingClimb, levels: openingLevels },
    births: { ...openingBirths },
    density: { ...openingCrowding },
    history: structuredClone(openingHistory),
    diptych: openingDiptych(),
    visits: { ...openingVisits },
    basins: { ...openingBasins },
    light: { ...openingLight },
    mount: bonded ? bondedMount() : defaultMount(),
  };
}
export const openingStudyRelief = (
  p: ReliefPhysical,
  study: PlanarStudy,
): ReliefPhysical => ({
  ...openingRelief("curve", p),
  field: openingField(study.config, study.family, false),
});
export function openingEscapeRelief(p: EscapePhysical): EscapePhysical {
  const c = p.contour;
  return {
    ...openingRelief("fractal", p),
    ...(c && {
      contour: {
        ...c,
        across: 4096,
        iterations: 256,
        ...openingContour(
          c.plane,
          c.field,
          c.span >= 0 && c.span <= 16 ? c.span : 3,
        ),
        rise: { ...openingRise },
      },
    }),
  };
}

// The request Go builds the relief from: the settings, with the profile's
// citations when its id names a default.
export function reliefRequest(
  source: Exclude<ReliefSource, { kind: "fractal" }>,
  p: ReliefPhysical,
  // Which of a loom's panels; the first that hangs, unless told.
  pane?: LoomPane,
): PlanarSolidMessage {
  const garden = source.kind === "garden",
    loop = source.kind === "loop",
    field = source.kind === "field",
    // Lines that stand by their own time or speed, or as a loom's do.
    chase =
      source.kind === "pursuit" ||
      source.kind === "flow" ||
      source.kind === "loom";
  const hung = panelOf(source, p, pane);
  const history = historyOf(source, p),
    levels = fieldOf(source, p),
    visits = visitsOf(source, p),
    basins = basinsOf(source, p),
    light = lightOf(source, p);
  const climb = hung?.climb ?? climbOf(source, p),
    births = birthsOf(source, p),
    colors =
      hung?.colors ??
      climbColors(source, p) ??
      birthColors(source, p) ??
      historyColors(source, p) ??
      fieldColors(source, p) ??
      visitColors(source, p) ??
      basinColors(source, p) ??
      lightColors(source, p),
    density = crowdingOf(source, p);
  // One surface, without lines of its own.
  const lineless = !!density || !!visits || !!basins || !!light;
  return {
    version: physicalVersion,
    source: garden
      ? { kind: "garden", name: source.name, garden: source.garden }
      : loop
        ? { kind: "loop", name: source.name, loop: source.loop }
        : source.kind === "loom"
          ? { kind: "loom", name: source.name, loom: source.loom }
          : source.kind === "newton"
            ? { kind: "newton", name: source.name, newton: source.newton }
            : source.kind === "receiver"
              ? {
                  kind: "receiver",
                  name: source.name,
                  receiver: source.receiver,
                }
              : source.kind === "field" ||
                  source.kind === "pursuit" ||
                  source.kind === "flow" ||
                  source.kind === "attractor"
                ? {
                    kind: source.kind,
                    name: source.name,
                    studies: source.studies,
                  }
                : {
                    kind: source.kind,
                    name: source.name,
                    studies: source.studies,
                    ...(source.labels && { labels: source.labels }),
                    // Only a climb in their order reads them.
                    ...(climb?.order && { values: source.values }),
                    ...(source.lines && { lines: source.lines }),
                  },
    // The curve alone rises with its curvature, whatever lines wait.
    ...(climb?.turns
      ? { roles: ["curve" as const] }
      : !garden &&
        !loop &&
        !field &&
        !chase &&
        !lineless &&
        p.roles && { roles: [...p.roles] }),
    ...(!garden && !loop && !hung && p.disk && { disk: { ...p.disk } }),
    ...(hung && { panel: hung.panel }),
    diameter: p.diameter,
    // Where lines crowd, or visits, basins or light stand, there are none to give a width, a rim or a
    // tolerance: the file records the opening ones.
    design: lineless
      ? { treatment: "raised", line: 2, floor: p.floor, relief: 1.2 }
      : {
          treatment: loop || field || chase ? "raised" : p.treatment,
          line: p.line,
          floor: p.floor,
          relief: p.relief,
          // Terraces have no features to remove: their own widths are checked.
          ...(p.simplify &&
            history?.form !== "filled" &&
            levels?.form !== "filled" && { simplify: true }),
          ...(p.faceDown && !loop && !field && !chase && { faceDown: true }),
        },
    ...(!garden && { rim: lineless ? "open" : (p.rim ?? "frame") }),
    ...(p.grid !== undefined && { grid: p.grid }),
    ...(!lineless && p.tolerance !== undefined && { tolerance: p.tolerance }),
    profile: {
      ...structuredClone(p.profile),
      sources: structuredClone(defaultProfile(p.profile.id)?.sources ?? []),
    },
    ...(p.mount && { mount: mountOf(p.mount, p.profile) }),
    ...(climb && { climb }),
    ...(births && { births }),
    ...(history && { history }),
    ...(levels && { field: levels }),
    ...(colors && { colors }),
    ...(density && { density: { ...density } }),
    ...(visits && { visits }),
    ...(basins && { basins }),
    ...(light && { light }),
  };
}

// Each field's label, units included, by its request path: errors are
// shown under the control with that label.
export function reliefLabel(
  field: string,
  p: Pick<ReliefPhysical, "treatment">,
  rising = false,
): string | undefined {
  const raised = p.treatment === "raised";
  const labels: Record<string, string> = {
    diameter: "Diameter (mm)",
    "design.treatment": "Treatment",
    "design.line": raised ? "Line width (mm)" : "Groove width (mm)",
    "design.floor": "Floor (mm)",
    "design.relief": rising
      ? "Low rise (mm)"
      : raised
        ? "Relief (mm)"
        : "Depth (mm)",
    "design.faceDown": "Face down",
    climb: "Heights",
    "climb.high": "High rise (mm)",
    "climb.levels": "Landings",
    "climb.order": "Heights",
    "climb.turns": "Heights",
    "climb.full": "Full curvature",
    "climb.from": "Starts at t",
    "climb.to": "Ends at t",
    "climb.flow": "Heights",
    "climb.fullSpeed": "Full speed",
    "climb.riser": "Riser profile",
    "climb.chamfer": "Chamfer (layers)",
    births: "Heights",
    "births.order": "Heights",
    "births.layers": "Layers per generation",
    "births.riser": "Riser profile",
    "births.chamfer": "Chamfer (layers)",
    history: "Form",
    "history.form": "Form",
    "history.count": "Outlines",
    "history.start": "Times",
    "history.from": "Starts at (t/T)",
    "history.until": "Ends at (t/T)",
    "history.order": "Form",
    "history.heights": "Heights",
    "history.high": "High rise (mm)",
    "history.riser": "Riser profile",
    "history.chamfer": "Chamfer (layers)",
    field: "Form",
    "field.form": "Form",
    "field.which": "Levels",
    "field.levels": "Levels",
    "field.from": "Levels from",
    "field.to": "Levels to",
    "field.count": "Levels in the family",
    "field.order": "Form",
    "field.heights": "Heights",
    "field.high": "High rise (mm)",
    "field.riser": "Riser profile",
    "field.chamfer": "Chamfer (layers)",
    panel: "Heights tell",
    "panel.reading": "Heights tell",
    "panel.order": "Heights tell",
    "panel.first": "Hangs first",
    "panel.scale": "Scale",
    ...Object.fromEntries(
      (["source", "image"] as const).flatMap((pane) => {
        const of = pane === "source" ? "Source" : "Image";
        return [
          [`panel.${pane}`, `${of} radius`],
          [`panel.${pane}.x`, `${of} center x`],
          [`panel.${pane}.y`, `${of} center y`],
          [`panel.${pane}.radius`, `${of} radius`],
        ];
      }),
    ),
    density: "Heights",
    "density.blur": "Blur radius (mm)",
    "density.high": "High rise (mm)",
    "density.full": "Full height (× even)",
    "density.count": "Lines are",
    "density.transfer": "Height from density",
    visits: "High rise (mm)",
    "visits.high": "High rise (mm)",
    "visits.blur": "Blur radius (mm)",
    "visits.contrast": "Contrast (per cell)",
    "visits.full": "Full height (per cell)",
    "visits.iterates": "Visits counted",
    "visits.terraces": "Terraces",
    basins: "High rise (mm)",
    "basins.reading": "Heights tell",
    "basins.high": "High rise (mm)",
    "basins.width": "Ridge width (mm)",
    "basins.blur": "Blur radius (mm)",
    "basins.from": "Floor (steps)",
    "basins.full": "Full height (steps)",
    "basins.unsettled": "Places that never settle",
    "basins.terraces": "Terraces",
    light: "High rise (mm)",
    "light.high": "High rise (mm)",
    "light.blur": "Blur radius (mm)",
    "light.transfer": "Heights follow",
    "light.contrast": "Contrast (light)",
    "light.full": "Full height (light)",
    "light.levels": "Refinement levels",
    "light.back": "Seen from",
    "light.terraces": "Terraces",
    roles: "Lines",
    rim: "Rim",
    "disk.x": "Disk center x",
    "disk.y": "Disk center y",
    "disk.radius": "Disk radius",
    disk: "Disk radius",
    tolerance: "Tolerance (mm)",
    grid: "Grid step (mm)",
    border: "Diameter (mm)",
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
    "source.recursive.generation": "Generation",
    "source.recursive.ratio": "Ratio",
    "source.contour.field": "Field",
    "source.contour.levels": "Levels",
    "source.contour.step": "Level step",
    "source.contour.iterations": "Iterations",
    "source.contour.view.width": "Samples across",
    "source.contour.view.height": "Samples across",
    "source.contour.view.span": "Samples across",
    steps: "Layers per level",
    "steps.layers": "Layers per level",
    "steps.terraces": "Fill as terraces",
    colors: "Assign filaments",
    "colors.filaments": "Filaments",
    "colors.base": "Floor and frame",
    "colors.bands": "Coloring",
    "colors.floor": "Floor filament",
    "colors.frame": "Frame",
  };
  const band = field.match(/^colors\.bands\.(\d+)\.(from|filament)$/);
  if (band)
    return `Band ${Number(band[1]) + 1} ${band[2] === "from" ? "starts at" : "filament"}`;
  if (field.startsWith("source.contour.levels.")) return "First level";
  return labels[field];
}

// The control for a field of the settings a link saves, by its path there: a
// refusal of the link names it.
const linkFields: Record<string, string> = {
  line: "design.line",
  floor: "design.floor",
  relief: "design.relief",
  "contour.first": "source.contour.levels.0",
  "contour.step": "source.contour.step",
  "contour.count": "source.contour.levels",
  "contour.rise.layers": "steps.layers",
};
export const linkField = (path: string) =>
  linkFields[path] ??
  path
    .replace(
      /^(contour\.rise|climb|births|history|field|diptych|visits|basins|light)\.colors\b/,
      "colors",
    )
    .replace(/^diptych\.(high|levels|riser|chamfer)\b/, "climb.$1")
    .replace(/^diptych\b/, "panel")
    .replace(/^contour\.rise\b/, "steps");

const profileLengths: readonly ProfileLength[] = [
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
// asked, by its field; Go checks every range. A disk is whole or absent.
export function reliefProblem(
  p: ReliefPhysical,
  // Whether the lines crowd here (crowdingOf): their fields are asked about in
  // place of a flat relief's.
  crowded = false,
  source?: ReliefSource,
): { field: string; message: string } | undefined {
  const values: [string, number | undefined][] = [
    ["diameter", p.diameter],
    ["design.floor", p.floor],
    // A map's visits, Newton basins and a receiver's light check their own.
    ...((source?.kind === "attractor" ||
    source?.kind === "newton" ||
    source?.kind === "receiver"
      ? []
      : crowded
        ? [
            ["density.high", p.density?.high],
            ["density.blur", p.density?.blur],
          ]
        : [
            ["design.line", p.line],
            ["design.relief", p.relief],
            ...(p.climb ? [["climb.high", p.climb.high]] : []),
          ]) as [string, number | undefined][]),
    ...(p.disk
      ? ([
          ["disk.x", p.disk.x],
          ["disk.y", p.disk.y],
          ["disk.radius", p.disk.radius],
        ] as [string, number][])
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
        message: field.startsWith("disk.")
          ? "Enter a number in the study's units, or clear every disk field for the whole drawing."
          : "Enter a length in millimeters.",
      };
  if (!wholeLevels(p.climb?.levels))
    return {
      field: "climb.levels",
      message: "Landings must be a whole number, 2–1,000.",
    };
  if (p.climb?.levels !== undefined && !wholeChamfer(p.climb))
    return {
      field: "climb.chamfer",
      message: "The chamfer must be a whole number of layers, 1 or more.",
    };
  // Go reads 0 as automatic, which an empty field asks for.
  // A pursuit's climb has no such field, nor asks for it, nor does a flow's.
  if (
    source?.kind !== "pursuit" &&
    source?.kind !== "flow" &&
    p.climb?.turns &&
    p.climb.full !== undefined &&
    !(p.climb.full > 0)
  )
    return {
      field: "climb.full",
      message:
        "The full curvature must be above 0; empty chooses it automatically.",
    };
  if (
    source?.kind === "flow" &&
    p.climb?.flow === "speed" &&
    p.climb.fullSpeed !== undefined &&
    !(p.climb.fullSpeed > 0)
  )
    return {
      field: "climb.fullSpeed",
      message:
        "The full speed must be above 0; empty chooses it automatically.",
    };
  if (
    (source?.kind === "pursuit" || source?.kind === "flow") &&
    p.climb?.from !== undefined &&
    p.climb.to !== undefined &&
    !(p.climb.to > p.climb.from)
  )
    return {
      field: "climb.to",
      message: "The ending time must come after the starting time.",
    };
  if (p.visits && source?.kind === "attractor") return visitProblem(p.visits);
  if (p.basins && source?.kind === "newton") return basinProblem(p.basins);
  if (p.light && source?.kind === "receiver") return lightProblem(p.light);
  if (p.diptych && source?.kind === "loom")
    return diptychProblem(source, p.diptych);
  if (p.births && source?.kind === "garden" && birthsOf(source, p))
    return birthsProblem(p.births, generationsOf(source.garden));
  if (p.history && source?.kind === "loop") return historyProblem(p.history);
  if (p.field && source?.kind === "field") return fieldProblem(source, p.field);
  return p.climb?.levels !== undefined && p.climb.colors
    ? colorsProblem(p.climb.colors, p.climb.levels, "landing")
    : undefined;
}

// Each control's help: the essentials first, the engine's limits stated
// (physical/planar.go, validate).
export const reliefHelp = {
  treatment: "Raised lines on a floor, or grooves cut into a slab.",
  diameter: tiered(
    "The plaque's diameter: 10–300 mm.",
    "A plaque wider than the printer's bed fails the build envelope check; it is never shrunk to fit.",
  ),
  line: "Every line's width, and the frame's: above 0, at most 20 mm.",
  floor: tiered(
    "Material under the lines: 0–20 mm; 0 is openwork.",
    "Openwork must still be one body: a frame holds lines that reach the disk's edge.",
  ),
  relief: {
    raised: "Height above the floor: above 0, at most 20 mm.",
    recessed: "Depth below the top: above 0, at most 20 mm.",
  },
  preset:
    "Sets the line width, minimum wall and minimum raised line together: 2 or 3 mm.",
  roles: tiered(
    "The study's curve, its construction, or both; it starts as the study draws them.",
    "The construction is the derived curve, with an offset stack's members or a circle envelope's branches. A caustic's virtual points are never printed; construction lines are their own choice.",
  ),
  constructionLines: tiered(
    "Adds the study's construction lines, as many as its Construction lines setting draws.",
    "Rays, chords and lines to the pole run to their targets, or are cut at the disk's edge, with incident light and generating circles. An engraving adds those of the members whose construction it draws.",
  ),
  rim: tiered(
    "A frame at the plaque's edge, or lines ending on the floor.",
    "Lines reaching the disk's edge are cut there; a frame joins them, an open rim leaves a border of floor.",
  ),
  disk: tiered(
    "The part of the drawing the plaque holds, in the study's units; empty is the whole drawing.",
    "The whole drawing leaves out asymptotic tails, as the notebook's framing does. Lines beyond the disk are cut at its edge, and a member left wholly outside fails the members check.",
  ),
  tolerance: tiered(
    "A centerline's stray from the curve: 0.001–1 mm; empty is 0.05 mm.",
    "Half goes to refining the curve between samples, half to simplifying its polyline.",
  ),
  simplify: tiered(
    "Removes material thinner than the minimum wall and fills narrower gaps.",
    "Off, those features fail the checks instead. On, what changed is marked on the drawing, and cells it filled or pieces it joined become notes.",
  ),
  simplifyOpenings: tiered(
    "Removes material thinner than the minimum wall and fills closed openings too small to print.",
    "A gap that narrows to where two lines meet stays open, and a slicer may close its last part. Off, openings too small fail the checks instead. What changed is marked on the drawing.",
  ),
  faceDown:
    "Turns the plaque over so its face prints on the bed: suits recessed plaques and openwork.",
  printer: tiered(
    "The bed and minimums the checks use; it never changes the plaque's shape.",
    "Choosing another printer keeps the requested minimums. The printers' finest values are uncalibrated estimates. A link and the file carry every value, never only the printer's name.",
  ),
  grid: tiered(
    "The field's sampling step: 0.05–1 mm; empty chooses 0.2 mm.",
    "A finer step follows curves more closely and takes longer. A step needing more than 4,000,000 field nodes is refused.",
  ),
};

// The workshop's settings in a study link; Go checks every range again.
const reliefSchema: SchemaOf<ReliefPhysical> = {
  fields: {
    version: { range: [physicalVersion, physicalVersion] },
    open: { optional: "boolean" },
    treatment: { options: { raised: true, recessed: true } },
    diameter: { range: [10, 300] },
    line: { range: [0, 20] },
    floor: { range: [0, 20] },
    relief: { range: [0, 20] },
    roles: {
      optional: {
        list: {
          options: {
            curve: true,
            construction: true,
            "construction-lines": true,
          },
        },
        max: 3,
      },
    },
    rim: { optional: { options: { frame: true, open: true } } },
    disk: {
      optional: {
        fields: {
          x: { range: [-1e6, 1e6] },
          y: { range: [-1e6, 1e6] },
          radius: { range: [0, 1e6] },
        },
      },
    },
    tolerance: { optional: { range: [0.001, 1] } },
    simplify: { optional: "boolean" },
    faceDown: { optional: "boolean" },
    grid: { optional: { range: [0.05, 1] } },
    profile: profileLinkSchema,
    mount: { optional: mountSchema },
    climb: { optional: climbSchema },
    births: { optional: birthsSchema },
    history: { optional: historySchema },
    field: { optional: fieldSchema },
    diptych: { optional: diptychSchema },
    density: { optional: crowdingSchema },
    visits: { optional: visitSchema },
    basins: { optional: basinSchema },
    light: { optional: lightSchema },
  },
};
export function reliefLink(value: unknown, path: string): ReliefPhysical {
  const out = conform<ReliefPhysical>(value, reliefSchema, undefined, path);
  profileText(out.profile, `${path}.profile`);
  mountText(out.mount, `${path}.mount`);
  if (!wholeLevels(out.climb?.levels))
    throw new LinkError(
      `${path}.climb.levels`,
      `${path}.climb.levels must be a whole number of landings.`,
    );
  if (out.climb && !wholeChamfer(out.climb))
    throw new LinkError(
      `${path}.climb.chamfer`,
      `${path}.climb.chamfer must be a whole number of layers.`,
    );
  colorsText(out.climb?.colors, `${path}.climb.colors`);
  const b = out.births;
  if (b && !wholeLayers(b.layers))
    throw new LinkError(
      `${path}.births.layers`,
      `${path}.births.layers must be a whole number of layers.`,
    );
  if (b && !wholeChamfer(b))
    throw new LinkError(
      `${path}.births.chamfer`,
      `${path}.births.chamfer must be a whole number of layers.`,
    );
  colorsText(b?.colors, `${path}.births.colors`);
  const h = out.history;
  if (h && !wholeOutlines(h.count))
    throw new LinkError(
      `${path}.history.count`,
      `${path}.history.count must be a whole number of outlines.`,
    );
  if (h && !wholeChamfer(h))
    throw new LinkError(
      `${path}.history.chamfer`,
      `${path}.history.chamfer must be a whole number of layers.`,
    );
  colorsText(h?.colors, `${path}.history.colors`);
  const f = out.field;
  if (f && !wholeFamily(f.count))
    throw new LinkError(
      `${path}.field.count`,
      `${path}.field.count must be a whole number of levels.`,
    );
  if (f && !wholeChamfer(f))
    throw new LinkError(
      `${path}.field.chamfer`,
      `${path}.field.chamfer must be a whole number of layers.`,
    );
  colorsText(f?.colors, `${path}.field.colors`);
  const d = out.diptych;
  if (d && !wholeLevels(d.levels))
    throw new LinkError(
      `${path}.diptych.levels`,
      `${path}.diptych.levels must be a whole number of landings.`,
    );
  if (d && !wholeChamfer(d))
    throw new LinkError(
      `${path}.diptych.chamfer`,
      `${path}.diptych.chamfer must be a whole number of layers.`,
    );
  colorsText(d?.colors, `${path}.diptych.colors`);
  const v = out.visits;
  if (v && !wholeVisits(v.iterates))
    throw new LinkError(
      `${path}.visits.iterates`,
      `${path}.visits.iterates must be a whole number of visits.`,
    );
  if (v && !wholeTerraces(v.terraces))
    throw new LinkError(
      `${path}.visits.terraces`,
      `${path}.visits.terraces must be a whole number of terraces.`,
    );
  colorsText(v?.colors, `${path}.visits.colors`);
  const n = out.basins;
  if (n && !wholeTerraces(n.terraces))
    throw new LinkError(
      `${path}.basins.terraces`,
      `${path}.basins.terraces must be a whole number of terraces.`,
    );
  colorsText(n?.colors, `${path}.basins.colors`);
  const l = out.light;
  if (l && !wholeLightLevels(l.levels))
    throw new LinkError(
      `${path}.light.levels`,
      `${path}.light.levels must be a whole number of levels.`,
    );
  if (l && !wholeTerraces(l.terraces))
    throw new LinkError(
      `${path}.light.terraces`,
      `${path}.light.terraces must be a whole number of terraces.`,
    );
  colorsText(l?.colors, `${path}.light.colors`);
  return out;
}

// A Mandelbrot and Julia study's relief settings, with the contour it keeps
// (fractal.ts, ContourSettings). Go checks the levels again.
export type EscapePhysical = ReliefPhysical & { contour?: ContourSettings };
const contourSchema: SchemaOf<ContourSettings> = {
  fields: {
    plane: { options: { parameter: true, dynamical: true } },
    field: { options: { smooth: true, distance: true } },
    first: { range: [-1e6, 1e6] },
    step: { range: [0, 1e6] },
    count: { range: [1, maxLevels] },
    across: { range: [Math.min(...acrossChoices), Math.max(...acrossChoices)] },
    iterations: {
      range: [Math.min(...iterationChoices), Math.max(...iterationChoices)],
    },
    span: { range: [0, 16] },
    rise: {
      optional: {
        fields: {
          layers: { range: [1, maxRiseLayers] },
          away: { optional: "boolean" },
          terraces: { optional: "boolean" },
          colors: { optional: colorsSchema },
        },
      },
    },
  },
};
export function escapeReliefLink(value: unknown, path: string): EscapePhysical {
  const out = conform<EscapePhysical>(
    value,
    {
      fields: { ...reliefSchema.fields, contour: { optional: contourSchema } },
    },
    undefined,
    path,
  );
  profileText(out.profile, `${path}.profile`);
  mountText(out.mount, `${path}.mount`);
  const c = out.contour;
  if (c) {
    const whole = (k: "count" | "across" | "iterations", ok: boolean) => {
      if (!ok)
        throw new LinkError(
          `${path}.contour.${k}`,
          `${path}.contour.${k} must be ${k === "count" ? `a whole number from 1 to ${maxLevels}` : `one of ${(k === "across" ? acrossChoices : iterationChoices).join(", ")}`}.`,
        );
    };
    whole("count", Number.isInteger(c.count));
    if (c.rise && !Number.isInteger(c.rise.layers))
      throw new LinkError(
        `${path}.contour.rise.layers`,
        `${path}.contour.rise.layers must be a whole number of layers.`,
      );
    colorsText(c.rise?.colors, `${path}.contour.rise.colors`);
    whole("across", acrossChoices.includes(c.across));
    whole("iterations", iterationChoices.includes(c.iterations));
  }
  return out;
}

// A safe file name.
export const reliefFileName = (
  name: string,
  p: ReliefPhysical,
  validated: boolean,
) =>
  `${name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(
      /^-|-$/g,
      "",
    )}-${p.treatment}-${readout(p.diameter)}mm${validated ? "" : "-not-validated"}.3mf`;
