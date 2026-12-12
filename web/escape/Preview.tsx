// Mandelbrot and Julia sets: the parameter and dynamical planes of z² + c
// as linked panes over the notebook. Each pane refines its own view
// through the progressive, cancelable escape-time evaluator
// (engine/escape) on a shared worker pool, and keeps its own camera. A tap
// on the parameter plane selects c; a tap on the dynamical plane starts
// the orbit followed. The motion moves c along a segment: playback, the
// slider, and the movie all show the Julia plane at the parameter that
// far along it. The example descriptor (study.ts) supplies every
// example's text, cameras and motion.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { EngineClient } from "../engine-client";
import { ExportImageMenu } from "../ExportImageMenu";
import { stillSize, type Still } from "../export-image";
import { CheckSetting, Field, FieldErrorContext } from "../Field";
import { createGesture } from "../gestures";
import { tiered } from "../help";
import { MotionExportSettings, useMotionExport } from "../MotionExportSettings";
import {
  count,
  elapsed,
  liveReadout,
  percent,
  progressPercent,
  readout,
} from "../number-format";
import { play } from "../playback";
import { ProgressSlider } from "../ProgressSlider";
import { useQuietFocus } from "../quiet-focus";
import { revealDrawing } from "../revealDrawing";
import { ScalarInput, ScalarStatus, type ScalarState } from "../ScalarInput";
import { ShareLink } from "../ShareLink";
import { exportTiming } from "../export-quality";
import { pathLeg } from "../key-views";
import { flies } from "../pane-flight";
import { PairedFlightEditor } from "../PairedFlightEditor";
import { useDisclosure } from "../useDisclosure";
import { useTheme } from "../useTheme";
import { WorkspaceHeader, useWorkspaceViewport } from "../Workspace";
import type { Vec } from "../types";
import { FractalReliefEntry } from "../relief/FractalEntry";
import { contourSettings, escapeRelief } from "../relief/fractal";
import {
  defaultRelief,
  type EscapePhysical,
  type ReliefPhysical,
  type ReliefSource,
} from "../relief/model";
import type { EscapeEntry } from "./Context";
import { escapeMovie, escapeStill, saveFile } from "./export";
import {
  cMoves,
  defaultEscapePath,
  describeCamera,
  escapeFlightError,
  escapeFlightHelp,
  flightCamera,
  flightOn,
  flownPlanes,
  holdCamera,
  movingPlanes,
  shownCameras,
  type EscapeKey,
  type EscapePath,
} from "./flight";
import { ExportLink } from "./ExportLink";
import {
  BUDGETS,
  CLASS_NAMES,
  ESCAPED,
  INTERACTIVE_SAMPLES,
  INTERIOR,
  MAX_C,
  PENDING,
  PRECISION,
  UNDECIDED,
  type Orbit,
  type Plane,
  type View,
} from "./model";
import {
  paint,
  paintStep,
  pendingColor,
  rgbCss,
  swatches,
  type PaletteName,
} from "./palette";
import { Layers, Moving, type Painter } from "./frames";
import {
  Pool,
  Progressive,
  poolSize,
  classCounts,
  precisionFloor,
  type Change,
  type Job,
  type PaneState,
} from "./render";
import {
  defaultEscape,
  dynamicalHome,
  escapeBudget,
  escapeLimits,
  escapePage,
  escapePresets,
  exampleOf,
  motionC,
  parameterHome,
  presetEscape,
  rememberEscapeBudget,
  withinC,
  type EscapeCamera,
  type EscapeStudy,
} from "./study";
import "../garden/garden.css";
import "./escape.css";

type Camera = { center: Vec; span: number };
type Size = { css: { w: number; h: number }; width: number; height: number };

const planes = ["parameter", "dynamical"] as const;
const camera = (c: EscapeCamera): Camera => ({
  center: { x: c.x, y: c.y },
  span: c.span,
});
const flat = (c: Camera): EscapeCamera => ({
  x: c.center.x,
  y: c.center.y,
  span: c.span,
});
const planeTitle = {
  parameter: "Mandelbrot plane",
  dynamical: "Julia plane",
} as const;

// Holds a camera within the admitted centers and spans, and above the
// precision floor for its pixel count (flight.ts).
const admit = (cam: Camera, size: Size | undefined): Camera =>
  camera(holdCamera(flat(cam), size).camera);
const atFloor = (cam: Camera, size: Size | undefined) =>
  !!size &&
  cam.span / size.width <=
    precisionFloor(cam.center, cam.span, size.width, size.height) * 1.001;

const complex = (z: Vec) =>
  `${readout(z.x)} ${z.y < 0 ? "−" : "+"} ${readout(Math.abs(z.y))}i`;
// The parameter the motion shows, with one precision and width for the
// whole segment, so the readout holds still while c moves. The imaginary
// part's sign column becomes the operator between the parts.
function liveComplex(z: Vec, from: Vec, to: Vec) {
  const re = liveReadout(z.x, [from.x, to.x]);
  const im = liveReadout(z.y, [from.y, to.y]);
  const negative = im.startsWith("−");
  const digits = im.replace(/^[−\u2007]/, "");
  return `${re} ${negative ? "−" : "+"} ${digits}i`;
}

export const escapeHelp = {
  c: tiered(
    "The parameter c in z² + c, at most 4 from 0.",
    "Tap the Mandelbrot plane to choose it. Each field takes a constant expression such as -3/4 or sqrt(2)/2.",
  ),
  iterations: tiered(
    "The most steps each sample takes before it is called undecided.",
    "More steps decide samples closer to the sets' boundaries and take longer.",
  ),
  palette:
    "How classes and escape times are colored; the numbers stay the same.",
  budget: tiered(
    "The most steps one view of a plane takes in all; this device remembers it.",
    "A view the budget stops is drawn at its finest complete level, with the pixels between interpolated. Links leave the budget out. 1,000 M is the default; smaller budgets suit older phones.",
  ),
  end: tiered(
    "Where the motion takes c, at most 4 from 0.",
    "c moves along the straight segment from the selected c to here.",
  ),
  duration: "How long the motion takes, from 1 to 60 seconds.",
  orbit: tiered(
    "Draw the orbit of the start you tapped on the Julia plane.",
    "The ring is the start z₀; each dot is a later step, and the first steps are joined in order. A dashed circle is the disk that proved the orbit stays: once inside, it never leaves.",
  ),
};

