// An optimistic upper bound for #889: which notebooks a path-prefix
// selector would redraw, if every notebook-specific directory affected only
// its own notebook's cards and the fabrication workshops none. It is not a
// safe selector: it ignores shared modules inside those directories (a
// notebook's presets and links are in the shell) and the single WASM
// engine. If even this bound rarely skips the 3D notebook, which sets the
// generator's wall time, no safe selector saves more.
//
//   node research/889/upper-bound.mjs paths.json OUT.json
import { readFileSync, writeFileSync } from "node:fs";

const [input, out] = process.argv.slice(2);
const rows = JSON.parse(readFileSync(input, "utf8"));
const prefixes = [
  [/^(?:web\/spatial|engine3|web\/oloid|oloid|web\/recursive-solid)\//, ["3d"]],
  [/^(?:web\/tesseract|engine4)\//, ["4d"]],
  [/^(?:web\/threebody|engine\/threebody)\//, ["2d", "3d"]],
  [
    /^(?:web\/(?:garden|lace|loom|escape|newton|recursive|shorten|zoetrope|relief)|zoetrope|engine)\/|^web\/presets\.ts$/,
    ["2d"],
  ],
  [/^(?:web\/(?:paths|surfaces|sections|detail)|physical)\//, []],
];
const notebooksOf = (path) => {
  for (const [re, nbs] of prefixes) if (re.test(path)) return nbs;
  return ["2d", "3d", "4d"];
};
const result = [];
for (const r of rows) {
  const product = r.paths.filter(
    (p) =>
      p.kind !== "none" &&
      !/^web\/examples\/(?:2d|3d|4d)\/|^web\/examples\/thumbnails\.json$/.test(
        p.path,
      ),
  );
  const owes = r.paths.some((p) => p.kind !== "none");
  if (!owes) continue;
  const full = r.paths.some((p) => p.kind === "full");
  const predicted = new Set(
    full ? ["2d", "3d", "4d"] : product.flatMap((p) => notebooksOf(p.path)),
  );
  const changed = new Set(
    r.paths
      .map((p) => /^web\/examples\/(2d|3d|4d)\//.exec(p.path)?.[1])
      .filter(Boolean),
  );
  const missed = [...changed].filter((n) => !predicted.has(n));
  result.push({
    commit: r.commit,
    subject: r.subject,
    full,
    predicted: [...predicted].sort(),
    changed: [...changed].sort(),
    missed,
  });
}
const count = (f) => result.filter(f).length;
const summary = {
  owing: result.length,
  full: count((x) => x.full),
  skips3d: count((x) => !x.predicted.includes("3d")),
  skipsAny: count((x) => x.predicted.length < 3),
  predictedNone: count((x) => !x.predicted.length),
  withMiss: count((x) => x.missed.length),
  changedAny: count((x) => x.changed.length),
};
writeFileSync(out, JSON.stringify({ summary, result }, null, 1) + "\n");
console.log(summary);
for (const x of result.filter((x) => x.predicted.length < 3 || x.missed.length))
  console.log(
    x.commit.slice(0, 8),
    `pred=${x.predicted.join(",") || "-"} changed=${x.changed.join(",") || "-"} missed=${x.missed.join(",") || "-"}`,
    x.subject.slice(0, 70),
  );
