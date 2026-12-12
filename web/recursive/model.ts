import type { PlotCamera } from "../planar-link";
import type { LineWeight } from "../line-weight";
import type { ReliefPhysical } from "../relief/model";
import type { Repeat } from "../timing";
import { tiered } from "../help";
import { count, plural, readout } from "../number-format";

// Recursive geometry: finite generations of the Sierpiński triangle and the
// Koch snowflake, built in Go (engine/recursive) with every node's
// ancestry. Definitions: docs/mathematics.md, Recursive geometry.

export type RecursiveFamily = "sierpinski" | "koch";

// engine/recursive.Request. Koch takes no ratio.
export type RecursiveRequest = {
  family: RecursiveFamily;
  generation: number;
  ratio?: number;
};

// A similarity z ↦ az + b, each complex number as [re, im].
export type RecursiveMap = { a: [number, number]; b: [number, number] };

// engine/recursive.Result, its per-node arrays as typed views: node i's
// points are points[2·arity·i …], its parent (−1 for a seed), the index
// of the map that made it (a seed's own index) and its generation.
export type RecursiveResult = {
  version: string;
  family: RecursiveFamily;
  depth: number;
  ratio?: number;
  arity: number;
  branching: number;
  levels: number[];
  primitives: number;
  nodes: number;
  bytes: number;
  maps: RecursiveMap[];
  seedMaps?: RecursiveMap[];
  points: Float64Array;
  parent: Int32Array;
  map: Int32Array;
  generation: Int32Array;
};

// Playing the generations: their timing, and how it repeats.
export type RecursiveMotion = { duration: number; repeat: Repeat };

export type RecursiveStudy = {
  family: RecursiveFamily;
  generation: number;
  // The Sierpiński maps' common ratio; kept while the snowflake is shown.
  ratio: number;
  // The selected piece's address, the indices of its maps from the seed
  // (for Koch, the seed edge first). Absent when nothing is selected.
  selected?: number[];
  view: PlotCamera;
  motion: RecursiveMotion;
  weight: LineWeight;
  // Follow selection: frame each newly selected piece, and the view to
  // return to when following ends.
  follow?: boolean;
  viewBeforeFollow?: PlotCamera;
  // Make physical's settings, once opened (relief/model.ts); the
  // generation and ratio it prints are the study's.
  physical?: ReliefPhysical;
};

// engine/recursive's admission limits, and the page's own.
export const recursiveLimits = {
  ratio: [0.25, 0.5] as [number, number],
  // The longest address a link may carry: a triangle at generation 13 (a
  // Koch segment at generation 10 has 11 entries).
  address: 13,
  // Deep enough for Follow selection to frame the smallest piece, a
  // generation-13 triangle at ratio 1/4 (about 2.6e−8 across); the
  // drawing's coordinates stay page-sized at any zoom (paths.ts).
  zoom: [0.5, 1e8] as [number, number],
  duration: [0.1, 3600] as [number, number],
} as const;

export const recursivePage = { width: 1000, height: 760 };

// One family's capabilities, labels, help and explanations. Components
// read the descriptor; they do not branch on the family's name.
export type FamilyDescriptor = {
  id: RecursiveFamily;
  label: string;
  // What one piece is called.
  piece: string;
  pieces: string;
  maxGeneration: number;
  // Whether the maps take an editable ratio.
  ratio: boolean;
  seeds: number;
  branching: number;
  intro: string;
  // How generation n is drawn: filled regions or a closed boundary.
  regions: boolean;
  // The model point at the page's middle, and page units per model unit.
  frame: { cx: number; cy: number; scale: number };
  // The seeds' and maps' names, in the order of their indices.
  seedNames: string[];
  mapNames: string[];
  // A piece's three ancestor families, by its first address entry.
  branchNames: string[];
  generationHelp: ReturnType<typeof tiered<string>>;
  // What the drawing shows when pieces under a pixel are drawn coarser.
  detailNote: (depth: number) => string;
};

