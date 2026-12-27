// A lace bowl's drawing (Workshop.tsx): the prepared solid's own
// triangles under the 3D notebook's turntable (paths/viewer.ts), as the
// surface workshop draws a solid, with the solid's marks carried to its
// outside. Show turns it mouth up as it is used, or cuts it in half to
// show the hollow inside; both are presentation only, and the file always
// holds the bowl as it prints, mouth down on its lip or up on its foot.
// Where the lines stand at different heights they are inked by them, and the
// flat disk of the same settings can stand beside, turned with it (#780).
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CanvasHTMLAttributes,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { LegendEntries } from "../Legend";
import { plotPalette } from "../palette";
import { createMeshViewer, turnBasis, type Turn } from "../paths/viewer";
import { climbInk, floorInk } from "../plaque-view";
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

// The box a solid is framed by, its middle and half its diagonal, and how far
// from the middle the solid itself reaches, whichever way it turns.
function framed(v: Float64Array) {
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < v.length; i += 3)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], v[i + k]);
      hi[k] = Math.max(hi[k], v[i + k]);
    }
  const [x, y, z] = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2);
  let reach = 0;
  for (let i = 0; i < v.length; i += 3)
    reach = Math.max(reach, Math.hypot(v[i] - x, v[i + 1] - y, v[i + 2] - z));
  return {
    center: [x, y, z],
    radius: Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2,
    reach,
  };
}

type Mark = { p: number[]; r: number; kind: MarkKind };
type MarkKind = "fail" | "simplified" | "limited" | "from";

