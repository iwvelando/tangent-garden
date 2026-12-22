// Filaments for a relief's levels: a stepped contour's (#750) or a terraced
// climb's landings (#770). Either they cycle over every level, or bands of
// neighbors share one, each band from a level of its own up to the next.
// The floor's filament is offered where there is a floor, and the frame's
// where there is a frame as well.
import { CheckSetting, Field } from "../Field";
import {
  colorHelp,
  maxFilaments,
  openingBands,
  openingColors,
  type StepColors,
} from "./colors";
import { fractalHelp } from "./fractal";

export function ColorControls({
  colors: c,
  levels,
  what,
  floor,
  framed,
  onChange,
}: {
  colors?: StepColors;
  levels: number;
  what: "level" | "landing";
  floor: number;
  framed: boolean;
  // Applied to the latest setting, never this render's.
  onChange: (
    change: (c: StepColors | undefined) => StepColors | undefined,
  ) => void;
}) {
  const climbs = what === "landing";
  const edit = (change: (c: StepColors) => StepColors) =>
    onChange((x) => x && change(x));
  const band = (i: number, k: "from" | "filament", v: number) =>
    edit((x) => ({
      ...x,
      bands: x.bands?.map((b, j) => (j === i ? { ...b, [k]: v } : b)),
    }));
  const filament = (
    label: string,
    value: number,
    set: (v: number) => void,
    help: Parameters<typeof Field>[0]["help"],
  ) => (
    <Field label={label} help={help}>
      <select
        value={value}
        onChange={(e) => set(Number(e.currentTarget.value))}
      >
        {Array.from({ length: maxFilaments }, (_, i) => (
          <option key={i} value={i + 1}>
            {i + 1}
          </option>
        ))}
      </select>
    </Field>
  );
  const bands = c?.bands;
  const top = bands?.at(-1);
  // The next band stands on the last, while there is a level for it.
  const next = top && top.from + 1;
  return (
    <>
      <CheckSetting
        label="Assign filaments"
        topic="assigning filaments"
        checked={!!c}
        onChange={(on) =>
          onChange(() =>
            !on
              ? undefined
              : climbs
                ? openingBands(levels)
                : openingColors(levels),
          )
        }
        help={climbs ? colorHelp.climb : fractalHelp.colors}
      />
      {c && (
        <div className="pair">
          <Field label="Coloring" help={colorHelp.coloring}>
            <select
              value={bands ? "bands" : "cycle"}
              onChange={(e) => {
                const grouped = e.currentTarget.value === "bands";
                onChange((x) =>
                  !x || !!x.bands === grouped
                    ? x
                    : grouped
                      ? openingBands(levels)
                      : {
                          ...openingColors(levels),
                          ...(x.frame && { frame: x.frame }),
                        },
                );
              }}
            >
              <option value="bands">In bands</option>
              <option value="cycle">Cycling</option>
            </select>
          </Field>
          {bands && floor > 0 && framed && (
            <Field label="Frame" help={colorHelp.frame}>
              <select
                value={c.frame ?? "floor"}
                onChange={(e) => {
                  const layer = e.currentTarget.value === "layer";
                  edit(({ frame: _, ...x }) =>
                    layer ? { ...x, frame: "layer" } : x,
                  );
                }}
              >
                <option value="layer">With its layers</option>
                <option value="floor">With the floor</option>
              </select>
            </Field>
          )}
        </div>
      )}
      {c && !bands && (
        <div className="pair">
          <Field label="Filaments" help={fractalHelp.filaments}>
            <input
              type="number"
              min={2}
              step={1}
              value={Number.isNaN(c.filaments) ? "" : c.filaments}
              onChange={(e) => {
                const filaments = e.currentTarget.valueAsNumber;
                edit((x) => ({ ...x, filaments }));
              }}
            />
          </Field>
          {floor > 0 && (
            <Field label="Floor and frame" help={fractalHelp.base}>
              <select
                value={!c.base ? "lowest" : framed && c.frame ? "floor" : "own"}
                onChange={(e) => {
                  const choice = e.currentTarget.value;
                  edit((x) => ({
                    filaments: x.filaments,
                    ...(choice !== "lowest" && { base: true }),
                    ...(choice === "floor" && { frame: "layer" as const }),
                  }));
                }}
              >
                <option value="own">Own</option>
                {framed && <option value="floor">Floor alone</option>}
                <option value="lowest">As lowest</option>
              </select>
            </Field>
          )}
        </div>
      )}
      {bands && (
        <>
          <div className="pair">
            {floor > 0 &&
              filament(
                "Floor filament",
                c.floor ?? 1,
                (floor) => edit((x) => ({ ...x, floor })),
                colorHelp.floor,
              )}
            {filament(
              "Band 1 filament",
              bands[0].filament,
              (v) => band(0, "filament", v),
              colorHelp.filament,
            )}
          </div>
          {bands.slice(1).map((b, k) => (
            <div className="pair" key={k}>
              <Field label={`Band ${k + 2} starts at`} help={colorHelp.from}>
                <input
                  type="number"
                  min={2}
                  step={1}
                  value={Number.isNaN(b.from) ? "" : b.from}
                  onChange={(e) =>
                    band(k + 1, "from", e.currentTarget.valueAsNumber)
                  }
                />
              </Field>
              {filament(
                `Band ${k + 2} filament`,
                b.filament,
                (v) => band(k + 1, "filament", v),
                colorHelp.filament,
              )}
            </div>
          ))}
          <div className="animation-buttons">
            <button
              type="button"
              disabled={!(next && next <= levels)}
              onClick={() =>
                edit((x) => {
                  const last = x.bands?.at(-1);
                  if (!x.bands || !last || !(last.from < levels)) return x;
                  // The next filament up, while Bambu Studio has one.
                  const used = Math.max(
                    x.floor ?? 0,
                    ...x.bands.map((b) => b.filament),
                  );
                  return {
                    ...x,
                    bands: [
                      ...x.bands,
                      {
                        from: last.from + 1,
                        filament: Math.min(maxFilaments, used + 1),
                      },
                    ],
                  };
                })
              }
            >
              Add a band
            </button>
            <button
              type="button"
              disabled={bands.length < 2}
              onClick={() =>
                edit((x) =>
                  x.bands && x.bands.length > 1
                    ? { ...x, bands: x.bands.slice(0, -1) }
                    : x,
                )
              }
            >
              Remove the top band
            </button>
          </div>
        </>
      )}
    </>
  );
}
