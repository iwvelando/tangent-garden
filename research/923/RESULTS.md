# Results: an early draft is not where the time is

**Recommendation, for the owner's decision.** Do not open drafts early as a routine. On a broad product change, let the implementer leave the Chromium spec files to the pull request's own CI and hand off when everything else has passed here. Make it a separate, assigned change under #917, and only after the first live reviewer reuse (#920) is recorded there.

- **What it saves:** an estimated 46 minutes from approval to merge on each broad product change: 24 of the last 60 merges.
- **What it costs:** about one handoff in five would reach the reviewer with a Chromium failure the author now fixes first. No full Chromium run of that candidate would happen outside CI.
- **What an early draft adds to it:** nothing at merge when the reviewer pushes a fix (23 of 24), and about 12 minutes when not (#712).

Nothing changes until the owner decides. The present gate and exhaustive CI stay in force.

## The question, separated

An early draft does two things: CI starts sooner, and its results could replace local work. The replay prices them apart. All orders run the same checks on the same heads, and #920's saving is in every one of them.

| Order                                                                  | Handoff, after approval | Chromium proved | Saved at merge: corrected in review (23) | Unchanged (1, #712) |
| ---------------------------------------------------------------------- | ----------------------: | --------------: | ---------------------------------------: | ------------------: |
| **Current**: all local work, then the PR                               |                56.8 min |            56.8 |                                        – |                   – |
| **Overlap**: a draft at approval, all local work still runs            |                    56.8 |              21 |                                    **0** |                20.5 |
| **Take**: a draft; the implementer waits for CI's Chromium shards      |                    21.5 |            21.5 |                                     35.3 |                55.8 |
| **Verify**: a draft; wait for a green Verify                           |         22.0 (up to 36) |              21 |                                     34.8 |                41.3 |
| **Transfer**: a draft; hand off with Chromium pending                  |                    10.4 |              21 |                                     46.4 |                58.1 |
| **No draft**: hand off with Chromium pending, PR opened then           |                    10.4 |              33 |                                     46.4 |                46.4 |
| **Early review**: a PR at approval, reviewed while all local work runs |                    56.8 |              21 |                                     56.8 |                37.3 |

Medians, in minutes, over the 24 broad product changes among the last 60 merges (`replay.mjs`).

- **Measured:** CI times, review starts, pushes and merges, and ten of the 24 local gates. The usual gate is 10.4 minutes outside Chromium and 46.4 in it.
- **Estimated:** every order but the current one, the other 14 local gates (the median), and 1.3 minutes from a finished gate to an open PR.
- **Assumed:** each review keeps its observed length. Those reviews came before #920, and some include a full local gate before their first push. That raises every order alike.
- **Approval times** exist for eleven recent PRs. Five took the full route, and those opened 51 to 57 minutes after approval.

### Why the draft adds little

- **The reviewer nearly always pushes.** 23 of the 24 had another head after the handoff, so the merged candidate was proved by a later run. The first review push came a median 39 minutes after the PR opened, 18 minutes after the first run's Chromium shards ended.
- **On a corrected PR the critical path** is: local gate, handoff, review, last push, that push's CI. The first run is not on it. For #916: 54.8 minutes of gate, 21.8 of review, 24.3 of CI on the correction.
- **On an unchanged PR** the first run is on the path, so its head start counts.
- **#920's saving is separate:** a median 34 minutes after the last push, already in the current order.

## Which changes

| Class, last 60 merges                                          | Count | Decision proposed                |
| -------------------------------------------------------------- | ----: | -------------------------------- |
| Broad, affected route (179 to 250 Chromium files)              |    24 | Leave Chromium to CI             |
| Smaller, affected route (2 to 65 files, under 17 minutes here) |     7 | Run here, as now: sooner than CI |
| Full route, Markdown, durations                                |    29 | As now: nothing can be taken     |

The line is the one `settle` already draws: leave the files to CI only when it is expected to finish them sooner than this machine would. #916 is counted as broad. Its own old tree falls back to the full route, and #927 planned it as affected on the current inventory.

## Evidence for and against

**CI's proof is dependable.** Over the 31 runs since the present shard packing, the shipped rule proved 7,554 of 7,636 file results (99%), asked 8 minutes after the push and with each PR's machinery edits set aside. Everything was settled 18.5 to 27.4 minutes after the push, counting a local run of what a failed shard left, and 39.0 in the run that queued behind another PR. Only failed shards lost files: four runs, 18 to 22 files each. No green shard hid a retry or skip.

**What the implementer's local Chromium run catches.** This is the main argument against.

- 15 implementer gates on product changes reached Chromium and printed their result. **Three failed there** (20%, and the sample allows 4 to 48%).

  | PR   | Failing test                 | What it was                                        |
  | ---- | ---------------------------- | -------------------------------------------------- |
  | #844 | `relief.spec.ts:253`         | The test's own 3MF reader met a real format change |
  | #856 | `number-format.spec.ts:170`  | The guard's list lacked a new SVG path line        |
  | #862 | `lace-physical.spec.ts:1127` | A count of printable examples changed (`adc7b0ab`) |

- All three are deterministic and compare text, files or counts, so CI would fail too. That is reasoning: CI never ran those trees.
- Another 13 gates, on tooling and tests, had no Chromium failure.
- A gate whose output was never printed left no trace, so the rate could be higher.

**What a late discovery costs.** Two of the three would have been folded into a push the reviewer made later anyway. #844's would have added 21.5 minutes, plus the fix. The author fixed each within about a minute; a fresh reviewer would take longer, and nothing here measures how much. If it took 10 minutes, the expected cost is about 3.5 minutes a PR. **Take** becomes the better order if a fix costs the reviewer about 48 minutes at this failure rate, or 16 at the top of its range.

**Local green does not mean CI green.** 4 of the 24 handoffs' first runs failed (#711, #746, #852, #863) after the full local gate, so reviewers already handle red first runs.

**What nobody would run any more.** #920 dropped the reviewer's local Chromium run partly because the implementer's run had covered this machine's processor, Go build, operating system and load. This proposal removes that too.

- Still local: Go in both passes, the engine's checks, WebKit, drawing every thumbnail in local Chromium, the gallery check, and any file added by hand.
- The full route still runs the whole suite here: 21 of the last 60 merges. That keeps finding a fault only this machine shows, but later, and not on the change that caused it.
- No recorded local Chromium failure was specific to this machine. Three failures are too few to rule one out.

## Cases that lose

| Case                                          | What happens                                                                                                                                                                         |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Small change, waiting for CI**              | #900's whole local gate took 4.1 minutes. Waiting for CI's shards would take over 21.                                                                                                |
| **CI never finishes, implementer waits**      | The wait can equal the local time, then everything runs here: later than never asking. A transfer passes this to the reviewer, whose run already has the same bound.                 |
| **Regeneration changes a drawing**            | A draft pushed first has tested another tree. The runner stops before asking CI. Pushing after regeneration cuts **take**'s saving from 35 to 27 minutes. No draft has no such case. |
| **A local check fails after the draft is up** | The fix cancels a run (a median 302 runner-minutes when complete) and starts another.                                                                                                |
| **Two PRs at once**                           | A run uses all 20 runners. #912 queued behind #911 for up to 20 minutes, and its Chromium ended at 38.5 minutes instead of 21.                                                       |
| **Waiting for a green Verify**                | `webkit` got no runner in 12 of 48 first attempts. The local gate has already run WebKit, so this wait proves nothing new.                                                           |

**Early review** is fastest on a corrected PR, and I still advise against it. Two roles would work on one branch while the author's gate runs on the same machine, and the review's first push makes that gate describe an old tree. The replay does not price either.

## Refusals and recovery

`challenge.test.mjs` and `clock.test.mjs` use the shipped code and #916's real evidence, spoiling one fact at a time. All 21 pass.

| Challenge                                   | Result                                                                  | Who runs what                                   |
| ------------------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------- |
| Queued runner, CI unreadable                | Nothing proved; the wait is bounded                                     | The reviewer's run does all of it here          |
| Early product failure                       | Seen when its shard ends (17 minutes in #902); only its 21 files return | Reviewer; the red Verify still blocks the merge |
| Rerun after a failure                       | The failed shard's files stay unproved                                  | Reviewer                                        |
| Superseding push, moved base                | Every credit ends                                                       | Whoever pushed plans again                      |
| Head, base or tree not the one tested       | Nothing proved                                                          | Reviewer                                        |
| Missing, expired or altered report          | Only that shard's files return                                          | Reviewer                                        |
| WebKit skipped or without a runner          | Chromium keeps its proof; WebKit gets none                              | WebKit ran locally; merge waits for Verify      |
| Other platform, browser version or settings | Nothing proved                                                          | Reviewer                                        |
| Fork, other event, edited checking code     | Refused                                                                 | The full route, as now                          |
| Reviewer widens by hand                     | That file runs here                                                     | Reviewer                                        |
| Changed drawing                             | The run fails before asking CI                                          | Author commits it and runs again                |

**No obligation is lost.** The reviewer's run plans the whole pull request, so it already owes every Chromium file an implementer would leave out. It takes each from CI or runs it here, and `--recheck` needs a green Verify.

## Proposed division of work

Proposed, not shipped.

| Step                   | Now                                              | Proposed, broad affected change                                                                                                                     |
| ---------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Before publishing      | All local work                                   | All local work but Chromium: regeneration committed, gallery check, Go, WebKit, checks, and the evidence the plan owes (device, numerical, slicing) |
| Pull request opens     | After the full gate                              | After that, as a normal PR, with Chromium listed as **pending in CI, owed by the reviewer's run**                                                   |
| CI from then on        | Reviewer                                         | Reviewer, unchanged                                                                                                                                 |
| Chromium failure       | Author before the handoff, reviewer after        | Reviewer. A material product change returns to exploration                                                                                          |
| New head or moved base | Whoever made it plans again                      | Unchanged                                                                                                                                           |
| Merge                  | Reviewer, when authorized, on a green final head | Unchanged                                                                                                                                           |

From a fresh session:

- **An implementer** would run one command. It would leave out only files the plan selected and CI is expected to finish sooner, never the gallery check or a file added by hand. The section would call Chromium pending, never passed. An option would keep it all local, for a change that could behave differently on this machine.
- **A reviewer** would do what [Reviewing changes](../../docs/reviewing.md) says today: `make verify-change ARGS="--role reviewer"`, then `--recheck`.

**Evidence per unit** stays #920's: the shard's own report, on GitHub's merge of this base and head with this tree, every listed case passed once, checking code identical to the base's.

## Alternatives

1. **Take**, with an early draft: the handoff stays verified and the author fixes what CI finds. It saves about 11 minutes less, holds the author's session until the shards end, and needs the implementer's run to accept CI's results. Choose it if a verified handoff matters more than those 11 minutes.
2. **Keep the present order:** no new risk. Each broad change goes on costing 46 minutes of repeated Chromium work.
3. **Run only the changed specs here:** it would have caught none of the three failures. No failing spec had been edited before it failed.

## Effects on other assignments

- **#917:** a proposed delivery child, blocked by the record of #920's first live use. If live reuse disappoints, the reviewer pays the 46 minutes and this should not ship.
- **#924:** narrower TypeScript plans still help. A plan short enough to beat CI runs here before the handoff, with no pending work.
- **#925:** with CI working, few Chromium results would be left to carry forward. What remains is slow or missing CI, and the 10 minutes outside Chromium.
- **#877:** exhaustive CI would become the only full Chromium run of a broad change. Every file a selective policy stopped running would return to a local run: up to 46 minutes, for each role that owes it.

## Not run

- No live draft, transfer or reviewer reuse. #920 has had no live use yet.
- The replayed listings come from each run's own reports, so they cannot show a missing case. `scripts/verify-reuse.test.mjs` covers that.
- The three failing trees were not run in CI.
- The replay does not price session cost, a reviewer's diagnosis time or two agents sharing the machine.
- Only one broad product change went unmodified through review, so that column is one case.
