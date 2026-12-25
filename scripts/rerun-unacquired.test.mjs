// The decision to rerun a `Verify` run's failed jobs after GitHub acquired no
// runner for them (scripts/rerun-unacquired.mjs), against GitHub API responses
// recorded from real runs (scripts/fixtures/rerun-unacquired.json), trimmed to
// the fields the decision reads. Each run is recorded as the attempt named left
// it, from `actions/runs/<id>/attempts/<n>`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MAX_ATTEMPTS, decide } from "./rerun-unacquired.mjs";

const repo = "iwvelando/tangent-garden";
// Named by its path in the repository, which is how the planner finds the test
// that reads it.
const recorded = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "..", "scripts/fixtures/rerun-unacquired.json"),
    "utf8",
  ),
);

// An API that answers only the recorded paths, so a request the decision
// should not need fails the test, and that lists the paths it was asked.
function api(responses) {
  const asked = [];
  const get = async (path) => {
    asked.push(path);
    if (!(path in responses)) throw new Error(`unrecorded request: ${path}`);
    return structuredClone(responses[path]);
  };
  get.asked = asked;
  return get;
}

const fixture = (name) => {
  const key = Object.keys(recorded).find((k) => k.startsWith(name));
  assert.ok(key, name);
  return structuredClone(recorded[key]);
};

const runPath = (id) => `repos/${repo}/actions/runs/${id}`;

test("a run whose only failure is an unacquired job is rerun", async () => {
  for (const [name, attempt] of [
    ["48591462015 attempt 1", 1],
    ["48591462015 attempt 2", 2],
  ]) {
    const get = api(fixture(name));
    const decision = await decide({
      repo,
      runId: 48591462015,
      attempt,
      api: get,
    });
    assert.equal(decision.rerun, true, `${name}: ${decision.reason}`);
    assert.deepEqual(decision.jobs, ["webkit"]);
    // It read the job's annotations, not only its empty steps.
    assert.ok(get.asked.some((p) => p.endsWith("/annotations")));
  }
});

test("a test failure is left alone", async () => {
  const decision = await decide({
    repo,
    runId: 48379533544,
    attempt: 1,
    api: api(fixture("48379533544 attempt 1")),
  });
  assert.equal(decision.rerun, false);
  assert.match(decision.reason, /chromium \(12\/12\) ran 18 steps/);
});

test("a run a newer head superseded is left alone", async () => {
  // Its webkit job went unacquired too, but a rerun would join the pull
  // request's concurrency group and cancel the newer head's run.
  const decision = await decide({
    repo,
    runId: 48585416372,
    attempt: 1,
    api: api(fixture("48585416372 attempt 1")),
  });
  assert.equal(decision.rerun, false);
  assert.match(decision.reason, /newer run 48591462015/);

  const canceled = await decide({
    repo,
    runId: 47941294964,
    attempt: 1,
    api: api(fixture("47941294964 attempt 1")),
  });
  assert.equal(canceled.rerun, false);
  assert.match(canceled.reason, /cancelled/);
});

test("a run someone canceled is left alone", async () => {
  // Attempt 1's record, had a person canceled the run while webkit queued.
  const responses = fixture("48591462015 attempt 1");
  responses[runPath(48591462015)].conclusion = "cancelled";
  const decision = await decide({
    repo,
    runId: 48591462015,
    attempt: 1,
    api: api(responses),
  });
  assert.equal(decision.rerun, false);
  assert.match(decision.reason, /concluded cancelled/);
});

test(`a run is rerun at most until its attempt ${MAX_ATTEMPTS}`, async () => {
  assert.equal(MAX_ATTEMPTS, 6);
  // Attempt 2's record, as a later unacquired attempt would leave it.
  const at = (attempt) => {
    const responses = fixture("48591462015 attempt 2");
    responses[runPath(48591462015)].run_attempt = attempt;
    const jobs = Object.keys(responses).find((p) => p.includes("/jobs"));
    responses[jobs.replace("/attempts/2/", `/attempts/${attempt}/`)] =
      responses[jobs];
    return decide({
      repo,
      runId: 48591462015,
      attempt,
      api: api(responses),
    });
  };
  // The fifth rerun is the last.
  assert.equal((await at(5)).rerun, true);
  assert.match((await at(5)).reason, /attempt 6 of at most 6/);
  const decision = await at(6);
  assert.equal(decision.rerun, false);
  assert.match(decision.reason, /attempt 6/);
});

