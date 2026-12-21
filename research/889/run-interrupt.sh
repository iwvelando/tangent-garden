#!/bin/sh
# Interrupt a full generation into a copy of the committed gallery and check
# the copy is unchanged, then regenerate into it to show recovery (#889).
#
#   research/889/run-interrupt.sh OUT SIGNAL SECONDS
#
# Run from a checkout whose dist/ is built from it. OUT must not exist.
# Only processes descended from this run's own generator are ever signaled:
# its descendants are listed before the interruption, and any of those
# still alive afterwards are reported and stopped by process id.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
out=$1 sig=$2 after=$3
[ ! -e "$out" ] || { echo "refusing: $out already exists; give a new output directory" >&2; exit 1; }
mkdir -p "$(dirname "$out")" && mkdir "$out"
cp -R web/examples "$out/gallery"
descendants() {
  for c in $(pgrep -P "$1" || true); do echo "$c"; descendants "$c"; done
}
node "$here/generate.mjs" "$out/gallery" >"$out/generate.log" 2>&1 &
pid=$!
sleep "$after"
descendants "$pid" | sort -u >"$out/owned.txt"
kill -s "$sig" "$pid"
set +e; wait "$pid"; echo "exit $?" >>"$out/generate.log"; set -e
sleep 2
: >"$out/orphans.txt"
for p in $(cat "$out/owned.txt"); do
  if kill -0 "$p" 2>/dev/null; then echo "$p $(ps -o comm= -p "$p")" >>"$out/orphans.txt"; kill "$p" 2>/dev/null || true; fi
done
set +e
node "$here/compare.mjs" web/examples "$out/gallery" >"$out/compare.txt"
ls -A "$out" | grep '^\.gallery-' >"$out/leftover.txt"
node "$here/generate.mjs" "$out/gallery" >"$out/recover.log" 2>&1
node "$here/compare.mjs" web/examples "$out/gallery" >"$out/recover-compare.txt"
set -e
echo "$sig after ${after}s: $(tail -1 "$out/generate.log"); owned processes: $(wc -l <"$out/owned.txt" | tr -d ' '), survived: $(wc -l <"$out/orphans.txt" | tr -d ' '); destination: $(head -1 "$out/compare.txt"); staging left: $(wc -l <"$out/leftover.txt" | tr -d ' '); after recovery: $(head -1 "$out/recover-compare.txt")"
