import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";
import { generateGallery } from "./thumbnail-gallery.mjs";
import {
  digestTree,
  prePrRecord,
  prePrStages,
  report,
  makeRunner,
  runPrePr,
  stageEnvironment,
  workingTree,
  stopGroup,
} from "./pre-pr.mjs";

// A runner that records each stage's start and end, lets the event loop
// turn between them so that stages side by side interleave, and fails the
// stages named. A stopped stage ends at once, unsuccessfully.
function fake({ fail = [], digests = ["a", "a"], dirty = "" } = {}) {
  const events = [];
  let clock = 0;
  const turns = { "test-go": 8, "test-scripts": 6, vet: 1 };
  return {
    events,
    deps: {
      run: async (stage, { signal, goDone, checksDone }) => {
        events.push(`start ${stage.name}`);
        for (let k = 0; k < (turns[stage.name] ?? 2); k++) {
          if (signal?.aborted) {
            events.push(`stopped ${stage.name}`);
            return false;
          }
          clock += 1;
          await new Promise((r) => setImmediate(r));
        }
        if (stage.name === "thumbnails") {
          await goDone;
          events.push("3d");
          await checksDone;
          if (signal?.aborted) return false;
        }
        events.push(`end ${stage.name}`);
        return !fail.includes(stage.name);
      },
      digest: () => digests.shift(),
      dirty: () => dirty,
      log: () => {},
      now: () => clock * 1000,
    },
  };
}

const position = (events, e) => {
  const i = events.indexOf(e);
  assert.ok(i >= 0, `${e} in ${events.join(", ")}`);
  return i;
};

test("only pre-pr reuses the engine, and only local macOS shares WebKit tests", () => {
  const { wasm, after } = prePrStages({ darwin: true });
  const dry = (...args) =>
    execFileSync("make", ["-n", ...args], {
      encoding: "utf8",
      env: { ...process.env, MAKEFLAGS: "" },
    });
  const standalone = dry("test-wasm");
  assert.match(standalone, /npm run wasm/);
  assert.equal(dry(...wasm.args), standalone.replace("npm run wasm\n", ""));
  assert.deepEqual(
    after.map((s) => s.name),
    ["build", "test-browser", "test-webkit"],
  );
  assert.ok(after[0].onlyIfChanged);
  assert.match(dry(...after[0].args), /npm run build:site/);
  const full = dry(...after[2].args);
  assert.match(full, /--project=webkit .*--fully-parallel --workers=3/);
  assert.doesNotMatch(full, /npm run build/);
  assert.doesNotMatch(
    dry(...after[1].args),
    /npm run build|--workers|--fully-parallel/,
  );
  assert.doesNotMatch(dry("test-webkit"), /--workers|--fully-parallel/);
  const conservative = prePrStages({ darwin: true, parallel: false });
  assert.doesNotMatch(
    dry(...conservative.after.at(-1).args),
    /--workers|--fully-parallel/,
  );
  assert.deepEqual(
    prePrStages({ darwin: false }).after.map((s) => s.name),
    ["build", "test-browser"],
  );
});

test("the build and independent checks start together, then WASM and light notebooks overlap Go", async () => {
  const { events, deps } = fake();
  const result = await runPrePr({ darwin: true, ...deps });
  assert.ok(result.ok);
  const initial = [
    "test-go",
    "format-check",
    "vet",
    "test-scripts",
    "typecheck",
    "build",
  ];
  for (const name of initial)
    assert.ok(position(events, "start " + name) < position(events, "end vet"));
  for (const name of ["test-wasm", "thumbnails"]) {
    assert.ok(
      position(events, "end build") < position(events, "start " + name),
    );
    assert.ok(
      position(events, "start " + name) < position(events, "end test-go"),
    );
  }
  assert.ok(position(events, "end test-go") < position(events, "3d"));
  for (const name of [...initial, "test-wasm", "thumbnails"])
    assert.ok(
      position(events, "end " + name) < position(events, "start test-browser"),
    );
  assert.ok(
    position(events, "end test-browser") <
      position(events, "start test-webkit"),
  );
  assert.equal(events.filter((e) => e === "start build").length, 1);
  assert.deepEqual(
    result.times.map((t) => t.name),
    [
      ...initial,
      "test-wasm",
      "thumbnails",
      "test-browser",
      "test-webkit",
      "pre-pr",
    ],
  );
  const seconds = Object.fromEntries(
    result.times.map((t) => [t.name, t.seconds]),
  );
  assert.ok(seconds["test-go"] >= seconds.vet + seconds["format-check"]);
  assert.ok(seconds["pre-pr"] >= seconds["test-go"] + seconds["test-webkit"]);
});

