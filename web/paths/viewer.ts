// Make physical's drawing (Workshop.tsx): a prepared solid's own
// triangles, shaded by face, each piece in its part's ink, under the 3D
// notebook's orthographic turntable (viewBasis). Upright, the solid's z,
// the printer's up, is the turntable's vertical in place of y, so a braid
// stands as it prints. Pieces printed separately move as their assembly
// route does: each piece's triangles turn about a vertical axis and rise,
// as a rigid motion of what Go made. Rendering only: every vertex and
// triangle comes from Go, and the camera never reaches the request.
import { initialView, viewBasis } from "../spatial/scene";

// How finely a fragment knows its height: enough for thousands of layers
// where the graphics chip allows it.
const fine = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
#define FINE highp
#else
#define FINE mediump
#endif`;
const vertexSource = `${fine}
attribute vec3 position;
attribute vec3 normal;
attribute vec3 color;
attribute float part;
// A second shape of the same triangles (between, below): each corner's other
// height, its normal's other x and y, and its other ink. Blend is the way
// from the first to the second; 0, and so nothing, for a plain solid.
attribute vec3 to;
attribute vec3 inkTo;
uniform float blend;
// The one height whose level faces keep their ink, with everything else
// faint: x the height, y whether there is one, z whether the second shape's
// faces are the ones asked about.
uniform vec3 lit;
uniform vec3 faint;
uniform vec3 right, up, back, center;
uniform float scale, aspect, depth;
// The light's direction, and how much it does beside the ambient.
uniform vec3 light;
uniform float graze;
// Each piece's motion: the axis's x and y, the turn and the rise.
uniform vec4 motion[16];
varying vec3 shade;
// A ribbon's edge followed from a place on it (surfaces/ribbon.ts), its
// triangles' parts counting from 1 along it: x how far, y whether it is, and z
// how much of the end stands out.
uniform vec3 trail;
uniform vec3 trailInk, headInk;
// Which side of the cut's plane, through the solid's vertical axis, a
// point lies on (unmoved pieces).
uniform vec3 cutNormal;
varying float side;
// A print stopped at this height: whatever stands higher ends there. Lowering
// corners is exact for upright walls and level tops, at stage 0. Slopes keep
// their pitch in two: at 1 what stands lower, at 2 the rest laid level (#948).
uniform float printed;
uniform float stage;
varying FINE float tall;
// For layers in inks of their own (below): a point's place in the solid, the
// light on it and whether it is faint.
varying FINE vec3 place;
varying float lamp;
varying float dim;
void main() {
  side = dot(position.xy, cutNormal.xy);
  tall = mix(position.z, to.x, blend);
  vec3 at = vec3(position.xy, stage < 0.5 ? min(tall, printed) : stage < 1.5 ? tall : printed);
  place = at;
  dim = 0.0;
  vec3 facing = stage < 1.5 ? vec3(mix(normal.xy, to.yz, blend), normal.z) : vec3(0.0, 0.0, 1.0);
  vec3 ink = mix(color, inkTo, blend);
  if (trail.y > 0.5 && part > 0.5 && part <= trail.x)
    ink = part > trail.x - trail.z ? headInk : trailInk;
  if (lit.y > 0.5) {
    bool level = length(mix(normal.xy, to.yz, lit.z)) < 1e-4 * normal.z;
    if (!level || abs(mix(position.z, to.x, lit.z) - lit.x) > 1e-3)
      { ink = mix(ink, faint, 0.72); dim = 0.72; }
  }
  vec4 m = motion[int(min(part, 15.0))];
  float c = cos(m.z), s = sin(m.z);
  vec2 d = at.xy - m.xy;
  vec3 moved = vec3(m.xy + vec2(c * d.x - s * d.y, s * d.x + c * d.y), at.z + m.w);
  vec3 p = moved - center;
  vec3 n = normalize(vec3(c * facing.x - s * facing.y, s * facing.x + c * facing.y, facing.z));
  float x = dot(p, right) * scale, y = dot(p, up) * scale, z = dot(p, back) * scale;
  float lambert = max(dot(n, light), 0.0);
  float rim = pow(1.0 - abs(dot(n, back)), 2.0);
  // A raised ambient keeps a large flat face (a base) readable in a dark
  // ink; a soft highlight shows where a face turns to the light. A lamp's
  // light stops short of washing an ink out.
  lamp = min(0.3 + 1.15 * lambert, 1.12);
  shade = graze > 0.5
    ? ink * lamp
    : ink * (0.45 + 0.7 * lambert) + 0.1 * rim + 0.12 * pow(lambert, 12.0);
  gl_Position = vec4(x / max(aspect, 1.0), y * min(aspect, 1.0), -z * depth, 1.0);
}`;
// Under a lamp a print's layers can each have an ink (a relief's filaments,
// #770), read by the fragment's own height, so that a wall through several
// changes ink between two layers and nowhere else.
const fragmentSource = `${fine}
precision mediump float;
varying vec3 shade;
varying float side;
uniform float cut;
varying FINE vec3 place;
varying FINE float tall;
varying float lamp;
varying float dim;
// The height a print stops at, for its slopes, and which side of it to draw: 1
// below, 2 above.
uniform FINE vec2 stop;
// The inks, a texel a layer in rows of layerRows.x texels; the first layer's
// height, the others', and their number, 0 for a solid without them.
uniform sampler2D layerInks;
uniform FINE vec2 layerRows;
uniform FINE vec3 layering;
// The floor's top and the layer it ends on: a floor that ends inside a layer,
// below its middle, is printed on none of it.
uniform FINE vec2 ground;
// A ring from the radius x out in an ink of its own, through layers y to z.
uniform FINE vec3 ring;
uniform vec3 ringInk;
uniform vec3 dimTo;
// An ink for every place of the plaque seen from above, over the solid's own: a texel a
// node of a square map whose lower left corner is at outcomeAt.xy, and which is
// 1/outcomeAt.z across; and how much of it shows, 0 for none.
uniform sampler2D outcomes;
uniform FINE vec3 outcomeAt;
uniform float outcomeShare;
void main() {
  if (cut > 0.5 && side > 0.0) discard;
  if (stop.y > 0.5 && (tall > stop.x) == (stop.y < 1.5)) discard;
  if (layering.z > 0.5) {
    FINE float n = clamp(ceil((place.z - layering.x) / layering.y - 0.02) + 1.0, 1.0, layering.z);
    if (place.z < ground.x + 0.02 * layering.y) n = min(n, ground.y);
    FINE float row = floor((n - 0.5) / layerRows.x);
    vec3 ink = texture2D(layerInks, vec2((n - 0.5 - row * layerRows.x) / layerRows.x, (row + 0.5) / layerRows.y)).rgb;
    if (n > ring.y - 0.5 && n < ring.z + 0.5 && length(place.xy) > ring.x) ink = ringInk;
    gl_FragColor = vec4(mix(ink, dimTo, dim) * lamp, 1.0);
    return;
  }
  if (outcomeShare > 0.0) {
    vec4 ink = texture2D(outcomes, (place.xy - outcomeAt.xy) * outcomeAt.z);
    gl_FragColor = vec4(mix(shade, mix(ink.rgb, dimTo, dim) * lamp, outcomeShare * ink.a), 1.0);
    return;
  }
  gl_FragColor = vec4(shade, 1.0);
}`;

