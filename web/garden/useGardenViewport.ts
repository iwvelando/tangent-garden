import type { RefObject } from "react";
import { useDialogScrollLock, useDialogViewport } from "../useDialogViewport";

export function useGardenViewport(dialog: RefObject<HTMLDialogElement | null>) {
  useDialogViewport(
    dialog,
    "(max-width: 700px), (orientation: landscape) and (max-height: 500px)",
  );
  useDialogScrollLock("garden-open");
}