test("a run someone already reran, or still running, is left alone", async () => {
  const responses = fixture("48591462015 attempt 1");
  responses[runPath(48591462015)].run_attempt = 2;
  let decision = await decide({
    repo,
    runId: 48591462015,
    attempt: 1,
    api: api(responses),
  });
  assert.equal(decision.rerun, false);
  assert.match(decision.reason, /Attempt 2 has already replaced 1/);

  responses[runPath(48591462015)].run_attempt = 1;
  responses[runPath(48591462015)].status = "in_progress";
  decision = await decide({
    repo,
    runId: 48591462015,
    attempt: 1,
    api: api(responses),
  });
  assert.equal(decision.rerun, false);
});

test("an unacquired job needs both its empty steps and the annotation", async () => {
  const responses = fixture("48591462015 attempt 1");
  const jobs = Object.keys(responses).find((p) => p.includes("/jobs"));
  const webkit = responses[jobs].jobs.find((j) => j.name === "webkit");
  const annotations = `repos/${repo}/check-runs/${webkit.id}/annotations`;

  // A job canceled for another reason before any step ran.
  const unannotated = structuredClone(responses);
  unannotated[annotations] = unannotated[annotations].filter(
    (a) => !a.message.includes("not acquired"),
  );
  let decision = await decide({
    repo,
    runId: 48591462015,
    attempt: 1,
    api: api(unannotated),
  });
  assert.equal(decision.rerun, false);
  assert.match(decision.reason, /webkit/);

  // A runner that took the job and then went away.
  const ran = structuredClone(responses);
  ran[jobs].jobs.find((j) => j.name === "webkit").steps = [{ number: 1 }];
  decision = await decide({
    repo,
    runId: 48591462015,
    attempt: 1,
    api: api(ran),
  });
  assert.equal(decision.rerun, false);
  assert.match(decision.reason, /webkit ran 1 step/);

  // Another job's real failure beside the unacquired one.
  const both = structuredClone(responses);
  const check = both[jobs].jobs.find((j) => j.name === "check");
  check.conclusion = "failure";
  both[`repos/${repo}/check-runs/${check.id}/annotations`] = [
    {
      annotation_level: "failure",
      message: "Process completed with exit code 2.",
    },
  ];
  decision = await decide({
    repo,
    runId: 48591462015,
    attempt: 1,
    api: api(both),
  });
  assert.equal(decision.rerun, false);
  assert.match(decision.reason, /check ran 12 steps/);

  // A job list longer than the page read is not judged from part of it.
  const partial = structuredClone(responses);
  partial[jobs].total_count = 101;
  decision = await decide({
    repo,
    runId: 48591462015,
    attempt: 1,
    api: api(partial),
  });
  assert.equal(decision.rerun, false);
});

test("a run on main is rerun only while its commit is main's tip", async () => {
  // Attempt 1's record as a push to main would have left it. An older run's
  // rerun could deploy its build over a newer one's.
  const responses = fixture("48591462015 attempt 1");
  const run = responses[runPath(48591462015)];
  run.event = "push";
  run.head_branch = "main";
  const list = Object.keys(responses).find((p) => p.includes("/workflows/"));
  responses[
    `repos/${repo}/actions/workflows/${run.workflow_id}/runs?event=push&branch=main&per_page=100`
  ] = responses[list];
  delete responses[list];
  const tip = `repos/${repo}/branches/main`;

  responses[tip] = { commit: { sha: run.head_sha } };
  let decision = await decide({
    repo,
    runId: 48591462015,
    attempt: 1,
    api: api(responses),
  });
  assert.equal(decision.rerun, true, decision.reason);

  responses[tip] = { commit: { sha: "d".repeat(40) } };
  decision = await decide({
    repo,
    runId: 48591462015,
    attempt: 1,
    api: api(responses),
  });
  assert.equal(decision.rerun, false);
  assert.match(decision.reason, /main has moved/);
});

test("a fork's branch of the same name is not a newer run", async () => {
  const responses = fixture("48591462015 attempt 1");
  const list = Object.keys(responses).find((p) => p.includes("/workflows/"));
  responses[list].workflow_runs.unshift({
    id: 48599999999,
    head_sha: "e".repeat(40),
    head_repository: { full_name: "someone/tangent-garden" },
  });
  const decision = await decide({
    repo,
    runId: 48591462015,
    attempt: 1,
    api: api(responses),
  });
  assert.equal(decision.rerun, true, decision.reason);
});
