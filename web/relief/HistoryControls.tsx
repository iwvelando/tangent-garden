// A loop's history in relief (#783): its form, how many times stand and which,
// and how height follows them. Lengths and shares are the workshop's own fields,
// so that they take the same expressions.
import type { ReactNode } from "react";
import { Field } from "../Field";
import {
  historyHelp,
  maxOutlines,
  offered,
  type History,
  type HistoryForm,
  type HistoryRefusal,
  type HistoryStart,
} from "./history";

export function HistoryControls({
  history: h,
  refused,
  share,
  high,
  onChange,
  onOffer,
}: {
  history: History;
  // What Go said of these settings, when their outlines cannot be filled.
  refused?: HistoryRefusal;
  // The field of one end of the times, and of the high rise.
  share: (k: "from" | "until") => ReactNode;
  high: ReactNode;
  // Applied to the latest setting, never this render's.
  onChange: (change: (h: History) => History) => void;
  // Takes what would work in place of what was refused.
  onOffer: (change: Partial<History>) => void;
}) {
  const select = <K extends "form" | "start" | "heights">(
    label: string,
    k: K,
    choices: [History[K], string][],
    help: Parameters<typeof Field>[0]["help"],
  ) => (
    <Field label={label} help={help}>
      <select
        value={h[k]}
        onChange={(e) => {
          const v = e.currentTarget.value as History[K];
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
      {select(
        "Form",
        "form",
        [
          ["ridges", "Ridges"],
          ["filled", "Filled terraces"],
        ] satisfies [HistoryForm, string][],
        historyHelp.form,
      )}
      {refused && (
        <div
          className="riser-fits history-offers"
          role="group"
          aria-label="What would work"
        >
          {offered(refused).map((o) => (
            <button
              key={o.name}
              type="button"
              onClick={() => onOffer(o.change)}
            >
              {o.name}
            </button>
          ))}
        </div>
      )}
      {select(
        "Times",
        "start",
        [
          ["loop", "From the loop itself"],
          ["inside", "The loop, then times inside it"],
          ["inward", "Once it only moves inward"],
          ["share", "From a time of your own"],
        ] satisfies [HistoryStart, string][],
        historyHelp.start,
      )}
      <div className="pair">
        {h.start === "share" && share("from")}
        {share("until")}
        {h.start !== "share" && outlines()}
      </div>
      <div className="pair">
        {h.start === "share" && outlines()}
        {select(
          "Heights",
          "heights",
          [
            ["steps", "Even steps"],
            ["time", "In proportion to time"],
          ],
          historyHelp.heights,
        )}
        {h.start !== "share" && high}
      </div>
      {h.start === "share" && high}
    </>
  );
  function outlines() {
    return (
      <Field label="Outlines" help={historyHelp.count}>
        <input
          type="number"
          min={2}
          max={maxOutlines}
          step={1}
          value={Number.isNaN(h.count) ? "" : h.count}
          onChange={(e) => {
            const count = e.currentTarget.valueAsNumber;
            onChange((s) => ({ ...s, count }));
          }}
        />
      </Field>
    );
  }
}
