import { createContext } from "react";
import type { RecursivePhysical } from "./model";

// The Menger study opens over the 3D notebook's study, which carries the
// study to open in its `recursiveSolid` field and is otherwise left as it
// was.
export type RecursiveSolidEntry = {
  study: import("../spatial/link").SpatialStudy;
  via: "keyboard" | "pointer";
  restoreFocus: (via: "keyboard" | "pointer") => void;
};
export const RecursiveSolidContext = createContext<{
  begin: (entry: RecursiveSolidEntry) => void;
}>({ begin: () => {} });

// Make physical opens over the Menger study: the generation frozen from
// the study, the settings, which keep returns to the study, and the study
// the workshop's link saves. Nothing else of the study changes.
export type RecursiveWorkshopEntry = {
  depth: number;
  settings: RecursivePhysical;
  keep: (settings: RecursivePhysical) => void;
  link: (settings: RecursivePhysical) => object;
  via: "keyboard" | "pointer";
  restoreFocus: (via: "keyboard" | "pointer") => void;
};
export const RecursiveWorkshopContext = createContext<{
  begin: (entry: RecursiveWorkshopEntry) => void;
}>({ begin: () => {} });
