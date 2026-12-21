#!/bin/sh
# Run one #889 scenario in a separate worktree of the base commit.
#
#   research/889/run-scenario.sh WORKTREE OUT NAME NOTEBOOKS
#
# WORKTREE: a clean `git worktree add --detach WORKTREE <base>` with
#   node_modules linked in and `make build` run once.
# NAME: research/889/scenarios/NAME.patch, or "s0-noop" for no change.
# NOTEBOOKS: what the candidate selector would redraw (comma-separated,
#   empty for none), compared against the clean full oracle.
#
# Writes OUT/NAME/{full,inc,plan.json,changed.json,miss.json,*.log}.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
wt=$1 out=$2/$3 name=$3 nbs=${4-}
mkdir -p "$out"
cd "$wt"
git checkout -q -- . && git clean -qfd -e node_modules -- web engine engine3 engine4 cmd
if [ "$name" != s0-noop ]; then git apply "$here/scenarios/$name.patch"; fi
if git diff --name-only | grep -q '\.go$'; then make build >"$out/build.log" 2>&1
else npm run build:site >"$out/build.log" 2>&1; fi
node scripts/verify-plan.mjs --json "$out/plan.json" >"$out/plan.log" 2>&1 || true
rm -rf "$out/full" "$out/inc"
if ! node "$here/generate.mjs" "$out/full" >"$out/full.log" 2>&1; then
  # A failed generation must leave its destination as it was.
  ls -A "$out/full" >"$out/full.failed"
  ls -A "$(dirname "$out")" | grep '^\.gallery-' >>"$out/full.failed" || true
  git checkout -q -- . && git clean -qfd -e node_modules -- web engine engine3 engine4 cmd
  echo "$name [$nbs]"; echo "  full generation FAILED; left in its destination: $(wc -l <"$out/full.failed") entries"
  exit 0
fi
node "$here/incremental.mjs" web/examples "$out/inc" "$nbs" >"$out/inc.log" 2>&1
node "$here/compare.mjs" web/examples "$out/full" --json "$out/changed.json" >"$out/changed.txt" || true
node "$here/compare.mjs" "$out/full" "$out/inc" --json "$out/miss.json" >"$out/miss.txt" || true
git checkout -q -- . && git clean -qfd -e node_modules -- web engine engine3 engine4 cmd
echo "$name [$nbs]"; head -1 "$out/changed.txt" | sed 's/^/  scenario vs committed: /'; head -1 "$out/miss.txt" | sed 's/^/  full vs candidate:     /'
