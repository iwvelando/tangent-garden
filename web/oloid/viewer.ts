// The rolling oloid's drawing: the floor's grid, the footprint swept up to
// the instant shown, the floor traces of the contact's two ends, the
// centroid's path through space, where consecutive contact lines meet, and
// the body at the instant's pose with its two circles and its contact line.
// Rendering only: every pose, point and ruling comes from Go
// (cmd/wasm/oloid.go), the roll's samples and the exact instant shown,
// never a pose interpolated between samples. The camera is the 3D
// notebook's orthographic turntable, upright (z is up), with equal scale
// on every axis. Geometry is drawn in units of the radius, so the drawing
// keeps single precision's resolution at any radius; only the floor grid,
// in the source's own units, sees the radius.
import { turnBasis } from "../paths/viewer";
import {
  defaultLayers,
  instantOf,
  type Framing,
  type Instant,
  type OloidInks,
  type OloidLayers,
  type OloidView,
  type RollReply,
} from "./model";

type RGB = [number, number, number];
export const rgb = (hex: string): RGB => [
  parseInt(hex.slice(1, 3), 16) / 255,
  parseInt(hex.slice(3, 5), 16) / 255,
  parseInt(hex.slice(5, 7), 16) / 255,
];

// The page the drawing fills: the notebooks' own, so a still and a movie
// frame the roll as the page does.
export const oloidPage = { width: 1000, height: 760 };

// The extent the camera fits, in radii: the floor rectangle the roll
// covers and the height the body reaches (every point of the body lies
// within 1.5 r of its centroid; M1 and M2 are the farthest), and points
// of what the roll draws: the contact ends along the floor and the body's
// rulings at instants spread over the roll.
export type Extent = {
  x: [number, number];
  y: [number, number];
  top: number;
  points: number[];
};
export function rollExtent(roll: RollReply): Extent {
  const r = roll.source.radius;
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity,
    top = 0;
  for (let i = 0; i < roll.frames; i++) {
    const cx = roll.poses[12 * i + 9] / r,
      cy = roll.poses[12 * i + 10] / r,
      cz = roll.poses[12 * i + 11] / r;
    x0 = Math.min(x0, cx - 1.5);
    x1 = Math.max(x1, cx + 1.5);
    y0 = Math.min(y0, cy - 1.5);
    y1 = Math.max(y1, cy + 1.5);
    top = Math.max(top, cz + 1.5);
  }
  const points: number[] = [];
  const round = (v: number) => Math.round(v * 1e4) / 1e4;
  const floor = Math.max(1, Math.floor(roll.frames / 240));
  for (let i = 0; i < roll.frames; i += floor)
    for (const k of [0, 3])
      points.push(
        round(roll.ends[6 * i + k] / r),
        round(roll.ends[6 * i + k + 1] / r),
        0,
      );
  const rulings = roll.rulings.length / 9;
  const across = Math.max(1, Math.floor(rulings / 16));
  for (let f = 0; f < 25; f++) {
    const i = Math.round(((roll.frames - 1) * f) / 24);
    const pose = roll.poses.subarray(12 * i, 12 * i + 12);
    for (let j = 0; j < rulings; j += across)
      for (const end of [0, 3]) {
        const q = roll.rulings.subarray(9 * j + end, 9 * j + end + 3);
        for (let row = 0; row < 3; row++)
          points.push(
            round(
              (pose[3 * row] * q[0] +
                pose[3 * row + 1] * q[1] +
                pose[3 * row + 2] * q[2] +
                pose[9 + row]) /
                r,
            ),
          );
      }
  }
  return { x: [x0, x1], y: [y0, y1], top, points };
}

