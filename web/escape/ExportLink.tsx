import type { ReactNode } from "react";
import type { useQuietFocus } from "../quiet-focus";

// A link from a motion's help to its movie export settings (the
// Mandelbrot and Julia sets, Newton basins): it opens them, brings them into
// view and gives their summary focus, without a ring after a tap. Opening
// them through the element keeps the section open next time, as a click on
// its summary does.
export function ExportLink({
  target,
  quiet,
  children,
}: {
  target: string;
  quiet: ReturnType<typeof useQuietFocus>;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="text-button export-link"
      onClick={() => {
        const details = document.getElementById(target);
        if (!(details instanceof HTMLDetailsElement)) return;
        details.open = true;
        quiet.quiet();
        details.querySelector("summary")?.focus({ preventScroll: true });
        details.scrollIntoView({ block: "center" });
      }}
    >
      {children}
    </button>
  );
}
