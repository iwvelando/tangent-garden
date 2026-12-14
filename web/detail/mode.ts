// Print a detail's mode in a plaque's workshop (#717, #761): whether it
// is open, its region and the pieces it keeps, the drag over the drawing,
// and the way in and back. Transient: no link carries them. A region a
// person edited is kept for the next solid; one still as a proposal gave
// it follows that proposal to the next solid, so a seat's sample follows
// the seat when its hardware changes, and a solid whose first proposal
// differs (a seat added or set aside) opens on its own first.
import { useRef, useState, type RefObject } from "react";
import type { DetailProposal, DetailRegion, DetailSubject } from "./model";

const same = (a: DetailRegion, b: DetailRegion) =>
  JSON.stringify(a) === JSON.stringify(b);

export function useDetailMode(
  subject: DetailSubject | undefined,
  quiet: (() => void) | undefined,
  view: RefObject<HTMLElement | null>,
) {
  const [detailing, setDetailing] = useState(false);
  const [region, setRegion] = useState<DetailRegion>();
  const [keep, setKeep] = useState<number[]>();
  // The region is being dragged over the drawing.
  const [grabbed, setGrabbed] = useState(false);
  const entry = useRef<HTMLButtonElement>(null);
  // The proposal the region was last set to, and the solid it came from.
  const proposed = useRef<{
    id: string;
    region: DetailRegion;
    key: string;
    first: string;
  }>(undefined);
  const propose = (s: DetailSubject, p: DetailProposal) => {
    proposed.current = {
      id: p.id,
      region: p.region,
      key: s.key,
      first: s.proposals[0]?.id,
    };
    setRegion(p.region);
    setKeep(p.keep);
  };
  const open = () => {
    if (!subject?.proposals.length) return;
    const was = proposed.current;
    if (!region) propose(subject, subject.proposals[0]);
    else if (was && was.key !== subject.key && same(region, was.region)) {
      const first = subject.proposals[0];
      const again =
        first.id === was.first
          ? (subject.proposals.find((p) => p.id === was.id) ?? first)
          : first;
      propose(subject, again);
    }
    setDetailing(true);
    // On a phone the drawing, with the region over it, sits above the
    // panel: bring it into view.
    requestAnimationFrame(() =>
      view.current?.scrollIntoView({ block: "nearest" }),
    );
  };
  // Back from the detail, focus returns to its entry.
  const leave = () => {
    setDetailing(false);
    setGrabbed(false);
    requestAnimationFrame(() => {
      quiet?.();
      entry.current?.focus();
    });
  };
  const onProposal = (p: DetailProposal) => subject && propose(subject, p);
  return {
    detailing,
    region,
    setRegion,
    keep,
    setKeep,
    grabbed,
    setGrabbed,
    entry,
    open,
    leave,
    onProposal,
  };
}
