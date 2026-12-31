import { restore } from "./lifted";
import { conformKept, isLong, type FollowProgress } from "./threebody/long";
import { expandPolytope } from "./tesseract/polytope";
import type {
  RefinementView,
  SpatialConfig,
  SpatialProbePoint,
  SpatialResult,
  SurfaceDiagnostics,
  SurfaceQuery,
} from "./spatial/types";
import type {
  Bounds,
  Config,
  ConstructionTrack,
  Frame,
  ProbePoint,
  ProbeQuery,
  ViewRect,
} from "./types";

// What a spatial study asks Go for beside the study itself.
export type SpatialOptions = {
  diagnostics?: boolean;
  surfaceDiagnostics?: boolean;
  lightDiagnostics?: boolean;
  offsetDiagnostics?: boolean;
  // A surface patch's focal sheet, 1 or 2, in place of the patch.
  focalDiagnostics?: 1 | 2;
  // The curve probe at one parameter (see engine3.ProbePoint).
  probe?: ProbeQuery;
  // The surface probe at one point of a patch (see engine3.SurfaceQuery).
  surfaceProbe?: SurfaceQuery;
  // What the drawing shows, which refined curves are refined to (see
  // engine3.View), or, in its place, the frames of a piece of a camera
  // flight (engine3.Request.Views).
  view?: RefinementView;
  views?: RefinementView[];
  // How long to wait for the reply, in ms, in place of 30 s.
  limit?: number;
};
// Studies' estimated work, and the limits their sum must keep within: an
// atlas's max (engine.MaxWork) and an engraving's family
// (engine.MaxFamilyWork).
export type WorkEstimate = { work: number[]; max: number; family: number };

