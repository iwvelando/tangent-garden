// Admission of 2D studies drawn together (#590, from #587): an engraving's
// members and an atlas's variants are admitted by Go's work estimates
// (engine.Work), summed within one study's engine.MaxWork, and their
// storage by estimates calibrated against what every preset's members
// actually carry. The engine is the real WebAssembly one, run in Node, and
// the schedulers are the notebooks' own.
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { runInThisContext } from "node:vm";
import { restore } from "../web/lifted";
import { EngineError } from "../web/engine-client";
import {
  familyBudget,
  familyDefaults,
  familyTargets,
  familyValues,
  familyWorkLimit,
  memberNumbers,
  numericEntries,
  PlanarFamily,
  type FamilySettings,
} from "../web/planar-family";
import {
  atlasDefaults,
  atlasPairs,
  atlasWorkLimit,
  ParameterAtlas,
} from "../web/atlas";
import { applyTracks, targetValue } from "../web/animation";
import { presetStudy, type PlanarStudy } from "../web/planar-link";
import { presets } from "../web/presets";
import {
  spatialFamilyBudget,
  spatialFamilyDefaults,
  spatialFamilyNumbers,
  spatialFamilyTargets,
} from "../web/spatial/family";
import { spatialPresets } from "../web/spatial/presets";
import type { Config, Frame } from "../web/types";

type Go = {
  compute: (json: string) => any;
  work: (json: string) => string;
  scalars: (json: string) => string;
  spatial: (json: string) => any;
};
let go: Go;
test.beforeAll(async () => {
  runInThisContext(readFileSync("public/wasm_exec.js", "utf8"));
  const runtime = new (globalThis as any).Go();
  const { instance } = await WebAssembly.instantiate(
    readFileSync("public/engine.wasm"),
    runtime.importObject,
  );
  void runtime.run(instance);
  const g = globalThis as any;
  go = {
    compute: g.tangentGardenCompute,
    work: g.tangentGardenWork,
    scalars: g.tangentGardenScalars,
    spatial: g.tangentGardenSpatial,
  };
});

// A study as the worker sends it: its bounds resolved.
function prepared(config: Config, bounds?: PlanarStudy["bounds"]): Config {
  const c = structuredClone(config);
  if (bounds) {
    const { values } = JSON.parse(
      go.scalars(JSON.stringify([bounds.min, bounds.max])),
    );
    [c.curve.min, c.curve.max] = values;
  }
  return c;
}
// The notebook's engine, answered by the same WebAssembly in Node.
const engine = {
  async compute(
    config: Config,
    bounds?: PlanarStudy["bounds"],
    options: { diagnostics?: boolean } = {},
  ): Promise<Frame> {
    const c = prepared(config, bounds);
    const raw = go.compute(
      JSON.stringify({
        ...c,
        ...(options.diagnostics && { diagnostics: true }),
      }),
    );
    const reply =
      typeof raw === "string"
        ? JSON.parse(raw)
        : restore(JSON.parse(raw.json), raw.lifted);
    if (reply.error) throw new EngineError(reply.error, reply.field);
    return { result: reply, config: c };
  },
  async work(configs: Config[], bounds?: PlanarStudy["bounds"]) {
    const reply = JSON.parse(
      go.work(JSON.stringify(configs.map((c) => prepared(c, bounds)))),
    );
    if (reply.error) throw new EngineError(reply.error);
    return reply as { work: number[]; max: number };
  },
};
const titled = (title: string) => {
  const index = presets.findIndex((p) => p.title === title);
  expect(index, title).toBeGreaterThanOrEqual(0);
  return presetStudy(index);
};
// A family scheduler's or an atlas's settled state.
const settle = <S extends { pending?: boolean; queued?: number }>(
  run: (done: (state: S) => void) => void,
) => new Promise<S>((resolve) => run(resolve));

async function engrave(study: PlanarStudy, settings: FamilySettings) {
  return settle<PlanarFamily["state"]>((done) => {
    const family = new PlanarFamily(engine, (state) => {
      if (state.error || (state.members.length && !state.pending)) done(state);
    });
    family.generate(study, settings);
  });
}

// Every preset that offers an engraving, at three of its default members,
// as it opens, refined and framed, with and without diagnostics: no member
// carries more numbers than its estimate. Each member's estimate is
// calibrated: within four times what it carries as it opens, where the old
// estimate reserved up to 49 times.
test("an engraving's storage estimate covers what every preset's members carry", () => {
  test.slow();
  let checked = 0;
  for (const p of presets) {
    if (!familyTargets(p.config).length || p.config.curve.format === "implicit")
      continue;
    const f = { ...familyDefaults(p.config), enabled: true };
    const values = familyValues(f, targetValue(p.config, f.target, 0.8));
    const modes = p.config.adaptive
      ? [p.config]
      : [
          p.config,
          { ...p.config, adaptive: true },
          { ...p.config, adaptive: true, adaptiveFrame: true },
        ];
    for (const config of modes)
      for (const i of [0, values.length >> 1, values.length - 1]) {
        const member = applyTracks(
          config,
          [{ target: f.target, from: values[i], to: values[i] }],
          0,
          1,
        ).config;
        for (const diagnostics of [false, true]) {
          const raw = go.compute(
            JSON.stringify({ ...member, ...(diagnostics && { diagnostics }) }),
          );
          const result = restore(JSON.parse(raw.json), raw.lifted);
          const carried = numericEntries(result);
          const estimate = memberNumbers(config, diagnostics);
          const name = `${p.title} (${config.adaptive ? (config.adaptiveFrame ? "framed" : "refined") : "plain"}${diagnostics ? ", diagnostics" : ""})`;
          expect(estimate, name).toBeGreaterThanOrEqual(carried);
          if (config === p.config && !diagnostics)
            expect(estimate, name).toBeLessThan(4 * carried);
          checked++;
        }
      }
  }
  expect(checked).toBeGreaterThan(300);
});

