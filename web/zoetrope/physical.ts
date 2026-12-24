// Make physical for the zoetrope (docs/usage.md, Print a zoetrope): the
// print's settings, its request and report (physical/zoetrope.go), its inks,
// its controls' labels and help, and its link schema.
import { schemeInks, type ColorScheme } from "../color-schemes";
import type { DetailSubject } from "../detail/model";
import { tiered } from "../help";
import { type CheckItem } from "../lace/physical";
import {
  defaultProfile,
  defaultProfiles,
  physicalVersion,
  profileLinkSchema,
  profileText,
  profileValues,
  type Profile,
  type ProfileLength,
  type ProfileValues,
} from "../print-settings";
import { readout } from "../number-format";
import { plotPalette } from "../palette";
import { conform, LinkError, type SchemaOf } from "../study-link";
import type { ZoetropeRequest } from "./model";

export type { CheckItem };

// The settings the study keeps and a link carries; open says the workshop is
// open over the drum. The drum's own dimensions are the study's. Lengths are
// millimeters.
export type ZoetropePhysical = {
  version: 1;
  open?: boolean;
  // A tile's thickness under its ink, and the ink's height.
  base: number;
  relief: number;
  // How much wider a groove is than a tile, and the hub's bore than the
  // spindle.
  fit: number;
  spindle: number;
  play: number;
  profile: ProfileValues;
};

// physical.ZoetropeSolidRequest.
export type ZoetropeSolidRequest = Omit<
  ZoetropePhysical,
  "open" | "profile"
> & { source: ZoetropeRequest; profile: Profile };

export type PrintMesh = {
  vertices: Float64Array;
  triangles: Int32Array;
  parts: Int32Array;
};
// physical.ZoetropePart*.
export const printParts = { drum: 0, stand: 1, tile: 2, ink: 3 } as const;
export type PrintFile = {
  id: string;
  size: [number, number, number];
  print: [number, number, number];
  first?: number;
  last?: number;
  triangles: number;
  bytes: number;
};
// physical.ZoetropeSolid, with the drawings' arrays from the worker.
export type ZoetropeSolid = {
  validated: boolean;
  checks: CheckItem[];
  tile: {
    width: number;
    height: number;
    grip: number;
    base: number;
    relief: number;
    layer: number;
    digit: number;
    reach: number;
  };
  drum: {
    across: number;
    height: number;
    between: number;
    web: number;
    hold: number;
    cover: number;
    digit: number;
    number: number;
    shell: number;
    outer: number;
    front: number;
    slitBottom: number;
    slitTop: number;
  };
  axle: {
    spindle: number;
    bore: number;
    hub: number;
    top: number;
    tip: number;
    gap: number;
    lean: number;
  };
  stand: { radius: number; height: number };
  files: PrintFile[];
  optics: { eyeLow: number; eyeHigh: number; pictures: number };
  settings: ZoetropeSolidRequest;
  stats: {
    triangles: number;
    pairTests: number;
    packageBytes: number;
    milliseconds: number;
    memory: number;
  };
  // The drum on its stand with its tiles, the tiles in order, and the tiles'
  // jobs on the bed; the files' bytes, in the order of files.
  assembled: PrintMesh;
  unfolded: PrintMesh;
  plates: PrintMesh[];
  packages: Uint8Array[];
  // The steady view traced through the print: each pixel 0, or 1 more than
  // the part it meets, rows from the top.
  look: { width: number; height: number; pixels: Uint8Array };
};

export const defaultZoetropePhysical: ZoetropePhysical = {
  version: physicalVersion,
  base: 2,
  relief: 0.6,
  fit: 0.3,
  spindle: 12,
  play: 0.4,
  profile: profileValues(defaultProfiles[0]),
};

export const zoetropePrintRequest = (
  source: ZoetropeRequest,
  { open: _, ...p }: ZoetropePhysical,
): ZoetropeSolidRequest => ({
  ...p,
  source: structuredClone(source),
  profile: {
    ...structuredClone(p.profile),
    sources: structuredClone(defaultProfile(p.profile.id)?.sources ?? []),
  },
});

export const zoetropePrintMinimums: ProfileLength[] = [
  "wall",
  "floor",
  "xyDetail",
  "zDetail",
  "extrusionWidth",
  "xyGap",
  "layerHeight",
  "firstLayer",
];

