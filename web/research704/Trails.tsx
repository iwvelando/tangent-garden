// A long history's faint whole path and trails, on canvases beneath the
// drawing's SVG. A whole trail only grows as the motion plays, so a frame
// strokes what is new instead of painting the path again.
import { useLayoutEffect, useRef, useState } from "react";
import { threeBodyPage } from "../threebody/model";
import type { LineWeight } from "../line-weight";
import { svgStroke } from "../line-weight";
import { span, type Nodes, type PageMap } from "./nodes";

const { width, height } = threeBodyPage;
// The last frame's strokes, for the bench.
export const painted = { ghost: 0, trail: 0, redraws: 0 };

export function Trails(p: {
  nodes: Nodes;
  map: PageMap;
  inks: readonly string[];
  weight: LineWeight;
  ghost: boolean;
  from: number;
  time: number;
  end: number;
  // Only a trail that starts at 0 is grown.
  whole: boolean;
  dashed?: boolean;
}) {
  const ghost = useRef<HTMLCanvasElement>(null),
    trail = useRef<HTMLCanvasElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0, dpr: 1 });
  useLayoutEffect(() => {
    const el = trail.current!;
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
  const stroke = svgStroke(p.weight);
  const pen = (
    el: HTMLCanvasElement,
    regular: number,
    dash: number[],
  ): CanvasRenderingContext2D => {
    const ctx = el.getContext("2d")!;
    const k = box.w / width;
    ctx.setTransform(k, 0, 0, k, 0, (box.h - height * k) / 2);
    const s = stroke(regular);
    ctx.lineWidth = s.vectorEffect ? box.dpr / k : s.strokeWidth;
    ctx.lineJoin = ctx.lineCap = "round";
    ctx.setLineDash(p.dashed ? dash : []);
    return ctx;
  };
  const clear = (el: HTMLCanvasElement) => {
    if (el.width !== box.w || el.height !== box.h) {
      el.width = box.w;
      el.height = box.h;
    } else {
      const ctx = el.getContext("2d")!;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, el.width, el.height);
    }
  };
  const where = JSON.stringify([p.map, p.inks, p.weight, box]);
  useLayoutEffect(() => {
    const el = ghost.current!;
    if (!box.w) return;
    const began = performance.now();
    clear(el);
    if (p.ghost) {
      const ctx = pen(el, 1, [5, 5]);
      ctx.globalAlpha = 0.22;
      for (let i = 0; i < 3; i++) {
        ctx.strokeStyle = p.inks[i];
        ctx.beginPath();
        span(p.nodes, p.map, i, 0, p.end, ctx);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    painted.ghost = performance.now() - began;
  }, [p.nodes, where, p.ghost, p.end]);
  const drawn = useRef<{ key: string; nodes?: Nodes; to: number }>({
    key: "",
    to: 0,
  });
  useLayoutEffect(() => {
    const el = trail.current!;
    if (!box.w) return;
    const began = performance.now();
    const d = drawn.current;
    const grow =
      p.whole &&
      !p.dashed &&
      d.key === where &&
      d.nodes === p.nodes &&
      p.time >= d.to;
    if (!grow) {
      clear(el);
      painted.redraws++;
    }
    const from = grow ? d.to : p.from;
    if (p.time > from) {
      const ctx = pen(el, 1.6, [7, 5]);
      for (let i = 0; i < 3; i++) {
        ctx.strokeStyle = p.inks[i];
        ctx.beginPath();
        span(p.nodes, p.map, i, from, p.time, ctx);
        ctx.stroke();
      }
    }
    drawn.current = {
      key: p.whole ? where : "",
      nodes: p.nodes,
      to: p.time,
    };
    painted.trail = performance.now() - began;
  }, [p.nodes, where, p.from, p.time, p.whole, p.dashed]);
  return (
    <>
      <canvas ref={ghost} className="research704-canvas" aria-hidden="true" />
      <canvas
        ref={trail}
        className="research704-canvas research704-trail"
        aria-hidden="true"
      />
    </>
  );
}
