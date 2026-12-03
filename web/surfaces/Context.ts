import { createContext } from "react";
import type { SurfaceStudy } from "./SurfaceResearch";

// #548 research: with ?research=548, the 3D notebook opens the printable
// surface preview over a surface or level-set study. Without the gate
// nothing offers it.
export const researchSurfaces = () =>
  typeof location !== "undefined" &&
  new URLSearchParams(location.search).get("research") === "548";
export const SurfaceResearchContext = createContext<{
  begin: (study?: SurfaceStudy) => void;
} | null>(null);
