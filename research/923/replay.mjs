// Replays four orders of the same work over the merged pull requests whose
// plan, under the policy in force, takes the affected route and selects most
// Chromium spec files. Reads only research/923/data.
//   node research/923/replay.mjs [--json FILE]
//
// Every order runs the same checks on the same heads. All times are minutes
// from the exploration approval.
//   current    all local work, then the PR; CI starts at the PR
//   overlap    a draft at the approval; all local work still runs
//   take       a draft; the implementer takes CI's Chromium results, waiting
//              for the shards, then hands off
//   verify     a draft; the handoff waits for a green Verify
//   transfer   a draft; hand off when the work outside Chromium is done,
//              with Chromium named as pending in CI
//   nodraft    the same handoff, with the PR opened then
//   early      a PR at the approval, reviewed at once while all local work
//              still runs beside it. Contention for the one machine, and two
//              roles on one branch, are not priced
//
// After the handoff the review keeps its own observed length: from its start
// to its last push. Then the reviewer's run (#920) and the last head's CI
// both have to end. Review length is observed, not predicted; it includes
// whatever that reviewer did then, before #920.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const data = (f) =>
  JSON.parse(readFileSync(join(import.meta.dirname, "data", f), "utf8"));
const plans = new Map(data("plans.json").commits.map((c) => [c.pr, c]));
const gates = data("local-gates.json");
const evidence = new Map(data("evidence.json").map((e) => [e.head, e]));
const median = (v) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length % 2
    ? s[(s.length - 1) / 2]
    : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
export const quantile = (v, q) =>
  [...v].sort((a, b) => a - b)[
    Math.min(v.length - 1, Math.floor(q * v.length))
  ];
const handoffWork = 1.3; // approval to PR, less the gate: median of five full gates
const poll = 0.5;

// Local minutes outside Chromium and in it, for a PR's first implementer gate
// that has offsets, or the median product gate.
const product = gates.filter(
  (g) =>
    plans.get(g.pr)?.productFiles &&
    g.chromiumStart &&
    g.role === "implementer",
);
const usual = {
  outside: median(product.map((g) => g.chromiumStart + (g.webkit ?? 111))) / 60,
  chromium: median(product.map((g) => g.chromium)) / 60,
};
const localOf = (pr) => {
  const g = product.find((x) => x.pr === pr);
  return g
    ? {
        outside: (g.chromiumStart + (g.webkit ?? 111)) / 60,
        chromium: g.chromium / 60,
        measured: true,
      }
    : { ...usual, measured: false };
};

const usualCi = { chromium: 21, verify: 22 };
export function replay(row, { artworkFirst = false } = {}) {
  const local = localOf(row.pr);
  const first = row.heads[0];
  const last = row.heads.at(-1);
  const seen = evidence.get(first.sha)?.attempts?.[0];
  const chromium = seen ? seen.chromiumEnd / 60 : usualCi.chromium;
  const verify = seen ? seen.verifyEnd / 60 : usualCi.verify;
  const green =
    first.conclusion === "success" ? first.ended - first.pushed : null;
  // Where regeneration might change the candidate, a draft waits for it.
  const pushed = artworkFirst ? local.outside - 111 / 60 : 0;
  const { outside, chromium: browser } = local;
  const handoff = {
    current: outside + browser,
    overlap: outside + browser,
    take: Math.max(outside, pushed + chromium + poll),
    verify: Math.max(outside, pushed + (green ?? verify)),
    transfer: outside,
    nodraft: outside,
    early: outside + browser,
  };
  const ciStart = {
    current: handoff.current + handoffWork,
    overlap: pushed,
    take: pushed,
    verify: pushed,
    transfer: pushed,
    nodraft: outside + handoffWork,
    early: 0,
  };
  const review = row.reviewStarted ?? 0.5;
  const corrected = row.heads.length > 1;
  const merge = {};
  for (const k of Object.keys(handoff)) {
    const open = (k === "early" ? 0 : handoff[k]) + handoffWork;
    if (corrected)
      merge[k] =
        open + last.pushed + Math.max(last.ended - last.pushed, outside);
    else
      merge[k] = Math.max(
        ciStart[k] + (first.ended - first.pushed),
        open + review + Math.max(outside, row.assessed ?? 15),
      );
  }
  if (!corrected) merge.early = Math.max(merge.early, handoff.early);
  // The replay keeps a review's length whatever CI does, so a head start is
  // worth 0 on a corrected PR by construction. It is worth more where the
  // review waited for the first run: at most the part of that run already
  // over when the review began, and nothing where a push came sooner.
  const waited = corrected && row.heads[1].pushed >= chromium;
  const bound = Object.fromEntries(
    Object.keys(handoff).map((k) => {
      const lead = (k === "early" ? 0 : handoff[k]) + handoffWork - ciStart[k];
      return [k, waited ? Math.min(lead, verify) : 0];
    }),
  );
  // When a test failure in the first run shows, from the approval.
  const red = (seen?.failed ?? []).filter(
    (x) =>
      x.conclusion === "failure" && /^(chromium|go|webkit|check)/.test(x.job),
  );
  const shown = red.length
    ? Object.fromEntries(
        Object.keys(handoff).map((k) => [
          k,
          ciStart[k] + Math.min(...red.map((x) => x.at)) / 60,
        ]),
      )
    : null;
  // What #920 already saves after the last push, in every order alike.
  const lastCi = last.ended - last.pushed;
  const reuse = Math.max(lastCi, outside + browser) - Math.max(lastCi, outside);
  return {
    pr: row.pr,
    local,
    corrected,
    firstPush: corrected ? row.heads[1].pushed : null,
    firstCi: { chromium, verify, conclusion: first.conclusion },
    handoff,
    merge,
    reuse,
    bound,
    shown,
    lastCi,
  };
}

