# Results: keep every check on every pull request

Evaluated on `main` at `5a38b74e` (planner 6 `8a5989f9bf459917`, policy 8 `2dfee57c3fab4794`), up to and including [run 51733529199](https://github.com/iwvelando/tangent-garden/actions/runs/51733529199) (#942).

**Recommendation: keep remote CI exhaustive for every class, and close #891 and #892 as not planned.** Local runs keep their narrower plans.

- **There is almost nothing to save where the work is.** 100 of the last 125 merged pull requests changed the app or the machinery. Had CI run only what their plans select, all 100 together would have finished about one minute sooner.
- **The rest is small.** The other 25 changed only documentation, tests, contributor tools or recorded durations. They would have finished 307 minutes sooner in a month, 197 of them where a merge was waiting.
- **Nothing shows that leaving browser checks out is safe for product changes.** No live product pull request has omitted one. No older failure tests it either: no product defect was found by a browser test on a plan with room to miss it.
- **Plans do miss things.** Three of 15 seeded faults got past the plan, one of them in a documentation-only change.
- **Documentation alone is the one exception I could defend,** as long as `check` still runs whole. It would release merges about an hour sooner in a month. I would still leave it, but this is the class where you might reasonably choose otherwise. Test changes would save more, and are harder to do safely; [the reasons are below](#why-not-test-changes).

**Decision, 25 December 2026:** the owner chose to keep every check for every class, to keep the observation running unattended, and to give each of the two findings below its own issue. #891 and #892 close as not planned.

## Decision for each class

| Class                                                           | Merges in 30 days |        Modeled saving, all of them | Evidence on omitted checks                                                                          | Recommendation                                            |
| --------------------------------------------------------------- | ----------------: | ---------------------------------: | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Full plans: CI, planner, toolchain, dependencies, unknown paths |                36 |                              0 min | Nothing is omitted                                                                                  | **Keep everything**                                       |
| Product changes                                                 |                64 |                              1 min | None live, and no real browser failure that tests it                                                | **Keep everything**                                       |
| …of these, a print or its workshop alone                        |                 2 |          under 5 min each, usually | No live case. One seeded startup fault missed                                                       | **Keep everything**                                       |
| Tests, with or without docs                                     |                 7 | 92 min, all where the merge waited | 12 omitted failures across the last four rows, all timing or test races. A seeded rename was missed | **Keep everything.** Needs the plan to choose files in CI |
| Contributor tools                                               |                 2 | 28 min, all where the merge waited | As above                                                                                            | **Keep everything**                                       |
| Recorded durations alone                                        |                 1 |     16 min, where the merge waited | As above                                                                                            | **Keep everything**                                       |
| Documentation alone                                             |                15 | 171 min, 61 where the merge waited | Site identical, but two script tests read a guide: a seeded edit was missed                         | **Keep everything.** The one exception to consider        |

## The window

From #896's first push (18 December) to run 51733529199. GitHub lists 49 pull request runs with 69 attempts, and the kept record has all 69.

| Attempts | Outcome                                                                                             |
| -------: | --------------------------------------------------------------------------------------------------- |
|       36 | Live and complete                                                                                   |
|       18 | Live and partial: WebKit got no macOS runner                                                        |
|       13 | Canceled by a later push. No job had failed before the cancel                                       |
|        2 | Observed but not live: 50227578088 (#897) and 50378659152, attempt 1 (GitHub refused the checkouts) |

- **Selected checks that failed in a live run: none. Omitted checks that failed: three,** in #902 (twice) and #913. They are two tests: one timed out (#903, given more time) and one had a race in the test (#914, fixed).
- **So since the planner began, CI has found no product defect.** That is good news about the work, and says nothing about what a narrower CI would miss.
- **The thousands of omitted checks that passed are not safety evidence.** They come from docs and test changes, and from Go and script tests in #931, #934, #937 and #942. Those four selected every Chromium file.
- **By planner revision:** `analyze.mjs window` prints the 54 live attempts by planner, policy and class. The three omitted failures came under planner 2. Planners 3 to 6 have had 30 live attempts with no failure at all, selected or omitted.
- **Reviewer expansions: none.** Every reviewer's local run that the index in #877 describes added nothing to the plan, and so did #942's. CI's own plans cannot see one and record it as unknown.
- **Not seen live:** a plan narrowed by an `Engine:` or `Settings:` line, a Chromium failure after a pending handoff, a review with CI unavailable, and a live observation of a failed `check`.

## Every real failure so far

The live record is short, so I read the logs of every failed pull request job since September: 287 jobs in 210 runs. Each run's own tested merge was rebuilt from the two commits its log names and planned with today's rules. These are replays, not live observations.

- **39 jobs name no test:** checkouts GitHub refused, stalled installs, time limits and three `check` failures. They are evidence neither way. Three runs with only such jobs could not be planned.
- **The rest name 268 failures of 162 different tests.** A Go test that fails in both passes counts twice.

| The plan                            | Failures | Selected | Omitted | Runs |
| ----------------------------------- | -------: | -------: | ------: | ---: |
| Full, or every file of that kind    |      238 |      238 |       0 |  171 |
| Product with room to miss: Go       |       10 |       10 |       0 |    5 |
| Product with room to miss: Chromium |        7 |        7 |       0 |    4 |
| Docs, tests, tools: Chromium        |       10 |        0 |      10 |    9 |
| Docs, tests, tools: WebKit          |        3 |        1 |       2 |    3 |

"Room to miss" means the plan omits at least 5% of that kind.

- **The first row could not have missed anything,** so it says nothing about exclusions.
- **The seven Chromium failures on product changes are not a trial of the rules.** The reviewer read them: all are waits or time limits, from four runs in the project's first weeks. One passed on a rerun, and the later pushes fixed tests. That leaves no real browser failure to judge by, so I give no miss rate.
- **Go did catch real faults** there, but it is selected by package. That says nothing about browser files.
- **All 12 omitted failures are timing or races in the tests.** Ten passed when the same tree ran again. The other two are #903's timeout, once on each of two pushes.
- **A narrower CI would have been quieter:** those 12 blocked changes that had nothing to do with them. It would also have found those test faults later, on some other change.

## What there is to save

**Plans.** Of the 64 product merges in 30 days, 62 select at least 95% of Chromium. An older tree can look broader than it was, because today's rules name files it lacks. So `bound.mjs` counts paths instead: 62 of the 64 also touch code outside the prints and their workshops, most often the worker (34), `cmd/wasm` (33), the client (26) or `main.tsx` (24). That is what a feature here usually is.

**When jobs end,** minutes from the push, first attempts in the window:

|                              | Median | 90th percentile |
| ---------------------------- | -----: | --------------: |
| `check`                      |    7.0 |             9.0 |
| Go                           |   15.2 |            19.1 |
| WebKit, when it got a runner |   15.5 |            21.7 |
| Chromium                     |   21.0 |            22.7 |

- **Go and WebKit limit the gain.** Compared within each attempt, dropping Chromium entirely would end the run a median 5.0 minutes sooner, and 9.5 at most (32 first attempts). Where WebKit ran, the median is 3.7. A print change would still run about 50 files, so it would gain less.
- **WebKit often decides alone.** 11 of the 26 first attempts that wanted it got no macOS runner. (50378659152 is left out: GitHub refused its checkouts.) A plan cannot help: all 64 product plans select WebKit.
- **Runner minutes are free** for this public repository, and jobs rarely wait: over 5 minutes in 1 of 55 attempts.

**The model.** Each merged pull request's own final run, with its jobs shortened to what its plan selects. `check` always runs whole.

|           |   n | Chromium by plan | Every job by plan | …where the merge came within 5 min of green |
| --------- | --: | ---------------: | ----------------: | ------------------------------------------: |
| Product   |  64 |                0 |                 1 |                                           1 |
| Full      |  36 |                0 |                 0 |                                           0 |
| Docs      |  15 |               64 |               171 |                                          61 |
| Tests     |   7 |               61 |                92 |                                          92 |
| Tools     |   2 |                5 |                28 |                                          28 |
| Durations |   1 |                3 |                16 |                                          16 |

It is an estimate: it repacks shards by today's recorded durations, and reads a merge within 5 minutes of green as one that was waiting.

**Against the first baseline** (#878, runs 1245 to 1300). A median run then took 21.7 minutes, and about 21 to 22 over these 30 days. Batches C and D cut the work inside it, but Chromium still finishes last at about the same time. The first actionable failure came a median 24.4 minutes after a pull request opened. I did not model what a smaller CI would do to that. For the plans that take every file it changes nothing, and there were no real failures in the window to measure.

## A correction: what a smaller CI sends back

#917, #923 and the index in #877 say that every Chromium file CI stops running returns to a local run, up to 48 minutes for each role. **That holds only if CI ran less than the plan selects.** A role owes its own plan and nothing else, so if CI follows the same plan, nothing comes back. The reviewer of this study raised it, and `settle` in `verify-reuse.mjs` agrees.

This removes one argument for keeping CI whole. The recommendation does not use it.

## What it would cost

- **Two assignments** (#891, #892). The six pieces of comparable work under #917 took 2.1 to 4.1 hours each from start to merge, and added 298 to 3,356 lines. Against 197 minutes a month, that is about two months to break even for docs, tests, tools and durations together, before any upkeep. Documentation alone would not need both; see below.
- **A second way through the only gate before production.** `verify` would have to tell a check left out on purpose from one that was lost. A merge deploys the build its pull request tested, so the deployed build would rest on the smaller run.
- **Mistakes would weigh more.** Today a wrong rule costs a late failure in CI. Then it could reach `main`. #939 and #941 each fixed a rule after it shipped, and #941's gap was visible only in CI.
- **Exhaustive CI is what makes the local savings safe.** The implementer's pending Chromium (#930) and the reviewer's reuse (#920) both rest on it.

## Seeded faults

Nineteen faults, one at a time, each planned and then run against a real build. The unedited tree passes every check used. A fault counts only if some check fails on it.

| Fault                                                        | Area                  | Plan, Chromium + WebKit | Result                                                                       |
| ------------------------------------------------------------ | --------------------- | ----------------------- | ---------------------------------------------------------------------------- |
| A crossing mesh is reported sound                            | Mesh validation       | 53 + 1                  | Caught, Go                                                                   |
| Landings numbered from zero                                  | Print code            | 53 + 1                  | Caught, Go and Chromium                                                      |
| 3MF triangles wound backward                                 | Exported files        | 53 + 1                  | Caught, Go                                                                   |
| The lace print's reply loses its triangles                   | Worker message        | 37 + 1                  | Caught                                                                       |
| A result loses its tracking                                  | Shared client         | all                     | Caught                                                                       |
| A link's default repeat changes                              | Links                 | all                     | Caught                                                                       |
| A stale solid can be downloaded                              | Controls, stale state | 56 + 1                  | Caught                                                                       |
| A late answer overwrites a newer edit                        | Stale async state     | all                     | Caught                                                                       |
| A video fixture cut short                                    | Fixtures              | 1 + 1                   | Caught, WebKit                                                               |
| A broken zip reader in a helper                              | Test helpers          | 21 + 0                  | Caught                                                                       |
| A picture cut short                                          | Thumbnails            | 20 + 0                  | Caught                                                                       |
| The landing fault among docs, styles and a spec              | Mixed change          | 74 + 1                  | Caught, Go                                                                   |
| **`sitemap.spec.ts` renamed**                                | Rename                | 3 + 0                   | **Missed.** `verify-plan.test.mjs` fails. Known since #941's review          |
| **A guide's sentence reworded**                              | Documentation         | none                    | **Missed.** `verify-observe.test.mjs` fails                                  |
| **A lace style, where the garden loads the lace at startup** | Startup call          | 74 + 1                  | **Missed.** `garden.spec.ts` fails; all 74 selected files pass (1,430 tests) |

- **Three of 15 got past the plan.** I went looking for them, so this is not a rate. Three of the 12 caught had plans that take every file, and could not have been missed.
- **`check` catches the first two misses today,** because CI runs it whole. Any narrower CI has to keep that.
- **The third needs a call `main` does not make.** #939 lists it as a limit. #925 found the same fault with a direct import, which planner 6 now sees.
- **Four faults are not scored,** because nothing I ran failed: a stale picture (no check compares pixels, as #889 found), a print job not disposed on leaving, and two edits to `Report.Valid()` in `physical/mesh.go`.
- **A missing base goes full,** in a shallow clone, in CI's mode there, and between unrelated histories.
- **Not repeated:** #881's and #873's gallery and walk faults, #918's three print faults and #924's nine settings faults. Their rules have been refined since.

## Why not test changes

They would save 92 minutes a month where merges waited, more than documentation's 61. `check` would catch the seeded rename, and the omitted failures were faults in the tests. I still keep them full, for these reasons:

- **They need the plan to run CI.** A documentation change can skip whole jobs with one line in a list. A changed spec still has to run, so CI would have to pick browser files from the plan, and prove afterward that each one ran. That is #891 and #892.
- **They lean on the planner reading the tests correctly.** Four of the seven also changed a shared helper, such as `journey-helpers.ts`, whose users the planner finds from imports and wording.
- **Seven merges is a small sample.**

## If you want the exception

Documentation alone could skip Go and Chromium the way it already skips WebKit, through the reviewed skip list in `scripts/webkit-relevance.mjs`.

- **What supports it:** no browser or Go test names a Markdown file outside `web/` and `public/` (by search). With all 26 such files replaced by one line, the built site is byte for byte the same once Go's commit stamp is off (`-buildvcs=false`). All 28 documentation merges had only the five test failures above.
- **What it must keep:** `check`, whole. With those files replaced, 402 of 404 script tests pass and two fail, because they read `docs/contributing.md`. `check` also makes the build a merge deploys.
- **What else it needs:** any other path, a missing base or an unknown runs everything, and `verify` names the skip.
- **What it gives:** about 7 minutes instead of 21 for some 15 pull requests a month. Six of those merges were waiting.
- **What it does to reuse:** nothing. A documentation plan owes no browser file, so neither role takes one from CI, and none would return to a local run. If the skip cannot be proved, CI runs everything, as now.
- **What it costs:** one small assignment instead of #891 and #892, whose audits and samples are for exclusions that can be wrong. #940 is the nearest in size (298 lines, 2.1 hours), so it would pay for itself in about two months.
- **Why I would still leave it:** the gain is small, and it puts a second way through the gate that every merge to production uses.

## What would change this

Look again if any of these holds for a month:

- Product pull requests with under half of Chromium are a quarter of product merges, and WebKit no longer finishes last.
- The modeled saving where merges wait passes 10 hours (`analyze.mjs time`).
- Runner minutes start to cost money, or jobs regularly wait for a runner.

## What happens to the observation

- **Keep it running, unattended.** `observe` takes 0.4 minutes and nobody waits for it. It now serves the local plan: an omitted check that fails for a real reason means a rule needs fixing.
- **Stop the hand-kept part:** the index in #877, its next collection check, and confirming the evidence branch after each merge. The branch keeps the record.
- **A real miss gets its own issue** against the planner.

## After you decide

Nothing here is done yet. I would do it all under #877 once you choose.

1. **Record the decision** in #877, #876, #891 and #892. If you keep everything, close #891 and #892 as not planned, with your reason.
2. **Update the guides that still call this open,** in one pull request: `AGENTS.md`, `docs/contributing.md` (Verification plan), `docs/reviewing.md`, the review skill, the project brief, and comments in `ci.yml`, `observations.yml` and `verify-observe.mjs`. The comments touch CI and the planner's files, so it takes the full route.
3. **Finish the joint guide review** that #876 asks for: follow the prompts and commands as a new implementer and a new reviewer would. Then close #877 and #876.
4. **Keep this evidence** at the tag `research/877-remote-decision` and remove the branch. The job logs expire; the tag keeps every name, time and outcome used here.

If you choose the documentation exception, #891 and #892 still close, and it gets one new assignment of its own.

## Found on the way

Neither is part of this decision, and I have changed nothing. Each needs a small issue of its own.

1. **A documentation-only change can fail in CI and nowhere else.** The Markdown rule plans no check, while two tests in `verify-observe.test.mjs` read `docs/contributing.md`. The rule should select that file when the guide changes.
2. **No `physical` test notices if `Report.Valid()` stops refusing a solid whose surfaces touch.** With that condition removed the whole package passes (525 s). Several prints use it for the required "Closed solid" check. I ran no other package or browser test on it.

## Not shown

- How often a narrowed product plan would miss a real defect. No live or replayed browser failure answers it.
- The replays use today's rules on older trees. Only callers and script tests a tree does not have were dropped from the rules, as in #917.
- Whether a failure was a product defect was read from what the next push changed, not by diagnosing each one.
- The times are this project's last 30 days. They are not a forecast.
