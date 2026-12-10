// Whether CI's `webkit` job runs for a change (scripts/webkit-relevance.mjs):
// the skip decision on lists of paths, the paths a change is judged by in a
// real repository, and the skip-list checked against what the WebKit specs
// actually read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, normalize } from "node:path";
import {
  changedPaths,
  decideWebkit,
  passedArtifact,
  skipListed,
  webkitDecision,
  webkitSpecs,
} from "./webkit-relevance.mjs";

const root = join(import.meta.dirname, "..");
const script = join(import.meta.dirname, "webkit-relevance.mjs");

test("documentation, durations and Chromium specs alone skip webkit", () => {
  for (const paths of [
    ["docs/contributing.md", "README.md", "AGENTS.md"],
    [".agents/skills/tangent-garden-review/SKILL.md"],
    [".github/ISSUE_TEMPLATE/bug.md"],
    ["tests/test-durations.json"],
    ["scripts/go-race-durations.json", "tests/test-durations.json"],
    ["tests/recursive-solid.spec.ts", "tests/shards.spec.ts"],
    ["engine3/recursive/recursive_test.go", "physical/recursive_test.go"],
    ["docs/reviewing.md", "tests/gallery.spec.ts", "tests/test-durations.json"],
  ]) {
    const decision = webkitDecision(paths);
    assert.equal(decision.run, false, paths.join(", "));
    assert.match(decision.reason, /skip-listed/);
  }
});

test("anything WebKit runs or builds from runs webkit", () => {
  for (const path of [
    "tests/webkit.spec.ts",
    "tests/mobile-inputs.spec.ts",
    "tests/helpers.ts",
    "tests/crash-retry.ts",
    "tests/video.ts",
    "web/main.tsx",
    "web/recursive-solid/model.ts",
    "engine3/recursive/recursive.go",
    "cmd/wasm/main.go",
    "go.mod",
    "package.json",
    "package-lock.json",
    "playwright.config.ts",
    "vite.config.ts",
    "index.html",
    "public/404.html",
    "Makefile",
    ".github/workflows/ci.yml",
    "scripts/webkit-relevance.mjs",
    // On no list at all: run until someone deliberately lists it.
    "LICENSE",
    "deploy/content-security-policy.txt",
    "notes.txt",
    "web/notes.md",
  ]) {
    const decision = webkitDecision([
      "docs/contributing.md",
      "tests/test-durations.json",
      path,
    ]);
    assert.equal(decision.run, true, path);
    assert.deepEqual(decision.relevant, [path]);
  }
});

test("a spec the WebKit project would select is never Chromium-only", () => {
  // playwright.config.ts selects WebKit's specs by a pattern, which a new
  // file can match without being one of today's two.
  assert.equal(skipListed("tests/new-webkit.spec.ts"), false);
  assert.equal(skipListed("tests/webkit.spec.ts"), false);
  assert.equal(skipListed("tests/nested/gallery.spec.ts"), false);
  assert.equal(skipListed("tests/gallery.spec.ts"), true);
  assert.equal(skipListed("web/gallery.spec.ts"), false);
});

test("an empty or unknown change runs webkit", () => {
  assert.equal(webkitDecision([]).run, true);
  assert.equal(webkitDecision(null).run, true);
});

test("the WebKit project's pattern is the one this script skips by", () => {
  const config = readFileSync(join(root, "playwright.config.ts"), "utf8");
  assert.ok(
    config.includes(`testMatch: ${webkitSpecs}`),
    `playwright.config.ts selects WebKit's specs with ${webkitSpecs}`,
  );
});

