// A hidden keyhole seat in a relief's flat back (physical/keyhole.go;
// docs/mathematics.md, A hidden keyhole seat): the settings a study link
// saves, the seat's dimensions derived from the fastener and the fit,
// the request Go cuts it from, and the report it returns.
import { roundedGenerated } from "../atlas-queue";
import type { DetailRegion } from "../detail/model";
import type { ProfileValues } from "../print-settings";
import { LinkError, type SchemaOf } from "../study-link";

export type Fastener = {
  name?: string;
  head: number;
  headHeight: number;
  shank: number;
  // From the wall to the head's underside; absent for the window's middle.
  standoff?: number;
};

// A bonded hanger's spacers (#763; physical.Pads): round, size across,
// spread apart along the wall about their center at (absent: suggested
// below the hanger), height tall (absent: matched to the hanger), mm.
export type Pads = {
  size: number;
  spread?: number;
  height?: number;
  at?: [number, number];
};

// physical.Mount: a hidden keyhole, or a bonded hanger (#763), whose seat
// is cut into a plate of its own with the bond's thickness and spacers.
// The seat's end in art coordinates, or a pair's center (absent:
// suggested above the center of mass), two seats and their spread along
// the wall (absent: half the plaque's diameter), the art's turn on the
// wall, and the seat's widths and heights, mm.
export type Mount = {
  kind: "keyhole" | "bonded";
  bond?: number;
  pads?: Pads;
  seat?: [number, number];
  seats?: 2;
  spread?: number;
  turn?: number;
  thicken?: boolean;
  travel: number;
  entry: number;
  throat: number;
  chamber: number;
  lip: number;
  depth: number;
  skin: number;
  sag?: number;
  fastener: Fastener;
};

// The seat as a study link saves it: the fastener, the fit allowance a
// side, the slide, lip, residual floor (skin), standoff window and sag
// allowance; the seat's position and the entry, throat, chamber and depth
// only when entered, else suggested and derived (mountDimensions). Two
// seats (#760) share the footprint, the seat is then their center, and
// the spread is entered or suggested. A bonded hanger (#763) has one seat,
// never thickens the back, and adds the bond and its spacers.
export type MountDraft = {
  kind: "keyhole" | "bonded";
  bond?: number;
  pads?: Pads;
  seats?: 2;
  spread?: number;
  fastener: Fastener;
  fit: number;
  travel: number;
  lip: number;
  skin: number;
  window: number;
  sag: number;
  thicken?: boolean;
  turn?: number;
  seat?: [number, number];
  entry?: number;
  throat?: number;
  chamber?: number;
  depth?: number;
};

