// node research/877/analyze.mjs [window|failures|size|time|all] [--since 2026-11-25]
// Every table in RESULTS.md that comes from kept data. Reads data/ only.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
const here = new URL("./data/", import.meta.url);
const read = (f) => JSON.parse(gunzipSync(readFileSync(new URL(f, here))));
const attempts = read("attempts.json.gz"),
  failures = read("failures.json.gz"),
  pulls = read("pulls.json.gz");
const failedPlans = new Map(
  read("failed-plans.json.gz").map((p) => [p.run, p]),
);
const merges = read("merge-plans.json.gz"),
  byCommit = new Map(merges.map((m) => [m.head, m]));
const durations = JSON.parse(
  readFileSync(new URL("../../tests/test-durations.json", import.meta.url)),
);
const part = process.argv[2] ?? "all",
  want = (p) => part === "all" || part === p;
const since = process.argv.includes("--since")
  ? process.argv[process.argv.indexOf("--since") + 1]
  : "2026-11-25";
// The window: from the push of #896, whose planner made the first plan, to #942's final run.
const windowStart = "2026-12-18T04:49:00Z",
  cutoff = 51733529199;
const T = (s) => Date.parse(s) / 6e4;
const pick = (a, f) => {
  a = a.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  return a.length ? a[Math.min(a.length - 1, Math.floor(a.length * f))] : NaN;
};
const med = (a) => pick(a, 0.5),
  n1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : "-");
const tally = (rows, key) => {
  const g = new Map();
  for (const r of rows) {
    const k = key(r);
    g.set(k, [...(g.get(k) ?? []), r]);
  }
  return [...g].sort((a, b) => b[1].length - a[1].length);
};
const quiet = new Set(["docs", "tests", "tooling", "durations"]);
// What a plan is of: one that can reach the app is "product".
const kind = (p) => {
  if (p.full) return "full";
  const c = p.classes ?? [],
    only = (...k) => c.every((x) => k.includes(x));
  if (only("docs", "durations") && c.includes("durations")) return "durations";
  return only("docs")
    ? "docs"
    : only("docs", "tests", "durations")
      ? "tests"
      : only(...quiet)
        ? "tooling"
        : "product";
};
const count = (p, k) => p.units.filter((u) => u.startsWith(k + ":")).length;
const share = (p, k = "chromium") =>
  p.full ? 1 : p.inventory[k] ? count(p, k) / p.inventory[k] : 0;
const finished = (a) =>
  a.jobs.filter(
    (j) =>
      j.c === "success" &&
      j.end &&
      !["verify", "observe", "deploy"].includes(j.name),
  );

if (want("window")) {
  const obs = read("observations.json.gz").records,
    rec = new Map(obs.map((o) => [`${o.run.id}/${o.run.attempt}`, o]));
  const inside = attempts.filter((a) => a.at >= windowStart && a.id <= cutoff);
  console.log(
    `\n## Window: ${new Set(inside.map((a) => a.id)).size} runs, ${inside.length} attempts on GitHub`,
  );
  const state = (a) => {
    const o = rec.get(`${a.id}/${a.a}`);
    return !o
      ? "not in the record"
      : o.status !== "observed"
        ? o.status
        : o.live
          ? `live, ${o.verdict}`
          : "observed, not live";
  };
  for (const [k, v] of tally(inside, state)) console.log(k, v.length);
  const live = obs.filter((o) => o.live && o.run.id <= cutoff);
  console.log(
    "\nplanner, policy, class: attempts, pull requests, selected failed, omitted failed, flaky",
  );
  for (const [k, v] of tally(
    live,
    (o) =>
      `${o.plan.planner.version}, ${o.plan.policy.version}, ${o.plan.class}`,
  ).sort()) {
    const s = (f) => v.reduce((x, o) => x + f(o), 0);
    console.log(
      k,
      "|",
      v.length,
      new Set(v.map((o) => o.run.pr)).size,
      s((o) => o.counts.selected.failed),
      s((o) => o.counts.omitted.failed),
      s((o) => o.flakyCount),
    );
  }
  // 50378659152: GitHub refused that attempt's checkouts, and its jobs were canceled.
  const wk = attempts
    .filter(
      (a) =>
        a.at >= windowStart &&
        a.id <= cutoff &&
        a.conclusion !== "cancelled" &&
        a.id !== 50378659152,
    )
    .flatMap((a) =>
      a.jobs
        .filter((j) => j.name === "webkit" && j.c !== "skipped")
        .map((j) => ({
          a: a.a,
          id: a.id,
          refused: !j.ran && j.c === "cancelled",
        })),
    );
  console.log(
    `\nWebKit wanted by ${wk.filter((x) => x.a === 1).length} first attempts, no runner for ${wk.filter((x) => x.a === 1 && x.refused).length}`,
  );
}

