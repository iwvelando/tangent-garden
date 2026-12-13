import {
  count as formatCount,
  elapsed,
  liveReadout,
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
  CheckSetting,
  Field,
  FieldErrorContext,
  HelpText,
  HelpToggle,
  useHelp,
} from "../Field";
import { useCameraMove } from "../camera-move";
import { LatestSession } from "../latest-session";
import { planarStudy, type PlotCamera } from "../planar-link";
import {
  ScalarInput,
  ScalarStatus,
  type ScalarDraft,
  type ScalarState,
} from "../ScalarInput";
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
  FlightDetail,
  flightError,
  flightHelp,
  flown,
  keyView,
  loopRefusal as openFlightRefusal,
  reshapesRoute,
} from "../view-flight";
import { ViewFlightEditor } from "../ViewFlightEditor";
import type { LaceEntry } from "./Context";
import { LaceDrawing, type LaceDrawingProps } from "./Drawing";
import { laceLoopRefusal, laceMovie, laceStill } from "./export";
import {
  addressOf,
  addressText,
  centered,
  cutoffSummary,
  defaultLace,
  defaultLaceMotion,
  explain,
  followView,
  indexOf,
  isIdentity,
  laceHelp,
  laceLimits,
  tilingHelp,
  lacePage,
  laceFlightPieces,
  laceRequest,
  laceScale,
  laceViewFrame,
  motifSize,
  movedResult,
  studyLoop,
  neighbors,
  sideName,
  studyMotif,
  tileName,
  type LaceFrame,
  type LaceFrameRequest,
  type LaceIsometry,
  type LacePresentation,
  type LaceRequest,
  type LaceResult,
  type LaceStudy,
  type LaceStudyMotion,
} from "./model";
import { laceTilings, tilingOf, type LaceTilingId } from "./tilings";
import {
  defaultPhysical,
  frozenSource,
  physicalLabel,
  physicalProblem,
  studyLines,
  type LacePhysical,
} from "./physical";
import { PhysicalWorkshop } from "./Workshop";
import { laceMotifs, motifOf } from "./motifs";
import "../garden/garden.css";
import "./lace.css";

const labels: Record<string, string> = {
  depth: "Depth",
  maxTiles: "Tile limit",
  starPoint: "Star point",
  tiling: "Tiling",
  "isometry.offset": "Offset",
  "isometry.direction": "Direction",
  "isometry.rotation": "Rotation",
  "motion.offset": "Farthest offset",
  "motion.orbits": "Orbits",
  "motion.turns": "Turns",
};
// A motion frozen while it plays, is paused or seeks: the static patch it
// moves and the request that made it, where its timeline stands from 0 to
// 1, and the moved patch drawn, with the time it is for. Generation and
// path edits end it.
type Film = {
  source: LaceResult;
  key: string;
  request: LaceRequest;
  time: number;
  frame?: LaceResult;
  frameTime?: number;
  // A flight with detail: its pieces, each refined to its own frames.
  detail?: FlightDetail<LaceRequest, LaceResult>;
};
// The camera flight's help: the lace holds still while it flies.
const laceFlightHelp = flightHelp("The lace holds still.");
const pathOf = ({ offset, orbits, turns }: LaceStudyMotion) => ({
  offset,
  orbits,
  turns,
});

