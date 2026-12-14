// A bonded hanger seen from the side (#763; docs/usage.md, A bonded
// hanger): the plaque turned sideways on the wall, at true scale, the wall
// at the left. The plaque's section up the wall through the fastener
// comes from the engine (BondedReport.side), the hanger's through its
// throat from the seat's cutaway; the spacers, off that plane, are drawn
// as seen beside it. The hidden keyhole's deeper back, as it would hang
// from the same fastener, is dashed behind. First the whole profile, then
// two windows 40 mm tall at the same scale: around the hanger and around
// the spacers. Geometry only; the words sit beside it.
import type { CSSProperties } from "react";
import type { ColorScheme } from "../color-schemes";
import { plotPalette } from "../palette";
import { mix } from "../plaque-view";
import { readout } from "../number-format";
import { wallFrame, type KeyholeReport, type Mount } from "./keyhole";

// Everything the side view places, in the wall's (out, up) millimeters:
// out from the wall, and up the wall from the seat.
export function sideGeometry(report: KeyholeReport, mount: Mount) {
  const b = report.bonded!;
  const B = mount.lip + mount.depth + mount.skin;
  const g = b.bond;
  const hp = b.parts[1].height;
  // Along the wall from the seat: the fastener's rest, the hanger's
  // middle, and the spacers'.
  const rest = (mount.throat - mount.fastener.shank) / 2;
  const toWall = wallFrame(report);
  const yp = toWall(b.at[0], b.at[1])[1];
  const plate = report.seats[0].sample.size;
  const yh = -mount.travel / 2;
  // The back's distance from the wall: held off by the hanger at the
  // fastener, and resting on the spacers lower down.
  const atHanger = b.gap,
    atSpacers = hp + g;
  const back = (y: number) =>
    yp === rest
      ? atHanger
      : atHanger + ((y - rest) / (yp - rest)) * (atSpacers - atHanger);
  const loops = b.side.map((l) => {
    const out: [number, number][] = [];
    for (let i = 0; i < l.length; i += 2)
      out.push([back(l[i]) + l[i + 1], l[i]]);
    return out;
  });
  // The hanger's section through its throat: the cutaway's loops below
  // the bond, moved with the back.
  const hanger = report.seats[0].cutaway[0].loops
    .filter((l) => l.every((v, i) => i % 2 === 0 || v <= B + 1e-6))
    .map((l) => {
      const out: [number, number][] = [];
      for (let i = 0; i < l.length; i += 2)
        out.push([back(l[i]) - g - B + l[i + 1], l[i]]);
      return out;
    });
  // The hidden keyhole: every top raised by its growth, its back held off
  // at the fastener as the hanger's is and resting on the wall at the
  // plaque's lowest point.
  let low = Infinity,
    high = -Infinity;
  for (const l of b.side)
    for (let i = 0; i < l.length; i += 2) {
      low = Math.min(low, l[i]);
      high = Math.max(high, l[i]);
    }
  const grow = b.integrated.growth;
  const ghostBack = (y: number) =>
    rest === low ? b.offset : (b.offset * (y - low)) / (rest - low);
  const ghost = b.side.map((l) => {
    const out: [number, number][] = [];
    for (let i = 0; i < l.length; i += 2)
      out.push([
        ghostBack(l[i]) + (l[i + 1] > 1e-9 ? l[i + 1] + grow : 0),
        l[i],
      ]);
    return out;
  });
  let deep = 0;
  for (const l of [...loops, ...ghost])
    for (const [x] of l) deep = Math.max(deep, x);
  return {
    loops,
    hanger,
    ghost,
    rest,
    low,
    high,
    deep,
    hangerWindow: yh,
    plateLength: plate[1],
    spacer: {
      y: yp,
      x0: back(yp) - g - hp,
      x1: back(yp) - g,
      size: b.parts[1].area > 0 ? 2 * Math.sqrt(b.parts[1].area / Math.PI) : 0,
    },
  };
}

// Each window's width out from the wall and its height, mm.
const windowSize = (deep: number) => [Math.max(20, deep + 6), 40] as const;

// The view's proportions: the profile and the two windows standing equally
// tall, as the stage's aspect.
export function sideLayout(report: KeyholeReport, mount: Mount) {
  const s = sideGeometry(report, mount);
  const [w, h] = windowSize(s.deep);
  const profile = [s.deep + 6, s.high - s.low + 8] as const;
  const whole = (h * profile[0]) / profile[1];
  return {
    columns: `${whole}fr ${w}fr ${w}fr`,
    aspect: (whole + 2 * w) / h,
  };
}

