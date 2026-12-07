import { loomMetadata } from "./metadata";
import { renderToStaticMarkup } from "react-dom/server";
import { PairedDrawing, type DrawingProps } from "./Drawing";
import { pngFile, svgFile, saveFile } from "../export-image";
import { exportSvgAnimation } from "../export-animation";
import {
  defaultStill,
  stillSize,
  stillRecord,
  type Still,
} from "../export-image";
import type { MotionExport } from "../MotionExportSettings";
import { loomReveal } from "./reveal";
import { variant } from "../research587/probe";

import type { PlotCamera } from "../planar-link";
import {
  loomFrame,
  mapMotion,
  mapText,
  poleExclusion,
  type LoomStudy,
  type LoomMarker,
  type LoomResult,
} from "./model";
export function pairedSVG(
  source: DrawingProps,
  image: DrawingProps,
  metadata: unknown,
) {
  const text = renderToStaticMarkup(
    <PairedDrawing source={source} image={image} metadata={metadata} />,
  );
  return new DOMParser().parseFromString(text, "image/svg+xml")
    .documentElement as unknown as SVGSVGElement;
}
export async function loomStill(
  format: "svg" | "png",
  source: DrawingProps,
  image: DrawingProps,
  metadata: unknown,
  current: () => boolean = () => true,
  still: Still = defaultStill,
) {
  const record = {
    ...(metadata as object),
    ...stillRecord(still, { width: 2000, height: 760 }),
  };
  const svg = pairedSVG(source, image, record);
  const blob =
    format === "svg"
      ? svgFile(svg, still.transparent)
      : await loomMetadata(
          await pngFile(
            svg,
            stillSize(still, { width: 2000, height: 760 }).width,
            stillSize(still, { width: 2000, height: 760 }).height,
            still.transparent,
          ),
          "png",
          record,
        );
  if (current())
    saveFile(
      blob,
      `complex-${mapText(metadata as Parameters<typeof mapText>[0]).kind}.${format}`,
    );
}
export async function loomMovie(o: {
  study: LoomStudy;
  source: DrawingProps;
  image: DrawingProps;
  metadata: unknown;
  options: MotionExport;
  signal: AbortSignal;
  current: () => boolean;
  marker: (q: ReturnType<typeof loomFrame>) => Promise<LoomMarker>;
  frame: (q: ReturnType<typeof loomFrame>) => Promise<LoomResult>;
  // Each pane's camera at a frame's progress, while the panes fly; the
  // same function playback draws them with.
  cameras?: (p: number) => { source: PlotCamera; image: PlotCamera };
  // A flight over the drawing's marker: it never moves, so no frame asks
  // the engine for it. A reveal's last frame shows it too.
  still?: LoomMarker;
  // The drawing a reveal draws up to each frame's progress.
  reveal?: LoomResult;
  progress: (p: number) => void;
}) {
  const blob = await exportSvgAnimation({
    ...o.options,
    duration: o.study.duration,
    settings: { ...o.options.settings, layout: "columns" },
    signal: o.signal,
    lookahead: 1,
    sample: async (p) => {
      const request = loomFrame(o.study, p);
      if (o.reveal) {
        const frame = loomReveal(o.reveal, p);
        const marker = frame.marker ?? o.still!;
        return {
          request,
          result: frame.result,
          marker,
          // The member being drawn, or the study's once the drawing is whole.
          selected: marker.member,
          progress: p,
          cameras: o.cameras?.(p),
        };
      }
      const result = mapMotion(o.study) ? await o.frame(request) : undefined;
      if (result && result.numericEntries > 2000000)
        throw new Error("The loom exceeded its retained geometry budget.");
      return {
        request,
        result,
        marker: result?.marker ?? o.still ?? (await o.marker(request)),
        cameras: o.cameras?.(p),
      };
    },
    draw: ({ request, result, marker, cameras, selected, progress }) => {
      const geometry = result ? { result } : {};
      const exclusion = poleExclusion(
        request,
        o.study.showExclusion ?? true,
        result ?? o.source.result,
      );
      // #587's trial: the markup itself, without parsing it into a DOM and
      // serializing it back.
      const paired = (
        source: DrawingProps,
        image: DrawingProps,
        metadata: unknown,
      ) =>
        variant("loom-direct")
          ? renderToStaticMarkup(
              <PairedDrawing
                source={source}
                image={image}
                metadata={metadata}
              />,
            )
          : new XMLSerializer().serializeToString(
              pairedSVG(source, image, metadata),
            );
      return paired(
        {
          ...o.source,
          ...geometry,
          exclusion,
          marker,
          ...(selected !== undefined && { selected }),
          ...(cameras && { camera: cameras.source }),
        },
        {
          ...o.image,
          ...geometry,
          marker,
          ...(selected !== undefined && { selected }),
          ...(cameras && { camera: cameras.image }),
        },
        {
          ...(o.metadata as object),
          ...(progress !== undefined && { progress }),
          parameter: marker.parameter,
          mapParameter: request.mapParameter,
          ...(request.wrap !== undefined && { wrap: request.wrap }),
          ...(request.fold !== undefined && { fold: request.fold }),
        },
      );
    },
    onProgress: (n, total) => o.progress(n / total),
  });
  const annotated = await loomMetadata(blob, o.options.format, o.metadata);
  if (o.current())
    saveFile(
      annotated,
      `tangent-garden-complex-${mapText(o.study).kind}.${o.options.format}`,
    );
}
