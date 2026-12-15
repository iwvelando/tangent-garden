// The drum from above and its pictures laid flat, from Go's table of
// sightlines and strip. Each fills the notebooks' page, and is the live
// drawing and the still alike.
import type { CSSProperties } from "react";
import type { PlotPalette } from "../palette";
import {
  clearing,
  mark,
  markPaths,
  orbitPaths,
  rim,
  zoetropePage as page,
  type ZoetropeBuild,
} from "./model";
import type { Inks } from "./observer";

// The open lines of sight at a moment: each open slit's middle column, and
// where its line meets the pictures.
export function openLines(b: ZoetropeBuild, turned: number) {
  const { table, columns, edge } = b.view;
  const pitch = (2 * Math.PI) / b.drum.count;
  const out: { slope: number; depth: number }[] = [];
  let run: number[] = [];
  const close = () => {
    if (run.length) {
      const c = run[run.length >> 1];
      out.push({
        slope: -edge + (2 * edge * (c + 0.5)) / columns,
        depth: table[8 * c + 5],
      });
    }
    run = [];
  };
  for (let c = 0; c < columns; c++) {
    const from = table[8 * c],
      to = table[8 * c + 1];
    const j = Math.round((turned - (from + to) / 2) / pitch);
    if (
      to > from &&
      Math.abs(turned - (from + to) / 2 - j * pitch) <= (to - from) / 2
    )
      run.push(c);
    else close();
  }
  close();
  return out;
}

export type Drawing = {
  b: ZoetropeBuild;
  turned: number;
  // The picture straight ahead, from 0.
  ahead: number;
  palette: PlotPalette;
  inks: Inks;
  // Marks the picture straight ahead, on white in either theme.
  accent: string;
  // A still carries its record and stands alone.
  metadata?: object;
};
const label = {
  above: "The drum from above, with the open lines of sight",
  flat: (n: number) =>
    `The ${n} pictures laid flat in order, left to right, with the slits above them`,
};
const root = (p: Drawing, name: string) =>
  ({
    viewBox: `0 0 ${page.width} ${page.height}`,
    ...(p.metadata
      ? { xmlns: "http://www.w3.org/2000/svg", ...page }
      : { id: "zoetrope-artwork", role: "img", "aria-label": name }),
    className: p.metadata ? undefined : "zoetrope-drawing",
    style: { background: p.palette.bg } as CSSProperties,
  }) as const;
const Page = ({ p }: { p: Drawing }) => (
  <>
    {p.metadata && <desc>{JSON.stringify(p.metadata)}</desc>}
    <rect width={page.width} height={page.height} fill={p.palette.bg} />
  </>
);

// From above, the observer at the bottom. The drum's y runs up the page.
export function Plan(p: Drawing) {
  const { b, turned, ahead, palette } = p;
  const d = b.drum,
    n = d.count,
    pitch = (2 * Math.PI) / n;
  const out = d.shell + d.wall;
  const tall = out + d.distance,
    scale = Math.min((page.height - 60) / tall, (page.width - 60) / 2 / out);
  const at = (r: number, a: number) =>
    `${mark(r * Math.cos(a))} ${mark(-r * Math.sin(a))}`;
  const slitAt = (j: number) => 1.5 * Math.PI - j * pitch + turned;
  const ink = 1.5 / scale;
  const lines = openLines(b, turned);
  return (
    <svg
      {...root(p, label.above)}
      data-open={p.metadata ? undefined : lines.length}
    >
      <Page p={p} />
      <g
        transform={`translate(${page.width / 2} ${(page.height - tall * scale) / 2 + out * scale}) scale(${scale})`}
      >
        {lines.map(({ slope, depth }, i) => (
          <line
            key={i}
            x1={0}
            y1={d.distance}
            x2={depth * slope}
            y2={d.distance - depth}
            stroke={palette.probe}
            strokeWidth={ink}
          />
        ))}
        {Array.from({ length: n }, (_, j) => {
          // The wall between slits j + 1 and j.
          const r = d.shell + d.wall / 2;
          const half = Math.asin(d.slit / 2 / r);
          return (
            <path
              key={j}
              d={`M${at(r, slitAt(j + 1) + half)}A${r} ${r} 0 0 0 ${at(r, slitAt(j) - half)}`}
              fill="none"
              stroke={palette.text}
              strokeWidth={Math.max(d.wall, 2 * ink)}
            />
          );
        })}
        {Array.from({ length: n }, (_, k) => {
          const a = Math.PI / 2 - k * pitch + turned,
            half = pitch / 2,
            r = d.radius / Math.cos(half),
            ours = k === ahead;
          return (
            <path
              key={k}
              data-picture={k + 1}
              d={`M${at(r, a - half * 0.94)}L${at(r, a + half * 0.94)}`}
              fill="none"
              stroke={ours ? palette.derived : palette.base}
              strokeWidth={(ours ? 5 : 3) * ink}
            />
          );
        })}
        <circle cx={0} cy={d.distance} r={5 * ink} fill={palette.probe} />
        <circle cx={0} cy={0} r={2 * ink} fill={palette.text} />
      </g>
    </svg>
  );
}

