import {
  count as formatCount,
  elapsed,
  progressPercent,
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
import { EngineClient, EngineError } from "../engine-client";
import {
  Field,
  FieldErrorContext,
  HelpText,
  HelpToggle,
  useHelp,
} from "../Field";
import { planarStudy, type PlotCamera } from "../planar-link";
import { ScalarInput, ScalarStatus, type ScalarState } from "../ScalarInput";
import { ShareLink } from "../ShareLink";
import { useTheme } from "../useTheme";
import { useQuietFocus } from "../quiet-focus";
import { ReliefWorkshopContext } from "../relief/Context";
import { defaultRelief, gardenRelief } from "../relief/model";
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
  FlightDetail,
  flightError,
  flightHelp,
  flown,
  keyView,
  loopRefusal as openFlightRefusal,
  reshapesRoute,
} from "../view-flight";
import { ViewFlightEditor } from "../ViewFlightEditor";
import { loopLead, markupRefusal } from "../loop-check";
import type { GardenEntry } from "./Context";
import { LatestSession } from "../latest-session";
import { useCameraMove } from "../camera-move";
import { GardenDrawing, type GardenDrawingProps } from "./Drawing";
import {
  gardenGlideMovie,
  gardenMovie,
  gardenSVG,
  gardenStill,
} from "./export";
import {
  circleName,
  cutoffSummary,
  defaultGarden,
  defaultGlide,
  defaultInversion,
  defaultReveal,
  detailFor,
  framed,
  gardenView,
  gliding,
  viewFacts,
  revealCount,
  revealLoops,
  revealMembership,
  seedCount,
  describeCircle,
  explain,
  followView,
  gardenHelp,
  gardenScale,
  gardenLimits,
  gardenPage,
  gardenFlightPieces,
  gardenRequest,
  gardenViewFrame,
  heldByACircle,
  identity,
  indexOf,
  type GardenFrame,
  type GardenFrameRequest,
  type GardenInversion,
  type GardenPoint,
  type GardenPresentation,
  type GardenRequest,
  type GardenResult,
  type GardenStudy,
} from "./model";
import {
  fractionText,
  gardenSeeds,
  seedOf,
  seedValues,
  splitOf,
} from "./seeds";
import "./garden.css";

const labels: Record<string, string> = {
  depth: "Depth",
  minRadius: "Minimum radius",
  maxCircles: "Circle limit",
  seed: "Seed",
  split: "Split",
  "inversion.x": "Pole x",
  "inversion.y": "Pole y",
  "inversion.radius": "Inversion radius",
  "glide.x": "Far pole x",
  "glide.y": "Far pole y",
};
// The camera flight's help: the packing holds still while it flies.
const gardenFlightHelp = flightHelp("The packing holds still.");
// A frozen motion: the packing it shows, the request that made it, and
// where its timeline stands, from 0 to 1. A glide also holds the frame
// drawn, the packing inverted about that time's pole, and its time.
type Film = {
  result: GardenResult;
  key: string;
  time: number;
  frame?: GardenResult;
  frameTime?: number;
  // A flight with detail: its pieces, each refined to its own frames.
  detail?: FlightDetail<GardenRequest, GardenResult>;
};

