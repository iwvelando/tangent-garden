// Keeps what the shipped rule reads about a past run in one small file, so
// the replays outlive the run's artifacts (30 days). Results, settings and
// identities stay; output, timings inside a test, and machine names do not.
//   node research/923/capture.mjs <run id>...
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { join } from "node:path";
import { packing } from "../../scripts/verify-reuse.mjs";

const path = (id) => join(import.meta.dirname, "data", `run-${id}.json.gz`);
const pick = (o, keys) =>
  Object.fromEntries(keys.filter((k) => k in o).map((k) => [k, o[k]]));
const suite = (s) => ({
  ...pick(s, ["title", "file"]),
  specs: (s.specs ?? []).map((x) => ({
    ...pick(x, ["id", "title", "file", "line", "column"]),
    tests: x.tests.map((t) => ({
      ...pick(t, ["projectName", "expectedStatus", "status"]),
      results: t.results.map((r) => pick(r, ["status", "retry"])),
    })),
  })),
  suites: (s.suites ?? []).map(suite),
});
const config = (c) => ({
  ...pick(c, ["version", "shard"]),
  argv: ["node", "playwright", ...(c.argv?.slice(2) ?? [])],
  webServer:
    c.webServer && pick(c.webServer, ["command", "reuseExistingServer"]),
  projects: c.projects.map((p) =>
    pick(p, ["name", "retries", "repeatEach", "timeout"]),
  ),
  metadata: {
    gitCommit: { hash: c.metadata?.gitCommit?.hash },
    ci: pick(c.metadata?.ci ?? {}, ["commitHash", "prHref", "buildHref"]),
  },
});
const report = (r) => ({
  config: config(r.config),
  errors: (r.errors ?? []).map(() => ({})),
  suites: r.suites.map(suite),
});

export function load(id) {
  const k = JSON.parse(gunzipSync(readFileSync(path(id))));
  const reports = new Map(k.reports.map(([a, json]) => [a, { json }]));
  const first = k.reports[0][1];
  const state = {
    ...k.state,
    byAttempt: new Map(k.byAttempt),
    commits: new Map(k.commits),
    reports,
    packed: packing(k.names, k.durations),
    listing: {
      config: first.config,
      suites: k.reports.flatMap(([, j]) => j.suites),
    },
  };
  return {
    info: k.info,
    state,
    durations: k.durations,
    wanted: state
      .packed(1)
      .flat()
      .map((f) => `chromium:tests/${f}`),
  };
}

if (process.argv[1]?.endsWith("capture.mjs")) {
  const { stateOf, names } = await import("./state.mjs");
  for (const id of process.argv.slice(2)) {
    const s = await stateOf(id);
    if (s.error) throw new Error(`${id}: ${s.error}`);
    const { candidate, live, run } = s.state;
    const job = (j) =>
      pick(j, [
        "name",
        "status",
        "conclusion",
        "labels",
        "created_at",
        "started_at",
        "completed_at",
        "run_attempt",
        "sourceAttempt",
      ]);
    const kept = {
      info: pick(s.info, [
        "id",
        "run_number",
        "head_sha",
        "conclusion",
        "run_attempt",
      ]),
      state: {
        candidate: {
          ...pick(candidate, [
            "repository",
            "head",
            "tree",
            "dirty",
            "base",
            "untrusted",
          ]),
        },
        live,
        run,
      },
      byAttempt: [...s.state.byAttempt].map(([a, jobs]) => [a, jobs.map(job)]),
      artifacts: null,
      commits: [...s.state.commits],
      reports: [...s.state.reports]
        .filter(([, r]) => r.json)
        .map(([a, r]) => [a, report(r.json)]),
      durations: s.durations,
      names: names(s.state.commits.values().next().value.parents[1]),
    };
    kept.state.artifacts = s.state.artifacts.map((a) =>
      pick(a, ["id", "name", "expired", "created_at", "digest"]),
    );
    writeFileSync(path(id), gzipSync(JSON.stringify(kept), { level: 9 }));
  }
}