type Rgb = [number, number, number];
// A print's layers in inks of their own, the first at 0: the first layer's
// height and the others', each layer's ink, the floor's top with the layer it
// ends on, and a ring from a radius out, through the layers from and to,
// counted from 1, in another.
export type LayerInks = {
  first: number;
  height: number;
  inks: Rgb[];
  floor: { top: number; layer: number };
  ring?: { radius: number; from: number; to: number; ink: Rgb };
};

// An ink for every place of a plaque (outcomes): RGBA texels at the nodes of a square map,
// row by row from the lower left, step millimeters apart, the middle one at off.
export type OutcomeMap = {
  texels: Uint8Array;
  side: number;
  step: number;
  off: [number, number];
};
// How much of it shows over a surface's own ink, which tells its height.
const outcomeShare = 0.62;

export type Turn = { yaw: number; pitch: number; zoom: number };

// The turntable's directions in the solid's coordinates. Upright turns
// the solid by (x, y, z) ↦ (x, z, −y) before the notebook's turntable,
// a rotation, so z is drawn vertical.
export function turnBasis(turn: Turn, upright = false) {
  const b = viewBasis({
    ...initialView,
    center: { x: 0, y: 0, z: 0 },
    radius: 1,
    yaw: turn.yaw,
    pitch: turn.pitch,
    zoom: 1,
  });
  if (!upright) return b;
  const turned = (v: number[]): [number, number, number] => [v[0], -v[2], v[1]];
  return { right: turned(b.right), up: turned(b.up), back: turned(b.back) };
}

