// Local verification (#752, #845). Start independent checks together.
// The production build supplies both the WASM tests and the gallery.
// Only the light notebooks may overlap Go; both browser suites run alone.
import { localPool } from "./go-race.mjs";
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const stage = (name, ...args) => ({ name, args: args.length ? args : [name] });

export function prePrStages({ darwin, parallel = true }) {
  return {
    go: stage("test-go"),
    checks: ["format-check", "vet", "test-scripts", "typecheck"].map((name) =>
      stage(name),
    ),
    build: stage("build"),
    wasm: stage("test-wasm", "test-wasm", "SKIP_WASM=1"),
    thumbnails: stage("thumbnails"),
    after: [
      { ...stage("build", "build", "SKIP_WASM=1"), onlyIfChanged: true },
      {
        ...stage("test-browser", "test-browser", "SKIP_BUILD=1"),
        preview: true,
      },
      ...(darwin
        ? [
            {
              ...stage(
                "test-webkit",
                "test-webkit",
                "SKIP_BUILD=1",
                ...(parallel ? ["LOCAL_WEBKIT_JOBS=3"] : []),
              ),
              preview: true,
            },
          ]
        : []),
    ],
  };
}

// A digest of a directory's files, their paths and contents.
export function digestTree(dir) {
  const hash = createHash("sha256");
  const walk = (at) => {
    for (const entry of readdirSync(at, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    )) {
      const path = join(at, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) {
        hash.update(`${relative(dir, path)}\0`);
        hash.update(readFileSync(path));
        hash.update("\0");
      }
    }
  };
  walk(dir);
  return hash.digest("hex");
}

// The runner receives the Go and check promises for the gallery. They
// always settle, including after a failure, when the signal stops its work.
export async function runPrePr({
  darwin,
  parallel = true,
  run,
  digest,
  dirty,
  log,
  now,
  controller = new AbortController(),
}) {
  const { go, checks, build, wasm, thumbnails, after } = prePrStages({
    darwin,
    parallel,
  });
  const all = [go, ...checks, build, wasm, thumbnails, ...after];
  const start = now();
  const times = [];
  const done = new Set();
  const { signal } = controller;
  let failed;
  const timed = async (s, options = {}) => {
    if (signal.aborted) return;
    const t0 = now();
    let ok = false;
    try {
      ok = await run(s, { stream: false, signal, ...options });
    } catch (error) {
      if (!signal.aborted) log(error.stack ?? String(error));
    }
    times.push({
      name: s.name,
      seconds: (now() - t0) / 1000,
      offset: (t0 - start) / 1000,
      ok: ok && !signal.aborted,
    });
    if (ok && !signal.aborted) done.add(s);
    else if (!signal.aborted) {
      failed = s.name;
      controller.abort();
    }
  };

  const built = digest();
  const goDone = timed(go, { stream: true });
  const others = async () => {
    for (const check of checks) await timed(check);
  };
  const quick = parallel ? Promise.all(checks.map((s) => timed(s))) : others();
  if (!parallel) await quick;
  await timed(build);
  const checksDone = Promise.all([goDone, quick, timed(wasm)]);
  if (!parallel) await checksDone;
  await Promise.all([
    checksDone,
    timed(thumbnails, { stream: true, goDone, checksDone, parallel }),
  ]);
  times.sort((a, b) => a.offset - b.offset);
  // Whether the browsers needed a new build after the gallery changed, or
  // reused the first; null when the run never got that far.
  let rebuilt = null;
  for (const s of after) {
    if (signal.aborted) break;
    if (s.onlyIfChanged) {
      rebuilt = digest() !== built;
      if (!rebuilt) continue;
    }
    await timed(s, { stream: true });
  }
  if (signal.aborted && !failed) failed = "interrupted";
  if (!failed) {
    const files = dirty();
    if (files) {
      log(`Commit the regenerated gallery files:\n${files}`);
      failed = "gallery";
    }
  }
  times.push({ name: "pre-pr", seconds: (now() - start) / 1000 });

  const notRun = failed
    ? all
        .filter((s) => !s.onlyIfChanged && !done.has(s) && s.name !== failed)
        .map((s) => s.name)
    : [];
  return { ok: !failed, times, ...(failed && { failed }), notRun, rebuilt };
}

// What `make verification-report` reads of a run (#878): each stage's
// start offset, wall time and outcome, the commit and the tree tested at
// the start and end (thumbnails can change it), and whether the browsers
// reused the first build. Stages overlap, so their seconds never add up
// to the total. Nothing here names the machine.
export function prePrRecord(result, context) {
  const { head, startTree, endTree, startedAt, darwin, parallel } = context;
  return {
    schema: "tangent-garden/pre-pr-record",
    version: 1,
    head,
    startTree,
    endTree,
    startedAt,
    webkit: darwin,
    parallel,
    ok: result.ok,
    failed: result.failed ?? null,
    notRun: result.notRun,
    build:
      result.rebuilt === null ? null : result.rebuilt ? "rebuilt" : "reused",
    totalSeconds:
      result.times.find((t) => t.name === "pre-pr")?.seconds ?? null,
    stages: result.times
      .filter((t) => t.name !== "pre-pr")
      .map(({ name, offset, seconds, ok }) => ({ name, offset, seconds, ok })),
  };
}

