// What an observer sees through the turning slits, drawn from Go's table of
// sightlines (zoetrope.View): for each column, when a slit opens its line of
// sight and where that line then meets the pictures. The same program draws
// the page, its stills and its movies, each at its own size.
//
// The light of each display refresh is added up over the time it covers, as
// an eye would receive it, so a slit narrower than its travel between two
// refreshes is neither missed nor doubled. Light is added in linear values
// and only then encoded for the screen.
//
// Every picture has the same orbit, so it is drawn once, as are the three
// marks; each picture is their places alone. Any number of pictures costs
// the same memory and is drawn at the view's own resolution.
import {
  clearing,
  floor,
  markPaths,
  mostBacks,
  orbitPaths,
  rim,
  type Turning,
  type ZoetropeBuild,
} from "./model";

const vertex = `#version 300 es
in vec2 p;
void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

// Pictures in a row of the places' texture, two texels each.
const placesRow = 512;
// The most slits followed one by one in a refresh.
const mostSlits = 8;

const fragment = `#version 300 es
precision highp float;
precision highp sampler2DArray;
uniform sampler2D table, places, orbit;
uniform sampler2DArray marks;
uniform vec2 size;       // canvas, pixels
uniform vec2 look;       // the slopes at its center
uniform float perPixel;  // slope per pixel
uniform float edge, columns, count, width, tall, pitch;
uniform vec4 band;       // slits' lower and upper ends, rim, floor
uniform vec3 eye;        // distance, height, outer radius
uniform float shell, slit, joints;
uniform vec2 turned;     // the drum at this refresh's start and end
uniform float held, forward;
uniform float backs[${mostBacks}]; // where it turned back before, latest first
uniform int turnings;
uniform int samples;     // of the picture sweeping past while a slit is open
uniform vec3 shade;      // light inside, the black drum's shade, gain
uniform vec3 room;
uniform vec4 clearing;   // the ellipse kept clear of the orbit; half a mark's box
uniform float edging;    // millimeters of height a pixel covers
uniform float detail;    // mip level of the orbit and the marks
uniform vec3 inks[3];
uniform vec3 line;
out vec4 color;