// Every relative module the WebKit specs import, followed through the
// modules they import in turn.
function webkitImports() {
  const specs = execFileSync("git", ["ls-files", "tests"], {
    cwd: root,
    encoding: "utf8",
  })
    .split("\n")
    .filter((path) => webkitSpecs.test(path));
  assert.ok(specs.length >= 2);
  const seen = new Set();
  const visit = (path) => {
    if (seen.has(path)) return;
    seen.add(path);
    const source = readFileSync(join(root, path), "utf8");
    for (const [, spec] of source.matchAll(
      /(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g,
    )) {
      let target = normalize(join(dirname(path), spec));
      if (!/\.\w+$/.test(target))
        target = [".ts", ".tsx", ".mjs", ".js", "/index.ts"]
          .map((ext) => target + ext)
          .find((candidate) => {
            try {
              readFileSync(join(root, candidate));
              return true;
            } catch {
              return false;
            }
          });
      if (target) visit(target);
    }
  };
  for (const spec of specs) visit(spec);
  return [...seen];
}

test("nothing the WebKit specs import is skip-listed", () => {
  const imported = webkitImports();
  for (const helper of ["tests/crash-retry.ts", "tests/helpers.ts"])
    assert.ok(imported.includes(helper), helper);
  assert.deepEqual(imported.filter(skipListed), []);
});

// A repository whose main branch GitHub's pull request merge joins, as the
// `pull_request` checkout does: the merge commit's first parent is main.
function repository() {
  const dir = mkdtempSync(join(tmpdir(), "webkit-relevance-"));
  const git = (...args) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  const write = (path, text) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const commit = (files, message) => {
    for (const [path, text] of Object.entries(files)) write(path, text);
    git("add", "-A");
    git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  git("config", "user.email", "ci@example.invalid");
  git("config", "user.name", "CI");
  git("config", "commit.gpgsign", "false");
  return { dir, git, write, commit };
}

test("a pull request is judged by its whole change, not its last push", () => {
  const repo = repository();
  const base = repo.commit(
    {
      "web/main.tsx": "a\n",
      "tests/test-durations.json": "{}\n",
      "docs/a.md": "a\n",
    },
    "main",
  );
  repo.git("switch", "-q", "-c", "topic");
  repo.commit({ "web/main.tsx": "b\n" }, "app");
  repo.commit({ "tests/test-durations.json": '{"a": 1}\n' }, "durations");
  // main moves on meanwhile; its own change is not the pull request's.
  repo.git("switch", "-q", "main");
  repo.commit({ "docs/b.md": "b\n" }, "docs on main");
  repo.git("merge", "-q", "--no-ff", "-m", "merge", "topic");

  const paths = changedPaths({ event: "pull_request", cwd: repo.dir });
  assert.deepEqual(paths, ["tests/test-durations.json", "web/main.tsx"]);
  assert.equal(webkitDecision(paths).run, true);

  // A pull request whose every commit is skip-listed is skipped.
  repo.git("switch", "-q", "-c", "docs", base);
  repo.commit({ "docs/a.md": "c\n" }, "docs");
  repo.commit({ "scripts/go-race-durations.json": "{}\n" }, "durations");
  repo.git("switch", "-q", "--detach", "main");
  repo.git("merge", "-q", "--no-ff", "-m", "merge", "docs");
  assert.deepEqual(changedPaths({ event: "pull_request", cwd: repo.dir }), [
    "docs/a.md",
    "scripts/go-race-durations.json",
  ]);
});

test("a rename counts the path it leaves as well as the one it makes", () => {
  const repo = repository();
  const before = repo.commit({ "tests/webkit.spec.ts": "x\n" }, "spec");
  repo.git("mv", "tests/webkit.spec.ts", "tests/renamed.spec.ts");
  repo.git("commit", "-q", "-m", "rename");
  const paths = changedPaths({ event: "push", before, cwd: repo.dir });
  assert.deepEqual(paths, ["tests/renamed.spec.ts", "tests/webkit.spec.ts"]);
  assert.equal(webkitDecision(paths).run, true);
});

test("a push is judged from main's previous tip, when it is known", () => {
  const repo = repository();
  const first = repo.commit({ "web/main.tsx": "a\n" }, "app");
  const second = repo.commit({ "docs/a.md": "a\n" }, "docs");
  repo.commit({ "README.md": "b\n" }, "readme");
  assert.deepEqual(
    changedPaths({ event: "push", before: second, cwd: repo.dir }),
    ["README.md"],
  );
  assert.deepEqual(
    changedPaths({ event: "push", before: first, cwd: repo.dir }),
    ["README.md", "docs/a.md"],
  );
  // A new branch, a force push from unrelated history, or a manual run
  // gives no comparison, and so runs webkit.
  for (const before of ["0".repeat(40), "f".repeat(40), "", undefined])
    assert.equal(changedPaths({ event: "push", before, cwd: repo.dir }), null);
  assert.equal(
    changedPaths({ event: "workflow_dispatch", cwd: repo.dir }),
    null,
  );
  // A pull request checkout that is not a merge has no base to compare.
  assert.equal(changedPaths({ event: "pull_request", cwd: repo.dir }), null);
});

test("the job writes its decision, reason and paths for the workflow", () => {
  const repo = repository();
  const before = repo.commit({ "web/main.tsx": "a\n" }, "app");
  repo.commit(
    { "docs/a.md": "a\n", "tests/test-durations.json": "{}\n" },
    "docs",
  );
  const output = join(repo.dir, "output");
  const summary = join(repo.dir, "summary");
  const run = (env) =>
    spawnSync(process.execPath, [script], {
      cwd: repo.dir,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: summary,
        ...env,
      },
    });

  let result = run({ EVENT: "push", BEFORE: before });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(output, "utf8"), "webkit=false\n");
  const text = readFileSync(summary, "utf8");
  assert.match(text, /webkit.*skipped/i);
  assert.match(text, /`docs\/a\.md`/);
  assert.match(text, /`tests\/test-durations\.json`/);

  writeFileSync(output, "");
  writeFileSync(summary, "");
  result = run({ EVENT: "workflow_dispatch" });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(output, "utf8"), "webkit=true\n");
  assert.match(readFileSync(summary, "utf8"), /webkit runs/i);
});

