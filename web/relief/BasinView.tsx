// Newton basins in relief (#790): the drawing's controls, its section, and where the start
// at a place ends. The surface itself is Tilted.tsx's, tinted by where each start ends.
import { useMemo, type ReactNode } from "react";
import { rgbCss } from "../escape/palette";
import { Field } from "../Field";
import { LegendEntries } from "../Legend";
import { count, percent, readout } from "../number-format";
import { plotPalette } from "../palette";
import { filamentEntries } from "../plaque-view";
import {
  basinAlong,
  basinHelp,
  basinPlaces,
  basinSection,
  basinText,
  longestBasin,
  markCycle,
  markName,
  stepped,
  type BasinPlace,
  type BasinReading,
  type BasinReport,
  type BasinSetting,
} from "./basins";
import { filamentNames } from "./colors";
import { ColorControls } from "./ColorControls";
import { LayerNote, LayerSlider } from "./ColorPlan";
import type { PlanarSolid } from "./model";
import { outcomeInk } from "./outcomes";
import { SteadyNote } from "./SteadyNote";
import { LandingNote, LandingSlider, type Tilt } from "./Tilted";
import { maxTerraces } from "./visits";

type Scheme = Parameters<typeof plotPalette>[1];

// The sliders' reach: the widths a nozzle shows, finer than a thumb can place, and the
// counts most of a plane lies under. The fields beside the settings take any.
const wide = { min: 0.5, max: 8, step: 0.1 };
const slow = { min: 2, step: 0.5 };
const slowest = (r: BasinReport) => Math.max(40, Math.ceil(r.peak));

export function BasinControls({
  solid,
  tilt,
  setting,
  onChange,
  dark,
  scheme,
}: {
  // The solid drawn, which may lag the settings.
  solid: PlanarSolid;
  tilt: Tilt;
  setting: BasinSetting;
  onChange: (change: Partial<BasinSetting>) => void;
  dark: boolean;
  scheme: Scheme;
}) {
  const p = plotPalette(dark, scheme);
  const r = solid.basins!,
    climb = solid.climb,
    colors = solid.colors;
  const mm = (v: number) => `${readout(v, 3)} mm`;
  const all = useMemo(() => basinSection(r, tilt.section), [r, tilt.section]);
  const place = basinAlong(all, tilt.place);
  const longest = useMemo(() => longestBasin(r), [r]);
  const steps = setting.reading === "steps";
  const length = steps ? "blur" : "width";
  const title = steps ? "Blur radius" : "Ridge width";
  const lengthNow = setting[length];
  const full = setting.full ?? r.full;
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
  const marks = [
    ...r.outcomes.filter((o) => o.share > 0).map((o) => o.root),
    ...(r.cycle ? [markCycle] : []),
    ...(r.undecided || r.precision || r.critical ? [0] : []),
  ];
  return (
    <>
      <div className="relief-sliders">
        {steps && (
          <label className="relief-blur">
            <span>
              Full height <b>{Number.isFinite(full) ? stepped(full) : "–"}</b>
            </span>
            <input
              type="range"
              aria-label="Full height"
              {...slow}
              max={slowest(r)}
              value={Number.isFinite(full) ? full : r.full}
              aria-valuetext={
                Number.isFinite(full)
                  ? `${stepped(full)}${setting.full === undefined ? ", automatic" : ""}`
                  : "none"
              }
              onChange={(e) =>
                onChange({ full: e.currentTarget.valueAsNumber })
              }
            />
          </label>
        )}
        <label className="relief-blur">
          <span>
            {title} <b>{Number.isFinite(lengthNow) ? mm(lengthNow) : "–"}</b>
          </span>
          <input
            type="range"
            aria-label={title}
            {...wide}
            value={Number.isFinite(lengthNow) ? lengthNow : wide.min}
            aria-valuetext={Number.isFinite(lengthNow) ? mm(lengthNow) : "none"}
            onChange={(e) =>
              onChange({ [length]: e.currentTarget.valueAsNumber })
            }
          />
        </label>
      </div>
      {place && (
        <BasinSection
          report={r}
          places={all}
          at={place}
          rest={solid.levels.Rest}
          dark={dark}
          ink={p.probe}
        />
      )}
      {place && (
        <SteadyNote
          testid="followed-basin"
          text={basinText(r, place)}
          longest={longest}
        />
      )}
      <div className="legend garden-legend">
        <LegendEntries
          entries={[
            ...marks.map((m) =>
              entry(
                `outcome-${m}`,
                rgbCss(outcomeInk(m, dark)),
                markName(r, m),
              ),
            ),
            ...(colors
              ? filamentEntries(
                  p,
                  colors.cycles
                    ? Array.from({ length: colors.filaments }, (_, i) => ({
                        filament: i + 1,
                        name: "",
                      }))
                    : filamentNames(colors, "landing"),
                )
              : []),
            entry("section", p.probe, "Section"),
          ]}
        />
      </div>
      <div className="relief-sliders">
        <button type="button" disabled={!tilt.moved} onClick={tilt.reset}>
          Reset view
        </button>
        <label>
          <span>Follow the section</span>
          <input
            type="range"
            min={0}
            max={Math.max(1, basinPlaces(r) - 1)}
            step={1}
            value={Math.round((place?.along ?? 0) * (basinPlaces(r) - 1))}
            aria-valuetext={
              place
                ? `${mm((2 * place.along - 1) * solid.radius)} along, ${markName(r, place.mark)}`
                : "none"
            }
            onChange={(e) =>
              tilt.setPlace(
                e.currentTarget.valueAsNumber / (basinPlaces(r) - 1),
              )
            }
          />
        </label>
        <label>
          <span>Turn the section</span>
          <input
            type="range"
            min={0}
            max={179}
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
        {climb && <LandingSlider climb={climb} tilt={tilt} />}
        {colors && (
          <LayerSlider
            colors={colors}
            layer={tilt.layer}
            onLayer={tilt.setLayer}
          />
        )}
      </div>
      {climb && <LandingNote climb={climb} tilt={tilt} above />}
      {colors && <LayerNote colors={colors} layer={tilt.layer} />}
      <BasinReadout report={r} />
    </>
  );
}

