// A climbing relief from the side (#768): the prepared solid's own
// triangles under a low light, where its slopes show, and one line followed
// from the curve to its center of curvature. The view, the light and the
// line followed are the workshop's alone: they never reach the request, the
// file or a link.
import { useEffect, useMemo, useRef, useState } from "react";
import { LegendEntries } from "../Legend";
import { plural, readout } from "../number-format";
import { plotPalette } from "../palette";
import { createMeshViewer, turnBasis, type Turn } from "../paths/viewer";
import { climbInk, floorInk, mix } from "../plaque-view";
import type { ClimbReport } from "./climb";
import type { PlanarSolid } from "./model";
import "../paths/paths.css";

type Scheme = Parameters<typeof plotPalette>[1];

const rgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16) / 255,
  parseInt(hex.slice(3, 5), 16) / 255,
  parseInt(hex.slice(5, 7), 16) / 255,
];
// Low enough to look across the slopes, the plaque filling the frame.
const opening: Turn = { yaw: 0.5, pitch: 0.5, zoom: 1.75 };
// Where the lamp stands when the view opens, and its height, in degrees.
const openingLight = 235;
const lampHeight = (24 * Math.PI) / 180;

// The view's state, held by the workshop so that looking from above, or at
// the back, keeps it.
export function useTilted() {
  const [turn, setTurn] = useState<Turn>(opening);
  const [light, setLight] = useState(openingLight);
  // A normal away from the axes, whose climb and crossings both show.
  const [followed, setFollowed] = useState(5);
  return {
    turn,
    setTurn,
    light,
    setLight,
    followed,
    setFollowed,
    reset: () => {
      setTurn(opening);
      setLight(openingLight);
    },
    moved: turn !== opening || light !== openingLight,
  };
}
export type Tilt = ReturnType<typeof useTilted>;

// The line followed: its place in the report, its heights along it, and
// those of its own it would have with no higher line over it.
export function followedLine(r: ClimbReport, followed: number) {
  const lines = r.lines ?? [];
  if (!lines.length || !r.profiles) return undefined;
  const index = Math.min(followed, lines.length - 1);
  const n = r.profiles.length / lines.length;
  const line = lines[index];
  const role = r.roles.find((x) => x.role === line.role)!;
  return {
    line,
    index,
    count: lines.length,
    heights: r.profiles.subarray(index * n, (index + 1) * n),
    from: role.from,
    to: role.to,
  };
}