// The tree a working directory holds, its untracked files included and
// ignored ones left out: the tree a commit of exactly this state would
// have, which is how the report finds the CI runs of what ran here. A
// copy of the index keeps the real one untouched. Its path is asked for
// absolute, since `git` may run in another directory than this process.
// Git trusts an entry's recorded size and time unless the entry is no
// older than the index file ("racily clean"), so the copy takes the
// index's time, floored to the second: never newer than the index, so Git
// compares contents for at least the entries it would there. A copy with
// its own, later time missed an edit of the same size made in the same
// moment as the last commit (#880).
export function workingTree(git = gitCommand) {
  const index = git([
    "rev-parse",
    "--path-format=absolute",
    "--git-path",
    "index",
  ]).trim();
  const dir = mkdtempSync(join(tmpdir(), "pre-pr-index-"));
  const copy = join(dir, "index");
  try {
    if (existsSync(index)) {
      copyFileSync(index, copy);
      const second = Math.floor(statSync(index).mtimeMs / 1000);
      utimesSync(copy, second, second);
    }
    const env = { ...process.env, GIT_INDEX_FILE: copy };
    git(["add", "--all"], env);
    return git(["write-tree"], env).trim();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function gitCommand(args, env = process.env) {
  return execFileSync("git", args, { encoding: "utf8", env });
}

// Records go to .verification/pre-pr (ignored by Git), or PRE_PR_RECORD.
function writeRecord(record, log) {
  const path =
    process.env.PRE_PR_RECORD ??
    join(
      ".verification",
      "pre-pr",
      `${record.startedAt.replace(/[:.]/g, "-")}-${record.head.slice(0, 8)}.json`,
    );
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(record, null, 2) + "\n");
  log(`pre-pr: stage record in ${path}`);
}

export function report({ times, failed, notRun }, darwin, log) {
  const width = Math.max(...times.map((t) => t.name.length));
  log("pre-pr stage times (wall clock):");
  for (const t of times)
    log(
      `  ${t.name.padEnd(width)} ${String(Math.round(t.seconds)).padStart(5)} s` +
        (t.offset === undefined ? "" : `  (start +${Math.round(t.offset)} s)`),
    );
  if (failed) {
    log(
      `pre-pr: ${failed} failed` +
        (notRun.length ? `; not run: ${notRun.join(", ")}` : ""),
    );
    return;
  }
  if (!darwin)
    log(
      `pre-pr: WebKit not run on ${process.platform}; CI's webkit job runs it on macOS`,
    );
  log(
    darwin
      ? "pre-pr: check, thumbnails and the full Chromium and WebKit browser suites passed"
      : "pre-pr: check, thumbnails and the full Chromium browser suite passed",
  );
}

// Stops a stage's process group as a terminal's Ctrl-C would: SIGINT
// first, which Playwright handles by stopping the preview server it runs
// in a process group of its own. SIGTERM to the stage's group alone left
// that server on port 4173 for the next run to test (#880). SIGTERM then
// follows for anything still in the group, after `graceMs` or as soon as
// the stage exits: call the function returned when it does.
export function stopGroup(
  pid,
  {
    kill = (p, signal) => process.kill(p, signal),
    later = setTimeout,
    clear = clearTimeout,
    graceMs = 10_000,
    log = () => {},
  } = {},
) {
  const send = (signal) => {
    try {
      kill(-pid, signal);
    } catch (error) {
      if (error.code !== "ESRCH") log(error.message);
    }
  };
  send("SIGINT");
  const timer = later(() => send("SIGTERM"), graceMs);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    clear(timer);
    send("SIGTERM");
  };
}

// Variables that choose what a run selects, skips or tests against. A
// full or planned run sets its stages' own, in their arguments and `env`;
// one left in the environment, or in MAKEFLAGS from an outer `make VAR=…`,
// would silently narrow or skip what it runs (#880): TEST_FILES filtering
// a full Chromium run, SKIP_BUILD testing a stale build, BASE_URL another
// site. Only `keptVariables`, which change how fast and not what, carry
// over from the outer command.
export const selectionVariables = [
  "TEST_FILES",
  "TEST_SHARD",
  "GO_PACKAGES",
  "SCRIPT_TESTS",
  "SKIP_BUILD",
  "SKIP_WASM",
  "SKIP_RACE",
  "SKIP_NATIVE",
  "RACE_SHARD",
  "NATIVE_SHARD",
  "COVER_SHARD",
  "REPORTER",
  "LOCAL_WEBKIT_JOBS",
  "WEBKIT",
  "BASE_URL",
  "PREVIEW_PORT",
  "PLAYWRIGHT_JSON_OUTPUT_NAME",
  "RACE_TIMINGS",
  // An exemption record (#888): scripts/go-race.mjs takes one only as an
  // argument, and a stage never inherits one.
  "RACE_EXEMPT",
  // make check-durations' comparison, which a stage names when it needs one.
  "BASE",
];
export const keptVariables = ["GO_JOBS"];

