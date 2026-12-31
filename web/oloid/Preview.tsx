// The rolling oloid (docs/spatial-study.md, The oloid rolling over its
// footprint), over the retained 3D notebook. Go rolls the body in the
// worker: the roll's samples and the body's rulings once per source,
// cycles and samples, and the exact instant at every other φ shown, so a
// seek draws the same thing however it was reached. Play, pause and seek
// move φ; stills, movies and links are the study's.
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
import { Field, FieldErrorContext } from "../Field";
import { LegendEntries } from "../Legend";
import { MotionExportSettings, useMotionExport } from "../MotionExportSettings";
import { useDisclosure } from "../useDisclosure";
import { ProgressSlider } from "../ProgressSlider";
import { revealDrawing } from "../revealDrawing";
import { play } from "../playback";
import { createGesture } from "../gestures";
import { cycles as repeats, repeatChoices, type Repeat } from "../timing";
import { LatestSession } from "../latest-session";
import { ShareLink } from "../ShareLink";
import { useTheme } from "../useTheme";
import { useQuietFocus } from "../quiet-focus";
import {
  ScalarInput,
  ScalarStatus,
  type ScalarDraft,
  type ScalarState,
} from "../ScalarInput";
import {
  count as formatCount,
  elapsed,
  liveReadout,
  progressPercent,
  readout,
} from "../number-format";
import { spatialStudy, type SpatialStudy } from "../spatial/link";
import { OloidWorkshopContext, type OloidEntry } from "./Context";
import { defaultOloidPhysical } from "./physical";
import { oloidMovie, oloidStill, phiOfTime, shownView } from "./export";
import {
  defaultOloid,
  endPhi,
  instantOf,
  layerNames,
  oloidHelp,
  oloidInks,
  oloidLabel,
  oloidLimits,
  quarterOf,
  rollRequest,
  sampleAt,
  type FramesReply,
  type Framing,
  type Instant,
  type OloidLayers,
  type OloidMotion,
  type OloidStudy,
  type OloidView,
  type RollReply,
  type RollRequest,
} from "./model";
import {
  cameraOf,
  createOloidViewer,
  gridSquare,
  oloidPage,
  rgb,
  rollExtent,
  type Drawn,
} from "./viewer";
import "../garden/garden.css";
import "./oloid.css";

// What the note says while a roll is computed: for a long one, how long
// it should take at this device's pace, and how to stop it.
function rolling(frames: number, pace: number | undefined) {
  const seconds = pace && Number.isFinite(frames) ? (pace * frames) / 1000 : 0;
  if (seconds < 3) return "Rolling the oloid…";
  const wait =
    seconds < 90
      ? `${formatCount(Math.round(seconds))} seconds`
      : `${formatCount(Math.round(seconds / 60))} minutes`;
  return `Rolling ${formatCount(frames)} contact lines: about ${wait} here. Change a setting or return to the study to stop.`;
}
// The instants that warm the frames engine: enough calls of the roll's
// frame code for a browser to optimize it, about 13 ms of work on a
// desktop.
const warmInstants = 96;
// Instants spread over a cycle, between the samples.
const spread = (n: number) =>
  Array.from({ length: n }, (_, k) => (4 * (k + 0.37)) / n);
// A roll of this many frames or more, about half a second on a desktop, is
// ended by an edit. A shorter one is sooner done than another engine is
// started.
const longRoll = 4000;
const framesOf = (q: RollRequest) => 4 * q.cycles * q.samples + 1;
const clampPitch = (p: number) =>
  Math.max(-oloidLimits.pitch, Math.min(oloidLimits.pitch, p));
const clampPan = (v: number) =>
  Math.max(-oloidLimits.pan, Math.min(oloidLimits.pan, v));

// The layers in the order the panel lists them.
const layerOrder: (keyof OloidLayers)[] = [
  "body",
  "circles",
  "contact",
  "strip",
  "traces",
  "centroid",
  "envelope",
  "floor",
];