export function TiltedRelief({
  solid,
  tilt,
  stale,
  busy,
  dark,
  scheme,
  onFail,
}: {
  solid: PlanarSolid;
  tilt: Tilt;
  stale: boolean;
  busy: boolean;
  dark: boolean;
  scheme: Scheme;
  onFail: (message: string) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewer = useRef<ReturnType<typeof createMeshViewer> | null>(null);
  // The frame's width over its height, for what is drawn over it.
  const [aspect, setAspect] = useState(4 / 3);
  const { turn, setTurn, light } = tilt;
  const climb = solid.climb!;
  const p = plotPalette(dark, scheme);
  useEffect(() => {
    const c = canvas.current!;
    try {
      viewer.current = createMeshViewer(c);
    } catch (e) {
      onFail((e as Error).message);
    }
    return () => {
      viewer.current?.dispose();
      viewer.current = null;
      // A browser keeps few contexts at once: give this one back.
      c.getContext("webgl")?.getExtension("WEBGL_lose_context")?.loseContext();
    };
  }, []);
  const draw = () => {
    const b = (light * Math.PI) / 180;
    viewer.current?.draw(turn, rgb(p.bg), true, undefined, false, [
      Math.cos(b) * Math.cos(lampHeight),
      Math.sin(b) * Math.cos(lampHeight),
      Math.sin(lampHeight),
    ]);
  };
  useEffect(() => {
    const { vertices: v, triangles: t } = solid;
    const floor = solid.levels.Rest + 1e-6;
    const parts = new Int32Array(t.length / 3);
    for (let i = 0; i < parts.length; i++)
      parts[i] =
        Math.max(
          v[3 * t[3 * i] + 2],
          v[3 * t[3 * i + 1] + 2],
          v[3 * t[3 * i + 2] + 2],
        ) > floor
          ? 1
          : 0;
    const [ground, low, high] = [
      rgb(floorInk(p)),
      rgb(climbInk(p, 0)),
      rgb(climbInk(p, 1)),
    ];
    viewer.current?.upload(v, t, parts, [ground, low], 0, (part, z) => {
      if (!part) return ground;
      const s = Math.max(
        0,
        Math.min(1, (z - climb.low) / (climb.high - climb.low)),
      );
      return low.map((a, k) => a + s * (high[k] - a)) as typeof low;
    });
  }, [solid, dark, scheme]);
  const redraw = useRef(draw);
  redraw.current = draw;
  useEffect(draw);
  useEffect(() => {
    const c = canvas.current!;
    const size = new ResizeObserver(() => {
      setAspect(c.clientWidth / Math.max(1, c.clientHeight));
      redraw.current();
    });
    size.observe(c);
    return () => size.disconnect();
  }, []);

  // The followed line over the drawing, at the surface's own height, as the
  // viewer projects it: about the center of the solid's box.
  const followed = followedLine(climb, tilt.followed);
  const path = useMemo(() => {
    if (!followed) return "";
    const { min, max } = solid.mesh;
    const c = [0, 1, 2].map((k) => (min[k] + max[k]) / 2);
    const radius =
      Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2;
    const basis = turnBasis(turn, true);
    const scale = (0.92 * turn.zoom) / radius;
    const { from, to } = followed.line;
    const n = followed.heights.length - 1;
    let on = false,
      d = "";
    followed.heights.forEach((z, i) => {
      if (!z) {
        on = false;
        return;
      }
      const q = [
        from[0] + (i / n) * (to[0] - from[0]) - c[0],
        from[1] + (i / n) * (to[1] - from[1]) - c[1],
        z - c[2],
      ];
      const dot = (a: number[]) => a[0] * q[0] + a[1] * q[1] + a[2] * q[2];
      const x = (dot(basis.right) * scale) / Math.max(aspect, 1),
        y = dot(basis.up) * scale * Math.min(aspect, 1);
      d += `${on ? "L" : "M"}${50 * (x + 1)} ${50 * (1 - y)}`;
      on = true;
    });
    return d;
  }, [solid, turn, tilt.followed, aspect]);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef(0);
  const spread = () => {
    const [a, b] = [...pointers.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const zoomBy = (f: number) =>
    setTurn((t) => ({ ...t, zoom: Math.max(0.3, Math.min(16, t.zoom * f)) }));
  // From just above the bed to straight above.
  const pitched = (v: number) => Math.max(0.05, Math.min(1.55, v));
  const release = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    pinch.current = 0;
  };
  return (
    <div className="paths-frame relief-tilted">
      <canvas
        ref={canvas}
        id="relief-artwork"
        className="paths-canvas"
        role="img"
        aria-busy={busy}
        aria-label={
          stale
            ? "The relief last prepared, tilted, before the settings changed"
            : "The prepared relief, tilted under a low light"
        }
        data-stale={stale || undefined}
        data-triangles={solid.triangles.length / 3}
        tabIndex={0}
        style={{ touchAction: "none" }}
        onPointerDown={(e) => {
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          e.currentTarget.setPointerCapture(e.pointerId);
          if (pointers.current.size === 2) pinch.current = spread();
        }}
        onPointerMove={(e) => {
          const was = pointers.current.get(e.pointerId);
          if (!was) return;
          const now = { x: e.clientX, y: e.clientY };
          pointers.current.set(e.pointerId, now);
          if (pointers.current.size === 2) {
            const d = spread();
            if (pinch.current > 0) zoomBy(d / pinch.current);
            pinch.current = d;
            return;
          }
          setTurn((t) => ({
            ...t,
            yaw: t.yaw - (now.x - was.x) * 0.01,
            pitch: pitched(t.pitch + (now.y - was.y) * 0.01),
          }));
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onWheel={(e) => zoomBy(Math.exp(-e.deltaY * 0.0015))}
        onKeyDown={(e) => {
          const by: Record<string, [number, number]> = {
            ArrowLeft: [0.1, 0],
            ArrowRight: [-0.1, 0],
            ArrowUp: [0, 0.1],
            ArrowDown: [0, -0.1],
          };
          const m = by[e.key];
          if (m)
            setTurn((t) => ({
              ...t,
              yaw: t.yaw + m[0],
              pitch: pitched(t.pitch + m[1]),
            }));
          else if (e.key === "+" || e.key === "=") zoomBy(1.2);
          else if (e.key === "-") zoomBy(1 / 1.2);
          else if (e.key === "Home") setTurn(opening);
          else return;
          e.preventDefault();
        }}
      />
      <svg
        className="paths-marks relief-followed"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path
          d={path}
          fill="none"
          stroke={p.probe}
          strokeWidth={2.5}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </div>
  );
}

// The tilted view's controls and the line followed: its climb in section,
// the surface along it filled and its own height stroked.
export function TiltedControls({
  solid,
  tilt,
  dark,
  scheme,
}: {
  solid: PlanarSolid;
  tilt: Tilt;
  dark: boolean;
  scheme: Scheme;
}) {
  const p = plotPalette(dark, scheme);
  const climb = solid.climb!;
  const f = followedLine(climb, tilt.followed);
  const mm = (v: number) => `${readout(v, 3)} mm`;
  return (
    <>
      <ClimbLegend dark={dark} scheme={scheme} followed={!!f} />
      <div className="relief-sliders">
        <button type="button" disabled={!tilt.moved} onClick={tilt.reset}>
          Reset view
        </button>
        <label>
          <span>Light from</span>
          <input
            type="range"
            min={0}
            max={359}
            step={1}
            value={tilt.light}
            aria-valuetext={`${readout(tilt.light)} degrees`}
            onChange={(e) => tilt.setLight(e.currentTarget.valueAsNumber)}
          />
        </label>
        {f && f.count > 1 && (
          <label>
            <span>Follow a normal</span>
            <input
              type="range"
              min={1}
              max={f.count}
              step={1}
              value={f.index + 1}
              aria-valuetext={`normal ${f.index + 1} of ${f.count}`}
              onChange={(e) =>
                tilt.setFollowed(e.currentTarget.valueAsNumber - 1)
              }
            />
          </label>
        )}
      </div>
      {f && (
        <>
          <ClimbSection
            heights={f.heights}
            from={f.from}
            to={f.to}
            fill={mix(p.line, p.bg, 0.45)}
            ink={p.probe}
          />
          <p className="note" data-testid="followed-normal">
            Normal {f.index + 1} of {f.count} runs {mm(f.line.length)} from the
            curve to its center of curvature, from {mm(f.from)} to {mm(f.to)}{" "}
            high.{" "}
            {f.heights.every((z) => !z)
              ? "It lies outside the disk."
              : f.line.shown === 0
                ? "Higher lines cover all of it."
                : f.line.shown === 1
                  ? "No higher line crosses it."
                  : `Higher lines cover ${readout(100 * (1 - f.line.shown), 2)}% of it.`}
            {climb.omitted
              ? ` ${plural(climb.omitted, "more normal")} ${climb.omitted === 1 ? "is" : "are"} drawn but not listed.`
              : ""}
          </p>
        </>
      )}
    </>
  );
}

// The tilted view's inks.
function ClimbLegend({
  dark,
  scheme,
  followed,
}: {
  dark: boolean;
  scheme: Scheme;
  followed: boolean;
}) {
  const p = plotPalette(dark, scheme);
  const entry = (key: string, color: string, name: string, shown = true) => ({
    key,
    shown,
    content: (
      <>
        <span
          className="base-dot"
          style={{ background: color, borderColor: color }}
        />
        {name}
      </>
    ),
  });
  return (
    <div className="legend garden-legend">
      <LegendEntries
        entries={[
          entry("low", climbInk(p, 0), "Low"),
          entry("high", climbInk(p, 1), "High"),
          entry("rest", floorInk(p), "Floor"),
          entry("followed", p.probe, "Normal followed", followed),
        ]}
      />
    </div>
  );
}

// Heights are drawn larger than lengths, from the bed up.
function ClimbSection({
  heights,
  from,
  to,
  fill,
  ink,
}: {
  heights: Float64Array;
  from: number;
  to: number;
  fill: string;
  ink: string;
}) {
  const n = heights.length - 1;
  const Y = (z: number) => 100 - (96 * z) / to;
  let d = "M0 100";
  heights.forEach((z, i) => {
    d += `L${(1000 * i) / n} ${Y(z)}`;
  });
  return (
    <svg
      className="relief-section"
      viewBox="0 0 1000 100"
      preserveAspectRatio="none"
      role="img"
      aria-label="The normal's own climb over the surface along it, from the curve to its center of curvature"
    >
      <path fill={fill} d={`${d}L1000 100Z`} />
      <path
        fill="none"
        stroke={ink}
        strokeWidth={2}
        vectorEffect="non-scaling-stroke"
        d={`M0 ${Y(from)}L1000 ${Y(to)}`}
      />
    </svg>
  );
}
