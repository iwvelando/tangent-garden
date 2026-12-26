// The shape of the steps between a climb's landings (#948; physical/risers.go):
// the setting a link saves and Go is asked for, Go's report, and the words for
// both. Every profile keeps the landings' heights and layers.
import { tiered } from "../help";
import { count, plural, readout } from "../number-format";

// Absent, the steps are upright.
export type RiserProfile = "foot" | "both" | "slope";
export type RiserSetting = { riser?: RiserProfile; chamfer?: number };

export const riserNames: Record<RiserProfile | "square", string> = {
  square: "Square",
  foot: "Foot chamfer",
  both: "Both edges",
  slope: "Full slope",
};
// How many ordinary layers a chamfer opens on.
export const openingChamfer = 2;
// Whether a profile has a size of its own; a full slope's is each rise.
export const sized = (r: RiserProfile | undefined) =>
  r === "foot" || r === "both";
export const chamferOf = (c: RiserSetting) => c.chamfer ?? openingChamfer;

// The setting in a link; Go checks it again, against the steps drawn. The most
// layers are the tallest climb's in the thinnest.
export const riserFields: {
  riser: { optional: { options: Record<RiserProfile, true> } };
  chamfer: { optional: { range: [number, number] } };
} = {
  riser: { optional: { options: { foot: true, both: true, slope: true } } },
  chamfer: { optional: { range: [1, 50_000] } },
};

// A size a request may carry.
export const wholeChamfer = (c: RiserSetting) =>
  !sized(c.riser) || (Number.isInteger(chamferOf(c)) && chamferOf(c) >= 1);

// The request: a size only for the profiles that have one.
export const askedRiser = (c: RiserSetting): RiserSetting =>
  c.riser
    ? {
        riser: c.riser,
        ...(sized(c.riser) && { chamfer: chamferOf(c) }),
      }
    : {};

// physical.RiserReport: the profile, its size in millimeters (absent for a full
// slope), how far it runs along steps, the layers the least step rises, the
// flats it left thinner than the finest wall, with their area, and, for each
// landing but the last, how far the plane of its top runs across sloped faces.
export type RiserReport = {
  kind: RiserProfile;
  size?: number;
  length: number;
  least: number;
  lost?: { x: number; y: number; top: number }[];
  lostArea?: number;
  crossed?: number[];
};

// The most layers each sized profile fits a step of so many.
const most = { foot: (n: number) => n - 1, both: (n: number) => (n - 1) >> 1 };

export type RiserChoice = { name: string; setting: RiserSetting };
// The settings that fit where the least step rises so many layers, nearest the
// one asked for first: its own profile smaller, then the other sized one, then
// the two that always fit.
export function fittingRisers(asked: RiserSetting, least: number) {
  const out: RiserChoice[] = [];
  for (const riser of asked.riser === "both"
    ? (["both", "foot"] as const)
    : (["foot", "both"] as const)) {
    const n = Math.min(most[riser](least), chamferOf(asked));
    if (n >= 1)
      out.push({
        name: `${riserNames[riser]}, ${plural(n, "layer")}`,
        setting: { riser, chamfer: n },
      });
  }
  out.push(
    { name: riserNames.slope, setting: { riser: "slope" } },
    { name: riserNames.square, setting: {} },
  );
  return out;
}

const mm = (v: number, digits = 3) => `${readout(v, digits)} mm`;

// A chamfer's size as it stands, both ways the same.
export const chamferText = (layers: number, height: number) =>
  Number.isInteger(layers) && layers > 0 && height > 0
    ? `Each chamfer runs ${mm(layers * height, 4)} out and as far up, at 45°.`
    : "Each chamfer runs as far out as up, at 45°.";

// What the profile did, for the report.
export function riserText(r: RiserReport, flat: number, plan: number) {
  const what =
    r.kind === "slope"
      ? "Every step is one 45° slope from the upper landing's edge down"
      : r.kind === "foot"
        ? `Every step has a ${mm(r.size!, 4)} foot at 45°`
        : `Every step has a ${mm(r.size!, 4)} foot at 45° and its upper edge cut back as far`;
  const n = r.lost?.length ?? 0;
  const lost = n
    ? ` ${plural(n, "flat")}, ${readout(r.lostArea!, 3)} mm² in all, ${n === 1 ? "is" : "are"} left thinner than the finest wall; the drawing from above marks ${n === 1 ? "it" : "them"}.`
    : "";
  return `${what}, over ${count(Math.round(r.length))} mm of edge. ${readout(Math.min(99.9, (100 * flat) / plan), 3)}% of the landings stays level.${lost}`;
}

// The landings a band can start at without its change falling partway up a
// slope, counted from 1.
export const clearStarts = (r: RiserReport | undefined, landings: number) =>
  Array.from({ length: Math.max(0, landings - 1) }, (_, i) => i + 2).filter(
    (k) => !r?.crossed?.[k - 2],
  );

export const riserHelp = {
  profile: tiered(
    "The shape of each step between landings, at the same heights.",
    "Slopes stand at 45° on the lines alone: gaps, the floor's walls and the frame stay. A foot widens the step's base, both edges also cut its top, and a full slope takes the whole rise. A slope may cover a narrow landing or run past one.",
  ),
  chamfer: tiered(
    "How many layers the chamfer rises: 1 or more.",
    "A foot must be lower than the least step, and a foot with a cut lower than half of it, so that some upright wall is left.",
  ),
};