float crossing(float slope, float r, float side) {
  // Not the difference of two squares of a distant eye's distance, which
  // would keep few digits of the drum.
  float a = 1.0 + slope * slope, off = slope * eye.x;
  float d = a * r * r - off * off;
  return (eye.x + side * sqrt(max(d, 0.0))) / a;
}
// Picture k at x from its middle and z up.
vec3 picture(float k, float x, float z) {
  float ink = textureLod(orbit, vec2(x / width + 0.5, 1.0 - z / tall), detail).r;
  ivec2 at = ivec2(2 * (int(k) % ${placesRow}), int(k) / ${placesRow});
  vec4 ab = texelFetch(places, at, 0);
  vec2 bodies[3] = vec2[3](ab.xy, ab.zw, texelFetch(places, at + ivec2(1, 0), 0).xy);
  vec3 c = vec3(1.0);
  for (int i = 0; i < 3; i++) {
    float away = (length((vec2(x, z) - bodies[i]) / clearing.xy) - 1.0) * clearing.y;
    ink *= clamp(away / edging + 0.5, 0.0, 1.0);
  }
  c = mix(c, line, ink);
  for (int i = 0; i < 3; i++) {
    vec2 q = (vec2(x, z) - bodies[i]) / clearing.zw;
    if (max(abs(q.x), abs(q.y)) < 1.0)
      c = mix(c, inks[i], textureLod(marks, vec3(q.x * 0.5 + 0.5, 0.5 - q.y * 0.5, float(i)), detail).r);
  }
  return c;
}
// The inside's light where a line meets it, along the strip and up: the
// pictures, and around them the drum's own black, or the room past a slit.
vec3 inside(float along, float z) {
  float k = floor(along / width + 0.5), x = along - k * width;
  float s = joints > 0.5 ? width * 0.5 - abs(x) : abs(x);
  // White sends back 0.8 of the light.
  vec3 wall = z > band.x && z < band.y && s < slit * 0.5 ? room : vec3(shade.y) * shade.x / 0.8;
  float on = clamp(z / edging + 0.5, 0.0, 1.0) * clamp((tall - z) / edging + 0.5, 0.0, 1.0);
  return on > 0.0 ? mix(wall, picture(mod(k, count), x, z) * shade.x, on) : wall;
}
// How much of the way to u, in pitches, lies within slits at whole numbers.
float slitsUpTo(float u) {
  float half_ = slit * 0.5 / (pitch * shell), n = floor(u + 0.5);
  return 2.0 * half_ * n + clamp(u - n, -half_, half_);
}
vec3 encode(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(12.92 * c, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, vec3(greaterThan(c, vec3(0.0031308))));
}
void main() {
  vec2 s = look + (gl_FragCoord.xy - size * 0.5) * perPixel;
  float tangent = eye.z / sqrt(eye.x * eye.x - eye.z * eye.z);
  if (abs(s.x) >= tangent) { color = vec4(encode(room), 1.0); return; }
  float out0 = eye.y + crossing(s.x, eye.z, -1.0) * s.y;
  if (out0 < -band.w) { color = vec4(encode(room), 1.0); return; }
  bool known = abs(s.x) < edge;
  // Between two columns' middles the table changes smoothly. A column that
  // never opens leaves the line to its neighbor.
  float column = (s.x / edge * 0.5 + 0.5) * columns - 0.5;
  int c = int(clamp(floor(column), 0.0, columns - 2.0));
  float f = clamp(column - float(c), 0.0, 1.0);
  vec4 a = texelFetch(table, ivec2(2 * c, 0), 0), a1 = texelFetch(table, ivec2(2 * c + 2, 0), 0);
  if (a.y <= a.x) f = 1.0;
  if (a1.y <= a1.x) f = 0.0;
  a = mix(a, a1, f);
  vec4 b = mix(texelFetch(table, ivec2(2 * c + 1, 0), 0), texelFetch(table, ivec2(2 * c + 3, 0), 0), f);
  if (out0 > band.z) {
    // Over the rim: the far wall's inside, straight, or the room.
    float z = eye.y + crossing(s.x, shell, 1.0) * s.y;
    if (z > band.z) { color = vec4(encode(room), 1.0); return; }
    // Its slits are found by their own bearing from the axis, and the share
    // of the refresh one spends there exactly, over at least a pixel.
    float depth = crossing(s.x, shell, 1.0), pixel = perPixel * depth / (pitch * shell);
    vec2 swept = (turned + atan(depth * s.x, depth - eye.x)) / pitch + joints * 0.5;
    swept += vec2(-0.5, 0.5) * max(0.0, pixel - (swept.y - swept.x));
    float open = z > band.x && z < band.y
      ? (slitsUpTo(swept.y) - slitsUpTo(swept.x)) / (swept.y - swept.x) : 0.0;
    color = vec4(encode(mix(vec3(shade.y) * shade.x / 0.8, room, open)), 1.0);
    return;
  }
  vec3 wall = vec3(shade.y);
  vec3 light = wall;
  float in0 = eye.y + b.w * s.y;
  // The slits' ends, softened over a pixel.
  float clears = clamp((min(out0, in0) - band.x) / edging + 0.5, 0.0, 1.0)
    * clamp((band.y - max(out0, in0)) / edging + 0.5, 0.0, 1.0);
  if (known && a.y > a.x && clears > 0.0) {
    float z = eye.y + b.y * s.y, middle = 0.5 * (a.x + a.y);
    float share = 0.0;
    vec3 seen = vec3(0.0);
    float first, last;
    if (held > 0.5) {
      // As lastSlit (model.ts).
      float end = forward > 0.0 ? turned.y : turned.x, way = forward;
      for (int i = 0; i <= turnings; i++) {
        first = way * floor(way * (end - middle) / pitch);
        if (i == turnings || way * (middle + first * pitch - backs[i]) >= 0.0) break;
        end = backs[i];
        way = -way;
      }
      last = first;
    } else {
      first = ceil((turned.x - a.y) / pitch);
      last = floor((turned.y - a.x) / pitch);
    }
    // Past ${mostSlits} slits in one refresh, as many spread evenly stand for all.
    float passing = last - first + 1.0, stands = max(1.0, passing / ${mostSlits}.0);
    for (int n = 0; n < ${mostSlits}; n++) {
      float j = first + floor((float(n) + 0.5) * stands);
      if (j > last) break;
      float lo = a.x + j * pitch, hi = a.y + j * pitch, part = (a.y - a.x) / pitch;
      if (held < 0.5) {
        lo = max(lo, turned.x); hi = min(hi, turned.y);
        part = turned.y > turned.x ? stands * (hi - lo) / (turned.y - turned.x) : 1.0;
      }
      vec3 sum = vec3(0.0);
      for (int i = 0; i < samples; i++) {
        float q = (mix(lo, hi, (float(i) + 0.5) / float(samples)) - a.x - j * pitch) / (a.y - a.x);
        float along = a.z * (2.0 * q * q - 3.0 * q + 1.0) + a.w * 4.0 * q * (1.0 - q) + b.x * q * (2.0 * q - 1.0);
        sum += inside(along + j * width, z);
      }
      seen += sum / float(samples) * part;
      share += part;
    }
    light = mix(wall, seen + wall * max(0.0, 1.0 - share), clears);
  }
  color = vec4(encode(light * shade.z), 1.0);
}`;

const program = (gl: WebGL2RenderingContext) => {
  const compile = (type: number, source: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
      throw new Error(`The view could not start: ${gl.getShaderInfoLog(s)}`);
    return s;
  };
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl.VERTEX_SHADER, vertex));
  gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fragment));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS))
    throw new Error("The view could not start.");
  return p;
};

// How bright a white picture is drawn, of the screen's white.
const white = 0.85;
// A picture sweeps past in steps of a pixel and a half, up to so many: past
// that a live view would cost more than its smoother blur is worth, while a
// file takes the time it needs.
const liveSamples = 24,
  fileSamples = 64;
// The most pixels along a side of the orbit's drawing.
const finest = 4096;

export type Inks = { marks: [string, string, string]; orbit: string };
export type Moment = {
  // The drum's turning over this refresh, radians, and how it got there.
  from: number;
  path: Turning;
  // Each glimpse held until the next, rather than the light as it comes.
  held: boolean;
  closer: boolean;
  room: string;
};
type Size = { width: number; height: number };

const linear = (color: string) =>
  [1, 3, 5].map((k) => {
    const v = parseInt(color.slice(k, k + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
const zoomOf = (closer: boolean) => (closer ? 1.9 : 1);
// Slope per pixel of a view so many pixels tall: the slits' height fills
// most of it.
const slopePer = (d: ZoetropeBuild["drum"], closer: boolean, pixels: number) =>
  (1.5 * (d.slitTop - d.slitBottom)) /
  (d.distance - d.shell - d.wall) /
  zoomOf(closer) /
  Math.max(1, pixels);

export function createObserver(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl2", {
    antialias: false,
    preserveDrawingBuffer: true,
  });
  if (!gl) throw new Error("The view through the slits needs WebGL 2.");
  const p = program(gl);
  gl.useProgram(p);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 3, -1, -1, 3]),
    gl.STATIC_DRAW,
  );
  const at = gl.getAttribLocation(p, "p");
  gl.enableVertexAttribArray(at);
  gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
  const u = (n: string) => gl.getUniformLocation(p, n);
  const textures = ["table", "places", "orbit", "marks"].map((name, unit) => {
    gl.uniform1i(u(name), unit);
    return gl.createTexture();
  });
  let build: ZoetropeBuild | null = null,
    inks: Inks | null = null,
    // Pixels a millimeter of the orbit's and the marks' drawings.
    fine = 1;

  const bind = (unit: number, target: number) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(target, textures[unit]);
  };
  const numbers = (unit: number, data: Float32Array, width: number) => {
    bind(unit, gl.TEXTURE_2D);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA32F,
      width,
      data.length / 4 / width,
      0,
      gl.RGBA,
      gl.FLOAT,
      data,
    );
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
      gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
  };
  const smooth = (target: number) => {
    gl.generateMipmap(target);
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
      gl.texParameteri(target, k, gl.CLAMP_TO_EDGE);
  };
  // A drawing in white on black, its origin and millimeters set.
  const sheet = (
    width: number,
    height: number,
    draw: (c: CanvasRenderingContext2D) => void,
  ) => {
    const s = document.createElement("canvas");
    s.width = Math.max(1, Math.round(width * fine));
    s.height = Math.max(1, Math.round(height * fine));
    const c = s.getContext("2d", { alpha: false })!;
    c.fillStyle = "#000";
    c.fillRect(0, 0, s.width, s.height);
    c.scale(s.width / width, s.height / height);
    c.fillStyle = c.strokeStyle = "#fff";
    draw(c);
    return s;
  };
  // Half a mark's box, with clearance for its edges to fade in.
  const box = (b: ZoetropeBuild) => {
    const h = b.strip.style.body * 0.55;
    return { x: h * b.strip.style.stretch, y: h };
  };

  return {
    // Takes a drum, its pictures drawn for a view so many pixels tall.
    load(b: ZoetropeBuild, colors: Inks, pixels: number) {
      build = b;
      inks = colors;
      const s = b.strip;
      numbers(0, Float32Array.from(b.view.table), 2 * b.view.columns);
      const n = s.places.length;
      const spots = new Float32Array(8 * placesRow * Math.ceil(n / placesRow));
      s.places.forEach((bodies, k) =>
        bodies.forEach(({ x, y }, i) => spots.set([x, y], 8 * k + 2 * i)),
      );
      numbers(1, spots, 2 * placesRow);
      const most = Math.min(finest, gl.getParameter(gl.MAX_TEXTURE_SIZE));
      const d = b.drum;
      fine = Math.min(
        most / Math.max(s.tileWidth, s.tileHeight),
        1 / ((d.distance + d.radius) * slopePer(d, true, pixels)),
      );
      bind(2, gl.TEXTURE_2D);
      const orbit = sheet(s.tileWidth, s.tileHeight, (c) => {
        c.translate(s.tileWidth / 2, s.tileHeight);
        c.lineWidth = s.style.line;
        c.lineJoin = "round";
        for (const path of orbitPaths(s)) c.stroke(new Path2D(path));
      });
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, orbit);
      smooth(gl.TEXTURE_2D);
      orbit.width = orbit.height = 0;
      bind(3, gl.TEXTURE_2D_ARRAY);
      const half = box(b);
      markPaths(s).forEach((path, i) => {
        const drawn = sheet(2 * half.x, 2 * half.y, (c) => {
          c.translate(half.x, half.y);
          c.fill(new Path2D(path), "evenodd");
        });
        if (!i)
          gl.texImage3D(
            gl.TEXTURE_2D_ARRAY,
            0,
            gl.R8,
            drawn.width,
            drawn.height,
            3,
            0,
            gl.RED,
            gl.UNSIGNED_BYTE,
            null,
          );
        gl.texSubImage3D(
          gl.TEXTURE_2D_ARRAY,
          0,
          0,
          0,
          i,
          drawn.width,
          drawn.height,
          1,
          gl.RED,
          gl.UNSIGNED_BYTE,
          drawn,
        );
        drawn.width = drawn.height = 0;
      });
      smooth(gl.TEXTURE_2D_ARRAY);
      const trouble = gl.getError();
      if (trouble)
        throw new Error(
          `This browser could not hold the pictures (WebGL error ${trouble}).`,
        );
    },
    // How far a drag across some screen pixels turns the drum, as if its
    // near side followed the pointer.
    radians(pixels: number, closer: boolean) {
      if (!build) return 0;
      const d = build.drum,
        out = d.shell + d.wall;
      return (
        (pixels *
          slopePer(d, closer, canvas.clientHeight) *
          (d.distance - out)) /
        out
      );
    },
    // Draws a moment at a size in pixels, or at the canvas's own on screen.
    draw(m: Moment, size?: Size) {
      if (!build || !inks || !(size || canvas.clientWidth)) return;
      const { drum: d, strip: s, view, optics } = build;
      const ratio = Math.min(2, devicePixelRatio || 1);
      const w = size?.width ?? Math.round(canvas.clientWidth * ratio),
        h = size?.height ?? Math.round(canvas.clientHeight * ratio);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      // A file is drawn whole or not at all.
      if (size && (gl.drawingBufferWidth !== w || gl.drawingBufferHeight !== h))
        throw new Error(
          `This device could draw only ${gl.drawingBufferWidth} × ${gl.drawingBufferHeight} of the ${w} × ${h} picture. Choose a smaller size.`,
        );
      gl.viewport(0, 0, w, h);
      const pitch = (2 * Math.PI) / d.count,
        round = 2 * Math.PI;
      // Held near 0, where single precision is finest.
      const to = m.path.turned;
      const base = Math.floor(Math.min(m.from, to) / round) * round;
      const lo = Math.min(m.from, to) - base,
        hi = Math.max(m.from, to) - base;
      const inside = (build.light.paper - build.light.veil) / optics.open,
        outside = build.light.veil / (1 - optics.open);
      // The brightest white a refresh receives: slits that open for less
      // than the refresh lasts light only part of it, each whole pitch that
      // passes bringing one and what is left over at most another.
      const pitches = (hi - lo) / pitch,
        passed = Math.floor(pitches);
      const part = m.held
        ? optics.open
        : pitches > 0
          ? (passed * optics.open + Math.min(optics.open, pitches - passed)) /
            pitches
          : 1;
      const gain = white / (part * inside + (1 - part) * outside);
      const perPixel = slopePer(d, m.closer, h);
      const covers = perPixel * (d.distance + d.radius);
      const level = Math.max(0, Math.log2(covers * fine));
      const clear = clearing(s),
        half = box(build);
      gl.uniform2f(u("size"), w, h);
      gl.uniform2f(
        u("look"),
        0,
        (d.tileHeight / 2 - d.height) / (d.distance + d.radius),
      );
      gl.uniform1f(u("perPixel"), perPixel);
      gl.uniform1f(u("edge"), view.edge);
      gl.uniform1f(u("columns"), view.columns);
      gl.uniform1f(u("count"), d.count);
      gl.uniform1f(u("width"), s.tileWidth);
      gl.uniform1f(u("tall"), d.tileHeight);
      gl.uniform1f(u("pitch"), pitch);
      gl.uniform4f(u("band"), d.slitBottom, d.slitTop, d.slitTop + rim, floor);
      gl.uniform3f(u("eye"), d.distance, d.height, d.shell + d.wall);
      gl.uniform1f(u("shell"), d.shell);
      gl.uniform2f(u("turned"), lo, hi);
      gl.uniform1f(u("held"), m.held ? 1 : 0);
      gl.uniform1f(u("forward"), m.path.clockwise ? -1 : 1);
      gl.uniform1i(u("turnings"), m.path.backs.length);
      if (m.path.backs.length)
        gl.uniform1fv(u("backs"), m.path.backs.map((v) => v - base).reverse());
      gl.uniform1f(u("joints"), optics.overJoints ? 1 : 0);
      gl.uniform1f(u("slit"), d.slit);
      gl.uniform3f(u("shade"), inside, outside, gain);
      gl.uniform3f(u("room"), ...linear(m.room));
      gl.uniform4f(u("clearing"), clear.x, clear.y, half.x, half.y);
      gl.uniform1f(u("edging"), covers);
      gl.uniform1f(u("detail"), level);
      gl.uniform1i(
        u("samples"),
        Math.max(
          6,
          Math.min(
            size ? fileSamples : liveSamples,
            Math.ceil(optics.blur / optics.stretch / covers / 1.5),
          ),
        ),
      );
      gl.uniform3fv(u("inks"), inks.marks.flatMap(linear));
      gl.uniform3f(u("line"), ...linear(inks.orbit));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() {
      for (const t of textures) gl.deleteTexture(t);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(p);
    },
  };
}
export type Observer = ReturnType<typeof createObserver>;