test("a 3D engraving's storage estimate covers what every preset's members carry", () => {
  test.slow();
  let checked = 0;
  for (const p of spatialPresets) {
    if (!spatialFamilyTargets(p.config).length) continue;
    const modes =
      p.config.format === "surface" || p.config.adaptive
        ? [p.config]
        : [
            p.config,
            { ...p.config, adaptive: true },
            { ...p.config, adaptive: true, adaptiveFrame: true },
          ];
    for (const config of modes) {
      const f = { ...spatialFamilyDefaults(config), enabled: true };
      const field = { surfaceA: "a", surfaceB: "b", surfaceC: "c" }[
        f.target as string
      ] as "a" | "b" | "c" | undefined;
      const current = field
        ? config.surface[field]
        : f.target === "a"
          ? config.curve.a
          : config[f.target as "radius" | "tube"];
      const values = familyValues(f, current);
      const one = spatialFamilyBudget(config, { ...f, count: 2, width: 1 });
      for (const i of [0, values.length >> 1, values.length - 1]) {
        const member = structuredClone(config);
        if (field) member.surface[field] = values[i];
        else if (f.target === "a") member.curve.a = values[i];
        else member[f.target as "radius" | "tube"] = values[i];
        const reply = go.spatial(JSON.stringify(member));
        const result = JSON.parse(reply.json);
        result.mesh = reply.mesh;
        if (reply.implicit) Object.assign(result.implicit, reply.implicit);
        restore(result, reply.lifted);
        const carried = spatialFamilyNumbers(result);
        expect(one.numbers / 2, p.name).toBeGreaterThanOrEqual(carried);
        // Calibrated: within five times what a member carries as it opens
        // (a helicoid draws one sheet of the four reserved).
        if (config === p.config)
          expect(one.numbers / 2, p.name).toBeLessThan(5 * carried);
        checked++;
      }
    }
  }
  expect(checked).toBeGreaterThan(80);
});

// #587's engravings the old estimate refused, though the phone computed
// them in at most 1.5 s, now open whole; and every preset's engraving at
// 32 members keeps a quarter of one study's work in reserve.
test("engravings open within one study's work, and over it are refused whole", async () => {
  test.slow();
  for (const [title, count] of [
    ["Rolling on an ellipse's pedal", 16],
    ["A sea urchin turned inside out", 16],
    ["An ellipse rounding into a circle", 16],
    ["A crown of cusps in a sunlit cup", 16],
    ["Lissajous √2 : 1, never closing", 32],
  ] as const) {
    const study = titled(title);
    const f = { ...familyDefaults(study.config), enabled: true, count };
    expect(familyBudget(study.config, f).error, title).toBeUndefined();
    const state = await engrave(study, f);
    expect(state.error, title).toBeUndefined();
    // Every member is drawn, but for the circle among the ellipses, whose
    // evolute is a single point.
    const unframed = state.members.filter((m) => !m.frame);
    expect(unframed.length, title).toBeLessThanOrEqual(1);
    for (const m of unframed)
      expect(m.error, title).toBe("No finite derived curve for this member.");
  }
  for (let i = 0; i < presets.length; i++) {
    const study = presetStudy(i);
    if (!familyTargets(study.config).length) continue;
    const f = { ...familyDefaults(study.config), enabled: true, count: 32 };
    const members = familyValues(
      f,
      targetValue(study.config, f.target, study.length),
    ).map(
      (v) =>
        applyTracks(
          study.config,
          [{ target: f.target, from: v, to: v }],
          0,
          study.length,
        ).config,
    );
    const { work, max } = await engine.work(members, study.bounds);
    expect(
      work.reduce((a, b) => a + b, 0),
      presets[i].title,
    ).toBeLessThanOrEqual(0.75 * max);
  }
  // Two members of a 40-term harmonic sum's diacaustic on its pedal, 4,096
  // samples each, are each admitted and together refused, before either
  // computes.
  const harmonic = (fn: string, shift: number) =>
    Array.from(
      { length: 40 },
      (_, j) =>
        `${(1 / (j + 1)).toFixed(3)}*${fn}(${j + 1}*t+${(shift * (j + 1)).toFixed(2)})`,
    ).join("+");
  const heavy = titled("Through a parabola");
  Object.assign(heavy.config, { kind: "diacaustic", input: "pedal" });
  Object.assign(heavy.config.curve, {
    x: harmonic("cos", 0.1),
    y: harmonic("sin", 0.2),
    a: 1,
  });
  heavy.config.samples = 4096;
  heavy.config.lines = 35;
  const { work, max } = await engine.work([heavy.config], heavy.bounds);
  expect(work[0]).toBeLessThan(max);
  expect(2 * work[0]).toBeGreaterThan(max);
  let computed = 0;
  const counted = {
    ...engine,
    compute: (...args: Parameters<typeof engine.compute>) => {
      computed++;
      return engine.compute(...args);
    },
  };
  const f = {
    ...familyDefaults(heavy.config, "sourceX"),
    enabled: true,
    count: 2,
  };
  const refused = await settle<PlanarFamily["state"]>((done) => {
    const family = new PlanarFamily(counted, (state) => {
      if (state.error) done(state);
    });
    family.generate(heavy, f);
  });
  expect(refused.error).toBe(familyWorkLimit);
  expect(computed).toBe(0);
});

