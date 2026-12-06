// #585 research bench fixtures: each CAP3 family's signature, boundary and
// candidate workloads, as worker messages built from the shipped presets
// and the workspaces' own request builders. A variant list is a ladder: a
// larger candidate runs only after the smaller one passes every abort
// ceiling. Nothing here is reachable without ?research=585.
import { presets } from "../presets";
import { laceRequest, presetLace } from "../lace/model";
import { gardenRequest, presetGarden } from "../garden/model";
import { loomFrame, loomPresets, presetLoom } from "../loom/model";
import { presetShorten, shortenRequest } from "../shorten/model";
import type { Config } from "../types";

export type Caps = { tiles: number; iterates: number };
export const productionCaps: Caps = { tiles: 1000, iterates: 5_000_000 };

export type Render =
  | { kind: "plot" }
  | { kind: "lace" }
  | { kind: "laceFrame" }
  | { kind: "garden" }
  | { kind: "loom" }
  | { kind: "shorten"; study: ReturnType<typeof presetShorten> };

export type Variant = {
  label: string;
  caps: Caps;
  // The worker message, without its id; a function when samples differ
  // (a seek's progress, or a film that must be solved afresh).
  message: (sample: number) => object;
  // A shortening film's nest, sampled after its head.
  nest?: number;
};

export type Fixture = {
  id: string;
  family: string;
  title: string;
  why: string;
  render: Render;
  variants: Variant[];
  // Measure how long this request keeps a following edit waiting.
  probe?: boolean;
};

const planar = (title: string) => {
  const p = presets.find((x) => x.title === title);
  if (!p) throw new Error(`no preset ${title}`);
  return structuredClone(p.config) as Config;
};
const compute = (config: Config) => () => ({ action: "compute", config });
const ring = (n: number, r: number) =>
  Array.from({ length: n }, (_, k) => ({
    x: r * Math.cos((2 * Math.PI * k) / n),
    y: r * Math.sin((2 * Math.PI * k) / n),
  }));
const with16Pursuers = (c: Config) => {
  c.curve.pursuit = {
    ...c.curve.pursuit,
    pursuers: ring(16, 1).map((p) => ({ ...p, speed: 1 })),
  };
  return c;
};
const fourier = () => {
  const c = planar("Loops upon loops");
  c.samples = 32768;
  c.adaptive = true;
  return c;
};
const composed = (samples: number) => {
  const c = with16Pursuers(planar("Seven pursuers & an evolute"));
  const light = planar("Light inside a circle");
  c.kind = "catacaustic";
  c.input = "pedal";
  c.source = light.source;
  c.samples = samples;
  return c;
};
const contours = () => {
  const c = planar("Radial lace");
  c.curve.implicit = { ...c.curve.implicit, cells: 1024 };
  return c;
};
const attractor = () => {
  const c = planar("Clifford attractor");
  return (iterates: number) => {
    const d = structuredClone(c);
    d.curve.attractor = { ...d.curve.attractor, iterates, cells: 1024 };
    return d;
  };
};
// The pendulum: Van der Pol's preset draws an offset stack, whose own
// 131,072-point ceiling refuses 32,768 samples.
const field = () => {
  const c = planar("Pendulum phase portrait");
  c.samples = 32768;
  c.curve.field = { ...c.curve.field, seeds: ring(16, 2.5) };
  return c;
};
const pursuit = () => {
  const c = with16Pursuers(planar("Seven pursuers & an evolute"));
  c.samples = 32768;
  return c;
};

const at = (tiles: number, iterates = productionCaps.iterates): Caps => ({
  tiles,
  iterates,
});
const laceDeep = (tiling: string, depth: number, preset = 0) => {
  const s = presetLace(preset);
  return (tiles: number) => ({
    ...laceRequest({ ...s, tiling: tiling as typeof s.tiling, depth }),
    maxTiles: tiles,
  });
};
// The drawn leaf's preset: its loop motif.
const leafPreset = 13;

