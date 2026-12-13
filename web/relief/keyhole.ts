// #757 research: a hidden keyhole seat in a relief's flat back
// (physical/keyhole.go). Shown only with ?research=757; nothing here
// reaches a study link, the return to the study or the relief's settings.

// The research preview's gate.
export const keyholeResearch = () =>
  typeof location !== "undefined" &&
  new URLSearchParams(location.search).get("research") === "757";

export type Fastener = {
  name?: string;
  head: number;
  headHeight: number;
  shank: number;
  // From the wall to the head's underside; 0 for the window's middle.
  standoff?: number;
};

// physical.Mount: the seat's end in art coordinates, the entry Travel
// below it, and the seat's widths and heights, mm.
export type Mount = {
  kind: "keyhole";
  seat: [number, number];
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
export type KeyholeReport = {
  backing: { flat: number; required: number; total: number; growth: number };
  skin: number;
  opening: number[];
  chamber: number[];
  entry: [number, number];
  seat: [number, number];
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
  // The solid's sections along the seat: through the throat's middle,
  // then through the lip beside it, (y, z) pairs.
  cutaway: { x: number; loops: number[][] }[];
};

// The fasteners to try: nominal dimensions from published tables, none
// measured. A #6 pan-head wood screw and a 6d common nail seat; a roofing
// nail's head cannot enter and a 6d finishing nail's slips through.
export const fasteners: { id: string; label: string; fastener: Fastener }[] = [
  {
    id: "pan-head",
    label: "#6 pan-head screw",
    fastener: {
      name: "#6 pan-head screw",
      head: 6.6,
      headHeight: 2.4,
      shank: 3.5,
    },
  },
  {
    id: "nail",
    label: "6d common nail",
    fastener: { name: "6d common nail", head: 6.8, headHeight: 1, shank: 2.9 },
  },
  {
    id: "roofing",
    label: "Roofing nail (cannot enter)",
    fastener: { name: "Roofing nail", head: 11.1, headHeight: 1, shank: 3.1 },
  },
  {
    id: "finishing",
    label: "6d finishing nail (slips through)",
    fastener: {
      name: "6d finishing nail",
      head: 3.4,
      headHeight: 1.5,
      shank: 2.3,
    },
  },
];

// The seat as the workshop edits it: its position absent until entered,
// so that it follows the plaque's diameter.
export type MountDraft = Omit<Mount, "seat"> & { seat?: [number, number] };

// #757's starting seat, its position left to follow the plaque.
export function defaultMount(fastener = fasteners[0]): MountDraft {
  return {
    kind: "keyhole",
    travel: 12,
    entry: 9.6,
    throat: 4.6,
    chamber: 10,
    lip: 2,
    depth: 3,
    skin: 1.6,
    fastener: { ...fastener.fastener },
  };
}

// The seat's position: as entered, or its end 22 mm inside the top of the
// plaque, as #757 starts on 200 mm: the entry at (0, 66), the seat at
// (0, 78).
export const seatOf = (m: MountDraft, diameter: number): [number, number] =>
  m.seat ?? [0, Math.max(0, diameter / 2 - 22)];

export const mountOf = (m: MountDraft, diameter: number): Mount => ({
  ...m,
  seat: seatOf(m, diameter),
});

// The stages in the viewer's words.
export const stageLabels: Record<KeyholeStage["id"], string> = {
  enter: "The head enters",
  depth: "The head fits between lip and roof",
  slide: "The shank slides up the throat",
  capture: "The lip holds the head",
};
