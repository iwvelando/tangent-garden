import type { ColorScheme } from "../color-schemes";
import { renderToStaticMarkup } from "react-dom/server";
import { Composition } from "./Composition";
import { EngineClient, exportEngineCount } from "../engine-client";
import { objects } from "./objects";
import { meshPainter } from "./mesh-export";
import { mp4Sink, webpSink } from "../export-sinks";
import {
  exportBaseSize,
  exportEncoding,
  exportTiming,
} from "../export-quality";
import type { MotionExport } from "./AnimationPanel";
import { cycles, progressAt, type Pace, type Repeat } from "../timing";
import { createTesseractPhraseSampler, type PhraseSession } from "./phrase";
import { flightViews, type TesseractPath } from "./path";
import {
  sample,
  type Config,
  type Motion,
  type Result,
  type View,
  type Layers,
} from "./types";
export async function exportMotion(
  o: MotionExport & {
    config: Config;
    motion: Motion;
    view: View;
    diagramView?: View;
    layers: Layers;
    dark: boolean;
    scheme?: ColorScheme;
    duration: number;
    repeat: Repeat;
    pace: Pace;
    // A prepared phrase, which supplies each frame's study and both views.
    phrase?: Pick<PhraseSession, "compiled" | "original">;
    // Key views the camera flies at the motion's progress, and the study as
    // drawn, which a flight over the still keeps: playback's own.
    flight?: { path: TesseractPath; cyclic: boolean };
    still?: { config: Config; result: Result };
    signal: AbortSignal;
    onProgress: (n: number, total: number) => void;
  },
) {
  // A repeating animation leaves out its end, which is its start again,
  // and its WebP loops forever (../timing.ts).
  const duration = o.phrase?.compiled.duration ?? o.duration,
    timing = exportTiming(duration, o.fps, cycles(o.repeat)),
    encoding = exportEncoding(o.settings),
    size = exportBaseSize(o.settings.layout);
  const client = new EngineClient(),
    canvas = document.createElement("canvas");
  // A phrase's frames come from the sampler playback uses, on this
  // export's own engine.
  const phrased = o.phrase
    ? createTesseractPhraseSampler({
        phrase: o.phrase.compiled,
        original: o.phrase.original,
      })
    : null;
  canvas.width = encoding.width;
  canvas.height = encoding.height;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) {
    client.dispose();
    throw new Error("Canvas drawing is unavailable.");
  }
  let sink: ReturnType<typeof mp4Sink> | undefined,
    painter: ReturnType<typeof meshPainter> | undefined;
  const helpers: EngineClient[] = [];
  try {
    sink =
      o.format === "mp4"
        ? mp4Sink(encoding, o.fps)
        : webpSink(encoding, o.loop || cycles(o.repeat));
    // An object that allows more playback lanes computes frames ahead on
    // as many engines as an export may use, each frame's on its own, and
    // they are drawn in order; others draw each frame as it is computed.
    const lanes =
      phrased || o.still || !objects[o.config.object].playbackLanes
        ? 1
        : Math.min(
            objects[o.config.object].playbackLanes!,
            exportEngineCount(),
          );
    for (let k = 1; k < lanes; k++) helpers.push(new EngineClient());
    const ahead = new Map<number, Promise<Result>>();
    const computed = (i: number) => {
      for (let j = i; j < Math.min(timing.length, i + lanes); j++)
        if (!ahead.has(j)) {
          const config = sample(
            o.config,
            o.motion,
            progressAt(timing[j].progress, o.repeat, o.pace),
          );
          const result = [client, ...helpers][j % lanes].tesseract(config);
          // A frame left behind by an abort is never awaited.
          result.catch(() => {});
          ahead.set(j, result);
        }
      const result = ahead.get(i)!;
      ahead.delete(i);
      return result;
    };
    for (let i = 0; i < timing.length; i++) {
      o.signal.throwIfAborted();
      const frame = phrased
        ? await phrased(
            progressAt(timing[i].progress, o.repeat, "steady") * duration,
            client,
          )
        : null;
      const p = progressAt(timing[i].progress, o.repeat, o.pace);
      const config =
          frame?.config ?? o.still?.config ?? sample(o.config, o.motion, p),
        result =
          frame?.result ??
          o.still?.result ??
          (await (lanes > 1 ? computed(i) : client.tesseract(config)));
      const views =
        frame ??
        (o.flight &&
          flightViews(o.flight.path, o.config, p, o.flight.cyclic, {
            view: o.view,
            diagramView: o.diagramView ?? o.view,
          }));
      o.signal.throwIfAborted();
      // A quaternion slice's shell is drawn by WebGL at the movie's size.
      if (result.quaternion) {
        painter ??= meshPainter(o.scheme);
        ctx.drawImage(
          painter.paint(
            result.quaternion.spatial,
            views?.view ?? o.view,
            o.layers,
            o.dark,
            { width: canvas.width, height: canvas.height },
          ),
          0,
          0,
        );
        await sink.add(canvas, timing[i].duration, i);
        o.signal.throwIfAborted();
        o.onProgress(i + 1, timing.length);
        await new Promise((r) => setTimeout(r, 0));
        continue;
      }
      const markup = renderToStaticMarkup(
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width={encoding.width}
          height={encoding.height}
          viewBox={`0 0 ${size.width} ${size.height}`}
        >
          <Composition
            {...o}
            {...(views && {
              view: views.view,
              diagramView: views.diagramView,
            })}
            layout={o.settings.layout}
            config={config}
            result={result}
          />
        </svg>,
      );
      const url = URL.createObjectURL(
        new Blob([markup], { type: "image/svg+xml" }),
      );
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        o.signal.throwIfAborted();
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      } finally {
        URL.revokeObjectURL(url);
      }
      await sink.add(canvas, timing[i].duration, i);
      o.signal.throwIfAborted();
      o.onProgress(i + 1, timing.length);
      await new Promise((r) => setTimeout(r, 0));
    }
    const blob = await sink.finish();
    o.signal.throwIfAborted();
    return blob;
  } finally {
    sink?.close();
    painter?.dispose();
    helpers.forEach((h) => h.dispose());
    client.dispose();
  }
}
