# Results: keep no result across a correction

**Recommendation: decline, for every class of check.** Keep today's workflow. After a correction, the reviewer's run takes from CI what CI proved on the exact new tree and runs the rest.

- **It would not merge anything sooner.** A merge needs a green `Verify` on the final head, and that run repeats every Chromium test anyway. With CI on time, or up to 30 minutes late, keeping old results changes the merge time by 0 minutes.
- **The rule that saves work is unsafe.** It rests on what the planner says about the correction alone. An earlier edit in the same pull request can make that false. A seeded fault passed all 73 specs it would have run, and today's plan catches it.
- **The rule that is safe saves nothing on a product fix.** Any edit of the app or the engine changes files every page loads, so no browser spec has the same inputs.

**Decision:** the owner's, still open.

## The question

A pull request is verified, then the reviewer corrects it. Which earlier results still count for the new tree?

Everything here starts from what the whole pull request owes against its current merge base. The plan of the correction alone only suggests which earlier results might survive. Three rules were compared (`carry.mjs`):

| Rule          | Keeps an earlier pass when                                                                                    |
| ------------- | ------------------------------------------------------------------------------------------------------------- |
| **Identical** | the correction changes nothing the app is built from, and neither the spec nor anything it imports or reads   |
| **Claim**     | the planner does not select the spec for the correction                                                       |
| **Guarded**   | as **claim**, unless the earlier part of the pull request already reached every page (`composed` in the code) |

All three also need a complete earlier run on the named tree, the same merge base, planner and policy, no change to what decides or builds the tests, the same list of cases, and every case passed the first time.

## #916, reproduced

Base `fa61eb07`, handoff `420a775a`, correction `a2a50dea`. Browser spec files, Chromium + WebKit:

| Rules                         | Whole pull request | Correction alone |
| ----------------------------- | -----------------: | ---------------: |
| #922's, as committed          |         full suite |       full suite |
| #922's, race record set aside |            250 + 2 |           50 + 1 |
| Today's, race record included |            250 + 2 |           50 + 1 |

Today's policy names two files those trees do not have yet (`web/relief/Crowded.tsx` and a script test), which makes any old tree look broad. `policy.mjs` drops only names a tree lacks. Without that step the plans of these trees take the full suite or all 250 files.

With CI's own reports of the handoff as the earlier results, **claim** keeps 200 of the 250 files and runs 50. All 200 also passed on the correction. **Identical** and **guarded** keep none.

**#922, the control,** is one tree verified twice (3,000 s and 3,039 s here). It edits the planner, so every rule keeps nothing.

## How often it could apply

66 merged pull requests, #700 to #938; 42 had a push after the handoff (`corrections.json`). The last push:

| What the last push reaches                  | Pull requests |  **Claim** keeps | **Guarded** keeps |
| ------------------------------------------- | ------------: | ---------------: | ----------------: |
| Every page                                  |             6 |                0 |                 0 |
| Part of the app                             |             5 | 174 to 202 files |                 0 |
| Tests, durations or Markdown only           |            12 |   9 to 249 files |          the same |
| Machinery, CI or the full suite is involved |            15 |                0 |                 0 |
| No browser spec is owed                     |             4 |                0 |                 0 |

