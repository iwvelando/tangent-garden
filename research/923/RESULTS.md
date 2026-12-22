# Results: the repeated browser run costs more than the late start

**Recommendation, adopted by the owner.** Do not open drafts early as a routine. On a broad product change, let the implementer leave the Chromium spec files to the pull request's own CI and hand off when everything else has passed here. Make it a separate, assigned change under #917, and only after the first live reviewer reuse (#920) is recorded there.

- **What it saves:** an estimated 46 minutes from approval to merge on each broad product change: 24 of the last 60 merges.
- **What it costs:** roughly one handoff in four (3 of 13 pull requests) would reach the reviewer with a Chromium failure the author now fixes first. No full Chromium run of that candidate would happen outside CI.
- **What an early draft would add to it:** between nothing and about 12 minutes at merge, against canceled runs and the changed-drawing risk. The gain is real when a review waits for CI: #746 shows it, #863 in part, and #712, the one unchanged PR.
- **What it needs:** a new rule. After such a handoff, the reviewer's own run on the final head is required, and today's shortcuts that reuse "a complete final run" do not apply.

**Decision, 22 December 2026:** the owner adopted this recommendation. Delivery waits for the record of #920's first live reuse. Until it ships, the present gate stays in force. Exhaustive CI is unchanged either way.

## The question, separated

An early draft does two things: CI starts sooner, and its results could replace local work. The replay prices them apart. All orders run the same checks on the same heads, and #920's saving is in every one of them.

