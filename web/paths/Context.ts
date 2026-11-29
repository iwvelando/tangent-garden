import { createContext } from "react";
import type { PathPhysical, PathSource } from "./model";

// Make physical opens over the 3D or 4D notebook's study: the study as it
// was, for the workshop's link; the source frozen from it; and the
// settings, which keep returns to the notebook. Nothing else of the study
// changes.
export type PathWorkshopEntry = {
  notebook: "3d" | "4d";
  study: object;
  source: PathSource;
  // What the source is called, for the heading and the file name.
  name: string;
  settings: PathPhysical;
  keep: (settings: PathPhysical) => void;
  via: "keyboard" | "pointer";
  restoreFocus: (via: "keyboard" | "pointer") => void;
};
export const PathWorkshopContext = createContext<{
  begin: (entry: PathWorkshopEntry) => void;
}>({ begin: () => {} });
