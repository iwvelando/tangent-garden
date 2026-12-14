// A detail of a prepared solid, printed at its actual size (#717): the
// region, what a workshop says of its piece, and the specimen Go cuts
// (physical.CutDetail, docs/architecture.md, "Details at actual size").
// The region and the specimen are transient workshop state: no study
// link carries them. The specimen's file records the region.
import { tiered } from "../help";
import type { CheckItem } from "../lace/physical";

// A vertical prism in the model frame of the whole piece's file, in
// millimeters: Size across, centered on Center, turned Turn degrees
// counterclockwise, between Bottom and Top (absent, the whole height).
export type DetailRegion = {
  center: [number, number];
  size: [number, number];
  turn?: number;
  bottom?: number;
  top?: number;
};

// One piece the whole prints apart: the triangle labels that are its
// own and its build item's translation in the whole piece's file.
export type DetailSourcePiece = {
  name: string;
  labels: number[];
  print: [number, number, number];
};

// What a workshop says of the whole piece: its title, its file's
// settings (with the printer profile) and its pieces.
export type DetailSource = {
  title: string;
  settings: unknown;
  pieces: DetailSourcePiece[];
};

export type DetailRequest = {
  version: 1;
  source: DetailSource;
  region: DetailRegion;
  keep?: number[];
  // The records of the features the region holds (heldFeatures), which
  // the file's tg:detail carries unread: at most 16, each a JSON object
  // of at most 64 KiB.
  features?: unknown[];
};

// The worker's message: the request and the solid's own arrays, each
// triangle labeled.
export type DetailMessage = {
  request: DetailRequest;
  vertices: Float64Array;
  triangles: Int32Array;
  labels: Int32Array;
};

export type DetailPiece = {
  name: string;
  source: number;
  whole: [number, number, number];
  print: [number, number, number];
  lowered: number;
  layerOffset: number;
  min: [number, number, number];
  max: [number, number, number];
  volume: number;
  cutArea: number;
  parts: number;
  bodies: number;
  floating: number;
  triangles: number;
};

export type Detail = {
  region: DetailRegion;
  pieces: DetailPiece[];
  // Pieces asked for that the region misses.
  outside: string[];
  checks: CheckItem[];
  validated: boolean;
  stats: {
    visited: number;
    retained: number;
    cut: number;
    milliseconds: number;
    packageBytes: number;
  };
  // The worker's Go memory after the cut.
  memory: number;
  vertices: Float64Array;
  triangles: Int32Array;
  // Each triangle's piece, its place in pieces.
  parts: Int32Array;
  // 1 for a triangle of a cut face.
  cuts: Uint8Array;
  package: Uint8Array;
};

// A region a source proposes for a feature worth trying at actual size:
// a lace's rim or narrowest gap, a strand's foot in its pocket. Keep
// names the pieces it holds, absent for all.
export type DetailProposal = {
  id: string;
  label: string;
  region: DetailRegion;
  keep?: number[];
};

// A feature a region can hold whole, such as a hidden seat (#761): its
// outline in the model frame (x, y pairs), the heights the region must
// reach below and above it, the note the panel shows while the region
// holds it, and the record its file keeps.
export type DetailFeature = {
  id: string;
  label: string;
  outline: number[];
  bottom: number;
  top: number;
  note: string;
  record: Record<string, unknown>;
};

// The features a region holds whole: every point of the outline inside
// the region's rectangle, and the region's heights reaching the
// feature's (an absent height reaches every height).
export function heldFeatures(r: DetailRegion, features: DetailFeature[]) {
  const t = ((r.turn ?? 0) * Math.PI) / 180,
    c = Math.cos(t),
    s = Math.sin(t);
  const w = r.size[0] / 2 + 1e-9,
    d = r.size[1] / 2 + 1e-9;
  return features.filter((f) => {
    if (r.bottom !== undefined && !(r.bottom <= f.bottom)) return false;
    if (r.top !== undefined && !(r.top >= f.top)) return false;
    for (let i = 0; i < f.outline.length; i += 2) {
      const x = f.outline[i] - r.center[0],
        y = f.outline[i + 1] - r.center[1];
      if (!(Math.abs(c * x + s * y) <= w && Math.abs(-s * x + c * y) <= d))
        return false;
    }
    return true;
  });
}

