# Evidence for #917's integrated check

Read [RESULTS.md](RESULTS.md). Research only, not for merge. Run from the top of a checkout of this revision, after `npm ci`. Nothing here writes to GitHub. Scripts print their results, and write to `data/` only when given a file to write.

| Command                                             | Shows                                                              | Data                                        |
| --------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------- |
| `node research/917/plans.mjs <before> [out.json]`   | 21 cases before and now, 270 mixtures of them                      | `plans.json`                                |
| `node research/917/cross.mjs [out.json]`            | 14 edits that meet: one file, renames, claims a combination breaks | `cross.json`                                |
| `node research/917/history.mjs <before> [out.json]` | Merged pull requests, before and now                               | `history.json`                              |
| `node --test research/917/combined.test.mjs`        | Combined failures in the real runner, on #937's inputs             | `run-51411764197.json.gz`, `go-937.json.gz` |
| `node research/917/mutate.mjs [out.json]`           | Eight faults in the runner, each caught by those tests             | `mutations.json`                            |
| `node research/917/timing.mjs`                      | The time table                                                     | `times.json`                                |
| `node research/917/runners.mjs`                     | The runner minutes; `--read <out.json>` reads GitHub again         | `runners.json`                              |

- `<before>` is the planner before #917: `mkdir -p .verification/before && git archive 92a40ed5 scripts | tar -x -C .verification/before`, then `.verification/before/scripts`.
- `PLANNER_NOW=<dir>` plans with another copy. Apply `hidden-broad.patch` to a copy of `scripts` (with `tests/shards.ts` beside it) to see the mixture check fail.
- `capture.mjs` and `state.mjs` are #923's, `policy.mjs` and `trees.mjs` #925's (`trees.mjs` corrected: a removal now works from any folder, and removing nothing is an error).
- `capture.mjs 51411764197` made the run's file. The artifacts expire on 22 January 2027; the file keeps results and identities only.
