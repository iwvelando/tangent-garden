// A camera flown through key views over a standalone drawing: the
// hyperbolic lace, the Apollonian garden and curve shortening. Each draws
// one picture whose manual camera is offset from a fixed frame, and keeps
// its views as a 2D camera path does (planar-path.ts): the plane point at
// the page's middle and the zoom relative to the frame. The camera stands
// at the progress the workspace's own motion uses, so a mathematical
// motion keeps its timing. See mathematics.md#key-view-flights-over-standalone-drawings.
import { cameraSource } from "./camera-composition";
import { tiered } from "./help";
import {
  easingError,
  keysError,
  maxKeys,
  pieceAt,
  pieceStepsFor,
  type PathError,
  type PieceSpan,
} from "./key-views";
import { paneCamera, paneKey, type PaneFrame } from "./pane-flight";
import type { Repeat } from "./timing";
import type { PlotCamera } from "./planar-link";
import {
  planarPathView,
  type PlanarKeyView,
  type PlanarPath,
} from "./planar-path";

// The frame a drawing's manual camera is offset from: the plane point at
// the page's middle at zoom 1, and page units per unit of the plane.
export type ViewFrame = PaneFrame;
// A flight's views keep to the drawing's manual zoom range.
export const viewZoom: [number, number] = [0.1, 100];

// Whether a frame takes the flight's camera: a flight as the motion, or
// the path camera beside another motion.
export const flown = (motion: string | undefined, camera: string | undefined) =>
  cameraSource(motion === "path" ? "path" : "motion", camera ?? "") === "path";

// The drawing's manual camera as a key view, and a key view as a camera.
export const drawnKey = (
  camera: PlotCamera,
  frame: ViewFrame,
): PlanarKeyView => ({ name: "", ...paneKey(camera, frame) });
export const keyView = (key: PlanarKeyView, frame: ViewFrame): PlotCamera =>
  paneCamera(key, frame);

// The camera at progress p ∈ [0, 1]: exactly a key's at its time. Zoom is
// sampled against a unit frame, so a key's zoom comes back as stored, and
// only then is placed in the drawing's frame. A cyclic path, a loop's whose
// last view is its first, passes its seam smoothly.
export function flightCamera(
  path: PlanarPath,
  frame: ViewFrame,
  p: number,
  cyclic = false,
): PlotCamera {
  const view = planarPathView(
    path,
    { cx: 0, cy: 0, scale: 1, span: 1 },
    p,
    cyclic,
  );
  return paneCamera({ x: view.cx, y: view.cy, zoom: view.scale }, frame);
}

// Whether the last view is the first, so a camera-only flight can loop.
export function closesLoop(path: PlanarPath) {
  const keys = path.keys,
    n = keys.length;
  if (n < 2) return false;
  const [a, b] = [keys[0], keys[n - 1]];
  return a.x === b.x && a.y === b.y && a.zoom === b.zoom;
}

// Why a flight cannot play, naming the field, or null.
export function flightError(path: PlanarPath): PathError | null {
  const easing = easingError(path);
  if (easing) return easing;
  const [least, most] = viewZoom;
  return keysError(path.keys, (key, name) =>
    ![key.x, key.y, key.zoom].every(Number.isFinite) || !(key.zoom >= least)
      ? { field: name, message: "is outside the drawing's limits." }
      : key.zoom > most
        ? { field: name, message: `zooms past ${most}×, the drawing's limit.` }
        : null,
  );
}

// Whether a change of repeat reshapes a flight's route: a loop passes its
// seam smoothly (flightCamera's cyclic), so pieces cut for the route
// before the change no longer hold its frames.
export const reshapesRoute = (from: Repeat, to: Repeat | undefined) =>
  to !== undefined && (from === "loop") !== (to === "loop");

// A camera-only flight's loop refusal: only a path that returns to its
// first view joins its end to its start.
export const loopRefusal =
  "Loop needs the last key view to be the first: add Return to view 1, or choose Back and forth.";

// A stretch of a flight, [from, to), whose frames are drawn from one
// request: refined to the area its frames show, as deeply as they zoom.
export type DetailPiece<Q> = PieceSpan & { request: Q; key: string };

