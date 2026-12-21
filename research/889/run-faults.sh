#!/bin/sh
# Seed gallery faults into a disposable worktree's committed web/examples
# and record whether tests/gallery.spec.ts detects each (#889).
#
#   research/889/run-faults.sh WORKTREE OUT FAULT...
#
# WORKTREE as for run-scenario.sh (clean, detached at the pinned base);
# OUT must not exist. Each fault gets a fresh engine and site build; a
# failed build stops the run and scores nothing. A failing gallery spec is
# the expected detection and is recorded, not treated as an error.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
. "$here/worktree-guard.sh"
guard_worktree "$1"
out=$2; shift 2
fresh_dir "$out"
out=$(cd "$out" && pwd -P)
e="$wt/web/examples"
fault() {
  case $1 in
    f1-delete-3d-card) rm "$e/3d/trefoil-2-3-dark.webp" ;;
    f2-delete-2d-overlay) rm "$e/2d/triangles-made-of-triangles.svg" ;;
    f3-delete-3d-overlay) rm "$e/3d/an-oloid-rolling-over-its-footprint-dark.webp" ;;
    f4-corrupt-3d-card) head -c 100 "$e/3d/cinquefoil-2-5-light.webp" >"$out/x.tmp" && mv "$out/x.tmp" "$e/3d/cinquefoil-2-5-light.webp" ;;
    f5-stale-3d-light) cp "$e/3d/trefoil-2-3-light.webp" "$e/3d/cinquefoil-2-5-light.webp" ;;
    f5-stale-3d-dark) cp "$e/3d/trefoil-2-3-dark.webp" "$e/3d/woven-orbit-3-4-dark.webp" ;;
    f6-stale-2d-svg) cp "$e/2d/unwinding-a-circle.svg" "$e/2d/ellipse-its-evolute.svg" ;;
    f7-stale-fingerprint) sed -i '' 's/"trefoil-2-3": "[0-9a-f]*"/"trefoil-2-3": "00000000"/' "$e/thumbnails.json" ;;
    f8-obsolete-file) cp "$e/3d/trefoil-2-3-light.webp" "$e/3d/no-such-card-light.webp" && cp "$e/3d/trefoil-2-3-dark.webp" "$e/3d/no-such-card-dark.webp" ;;
    f9-overlay-fingerprint) sed -i '' 's/"an-oloid-rolling-over-its-footprint": "[0-9a-f]*"/"an-oloid-rolling-over-its-footprint": "00000000"/' "$e/thumbnails.json" ;;
    f10-delete-2d-card) rm "$e/2d/a-lattice-stretches.svg" ;;
    f13-loom-delete) rm "$e/2d/circles-opening-into-a-rosette.svg" ;;
    f11-spurious-3d-svg) cp "$e/2d/ellipse-its-evolute.svg" "$e/3d/trefoil-2-3.svg" ;;
    f12-corrupt-manifest) printf '{"2d": ' >"$e/thumbnails.json" ;;
    *) echo "unknown fault $1" >&2; return 1 ;;
  esac
}
# The worktree was clean when the run started, so every change under
# web/examples is this run's own.
restore() {
  git -C "$wt" checkout -q -- web/examples
  git -C "$wt" clean -qfd -- web/examples
}
trap 'restore; fresh_build "$out/restore.build.log" || true' EXIT
for f in "$@"; do
  fault "$f"
  git -C "$wt" status --porcelain -- web/examples >"$out/$f.status"
  fresh_build "$out/$f.build.log" || { echo "$f: build failed; nothing scored" >&2; exit 1; }
  set +e
  (cd "$wt" && PREVIEW_PORT=4191 npx playwright test tests/gallery.spec.ts --project=chromium --reporter=line) >"$out/$f.log" 2>&1
  code=$?
  set -e
  echo "$f exit=$code $(grep -E '^ *[0-9]+ (passed|failed|flaky)' "$out/$f.log" | tr '\n' ' ')"
  restore
done
