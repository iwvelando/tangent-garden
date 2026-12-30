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
// and returns each one's topic, essentials and more. A toggle whose help is
// not in the page returns `missing`, so the caller can name it and read on. A
// page without a sidebar reads as no helps; a busy one is read late (#958).
export async function helps(page: Page) {
  return page.locator(".app:visible aside").evaluateAll((asides) =>
    asides.flatMap((aside) =>
      Array.from(aside.querySelectorAll(".help-toggle"), (toggle) => {
        const topic = toggle.getAttribute("aria-label")!;
        const paired = toggle.closest(".pair") !== null;
        const controls = toggle.getAttribute("aria-controls");
        const help = controls ? document.getElementById(controls) : null;
        if (!help)
          return {
            topic,
            paired,
            missing: controls ?? "(no aria-controls)",
            essentials: "",
            more: null,
          };
        const brief = help.querySelector(".hint-brief");
        let essentials = help.textContent ?? "";
        if (brief) {
          const copy = brief.cloneNode(true) as HTMLElement;
          copy.querySelector(".help-more")?.remove();
          essentials = copy.textContent ?? "";
        }
        return {
          topic,
          paired,
          missing: null,
          essentials: essentials.trim(),
          more: help.querySelector(".hint-more")?.textContent?.trim() ?? null,
        };
      }),
    ),
  );
}

// Checks every help the page's sidebar holds against the limits above,
// softly, so one long help names itself without hiding the next. Each
// message starts with `where`, the example being read. Returns how many
// toggles were read, so a caller can tell a sweep that found none.
export async function expectHelpTiers(page: Page, where: string) {
  let checked = 0;
  // A sidebar that isn't there reads as no helps, which the caller names.
  const entries = await helps(page);
  for (const { topic, paired, missing, essentials, more } of entries) {
    checked++;
    if (missing !== null) {
      expect
        .soft(missing, `${where} · ${topic} controls a help in the page`)
        .toBeNull();
      continue;
    }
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
  }
  return checked;
}
