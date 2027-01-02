import {
  defaultHistoryPhysical,
  historyPhysicalLink,
  type HistoryPhysical,
} from "../threebody/print";
import { flightLoops } from "../camera-composition";
import { spatialFamilyLink, type SpatialFamilySettings } from "./family";
// The 3D notebook's study in a portable link (see ../study-link.ts).
import {
  animationSettings,
  animationTiming,
  conform,
  flags,
  LinkError,
  linkedGroups,
  withPhaseViews,
  type AnimationSettings,
  type SchemaOf,
} from "../study-link";
import {
  maxHarmonicTerms,
  maxPolygonVertices,
  maxSpatialPursuers,
  maxSpatialSeeds,
  type SpatialConfig,
  type Vec3,
} from "./types";
import { spatialPresets, type Flight } from "./presets";
import { defaultLayers, initialView, type Layers } from "./renderer";
import { lensAngles, projections, type Projection } from "./scene";
import {
  availableTargets,
  type AnimationMode,
  type CameraMode,
  type Target,
} from "./animation";
import {
  defaultProbe,
  motionOn,
  probeSupport,
  spatialProbeMotionSchema,
  probeTarget,
  type Probe,
  type ProbeMotion,
} from "./probe";
import {
  cutPlane,
  defaultCut,
  maxCutPlanes,
  maxCutValue,
  type Cut,
} from "./cut";
import { offered } from "./surface";
import { defaultSight, legacyWeight, opacityRange, type Sight } from "./sight";
import { lineWeightSchema } from "../line-weight";
import { spaceLimits, type SpaceStudy } from "../threebody/space-model";
import {
  spaceConfigurations,
  spaceNames,
} from "../threebody/space-configurations";
import { viewZoom } from "../refinement";
import {
  defaultPath,
  legRange,
  maxKeyName,
  maxKeys,
  maxTurns,
  pitchRange,
  zoomRange,
  type CameraPath,
} from "./path";
import { defaultRide, rideRange, type Ride } from "./ride";
import type { Pace, Repeat } from "../timing";
import { loops } from "./loop";
import {
  spatialPhraseError,
  spatialPhraseKeyView,
  spatialPhraseTargets,
  type SpatialPhrase,
  type SpatialPhrasePhase,
} from "./phrase";
import { maxPhases, maxPhraseTracks, phraseDuration } from "../phrase-timeline";
import { storyIds, type StoryId } from "./story";
import { defaultFamilyPhysical, familyEntry } from "../paths/family";
import { chaseRun, defaultChasePhysical } from "../paths/chase";
import { defaultFlightPhysical, flightRun } from "../paths/flight";
import {
  defaultPathPhysical,
  pathPhysicalLink,
  type PathPhysical,
} from "../paths/model";
import {
  defaultSurfacePhysical,
  studySurface,
  surfacePhysicalLink,
  type SurfacePhysical,
} from "../surfaces/model";
import {
  defaultRecursivePhysical,
  mengerStudyLink,
  type MengerStudy,
} from "../recursive-solid/model";
import { oloidStudyLink, type OloidStudy } from "../oloid/model";
import { defaultOloidPhysical } from "../oloid/physical";
import {
  openingRelief,
  reliefLink,
  type ReliefPhysical,
} from "../relief/model";

// The manual camera: orbit angles in radians, zoom, and pan, about the
// bounds the study itself determines.
// A lens's target depth (see scene.ts's View) is absent from views that
// never zoomed toward a detail through one, and from links made before it.
export type SpatialCamera = typeof initialView & { targetDepth?: number };
// The camera path, flown by the path mode or as the animation camera while
// the geometry moves, travels with the animation setup; links made before
// it fly none.
export type SpatialAnimation = Omit<
  AnimationSettings<AnimationMode, Target>,
  "camera"
