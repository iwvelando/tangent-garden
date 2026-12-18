import { test, expect, type Page } from "@playwright/test";
import { deflateRawSync } from "node:zlib";
import { wireStudy } from "./study-link-wire";
import { choosePreset } from "./helpers";
import { spatial, settled, app } from "./preset-study";
import { spatialPresets } from "../web/spatial/presets";
import type { SpatialStudy } from "../web/spatial/link";
import { expectedTitle } from "./x881-titles";
import { representatives } from "./x881-signatures";

// Research for #881, not for merge. Two candidate placements for the 3D
// example walks:
//
// - walkFolded: preset-study.ts's replacement walk, unchanged, whose plain
//   page also checks, for each example it already opens, what three other
//   walks open every example to check: its construction title and eyebrow
//   (notebook-consistency.spec.ts), every help's tiers (help-text.spec.ts)
//   and the weight control (spatial-strokes.spec.ts).
// - walkRepresentatives: the same replacement walk, unfolded, over one
//   example of each shape (x881-signatures.ts) instead of every example.

const token = (study: unknown) =>
  deflateRawSync(
    Buffer.from(JSON.stringify({ v: 1, notebook: "3d", study })),
  ).toString("base64url");
const unpack = (href: string) => wireStudy(/#s=(.*)$/.exec(href)![1]);

async function linked(page: Page) {
  const copied = app(page).getByText("Link copied", { exact: true });
  await expect(copied).toHaveCount(0);
  await app(page)
    .getByRole("button", { name: "Copy link", exact: true })
    .click();
  await expect(copied).toBeVisible();
  const study = unpack(
    await page.evaluate(() => navigator.clipboard.readText()),
  );
  await page.mouse.click(1, 1);
  return study;
}
async function openLink(page: Page, link: string, study: SpatialStudy) {
  await page.goto(`${spatial.url}#s=${link}`);
  await expect
    .poll(() => page.evaluate(() => location.hash), { timeout: 30_000 })
    .toBe("");
  await settled(page, spatial.stage);
  await expect.poll(() => linked(page), { timeout: 30_000 }).toEqual(study);
}

// help-text.spec.ts's reader and limits.
const words = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;
async function helps(page: Page) {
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

async function folded(page: Page, i: number) {
  const p = spatialPresets[i],
    label = p.name;
  const heading = page.locator(".app:visible .plot-heading");
  await expect
    .soft(heading.locator("h1"), label)
    .toHaveText(expectedTitle(label));
  // The eyebrow as displayed: innerText applies the stylesheet's
  // text-transform, as notebook-consistency.spec.ts reads it (#881 F004).
  await expect
    .poll(() => heading.locator(".eyebrow").innerText(), { message: label })
    .toBe(p.detail.toUpperCase());
  let checked = 0;
  for (const { topic, paired, essentials, more } of await helps(page)) {
    expect
      .soft(words(essentials), `${label} · ${topic}: ${essentials}`)
      .toBeLessThanOrEqual(paired ? 12 : 20);
    if (more !== null) {
      expect.soft(words(more), `${label} · ${topic}`).toBeGreaterThan(0);
      expect
        .soft(words(more), `${label} · ${topic}: ${more}`)
        .toBeLessThanOrEqual(60);
    }
    checked++;
  }
  expect.soft(checked, `${label} has helps`).toBeGreaterThan(0);
  await expect
    .soft(
      page.getByRole("group", { name: "Lines" }).getByLabel("Weight", {
        exact: true,
      }),
      label,
    )
    .toHaveValue(p.sight?.weight ?? "regular");
}

function walkList(name: string, list: number[], fold: boolean) {
  const chunk = 15;
  for (let from = 0; from < list.length; from += chunk) {
    const indices = list.slice(from, from + chunk);
    test(`x881 ${name}: examples ${indices[0]}–${indices.at(-1)} replace the whole study`, async ({
      page,
      context,
    }) => {
      test.setTimeout(60_000 + 20_000 * indices.length);
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.goto(spatial.url);
      await choosePreset(page, spatial.start);
      await settled(page, spatial.stage);
      const edited = spatial.edit(await linked(page));
      const link = token(edited);
      const plain = await context.newPage();
      await plain.goto(spatial.url);
      await settled(plain, spatial.stage);
      for (const i of indices) {
        await choosePreset(plain, String(i));
        await settled(plain, spatial.stage);
        if (fold) await folded(plain, i);
        const expected = await linked(plain);
        spatial.own(i, expected);
        await openLink(page, link, edited);
        await choosePreset(page, String(i));
        await settled(page, spatial.stage);
        expect(await linked(page), `example ${i}`).toEqual(expected);
      }
    });
  }
}

const every = spatialPresets.map((_, i) => i);
// Through the last example when no end is named, so new examples join.
export function walkFolded(first: number, last = every.length - 1) {
  walkList("folded", every.slice(first, last + 1), true);
}
export function walkRepresentatives(part: number, parts: number) {
  const r = representatives(),
    size = Math.ceil(r.length / parts);
  walkList("representatives", r.slice(part * size, (part + 1) * size), false);
}
