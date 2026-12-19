import { expect, type Page } from "@playwright/test";

// Help opens on its essentials: one short line, shorter still in a paired
// column. Whatever more a reader may want waits behind Show more, and is
// itself a short paragraph, so a narrow sidebar column never opens onto a
// page of text (AGENTS.md, Help text).
export const briefWords = 20;
export const pairedBriefWords = 12;
export const moreWords = 60;

export const words = (text: string) =>
  text.trim().split(/\s+/).filter(Boolean).length;

// Reads every help in the sidebar, open or not, folded sections included,
// and returns each one's topic, essentials and more.
export async function helps(page: Page) {
  return page.locator(".app:visible aside").evaluate((aside) =>
    Array.from(aside.querySelectorAll(".help-toggle"), (toggle) => {
      const help = document.getElementById(
        toggle.getAttribute("aria-controls")!,
      )!;
      const brief = help.querySelector(".hint-brief");
      let essentials = help.textContent ?? "";
      if (brief) {
        const copy = brief.cloneNode(true) as HTMLElement;
        copy.querySelector(".help-more")?.remove();
        essentials = copy.textContent ?? "";
      }
      return {
        topic: toggle.getAttribute("aria-label")!,
        paired: toggle.closest(".pair") !== null,
        essentials: essentials.trim(),
        more: help.querySelector(".hint-more")?.textContent?.trim() ?? null,
      };
    }),
  );
}

// Checks every help the page's sidebar holds against the limits above,
// softly, so one long help names itself without hiding the next. Each
// message starts with `where`, the example being read. Returns how many
// helps were read, so a caller can tell a sweep that found none.
export async function expectHelpTiers(page: Page, where: string) {
  let checked = 0;
  for (const { topic, paired, essentials, more } of await helps(page)) {
    expect
      .soft(
        words(essentials),
        `${where} · ${topic} opens with ${words(essentials)} words: ${essentials}`,
      )
      .toBeLessThanOrEqual(paired ? pairedBriefWords : briefWords);
    // A second tier has something to show, and stays short.
    if (more !== null) {
      expect.soft(words(more), `${where} · ${topic}`).toBeGreaterThan(0);
      expect
        .soft(
          words(more),
          `${where} · ${topic} shows ${words(more)} more words: ${more}`,
        )
        .toBeLessThanOrEqual(moreWords);
    }
    checked++;
  }
  return checked;
}
