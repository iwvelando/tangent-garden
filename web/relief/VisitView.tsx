// An iterated map's visits in relief (#789): the drawing's controls, its section, and
// why a place stands as high as it does. The surface itself is Tilted.tsx's.
import { useMemo, type ReactNode } from "react";
import { Field } from "../Field";
import { LegendEntries } from "../Legend";
import { count, percent, readout } from "../number-format";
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
import type { PlanarSolid } from "./model";
import { SteadyNote } from "./SteadyNote";
import { LandingNote, LandingSlider, type Tilt } from "./Tilted";
import {
  longestPlace,
  maxTerraces,
  maxVisits,
  perCell,
  placeAlong,
  placesAcross,
  placeText,
  sectionTurns,
  visitHelp,
  visitSection,
  type VisitPlace,
  type VisitReport,
  type VisitSetting,
} from "./visits";

type Scheme = Parameters<typeof plotPalette>[1];

// The sliders' reach: the blurs a nozzle shows, finer than a thumb can place, and
// contrasts from one that lifts every visit to one near proportion, by their
// logarithm. The fields beside the settings take any.
const blurSlide = { min: 0.5, max: 8, step: 0.1 };
const contrastSlide = { min: -2, max: 3, step: 0.05 };
const contrastAt = (x: number) => Number((10 ** x).toPrecision(2));

export function VisitControls({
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
  setting: VisitSetting;
  onChange: (change: Partial<VisitSetting>) => void;
  dark: boolean;
  scheme: Scheme;
}) {
  const p = plotPalette(dark, scheme);
  const r = solid.visits!,
    climb = solid.climb,
    colors = solid.colors;
  const mm = (v: number) => `${readout(v, 3)} mm`;
  const all = useMemo(() => visitSection(r, tilt.section), [r, tilt.section]);
  const place = placeAlong(all, tilt.place);
  const longest = useMemo(() => longestPlace(r), [r]);
  const { blur, contrast } = setting;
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
        <label className="relief-blur">
          <span>
            Contrast{" "}
            <b>{contrast > 0 ? `${readout(contrast, 3)} per cell` : "–"}</b>
          </span>
          <input
            type="range"
            aria-label="Contrast"
            {...contrastSlide}
            value={Math.log10(contrast > 0 ? contrast : r.contrast)}
            aria-valuetext={
              contrast > 0 ? `${readout(contrast, 3)} visits per cell` : "none"
            }
            onChange={(e) =>
              onChange({ contrast: contrastAt(e.currentTarget.valueAsNumber) })
            }
          />
        </label>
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
        <VisitSection
          report={r}
          places={all}
          at={place}
          rest={solid.levels.Rest}
          fill={mix(fieldInk(p, 1), p.bg, 0.4)}
          rule={p.line}
          ink={p.probe}
        />
      )}
      {place && (
        <SteadyNote
          testid="followed-visits"
          text={placeText(r, place)}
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
              : climb
                ? [
                    entry("rest", floorInk(p), "Floor"),
                    entry("low", climbInk(p, 0), "Low"),
                    entry("high", climbInk(p, 1), "High"),
                  ]
                : [
                    entry("rest", floorInk(p), "Floor"),
                    entry("low", fieldInk(p, 0.2), "Low"),
                    entry("high", fieldInk(p, 1), "Full height"),
                  ]),
            entry("even", p.line, "In proportion"),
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
            max={Math.max(1, placesAcross(r) - 1)}
            step={1}
            value={Math.round((place?.along ?? 0) * (placesAcross(r) - 1))}
            aria-valuetext={
              place
                ? `${mm((2 * place.along - 1) * solid.radius)} along, ${perCell(place.density)}`
                : "none"
            }
            onChange={(e) =>
              tilt.setPlace(
                e.currentTarget.valueAsNumber / (placesAcross(r) - 1),
              )
            }
          />
        </label>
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
      <VisitReadout report={r} asked={setting.iterates} />
    </>
  );
}