// The camera: the view's directions, the point at the page's middle (in
// radii), and the clip units a radius spans across and up. The roll's
// framing fits the roll's drawn points as this view projects them, fixed;
// following fits a body's width of floor about the centroid's x at the
// instant, the roll's whole width across, so the sideways rocking still
// shows. Orbiting turns the view's yaw before this.
export type Camera = {
  right: [number, number, number];
  up: [number, number, number];
  back: [number, number, number];
  center: [number, number, number];
  scale: [number, number];
  depth: number;
};
// How far past the roll's floor anything is drawn, in radii: the grid up to
// two, and the envelope three contact lines from its own.
const margin = 6;
export function cameraOf(
  view: OloidView,
  framing: Framing,
  extent: Extent,
  centroidX: number,
  width: number,
  height: number,
): Camera {
  const basis = turnBasis({ yaw: view.yaw, pitch: view.pitch, zoom: 1 }, true);
  const [x0, x1] =
    framing === "body" ? [centroidX - 2.2, centroidX + 2.2] : extent.x;
  const box = [x0, x1, extent.y[0], extent.y[1], 0, extent.top];
  const mid = [(box[0] + box[1]) / 2, (box[2] + box[3]) / 2, box[5] / 2];
  // The projected spans across and up, about the box's middle.
  const span = [Infinity, -Infinity, Infinity, -Infinity];
  const take = (x: number, y: number, z: number) => {
    const q = [x - mid[0], y - mid[1], z - mid[2]];
    const a =
        basis.right[0] * q[0] + basis.right[1] * q[1] + basis.right[2] * q[2],
      b = basis.up[0] * q[0] + basis.up[1] * q[1] + basis.up[2] * q[2];
    span[0] = Math.min(span[0], a);
    span[1] = Math.max(span[1], a);
    span[2] = Math.min(span[2], b);
    span[3] = Math.max(span[3], b);
  };
  if (framing === "roll" && extent.points.length)
    for (let i = 0; i < extent.points.length; i += 3)
      take(extent.points[i], extent.points[i + 1], extent.points[i + 2]);
  else
    for (const x of [box[0], box[1]])
      for (const y of [box[2], box[3]])
        for (const z of [box[4], box[5]]) take(x, y, z);
  const halfW = Math.max(1e-9, (span[1] - span[0]) / 2),
    halfH = Math.max(1e-9, (span[3] - span[2]) / 2);
  const offset = [(span[0] + span[1]) / 2, (span[2] + span[3]) / 2];
  const aspect = width / Math.max(1, height);
  // Clip units a radius spans, before the aspect: what is fitted fills
  // 92% of the page's tighter direction.
  const fit = 0.92 * Math.min(aspect / halfW, 1 / halfH);
  const k = fit * view.zoom;
  // The pan moves the page's middle by radii along the view's directions.
  const center = [0, 1, 2].map(
    (i) =>
      mid[i] +
      (offset[0] + view.panX) * basis.right[i] +
      (offset[1] + view.panY) * basis.up[i],
  ) as [number, number, number];
  // Depth spans everything drawn, whatever the zoom and wherever the body
  // followed is: the whole roll's box and the margin about it.
  const beyond = (i: number, lo: number, hi: number) =>
    Math.abs(basis.back[i]) * Math.max(mid[i] - lo, hi - mid[i]);
  const reach =
    beyond(0, extent.x[0] - margin, extent.x[1] + margin) +
    beyond(1, extent.y[0] - margin, extent.y[1] + margin) +
    beyond(2, 0, extent.top);
  return { ...basis, center, scale: [k / aspect, k], depth: 0.95 / reach };
}
// A point in radii, in clip units, as the shaders place it: x and y across
// and up, and z into the page, each drawn from −1 to 1.
export function project(
  c: Camera,
  p: readonly number[],
): [number, number, number] {
  const q = [p[0] - c.center[0], p[1] - c.center[1], p[2] - c.center[2]];
  const d = (v: readonly number[]) => v[0] * q[0] + v[1] * q[1] + v[2] * q[2];
  return [d(c.right) * c.scale[0], d(c.up) * c.scale[1], -d(c.back) * c.depth];
}

// The floor grid's square in the source's units: the power of ten at or
// below the radius, so the body spans three to thirty squares.
export const gridSquare = (radius: number) =>
  10 ** Math.floor(Math.log10(radius) + 1e-12);

