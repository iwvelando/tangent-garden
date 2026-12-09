import { createContext } from "react";
import type { PlanarStudy } from "../planar-link";
// Newton basins open over the notebook's study, which carries the study to
// open in its `newton` field and is otherwise left as it was.
export type NewtonEntry = {
  study: PlanarStudy;
  via: "keyboard" | "pointer";
  restoreFocus: (via: "keyboard" | "pointer") => void;
};
export const NewtonContext = createContext<{
  begin: (request: NewtonEntry) => void;
}>({ begin: () => {} });
