import { createContext } from "react";
import type { ThreeBodyRequest } from "../threebody/model";
import type { ZoetropeRequest, ZoetropeStudy } from "./model";
import type { ZoetropePhysical } from "./physical";

// The zoetrope opens over a three-body study: the history it plays, frozen
// as the study holds it, and about when that returns (0 when no period is
// known); the drum's settings, which keep returns to the study; and the
// study a link saves from them. Nothing else of the study changes.
export type ZoetropeEntry = {
  history: ThreeBodyRequest;
  period: number;
  configuration: { name: string; title: string; source: string };
  edited: boolean;
  settings: ZoetropeStudy;
  keep: (settings: ZoetropeStudy) => void;
  link: (settings: ZoetropeStudy) => object;
  via: "keyboard" | "pointer";
  restoreFocus: (via: "keyboard" | "pointer") => void;
};
export const ZoetropeContext = createContext<{
  begin: (entry: ZoetropeEntry) => void;
}>({ begin: () => {} });

// Make physical opens over the drum, as it does over the rolling oloid: the
// source frozen from it, its configuration's name for the files, the
// settings, which keep returns to it, and the study the workshop's link
// saves. Nothing of how the drum stands or is seen is passed.
export type ZoetropeWorkshopEntry = {
  source: ZoetropeRequest;
  configuration: { name: string; title: string };
  settings: ZoetropePhysical;
  keep: (settings: ZoetropePhysical) => void;
  link: (settings: ZoetropePhysical) => object;
  via: "keyboard" | "pointer";
  restoreFocus: (via: "keyboard" | "pointer") => void;
};
export const ZoetropeWorkshopContext = createContext<{
  begin: (entry: ZoetropeWorkshopEntry) => void;
}>({ begin: () => {} });
