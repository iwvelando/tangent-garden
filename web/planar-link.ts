import {
  defaultHistoryPhysical,
  historyPhysicalLink,
  type HistoryPhysical,
} from "./threebody/print";
import { rectangleAspectRange } from "./rectangle-mode";
import {
  maps,
  memberCount,
  memberInterval,
  supportedSource,
  loomPaths,
  mapMotion,
  type LoomStudy,
} from "./loom/model";
import { defaultFamilyAnimation, type FamilyAnimation } from "./family-motion";
import { flightLoops } from "./camera-composition";
import {
  planarEngravingError,
  type PlanarEngravingPhrase,
} from "./planar-engraving";
import { laceLimits, laceViewAddress, type LaceStudy } from "./lace/model";
import {
  physicalVersion,
  profileLinkSchema,
  profileText,
} from "./lace/physical";
import {
  deepestDepth,
  laceTilings,
  sidesOf,
  tilingOf,
  type LaceTilingId,
} from "./lace/tilings";
import {
  laceMotifs,
  loopMaxFrequency,
  type LaceMotifField,
  type LaceMotifId,
} from "./lace/motifs";
import { planarStoryIds, type PlanarStoryId } from "./planar-story";
import { diskLimits } from "./disk-mode";
import { shortenLimits, type ShortenStudy } from "./shorten/model";
import { threeBodyLimits, type ThreeBodyStudy } from "./threebody/model";
import {
  escapeReliefLink,
  openingEscapeRelief,
  openingRelief,
  reliefLink,
  type EscapePhysical,
  type ReliefPhysical,
} from "./relief/model";
import { mountSchema, mountText } from "./relief/keyhole";
import { eyeSchema } from "./lace/eye";
import {
  threeBodyConfigurations,
  threeBodyNames,
} from "./threebody/configurations";
import { defaultZoetrope, zoetropeLink } from "./zoetrope/model";
import { defaultZoetropePhysical } from "./zoetrope/physical";
import { defaultEscape, escapeLimits, type EscapeStudy } from "./escape/study";
import { defaultNewton, newtonLimits, type NewtonStudy } from "./newton/study";
import {
  defaultRecursive,
  recursiveFamilies,
  recursiveLimits,
  type RecursiveStudy,
} from "./recursive/model";
import {
  gardenLimits,
  gardenSeed,
  gardenView,
  type GardenCircle,
  type GardenStudy,
} from "./garden/model";
import {
  admittedSplit,
  gardenSeeds,
  seedOf,
  splitOf,
  type GardenSeedId,
} from "./garden/seeds";
import {
  familyDefaults,
  familyTargets,
  type FamilySettings,
} from "./planar-family";
// The 2D notebook's study in a portable link (see study-link.ts).
import {
  animationSettings,
  animationTiming,
  conform,
  defaultTiming,
  flags,
  LinkError,
  linkedGroups,
  withPhaseViews,
  type AnimationSettings,
  type SchemaOf,
  type Timing,
} from "./study-link";
import {
  maxPursuers,
  maxSeeds,
  maxTerms,
  type Bounds,
  type Config,
  type Kind,
  type PoleKind,
  type Vec,
  type Window,
  usesPole,
} from "./types";
import { presets } from "./presets";
import { boundText } from "./engine-client";
import {
  availableTargets,
  canTrace,
  loops,
  type AnimationMode,
  type Target,
} from "./animation";
import type { Layers } from "./Plot";
import { completeLayers, defaultLayers } from "./planar-layers";
export { defaultLayers } from "./planar-layers";
import { lineWeightSchema, type LineWeight } from "./line-weight";
import { probeMotionSchema, type ProbeMotion } from "./probe";
import { defaultProbe, probeSupported, type PlanarProbe } from "./planar-probe";
import { viewZoom } from "./refinement";
import { legRange, maxKeyName, maxKeys, type KeyBase } from "./key-views";
import type { PlanarPath } from "./planar-path";
import type { PaneKey } from "./pane-flight";
import { loomZoomRange, type LoomPath } from "./loom/flight";
import {
  maxPhases,
  maxPhraseTracks,
  phraseError,
  phraseTargets,
  type Phrase,
  type PhrasePhase,
  type PhraseView,
} from "./phrase";

// The manual camera, offset from the fitted framing, which the drawing
// derives deterministically from the study: pixels of pan and a zoom factor.
export type PlotCamera = { x: number; y: number; zoom: number };
// The drawing allows the deeper zoom only when it is refined to its view.
export const zoomRange: [number, number] = [0.1, viewZoom];
// Repeat and pace are the timing every notebook shares (timing.ts), and the
// probe's motion while parameters vary is the 3D notebook's (probe.ts).
// A camera path's key views, absent in links and presets without one.
export type PlanarAnimation = AnimationSettings<AnimationMode, Target> &
  Timing & {
    probeMotion: ProbeMotion;
    path?: PlanarPath;
    phrase?: Phrase;
    phraseLabelInDrawing?: boolean;
  };
export type PlanarStudy = {
  config: Config;
  // Domain bounds as entered, so constant expressions such as 2*pi survive.
  bounds: Bounds;
  // Ray length in optical studies, as a multiple of the drawing's span.
  length: number;
  // Whether optical rays stop at their caustic points; off in links made
  // before it.
  stop: boolean;
  // The pole construction remembered while another tab is chosen.
  poleKind: PoleKind;
  layers: Layers;
  camera: PlotCamera;
  // How wide lines are drawn; regular in links made before line weights.
  weight: LineWeight;
  // The probe, off in links made before it.
  probe: PlanarProbe;
  animation: PlanarAnimation;
  family?: FamilySettings;
  loom?: LoomStudy;
  // An Apollonian garden open over this study; absent in older links.
  garden?: GardenStudy;
  // Hyperbolic lace open over this study; absent in older links.
  lace?: LaceStudy;
  // Curves that smooth themselves open over this study; absent in older
  // links.
  shorten?: ShortenStudy;
  // Three bodies open over this study; absent in older links.
  threeBody?: ThreeBodyStudy;
  // The Mandelbrot and Julia sets open over this study; absent in older
  // links.
  escape?: EscapeStudy;
  // Newton basins open over this study; absent in older links.
  newton?: NewtonStudy;
  // Recursive geometry opens over this study; absent in older links.
  recursive?: RecursiveStudy;
  // Make physical's settings for this study's curves, and whether the
  // workshop is open; absent in older links.
  physical?: ReliefPhysical;
  // The planar event the study opened as (planar-story.ts), absent from
  // other studies and from links made before planar events.
  story?: PlanarStoryId;
};
export const defaultAnimation: PlanarAnimation = {
  mode: "reveal",
  camera: "hold",
  duration: 10,
  tracks: [],
  ...defaultTiming,
  probeMotion: "stays",
};
export const defaultLength = 0.8;
export const defaultCamera: PlotCamera = { x: 0, y: 0, zoom: 1 };
// The study an example opens: its own fields, and the notebook's defaults
// for every other, so that nothing of the study before it remains.
export function presetStudy(index: number): PlanarStudy {
  const preset = presets[index];
  const { kind, curve } = preset.config;
  return {
    config: structuredClone(preset.config),
    bounds: { min: boundText(curve.min), max: boundText(curve.max) },
    length: defaultLength,
    stop: !!preset.stop,
    poleKind: usesPole(kind) ? kind : "pedal",
    layers: completeLayers(preset.layers ?? {}),
    camera: { ...defaultCamera },
    weight: "regular",
    probe: structuredClone(preset.probe ?? defaultProbe),
    animation: structuredClone(preset.animation ?? defaultAnimation),
    ...(preset.family && { family: structuredClone(preset.family) }),
    ...(preset.story && { story: preset.story }),
  };
}

