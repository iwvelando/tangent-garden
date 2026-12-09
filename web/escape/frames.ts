// What a progressively refined plane draws, and how a moving one asks for
// its frames: shared by the Mandelbrot and Julia panes (web/escape) and
// Newton basins (web/newton), each of which keeps one `Layers` per plane
// and one `Moving` for the plane whose picture moves.
import type { View } from "./model";
import type { Change, Job, PaneState, Progressive } from "./render";

// A drawn view, with the stride it was painted at: 1 when every sample is
// its own, else the finest complete level, interpolated between.
export type Layer = {
  canvas: HTMLCanvasElement;
  view: View;
  key: string;
  stride: number;
};

// The view refining.
type Live = Layer & {
  image: ImageData;
  gen: number;
  shown: boolean;
  dirty: boolean;
  // The stride the view stops at, and its status when last painted.
  finest?: number;
  status: string;
  // It is drawn once at least this fine: the stride of the finest view of
  // the same key and pixels already drawn beneath it.
  need: number;
};

// Paints a state's fields into an image: one step's samples, or, for a
// level or the end, the whole view at the given stride.
export type Painter = (
  image: ImageData,
  state: PaneState,
  change: Change,
  stride: number,
) => void;

// A view painted at its finest complete level, or 1 once final.
export const strideOf = (state: PaneState) =>
  state.status === "final" ? 1 : state.complete || 8;

// A view drawn on top, as the browser tests read it.
export type Drawn = {
  gen: number;
  finest?: number;
  status: string;
  stride: number;
};

function log<T>(list: T[], entry: T) {
  if (list.length >= 20_000) list.splice(0, 10_000);
  list.push(entry);
}

function flush(l: Live) {
  l.canvas.getContext("2d")!.putImageData(l.image, 0, 0);
  l.dirty = false;
}

// A plane's layers under its camera: a wide, coarse context image, the
// last four finished views, then the view refining, once its coarsest
// level is complete. Only layers of the plane's current key (what the
// picture shows: a parameter, roots, the cap) are drawn, so an old picture
// never shows under a new one, except while the picture moves, when the
// last frame shown stays until the next.
export class Layers {
  private live: Live | null = null;
  private previous: Layer | null = null;
  private cache: Layer[] = [];
  private context: Layer | null = null;
  // For the browser tests: each view drawn on top, as painted, and the
  // generation of each paint. The oldest half of either is dropped past
  // 20,000, so a long session holds no more.
  readonly drawn: Drawn[] = [];
  readonly painted: number[] = [];

  // A renderer's update to the view refining, painted under `key`; false
  // when it leaves nothing new to draw.
  update(state: PaneState, change: Change, key: string, paint: Painter) {
    const { view } = state.job;
    let l = this.live;
    if (!l || l.gen !== state.generation) {
      if (l?.shown) {
        // Its pixels reach its canvas at the next draw; one set aside
        // before that draw would be drawn empty, a frame of blank plane.
        if (l.dirty) flush(l);
        const layer = {
          canvas: l.canvas,
          view: l.view,
          key: l.key,
          stride: l.stride,
        };
        this.cache.push(layer);
        if (this.cache.length > 4) this.cache.shift();
        this.previous = layer;
      }
      const canvas = document.createElement("canvas");
      canvas.width = view.width;
      canvas.height = view.height;
      const same = JSON.stringify(view);
      const beneath = [this.previous, ...this.cache].filter(
        (x): x is Layer =>
          !!x && x.key === key && JSON.stringify(x.view) === same,
      );
      l = {
        canvas,
        view,
        key,
        stride: 8,
        need: Math.min(Infinity, ...beneath.map((x) => x.stride)),
        image: new ImageData(view.width, view.height),
        gen: state.generation,
        shown: false,
        dirty: false,
        finest: state.job.finest,
        status: state.status,
      };
      this.live = l;
    }
    // A frame of a moving picture (playback, a scrub or a drag) is painted
    // once, when it reaches its stride, and only then replaces the frame
    // shown: the picture keeps one steady resolution rather than
    // sharpening through each frame's coarser levels.
    const moved = state.job.finest !== undefined;
    if (moved && state.status === "refining") return false;
    l.stride = strideOf(state);
    paint(l.image, state, change, l.stride);
    log(this.painted, state.generation);
    // The newest view shows once its coarsest level is complete, or a
    // moving frame once it is done; but never coarser than the view of the
    // same key and pixels already drawn beneath it.
    if (
      state.status !== "refining" ||
      (state.complete > 0 && state.complete <= l.need)
    )
      l.shown = true;
    l.dirty = true;
    l.status = state.status;
    return true;
  }

