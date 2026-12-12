// Runs `make pre-pr` (AGENTS.md, Verification): check's stages, then
// thumbnails and the Chromium and WebKit suites, side by side where they
// can be (#752), with each stage's wall time.
//
// - The Go passes (`make test-go`, from one local pool) run beside the
//   quick stages, which run in turn: format-check, vet, test-scripts,
//   typecheck, test-wasm, then the build. test-wasm builds the engine that
//   the build builds again, so the two never overlap.
// - Thumbnails and the browser suites run alone after both, since a busy
//   machine can exhaust their waits (#661).
// - They reuse that build (SKIP_BUILD=1), unless thumbnails changed the
//   gallery under web/examples, which the build bundles: then it builds
//   once more first.
// - A failure stops the stage beside it and every later stage, and the
//   run names the stages it did not run. Uncommitted gallery files fail
//   it last, as before.
//
// The stages are make targets, so each runs as it does alone, with the
// same variables (MAKEFLAGS carries `make pre-pr GO_JOBS=4` to them).
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const stage = (name, ...args) => ({ name, args: args.length ? args : [name] });

// The stages: those run together, as lanes of stages in turn, then those
// run alone. On another platform than macOS, CI's webkit job runs WebKit.
export function prePrStages({ darwin }) {
  return {
    together: [
      [stage("test-go")],
      [
        stage("format-check"),
        stage("vet"),
        stage("test-scripts"),
        stage("typecheck"),
        stage("test-wasm"),
        stage("build"),
      ],
    ],
    after: [
      stage("thumbnails", "thumbnails", "SKIP_BUILD=1"),
      { ...stage("build"), onlyIfChanged: true },
      stage("test-browser", "test-browser", "SKIP_BUILD=1"),
      ...(darwin ? [stage("test-webkit", "test-webkit", "SKIP_BUILD=1")] : []),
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

// Runs the stages with the given dependencies: run(stage, {stream, signal})
// resolves whether the stage passed (stream: its output goes straight to
// the terminal, otherwise once it ends; signal: stops it), digest() is the
// gallery's digest, dirty() its uncommitted files, log(text) prints, now()
// is milliseconds. Resolves { ok, times, failed?, notRun }.
export async function runPrePr({ darwin, run, digest, dirty, log, now }) {
  const { together, after } = prePrStages({ darwin });
  const start = now();
  const times = [];
  const done = new Set();
  const all = [
    ...together.flat().map((s) => s.name),
    ...after.map((s) => s.name),
  ];
  let failed;
  const controller = new AbortController();
  const timed = async (s, options, beside) => {
    const t0 = now();
    const ok = await run(s, options);
    const entry = { name: s.name, seconds: (now() - t0) / 1000 };
    if (beside) entry.beside = true;
    times.push(entry);
    if (ok) done.add(s);
    return ok;
  };
  // The first lane streams; the others print each stage once it ends.
  await Promise.all(
    together.map(async (lane, i) => {
      for (const s of lane) {
        if (failed) return;
        const ok = await timed(
          s,
          { stream: i === 0, signal: controller.signal },
          i === 0 && together.length > 1,
        );
        if (!ok && !failed && !controller.signal.aborted) {
          failed = s.name;
          controller.abort();
        }
        if (!ok) return;
      }
    }),
  );
  // Go's line first, then the quick lane's in their order.
  const order = (t) => all.indexOf(t.name);
  times.sort((a, b) => order(a) - order(b));
  if (!failed) {
    const built = digest();
    for (const s of after) {
      if (s.onlyIfChanged && digest() === built) continue;
      if (!(await timed(s, { stream: true }))) {
        failed = s.name;
        break;
      }
    }
  }
  if (!failed) {
    const files = dirty();
    if (files) {
      log(`Commit the regenerated gallery files:\n${files}`);
      failed = "gallery";
    }
  }
  times.push({ name: "pre-pr", seconds: (now() - start) / 1000 });
  // A build after thumbnails runs only when needed, so it is never listed
  // as missed.
  const notRun = failed
    ? [...together.flat(), ...after.filter((s) => !s.onlyIfChanged)]
        .filter((s) => !done.has(s) && s.name !== failed)
        .map((s) => s.name)
    : [];
  return { ok: !failed, times, ...(failed && { failed }), notRun };
}

function report({ times, failed, notRun }, darwin, log) {
  const width = Math.max(...times.map((t) => t.name.length));
  log("pre-pr stage times (wall clock):");
  for (const t of times)
    log(
      `  ${t.name.padEnd(width)} ${String(Math.round(t.seconds)).padStart(5)} s` +
        (t.beside ? "  (beside the stages below it, through the build)" : ""),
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
    "pre-pr: check, thumbnails and the full Chromium and WebKit browser suites passed",
  );
}

// A make target as a stage: streamed, or its output held until it ends.
function makeRunner(log) {
  const running = new Set();
  for (const signal of ["SIGINT", "SIGTERM"])
    process.on(signal, () => {
      for (const child of running) child.kill(signal);
      process.exit(signal === "SIGINT" ? 130 : 143);
    });
  return (s, { stream, signal }) =>
    new Promise((done) => {
      const child = spawn("make", ["--no-print-directory", ...s.args], {
        stdio: stream ? "inherit" : ["ignore", "pipe", "pipe"],
      });
      running.add(child);
      const out = [];
      if (!stream) {
        child.stdout.on("data", (d) => out.push(d));
        child.stderr.on("data", (d) => out.push(d));
      }
      const stop = () => child.kill("SIGTERM");
      signal?.addEventListener("abort", stop, { once: true });
      child.on("close", (code) => {
        running.delete(child);
        signal?.removeEventListener("abort", stop);
        if (!stream) {
          log(`── ${s.name}`);
          const text = Buffer.concat(out).toString();
          if (text)
            process.stdout.write(text.endsWith("\n") ? text : `${text}\n`);
        }
        done(code === 0 && !signal?.aborted);
      });
    });
}

async function main() {
  const darwin = process.platform === "darwin";
  const log = (text) => console.log(text);
  const examples = resolve("web/examples");
  const result = await runPrePr({
    darwin,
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
  if (!result.ok) process.exitCode = 1;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