const vec = { fields: { x: "number", y: "number" } } satisfies SchemaOf<Vec>;
const window = {
  fields: { xMin: "number", xMax: "number", yMin: "number", yMax: "number" },
} satisfies SchemaOf<Window>;
const family = {
  fields: { enabled: "boolean", from: "number", to: "number", count: "number" },
} as const;
const kinds = {
  evolute: true,
  involute: true,
  catacaustic: true,
  diacaustic: true,
  offset: true,
  rolling: true,
  envelope: true,
  inversion: true,
  pedal: true,
  contrapedal: true,
  orthotomic: true,
} satisfies Record<Kind, true>;
const poleKinds = {
  pedal: true,
  contrapedal: true,
  orthotomic: true,
} satisfies Record<PoleKind, true>;
const config: SchemaOf<Config> = {
  fields: {
    kind: { options: kinds },
    curve: {
      fields: {
        format: {
          options: {
            parametric: true,
            cartesian: true,
            polar: true,
            roulette: true,
            lissajous: true,
            fourier: true,
            pursuit: true,
            field: true,
            implicit: true,
            attractor: true,
          },
        },
        x: "text",
        y: "text",
        r: "text",
        min: "number",
        max: "number",
        a: "number",
        roulette: {
          fields: {
            roll: { options: { inside: true, outside: true, line: true } },
            fixedRadius: "number",
            radius: "number",
            arm: "number",
            phase: "number",
          },
        },
        lissajous: {
          fields: {
            amplitudeX: "number",
            amplitudeY: "number",
            frequencyX: "number",
            frequencyY: "number",
            phase: "number",
          },
        },
        terms: {
          list: {
            fields: { frequency: "number", radius: "number", phase: "number" },
          },
          max: maxTerms,
        },
        pursuit: {
          fields: {
            pursuers: {
              list: { fields: { x: "number", y: "number", speed: "number" } },
              max: maxPursuers,
            },
            capture: "number",
          },
        },
        field: {
          fields: {
            x: "text",
            y: "text",
            seeds: { list: vec, max: maxSeeds },
            escape: "number",
          },
        },
        implicit: {
          fields: {
            f: "text",
            level: "number",
            family,
            window,
            cells: "number",
            stableNormals: { optional: "boolean" },
            // A disk mode; the worker refuses fractional indices.
            disk: {
              optional: {
                fields: {
                  order: { range: [...diskLimits.order] },
                  ring: { range: [...diskLimits.ring] },
                  radius: { range: [...diskLimits.radius] },
                },
              },
            },
            rectangle: {
              optional: { fields: { aspect: { range: rectangleAspectRange } } },
            },
            diskMix: {
              optional: {
                fields: {
                  radius: { range: [...diskLimits.radius] },
                  motion: { options: { sweep: true, oscillation: true } },
                  first: { range: [-1, 1] },
                  second: { range: [-1, 1] },
                  position: { range: [0, 4] },
                },
              },
            },
          },
        },
        attractor: {
          fields: {
            map: { options: { clifford: true, dejong: true, henon: true } },
            a: "number",
            b: "number",
            c: "number",
            d: "number",
            start: vec,
            discard: "number",
            iterates: "number",
            fit: "boolean",
            window,
            cells: "number",
          },
        },
      },
    },
    source: {
      fields: {
        kind: { options: { point: true, parallel: true } },
        position: vec,
        angle: "number",
        coordinates: {
          optional: { options: { cartesian: true, polar: true } },
        },
        radius: { optional: "number" },
        theta: { optional: "number" },
      },
    },
    nIncident: "number",
    pole: vec,
    nTransmitted: "number",
    offset: "number",
    distance: "number",
    stack: family,
    circles: "boolean",
    rolling: {
      fields: {
        side: { options: { left: true, right: true } },
        shape: { options: { circle: true, curve: true } },
        radius: "number",
        arm: "number",
        phase: "number",
        curve: {
          fields: {
            x: "text",
            y: "text",
            min: "number",
            max: "number",
            start: "number",
          },
        },
        point: vec,
      },
    },
    envelope: {
      fields: {
        mode: { options: { angle: true, chord: true, circle: true } },
        angle: "text",
        x: "text",
        y: "text",
        extend: "boolean",
        radius: "text",
      },
    },
    inversion: { fields: { center: vec, radius: "number" } },
    input: {
      options: {
        curve: true,
        evolute: true,
        offset: true,
        ...poleKinds,
      },
    },
    samples: "number",
    lines: "number",
    adaptive: { optional: "boolean" },
    adaptiveView: { optional: "boolean" },
    adaptiveFrame: { optional: "boolean" },
  },
};

// Key views within the drawing's deepest zoom; a study not refined to its
// view refuses a deeper one when it plays (planar-path.ts).
const planarPath: SchemaOf<PlanarPath> = {
  fields: {
    style: { options: { steady: true, smooth: true } },
    ease: { optional: "boolean" },
    easingFactor: { optional: { range: [0, 1] } },
    keys: {
      list: {
        fields: {
          name: "text",
          x: "number",
          y: "number",
          zoom: { range: zoomRange },
          leg: { optional: { range: legRange } },
        },
      },
      max: maxKeys,
    },
  },
};
// The study's own path, or a family's (field names which).
function cameraPath(value: unknown, at = "animation.path"): PlanarPath {
  const out = conform<PlanarPath>(
    value,
    planarPath,
    { style: "steady", keys: [] },
    at,
  );
  return pathKeys(out, at);
}
// A conformed path's names and first leg, which a schema cannot bound.
function pathKeys(out: PlanarPath, at: string) {
  out.keys.forEach((key, k) => {
    const field = `${at}.keys[${k}]`;
    if (key.name.length > maxKeyName)
      throw new LinkError(
        `${field}.name`,
        `${field}.name is too long (at most ${maxKeyName} characters).`,
      );
    if (k === 0 && key.leg !== undefined && key.leg !== 1)
      throw new LinkError(
        `${field}.leg`,
        `${field}.leg must be 1: the first view has no leg before it.`,
      );
  });
  return out;
}

// A standalone drawing's key-view flight (view-flight.ts): its path's
// keys, and a flight motion that has its views and no animation camera.
function viewFlight(
  out: { path?: PlanarPath; camera?: "path" },
  flight: boolean,
  at: string,
) {
  if (out.path) pathKeys(out.path, `${at}.path`);
  if (flight && !out.path)
    throw new LinkError(
      `${at}.path`,
      "A flight through key views needs its key views.",
    );
  if (flight && out.camera)
    throw new LinkError(
      `${at}.camera`,
      "A flight through key views is already the camera; it takes no animation camera.",
    );
}

const partialLayers: SchemaOf<Partial<Layers>> = {
  fields: {
    base: { optional: "boolean" },
    derived: { optional: "boolean" },
    lines: { optional: "boolean" },
    definitionGuides: { optional: "boolean" },
    rollingGuides: { optional: "boolean" },
    incident: { optional: "boolean" },
    virtual: { optional: "boolean" },
    axes: { optional: "boolean" },
  },
};
// A planar phrase's key view: a center and a zoom about the fitted framing.
const phraseView = (view: unknown, field: string) =>
  conform<PhraseView>(
    view,
    { fields: { x: "number", y: "number", zoom: { range: zoomRange } } },
    undefined,
    field,
  );

// An engraving phrase over a family of count members: spans, layer events
// and views, with no parameter tracks (planar-engraving.ts).
function engravingPhrase(
  value: unknown,
  count: number,
  path: string,
): PlanarEngravingPhrase {
  type Phases = Omit<PlanarEngravingPhrase, "phases"> & {
    phases: Omit<PlanarEngravingPhrase["phases"][number], "view">[];
  };
  const span = { fields: { first: "number", last: "number" } } as const;
  const schema: SchemaOf<Phases> = {
    fields: {
      opening: span,
      phases: {
        list: {
          fields: {
            name: "text",
            duration: { range: [0.1, 3600] },
            pace: { options: { steady: true, ease: true } },
            members: { optional: span },
            layers: { optional: partialLayers },
          },
        },
        max: maxPhases,
      },
    },
  };
  const phrase = withPhaseViews<PlanarEngravingPhrase>(
    value,
    path,
    (rest) => conform<Phases>(rest, schema, undefined, path),
    phraseView,
  );
  const error = planarEngravingError(phrase, count);
  if (error) throw new LinkError(path, error);
  return phrase;
}

