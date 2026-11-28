// #555 research preview: spatial three-body histories through the real
// worker, shown only with ?research=555. It is evidence for the owner's
// go/no-go, not the T4.2 study: no link, export or editor. Playback,
// seeking and trails select the history's immutable samples by physical
// time; nothing reintegrates or interpolates, and nothing is drawn past the
// terminal. The camera is the 3D notebook's orthographic turntable
// (web/spatial/scene.ts) and never touches the physics.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AppHeader } from "../AppHeader";
import { EngineClient } from "../engine-client";
import { Field } from "../Field";
import { ProgressSlider } from "../ProgressSlider";
import { count, mebibytes, readout } from "../number-format";
import { plotPalette } from "../palette";
import { play } from "../playback";
import { useQuietFocus } from "../quiet-focus";
import { useTheme } from "../useTheme";
import { camera, initialView, project, type View } from "../spatial/scene";
import type { Vec3 } from "../spatial/types";
import { bodyInks, closeRadius, markerRadius } from "./Drawing";
import { sampleAt, terminalText } from "./model";
import type { SpatialCase, SpatialPrepared } from "./spatial";
import "../garden/garden.css";
import "./threebody.css";

const page = { width: 1000, height: 760 };
type Framing = "whole" | "close" | "pair";
type Presentation = {
  speed: number;
  trail: "whole" | "window";
  window: number;
  framing: Framing;
  triangle: boolean;
  plane: boolean;
  // The turntable it opens at.
  yaw: number;
  pitch: number;
  zoom: number;
  explanation: string;
};
// The planar reduction the owner can compare with: the figure-eight placed
// at z = 0, which is the planar history bit for bit.
const planarName = "figure-eight-in-space";
const presentations: Record<string, Presentation> = {
  "inclined-triple": {
    speed: 4,
    trail: "window",
    window: 12,
    framing: "pair",
    triangle: false,
    plane: true,
    yaw: 1.3,
    pitch: 1,
    // Out far enough that body 3 crosses the frame around the pair.
    zoom: 0.55,
    explanation:
      "A tight pair circles while a third body orbits it on a plane tilted by 60°. The third body's pull slowly tips the pair's orbit and stretches it: its eccentricity grows as the tilt falls, then both come back.",
  },
  "twisted-eight": {
    speed: 3,
    trail: "window",
    window: 4,
    framing: "whole",
    triangle: false,
    plane: false,
    yaw: 2.1,
    pitch: 0.9,
    zoom: 1.5,
    explanation:
      "The figure-eight with bodies 1 and 2 nudged out of its plane in opposite directions. The eight keeps its shape while its plane tips over: planar stability says nothing about a twist.",
  },
  "spatial-pythagorean": {
    speed: 2,
    trail: "whole",
    window: 3,
    framing: "close",
    triangle: false,
    plane: true,
    yaw: 0.5,
    pitch: 0.35,
    zoom: 1,
    explanation:
      "Burrau's 3 : 4 : 5 problem with the lightest body given a small upward speed. The close passes now happen in space, and after about t = 36 the positions are one possible history, not a reproducible one.",
  },
  [planarName]: {
    speed: 2,
    trail: "window",
    window: 3,
    framing: "whole",
    triangle: false,
    plane: true,
    yaw: 0.5,
    pitch: 0.35,
    zoom: 1.3,
    explanation:
      "The planar figure-eight placed at z = 0. It is the planar study's history bit for bit and never leaves its plane: turn it to see it edge on.",
  },
};

