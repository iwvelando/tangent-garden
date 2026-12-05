// #558 research preview, only with ?research=558: linked parameter and
// dynamical planes of z² + c, a selected parameter and one orbit, through
// the progressive, cancelable escape-time evaluator (engine/escape). It
// is not a public study: no link, export or gallery entry.
import {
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
import { Field } from "../Field";
import { createGesture } from "../gestures";
import { count, percent, readout } from "../number-format";
import { useQuietFocus } from "../quiet-focus";
import { ScalarInput, ScalarStatus, type ScalarState } from "../ScalarInput";
import { useTheme } from "../useTheme";
import { WorkspaceHeader, useWorkspaceViewport } from "../Workspace";
import type { Vec } from "../types";
import {
  CLASS_NAMES,
  DEFAULT_BUDGET,
  ESCAPED,
  INTERIOR,
  MAX_C,
  MAX_SAMPLES,
  PENDING,
  PRECISION,
  UNDECIDED,
  type Orbit,
  type Plane,
} from "./model";
import {
  paint,
  paintStep,
  pendingColor,
  rgbCss,
  swatches,
  type PaletteName,
} from "./palette";
import {
  Progressive,
  classCounts,
  fieldBytes,
  precisionFloor,
  type PaneState,
} from "./render";
import "./escape.css";

type Camera = { center: Vec; span: number };
type Size = { css: { w: number; h: number }; width: number; height: number };

const planes = ["parameter", "dynamical"] as const;
const aspect = 4 / 3;
const maxCenter = 4;
const maxSpan = 16;

export const examples: { name: string; c: Vec }[] = [
  { name: "Rabbit, c = −0.1226 + 0.7449i", c: { x: -0.1226, y: 0.7449 } },
  { name: "Spirals, c = −0.7269 + 0.1889i", c: { x: -0.7269, y: 0.1889 } },
  { name: "Unit disk, c = 0", c: { x: 0, y: 0 } },
  { name: "Interval [−2, 2], c = −2", c: { x: -2, y: 0 } },
  { name: "Basilica, c = −1", c: { x: -1, y: 0 } },
  { name: "Dendrite, c = i", c: { x: 0, y: 1 } },
  { name: "Airplane, c = −1.755", c: { x: -1.755, y: 0 } },
  { name: "Parabolic, c = ¼", c: { x: 0.25, y: 0 } },
  { name: "Dust, c = 0.285 + 0.013i", c: { x: 0.285, y: 0.013 } },
  { name: "Beyond radius 2, c = −3", c: { x: -3, y: 0 } },
];

const parameterHome: Camera = { center: { x: -0.65, y: 0 }, span: 3.3 };
function dynamicalHome(c: Vec): Camera {
  // The filled Julia set lies within |z| ≤ (1 + √(1 + 4|c|))/2.
  const r = (1 + Math.sqrt(1 + 4 * Math.hypot(c.x, c.y))) / 2;
  return { center: { x: 0, y: 0 }, span: Math.min(maxSpan, 2.75 * r) };
}

// Holds a camera within the admitted centers and spans, and above the
// precision floor for its pixel count.
function admit(cam: Camera, size: Size | undefined): Camera {
  const center = {
    x: Math.max(-maxCenter, Math.min(maxCenter, cam.center.x)),
    y: Math.max(-maxCenter, Math.min(maxCenter, cam.center.y)),
  };
  let span = Math.min(maxSpan, cam.span);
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

export function EscapePreview({ onReturn }: { onReturn: () => void }) {
  const theme = useTheme();
  const dialog = useRef<HTMLDialogElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const quiet = useQuietFocus(dialog);
  const [c, setC] = useState<Vec>(examples[0].c);
  const [z0, setZ0] = useState<Vec>({ x: 0, y: 0 });
  const [iterations, setIterations] = useState(1024);
  const [palette, setPalette] = useState<PaletteName>("ink");
  const [budget, setBudget] = useState(DEFAULT_BUDGET);
  const [cameras, setCameras] = useState<Record<Plane, Camera>>(() => ({
    parameter: parameterHome,
    dynamical: dynamicalHome(examples[0].c),
  }));
  const [sizes, setSizes] = useState<Partial<Record<Plane, Size>>>({});
  const [orbit, setOrbit] = useState<Orbit | null>(null);
  const [orbitError, setOrbitError] = useState("");
  const [, setTick] = useState(0);
  const refresh = () => setTick((t) => t + 1);

  // One worker per pane, so the planes refine in parallel, and one for
  // orbits and the parameter fields.
  const clients = useRef<Record<Plane | "orbit", EngineClient> | null>(null);
  const renderers = useRef<Partial<Record<Plane, Progressive>>>({});
  const canvases = useRef<Partial<Record<Plane, HTMLCanvasElement | null>>>({});
  const figures = useRef<Partial<Record<Plane, HTMLDivElement | null>>>({});
  const images = useRef<Partial<Record<Plane, ImageData>>>({});
  // The view each canvas shows, and whether the newest view has drawn its
  // first coarse pass (until then the previous image stands, moved to the
  // current camera).
  const shown = useRef<Partial<Record<Plane, Camera & { gen: number }>>>({});
  const scalarClient = useRef<EngineClient | null>(null);
  const scalarGeneration = useRef(0);
  const [scalars, setScalars] = useState<Record<string, ScalarState>>({});
  const scalarStatus = useMemo(
    () => ({
      client: scalarClient,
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
  const drawRef = useRef<(plane: Plane, state: PaneState) => void>(() => {});
  const applied = useMemo(
    () => ({ parameter: [] as number[], dynamical: [] as number[] }),
    [],
  );

  useEffect(() => {
    const made = {
      parameter: new EngineClient(),
      dynamical: new EngineClient(),
      orbit: new EngineClient(),
    };
    clients.current = made;
    scalarClient.current = made.orbit;
    for (const plane of planes)
      renderers.current[plane] = new Progressive(made[plane], (state) =>
        drawRef.current(plane, state),
      );
    // For the research spec: the retained fields and views, read only, the
    // generations each pane applied in order, and the orbit evaluator.
    (window as any).__escape558 = {
      state: (plane: Plane) => renderers.current[plane]?.state,
      applied,
      orbit: (q: import("./model").OrbitRequest) => made.orbit.escapeOrbit(q),
    };
    return () => {
      for (const plane of planes) renderers.current[plane]?.dispose();
      made.parameter.dispose();
      made.dynamical.dispose();
      made.orbit.dispose();
      delete (window as any).__escape558;
    };
  }, []);
  useWorkspaceViewport(dialog);
  useLayoutEffect(() => {
    dialog.current!.showModal();
    quiet.quiet();
    back.current!.focus();
  }, []);

  // Each pane's sample grid follows its drawn size, at the device's pixel
  // ratio, within the sample ceiling.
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
          Math.sqrt(MAX_SAMPLES / (w * h)),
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

  const paneStates = () => ({
    parameter: renderers.current.parameter?.state ?? null,
    dynamical: renderers.current.dynamical?.state ?? null,
  });

  drawRef.current = (plane, state) => {
    applied[plane].push(state.generation);
    const canvas = canvases.current[plane];
    if (!canvas) return;
    const { width, height } = state.job.view;
    const spacing = state.job.view.span / width;
    let image = images.current[plane];
    if (!image || image.width !== width || image.height !== height) {
      image = new ImageData(width, height);
      const blank = pendingColor(theme.dark);
      for (let o = 0; o < image.data.length; o += 4) {
        image.data[o] = blank[0];
        image.data[o + 1] = blank[1];
        image.data[o + 2] = blank[2];
        image.data[o + 3] = 255;
      }
      images.current[plane] = image;
    }
    if (state.painted)
      paintStep(
        image,
        state.fields,
        state.painted.index,
        state.painted.level,
        width,
        height,
        state.job.plane,
        spacing,
        palette,
        theme.dark,
      );
    else
      paint(
        image,
        state.fields,
        width,
        height,
        state.job.plane,
        spacing,
        palette,
        theme.dark,
        state.status === "stopped",
      );
    // The newest view shows once its coarsest pass is complete.
    const coarse = state.level < 8 || state.status !== "refining";
    if (coarse) {
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      canvas.getContext("2d")!.putImageData(image, 0, 0);
      shown.current[plane] = {
        center: state.job.view.center,
        span: state.job.view.span,
        gen: state.generation,
      };
    }
    refresh();
  };

  // Repaint from the retained fields when the palette or theme changes:
  // the fields themselves are untouched.
  useEffect(() => {
    for (const plane of planes) {
      const state = renderers.current[plane]?.state;
      if (state) drawRef.current(plane, { ...state, painted: undefined });
    }
  }, [palette, theme.dark]);

  // Each pane evaluates its current view shortly after it settles; a newer
  // view supersedes the one refining.
  const parameterJob = sizes.parameter && {
    plane: "parameter" as const,
    view: {
      center: cameras.parameter.center,
      span: cameras.parameter.span,
      width: sizes.parameter.width,
      height: sizes.parameter.height,
    },
    c: { x: 0, y: 0 },
    iterations,
    budget,
  };
  const dynamicalJob = sizes.dynamical && {
    plane: "dynamical" as const,
    view: {
      center: cameras.dynamical.center,
      span: cameras.dynamical.span,
      width: sizes.dynamical.width,
      height: sizes.dynamical.height,
    },
    c,
    iterations,
    budget,
  };
  const validC =
    Number.isFinite(c.x) &&
    Number.isFinite(c.y) &&
    Math.hypot(c.x, c.y) <= MAX_C;
  const parameterKey = JSON.stringify(parameterJob ?? null);
  const dynamicalKey = JSON.stringify(validC ? (dynamicalJob ?? null) : null);
  useEffect(() => {
    if (!parameterJob) return;
    const t = setTimeout(
      () => renderers.current.parameter?.start(parameterJob),
      60,
    );
    return () => clearTimeout(t);
  }, [parameterKey]);
  useEffect(() => {
    if (!dynamicalJob || !validC) return;
    const t = setTimeout(
      () => renderers.current.dynamical?.start(dynamicalJob),
      60,
    );
    return () => clearTimeout(t);
  }, [dynamicalKey]);

  // The selected orbit follows the parameter, its start and the cap; an
  // older answer never replaces a newer one.
  const orbitGeneration = useRef(0);
  useEffect(() => {
    if (!validC || !clients.current) return;
    const g = ++orbitGeneration.current;
    clients.current.orbit
      .escapeOrbit({ plane: "dynamical", c, start: z0, iterations })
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
  }, [c.x, c.y, z0.x, z0.y, iterations, validC]);

  // Gestures: drag pans, a pinch or the wheel zooms about the pointer, a
  // tap selects (c on the left, the orbit's start on the right).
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
    const cam = cameras[plane];
    const hSpan = (cam.span * r.height) / r.width;
    return {
      x: cam.center.x + ((clientX - r.left) / r.width - 0.5) * cam.span,
      y: cam.center.y - ((clientY - r.top) / r.height - 0.5) * hSpan,
    };
  };
  const moveCamera = (plane: Plane, f: (cam: Camera) => Camera) =>
    setCameras((all) => ({
      ...all,
      [plane]: admit(f(all[plane]), sizes[plane]),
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
  const select = (plane: Plane, p: Vec) => {
    if (plane === "parameter") {
      if (Math.hypot(p.x, p.y) > MAX_C) return;
      setC(p);
      setZ0({ x: 0, y: 0 });
    } else setZ0(p);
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
      e.currentTarget.setPointerCapture(e.pointerId);
      gestures.current[plane].down(e);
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
  const fit = (plane: Plane) =>
    setCameras((all) => ({
      ...all,
      [plane]: plane === "parameter" ? parameterHome : dynamicalHome(c),
    }));

  const states = paneStates();
  const sw = swatches(palette, theme.dark);
  const counts = {
    parameter: states.parameter ? classCounts(states.parameter) : null,
    dynamical: states.dynamical ? classCounts(states.dynamical) : null,
  };
  const retained =
    (states.parameter ? fieldBytes(states.parameter.total) : 0) +
    (states.dynamical ? fieldBytes(states.dynamical.total) : 0);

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
    if (plane === "parameter" && validC)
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
    if (plane === "dynamical" && orbit) {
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

  // Until the newest view's coarse pass arrives, the previous image moves
  // with the camera.
  const canvasStyle = (plane: Plane) => {
    const was = shown.current[plane];
    const size = sizes[plane];
    if (!was || !size) return undefined;
    const cam = cameras[plane];
    const k = was.span / cam.span;
    const scale = size.css.w / cam.span;
    const dx = (was.center.x - cam.center.x) * scale;
    const dy = -(was.center.y - cam.center.y) * scale;
    if (Math.abs(k - 1) < 1e-12 && Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01)
      return undefined;
    return { transform: `translate(${dx}px, ${dy}px) scale(${k})` };
  };

  const status = (state: PaneState | null) => {
    if (!state) return "Waiting for its size…";
    const share = state.computed / state.total;
    const used = `${readout(state.attempts / 1e6, 3)} M of ${readout(state.job.budget / 1e6, 3)} M attempts`;
    switch (state.status) {
      case "final":
        return `Final: ${count(state.total)} samples, ${used}.`;
      case "stopped":
        return `Stopped by the budget: ${percent(share)} of samples have their own result (${used}); hatched pixels show a coarser sample.`;
      case "refused":
        return state.error ?? "Refused.";
      default:
        return `Refining at stride ${state.level}: ${percent(share)} of samples (${used}).`;
    }
  };
  const median = (xs: number[]) => {
    if (!xs.length) return NaN;
    const s = [...xs].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)];
  };
  const ms = (x: number | undefined) =>
    x === undefined || !Number.isFinite(x) ? "—" : `${readout(x, 3)} ms`;

  const scalarError = Object.values(scalars).find((s) => s.error);
  const legend: [number, string, string][] = [
    [
      ESCAPED,
      "Escaped (certified)",
      `linear-gradient(90deg, ${rgbCss(sw.escaped)}, ${theme.dark ? "rgb(250, 236, 200)" : "rgb(20, 24, 44)"})`,
    ],
    [
      INTERIOR,
      "Interior (certified by a trap disk or shortcut)",
      rgbCss(sw.interior),
    ],
    [UNDECIDED, "Undecided at the cap", rgbCss(sw.undecided)],
    [PRECISION, "Unresolved: error bound too large", rgbCss(sw.precision)],
    [PENDING, "Not computed", rgbCss(pendingColor(theme.dark))],
  ];

  return (
    <dialog
      ref={dialog}
      className="workspace escape"
      aria-labelledby="escape-title"
      onCancel={(e) => {
        e.preventDefault();
        onReturn();
      }}
      onPointerDown={quiet.onPointerDown}
      onKeyDownCapture={quiet.onKeyDownCapture}
    >
      <WorkspaceHeader
        back={
          <button ref={back} onClick={onReturn}>
            Return to study
          </button>
        }
        eyebrow="Research preview · #558"
        title="Mandelbrot and Julia planes"
        titleId="escape-title"
      />
      <ScalarStatus.Provider value={scalarStatus}>
        <div className="workspace-body escape-layout">
          <div className="workspace-panel">
            <p className="escape-intro">
              Left, parameters c: each sample follows the orbit of 0 under z² +
              c. Right, the starts z₀ for the selected c. Tap the left to choose
              c, the right to follow an orbit; drag to pan, pinch or scroll to
              zoom.
            </p>
            <Field label="Example">
              <select
                value={examples.findIndex(
                  (x) => x.c.x === c.x && x.c.y === c.y,
                )}
                onChange={(e) => {
                  const ex = examples[Number(e.target.value)];
                  if (!ex) return;
                  scalarGeneration.current++;
                  setC(ex.c);
                  setZ0({ x: 0, y: 0 });
                  setCameras((all) => ({
                    ...all,
                    dynamical: dynamicalHome(ex.c),
                  }));
                }}
              >
                <option value={-1} disabled>
                  Selected by hand
                </option>
                {examples.map((x, k) => (
                  <option key={x.name} value={k}>
                    {x.name}
                  </option>
                ))}
              </select>
            </Field>
            <div className="pair">
              <Field label="Re c" topic="c.x">
                <ScalarInput
                  name="c.x"
                  value={c.x}
                  onChange={(x) => setC((v) => ({ ...v, x }))}
                />
              </Field>
              <Field label="Im c" topic="c.y">
                <ScalarInput
                  name="c.y"
                  value={c.y}
                  onChange={(y) => setC((v) => ({ ...v, y }))}
                />
              </Field>
            </div>
            {scalarError && (
              <p className="study-error" role="alert">
                {scalarError.error}
              </p>
            )}
            {!validC && !scalarError && (
              <p className="study-error" role="alert">
                Enter a parameter with |c| at most {MAX_C}.
              </p>
            )}
            <div className="pair">
              <Field label="Iterations per sample">
                <select
                  value={iterations}
                  onChange={(e) => setIterations(Number(e.target.value))}
                >
                  {[64, 256, 1024, 2048].map((n) => (
                    <option key={n} value={n}>
                      {count(n)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Palette">
                <select
                  value={palette}
                  onChange={(e) => setPalette(e.target.value as PaletteName)}
                >
                  <option value="ink">Ink</option>
                  <option value="bands">Bands</option>
                </select>
              </Field>
            </div>
            <Field label="Budget per view">
              <select
                value={budget}
                onChange={(e) => setBudget(Number(e.target.value))}
              >
                {[50, 200, 500].map((m) => (
                  <option key={m} value={m * 1e6}>
                    {m === 50
                      ? "50 M attempts (research ceiling)"
                      : `${m} M attempts`}
                  </option>
                ))}
              </select>
            </Field>
            <section className="escape-readouts" aria-label="Classes">
              <p className="section-label">CLASSES</p>
              <table className="escape-classes">
                <thead>
                  <tr>
                    <th scope="col">Class</th>
                    <th scope="col">c</th>
                    <th scope="col">z₀</th>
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
                      <td>
                        {counts.parameter ? count(counts.parameter[k]) : "—"}
                      </td>
                      <td>
                        {counts.dynamical ? count(counts.dynamical[k]) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="note">
                A finite orbit is called interior only when it enters a disk
                proven to map into itself. Undecided and unresolved samples are
                not claimed either way.
              </p>
            </section>
            <section className="escape-readouts" aria-label="Orbit">
              <p className="section-label">ORBIT</p>
              {orbit ? (
                <dl
                  className="escape-facts"
                  data-orbit-class={orbit.sample.class}
                >
                  <dt>Start z₀</dt>
                  <dd>
                    {readout(z0.x)} {z0.y < 0 ? "−" : "+"}{" "}
                    {readout(Math.abs(z0.y))}i
                  </dd>
                  <dt>Result</dt>
                  <dd>
                    {orbit.sample.class === "escaped"
                      ? `escaped at iterate ${count(orbit.sample.iterate)} (|z| > ${readout(orbit.radius, 4)})`
                      : orbit.sample.class === "interior"
                        ? `interior: in a period-${orbit.sample.period} trap disk at iterate ${count(orbit.sample.iterate)}`
                        : orbit.sample.class === "undecided"
                          ? `undecided after ${count(orbit.sample.iterate)} iterations`
                          : `unresolved: error bound passed ⅛ at iterate ${count(orbit.sample.iterate)}`}
                  </dd>
                  <dt>Error bound</dt>
                  <dd>
                    {orbit.sample.bound === null
                      ? "—"
                      : readout(orbit.sample.bound, 3)}
                  </dd>
                  {orbit.sample.smooth !== null && (
                    <>
                      <dt>Smoothed escape</dt>
                      <dd>{readout(orbit.sample.smooth, 6)}</dd>
                      <dt>Distance estimate</dt>
                      <dd>{readout(orbit.sample.distance ?? NaN, 3)}</dd>
                    </>
                  )}
                  <dt>Attempts</dt>
                  <dd>{count(orbit.sample.attempts)}</dd>
                </dl>
              ) : (
                <p className="note">{orbitError || "Following the orbit…"}</p>
              )}
            </section>
            <section className="escape-readouts" aria-label="Quality">
              <p className="section-label">QUALITY</p>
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
                      <strong>
                        {plane === "parameter"
                          ? "Parameter plane"
                          : "Dynamical plane"}
                      </strong>{" "}
                      <span role="status">{status(state)}</span>
                    </p>
                    {size && (
                      <p className="note">
                        {count(size.width)} × {count(size.height)} samples,
                        pixel {readout(cameras[plane].span / size.width, 3)}
                        {atFloor(cameras[plane], size) &&
                          " · at the float64 precision floor: zoom stops here"}
                      </p>
                    )}
                    {state && (
                      <p className="note escape-measure">
                        {count(state.steps)} steps · worker median{" "}
                        {ms(median(state.workerTimes))}, longest{" "}
                        {ms(Math.max(0, ...state.workerTimes))} ·{" "}
                        {state.finished !== undefined
                          ? `done in ${ms(state.finished - state.started)}`
                          : "running"}
                        {state.cancelWait !== undefined &&
                          ` · waited ${ms(state.cancelWait)} for a superseded step`}
                      </p>
                    )}
                  </div>
                );
              })}
              <p className="note">
                Retained fields: {readout(retained / 2 ** 20, 3)} MiB of 128
                MiB. Evaluator {states.parameter?.version || "escape/1"},
                float64.
              </p>
            </section>
          </div>
          <section
            className="workspace-stage escape-stage"
            aria-label="Parameter and dynamical planes"
          >
            <div className="escape-panes workspace-pair">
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
                        : JSON.stringify(z0)
                    }
                  >
                    <div className="workspace-pane-heading">
                      <h3>
                        {plane === "parameter"
                          ? "Parameter plane · c"
                          : "Dynamical plane · z"}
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
                      tabIndex={0}
                      role="img"
                      aria-label={
                        plane === "parameter"
                          ? "Parameter plane: tap to choose c"
                          : "Dynamical plane: tap to follow an orbit"
                      }
                      aria-busy={state?.status === "refining"}
                      {...pointer(plane)}
                    >
                      <canvas
                        ref={(el) => {
                          canvases.current[plane] = el;
                        }}
                        style={canvasStyle(plane)}
                      />
                      {overlay(plane)}
                    </div>
                  </section>
                );
              })}
            </div>
          </section>
        </div>
      </ScalarStatus.Provider>
    </dialog>
  );
}
