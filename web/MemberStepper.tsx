import type { KeyboardEvent } from "react";
import { count, distinctReadouts } from "./number-format";

// A finite engraving's member, as either notebook's scheduler holds it: a
// slot with its parameter value, and a frame once calculated or the reason
// it could not be.
export type SteppedMember = {
  id: number;
  value: number;
  frame?: unknown;
  error?: string;
};

// What the selected slot reads: its ordinal, its parameter value, and
// whether it is unavailable (with the reason) or still being calculated.
// Slots follow the family's count, so a new generation's empty first moment
// neither hides a slot nor skips one; a slot not yet handed to the
// scheduler, as while a constant is typed, is calculating too.
export function describeMember(
  members: readonly SteppedMember[],
  selected: number,
  slots: number,
  parameter: string,
  pending: boolean,
) {
  const at = Math.max(0, Math.min(selected, slots - 1));
  const member = members[at];
  const value = member
    ? ` · ${parameter} = ${distinctReadouts(members.map((m) => m.value))[at]}`
    : "";
  const state = member?.error
    ? ` · unavailable: ${member.error}`
    : member?.frame
      ? ""
      : pending || !member
        ? " · calculating"
        : " · unavailable";
  return {
    at,
    text: `Selected member ${count(at + 1)} of ${count(slots)}${value}${state}`,
  };
}

const keys: Record<string, (at: number, last: number) => number> = {
  ArrowLeft: (at) => at - 1,
  ArrowDown: (at) => at - 1,
  ArrowRight: (at) => at + 1,
  ArrowUp: (at) => at + 1,
  Home: () => 0,
  End: (_, last) => last,
};

// The finite engraving's one member control, beside the notebook's title
// and outside the drawing, while the study shows a selected member alone or
// draws the selected member's construction among the family: Previous and
// Next, then the selected member's ordinal, value and state.
// The buttons come first, so they never move as the value's length changes;
// on a phone held upright, whose settings sit below the drawing, they browse
// with the drawing in view. Each step changes only the selection; the
// members are already calculated, or calculating, for the whole family.
// Previous and Next stop at the ends, where they are aria-disabled rather
// than disabled, so a key held on one keeps its focus. With either focused,
// the arrow keys step and Home and End go to the ends.
export function MemberStepper({
  members,
  count: slots,
  selected,
  parameter,
  pending,
  onSelect,
}: {
  members: readonly SteppedMember[];
  count: number;
  selected: number;
  parameter: string;
  pending: boolean;
  onSelect: (id: number) => void;
}) {
  if (!Number.isInteger(slots) || slots < 1) return null;
  const d = describeMember(members, selected, slots, parameter, pending);
  const last = slots - 1;
  const go = (id: number) => {
    if (id >= 0 && id <= last && id !== d.at) onSelect(id);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const to = keys[e.key];
    if (!to || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    go(to(d.at, last));
  };
  return (
    <div
      className="engraving-member"
      role="group"
      aria-label="Browse members"
      onKeyDown={onKeyDown}
    >
      <button
        type="button"
        aria-label="Previous member"
        aria-disabled={d.at === 0 || undefined}
        onClick={() => go(d.at - 1)}
      >
        ‹
      </button>
      <button
        type="button"
        aria-label="Next member"
        aria-disabled={d.at === last || undefined}
        onClick={() => go(d.at + 1)}
      >
        ›
      </button>
      <p aria-live="polite">{d.text}</p>
    </div>
  );
}