export function EscapePreview({
  entry,
  onReturn,
}: {
  entry: EscapeEntry;
  onReturn: (via: "keyboard" | "pointer") => void;
}) {
  const theme = useTheme();
  const dialog = useRef<HTMLDialogElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const quiet = useQuietFocus(dialog);
  const [study, setStudy] = useState<EscapeStudy>(() => {
    const e = structuredClone(entry.study.escape ?? defaultEscape);
    // Whether Make physical is open belongs to the link, not the study.
    if (e.physical) delete e.physical.open;
    return e;
  });
  const studyNow = useRef(study);
  studyNow.current = study;
  // The planar study a link saves: one mode per link, as another overlay
  // there would open instead.
  const linkStudy = (escape: EscapeStudy) => {
    const {
      loom: _l,
      garden: _g,
      lace: _a,
      shorten: _s,
      threeBody: _t,
      newton: _n,
      ...base
    } = entry.study;
    return { ...base, escape };
  };
  // Make physical's settings kept with the study, with the contour as the
  // workshop left it.
  const withRelief = (
    s: EscapeStudy,
    physical: ReliefPhysical,
    source: ReliefSource,
  ): EscapeStudy => ({
    ...s,
    physical: {
      ...physical,
      ...(source.kind === "fractal" &&
        source.draft.kind === "contour" && {
          contour: contourSettings(source.draft),
        }),
    },
  });
  const [budget, setBudgetState] = useState(escapeBudget);
  const setBudget = (b: number) => {
    rememberEscapeBudget(b);
    setBudgetState(b);
  };
  const { c, iterations, palette } = study;
  // Each plane's manual camera; a flight shows its own over it.
  const manual = useMemo(
    () => ({
      parameter: camera(study.parameter),
      dynamical: camera(study.dynamical),
    }),
    [study.parameter, study.dynamical],
  );
  const [sizes, setSizes] = useState<Partial<Record<Plane, Size>>>({});
  const [orbit, setOrbit] = useState<Orbit | null>(null);
  const [orbitError, setOrbitError] = useState("");
  const [, setTick] = useState(0);
  const refresh = () => setTick((t) => t + 1);

  // The motion: where it stands from 0 to 1 while it plays, is paused or
  // has been sought; absent, the selected c.
  const [film, setFilm] = useState<{ progress: number }>();
  const [playing, setPlaying] = useState(false);
  const [finished, setFinished] = useState(false);
  const [exporting, setExporting] = useState<"" | "still" | "movie">("");
  const [exportProgress, setExportProgress] = useState(0);
  const [exportError, setExportError] = useState("");
  const exportAbort = useRef<AbortController | null>(null);
  const exportGeneration = useRef(0);
  const stopClock = useRef<() => void>(() => {});
  // A seek draws its frame at once, at the playback stride; once the slider
  // rests for a moment, the frame refines completely.
  const [scrubbing, setScrubbing] = useState(false);
  const scrubRest = useRef<ReturnType<typeof setTimeout>>(undefined);
  const scrubAt = useRef<number | null>(null);
  const shownC = film && cMoves(study) ? motionC(study, film.progress) : c;
  // The key-view flight (flight.ts): from Play until Stop, through pause
  // and the end, a flown plane shows the flight's camera at the motion's
  // progress, held above the precision floor for the pane.
  const flown = flownPlanes(study);
  const flightError = escapeFlightError(study);
  const path = study.path ?? defaultEscapePath;
  const flying = film !== undefined && flown.length > 0 && !flightError;
  const moving = movingPlanes(study);
  const flightView = useMemo(() => {
    if (!flying) return null;
    const shown = shownCameras(study, film!.progress);
    const held = { parameter: false, dynamical: false };
    const cams = { ...manual };
    for (const plane of flown) {
      const h = holdCamera(shown[plane], sizes[plane]);
      cams[plane] = camera(h.camera);
      held[plane] = h.held;
    }
    return { cameras: cams, held };
  }, [flying, film?.progress, study, sizes, manual]);
  const cameras = flightView?.cameras ?? manual;
  // The planes whose picture changes while the motion is under way.
  const movingNow = useRef<readonly Plane[]>([]);
  movingNow.current = film !== undefined ? moving : [];
  const flyingNow = useRef<readonly Plane[]>([]);
  flyingNow.current = flying ? flown : [];

  // A pool of workers shared by both planes and every export (poolSize,
  // render.ts), so a view refines in parallel; and one for orbits and the
  // scalar fields.
  const pool = useRef<Pool | null>(null);
  const orbitClient = useRef<EngineClient | null>(null);
  const renderers = useRef<Partial<Record<Plane, Progressive>>>({});
  const contexts = useRef<Partial<Record<Plane, Progressive>>>({});
  const canvases = useRef<Partial<Record<Plane, HTMLCanvasElement | null>>>({});
  const figures = useRef<Partial<Record<Plane, HTMLDivElement | null>>>({});
  const stage = useRef<HTMLDivElement>(null);
  const playback = useRef<HTMLDivElement>(null);
  // Each plane's layers (frames.ts), keyed by the parameter and cap, so an
  // old Julia set never shows under a new c, except during the motion,
  // when the last frame shown stays until the next.
  const [layers] = useState(() => ({
    parameter: new Layers(),
    dynamical: new Layers(),
  }));
  // Each plane's moving frames: playback's, and the newest of a scrub.
  const [motionFrames] = useState(() => ({
    parameter: new Moving(),
    dynamical: new Moving(),
  }));
  const cameraNow = useRef(cameras);
  cameraNow.current = cameras;
  const sizeNow = useRef(sizes);
  sizeNow.current = sizes;
  const scalarGeneration = useRef(0);
  const [scalars, setScalars] = useState<Record<string, ScalarState>>({});
  const scalarStatus = useMemo(
    () => ({
      client: orbitClient,
      generation: scalarGeneration,
      track: (_job: Promise<void>) => {},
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
  const updateRef = useRef<
    (plane: Plane, state: PaneState, change: Change) => void
  >(() => {});
  const contextRef = useRef<(plane: Plane, state: PaneState) => void>(() => {});
  const applied = useMemo(
    () => ({ parameter: [] as number[], dynamical: [] as number[] }),
    [],
  );

  useEffect(() => {
    const size = poolSize();
    const workers = new Pool(
      Array.from({ length: size }, () => new EngineClient()),
    );
    pool.current = workers;
    const orbits = new EngineClient();
    orbitClient.current = orbits;
    for (const plane of planes) {
      renderers.current[plane] = new Progressive(workers, (state, change) =>
        updateRef.current(plane, state, change),
      );
      contexts.current[plane] = new Progressive(workers, (state, change) => {
        if (change.kind === "end") contextRef.current(plane, state);
      });
    }
    // For the browser tests: the retained fields and views, read only,
    // the generations each pane applied in order, and the orbit evaluator.
    (window as any).__escape = {
      state: (plane: Plane) => renderers.current[plane]?.state,
      applied,
      counts: (plane: Plane) => {
        const s = renderers.current[plane]?.state;
        return s && classCounts(s);
      },
      drawn: layers.dynamical.drawn,
      painted: layers.dynamical.painted,
      workers: size,
      orbit: (q: import("./model").OrbitRequest) => orbits.escapeOrbit(q),
    };
    return () => {
      stopClock.current();
      clearTimeout(scrubRest.current);
      exportAbort.current?.abort();
      for (const plane of planes) {
        renderers.current[plane]?.dispose();
        contexts.current[plane]?.dispose();
      }
      workers.dispose();
      orbits.dispose();
      delete (window as any).__escape;
    };
  }, []);
  useWorkspaceViewport(dialog);
  useLayoutEffect(() => {
    dialog.current!.showModal();
    // Opened by a tap or click, the way back takes focus without a ring.
    if (entry.via === "pointer") quiet.onPointerDown();
    quiet.quiet();
    back.current!.focus();
  }, []);

  // Each pane's sample grid follows its drawn size, at the device's pixel
  // ratio, within the interactive ceiling.
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      const next: Partial<Record<Plane, Size>> = {};
      for (const plane of planes) {
        const el = figures.current[plane];
        if (!el) continue;
        const w = el.clientWidth,
          h = el.clientHeight;
        if (!w || !h) continue;
        const ratio = Math.min(
          window.devicePixelRatio || 1,
          Math.sqrt(INTERACTIVE_SAMPLES / (w * h)),
        );
        next[plane] = {
          css: { w, h },
          width: Math.max(1, Math.floor(w * ratio)),
          height: Math.max(1, Math.floor(h * ratio)),
        };
      }
      setSizes((s) =>
        planes.every(
          (p) =>
            s[p]?.width === next[p]?.width && s[p]?.height === next[p]?.height,
        )
          ? s
          : next,
      );
    });
    for (const plane of planes) {
      const el = figures.current[plane];
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, []);
  // A camera from a link or an example is held above the precision floor
  // of the pane it is drawn in.
  useEffect(() => {
    setStudy((s) => {
      const p = flat(admit(camera(s.parameter), sizes.parameter));
      const d = flat(admit(camera(s.dynamical), sizes.dynamical));
      const same = (a: EscapeCamera, b: EscapeCamera) =>
        a.x === b.x && a.y === b.y && a.span === b.span;
      return same(p, s.parameter) && same(d, s.dynamical)
        ? s
        : { ...s, parameter: p, dynamical: d };
    });
  }, [sizes, study.parameter, study.dynamical]);

  const paneStates = () => ({
    parameter: renderers.current.parameter?.state ?? null,
    dynamical: renderers.current.dynamical?.state ?? null,
  });

  // The parameter and cap a plane's layers were drawn for.
  const keyOf = (plane: Plane, job: Job) =>
    plane === "parameter"
      ? `${job.iterations}`
      : `${job.c.x},${job.c.y},${job.iterations}`;
  const keyNow = useRef<(plane: Plane) => string>(() => "");
  keyNow.current = (plane: Plane) =>
    plane === "parameter"
      ? `${iterations}`
      : `${shownC.x},${shownC.y},${iterations}`;

  // Draws a plane's layers under its current camera, once a frame.
  const frames = useRef<Partial<Record<Plane, number>>>({});
  const tick = useRef(0);
  const compose = (plane: Plane) => {
    if (!frames.current[plane])
      frames.current[plane] = requestAnimationFrame(() => {
        frames.current[plane] = 0;
        const canvas = canvases.current[plane];
        const size = sizeNow.current[plane];
        if (!canvas || !size) return;
        const W = size.width,
          H = size.height;
        if (canvas.width !== W || canvas.height !== H) {
          canvas.width = W;
          canvas.height = H;
        }
        const ctx = canvas.getContext("2d")!;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.fillStyle = rgbCss(pendingColor(theme.dark));
        ctx.fillRect(0, 0, W, H);
        const cam = cameraNow.current[plane];
        // During the motion the last frame shown stays under the next.
        const drawn = layers[plane].layers(
          keyNow.current(plane),
          movingNow.current.includes(plane),
        );
        const scale = W / cam.span;
        const left = cam.center.x - cam.span / 2,
          top = cam.center.y + (cam.span * H) / W / 2;
        for (const layer of drawn) {
          const v = layer.view;
          const h = (v.span * v.height) / v.width;
          ctx.drawImage(
            layer.canvas,
            (v.center.x - v.span / 2 - left) * scale,
            (top - (v.center.y + h / 2)) * scale,
            v.span * scale,
            h * scale,
          );
        }
      });
    if (!tick.current)
      tick.current = requestAnimationFrame(() => {
        tick.current = 0;
        refresh();
      });
  };

  // Paints a plane's fields: one step's samples, or the whole view at a
  // stride.
  const painter: Painter = (image, state, change, stride) => {
    const { view } = state.job;
    const spacing = view.span / view.width;
    if (change.kind === "step")
      paintStep(
        image,
        state.fields,
        change.index,
        change.level,
        view.width,
        view.height,
        state.job.plane,
        spacing,
        palette,
        theme.dark,
      );
    else
      paint(
        image,
        state.fields,
        view.width,
        view.height,
        state.job.plane,
        spacing,
        palette,
        theme.dark,
        stride,
      );
  };
  updateRef.current = (plane, state, change) => {
    applied[plane].push(state.generation);
    if (layers[plane].update(state, change, keyOf(plane, state.job), painter))
      compose(plane);
    motionFrames[plane].update(state, change);
  };
  contextRef.current = (plane, state) => {
    layers[plane].setContext(state, keyOf(plane, state.job), painter);
    compose(plane);
  };

  // Repaint from the retained fields when the palette or theme changes:
  // the fields themselves are untouched. Finished images of other views
  // hold the old colors and are dropped.
  useEffect(() => {
    for (const plane of planes) {
      layers[plane].drop();
      const state = renderers.current[plane]?.state;
      if (state) updateRef.current(plane, state, { kind: "end" });
      const wide = contexts.current[plane]?.state;
      if (wide && wide.status !== "refining") contextRef.current(plane, wide);
    }
  }, [palette, theme.dark]);

  // Every camera move redraws the layers under it.
  useEffect(() => {
    for (const plane of planes) compose(plane);
  }, [cameras, sizes, shownC.x, shownC.y, iterations, film === undefined]);

  // Each pane evaluates its current view shortly after it settles; a newer
  // view supersedes the one refining.
  const jobOf = (
    plane: Plane,
    at: Vec,
    cam = cameraNow.current[plane],
  ): Job | undefined => {
    const size = sizeNow.current[plane];
    if (!size) return;
    return {
      plane,
      view: {
        center: cam.center,
        span: cam.span,
        width: size.width,
        height: size.height,
      },
      c: plane === "parameter" ? { x: 0, y: 0 } : at,
      iterations: studyNow.current.iterations,
      budget,
    };
  };
  const validC = withinC(c);
  const validTo = withinC(study.motion.to);
  const validShown = withinC(shownC);
  const parameterKey = JSON.stringify([
    cameras.parameter,
    sizes.parameter,
    iterations,
    budget,
  ]);
  const dynamicalKey = JSON.stringify(
    validShown
      ? [cameras.dynamical, sizes.dynamical, shownC, iterations, budget]
      : null,
  );
  useEffect(() => {
    // While a flight over this plane plays or is scrubbed, its frames drive
    // the pane.
    if ((playing || scrubbing) && flyingNow.current.includes("parameter"))
      return;
    const job = jobOf("parameter", c);
    if (!job) return;
    const r = renderers.current.parameter;
    if (
      r?.state &&
      r.state.status !== "refused" &&
      JSON.stringify(r.state.job) === JSON.stringify(job)
    )
      return;
    const t = setTimeout(() => r?.start(job), 60);
    return () => clearTimeout(t);
  }, [parameterKey, playing, scrubbing]);
  useEffect(() => {
    // While the motion plays or the slider is scrubbed, their frames drive
    // this pane.
    if (playing || scrubbing || !validShown) return;
    const job = jobOf("dynamical", shownC);
    if (!job) return;
    const r = renderers.current.dynamical;
    // The frame playback paused on goes on refining.
    if (
      r?.state &&
      r.state.status !== "refused" &&
      JSON.stringify(r.state.job) === JSON.stringify(job)
    )
      return;
    const t = setTimeout(() => r?.start(job), 60);
    return () => clearTimeout(t);
  }, [dynamicalKey, playing, scrubbing]);

  // The wide context each plane draws under its views: four times its home
  // framing, coarse, at the same cap.
  useEffect(() => {
    contexts.current.parameter?.start({
      plane: "parameter",
      view: {
        center: { x: parameterHome.x, y: parameterHome.y },
        span: Math.min(escapeLimits.span, parameterHome.span * 4),
        width: 256,
        height: 195,
      },
      c: { x: 0, y: 0 },
      iterations,
      budget: 100e6,
    });
  }, [iterations]);
  useEffect(() => {
    if (!validC) return;
    const home = dynamicalHome(c);
    contexts.current.dynamical?.start({
      plane: "dynamical",
      view: {
        center: { x: home.x, y: home.y },
        span: Math.min(escapeLimits.span, home.span * 4),
        width: 256,
        height: 195,
      },
      c,
      iterations,
      budget: 100e6,
    });
  }, [c.x, c.y, iterations, validC]);

  // The selected orbit follows the parameter shown, its start and the cap;
  // an older answer never replaces a newer one. While the motion plays,
  // no orbit is followed.
  const orbitGeneration = useRef(0);
  useEffect(() => {
    const g = ++orbitGeneration.current;
    if (playing || !validShown || !orbitClient.current) {
      setOrbit(null);
      return;
    }
    orbitClient.current
      .escapeOrbit({
        plane: "dynamical",
        c: shownC,
        start: study.start,
        iterations,
      })
      .then(
        (o) => {
          if (g !== orbitGeneration.current) return;
          setOrbit(o);
          setOrbitError("");
        },
        (e: Error) => {
          if (g !== orbitGeneration.current) return;
          setOrbit(null);
          setOrbitError(e.message);
        },
      );
  }, [
    shownC.x,
    shownC.y,
    study.start.x,
    study.start.y,
    iterations,
    validShown,
    playing,
  ]);

  // ——— The motion ———
  // Playback asks for each frame of the Julia plane at the coarsest
  // stride that keeps pace (Moving, frames.ts); nothing refines between
  // frames.
  // The classes of each plane's last frame shown, as shares of its
  // computed samples.
  const frameShares = useRef<Record<Plane, number[] | null>>({
    parameter: null,
    dynamical: null,
  });
  const pause = () => {
    stopClock.current();
    stopClock.current = () => {};
    for (const plane of planes) motionFrames[plane].drop();
    setPlaying(false);
  };
  // Stop and any edit to c or the motion end it and return to the start.
  const endFilm = () => {
    pause();
    setFilm(undefined);
    setFinished(false);
  };
  const durationValid =
    Number.isFinite(study.motion.duration) &&
    study.motion.duration >= escapeLimits.duration[0] &&
    study.motion.duration <= escapeLimits.duration[1];
  const scalarError = Object.values(scalars).find((s) => s.error);
  const scalarPending = Object.values(scalars).some((s) => s.pending);
  const ready =
    validC && (validTo || !cMoves(study)) && !scalarError && !scalarPending;
  const canSeek = ready && !flightError;
  const canPlay = canSeek && durationValid && !exporting;
  // Each plane's camera at progress p for the frame asked of it: the
  // flight's for a flown plane, held above its pane's floor.
  const frameCameras = (s: EscapeStudy, p: number) => {
    const shown = shownCameras(s, p);
    const out = { ...cameraNow.current };
    for (const plane of flownPlanes(s))
      out[plane] = admit(camera(shown[plane]), sizeNow.current[plane]);
    return out;
  };
  // A moving plane's frame at progress p: its camera there, and on the
  // Julia plane the parameter there.
  const frameJob = (s: EscapeStudy, plane: Plane, p: number) => {
    const at = plane === "dynamical" && cMoves(s) ? motionC(s, p) : s.c;
    if (plane === "dynamical" && !withinC(at)) return;
    return jobOf(plane, at, frameCameras(s, p)[plane]);
  };
  const start = () => {
    if (!canPlay) return;
    endScrub();
    const from =
      finished || (film?.progress ?? 0) >= 1 ? 0 : (film?.progress ?? 0);
    setFilm({ progress: from });
    setFinished(false);
    setPlaying(true);
    revealDrawing(stage.current, playback.current);
    stopClock.current = play<number>({
      from,
      duration: study.motion.duration * 1000,
      lanes: [
        (p) => {
          const s = studyNow.current;
          return Promise.all(
            movingPlanes(s).map(
              (plane) =>
                new Promise<void>((resolve) => {
                  const r = renderers.current[plane];
                  const job = frameJob(s, plane, p);
                  if (!r || !job) return resolve();
                  motionFrames[plane].frame(r, job, () => {
                    const state = r.state;
                    if (state) {
                      const counts = classCounts(state);
                      const computed = state.total - counts[PENDING];
                      frameShares.current[plane] = counts.map((n) =>
                        computed ? n / computed : 0,
                      );
                    }
                    resolve();
                  });
                }),
            ),
          ).then(() => p);
        },
      ],
      show: (p) => setFilm({ progress: p }),
      end: () => {
        stopClock.current = () => {};
        setPlaying(false);
        setFinished(true);
      },
      fail: () => endFilm(),
    });
  };
  // A seek draws its frame at once, at the stride, the newest after the one
  // in flight; once the slider rests for a moment, the frame refines
  // completely.
  const seek = (progress: number) => {
    if (!canSeek || exporting) return;
    // Only playback is stopped: a scrub's own frame in flight carries on,
    // and the next starts when it is done.
    if (playing) pause();
    setFinished(false);
    setFilm({ progress });
    scrubAt.current = progress;
    setScrubbing(true);
    for (const plane of movingPlanes(studyNow.current)) {
      const r = renderers.current[plane];
      if (r)
        motionFrames[plane].follow(r, () =>
          scrubAt.current === null
            ? undefined
            : frameJob(studyNow.current, plane, scrubAt.current),
        );
    }
    clearTimeout(scrubRest.current);
    scrubRest.current = setTimeout(endScrub, 200);
  };
  // The slider has rested, or playback starts: the scrub's frames are no
  // longer followed, and the frame shown refines.
  const endScrub = () => {
    clearTimeout(scrubRest.current);
    scrubAt.current = null;
    for (const plane of planes) motionFrames[plane].rest();
    setScrubbing(false);
  };
  // Changes to c, its start, the motion or the cap end a motion first.
  const edit = (change: (s: EscapeStudy) => EscapeStudy) => {
    endFilm();
    setStudy(change);
  };
  // The flight's key views: an edit ends the motion, and Show returns the
  // planes that fly to that view's cameras, as their manual views.
  const editPath = (change: (path: EscapePath) => EscapePath) =>
    edit((s) => ({ ...s, path: change(s.path ?? defaultEscapePath) }));
  const drawnKey = (): EscapeKey => ({
    name: "",
    parameter: flat(cameras.parameter),
    dynamical: flat(cameras.dynamical),
  });
  const showKey = (key: EscapeKey) =>
    edit((s) => {
      const p = s.path ?? defaultEscapePath;
      return {
        ...s,
        parameter: flies(p, "parameter") ? key.parameter : s.parameter,
        dynamical: flies(p, "dynamical") ? key.dynamical : s.dynamical,
      };
    });

  // ——— Gestures ———
  // Drag pans, a pinch or the wheel zooms about the pointer, a tap selects
  // (c on the Mandelbrot plane, the orbit's start on the Julia plane).
  const gestures = useRef({
    parameter: createGesture(),
    dynamical: createGesture(),
  });
  const tap = useRef<
    { id: number; x: number; y: number; moved: boolean } | undefined
  >(undefined);
  const toPlane = (plane: Plane, clientX: number, clientY: number): Vec => {
    const el = figures.current[plane]!;
    const r = el.getBoundingClientRect();
    const cam = cameraNow.current[plane];
    const hSpan = (cam.span * r.height) / r.width;
    return {
      x: cam.center.x + ((clientX - r.left) / r.width - 0.5) * cam.span,
      y: cam.center.y - ((clientY - r.top) / r.height - 0.5) * hSpan,
    };
  };
  // A flown plane's pan and zoom wait while the flight shows.
  const moveCamera = (plane: Plane, f: (cam: Camera) => Camera) =>
    !flyingNow.current.includes(plane) &&
    setStudy((s) => ({
      ...s,
      [plane]: flat(admit(f(camera(s[plane])), sizeNow.current[plane])),
    }));
  const zoomAt = (plane: Plane, k: number, at?: Vec) =>
    moveCamera(plane, (cam) => {
      const p = at ?? cam.center;
      const span = cam.span / k;
      const ratio = span / cam.span;
      return {
        span,
        center: {
          x: p.x - (p.x - cam.center.x) * ratio,
          y: p.y - (p.y - cam.center.y) * ratio,
        },
      };
    });
  const lastEdited = useRef<{
    c: "Re c" | "Im c";
    to: "End Re c" | "End Im c";
  }>({ c: "Im c", to: "End Im c" });
  const select = (plane: Plane, p: Vec) => {
    if (exporting) return;
    if (plane === "parameter") {
      if (Math.hypot(p.x, p.y) > MAX_C) return;
      scalarGeneration.current++;
      edit((s) => ({ ...s, c: p, start: { x: 0, y: 0 } }));
    } else {
      pause();
      setStudy((s) => ({ ...s, start: p }));
    }
  };
  useEffect(() => {
    const wheels = planes.map((plane) => {
      const el = figures.current[plane];
      const wheel = (e: WheelEvent) => {
        e.preventDefault();
        zoomAt(
          plane,
          Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)),
          toPlane(plane, e.clientX, e.clientY),
        );
      };
      el?.addEventListener("wheel", wheel, { passive: false });
      return () => el?.removeEventListener("wheel", wheel);
    });
    return () => wheels.forEach((off) => off());
  });
  const pointer = (plane: Plane) => ({
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      // A primary pointer means no other finger is down: any finger still
      // tracked lost its up, so the gesture starts afresh.
      if (e.isPrimary) gestures.current[plane] = createGesture();
      gestures.current[plane].down(e);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // A pointer already gone cannot be captured; its up still comes.
      }
      tap.current =
        gestures.current[plane].count === 1
          ? { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false }
          : undefined;
    },
    onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
      const motion = gestures.current[plane].move(e);
      if (!motion) return;
      const r = e.currentTarget.getBoundingClientRect();
      if (
        tap.current &&
        Math.hypot(e.clientX - tap.current.x, e.clientY - tap.current.y) > 4
      )
        tap.current.moved = true;
      if (motion.kind === "drag") {
        if (tap.current && !tap.current.moved) return;
        moveCamera(plane, (cam) => ({
          span: cam.span,
          center: {
            x: cam.center.x - (motion.dx / r.width) * cam.span,
            y: cam.center.y + (motion.dy / r.width) * cam.span,
          },
        }));
      } else {
        tap.current = undefined;
        const at = toPlane(plane, motion.mid.x, motion.mid.y);
        moveCamera(plane, (cam) => {
          const span = cam.span / motion.scale;
          const ratio = span / cam.span;
          return {
            span,
            center: {
              x:
                at.x -
                (at.x - cam.center.x) * ratio -
                (motion.dx / r.width) * span,
              y:
                at.y -
                (at.y - cam.center.y) * ratio +
                (motion.dy / r.width) * span,
            },
          };
        });
      }
    },
    onPointerUp: (e: PointerEvent<HTMLDivElement>) => {
      gestures.current[plane].up(e);
      const t = tap.current;
      if (t && t.id === e.pointerId && !t.moved)
        select(plane, toPlane(plane, e.clientX, e.clientY));
      tap.current = undefined;
    },
    onPointerCancel: (e: PointerEvent<HTMLDivElement>) => {
      gestures.current[plane].up(e);
      tap.current = undefined;
    },
    // Safari can release a captured touch with this alone.
    onLostPointerCapture: (e: PointerEvent<HTMLDivElement>) =>
      gestures.current[plane].up(e),
    onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
      const cam = cameras[plane];
      const step = cam.span * 0.1;
      const pan = (dx: number, dy: number) =>
        moveCamera(plane, (c) => ({
          span: c.span,
          center: { x: c.center.x + dx, y: c.center.y + dy },
        }));
      if (e.key === "ArrowLeft") pan(-step, 0);
      else if (e.key === "ArrowRight") pan(step, 0);
      else if (e.key === "ArrowUp") pan(0, step);
      else if (e.key === "ArrowDown") pan(0, -step);
      else if (e.key === "+" || e.key === "=") zoomAt(plane, 1.25);
      else if (e.key === "-" || e.key === "_") zoomAt(plane, 0.8);
      else if (e.key === "Home") fit(plane);
      else if (e.key === "Enter" || e.key === " ") select(plane, cam.center);
      else return;
      e.preventDefault();
    },
  });
  // Fit returns a flown plane to its manual view, fitted, ending the flight.
  const fit = (plane: Plane) => {
    if (flyingNow.current.includes(plane)) endFilm();
    setStudy((s) => ({
      ...s,
      [plane]:
        plane === "parameter"
          ? parameterHome
          : dynamicalHome(withinC(s.c) ? s.c : { x: 0, y: 0 }),
    }));
  };

  // ——— Exports ———
  const record = (plane: Plane, view: View, at: Vec) => ({
    study: "escape",
    version: paneStates()[plane]?.version || "escape/1",
    plane,
    view,
    ...(plane === "dynamical" && { c: at }),
    iterations,
    palette,
    theme: theme.dark ? "dark" : "light",
  });
  // A still freezes the plane's view, parameter and colors when it starts;
  // a change to any of them, Cancel or Return discards it. A movie freezes
  // them too, but only Cancel or Return discards it, as in the other
  // studies: moving a pane while it is computed leaves it to finish.
  const drawn = JSON.stringify([
    cameras,
    c,
    study.start,
    iterations,
    palette,
    theme.dark,
  ]);
  useEffect(() => {
    if (exporting === "movie") return;
    exportGeneration.current++;
    if (exporting === "still") cancelExport();
  }, [drawn]);
  async function still(format: string, chosen: Still) {
    const plane: Plane = format === "png-parameter" ? "parameter" : "dynamical";
    if (!pool.current || exporting) return;
    const size = stillSize(chosen, escapePage);
    const cam = cameras[plane];
    const view = {
      center: cam.center,
      span: cam.span,
      width: size.width,
      height: size.height,
    };
    if (
      view.span / view.width <
      precisionFloor(view.center, view.span, view.width, view.height)
    )
      throw new Error(
        "This view is too deep for an image this size: choose a smaller size or zoom out.",
      );
    pause();
    const id = ++exportGeneration.current;
    const controller = new AbortController();
    exportAbort.current = controller;
    setExporting("still");
    setExportProgress(0);
    setExportError("");
    try {
      const { blob } = await escapeStill({
        pool: pool.current,
        drawn: {
          plane,
          view,
          c: shownC,
          iterations,
          palette,
          dark: theme.dark,
        },
        metadata: record(plane, view, shownC),
        signal: controller.signal,
        progress: setExportProgress,
      });
      if (id === exportGeneration.current)
        saveFile(
          blob,
          plane === "parameter" ? "mandelbrot-plane.png" : "julia-plane.png",
        );
    } catch (e) {
      if (controller.signal.aborted) return;
      throw e;
    } finally {
      if (exportAbort.current === controller) {
        exportAbort.current = null;
        setExporting("");
      }
    }
  }
  const exportSection = useDisclosure("escape-export");
  const exportState = useMotionExport(undefined, {
    top: 1.5,
    initial: 1,
    help: tiered(
      "More pixels keep finer detail, with larger files and slower export.",
      "Each frame is computed at its own resolution, at most 1500 × 1140.",
    ),
  });
  const frameCount = Math.ceil(study.motion.duration * exportState.fps);
  // The plane a movie films: the Julia plane, unless the flight flies the
  // Mandelbrot plane and it is chosen, as it is at first when the Julia
  // plane holds still.
  const [moviePlaneChoice, setMoviePlaneChoice] = useState<Plane>();
  const moviePlane: Plane = flown.includes("parameter")
    ? (moviePlaneChoice ??
      (moving.includes("dynamical") ? "dynamical" : "parameter"))
    : "dynamical";
  const movieSize = {
    width: Math.round(escapePage.width * exportState.scale),
    height: Math.round(escapePage.height * exportState.scale),
  };
  // A frame's camera at its own size: a flown plane's flight camera, held
  // above the precision floor there, as a pane holds it.
  const movieCamera = (s: EscapeStudy, plane: Plane, p: number) =>
    flownPlanes(s).includes(plane)
      ? holdCamera(flightCamera(s.path!, plane, p), movieSize)
      : { camera: s[plane], held: false };
  // How many of the movie's frames the floor holds at this size.
  const heldFrames = useMemo(() => {
    if (!flown.includes(moviePlane) || flightError) return 0;
    try {
      return exportTiming(study.motion.duration, exportState.fps).filter(
        ({ progress }) => movieCamera(study, moviePlane, progress).held,
      ).length;
    } catch {
      return 0;
    }
  }, [
    study,
    moviePlane,
    flightError,
    exportState.fps,
    movieSize.width,
    movieSize.height,
  ]);
  async function movie() {
    if (!pool.current || !canPlay) return;
    const plane = moviePlane;
    const encoding = movieSize;
    const motionStudy = studyNow.current;
    const flies = flownPlanes(motionStudy).includes(plane);
    // A held view past the floor at this size is refused; a flight's frames
    // are held there instead.
    const cam = manual[plane];
    if (
      !flies &&
      cam.span / encoding.width <
        precisionFloor(cam.center, cam.span, encoding.width, encoding.height)
    ) {
      setExportError(
        "This view is too deep for a movie this size: choose a lower resolution or zoom out.",
      );
      return;
    }
    pause();
    const id = ++exportGeneration.current;
    const controller = new AbortController();
    exportAbort.current = controller;
    setExporting("movie");
    setExportProgress(0);
    setExportError("");
    const first = camera(movieCamera(motionStudy, plane, 0).camera);
    const moves = cMoves(motionStudy);
    try {
      const blob = await escapeMovie({
        pool: pool.current,
        plane,
        drawn: { iterations, palette, dark: theme.dark },
        camera: (p, size) =>
          camera(
            flies
              ? holdCamera(flightCamera(motionStudy.path!, plane, p), size)
                  .camera
              : motionStudy[plane],
          ),
        at: (p) => (moves ? motionC(motionStudy, p) : motionStudy.c),
        budget,
        metadata: {
          ...record(
            plane,
            { center: first.center, span: first.span, ...encoding },
            motionStudy.c,
          ),
          motion: moves
            ? { from: motionStudy.c, to: motionStudy.motion.to }
            : { mode: "path" },
          ...(flightOn(motionStudy) && {
            ...(motionStudy.camera && { camera: motionStudy.camera }),
            path: motionStudy.path,
            heldFrames,
          }),
          budget,
        },
        duration: motionStudy.motion.duration,
        options: {
          format: exportState.chosen,
          fps: exportState.fps,
          settings: { scale: exportState.scale, quality: exportState.quality },
          loop: false,
        },
        signal: controller.signal,
        progress: setExportProgress,
      });
      if (id === exportGeneration.current)
        saveFile(
          blob,
          `${plane === "parameter" ? "mandelbrot" : "julia"}-${moves && plane === "dynamical" ? "motion" : "flight"}.${exportState.chosen}`,
        );
    } catch (e) {
      if (!controller.signal.aborted && id === exportGeneration.current)
        setExportError((e as Error).message);
    } finally {
      if (exportAbort.current === controller) {
        exportAbort.current = null;
        setExporting("");
      }
    }
  }
  function cancelExport() {
    exportGeneration.current++;
    exportAbort.current?.abort();
    exportAbort.current = null;
    setExporting("");
  }

  // ——— Errors ———
  // A field's error shows under it: a scalar's text the parser refused, or
  // a parameter past |c| = 4 under the field last changed.
  const message = scalarError
    ? scalarError.error!
    : !validC
      ? `Enter a parameter with |c| at most ${MAX_C}.`
      : !validTo
        ? `Enter a motion end with |c| at most ${MAX_C}.`
        : !durationValid
          ? `Enter a duration from ${escapeLimits.duration[0]} to ${escapeLimits.duration[1]} seconds.`
          : "";
  const title = scalarError
    ? scalarError.name
    : !validC
      ? lastEdited.current.c
      : !validTo
        ? lastEdited.current.to
        : !durationValid
          ? "Duration"
          : undefined;
  const [claimed, setClaimed] = useState(false);
  const claim = useCallback((_key: string, on: boolean) => setClaimed(on), []);
  const target = useMemo(
    () => ({ label: title, message, claim, touch: () => {} }),
    [title, message, claim],
  );

  const states = paneStates();
  const sw = swatches(palette, theme.dark);
  const counts = {
    parameter: states.parameter ? classCounts(states.parameter) : null,
    dynamical: states.dynamical ? classCounts(states.dynamical) : null,
  };

  // Plane point → the pane's CSS pixels, for the overlay.
  const overlay = (plane: Plane) => {
    const size = sizes[plane];
    if (!size) return null;
    const cam = cameras[plane];
    const { w, h } = size.css;
    const scale = w / cam.span;
    const sx = (p: Vec) => (p.x - cam.center.x) * scale + w / 2;
    const sy = (p: Vec) => -(p.y - cam.center.y) * scale + h / 2;
    const marks: ReactElement[] = [];
    if (plane === "parameter" && validC) {
      // c's segment, while c moves.
      if (validTo && cMoves(study))
        marks.push(
          <line
            key="segment"
            data-motion-segment
            x1={sx(c)}
            y1={sy(c)}
            x2={sx(study.motion.to)}
            y2={sy(study.motion.to)}
            stroke={sw.marker}
            strokeOpacity={0.55}
            strokeWidth={1.5}
            strokeDasharray="5 4"
          />,
          <circle
            key="end"
            cx={sx(study.motion.to)}
            cy={sy(study.motion.to)}
            r={4}
            fill="none"
            stroke={sw.marker}
            strokeOpacity={0.7}
            strokeWidth={1.5}
          />,
        );
      marks.push(
        <g key="c" data-selected-c>
          <circle
            cx={sx(c)}
            cy={sy(c)}
            r={7}
            fill="none"
            stroke={sw.marker}
            strokeWidth={2}
          />
          <circle cx={sx(c)} cy={sy(c)} r={1.8} fill={sw.marker} />
        </g>,
      );
      if (film && validShown && cMoves(study))
        marks.push(
          <circle
            key="shown"
            data-shown-c
            cx={sx(shownC)}
            cy={sy(shownC)}
            r={5}
            fill={sw.orbit}
            stroke={sw.marker}
            strokeWidth={1.5}
          />,
        );
    }
    if (plane === "dynamical" && orbit && study.orbit && !playing) {
      const pts = orbit.points.slice(0, 2048);
      if (orbit.trap && orbit.trap.radius * scale > 1.5)
        marks.push(
          <circle
            key="trap"
            data-trap
            cx={sx(orbit.trap.center)}
            cy={sy(orbit.trap.center)}
            r={orbit.trap.radius * scale}
            fill="none"
            stroke={sw.trap}
            strokeWidth={1.5}
            strokeDasharray="4 3"
          />,
        );
      // Every iterate as a dot; the first steps joined, fading, so the
      // orbit's direction reads without a later tangle hiding it.
      const dots = pts
        .slice(1)
        .map((p) => `M${sx(p).toFixed(1)} ${sy(p).toFixed(1)}h0`)
        .join("");
      marks.push(
        <path
          key="dots"
          data-orbit
          d={dots}
          stroke={sw.orbit}
          strokeWidth={3}
          strokeLinecap="round"
          strokeOpacity={0.75}
        />,
      );
      const joined = Math.min(pts.length - 1, 16);
      for (let k = 0; k < joined; k++)
        marks.push(
          <line
            key={`s${k}`}
            x1={sx(pts[k])}
            y1={sy(pts[k])}
            x2={sx(pts[k + 1])}
            y2={sy(pts[k + 1])}
            stroke={sw.orbit}
            strokeWidth={1.6}
            strokeOpacity={0.9 * (1 - k / joined) + 0.1}
          />,
        );
      marks.push(
        <circle
          key="start"
          data-orbit-start
          cx={sx(pts[0])}
          cy={sy(pts[0])}
          r={5}
          fill="none"
          stroke={sw.orbit}
          strokeWidth={2}
        />,
      );
    }
    return (
      <svg
        className="escape-overlay"
        viewBox={`0 0 ${w} ${h}`}
        width={w}
        height={h}
        aria-hidden="true"
      >
        {marks}
      </svg>
    );
  };

  // A short status, announced when it changes; the details beside it are
  // not announced.
  // A plane follows the motion while it plays or is scrubbed: c's on the
  // Julia plane, or the flight's camera.
  const following = (plane: Plane) =>
    (playing || scrubbing) && film !== undefined && moving.includes(plane);
  const summary = (plane: Plane, state: PaneState | null) =>
    following(plane)
      ? flying && flown.includes(plane)
        ? "Following the flight"
        : "Following c"
      : !state
        ? "Waiting"
        : state.status === "final"
          ? "Final"
          : state.status === "stopped"
            ? "Stopped by the budget"
            : state.status === "coarse"
              ? "Drawn coarser to keep pace"
              : state.status === "refused"
                ? "Refused"
                : "Refining";
  const detail = (plane: Plane, state: PaneState | null) => {
    // While c moves, one steady line: the frames change too fast for their
    // counts to be read, and their changing length would move the controls
    // beneath.
    if (following(plane))
      return flying && flown.includes(plane)
        ? "Each frame is drawn at one steady stride, coarser only when it must keep pace; it refines once the flight stops."
        : "Each frame is drawn at one steady stride, coarser only when it must keep pace; it refines once c stops.";
    if (!state) return "";
    const used = `${count(Math.round(state.attempts / 1e6))} M of ${count(state.job.budget / 1e6)} M steps`;
    const share = percent(state.computed / state.total);
    switch (state.status) {
      case "final":
        return `Every sample computed, with ${used}.`;
      case "stopped":
        return `${share} of samples computed with ${used}; shown at every ${ordinal(state.complete || 8)} sample, with the pixels between interpolated.`;
      case "refused":
        return state.error ?? "";
      default:
        return `${share} of samples computed so far, with ${used}.`;
    }
  };
  const legend: [number, string, string][] = [
    [
      ESCAPED,
      "Escaped",
      `linear-gradient(90deg, ${rgbCss(sw.escaped)}, ${theme.dark ? "rgb(250, 236, 200)" : "rgb(20, 24, 44)"})`,
    ],
    [INTERIOR, "Interior", rgbCss(sw.interior)],
    [UNDECIDED, "Undecided at the cap", rgbCss(sw.undecided)],
    [PRECISION, "Unresolved by float64", rgbCss(sw.precision)],
    [PENDING, "Not computed", rgbCss(pendingColor(theme.dark))],
  ];
  const example = exampleOf(c);
  const progress = film?.progress ?? (finished ? 1 : 0);
  const duration = study.motion.duration;

  const scalarField = (
    label: "Re c" | "Im c" | "End Re c" | "End Im c",
    value: number,
    set: (v: number) => void,
    help: (typeof escapeHelp)["c" | "end"],
  ) => (
    <Field label={label} topic={label} help={help}>
      <ScalarInput
        name={label}
        value={value}
        disabled={!!exporting}
        onChange={(v) => {
          if (label === "Re c" || label === "Im c")
            lastEdited.current.c = label;
          else lastEdited.current.to = label;
          set(v);
        }}
      />
    </Field>
  );

  const playbackControls = (
    <div
      ref={playback}
      id="escape-playback"
      className={`playback ${film || playing || exporting ? "active" : ""}`}
      role="group"
      aria-label="Motion playback"
    >
      <div className="animation-buttons">
        <button
          disabled={(!canPlay && !playing) || !!exporting}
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
          help={tiered<ReactNode>(
            <>
              {cMoves(study)
                ? "How far along the segment c has moved."
                : "How far the flight has gone."}{" "}
              Playback and scrubbing draw coarser frames; an{" "}
              <ExportLink target="escape-export-settings" quiet={quiet}>
                exported movie
              </ExportLink>{" "}
              has full detail.
            </>,
            `${cMoves(study) ? "The Julia plane shows the parameter at this point." : "The planes show the flight's views at this point."} A paused or sought frame refines completely; each exported frame is computed in full, up to the view budget.`,
          )}
          helpBeforeControl
        >
          <ProgressSlider
            progress={progress}
            disabled={!canSeek || !!exporting || playing}
            onSeek={seek}
          />
        </Field>
        <p className="note garden-reveal-status escape-clock" aria-live="off">
          {exporting
            ? `Exporting the ${exporting === "still" ? "PNG" : exportState.text.short}… ${progressPercent(exportProgress)}`
            : durationValid
              ? `${elapsed(progress * duration, duration)}${cMoves(study) ? ` · c = ${validShown && validTo ? liveComplex(shownC, c, study.motion.to) : "—"}` : ""}${flightOn(study) && !flightError ? ` · ${pathLeg(path, progress)}` : ""}${film && !playing && !finished && film.progress < 1 ? " · Paused" : ""}`
              : "—"}
        </p>
      </div>
    </div>
  );

  return (
    <dialog
      ref={dialog}
      className="workspace garden escape"
      aria-labelledby="escape-title"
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
        eyebrow={<>Escape time · z² + c</>}
        title="Mandelbrot and Julia sets"
        titleId="escape-title"
      >
        <ShareLink
          notebook="2d"
          study={() => linkStudy(studyNow.current)}
          disabled={!ready || !durationValid}
        />
        <ExportImageMenu
          kind="escape"
          revision={drawn}
          disabled={!ready || playing || !!exporting}
          base={escapePage}
          transparency={false}
          pngItems={[
            { format: "png-parameter", label: "PNG · Mandelbrot plane" },
            { format: "png-dynamical", label: "PNG · Julia plane" },
          ]}
          onSave={still}
        />
        <FractalReliefEntry
          source={() =>
            escapeRelief(
              studyNow.current,
              "Escape-time contours",
              studyNow.current.physical?.contour,
            )
          }
          settings={() => {
            const kept: EscapePhysical =
              studyNow.current.physical ?? defaultRelief("fractal");
            const { contour: _, ...settings } = kept;
            return settings;
          }}
          keep={(physical, source) =>
            setStudy((s) => withRelief(s, physical, source))
          }
          link={(physical, source) =>
            linkStudy(withRelief(studyNow.current, physical, source))
          }
          reopen={!!entry.study.escape?.physical?.open}
          disabled={!ready || playing || !!exporting}
        />
      </WorkspaceHeader>
      <ScalarStatus.Provider value={scalarStatus}>
        <FieldErrorContext.Provider value={target}>
          <div className="workspace-body escape-layout">
            <aside className="workspace-panel">
              <p className="garden-intro">
                Left, the Mandelbrot plane: each point is a parameter c, colored
                by the orbit of 0 under z² + c. Right, the Julia plane of the
                selected c: each point is a start z₀.
              </p>
              <p className="note garden-gestures">
                Tap the Mandelbrot plane to choose c and the Julia plane to
                follow an orbit. Drag to pan; scroll or pinch to zoom. Keys:
                arrows, + / −, Home, Enter.
              </p>
              <h3 className="garden-section threebody-first">Parameter</h3>
              <Field label="Example">
                <select
                  value={example}
                  disabled={!!exporting}
                  onChange={(e) => {
                    const i = Number(e.target.value);
                    if (!escapePresets[i]) return;
                    scalarGeneration.current++;
                    edit(() => presetEscape(i));
                  }}
                >
                  <option value={-1} disabled>
                    Chosen by hand
                  </option>
                  {escapePresets.map((x, k) => (
                    <option key={x.title} value={k}>
                      {x.title}
                    </option>
                  ))}
                </select>
              </Field>
              {example >= 0 && (
                <p className="note escape-explanation">
                  {escapePresets[example].explanation}
                </p>
              )}
              <div className="pair">
                {scalarField(
                  "Re c",
                  c.x,
                  (x) => edit((s) => ({ ...s, c: { ...s.c, x } })),
                  escapeHelp.c,
                )}
                {scalarField(
                  "Im c",
                  c.y,
                  (y) => edit((s) => ({ ...s, c: { ...s.c, y } })),
                  escapeHelp.c,
                )}
              </div>
              <div className="pair">
                <Field label="Iterations" help={escapeHelp.iterations}>
                  <select
                    value={iterations}
                    disabled={!!exporting}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      edit((s) => ({ ...s, iterations: n }));
                    }}
                  >
                    {escapeLimits.iterations.map((n) => (
                      <option key={n} value={n}>
                        {count(n)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Palette" help={escapeHelp.palette}>
                  <select
                    value={palette}
                    disabled={!!exporting}
                    onChange={(e) =>
                      setStudy((s) => ({
                        ...s,
                        palette: e.target.value as PaletteName,
                      }))
                    }
                  >
                    <option value="bands">Bands</option>
                    <option value="ink">Ink</option>
                  </select>
                </Field>
              </div>
              <h3 className="garden-section">Orbit</h3>
              <CheckSetting
                label="Show the orbit"
                topic="Show the orbit"
                checked={study.orbit}
                onChange={(on) => setStudy((s) => ({ ...s, orbit: on }))}
                help={escapeHelp.orbit}
              />
              {playing ? (
                <p className="note">Shown when the motion pauses.</p>
              ) : orbit ? (
                <dl
                  className="escape-facts"
                  data-orbit-class={orbit.sample.class}
                >
                  <dt>Start z₀</dt>
                  <dd>{complex(study.start)}</dd>
                  <dt>Result</dt>
                  <dd>
                    {orbit.sample.class === "escaped"
                      ? `escaped at step ${count(orbit.sample.iterate)}, past |z| = ${readout(orbit.radius, 4)}`
                      : orbit.sample.class === "interior"
                        ? `interior: in a disk mapped into itself, near a cycle of ${count(orbit.sample.period)}, from step ${count(orbit.sample.iterate)}`
                        : orbit.sample.class === "undecided"
                          ? `undecided after ${count(orbit.sample.iterate)} steps`
                          : `unresolved: rounding could have moved it more than ⅛ by step ${count(orbit.sample.iterate)}`}
                  </dd>
                  {orbit.sample.smooth !== null && (
                    <>
                      <dt>Smoothed escape</dt>
                      <dd>{readout(orbit.sample.smooth, 6)}</dd>
                      <dt>Distance estimate</dt>
                      <dd>{readout(orbit.sample.distance ?? NaN, 3)}</dd>
                    </>
                  )}
                </dl>
              ) : (
                <p className="note">{orbitError || "Following the orbit…"}</p>
              )}
              <h3 className="garden-section">Classes</h3>
              <table className="escape-classes">
                <thead>
                  <tr>
                    <th scope="col">Class</th>
                    <th scope="col">Mandelbrot</th>
                    <th scope="col">Julia</th>
                  </tr>
                </thead>
                <tbody>
                  {legend.map(([k, label, color]) => (
                    <tr key={k} data-class={CLASS_NAMES[k]}>
                      <th scope="row">
                        <span
                          className="swatch"
                          style={{ background: color }}
                        />
                        {label}
                      </th>
                      {planes.map((plane) => {
                        const shares = frameShares.current[plane];
                        const n = counts[plane];
                        return (
                          <td key={plane}>
                            {playing && moving.includes(plane) && shares
                              ? k === PENDING
                                ? "—"
                                : percent(shares[k])
                              : n
                                ? count(n[k])
                                : "—"}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              {playing && (
                <p className="note">
                  While the motion plays, the{" "}
                  {moving.length > 1
                    ? "Mandelbrot and Julia columns give"
                    : moving[0] === "parameter"
                      ? "Mandelbrot column gives"
                      : "Julia column gives"}{" "}
                  each frame's shares of its computed samples.
                </p>
              )}
              <p className="note">
                A sample is interior only when its orbit enters a disk proven to
                map into itself, and escaped only when its orbit provably
                leaves. Undecided and unresolved samples are claimed neither
                way.
              </p>
              <h3 className="garden-section">Motion</h3>
              <fieldset disabled={!!exporting} className="garden-reveal">
                <Field label="Motion" help={escapeFlightHelp.motion}>
                  <select
                    value={study.motion.mode ?? "c"}
                    onChange={(e) => {
                      const mode = e.currentTarget.value;
                      edit(({ camera: _, ...s }) => {
                        const { mode: __, ...motion } = s.motion;
                        // The flight is the camera.
                        return mode === "path"
                          ? {
                              ...s,
                              motion: { ...motion, mode: "path" },
                              path: s.path ?? defaultEscapePath,
                            }
                          : { ...s, motion };
                      });
                    }}
                  >
                    <option value="c">Move c along a segment</option>
                    <option value="path">Fly through key views</option>
                  </select>
                </Field>
                {cMoves(study) && (
                  <div className="pair">
                    {scalarField(
                      "End Re c",
                      study.motion.to.x,
                      (x) =>
                        edit((s) => ({
                          ...s,
                          motion: { ...s.motion, to: { ...s.motion.to, x } },
                        })),
                      escapeHelp.end,
                    )}
                    {scalarField(
                      "End Im c",
                      study.motion.to.y,
                      (y) =>
                        edit((s) => ({
                          ...s,
                          motion: { ...s.motion, to: { ...s.motion.to, y } },
                        })),
                      escapeHelp.end,
                    )}
                  </div>
                )}
                {cMoves(study) && (
                  <Field
                    label="Animation camera"
                    help={escapeFlightHelp.camera}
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
                                path: s.path ?? defaultEscapePath,
                              }
                            : s,
                        );
                      }}
                    >
                      <option value="hold">Hold views</option>
                      <option value="path">Fly through key views</option>
                    </select>
                  </Field>
                )}
                {flightOn(study) && (
                  <PairedFlightEditor<Plane, EscapeCamera>
                    path={path}
                    onChange={editPath}
                    panes={[
                      {
                        value: "parameter",
                        label: "Mandelbrot plane",
                        noun: "Mandelbrot",
                      },
                      {
                        value: "dynamical",
                        label: "Julia plane",
                        noun: "Julia",
                      },
                    ]}
                    panesHelp={escapeFlightHelp.panes}
                    drawn={drawnKey}
                    onShow={showKey}
                    help={escapeFlightHelp.keys}
                    problem={flightError}
                    describeView={describeCamera}
                    returnLeg
                  />
                )}
                <Field label="Duration" help={escapeHelp.duration}>
                  <input
                    type="number"
                    min={escapeLimits.duration[0]}
                    max={escapeLimits.duration[1]}
                    step="any"
                    value={Number.isNaN(duration) ? "" : duration}
                    onChange={(e) => {
                      const d = e.currentTarget.valueAsNumber;
                      edit((s) => ({
                        ...s,
                        motion: { ...s.motion, duration: d },
                      }));
                    }}
                  />
                </Field>
                {flown.includes("parameter") && (
                  <Field label="Movie plane" help={escapeFlightHelp.moviePlane}>
                    <select
                      value={moviePlane}
                      onChange={(e) =>
                        setMoviePlaneChoice(e.currentTarget.value as Plane)
                      }
                    >
                      <option value="dynamical">Julia plane</option>
                      <option value="parameter">Mandelbrot plane</option>
                    </select>
                  </Field>
                )}
                <MotionExportSettings
                  state={exportState}
                  id="escape-export-settings"
                  cyclic={false}
                  disclosure={exportSection}
                />
              </fieldset>
              <button
                className="animation-export"
                disabled={
                  !canPlay ||
                  exportState.formats?.[exportState.chosen] !== "yes" ||
                  frameCount > 7200
                }
                onClick={() => void movie()}
              >
                Export {exportState.text.name} ↗
              </button>
              {exportError && (
                <p className="study-error" role="alert">
                  {exportError}
                </p>
              )}
              <h3 className="garden-section">Quality</h3>
              <Field label="Budget per view" help={escapeHelp.budget}>
                <select
                  value={budget}
                  disabled={!!exporting}
                  onChange={(e) => setBudget(Number(e.target.value))}
                >
                  {BUDGETS.map((b) => (
                    <option key={b} value={b}>
                      {count(b / 1e6)} M steps
                    </option>
                  ))}
                </select>
              </Field>
              {planes.map((plane) => {
                const state = states[plane];
                const size = sizes[plane];
                return (
                  <div
                    key={plane}
                    className="escape-quality"
                    data-quality={plane}
                  >
                    <p>
                      <strong>{planeTitle[plane]}</strong>{" "}
                      <span role="status">{summary(plane, state)}</span>.{" "}
                      <span>{detail(plane, state)}</span>
                    </p>
                    {size && (
                      <p className="note">
                        {count(size.width)} × {count(size.height)} samples, each{" "}
                        {readout(cameras[plane].span / size.width, 3)} across
                        {flightView?.held[plane]
                          ? ". The flight holds here: finer samples would pass float64's precision"
                          : atFloor(cameras[plane], size) &&
                            ". Zoom stops here: finer samples would pass float64's precision"}
                        .
                      </p>
                    )}
                  </div>
                );
              })}
              <p className="note">
                Evaluator {states.parameter?.version || "escape/1"}, float64.
              </p>
              {!claimed && message && (
                <div className="study-error" role="alert">
                  <p>
                    {title ? `${title}: ` : ""}
                    {message}
                  </p>
                </div>
              )}
            </aside>
            <section
              className="workspace-stage escape-stage"
              aria-label="Mandelbrot and Julia planes"
            >
              <div ref={stage} className="escape-panes workspace-pair">
                {planes.map((plane) => {
                  const state = states[plane];
                  return (
                    <section
                      key={plane}
                      data-pane={plane}
                      data-status={state?.status ?? "waiting"}
                      data-generation={state?.generation ?? 0}
                      data-computed={state?.computed ?? 0}
                      data-total={state?.total ?? 0}
                      data-attempts={state?.attempts ?? 0}
                      data-view={
                        state ? JSON.stringify(state.job.view) : undefined
                      }
                      data-c={
                        plane === "dynamical" && state
                          ? JSON.stringify(state.job.c)
                          : undefined
                      }
                      data-camera={JSON.stringify(cameras[plane])}
                      data-selected={
                        plane === "parameter"
                          ? JSON.stringify(c)
                          : JSON.stringify(study.start)
                      }
                    >
                      <div className="workspace-pane-heading">
                        <h3>
                          {plane === "parameter"
                            ? "Mandelbrot plane · c"
                            : "Julia plane · z"}
                        </h3>
                        <div className="workspace-pane-actions">
                          <button onClick={() => fit(plane)}>Fit</button>
                        </div>
                      </div>
                      <div
                        ref={(el) => {
                          figures.current[plane] = el;
                        }}
                        className="escape-figure"
                        id={`escape-${plane}`}
                        tabIndex={0}
                        role="img"
                        aria-label={
                          plane === "parameter"
                            ? "Mandelbrot plane: tap to choose c"
                            : "Julia plane: tap to follow an orbit"
                        }
                        aria-busy={state?.status === "refining"}
                        {...pointer(plane)}
                      >
                        <canvas
                          ref={(el) => {
                            canvases.current[plane] = el;
                          }}
                        />
                        {overlay(plane)}
                      </div>
                    </section>
                  );
                })}
              </div>
              {playbackControls}
            </section>
          </div>
        </FieldErrorContext.Provider>
      </ScalarStatus.Provider>
    </dialog>
  );
}

const ordinal = (n: number) => (n === 1 ? "" : n === 2 ? "second" : `${n}th`);