if (want("failures")) {
  const rows = [];
  for (const j of failures) {
    const p = failedPlans.get(j.run);
    const units = j.tests.map((t) => ({
      unit: `${t.project === "webkit" ? "webkit" : "chromium"}:tests/${t.file.replace(/^tests\//, "")}`,
      test: t.title,
    }));
    for (const g of j.go ?? []) units.push({ unit: g.unit, test: g.test }); // its package, found in the tested tree
    if (!units.length) rows.push({ j, p, unnamed: true });
    for (const u of units) {
      const env = u.unit.split(":")[0],
        part = share(p, env);
      rows.push({
        j,
        p,
        env,
        ...u,
        selected: !!p.full || p.units.includes(u.unit),
        room: p.full
          ? "full plan"
          : part >= 1
            ? "every file of its kind"
            : part >= 0.95
              ? "omits under 5%"
              : "omits 5% or more",
      });
    }
  }
  const named = rows.filter((r) => !r.unnamed);
  console.log(
    `\n## Failures: ${failures.length} failed jobs in ${new Set(failures.map((f) => f.run)).size} runs; ${rows.length - named.length} jobs name no test`,
  );
  for (const [k, v] of tally(
    rows.filter((r) => r.unnamed),
    (r) => r.j.upstream || r.j.step.slice(0, 48),
  ))
    console.log("  no test:", v.length, k);
  console.log(
    `${named.length} named failures, ${new Set(named.map((r) => r.unit + r.test)).size} distinct tests`,
  );
  for (const [k, v] of tally(
    named,
    (r) =>
      `${kind(r.p) === "full" ? "full" : quiet.has(kind(r.p)) ? "docs, tests, tooling" : "product"} | ${r.room}`,
  ))
    console.log(
      k.padEnd(46),
      "selected",
      v.filter((r) => r.selected).length,
      "omitted",
      v.filter((r) => !r.selected).length,
      "runs",
      new Set(v.map((r) => r.j.run)).size,
    );
  console.log(
    "\nroom to miss, by environment (failures, selected, runs, distinct tests):",
  );
  for (const [k, v] of tally(
    named.filter((r) => r.room === "omits 5% or more"),
    (r) =>
      `${quiet.has(kind(r.p)) ? "docs, tests, tooling" : "product"} | ${r.env}`,
  ))
    console.log(
      k.padEnd(34),
      v.length,
      v.filter((r) => r.selected).length,
      new Set(v.map((r) => r.j.run)).size,
      new Set(v.map((r) => r.unit + r.test)).size,
    );
  for (const r of named.filter(
    (r) => r.room === "omits 5% or more" && r.selected,
  ))
    console.log(
      `  selected ${r.j.run}/${r.j.a} ${kind(r.p)} ${r.unit} › ${r.test.slice(0, 60)}`,
    );
  console.log(
    "runs with no plan:",
    [...new Set(rows.filter((r) => !r.p).map((r) => r.j.run))].join(", "),
  );
  const again = (r) =>
    attempts.some(
      (a) =>
        a.id === r.j.run &&
        a.a > r.j.a &&
        a.jobs.some((x) => x.name === r.j.job && x.c === "success"),
    );
  console.log("\nomitted:");
  for (const r of named.filter((r) => !r.selected))
    console.log(
      `  ${r.j.run}/${r.j.a} ${r.unit} › ${r.test.slice(0, 70)} | ${again(r) ? "passed on a rerun of the same tree" : "did not pass on a rerun of that run"}`,
    );
}

if (want("size")) {
  for (const [name, list] of [
    ["all merges", merges],
    [`since ${since}`, merges.filter((m) => T(m.at) >= T(since))],
    ["since the planner", merges.filter((m) => T(m.at) >= T(windowStart))],
  ]) {
    console.log(`\n## Plans of ${list.length} merges, ${name}`);
    for (const [k, v] of tally(list, kind))
      console.log(
        k.padEnd(8),
        v.length,
        "| omit under 5% of Chromium:",
        v.filter((m) => share(m) >= 0.95).length,
        "| omit half or more:",
        v.filter((m) => share(m) < 0.5).length,
      );
  }
}