// The turntable that looks along a direction from the solid, drawn upright
// (turnBasis): toward is where the viewer stands.
export const turnToward = (toward: readonly number[], zoom: number): Turn => ({
  yaw: Math.atan2(-toward[0], -toward[1]),
  pitch: Math.max(
    -1.55,
    Math.min(1.55, Math.asin(Math.max(-1, Math.min(1, toward[2])))),
  ),
  zoom,
});

// A corner's ink by its height and its triangle's highest.
type InkAt = (z: number, highest: number) => [number, number, number];

// The way from one shape to another (physical/landings.go, between): loose
// triangles of corners x, y, z, z′ as the shader reads them, 44 bytes a
// corner: its place, its normal, its other height and its normal's other x
// and y, then an ink for each end. Heights, normals and inks are linear in
// the way from one to the other, so the shader blends them.
export function pairedCorners(corners: Float32Array, inkAt: InkAt) {
  const n = corners.length / 12;
  const data = new ArrayBuffer(n * 132);
  const f = new Float32Array(data),
    ink = new Uint8Array(data);
  const cross = (t: number, k: number) => {
    const ex = corners[t + 4] - corners[t],
      ey = corners[t + 5] - corners[t + 1],
      ez = corners[t + 4 + k] - corners[t + k],
      gx = corners[t + 8] - corners[t],
      gy = corners[t + 9] - corners[t + 1],
      gz = corners[t + 8 + k] - corners[t + k];
    // Corners of an upright wall, cut and rounded to 32 bits, no longer
    // stand on one line: what that leaves of an upward normal is none.
    const up = ex * gy - ey * gx,
      noise =
        2e-5 * (Math.abs(ex) + Math.abs(ey) + Math.abs(gx) + Math.abs(gy));
    return [
      ey * gz - ez * gy,
      ez * gx - ex * gz,
      Math.abs(up) > noise ? up : 0,
    ];
  };
  for (let i = 0; i < n; i++) {
    const t = 12 * i;
    let a = cross(t, 2),
      b = cross(t, 3);
    // A wall of no height at one end faces as it does at the other.
    if (!a[0] && !a[1] && !a[2]) a = b;
    if (!b[0] && !b[1] && !b[2]) b = a;
    const highest = [2, 3].map((k) =>
      Math.max(corners[t + k], corners[t + 4 + k], corners[t + 8 + k]),
    );
    for (let j = 0; j < 3; j++) {
      const o = 33 * i + 11 * j,
        v = t + 4 * j;
      f[o] = corners[v];
      f[o + 1] = corners[v + 1];
      f[o + 2] = corners[v + 2];
      f[o + 3] = a[0];
      f[o + 4] = a[1];
      f[o + 5] = a[2];
      f[o + 6] = corners[v + 3];
      f[o + 7] = b[0];
      f[o + 8] = b[1];
      const from = inkAt(corners[v + 2], highest[0]),
        to = inkAt(corners[v + 3], highest[1]);
      for (let k = 0; k < 3; k++) {
        ink[4 * o + 36 + k] = Math.round(255 * from[k]);
        ink[4 * o + 40 + k] = Math.round(255 * to[k]);
      }
    }
  }
  return data;
}

