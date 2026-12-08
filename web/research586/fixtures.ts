// #586 research bench fixtures: a representative and a boundary case per
// spatial and 4D family, each from a shipped preset as the notebook opens
// it, with the candidate ceilings (about 1.5× and 2×) a ladder tries after
// production. Nothing here is reachable without ?research=586.
import { spatialPresets } from "../spatial/presets";
import { tesseractPresets } from "../tesseract/presets";
import type { SpatialConfig } from "../spatial/types";
import type { Config as FourConfig } from "../tesseract/types";
import { spatialAtlasBudget, spatialPreviewConfig } from "../spatial/atlas";
import {
  tesseractAtlasBudget,
  tesseractPreviewConfig,
} from "../tesseract/atlas";

// What a variant sets on its worker (cmd/wasm/research586.go): spatial
// caps by name, and the 4D point budget and paired fibers.
export type Caps = {
  caps?: Record<string, number>;
  points?: number;
  fibers?: number;
};
type Edit<C> = (c: C) => C;
export type Variant<C = any> = {
  label: string;
  caps: Caps;
  edit: Edit<C>;
  // Production refuses it: the refusal is the result, and the ladder goes
  // on to the candidates.
  refusedOnMain?: boolean;
};
export type Fixture =
  | {
      kind: "spatial";
      id: string;
      family: string;
      title: string;
      why: string;
      preset: string;
      variants: Variant<SpatialConfig>[];
      // A parameter scrubbed through the worker, as playback or a drag
      // asks for frame after frame.
      seek?: { label: string; at: (c: SpatialConfig, p: number) => void };
    }
  | {
      kind: "tesseract";
      id: string;
      family: string;
      title: string;
      why: string;
      preset: string;
      variants: Variant<FourConfig>[];
      seek?: { label: string; at: (c: FourConfig, p: number) => void };
    }
  | {
      // The work an atlas reserves for: size² previews of the study at
      // preview quality and one inspection at source quality, one after
      // another through one worker. The previews here repeat the preview
      // study rather than step its pair's axes.
      kind: "atlas";
      id: string;
      family: string;
      title: string;
      why: string;
      notebook: "spatial" | "tesseract";
      preset: string;
      variants: Variant<{ size: 3 | 5 }>[];
    }
  | {
      kind: "scan";
      id: string;
      family: string;
      title: string;
      why: string;
      preset: string;
      // Scan for changes: its range, as the preset suggests, at these
      // samples and bisections, with rechecks and critical points on.
      variants: Variant<{ samples: number; depth: number }>[];
    };

export const spatialPreset = (name: string) => {
  const p = spatialPresets.find((p) => p.name === name);
  if (!p) throw new Error(`No 3D preset named ${name}`);
  return p;
};
export const tesseractPreset = (name: string) => {
  const p = tesseractPresets.find((p) => p.name === name);
  if (!p) throw new Error(`No 4D preset named ${name}`);
  return p;
};

const same = <C>(c: C) => c;
// A grid of about k times the cells, within that cap.
const cells = (k: number) => (c: SpatialConfig) => {
  const s = c.surface;
  const cap = Math.round(14400 * k);
  const u = Math.round(s.uSamples * Math.sqrt(k));
  return {
    ...c,
    surface: { ...s, uSamples: u, vSamples: Math.floor(cap / u) },
  };
};

