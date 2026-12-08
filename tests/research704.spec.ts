import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

// #704's research preview, through the real worker. Nothing here merges.
const art = "#threebody-artwork, #threebody-space-artwork";
const ready =
  "#threebody-artwork[aria-busy=false], #threebody-space-artwork[aria-busy=false]";
async function open(page: Page, title: string) {
  await page.goto("/?research=704");
  const link = page.getByRole("link", { name: title });
  await expect(link).toHaveAttribute("href", /#s=/);
  await link.click();
  await expect(page.locator(ready)).toBeVisible({ timeout: 30000 });
}
const duration = (page: Page) =>
  page.getByRole("textbox", { name: "Duration" });

test("without the parameter the limits are the shipped ones", async ({
  page,
}) => {
  await page.goto("/?research=704");
  const href = await page
    .getByRole("link", { name: "A figure-eight turns into a rosette" })
    .getAttribute("href");
  await page.goto("/" + href!.slice(href!.indexOf("#")));
  await expect(page.locator("body")).toContainText(
    "threeBody.duration must be from 0 to 100",
  );
});

test("a long history opens, seeks to any moment and saves its cubics", async ({
  page,
}) => {
  await open(page, "A figure-eight turns into a rosette");
  await expect(page.getByText("reached the end at t = 500")).toBeVisible();
  const seek = page.getByRole("slider", { name: "Animation progress" });
  const heads = () =>
    page
      .locator(`${art} >> [data-role=body]`)
      .evaluateAll((c) => c.map((x) => x.getAttribute("cx")));
  await seek.fill("0.5");
  const half = await heads();
  await seek.fill("0.501");
  expect(await heads()).not.toEqual(half);
  await seek.fill("0.5");
  expect(await heads()).toEqual(half);
  const saved = page.waitForEvent("download");
  await page.getByRole("button", { name: /Export image/ }).click();
  await page.getByRole("menuitem", { name: /SVG/ }).click();
  const svg = await readFile((await (await saved).path())!, "utf8");
  expect(svg.match(/data-role="trail"/g)).toHaveLength(3);
  expect(svg.match(/C/g)!.length).toBeGreaterThan(2000);
});

test("a long run shows its progress, stops, and never holds up an edit", async ({
  page,
}) => {
  await open(page, "The twisted eight, three times as long");
  await page
    .getByRole("combobox", { name: "Configuration" })
    .selectOption("spatial-pythagorean");
  await expect(page.locator(ready)).toBeVisible();
  await expect(duration(page)).not.toHaveValue("300");
  const before = await duration(page).inputValue();
  await duration(page).fill("10000");
  const progress = page.getByText(/Following the bodies/);
  await expect(progress).toBeVisible();
  await expect(progress).toContainText(/t = [1-9]/, { timeout: 20000 });
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(progress).toBeHidden();
  await expect(duration(page)).toHaveValue(before);
  await expect(page.locator(ready)).toBeVisible();
  // An edit in the middle of a long run is answered at once.
  await duration(page).fill("10000");
  await expect(progress).toContainText(/t = [1-9]/, { timeout: 20000 });
  const began = Date.now();
  await duration(page).fill("30");
  await expect(page.getByText("reached the end at t = 30")).toBeVisible();
  expect(Date.now() - began).toBeLessThan(5000);
});

test("a long comparison parts where the integration does", async ({ page }) => {
  await open(page, "A figure-eight turns into a rosette");
  await page.getByRole("checkbox", { name: "Compare with a twin" }).check();
  await expect(page.locator(".threebody-comparison")).toContainText(
    /t = 0 to [1-5][0-9][0-9]/,
    { timeout: 20000 },
  );
  await expect(page.locator(`${art} >> [data-role=twin-body]`)).toHaveCount(3);
});