export function createMeshViewer(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl", {
    antialias: true,
    preserveDrawingBuffer: true,
  });
  if (!gl) throw new Error("The solid's preview needs WebGL.");
  const compile = (type: number, source: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
      throw new Error("The preview's shader could not compile.");
    return s;
  };
  const program = gl.createProgram()!;
  const vs = compile(gl.VERTEX_SHADER, vertexSource),
    fs = compile(gl.FRAGMENT_SHADER, fragmentSource);
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw new Error("The preview could not start.");
  const at = (n: string) => gl.getAttribLocation(program, n);
  const u = (n: string) => gl.getUniformLocation(program, n);
  const buffer = gl.createBuffer(),
    second = gl.createBuffer();
  let count = 0,
    pairs = 0;
  let center: [number, number, number] = [0, 0, 0];
  let radius = 1;

  // Each triangle's three corners carry its own face normal, its piece's
  // ink and its piece: flat shading shows the facets the file holds. Above
  // raises the frame's top, for pieces drawn above the solid. InkAt gives a
  // corner its ink by its piece and height instead, for a relief's climb.
  const upload = (
    vertices: Float64Array,
    triangles: Int32Array,
    parts: Int32Array,
    inks: [number, number, number][],
    above = 0,
    inkAt?: (
      part: number,
      z: number,
      vertex: number,
    ) => [number, number, number],
  ) => {
    const n = triangles.length / 3;
    const data = new Float32Array(n * 30);
    let lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < vertices.length; i += 3)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], vertices[i + k]);
        hi[k] = Math.max(hi[k], vertices[i + k]);
      }
    hi[2] += above;
    center = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2) as typeof center;
    radius = Math.max(
      1e-9,
      Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2,
    );
    for (let t = 0; t < n; t++) {
      const a = 3 * triangles[3 * t],
        b = 3 * triangles[3 * t + 1],
        c = 3 * triangles[3 * t + 2];
      const e = [0, 1, 2].map((k) => vertices[b + k] - vertices[a + k]),
        f = [0, 1, 2].map((k) => vertices[c + k] - vertices[a + k]);
      const nx = e[1] * f[2] - e[2] * f[1],
        ny = e[2] * f[0] - e[0] * f[2],
        nz = e[0] * f[1] - e[1] * f[0];
      const flat = inks[parts[t] % inks.length];
      for (const [j, v] of [a, b, c].entries()) {
        const ink = inkAt ? inkAt(parts[t], vertices[v + 2], v / 3) : flat;
        const o = t * 30 + j * 10;
        data[o] = vertices[v];
        data[o + 1] = vertices[v + 1];
        data[o + 2] = vertices[v + 2];
        data[o + 3] = nx;
        data[o + 4] = ny;
        data[o + 5] = nz;
        data[o + 6] = ink[0];
        data[o + 7] = ink[1];
        data[o + 8] = ink[2];
        data[o + 9] = parts[t];
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    count = n * 3;
  };

  // The way from one shape to another, drawn by draw's blend. The frame stays
  // the solid's (upload).
  const between = (corners: Float32Array, inkAt: InkAt) => {
    const data = pairedCorners(corners, inkAt);
    gl.bindBuffer(gl.ARRAY_BUFFER, second);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    pairs = data.byteLength / 44;
  };

  // The layers' inks, or none. They show under a lamp.
  let layers: LayerInks | undefined;
  let rows: [number, number] = [1, 1];
  const texture = gl.createTexture();
  const layered = (next?: LayerInks) => {
    layers = next;
    const n = next?.inks.length ?? 1;
    rows = [Math.min(n, 1024), Math.ceil(n / 1024)];
    const texels = new Uint8Array(4 * rows[0] * rows[1]);
    next?.inks.forEach((ink, i) =>
      texels.set([...ink.map((v) => Math.round(255 * v)), 255], 4 * i),
    );
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      rows[0],
      rows[1],
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      texels,
    );
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
      gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
      gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
  };
  layered();

  // The outcomes' inks, or none. They show under a lamp, where no layers do.
  let outcome: OutcomeMap | undefined;
  const chart = gl.createTexture();
  const outcomes = (next?: OutcomeMap) => {
    outcome = next;
    if (!next) return;
    gl.bindTexture(gl.TEXTURE_2D, chart);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      next.side,
      next.side,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      next.texels,
    );
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
      gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
      gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
  };

  // Motions are four numbers a piece (axis x, axis y, turn, rise); a piece
  // not listed stays where Go put it. Cut hides the half of the solid
  // nearer the viewer, beyond a vertical plane through its axis
  // x = y = 0, showing a section through it as it turns.
  const still = new Float32Array(64);
  const draw = (
    turn: Turn,
    background: [number, number, number],
    upright = false,
    motions: Float32Array = still,
    cut = false,
    // A direction in the solid's coordinates to light it from instead, as
    // a lamp beside it would, grazing a climbing relief's slopes (#768).
    lamp?: [number, number, number],
    // How far to draw between's shapes from the first to the second, below 1
    // (the solid itself), and the height whose level faces alone keep their
    // ink, with the ink the rest fade to; printed stops the print there, and
    // sloped says that faces it passes slope.
    shape: {
      blend?: number;
      lit?: number;
      faint?: [number, number, number];
      printed?: number;
      sloped?: boolean;
      // A ribbon's edge followed to a place, in parts, with the last of them
      // in an ink of their own.
      trail?: { to: number; head: number; ink: Rgb; headInk: Rgb };
    } = {},
  ) => {
    const width = canvas.clientWidth,
      height = canvas.clientHeight;
    const ratio = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * ratio))
      canvas.width = Math.round(width * ratio);
    if (canvas.height !== Math.round(height * ratio))
      canvas.height = Math.round(height * ratio);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(background[0], background[1], background[2], 1);
    gl.enable(gl.DEPTH_TEST);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!count) return;
    const basis = turnBasis(turn, upright);
    gl.useProgram(program);
    gl.uniform3fv(u("right"), basis.right);
    gl.uniform3fv(u("up"), basis.up);
    gl.uniform3fv(u("back"), basis.back);
    gl.uniform3fv(u("center"), center);
    // Else from above the viewer's left shoulder, fixed to the view.
    const light =
      lamp ??
      [0, 1, 2].map(
        (k) =>
          -0.35 * basis.right[k] + 0.6 * basis.up[k] + 0.72 * basis.back[k],
      );
    const long = Math.hypot(...light);
    gl.uniform3fv(
      u("light"),
      light.map((v) => v / long),
    );
    gl.uniform1f(u("graze"), lamp ? 1 : 0);
    gl.uniform1f(u("scale"), (0.92 * turn.zoom) / radius);
    gl.uniform1f(u("aspect"), width / Math.max(1, height));
    gl.uniform1f(u("depth"), 0.9 / (0.92 * Math.max(turn.zoom, 1)));
    const all = new Float32Array(64);
    all.set(motions.subarray(0, 64));
    gl.uniform4fv(u("motion"), all);
    gl.uniform1f(u("cut"), cut ? 1 : 0);
    gl.uniform3fv(u("cutNormal"), [basis.back[0], basis.back[1], 0]);
    const blending = pairs > 0 && (shape.blend ?? 1) < 1;
    gl.uniform1f(u("blend"), blending ? shape.blend! : 0);
    gl.uniform3fv(u("lit"), [
      shape.lit ?? 0,
      shape.lit === undefined ? 0 : 1,
      blending ? 1 : 0,
    ]);
    gl.uniform3fv(u("faint"), shape.faint ?? background);
    gl.uniform3fv(u("dimTo"), shape.faint ?? background);
    gl.uniform1f(u("printed"), shape.printed ?? 1e9);
    const trail = shape.trail;
    gl.uniform3fv(u("trail"), trail ? [trail.to, 1, trail.head] : [0, 0, 0]);
    gl.uniform3fv(u("trailInk"), trail?.ink ?? [0, 0, 0]);
    gl.uniform3fv(u("headInk"), trail?.headInk ?? [0, 0, 0]);
    const inked = lamp ? layers : undefined;
    gl.uniform3fv(
      u("layering"),
      inked ? [inked.first, inked.height, inked.inks.length] : [0, 1, 0],
    );
    gl.uniform2fv(
      u("ground"),
      inked ? [inked.floor.top, inked.floor.layer] : [0, 1],
    );
    gl.uniform2fv(u("layerRows"), rows);
    gl.uniform1i(u("layerInks"), 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    const shown = lamp && !inked ? outcome : undefined;
    gl.uniform1i(u("outcomes"), 1);
    if (shown) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, chart);
      gl.activeTexture(gl.TEXTURE0);
      const half = (shown.side * shown.step) / 2;
      gl.uniform3fv(u("outcomeAt"), [
        shown.off[0] - half,
        shown.off[1] - half,
        1 / (2 * half),
      ]);
    }
    gl.uniform1f(u("outcomeShare"), shown ? outcomeShare : 0);
    const ring = inked?.ring;
    gl.uniform3fv(
      u("ring"),
      ring ? [ring.radius, ring.from, ring.to] : [0, 2, 1],
    );
    gl.uniform3fv(u("ringInk"), ring?.ink ?? [0, 0, 0]);
    const stages = shape.sloped && shape.printed !== undefined ? [1, 2] : [0];
    const paint = (corners: number) => {
      for (const stage of stages) {
        gl.uniform1f(u("stage"), stage);
        gl.uniform2fv(u("stop"), [shape.printed ?? 0, stage]);
        gl.drawArrays(gl.TRIANGLES, 0, corners);
      }
    };
    if (blending) {
      gl.bindBuffer(gl.ARRAY_BUFFER, second);
      for (const [name, size, type, from] of [
        ["position", 3, gl.FLOAT, 0],
        ["normal", 3, gl.FLOAT, 12],
        ["to", 3, gl.FLOAT, 24],
        ["color", 3, gl.UNSIGNED_BYTE, 36],
        ["inkTo", 3, gl.UNSIGNED_BYTE, 40],
      ] as const) {
        gl.enableVertexAttribArray(at(name));
        gl.vertexAttribPointer(at(name), size, type, true, 44, from);
      }
      gl.disableVertexAttribArray(at("part"));
      gl.vertexAttrib1f(at("part"), 0);
      paint(pairs);
      return;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    for (const name of ["to", "inkTo"]) {
      gl.disableVertexAttribArray(at(name));
      gl.vertexAttrib3f(at(name), 0, 0, 0);
    }
    const stride = 40;
    for (const [i, name] of ["position", "normal", "color"].entries()) {
      gl.enableVertexAttribArray(at(name));
      gl.vertexAttribPointer(at(name), 3, gl.FLOAT, false, stride, 12 * i);
    }
    gl.enableVertexAttribArray(at("part"));
    gl.vertexAttribPointer(at("part"), 1, gl.FLOAT, false, stride, 36);
    paint(count);
  };

  return {
    upload,
    between,
    layered,
    outcomes,
    draw,
    dispose: () => {
      gl.deleteTexture(texture);
      gl.deleteTexture(chart);
      gl.deleteBuffer(buffer);
      gl.deleteBuffer(second);
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    },
  };
}
