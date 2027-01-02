import { createContext } from "react";
import type { SurfacePhysical, SurfaceSource } from "./model";

// Make physical opens over the 3D notebook's surface, level-set or ribbon study:
// the source frozen from it, what it is called, the settings, which keep
// returns to the study, and the study the workshop's link saves. Nothing
// else of the study changes.
export type SurfaceWorkshopEntry = {
  source: SurfaceSource;
  name: string;
  settings: SurfacePhysical;
  keep: (settings: SurfacePhysical) => void;
  link: (settings: SurfacePhysical) => object;
  // A ribbon's study prints its curve as a tube too: opens that instead, with
  // these settings kept.
  tube?: (settings: SurfacePhysical, via: "keyboard" | "pointer") => void;
  via: "keyboard" | "pointer";
  restoreFocus: (via: "keyboard" | "pointer") => void;
};
export const SurfaceWorkshopContext = createContext<{
  begin: (entry: SurfaceWorkshopEntry) => void;
}>({ begin: () => {} });
