import { createContext } from "react";
import type { ReliefPhysical, ReliefSource } from "./model";

// Make physical opens over the 2D notebook's study or the Apollonian
// garden: the source frozen from it, what it is called, the settings,
// which keep returns to the study, and the study the workshop's link
// saves. Nothing else of the study changes.
export type ReliefWorkshopEntry = {
  source: ReliefSource;
  settings: ReliefPhysical;
  keep: (settings: ReliefPhysical) => void;
  link: (settings: ReliefPhysical) => object;
  via: "keyboard" | "pointer";
  restoreFocus: (via: "keyboard" | "pointer") => void;
};
export const ReliefWorkshopContext = createContext<{
  begin: (entry: ReliefWorkshopEntry) => void;
}>({ begin: () => {} });