export function OloidPreview({
  entry,
  onReturn,
}: {
  entry: OloidEntry;
  onReturn: (via: "keyboard" | "pointer") => void;
}) {
  const theme = useTheme(),
    dialog = useRef<HTMLDialogElement>(null),
    back = useRef<HTMLButtonElement>(null),
    physicalEntry = useRef<HTMLButtonElement>(null),
    physicalWrap = useRef<HTMLSpanElement>(null),
    quiet = useQuietFocus(dialog),
    physicalQuiet = useQuietFocus(physicalWrap);
  const workshop = useContext(OloidWorkshopContext);
  const [study, setStudy] = useState<OloidStudy>(() =>
    structuredClone(entry.study.oloid ?? defaultOloid),
  );
  // The view Home and Reset view return to: the one the study opened with.
  const home = useRef(study.view);
  const request = rollRequest(study);
  const key = JSON.stringify(request);
  const [shown, setShown] = useState<{ key: string; roll: RollReply }>();
  const roll = shown?.roll;
  const current = shown?.key === key;
  const [error, setError] = useState<{
    message: string;
    field?: string;
    key?: string;
  }>({ message: "" });
  const [attempt, setAttempt] = useState(0);
  const motion: OloidMotion = study.motion;
  // Playing: where the timeline stands, from 0 to 1.
  const [film, setFilm] = useState<{ time: number }>();
  const [playing, setPlaying] = useState(false);
  const [finished, setFinished] = useState(false);
  // The last exact instant Go returned, for the roll it belongs to.
  const [instant, setInstant] = useState<{ key: string; at: Instant }>();
  const [exporting, setExporting] = useState(false),
    [exportProgress, setExportProgress] = useState(0);
  const stopClock = useRef<() => void>(() => {}),
    stillGeneration = useRef(0),
    movieGeneration = useRef(0),
    exportAbort = useRef<AbortController | null>(null);
  const exportState = useMotionExport();
  const exportSection = useDisclosure("oloid-export");
  const view = useRef<HTMLDivElement>(null),
    playback = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    viewer = useRef<ReturnType<typeof createOloidViewer> | null>(null);
  const [viewError, setViewError] = useState<string>();
  // Milliseconds a frame takes here, as last measured, to say how long a
  // long roll will take.
  const [pace, setPace] = useState<number>();
  const paced = useRef(false);
  const rollSession = useRef<LatestSession<RollRequest, RollReply> | null>(
    null,
  );
  const framesSession = useRef<LatestSession<
    { radius: number; phi: number[] },
    FramesReply
  > | null>(null);

  // Constant expressions for the radius, evaluated by Go.
  const retained = useRef(new Map<string, ScalarDraft>());
  const [scalars, setScalars] = useState<Record<string, ScalarState>>({});
  const scalarClient = useRef<EngineClient | null>(null),
    generation = useRef(0),
    jobs = useRef(new Set<Promise<void>>());
  const scalarStatus = useMemo(
    () => ({
      client: scalarClient,
      generation,
      track: (j: Promise<void>) => {
        jobs.current.add(j);
        void j.finally(() => jobs.current.delete(j));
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
  const scalarPending = Object.values(scalars).some((s) => s.pending);
  const scalarError = Object.values(scalars).find((s) => s.error);

  // The roll's own key: the shown roll's request, which an instant must
  // belong to.
  const rollKey = shown?.key;
  const end = roll ? endPhi(roll) : 0;
  const extent = useMemo(() => roll && rollExtent(roll), [roll]);
  const phi = film && roll ? phiOfTime(film.time, motion, roll.cycles) : end;
  // The instant drawn: the roll's own sample at φ when φ is one; Go's
  // exact instant at φ once it arrives; until then the sample before φ,
  // so the drawing lags but never mixes instants.
  const drawnInstant: Instant | undefined = (() => {
    if (!roll) return undefined;
    const i = sampleAt(phi, roll.samples);
    if (i !== undefined && i < roll.frames) return instantOf(roll, i);
    if (instant && instant.key === rollKey && instant.at.phi === phi)
      return instant.at;
    if (instant && instant.key === rollKey) return instant.at;
    return instantOf(
      roll,
      Math.min(roll.frames - 1, Math.floor(phi * roll.samples)),
    );
  })();
  const caughtUp = !!drawnInstant && drawnInstant.phi === phi;
  const drawnView = film
    ? shownView(study.view, motion, film.time)
    : study.view;
  const activeError =
    error.message && error.key === key
      ? { field: error.field, message: error.message }
      : undefined;
  const durationError =
    !Number.isFinite(motion.duration) ||
    motion.duration < oloidLimits.duration[0] ||
    motion.duration > oloidLimits.duration[1]
      ? "Duration must be 0.1–3,600 seconds."
      : "";
  const ready = !activeError && current && !scalarPending && !scalarError;
  const inks = oloidInks(theme.dark, theme.scheme);
  const background = rgb(inks.background);
  const drawn = (): Drawn | undefined =>
    drawnInstant && {
      view: drawnView,
      framing: study.framing,
      layers: study.layers,
      inks,
      instant: drawnInstant,
    };
  // The 3D study a link saves: one overlay per link.
  const linkStudy = (oloid: OloidStudy): SpatialStudy => {
    const {
      threeBody: _,
      recursiveSolid: __,
      physical,
      surfacePhysical,
      lightPhysical,
      ...base
    } = entry.study;
    const closed = <T extends { open?: boolean }>(p: T) => {
      const { open: _, ...rest } = p;
      return rest;
    };
    return {
      ...base,
      ...(physical && { physical: closed(physical) }),
      ...(surfacePhysical && { surfacePhysical: closed(surfacePhysical) }),
      ...(lightPhysical && { lightPhysical: closed(lightPhysical) }),
      oloid,
    } as SpatialStudy;
  };

  useEffect(() => {
    scalarClient.current = new EngineClient();
    rollSession.current = new LatestSession(
      () => new EngineClient(),
      async (client, q: RollRequest) => {
        const measured = (ms: number, frames: number) => {
          paced.current = true;
          setPace(ms / frames);
        };
        // A long roll before any other, as a link can open with, is first
        // timed on a few instants, once they have run the engine warm.
        if (!paced.current && framesOf(q) >= longRoll) {
          const few = { source: q.source, phi: spread(warmInstants) };
          await client.oloidFrames(few);
          measured((await client.oloidFrames(few)).prepare, warmInstants);
        }
        const r = await client.oloidRoll(q);
        if (r.frames >= 400) measured(r.prepare, r.frames);
        return r;
      },
    );
    framesSession.current = new LatestSession(
      () => new EngineClient(),
      (client, q: { radius: number; phi: number[] }) =>
        client.oloidFrames({
          source: { version: 1, radius: q.radius },
          phi: q.phi,
        }),
    );
    return () => {
      stillGeneration.current++;
      movieGeneration.current++;
      exportAbort.current?.abort();
      stopClock.current();
      rollSession.current?.cancel();
      framesSession.current?.cancel();
      scalarClient.current?.dispose();
    };
  }, []);
  useWorkspaceViewport(dialog, true);
  useLayoutEffect(() => {
    if (entry.via === "pointer") quiet.onPointerDown();
    dialog.current!.showModal();
    quiet.quiet();
    back.current!.focus();
  }, []);
  // The roll follows the settings. A superseded reply is never shown, and
  // its instants are dropped with it. An edit ends a long roll at once,
  // the first one and one whose edit is taken back included.
  useEffect(() => {
    if (current || scalarPending || scalarError) return;
    const q = rollRequest(study);
    framesSession.current!.invalidate();
    setInstant(undefined);
    rollSession.current!.update(
      q,
      (r) => {
        setShown({ key, roll: r });
        setError({ message: "" });
      },
      (e) =>
        setError({
          message: e.message,
          field: e instanceof EngineError ? e.field : undefined,
          key,
        }),
    );
    return () => {
      if (framesOf(q) >= longRoll) rollSession.current?.interrupt();
      else rollSession.current?.invalidate();
    };
  }, [key, attempt, scalarPending, !!scalarError]);

  useEffect(() => {
    if (!canvas.current) return;
    try {
      viewer.current = createOloidViewer(canvas.current);
    } catch (e) {
      setViewError((e as Error).message);
    }
    return () => {
      viewer.current?.dispose();
      viewer.current = null;
    };
  }, []);
  useEffect(() => {
    if (roll && viewer.current) viewer.current.upload(roll);
  }, [roll]);
  const latest = useRef(drawn);
  latest.current = drawn;
  useEffect(() => {
    const d = drawn();
    if (d) viewer.current?.draw(d, background);
  });
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      const d = latest.current();
      if (d) viewer.current?.draw(d, rgb(d.inks.background));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // The exact instant at φ, from the frames lane: one request in flight,
  // the newest sent when it returns. A reply for another roll's source, or
  // for a φ no longer asked for, is never drawn.
  const instantAt = (phiAsked: number, r: RollReply, k: string) =>
    new Promise<Instant>((resolve, reject) => {
      const i = sampleAt(phiAsked, r.samples);
      if (i !== undefined && i < r.frames) return resolve(instantOf(r, i));
      framesSession.current!.update(
        { radius: r.source.radius, phi: [phiAsked] },
        (f) => {
          const at = instantOf(f, 0);
          if (f.source.radius === r.source.radius) setInstant({ key: k, at });
          resolve(at);
        },
        reject,
      );
    });
  // Once a roll is shown, the frames engine is warmed: its worker loads
  // and compiles the engine on its first request, and a browser runs new
  // code slowly at first, which on a phone held up Play's first frames by
  // up to a second. Instants spread over a cycle, between the samples, do
  // both before anyone presses Play; nothing is drawn from them.
  useEffect(() => {
    if (!roll || !rollKey || playing || film) return;
    framesSession.current!.update(
      { radius: roll.source.radius, phi: spread(warmInstants) },
      () => {},
      () => {},
    );
  }, [rollKey]);
  // A seek while paused asks for its instant.
  useEffect(() => {
    if (!roll || !rollKey || playing || !film) return;
    void instantAt(phi, roll, rollKey).catch(() => {});
  }, [phi, rollKey, playing]);

  const pause = () => {
    stopClock.current();
    stopClock.current = () => {};
    setPlaying(false);
  };
  const endFilm = () => {
    pause();
    framesSession.current?.invalidate();
    setFilm(undefined);
    setFinished(false);
  };
  const canPlay = ready && !durationError && !exporting;
  const start = () => {
    if (!canPlay || !roll || !rollKey) return;
    const from = finished || !film || film.time >= 1 ? 0 : film.time;
    setFilm({ time: from });
    setFinished(false);
    setPlaying(true);
    revealDrawing(view.current, playback.current);
    const r = roll,
      k = rollKey,
      m = motion;
    stopClock.current = play<Instant>({
      from,
      duration: m.duration * 1000,
      repeat: repeats(m.repeat),
      redraw: true,
      lanes: [(p) => instantAt(phiOfTime(p, m, r.cycles), r, k)],
      show: (at, p) => {
        setInstant({ key: k, at });
        setFilm({ time: p });
      },
      end: () => {
        stopClock.current = () => {};
        setPlaying(false);
        setFilm(undefined);
        setFinished(true);
      },
      fail: () => endFilm(),
    });
  };
  const seek = (time: number) => {
    if (!ready || exporting) return;
    pause();
    setFinished(false);
    setFilm({ time });
  };
  // What the roll needs ends the motion before it changes.
  const edit = (change: (s: OloidStudy) => OloidStudy) => {
    endFilm();
    setStudy(change);
  };
  const setMotion = (change: Partial<OloidMotion>) => {
    pause();
    setStudy((s) => ({ ...s, motion: { ...s.motion, ...change } }));
  };

  // Make physical freezes the source as it stands; the phase shown and the
  // camera stay here.
  function openPhysical(via: "keyboard" | "pointer") {
    if (!ready) return;
    endFilm();
    const { open: _, ...settings } = study.physical ?? defaultOloidPhysical;
    workshop.begin({
      source: { ...study.source },
      settings,
      keep: (physical) => setStudy((t) => ({ ...t, physical })),
      link: (physical) => linkStudy({ ...study, physical }),
      via,
      restoreFocus: (returnVia) => {
        if (returnVia === "pointer") physicalQuiet.onPointerDown();
        else physicalQuiet.onKeyDownCapture();
        physicalQuiet.quiet();
        physicalEntry.current?.focus({ preventScroll: true });
      },
    });
  }
  // A link that saved the workshop open reopens it once its roll is ready.
  const reopened = useRef(!entry.study.oloid?.physical?.open);
  useEffect(() => {
    if (reopened.current || !ready) return;
    reopened.current = true;
    openPhysical("keyboard");
  }, [ready]);

  const metadata = () => ({
    kind: "rolling-oloid",
    version: roll?.version,
    source: study.source,
    frame:
      "local: C1 in z = 0 about (−r/2, 0, 0), C2 in y = 0 about (r/2, 0, 0), centroid at the origin; floor z = 0, travel along +x",
    cycles: study.cycles,
    samples: study.samples,
    statement:
      "The convex hull of two perpendicular circles, each through the other's center, rolling on a plane without slipping; the footprint is the strip its contact segments sweep.",
    ...(roll && {
      travel: roll.travel,
      strip: roll.strip,
      worst: roll.worst,
      slipSteps: roll.slipSteps,
    }),
    ...(drawnInstant && {
      instant: {
        phi: drawnInstant.phi,
        pose: [...drawnInstant.pose],
        ends: [...drawnInstant.ends],
      },
    }),
    framing: study.framing,
    layers: study.layers,
    view: drawnView,
    theme: theme.dark ? "dark" : "light",
    scheme: theme.scheme,
  });
  // A still waits for the exact instant at the thumb when the drawing is
  // still catching up with it, rather than disabling the menu meanwhile.
  async function still(_format: string, settings: Still) {
    const d = drawn();
    if (!ready || !roll || !rollKey || !d) return;
    const id = ++stillGeneration.current;
    try {
      const at = caughtUp ? d.instant : await instantAt(phi, roll, rollKey);
      await oloidStill({
        roll,
        drawn: { ...d, instant: at },
        background,
        metadata: {
          ...metadata(),
          instant: { phi: at.phi, pose: [...at.pose], ends: [...at.ends] },
        },
        still: settings,
        current: () => id === stillGeneration.current,
      });
    } catch (e) {
      if (id === stillGeneration.current)
        setError({ message: (e as Error).message, key });
    }
  }
  useEffect(() => {
    stillGeneration.current++;
  }, [
    key,
    phi,
    JSON.stringify(drawnView),
    study.framing,
    JSON.stringify(study.layers),
    theme.dark,
    theme.scheme,
  ]);
  // The movie freezes the roll, view and appearance when it starts; only
  // Cancel or Return discards it.
  async function movie() {
    if (!canPlay || !roll) return;
    pause();
    setExporting(true);
    setExportProgress(0);
    const id = ++movieGeneration.current;
    const controller = new AbortController();
    exportAbort.current = controller;
    const client = new EngineClient();
    try {
      await oloidMovie({
        roll,
        client,
        drawn: { framing: study.framing, layers: study.layers, inks },
        background,
        view: study.view,
        motion: { ...motion },
        metadata: {
          ...metadata(),
          view: study.view,
          motion: {
            ...motion,
            pacing:
              "φ runs steadily from 0 to 4 × cycles over the timeline; each frame is the exact instant at its φ",
          },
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
      client.dispose();
      if (id === movieGeneration.current) setExporting(false);
    }
  }
  function cancelExport() {
    movieGeneration.current++;
    exportAbort.current?.abort();
    setExporting(false);
  }

  // The camera the drawing uses now, for gestures that keep a point under
  // the pointer.
  const cameraFor = (v: OloidView, width: number, height: number) =>
    roll && drawnInstant
      ? cameraOf(
          v,
          study.framing,
          extent!,
          drawnInstant.pose[9] / roll.source.radius,
          width,
          height,
        )
      : undefined;
  const zoomAt = (
    v: OloidView,
    at: { x: number; y: number },
    factor: number,
    width: number,
    height: number,
  ): OloidView => {
    const [lo, hi] = oloidLimits.zoom;
    const zoom = Math.max(lo, Math.min(hi, v.zoom * factor));
    const a = cameraFor(v, width, height),
      b = cameraFor({ ...v, zoom }, width, height);
    if (!a || !b) return { ...v, zoom };
    return {
      ...v,
      zoom,
      panX: clampPan(at.x / a.scale[0] + v.panX - at.x / b.scale[0]),
      panY: clampPan(at.y / a.scale[1] + v.panY - at.y / b.scale[1]),
    };
  };
  const panBy = (
    v: OloidView,
    dx: number,
    dy: number,
    width: number,
    height: number,
  ): OloidView => {
    const c = cameraFor(v, width, height);
    if (!c) return v;
    return {
      ...v,
      panX: clampPan(v.panX - (2 * dx) / width / c.scale[0]),
      panY: clampPan(v.panY + (2 * dy) / height / c.scale[1]),
    };
  };

  // Gestures: a drag turns, shift-drag pans, two fingers zoom and pan, the
  // wheel zooms about the pointer.
  const gesture = useRef(createGesture()),
    panning = useRef(false);
  const viewNow = useRef(study.view);
  viewNow.current = study.view;
  const box = () => canvas.current!.getBoundingClientRect();
  const clipAt = (clientX: number, clientY: number) => {
    const b = box();
    return {
      x: ((clientX - b.left) / b.width) * 2 - 1,
      y: 1 - ((clientY - b.top) / b.height) * 2,
    };
  };
  const move = (v: OloidView) => {
    viewNow.current = v;
    setStudy((s) => ({ ...s, view: v }));
  };
  const zoomRef = useRef(zoomAt);
  zoomRef.current = zoomAt;
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const b = el.getBoundingClientRect();
      move(
        zoomRef.current(
          viewNow.current,
          clipAt(e.clientX, e.clientY),
          Math.exp(-e.deltaY * 0.001),
          b.width,
          b.height,
        ),
      );
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  const keyMove = (key: string, shift: boolean): OloidView | undefined => {
    const v = viewNow.current;
    const b = box();
    const c = cameraFor(v, b.width, b.height);
    const d = c ? 0.1 / c.scale[1] : 0;
    switch (key) {
      case "ArrowLeft":
        return shift
          ? { ...v, panX: clampPan(v.panX - d) }
          : { ...v, yaw: v.yaw - 0.1 };
      case "ArrowRight":
        return shift
          ? { ...v, panX: clampPan(v.panX + d) }
          : { ...v, yaw: v.yaw + 0.1 };
      case "ArrowUp":
        return shift
          ? { ...v, panY: clampPan(v.panY + d) }
          : { ...v, pitch: clampPitch(v.pitch - 0.1) };
      case "ArrowDown":
        return shift
          ? { ...v, panY: clampPan(v.panY - d) }
          : { ...v, pitch: clampPitch(v.pitch + 0.1) };
      case "+":
      case "=":
        return zoomAt(v, { x: 0, y: 0 }, 1.1, b.width, b.height);
      case "-":
        return zoomAt(v, { x: 0, y: 0 }, 1 / 1.1, b.width, b.height);
      case "Home":
        return home.current;
    }
    return undefined;
  };

  // Errors: a refusal under its field, or the duration's.
  const message = activeError?.message ?? durationError;
  const title = activeError
    ? activeError.field
      ? oloidLabel(activeError.field)
      : undefined
    : durationError
      ? "Duration"
      : undefined;
  const [claimed, setClaimed] = useState(false);
  const claim = useCallback((_key: string, on: boolean) => setClaimed(on), []);
  const target = useMemo(
    () => ({ label: title, message, claim, touch: () => {} }),
    [title, message, claim],
  );

  // Readouts. The instant's change continuously, in one notation over the
  // roll's range; the roll's are fixed.
  const r = roll?.source.radius ?? study.source.radius;
  const x0 = roll ? roll.poses[9] : 0;
  const at = drawnInstant;
  const where = at ? quarterOf(at.phi) : undefined;
  const instantRows: [string, string][] =
    at && roll
      ? [
          ["φ", liveReadout(at.phi, [0, end])],
          [
            "Where",
            `Quarter ${formatCount(where!.quarter)} of cycle ${formatCount(where!.cycle)}`,
          ],
          [
            "Rolled forward",
            liveReadout(at.pose[9] - x0, [0, roll.travel * roll.cycles]),
          ],
          ["Centroid's height", liveReadout(at.pose[11], [0, r])],
          [
            "Centroid's sideways offset",
            liveReadout(at.pose[10], [-0.3 * r, 0.3 * r]),
          ],
          ["Height of the lowest point", readout(at.support, 3)],
          [
            "Slip at the contact",
            `${readout(at.slip[0], 2)} · ${readout(at.slip[1], 2)}`,
          ],
        ]
      : [];
  const rollRows: [string, string][] = roll
    ? [
        ["Travel a cycle", readout(roll.travel, 12)],
        ["Total travel", readout(roll.travel * roll.cycles, 12)],
        ["Footprint a cycle", readout(roll.strip, 10)],
        ["Contact line's length", readout(roll.rulingLength, 10)],
        ["Body's surface area", readout(roll.area, 10)],
        ["Body's volume", readout(roll.volume, 10)],
        ["Turn left after a cycle", readout(roll.closure, 2)],
        ["Worst height of the lowest point", readout(roll.worst.support, 2)],
        [
          "Worst slip, steps 10⁻³ and 10⁻⁴",
          `${readout(roll.worst.slip[0], 2)} · ${readout(roll.worst.slip[1], 2)}`,
        ],
        ["Frames sampled", formatCount(roll.frames)],
      ]
    : [];
  // The legend names each ink drawn: the circles and their traces share
  // theirs.
  const L = study.layers;
  const legend: {
    key: string;
    name: string;
    ink: keyof typeof inks;
    shown: boolean;
  }[] = [
    { key: "body", name: "Body", ink: "body", shown: L.body },
    {
      key: "c1",
      name: "C1 and its trace",
      ink: "c1",
      shown: L.circles || L.traces,
    },
    {
      key: "c2",
      name: "C2 and its trace",
      ink: "c2",
      shown: L.circles || L.traces,
    },
    { key: "contact", name: "Contact line", ink: "contact", shown: L.contact },
    { key: "strip", name: "Footprint", ink: "strip", shown: L.strip },
    {
      key: "centroid",
      name: "Centroid's path",
      ink: "centroid",
      shown: L.centroid,
    },
    { key: "envelope", name: "Envelope", ink: "envelope", shown: L.envelope },
  ];
  const playbackControls = (
    <div
      ref={playback}
      id="oloid-playback"
      className={`playback ${film || playing || exporting ? "active" : ""}`}
      role="group"
      aria-label="Roll playback"
    >
      <div className="animation-buttons">
        <button
          disabled={(!canPlay && !playing) || exporting}
          onClick={() => (playing ? pause() : start())}
          data-reserve={"Play roll\nPause roll\nResume roll"}
        >
          {playing
            ? "Pause roll"
            : film && film.time < 1
              ? "Resume roll"
              : "Play roll"}
        </button>
        <button
          disabled={!film && !playing && !exporting}
          onClick={() => (exporting ? cancelExport() : endFilm())}
          data-reserve={"Stop roll\nCancel export"}
        >
          {exporting ? "Cancel export" : "Stop roll"}
        </button>
      </div>
      <div className="timeline">
        <Field
          label="Animation progress"
          help={oloidHelp.progress}
          helpBeforeControl
        >
          <ProgressSlider
            progress={film?.time ?? 1}
            disabled={!ready || exporting || playing}
            onSeek={seek}
          />
        </Field>
        <p className="note garden-reveal-status" aria-live="off">
          {durationError
            ? "—"
            : elapsed((film?.time ?? 1) * motion.duration, motion.duration)}
          {roll
            ? ` · φ ${liveReadout(phi, [0, end])} of ${formatCount(end)}`
            : ""}
          {film && !playing && film.time < 1 ? " · Paused" : ""}
        </p>
      </div>
    </div>
  );
  return (
    <dialog
      ref={dialog}
      className="workspace garden oloid"
      aria-labelledby="oloid-title"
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
            Rolling solids · {formatCount(study.cycles)}{" "}
            {study.cycles === 1 ? "cycle" : "cycles"}
          </>
        }
        title="The rolling oloid"
        titleId="oloid-title"
      >
        <ShareLink
          notebook="3d"
          validate={spatialStudy}
          study={() => linkStudy(study)}
          disabled={!ready}
        />
        <ExportImageMenu
          kind="rolling-oloid"
          revision={JSON.stringify([
            key,
            drawnInstant?.phi,
            drawnView,
            study.framing,
            study.layers,
            theme.dark,
            theme.scheme,
          ])}
          disabled={!ready || playing || exporting}
          base={oloidPage}
          pngItems={[{ format: "png", label: "PNG image" }]}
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
                Two circles of radius r, each through the other's center in
                perpendicular planes, and the convex hull around them: the
                oloid. It rolls on a plane without slipping, touching it along
                one line at a time, and the lines sweep a winding strip, its
                footprint.
              </p>
              <p className="note garden-gestures">
                Drag to turn, shift-drag to pan; scroll or pinch to zoom. Keys
                on the drawing: arrows, shift-arrows, + / −, Home.
              </p>
              <h3 className="garden-section">The oloid</h3>
              <div className="pair">
                <Field label="Radius r" help={oloidHelp.radius}>
                  <ScalarInput
                    name="Radius r"
                    value={study.source.radius}
                    retained={retained.current}
                    disabled={exporting}
                    onChange={(radius) =>
                      edit((s) => ({ ...s, source: { ...s.source, radius } }))
                    }
                  />
                </Field>
                <Field label="Cycles" help={oloidHelp.cycles}>
                  <input
                    type="number"
                    min={oloidLimits.cycles[0]}
                    max={oloidLimits.cycles[1]}
                    step={1}
                    disabled={exporting}
                    value={Number.isNaN(study.cycles) ? "" : study.cycles}
                    onChange={(e) => {
                      const cycles = e.currentTarget.valueAsNumber;
                      edit((s) => ({ ...s, cycles }));
                    }}
                  />
                </Field>
              </div>
              <Field label="Contact lines a quarter" help={oloidHelp.samples}>
                <input
                  type="number"
                  min={oloidLimits.samples[0]}
                  max={oloidLimits.samples[1]}
                  step={1}
                  disabled={exporting}
                  value={Number.isNaN(study.samples) ? "" : study.samples}
                  onChange={(e) => {
                    const samples = e.currentTarget.valueAsNumber;
                    edit((s) => ({ ...s, samples }));
                  }}
                />
              </Field>
              <p
                className="note garden-summary"
                data-current={(current && !scalarPending) || undefined}
              >
                {roll && current
                  ? `${formatCount(roll.frames)} contact lines over ${formatCount(roll.cycles)} ${roll.cycles === 1 ? "cycle" : "cycles"}; floor squares of ${readout(gridSquare(roll.source.radius))}.`
                  : rolling(4 * study.cycles * study.samples + 1, pace)}
              </p>
              <h3 className="garden-section">Show</h3>
              <Field label="Framing" help={oloidHelp.framing}>
                <select
                  value={study.framing}
                  onChange={(e) => {
                    const framing = e.currentTarget.value as Framing;
                    setStudy((s) => ({ ...s, framing }));
                  }}
                >
                  <option value="roll">The whole roll</option>
                  <option value="body">Follow the body</option>
                </select>
              </Field>
              <fieldset className="oloid-layers">
                <legend>Layers</legend>
                {layerOrder.map((l) => (
                  <label key={l} className="check">
                    <input
                      type="checkbox"
                      checked={study.layers[l]}
                      onChange={(e) => {
                        const on = e.currentTarget.checked;
                        setStudy((s) => ({
                          ...s,
                          layers: { ...s.layers, [l]: on },
                        }));
                      }}
                    />
                    {layerNames[l]}
                  </label>
                ))}
              </fieldset>
              <h3 className="garden-section">Motion</h3>
              <fieldset disabled={exporting} className="garden-reveal">
                <div className="pair">
                  <Field label="Duration" help={oloidHelp.duration}>
                    <input
                      type="number"
                      min={0.1}
                      max={3600}
                      step="any"
                      value={
                        Number.isNaN(motion.duration) ? "" : motion.duration
                      }
                      onChange={(e) =>
                        setMotion({ duration: e.currentTarget.valueAsNumber })
                      }
                    />
                  </Field>
                  <Field label="Repeat" help={oloidHelp.repeat}>
                    <select
                      value={motion.repeat}
                      onChange={(e) =>
                        setMotion({ repeat: e.currentTarget.value as Repeat })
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
                <Field label="Camera while playing" help={oloidHelp.camera}>
                  <select
                    value={motion.camera}
                    onChange={(e) =>
                      setMotion({
                        camera: e.currentTarget.value as OloidMotion["camera"],
                      })
                    }
                  >
                    <option value="hold">Hold your view</option>
                    <option value="orbit">Orbit once</option>
                  </select>
                </Field>
                <MotionExportSettings
                  state={exportState}
                  id="oloid-export-settings"
                  cyclic={repeats(motion.repeat)}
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
                        setError({ message: "" });
                        setAttempt((n) => n + 1);
                      }}
                    >
                      Try again
                    </button>
                  )}
                </div>
              )}
              <section className="oloid-readouts" aria-label="At this instant">
                <h3 className="garden-section">At this instant</h3>
                <dl>
                  {instantRows.map(([k, v]) => (
                    <div key={k} data-readout={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
              </section>
              <section className="oloid-readouts" aria-label="This roll">
                <h3 className="garden-section">This roll</h3>
                <dl>
                  {rollRows.map(([k, v]) => (
                    <div key={k} data-readout={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
                <p className="note">
                  Lengths in the radius's units. A height of zero, to rounding,
                  means the body rests on the floor; a slip that falls a
                  hundredfold at a tenth the step is the measurement's own
                  error, not slipping.
                </p>
              </section>
            </aside>
            <section className="workspace-stage" aria-label="The rolling oloid">
              <div className="workspace-figure">
                <div
                  className="garden-view workspace-view"
                  ref={view}
                  data-motion-time={film?.time}
                  data-playing={playing || undefined}
                >
                  <canvas
                    ref={canvas}
                    id="oloid-artwork"
                    className="oloid-canvas"
                    role="img"
                    tabIndex={0}
                    aria-label={`The rolling oloid at φ ${readout(drawnInstant?.phi ?? phi, 4)} of ${formatCount(end)}. Drag to turn, shift-drag to pan, scroll or pinch to zoom. Arrow keys turn; shift-arrows pan; plus and minus zoom; Home returns to the opening view.`}
                    aria-busy={!ready || !caughtUp}
                    data-phi={drawnInstant?.phi}
                    data-target-phi={phi}
                    data-radius={roll?.source.radius}
                    data-frames={roll?.frames}
                    data-framing={study.framing}
                    data-extent={extent && JSON.stringify(extent)}
                    data-view={JSON.stringify(drawnView)}
                    data-pose={
                      drawnInstant && JSON.stringify([...drawnInstant.pose])
                    }
                    data-ends={
                      drawnInstant && JSON.stringify([...drawnInstant.ends])
                    }
                    style={{ touchAction: "none" }}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      try {
                        e.currentTarget.setPointerCapture(e.pointerId);
                      } catch {
                        /* uncaptured */
                      }
                      if (!gesture.current.count) panning.current = e.shiftKey;
                      gesture.current.down(e);
                    }}
                    onPointerMove={(e) => {
                      const m = gesture.current.move(e);
                      if (!m) return;
                      const b = box();
                      if (m.kind === "pinch") {
                        const zoomed = zoomAt(
                          viewNow.current,
                          clipAt(m.mid.x, m.mid.y),
                          m.scale,
                          b.width,
                          b.height,
                        );
                        move(panBy(zoomed, m.dx, m.dy, b.width, b.height));
                      } else if (panning.current)
                        move(
                          panBy(viewNow.current, m.dx, m.dy, b.width, b.height),
                        );
                      else
                        move({
                          ...viewNow.current,
                          yaw: viewNow.current.yaw + m.dx * 0.008,
                          pitch: clampPitch(
                            viewNow.current.pitch + m.dy * 0.008,
                          ),
                        });
                    }}
                    onPointerUp={(e) => gesture.current.up(e)}
                    onPointerCancel={(e) => gesture.current.up(e)}
                    onLostPointerCapture={(e) => gesture.current.up(e)}
                    onKeyDown={(e) => {
                      const next = keyMove(e.key, e.shiftKey);
                      if (!next) return;
                      e.preventDefault();
                      move(next);
                    }}
                  />
                  {(!roll || viewError) && (
                    <p className="garden-placeholder" role="status">
                      {viewError ?? "Rolling the oloid…"}
                    </p>
                  )}
                </div>
                <div className="workspace-notes">
                  <div className="workspace-view-row oloid-view-row">
                    <div className="legend garden-legend" aria-label="Layers">
                      <LegendEntries
                        entries={legend.map((l) => ({
                          key: l.key,
                          shown: !!roll && l.shown,
                          content: (
                            <>
                              <span
                                className="oloid-swatch"
                                data-ink={l.ink}
                                style={{ background: inks[l.ink] }}
                              />
                              {l.name}
                            </>
                          ),
                        }))}
                      />
                    </div>
                    <button type="button" onClick={() => move(home.current)}>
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
