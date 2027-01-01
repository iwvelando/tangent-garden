/// <reference lib="webworker" />
// No import or export statements: the dev server serves this classic worker
// unbundled, and either would stop it from starting. Reference types inline
// (scripts/test-dev-worker.mjs checks this).

// Mirrors usesPole in types.ts; the Record type fails to compile if they drift.
const poleKinds: Record<import("./types").PoleKind, true> = {
  pedal: true,
  contrapedal: true,
  orthotomic: true,
};
const usesPole = (kind: string) => Object.hasOwn(poleKinds, kind);
declare const Go: new () => {
  importObject: WebAssembly.Imports;
  run(instance: WebAssembly.Instance): Promise<void>;
  exited: boolean;
  _makeFuncWrapper(id: number): (...args: unknown[]) => unknown;
};
declare const tangentGardenCompute: (
  json: string,
) => string | { json: string; lifted: import("./lifted").Lifted };
declare const tangentGardenTrack: (
  json: string,
) => string | { json: string; lifted: import("./lifted").Lifted };
declare const tangentGardenProbe: (json: string) => string;
declare const tangentGardenWork: (json: string) => string;
declare const tangentGardenLoom: (
  json: string,
) => string | { json: string; lifted: import("./lifted").Lifted };
declare const tangentGardenLoomPoint: (json: string) => string;
declare const tangentGardenGarden: (
  json: string,
) => string | { json: string; lifted: import("./lifted").Lifted };
declare const tangentGardenLace: (
  json: string,
) => string | { json: string; lifted: import("./lifted").Lifted };
declare const tangentGardenGardenFrame: (
  json: string,
) => string | { json: string; lifted: import("./lifted").Lifted };
declare const tangentGardenLaceFrame: (
  json: string,
) => string | { json: string; lifted: import("./lifted").Lifted };
// A Fourier fit (cmd/wasm/fit.go): a polygon passes as x, y pairs in one
// Float64Array, and the reply's outline and polygons arrive lifted.
declare const tangentGardenFit: (
  json: string,
  points?: Float64Array,
) => string | { json: string; lifted: import("./lifted").Lifted };
// A plaque from a lace study (physical.BuildLaceSolid): its report as
// JSON beside the solid and its 3MF package on one buffer.
declare const tangentGardenPlanarSolid: (
  json: string,
  // Hears what a relief that takes a while does next, as JSON.
  stage: (json: string) => void,
) =>
  | string
  | {
      json: string;
      vertices: Float64Array;
      triangles: Int32Array;
      package: Uint8Array;
      // A bonded hanger's parts as their own package (#763).
      fitting?: Uint8Array;
      // A climbing relief's heights along its lines (#768), and, terraced,
      // those of the smooth climb and the way between the two (#769).
      profiles?: Float64Array;
      smooth?: Float64Array;
      between?: Float32Array;
      // The surface along each member of a climb in order (#775).
      trace?: Float32Array;
      // A curve's readings, where it rises with its curvature (#776).
      turns?: Float64Array;
      // Each printed circle's place, where a packing rises by generation (#777).
      births?: Float64Array;
      // A chase's moments, where a pursuit climbs in time (#786).
      chase?: Float64Array;
      // A vector field's moments, whose lines stand by time or speed (#787).
      flow?: Float64Array;
      // A loom's lines, each followed along itself, on one of its panels (#784).
      loom?: Float64Array;
      // The sections across an iterated map's visits (#789).
      visits?: Float64Array;
      // The sections across Newton basins, and the outcome at every node of their
      // grid (#790).
      basins?: Float64Array;
      marks?: Uint8Array;
      // The sections across a receiver's light, whose grid's nodes marks tells apart
      // (#791).
      light?: Float64Array;
      // The pre-colored package, when its landings take filaments (#770).
      project?: Uint8Array;
      // A line-density relief's sections and derived curve (#774).
      sections?: Float32Array;
      envelope?: Float32Array;
    };
// A finite fractal relief (physical.BuildFractalSolid):
// replies as tangentGardenPlanarSolid does, with the pre-colored package
// on the same buffer when the relief asks for filaments (#750).
declare const tangentGardenFractalSolid: (json: string) =>
  | string
  | {
      json: string;
      vertices: Float64Array;
      triangles: Int32Array;
      package: Uint8Array;
      // A bonded hanger's parts as their own package (#763).
      fitting?: Uint8Array;
      project?: Uint8Array;
    };
declare const tangentGardenLaceSolid: (json: string) =>
  | string
  | {
      json: string;
      vertices: Float64Array;
      triangles: Int32Array;
      package: Uint8Array;
      // A bonded hanger's parts as their own package (#763).
      fitting?: Uint8Array;
    };
// A printable path (physical.BuildPathSolid): its report as JSON beside
// the solid, each triangle's piece, the 3MF package and, printed
// separately, each piece's own package one after another, on one buffer.
declare const tangentGardenPathSolid: (
  json: string,
  ask?: string,
) =>
  | string
  | {
      json: string;
      vertices: Float64Array;
      triangles: Int32Array;
      parts: Int32Array;
      package: Uint8Array;
      pieces: Uint8Array;
    };
// A detail of a prepared solid (physical.CutDetail): from the request's
// JSON and the solid's own arrays, its report as JSON beside the
// specimen, each triangle's piece, a byte per triangle that is 1 on a cut
// face, and the 3MF package, on one buffer.
declare const tangentGardenDetail: (
  json: string,
  vertices: Float64Array,
  triangles: Int32Array,
  labels: Int32Array,
) =>
  | string
  | {
      json: string;
      vertices: Float64Array;
      triangles: Int32Array;
      parts: Int32Array;
      cuts: Uint8Array;
      package: Uint8Array;
    };
// A printable surface or level set (physical.BuildSurfaceSolid).
declare const tangentGardenSurfaceSolid: (json: string) =>
  | string
  | {
      json: string;
      vertices: Float64Array;
      triangles: Int32Array;
      parts: Int32Array;
      package: Uint8Array;
    };
// A finite recursive generation printed as a solid
// (physical.BuildRecursiveSolid), parts holding each triangle's generation.
declare const tangentGardenRecursiveSolid: (json: string) =>
  | string
  | {
      json: string;
      vertices: Float64Array;
      triangles: Int32Array;
      parts: Int32Array;
      package: Uint8Array;
    };
// The oloid's print (physical.BuildOloidSolid): what the file holds, on the
// bed, and together, the assembled body; parts name each triangle's piece.
declare const tangentGardenOloidSolid: (json: string) =>
  | string
  | {
      json: string;
      vertices: Float64Array;
      triangles: Int32Array;
      parts: Int32Array;
      together: {
        vertices: Float64Array;
        triangles: Int32Array;
        parts: Int32Array;
      };
      package: Uint8Array;
    };
// The zoetrope's print (physical.BuildZoetropeSolid): its meshes, its files
// and the view traced through it.
declare const tangentGardenZoetropeSolid: (json: string) =>
  | string
  | {
      json: string;
      assembled: import("./zoetrope/physical").PrintMesh;
      unfolded: import("./zoetrope/physical").PrintMesh;
      plates: import("./zoetrope/physical").PrintMesh[];
      packages: Uint8Array[];
      look: Uint8Array;
    };
// A 4D dual pair's true section printed as a solid
// (physical.BuildSectionSolid), parts holding each triangle's facet.
declare const tangentGardenSectionSolid: (json: string) =>
  | string
  | {
      json: string;
      vertices: Float64Array;
      triangles: Int32Array;
      parts: Int32Array;
      package: Uint8Array;
    };
declare const tangentGardenSpatialFit: (
  json: string,
) => string | { json: string; lifted: import("./lifted").Lifted };
declare const tangentGardenHarmonicChains: (
  json: string,
) => string | { json: string; lifted: import("./lifted").Lifted };
// A curve-shortening film's loops at some times (engine/shorten.Reply).
declare const tangentGardenShorten: (
  json: string,
) => string | { json: string; lifted: import("./lifted").Lifted };
declare const tangentGardenSpatialProbe: (json: string) => string;
// A three-body history's drum, its pictures and sightlines (zoetrope.Plan).
declare const tangentGardenZoetrope: (
  json: string,
) => string | { json: string; lifted: import("./lifted").Lifted };
// A three-body history sampled at physical times
// (engine/threebody.Prepared), a history and its twin compared
// (engine/threebody.Pair), or the reference corpus as plain JSON.
declare const tangentGardenThreeBody: (
  json: string,
) => string | { json: string; lifted: import("./lifted").Lifted };
// One step of an escape-time view, its fields as typed views, or one
// sample's orbit, lifted (engine/escape).
declare const tangentGardenEscape: (json: string) =>
  | string
  | {
      json: string;
      lifted: import("./lifted").Lifted;
      fields?: Record<string, Int32Array | Float64Array>;
    };
// One step of a Newton-basin view, its fields as typed views, or one
// start's orbit, lifted (engine/newton).
declare const tangentGardenNewton: (json: string) =>
  | string
  | {
      json: string;
      lifted: import("./lifted").Lifted;
      fields?: Record<string, Int32Array | Float64Array>;
    };
// A finite recursive generation, its per-node arrays as typed views
// (engine/recursive).
declare const tangentGardenRecursive: (json: string) =>
  | string
  | {
      json: string;
      lifted: import("./lifted").Lifted;
      fields?: Record<string, Int32Array | Float64Array>;
    };
// A finite recursive solid's boundary, for the Menger study's drawing
// (engine3/recursive): lattice, triangles, exposed and cell as typed views.
declare const tangentGardenRecursiveSurface: (json: string) =>
  | string
  | {
      json: string;
      lifted: import("./lifted").Lifted;
      fields?: Record<string, Int32Array | Float64Array>;
    };
// The rolling oloid (package oloid): a roll's summary and its sampled
// frames and body, or the frames at listed instants, as Float64Array views
// under fields on one transferred buffer.
declare const tangentGardenOloidRoll: (json: string) =>
  | string
  | {
      json: string;
      lifted: import("./lifted").Lifted;
      fields?: Record<string, Int32Array | Float64Array>;
    };
declare const tangentGardenOloidFrames: (json: string) =>
  | string
  | {
      json: string;
      lifted: import("./lifted").Lifted;
      fields?: Record<string, Int32Array | Float64Array>;
    };
// A quaternion Julia slice (engine4/quaternion): its accounting and its
// shell as an implicit surface, the shell's arrays as typed views.
declare const tangentGardenQuaternion: (json: string) =>
  | string
  | {
      json: string;
      lifted: import("./lifted").Lifted;
      implicit: Pick<
        import("./spatial/types").ImplicitResult,
        | "positions"
        | "normals"
        | "triangles"
        | "cut"
        | "open"
        | "crossings"
        | "twins"
        | "onCrossing"
      >;
    };
// Scan for changes (engine3/scan.go): readings only, as plain JSON.
declare const tangentGardenImplicitScan: (json: string) => string;
// A result's large numeric arrays arrive beside its JSON, on one buffer
// (cmd/wasm/lift); the page puts them back (web/lifted.ts). A refusal is
// JSON alone.
declare const tangentGardenTesseract: (
  json: string,
) => string | { json: string; lifted: import("./lifted").Lifted };
// The points a 4D request would return, counted before drawing
// (engine4.Plan): { points } or a refusal, as plain JSON.
declare const tangentGardenTesseractPlan: (json: string) => string;
// A study's meshes arrive beside its JSON, as typed views on one buffer
// (cmd/wasm/mesh.go): the curve mesh always, an implicit surface's only for
// an implicit study, with the other large arrays lifted out. A refusal is
// JSON alone.
declare const tangentGardenSpatial: (json: string) =>
  | string
  | {
      json: string;
      lifted: import("./lifted").Lifted;
      mesh: import("./spatial/types").CurveMesh;
      implicit?: Pick<
        import("./spatial/types").ImplicitResult,
        | "positions"
        | "normals"
        | "triangles"
        | "cut"
        | "open"
        | "crossings"
        | "twins"
        | "onCrossing"
      >;
    };