> & {
  camera: CameraMode;
  path: CameraPath;
  // The ray the camera rides while light is traced; links made before it
  // ride the default when asked to.
  ride: Ride;
  // How the duration is spent (see timing.ts); links made before it play
  // once, steadily.
  repeat: Repeat;
  pace: Pace;
  // How the probe moves while parameters vary; links made before it keep
  // it at its t, or its row and column. Holding a grid probe at its own
  // parameters (point) is left out of links made before it.
  probeMotion: ProbeMotion;
  // Whether frames calculated while playing keep a receiver's refinement
  // levels, rather than one level coarser (see playbackRefinement); off,
  // and left out, unless chosen, as in links made before it.
  fullRefinement?: true;
  // Whether a story's level track rests at its bracket's levels (see
  // story.ts's holdPlan); off, and left out, unless chosen, as in links
  // made before it. It applies only while the study is its story's.
  holds?: true;
  // The phrase a phrase animation plays (see phrase.ts); links made before
  // phrases have none.
  phrase?: SpatialPhrase;
};
export type SpatialStudy = {
  family?: SpatialFamilySettings;
  config: SpatialConfig;
  layers: Layers;
  view: SpatialCamera;
  animation: SpatialAnimation;
  // The parameter probe, off in links made before it.
  probe: Probe;
  // The cutaway plane, off in links made before it.
  cut: Cut;
  // Seeing through sheets, opaque and hiding hidden lines in links made
  // before it, and the line weight, hairlines in links made before it.
  sight: Sight;
  // The manual camera's projection, orthographic in links made before it.
  projection: Projection;
  // The chosen lens's angle in degrees, kept while a named lens is shown;
  // the normal lens's in links made before it.
  lensAngle: number;
  // The curated event the study opened as (see story.ts), absent from
  // every other study and from links made before stories.
  story?: StoryId;
  // Three bodies in space, open over this study; absent from every other
  // study and from links made before it.
  threeBody?: SpaceStudy;
  // The Menger study, open over this study (web/recursive-solid); absent
  // from every other study and from links made before it.
  recursiveSolid?: MengerStudy;
  // The rolling oloid, open over this study (web/oloid); absent from every
  // other study and from links made before it.
  oloid?: OloidStudy;
  // Make physical's settings for the study's curve, and whether the
  // workshop is open over it; absent until it is first opened, and from
  // links made before it.
  physical?: PathPhysical;
  // Make physical's settings for the study's surface patch or level set,
  // and whether its workshop is open over it; absent until it is first
  // opened, unless the study is one of the catalog's presets, and from
  // links made before it.
  surfacePhysical?: SurfacePhysical;
  // Make physical's settings for the light on the study's receiver, and whether its
  // workshop is open over it; absent until it is first opened, and from links made before
  // it.
  lightPhysical?: ReliefPhysical;
};
export const defaultAnimation: SpatialAnimation = {
  mode: "reveal",
  camera: "hold",
  duration: 10,
  tracks: [],
  path: defaultPath,
  ride: defaultRide,
  repeat: "once",
  pace: "steady",
  probeMotion: "stays",
};
// A preset's flight as the animation setup (see presets.ts's Flight): its
// camera path flown with the geometry fixed, or while the geometry moves,
// or none.
function flightAnimation(flight?: Flight): SpatialAnimation {
  if (!flight) return structuredClone(defaultAnimation);
  const flown = {
    ...structuredClone(defaultAnimation),
    path: structuredClone(flight.path),
    duration: flight.duration,
    repeat: flight.repeat ?? defaultAnimation.repeat,
    pace: flight.pace ?? defaultAnimation.pace,
  };
  const { animate, ride } = flight;
  if (flight.phrase)
    return {
      ...flown,
      mode: "phrase",
      duration: phraseDuration(flight.phrase),
      phrase: structuredClone(flight.phrase),
    };
  if (!animate) return { ...flown, mode: "path" };
  return {
    ...flown,
    mode: animate.mode,
    // The ray is ridden, or the path flown, while the geometry moves.
    camera: ride ? "ride" : (flight.camera ?? "path"),
    ride: structuredClone(ride ?? defaultRide),
    tracks: structuredClone(animate.tracks ?? []),
    probeMotion: animate.probe ?? defaultAnimation.probeMotion,
    ...(flight.holds && { holds: true as const }),
  };
}
// The study an example opens: its own fields, and the notebook's defaults
// for every other, so that nothing of the study before it remains.
export function presetStudy(index: number): SpatialStudy {
  const preset = spatialPresets[index];
  return {
    config: structuredClone(preset.config),
    layers: { ...defaultLayers, ...preset.layers },
    view: { ...(preset.view ?? initialView) },
    animation: { ...flightAnimation(preset.flight), ...preset.timing },
    probe: structuredClone(preset.probe ?? defaultProbe),
    cut: structuredClone(preset.cut ?? defaultCut),
    sight: structuredClone(preset.sight ?? defaultSight),
    projection: preset.projection ?? "orthographic",
    lensAngle: preset.lensAngle ?? lensAngles.initial,
    ...(preset.story && { story: preset.story }),
    ...(preset.family && { family: structuredClone(preset.family) }),
    ...(preset.physical && { physical: structuredClone(preset.physical) }),
    ...(preset.surfacePhysical && {
      surfacePhysical: structuredClone(preset.surfacePhysical),
    }),
  };
}

