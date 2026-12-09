// Three bodies in space: the Newtonian problem of three point masses in
// three dimensions, as a study over the 3D notebook. It keeps the planar
// study's ownership (Preview.tsx): one request prepares a finite, immutable
// history in the worker, and playback, seeking, stills and movies select
// its samples by physical time or follow a long history's cubics (kept.ts);
// nothing reintegrates, and nothing is drawn past the terminal state. The camera is the 3D
// notebook's orthographic turntable and only chooses how the samples are
// projected. The descriptor (space-configurations.ts) and the Go spatial
// corpus supply every case's text and defaults.
import {
  count as formatCount,
  elapsed,
  liveReadout,
  mebibytes,
  progressPercent,
  readout,
} from "../number-format";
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
import { CheckSetting, Field, FieldErrorContext } from "../Field";
import { LatestSession } from "../latest-session";
import { ScalarInput, ScalarStatus, type ScalarState } from "../ScalarInput";
import { ShareLink } from "../ShareLink";
import { useTheme } from "../useTheme";
import { useQuietFocus } from "../quiet-focus";
import { LineWeightField } from "../LineWeightField";
import { MotionExportSettings, useMotionExport } from "../MotionExportSettings";
import { useDisclosure } from "../useDisclosure";
import { ProgressSlider } from "../ProgressSlider";
import { revealDrawing } from "../revealDrawing";
import { play } from "../playback";
import { plotPalette } from "../palette";
import { Orientation } from "../Orientation";
import { turnTo, turntableBasis } from "../named-views";
import type { SpaceThreeBodyEntry } from "./Context";
import { PathWorkshopContext } from "../paths/Context";
import { defaultHistoryPhysical, referenceNote } from "./print";
import { bodyInks } from "./Drawing";
import {
  SpaceDrawing,
  spaceFrameOf,
  spaceShownState,
  type SpaceDrawingProps,
} from "./SpaceDrawing";
import { spaceMovie, spaceStill } from "./space-export";
import {
  spaceConfigurations,
  spaceNames,
  type SpaceName,
} from "./space-configurations";
import {
  defaultSpaceStudy,
  openingView,
  refusedSpaceField,
  resumedSpace,
  shownView,
  spaceBodies,
  spaceDuration,
  spaceEdited,
  spaceHelp,
  spaceLimits,
  spaceMassesTotalOne,
  spaceMassTotal,
  spaceRequest,
  switchSpaceConfiguration,
  type SpaceCameraMode,
  type SpaceFraming,
  type SpaceStudy,
  type SpaceView,
} from "./space-model";
import {
  terminalText,
  threeBodyHelp,
  threeBodyPage,
  type Trail,
} from "./model";
import type {
  SpatialBodies,
  SpatialBody,
  SpatialCase,
  SpatialPrepared,
  SpatialRequest,
} from "./spatial";
import {
  beginFollowing,
  followed,
  FollowingProgress,
  type Following,
} from "./Following";
import { keptRecord } from "./kept";
import { isLong } from "./long";
import "../garden/garden.css";
import "./threebody.css";

// The corpus, read once from the engine for every study.
let corpusLoad: Promise<SpatialCase[]> | undefined;
function loadCorpus() {
  if (!corpusLoad) {
    const client = new EngineClient();
    corpusLoad = client
      .threeBodySpatialCorpus()
      .finally(() => client.dispose());
    corpusLoad.catch(() => (corpusLoad = undefined));
  }
  return corpusLoad;
}

type Shown = {
  key: string;
  history: SpatialPrepared;
  request: SpatialRequest;
  prepare: number;
  // The study it was prepared for, which stopping another returns to.
  study: SpaceStudy;
};
type Axis = "x" | "y" | "z";
const axes: Axis[] = ["x", "y", "z"];
const bodyName = (i: number) => `Body ${i + 1}`;
const topics = {
  mass: (i: number) => `${bodyName(i)} mass`,
  position: (i: number, axis: Axis) => `${bodyName(i)} position ${axis}`,
  velocity: (i: number, axis: Axis) => `${bodyName(i)} velocity ${axis}`,
};
// An engine refusal's path as the field that shows it.
function topicOf(path: string) {
  const f = refusedSpaceField(path);
  if (!f) return undefined;
  if (f === "duration") return "Duration";
  const [kind, index, axis] = f.split("-");
  const i = Number(index);
  return kind === "mass"
    ? topics.mass(i)
    : kind === "position"
      ? topics.position(i, axis as Axis)
      : topics.velocity(i, axis as Axis);
}
// A total near 1 keeps the digits that show how far it is from 1.
const totalText = (total: number) =>
  readout(total, Math.abs(total - 1) < 1e-5 ? 12 : 6);
