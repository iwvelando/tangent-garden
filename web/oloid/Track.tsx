// One cycle of the print's rolling track, seen from above, with what the
// print leaves on it (physical.OloidTrack): the strip its contact lines
// sweep; for halves, the seam's whole contact lines and C1's edge, which
// every line ends on; for one piece, the line it stood on and the lines
// supports touched; and lines at risk from coarse facets. The floor ends of
// every line are Go's (oloidFrames), so a mark lies where the body rolls over
// it. Geometry only: its legend and words sit beside it.
import { useMemo } from "react";
import type { FramesReply } from "./model";
import type { Mark, PrintInks } from "./physical";

// The contact lines the drawing needs: a steady grid over one cycle, each
// mark's ends, and the seam line at the cycle's end, which is its start's.
const perSheet = 60;
export function trackLines(marks: readonly Mark[]): number[] {
  const all = new Set<number>(marks.flatMap((m) => [m.from, m.to]));
  for (let i = 0; i <= 4 * perSheet; i++) all.add(i / perSheet);
  return [...all].sort((a, b) => a - b);
}

type Point = [number, number];
export function OloidTrack({
  frames,
  marks,
  inks,
  label,
  stale,
}: {
  frames: FramesReply;
  marks: readonly Mark[];
  inks: PrintInks;
  label: string;
  stale: boolean;
}) {
  const t = useMemo(() => {
    const phi = [...frames.phi];
    // The page's y runs down, the floor's y up.
    const one = phi.map((_, i): Point => [
      frames.ends[6 * i],
      -frames.ends[6 * i + 1],
    ]);
    const two = phi.map((_, i): Point => [
      frames.ends[6 * i + 3],
      -frames.ends[6 * i + 4],
    ]);
    const all = [...one, ...two];
    const xs = all.map((p) => p[0]),
      ys = all.map((p) => p[1]);
    const x0 = Math.min(...xs),
      y0 = Math.min(...ys),
      w = Math.max(...xs) - x0,
      h = Math.max(...ys) - y0;
    const pad = 0.04 * w;
    return {
      phi,
      one,
      two,
      unit: w / 400,
      box: `${x0 - pad} ${y0 - pad} ${w + 2 * pad} ${h + 2 * pad}`,
    };
  }, [frames]);
  const path = (ps: Point[]) => ps.map((p) => p.join(" ")).join(" L ");
  const at = (phi: number) => t.phi.indexOf(phi);
  const region = (from: number, to: number) => {
    const a = at(from),
      b = at(to);
    return `M ${path([...t.one.slice(a, b + 1), ...t.two.slice(a, b + 1).reverse()])} Z`;
  };
  const line = (phi: number) => {
    const i = at(phi);
    return {
      x1: t.one[i][0],
      y1: t.one[i][1],
      x2: t.two[i][0],
      y2: t.two[i][1],
    };
  };
  const seams = marks.some((m) => m.kind === "seam");
  // A line at the cycle's start is met again at its end.
  const lines = (kind: Mark["kind"]) => {
    const phis = marks.filter((m) => m.kind === kind).map((m) => m.from);
    return phis.includes(0) ? [...phis, 4] : phis;
  };
  return (
    <svg
      className="oloid-track"
      viewBox={t.box}
      role="img"
      aria-label={label}
      data-stale={stale || undefined}
    >
      <path d={region(0, 4)} fill={inks.surface} fillOpacity={0.28} />
      {marks
        .filter((m) => m.kind === "support")
        .map((m) => (
          <path
            key={`support-${m.from}`}
            data-mark="support"
            data-phi={m.from}
            data-to={m.to}
            d={region(m.from, m.to)}
            fill={inks.support}
          />
        ))}
      {Array.from({ length: 33 }, (_, i) => i / 8).map((phi) => {
        // The nearest line of the grid.
        const i = t.phi.findIndex((p) => p >= phi - 1e-9);
        return (
          <line
            key={phi}
            x1={t.one[i][0]}
            y1={t.one[i][1]}
            x2={t.two[i][0]}
            y2={t.two[i][1]}
            stroke={inks.surface}
            strokeOpacity={0.5}
            strokeWidth={0.6 * t.unit}
          />
        );
      })}
      {marks
        .filter((m) => m.kind === "facets")
        .map((m) => (
          <path
            key={`facets-${m.from}`}
            data-mark="facets"
            data-phi={m.from}
            data-to={m.to}
            d={region(m.from, m.to)}
            fill={inks.halfB}
            fillOpacity={0.75}
          />
        ))}
      <path
        d={`M ${path(t.one)}`}
        data-mark={seams ? "edge" : undefined}
        fill="none"
        stroke={seams ? inks.line : inks.surface}
        strokeWidth={(seams ? 2.2 : 0.8) * t.unit}
      />
      <path
        d={`M ${path(t.two)}`}
        fill="none"
        stroke={inks.surface}
        strokeWidth={0.8 * t.unit}
      />
      {lines("seam").map((phi) => (
        <line
          key={`seam-${phi}`}
          data-mark="seam"
          data-phi={phi}
          {...line(phi)}
          stroke={inks.line}
          strokeWidth={2.2 * t.unit}
          strokeLinecap="round"
        />
      ))}
      {lines("rest").map((phi) => (
        <line
          key={`rest-${phi}`}
          data-mark="rest"
          data-phi={phi}
          {...line(phi)}
          stroke={inks.line}
          strokeWidth={4 * t.unit}
          strokeLinecap="round"
        />
      ))}
    </svg>
  );
}
