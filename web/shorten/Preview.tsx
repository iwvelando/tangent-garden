import {
  count as formatCount,
  elapsed,
  liveReadout,
  percent,
  progressPercent,
  readout as formatNumber,
} from "../number-format";
import {
  OverlayFlight,
  OverlayJourneyLayout,
  type OverlayGuide,
} from "../OverlayJourneyGuide";
import { withOverlay } from "../overlay-journeys";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { WorkspaceHeader, useWorkspaceViewport } from "../Workspace";
import { ExportImageMenu } from "../ExportImageMenu";
import type { Still } from "../export-image";
import {
  EngineClient,
  EngineError,
  playbackEngineCount,
} from "../engine-client";
import { Field, FieldErrorContext } from "../Field";
import { LatestSession } from "../latest-session";
import { planarStudy, type PlotCamera } from "../planar-link";
import { ScalarInput, ScalarStatus, type ScalarState } from "../ScalarInput";
import { ShareLink } from "../ShareLink";
import { useTheme } from "../useTheme";
import { useQuietFocus } from "../quiet-focus";
import { LegendEntries } from "../Legend";
import { LineWeightField } from "../LineWeightField";
import { MotionExportSettings, useMotionExport } from "../MotionExportSettings";
import { useDisclosure } from "../useDisclosure";
import { ProgressSlider } from "../ProgressSlider";
import { revealDrawing } from "../revealDrawing";
import { play } from "../playback";
import { cycles, progressAt, repeatChoices, type Repeat } from "../timing";
import { pathLeg } from "../key-views";
import { defaultPlanarPath, type PlanarPath } from "../planar-path";
import {
  closesLoop,
  drawnKey,
  flightCamera,
  flightError,
  flightHelp,
  flown,
  keyView,
  loopRefusal as openFlightRefusal,
  type ViewFrame,
} from "../view-flight";
import { ViewFlightEditor } from "../ViewFlightEditor";
import { loopLead } from "../loop-check";
import { ReliefWorkshopContext } from "../relief/Context";
import { defaultRelief } from "../relief/model";
import type { ShortenEntry } from "./Context";
import { ShortenDrawing, type ShortenDrawingProps } from "./Drawing";
import { shortenMovie, shortenStill } from "./export";
import {
  centerOf,
  pageScale,
  defaultShorten,
  defaultShortenMotion,
  extentOf,
  familyTimes,
  linkShorten,
  loopAccuracy,
  loopRelief,
  loopSource,
  outlineFits,
  refusedField,
  rippleLimit,
  shortenHelp,
  shortenLimits,
  shortenPage,
  shortenRequest,
  stopText,
  studyLoopTerms,
  studyOutline,
  timeAt,
  type Framing,
  type LoopSource,
  type Nest,
  type ShortenContour,
  type ShortenMotion,
  type ShortenReply,
  type ShortenRequest,
  type ShortenStudy,
  type Spacing,
} from "./model";
import "../garden/garden.css";
import "./shorten.css";

const labels: Partial<
  Record<keyof ShortenStudy | "duration" | "repeat", string>
> = {
  petals: "Petals",
  depth: "Petal depth",
  ruffles: "Ruffles",
  ruffle: "Ruffle depth",
  phase: "Phase",
  lobes: "Lobes",
  ripple: "Ripple",
  contours: "Loops",
  loopSource: "Your loop",
  duration: "Duration",
  repeat: "Repeat",
};
const fmt = (v: number | undefined) =>
  v !== undefined && Number.isFinite(v) ? formatNumber(v) : "—";
// What generation asks for: the film's settings and the family's times.
type Generation = { study: ShortenStudy; contours: number; spacing: Spacing };
const generationOf = (s: ShortenStudy): Generation => ({
  study: s,
  contours: s.contours,
  spacing: s.spacing,
});
// A motion frozen while it plays, is paused or seeks: where its timeline
// stands, from 0 to 1, and the loop drawn, with the timeline time it is for.
type Film = { time: number; frame?: ShortenContour; frameTime?: number };

// The camera flight's help: the nest holds still while it flies.
const shortenFlightHelp = flightHelp("The nest holds still.");
// How a user loop's solver works, for the export record.
const loopMethods: Record<string, string> = {
  arc: "equal-arclength tangent angle and length (Hou–Lowengrub–Shelley): Fourier collocation, ETDRK4 with error-controlled steps",
  bgn: "parametric polygon (Barrett–Garcke–Nürnberg), mass-lumped, semi-implicit, first order in time",
};

