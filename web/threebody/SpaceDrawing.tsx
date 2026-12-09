// Three bodies in space, drawn: the history's samples seen through the 3D
// notebook's orthographic turntable (web/spatial/scene.ts's camera and
// project), as SVG geometry only, so the live drawing, thumbnails, stills
// and movies are one drawing. The camera never touches the history: it
// only chooses how samples are projected.
import { useEffect, useMemo, useRef, type KeyboardEvent } from "react";
import type { ColorScheme } from "../color-schemes";
import { createGesture } from "../gestures";
import { svgStroke, type LineWeight } from "../line-weight";
import { plotPalette } from "../palette";
import { camera, project, type Camera } from "../spatial/scene";
import type { Vec3 } from "../spatial/types";
import { zoomAbout } from "../spatial/zoom";
import { mostLiveSteps, Trails } from "./Trails";
import { heads, pathText, stepsOf, vectorsAt, type PageMap } from "./kept";
import { bodyInks, closeRadius, markerRadius } from "./Drawing";
import { pastSamples, sampleAt, threeBodyPage, type Trail } from "./model";
import { spaceLimits, type SpaceFraming, type SpaceView } from "./space-model";
import type { SpatialPrepared } from "./spatial";

const { width, height } = threeBodyPage;

// A history's frame, fixed for the history: the center and radius every
// view turns about and is scaled by, and whether it follows the center of
// mass of bodies 1 and 2 (then positions are measured from it at each
// moment). The whole history fits every sample and the final state; the
// close dance the samples whose bodies are all within 2 of that moment's
// center of mass (or every sample, if there are none); the pair frame
// bodies 1 and 2 about their own center of mass.
export type SpaceFrame = { center: Vec3; radius: number; follow: boolean };

const distance = (a: Vec3, b: Vec3) =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
// The positions at sample or kept step k, or the final state's for k < 0.
function positionsAt(h: SpatialPrepared, k: number): Vec3[] {
  if (k < 0) return h.final.positions;
  if (!h.kept) return h.paths.map((p) => p.positions[k]);
  const { data, stride } = stepsOf(h),
    o = k * stride + 1;
  return [0, 3, 6].map((q) => ({
    x: data[o + q],
    y: data[o + q + 1],
    z: data[o + q + 2],
  }));
}
function centerOf(rs: readonly Vec3[], masses: readonly number[], n = 3) {
  let m = 0;
  const c = { x: 0, y: 0, z: 0 };
  for (let i = 0; i < n; i++) {
    m += masses[i];
    c.x += masses[i] * rs[i].x;
    c.y += masses[i] * rs[i].y;
    c.z += masses[i] * rs[i].z;
  }
  return { x: c.x / m, y: c.y / m, z: c.z / m };
}
// Where the frame's positions are measured from at sample k (k < 0, the
// final state): the pair's center of mass when the frame follows it.
export function originAt(
  h: SpatialPrepared,
  masses: readonly number[],
  follow: boolean,
  k: number,
): Vec3 {
  return follow ? centerOf(positionsAt(h, k), masses, 2) : { x: 0, y: 0, z: 0 };
}
export function spaceFrameOf(
  h: SpatialPrepared,
  masses: readonly number[],
  framing: SpaceFraming,
): SpaceFrame {
  const follow = framing === "pair";
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  const take = (v: Vec3, o: Vec3) => {
    const c = [v.x - o.x, v.y - o.y, v.z - o.z];
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], c[a]);
      hi[a] = Math.max(hi[a], c[a]);
    }
  };
  const zero = { x: 0, y: 0, z: 0 };
  if (framing === "close")
    for (let k = 0; k < h.available; k++) {
      const rs = positionsAt(h, k),
        c = centerOf(rs, masses);
      if (rs.every((r) => distance(r, c) <= closeRadius))
        rs.forEach((r) => take(r, zero));
    }
  if (follow)
    for (let k = -1; k < h.available; k++) {
      const rs = positionsAt(h, k),
        o = originAt(h, masses, true, k);
      take(rs[0], o);
      take(rs[1], o);
    }
  if (!(hi[0] >= lo[0])) {
    for (let k = -1; k < h.available; k++)
      positionsAt(h, k).forEach((r) => take(r, zero));
  }
  return {
    center: {
      x: (lo[0] + hi[0]) / 2,
      y: (lo[1] + hi[1]) / 2,
      z: (lo[2] + hi[2]) / 2,
    },
    radius: Math.max(
      1e-6,
      Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2,
    ),
    follow,
  };
}

