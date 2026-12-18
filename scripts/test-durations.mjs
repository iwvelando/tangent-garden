// Writes tests/test-durations.json, each spec file's test seconds, from
// Playwright JSON reports: the chromium-test-timings artifacts of CI runs.
// Each argument is one run, either a directory holding its shards' reports
// or a single report. Within a run a file's tests are summed; across runs
// each file takes the mean of the runs that recorded it, since one runner
// can run the same files half again as long as another. A spec file still
// on disk that no run recorded, as when a run missed its shard, keeps its
// previous seconds (#878). CI packs its Chromium shards by these durations
// (tests/shards.ts); `make schedule-report` says when a refresh is
// warranted, and `make test-durations RUN="<run id>..."` makes it
// (docs/contributing.md, Schedule maintenance).
import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// A run's reports: the argument itself, or every .json file beneath it.
function reports(path) {
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path, { recursive: true })
    .filter((name) => name.endsWith(".json"))
    .map((name) => join(path, name));
}

// A helper can declare tests for several spec files; the top-level suite
// names the file that actually runs them and belongs in the shard plan.
function walk(suite, seconds, file = suite.file) {
  for (const spec of suite.specs ?? [])
    for (const test of spec.tests)
      for (const result of test.results)
        seconds[file] = (seconds[file] ?? 0) + result.duration / 1000;
  for (const child of suite.suites ?? []) walk(child, seconds, file);
}

// Each file's seconds in one run's reports, summed over its tests, their
// retries included, and over the shards that ran them.
export function runSeconds(parsedReports) {
  const seconds = {};
  for (const report of parsedReports)
    for (const suite of report.suites ?? []) walk(suite, seconds);
  return seconds;
}

// The durations to record: each file still on disk takes its mean over
// the runs that recorded it, at least 1 s, or else its previous seconds.
// A file no longer on disk gets nothing, even when an older run recorded
// it (`left`), so a stale weight cannot linger in the schedule.
export function meanDurations(runs, previous = {}, onDisk = () => true) {
  const total = {};
  const recorded = {};
  for (const seconds of runs)
    for (const [file, s] of Object.entries(seconds)) {
      total[file] = (total[file] ?? 0) + s;
      recorded[file] = (recorded[file] ?? 0) + 1;
    }
  const out = {};
  const left = [];
  for (const f of Object.keys(total))
    if (onDisk(f)) out[f] = Math.max(1, Math.round(total[f] / recorded[f]));
    else left.push(f);
  const kept = Object.keys(previous).filter((f) => !(f in out) && onDisk(f));
  for (const f of kept) out[f] = previous[f];
  const sorted = Object.fromEntries(
    Object.keys(out)
      .sort()
      .map((f) => [f, out[f]]),
  );
  return { durations: sorted, kept: kept.sort(), left: left.sort() };
}

function main(runs) {
  if (runs.length === 0) {
    console.error(
      "usage: node scripts/test-durations.mjs <run dir | report.json>...",
    );
    process.exit(2);
  }
  const path = "tests/test-durations.json";
  const previous = existsSync(path)
    ? JSON.parse(readFileSync(path, "utf8"))
    : {};
  const seconds = runs.map((run) =>
    runSeconds(
      reports(run).map((report) => JSON.parse(readFileSync(report, "utf8"))),
    ),
  );
  const { durations, kept, left } = meanDurations(seconds, previous, (file) =>
    existsSync(join("tests", file)),
  );
  writeFileSync(path, JSON.stringify(durations, null, 2) + "\n");
  const measured = Object.keys(durations).length - kept.length;
  const sum = seconds.length
    ? Object.values(durations).reduce((a, b) => a + b, 0)
    : 0;
  console.log(
    `${measured} files from ${runs.length} ${runs.length === 1 ? "run" : "runs"}, ${Math.round(sum)} s`,
  );
  if (left.length)
    console.log(
      `left out ${left.join(", ")}: no longer in tests/, though a run recorded ${left.length === 1 ? "it" : "them"}`,
    );
  if (kept.length)
    console.log(
      `kept ${kept.join(", ")} at the previous seconds: no run recorded ${kept.length === 1 ? "it" : "them"}`,
    );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main(process.argv.slice(2));