declare const tangentGardenScalars: (json: string) => string;
let ready: Promise<void> | undefined;
async function init(base: string) {
  // Classic worker keeps Go's runtime unmodified and works on ordinary static hosts.
  importScripts(`${base}wasm_exec.js`);
  const go = new Go();
  // When the runtime exits during a call (a panic, or a fault in the
  // browser's own engine), wasm_exec.js returns undefined from it, which
  // would surface as a JSON parse error. Report it as the next call would.
  const wrap = go._makeFuncWrapper.bind(go);
  go._makeFuncWrapper = (id) => {
    const call = wrap(id);
    return function (this: unknown, ...args: unknown[]) {
      const result = call.apply(this, args);
      if (go.exited) throw new Error("Go program has already exited");
      return result;
    };
  };
  const response = await fetch(`${base}engine.wasm`);
  if (!response.ok)
    throw new Error(`Engine download failed (${response.status})`);
  const { instance } = await WebAssembly.instantiate(
    await response.arrayBuffer(),
    go.importObject,
  );
  void go.run(instance);
}
// A long three-body history, followed in slices of about 50 ms so that the
// page hears how far it has come, ten times a second. Terminating the
// worker stops it.
function followThreeBody(id: number, asked: object, start: number) {
  const call = (q: object) => {
    const raw = tangentGardenThreeBody(JSON.stringify(q));
    return JSON.parse(raw as string) as {
      error?: string;
    } & import("./threebody/long").FollowProgress;
  };
  let steps = 4000,
    told = start,
    reply = call({ ...asked, follow: true });
  while (!reply.error && !reply.done) {
    const began = performance.now();
    reply = call({ advance: steps });
    const now = performance.now();
    steps = Math.round((steps * 50) / Math.max(5, now - began));
    steps = Math.max(500, Math.min(200000, steps));
    if (now - told > 100) {
      told = now;
      self.postMessage({ id, progress: reply });
    }
  }
  if (reply.error) self.postMessage({ id, ...reply });
  else
    postLifted(
      id,
      tangentGardenThreeBody(JSON.stringify({ finish: true })),
      start,
    );
}
self.onmessage = async ({
  data,
}: MessageEvent<{
  id: number;
  config: import("./types").Config;
  bounds?: import("./types").Bounds;
  expressions?: string[];
  // A work estimate's studies (action "work").
  configs?: import("./types").Config[];
  action:
    | "compute"
    | "work"
    | "scalars"
    | "spatial"
    | "tesseract"
    | "fourier-fit"
    | "spatial-fit"
    | "harmonic-chains"
    | "loom"
    | "garden"
    | "gardenFrame"
    | "lace"
    | "laceFrame"
    | "laceSolid"
    | "planarSolid"
    | "fractalSolid"
    | "pathSolid"
    | "detail"
    | "surfaceSolid"
    | "sectionSolid"
    | "recursiveSolid"
    | "oloidSolid"
    | "zoetropeSolid"
    | "recursiveSurface"
    | "shorten"
    | "threeBody"
    | "threeBodyCorpus"
    | "threeBodySpatial"
    | "threeBodySpatialCorpus"
    | "threeBodyPaths"
    | "zoetrope"
    | "escape"
    | "newton"
    | "recursive"
    | "oloidRoll"
    | "oloidFrames"
    | "implicit-scan";
  loom?: import("./loom/model").LoomRequest;
  garden?: import("./garden/model").GardenRequest;
  gardenFrame?: import("./garden/model").GardenFrameRequest;
  lace?: import("./lace/model").LaceRequest;
  laceFrame?: import("./lace/model").LaceFrameRequest;
  laceSolid?: import("./lace/physical").LaceSolidRequest;
  planarSolid?: import("./relief/model").PlanarSolidMessage;
  fractalSolid?: import("./relief/model").FractalSolidMessage;
  pathSolid?: import("./paths/model").PathSolidRequest;
  // A question about a flight, answered in place of its solid.
  ask?: import("./paths/flight").FlightQuestion;
  detail?: import("./detail/model").DetailMessage;
  surfaceSolid?: import("./surfaces/model").SurfaceSolidRequest;
  sectionSolid?: import("./sections/model").SectionSolidRequest;
  recursiveSolid?: import("./recursive-solid/model").RecursiveSolidRequest;
  oloidSolid?: import("./oloid/physical").OloidSolidRequest;
  zoetropeSolid?: import("./zoetrope/physical").ZoetropeSolidRequest;
  // A finite recursive solid's boundary (engine3/recursive).
  recursiveSurface?: import("./recursive-solid/model").MengerRequest;
  shorten?: import("./shorten/model").ShortenRequest;
  threeBody?: import("./threebody/model").ThreeBodyRequest;
  // With a twin, the history and its twin are prepared together.
  twin?: import("./threebody/model").ThreeBodyTwin;
  // A spatial three-body history.
  spatialThreeBody?: import("./threebody/spatial").SpatialRequest;
  // Whether a three-body history is long, and followed in slices.
  follow?: boolean;
  // A planar or spatial history's bodies as polylines over a plan.
  threeBodyPaths?: import("./threebody/print").HistoryPathsRequest;
  zoetrope?: import("./zoetrope/model").ZoetropeRequest;
  // An escape-time step or orbit (engine/escape).
  escape?: {
    step?: import("./escape/model").StepRequest;
    orbit?: import("./escape/model").OrbitRequest;
  };
  // A Newton-basin step or orbit (engine/newton).
  newton?: {
    step?: import("./newton/model").NewtonStepRequest;
    orbit?: import("./newton/model").NewtonOrbitRequest;
  };
  // A finite recursive generation (engine/recursive).
  recursive?: import("./recursive/model").RecursiveRequest;
  // The rolling oloid (package oloid).
  oloidRoll?: import("./oloid/model").RollRequest;
  oloidFrames?: import("./oloid/model").FramesRequest;
  pointOnly?: boolean;
  points?: import("./types").Vec[];
  source?: Pick<import("./planar-link").PlanarStudy, "config" | "bounds">;
  closed?: boolean;
  count?: number;
  correction?: import("./fourier-fit").FourierCorrection;
  // How Use current curve fits a source: its own parameter or arc length.
  parameter?: import("./fourier-fit").FitParameter;
  spatialFit?: import("./spatial/harmonic-fit").HarmonicFitRequest;
  scan?: import("./spatial/scan").ScanMessage;
  close?: boolean;
  tesseract?: import("./tesseract/types").Config;
  // Counts the 4D request's points instead of drawing it (action
  // "tesseract").
  plan?: boolean;
  spatial?: import("./spatial/types").SpatialConfig;
  // Asks Go for the base curve's diagnostics (see engine.Diagnostics and
  // engine3.DiagnosticsResult).
  diagnostics?: boolean;
  // Asks Go for the base curve described at one parameter, at or between
  // samples (see engine.ProbePoint and engine3.ProbePoint); with probeOnly,
  // the reply carries the probe alone, for a probe moved over a study
  // already drawn.
  probe?: import("./types").ProbeQuery;
  probeOnly?: boolean;
  // With compute, the reply is the study's moving constructions at every
  // sample (engine.Track) in place of the study.
  track?: boolean;
  // With compute, an implicit curve's level set is classified too (see
  // engine.LevelTopology).
  topology?: boolean;
  // Asks Go for a surface patch described at one (u, v), at or between its
  // grid samples (see engine3.SurfaceQuery); with probeOnly, the reply
  // carries that point alone.
  surfaceProbe?: import("./spatial/types").SurfaceQuery;
  // Asks Go to refine a 2D study's refined curves to the view the drawing
  // shows (see engine.View).
  view?: import("./types").ViewRect;
  // Asks Go to refine a 3D study's refined curves to what the drawing shows
  // (see engine3.View).
  spatialView?: import("./spatial/types").RefinementView;
  // A piece of a camera flight's frames, in place of spatialView.
  spatialViews?: import("./spatial/types").RefinementView[];
  // Asks Go for a surface's diagnostics (see engine3.SurfaceDiagnostics).
  surfaceDiagnostics?: boolean;
  // Asks Go for the light leaving a mirror or interface (see
  // engine3.LightDiagnostics).
  lightDiagnostics?: boolean;
  // Asks Go for a surface patch's offset in place of the patch.
  offsetDiagnostics?: boolean;
  // Asks Go for a surface patch's focal sheet, 1 or 2, in place of the
  // patch.
  focalDiagnostics?: 1 | 2;
  base: string;
}>) => {
  try {
    await (ready ??= init(data.base).catch((error) => {
      ready = undefined;
      throw error;
    }));
    if (data.action === "garden") {
      const q = data.garden;
      if (!q) throw new Error("Enter garden settings.");
      const start = performance.now();
      const raw = tangentGardenGarden(JSON.stringify(gardenSettings(q)));
      postLifted(data.id, raw, start);
      return;
    }
    if (data.action === "gardenFrame") {
      const f = data.gardenFrame;
      if (!f) throw new Error("Enter garden settings.");
      const garden = gardenSettings(f.garden);
      if (!Number.isFinite(f.progress))
        throw fieldError("progress", "Enter a finite number.");
      const start = performance.now();
      const raw = tangentGardenGardenFrame(
        JSON.stringify({ garden, progress: f.progress }),
      );
      postLifted(data.id, raw, start);
      return;
    }
    if (data.action === "threeBodyCorpus") {
      postLifted(data.id, tangentGardenThreeBody('{"corpus":true}'), 0);
      return;
    }
    if (data.action === "threeBodySpatialCorpus") {
      postLifted(data.id, tangentGardenThreeBody('{"spatialCorpus":true}'), 0);
      return;
    }
    if (data.action === "zoetrope") {
      postLifted(
        data.id,
        tangentGardenZoetrope(JSON.stringify(data.zoetrope)),
        0,
      );
      return;
    }
    if (data.action === "threeBodyPaths") {
      const q = data.threeBodyPaths;
      const h = q?.spatial ?? q?.request;
      if (!q || !h || !Array.isArray(h.bodies))
        throw fieldError("bodies", "Enter three bodies.");
      const axes = q.spatial
        ? (["x", "y", "z"] as const)
        : (["x", "y"] as const);
      // JSON would turn NaN or infinity into null, which Go reads as zero.
      const numbers: [string, unknown][] = [
        ...h.bodies.flatMap((b, i): [string, unknown][] => [
          [`bodies.${i}.mass`, b.mass],
          ...axes.flatMap((a): [string, unknown][] => [
            [
              `bodies.${i}.position.${a}`,
              (b.position as Record<string, number>)?.[a],
            ],
            [
              `bodies.${i}.velocity.${a}`,
              (b.velocity as Record<string, number>)?.[a],
            ],
          ]),
        ]),
        ["duration", h.duration],
        ["samples", h.samples],
        ["plan.start", q.plan?.start],
        ["plan.end", q.plan?.end],
        ["plan.lift", q.plan?.lift],
        ["plan.tolerance", q.plan?.tolerance],
      ];
      for (const [path, v] of numbers)
        if (typeof v !== "number" || !Number.isFinite(v))
          throw fieldError(path, "Enter a finite number.");
      const start = performance.now();
      postLifted(
        data.id,
        tangentGardenThreeBody(
          JSON.stringify({
            ...(q.spatial ? { spatial: q.spatial } : { request: q.request }),
            paths: q.plan,
          }),
        ),
        start,
      );
      return;
    }
    if (data.action === "threeBodySpatial") {
      const q = data.spatialThreeBody;
      if (!q || !Array.isArray(q.bodies))
        throw fieldError("bodies", "Enter three bodies.");
      // JSON would turn NaN or infinity into null, which Go reads as zero.
      const numbers: [string, unknown][] = [
        ...q.bodies.flatMap((b, i): [string, unknown][] => [
          [`bodies.${i}.mass`, b.mass],
          ...(["x", "y", "z"] as const).flatMap((a): [string, unknown][] => [
            [`bodies.${i}.position.${a}`, b.position?.[a]],
            [`bodies.${i}.velocity.${a}`, b.velocity?.[a]],
          ]),
        ]),
        ["duration", q.duration],
        ["samples", q.samples],
      ];
      for (const [path, v] of numbers)
        if (typeof v !== "number" || !Number.isFinite(v))
          throw fieldError(path, "Enter a finite number.");
      const start = performance.now();
      if (data.follow) followThreeBody(data.id, { spatial: q }, start);
      else
        postLifted(
          data.id,
          tangentGardenThreeBody(JSON.stringify({ spatial: q })),
          start,
        );
      return;
    }
    if (data.action === "escape") {
      const q = data.escape;
      // JSON would turn NaN or infinity into null, which Go reads as zero.
      const numbers: [string, unknown][] = q?.step
        ? [
            ["view.center.x", q.step.view?.center?.x],
            ["view.center.y", q.step.view?.center?.y],
            ["view.span", q.step.view?.span],
            ["view.width", q.step.view?.width],
            ["view.height", q.step.view?.height],
            ["c.x", q.step.c?.x],
            ["c.y", q.step.c?.y],
            ["iterations", q.step.iterations],
            ["level", q.step.level],
            ["start", q.step.start],
            ["end", q.step.end],
            ["allowance", q.step.allowance],
            ["remaining", q.step.remaining],
            ...(q.step.band
              ? ([
                  ["band.start", q.step.band.start],
                  ["band.end", q.step.band.end],
                ] as [string, unknown][])
              : []),
          ]
        : q?.orbit
          ? [
              ["c.x", q.orbit.c?.x],
              ["c.y", q.orbit.c?.y],
              ["start.x", q.orbit.start?.x],
              ["start.y", q.orbit.start?.y],
              ["iterations", q.orbit.iterations],
            ]
          : [];
      if (!numbers.length)
        throw fieldError("plane", "Ask for a step or an orbit.");
      for (const [path, v] of numbers)
        if (typeof v !== "number" || !Number.isFinite(v))
          throw fieldError(path, "Enter a finite number.");
      const start = performance.now();
      postFields(data.id, tangentGardenEscape(JSON.stringify(q)), start);
      return;
    }
    if (data.action === "newton") {
      const q = data.newton;
      // JSON would turn NaN or infinity into null, which Go reads as zero.
      const roots = (rs: unknown): [string, unknown][] =>
        Array.isArray(rs)
          ? rs.flatMap((r, i): [string, unknown][] => [
              [`roots.${i}.id`, r?.id],
              [`roots.${i}.at.x`, r?.at?.x],
              [`roots.${i}.at.y`, r?.at?.y],
            ])
          : [["roots", rs]];
      const numbers: [string, unknown][] = q?.step
        ? [
            ["view.center.x", q.step.view?.center?.x],
            ["view.center.y", q.step.view?.center?.y],
            ["view.span", q.step.view?.span],
            ["view.width", q.step.view?.width],
            ["view.height", q.step.view?.height],
            ...roots(q.step.roots),
            ["iterations", q.step.iterations],
            ["level", q.step.level],
            ["start", q.step.start],
            ["end", q.step.end],
            ["allowance", q.step.allowance],
            ["remaining", q.step.remaining],
            ...(q.step.band
              ? ([
                  ["band.start", q.step.band.start],
                  ["band.end", q.step.band.end],
                ] as [string, unknown][])
              : []),
          ]
        : q?.orbit
          ? [
              ...roots(q.orbit.roots),
              ["start.x", q.orbit.start?.x],
              ["start.y", q.orbit.start?.y],
              ["iterations", q.orbit.iterations],
            ]
          : [];
      if (!numbers.length)
        throw fieldError("roots", "Ask for a step or an orbit.");
      for (const [path, v] of numbers)
        if (typeof v !== "number" || !Number.isFinite(v))
          throw fieldError(path, "Enter a finite number.");
      const start = performance.now();
      postFields(data.id, tangentGardenNewton(JSON.stringify(q)), start);
      return;
    }
    if (data.action === "oloidRoll" || data.action === "oloidFrames") {
      const roll = data.action === "oloidRoll";
      const q = roll ? data.oloidRoll : data.oloidFrames;
      if (!q) throw fieldError("source.radius", "Enter a radius.");
      // JSON would turn NaN or infinity into null, which Go reads as zero.
      if (!Number.isFinite(q.source?.radius))
        throw fieldError("source.radius", "Enter a finite number.");
      const start = performance.now();
      postFields(
        data.id,
        roll
          ? tangentGardenOloidRoll(JSON.stringify(q))
          : tangentGardenOloidFrames(JSON.stringify(q)),
        start,
      );
      return;
    }
    if (data.action === "recursiveSurface") {
      const q = data.recursiveSurface;
      if (!q) throw fieldError("family", "Choose a recursive solid.");
      // JSON would turn NaN or infinity into null, which Go reads as zero.
      if (typeof q.depth !== "number" || !Number.isFinite(q.depth))
        throw fieldError("depth", "Enter a finite number.");
      const start = performance.now();
      postFields(
        data.id,
        tangentGardenRecursiveSurface(
          JSON.stringify({ family: q.family, depth: q.depth }),
        ),
        start,
      );
      return;
    }
    if (data.action === "recursive") {
      const q = data.recursive;
      if (!q) throw fieldError("family", "Choose a figure.");
      // JSON would turn NaN or infinity into null, which Go reads as zero.
      const numbers: [string, unknown][] = [["generation", q.generation]];
      if (q.ratio !== undefined) numbers.push(["ratio", q.ratio]);
      for (const [path, v] of numbers)
        if (typeof v !== "number" || !Number.isFinite(v))
          throw fieldError(path, "Enter a finite number.");
      const start = performance.now();
      postFields(
        data.id,
        tangentGardenRecursive(
          JSON.stringify({
            family: q.family,
            generation: q.generation,
            ratio: q.ratio,
          }),
        ),
        start,
      );
      return;
    }
    if (data.action === "threeBody") {
      const q = data.threeBody;
      if (!q || !Array.isArray(q.bodies))
        throw fieldError("bodies", "Enter three bodies.");
      // JSON would turn NaN or infinity into null, which Go reads as zero.
      const numbers: [string, unknown][] = [
        ...q.bodies.flatMap((b, i): [string, unknown][] => [
          [`bodies.${i}.mass`, b.mass],
          [`bodies.${i}.position.x`, b.position?.x],
          [`bodies.${i}.position.y`, b.position?.y],
          [`bodies.${i}.velocity.x`, b.velocity?.x],
          [`bodies.${i}.velocity.y`, b.velocity?.y],
        ]),
        ["duration", q.duration],
        ["samples", q.samples],
        ...(data.twin
          ? ([
              ["twin.body", data.twin.body],
              ["twin.size", data.twin.size],
            ] as [string, unknown][])
          : []),
      ];
      for (const [path, v] of numbers)
        if (typeof v !== "number" || !Number.isFinite(v))
          throw fieldError(path, "Enter a finite number.");
      const start = performance.now();
      const asked = { request: q, ...(data.twin && { twin: data.twin }) };
      if (data.follow) followThreeBody(data.id, asked, start);
      else
        postLifted(
          data.id,
          tangentGardenThreeBody(JSON.stringify(asked)),
          start,
        );
      return;
    }
    if (data.action === "shorten") {
      const q = data.shorten;
      if (q?.loop) {
        // A user loop (#409 research): every number finite, by path.
        const l = q.loop;
        const numbers: [string, unknown][] = [
          ...(l.loop.terms ?? []).flatMap((t, i): [string, unknown][] => [
            [`loop.terms.${i}.frequency`, t.frequency],
            [`loop.terms.${i}.radius`, t.radius],
            [`loop.terms.${i}.phase`, t.phase],
          ]),
          ...(l.loop.points ?? []).flatMap((p, i): [string, unknown][] => [
            [`loop.points.${i}`, p.x],
            [`loop.points.${i}`, p.y],
          ]),
          ["horizon", l.horizon],
          ...q.times.map((t, i): [string, unknown] => [`times.${i}`, t]),
        ];
        for (const [path, v] of numbers)
          if (typeof v !== "number" || !Number.isFinite(v))
            throw fieldError(path, "Enter a finite number.");
        const start = performance.now();
        const raw = tangentGardenShorten(
          JSON.stringify({ loop: l, times: q.times }),
        );
        postLifted(data.id, raw, start);
        return;
      }
      if (!q || !!q.convex === !!q.bloom)
        throw new Error("Enter one curve-shortening evolution.");
      const run = (q.convex ?? q.bloom)!;
      const prefix = q.convex ? "convex" : "bloom";
      const seed: Record<string, unknown> = { ...run.seed };
      // JSON would turn NaN or infinity into null, which Go reads as zero.
      const numbers: [string, unknown][] = [
        ...Object.entries(seed).map(([k, v]): [string, unknown] => [
          `seed.${k}`,
          v,
        ]),
        ["tau", run.tau],
        ["horizon", run.horizon],
        ["nodes", run.nodes],
        ...q.times.map((t, i): [string, unknown] => [`times.${i}`, t]),
      ];
      for (const [path, v] of numbers)
        if (typeof v !== "number" || !Number.isFinite(v))
          throw fieldError(path, "Enter a finite number.");
      const start = performance.now();
      const raw = tangentGardenShorten(
        JSON.stringify({
          [prefix]: {
            seed,
            nodes: run.nodes,
            tau: run.tau,
            horizon: run.horizon,
          },
          times: q.times,
        }),
      );
      postLifted(data.id, raw, start);
      return;
    }
    if (data.action === "lace") {
      const q = data.lace;
      if (!q) throw new Error("Enter lace settings.");
      const start = performance.now();
      const raw = tangentGardenLace(JSON.stringify(laceSettings(q)));
      postLifted(data.id, raw, start);
      return;
    }
    if (data.action === "detail") {
      const q = data.detail;
      if (!q) throw new Error("Choose a region of a prepared solid.");
      const json = JSON.stringify(q.request);
      // physical.MaxDetailRequestBytes.
      if (json.length > 17 << 20)
        throw new Error("The detail's settings are too large.");
      const start = performance.now();
      const raw = tangentGardenDetail(json, q.vertices, q.triangles, q.labels);
      const cut = performance.now();
      if (typeof raw === "string") {
        const r = JSON.parse(raw);
        self.postMessage({ id: data.id, ...(r.error ? r : { result: r }) });
        return;
      }
      const result = JSON.parse(raw.json);
      result.vertices = raw.vertices;
      result.triangles = raw.triangles;
      result.parts = raw.parts;
      result.cuts = raw.cuts;
      result.package = raw.package;
      self.postMessage(
        {
          id: data.id,
          result,
          timings: {
            prepare: cut - start,
            bytes: raw.vertices.buffer.byteLength + raw.json.length,
          },
        },
        [raw.vertices.buffer],
      );
      return;
    }
    if (data.action === "pathSolid") {
      const q = data.pathSolid;
      if (!q) throw new Error("Enter path settings.");
      const check = (v: unknown, path: string) => {
        if (typeof v === "number" && !Number.isFinite(v))
          throw fieldError(path, "Enter a finite number.");
        if (Array.isArray(v)) v.forEach((x, i) => check(x, `${path}.${i}`));
        else if (typeof v === "object" && v !== null)
          for (const [k, x] of Object.entries(v))
            check(x, path ? `${path}.${k}` : k);
      };
      check(q, "");
      const json = JSON.stringify(q);
      // physical.MaxPathRequestBytes.
      if (json.length > 16 << 20)
        throw new Error("Path settings are too large.");
      const start = performance.now();
      const raw = data.ask
        ? tangentGardenPathSolid(json, data.ask)
        : tangentGardenPathSolid(json);
      const prepared = performance.now();
      if (typeof raw === "string") {
        const r = JSON.parse(raw);
        self.postMessage({ id: data.id, ...(r.error ? r : { result: r }) });
        return;
      }
      const result = JSON.parse(raw.json);
      result.vertices = raw.vertices;
      result.triangles = raw.triangles;
      result.parts = raw.parts;
      result.package = raw.package;
      // Each piece's own file, a view of its bytes in turn.
      let at = 0;
      result.piecePackages = (
        (result.separate?.pieces ?? []) as { bytes: number }[]
      ).map((p) => {
        const view = raw.pieces.subarray(at, at + p.bytes);
        at += p.bytes;
        return view;
      });
      self.postMessage(
        {
          id: data.id,
          result,
          timings: {
            prepare: prepared - start,
            bytes: raw.vertices.buffer.byteLength + raw.json.length,
          },
        },
        [raw.vertices.buffer],
      );
      return;
    }
    if (data.action === "surfaceSolid") {
      const q = data.surfaceSolid;
      if (!q) throw new Error("Enter surface settings.");
      const check = (v: unknown, path: string) => {
        if (typeof v === "number" && !Number.isFinite(v))
          throw fieldError(path, "Enter a finite number.");
        if (Array.isArray(v)) v.forEach((x, i) => check(x, `${path}.${i}`));
        else if (typeof v === "object" && v !== null)
          for (const [k, x] of Object.entries(v))
            check(x, path ? `${path}.${k}` : k);
      };
      check(q, "");
      const json = JSON.stringify(q);
      // physical.MaxSurfaceRequestBytes.
      if (json.length > 64 << 10)
        throw new Error("Surface settings are too large.");
      const start = performance.now();
      const raw = tangentGardenSurfaceSolid(json);
      const prepared = performance.now();
      if (typeof raw === "string") {
        const r = JSON.parse(raw);
        self.postMessage({ id: data.id, ...(r.error ? r : { result: r }) });
        return;
      }
      const result = JSON.parse(raw.json);
      result.vertices = raw.vertices;
      result.triangles = raw.triangles;
      result.parts = raw.parts;
      result.package = raw.package;
      self.postMessage(
        {
          id: data.id,
          result,
          timings: {
            prepare: prepared - start,
            bytes: raw.vertices.buffer.byteLength + raw.json.length,
          },
        },
        [raw.vertices.buffer],
      );
      return;
    }
    if (data.action === "sectionSolid") {
      const q = data.sectionSolid;
      if (!q) throw new Error("Enter section settings.");
      const check = (v: unknown, path: string) => {
        if (typeof v === "number" && !Number.isFinite(v))
          throw fieldError(path, "Enter a finite number.");
        if (Array.isArray(v)) v.forEach((x, i) => check(x, `${path}.${i}`));
        else if (typeof v === "object" && v !== null)
          for (const [k, x] of Object.entries(v))
            check(x, path ? `${path}.${k}` : k);
      };
      check(q, "");
      const json = JSON.stringify(q);
      // physical.MaxSectionRequestBytes.
      if (json.length > 64 << 10)
        throw new Error("Section settings are too large.");
      const start = performance.now();
      const raw = tangentGardenSectionSolid(json);
      const prepared = performance.now();
      if (typeof raw === "string") {
        const r = JSON.parse(raw);
        self.postMessage({ id: data.id, ...(r.error ? r : { result: r }) });
        return;
      }
      const result = JSON.parse(raw.json);
      result.vertices = raw.vertices;
      result.triangles = raw.triangles;
      result.parts = raw.parts;
      result.package = raw.package;
      self.postMessage(
        {
          id: data.id,
          result,
          timings: {
            prepare: prepared - start,
            bytes: raw.vertices.buffer.byteLength + raw.json.length,
          },
        },
        [raw.vertices.buffer],
      );
      return;
    }
    if (data.action === "recursiveSolid") {
      const q = data.recursiveSolid;
      if (!q) throw new Error("Enter recursive solid settings.");
      const check = (v: unknown, path: string) => {
        if (typeof v === "number" && !Number.isFinite(v))
          throw fieldError(path, "Enter a finite number.");
        if (Array.isArray(v)) v.forEach((x, i) => check(x, `${path}.${i}`));
        else if (typeof v === "object" && v !== null)
          for (const [k, x] of Object.entries(v))
            check(x, path ? `${path}.${k}` : k);
      };
      check(q, "");
      const json = JSON.stringify(q);
      // physical.MaxRecursiveRequestBytes.
      if (json.length > 64 << 10)
        throw new Error("Recursive solid settings are too large.");
      const start = performance.now();
      const raw = tangentGardenRecursiveSolid(json);
      const prepared = performance.now();
      if (typeof raw === "string") {
        const r = JSON.parse(raw);
        self.postMessage({ id: data.id, ...(r.error ? r : { result: r }) });
        return;
      }
      const result = JSON.parse(raw.json);
      result.vertices = raw.vertices;
      result.triangles = raw.triangles;
      result.parts = raw.parts;
      result.package = raw.package;
      self.postMessage(
        {
          id: data.id,
          result,
          timings: {
            prepare: prepared - start,
            bytes: raw.vertices.buffer.byteLength + raw.json.length,
          },
        },
        [raw.vertices.buffer],
      );
      return;
    }
    if (data.action === "oloidSolid") {
      const q = data.oloidSolid;
      if (!q) throw new Error("Enter the oloid's print settings.");
      const check = (v: unknown, path: string) => {
        if (typeof v === "number" && !Number.isFinite(v))
          throw fieldError(path, "Enter a finite number.");
        if (Array.isArray(v)) v.forEach((x, i) => check(x, `${path}.${i}`));
        else if (typeof v === "object" && v !== null)
          for (const [k, x] of Object.entries(v))
            check(x, path ? `${path}.${k}` : k);
      };
      check(q, "");
      const json = JSON.stringify(q);
      // physical.MaxOloidRequestBytes.
      if (json.length > 64 << 10)
        throw new Error("The oloid's print settings are too large.");
      const start = performance.now();
      const raw = tangentGardenOloidSolid(json);
      const prepared = performance.now();
      if (typeof raw === "string") {
        const r = JSON.parse(raw);
        self.postMessage({ id: data.id, ...(r.error ? r : { result: r }) });
        return;
      }
      const result = JSON.parse(raw.json);
      result.vertices = raw.vertices;
      result.triangles = raw.triangles;
      result.parts = raw.parts;
      result.together = raw.together;
      result.package = raw.package;
      self.postMessage(
        {
          id: data.id,
          result,
          timings: {
            prepare: prepared - start,
            bytes: raw.vertices.buffer.byteLength + raw.json.length,
          },
        },
        [raw.vertices.buffer],
      );
      return;
    }
    if (data.action === "zoetropeSolid") {
      const q = data.zoetropeSolid;
      if (!q) throw new Error("Enter the zoetrope's print settings.");
      const check = (v: unknown, path: string) => {
        if (typeof v === "number" && !Number.isFinite(v))
          throw fieldError(path, "Enter a finite number.");
        if (Array.isArray(v)) v.forEach((x, i) => check(x, `${path}.${i}`));
        else if (typeof v === "object" && v !== null)
          for (const [k, x] of Object.entries(v))
            check(x, path ? `${path}.${k}` : k);
      };
      check(q, "");
      const json = JSON.stringify(q);
      // physical.MaxZoetropeRequestBytes.
      if (json.length > 64 << 10)
        throw new Error("The zoetrope's print settings are too large.");
      const start = performance.now();
      const raw = tangentGardenZoetropeSolid(json);
      const prepared = performance.now();
      if (typeof raw === "string") {
        const r = JSON.parse(raw);
        self.postMessage({ id: data.id, ...(r.error ? r : { result: r }) });
        return;
      }
      const { json: report, ...arrays } = raw;
      const result = { ...JSON.parse(report), ...arrays };
      result.look = { ...JSON.parse(report).look, pixels: raw.look };
      const { buffer } = raw.assembled.vertices;
      self.postMessage(
        {
          id: data.id,
          result,
          timings: {
            prepare: prepared - start,
            bytes: buffer.byteLength + report.length,
          },
        },
        [buffer],
      );
      return;
    }
    if (data.action === "laceSolid") {
      const q = data.laceSolid;
      if (!q) throw new Error("Enter plaque settings.");
      // Numbers must be finite before JSON turns NaN or infinity into
      // null; Go checks every limit.
      const check = (v: unknown, path: string) => {
        if (typeof v === "number" && !Number.isFinite(v))
          throw fieldError(path, "Enter a finite number.");
        if (Array.isArray(v)) v.forEach((x, i) => check(x, `${path}.${i}`));
        else if (typeof v === "object" && v !== null)
          for (const [k, x] of Object.entries(v))
            check(x, path ? `${path}.${k}` : k);
      };
      check(q, "");
      const json = JSON.stringify({ ...q, lace: laceSettings(q.lace) });
      if (json.length > 65536)
        throw new Error("Plaque settings are too large.");
      const start = performance.now();
      const raw = tangentGardenLaceSolid(json);
      const prepared = performance.now();
      if (typeof raw === "string") {
        const r = JSON.parse(raw);
        self.postMessage({ id: data.id, ...(r.error ? r : { result: r }) });
        return;
      }
      const result = JSON.parse(raw.json);
      result.vertices = raw.vertices;
      result.triangles = raw.triangles;
      result.package = raw.package;
      if (raw.fitting) result.fitting = raw.fitting;
      self.postMessage(
        {
          id: data.id,
          result,
          timings: {
            prepare: prepared - start,
            bytes: raw.vertices.buffer.byteLength + raw.json.length,
          },
        },
        [raw.vertices.buffer],
      );
      return;
    }
    if (data.action === "laceFrame") {
      const f = data.laceFrame;
      if (!f) throw new Error("Enter lace settings.");
      const lace = laceSettings(f.lace);
      const { offset, orbits, turns } = f.motion;
      if (typeof offset !== "number" || !Number.isFinite(offset))
        throw fieldError("motion.offset", "Enter a finite number.");
      for (const [path, v] of [
        ["motion.orbits", orbits],
        ["motion.turns", turns],
      ] as const)
        if (!Number.isInteger(v))
          throw fieldError(path, "Enter a whole number.");
      if (!Number.isFinite(f.progress))
        throw fieldError("progress", "Enter a finite number.");
      const start = performance.now();
      const raw = tangentGardenLaceFrame(
        JSON.stringify({
          lace,
          motion: { offset, orbits, turns },
          progress: f.progress,
        }),
      );
      postLifted(data.id, raw, start);
      return;
    }
    if (data.action === "loom") {
      const q = data.loom;
      if (!q) throw new Error("Enter a loom source.");
      // Validate numbers before JSON can turn NaN or infinity into null.
      const check = (v: unknown, path: string) => {
        if (typeof v === "number" && !Number.isFinite(v))
          throw fieldError(path, "Enter a finite number.");
        if (Array.isArray(v)) v.forEach((x, i) => check(x, `${path}.${i}`));
        else if (typeof v === "object" && v !== null)
          for (const [k, x] of Object.entries(v))
            check(x, path ? `${path}.${k}` : k);
      };
      check(q, "");
      for (const [path, n] of [
        ["samples", q.samples],
        ["selected", q.selected],
        ["source.count", q.source.count],
        ["source.xCount", q.source.xCount],
        ["source.yCount", q.source.yCount],
        ...(q.degree === undefined ? [] : [["degree", q.degree] as const]),
      ] as const)
        if (!Number.isInteger(n))
          throw fieldError(path, "Enter a whole number.");
      const json = JSON.stringify(q);
      if (json.length > 65536) throw new Error("Loom source is too large.");
      const start = performance.now();
      const raw = data.pointOnly
        ? tangentGardenLoomPoint(json)
        : tangentGardenLoom(json);
      const prepared = performance.now();
      if (typeof raw === "string") {
        const r = JSON.parse(raw);
        self.postMessage({
          id: data.id,
          ...(r.error ? r : { result: r }),
          timings: { prepare: prepared - start, bytes: raw.length },
        });
      } else {
        const { json, lifted } = raw;
        const bytes =
          new TextEncoder().encode(json).length + lifted.floats.byteLength;
        self.postMessage(
          {
            id: data.id,
            result: JSON.parse(json),
            lifted,
            timings: { prepare: prepared - start, bytes },
          },
          [lifted.floats.buffer],
        );
      }
      return;
    }
    if (data.action === "spatial-fit") {
      const q = data.spatialFit;
      if (!q) throw new Error("Choose a spatial curve to fit.");
      // JSON would turn a nonfinite number into zero-valued null in Go.
      if (!allFinite(q)) throw new Error("Every source number must be finite.");
      const start = performance.now();
      postLifted(data.id, tangentGardenSpatialFit(JSON.stringify(q)), start);
      return;
    }
    if (data.action === "implicit-scan") {
      const q = data.scan;
      if (!q) throw new Error("Start a scan.");
      if (!allFinite(q)) throw new Error("Every number must be finite.");
      const r = JSON.parse(tangentGardenImplicitScan(JSON.stringify(q)));
      self.postMessage({ id: data.id, ...(r.error ? r : { result: r }) });
      return;
    }
    if (data.action === "harmonic-chains") {
      const q = data.spatial;
      if (!q) throw new Error("Choose a harmonic curve.");
      if (!allFinite(q)) throw new Error("Every number must be finite.");
      const start = performance.now();
      postLifted(
        data.id,
        tangentGardenHarmonicChains(JSON.stringify(q)),
        start,
      );
      return;
    }
    if (data.action === "fourier-fit") {
      // engine.FourierFitMaxPoints: a closed drawing, an imported outline or
      // a correction of either. Go refuses a nonfinite coordinate too.
      if (
        data.points &&
        (!Array.isArray(data.points) ||
          data.points.length > 16384 ||
          !data.points.every(
            (p) => Number.isFinite(p?.x) && Number.isFinite(p?.y),
          ))
      )
        throw new Error("Use at most 16,384 points with finite coordinates.");
      if (
        data.correction &&
        (!Number.isFinite(data.correction.target?.x) ||
          !Number.isFinite(data.correction.target?.y) ||
          !Number.isInteger(data.correction.index) ||
          !Number.isFinite(data.correction.reach))
      )
        throw new Error(
          "Correction coordinates, point and reach must be finite.",
        );
      let source;
      if (data.source) {
        const { config, bounds } = structuredClone(data.source);
        const values = JSON.parse(
          tangentGardenScalars(JSON.stringify([bounds.min, bounds.max])),
        );
        if (values.error) throw new Error(values.error);
        [config.curve.min, config.curve.max] = values.values;
        // Reject nonfinite values before JSON can silently replace them with null.
        const check = (v: unknown): boolean =>
          typeof v === "number"
            ? Number.isFinite(v)
            : v !== null && typeof v === "object"
              ? Object.values(v).every(check)
              : true;
        if (!check(config.curve))
          throw new Error("Source parameters must be finite.");
        source = { curve: config.curve, input: config.input };
      }
      let points: Float64Array | undefined;
      if (data.points) {
        points = new Float64Array(2 * data.points.length);
        data.points.forEach((p, i) => {
          points![2 * i] = p.x;
          points![2 * i + 1] = p.y;
        });
      }
      const start = performance.now();
      postLifted(
        data.id,
        tangentGardenFit(
          JSON.stringify({
            count: data.count,
            ...(points && { closed: data.closed }),
            ...(source && { source, parameter: data.parameter }),
            ...(data.correction && { correction: data.correction }),
            ...(data.close && { close: data.close }),
          }),
          points,
        ),
        start,
      );
      return;
    }
    const scalar = (expressions: string[]): number[] => {
      const parsed = JSON.parse(
        tangentGardenScalars(JSON.stringify(expressions)),
      );
      if (parsed.error) throw new Error(parsed.error);
      return parsed.values;
    };
    // A 2D study as Go reads it: its bounds resolved, and every number
    // checked finite and whole where it must be, each by its path.
    const preparedConfig = (
      source: import("./types").Config,
      bounds?: import("./types").Bounds,
    ): import("./types").Config => {
      const config = structuredClone(source);
      if (bounds) {
        // Each bound alone, so an error names the one that failed.
        for (const key of ["min", "max"] as const)
          try {
            [config.curve[key]] = scalar([bounds[key]]);
          } catch (error) {
            throw fieldError(`curve.${key}`, (error as Error).message);
          }
      }
      const stacked = config.kind === "offset" && config.stack.enabled;
      const implicit =
        config.curve.format === "implicit" ? config.curve.implicit : null;
      const attractor =
        config.curve.format === "attractor" ? config.curve.attractor : null;
      const numbers = [
        config.curve.min,
        config.curve.max,
        config.curve.a,
        config.offset,
        config.distance,
        config.source.position.x,
        config.source.position.y,
        config.source.angle,
        config.nIncident,
        config.nTransmitted,
        config.samples,
        config.lines,
        ...(usesPole(config.kind) || usesPole(config.input)
          ? [config.pole.x, config.pole.y]
          : []),
        ...(config.kind === "inversion"
          ? [
              config.inversion.center.x,
              config.inversion.center.y,
              config.inversion.radius,
            ]
          : []),
        ...(stacked
          ? [config.stack.from, config.stack.to, config.stack.count]
          : []),
        ...(config.kind === "rolling"
          ? config.rolling.shape === "curve"
            ? [
                config.rolling.curve.min,
                config.rolling.curve.max,
                config.rolling.curve.start,
                config.rolling.point.x,
                config.rolling.point.y,
              ]
            : [config.rolling.radius, config.rolling.arm, config.rolling.phase]
          : []),
        ...(config.curve.format === "roulette"
          ? [
              config.curve.roulette.radius,
              config.curve.roulette.arm,
              config.curve.roulette.phase,
              ...(config.curve.roulette.roll === "line"
                ? []
                : [config.curve.roulette.fixedRadius]),
            ]
          : []),
        ...(config.curve.format === "lissajous"
          ? Object.values(config.curve.lissajous)
          : []),
        ...(config.curve.format === "fourier"
          ? config.curve.terms.flatMap((term) => [
              term.frequency,
              term.radius,
              term.phase,
            ])
          : []),
        ...(config.curve.format === "pursuit"
          ? [
              config.curve.pursuit.capture,
              ...config.curve.pursuit.pursuers.flatMap((p) => [
                p.x,
                p.y,
                p.speed,
              ]),
            ]
          : []),
        ...(config.curve.format === "field"
          ? [
              config.curve.field.escape,
              ...config.curve.field.seeds.flatMap((p) => [p.x, p.y]),
            ]
          : []),
        ...(implicit
          ? [
              implicit.level,
              implicit.cells,
              ...(implicit.rectangle ? [] : Object.values(implicit.window)),
              ...(implicit.disk ? Object.values(implicit.disk) : []),
              ...(implicit.family.enabled
                ? [
                    implicit.family.from,
                    implicit.family.to,
                    implicit.family.count,
                  ]
                : []),
            ]
          : []),
        ...(attractor
          ? [
              attractor.a,
              attractor.b,
              attractor.c,
              attractor.d,
              attractor.start.x,
              attractor.start.y,
              attractor.discard,
              attractor.iterates,
              attractor.cells,
              ...Object.values(attractor.window),
            ]
          : []),
        ...(config.source.kind === "point" &&
        config.source.coordinates === "polar"
          ? [config.source.radius, config.source.theta]
          : []),
      ];
      if (!numbers.every(Number.isFinite))
        throw new Error("Fill in each numeric field with a finite number.");
      for (const field of ["samples", "lines"] as const)
        if (!Number.isInteger(config[field]))
          throw fieldError(
            field,
            "Samples and construction lines must be whole numbers.",
          );
      if (implicit && !Number.isInteger(implicit.cells))
        throw fieldError(
          "curve.implicit.cells",
          "Grid cells and the level count must be whole numbers.",
        );
      // A disk mode's indices.
      if (implicit?.disk)
        for (const field of ["order", "ring"] as const)
          if (!Number.isInteger(implicit.disk[field]))
            throw fieldError(
              `curve.implicit.disk.${field}`,
              "The disk mode's order m and ring k must be whole numbers.",
            );
      if (implicit?.rectangle && !Number.isFinite(implicit.rectangle.aspect))
        throw fieldError(
          "curve.implicit.rectangle.aspect",
          "Enter a finite aspect ratio.",
        );
      if (implicit?.diskMix)
        for (const field of ["radius", "first", "second", "position"] as const)
          if (!Number.isFinite(implicit.diskMix[field]))
            throw fieldError(
              `curve.implicit.diskMix.${field}`,
              "Enter a finite number.",
            );
      if (
        implicit &&
        implicit.family.enabled &&
        !Number.isInteger(implicit.family.count)
      )
        throw fieldError(
          "curve.implicit.family.count",
          "Grid cells and the level count must be whole numbers.",
        );
      if (attractor)
        for (const field of ["cells", "discard", "iterates"] as const)
          if (!Number.isInteger(attractor[field]))
            throw fieldError(
              `curve.attractor.${field}`,
              "Grid cells and iterate counts must be whole numbers.",
            );
      if (stacked && !Number.isInteger(config.stack.count))
        throw fieldError(
          "stack.count",
          "The number of offsets must be a whole number.",
        );
      return config;
    };
    if (data.action === "planarSolid") {
      const q = data.planarSolid;
      if (!q) throw new Error("Enter relief settings.");
      const { studies, garden, ...rest } = q.source;
      // Numbers must be finite before JSON turns NaN or infinity into
      // null; Go checks every limit.
      const check = (v: unknown, path: string) => {
        if (typeof v === "number" && !Number.isFinite(v))
          throw fieldError(path, "Enter a finite number.");
        if (Array.isArray(v)) v.forEach((x, i) => check(x, `${path}.${i}`));
        else if (typeof v === "object" && v !== null)
          for (const [k, x] of Object.entries(v))
            check(x, path ? `${path}.${k}` : k);
      };
      check({ ...q, source: rest }, "");
      // Each study as the notebook's compute reads it, its refusals under
      // the member's path.
      const read = (s: NonNullable<typeof studies>[number], i: number) => {
        try {
          return preparedConfig(s.config, s.bounds);
        } catch (e) {
          const field = (e as { field?: string }).field;
          throw fieldError(
            `source.studies.${i}${field ? `.${field}` : ""}`,
            (e as Error).message,
          );
        }
      };
      const json = JSON.stringify({
        ...q,
        source: {
          ...rest,
          ...(studies && { studies: studies.map(read) }),
          ...(garden && { garden: gardenSettings(garden) }),
        },
      });
      if (json.length > 16 << 20)
        throw new Error("Relief settings are too large.");
      const start = performance.now();
      const raw = tangentGardenPlanarSolid(json, (stage) =>
        self.postMessage({ id: data.id, progress: JSON.parse(stage) }),
      );
      const prepared = performance.now();
      if (typeof raw === "string") {
        const r = JSON.parse(raw);
        self.postMessage({ id: data.id, ...(r.error ? r : { result: r }) });
        return;
      }
      const result = JSON.parse(raw.json);
      result.vertices = raw.vertices;
      result.triangles = raw.triangles;
      result.package = raw.package;
      if (raw.fitting) result.fitting = raw.fitting;
      if (raw.profiles) result.climb.profiles = raw.profiles;
      if (raw.smooth) result.climb.smooth = raw.smooth;
      if (raw.between) result.climb.between = raw.between;
      if (raw.trace) result.climb.trace = raw.trace;
      if (raw.turns) result.climb.turns.trace = raw.turns;
      if (raw.births) result.climb.births.circles = raw.births;
      if (raw.chase) result.climb.chase.moments = raw.chase;
      if (raw.flow) result.climb.flow.moments = raw.flow;
      if (raw.loom) result.climb.loom.track = raw.loom;
      if (raw.visits) result.visits.sections = raw.visits;
      if (raw.basins) {
        result.basins.sections = raw.basins;
        result.basins.marks = raw.marks;
      }
      if (raw.light) {
        result.light.sections = raw.light;
        result.light.marks = raw.marks;
      }
      if (raw.project) result.project = raw.project;
      if (raw.sections) {
        result.density.sections = raw.sections;
        result.density.envelope = raw.envelope;
      }
      self.postMessage(
        {
          id: data.id,
          result,
          timings: {
            prepare: prepared - start,
            bytes: raw.vertices.buffer.byteLength + raw.json.length,
          },
        },
        [raw.vertices.buffer],
      );
      return;
    }
    if (data.action === "fractalSolid") {
      const q = data.fractalSolid;
      if (!q) throw new Error("Enter relief settings.");
      // Numbers must be finite before JSON turns NaN or infinity into
      // null; Go checks every limit.
      const check = (v: unknown, path: string) => {
        if (typeof v === "number" && !Number.isFinite(v))
          throw fieldError(path, "Enter a finite number.");
        if (Array.isArray(v)) v.forEach((x, i) => check(x, `${path}.${i}`));
        else if (typeof v === "object" && v !== null)
          for (const [k, x] of Object.entries(v))
            check(x, path ? `${path}.${k}` : k);
      };
      check(q, "");
      const json = JSON.stringify(q);
      const start = performance.now();
      const raw = tangentGardenFractalSolid(json);
      const prepared = performance.now();
      if (typeof raw === "string") {
        const r = JSON.parse(raw);
        self.postMessage({ id: data.id, ...(r.error ? r : { result: r }) });
        return;
      }
      const result = JSON.parse(raw.json);
      result.vertices = raw.vertices;
      result.triangles = raw.triangles;
      result.package = raw.package;
      if (raw.fitting) result.fitting = raw.fitting;
      if (raw.project) result.project = raw.project;
      self.postMessage(
        {
          id: data.id,
          result,
          timings: {
            prepare: prepared - start,
            bytes: raw.vertices.buffer.byteLength + raw.json.length,
          },
        },
        [raw.vertices.buffer],
      );
      return;
    }
    if (data.action === "scalars") {
      self.postMessage({ id: data.id, values: scalar(data.expressions ?? []) });
      return;
    }
    if (data.action === "tesseract") {
      const q = data.tesseract;
      if (!q) throw new Error("Enter a 4D study definition.");
      // A quaternion Julia slice (engine4/quaternion) answers as a 4D
      // result whose quaternion part carries the slice's accounting and
      // its shell in the 3D notebook's implicit-surface form, the shell's
      // arrays as typed views; it draws no paths.
      if (q.object === "quaternion") {
        const j = q.quaternion;
        if (!j) throw fieldError("quaternion.c", "Choose a quaternion c.");
        // JSON would turn NaN or infinity into null, which Go reads as
        // zero; Go itself refuses values outside their ranges.
        const numbers: [string, unknown][] = [
          ...[0, 1, 2, 3].map((k): [string, unknown] => [
            `quaternion.c.${k}`,
            j.c?.[k],
          ]),
          ...[0, 1, 2, 3, 4, 5].map((k): [string, unknown] => [
            `angles.${k}`,
            q.angles?.[k],
          ]),
          ["slice", q.slice],
          ["quaternion.window", j.window],
          ["quaternion.level", j.level],
        ];
        for (const [path, v] of numbers)
          if (typeof v !== "number" || !Number.isFinite(v))
            throw fieldError(path, "Enter a finite number.");
        for (const key of ["cells", "cap", "sections"] as const)
          if (!Number.isInteger(j[key]))
            throw fieldError(`quaternion.${key}`, "Enter a whole number.");
        // Only the circle motion reads it, but every frame of that motion
        // must stay within |c| ≤ 4's reach of an edit.
        if (!(j.orbit >= 0 && j.orbit <= 1))
          throw fieldError("quaternion.orbit", "Use a radius from 0 to 1.");
        const start = performance.now();
        const reply = tangentGardenQuaternion(
          JSON.stringify({
            c: j.c,
            angles: q.angles,
            slice: q.slice,
            window: j.window,
            cells: j.cells,
            cap: j.cap,
            level: j.level,
            sections: j.sections,
            // The wait guard and the vertex search are the engine's, not
            // the study's (docs/mathematics.md, quaternion limits).
            budget: quaternionBudget,
            solve: 8,
            ...(j.passage === undefined ? {} : { passage: j.passage }),
          }),
        );
        if (typeof reply === "string") {
          const r = JSON.parse(reply);
          // The engine names its request's fields; the study's are the
          // quaternion's, apart from the shared angles and slice.
          if (r.field && !/^(angles|slice)/.test(r.field))
            r.field = `quaternion.${r.field}`;
          self.postMessage({ id: data.id, ...r });
          return;
        }
        // Lifted arrays are placed from the reply's root, which holds the
        // slice under quaternion, as the 4D result does.
        const parts = JSON.parse(reply.json);
        Object.assign(parts.quaternion.spatial.implicit, reply.implicit);
        const prepared = performance.now();
        self.postMessage(
          {
            id: data.id,
            result: {
              object: "quaternion",
              operation: "section",
              paths: [],
              faces: [],
              points: [],
              sections: [],
              clipped: 0,
              emittedPoints: 0,
              evaluations: parts.quaternion.slice.counts.attempts,
              radius: parts.quaternion.spatial.radius,
              quaternion: parts.quaternion,
            },
            lifted: reply.lifted,
            timings: {
              prepare: prepared - start,
              bytes: reply.lifted.floats.buffer.byteLength,
            },
          },
          [reply.lifted.floats.buffer],
        );
        return;
      }
      if (
        q.object !== "lift" &&
        q.object !== "bypass" &&
        (!Array.isArray(q.angles) || q.angles.length !== 6)
      )
        throw new Error("Enter six tesseract rotation angles.");
      const curved = q.object === "ball" || q.object === "tube";
      const lift = q.object === "lift" ? q.lift : undefined;
      const route = q.object === "bypass" ? q.bypass : undefined;
      const weave = q.object === "weave" ? q.weave : undefined;
      if (q.object === "weave" && !weave)
        throw new Error("Enter spherical weave parameters.");
      // A dual pair: the 24-cell, or the tesseract and its 16-cell.
      const pair =
        q.object === "cell24" || q.object === "cell16" ? q.object : undefined;
      const polytope = pair ? q[pair] : undefined;
      if (pair) {
        const cells = pair === "cell24" ? 24 : 8;
        if (!polytope)
          throw new Error(
            pair === "cell24"
              ? "Choose a cell of the 24-cell."
              : "Choose a cube of the tesseract.",
          );
        for (const [i, value] of q.angles.entries())
          if (!Number.isFinite(value))
            throw fieldError(
              `angles.${i}`,
              `${["xy", "xz", "yz", "xw", "yw", "zw"][i]} angle must be a finite constant.`,
            );
        // Go's integer decoding would refuse a fraction without naming it.
        if (!Number.isInteger(polytope.selected))
          throw fieldError(
            `${pair}.selected`,
            `Selected ${pair === "cell24" ? "cell" : "cube"} must be a whole number from 1 to ${cells}.`,
          );
      }
      // Base sphere and fibers draws one base path: no latitude count or
      // spread, and a whole-number selection.
      const pairedWeave = !!weave && q.mode === "paired";
      // The active base path's fields and fiber-count label, as in its
      // descriptor (tesseract/sphere-paths.ts); this classic worker imports
      // nothing.
      const path = pairedWeave ? (weave.path ?? "latitude") : undefined;
      // Neighborhood sampling reads its width and fiber count; the path's
      // own count is then its selectable points.
      const neighborhood = pairedWeave && weave.sampling === "neighborhood";
      // A carried marked point reads its starting phase.
      const transport = pairedWeave && !!weave.transport;
      const spherePath = path
        ? {
            usesAlpha: path === "latitude" || path === "flower",
            sweep: path === "latitude",
            fibersLabel: `${neighborhood ? "Points" : "Fibers"} on the ${{ latitude: "latitude", flower: "flower", "great-circle": "great circle", lissajous: "Lissajous curve", polygon: "polygon" }[path]}`,
          }
        : undefined;
      if (weave) {
        for (const [i, value] of q.angles.entries())
          if (!Number.isFinite(value))
            throw fieldError(
              `angles.${i}`,
              `${["xy", "xz", "yz", "xw", "yw", "zw"][i]} angle must be a finite constant.`,
            );
        // Only the active path's fields: the latitude's α and sweep
        // endpoints, the flower's α and amplitude, the great circle's tilt.
        const fields = [
          ...(!spherePath || spherePath.usesAlpha
            ? [
                ["weave.alpha", "Central latitude α", weave.alpha] as [
                  string,
                  string,
                  number,
                ],
              ]
            : []),
          // A single latitude ignores spread.
          ...(q.count === 1 || pairedWeave
            ? []
            : [
                ["weave.spread", "Latitude spread", weave.spread] as [
                  string,
                  string,
                  number,
                ],
              ]),
          ...(path === "flower"
            ? [
                [
                  "weave.amplitude",
                  "Flower amplitude A",
                  weave.amplitude ?? 0,
                ] as [string, string, number],
              ]
            : []),
          ...(path === "great-circle"
            ? [
                ["weave.tilt", "Tilt β", weave.tilt ?? 0] as [
                  string,
                  string,
                  number,
                ],
              ]
            : []),
          ...(!spherePath || spherePath.sweep
            ? [
                ["weave.alphaFrom", "Latitude start", weave.alphaFrom] as [
                  string,
                  string,
                  number,
                ],
                ["weave.alphaTo", "Latitude end", weave.alphaTo] as [
                  string,
                  string,
                  number,
                ],
              ]
            : []),
          ...(neighborhood && weave.width !== undefined
            ? [
                ["weave.width", "Neighborhood width", weave.width] as [
                  string,
                  string,
                  number,
                ],
              ]
            : []),
          ...(transport && weave.phase !== undefined
            ? [
                ["weave.phase", "Starting phase φ₀", weave.phase] as [
                  string,
                  string,
                  number,
                ],
              ]
            : []),
          ["clip", "Projection window radius", q.clip],
        ] as [string, string, number][];
        // A polygon's vertices, by field (Go checks their count and sides).
        if (path === "polygon")
          for (const [k, vertex] of (weave.vertices ?? []).entries())
            for (const c of ["u", "v"] as const)
              fields.push([
                `weave.vertices.${k}.${c}`,
                `Vertex ${k + 1} ${c}`,
                vertex[c],
              ]);
        for (const [field, label, value] of fields)
          if (!Number.isFinite(value))
            throw fieldError(field, `${label} must be a finite constant.`);
        for (const [field, label, value] of [
          ...(spherePath
            ? [
                ["curves", spherePath.fibersLabel, q.curves],
                ["weave.selected", "Selected fiber", weave.selected ?? 0],
              ]
            : [
                ["count", "Latitudes", q.count],
                [
                  "curves",
                  weave.family === "fibers"
                    ? "Fibers per latitude"
                    : "Curves per direction",
                  q.curves,
                ],
              ]),
          ["samples", "Arc samples", q.samples],
          ...(path === "flower"
            ? [["weave.petals", "Petals", weave.petals ?? 5]]
            : []),
          ...(path === "lissajous"
            ? [
                [
                  "weave.azimuthal",
                  "Azimuthal frequency m₁",
                  weave.azimuthal ?? 2,
                ],
                ["weave.polar", "Polar frequency m₂", weave.polar ?? 1],
              ]
            : []),
          ...(neighborhood && weave.nearby !== undefined
            ? [["weave.nearby", "Fibers in the neighborhood", weave.nearby]]
            : []),
        ] as [string, string, number][]) {
          if (!Number.isFinite(value))
            throw fieldError(field, `${label} must be a finite whole number.`);
          if (!Number.isInteger(value))
            throw fieldError(field, `${label} must be a whole number.`);
        }
      }
      const root = q.object === "root" ? q.root : undefined;
      if (q.object === "root" && !root)
        throw new Error("Enter root journey parameters.");
      if (root) {
        for (const [i, value] of q.angles.entries())
          if (!Number.isFinite(value))
            throw fieldError(
              `angles.${i}`,
              `${["xy", "xz", "yz", "xw", "yw", "zw"][i]} angle must be a finite constant.`,
            );
        for (const [field, label, value] of [
          ["root.radius", "Radius r", root.radius],
          ["root.offset", "Center offset", root.offset ?? 0],
          ["root.direction", "Center direction", root.direction ?? 0],
          ["root.from", "Trace start", root.from],
          ["root.to", "Trace end", root.to],
          ...(root.path === "ripple"
            ? [
                ["root.ripple", "Ripple a", root.ripple ?? 0.5],
                ["root.frequency", "Frequency m", root.frequency ?? 3],
              ]
            : []),
          ...(root.path === "fourier"
            ? (root.terms ?? []).flatMap((t, i) => [
                [
                  `root.terms.${i}.frequency`,
                  `Term ${i + 1}'s frequency`,
                  t.frequency,
                ],
                [`root.terms.${i}.radius`, `Term ${i + 1}'s radius`, t.radius],
                [`root.terms.${i}.phase`, `Term ${i + 1}'s phase`, t.phase],
              ])
            : []),
        ] as [string, string, number][])
          if (!Number.isFinite(value))
            throw fieldError(field, `${label} must be a finite constant.`);
        if (!Number.isFinite(q.samples))
          throw fieldError(
            "samples",
            "Path intervals must be a finite whole number.",
          );
        if (!Number.isInteger(q.samples))
          throw fieldError("samples", "Path intervals must be a whole number.");
      }
      if (q.object === "bypass" && !route)
        throw new Error("Enter shell bypass parameters.");
      if (route) {
        if (!Array.isArray(route.outside) || route.outside.length !== 3)
          throw new Error("Outside point requires three coordinates.");
        const fields: [string, string, number][] = [
          ...route.outside.map(
            (value, i) =>
              [
                `bypass.outside.${i}`,
                `Outside point ${["x", "y", "z"][i]}`,
                value,
              ] as [string, string, number],
          ),
          ["bypass.inner", "Inner radius a", route.inner],
          ["bypass.outer", "Outer radius b", route.outer],
          ["bypass.height", "Route height H", route.height],
          ["bypass.position", "Route position s", route.position],
          ["bypass.w1", "First comparison w", route.w1],
          ["bypass.w2", "Second comparison w", route.w2],
          ...(route.obstacle === "embedded"
            ? [
                [
                  "bypass.extent",
                  "Fourth-coordinate extent ε",
                  route.extent,
                ] as [string, string, number],
              ]
            : []),
        ];
        for (const [field, label, value] of fields)
          if (!Number.isFinite(value))
            throw fieldError(field, `${label} must be a finite constant.`);
        if (!Number.isFinite(q.samples))
          throw fieldError(
            "samples",
            "Shell samples must be a finite whole number.",
          );
        if (!Number.isInteger(q.samples))
          throw fieldError("samples", "Shell samples must be a whole number.");
      }
      if (q.object === "lift" && !lift)
        throw new Error("Enter localized lift parameters.");
      if (lift) {
        for (const [key, label] of [
          ["center", "Lift center"],
          ["from", "Drift start"],
          ["to", "Drift end"],
        ] as const) {
          if (!Array.isArray(lift[key]) || lift[key].length !== 3)
            throw new Error(`${label} requires three coordinates.`);
          for (const [i, value] of lift[key].entries())
            if (!Number.isFinite(value))
              throw fieldError(
                `lift.${key}.${i}`,
                `${label} ${["x", "y", "z"][i]} must be a finite constant.`,
              );
        }
        const fields: [keyof typeof lift, string, number][] = [
          ["support", "Lift support radius L", lift.support],
          ["height", "Lift height A", lift.height],
          ["radiusFrom", "Support start", lift.radiusFrom],
          ["radiusTo", "Support end", lift.radiusTo],
          ...(q.mode === "lifted"
            ? [
                ["angle", "Presentation xw angle", lift.angle] as [
                  keyof typeof lift,
                  string,
                  number,
                ],
              ]
            : []),
        ];
        for (const [key, label, value] of fields)
          if (!Number.isFinite(value))
            throw fieldError(
              `lift.${key}`,
              `${label} must be a finite constant.`,
            );
        if (!Number.isFinite(q.samples))
          throw fieldError(
            "samples",
            "Thread samples must be a finite whole number.",
          );
        if (!Number.isInteger(q.samples))
          throw fieldError("samples", "Thread samples must be a whole number.");
      }
      const counted: ("count" | "curves" | "samples" | "grid")[] = root
        ? ["samples"]
        : polytope
          ? q.mode === "section"
            ? ["count"]
            : []
          : pairedWeave
            ? ["curves", "samples"]
            : weave
              ? ["count", "curves", "samples"]
              : lift || route
                ? ["samples"]
                : curved
                  ? ["count", "curves", "samples"]
                  : q.mode === "section"
                    ? ["count"]
                    : q.mode === "stereo"
                      ? ["grid", "samples"]
                      : ["grid"];
      const counts = counted.map((key) => q[key]);
      const values = weave
        ? [q.clip]
        : curved
          ? [
              q.radius,
              ...(q.object === "tube" ? [q.tube] : []),
              q.slice,
              q.spread,
            ]
          : q.mode === "perspective"
            ? [q.distance]
            : q.mode === "section"
              ? [q.slice, q.spread]
              : q.mode === "stereo"
                ? [q.clip]
                : [];
      if (
        !lift &&
        !route &&
        !weave &&
        !root &&
        ![...q.angles, ...values, ...counts].every(Number.isFinite)
      )
        throw new Error(
          "Fill in every active tesseract parameter with a finite constant.",
        );
      const fraction = counted.find((key) => !Number.isInteger(q[key]));
      if (fraction)
        throw fieldError(
          fraction,
          "Section, face-line and sample counts must be whole numbers.",
        );
      // Inactive unfinished integer fields must not fail Go JSON decoding.
      const request = {
        object: q.object,
        ...(pair && polytope
          ? { [pair]: { selected: polytope.selected, view: polytope.view } }
          : {}),
        ...(weave
          ? {
              weave: {
                ...weave,
                // Inactive unfinished counts must not fail Go's integer
                // decoding or prevent returning to the ordinary loom.
                petals: path === "flower" ? weave.petals : undefined,
                azimuthal: path === "lissajous" ? weave.azimuthal : undefined,
                polar: path === "lissajous" ? weave.polar : undefined,
                vertices: path === "polygon" ? weave.vertices : undefined,
                sampling: neighborhood ? "neighborhood" : undefined,
                width: neighborhood ? weave.width : undefined,
                nearby: neighborhood ? weave.nearby : undefined,
                transport: transport || undefined,
                phase: transport ? weave.phase : undefined,
                spread: q.count === 1 || pairedWeave ? 0 : weave.spread,
              },
              // Inactive in the paired view, which draws one base path.
              count: pairedWeave ? 1 : q.count,
              curves: q.curves,
              samples: q.samples,
              clip: q.clip,
            }
          : {}),
        ...(root
          ? {
              root: {
                radius: root.radius,
                // Absent in older links: the origin circle.
                offset: root.offset ?? 0,
                direction: root.direction ?? 0,
                sheet: root.sheet,
                // Absent for the square root, as before higher roots, so
                // its requests are unchanged.
                ...(root.degree !== undefined && { degree: root.degree }),
                ...(root.branch !== undefined && { branch: root.branch }),
                from: root.from,
                to: root.to,
                trace: root.trace ?? 0,
                // A noncircular path: only its own fields,
                // so a circle's request is unchanged. A ripple's absent
                // fields take the values its controls show (the root
                // descriptor's fallbacks in tesseract/objects.ts).
                ...(root.path === "ripple" && {
                  path: root.path,
                  ripple: root.ripple ?? 0.5,
                  frequency: root.frequency ?? 3,
                }),
                ...(root.path === "fourier" && {
                  path: root.path,
                  terms: root.terms ?? [],
                }),
              },
              samples: q.samples,
            }
          : {}),
        ...(route
          ? {
              bypass: {
                ...route,
                extent: route.obstacle === "embedded" ? route.extent : 0,
              },
              samples: q.samples,
            }
          : {}),
        ...(lift
          ? {
              lift: { ...lift, angle: q.mode === "lifted" ? lift.angle : 0 },
              samples: q.samples,
            }
          : {}),
        ...(curved
          ? {
              radius: q.radius,
              tube: q.tube,
              curves: q.curves,
              samples: q.samples,
            }
          : {}),
        mode: q.mode,
        angles: lift || route ? [0, 0, 0, 0, 0, 0] : q.angles,
        // A dual pair's shadows have no face grid; its perspective sends
        // only the eye distance.
        ...(lift || route || weave || root
          ? {}
          : polytope && q.mode !== "section"
            ? q.mode === "perspective"
              ? { distance: q.distance }
              : {}
            : q.mode === "section"
              ? { count: q.count, slice: q.slice, spread: q.spread }
              : {
                  grid: q.grid,
                  ...(q.mode === "perspective"
                    ? { distance: q.distance }
                    : q.mode === "stereo"
                      ? { samples: q.samples, clip: q.clip }
                      : {}),
                }),
      };
      // The plan reads the request the drawing would.
      if (data.plan) {
        self.postMessage({
          id: data.id,
          ...JSON.parse(tangentGardenTesseractPlan(JSON.stringify(request))),
        });
        return;
      }
      const reply = tangentGardenTesseract(JSON.stringify(request));
      if (typeof reply !== "string") {
        // Transfer the lifted arrays' buffer rather than copying it.
        const { json, lifted } = reply;
        self.postMessage({ id: data.id, result: JSON.parse(json), lifted }, [
          lifted.floats.buffer,
        ]);
        return;
      }
      self.postMessage({ id: data.id, ...JSON.parse(reply) });
      return;
    }
    if (data.action === "spatial") {
      // JSON turns NaN into null, which Go would read as zero: refuse it here.
      const inversion = data.spatial?.construction === "inversion";
      const projection =
        data.spatial?.construction === "tangent-foot" ||
        data.spatial?.construction === "orthotomic" ||
        (inversion && data.spatial?.inversion.input !== "base");
      const involute = data.spatial?.construction === "involute",
        family = data.spatial?.involute.family,
        framed = data.spatial?.construction === "framed",
        frame = data.spatial?.frame,
        ruled = data.spatial?.construction === "ruled",
        canal = data.spatial?.construction === "canal";
      // A surface or ray study reads only its own fields; Go ignores the
      // curve's, and a ray study the surface's offset and normal reach.
      const mirror = data.spatial?.format === "rays",
        rays = data.spatial?.rays;
      const surface =
        data.spatial?.format === "surface" || mirror
          ? data.spatial!.surface
          : undefined;
      // An implicit surface reads only its own fields, and its section
      // normal and offsets only when it has sections.
      const level =
        data.spatial?.format === "implicit" ? data.spatial.implicit : undefined;
      if (level) {
        const { box, sections } = level;
        if (
          ![
            level.a,
            level.level,
            box.xMin,
            box.xMax,
            box.yMin,
            box.yMax,
            box.zMin,
            box.zMax,
            level.cells,
            sections.count,
            ...(sections.count > 0
              ? [
                  sections.normal.x,
                  sections.normal.y,
                  sections.normal.z,
                  sections.from,
                  sections.to,
                ]
              : []),
          ].every(Number.isFinite)
        )
          throw new Error(
            "Fill in each spatial parameter with a finite number.",
          );
        if (![level.cells, sections.count].every(Number.isInteger))
          throw new Error("Cell and plane counts must be whole numbers.");
        if (!Number.isInteger(level.refine))
          throw new Error("Refinement levels must be a whole number.");
      } else if (surface) {
        const { uSamples, vSamples, curves } = surface;
        if (
          ![
            surface.a,
            surface.b,
            surface.c,
            surface.uMin,
            surface.uMax,
            surface.vMin,
            surface.vMax,
            ...(mirror
              ? [
                  rays!.length,
                  ...(rays!.light === "point"
                    ? [rays!.source.x, rays!.source.y, rays!.source.z]
                    : [rays!.azimuth, rays!.elevation]),
                  ...(rays!.interaction === "refract"
                    ? [rays!.n1, rays!.n2]
                    : []),
                  ...(rays!.receiver.plane !== "none"
                    ? [
                        rays!.receiver.at,
                        rays!.receiver.c1,
                        rays!.receiver.c2,
                        rays!.receiver.size,
                        rays!.receiver.bins,
                        rays!.receiver.tilt ?? 0,
                      ]
                    : []),
                ]
              : [surface.offset, surface.reach]),
            uSamples,
            vSamples,
            curves,
          ].every(Number.isFinite)
        )
          throw new Error(
            "Fill in each spatial parameter with a finite number.",
          );
        if (
          ![
            uSamples,
            vSamples,
            curves,
            ...(mirror && rays!.receiver.plane !== "none"
              ? [rays!.receiver.bins]
              : []),
          ].every(Number.isInteger)
        )
          throw new Error(
            "Sample, curve and bin counts must be whole numbers.",
          );
      } else if (
        !data.spatial ||
        ![
          ...(involute
            ? [
                data.spatial.involute.anchor,
                ...(family!.enabled
                  ? [family!.from, family!.to, family!.count]
                  : [data.spatial.involute.offset]),
              ]
            : ruled
              ? [data.spatial.ruled.rate, data.spatial.ruled.shift]
              : canal
                ? [
                    data.spatial.canal.radius,
                    data.spatial.canal.meridians,
                    frame!.angle,
                    frame!.twist,
                    frame!.reference.x,
                    frame!.reference.y,
                    frame!.reference.z,
                  ]
                : framed
                  ? [
                      frame!.angle,
                      frame!.twist,
                      frame!.offset,
                      frame!.width,
                      frame!.strands,
                      // A Frenet frame never reads N₀.
                      ...(frame!.kind === "rotation-minimizing"
                        ? [
                            frame!.reference.x,
                            frame!.reference.y,
                            frame!.reference.z,
                          ]
                        : []),
                    ]
                  : projection || inversion
                    ? [
                        ...(inversion
                          ? [
                              data.spatial.inversion.center.x,
                              data.spatial.inversion.center.y,
                              data.spatial.inversion.center.z,
                              data.spatial.inversion.radius,
                            ]
                          : []),
                        ...(projection
                          ? [
                              data.spatial.pole.x,
                              data.spatial.pole.y,
                              data.spatial.pole.z,
                            ]
                          : []),
                      ]
                    : data.spatial.construction === "none"
                      ? []
                      : [data.spatial.length]),
          data.spatial.samples,
          data.spatial.lines,
          ...(data.spatial.format === "parametric"
            ? [
                data.spatial.curve.min,
                data.spatial.curve.max,
                data.spatial.curve.a,
              ]
            : data.spatial.format === "field"
              ? [
                  data.spatial.field.min,
                  data.spatial.field.max,
                  data.spatial.field.a,
                  data.spatial.field.escape,
                  ...data.spatial.field.seeds.flatMap((v) => [v.x, v.y, v.z]),
                ]
              : data.spatial.format === "pursuit"
                ? [
                    data.spatial.pursuit.min,
                    data.spatial.pursuit.max,
                    data.spatial.pursuit.capture,
                    ...data.spatial.pursuit.pursuers.flatMap((p) => [
                      p.x,
                      p.y,
                      p.z,
                      p.speed,
                    ]),
                  ]
                : data.spatial.format === "harmonic"
                  ? [
                      data.spatial.harmonic.min,
                      data.spatial.harmonic.max,
                      ...[
                        data.spatial.harmonic.center,
                        ...data.spatial.harmonic.terms.flatMap((t) => [
                          t.cosine,
                          t.sine,
                        ]),
                      ].flatMap((v) => [v.x, v.y, v.z]),
                      ...data.spatial.harmonic.terms.map((t) => t.frequency),
                    ]
                  : [
                      data.spatial.radius,
                      data.spatial.tube,
                      data.spatial.p,
                      data.spatial.q,
                    ]),
        ].every(Number.isFinite)
      )
        throw new Error("Fill in each spatial parameter with a finite number.");
      else if (!Number.isInteger(data.spatial.samples))
        throw fieldError(
          "samples",
          "Sample and line counts must be whole numbers.",
        );
      else if (!Number.isInteger(data.spatial.lines))
        throw fieldError(
          "lines",
          "Sample and line counts must be whole numbers.",
        );
      else if (involute && family!.enabled && !Number.isInteger(family!.count))
        throw fieldError(
          "involute.family.count",
          "The number of involutes must be a whole number.",
        );
      else if (framed && !Number.isInteger(frame!.strands))
        throw fieldError(
          "frame.strands",
          "The number of offset strands must be a whole number.",
        );
      else if (canal && !Number.isInteger(data.spatial.canal.meridians))
        throw fieldError(
          "canal.meridians",
          "The number of meridians must be a whole number.",
        );
      else if (data.spatial.shadow && !Number.isFinite(data.spatial.shadow.at))
        throw fieldError(
          "shadow.at",
          "Fill in where the shadow's plane stands with a finite number.",
        );
      const request = JSON.stringify({
        ...data.spatial,
        ...(data.diagnostics && { diagnostics: true }),
        ...(data.surfaceDiagnostics && { surfaceDiagnostics: true }),
        ...(data.lightDiagnostics && { lightDiagnostics: true }),
        ...(data.offsetDiagnostics && { offsetDiagnostics: true }),
        ...(data.focalDiagnostics && {
          focalDiagnostics: data.focalDiagnostics,
        }),
        ...(data.probe && { probe: data.probe }),
        ...(data.surfaceProbe && { surfaceProbe: data.surfaceProbe }),
        ...(data.spatialView && { view: data.spatialView }),
        ...(data.spatialViews && { views: data.spatialViews }),
      });
      if (data.probeOnly) {
        const reply = JSON.parse(tangentGardenSpatialProbe(request));
        self.postMessage({ id: data.id, ...reply });
        return;
      }
      const reply = tangentGardenSpatial(request);
      if (typeof reply !== "string") {
        // Transfer the meshes' buffer, which also holds the lifted arrays,
        // rather than copying it.
        const { json, mesh, implicit, lifted } = reply;
        const result = JSON.parse(json);
        result.mesh = mesh;
        if (implicit) Object.assign(result.implicit, implicit);
        self.postMessage({ id: data.id, result, lifted }, [
          mesh.vertices.buffer,
        ]);
        return;
      }
      const result = JSON.parse(reply);
      self.postMessage({
        id: data.id,
        ...("error" in result ? result : { result }),
      });
      return;
    }
    if (data.action === "work") {
      // Several 2D studies' work estimates (engine.Work), each prepared as
      // compute would send it.
      const reply = JSON.parse(
        tangentGardenWork(
          JSON.stringify(
            (data.configs ?? []).map((c) => preparedConfig(c, data.bounds)),
          ),
        ),
      );
      self.postMessage({ id: data.id, ...reply });
      return;
    }
    const config = preparedConfig(data.config, data.bounds);
    const request = JSON.stringify({
      ...config,
      ...(data.diagnostics && { diagnostics: true }),
      ...(data.probe && { probe: data.probe }),
      ...(data.view && { view: data.view }),
      ...(data.topology && { topology: true }),
    });
    if (data.track) {
      const start = performance.now();
      postLifted(data.id, tangentGardenTrack(request), start);
      return;
    }
    if (data.probeOnly) {
      const reply = JSON.parse(tangentGardenProbe(request));
      self.postMessage({ id: data.id, ...reply });
      return;
    }
    // A result's large arrays arrive lifted, beside its JSON; a refusal,
    // or an engine from before lifting, is JSON alone.
    const raw = tangentGardenCompute(request);
    const lifted = typeof raw === "string" ? undefined : raw.lifted;
    const result: import("./types").Result | { error: string } = JSON.parse(
      typeof raw === "string" ? raw : raw.json,
    );
    if (!("error" in result) && result.sourcePosition)
      config.source.position = result.sourcePosition;
    self.postMessage(
      {
        id: data.id,
        ...("error" in result ? result : { result, config, lifted }),
      },
      lifted ? [lifted.floats.buffer] : [],
    );
  } catch (error) {
    self.postMessage({
      id: data.id,
      error: error instanceof Error ? error.message : String(error),
      // The field a validation error names, as the engine's own do.
      ...(error instanceof Error && "field" in error && { field: error.field }),
    });
  }
};

