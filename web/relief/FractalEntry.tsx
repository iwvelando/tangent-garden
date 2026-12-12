// Make physical for a finite fractal, in the recursive geometry and
// Mandelbrot and Julia headers, as the garden's entry is: the workshop
// opens over the study with the source frozen from it, returning keeps
// the settings with the study, and a link saved with the workshop open
// opens it again.
import { useContext, useEffect, useRef } from "react";
import { useQuietFocus } from "../quiet-focus";
import { ReliefWorkshopContext } from "./Context";
import type { ReliefPhysical, ReliefSource } from "./model";

export function FractalReliefEntry({
  source,
  settings,
  keep,
  link,
  reopen,
  disabled,
}: {
  // The source as the study stands now.
  source: () => ReliefSource;
  // The settings the study keeps.
  settings: () => ReliefPhysical;
  keep: (settings: ReliefPhysical, source: ReliefSource) => void;
  link: (settings: ReliefPhysical, source: ReliefSource) => object;
  // Whether the study opened from a link saved with the workshop open.
  reopen: boolean;
  disabled: boolean;
}) {
  const owner = useContext(ReliefWorkshopContext);
  const button = useRef<HTMLButtonElement>(null),
    wrap = useRef<HTMLSpanElement>(null),
    quiet = useQuietFocus(wrap);
  const open = (via: "keyboard" | "pointer") =>
    owner.begin({
      source: source(),
      settings: structuredClone(settings()),
      keep,
      link,
      via,
      restoreFocus: (returnVia) => {
        if (returnVia === "pointer") quiet.onPointerDown();
        else quiet.onKeyDownCapture();
        quiet.quiet();
        button.current?.focus({ preventScroll: true });
      },
    });
  useEffect(() => {
    if (reopen) open("keyboard");
  }, []);
  return (
    <span
      ref={wrap}
      className="paths-entry"
      onPointerDown={quiet.onPointerDown}
      onKeyDownCapture={quiet.onKeyDownCapture}
    >
      <button
        ref={button}
        type="button"
        className="export"
        disabled={disabled}
        onClick={(e) => open(e.detail === 0 ? "keyboard" : "pointer")}
      >
        Make physical…
      </button>
    </span>
  );
}