export const recursiveFamilies: Record<RecursiveFamily, FamilyDescriptor> = {
  sierpinski: {
    id: "sierpinski",
    label: "Sierpiński triangle",
    piece: "triangle",
    pieces: "triangles",
    maxGeneration: 13,
    ratio: true,
    seeds: 1,
    branching: 3,
    intro:
      "Three maps each shrink the triangle toward one of its corners. Every generation applies all three to every piece of the last.",
    regions: true,
    frame: { cx: 0, cy: 0.25, scale: 440 },
    seedNames: ["the seed triangle"],
    mapNames: ["top", "lower left", "lower right"],
    branchNames: ["Top corner", "Lower left", "Lower right"],
    generationHelp: tiered(
      "How many times the three maps are applied: 0 to 13.",
      "Generation n has 3ⁿ triangles, 1,594,323 at 13, the most whose ancestry fits in 256 MiB. Pieces under a pixel are drawn as their ancestors; zoom in to see them.",
    ),
    detailNote: (d) =>
      `Under a pixel, triangles are drawn as their generation-${count(d)} ancestors, shaded to the share they cover. Zoom in to see them.`,
  },
  koch: {
    id: "koch",
    label: "Koch snowflake",
    piece: "segment",
    pieces: "segments",
    maxGeneration: 10,
    ratio: false,
    seeds: 3,
    branching: 4,
    intro:
      "Each segment becomes four a third as long, the middle two raised into an outward bump. Every generation replaces every segment of the last.",
    regions: false,
    frame: { cx: 0, cy: 0, scale: 340 },
    seedNames: ["the left side", "the base", "the right side"],
    mapNames: [
      "first third",
      "bump's first side",
      "bump's second side",
      "last third",
    ],
    branchNames: ["Left side", "Base", "Right side"],
    generationHelp: tiered(
      "How many times each segment is replaced: 0 to 10.",
      "Generation n has 3·4ⁿ segments, 3,145,728 at 10, the most whose ancestry fits in 256 MiB. Segments under a pixel are drawn as their ancestors; zoom in to see them.",
    ),
    detailNote: (d) =>
      `Under a pixel, segments are drawn as their generation-${count(d)} ancestors. Zoom in to see them.`,
  },
};

export const familyOf = (f: RecursiveFamily) => recursiveFamilies[f];

export const defaultMotion: RecursiveMotion = {
  duration: 8,
  repeat: "once",
};

export const defaultRecursive: RecursiveStudy = {
  family: "sierpinski",
  generation: 7,
  ratio: 0.5,
  view: { x: 0, y: 0, zoom: 1 },
  motion: defaultMotion,
  weight: "regular",
};

export const recursivePresets: readonly {
  title: string;
  note: string;
  study: RecursiveStudy;
}[] = [
  {
    // The signature: the classic triangle, each third in its own color.
    title: "Triangles made of triangles",
    note: "Three maps toward the corners, applied seven times: 2,187 triangles, colored by the corner they came from.",
    study: defaultRecursive,
  },
  {
    title: "Triangles held apart",
    note: "At a ratio of 0.45 the copies no longer touch: each generation leaves gaps that never close.",
    study: { ...defaultRecursive, ratio: 0.45, generation: 6 },
  },
  {
    title: "A snowflake grows",
    note: "Every segment is replaced by four a third as long, five times over: 3,072 segments around a finite area.",
    study: {
      ...defaultRecursive,
      family: "koch",
      generation: 5,
      motion: { duration: 6, repeat: "once" },
    },
  },
  {
    title: "One triangle and its ancestors",
    note: "A single small triangle, traced back through the five maps that made it.",
    study: {
      ...defaultRecursive,
      generation: 5,
      selected: [1, 2, 0, 2, 1],
    },
  },
];

export const presetRecursive = (index: number): RecursiveStudy =>
  structuredClone(recursivePresets[index].study);

export function recursiveRequest(s: RecursiveStudy): RecursiveRequest {
  return familyOf(s.family).ratio
    ? { family: s.family, generation: s.generation, ratio: s.ratio }
    : { family: s.family, generation: s.generation };
}

// The node at an address, or −1 when the address is not one of this
// result's: too long, or an index past its maps.
export function nodeAt(r: RecursiveResult, address: readonly number[]) {
  const seeded = r.family === "koch";
  const generation = seeded ? address.length - 1 : address.length;
  if (generation < 0 || generation > r.depth) return -1;
  const seeds = r.levels[1];
  let at = 0;
  for (let k = 0; k < address.length; k++) {
    const s = address[k];
    const limit = seeded && k === 0 ? seeds : r.branching;
    if (!Number.isInteger(s) || s < 0 || s >= limit) return -1;
    at = seeded && k === 0 ? s : at * r.branching + s;
  }
  return r.levels[generation] + at;
}

// The address of node i, following its parents to the seed.
export function addressOf(r: RecursiveResult, i: number): number[] {
  const out: number[] = [];
  for (let n = i; n >= 0; n = r.parent[n]) out.unshift(r.map[n]);
  return r.family === "koch" ? out : out.slice(1);
}

// The node's ancestors from the seed down, without the node itself.
export function ancestorsOf(r: RecursiveResult, i: number): number[] {
  const out: number[] = [];
  for (let n = r.parent[i]; n >= 0; n = r.parent[n]) out.unshift(n);
  return out;
}

// An address as a reader sees it: entries counted from 1, joined by
// middle dots; the Sierpiński seed has the empty address.
export const addressText = (address: readonly number[]) =>
  address.length ? address.map((s) => s + 1).join("·") : "seed";