function animationPhrase(value: unknown, config: Config): Phrase {
  const offered = phraseTargets(config);
  const targetOptions = {
    options: Object.fromEntries(offered.map((t) => [t, true])) as Record<
      Target,
      true
    >,
  };
  const schema: SchemaOf<
    Omit<Phrase, "phases"> & { phases: Omit<PhrasePhase, "view">[] }
  > = {
    fields: {
      target: targetOptions,
      // Further parameters; phraseError refuses repeats and the first's own.
      also: {
        optional: { list: targetOptions, max: maxPhraseTracks - 1 },
      },
      opening: {
        fields: {
          base: { range: [0, 1] },
          construction: { range: [0, 1] },
          derived: { range: [0, 1] },
        },
      },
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
            layers: { optional: partialLayers },
            reveal: {
              optional: {
                fields: {
                  base: { optional: { range: [0, 1] } },
                  construction: { optional: { range: [0, 1] } },
                  derived: { optional: { range: [0, 1] } },
                },
              },
            },
          },
        },
        max: maxPhases,
      },
    },
  };
  const phrase = withPhaseViews<Phrase>(
    value,
    "animation.phrase",
    (rest) =>
      conform<Omit<Phrase, "phases"> & { phases: Omit<PhrasePhase, "view">[] }>(
        rest,
        schema,
        undefined,
        "animation.phrase",
      ),
    phraseView,
  );
  const error = phraseError(config, phrase);
  if (error) throw new LinkError("animation.phrase", error);
  return phrase;
}

// The study a link describes, or a LinkError naming the first bad field.
export function planarStudy(value: unknown): PlanarStudy {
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
        "bounds",
        "length",
        "stop",
        "poleKind",
        "layers",
        "camera",
        "weight",
        "probe",
        "animation",
        "family",
        "loom",
        "garden",
        "lace",
        "shorten",
        "threeBody",
        "escape",
        "newton",
        "recursive",
        "story",
        "physical",
      ].includes(key)
    )
      throw new LinkError(key, `${key} is not a known field.`);
  const conformed = conform(raw.config, config, presets[0].config, "config");
  const { disk, diskMix, rectangle } = conformed.curve.implicit;
  if (rectangle && (disk || diskMix))
    throw new LinkError(
      "config.curve.implicit.rectangle",
      "Choose one membrane field.",
    );
  if (disk && diskMix)
    throw new LinkError(
      "config.curve.implicit.diskMix",
      "Choose one disk field.",
    );
  if (diskMix?.motion === "sweep" && diskMix.position > 1)
    throw new LinkError(
      "config.curve.implicit.diskMix.position",
      "The blend fraction must be from 0 to 1.",
    );
  // A polar source's radius or angle that the link leaves out reads as 0, as
  // its field shows it and as Go takes it; a Cartesian source keeps them
  // absent.
  const source = conformed.source;
  const study = {
    config:
      source.coordinates === "polar"
        ? {
            ...conformed,
            source: {
              ...source,
              radius: source.radius ?? 0,
              theta: source.theta ?? 0,
            },
          }
        : conformed,
    bounds: conform<Bounds>(
      raw.bounds,
      { fields: { min: "text", max: "text" } },
      undefined,
      "bounds",
    ),
    length: conform<number>(
      raw.length,
      { range: [0.1, 3] },
      defaultLength,
      "length",
    ),
    stop: conform<boolean>(raw.stop, "boolean", false, "stop"),
    poleKind: conform<PoleKind>(
      raw.poleKind,
      { options: poleKinds },
      "pedal",
      "poleKind",
    ),
    layers: completeLayers(
      conform<
        Omit<Layers, "definitionGuides" | "rollingGuides"> &
          Partial<Pick<Layers, "definitionGuides" | "rollingGuides">>
      >(
        raw.layers,
        {
          fields: {
            ...flags(defaultLayers).fields,
            definitionGuides: { optional: "boolean" },
            rollingGuides: { optional: "boolean" },
          },
        },
        defaultLayers,
        "layers",
      ),
    ),
    camera: conform<PlotCamera>(
      raw.camera,
      { fields: { x: "number", y: "number", zoom: { range: zoomRange } } },
      defaultCamera,
      "camera",
    ),
    weight: conform<LineWeight>(
      raw.weight,
      lineWeightSchema,
      "regular",
      "weight",
    ),
    probe: betweenOnlyWhenSet(
      conform<PlanarProbe>(
        raw.probe,
        {
          fields: {
            enabled: "boolean",
            position: { range: [0, 1] },
            // Absent in links made before the probe stood between samples,
            // which snap it to the nearest sample.
            between: { optional: "boolean" },
          },
        },
        defaultProbe,
        "probe",
      ),
    ),
  };
  const grouped =
    typeof raw.animation === "object" &&
    raw.animation !== null &&
    !Array.isArray(raw.animation);
  const {
    repeat,
    pace,
    probeMotion,
    path,
    phrase,
    phraseLabelInDrawing,
    ...shared
  } = grouped ? (raw.animation as Record<string, unknown>) : {};
  const animation: PlanarAnimation = {
    ...animationSettings(
      grouped ? shared : raw.animation,
      {
        reveal: true,
        parameters: true,
        trace: true,
        probe: true,
        path: true,
        phrase: true,
      },
      availableTargets(study.config),
      defaultAnimation,
    ),
    ...animationTiming({ repeat, pace }, "animation"),
    probeMotion: conform(
      probeMotion,
      probeMotionSchema,
      defaultAnimation.probeMotion,
      "animation.probeMotion",
    ),
    // Links made before 2D camera paths have none.
    ...(path !== undefined && { path: cameraPath(path) }),
    ...(phrase !== undefined && {
      phrase: animationPhrase(phrase, study.config),
    }),
    ...(phraseLabelInDrawing !== undefined && {
      phraseLabelInDrawing: conform<boolean>(
        phraseLabelInDrawing,
        "boolean",
        false,
        "animation.phraseLabelInDrawing",
      ),
    }),
  };
  if (animation.mode === "phrase" && !animation.phrase)
    throw new LinkError(
      "animation.phrase",
      "A phrase animation needs phase settings.",
    );
  if (
    animation.mode === "phrase" &&
    animation.camera !== "hold" &&
    animation.camera !== "current"
  )
    throw new LinkError(
      "animation.camera",
      "A phrase camera must hold the entry or current view.",
    );
  if (
    animation.mode === "probe" &&
    !(study.probe.enabled && probeSupported(study.config))
  )
    throw new LinkError(
      "animation.mode",
      "animation.mode moves the probe only while it is on, along a curve with a parameter.",
    );
  if (animation.repeat === "loop" && !loops(animation.mode))
    throw new LinkError(
      "animation.repeat",
      "animation.repeat loops only parameter tracks or a camera path, which can return to their start.",
    );
  if (animation.mode === "trace" && !canTrace(study.config))
    throw new LinkError(
      "animation.mode",
      "animation.mode traces light only in a catacaustic or diacaustic.",
    );
  // A family's phrase is conformed against its member count, after the
  // rest of the family, and its key views as a camera path.
  const rawFamily = raw.family as
    { animation?: { phrase?: unknown; path?: unknown } } | undefined;
  const rawAnimation =
    typeof rawFamily?.animation === "object" && rawFamily.animation !== null
      ? rawFamily.animation
      : undefined;
  const rawPhrase = rawAnimation?.phrase;
  const rawPath = rawAnimation?.path;
  const family =
    raw.family === undefined
      ? undefined
      : (conform<
          Omit<FamilySettings, "animation"> & {
            animation?: Omit<FamilyAnimation, "phrase" | "path">;
          }
        >(
          rawPhrase === undefined && rawPath === undefined
            ? raw.family
            : {
                ...rawFamily,
                animation: (({ phrase: _, path: __, ...rest }) => rest)(
                  rawAnimation!,
                ),
              },
          {
            fields: {
              enabled: "boolean",
              target: {
                options: {
                  rollArm: true,
                  rollPhase: true,
                  rollRadius: true,
                  rollFixed: true,
                  lissajousA: true,
                  lissajousB: true,
                  lissajousPhase: true,
                  contourLevel: true,
                  sourceTheta: true,
                  sourceRadius: true,
                  sourceX: true,
                  sourceY: true,
                  poleX: true,
                  poleY: true,
                  a: true,
                },
              },
              from: "number",
              to: "number",
              count: { range: [2, 32] },
              selected: { range: [0, 31] },
              presentation: { options: { family: true, selected: true } },
              allConstruction: { optional: "boolean" },
              animation: {
                optional: {
                  fields: {
                    mode: {
                      options: {
                        reveal: true,
                        window: true,
                        phrase: true,
                        path: true,
                      },
                    },
                    width: { range: [1, 32] },
                    duration: { range: [0.1, 3600] },
                    repeat: {
                      options: {
                        once: true,
                        "back-and-forth": true,
                        loop: true,
                      },
                    },
                    pace: { options: { steady: true, ease: true } },
                    camera: {
                      options: { hold: true, current: true, path: true },
                    },
                  },
                },
              },
              camera: {
                optional: {
                  fields: {
                    x: "number",
                    y: "number",
                    zoom: { range: zoomRange },
                  },
                },
              },
            },
          },
          {
            ...familyDefaults(study.config),
            animation: defaultFamilyAnimation,
          },
          "family",
        ) as FamilySettings);
  if (family) {
    if (
      family.animation &&
      (!Number.isInteger(family.animation.width) ||
        family.animation.width > family.count)
    )
      throw new LinkError(
        "family.animation.width",
        "family.animation.width must be a whole number within the family.",
      );
    if (!Number.isInteger(family.count))
      throw new LinkError(
        "family.count",
        "family.count must be a whole number.",
      );
    if (!Number.isInteger(family.selected) || family.selected >= family.count)
      throw new LinkError(
        "family.selected",
        "family.selected must name a member of this family.",
      );
    if (family.animation && rawPhrase !== undefined)
      family.animation.phrase = engravingPhrase(
        rawPhrase,
        family.count,
        "family.animation.phrase",
      );
    if (family.animation?.mode === "phrase" && !family.animation.phrase)
      throw new LinkError(
        "family.animation.phrase",
        "family.animation.phrase is needed to play a phrase.",
      );
    if (family.animation && rawPath !== undefined)
      family.animation.path = cameraPath(rawPath, "family.animation.path");
    // A phrase's views are its camera (camera-composition.ts).
    if (
      family.animation?.mode === "phrase" &&
      family.animation.camera === "path"
    )
      throw new LinkError(
        "family.animation.camera",
        "family.animation.camera cannot fly key views while a phrase plays: its views are its camera.",
      );
    if (
      family.animation?.repeat === "loop" &&
      !flightLoops(family.animation.mode)
    )
      throw new LinkError(
        "family.animation.repeat",
        "family.animation.repeat loops only a flight through key views, whose members stay as they are.",
      );
    if (
      family.enabled &&
      !familyTargets(study.config).some((t) => t.target === family.target)
    )
      throw new LinkError(
        "family.target",
        "family.target is not supported by this study.",
      );
  }
  const loom = raw.loom === undefined ? undefined : loomStudy(raw.loom);
  const garden = raw.garden === undefined ? undefined : gardenStudy(raw.garden);
  const lace = raw.lace === undefined ? undefined : laceStudy(raw.lace);
  const shorten =
    raw.shorten === undefined ? undefined : shortenStudy(raw.shorten);
  const threeBody =
    raw.threeBody === undefined ? undefined : threeBodyStudy(raw.threeBody);
  const escape = raw.escape === undefined ? undefined : escapeStudy(raw.escape);
  const newton = raw.newton === undefined ? undefined : newtonStudy(raw.newton);
  const recursive =
    raw.recursive === undefined ? undefined : recursiveStudy(raw.recursive);
  const physical =
    raw.physical === undefined
      ? undefined
      : reliefLink(raw.physical, "physical");
  // A story is kept however the study has changed since; it applies only
  // while the study is its recipe (planar-story.ts's planarStoryContext).
  const story =
    raw.story === undefined
      ? undefined
      : conform<PlanarStoryId>(
          raw.story,
          {
            options: Object.fromEntries(
              planarStoryIds.map((id) => [id, true]),
            ) as Record<PlanarStoryId, true>,
          },
          planarStoryIds[0],
          "story",
        );
  return {
    ...study,
    animation,
    ...(family && { family }),
    ...(loom && { loom }),
    ...(garden && { garden }),
    ...(lace && { lace }),
    ...(shorten && { shorten }),
    ...(threeBody && { threeBody }),
    ...(escape && { escape }),
    ...(newton && { newton }),
    ...(recursive && { recursive }),
    ...(story && { story }),
    ...(physical && { physical }),
  };
}

