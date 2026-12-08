// Admission of studies drawn together (#590, from #587): an engraving's
// members are admitted by Go's work estimates (engine.Work),
// summed within engine.MaxFamilyWork, and an atlas's variants within one
// study's engine.MaxWork; their storage by estimates calibrated against what
// every preset's members actually carry. A long engraving shows its
// progress. The engine is the real WebAssembly one, run in Node, and
// the schedulers are the notebooks' own.
import { expect, test, type Page } from "@playwright/test";
import { deflateRawSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { runInThisContext } from "node:vm";
import { restore } from "../web/lifted";
import { admitsAll } from "./helpers";
import { EngineError, type WorkEstimate } from "../web/engine-client";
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
import { describeProgress, predictsWait } from "../web/engraving-progress";
import { stoppedNote } from "../web/refinement";
import { applyTracks, targetValue } from "../web/animation";
import { presetStudy, type PlanarStudy } from "../web/planar-link";
import { presets } from "../web/presets";
import {
  SpatialFamily,
  spatialFamilyBudget,
  spatialFamilyDefaults,
  spatialFamilyNumbers,
  spatialFamilyTargets,
  type SpatialFamilySettings,
} from "../web/spatial/family";
import { presetStudy as spatialPresetStudy } from "../web/spatial/link";
import { spatialPresets } from "../web/spatial/presets";
import type { SpatialConfig } from "../web/spatial/types";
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
    return reply as WorkEstimate;
  },
};
// The 3D notebook's.
const spatialEngine = {
  async computeSpatial(config: SpatialConfig) {
    const reply = go.spatial(JSON.stringify(config));
    if (typeof reply === "string") {
      const { error, field } = JSON.parse(reply);
      throw new EngineError(error, field);
    }
    const result = JSON.parse(reply.json);
    result.mesh = reply.mesh;
    restore(result, reply.lifted);
    return { config, result };
  },
};
// A k-term harmonic sum.
const harmonic = (fn: string, k: number, shift: number) =>
  Array.from(
    { length: k },
    (_, j) =>
      `${(1 / (j + 1)).toFixed(3)}*${fn}(${j + 1}*t+${(shift * (j + 1)).toFixed(2)})`,
  ).join("+");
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
test("engravings open within a family's work, and over it are refused whole", async () => {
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
  // A 40-term harmonic sum's diacaustic on its pedal, 4,096 samples a
  // member: each is over half one study's work, 14 are within a family's,
  // and 15 are refused before any computes.
  const heavy = titled("Through a parabola");
  Object.assign(heavy.config, { kind: "diacaustic", input: "pedal" });
  Object.assign(heavy.config.curve, {
    x: harmonic("cos", 40, 0.1),
    y: harmonic("sin", 40, 0.2),
    a: 1,
  });
  heavy.config.samples = 4096;
  heavy.config.lines = 35;
  const { work, max, family } = await engine.work([heavy.config], heavy.bounds);
  expect(work[0]).toBeLessThan(max);
  expect(14 * work[0]).toBeLessThan(family);
  expect(15 * work[0]).toBeGreaterThan(family);
  expect(await opened(heavy, 15)).toEqual({ error: familyWorkLimit });
  expect(await opened(heavy, 14)).toEqual({ long: true });
});
// Whether a costly family is refused, or computes its first member.
const opened = (study: PlanarStudy, count: number) =>
  settle<{ error?: string; long?: boolean }>((done) => {
    const family = new PlanarFamily(
      {
        ...engine,
        compute: () => {
          done({ long: family.state.progress.long });
          return new Promise(() => {});
        },
      },
      (state) => {
        if (state.error) done({ error: state.error });
      },
    );
    family.generate(study, {
      ...familyDefaults(study.config, "sourceX"),
      enabled: true,
      count,
    });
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

const engraveSpatial = (
  config: SpatialConfig,
  settings: SpatialFamilySettings,
  observed: typeof spatialEngine = spatialEngine,
) =>
  settle<SpatialFamily["state"]>((done) => {
    const family = new SpatialFamily(observed, (state) => {
      if (state.error || (state.members.length && !state.pending)) done(state);
    });
    family.generate(config, settings);
  });
// A knot's orthotomic, refined and framed.
const refinedKnot = (): SpatialConfig => {
  const p = spatialPresets.find((p) => p.config.format === "torus")!;
  const { shadow: _, ...config } = structuredClone(p.config);
  return {
    ...config,
    construction: "orthotomic",
    input: "base",
    samples: 960,
    adaptive: true,
    adaptiveFrame: true,
  };
};

// A 3D engraving is bounded by the geometry it keeps, not by the worst case
// refinement might reach: a refined knot's 32 members, refused past 14
// before, open.
test("a refined 3D engraving opens whole", async () => {
  test.slow();
  const knot = refinedKnot();
  const f = spatialFamilyDefaults(knot, "tube");
  expect(f.count).toBe(16);
  const state = await engraveSpatial(knot, { ...f, enabled: true, count: 32 });
  expect(state.error).toBeUndefined();
  expect(state.members.filter((m) => m.frame)).toHaveLength(32);
  // As many as the geometry limit admits, where 16 are over it.
  const dense = { ...knot, samples: 4800 };
  const fewer = spatialFamilyDefaults(dense, "tube");
  expect(fewer.count).toBeLessThan(16);
  expect(spatialFamilyBudget(dense, fewer).error).toBeUndefined();
  expect(
    spatialFamilyBudget(dense, { ...fewer, count: fewer.count + 1 }).error,
  ).toMatch(/geometry limit/);
});

// A long engraving says how long: before any member is done, when Go's
// estimate predicts a wait, and then from the members done. A short wait is
// not worth saying.
test("an engraving's progress predicts its wait", () => {
  const members = (done: number, total = 14) =>
    Array.from({ length: total }, (_, i) =>
      i < done ? (i % 2 ? { error: "no" } : { frame: {} }) : {},
    );
  const read = (done: number, seconds: number, long = false, total = 14) => {
    const p = describeProgress(members(done, total), {
      computed: done,
      seconds,
      long,
    });
    return [p.done, p.member, p.wait];
  };
  expect(read(0, 0)).toEqual([0, "Member 1 of 14", ""]);
  expect(read(0, 0, true)).toEqual([
    0,
    "Member 1 of 14",
    "this may take a while",
  ]);
  // 2 s a member, 12 to go; then measured quick, whatever was predicted.
  expect(read(2, 4, true)[2]).toBe("about 25 s left");
  expect(read(2, 0.5, true)[2]).toBe("");
  expect(read(13, 13 * 4.9)[2]).toBe("");
  expect(read(13, 13 * 5)).toEqual([13, "Member 14 of 14", "about 5 s left"]);
  expect(read(4, 4 * 5.5)[2]).toBe("about 55 s left");
  expect(read(4, 4 * 5.6)[2]).toBe("about 1 min left");
  expect(read(4, 4 * 9)[2]).toBe("about 2 min left");
  // Equal members share one calculation, which still counts once.
  expect(
    describeProgress(members(4), { computed: 2, seconds: 6, long: false }).wait,
  ).toBe("about 30 s left");
  expect(read(14, 100)[2]).toBe("");
  expect(read(0, 0, true, 0)).toEqual([0, "", "this may take a while"]);

  // Refinement's cost is not estimated, so a refined family says so sooner.
  expect(predictsWait([20, 20], 160, false)).toBe(false);
  expect(predictsWait([20, 21], 160, false)).toBe(true);
  expect(predictsWait([5, 5], 160, true)).toBe(false);
  expect(predictsWait([5, 6], 160, true)).toBe(true);

  const stopped = {
    frame: { result: { adaptive: { base: { stopped: true } } } },
  };
  const whole = { frame: { result: { adaptive: { base: {}, family: [{}] } } } };
  expect(stoppedNote([whole, {}, stopped])).toBe(
    "Refinement stopped early in 1 of 3 members, at the engine's work limit.",
  );
  expect(stoppedNote([whole, {}])).toBe(false);
});

// Both schedulers time each member, let one run for minutes, and
// drop one that has run over a second when its family is replaced, so the
// new family never waits for it. A quick one is left to finish.
for (const notebook of ["2D", "3D"] as const)
  test(`a ${notebook} engraving replaced mid-member starts over at once`, async () => {
    const made: {
      asked: { resolve: (v: any) => void; reject: (e: Error) => void }[];
      options: any[];
      settled: Promise<any>[];
      disposed: boolean;
    }[] = [];
    const make = () => {
      const e = {
        asked: [],
        options: [],
        settled: [],
        disposed: false,
      } as (typeof made)[0];
      made.push(e);
      const ask = (options: any) => {
        const reply = new Promise<any>((resolve, reject) => {
          e.options.push(options);
          e.asked.push({ resolve, reject });
        });
        e.settled.push(reply);
        return reply;
      };
      return {
        // As the worker answers, after what it was asked before.
        work: async (configs: unknown[]) => {
          await Promise.allSettled(e.settled);
          if (e.disposed) throw new Error("engine closed");
          return admitsAll(configs);
        },
        compute: (_c: any, _b: any, options: any) => ask(options),
        computeSpatial: (_c: any, options: any) => ask(options),
        dispose: () => {
          e.disposed = true;
          // As EngineClient.dispose rejects what it was asked.
          for (const a of e.asked) a.reject(new Error("engine closed"));
        },
      };
    };
    const states: { error?: string }[] = [];
    let family: PlanarFamily | SpatialFamily;
    let generate: () => void;
    if (notebook === "2D") {
      const study = titled("Through a parabola");
      const f = { ...familyDefaults(study.config, "sourceX"), count: 3 };
      const scheduler = new PlanarFamily(make(), (s) => states.push(s), make);
      generate = () => scheduler.generate(study, { ...f, enabled: true });
      family = scheduler;
    } else {
      const knot = refinedKnot();
      const f = { ...spatialFamilyDefaults(knot, "tube"), count: 3 };
      const scheduler = new SpatialFamily(make(), (s) => states.push(s), make);
      generate = () => scheduler.generate(knot, { ...f, enabled: true });
      family = scheduler;
    }
    const tick = () => new Promise((r) => setTimeout(r, 20));
    generate();
    await tick();
    expect(made[0].asked).toHaveLength(1);
    expect(made[0].options[0]).toMatchObject({ limit: 300000 });
    // Replaced at once: the member finishes first, its reply ignored.
    generate();
    await tick();
    expect(made).toHaveLength(1);
    expect(made[0].asked).toHaveLength(1);
    made[0].asked[0].reject(new EngineError("refused"));
    await tick();
    expect(made[0].asked).toHaveLength(2);
    expect(family.state.members.some((m) => m.error)).toBe(false);
    // A member's refusal is timed and leaves the rest to follow.
    await new Promise((r) => setTimeout(r, 150));
    made[0].asked[1].reject(new EngineError("refused"));
    await tick();
    expect(family.state.progress.computed).toBe(1);
    expect(family.state.progress.seconds).toBeGreaterThan(0.1);
    expect(family.state.progress.seconds).toBeLessThan(5);
    // Replaced after a second, by a new engine at once.
    await new Promise((r) => setTimeout(r, 1100));
    generate();
    await tick();
    expect(made).toHaveLength(2);
    expect(made[0].disposed).toBe(true);
    expect(made[1].asked).toHaveLength(1);
    expect(family.state.progress.computed).toBe(0);
    expect(family.state.pending).toBe(true);
    expect(states.some((s) => s.error)).toBe(false);
    // Replaced within its first second, a member still going at a second is
    // dropped then, and the new family starts without another edit.
    generate();
    await tick();
    expect(made).toHaveLength(2);
    await expect.poll(() => made.length, { timeout: 5000 }).toBe(3);
    await expect.poll(() => made[2].asked.length).toBe(1);
    expect(made[1].disposed).toBe(true);
    expect(family.state.pending).toBe(true);
    expect(states.some((s) => s.error)).toBe(false);
    // A current member is left to run.
    await new Promise((r) => setTimeout(r, 1300));
    expect(made).toHaveLength(3);
    // Ended, it starts no more.
    generate();
    await tick();
    expect(made).toHaveLength(4);
    family.dispose();
    await new Promise((r) => setTimeout(r, 1100));
    expect(made).toHaveLength(4);
    expect(made[3].disposed).toBe(true);
  });

const openStudy = (page: Page, notebook: "2d" | "3d", study: unknown) =>
  page.goto(
    `/#s=${deflateRawSync(JSON.stringify({ v: 1, notebook, study })).toString("base64url")}`,
  );

// A long engraving says so over the drawing and in its panel, outside the
// live region, and how to stop it; reducing it finishes soon.
test("a long engraving shows its progress and the wait left", async ({
  page,
}) => {
  test.slow();
  const study = titled("Through a parabola");
  Object.assign(study.config, {
    kind: "diacaustic",
    input: "pedal",
    samples: 1000,
    lines: 35,
    adaptive: true,
  });
  Object.assign(study.config.curve, {
    x: harmonic("cos", 10, 0.1),
    y: harmonic("sin", 10, 0.2),
    a: 1,
  });
  study.family = {
    ...familyDefaults(study.config, "sourceX"),
    enabled: true,
    count: 16,
  };
  await openStudy(page, "2d", study);
  const panel = page.getByLabel("Finite engraving settings", { exact: true });
  const progress = page.locator(".plot-wrap .engraving-progress");
  await expect(progress).toContainText("this may take a while");
  await expect(progress).toContainText(/about (\d+ s|\d min) left/, {
    timeout: 60000,
  });
  await expect(progress).toContainText(/member \d+ of 16…/);
  await expect(panel).toContainText(
    /Calculating family… Member \d+ of 16, about (\d+ s|\d min) left\. Turn off Finite engraving to stop\./,
  );
  await expect(panel.getByRole("status")).toHaveText("Calculating family…");
  const bar = progress.getByRole("progressbar", { name: "Engraving progress" });
  const at = async () => Number(await bar.getAttribute("value"));
  const first = await at();
  expect(first).toBeGreaterThan(0);
  await expect.poll(at, { timeout: 60000 }).toBeGreaterThan(first);
  // The drawing's exports hold the artwork alone.
  expect(await page.locator("#artwork .engraving-progress").count()).toBe(0);
  await panel.getByLabel("Family members", { exact: true }).fill("2");
  await expect(
    panel.getByText("2 of 2 members available.", { exact: true }),
  ).toBeVisible({ timeout: 60000 });
  await expect(progress).toHaveCount(0);
  await expect(panel).not.toContainText("Turn off Finite engraving");
});

// A 3D engraving shows its progress over the source study it keeps drawn.
test("a 3D engraving shows its progress over its source", async ({ page }) => {
  test.slow();
  const study = spatialPresetStudy(0);
  const sum = (fn: string) => Array(140).fill(`${fn}(t)`).join("+");
  study.config = {
    ...refinedKnot(),
    format: "parametric",
    construction: "inversion",
    samples: 2400,
    inversion: {
      ...study.config.inversion,
      input: "base",
      center: { x: 0.3, y: 0.2, z: 2.5 },
    },
    curve: {
      x: `a*cos(5*t)+0.01*(${sum("sin")})`,
      y: `sin(7*t)+0.01*(${sum("cos")})`,
      z: `cos(3*t)+0.01*(${sum("sin")})`,
      min: 0,
      max: 6,
      a: 1,
    },
  };
  study.family = {
    ...spatialFamilyDefaults(study.config, "a"),
    enabled: true,
    count: 12,
  };
  await openStudy(page, "3d", study);
  const panel = page.getByLabel("Spatial finite engraving settings");
  const progress = page.locator(".cell-drawing .engraving-progress");
  await expect(progress).toContainText(/Calculating member \d+ of 12…/);
  await expect(progress).toContainText(/about \d+ s left/, { timeout: 30000 });
  await expect(panel).toContainText("Turn off Finite engraving to stop.");
  // Turned off, it stops at once and the source stays.
  await panel.getByLabel("Finite engraving", { exact: true }).uncheck();
  await expect(progress).toHaveCount(0);
  await panel.getByLabel("Finite engraving", { exact: true }).check();
  await panel.getByLabel("Family members", { exact: true }).fill("2");
  await expect(
    panel.getByText("2 of 2 members available.", { exact: true }),
  ).toBeVisible({ timeout: 60000 });
  await expect(progress).toHaveCount(0);
});
