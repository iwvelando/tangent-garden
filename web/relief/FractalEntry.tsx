// Make physical for a finite fractal (#562 research): shown only behind
// ?research=562, in the recursive geometry and Mandelbrot and Julia
// headers, as the garden's entry is. Its settings stay with the preview
// while it is open; nothing reaches the study or a link.
import { useContext, useRef } from "react";
import { useQuietFocus } from "../quiet-focus";
import { ReliefWorkshopContext } from "./Context";
import { fractalResearch } from "./fractal";
import { defaultRelief, type ReliefPhysical, type ReliefSource } from "./model";

export function FractalReliefEntry({
  source,
  disabled,
}: {
  source: () => ReliefSource;
  disabled: boolean;
}) {
  const owner = useContext(ReliefWorkshopContext);
  // A contour's declared error is √2 samples' spacing, and the relief
  // admits half its tolerance for it: at 4,096 samples across the rabbit's
  // Julia plane about 0.07 mm on a 120 mm plaque, over the 0.05 mm default
  // tolerance's half. 0.2 mm stays under the nozzle (#562).
  const settings = useRef<ReliefPhysical>({
    ...defaultRelief("fractal"),
    tolerance: 0.2,
  });
  const button = useRef<HTMLButtonElement>(null),
    wrap = useRef<HTMLSpanElement>(null),
    quiet = useQuietFocus(wrap);
  if (!fractalResearch()) return null;
  const open = (via: "keyboard" | "pointer") =>
    owner.begin({
      source: source(),
      settings: structuredClone(settings.current),
      keep: (s) => (settings.current = s),
      link: () => ({}),
      via,
      restoreFocus: (returnVia) => {
        if (returnVia === "pointer") quiet.onPointerDown();
        else quiet.onKeyDownCapture();
        quiet.quiet();
        button.current?.focus({ preventScroll: true });
      },
    });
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