export type KeyholeStage = {
  id: "enter" | "depth" | "slide" | "capture";
  ok: boolean;
  detail: string;
};
export type KeyholeFrame = {
  y: number;
  z: number;
  stage: "start" | "enter" | "slide" | "pull";
  stopped?: boolean;
};
// One seat as cut, in art coordinates: left or right of a pair as seen
// from the front, where its fastener rests (the anchor), its outlines,
// the wall beside its chamber, the skin over it, its share of the weight
// and its cutaway: the solid's sections up the wall, through the throat's
// middle, then through the lip beside it, (along, z) pairs about the seat.
// Sample is the region of its fit sample (#761), squared to the wall
// about the middle of its travel, grown past 30 × 40 mm (grown) to hold
// the chamber and the wall around it.
export type KeyholeSeat = {
  side?: "left" | "right";
  seat: [number, number];
  entry: [number, number];
  anchor: [number, number];
  opening: number[];
  chamber: number[];
  rim: number;
  skin: number;
  share: number;
  cutaway: { offset: number; loops: number[][] }[];
  sample: DetailRegion;
  grown?: boolean;
};
// One part of a bonded hanger as placed (physical.BondedPart): its bond
// face's center in art coordinates and on the wall about the anchor as it
// hangs, its outline, height (wall face to bond face), area, contact with
// the back, least distance inside the edge, volume and, for a spacer, its
// share of the press against the wall.
export type BondedPart = {
  name: "Hanger" | "Left spacer" | "Right spacer";
  center: [number, number];
  wall: [number, number];
  outline: number[];
  height: number;
  area: number;
  contact: number;
  rim: number;
  volume: number;
  share?: number;
};
// A bonded hanger (physical.BondedReport): its parts, the spacers' place,
// their matched height, the hanger held off the wall by the head (offset)
// and the back's distance from it (gap), the spacers' drop below the
// fastener, the back's pitch to the wall at either end of the standoff
// window, the parts' least distance apart, the kit's volume, the hidden
// keyhole's backing for the same seat, and the side view: the plaque's
// section up the wall through the fastener, (along, z) pairs about the
// seat.
export type BondedReport = {
  bond: number;
  parts: BondedPart[];
  at: [number, number];
  suggested: boolean;
  suggestion: [number, number];
  spread: number;
  matched: number;
  offset: number;
  gap: number;
  drop: number;
  pitch: [number, number];
  apart: number;
  kit: number;
  integrated: KeyholeReport["backing"];
  side: number[][];
};
export type KeyholeReport = {
  bonded?: BondedReport;
  backing: {
    flat: number;
    required: number;
    total: number;
    growth: number;
    added: number;
  };
  skin: number;
  seats: KeyholeSeat[];
  // A pair's spacing: the spread (also the fasteners' spacing), the usable
  // spread at its height, the wall between the chambers, and the center
  // of mass right of the fasteners' middle.
  pair?: {
    spread: number;
    suggested: boolean;
    least: number;
    most: number;
    gap: number;
    offset: number;
  };
  // The seat, or the pair's center.
  seat: [number, number];
  suggested: boolean;
  suggestion: [number, number];
  up: [number, number];
  // The seat's anchor, or the middle of the pair's.
  anchor: [number, number];
  center: [number, number, number];
  drop: number;
  tilt: number;
  bridge: {
    span: number;
    length: number;
    height: number;
    layer: number;
    z: number;
    onLayer: boolean;
  };
  sag: number;
  removed: number;
  clearance: {
    entry: number;
    shank: number;
    capture: number;
    chamber: number;
    end: number;
    ring: number;
    window: number;
    rim: number;
  };
  standoff: number;
  stages: KeyholeStage[];
  frames: KeyholeFrame[];
};

// The fasteners offered: nominal dimensions from published tables, none
// measured, so each is a starting point to measure against.
export const fasteners: { id: string; label: string; fastener: Fastener }[] = [
  {
    id: "pan-6",
    label: "#6 pan-head screw",
    fastener: {
      name: "#6 pan-head screw",
      head: 6.6,
      headHeight: 2.4,
      shank: 3.5,
    },
  },
  {
    id: "pan-8",
    label: "#8 pan-head screw",
    fastener: {
      name: "#8 pan-head screw",
      head: 7.9,
      headHeight: 2.9,
      shank: 4.2,
    },
  },
  {
    id: "nail",
    label: "6d common nail",
    fastener: { name: "6d common nail", head: 6.8, headHeight: 1, shank: 2.9 },
  },
];

// A new bonded hanger (#763): the seat's defaults, a 0.2 mm bond and 20 mm
// spacers, matched and suggested; or a seat made a hanger, its fastener and
// footprint kept.
export const defaultBond = 0.2;
export const defaultPadSize = 20;
export function bondedMount(from: MountDraft = defaultMount()): MountDraft {
  const { seats: _, spread: __, thicken: ___, ...m } = from;
  return {
    ...m,
    kind: "bonded",
    bond: from.bond ?? defaultBond,
    pads: from.pads ?? { size: defaultPadSize },
  };
}
// A hanger made a hidden seat again: the bond and spacers set aside.
export function keyholeMount(from: MountDraft): MountDraft {
  const { bond: _, pads: __, ...m } = from;
  return { ...m, kind: "keyhole" };
}

// A new seat: a #6 pan-head screw with 0.5 mm of fit a side, a 10 mm
// slide, a 2 mm lip, a 1.6 mm residual floor, a 1 mm standoff window and
// a 0.2 mm sag allowance; placed above the center of mass, the back
// thickened only once allowed.
export function defaultMount(fastener = fasteners[0]): MountDraft {
  return {
    kind: "keyhole",
    fastener: { ...fastener.fastener },
    fit: 0.5,
    travel: 10,
    lip: 2,
    skin: 1.6,
    window: 1,
    sag: 0.2,
  };
}

type Layers = Pick<ProfileValues, "firstLayer" | "layerHeight">;