// The frame: the center and radius of every sample (and the final state),
// fixed per history, so a later moment never rescales the drawing. The
// close dance keeps only the samples whose bodies are all within 2 of that
// moment's center of mass, or every sample if there are none.
// The pair frame follows the center of mass of bodies 1 and 2 and fits
// only them: body 3 leaves it.
function originAt(
  p: SpatialPrepared,
  masses: number[],
  framing: Framing,
  k: number,
): Vec3 {
  if (framing !== "pair") return { x: 0, y: 0, z: 0 };
  const r = (i: number) =>
    k < 0 ? p.final.positions[i] : p.paths[i].positions[k];
  const m = masses[0] + masses[1];
  const a = r(0),
    b = r(1);
  return {
    x: (masses[0] * a.x + masses[1] * b.x) / m,
    y: (masses[0] * a.y + masses[1] * b.y) / m,
    z: (masses[0] * a.z + masses[1] * b.z) / m,
  };
}
// Body i's position at sample k (the final state for k < 0) in the frame.
function positionIn(
  p: SpatialPrepared,
  masses: number[],
  framing: Framing,
  i: number,
  k: number,
): Vec3 {
  const r = k < 0 ? p.final.positions[i] : p.paths[i].positions[k];
  const o = originAt(p, masses, framing, k);
  return { x: r.x - o.x, y: r.y - o.y, z: r.z - o.z };
}
function boundsOf(p: SpatialPrepared, masses: number[], framing: Framing) {
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  const take = (v: Vec3) =>
    [v.x, v.y, v.z].forEach((c, a) => {
      lo[a] = Math.min(lo[a], c);
      hi[a] = Math.max(hi[a], c);
    });
  const close = (k: number) => {
    const c = centerAt(p, masses, k);
    return p.paths.every(
      (path) => distance(path.positions[k], c) <= closeRadius,
    );
  };
  if (framing === "close")
    for (let k = 0; k < p.available; k++)
      if (close(k)) for (const path of p.paths) take(path.positions[k]);
  if (framing === "pair")
    for (let k = -1; k < p.available; k++)
      for (const i of [0, 1]) take(positionIn(p, masses, framing, i, k));
  if (!(hi[0] >= lo[0])) {
    for (let k = 0; k < p.available; k++)
      for (const path of p.paths) take(path.positions[k]);
    p.final.positions.forEach(take);
  }
  const center = {
    x: (lo[0] + hi[0]) / 2,
    y: (lo[1] + hi[1]) / 2,
    z: (lo[2] + hi[2]) / 2,
  };
  const radius = Math.max(
    1e-6,
    Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2,
  );
  return { center, radius };
}
const distance = (a: Vec3, b: Vec3) =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
function centerAt(p: SpatialPrepared, masses: number[], k: number): Vec3 {
  const c = { x: 0, y: 0, z: 0 };
  p.paths.forEach((path, i) => {
    const r = k < 0 ? p.final.positions[i] : path.positions[k];
    c.x += masses[i] * r.x;
    c.y += masses[i] * r.y;
    c.z += masses[i] * r.z;
  });
  return c;
}
// Each body's samples projected to the page, and the samples a polyline
// within half a page unit of the full one keeps (each kept sample is at
// least that far from the last): trails join kept samples and end at the
// shown sample itself.
function projected(
  p: SpatialPrepared,
  view: View,
  masses: number[],
  framing: Framing,
) {
  const k = camera(view, page);
  return p.paths.map((_, i) => {
    const xy = new Float32Array(2 * p.available);
    const kept: number[] = [];
    let lx = Infinity,
      ly = Infinity;
    for (let s = 0; s < p.available; s++) {
      const q = project(k, positionIn(p, masses, framing, i, s));
      xy[2 * s] = q.x;
      xy[2 * s + 1] = q.y;
      if (Math.hypot(q.x - lx, q.y - ly) >= 0.5 || s === p.available - 1) {
        kept.push(s);
        lx = q.x;
        ly = q.y;
      }
    }
    return { xy, kept };
  });
}
const pt = (x: number, y: number) =>
  `${Math.round(x * 10) / 10} ${Math.round(y * 10) / 10}`;
// The kept samples from `from` to `to`, ending at `to` itself.
function trail(xy: Float32Array, kept: number[], from: number, to: number) {
  let lo = 0,
    hi = kept.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (kept[mid] < from) lo = mid + 1;
    else hi = mid;
  }
  const parts = [pt(xy[2 * from], xy[2 * from + 1])];
  for (let j = lo; j < kept.length && kept[j] < to; j++)
    if (kept[j] > from) parts.push(pt(xy[2 * kept[j]], xy[2 * kept[j] + 1]));
  parts.push(pt(xy[2 * to], xy[2 * to + 1]));
  return "M" + parts.join("L");
}