// One worker per app, plus temporary ones during parameter-animation export
// and 3D parameter playback.
// Callers own cancellation; stale responses settle their
// promises but never replace a newer study or animation session.
export class EngineClient {
  private worker = new Worker(new URL("./engine.worker.ts", import.meta.url));
  private next = 0;
  private closed = false;
  // Whether compute classifies an implicit curve's level set unless told
  // otherwise: set while a planar story applies, so playback's frames are
  // read as the study is (planar-story.ts).
  levelTopology = false;
  private pending = new Map<
    number,
    {
      resolve: (value: any) => void;
      reject: (reason: Error) => void;
      timer?: ReturnType<typeof setTimeout>;
      progress?: (p: any) => void;
    }
  >();
  constructor() {
    this.worker.onmessage = ({ data }) => {
      const task = this.pending.get(data.id);
      if (!task) return;
      if (data.progress) {
        task.progress?.(data.progress);
        return;
      }
      clearTimeout(task.timer);
      this.pending.delete(data.id);
      if (data.error)
        task.reject(
          new EngineError(
            data.error,
            data.field,
            data.sources,
            data.least,
            data.history,
            data.fieldBreaks,
          ),
        );
      else {
        // A planar, spatial or 4D result's large arrays arrive beside it.
        restore(data.result, data.lifted);
        task.resolve(data);
      }
    };
    this.worker.onerror = () =>
      this.dispose(
        new Error(
          "The numerical engine could not start. Try reloading the page.",
        ),
      );
  }
  // A calculation that has not answered within `limit` ms is reported as
  // timed out. A printable solid passes null: its work is bounded by the
  // engine's ceilings (physical.DefaultLimits, DefaultPathLimits), its job
  // has a client of its own, and Cancel disposes it, so a slow device is
  // left to finish an admitted solid (#613). So does a long three-body
  // history, which reports its progress on the way.
  private request(
    message: object,
    limit: number | null = 30000,
    progress?: (p: any) => void,
  ): Promise<any> {
    if (this.closed)
      return Promise.reject(new Error("Numerical engine is closed."));
    return new Promise((resolve, reject) => {
      const id = ++this.next;
      const timer =
        limit === null
          ? undefined
          : setTimeout(() => {
              this.pending.delete(id);
              reject(
                new Error(
                  "Calculation timed out. Reduce the resolution or simplify the expression.",
                ),
              );
            }, limit);
      this.pending.set(id, { resolve, reject, timer, progress });
      this.worker.postMessage({
        id,
        ...message,
        base: new URL(import.meta.env.BASE_URL, location.href).href,
      });
    });
  }
  // A 2D study, with the base curve's diagnostics for the probe when asked
  // (see engine.Diagnostics), the probe at one parameter (see
  // engine.ProbePoint), and its refined curves refined to a view (see
  // engine.View). An implicit curve's level set is classified (see
  // engine.LevelTopology) when asked, or while levelTopology is set.
  async compute(
    config: Config,
    bounds?: Bounds,
    options: {
      diagnostics?: boolean;
      probe?: ProbeQuery;
      view?: ViewRect;
      topology?: boolean;
      // How long to wait for the reply, in ms, in place of 30 s.
      limit?: number;
    } = {},
  ): Promise<Frame> {
    const topology =
      (options.topology ?? this.levelTopology) &&
      config.curve.format === "implicit";
    const { result, config: resolved } = await this.request(
      {
        action: "compute",
        config,
        bounds,
        ...(options.diagnostics ? { diagnostics: true } : {}),
        ...(options.probe ? { probe: options.probe } : {}),
        ...(options.view ? { view: options.view } : {}),
        ...(topology ? { topology: true } : {}),
      },
      options.limit,
    );
    return { result, config: resolved };
  }
  // A planar study's moving constructions at every sample (engine.Track),
  // asked for apart from the study, which it leaves as it was.
  async track(config: Config): Promise<ConstructionTrack> {
    return (await this.request({ action: "compute", config, track: true }))
      .result;
  }
  async loom(
    q: import("./loom/model").LoomRequest,
    pointOnly = false,
  ): Promise<
    | import("./loom/model").LoomResult
    | { marker: import("./loom/model").LoomMarker }
  > {
    return (await this.request({ action: "loom", loom: q, pointOnly })).result;
  }
  // The Apollonian garden's finite packing (see engine.GardenResult).
  async garden(
    q: import("./garden/model").GardenRequest,
  ): Promise<import("./garden/model").GardenResult> {
    return (await this.request({ action: "garden", garden: q })).result;
  }
  // A frozen inverted packing at one time of its glide: its image
  // coordinates alone (engine.GardenFrame). The worker keeps one packing,
  // the latest frame's.
  async gardenFrame(
    f: import("./garden/model").GardenFrameRequest,
  ): Promise<import("./garden/model").GardenFrame> {
    return (await this.request({ action: "gardenFrame", gardenFrame: f }))
      .result;
  }
  // A finite patch of the {7,3} hyperbolic tiling (see engine.LaceResult).
  async lace(
    q: import("./lace/model").LaceRequest,
  ): Promise<import("./lace/model").LaceResult> {
    return (await this.request({ action: "lace", lace: q })).result;
  }
  // The frozen patch moved to one time of a motion: its geometry alone.
  // The worker keeps one patch to move, the latest frame's.
  async laceFrame(
    f: import("./lace/model").LaceFrameRequest,
  ): Promise<import("./lace/model").LaceFrame> {
    return (await this.request({ action: "laceFrame", laceFrame: f })).result;
  }
  // A plaque prepared from a lace study (physical.BuildLaceSolid), with
  // the solid's arrays and 3MF package, and the worker's preparation time
  // and bytes moved. Each job runs on a client of its own: disposing it
  // cancels the job, and no time limit cuts it short.
  async laceSolid(q: import("./lace/physical").LaceSolidRequest): Promise<{
    result: import("./lace/physical").LaceSolid;
    timings?: { prepare: number; bytes: number };
  }> {
    const reply = await this.request(
      { action: "laceSolid", laceSolid: q },
      null,
    );
    return { result: reply.result, timings: reply.timings };
  }
  // A relief prepared from planar linework (physical.BuildPlanarSolid):
  // a 2D study, an engraving's members or a garden, with the solid's
  // arrays and 3MF package. Each job runs on a client of its own:
  // disposing it cancels the job, and no time limit cuts it short.
  // stage hears what a relief that takes a while is about to do.
  async planarSolid(
    q: import("./relief/model").PlanarSolidMessage,
    stage?: (s: import("./relief/history").HistoryStage) => void,
  ): Promise<{
    result: import("./relief/model").PlanarSolid;
    timings?: { prepare: number; bytes: number };
  }> {
    const reply = await this.request(
      { action: "planarSolid", planarSolid: q },
      null,
      stage,
    );
    return { result: reply.result, timings: reply.timings };
  }
  // A finite fractal relief (physical.BuildFractalSolid):
  // a recursive generation's outlines or a field's named level sets
  // through the planar relief, on a client of its own per job.
  async fractalSolid(q: import("./relief/model").FractalSolidMessage): Promise<{
    result: import("./relief/model").FractalSolid;
    timings?: { prepare: number; bytes: number };
  }> {
    const reply = await this.request(
      { action: "fractalSolid", fractalSolid: q },
      null,
    );
    return { result: reply.result, timings: reply.timings };
  }
  // A printable path prepared by physical.BuildPathSolid, with its arrays
  // and 3MF package. Each job runs on a client of its own: disposing it
  // cancels the job, and no time limit cuts it short.
  // Asked a question about a flight, it answers that instead and builds
  // nothing (web/paths/flight.ts).
  pathSolid(q: import("./paths/model").PathSolidRequest): Promise<{
    result: import("./paths/model").PathSolid;
    timings?: { prepare: number; bytes: number };
  }>;
  pathSolid<Q extends import("./paths/flight").FlightQuestion>(
    q: import("./paths/model").PathSolidRequest,
    ask: Q,
  ): Promise<{ result: import("./paths/flight").FlightAnswers[Q] }>;
  async pathSolid(
    q: import("./paths/model").PathSolidRequest,
    ask?: import("./paths/flight").FlightQuestion,
  ): Promise<{ result: any; timings?: { prepare: number; bytes: number } }> {
    const reply = await this.request(
      { action: "pathSolid", pathSolid: q, ...(ask && { ask }) },
      null,
    );
    return { result: reply.result, timings: reply.timings };
  }
  // A detail cut from a prepared solid (physical.CutDetail): the region,
  // the source's pieces and the solid's own arrays, copied to the worker
  // (the workshop keeps drawing them). Each job runs on a client of its
  // own: disposing it cancels the job.
  async detail(q: import("./detail/model").DetailMessage): Promise<{
    result: import("./detail/model").Detail;
    timings?: { prepare: number; bytes: number };
  }> {
    const reply = await this.request({ action: "detail", detail: q }, null);
    return { result: reply.result, timings: reply.timings };
  }
  // A printable surface or level set prepared by
  // physical.BuildSurfaceSolid, with its arrays and 3MF package, on a
  // client of its own per job.
  async surfaceSolid(
    q: import("./surfaces/model").SurfaceSolidRequest,
  ): Promise<{
    result: import("./surfaces/model").SurfaceSolid;
    timings?: { prepare: number; bytes: number };
  }> {
    const reply = await this.request(
      { action: "surfaceSolid", surfaceSolid: q },
      null,
    );
    return { result: reply.result, timings: reply.timings };
  }
  // A 4D dual pair's true section printed as a solid
  // (physical.BuildSectionSolid), on a client of its own per job.
  async sectionSolid(
    q: import("./sections/model").SectionSolidRequest,
  ): Promise<{
    result: import("./sections/model").SectionSolid;
    timings?: { prepare: number; bytes: number };
  }> {
    const reply = await this.request(
      { action: "sectionSolid", sectionSolid: q },
      null,
    );
    return { result: reply.result, timings: reply.timings };
  }
  // A finite recursive generation printed as a solid
  // (physical.BuildRecursiveSolid), on a client of its own per job.
  async recursiveSolid(
    q: import("./recursive-solid/model").RecursiveSolidRequest,
  ): Promise<{
    result: import("./recursive-solid/model").RecursiveSolid;
    timings?: { prepare: number; bytes: number };
  }> {
    const reply = await this.request(
      { action: "recursiveSolid", recursiveSolid: q },
      null,
    );
    return { result: reply.result, timings: reply.timings };
  }
  // The oloid's print (physical.BuildOloidSolid), on a client of its own per
  // job: a fine one has no time limit, and disposing the client stops it.
  async oloidSolid(q: import("./oloid/physical").OloidSolidRequest): Promise<{
    result: import("./oloid/physical").OloidSolid;
    timings?: { prepare: number; bytes: number };
  }> {
    const reply = await this.request(
      { action: "oloidSolid", oloidSolid: q },
      null,
    );
    return { result: reply.result, timings: reply.timings };
  }
  // The zoetrope's print (physical.BuildZoetropeSolid), on a client of its
  // own per job: disposing it stops the work.
  async zoetropeSolid(
    q: import("./zoetrope/physical").ZoetropeSolidRequest,
  ): Promise<{
    result: import("./zoetrope/physical").ZoetropeSolid;
    timings?: { prepare: number; bytes: number };
  }> {
    const reply = await this.request(
      { action: "zoetropeSolid", zoetropeSolid: q },
      null,
    );
    return { result: reply.result, timings: reply.timings };
  }
  // A finite recursive solid's boundary for its study's drawing
  // (engine3/recursive), its arrays as typed views.
  async recursiveSurface(
    q: import("./recursive-solid/model").MengerRequest,
  ): Promise<import("./recursive-solid/model").MengerSurface> {
    const reply = await this.request({
      action: "recursiveSurface",
      recursiveSurface: q,
    });
    return { ...reply.result, ...reply.fields };
  }
  // The rolling oloid (package oloid): a roll, sampled, with its body, or
  // the roll at listed instants; the arrays are typed views. A long roll
  // has no time limit: disposing this client stops it.
  async oloidRoll(
    q: import("./oloid/model").RollRequest,
  ): Promise<import("./oloid/model").RollReply> {
    const reply = await this.request(
      { action: "oloidRoll", oloidRoll: q },
      null,
    );
    return {
      ...reply.result,
      ...reply.fields,
      prepare: reply.timings.prepare,
    };
  }
  async oloidFrames(
    q: import("./oloid/model").FramesRequest,
  ): Promise<import("./oloid/model").FramesReply> {
    const reply = await this.request({ action: "oloidFrames", oloidFrames: q });
    return {
      ...reply.result,
      ...reply.fields,
      prepare: reply.timings.prepare,
    };
  }
  // A curve-shortening film's summary and its loops at some physical times
  // (engine/shorten.Reply), with the worker's preparation time. The worker
  // retains the latest film, so later times only sample it.
  async shorten(q: import("./shorten/model").ShortenRequest): Promise<{
    result: import("./shorten/model").ShortenReply;
    prepare: number;
  }> {
    const reply = await this.request({ action: "shorten", shorten: q });
    return { result: reply.result, prepare: reply.timings?.prepare ?? NaN };
  }
  // A three-body request: a long history's reports its progress and has no
  // time limit, since it can be watched and disposing this client stops it.
  private threeBodyRequest(
    message: object,
    q: { duration: number },
    progress?: (p: FollowProgress) => void,
  ) {
    return isLong(q)
      ? this.request({ ...message, follow: true }, null, progress)
      : this.request(message);
  }
  // A three-body history sampled once at its physical times, or a long
  // one's kept steps (engine/threebody.Prepared), with the worker's
  // preparation time and the reply's size, and the reference corpus.
  async threeBody(
    q: import("./threebody/model").ThreeBodyRequest,
    progress?: (p: FollowProgress) => void,
  ): Promise<{
    result: import("./threebody/model").ThreeBodyPrepared;
    prepare: number;
    bytes: number;
  }> {
    const reply = await this.threeBodyRequest(
      { action: "threeBody", threeBody: q },
      q,
      progress,
    );
    return {
      result: conformKept(reply.result),
      prepare: reply.timings?.prepare ?? NaN,
      bytes: reply.timings?.bytes ?? NaN,
    };
  }
  // A history and its twin prepared together and compared
  // (engine/threebody.Pair), in one preparation.
  async threeBodyPair(
    q: import("./threebody/model").ThreeBodyRequest,
    twin: import("./threebody/model").ThreeBodyTwin,
    progress?: (p: FollowProgress) => void,
  ): Promise<{
    result: import("./threebody/model").ThreeBodyPair;
    prepare: number;
    bytes: number;
  }> {
    const reply = await this.threeBodyRequest(
      { action: "threeBody", threeBody: q, twin },
      q,
      progress,
    );
    conformKept(reply.result.reference);
    conformKept(reply.result.twin);
    return {
      result: reply.result,
      prepare: reply.timings?.prepare ?? NaN,
      bytes: reply.timings?.bytes ?? NaN,
    };
  }
  // A spatial history (engine/threebody.SpatialPrepared), sampled once or
  // followed like a planar one.
  async threeBodySpatial(
    q: import("./threebody/spatial").SpatialRequest,
    progress?: (p: FollowProgress) => void,
  ): Promise<{
    result: import("./threebody/spatial").SpatialPrepared;
    prepare: number;
    bytes: number;
  }> {
    const reply = await this.threeBodyRequest(
      { action: "threeBodySpatial", spatialThreeBody: q },
      q,
      progress,
    );
    return {
      result: conformKept(reply.result),
      prepare: reply.timings?.prepare ?? NaN,
      bytes: reply.timings?.bytes ?? NaN,
    };
  }
  // A history's bodies as polylines over a plan's interval
  // (engine/threebody.HistoryPaths), for Make physical. It runs on the
  // workshop's job client, with no time limit; disposing that client
  // cancels it.
  async threeBodyPaths(
    q: import("./threebody/print").HistoryPathsRequest,
  ): Promise<{
    result: import("./threebody/print").HistoryPaths;
    prepare: number;
  }> {
    const reply = await this.request(
      { action: "threeBodyPaths", threeBodyPaths: q },
      null,
    );
    return { result: reply.result, prepare: reply.timings?.prepare ?? NaN };
  }
  // A three-body history's drum (zoetrope.Plan), or why it has none.
  async zoetrope(
    q: import("./zoetrope/model").ZoetropeRequest,
  ): Promise<import("./zoetrope/model").ZoetropeReport> {
    return (await this.request({ action: "zoetrope", zoetrope: q })).result;
  }
  async threeBodySpatialCorpus(): Promise<
    import("./threebody/spatial").SpatialCase[]
  > {
    return (await this.request({ action: "threeBodySpatialCorpus" })).result
      .cases;
  }
  // One step of an escape-time view (engine/escape.Step),
  // its per-sample fields as typed arrays, with the worker's time.
  async escapeStep(q: import("./escape/model").StepRequest): Promise<{
    step: import("./escape/model").Step;
    prepare: number;
    bytes: number;
  }> {
    const reply = await this.request({ action: "escape", escape: { step: q } });
    return {
      step: { ...reply.result, fields: reply.fields },
      prepare: reply.timings?.prepare ?? NaN,
      bytes: reply.timings?.bytes ?? NaN,
    };
  }
  // One sample's orbit through the field evaluator (engine/escape.Orbit).
  async escapeOrbit(
    q: import("./escape/model").OrbitRequest,
  ): Promise<import("./escape/model").Orbit> {
    return (await this.request({ action: "escape", escape: { orbit: q } }))
      .result;
  }
  // One step of a Newton-basin view (engine/newton.Step), its per-sample
  // fields as typed arrays, with the worker's time.
  async newtonStep(q: import("./newton/model").NewtonStepRequest): Promise<{
    step: import("./escape/model").Step;
    prepare: number;
    bytes: number;
  }> {
    const reply = await this.request({ action: "newton", newton: { step: q } });
    return {
      step: { ...reply.result, fields: reply.fields },
      prepare: reply.timings?.prepare ?? NaN,
      bytes: reply.timings?.bytes ?? NaN,
    };
  }
  // One start's orbit through the field evaluator (engine/newton.Orbit).
  async newtonOrbit(
    q: import("./newton/model").NewtonOrbitRequest,
  ): Promise<import("./newton/model").NewtonOrbit> {
    return (await this.request({ action: "newton", newton: { orbit: q } }))
      .result;
  }
  // A finite recursive generation (engine/recursive.Result), its per-node
  // arrays as typed views.
  async recursive(
    q: import("./recursive/model").RecursiveRequest,
  ): Promise<import("./recursive/model").RecursiveResult> {
    const reply = await this.request({ action: "recursive", recursive: q });
    return { ...reply.result, ...reply.fields };
  }
  async threeBodyCorpus(): Promise<
    import("./threebody/model").ThreeBodyCase[]
  > {
    return (await this.request({ action: "threeBodyCorpus" })).result.cases;
  }
  async fitFourier(
    count: number,
    points?: import("./types").Vec[],
    source?: Pick<import("./planar-link").PlanarStudy, "config" | "bounds">,
    correction?: import("./fourier-fit").FourierCorrection,
    close?: boolean,
    parameter?: import("./fourier-fit").FitParameter,
  ): Promise<import("./fourier-fit").FourierFitResult> {
    return (
      await this.request({
        action: "fourier-fit",
        count,
        ...(points && { points, closed: true }),
        ...(source && { source, parameter }),
        ...(correction && { correction }),
        ...(close && { close }),
      })
    ).result;
  }
  // The 2D probe alone at one parameter of a study, for a probe moved over
  // a study already drawn.
  async probe(
    config: Config,
    query: ProbeQuery,
    bounds?: Bounds,
  ): Promise<ProbePoint> {
    return (
      await this.request({
        action: "compute",
        config,
        bounds,
        probe: query,
        probeOnly: true,
      })
    ).probe;
  }
  // With diagnostics, the result also describes the base curve at every
  // sample: its curvature, torsion, and Frenet frame. With surface
  // diagnostics, it describes a surface patch or canal on the surface
  // probe's grid: its principal curvatures, directions, and focal points.
  async computeSpatial(
    config: SpatialConfig,
    options: SpatialOptions = {},
  ): Promise<import("./spatial/types").Frame> {
    return { config, result: await this.spatial(config, options) };
  }
  // One disposable worker holds one source's fit: a request naming a source
  // replaces it, and a count alone selects from it.
  async spatialFit(
    q: import("./spatial/harmonic-fit").HarmonicFitRequest,
  ): Promise<import("./spatial/harmonic-fit").HarmonicFitReply> {
    return (await this.request({ action: "spatial-fit", spatialFit: q }))
      .result;
  }
  // Scan for changes: one per disposable worker, started and then
  // stepped one mesher call at a time (engine3/scan.go).
  async implicitScan(
    q: import("./spatial/scan").ScanMessage,
  ): Promise<import("./spatial/scan").ScanResult> {
    return (await this.request({ action: "implicit-scan", scan: q })).result;
  }
  async harmonicChains(
    config: SpatialConfig,
  ): Promise<import("./spatial/types").HarmonicChainTrack> {
    return (await this.request({ action: "harmonic-chains", spatial: config }))
      .result;
  }
  async spatial(
    config: SpatialConfig,
    options: SpatialOptions = {},
  ): Promise<SpatialResult> {
    return (
      await this.request(
        {
          action: "spatial",
          spatial: config,
          ...(options.diagnostics ? { diagnostics: true } : {}),
          ...(options.surfaceDiagnostics ? { surfaceDiagnostics: true } : {}),
          ...(options.lightDiagnostics ? { lightDiagnostics: true } : {}),
          ...(options.offsetDiagnostics ? { offsetDiagnostics: true } : {}),
          ...(options.focalDiagnostics
            ? { focalDiagnostics: options.focalDiagnostics }
            : {}),
          ...(options.probe ? { probe: options.probe } : {}),
          ...(options.surfaceProbe
            ? { surfaceProbe: options.surfaceProbe }
            : {}),
          ...(options.view ? { spatialView: options.view } : {}),
          ...(options.views ? { spatialViews: options.views } : {}),
        },
        options.limit,
      )
    ).result;
  }
  // The spatial curve probe alone at one parameter of a study, for a probe
  // moved over a study already drawn.
  async spatialProbe(
    config: SpatialConfig,
    query: ProbeQuery,
  ): Promise<SpatialProbePoint> {
    return (
      await this.request({
        action: "spatial",
        spatial: config,
        probe: query,
        probeOnly: true,
      })
    ).probe;
  }
  // The surface probe alone at one point of a patch, for a probe moved over
  // a study already drawn: options name what it describes, the patch, its
  // offset or a focal sheet (see probeOptions).
  async spatialSurfaceProbe(
    config: SpatialConfig,
    options: Pick<
      SpatialOptions,
      "surfaceDiagnostics" | "offsetDiagnostics" | "focalDiagnostics"
    >,
    query: SurfaceQuery,
  ): Promise<SurfaceDiagnostics> {
    return (
      await this.request({
        action: "spatial",
        spatial: config,
        ...options,
        surfaceProbe: query,
        probeOnly: true,
      })
    ).surfaceProbe;
  }
  async tesseract(
    config: import("./tesseract/types").Config,
  ): Promise<import("./tesseract/types").Result> {
    // A 24-cell's paths are drawn from its returned vertex arrays.
    const result = expandPolytope(
      (await this.request({ action: "tesseract", tesseract: config })).result,
    );
    // A quaternion slice's shell is an implicit surface; the curve mesh
    // the 3D renderer also reads, it leaves empty.
    if (result.quaternion)
      result.quaternion.spatial.mesh = {
        vertices: new Float64Array(),
        triangles: new Int32Array(),
        sampleIndex: new Int32Array(),
      };
    return result;
  }
  // The points a 4D study would return, counted by Go before drawing it
  // (engine4.Plan), from the request the drawing sends.
  async tesseractPlan(
    config: import("./tesseract/types").Config,
  ): Promise<number> {
    return (
      await this.request({ action: "tesseract", tesseract: config, plan: true })
    ).points;
  }
  // The estimated work of 2D studies drawn together (engine.Work): an
  // engraving's members or an atlas's variants are admitted by it before
  // any computes.
  async work(configs: Config[], bounds?: Bounds): Promise<WorkEstimate> {
    const { work, max, family } = await this.request({
      action: "work",
      configs,
      bounds,
    });
    return { work, max, family };
  }
  async scalars(expressions: string[]): Promise<number[]> {
    return (await this.request({ action: "scalars", expressions })).values;
  }
  dispose(error = new Error("Numerical engine closed.")) {
    if (this.closed) return;
    this.closed = true;
    this.worker.terminate();
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(error);
    }
    this.pending.clear();
  }
}