export function pieceName(r: RecursiveResult, i: number) {
  const f = familyOf(r.family);
  const g = r.generation[i];
  if (g === 0)
    return r.family === "koch"
      ? `Seed segment ${r.map[i] + 1}`
      : "The seed triangle";
  return `${f.piece[0].toUpperCase()}${f.piece.slice(1)} ${addressText(addressOf(r, i))}`;
}

// The generation shown at a motion's progress p from 0 to 1: each of the
// n + 1 generations holds for an equal share, cutting to the next.
export const generationAt = (p: number, n: number) =>
  Math.min(n, Math.max(0, Math.floor(p * (n + 1))));

// The view that frames node i, as hyperbolic lace frames a tile: the
// bounding box of its points centered, the box's larger side a quarter of
// the page's height, never zoomed out past the whole figure nor in past
// the zoom limit.
export function followView(r: RecursiveResult, i: number): PlotCamera {
  const f = familyOf(r.family).frame;
  const n = 2 * r.arity;
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity;
  for (let k = 0; k < r.arity; k++) {
    const x = r.points[i * n + 2 * k],
      y = r.points[i * n + 2 * k + 1];
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
    y0 = Math.min(y0, y);
    y1 = Math.max(y1, y);
  }
  const side = Math.max(x1 - x0, y1 - y0);
  const zoom = Math.min(
    recursiveLimits.zoom[1],
    Math.max(1, recursivePage.height / 4 / (side * f.scale)),
  );
  const k = f.scale * zoom;
  // Adding zero keeps a centered view's pan free of negative zeros.
  return {
    x: -((x0 + x1) / 2 - f.cx) * k + 0,
    y: ((y0 + y1) / 2 - f.cy) * k + 0,
    zoom,
  };
}

// The first-symbol ancestry of a node, which colors it.
export const branchOf = (r: RecursiveResult, i: number) => {
  let n = i;
  if (r.family === "koch") {
    while (r.parent[n] >= 0) n = r.parent[n];
    return r.map[n];
  }
  if (r.generation[n] === 0) return -1;
  while (r.generation[n] > 1) n = r.parent[n];
  return r.map[n];
};

export function toScreen(
  x: number,
  y: number,
  f: FamilyDescriptor["frame"],
  zoom: number,
) {
  const k = f.scale * zoom;
  return {
    x: recursivePage.width / 2 + (x - f.cx) * k,
    y: recursivePage.height / 2 - (y - f.cy) * k,
  };
}

// A page point, before the camera's pan, in model units.
export function toModel(
  p: { x: number; y: number },
  camera: PlotCamera,
  f: FamilyDescriptor["frame"],
) {
  const k = f.scale * camera.zoom;
  return {
    x: f.cx + (p.x - camera.x - recursivePage.width / 2) / k,
    y: f.cy - (p.y - camera.y - recursivePage.height / 2) / k,
  };
}

function segmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
) {
  const dx = bx - ax,
    dy = by - ay;
  const t = Math.max(
    0,
    Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)),
  );
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

// The piece of generation g at a page point: a triangle containing it, or
// else the nearest piece within tolerance page units. −1 when none.
export function hitPiece(
  r: RecursiveResult,
  g: number,
  at: { x: number; y: number },
  camera: PlotCamera,
  tolerance: number,
) {
  const f = familyOf(r.family);
  const p = toModel(at, camera, f.frame);
  const within = tolerance / (f.frame.scale * camera.zoom);
  const n = 2 * r.arity,
    v = r.points;
  let best = -1,
    nearest = within;
  for (let i = r.levels[g]; i < r.levels[g + 1]; i++) {
    const o = i * n;
    if (r.arity === 3) {
      const cross = (a: number, b: number) =>
        (v[o + 2 * b] - v[o + 2 * a]) * (p.y - v[o + 2 * a + 1]) -
        (v[o + 2 * b + 1] - v[o + 2 * a + 1]) * (p.x - v[o + 2 * a]);
      if (cross(0, 1) >= 0 && cross(1, 2) >= 0 && cross(2, 0) >= 0) return i;
      for (let k = 0; k < 3; k++) {
        const j = (k + 1) % 3;
        const d = segmentDistance(
          p.x,
          p.y,
          v[o + 2 * k],
          v[o + 2 * k + 1],
          v[o + 2 * j],
          v[o + 2 * j + 1],
        );
        if (d <= nearest) [best, nearest] = [i, d];
      }
    } else {
      const d = segmentDistance(p.x, p.y, v[o], v[o + 1], v[o + 2], v[o + 3]);
      if (d <= nearest) [best, nearest] = [i, d];
    }
  }
  return best;
}

type Complex = [number, number];
const mul = (a: Complex, b: Complex): Complex => [
  a[0] * b[0] - a[1] * b[1],
  a[0] * b[1] + a[1] * b[0],
];
const add = (a: Complex, b: Complex): Complex => [a[0] + b[0], a[1] + b[1]];

