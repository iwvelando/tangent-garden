// The zoetrope's stills and movies. The view through the slits is drawn
// afresh by the study's own program on a canvas of the file's size, never
// enlarged from the live drawing; the plan and the flat pictures are
// vectors. A movie is whole turns of the drum, its frame k at k/fps
// seconds, so its end meets its start however long drawing takes.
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
import { exportEncoding, exportTiming } from "../export-quality";
import { mp4Sink, webpSink } from "../export-sinks";
import { loomMetadata } from "../loom/metadata";
import type { MotionExport } from "../MotionExportSettings";
import { Flat, Plan, type Drawing } from "./Figures";
import {
  throughSlits,
  turnedAt,
  zoetropePage,
  type ZoetropeBuild,
  type ZoetropeShow,
} from "./model";
import {
  createObserver,
  type Inks,
  type Moment,
  type Observer,
} from "./observer";

export const zoetropeName = (b: ZoetropeBuild, suffix = "") =>
  `zoetrope-${b.drum.count}-pictures${suffix}`;

// A canvas and observer of the file's own, released however the export
// ends.
async function offscreen<T>(
  b: ZoetropeBuild,
  inks: Inks,
  pixels: number,
  use: (observer: Observer, canvas: HTMLCanvasElement) => Promise<T>,
) {
  const canvas = document.createElement("canvas");
  const observer = createObserver(canvas);
  try {
    observer.load(b, inks, pixels);
    return await use(observer, canvas);
  } finally {
    observer.dispose();
    canvas
      .getContext("webgl2")
      ?.getExtension("WEBGL_lose_context")
      ?.loseContext();
    canvas.width = canvas.height = 0;
  }
}

// What is shown, as a PNG at the still's size or, but for the view through
// the slits, a vector SVG.
export async function zoetropeStill(o: {
  show: ZoetropeShow;
  format: "png" | "svg";
  drawing: Omit<Drawing, "metadata">;
  moment: Moment;
  metadata: object;
  still?: Still;
  current: () => boolean;
}) {
  const still = o.still ?? defaultStill,
    size = stillSize(still, zoetropePage),
    b = o.drawing.b;
  const record = { ...o.metadata, ...stillRecord(still, zoetropePage) };
  const save = (blob: Blob) => {
    const suffix = {
      slits: "",
      closer: "-closer",
      above: "-from-above",
      flat: "-flat",
    }[o.show];
    if (o.current()) saveFile(blob, `${zoetropeName(b, suffix)}.${o.format}`);
  };
  if (throughSlits(o.show)) {
    const blob = await offscreen(
      b,
      o.drawing.inks,
      size.height,
      (observer, canvas) => {
        observer.draw(o.moment, size);
        return new Promise<Blob>((resolve, reject) =>
          canvas.toBlob(
            (v) => (v ? resolve(v) : reject(new Error("PNG encoding failed."))),
            "image/png",
          ),
        );
      },
    );
    return save(await loomMetadata(blob, "png", record));
  }
  const Figure = o.show === "above" ? Plan : Flat;
  const svg = new DOMParser().parseFromString(
    renderToStaticMarkup(<Figure {...o.drawing} metadata={record} />),
    "image/svg+xml",
  ).documentElement as unknown as SVGSVGElement;
  if (o.format === "svg") return save(svgFile(svg, still.transparent));
  save(
    await loomMetadata(
      await pngFile(svg, size.width, size.height, still.transparent),
      "png",
      { ...record, ...(still.transparent && { background: "transparent" }) },
    ),
  );
}

// Whole turns of the view through the slits. Steady, each frame holds the
// last glimpses; flickering, it takes the light since the frame before.
export async function zoetropeMovie(o: {
  b: ZoetropeBuild;
  inks: Inks;
  moment: Omit<Moment, "from" | "path">;
  clockwise: boolean;
  turns: number;
  speed: number;
  metadata: object;
  options: MotionExport;
  signal: AbortSignal;
  current: () => boolean;
  progress: (share: number) => void;
}) {
  const { fps, format, settings } = o.options;
  const timing = exportTiming(o.turns / o.speed, fps, true),
    encoding = exportEncoding(settings);
  const at = (share: number) =>
    turnedAt(share * o.turns, o.b.drum, o.clockwise);
  const blob = await offscreen(
    o.b,
    o.inks,
    encoding.height,
    async (observer, canvas) => {
      const sink =
        format === "mp4" ? mp4Sink(encoding, fps) : webpSink(encoding, true);
      try {
        for (const [k, { progress, duration }] of timing.entries()) {
          o.signal.throwIfAborted();
          observer.draw(
            {
              ...o.moment,
              from: at(progress - (o.moment.held ? 0 : 1 / timing.length)),
              path: {
                turned: at(progress),
                clockwise: o.clockwise,
                backs: [],
              },
            },
            encoding,
          );
          await sink.add(canvas, duration, k);
          o.signal.throwIfAborted();
          o.progress((k + 1) / timing.length);
          // Yield, so that Cancel stays usable.
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
        const out = await sink.finish();
        o.signal.throwIfAborted();
        return out;
      } finally {
        sink.close();
      }
    },
  );
  const file = await loomMetadata(blob, format, o.metadata);
  if (o.current()) saveFile(file, `${zoetropeName(o.b, "-turning")}.${format}`);
}
