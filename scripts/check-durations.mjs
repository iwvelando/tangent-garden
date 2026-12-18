// Checks a standalone maintenance pull request that only refreshes the
// shard durations (#878, docs/contributing.md, Schedule maintenance). Such a
// pull request skips the local build, thumbnails, browser and Go suites and
// `make pre-pr`; this check stands in for them. It qualifies only when its
// whole committed change against the base is ordinary modifications to one
// or both durations files, and each file still holds what the refresh
// commands write. Final-head CI still runs everything, its margin checks
// included. `make check-durations [BASE=origin/main]`; rerun it after any
// revision.
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const durationFiles = [
  "tests/test-durations.json",
  "scripts/go-race-durations.json",
];

const isObject = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const sorted = (keys) => keys.every((k, i) => i === 0 || keys[i - 1] < k);

// What `git diff --name-status` and `--summary` show of the change: each
// path a plain modification (M) of a durations file, and no mode change.
export function qualifies({ nameStatus, summary }) {
  const problems = [];
  const lines = nameStatus.split("\n").filter(Boolean);
  if (!lines.length) problems.push("no change against the base");
  for (const line of lines) {
    const [status, ...paths] = line.split("\t");
    if (status !== "M")
      problems.push(
        `${paths.join(" -> ")}: not an ordinary modification (${status})`,
      );
    else if (!durationFiles.includes(paths[0]))
      problems.push(`${paths[0]}: not a durations file`);
  }
  for (const line of summary.split("\n"))
    if (/mode change/.test(line)) problems.push(line.trim());
  return problems;
}

// What the refresh commands write, formatted as they write it.
function parse(text, problems) {
  try {
    const value = JSON.parse(text);
    if (text !== JSON.stringify(value, null, 2) + "\n")
      problems.push("not formatted as the refresh command writes it");
    return value;
  } catch (error) {
    problems.push(`not JSON: ${error.message}`);
    return undefined;
  }
}

// tests/test-durations.json: each spec file's whole seconds, at least 1
// (scripts/test-durations.mjs), in name order.
export function checkChromium(text) {
  const problems = [];
  const value = parse(text, problems);
  if (value === undefined) return problems;
  if (!isObject(value)) return [...problems, "not an object of spec files"];
  for (const [file, seconds] of Object.entries(value)) {
    if (!/^[\w.-]+\.spec\.ts$/.test(file))
      problems.push(`${file}: not a spec file`);
    if (!Number.isInteger(seconds))
      problems.push(`${file}: ${JSON.stringify(seconds)} is not whole seconds`);
    else if (seconds < 1)
      problems.push(`${file}: ${seconds} is not at least 1`);
  }
  if (!sorted(Object.keys(value))) problems.push("files not in name order");
  return problems;
}

// scripts/go-race-durations.json: serial and parallel race seconds and
// native seconds by package and test (scripts/go-race-durations.mjs),
// finite and nonnegative (0 is valid: tests that skip their work under
// race), a test in only one of serial and parallel, in name order.
export function checkGo(text) {
  const problems = [];
  const value = parse(text, problems);
  if (value === undefined) return problems;
  if (!isObject(value)) return [...problems, "not an object"];
  for (const key of Object.keys(value))
    if (!["serial", "parallel", "native"].includes(key))
      problems.push(`unexpected key ${key}`);
  for (const group of ["serial", "parallel"])
    if (!isObject(value[group])) problems.push(`no ${group} map`);
  // The native map may be absent, but never anything other than a map.
  if (Object.hasOwn(value, "native") && !isObject(value.native))
    problems.push("the native map is not a map");
  for (const group of ["serial", "parallel", "native"]) {
    const packages = value[group];
    if (packages === undefined || !isObject(packages)) continue;
    if (!sorted(Object.keys(packages)))
      problems.push(`${group}: packages not in name order`);
    for (const [pkg, tests] of Object.entries(packages)) {
      if (!isObject(tests)) {
        problems.push(`${group} ${pkg}: not an object of tests`);
        continue;
      }
      if (!sorted(Object.keys(tests)))
        problems.push(`${group} ${pkg}: tests not in name order`);
      for (const [name, seconds] of Object.entries(tests))
        if (typeof seconds !== "number" || !Number.isFinite(seconds))
          problems.push(`${group} ${pkg} ${name}: not finite seconds`);
        else if (seconds < 0)
          problems.push(`${group} ${pkg} ${name}: not nonnegative`);
    }
  }
  if (isObject(value.serial) && isObject(value.parallel))
    for (const [pkg, tests] of Object.entries(value.serial))
      for (const name of Object.keys(isObject(tests) ? tests : {}))
        if (Object.hasOwn(value.parallel[pkg] ?? {}, name))
          problems.push(`${pkg} ${name}: both serial and parallel`);
  return problems;
}

function main(args) {
  const at = args.indexOf("--base");
  const base = at >= 0 ? args[at + 1] : (process.env.BASE ?? "origin/main");
  const git = (...a) => execFileSync("git", a, { encoding: "utf8" });
  const problems = [];
  if (git("status", "--porcelain", "--untracked-files=no").trim())
    problems.push(
      "uncommitted changes: commit them first; the check reads the branch",
    );
  const from = git("merge-base", base, "HEAD").trim();
  const nameStatus = git("diff", "--name-status", "-M", from, "HEAD");
  problems.push(
    ...qualifies({
      nameStatus,
      summary: git("diff", "--summary", "-M", from, "HEAD"),
    }),
  );
  // The contents of each durations file the change modifies.
  const modified = nameStatus
    .split("\n")
    .filter((line) => line.startsWith("M\t"))
    .map((line) => line.slice(2));
  for (const [file, check] of [
    [durationFiles[0], checkChromium],
    [durationFiles[1], checkGo],
  ])
    if (modified.includes(file))
      problems.push(
        ...check(git("show", `HEAD:${file}`)).map((p) => `${file}: ${p}`),
      );
  if (problems.length) {
    console.log(
      `Not a durations-only maintenance change against ${base}; verify it as an ordinary pull request:`,
    );
    for (const p of problems) console.log(`  ${p}`);
    process.exitCode = 1;
  } else
    console.log(
      `The change against ${base} qualifies as durations-only maintenance: CI on the final head verifies it (docs/contributing.md, Schedule maintenance).`,
    );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main(process.argv.slice(2));
