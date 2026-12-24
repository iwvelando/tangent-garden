// Scores an exhaustive run against the plan of the correction alone.
//   node research/925/score.mjs <earlier report> <faulty report> <delta plan>
import { readFileSync } from "node:fs";
const json = (f) => JSON.parse(readFileSync(f, "utf8"));
const [clean, faulty, plan] = process.argv.slice(2).map(json);
const cases = (r) => {
  const out = new Map();
  const walk = (s, file, path) => {
    for (const sp of s.specs ?? [])
      for (const t of sp.tests)
        out.set(`${file} › ${[...path, sp.title].join(" › ")}`, {
          file,
          status: t.status,
          error: String(t.results.at(-1)?.error?.message ?? "")
            .replace(/\u001b\[\d+m/g, "")
            .split("\n")
            .slice(0, 1)
            .join(" ")
            .slice(0, 160),
        });
    for (const c of s.suites ?? []) walk(c, file, [...path, c.title]);
  };
  for (const s of r.suites) walk(s, s.file, []);
  return out;
};
const [a, b] = [cases(clean), cases(faulty)];
const selected = new Set(plan.selected.map((s) => s.unit));
const tally = (m) =>
  [...m.values()].reduce(
    (n, x) => ((n[x.status] = (n[x.status] ?? 0) + 1), n),
    {},
  );
const failed = [...b]
  .filter(([, x]) => x.status === "unexpected")
  .map(([name, x]) => ({
    name,
    file: x.file,
    selected: selected.has(`chromium:tests/${x.file}`),
    earlier: a.get(name)?.status ?? "absent",
    error: x.error,
  }));
const by = {};
for (const f of failed) {
  const k = (by[f.file] ??= { selected: f.selected, failed: 0 });
  k.failed++;
}
console.log(
  JSON.stringify(
    {
      earlier: {
        files: new Set([...a.values()].map((x) => x.file)).size,
        ...tally(a),
      },
      faulty: {
        files: new Set([...b.values()].map((x) => x.file)).size,
        ...tally(b),
      },
      earlierFailures: [...a]
        .filter(([, x]) => x.status === "unexpected")
        .map(([n, x]) => ({ name: n, error: x.error })),
      files: by,
      failed,
    },
    null,
    1,
  ),
);
