// A quaternion Julia slice's shell, drawn by the 3D notebook's renderer
// (../spatial/renderer.ts) where the SVG plot would be, with the plot's
// own camera and gestures (useViewGestures in ./Plot.tsx). The 4D view's
// yaw and pitch turn the drawing as the SVG projector does; its zoom and
// pan, in the 1000 × 760 page's units, frame it as that page would be
// fitted into the canvas.
import { useEffect, useRef, useState } from "react";
import type { ColorScheme } from "../color-schemes";
import { createRenderer, defaultLayers } from "../spatial/renderer";
import type {
  View as SpatialView,
  Layers as SpatialLayers,
} from "../spatial/scene";
import { defaultSight } from "../spatial/sight";
import type { SpatialResult } from "../spatial/types";
import { objects } from "./objects";
import { useViewGestures } from "./Plot";
import { initialView, type Config, type Layers, type View } from "./types";

// The radius the 4D view frames at zoom 1: the page's half-height holds
// 380/310 of it, as the SVG projector draws a result of this radius.
export const meshFrame = 1;

// The renderer's camera for a 4D view on a page of this size. The SVG
// page (1000 × 760, met in its box) shows 380/310 · ρ/zoom above and
// below its middle where the box is wider than the page, and 500/310 ·
// ρ/zoom either side where it is narrower; the renderer's turntable shows
// 1.16 r/zoom across the box's shorter side, so r follows. It keeps depth
// within 4r of the middle, so r and zoom grow together until that holds
// the drawn box's corners, reach from the middle, which leaves the page
// unchanged.
export function meshView(
  view: View,
  size: { width: number; height: number },
  reach: number,
): SpatialView {
  const aspect = size.width / size.height,
    unit = meshFrame / (310 * view.zoom),
    half = aspect >= 1000 / 760 ? 380 * unit : (500 * unit) / aspect,
    shorter = aspect >= 1 ? half : half * aspect,
    radius = (shorter * view.zoom) / 1.16,
    k = Math.max(1, reach / (4 * radius));
  return {
    center: { x: 0, y: 0, z: 0 },
    radius: radius * k,
    yaw: view.yaw,
    pitch: view.pitch,
    zoom: view.zoom * k,
    // Page units to the drawing's: right and down on the page are the
    // renderer's +x and −y.
    panX: view.panX * unit,
    panY: -view.panY * unit,
  };
}

// How far the drawn box's corners lie from its middle.
export function boxReach(spatial: SpatialResult) {
  const b = spatial.implicit?.box;
  return b
    ? Math.hypot(
        Math.max(-b.xMin, b.xMax),
        Math.max(-b.yMin, b.yMax),
        Math.max(-b.zMin, b.zMax),
      )
    : 0;
}

// The renderer's layers for the 4D notebook's: the shaded shell is the
// faces layer, its sections the edges layer.
export function meshLayers(layers: Layers): SpatialLayers {
  return {
    ...defaultLayers,
    surface: layers.faces,
    sections: layers.edges,
    box: false,
    planes: false,
  };
}

export function MeshPlot({
  spatial,
  config,
  dark,
  scheme,
  layers,
  view,
  onView,
  id = "tesseract-artwork",
  home = initialView,
}: {
  spatial: SpatialResult;
  config: Config;
  dark: boolean;
  scheme?: ColorScheme;
  layers: Layers;
  view: View;
  onView: (v: View) => void;
  id?: string;
  home?: View;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<ReturnType<typeof createRenderer> | null>(null);
  const [failure, setFailure] = useState("");
  // The canvas's size in CSS pixels, redrawn when it changes.
  const [size, setSize] = useState({ width: 0, height: 0 });
  const handlers = useViewGestures({ ref, view, onView, home });
  // What the drawing shows lives here, not on the device, so a renderer
  // rebuilt on a restored context draws it again.
  const shown = useRef({ spatial, view, layers, dark, size });
  shown.current = { spatial, view, layers, dark, size };
  const draw = () => {
    const r = renderer.current,
      { spatial, view, layers, dark, size } = shown.current;
    if (!r || !size.width || !size.height) return;
    r.setSight({ ...defaultSight, weight: layers.weight ?? "regular" });
    r.draw(meshView(view, size, boxReach(spatial)), meshLayers(layers), dark);
  };
  useEffect(() => {
    const canvas = ref.current!;
    const build = () => {
      try {
        renderer.current = createRenderer(canvas, scheme);
        renderer.current.upload(shown.current.spatial);
        setFailure("");
        draw();
      } catch (e) {
        renderer.current = null;
        setFailure((e as Error).message);
      }
    };
    // A phone can drop a page's WebGL context, as a GPU reset can: the
    // drawing returns when the browser restores it, which asking for
    // requires preventDefault (as the 3D notebook's, ../spatial/SpatialPlot).
    const lose = (e: Event) => {
      e.preventDefault();
      renderer.current = null;
      setFailure(
        "The 3D graphics context was lost. The drawing returns when the browser restores it; if it does not, reload the page.",
      );
    };
    canvas.addEventListener("webglcontextlost", lose);
    canvas.addEventListener("webglcontextrestored", build);
    build();
    return () => {
      canvas.removeEventListener("webglcontextlost", lose);
      canvas.removeEventListener("webglcontextrestored", build);
      renderer.current?.dispose();
      renderer.current = null;
    };
  }, [scheme]);
  useEffect(() => {
    const el = ref.current!;
    const observer = new ResizeObserver(() =>
      setSize({ width: el.clientWidth, height: el.clientHeight }),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    renderer.current?.upload(spatial);
  }, [spatial, scheme]);
  useEffect(draw, [spatial, view, layers, dark, scheme, size]);
  return (
    <>
      <canvas
        ref={ref}
        id={id}
        data-representation={config.mode}
        data-kind="mesh"
        data-triangles={(spatial.implicit?.triangles.length ?? 0) / 3}
        role="img"
        aria-label={
          objects[config.object].viewingLabel?.(config) ??
          "Interactive 3D drawing. Drag to orbit; shift-drag or two fingers to pan; scroll or pinch to zoom."
        }
        tabIndex={0}
        style={{ touchAction: "none" }}
        {...handlers}
      />
      {failure && (
        <p role="alert" className="mesh-render-error">
          {failure}
        </p>
      )}
    </>
  );
}
