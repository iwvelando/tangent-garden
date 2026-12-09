// Newton-basin stills and movies, as the escape-time ones (web/escape/
// export.ts): both compute their samples afresh at the target resolution
// through the same worker pool and evaluator as the pane, never enlarging
// what the pane shows.
//
// A still is computed in row bands at the cap alone, with no aggregate
// budget, so every sample is final. A movie frame is a whole view at the
// roots that far along the motion, at the view's budget: a frame the
// budget stops is drawn at its finest complete level, interpolated, as the
// pane is. Either way the file depends only on the evaluator, never on
// render speed.
import { exportRasterAnimation } from "../export-animation";
import { browserLimit, canvasFits } from "../export-image";
import { loomMetadata } from "../loom/metadata";
import type { MotionExport } from "../MotionExportSettings";
import type { Vec } from "../types";
import type { View } from "../escape/model";
import {
  computeBands,
  newFields,
  Progressive,
  type Fields,
  type Pool,
} from "../escape/render";
import type { NewtonRoot } from "./model";
import { paintNewton, type NewtonPalette } from "./palette";

type Drawn = {
  view: View;
  roots: NewtonRoot[];
  iterations: number;
  palette: NewtonPalette;
  dark: boolean;
};

const job = (d: Drawn) => ({
  plane: "dynamical" as const,
  view: d.view,
  c: { x: 0, y: 0 },
  iterations: d.iterations,
  roots: d.roots,
});

// A whole still, as a PNG carrying its record.
export async function newtonStill(o: {
  pool: Pool;
  drawn: Drawn;
  metadata: object;
  signal: AbortSignal;
  progress: (share: number) => void;
}): Promise<{ blob: Blob; attempts: number }> {
  const { view } = o.drawn;
  if (!canvasFits(view)) throw browserLimit(view.width, view.height);
  const canvas = document.createElement("canvas");
  canvas.width = view.width;
  canvas.height = view.height;
  try {
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw browserLimit(view.width, view.height);
    const attempts = await computeBands({
      pool: o.pool,
      job: job(o.drawn),
      signal: o.signal,
      band: (start, end, fields) => {
        const image = new ImageData(view.width, end - start);
        paintNewton(
          image,
          fields,
          view.width,
          end - start,
          o.drawn.palette,
          o.drawn.dark,
          1,
        );
        context.putImageData(image, 0, start);
      },
      progress: (rows) => o.progress(rows / view.height),
    });
    const png = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) =>
          blob?.type === "image/png"
            ? resolve(blob)
            : reject(new Error("PNG encoding failed.")),
        "image/png",
      ),
    );
    o.signal.throwIfAborted();
    return {
      blob: await loomMetadata(png, "png", { ...o.metadata, attempts }),
      attempts,
    };
  } finally {
    canvas.width = canvas.height = 0;
  }
}

// One view, computed to its end at its budget and painted into the image
// the movie owns, on the fields it owns, which the frame clears.
function newtonFrame(
  pool: Pool,
  drawn: Drawn,
  budget: number,
  signal: AbortSignal,
  owned: { fields: Fields; image: ImageData },
): Promise<ImageData> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      renderer.dispose();
      reject(signal.reason);
    };
    const renderer = new Progressive(pool, (state, change) => {
      if (change.kind !== "end") return;
      renderer.dispose();
      renderer.state = null;
      signal.removeEventListener("abort", abort);
      if (state.status === "refused")
        return reject(new Error(state.error ?? "The frame was refused."));
      const { view } = drawn;
      paintNewton(
        owned.image,
        state.fields,
        view.width,
        view.height,
        drawn.palette,
        drawn.dark,
        state.status === "final" ? 1 : state.complete || 8,
      );
      resolve(owned.image);
    });
    if (signal.aborted) return reject(signal.reason);
    signal.addEventListener("abort", abort);
    renderer.start({ ...job(drawn), budget }, owned.fields);
  });
}

// The motion as MP4 or animated WebP: frame k shows the basins of the roots
// that far along their segments, the first frame the opened study's own.
// The motion runs once, so the file never promises a loop. One set of
// fields and one image serve every frame: the encoder takes a frame's
// pixels before the next starts (lookahead 1).
export async function newtonMovie(o: {
  pool: Pool;
  drawn: Omit<Drawn, "view" | "roots">;
  camera: { center: Vec; span: number };
  at: (progress: number) => NewtonRoot[];
  budget: number;
  metadata: object;
  duration: number;
  options: MotionExport;
  signal: AbortSignal;
  progress: (share: number) => void;
}): Promise<Blob> {
  let owned: { fields: Fields; image: ImageData } | undefined;
  const blob = await exportRasterAnimation({
    ...o.options,
    duration: o.duration,
    cyclic: false,
    signal: o.signal,
    frame: async (progress, size) => {
      const p = Math.min(1, Math.max(0, progress));
      owned ??= {
        fields: newFields(size.width * size.height, true),
        image: new ImageData(size.width, size.height),
      };
      return newtonFrame(
        o.pool,
        {
          ...o.drawn,
          view: {
            center: o.camera.center,
            span: o.camera.span,
            width: size.width,
            height: size.height,
          },
          roots: o.at(p),
        },
        o.budget,
        o.signal,
        owned,
      );
    },
    onProgress: (n, of) => o.progress(n / of),
  });
  return loomMetadata(blob, o.options.format, o.metadata);
}