// The turntable for a frame and view, on the drawing's page.
export const spaceCamera = (f: SpaceFrame, v: SpaceView): Camera =>
  camera({ ...v, center: f.center, radius: f.radius }, threeBodyPage);
// A point measured from the frame's origin, on the page: x right, y down,
// and its depth, smaller nearer.
export const onSpacePage = (k: Camera, r: Vec3, o: Vec3) =>
  project(k, { x: r.x - o.x, y: r.y - o.y, z: r.z - o.z });

// Each body's samples on the page for one camera, and the samples a
// polyline within half a page unit of the full one keeps: each kept sample
// is at least that far from the last kept, and the last is always kept. A
// trail joins the kept samples between its ends and ends at the shown
// sample itself.
export type SpaceGeometry = {
  xy: Float32Array[];
  depth: Float32Array[];
  kept: Int32Array[];
  // The final state on the page, past the last sample or not.
  final: { x: number; y: number; depth: number }[];
  // The frame's origin at each sample, which a pair frame moves.
  origins?: Vec3[];
};
const step = 0.5;
export function spaceGeometryOf(
  h: SpatialPrepared,
  masses: readonly number[],
  f: SpaceFrame,
  v: SpaceView,
): SpaceGeometry {
  const k = spaceCamera(f, v),
    n = h.available;
  const origins = f.follow
    ? Array.from({ length: n }, (_, s) => originAt(h, masses, true, s))
    : undefined;
  const zero = { x: 0, y: 0, z: 0 };
  const xy: Float32Array[] = [],
    depth: Float32Array[] = [],
    kept: Int32Array[] = [];
  h.paths.forEach((path) => {
    const p = new Float32Array(2 * n),
      d = new Float32Array(n),
      keep: number[] = [];
    let lx = Infinity,
      ly = Infinity;
    for (let s = 0; s < n; s++) {
      const q = onSpacePage(k, path.positions[s], origins?.[s] ?? zero);
      p[2 * s] = q.x;
      p[2 * s + 1] = q.y;
      d[s] = q.depth;
      if (Math.hypot(q.x - lx, q.y - ly) >= step || s === n - 1) {
        keep.push(s);
        lx = q.x;
        ly = q.y;
      }
    }
    xy.push(p);
    depth.push(d);
    kept.push(Int32Array.from(keep));
  });
  const o = originAt(h, masses, f.follow, -1);
  const final = h.final.positions.map((r) => onSpacePage(k, r, o));
  return { xy, depth, kept, final, ...(origins && { origins }) };
}

// The same for a drawing to keep; a long history keeps its own.
export const spaceDrawnOnce = (
  h: SpatialPrepared,
  masses: readonly number[],
  f: SpaceFrame,
  v: SpaceView,
) => (h.kept ? undefined : spaceGeometryOf(h, masses, f, v));
// The turntable as a map: its orthographic projection is linear.
export function pageMap(
  k: Camera,
  f: SpaceFrame,
  zoom: number,
  masses: readonly number[],
): PageMap {
  const o = project(k, { x: 0, y: 0, z: 0 }),
    x = project(k, { x: 1, y: 0, z: 0 }),
    y = project(k, { x: 0, y: 1, z: 0 }),
    z = project(k, { x: 0, y: 0, z: 1 });
  const pair = masses[0] + masses[1];
  return {
    m: [x.x - o.x, y.x - o.x, z.x - o.x, x.y - o.y, y.y - o.y, z.y - o.y],
    x: o.x,
    y: o.y,
    scale: (zoom * Math.min(width, height)) / (2.32 * f.radius),
    ...(f.follow && { follow: [masses[0] / pair, masses[1] / pair] }),
  };
}
// The span of a long history's trail.
function trailSpan(p: SpaceDrawingProps) {
  const to = Math.min(p.time, p.history.final.time);
  return { from: p.trail === "whole" ? 0 : Math.max(0, to - p.window), to };
}
// What a long history draws: its whole path, faintly when asked for; its
// trail; and where its bodies are, and how deep.
function longArt(p: SpaceDrawingProps, k: Camera) {
  const h = p.history,
    steps = stepsOf(h),
    map = pageMap(k, p.frame, p.view.zoom, p.masses),
    { from, to } = trailSpan(p);
  const rs = vectorsAt<Vec3>(steps, to).positions;
  const origin = p.frame.follow
    ? centerOf(rs, p.masses, 2)
    : { x: 0, y: 0, z: 0 };
  return {
    whole: (i: number) => pathText(steps, map, i, 0, h.final.time),
    trail: (i: number) => pathText(steps, map, i, from, to),
    heads: heads(steps, map, to).map((q, i) => ({
      ...q,
      depth: onSpacePage(k, rs[i], origin).depth,
    })),
  };
}
// A sampled history's whole path, trail and bodies.
function sampledArt(p: SpaceDrawingProps) {
  const h = p.history,
    g = p.geometry ?? spaceGeometryOf(h, p.masses, p.frame, p.view);
  const s = sampleAt(h, p.time);
  const past = spaceShownState(h, p.time).sample === "final";
  const from =
    p.trail === "whole" ? 0 : Math.max(0, sampleAt(h, p.time - p.window));
  return {
    whole: (i: number) =>
      pathBetween(g, i, 0, Math.max(0, h.available - 1), pastSamples(h)),
    trail: (i: number) => pathBetween(g, i, from, s, past),
    heads: h.paths.map((_, i) =>
      past
        ? g.final[i]
        : { x: g.xy[i][2 * s], y: g.xy[i][2 * s + 1], depth: g.depth[i][s] },
    ),
  };
}

