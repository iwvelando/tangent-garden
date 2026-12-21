// Research harness for #889: regenerate the whole gallery through the
// production generator (scripts/build-thumbnails.mjs, as `make pre-pr` and
// `make verify-change` run it, in parallel mode), but into OUT instead of
// web/examples, and record when each card finished.
//
//   npm run build
//   node research/889/generate.mjs OUT [--serial]
//
// OUT receives 2d/, 3d/, 4d/, thumbnails.json and timings.json. The build in
// dist/ must already match the tree being measured.
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildThumbnails } from "../../scripts/build-thumbnails.mjs";

const [outArg, ...flags] = process.argv.slice(2);
if (!outArg) throw new Error("usage: generate.mjs OUT [--serial]");
const root = resolve(outArg);
mkdirSync(root, { recursive: true });
const parallel = !flags.includes("--serial");
const start = performance.now();
const cards = [];
const log = console.log;
console.log = (...args) => {
  const text = args.join(" ");
  const m = /^(2d|3d|4d) (\S+)$/.exec(text);
  if (m)
    cards.push({
      notebook: m[1],
      slug: m[2],
      at: (performance.now() - start) / 1000,
    });
  log(...args);
};
await buildThumbnails({
  root,
  parallel,
  goDone: Promise.resolve(),
  checksDone: Promise.resolve(),
});
const total = (performance.now() - start) / 1000;
writeFileSync(
  resolve(root, "timings.json"),
  JSON.stringify({ parallel, total, cards }, null, 1) + "\n",
);
log(`total ${total.toFixed(1)} s, ${cards.length} cards`);