export const fixtures: Fixture[] = [
  {
    id: "fourier",
    family: "Ordinary sampling and refinement",
    title: "Loops upon loops at 32,768 samples, refined",
    why: "The sample ceiling with refinement between samples on",
    render: { kind: "plot" },
    variants: [
      { label: "32,768", caps: productionCaps, message: compute(fourier()) },
    ],
    probe: true,
  },
  {
    id: "composed",
    family: "Ordinary sampling and refinement",
    title: "Catacaustic of a 16-pursuer chase's pedal",
    why: "A composed study the sample ceiling admits; docs record 33 s at 32,768 on a desktop",
    render: { kind: "plot" },
    variants: [
      {
        label: "2,048",
        caps: productionCaps,
        message: compute(composed(2048)),
      },
      {
        label: "8,192",
        caps: productionCaps,
        message: compute(composed(8192)),
      },
      {
        label: "32,768",
        caps: productionCaps,
        message: compute(composed(32768)),
      },
    ],
    probe: true,
  },
  {
    id: "contours",
    family: "Planar implicit contours",
    title: "Radial lace at 1,024 cells",
    why: "The densest contour preset at the cell ceiling",
    render: { kind: "plot" },
    variants: [
      {
        label: "1,024 cells",
        caps: productionCaps,
        message: compute(contours()),
      },
    ],
    probe: true,
  },
  {
    id: "attractor",
    family: "Attractor density",
    title: "Clifford attractor at 1,024 cells, fitted window",
    why: "The iterate ceiling, and its 1.5× and 2× candidates",
    render: { kind: "plot" },
    variants: (() => {
      const a = attractor();
      return [5_000_000, 7_500_000, 10_000_000].map((n) => ({
        label: `${n / 1e6}M`,
        caps: at(1000, n),
        message: compute(a(n)),
      }));
    })(),
    probe: true,
  },
  {
    id: "field",
    family: "Integrated fields and pursuits",
    title: "Pendulum phase portrait with 16 seeds at 32,768 samples",
    why: "The seed and sample ceilings together",
    render: { kind: "plot" },
    variants: [
      { label: "16 seeds", caps: productionCaps, message: compute(field()) },
    ],
  },
  {
    id: "pursuit",
    family: "Integrated fields and pursuits",
    title: "16 pursuers at 32,768 samples",
    why: "The pursuer and sample ceilings together",
    render: { kind: "plot" },
    variants: [
      {
        label: "16 pursuers",
        caps: productionCaps,
        message: compute(pursuit()),
      },
    ],
  },
  {
    id: "lace73",
    family: "Hyperbolic lace",
    title: "{7,3} stars at depth 8",
    why: "1,000 tiles fill 38% of depth 6; 2,000 complete it",
    render: { kind: "lace" },
    variants: (() => {
      const q = laceDeep("7,3", 8);
      return [1000, 1500, 2000].map((n) => ({
        label: `${n} tiles`,
        caps: at(n),
        message: () => ({ action: "lace", lace: q(n) }),
      }));
    })(),
    probe: true,
  },
  {
    id: "leaf73",
    family: "Hyperbolic lace",
    title: "A drawn leaf in every {7,3} tile at depth 8",
    why: "The loop motif multiplies strokes by tiles",
    render: { kind: "lace" },
    variants: (() => {
      const q = laceDeep("7,3", 8, leafPreset);
      return [1000, 2000].map((n) => ({
        label: `${n} tiles`,
        caps: at(n),
        message: () => ({ action: "lace", lace: q(n) }),
      }));
    })(),
  },
  {
    id: "glide73",
    family: "Hyperbolic lace",
    title: "Seeking a {7,3} glide at depth 8",
    why: "Each seek moves every tile; samples are frames at spread progress",
    render: { kind: "laceFrame" },
    variants: (() => {
      const q = laceDeep("7,3", 8);
      return [1000, 2000].map((n) => ({
        label: `${n} tiles`,
        caps: at(n),
        message: (k: number) => ({
          action: "laceFrame",
          laceFrame: {
            lace: q(n),
            motion: { offset: 0.6, orbits: 0, turns: 0 },
            progress: (k * 0.618034) % 1,
          },
        }),
      }));
    })(),
  },
  {
    id: "lace37",
    family: "Hyperbolic lace",
    title: "{3,7} stars at depth 11",
    why: "1,000 tiles fill 61% of depth 11; the whole depth holds 1,162",
    render: { kind: "lace" },
    variants: (() => {
      const q = laceDeep("3,7", 11, 8);
      return [1000, 2000].map((n) => ({
        label: `${n} tiles`,
        caps: at(n),
        message: () => ({ action: "lace", lace: q(n) }),
      }));
    })(),
  },
  {
    id: "garden",
    family: "Apollonian garden",
    title: "Rose window down to radius 0.0001",
    why: "The circle ceiling, reached by the finest radius",
    render: { kind: "garden" },
    variants: [
      {
        label: "5,000 circles",
        caps: productionCaps,
        message: () => ({
          action: "garden",
          garden: { ...gardenRequest(presetGarden(0)), minRadius: 1e-4 },
        }),
      },
    ],
  },
  ...[
    [5, "fitted leaf"],
    [4, "drawn leaf"],
  ].map(([index, name]): Fixture => {
    const study = presetShorten(index as number);
    return {
      id: `shorten-${index}`,
      family: "Curve shortening",
      title: `${name}: solve and its nest`,
      why: "A user loop's solve; samples alternate the horizon so each one solves afresh",
      render: { kind: "shorten", study },
      variants: [
        {
          label: "preset",
          caps: productionCaps,
          nest: study.contours,
          message: (k: number) => {
            const q = shortenRequest(study, []);
            const horizon = k % 2 ? 0.99899 : 0.999;
            return {
              action: "shorten",
              shorten: q.loop
                ? { ...q, loop: { ...q.loop, horizon } }
                : q.bloom
                  ? { ...q, bloom: { ...q.bloom, horizon } }
                  : { ...q, convex: { ...q.convex!, horizon } },
            };
          },
        },
      ],
      probe: true,
    };
  }),
  // Last: at its finest controls the loom's engine memory approaches the
  // abort ceiling, which a phone may not survive.
  ...[
    [8, "nautilus"],
    [19, "flower"],
  ].map(([index, id]): Fixture => ({
    id: `loom-${id}`,
    family: "Complex loom",
    title: `${loomPresets[index as number].title} at 1,024 samples, tolerance 10⁻⁶`,
    why: "The point and evaluation budgets, reached at the finest controls",
    render: { kind: "loom" },
    variants: [
      {
        label: "finest",
        caps: productionCaps,
        message: () => ({
          action: "loom",
          loom: {
            ...loomFrame(presetLoom(index as number, presets[0].config), 1),
            samples: 1024,
            tolerance: 1e-6,
          },
        }),
      },
    ],
  })),
];

// The edit a cancellation probe sends while a fixture's request is in
// flight: the first preset at its smallest sampling.
export const probeEdit = () => {
  const c = structuredClone(presets[0].config) as Config;
  c.samples = 64;
  c.lines = 2;
  return { action: "compute", config: c };
};
