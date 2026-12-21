#!/bin/bash
# Matched local timing of Batch C's spec files: before (2fede5c7) and after
# (d4002769), same build, same default workers, order before/after/after/before.
set -u
S="${S:?set S to a scratch directory holding worktrees wt-before (2fede5c7) and wt-after (d4002769), each with dist/ from one build}"
OUT="${OUT:-$S/timing}"; mkdir -p "$OUT"
BEFORE_FILES="gallery.spec.ts help-text.spec.ts layout.spec.ts notebook-consistency.spec.ts preset-study.spec.ts preset-study-3d-first.spec.ts preset-study-3d-second.spec.ts preset-study-3d-third.spec.ts scalar-fields.spec.ts spatial-event-catalog.spec.ts spatial-events.spec.ts spatial-strokes.spec.ts"
AFTER_FILES="$BEFORE_FILES atlas.spec.ts finite-engraving.spec.ts layout-pairs-2d.spec.ts layout-pairs-3d.spec.ts layout-pairs-4d.spec.ts scalar-fields-3d.spec.ts scalar-fields-4d.spec.ts scalar-fields-relief.spec.ts"


run() { # name worktree files
  local name=$1 wt=$2 files=$3
  local start end
  start=$(date +%s)
  (cd "$S/$wt" && PREVIEW_PORT=4191 TEST_FILES="$files" PLAYWRIGHT_JSON_OUTPUT_NAME=$OUT/$name.json \
    npx playwright test --reporter=json > $OUT/$name.log 2>&1)
  local rc=$?
  end=$(date +%s)
  echo "$name rc=$rc wall=$((end-start))" | tee -a $OUT/summary.txt
}

run before-1 wt-before "$BEFORE_FILES"
run after-1 wt-after "$AFTER_FILES"
run after-2 wt-after "$AFTER_FILES"
run before-2 wt-before "$BEFORE_FILES"
echo done >> $OUT/summary.txt
