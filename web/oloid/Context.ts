import { createContext } from "react";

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
