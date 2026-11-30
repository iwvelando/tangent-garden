import type { ReactNode, RefObject } from "react";
import {
  useDialogScrollLock,
  useDialogViewport,
  workspacePhone,
} from "./useDialogViewport";
import "./workspace.css";

// The bar every standalone workspace opens with (web/workspace.css): the way
// back first, then what the workspace is, then its own actions (link,
// animation, export). A workspace that only returns or adopts has none.
export function WorkspaceHeader({
  back,
  eyebrow,
  title,
  titleId,
  children,
}: {
  back: ReactNode;
  eyebrow: ReactNode;
  title: ReactNode;
  titleId: string;
  children?: ReactNode;
}) {
  return (
    <header className="workspace-header">
      <div className="workspace-back">{back}</div>
      <div className="workspace-title">
        <p className="eyebrow">{eyebrow}</p>
        <h2 id={titleId}>{title}</h2>
      </div>
      {children && <div className="workspace-actions">{children}</div>}
    </header>
  );
}

// The page behind stays where it was, and on a phone, upright or sideways,
// the dialog fits the visible viewport above the keyboard, revealing a
// focused field in its own scroll (the panel when split). A workspace shown
// in another shell, such as a guided journey's, leaves this to that shell;
// that shell may anchor it on any element inside the dialog.
export function useWorkspaceViewport(
  dialog: RefObject<HTMLElement | null>,
  enabled = true,
) {
  useDialogViewport(dialog, workspacePhone, enabled);
  useDialogScrollLock(enabled ? "workspace-open" : null);
}
