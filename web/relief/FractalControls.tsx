// The fractal source's own controls in the relief workshop (#562
// research): a recursive generation, or a contour's plane, field, levels,
// samples and cap. Editing them recomputes the source; the plaque's
// settings below never change it.
import { Field } from "../Field";
import { count } from "../number-format";
import { ScalarInput, type ScalarDraft } from "../ScalarInput";
import {
  acrossChoices,
  fractalHelp,
  iterationChoices,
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
    const most = recursiveGenerations[d.family];
    return (
      <>
        <div className="pair">
          <Field label="Figure" help={fractalHelp.family}>
            <select
              value={d.family}
              onChange={(e) => {
                const family = e.currentTarget.value as typeof d.family;
                onChange((x) =>
                  x.kind === "recursive"
                    ? {
                        ...x,
                        family,
                        generation: Math.min(
                          x.generation,
                          recursiveGenerations[family],
                        ),
                      }
                    : x,
                );
              }}
            >
              <option value="sierpinski">Sierpiński triangle</option>
              <option value="koch">Koch snowflake</option>
            </select>
          </Field>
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
        </div>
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
      </>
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
          <select
            value={d.count}
            onChange={(e) => {
              const n = Number(e.currentTarget.value);
              contour((x) => ({ ...x, count: n }));
            }}
          >
            {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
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
