// The Menger study's drawing: a generation's boundary as Go made it
// (tangentGardenRecursiveSurface), each unit square's two triangles in the
// ink of the generation that exposed it, flat-shaded under the 3D
// notebook's orthographic turntable with z drawn vertical (turnBasis,
// upright). Each vertex carries its lattice point, its face's direction,
// its cell and its generation as bytes; the lattice lines' places come from
// one table (axisTable), so the carving motion moves lines and never makes
// geometry, and at a whole generation every vertex is k/3ⁿ along each
// axis, the solid's own lattice. Rendering only: the camera never reaches
// a request.
import { turnBasis } from "../paths/viewer";
import type { MengerSurface, MengerView } from "./model";
import { axisTable, exposedBy, kept } from "./model";

// The largest lattice the table holds: generation 4's 81 cells and one.
const tableSize = 82;

const vertexSource = `
attribute vec3 lattice;
attribute float face;
attribute vec3 cell;
attribute float generation;
uniform float table[${tableSize}];
uniform vec3 right, up, back;
uniform vec2 scale, pan;
uniform vec3 inks[5];
uniform vec3 background;
uniform vec3 block;
uniform float blockSize, selecting;
uniform vec2 cutNormal;
varying vec3 shade;
varying float side;
void main() {
  vec3 p = vec3(table[int(lattice.x + 0.5)], table[int(lattice.y + 0.5)], table[int(lattice.z + 0.5)]) - 0.5;
  float axis = floor(face / 2.0 + 0.25);
  float sign = mod(face, 2.0) > 0.5 ? 1.0 : -1.0;
  vec3 n = sign * vec3(axis < 0.5 ? 1.0 : 0.0, abs(axis - 1.0) < 0.5 ? 1.0 : 0.0, axis > 1.5 ? 1.0 : 0.0);
  side = dot(p.xy, cutNormal);
  vec3 ink = inks[int(min(generation, 4.0) + 0.5)];
  vec3 light = normalize(-0.35 * right + 0.6 * up + 0.72 * back);
  float lambert = max(dot(n, light), 0.0);
  float rim = pow(1.0 - abs(dot(n, back)), 2.0);
  vec3 lit = ink * (0.45 + 0.7 * lambert) + 0.1 * rim + 0.12 * pow(lambert, 12.0);
  if (selecting > 0.5) {
    vec3 b = floor((cell + 0.5) / blockSize);
    bool inside = all(lessThan(abs(b - block), vec3(0.5)));
    lit = inside ? lit : mix(lit, background, 0.72);
  }
  shade = lit;
  float x = dot(p, right) - pan.x, y = dot(p, up) - pan.y;
  gl_Position = vec4(x * scale.x, y * scale.y, -dot(p, back) * 1.1, 1.0);
}`;
const fragmentSource = `
precision mediump float;
varying vec3 shade;
varying float side;
uniform float cut;
void main() {
  if (cut > 0.5 && side > 0.0) discard;
  gl_FragColor = vec4(shade, 1.0);
}`;

// Clip units per cube edge across and up: the cube's circumscribed
// sphere, √3/2 in radius, fills 92% of the drawing's shorter side at zoom
// 1.
export function clipScale(view: MengerView, width: number, height: number) {
  const k = (0.92 * view.zoom) / (Math.sqrt(3) / 2);
  const aspect = width / Math.max(1, height);
  return [k / Math.max(aspect, 1), k * Math.min(aspect, 1)] as const;
}
// The view's directions in the cube's coordinates, z drawn vertical.
export const mengerBasis = (view: MengerView) =>
  turnBasis({ yaw: view.yaw, pitch: view.pitch, zoom: 1 }, true);
// The cut's plane through the cube's vertical axis, facing the viewer.
const cutNormalOf = (back: readonly number[]) => {
  const l = Math.hypot(back[0], back[1]);
  return l > 1e-9 ? [back[0] / l, back[1] / l] : [1, 0];
};

export type Drawn = {
  view: MengerView;
  // The carving's shares per generation (sharesAt); all 1 for a whole
  // generation.
  shares: number[];
  inks: [number, number, number][];
  background: [number, number, number];
  cut: boolean;
  // The selected piece's cell on its own generation's lattice, and that
  // generation.
  block?: { cell: readonly number[]; generation: number };
};

