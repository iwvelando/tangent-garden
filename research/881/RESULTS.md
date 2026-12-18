# #881 results: fault matrix, costs and recommendation

This file supersedes the first research checkpoint comment on #881. That
comment had wrong figures, two placements recommended against evidence a
technical review later found (F002, F004), and a handoff that ignored the
existing children #882–#885 (F003). Everything below can be reproduced from
this branch (`README.md`). Nothing here merges or changes verification policy.
The owner decides before any dependent delivery.

## Baseline

The baseline is Chromium only. It comes from `make verification-report RUNS=1300-1316`, whose
inventory is kept as `ci-means-1300-1316.json.gz`:

- **Inventory:** 242 spec files and 4,224 tests, with no retries recorded.
- **Means:** each is over the runs that recorded the test. 4,205 tests have 9 runs, 15 have 8, one has 7 and three have 5.
- **Totals:** a mean run costs 21,478 Chromium test-seconds across 12 shards, two workers each.
- **Not counted:** the WebKit job, the Go native and race shards, `check`, job setup, runner queue and the `observe` job.

**Most expensive checks.** The ten costliest tests take 7.1% of that time, and the fifty costliest take 17.8%. All ten are the bound loop, the per-example 3D walks and the 3D paired sweep. The table lists the top ten individually, with each multi-test check's full cost:

| CI s               | Test                                                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| 342                | `spatial-events` › the proved region holds every point with F ≤ c                                                               |
| 186                | `help-text` › every help in every 3D example opens on a short essentials line                                                   |
| 173                | `notebook-consistency` › each 3D example names itself above a shared construction title                                         |
| 129, 121, 115, 113 | `preset-study-3d-*` › examples … replace the whole study (the four costliest of its 12 tests; all 12 take 1,074 s)              |
| 116, 116           | `layout` › help text in paired fields moves neither neighbor, 3D at 1440 and 390 px (all 6 tests over 2D, 3D and 4D take 426 s) |
| 108                | `spatial-strokes` › the weight control offers every weight, and presets bring their own                                         |

**Setup shared or unique.**

- **3D walks.** The replacement, title and help walks each open every 3D example (171); the weight walk opens the 39 with a weight of their own. The replacement walk costs 6.28 CI s per example, with two pages and a link copy for each. The title walk costs 1.01 s per example and the 3D help walk 1.09 s; their cost is choosing and drawing the example. The weight walk costs 2.78 s per weighted example (39). Their own assertions are cheap: attaching all three to the replacement walk's settled page added 1.25% locally (the first prototype, 502.6 s against 496.4 s, measured side by side; the projections use this ratio). The corrected fold (F004) was measured only in an unpaired clean control: 15 tests, 175.7 s wall.
- **Paired sweep.** It costs its setups plus a click and measurement for every help of every visible pair after every setup. In the 3D sweep at 1440 px, the distinct-pair key skipped 278 pair visits and opened 70 helps.
- **Bound loop.** It has no page. Its cost is about 300,000 matcher calls inside the loop: 79.339 s against 0.014 s, measured in the same local run.

**Growth with presets.** Each new 3D example adds about 6.3 CI s to the replacement walk, plus 2.1 s to the title and help walks, and 2.8 s more when it has a weight. The 3D paired sweep visits a fixed list of examples, and the 2D one visits every 2D example.

**Critical path.** In runs 1300–1316, a Chromium shard finished last in 7 of 8 complete PR first attempts. The median elapsed time was 21.4 minutes, with Chromium's test step at 14.8 minutes. A saving shortens elapsed time only through the slowest shard. Otherwise it frees runner capacity.

## Fault-by-test matrix

D means detected and – means passed with the fault. Each patch is in `faults/` and each run in `results/`.

### 3D example walks (#884)

