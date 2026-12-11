import { createContext } from "react";
import type { ReliefPhysical, ReliefSource } from "./model";

// Make physical opens over the 2D notebook's study, the Apollonian garden,
// recursive geometry or the Mandelbrot and Julia sets: the source frozen
// from it, what it is called, the settings, which keep returns to the
// study, and the study the workshop's link saves. Keep and link also
// receive the source as the workshop left it: a fractal source's own
// controls edit it (fractal.ts), and the study keeps what it owns of it.
export type ReliefWorkshopEntry = {
  source: ReliefSource;
  settings: ReliefPhysical;
  keep: (settings: ReliefPhysical, source: ReliefSource) => void;
  link: (settings: ReliefPhysical, source: ReliefSource) => object;
  via: "keyboard" | "pointer";
  restoreFocus: (via: "keyboard" | "pointer") => void;
};
export const ReliefWorkshopContext = createContext<{
  begin: (entry: ReliefWorkshopEntry) => void;
}>({ begin: () => {} });