export function createMengerViewer(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl", {
    antialias: true,
    preserveDrawingBuffer: true,
  });
  if (!gl) throw new Error("The drawing needs WebGL.");
  const compile = (type: number, source: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
      throw new Error("The drawing's shader could not compile.");
    return s;
  };
  const program = gl.createProgram()!;
  const vs = compile(gl.VERTEX_SHADER, vertexSource),
    fs = compile(gl.FRAGMENT_SHADER, fragmentSource);
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw new Error("The drawing could not start.");
  const at = (n: string) => gl.getAttribLocation(program, n);
  const u = (n: string) => gl.getUniformLocation(program, n);
  const buffer = gl.createBuffer();
  let count = 0,
    depth = 0;
  // Eight bytes a vertex: the lattice point, the face's direction
  // (2·axis, +1 facing up the axis), the cell, the generation.
  const upload = (s: MengerSurface) => {
    const n = s.exposed.length,
      side = s.side;
    const data = new Uint8Array(n * 24);
    const L = s.lattice,
      T = s.triangles;
    for (let t = 0; t < n; t++) {
      const a = 3 * T[3 * t],
        b = 3 * T[3 * t + 1],
        c = 3 * T[3 * t + 2];
      const e = [L[b] - L[a], L[b + 1] - L[a + 1], L[b + 2] - L[a + 2]],
        f = [L[c] - L[a], L[c + 1] - L[a + 1], L[c + 2] - L[a + 2]];
      const normal = [
        e[1] * f[2] - e[2] * f[1],
        e[2] * f[0] - e[0] * f[2],
        e[0] * f[1] - e[1] * f[0],
      ];
      const axis = normal.findIndex((v) => v !== 0);
      const code = 2 * axis + (normal[axis] > 0 ? 1 : 0);
      const k = s.cell[t];
      const cx = Math.floor(k / (side * side)),
        cy = Math.floor(k / side) % side,
        cz = k % side;
      for (const [j, v] of [a, b, c].entries()) {
        const o = t * 24 + j * 8;
        data[o] = L[v];
        data[o + 1] = L[v + 1];
        data[o + 2] = L[v + 2];
        data[o + 3] = code;
        data[o + 4] = cx;
        data[o + 5] = cy;
        data[o + 6] = cz;
        data[o + 7] = s.exposed[t];
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    count = n * 3;
    depth = s.depth;
  };

  // Draws at the canvas's own pixels, or at size for an export's canvas.
  const draw = (d: Drawn, size?: { width: number; height: number }) => {
    let width: number, height: number;
    if (size) {
      if (canvas.width !== size.width) canvas.width = size.width;
      if (canvas.height !== size.height) canvas.height = size.height;
      width = size.width;
      height = size.height;
    } else {
      const ratio = window.devicePixelRatio || 1;
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      if (canvas.width !== Math.round(width * ratio))
        canvas.width = Math.round(width * ratio);
      if (canvas.height !== Math.round(height * ratio))
        canvas.height = Math.round(height * ratio);
    }
    gl.viewport(0, 0, canvas.width, canvas.height);
    const [r, g, b] = d.background;
    gl.clearColor(r, g, b, 1);
    gl.enable(gl.DEPTH_TEST);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!count) return;
    const basis = mengerBasis(d.view);
    gl.useProgram(program);
    gl.uniform1fv(u("table"), padded(axisTable(depth, d.shares)));
    gl.uniform3fv(u("right"), basis.right);
    gl.uniform3fv(u("up"), basis.up);
    gl.uniform3fv(u("back"), basis.back);
    gl.uniform2fv(u("scale"), clipScale(d.view, width, height));
    gl.uniform2fv(u("pan"), [d.view.panX, d.view.panY]);
    const inks = new Float32Array(15);
    for (let i = 0; i < 5; i++) inks.set(d.inks[i % d.inks.length], 3 * i);
    gl.uniform3fv(u("inks"), inks);
    gl.uniform3fv(u("background"), d.background);
    gl.uniform1f(u("selecting"), d.block ? 1 : 0);
    gl.uniform3fv(u("block"), d.block ? [...d.block.cell] : [0, 0, 0]);
    gl.uniform1f(
      u("blockSize"),
      d.block ? 3 ** (depth - d.block.generation) : 1,
    );
    gl.uniform1f(u("cut"), d.cut ? 1 : 0);
    gl.uniform2fv(u("cutNormal"), cutNormalOf(basis.back));
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    const attribute = (name: string, size: number, offset: number) => {
      const loc = at(name);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.UNSIGNED_BYTE, false, 8, offset);
    };
    attribute("lattice", 3, 0);
    attribute("face", 1, 3);
    attribute("cell", 3, 4);
    attribute("generation", 1, 7);
    gl.drawArrays(gl.TRIANGLES, 0, count);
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
    get depth() {
      return depth;
    },
    dispose: () => {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    },
  };
}