// The seat's dimensions, as entered or derived, with a the fit a side:
// the entry D + 2a, the throat d + 2a, the chamber D + 4a (so the head
// clears its walls by a with the shank at the throat's end), and the
// chamber's depth from the lip to the first layer boundary at or above
// lip + H + window + sag.
export function mountDimensions(m: MountDraft, p: Layers) {
  const { head: D, headHeight: H, shank: d } = m.fastener;
  const a = m.fit;
  const top = m.lip + H + m.window + m.sag;
  const n = Math.ceil((top - p.firstLayer) / p.layerHeight - 1e-6);
  const roof = Math.max(top, p.firstLayer + n * p.layerHeight);
  return {
    entry: m.entry ?? roundedGenerated(D + 2 * a, Math.max(D, a)),
    throat: m.throat ?? roundedGenerated(d + 2 * a, Math.max(d, a)),
    chamber: m.chamber ?? roundedGenerated(D + 4 * a, Math.max(D, a)),
    depth: m.depth ?? roundedGenerated(roof - m.lip, Math.max(roof, m.lip)),
  };
}

// The backing the seat needs: lip, depth and skin.
export function mountBacking(m: MountDraft, p: Layers) {
  const depth = mountDimensions(m, p).depth;
  return roundedGenerated(
    m.lip + depth + m.skin,
    Math.max(m.lip, depth, m.skin),
  );
}

// The request Go cuts the seat from.
export function mountOf(m: MountDraft, p: Layers): Mount {
  const f = m.fastener;
  const bonded = m.kind === "bonded";
  const pads = m.pads;
  return {
    kind: m.kind,
    ...(m.seat && { seat: [m.seat[0], m.seat[1]] as [number, number] }),
    ...(!bonded &&
      m.seats === 2 && {
        seats: 2 as const,
        ...(m.spread !== undefined && { spread: m.spread }),
      }),
    ...(m.turn ? { turn: m.turn } : {}),
    ...(!bonded && m.thicken && { thicken: true }),
    ...(bonded && {
      ...(m.bond ? { bond: m.bond } : {}),
      pads: {
        size: pads?.size ?? defaultPadSize,
        ...(pads?.spread !== undefined && { spread: pads.spread }),
        ...(pads?.height !== undefined && { height: pads.height }),
        ...(pads?.at && { at: [pads.at[0], pads.at[1]] as [number, number] }),
      },
    }),
    travel: m.travel,
    ...mountDimensions(m, p),
    lip: m.lip,
    skin: m.skin,
    ...(m.sag ? { sag: m.sag } : {}),
    fastener: {
      ...(f.name && { name: f.name }),
      head: f.head,
      headHeight: f.headHeight,
      shank: f.shank,
      // 0, like empty, is the window's middle.
      ...(f.standoff ? { standoff: f.standoff } : {}),
    },
  };
}

// A draft's value left empty, or one only the workshop holds out of its
// domain, by its field; Go checks every dimension it is sent. A seat is
// whole or absent.
export function mountProblem(
  m: MountDraft,
): { field: string; message: string } | undefined {
  const f = m.fastener;
  const lengths: [string, number | undefined][] = [
    ["mount.fastener.head", f.head],
    ["mount.fastener.headHeight", f.headHeight],
    ["mount.fastener.shank", f.shank],
    ["mount.fit", m.fit],
    ["mount.travel", m.travel],
    ["mount.lip", m.lip],
    ["mount.skin", m.skin],
    ["mount.window", m.window],
    ["mount.sag", m.sag],
  ];
  for (const [field, v] of lengths)
    if (v === undefined || !Number.isFinite(v))
      return { field, message: "Enter a length in millimeters." };
  if (m.turn !== undefined && !Number.isFinite(m.turn))
    return {
      field: "mount.turn",
      message: "Enter a number of degrees; 0 hangs it as drawn.",
    };
  if (m.seats === 2 && m.spread !== undefined && !Number.isFinite(m.spread))
    return {
      field: "mount.spread",
      message:
        "Enter a spread in millimeters, or clear it for the suggested spread.",
    };
  if (m.seat && !m.seat.every(Number.isFinite))
    return {
      field: Number.isFinite(m.seat[0]) ? "mount.seat.1" : "mount.seat.0",
      message:
        "Enter both coordinates in millimeters, or clear both for the suggested seat.",
    };
  if (m.kind === "bonded") {
    if (m.bond === undefined || !Number.isFinite(m.bond))
      return { field: "mount.bond", message: "Enter a length in millimeters." };
    const pd = m.pads;
    if (!pd || !Number.isFinite(pd.size))
      return {
        field: "mount.pads.size",
        message: "Enter a length in millimeters.",
      };
    for (const k of ["spread", "height"] as const)
      if (pd[k] !== undefined && !Number.isFinite(pd[k]))
        return {
          field: `mount.pads.${k}`,
          message:
            k === "spread"
              ? "Enter a spread in millimeters, or clear it for the suggested spread."
              : "Enter a height in millimeters, or clear it to match the hanger.",
        };
    if (pd.at && !pd.at.every(Number.isFinite))
      return {
        field: Number.isFinite(pd.at[0])
          ? "mount.pads.at.1"
          : "mount.pads.at.0",
        message:
          "Enter both coordinates in millimeters, or clear both for the suggested place.",
      };
  }
  // Domains, not limits: without fit the chamber is the entry's width and
  // the head cannot pass; a negative window or sag has no meaning. Past
  // 300 mm a derived dimension is refused by Go under the control that
  // drives it.
  if (!(m.fit > 0))
    return {
      field: "mount.fit",
      message:
        "The fit allowance must be more than 0 mm, or the head cannot pass.",
    };
  if (!(m.window >= 0))
    return {
      field: "mount.window",
      message: "The standoff window must be 0 mm or more.",
    };
  if (!(m.sag >= 0))
    return {
      field: "mount.sag",
      message: "The sag allowance must be 0 mm or more.",
    };
  if (m.entry === undefined && m.throat === undefined && !(f.head > f.shank))
    return {
      field: "mount.fastener.head",
      message:
        "The head must be wider than the shank, or nothing holds the fastener.",
    };
  return undefined;
}

