// Count the gallery's cards by kind in each notebook, from the built site
// (#889): the [data-example] cards and each overlay kind's [data-*-example].
//
//   npm run build && node research/889/count-cards.mjs
import { chromium } from "@playwright/test";
import { preview } from "vite";

const server = await preview({
  preview: { host: "127.0.0.1", port: 0, strictPort: true },
});
const browser = await chromium.launch();
try {
  const port = server.httpServer.address().port;
  const out = {};
  for (const [nb, path] of [
    ["2d", "/"],
    ["3d", "/?study=3d"],
    ["4d", "/?study=4d"],
  ]) {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 1000 },
    });
    await page.goto(`http://127.0.0.1:${port}${path}`);
    await page
      .getByRole("button", { name: "Browse notebook examples" })
      .click();
    out[nb] = await page
      .getByRole("dialog", { name: "Notebook examples" })
      .locator(".example-card")
      .evaluateAll((cards) => {
        const n = {};
        for (const c of cards) {
          const kind =
            Object.keys(c.dataset).find(
              (k) =>
                /Example$/.test(k) &&
                k !== "exampleTitle" &&
                k !== "exampleSlug" &&
                c.dataset[k] !== undefined,
            ) ?? "custom";
          n[kind] = (n[kind] ?? 0) + 1;
        }
        return n;
      });
    await page.close();
  }
  console.log(JSON.stringify(out, null, 1));
} finally {
  await browser.close();
  await server.close();
}