export function GardenPreview({
  entry,
  onReturn,
  journey,
}: {
  entry: GardenEntry;
  journey?: OverlayGuide;
  onReturn: (via: "keyboard" | "pointer") => void;
}) {
  const theme = useTheme(),
    dialog = useRef<HTMLDialogElement>(null),
    back = useRef<HTMLButtonElement>(null),
    quiet = useQuietFocus(dialog);
  const [study, setStudy] = useState<GardenStudy>(() => {
    const g = structuredClone(entry.study.garden ?? defaultGarden);
    // Whether Make physical is open belongs to the link, not the study.
    if (g.physical) delete g.physical.open;
    return g;
  });
  // Make physical over the packing; returning keeps its settings with the
  // garden.
  const reliefOwner = useContext(ReliefWorkshopContext);
  const physicalEntry = useRef<HTMLButtonElement>(null),
    physicalWrap = useRef<HTMLSpanElement>(null),
    physicalQuiet = useQuietFocus(physicalWrap);
  const prepared =
    journey?.prepared?.kind === "garden" ? journey.prepared : undefined;
  // The result shown and the generation settings it answers.
  const [shown, setShown] = useState<
    { key: string; result: GardenResult } | undefined
  >(
    () =>
      prepared && {
        key: JSON.stringify(gardenRequest(study)),
        result: prepared.result,
      },
  );
  const [error, setError] = useState<{
    message: string;
    field?: string;
    key?: string;
  }>({ message: "" });
  const [scalars, setScalars] = useState<Record<string, ScalarState>>({});
  const followHelp = useHelp(),
    detailHelp = useHelp(),
    inversionHelp = useHelp();
  // The circle number as typed, while it is being typed.
  const [circleDraft, setCircleDraft] = useState<string>();
  // Asking again after a failure that names no field, such as a timeout.
  const [attempt, setAttempt] = useState(0);
  const scalarClient = useRef<EngineClient | null>(null),
    generation = useRef(0),
    jobs = useRef(new Set<Promise<void>>());
  const session = useRef<LatestSession<GardenRequest, GardenResult> | null>(
    null,
  );
  // A glide's frames: one request at a time and one replaceable intent, on
  // a worker that keeps the one frozen packing it inverts.
  const frames = useRef<LatestSession<GardenFrameRequest, GardenFrame> | null>(
    null,
  );
  // A flight's detail pieces (gardenFlightPieces), on a worker of their
  // own, which Stop and edits close.
  const flightDetail = useRef<
    FlightDetail<GardenRequest, GardenResult> | undefined
  >(undefined);
  const exportGeneration = useRef(0);
  const key = JSON.stringify(gardenRequest(study));
  const current = shown?.key === key;
  // While a reveal is playing, paused or being exported, its frozen packing
  // is drawn; otherwise the shown result. Generation waits for its end.
  const [film, setFilm] = useState<Film>();
  const [playing, setPlaying] = useState(false);
  // A reveal played once to its end leaves its slider at the end.
  const [finished, setFinished] = useState(false);
  const [exporting, setExporting] = useState(false),
    [exportProgress, setExportProgress] = useState(0);
  const stopClock = useRef<() => void>(() => {}),
    movieGeneration = useRef(0),
    exportAbort = useRef<AbortController | null>(null);
  const exportState = useMotionExport();
  const exportSection = useDisclosure("garden-export");
  const view = useRef<HTMLDivElement>(null),
    playback = useRef<HTMLDivElement>(null);
  // A glide's frame is drawn once it arrives, its frozen packing until then.
  const result = film ? (film.frame ?? film.result) : shown?.result;
  const reveal = study.reveal ?? defaultReveal;
  const glide = gliding(study);
  // A key-view flight: the camera alone over the packing, or beside the
  // reveal or the glide, at the motion's progress.
  const path = study.path ?? defaultPlanarPath;
  const flight = study.motion === "path";
  const flying = flown(study.motion, study.camera);
  const motionName = glide ? "Glide" : flight ? "Flight" : "Reveal";
  const total = result?.curvature.length ?? 0;
  // The seed's description (web/garden/seeds.ts).
  const seed = seedOf(study.seed);
  // Its exact values, absent while the split is not a number.
  const values = seedValues(study);
  // The planar study a link saves: one mode per link, the garden first.
  const linkStudy = (garden: GardenStudy) => {
    const { lace: _, shorten: __, threeBody: ___, ...base } = entry.study;
    return { ...base, garden };
  };
  const physicalName = `Apollonian garden ${values ? values.curvatures : seed.label.split(" · ")[0].toLowerCase()}${study.inversion ? ", inverted" : ""}`;
  const openPhysical = (via: "keyboard" | "pointer") => {
    const source = gardenRelief(study, physicalName);
    if (!source) return;
    const { physical: settings, ...beneath } = structuredClone(study);
    reliefOwner.begin({
      source,
      settings: settings ?? defaultRelief("garden"),
      keep: (physical) => setStudy((g) => ({ ...g, physical })),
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
  // A link saved with the workshop open opens it over the garden.
  useEffect(() => {
    if (entry.study.garden?.physical?.open) openPhysical("keyboard");
  }, []);
  const split = splitOf(study);
  // The split last entered, for choosing the split diameter again, and
  // the seed now chosen, so a split that resolves after another seed was
  // chosen is dropped.
  const lastSplit = useRef(study.split),
    seedNow = useRef(study.seed);
  seedNow.current = study.seed;
  if (study.split !== undefined && Number.isFinite(study.split))
    lastSplit.current = study.split;
  const seedCircles = result ? seedCount(result) : seed.seeds;
  // The view and motion last chosen, for turning the view on again.
  const lastInversion = useRef(study.inversion),
    lastMotion = useRef(study.motion === "glide");
  if (study.inversion) lastInversion.current = study.inversion;
  const farPole =
    study.inversion && (study.glide ?? defaultGlide(study.inversion));
  const cyclic = reveal.repeat === "loop";
  const pathError = flying ? flightError(path) : null;
  const cameraAt = (p: number) =>
    flightCamera(path, gardenViewFrame, p, cyclic);
  const count =
    film && !glide && !flight
      ? revealCount(
          total,
          progressAt(film.time, reveal.repeat, "steady"),
          seedCircles,
        )
      : undefined;
  const durationError =
    !Number.isFinite(reveal.duration) ||
    reveal.duration < 0.1 ||
    reveal.duration > 3600
      ? `${motionName} duration must be 0.1–3,600 seconds.`
      : "";
  const loopError =
    !glide &&
    !flight &&
    reveal.repeat === "loop" &&
    result &&
    !revealLoops(total, seedCircles)
      ? `${loopLead} the reveal starts with the ${formatCount(seedCircles)} seed circles and ends with all ${formatCount(total)}. Back and forth returns smoothly.`
      : "";
  const revealError = durationError || loopError;
  // Whole-number fields are checked here, as the worker would, so the
  // refusal names the field without a round trip.
  const countError = !Number.isInteger(study.depth)
    ? { field: "depth", message: "Enter a whole number." }
    : !Number.isInteger(study.maxCircles)
      ? { field: "maxCircles", message: "Enter a whole number." }
      : seed.family && !split
        ? { field: "split", message: "Enter a finite number." }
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
  const splitFailed =
    activeError?.field === "split" ||
    (!!seed.family && scalarError?.name === seed.family.label);
  const selected = result ? indexOf(result, study.selected) : -1;
  // Inverting in the selected circle: its source center as the pole and
  // its radius as the inversion's, when both are admitted.
  const invertIn =
    result &&
    selected >= 0 &&
    result.radius[selected] >= gardenView.radius[0] &&
    result.radius[selected] <= gardenView.radius[1] &&
    Math.abs(result.x[selected]) <= gardenView.pole &&
    Math.abs(result.y[selected]) <= gardenView.pole
      ? {
          x: result.x[selected],
          y: result.y[selected],
          radius: result.radius[selected],
        }
      : undefined;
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
    session.current = new LatestSession(
      () => new EngineClient(),
      (client, q: GardenRequest) => client.garden(q),
    );
    frames.current = new LatestSession(
      () => new EngineClient(),
      (client, f: GardenFrameRequest) => client.gardenFrame(f),
    );
    scalarClient.current = new EngineClient();
    return () => {
      exportGeneration.current++;
      movieGeneration.current++;
      exportAbort.current?.abort();
      stopClock.current();
      session.current?.cancel();
      frames.current?.cancel();
      flightDetail.current?.close();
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
    const request = gardenRequest(study);
    const timer = setTimeout(
      () =>
        session.current!.update(
          request,
          (r) => {
            setShown({ key, result: r });
            setError({ message: "" });
          },
          (e) =>
            setError({
              message: e.message,
              field: e instanceof EngineError ? e.field : undefined,
              key,
            }),
        ),
      result ? 120 : 0,
    );
    return () => {
      clearTimeout(timer);
      session.current?.invalidate();
    };
  }, [key, !!countError, !!scalarError, scalarPending, attempt, !!film]);
  // Follow selection's eased camera move, which a manual change stops.
  const { moveTo, halt } = useCameraMove({
    view: study.view,
    setView: (view) => setStudy((s) => ({ ...s, view })),
    scale: gardenScale,
  });
  // The reveal's clock. Pause keeps the frozen packing and its time; Stop
  // and any edit to what generation needs end it and restore the static
  // drawing.
  const pause = () => {
    stopClock.current();
    stopClock.current = () => {};
    setPlaying(false);
  };
  const endFilm = () => {
    pause();
    frames.current?.invalidate();
    flightDetail.current?.close();
    flightDetail.current = undefined;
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
  // A glide's frame at a time on the timeline. It starts and ends at the
  // static view exactly (Go returns the pole at progress 0 and 1), so
  // those times need no request.
  const frameAt = async (f: Film, time: number, repeat = reveal.repeat) => {
    const progress = progressAt(time, repeat, "steady");
    const { request, result } = await patchAt(f, progress);
    if (progress === 0 || progress === 1) return result;
    return new Promise<GardenResult>((resolve, reject) =>
      frames.current!.update(
        { garden: request, progress },
        (frame) => resolve(framed(result, frame)),
        reject,
      ),
    );
  };
  // The packing a frame at progress p is drawn from, and its request.
  const patchAt = (f: Film, p: number) =>
    f.detail
      ? f.detail.at(p)
      : { request: JSON.parse(f.key) as GardenRequest, result: f.result };
  // The request behind the drawn packing: a flight's piece for the frame
  // shown, or the frozen request.
  const drawnRequest = () =>
    film?.detail && film.frameTime !== undefined
      ? film.detail.keyAt(progressAt(film.frameTime, reveal.repeat, "steady"))
      : film?.key;
  // A reveal's or flight's packing at a time, while it flies with detail.
  const pieceAt = async (f: Film, time: number, repeat = reveal.repeat) =>
    (await patchAt(f, progressAt(time, repeat, "steady"))).result;
  // The packing a reveal freezes: the playing one, or the current result.
  const source = film ?? (ready && shown ? { ...shown, time: 0 } : undefined);
  const canReveal = !!source && !revealError && !pathError && !exporting;
  // The packing a session freezes: the frozen one, or the shown result,
  // which a flight with detail or a view draws from its pieces instead,
  // each asked for when a frame first needs it. A flight without its
  // views has none.
  const prepare = (): Film | undefined => {
    if (film || !source || !flying || pathError) return source;
    const pieces = gardenFlightPieces(study, path, cyclic);
    if (pieces.length === 1 && pieces[0].key === source.key) return source;
    const client = new EngineClient();
    flightDetail.current?.close();
    flightDetail.current = new FlightDetail(
      pieces,
      (q) => client.garden(q),
      { key: source.key, result: source.result },
      () => client.dispose(),
    );
    return { ...source, detail: flightDetail.current };
  };
  // The camera a frame at a time takes: the flight's at the motion's
  // progress, or the manual view.
  const cameraFor = (time: number, repeat = reveal.repeat) =>
    flying ? cameraAt(progressAt(time, repeat, "steady")) : study.view;
  // A glide's loop is offered only when its last frame, drawn with the
  // frozen packing, camera and appearance, is its first.
  const loopRefusal = async (f: Film) => {
    if (!glide || reveal.repeat !== "loop") return null;
    const first = await patchAt(f, 0),
      last = await patchAt(f, 1);
    const props = drawing(first.result, cameraFor(0))!;
    const end = await new Promise<GardenResult>((resolve, reject) =>
      frames.current!.update(
        { garden: last.request, progress: 1 },
        (frame) => resolve(framed(last.result, frame)),
        reject,
      ),
    );
    const markup = (r: GardenResult, camera: PlotCamera) =>
      new XMLSerializer().serializeToString(
        gardenSVG({ ...props, result: r, camera }, {}),
      );
    return markupRefusal(
      markup(first.result, cameraFor(0)),
      markup(end, cameraFor(1)),
      " Back and forth returns smoothly.",
    );
  };
  const start = async () => {
    if (!canReveal || !source) return;
    const from = finished || source.time >= 1 ? 0 : source.time;
    const { duration, repeat } = reveal;
    // A camera-only flight's ends are its first and last views.
    if (flight && repeat === "loop" && !closesLoop(path)) {
      endFilm();
      setError({ message: openFlightRefusal, field: "repeat", key });
      return;
    }
    const base = prepare();
    if (!base) return;
    const frozen = { ...base, time: from };
    setFilm(frozen);
    setFinished(false);
    setPlaying(true);
    revealDrawing(view.current, playback.current);
    if (glide) {
      // Pause, a seek, Stop or an edit while the loop is checked replaces
      // this placeholder, and the glide then does not start.
      const checking = () => {};
      stopClock.current = checking;
      let refusal: string | null;
      try {
        refusal = await loopRefusal(frozen);
      } catch (e) {
        if (stopClock.current === checking) fail(e);
        return;
      }
      if (stopClock.current !== checking) return;
      if (refusal) {
        endFilm();
        setError({ message: refusal, field: "repeat", key });
        return;
      }
      stopClock.current = play<GardenResult>({
        from,
        duration: duration * 1000,
        repeat: cycles(repeat),
        lanes: [(t) => frameAt(frozen, t, repeat)],
        show: (frame, t) =>
          setFilm((f) => f && { ...f, time: t, frame, frameTime: t }),
        end: () => {
          stopClock.current = () => {};
          setPlaying(false);
          // A flight holds its last view until Stop.
          if (!flying) setFilm(undefined);
          setFinished(true);
        },
        fail,
      });
      return;
    }
    // With detail, each frame waits for its piece.
    if (frozen.detail) {
      stopClock.current = play<GardenResult>({
        from,
        duration: duration * 1000,
        repeat: cycles(repeat),
        lanes: [(t) => pieceAt(frozen, t, repeat)],
        show: (frame, t) =>
          setFilm((f) => f && { ...f, time: t, frame, frameTime: t }),
        end: () => {
          stopClock.current = () => {};
          setPlaying(false);
          // A flight holds its last view until Stop.
          if (!flying) setFilm(undefined);
          setFinished(true);
        },
        fail,
      });
      return;
    }
    stopClock.current = play<number>({
      from,
      duration: duration * 1000,
      repeat: cycles(repeat),
      redraw: true,
      lanes: [async (p) => p],
      show: (p) => setFilm((f) => f && { ...f, time: p }),
      end: () => {
        stopClock.current = () => {};
        setPlaying(false);
        // A flight holds its last view until Stop.
        if (!flying) setFilm(undefined);
        setFinished(true);
      },
      fail: () => endFilm(),
    });
  };
  const seek = async (time: number) => {
    if (!source || exporting) return;
    pause();
    setFinished(false);
    const base = prepare();
    if (!base) return;
    const frozen = { ...base, time };
    setFilm(frozen);
    if (glide || frozen.detail)
      void (glide ? frameAt(frozen, time) : pieceAt(frozen, time)).then(
        (frame) =>
          setFilm((f) =>
            f && f.time === time ? { ...f, frame, frameTime: time } : f,
          ),
        // A newer seek or Stop replaces this one without settling it; any
        // other failure ends the glide.
        fail,
      );
  };
  // Generation settings end a reveal before they change.
  const edit = (change: (s: GardenStudy) => GardenStudy) => {
    endFilm();
    setStudy(change);
  };
  // Pieces cut for a flight's route end with their film when Repeat
  // reshapes the route; other timing pauses.
  const setReveal = (change: Partial<typeof reveal>) => {
    if (film?.detail && reshapesRoute(reveal.repeat, change.repeat)) endFilm();
    else pause();
    setStudy((s) => ({
      ...s,
      reveal: { ...(s.reveal ?? defaultReveal), ...change },
    }));
  };
  // The view and glide are generation settings: an edit ends a motion.
  // Their last values are remembered for turning them on again.
  const setInversion = (change: Partial<GardenInversion>) =>
    edit((s) =>
      s.inversion ? { ...s, inversion: { ...s.inversion, ...change } } : s,
    );
  const setGlide = (change: Partial<GardenPoint>) =>
    edit((s) =>
      s.inversion
        ? {
            ...s,
            glide: { ...(s.glide ?? defaultGlide(s.inversion)), ...change },
          }
        : s,
    );
  // Key views, and the choice to fly them, end a flight before they
  // change; a loop's refusal answers the views, so a new path clears it.
  const editFlight = (change: (path: PlanarPath) => PlanarPath) => {
    setError((e) => (e.field === "repeat" ? { message: "" } : e));
    edit((s) => ({ ...s, path: change(s.path ?? defaultPlanarPath) }));
  };
  const showKey = (key: PlanarPath["keys"][number]) => {
    endFilm();
    manual(keyView(key, gardenViewFrame));
  };
  // While a flight holds the camera, nothing else moves it. A flight that
  // cannot fly, with too few or invalid views, holds the manual view.
  const flightHeld = !!film && flying && !pathError;
  const select = (i: number, typed = false) => {
    if (!result) return;
    if (!typed) setCircleDraft(undefined);
    setStudy((s) => ({
      ...s,
      selected: i >= 0 ? identity(result, i) : undefined,
    }));
    if (study.follow && i >= 0 && !flightHeld) moveTo(followView(result, i));
  };
  // Following starts by remembering the reader's view, and ends by going
  // back to it.
  const setFollow = (on: boolean) => {
    if (on) {
      setStudy((s) => ({ ...s, follow: true, viewBeforeFollow: s.view }));
      if (result && selected >= 0) moveTo(followView(result, selected));
    } else {
      const back = study.viewBeforeFollow ?? study.view;
      setStudy(({ follow: _, viewBeforeFollow: __, ...s }) => s);
      moveTo(back);
    }
  };
  const manual = (view: PlotCamera) => {
    halt();
    setStudy((s) => ({ ...s, view }));
  };
  // The camera shown: a held flight's at the drawn frame's time.
  const shownCamera =
    flightHeld && film
      ? // A frame that waits for its glide or piece keeps the camera it
        // was drawn for, so it never shows past its piece's window.
        cameraFor(
          glide || film.detail ? (film.frameTime ?? film.time) : film.time,
        )
      : study.view;
  const drawing = (
    drawn = result,
    camera = shownCamera,
  ): GardenDrawingProps | undefined =>
    drawn && {
      result: drawn,
      presentation: study.presentation,
      selected,
      camera,
      dark: theme.dark,
      scheme: theme.scheme,
      weight: study.weight,
      count,
    };
  // Exports wait for the study's packing, and an edit ends a reveal, so
  // the study's settings are the drawn packing's.
  const metadata = () => ({
    kind: "apollonian-garden",
    seed: study.seed,
    ...(split && { split: fractionText(split) }),
    curvatures: values?.record,
    depth: study.depth,
    minRadius: study.minRadius,
    units: "enclosing radius = 1",
    maxCircles: study.maxCircles,
    ...detailRecord(),
    ...viewRecord(),
    circles: result?.curvature.length,
    omitted: result?.omitted,
    stopped: result?.stopped || undefined,
    presentation: study.presentation,
    ...(selected >= 0 &&
      result && {
        selected: {
          number: selected + 1,
          ...identity(result, selected),
          generators:
            result.generation[selected] > 0
              ? result.parents[selected].map((p) => ({
                  number: p + 1,
                  ...identity(result, p),
                }))
              : [],
        },
      }),
    view: study.view,
    ...(flying && {
      camera: study.camera ?? "path",
      path,
      ...(flightHeld && { shownView: shownCamera }),
    }),
    theme: theme.dark ? "dark" : "light",
    scheme: theme.scheme,
    weight: study.weight,
    ...(film && flight && { flight: { ...flightRecord(), time: film.time } }),
    ...(film &&
      !glide &&
      !flight && {
        reveal: {
          ...revealRecord(),
          time: film.time,
          shown: count,
        },
      }),
    ...(film &&
      glide && {
        glide: { ...glideRecord(), time: film.frameTime ?? film.time },
      }),
  });
  // The view: the inversion, in model units, and how it is generated.
  const viewRecord = () =>
    study.inversion
      ? {
          inversion: {
            ...study.inversion,
            map: "w = P + ρ²(z − P)/|z − P|², P the pole (x, y) and ρ the radius",
            generated:
              "for the image: the minimum radius in drawn units, gaps reaching the window",
          },
        }
      : {};
  // The glide: its path and timing; a frame adds its time and pole.
  const glideRecord = () => ({
    from: study.inversion && { x: study.inversion.x, y: study.inversion.y },
    to: study.glide ?? (study.inversion && defaultGlide(study.inversion)),
    path: "P(p) = (1 − s)P₀ + sP₁, s = (1 − cos 2πp)/2",
    duration: reveal.duration,
    repeat: reveal.repeat,
  });
  // The detail policy and request behind the drawn packing, when detail
  // changed them; a reveal records its frozen request.
  function detailRecord() {
    const q = JSON.parse(drawnRequest() ?? shown?.key ?? key);
    const d = study.detail ? detailFor(study) : undefined;
    return {
      ...(study.detail && { detail: true }),
      ...(q.window && {
        detailRequest: {
          minRadius: q.minRadius,
          window: q.window,
          ...(q.keep && { keep: q.keep }),
          ...(d && { level: d.level, factor: d.factor }),
        },
      }),
    };
  }
  const flightRecord = () => ({
    duration: reveal.duration,
    repeat: reveal.repeat,
    membership: `every circle at every time; the camera flies the key views`,
  });
  const revealRecord = () => ({
    duration: reveal.duration,
    repeat: reveal.repeat,
    total,
    membership: revealMembership(seedCircles),
  });
  async function still(format: string, settings: Still) {
    const props = drawing();
    if (!(ready || film) || !props) return;
    const id = ++exportGeneration.current;
    try {
      await gardenStill(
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
  // Any change to what the still would show discards one being made.
  useEffect(() => {
    exportGeneration.current++;
  }, [
    key,
    count,
    film?.frameTime,
    selected,
    study.presentation,
    shownCamera,
    study.weight,
    theme.dark,
    theme.scheme,
  ]);
  // The movie freezes the packing, view and appearance when it starts;
  // only Cancel or Return discards it.
  async function movie() {
    if (!canReveal || !source) return;
    if (flight && reveal.repeat === "loop" && !closesLoop(path)) {
      setError({ message: openFlightRefusal, field: "repeat", key });
      return;
    }
    pause();
    const base = prepare();
    const props = drawing(base?.result, study.view);
    if (!base || !props) return;
    const frozen = base,
      keys = structuredClone(path),
      loops = cyclic;
    const camera = flying
      ? (p: number) => flightCamera(keys, gardenViewFrame, p, loops)
      : undefined;
    setExporting(true);
    setExportProgress(0);
    const id = ++movieGeneration.current;
    const controller = new AbortController();
    exportAbort.current = controller;
    try {
      if (glide)
        await gardenGlideMovie({
          drawing: { ...props, result: frozen.result, count: undefined },
          request: JSON.parse(frozen.key) as GardenRequest,
          pieces: frozen.detail?.pieces,
          camera,
          metadata: { ...metadata(), glide: glideRecord() },
          timing: { ...reveal },
          options: {
            format: exportState.chosen,
            fps: exportState.fps,
            settings: {
              scale: exportState.scale,
              quality: exportState.quality,
            },
            loop: exportState.loop,
          },
          signal: controller.signal,
          current: () => id === movieGeneration.current,
          progress: setExportProgress,
        });
      else
        await gardenMovie({
          drawing: { ...props, result: frozen.result, count: undefined },
          metadata: {
            ...metadata(),
            circles: frozen.result.curvature.length,
            ...(flight
              ? { flight: flightRecord() }
              : { reveal: revealRecord() }),
          },
          camera,
          flight,
          request: JSON.parse(frozen.key) as GardenRequest,
          pieces: frozen.detail?.pieces,
          reveal: { ...reveal },
          options: {
            format: exportState.chosen,
            fps: exportState.fps,
            settings: {
              scale: exportState.scale,
              quality: exportState.quality,
            },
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
      if (id === movieGeneration.current) setExporting(false);
    }
  }
  function cancelExport() {
    movieGeneration.current++;
    exportAbort.current?.abort();
    setExporting(false);
  }
  const message = scalarError
    ? `${scalarError.name}: ${scalarError.error}`
    : (activeError?.message ?? revealError);
  const title =
    scalarError?.name ??
    (activeError
      ? activeError.field
        ? labels[activeError.field]
        : undefined
      : durationError
        ? `${motionName} duration`
        : loopError
          ? "Repeat"
          : undefined);
  const [claimed, setClaimed] = useState(false);
  const claim = useCallback((_key: string, on: boolean) => setClaimed(on), []);
  const target = useMemo(
    () => ({ label: title, message, claim, touch: () => {} }),
    [title, message, claim],
  );
  const props = drawing();
  const summary = film
    ? cutoffSummary(
        film.frame ?? film.result,
        JSON.parse(drawnRequest()!),
        study.view.zoom,
        !!study.detail,
      )
    : shown &&
      cutoffSummary(
        shown.result,
        JSON.parse(shown.key),
        study.view.zoom,
        !!study.detail,
      );
  const about = result && selected >= 0 ? explain(result, selected) : undefined;
  const whole = (
    k: "depth" | "maxCircles",
    label: string,
    min: number,
    max: number,
  ) => (
    <Field
      label={label}
      help={
        k === "maxCircles"
          ? gardenHelp.maxCircles(seed.seeds)
          : gardenHelp.depth
      }
    >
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
  const artwork = (
    <div
      className="garden-view workspace-view"
      ref={view}
      data-reveal-time={film?.time}
      // The time of the frame drawn: a glide's, or a flight piece's,
      // arrives after its seek.
      data-motion-time={
        film && (glide || film.detail ? film.frameTime : film.time)
      }
      data-playing={playing || undefined}
    >
      {props ? (
        <GardenDrawing
          {...props}
          busy={
            film
              ? (glide || !!film.detail) && film.frameTime !== film.time
              : !ready
          }
          onCamera={flightHeld ? undefined : manual}
          onSelect={select}
        />
      ) : (
        <p className="garden-placeholder" role="status">
          Growing the packing…
        </p>
      )}
    </div>
  );
  const playbackControls = (
    <div
      ref={playback}
      id="garden-playback"
      className={`playback ${film || playing || exporting ? "active" : ""}`}
      role="group"
      aria-label={`${motionName} playback`}
    >
      <div className="animation-buttons">
        <button
          disabled={(!canReveal && !playing) || exporting}
          onClick={() => (playing ? pause() : start())}
          data-reserve={["Play", "Pause", "Resume"]
            .map((v) => `${v} ${motionName.toLowerCase()}`)
            .join("\n")}
        >
          {playing
            ? `Pause ${motionName.toLowerCase()}`
            : film && film.time < 1
              ? `Resume ${motionName.toLowerCase()}`
              : `Play ${motionName.toLowerCase()}`}
        </button>
        <button
          disabled={!film && !playing && !exporting && !finished}
          onClick={() => (exporting ? cancelExport() : endFilm())}
          data-reserve={`Stop ${motionName.toLowerCase()}\nCancel export`}
        >
          {exporting ? "Cancel export" : `Stop ${motionName.toLowerCase()}`}
        </button>
      </div>
      <div className="timeline">
        <Field
          label="Animation progress"
          help={glide ? gardenHelp.glideProgress : gardenHelp.progress}
          helpBeforeControl
        >
          <ProgressSlider
            progress={film?.time ?? (finished ? 1 : 0)}
            disabled={!source || exporting || playing}
            onSeek={seek}
          />
        </Field>
        <p className="note garden-reveal-status" aria-live="off">
          {durationError
            ? "—"
            : elapsed(
                (film?.time ?? (finished ? 1 : 0)) * reveal.duration,
                reveal.duration,
              )}
          {film && result && count !== undefined
            ? ` · ${formatCount(count)} of ${formatCount(total)} circles`
            : ""}
          {flying && !pathError && path.keys.length >= 2
            ? ` · ${pathLeg(path, progressAt(film?.time ?? (finished ? 1 : 0), reveal.repeat, "steady"))}`
            : ""}
          {film && !playing && film.time < 1 ? " · Paused" : ""}
        </p>
      </div>
    </div>
  );
  const experiment = (
    <Field label="Minimum radius" help={gardenHelp.minRadius}>
      <ScalarInput
        name="Minimum radius"
        value={study.minRadius}
        onChange={(v) => edit((s) => ({ ...s, minRadius: v }))}
      />
    </Field>
  );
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
              study={withOverlay(entry.study, "garden", study)}
              disabled={!valid || !(current || film) || exporting}
              busy={!ready}
              error={!claimed ? message : ""}
              backRef={back}
              onReturn={onReturn}
              control={experiment}
              drawing={artwork}
              prepared={
                current && shown
                  ? { kind: "garden", result: shown.result }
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
                  own={
                    journey.original.garden?.motion === "glide"
                      ? "Glide the pole"
                      : "Reveal the circles"
                  }
                  flight={flight}
                  onFlight={(on) =>
                    edit(({ motion: _, ...s }) => {
                      if (!on) {
                        // The stop's own motion, exactly as it opened.
                        const own = journey.original.garden?.motion;
                        return own ? { ...s, motion: own } : s;
                      }
                      // The flight is the camera.
                      const { camera: __, ...rest } = s;
                      return {
                        ...rest,
                        motion: "path",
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
                  help={gardenFlightHelp}
                  editor={
                    <ViewFlightEditor
                      path={path}
                      onChange={editFlight}
                      drawn={() => drawnKey(study.view, gardenViewFrame)}
                      onShow={showKey}
                      help={gardenFlightHelp.keys}
                      loop={reveal.repeat === "loop"}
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
      className="workspace garden"
      aria-labelledby="garden-title"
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
        eyebrow={
          <>
            Apollonian packing ·{" "}
            {values
              ? `curvatures ${values.curvatures}`
              : seed.label.split(" · ")[0].toLowerCase()}
          </>
        }
        title="The Apollonian garden"
        titleId="garden-title"
      >
        <ShareLink
          notebook="2d"
          validate={planarStudy}
          // One mode per link: the garden opens first, so a lace or curves
          // that smooth themselves would linger unopened.
          study={() => linkStudy(study)}
          disabled={!valid || !(current || film)}
        />
        <ExportImageMenu
          kind="apollonian-garden"
          revision={JSON.stringify([
            key,
            count,
            film?.frameTime,
            selected,
            study.presentation,
            study.view,
            study.weight,
            theme.dark,
            theme.scheme,
          ])}
          disabled={!(ready || (film && valid)) || playing || exporting}
          base={gardenPage}
          onSave={still}
        />
        {(!study.inversion || (result && heldByACircle(result))) && (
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
              disabled={!valid || playing || exporting}
              onClick={(e) =>
                openPhysical(e.detail === 0 ? "keyboard" : "pointer")
              }
            >
              Make physical…
            </button>
          </span>
        )}
      </WorkspaceHeader>
      <ScalarStatus.Provider value={scalarStatus}>
        <FieldErrorContext.Provider value={target}>
          <div className="workspace-body">
            <aside className="workspace-panel">
              <p className="garden-intro">
                Three tangent circles leave a curved gap that one more circle
                fits exactly. Here every gap is filled, down to a finite cutoff.
              </p>
              <p className="note garden-gestures">
                Click or tap near a circle to select it. Drag to pan; scroll or
                pinch to zoom
                {study.detail
                  ? film
                    ? `, which only enlarges the ${motionName.toLowerCase()}'s circles until it stops`
                    : ", which grows finer circles for the view"
                  : study.inversion
                    ? ", which enlarges these circles; panning fills in more of the inverted view"
                    : ", which enlarges these circles without adding any"}
                . Keys: arrows, + / −, Home.
              </p>
              <section
                className="garden-selection"
                aria-label="Selected circle"
              >
                {result && (
                  <>
                    <div className="garden-picker">
                      <Field label="Circle" help={gardenHelp.circle}>
                        <input
                          type="number"
                          min={1}
                          max={result.curvature.length}
                          value={
                            circleDraft ?? (selected >= 0 ? selected + 1 : "")
                          }
                          placeholder="None"
                          onChange={(e) => {
                            // An emptied or out-of-range entry stays as
                            // typed until it names a circle or is left.
                            setCircleDraft(e.currentTarget.value);
                            const n = e.currentTarget.valueAsNumber;
                            if (
                              Number.isInteger(n) &&
                              n >= 1 &&
                              n <= result.curvature.length
                            )
                              select(n - 1, true);
                          }}
                          onBlur={() => setCircleDraft(undefined)}
                        />
                      </Field>
                      <div
                        className="garden-step"
                        role="group"
                        aria-label="Step through circles"
                      >
                        <button
                          type="button"
                          disabled={selected === 0}
                          onClick={() =>
                            select(selected < 0 ? 0 : selected - 1)
                          }
                          aria-label="Previous circle"
                        >
                          ‹ Previous
                        </button>
                        <button
                          type="button"
                          disabled={selected === result.curvature.length - 1}
                          onClick={() => select(selected + 1)}
                          aria-label="Next circle"
                        >
                          Next ›
                        </button>
                        <button
                          type="button"
                          disabled={selected < 0 && !study.selected}
                          onClick={() => {
                            setCircleDraft(undefined);
                            setStudy((s) => ({
                              ...s,
                              selected: undefined,
                            }));
                          }}
                        >
                          Clear selection
                        </button>
                      </div>
                    </div>
                    <div className="garden-follow">
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={!!study.follow}
                          onChange={(e) => setFollow(e.target.checked)}
                        />
                        Follow selection
                      </label>
                      <HelpToggle
                        topic="following the selection"
                        help={followHelp}
                      />
                    </div>
                    <HelpText help={followHelp}>{gardenHelp.follow}</HelpText>
                    {about ? (
                      <div className="garden-about">
                        <h3>{circleName(selected)}</h3>
                        <p className="garden-facts">{about.facts}</p>
                        {viewFacts(result, selected) && (
                          <p className="garden-facts">
                            {viewFacts(result, selected)}
                          </p>
                        )}
                        <p>{about.text}</p>
                        {result.generation[selected] > 0 && (
                          <div
                            className="garden-generators"
                            role="group"
                            aria-label="Generating circles"
                          >
                            {result.parents[selected].map((p) => (
                              <button
                                key={p}
                                type="button"
                                onClick={() => select(p)}
                              >
                                {describeCircle(result, p)}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="note">
                        {study.selected
                          ? "The selected circle lies beyond the current cutoffs."
                          : "No circle selected."}
                      </p>
                    )}
                  </>
                )}
              </section>
              <Field label="Presentation" help={gardenHelp.presentation}>
                <select
                  value={study.presentation}
                  onChange={(e) => {
                    const presentation = e.currentTarget
                      .value as GardenPresentation;
                    setStudy((s) => ({ ...s, presentation }));
                  }}
                >
                  <option value="complete">Complete packing</option>
                  <option value="selected">
                    Selected circle and its generators
                  </option>
                </select>
              </Field>
              {study.presentation === "selected" && selected < 0 && (
                <p className="note">
                  Select a circle to see the three that generated it; until then
                  only the enclosing circle is drawn.
                </p>
              )}
              <h3 className="garden-section">View</h3>
              <div className="garden-follow">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={!!study.inversion}
                    disabled={exporting}
                    onChange={(e) => {
                      const on = e.target.checked;
                      // A flight is kept; a glide needs the view.
                      edit(({ inversion: _, motion, ...s }) => {
                        const kept = motion === "path" ? { motion } : {};
                        return on
                          ? {
                              ...s,
                              ...kept,
                              inversion: {
                                ...(lastInversion.current ?? defaultInversion),
                              },
                              ...(!kept.motion &&
                                lastMotion.current && { motion: "glide" }),
                            }
                          : { ...s, ...kept };
                      });
                    }}
                  />
                  Invert in a circle
                </label>
                <HelpToggle topic="the inversion" help={inversionHelp} />
              </div>
              <HelpText help={inversionHelp}>{gardenHelp.invert}</HelpText>
              {study.inversion && (
                <fieldset disabled={exporting} className="garden-inversion">
                  <div className="pair">
                    <Field label="Pole x" help={gardenHelp.poleX}>
                      <ScalarInput
                        name="Pole x"
                        value={study.inversion.x}
                        onChange={(x) => setInversion({ x })}
                      />
                    </Field>
                    <Field label="Pole y" help={gardenHelp.poleY}>
                      <ScalarInput
                        name="Pole y"
                        value={study.inversion.y}
                        onChange={(y) => setInversion({ y })}
                      />
                    </Field>
                  </div>
                  <Field
                    label="Inversion radius"
                    help={gardenHelp.inversionRadius}
                  >
                    <ScalarInput
                      name="Inversion radius"
                      value={study.inversion.radius}
                      onChange={(radius) => setInversion({ radius })}
                    />
                  </Field>
                  <button
                    type="button"
                    disabled={!invertIn}
                    onClick={() => invertIn && setInversion(invertIn)}
                  >
                    Invert in the selected circle
                  </button>
                  <p className="note garden-invert-note">
                    {gardenHelp.invertIn}
                  </p>
                </fieldset>
              )}
              <h3 className="garden-section">Motion</h3>
              <Field
                label="Motion"
                help={flight ? gardenFlightHelp.motion : gardenHelp.motion}
              >
                <select
                  value={glide ? "glide" : flight ? "path" : "reveal"}
                  disabled={exporting}
                  onChange={(e) => {
                    const next = e.currentTarget.value;
                    if (next !== "path") lastMotion.current = next === "glide";
                    edit(({ motion: _, ...s }) => {
                      if (next === "glide")
                        return {
                          ...s,
                          motion: "glide",
                          glide: s.glide ?? defaultGlide(s.inversion!),
                        };
                      if (next !== "path") return s;
                      // The flight is the camera.
                      const { camera: __, ...rest } = s;
                      return {
                        ...rest,
                        motion: "path",
                        path: s.path ?? defaultPlanarPath,
                      };
                    });
                  }}
                >
                  <option value="reveal">Reveal the circles</option>
                  <option value="glide" disabled={!study.inversion}>
                    Glide the pole
                  </option>
                  <option value="path">Fly through key views</option>
                </select>
              </Field>
              {!flight && (
                <Field label="Animation camera" help={gardenFlightHelp.camera}>
                  <select
                    value={study.camera ?? "hold"}
                    disabled={exporting}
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
                <fieldset disabled={exporting} className="garden-flight">
                  <ViewFlightEditor
                    path={path}
                    onChange={editFlight}
                    drawn={() => drawnKey(study.view, gardenViewFrame)}
                    onShow={showKey}
                    help={gardenFlightHelp.keys}
                    loop={reveal.repeat === "loop"}
                    problem={pathError}
                  />
                </fieldset>
              )}
              {glide && (
                <fieldset disabled={exporting} className="garden-glide">
                  <div className="pair">
                    <Field label="Far pole x" help={gardenHelp.farX}>
                      <ScalarInput
                        name="Far pole x"
                        value={farPole!.x}
                        onChange={(x) => setGlide({ x })}
                      />
                    </Field>
                    <Field label="Far pole y" help={gardenHelp.farY}>
                      <ScalarInput
                        name="Far pole y"
                        value={farPole!.y}
                        onChange={(y) => setGlide({ y })}
                      />
                    </Field>
                  </div>
                </fieldset>
              )}
              <fieldset disabled={exporting} className="garden-reveal">
                <div className="pair">
                  <Field
                    label={`${motionName} duration`}
                    help={
                      glide ? gardenHelp.glideDuration : gardenHelp.duration
                    }
                  >
                    <input
                      type="number"
                      min={0.1}
                      max={3600}
                      step="any"
                      value={
                        Number.isNaN(reveal.duration) ? "" : reveal.duration
                      }
                      onChange={(e) =>
                        setReveal({
                          duration: e.currentTarget.valueAsNumber,
                        })
                      }
                    />
                  </Field>
                  <Field
                    label="Repeat"
                    help={glide ? gardenHelp.glideRepeat : gardenHelp.repeat}
                  >
                    <select
                      value={reveal.repeat}
                      onChange={(e) =>
                        setReveal({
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
                <MotionExportSettings
                  state={exportState}
                  id="garden-export-settings"
                  cyclic={cycles(reveal.repeat)}
                  disclosure={exportSection}
                />
              </fieldset>
              <button
                className="animation-export"
                disabled={
                  !canReveal ||
                  exportState.formats?.[exportState.chosen] !== "yes" ||
                  Math.ceil(reveal.duration * exportState.fps) > 7200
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
              <h3 className="garden-section">Seed and cutoffs</h3>
              <Field label="Seed" help={gardenHelp.seed}>
                <select
                  value={study.seed}
                  onChange={(e) => {
                    const next = seedOf(e.currentTarget.value);
                    setCircleDraft(undefined);
                    // Another packing: the selection's identity names
                    // a circle of this one only. A seed with a
                    // parameter takes the one last entered here, or its
                    // initial value.
                    edit(({ selected: _, split: __, ...s }) => ({
                      ...s,
                      seed: next.id,
                      maxCircles: Math.max(s.maxCircles, next.seeds),
                      ...(next.family && {
                        split: lastSplit.current ?? next.family.initial,
                      }),
                    }));
                  }}
                >
                  {gardenSeeds.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </Field>
              {seed.note && (
                <p className="note garden-seed-note">{seed.note}</p>
              )}
              {seed.family && (
                <>
                  <Field label={seed.family.label} help={seed.family.help}>
                    <ScalarInput
                      name={seed.family.label}
                      value={study.split ?? seed.family.initial}
                      onChange={(v) =>
                        // Another member is another packing; the same
                        // fraction keeps the selection.
                        seedOf(seedNow.current).family &&
                        edit(({ selected, ...s }) => {
                          const was = splitOf(s),
                            now = splitOf({ ...s, split: v });
                          const same =
                            !!was &&
                            !!now &&
                            was[0] === now[0] &&
                            was[1] === now[1];
                          return {
                            ...s,
                            ...(same && selected && { selected }),
                            split: v,
                          };
                        })
                      }
                    />
                  </Field>
                  {split && values && !splitFailed && (
                    <p className="note garden-seed-note">
                      Exactly {fractionText(split)} · curvatures{" "}
                      {values.curvatures}
                    </p>
                  )}
                </>
              )}
              {experiment}
              <div className="pair">
                {whole("depth", "Depth", 0, gardenLimits.depth)}
                {whole(
                  "maxCircles",
                  "Circle limit",
                  seed.seeds,
                  gardenLimits.circles,
                )}
              </div>
              <div className="garden-follow">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={!!study.detail}
                    onChange={(e) => {
                      const on = e.target.checked;
                      edit(({ detail: _, ...s }) =>
                        on ? { ...s, detail: true } : s,
                      );
                    }}
                  />
                  Finer circles when zoomed in
                </label>
                <HelpToggle topic="zoom detail" help={detailHelp} />
              </div>
              <HelpText help={detailHelp}>{gardenHelp.detail}</HelpText>
              <p
                className="note garden-summary"
                data-current={current || undefined}
                data-frozen={film ? true : undefined}
              >
                {summary ? (
                  <>
                    {summary.text}
                    {summary.stopped && (
                      <>
                        {" "}
                        <strong className="garden-stopped">
                          {summary.stopped}
                        </strong>
                      </>
                    )}
                  </>
                ) : (
                  "Generating…"
                )}
              </p>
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
                        // The constant parser's worker may have failed too.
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
            <section className="workspace-stage" aria-label="The packing">
              <div className="workspace-figure">
                {artwork}
                <div className="workspace-notes">
                  <div className="workspace-view-row">
                    <div className="legend garden-legend">
                      <LegendEntries
                        entries={[
                          {
                            key: "base",
                            shown: true,
                            content: (
                              <>
                                <span className="base-dot" />
                                Circles
                              </>
                            ),
                          },
                          {
                            key: "generators",
                            shown:
                              selected > 0 && !!result?.generation[selected],
                            content: (
                              <>
                                <span className="base-dot garden-thick" />
                                Generators
                              </>
                            ),
                          },
                          {
                            key: "selected",
                            shown: selected >= 0,
                            content: (
                              <>
                                <span className="derived-dot" />
                                Selected
                              </>
                            ),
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
