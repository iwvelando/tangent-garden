// A pre-colored relief layer by layer (#770): how far up the print is shown,
// the filament there, and the change before each band, which a maker can enter
// by hand for the portable file.
import { useMemo } from "react";
import { count, plural, readout } from "../number-format";
import type { TopFilaments } from "../plaque-view";
import {
  colorLayers,
  colorStretches,
  filamentAt,
  frameApart,
  frameLayers,
  layerTop,
  type ColorsReport,
} from "./colors";
import { SteadyNote } from "./SteadyNote";

const mm = (v: number) => `${readout(v, 5)} mm`;
const layersOf = (first: number, last: number) =>
  first === last
    ? `layer ${count(first)}`
    : `layers ${count(first)}–${count(last)}`;

// Numbers as runs: 2, 5–7 or 9.
function spread(all: number[]) {
  const runs: [number, number][] = [];
  for (const n of all) {
    const last = runs.at(-1);
    if (last && last[1] === n - 1) last[1] = n;
    else runs.push([n, n]);
  }
  const names = runs.map(([a, b]) =>
    a === b ? count(a) : `${count(a)}–${count(b)}`,
  );
  return names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`;
}

// The layer the view stops at, 0 for the whole print.
export const shownLayer = (c: ColorsReport | undefined, layer: number) =>
  c && layer > 0 && layer < colorLayers(c) ? layer : 0;

// The top view's inks for a print stopped at a layer: every top above it is
// that layer's.
export function topFilaments(
  c: ColorsReport,
  // The last layer of each top, lowest first.
  tops: number[],
  layer: number,
  inner: number,
): TopFilaments {
  const m = shownLayer(c, layer) || Infinity;
  return {
    slopes: c.bands.map((b) => ({
      top: b.top,
      filament: filamentAt(c, Math.min(b.last, m)),
    })),
    tops: tops.map((last) => filamentAt(c, Math.min(last, m))),
    floor: c.floorLayer ? filamentAt(c, Math.min(c.floorLayer, m)) : 0,
    ...(frameApart(c) && { frame: { filament: c.frame, inner } }),
  };
}

export function LayerSlider({
  colors: c,
  layer,
  onLayer,
}: {
  colors: ColorsReport;
  layer: number;
  onLayer: (layer: number) => void;
}) {
  const n = colorLayers(c);
  const at = shownLayer(c, layer) || n;
  return (
    <label>
      <span>Print to layer</span>
      <input
        type="range"
        min={1}
        max={n}
        step={1}
        value={at}
        aria-valuetext={
          at === n
            ? `all ${count(n)} layers`
            : `layer ${count(at)} of ${count(n)}`
        }
        onChange={(e) => {
          const v = e.currentTarget.valueAsNumber;
          onLayer(v === n ? 0 : v);
        }}
      />
    </label>
  );
}

// The layer shown: its height, its filament and whether it starts one.
export function LayerNote({
  colors: c,
  layer,
}: {
  colors: ColorsReport;
  layer: number;
}) {
  const n = colorLayers(c);
  const text = (m: number) => {
    if (!m)
      return `${plural(n, "layer")}, with ${plural(c.at.length, "filament change")} between them. Move the slider to stop the print at a layer.`;
    const change = c.at.find((a) => a.layer === m);
    const [from, to] = frameLayers(c);
    const both =
      frameApart(c) && m >= from && m <= to
        ? `, with the frame in ${count(c.frame)}`
        : "";
    return `Layer ${count(m)} of ${count(n)} ends ${mm(layerTop(c, m))} high, in filament ${count(filamentAt(c, m))}${both}.${change ? ` Filament ${count(change.from)} ends below it.` : ""}`;
  };
  const longest = useMemo(
    () =>
      [text(0), text(n), ...c.at.map((a) => text(a.layer))].reduce((a, b) =>
        b.length > a.length ? b : a,
      ),
    [c],
  );
  return (
    <SteadyNote
      testid="layer-note"
      text={text(shownLayer(c, layer))}
      longest={longest}
    />
  );
}

// Every change going up, for the slicer that makes them and the maker who
// enters them.
export function ColorPlan({
  colors: c,
  what,
  clear = [],
  onFoot,
}: {
  colors: ColorsReport;
  what: "level" | "landing";
  // Where a band can start without its change crossing a slope (#948), and what
  // gives the steps a foot instead, which no change crosses.
  clear?: number[];
  onFoot?: () => void;
}) {
  const crossed = c.at.filter((a) => a.slope);
  const stretches = colorStretches(c, what);
  const [first, height] = c.layering;
  return (
    <details
      className="lace-workshop-work"
      open={stretches.length < 10}
      data-testid="color-plan"
    >
      <summary>Each color change</summary>
      <ol className="fractal-levels" aria-label="Each color change">
        {stretches.map((s, i) => (
          <li key={i}>
            {i
              ? `Before layer ${count(s.first)}, at ${mm(s.z)}, change to filament ${count(s.filament)} for ${s.prints}.${s.slope ? ` It crosses ${readout(s.slope, 3)} mm of slopes.` : ""}`
              : `Start with filament ${count(s.filament)} for ${s.prints}, ${layersOf(s.first, s.last)}.`}
          </li>
        ))}
      </ol>
      <p className="note">
        The Bambu Studio file makes{" "}
        {c.changes === 1 ? "this change" : "these changes"} itself. For the
        other 3MF, enter them by hand in your slicer. The layer numbers are for{" "}
        {mm(height)} layers after a first of {mm(first)}: leave variable layer
        height off, or colors can start in another layer.
      </p>
      {crossed.length > 0 && (
        <>
          <p className="note" data-testid="color-slopes">
            {crossed.length === 1
              ? "One change falls"
              : `${count(crossed.length)} changes fall`}{" "}
            partway up slopes that run past a landing, so those faces show two
            filaments. Each layer still prints in one.{" "}
            {clear.length > 0 &&
              `A band that starts at landing ${spread(clear)} crosses none. `}
            {onFoot && "A foot chamfer keeps each face in one filament."}
          </p>
          {onFoot && (
            <div className="animation-buttons">
              <button type="button" onClick={onFoot}>
                Use a foot chamfer
              </button>
            </div>
          )}
        </>
      )}
      {frameApart(c) && (
        <p className="note" data-testid="color-within">
          The frame prints in filament {count(c.frame)} beside filament{" "}
          {count(c.bands[0].filament)} on {layersOf(...frameLayers(c))}, so each
          of those layers holds a change: {count(c.changes)} in all, against{" "}
          {count(c.at.length)} with the frame in its own layers' filament. Only
          the Bambu Studio file can make them.
        </p>
      )}
      {c.missing?.map((b) => (
        <p className="note" key={b}>
          Band {count(b)} has no {what} to print, so it changes nothing.
        </p>
      ))}
      <p className="note">
        {plural(c.changes, "change")} {c.changes === 1 ? "purges" : "purge"}{" "}
        about {readout(c.purge[0], 2)}–{readout(c.purge[1], 2)} g in Bambu
        Studio, besides its prime tower and loading the first filament.
      </p>
    </details>
  );
}