// The seat in a study link, bounded as Go bounds a seat's lengths (300 mm,
// a defense against untrusted links), which it checks again.
const length: { range: [number, number] } = { range: [0, 300] };
export const mountSchema: SchemaOf<MountDraft> = {
  fields: {
    kind: { options: { keyhole: true, bonded: true } },
    bond: { optional: length },
    pads: {
      optional: {
        fields: {
          size: length,
          spread: { optional: length },
          height: { optional: length },
          at: { optional: { tuple: { range: [-300, 300] }, length: 2 } },
        },
      },
    },
    seats: { optional: { range: [2, 2] } },
    spread: { optional: length },
    fastener: {
      fields: {
        name: { optional: "text" },
        head: length,
        headHeight: length,
        shank: length,
        standoff: { optional: length },
      },
    },
    fit: length,
    travel: length,
    lip: length,
    skin: length,
    window: length,
    sag: length,
    thicken: { optional: "boolean" },
    turn: { optional: "number" },
    seat: { optional: { tuple: { range: [-300, 300] }, length: 2 } },
    entry: { optional: length },
    throat: { optional: length },
    chamber: { optional: length },
    depth: { optional: length },
  },
};
// Go reads a fastener's name of at most 120 bytes.
export function mountText(m: MountDraft | undefined, path: string) {
  const name = m?.fastener.name;
  if (name && new TextEncoder().encode(name).length > 120)
    throw new LinkError(
      `${path}.fastener.name`,
      `${path}.fastener.name must be at most 120 bytes.`,
    );
}

// The control behind a refused field: a derived dimension's refusal
// belongs to the fit that sizes it, or for the depth to the window,
// unless the dimension was entered.
export function mountField(field: string, m: MountDraft | undefined) {
  if (!m) return field;
  const k = field.slice("mount.".length);
  if (
    (k === "entry" || k === "throat" || k === "chamber") &&
    m[k] === undefined
  )
    return "mount.fit";
  if (k === "depth" && m.depth === undefined) return "mount.window";
  return field;
}

// The stages in the viewer's words.
export const stageLabels: Record<KeyholeStage["id"], string> = {
  enter: "The head enters",
  depth: "The head fits between lip and roof",
  slide: "The shank slides up the throat",
  capture: "The lip holds the head",
};

// The wall's frame from a report: a point in the art's coordinates as
// (right, up) on the wall about the seat, seen from the front.
export function wallFrame(r: Pick<KeyholeReport, "seat" | "up">) {
  const [ux, uy] = r.up;
  const [sx, sy] = r.seat;
  return (x: number, y: number): [number, number] => {
    const dx = x - sx,
      dy = y - sy;
    return [dx * uy - dy * ux, dx * ux + dy * uy];
  };
}
