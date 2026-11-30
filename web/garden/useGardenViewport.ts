import type { RefObject } from "react";
import {
  useDialogScrollLock,
  useDialogViewport,
  workspacePhone,
} from "../useDialogViewport";

// The garden family's dialogs. Standalone, each is a workspace
// (useWorkspaceViewport). Shown in an overlay journey, the dialog keeps the
// fit it had before the workspace shell, until the journeys adopt it too.
export function useGardenViewport(
  dialog: RefObject<HTMLDialogElement | null>,
  journey = false,
) {
  useDialogViewport(
    dialog,
    journey
      ? "(max-width: 700px), (orientation: landscape) and (max-height: 500px)"
      : workspacePhone,
  );
  useDialogScrollLock(journey ? "garden-open" : "workspace-open");
}
