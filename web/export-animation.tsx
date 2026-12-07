import type { ColorScheme } from "./color-schemes";
import { renderToStaticMarkup } from "react-dom/server";
import type { LineWeight } from "./line-weight";
import { Plot, type Layers } from "./Plot";
import type { AnimationView } from "./animation";
import { mp4Sink, webpSink } from "./export-sinks";
import {
  exportEncoding,
  exportTiming,
  type ExportSettings,
} from "./export-quality";
import { type ExportFormat } from "./export-formats";
import { inOrder } from "./lookahead";
import * as probe from "./research587/probe";

type Options = {
  format: ExportFormat;
  duration: number;
  fps: number;
  loop: boolean;
  // A repeating animation leaves out its end, which is its start again.
  cyclic?: boolean;
  settings: ExportSettings;
  dark: boolean;
  scheme?: ColorScheme;
  layers: Layers;
  weight: LineWeight;
  signal: AbortSignal;
  // Frames calculated ahead of drawing, in order; at least 1.
  lookahead: number;
  // The frame at a time on the timeline (see timing.ts).
  sample: (time: number) => Promise<AnimationView>;
  onProgress: (completed: number, total: number) => void;
};

// Rendering is independent of the live DOM, manual camera, and wall clock.
// Only compressed frames accumulate; cancellation discards them without a file.
export async function exportSvgAnimation<T>(
  options: Omit<Options, "sample" | "dark" | "scheme" | "layers" | "weight"> & {
    sample: (time: number) => Promise<T>;
    draw: (view: T, scale: number) => string;
  },
): Promise<Blob> {
  return encodeAnimation({
    ...options,
    paint: async (view, context, encoding) => {
      const drawn = performance.now();
      const svg = options.draw(view, encoding.scale);
      probe.note({ draw: performance.now() - drawn, markup: svg.length });
      const url = URL.createObjectURL(
        new Blob([svg], { type: "image/svg+xml" }),
      );
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        options.signal.throwIfAborted();
        context.drawImage(image, 0, 0, encoding.width, encoding.height);
      } finally {
        URL.revokeObjectURL(url);
      }
    },
  });
}

// A study drawn as pixels rather than vectors: each frame is an image of
// the encoding's own size, computed at that resolution, never scaled.
export async function exportRasterAnimation(
  options: Omit<
    Options,
    "sample" | "dark" | "scheme" | "layers" | "weight" | "lookahead"
  > & {
    frame: (
      time: number,
      size: { width: number; height: number },
    ) => Promise<ImageData>;
  },
): Promise<Blob> {
  const encoding = exportEncoding(options.settings);
  return encodeAnimation({
    ...options,
    lookahead: 1,
    sample: (time) => options.frame(time, encoding),
    paint: async (image, context) => context.putImageData(image, 0, 0),
  });
}

async function encodeAnimation<T>(
  options: Omit<Options, "sample" | "dark" | "scheme" | "layers" | "weight"> & {
    sample: (time: number) => Promise<T>;
    paint: (
      view: T,
      context: CanvasRenderingContext2D,
      encoding: ReturnType<typeof exportEncoding>,
    ) => Promise<void>;
  },
): Promise<Blob> {
  const { signal, sample, onProgress } = options;
  const timing = exportTiming(options.duration, options.fps, options.cyclic);
  const canvas = document.createElement("canvas");
  const encoding = exportEncoding(options.settings);
  canvas.width = encoding.width;
  canvas.height = encoding.height;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context)
    throw new Error("Canvas drawing is unavailable in this browser.");
  const sink =
    options.format === "mp4"
      ? mp4Sink(encoding, options.fps)
      : webpSink(encoding, options.loop);
  const record = probe.begin(encoding.width, encoding.height);
  try {
    // Calculations for later frames overlap drawing and encoding this one.
    const views = inOrder(
      timing.length,
      options.lookahead,
      (i) => sample(timing[i].progress),
      signal,
    );
    let i = 0;
    let asked = performance.now();
    for await (const view of views) {
      const wait = performance.now() - asked;
      const frame = timing[i];
      signal.throwIfAborted();
      const painting = performance.now();
      await options.paint(view, context, encoding);
      const painted = performance.now();
      signal.throwIfAborted();
      await sink.add(canvas, frame.duration, i);
      const encoded = performance.now();
      signal.throwIfAborted();
      probe.frame(
        record,
        { wait, paint: painted - painting, encode: encoded - painted },
        canvas,
        context,
      );
      onProgress(++i, timing.length);
      // Yield even when computations hit cached endpoints, so Cancel stays usable.
      await new Promise((resolve) => setTimeout(resolve, 0));
      asked = performance.now();
    }
    const blob = await sink.finish();
    signal.throwIfAborted();
    probe.end(record, "done");
    return blob;
  } catch (error) {
    probe.end(record, signal.aborted ? "aborted" : "error", error);
    throw error;
  } finally {
    sink.close();
    canvas.width = canvas.height = 0;
  }
}

// The ordinary planar renderer keeps its previous numerical/export semantics.
export function exportAnimation(options: Options): Promise<Blob> {
  const { dark, layers, weight } = options;
  return exportSvgAnimation({
    ...options,
    draw: (view, scale) => {
      return renderToStaticMarkup(
        <Plot
          family={view.family}
          result={view.frame.result}
          config={view.frame.config}
          layers={layers}
          weight={weight}
          dark={dark}
          scheme={options.scheme}
          length={view.length}
          stop={view.stop}
          animation={view}
          reset={0}
          pixelRatio={scale}
        />,
      );
    },
  });
}