const fixed = (v: number) => Math.round(v * 100) / 100;
const pt = (x: number, y: number) => `${fixed(x)} ${fixed(y)}`;
function lower(kept: Int32Array, i: number) {
  let lo = 0,
    hi = kept.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (kept[mid] < i) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
// A body's polyline from sample `from` to sample `to` through the kept
// samples between them, and on to the final state when asked.
function pathBetween(
  g: SpaceGeometry,
  body: number,
  from: number,
  to: number,
  tail: boolean,
) {
  const xy = g.xy[body],
    kept = g.kept[body];
  const parts = [pt(xy[2 * from], xy[2 * from + 1])];
  for (let j = lower(kept, from + 1); j < kept.length && kept[j] < to; j++)
    parts.push(pt(xy[2 * kept[j]], xy[2 * kept[j] + 1]));
  if (to > from) parts.push(pt(xy[2 * to], xy[2 * to + 1]));
  if (tail) parts.push(pt(g.final[body].x, g.final[body].y));
  return "M" + parts.join("L");
}

// The state drawn at physical time t: the sample at or before it, or the
// terminal state once t reaches a terminal that lies past the last sample.
// A long history's is its state at t itself, or its last.
export function spaceShownState(h: SpatialPrepared, t: number) {
  if (h.kept) {
    const time = Math.min(t, h.final.time);
    return {
      time,
      sample: sampleAt(h, time),
      ...vectorsAt<Vec3>(stepsOf(h), time),
    };
  }
  if (pastSamples(h) && t >= h.final.time)
    return {
      time: h.final.time,
      sample: "final" as const,
      positions: h.final.positions,
      velocities: h.final.velocities,
    };
  const k = sampleAt(h, t);
  return {
    time: h.times[k],
    sample: k,
    positions: h.paths.map((path) => path.positions[k]),
    velocities: h.paths.map((path) => path.velocities[k]),
  };
}

// The disc drawn for the plane: the history's best-fit plane through the
// shown moment's center of mass, or, following the pair, the plane of the
// pair's starting orbit through the frame's origin; its radius the frame's.
// None when the plane has no defined normal.
export function planeDisc(
  h: SpatialPrepared,
  masses: readonly number[],
  f: SpaceFrame,
  t: number,
): { center: Vec3; normal: Vec3; radius: number } | undefined {
  let normal: Vec3, center: Vec3;
  if (f.follow) {
    const { positions: r, velocities: v } = spaceShownState(h, 0);
    normal = cross(minus(r[0], r[1]), minus(v[0], v[1]));
    center = { x: 0, y: 0, z: 0 };
  } else {
    normal = h.diagnostics.plane.normal;
    center = centerOf(spaceShownState(h, t).positions, masses);
  }
  const n = Math.hypot(normal.x, normal.y, normal.z);
  if (!(n > 0)) return undefined;
  return {
    center,
    normal: { x: normal.x / n, y: normal.y / n, z: normal.z / n },
    radius: f.radius,
  };
}
const minus = (a: Vec3, b: Vec3) => ({
  x: a.x - b.x,
  y: a.y - b.y,
  z: a.z - b.z,
});
const cross = (a: Vec3, b: Vec3) => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
function discOutline(
  k: Camera,
  d: { center: Vec3; normal: Vec3; radius: number },
) {
  const n = d.normal;
  // Any direction not along the normal, made perpendicular to it.
  const a = Math.abs(n.x) < 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
  const u0 = cross(n, a),
    ul = Math.hypot(u0.x, u0.y, u0.z);
  const u = { x: u0.x / ul, y: u0.y / ul, z: u0.z / ul },
    w = cross(n, u);
  const points: string[] = [];
  for (let j = 0; j < 72; j++) {
    const th = (2 * Math.PI * j) / 72,
      c = Math.cos(th) * d.radius,
      s = Math.sin(th) * d.radius;
    const q = project(k, {
      x: d.center.x + c * u.x + s * w.x,
      y: d.center.y + c * u.y + s * w.y,
      z: d.center.z + c * u.z + s * w.z,
    });
    points.push(pt(q.x, q.y));
  }
  return points.join(" ");
}

export type SpaceDrawingProps = {
  history: SpatialPrepared;
  masses: readonly number[];
  frame: SpaceFrame;
  // The physical time shown, from 0 to the history's last time.
  time: number;
  trail: Trail;
  window: number;
  ghost: boolean;
  triangle: boolean;
  plane: boolean;
  // The camera drawn: the manual one, or the motion's (see shownView).
  view: SpaceView;
  dark: boolean;
  scheme: ColorScheme;
  weight: LineWeight;
  // The projected paths for the frame and view; computed when absent.
  geometry?: SpaceGeometry;
  // Only what is drawn under or over canvases that hold the paths
  // (Trails.tsx): the plane, or the triangle and the bodies.
  part?: "under" | "over";
};

// The bodies alone: the faint plane, each body's faint whole history, its
// trail to the shown moment and its marker, sized by mass, in its own ink,
// drawn farthest first, and the optional triangle joining the three.
// Samples are chosen by physical time and never interpolated, and past the
// last sample only the terminal state is drawn; a long history is drawn by
// its cubics. No text.
function Art(p: SpaceDrawingProps & { clip?: string }) {
  const palette = plotPalette(p.dark, p.scheme),
    stroke = svgStroke(p.weight),
    inks = bodyInks(palette);
  const h = p.history;
  const k = spaceCamera(p.frame, p.view);
  const art = h.kept ? longArt(p, k) : sampledArt(p);
  const heads = art.heads;
  const disc =
    p.plane && p.part !== "over" && planeDisc(h, p.masses, p.frame, p.time);
  const order = [0, 1, 2].sort((a, b) => heads[b].depth - heads[a].depth);
  return (
    <>
      {p.clip && (
        <defs>
          <clipPath id={p.clip}>
            <rect width={width} height={height} />
          </clipPath>
        </defs>
      )}
      {p.part !== "over" && (
        <rect width={width} height={height} fill={palette.bg} />
      )}
      <g
        clipPath={p.clip ? `url(#${p.clip})` : undefined}
        fill="none"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        {disc && (
          <polygon
            data-role="plane"
            points={discOutline(k, disc)}
            fill={palette.line}
            fillOpacity={0.06}
            stroke={palette.line}
            strokeOpacity={0.25}
            {...stroke(1)}
          />
        )}
        {p.ghost &&
          !p.part &&
          heads.map((_, i) => (
            <path
              key={`ghost-${i}`}
              data-role="ghost"
              data-body={i + 1}
              d={art.whole(i)}
              stroke={inks[i]}
              strokeOpacity={0.22}
              {...stroke(1)}
            />
          ))}
        {!p.part &&
          heads.map((_, i) => (
            <path
              key={`trail-${i}`}
              data-role="trail"
              data-body={i + 1}
              d={art.trail(i)}
              stroke={inks[i]}
              strokeOpacity={0.85}
              {...stroke(1.6)}
            />
          ))}
        {p.triangle && p.part !== "under" && (
          <polygon
            data-role="triangle"
            points={heads.map((q) => pt(q.x, q.y)).join(" ")}
            stroke={palette.line}
            strokeDasharray="5 4"
            {...stroke(1)}
          />
        )}
        {p.part !== "under" &&
          order.map((i) => (
            <circle
              key={`body-${i}`}
              data-role="body"
              data-body={i + 1}
              cx={fixed(heads[i].x)}
              cy={fixed(heads[i].y)}
              r={markerRadius(p.masses[i])}
              fill={inks[i]}
              stroke={palette.bg}
              strokeWidth={1.5}
            />
          ))}
      </g>
    </>
  );
}

// The still and export page: the same drawing, with the study's record in
// the root's desc rather than in the drawing.
export function SpaceStill(p: SpaceDrawingProps & { metadata: unknown }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      style={{ background: plotPalette(p.dark, p.scheme).bg }}
    >
      <desc>{JSON.stringify(p.metadata)}</desc>
      <Art {...p} clip="threebody-space-clip" />
    </svg>
  );
}

