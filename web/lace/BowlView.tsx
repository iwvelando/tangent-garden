// A lace bowl's drawing (Workshop.tsx): the prepared solid's own
// triangles under the 3D notebook's turntable (paths/viewer.ts), as the
// surface workshop draws a solid, with the solid's marks carried to its
// outside. Show turns it mouth up as it is used, or cuts it in half to
// show the hollow inside; both are presentation only, and the file always
// holds the bowl as it prints, mouth down on its lip or up on its foot.
import { useEffect, useMemo, useRef, useState } from "react";
import { LegendEntries } from "../Legend";
import { plotPalette } from "../palette";
import { createMeshViewer, turnBasis, type Turn } from "../paths/viewer";
import type { LaceSolid } from "./physical";

export type BowlShow = "printed" | "use" | "cut";

const opening: Turn = { yaw: 0.6, pitch: 0.45, zoom: 1 };

const rgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16) / 255,
  parseInt(hex.slice(3, 5), 16) / 255,
  parseInt(hex.slice(5, 7), 16) / 255,
];

// Mouth up: a half turn about the x axis, (x, y, z) → (x, −y, −z), a
// rotation, so faces keep facing out.
const turned = (v: Float64Array | number[]) => {
  const out = new Float64Array(v.length);
  for (let i = 0; i < v.length; i += 3) {
    out[i] = v[i];
    out[i + 1] = -v[i + 1];
    out[i + 2] = -v[i + 2];
  }
  return out;
};

