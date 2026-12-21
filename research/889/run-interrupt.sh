#!/bin/sh
# Interrupt a full generation into a copy of the committed gallery and check
# the copy is unchanged (#889).
#
#   research/889/run-interrupt.sh OUT SIGNAL SECONDS
#
# Run from a checkout whose dist/ is built. OUT/gallery starts as a copy of
# web/examples; the generator is sent SIGNAL after SECONDS.
set -u
here=$(cd "$(dirname "$0")" && pwd)
out=$1 sig=$2 after=$3
rm -rf "$out" && mkdir -p "$out"
cp -R web/examples "$out/gallery"
pgrep -f chrome-headless-shell | sort >"$out/before.txt"
node "$here/generate.mjs" "$out/gallery" >"$out/generate.log" 2>&1 &
pid=$!
sleep "$after"
kill -s "$sig" "$pid"
wait "$pid"; echo "exit $?" >>"$out/generate.log"
sleep 2
# A killed generator can leave its browser behind: stop only new ones.
pgrep -f chrome-headless-shell | sort | comm -13 "$out/before.txt" - >"$out/orphans.txt"
if [ -s "$out/orphans.txt" ]; then kill $(cat "$out/orphans.txt") 2>/dev/null; fi
node "$here/compare.mjs" web/examples "$out/gallery" >"$out/compare.txt" || true
ls -A "$out" | grep '^\.gallery-' >"$out/leftover.txt" || true
echo "$sig after ${after}s: $(tail -1 "$out/generate.log"); $(head -1 "$out/compare.txt"); staging left: $(wc -l <"$out/leftover.txt" | tr -d ' ')"