// What each kept workshop opens on, for a link that cannot carry a value as it
// was left. The lace is absent: it names the value itself, and holds its link.
linkedGroups("2d", planarStudy, {
  physical: (p: ReliefPhysical) => openingRelief("curve", p),
  "garden.physical": (p: ReliefPhysical) => openingRelief("garden", p),
  "escape.physical": (p: EscapePhysical) => openingEscapeRelief(p),
  "recursive.physical": (p: ReliefPhysical) => openingRelief("fractal", p),
  "threeBody.physical": (_: unknown, study) =>
    defaultHistoryPhysical(
      threeBodyConfigurations[study.threeBody!.configuration].print,
      2,
      Infinity,
    ),
  "threeBody.zoetrope": () => ({
    ...defaultZoetrope,
    physical: defaultZoetropePhysical,
  }),
});

// A probe snapped to samples carries no between flag, as the notebook keeps
// it, so a link's false and its absence open the same study.
function betweenOnlyWhenSet({ between, ...probe }: PlanarProbe): PlanarProbe {
  return between ? { ...probe, between } : probe;
}

// Generation settings, selection by integer identity, presentation, view
// and weight; never generated geometry. Go validates the same limits again.
function gardenStudy(value: unknown): GardenStudy {
  // Make physical's settings have a schema of their own.
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const { physical, ...rest } = value as Record<string, unknown>;
    if (physical !== undefined)
      return {
        ...gardenStudyFields(rest),
        physical: reliefLink(physical, "garden.physical"),
      };
  }
  return gardenStudyFields(value);
}
function gardenStudyFields(value: unknown): GardenStudy {
  const identity: SchemaOf<GardenCircle> = {
    fields: {
      curvature: "number",
      x: "number",
      y: "number",
      root: { optional: { tuple: "number", length: 3 } },
    },
  };
  const seeds = Object.fromEntries(
    gardenSeeds.map((s) => [s.id, true]),
  ) as Record<GardenSeedId, true>;
  const out: GardenStudy = conform<Omit<GardenStudy, "physical">>(
    value,
    {
      fields: {
        seed: { options: seeds },
        depth: { range: [0, gardenLimits.depth] },
        minRadius: { range: [Number.MIN_VALUE, 1] },
        split: { optional: { range: [0, 1] } },
        maxCircles: { range: [4, gardenLimits.circles] },
        selected: { optional: identity },
        presentation: { options: { complete: true, selected: true } },
        view: {
          fields: { x: "number", y: "number", zoom: { range: [0.1, 100] } },
        },
        weight: lineWeightSchema,
        follow: { optional: "boolean" },
        viewBeforeFollow: {
          optional: {
            fields: { x: "number", y: "number", zoom: { range: [0.1, 100] } },
          },
        },
        detail: { optional: "boolean" },
        reveal: {
          optional: {
            fields: {
              duration: { range: [0.1, 3600] },
              repeat: {
                options: { once: true, loop: true, "back-and-forth": true },
              },
            },
          },
        },
        // Absent in older links, which open without a view.
        inversion: {
          optional: {
            fields: {
              x: { range: [-gardenView.pole, gardenView.pole] },
              y: { range: [-gardenView.pole, gardenView.pole] },
              radius: { range: gardenView.radius },
            },
          },
        },
        glide: {
          optional: {
            fields: {
              x: { range: [-gardenView.pole, gardenView.pole] },
              y: { range: [-gardenView.pole, gardenView.pole] },
            },
          },
        },
        motion: { optional: { options: { glide: true, path: true } } },
        // Absent in older links, which hold their view.
        path: { optional: planarPath },
        camera: { optional: { options: { path: true } } },
      },
    },
    undefined,
    "garden",
  );
  // A glide needs the view; without one the link opens with the reveal.
  if (!out.inversion && out.motion === "glide") delete out.motion;
  viewFlight(out, out.motion === "path", "garden");
  for (const k of ["depth", "maxCircles"] as const)
    if (!Number.isInteger(out[k]))
      throw new LinkError(`garden.${k}`, `garden.${k} must be a whole number.`);
  // The split diameter's split, whose nearest fraction the engine admits;
  // the other seeds have none.
  const family = seedOf(out.seed).family;
  if (!family) delete out.split;
  else {
    const split = splitOf(out);
    if (!split || !admittedSplit(family, split))
      throw new LinkError(
        "garden.split",
        `garden.split must be ${family.range[0]}–${family.range[1]}.`,
      );
  }
  // Every seed circle is kept: 4, or 8 for six around one.
  const least = seedOf(out.seed).seeds;
  if (out.maxCircles < least)
    throw new LinkError(
      "garden.maxCircles",
      `garden.maxCircles must be at least ${least} for this seed.`,
    );
  if (out.selected) {
    for (const k of ["curvature", "x", "y"] as const)
      if (!Number.isSafeInteger(out.selected[k]))
        throw new LinkError(
          `garden.selected.${k}`,
          `garden.selected.${k} must be a whole number.`,
        );
    if (out.selected.root && !out.selected.root.every(Number.isSafeInteger))
      throw new LinkError(
        "garden.selected.root",
        "garden.selected.root must hold whole numbers.",
      );
  }
  return out;
}