test("atlases open within one study's work, and over it name what fits", async () => {
  test.slow();
  const atlas = (study: PlanarStudy, size: 3 | 5) =>
    settle<ParameterAtlas["state"]>((done) => {
      const scheduler = new ParameterAtlas(engine, (state) => {
        if (
          state.error ||
          (state.cells.length && state.cells.every((c) => c.frame || c.error))
        )
          done(state);
      });
      scheduler.generate(study, atlasDefaults(study.config), {
        size,
        facts: { usesA: true },
      });
    });
  for (const [title, size] of [
    ["Rolling on an ellipse's pedal", 3],
    ["Rolling on an ellipse's pedal", 5],
    ["Lissajous √2 : 1, never closing", 3],
  ] as const) {
    const state = await atlas(titled(title), size);
    expect(state.error, `${title} ${size}`).toBeUndefined();
    expect(state.cells.every((c) => c.frame)).toBe(true);
  }
  // The diacaustic of the pedal of a k-term harmonic sum at 32,768 samples,
  // whose inspection alone is about half the limit (k = 5): its 5 × 5
  // previews (1,000 samples each) do not fit beside it, its 3 × 3 previews
  // (2,000 samples) do. Heavier (k = 7), neither does.
  const harmonic = (fn: string, k: number, shift: number) =>
    Array.from(
      { length: k },
      (_, j) =>
        `${(1 / (j + 1)).toFixed(3)}*${fn}(${j + 1}*t+${(shift * (j + 1)).toFixed(2)})`,
    ).join("+");
  for (const [k, five, three] of [
    [5, atlasWorkLimit[5], undefined],
    [7, atlasWorkLimit[3], atlasWorkLimit[3]],
  ] as const) {
    const study = titled("Ellipse & its pedal");
    Object.assign(study.config, { kind: "diacaustic", input: "pedal" });
    Object.assign(study.config.curve, {
      x: harmonic("cos", k, 0.1),
      y: harmonic("sin", k, 0.2),
    });
    study.config.samples = 32768;
    study.config.adaptive = false;
    const [pole] = atlasPairs(study.config);
    expect(pole?.id, `${k} terms`).toBeDefined();
    const sum = async (size: 3 | 5) => {
      const n = size * size;
      const preview = { ...study.config, samples: size === 3 ? 2000 : 1000 };
      const { work, max } = await engine.work(
        [preview, study.config],
        study.bounds,
      );
      return (n * work[0] + work[1]) / max;
    };
    expect(await sum(5), `${k} terms, 5 × 5`).toBeGreaterThan(1);
    expect((await sum(3)) <= 1, `${k} terms, 3 × 3`).toBe(three === undefined);
    expect((await atlas(study, 5)).error, `${k} terms`).toBe(five);
    expect((await atlas(study, 3)).error, `${k} terms`).toBe(three);
  }
});

// Integration is work too: a 16-pursuer chase's 5 × 5 previews, each
// integrating every pursuer, exceed one study's work where its 3 × 3 fit.
test("an atlas of integrated paths is admitted by their integration", async () => {
  const study = titled("Seven pursuers & an evolute");
  study.config.kind = "pedal";
  study.config.input = "curve";
  study.config.samples = 1000;
  study.config.curve.pursuit.pursuers = Array.from({ length: 16 }, (_, k) => ({
    x: Math.cos((2 * Math.PI * k) / 16),
    y: Math.sin((2 * Math.PI * k) / 16),
    speed: 1,
  }));
  expect(atlasPairs(study.config).length).toBeGreaterThan(0);
  const opened = (size: 3 | 5) =>
    settle<string | undefined>((done) => {
      const atlas = new ParameterAtlas(
        {
          work: engine.work,
          compute: () => {
            done(undefined);
            return new Promise(() => {});
          },
        },
        (state) => {
          if (state.error) done(state.error);
        },
      );
      atlas.generate(study, atlasDefaults(study.config), { size });
    });
  expect(await opened(5)).toBe(atlasWorkLimit[5]);
  expect(await opened(3)).toBeUndefined();
});
