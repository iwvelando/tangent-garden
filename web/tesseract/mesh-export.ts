// A quaternion slice's shell drawn off the page at an export's own size,
// by the renderer and camera the live pane uses (./MeshPlot.tsx), for a
// still or each frame of a movie: the page is the SVG page's 1000 × 760
// scaled, framed as that page frames the drawing.
import type { ColorScheme } from "../color-schemes";
import { matte } from "../matte";
import { loopLead } from "../loop-check";
import { createRenderer } from "../spatial/renderer";
import { defaultSight } from "../spatial/sight";
import type { SpatialResult } from "../spatial/types";
import { boxReach, meshLayers, meshView } from "./MeshPlot";
import type { Layers, View } from "./types";

export function meshPainter(scheme: ColorScheme = "default") {
  const canvas = document.createElement("canvas"),
    renderer = createRenderer(canvas, scheme);
  const draw = (
    spatial: SpatialResult,
    view: View,
    layers: Layers,
    dark: boolean,
    size: { width: number; height: number },
    background?: readonly number[],
  ) => {
    renderer.setSight({ ...defaultSight, weight: layers.weight ?? "regular" });
    renderer.draw(
      meshView(view, size, boxReach(spatial)),
      meshLayers(layers),
      dark,
      size,
      background,
    );
  };
  return {
    // The drawing at this size, on the theme's background, as a canvas
    // the caller draws from before the next paint.
    paint(
      spatial: SpatialResult,
      view: View,
      layers: Layers,
      dark: boolean,
      size: { width: number; height: number },
    ) {
      renderer.upload(spatial);
      draw(spatial, view, layers, dark, size);
      return canvas;
    },
    // A still: on the background, or without it, its alpha from the page
    // drawn over black and over white (../matte.ts).
    async png(
      spatial: SpatialResult,
      view: View,
      layers: Layers,
      dark: boolean,
      size: { width: number; height: number },
      transparent: boolean,
    ): Promise<Blob> {
      renderer.upload(spatial);
      let out = canvas;
      if (transparent) {
        draw(spatial, view, layers, dark, size, [0, 0, 0]);
        const black = renderer.pixels();
        draw(spatial, view, layers, dark, size, [1, 1, 1]);
        const white = renderer.pixels();
        out = document.createElement("canvas");
        out.width = size.width;
        out.height = size.height;
        out
          .getContext("2d")!
          .putImageData(
            new ImageData(matte(black, white), size.width, size.height),
            0,
            0,
          );
      } else draw(spatial, view, layers, dark, size);
      return new Promise<Blob>((resolve, reject) =>
        out.toBlob(
          (b) => (b ? resolve(b) : reject(new Error("PNG encoding failed."))),
          "image/png",
        ),
      );
    },
    dispose() {
      renderer.dispose();
      canvas
        .getContext("webgl")
        ?.getExtension("WEBGL_lose_context")
        ?.loseContext();
    },
  };
}

// Why a quaternion slice's frame at the end of a motion is not its frame
// at the start, or null when a loop can join them: the same shell, number
// for number, seen from the same camera.
export function meshLoopRefusal(
  start: { spatial: SpatialResult; view: View },
  end: { spatial: SpatialResult; view: View },
  advice: string,
): string | null {
  const a = start.spatial.implicit,
    b = end.spatial.implicit;
  const same = (x?: ArrayLike<number>, y?: ArrayLike<number>) =>
    (x?.length ?? 0) === (y?.length ?? 0) &&
    Array.prototype.every.call(x ?? [], (v: number, i: number) => v === y![i]);
  if (
    !same(a?.positions, b?.positions) ||
    !same(a?.triangles, b?.triangles) ||
    JSON.stringify(a?.sections) !== JSON.stringify(b?.sections)
  )
    return `${loopLead} the shell at the end differs from the shell at the start.${advice}`;
  if (JSON.stringify(start.view) !== JSON.stringify(end.view))
    return `${loopLead} the camera at the end differs from the camera at the start.${advice}`;
  return null;
}
