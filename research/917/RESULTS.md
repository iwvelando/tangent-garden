# Results: the combined local workflow holds, and WebKit's runner now sets the merge time

Checked on `main` at `6628d8d7` (planner 6, policy 7) against `92a40ed5` (planner 2, policy 3), the rules before #917. The figures below include this check's own fix (policy 8), which adds one script test to product changes and moves no browser file.

**Recommendation: accept #917 as met once two gaps this check found are closed:** one selection and one missing test.

- **No rule hides another's check.** 270 mixtures of 21 changes, and 14 harder combinations, keep every check their parts need, once the first gap is closed. Fourteen combined failures on a real pull request end as they should.
- **The implementer's final run is about 46 minutes shorter on a broad change** (an estimate for the same change). #937 is the first live case: its run took 10.3 minutes. The same kind of run took 50.8 on #934 a day earlier.
- **Merges have not come sooner yet.** From the start of the final run to merge readiness, #937 took 141 minutes and #916, under the old rules, 140. GitHub had no macOS runner for #937's `webkit` job five times, which cost 80 minutes. Without that it would have been about 62 (an estimate).
- **Narrower plans have saved nothing live.** No merged product pull request has been narrowed yet.

## Same inputs, before and now

Chromium + WebKit spec files. "Full" is `make pre-pr`; "affected" runs the plan's own units, even when that is every spec.

| Change                                                                  | Before                   | Now                                          | Chromium here, now |
| ----------------------------------------------------------------------- | ------------------------ | -------------------------------------------- | -----------------: |
| **Isolated:** a print's Go                                              | affected, 254 + 2        | affected, **52 + 1**                         |             14 min |
| **Isolated:** relief settings                                           | affected, 254 + 2        | affected, **54 + 1**                         |             14 min |
| **Isolated:** one print action of the worker                            | affected, 254 + 2        | affected, **53 + 1**                         |             14 min |
| Relief workshop's view; lace styles                                     | affected, 54 + 1; 73 + 1 | the same                                     |         14; 18 min |
| **Shared:** engine, a drawing action, `main.tsx`, colors, link decoding | affected, 254 + 2        | **the same, on purpose**                     |             48 min |
| **Race record:** one target returned                                    | full                     | affected, **no browser file**, 2 Go packages |                  – |
| Race record: a reviewed join                                            | full                     | full                                         |             48 min |
| CI, the planner, an unknown path                                        | full                     | full                                         |             48 min |

I wrote each expected answer first. Two of the 21 were wrong, and the planner was right: a removed spec and a durations edit both select the shard checks, which I had not counted.

| Real change                              | Before            | Now               |
| ---------------------------------------- | ----------------- | ----------------- |
| #937, relief **with a race record edit** | full              | affected, 254 + 2 |
| #937, the reviewer's fix alone           | affected, 254 + 2 | the same          |
| #916, relief with a race record edit     | full              | affected, 250 + 2 |
| #916, the reviewer's fix alone           | full              | affected, 50 + 1  |
| #931                                     | full              | affected, 251 + 2 |
| #934                                     | affected, 251 + 2 | the same          |
| #935, which edits the policy             | full              | full              |

A plan of a fix alone is only for comparison. A reviewer's run always plans the whole pull request.

## Nothing hides behind something else

**Plans.** Every pair of the 21 cases, and 60 mixtures of three to six. Any full part made the whole full, and no needed check or local obligation was lost. Two differences remain, and neither is a lost check:

- `make check-durations` is owed only when durations change alone. It refuses any other change. A mixed one keeps the shard tests.
- A print action beside another worker edit drops `verify-observe.test.mjs` or `verify-reuse.test.mjs`. They were picked because their text names the function. No script test runs the worker.

A planner broken on purpose, so that a print change hid a shared one (`hidden-broad.patch`), lost 916 checks here.

**Edits that meet.** The reviewer asked for edits to one file, claims only a combination breaks, and renames. `cross.mjs` plans 14.

