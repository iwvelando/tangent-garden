import { test } from "node:test";
import assert from "node:assert/strict";
import {
  occurrence,
  outsideTests,
  parseJobLog,
  timeLimit,
} from "./ci-failure.mjs";

// A failed job's log as GitHub serves it: a timestamp before every line.
const stamp = (text) =>
  text
    .split("\n")
    .map((line) => `2026-11-13T22:41:44.3449000Z ${line}`)
    .join("\n");

const log = stamp(`##[group]Runner Image Provisioner
Version: 20261028.624
##[endgroup]
##[group]Operating System
macOS
26.7.2
##[endgroup]
##[group]Runner Image
Image: macos-26-arm64
Version: 20261102.0473.1
##[endgroup]
  1) [webkit] › tests/webkit.spec.ts:1002:3 › curved 4D A sphere in passing renders and exports through WebKit 

    Test timeout of 60000ms exceeded.

    Error: page.evaluate: Test timeout of 60000ms exceeded.

       at video.ts:84

  2) [webkit] › tests/webkit.spec.ts:2858:3 › overlay journey focus › stable navigation at 390x844 

    Error: expect(locator).toBeEnabled() failed

    Call log:
      - waiting for getByRole('button')
      - Target page, context or browser has been closed

  2 failed
    [webkit] › tests/webkit.spec.ts:1002:3 › curved 4D A sphere in passing renders and exports through WebKit 
  124 passed (10.6m)
##[error]Process completed with exit code 2.`);

test("a job log gives the runner image and each failed test once", () => {
  assert.deepEqual(parseJobLog(log), {
    image: "macos-26-arm64 20261102.0473.1",
    failures: [
      {
        project: "webkit",
        file: "tests/webkit.spec.ts",
        title:
          "curved 4D A sphere in passing renders and exports through WebKit",
        error: "Test timeout of 60000ms exceeded.",
        pageLost: false,
      },
      {
        project: "webkit",
        file: "tests/webkit.spec.ts",
        title: "overlay journey focus › stable navigation at 390x844",
        error: "Error: expect(locator).toBeEnabled() failed",
        pageLost: true,
      },
    ],
    upstream: "",
  });
});

test("a retried test gives its first attempt's error", () => {
  const retried = stamp(`  1) [chromium] › tests/a.spec.ts:3:1 › draws 

    Error: first

    Retry #1 ───────────────────────────────────────────────────────────────

    Error: second
`);
  assert.deepEqual(
    parseJobLog(retried).failures.map((f) => f.error),
    ["Error: first"],
  );
});

test("a log with no test failure has none, and no image is not an error", () => {
  assert.deepEqual(parseJobLog(stamp("npm error code E503")), {
    image: "",
    failures: [],
    upstream: "",
  });
});

// The install scripts (.github/scripts/apt-cutoff.sh) end a step that
// stalled through its own retries with an `Upstream:` error.
test("a job that stopped at an upstream outage says to rerun it without an issue", () => {
  const stalled =
    stamp(`##[group]Run APT_ARCHIVES="$HOME/apt-archives" .github/scripts/install-ffmpeg.sh
::warning::Installing ffmpeg (attempt 1) failed or took over three minutes.
##[error]Upstream: installing ffmpeg stalled twice on the Ubuntu mirror; rerun the job (no issue needed).
##[error]Process completed with exit code 1.`);
  const parsed = parseJobLog(stalled);
  assert.equal(
    parsed.upstream,
    "installing ffmpeg stalled twice on the Ubuntu mirror; rerun the job (no issue needed).",
  );
  const where = {
    date: "2026-11-20",
    url: "https://github.com/o/r/actions/runs/7/attempts/1",
    run: 7,
    attempt: 1,
    job: "chromium (7/10)",
    image: "ubuntu-26.04 20261111.82.6",
  };
  assert.equal(
    outsideTests({ ...where, upstream: parsed.upstream }),
    "- 2026-11-20, [run 7, attempt 1](https://github.com/o/r/actions/runs/7/attempts/1), job `chromium (7/10)` on ubuntu-26.04 20261111.82.6: upstream, installing ffmpeg stalled twice on the Ubuntu mirror; rerun the job (no issue needed).",
  );
  // Any other failure outside the tests is still read and recorded.
  assert.equal(
    outsideTests({ ...where, upstream: "" }),
    "- 2026-11-20, [run 7, attempt 1](https://github.com/o/r/actions/runs/7/attempts/1), job `chromium (7/10)` on ubuntu-26.04 20261111.82.6: failed outside the tests; read its log.",
  );
});

// GitHub cancels a job at its own limit, so its conclusion alone does not
// tell it from one a newer push or a missing runner canceled; its
// annotations do. A step at its limit fails the job instead.
test("a job stopped at a time limit is an occurrence; other canceled jobs are not", () => {
  const stopped = (...messages) =>
    timeLimit(messages.map((message) => ({ message })));
  // Run 49139150273's webkit job (#849) and run 49848205895's go (3/6) (#859).
  const job = stopped(
    "The job has exceeded the maximum execution time of 20m0s",
    "The operation was canceled.",
    "Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times.",
  );
  assert.equal(job, "the job reached its 20m0s limit");
  assert.equal(
    stopped(
      "The action 'Run make test-go-race RACE_SHARD=3/6' has timed out after 19 minutes.",
    ),
    "`make test-go-race RACE_SHARD=3/6` reached its 19-minute limit",
  );
  assert.equal(
    stopped(
      "Canceling since a higher priority waiting request for Verify-pull_request-862 exists",
      "The operation was canceled.",
    ),
    "",
  );
  assert.equal(
    stopped(
      "The job was not acquired by Runner of type hosted even after multiple attempts",
    ),
    "",
  );
  assert.equal(stopped("Process completed with exit code 2."), "");
  assert.equal(
    outsideTests({
      date: "2026-12-13",
      url: "https://github.com/o/r/actions/runs/7/attempts/1",
      run: 7,
      attempt: 1,
      job: "webkit",
      image: "macos-26-arm64 20261102.0473.1",
      upstream: "",
      limit: job,
    }),
    "- 2026-12-13, [run 7, attempt 1](https://github.com/o/r/actions/runs/7/attempts/1), job `webkit` on macos-26-arm64 20261102.0473.1: the job reached its 20m0s limit.",
  );
});

test("an occurrence is one line an issue comment can hold", () => {
  const [, lost] = parseJobLog(log).failures;
  assert.equal(
    occurrence({
      date: "2026-11-13",
      url: "https://github.com/o/r/actions/runs/7/attempts/1",
      run: 7,
      attempt: 1,
      job: "webkit",
      image: "macos-26-arm64 20261102.0473.1",
      failure: lost,
    }),
    "- 2026-11-13, [run 7, attempt 1](https://github.com/o/r/actions/runs/7/attempts/1), job `webkit` on macos-26-arm64 20261102.0473.1: `tests/webkit.spec.ts` › overlay journey focus › stable navigation at 390x844. Error: expect(locator).toBeEnabled() failed (the page closed or crashed under the test)",
  );
});
