import { createRequire } from "node:module";
import { spawn } from "node:child_process";
const [dir, port] = process.argv.slice(2);
const { chromium } = createRequire(dir + "/package.json")("@playwright/test");
const server = spawn(
  "npm",
  ["run", "preview", "--", "--port", port, "--strictPort"],
  { cwd: dir, stdio: "ignore", detached: true },
);
const url = `http://127.0.0.1:${port}/`;
for (let i = 0; i < 50; i++) {
  try {
    await fetch(url);
    break;
  } catch {
    await new Promise((r) => setTimeout(r, 200));
  }
}
const b = await chromium.launch();
for (const path of ["", "?study=3d"]) {
  const p = await b.newPage({ viewport: { width: 1440, height: 1000 } });
  const got = [];
  p.on("response", (r) => got.push(r.url()));
  await p.goto(url + path);
  await p.waitForTimeout(4000);
  const pairs = await p.evaluate(() => {
    const f = [...document.querySelectorAll(".pair > .field")];
    return {
      n: f.length,
      selfs: [...new Set(f.map((x) => getComputedStyle(x).alignSelf))],
      display: [
        ...new Set(
          f.map(
            (x) =>
              getComputedStyle(x).display + " " + getComputedStyle(x).gridRow,
          ),
        ),
      ],
      sheets: [...document.querySelectorAll("link[rel=stylesheet]")].map((l) =>
        l.href.split("/").pop(),
      ),
    };
  });
  console.log(
    path || "/",
    JSON.stringify(pairs),
    "lace assets",
    got
      .filter((u) => /Preview|lace/i.test(u))
      .map((u) => u.split("/").pop())
      .join(" "),
  );
}
await b.close();
process.kill(-server.pid);
