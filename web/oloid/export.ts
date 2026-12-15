// The rolling oloid's stills and movies. Every frame is drawn afresh by
// the study's own viewer on a canvas of the file's size, never enlarged
// from the live drawing: a PNG at the still's size, or each movie frame at
// the encoding's, at the instant and camera of its time. A movie's
// instants come exactly from Go (oloidFrames), a chunk at a time, never
// interpolated between the roll's samples.
import {
  defaultStill,
  saveFile,
  stillRecord,
  stillSize,
  type Still,
} from "../export-image";
import { exportEncoding, exportTiming } from "../export-quality";
import { mp4Sink, webpSink } from "../export-sinks";
import { loomMetadata } from "../loom/metadata";
import { matte } from "../matte";
import type { MotionExport } from "../MotionExportSettings";
import { cycles as cyclic, progressAt } from "../timing";
import type { EngineClient } from "../engine-client";
import {
  instantOf,
  phiAt,
  type OloidMotion,
  type OloidView,
  type RollReply,
} from "./model";
import { createOloidViewer, oloidPage, type Drawn } from "./viewer";

type RGB = [number, number, number];

// A canvas and viewer of the file's own, released however the export
// ends.
function offscreen<T>(
  roll: RollReply,
  use: (
    viewer: ReturnType<typeof createOloidViewer>,
    canvas: HTMLCanvasElement,
  ) => Promise<T>,
) {
  const canvas = document.createElement("canvas");
  const viewer = createOloidViewer(canvas);
  viewer.upload(roll);
  return use(viewer, canvas).finally(() => {
    viewer.dispose();
    canvas
      .getContext("webgl")
      ?.getExtension("WEBGL_lose_context")
      ?.loseContext();
    canvas.width = canvas.height = 0;
  });
}

const png = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("PNG encoding failed."))),
      "image/png",
    ),
  );

export const oloidFileName = (roll: RollReply, suffix = "") =>
  `oloid-${roll.cycles}-${roll.cycles === 1 ? "cycle" : "cycles"}${suffix}`;

// A PNG of the drawing as shown, at the still's size, carrying the
// study's record in an iTXt chunk. A transparent page is drawn over black
// and over white and its alpha recovered (matte).
export async function oloidStill(o: {
  roll: RollReply;
  drawn: Drawn;
  background: RGB;
  metadata: object;
  still?: Still;
  current: () => boolean;
}) {
  const still = o.still ?? defaultStill;
  const size = stillSize(still, oloidPage);
  const blob = await offscreen(o.roll, async (viewer, canvas) => {
    if (!still.transparent) {
      viewer.draw(o.drawn, o.background, size);
      return png(canvas);
    }
    const read = (background: RGB) => {
      viewer.draw(o.drawn, background, size);
      return viewer.pixels();
    };
    const black = read([0, 0, 0]),
      white = read([1, 1, 1]);
    const page = document.createElement("canvas");
    page.width = size.width;
    page.height = size.height;
    page
      .getContext("2d")!
      .putImageData(
        new ImageData(matte(black, white), size.width, size.height),
        0,
        0,
      );
    try {
      return await png(page);
    } finally {
      page.width = page.height = 0;
    }
  });
  const file = await loomMetadata(blob, "png", {
    ...o.metadata,
    representation:
      "raster: the floor grid, footprint, traces and paths up to the instant, and the posed body, drawn at the file's size",
    ...stillRecord(still, oloidPage),
    ...(still.transparent && { background: "transparent" }),
  });
  if (o.current()) saveFile(file, `${oloidFileName(o.roll)}.png`);
}

// The view at time p of the timeline, 0 to 1: the manual view, turned a
// whole turn by the end when the camera orbits.
export const shownView = (
  view: OloidView,
  motion: OloidMotion,
  time: number,
): OloidView =>
  motion.camera === "orbit"
    ? { ...view, yaw: view.yaw + 2 * Math.PI * time }
    : view;
// The φ shown at time p of the timeline.
export const phiOfTime = (time: number, motion: OloidMotion, cycles: number) =>
  phiAt(progressAt(time, motion.repeat, "steady"), cycles);

// Instants a frames request asks for at a time: a chunk of a movie.
const chunk = 240;

// The roll as MP4 or animated WebP: frame k at its time on the timeline,
// the body at that instant's exact pose and the camera where that time
// puts it. The file's length is the motion's duration, however long
// drawing takes.
export async function oloidMovie(o: {
  roll: RollReply;
  client: EngineClient;
  drawn: Omit<Drawn, "view" | "instant">;
  background: RGB;
  view: OloidView;
  motion: OloidMotion;
  metadata: object;
  options: MotionExport;
  signal: AbortSignal;
  current: () => boolean;
  progress: (share: number) => void;
}) {
  const roll = o.roll;
  const timing = exportTiming(
    o.motion.duration,
    o.options.fps,
    cyclic(o.motion.repeat),
  );
  const encoding = exportEncoding(o.options.settings);
  const blob = await offscreen(roll, async (viewer, canvas) => {
    const sink =
      o.options.format === "mp4"
        ? mp4Sink(encoding, o.options.fps)
        : webpSink(encoding, o.options.loop);
    try {
      for (let start = 0; start < timing.length; start += chunk) {
        const times = timing.slice(start, start + chunk);
        o.signal.throwIfAborted();
        const frames = await o.client.oloidFrames({
          source: roll.source,
          phi: times.map((t) => phiOfTime(t.progress, o.motion, roll.cycles)),
        });
        for (const [k, t] of times.entries()) {
          o.signal.throwIfAborted();
          viewer.draw(
            {
              ...o.drawn,
              view: shownView(o.view, o.motion, t.progress),
              instant: instantOf(frames, k),
            },
            o.background,
            encoding,
          );
          await sink.add(canvas, t.duration, start + k);
          o.signal.throwIfAborted();
          o.progress((start + k + 1) / timing.length);
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      }
      const out = await sink.finish();
      o.signal.throwIfAborted();
      return out;
    } finally {
      sink.close();
    }
  });
  const file = await loomMetadata(blob, o.options.format, o.metadata);
  if (o.current())
    saveFile(file, `${oloidFileName(roll, "-rolling")}.${o.options.format}`);
}
