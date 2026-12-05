import { createContext } from "react";
import type { PlanarStudy } from "../planar-link";
// The Mandelbrot and Julia study opens over the notebook's study, which
// carries the study to open in its `escape` field and is otherwise left as
// it was.
export type EscapeEntry = {
  study: PlanarStudy;
  via: "keyboard" | "pointer";
  restoreFocus: (via: "keyboard" | "pointer") => void;
};
export const EscapeContext = createContext<{
  begin: (request: EscapeEntry) => void;
}>({ begin: () => {} });
