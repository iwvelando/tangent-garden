# #889 research: can incremental thumbnails reproduce a clean gallery?

The evidence, decision and limitations are in [RESULTS.md](RESULTS.md).

Nothing here merges. The branch keeps the experiment reproducible: a harness
that runs the production generator into a directory of its own, a
notebook-level incremental candidate built from the generator's own drawing
code, a byte-for-byte comparison, the scenario patches and seeded gallery
faults, the history replay and the local stage records the critical-path
model reads. The generator, planner and verification routes are unchanged.

## Tools

| File                                    | What it does                                                                                                                                                                                                                |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `generate.mjs OUT`                      | `buildThumbnails` from `scripts/build-thumbnails.mjs` in parallel mode (as `make verify-change` and `make pre-pr` run it), writing into `OUT` instead of `web/examples`, with each card's finishing time in `timings.json`. |
| `incremental.mjs BASE OUT NOTEBOOKS`    | The candidate: redraws the named notebooks with the generator's own `drawNotebook` and keeps the others' files and manifest entries from `BASE`, staged and swapped by `scripts/thumbnail-gallery.mjs`.                     |
| `compare.mjs A B`                       | Every path only in one gallery or with different bytes (SHA-256), the manifest's bytes, and its keys: only on one side, a different fingerprint, a different order.                                                         |
| `run-scenario.sh WT OUT NAME NOTEBOOKS` | Applies `scenarios/NAME.patch` in a worktree of the base, rebuilds, plans, runs the clean full oracle and the candidate, and compares both with the committed gallery and with each other.                                  |
| `run-faults.sh WT OUT FAULT...`         | Seeds a fault into the worktree's committed gallery, rebuilds and runs `tests/gallery.spec.ts` whole.                                                                                                                       |
| `replay-history.mjs FROM..TO OUT`       | Plans each first-parent commit against its parent with today's planner and lists the gallery files it changed.                                                                                                              |
| `classify-paths.mjs FROM..TO OUT`       | Plans each changed path of each commit on its own (`planChanges` on the commit's tree): full, shell, area or no artwork.                                                                                                    |
| `upper-bound.mjs paths.json OUT`        | The notebooks an optimistic, unsafe path-prefix selector would redraw, against the notebooks whose files each commit changed.                                                                                               |
| `run-interrupt.sh OUT SIGNAL SECONDS`   | Stops a full generation into a copy of the committed gallery and checks the copy, the staging directory and leftover browsers.                                                                                              |
| `collect.mjs SCRATCH`                   | Gathers the compact results below into `results/`.                                                                                                                                                                          |
| `local-stage-records.json`              | Stage offsets and wall times of the successful local `make pre-pr` and `make verify-change` runs that regenerated thumbnails (paths removed).                                                                               |

## Reproducing

From a checkout of the base commit:

```sh
npm ci && make build
node research/889/generate.mjs /tmp/889/a          # about 200 s
node research/889/compare.mjs web/examples /tmp/889/a

git worktree add --detach /tmp/889/wt <base>
ln -s "$PWD/node_modules" /tmp/889/wt/node_modules
(cd /tmp/889/wt && make build)
research/889/run-scenario.sh /tmp/889/wt /tmp/889/scen s2-renderer-3d 3d
research/889/run-faults.sh /tmp/889/wt /tmp/889/faults f4-corrupt-3d-card

base=$(git log --first-parent --format=%H origin/main | sed -n 150p)
node research/889/classify-paths.mjs "$base..origin/main" /tmp/889/paths.json
node research/889/upper-bound.mjs /tmp/889/paths.json /tmp/889/upper.json
```

## Results

`results/scenarios.json` (each scenario's plan, oracle and candidate comparisons and times), `results/faults.json`, `results/interrupts.json`, `results/timings.json` (per-notebook times of the determinism runs), `results/history-plans.json.gz` and `results/history-paths.json.gz` (the replay), and `results/upper-bound.json`. The full galleries themselves are not kept: each is reproduced byte for byte by `generate.mjs` on the same environment.

A full generation takes one Chromium for about 200 s; run one at a time and
not beside a browser suite. `run-faults.sh` serves its build on port 4191.