const vec3 = {
  fields: { x: "number", y: "number", z: "number" },
} satisfies SchemaOf<Vec3>;
const family = {
  fields: { enabled: "boolean", from: "number", to: "number", count: "number" },
} as const;
const config: SchemaOf<SpatialConfig> = {
  fields: {
    allPaths: { optional: "boolean" },
    format: {
      options: {
        torus: true,
        parametric: true,
        harmonic: true,
        field: true,
        pursuit: true,
        surface: true,
        rays: true,
        implicit: true,
      },
    },
    construction: {
      options: {
        developable: true,
        involute: true,
        "tangent-foot": true,
        orthotomic: true,
        inversion: true,
        framed: true,
        ruled: true,
        canal: true,
        none: true,
      },
    },
    pole: vec3,
    input: {
      options: {
        base: true,
        "tangent-foot": true,
        orthotomic: true,
        involute: true,
        coil: true,
      },
    },
    // restart is absent in links made before it, which never restart.
    unwinding: {
      fields: {
        anchor: "number",
        offset: "number",
        restart: { optional: "boolean" },
      },
    },
    coil: { fields: { radius: "number", angle: "number", turns: "number" } },
    inversion: {
      fields: {
        center: vec3,
        radius: "number",
        input: {
          options: { base: true, "tangent-foot": true, orthotomic: true },
        },
      },
    },
    involute: {
      fields: {
        anchor: "number",
        offset: "number",
        family,
        restart: { optional: "boolean" },
      },
    },
    harmonic: {
      fields: {
        center: vec3,
        terms: {
          list: { fields: { frequency: "number", cosine: vec3, sine: vec3 } },
          max: maxHarmonicTerms,
        },
        min: "number",
        max: "number",
      },
    },
    frame: {
      fields: {
        kind: { options: { "rotation-minimizing": true, frenet: true } },
        reference: vec3,
        angle: "number",
        twist: "number",
        offset: "number",
        width: "number",
        strands: "number",
        closure: { options: { seam: true, distribute: true } },
      },
    },
    ruled: {
      fields: {
        partner: { options: { chord: true, thread: true } },
        thread: { fields: { x: "text", y: "text", z: "text" } },
        rate: "number",
        shift: "number",
      },
    },
    canal: {
      fields: { radius: "number", profile: "text", meridians: "number" },
    },
    field: {
      fields: {
        x: "text",
        y: "text",
        z: "text",
        seeds: { list: vec3, max: maxSpatialSeeds },
        escape: "number",
        min: "number",
        max: "number",
        a: "number",
      },
    },
    pursuit: {
      fields: {
        pursuers: {
          list: {
            fields: { x: "number", y: "number", z: "number", speed: "number" },
          },
          max: maxSpatialPursuers,
        },
        capture: "number",
        min: "number",
        max: "number",
      },
    },
    surface: {
      fields: {
        kind: {
          options: {
            ellipsoid: true,
            torus: true,
            cylinder: true,
            paraboloid: true,
            monkey: true,
            "helicoid-catenoid": true,
          },
        },
        a: "number",
        b: "number",
        c: "number",
        uMin: "number",
        uMax: "number",
        vMin: "number",
        vMax: "number",
        uSamples: "number",
        vSamples: "number",
        curves: "number",
        reverse: "boolean",
        offset: "number",
        reach: "number",
        edges: { optional: "boolean" },
        ridges: { optional: "boolean" },
        // The focal sheets on a kind that offers them on request; links
        // made before them have none.
        focal: { optional: "boolean" },
        geodesics: {
          optional: {
            fields: {
              u: "number",
              v: "number",
              direction: "number",
              spread: "number",
              count: "number",
              length: "number",
              samples: "number",
              selected: "number",
              // A carried arrow; links made before it have none, and
              // links made before polygons have no vertices.
              transport: {
                optional: {
                  fields: {
                    path: {
                      options: { thread: true, triangle: true, polygon: true },
                    },
                    angle: "number",
                    size: "number",
                    arrows: "number",
                    vertices: {
                      optional: {
                        list: { fields: { u: "number", v: "number" } },
                        max: maxPolygonVertices,
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
    rays: {
      fields: {
        interaction: { options: { reflect: true, refract: true } },
        n1: "number",
        n2: "number",
        light: { options: { parallel: true, point: true } },
        azimuth: "number",
        elevation: "number",
        source: vec3,
        length: "number",
        stop: { optional: "boolean" },
        edges: { optional: "boolean" },
        receiver: {
          fields: {
            plane: { options: { none: true, x: true, y: true, z: true } },
            at: "number",
            c1: "number",
            c2: "number",
            size: "number",
            bins: "number",
            tilt: { optional: "number" },
            refine: { optional: "number" },
            refineView: { optional: "boolean" },
          },
        },
      },
    },
    implicit: {
      fields: {
        f: "text",
        a: "number",
        level: "number",
        box: {
          fields: {
            xMin: "number",
            xMax: "number",
            yMin: "number",
            yMax: "number",
            zMin: "number",
            zMax: "number",
          },
        },
        cells: "number",
        refine: "number",
        sections: {
          fields: {
            normal: vec3,
            from: "number",
            to: "number",
            count: "number",
          },
        },
      },
    },
    curve: {
      fields: {
        x: "text",
        y: "text",
        z: "text",
        min: "number",
        max: "number",
        a: "number",
      },
    },
    radius: "number",
    tube: "number",
    length: "number",
    p: "number",
    q: "number",
    samples: "number",
    lines: "number",
    adaptive: "boolean",
    adaptiveSurface: { optional: "boolean" },
    adaptiveView: { optional: "boolean" },
    adaptiveFrame: { optional: "boolean" },
    shadow: {
      optional: {
        fields: {
          plane: { options: { x: true, y: true, z: true } },
          at: "number",
          grid: { optional: "boolean" },
          allPaths: { optional: "boolean" },
        },
      },
    },
  },
};

// The orbit and zoom limits of the drawing's own controls; a study not
// refined to its view draws a deeper zoom at spatialPlainZoom.
const view: SchemaOf<SpatialCamera> = {
  fields: {
    yaw: "number",
    pitch: { range: [-1.5, 1.5] },
    zoom: { range: [0.2, viewZoom] },
    panX: "number",
    panY: "number",
    targetDepth: { optional: "number" },
  },
};

// The probe's place, as fractions along the base's samples (or a
// surface's rows) and across a surface's columns, and what it describes.
const probe: SchemaOf<Probe> = {
  fields: {
    enabled: "boolean",
    position: { range: [0, 1] },
    target: {
      options: {
        curve: true,
        surface: true,
        offset: true,
        focal1: true,
        focal2: true,
        light: true,
        mirror: true,
      },
    },
    across: { range: [0, 1] },
    // Absent in links made before the curve probe stood between samples,
    // which snap it to the nearest sample.
    between: { optional: "boolean" },
    // Absent in links made before a patch's probe stood between its grid
    // samples, which snap it to the nearest sample.
    betweenGrid: { optional: "boolean" },
    // Absent in links made before the surface probe plotted across its
    // columns, whose plots run along the rows.
    plots: { optional: { options: { along: true, around: true, both: true } } },
  },
};

// The cutaway plane, within the limits its fields enforce.
const bounded: { range: [number, number] } = {
  range: [-maxCutValue, maxCutValue],
};
// Other planes are absent from links made before them, and from links of
// one-plane cuts.
const cutNormal = { fields: { x: bounded, y: bounded, z: bounded } };
const cut: SchemaOf<Cut> = {
  fields: {
    enabled: "boolean",
    normal: cutNormal,
    offset: bounded,
    cuts: { options: { surface: true, sheets: true, all: true } },
    edge: "boolean",
    others: {
      optional: {
        list: { fields: { normal: cutNormal, offset: bounded } },
        max: maxCutPlanes - 1,
      },
    },
    beyond: { optional: { options: { every: true, any: true } } },
  },
};

// Key views within the drawing's own orbit and zoom limits; turns are
// checked to be whole below.
const path: SchemaOf<CameraPath> = {
  fields: {
    style: { options: { steady: true, smooth: true } },
    ease: { optional: "boolean" },
    easingFactor: { optional: { range: [0, 1] } },
    // Links made before the pivot have none: the plane.
    pivot: { optional: { options: { plane: true, geometry: true } } },
    // Links made before fitting have none: every frame is drawn about the
    // study as playback starts.
    fit: { optional: "boolean" },
    keys: {
      list: {
        fields: {
          name: "text",
          yaw: "number",
          pitch: { range: pitchRange },
          zoom: { range: zoomRange },
          panX: "number",
          panY: "number",
          turns: { range: [-maxTurns, maxTurns] },
          // Links made before leg times have none: every leg takes 1.
          leg: { optional: { range: legRange } },
        },
      },
      max: maxKeys,
    },
  },
};
function cameraPath(value: unknown): CameraPath {
  const out = conform(value, path, defaultPath, "animation.path");
  out.keys.forEach((key, k) => {
    const field = `animation.path.keys[${k}]`;
    if (key.name.length > maxKeyName)
      throw new LinkError(
        `${field}.name`,
        `${field}.name is too long (at most ${maxKeyName} characters).`,
      );
    if (!Number.isInteger(key.turns))
      throw new LinkError(
        `${field}.turns`,
        `${field}.turns must be a whole number.`,
      );
    if (k === 0 && key.turns !== 0)
      throw new LinkError(
        `${field}.turns`,
        `${field}.turns must be 0: the first view has no leg before it.`,
      );
    if (k === 0 && key.leg !== undefined && key.leg !== 1)
      throw new LinkError(
        `${field}.leg`,
        `${field}.leg must be 1: the first view has no leg before it.`,
      );
  });
  return out;
}

// A phrase over the linked study: its tracks among the targets the study
// offers a phrase, every phase within the shared limits, and each view a
// key view within the orbit and zoom limits, or "entry".
function animationPhrase(value: unknown, config: SpatialConfig): SpatialPhrase {
  const offered = spatialPhraseTargets(config);
  const targetOptions = {
    options: Object.fromEntries(offered.map((t) => [t, true])) as Record<
      Target,
      true
    >,
  };
  type Phases = Omit<SpatialPhrase, "phases"> & {
    phases: Omit<SpatialPhrasePhase, "view">[];
  };
  const schema: SchemaOf<Phases> = {
    fields: {
      target: targetOptions,
      // Further parameters; spatialPhraseError refuses repeats.
      also: { optional: { list: targetOptions, max: maxPhraseTracks - 1 } },
      opening: { range: [0, 1] },
      phases: {
        list: {
          fields: {
            name: "text",
            duration: { range: [0.1, 3600] },
            pace: { options: { steady: true, ease: true } },
            key: { optional: "text" },
            // A further parameter's key, by its target.
            keys: {
              optional: {
                fields: Object.fromEntries(
                  offered.map((t) => [t, { optional: "text" }]),
                ) as Record<Target, { optional: "text" }>,
              },
            },
            layers: {
              optional: {
                fields: Object.fromEntries(
                  Object.keys(defaultLayers).map((k) => [
                    k,
                    { optional: "boolean" },
                  ]),
                ) as SchemaOf<Partial<Layers>> extends { fields: infer F }
                  ? F
                  : never,
              },
            },
            reveal: { optional: { range: [0, 1] } },
          },
        },
        max: maxPhases,
      },
    },
  };
  const phrase = withPhaseViews<SpatialPhrase>(
    value,
    "animation.phrase",
    (rest) => conform<Phases>(rest, schema, undefined, "animation.phrase"),
    (view, field) => spatialPhraseKeyView(view, field, viewZoom),
  );
  const error = spatialPhraseError(config, phrase);
  if (error) throw new LinkError("animation.phrase", error);
  return phrase;
}

// The ride's crossing, −1 for the middle one, and its distances within
// their limits; the lower limit itself is refused below.
const crossing: { range: [number, number] } = { range: [-1, 100000] };
const ride: SchemaOf<Ride> = {
  fields: {
    i: crossing,
    j: crossing,
    follow: { range: rideRange },
    turn: { range: rideRange },
  },
};
function riding(value: unknown): Ride {
  const out = conform(value, ride, defaultRide, "animation.ride");
  for (const key of ["i", "j"] as const)
    if (!Number.isInteger(out[key]))
      throw new LinkError(
        `animation.ride.${key}`,
        `animation.ride.${key} must be a whole number.`,
      );
  for (const key of ["follow", "turn"] as const)
    if (!(out[key] > rideRange[0]))
      throw new LinkError(
        `animation.ride.${key}`,
        `animation.ride.${key} must be more than ${rideRange[0]}.`,
      );
  return out;
}

const sight: SchemaOf<Sight> = {
  fields: {
    sheets: { options: { opaque: true, through: true } },
    opacity: { range: opacityRange },
    hidden: { options: { hide: true, faint: true, dashed: true } },
    weight: lineWeightSchema,
    // Even in links made before strokes could taper.
    depth: { optional: { options: { even: true, taper: true } } },
    // In space in links made before dashes could be measured on the page.
    dashes: { optional: { options: { space: true, page: true } } },
    // Once, behind the nearest sheet, in links made before fading behind
    // each layer.
    fade: { optional: { options: { nearest: true, each: true } } },
    // As other lines, in links made before the probe had its own way.
    probe: { optional: { options: { hide: true, faint: true, dashed: true } } },
  },
};

const motion = spatialProbeMotionSchema;

const projection: SchemaOf<Projection> = {
  options: Object.fromEntries(
    Object.keys(projections).map((p) => [p, true]),
  ) as Record<Projection, true>,
};

// The chosen lens's angle, in the whole degrees its slider moves by.
function wholeAngle(value: unknown) {
  const out = conform(
    value,
    { range: [lensAngles.min, lensAngles.max] },
    lensAngles.initial,
    "lensAngle",
  );
  if (!Number.isInteger(out))
    throw new LinkError("lensAngle", "lensAngle must be a whole number.");
  return out;
}

export function spatialStudy(value: unknown): SpatialStudy {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new LinkError(
      "study",
      "This link's study must be a group of fields.",
    );
  const raw = value as Record<string, unknown>;
  for (const key of Object.keys(raw))
    if (
      ![
        "config",
        "layers",
        "view",
        "animation",
        "probe",
        "cut",
        "sight",
        "projection",
        "lensAngle",
        "story",
        "family",
        "threeBody",
        "recursiveSolid",
        "oloid",
        "physical",
        "surfacePhysical",
        "lightPhysical",
      ].includes(key)
    )
      throw new LinkError(key, `${key} is not a known field.`);
  const conformed = conform(
    raw.config,
    config,
    spatialPresets[0].config,
    "config",
  );
  const study = {
    // What the surface's kind does not offer is turned off, so a link
    // that asks for it opens as the kind draws.
    config: { ...conformed, surface: offered(conformed.surface) },
    layers: conform(raw.layers, flags(defaultLayers), defaultLayers, "layers"),
    view: conform(raw.view, view, initialView, "view"),
  };
  // The path, and the camera that flies it, are the 3D notebook's own part
  // of the animation setup.
  const grouped =
    typeof raw.animation === "object" &&
    raw.animation !== null &&
    !Array.isArray(raw.animation);
  const {
    path: flight,
    ride: rode,
    repeat,
    pace,
    probeMotion,
    fullRefinement,
    holds,
    phrase,
    ...shared
  } = grouped ? (raw.animation as Record<string, unknown>) : {};
  const flying = shared.camera === "path",
    rides = shared.camera === "ride";
  if (flying || rides) delete shared.camera;
  const settings = animationSettings(
    grouped ? shared : raw.animation,
    {
      reveal: true,
      parameters: true,
      orbit: true,
      trace: true,
      probe: true,
      cut: true,
      path: true,
      phrase: true,
    },
    availableTargets(study.config),
    { ...defaultAnimation, camera: "hold" },
  );
  const animation: SpatialAnimation = {
    ...settings,
    ...(flying && { camera: "path" }),
    ...(rides && { camera: "ride" }),
    path: cameraPath(flight),
    ride: riding(rode),
    ...animationTiming({ repeat, pace }, "animation"),
    probeMotion: conform(
      probeMotion,
      motion,
      defaultAnimation.probeMotion,
      "animation.probeMotion",
    ),
    ...(conform<boolean>(
      fullRefinement,
      "boolean",
      false,
      "animation.fullRefinement",
    ) && { fullRefinement: true as const }),
    ...(conform<boolean>(holds, "boolean", false, "animation.holds") && {
      holds: true as const,
    }),
    ...(phrase !== undefined && {
      phrase: animationPhrase(phrase, study.config),
    }),
  };
  if (animation.mode === "phrase" && !animation.phrase)
    throw new LinkError(
      "animation.phrase",
      "A phrase animation needs phase settings.",
    );
  if (rides && animation.mode !== "trace")
    throw new LinkError(
      "animation.camera",
      "animation.camera rides a ray only while light is traced.",
    );
  if (flying && animation.mode === "orbit")
    throw new LinkError(
      "animation.camera",
      "animation.camera flies key views only while the geometry moves, not while the orbit turns the camera.",
    );
  if (animation.mode === "trace" && study.config.format !== "rays")
    throw new LinkError(
      "animation.mode",
      "animation.mode traces light only in a mirror or interface study.",
    );
  // A probe snapped to samples carries no between flag, nor one snapped to
  // a grid a betweenGrid flag, as the notebook keeps them, so a link's
  // false and its absence open the same study. Plots along the rows,
  // likewise, carry no plots field.
  const { between, betweenGrid, plots, ...snapped } = conform(
    raw.probe,
    probe,
    defaultProbe,
    "probe",
  );
  const probed: Probe = {
    ...snapped,
    ...(between && { between }),
    ...(betweenGrid && { betweenGrid }),
    ...(plots && plots !== "along" && { plots }),
  };
  // A surface patch offered no probe before the probe had a target, so a
  // link from then opens without it, as it drew.
  if (
    study.config.format === "surface" &&
    typeof raw.probe === "object" &&
    raw.probe !== null &&
    !("target" in raw.probe)
  )
    probed.enabled = false;
  // A mirror or interface had no probe before it could describe the light
  // or the mirror, so a link from then, whose probe describes something
  // else, opens without it, as it drew.
  if (
    study.config.format === "rays" &&
    probed.target !== "light" &&
    probed.target !== "mirror"
  )
    probed.enabled = false;
  if (
    animation.mode === "probe" &&
    !(probed.enabled && probeSupport(study.config).available)
  )
    throw new LinkError(
      "animation.mode",
      "animation.mode moves the probe only while it is on in a study that offers it.",
    );
  // A grid has rows, not a length, and on the curve its point is its t:
  // the probe stays, as the panel's does.
  animation.probeMotion = motionOn(
    probeTarget(study.config, probed),
    animation.probeMotion,
  );
  const cutting = conform(raw.cut, cut, defaultCut, "cut");
  if (cutting.enabled && "message" in cutPlane(cutting))
    throw new LinkError("cut.normal", "cut.normal must not be zero.");
  if (cutting.enabled)
    cutting.others?.forEach((p, i) => {
      if (!(Math.hypot(p.normal.x, p.normal.y, p.normal.z) > 0))
        throw new LinkError(
          `cut.others[${i}].normal`,
          `cut.others[${i}].normal must not be zero.`,
        );
    });
  if (animation.mode === "cut" && !cutting.enabled)
    throw new LinkError(
      "animation.mode",
      "animation.mode peels with the cut only while the cut is on.",
    );
  const engraving = spatialFamilyLink(raw.family, study.config);
  // A family flying over its still loops however the study's own
  // animation is set (camera-composition.ts).
  if (
    animation.repeat === "loop" &&
    !loops(animation.mode) &&
    !(engraving?.enabled && flightLoops(engraving.motion))
  )
    throw new LinkError(
      "animation.repeat",
      "animation.repeat loops only an orbit, parameter tracks, the probe, a camera path, a phrase or a family's flight through key views, which can return to their start.",
    );
  return {
    ...study,
    ...(engraving && { family: engraving }),
    animation,
    probe: probed,
    cut: cutting,
    sight: conform(
      raw.sight,
      sight,
      { ...defaultSight, weight: legacyWeight },
      "sight",
    ),
    projection: conform(
      raw.projection,
      projection,
      "orthographic",
      "projection",
    ),
    lensAngle: wholeAngle(raw.lensAngle),
    ...(raw.threeBody !== undefined && {
      threeBody: spaceThreeBodyStudy(raw.threeBody),
    }),
    ...(raw.recursiveSolid !== undefined && {
      recursiveSolid: mengerStudyLink(raw.recursiveSolid, "recursiveSolid"),
    }),
    ...(raw.oloid !== undefined && {
      oloid: oloidStudyLink(raw.oloid, "oloid"),
    }),
    ...(raw.physical !== undefined && {
      physical: pathPhysicalLink(raw.physical, "physical"),
    }),
    ...(raw.surfacePhysical !== undefined && {
      surfacePhysical: surfacePhysicalLink(
        raw.surfacePhysical,
        "surfacePhysical",
      ),
    }),
    ...(raw.lightPhysical !== undefined && {
      lightPhysical: reliefLink(raw.lightPhysical, "lightPhysical"),
    }),
    // A story is kept however the study has changed since; it applies only
    // while the study is its recipe (story.ts's storyContext).
    ...(raw.story !== undefined && {
      story: conform<StoryId>(
        raw.story,
        {
          options: Object.fromEntries(
            storyIds.map((id) => [id, true]),
          ) as Record<StoryId, true>,
        },
        storyIds[0],
        "story",
      ),
    }),
  };
}

// What each kept workshop opens on, for a link that cannot carry a value as it
// was left.
linkedGroups("3d", spatialStudy, {
  physical: (_: unknown, study) =>
    study.config.format === "field"
      ? defaultFlightPhysical(flightRun(study.config.field))
      : study.config.format === "pursuit"
        ? defaultChasePhysical(chaseRun(study.config.pursuit))
        : familyEntry(study.config, study.family)
          ? defaultFamilyPhysical()
          : defaultPathPhysical("spatial"),
  surfacePhysical: (_: unknown, study) => {
    const source = studySurface(study.config);
    return defaultSurfacePhysical(source ?? ({ kind: "patch" } as never));
  },
  lightPhysical: (p: ReliefPhysical) => openingRelief("receiver", p),
  "threeBody.physical": (_: unknown, study) =>
    defaultHistoryPhysical(
      spaceConfigurations[study.threeBody!.configuration].print,
      3,
      Infinity,
    ),
  "recursiveSolid.physical": (_: unknown, study) =>
    defaultRecursivePhysical(study.recursiveSolid!.generation),
  "oloid.physical": () => defaultOloidPhysical,
});

// Three bodies in space: the configuration, the initial state and duration
// once edited, playback speed, presentation, frame, camera mode, the manual
// camera and weight; never the history or the playback position. Go
// validates the state again, including the total mass, the speed and the
// closest start.

// A three-body study's own fields, with Make physical's settings conformed
// apart: the workshop's settings have a schema of their own.
function withHistoryPhysical<T extends object>(
  value: unknown,
  conformRest: (rest: unknown) => T,
): T & { physical?: HistoryPhysical } {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return conformRest(value);
  const { physical, ...rest } = value as Record<string, unknown>;
  return {
    ...conformRest(rest),
    ...(physical !== undefined && {
      physical: historyPhysicalLink(physical, "threeBody.physical"),
    }),
  };
}
function spaceThreeBodyStudy(value: unknown): SpaceStudy {
  return withHistoryPhysical(value, (rest) => spaceThreeBodyStudyFields(rest));
}
function spaceThreeBodyStudyFields(
  value: unknown,
): Omit<SpaceStudy, "physical"> {
  const L = spaceLimits;
  const within = (r: number) => ({ range: [-r, r] as [number, number] });
  const coordinates = (r: number) => ({
    fields: { x: within(r), y: within(r), z: within(r) },
  });
  const body = {
    fields: {
      mass: { range: [L.minMass, 1] as [number, number] },
      position: coordinates(L.coordinate),
      velocity: coordinates(L.speed),
    },
  };
  const out = conform<Omit<SpaceStudy, "physical">>(
    value,
    {
      fields: {
        configuration: {
          options: Object.fromEntries(
            spaceNames.map((n) => [n, true]),
          ) as Record<(typeof spaceNames)[number], true>,
        },
        bodies: { optional: { tuple: body, length: 3 } },
        duration: { optional: { range: [0, L.duration] } },
        speed: { range: [...L.speeds] },
        trail: { options: { whole: true, window: true } },
        window: { range: [...L.windows] },
        ghost: "boolean",
        triangle: "boolean",
        plane: "boolean",
        framing: { options: { whole: true, close: true, pair: true } },
        camera: { options: { hold: true, orbit: true } },
        view: {
          fields: {
            yaw: "number",
            pitch: { range: [-L.pitch, L.pitch] },
            zoom: { range: [...L.zoom] },
            panX: "number",
            panY: "number",
          },
        },
        opens: { optional: { options: { end: true } } },
        weight: lineWeightSchema,
      },
    },
    undefined,
    "threeBody",
  );
  if (out.duration !== undefined && !(out.duration > 0))
    throw new LinkError(
      "threeBody.duration",
      `threeBody.duration must be above 0 and at most ${L.duration}.`,
    );
  return out;
}