// #916's own tree predates a test its race record edit now selects, so a
// replay of that commit falls back to the full route. #927 planned the same
// change on the current inventory: affected, 250 Chromium files.
const broadly = (p) =>
  p && p.chromium > 125 && (p.route === "affected" || p.pr === 916);
const rows = data("timelines.json").filter((r) => {
  const p = plans.get(r.pr);
  return broadly(p) && p.productFiles && r.reviewStarted !== null;
});
const orders = [
  "current",
  "overlap",
  "take",
  "verify",
  "transfer",
  "nodraft",
  "early",
];
const f = (n) => n.toFixed(1);
const table = (label, list) => {
  console.log(`\n${label} (${list.length})`);
  console.log(
    "order      handoff: median  p90   saved | merge: median saved (min..max)",
  );
  for (const k of orders) {
    const h = list.map((r) => r.handoff[k]);
    const dm = list.map((r) => r.merge.current - r.merge[k]);
    const dh = list.map((r) => r.handoff.current - r.handoff[k]);
    console.log(
      `${k.padEnd(10)} ${f(median(h)).padStart(14)} ${f(quantile(h, 0.9)).padStart(5)} ${f(median(dh)).padStart(6)} | ${f(median(dm)).padStart(17)} (${f(Math.min(...dm))}..${f(Math.max(...dm))})`,
    );
  }
};
const out = rows.map((r) => replay(r));
const late = rows.map((r) => replay(r, { artworkFirst: true }));
console.log(
  `Usual product gate: ${f(usual.outside)} min outside Chromium, ${f(usual.chromium)} in it (${product.length} measured).`,
);
table(
  "Corrected in review",
  out.filter((r) => r.corrected),
);
table(
  "Unchanged in review",
  out.filter((r) => !r.corrected),
);
table("All, draft pushed only after regeneration", late);
const fixed = out.filter((r) => r.corrected);
console.log(
  `\nFirst review push: median ${f(median(fixed.map((r) => r.firstPush)))} min after the PR; before the first run's Chromium ended in ${fixed.filter((r) => r.firstPush < r.firstCi.chromium).length} of ${fixed.length}.`,
);
console.log(
  `Already saved by #920 after the last push, in every order: median ${f(median(fixed.map((r) => r.reuse)))} min.`,
);
console.log(
  `Draft head start over no draft, at merge: ${
    out
      .filter((r) => r.merge.nodraft - r.merge.transfer > 0.05)
      .map((r) => `#${r.pr} ${f(r.merge.nodraft - r.merge.transfer)}`)
      .join(", ") || "none"
  }.`,
);

const could = fixed.filter((r) => r.firstPush >= r.firstCi.chromium);
console.log(
  `\nMost a head start could add on a corrected PR, where the first push came after the first run's Chromium (${could.length} of ${fixed.length}):`,
);
for (const k of orders)
  console.log(
    `  ${k.padEnd(9)} up to ${f(median(could.map((r) => r.bound[k])))} median, ${f(Math.max(...could.map((r) => r.bound[k])))} most`,
  );
console.log(
  "\nA test failure in the handoff's run, minutes from the approval:",
);
for (const r of out.filter((x) => x.shown))
  console.log(
    `  #${r.pr}: ${["current", "nodraft", "transfer"].map((k) => `${k} ${f(r.shown[k])}`).join(", ")}`,
  );
const local = prodFailures();
for (const g of local)
  console.log(
    `  #${g.pr}, caught here: current ${f(g.at)}, no draft at most ${f(g.outside + handoffWork + usualCi.chromium)}, a draft at most ${f(usualCi.chromium)}`,
  );