// The settings: lengths and counts of steps are the workshop's own fields, so that they
// take the same expressions, and terraces are a whole number.
export function BasinFields({
  setting: b,
  floor,
  value,
  name,
  onChange,
}: {
  setting: BasinSetting;
  floor: number;
  value: (k: "high" | "width" | "blur" | "from" | "full") => ReactNode;
  name: (k: "unsettled" | "terraces") => string;
  // Applied to the latest setting, never this render's.
  onChange: (change: (b: BasinSetting) => BasinSetting) => void;
}) {
  return (
    <>
      <div className="pair">
        {value("high")}
        {value(b.reading === "steps" ? "blur" : "width")}
      </div>
      {b.reading === "steps" && (
        <>
          <div className="pair">
            {value("from")}
            {value("full")}
          </div>
          <Field label={name("unsettled")} help={basinHelp.unsettled}>
            <select
              value={b.unsettled ?? "full"}
              onChange={(e) => {
                const floor = e.currentTarget.value === "floor";
                onChange(({ unsettled: _, ...rest }) =>
                  floor ? { ...rest, unsettled: "floor" } : rest,
                );
              }}
            >
              <option value="full">At full height</option>
              <option value="floor">On the floor</option>
            </select>
          </Field>
        </>
      )}
      {b.terraces !== undefined && (
        <Field label={name("terraces")} help={basinHelp.terraces[b.reading]}>
          <input
            type="number"
            min={1}
            max={maxTerraces}
            step={1}
            value={Number.isNaN(b.terraces) ? "" : b.terraces}
            onChange={(e) => {
              const terraces = e.currentTarget.valueAsNumber;
              onChange((s) => ({ ...s, terraces }));
            }}
          />
        </Field>
      )}
      {(b.terraces ?? 0) > 1 && (
        <ColorControls
          colors={b.colors}
          levels={b.terraces!}
          what="landing"
          floor={floor}
          framed={false}
          onChange={(change) =>
            onChange(({ colors, ...rest }) => {
              const next = change(colors);
              return next ? { ...rest, colors: next } : rest;
            })
          }
        />
      )}
    </>
  );
}