// The settings: lengths and densities are the workshop's own fields, so that they take
// the same expressions, and the two counts are whole numbers.
export function VisitFields({
  setting: v,
  floor,
  value,
  name,
  onChange,
}: {
  setting: VisitSetting;
  floor: number;
  value: (k: "high" | "blur" | "contrast" | "full") => ReactNode;
  name: (k: "iterates" | "terraces") => string;
  // Applied to the latest setting, never this render's.
  onChange: (change: (v: VisitSetting) => VisitSetting) => void;
}) {
  const whole = (k: "iterates" | "terraces", max: number) => (
    <Field label={name(k)} help={visitHelp[k]}>
      <input
        type="number"
        min={1}
        max={max}
        step={1}
        value={Number.isNaN(v[k]) ? "" : v[k]}
        onChange={(e) => {
          const n = e.currentTarget.valueAsNumber;
          onChange((s) => ({ ...s, [k]: n }));
        }}
      />
    </Field>
  );
  const iterates = whole("iterates", maxVisits);
  return (
    <>
      <div className="pair">
        {value("high")}
        {value("blur")}
      </div>
      <div className="pair">
        {value("contrast")}
        {value("full")}
      </div>
      {v.terraces === undefined ? (
        iterates
      ) : (
        <div className="pair">
          {iterates}
          {whole("terraces", maxTerraces)}
        </div>
      )}
      {(v.terraces ?? 0) > 1 && (
        <ColorControls
          colors={v.colors}
          levels={v.terraces!}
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

// The two surfaces, chosen beside the ways to look at them.
export const SurfaceChoice = ({
  terraced,
  onChoose,
}: {
  terraced: boolean;
  onChoose: (terraced: boolean) => void;
}) => (
  <div className="keyhole-faces" role="group" aria-label="Surface">
    {[false, true].map((v) => (
      <button
        key={String(v)}
        type="button"
        aria-pressed={terraced === v}
        onClick={() => onChoose(v)}
      >
        {v ? "Terraced" : "Smooth"}
      </button>
    ))}
  </div>
);

// What was counted, and what the heights stand for.
export function VisitReadout({
  report: r,
  asked,
}: {
  report: VisitReport;
  // As many as are counted once the solid is prepared: a drawing may count fewer.
  asked: number;
}) {
  const fewer = !r.escape && asked > r.counted;
  return (
    <dl className="relief-density" data-testid="visit-readout">
      <dt>Visits counted</dt>
      <dd>
        {count(r.counted)}
        {fewer
          ? ` for this drawing, ${count(asked)} once prepared`
          : `, ${count(r.counted - r.on)} off the plaque`}
      </dd>
      <dt>Full height at</dt>
      <dd>
        {perCell(r.full)}
        {r.automatic ? ", the busiest place" : ""}
      </dd>
      {!r.automatic && (
        <>
          <dt>Busiest place</dt>
          <dd>
            {perCell(r.peak)}, {percent(r.clipped)} of the plaque cut off level
          </dd>
        </>
      )}
      <dt>One visit alone</dt>
      <dd>{readout(r.single, 2)} mm high</dd>
      <dt>No visit near</dt>
      <dd>{percent(r.empty)} of the plaque</dd>
    </dl>
  );
}

// The surface along the section, filled from the floor's top, with the height its
// density would have in proportion, and the place followed. Heights are drawn larger
// than lengths.
function VisitSection({
  report: r,
  places,
  at,
  rest,
  fill,
  rule,
  ink,
}: {
  report: VisitReport;
  places: VisitPlace[];
  at: VisitPlace;
  rest: number;
  fill: string;
  rule: string;
  ink: string;
}) {
  const paths = useMemo(() => {
    const Y = (share: number) => 98 - 94 * share;
    const run = (y: (p: VisitPlace) => number, step = "L", then = " ") =>
      places
        .map(
          (p) =>
            `${step}${1000 * p.along}${then}${Math.round(100 * y(p)) / 100}`,
        )
        .join("");
    // Terraces step upright from place to place.
    const [step, then] = r.terraces ? ["H", "V"] : ["L", " "];
    return {
      surface: `M0 100${run((p) => Y((p.height - rest) / r.high), step, then)}L1000 100Z`,
      even: run((p) => Y(Math.min(1, p.density / r.full))).replace("L", "M"),
    };
  }, [places, r, rest]);
  return (
    <svg
      className="relief-section relief-crowded"
      viewBox="0 0 1000 100"
      preserveAspectRatio="none"
      role="img"
      data-testid="visit-section"
      aria-label="The surface along the section, from one edge of the plaque to the other, with the height in proportion to visits as a line and the place followed marked"
    >
      <path fill={fill} d={paths.surface} />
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
