// The path workshop's panels for a spatial engraving's family: what prints and
// how its members hold together, the changes that keep them apart, and the gaps
// between neighbors, each a way to turn the drawing and look through it
// (docs/mathematics.md#printed-families).
import type { ReactNode } from "react";
import { Field } from "../Field";
import { distinctReadouts, plural, readout } from "../number-format";
import {
  familyHelp,
  familyRange,
  familyRemedyText,
  gapText,
  slotList,
  withTies,
  type FamilyEntry,
  type FamilyGap,
  type FamilyPhysical,
  type FamilyRemedy,
  type FamilyReport,
  type FamilySlot,
} from "./family";
import { maxTies, type FamilyPrint } from "./model";

type Entry = (
  field: string,
  value: number | undefined,
  apply: (s: FamilyPhysical, v: number) => FamilyPhysical,
  help?: Parameters<typeof Field>[0]["help"],
) => ReactNode;

export function FamilyPanel({
  family,
  settings,
  entry,
  onChange,
  offered,
  onRemedy,
}: {
  family: FamilyEntry;
  settings: FamilyPhysical;
  entry: Entry;
  onChange: (change: (s: FamilyPhysical) => FamilyPhysical) => void;
  // The changes Go offers for a solid whose members come too close, with the
  // settings it answers for; stale once they have changed.
  offered?: {
    remedies: FamilyRemedy[];
    slots: FamilySlot[];
    about: FamilyPhysical;
    stale: boolean;
  };
  onRemedy: (m: FamilyRemedy) => void;
}) {
  const own = settings.family;
  const set = (change: Partial<FamilyPrint>) => (s: FamilyPhysical) => ({
    ...s,
    family: { ...s.family, ...change },
  });
  const members = own.print === "members";
  return (
    <section
      className="paths-controls paths-history"
      aria-labelledby="paths-family-title"
    >
      <h3 id="paths-family-title" className="garden-section">
        The family
      </h3>
      <p className="note">{familyRange(family)}</p>
      <Field label="Print" help={familyHelp.print}>
        <select
          value={own.print}
          onChange={(e) => {
            const print = e.currentTarget.value as FamilyPrint["print"];
            onChange(set({ print }));
          }}
        >
          <option value="members">The engraving's {family.noun}s</option>
          <option value="curve">The study's own {family.noun}, alone</option>
        </select>
      </Field>
      {members && offered && offered.remedies.length > 0 && (
        <div className="flight-advice" data-stale={offered.stale || undefined}>
          <p className="note">
            Some {family.noun}s come closer than the clearance and may fuse.{" "}
            {offered.remedies.length > 1
              ? "Any one of these keeps them apart:"
              : "This keeps them apart:"}
          </p>
          <ul className="flight-remedies" aria-label="Ways to keep them apart">
            {offered.remedies.map((m) => (
              <li key={m.kind}>
                <button
                  type="button"
                  disabled={offered.stale}
                  onClick={() => onRemedy(m)}
                >
                  {familyRemedyText(m, offered.about, family, offered.slots)}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {members && (
        <>
          <Field label="Where tubes overlap" help={familyHelp.meet}>
            <select
              value={own.meet}
              onChange={(e) => {
                const meet = e.currentTarget.value as FamilyPrint["meet"];
                onChange(set({ meet }));
              }}
            >
              <option value="apart">Keep apart: overlaps fail</option>
              <option value="join">Join them into one piece</option>
            </select>
          </Field>
          <Field label="Ties" help={familyHelp.ties}>
            <input
              type="number"
              min="0"
              max={maxTies}
              step="1"
              value={
                own.ties
                  ? Number.isNaN(own.ties.count)
                    ? ""
                    : own.ties.count
                  : 0
              }
              onChange={(e) => {
                const count = e.currentTarget.valueAsNumber;
                onChange((s) => withTies(s, count));
              }}
            />
          </Field>
          {own.ties && (
            <div className="pair">
              {entry(
                "sources.0.family.ties.start",
                own.ties.start,
                (s, v) => {
                  const { start: _, ...ties } = s.family.ties!;
                  return {
                    ...s,
                    family: {
                      ...s.family,
                      ties: Number.isNaN(v) ? ties : { ...ties, start: v },
                    },
                  };
                },
                familyHelp.start,
              )}
              {entry(
                "sources.0.family.ties.diameter",
                own.ties.diameter,
                (s, diameter) => ({
                  ...s,
                  family: {
                    ...s.family,
                    ties: { ...s.family.ties!, diameter },
                  },
                }),
                familyHelp.width,
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

// The family's slots as the list of what prints: each with its value, and why
// one cannot print.
export function slotLabels(
  family: FamilyEntry,
  slots: readonly FamilySlot[] | undefined,
) {
  const values = distinctReadouts(family.values);
  return family.values.map((_, i) => {
    const slot = slots?.[i];
    const name = `${family.noun === "knot" ? "Knot" : "Curve"} ${i + 1} · ${values[i]}`;
    return {
      name,
      missing: slot?.status === "missing" ? slot.reason : undefined,
      repeat: slot?.status === "repeat" ? slot.of : undefined,
    };
  });
}

// From the engraving to the solid: who printed, the gap between each two
// neighbors, and what holds them together.
export function FamilyGaps({
  report,
  family,
  clearance,
  seen,
  onLook,
}: {
  report: FamilyReport;
  family: FamilyEntry;
  clearance: number;
  // The pair the drawing last turned to.
  seen: readonly string[];
  onLook: (g: FamilyGap) => void;
}) {
  const printed = report.slots.filter((s) => s.status === "printed");
  const gone = (status: FamilySlot["status"]) =>
    report.slots.filter((s) => s.status === status).map((s) => s.id);
  const missing = gone("missing"),
    repeated = gone("repeat"),
    values = distinctReadouts(report.slots.map((s) => s.value));
  const valueOf = (s: FamilySlot) => values[report.slots.indexOf(s)];
  const joined = new Set(report.joined.map((j) => j.ids.join()));
  const rods = report.ties.reduce((n, t) => n + t.rods, 0);
  const { noun } = family;
  return (
    <div>
      <h4 className="paths-group">From the engraving to the solid</h4>
      <ul
        className="paths-history-report"
        aria-label="From the engraving to the solid"
      >
        <li>
          <strong>Members</strong>: {printed.length} of {report.slots.length}{" "}
          print, from {noun} {printed[0].id.split("/")[1]} ({family.parameter}{" "}
          {valueOf(printed[0])})
          {printed.length > 1 &&
            ` to ${noun} ${printed.at(-1)!.id.split("/")[1]} (${valueOf(printed.at(-1)!)})`}
          {missing.length > 0 &&
            `; ${slotList(missing, noun)} cannot print whole`}
          {repeated.length > 0 &&
            `; ${slotList(repeated, noun)} ${repeated.length > 1 ? "repeat" : "repeats"} another`}
          .
        </li>
        {report.ties.length > 0 && (
          <li>
            <strong>Ties</strong>: {plural(rods, "rod")} at t ={" "}
            {report.ties.map((t) => readout(t.t, 4)).join(", ")}. They were
            added for the print and are no part of the family.
          </li>
        )}
        {report.joined.length > 0 && (
          <li>
            <strong>Joined</strong>: {plural(report.joined.length, "pair")} of{" "}
            {noun}s whose tubes overlap.
          </li>
        )}
      </ul>
      {report.neighbors.length > 0 && (
        <>
          <p className="note">
            Choose two neighbors to look through the gap between them.
          </p>
          <ul className="flight-stretches" aria-label="Gaps between neighbors">
            {report.neighbors.map((g) => (
              <li key={g.ids.join()}>
                <button
                  type="button"
                  aria-pressed={seen.join() === g.ids.join()}
                  data-status={
                    joined.has(g.ids.join()) || g.gap >= clearance
                      ? undefined
                      : "fail"
                  }
                  onClick={() => onLook(g)}
                >
                  {slotList(g.ids, noun).replace(/^./, (c) => c.toUpperCase())}
                  <span>{gapText(g, joined.has(g.ids.join()))}</span>
                </button>
              </li>
            ))}
          </ul>
          {report.neighbors.some((g) => g.linking) && (
            <p className="note">
              Linked {noun}s can never be taken apart, even untied.
            </p>
          )}
        </>
      )}
    </div>
  );
}
