# Sourced by run-scenario.sh and run-faults.sh (#889). Refuses to touch
# anything but a disposable, clean, linked worktree detached at the pinned
# base, and clears the caller's test selection from the environment.
#
# Sets: wt (absolute worktree path). Requires: $1 the worktree, $base_sha.
base_sha=${BASE_SHA:-4cc7ba4f83292b6aa5646994ac844b57083daac9}
guard_worktree() {
  [ -d "$1" ] || { echo "refusing: $1 is not a directory" >&2; return 1; }
  wt=$(cd "$1" && pwd -P)
  top=$(git -C "$wt" rev-parse --show-toplevel 2>/dev/null) || { echo "refusing: $wt is not a Git checkout" >&2; return 1; }
  [ "$(cd "$top" && pwd -P)" = "$wt" ] || { echo "refusing: $wt is not the top of its checkout" >&2; return 1; }
  gd=$(cd "$wt" && cd "$(git rev-parse --git-dir)" && pwd -P)
  cd_=$(cd "$wt" && cd "$(git rev-parse --git-common-dir)" && pwd -P)
  [ "$gd" != "$cd_" ] || { echo "refusing: $wt is a main checkout, not a linked worktree" >&2; return 1; }
  git -C "$wt" symbolic-ref -q HEAD >/dev/null && { echo "refusing: $wt has a branch checked out; use a detached worktree" >&2; return 1; }
  [ "$(git -C "$wt" rev-parse HEAD)" = "$(git -C "$wt" rev-parse "$base_sha^{commit}")" ] || { echo "refusing: $wt is not at $base_sha" >&2; return 1; }
  dirty=$(git -C "$wt" status --porcelain)
  [ -z "$dirty" ] || { echo "refusing: $wt has changes:" >&2; echo "$dirty" | head -10 >&2; return 1; }
}
# A fresh output directory: refuse one that exists.
fresh_dir() {
  [ ! -e "$1" ] || { echo "refusing: $1 already exists; give a new output directory" >&2; return 1; }
  mkdir -p "$(dirname "$1")" && mkdir "$1"
}
# The caller's selection or remote target must not narrow or redirect a run.
for v in BASE_URL TEST_FILES TEST_SHARD PREVIEW_PORT SKIP_BUILD SKIP_WASM GO_PACKAGES SCRIPT_TESTS REPORTER PLAYWRIGHT_JSON_OUTPUT_NAME; do
  unset "$v"
done
# The engine and site built from the worktree as it stands, with the
# engine's checksum recorded for provenance.
fresh_build() {
  (cd "$wt" && make build) >"$1" 2>&1 || return 1
  (cd "$wt" && shasum -a 256 public/engine.wasm) >>"$1"
}