// Generation and motif settings, layers, selection by address,
// presentation, view and weight; never generated geometry. Go validates
// the same limits again.
function laceStudy(value: unknown): LaceStudy {
  for (const [path, version, supported] of [
    [
      "lace.physical.version",
      (value as { physical?: { version?: unknown } })?.physical?.version,
      physicalVersion,
    ],
    [
      "lace.physical.profile.version",
      (value as { physical?: { profile?: { version?: unknown } } })?.physical
        ?.profile?.version,
      1,
    ],
  ] as const)
    if (typeof version === "number" && version > supported)
      throw new LinkError(
        path,
        `${path} ${version} is newer than this version of Tangent Garden reads (${supported}): open the link in a newer version.`,
      );
  const tilings = Object.fromEntries(
    laceTilings.map((t) => [t.id, true]),
  ) as Record<LaceTilingId, true>;
  const motifKinds = Object.fromEntries(
    laceMotifs.map((m) => [m.id, true]),
  ) as Record<LaceMotifId, true>;
  const motifSizes = Object.fromEntries(
    laceMotifs
      .filter((m) => m.field !== "starPoint")
      .map((m) => [m.field, { optional: { range: m.range } }]),
  ) as Record<
    Exclude<LaceMotifField, "starPoint">,
    { optional: { range: [number, number] } }
  >;
  const out = conform<LaceStudy>(
    value,
    {
      fields: {
        tiling: { options: tilings },
        // Each tiling's own bound is checked below.
        depth: { range: [0, deepestDepth] },
        maxTiles: { range: [1, laceLimits.tiles] },
        starPoint: { range: [0, 1] },
        // Absent in older links, which open the star; each motif's size
        // is kept while another is shown.
        motifKind: { optional: { options: motifKinds } },
        ...motifSizes,
        // Absent until a loop is woven from Draw a loop: the example leaf.
        // Only its fitted terms travel, never the drawn outline; whole
        // frequencies are checked below.
        loopTerms: {
          optional: {
            list: {
              fields: {
                frequency: { range: [-loopMaxFrequency, loopMaxFrequency] },
                radius: { range: [0, 100000] },
                phase: { range: [-1e6, 1e6] },
              },
            },
            max: maxTerms,
          },
        },
        edges: "boolean",
        motif: "boolean",
        // A detailed view's addresses run deeper; each tiling's bound is
        // checked below.
        selected: {
          optional: { list: { range: [0, 6] }, max: laceViewAddress },
        },
        presentation: { options: { complete: true, selected: true } },
        view: {
          fields: { x: "number", y: "number", zoom: { range: [0.1, 100] } },
        },
        weight: lineWeightSchema,
        follow: { optional: "boolean" },
        viewBeforeFollow: {
          optional: {
            fields: { x: "number", y: "number", zoom: { range: [0.1, 100] } },
          },
        },
        // Absent in older links, which open without zoom detail.
        detail: { optional: "boolean" },
        // Absent until the plaque workshop is opened; Go checks every
        // range again, and the exclusive ones.
        physical: {
          optional: {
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
              lip: { optional: { range: [0, 60] } },
              foot: { optional: { range: [0, 300] } },
              stand: { optional: { options: { lip: true, foot: true } } },
              // Absent in older links, whose bowls keep upright sides.
              slope: { optional: { range: [0, 90] } },
              profile: profileLinkSchema,
              // Absent in older links and for a flat back.
              mount: { optional: mountSchema },
              // Absent in older links and for no eye.
              eye: { optional: eyeSchema },
            },
          },
        },
        // Absent in older links, which open the lace in place and still.
        isometry: {
          optional: {
            fields: {
              offset: { range: [0, laceLimits.offset] },
              direction: { range: [-laceLimits.angle, laceLimits.angle] },
              rotation: { range: [-laceLimits.angle, laceLimits.angle] },
            },
          },
        },
        motion: {
          optional: {
            fields: {
              offset: { range: [0, laceLimits.offset] },
              orbits: { range: [-laceLimits.turns, laceLimits.turns] },
              turns: { range: [-laceLimits.turns, laceLimits.turns] },
              duration: { range: [0.1, 3600] },
              repeat: {
                options: { once: true, loop: true, "back-and-forth": true },
              },
              // Absent in older links, which move the lace.
              mode: { optional: { options: { path: true } } },
            },
          },
        },
        // Absent in older links, which hold their view.
        path: { optional: planarPath },
        camera: { optional: { options: { path: true } } },
      },
    },
    undefined,
    "lace",
  );
  viewFlight(out, out.motion?.mode === "path", "lace");
  // Plaque settings from a newer version name what to do; text is
  // bounded as Go bounds it.
  if (out.physical) {
    profileText(out.physical.profile, "lace.physical.profile");
    mountText(out.physical.mount, "lace.physical.mount");
  }
  for (const k of ["depth", "maxTiles"] as const)
    if (!Number.isInteger(out[k]))
      throw new LinkError(`lace.${k}`, `lace.${k} must be a whole number.`);
  // {3,7} reaches depth 11; the other tilings 8. An address crosses at
  // most that many sides.
  const { maxDepth } = tilingOf(out.tiling);
  if (out.depth > maxDepth)
    throw new LinkError("lace.depth", `lace.depth must be 0–${maxDepth}.`);
  // With zoom detail a view's tiles lie deeper than any cutoff.
  const longest = out.detail ? laceViewAddress : maxDepth;
  if (out.selected && out.selected.length > longest)
    throw new LinkError(
      "lace.selected",
      `lace.selected must hold at most ${longest} sides.`,
    );
  out.loopTerms?.forEach((term, i) => {
    if (!Number.isInteger(term.frequency))
      throw new LinkError(
        `lace.loopTerms[${i}].frequency`,
        `lace.loopTerms[${i}].frequency must be a whole number.`,
      );
  });
  if (out.loopTerms && out.loopTerms.length === 0)
    throw new LinkError("lace.loopTerms", "lace.loopTerms must hold a term.");
  for (const k of ["orbits", "turns"] as const)
    if (out.motion && !Number.isInteger(out.motion[k]))
      throw new LinkError(
        `lace.motion.${k}`,
        `lace.motion.${k} must be a whole number.`,
      );
  out.selected?.forEach((side, i) => {
    if (!Number.isInteger(side))
      throw new LinkError(
        `lace.selected[${i}]`,
        `lace.selected[${i}] must be a whole number.`,
      );
    // A tile has p sides: 0 to p − 1 (all of 0–6 for {7,3}).
    if (side >= sidesOf(out))
      throw new LinkError(
        `lace.selected[${i}]`,
        `lace.selected[${i}] must be 0–${sidesOf(out) - 1}.`,
      );
  });
  return out;
}

