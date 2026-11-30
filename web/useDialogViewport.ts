import { useLayoutEffect, type RefObject } from "react";

// What a phone looks like to the standalone workspaces (web/workspace.css):
// narrow, or short because it is held sideways.
export const workspacePhone = "(max-width: 700px), (max-height: 500px)";
// Where a standalone workspace stacks rather than splits (web/workspace.css).
export const stackedWorkspace =
  "(max-width: 700px) and (orientation: portrait), (max-width: 599px)";

// The element whose scroll shows a field: the nearest scrolling ancestor
// inside the dialog (a workspace's panel), else the dialog itself.
function scrollerOf(field: HTMLElement, box: HTMLElement) {
  for (let n = field.parentElement; n && n !== box; n = n.parentElement) {
    const y = getComputedStyle(n).overflowY;
    if ((y === "auto" || y === "scroll") && n.scrollHeight > n.clientHeight)
      return n;
  }
  return box;
}

// A field that brings up the keyboard. Only these are revealed: pressing a
// drawing, slider, button or menu focuses it too, and scrolling it then would
// move it from under the finger mid-gesture.
const nonText = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);
const typedInto = (e: Element | null): e is HTMLElement =>
  e instanceof HTMLTextAreaElement ||
  (e instanceof HTMLInputElement && !nonText.has(e.type)) ||
  (e instanceof HTMLElement && e.isContentEditable);

export function useDialogViewport(
  anchor: RefObject<HTMLElement | null>,
  phoneLayout = "(max-width: 700px)",
  enabled = true,
) {
  // iOS opens its keyboard by shortening the visual viewport and panning it
  // down the layout viewport, which a modal fills: the page behind showed
  // below the dialog, and the focused field could stay under the keyboard.
  // On a phone the dialog fits the visual viewport instead, and once the
  // keyboard settles brings a focused field and its label into view. Only
  // the moments after focus count, so a reader who then scrolls away is left
  // there. Pinch zoom keeps the browser's own behavior. Before paint, so a
  // workspace opens at its fitted height.
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport || !enabled) return;
    const box = anchor.current!.closest("dialog")!;
    const phone = matchMedia(phoneLayout);
    let timer = 0;
    let focusedAt = -Infinity;
    // Only the field's own scroll moves: scrolling the page as well, as
    // scrollIntoView does, pans iOS's viewport again mid-keyboard and moves
    // the dialog under the field it was revealing.
    const reveal = () => {
      const field = document.activeElement;
      if (!typedInto(field) || !box.contains(field)) return;
      const scroller = scrollerOf(field, box);
      const target = (field.closest(".field") ?? field).getBoundingClientRect();
      const outer = box.getBoundingClientRect(),
        inner = scroller.getBoundingClientRect();
      const top = Math.max(outer.top, inner.top);
      // A footer stuck to the scroll's foot (a stacked workspace's) covers
      // what passes beneath it, so the field stops above it.
      let bottom = Math.min(outer.bottom, inner.bottom);
      for (const footer of scroller.querySelectorAll(".workspace-footer"))
        if (getComputedStyle(footer).position === "sticky")
          bottom = Math.min(bottom, footer.getBoundingClientRect().top);
      const above = target.top - (top + 8);
      const below = target.bottom - (bottom - 8);
      if (above < 0) scroller.scrollTop += above;
      else if (below > 0) scroller.scrollTop += Math.min(below, above);
    };
    // The fitted height and the distance from the layout viewport's bottom to
    // the visible one are left for a docked player to follow. While the
    // visible viewport is the whole window, the stylesheet's full height
    // holds, so a turned phone never keeps the previous screen's height.
    const fit = () => {
      const shrunk =
        viewport.height < window.innerHeight - 0.5 || viewport.offsetTop > 0.5;
      const fitted =
        phone.matches && Math.abs(viewport.scale - 1) < 0.01 && shrunk;
      // Typing into a field while the dialog fits what the keyboard leaves:
      // held sideways that is a strip a field barely fits, so the workspace's
      // bar and footer step aside meanwhile (web/workspace.css).
      const field = document.activeElement;
      box.toggleAttribute(
        "data-keyboard",
        fitted && typedInto(field) && box.contains(field),
      );
      if (fitted) {
        const top = Math.max(0, viewport.offsetTop);
        box.style.top = `${top}px`;
        box.style.height = box.style.maxHeight = `${viewport.height}px`;
        box.style.setProperty("--view-height", `${viewport.height}px`);
        box.style.setProperty(
          "--dock-bottom",
          `${Math.max(0, window.innerHeight - top - viewport.height)}px`,
        );
      } else {
        box.style.top = box.style.height = box.style.maxHeight = "";
        box.style.removeProperty("--view-height");
        box.style.removeProperty("--dock-bottom");
      }
      if (!phone.matches || performance.now() - focusedAt > 1000) return;
      clearTimeout(timer);
      timer = window.setTimeout(reveal, 150);
    };
    const focus = (e: FocusEvent) => {
      if (!typedInto(e.target as Element)) return;
      focusedAt = performance.now();
      fit();
    };
    // Leaving a field brings the bar and footer back before the keyboard
    // has gone.
    const blur = () => {
      if (box.hasAttribute("data-keyboard")) fit();
    };
    fit();
    window.addEventListener("resize", fit);
    viewport.addEventListener("resize", fit);
    viewport.addEventListener("scroll", fit);
    phone.addEventListener("change", fit);
    box.addEventListener("focusin", focus);
    box.addEventListener("focusout", blur);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("resize", fit);
      viewport.removeEventListener("resize", fit);
      viewport.removeEventListener("scroll", fit);
      phone.removeEventListener("change", fit);
      box.removeEventListener("focusin", focus);
      box.removeEventListener("focusout", blur);
      box.removeAttribute("data-keyboard");
    };
  }, [anchor, phoneLayout, enabled]);
}

export function useDialogScrollLock(className: string | null) {
  // Undo any scroll of the study behind the dialog left over from the keyboard.
  useLayoutEffect(() => {
    if (!className) return;
    const root = document.documentElement;
    const { scrollX: x, scrollY: y } = window;
    root.classList.add(className);
    return () => {
      root.classList.remove(className);
      if (window.scrollX !== x || window.scrollY !== y) window.scrollTo(x, y);
    };
  }, [className]);
}