- Two edits in one file, a new caller of a print, a new use of a setting and a changed client method each go broad. A lace style beside a garden that loads the lace adds `garden.spec.ts`. A renamed print file, spec or stylesheet keeps its selection.
- One answer differed from mine: renaming a settings module with its importers stays narrow (54 files), and I expected every file. Narrow is right, since only workshop code and import paths differ.
- The same three script tests picked by name drop out of four of them. They pass with the claim broken.

**Gap 1, closed here: a broken claim showed only in CI.** `verify-plan.test.mjs` fails when an edit gives a print a caller nobody reviewed, but the plan did not run it for such an edit.

- **Shown on policy 7:** `web/lace/Workshop.tsx` calling `planarSolid` planned that workshop's own files (55 Chromium, 1 WebKit) and no script test, while 4 of the 91 tests failed. The reviewer reproduced it with a different edit of that file.
- **What it cost:** time, not safety. The new caller's own specs run, and a later edit of the print goes broad because the claim no longer holds. But both roles would pass here, CI's `check` would fail after the handoff, and the fix is a policy edit, which takes the full route. It has not happened yet.
- **Now:** every product change runs that file. It takes about 65 s alone. #931, #934 and #937 already ran it, because it names a path they touched. Their script tests ended 49 to 148 s into the run, before the thumbnails did, so a run that owes artwork gets no longer.
- **Test helpers too.** The reviewer showed the same hole with a new helper that names many areas: only CI ran the test that fails. A changed helper now runs the file as well. A Go test edit still selects no script test and needs none, since no claim reads one.
- **Real runs, by the reviewer, on made-up edits:** the claim-breaking edit failed at the script tests after 81 s. A print-only edit of `physical/lace.go` passed in 1,128 s, with the script tests done at 139 s and the thumbnails at 386 s.

**Runs.** `combined.test.mjs` puts #937's own commit, live CI run and Go record through today's runner, with stand-ins for the commands.

| At the same time                                                  | Result                                                                                   |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Chromium pending, and a record edit's target has no native result | Fails at Go; hands nothing to CI                                                         |
| CI proved every file, and an "exempt" target still ran under race | Fails at Go; takes nothing                                                               |
| Chromium pending, and WebKit fails                                | Fails; hands nothing to CI                                                               |
| A changed exemption only skips natively                           | Passes, and is named as run nowhere                                                      |
| CI part-way (19:09:45)                                            | 130 files taken, 124 run here, none twice                                                |
| CI part-way, and one file leaves no result here                   | Fails and names it                                                                       |
| A failed shard and another shard's report missing                 | Only those files run here; the failure stays in the section, and the merge check refuses |
| WebKit has no runner                                              | Chromium is taken, WebKit still runs here, the merge check waits                         |
| One file added by hand                                            | It runs here for either role; 252 are left or taken                                      |
| Widened to full                                                   | Everything runs here                                                                     |
| `main` moved                                                      | No credit, before the run or before the merge                                            |
| An edit during the last stage, or after a pass                    | The run fails; the merge check refuses                                                   |
| Only the implementer's record exists                              | The merge check refuses                                                                  |

Every unit the plan owes was run, taken from CI or named pending, for both roles. Eight faults put in the runner were each caught. #923's 23 challenges to CI's evidence, on #916's runs, also still pass on today's code.

**Gap 2, closed here: a rule with no test.** With the runner's last look at the tree removed, every repository test still passed, so an edit during the last stages could have gone unnoticed if that line were lost. The rule itself works. `scripts/verify-change.test.mjs` now has the test.

## Time

Minutes. The rows are different pull requests, so read them as cases, not as an experiment.

