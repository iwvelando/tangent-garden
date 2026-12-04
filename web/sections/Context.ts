import { createContext } from "react";
import type { FourRequest } from "../tesseract/four-print";
import type { SectionPhysical } from "./model";

// Make physical opens over a 4D dual pair's one-plane section: the section
// frozen from the study, what it is called, the settings, which keep
// returns to the study, and the study the workshop's link saves. Nothing
// else of the study changes.
export type SectionWorkshopEntry = {
  section: FourRequest;
  name: string;
  settings: SectionPhysical;
  keep: (settings: SectionPhysical) => void;
  link: (settings: SectionPhysical) => object;
  via: "keyboard" | "pointer";
  restoreFocus: (via: "keyboard" | "pointer") => void;
};
export const SectionWorkshopContext = createContext<{
  begin: (entry: SectionWorkshopEntry) => void;
}>({ begin: () => {} });