export type Drawn = {
  view: OloidView;
  framing: Framing;
  layers: OloidLayers;
  inks: OloidInks;
  // The instant shown, exact, in the source's units.
  instant: Instant;
};

const projection = `
uniform vec3 right, up, back, center;
uniform vec2 scale;
uniform float depth;
vec4 project(vec3 p) {
  vec3 q = p - center;
  return vec4(dot(q, right) * scale.x, dot(q, up) * scale.y, -dot(q, back) * depth, 1.0);
}
`;
// Triangles, posed by turn and move: lit by their normals when lit is 1,
// else flat in the ink, each vertex's alpha its ink's times its own share.
const meshVertex = `
attribute vec3 position;
attribute vec3 normal;
attribute float share;
uniform mat3 turn;
uniform vec3 move;
uniform float lit;
varying float shade;
varying float alpha;
${projection}
void main() {
  vec3 n = normalize(turn * normal);
  vec3 light = normalize(-0.35 * right + 0.6 * up + 0.72 * back);
  float lambert = abs(dot(n, light));
  shade = lit > 0.5 ? 0.62 + 0.38 * lambert : 1.0;
  alpha = share;
  gl_Position = project(turn * position + move);
}`;
const meshFragment = `
precision mediump float;
uniform vec4 ink;
varying float shade;
varying float alpha;
void main() { gl_FragColor = vec4(min(ink.rgb * shade, vec3(1.0)), ink.a * alpha); }`;
// Lines a width in pixels: each segment a quad, its two ends projected and
// pushed apart across the segment on the page.
const lineVertex = `
attribute vec3 a;
attribute vec3 b;
attribute vec2 corner;
uniform mat3 turn;
uniform vec3 move;
uniform float width;
uniform vec2 pixels;
${projection}
void main() {
  vec4 pa = project(turn * a + move), pb = project(turn * b + move);
  vec2 d = (pb.xy - pa.xy) * pixels;
  float l = length(d);
  vec2 n = l > 0.0 ? vec2(-d.y, d.x) / l : vec2(0.0, 1.0);
  vec4 p = mix(pa, pb, corner.x);
  p.xy += n * corner.y * width / pixels;
  gl_Position = p;
}`;
const lineFragment = `
precision mediump float;
uniform vec4 ink;
void main() { gl_FragColor = ink; }`;

const identity = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
const corners = [
  [0, -1],
  [1, -1],
  [1, 1],
  [0, -1],
  [1, 1],
  [0, 1],
];
// A segment's six corners, a, b and the corner each: 8 floats a corner.
function segment(
  out: Float32Array,
  at: number,
  a: ArrayLike<number>,
  b: ArrayLike<number>,
) {
  for (let j = 0; j < 6; j++) {
    const o = at + 8 * j;
    out[o] = a[0];
    out[o + 1] = a[1];
    out[o + 2] = a[2];
    out[o + 3] = b[0];
    out[o + 4] = b[1];
    out[o + 5] = b[2];
    out[o + 6] = corners[j][0];
    out[o + 7] = corners[j][1];
  }
}
// The envelope's point at an instant, in radii: where the segment's line
// meets the next, while it stays near the strip; it runs off to infinity
// where the line stops turning.
function envelopePoint(ends: ArrayLike<number>, f: number, r: number) {
  if (!(Math.abs(f) < 3)) return null;
  return [0, 1, 2].map((k) => (ends[k] + f * (ends[3 + k] - ends[k])) / r);
}