// The environment and Make arguments a stage runs with. MAKEFLAGS is
// dropped: it carries an outer make's command-line variables, and flags
// such as -n or -k, to every make below it. Make also exports each of
// those variables to its recipes' environment, so each one MAKEFLAGS names
// is dropped from the environment too: `make verify-change ARGS="--role
// reviewer"` otherwise handed its ARGS to every `$(ARGS)` recipe a stage
// ran, and a script test's `make verification-replay` refused them (#880
// review). Only `keptVariables` carry over. A browser stage (`preview`)
// serves this build on a port of its own (PREVIEW_PORT,
// playwright.config.ts), so it never tests a server already running, on
// 4173 or anywhere else.
export function stageEnvironment(base, s, { previewPort } = {}) {
  const env = { ...base };
  const flags = base.MAKEFLAGS ?? "";
  const kept = [];
  for (const name of keptVariables) {
    const value =
      new RegExp(`(?:^|\\s)${name}=(\\S+)`).exec(flags)?.[1] ?? base[name];
    if (value !== undefined && value !== "") kept.push(`${name}=${value}`);
  }
  for (const k of ["MAKEFLAGS", "MFLAGS", "MAKEOVERRIDES", "MAKELEVEL"])
    delete env[k];
  // Command-line variables, as MAKEFLAGS lists them (a space within a
  // value is escaped).
  const outer = [...flags.matchAll(/(?:^|(?<!\\)\s)([A-Za-z_]\w*)=/g)].map(
    (m) => m[1],
  );
  for (const k of [...selectionVariables, ...keptVariables, ...outer])
    delete env[k];
  for (const [k, v] of Object.entries(s.env ?? {}))
    if (v === null || v === undefined) delete env[k];
    else env[k] = v;
  if (s.preview) env.PREVIEW_PORT = String(previewPort);
  return { env, args: [...s.args, ...kept] };
}

// A port no server holds now, for a stage's own preview.
export function freePort() {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
}

// The gallery runs in this process so that it can wait on the two
// promises above. Every other stage runs Make in its own process group,
// with the environment `stageEnvironment` gives it.
export function makeRunner(log, { cwd, freePort: port = freePort } = {}) {
  return async (s, options) => {
    const { stream, signal } = options;
    if (s.name === "thumbnails") {
      const { buildThumbnails } = await import("./build-thumbnails.mjs");
      signal.throwIfAborted();
      await buildThumbnails(options);
      return true;
    }
    const { env, args } = stageEnvironment(process.env, s, {
      previewPort: s.preview ? await port() : undefined,
    });
    return new Promise((done, reject) => {
      // A make target can itself start workers. Stop the whole POSIX
      // process group on failure, including grandchildren of Make.
      const child = spawn("make", ["--no-print-directory", ...args], {
        detached: true,
        stdio: stream ? "inherit" : ["ignore", "pipe", "pipe"],
        env,
        ...(cwd && { cwd }),
      });
      child.on("error", reject);
      const out = [];
      if (!stream) {
        child.stdout.on("data", (d) => out.push(d));
        child.stderr.on("data", (d) => out.push(d));
      }
      let stopped;
      const stop = () => {
        if (child.pid) stopped = stopGroup(child.pid, { log });
      };
      signal.addEventListener("abort", stop, { once: true });
      child.on("close", (code) => {
        signal.removeEventListener("abort", stop);
        stopped?.();
        if (!stream) {
          log(`── ${s.name}`);
          const text = Buffer.concat(out).toString();
          if (text)
            process.stdout.write(text.endsWith("\n") ? text : `${text}\n`);
        }
        done(code === 0 && !signal.aborted);
      });
    });
  };
}

async function main() {
  const darwin = process.platform === "darwin";
  const log = (text) => console.log(text);
  const examples = resolve("web/examples");
  const controller = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"])
    process.on(signal, () => {
      process.exitCode = signal === "SIGINT" ? 130 : 143;
      controller.abort();
    });
  const parallel = !process.env.CI && localPool().slots >= 4;
  const startedAt = new Date().toISOString();
  const head = gitCommand(["rev-parse", "HEAD"]).trim();
  const startTree = workingTree();
  const result = await runPrePr({
    darwin,
    controller,
    parallel,
    run: makeRunner(log),
    digest: () => digestTree(examples),
    dirty: () =>
      execFileSync("git", ["status", "--porcelain", "web/examples"], {
        encoding: "utf8",
      }),
    log,
    now: () => performance.now(),
  });
  report(result, darwin, log);
  try {
    writeRecord(
      prePrRecord(result, {
        head,
        startTree,
        endTree: workingTree(),
        startedAt,
        darwin,
        parallel,
      }),
      log,
    );
  } catch (error) {
    log(`pre-pr: no stage record: ${error.message}`);
  }
  if (!result.ok) process.exitCode ??= 1;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
