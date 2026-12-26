// A relief's filaments (physical/colors.go): the levels of a stepped contour
// (#750) or the landings of a climb (#770), cycled over or grouped in bands.
// The setting a link saves and Go is asked for, what is wrong with it before
// Go is asked, Go's report, and the words for both.
import { tiered } from "../help";
import { count } from "../number-format";
import { LinkError, type SchemaOf } from "../study-link";

// A band starts at a level or landing, counted from 1, the lowest, and runs
// to the next band's or the top.
export type ColorBand = { from: number; filament: number };
// physical.StepColors. Either filaments, which cycle over the levels lowest
// first, with base giving the floor and frame one more of their own, the
// first; or bands, with floor the floor's filament. Frame "layer" leaves the
// frame in its own layers' filament where the floor's differs.
export type StepColors = {
  filaments?: number;
  base?: boolean;
  bands?: ColorBand[];
  floor?: number;
  frame?: "layer";
};
// physical.MaxFilaments: Bambu Studio holds 32.
export const maxFilaments = 32;
// The last level a band may start at, any climb's most landings
// (physical.maxClimbLevels).
const maxFrom = 1000;

// Filaments as they open, cycling: three for the levels, or as many as there
// are, and the floor and frame in their own.
export const openingColors = (count: number): StepColors => ({
  filaments: count >= 3 ? 3 : 2,
  base: true,
});
// A ground and three bands, each about half as deep as the one below, so
// that the crest stands alone: of six landings, 1–3, 4–5 and 6. The frame
// follows its layers, and no layer holds two filaments.
export function openingBands(count: number): StepColors {
  const n = Number.isInteger(count) && count >= 2 ? count : 2;
  const from = [1, Math.floor(n / 2) + 1, Math.floor((5 * n) / 6) + 1];
  return {
    floor: 1,
    frame: "layer",
    bands: from
      .filter((v, i) => i === 0 || v > from[i - 1])
      .map((v, i) => ({ from: v, filament: i + 2 })),
  };
}

// The request: the floor's own filament only where there is a floor.
export const askedColors = (c: StepColors, floor: number): StepColors =>
  c.bands
    ? {
        bands: c.bands.map((b) => ({ ...b })),
        ...(floor > 0 && { floor: c.floor ?? 1 }),
        ...(c.frame && { frame: c.frame }),
      }
    : {
        filaments: c.filaments,
        ...(c.base && floor > 0 && { base: true }),
        ...(c.base && floor > 0 && c.frame && { frame: c.frame }),
      };

// Every filament a request uses, from the floor up, each once.
export const usedFilaments = (c: StepColors): number[] => [
  ...new Set(
    c.bands
      ? [...(c.floor ? [c.floor] : []), ...c.bands.map((b) => b.filament)]
      : Array.from(
          { length: (c.filaments ?? 0) + (c.base ? 1 : 0) },
          (_, i) => i + 1,
        ),
  ),
];

// What is wrong with a request over n levels, before Go is asked.
export function colorsProblem(
  c: StepColors,
  n: number,
  what: "level" | "landing",
): { field: string; message: string } | undefined {
  if (c.bands) {
    for (const [i, b] of c.bands.entries()) {
      const below = c.bands[i - 1]?.from ?? 0;
      if (i && !(Number.isInteger(b.from) && b.from > below))
        return {
          field: `colors.bands.${i}.from`,
          message: `Band ${i + 1} starts at a whole ${what} above ${count(below)}, where band ${i} does.`,
        };
      if (b.from > maxFrom)
        return {
          field: `colors.bands.${i}.from`,
          message: `A band starts at ${what} 1–${count(maxFrom)}.`,
        };
    }
    return undefined;
  }
  const { filaments = NaN, base } = c;
  const bad = (message: string) => ({ field: "colors.filaments", message });
  if (!(Number.isInteger(filaments) && filaments >= 2 && filaments <= n))
    return bad(
      `Filaments is a whole number from 2 to the number of ${what}s, ${n}.`,
    );
  if (base && filaments + 1 > maxFilaments)
    return bad(
      `Bambu Studio holds at most ${maxFilaments} filaments: choose at most ${maxFilaments - 1} for the ${what}s beside the floor's own.`,
    );
  if (filaments > maxFilaments)
    return bad(`Bambu Studio holds at most ${maxFilaments} filaments.`);
  return undefined;
}

