import { createContext } from "react";
import type { PlanarStudy } from "../planar-link";
// Recursive geometry opens over the notebook's study, which carries the
// figure to open in its `recursive` field and is otherwise left as it was.
export type RecursiveEntry = {
  study: PlanarStudy;
  via: "keyboard" | "pointer";
  restoreFocus: (via: "keyboard" | "pointer") => void;
};
export const RecursiveContext = createContext<{
  begin: (request: RecursiveEntry) => void;
}>({ begin: () => {} });
