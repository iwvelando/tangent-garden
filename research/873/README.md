# #873 integrated check: Batch C before and after, on the same work

This is evidence for closing [X3] #873, not code to merge. The candidate it
checks is `claude/873-integrated-check` at `3047e457`. It checks the combined
result of #882–#885 (merged as `c7420e26`, `70e595fe`, `4c1ab478` and
`d4002769`) against the feature's acceptance criteria.

- **Before:** `2fede5c7`, `main` just before #900.
- **After:** `d4002769`, #905, the last child. Current `main` (`b0dc5f4f`) adds
  only Go test changes and #910's gallery checks.
- **Same application:** between `2fede5c7` and `b0dc5f4f` nothing under `web/`,
  `public/`, `cmd/` or non-test Go changed. Only tests, scripts and docs did, so
  one build serves both sides.

## 1. Local time, same work

`scripts/timing.sh` ran the Batch C spec files at both revisions from one
production build. It used the default local workers (4), with `--retries` left at
the configuration's default. The order was before, after, after, before, and then
a third before.

- **Before (12 files):** `gallery`, `help-text`, `layout`, `notebook-consistency`,
  `preset-study` and the three `preset-study-3d-*` files, `scalar-fields`,
  `spatial-event-catalog`, `spatial-events` and `spatial-strokes`.
- **After (20 files):** the same 12 plus their successors: `atlas`,
  `finite-engraving`, `layout-pairs-2d/3d/4d` and `scalar-fields-3d/4d/relief`.

| Sample   | Tests | Status     | Test-seconds | Wall s | Bound | Gallery | Walks | Layout and scalar |
| -------- | ----- | ---------- | ------------ | ------ | ----- | ------- | ----- | ----------------- |
| before-1 | 413   | all passed | 2,196        | 632    | 313   | 308     | 976   | 599               |
| after-1  | 419   | all passed | 1,876        | 504    | 145   | 303     | 818   | 610               |
| after-2  | 419   | all passed | 1,871        | 504    | 145   | 302     | 816   | 608               |
| before-2 | 413   | all passed | 2,176        | 624    | 315   | 306     | 960   | 595               |
| before-3 | 413   | all passed | 2,191        | 623    | 300   | 310     | 984   | 598               |

- **Excluded sample:** before-1 is excluded for timing interference. The clean
  "before" samples are before-2 and before-3.
- **Result:** about 310 fewer test-seconds (−14%) and about 120 s less wall
  time (−19%).
