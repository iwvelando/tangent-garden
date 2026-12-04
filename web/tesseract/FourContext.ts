import { createContext } from "react";
import type { FourSource } from "./four-print";

// #550 research: with ?research=550, the 4D notebook opens the physical
// 4D preview over a dual pair's study, and the preview opens over the
// notebook on load. Without the gate nothing offers it.
export const researchFour = () =>
  typeof location !== "undefined" &&
  new URLSearchParams(location.search).get("research") === "550";
export type FourStudy = { name: string; source: FourSource };
export const FourResearchContext = createContext<{
  begin: (study?: FourStudy) => void;
} | null>(null);
