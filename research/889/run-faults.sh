#!/bin/sh
# Seed gallery faults into a worktree's committed web/examples and record
# whether tests/gallery.spec.ts detects each (#889).
#
#   research/889/run-faults.sh WORKTREE OUT [FAULT...]
#
# WORKTREE as for run-scenario.sh. Each fault is applied to a clean
# checkout, the site is rebuilt (the gallery bundles web/examples), and the
# whole gallery spec runs on a preview port of its own.
set -u
wt=$1 out=$2; shift 2
mkdir -p "$out"
cd "$wt"
e=web/examples
fault() {
  case $1 in
    f1-delete-3d-card) rm $e/3d/trefoil-2-3-dark.webp ;;
    f2-delete-2d-overlay) rm $e/2d/triangles-made-of-triangles.svg ;;
    f3-delete-3d-overlay) rm $e/3d/an-oloid-rolling-over-its-footprint-dark.webp ;;
    f4-corrupt-3d-card) head -c 100 $e/3d/cinquefoil-2-5-light.webp > x.tmp && mv x.tmp $e/3d/cinquefoil-2-5-light.webp ;;
    f5-stale-3d-light) cp $e/3d/trefoil-2-3-light.webp $e/3d/cinquefoil-2-5-light.webp ;;
    f5-stale-3d-dark) cp $e/3d/trefoil-2-3-dark.webp $e/3d/woven-orbit-3-4-dark.webp ;;
    f6-stale-2d-svg) cp $e/2d/unwinding-a-circle.svg $e/2d/ellipse-its-evolute.svg ;;
    f7-stale-fingerprint) sed -i '' 's/"trefoil-2-3": "[0-9a-f]*"/"trefoil-2-3": "00000000"/' $e/thumbnails.json ;;
    f8-obsolete-file) cp $e/3d/trefoil-2-3-light.webp $e/3d/no-such-card-light.webp && cp $e/3d/trefoil-2-3-dark.webp $e/3d/no-such-card-dark.webp ;;
    f9-overlay-fingerprint) sed -i '' 's/"an-oloid-rolling-over-its-footprint": "[0-9a-f]*"/"an-oloid-rolling-over-its-footprint": "00000000"/' $e/thumbnails.json ;;
    *) echo "unknown fault $1" >&2; return 1 ;;
  esac
}
for f in "$@"; do
  git checkout -q -- . && git clean -qfd -e node_modules -- web
  fault "$f" || continue
  git status --porcelain -- web/examples > "$out/$f.status"
  npm run build:site > "$out/$f.build.log" 2>&1
  PREVIEW_PORT=4191 npx playwright test tests/gallery.spec.ts --project=chromium --reporter=line > "$out/$f.log" 2>&1
  code=$?
  echo "$f exit=$code $(grep -E '^ *[0-9]+ (passed|failed|flaky)' "$out/$f.log" | tr '\n' ' ')"
  grep -E '✘|\[chromium\].*›' "$out/$f.log" | grep -i fail | head -3
done
git checkout -q -- . && git clean -qfd -e node_modules -- web
npm run build:site > "$out/restore.build.log" 2>&1