export function BowlView({
  solid: s,
  stale,
  running,
  dark,
  scheme,
  show,
  reset,
}: {
  solid: LaceSolid;
  stale: boolean;
  running: boolean;
  dark: boolean;
  scheme: Parameters<typeof plotPalette>[1];
  show: BowlShow;
  // Each change returns the turntable to its opening view.
  reset: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const viewer = useRef<ReturnType<typeof createMeshViewer> | null>(null);
  const [viewError, setViewError] = useState<string>();
  const [turn, setTurn] = useState<Turn>(opening);
  const palette = plotPalette(dark, scheme);
  useEffect(() => setTurn(opening), [reset]);
  // Cut, a lower view shows the wall's thickness along the section.
  useEffect(() => {
    if (show === "cut") setTurn((t) => ({ ...t, pitch: 0.15 }));
  }, [show]);
  // In use, and cut to show the hollow inside, the bowl stands mouth up;
  // as printed, as the file holds it. A bowl printed on its foot is held
  // mouth up already, so only a mouth-down file is turned.
  const fileUp = s.bowl?.stand === "foot";
  const up = show !== "printed" && !fileUp;
  const vertices = useMemo(
    () => (up ? turned(s.vertices) : s.vertices),
    [s, up],
  );
  useEffect(() => {
    if (!canvas.current) return;
    try {
      viewer.current = createMeshViewer(canvas.current);
    } catch (e) {
      setViewError((e as Error).message);
    }
    return () => viewer.current?.dispose();
  }, []);
  useEffect(() => {
    viewer.current?.upload(
      vertices,
      s.triangles,
      new Int32Array(s.triangles.length / 3),
      [rgb(palette.base)],
    );
  }, [vertices, s, dark, scheme]);

  // The marks, projected as the viewer projects, on the side facing the
  // viewer and, cut, on the half kept.
  const b = s.bowl;
  const marks = useMemo(() => {
    if (!b) return [];
    type Mark = "fail" | "simplified" | "limited";
    const out: { p: number[]; r: number; kind: Mark }[] = [];
    const add = (
      xyz: number[] | null | undefined,
      stride: number,
      kind: Mark,
    ) => {
      if (!xyz) return;
      for (let i = 0; i + 2 < xyz.length; i += stride)
        out.push({
          p: [xyz[i], xyz[i + 1], xyz[i + 2]],
          r: stride === 4 ? xyz[i + 3] : 0,
          kind,
        });
    };
    // Narrow wedge corners stay a note in the report: on the bowl they
    // would outline every star.
    add(b.problems, 4, "fail");
    add(b.fused, 3, "fail");
    add(b.simplified, 3, "simplified");
    add(b.limited, 3, "limited");
    return out;
  }, [b]);
  const draw = () => {
    viewer.current?.draw(
      turn,
      rgb(palette.bg),
      true,
      undefined,
      show === "cut",
    );
    const c = overlay.current;
    if (!c) return;
    const w = c.clientWidth,
      h = c.clientHeight,
      ratio = window.devicePixelRatio || 1;
    c.width = Math.round(w * ratio);
    c.height = Math.round(h * ratio);
    const g = c.getContext("2d");
    if (!g) return;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, w, h);
    if (!marks.length) return;
    const v = vertices;
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < v.length; i += 3)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], v[i + k]);
        hi[k] = Math.max(hi[k], v[i + k]);
      }
    const center = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2);
    const radius = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2;
    const basis = turnBasis(turn, true);
    const aspect = w / Math.max(1, h);
    const scale = (0.92 * turn.zoom) / radius;
    const dot = (a: number[], q: number[]) =>
      a[0] * q[0] + a[1] * q[1] + a[2] * q[2];
    for (const m of marks) {
      const p = up ? [m.p[0], -m.p[1], -m.p[2]] : m.p;
      if (show === "cut" && p[0] * basis.back[0] + p[1] * basis.back[1] > 0)
        continue;
      // The bowl's outside faces along its radius from the center.
      if (dot(p, basis.back) <= 0) continue;
      const q = [0, 1, 2].map((k) => p[k] - center[k]);
      const x = (dot(basis.right, q) * scale) / Math.max(aspect, 1),
        y = dot(basis.up, q) * scale * Math.min(aspect, 1);
      const X = ((x + 1) / 2) * w,
        Y = ((1 - y) / 2) * h;
      if (m.kind === "fail") {
        g.strokeStyle = palette.derived;
        g.lineWidth = 2;
        g.beginPath();
        g.arc(
          X,
          Y,
          Math.max(4, m.r * scale * Math.min(w, h) * 0.5),
          0,
          2 * Math.PI,
        );
        g.stroke();
      } else {
        g.fillStyle = m.kind === "limited" ? palette.incident : palette.probe;
        g.fillRect(X - 1, Y - 1, 2, 2);
      }
    }
  };
  // After the upload above, so a new solid is drawn at once.
  useEffect(draw);
  useEffect(() => {
    window.addEventListener("resize", draw);
    return () => window.removeEventListener("resize", draw);
  });

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef(0);
  const spread = () => {
    const [a, c] = [...pointers.current.values()];
    return Math.hypot(a.x - c.x, a.y - c.y);
  };
  const zoomBy = (f: number) =>
    setTurn((t) => ({ ...t, zoom: Math.max(0.3, Math.min(12, t.zoom * f)) }));
  return (
    <div className="paths-frame lace-bowl-frame">
      <canvas
        ref={canvas}
        className="paths-canvas lace-bowl-canvas"
        role="img"
        data-stale={stale || undefined}
        data-triangles={s.triangles.length / 3}
        data-show={show}
        aria-label={
          (stale
            ? "The bowl last prepared, before the settings changed"
            : "The prepared bowl") +
          (show === "use"
            ? ", mouth up"
            : show === "cut"
              ? ", cut in half"
              : fileUp
                ? ", mouth up on its foot as it prints"
                : ", mouth down as it prints")
        }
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
            pitch: Math.max(
              -1.55,
              Math.min(1.55, t.pitch + (now.y - was.y) * 0.01),
            ),
          }));
        }}
        onPointerUp={(e) => {
          pointers.current.delete(e.pointerId);
          pinch.current = 0;
        }}
        onPointerCancel={(e) => {
          pointers.current.delete(e.pointerId);
          pinch.current = 0;
        }}
        onWheel={(e) => zoomBy(Math.exp(-e.deltaY * 0.0015))}
        onKeyDown={(e) => {
          const step = 0.1;
          const map: Record<string, Partial<Turn>> = {
            ArrowLeft: { yaw: turn.yaw + step },
            ArrowRight: { yaw: turn.yaw - step },
            ArrowUp: { pitch: Math.min(1.55, turn.pitch + step) },
            ArrowDown: { pitch: Math.max(-1.55, turn.pitch - step) },
            Home: opening,
          };
          if (map[e.key]) {
            e.preventDefault();
            setTurn((t) => ({ ...t, ...map[e.key] }));
          } else if (e.key === "+" || e.key === "=") {
            e.preventDefault();
            zoomBy(1.2);
          } else if (e.key === "-") {
            e.preventDefault();
            zoomBy(1 / 1.2);
          }
        }}
      />
      <canvas ref={overlay} className="paths-marks" aria-hidden="true" />
      {(viewError || running) && (
        <p className="garden-placeholder">
          {viewError ?? "Preparing the solid…"}
        </p>
      )}
    </div>
  );
}

// The bowl's marks, named beside the drawing: failing checks, features
// removed below the minimums, and sides whose slope found no room. Shown
// only when the bowl has one.
export function BowlLegend({
  solid: s,
  dark,
  scheme,
}: {
  solid: LaceSolid;
  dark: boolean;
  scheme: Parameters<typeof plotPalette>[1];
}) {
  const p = plotPalette(dark, scheme);
  const b = s.bowl;
  const entries = [
    {
      key: "failing",
      shown: !!b?.problems?.length || !!b?.fused?.length,
      color: p.derived,
      text: "Failing",
    },
    {
      key: "simplified",
      shown: !!b?.simplified?.length,
      color: p.probe,
      text: "Simplified",
    },
    {
      key: "limited",
      shown: !!b?.limited?.length,
      color: p.incident,
      text: "Still overhangs",
    },
  ];
  if (!entries.some((e) => e.shown)) return null;
  return (
    <div className="legend garden-legend lace-bowl-legend">
      <LegendEntries
        entries={entries.map((e) => ({
          key: e.key,
          shown: e.shown,
          content: (
            <>
              <span
                className="base-dot"
                style={{ background: e.color, borderColor: e.color }}
              />
              {e.text}
            </>
          ),
        }))}
      />
    </div>
  );
}