|                                                   |                   #916 |    #931 |    #934 |             #937 |
| ------------------------------------------------- | ---------------------: | ------: | ------: | ---------------: |
| Rules in force                                    |                 before | + reuse | + reuse | + reuse, pending |
| Implementer's final run (observed)                |                   54.8 |    58.4 |    50.8 |         **10.3** |
| Its end to the open pull request (observed)       |                   10.6 |     7.2 |     0.6 |             14.7 |
| Last push to green CI (observed)                  |                   24.7 |    51.5 |    50.4 |            101.4 |
| …of it, after the last Chromium shard, for WebKit |                    6.3 |    30.5 |    29.8 |             80.1 |
| Reviewer's run (observed)                         |                   54.7 |    21.5 |    21.0 |             18.5 |
| Final run's start to merge readiness (observed)   |                    140 |     129 |     108 |              141 |
| Merge time saved by reuse (modeled)               | 28.1 if it had applied |     1.7 |     2.7 |                0 |
| …had WebKit found a runner at once (estimate)     |                   28.1 |    31.6 |    32.1 |             38.1 |

- **Approval times are not recorded publicly,** so the clock starts with the implementer's final run.
- **Savings that overlap are counted once.** Pending Chromium shortens the implementer's run. Reuse shortens the reviewer's, and only shows at merge when CI is not later still. For all three live uses CI was, because of WebKit.
- **The narrow route, run for real:** the reviewer's print-only edit took 18.8 minutes against 10.3 for #937's broad one. They are different changes, but the order is as expected.
- **Narrower plans and pending Chromium do not add up.** A narrowed print change runs its 52 files here, about 14 minutes, so it hands off _later_ than a broad one that leaves everything to CI. What it gains is a handoff with nothing pending, and a short fallback (14 minutes, not 48) when CI is unavailable. It also saves about 34 minutes under `--local`.

### WebKit's runner

Since 22 December (UTC), 12 pull request runs that no later push canceled wanted WebKit. In 8 of them the first attempt got no macOS runner. From 19 to 21 December it was 1 of 9. Each refusal costs about 15 minutes, and the rerun is automatic. This is GitHub's capacity, not a fault here. It now decides when a broad change can merge, and no local rule can shorten it. It belongs in #877's decision.

### The first live pending handoff, #937

- 253 Chromium files were left to CI and 1 ran here. The run took 620 s.
- **No Chromium failure was found after the handoff,** so this says nothing about what one costs.
- The review pushed two fixes 15 minutes after the pull request opened, which canceled the first CI run. Three of that run's 12 Chromium shards had passed and nine never finished. A canceled run credits nothing, so the files count only from the final head's run.
- The reviewer's run took 1,108 s, 527 of them reading CI, and took all 253 files. An earlier try stopped after 109 s in the thumbnail stage, for a cause never established.
- `--recheck` passed before the merge. The observation is live and complete with no miss: 8,484 selected and 609 omitted tests passed.

### Finding failures

Leaving Chromium to CI finds some failures later in the work, though sooner on the clock. Only #937 is live and it had none, so these are [#923's](https://github.com/iwvelando/tangent-garden/blob/research/923-implementer-ci/research/923/RESULTS.md) replay estimates from a small sample.

- **About one handoff in four** would reach the reviewer with a Chromium failure the author now fixes first: 3 of 13 pull requests, and the sample allows 5 to 54%.
- **From approval to seeing it:** 32 to 34 minutes at most in those three cases, against 53 to 56 when the author's run found it.
- **What it costs:** two of the three would have joined a push the reviewer made anyway. The third would have added about 22 minutes and the fix. If a fix takes a reviewer 10 minutes, that averages about 4 minutes a pull request, against about 46 saved.
- **Local runs still find first** anything in Go, WebKit, the script tests, the artwork or the builds. Gap 1 was the exception.

### Work here and in CI

None of these rules changes what CI runs. They move work off the local machine.

| Minutes                         |  #916 | #931 | #934 | #937 |
| ------------------------------- | ----: | ---: | ---: | ---: |
| Local, both final runs          | 109.5 | 80.0 | 71.8 | 28.8 |
| CI runner time, all runs        |   523 |  485 |  391 |  523 |
| …of it, runs canceled by a push |     0 |  204 |  121 |  234 |