test("on smaller hosts the quick checks take turns and thumbnails wait", async () => {
  const { events, deps } = fake();
  const result = await runPrePr({ darwin: false, parallel: false, ...deps });
  assert.ok(result.ok);
  const lane = [
    "format-check",
    "vet",
    "test-scripts",
    "typecheck",
    "build",
    "test-wasm",
    "thumbnails",
    "test-browser",
  ];
  for (const [i, name] of lane.slice(1).entries())
    assert.ok(
      position(events, "end " + lane[i]) < position(events, "start " + name),
    );
  assert.ok(
    position(events, "end test-go") < position(events, "start thumbnails"),
  );
  assert.ok(!events.includes("start test-webkit"));
});

test("a failed build or a thrown thumbnail error stops siblings and blocks browsers", async () => {
  for (const name of ["build", "thumbnails", "test-wasm"]) {
    const { events, deps } = fake({ fail: [name] });
    const run = deps.run;
    deps.run = async (s, o) => {
      if (name === "thumbnails" && s.name === name)
        throw new Error("card failure");
      return run(s, o);
    };
    const r = await runPrePr({ darwin: true, ...deps });
    assert.equal(r.failed, name);
    assert.ok(r.notRun.includes("test-go"));
    assert.ok(r.notRun.includes("test-browser"));
    assert.ok(events.includes("stopped test-go"));
    assert.ok(!events.includes("start test-browser"));
    if (name === "build") assert.ok(!events.includes("start thumbnails"));
  }
});

test("thumbnails that change the gallery rebuild before the browsers", async () => {
  const { events, deps } = fake({ digests: ["a", "b"] });
  assert.equal((await runPrePr({ darwin: true, ...deps })).ok, true);
  const builds = events
    .map((e, i) => [e, i])
    .filter(([e]) => e === "start build")
    .map(([, i]) => i);
  assert.equal(builds.length, 2);
  assert.ok(position(events, "end thumbnails") < builds[1]);
  assert.ok(builds[1] < position(events, "start test-browser"));
});

test("a failure stops the stage beside it and every later one, and names them", async () => {
  const { events, deps } = fake({ fail: ["vet"] });
  const result = await runPrePr({ darwin: true, ...deps });
  assert.equal(result.ok, false);
  assert.equal(result.failed, "vet");
  assert.ok(events.includes("stopped test-go"), events.join(", "));
  assert.ok(events.includes("stopped test-scripts"));
  assert.ok(!events.includes("start thumbnails"));
  assert.deepEqual(result.notRun, [
    "test-go",
    "format-check",
    "test-scripts",
    "typecheck",
    "build",
    "test-wasm",
    "thumbnails",
    "test-browser",
    "test-webkit",
  ]);

  const late = fake({ fail: ["test-browser"] });
  const after = await runPrePr({ darwin: true, ...late.deps });
  assert.equal(after.failed, "test-browser");
  assert.deepEqual(after.notRun, ["test-webkit"]);
});

test("regenerated gallery files left uncommitted fail the run", async () => {
  const { deps } = fake({ dirty: " M web/examples/thumbnails.json\n" });
  const result = await runPrePr({ darwin: false, ...deps });
  assert.equal(result.ok, false);
  assert.equal(result.failed, "gallery");
});

