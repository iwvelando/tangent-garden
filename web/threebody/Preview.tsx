// Three bodies: the planar Newtonian problem as a study over the notebook.
// One request prepares a finite, immutable history in the worker; playback,
// seeking, stills and movies select its samples by physical time, or follow
// a long history's cubics (kept.ts). Nothing reintegrates, and nothing is
// drawn past the terminal state. A long history shows its progress as it is
// integrated. A comparison prepares a twin with the history in the same request
// and draws both on one clock and frame. The configuration descriptor
// (configurations.ts) and the Go corpus supply every case's text and
// defaults.
import {
  count as formatCount,
  elapsed,
  liveReadout,
  mebibytes,
  progressPercent,
  readout,
} from "../number-format";
import {
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { WorkspaceHeader, useWorkspaceViewport } from "../Workspace";
import { PathWorkshopContext } from "../paths/Context";
import { ZoetropeContext } from "../zoetrope/Context";
import { defaultZoetrope } from "../zoetrope/model";
import { defaultHistoryPhysical, referenceNote } from "./print";
import { ExportImageMenu } from "../ExportImageMenu";
import type { Still } from "../export-image";
import { EngineClient, EngineError } from "../engine-client";
import { CheckSetting, Field, FieldErrorContext } from "../Field";
import { LatestSession } from "../latest-session";
import type { PlotCamera } from "../planar-link";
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
import type { ThreeBodyEntry } from "./Context";
import {
  bodyInks,
  frameOf,
  shownState,
  ThreeBodyDrawing,
  type ThreeBodyDrawingProps,
} from "./Drawing";
import { threeBodyMovie, threeBodyStill } from "./export";
import {
  beginFollowing,
  followed,
  FollowingProgress,
  type Following,
} from "./Following";
import { keptRecord } from "./kept";
import { isLong, type FollowProgress } from "./long";
import {
  threeBodyConfigurations,
  threeBodyNames,
  type ThreeBodyName,
} from "./configurations";
import {
  configurationTwin,
  defaultThreeBody,
  edited,
  pairEnd,
  twinShift,
  massesTotalOne,
  massTotal,
  refusedField,
  replaced,
  resumed,
  studyBodies,
  studyDuration,
  switchConfiguration,
  terminalText,
  threeBodyHelp,
  threeBodyLimits,
  threeBodyPage,
  threeBodyRequest,
  type ThreeBodyBodies,
  type ThreeBodyBody,
  type ThreeBodyCase,
  type ThreeBodyComparison,
  type ThreeBodyFraming,
  type ThreeBodyPair,
  type ThreeBodyPrepared,
  type ThreeBodyRequest,
  type ThreeBodyStudy,
  type ThreeBodyTwin,
  type Trail,
} from "./model";
import "../garden/garden.css";
import "./threebody.css";

// The corpus, read once from the engine for every study.
let corpusLoad: Promise<ThreeBodyCase[]> | undefined;
function loadCorpus() {
  if (!corpusLoad) {
    const client = new EngineClient();
    corpusLoad = client.threeBodyCorpus().finally(() => client.dispose());
    corpusLoad.catch(() => (corpusLoad = undefined));
  }
  return corpusLoad;
}

// What the session asks for: a history, or a history and its twin.
type Asked = { request: ThreeBodyRequest; twin?: ThreeBodyTwin };
type Shown = {
  key: string;
  history: ThreeBodyPrepared;
  request: ThreeBodyRequest;
  prepare: number;
  // The study it was prepared for, which stopping another returns to.
  study: ThreeBodyStudy;
  // The twin as asked for and as prepared, when comparing.
  twin?: {
    asked: ThreeBodyTwin;
    history: ThreeBodyPrepared;
    bodies: ThreeBodyBodies;
    comparison: ThreeBodyComparison;
  };
};
const bodyName = (i: number) => `Body ${i + 1}`;
const topics = {
  mass: (i: number) => `${bodyName(i)} mass`,
  position: (i: number, axis: "x" | "y") => `${bodyName(i)} position ${axis}`,
  velocity: (i: number, axis: "x" | "y") => `${bodyName(i)} velocity ${axis}`,
  twin: "Twin size",
};
const componentName = (w: ThreeBodyTwin) => `${w.kind} ${w.axis}` as const;
// An engine refusal's path as the field that shows it: a coordinate's own
// control, and the speed and a close start on the vector's x.
function topicOf(path: string) {
  const f = refusedField(path);
  if (!f) return undefined;
  if (f === "duration") return "Duration";
  if (f === "twin-size") return topics.twin;
  const [kind, index, axis] = f.split("-");
  const i = Number(index);
  return kind === "mass"
    ? topics.mass(i)
    : kind === "position"
      ? topics.position(i, axis as "x" | "y")
      : topics.velocity(i, axis as "x" | "y");
}

// How published values become the study's units, when they differ: masses
// over their total, lengths over the farthest body's distance and times
// times √(M/λ³).
function rescaling(c: ThreeBodyCase) {
  const off = (v: number) => Math.abs(v - 1) > 1e-6;
  const parts = [
    ...(off(c.length) ? [`lengths by ${readout(c.length, 6)}`] : []),
    ...(off(c.timeFactor)
      ? [`times multiplied by ${readout(c.timeFactor, 6)}`]
      : []),
  ];
  return parts.length
    ? `Published masses are divided by their total, ${parts.join(" and ")}.`
    : "";
}

// A total near 1 keeps the digits that show how far it is from 1.
const totalText = (total: number) =>
  readout(total, Math.abs(total - 1) < 1e-5 ? 12 : 6);

export function ThreeBodyPreview({
  entry,
  onReturn,
}: {
  entry: ThreeBodyEntry;
  onReturn: (via: "keyboard" | "pointer") => void;
}) {
  const theme = useTheme(),
    dialog = useRef<HTMLDialogElement>(null),
    back = useRef<HTMLButtonElement>(null),
    quiet = useQuietFocus(dialog);
  const [study, setStudy] = useState<ThreeBodyStudy>(() =>
    structuredClone(entry.study.threeBody ?? defaultThreeBody),
  );
  const [corpus, setCorpus] = useState<ThreeBodyCase[]>();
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
  // The mass last changed, which a total other than 1 is refused under.
  const [lastMass, setLastMass] = useState(2);
  const [unitsMore, setUnitsMore] = useState(false);
  const scalarClient = useRef<EngineClient | null>(null),
    generation = useRef(0),
    jobs = useRef(new Set<Promise<void>>());
  const session = useRef<LatestSession<
    Asked,
    { result: ThreeBodyPrepared | ThreeBodyPair; prepare: number }
  > | null>(null);
  // The twin last compared, which turning the comparison on again restores
  // until another configuration is chosen.
  const lastTwin = useRef<ThreeBodyTwin | undefined>(undefined);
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
  const drum = useContext(ZoetropeContext);
  const drumEntry = useRef<HTMLButtonElement>(null),
    drumWrap = useRef<HTMLSpanElement>(null),
    drumQuiet = useQuietFocus(drumWrap);

  const chosen = corpus?.find((c) => c.name === study.configuration);
  const request = chosen && threeBodyRequest(study, chosen);
  const asked: Asked | undefined = request && {
    request,
    ...(study.twin && { twin: study.twin }),
  };
  const key = asked ? JSON.stringify(asked.twin ? asked : asked.request) : "";
  const current = !!shown && shown.key === key;
  const history = shown?.history;
  const twin = shown?.twin;
  // One clock for the pair, to the later of the two ends.
  const end = history ? pairEnd(history, twin?.history) : 0;
  const bodies = chosen && studyBodies(study, chosen);
  const masses = useMemo(
    () => (shown?.request.bodies ?? bodies ?? []).map((b) => b.mass),
    [shown, JSON.stringify(bodies?.map((b) => b.mass))],
  );

  // Every number the engine admits is checked there; the total mass is
  // checked here too, so the refusal can name the mass just changed.
  const massError =
    bodies &&
    bodies.every((b) => Number.isFinite(b.mass)) &&
    !massesTotalOne(bodies)
      ? {
          field: topics.mass(lastMass),
          message: `The masses must total 1; these total ${totalText(massTotal(bodies))}.`,
        }
      : undefined;
  const { speeds, windows } = threeBodyLimits;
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
  // The trail length drawn: the last one admitted, so a value being
  // retyped, emptied or out of range never reaches the drawing. Whole
  // trails bring it back to the field (see Trail).
  const [drawnWindow, setDrawnWindow] = useState(study.window);
  if (windowValid && drawnWindow !== study.window) setDrawnWindow(study.window);
  // A refused speed or trail length would enter a link or an export's
  // record as entered, so neither is offered until it is corrected.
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
      async (client, q: Asked) => {
        const progress = (p: FollowProgress) =>
          setFollowing((f) => followed(f, p));
        return q.twin
          ? client.threeBodyPair(q.request, q.twin, progress)
          : client.threeBody(q.request, progress);
      },
    );
    scalarClient.current = new EngineClient();
    let live = true;
    loadCorpus().then(
      (cases) => live && setCorpus(cases),
      // Before the corpus there is no request, so its refusal is the
      // empty request's.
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
  // briefly, as the ordinary editor does; the session keeps only the newest
  // unsent request, and a reply for an older one never replaces it.
  useEffect(() => {
    if (!asked || current || massError || scalarError || scalarPending) return;
    const q = asked;
    const timer = setTimeout(
      () => {
        setFollowing(beginFollowing(q.request));
        session.current!.update(
          q,
          (r) => {
            setFollowing(undefined);
            const pair = q.twin ? (r.result as ThreeBodyPair) : undefined;
            setShown({
              key,
              history: pair ? pair.reference : (r.result as ThreeBodyPrepared),
              request: q.request,
              prepare: r.prepare,
              study: structuredClone(study),
              ...(pair && {
                twin: {
                  asked: q.twin!,
                  history: pair.twin,
                  bodies: pair.bodies,
                  comparison: pair.comparison,
                },
              }),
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
      if (isLong(q.request)) session.current?.interrupt();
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
    setStudy((s) => resumed(s, was));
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
  // Stop and any edit to the history end a motion and return to its start.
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
  // The initial state, duration and configuration end a motion before they
  // change; speed pauses it; presentation keeps it.
  const edit = (change: (s: ThreeBodyStudy) => ThreeBodyStudy) => {
    endFilm();
    setStudy(change);
  };
  const present = (change: Partial<ThreeBodyStudy>) =>
    setStudy((s) => ({ ...s, ...change }));
  // A whole initial state replaces every field's value: evaluations begun
  // before it are dropped rather than applied to it.
  const replace = (change: (s: ThreeBodyStudy) => ThreeBodyStudy) => {
    generation.current++;
    setLastMass(2);
    edit((s) => replaced(change(s), s));
  };
  // Make physical raises this history along a time axis into a braid; the
  // study stays beneath it, and returning keeps the settings here. A
  // comparison prints its first history.
  const openPhysical = (via: "keyboard" | "pointer") => {
    if (!ready || !history || !shown || !chosen) return;
    pause();
    const { open: _, ...kept } =
      study.physical ??
      defaultHistoryPhysical(
        threeBodyConfigurations[study.configuration].print,
        2,
        history.final.time,
      );
    const { garden: __, lace: ___, shorten: ____, ...base } = entry.study;
    pathWorkshop.begin({
      notebook: "2d",
      study: entry.study,
      link: (physical) => ({ ...base, threeBody: { ...study, physical } }),
      history: {
        dimension: 2,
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
        ...(study.twin && { twin: true }),
      },
      name: chosen.title,
      settings: kept,
      keep: (physical) =>
        setStudy((s) => ({
          ...s,
          physical: physical as NonNullable<ThreeBodyStudy["physical"]>,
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
  // The zoetrope plays one period of this history, which stays beneath it;
  // returning keeps the drum's settings here.
  const openZoetrope = (via: "keyboard" | "pointer") => {
    if (!ready || !shown || !chosen) return;
    pause();
    const { open: _, ...kept } =
      study.zoetrope ?? structuredClone(defaultZoetrope);
    const { garden: __, lace: ___, shorten: ____, ...base } = entry.study;
    drum.begin({
      history: structuredClone(shown.request),
      period: chosen.period,
      configuration: {
        name: chosen.name,
        title: chosen.title,
        source: chosen.source,
      },
      edited: study.bodies !== undefined,
      settings: kept,
      keep: (zoetrope) => setStudy((s) => ({ ...s, zoetrope })),
      link: (zoetrope) => ({ ...base, threeBody: { ...study, zoetrope } }),
      via,
      restoreFocus: (returnVia) => {
        if (returnVia === "pointer") drumQuiet.onPointerDown();
        else drumQuiet.onKeyDownCapture();
        drumQuiet.quiet();
        drumEntry.current?.focus({ preventScroll: true });
      },
    });
  };
  // A link that saved the workshop or the drum open reopens it once its
  // history is ready.
  const reopened = useRef(false);
  useEffect(() => {
    if (reopened.current || !ready || !history) return;
    reopened.current = true;
    const { physical, zoetrope } = entry.study.threeBody ?? {};
    if (physical?.open) openPhysical("keyboard");
    else if (zoetrope?.open) openZoetrope(entry.via);
  }, [ready, !!history]);
  // One value of one body, from the configuration's state the first time;
  // every other value stays as it was.
  const editBody = (i: number, change: (b: ThreeBodyBody) => ThreeBodyBody) =>
    edit((s) => {
      const c = corpus!.find((k) => k.name === s.configuration)!;
      const next = structuredClone(studyBodies(s, c)) as ThreeBodyBodies;
      next[i] = change(next[i]);
      return { ...s, bodies: next };
    });
  // The twin changes the second history, so it ends a motion as an initial
  // state edit does.
  const editTwin = (change: (w: ThreeBodyTwin) => ThreeBodyTwin) =>
    edit((s) => (s.twin ? { ...s, twin: change(s.twin) } : s));
  const compare = (on: boolean) =>
    edit(({ twin, ...s }) => {
      if (!on) {
        if (twin) lastTwin.current = twin;
        return s;
      }
      return {
        ...s,
        twin: lastTwin.current ?? configurationTwin(s.configuration),
      };
    });
  const manual = (camera: PlotCamera) =>
    setStudy((s) => ({ ...s, view: camera }));

  const time = (film?.progress ?? (finished ? 1 : 0)) * end;
  const frame = useMemo(
    () =>
      history &&
      frameOf(
        history,
        masses,
        study.framing as ThreeBodyFraming,
        twin?.history,
      ),
    [history, twin, study.framing],
  );
  const drawing = (): ThreeBodyDrawingProps | undefined =>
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
      camera: study.view,
      dark: theme.dark,
      scheme: theme.scheme,
      weight: study.weight,
      twin: twin?.history,
    };
  const quality = (h: ThreeBodyPrepared) => ({
    accepted: h.accepted,
    rejected: h.rejected,
    energyError: h.diagnostics.energyError,
    momentumError: h.diagnostics.momentumError,
    angularError: h.diagnostics.angularError,
    centerError: h.diagnostics.centerError,
    closest: h.diagnostics.closest,
    closestTime: h.diagnostics.closestTime,
    stepError: h.diagnostics.stepError,
  });
  const record = () => {
    const q = shown!.request;
    const h = shown!.history;
    return {
      kind: "three-bodies",
      model:
        "planar Newtonian point masses, G = 1: r̈ᵢ = Σⱼ≠ᵢ mⱼ (rⱼ − rᵢ)/|rⱼ − rᵢ|³",
      units:
        "G = 1, total mass 1; the configurations put the body farthest from the center of mass at distance 1; time unit √(L³/GM)",
      configuration: study.configuration,
      source: chosen?.source,
      edited: edited(study),
      bodies: q.bodies,
      duration: q.duration,
      method: {
        integrator: "Dormand–Prince 5(4)",
        tolerance: h.diagnostics.tolerance,
        floor: h.diagnostics.floor,
        attempts: h.kept
          ? threeBodyLimits.longAttempts
          : threeBodyLimits.attempts,
        rejections: threeBodyLimits.rejections,
        drift: threeBodyLimits.drift,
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
      ...(shown!.twin && { twin: twinRecord(shown!.twin) }),
      bodyInks: ["base", "derived", "third"],
      // Page coordinates of a point (x, y) at zoom 1 before the pan:
      // (500 + (x − cx)·k, 380 − (y − cy)·k).
      frame,
      trail: study.trail === "whole" ? "whole" : { window: study.window },
      ghost: study.ghost,
      triangle: study.triangle,
      framing: study.framing,
      view: study.view,
      theme: theme.dark ? "dark" : "light",
      scheme: theme.scheme,
      weight: study.weight,
    };
  };
  // The twin: what was moved and how, its starting state as integrated, how
  // it ended, its quality and the comparison over the shared samples.
  const twinRecord = (w: NonNullable<Shown["twin"]>) => {
    const c = w.comparison;
    return {
      perturbation: {
        ...w.asked,
        units: w.asked.kind === "position" ? "length units" : "velocity units",
        others: twinShift(shown!.request.bodies, w.asked),
      },
      bodies: w.bodies,
      terminal: w.history.terminal,
      final: w.history.final,
      ...(w.history.kept
        ? { kept: { steps: w.history.available } }
        : { samples: { available: w.history.available } }),
      quality: quality(w.history),
      comparison: {
        metric:
          "the largest |rᵢ′ − rᵢ| over bodies i at each shared sample or kept step, in the integration's coordinates, never aligned",
        common: c.common,
        end: c.end,
        largest: c.largest,
        largestTime: c.largestTime,
        crossings: c.crossings,
        retainedBytes: c.retainedBytes,
      },
      style:
        "the twin's trails dashed and its markers hollow, in the same inks",
    };
  };
  const motionRecord = () => ({
    speed: study.speed,
    duration: end / study.speed,
    repeat: "once",
    time: "physical t = p · end, end the history's last time",
  });
  async function still(format: string, settings: Still) {
    const props = drawing();
    if (!ready || windowError || !props) return;
    const id = ++exportGeneration.current;
    try {
      await threeBodyStill(
        format as "svg" | "png",
        props,
        {
          ...record(),
          time: props.time,
          shown: shownState(history!, time),
          ...(twin && { twinShown: shownState(twin.history, time) }),
        },
        () => id === exportGeneration.current,
        settings,
      );
    } catch (e) {
      if (id === exportGeneration.current)
        setError({ message: (e as Error).message, key });
    }
  }
  // The movie freezes the history, view and appearance when it starts;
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
      await threeBodyMovie({
        drawing: props,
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
    study.framing,
    study.view,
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
  const progress = film?.progress ?? (finished ? 1 : 0);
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
  const description = threeBodyConfigurations[study.configuration];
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
    <Field label={label} topic={topic} help={help}>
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
  const vector = (
    i: number,
    b: ThreeBodyBody,
    kind: "position" | "velocity",
  ) => (
    <div className="pair">
      {(["x", "y"] as const).map((axis) =>
        scalar(
          topics[kind](i, axis),
          `${kind === "position" ? "Position" : "Velocity"} ${axis}`,
          b[kind][axis],
          (v) =>
            editBody(i, (x) => ({ ...x, [kind]: { ...x[kind], [axis]: v } })),
          threeBodyHelp[kind],
        ),
      )}
    </div>
  );
  const bodyEditor = (b: ThreeBodyBody, i: number) => (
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
      {vector(i, b, "position")}
      {vector(i, b, "velocity")}
    </fieldset>
  );
  // A history's steps, samples and conservation; the pair's preparation and
  // retained bytes are shown once, under the history.
  const facts = (h: ThreeBodyPrepared) => {
    const q = h.diagnostics;
    const first = h === history;
    return (
      <dl className="threebody-facts">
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
        <dt>Angular momentum change</dt>
        <dd>{readout(q.angularError, 2)}, relative</dd>
        <dt>Center of mass off its line</dt>
        <dd>{readout(q.centerError, 2)}</dd>
        <dt>Closest approach</dt>
        <dd>
          {readout(q.closest, 3)} at t = {readout(q.closestTime, 4)}
        </dd>
        <dt>Largest step error</dt>
        <dd>
          {readout(q.stepError, 2)} of the tolerance {readout(q.tolerance)}
        </dd>
        {first && (
          <>
            <dt>Prepared</dt>
            <dd>
              {h.kept
                ? `${readout(shown!.prepare / 1000, 3)} s`
                : `${readout(shown!.prepare, 3)} ms`}{" "}
              in the worker;{" "}
              {twin
                ? `${mebibytes(twin.comparison.retainedBytes)} retained for both`
                : `${mebibytes(q.retainedBytes)} retained`}
            </dd>
          </>
        )}
      </dl>
    );
  };
  // What the twin changes, in its units, and what it keeps.
  const twinStatement = (w: ThreeBodyTwin, b: readonly ThreeBodyBody[]) => {
    const units = w.kind === "position" ? "length" : "velocity";
    const kept = w.kind === "position" ? "center of mass" : "momentum";
    const others = [0, 1, 2].filter((j) => j !== w.body).map(bodyName);
    const signed = (v: number) =>
      v >= 0 ? `larger by ${readout(v, 6)}` : `smaller by ${readout(-v, 6)}`;
    const first = `The twin's ${bodyName(w.body).toLowerCase()} starts with ${componentName(w)} ${signed(w.size)} ${units} units.`;
    if (w.size === 0) return `${first} The twin is the history itself.`;
    if (w.conserve)
      return `${first} ${others.join(" and ")} each start ${signed(twinShift(b, w))}, so the ${kept} is unchanged; nothing else differs.`;
    return `${first} Nothing else differs, so the ${kept} changes by ${readout(Math.abs(b[w.body].mass * w.size), 3)}.`;
  };
  const comparison = twin?.comparison;
  // A checked twin's evidence holds only for that twin of the unedited
  // configuration.
  const evidence =
    study.twin &&
    !changed &&
    JSON.stringify(study.twin) === JSON.stringify(description.twin)
      ? description.twinEvidence
      : undefined;
  // The separation at the shown moment, while both histories last.
  const shownSample = history ? shownState(history, time).sample : -1;
  const apart =
    comparison &&
    typeof shownSample === "number" &&
    shownSample < comparison.common &&
    !(history?.kept && time > comparison.end)
      ? comparison.separation[shownSample]
      : undefined;
  const stopped =
    twin &&
    history &&
    (twin.history.available < history.available
      ? "the twin"
      : history.available < twin.history.available
        ? "the history"
        : undefined);
  const artwork = (
    <div ref={view} className="garden-view workspace-view">
      {props ? (
        <ThreeBodyDrawing {...props} busy={!ready} onCamera={manual} />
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
      id="threebody-playback"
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
      aria-labelledby="threebody-title"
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
        eyebrow={<>Newtonian gravity · G = 1, total mass 1</>}
        title="Three bodies"
        titleId="threebody-title"
      >
        <ShareLink
          notebook="2d"
          // One mode per link: another overlay there would open instead.
          study={() => {
            const { garden: _, lace: __, shorten: ___, ...base } = entry.study;
            return { ...base, threeBody: study };
          }}
          disabled={!valid || !current || !presentable}
        />
        <ExportImageMenu
          kind="three-bodies"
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
                Three point masses pull on one another. Their history is
                integrated once; playback, the slider and every export show it
                by its physical time.
              </p>
              <p className="note garden-gestures">
                Drag to pan; scroll or pinch to zoom. Keys: arrows, + / −, Home.
              </p>
              <h3 className="garden-section threebody-first">Configuration</h3>
              {corpus && chosen && bodies ? (
                <>
                  {select<ThreeBodyName>(
                    "Configuration",
                    study.configuration,
                    threeBodyNames.map((n) => [
                      n,
                      corpus.find((c) => c.name === n)?.title ?? n,
                    ]),
                    (name) => {
                      lastTwin.current = undefined;
                      replace((s) => switchConfiguration(s, name));
                      setFinished(
                        threeBodyConfigurations[name].defaults.opens === "end",
                      );
                    },
                    threeBodyHelp.configuration,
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
              <h3 className="garden-section">Comparison</h3>
              <CheckSetting
                label="Compare with a twin"
                topic="Compare with a twin"
                checked={!!study.twin}
                disabled={!corpus || exporting}
                onChange={compare}
                help={threeBodyHelp.twin}
              />
              {study.twin && bodies && (
                <fieldset disabled={exporting} className="threebody-twin">
                  <div className="pair">
                    {select<string>(
                      "Body",
                      String(study.twin.body),
                      [0, 1, 2].map((i) => [String(i), bodyName(i)]),
                      (v) =>
                        editTwin((w) => ({
                          ...w,
                          body: Number(v) as 0 | 1 | 2,
                        })),
                      threeBodyHelp.twinBody,
                    )}
                    {select<string>(
                      "Component",
                      `${study.twin.kind}-${study.twin.axis}`,
                      [
                        ["position-x", "Position x"],
                        ["position-y", "Position y"],
                        ["velocity-x", "Velocity x"],
                        ["velocity-y", "Velocity y"],
                      ],
                      (v) => {
                        const [kind, axis] = v.split("-") as [
                          ThreeBodyTwin["kind"],
                          ThreeBodyTwin["axis"],
                        ];
                        editTwin((w) => ({ ...w, kind, axis }));
                      },
                      threeBodyHelp.twinComponent,
                    )}
                  </div>
                  {scalar(
                    topics.twin,
                    "Size",
                    study.twin.size,
                    (size) => editTwin((w) => ({ ...w, size })),
                    threeBodyHelp.twinSize,
                  )}
                  <CheckSetting
                    label="Keep the center of mass and momentum"
                    topic="Keep the center of mass and momentum"
                    checked={study.twin.conserve}
                    onChange={(conserve) =>
                      editTwin((w) => ({ ...w, conserve }))
                    }
                    help={threeBodyHelp.conserve}
                  />
                  <p className="note threebody-twin-statement">
                    {twinStatement(study.twin, bodies)}
                  </p>
                </fieldset>
              )}
              {evidence && (
                <p className="note threebody-twin-evidence">
                  <strong>Numerical evidence.</strong> {evidence}
                </p>
              )}
              {twin && comparison && current && (
                <dl className="threebody-facts threebody-comparison">
                  <dt>Compared</dt>
                  <dd>
                    {comparison.common > 0
                      ? `t = 0 to ${readout(comparison.end, 6)}, ${formatCount(comparison.common)} shared ${history?.kept ? "steps" : "samples"}`
                      : `no shared ${history?.kept ? "steps" : "samples"}`}
                    {stopped ? `; ${stopped} stopped first` : ""}
                  </dd>
                  <dt>Largest separation</dt>
                  <dd>
                    {readout(comparison.largest, 3)} at t ={" "}
                    {readout(comparison.largestTime, 4)}
                  </dd>
                  {comparison.crossings.map((x) => (
                    <Fragment key={x.threshold}>
                      <dt>Past {readout(x.threshold)}</dt>
                      <dd>
                        {x.reached
                          ? `t = ${readout(x.time, 4)}`
                          : "not within the comparison"}
                      </dd>
                    </Fragment>
                  ))}
                </dl>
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
                <MotionExportSettings
                  state={exportState}
                  id="threebody-export-settings"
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
              {chosen && (
                <>
                  <h3 className="garden-section">Zoetrope</h3>
                  {chosen.period > 0 ? (
                    <>
                      <p className="note">
                        One period, cut into pictures around a slotted drum,
                        plays again when the drum turns.
                      </p>
                      <span
                        ref={drumWrap}
                        onPointerDown={drumQuiet.onPointerDown}
                        onKeyDownCapture={drumQuiet.onKeyDownCapture}
                      >
                        <button
                          ref={drumEntry}
                          type="button"
                          disabled={!ready || exporting}
                          onClick={(e) =>
                            openZoetrope(
                              e.detail === 0 ? "keyboard" : "pointer",
                            )
                          }
                        >
                          Open the zoetrope…
                        </button>
                      </span>
                    </>
                  ) : (
                    <p className="note">
                      A zoetrope repeats forever, so it needs a motion that
                      returns to its start. This one is {chosen.periodicity}.
                    </p>
                  )}
                </>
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
              {select<ThreeBodyFraming>(
                "Frame",
                study.framing,
                [
                  ["whole", "The whole history"],
                  ["close", "The close dance"],
                ],
                (framing) =>
                  present({ framing, view: { x: 0, y: 0, zoom: 1 } }),
                threeBodyHelp.framing,
              )}
              <label className="check">
                <input
                  type="checkbox"
                  checked={study.ghost}
                  onChange={(e) => present({ ghost: e.currentTarget.checked })}
                />
                The whole path, faintly
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={study.triangle}
                  onChange={(e) =>
                    present({ triangle: e.currentTarget.checked })
                  }
                />
                Connecting triangle
              </label>
              {corpus && chosen && bodies && (
                <>
                  <h3 className="garden-section">Initial state</h3>
                  <div className="note threebody-units">
                    <p>
                      {threeBodyHelp.units.brief}{" "}
                      <button
                        type="button"
                        className="text-button"
                        aria-expanded={unitsMore}
                        aria-controls="threebody-units-more"
                        onClick={() => setUnitsMore((m) => !m)}
                      >
                        {unitsMore ? "Show less" : "Show more"}
                      </button>
                    </p>
                    <p id="threebody-units-more" hidden={!unitsMore}>
                      {threeBodyHelp.units.more}
                    </p>
                  </div>
                  {bodies.map(bodyEditor)}
                  {scalar(
                    "Duration",
                    "Duration",
                    studyDuration(study, chosen),
                    (duration) => edit((s) => ({ ...s, duration })),
                    threeBodyHelp.duration,
                  )}
                </>
              )}
              {history && d && (
                <>
                  <h3 className="garden-section">
                    {twin ? "The history" : "This history"}
                  </h3>
                  {facts(history)}
                  {twin && (
                    <>
                      <h3 className="garden-section">The twin</h3>
                      {facts(twin.history)}
                    </>
                  )}
                </>
              )}
              <h3 className="garden-section">About this configuration</h3>
              {corpus && chosen && bodies && (
                <>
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
                    {chosen.period > 0 && (
                      <p>Period {readout(chosen.period, 9)} time units.</p>
                    )}
                    <p className="note">
                      {chosen.source}. {rescaling(chosen)}
                    </p>
                  </div>
                </>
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
                  <div className="workspace-view-row">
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
                    <button
                      type="button"
                      onClick={() => manual({ x: 0, y: 0, zoom: 1 })}
                    >
                      Reset view
                    </button>
                  </div>
                  {twin && comparison && (
                    <>
                      <p className="note threebody-key">
                        Solid, filled: the history. Dashed, hollow: its twin.
                      </p>
                      {/* The separation spans many orders of magnitude, so it
                            keeps significant digits rather than fixed decimals. */}
                      <p
                        className="note threebody-separation"
                        aria-live="off"
                        data-separation={apart}
                      >
                        {apart !== undefined
                          ? `Farthest any body is from its twin: ${readout(apart, 2)}`
                          : `Compared until t = ${readout(comparison.end, 6)}, where ${stopped ?? "both"} stopped`}
                      </p>
                    </>
                  )}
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
                        {twin &&
                          ` The twin ${terminalText[twin.history.terminal.reason]} at t = ${readout(twin.history.terminal.time, 6)}${
                            twin.history.terminal.reason === "encounter"
                              ? `: bodies ${twin.history.terminal.pair[0]} and ${twin.history.terminal.pair[1]} came within ${readout(twin.history.terminal.separation, 3)}`
                              : ""
                          }.`}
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
