// An implicit field's levels in relief (#785): their form, which of them stand, and
// how height follows them. Values and lengths are the workshop's own fields, so that
// they take the same expressions.
import type { ReactNode } from "react";
import { Field } from "../Field";
import {
  fieldHelp,
  maxFamilyLevels,
  type FieldForm,
  type FieldSetting,
} from "./field";

export function FieldControls({
  field: f,
  levels,
  refused,
  value,
  high,
  onChange,
  onLines,
}: {
  field: FieldSetting;
  // How many levels it asks for.
  levels: number;
  // Whether Go said of these settings that their levels cannot be filled.
  refused: boolean;
  // The field of one end of the family, and of the high rise.
  value: (k: "from" | "to") => ReactNode;
  high: ReactNode;
  // Applied to the latest setting, never this render's.
  onChange: (change: (f: FieldSetting) => FieldSetting) => void;
  // Raises the lines in place of what was refused.
  onLines: () => void;
}) {
  const select = <K extends "form" | "which" | "heights">(
    label: string,
    k: K,
    choices: [FieldSetting[K], string][],
  ) => (
    <Field label={label} help={fieldHelp[k]}>
      <select
        value={f[k]}
        onChange={(e) => {
          const v = e.currentTarget.value as FieldSetting[K];
          onChange((s) => ({ ...s, [k]: v }));
        }}
      >
        {choices.map(([v, name]) => (
          <option key={v} value={v}>
            {name}
          </option>
        ))}
      </select>
    </Field>
  );
  return (
    <>
      {select("Form", "form", [
        ["filled", "Filled terraces"],
        ["ridges", "Raised lines"],
      ] satisfies [FieldForm, string][])}
      {refused && (
        <div
          className="riser-fits history-offers"
          role="group"
          aria-label="What would work"
        >
          <button type="button" onClick={onLines}>
            Raised lines at these levels
          </button>
        </div>
      )}
      {select("Levels", "which", [
        ["own", "The study's level"],
        ["family", "A family of levels"],
        ["both", "A family and the study's level"],
      ])}
      {f.which !== "own" && (
        <>
          <div className="pair">
            {value("from")}
            {value("to")}
          </div>
          <div className="pair">
            <Field label="Levels in the family" help={fieldHelp.count}>
              <input
                type="number"
                min={2}
                max={maxFamilyLevels}
                step={1}
                value={Number.isNaN(f.count) ? "" : f.count}
                onChange={(e) => {
                  const count = e.currentTarget.valueAsNumber;
                  onChange((s) => ({ ...s, count }));
                }}
              />
            </Field>
            {select("Heights", "heights", [
              ["value", "In proportion to F"],
              ["steps", "Even steps"],
            ])}
          </div>
        </>
      )}
      {levels > 1 && high}
    </>
  );
}
