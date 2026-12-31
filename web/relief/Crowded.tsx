// A line-density relief as its blur moves (#774): the drawing's controls and
// its section, and the density behind the heights in its own unit, so that the
// same contrast can be asked for again. The surface itself is Tilted.tsx's.
import { useEffect, useMemo, useRef, useState } from "react";
import { EngineClient, EngineError } from "../engine-client";
import { LegendEntries } from "../Legend";
import { count, percent, readout } from "../number-format";
import { plotPalette } from "../palette";
import type { Turn } from "../paths/viewer";
import { fieldInk, floorInk, mix } from "../plaque-view";
import {
  crowdedShare,
  envelopeCrossings,
  sectionAt,
  sectionTurns,
  type DensityReport,
} from "./density";
import type { PlanarSolid, PlanarSolidMessage } from "./model";
import { opening, type Tilt } from "./Tilted";

type Scheme = Parameters<typeof plotPalette>[1];

// A surface drawn from the settings as they stand, with the request it is of.
export type Draft = { key: string; solid: PlanarSolid };

// Draws the relief again as its settings change: one draft at a time in a
// worker of its own, and the latest settings as soon as it returns, so that a
// slow drag draws as it goes and never queues. While on, the last surface stays
// when there is nothing to ask, as while a field is half typed; one is given up
// once a prepared solid takes its place. Off, or on leaving, the worker ends
// and nothing late is applied.
export function useDraft(
  on: boolean,
  request: PlanarSolidMessage | undefined,
  replaced: boolean,
  key: string,
  onRefused: (e: { message: string; field?: string; key: string }) => void,
): Draft | undefined {
  const [draft, setDraft] = useState<Draft>();
  const asked = useRef({ request, key });
  asked.current = { request, key };
  const worker = useRef<EngineClient | null>(null),
    busy = useRef(false);
  const refused = useRef(onRefused);
  refused.current = onRefused;
  const follow = async () => {
    const client = worker.current;
    const { request, key } = asked.current;
    if (
      !client ||
      busy.current ||
      !(
        request?.density ||
        request?.visits ||
        request?.basins ||
        request?.light
      )
    )
      return;
    busy.current = true;
    try {
      const { result } = await client.planarSolid({
        ...request,
        ...(request.density && {
          density: { ...request.density, draft: true },
        }),
        ...(request.visits && { visits: { ...request.visits, draft: true } }),
        ...(request.basins && { basins: { ...request.basins, draft: true } }),
        ...(request.light && { light: { ...request.light, draft: true } }),
      });
      if (worker.current !== client) return;
      setDraft({ key, solid: result });
    } catch (e) {
      if (worker.current !== client) return;
      if (asked.current.key === key)
        refused.current({
          message: e instanceof Error ? e.message : String(e),
          field: e instanceof EngineError ? e.field : undefined,
          key,
        });
    }
    busy.current = false;
    if (asked.current.key !== key) void follow();
  };
  useEffect(() => {
    if (replaced) setDraft(undefined);
  }, [replaced]);
  useEffect(() => {
    if (!on) return;
    worker.current = new EngineClient();
    busy.current = false;
    return () => {
      worker.current?.dispose();
      worker.current = null;
      setDraft(undefined);
    };
  }, [on]);
  useEffect(() => {
    void follow();
  }, [key, on, !request]);
  return draft;
}

// The views the envelope is seen from. From above is upright, as the plaque's
// own top view is.
export const crowdedViews: { name: string; turn: Turn }[] = [
  { name: "Tilted", turn: opening },
  { name: "In profile", turn: { yaw: 0, pitch: 0.1, zoom: 1.75 } },
  { name: "From above", turn: { yaw: 0, pitch: 1.55, zoom: 1.35 } },
];

// The slider's reach: every blur a 0.4 mm nozzle shows on a plaque of any size
// here, finer than a thumb can place. The field beside the settings takes any.
const slide = { min: 0.5, max: 12, step: 0.1 };

