// #558 research: one pane's progressive, cancelable evaluation. A view is
// evaluated in steps, one at a time, through the worker: the interlaced
// levels (strides 8, 4, 2, 1) compute each sample once at full quality,
// coarser samples standing in for finer ones until they arrive. A newer
// view supersedes the current one between steps; an old view's step is
// never applied after a newer view has started.
import type { EngineClient } from "../engine-client";
import {
  LEVELS,
  MAX_SETUP,
  PENDING,
  type Plane,
  type Step,
  type StepRequest,
  type Trap,
  type View,
} from "./model";

export type Job = {
  plane: Plane;
  view: View;
  c: { x: number; y: number };
  iterations: number;
  // The request's aggregate budget of attempted iterations.
  budget: number;
};

// The retained numerical fields of one view, by sample index (row-major).
// 25 bytes a sample: at most 25 MiB for the 1,048,576-sample ceiling.
export type Fields = {
  class: Uint8Array;
  iterate: Int32Array;
  period: Int32Array;
  smooth: Float64Array;
  distance: Float64Array;
};

export const fieldBytes = (n: number) => n * (1 + 4 + 4 + 8 + 8);

export type Status = "refining" | "final" | "stopped" | "refused";

export type PaneState = {
  generation: number;
  job: Job;
  fields: Fields;
  // Which level each computed sample belongs to is implied by its indices;
  // computed counts the samples with their own result.
  computed: number;
  total: number;
  level: number;
  attempts: number;
  status: Status;
  error?: string;
  trap: Trap | null;
  radius: number;
  version: string;
  steps: number;
  workerTimes: number[];
  started: number;
  finished?: number;
  // How long the newest view waited for a superseded step to come back.
  cancelWait?: number;
  // The samples a step painted, for incremental drawing.
  painted?: { level: number; index: Int32Array };
};

// Each step aims at about this many milliseconds of worker time; the
// allowance adapts, and the fields do not depend on it.
const stepTarget = 24;

export class Progressive {
  private generation = 0;
  private inFlight: Promise<unknown> | null = null;
  private allowance = 200_000;
  state: PaneState | null = null;
  constructor(
    private client: EngineClient,
    private onUpdate: (state: PaneState) => void,
  ) {}

  dispose() {
    this.generation++;
  }

  // Starts a view, superseding the one in progress.
  start(job: Job) {
    const generation = ++this.generation;
    const n = job.view.width * job.view.height;
    const fields: Fields = {
      class: new Uint8Array(n),
      iterate: new Int32Array(n),
      period: new Int32Array(n),
      smooth: new Float64Array(n).fill(NaN),
      distance: new Float64Array(n).fill(NaN),
    };
    const state: PaneState = {
      generation,
      job,
      fields,
      computed: 0,
      total: n,
      level: LEVELS[0],
      attempts: 0,
      status: "refining",
      trap: null,
      radius: NaN,
      version: "",
      steps: 0,
      workerTimes: [],
      started: performance.now(),
    };
    this.state = state;
    void this.run(state);
  }

  private async run(state: PaneState) {
    const waited = this.inFlight;
    if (waited) {
      await waited.catch(() => {});
      state.cancelWait = performance.now() - state.started;
    }
    let remaining = state.job.budget;
    for (const level of LEVELS) {
      let start = 0;
      for (;;) {
        if (state.generation !== this.generation) return;
        if (state.job.plane === "dynamical" && remaining < MAX_SETUP) {
          state.status = "stopped";
          this.finish(state);
          return;
        }
        const { budget: _, ...job } = state.job;
        const q: StepRequest = {
          ...job,
          level,
          start,
          allowance: this.allowance,
          remaining,
        };
        let reply: { step: Step; prepare: number };
        const asked = this.client.escapeStep(q);
        this.inFlight = asked;
        try {
          reply = await asked;
        } catch (e) {
          if (state.generation !== this.generation) return;
          state.status = "refused";
          state.error = (e as Error).message;
          this.finish(state);
          return;
        } finally {
          if (this.inFlight === asked) this.inFlight = null;
        }
        // A superseded view's step is dropped, never applied.
        if (state.generation !== this.generation) return;
        const { step, prepare } = reply;
        this.apply(state, step, level);
        state.workerTimes.push(prepare);
        if (Number.isFinite(prepare) && prepare > 0)
          this.allowance = Math.round(
            Math.min(
              4_000_000,
              Math.max(20_000, this.allowance * (stepTarget / prepare)),
            ),
          );
        remaining -= step.attempts;
        if (step.stopped) {
          state.status = "stopped";
          this.finish(state);
          return;
        }
        if (step.done) break;
        start = step.next;
        this.onUpdate(state);
      }
      this.onUpdate(state);
    }
    state.status = "final";
    this.finish(state);
  }

  private apply(state: PaneState, step: Step, level: number) {
    const f = state.fields,
      s = step.fields;
    for (let k = 0; k < step.count; k++) {
      const i = s.index[k];
      f.class[i] = s.class[k];
      f.iterate[i] = s.iterate[k];
      f.period[i] = s.period[k];
      f.smooth[i] = s.smooth[k];
      f.distance[i] = s.distance[k];
    }
    state.computed += step.count;
    state.attempts += step.attempts;
    state.level = level;
    state.steps++;
    state.trap = step.trap;
    state.radius = step.radius;
    state.version = step.version;
    state.painted = { level, index: s.index };
  }

  private finish(state: PaneState) {
    state.finished = performance.now();
    state.painted = undefined;
    this.onUpdate(state);
  }
}

// Counts of each class among computed samples, and the pending rest.
export function classCounts(state: PaneState) {
  const counts = [0, 0, 0, 0, 0];
  const c = state.fields.class;
  for (let i = 0; i < c.length; i++) counts[c[i]]++;
  return counts;
}

export const isPending = (c: number) => c === PENDING;

// The least pixel spacing a view admits: 2¹⁰ units in the last place of
// the larger of its coordinate magnitude and 1 (engine/escape.View.Floor).
export function precisionFloor(
  center: { x: number; y: number },
  span: number,
  width: number,
  height: number,
) {
  const d = span / width;
  const m = Math.max(
    Math.abs(center.x) + (width * d) / 2,
    Math.abs(center.y) + (height * d) / 2,
    1,
  );
  // The spacing of float64 values in [2^(e−1), 2^e) containing m.
  let e = Math.floor(Math.log2(m)) + 1;
  if (2 ** (e - 1) > m) e--;
  if (2 ** e <= m) e++;
  return 1024 * 2 ** (e - 53);
}
