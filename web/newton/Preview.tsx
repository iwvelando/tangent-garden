// Newton basins: Newton's method for a polynomial given by its roots, as
// one plane over the notebook. The plane refines its view through the
// progressive, cancelable evaluator (engine/newton) on a shared worker
// pool, as the Mandelbrot and Julia planes do (web/escape/). Each root is a
// handle on the plane: drag it, or type its position; a tap elsewhere
// follows that start's orbit. The motion moves each root along its own
// segment: playback, the slider and the movie all show the basins of the
// roots that far along. The example descriptor (study.ts) supplies every
// example's text, roots, camera and motion.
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
import { useDisclosure } from "../useDisclosure";
import { useTheme } from "../useTheme";
import { WorkspaceHeader, useWorkspaceViewport } from "../Workspace";
import type { Vec } from "../types";
import { BUDGETS, INTERACTIVE_SAMPLES, type View } from "../escape/model";
import { pendingColor, rgbCss } from "../escape/palette";
import {
  Pool,
  Progressive,
  precisionFloor,
  type Change,
  type Job,
  type PaneState,
} from "../escape/render";
import {
  escapeBudget,
  escapePage,
  rememberEscapeBudget,
  type EscapeCamera,
} from "../escape/study";
import type { NewtonEntry } from "./Context";
import { newtonMovie, newtonStill } from "./export";
import {
  CONVERGED,
  CRITICAL,
  CYCLE,
  MAX_COORDINATE,
  MAX_ROOTS,
  MIN_ROOTS,
  PENDING,
  PRECISION,
  UNDECIDED,
  type NewtonOrbit,
  type NewtonRoot,
} from "./model";
import {
  newtonSwatches,
  paintNewton,
  paintNewtonStep,
  rootColor,
  type NewtonPalette,
} from "./palette";
import {
  defaultNewton,
  exampleOf,
  freeId,
  moves,
  newtonHome,
  newtonLimits,
  newtonPresets,
  presetNewton,
  rootsAt,
  snap,
  withinRoot,
  type NewtonStudy,
  type StudyRoot,
} from "./study";
import { saveFile } from "../escape/export";
import "../garden/garden.css";
import "../escape/escape.css";
import "./newton.css";

type Camera = { center: Vec; span: number };
// A drawn view, with the stride it was painted at: 1 when every sample
// is its own, else the finest complete level, interpolated between.
type Layer = {
  canvas: HTMLCanvasElement;
  view: View;
  key: string;
  stride: number;
};
type Live = Layer & {
  image: ImageData;
  gen: number;
  shown: boolean;
  dirty: boolean;
  // The stride the view stops at, and its status when last painted.
  finest?: number;
  status: string;
  // It is drawn once at least this fine: the stride of the finest view of
  // the same roots and pixels already drawn beneath it.
  need: number;
};
type Size = { css: { w: number; h: number }; width: number; height: number };
// A root handle being dragged: the root, which end, and the pointer.
type Drag = { id: number; end: "at" | "to"; pointer: number };

const camera = (c: EscapeCamera): Camera => ({
  center: { x: c.x, y: c.y },
  span: c.span,
});
const flat = (c: Camera): EscapeCamera => ({
  x: c.center.x,
  y: c.center.y,
  span: c.span,
});

// Holds a camera within the admitted centers and spans, and above the
// precision floor for its pixel count.
function admit(cam: Camera, size: Size | undefined): Camera {
  const L = newtonLimits;
  const center = {
    x: Math.max(-L.center, Math.min(L.center, cam.center.x)),
    y: Math.max(-L.center, Math.min(L.center, cam.center.y)),
  };
  let span = Math.min(L.span, cam.span);
  if (size) {
    const floor = precisionFloor(center, span, size.width, size.height);
    span = Math.max(span, floor * size.width * (1 + 1e-9));
  }
  return { center, span };
}
const atFloor = (cam: Camera, size: Size | undefined) =>
  !!size &&
  cam.span / size.width <=
    precisionFloor(cam.center, cam.span, size.width, size.height) * 1.001;

const complex = (z: Vec) =>
  `${readout(z.x)} ${z.y < 0 ? "−" : "+"} ${readout(Math.abs(z.y))}i`;
const subscript = (n: number) =>
  String(n).replace(/\d/g, (d) => "₀₁₂₃₄₅₆₇₈₉"[Number(d)]);

// The roots that coincide, as engine/newton groups them: exactly equal
// positions, each group's IDs in order, the lowest carrying the basin.
function coincident(roots: NewtonRoot[]): number[][] {
  const groups = new Map<string, number[]>();
  for (const r of roots) {
    const key = `${r.at.x},${r.at.y}`;
    groups.set(key, [...(groups.get(key) ?? []), r.id]);
  }
  return [...groups.values()]
    .filter((ids) => ids.length > 1)
    .map((ids) => ids.sort((a, b) => a - b))
    .sort((a, b) => a[0] - b[0]);
}

export const newtonHelp = {
  root: tiered(
    "A coordinate of this root, within ±4.",
    "Drag the root on the plane, or type a constant expression such as -1/2 or sqrt(3)/2. Roots at the same point make one repeated root, colored as the lowest-numbered.",
  ),
  end: tiered(
    "Where the motion takes this root, within ±4.",
    "The root moves along the straight segment from where it stands to here. Drag its ring on the plane, or type a value.",
  ),
  iterations: tiered(
    "The most Newton steps each start takes before it is called undecided.",
    "Most starts settle within a few dozen steps; more decide starts nearer the basins' boundaries.",
  ),
  palette: "How basins are shaded; the classes stay the same.",
  budget: tiered(
    "The most steps one view takes in all; this device remembers it.",
    "A view the budget stops is drawn at its finest complete level, with the pixels between interpolated. Links leave the budget out. 1,000 M is the default; smaller budgets suit older phones.",
  ),
  duration: "How long the motion takes, from 1 to 60 seconds.",
  orbit: tiered(
    "Draw the Newton steps of the start you tapped.",
    "The ring is the start; each step is joined to the next. A dashed circle is the disk that proved where the orbit goes: a root's, inside which Newton's method draws every point to it, or a cycle's trap.",
  ),
  progress: tiered(
    "How far along their segments the roots have moved.",
    "The plane shows the basins of the roots at this point; a paused or sought frame refines completely.",
  ),
};

