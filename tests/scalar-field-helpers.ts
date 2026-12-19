import { expect, type Page } from "@playwright/test";
import { choosePreset } from "./helpers";

// Every numeric curve and construction parameter is a constant expression
// resolved by the Go parser, like the domain bounds: pi, e, phi, arithmetic,
// and functions, but never t, x, or a. Whole-number counts stay numeric.
// The scalar-field specs check this per notebook. This helper names no
// part of the app, so that the planner selects each spec by its own words
// (docs/contributing.md, Verification plan).
export async function ready(page: Page, preset: string) {
  await page.goto("/");
  await expect(page.locator("#artwork")).toBeVisible();
  await choosePreset(page, { label: preset });
  await settled(page);
}
export async function settled(page: Page) {
  await expect(page.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
}
export async function definition(page: Page) {
  return JSON.parse((await page.locator("#artwork desc").textContent())!);
}
export const field = (page: Page, name: string) =>
  page.getByRole("textbox", { name, exact: true });
export const phi = (1 + Math.sqrt(5)) / 2;

// Refuses `t` in every scalar field of every visible pair in `scope`, one
// at a time, and returns how many it refused. Each refusal is shown under
// the field that failed: that input is invalid and described by an error
// inside its own Field, no other control in the pair is invalid, the
// notebook shows no second alert, and no control in the pair moves. Then
// the field's text is restored. A notebook's fields can each be reported
// under another control, or in the study's alert after the controls, while
// every message still names the field; this sees where it lands.
export async function errorsStayUnderTheirFields(
  page: Page,
  notebook: string,
  scope = "aside",
) {
  let refused = 0;
  for (const pair of await page.locator(`${scope} .pair`).all()) {
    if (!(await pair.isVisible())) continue;
    const controls = pair.locator(":scope > .field > :is(input, select)");
    const boxes = () =>
      controls.evaluateAll((els) =>
        els.map((e) => {
          const r = e.getBoundingClientRect();
          const p = e.closest(".pair")!.getBoundingClientRect();
          return [Math.round(r.x - p.x), Math.round(r.y - p.y)];
        }),
      );
    const scalars = pair.locator(
      ':scope > .field > input[type="text"][inputmode="text"]',
    );
    for (const input of await scalars.all()) {
      if (!(await input.isEditable())) continue;
      const name =
        (await input.getAttribute("aria-label")) ??
        (await input.evaluate(
          (e) => (e as HTMLInputElement).labels?.[0]?.innerText.trim() ?? "",
        ));
      const where = `${notebook} · ${name}`;
      const text = await input.inputValue();
      const before = await boxes();
      await input.fill("t");
      await expect(input, `${where} is marked invalid`).toHaveAttribute(
        "aria-invalid",
        "true",
      );
      const placed = await input.evaluate((e) => {
        const ids = (e.getAttribute("aria-describedby") ?? "").split(" ");
        const own = e.closest(".field")!;
        return ids.some((id) => {
          const error = document.getElementById(id);
          return !!error?.matches(".field-error") && own.contains(error);
        });
      });
      expect(placed, `${where}'s error is under it`).toBe(true);
      await expect(
        pair.locator('[aria-invalid="true"]'),
        `${where} alone is invalid in its pair`,
      ).toHaveCount(1);
      await expect(
        page.getByRole("alert"),
        `${where}'s error is the only alert`,
      ).toHaveCount(1);
      expect(await boxes(), `${where}'s error moved its pair`).toEqual(before);
      await input.fill(text);
      await expect(input, `${where} recovers`).not.toHaveAttribute(
        "aria-invalid",
        "true",
      );
      refused++;
    }
  }
  return refused;
}
