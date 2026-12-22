// The line-density relief's research cases (#773), behind ?research=773 only:
// the chords whose crowding makes a ridge, and the sources that must not, or
// that say what counting a line means. physical/densityreport_test.go builds
// the same ones.
import { defaultProfiles } from "../lace/physical";
import { presets } from "../presets";
import type { Config } from "../types";
import type { PlanarSolidMessage } from "./model";

// physical.Density.
export type DensityAsk = {
  blur: number;
  high: number;
  full?: number;
  count?: "family" | "lines";
  transfer?: "linear" | "log";
  kernel?: "compact" | "gaussian" | "strokes";
  draft?: boolean;
  section?: number;
};
// physical.DensityReport: densities in lines per millimeter.
export type DensityReport = {
  blur: number;
  drawn: number;
  lines: number;
  pitch: number;
  resolved: boolean;
  even: number;
  crowded: number;
  peak: number;
  full: number;
  clipped: number;
  empty: number;
  length: number;
  mass: number;
  section: number[];
  contacts?: number[];
};

export type DensityCase =
  | "envelope"
  | "three"
  | "uneven"
  | "cut"
  | "hatch"
  | "fan"
  | "hub"
  | "crossing"
  | "duplicate"
  | "bundle"
  | "gap"
  | "nothing";

export type DensitySettings = {
  study: DensityCase;
  lines: number;
  surface: "density" | "strokes";
  count: "family" | "lines";
  kernel: "compact" | "gaussian" | "strokes";
  transfer: "linear" | "log";
  blur: number;
  high: number;
  // Full density as a multiple of even; 0 is automatic.
  full: number;
  section: number;
};

export const opening: DensitySettings = {
  study: "envelope",
  lines: 121,
  surface: "density",
  count: "family",
  kernel: "compact",
  transfer: "linear",
  blur: 2,
  high: 6,
  full: 0,
  section: 90,
};

type Case = {
  label: string;
  note: string;
  // How many lines the study draws; absent for a finite set.
  lines?: number;
  // The section that shows it best, in degrees.
  section: number;
};
export const cases: Record<DensityCase, Case> = {
  envelope: {
    label: "Chords & a cardioid",
    note: "Angle t joined to angle 2t. The ridge follows the cardioid the chords touch.",
    lines: 121,
    section: 90,
  },
  three: {
    label: "Chords of four",
    note: "Angle t joined to angle 4t: an envelope with three cusps.",
    lines: 201,
    section: 90,
  },
  uneven: {
    label: "The same chords, unevenly timed",
    note: "The cardioid's chords again, bunched where the parameter lingers. As a family they give the same relief; counted one by one they don't.",
    lines: 121,
    section: 90,
  },
  cut: {
    label: "Cut by the disk",
    note: "Half the cardioid's disk, at twice the size. Lines are blurred whole before the disk cuts them, so nothing sinks at the edge.",
    lines: 121,
    section: 90,
  },
  hatch: {
    label: "Even parallel lines",
    note: "No line crowds another, so there is a plain and no ridge.",
    lines: 61,
    section: 0,
  },
  fan: {
    label: "An open fan",
    note: "Lines spread from a point off the plaque: a slope, highest where they are closest, and no ridge.",
    lines: 61,
    section: 90,
  },
  hub: {
    label: "All through one point",
    note: "The density grows without bound toward the center. It is cut off at full height; the logarithm shows more of the slope around it.",
    lines: 61,
    section: 0,
  },
  crossing: {
    label: "Two lines cross",
    note: "One crossing holds twice a line's density over a spot as wide as the blur. A plain line already stands at full height, so nothing shows there.",
    section: 90,
  },
  duplicate: {
    label: "A line listed twice",
    note: "The lower line is in the set twice, so it stands twice as high. A finite set keeps its multiplicity.",
    section: 90,
  },
  bundle: {
    label: "Almost parallel",
    note: "Nine lines that nearly meet at the left. They crowd over a long way, which is a ridge.",
    section: 90,
  },
  gap: {
    label: "Narrow gaps",
    note: "Gaps of 5, 3 and 1.5 mm. One wider than twice the blur is open to the floor; a narrower one fills partly.",
    section: 90,
  },
  nothing: {
    label: "No line on the plaque",
    note: "The disk lies beside every line. It is refused.",
    section: 90,
  },
};
// The lines a drawing may be sampled at here.
export const lineChoices = [21, 41, 61, 121, 201, 241, 481, 961];