// The most columns and rows a page shows the pictures largest in.
export function flatLayout(b: ZoetropeBuild) {
  const n = b.drum.count,
    width = b.strip.tileWidth,
    height = b.drum.slitTop + rim,
    gap = height * 0.12,
    margin = 20;
  let rows = 1,
    scale = 0;
  for (let r = 1; r <= n; r++) {
    const s = Math.min(
      (page.width - 2 * margin) / (Math.ceil(n / r) * width),
      (page.height - 2 * margin) / (r * (height + gap) - gap),
    );
    if (s > scale) [scale, rows] = [s, r];
  }
  const columns = Math.ceil(n / rows);
  return {
    rows,
    columns,
    // Page units a millimeter, and the first picture's lower left corner.
    scale,
    left: (page.width - columns * width * scale) / 2,
    top:
      (page.height - (rows * (height + gap) - gap) * scale) / 2 +
      height * scale,
    // Between one row's pictures and the next's.
    drop: (height + gap) * scale,
  };
}

// The pictures in rows read left to right and down, as seen from inside,
// with the slits where they stand in the wall above.
export function Flat(p: Drawing) {
  const { b, ahead, inks, palette } = p;
  const { drum: d, strip: s } = b;
  const W = s.tileWidth,
    at = flatLayout(b);
  const orbit = orbitPaths(s),
    marks = markPaths(s);
  const clear = clearing(s);
  // The page and a still may each hold one of these drawings.
  const name = p.metadata ? "still" : "zoetrope";
  return (
    <svg {...root(p, label.flat(d.count))}>
      <Page p={p} />
      {/* Drawn once, however many pictures there are. */}
      <defs>
        <g id={`${name}-picture`}>
          <path
            d={wall(b)}
            fill={palette.text}
            fillOpacity={0.35}
            fillRule="evenodd"
          />
          <rect
            x={-W / 2}
            y={-d.tileHeight}
            width={W}
            height={d.tileHeight}
            fill="#ffffff"
          />
          {orbit.map((path, i) => (
            <path
              key={i}
              d={path}
              fill="none"
              stroke={inks.orbit}
              strokeWidth={s.style.line}
            />
          ))}
        </g>
        <ellipse
          id={`${name}-clear`}
          rx={clear.x}
          ry={clear.y}
          fill="#ffffff"
        />
        {marks.map((path, i) => (
          <path
            key={i}
            id={`${name}-mark-${i + 1}`}
            d={path}
            fill={inks.marks[i]}
            fillRule="evenodd"
          />
        ))}
      </defs>
      {s.places.map((bodies, k) => (
        <g
          key={k}
          data-picture={s.ids[k]}
          transform={`translate(${at.left + ((k % at.columns) + 0.5) * W * at.scale} ${at.top + Math.floor(k / at.columns) * at.drop}) scale(${at.scale})`}
        >
          <use href={`#${name}-picture`} />
          {bodies.map(({ x, y }, i) => (
            <use key={i} href={`#${name}-clear`} x={x} y={-y} />
          ))}
          {bodies.map(({ x, y }, i) => (
            <use
              key={i}
              data-body={i + 1}
              href={`#${name}-mark-${i + 1}`}
              x={x}
              y={-y}
            />
          ))}
          <rect
            x={-W / 2}
            y={-d.tileHeight}
            width={W}
            height={d.tileHeight}
            fill="none"
            stroke={k === ahead && !p.metadata ? p.accent : "#c9cfcc"}
            strokeWidth={k === ahead && !p.metadata ? 1.4 : 0.3}
          />
        </g>
      ))}
    </svg>
  );
}
// The wall above one picture, its slits cut out: one over the middle, or
// half a slit at either end.
function wall({ drum: d, strip: s, optics }: ZoetropeBuild) {
  const W = s.tileWidth;
  const box = (x0: number, x1: number, low: number, high: number) =>
    `M${x0} ${-low}H${x1}V${-high}H${x0}Z`;
  return (
    box(-W / 2, W / 2, d.tileHeight, d.slitTop + rim) +
    (optics.overJoints
      ? box(-W / 2, (d.slit - W) / 2, d.slitBottom, d.slitTop) +
        box((W - d.slit) / 2, W / 2, d.slitBottom, d.slitTop)
      : box(-d.slit / 2, d.slit / 2, d.slitBottom, d.slitTop))
  );
}

// A body's mark beside its name, on white as its pictures are, and as the
// observer sees it: unstretched.
export function Mark({
  b,
  i,
  ink,
}: {
  b: ZoetropeBuild;
  i: number;
  ink: string;
}) {
  const r = b.strip.style.body / 2,
    edge = 1.35 * r;
  return (
    <svg
      viewBox={`${-edge} ${-edge} ${2 * edge} ${2 * edge}`}
      width="18"
      height="18"
      aria-hidden="true"
    >
      <path
        d={markPaths(b.strip)[i]}
        transform={`scale(${1 / b.strip.style.stretch} 1)`}
        fill={ink}
        fillRule="evenodd"
      />
    </svg>
  );
}
