// The light on a receiver in relief (#791): the drawing's controls, its section, and why a
// place stands as high as it does. The surface itself is Tilted.tsx's.
import { useMemo, type ReactNode } from "react";
import { Field } from "../Field";
import { LegendEntries } from "../Legend";
import { percent, readout } from "../number-format";
import { plotPalette } from "../palette";
import {
  climbInk,
  fieldInk,
  filamentEntries,
  floorInk,
  mix,
} from "../plaque-view";
import { filamentNames } from "./colors";
import { ColorControls } from "./ColorControls";
import { LayerNote, LayerSlider } from "./ColorPlan";
import {
  lightAlong,
  lightHelp,
  lightPlaces,
  lightSection,
  lightText,
  longestLight,
  markUnresolved,
  maxLightLevels,
  placeLight,
  sideNames,
  type LightPlace,
  type LightReport,
  type LightSetting,
  type LightTransfer,
  type ReceiverFrozen,
} from "./light";
import type { PlanarSolid } from "./model";
import { darkInk, unresolvedInk } from "./outcomes";
import { SteadyNote } from "./SteadyNote";
import { LandingNote, LandingSlider, type Tilt } from "./Tilted";
import { maxTerraces } from "./visits";

type Scheme = Parameters<typeof plotPalette>[1];

// The sliders' reach: the blurs a nozzle shows, finer than a thumb can place, and the
// lights either side of the drawing's own, by their logarithm, two decades each way. The
// fields beside the settings take any.
const blurSlide = { min: 0.5, max: 8, step: 0.1 };
const reach = 2;
const lightAt = (x: number) => Number((10 ** x).toPrecision(2));