// A pull request whose WebKit run passed on an earlier head: `topic` changed
// the app, and run 100 tested its merge into main and uploaded the artifact
// naming the two commits. `next` is what the current run, 200, tests.
function passedEarlier() {
  const repo = repository();
  const main = repo.commit(
    {
      "web/main.tsx": "a\n",
      "tests/test-durations.json": "{}\n",
      "docs/a.md": "a\n",
    },
    "main",
  );
  repo.git("switch", "-q", "-c", "topic");
  const passed = repo.commit({ "web/main.tsx": "b\n" }, "app");
  const runs = (artifacts, extra = []) => {
    const responses = {
      [`repos/${owner}/actions/workflows/ci.yml/runs?event=pull_request&branch=topic&per_page=20`]:
        {
          workflow_runs: [
            { id: 200, head_repository: { full_name: owner } },
            ...extra,
            { id: 100, head_repository: { full_name: owner } },
            { id: 50, head_repository: { full_name: owner } },
          ],
        },
      [`repos/${owner}/actions/runs/100/artifacts?per_page=100`]: {
        artifacts: artifacts.map((name) => ({ name })),
      },
      [`repos/${owner}/actions/runs/50/artifacts?per_page=100`]: {
        artifacts: [],
      },
    };
    for (const run of extra)
      responses[
        `repos/${owner}/actions/runs/${run.id}/artifacts?per_page=100`
      ] = { artifacts: run.artifacts.map((name) => ({ name })) };
    const asked = [];
    const api = async (path) => {
      asked.push(path);
      if (!(path in responses)) throw new Error(`unrecorded request: ${path}`);
      return structuredClone(responses[path]);
    };
    api.asked = asked;
    return api;
  };
  // Checks out the merge GitHub would test of the topic into main.
  const merge = () => {
    const topic = repo.git("rev-parse", "topic");
    repo.git("switch", "-q", "--detach", "main");
    repo.git("merge", "-q", "--no-ff", "-m", "merge", topic);
  };
  const decide = (api) =>
    decideWebkit({
      event: "pull_request",
      cwd: repo.dir,
      api,
      repo: owner,
      headRepo: owner,
      headBranch: "topic",
      runId: 200,
    });
  const artifact = passedArtifact({ base: main, head: passed });
  return { repo, main, passed, runs, merge, decide, artifact };
}
const owner = "iwvelando/tangent-garden";

test("a pull request skips webkit when only skip-listed paths changed since it passed", async () => {
  const pr = passedEarlier();
  pr.repo.commit({ "tests/test-durations.json": '{"a": 1}\n' }, "durations");
  pr.repo.git("switch", "-q", "main");
  pr.repo.commit({ "docs/b.md": "b\n" }, "docs on main");
  pr.merge();

  const decision = await pr.decide(pr.runs([pr.artifact]));
  assert.equal(decision.run, false, decision.reason);
  assert.match(decision.reason, /passed in run 100/);
  assert.deepEqual(decision.paths, ["docs/b.md", "tests/test-durations.json"]);
  // The whole pull request alone would have run it.
  assert.equal(
    webkitDecision(changedPaths({ event: "pull_request", cwd: pr.repo.dir }))
      .run,
    true,
  );
});

