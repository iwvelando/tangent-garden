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
import { RecursiveStill, type RecursiveDrawingProps } from "./Drawing";
import { generationAt, recursivePage, type RecursiveMotion } from "./model";

export function recursiveSVG(p: RecursiveDrawingProps, metadata: unknown) {
  const text = renderToStaticMarkup(
    <RecursiveStill {...p} metadata={metadata} />,
  );
  return new DOMParser().parseFromString(text, "image/svg+xml")
    .documentElement as unknown as SVGSVGElement;
}

const file = (p: RecursiveDrawingProps) =>
  p.result.family === "koch" ? "koch-snowflake" : "sierpinski-triangle";

// A vector SVG holding the generation's actual regions or boundary, or a
// PNG raster drawn from it at the target size, each carrying the study's
// record: the SVG in its root desc, the PNG in an iTXt chunk.
export async function recursiveStill(
  format: "svg" | "png",
  drawing: RecursiveDrawingProps,
  metadata: object,
  current: () => boolean = () => true,
  still: Still = defaultStill,
) {
  const record = {
    ...metadata,
    representation:
      format === "svg"
        ? "vector: every piece of the generation in view, as paths"
        : "raster: pixels drawn from the vector pieces; detail under a pixel drawn as the ancestors it refines",
    ...stillRecord(still, recursivePage),
  };
  const size = stillSize(still, recursivePage);
  // A PNG draws pieces under one of its pixels as their ancestors, as the
  // live drawing does; the SVG holds every piece in view.
  const svg = recursiveSVG(
    format === "png"
      ? { ...drawing, pixels: size.width / recursivePage.width }
      : drawing,
    record,
  );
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
  if (current()) saveFile(blob, `${file(drawing)}.${format}`);
}

// The generations as MP4 or animated WebP through the shared encoder. Each
// frame draws the generation its time falls in, from the one result, as
// vector SVG at the encoding's size: frames cut where the count changes.
export async function recursiveMovie(o: {
  drawing: RecursiveDrawingProps;
  metadata: object;
  motion: RecursiveMotion;
  options: MotionExport;
  signal: AbortSignal;
  current: () => boolean;
  progress: (p: number) => void;
}) {
  const n = o.drawing.result.depth;
  const blob = await exportSvgAnimation({
    ...o.options,
    duration: o.motion.duration,
    cyclic: cycles(o.motion.repeat),
    signal: o.signal,
    lookahead: 1,
    sample: async (time) =>
      generationAt(progressAt(time, o.motion.repeat, "steady"), n),
    draw: (shown, scale) => {
      // Detail under one of the movie's pixels is drawn as in a PNG.
      const svg = recursiveSVG(
        { ...o.drawing, shown, ghost: true, pixels: scale },
        o.metadata,
      );
      svg.setAttribute(
        "width",
        String(Math.round(recursivePage.width * scale)),
      );
      svg.setAttribute(
        "height",
        String(Math.round(recursivePage.height * scale)),
      );
      return new XMLSerializer().serializeToString(svg);
    },
    onProgress: (k, of) => o.progress(k / of),
  });
  const annotated = await loomMetadata(blob, o.options.format, o.metadata);
  if (o.current())
    saveFile(annotated, `${file(o.drawing)}-generations.${o.options.format}`);
}
