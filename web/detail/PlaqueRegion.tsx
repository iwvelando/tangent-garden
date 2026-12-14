// The detail's region over a plaque's top view (PlaqueTopView), drawn as
// the view draws: as designed, face up, R millimeters to its edge less 8
// pixels. Dragging the region moves its center. Geometry only.
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { regionCorners, type DetailRegion } from "./model";

const tenth = (v: number) => Math.round(v * 10) / 10;

export function PlaqueRegion({
  region,
  radius,
  faceDown,
  ink,
  onMove,
  onGrab,
}: {
  region: DetailRegion;
  radius: number;
  // A plaque turned over for printing: its file's y is the drawing's −y.
  faceDown: boolean;
  ink: string;
  onMove: (center: [number, number]) => void;
  // A drag of the region begins (true) or ends (false).
  onGrab?: (on: boolean) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = svg.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  // PlaqueTopView's own scale, in CSS pixels.
  const ratio = devicePixelRatio || 1;
  const size = Math.round(width * ratio) || 800;
  const k = (size / 2 - 8) / radius / ratio;
  const flip = faceDown ? -1 : 1;
  const X = (x: number) => width / 2 + x * k;
  const Y = (y: number) => width / 2 - flip * y * k;
  const drag = useRef<{ x: number; y: number; center: [number, number] }>(null);
  // iOS Safari scrolls the page under a finger on an SVG shape whatever
  // its touch-action: a touch that starts on the region is the drag's.
  const grab = useRef<SVGPolygonElement>(null);
  useEffect(() => {
    const el = grab.current;
    if (!el) return;
    const hold = (e: TouchEvent) => e.preventDefault();
    el.addEventListener("touchstart", hold, { passive: false });
    el.addEventListener("touchmove", hold, { passive: false });
    return () => {
      el.removeEventListener("touchstart", hold);
      el.removeEventListener("touchmove", hold);
    };
  }, [width > 0]);
  const points = regionCorners(region)
    .map(([x, y]) => `${X(x)},${Y(y)}`)
    .join(" ");
  return (
    <svg
      ref={svg}
      className="detail-region-overlay"
      viewBox={`0 0 ${width || 1} ${width || 1}`}
      style={{ "--detail-ink": ink } as CSSProperties}
      aria-hidden="true"
    >
      {width > 0 && Number.isFinite(k) && (
        <polygon
          ref={grab}
          className="detail-grab"
          data-region
          points={points}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = {
              x: e.clientX,
              y: e.clientY,
              center: region.center,
            };
            onGrab?.(true);
          }}
          onPointerMove={(e) => {
            const at = drag.current;
            if (!at) return;
            const dx = (e.clientX - at.x) / k,
              dy = (-(e.clientY - at.y) / k) * flip;
            onMove([tenth(at.center[0] + dx), tenth(at.center[1] + dy)]);
          }}
          onPointerUp={() => {
            drag.current = null;
            onGrab?.(false);
          }}
          onPointerCancel={() => {
            drag.current = null;
            onGrab?.(false);
          }}
        />
      )}
    </svg>
  );
}
