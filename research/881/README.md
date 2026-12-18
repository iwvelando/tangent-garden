# #881 research: browser checks ranked by the faults they detect

The matrix, costs and recommendation are in [RESULTS.md](RESULTS.md).

Nothing here merges. The branch keeps the experiment reproducible: the
candidate placements as `tests/x881-*` files beside the existing specs, the
seeded faults as patches, and the runner, splitter, planner comparison and
packing projection that produced the matrix in the issue.

## Running one fault

```sh
npm run build
node research/881/run.mjs --fault <name> [--build] [--grep <pattern>] -- <spec files>
```

The runner applies `research/881/faults/<name>.patch`, rebuilds when `--build`
is given (a fault under `web/` needs it, since Playwright tests `dist/`), runs
the specs with `--retries=0` and Playwright's JSON reporter, reverses the
patch whatever happened, and writes `research/881/results/<name>--<time>.json`
with every test's status and duration. `--fault none` measures the clean tree.
Rebuild after a faulted run before running anything else (`npm run build`).
`python3 research/881/summarize.py <result.json>` sums a 3D-walk result by
candidate.

The 3D walks are run with the specs in `walk-specs.txt` and the pattern in
`walk-grep.txt`.

## Faults

| Patch                            | Fault                                                                 | Realistic story                                               |
| -------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------- |
| `bound-extent-short`             | The two drops' proved x extent is 5% short                            | A derivation slip in `web/spatial/story.ts`                   |
| `bound-extent-loose`             | The handle's z extent is 20% loose                                    | A bound that holds but no longer reaches the solid            |
| `bound-box-short`                | The two drops' story box stops inside the solid                       | Tightening a preset's box for a closer frame                  |
| `stale-cut`                      | A 3D example without a cut keeps the reader's cut                     | "Keep the reader's cut unless the example brings one"         |
| `stale-holds`                    | The animation panel keeps `holds` from the study before               | Restoring only the fields a study sets                        |
| `stale-family`                   | A 3D example without a family keeps the previous one                  | The same, in `openStudy`                                      |
| `title-transport`                | Transport examples are titled as plain geodesic threads               | A branch lost when reordering the title chain                 |
| `ride-help-untiered`             | The ride camera's help is one long paragraph                          | Joining two tiers by hand instead of `tiered`                 |
| `weight-display-constant`        | The Weight select shows "regular" whatever the study holds            | A control bound to a default instead of state                 |
| `weight-onchange-dead`           | Choosing a weight changes nothing                                     | A control whose handler was dropped                           |
| `lens-default`                   | An example without a lens angle opens 10° wider than the default      | A wrong default in `presetStudy`                              |
| `pair-no-subgrid`                | Paired fields no longer share rows                                    | A layout refactor of `.pair > .field`                         |
| `pair-help-before-control`       | One paired field opens its help above its control                     | Using `helpBeforeControl` inside a pair                       |
| `scalar-path-swap`               | An implicit box field writes the wrong bound                          | A copied `path` left unchanged                                |
| `scalar-binds-t`                 | The Go scalar parser binds `t`                                        | A variable map passed where `nil` belongs                     |
| `movie-end-short`                | A non-cycling movie's last frame stops one frame short of its end     | An off-by-one in `exportTiming`                               |
| `thumbnail-stale`                | One 3D thumbnail's recorded fingerprint no longer matches its example | A preset edited without regenerating its thumbnail            |
| `eyebrow-no-uppercase`           | The example's eyebrow is no longer shown in capitals                  | A stylesheet edit to `.eyebrow` (F004)                        |
| `pair-cut-normal-before-control` | A multi-plane cut's normal fields open their help above the control   | `helpBeforeControl` set only while several planes show (F002) |

## Candidates

- `tests/x881-spatial-bound.spec.ts`: the spatial bound loop with one
  assertion after the lattice instead of three per point.
- `research/881/split-gallery.mjs`: `gallery.spec.ts` split into the gallery
  proper, `atlas.spec.ts` and `finite-engraving.spec.ts`, every test unchanged.
  `research/881/plan-compare.mjs` plans representative changes against the
  file whole and split.
- `tests/x881-walk.ts`, `tests/x881-folded-*.spec.ts`: the 3D replacement walk
  whose plain page also checks each example's title, helps and weight.
  `tests/x881-residual.spec.ts` keeps what the title and weight walks check
  once, outside the per-example loop.
- `tests/x881-representatives-*.spec.ts`: the replacement walk over one example
  of each shape (`tests/x881-signatures.ts`), the alternative to keeping it
  whole.
- `tests/x881-layout.spec.ts`: the paired-help sweep with the same setups,
  opening each distinct pair's helps once per test. Declined: it misses
  `pair-cut-normal-before-control`.
- `tests/x881-scalar.spec.ts`: one scalar-entry test as it stands and with one
  refused variable instead of three.
- `research/881/pack.py`: the twelve Chromium shards predicted from a
  verification report's measured means, before and after each proposal, packed
  by each case's own means (after a refresh) or, with `--as-scheduled`, by the
  committed durations as CI packs them now:
  `python3 research/881/pack.py research/881/ci-means-1300-1316.json.gz research/881/proposals.json --check tests/test-durations.json`.
  `tests/x881-pack-check.spec.ts` prints the TypeScript packer's prediction for
  the committed durations (903 s), which the port reproduces.

## Results

`research/881/results/` holds each run's JSON, named by fault and start time;
`none` is a clean run. A fault run twice was run once against its candidate
tests and once against wider existing specs. `results/split-gallery/` holds
the runs in a checkout with `split-gallery.mjs` applied, and
`plan-compare.json`, the planner's selections whole and split. The CI means
behind every projection are `ci-means-1300-1316.json.gz`, the inventory of
`make verification-report RUNS=1300-1316`.