// The manual camera's moves, as the 3D notebook's drawing makes them: a
// drag orbits by 0.008 radians per pixel, or pans with shift; two fingers
// zoom about their midpoint by the change of their distance and pan as it
// moves, and never turn; the wheel zooms about the pointer; arrows orbit,
// shift-arrows pan, + and − zoom about the middle. Pitch stops short of
// overhead. Pan is in the frame's world units.
const clampPitch = (p: number) =>
  Math.max(-spaceLimits.pitch, Math.min(spaceLimits.pitch, p));
export function orbitBy(v: SpaceView, dx: number, dy: number): SpaceView {
  return {
    ...v,
    yaw: v.yaw + dx * 0.008,
    pitch: clampPitch(v.pitch + dy * 0.008),
  };
}
// World units per page unit at the view's zoom.
const unit = (f: SpaceFrame, v: SpaceView) =>
  (2 * f.radius * 1.16) / (Math.min(width, height) * v.zoom);
export function panBy(
  f: SpaceFrame,
  v: SpaceView,
  dx: number,
  dy: number,
): SpaceView {
  const u = unit(f, v);
  return { ...v, panX: v.panX + dx * u, panY: v.panY - dy * u };
}
export function zoomAt(
  f: SpaceFrame,
  v: SpaceView,
  at: { x: number; y: number },
  factor: number,
): SpaceView {
  const [lo, hi] = spaceLimits.zoom;
  const z = zoomAbout(
    { ...v, center: f.center, radius: f.radius },
    threeBodyPage,
    at,
    factor,
    hi,
  );
  // zoomAbout stops at the notebook's own lower limit, the study's too.
  const zoom = Math.max(lo, z.zoom);
  return { ...v, zoom, panX: z.panX, panY: z.panY };
}
export function keyView(
  f: SpaceFrame,
  v: SpaceView,
  key: string,
  shift: boolean,
): SpaceView | undefined {
  const d = (f.radius * 0.05) / v.zoom;
  const middle = { x: width / 2, y: height / 2 };
  switch (key) {
    case "ArrowLeft":
      return shift ? { ...v, panX: v.panX - d } : { ...v, yaw: v.yaw - 0.1 };
    case "ArrowRight":
      return shift ? { ...v, panX: v.panX + d } : { ...v, yaw: v.yaw + 0.1 };
    case "ArrowUp":
      return shift
        ? { ...v, panY: v.panY + d }
        : { ...v, pitch: clampPitch(v.pitch - 0.1) };
    case "ArrowDown":
      return shift
        ? { ...v, panY: v.panY - d }
        : { ...v, pitch: clampPitch(v.pitch + 0.1) };
    case "+":
    case "=":
      return zoomAt(f, v, middle, 1.1);
    case "-":
      return zoomAt(f, v, middle, 1 / 1.1);
  }
  return undefined;
}