export function LightControls({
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
  setting: LightSetting;
  onChange: (change: Partial<LightSetting>) => void;
  dark: boolean;
  scheme: Scheme;
}) {
  const p = plotPalette(dark, scheme);
  const r = solid.light!,
    climb = solid.climb,
    colors = solid.colors;
  const mm = (v: number) => `${readout(v, 3)} mm`;
  const all = useMemo(() => lightSection(r, tilt.section), [r, tilt.section]);
  const place = lightAlong(all, tilt.place);
  const longest = useMemo(() => longestLight(r), [r]);
  const { blur } = setting;
  // About the brightest place, whatever the settings, so that a slider stays put while
  // its own drawing arrives.
  const middle = Math.round(Math.log10(r.peak));
  const brightness = (k: "full" | "contrast", title: string) => {
    const v = setting[k] ?? r[k];
    const good = Number.isFinite(v) && v > 0;
    return (
      <label className="relief-blur">
        <span>
          {title} <b>{good ? lightText(r, v) : "–"}</b>
        </span>
        <input
          type="range"
          aria-label={title}
          min={middle - reach}
          max={middle + reach}
          step={0.05}
          value={Math.log10(good ? v : r[k])}
          aria-valuetext={
            good
              ? `${lightText(r, v)}${setting[k] === undefined ? ", automatic" : ""}`
              : "none"
          }
          onChange={(e) =>
            onChange({ [k]: lightAt(e.currentTarget.valueAsNumber) })
          }
        />
      </label>
    );
  };
  const entry = (key: string, color: string, name: string, shown = true) => ({
    key,
    shown,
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
    <>
      <div className="relief-sliders">
        {brightness("full", "Full height")}
        {setting.transfer === "log" && brightness("contrast", "Contrast")}
        <label className="relief-blur">
          <span>
            Blur radius <b>{Number.isFinite(blur) ? mm(blur) : "–"}</b>
          </span>
          <input
            type="range"
            aria-label="Blur radius"
            {...blurSlide}
            value={Number.isFinite(blur) ? blur : r.blur}
            aria-valuetext={Number.isFinite(blur) ? mm(blur) : "none"}
            onChange={(e) => onChange({ blur: e.currentTarget.valueAsNumber })}
          />
        </label>
      </div>
      {place && (
        <LightSection
          report={r}
          places={all}
          at={place}
          rest={solid.levels.Rest}
          fill={mix(fieldInk(p, 1), p.bg, 0.4)}
          loose={unresolvedInk(p)}
          rule={p.line}
          ink={p.probe}
        />
      )}
      {place && (
        <SteadyNote
          testid="followed-light"
          text={placeLight(r, place)}
          longest={longest}
        />
      )}
      <div className="legend garden-legend">
        <LegendEntries
          entries={[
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
              : [
                  entry("dark", darkInk(p), "No light", r.dark > 0),
                  ...(climb
                    ? [
                        entry("rest", floorInk(p), "Floor"),
                        entry("low", climbInk(p, 0), "Low"),
                        entry("high", climbInk(p, 1), "High"),
                      ]
                    : [
                        entry("low", fieldInk(p, 0.2), "Low"),
                        entry("high", fieldInk(p, 1), "Full height"),
                      ]),
                  entry(
                    "unresolved",
                    unresolvedInk(p),
                    "Unresolved",
                    r.unresolved > 0,
                  ),
                ]),
            entry("even", p.line, "In proportion", r.transfer === "log"),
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
            max={Math.max(1, lightPlaces(r) - 1)}
            step={1}
            value={Math.round((place?.along ?? 0) * (lightPlaces(r) - 1))}
            aria-valuetext={
              place
                ? `${mm((2 * place.along - 1) * solid.radius)} along, ${lightText(r, place.light)}`
                : "none"
            }
            onChange={(e) =>
              tilt.setPlace(
                e.currentTarget.valueAsNumber / (lightPlaces(r) - 1),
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
          <span>Drawing lit from</span>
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
      <LightReadout report={r} />
    </>
  );
}

// The settings: lengths and lights are the workshop's own fields, so that they take the
// same expressions, and the two counts are whole numbers.
export function LightFields({
  setting: l,
  receiver,
  floor,
  value,
  name,
  onChange,
}: {
  setting: LightSetting;
  receiver: ReceiverFrozen["rays"]["receiver"];
  floor: number;
  value: (k: "high" | "blur" | "contrast" | "full") => ReactNode;
  name: (k: "levels" | "back" | "terraces") => string;
  // Applied to the latest setting, never this render's.
  onChange: (change: (l: LightSetting) => LightSetting) => void;
}) {
  const whole = (k: "levels" | "terraces", min: number, max: number) => (
    <Field label={name(k)} help={lightHelp[k]}>
      <input
        type="number"
        min={min}
        max={max}
        step={1}
        value={Number.isNaN(l[k]) ? "" : l[k]}
        onChange={(e) => {
          const n = e.currentTarget.valueAsNumber;
          onChange((s) => ({ ...s, [k]: n }));
        }}
      />
    </Field>
  );
  const sides = sideNames(receiver);
  const levels = whole("levels", 0, maxLightLevels);
  return (
    <>
      <div className="pair">
        {value("high")}
        {value("blur")}
      </div>
      {l.transfer === "log" ? (
        <div className="pair">
          {value("full")}
          {value("contrast")}
        </div>
      ) : (
        value("full")
      )}
      {l.terraces === undefined ? (
        levels
      ) : (
        <div className="pair">
          {levels}
          {whole("terraces", 1, maxTerraces)}
        </div>
      )}
      <Field label={name("back")} help={lightHelp.back}>
        <select
          value={l.back ? "back" : "front"}
          onChange={(e) => {
            const back = e.currentTarget.value === "back";
            onChange(({ back: _, ...rest }) =>
              back ? { ...rest, back } : rest,
            );
          }}
        >
          <option value="front">{sides[0]}</option>
          <option value="back">{sides[1]}</option>
        </select>
      </Field>
      {(l.terraces ?? 0) > 1 && (
        <ColorControls
          colors={l.colors}
          levels={l.terraces!}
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

// What height follows, chosen beside the ways to look at it.
export const TransferChoice = ({
  transfer,
  onChoose,
}: {
  transfer: LightTransfer;
  onChoose: (transfer: LightTransfer) => void;
}) => (
  <div className="keyhole-faces" role="group" aria-label="Heights follow">
    {(["linear", "log"] as const).map((v) => (
      <button
        key={v}
        type="button"
        aria-pressed={transfer === v}
        onClick={() => onChoose(v)}
      >
        {v === "log" ? "Logarithm" : "Light"}
      </button>
    ))}
  </div>
);

// Where the light went, and what the heights stand for.
function LightReadout({ report: r }: { report: LightReport }) {
  const share = (v: number) => (v > 0 && v < 1e-4 ? "under 0.01%" : percent(v));
  const of = (v: number) => share(v / r.emitted);
  const lost = r.away + r.total + r.edge;
  return (
    <dl className="relief-density" data-testid="light-readout">
      <dt>Full height at</dt>
      <dd>
        {lightText(r, r.full)}
        {r.clipped ? `, ${share(r.clipped)} of the plaque is brighter` : ""}
      </dd>
      <dt>Brightest place</dt>
      <dd>{lightText(r, r.peak)}</dd>
      {r.transfer === "log" && (
        <>
          <dt>Contrast</dt>
          <dd>{lightText(r, r.contrast)}</dd>
        </>
      )}
      <dt>No light</dt>
      <dd>{share(r.dark)} of the plaque</dd>
      {r.unresolved > 0 && (
        <>
          <dt>Unresolved</dt>
          <dd>{share(r.unresolved)} of the plaque</dd>
        </>
      )}
      <dt>On the plaque</dt>
      <dd>{of(r.on)} of the light sent on</dd>
      <dt>Past its edge</dt>
      <dd>{of(Math.max(0, r.past))}</dd>
      {lost > 1e-6 * r.emitted && (
        <>
          <dt>Lands nowhere</dt>
          <dd>
            {[
              [r.away, "misses the plane"],
              [r.total, "is totally reflected"],
              [r.edge, "is lost at the edge of the light"],
            ]
              .filter(([v]) => (v as number) > 1e-6 * r.emitted)
              .map(([v, what]) => `${of(v as number)} ${what}`)
              .join(", ")}
          </dd>
        </>
      )}
    </dl>
  );
}

// The surface along the section, filled from the floor's top, the stretches whose light is
// unresolved told apart, with the height in proportion to light over a logarithm's, and
// the place followed. Heights are drawn larger than lengths.
function LightSection({
  report: r,
  places,
  at,
  rest,
  fill,
  loose,
  rule,
  ink,
}: {
  report: LightReport;
  places: LightPlace[];
  at: LightPlace;
  rest: number;
  fill: string;
  loose: string;
  rule: string;
  ink: string;
}) {
  const paths = useMemo(() => {
    const Y = (share: number) => Math.round(100 * (98 - 94 * share)) / 100;
    const high = (p: LightPlace) => Y((p.height - rest) / r.high);
    const X = (p: LightPlace) => 1000 * p.along;
    const runs = { sure: "", loose: "" };
    for (let i = 0; i < places.length;) {
      const unsure = places[i].mark === markUnresolved;
      let j = i;
      while (
        j + 1 < places.length &&
        (places[j + 1].mark === markUnresolved) === unsure
      )
        j++;
      // Each run reaches the next one's first place, so that none leaves a gap.
      const run = places.slice(i, Math.min(places.length, j + 2));
      let d = `M${X(run[0])} 100V${high(run[0])}`;
      // Terraces step upright from place to place.
      for (const p of run.slice(1))
        d += r.terraces ? `H${X(p)}V${high(p)}` : `L${X(p)} ${high(p)}`;
      runs[unsure ? "loose" : "sure"] += `${d}V100Z`;
      i = j + 1;
    }
    return {
      ...runs,
      even:
        r.transfer === "log"
          ? places
              .map(
                (p, i) =>
                  `${i ? "L" : "M"}${X(p)} ${Y(Math.min(1, p.light / r.full))}`,
              )
              .join("")
          : "",
    };
  }, [places, r, rest]);
  return (
    <svg
      className="relief-section relief-crowded"
      viewBox="0 0 1000 100"
      preserveAspectRatio="none"
      role="img"
      data-testid="light-section"
      aria-label={`The surface along the section, from one edge of the plaque to the other,${r.transfer === "log" ? " with the height in proportion to light as a line" : ""} and the place followed marked`}
    >
      <path fill={fill} d={paths.sure} />
      <path fill={loose} d={paths.loose} />
      <path
        fill="none"
        stroke={rule}
        strokeWidth={1.25}
        vectorEffect="non-scaling-stroke"
        d={paths.even}
      />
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