// The seed's and the nest's settings, presentation, view, weight and
// motion timing; never solved geometry. Go validates the seeds again,
// including the limits that depend on several fields.
// A user's loop travels as its fitted terms, as the lace's does, and never
// as the outline it was drawn as (linkShorten in shorten/model.ts); links
// made before it have no loop and name no "loop" family.
function shortenStudy(value: unknown): ShortenStudy {
  const out = conform<Omit<ShortenStudy, "loopPoints">>(
    value,
    {
      fields: {
        family: { options: { flower: true, convex: true, loop: true } },
        loopTerms: {
          optional: {
            list: {
              fields: {
                frequency: { range: [-loopMaxFrequency, loopMaxFrequency] },
                radius: { range: [0, 100000] },
                phase: { range: [-1e6, 1e6] },
              },
            },
            max: maxTerms,
          },
        },
        loopSource: { optional: { options: { terms: true, outline: true } } },
        petals: { range: [0, shortenLimits.petals] },
        depth: { range: [-shortenLimits.depths, shortenLimits.depths] },
        ruffles: { range: [0, shortenLimits.ruffles[1]] },
        ruffle: { range: [-shortenLimits.depths, shortenLimits.depths] },
        phase: "number",
        lobes: { range: [3, 6] },
        ripple: { range: [-1 / 16, 1 / 16] },
        contours: { range: [1, shortenLimits.contours] },
        spacing: { options: { early: true, radius: true, time: true } },
        nest: { options: { whole: true, ghost: true, grows: true } },
        framing: { options: { physical: true, normalized: true } },
        view: {
          fields: { x: "number", y: "number", zoom: { range: [0.1, 100] } },
        },
        weight: lineWeightSchema,
        motion: {
          optional: {
            fields: {
              duration: { range: [0.1, 3600] },
              repeat: {
                options: { once: true, loop: true, "back-and-forth": true },
              },
              pacing: { options: { early: true, radius: true, time: true } },
              // Absent in older links, which play the flow.
              mode: { optional: { options: { path: true } } },
            },
          },
        },
        // Absent in older links, which hold their view.
        path: { optional: planarPath },
        camera: { optional: { options: { path: true } } },
      },
    },
    undefined,
    "shorten",
  );
  viewFlight(out, out.motion?.mode === "path", "shorten");
  for (const k of ["petals", "ruffles", "contours"] as const)
    if (!Number.isInteger(out[k]))
      throw new LinkError(
        `shorten.${k}`,
        `shorten.${k} must be a whole number.`,
      );
  if (out.lobes !== 3 && out.lobes !== 6)
    throw new LinkError("shorten.lobes", "shorten.lobes must be 3 or 6.");
  if (out.loopTerms && out.loopTerms.length === 0)
    throw new LinkError(
      "shorten.loopTerms",
      "shorten.loopTerms must hold a term.",
    );
  out.loopTerms?.forEach((term, i) => {
    if (!Number.isInteger(term.frequency))
      throw new LinkError(
        `shorten.loopTerms[${i}].frequency`,
        `shorten.loopTerms[${i}].frequency must be a whole number.`,
      );
  });
  // A drawn loop's outline never travels, so its link evolves the terms;
  // only the example leaf, whose outline is built in, keeps its source.
  if (out.loopTerms) delete out.loopSource;
  return out;
}

// The configuration, the initial state and duration once edited, playback
// speed, presentation, view and weight, and the twin when comparing; never
// the history. Go validates the
// state again, including the total mass and the closest start.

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
// The drum's settings have their own too.
function threeBodyStudy(value: unknown): ThreeBodyStudy {
  return withHistoryPhysical(value, (rest) => {
    if (typeof rest !== "object" || rest === null || Array.isArray(rest))
      return threeBodyStudyFields(rest);
    const { zoetrope, ...own } = rest as Record<string, unknown>;
    return {
      ...threeBodyStudyFields(own),
      ...(zoetrope !== undefined && {
        zoetrope: zoetropeLink(zoetrope, "threeBody.zoetrope"),
      }),
    };
  });
}
type ThreeBodyFields = Omit<ThreeBodyStudy, "physical" | "zoetrope">;
function threeBodyStudyFields(value: unknown): ThreeBodyFields {
  const L = threeBodyLimits;
  const within = (r: number) => ({ range: [-r, r] as [number, number] });
  const body = {
    fields: {
      mass: { range: [L.minMass, 1] as [number, number] },
      position: {
        fields: { x: within(L.coordinate), y: within(L.coordinate) },
      },
      velocity: { fields: { x: within(L.speed), y: within(L.speed) } },
    },
  };
  const out = conform<ThreeBodyFields>(
    value,
    {
      fields: {
        configuration: {
          options: Object.fromEntries(
            threeBodyNames.map((n) => [n, true]),
          ) as Record<(typeof threeBodyNames)[number], true>,
        },
        bodies: { optional: { tuple: body, length: 3 } },
        duration: { optional: { range: [0, L.duration] } },
        speed: { range: [...L.speeds] },
        trail: { options: { whole: true, window: true } },
        window: { range: [...L.windows] },
        ghost: "boolean",
        triangle: "boolean",
        framing: { options: { whole: true, close: true } },
        view: {
          fields: { x: "number", y: "number", zoom: { range: [0.1, 100] } },
        },
        opens: { optional: { options: { end: true } } },
        weight: lineWeightSchema,
        twin: {
          optional: {
            fields: {
              body: { range: [0, 2] },
              kind: { options: { position: true, velocity: true } },
              axis: { options: { x: true, y: true } },
              size: { range: [-L.twin, L.twin] },
              conserve: "boolean",
            },
          },
        },
      },
    },
    undefined,
    "threeBody",
  );
  if (out.twin && !Number.isInteger(out.twin.body))
    throw new LinkError(
      "threeBody.twin.body",
      "threeBody.twin.body must be 0, 1 or 2.",
    );
  if (out.duration !== undefined && !(out.duration > 0))
    throw new LinkError(
      "threeBody.duration",
      `threeBody.duration must be above 0 and at most ${L.duration}.`,
    );
  return out;
}

