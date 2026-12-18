#!/usr/bin/env node
// Research for #881: split tests/gallery.spec.ts into the gallery proper and
// the two unrelated workflows that share its file, without changing a test.
//
//   node research/881/split-gallery.mjs [dir]
//
// Writes tests/gallery.spec.ts (gallery, thumbnails, journeys and button
// pictures), tests/atlas.spec.ts and tests/finite-engraving.spec.ts under
// dir (default: the repository), each with the original imports. The
// blocks are located by their first test's title, so the split fails loudly
// if the file has moved on rather than cutting it in the wrong place.
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const dir =
  process.argv[2] ??
  execFileSync("git", ["rev-parse", "--show-toplevel"], {
    encoding: "utf8",
  }).trim();
const path = join(dir, "tests/gallery.spec.ts");
const lines = readFileSync(path, "utf8").split("\n");
const at = (start) => {
  const i = lines.findIndex((l) => l.startsWith(start));
  if (i < 0 || lines.findIndex((l, j) => j > i && l.startsWith(start)) >= 0)
    throw new Error(`no single line starting ${start}`);
  return i;
};
const header = lines.slice(0, at('test("thumbnail readiness'));
const marks = {
  atlas1: at('test("atlas opens nine roulette variants'),
  engraving1: at('test("finite engraving sampling, curated'),
  fingerprint: at('test("planar thumbnail fingerprints include'),
  engraving2: at('test("finite engraving edits and cancellation'),
  atlas2: at('test("atlas point light applicability'),
  pictures: at("// Each picture is decorative"),
};
const order = Object.values(marks);
if (order.some((v, i) => i && v <= order[i - 1]))
  throw new Error("the blocks are no longer in the expected order");
const slice = (a, b) => lines.slice(a, b);
const files = {
  "gallery.spec.ts": [
    ...slice(header.length, marks.atlas1),
    ...slice(marks.fingerprint, marks.engraving2),
    ...slice(marks.pictures, lines.length),
  ],
  "atlas.spec.ts": [
    ...slice(marks.atlas1, marks.engraving1),
    ...slice(marks.atlas2, marks.pictures),
  ],
  "finite-engraving.spec.ts": [
    ...slice(marks.engraving1, marks.fingerprint),
    ...slice(marks.engraving2, marks.atlas2),
  ],
};
let total = 0;
for (const [name, body] of Object.entries(files)) {
  writeFileSync(join(dir, "tests", name), [...header, ...body].join("\n"));
  total += body.length;
  console.log(`${name}: ${body.length} lines`);
}
if (total !== lines.length - header.length)
  throw new Error(`lost lines: ${total} of ${lines.length - header.length}`);