const path = (pts: [number, number][]) =>
  pts
    .map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(3)} ${(-y).toFixed(3)}`)
    .join("") + "Z";

export function BondedSide({
  report,
  mount,
  stale,
  dark,
  scheme,
}: {
  report: KeyholeReport;
  mount: Mount;
  stale: boolean;
  dark: boolean;
  scheme: ColorScheme;
}) {
  const p = plotPalette(dark, scheme);
  const plaque = mix(p.line, p.bg, 0.25);
  const wall = mix(p.text, p.bg, 0.45);
  const part = p.base;
  const ink = p.derived;
  const s = sideGeometry(report, mount);
  const { columns } = sideLayout(report, mount);
  const [W, Hv] = windowSize(s.deep);
  const f = mount.fastener;
  const L = report.standoff;
  const body = (strokeScale: number) => (
    <>
      <path
        d={s.loops.map(path).join("")}
        fill={plaque}
        fillRule="evenodd"
        data-plaque
      />
      <path
        d={s.hanger.map(path).join("")}
        fill={part}
        fillRule="evenodd"
        data-hanger
      />
      <rect
        data-spacer
        x={s.spacer.x0}
        y={-(s.spacer.y + s.spacer.size / 2)}
        width={s.spacer.x1 - s.spacer.x0}
        height={s.spacer.size}
        fill={part}
      />
      <rect
        x={-4}
        y={-(s.rest + f.shank / 2)}
        width={4 + L}
        height={f.shank}
        fill={ink}
      />
      <rect
        x={L}
        y={-(s.rest + f.head / 2)}
        width={f.headHeight}
        height={f.head}
        fill={ink}
      />
      {/* Over the rest, so the deeper back reads against the parts. */}
      <path
        d={s.ghost.map(path).join("")}
        fill="none"
        stroke={mix(p.text, p.bg, 0.8)}
        strokeWidth={0.35 * strokeScale}
        strokeDasharray={`${1.2 * strokeScale} ${0.8 * strokeScale}`}
        data-ghost
      />
    </>
  );
  const windowAt = (y: number, label: string, mark?: boolean) => (
    <svg
      viewBox={`-4 ${-(y + Hv / 2)} ${W} ${Hv}`}
      role="img"
      aria-label={label}
      data-window={mark ? "spacers" : "hanger"}
    >
      <rect x={-4} y={-(y + Hv / 2)} width={4} height={Hv} fill={wall} />
      {body(1)}
    </svg>
  );
  const top = s.high + 4,
    bottom = s.low - 4;
  const k = (s.high - s.low) / 120;
  return (
    <div
      className="keyhole-back bonded-side"
      data-stale={stale || undefined}
      style={{ gridTemplateColumns: columns } as CSSProperties}
    >
      <svg
        viewBox={`-4 ${-top} ${s.deep + 6} ${top - bottom}`}
        role="img"
        aria-label={`The plaque from the side, ${readout(s.high - s.low, 4)} mm tall`}
      >
        <rect x={-4} y={-top} width={4} height={top - bottom} fill={wall} />
        {body(k)}
        {[s.hangerWindow, s.spacer.y].map((y, i) => (
          <rect
            key={i}
            x={-4}
            y={-(y + Hv / 2)}
            width={W}
            height={Hv}
            fill="none"
            stroke={ink}
            strokeWidth={0.4 * k}
          />
        ))}
      </svg>
      {windowAt(s.hangerWindow, "The hanger from the side, 40 mm of the wall")}
      {windowAt(
        s.spacer.y,
        "The spacers from the side, 40 mm of the wall",
        true,
      )}
    </div>
  );
}

// What the side view shows, beside it.
export function BondedSideLegend({ report }: { report: KeyholeReport }) {
  const b = report.bonded!;
  const mm = (v: number) => `${readout(v, 3)} mm`;
  return (
    <p className="note keyhole-legend" data-testid="bonded-side-legend">
      From the side as it hangs, at true scale, the wall at the left: the whole
      profile, then the hanger and the spacers up close. The plaque keeps its{" "}
      {mm(report.backing.flat)} floor and stands {mm(b.gap)} off the wall on the
      hanger, held by the fastener&apos;s head, and on the spacers, which touch
      the wall. Dashed: the hidden keyhole&apos;s {mm(b.integrated.total)} back,
      as it would hang from the same fastener.
    </p>
  );
}