test("a tree's digest follows its files' paths and contents", () => {
  const dir = mkdtempSync(join(tmpdir(), "tangent-pre-pr-"));
  try {
    mkdirSync(join(dir, "a"));
    writeFileSync(join(dir, "a", "x.png"), "one");
    writeFileSync(join(dir, "t.json"), "{}");
    const first = digestTree(dir);
    assert.equal(digestTree(dir), first);
    writeFileSync(join(dir, "a", "x.png"), "two");
    const second = digestTree(dir);
    assert.notEqual(second, first);
    writeFileSync(join(dir, "a", "y.png"), "");
    assert.notEqual(digestTree(dir), second);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the light notebooks overlap, 3D waits for Go, and the gallery waits for all checks", async () => {
  const go = Promise.withResolvers();
  const checks = Promise.withResolvers();
  const light = Promise.withResolvers();
  const events = [];
  const dir = mkdtempSync(join(tmpdir(), "tangent-gallery-"));
  const root = join(dir, "examples");
  mkdirSync(join(root, "3d"), { recursive: true });
  writeFileSync(join(root, "3d", "old"), "old");
  writeFileSync(join(root, "index.ts"), "keep");
  const before = digestTree(root);
  try {
    const draw = async (name, out, recorded) => {
      events.push(name);
      if (name === "2d") await light.promise;
      writeFileSync(join(out, name, "card"), name);
      recorded[name].card = name;
    };
    const work = generateGallery({
      root,
      draw,
      goDone: go.promise,
      checksDone: checks.promise,
    });
    const turn = () => new Promise((r) => setImmediate(r));
    await turn();
    assert.deepEqual(events, ["2d", "4d"]);
    go.resolve();
    await turn();
    assert.deepEqual(events, ["2d", "4d", "3d"]);
    light.resolve();
    await turn();
    assert.equal(digestTree(root), before);
    checks.resolve();
    await work;
    assert.equal(readFileSync(join(root, "index.ts"), "utf8"), "keep");
    assert.equal(existsSync(join(root, "3d", "old")), false);
    const manifest = JSON.parse(
      readFileSync(join(root, "thumbnails.json"), "utf8"),
    );
    assert.deepEqual(Object.keys(manifest), ["2d", "3d", "4d"]);
    for (const name of Object.keys(manifest)) {
      assert.equal(manifest[name].card, name);
      assert.equal(readFileSync(join(root, name, "card"), "utf8"), name);
    }
    let inFlight = 0;
    await generateGallery({
      root,
      parallel: false,
      draw: async (...args) => {
        assert.equal(++inFlight, 1);
        await turn();
        await draw(...args);
        inFlight--;
      },
    });
    assert.deepEqual(events.slice(3), ["2d", "3d", "4d"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a failed notebook or canceled run leaves the old gallery intact", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tangent-gallery-"));
  const root = join(dir, "examples");
  mkdirSync(root);
  writeFileSync(join(root, "thumbnails.json"), "old");
  const before = digestTree(dir);
  try {
    for (const cancel of [true, false]) {
      const controller = new AbortController();
      const work = generateGallery({
        root,
        signal: controller.signal,
        draw: async (name, out) => {
          writeFileSync(join(out, name, "partial"), "partial");
          if (name === "4d") {
            if (cancel) controller.abort();
            else throw new Error("card failed");
          }
        },
      });
      await assert.rejects(work, cancel ? /abort/i : /card failed/);
      assert.equal(digestTree(dir), before);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a successful report includes only the browser suites run on this platform", async () => {
  for (const darwin of [false, true]) {
    const { deps } = fake();
    const result = await runPrePr({ darwin, ...deps });
    const lines = [];
    report(result, darwin, (s) => lines.push(s));
    assert.match(lines.at(-1), /Chromium.*passed/);
    assert.equal(lines.at(-1).includes("WebKit"), darwin);
    assert.equal(
      lines.some((s) => s.includes("WebKit not run")),
      !darwin,
    );
  }
});

// Each run leaves a record of its stages for `make verification-report`
// (#878): when each started, how long it took and whether it passed, the
// revision and tree it tested, and whether the browsers reused the build.
// The stages overlap, so their seconds never add up to the total.
test("a run's record gives each stage's offset, length and outcome, its tree and the build's reuse", async () => {
  const context = {
    head: "abc123",
    startTree: "t1",
    endTree: "t1",
    startedAt: "2026-12-17T00:00:00.000Z",
    darwin: true,
    parallel: true,
  };
  const reused = await runPrePr({ darwin: true, ...fake().deps });
  assert.equal(reused.rebuilt, false);
  const record = prePrRecord(reused, context);
  assert.equal(record.schema, "tangent-garden/pre-pr-record");
  assert.equal(record.version, 1);
  assert.equal(record.head, "abc123");
  assert.equal(record.build, "reused");
  assert.equal(record.ok, true);
  assert.deepEqual(record.notRun, []);
  assert.deepEqual(
    record.stages.map((s) => s.name),
    reused.times.filter((t) => t.name !== "pre-pr").map((t) => t.name),
  );
  for (const s of record.stages) {
    assert.equal(typeof s.offset, "number", s.name);
    assert.equal(typeof s.seconds, "number", s.name);
    assert.equal(s.ok, true, s.name);
  }
  assert.equal(
    record.totalSeconds,
    reused.times.find((t) => t.name === "pre-pr").seconds,
  );
  const sum = record.stages.reduce((total, s) => total + s.seconds, 0);
  assert.ok(sum > record.totalSeconds, "stages overlap");

  const rebuilt = await runPrePr({
    darwin: true,
    ...fake({ digests: ["a", "b"] }).deps,
  });
  assert.equal(prePrRecord(rebuilt, context).build, "rebuilt");

  const failed = await runPrePr({
    darwin: true,
    ...fake({ fail: ["test-browser"] }).deps,
  });
  const failedRecord = prePrRecord(failed, context);
  assert.equal(failedRecord.ok, false);
  assert.equal(failedRecord.failed, "test-browser");
  assert.deepEqual(failedRecord.notRun, ["test-webkit"]);
  assert.equal(
    failedRecord.stages.find((s) => s.name === "test-browser").ok,
    false,
  );
});

// The record names the tree a commit of the tested state would have, so a
// run made before committing still matches the CI runs of that commit.
test("the working tree's hash includes untracked files, leaves out ignored ones and keeps the index", () => {
  const dir = mkdtempSync(join(tmpdir(), "pre-pr-tree-"));
  try {
    const git = (args, env = process.env) =>
      execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", env });
    git(["init", "-q"]);
    git(["config", "user.email", "test@example.com"]);
    git(["config", "user.name", "Test"]);
    // A contributor's global signing setup must not reach this repository.
    git(["config", "commit.gpgsign", "false"]);
    writeFileSync(join(dir, ".gitignore"), "ignored.txt\n");
    writeFileSync(join(dir, "a.txt"), "a\n");
    git(["add", "."]);
    git(["commit", "-qm", "base"]);
    assert.equal(workingTree(git), git(["rev-parse", "HEAD^{tree}"]).trim());
    writeFileSync(join(dir, "a.txt"), "changed\n");
    writeFileSync(join(dir, "new.txt"), "new\n");
    writeFileSync(join(dir, "ignored.txt"), "ignored\n");
    const tree = workingTree(git);
    assert.equal(git(["status", "--porcelain"]), " M a.txt\n?? new.txt\n");
    git(["add", "--all"]);
    git(["commit", "-qm", "next"]);
    assert.equal(tree, git(["rev-parse", "HEAD^{tree}"]).trim());
    assert.equal(git(["ls-files"]).split("\n").includes("ignored.txt"), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A stage is stopped as a terminal's Ctrl-C would stop it: SIGINT first,
// which Playwright handles by stopping the preview server it runs in a
// process group of its own. SIGTERM, sent to the stage's group alone, left
// that server on port 4173 for the next run to test (#880). SIGTERM
// follows for whatever is left, once the stage exits or after a grace.
test("a stage is stopped with SIGINT first, then SIGTERM", () => {
  const sent = [];
  const timers = [];
  const kill = (pid, signal) => {
    sent.push(`${pid} ${signal}`);
  };
  const later = (f, ms) => {
    timers.push({ f, ms, cleared: false });
    return timers.length - 1;
  };
  const clear = (id) => (timers[id].cleared = true);
  const exited = stopGroup(42, { kill, later, clear, graceMs: 5000 });
  assert.deepEqual(sent, ["-42 SIGINT"]);
  assert.equal(timers[0].ms, 5000);
  // The stage exits: SIGTERM for anything left in its group, and the
  // grace timer is canceled.
  exited();
  assert.deepEqual(sent, ["-42 SIGINT", "-42 SIGTERM"]);
  assert.equal(timers[0].cleared, true);
  // A stage that ignores SIGINT gets SIGTERM after the grace.
  sent.length = 0;
  stopGroup(43, { kill, later, clear, graceMs: 5000 });
  timers[1].f();
  assert.deepEqual(sent, ["-43 SIGINT", "-43 SIGTERM"]);
  // A group already gone is no error.
  const gone = () => {
    throw Object.assign(new Error("no such process"), { code: "ESRCH" });
  };
  const logged = [];
  stopGroup(44, { kill: gone, later, clear, log: (m) => logged.push(m) })();
  assert.deepEqual(logged, []);
});

// The gallery generator stages new images beside web/examples in
// web/.gallery-*/ (scripts/thumbnail-gallery.mjs) while the script tests
// run. Unignored, they changed the working tree under a planner test that
// plans it twice, which then found its own plan stale (#880). The tree a
// run tests must not include another stage's scratch files.
test("the gallery's staging directory is outside the working tree", () => {
  const ignored = (path) =>
    spawnSync("git", ["check-ignore", "--no-index", "-q", path], {
      cwd: join(import.meta.dirname, ".."),
    }).status === 0;
  assert.ok(ignored("web/.gallery-AbC123/2d/a-study.svg"));
  assert.ok(ignored("web/.gallery-AbC123/thumbnails.json"));
  // The gallery itself is tracked.
  assert.ok(!ignored("web/examples/thumbnails.json"));
  assert.ok(!ignored("web/examples/2d/a-study-dark.webp"));
});

// Git trusts an index entry's size and modification time unless the entry
// is "racily clean", no older than the index file itself, when it compares
// contents instead. workingTree adds the working directory to a copy of
// the index, so the copy must be that repository's index and no newer than
// it. A copy made later lost the racy check: under load the planner's own
// test planned the base tree in place of an edit (#880). And the index's
// path, which Git can give relative to the repository, was read relative
// to this process, so a caller planning another directory copied the
// wrong index. Here an edit of the same size keeps the entry's time to the
// nanosecond and the index is as old as the entry, so only the racy check
// can see it; ctime is left out, since a test cannot set it.
test("the working tree is added to a copy of its own index, as old as the index", () => {
  const dir = mkdtempSync(join(tmpdir(), "pre-pr-racy-"));
  const git = (...args) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8" });
  try {
    git("init", "-q");
    git("config", "user.email", "test@example.com");
    git("config", "user.name", "Test");
    git("config", "commit.gpgsign", "false");
    git("config", "core.trustctime", "false");
    const file = join(dir, "f.ts");
    const ref = join(dir, "..", `${basename(dir)}-ref`);
    writeFileSync(file, "export const h = 1;\n");
    // An index written a second later than the file: the entry is not
    // racy then, so Git records its size rather than smudging it.
    const later = Date.now() + 1100;
    while (Date.now() < later);
    git("add", "--all");
    git("commit", "-q", "-m", "seed");
    const seed = git("rev-parse", "HEAD^{tree}").trim();
    execFileSync("touch", ["-r", file, ref]);
    writeFileSync(file, "export const h = 3;\n");
    const index = join(dir, ".git", "index");
    execFileSync("touch", ["-r", ref, file, index]);
    rmSync(ref);
    const copied = {};
    const tree = workingTree((args, env) => {
      if (args[0] === "add") {
        copied.bytes = readFileSync(env.GIT_INDEX_FILE);
        copied.mtime = statSync(env.GIT_INDEX_FILE, { bigint: true }).mtimeNs;
      }
      return execFileSync("git", args, { cwd: dir, encoding: "utf8", env });
    });
    assert.ok(
      copied.bytes.equals(readFileSync(index)),
      "the copy is this repository's index",
    );
    assert.ok(
      copied.mtime <= statSync(index, { bigint: true }).mtimeNs,
      "the copy is no newer than the index",
    );
    // Git itself, on the real index, sees the edit.
    assert.match(git("status", "--porcelain"), /^ M f\.ts$/m);
    assert.notEqual(tree, seed, "the edit is part of the working tree");
    git("add", "--all");
    assert.equal(tree, git("write-tree").trim());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A full or planned run sets its stages' selections itself. One left in
// the environment, or in MAKEFLAGS from an outer `make VAR=…`, silently
// narrowed or skipped what it runs: TEST_FILES filtered a full Chromium
// run, SKIP_BUILD tested a stale build, BASE_URL tested another site
// (#880). Only GO_JOBS, which changes how fast and not what, carries over.
// A browser stage serves this build on a port of its own.
test("a stage's environment keeps its own selections and none left outside", () => {
  const base = {
    PATH: "/bin",
    TEST_FILES: "a.spec.ts",
    TEST_SHARD: "2/12",
    SKIP_BUILD: "1",
    BASE_URL: "https://example.com",
    GO_PACKAGES: "engine",
    BASE: "some-other-base",
    MAKEFLAGS:
      "w -- SCRIPT_TESTS=scripts/a.test.mjs GO_JOBS=3 SKIP_WASM=1 ARGS=--x\\ KEEP=1",
    MAKELEVEL: "1",
    // Exported by the outer make with its command line; KEEP is only text
    // inside ARGS's value, so the environment's own KEEP stays.
    ARGS: "--x KEEP=1",
    KEEP: "mine",
  };
  const { env, args } = stageEnvironment(
    base,
    {
      args: ["test-browser", "SKIP_BUILD=1"],
      env: { TEST_FILES: "tests/b.spec.ts" },
      preview: true,
    },
    { previewPort: 5555 },
  );
  assert.equal(env.PATH, "/bin");
  assert.equal(env.KEEP, "mine");
  assert.equal(env.TEST_FILES, "tests/b.spec.ts");
  for (const k of [
    "TEST_SHARD",
    "SKIP_BUILD",
    "BASE_URL",
    "GO_PACKAGES",
    "BASE",
    "ARGS",
    "MAKEFLAGS",
    "MAKELEVEL",
  ])
    assert.ok(!(k in env), k);
  assert.equal(env.PREVIEW_PORT, "5555");
  assert.deepEqual(args, ["test-browser", "SKIP_BUILD=1", "GO_JOBS=3"]);
  // GO_JOBS from the environment too; no preview port without a browser.
  // An exemption record left in the environment never reaches Go (#888).
  const go = stageEnvironment(
    { GO_JOBS: "2", RACE_EXEMPT: "/tmp/other.json" },
    { args: ["test-go"] },
    {},
  );
  assert.ok(!("RACE_EXEMPT" in go.env));
  assert.deepEqual(go.args, ["test-go", "GO_JOBS=2"]);
  assert.ok(!("PREVIEW_PORT" in go.env));
  // The full route's browser stages serve their own preview too.
  const { after } = prePrStages({ darwin: true });
  for (const name of ["test-browser", "test-webkit"])
    assert.equal(after.find((s) => s.name === name).preview, true, name);
});

test("a child make sees only its stage's selections, through a real outer make", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pre-pr-env-"));
  try {
    writeFileSync(
      join(dir, "Makefile"),
      [
        "outer:",
        `\t@node runner.mjs`,
        "show:",
        "\t@echo 'make: files=$(TEST_FILES) go=$(GO_PACKAGES) scripts=$(SCRIPT_TESTS) skip=$(SKIP_BUILD) jobs=$(GO_JOBS) args=$(ARGS) pr=$(PR)'",
        '\t@echo "env: files=$$TEST_FILES base=$$BASE_URL port=$$PREVIEW_PORT args=$$ARGS"',
        "",
      ].join("\n"),
    );
    writeFileSync(
      join(dir, "runner.mjs"),
      `import { makeRunner } from ${JSON.stringify(join(import.meta.dirname, "pre-pr.mjs"))};
const out = [];
const run = makeRunner((s) => out.push(s), { cwd: process.cwd(), freePort: async () => 6543 });
const ok = await run(
  { name: "show", args: ["show"], env: { TEST_FILES: "tests/own.spec.ts" }, preview: true },
  { stream: false, signal: new AbortController().signal },
);
process.stdout.write(out.join("\\n") + "\\n" + (ok ? "ok" : "failed") + "\\n");
`,
    );
    const out = execFileSync(
      "make",
      [
        "--no-print-directory",
        "outer",
        "GO_PACKAGES=engine",
        "SCRIPT_TESTS=scripts/a.test.mjs",
        "SKIP_BUILD=1",
        "GO_JOBS=3",
        // The outer command's own options (make verify-change ARGS="--role
        // reviewer"): Make exports them to every recipe's environment, and
        // a script test's `make verification-replay` then passed them on
        // to verify-observe, which refused --role (#880 review).
        "ARGS=--role reviewer",
        "PR=898",
      ],
      {
        cwd: dir,
        encoding: "utf8",
        env: {
          ...process.env,
          TEST_FILES: "tests/outer.spec.ts",
          BASE_URL: "https://example.com",
        },
      },
    );
    assert.match(out, /^ok$/m);
    assert.match(
      out,
      /make: files=tests\/own\.spec\.ts go= scripts= skip= jobs=3 args= pr=$/m,
    );
    assert.match(
      out,
      /env: files=tests\/own\.spec\.ts base= port=6543 args=$/m,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