const chords = presets.find((p) => p.title === "Chords & a cardioid")!.config;
const chord = (
  lines: number,
  x: string,
  y: string,
  farX: string,
  farY: string,
): Config => ({
  ...chords,
  curve: { ...chords.curve, x, y },
  envelope: { ...chords.envelope, x: farX, y: farY },
  samples: 2401,
  lines,
});
const onCircle = (lines: number, t: string, k: number) =>
  chord(
    lines,
    `cos(${t})`,
    `sin(${t})`,
    `cos(${k}*(${t}))`,
    `sin(${k}*(${t}))`,
  );

function sourceOf(study: DensityCase, n: number) {
  const set = (...lines: [number, number, number, number][]) => ({
    source: {
      kind: "polyline",
      name: cases[study].label,
      polylines: lines.map(([a, b, c, d], i) => ({
        id: `${i}`,
        points: [
          [a, b],
          [c, d],
        ],
      })),
    },
    roles: ["lines"],
    disk: { x: 0, y: 0, radius: 57 },
  });
  const family = (
    config: Config,
    disk?: { x: number; y: number; radius: number },
  ) => ({
    source: {
      kind: "curve",
      name: cases[study].label,
      studies: [{ config, bounds: { min: "0", max: "2*pi" } }],
    },
    roles: ["construction-lines"],
    ...(disk && { disk }),
  });
  switch (study) {
    case "envelope":
      return family(onCircle(n, "t", 2));
    case "three":
      return family(onCircle(n, "t", 4));
    case "uneven":
      return family(onCircle(n, "t+0.8*sin(t)", 2));
    case "cut":
      return family(onCircle(n, "t", 2), { x: -0.35, y: 0.35, radius: 0.5 });
    case "nothing":
      return family(onCircle(n, "t", 2), { x: 3, y: 0, radius: 1 });
    case "hatch":
      return family(chord(n, "t/pi-1", "-1", "t/pi-1", "1"));
    case "fan":
      return family(chord(n, "(t/pi-1)*0.5", "-1", "t/pi-1", "1"));
    case "hub":
      return family(chord(n, "cos(t/2)", "sin(t/2)", "-cos(t/2)", "-sin(t/2)"));
    case "crossing":
      return set([-45, -20, 45, 20], [-45, 20, 45, -20]);
    case "duplicate":
      return set([-45, 15, 45, 15], [-45, -15, 45, -15], [-45, -15, 45, -15]);
    case "bundle":
      return set(
        ...Array.from(
          { length: 9 },
          (_, i): [number, number, number, number] => [
            -50,
            0.15 * (i - 4),
            50,
            0.9 * (i - 4),
          ],
        ),
      );
    case "gap":
      return set(
        [-45, 20, 45, 20],
        [-45, 25, 45, 25],
        [-45, -10, 45, -10],
        [-45, -13, 45, -13],
        [-45, -30, 45, -30],
        [-45, -31.5, 45, -31.5],
      );
  }
}

export const diameter = 120;
export const floor = 1.6;

// A draft follows a control on a coarser grid, unchecked and without a file.
export function densityRequest(
  s: DensitySettings,
  draft: boolean,
): PlanarSolidMessage {
  return {
    version: 1,
    ...sourceOf(s.study, s.lines),
    diameter,
    design: { treatment: "raised", line: 0.8, floor, relief: s.high },
    ...(s.surface === "density" && {
      ...(draft && { grid: 0.5 }),
      density: {
        blur: s.blur,
        high: s.high,
        full: s.full,
        count: s.count,
        transfer: s.transfer,
        kernel: s.kernel,
        section: s.section,
        ...(draft && { draft }),
      },
    }),
    profile: structuredClone(defaultProfiles[0]),
  } as unknown as PlanarSolidMessage;
}

// physical.Density.share, for drawing a section.
export const share = (transfer: "linear" | "log", q: number) => {
  const v = Math.max(0, Math.min(1, q));
  return transfer === "log" ? Math.log1p(99 * v) / Math.log1p(99) : v;
};
