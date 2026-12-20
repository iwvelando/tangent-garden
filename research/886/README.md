# #886 research evidence (not for merge)

The reproducible evidence behind the #886 outcome: what Go race instrumentation and the native pass prove, and what they repeat. Base revision: `d4002769`. This directory lives only on the research branch `claude/886-go-cost-audit`. #888 retires the branch once it has carried what it needs (see the outcome comment on #886).

The nested `go.mod` files keep these prototypes and fixtures out of the main module's `./...`.

## Contents

| Path | What it is |
|---|---|
| `ci/test-means.json` | Per-test native and race seconds, means over the 11 final-success PR runs 50204556706 … 50467751699 (from their `race-test-timings-<k>` artifacts, which expire after 30 days) |
| `ci/summary-1309-1331.json.gz` | `make verification-report RUNS=1309-1331 ARGS="--summary …"`; replay with `--from-summary` |
| `ci/placement-d4002769.json` | CI's native shard for each target at `d4002769`, from `model/placement.mjs`; matches run 50467751699 for all 2,491 targets |
| `ci/shards.mjs`, `ci/tests.mjs` | Aggregation over downloaded artifacts (`gh run download <id> -p 'race-test-timings-*'` into `art/<id>/`) |
| `model/model.mjs` | Candidate rules (C0–C3, coverage) replayed through `scripts/go-race.mjs`'s `packShards`/`shardSeconds`. C3 here splits the parallel group, so it is the record of a superseded model (finding F001). |
| `model/model2.mjs` | Grouped rule: a package's top-level parallel tests as one unit; committed or recent weights; new-race factor or unknown |
| `model/model3.mjs` | Stale, unknown and invalidated cases (new tests, whole-package fallback) |
| `model/placement.mjs` | Recomputes CI's native placement from `go test -list` and the durations file |
| `model/fp-analyze2.mjs` | Repeated-computation analysis (duplicates, per-binary potential, known unsafe, keyed-cache placement) |
| `fingerprint-instrumentation.diff` | Uncommitted instrumentation of 27 entry points that records an argument fingerprint, seconds and the calling test (`FP_OUT`) |
| `request-hidden-fields.diff` | A tool listing request fields JSON fingerprints can't see |
| `local/fp.tsv.gz` | The fingerprint record of one native pass (physical, engine, engine3, engine/shorten, engine4) |
| `local/local-timings.json` | `GOFLAGS=-count=1 RACE_TIMINGS=… make test-go` record (local arm64) |
| `local/coverage-elapsed.tsv` | Package elapsed seconds without coverage, with coverage, and without again |
| `local/compile.tsv` | Cold and warm `go test -c` and `-list` per mode |
| `race-witnesses.diff` | Fault fixtures behind build tags (`fault_unsync`, `fault_sync`, `fault_wggo`, `fault_afterfunc`, `race_zoetrope`) and the determinism witnesses |
| `race-exp/` | E4b: sampled shorten contours per architecture and build, with a summary |
| `classify/` | Concurrency classifier v1 (superseded: it missed a receiver collision) |
| `classify2/` | v2 research sizing aid with its fixtures, including the review counterexamples. Not a guard, and not shown to fail closed. |

## Replay (from the repository root at `d4002769`)

```sh
node research/886/model/model2.mjs "$PWD" committed 3.5        # also: recent, unknown, 5
node research/886/model/model3.mjs "$PWD"
node research/886/model/placement.mjs > /tmp/placement.json
gzip -dc research/886/local/fp.tsv.gz > /tmp/fp.tsv
node research/886/model/fp-analyze2.mjs /tmp/fp.tsv research/886/ci/placement-d4002769.json
(cd research/886/classify2 && go run . ../../.. && go run . fixtures)

# Fingerprints afresh, in a scratch worktree at d4002769:
git apply research/886/fingerprint-instrumentation.diff
FP_OUT=/tmp/fp.tsv go test -count=1 -json ./physical ./engine ./engine3 ./engine/shorten ./engine4 > /dev/null

# Race witnesses, in a scratch worktree at d4002769:
git apply research/886/race-witnesses.diff
GOFLAGS="-count=1 -tags=fault_unsync" node scripts/go-race.mjs --local --packages engine3     # E1: race pass fails
GOFLAGS="-count=1 -tags=fault_sync" node scripts/go-race.mjs --local --packages engine3       # E1c: clean
GOFLAGS="-count=1 -tags=fault_unsync" node scripts/go-race.mjs --local --packages physical    # E2: passes today (blind spot)
GOFLAGS="-count=1 -tags=fault_unsync,race_zoetrope" node scripts/go-race.mjs --local --packages physical  # E2b: race pass fails
go test -count=1 -tags fault_wggo -run '^TestBuildsStartNoGoroutine$' ./physical                # E3: guard passes
go test -count=1 -tags fault_wggo -race -run '^TestZZTwoBuilds$' ./physical                     # E3: race reported
for f in "" -cover -race; do GOARCH=amd64 go test -count=1 $f -run '^TestZZDeterminism$' -v ./engine/shorten ./physical; done  # E4b
```