export function CrowdedControls({
  solid,
  tilt,
  blur,
  onBlur,
  dark,
  scheme,
}: {
  // The solid drawn, which may lag the blur asked for.
  solid: PlanarSolid;
  tilt: Tilt;
  blur: number;
  // Absent once another height is chosen: the blur is then no setting.
  onBlur?: (blur: number) => void;
  dark: boolean;
  scheme: Scheme;
}) {
  const p = plotPalette(dark, scheme);
  const r = solid.density!;
  const mm = (v: number) => `${readout(v, 3)} mm`;
  const dot = (color: string) => (
    <span
      className="base-dot"
      style={{ background: color, borderColor: color }}
    />
  );
  return (
    <>
      <div className="relief-sliders">
        <label className="relief-blur">
          <span>
            Blur radius <b>{Number.isFinite(blur) ? mm(blur) : "–"}</b>
          </span>
          <input
            type="range"
            aria-label="Blur radius"
            {...slide}
            value={Number.isFinite(blur) ? blur : r.blur}
            aria-valuetext={Number.isFinite(blur) ? mm(blur) : "none"}
            disabled={!onBlur}
            onChange={(e) => onBlur?.(e.currentTarget.valueAsNumber)}
          />
        </label>
      </div>
      <CrowdedSection
        report={r}
        turn={tilt.section}
        radius={solid.radius}
        dark={dark}
        scheme={scheme}
      />
      <div className="legend garden-legend">
        <LegendEntries
          entries={[
            { ink: floorInk(p), name: "Floor", key: "rest" },
            { ink: fieldInk(p, 0.2), name: "Low", key: "low" },
            { ink: fieldInk(p, 1), name: "Full height", key: "high" },
            { ink: p.probe, name: "Section", key: "section" },
            { ink: p.third, name: "Derived curve", key: "envelope" },
            { ink: p.probeTangent, name: "Cut off", key: "cut" },
          ].map(({ ink, name, key }) => ({
            key,
            shown: true,
            content: (
              <>
                {dot(ink)}
                {name}
              </>
            ),
          }))}
        />
      </div>
      <div className="relief-sliders">
        <button type="button" disabled={!tilt.moved} onClick={tilt.reset}>
          Reset view
        </button>
        <label>
          <span>Turn the section</span>
          <input
            type="range"
            min={0}
            max={sectionTurns - 1}
            step={1}
            value={tilt.section}
            aria-valuetext={`${readout(tilt.section)} degrees`}
            onChange={(e) => tilt.setSection(e.currentTarget.valueAsNumber)}
          />
        </label>
        <label>
          <span>Light from</span>
          <input
            type="range"
            min={0}
            max={359}
            step={1}
            value={tilt.light}
            aria-valuetext={`${readout(tilt.light)} degrees`}
            onChange={(e) => tilt.setLight(e.currentTarget.valueAsNumber)}
          />
        </label>
      </div>
      <DensityReadout report={r} />
    </>
  );
}

// What the heights stand for, in lines per millimeter.
export function DensityReadout({ report: r }: { report: DensityReport }) {
  const lines = (v: number) => `${readout(v, 3)} lines/mm`;
  const times = (v: number) => `${readout(v / r.even, 3)}× even`;
  return (
    <dl className="relief-density" data-testid="density-readout">
      <dt>Even density</dt>
      <dd>{lines(r.even)}</dd>
      <dt>Full height at</dt>
      <dd>
        {lines(r.full)}, {times(r.full)}
        {r.full === r.crowded ? ", automatic" : ""}
      </dd>
      <dt>Densest</dt>
      <dd>
        {lines(r.peak)}, {times(r.peak)}
      </dd>
      <dt>Cut off level at the top</dt>
      <dd>{percent(r.clipped)} of the plaque</dd>
      <dt>Lines blurred</dt>
      <dd>
        {count(r.lines)} for {count(r.drawn)} drawn
        {r.resolved ? "" : ", too few for this blur"}
      </dd>
    </dl>
  );
}

// The surface across the plaque along the section, filled, with what full
// height cuts off above it, the other transfer's height over it, and where the
// derived curve crosses. Heights are drawn larger than lengths.
function CrowdedSection({
  report: r,
  turn,
  radius,
  dark,
  scheme,
}: {
  report: DensityReport;
  turn: number;
  radius: number;
  dark: boolean;
  scheme: Scheme;
}) {
  const p = plotPalette(dark, scheme);
  const other = r.transfer === "log" ? "linear" : "log";
  const paths = useMemo(() => {
    const at = r.sections ? sectionAt(r.sections, turn) : new Float32Array(2);
    const n = at.length - 1;
    // Full height stands at 24 of 100, leaving a third more above it.
    const Y = (share: number) => 98 - 74 * share;
    const run = (y: (q: number) => number) =>
      Array.from(at, (v, i) => `L${(1000 * i) / n} ${y(v / r.full)}`).join("");
    const over = (q: number) =>
      r.transfer === "log" && q > 1 ? 1 + Math.log(q) / Math.log(100) : q;
    return {
      surface: `M0 100${run((q) => Y(crowdedShare(r.transfer, q)))}L1000 100Z`,
      cut: `M0 24${run((q) => Math.max(0, Math.min(24, Y(over(q)))))}L1000 24Z`,
      other: run((q) => Y(crowdedShare(other, q))).replace("L", "M"),
      crossings: r.envelope
        ? envelopeCrossings(r.envelope, turn, radius).map(
            (x) => `M${500 + (500 * x) / radius} 0V100`,
          )
        : [],
    };
  }, [r, turn, radius]);
  return (
    <>
      <svg
        className="relief-section relief-crowded"
        viewBox="0 0 1000 100"
        preserveAspectRatio="none"
        role="img"
        data-testid="density-section"
        aria-label={`The surface along the section, from one edge of the plaque to the other, with what full height cuts off above it`}
      >
        <path fill={mix(fieldInk(p, 1), p.bg, 0.4)} d={paths.surface} />
        <path fill={mix(p.probeTangent, p.bg, 0.45)} d={paths.cut} />
        <path
          fill="none"
          stroke={p.line}
          strokeWidth={1.25}
          vectorEffect="non-scaling-stroke"
          d={paths.other}
        />
        {paths.crossings.map((d) => (
          <path
            key={d}
            className="relief-crossing"
            fill="none"
            stroke={p.third}
            strokeWidth={2}
            strokeDasharray="4 3"
            vectorEffect="non-scaling-stroke"
            d={d}
          />
        ))}
      </svg>
      <p className="note">
        The thin line is{" "}
        {other === "log"
          ? "the height by the logarithm"
          : "the height in proportion"}
        .
      </p>
    </>
  );
}