// The Mandelbrot and Julia sets: engine/escape's admission limits. A field
// the link leaves out takes the opening study's value. A span below a
// pane's precision floor is raised when the pane's size is known. Make
// physical's settings, with the contour it keeps, have a schema of their
// own (relief/model.ts).
function escapeStudy(value: unknown): EscapeStudy {
  const { physical, rest } = splitPhysical(value);
  const out = escapeStudyFields(rest);
  return physical === undefined
    ? out
    : { ...out, physical: escapeReliefLink(physical, "escape.physical") };
}
// A study's Make physical settings, apart from the rest of its fields.
function splitPhysical(value: unknown): { physical?: unknown; rest: unknown } {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return { rest: value };
  const { physical, ...rest } = value as Record<string, unknown>;
  return { physical, rest };
}
function escapeStudyFields(value: unknown): EscapeStudy {
  const L = escapeLimits;
  const within = (r: number) => ({ range: [-r, r] as [number, number] });
  const point = (r: number) => ({ fields: { x: within(r), y: within(r) } });
  const camera = {
    fields: {
      x: within(L.center),
      y: within(L.center),
      span: { range: [0, L.span] as [number, number] },
    },
  };
  const out = conform<Omit<EscapeStudy, "physical">>(
    value,
    {
      fields: {
        c: point(L.c),
        start: point(L.start),
        iterations: { range: [L.iterations[0], L.iterations.at(-1)!] },
        palette: { options: { bands: true, ink: true } },
        orbit: "boolean",
        parameter: camera,
        dynamical: camera,
        motion: {
          fields: {
            to: point(L.c),
            duration: { range: [...L.duration] },
            mode: { optional: { options: { path: true } } },
          },
        },
        camera: { optional: { options: { path: true } } },
        path: {
          optional: {
            fields: {
              style: { options: { steady: true, smooth: true } },
              ease: { optional: "boolean" },
              easingFactor: { optional: { range: [0, 1] } },
              panes: {
                optional: { options: { parameter: true, dynamical: true } },
              },
              keys: {
                list: {
                  fields: {
                    name: "text",
                    parameter: camera,
                    dynamical: camera,
                    leg: { optional: { range: legRange } },
                  },
                },
                max: maxKeys,
              },
            },
          },
        },
      },
    },
    defaultEscape,
    "escape",
  );
  if (Math.hypot(out.c.x, out.c.y) > L.c)
    throw new LinkError("escape.c", `escape.c must be at most ${L.c} from 0.`);
  if (Math.hypot(out.motion.to.x, out.motion.to.y) > L.c)
    throw new LinkError(
      "escape.motion.to",
      `escape.motion.to must be at most ${L.c} from 0.`,
    );
  if (!L.iterations.includes(out.iterations))
    throw new LinkError(
      "escape.iterations",
      `escape.iterations must be one of ${L.iterations.join(", ")}.`,
    );
  for (const plane of ["parameter", "dynamical"] as const)
    if (!(out[plane].span > 0))
      throw new LinkError(
        `escape.${plane}.span`,
        `escape.${plane}.span must be above 0.`,
      );
  // The key-view flight (escape/flight.ts): views as the cameras are held,
  // named and timed as a paired path's, and a flight motion that has its
  // views and no animation camera.
  if (out.path) {
    keyNames(out.path, "escape.path");
    out.path.keys.forEach((key, k) => {
      for (const plane of ["parameter", "dynamical"] as const)
        if (!(key[plane].span > 0))
          throw new LinkError(
            `escape.path.keys[${k}].${plane}.span`,
            `escape.path.keys[${k}].${plane}.span must be above 0.`,
          );
    });
  }
  if ((out.motion.mode === "path" || out.camera) && !out.path)
    throw new LinkError(
      "escape.path",
      "A flight through key views needs its key views.",
    );
  if (out.motion.mode === "path" && out.camera)
    throw new LinkError(
      "escape.camera",
      "A flight through key views is already the camera; it takes no animation camera.",
    );
  return out;
}

// Newton basins: engine/newton's admission limits. A field the link leaves
// out takes the opening study's value; the roots, when given, are given
// whole, each with its own ID from 1 to 8. A span below the pane's
// precision floor is raised when the pane's size is known.
function newtonStudy(value: unknown): NewtonStudy {
  const L = newtonLimits;
  const within = (r: number) => ({ range: [-r, r] as [number, number] });
  const point = (r: number) => ({ fields: { x: within(r), y: within(r) } });
  const out = conform<NewtonStudy>(
    value,
    {
      fields: {
        roots: {
          list: {
            fields: {
              id: { range: [1, L.roots[1]] },
              at: point(L.coordinate),
              to: point(L.coordinate),
            },
          },
          max: L.roots[1],
        },
        start: point(L.start),
        iterations: { range: [L.iterations[0], L.iterations.at(-1)!] },
        palette: { options: { shaded: true, bands: true } },
        orbit: "boolean",
        camera: {
          fields: {
            x: within(L.center),
            y: within(L.center),
            span: { range: [0, L.span] as [number, number] },
          },
        },
        duration: { range: [...L.duration] },
      },
    },
    defaultNewton,
    "newton",
  );
  if (out.roots.length < L.roots[0])
    throw new LinkError(
      "newton.roots",
      `newton.roots must hold from ${L.roots[0]} to ${L.roots[1]} roots.`,
    );
  out.roots.forEach((r, i) => {
    if (
      !Number.isInteger(r.id) ||
      out.roots.findIndex((o) => o.id === r.id) !== i
    )
      throw new LinkError(
        `newton.roots[${i}].id`,
        `newton.roots[${i}].id must be a whole number from 1 to ${L.roots[1]}, each root its own.`,
      );
  });
  if (!L.iterations.includes(out.iterations))
    throw new LinkError(
      "newton.iterations",
      `newton.iterations must be one of ${L.iterations.join(", ")}.`,
    );
  if (!(out.camera.span > 0))
    throw new LinkError(
      "newton.camera.span",
      "newton.camera.span must be above 0.",
    );
  return out;
}

// Recursive geometry: engine/recursive's admission limits. A field the
// link leaves out takes the opening study's value. The selection is an
// address, each entry a whole map index; one the figure's maps cannot
// follow is refused, while one past the generation is kept and reported.
function recursiveStudy(value: unknown): RecursiveStudy {
  const { physical, rest } = splitPhysical(value);
  const out = recursiveStudyFields(rest);
  return physical === undefined
    ? out
    : { ...out, physical: reliefLink(physical, "recursive.physical") };
}
function recursiveStudyFields(value: unknown): RecursiveStudy {
  const L = recursiveLimits;
  const out = conform<Omit<RecursiveStudy, "physical">>(
    value,
    {
      fields: {
        family: { options: { sierpinski: true, koch: true } },
        generation: { range: [0, recursiveFamilies.sierpinski.maxGeneration] },
        ratio: { range: L.ratio },
        selected: { optional: { list: { range: [0, 3] }, max: L.address } },
        view: { fields: { x: "number", y: "number", zoom: { range: L.zoom } } },
        follow: { optional: "boolean" },
        viewBeforeFollow: {
          optional: {
            fields: { x: "number", y: "number", zoom: { range: L.zoom } },
          },
        },
        motion: {
          fields: {
            duration: { range: L.duration },
            repeat: {
              options: { once: true, loop: true, "back-and-forth": true },
            },
          },
        },
        weight: lineWeightSchema,
      },
    },
    defaultRecursive,
    "recursive",
  );
  const f = recursiveFamilies[out.family];
  if (!Number.isInteger(out.generation) || out.generation > f.maxGeneration)
    throw new LinkError(
      "recursive.generation",
      `recursive.generation must be a whole number from 0 to ${f.maxGeneration} for the ${f.label}.`,
    );
  out.selected?.forEach((s, i) => {
    const limit = out.family === "koch" && i === 0 ? f.seeds : f.branching;
    if (!Number.isInteger(s) || s >= limit)
      throw new LinkError(
        `recursive.selected[${i}]`,
        `recursive.selected[${i}] must be a whole number from 0 to ${limit - 1}.`,
      );
  });
  if (out.family === "koch" && out.selected?.length === 0)
    throw new LinkError(
      "recursive.selected",
      "recursive.selected must name a seed segment first.",
    );
  return out;
}

