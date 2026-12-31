// The printed flights through the production build and its worker: each saved
// as a reader saves it, with its time and memory, and how soon a run that
// tangles is told what would print.
//
//   npm run build && npx vite preview --port 4193 --strictPort &
//   node scripts/flight-worker.mjs http://127.0.0.1:4193 <dir>
import path from "node:path";
import { chromium } from "@playwright/test";

const [base, dir] = process.argv.slice(2);
const browser = await chromium.launch();
const open = async (name) => {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 860 },
  });
  page.setDefaultTimeout(60_000);
  await page.goto(`${base}/?study=3d`);
  await page.locator(".app:visible .example-trigger").click();
  const search = page.getByRole("searchbox", { name: "Search examples" });
  await search.fill(name);
  await page.locator(`[data-example-title="${name}"]`).click();
  await page
    .locator(".app:visible")
    .getByRole("button", { name: "Make physical…" })
    .click();
  return { page, started: Date.now() };
};
for (const [name, file] of [
  ["Two Wings of Chaos", "six"],
  ["One turn of a vortex", "vortex"],
]) {
  const { page } = await open(name);
  await page.locator(".paths-verdict").waitFor();
  const wait = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Save 3MF/ }).click();
  await (await wait).saveAs(path.join(dir, `${file}-worker.3mf`));
  console.log(
    `${name}: ${await page.locator(".paths-verdict").textContent()} ${await page.locator(".paths-stats").textContent()}`,
  );
  await page.close();
}
const { page, started } = await open("Lorenz's two wings");
await page.locator(".flight-remedies").waitFor();
const told = Date.now() - started;
await page.locator(".paths-verdict").waitFor();
console.log(
  `Lorenz's two wings: told what prints after ${told} ms, built after ${Date.now() - started} ms. ${await page.locator(".paths-stats").textContent()}`,
);
await browser.close();