const printLabels: Record<string, string> = {
  base: "Tile thickness (mm)",
  relief: "Ink height (mm)",
  fit: "Tile clearance (mm)",
  spindle: "Spindle diameter (mm)",
  play: "Spindle clearance (mm)",
  "profile.envelope.0": "Bed width (mm)",
  "profile.envelope.1": "Bed depth (mm)",
  "profile.envelope.2": "Build height (mm)",
  "profile.wall": "Minimum wall (mm)",
  "profile.floor": "Minimum floor (mm)",
  "profile.xyDetail": "Finest wall (mm)",
  "profile.zDetail": "Finest height step (mm)",
  "profile.extrusionWidth": "Extrusion width (mm)",
  "profile.xyGap": "Finest gap (mm)",
  "profile.layerHeight": "Layer height (mm)",
  "profile.firstLayer": "First layer (mm)",
};
export const zoetropePrintLabel = (field: string): string | undefined =>
  printLabels[field];

const lengths = ["base", "relief", "fit", "spindle", "play"] as const;
export type PrintLength = (typeof lengths)[number];

// A value left empty, found before Go is asked, by its field; Go checks
// every range.
export function zoetropePrintProblem(
  p: ZoetropePhysical,
): { field: string; message: string } | undefined {
  const values: [string, number][] = [
    ...lengths.map((k) => [k, p[k]] as [string, number]),
    ...p.profile.envelope.map(
      (v, i) => [`profile.envelope.${i}`, v] as [string, number],
    ),
    ...zoetropePrintMinimums.map(
      (k) => [`profile.${k}`, p.profile[k]] as [string, number],
    ),
  ];
  const empty = values.find(([, v]) => !Number.isFinite(v));
  return (
    empty && { field: empty[0], message: "Enter a length in millimeters." }
  );
}

export const zoetropePrintHelp = {
  base: tiered(
    "The tile under its ink, where the filament changes; above 0 mm.",
    "The groove, the ink and the clearance must fit between a picture and the slit wall, so a tile can be about 2.3 mm thick in the opening drum. A multiple of the layer height puts the change between two layers.",
  ),
  relief: tiered(
    "How far the bodies and orbit stand out, above 0 mm.",
    "One height for every tile, so a plate needs one filament change. The ink's top stays at the study's picture radius, and the tile moves back to make room.",
  ),
  fit: tiered(
    "How much wider each groove is than a tile, 0 mm or more.",
    "Half of it is play on each side, so a picture can sit that far off its place. The rails must still hold a tile without covering its ink, so it can be about 0.4 mm in the opening drum. The default is an estimate, not calibrated to your printer: print a pocket first.",
  ),
  spindle: tiered(
    "The stand's spindle, above 0 mm.",
    "The hub around it must stay under every line of sight to a picture, so a thick spindle leaves it too short to hold the drum upright.",
  ),
  play: tiered(
    "How much wider the hub's bore is, above 0 mm.",
    "The drum turns on the spindle's tip. The bore only keeps it upright, and this play is how far it can lean.",
  ),
  printer: tiered(
    "The bed, layers and minimums the checks use.",
    "It never changes the drum's size. Choosing another printer keeps the requested minimums. The printers' finest values are uncalibrated estimates.",
  ),
};

// What the file names begin with.
const stem = (name: string, s: ZoetropeSolid) =>
  `zoetrope-${name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")}-${s.settings.source.drum.count}`;
export const zoetropeFileName = (
  name: string,
  s: ZoetropeSolid,
  f: PrintFile,
) => `${stem(name, s)}-${f.id}${s.validated ? "" : "-not-validated"}.3mf`;
// What a file holds, as its button and drawing name it.
export const fileText = (s: ZoetropeSolid, f: PrintFile) =>
  f.first === undefined
    ? f.id
    : s.files.length > 3
      ? f.first === f.last
        ? `tile ${f.first}`
        : `tiles ${f.first}–${f.last}`
      : "tiles";

// The drawing's inks by part, distinct under every scheme and theme; the
// tiles are the light and dark filament they are made for, as the drum's
// view has them.
export const paper = "#f3f0e8";
export const black = "#1b2426";
export function printInks(dark: boolean, scheme: ColorScheme) {
  const k = schemeInks(scheme, dark);
  return {
    background: plotPalette(dark, scheme).bg,
    drum: k[0],
    // Not the second ink, which a detail's region is drawn in, nor the third,
    // which is close to the first.
    stand: k[3],
    tile: paper,
    ink: black,
  };
}

