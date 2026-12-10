// The 4D notebook's loop check (see ../loop-check.ts), loaded only when a
// loop is played, since it draws with React's static renderer as export
// does. Whole turns and slice passages end where they start by
// construction; the check confirms it on the drawing itself.
import { renderToStaticMarkup } from "react-dom/server";
import { Composition } from "./Composition";
import type { EngineClient } from "../engine-client";
import { exportBaseSize, type ExportLayout } from "../export-quality";
import { loopRefusal } from "../loop-check";
import { meshLoopRefusal } from "./mesh-export";
import { objects } from "./objects";
import { createTesseractPhraseSampler, type PhraseSession } from "./phrase";
import { flightViews, type TesseractPath } from "./path";
import {
  sample,
  type Config,
  type Layers,
  type Motion,
  type Result,
  type View,
} from "./types";

// Why the drawing at the end of the motion is not the drawing at its
// start, or null when a loop can join them.
export async function tesseractLoopGap(o: {
  client: EngineClient;
  config: Config;
  motion: Motion;
  view: View;
  diagramView: View;
  layers: Layers;
  layout?: ExportLayout;
  // A prepared phrase, whose start and end are compared in both views.
  phrase?: Pick<PhraseSession, "compiled" | "original">;
  // Key views the camera flies, compared at both ends too, and the study
  // as drawn, which a flight over the still keeps.
  flight?: { path: TesseractPath; cyclic: boolean };
  still?: { config: Config; result: Result };
}): Promise<string | null> {
  // The same study at both ends draws the same frame: the engine is
  // deterministic, so nothing needs computing (a whole turn or circle of a
  // study that samples its end as its start).
  if (
    !o.phrase &&
    !o.flight &&
    !o.still &&
    JSON.stringify(sample(o.config, o.motion, 0)) ===
      JSON.stringify(sample(o.config, o.motion, 1))
  )
    return null;
  const size = exportBaseSize(o.layout);
  const phrased = o.phrase
    ? createTesseractPhraseSampler({
        phrase: o.phrase.compiled,
        original: o.phrase.original,
      })
    : null;
  // A quaternion slice's shell is drawn by WebGL, not as markup: its two
  // ends are compared as data.
  const frameAt = async (p: number) => {
    const frame = phrased
      ? await phrased(p * o.phrase!.compiled.duration, o.client)
      : null;
    const config =
        frame?.config ?? o.still?.config ?? sample(o.config, o.motion, p),
      result =
        frame?.result ?? o.still?.result ?? (await o.client.tesseract(config));
    const views =
      frame ??
      (o.flight && flightViews(o.flight.path, o.config, p, o.flight.cyclic, o));
    return { result, view: views?.view ?? o.view };
  };
  if (objects[o.config.object].sample) {
    const [a, b] = [await frameAt(0), await frameAt(1)];
    if (a.result.quaternion && b.result.quaternion)
      return meshLoopRefusal(
        { spatial: a.result.quaternion.spatial, view: a.view },
        { spatial: b.result.quaternion.spatial, view: b.view },
        " Choose Back and forth.",
      );
  }
  const draw = async (p: number) => {
    const frame = phrased
      ? await phrased(p * o.phrase!.compiled.duration, o.client)
      : null;
    const config =
        frame?.config ?? o.still?.config ?? sample(o.config, o.motion, p),
      result =
        frame?.result ?? o.still?.result ?? (await o.client.tesseract(config));
    const views =
      frame ??
      (o.flight && flightViews(o.flight.path, o.config, p, o.flight.cyclic, o));
    return renderToStaticMarkup(
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width={size.width}
        height={size.height}
        viewBox={`0 0 ${size.width} ${size.height}`}
      >
        <Composition
          {...o}
          {...(views && { view: views.view, diagramView: views.diagramView })}
          dark={false}
          config={config}
          result={result}
        />
      </svg>,
    );
  };
  return loopRefusal(
    await draw(0),
    await draw(1),
    " Choose Back and forth.",
    size,
  );
}
