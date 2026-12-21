# #889 research: can incremental thumbnails reproduce a clean gallery?

The evidence, decision and limitations are in [RESULTS.md](RESULTS.md).

Nothing here merges. The branch keeps the experiment reproducible: a harness
that runs the production generator into a directory of its own, a
notebook-level incremental candidate built from the generator's own drawing
code, a byte-for-byte comparison, the scenario patches and seeded gallery
faults, the history replay and the local stage records the critical-path
model reads. The generator, planner and verification routes are unchanged.

## Tools

| File                                    | What it does                                                                                                                                                                                                                                                                          |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `generate.mjs OUT`                      | `buildThumbnails` from `scripts/build-thumbnails.mjs` in parallel mode (as `make verify-change` and `make pre-pr` run it), writing into `OUT` instead of `web/examples`, with each card's finishing time in `timings.json`.                                                           |
| `incremental.mjs BASE OUT NOTEBOOKS`    | The candidate: redraws the named notebooks with the generator's own `drawNotebook` and keeps the others' files and manifest entries from `BASE`, staged and swapped by `scripts/thumbnail-gallery.mjs`.                                                                               |
| `compare.mjs A B`                       | Every path only in one gallery or with different bytes (SHA-256), the manifest's bytes, and its keys: only on one side, a different fingerprint, a different order.                                                                                                                   |
| `run-scenario.sh WT OUT NAME NOTEBOOKS` | Applies `scenarios/NAME.patch` in a worktree of the base, rebuilds, plans, runs the clean full oracle and the candidate, and compares both with the committed gallery and with each other.                                                                                            |
| `run-faults.sh WT OUT FAULT...`         | Seeds a fault into the worktree's committed gallery, rebuilds and runs `tests/gallery.spec.ts` whole.                                                                                                                                                                                 |
| `replay-history.mjs FROM..TO OUT`       | Plans each first-parent commit against its parent with today's planner and lists the gallery files it changed.                                                                                                                                                                        |
| `classify-paths.mjs FROM..TO OUT`       | Plans each changed path of each commit on its own (`planChanges` on the commit's tree): full, shell, area or no artwork.                                                                                                                                                              |
| `upper-bound.mjs paths.json OUT`        | The notebooks an optimistic, unsafe path-prefix selector would redraw, against the notebooks whose files each commit changed.                                                                                                                                                         |
| `run-interrupt.sh OUT SIGNAL SECONDS`   | Stops a full generation into a copy of the committed gallery and checks the copy, the staging directory and leftover browsers; then regenerates into it and counts recovery only when that run exits 0 and redraws every card. `GENERATOR` names a stand-in, for testing the harness. |
| `collect.mjs SCRATCH`                   | Gathers the compact results below into `results/`.                                                                                                                                                                                                                                    |
| `worktree-guard.sh`                     | Sourced by the two scripts above: refuses a missing, main, dirty or wrongly based worktree and an existing output directory, clears the caller's test selection, and builds afresh with the engine's checksum.                                                                        |
| `seed-base.sh GALLERY OUT`              | A faulted copy of a gallery for the candidate to start from.                                                                                                                                                                                                                          |
| `swap-kill.mjs SCRATCH`                 | The production `generateGallery` over a tiny gallery, exiting before or throwing from each rename of the swap.                                                                                                                                                                        |
| `count-cards.mjs`                       | The built gallery's cards by kind in each notebook.                                                                                                                                                                                                                                   |
| `critical-path.mjs`                     | The thumbnail stage's place on the critical path of each recorded local run.                                                                                                                                                                                                          |
| `local-stage-records.json`              | Stage offsets and wall times of the successful local `make pre-pr` and `make verify-change` runs that regenerated thumbnails (paths removed).                                                                                                                                         |

## Reproducing

The harness lives only on this research branch; the base it measures is `4cc7ba4f`. Work from a checkout of this branch, whose application files are the base's, and run the scenarios and faults in a disposable worktree of the base. The scenario and fault scripts refuse anything else (`worktree-guard.sh`: a clean, linked worktree detached at `4cc7ba4f`, and output directories that do not exist yet), build the engine and site afresh for every case, and undo only their own changes.

```sh
git switch claude/889-incremental-thumbnails
npm ci && make build
node research/889/generate.mjs /tmp/889/a          # about 200 s, one Chromium
node research/889/compare.mjs web/examples /tmp/889/a

git worktree add --detach /tmp/889/wt 4cc7ba4f
ln -s "$PWD/node_modules" /tmp/889/wt/node_modules
research/889/run-scenario.sh /tmp/889/wt /tmp/889/s2 s2-renderer-3d 3d
research/889/run-faults.sh /tmp/889/wt /tmp/889/faults f4-corrupt-3d-card f11-spurious-3d-svg f13-loom-delete

research/889/seed-base.sh web/examples /tmp/889/seeded
node research/889/incremental.mjs /tmp/889/seeded /tmp/889/kept ""
node research/889/compare.mjs web/examples /tmp/889/kept

research/889/run-interrupt.sh /tmp/889/int KILL 40
node research/889/swap-kill.mjs /tmp/889/swap      # no browser, seconds
node research/889/count-cards.mjs
node research/889/critical-path.mjs

node research/889/classify-paths.mjs 0e556440..4cc7ba4f /tmp/889/paths.json   # about 6 min, no browser
node research/889/upper-bound.mjs /tmp/889/paths.json /tmp/889/upper.json
```

A full generation takes one Chromium for about 200 s; run one at a time and not beside a browser suite. `run-faults.sh` serves its build on port 4191. `compare.mjs` exits 0 when the galleries are identical, 1 when they differ and 2 when either side holds no gallery.

## Results

`results/scenarios.json` (each scenario's plan, oracle and candidate comparisons and times), `results/faults.json`, `results/interrupts.json`, `results/kept.json`, `results/stale-build.json`, `results/planner-probes.json`, `results/swap.json`, `results/guards.txt` (the scripts' refusals), `results/timings.json` (per-notebook times of the determinism runs), `results/history-plans.json.gz` and `results/history-paths.json.gz` (the replay), and `results/upper-bound.json`. The full galleries themselves are not kept: each is reproduced byte for byte by `generate.mjs` on the same environment.
