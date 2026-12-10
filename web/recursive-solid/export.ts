// The Menger study's stills and movies. Every frame is drawn afresh by the
// study's own viewer on a canvas of the file's size, from the one surface
// Go made, never enlarged from the live drawing: a PNG at the still's
// size, or each movie frame at the encoding's, at the carving and camera
// of its time.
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
import { cycles, progressAt } from "../timing";
import {
  carvingAt,
  mengerPage,
  sharesAt,
  type MengerMotion,
  type MengerSurface,
  type MengerView,
} from "./model";
import { createMengerViewer, type Drawn } from "./viewer";

// A canvas and viewer of the file's own, released however the export
// ends.
function offscreen<T>(
  surface: MengerSurface,
  use: (
    viewer: ReturnType<typeof createMengerViewer>,
    canvas: HTMLCanvasElement,
  ) => Promise<T>,
) {
  const canvas = document.createElement("canvas");
  const viewer = createMengerViewer(canvas);
  viewer.upload(surface);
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

// A PNG of the drawing as shown, at the still's size, carrying the study's
// record in an iTXt chunk. A transparent page is drawn over black and over
// white and its alpha recovered (matte).
export async function mengerStill(o: {
  surface: MengerSurface;
  drawn: Drawn;
  metadata: object;
  still?: Still;
  current: () => boolean;
}) {
  const still = o.still ?? defaultStill;
  const size = stillSize(still, mengerPage);
  const blob = await offscreen(o.surface, async (viewer, canvas) => {
    if (!still.transparent) {
      viewer.draw(o.drawn, size);
      return png(canvas);
    }
    const read = (background: [number, number, number]) => {
      viewer.draw({ ...o.drawn, background }, size);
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
      "raster: the generation's boundary squares, shaded by face, drawn at the file's size",
    ...stillRecord(still, mengerPage),
    ...(still.transparent && { background: "transparent" }),
  });
  if (o.current()) saveFile(file, `menger-generation-${o.surface.depth}.png`);
}

// The view at progress p of the motion: the manual view, turned a whole
// turn by the end when the camera orbits.
export const shownView = (
  view: MengerView,
  motion: MengerMotion,
  p: number,
): MengerView =>
  motion.camera === "orbit"
    ? { ...view, yaw: view.yaw + 2 * Math.PI * p }
    : view;

// The carving as MP4 or animated WebP: frame k at its time on the
// timeline, the generations' tunnels open as far as that time says and
// the camera where that time puts it. The file's length is the motion's
// duration, however long drawing takes.
export async function mengerMovie(o: {
  surface: MengerSurface;
  drawn: Omit<Drawn, "shares" | "view">;
  view: MengerView;
  motion: MengerMotion;
  metadata: object;
  options: MotionExport;
  signal: AbortSignal;
  current: () => boolean;
  progress: (share: number) => void;
}) {
  const n = o.surface.depth;
  const cyclic = cycles(o.motion.repeat);
  const timing = exportTiming(o.motion.duration, o.options.fps, cyclic);
  const encoding = exportEncoding(o.options.settings);
  const blob = await offscreen(o.surface, async (viewer, canvas) => {
    const sink =
      o.options.format === "mp4"
        ? mp4Sink(encoding, o.options.fps)
        : webpSink(encoding, o.options.loop);
    try {
      for (let i = 0; i < timing.length; i++) {
        o.signal.throwIfAborted();
        const p = progressAt(timing[i].progress, o.motion.repeat, "steady");
        viewer.draw(
          {
            ...o.drawn,
            view: shownView(o.view, o.motion, timing[i].progress),
            shares: sharesAt(carvingAt(p, n), n),
          },
          encoding,
        );
        await sink.add(canvas, timing[i].duration, i);
        o.signal.throwIfAborted();
        o.progress((i + 1) / timing.length);
        await new Promise((resolve) => setTimeout(resolve, 0));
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
    saveFile(file, `menger-generation-${n}-carving.${o.options.format}`);
}
