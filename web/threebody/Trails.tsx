// A very long history's faint whole paths and trails, on canvases beneath
// the drawing's SVG. A whole trail only grows as the motion plays, so a
// frame strokes what is new instead of writing the path out again: at
// 10,000 time units an SVG's path text runs to tens of megabytes a frame.
// Each body's trail has a canvas of its own, so they overlap as an SVG's
// paths do however they grew. Stills and movies draw every history as SVG.
import { useLayoutEffect, useRef, useState } from "react";
import { svgStroke, type LineWeight } from "../line-weight";
import { trace, type PageMap, type Steps } from "./kept";
import { threeBodyPage } from "./model";

const { width, height } = threeBodyPage;
const bodies = [0, 1, 2];

// The most kept steps drawn live as SVG: an iPhone played 14,031 of them,
// whole, at 59 frames a second, and a desktop falls below 30 at 20,000.
export const mostLiveSteps = 15000;

export function Trails(p: {
  steps: Steps;
  map: PageMap;
  inks: readonly string[];
  weight: LineWeight;
  ghost: boolean;
  from: number;
  time: number;
  end: number;
  // A trail from the start, which only grows as time does.
  whole: boolean;
  // A twin's dashes, for its whole path and its trail.
  dashes?: { ghost: string; trail: string };
}) {
  const ghost = useRef<HTMLCanvasElement>(null),
    trails = useRef<HTMLCanvasElement[]>([]);
  const [box, setBox] = useState({ w: 0, h: 0, dpr: 1 });
  useLayoutEffect(() => {
    const el = ghost.current!;
    const measure = () =>
      setBox((b) => {
        const dpr = Math.min(3, devicePixelRatio || 1),
          w = Math.round(el.clientWidth * dpr),
          h = Math.round(el.clientHeight * dpr);
        return b.w === w && b.h === h ? b : { w, h, dpr };
      });
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const stroke = (
    el: HTMLCanvasElement,
    i: number,
    regular: number,
    dash: string | undefined,
    from: number,
    to: number,
  ) => {
    const ctx = el.getContext("2d")!;
    const k = box.w / width,
      s = svgStroke(p.weight)(regular);
    ctx.setTransform(k, 0, 0, k, 0, (box.h - height * k) / 2);
    ctx.lineWidth = s.vectorEffect ? box.dpr / k : s.strokeWidth;
    ctx.lineJoin = ctx.lineCap = "round";
    ctx.setLineDash(dash ? dash.split(" ").map(Number) : []);
    ctx.strokeStyle = p.inks[i];
    ctx.beginPath();
    trace(p.steps, p.map, i, from, to, ctx);
    ctx.stroke();
  };
  const clear = (el: HTMLCanvasElement) => {
    // Setting a size clears too.
    el.width = box.w;
    el.height = box.h;
  };
  const where = JSON.stringify([p.map, p.inks, p.weight, p.dashes, box]);
  useLayoutEffect(() => {
    if (!box.w) return;
    clear(ghost.current!);
    if (p.ghost)
      for (const i of bodies)
        stroke(ghost.current!, i, 1, p.dashes?.ghost, 0, p.end);
  }, [p.steps, where, p.ghost, p.end]);
  // What the trails' canvases hold: whole trails to a time.
  const held = useRef<{ where: string; steps: Steps; to: number } | null>(null);
  useLayoutEffect(() => {
    if (!box.w) return;
    const h = held.current;
    const grows =
      !!h &&
      p.whole &&
      !p.dashes &&
      h.where === where &&
      h.steps === p.steps &&
      p.time >= h.to;
    if (!grows) trails.current.forEach(clear);
    const from = grows ? h.to : p.from;
    if (p.time > from)
      for (const i of bodies)
        stroke(trails.current[i], i, 1.6, p.dashes?.trail, from, p.time);
    held.current = p.whole ? { where, steps: p.steps, to: p.time } : null;
  }, [p.steps, where, p.from, p.time, p.whole]);
  return (
    <>
      <canvas
        ref={ghost}
        className="threebody-canvas"
        style={{ opacity: 0.22 }}
        aria-hidden="true"
      />
      {bodies.map((i) => (
        <canvas
          key={i}
          ref={(el) => {
            if (el) trails.current[i] = el;
          }}
          data-body={i + 1}
          className="threebody-canvas"
          style={{ opacity: 0.85 }}
          aria-hidden="true"
        />
      ))}
    </>
  );
}
