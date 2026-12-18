import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  checkChromium,
  checkGo,
  durationFiles,
  qualifies,
} from "./check-durations.mjs";

// A standalone maintenance pull request that only refreshes the durations
// skips the full local gate (#878, owner decision); this check stands in
// for it. It must accept what the refresh commands write and refuse
// anything else.
const root = fileURLToPath(new URL("..", import.meta.url));
const text = (value) => JSON.stringify(value, null, 2) + "\n";

test("the repository's own durations files pass", () => {
  assert.deepEqual(
    checkChromium(readFileSync(join(root, durationFiles[0]), "utf8")),
    [],
  );
  assert.deepEqual(
    checkGo(readFileSync(join(root, durationFiles[1]), "utf8")),
    [],
  );
});

test("browser weights are whole seconds of at least 1, sorted and formatted as written", () => {
  assert.deepEqual(
    checkChromium(text({ "a.spec.ts": 1, "b.spec.ts": 600 })),
    [],
  );
  for (const [bad, why] of [
    [text({ "a.spec.ts": 1.5 }), /whole seconds/],
    [text({ "a.spec.ts": 0 }), /at least 1/],
    [text({ "a.spec.ts": -3 }), /at least 1/],
    [text({ "a.spec.ts": "12" }), /whole seconds/],
    [text({ "b.spec.ts": 2, "a.spec.ts": 1 }), /name order/],
    [text({ "helpers.ts": 4 }), /spec file/],
    [text(["a.spec.ts"]), /an object/],
    [JSON.stringify({ "a.spec.ts": 1 }), /formatted/],
    ["{", /JSON/],
  ])
    assert.match(checkChromium(bad).join("\n"), why, bad);
});

test("Go durations are maps of finite nonnegative seconds, a test in one group of its package", () => {
  const good = {
    serial: { "tangentgarden/a": { TestA: 0, TestB: 1.25 } },
    parallel: { "tangentgarden/a": { TestP: 3 } },
    native: { "tangentgarden/a": { TestA: 40 } },
  };
  // Zero seconds are valid: tests that skip their work under race.
  assert.deepEqual(checkGo(text(good)), []);
  assert.deepEqual(checkGo(text({ serial: {}, parallel: {} })), []);
  for (const [bad, why] of [
    [{ ...good, serial: { "tangentgarden/a": { TestA: -1 } } }, /nonnegative/],
    [{ ...good, serial: { "tangentgarden/a": { TestA: "1" } } }, /finite/],
    [
      { ...good, parallel: { "tangentgarden/a": { TestA: 2 } } },
      /both serial and parallel/,
    ],
    [{ serial: {}, parallel: {}, extra: {} }, /unexpected key extra/],
    [{ parallel: {} }, /serial/],
    [
      {
        serial: { "tangentgarden/b": { T: 1 }, "tangentgarden/a": { T: 1 } },
        parallel: {},
      },
      /name order/,
    ],
    [
      { serial: { "tangentgarden/a": { TestB: 1, TestA: 1 } }, parallel: {} },
      /name order/,
    ],
    [{ serial: { "tangentgarden/a": [] }, parallel: {} }, /an object/],
  ])
    assert.match(checkGo(text(bad)).join("\n"), why, JSON.stringify(bad));
  assert.match(checkGo(JSON.stringify(good)).join("\n"), /formatted/);
  // A native map may be left out, but when present it must be a map: a
  // malformed one would drop every native weight and leave the scheduler
  // estimating the whole pass.
  const { native, ...withoutNative } = good;
  assert.deepEqual(checkGo(text(withoutNative)), []);
  for (const bad of [false, null, 42, [], "x"])
    assert.match(
      checkGo(text({ ...good, native: bad })).join("\n"),
      /native map/,
      JSON.stringify(bad),
    );
});

test("only ordinary modifications of the durations files qualify", () => {
  assert.deepEqual(
    qualifies({
      nameStatus: `M\t${durationFiles[0]}\nM\t${durationFiles[1]}\n`,
      summary: "",
    }),
    [],
  );
  for (const [nameStatus, summary, why] of [
    ["", "", /no change/],
    [`M\t${durationFiles[0]}\nM\tweb/main.tsx\n`, "", /web\/main\.tsx/],
    [`D\t${durationFiles[0]}\n`, "", /not an ordinary modification/],
    [
      `R100\t${durationFiles[0]}\ttests/other.json\n`,
      "",
      /not an ordinary modification/,
    ],
    [`A\ttests/new.json\n`, "", /tests\/new\.json/],
    [
      `M\t${durationFiles[0]}\n`,
      ` mode change 100644 => 100755 ${durationFiles[0]}\n`,
      /mode change/,
    ],
  ])
    assert.match(
      qualifies({ nameStatus, summary }).join("\n"),
      why,
      nameStatus,
    );
});

// The command on a real Git history: a branch against its base.
test("the command checks a branch's whole change against its base", () => {
  const dir = mkdtempSync(join(tmpdir(), "check-durations-"));
  try {
    const git = (...args) =>
      execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" });
    git("init", "-q", "-b", "main");
    git("config", "user.email", "test@example.com");
    git("config", "user.name", "Test");
    git("config", "commit.gpgsign", "false");
    mkdirSync(join(dir, "tests"));
    mkdirSync(join(dir, "scripts"));
    writeFileSync(join(dir, durationFiles[0]), text({ "a.spec.ts": 10 }));
    writeFileSync(
      join(dir, durationFiles[1]),
      text({ serial: { p: { T: 1 } }, parallel: {} }),
    );
    writeFileSync(join(dir, "app.js"), "1\n");
    git("add", ".");
    git("commit", "-qm", "base");
    git("checkout", "-qb", "refresh");
    const check = () =>
      spawnSync(
        process.execPath,
        [join(root, "scripts/check-durations.mjs"), "--base", "main"],
        {
          cwd: dir,
          encoding: "utf8",
        },
      );
    writeFileSync(
      join(dir, durationFiles[0]),
      text({ "a.spec.ts": 12, "b.spec.ts": 3 }),
    );
    git("commit", "-qam", "refresh");
    let result = check();
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /qualifies/);
    // Uncommitted work is not part of the pull request yet.
    writeFileSync(join(dir, "app.js"), "2\n");
    result = check();
    assert.equal(result.status, 1);
    assert.match(result.stdout, /uncommitted/);
    git("checkout", "app.js");
    // Any other change makes it an ordinary pull request.
    writeFileSync(join(dir, "app.js"), "3\n");
    git("commit", "-qam", "mixed");
    result = check();
    assert.equal(result.status, 1);
    assert.match(result.stdout, /app\.js/);
    git("reset", "-q", "--hard", "HEAD~1");
    // A mode change too.
    chmodSync(join(dir, durationFiles[1]), 0o755);
    git("commit", "-qam", "mode");
    result = check();
    assert.equal(result.status, 1);
    assert.match(result.stdout, /mode change/);
    git("reset", "-q", "--hard", "HEAD~1");
    // And a weight the refresh commands would never write.
    writeFileSync(join(dir, durationFiles[0]), text({ "a.spec.ts": 0.5 }));
    git("commit", "-qam", "bad");
    result = check();
    assert.equal(result.status, 1);
    assert.match(result.stdout, /whole seconds/);
    git("reset", "-q", "--hard", "HEAD~1");
    // A rename is no ordinary modification.
    renameSync(join(dir, durationFiles[0]), join(dir, "tests/moved.json"));
    git("add", "-A");
    git("commit", "-qm", "rename");
    result = check();
    assert.equal(result.status, 1);
    assert.match(result.stdout, /not an ordinary modification|moved\.json/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
