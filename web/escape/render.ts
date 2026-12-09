// One view's progressive, cancelable evaluation, spread over
// a pool of workers. The interlaced levels (strides 8, 4, 2, 1) compute
// each sample once at full quality; each level is split into ranges of
// positions that the pool's workers take in turn, and the next level waits
// for the whole of this one. Each step reserves its share of the view's
// budget before it starts, so the view never spends beyond its budget. A
// newer view supersedes this one between steps: an old view's step is
// never applied after a newer view has started. A Newton-basin job
// (web/newton) runs through the same levels, pool and budget with its
// roots in place of a plane's parameter.
import type { EngineClient } from "../engine-client";
import { CONVERGED, NEWTON_MAX_SETUP, type NewtonRoot } from "../newton/model";
import {
  LEVELS,
  MAX_BUDGET,
  MAX_SETUP,
  levelCount,
  type Plane,
  type Step,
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
  // The finest stride to compute, for a playback frame; absent, every
  // level down to 1.
  finest?: number;
  // A Newton-basin job's roots (engine/newton); its plane and c are then
  // unused.
  roots?: NewtonRoot[];
};

// One step of a job, through the evaluator its job names.
function evaluate(
  client: EngineClient,
  job: Omit<Job, "budget">,
  q: {
    view: View;
    level: number;
    start: number;
    end: number;
    allowance: number;
    remaining: number;
    band?: { start: number; end: number };
  },
) {
  return job.roots
    ? client.newtonStep({ ...q, roots: job.roots, iterations: job.iterations })
    : client.escapeStep({
        ...q,
        plane: job.plane,
        c: job.c,
        iterations: job.iterations,
      });
}

// The retained numerical fields of one view, by sample index (row-major).
// 25 bytes a sample: 25 MiB for a pane's 1,048,576 samples, about 41 MiB
// for the largest movie frame (1500 × 1140). A Newton-basin view adds each
// converged sample's root ID, one byte more; it has no distance estimate,
// which stays NaN.
export type Fields = {
  class: Uint8Array;
  iterate: Int32Array;
  period: Int32Array;
  smooth: Float64Array;
  distance: Float64Array;
  root?: Uint8Array;
};

export const fieldBytes = (n: number, roots = false) =>
  n * (1 + 4 + 4 + 8 + 8 + (roots ? 1 : 0));

// A coarse view ended at the finest stride it asked for.
export type Status = "refining" | "final" | "coarse" | "stopped" | "refused";

export type PaneState = {
  generation: number;
  job: Job;
  fields: Fields;
  computed: number;
  total: number;
  // The level being computed, and the finest level complete (0 for none).
  level: number;
  complete: number;
  attempts: number;
  // The samples of each class, and of a Newton view's converged samples
  // each root's, kept as steps arrive so that nothing recounts the view.
  classes: number[];
  roots?: number[];
  status: Status;
  error?: string;
  trap: Trap | null;
  radius: number;
  version: string;
  steps: number;
  workerTimes: number[];
  started: number;
  finished?: number;
  // The first step's wait for a worker, which a superseded view's last
  // steps may hold.
  cancelWait?: number;
};

// What changed: one step's samples, a level completed, or the end.
export type Change =
  | { kind: "step"; level: number; index: Int32Array }
  | { kind: "level" }
  | { kind: "end" };

// The workers a study's views share: one fewer than the cores, leaving one
// for the page, and at most twelve. Past about twelve nothing measured got
// faster, since the page's own thread, which applies and paints every step,
// becomes the limit; each worker still holds its own WebAssembly instance
// (about 50 MB) and adds to the study's opening. A phone's pool is its cores
// less one. See docs/mathematics.md, "The worker pool".
export const POOL_CAP = 12;
export const poolSize = (cores = navigator.hardwareConcurrency || 2) =>
  Math.max(1, Math.min(POOL_CAP, cores - 1));

// Workers shared by every view: a step takes one, and gives it back.
export class Pool {
  private free: EngineClient[];
  private waiting: ((c: EngineClient) => void)[] = [];
  constructor(readonly clients: EngineClient[]) {
    this.free = [...clients];
  }
  get size() {
    return this.clients.length;
  }
  acquire(): Promise<EngineClient> {
    const c = this.free.pop();
    return c ? Promise.resolve(c) : new Promise((r) => this.waiting.push(r));
  }
  release(c: EngineClient) {
    const next = this.waiting.shift();
    if (next) next(c);
    else this.free.push(c);
  }
  dispose() {
    for (const c of this.clients) c.dispose();
  }
}