test("a change since webkit passed runs it, on the head or on main", async () => {
  let pr = passedEarlier();
  pr.repo.commit({ "web/main.tsx": "c\n" }, "app again");
  pr.merge();
  let decision = await pr.decide(pr.runs([pr.artifact]));
  assert.equal(decision.run, true);
  assert.deepEqual(decision.relevant, ["web/main.tsx"]);
  assert.match(decision.reason, /passed in run 100, but/);

  // main moves on with app code the earlier run never tested beside the
  // pull request's.
  pr = passedEarlier();
  pr.repo.commit({ "tests/test-durations.json": '{"a": 1}\n' }, "durations");
  pr.repo.git("switch", "-q", "main");
  pr.repo.commit({ "web/other.ts": "x\n" }, "app on main");
  pr.merge();
  decision = await pr.decide(pr.runs([pr.artifact]));
  assert.equal(decision.run, true);
  assert.deepEqual(decision.relevant, ["web/other.ts"]);
});

test("webkit runs when no earlier pass of this pull request can be compared", async () => {
  const pr = passedEarlier();
  pr.repo.commit({ "tests/test-durations.json": '{"a": 1}\n' }, "durations");
  pr.merge();

  // No pass recorded: the run's other artifacts are not one.
  let api = pr.runs(["dist-" + "a".repeat(40), "chromium-test-timings-1"]);
  let decision = await pr.decide(api);
  assert.equal(decision.run, true);
  assert.ok(api.asked.some((p) => p.includes("/runs/50/")));

  // The pass names commits this checkout lacks, as after a force push.
  decision = await pr.decide(
    pr.runs([passedArtifact({ base: pr.main, head: "f".repeat(40) })]),
  );
  assert.equal(decision.run, true);
  assert.match(decision.reason, /no longer here/);

  // A fork's branch of the same name, and the current run, are not this
  // pull request's earlier runs.
  api = pr.runs(
    [],
    [
      {
        id: 150,
        head_repository: { full_name: "someone/tangent-garden" },
        artifacts: [pr.artifact],
      },
    ],
  );
  decision = await pr.decide(api);
  assert.equal(decision.run, true);
  assert.ok(!api.asked.some((p) => p.includes("/runs/150/")));
  assert.ok(!api.asked.some((p) => p.includes("/runs/200/")));

  // Earlier runs that cannot be read leave the whole-change decision.
  decision = await pr.decide(async () => {
    throw new Error("HTTP 502");
  });
  assert.equal(decision.run, true);
  assert.match(decision.reason, /could not be read \(HTTP 502\)/);
});

test("a pull request run names the commits its merge joins", () => {
  const pr = passedEarlier();
  pr.merge();
  const output = join(pr.repo.dir, "output");
  const result = spawnSync(process.execPath, [script], {
    cwd: pr.repo.dir,
    encoding: "utf8",
    env: {
      PATH: process.env.PATH,
      GITHUB_OUTPUT: output,
      EVENT: "pull_request",
    },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    readFileSync(output, "utf8"),
    `webkit=true\nbase=${pr.main}\nhead=${pr.passed}\n`,
  );
  assert.equal(
    passedArtifact({ base: pr.main, head: pr.passed }),
    `webkit-passed-${pr.main}-${pr.passed}`,
  );
});

test("the workflow records a pass under the name the decision looks for", () => {
  const workflow = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
  const webkit = workflow.match(/^  webkit:[\s\S]*?(?=^  \w)/m)[0];
  const name = webkit.match(/^ +name: (webkit-passed-.*)$/m);
  assert.ok(name, "the webkit job uploads a webkit-passed artifact");
  assert.equal(
    name[1],
    passedArtifact({
      base: "${{ needs.changes.outputs.base }}",
      head: "${{ needs.changes.outputs.head }}",
    }),
  );
  // Only after its tests pass: no step before it opts out of that default.
  const steps = webkit.slice(0, webkit.indexOf(name[0]));
  assert.ok(steps.includes("- run: make test-webkit"));
  assert.doesNotMatch(
    steps.slice(steps.indexOf("make test-webkit")),
    /always\(\)|failure\(\)|cancelled\(\)|continue-on-error/,
  );
});