// One mesh of several, or of the triangles of some parts of one.
export function joined(...meshes: PrintMesh[]): PrintMesh {
  const size = (f: (m: PrintMesh) => number) =>
    meshes.reduce((n, m) => n + f(m), 0);
  const out = {
    vertices: new Float64Array(size((m) => m.vertices.length)),
    triangles: new Int32Array(size((m) => m.triangles.length)),
    parts: new Int32Array(size((m) => m.parts.length)),
  };
  let v = 0,
    t = 0;
  for (const m of meshes) {
    out.vertices.set(m.vertices, v);
    out.parts.set(m.parts, t / 3);
    for (const i of m.triangles) out.triangles[t++] = i + v / 3;
    v += m.vertices.length;
  }
  return out;
}
export function only(m: PrintMesh, part: number): PrintMesh {
  const at = new Map<number, number>();
  const vertices: number[] = [],
    triangles: number[] = [];
  for (let t = 0; t < m.parts.length; t++)
    if (m.parts[t] === part)
      for (let j = 0; j < 3; j++) {
        const v = m.triangles[3 * t + j];
        let n = at.get(v);
        if (n === undefined) {
          n = vertices.length / 3;
          at.set(v, n);
          vertices.push(...m.vertices.subarray(3 * v, 3 * v + 3));
        }
        triangles.push(n);
      }
  return {
    vertices: new Float64Array(vertices),
    triangles: new Int32Array(triangles),
    parts: new Int32Array(triangles.length / 3).fill(part),
  };
}

// What Print a detail offers: the drum and its stand where they go together,
// so that a region through both keeps a pair that fits, and the places worth
// trying at actual size. The tiles print flat, one object each, so a spare
// one comes from their own file.
export function zoetropeDetail(
  key: string,
  name: string,
  s: ZoetropeSolid,
  inks: ReturnType<typeof printInks>,
): DetailSubject {
  const d = s.drum,
    count = s.settings.source.drum.count;
  const tenth = (v: number) => Math.round(v * 10) / 10,
    up = (v: number) => Math.ceil(v * 10) / 10;
  const axle = up(2 * s.axle.hub + 8);
  // The slit nearest picture 1's middle: over it, or over a joint beside it.
  const turn = count % 2 ? 180 / count : 0,
    a = (turn * Math.PI) / 180,
    wall = (d.shell + d.outer) / 2;
  return {
    key,
    file: stem(name, s),
    source: {
      title: "Three-body zoetrope",
      settings: s.settings,
      pieces: [
        { name: "Drum", labels: [printParts.drum], print: s.files[0].print },
        { name: "Stand", labels: [printParts.stand], print: s.files[1].print },
      ],
    },
    ...drumAndStand(s.assembled),
    inks: [inks.drum, inks.stand],
    proposals: [
      {
        id: "axle",
        label: "The axle's fit",
        region: { center: [0, 0], size: [axle, axle], top: up(s.axle.top + 1) },
      },
      {
        id: "pocket",
        label: "A tile's pocket",
        region: {
          center: [0, tenth((d.front - 2 + d.outer + 1) / 2)],
          size: [up(s.tile.width + 2 * d.web + 5), up(d.outer - d.front + 3)],
          top: 15,
        },
        keep: [0],
      },
      {
        id: "slit",
        label: "A slit's roof",
        region: {
          center: [tenth(wall * Math.sin(a)), tenth(wall * Math.cos(a))],
          size: [
            up(s.settings.source.drum.slit + 13),
            up(d.outer - d.shell + 4),
          ],
          ...(turn && { turn: -tenth(turn) }),
          bottom: tenth(Math.max(d.slitBottom - 2, d.slitTop - 12)),
        },
        keep: [0],
      },
    ],
  };
}
// The drum and the stand alone, with their labels.
function drumAndStand(m: PrintMesh) {
  const both = joined(only(m, printParts.drum), only(m, printParts.stand));
  return {
    vertices: both.vertices,
    triangles: both.triangles,
    labels: both.parts,
  };
}

const length = { range: [0, 2000] as [number, number] };
const physicalSchema: SchemaOf<ZoetropePhysical> = {
  fields: {
    version: { range: [physicalVersion, physicalVersion] },
    open: { optional: "boolean" },
    base: length,
    relief: length,
    fit: length,
    spindle: length,
    play: length,
    profile: profileLinkSchema,
  },
};
// A link's print settings. Go checks every value again.
export function zoetropePhysicalLink(
  value: unknown,
  path: string,
): ZoetropePhysical {
  const p = conform<ZoetropePhysical>(value, physicalSchema, undefined, path);
  for (const k of lengths)
    if (k !== "fit" && !(p[k] > 0))
      throw new LinkError(
        `${path}.${k}`,
        `${path}.${k} must be above 0 and at most 2000.`,
      );
  profileText(p.profile, `${path}.profile`);
  return p;
}
export function holdable(p: ZoetropePhysical) {
  try {
    zoetropePhysicalLink(p, "physical");
    return true;
  } catch {
    return false;
  }
}
export const mm = (v: number, digits = 3) => `${readout(v, digits)} mm`;