const padded = (t: Float32Array) => {
  const out = new Float32Array(tableSize);
  out.set(t.subarray(0, tableSize));
  return out;
};

// The kept cell under a point of the drawing, at a whole generation n, and
// the generation that exposed the face seen there: a ray from the point,
// away from the viewer, walked cell by cell through the lattice (Amanatides
// and Woo), starting where it enters the cube or, with the cut, where it
// crosses into the half the cut keeps. A ray that starts inside a kept cell
// the cut opens sees that cell's inside. x and y are clip coordinates, −1
// to 1 across and up.
export function pickCell(
  n: number,
  view: MengerView,
  x: number,
  y: number,
  width: number,
  height: number,
  cut: boolean,
): { cell: [number, number, number]; exposed: number } | undefined {
  const basis = mengerBasis(view);
  const [sx, sy] = clipScale(view, width, height);
  const across = x / sx + view.panX,
    upward = y / sy + view.panY;
  const side = 3 ** n;
  // In lattice units, the cube from 0 to side.
  const origin = [0, 1, 2].map(
    (k) =>
      (basis.right[k] * across + basis.up[k] * upward + basis.back[k] * 2) *
        side +
      side / 2,
  );
  const dir = [0, 1, 2].map((k) => -basis.back[k]);
  let enter = 0,
    leave = Infinity;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(dir[k]) < 1e-12) {
      if (origin[k] < 0 || origin[k] > side) return undefined;
      continue;
    }
    const a = (0 - origin[k]) / dir[k],
      b = (side - origin[k]) / dir[k];
    enter = Math.max(enter, Math.min(a, b));
    leave = Math.min(leave, Math.max(a, b));
  }
  if (enter > leave) return undefined;
  // With the cut, a ray that crosses into the kept half inside the solid
  // sees through it, to the far wall where the solid ends.
  let inside = false;
  if (cut) {
    // The kept half: (p − center)·cutNormal ≤ 0, horizontally.
    const c = cutNormalOf(basis.back);
    const at = (t: number) =>
      (origin[0] + dir[0] * t - side / 2) * c[0] +
      (origin[1] + dir[1] * t - side / 2) * c[1];
    const rate = dir[0] * c[0] + dir[1] * c[1];
    if (at(enter) > 0) {
      if (rate >= 0) return undefined;
      enter = Math.max(enter, -at(0) / rate);
      if (enter > leave) return undefined;
      inside = true;
    }
  }
  const t0 = enter + 1e-9;
  const cell = [0, 1, 2].map((k) =>
    Math.min(side - 1, Math.max(0, Math.floor(origin[k] + dir[k] * t0))),
  ) as [number, number, number];
  const step = dir.map((v) => (v > 0 ? 1 : -1));
  const next = [0, 1, 2].map((k) =>
    Math.abs(dir[k]) < 1e-12
      ? Infinity
      : (cell[k] + (dir[k] > 0 ? 1 : 0) - origin[k]) / dir[k],
  );
  const delta = dir.map((v) =>
    Math.abs(v) < 1e-12 ? Infinity : 1 / Math.abs(v),
  );
  // Entering through the cube's own face, a kept cell is seen at once;
  // from within the solid, the last kept cell before an empty one is.
  const through = inside && kept(cell[0], cell[1], cell[2], n);
  if (!through && kept(cell[0], cell[1], cell[2], n))
    return { cell: [...cell], exposed: 0 };
  for (let i = 0; i < 3 * side + 3; i++) {
    const was = [...cell] as [number, number, number];
    const k =
      next[0] < next[1]
        ? next[0] < next[2]
          ? 0
          : 2
        : next[1] < next[2]
          ? 1
          : 2;
    const out = next[k] > leave;
    cell[k] += step[k];
    next[k] += delta[k];
    const now = !out && kept(cell[0], cell[1], cell[2], n);
    if (through && !now)
      return {
        cell: was,
        exposed: out ? 0 : exposedBy(cell[0], cell[1], cell[2], n),
      };
    if (!through && now)
      return { cell: [...cell], exposed: exposedBy(was[0], was[1], was[2], n) };
    if (out) return undefined;
  }
  return undefined;
}