// The loom's key views: both panes' views within the panes' manual zoom
// range (loom/flight.ts).
const loomPaneKey: SchemaOf<PaneKey> = {
  fields: { x: "number", y: "number", zoom: { range: loomZoomRange } },
};
const loomPath: SchemaOf<LoomPath> = {
  fields: {
    style: { options: { steady: true, smooth: true } },
    ease: { optional: "boolean" },
    easingFactor: { optional: { range: [0, 1] } },
    panes: { optional: { options: { source: true, image: true } } },
    keys: {
      list: {
        fields: {
          name: "text",
          source: loomPaneKey,
          image: loomPaneKey,
          leg: { optional: { range: legRange } },
        },
      },
      max: maxKeys,
    },
  },
};
// A paired path's names and first leg, which a schema cannot bound.
function keyNames(path: { keys: KeyBase[] }, at: string) {
  path.keys.forEach((key, k) => {
    const field = `${at}.keys[${k}]`;
    if (key.name.length > maxKeyName)
      throw new LinkError(
        `${field}.name`,
        `${field}.name is too long (at most ${maxKeyName} characters).`,
      );
    if (k === 0 && key.leg !== undefined && key.leg !== 1)
      throw new LinkError(
        `${field}.leg`,
        `${field}.leg must be 1: the first view has no leg before it.`,
      );
  });
}

// Reuse the ordinary curve schema; numerical validation stays in its Go compiler.
function loomStudy(value: unknown): LoomStudy {
  const camera: SchemaOf<PlotCamera> = {
    fields: { x: "number", y: "number", zoom: { range: [0.1, 100] } },
  };
  const complex: SchemaOf<Vec> = { fields: { x: "number", y: "number" } };
  const out = conform<LoomStudy>(
    value,
    {
      fields: {
        map: {
          options: {
            square: true,
            power: true,
            exp: true,
            "exp-power": true,
            mobius: true,
            joukowski: true,
            fractional: true,
          },
        },
        degree: { optional: { range: [2, 6] } },
        mapParameter: { optional: "number" },
        // The exponential's and the composite's own s; absent is s = 1, the
        // map itself.
        wrap: { optional: { range: [0, 1] } },
        // The power's own s; absent is s = 1, the power.
        fold: { optional: { range: [0, 1] } },
        exclusionRadius: { optional: { range: [0.000001, 1000000] } },
        // Go refuses components beyond ±1,000,000 and degenerate matrices,
        // under their own fields, as when they are typed.
        coefficients: {
          optional: {
            fields: { a: complex, b: complex, c: complex, d: complex },
          },
        },
        showExclusion: { optional: "boolean" },
        // Map motion carries its endpoints; a flight over the drawing and a
        // reveal of it carry none (checked below).
        motion: {
          optional: {
            fields: {
              mode: { options: { map: true, path: true, reveal: true } },
              from: { optional: "number" },
              to: { optional: "number" },
            },
          },
        } as never,
        camera: { optional: { options: { path: true } } },
        path: { optional: loomPath },
        source: {
          fields: {
            kind: {
              options: {
                grid: true,
                concentric: true,
                rosette: true,
                curve: true,
              },
            },
            count: { range: [1, 32] },
            xCount: { range: [1, 32] },
            yCount: { range: [1, 32] },
            xMin: "number",
            xMax: "number",
            yMin: "number",
            yMax: "number",
            radius: "number",
            input: config.fields.input,
            curve: config.fields.curve,
            // Required below only by a path that reads them.
            pole: { optional: complex },
            distance: { optional: { range: [-100000, 100000] } },
          },
        },
        samples: { range: [4, 1024] },
        tolerance: { range: [0.000001, 0.05] },
        selected: { range: [0, 63] },
        parameter: "number",
        views: { fields: { source: camera, image: camera } },
        framing: {
          optional: {
            fields: {
              source: {
                fields: {
                  cx: "number",
                  cy: "number",
                  scale: { range: [Number.MIN_VALUE, Number.MAX_VALUE] },
                },
              },
              image: {
                fields: {
                  cx: "number",
                  cy: "number",
                  scale: { range: [Number.MIN_VALUE, Number.MAX_VALUE] },
                },
              },
            },
          },
        },
        duration: { range: [0.1, 3600] },
      },
    },
    undefined,
    "loom",
  );
  const motion = out.motion as
    { mode: "map" | "path" | "reveal"; from?: number; to?: number } | undefined;
  if (motion?.mode === "path") out.motion = { mode: "path" };
  else if (motion?.mode === "reveal") out.motion = { mode: "reveal" };
  else if (motion && (motion.from === undefined || motion.to === undefined))
    throw new LinkError(
      "loom.motion",
      "Map motion needs both endpoints, from and to.",
    );
  if (out.path) keyNames(out.path, "loom.path");
  if (out.motion?.mode === "path" && !out.path)
    throw new LinkError(
      "loom.path",
      "A flight through key views needs its key views.",
    );
  if (out.motion?.mode === "path" && out.camera)
    throw new LinkError(
      "loom.camera",
      "A flight through key views is already the camera; it takes no animation camera.",
    );
  // A retained degree may ride along with another map; the power map and
  // the composite exp(zⁿ) need one.
  if (
    out.degree !== undefined
      ? !Number.isInteger(out.degree)
      : maps[out.map].degree !== undefined
  )
    throw new LinkError(
      "loom.degree",
      "The power degree must be a whole number 2–6.",
    );
  if (maps[out.map].parameterized) {
    const [lo, hi] = maps[out.map].range;
    // A family's s (the power's, the exponential's or the composite's) has
    // its own field, optional; another map's retained mapParameter rides
    // along unread, as it did before s existed.
    if (
      maps[out.map].parameterKey === "mapParameter" &&
      (out.mapParameter === undefined ||
        out.mapParameter < lo ||
        out.mapParameter > hi)
    )
      throw new LinkError(
        "loom.mapParameter",
        "Enter a supported map parameter.",
      );
    if (maps[out.map].exclusion && out.exclusionRadius === undefined)
      throw new LinkError(
        "loom.exclusionRadius",
        "Enter a positive exclusion radius.",
      );
    if ("coefficients" in maps[out.map] && !out.coefficients)
      throw new LinkError(
        "loom.coefficients",
        "Enter the Möbius coefficients a, b, c and d.",
      );
    const map = mapMotion(out);
    if (map && (map.from < lo || map.from > hi || map.to < lo || map.to > hi))
      throw new LinkError(
        "loom.motion",
        "Map motion endpoints must be in the supported range.",
      );
  } else if (mapMotion(out))
    throw new LinkError(
      "loom.motion",
      `${maps[out.map].label} supports point traversal only.`,
    );
  for (const [path, v] of Object.entries({
    count: out.source.count,
    xCount: out.source.xCount,
    yCount: out.source.yCount,
  }))
    if (!Number.isInteger(v))
      throw new LinkError(
        `loom.source.${path}`,
        "Family counts must be whole numbers.",
      );
  if (!Number.isInteger(out.samples))
    throw new LinkError("loom.samples", "Samples must be a whole number.");
  if (
    !Number.isInteger(out.selected) ||
    out.selected >= memberCount(out.source)
  )
    throw new LinkError("loom.selected", "Select a member of this source.");
  const [lo, hi] = memberInterval(out.source, out.selected);
  if (out.parameter < lo || out.parameter > hi)
    throw new LinkError(
      "loom.parameter",
      "The parameter must be inside the selected source interval.",
    );
  if (out.source.kind === "curve" && !supportedSource(out.source))
    throw new LinkError(
      "loom.source.curve.format",
      "This selected source is unsupported; choose a parametric, Cartesian, polar, roulette, Lissajous or Fourier curve.",
    );
  const setting = loomPaths[out.source.input].setting;
  if (
    out.source.kind === "curve" &&
    setting &&
    out.source[setting] === undefined
  )
    throw new LinkError(
      `loom.source.${setting}`,
      `This path needs its ${setting === "pole" ? "pole" : "offset distance"}.`,
    );
  return out;
}