// An error about one field of a study, named by its configuration path.
// A garden request's known fields, checked: JSON would turn NaN or
// infinity into null, which Go reads as zero.
function gardenSettings(q: import("./garden/model").GardenRequest) {
  if (typeof q.minRadius !== "number" || !Number.isFinite(q.minRadius))
    throw fieldError("minRadius", "Enter a finite number.");
  for (const path of ["depth", "maxCircles"] as const)
    if (!Number.isInteger(q[path]))
      throw fieldError(path, "Enter a whole number.");
  if (q.window)
    for (const k of ["xMin", "xMax", "yMin", "yMax"] as const)
      if (!Number.isFinite(q.window[k]))
        throw fieldError(`window.${k}`, "Enter a finite number.");
  if (q.keep) {
    for (const k of ["curvature", "x", "y"] as const)
      if (!Number.isSafeInteger(q.keep[k]))
        throw fieldError(`keep.${k}`, "Enter a whole number.");
    if (q.keep.root && !q.keep.root.every(Number.isSafeInteger))
      throw fieldError("keep.root", "Enter whole numbers.");
  }
  // The split diameter's member, a fraction of whole numbers.
  if (
    q.split !== undefined &&
    !(
      Array.isArray(q.split) &&
      q.split.length === 2 &&
      q.split.every(Number.isSafeInteger)
    )
  )
    throw fieldError("split", "Enter a finite number.");
  if (q.inversion)
    for (const k of ["x", "y", "radius"] as const)
      if (!Number.isFinite(q.inversion[k]))
        throw fieldError(`inversion.${k}`, "Enter a finite number.");
  if (q.glide)
    for (const k of ["x", "y"] as const)
      if (!Number.isFinite(q.glide[k]))
        throw fieldError(`glide.${k}`, "Enter a finite number.");
  return {
    seed: q.seed,
    depth: q.depth,
    minRadius: q.minRadius,
    maxCircles: q.maxCircles,
    ...(q.split && { split: [q.split[0], q.split[1]] }),
    ...(q.window && {
      window: {
        xMin: q.window.xMin,
        xMax: q.window.xMax,
        yMin: q.window.yMin,
        yMax: q.window.yMax,
      },
    }),
    ...(q.keep && {
      keep: {
        curvature: q.keep.curvature,
        x: q.keep.x,
        y: q.keep.y,
        // Another seed's √3 coefficients (web/garden/seeds.ts).
        ...(q.keep.root && { root: [...q.keep.root] }),
      },
    }),
    ...(q.inversion && {
      inversion: {
        x: q.inversion.x,
        y: q.inversion.y,
        radius: q.inversion.radius,
      },
    }),
    ...(q.glide && { glide: { x: q.glide.x, y: q.glide.y } }),
  };
}