// What the panel needs of a workshop's prepared solid.
export type DetailSubject = {
  // The prepared solid's key: a new one makes every result stale.
  key: string;
  source: DetailSource;
  vertices: Float64Array;
  triangles: Int32Array;
  labels: Int32Array;
  proposals: DetailProposal[];
  // The file's name without its extension.
  file: string;
  // Each source piece's ink in the workshop's drawing, so the specimen's
  // pieces read as they do there; absent, the panel's own.
  inks?: string[];
  // The features a region may hold, whose records its file keeps.
  features?: DetailFeature[];
};

export const detailLabels: Record<string, string> = {
  "region.center.0": "Center x",
  "region.center.1": "Center y",
  "region.size.0": "Width",
  "region.size.1": "Depth",
  "region.turn": "Turn",
  "region.bottom": "Bottom",
  "region.top": "Top",
  region: "Region",
  keep: "Pieces",
};

// The label a refusal's field shows under.
export function detailLabel(field?: string) {
  if (!field) return undefined;
  if (field.startsWith("keep")) return detailLabels.keep;
  return detailLabels[field] ?? detailLabels.region;
}

export const detailHelp = {
  center: tiered(
    "Where the region's middle sits, in the file's millimeters.",
    "x and y are the coordinates the whole piece's file uses, so the detail's file reads at the same place; each within ±100,000 mm.",
  ),
  size: tiered(
    "The region's width and depth across its turn, above 0 mm.",
    "At most 100,000 mm. The region need not fit the piece: what lies outside it is left out.",
  ),
  turn: "Degrees the region turns counterclockwise about its center, −360° to 360°.",
  bottom: tiered(
    "Height in the file's millimeters to cut from; empty for the bottom.",
    "Heights are the file's z, within ±100,000 mm: as the whole piece prints, or, for pieces printed separately, as they assemble, the disk's bottom at 0. A detail that no longer reaches the bed is lowered onto it, and its report says how its layer lines then fall.",
  ),
  top: "Height to cut to, above the bottom; empty for the top.",
};

// A refusal before any request: an empty required length.
export function regionProblem(
  r: DetailRegion,
): { field: string; message: string } | undefined {
  const named: [string, number | undefined][] = [
    ["region.center.0", r.center[0]],
    ["region.center.1", r.center[1]],
    ["region.size.0", r.size[0]],
    ["region.size.1", r.size[1]],
  ];
  for (const [field, v] of named)
    if (v === undefined || Number.isNaN(v))
      return {
        field,
        message: `Enter the region's ${detailLabels[field].toLowerCase()}.`,
      };
  return undefined;
}

// The request's region: empty optional lengths are absent.
export function requestRegion(r: DetailRegion): DetailRegion {
  const out: DetailRegion = { center: r.center, size: r.size };
  if (r.turn && !Number.isNaN(r.turn)) out.turn = r.turn;
  if (r.bottom !== undefined && !Number.isNaN(r.bottom)) out.bottom = r.bottom;
  if (r.top !== undefined && !Number.isNaN(r.top)) out.top = r.top;
  return out;
}

// The region's four corners in the model frame, counterclockwise.
export function regionCorners(r: DetailRegion): [number, number][] {
  const t = ((r.turn ?? 0) * Math.PI) / 180,
    c = Math.cos(t),
    s = Math.sin(t);
  const w = r.size[0] / 2,
    d = r.size[1] / 2;
  return (
    [
      [-w, -d],
      [w, -d],
      [w, d],
      [-w, d],
    ] as [number, number][]
  ).map(([x, y]) => [r.center[0] + c * x - s * y, r.center[1] + s * x + c * y]);
}

// The file name of a detail: the whole piece's, marked a detail.
export function detailFile(file: string, d: Detail) {
  return `${file}-detail${d.validated ? "" : "-not-validated"}.3mf`;
}
