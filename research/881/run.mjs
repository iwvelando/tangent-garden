#!/usr/bin/env node
// Research for #881: run chosen Playwright tests against one seeded fault.
//
//   node research/881/run.mjs --fault <name|none> [--build] [--workers N]
//        [--grep <pattern>] [--out <file>] -- <spec files...>
//
// A fault is research/881/faults/<name>.patch. It is applied to the working
// tree, the production build is rebuilt when --build is given (any fault
// under web/ needs it, since Playwright tests dist/), the specs run with
// Playwright's JSON reporter, and the patch is reversed, whatever happened.
// The result lists every test with its status and duration, so a matrix can
// say which tests detected the fault and what they cost.
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

const args = process.argv.slice(2);
const sep = args.indexOf("--");
const opts = sep < 0 ? args : args.slice(0, sep);
const specs = sep < 0 ? [] : args.slice(sep + 1);
const opt = (name, fallback) => {
  const i = opts.indexOf(name);
  return i < 0 ? fallback : opts[i + 1];
};
const fault = opt("--fault", "none");
const build = opts.includes("--build");
const workers = opt("--workers", "4");
const grep = opt("--grep");
const root = execFileSync("git", ["rev-parse", "--show-toplevel"], {
  encoding: "utf8",
}).trim();
const out = opt(
  "--out",
  join(root, "research/881/results", `${fault}--${Date.now()}.json`),
);
if (!specs.length) throw new Error("name the spec files after --");

const patch = join(root, "research/881/faults", `${fault}.patch`);
const git = (...a) => execFileSync("git", a, { cwd: root, stdio: "inherit" });
if (fault !== "none") {
  if (!existsSync(patch)) throw new Error(`no fault ${patch}`);
  git("apply", "--check", patch);
  git("apply", patch);
}
const started = new Date().toISOString();
let report,
  buildSeconds = null;
try {
  if (build) {
    const t = Date.now();
    execFileSync("npm", ["run", "build"], { cwd: root, stdio: "ignore" });
    buildSeconds = (Date.now() - t) / 1000;
  }
  const json = join(root, "research/881/results", `.raw-${process.pid}.json`);
  mkdirSync(dirname(json), { recursive: true });
  const t = Date.now();
  spawnSync(
    "npx",
    [
      "playwright",
      "test",
      `--workers=${workers}`,
      "--retries=0",
      "--reporter=json",
      ...(grep ? ["--grep", grep] : []),
      ...specs,
    ],
    {
      cwd: root,
      stdio: ["ignore", "ignore", "inherit"],
      env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: json },
    },
  );
  const wall = (Date.now() - t) / 1000;
  const raw = JSON.parse(readFileSync(json, "utf8"));
  rmSync(json);
  const tests = [];
  const walk = (suite, file) => {
    for (const spec of suite.specs ?? [])
      for (const t of spec.tests)
        for (const r of t.results)
          tests.push({
            file: file ?? suite.file,
            title: spec.title,
            status: r.status,
            seconds: r.duration / 1000,
            error: r.error?.message?.split("\n").slice(0, 3).join(" ") ?? null,
          });
    for (const s of suite.suites ?? []) walk(s, file ?? suite.file);
  };
  for (const s of raw.suites) walk(s, s.file);
  report = {
    fault,
    started,
    head: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root })
      .toString()
      .trim(),
    workers: +workers,
    grep: grep ?? null,
    specs,
    buildSeconds,
    wallSeconds: wall,
    tests,
  };
} finally {
  if (fault !== "none") git("apply", "-R", patch);
}
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
const failed = report.tests.filter((t) => t.status !== "passed");
console.log(
  `${fault}: ${report.tests.length} tests, ${failed.length} not passed, ${report.wallSeconds.toFixed(0)} s wall`,
);
for (const t of failed) console.log(`  ${t.status} ${t.file} › ${t.title}`);
