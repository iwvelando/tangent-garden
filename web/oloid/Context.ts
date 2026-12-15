import { createContext } from "react";
import type { OloidSource } from "./model";
import type { OloidPhysical } from "./physical";

// The rolling oloid opens over the 3D notebook's study, which carries the
// study to open in its `oloid` field and is otherwise left as it was.
export type OloidEntry = {
  study: import("../spatial/link").SpatialStudy;
  via: "keyboard" | "pointer";
  restoreFocus: (via: "keyboard" | "pointer") => void;
};
export const OloidContext = createContext<{
  begin: (entry: OloidEntry) => void;
}>({ begin: () => {} });

// Make physical opens over the rolling study, as it does over the Menger
// construction: the source frozen from the study, the settings, which keep
// returns to the study, and the study the workshop's link saves. Nothing
// else of the study changes, and nothing of its phase or camera is passed.
export type OloidWorkshopEntry = {
  source: OloidSource;
  settings: OloidPhysical;
  keep: (settings: OloidPhysical) => void;
  link: (settings: OloidPhysical) => object;
  via: "keyboard" | "pointer";
  restoreFocus: (via: "keyboard" | "pointer") => void;
};
export const OloidWorkshopContext = createContext<{
  begin: (entry: OloidWorkshopEntry) => void;
}>({ begin: () => {} });