const pushes = data("pushes.json");
const only = (p) => p.pushes.length && p.pushes.every((x) => !x.application);
console.log(
  `\nReview pushes: no application file in any for ${pushes
    .filter(only)
    .map((p) => `#${p.pr}`)
    .join(
      ", ",
    )}; none in the last for ${pushes.filter((p) => p.pushes.length && !p.pushes.at(-1).application).length} of ${pushes.length}. Refused outright by the shipped rule: ${pushes.filter((p) => p.refused.length).length}.`,
);
const sooner = fixed.filter((r) => r.lastCi < r.local.outside).length;
console.log(
  `The last head's CI outlasts the reviewer's local work in ${fixed.length - sooner} of ${fixed.length}.`,
);

function prodFailures() {
  return gates
    .filter((g) => g.role === "implementer" && /failed/.test(g.outcome))
    .map((g) => {
      const { outside } = localOf(g.pr);
      const start = g.chromiumStart || outside * 60 - 111;
      return { pr: g.pr, outside, at: (start + g.chromium) / 60 };
    });
}

// How the last 60 merges divide.
const all = [...plans.values()];
const broad = all.filter(broadly);
const small = all.filter((c) => c.route === "affected" && c.chromium <= 125);
console.log(
  `\nLast ${all.length} merges: ${broad.length} affected and broad (#916 included), ${small.length} affected and smaller (${small.map((c) => `#${c.pr} ${c.chromium}`).join(", ")}), ${all.length - broad.length - small.length} full, Markdown or durations.`,
);

// Local gates that reached Chromium, and what failed there.
const own = gates.filter((g) => g.role === "implementer");
const prod = own.filter((g) => plans.get(g.pr)?.productFiles);
const failed = prod.filter((g) => /failed/.test(g.outcome));
const records = data("local-records.json").filter(
  (r) =>
    r.role === "implementer" &&
    r.ok &&
    r.stages.some((s) => s.name === "test-browser"),
);
const extra = records.filter(
  (r) =>
    !own.some(
      (g) =>
        Math.abs(
          Date.parse(g.ended) - Date.parse(r.startedAt) - r.totalSeconds * 1000,
        ) <
        20 * 60000,
    ),
);
const extraProduct = extra.filter((r) =>
  rows.some((t) => t.heads.some((h) => h.sha === r.head)),
);
console.log(
  `Implementer gates that reached Chromium, on product changes: ${prod.length} in the logs and ${extraProduct.length} more in records; on ${new Set(prod.map((g) => g.pr)).size} pull requests; ${failed.length} failed there: ${failed.map((g) => `#${g.pr} ${g.failed[0]}`).join(", ")}.`,
);
console.log(
  `On other changes: ${own.length - prod.length + extra.length - extraProduct.length}, none failed there.`,
);

// WebKit on its runner, in first attempts that wanted it.
const wk = [...evidence.values()].flatMap((e) =>
  e.attempts?.[0]?.webkitEnd ? [e.attempts[0]] : [],
);
const lost = wk.filter((a) =>
  a.failed.some((x) => x.job === "webkit" && !x.acquired),
);
console.log(
  `WebKit in ${wk.length} first attempts: no runner in ${lost.length}; last to end in ${wk.filter((a) => a.webkitEnd > a.chromiumEnd).length}.`,
);
const work = [...evidence.values()]
  .filter((e) => e.attempts && e.conclusion === "success")
  .map((e) => e.attempts[0].runnerSeconds / 60);
console.log(`Runner time of a run: median ${Math.round(median(work))} min.`);

// A failure in Chromium, found after the handoff instead of before it. The
// review's own later pushes absorb the fix unless none came after the red.
console.log(
  "\nThe three failures, minutes: extra before the handoff now | extra after a transfer (fix time apart)",
);
const firsts = {};
for (const r of out)
  firsts[r.firstCi.conclusion] = (firsts[r.firstCi.conclusion] ?? 0) + 1;
console.log(
  `First run of each handoff now: ${Object.entries(firsts)
    .map(([k, n]) => `${n} ${k}`)
    .join(", ")}.`,
);
const now = { 844: 57.6, 856: 6.4, 862: 7.8 }; // from the failed gate's end to the PR
for (const [pr, cost] of Object.entries(now)) {
  const r = out.find((x) => x.pr === Number(pr));
  const row = rows.find((x) => x.pr === Number(pr));
  const cycle = (from) => from + r.firstCi.chromium;
  // Each push before the red restarts the shard that shows it.
  let red = cycle(0);
  for (const h of row.heads.slice(1)) if (h.pushed < red) red = cycle(h.pushed);
  const absorbed = row.heads.some((h) => h.pushed >= red);
  const after = absorbed ? 0 : red + usualCi.verify - row.heads.at(-1).ended;
  console.log(
    `#${pr}: ${f(cost)} | red ${f(red)} min after the PR; pushes at ${row.heads
      .slice(1)
      .map((h) => f(h.pushed))
      .join(
        ", ",
      )}; ${absorbed ? "folded into a later push" : `${f(after)} more to merge`}`,
  );
}

const i = process.argv.indexOf("--json");
if (i > 0)
  writeFileSync(
    process.argv[i + 1],
    JSON.stringify({ usual, rows: out, late }, null, 1) + "\n",
  );