export function LacePreview({
  entry,
  onReturn,
  onDrawLoop,
  journey,
}: {
  entry: LaceEntry;
  journey?: OverlayGuide;
  onReturn: (via: "keyboard" | "pointer") => void;
  // Opens Draw a loop to redraw the loop motif, handing it the lace as it
  // stands, to come back to.
  onDrawLoop?: (study: LaceStudy, via: "keyboard" | "pointer") => void;
}) {
  const theme = useTheme(),
    dialog = useRef<HTMLDialogElement>(null),
    back = useRef<HTMLButtonElement>(null),
    quiet = useQuietFocus(dialog);
  const [study, setStudy] = useState<LaceStudy>(() =>
    structuredClone(entry.study.lace ?? defaultLace),
  );
  const prepared =
    journey?.prepared?.kind === "lace" ? journey.prepared : undefined;
  // The result shown and the generation settings it answers.
  const [shown, setShown] = useState<
    { key: string; result: LaceResult } | undefined
  >(
    () =>
      prepared && {
        key: JSON.stringify(laceRequest(study)),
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
    detailHelp = useHelp();
  // The tile number as typed, while it is being typed.
  const [tileDraft, setTileDraft] = useState<string>();
  // Asking again after a failure that names no field, such as a timeout.
  const [attempt, setAttempt] = useState(0);
  const scalarClient = useRef<EngineClient | null>(null),
    generation = useRef(0),
    jobs = useRef(new Set<Promise<void>>());
  const session = useRef<LatestSession<LaceRequest, LaceResult> | null>(null);
  // The motion's frames: one request at a time and one replaceable intent,
  // on a worker that keeps the one frozen patch it moves.
  const frames = useRef<LatestSession<LaceFrameRequest, LaceFrame> | null>(
    null,
  );
  // A flight's detail pieces (laceFlightPieces), on a worker of their own,
  // which Stop and edits close.
  const flightDetail = useRef<
    FlightDetail<LaceRequest, LaceResult> | undefined
  >(undefined);
  const exportGeneration = useRef(0);
  const key = JSON.stringify(laceRequest(study));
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
  const exportSection = useDisclosure("lace-export");
  // The plaque workshop's frozen source while it is open: a link may
  // open the lace in it. Its settings live in the study, its entries'
  // raw text here, so returning and reopening keeps both.
  const [workshop, setWorkshop] = useState<LaceRequest | undefined>(() => {
    const lace = entry.study.lace;
    return lace?.physical?.open ? frozenSource(laceRequest(lace)) : undefined;
  });
  const workshopText = useRef(new Map<string, ScalarDraft>());
  const workshopEntry = useRef<HTMLButtonElement>(null);
  const leftWorkshop = useRef(false);
  const view = useRef<HTMLDivElement>(null),
    playback = useRef<HTMLDivElement>(null);
  // While a motion is frozen, its frame is drawn, or its static patch
  // until the first frame arrives; otherwise the shown result.
  const result = film ? (film.frame ?? film.source) : shown?.result;
  const motion = study.motion ?? defaultLaceMotion;
  const isometry = study.isometry ?? centered;
  // A key-view flight: the camera alone over the static patch, or beside
  // the isometry's motion, at the motion's progress.
  const path = study.path ?? defaultPlanarPath;
  const flight = motion.mode === "path";
  const flying = flown(motion.mode, study.camera);
  const cyclic = motion.repeat === "loop";
  const pathError = flying ? flightError(path) : null;
  const cameraAt = (p: number) => flightCamera(path, laceViewFrame, p, cyclic);
  const durationError =
    !Number.isFinite(motion.duration) ||
    motion.duration < 0.1 ||
    motion.duration > 3600
      ? "Duration must be 0.1–3,600 seconds."
      : "";
  // Whole-number fields are checked here, as the worker would, so the
  // refusal names the field without a round trip; the farthest offset's
  // range too, so a path Go would refuse is never played.
  const countError = !Number.isInteger(study.depth)
    ? { field: "depth", message: "Enter a whole number." }
    : !Number.isInteger(study.maxTiles)
      ? { field: "maxTiles", message: "Enter a whole number." }
      : undefined;
  const motionError = flight
    ? undefined
    : !Number.isFinite(motion.offset) ||
        motion.offset < 0 ||
        motion.offset > laceLimits.offset
      ? {
          field: "motion.offset",
          message: `farthest offset must be 0–${laceLimits.offset}`,
        }
      : (["orbits", "turns"] as const)
          .map((k) =>
            !Number.isInteger(motion[k])
              ? { field: `motion.${k}`, message: "Enter a whole number." }
              : Math.abs(motion[k]) > laceLimits.turns
                ? {
                    field: `motion.${k}`,
                    message: `${k} must be −${laceLimits.turns}–${laceLimits.turns}`,
                  }
                : undefined,
          )
          .find(Boolean);
  const scalarError = Object.values(scalars).find((s) => s.error);
  const scalarPending = Object.values(scalars).some((s) => s.pending);
  const activeError =
    countError ??
    (error.message && error.key === key
      ? { field: error.field, message: error.message }
      : undefined);
  const valid = !activeError && !scalarError && !scalarPending;
  const ready = valid && current;
  const selected = result ? indexOf(result, study.selected) : -1;
  const tiling = tilingOf(study.tiling);
  const motif = studyMotif(study);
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
      (client, q: LaceRequest) => client.lace(q),
    );
    frames.current = new LatestSession(
      () => new EngineClient(),
      (client, f: LaceFrameRequest) => client.laceFrame(f),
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
    const request = laceRequest(study);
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
    scale: laceScale,
  });
  // The motion's clock. Pause keeps the frozen patch, its time and its
  // frame; Stop and any edit to generation or the path end it and restore
  // the static drawing.
  const pause = () => {
    stopClock.current();
    stopClock.current = () => {};
    setPlaying(false);
  };
  // Opening the workshop freezes the lace's source; returning keeps the
  // settings, drops whether it is open, and focuses its entry again.
  const openWorkshop = () => {
    setStudy((s) => ({
      ...s,
      physical: {
        ...(s.physical ?? defaultPhysical(studyLines(s))),
        open: true,
      },
    }));
    setWorkshop(frozenSource(laceRequest(study)));
  };
  const closeWorkshop = () => {
    setStudy((s) => {
      if (!s.physical) return s;
      const { open: _, ...physical } = s.physical;
      return { ...s, physical };
    });
    leftWorkshop.current = true;
    setWorkshop(undefined);
  };
  // The header's return follows: into the workshop, it goes back to the
  // lace; out of it, focus returns to the entry.
  useLayoutEffect(() => {
    if (workshop) {
      quiet.quiet();
      back.current?.focus();
      return;
    }
    if (!leftWorkshop.current) return;
    leftWorkshop.current = false;
    quiet.quiet();
    workshopEntry.current?.focus();
  }, [workshop]);
  // A workshop field left empty or unreadable holds the link. Closed, the
  // workshop cannot show it under its control, so the lace names it.
  const physicalHeld = study.physical && physicalProblem(study.physical);
  const physicalInvalid = !!physicalHeld;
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
  // The patch a motion freezes: the frozen one, or the current result.
  const source: Film | undefined =
    film ??
    (ready && shown
      ? {
          source: shown.result,
          key: shown.key,
          request: laceRequest(study),
          time: 0,
        }
      : undefined);
  // Pending constants wait, as does a paused motion's Resume.
  const canPlay =
    !!source &&
    valid &&
    !durationError &&
    !motionError &&
    !pathError &&
    !exporting;
  // The patch a session freezes: the frozen one, or the shown result,
  // which a flight with detail draws from its pieces instead, each asked
  // for when a frame first needs it. A flight without its views has none.
  const prepare = (): Film | undefined => {
    if (film || !source || !flying || pathError) return source;
    const pieces = laceFlightPieces(
      study,
      path,
      cyclic,
      motion.mode !== "path",
    );
    if (pieces.length === 1 && pieces[0].key === source.key) return source;
    const client = new EngineClient();
    flightDetail.current?.close();
    flightDetail.current = new FlightDetail(
      pieces,
      (q) => client.lace(q),
      { key: source.key, result: source.source },
      () => client.dispose(),
    );
    return { ...source, detail: flightDetail.current };
  };
  // The patch a frame at progress p is drawn from, and its request.
  const patchAt = (f: Film, p: number) =>
    f.detail ? f.detail.at(p) : { request: f.request, result: f.source };
  // The camera a frame at a time takes: the flight's at the motion's
  // progress, or the manual view.
  const cameraFor = (time: number, path: LaceStudyMotion) =>
    flying ? cameraAt(progressAt(time, path.repeat, "steady")) : study.view;
  // The frame at a time on the timeline. The motion starts and ends at the
  // static patch exactly (Go returns the start's isometry at progress 0
  // and 1), so those times need no request.
  const frameAt = async (f: Film, path: LaceStudyMotion, time: number) => {
    const progress = progressAt(time, path.repeat, "steady");
    const { request, result } = await patchAt(f, progress);
    // A camera-only flight moves nothing: every frame is its piece's patch.
    if (path.mode === "path" || progress === 0 || progress === 1) return result;
    return new Promise<LaceResult>((resolve, reject) =>
      frames.current!.update(
        { lace: request, motion: pathOf(path), progress },
        (frame) => resolve(movedResult(result, frame)),
        reject,
      ),
    );
  };
  // A loop is offered only when its last frame, drawn with the frozen
  // tiles, camera, layers and appearance, is its first.
  const loopRefusal = async (f: Film, path: LaceStudyMotion) => {
    if (path.repeat !== "loop") return null;
    // A camera-only flight's ends are its first and last views.
    if (path.mode === "path" && !closesLoop(study.path ?? defaultPlanarPath))
      return openFlightRefusal;
    const first = await patchAt(f, 0),
      last = await patchAt(f, 1);
    const props = drawing(first.result, cameraFor(0, path))!;
    const end =
      path.mode === "path"
        ? last.result
        : await new Promise<LaceResult>((resolve, reject) =>
            frames.current!.update(
              { lace: last.request, motion: pathOf(path), progress: 1 },
              (frame) => resolve(movedResult(last.result, frame)),
              reject,
            ),
          );
    return laceLoopRefusal(props, {
      ...props,
      result: end,
      camera: cameraFor(1, path),
    });
  };
  const start = async () => {
    if (!canPlay || !source) return;
    const from = finished || source.time >= 1 ? 0 : source.time;
    const base = prepare();
    if (!base) return;
    const frozen: Film = { ...base, time: from };
    const path = { ...motion };
    setFilm(frozen);
    setFinished(false);
    setPlaying(true);
    revealDrawing(view.current, playback.current);
    let refusal: string | null;
    try {
      refusal = await loopRefusal(frozen, path);
    } catch (e) {
      fail(e);
      return;
    }
    if (refusal) {
      endFilm();
      setError({ message: refusal, field: "repeat", key });
      return;
    }
    stopClock.current = play<LaceResult>({
      from,
      duration: path.duration * 1000,
      repeat: cycles(path.repeat),
      lanes: [(t) => frameAt(frozen, path, t)],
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
  };
  const seek = async (time: number) => {
    if (!source || exporting) return;
    pause();
    setFinished(false);
    const base = prepare();
    if (!base) return;
    const frozen = { ...base, time };
    setFilm(frozen);
    void frameAt(frozen, motion, time).then(
      (frame) =>
        setFilm((f) =>
          f && f.time === time ? { ...f, frame, frameTime: time } : f,
        ),
      // A newer seek or Stop replaces this one without settling it; any
      // other failure ends the motion.
      fail,
    );
  };
  // Generation settings, the static isometry and the motion's path end a
  // motion before they change; its timing pauses it.
  const edit = (change: (s: LaceStudy) => LaceStudy) => {
    endFilm();
    setStudy(change);
  };
  const setIsometry = (change: Partial<LaceIsometry>) =>
    edit((s) => ({
      ...s,
      isometry: { ...(s.isometry ?? centered), ...change },
    }));
  const setPath = (change: Partial<LaceStudyMotion>) =>
    edit((s) => ({
      ...s,
      motion: { ...(s.motion ?? defaultLaceMotion), ...change },
    }));
  // Pieces cut for a flight's route end with their film when Repeat
  // reshapes the route; other timing pauses.
  const setTiming = (change: Partial<LaceStudyMotion>) => {
    if (film?.detail && reshapesRoute(motion.repeat, change.repeat)) endFilm();
    else pause();
    setStudy((s) => ({
      ...s,
      motion: { ...(s.motion ?? defaultLaceMotion), ...change },
    }));
  };
  // Key views, and the choice to fly them, end a flight before they change.
  // A loop's refusal answers the views, so a new path clears it.
  const editFlight = (change: (path: PlanarPath) => PlanarPath) => {
    setError((e) => (e.field === "repeat" ? { message: "" } : e));
    edit((s) => ({ ...s, path: change(s.path ?? defaultPlanarPath) }));
  };
  const showKey = (key: PlanarPath["keys"][number]) => {
    endFilm();
    manual(keyView(key, laceViewFrame));
  };
  // While a flight holds the camera, nothing else moves it. A flight that
  // cannot fly, with too few or invalid views, holds the manual view.
  const flightHeld = !!film && flying && !pathError;
  const select = (i: number, typed = false) => {
    if (!result) return;
    if (!typed) setTileDraft(undefined);
    setStudy((s) => ({
      ...s,
      selected: i >= 0 ? addressOf(result, i) : undefined,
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
      ? cameraFor(film.frameTime ?? film.time, motion)
      : study.view;
  const drawing = (
    drawn = result,
    camera = shownCamera,
  ): LaceDrawingProps | undefined =>
    drawn && {
      result: drawn,
      edges: study.edges,
      motif: study.motif,
      presentation: study.presentation,
      selected,
      camera,
      dark: theme.dark,
      scheme: theme.scheme,
      weight: study.weight,
    };
  // The detail policy and request behind the drawn patch, when detail
  // changed them; a motion records its frozen request.
  function detailRecord() {
    const drawn =
      film?.detail && film.frameTime !== undefined
        ? film.detail.keyAt(progressAt(film.frameTime, motion.repeat, "steady"))
        : film?.key;
    const q: LaceRequest = JSON.parse(drawn ?? shown?.key ?? key);
    if (!q.window || !q.minRadius)
      return { ...(study.detail && { detail: true }) };
    // The drawn request's own level, which the zoom may since have left
    // during a motion: its minimum radius is the tiling's detail radius
    // over laceScale · 2^(level/2) (laceDetailView).
    const level = Math.round(
      2 *
        Math.log2(tilingOf(q.tiling).detailRadius / (laceScale * q.minRadius)),
    );
    return {
      ...(study.detail && { detail: true }),
      detailRequest: {
        minRadius: q.minRadius,
        window: q.window,
        level,
        factor: 2 ** (level / 2),
      },
    };
  }
  const metadata = () => ({
    kind: "hyperbolic-lace",
    tiling: `{${tiling.p},${tiling.q}}`,
    model: "Poincaré disk",
    metric: "ds² = 4|dz|²/(1 − |z|²)², curvature −1",
    units: "rim radius = 1",
    depth: study.depth,
    maxTiles: study.maxTiles,
    // The star as before other motifs; another motif by its own size, and
    // the loop by its terms too.
    ...(motif.id === "star"
      ? { starPoint: study.starPoint }
      : { motifKind: motif.id, [motif.field]: motifSize(study, motif) }),
    ...(motif.drawn && { loopTerms: studyLoop(study) }),
    tiles: result?.center.length,
    omitted: result?.omitted,
    stopped: result?.stopped || undefined,
    ...detailRecord(),
    finite: result
      ? `A finite patch of an infinite tiling: ${result.center.length} tiles within ${Math.max(0, ...result.depth)} reflections of the center tile. The rim is the disk's boundary at infinity; no tile reaches it.`
      : undefined,
    edges: study.edges,
    motif: study.motif,
    presentation: study.presentation,
    ...(selected >= 0 &&
      result && {
        selected: {
          number: selected + 1,
          address: addressOf(result, selected),
          depth: result.depth[selected],
          reversed: result.reversed[selected],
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
    ...(!isIdentity(study.isometry) && {
      isometry: { ...isometry, coverage: (film?.source ?? result)?.coverage },
    }),
    ...(film && {
      motion: {
        ...motionRecord(),
        time: film.frameTime ?? film.time,
        isometry: result?.isometry,
        coverage: result?.coverage,
      },
    }),
  });
  // The motion's definition, as a still of a frame and a movie record it.
  const motionRecord = () =>
    flight
      ? {
          mode: "path",
          duration: motion.duration,
          repeat: motion.repeat,
          membership: `the same ${source?.source.center.length ?? 0} tiles at every time, unmoved; the camera flies the key views`,
        }
      : isometryRecord();
  const isometryRecord = () => ({
    start: isometry,
    farthestOffset: motion.offset,
    orbits: motion.orbits,
    turns: motion.turns,
    duration: motion.duration,
    repeat: motion.repeat,
    isometry:
      "T(z) = e^{iθ}(z − a)/(1 − āz), a = offset·e^{i·direction}, θ = rotation",
    path: "offset (1 − s)·start + s·farthest with s = (1 − cos 2πp)/2; direction + 2π·orbits·p; rotation + 2π·turns·p",
    membership: `the same ${source?.source.center.length ?? 0} tiles at every time; the camera ${flying ? "flies the key views" : "holds"}`,
  });
  async function still(format: string, settings: Still) {
    const props = drawing();
    if (!(ready || (film && valid)) || !props) return;
    const id = ++exportGeneration.current;
    try {
      await laceStill(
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
  // The movie freezes the patch, motion, view and appearance when it
  // starts; only Cancel or Return discards it.
  async function movie() {
    if (!canPlay || !source) return;
    pause();
    const base = prepare();
    const props = drawing(base?.source);
    if (!base || !props) return;
    const path = { ...motion };
    const frozen = { ...base };
    const keys = structuredClone(study.path ?? defaultPlanarPath),
      loops = path.repeat === "loop";
    setExporting(true);
    setExportProgress(0);
    const id = ++movieGeneration.current;
    const controller = new AbortController();
    exportAbort.current = controller;
    try {
      const refusal = await loopRefusal(frozen, path);
      if (refusal) throw new Error(refusal);
      await laceMovie({
        drawing: props,
        request: frozen.request,
        pieces: frozen.detail?.pieces,
        motion: path,
        camera: flying
          ? (p) => flightCamera(keys, laceViewFrame, p, loops)
          : undefined,
        metadata: { ...metadata(), motion: motionRecord() },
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
    selected,
    study.edges,
    study.motif,
    study.presentation,
    shownCamera,
    study.weight,
    theme.dark,
    theme.scheme,
  ]);
  // Any change to what the still would show discards one being made.
  useEffect(() => {
    exportGeneration.current++;
  }, [drawn]);
  const held =
    !workshop && physicalHeld
      ? {
          title: `${physicalLabel(physicalHeld.field, study.physical!)} in Make physical`,
          message: physicalHeld.message,
        }
      : undefined;
  const message = scalarError
    ? `${scalarError.name}: ${scalarError.error}`
    : (activeError?.message ??
      motionError?.message ??
      (durationError || (held?.message ?? "")));
  const errorField = activeError
    ? activeError.field
    : (motionError?.field ?? (durationError ? "duration" : undefined));
  const title =
    scalarError?.name ??
    (errorField === "duration"
      ? "Duration"
      : errorField === "repeat"
        ? "Repeat"
        : errorField === "size"
          ? motif.size
          : // The loop's terms have no field of their own here: a refusal
            // of them names the motif that carries them.
            errorField === "loop" || errorField?.startsWith("loop.")
            ? motif.label
            : errorField
              ? labels[errorField]
              : message === held?.message
                ? held?.title
                : undefined);
  const [claimed, setClaimed] = useState(false);
  const claim = useCallback((_key: string, on: boolean) => setClaimed(on), []);
  const target = useMemo(
    () => ({ label: title, message, claim, touch: () => {} }),
    [title, message, claim],
  );
  const props = drawing();
  // The summary describes the drawn patch: a frame's coverage as it moves.
  // A motion's request is the one it froze, with its view's detail.
  const drawnRequest: LaceRequest | undefined =
    film || shown ? JSON.parse(film?.key ?? shown!.key) : undefined;
  const viewed = !!drawnRequest?.window;
  const summary = film
    ? cutoffSummary(result!, drawnRequest!, shownCamera.zoom)
    : shown && cutoffSummary(shown.result, drawnRequest!, study.view.zoom);
  const time = film?.time ?? (finished ? 1 : 0);
  const drawnIsometry = result?.isometry ?? isometry;
  const about =
    result && selected >= 0
      ? explain(result, selected, !!film, viewed)
      : undefined;
  // A detailed view's tile numbers count its own tiles.
  const nameOf = (i: number) => tileName(i) + (viewed ? " of this view" : "");
  // The tiling's own help for its rings and star.
  const ofTiling = tilingHelp(tiling);
  const around = result && selected >= 0 ? neighbors(result, selected) : [];
  const whole = (
    k: "depth" | "maxTiles",
    label: string,
    min: number,
    max: number,
  ) => (
    <Field label={label} help={k === "depth" ? ofTiling.depth : laceHelp[k]}>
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
  // The motion's whole-number counts, which are path settings.
  const whole2 = (k: "orbits" | "turns", label: string) => (
    <Field label={label} help={laceHelp[k]}>
      <input
        type="number"
        min={-laceLimits.turns}
        max={laceLimits.turns}
        value={Number.isNaN(motion[k]) ? "" : motion[k]}
        onChange={(e) => {
          const value = e.currentTarget.valueAsNumber;
          setPath({ [k]: value });
        }}
      />
    </Field>
  );
  const layer = (k: "edges" | "motif", label: string) => (
    <CheckSetting
      label={label}
      topic={label}
      checked={study[k]}
      onChange={(on) => setStudy((s) => ({ ...s, [k]: on }))}
      help={laceHelp[k]}
    />
  );
  const artwork = (
    <div
      ref={view}
      className="garden-view workspace-view"
      data-motion-time={film?.frameTime}
    >
      {props ? (
        <LaceDrawing
          {...props}
          busy={film ? film.frameTime !== film.time : !ready}
          onCamera={flightHeld ? undefined : manual}
          onSelect={select}
        />
      ) : (
        <p className="garden-placeholder" role="status">
          Reflecting tiles…
        </p>
      )}
    </div>
  );
  const playbackControls = (
    <div
      ref={playback}
      id="lace-playback"
      className={`playback ${film || playing || exporting ? "active" : ""}`}
      role="group"
      aria-label="Motion playback"
    >
      <div className="animation-buttons">
        <button
          disabled={(!canPlay && !playing) || exporting}
          onClick={() => (playing ? pause() : void start())}
          data-reserve={"Play motion\nPause motion\nResume motion"}
        >
          {playing
            ? "Pause motion"
            : film && film.time < 1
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
          help={laceHelp.progress}
          helpBeforeControl
        >
          <ProgressSlider
            progress={time}
            disabled={!source || exporting || !!motionError || playing}
            onSeek={seek}
          />
        </Field>
        <p
          className="note garden-reveal-status lace-motion-status"
          aria-live="off"
        >
          {durationError
            ? "—"
            : elapsed(time * motion.duration, motion.duration)}
          {flight ? "" : " · offset "}
          {!flight && (
            <>
              {liveReadout(drawnIsometry.offset, [
                isometry.offset,
                motion.offset,
              ])}
              , direction{" "}
              {liveReadout(drawnIsometry.direction, [
                isometry.direction - (motion.orbits ? Math.PI : 0),
                isometry.direction + (motion.orbits ? Math.PI : 0),
              ])}
              , rotation{" "}
              {liveReadout(drawnIsometry.rotation, [
                isometry.rotation - (motion.turns ? Math.PI : 0),
                isometry.rotation + (motion.turns ? Math.PI : 0),
              ])}
            </>
          )}
          {flying && !pathError && path.keys.length >= 2 && (
            <> · {pathLeg(path, progressAt(time, motion.repeat, "steady"))}</>
          )}
          {film && !playing && film.time < 1 ? " · Paused" : ""}
        </p>
      </div>
    </div>
  );
  // The shown motif's size; each motif keeps its own, restored when it is
  // chosen again.
  const experiment = (
    <Field label={motif.size} help={motif.help(tiling)}>
      <ScalarInput
        key={motif.id}
        name={motif.size}
        value={motifSize(study, motif)}
        onChange={(v) => edit((s) => ({ ...s, [motif.field]: v }))}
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
              study={withOverlay(entry.study, "lace", study)}
              disabled={!valid || !(current || film) || exporting}
              busy={!ready}
              error={!claimed ? message : ""}
              backRef={back}
              onReturn={onReturn}
              control={experiment}
              drawing={artwork}
              prepared={
                current && shown
                  ? { kind: "lace", result: shown.result }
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
                  own={"Move the lace"}
                  flight={flight}
                  onFlight={(on) =>
                    edit((s) => {
                      if (!on) {
                        // The stop's own motion, exactly as it opened.
                        const { motion: _, ...rest } = s;
                        const own = journey.original.lace?.motion;
                        return own
                          ? { ...rest, motion: structuredClone(own) }
                          : rest;
                      }
                      // The flight is the camera.
                      const { camera: __, ...flying } = s;
                      const { mode: ___, ...timing } =
                        s.motion ?? defaultLaceMotion;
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
                  help={laceFlightHelp}
                  editor={
                    <ViewFlightEditor
                      path={path}
                      onChange={editFlight}
                      drawn={() => drawnKey(study.view, laceViewFrame)}
                      onShow={showKey}
                      help={laceFlightHelp.keys}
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
      className="workspace garden lace"
      aria-labelledby="lace-title"
      onCancel={(e) => {
        e.preventDefault();
        if (workshop) closeWorkshop();
        else onReturn("keyboard");
      }}
      onPointerDown={quiet.onPointerDown}
      onKeyDownCapture={quiet.onKeyDownCapture}
    >
      <WorkspaceHeader
        back={
          // The workshop returns to the lace; the lace to the study.
          workshop ? (
            <button ref={back} onClick={closeWorkshop}>
              Back to the lace
            </button>
          ) : (
            <button
              ref={back}
              onClick={(e) => onReturn(e.detail === 0 ? "keyboard" : "pointer")}
            >
              Return to study
            </button>
          )
        }
        eyebrow={
          <>
            {workshop ? "Make physical · " : "Poincaré disk · "}regular tiling{" "}
            {`{${tiling.p},${tiling.q}}`}
          </>
        }
        title="Hyperbolic lace"
        titleId="lace-title"
      >
        <ShareLink
          notebook="2d"
          validate={planarStudy}
          // One mode per link: a garden there would open instead, and
          // curves that smooth themselves would linger unopened.
          study={() => {
            const {
              garden: _,
              shorten: __,
              threeBody: ___,
              ...base
            } = entry.study;
            return { ...base, lace: study };
          }}
          disabled={!valid || !(current || film) || physicalInvalid}
        />
        {/* The workshop saves its own file: the still is the lace's. */}
        {!workshop && (
          <>
            <ExportImageMenu
              kind="hyperbolic-lace"
              revision={drawn}
              disabled={!(ready || (film && valid)) || playing || exporting}
              base={lacePage}
              onSave={still}
            />
            <button
              ref={workshopEntry}
              type="button"
              className="export lace-physical-entry"
              disabled={!valid || !current || !!film || playing}
              title={
                film ? "Stop the motion to make the lace physical" : undefined
              }
              onClick={openWorkshop}
            >
              Make physical…
            </button>
          </>
        )}
      </WorkspaceHeader>
      <ScalarStatus.Provider value={scalarStatus}>
        {workshop && study.physical && (
          <PhysicalWorkshop
            source={workshop}
            settings={study.physical}
            update={(change) =>
              setStudy((s) => ({
                ...s,
                physical: change(s.physical ?? defaultPhysical(studyLines(s))),
              }))
            }
            retained={workshopText.current}
            scalarError={scalarError}
            scalarPending={scalarPending}
            quiet={quiet.quiet}
          />
        )}
        <FieldErrorContext.Provider value={target}>
          <div className="workspace-body" hidden={!!workshop}>
            <aside className="workspace-panel">
              <p className="garden-intro">
                {tiling.polygons} meeting {tiling.around} at a corner cannot
                tile a flat plane, but they tile the hyperbolic plane, drawn
                here in a disk whose rim is infinitely far away. Every tile is
                the center tile reflected across sides, as is its motif.
              </p>
              <p className="note garden-gestures">
                Click or tap a tile to select it. Drag to pan; scroll or pinch
                to zoom, which enlarges the drawing without moving the disk
                {study.detail
                  ? film
                    ? " and only enlarges the motion's tiles until it stops"
                    : isometry.offset > 0
                      ? "; a lace moved off center keeps its patch"
                      : " and, past 1.4×, grows deeper tiles for the view"
                  : ""}
                . Keys: arrows, + / −, Home.
              </p>
              <section className="garden-selection" aria-label="Selected tile">
                {result && (
                  <>
                    <div className="garden-picker">
                      <Field label="Tile" help={laceHelp.tile}>
                        <input
                          type="number"
                          min={1}
                          max={result.center.length}
                          value={
                            tileDraft ?? (selected >= 0 ? selected + 1 : "")
                          }
                          placeholder="None"
                          onChange={(e) => {
                            // An emptied or out-of-range entry stays as
                            // typed until it names a tile or is left.
                            setTileDraft(e.currentTarget.value);
                            const n = e.currentTarget.valueAsNumber;
                            if (
                              Number.isInteger(n) &&
                              n >= 1 &&
                              n <= result.center.length
                            )
                              select(n - 1, true);
                          }}
                          onBlur={() => setTileDraft(undefined)}
                        />
                      </Field>
                      <div
                        className="garden-step"
                        role="group"
                        aria-label="Step through tiles"
                      >
                        <button
                          type="button"
                          disabled={selected === 0}
                          onClick={() =>
                            select(selected < 0 ? 0 : selected - 1)
                          }
                          aria-label="Previous tile"
                        >
                          ‹ Previous
                        </button>
                        <button
                          type="button"
                          disabled={selected === result.center.length - 1}
                          onClick={() => select(selected + 1)}
                          aria-label="Next tile"
                        >
                          Next ›
                        </button>
                        <button
                          type="button"
                          disabled={selected < 0 && !study.selected}
                          onClick={() => {
                            setTileDraft(undefined);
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
                    <HelpText help={followHelp}>{laceHelp.follow}</HelpText>
                    {about ? (
                      <div className="garden-about">
                        <h3>{nameOf(selected)}</h3>
                        {/* The moving wording's height is held at rest
                              (lace.css), so Play moves nothing below. */}
                        <p
                          className="garden-facts lace-facts"
                          data-reserve={about.reserve}
                        >
                          <span>{about.facts}</span>
                        </p>
                        <p className="garden-facts">
                          Sides crossed from the center:{" "}
                          {addressText(addressOf(result, selected))}
                        </p>
                        <p>{about.text}</p>
                        <div
                          className="garden-generators lace-neighbors"
                          role="group"
                          aria-label="Neighboring tiles"
                        >
                          {around.map((t, k) => (
                            <button
                              key={k}
                              type="button"
                              disabled={t < 0}
                              onClick={() => select(t)}
                              aria-label={
                                t < 0
                                  ? `Across ${sideName(k)}: beyond the patch`
                                  : `Across ${sideName(k)}: ${nameOf(t)}`
                              }
                            >
                              {k + 1}: {t < 0 ? "—" : t + 1}
                            </button>
                          ))}
                        </div>
                        <p className="hint">
                          The tile across each side, as side: tile; a dash lies
                          beyond the patch.
                        </p>
                      </div>
                    ) : (
                      <p className="note">
                        {study.selected
                          ? viewed
                            ? "The selected tile lies beyond the cutoffs and outside this view."
                            : "The selected tile lies beyond the current cutoffs."
                          : "No tile selected."}
                      </p>
                    )}
                  </>
                )}
              </section>
              <Field label="Presentation" help={laceHelp.presentation}>
                <select
                  value={study.presentation}
                  onChange={(e) => {
                    const presentation = e.currentTarget
                      .value as LacePresentation;
                    setStudy((s) => ({ ...s, presentation }));
                  }}
                >
                  <option value="complete">Every tile</option>
                  <option value="selected">Selected tile and its path</option>
                </select>
              </Field>
              {study.presentation === "selected" && selected < 0 && (
                <p className="note">
                  Select a tile to see the tiles crossed to reach it; until then
                  only the center tile is drawn.
                </p>
              )}
              <div className="lace-layers">
                {layer("motif", "Motif")}
                {layer("edges", "Tile sides")}
              </div>
              <h3 className="garden-section">Motion</h3>
              <fieldset disabled={exporting} className="garden-reveal">
                <Field
                  label="Motion"
                  help={flight ? laceFlightHelp.motion : laceHelp.motionMode}
                >
                  <select
                    value={motion.mode ?? "isometry"}
                    onChange={(e) => {
                      const mode = e.currentTarget.value;
                      edit((s) => {
                        const { mode: _, ...rest } =
                          s.motion ?? defaultLaceMotion;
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
                    <option value="isometry">Move the lace</option>
                    <option value="path">Fly through key views</option>
                  </select>
                </Field>
                {!flight && (
                  <>
                    <Field label="Farthest offset" help={laceHelp.motionOffset}>
                      <ScalarInput
                        name="Farthest offset"
                        value={motion.offset}
                        onChange={(v) => setPath({ offset: v })}
                      />
                    </Field>
                    <div className="pair">
                      {whole2("orbits", "Orbits")}
                      {whole2("turns", "Turns")}
                    </div>
                    <Field
                      label="Animation camera"
                      help={laceFlightHelp.camera}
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
                  </>
                )}
                {flying && (
                  <ViewFlightEditor
                    path={path}
                    onChange={editFlight}
                    drawn={() => drawnKey(study.view, laceViewFrame)}
                    onShow={showKey}
                    help={laceFlightHelp.keys}
                    loop={motion.repeat === "loop"}
                    problem={pathError}
                  />
                )}
                <div className="pair">
                  <Field label="Duration" help={laceHelp.duration}>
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
                  <Field label="Repeat" help={laceHelp.repeat}>
                    <select
                      value={motion.repeat}
                      onChange={(e) => {
                        if (errorField === "repeat") setError({ message: "" });
                        setTiming({
                          repeat: e.currentTarget.value as Repeat,
                        });
                      }}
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
                  id="lace-export-settings"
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
              <h3 className="garden-section">Disk isometry</h3>
              <div className="pair">
                <Field label="Offset" help={laceHelp.offset}>
                  <ScalarInput
                    name="Offset"
                    value={isometry.offset}
                    onChange={(v) => setIsometry({ offset: v })}
                  />
                </Field>
                <Field label="Direction" help={laceHelp.direction}>
                  <ScalarInput
                    name="Direction"
                    value={isometry.direction}
                    onChange={(v) => setIsometry({ direction: v })}
                  />
                </Field>
              </div>
              <Field label="Rotation" help={laceHelp.rotation}>
                <ScalarInput
                  name="Rotation"
                  value={isometry.rotation}
                  onChange={(v) => setIsometry({ rotation: v })}
                />
              </Field>
              <p className="note">
                The isometry and the motion move the lace inside a fixed rim,
                every tile keeping its hyperbolic size; zoom and pan move the
                camera, rim and all.{" "}
                <button
                  type="button"
                  className="text-button"
                  disabled={isIdentity(study.isometry)}
                  onClick={() => setIsometry(centered)}
                >
                  Center the lace
                </button>
              </p>
              <h3 className="garden-section">Motif</h3>
              <Field label="Shape" help={laceHelp.motifKind}>
                <select
                  value={motif.id}
                  onChange={(e) => {
                    const next = motifOf(e.currentTarget.value);
                    // The tiles and the selection stay; the motif is a
                    // generation setting, so a motion ends.
                    edit(({ motifKind: _, ...s }) =>
                      next.id === "star" ? s : { ...s, motifKind: next.id },
                    );
                  }}
                >
                  {laceMotifs.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </Field>
              {experiment}
              {motif.drawn && (
                <p className="note" data-testid="lace-loop-note">
                  {study.loopTerms
                    ? `Your loop, ${formatCount(study.loopTerms.length)} terms.`
                    : `The example leaf, ${formatCount(studyLoop(study).length)} terms, until you draw a loop.`}{" "}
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
              )}
              <h3 className="garden-section">Cutoffs</h3>
              <Field label="Tiling" help={laceHelp.tiling}>
                <select
                  value={study.tiling}
                  onChange={(e) => {
                    const next = tilingOf(
                      e.currentTarget.value as LaceTilingId,
                    );
                    setTileDraft(undefined);
                    // Another tiling: an address names a tile of this
                    // one only, and its rings fill the tile limit at
                    // another depth.
                    edit(({ selected: _, ...s }) => ({
                      ...s,
                      tiling: next.id,
                      depth: next.depth,
                    }));
                  }}
                >
                  {laceTilings.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="pair">
                {whole("depth", "Depth", 0, tiling.maxDepth)}
                {whole("maxTiles", "Tile limit", 1, laceLimits.tiles)}
              </div>
              <div className="garden-follow">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={!!study.detail}
                    onChange={(e) => {
                      const on = e.target.checked;
                      // Off, no patch reaches a selection deeper than
                      // the tiling's cutoffs, and a link refuses it.
                      edit(({ detail: _, ...s }) =>
                        on
                          ? { ...s, detail: true }
                          : (s.selected?.length ?? 0) >
                              tilingOf(s.tiling).maxDepth
                            ? { ...s, selected: undefined }
                            : s,
                      );
                    }}
                  />
                  Deeper tiles when zoomed in
                </label>
                <HelpToggle topic="zoom detail" help={detailHelp} />
              </div>
              <HelpText help={detailHelp}>{ofTiling.detail}</HelpText>
              <p
                className="note garden-summary lace-summary"
                data-current={current || undefined}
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
            <section className="workspace-stage" aria-label="The lace">
              <div className="workspace-figure">
                {artwork}
                <div className="workspace-notes">
                  <div className="workspace-view-row">
                    <div className="legend garden-legend">
                      <LegendEntries
                        entries={[
                          {
                            key: "motif",
                            shown: study.motif,
                            content: (
                              <>
                                <span className="base-dot" />
                                Motif
                              </>
                            ),
                          },
                          {
                            key: "edges",
                            shown: study.edges,
                            content: (
                              <>
                                <span className="line-dot" />
                                Tile sides
                              </>
                            ),
                          },
                          {
                            key: "rim",
                            shown: true,
                            content: (
                              <>
                                <span className="base-dot garden-thick" />
                                Rim
                              </>
                            ),
                          },
                          {
                            key: "selected",
                            shown: selected >= 0,
                            content: (
                              <>
                                <span className="derived-dot" />
                                Selected tile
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