export const fixtures: Fixture[] = [
  {
    kind: "spatial",
    id: "lorenz",
    family: "Spatial curves",
    title: "Lorenz's two wings",
    why: "an integrated path at the 2,400-sample ceiling; refinement cannot add points to it",
    preset: "Lorenz's two wings",
    variants: [
      { label: "2,400 samples", caps: {}, edit: same },
      {
        label: "3,600 samples",
        caps: { caps: { curveSamples: 3600 } },
        edit: (c) => ({ ...c, samples: 3600 }),
      },
      {
        label: "4,800 samples",
        caps: { caps: { curveSamples: 4800 } },
        edit: (c) => ({ ...c, samples: 4800 }),
      },
    ],
    seek: {
      label: "time span",
      at: (c, p) => (c.field.max = 30 * (0.5 + 0.5 * p)),
    },
  },
  {
    kind: "spatial",
    id: "rossler",
    family: "Spatial curves",
    title: "A ribbon along Rössler's band",
    why: "a framed ribbon mesh on an integrated path at the sample ceiling",
    preset: "A ribbon along Rössler's band",
    variants: [
      { label: "2,400 samples", caps: {}, edit: same },
      {
        label: "3,600 samples",
        caps: { caps: { curveSamples: 3600 } },
        edit: (c) => ({ ...c, samples: 3600 }),
      },
      {
        label: "4,800 samples",
        caps: { caps: { curveSamples: 4800 } },
        edit: (c) => ({ ...c, samples: 4800 }),
      },
    ],
  },
  {
    kind: "spatial",
    id: "focal",
    family: "Surfaces",
    title: "The whole focal surface of an ellipsoid",
    why: "a surface at the 14,400-cell ceiling, its focal sheets cusped",
    preset: "The whole focal surface of an ellipsoid",
    variants: [
      { label: "120 × 120", caps: {}, edit: same },
      {
        label: "147 × 146 (1.5×)",
        caps: { caps: { surfaceCells: 21600 } },
        edit: cells(1.5),
      },
      {
        label: "170 × 169 (2×)",
        caps: { caps: { surfaceCells: 28800 } },
        edit: cells(2),
      },
    ],
  },
  {
    kind: "spatial",
    id: "fan",
    family: "Travelers",
    title: "A torus woven from one point",
    why: "a geodesic fan at the 32-thread ceiling",
    preset: "A torus woven from one point",
    variants: [
      { label: "32 threads", caps: {}, edit: same },
      {
        label: "48 threads",
        caps: { caps: { threads: 48 } },
        edit: (c) => ({
          ...c,
          surface: {
            ...c.surface,
            geodesics: { ...c.surface.geodesics!, count: 48 },
          },
        }),
      },
      {
        label: "64 threads",
        caps: { caps: { threads: 64 } },
        edit: (c) => ({
          ...c,
          surface: {
            ...c.surface,
            geodesics: { ...c.surface.geodesics!, count: 64 },
          },
        }),
      },
    ],
    seek: {
      label: "direction",
      at: (c, p) => (c.surface.geodesics!.direction = 90 * p),
    },
  },
  {
    kind: "spatial",
    id: "long-fan",
    family: "Travelers",
    title: "The torus fan, 20 times as long",
    why: "32 threads at the 200,000-point ceiling run out of steps",
    preset: "A torus woven from one point",
    variants: [200000, 300000, 400000].map((steps, i) => ({
      label: `${steps.toLocaleString("en-US")} steps`,
      caps: i ? { caps: { geodesicSteps: steps } } : {},
      edit: (c) => ({
        ...c,
        surface: {
          ...c.surface,
          geodesics: {
            ...c.surface.geodesics!,
            samples: 6249,
            length: 20 * c.surface.geodesics!.length,
          },
        },
      }),
    })),
  },
  {
    kind: "spatial",
    id: "tanglecube",
    family: "Implicit geometry",
    title: "The tanglecube",
    why: "a level set at the largest grid its cube box admits (64³), then 73³ and 80³; at 73³ its level scrub needs more than 200,000 triangles",
    preset: "The tanglecube",
    variants: [
      {
        label: "64³",
        caps: {},
        edit: (c) => ({ ...c, implicit: { ...c.implicit, cells: 64 } }),
      },
      {
        label: "73³ (grid 1.5×, 300,000 triangles)",
        caps: { caps: { implicitGrid: 393216, triangles: 300000 } },
        edit: (c) => ({ ...c, implicit: { ...c.implicit, cells: 73 } }),
      },
      {
        label: "80³ (grid 2×, 400,000 triangles)",
        caps: { caps: { implicitGrid: 524288, triangles: 400000 } },
        edit: (c) => ({ ...c, implicit: { ...c.implicit, cells: 80 } }),
      },
    ],
    seek: {
      label: "level",
      at: (c, p) => (c.implicit.level = -11.8 + 6 * p),
    },
  },
  {
    kind: "spatial",
    id: "klein",
    family: "Implicit geometry",
    title: "A Klein bottle in twenty-four slices",
    why: "refined crossings with the 24-section ceiling",
    preset: "A Klein bottle in twenty-four slices",
    variants: [
      { label: "24 sections", caps: {}, edit: same },
      {
        label: "36 sections",
        caps: { caps: { sections: 36 } },
        edit: (c) => ({
          ...c,
          implicit: {
            ...c.implicit,
            sections: { ...c.implicit.sections, count: 36 },
          },
        }),
      },
      {
        label: "48 sections",
        caps: { caps: { sections: 48 } },
        edit: (c) => ({
          ...c,
          implicit: {
            ...c.implicit,
            sections: { ...c.implicit.sections, count: 48 },
          },
        }),
      },
    ],
  },
  {
    kind: "atlas",
    id: "klein-atlas",
    family: "Atlases",
    title: "Atlas of the Klein bottle's slices",
    why: "refused at both sizes by the 2,000,000 section-cell reservation",
    notebook: "spatial",
    preset: "A Klein bottle in twenty-four slices",
    variants: [
      { label: "3 × 3", caps: {}, edit: () => ({ size: 3 }) },
      { label: "5 × 5", caps: {}, edit: () => ({ size: 5 }) },
    ],
  },
  {
    kind: "atlas",
    id: "root-atlas",
    family: "Atlases",
    title: "Atlas of a ripple that grazes zero",
    why: "refused at 5 × 5: 1,703,936 points reserved for about 252,000 drawn",
    notebook: "tesseract",
    preset: "A ripple that grazes zero",
    variants: [
      { label: "3 × 3", caps: {}, edit: () => ({ size: 3 }) },
      { label: "5 × 5", caps: {}, edit: () => ({ size: 5 }) },
    ],
  },
  {
    kind: "scan",
    id: "scan",
    family: "Event search",
    title: "Scan for changes on a gyroid",
    why: "panel defaults, then the most samples and bisections (65, 12)",
    preset: "A gyroid, cut open",
    variants: [
      {
        label: "17 samples, 5 bisections",
        caps: {},
        edit: () => ({ samples: 17, depth: 5 }),
      },
      {
        label: "65 samples, 12 bisections",
        caps: {},
        edit: () => ({ samples: 65, depth: 12 }),
      },
    ],
  },
  {
    kind: "spatial",
    id: "deltoid",
    family: "Receivers",
    title: "A deltoid of light beneath a monkey saddle",
    why: "960 bins; refinement 3 runs out of cells and its traces outgrow their 16 MiB",
    preset: "A deltoid of light beneath a monkey saddle",
    variants: [
      { label: "refine 2", caps: {}, edit: same },
      {
        label: "refine 3",
        caps: {},
        edit: (c) => ({
          ...c,
          rays: { ...c.rays, receiver: { ...c.rays.receiver, refine: 3 } },
        }),
      },
      {
        label: "refine 3, caches and cells 1.5×",
        caps: {
          caps: {
            receiverCells: 786432,
            traceBytes: 24 << 20,
            landingBytes: 12 << 20,
            queueBytes: 12 << 20,
          },
        },
        edit: (c) => ({
          ...c,
          rays: { ...c.rays, receiver: { ...c.rays.receiver, refine: 3 } },
        }),
      },
      {
        label: "refine 3, caches and cells 2×",
        caps: {
          caps: {
            receiverCells: 1 << 20,
            traceBytes: 32 << 20,
            landingBytes: 16 << 20,
            queueBytes: 16 << 20,
          },
        },
        edit: (c) => ({
          ...c,
          rays: { ...c.rays, receiver: { ...c.rays.receiver, refine: 3 } },
        }),
      },
    ],
    seek: {
      label: "receiver plane dragged",
      at: (c, p) => (c.rays.receiver.at = -1.6 + 0.4 * p),
    },
  },
  {
    kind: "tesseract",
    id: "bouquet",
    family: "4D weave",
    title: "A Lissajous path, a woven bouquet",
    why: "the paired view at its 32-fiber ceiling",
    preset: "A Lissajous path, a woven bouquet",
    variants: [
      { label: "32 fibers", caps: {}, edit: same },
      {
        label: "48 fibers",
        caps: { fibers: 48 },
        edit: (c) => ({ ...c, curves: 48 }),
      },
      {
        label: "64 fibers",
        caps: { fibers: 64 },
        edit: (c) => ({ ...c, curves: 64 }),
      },
    ],
    seek: {
      label: "zw rotation",
      at: (c, p) => (c.angles[5] += 0.5 * p),
    },
  },
  {
    kind: "tesseract",
    id: "hopf",
    family: "4D weave",
    title: "Hopf circles, flowing forever",
    why: "a stereographic weave raised to 9 latitudes × 16 fibers × 256 samples, the most it admits",
    preset: "Hopf circles, flowing forever",
    variants: [
      { label: "preset (3 × 12 × 192)", caps: {}, edit: same },
      {
        label: "9 × 16 × 256",
        caps: {},
        edit: (c) => ({ ...c, count: 9, curves: 16, samples: 256 }),
      },
    ],
    seek: {
      label: "zw rotation",
      at: (c, p) => (c.angles[5] += 0.5 * p),
    },
  },
  {
    kind: "tesseract",
    id: "ripple",
    family: "4D roots",
    title: "A ripple that grazes zero",
    why: "a root journey at 2,048 intervals; 4,096 needs 82,135 points, past 65,536",
    preset: "A ripple that grazes zero",
    variants: [
      { label: "2,048 intervals", caps: {}, edit: same },
      {
        label: "4,096 intervals",
        caps: {},
        edit: (c) => ({ ...c, samples: 4096 }),
        refusedOnMain: true,
      },
      {
        label: "4,096 intervals, 98,304 points",
        caps: { points: 98304 },
        edit: (c) => ({ ...c, samples: 4096 }),
      },
      {
        label: "4,096 intervals, 131,072 points",
        caps: { points: 131072 },
        edit: (c) => ({ ...c, samples: 4096 }),
      },
    ],
    seek: {
      label: "trace",
      at: (c, p) => (c.root!.trace = p),
    },
  },
];

