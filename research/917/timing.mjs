// node research/917/timing.mjs — minutes for four product pull requests.
// Observed times come from local records and GitHub (data/times.json).
// `old` replaces only the reviewer's Chromium: the same start and other
// stages, with every Chromium file run here (2,812 s, measured on #916).
import { readFileSync } from "node:fs";
import { join } from "node:path";
const { chromiumHere, prs } = JSON.parse(
  readFileSync(join(import.meta.dirname, "data/times.json"), "utf8"),
);
const min = (a, b) => (Date.parse(b) - Date.parse(a)) / 60000;
const add = (t, s) => new Date(Date.parse(t) + s * 1000).toISOString();
const later = (...t) =>
  t.reduce((a, b) => (Date.parse(a) > Date.parse(b) ? a : b));
const f = (x) => (x === null ? "–" : x.toFixed(1)).padStart(7);
console.log(
  "PR     gate  gate→open  start→ready  push→green  after Chromium | reviewer: old ready−now ready",
);
for (const p of prs) {
  const { implementer: i, reviewer: r } = p;
  const nowEnd = add(r.start, r.seconds);
  // What the reviewer's run took besides Chromium: before CI was asked.
  const other = r.beforeCi ?? r.seconds - chromiumHere;
  const fullHere = add(r.start, other + chromiumHere),
    reused = r.beforeCi ? nowEnd : later(add(r.start, other), p.chromiumEnd);
  const ready = later(nowEnd, p.green);
  const wait = min(p.chromiumEnd, p.green);
  const saved = min(later(reused, p.green), later(fullHere, p.green));
  const g = p.runnerRefused ? p.chromiumEnd : p.green; // had a runner come at once: estimate
  const savedNoWait = min(later(reused, g), later(fullHere, g));
  console.log(
    p.pr.padEnd(6) +
      [
        i.seconds / 60,
        min(add(i.start, i.seconds), p.opened),
        min(i.start, ready),
        min(p.push, p.green),
        wait,
      ]
        .map(f)
        .join("  ") +
      `  | ${f(saved)}  (${savedNoWait.toFixed(1)} had WebKit found a runner)`,
  );
}
