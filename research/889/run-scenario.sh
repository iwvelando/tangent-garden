#!/bin/sh
# Run one #889 scenario in a disposable worktree of the pinned base.
#
#   research/889/run-scenario.sh WORKTREE OUT NAME NOTEBOOKS
#
# WORKTREE: `git worktree add --detach WORKTREE 4cc7ba4f` with node_modules
#   linked in; it must be clean (worktree-guard.sh refuses anything else).
# OUT: a directory that does not exist yet.
# NAME: research/889/scenarios/NAME.patch, or "s0-noop" for no change.
# NOTEBOOKS: what the candidate redraws (comma-separated, empty for none),
#   compared against the clean full oracle.
#
# Each case builds the engine and the site afresh (make build), so no
# earlier case's engine survives into it. Writes OUT/{full,inc,plan.json,
# changed.json,miss.json,*.log}.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
. "$here/worktree-guard.sh"
guard_worktree "$1"
out=$2 name=$3 nbs=${4-}
fresh_dir "$out"
out=$(cd "$out" && pwd -P)
patch=
if [ "$name" != s0-noop ]; then
  patch="$here/scenarios/$name.patch"
  git -C "$wt" apply "$patch"
fi
undo() {
  if [ -n "$patch" ]; then git -C "$wt" apply -R "$patch"; fi
  [ -z "$(git -C "$wt" status --porcelain)" ] || echo "warning: $wt is not clean after undoing $name" >&2
}
trap undo EXIT
fresh_build "$out/build.log" || { echo "$name: build failed (see $out/build.log); nothing scored" >&2; exit 1; }
(cd "$wt" && node scripts/verify-plan.mjs --json "$out/plan.json") >"$out/plan.log" 2>&1
if ! (cd "$wt" && node "$here/generate.mjs" "$out/full") >"$out/full.log" 2>&1; then
  # A failed generation must leave its destination as it was; its staging
  # directory is made beside the destination, in OUT.
  { ls -A "$out/full"; ls -A "$out" | grep '^\.gallery-' || true; } >"$out/full.failed"
  echo "$name [$nbs]"; echo "  full generation FAILED; left behind: $(wc -l <"$out/full.failed" | tr -d ' ') entries"
  exit 0
fi
(cd "$wt" && node "$here/incremental.mjs" web/examples "$out/inc" "$nbs") >"$out/inc.log" 2>&1
set +e
(cd "$wt" && node "$here/compare.mjs" web/examples "$out/full" --json "$out/changed.json") >"$out/changed.txt"
[ $? -le 1 ] || { echo "$name: comparison failed" >&2; exit 1; }
node "$here/compare.mjs" "$out/full" "$out/inc" --json "$out/miss.json" >"$out/miss.txt"
[ $? -le 1 ] || { echo "$name: comparison failed" >&2; exit 1; }
set -e
echo "$name [$nbs]"; head -1 "$out/changed.txt" | sed 's/^/  scenario vs committed: /'; head -1 "$out/miss.txt" | sed 's/^/  full vs candidate:     /'