const vector = (v: { x: number; y: number; z: number }, digits = 3) =>
  `(${readout(v.x, digits)}, ${readout(v.y, digits)}, ${readout(v.z, digits)})`;

export function SpacePreview({
  entry,
  onReturn,
}: {
  entry: SpaceThreeBodyEntry;
  onReturn: (via: "keyboard" | "pointer") => void;
}) {
  const theme = useTheme(),
    dialog = useRef<HTMLDialogElement>(null),
    back = useRef<HTMLButtonElement>(null),
    quiet = useQuietFocus(dialog);
  const [study, setStudy] = useState<SpaceStudy>(() =>
    structuredClone(entry.study.threeBody ?? defaultSpaceStudy),
  );
  const [corpus, setCorpus] = useState<SpatialCase[]>();
  const [shown, setShown] = useState<Shown>();
  const [error, setError] = useState<{
    message: string;
    field?: string;
    key?: string;
    // A long history stopped before anything was drawn.
    stopped?: boolean;
  }>({ message: "" });
  const [scalars, setScalars] = useState<Record<string, ScalarState>>({});
  const [attempt, setAttempt] = useState(0);
  // The long history being followed, when one is.
  const [following, setFollowing] = useState<Following>();
  const [lastMass, setLastMass] = useState(2);
  const [unitsMore, setUnitsMore] = useState(false);
  const scalarClient = useRef<EngineClient | null>(null),
    generation = useRef(0),
    jobs = useRef(new Set<Promise<void>>());
  const session = useRef<LatestSession<
    SpatialRequest,
    { result: SpatialPrepared; prepare: number }
  > | null>(null);
  // Where the motion stands, from 0 to 1 of the history's span, while it
  // plays, is paused or has been sought; absent, the opening moment.
  const [film, setFilm] = useState<{ progress: number }>();
  const [playing, setPlaying] = useState(false);
  // A study that opens on its last moment opens as a motion that has played.
  const [finished, setFinished] = useState(study.opens === "end");
  const [exporting, setExporting] = useState(false),
    [exportProgress, setExportProgress] = useState(0);
  const stopClock = useRef<() => void>(() => {}),
    exportGeneration = useRef(0),
    movieGeneration = useRef(0),
    exportAbort = useRef<AbortController | null>(null);
  const exportState = useMotionExport();
  const exportSection = useDisclosure("threebody-export");
  const view = useRef<HTMLDivElement>(null),
    playback = useRef<HTMLDivElement>(null);
  const pathWorkshop = useContext(PathWorkshopContext);
  const physicalEntry = useRef<HTMLButtonElement>(null),
    physicalWrap = useRef<HTMLSpanElement>(null),
    physicalQuiet = useQuietFocus(physicalWrap);

  const chosen = corpus?.find((c) => c.name === study.configuration);
  const request = chosen && spaceRequest(study, chosen);
  const key = request ? JSON.stringify(request) : "";
  const current = !!shown && shown.key === key;
  const history = shown?.history;
  const end = history ? history.final.time : 0;
  const bodies = chosen && spaceBodies(study, chosen);
  const masses = useMemo(
    () => (shown?.request.bodies ?? bodies ?? []).map((b) => b.mass),
    [shown, JSON.stringify(bodies?.map((b) => b.mass))],
  );

  const massError =
    bodies &&
    bodies.every((b) => Number.isFinite(b.mass)) &&
    !spaceMassesTotalOne(bodies)
      ? {
          field: topics.mass(lastMass),
          message: `The masses must total 1; these total ${totalText(spaceMassTotal(bodies))}.`,
        }
      : undefined;
  const { speeds, windows } = spaceLimits;
  const speedError =
    !Number.isFinite(study.speed) ||
    study.speed < speeds[0] ||
    study.speed > speeds[1]
      ? `Speed must be ${speeds[0]}–${speeds[1]} time units per second.`
      : history && end / study.speed > 3600
        ? `At this speed the motion would last over an hour; it must be at least ${readout(end / 3600, 3)}.`
        : "";
  const windowValid =
    Number.isFinite(study.window) &&
    study.window >= windows[0] &&
    study.window <= windows[1];
  const windowError =
    study.trail === "window" && !windowValid
      ? `Trail length must be ${windows[0]}–${formatCount(windows[1])} time units.`
      : "";
  const [drawnWindow, setDrawnWindow] = useState(study.window);
  if (windowValid && drawnWindow !== study.window) setDrawnWindow(study.window);
  const presentable = !speedError && !windowError;
  const scalarError = Object.values(scalars).find((s) => s.error);
  const scalarPending = Object.values(scalars).some((s) => s.pending);
  const activeError =
    massError ??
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
    session.current = new LatestSession(
      () => new EngineClient(),
      async (client, q: SpatialRequest) =>
        client.threeBodySpatial(q, (p) => setFollowing((f) => followed(f, p))),
    );
    scalarClient.current = new EngineClient();
    let live = true;
    loadCorpus().then(
      (cases) => live && setCorpus(cases),
      (e: Error) => live && setError({ message: e.message, key: "" }),
    );
    return () => {
      live = false;
      exportGeneration.current++;
      movieGeneration.current++;
      exportAbort.current?.abort();
      stopClock.current();
      session.current?.cancel();
      scalarClient.current?.dispose();
      generation.current++;
    };
  }, [attempt]);
  useWorkspaceViewport(dialog);
  useLayoutEffect(() => {
    if (entry.via === "pointer") quiet.onPointerDown();
    dialog.current!.showModal();
    quiet.quiet();
    back.current!.focus();
  }, []);
  // The history follows the initial state and duration. Typed edits wait
  // briefly; the session keeps only the newest unsent request, and a reply
  // for an older one never replaces it.
  useEffect(() => {
    if (!request || current || massError || scalarError || scalarPending)
      return;
    const q = request;
    const timer = setTimeout(
      () => {
        setFollowing(beginFollowing(q));
        session.current!.update(
          q,
          (r) => {
            setFollowing(undefined);
            setShown({
              key,
              history: r.result,
              request: q,
              prepare: r.prepare,
              study: structuredClone(study),
            });
            setError({ message: "" });
          },
          (e) => {
            setFollowing(undefined);
            setError({
              message: e.message,
              field:
                e instanceof EngineError && e.field
                  ? (topicOf(e.field) ?? e.field)
                  : undefined,
              key,
            });
          },
        );
      },
      history ? 120 : 0,
    );
    return () => {
      clearTimeout(timer);
      setFollowing(undefined);
      // An edit never waits for a long history it replaced.
      if (isLong(q)) session.current?.interrupt();
      else session.current?.invalidate();
    };
  }, [key, !!massError, !!scalarError, scalarPending, attempt]);

  // Stopping a long history returns to the one shown, as it opened, so the
  // drawing and its settings agree again; with none, it offers to try again.
  const stopFollowing = () => {
    session.current?.interrupt();
    setFollowing(undefined);
    quiet.quiet();
    if (!shown) {
      setError({
        message: "Stopped before the history was ready.",
        key,
        stopped: true,
      });
      return;
    }
    generation.current++;
    const was = structuredClone(shown.study);
    setStudy((s) => resumedSpace(s, was));
    setFinished(was.opens === "end");
    view.current?.querySelector<SVGElement>(".garden-drawing")?.focus();
  };
  const halted = !!error.stopped && error.key === key && !shown;
  const again = () => {
    setError({ message: "" });
    setAttempt((n) => n + 1);
  };
  const pause = () => {
    stopClock.current();
    stopClock.current = () => {};
    setPlaying(false);
  };
  // Stop and any edit to the history end a motion and return to its start,
  // and to the manual camera.
  const endFilm = () => {
    pause();
    setFilm(undefined);
    setFinished(false);
  };
  const canPlay = ready && !!history && !speedError && !exporting && end > 0;
  const start = () => {
    if (!canPlay || !history) return;
    const from =
      finished || (film?.progress ?? 0) >= 1 ? 0 : (film?.progress ?? 0);
    setFilm({ progress: from });
    setFinished(false);
    setPlaying(true);
    revealDrawing(view.current, playback.current);
    stopClock.current = play<number>({
      from,
      duration: (end / study.speed) * 1000,
      redraw: true,
      lanes: [(p) => Promise.resolve(p)],
      show: (p) => setFilm({ progress: p }),
      end: () => {
        stopClock.current = () => {};
        setPlaying(false);
        setFinished(true);
      },
      fail: () => endFilm(),
    });
  };
  const seek = (progress: number) => {
    if (!ready || !history || exporting) return;
    pause();
    setFinished(false);
    setFilm({ progress });
  };
  const edit = (change: (s: SpaceStudy) => SpaceStudy) => {
    endFilm();
    setStudy(change);
  };
  const present = (change: Partial<SpaceStudy>) =>
    setStudy((s) => ({ ...s, ...change }));
  // Choosing a configuration or Restore replaces the state, and the print
  // with it: its interval belongs to the history it was chosen for.
  const replace = (change: (s: SpaceStudy) => SpaceStudy) => {
    generation.current++;
    setLastMass(2);
    edit((s) => {
      const { physical: _, ...next } = change(s);
      return next;
    });
  };
  // Make physical prints this history's bodies over an interval; the
  // study stays beneath it, and returning keeps the settings here.
  const openPhysical = (via: "keyboard" | "pointer") => {
    if (!ready || !history || !shown || !chosen) return;
    pause();
    const described = spaceConfigurations[study.configuration];
    const { open: _, ...kept } =
      study.physical ??
      defaultHistoryPhysical(described.print, 3, history.final.time);
    pathWorkshop.begin({
      notebook: "3d",
      study: entry.study,
      link: (physical) => ({
        ...entry.study,
        threeBody: { ...study, physical },
      }),
      history: {
        dimension: 3,
        request: structuredClone(shown.request),
        terminal: history.terminal,
        configuration: {
          name: chosen.name,
          title: chosen.title,
          source: chosen.source,
        },
        edited: study.bodies !== undefined,
        ...(study.bodies === undefined &&
          chosen.agreement && { agreement: chosen.agreement }),
        ...(described.coincident && { coincident: described.coincident }),
      },
      name: chosen.title,
      settings: kept,
      keep: (physical) =>
        setStudy((s) => ({
          ...s,
          physical: physical as NonNullable<SpaceStudy["physical"]>,
        })),
      via,
      restoreFocus: (returnVia) => {
        if (returnVia === "pointer") physicalQuiet.onPointerDown();
        else physicalQuiet.onKeyDownCapture();
        physicalQuiet.quiet();
        physicalEntry.current?.focus({ preventScroll: true });
      },
    });
  };
  // A link that saved the workshop open reopens it once its history is
  // ready.
  const reopened = useRef(!entry.study.threeBody?.physical?.open);
  useEffect(() => {
    if (reopened.current || !ready || !history) return;
    reopened.current = true;
    openPhysical("keyboard");
  }, [ready, !!history]);
  const editBody = (i: number, change: (b: SpatialBody) => SpatialBody) =>
    edit((s) => {
      const c = corpus!.find((k) => k.name === s.configuration)!;
      const next = structuredClone(spaceBodies(s, c)) as SpatialBodies;
      next[i] = change(next[i]);
      return { ...s, bodies: next };
    });
  // The manual camera, which gestures, keys, named views and Reset view
  // move; a motion's orbit turns from it and gives it back unchanged.
  const manual = (v: SpaceView) => setStudy((s) => ({ ...s, view: v }));
  const home = () => manual(openingView(study.configuration));

  // The motion's progress while one is under way; absent, none is.
  const moving = film?.progress ?? (finished ? 1 : undefined);
  const progress = moving ?? 0;
  const time = progress * end;
  const frame = useMemo(
    () => history && spaceFrameOf(history, masses, study.framing),
    [history, study.framing, masses],
  );
  const drawnView = shownView(study.view, study.camera, moving);
  const drawing = (): SpaceDrawingProps | undefined =>
    history &&
    frame && {
      history,
      masses,
      frame,
      time,
      trail: study.trail,
      window: drawnWindow,
      ghost: study.ghost,
      triangle: study.triangle,
      plane: study.plane,
      view: drawnView,
      dark: theme.dark,
      scheme: theme.scheme,
      weight: study.weight,
    };
  const quality = (h: SpatialPrepared) => ({
    accepted: h.accepted,
    rejected: h.rejected,
    energyError: h.diagnostics.energyError,
    momentumError: h.diagnostics.momentumError,
    angularError: h.diagnostics.angularError,
    centerError: h.diagnostics.centerError,
    closest: h.diagnostics.closest,
    closestTime: h.diagnostics.closestTime,
    stepError: h.diagnostics.stepError,
    angularMomentum: h.diagnostics.angularMomentum,
    plane: h.diagnostics.plane,
    thickness: h.diagnostics.thickness,
    thicknessTime: h.diagnostics.thicknessTime,
  });
  const record = () => {
    const q = shown!.request;
    const h = shown!.history;
    return {
      kind: "three-bodies-in-space",
      model:
        "Newtonian point masses in space, G = 1: r̈ᵢ = Σⱼ≠ᵢ mⱼ (rⱼ − rᵢ)/|rⱼ − rᵢ|³",
      units:
        "G = 1, total mass 1; the configurations put the body farthest from the center of mass at distance 1 (a planar case's scale for one derived from it); time unit √(L³/GM)",
      configuration: study.configuration,
      source: chosen?.source,
      edited: spaceEdited(study),
      bodies: q.bodies,
      duration: q.duration,
      method: {
        integrator: "Dormand–Prince 5(4)",
        tolerance: h.diagnostics.tolerance,
        floor: h.diagnostics.floor,
        attempts: h.kept ? spaceLimits.longAttempts : spaceLimits.attempts,
        rejections: spaceLimits.rejections,
        drift: spaceLimits.drift,
      },
      ...(h.kept
        ? { kept: { steps: h.available, between: keptRecord } }
        : {
            samples: {
              count: q.samples,
              available: h.available,
              end: h.times.at(-1),
            },
          }),
      terminal: h.terminal,
      final: h.final,
      quality: quality(h),
      bodyInks: ["base", "derived", "third"],
      framing: study.framing,
      // A point r on the page, x right and y down: o is the frame's origin
      // at that moment, the center of mass of bodies 1 and 2 when following
      // the pair and 0 otherwise; d = r − o − center; right = (cos yaw, 0,
      // sin yaw), up = (sin pitch sin yaw, cos pitch, −sin pitch cos yaw);
      // u = zoom·760/(2.32·radius) page units per length.
      frame: {
        center: frame!.center,
        radius: frame!.radius,
        ...(frame!.follow && { follows: [1, 2] }),
      },
      projection: {
        name: "orthographic",
        page: "(500 + (right·d + panX)·u, 380 − (up·d + panY)·u)",
      },
      view: study.view,
      camera: study.camera,
      trail: study.trail === "whole" ? "whole" : { window: study.window },
      ghost: study.ghost,
      triangle: study.triangle,
      plane: study.plane,
      theme: theme.dark ? "dark" : "light",
      scheme: theme.scheme,
      weight: study.weight,
    };
  };
  const motionRecord = () => ({
    speed: study.speed,
    duration: end / study.speed,
    repeat: "once",
    time: "physical t = p · end, end the history's last time",
    camera:
      study.camera === "orbit"
        ? "orbit: the view's yaw plus 2π·p, from the view recorded"
        : "hold: the view recorded",
  });
  async function still(format: string, settings: Still) {
    const props = drawing();
    if (!ready || windowError || !props) return;
    const id = ++exportGeneration.current;
    try {
      await spaceStill(
        format as "svg" | "png",
        props,
        {
          ...record(),
          time: props.time,
          shownView: props.view,
          shown: spaceShownState(history!, time),
        },
        () => id === exportGeneration.current,
        settings,
      );
    } catch (e) {
      if (id === exportGeneration.current)
        setError({ message: (e as Error).message, key });
    }
  }
  // The movie freezes the history, camera and appearance when it starts;
  // only Cancel or Return discards it.
  async function movie() {
    const props = drawing();
    if (!canPlay || windowError || !props) return;
    pause();
    setExporting(true);
    setExportProgress(0);
    const id = ++movieGeneration.current;
    const controller = new AbortController();
    exportAbort.current = controller;
    try {
      await spaceMovie({
        drawing: props,
        manual: study.view,
        mode: study.camera,
        metadata: { ...record(), motion: motionRecord() },
        duration: end / study.speed,
        end,
        options: {
          format: exportState.chosen,
          fps: exportState.fps,
          settings: { scale: exportState.scale, quality: exportState.quality },
          loop: false,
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
    time,
    study.trail,
    drawnWindow,
    study.ghost,
    study.triangle,
    study.plane,
    study.framing,
    study.camera,
    drawnView,
    study.weight,
    theme.dark,
    theme.scheme,
  ]);
  useEffect(() => {
    exportGeneration.current++;
  }, [drawn]);

  const message = scalarError
    ? `${scalarError.name}: ${scalarError.error}`
    : (activeError?.message ?? (speedError || windowError));
  const title =
    scalarError?.name ??
    (activeError
      ? activeError.field
      : speedError
        ? "Speed"
        : windowError
          ? "Trail length"
          : undefined);
  const [claimed, setClaimed] = useState(false);
  const claim = useCallback((_key: string, on: boolean) => setClaimed(on), []);
  const target = useMemo(
    () => ({ label: title, message, claim, touch: () => {} }),
    [title, message, claim],
  );
  const props = drawing();
  const palette = plotPalette(theme.dark, theme.scheme);
  const inks = bodyInks(palette);
  const t = history?.terminal;
  // Whether a study's bodies differ from its configuration's.
  const editedFrom = (s: Pick<typeof study, "bodies">, c?: typeof chosen) =>
    !!c &&
    s.bodies !== undefined &&
    JSON.stringify(s.bodies) !== JSON.stringify(c.bodies);
  // The history shown, which a new one may be replacing, as compared with
  // the reference.
  const shownCase = corpus?.find((c) => c.name === shown?.study.configuration);
  const compared =
    shown && !editedFrom(shown.study, shownCase)
      ? shownCase?.agreement
      : undefined;
  const d = history?.diagnostics;
  const description = spaceConfigurations[study.configuration];
  const moved = editedFrom(study, chosen);
  const changed =
    moved ||
    (!!chosen &&
      study.duration !== undefined &&
      study.duration !== chosen.duration);

  const scalar = (
    topic: string,
    label: string,
    value: number,
    onChange: (v: number) => void,
    help: (typeof threeBodyHelp)[keyof typeof threeBodyHelp],
  ) => (
    <Field key={topic} label={label} topic={topic} help={help}>
      <ScalarInput name={topic} value={value} onChange={onChange} />
    </Field>
  );
  const select = <T extends string>(
    label: string,
    value: T,
    options: [T, string][],
    onChange: (v: T) => void,
    help: (typeof threeBodyHelp)[keyof typeof threeBodyHelp],
  ) => (
    <Field label={label} help={help}>
      <select
        value={value}
        onChange={(e) => onChange(e.currentTarget.value as T)}
      >
        {options.map(([o, text]) => (
          <option key={o} value={o}>
            {text}
          </option>
        ))}
      </select>
    </Field>
  );
  // A vector's three components, side by side.
  const components = (
    i: number,
    b: SpatialBody,
    kind: "position" | "velocity",
  ) => (
    <div className="pair trio">
      {axes.map((axis) =>
        scalar(
          topics[kind](i, axis),
          `${kind === "position" ? "Position" : "Velocity"} ${axis}`,
          b[kind][axis],
          (v) =>
            editBody(i, (x) => ({ ...x, [kind]: { ...x[kind], [axis]: v } })),
          spaceHelp[kind],
        ),
      )}
    </div>
  );
  const bodyEditor = (b: SpatialBody, i: number) => (
    <fieldset key={i} className="threebody-body" data-body={i + 1}>
      <legend>
        <span className="threebody-swatch" style={{ background: inks[i] }} />
        {bodyName(i)}
      </legend>
      {scalar(
        topics.mass(i),
        "Mass",
        b.mass,
        (mass) => {
          setLastMass(i);
          editBody(i, (x) => ({ ...x, mass }));
        },
        threeBodyHelp.mass,
      )}
      {components(i, b, "position")}
      {components(i, b, "velocity")}
    </fieldset>
  );
  const facts = (h: SpatialPrepared) => {
    const q = h.diagnostics;
    return (
      <dl className="threebody-facts threebody-evidence">
        <dt>Steps</dt>
        <dd>
          {formatCount(h.accepted)} accepted, {formatCount(h.rejected)} rejected
        </dd>
        {h.kept ? (
          <>
            <dt>Steps kept</dt>
            <dd>{formatCount(h.available)}</dd>
          </>
        ) : (
          <>
            <dt>Samples</dt>
            <dd>
              {formatCount(h.available)} of {formatCount(h.times.length)}
            </dd>
          </>
        )}
        <dt>Energy error</dt>
        <dd>{readout(q.energyError, 2)}, relative</dd>
        <dt>Momentum change</dt>
        <dd>{readout(q.momentumError, 2)}</dd>
        <dt>Angular momentum about the center</dt>
        <dd>{vector(q.angularMomentum)}</dd>
        <dt>Angular momentum change</dt>
        <dd>{readout(q.angularError, 2)}, relative</dd>
        <dt>Center of mass off its line</dt>
        <dd>{readout(q.centerError, 2)}</dd>
        <dt>Farthest any body is from the history's plane</dt>
        <dd>
          {readout(q.thickness, 3)}
          {q.thickness > 0 ? ` at t = ${readout(q.thicknessTime, 4)}` : ""}
        </dd>
        <dt>Closest approach</dt>
        <dd>
          {readout(q.closest, 3)} at t = {readout(q.closestTime, 4)}
        </dd>
        <dt>Largest step error</dt>
        <dd>
          {readout(q.stepError, 2)} of the tolerance {readout(q.tolerance)}
        </dd>
        <dt>Prepared</dt>
        <dd>
          {h.kept
            ? `${readout(shown!.prepare / 1000, 3)} s`
            : `${readout(shown!.prepare, 3)} ms`}{" "}
          in the worker; {mebibytes(q.retainedBytes)} retained
        </dd>
      </dl>
    );
  };
  const frameNote: Record<SpaceFraming, string> = {
    whole: "Framed on the whole history.",
    close: "Framed on the close dance: bodies far from the others leave it.",
    pair: "Following the center of mass of bodies 1 and 2: their motion is drawn about it, and body 3 can leave the frame.",
  };
  const artwork = (
    <div ref={view} className="garden-view workspace-view">
      {props ? (
        <SpaceDrawing
          {...props}
          busy={!ready}
          manual={study.view}
          onView={manual}
          onHome={home}
        />
      ) : (
        <div className="garden-placeholder" role="status">
          <p>{message || "Integrating the history…"}</p>
          {halted && (
            <button type="button" autoFocus onClick={again}>
              Try again
            </button>
          )}
        </div>
      )}
      {following && (
        <FollowingProgress following={following} onStop={stopFollowing} />
      )}
    </div>
  );
  const playbackControls = (
    <div
      ref={playback}
      id="threebody-space-playback"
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
            : film && film.progress < 1 && !finished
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
          help={threeBodyHelp.progress}
          helpBeforeControl
        >
          <ProgressSlider
            progress={progress}
            disabled={!ready || exporting || playing}
            onSeek={seek}
          />
        </Field>
        <p
          className="note garden-reveal-status threebody-clock"
          aria-live="off"
        >
          {history ? (
            <>
              {speedError
                ? "—"
                : elapsed((progress * end) / study.speed, end / study.speed)}
              {` · t = ${liveReadout(time, [0, end || 1])} of ${readout(end, 6)}`}
              {film && !playing && !finished && film.progress < 1
                ? " · Paused"
                : ""}
            </>
          ) : (
            "—"
          )}
        </p>
      </div>
    </div>
  );
  return (
    <dialog
      ref={dialog}
      className="workspace garden threebody"
      aria-labelledby="threebody-space-title"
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
        eyebrow={<>Newtonian gravity in space · G = 1, total mass 1</>}
        title="Three bodies in space"
        titleId="threebody-space-title"
      >
        <ShareLink
          notebook="3d"
          study={() => ({ ...entry.study, threeBody: study })}
          disabled={!valid || !current || !presentable}
        />
        <ExportImageMenu
          kind="three-bodies-in-space"
          revision={drawn}
          disabled={!ready || !!windowError || playing || exporting}
          base={threeBodyPage}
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
            disabled={!ready || exporting}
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
                Three point masses pull on one another in three dimensions.
                Their history is integrated once; playback, the slider and every
                export show it by its physical time.
              </p>
              <p className="note garden-gestures">
                Drag to orbit · shift-drag to pan · scroll or pinch to zoom ·
                keys: arrows, + / −, Home.
              </p>
              <h3 className="garden-section threebody-first">Configuration</h3>
              {corpus && chosen && bodies ? (
                <>
                  {select<SpaceName>(
                    "Configuration",
                    study.configuration,
                    spaceNames.map((n) => [
                      n,
                      corpus.find((c) => c.name === n)?.title ?? n,
                    ]),
                    (name) => {
                      replace((s) => switchSpaceConfiguration(s, name));
                      setFinished(
                        spaceConfigurations[name].defaults.opens === "end",
                      );
                    },
                    spaceHelp.configuration,
                  )}
                  {changed && (
                    <p className="note threebody-edited">
                      Edited from {chosen.title}.{" "}
                      <button
                        type="button"
                        className="text-button"
                        onClick={() =>
                          replace(({ bodies: _, duration: __, ...s }) => s)
                        }
                      >
                        Restore {chosen.title}
                      </button>
                    </p>
                  )}
                  <p className="threebody-explanation">
                    {description.explanation}
                  </p>
                </>
              ) : (
                <p className="note">Reading the configurations…</p>
              )}
              <h3 className="garden-section">Motion</h3>
              <fieldset disabled={exporting} className="garden-reveal">
                <Field label="Speed" help={threeBodyHelp.speed}>
                  <input
                    type="number"
                    min={speeds[0]}
                    max={speeds[1]}
                    step="any"
                    value={Number.isNaN(study.speed) ? "" : study.speed}
                    onChange={(e) => {
                      pause();
                      present({ speed: e.currentTarget.valueAsNumber });
                    }}
                  />
                </Field>
                {select<SpaceCameraMode>(
                  "Camera while playing",
                  study.camera,
                  [
                    ["hold", "Hold your view"],
                    ["orbit", "Orbit once around"],
                  ],
                  (camera) => present({ camera }),
                  spaceHelp.camera,
                )}
                <MotionExportSettings
                  state={exportState}
                  id="threebody-space-export-settings"
                  cyclic={false}
                  disclosure={exportSection}
                />
              </fieldset>
              <button
                className="animation-export"
                disabled={
                  !canPlay ||
                  !!windowError ||
                  exportState.formats?.[exportState.chosen] !== "yes" ||
                  Math.ceil((end / study.speed) * exportState.fps) > 7200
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
              <h3 className="garden-section">Trails and frame</h3>
              <div className="pair">
                {select<Trail>(
                  "Trail",
                  study.trail,
                  [
                    ["whole", "Whole so far"],
                    ["window", "Moving window"],
                  ],
                  (trail) =>
                    present({
                      trail,
                      ...(!windowValid && { window: drawnWindow }),
                    }),
                  threeBodyHelp.trail,
                )}
                <Field label="Trail length" help={threeBodyHelp.window}>
                  <input
                    type="number"
                    min={windows[0]}
                    max={windows[1]}
                    step="any"
                    disabled={study.trail !== "window"}
                    value={Number.isNaN(study.window) ? "" : study.window}
                    onChange={(e) =>
                      present({ window: e.currentTarget.valueAsNumber })
                    }
                  />
                </Field>
              </div>
              {select<SpaceFraming>(
                "Frame",
                study.framing,
                [
                  ["whole", "The whole history"],
                  ["close", "The close dance"],
                  ["pair", "Follow bodies 1 and 2"],
                ],
                (framing) =>
                  present({
                    framing,
                    view: { ...study.view, panX: 0, panY: 0 },
                  }),
                spaceHelp.framing,
              )}
              <CheckSetting
                label="The whole path, faintly"
                topic="The whole path, faintly"
                checked={study.ghost}
                onChange={(ghost) => present({ ghost })}
                help={threeBodyHelp.ghost}
              />
              <CheckSetting
                label="Connecting triangle"
                topic="Connecting triangle"
                checked={study.triangle}
                onChange={(triangle) => present({ triangle })}
                help={threeBodyHelp.triangle}
              />
              <CheckSetting
                label="The history's plane, faintly"
                topic="The history's plane, faintly"
                checked={study.plane}
                onChange={(plane) => present({ plane })}
                help={spaceHelp.plane}
              />
              {corpus && chosen && bodies && (
                <>
                  <h3 className="garden-section">Initial state</h3>
                  <div className="note threebody-units">
                    <p>
                      {spaceHelp.units.brief}{" "}
                      <button
                        type="button"
                        className="text-button"
                        aria-expanded={unitsMore}
                        aria-controls="threebody-space-units-more"
                        onClick={() => setUnitsMore((m) => !m)}
                      >
                        {unitsMore ? "Show less" : "Show more"}
                      </button>
                    </p>
                    <p id="threebody-space-units-more" hidden={!unitsMore}>
                      {spaceHelp.units.more}
                    </p>
                  </div>
                  {bodies.map(bodyEditor)}
                  {scalar(
                    "Duration",
                    "Duration",
                    spaceDuration(study, chosen),
                    (duration) => edit((s) => ({ ...s, duration })),
                    threeBodyHelp.duration,
                  )}
                </>
              )}
              {history && d && (
                <>
                  <h3 className="garden-section">This history</h3>
                  {facts(history)}
                </>
              )}
              <h3 className="garden-section">About this configuration</h3>
              {corpus && chosen && bodies && (
                <div className="threebody-about">
                  {moved && (
                    <p className="note">
                      These statements are about {chosen.title} as published,
                      not about your edited state.
                    </p>
                  )}
                  <p>
                    <strong>Periodicity.</strong> {chosen.periodicity}.
                  </p>
                  <p>
                    <strong>Stability.</strong> {chosen.stability}.
                  </p>
                  <p>
                    <strong>Numerical evidence.</strong> {chosen.observed}.
                  </p>
                  <p className="note">{chosen.source}.</p>
                </div>
              )}
              <h3 className="garden-section">Appearance</h3>
              <LineWeightField
                value={study.weight}
                onChange={(weight) => setStudy((s) => ({ ...s, weight }))}
              />
              {!claimed && !halted && message && (
                <div className="study-error" role="alert">
                  <p>
                    {title ? `${title}: ` : ""}
                    {message}
                  </p>
                  {!title && (
                    <button type="button" onClick={again}>
                      Try again
                    </button>
                  )}
                </div>
              )}
            </aside>
            <section className="workspace-stage" aria-label="The bodies">
              <div className="workspace-figure">
                {artwork}
                <div className="workspace-notes">
                  <div className="workspace-view-row threebody-camera">
                    <Orientation
                      basis={turntableBasis(drawnView.yaw, drawnView.pitch)}
                      dark={theme.dark}
                      onTurn={(name) => manual(turnTo(study.view, name))}
                    />
                    <ul className="threebody-legend">
                      {masses.map((m, i) => (
                        <li key={i} data-body={i + 1}>
                          <span
                            className="threebody-swatch"
                            style={{ background: inks[i] }}
                          />
                          {bodyName(i)} · mass {readout(m, 4)}
                        </li>
                      ))}
                    </ul>
                    <button type="button" onClick={home}>
                      Reset view
                    </button>
                  </div>
                  <p className="note threebody-frame-note">
                    {frameNote[study.framing]}
                  </p>
                  {history && t && d && (
                    <div className="threebody-history">
                      <p role="status" className="threebody-status">
                        The integration {terminalText[t.reason]} at t ={" "}
                        {readout(t.time, 6)}
                        {t.reason === "encounter"
                          ? `: bodies ${t.pair[0]} and ${t.pair[1]} came within ${readout(t.separation, 3)}`
                          : ""}
                        {t.reason !== "end"
                          ? `, before the ${readout(shown!.request.duration, 6)} asked for`
                          : ""}
                        .
                      </p>
                      {history.kept && (
                        <p className="note threebody-reference">
                          {referenceNote(compared, history.final.time)}
                        </p>
                      )}
                    </div>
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