// A flight's pieces, cut as a 2D flight's are (planar-path.ts,
// flightPieces): along samples of the path, a piece ends where the detail
// level changes or its center drifts past a quarter of its narrowest
// frame's width, so its window stays near one view. Its request covers its
// frames and the next piece's first (request(cameras, level)), and the
// window's one-cell margin covers the frames between samples. Neighbors
// with the same request merge, so stretches with no detail are one piece.
// span is the plane's width the page shows at zoom 1.
export function detailPieces<Q>(
  path: PlanarPath,
  frame: ViewFrame,
  span: number,
  cyclic: boolean,
  level: (zoom: number) => number,
  request: (cameras: PlotCamera[], level: number) => Q,
): DetailPiece<Q>[] {
  const n = Math.max(1, path.keys.length - 1) * pieceStepsFor(path);
  const unit = { cx: 0, cy: 0, scale: 1, span: 1 };
  const pieces: DetailPiece<Q>[] = [];
  type Open = {
    from: number;
    level: number;
    x: number;
    y: number;
    narrowest: number;
    cameras: PlotCamera[];
  };
  let open: Open | null = null;
  const close = (to: number, next?: PlotCamera) => {
    if (!open) return;
    const q = request(
      next ? [...open.cameras, next] : open.cameras,
      open.level,
    );
    const key = JSON.stringify(q),
      last = pieces.at(-1);
    if (last && last.key === key) last.to = to;
    else pieces.push({ from: open.from, to, request: q, key });
    open = null;
  };
  for (let k = 0; k <= n; k++) {
    const p = k / n,
      v = planarPathView(path, unit, p, cyclic),
      camera = paneCamera({ x: v.cx, y: v.cy, zoom: v.scale }, frame),
      l = level(v.scale),
      width = span / v.scale;
    const current = open as Open | null;
    if (
      current &&
      (l !== current.level ||
        Math.hypot(v.cx - current.x, v.cy - current.y) >
          Math.min(current.narrowest, width) / 4)
    )
      close(p, camera);
    if (!open)
      open = {
        from: p,
        level: l,
        x: v.cx,
        y: v.cy,
        narrowest: width,
        cameras: [],
      };
    const o = open as Open;
    o.narrowest = Math.min(o.narrowest, width);
    o.cameras.push(camera);
  }
  close(1);
  return pieces;
}

// A flight's pieces, each asked for once when a frame first needs it, with
// the next ones ahead and the one behind, so playback finds them ready
// whichever way it goes. A piece whose request is the shown one is the
// shown result. At most `limit` are kept, the oldest dropped first; after
// close, nothing pending settles, as a superseded frame never does.
export class FlightDetail<Q, R> {
  private kept = new Map<string, Promise<R>>();
  private closed = false;
  constructor(
    readonly pieces: DetailPiece<Q>[],
    private fetch: (request: Q) => Promise<R>,
    private shown: { key: string; result: R },
    private onClose: () => void = () => {},
    private limit = 12,
    private ahead = 3,
  ) {}
  // The request and result a frame at progress p is drawn from.
  async at(p: number): Promise<{ request: Q; result: R }> {
    const k = pieceAt(this.pieces, p);
    const needed = this.start(k);
    for (let d = 1; d <= this.ahead; d++) this.start(k + d);
    this.start(k - 1);
    this.trim(k);
    return { request: this.pieces[k].request, result: await needed };
  }
  // The request key a frame at progress p is drawn from.
  keyAt(p: number) {
    return this.pieces[pieceAt(this.pieces, p)].key;
  }
  close() {
    this.closed = true;
    this.kept.clear();
    this.onClose();
  }
  private start(j: number): Promise<R> {
    const piece = this.pieces[j];
    if (!piece) return Promise.resolve(this.shown.result);
    if (piece.key === this.shown.key) return Promise.resolve(this.shown.result);
    const kept = this.kept.get(piece.key);
    if (kept) {
      // Most recently used last.
      this.kept.delete(piece.key);
      this.kept.set(piece.key, kept);
      return kept;
    }
    const asked = new Promise<R>((resolve, reject) =>
      this.fetch(piece.request).then(
        (r) => !this.closed && resolve(r),
        (e) => {
          // A failed piece is asked for again when a frame next needs it.
          this.kept.delete(piece.key);
          if (!this.closed) reject(e);
        },
      ),
    );
    this.kept.set(piece.key, asked);
    return asked;
  }
  // Drops the oldest pieces past the limit, never those around frame k.
  private trim(k: number) {
    const near = new Set(
      this.pieces
        .slice(Math.max(0, k - 1), k + this.ahead + 1)
        .map((q) => q.key),
    );
    for (const key of this.kept.keys()) {
      if (this.kept.size <= this.limit) break;
      if (!near.has(key)) this.kept.delete(key);
    }
  }
}

// The help each workspace gives its flight; what holds still is its own.
export function flightHelp(still: string) {
  return {
    motion: tiered(
      `Fly the camera through your key views. ${still}`,
      "Each leg takes its share of the duration by its leg time. While a leg zooms, the place you framed comes straight toward the middle.",
    ),
    camera: tiered(
      "Hold your view, or fly through your key views as the motion plays.",
      "The camera and the motion stand at one progress. Stop returns to your view.",
    ),
    keys: tiered(
      `Up to ${maxKeys} views. Add the drawing's view; to adjust one, show it, move the drawing, and set it again.`,
      `Views zoom from ${viewZoom[0]}× to ${viewZoom[1]}×, as the drawing does by hand.`,
    ),
  };
}