// The live drawing. Gestures change the manual camera, offset by the
// motion's orbit while one plays (see shownView), and never the history.
export function SpaceDrawing(
  p: SpaceDrawingProps & {
    busy: boolean;
    // The manual camera, which gestures move.
    manual: SpaceView;
    onView: (v: SpaceView) => void;
    onHome: () => void;
  },
) {
  const svg = useRef<SVGSVGElement>(null),
    gesture = useRef(createGesture()),
    panning = useRef(false);
  const latest = useRef(p);
  latest.current = p;
  // The manual camera as last moved, so moves between renders build on one
  // another.
  const manual = useRef(p.manual);
  manual.current = p.manual;
  const move = (v: SpaceView) => {
    manual.current = v;
    latest.current.onView(v);
  };
  const geometry = useMemo(
    () => spaceDrawnOnce(p.history, p.masses, p.frame, p.view),
    [p.history, p.masses, p.frame, JSON.stringify(p.view)],
  );
  // Client pixels to page units, as the SVG's default meet fitting draws.
  const toPage = (clientX: number, clientY: number) => {
    const box = svg.current!.getBoundingClientRect();
    const ratio = Math.max(width / box.width, height / box.height);
    return {
      ratio,
      x: width / 2 + (clientX - box.left - box.width / 2) * ratio,
      y: height / 2 + (clientY - box.top - box.height / 2) * ratio,
    };
  };
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const q = latest.current;
      move(
        zoomAt(
          q.frame,
          manual.current,
          toPage(e.clientX, e.clientY),
          Math.exp(-e.deltaY * 0.001),
        ),
      );
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  // A very long history's paths are on canvases beneath.
  const layered = !!p.history.kept && p.history.available > mostLiveSteps;
  const palette = plotPalette(p.dark, p.scheme);
  const art = (
    <svg
      ref={svg}
      id="threebody-space-artwork"
      tabIndex={0}
      overflow="hidden"
      style={{ background: layered ? "transparent" : palette.bg }}
      className="garden-drawing threebody-drawing"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="Three bodies in space and their trails. Drag to orbit, shift-drag to pan, scroll or pinch to zoom. Arrow keys orbit; shift-arrows pan; plus and minus zoom; Home returns to the opening view."
      aria-busy={p.busy}
      data-time={p.time}
      data-sample={sampleAt(p.history, p.time)}
      data-view={JSON.stringify(p.view)}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        // A pointer the browser has stopped tracking cannot be captured;
        // the gesture still follows it.
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* uncaptured */
        }
        if (!gesture.current.count) panning.current = e.shiftKey;
        gesture.current.down(e);
      }}
      onPointerMove={(e) => {
        const motion = gesture.current.move(e);
        if (!motion) return;
        const q = latest.current,
          { ratio } = toPage(e.clientX, e.clientY);
        if (motion.kind === "pinch") {
          const zoomed = zoomAt(
            q.frame,
            manual.current,
            toPage(motion.mid.x, motion.mid.y),
            motion.scale,
          );
          move(panBy(q.frame, zoomed, motion.dx * ratio, motion.dy * ratio));
        } else if (panning.current)
          move(
            panBy(
              q.frame,
              manual.current,
              motion.dx * ratio,
              motion.dy * ratio,
            ),
          );
        else move(orbitBy(manual.current, motion.dx, motion.dy));
      }}
      onPointerUp={(e) => gesture.current.up(e)}
      onPointerCancel={(e) => gesture.current.up(e)}
      onLostPointerCapture={(e) => gesture.current.up(e)}
      onKeyDown={(e: KeyboardEvent<SVGSVGElement>) => {
        const q = latest.current;
        if (e.key === "Home") q.onHome();
        else {
          const next = keyView(q.frame, manual.current, e.key, e.shiftKey);
          if (!next) return;
          move(next);
        }
        e.preventDefault();
      }}
    >
      <Art {...p} part={layered ? "over" : undefined} geometry={geometry} />
    </svg>
  );
  const { from, to } = trailSpan(p);
  // One element, however long the history grows: its wheel listener, focus
  // and gestures stay with it.
  return (
    <div className="threebody-stack" style={{ background: palette.bg }}>
      {layered && p.plane && (
        <svg
          className="threebody-canvas"
          viewBox={`0 0 ${width} ${height}`}
          aria-hidden="true"
        >
          <Art {...p} part="under" />
        </svg>
      )}
      {layered && (
        <Trails
          steps={stepsOf(p.history)}
          map={pageMap(
            spaceCamera(p.frame, p.view),
            p.frame,
            p.view.zoom,
            p.masses,
          )}
          inks={bodyInks(palette)}
          weight={p.weight}
          ghost={p.ghost}
          whole={p.trail === "whole"}
          from={from}
          time={to}
          end={p.history.final.time}
        />
      )}
      {art}
    </div>
  );
}
