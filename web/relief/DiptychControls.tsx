// The settings of a loom's two panels (#784): what a height tells, how high the lines
// stand, and which part of each plane each panel holds.
import type { ReactNode } from "react";
import { Field } from "../Field";
import { readout } from "../number-format";
import { climbHelp, maxClimbLevels, openingLevels } from "./climb";
import {
  diptychHelp,
  panes,
  readingOf,
  type Diptych,
  type Frame,
  type LoomPane,
  type LoomReport,
  type LoomSource,
} from "./diptych";

const capital = { source: "Source", image: "Image" } as const;

export function DiptychControls({
  source,
  diptych: d,
  low,
  high,
  onChange,
}: {
  source: LoomSource;
  diptych: Diptych;
  low: ReactNode;
  high: ReactNode;
  // Applied to the latest settings, never this render's.
  onChange: (change: (d: Diptych) => Diptych) => void;
}) {
  const reading = readingOf(source, d);
  return (
    <>
      <Field label="Heights tell" help={diptychHelp.reading}>
        <select
          value={reading}
          disabled={source.loom.source.kind === "curve"}
          onChange={(e) => {
            const reading = e.currentTarget.value as Diptych["reading"];
            onChange((d) => ({ ...d, reading }));
          }}
        >
          <option value="line">Which line it is</option>
          <option value="parameter">Where along one line</option>
        </select>
      </Field>
      <div className="pair">
        {low}
        {high}
      </div>
      {reading === "parameter" && (
        <div className="pair">
          <Field label="Climb" help={climbHelp.shape}>
            <select
              value={d.levels === undefined ? "smooth" : "terraces"}
              onChange={(e) => {
                const on = e.currentTarget.value === "terraces";
                onChange(({ levels: _, ...d }) =>
                  on ? { ...d, levels: openingLevels } : d,
                );
              }}
            >
              <option value="smooth">Smooth slopes</option>
              <option value="terraces">Terraces</option>
            </select>
          </Field>
          {d.levels !== undefined && (
            <Field label="Landings" help={climbHelp.levels}>
              <input
                type="number"
                min={2}
                max={maxClimbLevels}
                step={1}
                value={Number.isNaN(d.levels) ? "" : d.levels}
                onChange={(e) => {
                  const levels = e.currentTarget.valueAsNumber;
                  onChange((d) => ({ ...d, levels }));
                }}
              />
            </Field>
          )}
        </div>
      )}
      <div className="pair">
        <Field label="Scale" help={diptychHelp.scale}>
          <select
            value={d.scale}
            onChange={(e) => {
              const scale = e.currentTarget.value as Diptych["scale"];
              onChange((d) => ({ ...d, scale }));
            }}
          >
            <option value="own">Each fills its own</option>
            <option value="shared">One for both</option>
          </select>
        </Field>
        <Field label="Hangs first" help={diptychHelp.first}>
          <select
            value={d.first}
            onChange={(e) => {
              const first = e.currentTarget.value as LoomPane;
              onChange((d) => ({ ...d, first }));
            }}
          >
            <option value="source">Source plane</option>
            <option value="image">Image plane</option>
          </select>
        </Field>
      </div>
    </>
  );
}

const alike = (a: Frame | undefined, b: Frame) =>
  !!a && a.x === b.x && a.y === b.y && a.radius === b.radius;

// Which part of each plane its panel holds: all its lines, what the loom's pane shows,
// or a disk entered here.
export function FrameControls({
  source,
  diptych: d,
  field,
  report,
  onChange,
}: {
  source: LoomSource;
  diptych: Diptych;
  field: (pane: LoomPane, k: keyof Frame) => ReactNode;
  report?: LoomReport;
  onChange: (change: (d: Diptych) => Diptych) => void;
}) {
  const shown = panes.every((p) => alike(d[p], source.shown[p]));
  const whole = panes.every((p) => !d[p]);
  return (
    <details className="lace-workshop-profile relief-disk">
      <summary>Part of each plane</summary>
      <div className="riser-fits">
        <button
          type="button"
          aria-pressed={whole}
          onClick={() =>
            onChange(({ source: _, image: __, ...d }) => ({ ...d }))
          }
        >
          All the lines
        </button>
        <button
          type="button"
          aria-pressed={shown}
          onClick={() =>
            onChange((d) => ({
              ...d,
              source: { ...source.shown.source },
              image: { ...source.shown.image },
            }))
          }
        >
          As the loom shows
        </button>
      </div>
      {panes.map((pane, i) => (
        <div key={pane}>
          <div className="pair">
            {field(pane, "x")}
            {field(pane, "y")}
          </div>
          {field(pane, "radius")}
          <p className="note">
            {d[pane]
              ? `A disk of the ${pane} plane, in its units.`
              : report?.automatic[i]
                ? `${capital[pane]}: center (${readout(report.frames[i].x, 4)}, ${readout(report.frames[i].y, 4)}), radius ${readout(report.frames[i].radius, 4)}.`
                : `${capital[pane]}: all the lines.`}
          </p>
        </div>
      ))}
    </details>
  );
}