export function ShortenPreview({
  entry,
  onReturn,
  onDrawLoop,
  journey,
}: {
  entry: ShortenEntry;
  journey?: OverlayGuide;
  onReturn: (via: "keyboard" | "pointer") => void;
  // Opens Draw a loop over this study as it stands, to replace its loop.
  onDrawLoop?: (study: ShortenStudy, via: "keyboard" | "pointer") => void;
}) {
  const theme = useTheme(),
    dialog = useRef<HTMLDialogElement>(null),
    back = useRef<HTMLButtonElement>(null),
    quiet = useQuietFocus(dialog);
  const [study, setStudy] = useState<ShortenStudy>(() =>
    structuredClone(entry.study.shorten ?? defaultShorten),
  );
  // Make physical opens over the flow, which stays as it is beneath.
  const reliefOwner = useContext(ReliefWorkshopContext);
  const physicalWrap = useRef<HTMLSpanElement>(null),
    physicalEntry = useRef<HTMLButtonElement>(null),
    physicalQuiet = useQuietFocus(physicalWrap);
  const prepared =
    journey?.prepared?.kind === "shorten" ? journey.prepared : undefined;
  // The nest shown and the settings it answers.
  const [shown, setShown] = useState<
    { key: string; reply: ShortenReply } | undefined
  >(
    () =>
      prepared && {
        key: JSON.stringify([
          JSON.stringify(shortenRequest(study, [])),
          study.contours,
          study.spacing,
        ]),
        reply: prepared.result,
      },
  );
  const [error, setError] = useState<{
    message: string;
    field?: string;
    key?: string;
  }>({ message: "" });
  const [scalars, setScalars] = useState<Record<string, ScalarState>>({});
  // Asking again after a failure that names no field, such as a timeout.
  const [attempt, setAttempt] = useState(0);
  const scalarClient = useRef<EngineClient | null>(null),
    generation = useRef(0),
    jobs = useRef(new Set<Promise<void>>());
  const session = useRef<LatestSession<Generation, ShortenReply> | null>(null);
  // The motion's loops: one request at a time and one replaceable intent,
  // on a worker that keeps the film it samples.
  const frames = useRef<LatestSession<ShortenRequest, ShortenContour> | null>(
    null,
  );
  const helper = useRef<LatestSession<ShortenRequest, ShortenContour> | null>(
    null,
  );
  // A motion waiting for its first frame; Pause, Stop or an edit abandons it.
  const preparing = useRef(0);
  const [waiting, setWaiting] = useState(false);
  const exportGeneration = useRef(0);
  // The film's settings, and the nest's: the family's count and spacing too.
  const filmKey = JSON.stringify(shortenRequest(study, []));
  const key = JSON.stringify([filmKey, study.contours, study.spacing]);
  const current = shown?.key === key;
  const [film, setFilm] = useState<Film>();
  const [playing, setPlaying] = useState(false);
  // A motion played once to its end leaves its slider at the end.
  const [finished, setFinished] = useState(false);
  const [exporting, setExporting] = useState(false),
    [exportProgress, setExportProgress] = useState(0);
  const stopClock = useRef<() => void>(() => {}),
    movieGeneration = useRef(0),
    exportAbort = useRef<AbortController | null>(null);
  const exportState = useMotionExport();
  const exportSection = useDisclosure("shorten-export");
  const view = useRef<HTMLDivElement>(null),
    playback = useRef<HTMLDivElement>(null);
  const motion = study.motion ?? defaultShortenMotion;
  const reply = shown?.reply;
  // A key-view flight: the camera alone over the nest, or beside the flow,
  // at the motion's progress. Physical time and pacing are the flow's.
  const path = study.path ?? defaultPlanarPath;
  const flight = motion.mode === "path";
  const flying = flown(motion.mode, study.camera);
  const cyclic = motion.repeat === "loop";
  const pathError = flying ? flightError(path) : null;
  const durationError =
    !Number.isFinite(motion.duration) ||
    motion.duration < 0.1 ||
    motion.duration > 3600
      ? "Duration must be 0.1–3,600 seconds."
      : "";
  const repeatError =
    motion.repeat !== "loop"
      ? ""
      : !flight
        ? `${loopLead} the loop ends far smaller than it starts. Back and forth returns smoothly.`
        : !closesLoop(path) && !pathError
          ? openFlightRefusal
          : "";
  // The planar study a link saves: one mode per link, and never a drawn
  // outline.
  const linkStudy = (shorten: ShortenStudy) => {
    const { garden: _, lace: __, threeBody: ___, ...base } = entry.study;
    return { ...base, shorten: linkShorten(shorten) };
  };
  const physicalName =
    study.family === "flower"
      ? study.petals
        ? `A flower of ${formatCount(study.petals)} petals`
        : "A circle"
      : study.family === "convex"
        ? "A rippled convex loop"
        : study.loopTerms
          ? "Your loop"
          : "The example leaf";
  const openPhysical = (via: "keyboard" | "pointer") => {
    const source = loopRelief(study, physicalName);
    if (!source) return;
    const { physical: settings, ...beneath } = structuredClone(study);
    reliefOwner.begin({
      source,
      settings: settings ?? defaultRelief("loop"),
      keep: (physical) => setStudy((s) => ({ ...s, physical })),
      link: (physical) => linkStudy({ ...beneath, physical }),
      via,
      restoreFocus: (returnVia) => {
        if (returnVia === "pointer") physicalQuiet.onPointerDown();
        else physicalQuiet.onKeyDownCapture();
        physicalQuiet.quiet();
        physicalEntry.current?.focus({ preventScroll: true });
      },
    });
  };
  // A link saved with the workshop open, or its example, opens it over the
  // flow, by the tap or key that chose the example.
  useEffect(() => {
    if (entry.study.shorten?.physical?.open) openPhysical(entry.via);
  }, []);
  // Whole-number fields are checked here, as the worker would, so the
  // refusal names the field without a round trip.
  const whole = (v: number) => Number.isInteger(v);
  const countError =
    study.family === "flower" && !whole(study.petals)
      ? { field: "petals", message: "Enter a whole number." }
      : study.family === "flower" && !whole(study.ruffles)
        ? { field: "ruffles", message: "Enter a whole number." }
        : !whole(study.contours) ||
            study.contours < 1 ||
            study.contours > shortenLimits.contours
          ? {
              field: "contours",
              message: `Loops must be a whole number, 1–${shortenLimits.contours}.`,
            }
          : undefined;
  const scalarError = Object.values(scalars).find((s) => s.error);
  const scalarPending = Object.values(scalars).some((s) => s.pending);
  const activeError =
    countError ??
    (error.message && error.key === key
      ? { field: error.field, message: error.message }
      : undefined);
  const valid = !activeError && !scalarError && !scalarPending;
  const ready = valid && current;
  const scalarStatus = useMemo(
    () => ({
      client: scalarClient,
      generation,
      track: (job: Promise<void>) => {
        jobs.current.add(job);
        void job.finally(() => jobs.current.delete(job));
      },
      report: (id: string, state: ScalarState | null) =>
        setScalars((s) => {
          const next = { ...s };
          if (state) next[id] = state;
          else delete next[id];
          return next;
        }),
    }),
    [],
  );
  useEffect(() => {
    // The film's summary first, then the family at times within it; the
    // worker keeps the film, so the second request only samples it.
    session.current = new LatestSession(
      () => new EngineClient(),
      async (client, g: Generation) => {
        const head = await client.shorten(shortenRequest(g.study, []));
        const times = familyTimes(head.result.end, g.contours, g.spacing);
        return (await client.shorten(shortenRequest(g.study, times))).result;
      },
    );
    frames.current = new LatestSession(
      () => new EngineClient(),
      async (client, q: ShortenRequest) =>
        (await client.shorten(q)).result.contours[0],
    );
    scalarClient.current = new EngineClient();
    return () => {
      exportGeneration.current++;
      movieGeneration.current++;
      exportAbort.current?.abort();
      stopClock.current();
      session.current?.cancel();
      frames.current?.cancel();
      helper.current?.cancel();
      scalarClient.current?.dispose();
      generation.current++;
    };
  }, []);
  useWorkspaceViewport(dialog, !journey);
  useLayoutEffect(() => {
    if (entry.via === "pointer") quiet.onPointerDown();
    dialog.current!.showModal();
    quiet.quiet();
    back.current!.focus();
  }, []);
  // Generation follows the settings. Typed edits wait briefly, as the
  // ordinary editor does; the session keeps only the newest unsent intent.
  useEffect(() => {
    if (film || current || countError || scalarError || scalarPending) return;
    const g = generationOf(study);
    const timer = setTimeout(
      () => {
        // A user loop's motion workers solve its film beside the nest's,
        // each on its own worker, so Play need not wait for it.
        if (g.study.family === "loop")
          for (const lane of loopLanes())
            lane.update(
              shortenRequest(g.study, [0]),
              () => {},
              () => {},
            );
        session.current!.update(
          g,
          (r) => {
            setShown({ key, reply: r });
            setError({ message: "" });
          },
          (e) =>
            setError({
              message: e.message,
              field:
                e instanceof EngineError && e.field
                  ? g.study.family === "loop"
                    ? // Every refusal of a loop is the loop's own.
                      "loopSource"
                    : (refusedField[e.field] ?? e.field)
                  : undefined,
              key,
            }),
        );
      },
      reply ? 120 : 0,
    );
    return () => {
      clearTimeout(timer);
      session.current?.invalidate();
    };
  }, [key, !!countError, !!scalarError, scalarPending, attempt, !!film]);
  const pause = () => {
    preparing.current++;
    setWaiting(false);
    stopClock.current();
    stopClock.current = () => {};
    setPlaying(false);
  };
  // Stop and any edit to the film end a motion and restore the whole nest.
  const endFilm = () => {
    pause();
    frames.current?.invalidate();
    helper.current?.invalidate();
    setFilm(undefined);
    setFinished(false);
  };
  const fail = (e: unknown) => {
    endFilm();
    setError({
      message: (e as Error).message,
      field: e instanceof EngineError ? e.field : undefined,
      key,
    });
  };
  const canPlay =
    ready &&
    !!reply &&
    !durationError &&
    !repeatError &&
    !pathError &&
    !exporting;
  // The motion's lanes for a user loop: its own worker and, where the
  // device allows, a second that samples every other frame, since a user
  // loop's frames cost tens of milliseconds. The flowers keep one.
  const loopLanes = () => {
    if (!helper.current && playbackEngineCount() > 1)
      helper.current = new LatestSession(
        () => new EngineClient(),
        async (client, q: ShortenRequest) =>
          (await client.shorten(q)).result.contours[0],
      );
    return [frames.current!, ...(helper.current ? [helper.current] : [])];
  };
  // The loop at a timeline time: its progress through the motion, then the
  // flow's physical time by the pacing.
  const physical = (time: number, path: ShortenMotion, end: number) =>
    timeAt(progressAt(time, path.repeat, "steady"), end, path.pacing);
  const frameAt = (
    time: number,
    path: ShortenMotion,
    end: number,
    lane = frames.current!,
  ) =>
    new Promise<ShortenContour>((resolve, reject) =>
      lane.update(
        shortenRequest(study, [physical(time, path, end)]),
        resolve,
        reject,
      ),
    );
  const start = () => {
    if (!canPlay || !reply) return;
    const from = finished || (film?.time ?? 0) >= 1 ? 0 : (film?.time ?? 0);
    const path = { ...motion };
    const end = reply.end;
    setFilm((f) => ({ ...f, time: from }));
    setFinished(false);
    setPlaying(true);
    revealDrawing(view.current, playback.current);
    // A camera-only flight asks the engine for nothing: the nest holds.
    if (path.mode === "path") {
      stopClock.current = play<number>({
        from,
        duration: path.duration * 1000,
        repeat: cycles(path.repeat),
        redraw: true,
        lanes: [async (t) => t],
        show: (t) => setFilm({ time: t, frameTime: t }),
        end: () => {
          stopClock.current = () => {};
          setPlaying(false);
          setFinished(true);
        },
        fail,
      });
      return;
    }
    const lanes = study.family === "loop" ? loopLanes() : [frames.current!];
    const run = () => {
      stopClock.current = play<ShortenContour>({
        from,
        duration: path.duration * 1000,
        repeat: cycles(path.repeat),
        lanes: lanes.map((lane) => (t: number) => frameAt(t, path, end, lane)),
        show: (frame, t) => setFilm({ time: t, frame, frameTime: t }),
        end: () => {
          stopClock.current = () => {};
          setPlaying(false);
          setFinished(true);
        },
        fail,
      });
    };
    if (study.family !== "loop") return run();
    // A user loop's clock starts once every worker holds the film and the
    // first frame is drawn, so the motion never opens with a stall or a
    // jump.
    const token = ++preparing.current;
    setWaiting(true);
    Promise.all(lanes.map((lane) => frameAt(from, path, end, lane))).then(
      ([first]) => {
        if (token !== preparing.current) return;
        setWaiting(false);
        setFilm({ time: from, frame: first, frameTime: from });
        run();
      },
      (e) => {
        if (token === preparing.current) fail(e);
      },
    );
  };
  const seek = (time: number) => {
    if (!ready || !reply || exporting) return;
    pause();
    setFinished(false);
    if (flight) return setFilm({ time, frameTime: time });
    setFilm((f) => ({ ...f, time }));
    void frameAt(time, motion, reply.end).then(
      (frame) =>
        setFilm((f) =>
          f && f.time === time ? { ...f, frame, frameTime: time } : f,
        ),
      // A newer seek or Stop replaces this one without settling it; any
      // other failure ends the motion.
      fail,
    );
  };
  // Seed, family and nest settings end a motion before they change; its
  // timing pauses it; presentation keeps it.
  const edit = (change: (s: ShortenStudy) => ShortenStudy) => {
    endFilm();
    setStudy(change);
  };
  // A switch may derive a value from a scalar or unmount its input. Let
  // pending evaluations settle first so neither late values nor refusals
  // can arrive after the switch. Returning discards the waiting action.
  const switchSeed = async (change: (s: ShortenStudy) => ShortenStudy) => {
    const id = generation.current;
    while (jobs.current.size) await Promise.all([...jobs.current]);
    if (id === generation.current) edit(change);
  };
  const present = (change: Partial<ShortenStudy>) =>
    setStudy((s) => ({ ...s, ...change }));
  const setTiming = (change: Partial<ShortenMotion>) => {
    pause();
    setStudy((s) => ({
      ...s,
      motion: { ...(s.motion ?? defaultShortenMotion), ...change },
    }));
  };
  const manual = (view: PlotCamera) => setStudy((s) => ({ ...s, view }));
  // The frame a key view is taken about: the drawing's own, the seed's
  // center (the origin when normalized) at the seed's scale.
  const viewFrame = (): ViewFrame | undefined => {
    const seed = reply?.contours[0];
    if (!reply) return undefined;
    const center =
      study.family === "loop" && seed && study.framing !== "normalized"
        ? centerOf(seed)
        : { x: 0, y: 0 };
    return {
      cx: center.x,
      cy: center.y,
      scale: pageScale(extentOf(study, seed)),
    };
  };
  const cameraAt = (p: number) => {
    const f = viewFrame();
    return f ? flightCamera(path, f, p, cyclic) : study.view;
  };
  // Key views, and the choice to fly them, end a flight before they change.
  const editFlight = (change: (path: PlanarPath) => PlanarPath) =>
    edit((s) => ({ ...s, path: change(s.path ?? defaultPlanarPath) }));
  const showKey = (key: PlanarPath["keys"][number]) => {
    const f = viewFrame();
    if (!f) return;
    endFilm();
    manual(keyView(key, f));
  };
  // While a flight holds the camera, nothing else moves it; it shows the
  // drawn frame's time.
  const flightHeld = !!film && flying && !pathError;
  const shownCamera =
    flightHeld && film
      ? cameraAt(
          progressAt(film.frameTime ?? film.time, motion.repeat, "steady"),
        )
      : study.view;
  const drawing = (): ShortenDrawingProps | undefined =>
    reply && {
      extent: extentOf(study, reply.contours[0]),
      ...(study.family === "loop" &&
        reply.contours[0] && { center: centerOf(reply.contours[0]) }),
      family: reply.contours,
      current: film?.frame,
      framing: study.framing,
      nest: study.nest,
      camera: shownCamera,
      dark: theme.dark,
      scheme: theme.scheme,
      weight: study.weight,
    };
  const solver = () => {
    const q = shortenRequest(study, []);
    if (study.family === "loop") {
      const a = reply?.admission;
      return {
        flow: "dX/dt = −κ n_out",
        method: a ? loopMethods[a.solver] : undefined,
        nodes: a?.nodes,
        accuracy: a ? loopAccuracy(a) : undefined,
        admission: a,
      };
    }
    return study.family === "flower"
      ? {
          flow: "dX/dt = −κ n_out as a radial graph: (ln r)_t = e^{−2ℓ}(ℓ_φφ − 1 − ℓ_φ²)/(1 + ℓ_φ²)",
          method:
            "central differences on equally spaced polar angles, ROS2 with the exact Jacobian, steps τ / max|ℓ_t|",
          nodes: q.bloom!.nodes,
          tau: q.bloom!.tau,
        }
      : {
          flow: "dX/dt = −κ n_out by the support function: h_t = −1/(h + h_θθ)",
          method:
            "second differences on equally spaced normal angles, ROS2 with the exact Jacobian",
          nodes: q.convex!.nodes,
          tau: q.convex!.tau,
        };
  };
  const motionRecord = () =>
    flight
      ? {
          mode: "path",
          duration: motion.duration,
          repeat: motion.repeat,
          membership:
            "the whole nest at every time; the camera flies the key views",
        }
      : {
          duration: motion.duration,
          repeat: motion.repeat,
          pacing: motion.pacing,
          time: "physical t = end·f(p): f = p³ (early), 1 − (1 − p)² (equal radius) or p (physical time)",
        };
  const metadata = () => ({
    kind: "curve-shortening",
    seed:
      study.family === "loop"
        ? {
            family: "loop",
            // The outline as drawn is evolved, never recorded: like a
            // link, the record keeps the fitted terms.
            source: loopSource(study) === "outline" ? "outline" : "terms",
            example: !study.loopTerms,
            ...(loopSource(study) === "outline" && {
              points: studyOutline(study)?.length,
            }),
            curve: "z(u) = Σ r e^{i(fu + φ)}",
            terms: studyLoopTerms(study),
          }
        : study.family === "flower"
          ? {
              family: "flower",
              curve: "r(φ) = 1 + a cos kφ + b cos(jφ + ψ)",
              petals: study.petals,
              depth: study.depth,
              ruffles: study.ruffles,
              ruffle: study.ruffle,
              phase: study.phase,
            }
          : {
              family: "convex",
              curve: "h(θ) = 1 + ε cos mθ",
              lobes: study.lobes,
              ripple: study.ripple,
            },
    ...solver(),
    units:
      study.family === "loop"
        ? "the loop's own coordinates; time in length²"
        : "starting radius 1; time in length²",
    extinction: reply?.extinction,
    end: reply?.end,
    stop: reply?.stop,
    family: reply?.contours.map((c) => c.t),
    spacing: study.spacing,
    nest: study.nest,
    framing:
      study.framing === "normalized"
        ? "each loop scaled by √(A₀/A) about its centroid, measured from the drawn loop (presentation only)"
        : "physical",
    view: study.view,
    ...(flying && {
      camera: study.camera ?? "path",
      path,
      ...(flightHeld && { shownView: shownCamera }),
    }),
    theme: theme.dark ? "dark" : "light",
    scheme: theme.scheme,
    weight: study.weight,
    ...(film?.frame && { time: film.frame.t, motion: motionRecord() }),
    ...(film &&
      flight && { motion: { ...motionRecord(), time: film.frameTime } }),
  });
  async function still(format: string, settings: Still) {
    const props = drawing();
    if (!ready || !props) return;
    const id = ++exportGeneration.current;
    try {
      await shortenStill(
        format as "svg" | "png",
        props,
        metadata(),
        () => id === exportGeneration.current,
        settings,
      );
    } catch (e) {
      if (id === exportGeneration.current)
        setError({ message: (e as Error).message, key });
    }
  }
  // The movie freezes the study, view and appearance when it starts, and
  // samples the film on its own engine; only Cancel or Return discards it.
  async function movie() {
    const props = drawing();
    if (!canPlay || !props || !reply) return;
    pause();
    const path = { ...motion };
    const frozen = structuredClone(study);
    const end = reply.end;
    const keys = structuredClone(study.path ?? defaultPlanarPath),
      frame = viewFrame()!,
      loops = cyclic,
      flies = flying;
    setExporting(true);
    setExportProgress(0);
    const id = ++movieGeneration.current;
    const controller = new AbortController();
    exportAbort.current = controller;
    const engine = new EngineClient();
    controller.signal.addEventListener("abort", () => engine.dispose());
    try {
      await shortenMovie({
        drawing: { ...props, current: undefined, camera: frozen.view },
        metadata: { ...metadata(), motion: motionRecord() },
        duration: path.duration,
        repeat: path.repeat,
        sample: async (time) => {
          const camera = flies
            ? flightCamera(
                keys,
                frame,
                progressAt(time, path.repeat, "steady"),
                loops,
              )
            : frozen.view;
          if (path.mode === "path") return { camera };
          const current = (
            await engine.shorten(
              shortenRequest(frozen, [physical(time, path, end)]),
            )
          ).result.contours[0];
          return { current, camera };
        },
        options: {
          format: exportState.chosen,
          fps: exportState.fps,
          settings: { scale: exportState.scale, quality: exportState.quality },
          loop: exportState.loop,
        },
        signal: controller.signal,
        current: () => id === movieGeneration.current,
        progress: setExportProgress,
      });
    } catch (e) {
      if (id === movieGeneration.current && !controller.signal.aborted)
        setError({ message: (e as Error).message, key });
    } finally {
      engine.dispose();
      if (id === movieGeneration.current) setExporting(false);
    }
  }
  function cancelExport() {
    movieGeneration.current++;
    exportAbort.current?.abort();
    setExporting(false);
  }
  const drawn = JSON.stringify([
    key,
    film?.frameTime,
    study.framing,
    study.nest,
    shownCamera,
    study.weight,
    theme.dark,
    theme.scheme,
  ]);
  // Any change to what the still would show discards one being made.
  useEffect(() => {
    exportGeneration.current++;
  }, [drawn]);
  const message = scalarError
    ? `${scalarError.name}: ${scalarError.error}`
    : (activeError?.message ?? (durationError || repeatError));
  const errorField = activeError
    ? activeError.field
    : durationError
      ? "duration"
      : repeatError
        ? "repeat"
        : undefined;
  const title =
    scalarError?.name ??
    (errorField ? labels[errorField as keyof typeof labels] : undefined);
  const [claimed, setClaimed] = useState(false);
  const claim = useCallback((_key: string, on: boolean) => setClaimed(on), []);
  const target = useMemo(
    () => ({ label: title, message, claim, touch: () => {} }),
    [title, message, claim],
  );
  const props = drawing();
  const outline = studyOutline(study);
  const time = film?.time ?? (finished ? 1 : 0);
  const frame = film?.frame;
  const a0 = reply?.contours[0]?.area;
  // The readout's changing numbers keep one width through a motion, so its
  // lines never rewrap: each is formatted over a range the whole film stays
  // in. Area and length only fall. Curvature runs from the nest's most
  // negative to the largest a loop can reach at the size floor, a round
  // loop a twentieth of the starting equal-area radius, with room to spare;
  // a convex loop's radius of curvature only falls toward that floor.
  const ranges = useMemo(() => {
    const seed = reply?.contours[0];
    const r0 = Math.sqrt((seed?.area ?? Math.PI) / Math.PI);
    const ks = (reply?.contours ?? []).flatMap((c) => [
      c.minKappa ?? 0,
      c.maxKappa ?? 0,
    ]);
    return {
      area: [0, seed?.area ?? 1] as [number, number],
      length: [0, seed?.length ?? 1] as [number, number],
      kappa: [Math.min(0, ...ks), Math.max(...ks, 40 / r0)] as [number, number],
      rho: [
        0,
        Math.max(...(reply?.contours ?? []).map((c) => c.maxRho ?? 0), r0),
      ] as [number, number],
    };
  }, [reply]);
  // The width a value reserves for its whole film leads it, so its sign
  // stays beside its digits and it stands right-aligned in its column.
  const live = (v: number | undefined, range: [number, number]) => {
    if (v === undefined || !Number.isFinite(v)) return "—";
    const text = liveReadout(v, range);
    return text.replaceAll("\u2007", "").padStart(text.length, "\u2007");
  };
  // The readout: the shown loop's time, area against the area law, length
  // and curvature (a convex loop's radius of curvature). Before a loop is
  // shown it holds the seed's values, hidden, so it keeps its height.
  const shownLoop = frame ?? reply?.contours[0];
  const readoutPairs: [string, string][] | undefined = shownLoop &&
    reply && [
      ["t", live(shownLoop.t, [0, reply.end])],
      ["t / T", `${live((100 * shownLoop.t) / reply.extinction, [0, 100])}%`],
      ["Area", live(shownLoop.area, ranges.area)],
      [
        "A₀ − 2πt",
        live(
          a0 === undefined ? NaN : a0 - 2 * Math.PI * shownLoop.t,
          ranges.area,
        ),
      ],
      ...((shownLoop.minKappa !== undefined
        ? [
            ["κ min", live(shownLoop.minKappa, ranges.kappa)],
            ["κ max", live(shownLoop.maxKappa, ranges.kappa)],
          ]
        : [
            ["ρ min", live(shownLoop.minRho, ranges.rho)],
            ["ρ max", live(shownLoop.maxRho, ranges.rho)],
          ]) as [string, string][]),
      ["Length", live(shownLoop.length, ranges.length)],
    ];
  const select = <T extends string | number>(
    label: string,
    value: T,
    options: [T, string][],
    onChange: (v: T) => void,
    help: (typeof shortenHelp)[keyof typeof shortenHelp],
  ) => (
    <Field label={label} help={help}>
      <select
        value={String(value)}
        onChange={(e) =>
          onChange(
            options.find(([o]) => String(o) === e.currentTarget.value)![0],
          )
        }
      >
        {options.map(([o, text]) => (
          <option key={String(o)} value={String(o)}>
            {text}
          </option>
        ))}
      </select>
    </Field>
  );
  const count = (
    k: "petals" | "ruffles" | "contours",
    min: number,
    max: number,
  ) => (
    <Field label={labels[k]!} help={shortenHelp[k]}>
      <input
        type="number"
        min={min}
        max={max}
        value={Number.isNaN(study[k]) ? "" : study[k]}
        onChange={(e) => {
          const value = e.currentTarget.valueAsNumber;
          edit((s) => ({ ...s, [k]: value }));
        }}
      />
    </Field>
  );
  const scalar = (k: "depth" | "ruffle" | "phase" | "ripple") => (
    <Field label={labels[k]!} help={shortenHelp[k]}>
      <ScalarInput
        name={labels[k]!}
        value={study[k]}
        onChange={(v) => edit((s) => ({ ...s, [k]: v }))}
      />
    </Field>
  );
  const artwork = (
    <div
      ref={view}
      className="garden-view workspace-view"
      data-motion-time={film?.frameTime}
    >
      {props ? (
        <ShortenDrawing
          {...props}
          busy={!ready || (!!film && film.frameTime !== film.time)}
          progress={time}
          onCamera={flightHeld ? undefined : manual}
        />
      ) : (
        <p className="garden-placeholder" role="status">
          {message || "Smoothing the loop…"}
        </p>
      )}
    </div>
  );
  const playbackControls = (
    <div
      ref={playback}
      id="shorten-playback"
      className={`playback ${film || playing || exporting ? "active" : ""}`}
      role="group"
      aria-label="Motion playback"
    >
      <div className="animation-buttons">
        <button
          disabled={(!canPlay && !playing) || exporting}
          onClick={() => (playing ? pause() : start())}
          data-reserve={"Play motion\nPause motion\nResume motion"}
        >
          {playing
            ? "Pause motion"
            : film && film.time < 1 && !finished
              ? "Resume motion"
              : "Play motion"}
        </button>
        <button
          disabled={!film && !playing && !exporting && !finished}
          onClick={() => (exporting ? cancelExport() : endFilm())}
          data-reserve={"Stop motion\nCancel export"}
        >
          {exporting ? "Cancel export" : "Stop motion"}
        </button>
      </div>
      <div className="timeline">
        <Field
          label="Animation progress"
          help={shortenHelp.progress}
          helpBeforeControl
        >
          <ProgressSlider
            progress={time}
            disabled={!ready || exporting || playing}
            onSeek={seek}
          />
        </Field>
        <p className="note garden-reveal-status" aria-live="off">
          {waiting ? (
            "Preparing the motion…"
          ) : (
            <>
              {durationError
                ? "—"
                : elapsed(time * motion.duration, motion.duration)}
              {frame ? ` · t = ${liveReadout(frame.t, [0, reply!.end])}` : ""}
              {flying && !pathError && path.keys.length >= 2
                ? ` · ${pathLeg(path, progressAt(time, motion.repeat, "steady"))}`
                : ""}
              {film && !playing && !finished && film.time < 1
                ? " · Paused"
                : ""}
            </>
          )}
        </p>
      </div>
    </div>
  );
  const experiment = scalar("depth");
  if (journey)
    return (
      <dialog
        ref={dialog}
        className="workspace journey guided-overlay"
        aria-label={journey.title}
        onCancel={(e) => {
          e.preventDefault();
          onReturn("keyboard");
        }}
        onPointerDown={quiet.onPointerDown}
        onKeyDownCapture={quiet.onKeyDownCapture}
      >
        <ScalarStatus.Provider value={scalarStatus}>
          <FieldErrorContext.Provider value={target}>
            <OverlayJourneyLayout
              guide={journey}
              study={withOverlay(entry.study, "shorten", study)}
              disabled={!valid || !current || exporting}
              busy={!ready}
              error={!claimed ? message : ""}
              backRef={back}
              onReturn={onReturn}
              control={experiment}
              drawing={artwork}
              prepared={
                current && shown
                  ? { kind: "shorten", result: shown.reply }
                  : undefined
              }
              failure={
                activeError
                  ? { message: activeError.message, field: activeError.field }
                  : undefined
              }
              player={playbackControls}
              flight={
                <OverlayFlight
                  own={"Shorten the loop"}
                  flight={flight}
                  onFlight={(on) =>
                    edit((s) => {
                      if (!on) {
                        // The stop's own motion, exactly as it opened.
                        const { motion: _, ...rest } = s;
                        const own = journey.original.shorten?.motion;
                        return own
                          ? { ...rest, motion: structuredClone(own) }
                          : rest;
                      }
                      // The flight is the camera.
                      const { camera: __, ...flying } = s;
                      const { mode: ___, ...timing } =
                        s.motion ?? defaultShortenMotion;
                      return {
                        ...flying,
                        motion: { ...timing, mode: "path" },
                        path: s.path ?? defaultPlanarPath,
                      };
                    })
                  }
                  camera={study.camera === "path"}
                  onCamera={(on) =>
                    edit(({ camera: _, ...s }) =>
                      on
                        ? {
                            ...s,
                            camera: "path",
                            path: s.path ?? defaultPlanarPath,
                          }
                        : s,
                    )
                  }
                  help={shortenFlightHelp}
                  editor={
                    <ViewFlightEditor
                      path={path}
                      onChange={editFlight}
                      drawn={() => {
                        const f = viewFrame();
                        return f ? drawnKey(study.view, f) : null;
                      }}
                      onShow={showKey}
                      help={shortenFlightHelp.keys}
                      loop={motion.repeat === "loop"}
                      problem={pathError}
                    />
                  }
                  disabled={exporting}
                />
              }
            />
          </FieldErrorContext.Provider>
        </ScalarStatus.Provider>
      </dialog>
    );
  return (
    <dialog
      ref={dialog}
      className="workspace garden shorten"
      aria-labelledby="shorten-title"
      onCancel={(e) => {
        e.preventDefault();
        onReturn("keyboard");
      }}
      onPointerDown={quiet.onPointerDown}
      onKeyDownCapture={quiet.onKeyDownCapture}
    >
      <WorkspaceHeader
        back={
          <button
            ref={back}
            onClick={(e) => onReturn(e.detail === 0 ? "keyboard" : "pointer")}
          >
            Return to study
          </button>
        }
        eyebrow={<>Curve-shortening flow · dX/dt = κN</>}
        title="Curves that smooth themselves"
        titleId="shorten-title"
      >
        <ShareLink
          notebook="2d"
          validate={planarStudy}
          // One mode per link: a garden or lace there would open instead.
          study={() => linkStudy(study)}
          disabled={!valid || !current}
        />
        <ExportImageMenu
          kind="curve-shortening"
          revision={drawn}
          disabled={!ready || playing || exporting}
          base={shortenPage}
          onSave={still}
        />
        <span
          ref={physicalWrap}
          className="paths-entry"
          onPointerDown={physicalQuiet.onPointerDown}
          onKeyDownCapture={physicalQuiet.onKeyDownCapture}
        >
          <button
            ref={physicalEntry}
            type="button"
            className="export"
            // As the garden's: the workshop follows the loop itself, so the
            // drawing need not be current, and a return before it is keeps the
            // focus here.
            disabled={!valid || playing || exporting}
            onClick={(e) =>
              openPhysical(e.detail === 0 ? "keyboard" : "pointer")
            }
          >
            Make physical…
          </button>
        </span>
      </WorkspaceHeader>
      <ScalarStatus.Provider value={scalarStatus}>
        <FieldErrorContext.Provider value={target}>
          <div className="workspace-body">
            <aside className="workspace-panel">
              <p className="garden-intro">
                {study.family === "loop"
                  ? "Every point of your loop moves inward at its curvature. Corners and teeth melt first, dents fill, and the loop rounds itself off as it shrinks toward a point."
                  : "Every point of the loop moves inward at its curvature. Petal tips retract, notches fill, and the loop rounds itself off as it shrinks toward a point."}
              </p>
              <p className="note garden-gestures">
                Drag to pan; scroll or pinch to zoom. Keys: arrows, + / −, Home.
              </p>
              <h3 className="garden-section shorten-first">Seed</h3>
              {select(
                "Seed",
                study.family,
                [
                  ["flower", "Flower"],
                  ["convex", "Convex loop"],
                  ["loop", "Your loop"],
                ],
                (family) => void switchSeed((s) => ({ ...s, family })),
                shortenHelp.family,
              )}
              {study.family === "loop" ? (
                <>
                  <Field label="Your loop" help={shortenHelp.loopSource}>
                    <select
                      value={loopSource(study)}
                      onChange={(e) => {
                        const loopSource = e.currentTarget.value as LoopSource;
                        edit((s) => ({ ...s, loopSource }));
                      }}
                    >
                      <option value="terms">
                        Fitted, {formatCount(studyLoopTerms(study).length)}{" "}
                        terms
                      </option>
                      <option
                        value="outline"
                        disabled={!outline || !outlineFits(outline)}
                      >
                        {outline
                          ? `As drawn, ${formatCount(outline.length)} points${outlineFits(outline) ? "" : ` (at most ${formatCount(shortenLimits.loopPoints)})`}`
                          : "As drawn (not kept)"}
                      </option>
                    </select>
                  </Field>
                  <p className="note" data-testid="shorten-loop-note">
                    {study.loopTerms
                      ? "Your loop from Draw a loop."
                      : "The example leaf, until you draw a loop."}{" "}
                    {onDrawLoop && (
                      <button
                        type="button"
                        className="text-button"
                        onClick={(e) =>
                          onDrawLoop(
                            structuredClone(study),
                            e.detail === 0 ? "keyboard" : "pointer",
                          )
                        }
                      >
                        Draw a new loop…
                      </button>
                    )}
                  </p>
                </>
              ) : study.family === "flower" ? (
                <>
                  <div className="pair">
                    {count("petals", 0, shortenLimits.petals)}
                    {experiment}
                  </div>
                  <div className="pair">
                    {count("ruffles", 0, shortenLimits.ruffles[1])}
                    {scalar("ruffle")}
                  </div>
                  {scalar("phase")}
                </>
              ) : (
                <div className="pair">
                  {select(
                    "Lobes",
                    study.lobes,
                    [
                      [3, "Three"],
                      [6, "Six"],
                    ],
                    // A ripple beyond the new bound is brought to it,
                    // keeping its sign, so the switch leaves a valid study.
                    (lobes) =>
                      void switchSeed((s) => ({
                        ...s,
                        lobes,
                        ripple:
                          Math.sign(s.ripple) *
                          Math.min(Math.abs(s.ripple), rippleLimit(lobes)),
                      })),
                    shortenHelp.lobes,
                  )}
                  {scalar("ripple")}
                </div>
              )}
              <h3 className="garden-section">Nest</h3>
              <div className="pair">
                {count("contours", 1, shortenLimits.contours)}
                {select<Spacing>(
                  "Spacing",
                  study.spacing,
                  [
                    ["early", "Dense early"],
                    ["radius", "Equal radius"],
                    ["time", "Equal time"],
                  ],
                  (spacing) => edit((s) => ({ ...s, spacing })),
                  shortenHelp.spacing,
                )}
              </div>
              <div className="pair">
                {select<Nest>(
                  "Nest",
                  study.nest,
                  [
                    ["whole", "Whole"],
                    ["ghost", "Later loops faint"],
                    ["grows", "Grows with the motion"],
                  ],
                  (nest) => present({ nest }),
                  shortenHelp.nest,
                )}
                {select<Framing>(
                  "View",
                  study.framing,
                  [
                    ["physical", "Physical"],
                    ["normalized", "Normalized"],
                  ],
                  (framing) => present({ framing }),
                  shortenHelp.framing,
                )}
              </div>
              <p
                className="note garden-summary shorten-summary"
                data-end={reply && current ? reply.end : undefined}
              >
                {reply && current
                  ? `${reply.contours.length} loops from the seed to ${percent(reply.end / reply.extinction)} of the extinction time T = ${fmt(reply.extinction)}; the flow ${stopText[reply.stop] ?? reply.stop}. ${reply.admission ? loopAccuracy(reply.admission) : shortenHelp.limits}`
                  : "Solving…"}
              </p>
              <h3 className="garden-section">Motion</h3>
              <fieldset disabled={exporting} className="garden-reveal">
                <Field
                  label="Motion"
                  help={
                    flight ? shortenFlightHelp.motion : shortenHelp.motionMode
                  }
                >
                  <select
                    value={motion.mode ?? "flow"}
                    onChange={(e) => {
                      const mode = e.currentTarget.value;
                      edit((s) => {
                        const { mode: _, ...rest } =
                          s.motion ?? defaultShortenMotion;
                        if (mode !== "path") return { ...s, motion: rest };
                        // The flight is the camera.
                        const { camera: __, ...flying } = s;
                        return {
                          ...flying,
                          motion: { ...rest, mode: "path" },
                          path: s.path ?? defaultPlanarPath,
                        };
                      });
                    }}
                  >
                    <option value="flow">Shorten the loop</option>
                    <option value="path">Fly through key views</option>
                  </select>
                </Field>
                {!flight && (
                  <Field
                    label="Animation camera"
                    help={shortenFlightHelp.camera}
                  >
                    <select
                      value={study.camera ?? "hold"}
                      onChange={(e) => {
                        const camera = e.currentTarget.value;
                        edit(({ camera: _, ...s }) =>
                          camera === "path"
                            ? {
                                ...s,
                                camera: "path",
                                path: s.path ?? defaultPlanarPath,
                              }
                            : s,
                        );
                      }}
                    >
                      <option value="hold">Hold view</option>
                      <option value="path">Fly through key views</option>
                    </select>
                  </Field>
                )}
                {flying && (
                  <ViewFlightEditor
                    path={path}
                    onChange={editFlight}
                    drawn={() => {
                      const f = viewFrame();
                      return f ? drawnKey(study.view, f) : null;
                    }}
                    onShow={showKey}
                    help={shortenFlightHelp.keys}
                    loop={motion.repeat === "loop"}
                    problem={pathError}
                  />
                )}
                <div className="pair">
                  <Field label="Duration" help={shortenHelp.duration}>
                    <input
                      type="number"
                      min={0.1}
                      max={3600}
                      step="any"
                      value={
                        Number.isNaN(motion.duration) ? "" : motion.duration
                      }
                      onChange={(e) =>
                        setTiming({
                          duration: e.currentTarget.valueAsNumber,
                        })
                      }
                    />
                  </Field>
                  <Field label="Repeat" help={shortenHelp.repeat}>
                    <select
                      value={motion.repeat}
                      onChange={(e) =>
                        setTiming({
                          repeat: e.currentTarget.value as Repeat,
                        })
                      }
                    >
                      {repeatChoices.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                {/* Pacing times the flow, which a flight alone leaves still. */}
                {!flight &&
                  select<Spacing>(
                    "Pacing",
                    motion.pacing,
                    [
                      ["early", "Dense early"],
                      ["radius", "Equal radius"],
                      ["time", "Physical time"],
                    ],
                    (pacing) => setTiming({ pacing }),
                    shortenHelp.pacing,
                  )}
                <MotionExportSettings
                  state={exportState}
                  id="shorten-export-settings"
                  cyclic={cycles(motion.repeat)}
                  disclosure={exportSection}
                />
              </fieldset>
              <button
                className="animation-export"
                disabled={
                  !canPlay ||
                  exportState.formats?.[exportState.chosen] !== "yes" ||
                  Math.ceil(motion.duration * exportState.fps) > 7200
                }
                onClick={() => void movie()}
              >
                Export {exportState.text.name} ↗
              </button>
              {exporting && (
                <p role="status" aria-live="off">
                  Exporting {exportState.text.short}…{" "}
                  {progressPercent(exportProgress)}
                </p>
              )}
              <h3 className="garden-section">Appearance</h3>
              <LineWeightField
                value={study.weight}
                onChange={(weight) => setStudy((s) => ({ ...s, weight }))}
              />
              {!claimed && message && (
                <div className="study-error" role="alert">
                  <p>
                    {title ? `${title}: ` : ""}
                    {message}
                  </p>
                  {!title && (
                    <button
                      type="button"
                      onClick={() => {
                        scalarClient.current?.dispose();
                        scalarClient.current = new EngineClient();
                        setError({ message: "" });
                        setAttempt((n) => n + 1);
                      }}
                    >
                      Try again
                    </button>
                  )}
                </div>
              )}
            </aside>
            <section className="workspace-stage" aria-label="The flow">
              <div className="workspace-figure">
                {artwork}
                <div className="workspace-notes">
                  <div className="workspace-view-row">
                    <div className="legend garden-legend">
                      <LegendEntries
                        entries={[
                          {
                            key: "nest",
                            shown: true,
                            content: (
                              <>
                                <span className="base-dot" />
                                Loops
                              </>
                            ),
                          },
                          {
                            key: "current",
                            shown: !!frame,
                            content: (
                              <>
                                <span className="derived-dot" />
                                Shown loop
                              </>
                            ),
                          },
                          {
                            key: "framing",
                            shown: true,
                            content:
                              study.framing === "normalized"
                                ? "Normalized to the starting area"
                                : "Physical scale",
                          },
                        ]}
                      />
                    </div>
                    <button
                      type="button"
                      disabled={flightHeld}
                      onClick={() => manual({ x: 0, y: 0, zoom: 1 })}
                    >
                      Reset view
                    </button>
                  </div>
                  {readoutPairs && (
                    <dl
                      className="note shorten-readout"
                      aria-live="off"
                      aria-hidden={frame ? undefined : true}
                      data-shown={frame ? "" : undefined}
                    >
                      {readoutPairs.map(([label, value]) => (
                        <div key={label}>
                          <dt>{label}</dt>
                          <dd>{value}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </div>
              </div>
              {playbackControls}
            </section>
          </div>
        </FieldErrorContext.Provider>
      </ScalarStatus.Provider>
    </dialog>
  );
}