- **All five in the second row (#713, #848, #856, #858, #916) had already reached every page** before the correction. That is exactly the condition under which the claim can be false.
- **The third row is already covered** by the verification-only and test-only follow-ups, except after a handoff with Chromium pending (#930). There the reviewer's run is owed: about 6 to 10 minutes here, always less than CI takes.
- **An earlier result is often missing.** Since #930, a broad handoff has no local Chromium result. CI's run of the handoff had finished its Chromium before the last push in 23 of the 42, but in only 1 of the 8 since #927: reviewers now push within 5 to 17 minutes, and the push cancels that run.

## The counterexample

Trees made from `5b4c3bc2`, with real builds (`scenarios/`).

1. The pull request makes the garden notebook load the lace, so the lace opens at once from there. Today's plan owes the garden's specs, and the garden's cutoff test passes.
2. The review adds one rule to the lace's stylesheet: `.garden-stopped { font-weight: 400; }`. Both notebooks show that note. The planner calls this a lace edit and selects 73 files.
3. The rule now applies in the garden too, whose "Stopped at the 4-circle limit" loses its emphasis.

**The result:** all 73 selected files pass, 1,422 tests. Of the other 181 files, only `garden.spec.ts` fails: "Expected 600, received 400".

Today's plan of the whole pull request owes 130 files, `garden.spec.ts` among them, so it finds the fault. **Claim** and **guarded** both keep the garden's old pass.

### Every fault tried

| Earlier edit                  | Correction                            | Exhaustive result                           | The narrow plan                    |
| ----------------------------- | ------------------------------------- | ------------------------------------------- | ---------------------------------- |
| Every page loads the lace     | None (the clean control)              | 254 files, 4,273 passed                     | –                                  |
| Every page loads the lace     | Landings one layer too high (Go)      | 254 files, 8 tests failed, in 3 files       | Caught: all 3 files are selected   |
| Every page loads the lace     | Paired fields aligned to their bottom | The same run; nothing failed                | No fault: the rule changes nothing |
| Every page loads the lace     | Paired fields stacked                 | Not exhaustive; stopped once caught         | Caught, by broad layout specs      |
| Every page loads the lace     | A plain stopped note                  | Not run in full; the garden test passed     | No fault: the garden's rule wins   |
| **The garden loads the lace** | **A plain stopped note**              | 254 files, 1 test failed (`garden.spec.ts`) | **Missed**                         |

So one of three working faults was missed. I looked for a miss, so this is not a rate. It shows that the claim can fail.

**A changed-files-only plan does worse.** The print fault edits only `physical/landings.go`, which no spec names, so that plan would run no browser spec for it.

**What this shows about the planner today.** It treats a lazy import as loaded on demand even when it runs as its module loads. No module on `main` does that now. If one ever did, an ordinary later pull request editing that notebook would be planned too narrowly. That deserves a small separate fix, whatever is decided here.

## Invalidation

`invalidation.mjs` plans 33 pairs of real trees, with the expected answer written first, and checks that every unit not kept is handed to the shipped stages by exact name. One expectation was wrong and was corrected: when a print gains a caller in the 3D notebook, the 22 files that open no 3D notebook may be kept.

| Change after the earlier run                                                          | Result                                                                  |
| ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Shared renderer, worker, worker transfer, an older link's default                     | Nothing kept                                                            |
| Planner, policy, toolchain, in either part                                            | Nothing kept                                                            |
| Merge base, uncommitted work, missing, altered or unfinished record                   | Nothing kept                                                            |
| A second edit compared only with the first correction                                 | Nothing kept: that tree is not the one that ran                         |
| A second edit whose earlier record itself kept results                                | Only what really ran there                                              |
| A new caller of a print function, then an edit of the print                           | Nothing kept                                                            |
| Fixture, helper, renamed or deleted spec, a new case (even through data alone)        | The affected files run                                                  |
| A retry, a skip, a failure, a file pending or taken from CI, a file added by hand     | That file runs                                                          |
| Gallery pictures changed                                                              | The gallery check runs; **claim** keeps the rest                        |
| **Lace styles once every page loads them; print settings once every page reads them** | **Claim keeps 181 and 200 files, some of which the correction reaches** |
| **Lace styles once the garden loads them**                                            | **Claim and guarded keep 57 files, the garden's among them**            |

**A natural check.** 32 of 59 recorded pushes would have kept something. On the 27 whose Chromium then passed completely, all 4,808 kept file results held. Of the other five, three runs were canceled, one lost a shard to a failed browser install, and one had a kept file fail: the timeout in #903, a load problem. This says little about safety, because none of those pushes broke a product feature and most touched only tests.

The three omitted-test failures on `verification-evidence` are all timing: #903 twice and #914 once.

## Time

Minutes from the reviewer's push, for #916's correction, with 6.3 minutes of other local work (`timing.mjs`, the shipped wait driven by a simulated clock over CI's real run). **Ready** is the end of the reviewer's run; **merge** also waits for `Verify`.

| CI is late by | Today: ready / merge | Today, `--wait 90` | **Claim**: ready / merge |           Saved at merge |
| ------------- | -------------------: | -----------------: | -----------------------: | -----------------------: |
| 0             |          18.8 / 24.3 |        18.8 / 24.3 |              18.8 / 24.3 |                        0 |
| 15            |          33.8 / 39.3 |        33.8 / 39.3 |              19.7 / 39.3 |                        0 |
| 30            |          48.8 / 54.3 |        48.8 / 54.3 |              19.7 / 54.3 |                        0 |
| 45            |          84.6 / 84.6 |        63.8 / 69.3 |              19.7 / 69.3 | 15.3, or 0 with `--wait` |
| 90            |         84.6 / 114.3 |      108.8 / 114.3 |             19.7 / 114.3 |                        0 |
| Never         |          84.6 / none |       143.6 / none |              19.7 / none |      no merge either way |

- **What it does save** is the reviewer's own wait, up to about 65 minutes when CI is very late, for a merge that cannot happen yet.
- **CI was never that late.** Over 84 complete first attempts, Chromium ended a median 20.9 minutes after the push, 21.9 at the 90th percentile and 38.5 at worst. Today's wait gives up at about 48.
- **A failure is not found sooner.** With CI on time, the first shard ends about 13 minutes after the push under every route.
- **Outside Chromium** the longest step is the artwork (200 to 430 s), whose narrowing the owner declined in #875. Go runs beside it, and Go's own cache already keeps unchanged packages soundly: 144 s fell to 6 s on #931.

These are replays and estimates, not live runs. They overlap #920 and #930, so nothing is added to those savings.

## Is there enough evidence to keep anything?

- **A local record: no.** It names files, not cases, and counts a skip as seen. It holds no browser or platform version and nothing to show it was not edited. On the full route it names no file at all. `localRecordProblem` lists this for five real records.
- **CI's reports: yes, for 30 days.** They hold every case. Keeping a compact copy costs about 200 KB a run, and applying the rule takes about 5 seconds.
- **Upkeep** would be a second safety argument for every planner rule: each narrow rule would also have to hold after any earlier edit in the same pull request.

## Per class

| Class                             | Recommendation | Why                                                                                        |
| --------------------------------- | -------------- | ------------------------------------------------------------------------------------------ |
| Chromium, product correction      | Decline        | Unsafe under **claim** and **guarded**; nothing to keep under **identical**; no merge time |
| Chromium, tests or durations only | Decline        | Safe under **identical**, but the follow-ups cover it, or CI takes longer anyway           |
| WebKit                            | Decline        | Two files, under two minutes, on macOS only                                                |
| Go                                | Keep as is     | Go's cache already does it, from the real inputs                                           |
| Script tests, checks, builds      | Decline        | About two minutes, beside longer work                                                      |
| Artwork                           | Decline        | Settled in #875                                                                            |

## Alternatives

1. **Keep tests-only results after a pending handoff** (**identical** rule). It is the one safe case. It frees about 6 to 10 minutes of machine time per such correction and no merge time, and needs CI's run of the handoff to have finished.
2. **Defer until #877.** If remote CI is ever narrowed, a merge would no longer repeat everything and the timing argument changes. The counterexamples would not. A new study would need a record of what each spec really loaded.
3. **Use `--wait` when CI is known to be late.** It already exists and gives the same merge time.

## Effects on other assignments

- **#917:** no delivery child from this study. The planner's treatment of an import that runs at startup is a suggested small follow-up. The parent's integrated check is still owed.
- **#877:** nothing kept across trees may count as evidence for narrowing CI. The two counterexamples belong in its fault set.

## Not run

- No live correction used any of these rules.
- Two of the faults were not run exhaustively (table above). The print-settings case was planned only.
- For the missed fault, the earlier tree ran only the garden test that later fails, not every file.
- Old trees were planned with adapted policy names, so their counts are close to, not exactly, what a run then would have shown.
- WebKit and Go were not given seeded faults.
