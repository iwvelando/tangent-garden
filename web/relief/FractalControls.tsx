// The fractal source's own controls in the relief workshop: a recursive
// generation and ratio, or a contour's plane, field, levels, samples and
// cap. Editing them recomputes the source; the plaque's
// settings below never change it.
import { CheckSetting, Field } from "../Field";
import { count } from "../number-format";
import { ScalarInput, type ScalarDraft } from "../ScalarInput";
import {
  acrossChoices,
  fractalHelp,
  iterationChoices,
  maxLevels,
  openingColors,
  openingRise,
  recursiveGenerations,
  withPlaneField,
  type FractalDraft,
} from "./fractal";

export function FractalControls({
  draft: d,
  onChange,
  retained,
}: {
  draft: FractalDraft;
  onChange: (change: (d: FractalDraft) => FractalDraft) => void;
  retained: Map<string, ScalarDraft>;
}) {
  if (d.kind === "recursive") {
    // The figure is the study's; its generation and ratio return to it.
    const most = recursiveGenerations[d.family];
    return (
      <div className="pair">
        <Field label="Generation" help={fractalHelp.generation}>
          <select
            value={d.generation}
            onChange={(e) => {
              const generation = Number(e.currentTarget.value);
              onChange((x) =>
                x.kind === "recursive" ? { ...x, generation } : x,
              );
            }}
          >
            {Array.from({ length: most + 1 }, (_, g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </Field>
        {d.family === "sierpinski" && (
          <Field label="Ratio" help={fractalHelp.ratio}>
            <ScalarInput
              name="Ratio"
              value={d.ratio}
              retained={retained}
              onChange={(ratio) =>
                onChange((x) => (x.kind === "recursive" ? { ...x, ratio } : x))
              }
            />
          </Field>
        )}
      </div>
    );
  }
  const contour = (change: (x: typeof d) => typeof d) =>
    onChange((x) => (x.kind === "contour" ? change(x) : x));
  return (
    <>
      <div className="pair">
        <Field label="Plane" help={fractalHelp.plane}>
          <select
            value={d.plane}
            onChange={(e) => {
              const plane = e.currentTarget.value as typeof d.plane;
              onChange((x) =>
                x.kind === "contour" ? withPlaneField(x, plane, x.field) : x,
              );
            }}
          >
            <option value="dynamical">Julia</option>
            <option value="parameter">Mandelbrot</option>
          </select>
        </Field>
        <Field label="Field" help={fractalHelp.field}>
          <select
            value={d.field}
            onChange={(e) => {
              const field = e.currentTarget.value as typeof d.field;
              onChange((x) =>
                x.kind === "contour" ? withPlaneField(x, x.plane, field) : x,
              );
            }}
          >
            <option value="smooth">Smoothed escape ν</option>
            <option value="distance">Distance estimate</option>
          </select>
        </Field>
      </div>
      <div className="pair">
        <Field label="First level" help={fractalHelp.first}>
          <ScalarInput
            name="First level"
            value={d.first}
            retained={retained}
            onChange={(first) => contour((x) => ({ ...x, first }))}
          />
        </Field>
        <Field label="Level step" help={fractalHelp.step}>
          <ScalarInput
            name="Level step"
            value={d.step}
            retained={retained}
            onChange={(step) => contour((x) => ({ ...x, step }))}
          />
        </Field>
      </div>
      <div className="pair">
        <Field label="Levels" help={fractalHelp.count}>
          <input
            type="number"
            min={1}
            max={maxLevels}
            value={Number.isNaN(d.count) ? "" : d.count}
            onChange={(e) => {
              const n = e.currentTarget.valueAsNumber;
              contour((x) => ({ ...x, count: n }));
            }}
          />
        </Field>
        <Field label="Samples across" help={fractalHelp.across}>
          <select
            value={d.across}
            onChange={(e) => {
              const across = Number(e.currentTarget.value);
              contour((x) => ({ ...x, across }));
            }}
          >
            {acrossChoices.map((n) => (
              <option key={n} value={n}>
                {count(n)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Iterations" help={fractalHelp.iterations}>
        <select
          value={d.iterations}
          onChange={(e) => {
            const iterations = Number(e.currentTarget.value);
            contour((x) => ({ ...x, iterations }));
          }}
        >
          {iterationChoices.map((n) => (
            <option key={n} value={n}>
              {count(n)}
            </option>
          ))}
        </select>
      </Field>
    </>
  );
}

// Stepping a contour's raised lines by level (#745), beside the relief's
// height it adds to: shown where it changes the solid, a raised relief of
// two or more levels. Terraces (#747) fill the bands instead; where the
// last relief prepared from these settings found that its levels don't
// bound regions, the box is off and says why, unless already ticked.
// Filaments (#750) are assigned to the steps, lines or terraces alike;
// the floor's own filament is offered where there is a floor.
export function StepControls({
  draft: d,
  onChange,
  terraces,
  floor,
}: {
  draft: Extract<FractalDraft, { kind: "contour" }>;
  onChange: (change: (d: FractalDraft) => FractalDraft) => void;
  terraces?: { available: boolean; reason?: string };
  floor: number;
}) {
  const rise = (change: (x: typeof d) => typeof d) =>
    onChange((x) => (x.kind === "contour" ? change(x) : x));
  return (
    <>
      <CheckSetting
        label="Step the levels"
        topic="stepping the levels"
        checked={!!d.rise}
        onChange={(on) =>
          rise(({ rise: _, ...x }) =>
            on ? { ...x, rise: { ...openingRise } } : x,
          )
        }
        help={fractalHelp.stepped}
      />
      {d.rise && (
        <div className="pair">
          <Field label="Layers per level" help={fractalHelp.layers}>
            <input
              type="number"
              min={1}
              step={1}
              value={Number.isNaN(d.rise.layers) ? "" : d.rise.layers}
              onChange={(e) => {
                const layers = e.currentTarget.valueAsNumber;
                rise((x) =>
                  x.rise ? { ...x, rise: { ...x.rise, layers } } : x,
                );
              }}
            />
          </Field>
          <Field label="Rise" help={fractalHelp.away}>
            <select
              value={d.rise.away ? "away" : "toward"}
              onChange={(e) => {
                const away = e.currentTarget.value === "away";
                rise((x) =>
                  x.rise
                    ? {
                        ...x,
                        rise: {
                          layers: x.rise.layers,
                          ...(away && { away: true }),
                          ...(x.rise.terraces && { terraces: true }),
                          ...(x.rise.colors && { colors: x.rise.colors }),
                        },
                      }
                    : x,
                );
              }}
            >
              <option value="toward">Inward</option>
              <option value="away">Outward</option>
            </select>
          </Field>
        </div>
      )}
      {d.rise && (
        <CheckSetting
          label="Fill as terraces"
          topic="filling as terraces"
          checked={!!d.rise.terraces}
          disabled={terraces?.available === false && !d.rise.terraces}
          note={
            terraces?.available === false && !d.rise.terraces
              ? terraces.reason
              : undefined
          }
          onChange={(on) =>
            rise((x) =>
              x.rise
                ? {
                    ...x,
                    rise: {
                      layers: x.rise.layers,
                      ...(x.rise.away && { away: true }),
                      ...(on && { terraces: true }),
                      ...(x.rise.colors && { colors: x.rise.colors }),
                    },
                  }
                : x,
            )
          }
          help={fractalHelp.terraces}
        />
      )}
      {d.rise && (
        <CheckSetting
          label="Assign filaments"
          topic="assigning filaments"
          checked={!!d.rise.colors}
          onChange={(on) =>
            rise((x) => {
              if (!x.rise) return x;
              const { colors: _, ...r } = x.rise;
              return {
                ...x,
                rise: on ? { ...r, colors: openingColors(x.count) } : r,
              };
            })
          }
          help={fractalHelp.colors}
        />
      )}
      {d.rise?.colors && (
        <div className="pair">
          <Field label="Filaments" help={fractalHelp.filaments}>
            <input
              type="number"
              min={2}
              step={1}
              value={
                Number.isNaN(d.rise.colors.filaments)
                  ? ""
                  : d.rise.colors.filaments
              }
              onChange={(e) => {
                const filaments = e.currentTarget.valueAsNumber;
                rise((x) =>
                  x.rise?.colors
                    ? {
                        ...x,
                        rise: {
                          ...x.rise,
                          colors: { ...x.rise.colors, filaments },
                        },
                      }
                    : x,
                );
              }}
            />
          </Field>
          {floor > 0 && (
            <Field label="Floor and frame" help={fractalHelp.base}>
              <select
                value={d.rise.colors.base ? "own" : "lowest"}
                onChange={(e) => {
                  const base = e.currentTarget.value === "own";
                  rise((x) =>
                    x.rise?.colors
                      ? {
                          ...x,
                          rise: {
                            ...x.rise,
                            colors: {
                              filaments: x.rise.colors.filaments,
                              ...(base && { base: true }),
                            },
                          },
                        }
                      : x,
                  );
                }}
              >
                <option value="own">Own</option>
                <option value="lowest">As lowest</option>
              </select>
            </Field>
          )}
        </div>
      )}
    </>
  );
}