- **Local** counts passing runs, and #931's, which stopped only to commit its pictures. The reviewer's share includes reading CI (8.8 to 15.2 minutes), when the machine is mostly idle. #937's reviewer also lost 1.8 minutes to a run that stopped.
- **Runner time** counts every job of every attempt that had a runner, start to end, and a job carried over by a rerun once (`runners.mjs`).
- **Three of the four lost 121 to 234 runner minutes** to runs a review push canceled. How much depends on how soon the push comes.
- **A refused WebKit job costs waiting, not runner time.** Its rerun repeats only that job and the short ones after it.

### Upkeep

- The planner, its policy and the runner grew from 3,380 to 7,223 lines, with their tests from 3,130 to 8,088.
- **A feature that gives a print a new caller must edit the policy, which takes the full route for both roles.** #935 did. Under today's rules that costs each role its whole Chromium run again, about 46 minutes. It also added a hand-run script, which needs a policy edit too.

## Both roles, from the guides alone

I followed the owner's prompts through `AGENTS.md`, the contributor and review guides and the review skill, and ran each role's command with `--dry-run` on eight changes.

- **Implementer:** one command. It names what it leaves to CI and why, or why not. The section lists pending files apart from what ran.
- **Reviewer:** the review guide, the skill and every follow-up exception agree that a pending handoff owes a run and `--recheck` on the final head, even with no edits.
- **CI:** the implementer never waits for it. The reviewer owns it from the first run.
- The guides say `verify-plan.test.mjs` fails when a claim stops holding, but not that a local run could miss it (gap 1). They now say every product change runs it. I found nothing else to correct. I know this work already, so this is weaker than a newcomer's test. #937's reviewer did follow the pending rule in practice.

## Each proposal

|                                | Outcome                            | Status                                                  |
| ------------------------------ | ---------------------------------- | ------------------------------------------------------- |
| #918 print changes             | Shipped                            | Works on made-up edits; no live case yet                |
| #919 race record               | Shipped                            | Live in #937, together with a relief change             |
| #920 reviewer reuse            | Shipped                            | Live in #931, #934 and #937: 753 files taken, none lost |
| #923 early draft               | Declined; pending Chromium adopted | –                                                       |
| #924 workshop settings         | Shipped                            | Works on made-up edits; no live case yet                |
| #925 results kept across a fix | Declined                           | Nothing shipped                                         |
| #930 pending Chromium          | Shipped                            | Live in #937                                            |
| #939 startup imports           | Shipped                            | Guards against a case `main` does not have              |

## For #877

- **Versions:** planner 6 `8a5989f9bf459917`; policy 7 `c35632dd5a68392d` on `main`, and policy 8 once this check's fix merges.
- **What a smaller remote run would bring back:** every Chromium file it stopped running returns to the reviewer's machine, and to the implementer's: up to 48 minutes each.
- **Known misses:** a waiting function that the page calls at startup (#939), and a plan of a fix alone when an earlier edit added the test (#925).
- **Stay broad:** the engine outside the prints, the worker outside print actions, the client, link decoding, shared styles, `main.tsx`, example registration, CI, the planner and anything unknown.
- **Still to see live:** a pull request narrowed by an `Engine:` or `Settings:` line, and a Chromium failure after a pending handoff.

## Not shown

- No live narrowed pull request, no failure after a pending handoff, and no live run with CI unavailable.
- The combined runs use stand-ins for the commands, and set aside one check: whether the running code is the base's, since #937 is older than planner 6.
- Four pull requests, three with the new rules, give cases, not rates.

**Decision, 24 December 2026:** the owner accepted #917 as met once the fix is merged. The cases not yet seen live stay with #877.

## For the owner to decide

1. **Accept #917 as met** once the fix for the two gaps is merged. The alternative is to keep it open until a narrowed pull request and a late failure have been seen live. I would leave those to #877, which already watches for them.
2. **Nothing else is needed here.** WebKit's runner wait and the cost of policy edits go to #877 as evidence, not as new assignments.