// A lace request's known fields, checked before JSON could turn NaN or
// infinity into null, which Go reads as zero.
function laceSettings(q: import("./lace/model").LaceRequest) {
  if (typeof q.starPoint !== "number" || !Number.isFinite(q.starPoint))
    throw fieldError("starPoint", "Enter a finite number.");
  for (const path of ["depth", "maxTiles"] as const)
    if (!Number.isInteger(q[path]))
      throw fieldError(path, "Enter a whole number.");
  const out: import("./lace/model").LaceRequest = {
    tiling: q.tiling,
    depth: q.depth,
    maxTiles: q.maxTiles,
    starPoint: q.starPoint,
  };
  // Another motif than the star, with its size.
  if (q.motif !== undefined) {
    if (typeof q.size !== "number" || !Number.isFinite(q.size))
      throw fieldError("size", "Enter a finite number.");
    out.motif = q.motif;
    out.size = q.size;
  }
  // The loop's terms, checked before JSON can turn NaN or infinity into
  // null; Go checks their limits.
  if (q.loop !== undefined) {
    if (!Array.isArray(q.loop) || q.loop.length > 16)
      throw fieldError("loop", "A loop has 1–16 terms.");
    out.loop = q.loop.map((t, k) => {
      for (const f of ["frequency", "radius", "phase"] as const)
        if (typeof t?.[f] !== "number" || !Number.isFinite(t[f]))
          throw fieldError(`loop.${k}.${f}`, "Enter a finite number.");
      return { frequency: t.frequency, radius: t.radius, phase: t.phase };
    });
  }
  if (q.isometry) {
    const { offset, direction, rotation } = q.isometry;
    for (const [k, v] of Object.entries({ offset, direction, rotation }))
      if (typeof v !== "number" || !Number.isFinite(v))
        throw fieldError(`isometry.${k}`, "Enter a finite number.");
    out.isometry = { offset, direction, rotation };
  }
  // Detail for a view: its window and the least drawn radius.
  if (q.window) {
    const { xMin, xMax, yMin, yMax } = q.window;
    for (const [k, v] of Object.entries({ xMin, xMax, yMin, yMax }))
      if (typeof v !== "number" || !Number.isFinite(v))
        throw fieldError(`window.${k}`, "Enter a finite number.");
    if (typeof q.minRadius !== "number" || !Number.isFinite(q.minRadius))
      throw fieldError("minRadius", "Enter a finite number.");
    out.window = { xMin, xMax, yMin, yMax };
    out.minRadius = q.minRadius;
  }
  return out;
}