// The setting in a link; Go checks it again.
export const colorsSchema: SchemaOf<StepColors> = {
  fields: {
    filaments: { optional: { range: [2, maxFilaments] } },
    base: { optional: "boolean" },
    bands: {
      optional: {
        list: {
          fields: {
            from: { range: [1, maxFrom] },
            filament: { range: [1, maxFilaments] },
          },
        },
        max: maxFrom,
      },
    },
    floor: { optional: { range: [1, maxFilaments] } },
    frame: { optional: { options: { layer: true } } },
  },
};
// What the schema alone cannot say of a conformed setting.
export function colorsText(c: StepColors | undefined, path: string) {
  if (!c) return;
  const bad = (at: string, message: string) => {
    throw new LinkError(`${path}.${at}`, `${path}.${at} ${message}`);
  };
  if (!c.bands) {
    if (!Number.isInteger(c.filaments))
      bad("filaments", "must be a whole number of filaments.");
    if (c.floor !== undefined) bad("floor", "goes with bands.");
    return;
  }
  if (c.filaments !== undefined || c.base !== undefined)
    bad("bands", "cannot stand beside a cycle of filaments.");
  if (!c.bands.length) bad("bands", "must hold a band.");
  if (c.floor !== undefined && !Number.isInteger(c.floor))
    bad("floor", "must be a whole filament.");
  c.bands.forEach((b, i) => {
    if (!Number.isInteger(b.filament))
      bad(`bands.${i}.filament`, "must be a whole filament.");
    if (
      !Number.isInteger(b.from) ||
      (i ? b.from <= c.bands![i - 1].from : b.from !== 1)
    )
      bad(
        `bands.${i}.from`,
        i ? "must be whole and above the band below." : "must be 1.",
      );
  });
}

// physical.ColorsReport: the highest filament used, how many cycle (absent
// with bands), the floor's and the frame's (0 without one), each level's in
// the request's order or each landing's, and the filament changes Bambu
// Studio makes, with their purge in grams, least and most. At lists those
// between two layers; within counts the layers holding two filaments; bands
// are the runs that print, lowest first, and missing the bands that don't.
// Layering is the first layer's height and the others'.
export type ColorsReport = {
  filaments: number;
  base?: boolean;
  cycles?: number;
  floor: number;
  frame: number;
  levels: number[];
  changes: number;
  purge: [number, number];
  // slope: how far the change runs across sloped steps (#948), which then show
  // both filaments; absent for none.
  at: {
    layer: number;
    z: number;
    from: number;
    to: number;
    slope?: number;
  }[];
  within: number;
  bands: {
    from: number;
    to: number;
    filament: number;
    first: number;
    last: number;
    top: number;
  }[];
  missing?: number[];
  layering: [number, number];
  floorLayer: number;
  // The last landing a frame that stands above the lowest prints with (#776);
  // absent, the lowest.
  frameTo?: number;
};

export const colorLayers = (c: ColorsReport) =>
  c.bands.at(-1)?.last ?? c.floorLayer;
// The filament a layer prints in, the frame aside.
export const filamentAt = (c: ColorsReport, layer: number) =>
  layer <= c.floorLayer
    ? c.floor
    : (c.bands.find((b) => layer <= b.last) ?? c.bands.at(-1)!).filament;
// The height a layer ends at, above the bed.
export const layerTop = (c: ColorsReport, layer: number) =>
  c.layering[0] + (layer - 1) * c.layering[1];
