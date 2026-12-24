// The figures RESULTS.md quotes, from the data alone.
//   node research/925/tables.mjs
import { readFileSync } from "node:fs";
import { join } from "node:path";
const data = (f) =>
  JSON.parse(readFileSync(join(import.meta.dirname, "data", f), "utf8"));

const time = (r) => `${r.ready} / ${r.merge ?? "none"}`;
const less = (a, b) =>
  a.merge === null ? "no merge either way" : +(a.merge - b.merge).toFixed(1);
for (const r of data("timing.json").rows) {
  const {
    today,
    "today, --wait 90": waited,
    "kept, rest here": kept,
  } = r.routes;
  const claim = r.routes["kept, rest from CI or here"];
  console.log(
    `local ${r.localMinutes} | late ${r.ciLateBy} | ${time(today)} | ${time(waited)} | ${time(claim)} | saves ${less(today, claim)}, against --wait ${less(waited, claim)} | none from CI ${time(kept)}`,
  );
}

// Pushes whose earlier results the rule could have kept: something left out
// by the planner, and nothing changed that decides or builds the tests.
const key = (r) => `${r.pr} ${r.from.slice(0, 12)} ${r.to.slice(0, 12)}`;
const pushes = new Map(
  data("corrections.json")
    .rows.filter((r) => r.latest || r.step)
    .map((r) => [key(r), r]),
);
const rows = data("oracle.json").map((o) => ({
  ...o,
  ...{ push: pushes.get(key(o)) },
}));
const eligible = rows.filter(
  (o) =>
    o.kept && !o.push.machinery.length && !o.push.delta.full && o.push.sameBase,
);
const app = (o) => o.push.delta.artwork;
const show = (name, list) => {
  const whole = list.filter((o) => o.shardsPassed === 12);
  const sum = whole.reduce((n, o) => n + o.kept, 0);
  console.log(
    `${name}: ${list.length} pushes, ${whole.length} fully passed, ${sum} kept file results; incomplete: ${
      list
        .filter((o) => o.shardsPassed < 12)
        .map((o) => `#${o.pr} (${o.shardsPassed})`)
        .join(", ") || "none"
    }; ${[...new Set(list.map((o) => `#${o.pr}`))].join(" ")}`,
  );
};
console.log(
  `${rows.length} pushes recorded, ${rows.filter((o) => o.kept).length} with something the planner leaves out`,
);
show("eligible", eligible);
show("eligible, reaching the app", eligible.filter(app));
const runs = data("runs.json").filter((p) => p.pr >= 927 && p.heads.length > 1);
console.log(
  "minutes before the last push since #927:",
  runs.map((p) => `#${p.pr} ${p.heads.at(-2).minutesToNextPush}`).join(", "),
);
