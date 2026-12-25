// node research/877/bound.mjs : a bound on narrowing that does not lean on today's policy reading an older tree.
// Of the product merges, how many touch nothing outside the print code and one workshop? Any other touches code every page can load.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { execFileSync } from "node:child_process";
const merges = JSON.parse(
  gunzipSync(
    readFileSync(new URL("./data/merge-plans.json.gz", import.meta.url)),
  ),
);
const inert = (p) =>
  /^(docs|tests|scripts|\.agents|\.github)\//.test(p) ||
  /\.md$/.test(p) ||
  /_test\.go$/.test(p) ||
  /^web\/examples\/.*\.(webp|svg)$|thumbnails\.json$/.test(p);
const print =
  /^physical\/|^web\/(relief|lace|paths|surfaces|sections|recursive-solid|oloid|zoetrope|print-settings)/;
const list = merges.filter(
  (m) =>
    !m.full &&
    m.classes.includes("product") &&
    Date.parse(m.at) >= Date.parse(process.argv[2] ?? "2026-11-25"),
);
const outside = new Map();
let only = [];
for (const m of list) {
  const paths = execFileSync("git", ["diff", "--name-only", m.base, m.head], {
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .filter((p) => !inert(p));
  const out = paths.filter((p) => !print.test(p));
  if (!out.length) only.push([m, paths]);
  for (const p of new Set(
    out.map((p) =>
      p.startsWith("web/")
        ? p.split("/").length > 2
          ? p.split("/").slice(0, 2).join("/")
          : p
        : p.split("/")[0],
    ),
  ))
    outside.set(p, (outside.get(p) ?? 0) + 1);
}
console.log(
  `${list.length} product merges; only print code and workshops: ${only.length}`,
);
for (const [m, p] of only)
  console.log(
    `  #${m.pr} ${m.units.filter((u) => u.startsWith("chromium:")).length} of ${m.inventory.chromium} | ${p.slice(0, 6).join(", ")}`,
  );
console.log(
  "most often touched outside them:",
  [...outside]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 14)
    .map(([k, v]) => `${k} ${v}`)
    .join(", "),
);