| Fault                     | Replacement walk               | Title walk          | Help walk (3D) | Weight walk | Folded walk                                                                  | Residual           | Representative walk      |
| ------------------------- | ------------------------------ | ------------------- | -------------- | ----------- | ---------------------------------------------------------------------------- | ------------------ | ------------------------ |
| `stale-cut`               | D (12/12)                      | –                   | –              | –           | D (12/12)                                                                    | –                  | D (6/6)                  |
| `stale-holds`             | D                              | –                   | –              | –           | D                                                                            | –                  | D                        |
| `stale-family`            | **timeout only** (180 s limit) | D (title assertion) | –              | –           | D (title assertion)                                                          | –                  | timeout only (predicate) |
| `title-transport`         | –                              | D                   | –              | –           | D                                                                            | –                  | –                        |
| `eyebrow-no-uppercase`    | not run                        | D                   | not run        | not run     | D after correction (examples 0–14 only), – before (F004, the reviewer's run) | D after correction | not run                  |
| `ride-help-untiered`      | –                              | –                   | D              | –           | D                                                                            | –                  | –                        |
| `weight-display-constant` | –                              | –                   | –              | D           | D                                                                            | D                  | –                        |
| `weight-onchange-dead`    | –                              | –                   | –              | –           | –                                                                            | D                  | –                        |
| `lens-default`            | –                              | –                   | –              | –           | –                                                                            | –                  | –                        |

- **Faults the walks miss.** Eight other tests catch `weight-onchange-dead`: `export-equivalence` ×4, `spatial-strokes` ×2, `spatial-cut` and `spatial-sight`. `spatial-projection-ui` and `study-link` catch `lens-default`.
- **A check that has to stay.** The replacement walk compares links, which read state rather than the control, so `weight-display-constant` passes it. The weight check must stay, attached to the visit.
- **F004, the eyebrow.**
  - **The miss:** the first fold compared the eyebrow case-insensitively with the preset data. It could not see the rendered casing, so removing `text-transform` escaped it, while the title walk caught it.
  - **The correction:** the eyebrow's `innerText` is now compared with the expected uppercase display, and the residual test checks one known literal as rendered.
  - **The check:** the corrected fold fails on that fault and passes the clean control. That control ran 15 tests: the whole folded walk, the residual test and the title walk.
- **Walk length.** The folded walk now runs to the last example by default, so new examples join it, as `walk()` does.

### Spatial bound loop (#882, pure)

| Fault                | Existing                | One assertion after the loop |
| -------------------- | ----------------------- | ---------------------------- |
| `bound-extent-short` | D                       | D                            |
| `bound-extent-loose` | D                       | D                            |
| `bound-box-short`    | D, plus 5 browser tests | D                            |

### Paired help layout (#885)

| Fault                                                                 | Existing sweep        | Distinct-pair sweep   |
| --------------------------------------------------------------------- | --------------------- | --------------------- |
| `pair-no-subgrid`                                                     | D (6/6)               | D (6/6)               |
| `pair-help-before-control` (the 3D weight and depth pair)             | D (3D at both widths) | D (3D at both widths) |
| `pair-cut-normal-before-control` (multi-plane cut normals only, F002) | D (3D at both widths) | **–**                 |

The F002 fault moves help around an input only while the cut has several planes. The pair's text stays the same, so a key built from it skips the very pair that moves. The distinct-pair sweep is declined.

### Scalar entry (#885): no saving

| Fault              | Refuses `t`, `x`, `a` | Refuses `a` |
| ------------------ | --------------------- | ----------- |
| `scalar-path-swap` | D                     | D           |
| `scalar-binds-t`   | D                     | –           |

Five Go tests in `engine/expr` also catch `scalar-binds-t`. The reduced test takes 6.2 s against 6.4 s for the existing one, because page setup dominates. The reduction is declined.

### Gallery split (#883)

| Fault                               | `gallery.spec.ts` whole                     | Split: the same test in its new file         |
| ----------------------------------- | ------------------------------------------- | -------------------------------------------- |
| `movie-end-short` (a decoded movie) | D: finite engraving reveal and window, once | D: the same 2, in `finite-engraving.spec.ts` |
| `thumbnail-stale`                   | D: the 3D gallery's current thumbnail       | D: the same test, still in `gallery.spec.ts` |

- **The split.** `split-gallery.mjs` makes three files: the gallery proper (30 tests), `atlas.spec.ts` (104) and `finite-engraving.spec.ts` (40). They hold the same 174 test titles. A reviewer verified the multiset independently.
- **Clean runs, test seconds against wall time.**
  - The whole file: 291.3 test-seconds in 293.3 s of wall time, on one worker.
  - Split: 292.9 test-seconds in 167.2 s of wall time, over three workers.
- **CI split of the file's 611 s:** the gallery proper takes 73, the atlas 325 and finite engraving 214.
- **Planner (`results/split-gallery/plan-compare.json`).**
  - An artwork-only change selects 20 files either way. Split, the gallery check is 73 s instead of 611 s.
  - Every product change tried selects every spec file, or 196 for escape-time. The split narrows none of those plans and drops nothing from them.
  - A helper change selected all three split files, because the mechanical split copied every import. A delivery would prune them.

## Costs and projection

`pack.py` gives two views, both scored with the measured means. A new file is packed at the mean of the known files, as `packShards` packs an unrecorded file.

| Case                                 | Runner s per run | Slowest shard as scheduled now | Slowest after a refresh |
| ------------------------------------ | ---------------- | ------------------------------ | ----------------------- |
| Measured means                       | 21,478           | 984                            | 897                     |
| Bound loop                           | 21,137           | 984                            | 884                     |
| Gallery split                        | 21,479           | 986                            | 900                     |
| 3D title, help and weight folded     | 21,041           | 974                            | 880                     |
| Representative walk (declined)       | 20,982           | 984                            | 876                     |
| Distinct-pair sweep (declined, F002) | 21,319           | 984                            | 890                     |
| **Bound, split and fold together**   | **20,701**       | **961**                        | **866**                 |

- **The packing port.** The TypeScript packer agrees with the port, at 903 s on the committed durations (`tests/x881-pack-check.spec.ts`).
- **Projections.** These scale the local ratio from runs made side by side onto CI means. The bound loop is projected at about 1 s, a budget above its measured 0.014 s. The residual checks are priced at 2.5 times their local cost. None of these prototypes has run on CI.
- **What changes.** The accepted set frees about 780 runner-seconds a run. As scheduled now, the slowest shard drops by about 23 s. Refreshing durations is not a delivery step: it follows `make schedule-report`'s own triggers (docs/contributing.md, **Schedule maintenance**).

## Recommendation by assignment

| Issue | Recommendation                                                                                                                                                            | Evidence it takes from here                                                                                                            | Still its own                                                                                                                                                         |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #882  | **Go**: one comparison per axis and story after the loop                                                                                                                  | 3 faults equal; matched cost 79.339 s against 0.014 s                                                                                  | Nonfinite, inclusive-boundary, empty-reduction, every-axis and excluded-extreme controls; a witness for each broken bound; related loops; guidance                    |
| #883  | **Go**, for targeted selection, not runner time                                                                                                                           | Responsibility map, the 174-title multiset, the planner comparison, movie-endpoint and thumbnail faults                                | An atlas adoption fault, a new unrecorded spec at full and affected scope, import pruning, guidance and generator consumers                                           |
| #884  | **Go**: attach the title (`innerText`), help-tier and weight checks to the replacement walk's settled visit. Keep the walk whole, with its edited-state comparison (#669) | The 3D matrix above, F004's miss and correction, the `stale-family` timeout distinction, the dead handler caught by the residual check | Share the title oracle rather than copy it. Seed stale camera flight, prior edited layer and previous-config export. 2D and 4D visits; diagnostics; durations under A |
| #885  | **Decline** both reductions tried. Keep the paired sweep and the scalar tests whole                                                                                       | The F002 counterexample; scalar's null result; the parser fault Go catches                                                             | Everything else: first paint, Show more, async ordering, validation ownership, independent runnability. Declining these reductions fulfills none of it                |

Neither the representative walk nor the distinct-pair sweep should be delivered without new evidence that covers the faults they missed. Both remain reproducible here.

## Recovery and #877

- **Branch.** `claude/881-browser-faults` keeps the prototypes, patches and results. Each of #882–#885 records what it carries forward. The last of them to merge, or #873 when it closes, retires the branch with the expected-SHA guard in **Remote branch cleanup**.
- **#877.** This research is local replay and isolated-mutation evidence. No Verify run of a pull request compared a plan here, so it is not a live observation.
