import { expect, type Locator, type Page } from "@playwright/test";

// Shared by the engraving specs: the member stepper above the drawing (shown
// in Selected member presentation), a count of the engine's compute
// requests, and a record of every change to a notebook control's disabled
// state.

export const stepper = (page: Page) => {
  const line = page.locator(".app:visible .plot-heading .engraving-member");
  return {
    line,
    previous: line.getByRole("button", {
      name: "Previous member",
      exact: true,
    }),
    next: line.getByRole("button", { name: "Next member", exact: true }),
    readout: line.locator("p"),
  };
};

const presentation = (page: Page) =>
  page.getByLabel("Family presentation", { exact: true });

// The selected slot as the stepper reads it (zero-based).
async function ordinal(page: Page) {
  const text = await stepper(page).readout.textContent();
  return Number(/Selected member (\d+)/.exec(text ?? "")![1]) - 1;
}

// Selects member id as a reader does: Selected member presentation, then
// Previous or Next above the drawing until it is reached. The presentation
// the study had is restored afterwards.
export async function selectMember(page: Page, id: number) {
  const before = await presentation(page).inputValue();
  if (before !== "selected") await presentation(page).selectOption("selected");
  const { next, previous } = stepper(page);
  for (let at = await ordinal(page); at !== id;) {
    await (at < id ? next : previous).click();
    const was = at;
    await expect.poll(() => ordinal(page)).not.toBe(was);
    at = await ordinal(page);
  }
  if (before !== "selected") await presentation(page).selectOption(before);
}

// Counts compute requests sent to any engine worker, before the page loads.
export async function countComputeRequests(page: Page) {
  await page.addInitScript(() => {
    const Native = window.Worker;
    Object.assign(window, { computeRequests: 0 });
    window.Worker = class extends Native {
      postMessage(data: any, options?: any) {
        if (data?.action === "compute") (window as any).computeRequests++;
        super.postMessage(data, options);
      }
    } as typeof Worker;
  });
  return () => page.evaluate(() => (window as any).computeRequests as number);
}

// Records each change to the disabled attribute of a button, select or input
// in the visible notebook from now on.
export async function recordDisabledChanges(page: Page) {
  await page.evaluate(() => {
    const changes: string[] = [];
    Object.assign(window, { disabledChanges: changes });
    new MutationObserver((records) => {
      for (const r of records)
        if (r.attributeName === "disabled")
          changes.push(
            `${(r.target as Element).tagName} ${(r.target as Element).getAttribute("aria-label") ?? (r.target as Element).textContent}`,
          );
    }).observe(document.querySelector(".app:not([hidden])") ?? document.body, {
      attributes: true,
      attributeFilter: ["disabled"],
      subtree: true,
    });
  });
  return () => page.evaluate(() => (window as any).disabledChanges as string[]);
}

export const expectEnd = async (button: Locator, atEnd: boolean) =>
  atEnd
    ? await expect(button).toHaveAttribute("aria-disabled", "true")
    : await expect(button).not.toHaveAttribute("aria-disabled", "true");
