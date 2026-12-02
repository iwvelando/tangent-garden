import type { PlotCamera } from "../planar-link";
import { renderToStaticMarkup } from "react-dom/server";
import {
  defaultStill,
  pngFile,
  saveFile,
  stillRecord,
  stillSize,
  svgFile,
  type Still,
} from "../export-image";
import { loomMetadata } from "../loom/metadata";
import { exportSvgAnimation } from "../export-animation";
import type { MotionExport } from "../MotionExportSettings";
import { cycles, progressAt } from "../timing";
import { EngineClient } from "../engine-client";
import { FlightDetail, type DetailPiece } from "../view-flight";
import { GardenStill, type GardenDrawingProps } from "./Drawing";
import {
  gardenPage,
  framed,
  revealCount,
  seedCount,
  type GardenRequest,
  type GardenReveal,
  type GardenResult,
} from "./model";

export function gardenSVG(p: GardenDrawingProps, metadata: unknown) {
  const text = renderToStaticMarkup(<GardenStill {...p} metadata={metadata} />);
  return new DOMParser().parseFromString(text, "image/svg+xml")
    .documentElement as unknown as SVGSVGElement;
}

// A vector SVG, or a PNG drawn from it at the target size, each carrying the
// study's record: the SVG in its root desc, the PNG in an iTXt chunk.
export async function gardenStill(
  format: "svg" | "png",
  drawing: GardenDrawingProps,
  metadata: object,
  current: () => boolean = () => true,
  still: Still = defaultStill,
) {
  const record = { ...metadata, ...stillRecord(still, gardenPage) };
  const svg = gardenSVG(drawing, record);
  const size = stillSize(still, gardenPage);
  const blob =
    format === "svg"
      ? svgFile(svg, still.transparent)
      : await loomMetadata(
          await pngFile(svg, size.width, size.height, still.transparent),
          "png",
          {
            ...record,
            ...(still.transparent && { background: "transparent" }),
          },
        );
  if (current()) saveFile(blob, `apollonian-garden.${format}`);
}

// The reveal as MP4 or animated WebP through the shared encoder. Each frame
// is the frozen packing's first revealCount circles at that frame's time,
// drawn as vector SVG at the encoding's size, so nothing is upscaled. A
// key-view flight gives each frame its camera at the motion's progress, as
// playback does; flown alone, every circle is drawn at every time. With
// detail, each frame's packing is its flight piece's, asked for on the
// export's own worker, which is ended with the export.
export async function gardenMovie(o: {
  drawing: GardenDrawingProps & { result: GardenResult };
  metadata: object;
  reveal: GardenReveal;
  // The flight's camera at a progress, while one flies, and whether it is
  // the motion.
  camera?: (progress: number) => PlotCamera;
  flight?: boolean;
  // A flight with detail: the request drawn and the pieces its frames are
  // drawn from, each asked for once on the export's worker.
  request?: GardenRequest;
  pieces?: DetailPiece<GardenRequest>[];
  options: MotionExport;
  signal: AbortSignal;
  current: () => boolean;
  progress: (p: number) => void;
}) {
  const client = o.pieces && new EngineClient();
  const end = () => client?.dispose();
  o.signal.addEventListener("abort", end);
  const detail =
    client &&
    new FlightDetail(o.pieces!, (q) => client.garden(q), {
      key: JSON.stringify(o.request),
      result: o.drawing.result,
    });
  try {
    const blob = await exportSvgAnimation({
      ...o.options,
      duration: o.reveal.duration,
      cyclic: cycles(o.reveal.repeat),
      signal: o.signal,
      lookahead: 1,
      sample: async (time) => {
        const progress = progressAt(time, o.reveal.repeat, "steady");
        const result = detail
          ? (await detail.at(progress)).result
          : o.drawing.result;
        return {
          result,
          count: o.flight
            ? undefined
            : revealCount(result.curvature.length, progress, seedCount(result)),
          camera: o.camera?.(progress) ?? o.drawing.camera,
        };
      },
      draw: ({ result, count, camera }, scale) => {
        const svg = gardenSVG(
          { ...o.drawing, result, count, camera },
          o.metadata,
        );
        svg.setAttribute("width", String(Math.round(gardenPage.width * scale)));
        svg.setAttribute(
          "height",
          String(Math.round(gardenPage.height * scale)),
        );
        return new XMLSerializer().serializeToString(svg);
      },
      onProgress: (n, of) => o.progress(n / of),
    });
    const annotated = await loomMetadata(blob, o.options.format, o.metadata);
    if (o.current())
      saveFile(
        annotated,
        `apollonian-garden-${o.flight ? "flight" : "reveal"}.${o.options.format}`,
      );
  } finally {
    o.signal.removeEventListener("abort", end);
    end();
  }
}

// The glide as MP4 or animated WebP. Each frame is the frozen packing
// inverted by Go about that frame's pole, drawn as vector SVG at the
// encoding's size. The export's own worker freezes the packing again, from
// the same request or each frame's flight piece, and is ended when the
// export finishes or is canceled.
export async function gardenGlideMovie(o: {
  drawing: GardenDrawingProps & { result: GardenResult };
  request: GardenRequest;
  // The flight's camera at a progress, while one flies beside the glide,
  // and with detail the pieces its frames are drawn from.
  camera?: (progress: number) => PlotCamera;
  pieces?: DetailPiece<GardenRequest>[];
  metadata: object;
  timing: GardenReveal;
  options: MotionExport;
  signal: AbortSignal;
  current: () => boolean;
  progress: (p: number) => void;
}) {
  const client = new EngineClient();
  const end = () => client.dispose();
  o.signal.addEventListener("abort", end);
  const { duration, repeat } = o.timing;
  const detail =
    o.pieces &&
    new FlightDetail(o.pieces, (q) => client.garden(q), {
      key: JSON.stringify(o.request),
      result: o.drawing.result,
    });
  try {
    const blob = await exportSvgAnimation({
      ...o.options,
      duration,
      cyclic: cycles(repeat),
      signal: o.signal,
      lookahead: 1,
      sample: async (
        time,
      ): Promise<{ result: GardenResult; camera: PlotCamera }> => {
        const progress = progressAt(time, repeat, "steady");
        const camera = o.camera?.(progress) ?? o.drawing.camera;
        const patch = detail
          ? await detail.at(progress)
          : { request: o.request, result: o.drawing.result };
        if (progress === 0 || progress === 1)
          return { result: patch.result, camera };
        const result = framed(
          patch.result,
          await client.gardenFrame({ garden: patch.request, progress }),
        );
        return { result, camera };
      },
      draw: ({ result, camera }, scale) => {
        const svg = gardenSVG({ ...o.drawing, result, camera }, o.metadata);
        svg.setAttribute("width", String(Math.round(gardenPage.width * scale)));
        svg.setAttribute(
          "height",
          String(Math.round(gardenPage.height * scale)),
        );
        return new XMLSerializer().serializeToString(svg);
      },
      onProgress: (n, of) => o.progress(n / of),
    });
    const annotated = await loomMetadata(blob, o.options.format, o.metadata);
    if (o.current())
      saveFile(annotated, `apollonian-garden-glide.${o.options.format}`);
  } finally {
    o.signal.removeEventListener("abort", end);
    end();
  }
}