// The composite of the maps along an address, from the engine's maps.
export function composite(r: RecursiveResult, address: readonly number[]) {
  let a: Complex = [1, 0],
    b: Complex = [0, 0];
  address.forEach((s, k) => {
    const m = r.family === "koch" && k === 0 ? r.seedMaps![s] : r.maps[s];
    // (a, b) ∘ m: z ↦ a(m.a z + m.b) + b.
    b = add(mul(a, m.b), b);
    a = mul(a, m.a);
  });
  return { a, b };
}

const point = (x: number, y: number) => `(${readout(x, 4)}, ${readout(y, 4)})`;

// What made node i, in a few sentences, from the engine's geometry and
// maps.
export function explain(r: RecursiveResult, i: number, ratioText: string) {
  const f = familyOf(r.family);
  const g = r.generation[i];
  const address = addressOf(r, i);
  const parent = r.parent[i];
  const n = 2 * r.arity,
    v = r.points;
  if (r.family === "sierpinski") {
    if (g === 0)
      return {
        facts: "Generation 0 · side √3",
        text: "The seed: an equilateral triangle around the center. Every other triangle is its image under a chain of the three maps.",
      };
    const { a, b } = composite(r, address);
    const s = Math.hypot(a[0], a[1]);
    // A similarity z ↦ sz + t with s < 1 fixes t/(1 − s).
    const fixed = [b[0] / (1 - s), b[1] / (1 - s)];
    return {
      facts: `Generation ${count(g)} · side ${readout(Math.hypot(v[i * n + 2] - v[i * n], v[i * n + 3] - v[i * n + 1]), 4)} · scale ${readout(s, 4)}`,
      text:
        `The ${f.mapNames[r.map[i]]} map made it from ${parent === 0 ? "the seed" : `triangle ${addressText(addressOf(r, parent))}`}: ` +
        `it scales its parent by ${ratioText} toward the parent's ${f.mapNames[r.map[i]]} corner. ` +
        `Composed from the seed, its ${plural(g, "map")} scale everything by ${readout(s, 4)} about ${point(fixed[0], fixed[1])}.`,
    };
  }
  const length = Math.hypot(
    v[i * n + 2] - v[i * n],
    v[i * n + 3] - v[i * n + 1],
  );
  const heading =
    (Math.atan2(v[i * n + 3] - v[i * n + 1], v[i * n + 2] - v[i * n]) * 180) /
    Math.PI;
  const facts = `Generation ${count(g)} · length ${readout(length, 4)} · heading ${readout((heading + 360) % 360, 4)}°`;
  if (g === 0)
    return {
      facts,
      text: `One of the seed triangle's three sides, ${f.seedNames[r.map[i]]}, traversed counterclockwise. Its descendants form one third of the snowflake.`,
    };
  const turn = ["", " turned 60° outward", " turned 60° back", ""][r.map[i]];
  return {
    facts,
    text:
      `The ${f.mapNames[r.map[i]]} of ${parent < r.levels[1] ? `seed segment ${r.map[parent] + 1}` : `segment ${addressText(addressOf(r, parent))}`}: ` +
      `its parent scaled by 1/3${turn}. ` +
      `From the seed side, ${plural(g, "map")} scale it by 1/${count(3 ** g)}.`,
  };
}

// The count of what generation g holds, for notes and the motion.
export const generationCount = (f: FamilyDescriptor, primitives: number) =>
  `${count(primitives)} ${primitives === 1 ? f.piece : f.pieces}`;

export function summary(r: RecursiveResult) {
  const f = familyOf(r.family);
  return `Generation ${count(r.depth)}: ${generationCount(f, r.primitives)}, from ${plural(r.nodes, "construction node")} in all.`;
}

export const recursiveHelp = {
  family: tiered(
    "The figure: filled triangles, or a snowflake's boundary.",
    "Changing it opens the new figure whole, keeps the generation within its range and clears the selection.",
  ),
  ratio: tiered(
    "How much each map shrinks the triangle: from 1/4 to 1/2.",
    "At 1/2 the three copies meet at their corners; below, gaps open between them. The snowflake has no ratio and ignores it.",
  ),
  duration: "How long playing the generations takes: 0.1 to 3,600 seconds.",
  repeat: tiered(
    "Play once, in a loop, or back and forth.",
    "A loop cuts from the last generation straight back to the seed.",
  ),
  progress: tiered(
    "Each generation holds for an equal share of the time.",
    "Generations cut from one to the next: a finite generation has no in-between shape.",
  ),
  selection: "Tap a piece, or step through them with the buttons.",
  follow: tiered(
    "Center each newly selected piece, zoomed to a quarter of the drawing's height.",
    "Pan and zoom freely while following; the next selection frames again. Turning this off returns to the view from before you turned it on. With reduced motion requested, the view moves at once.",
  ),
};
