// A notebook-level incremental candidate for #889, for comparison only.
// It redraws the named notebooks through the production generator's own
// drawing code and keeps every other notebook's files and manifest entries
// from BASE, staged and swapped as the generator does
// (scripts/thumbnail-gallery.mjs). It does not check the kept files.
//
//   npm run build
//   node research/889/incremental.mjs BASE OUT 3d[,4d,...]
//
// BASE is the gallery to start from (such as web/examples); OUT receives
// the result. Nothing under web/examples is written unless OUT names it.
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const [baseArg, outArg, list = ""] = process.argv.slice(2);
if (!baseArg || !outArg)
  throw new Error("usage: incremental.mjs BASE OUT NOTEBOOKS");
const base = resolve(baseArg);
const root = resolve(outArg);
const selected = new Set(list.split(",").filter(Boolean));

// The generator keeps drawNotebook private: load a copy that exports it,
// next to this file so its packages resolve, and remove it afterwards.
const source = readFileSync(
  join(here, "../../scripts/build-thumbnails.mjs"),
  "utf8",
)
  .replaceAll(
    '"./thumbnail-gallery.mjs"',
    '"../../scripts/thumbnail-gallery.mjs"',
  )
  .replaceAll(
    '"./thumbnail-readiness.mjs"',
    '"../../scripts/thumbnail-readiness.mjs"',
  )
  .replace(
    /\nif \(\n  process\.argv\[1\][\s\S]*?await buildThumbnails\(\{ parallel: false \}\);\n/,
    "\n",
  );
const copy = join(here, ".patched-build-thumbnails.mjs");
writeFileSync(copy, source + "\nexport { drawNotebook, openNotebook };\n");
const start = performance.now();
const cards = [];
try {
  const { drawNotebook } = await import(pathToFileURL(copy).href);
  const { generateGallery } =
    await import("../../scripts/thumbnail-gallery.mjs");
  const { chromium } = await import("@playwright/test");
  const { preview } = await import("vite");
  const kept = JSON.parse(readFileSync(join(base, "thumbnails.json"), "utf8"));
  mkdirSync(root, { recursive: true });
  const log = console.log;
  console.log = (...args) => {
    const m = /^(2d|3d|4d) (\S+)$/.exec(args.join(" "));
    if (m)
      cards.push({
        notebook: m[1],
        slug: m[2],
        at: (performance.now() - start) / 1000,
      });
    log(...args);
  };
  const server = await preview({
    preview: { host: "127.0.0.1", port: 0, strictPort: true },
  });
  const browser = selected.size ? await chromium.launch() : null;
  try {
    const port = server.httpServer.address().port;
    await generateGallery({
      root,
      parallel: true,
      goDone: Promise.resolve(),
      checksDone: Promise.resolve(),
      draw: async (name, out, recorded) => {
        if (selected.has(name))
          return drawNotebook(browser, port, name, out, recorded);
        // Kept: the base's files and entries, in the base's order.
        const from = join(base, name);
        if (existsSync(from))
          for (const f of readdirSync(from))
            copyFileSync(join(from, f), join(out, name, f));
        Object.assign(recorded[name], kept[name] ?? {});
      },
    });
  } finally {
    await browser?.close();
    await server.close();
  }
  console.log = log;
} finally {
  rmSync(copy, { force: true });
}
const total = (performance.now() - start) / 1000;
writeFileSync(
  join(root, "timings.json"),
  JSON.stringify({ selected: [...selected], total, cards }, null, 1) + "\n",
);
console.log(
  `total ${total.toFixed(1)} s, ${cards.length} cards redrawn (${[...selected].join(",") || "none"})`,
);