export function createOloidViewer(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl", {
    antialias: true,
    preserveDrawingBuffer: true,
  });
  if (!gl) throw new Error("The drawing needs WebGL.");
  const shaders: WebGLShader[] = [];
  const program = (vs: string, fs: string) => {
    const p = gl.createProgram()!;
    for (const [type, src] of [
      [gl.VERTEX_SHADER, vs],
      [gl.FRAGMENT_SHADER, fs],
    ] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
        throw new Error("The drawing's shader could not compile.");
      gl.attachShader(p, s);
      shaders.push(s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS))
      throw new Error("The drawing could not start.");
    return p;
  };
  const meshProgram = program(meshVertex, meshFragment);
  const lineProgram = program(lineVertex, lineFragment);
  const buffers: WebGLBuffer[] = [];
  const buffer = (data: Float32Array, usage: number = gl.STATIC_DRAW) => {
    const b = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, usage);
    buffers.push(b);
    return b;
  };
  type Drawable = { buffer: WebGLBuffer; count: number };
  // Lines through consecutive points, 3 a point, in radii.
  const polyline = (
    p: ArrayLike<number>,
    scale: number,
    stride = 3,
    offset = 0,
  ): Drawable => {
    const n = Math.max(0, Math.floor((p.length - offset) / stride) - 1);
    const data = new Float32Array(n * 48);
    for (let i = 0; i < n; i++) {
      const a = offset + i * stride,
        b = a + stride;
      segment(
        data,
        48 * i,
        [p[a] / scale, p[a + 1] / scale, p[a + 2] / scale],
        [p[b] / scale, p[b + 1] / scale, p[b + 2] / scale],
      );
    }
    return { buffer: buffer(data), count: 6 * n };
  };

  let scene: {
    roll: RollReply;
    extent: Extent;
    body: Drawable;
    circles: [Drawable, Drawable];
    strip: Drawable;
    traces: [Drawable, Drawable];
    centroid: Drawable;
    envelope: Drawable;
    // Envelope segments that end at or before each sample.
    envelopeAt: Int32Array;
    grid: Drawable;
    // The partial pieces from the last sample to the instant, rewritten
    // each draw: the strip's quad, then the traces', the centroid's and
    // the envelope's segments and the contact line.
    tail: WebGLBuffer;
    tailMesh: WebGLBuffer;
  } | null = null;

  const upload = (roll: RollReply) => {
    for (const b of buffers.splice(0)) gl.deleteBuffer(b);
    const r = roll.source.radius;
    const n = roll.frames;
    const { ends, poses, envelope } = roll;
    // The body: the ruled surface between consecutive rulings, each
    // vertex carrying its ruling's normal.
    const rl = roll.rulings;
    const rulings = rl.length / 9;
    const body = new Float32Array((rulings - 1) * 6 * 7);
    for (let i = 0; i + 1 < rulings; i++) {
      const v = (j: number, end: 0 | 1) => [
        rl[9 * j + 3 * end] / r,
        rl[9 * j + 3 * end + 1] / r,
        rl[9 * j + 3 * end + 2] / r,
        rl[9 * j + 6],
        rl[9 * j + 7],
        rl[9 * j + 8],
        1,
      ];
      [
        v(i, 0),
        v(i, 1),
        v(i + 1, 1),
        v(i, 0),
        v(i + 1, 1),
        v(i + 1, 0),
      ].forEach((x, k) => body.set(x, 7 * (6 * i + k)));
    }
    // The strip: each sample's segment with the next, in order, so a
    // prefix is the strip so far; alternate quarters a little stronger.
    const strip = new Float32Array((n - 1) * 6 * 7);
    for (let i = 0; i + 1 < n; i++) {
      const p = (j: number, end: 0 | 1) => [
        ends[6 * j + 3 * end] / r,
        ends[6 * j + 3 * end + 1] / r,
        0,
      ];
      const share = Math.floor((i + 0.5) / roll.samples) % 2 ? 0.6 : 1;
      [
        p(i, 0),
        p(i, 1),
        p(i + 1, 1),
        p(i, 0),
        p(i + 1, 1),
        p(i + 1, 0),
      ].forEach((x, k) => strip.set([...x, 0, 0, 1, share], 7 * (6 * i + k)));
    }
    const centroids = new Float64Array(3 * n);
    for (let i = 0; i < n; i++)
      centroids.set(poses.subarray(12 * i + 9, 12 * i + 12), 3 * i);
    // The envelope between consecutive samples, while both points stay
    // near the strip and near each other.
    const env: number[] = [];
    const envelopeAt = new Int32Array(n);
    for (let i = 0; i + 1 < n; i++) {
      const p = envelopePoint(ends.subarray(6 * i, 6 * i + 6), envelope[i], r),
        q = envelopePoint(
          ends.subarray(6 * i + 6, 6 * i + 12),
          envelope[i + 1],
          r,
        );
      if (p && q && Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.5)
        env.push(...p, ...q);
      envelopeAt[i + 1] = env.length / 6;
    }
    const envelopeData = new Float32Array((env.length / 6) * 48);
    for (let s = 0; s < env.length / 6; s++)
      segment(
        envelopeData,
        48 * s,
        env.slice(6 * s, 6 * s + 3),
        env.slice(6 * s + 3, 6 * s + 6),
      );
    // The grid: squares of gridSquare(r), over the roll's floor and a
    // margin, at whole multiples so the floor's lines stay put.
    const extent = rollExtent(roll);
    const g = gridSquare(r) / r;
    const gx0 = Math.floor((extent.x[0] - 1) / g),
      gx1 = Math.ceil((extent.x[1] + 1) / g),
      gy0 = Math.floor((extent.y[0] - 1) / g),
      gy1 = Math.ceil((extent.y[1] + 1) / g);
    const lines = gx1 - gx0 + 1 + gy1 - gy0 + 1;
    const grid = new Float32Array(lines * 48);
    let at = 0;
    for (let k = gx0; k <= gx1; k++, at += 48)
      segment(grid, at, [k * g, gy0 * g, 0], [k * g, gy1 * g, 0]);
    for (let k = gy0; k <= gy1; k++, at += 48)
      segment(grid, at, [gx0 * g, k * g, 0], [gx1 * g, k * g, 0]);
    const half = roll.circles.length / 2;
    scene = {
      roll,
      extent,
      body: { buffer: buffer(body), count: (rulings - 1) * 6 },
      circles: [
        polyline(roll.circles.subarray(0, half), r),
        polyline(roll.circles.subarray(half), r),
      ],
      strip: { buffer: buffer(strip), count: (n - 1) * 6 },
      traces: [polyline(ends, r, 6, 0), polyline(ends, r, 6, 3)],
      centroid: polyline(centroids, r),
      envelope: { buffer: buffer(envelopeData), count: (env.length / 6) * 6 },
      envelopeAt,
      grid: { buffer: buffer(grid), count: lines * 6 },
      tail: buffer(new Float32Array(5 * 48), gl.DYNAMIC_DRAW),
      tailMesh: buffer(new Float32Array(6 * 7), gl.DYNAMIC_DRAW),
    };
  };

  // Draws at the canvas's own pixels, or at size for an export's canvas.
  const draw = (
    d: Drawn,
    background: RGB,
    size?: { width: number; height: number },
  ) => {
    if (size) {
      if (canvas.width !== size.width) canvas.width = size.width;
      if (canvas.height !== size.height) canvas.height = size.height;
    } else {
      const ratio = window.devicePixelRatio || 1;
      const w = Math.round(canvas.clientWidth * ratio),
        h = Math.round(canvas.clientHeight * ratio);
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(...background, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!scene) return;
    const s = scene,
      roll = s.roll,
      r = roll.source.radius;
    const it = d.instant;
    const layers = { ...defaultLayers, ...d.layers };
    const pose = it.pose;
    // WebGL's mat3 is column major; the pose's R is row major.
    const turnBody = new Float32Array([
      pose[0],
      pose[3],
      pose[6],
      pose[1],
      pose[4],
      pose[7],
      pose[2],
      pose[5],
      pose[8],
    ]);
    const moveBody = [pose[9] / r, pose[10] / r, pose[11] / r];
    const cam = cameraOf(
      d.view,
      d.framing,
      s.extent,
      moveBody[0],
      canvas.width,
      canvas.height,
    );
    // A pixel-width unit that keeps a line's share of the page at any
    // size, so an export draws what the page does.
    const unit = canvas.height / 500;
    const camera = (p: WebGLProgram) => {
      const u = (n: string) => gl.getUniformLocation(p, n);
      gl.uniform3fv(u("right"), cam.right);
      gl.uniform3fv(u("up"), cam.up);
      gl.uniform3fv(u("back"), cam.back);
      gl.uniform3fv(u("center"), cam.center);
      gl.uniform2fv(u("scale"), cam.scale);
      gl.uniform1f(u("depth"), cam.depth);
    };
    const mesh = (
      m: Drawable,
      ink: RGB,
      alpha: number,
      lit: boolean,
      t = identity,
      move = [0, 0, 0],
      count = m.count,
    ) => {
      if (count <= 0) return;
      gl.useProgram(meshProgram);
      camera(meshProgram);
      const u = (n: string) => gl.getUniformLocation(meshProgram, n);
      gl.uniformMatrix3fv(u("turn"), false, t);
      gl.uniform3fv(u("move"), move);
      gl.uniform1f(u("lit"), lit ? 1 : 0);
      gl.uniform4f(u("ink"), ...ink, alpha);
      gl.bindBuffer(gl.ARRAY_BUFFER, m.buffer);
      const attrs: [string, number, number][] = [
        ["position", 3, 0],
        ["normal", 3, 12],
        ["share", 1, 24],
      ];
      for (const [name, size, offset] of attrs) {
        const a = gl.getAttribLocation(meshProgram, name);
        gl.enableVertexAttribArray(a);
        gl.vertexAttribPointer(a, size, gl.FLOAT, false, 28, offset);
      }
      gl.drawArrays(gl.TRIANGLES, 0, count);
    };
    const line = (
      l: Drawable,
      ink: RGB,
      px: number,
      t = identity,
      move = [0, 0, 0],
      count = l.count,
      first = 0,
      alpha = 1,
    ) => {
      if (count <= 0) return;
      gl.useProgram(lineProgram);
      camera(lineProgram);
      const u = (n: string) => gl.getUniformLocation(lineProgram, n);
      gl.uniformMatrix3fv(u("turn"), false, t);
      gl.uniform3fv(u("move"), move);
      gl.uniform1f(u("width"), (px * unit) / 2);
      gl.uniform2f(u("pixels"), canvas.width / 2, canvas.height / 2);
      gl.uniform4f(u("ink"), ...ink, alpha);
      gl.bindBuffer(gl.ARRAY_BUFFER, l.buffer);
      const attrs: [string, number, number][] = [
        ["a", 3, 0],
        ["b", 3, 12],
        ["corner", 2, 24],
      ];
      for (const [name, size, offset] of attrs) {
        const a = gl.getAttribLocation(lineProgram, name);
        gl.enableVertexAttribArray(a);
        gl.vertexAttribPointer(a, size, gl.FLOAT, false, 32, offset);
      }
      gl.drawArrays(gl.TRIANGLES, first, count);
    };
    const ink = (hex: string) => rgb(hex);

    // Samples wholly before the instant, and the partial pieces from the
    // last of them to the instant itself.
    const n = roll.frames;
    const j = Math.max(
      0,
      Math.min(n - 1, Math.floor(it.phi * roll.samples + 1e-9)),
    );
    const last = instantOf(roll, j);
    const ends = it.ends;
    const tail = new Float32Array(5 * 48);
    const at = (e: ArrayLike<number>, k: number) => [
      e[k] / r,
      e[k + 1] / r,
      e[k + 2] / r,
    ];
    segment(tail, 0, at(last.ends, 0), at(ends, 0));
    segment(tail, 48, at(last.ends, 3), at(ends, 3));
    segment(tail, 96, at(last.pose, 9), at(pose, 9));
    const pe = envelopePoint(last.ends, last.envelope, r),
      qe = envelopePoint(ends, it.envelope, r);
    const envelopeTail =
      !!pe && !!qe && Math.hypot(pe[0] - qe[0], pe[1] - qe[1]) < 0.5;
    if (pe && qe) segment(tail, 144, pe, qe);
    segment(tail, 192, at(ends, 0), at(ends, 3));
    gl.bindBuffer(gl.ARRAY_BUFFER, s.tail);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, tail);
    const quad = new Float32Array(6 * 7);
    const share = Math.floor(Math.max(0, it.phi - 1e-12)) % 2 ? 0.6 : 1;
    [
      at(last.ends, 0),
      at(last.ends, 3),
      at(ends, 3),
      at(last.ends, 0),
      at(ends, 3),
      at(ends, 0),
    ].forEach((p, k) => quad.set([p[0], p[1], 0, 0, 0, 1, share], 7 * k));
    gl.bindBuffer(gl.ARRAY_BUFFER, s.tailMesh);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, quad);
    const tails: Drawable = { buffer: s.tail, count: 30 };

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(
      gl.SRC_ALPHA,
      gl.ONE_MINUS_SRC_ALPHA,
      gl.ONE,
      gl.ONE_MINUS_SRC_ALPHA,
    );
    gl.depthMask(true);
    if (layers.floor) line(s.grid, ink(d.inks.floor), 1);
    if (layers.strip) {
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(1, 1);
      mesh(s.strip, ink(d.inks.strip), 0.6, false, identity, [0, 0, 0], 6 * j);
      if (it.phi > last.phi)
        mesh({ buffer: s.tailMesh, count: 6 }, ink(d.inks.strip), 0.6, false);
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }
    const partial = it.phi > last.phi;
    if (layers.traces) {
      line(s.traces[0], ink(d.inks.c1), 2, identity, [0, 0, 0], 6 * j);
      line(s.traces[1], ink(d.inks.c2), 2, identity, [0, 0, 0], 6 * j);
      if (partial) {
        line(tails, ink(d.inks.c1), 2, identity, [0, 0, 0], 6, 0);
        line(tails, ink(d.inks.c2), 2, identity, [0, 0, 0], 6, 6);
      }
    }
    if (layers.envelope) {
      line(
        s.envelope,
        ink(d.inks.envelope),
        1.5,
        identity,
        [0, 0, 0],
        6 * s.envelopeAt[j],
      );
      if (partial && envelopeTail)
        line(tails, ink(d.inks.envelope), 1.5, identity, [0, 0, 0], 6, 18);
    }
    if (layers.centroid) {
      line(s.centroid, ink(d.inks.centroid), 1.5, identity, [0, 0, 0], 6 * j);
      if (partial)
        line(tails, ink(d.inks.centroid), 1.5, identity, [0, 0, 0], 6, 12);
    }
    // The body, see-through, and its circles, posed.
    if (layers.body) {
      gl.depthMask(false);
      mesh(s.body, ink(d.inks.body), 0.6, true, turnBody, moveBody);
      gl.depthMask(true);
    }
    if (layers.circles) {
      line(s.circles[0], ink(d.inks.c1), 2.5, turnBody, moveBody);
      line(s.circles[1], ink(d.inks.c2), 2.5, turnBody, moveBody);
    }
    // The contact line over everything: under the body it is hidden from
    // most views, and it is the drawing's subject.
    if (layers.contact) {
      gl.disable(gl.DEPTH_TEST);
      line(tails, ink(d.inks.contact), 4.5, identity, [0, 0, 0], 6, 24);
      gl.enable(gl.DEPTH_TEST);
    }
  };

  // The page as drawn, top row first, for a transparent still's matte.
  const pixels = () => {
    const w = canvas.width,
      h = canvas.height;
    const raw = new Uint8Array(w * h * 4),
      out = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, raw);
    for (let y = 0; y < h; y++)
      out.set(raw.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
    return out;
  };

  return {
    upload,
    draw,
    pixels,
    get roll() {
      return scene?.roll;
    },
    dispose: () => {
      for (const b of buffers.splice(0)) gl.deleteBuffer(b);
      gl.deleteProgram(meshProgram);
      gl.deleteProgram(lineProgram);
      for (const s of shaders) gl.deleteShader(s);
      scene = null;
    },
  };
}