// One solid as the turntable shows it: its triangles in their inks, with its
// marks over them where they face the viewer.
function TurnedSolid({
  vertices,
  triangles,
  ink,
  marks,
  facing,
  turn: asked,
  span,
  cut,
  dark,
  scheme,
  onFail,
  children,
  ...canvasProps
}: {
  vertices: Float64Array;
  triangles: Int32Array;
  // Each triangle's part and a corner's ink by it and its vertex; none, the
  // plain solid's.
  ink?: {
    parts: Int32Array;
    at: (part: number, vertex: number) => [number, number, number];
  };
  marks: Mark[];
  // The way the solid's outside faces at a marked point.
  facing: (p: number[]) => number[];
  turn: Turn;
  // How far the larger of two solids reaches, both then drawn to one scale that
  // holds it; none, this one's own box.
  span?: number;
  cut: boolean;
  dark: boolean;
  scheme: Parameters<typeof plotPalette>[1];
  onFail: (message: string) => void;
  children?: ReactNode;
} & CanvasHTMLAttributes<HTMLCanvasElement> &
  Record<`data-${string}`, unknown>) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const viewer = useRef<ReturnType<typeof createMeshViewer> | null>(null);
  const palette = plotPalette(dark, scheme);
  useEffect(() => {
    if (!canvas.current) return;
    try {
      viewer.current = createMeshViewer(canvas.current);
    } catch (e) {
      onFail((e as Error).message);
    }
    return () => viewer.current?.dispose();
  }, []);
  useEffect(() => {
    viewer.current?.upload(
      vertices,
      triangles,
      ink?.parts ?? new Int32Array(triangles.length / 3),
      [rgb(palette.base)],
      0,
      ink && ((part, _z, vertex) => ink.at(part, vertex)),
    );
  }, [vertices, triangles, ink, dark, scheme]);
  const bounds = useMemo(() => framed(vertices), [vertices]);
  const turn = span
    ? { ...asked, zoom: (asked.zoom * bounds.radius) / span }
    : asked;
  const draw = () => {
    viewer.current?.draw(turn, rgb(palette.bg), true, undefined, cut);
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
    const basis = turnBasis(turn, true);
    const aspect = w / Math.max(1, h);
    const scale = (0.92 * turn.zoom) / bounds.radius;
    const dot = (a: number[], q: number[]) =>
      a[0] * q[0] + a[1] * q[1] + a[2] * q[2];
    for (const { p, r, kind } of marks) {
      // Cut, on the half kept.
      if (cut && p[0] * basis.back[0] + p[1] * basis.back[1] > 0) continue;
      if (dot(facing(p), basis.back) <= 0) continue;
      const q = [0, 1, 2].map((k) => p[k] - bounds.center[k]);
      const x = (dot(basis.right, q) * scale) / Math.max(aspect, 1),
        y = dot(basis.up, q) * scale * Math.min(aspect, 1);
      const X = ((x + 1) / 2) * w,
        Y = ((1 - y) / 2) * h;
      if (kind === "from") {
        g.fillStyle = palette.probe;
        g.beginPath();
        g.arc(X, Y, 5, 0, 2 * Math.PI);
        g.fill();
      } else if (kind === "fail") {
        // The derived curve's ink is a climb's own low end.
        g.strokeStyle = ink ? palette.probeTangent : palette.derived;
        g.lineWidth = 2;
        g.beginPath();
        g.arc(
          X,
          Y,
          Math.max(4, r * scale * Math.min(w, h) * 0.5),
          0,
          2 * Math.PI,
        );
        g.stroke();
      } else {
        g.fillStyle = kind === "limited" ? palette.incident : palette.probe;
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
  return (
    <div className="paths-frame lace-bowl-frame">
      <canvas
        ref={canvas}
        className="paths-canvas lace-bowl-canvas"
        role="img"
        data-triangles={triangles.length / 3}
        tabIndex={0}
        style={{ touchAction: "none" }}
        {...canvasProps}
      />
      <canvas ref={overlay} className="paths-marks" aria-hidden="true" />
      {children}
    </div>
  );
}

// A graded solid's inks (plaque-view.tsx), by how far each corner stands: from
// its low top to its high one, and the floor's below them.
function heightInk(
  s: LaceSolid,
  height: (i: number) => number,
  p: ReturnType<typeof plotPalette>,
) {
  const g = s.grade;
  if (!g) return undefined;
  const parts = new Int32Array(s.triangles.length / 3);
  const floor = s.levels.Rest + 0.05;
  for (let i = 0; i < parts.length; i++)
    parts[i] = [0, 1, 2].some((k) => height(s.triangles[3 * i + k]) > floor)
      ? 1
      : 0;
  const [ground, low, high] = [floorInk(p), climbInk(p, 0), climbInk(p, 1)].map(
    rgb,
  );
  return {
    parts,
    at: (part: number, i: number) => {
      if (!part) return ground;
      const t = Math.max(
        0,
        Math.min(1, (height(i) - g.low) / Math.max(1e-9, g.high - g.low)),
      );
      return low.map((a, k) => a + t * (high[k] - a)) as typeof low;
    },
  };
}

export function BowlView({
  solid: s,
  beside,
  stale,
  running,
  dark,
  scheme,
  show,
  reset,
}: {
  solid: LaceSolid;
  // The flat disk of the same settings, turned with it: a disk, or what to say
  // in its place while there is none.
  beside?: LaceSolid | ReactNode;
  stale: boolean;
  running: boolean;
  dark: boolean;
  scheme: Parameters<typeof plotPalette>[1];
  show: BowlShow;
  // Each change returns the turntable to its opening view.
  reset: number;
}) {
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
  const b = s.bowl;
  // Out from the hollow, whichever way up the file holds it.
  const ink = useMemo(() => {
    const v = s.vertices,
      center = b?.center ?? 0;
    return heightInk(
      s,
      (i) =>
        Math.hypot(v[3 * i], v[3 * i + 1], v[3 * i + 2] - center) - b!.inner,
      palette,
    );
  }, [s, dark, scheme]);

  const marks = useMemo(() => {
    const out: Mark[] = [];
    if (!b) return out;
    const add = (
      xyz: number[] | null | undefined,
      stride: number,
      kind: MarkKind,
    ) => {
      if (!xyz) return;
      for (let i = 0; i + 2 < xyz.length; i += stride)
        out.push({
          p: up
            ? [xyz[i], -xyz[i + 1], -xyz[i + 2]]
            : [xyz[i], xyz[i + 1], xyz[i + 2]],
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
    add(b.from, 3, "from");
    return out;
  }, [b, up]);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef(0);
  const spread = () => {
    const [a, c] = [...pointers.current.values()];
    return Math.hypot(a.x - c.x, a.y - c.y);
  };
  const zoomBy = (f: number) =>
    setTurn((t) => ({ ...t, zoom: Math.max(0.3, Math.min(12, t.zoom * f)) }));
  const lift = (e: ReactPointerEvent) => {
    pointers.current.delete(e.pointerId);
    pinch.current = 0;
  };
  // Either solid turns both.
  const turntable: CanvasHTMLAttributes<HTMLCanvasElement> = {
    onPointerDown: (e) => {
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      e.currentTarget.setPointerCapture(e.pointerId);
      if (pointers.current.size === 2) pinch.current = spread();
    },
    onPointerMove: (e) => {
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
    },
    onPointerUp: lift,
    onPointerCancel: lift,
    onWheel: (e) => zoomBy(Math.exp(-e.deltaY * 0.0015)),
    onKeyDown: (e) => {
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
    },
  };
  const disk =
    beside && typeof beside === "object" && "vertices" in beside
      ? (beside as LaceSolid)
      : undefined;
  const flatInk = useMemo(
    () => disk && heightInk(disk, (i) => disk.vertices[3 * i + 2], palette),
    [disk, dark, scheme],
  );
  const flatMarks = useMemo<Mark[]>(() => {
    const g = disk?.grade;
    return g && Math.hypot(...g.at) < disk.radius
      ? [
          {
            p: [...g.at, g.order === "up" ? g.low : g.high],
            r: 0,
            kind: "from",
          },
        ]
      : [];
  }, [disk]);
  const span = useMemo(
    () => disk && Math.max(framed(vertices).reach, framed(disk.vertices).reach),
    [disk, vertices],
  );
  const whole = (
    <TurnedSolid
      vertices={vertices}
      triangles={s.triangles}
      ink={ink}
      marks={marks}
      // The bowl's outside faces along its radius from the center.
      facing={(p) => [p[0], p[1], p[2] - (up ? 0 : (b?.center ?? 0))]}
      turn={turn}
      span={span}
      cut={show === "cut"}
      dark={dark}
      scheme={scheme}
      onFail={setViewError}
      data-stale={stale || undefined}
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
      {...turntable}
    >
      {(viewError || running) && (
        <p className="garden-placeholder">
          {viewError ?? "Preparing the solid…"}
        </p>
      )}
    </TurnedSolid>
  );
  if (!beside) return whole;
  return (
    <div className="lace-beside">
      {disk ? (
        <TurnedSolid
          vertices={disk.vertices}
          triangles={disk.triangles}
          ink={flatInk}
          marks={flatMarks}
          facing={() => [0, 0, 1]}
          turn={turn}
          span={span}
          cut={false}
          dark={dark}
          scheme={scheme}
          onFail={setViewError}
          data-stale={stale || undefined}
          data-show="disk"
          aria-label="The flat disk of the same settings"
          {...turntable}
        />
      ) : (
        <p className="garden-placeholder">{beside as ReactNode}</p>
      )}
      {whole}
    </div>
  );
}

// The bowl's marks, named beside the drawing: failing checks, features
// removed below the minimums, and sides whose slope found no room. Shown
// only when the bowl has one.
export function BowlLegend({
  solid: s,
  marked,
  dark,
  scheme,
}: {
  solid: LaceSolid;
  // The point a graded lace is read from, by name.
  marked?: string;
  dark: boolean;
  scheme: Parameters<typeof plotPalette>[1];
}) {
  const p = plotPalette(dark, scheme);
  const b = s.bowl;
  const g = s.grade;
  const entries = [
    { key: "low", shown: !!g, color: climbInk(p, 0), text: "Low" },
    { key: "high", shown: !!g, color: climbInk(p, 1), text: "High" },
    {
      key: "rest",
      shown: !!g && s.levels.Rest > 0,
      color: floorInk(p),
      text: "Floor",
    },
    {
      key: "from",
      shown: !!g && !!b?.from?.length,
      color: p.probe,
      text: marked ?? "",
    },
    {
      key: "failing",
      shown: !!b?.problems?.length || !!b?.fused?.length,
      color: g ? p.probeTangent : p.derived,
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
