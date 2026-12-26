// Why a lace's tiles cannot alternate (#779): the tiles about one corner,
// low and high in turn until the last, which lies beside a low tile and a high
// one. The side it cannot settle is marked. Geometry only; the words are the
// workshop's.
import { LegendEntries } from "../Legend";
import { plotPalette } from "../palette";
import { climbInk, mix } from "../plaque-view";
import { cornerRing } from "./grade";
import type { LaceResult } from "./model";
import { sidesOf } from "./tilings";

type Scheme = Parameters<typeof plotPalette>[1];
const size = 100;

export function Obstruction({
  lace: r,
  dark,
  scheme,
}: {
  lace: LaceResult;
  dark: boolean;
  scheme: Scheme;
}) {
  const p = plotPalette(dark, scheme);
  const ring = cornerRing(r);
  const sides = sidesOf(r);
  const at = (v: { x: number; y: number }) => `${size * v.x} ${-size * v.y}`;
  // Side e from a corner of it to the other, as the end of a path.
  const along = (e: number, from: number) => {
    const to = r.vertex[r.edgeA[e] === from ? r.edgeB[e] : r.edgeA[e]];
    if (r.edgeStraight[e]) return `L${at(to)}`;
    const a = r.vertex[from],
      c = r.edgeCenter[e];
    const turn = (a.x - c.x) * (to.y - c.y) - (a.y - c.y) * (to.x - c.x);
    const radius = size * r.edgeRadius[e];
    return `A${radius} ${radius} 0 0 ${turn > 0 ? 0 : 1} ${at(to)}`;
  };
  const tile = (i: number) =>
    `M${at(r.vertex[r.corners[sides * i]])}${Array.from(
      { length: sides },
      (_, k) => along(r.sides[sides * i + k], r.corners[sides * i + k]),
    ).join("")}Z`;
  const side = (e: number) =>
    `M${at(r.vertex[r.edgeA[e]])}${along(e, r.edgeA[e])}`;
  const held = new Set(r.sides.slice(sides * ring[0], sides * (ring[0] + 1)));
  const last = ring.at(-1)!;
  const clash = r.sides
    .slice(sides * last, sides * (last + 1))
    .find((e) => held.has(e));
  // The ring fills the view, with a little of its neighbors.
  const near = ring.flatMap((i) =>
    r.corners.slice(sides * i, sides * (i + 1)).map((k) => r.vertex[k]),
  );
  const [x0, x1] = [
    Math.min(...near.map((v) => v.x)),
    Math.max(...near.map((v) => v.x)),
  ];
  const [y0, y1] = [
    Math.min(...near.map((v) => v.y)),
    Math.max(...near.map((v) => v.y)),
  ];
  const half = 0.58 * Math.max(x1 - x0, y1 - y0);
  const box = [
    size * ((x0 + x1) / 2 - half),
    size * (-(y0 + y1) / 2 - half),
    2 * size * half,
    2 * size * half,
  ];
  return (
    <svg
      className="lace-obstruction"
      viewBox={box.join(" ")}
      role="img"
      data-ring={ring.length}
      aria-label={`${ring.length} tiles around one corner, low and high in turn, the last beside the first with no height left for it`}
      style={{ background: p.bg }}
    >
      <circle r={size} fill="none" stroke={p.incident} strokeWidth={0.4} />
      <path
        d={r.edgeA.map((_, e) => side(e)).join("")}
        fill="none"
        stroke={mix(p.line, p.bg, 0.5)}
        strokeWidth={1}
        vectorEffect="non-scaling-stroke"
      />
      {ring.map((i, k) => (
        <path
          key={i}
          d={tile(i)}
          data-height={k === ring.length - 1 ? "none" : k % 2 ? "high" : "low"}
          fill={k === ring.length - 1 ? p.bg : climbInk(p, k % 2)}
          stroke={p.bg}
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
        />
      ))}
      <path
        d={tile(last)}
        fill="none"
        stroke={p.probeTangent}
        strokeWidth={2}
        strokeDasharray="6 4"
        vectorEffect="non-scaling-stroke"
      />
      {clash !== undefined && (
        <path
          d={side(clash)}
          fill="none"
          stroke={p.probeTangent}
          strokeWidth={5}
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}

export function ObstructionLegend({
  dark,
  scheme,
}: {
  dark: boolean;
  scheme: Scheme;
}) {
  const p = plotPalette(dark, scheme);
  const entry = (key: string, color: string, name: string) => ({
    key,
    shown: true,
    content: (
      <>
        <span
          className="base-dot"
          style={{ background: color, borderColor: color }}
        />
        {name}
      </>
    ),
  });
  return (
    <div className="legend garden-legend">
      <LegendEntries
        entries={[
          entry("low", climbInk(p, 0), "Low"),
          entry("high", climbInk(p, 1), "High"),
          entry("clash", p.probeTangent, "Beside both"),
        ]}
      />
    </div>
  );
}