  // A finished context view, painted whole under `key`.
  setContext(state: PaneState, key: string, paint: Painter) {
    const { view } = state.job;
    const canvas = document.createElement("canvas");
    canvas.width = view.width;
    canvas.height = view.height;
    const image = new ImageData(view.width, view.height);
    paint(image, state, { kind: "end" }, strideOf(state));
    canvas.getContext("2d")!.putImageData(image, 0, 0);
    this.context = { canvas, view, key, stride: strideOf(state) };
  }

  // The layers to draw for the picture `key`, bottom first; `moving` keeps
  // the last frame shown under the next. The view refining's new pixels
  // are written to its canvas first.
  layers(key: string, moving: boolean): Layer[] {
    const l = this.live;
    if (l?.dirty && l.shown) flush(l);
    const keyed = (x: Layer | null): x is Layer => !!x && x.key === key;
    const out = [this.context, ...this.cache].filter(keyed);
    if (moving && this.previous) out.push(this.previous);
    if (l?.shown && (moving || l.key === key)) {
      out.push(l);
      log(this.drawn, {
        gen: l.gen,
        finest: l.finest,
        status: l.status,
        stride: l.stride,
      });
    }
    return out;
  }

  // Finished views hold the colors they were painted in: a palette or
  // theme change drops them.
  drop() {
    this.cache = [];
    this.previous = null;
  }
}

// The frames of a moving picture, each at the coarsest stride that keeps
// pace: the stride steps coarser after two frames slower than 70 ms and
// finer after eight quicker than 20 ms, so the picture's resolution holds
// steady rather than flickering between two strides. A frame stops at its
// stride: nothing refines between frames.
export class Moving {
  stride = 2;
  private slow = 0;
  private quick = 0;
  // The frame awaited: done once it reaches its stride, or ends.
  private wait: {
    generation: number;
    stride: number;
    resolve: () => void;
  } | null = null;
  // The newest frame followed (a drag or a scrub): whether one is being
  // computed, whether a newer position waits for it, and how to ask.
  private busy = false;
  private again = false;
  private gen?: number;
  private next?: () => Job | undefined;

  // Starts a frame at the stride; `done` follows once it is complete.
  frame(r: Progressive, job: Job, done: () => void) {
    const began = performance.now();
    r.start({ ...job, finest: this.stride });
    this.wait = {
      generation: r.state!.generation,
      stride: this.stride,
      resolve: () => {
        this.paced(performance.now() - began);
        done();
      },
    };
  }

  // A renderer's update: completes the frame awaited.
  update(state: PaneState, change: Change) {
    const w = this.wait;
    if (
      w?.generation === state.generation &&
      change.kind !== "step" &&
      ((state.complete > 0 && state.complete <= w.stride) ||
        state.status !== "refining")
    ) {
      this.wait = null;
      w.resolve();
    }
  }

  // The newest frame of a dragged or scrubbed picture, one at a time:
  // while one is computed, the next waits for it and is then asked of
  // `job` as it stands. A frame whose wait was dropped (a pause, an edit)
  // no longer holds the next back.
  follow(r: Progressive, job: () => Job | undefined) {
    this.next = job;
    if (this.busy && this.wait?.generation === this.gen) {
      this.again = true;
      return;
    }
    const at = job();
    if (!at) return;
    this.busy = true;
    this.again = false;
    this.frame(r, at, () => {
      this.busy = false;
      if (this.again && this.next) {
        this.again = false;
        this.follow(r, this.next);
      }
    });
    this.gen = r.state!.generation;
  }

  // Playback paused or the picture edited: no frame is awaited.
  drop() {
    this.wait = null;
  }

  // A drag or scrub has ended: its frames are no longer followed. A frame
  // playback awaits is left to complete.
  rest() {
    if (this.wait?.generation === this.gen) this.wait = null;
    this.busy = false;
    this.again = false;
    this.gen = undefined;
    this.next = undefined;
  }

  private paced(took: number) {
    this.slow = took > 70 ? this.slow + 1 : 0;
    this.quick = took < 20 ? this.quick + 1 : 0;
    if (this.slow >= 2 && this.stride < 8) {
      this.stride *= 2;
      this.slow = 0;
    } else if (this.quick >= 8 && this.stride > 1) {
      this.stride /= 2;
      this.quick = 0;
    }
  }
}
