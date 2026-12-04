import { expect, type Locator, type Page } from "@playwright/test";
import { examplesButton } from "./helpers";
import { gallery, journeyTitles } from "./gallery-helpers";

// Shared by the journey specs (journeys-*.spec.ts), split so that no one
// file holds a CI shard near its time limit (docs/contributing.md, CI shards).

export const journey = (page: Page) =>
  page.getByRole("dialog", { name: "Light finding a cusp", exact: true });
// The geodesic fan can take more than the usual wait while another worker
// draws 3D playback in software. Keep the same readiness signal.
export const expectGeodesic = expect.configure({ timeout: 45_000 });
export const journeyDrawingReady = (dialog: Locator, title: string) =>
  (title === journeyTitles[5] ? expectGeodesic : expect)(
    dialog.locator(".journey-art"),
  ).toHaveAttribute("aria-busy", "false");
export async function startJourney(page: Page, title = "Light finding a cusp") {
  await examplesButton(page).click();
  await gallery(page).getByRole("button", { name: title, exact: true }).click();
}
export async function journeyReady(page: Page) {
  await expect(journey(page)).toBeVisible();
  await journeyDrawingReady(journey(page), "Light finding a cusp");
}

export async function excursion(page: Page, title: string, step = 0) {
  await examplesButton(page).click();
  await gallery(page).getByRole("button", { name: title, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: title, exact: true });
  for (let i = 0; i < step; i++)
    await dialog
      .getByRole("button", { name: "Next step", exact: true })
      .click();
  // A pending step leaves the previous one, possibly settled, on show, so
  // wait for the requested step before its drawing settles.
  await expect(dialog.locator(".journey-step")).toHaveText(
    new RegExp(`^Step ${step + 1} of \\d+$`),
  );
  await journeyDrawingReady(dialog, title);
  return dialog;
}

// Holds worker compute replies while `holdReplies` is set, for release one
// at a time from `replies`, and counts those delivered.
export function interceptComputeReplies(page: Page, lifted = false) {
  return page.addInitScript((lifted) => {
    const w = window as any;
    const property = Object.getOwnPropertyDescriptor(
      Worker.prototype,
      "onmessage",
    )!;
    w.holdReplies = false;
    w.replies = [];
    w.delivered = 0;
    Object.defineProperty(Worker.prototype, "onmessage", {
      ...property,
      set(listener: (event: MessageEvent) => void) {
        property.set!.call(this, (event: MessageEvent) => {
          const computation =
            event.data.config || (lifted && event.data.result);
          const deliver = () => {
            if (computation) w.delivered++;
            listener.call(this, event);
          };
          if (w.holdReplies && computation) w.replies.push(deliver);
          else deliver();
        });
      },
    });
  }, lifted);
}

// Each step's one experiment control, as the journey declares it.
export const experiment = (page: Page) =>
  journey(page).getByRole("group", { name: "Explore this study" });
export const drawnStudy = async (page: Page) =>
  JSON.parse((await journey(page).locator("svg desc").textContent())!);