// Engines used for a parameter-animation export: the app's own plus up to
// three temporary ones, leaving a core free for drawing and encoding. Each can
// hold ~100 MB at expert scale, so phones and tablets (a touch primary pointer)
// get at most one.
export function exportEngineCount(
  cores = navigator.hardwareConcurrency || 1,
  touch = matchMedia("(pointer: coarse)").matches,
) {
  return 1 + Math.max(0, Math.min(touch ? 1 : 3, cores - 2));
}

// A pool for work that needs no more memory per engine than a phone can
// hold several times over: up to limit engines, leaving one core to the
// page, as the quaternion Julia slice's frames use (tesseract/objects.ts).
export function poolEngineCount(
  limit: number,
  cores = navigator.hardwareConcurrency || 2,
) {
  return Math.max(1, Math.min(limit, cores - 1));
}

// Engines used for live playback of calculated frames in every notebook: the
// app's own plus one helper that calculates the next frame while the current
// one is drawn, wherever an export could add one.
export function playbackEngineCount(
  cores = navigator.hardwareConcurrency || 1,
  touch = matchMedia("(pointer: coarse)").matches,
) {
  return Math.min(2, exportEngineCount(cores, touch));
}

export function boundText(value: number) {
  if (value === Math.PI) return "pi";
  if (value === -Math.PI) return "-pi";
  // Whole multiples of pi, such as a roulette's closing period 4*pi.
  const turns = Math.round(value / Math.PI);
  if (turns !== 0 && Math.abs(turns) <= 400 && value === turns * Math.PI)
    return `${turns}*pi`;
  // Simple fractions of pi, such as a phase of pi/2, when the text evaluates
  // back to exactly this value.
  for (let q = 2; q <= 12; q++) {
    const p = Math.round((value * q) / Math.PI);
    if (p !== 0 && Math.abs(p) <= 400 * q && value === (p * Math.PI) / q)
      return `${p === 1 ? "" : p === -1 ? "-" : `${p}*`}pi/${q}`;
  }
  return String(value);
}

// An engine error, with the configuration path of the field it names when
// it is about one field.
export class EngineError extends Error {
  constructor(
    message: string,
    readonly field?: string,
    // What a printable path's sources offered, when Go read them before
    // refusing (physical.PathRefusal).
    readonly sources?: import("./paths/model").PathSourceReport[],
    // How many layers a relief's least step rises, when a profile's size did
    // not fit it (physical.RiserFit).
    readonly least?: number,
    // Why a loop's outlines cannot be filled, and what would nest
    // (physical.HistoryRefusal).
    readonly history?: import("./relief/history").HistoryRefusal,
    // What keeps a field's levels from filling (physical.FieldRefusal).
    readonly fieldBreaks?: import("./relief/field").FieldRefusal,
  ) {
    super(message);
  }
}
