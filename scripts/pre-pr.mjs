// Local verification (#752, #845). Start independent checks together.
// The production build supplies both the WASM tests and the gallery.
// Only the light notebooks may overlap Go; both browser suites run alone.
import { localPool } from "./go-race.mjs";
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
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
      stage("test-browser", "test-browser", "SKIP_BUILD=1"),
      ...(darwin
        ? [
            stage(
              "test-webkit",
              "test-webkit",
              "SKIP_BUILD=1",
              ...(parallel ? ["LOCAL_WEBKIT_JOBS=3"] : []),
            ),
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
  for (const s of after) {
    if (signal.aborted) break;
    if (s.onlyIfChanged && digest() === built) continue;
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
  return { ok: !failed, times, ...(failed && { failed }), notRun };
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

// Make inherits command-line variables through MAKEFLAGS. The gallery
// runs in this process so that it can wait on the two promises above.
function makeRunner(log) {
  return async (s, options) => {
    const { stream, signal } = options;
    if (s.name === "thumbnails") {
      const { buildThumbnails } = await import("./build-thumbnails.mjs");
      signal.throwIfAborted();
      await buildThumbnails(options);
      return true;
    }
    return new Promise((done, reject) => {
      // A make target can itself start workers. Stop the whole POSIX
      // process group on failure, including grandchildren of Make.
      const child = spawn("make", ["--no-print-directory", ...s.args], {
        detached: true,
        stdio: stream ? "inherit" : ["ignore", "pipe", "pipe"],
      });
      child.on("error", reject);
      const out = [];
      if (!stream) {
        child.stdout.on("data", (d) => out.push(d));
        child.stderr.on("data", (d) => out.push(d));
      }
      const stop = () => {
        if (!child.pid) return;
        try {
          process.kill(-child.pid, "SIGTERM");
        } catch (error) {
          if (error.code !== "ESRCH") log(error.message);
        }
      };
      signal.addEventListener("abort", stop, { once: true });
      child.on("close", (code) => {
        signal.removeEventListener("abort", stop);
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
  const result = await runPrePr({
    darwin,
    controller,
    parallel: !process.env.CI && localPool().slots >= 4,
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