if (want("time")) {
  const seconds = (f) => durations[f] ?? 40,
    all = Object.keys(durations).reduce((s, f) => s + seconds(f), 0);
  const recent = attempts.filter(
    (a) =>
      a.a === 1 &&
      a.at >= windowStart &&
      a.id <= cutoff &&
      a.conclusion !== "cancelled",
  );
  console.log(
    `\n## When each kind of job ends, minutes from the push (${recent.length} first attempts)`,
  );
  for (const [name, rx] of [
    ["check", /^check/],
    ["go", /^go/],
    ["chromium", /^chromium/],
    ["webkit, when it got a runner", /^webkit/],
  ]) {
    const ends = recent.map((a) => {
      const j = finished(a).filter((j) => rx.test(j.name));
      return j.length ? Math.max(...j.map((j) => T(j.end))) - T(a.at) : NaN;
    });
    console.log(
      name.padEnd(30),
      "n",
      ends.filter(Number.isFinite).length,
      "median",
      n1(med(ends)),
      "p90",
      n1(pick(ends, 0.9)),
    );
  }
  const paired = recent
    .map((a) => {
      const j = finished(a),
        e = (rx) =>
          Math.max(0, ...j.filter((x) => rx.test(x.name)).map((x) => T(x.end)));
      return j.filter((x) => /^chromium/.test(x.name)).length === 12
        ? {
            all: Math.max(0, e(/./) - e(/^(?!chromium)/)),
            wk: j.some((x) => x.name === "webkit"),
          }
        : null;
    })
    .filter(Boolean);
  console.log(
    `\nif no Chromium ran at all, the test jobs of ${paired.length} first attempts would end sooner by: median ${n1(med(paired.map((x) => x.all)))}, most ${n1(Math.max(...paired.map((x) => x.all)))}; where WebKit ran (${paired.filter((x) => x.wk).length}): median ${n1(med(paired.filter((x) => x.wk).map((x) => x.all)))}`,
  );
  const rows = [];
  for (const pr of pulls.filter((p) => T(p.merged) >= T(since))) {
    const p = byCommit.get(pr.commit),
      own = attempts
        .filter(
          (a) =>
            a.sha === pr.head &&
            a.last &&
            a.conclusion === "success" &&
            a.at <= pr.merged,
        )
        .at(-1);
    if (!p || !own) continue;
    const jobs = finished(own),
      t0 = T(own.at);
    const end = (rx) =>
      Math.max(
        0,
        ...jobs.filter((j) => rx.test(j.name)).map((j) => T(j.end) - t0),
      );
    const E = {
      chromium: end(/^chromium/),
      go: end(/^go/),
      webkit: end(/^webkit/),
      check: end(/^(check|changes)/),
    };
    const shards = jobs.filter((j) => /^chromium/.test(j.name) && j.t0);
    const files = p.units
      .filter((u) => u.startsWith("chromium:"))
      .map((u) => u.slice("chromium:tests/".length));
    const scale =
        shards.reduce((s, j) => s + T(j.t1) - T(j.t0), 0) / (all / 60),
      chosen = files.reduce((s, f) => s + seconds(f), 0);
    // Selected files, repacked on twelve shards that start as this run's did; never less than the longest file.
    const chromium =
      share(p) >= 0.95
        ? E.chromium
        : !files.length
          ? 0
          : Math.min(
              E.chromium,
              Math.min(...shards.map((j) => T(j.t0) - t0)) +
                Math.max(
                  (Math.max(...files.map(seconds)) / 60) * 1.1,
                  ((chosen / 60) * scale) / 12,
                ),
            );
    const go = p.full || count(p, "go") ? E.go : 0,
      webkit = p.full || count(p, "webkit") ? E.webkit : 0;
    const now = Math.max(...Object.values(E)),
      green = Math.max(
        ...own.jobs
          .filter((j) => j.end && j.name !== "observe")
          .map((j) => T(j.end)),
      );
    const runner = (rx) =>
      jobs
        .filter((j) => rx.test(j.name))
        .reduce((s, j) => s + T(j.end) - T(j.start), 0);
    rows.push({
      pr: pr.pr,
      kind: kind(p),
      now,
      only: now - Math.max(chromium, E.go, E.webkit, E.check),
      plan: now - Math.max(chromium, go, webkit, E.check),
      held: T(pr.merged) - green <= 5,
      runner:
        (share(p) >= 0.95 ? 0 : runner(/^chromium/) * (1 - chosen / all)) +
        (go ? 0 : runner(/^go/)),
    });
  }
  console.log(
    `\n## Modeled saving on ${rows.length} pull requests merged since ${since}, minutes, from their own final runs`,
  );
  console.log(
    "kind, n | run now (median) | Chromium alone by plan: median, sum | every job by plan: median, sum | merged within 5 min of green: n, sum | runner minutes",
  );
  for (const [k, v] of tally(rows, (r) => r.kind)) {
    const s = (f) => v.reduce((x, r) => x + f(r), 0).toFixed(0);
    console.log(
      k,
      v.length,
      "|",
      n1(med(v.map((r) => r.now))),
      "|",
      n1(med(v.map((r) => r.only))),
      s((r) => r.only),
      "|",
      n1(med(v.map((r) => r.plan))),
      s((r) => r.plan),
      "|",
      v.filter((r) => r.held).length,
      s((r) => (r.held ? r.plan : 0)),
      "|",
      s((r) => r.runner),
    );
  }
}