// Each step aims at about this many milliseconds of worker time; the
// allowance adapts, and the fields do not depend on it.
const stepTarget = 24;

export class Progressive {
  private generation = 0;
  private allowance = 200_000;
  state: PaneState | null = null;
  constructor(
    private pool: Pool,
    private onUpdate: (state: PaneState, change: Change) => void,
  ) {}

  dispose() {
    this.generation++;
  }

  // Starts a view, superseding the one in progress: on fields of its own,
  // or on a movie export's (owned), cleared to what new fields hold. The
  // export's encoder takes each frame before the next starts, so a frame
  // never overwrites one it still needs.
  start(job: Job, owned?: Fields) {
    const generation = ++this.generation;
    const n = job.view.width * job.view.height;
    const roots = !!job.roots;
    const state: PaneState = {
      generation,
      job,
      fields:
        owned?.class.length === n && !!owned.root === roots
          ? clearFields(owned)
          : newFields(n, roots),
      computed: 0,
      total: n,
      level: LEVELS[0],
      complete: 0,
      attempts: 0,
      // Every sample starts pending.
      classes: [n, 0, 0, 0, 0, 0],
      ...(roots && { roots: new Array<number>(256).fill(0) }),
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
    const stale = () => state.generation !== this.generation;
    const { job } = state;
    // A dynamical step finds its trap first, and a Newton step its traps,
    // and reserves for that too.
    const setup = job.roots
      ? NEWTON_MAX_SETUP
      : job.plane === "dynamical"
        ? MAX_SETUP
        : 0;
    let available = job.budget;
    let inFlight = 0;
    let wakers: (() => void)[] = [];
    const changed = () => new Promise<void>((r) => wakers.push(r));
    const wake = () => {
      const w = wakers;
      wakers = [];
      w.forEach((f) => f());
    };
    for (const level of LEVELS) {
      state.level = level;
      const count = levelCount(job.view, level);
      const chunk = Math.max(64, Math.ceil(count / (this.pool.size * 6)));
      const tasks: [number, number][] = [];
      for (let a = 0; a < count; a += chunk)
        tasks.push([a, Math.min(count, a + chunk)]);
      let stopped = false;
      let refused: string | undefined;
      const worker = async () => {
        for (;;) {
          if (stale() || stopped || refused !== undefined) return;
          const task = tasks.shift();
          if (!task) {
            // Another worker's remainder may come back.
            if (inFlight === 0) return;
            await changed();
            continue;
          }
          if (available < setup + 1) {
            tasks.unshift(task);
            if (inFlight === 0) {
              stopped = true;
              wake();
              return;
            }
            await changed();
            continue;
          }
          const reserve = Math.min(
            available,
            setup + this.allowance + job.iterations + 64,
          );
          available -= reserve;
          inFlight++;
          const client = await this.pool.acquire();
          let reply: { step: Step; prepare: number } | undefined;
          try {
            if (!stale()) {
              const asked = performance.now();
              reply = await evaluate(client, job, {
                view: job.view,
                level,
                start: task[0],
                end: task[1],
                allowance: this.allowance,
                remaining: reserve,
              });
              if (state.cancelWait === undefined)
                state.cancelWait = asked - state.started;
            }
          } catch (e) {
            refused = (e as Error).message;
          } finally {
            this.pool.release(client);
            inFlight--;
            // Workers waiting for a remainder look again, or leave.
            wake();
          }
          if (stale()) return;
          if (!reply) {
            wake();
            return;
          }
          const { step, prepare } = reply;
          available += reserve - step.attempts;
          this.apply(state, step);
          state.workerTimes.push(prepare);
          if (Number.isFinite(prepare) && prepare > 0)
            this.allowance = Math.round(
              Math.min(
                4_000_000,
                Math.max(20_000, this.allowance * (stepTarget / prepare)),
              ),
            );
          if (step.next < task[1]) tasks.unshift([step.next, task[1]]);
          this.onUpdate(state, {
            kind: "step",
            level,
            index: step.fields.index,
          });
          wake();
        }
      };
      await Promise.all(Array.from({ length: this.pool.size }, worker));
      if (stale()) return;
      if (refused !== undefined) {
        state.status = "refused";
        state.error = refused;
        return this.finish(state);
      }
      if (stopped) {
        state.status = "stopped";
        return this.finish(state);
      }
      state.complete = level;
      if (job.finest !== undefined && level <= job.finest && level > 1) {
        state.status = "coarse";
        return this.finish(state);
      }
      this.onUpdate(state, { kind: "level" });
    }
    state.status = "final";
    this.finish(state);
  }

  private apply(state: PaneState, step: Step) {
    tally(state, step);
    copyStep(state.fields, step, 0);
    state.computed += step.count;
    state.attempts += step.attempts;
    state.steps++;
    if (step.trap) state.trap = step.trap;
    state.radius = step.radius;
    state.version = step.version;
  }

  private finish(state: PaneState) {
    state.finished = performance.now();
    this.onUpdate(state, { kind: "end" });
  }
}

// Moves each of a step's samples from the class its field holds to the
// class the step gives it, and a converged sample from its root's count to
// its new root's.
function tally(state: PaneState, step: Step) {
  const f = state.fields,
    s = step.fields,
    classes = state.classes,
    roots = state.roots;
  for (let k = 0; k < step.count; k++) {
    const i = s.index[k];
    const was = f.class[i],
      now = s.class[k];
    classes[was]--;
    classes[now]++;
    if (roots && f.root && s.root) {
      if (was === CONVERGED) roots[f.root[i]]--;
      if (now === CONVERGED) roots[s.root[k]]++;
    }
  }
}

// One step's samples into fields whose first sample is index `offset`.
function copyStep(f: Fields, step: Step, offset: number) {
  const s = step.fields;
  for (let k = 0; k < step.count; k++) {
    const i = s.index[k] - offset;
    f.class[i] = s.class[k];
    f.iterate[i] = s.iterate[k];
    f.period[i] = s.period[k];
    f.smooth[i] = s.smooth[k];
    if (s.distance) f.distance[i] = s.distance[k];
    if (f.root && s.root) f.root[i] = s.root[k];
  }
}

// Fields to their state before any sample: no class, iterate, period or
// root, and no smooth count or distance.
const clearFields = (f: Fields): Fields => {
  f.class.fill(0);
  f.iterate.fill(0);
  f.period.fill(0);
  f.smooth.fill(NaN);
  f.distance.fill(NaN);
  f.root?.fill(0);
  return f;
};

export const newFields = (n: number, roots = false): Fields => ({
  class: new Uint8Array(n),
  iterate: new Int32Array(n),
  period: new Int32Array(n),
  smooth: new Float64Array(n).fill(NaN),
  distance: new Float64Array(n).fill(NaN),
  ...(roots && { root: new Uint8Array(n) }),
});

// Rows per band of a still: about a quarter of a million samples, so a
// band's fields stay near 6 MiB and progress moves often.
const bandSamples = 1 << 18;

// A still's fields, band by band of rows from the top, every sample at
// final quality: steps take whole shares of the budget, so none is cut
// short, and only the cap bounds each sample. Each band's positions are
// split among the pool's workers; `band` receives the band's fields, then
// they are dropped. Abort stops between steps. Returns the attempts spent.
export async function computeBands(o: {
  pool: Pool;
  job: Omit<Job, "budget">;
  signal: AbortSignal;
  band: (start: number, end: number, fields: Fields) => void;
  progress: (rows: number) => void;
}): Promise<number> {
  const { view } = o.job;
  const rows = Math.max(1, Math.floor(bandSamples / view.width));
  const allowance = 2_000_000;
  let attempts = 0;
  for (let top = 0; top < view.height; top += rows) {
    o.signal.throwIfAborted();
    const band = { start: top, end: Math.min(view.height, top + rows) };
    const n = (band.end - band.start) * view.width;
    const fields = newFields(n, !!o.job.roots);
    const chunk = Math.max(256, Math.ceil(n / (o.pool.size * 4)));
    const tasks: [number, number][] = [];
    for (let a = 0; a < n; a += chunk) tasks.push([a, Math.min(n, a + chunk)]);
    const offset = band.start * view.width;
    const worker = async () => {
      for (let task = tasks.shift(); task; task = tasks.shift()) {
        let start = task[0];
        while (start < task[1]) {
          o.signal.throwIfAborted();
          const client = await o.pool.acquire();
          let step: Step;
          try {
            o.signal.throwIfAborted();
            ({ step } = await evaluate(client, o.job, {
              view,
              level: 1,
              start,
              end: task[1],
              allowance,
              remaining: MAX_BUDGET,
              band,
            }));
          } finally {
            o.pool.release(client);
          }
          copyStep(fields, step, offset);
          attempts += step.attempts;
          start = step.next;
        }
      }
    };
    await Promise.all(Array.from({ length: o.pool.size }, worker));
    o.signal.throwIfAborted();
    o.band(band.start, band.end, fields);
    o.progress(band.end);
  }
  return attempts;
}

// Counts of each class among computed samples, and the pending rest.
export const classCounts = (state: PaneState) => [...state.classes];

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
