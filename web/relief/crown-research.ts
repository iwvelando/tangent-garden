// The climbing relief's research cases (#767), behind ?research=767 only:
// the ellipse whose normals rise to their centers of curvature, and the
// small sources that decide what a height means where lines cross, stop,
// leave the disk or have no center nearby.
import { defaultProfiles } from "../lace/physical";
import { presets } from "../presets";
import type { Config } from "../types";
import type { PlanarSolidMessage } from "./model";

export type CrownCase =
  "crown" | "crossing" | "reversed" | "gap" | "inflection" | "cut";

// How the lines stand: rising smoothly, in six landings, or all at the low
// height, as the workshop's relief does now.
export type Heights = "smooth" | "six" | "flat";

export type CrownSettings = {
  study: CrownCase;
  heights: Heights;
  method: "partition" | "sampled";
  low: number;
  high: number;
  grid: number;
  simplify: boolean;
};

export const opening: CrownSettings = {
  study: "crown",
  heights: "smooth",
  method: "partition",
  low: 1.2,
  high: 9.2,
  grid: 0.2,
  simplify: true,
};

export const cases: Record<CrownCase, { label: string; note: string }> = {
  crown: {
    label: "The ellipse's normals",
    note: "48 normals climb from a low ellipse to its high evolute, whose four cusps are the crests.",
  },
  crossing: {
    label: "Two lines cross",
    note: "One line is 30% of the way up where the other is 80%. The higher keeps its full width; the lower returns beyond it.",
  },
  reversed: {
    label: "The same two, reversed",
    note: "Listed in the other order and drawn from the far end. The heights are the same.",
  },
  gap: {
    label: "A true gap",
    note: "Two lines stop 6 mm apart. Nothing spans the gap at any height.",
  },
  inflection: {
    label: "Beside an inflection",
    note: "y = t³. Nearer the inflection a normal's center is farther, so less of its climb fits the disk. At the inflection there is no center and no line.",
  },
  cut: {
    label: "Cut by the disk",
    note: "The ellipse in a smaller disk. A cut line keeps the height of its place on the whole segment.",
  },
};

const line = (
  id: string,
  climb: [number, number],
  ...points: [number, number][]
) => ({ id, points, climb });

type Source = {
  kind: string;
  name: string;
  studies?: { config: Config; bounds: { min: string; max: string } }[];
  polylines?: ReturnType<typeof line>[];
};

const lines = (name: string, ...polylines: ReturnType<typeof line>[]) => ({
  source: { kind: "polyline", name, polylines } satisfies Source,
  disk: { x: 0, y: 0, radius: 28 },
  diameter: 60,
});

const study = (
  name: string,
  config: Config,
  bounds: { min: string; max: string },
  disk?: { x: number; y: number; radius: number },
) => ({
  source: {
    kind: "curve",
    name,
    studies: [{ config, bounds }],
  } satisfies Source,
  roles: ["curve", "construction", "construction-lines"],
  ...(disk && { disk }),
  diameter: 200,
});

function sourceOf(c: CrownCase) {
  const ellipse: Config = { ...presets[0].config, samples: 1000, lines: 48 };
  const whole = { min: "0", max: "2*pi" };
  const a = line("a", [0, 1], [-20, 0], [20, 0]);
  const b = line("b", [0, 1], [-8, -20], [-8, 5]);
  const back = (l: typeof a) =>
    line(l.id, [l.climb[1], l.climb[0]], l.points[1], l.points[0]);
  switch (c) {
    case "crown":
      return study("The Crown of Curvature", ellipse, whole);
    case "cut":
      return study("A cut crown", ellipse, whole, {
        x: 0.6,
        y: 1.2,
        radius: 2,
      });
    case "inflection":
      return study(
        "Beside an inflection",
        {
          ...ellipse,
          curve: { ...ellipse.curve, x: "t", y: "t^3" },
          samples: 1001,
          lines: 15,
        },
        { min: "-1", max: "1" },
        { x: 0, y: 0, radius: 1.5 },
      );
    case "crossing":
      return lines("Two lines", a, b);
    case "reversed":
      return lines("Two lines, reversed", back(b), back(a));
    case "gap":
      return lines(
        "A gap",
        line("a", [0, 0.5], [-20, 0], [-3, 0]),
        line("b", [0.6, 1], [3, 0], [20, 0]),
      );
  }
}

export function crownRequest(s: CrownSettings): PlanarSolidMessage {
  const { source, ...rest } = sourceOf(s.study);
  return {
    version: 1,
    ...rest,
    source: source as unknown as PlanarSolidMessage["source"],
    design: {
      treatment: "raised",
      line: 2,
      floor: 1.6,
      relief: s.low,
      ...(s.simplify && { simplify: true }),
    },
    rim: "frame",
    grid: s.grid,
    profile: structuredClone(defaultProfiles[0]),
    ...(s.heights !== "flat" && {
      climb: {
        high: s.high,
        ...(s.heights === "six" ? { levels: 6 } : { method: s.method }),
      },
    }),
  } as PlanarSolidMessage;
}

// The height a line has of its own, the share u of the way along it.
export const ownHeight = (s: CrownSettings, u: number) =>
  1.6 +
  s.low +
  (s.high - s.low) * (s.heights === "six" ? Math.round(u * 5) / 5 : u);
