// The flight page through the production build and its worker (#793): time,
// memory, a cancel, the longest histories, screenshots and the files' bytes.
//
//   npm run build && npx vite preview --port 4193 --strictPort &
//   node scripts/flight-worker.mjs http://127.0.0.1:4193 <dir>
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const [base, dir] = process.argv.slice(2);
const browser = await chromium.launch();
const run = async (name, view, act) => {
  const page = await browser.newPage({
    viewport: view,
    colorScheme: act.dark ? "dark" : "light",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${base}/?research=793`);
  const done = () =>
    page.waitForFunction(
      () =>
        /Ready|Canceled/.test(
          document.querySelector("[role=status]")?.textContent ?? "",
        ) || document.querySelector(".flight-refusal"),
      null,
      { timeout: 60000 },
    );
  await done();
  await act.do?.(page, done);
  const text = await page.locator("[role=status]").textContent();
  const refusal = await page.locator(".flight-refusal").allTextContents();
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > innerWidth,
  );
  console.log(
    JSON.stringify({ name, status: text, refusal, overflow: wide, errors }),
  );
  await page.screenshot({ path: path.join(dir, `page-${name}.png`) });
  if (act.save) {
    const wait = page.waitForEvent("download");
    await page.getByRole("button", { name: "Save 3MF" }).click();
    await (await wait).saveAs(path.join(dir, `${name}.worker.3mf`));
  }
  await page.close();
};
const pick = (label, value) => async (page, done) => {
  await page.getByRole("combobox", { name: label }).selectOption(value);
  await page.waitForTimeout(50);
  await done();
};
const slide = (label, value) => async (page, done) => {
  await page.getByRole("slider", { name: label }).fill(String(value));
  await page.waitForTimeout(50);
  await done();
};
const desk = { width: 1280, height: 900 };
const phone = { width: 390, height: 844 };
await Promise.all([
  run("six", desk, { save: true }),
  run("six-dark-phone", phone, { dark: true }),
]);
await Promise.all([
  run("extended", desk, { do: slide("Stop time", 7.25) }),
  run("eleven", desk, { do: pick("Piece", "eleven") }),
  run("vortex", phone, { do: pick("Piece", "vortex"), save: true }),
]);
await browser.close();