// Whether the frame prints in the floor's filament beside another.
export const frameApart = (c: ColorsReport) => c.within > 0;
// The layers it does so on: the lowest level's, which its band may outlast.
export const frameLayers = (c: ColorsReport): [number, number] => [
  c.bands[0].first,
  c.bands[0].first + c.within - 1,
];

const run = (what: string, from: number, to: number) =>
  from === to
    ? `${what} ${count(from)}`
    : `${what}s ${count(from)}–${count(to)}`;
const listed = (names: string[]) =>
  names.length < 3
    ? names.join(" and ")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

// What each filament prints in turn, from the bed up: a stretch of layers in
// one filament, with the change that starts it. Neighbors in one filament
// are one stretch.
export function colorStretches(c: ColorsReport, what: "level" | "landing") {
  const out: {
    filament: number;
    first: number;
    last: number;
    z: number;
    slope: number;
    floor: boolean;
    frame: boolean;
    from: number;
    to: number;
  }[] = [];
  if (c.floorLayer)
    out.push({
      filament: c.floor,
      first: 1,
      last: c.floorLayer,
      z: 0,
      slope: 0,
      floor: true,
      frame: false,
      from: 0,
      to: 0,
    });
  c.bands.forEach((b, i) => {
    const frame =
      (i === 0 || b.from <= (c.frameTo ?? 1)) && c.frame > 0 && !frameApart(c);
    const s = out.at(-1);
    if (s?.filament === b.filament) {
      s.last = b.last;
      s.from ||= b.from;
      s.to = b.to;
      s.frame ||= frame;
    } else
      out.push({
        filament: b.filament,
        first: b.first,
        last: b.last,
        z: c.at.find((a) => a.layer === b.first)?.z ?? 0,
        slope: c.at.find((a) => a.layer === b.first)?.slope ?? 0,
        floor: false,
        frame,
        from: b.from,
        to: b.to,
      });
  });
  return out.map((s) => ({
    ...s,
    prints: listed([
      ...(s.floor ? ["the floor"] : []),
      ...(s.to ? [run(what, s.from, s.to)] : []),
      ...(s.frame ? ["the frame"] : []),
    ]),
  }));
}

// What each filament prints, for a legend: one entry a filament.
export function filamentNames(c: ColorsReport, what: "level" | "landing") {
  const names = new Map<number, string[]>();
  const add = (f: number, name: string) =>
    names.set(f, [...(names.get(f) ?? []), name]);
  if (c.floorLayer) add(c.floor, "floor");
  if (c.frame) add(c.frame, "frame");
  // Neighboring bands in one filament are one run.
  c.bands.forEach((b, i) => {
    if (c.bands[i - 1]?.filament === b.filament) return;
    let to = i;
    while (c.bands[to + 1]?.filament === b.filament) to++;
    add(b.filament, run(what, b.from, c.bands[to].to));
  });
  return [...names].map(([filament, all]) => ({
    filament,
    name: all.join(", "),
  }));
}

export const colorHelp = {
  climb: tiered(
    "Also saves a 3MF for Bambu Studio with each landing's filament assigned.",
    "The file holds the floor and each band, or each landing when they cycle, as parts in their filaments. Bambu Studio keeps its own printer and filaments: choose their colors there. The other 3MF stays as it is, and the report says where to change filament by hand.",
  ),
  coloring: tiered(
    "Bands of neighbors share a filament, or filaments cycle over all.",
    "Landings and levels count from the lowest, 1. A climb's landings that share a layer count as one.",
  ),
  frame: tiered(
    "The frame in its own layers' filament, or in the floor's.",
    "The floor's filament beside the lowest band's puts two on each of its layers, with a change in every one. Bambu Studio shows the frame's modifier as a translucent ring.",
  ),
  floor: "Bambu Studio's filament for the floor: 1–32.",
  filament: "Bambu Studio's filament for this band: 1–32.",
  from: tiered(
    "The lowest landing or level in this band, above the band below's.",
    "The band runs up to the next one, or to the top. A band that starts past the last landing prints nothing.",
  ),
};
