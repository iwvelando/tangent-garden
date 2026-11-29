import type { RefObject } from "react";
import { useDialogScrollLock, useDialogViewport } from "./useDialogViewport";

// Both compact journey kinds own a modal; an inner layout may provide its
// anchor so the native workspace keeps owning that same dialog.
export function useJourneyViewport(anchor: RefObject<HTMLElement | null>) {
  useDialogViewport(anchor);
  useDialogScrollLock("journey-open");
}
