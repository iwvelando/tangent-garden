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
import { threeBodyPage } from "./model";
import {
  spaceGeometryOf,
  SpaceStill,
  type SpaceDrawingProps,
} from "./SpaceDrawing";
import { shownView, type SpaceCameraMode, type SpaceView } from "./space-model";

export function spaceSVG(p: SpaceDrawingProps, metadata: unknown) {
  const text = renderToStaticMarkup(<SpaceStill {...p} metadata={metadata} />);
  return new DOMParser().parseFromString(text, "image/svg+xml")
    .documentElement as unknown as SVGSVGElement;
}

// A vector SVG, or a PNG drawn from it at the target size, each carrying the
// study's record: the SVG in its root desc, the PNG in an iTXt chunk.
export async function spaceStill(
  format: "svg" | "png",
  drawing: SpaceDrawingProps,
  metadata: object,
  current: () => boolean = () => true,
  still: Still = defaultStill,
) {
  const record = { ...metadata, ...stillRecord(still, threeBodyPage) };
  const svg = spaceSVG(drawing, record);
  const size = stillSize(still, threeBodyPage);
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
  if (current()) saveFile(blob, `three-bodies-in-space.${format}`);
}

// The motion as MP4 or animated WebP through the shared encoder. Each frame
// shows the frozen history at that frame's physical time, progress times
// the history's last time, through the camera of that progress: the manual
// camera held, or turned by the orbit. The file depends neither on playback
// nor on render speed, and runs once.
export async function spaceMovie(o: {
  drawing: SpaceDrawingProps;
  // The manual camera the motion starts from, and its mode.
  manual: SpaceView;
  mode: SpaceCameraMode;
  metadata: object;
  duration: number;
  end: number;
  options: MotionExport;
  signal: AbortSignal;
  current: () => boolean;
  progress: (p: number) => void;
}) {
  const d = o.drawing;
  // A held camera projects the history once.
  const held =
    o.mode === "hold"
      ? spaceGeometryOf(d.history, d.masses, d.frame, o.manual)
      : undefined;
  const blob = await exportSvgAnimation({
    ...o.options,
    duration: o.duration,
    cyclic: false,
    signal: o.signal,
    lookahead: 1,
    sample: async (progress) => Math.min(1, Math.max(0, progress)),
    draw: (progress, scale) => {
      const view = shownView(o.manual, o.mode, progress);
      const svg = spaceSVG(
        { ...d, view, geometry: held, time: progress * o.end },
        o.metadata,
      );
      svg.setAttribute(
        "width",
        String(Math.round(threeBodyPage.width * scale)),
      );
      svg.setAttribute(
        "height",
        String(Math.round(threeBodyPage.height * scale)),
      );
      return new XMLSerializer().serializeToString(svg);
    },
    onProgress: (n, of) => o.progress(n / of),
  });
  const annotated = await loomMetadata(blob, o.options.format, o.metadata);
  if (o.current())
    saveFile(annotated, `three-bodies-in-space-motion.${o.options.format}`);
}
