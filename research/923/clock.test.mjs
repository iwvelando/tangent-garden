// The cases that depend on when CI finishes: the shipped `settle`, driven by
// a simulated clock over real runs (settle-sim.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { localSeconds } from "../../scripts/verify-reuse.mjs";
import { load } from "./capture.mjs";
import { firstAttempt, simulate } from "./settle-sim.mjs";

const HANDOFF = 50929652306; // #916, 420a775a
const FAILED = 50446517283; // #902, one Chromium shard failed
const SLOW = 50883864999; // #912, queued behind another PR
const N = 480; // seconds of local work outside Chromium

test("a queued runner: the wait ends within what the files would cost here, and all run here", async () => {
  const s = load(HANDOFF);
  const r = await simulate({ ...s, local: N, frozen: 5 });
  assert.equal(r.credited, 0);
  assert.equal(r.owed, 250);
  assert.ok(
    r.waited <= localSeconds(s.wanted, s.durations) + 30,
    `${r.waited}`,
  );
  // The case that loses: a dead CI costs an early starter the wait as well.
  assert.ok(r.done > r.allLocal, `${r.done} against ${r.allLocal}`);
});

test("CI slowed by another pull request still proves everything, at about twice the usual wait", async () => {
  const s = load(SLOW);
  s.state.candidate.untrusted = [];
  const r = await simulate({ ...s, local: N });
  assert.equal(r.credited, 250);
  assert.ok(r.done > 2200 && r.done < r.allLocal, `${r.done}`);
});

test("an early product failure is seen when its shard ends, and only that shard's files return here", async () => {
  const s = load(FAILED);
  const r = await simulate({ ...s, local: N });
  assert.equal(r.owed, 21);
  assert.equal(r.credited, 223);
  const [seen] = r.failures;
  assert.match(seen.line, /chromium \(2\/12\).*zoetrope-physical/);
  assert.ok(seen.at < 1100, `seen at ${seen.at}`);
  // Passing here clears nothing: the run stays red, and a merge needs it green.
  assert.equal(firstAttempt(s.state).run.conclusion, "failure");
});

test("a small change is not worth waiting for: its files run here at once", async () => {
  const s = load(HANDOFF);
  const few = s.wanted.slice(0, 8);
  const r = await simulate({ ...s, wanted: few, local: 20 });
  assert.equal(r.waited, 0);
  assert.equal(r.owed, 8);
});