// An atlas's requests and what the shipped estimator reserves for them.
export function atlasWork(
  f: Extract<Fixture, { kind: "atlas" }>,
  size: 3 | 5,
): { previews: object[]; inspection: object; reserved: string } {
  if (f.notebook === "spatial") {
    const c = spatialPreset(f.preset).config;
    const b = spatialAtlasBudget(c, size, { usesA: true });
    const preview = spatialPreviewConfig(c, size);
    return {
      previews: Array.from({ length: size * size }, () => ({
        action: "spatial",
        spatial: preview,
      })),
      inspection: { action: "spatial", spatial: c },
      reserved: `sections ${Math.round(b.sections / 2e4)}%, grid ${Math.round(b.grid / 4e3)}%${b.error ? " (refused)" : ""}`,
    };
  }
  const c = tesseractPreset(f.preset).config;
  const b = tesseractAtlasBudget(c, size);
  const preview = tesseractPreviewConfig(c, size);
  return {
    previews: Array.from({ length: size * size }, () => ({
      action: "tesseract",
      tesseract: preview,
    })),
    inspection: { action: "tesseract", tesseract: c },
    reserved: `points ${Math.round(b.points / 1e4)}%${b.error ? " (refused)" : ""}`,
  };
}

// A small study an edit sends while a large request runs: the edit waits
// for all of it, since the worker cannot stop a call in flight.
export const editProbe: SpatialConfig = {
  ...spatialPresets[0].config,
  samples: 240,
};