export function SpatialThreeBodyResearch({
  onReturn,
}: {
  onReturn: (via: "keyboard" | "pointer") => void;
}) {
  const theme = useTheme();
  const dialog = useRef<HTMLDialogElement>(null);
  const quiet = useQuietFocus(dialog);
  const client = useRef<EngineClient | null>(null);
  const [cases, setCases] = useState<SpatialCase[]>([]);
  const [name, setName] = useState("inclined-triple");
  const [shown, setShown] = useState<Presentation>(
    presentations["inclined-triple"],
  );
  const [prepared, setPrepared] = useState<{
    name: string;
    result: SpatialPrepared;
    prepare: number;
    bytes: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [turn, setTurn] = useState({
    yaw: presentations["inclined-triple"].yaw,
    pitch: presentations["inclined-triple"].pitch,
    zoom: presentations["inclined-triple"].zoom,
  });
  const stopClock = useRef<() => void>(() => {});
  const request = useRef(0);

  const back = useRef<HTMLButtonElement>(null);
  // Focus starts on Return, as in the planar study, without a ring: a page
  // load is no keyboard action (iOS would ring the scripted focus).
  useLayoutEffect(() => {
    dialog.current?.showModal();
    quiet.onPointerDown();
    quiet.quiet();
    back.current?.focus();
    document.documentElement.classList.add("threebody-open");
    return () => document.documentElement.classList.remove("threebody-open");
  }, []);
  useEffect(() => {
    const c = new EngineClient();
    client.current = c;
    Promise.all([c.threeBodySpatialCorpus(), c.threeBodyCorpus()]).then(
      ([spatial, planar]) => {
        const eight = planar.find((p) => p.name === "figure-eight")!;
        setCases([
          ...spatial,
          {
            name: planarName,
            title: "The figure-eight, in its plane",
            source: eight.source,
            planar: "figure-eight",
            bodies: eight.bodies.map((b) => ({
              mass: b.mass,
              position: { ...b.position, z: 0 },
              velocity: { ...b.velocity, z: 0 },
            })),
            duration: eight.duration,
            periodicity: eight.periodicity,
            stability: eight.stability,
            observed:
              "the planar study's history bit for bit, with z and its velocity exactly 0",
          },
        ]);
      },
      (e) => setError(String(e.message)),
    );
    return () => {
      stopClock.current();
      c.dispose();
    };
  }, []);
  const chosen = cases.find((c) => c.name === name);
  // A newer request replaces an older one: its reply never replaces the
  // newer history. The previous drawing stays, busy, until it arrives.
  useEffect(() => {
    if (!chosen || !client.current) return;
    const id = ++request.current;
    client.current
      .threeBodySpatial({
        bodies: chosen.bodies,
        duration: chosen.duration,
        samples: 20000,
      })
      .then(
        (r) => {
          if (id !== request.current) return;
          setPrepared({ name: chosen.name, ...r });
          setError(null);
        },
        (e) => {
          if (id !== request.current) return;
          setError(String(e.message));
        },
      );
  }, [chosen]);

  const ready = !!prepared && prepared.name === name;
  const result = prepared?.result;
  const masses = useMemo(
    () =>
      cases.find((c) => c.name === prepared?.name)?.bodies.map((b) => b.mass) ??
      [],
    [prepared, cases],
  );
  const end = result?.final.time ?? 0;
  const time = progress * end;

  const pause = () => {
    stopClock.current();
    stopClock.current = () => {};
    setPlaying(false);
  };
  const choose = (next: string) => {
    pause();
    setProgress(0);
    setName(next);
    setShown(presentations[next]);
    setTurn({
      yaw: presentations[next].yaw,
      pitch: presentations[next].pitch,
      zoom: presentations[next].zoom,
    });
  };
  const start = () => {
    if (!ready || !(end > 0)) return;
    const from = progress >= 1 ? 0 : progress;
    setPlaying(true);
    stopClock.current = play<number>({
      from,
      duration: (end / shown.speed) * 1000,
      redraw: true,
      lanes: [(p) => Promise.resolve(p)],
      show: (p) => setProgress(p),
      end: () => {
        stopClock.current = () => {};
        setPlaying(false);
      },
      fail: () => pause(),
    });
  };
  const seek = (p: number) => {
    pause();
    setProgress(p);
  };

  const bounds = useMemo(
    () => (result ? boundsOf(result, masses, shown.framing) : null),
    [result, masses, shown.framing],
  );
  const view: View | null = bounds
    ? {
        ...initialView,
        ...bounds,
        yaw: turn.yaw,
        pitch: turn.pitch,
        zoom: turn.zoom,
      }
    : null;
  const lines = useMemo(
    () =>
      result && view ? projected(result, view, masses, shown.framing) : null,
    [result, bounds, turn],
  );
  const palette = plotPalette(theme.dark, theme.scheme);
  const inks = bodyInks(palette);

  // Turning: one pointer drags, or the arrow keys on the drawing. Zooming:
  // scroll, or two fingers, which zoom by the change of their distance and
  // never turn.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const spread = () => {
    const [a, b] = [...pointers.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const zoomBy = (f: number) =>
    setTurn((v) => ({ ...v, zoom: Math.max(0.2, Math.min(20, v.zoom * f)) }));
  const turnBy = (dyaw: number, dpitch: number) =>
    setTurn((v) => ({
      ...v,
      yaw: v.yaw + dyaw,
      pitch: Math.max(-1.55, Math.min(1.55, v.pitch + dpitch)),
    }));

  const drawing = (() => {
    if (!result || !lines || !view || result.available < 1) return null;
    const k = camera(view, page);
    const s = sampleAt(result, time);
    const past = time >= end && end > result.times[result.available - 1];
    const from =
      shown.trail === "whole"
        ? 0
        : Math.max(0, sampleAt(result, time - shown.window));
    const heads = result.paths.map((_, i) =>
      positionIn(result, masses, shown.framing, i, past ? -1 : s),
    );
    const at = (v: Vec3) => project(k, v);
    // The history's plane, through the moving center of mass, as a faint
    // disc as wide as the farthest body ever is from it. Around the pair,
    // the pair's starting orbital plane through their center instead.
    let disc = "";
    if (shown.plane) {
      let normal = result.diagnostics.plane.normal;
      let c = centerAt(result, masses, past ? -1 : s);
      let reach = 0;
      if (shown.framing === "pair") {
        const r = (i: number) => result.paths[i].positions[0],
          v = (i: number) => result.paths[i].velocities[0];
        const d = [r(1).x - r(0).x, r(1).y - r(0).y, r(1).z - r(0).z],
          u = [v(1).x - v(0).x, v(1).y - v(0).y, v(1).z - v(0).z];
        const h = [
          d[1] * u[2] - d[2] * u[1],
          d[2] * u[0] - d[0] * u[2],
          d[0] * u[1] - d[1] * u[0],
        ];
        const hl = Math.hypot(...h);
        normal = { x: h[0] / hl, y: h[1] / hl, z: h[2] / hl };
        c = { x: 0, y: 0, z: 0 };
        reach = bounds!.radius;
      } else {
        for (let q = 0; q < result.available; q += 10) {
          const cq = centerAt(result, masses, q);
          for (const path of result.paths)
            reach = Math.max(reach, distance(path.positions[q], cq));
        }
        reach = Math.min(reach, bounds!.radius);
      }
      const n = [normal.x, normal.y, normal.z];
      const e = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const dot = e[0] * n[0] + e[1] * n[1] + e[2] * n[2];
      const u = e.map((x, a) => x - dot * n[a]);
      const ul = Math.hypot(...u);
      const w = [
        n[1] * u[2] - n[2] * u[1],
        n[2] * u[0] - n[0] * u[2],
        n[0] * u[1] - n[1] * u[0],
      ].map((x) => x / ul);
      const pts: string[] = [];
      for (let j = 0; j < 72; j++) {
        const a = (2 * Math.PI * j) / 72,
          ca = Math.cos(a) * reach,
          sa = Math.sin(a) * reach;
        const q = at({
          x: c.x + (u[0] / ul) * ca + w[0] * sa,
          y: c.y + (u[1] / ul) * ca + w[1] * sa,
          z: c.z + (u[2] / ul) * ca + w[2] * sa,
        });
        pts.push(pt(q.x, q.y));
      }
      disc = pts.join(" ");
    }
    // Far bodies first, so a nearer marker covers a farther one.
    const order = heads
      .map((v, i) => ({ i, q: at(v) }))
      .sort((a, b) => b.q.depth - a.q.depth);
    return (
      <svg
        className="garden-drawing threebody-drawing"
        viewBox={`0 0 ${page.width} ${page.height}`}
        role="img"
        aria-label="Three bodies in space and their trails"
        aria-busy={!ready || undefined}
        tabIndex={0}
        style={{ background: palette.bg, touchAction: "none" }}
        onPointerDown={(e) => {
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // A pointer the browser no longer tracks: nothing to capture.
          }
        }}
        onPointerMove={(e) => {
          const last = pointers.current.get(e.pointerId);
          if (!last) return;
          if (pointers.current.size >= 2) {
            const before = spread();
            pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
            const after = spread();
            if (before > 0 && after > 0) zoomBy(after / before);
            return;
          }
          const r = e.currentTarget.getBoundingClientRect();
          const f = (2 * Math.PI) / Math.max(r.width, 1);
          turnBy((e.clientX - last.x) * f, (e.clientY - last.y) * f);
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }}
        onPointerUp={(e) => pointers.current.delete(e.pointerId)}
        onPointerCancel={(e) => pointers.current.delete(e.pointerId)}
        onWheel={(e) => zoomBy(Math.exp(-e.deltaY / 500))}
        onKeyDown={(e) => {
          const step = 0.08;
          const moves: Record<string, [number, number]> = {
            ArrowLeft: [-step, 0],
            ArrowRight: [step, 0],
            ArrowUp: [0, -step],
            ArrowDown: [0, step],
          };
          if (moves[e.key]) {
            e.preventDefault();
            turnBy(...moves[e.key]);
          } else if (e.key === "Home") {
            e.preventDefault();
            setTurn({ yaw: shown.yaw, pitch: shown.pitch, zoom: shown.zoom });
          }
        }}
      >
        {shown.plane && (
          <polygon
            points={disc}
            fill={palette.line}
            fillOpacity={0.06}
            stroke={palette.line}
            strokeOpacity={0.25}
            strokeWidth={1}
            data-layer="plane"
          />
        )}
        {lines.map((l, i) => (
          <path
            key={`ghost-${i}`}
            d={trail(l.xy, l.kept, 0, result.available - 1)}
            fill="none"
            stroke={inks[i]}
            strokeOpacity={0.16}
            strokeWidth={1}
            strokeLinejoin="round"
            data-layer="ghost"
          />
        ))}
        {lines.map((l, i) => {
          let d = trail(l.xy, l.kept, Math.min(from, s), s);
          if (past) {
            const q = at(result.final.positions[i]);
            d += `L${pt(q.x, q.y)}`;
          }
          return (
            <path
              key={`trail-${i}`}
              d={d}
              fill="none"
              stroke={inks[i]}
              strokeWidth={1.8}
              strokeOpacity={0.85}
              strokeLinejoin="round"
              strokeLinecap="round"
              data-layer="trail"
            />
          );
        })}
        {shown.triangle && (
          <polygon
            points={heads
              .map((v) => {
                const q = at(v);
                return pt(q.x, q.y);
              })
              .join(" ")}
            fill="none"
            stroke={palette.line}
            strokeWidth={1}
            strokeDasharray="5 4"
            data-layer="triangle"
          />
        )}
        {order.map(({ i, q }) => (
          <circle
            key={i}
            cx={Math.round(q.x * 10) / 10}
            cy={Math.round(q.y * 10) / 10}
            r={markerRadius(masses[i] ?? 0.3)}
            fill={inks[i]}
            stroke={palette.bg}
            strokeWidth={1.5}
            data-body={i + 1}
          />
        ))}
      </svg>
    );
  })();

  const t = result?.terminal;
  const d = result?.diagnostics;
  const about = cases.find((c) => c.name === prepared?.name);
  const facts: [string, string][] =
    result && d && ready
      ? [
          ["Relative energy error", readout(d.energyError, 2)],
          ["Momentum change", readout(d.momentumError, 2)],
          ["Angular momentum change, relative", readout(d.angularError, 2)],
          ["Center of mass off its line", readout(d.centerError, 2)],
          [
            "Angular momentum about the center",
            `(${readout(d.angularMomentum.x, 4)}, ${readout(d.angularMomentum.y, 4)}, ${readout(d.angularMomentum.z, 4)})`,
          ],
          [
            "Farthest any body is from the history's plane",
            `${readout(d.thickness, 3)} at t = ${readout(d.thicknessTime, 4)}`,
          ],
          [
            "Closest approach",
            `${readout(d.closest, 3)} at t = ${readout(d.closestTime, 4)}`,
          ],
          [
            "Steps attempted",
            `${count(result.attempts)} (${count(result.rejected)} rejected)`,
          ],
          ["Retained", mebibytes(d.retainedBytes)],
          [
            "Prepared in the worker",
            `${readout(prepared!.prepare, 3)} ms, ${mebibytes(prepared!.bytes)} sent`,
          ],
        ]
      : [];
  return (
    <dialog
      ref={dialog}
      className="garden threebody"
      aria-labelledby="threebody-space-title"
      onCancel={(e) => {
        e.preventDefault();
        onReturn("keyboard");
      }}
      onPointerDown={quiet.onPointerDown}
      onKeyDownCapture={quiet.onKeyDownCapture}
    >
      <AppHeader theme={theme} appearance={false}>
        <button
          ref={back}
          onClick={(e) => onReturn(e.detail === 0 ? "keyboard" : "pointer")}
        >
          Return to study
        </button>
      </AppHeader>
      <div className="garden-content">
        <div className="garden-heading">
          <p className="eyebrow">
            Research preview · Newtonian gravity in space · G = 1, total mass 1
          </p>
          <h2 id="threebody-space-title">Three bodies in space</h2>
          <p>
            Three point masses pull on one another in three dimensions. Each
            history is integrated once; playback and the slider choose among its
            samples by physical time.
          </p>
        </div>
        <div className="garden-layout">
          <main>
            <div className="garden-view">
              {drawing ?? (
                <p className="garden-placeholder" role="status">
                  {error ?? "Integrating the history…"}
                </p>
              )}
            </div>
            <p className="note garden-gestures">
              Drag to turn; scroll or pinch to zoom. Keys on the drawing:
              arrows, Home.{" "}
              <button
                type="button"
                className="text-button"
                onClick={() =>
                  setTurn({
                    yaw: shown.yaw,
                    pitch: shown.pitch,
                    zoom: shown.zoom,
                  })
                }
              >
                Reset view
              </button>
            </p>
            <ul className="threebody-legend">
              {masses.map((m, i) => (
                <li key={i} data-body={i + 1}>
                  <span
                    className="threebody-swatch"
                    style={{ background: inks[i] }}
                  />
                  Body {i + 1} · mass {readout(m, 4)}
                </li>
              ))}
            </ul>
            {result && t && ready && (
              <div className="threebody-history">
                <p role="status" className="threebody-status">
                  {terminalText[t.reason]} at t = {readout(t.time, 6)}
                  {t.reason === "encounter" &&
                    ` (bodies ${t.pair[0]} and ${t.pair[1]})`}
                </p>
              </div>
            )}
            {error && ready && (
              <div className="study-error" role="alert">
                {error}
              </div>
            )}
          </main>
          <aside>
            <h3 className="garden-section threebody-first">Configuration</h3>
            <Field label="Configuration">
              <select
                value={name}
                onChange={(e) => choose(e.currentTarget.value)}
              >
                {cases.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.title}
                  </option>
                ))}
              </select>
            </Field>
            {chosen && (
              <p className="threebody-explanation">
                {presentations[chosen.name]?.explanation}
              </p>
            )}
            <h3 className="garden-section">Motion</h3>
            <div
              id="threebody-space-playback"
              className={`playback ${playing || progress > 0 ? "active" : ""}`}
              role="group"
              aria-label="Motion playback"
            >
              <div className="animation-buttons">
                <button
                  disabled={!ready && !playing}
                  onClick={() => (playing ? pause() : start())}
                >
                  {playing
                    ? "Pause motion"
                    : progress > 0 && progress < 1
                      ? "Resume motion"
                      : "Play motion"}
                </button>
                <button
                  disabled={!playing && progress === 0}
                  onClick={() => seek(0)}
                >
                  Stop motion
                </button>
              </div>
              <div className="timeline">
                <Field label="Animation progress" helpBeforeControl>
                  <ProgressSlider
                    progress={progress}
                    disabled={!ready}
                    onSeek={seek}
                  />
                </Field>
                <p
                  className="note garden-reveal-status threebody-clock"
                  aria-live="off"
                >
                  {result
                    ? `t = ${readout(time, 4)} of ${readout(end, 4)}`
                    : ""}
                </p>
              </div>
            </div>
            <div className="pair">
              <Field label="Speed">
                <input
                  type="number"
                  min={0.1}
                  max={100}
                  step="any"
                  value={shown.speed}
                  onChange={(e) => {
                    pause();
                    const v = e.currentTarget.valueAsNumber;
                    if (v > 0) setShown((s) => ({ ...s, speed: v }));
                  }}
                />
              </Field>
              <Field label="Trail">
                <select
                  value={shown.trail}
                  onChange={(e) => {
                    const trail = e.currentTarget
                      .value as Presentation["trail"];
                    setShown((s) => ({ ...s, trail }));
                  }}
                >
                  <option value="whole">Whole so far</option>
                  <option value="window">Moving window</option>
                </select>
              </Field>
            </div>
            <div className="pair">
              <Field label="Trail length">
                <input
                  type="number"
                  min={0.1}
                  max={100}
                  step="any"
                  disabled={shown.trail !== "window"}
                  value={shown.window}
                  onChange={(e) => {
                    const v = e.currentTarget.valueAsNumber;
                    if (v > 0) setShown((s) => ({ ...s, window: v }));
                  }}
                />
              </Field>
              <Field label="Frame">
                <select
                  value={shown.framing}
                  onChange={(e) => {
                    const framing = e.currentTarget.value as Framing;
                    setShown((s) => ({ ...s, framing }));
                  }}
                >
                  <option value="whole">The whole history</option>
                  <option value="close">The close dance</option>
                  <option value="pair">Around bodies 1 and 2</option>
                </select>
              </Field>
            </div>
            <label className="check">
              <input
                type="checkbox"
                checked={shown.plane}
                onChange={(e) => {
                  const plane = e.currentTarget.checked;
                  setShown((s) => ({ ...s, plane }));
                }}
              />
              The history's plane, faintly
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={shown.triangle}
                onChange={(e) => {
                  const triangle = e.currentTarget.checked;
                  setShown((s) => ({ ...s, triangle }));
                }}
              />
              Triangle between the bodies
            </label>
            <h3 className="garden-section">Evidence</h3>
            {facts.length > 0 && (
              <dl className="threebody-facts threebody-evidence">
                {facts.map(([k, v]) => (
                  <div key={k}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
            )}
            <h3 className="garden-section">About this configuration</h3>
            {about && (
              <div className="threebody-about">
                <p className="note">Source: {about.source}.</p>
                <p className="note">Periodicity: {about.periodicity}.</p>
                <p className="note">Stability: {about.stability}.</p>
                <p className="note">Observed: {about.observed}.</p>
              </div>
            )}
          </aside>
        </div>
      </div>
    </dialog>
  );
}