| Order                                                                  | Handoff, after approval | Chromium proved | Saved at merge, corrected in review (23): replayed | …if the review waited for CI, same pushes (median) | Unchanged (1, #712) |
| ---------------------------------------------------------------------- | ----------------------: | --------------: | -------------------------------------------------: | -------------------------------------------------: | ------------------: |
| **Current**: all local work, then the PR                               |                56.8 min |            56.8 |                                                  – |                                                  – |                   – |
| **Overlap**: a draft at approval, all local work still runs            |                    56.8 |              21 |                                                  0 |                                                 22 |                20.5 |
| **Take**: a draft; the implementer waits for CI's Chromium shards      |                    21.5 |            21.5 |                                               35.3 |                                                 57 |                55.8 |
| **Verify**: a draft; wait for a green Verify                           |         21.7 (up to 36) |              21 |                                               34.8 |                                                 56 |                41.3 |
| **Transfer**: a draft; hand off with Chromium pending                  |                    10.4 |              21 |                                               46.4 |                                                 58 |                58.1 |
| **No draft**: hand off with Chromium pending, PR opened then           |                    10.4 |              33 |                                               46.4 |                                               46.4 |                46.4 |
| **Early review**: a PR at approval, reviewed while all local work runs |                    56.8 |              21 |                                               56.8 |                                                 58 |                37.3 |

Medians, in minutes, over the 24 broad product changes among the last 60 merges (`replay.mjs`).

- **Measured:** CI times, review starts, pushes and merges, and ten of the 24 local gates. The usual gate is 10.4 minutes outside Chromium and 46.4 in it.
- **Estimated:** every order but the current one, the other 14 local gates (the median), and 1.3 minutes from a finished gate to an open PR.
- **Assumed:** in the replayed column, each review keeps its observed length whatever CI does. So its zero for **overlap** is built in, not measured. The next column drops that assumption and credits each order with all of the first run that was over before the review began. It applies to 18 of the 23; in the other 5 the reviewer pushed before the first run's Chromium ended, so a head start is worth nothing.
- **Not modeled:** a correction avoided altogether. In **overlap**, **take** and **verify** the author can see the first run's failure and fix it before the handoff, so the reviewer's push may never happen, and those orders could do better than shown. For #746 the reviewer estimates 30 to 35 minutes saved by **overlap**, where the column allows 21, and 39 to 44 by **take**, still under **no draft**'s 46.4.
- Those reviews came before #920, and some include a full local gate before their first push. That raises every order alike.
- **Approval times** exist for eleven recent PRs. Five took the full route, and those opened 51 to 57 minutes after approval.

### What the draft adds

- **The reviewer nearly always pushes.** 23 of the 24 had another head after the handoff, so the merged candidate was proved by a later run. The first review push came a median 39 minutes after the PR opened, 18 minutes after the first run's Chromium shards ended.
- **On #916, a draft would have gained nothing.** Its path is 54.8 minutes of gate, 21.8 of review and 24.3 of CI on the correction, which came from the review, not from CI.
- **On #746 it would have.** The only correction answered the first run's red shard: a test needing more time on a CI runner, which the passing local gate could not show. #863's second push did so in part. An earlier run would have brought both forward.
- **The gain is bounded** by the work it overlaps: 11.7 minutes at the median between **transfer** and **no draft**. Nothing here says how often reviews wait. The guide tells reviewers to work while CI runs.
- **On an unchanged PR** the first run is on the path, so its head start counts.
- **#920's saving is separate:** a median 34 minutes after the last push, already in the current order.

### Time to an actionable failure

Minutes from approval until the failure shows. The first three failed in CI after a passing local gate; the last three failed in the local gate, where the CI times are upper bounds.

| Failure              | Current | No draft | With a draft |
| -------------------- | ------: | -------: | -----------: |
| #746, Chromium shard |    76.6 |     30.3 |         18.6 |
| #852, Go shard       |    66.5 |     20.8 |          7.5 |
| #863, Go shard       |    83.3 |     36.2 |         24.3 |
| #844, local Chromium |    52.8 |     32.7 |           21 |
| #856, local Chromium |    56.1 |     34.1 |           21 |
| #862, local Chromium |    54.6 |     32.1 |           21 |

Every failure shows 20 to 47 minutes sooner without a draft than now, and about 12 minutes sooner still with one.

## Which changes

| Class, last 60 merges                                          | Count | Decision proposed                |
| -------------------------------------------------------------- | ----: | -------------------------------- |
| Broad, affected route (179 to 250 Chromium files)              |    24 | Leave Chromium to CI             |
| Smaller, affected route (2 to 65 files, under 17 minutes here) |     7 | Run here, as now: sooner than CI |
| Full route, Markdown, durations                                |    29 | As now: nothing can be taken     |

The line is the one `settle` already draws: leave the files to CI only when it is expected to finish them sooner than this machine would. #916 is counted as broad. Its own old tree falls back to the full route, and #927 planned it as affected on the current inventory.

## Evidence for and against

**These changes are eligible.** The shipped rule refuses none of the 24 for touching the checking code (`pushes.mjs`).

**CI's proof is dependable.** Over the 31 runs since the present shard packing, the shipped rule proved 7,554 of 7,636 file results (99%), asked 8 minutes after the push and with each PR's machinery edits set aside. Everything was settled 18.5 to 27.4 minutes after the push, counting a local run of what a failed shard left, and 39.0 in the run that queued behind another PR. Only failed shards lost files: four runs, 18 to 22 files each. No green shard hid a retry or skip.

**What the implementer's local Chromium run catches.** This is the main argument against.

- 15 implementer gates on product changes, from 13 pull requests, reached Chromium and printed their result. **Three pull requests failed there** (23%, and the sample allows 5 to 54%).

  | PR   | Failing test                 | What it was                                        |
  | ---- | ---------------------------- | -------------------------------------------------- |
  | #844 | `relief.spec.ts:253`         | The test's own 3MF reader met a real format change |
  | #856 | `number-format.spec.ts:170`  | The guard's list lacked a new SVG path line        |
  | #862 | `lace-physical.spec.ts:1127` | A count of printable examples changed (`adc7b0ab`) |

- All three are deterministic and compare text, files or counts, so CI would fail too. That is reasoning: CI never ran those trees.
- Another 13 gates, on tooling and tests, had no Chromium failure.
- A gate whose output was never printed left no trace, so the rate could be higher.

**What a late discovery costs.** Two of the three would have been folded into a push the reviewer made later anyway. #844's would have added 21.5 minutes, plus the fix. The author fixed each within about a minute; a fresh reviewer would take longer, and nothing here measures how much. If it took 10 minutes, the expected cost is about 4 minutes a PR. With review lengths fixed, **take** becomes the better order if a fix costs the reviewer about 41 minutes at this failure rate, or 13 at the top of its range.

**Local green does not mean CI green.** 3 of the 24 handoffs' first runs failed a test step (#746 in Chromium, #852 and #863 in Go) after the full local gate, so reviewers already handle red first runs. A fourth, #711, lost only its WebKit runner.

**What nobody would run any more.** #920 dropped the reviewer's local Chromium run partly because the implementer's run had covered this machine's processor, Go build, operating system, installed fonts and load. This proposal removes that too.

- Still local: Go in both passes, the engine's checks, WebKit, drawing every thumbnail in local Chromium, the gallery check, and any file added by hand.
- The full route still runs the whole suite here: 21 of the last 60 merges. That keeps finding a fault only this machine shows, but later, and not on the change that caused it.
- No recorded local Chromium failure was specific to this machine, and the reviewer's search of issues and commit messages found none. That is weak evidence.

## Cases that lose

| Case                                          | What happens                                                                                                                                                                         |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Small change, waiting for CI**              | #900's whole local gate took 4.1 minutes. Waiting for CI's shards would take over 21.                                                                                                |
| **CI never finishes, implementer waits**      | The wait can equal the local time, then everything runs here: later than never asking. A transfer passes this to the reviewer, whose run already has the same bound.                 |
| **Regeneration changes a drawing**            | A draft pushed first has tested another tree. The runner stops before asking CI. Pushing after regeneration cuts **take**'s saving from 35 to 27 minutes. No draft has no such case. |
| **A local check fails after the draft is up** | The fix cancels a run (a median 302 runner-minutes when complete) and starts another.                                                                                                |
| **Two PRs at once**                           | A run uses all 20 runners. #912 queued behind #911 for up to 20 minutes, and its Chromium ended at 38.5 minutes instead of 21.                                                       |
| **Waiting for a green Verify**                | `webkit` got no runner in 13 of 50 first attempts. The local gate has already run WebKit, so this wait proves nothing new.                                                           |

**Early review** is fastest on a corrected PR, and I still advise against it. Two roles would work on one branch while the author's gate runs on the same machine, and the review's first push makes that gate describe an old tree. The replay does not price either.

## Refusals and recovery

`challenge.test.mjs` and `clock.test.mjs` use the shipped code and #916's real evidence, spoiling one fact at a time. All 23 pass.

| Challenge                                   | Result                                                                  | Who runs what                                   |
| ------------------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------- |
| Queued runner, CI unreadable                | Nothing proved; the wait is bounded                                     | The reviewer's run does all of it here          |
| Early product failure                       | Seen when its shard ends (17 minutes in #902); only its 21 files return | Reviewer; the red Verify still blocks the merge |
| Rerun after a failure                       | The failed shard's files stay unproved                                  | Reviewer                                        |
| Draft closed and reopened during a run      | The canceled shards stay unproved on that head for good                 | Reviewer                                        |
| Superseding push, moved base                | Every credit ends                                                       | Whoever pushed plans again                      |
| Head, base or tree not the one tested       | Nothing proved                                                          | Reviewer                                        |
| Missing, expired or altered report          | Only that shard's files return                                          | Reviewer                                        |
| WebKit skipped or without a runner          | Chromium keeps its proof; WebKit gets none                              | WebKit ran locally; merge waits for Verify      |
| Other platform, browser version or settings | Nothing proved                                                          | Reviewer                                        |
| Fork, other event, edited checking code     | Refused                                                                 | The full route, as now                          |
| Reviewer widens by hand                     | That file runs here                                                     | Reviewer                                        |
| Changed drawing                             | The run fails before asking CI                                          | Author commits it and runs again                |

### The gap in today's rules

The reviewer's run plans the whole pull request, so on the final head it owes every Chromium file an implementer left out: it takes each from CI or runs it here. **But today the reviewer may skip that run.** These rules rest on a complete local run that a pending handoff never made, so a reviewer could reuse one that left Chromium out:

- [Verification-only follow-ups](../../docs/contributing.md#verification-only-follow-ups) and [Test-only follow-ups](../../docs/contributing.md#test-only-follow-ups), which reuse an earlier complete run.
- [Stale assertions](../../docs/contributing.md#stale-assertions-in-a-full-run), [Intermittent failures](../../docs/contributing.md#intermittent-failures-in-a-full-run) and the timing amendment in `AGENTS.md`, which finish a run that failed instead of repeating it.
- [Review, completion and downstream handoff](../../docs/contributing.md#review-completion-and-downstream-handoff), which lets a correct unchanged implementation keep its matching verification.

It would come up often. In 4 of the 24 (#742, #746, #844, #847) no review push touched an application file, and in 9 the last push did not. All three failures above needed a test or its expected values changed.

**Proposed rule:** after a handoff with Chromium pending, no rule may reuse or complete the implementer's run on that pull request. The two that finish a failed run still apply to the reviewer's own run. The reviewer runs `make verify-change ARGS="--role reviewer"` on the final head, whatever the last push changed, then `--recheck`. The shipped `--recheck` already refuses an implementer's record, or a reviewer's record of another tree.

**It costs no time at merge.** The last head's CI took longer than the 10.4 local minutes in all 23 corrected PRs, and the replay already charges that run in every order. It does cost those minutes of local work on pushes that need none today.

## Proposed division of work

Proposed, not shipped.

| Step                   | Now                                                        | Proposed, broad affected change                                                                                                                     |
| ---------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Before publishing      | All local work                                             | All local work but Chromium: regeneration committed, gallery check, Go, WebKit, checks, and the evidence the plan owes (device, numerical, slicing) |
| Pull request opens     | After the full gate                                        | After that, as a normal PR, with Chromium listed as **pending in CI, owed by the reviewer's run**                                                   |
| CI from then on        | Reviewer                                                   | Reviewer, unchanged                                                                                                                                 |
| Chromium failure       | Author before the handoff, reviewer after                  | Reviewer. A material product change returns to exploration                                                                                          |
| New head or moved base | Whoever made it plans again, or uses a follow-up exception | The reviewer's run on the final head, with no follow-up exception                                                                                   |
| Merge                  | Reviewer, when authorized, on a green final head           | Unchanged                                                                                                                                           |

From a fresh session:

- **An implementer** would run one command. It would leave out only files the plan selected and CI is expected to finish sooner, never the gallery check or a file added by hand. The section would call Chromium pending, never passed. An option would keep it all local, for a change that could behave differently on this machine.
- **A reviewer** would read that Chromium is pending, start the review, and run `make verify-change ARGS="--role reviewer"` and `--recheck` on the final head, even after a test-only or durations-only push.

**The delivery would have to** change `AGENTS.md`, each rule listed above, [Reviewing changes](../../docs/reviewing.md), the review skill and the reason #920 gives in [What is given up](../../docs/contributing.md#reviewer-reuse-of-cis-results) together, record pending files apart from passed ones, and test three things: a pending file never reads as passed, the reviewer's plan owes every one, and no merge check passes on the implementer's record or an older head's, including for a handoff the reviewer leaves unchanged.

**Evidence per unit** stays #920's: the shard's own report, on GitHub's merge of this base and head with this tree, every listed case passed once, checking code identical to the base's.

## Alternatives

1. **Take**, with an early draft: the handoff stays verified, the author fixes what CI finds, and the follow-up exceptions keep their basis. It saves about 11 minutes less than **no draft** when the review does not wait for CI, and could save about 10 more when it does. It holds the author's session until the shards end, needs the implementer's run to accept CI's results, and carries the draft's risks. This is the closest alternative. Choose it if a verified handoff matters more than a simpler change.
2. **Transfer**, with an early draft: the proposal, plus 0 to 12 minutes, plus the draft's risks. It can be added later if live reviews turn out to wait for CI.
3. **Keep the present order:** no new risk. Each broad change goes on costing 46 minutes of repeated Chromium work.
4. **Run only the changed specs here:** it would have missed #856 and #862, whose failing specs were edited only by the fix. #844's history is one commit, so it cannot say.

## Effects on other assignments

- **#917:** a proposed delivery child, blocked by the record of #920's first live use. If live reuse disappoints, the reviewer pays the 46 minutes and this should not ship.
- **#924:** narrower TypeScript plans still help. A plan short enough to beat CI runs here before the handoff, with no pending work.
- **#925:** with CI working, few Chromium results would be left to carry forward. What remains is slow or missing CI, and the 10 minutes outside Chromium.
- **#877:** exhaustive CI would become the only full Chromium run of a broad change. Every file a selective policy stopped running would return to a local run: up to 46 minutes, for each role that owes it.

## Not run

- No live draft, transfer or reviewer reuse. #920 has had no live use yet.
- The replayed listings come from each run's own reports, so they cannot show a missing case. `scripts/verify-reuse.test.mjs` covers that.
- The three failing trees were not run in CI.
- How often a review waits for the first run is unknown; the replay gives bounds.
- The replay does not price session cost, a reviewer's diagnosis time or two agents sharing the machine.
- Only one broad product change went unmodified through review, so that column is one case.