- **Where it comes from:** the bound loop (#882, about −160 s) and the folded
  walks (#884, about −155 s).
- **No time saved, as intended:** the gallery split (#883) is about selection,
  not time, and #885's grouping plus its 7 new tests added about 10 s.

## 2. CI: total runner time and slowest jobs

The PR runs on each side were read with `make verification-report`. Compact
summaries are in `ci/` and can be replayed after the timing artifacts expire:
`make verification-report ARGS="--from-summary research/873/ci/runs-1331-1338.json.gz"`.
A summary keeps every spec file's mean and only the costliest 100 tests, so the
per-file figures below can be recovered and per-test ones cannot.

There are two cohorts, and they measure different things:

- **Job medians (table below):** completed pull request first attempts.
  - Before: runs 1304, 1307, 1309, 1312 and 1316 (`ci/schedule-runs-before.txt`).
  - After: runs 1331, 1334, 1336 and 1338, which include all four children. Run
    1338 also carries #910's gallery checks.
- **Spec file means:** every run in each range that recorded the file, pushes to
  `main` included. That is 10 runs per file in 1300–1318 and 4 in 1331–1338.

| Median of completed PR first attempts      | Before (5 runs) | After (4 runs) |
| ------------------------------------------ | --------------- | -------------- |
| Chromium runner seconds (12 jobs)          | 11,965          | 11,262         |
| Chromium test-step seconds (12 jobs)       | 10,863          | 10,176         |
| Slowest Chromium job, s                    | 1,260           | 1,236          |
| Slowest Chromium test step, s              | 1,161           | 1,135          |
| Run elapsed, s                             | 1,283           | 1,262          |
| Chromium shard that finished last, of runs | 4 of 5          | 4 of 4         |

- **Runner-seconds:** the Chromium jobs' runner time fell about 700 s (job
  medians). The whole run's runner time fell from 18,495 to 15,866 s, but most
  of that is Go's, since #906 and #908 merged between the cohorts.
- **Test-seconds:** `python3 -I research/873/scripts/ci-attribution.py research/873/ci`
  reads the spec file means.
  - Batch C's files (the 12 and 20 above) went from 4,435 to 3,366
    test-seconds a run.
  - The 230 other files, which Batch C did not change, went from 17,272 to
    16,531 (−4.29%), which is runner drift between the cohorts.
  - At the after cohort's speed, Batch C saves an estimated 878 test-seconds a
    run (1,069 unadjusted). The estimate assumes Batch C's files drifted as the
    others did.
  - #881's projection of about 780 is comparable: it also summed per-test means
    (test-seconds), though its results call them runner-seconds.
  - Test-seconds add each test's own time; with two workers per shard they are
    not runner-seconds.
- **Slowest predicted shard:** `make schedule-report` at each side's own
  revision and durations (`ci/schedule-*.txt`), over the job-median cohorts.
  - Before: 16.1 min as scheduled and 14.9 after a refresh, or 23.0 and 21.3 min
    on a slow runner with setup.
  - After: 15.7 and 13.9 min, or 22.5 and 20.0.
  - #881 projected 984 → 961 s as scheduled (−23 s). The measured change is
    −0.4 min.
- **Maintenance:** the after report's recommendation is ordinary maintenance
  (imbalance, about 111 s to gain from a refresh), not a margin or a timeout.
- **Uncertainty:** the samples are small (5 and 4 runs for the jobs, 10 and 4
  for the means). Shared runners vary by several percent between days, as the
  4.29% drift in unchanged files shows.

## 3. Inventory and focused selection

Lists from `npx playwright test --list` are in `inventory/`, with line numbers
dropped. `--list` attributes the replacement walk's generated tests to
`tests/preset-study.ts`, so it names 240 and 248 source files. The Chromium
project runs 242 spec files before and 250 after: every `tests/*.spec.ts` but
`webkit.spec.ts` (243 and 251 on disk), as CI's suite roots show.

- **Chromium:** 4,224 tests before, and 4,230 after (the same at `d4002769`,
  `b0dc5f4f` and the candidate, which adds assertions but no tests). Matched by project and
  title:
  - **Moved:** 104 and 40 from `gallery` to `atlas` and `finite-engraving`; 2
    each from `layout` to `layout-pairs-2d`, `-3d` and `-4d`; 24, 11 and 4 from
    `scalar-fields` to `-3d`, `-4d` and `-relief`.
  - **Titles removed (4):** the 2D, 3D and 4D help walks (`help-text`) and the 3D
    title walk (`notebook-consistency`). #900 folded these into each notebook's
    `observe` on the replacement walk.
  - **Titles added (10):**
    - #882's two proved-region witnesses.
    - #885's six error-placement tests and one stale-evaluation test.
    - The 3D title walk's residual, "3D examples name themselves distinctly, and
      an edit names your own exploration".
  - **Kept:** the 3D weight walk kept its title and became its control journey.
- **WebKit:** 172 tests, identical.
- **Planner:** `planner/probes.txt` comes from `scripts/planner-probes.sh` on the
  candidate, with one-line edits.
  - Each Batch C helper selects its own family and `detail.spec.ts`, which every
    such probe selected. The full sets are listed.
    - `tests/proved-region.ts` selects the two bound files.
    - `tests/pair-sweep.ts` selects the three sweeps and `layout`.
    - `tests/scalar-field-helpers.ts` selects the 2D, 3D and 4D scalar files,
      the ones that import it.
  - Among the 20 Batch C files, `web/spatial/CutPanel.tsx` and `SightPanel.tsx`
    select 16 (228 Chromium files in all). These include the 3D sweep but not
    the 2D or 4D sweeps, and not the 2D or relief scalar files.
  - An artwork-only change selects 20 files. Among them is `gallery.spec.ts`,
    but not `atlas` or `finite-engraving`.
  - `web/export-quality.ts` and `web/spatial/story.ts` select all 250.

## 4. Negative controls on the merged suite

`scripts/faults.sh` replays seeded faults on the candidate, `3047e457`. That is
`main` (`b0dc5f4f`) plus the card check in section 5, which adds assertions but
no tests.

- **Scope:** 23 faults and a clean control (`none`).
- **Patches:** #881's 19 are on tag `research/881-browser-faults` under
  `research/881/faults/`. Section 5's four are in `faults/patches-new/`.
- **Each fault in turn:** the script applies its patch, rebuilds and runs the
  spec files where its checks now live with `--retries=0`. It then reverses
  that patch alone.
  - It rebuilds the site (`npm run build:site`), or the WASM engine as well
    (`npm run build`) for a Go patch.
  - The Go fault, `scalar-binds-t`, runs last and is followed by a clean full
    build, so no other fault runs on its engine.
  - A failed apply, build or reversal stops the replay.
- **Walk faults:** the 3D walks run with `-x`, so a walk fault stops at its first
  failure and leaves the rest interrupted or not run.
- **Records:**
  - `faults/results.tsv` gives each fault's build and test exit codes and how
    many listed tests passed, failed, timed out, were interrupted or never ran.
  - `faults/<fault>.tsv` gives each test's status, duration and first message
    line.
  - `faults/scalar-binds-t-go.txt` is the Go package's result.

A first replay, on `b0dc5f4f`, ran the Go fault before nine others. Those nine
then ran on its engine, because `build:site` reuses the engine the full build
left. That replay was discarded. Its detections matched this one fault for
fault.

| Fault                             | Listed | Passed | Failed | Interrupted | Not run | Caught by                                                                                                                           |
| --------------------------------- | ------ | ------ | ------ | ----------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| none (clean control)              | 443    | 443    | 0      | 0           | 0       | –                                                                                                                                   |
| bound-extent-short                | 36     | 34     | 2      | 0           | 0       | `spatial-events`: proved region, and the lattice witness                                                                            |
| bound-extent-loose                | 36     | 34     | 2      | 0           | 0       | the same two                                                                                                                        |
| bound-box-short                   | 36     | 29     | 7      | 0           | 0       | proved region (box xMax), the story-eligibility check and 5 story journeys                                                          |
| weight-onchange-dead              | 96     | 87     | 9      | 0           | 0       | `spatial-strokes` ×3 (the weight control journey among them), `export-equivalence` ×4, `spatial-cut`, `spatial-sight`               |
| lens-default                      | 145    | 143    | 2      | 0           | 0       | `spatial-projection-ui` and `study-link`                                                                                            |
| pair-no-subgrid                   | 6      | 0      | 6      | 0           | 0       | all six paired-help sweeps (2D, 3D and 4D at 1440 and 390 px)                                                                       |
| pair-help-before-control          | 2      | 0      | 2      | 0           | 0       | the 3D sweep at both widths                                                                                                         |
| pair-cut-normal-before-control    | 2      | 0      | 2      | 0           | 0       | the 3D sweep at both widths, on the three-plane cut (the fault #881's distinct-pair sweep missed)                                   |
| scalar-path-swap                  | 26     | 25     | 1      | 0           | 0       | `scalar-fields-3d`: implicit fields                                                                                                 |
| movie-end-short                   | 40     | 38     | 2      | 0           | 0       | `finite-engraving`: reveal and window movies                                                                                        |
| thumbnail-stale                   | 30     | 29     | 1      | 0           | 0       | `gallery`: the 3D current-thumbnail test (readiness)                                                                                |
| stale-cut                         | 12     | 0      | 1      | 2           | 9       | 3D walk, link comparison at example 0                                                                                               |
| stale-holds                       | 12     | 10     | 1      | 0           | 1       | 3D walk, link comparison (`holds`), examples 150–164                                                                                |
| stale-family                      | 12     | 11     | 1      | 0           | 0       | 3D walk, `observe` title at example 166. The chunk 165–170 still reached its 180 s limit, as #900 recorded                          |
| title-transport                   | 24     | 18     | 1      | 2           | 3       | 3D walk, `observe` title at example 144                                                                                             |
| eyebrow-no-uppercase              | 12     | 0      | 1      | 2           | 9       | 3D walk, `observe` eyebrow as rendered at example 0                                                                                 |
| ride-help-untiered                | 12     | 1      | 1      | 2           | 8       | 3D walk, `observe` help tiers at example 63 (53 words)                                                                              |
| weight-display-constant           | 12     | 4      | 1      | 2           | 5       | 3D walk, `observe` weight at example 76                                                                                             |
| scalar-binds-t                    | 78     | 33     | 45     | 0           | 0       | `engine/expr` (Go), plus 45 browser scalar tests across the 2D, 3D, 4D and relief files, each waiting for a refusal that never came |
| swap-planar, -spatial, -tesseract | 30     | 29     | 1      | 0           | 0       | `gallery`: that notebook's current-thumbnail test, card names (section 5)                                                           |
| shown-first-in-family             | 30     | 27     | 3      | 0           | 0       | `gallery`: all three current-thumbnail tests, the visible titles (section 5)                                                        |

No test ended with Playwright's `timedOut` status. stale-family's walk chunk did
reach its own 180 s limit, as the table says. Every fault #881 recorded as caught by the retained or
folded checks is still caught, by the assertion expected, in the file it moved
to.

## 5. A fault #881 did not seed: cards that swap names

The independent review seeded a new fault. Two whole entries of
`spatialExamples` were swapped (8 and 11), so the card named "Half-turns around a
helix" opened "Inverted perpendiculars" and the other way round.

- **Before #884:** the 3D title walk at `2fede5c7` chose cards by name, and it
  caught the swap.
- **After #884:** the walk chooses by `data-example` number. On `main`, the
  current-thumbnail gallery test, the title residual, the replacement walk and
  the weight journey all passed with the swap.

The fix is on the candidate. On a visit the current-thumbnail test already makes,
one `evaluateAll` reads every curve card's number, visible title
(`.example-card-title`), `aria-label` and `data-example-title`. Ordered by
number, each must equal the preset arrays' own names, in 2D, 3D and 4D. The test
takes the expected names from `presets`, `spatialPresets` and `tesseractPresets`,
not from the example list a swap edits.

- **Swap patches (`swap-planar`, `swap-spatial`, `swap-tesseract`):** entries 8
  and 11 of each notebook's list are swapped.
- **`shown-first-in-family`:** every card shows its family's first title while
  its label and data keep their own.
- **On `main`:** `faults/card-swap/main-swap-*.tsv` holds the three swaps run
  against main's current-thumbnail tests, and all three passed.
- **On the candidate:** each swap fails that notebook's test with "each card's
  shown title, by the example it opens" and a diff naming both titles. The
  visible-title mutant fails all three tests (section 4). The clean control's
  `gallery.spec.ts` passed whole.

## Reproducing

Run no other browser work at the same time. Each command runs in disposable
worktrees with `node_modules` available.

- **Timing:** `S=<scratch> research/873/scripts/timing.sh`. It needs worktrees
  `$S/wt-before` (`2fede5c7`) and `$S/wt-after` (`d4002769`), each holding the
  same `dist/` from one `npm run build`.
- **Faults:** `WT=<worktree at 3047e457> P=<patch dir> OUT=<results dir>
research/873/scripts/faults.sh [fault ...]`. The patch directory holds #881's
  patches and `faults/patches-new/`. The script refuses a worktree with edits.
- **Planner:** `research/873/scripts/planner-probes.sh`, run from a worktree at
  the candidate.
- **CI:** `python3 -I research/873/scripts/ci-attribution.py research/873/ci`,
  and `make verification-report ARGS="--from-summary <summary>"`.