export function NewtonPreview({
  entry,
  onReturn,
}: {
  entry: NewtonEntry;
  onReturn: (via: "keyboard" | "pointer") => void;
}) {
  const theme = useTheme();
  const dialog = useRef<HTMLDialogElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const quiet = useQuietFocus(dialog);
  const [study, setStudy] = useState<NewtonStudy>(() =>
    structuredClone(entry.study.newton ?? defaultNewton),
  );
  const studyNow = useRef(study);
  studyNow.current = study;
  const [budget, setBudgetState] = useState(escapeBudget);
  const setBudget = (b: number) => {
    rememberEscapeBudget(b);
    setBudgetState(b);
  };
  const { iterations, palette } = study;
  const cam = useMemo(() => camera(study.camera), [study.camera]);
  const [size, setSize] = useState<Size>();
  const [orbit, setOrbit] = useState<NewtonOrbit | null>(null);
  const [orbitError, setOrbitError] = useState("");
  const [, setTick] = useState(0);
  const refresh = () => setTick((t) => t + 1);

  // The motion: where it stands from 0 to 1 while it plays, is paused or
  // has been sought; absent, the roots where they stand.
  const [film, setFilm] = useState<{ progress: number }>();
  const [playing, setPlaying] = useState(false);
  const [finished, setFinished] = useState(false);
  const [exporting, setExporting] = useState<"" | "still" | "movie">("");
  const [exportProgress, setExportProgress] = useState(0);
  const [exportError, setExportError] = useState("");
  const exportAbort = useRef<AbortController | null>(null);
  const exportGeneration = useRef(0);
  const stopClock = useRef<() => void>(() => {});
  const [drag, setDrag] = useState<Drag | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const scrubRest = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Remove root takes its own button away: focus goes to Add root, without
  // a ring after a tap (useQuietFocus).
  const addRoot = useRef<HTMLButtonElement>(null);
  const focusAdd = useRef(false);
  const moving = useRef(false);
  moving.current = film !== undefined || drag !== null || scrubbing;
  const shown = useMemo(
    () => rootsAt(study, film?.progress ?? 0),
    [study.roots, film?.progress],
  );

  // A pool of workers, one fewer than the cores (at most six), shared by the
  // plane and every export; and one for orbits and the scalar fields.
  const pool = useRef<Pool | null>(null);
  const orbitClient = useRef<EngineClient | null>(null);
  const renderer = useRef<Progressive | null>(null);
  const contextRenderer = useRef<Progressive | null>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const figure = useRef<HTMLDivElement | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const playback = useRef<HTMLDivElement>(null);
  // The plane draws layers under its camera: a wide, coarse context image,
  // the last few finished views, then the view refining, once its
  // coarsest level is complete. Only layers of the same roots and cap are
  // drawn, so old basins never show under new roots, except while the
  // roots move (playback or a drag), when the last frame shown stays until
  // the next.
  const live = useRef<Live | null>(null);
  const previous = useRef<Layer | null>(null);
  const cache = useRef<Layer[]>([]);
  const context = useRef<Layer | null>(null);
  const camNow = useRef(cam);
  camNow.current = cam;
  const sizeNow = useRef(size);
  sizeNow.current = size;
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
  const updateRef = useRef<(state: PaneState, change: Change) => void>(
    () => {},
  );
  const contextRef = useRef<(state: PaneState) => void>(() => {});
  const applied = useMemo(() => [] as number[], []);
  const shownFrames = useMemo(
    () =>
      [] as { gen: number; finest?: number; status: string; stride: number }[],
    [],
  );

  useEffect(() => {
    const n = Math.max(
      1,
      Math.min(6, (navigator.hardwareConcurrency || 2) - 1),
    );
    const workers = new Pool(
      Array.from({ length: n }, () => new EngineClient()),
    );
    pool.current = workers;
    const orbits = new EngineClient();
    orbitClient.current = orbits;
    renderer.current = new Progressive(workers, (state, change) =>
      updateRef.current(state, change),
    );
    contextRenderer.current = new Progressive(workers, (state, change) => {
      if (change.kind === "end") contextRef.current(state);
    });
    // For the browser tests: the retained fields and view, read only, the
    // generations applied in order, and the orbit evaluator.
    (window as any).__newton = {
      state: () => renderer.current?.state,
      applied,
      drawn: shownFrames,
      workers: n,
      orbit: (q: import("./model").NewtonOrbitRequest) => orbits.newtonOrbit(q),
    };
    return () => {
      stopClock.current();
      exportAbort.current?.abort();
      renderer.current?.dispose();
      contextRenderer.current?.dispose();
      workers.dispose();
      orbits.dispose();
      delete (window as any).__newton;
    };
  }, []);
  useWorkspaceViewport(dialog);
  useLayoutEffect(() => {
    if (!focusAdd.current) return;
    focusAdd.current = false;
    quiet.quiet();
    addRoot.current?.focus();
  }, [study.roots.length]);
  useLayoutEffect(() => {
    dialog.current!.showModal();
    // Opened by a tap or click, the way back takes focus without a ring.
    if (entry.via === "pointer") quiet.onPointerDown();
    quiet.quiet();
    back.current!.focus();
  }, []);

  // The sample grid follows the drawn size, at the device's pixel ratio,
  // within the interactive ceiling.
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      const el = figure.current;
      if (!el) return;
      const w = el.clientWidth,
        h = el.clientHeight;
      if (!w || !h) return;
      const ratio = Math.min(
        window.devicePixelRatio || 1,
        Math.sqrt(INTERACTIVE_SAMPLES / (w * h)),
      );
      const next = {
        css: { w, h },
        width: Math.max(1, Math.floor(w * ratio)),
        height: Math.max(1, Math.floor(h * ratio)),
      };
      setSize((s) =>
        s?.width === next.width &&
        s?.height === next.height &&
        s.css.w === w &&
        s.css.h === h
          ? s
          : next,
      );
    });
    if (figure.current) observer.observe(figure.current);
    return () => observer.disconnect();
  }, []);
  // A camera from a link or an example is held above the precision floor.
  useEffect(() => {
    setStudy((s) => {
      const c = flat(admit(camera(s.camera), size));
      return c.x === s.camera.x &&
        c.y === s.camera.y &&
        c.span === s.camera.span
        ? s
        : { ...s, camera: c };
    });
  }, [size, study.camera]);

  // The roots and cap a layer was drawn for.
  const keyOf = (job: Job) => JSON.stringify([job.roots, job.iterations]);
  const keyNow = useRef<() => string>(() => "");
  keyNow.current = () => JSON.stringify([shown, iterations]);

  // Draws the layers under the current camera, once a frame.
  const frame = useRef(0);
  const tick = useRef(0);
  const compose = () => {
    if (!frame.current)
      frame.current = requestAnimationFrame(() => {
        frame.current = 0;
        const c = canvas.current;
        const sz = sizeNow.current;
        if (!c || !sz) return;
        const W = sz.width,
          H = sz.height;
        if (c.width !== W || c.height !== H) {
          c.width = W;
          c.height = H;
        }
        const ctx = c.getContext("2d")!;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.fillStyle = rgbCss(pendingColor(theme.dark));
        ctx.fillRect(0, 0, W, H);
        const view = camNow.current;
        const key = keyNow.current();
        const l = live.current;
        if (l?.dirty && l.shown) {
          l.canvas.getContext("2d")!.putImageData(l.image, 0, 0);
          l.dirty = false;
        }
        const keyed = (x: Layer | null | undefined): x is Layer =>
          !!x && x.key === key;
        const layers = [context.current, ...cache.current].filter(keyed);
        if (moving.current && previous.current) layers.push(previous.current);
        if (l?.shown && (moving.current || l.key === key)) {
          layers.push(l);
          // For the browser tests: each view drawn on top, as painted.
          shownFrames.push({
            gen: l.gen,
            finest: l.finest,
            status: l.status,
            stride: l.stride,
          });
        }
        const scale = W / view.span;
        const left = view.center.x - view.span / 2,
          top = view.center.y + (view.span * H) / W / 2;
        for (const layer of layers) {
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

  // A playback or drag frame waits for its view's level at the stride.
  const frameWait = useRef<{
    generation: number;
    stride: number;
    resolve: () => void;
  } | null>(null);
  updateRef.current = (state, change) => {
    applied.push(state.generation);
    const { view } = state.job;
    let l = live.current;
    if (!l || l.gen !== state.generation) {
      if (l?.shown) {
        // Its pixels reach its canvas at the next draw; one set aside
        // before that draw would be drawn empty, a frame of blank plane.
        if (l.dirty) {
          l.canvas.getContext("2d")!.putImageData(l.image, 0, 0);
          l.dirty = false;
        }
        const layer = {
          canvas: l.canvas,
          view: l.view,
          key: l.key,
          stride: l.stride,
        };
        cache.current.push(layer);
        if (cache.current.length > 4) cache.current.shift();
        previous.current = layer;
      }
      const c = document.createElement("canvas");
      c.width = view.width;
      c.height = view.height;
      const key = keyOf(state.job);
      const same = JSON.stringify(view);
      const beneath = [previous.current, ...cache.current].filter(
        (x): x is Layer =>
          !!x && x.key === key && JSON.stringify(x.view) === same,
      );
      l = {
        canvas: c,
        view,
        key,
        stride: 8,
        need: Math.min(Infinity, ...beneath.map((x) => x.stride)),
        image: new ImageData(view.width, view.height),
        gen: state.generation,
        shown: false,
        dirty: false,
        finest: state.job.finest,
        status: state.status,
      };
      live.current = l;
    }
    // A frame of moving roots (playback, a scrub or a drag) is painted once,
    // when it reaches its stride, and only then replaces the frame shown:
    // the picture keeps one steady resolution rather than sharpening
    // through each frame's coarser levels.
    const moved = state.job.finest !== undefined;
    if (moved && state.status === "refining") return;
    if (change.kind === "step")
      paintNewtonStep(
        l.image,
        state.fields,
        change.index,
        change.level,
        view.width,
        view.height,
        palette,
        theme.dark,
      );
    else
      paintNewton(
        l.image,
        state.fields,
        view.width,
        view.height,
        palette,
        theme.dark,
        state.status === "final" ? 1 : state.complete || 8,
      );
    l.stride =
      state.status === "final" ? 1 : state.complete || (moved ? l.stride : 8);
    // The newest view shows once its coarsest level is complete, or a
    // moving frame once it is done; but never coarser than the view of the
    // same roots and pixels already drawn beneath it.
    if (
      state.status !== "refining" ||
      (!moved && state.complete > 0 && state.complete <= l.need)
    )
      l.shown = true;
    l.dirty = true;
    l.status = state.status;
    compose();
    const wait = frameWait.current;
    if (
      wait?.generation === state.generation &&
      change.kind !== "step" &&
      ((state.complete > 0 && state.complete <= wait.stride) ||
        state.status !== "refining")
    ) {
      frameWait.current = null;
      wait.resolve();
    }
  };

  contextRef.current = (state) => {
    const { view } = state.job;
    const c = document.createElement("canvas");
    c.width = view.width;
    c.height = view.height;
    const image = new ImageData(view.width, view.height);
    paintNewton(
      image,
      state.fields,
      view.width,
      view.height,
      palette,
      theme.dark,
      state.status === "final" ? 1 : state.complete || 8,
    );
    c.getContext("2d")!.putImageData(image, 0, 0);
    context.current = {
      canvas: c,
      view,
      key: keyOf(state.job),
      stride: state.status === "final" ? 1 : state.complete || 8,
    };
    compose();
  };

  // Repaint from the retained fields when the palette or theme changes:
  // the fields themselves are untouched. Finished images of other views
  // hold the old colors and are dropped.
  useEffect(() => {
    cache.current = [];
    previous.current = null;
    const state = renderer.current?.state;
    if (state) updateRef.current(state, { kind: "end" });
    const wide = contextRenderer.current?.state;
    if (wide && wide.status !== "refining") contextRef.current(wide);
  }, [palette, theme.dark]);

  // Every camera move redraws the layers under it.
  useEffect(() => {
    compose();
  }, [cam, size, shown, iterations, film === undefined, drag === null]);

  // The plane evaluates its current view shortly after it settles; a newer
  // view supersedes the one refining.
  const jobOf = (roots: NewtonRoot[]): Job | undefined => {
    const sz = sizeNow.current;
    if (!sz) return;
    const view = camNow.current;
    return {
      plane: "dynamical",
      view: {
        center: view.center,
        span: view.span,
        width: sz.width,
        height: sz.height,
      },
      c: { x: 0, y: 0 },
      iterations: studyNow.current.iterations,
      budget,
      roots,
    };
  };
  const validRoots = study.roots.every((r) => withinRoot(r.at));
  const validEnds = study.roots.every((r) => withinRoot(r.to));
  const validShown = shown.every((r) => withinRoot(r.at));
  const planeKey = JSON.stringify(
    validShown ? [cam, size, shown, iterations, budget] : null,
  );
  // A drag's frames: each at the stride that keeps pace, as playback's.
  const stride = useRef(2);
  const pace = useRef({ slow: 0, quick: 0 });
  const paced = (began: number) => {
    const took = performance.now() - began;
    const q = pace.current;
    q.slow = took > 70 ? q.slow + 1 : 0;
    q.quick = took < 20 ? q.quick + 1 : 0;
    if (q.slow >= 2 && stride.current < 8) {
      stride.current *= 2;
      q.slow = 0;
    } else if (q.quick >= 8 && stride.current > 1) {
      stride.current /= 2;
      q.quick = 0;
    }
  };
  const dragFrame = useRef<{ busy: boolean; again: boolean; gen?: number }>({
    busy: false,
    again: false,
  });
  // The newest frame of moving roots, at the stride, one at a time: a drag
  // at the roots where they stand, a scrub at the progress sought.
  const scrubAt = useRef<number | null>(null);
  const runDragFrame = () => {
    const r = renderer.current;
    const at = jobOf(rootsAt(studyNow.current, scrubAt.current ?? 0));
    if (!r || !at || !at.roots!.every((x) => withinRoot(x.at))) return;
    const d = dragFrame.current;
    // A frame still awaited: the newest position follows it. One whose wait
    // was dropped (a pause, an edit) no longer holds the next back.
    if (d.busy && frameWait.current?.generation === d.gen) {
      d.again = true;
      return;
    }
    d.busy = true;
    d.again = false;
    const began = performance.now();
    r.start({ ...at, finest: stride.current });
    d.gen = r.state!.generation;
    frameWait.current = {
      generation: r.state!.generation,
      stride: stride.current,
      resolve: () => {
        paced(began);
        d.busy = false;
        if (d.again) {
          d.again = false;
          runDragFrame();
        }
      },
    };
  };
  useEffect(() => {
    // While the motion plays, a root is dragged or the slider is scrubbed,
    // their frames drive the plane.
    if (playing || drag || scrubbing || !validShown) return;
    const job = jobOf(shown);
    if (!job) return;
    const r = renderer.current;
    // The frame playback paused on goes on refining.
    if (
      r?.state &&
      r.state.status !== "refused" &&
      JSON.stringify(r.state.job) === JSON.stringify(job)
    )
      return;
    const t = setTimeout(() => r?.start(job), 60);
    return () => clearTimeout(t);
  }, [planeKey, playing, drag === null, scrubbing]);

  // The wide context under the views: four times the roots' home framing,
  // coarse, at the same cap.
  const contextKey = JSON.stringify([shown, iterations]);
  useEffect(() => {
    if (!validShown || playing || drag || scrubbing) return;
    const home = newtonHome(study.roots);
    contextRenderer.current?.start({
      plane: "dynamical",
      view: {
        center: { x: home.x, y: home.y },
        span: Math.min(newtonLimits.span, home.span * 4),
        width: 256,
        height: 195,
      },
      c: { x: 0, y: 0 },
      iterations,
      budget: 100e6,
      roots: shown,
    });
  }, [contextKey, validShown, playing, drag === null, scrubbing]);

  // The selected orbit follows the roots shown, its start and the cap; an
  // older answer never replaces a newer one. While the roots move, no
  // orbit is followed.
  const orbitGeneration = useRef(0);
  useEffect(() => {
    const g = ++orbitGeneration.current;
    if (playing || drag || !validShown || !orbitClient.current) {
      setOrbit(null);
      return;
    }
    orbitClient.current
      .newtonOrbit({ roots: shown, start: study.start, iterations })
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
    JSON.stringify(shown),
    study.start.x,
    study.start.y,
    iterations,
    validShown,
    playing,
    drag === null,
  ]);

  // ——— The motion ———
  // Playback asks for each frame at the coarsest stride that keeps pace,
  // stepping coarser after two slow frames and finer after eight quick
  // ones, so the resolution holds steady. Nothing refines between frames.
  const frameShares = useRef<number[] | null>(null);
  const pause = () => {
    stopClock.current();
    stopClock.current = () => {};
    frameWait.current = null;
    setPlaying(false);
  };
  // Stop and any edit to the roots or the motion end it and return to the
  // start.
  const endFilm = () => {
    pause();
    setFilm(undefined);
    setFinished(false);
  };
  const durationValid =
    Number.isFinite(study.duration) &&
    study.duration >= newtonLimits.duration[0] &&
    study.duration <= newtonLimits.duration[1];
  const scalarError = Object.values(scalars).find((s) => s.error);
  const scalarPending = Object.values(scalars).some((s) => s.pending);
  const ready = validRoots && validEnds && !scalarError && !scalarPending;
  const canMove = moves(study);
  const canPlay = ready && durationValid && canMove && !exporting;
  const start = () => {
    if (!canPlay) return;
    const from =
      finished || (film?.progress ?? 0) >= 1 ? 0 : (film?.progress ?? 0);
    setFilm({ progress: from });
    setFinished(false);
    setPlaying(true);
    revealDrawing(stage.current, playback.current);
    stopClock.current = play<number>({
      from,
      duration: study.duration * 1000,
      lanes: [
        (p) =>
          new Promise<number>((resolve) => {
            const r = renderer.current;
            const at = jobOf(rootsAt(studyNow.current, p));
            if (!r || !at) return resolve(p);
            const began = performance.now();
            r.start({ ...at, finest: stride.current });
            frameWait.current = {
              generation: r.state!.generation,
              stride: stride.current,
              resolve: () => {
                paced(began);
                const state = r.state;
                if (state) {
                  const c = counts(state);
                  const computed = state.total - c.classes[PENDING];
                  frameShares.current = c.classes.map((n) =>
                    computed ? n / computed : 0,
                  );
                  frameRoots.current = new Map(
                    [...c.roots].map(([id, n]) => [
                      id,
                      computed ? n / computed : 0,
                    ]),
                  );
                }
                resolve(p);
              },
            };
          }),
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
  const frameRoots = useRef<Map<number, number>>(new Map());
  // A seek draws its frame at once, at the stride, as a drag does; once the
  // slider rests for a moment, the frame refines completely.
  const seek = (progress: number) => {
    if (!ready || exporting) return;
    // Only playback is stopped: a scrub's own frame in flight carries on,
    // and the next starts when it is done.
    if (playing) pause();
    setFinished(false);
    setFilm({ progress });
    scrubAt.current = progress;
    setScrubbing(true);
    runDragFrame();
    clearTimeout(scrubRest.current);
    scrubRest.current = setTimeout(() => {
      scrubAt.current = null;
      dragFrame.current = { busy: false, again: false };
      frameWait.current = null;
      setScrubbing(false);
    }, 200);
  };
  // Changes to the roots, their ends, the start or the cap end a motion
  // first.
  const edit = (change: (s: NewtonStudy) => NewtonStudy) => {
    endFilm();
    setStudy(change);
  };
  const setRoot = (id: number, end: "at" | "to", axis: "x" | "y", v: number) =>
    edit((s) => ({
      ...s,
      roots: s.roots.map((r) =>
        r.id === id
          ? end === "at" && r.at.x === r.to.x && r.at.y === r.to.y
            ? // A root that stands still keeps standing still.
              { ...r, at: { ...r.at, [axis]: v }, to: { ...r.to, [axis]: v } }
            : { ...r, [end]: { ...r[end], [axis]: v } }
          : r,
      ),
    }));

  // ——— Gestures ———
  // Drag a root or its ring to move it; elsewhere, drag pans, a pinch or
  // the wheel zooms about the pointer, and a tap follows that start.
  const gestures = useRef(createGesture());
  const tap = useRef<
    { id: number; x: number; y: number; moved: boolean } | undefined
  >(undefined);
  const toPlane = (clientX: number, clientY: number): Vec => {
    const el = figure.current!;
    const r = el.getBoundingClientRect();
    const view = camNow.current;
    const hSpan = (view.span * r.height) / r.width;
    return {
      x: view.center.x + ((clientX - r.left) / r.width - 0.5) * view.span,
      y: view.center.y - ((clientY - r.top) / r.height - 0.5) * hSpan,
    };
  };
  const toScreen = (p: Vec) => {
    const sz = sizeNow.current!;
    const view = camNow.current;
    const scale = sz.css.w / view.span;
    return {
      x: (p.x - view.center.x) * scale + sz.css.w / 2,
      y: -(p.y - view.center.y) * scale + sz.css.h / 2,
    };
  };
  // The handle under a pointer: a root where it stands first, then a
  // moving root's ring, nearest within reach of a finger.
  const handleAt = (
    clientX: number,
    clientY: number,
    touch: boolean,
  ): Omit<Drag, "pointer"> | null => {
    if (!sizeNow.current || !figure.current) return null;
    const r = figure.current.getBoundingClientRect();
    const x = clientX - r.left,
      y = clientY - r.top;
    const reach = touch ? 24 : 14;
    let best: Omit<Drag, "pointer"> | null = null;
    let near = reach;
    const roots = studyNow.current.roots;
    for (const end of ["at", "to"] as const)
      for (const root of roots) {
        if (end === "to" && root.to.x === root.at.x && root.to.y === root.at.y)
          continue;
        const s = toScreen(root[end]);
        const d = Math.hypot(s.x - x, s.y - y);
        if (d < near || (end === "at" && best?.end === "to" && d < reach)) {
          near = d;
          best = { id: root.id, end };
        }
      }
    return best;
  };
  const moveCamera = (f: (c: Camera) => Camera) =>
    setStudy((s) => ({
      ...s,
      camera: flat(admit(f(camera(s.camera)), sizeNow.current)),
    }));
  const zoomAt = (k: number, at?: Vec) =>
    moveCamera((c) => {
      const p = at ?? c.center;
      const span = c.span / k;
      const ratio = span / c.span;
      return {
        span,
        center: {
          x: p.x - (p.x - c.center.x) * ratio,
          y: p.y - (p.y - c.center.y) * ratio,
        },
      };
    });
  const select = (p: Vec) => {
    if (exporting) return;
    pause();
    setStudy((s) => ({ ...s, start: p }));
  };
  const dragTo = (d: Drag, clientX: number, clientY: number) => {
    const p = toPlane(clientX, clientY);
    const sz = sizeNow.current!;
    const spacing = camNow.current.span / sz.css.w;
    const clamp = (v: number) =>
      Math.max(-MAX_COORDINATE, Math.min(MAX_COORDINATE, snap(v, spacing)));
    const at = { x: clamp(p.x), y: clamp(p.y) };
    scalarGeneration.current++;
    setStudy((s) => ({
      ...s,
      roots: s.roots.map((r) =>
        r.id !== d.id
          ? r
          : d.end === "to"
            ? { ...r, to: at }
            : r.at.x === r.to.x && r.at.y === r.to.y
              ? { ...r, at, to: at }
              : { ...r, at },
      ),
    }));
    studyNow.current = {
      ...studyNow.current,
      roots: studyNow.current.roots.map((r) =>
        r.id !== d.id
          ? r
          : d.end === "to"
            ? { ...r, to: at }
            : r.at.x === r.to.x && r.at.y === r.to.y
              ? { ...r, at, to: at }
              : { ...r, at },
      ),
    };
    if (d.end === "at") runDragFrame();
  };
  useEffect(() => {
    const el = figure.current;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomAt(
        Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)),
        toPlane(e.clientX, e.clientY),
      );
    };
    el?.addEventListener("wheel", wheel, { passive: false });
    return () => el?.removeEventListener("wheel", wheel);
  });
  const endDrag = () => {
    dragFrame.current = { busy: false, again: false };
    frameWait.current = null;
    setDrag(null);
  };
  const pointer = {
    onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
      if (e.isPrimary) gestures.current = createGesture();
      const handle =
        e.isPrimary && !exporting
          ? handleAt(e.clientX, e.clientY, e.pointerType !== "mouse")
          : null;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // A pointer already gone cannot be captured; its up still comes.
      }
      if (handle) {
        endFilm();
        setDrag({ ...handle, pointer: e.pointerId });
        tap.current = undefined;
        return;
      }
      gestures.current.down(e);
      tap.current =
        gestures.current.count === 1
          ? { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false }
          : undefined;
    },
    onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
      if (drag) {
        if (e.pointerId === drag.pointer) dragTo(drag, e.clientX, e.clientY);
        return;
      }
      const motion = gestures.current.move(e);
      if (!motion) return;
      const r = e.currentTarget.getBoundingClientRect();
      if (
        tap.current &&
        Math.hypot(e.clientX - tap.current.x, e.clientY - tap.current.y) > 4
      )
        tap.current.moved = true;
      if (motion.kind === "drag") {
        if (tap.current && !tap.current.moved) return;
        moveCamera((c) => ({
          span: c.span,
          center: {
            x: c.center.x - (motion.dx / r.width) * c.span,
            y: c.center.y + (motion.dy / r.width) * c.span,
          },
        }));
      } else {
        tap.current = undefined;
        const at = toPlane(motion.mid.x, motion.mid.y);
        moveCamera((c) => {
          const span = c.span / motion.scale;
          const ratio = span / c.span;
          return {
            span,
            center: {
              x:
                at.x -
                (at.x - c.center.x) * ratio -
                (motion.dx / r.width) * span,
              y:
                at.y -
                (at.y - c.center.y) * ratio +
                (motion.dy / r.width) * span,
            },
          };
        });
      }
    },
    onPointerUp: (e: PointerEvent<HTMLDivElement>) => {
      if (drag) {
        if (e.pointerId === drag.pointer) endDrag();
        return;
      }
      gestures.current.up(e);
      const t = tap.current;
      if (t && t.id === e.pointerId && !t.moved)
        select(toPlane(e.clientX, e.clientY));
      tap.current = undefined;
    },
    onPointerCancel: (e: PointerEvent<HTMLDivElement>) => {
      if (drag?.pointer === e.pointerId) endDrag();
      gestures.current.up(e);
      tap.current = undefined;
    },
    // Safari can release a captured touch with this alone.
    onLostPointerCapture: (e: PointerEvent<HTMLDivElement>) => {
      if (drag?.pointer === e.pointerId) endDrag();
      gestures.current.up(e);
    },
    onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
      const step = cam.span * 0.1;
      const pan = (dx: number, dy: number) =>
        moveCamera((c) => ({
          span: c.span,
          center: { x: c.center.x + dx, y: c.center.y + dy },
        }));
      if (e.key === "ArrowLeft") pan(-step, 0);
      else if (e.key === "ArrowRight") pan(step, 0);
      else if (e.key === "ArrowUp") pan(0, step);
      else if (e.key === "ArrowDown") pan(0, -step);
      else if (e.key === "+" || e.key === "=") zoomAt(1.25);
      else if (e.key === "-" || e.key === "_") zoomAt(0.8);
      else if (e.key === "Home") fit();
      else if (e.key === "Enter" || e.key === " ") select(cam.center);
      else return;
      e.preventDefault();
    },
  };
  const fit = () => setStudy((s) => ({ ...s, camera: newtonHome(s.roots) }));

  // ——— Exports ———
  const record = (view: View, roots: NewtonRoot[]) => ({
    study: "newton",
    version: renderer.current?.state?.version || "newton/1",
    view,
    roots,
    iterations,
    palette,
    theme: theme.dark ? "dark" : "light",
  });
  // A still freezes the view, roots and colors when it starts; a change to
  // any of them, Cancel or Return discards it. A movie freezes them too,
  // but only Cancel or Return discards it.
  const drawn = JSON.stringify([
    cam,
    shown,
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
  async function still(_format: string, chosen: Still) {
    if (!pool.current || exporting) return;
    const sz = stillSize(chosen, escapePage);
    const view = {
      center: cam.center,
      span: cam.span,
      width: sz.width,
      height: sz.height,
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
      const { blob } = await newtonStill({
        pool: pool.current,
        drawn: { view, roots: shown, iterations, palette, dark: theme.dark },
        metadata: record(view, shown),
        signal: controller.signal,
        progress: setExportProgress,
      });
      if (id === exportGeneration.current) saveFile(blob, "newton-basins.png");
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
  const exportSection = useDisclosure("newton-export");
  const exportState = useMotionExport(undefined, {
    top: 1.5,
    initial: 1,
    help: tiered(
      "More pixels keep finer detail, with larger files and slower export.",
      "Each frame is computed at its own resolution, at most 1500 × 1140.",
    ),
  });
  const frameCount = Math.ceil(study.duration * exportState.fps);
  async function movie() {
    if (!pool.current || !canPlay) return;
    const encoding = {
      width: Math.round(escapePage.width * exportState.scale),
      height: Math.round(escapePage.height * exportState.scale),
    };
    if (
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
    const motionStudy = studyNow.current;
    try {
      const blob = await newtonMovie({
        pool: pool.current,
        drawn: { iterations, palette, dark: theme.dark },
        camera: cam,
        at: (p) => rootsAt(motionStudy, p),
        budget,
        metadata: {
          ...record(
            { center: cam.center, span: cam.span, ...encoding },
            rootsAt(motionStudy, 0),
          ),
          motion: { to: rootsAt(motionStudy, 1) },
          budget,
        },
        duration: study.duration,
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
        saveFile(blob, `newton-motion.${exportState.chosen}`);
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
  // a root or end past ±4 under the field last changed.
  const lastEdited = useRef<{ at: string; to: string }>({ at: "", to: "" });
  const message = scalarError
    ? scalarError.error!
    : !validRoots
      ? `Enter a root within ±${MAX_COORDINATE}.`
      : !validEnds
        ? `Enter a motion end within ±${MAX_COORDINATE}.`
        : !durationValid
          ? `Enter a duration from ${newtonLimits.duration[0]} to ${newtonLimits.duration[1]} seconds.`
          : "";
  const title = scalarError
    ? scalarError.name
    : !validRoots
      ? lastEdited.current.at
      : !validEnds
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

  const state = renderer.current?.state ?? null;
  const sw = newtonSwatches(theme.dark);
  const tally = state ? counts(state) : null;
  const merged = coincident(shown);

  // Plane point → the pane's CSS pixels, for the overlay.
  const overlay = () => {
    if (!size) return null;
    const { w, h } = size.css;
    const scale = w / cam.span;
    const sx = (p: Vec) => (p.x - cam.center.x) * scale + w / 2;
    const sy = (p: Vec) => -(p.y - cam.center.y) * scale + h / 2;
    const marks: ReactElement[] = [];
    if (orbit && study.orbit && !playing && !drag) {
      const pts = orbit.points.slice(0, 2048);
      const certified = orbit.disk ?? orbit.trap;
      if (certified && certified.radius !== null) {
        const r = certified.radius * scale;
        if (r > 1.5 && r < 4 * Math.max(w, h))
          marks.push(
            <circle
              key="disk"
              data-disk
              cx={sx(certified.center)}
              cy={sy(certified.center)}
              r={r}
              fill="none"
              stroke={sw.disk}
              strokeWidth={1.5}
              strokeDasharray="4 3"
            />,
          );
      }
      // Each step joined to the next, fading, up to the decision.
      const joined = Math.min(pts.length - 1, 64);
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
            strokeOpacity={0.85 * (1 - k / Math.max(joined, 8)) + 0.15}
          />,
        );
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
          strokeWidth={4}
          strokeLinecap="round"
          strokeOpacity={0.85}
        />,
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
    // Each moving root's segment and ring, then every root as a handle.
    for (const r of study.roots) {
      if (r.to.x === r.at.x && r.to.y === r.at.y) continue;
      if (!withinRoot(r.at) || !withinRoot(r.to)) continue;
      const color = rgbCss(rootColor(r.id, theme.dark));
      marks.push(
        <g key={`end${r.id}`} data-root-end={r.id}>
          <line
            x1={sx(r.at)}
            y1={sy(r.at)}
            x2={sx(r.to)}
            y2={sy(r.to)}
            stroke={sw.marker}
            strokeOpacity={0.6}
            strokeWidth={1.5}
            strokeDasharray="5 4"
          />
          <circle
            cx={sx(r.to)}
            cy={sy(r.to)}
            r={6}
            fill="none"
            stroke={color}
            strokeWidth={2.5}
          />
          <circle
            cx={sx(r.to)}
            cy={sy(r.to)}
            r={8}
            fill="none"
            stroke={sw.marker}
            strokeOpacity={0.6}
            strokeWidth={1}
          />
        </g>,
      );
    }
    // The lowest ID last, on top: coincident roots show the color their
    // basin takes.
    for (const r of [...shown].sort((a, b) => b.id - a.id)) {
      if (!withinRoot(r.at)) continue;
      const held = drag?.id === r.id;
      marks.push(
        // A ring of the theme's ink around a halo of its paper, so the
        // root's own color stands out from its own basin.
        <g key={`root${r.id}`} data-root={r.id}>
          <circle
            cx={sx(r.at)}
            cy={sy(r.at)}
            r={held ? 11 : 9}
            fill={sw.halo}
            stroke={sw.marker}
            strokeWidth={1.5}
          />
          <circle
            cx={sx(r.at)}
            cy={sy(r.at)}
            r={held ? 7 : 5.5}
            fill={rgbCss(rootColor(r.id, theme.dark))}
          />
        </g>,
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
  const following = playing || !!drag || scrubbing;
  const summary = (s: PaneState | null) =>
    following
      ? "Following the roots"
      : !s
        ? "Waiting"
        : s.status === "final"
          ? "Final"
          : s.status === "stopped"
            ? "Stopped by the budget"
            : s.status === "coarse"
              ? "Drawn coarser to keep pace"
              : s.status === "refused"
                ? "Refused"
                : "Refining";
  const detail = (s: PaneState | null) => {
    // While the roots move, one steady line: the frames change too fast
    // for their counts to be read, and their changing length would move
    // the controls beneath.
    if (following)
      return "Each frame is drawn at one steady stride, coarser only when it must keep pace; it refines once the roots stop.";
    if (!s) return "";
    const used = `${count(Math.round(s.attempts / 1e6))} M of ${count(s.job.budget / 1e6)} M steps`;
    const share = percent(s.computed / s.total);
    switch (s.status) {
      case "final":
        return `Every sample computed, with ${used}.`;
      case "stopped":
        return `${share} of samples computed with ${used}; shown at every ${ordinal(s.complete || 8)} sample, with the pixels between interpolated.`;
      case "refused":
        return s.error ?? "";
      default:
        return `${share} of samples computed so far, with ${used}.`;
    }
  };
  const live_ = playing && frameShares.current;
  const share = (k: number) =>
    live_
      ? k === PENDING
        ? "—"
        : percent(frameShares.current![k])
      : tally
        ? count(tally.classes[k])
        : "—";
  const rootShare = (id: number) =>
    live_
      ? percent(frameRoots.current.get(id) ?? 0)
      : tally
        ? count(tally.roots.get(id) ?? 0)
        : "—";
  const otherRows: [number, string, string][] = [
    [CYCLE, "A cycle, not a root", rgbCss(sw.cycle)],
    [CRITICAL, "Derivative failure", rgbCss(sw.critical)],
    [UNDECIDED, "Undecided at the cap", rgbCss(sw.undecided)],
    [PRECISION, "Unresolved by float64", rgbCss(sw.precision)],
    [PENDING, "Not computed", rgbCss(pendingColor(theme.dark))],
  ];
  const example = exampleOf(study);
  const progress = film?.progress ?? (finished ? 1 : 0);
  const duration = study.duration;
  const hidden = new Set(merged.flatMap((g) => g.slice(1)));

  const rootField = (r: StudyRoot, end: "at" | "to", axis: "x" | "y") => {
    const label = `${end === "to" ? "End " : ""}${axis === "x" ? "Re" : "Im"} r${subscript(r.id)}`;
    return (
      <Field
        label={label}
        topic={label}
        help={end === "to" ? newtonHelp.end : newtonHelp.root}
      >
        <ScalarInput
          name={label}
          value={r[end][axis]}
          disabled={!!exporting}
          onChange={(v) => {
            lastEdited.current[end] = label;
            setRoot(r.id, end, axis, v);
          }}
        />
      </Field>
    );
  };

  const playbackControls = (
    <div
      ref={playback}
      id="newton-playback"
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
          help={newtonHelp.progress}
          helpBeforeControl
        >
          <ProgressSlider
            progress={progress}
            disabled={!ready || !!exporting || playing || !canMove}
            onSeek={seek}
          />
        </Field>
        <p className="note garden-reveal-status escape-clock" aria-live="off">
          {exporting
            ? `Exporting the ${exporting === "still" ? "PNG" : exportState.text.short}… ${progressPercent(exportProgress)}`
            : !canMove
              ? "Give a root an end to move it."
              : durationValid
                ? `${elapsed(progress * duration, duration)}${film && !playing && !finished && film.progress < 1 ? " · Paused" : ""}`
                : "—"}
        </p>
      </div>
    </div>
  );

  return (
    <dialog
      ref={dialog}
      className="workspace garden escape newton"
      aria-labelledby="newton-title"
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
        eyebrow={<>Newton's method · z − p(z)/p′(z)</>}
        title="Newton basins"
        titleId="newton-title"
      >
        <ShareLink
          notebook="2d"
          // One mode per link: another overlay there would open instead.
          study={() => {
            const {
              loom: _l,
              garden: _g,
              lace: _a,
              shorten: _s,
              threeBody: _t,
              escape: _e,
              ...base
            } = entry.study;
            return { ...base, newton: studyNow.current };
          }}
          disabled={!ready || !durationValid}
        />
        <ExportImageMenu
          kind="newton"
          revision={drawn}
          disabled={!ready || playing || !!exporting}
          base={escapePage}
          transparency={false}
          pngItems={[{ format: "png", label: "PNG · basins" }]}
          onSave={still}
        />
      </WorkspaceHeader>
      <ScalarStatus.Provider value={scalarStatus}>
        <FieldErrorContext.Provider value={target}>
          <div className="workspace-body">
            <aside className="workspace-panel">
              <p className="garden-intro">
                Each point is a start for Newton's method on the polynomial with
                these roots, colored by the root it is carried to.
              </p>
              <p className="note garden-gestures">
                Drag a root to move it; tap elsewhere to follow a start. Drag to
                pan; scroll or pinch to zoom. Keys: arrows, + / −, Home, Enter.
              </p>
              <h3 className="garden-section threebody-first">Roots</h3>
              <Field label="Example">
                <select
                  value={example}
                  disabled={!!exporting}
                  onChange={(e) => {
                    const i = Number(e.target.value);
                    if (!newtonPresets[i]) return;
                    scalarGeneration.current++;
                    edit(() => presetNewton(i));
                  }}
                >
                  <option value={-1} disabled>
                    Chosen by hand
                  </option>
                  {newtonPresets.map((x, k) => (
                    <option key={x.title} value={k}>
                      {x.title}
                    </option>
                  ))}
                </select>
              </Field>
              {example >= 0 && (
                <p className="note escape-explanation">
                  {newtonPresets[example].explanation}
                </p>
              )}
              {study.roots.map((r) => (
                <div key={r.id} className="newton-root" data-root-row={r.id}>
                  <div className="newton-root-heading">
                    <span
                      className="swatch"
                      style={{
                        background: rgbCss(rootColor(r.id, theme.dark)),
                      }}
                    />
                    <strong>Root {r.id}</strong>
                    <button
                      className="newton-remove"
                      disabled={!!exporting || study.roots.length <= MIN_ROOTS}
                      onClick={() => {
                        scalarGeneration.current++;
                        focusAdd.current = true;
                        edit((s) => ({
                          ...s,
                          roots: s.roots.filter((x) => x.id !== r.id),
                        }));
                      }}
                      aria-label={`Remove root ${r.id}`}
                    >
                      Remove
                    </button>
                  </div>
                  <div className="pair">
                    {rootField(r, "at", "x")}
                    {rootField(r, "at", "y")}
                  </div>
                </div>
              ))}
              <button
                ref={addRoot}
                className="newton-add"
                disabled={!!exporting || study.roots.length >= MAX_ROOTS}
                onClick={() => {
                  scalarGeneration.current++;
                  edit((s) => {
                    const id = freeId(s.roots);
                    // A new root stands still at the view's center, to a
                    // hundredth of its width.
                    const at = {
                      x: snap(s.camera.x, s.camera.span / 10),
                      y: snap(s.camera.y, s.camera.span / 10),
                    };
                    return { ...s, roots: [...s.roots, { id, at, to: at }] };
                  });
                }}
              >
                Add root
              </button>
              {merged.length > 0 && (
                <p className="note" data-coincident>
                  {merged
                    .map(
                      (g) =>
                        `Roots ${g.join(" and ")} coincide: one root of multiplicity ${g.length}, colored as root ${g[0]}.`,
                    )
                    .join(" ")}
                </p>
              )}
              <div className="pair">
                <Field label="Iterations" help={newtonHelp.iterations}>
                  <select
                    value={iterations}
                    disabled={!!exporting}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      edit((s) => ({ ...s, iterations: n }));
                    }}
                  >
                    {newtonLimits.iterations.map((n) => (
                      <option key={n} value={n}>
                        {count(n)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Palette" help={newtonHelp.palette}>
                  <select
                    value={palette}
                    disabled={!!exporting}
                    onChange={(e) =>
                      setStudy((s) => ({
                        ...s,
                        palette: e.target.value as NewtonPalette,
                      }))
                    }
                  >
                    <option value="bands">Bands</option>
                    <option value="shaded">Shaded</option>
                  </select>
                </Field>
              </div>
              <h3 className="garden-section">Orbit</h3>
              <CheckSetting
                label="Show the orbit"
                topic="Show the orbit"
                checked={study.orbit}
                onChange={(on) => setStudy((s) => ({ ...s, orbit: on }))}
                help={newtonHelp.orbit}
              />
              {playing || drag ? (
                <p className="note">Shown when the roots stop moving.</p>
              ) : orbit ? (
                <>
                  <dl
                    className="escape-facts"
                    data-orbit-class={orbit.sample.class}
                  >
                    <dt>Start z₀</dt>
                    <dd>{complex(study.start)}</dd>
                    <dt>Result</dt>
                    <dd>{orbitResult(orbit)}</dd>
                  </dl>
                  <OrbitSteps orbit={orbit} />
                </>
              ) : (
                <p className="note">{orbitError || "Following the orbit…"}</p>
              )}
              <h3 className="garden-section">Classes</h3>
              <table className="escape-classes">
                <thead>
                  <tr>
                    <th scope="col">Class</th>
                    <th scope="col">{live_ ? "Share" : "Samples"}</th>
                  </tr>
                </thead>
                <tbody>
                  {shown
                    .filter((r) => !hidden.has(r.id))
                    .map((r) => (
                      <tr key={`r${r.id}`} data-class={`root-${r.id}`}>
                        <th scope="row">
                          <span
                            className="swatch"
                            style={{
                              background: rgbCss(rootColor(r.id, theme.dark)),
                            }}
                          />
                          Root {r.id}
                        </th>
                        <td>{rootShare(r.id)}</td>
                      </tr>
                    ))}
                  {otherRows.map(([k, label, color]) => (
                    <tr key={k} data-class={NEWTON_ROW[k]}>
                      <th scope="row">
                        <span
                          className="swatch"
                          style={{ background: color }}
                        />
                        {label}
                      </th>
                      <td>{share(k)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {playing && (
                <p className="note">
                  While the motion plays, the classes give each frame's shares
                  of its computed samples.
                </p>
              )}
              <p className="note">
                A start counts for a root only once its orbit is inside a disk
                proven to draw every point to that root, and for a cycle only
                inside a disk proven to map into itself with no root. The rest
                are claimed neither way.
              </p>
              <h3 className="garden-section">Motion</h3>
              <fieldset disabled={!!exporting} className="garden-reveal">
                {study.roots.map((r) => (
                  <div key={r.id} className="newton-root" data-end-row={r.id}>
                    <div className="newton-root-heading">
                      <span
                        className="swatch"
                        style={{
                          background: rgbCss(rootColor(r.id, theme.dark)),
                        }}
                      />
                      <strong>Root {r.id}</strong>
                    </div>
                    <div className="pair">
                      {rootField(r, "to", "x")}
                      {rootField(r, "to", "y")}
                    </div>
                  </div>
                ))}
                <Field label="Duration" help={newtonHelp.duration}>
                  <input
                    type="number"
                    min={newtonLimits.duration[0]}
                    max={newtonLimits.duration[1]}
                    step="any"
                    value={Number.isNaN(duration) ? "" : duration}
                    onChange={(e) => {
                      const d = e.currentTarget.valueAsNumber;
                      edit((s) => ({ ...s, duration: d }));
                    }}
                  />
                </Field>
                <MotionExportSettings
                  state={exportState}
                  id="newton-export-settings"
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
              <Field label="Budget per view" help={newtonHelp.budget}>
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
              <div className="escape-quality" data-quality="newton">
                <p>
                  <strong>Basins</strong>{" "}
                  <span role="status">{summary(state)}</span>.{" "}
                  <span>{detail(state)}</span>
                </p>
                {size && (
                  <p className="note">
                    {count(size.width)} × {count(size.height)} samples, each{" "}
                    {readout(cam.span / size.width, 3)} across
                    {atFloor(cam, size) &&
                      ". Zoom stops here: finer samples would pass float64's precision"}
                    .
                  </p>
                )}
              </div>
              <p className="note">
                Evaluator {state?.version || "newton/1"}, float64.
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
              className="workspace-stage newton-stage"
              aria-label="Newton basins"
              ref={stage}
            >
              <div className="workspace-figure">
                <div
                  className="workspace-view newton-view"
                  data-pane="newton"
                  data-status={state?.status ?? "waiting"}
                  data-generation={state?.generation ?? 0}
                  data-computed={state?.computed ?? 0}
                  data-total={state?.total ?? 0}
                  data-attempts={state?.attempts ?? 0}
                  data-view={state ? JSON.stringify(state.job.view) : undefined}
                  data-roots={
                    state ? JSON.stringify(state.job.roots) : undefined
                  }
                  data-camera={JSON.stringify(cam)}
                  data-selected={JSON.stringify(study.start)}
                  data-dragging={drag ? drag.id : undefined}
                >
                  <div
                    ref={figure}
                    className="escape-figure"
                    id="newton-plane"
                    tabIndex={0}
                    role="img"
                    aria-label="Newton basins: drag a root to move it, tap to follow a start"
                    aria-busy={state?.status === "refining"}
                    {...pointer}
                  >
                    <canvas ref={canvas} />
                    {overlay()}
                  </div>
                </div>
                <div className="workspace-notes">
                  <div className="workspace-view-row">
                    <span className="note">
                      {count(shown.length)} roots
                      {merged.length > 0 &&
                        `, ${count(shown.length - hidden.size)} distinct`}
                    </span>
                    <button onClick={fit}>Fit</button>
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

const NEWTON_ROW: Record<number, string> = {
  [PENDING]: "pending",
  [CYCLE]: "cycle",
  [CRITICAL]: "critical",
  [UNDECIDED]: "undecided",
  [PRECISION]: "precision",
};

// Counts of each class among computed samples and the pending rest, and of
// converged samples by root ID.
function counts(state: PaneState) {
  const classes = [0, 0, 0, 0, 0, 0];
  const roots = new Map<number, number>();
  const c = state.fields.class;
  const r = state.fields.root;
  for (let i = 0; i < c.length; i++) {
    classes[c[i]]++;
    if (c[i] === CONVERGED && r) roots.set(r[i], (roots.get(r[i]) ?? 0) + 1);
  }
  return { classes, roots };
}

function orbitResult(o: NewtonOrbit) {
  const s = o.sample;
  switch (s.class) {
    case "converged":
      return `converges to root ${s.root}: inside its disk from step ${count(s.iterate)}`;
    case "cycle":
      return `falls into a cycle of ${count(s.period)} that is not a root, from step ${count(s.iterate)}`;
    case "critical":
      return `derivative failure at step ${count(s.iterate)}: p′ vanishes there, so the step is undefined`;
    case "undecided":
      return `undecided after ${count(s.iterate)} steps`;
    case "precision":
      return `unresolved at step ${count(s.iterate)}: rounding could have moved it too far to decide`;
  }
  return "";
}

// The steps up to the decision, each with its residual |p(zₙ)| for the
// monic p: a diagnostic, which never decides.
function OrbitSteps({ orbit }: { orbit: NewtonOrbit }) {
  const n = Math.min(orbit.points.length, orbit.sample.iterate + 1);
  const rows = Math.min(n, 24);
  return (
    <>
      <table className="escape-classes newton-steps" data-steps={n}>
        <thead>
          <tr>
            <th scope="col">n</th>
            <th scope="col">zₙ</th>
            <th scope="col">|p(zₙ)|</th>
          </tr>
        </thead>
        <tbody>
          {orbit.points.slice(0, rows).map((p, k) => (
            <tr key={k}>
              <th scope="row">{count(k)}</th>
              <td>{complex(p)}</td>
              <td>
                {orbit.residuals[k] === null
                  ? "overflow"
                  : readout(orbit.residuals[k]!, 3)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {n > rows && (
        <p className="note">
          {count(n - rows)} more steps to step {count(n - 1)}.
        </p>
      )}
    </>
  );
}

const ordinal = (n: number) => (n === 1 ? "" : n === 2 ? "second" : `${n}th`);