// A quaternion slice's attempts in all, a guard on the wait for an
// untrusted link (engine4/quaternion MaxBudget).
const quaternionBudget = 1_000_000_000;
function fieldError(field: string, message: string) {
  return Object.assign(new Error(message), { field });
}

// Posts a lifted reply, the JSON with its arrays in one transferred float64
// buffer, or a refusal, with the preparation time and size.
const allFinite = (v: unknown): boolean =>
  typeof v === "number"
    ? Number.isFinite(v)
    : Array.isArray(v)
      ? v.every(allFinite)
      : v && typeof v === "object"
        ? Object.values(v).every(allFinite)
        : true;

// An iteration-field reply (engine/escape, engine/newton): a step's
// per-sample fields as typed views beside its JSON, or a lifted orbit or
// refusal as postLifted sends it.
function postFields(
  id: number,
  raw:
    | string
    | {
        json: string;
        lifted: import("./lifted").Lifted;
        fields?: Record<string, Int32Array | Float64Array>;
      },
  start: number,
) {
  if (typeof raw === "string" || !raw.fields) {
    postLifted(id, raw, start);
    return;
  }
  const prepared = performance.now();
  self.postMessage(
    {
      id,
      result: JSON.parse(raw.json),
      lifted: raw.lifted,
      fields: raw.fields,
      timings: {
        prepare: prepared - start,
        bytes: raw.lifted.floats.buffer.byteLength,
      },
    },
    [raw.lifted.floats.buffer],
  );
}

function postLifted(
  id: number,
  raw: string | { json: string; lifted: import("./lifted").Lifted },
  start: number,
) {
  const prepared = performance.now();
  if (typeof raw === "string") {
    const r = JSON.parse(raw);
    self.postMessage({ id, ...(r.error ? r : { result: r }) });
    return;
  }
  const { json, lifted } = raw;
  const bytes =
    new TextEncoder().encode(json).length + lifted.floats.byteLength;
  self.postMessage(
    {
      id,
      result: JSON.parse(json),
      lifted,
      timings: { prepare: prepared - start, bytes },
    },
    [lifted.floats.buffer],
  );
}