// What the heights tell, chosen beside the ways to look at them.
export const ReadingChoice = ({
  reading,
  onChoose,
}: {
  reading: BasinReading;
  onChoose: (reading: BasinReading) => void;
}) => (
  <div className="keyhole-faces" role="group" aria-label="Heights tell">
    {(["borders", "steps"] as const).map((v) => (
      <button
        key={v}
        type="button"
        aria-pressed={reading === v}
        onClick={() => onChoose(v)}
      >
        {v === "steps" ? "Steps to settle" : "Basin borders"}
      </button>
    ))}
  </div>
);

// Where the starts end, and what the heights stand for.
function BasinReadout({ report: r }: { report: BasinReport }) {
  const other = r.undecided + r.precision + r.critical;
  return (
    <dl className="relief-density" data-testid="basin-readout">
      {r.outcomes.map((o) => (
        <div key={o.root} style={{ display: "contents" }}>
          <dt>{markName(r, o.root)}</dt>
          <dd>{percent(o.share)} of the starts</dd>
        </div>
      ))}
      {r.cycle > 0 && (
        <>
          <dt>Cycle</dt>
          <dd>
            {percent(r.cycle)}, returning every{" "}
            {r.periods?.map((n) => count(n)).join(" or ")} steps
          </dd>
        </>
      )}
      {other > 0 && (
        <>
          <dt>Undecided</dt>
          <dd>
            {other < 1e-4 ? "under 0.01%" : percent(other)} within{" "}
            {count(r.iterations)} steps
          </dd>
        </>
      )}
      {r.reading === "steps" && (
        <>
          <dt>Floor at</dt>
          <dd>
            {stepped(r.from)}
            {r.below ? `, ${percent(r.below)} of the plaque takes fewer` : ""}
          </dd>
          <dt>Full height at</dt>
          <dd>
            {stepped(r.full)}
            {r.clipped
              ? `, ${percent(r.clipped)} of the plaque takes more`
              : ""}
          </dd>
          {r.each !== undefined && (
            <>
              <dt>Each terrace</dt>
              <dd>{stepped(r.each)}</dd>
            </>
          )}
          {r.unsettled > 0 && (
            <>
              <dt>No count</dt>
              <dd>
                {percent(r.unsettled)} of the plaque,{" "}
                {r.at === "floor" ? "on the floor" : "at full height"}
              </dd>
            </>
          )}
        </>
      )}
    </dl>
  );
}

// The surface along the section, filled from the floor's top in the inks of where its
// starts end, and the place followed. Heights are drawn larger than lengths.
function BasinSection({
  report: r,
  places,
  at,
  rest,
  dark,
  ink,
}: {
  report: BasinReport;
  places: BasinPlace[];
  at: BasinPlace;
  rest: number;
  dark: boolean;
  ink: string;
}) {
  const fills = useMemo(() => {
    const Y = (p: BasinPlace) =>
      Math.round(100 * (94 - (88 * (p.height - rest)) / r.high)) / 100;
    const X = (p: BasinPlace) => 1000 * p.along;
    const paths = new Map<number, string>();
    for (let i = 0; i < places.length;) {
      let j = i;
      while (j + 1 < places.length && places[j + 1].mark === places[i].mark)
        j++;
      // Each run reaches the next one's first place, so that none leaves a gap.
      const run = places.slice(i, Math.min(places.length, j + 2));
      let d = `M${X(run[0])} 100V${Y(run[0])}`;
      // Terraces step upright from place to place.
      for (const p of run.slice(1))
        d += r.terraces ? `H${X(p)}V${Y(p)}` : `L${X(p)} ${Y(p)}`;
      paths.set(places[i].mark, `${paths.get(places[i].mark) ?? ""}${d}V100Z`);
      i = j + 1;
    }
    return [...paths];
  }, [places, r, rest]);
  return (
    <svg
      className="relief-section relief-crowded"
      viewBox="0 0 1000 100"
      preserveAspectRatio="none"
      role="img"
      data-testid="basin-section"
      aria-label="The surface along the section, from one edge of the plaque to the other, in the colors of the roots its starts settle at, with the place followed marked"
    >
      {fills.map(([mark, d]) => (
        <path key={mark} fill={rgbCss(outcomeInk(mark, dark))} d={d} />
      ))}
      <path
        fill="none"
        stroke={ink}
        strokeWidth={2}
        vectorEffect="non-scaling-stroke"
        d={`M${1000 * at.along} 0V100`}
      />
    </svg>
  );
}
