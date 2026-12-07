// Escape-time stills and movies. Both compute their samples afresh at the
// target resolution through the same worker pool and evaluator as the
// panes, never enlarging what a pane shows.
//
// A still is computed in row bands at the cap alone, with no aggregate
// budget, so every sample is final; each band is painted into the image
// and its fields dropped. A movie frame is a whole view of the Julia
// plane at the motion's parameter for that frame, at the view's budget:
// a frame the budget stops is drawn at its finest complete level with
// the pixels between interpolated, as a pane is. Either way the file
// depends only on the evaluator, never on render speed.
import { exportRasterAnimation } from "../export-animation";
import { browserLimit, canvasFits, saveFile } from "../export-image";
import { loomMetadata } from "../loom/metadata";
import type { MotionExport } from "../MotionExportSettings";
import type { Vec } from "../types";
import type { Plane, View } from "./model";
import { paint, type PaletteName } from "./palette";
import {
  computeBands,
  fieldBytes,
  newFields,
  Progressive,
  type Fields,
  type Pool,
  type PaneState,
} from "./render";
import { note, variant } from "../research587/probe";

type Drawn = {
  plane: Plane;
  view: View;
  c: Vec;
  iterations: number;
  palette: PaletteName;
  dark: boolean;
};

// A whole still, as a PNG carrying its record.
export async function escapeStill(o: {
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
      job: {
        plane: o.drawn.plane,
        view,
        c: o.drawn.c,
        iterations: o.drawn.iterations,
      },
      signal: o.signal,
      band: (start, end, fields) => {
        const image = new ImageData(view.width, end - start);
        paint(
          image,
          fields,
          view.width,
          end - start,
          o.drawn.plane,
          view.span / view.width,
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

// One view of a plane, computed to its end at its budget, painted. Its
// fields are dropped once painted: nothing of the frame outlives it, not
// even through the export's abort signal.
export function escapeFrame(
  pool: Pool,
  drawn: Drawn,
  budget: number,
  signal: AbortSignal,
  // #587's trial: fields and an image the export owns, reused each frame.
  owned?: { fields: Fields; image: ImageData },
): Promise<{ image: ImageData; state: PaneState }> {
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
      const painting = performance.now();
      const image = owned?.image ?? new ImageData(view.width, view.height);
      paint(
        image,
        state.fields,
        view.width,
        view.height,
        drawn.plane,
        view.span / view.width,
        drawn.palette,
        drawn.dark,
        state.status === "final" ? 1 : state.complete || 8,
      );
      const n = view.width * view.height;
      note(
        {
          draw: performance.now() - painting,
          allocated: owned ? 0 : fieldBytes(n) + 4 * n,
        },
        "wait",
      );
      resolve({ image, state: { ...state, fields: emptyFields } });
    });
    if (signal.aborted) return reject(signal.reason);
    signal.addEventListener("abort", abort);
    renderer.start({ ...drawn, budget }, owned?.fields);
  });
}

const emptyFields = {
  class: new Uint8Array(0),
  iterate: new Int32Array(0),
  period: new Int32Array(0),
  smooth: new Float64Array(0),
  distance: new Float64Array(0),
};

// The motion as MP4 or animated WebP: frame k shows the Julia plane at
// the parameter that far along the segment, the first frame the opened
// study's own. The motion runs once, so the file never promises a loop.
export async function escapeMovie(o: {
  pool: Pool;
  drawn: Omit<Drawn, "plane" | "view" | "c">;
  camera: { center: Vec; span: number };
  at: (progress: number) => Vec;
  budget: number;
  metadata: object;
  duration: number;
  options: MotionExport;
  signal: AbortSignal;
  progress: (share: number) => void;
}): Promise<Blob> {
  // #587's trial: one set of fields and one image for every frame. The
  // encoder takes each frame's pixels before the next frame starts
  // (lookahead 1), so nothing it holds is overwritten.
  let owned: { fields: Fields; image: ImageData } | undefined;
  const blob = await exportRasterAnimation({
    ...o.options,
    duration: o.duration,
    cyclic: false,
    signal: o.signal,
    frame: async (progress, size) => {
      const p = Math.min(1, Math.max(0, progress));
      if (variant("julia-reuse") && !owned) {
        owned = {
          fields: newFields(size.width * size.height),
          image: new ImageData(size.width, size.height),
        };
        note(
          {
            allocated:
              fieldBytes(size.width * size.height) +
              4 * size.width * size.height,
          },
          "wait",
        );
      }
      const { image } = await escapeFrame(
        o.pool,
        {
          ...o.drawn,
          plane: "dynamical",
          view: {
            center: o.camera.center,
            span: o.camera.span,
            width: size.width,
            height: size.height,
          },
          c: o.at(p),
        },
        o.budget,
        o.signal,
        owned,
      );
      return image;
    },
    onProgress: (n, of) => o.progress(n / of),
  });
  return loomMetadata(blob, o.options.format, o.metadata);
}

export { saveFile };
