import { useRef } from "react";

const focusable =
  'a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"])';

// A finite engraving's section in a study that admits no target is offered
// only while the engraving is on, so turning it off removes the section and
// the switch that had focus. A reader using the keyboard (or assistive
// technology, which sends neither) then continues at the next control after
// where the section stood, rather than at the top of the page. A pointer
// leaves focus alone: iOS rings a scripted focus after a tap.
export function useEngravingExit() {
  const section = useRef<HTMLElement>(null);
  const via = useRef<"keyboard" | "pointer">("keyboard");
  return {
    ref: section,
    onPointerDownCapture: () => {
      via.current = "pointer";
    },
    onKeyDownCapture: () => {
      via.current = "keyboard";
    },
    // Called as the reader turns off an engraving whose section will go.
    leaving: () => {
      const node = section.current;
      const sidebar = node?.closest("aside");
      if (!node || !sidebar || via.current !== "keyboard") return;
      // The nearest element before the section that stays when it goes.
      let anchor: Element | null = node;
      while (anchor && !anchor.previousElementSibling)
        anchor = anchor.parentElement;
      const before = anchor?.previousElementSibling;
      if (!before) return;
      // The section goes when React commits the change, normally before
      // the next frame; allow a few in case a render is deferred.
      let frames = 10;
      const move = () => {
        if (!before.isConnected) return;
        if (node.isConnected) {
          if (--frames > 0) requestAnimationFrame(move);
          return;
        }
        // Unless the reader has already moved on.
        if (
          document.activeElement !== document.body &&
          document.activeElement !== null
        )
          return;
        [...sidebar.querySelectorAll<HTMLElement>(focusable)]
          .find(
            (e) =>
              !before.contains(e) &&
              before.compareDocumentPosition(e) &
                Node.DOCUMENT_POSITION_FOLLOWING &&
              e.getClientRects().length > 0 &&
              !e.matches(":disabled"),
          )
          ?.focus();
      };
      requestAnimationFrame(move);
    },
  };
}
