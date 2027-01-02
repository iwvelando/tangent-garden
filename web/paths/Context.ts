import { createContext } from "react";
import type { HistoryEntry } from "../threebody/print";
import type { FamilyEntry } from "./family";
import type { FlightRun } from "./flight";
import type { PathPhysical, PathSource } from "./model";
import type { FrameworkMembers } from "../tesseract/four-print";

// Make physical opens over the 3D or 4D notebook's study, or over a
// three-body study: the study as it was, for the workshop's link; the
// source frozen from it, or the history whose bodies it prints; and the
// settings, which keep returns to the study. Nothing else of the study
// changes.
export type PathWorkshopEntry = {
  notebook: "2d" | "3d" | "4d";
  study: object;
  // The study the workshop's link saves, from the settings; absent, the
  // study with the settings as its `physical`.
  link?: (settings: PathPhysical) => object;
  source?: PathSource;
  // A three-body history: its bodies over the settings' interval, sampled
  // again whenever the settings change the tolerance.
  history?: HistoryEntry;
  // A vector field's run: how far each trajectory of the source goes.
  run?: FlightRun;
  // A spatial engraving's family: its members print instead of the source when
  // the settings say so.
  family?: FamilyEntry;
  // A dual pair's framework, from its object's descriptor
  // (tesseract/objects.ts, physical): the members offered, why a whole
  // configuration is not, and what the two configurations are called.
  framework?: {
    offered: readonly FrameworkMembers[];
    whole?: string;
    configurations: { primal: string; dual: string };
  };
  // A framed study whose ribbon prints too: opens that instead, with these
  // settings kept.
  ribbon?: (settings: PathPhysical, via: "keyboard" | "pointer") => void;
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
