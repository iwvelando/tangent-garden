#!/bin/bash
# Replay seeded faults against the checks where they now live.
#
#   S=<scratch> WT=<worktree at the tested revision> P=<patch dir> OUT=<results dir> \
#     faults.sh [fault ...]
#
# WT must be a disposable worktree with node_modules available and no edits:
# the script refuses to start otherwise. For each fault it applies the patch,
# rebuilds (the WASM engine too when the patch touches Go), runs the fault's
# spec files with --retries=0 and reverses that patch alone. A Go fault
# always ends with a clean full build, so no later fault runs on its engine.
# A failed apply, build or reversal stops the replay. results.tsv records,
# per fault, the build and test exit codes and how many of the listed tests
# passed, failed, timed out, were interrupted, or never ran (-x stops a walk
# at its first failure).
set -u
: "${WT:?worktree}" "${P:?patch directory}" "${OUT:?results directory}"
mkdir -p "$OUT"
cd "$WT" || exit 1
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "faults.sh: $WT has edits; use a clean, disposable worktree" >&2
  exit 1
fi
active=""
cleanup() { [ -n "$active" ] && git apply -R "$P/$active.patch" && active=""; }
trap cleanup EXIT

WALK="preset-study-3d-first.spec.ts preset-study-3d-second.spec.ts preset-study-3d-third.spec.ts"
BOUND="spatial-events.spec.ts spatial-event-catalog.spec.ts"

# name | stop at first failure (x|all) | spec files. Go faults come last.
FAULTS=(
  "none|all|$BOUND spatial-strokes.spec.ts export-equivalence.spec.ts spatial-cut.spec.ts spatial-sight.spec.ts spatial-projection-ui.spec.ts study-link.spec.ts layout-pairs-2d.spec.ts layout-pairs-3d.spec.ts layout-pairs-4d.spec.ts scalar-fields.spec.ts scalar-fields-3d.spec.ts scalar-fields-4d.spec.ts scalar-fields-relief.spec.ts finite-engraving.spec.ts gallery.spec.ts notebook-consistency.spec.ts"
  "bound-extent-short|all|$BOUND"
  "bound-extent-loose|all|$BOUND"
  "bound-box-short|all|$BOUND"
  "weight-onchange-dead|all|spatial-strokes.spec.ts export-equivalence.spec.ts spatial-cut.spec.ts spatial-sight.spec.ts"
  "lens-default|all|spatial-projection-ui.spec.ts study-link.spec.ts"
  "pair-no-subgrid|all|layout-pairs-2d.spec.ts layout-pairs-3d.spec.ts layout-pairs-4d.spec.ts"
  "pair-help-before-control|all|layout-pairs-3d.spec.ts"
  "pair-cut-normal-before-control|all|layout-pairs-3d.spec.ts"
  "scalar-path-swap|all|scalar-fields-3d.spec.ts"
  "movie-end-short|all|finite-engraving.spec.ts"
  "thumbnail-stale|all|gallery.spec.ts"
  "swap-planar|all|gallery.spec.ts"
  "swap-spatial|all|gallery.spec.ts"
  "swap-tesseract|all|gallery.spec.ts"
  "shown-first-in-family|all|gallery.spec.ts"
  "stale-cut|x|$WALK"
  "stale-holds|x|$WALK"
  "stale-family|x|$WALK"
  "title-transport|x|$WALK notebook-consistency.spec.ts"
  "eyebrow-no-uppercase|x|$WALK"
  "ride-help-untiered|x|$WALK"
  "weight-display-constant|x|$WALK"
  "scalar-binds-t|all|scalar-fields.spec.ts scalar-fields-3d.spec.ts scalar-fields-4d.spec.ts scalar-fields-relief.spec.ts"
)

[ -f "$OUT/results.tsv" ] || printf 'fault\tbuild\ttests\tlisted\tpassed\tfailed\ttimedOut\tinterrupted\tnotRun\n' > "$OUT/results.tsv"

# A clean build first, so the engine matches the worktree.
npm run build > "$OUT/clean-build.log" 2>&1 || { echo "clean build failed" >&2; exit 1; }

for entry in "${FAULTS[@]}"; do
  IFS='|' read -r name stop specs <<< "$entry"
  if [ $# -gt 0 ] && ! printf ' %s ' "$@" | grep -q " $name "; then continue; fi
  go=no
  if [ "$name" != none ]; then
    git apply "$P/$name.patch" || { echo "$name: apply failed" >&2; exit 1; }
    active=$name
    grep -q '^+++ b/.*\.go$' "$P/$name.patch" && go=yes
  fi
  if [ $go = yes ]; then
    pkgs=$(grep '^+++ b/.*\.go$' "$P/$name.patch" | sed -E 's#^\+\+\+ b/(.*)/[^/]*$#./\1/#' | sort -u)
    go test $pkgs > "$OUT/$name-go.txt" 2>&1
    echo "go test exit $?" >> "$OUT/$name-go.txt"
    npm run build > "$OUT/$name-build.log" 2>&1
  else
    npm run build:site > "$OUT/$name-build.log" 2>&1
  fi
  brc=$?
  [ $brc -eq 0 ] || { echo "$name: build failed" >&2; exit 1; }
  listed=$(TEST_FILES="$specs" npx playwright test --list 2>/dev/null | grep -c '›')
  xflag=""; [ "$stop" = x ] && xflag="-x"
  PREVIEW_PORT="${PREVIEW_PORT:-4192}" TEST_FILES="$specs" PLAYWRIGHT_JSON_OUTPUT_NAME="$OUT/$name.json" \
    npx playwright test --retries=0 $xflag --reporter=json > "$OUT/$name.log" 2>&1
  rc=$?
  counts=$(python3 -I - "$OUT/$name.json" "$listed" <<'PY'
import json, sys
d = json.load(open(sys.argv[1]))
c = {"passed": 0, "failed": 0, "timedOut": 0, "interrupted": 0}
def walk(suites):
    for s in suites:
        for sp in s.get("specs", []):
            for t in sp["tests"]:
                for r in t["results"]:
                    c[r["status"]] = c.get(r["status"], 0) + 1
        walk(s.get("suites", []))
walk(d["suites"])
ran = sum(c.values())
print("\t".join(str(c[k]) for k in ("passed", "failed", "timedOut", "interrupted")) + "\t" + str(int(sys.argv[2]) - ran))
PY
)
  if [ "$name" != none ]; then
    git apply -R "$P/$name.patch" || { echo "$name: reversal failed" >&2; exit 1; }
    active=""
  fi
  if [ $go = yes ]; then
    npm run build > "$OUT/$name-clean-build.log" 2>&1 || { echo "$name: clean rebuild failed" >&2; exit 1; }
  fi
  printf '%s\t%s\t%s\t%s\t%s\n' "$name" "$brc" "$rc" "$listed" "$counts" >> "$OUT/results.tsv"
done
