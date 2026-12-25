# Evidence for #877's decision on remote CI

Read [RESULTS.md](RESULTS.md). Research only, not for merge. Run from the top of a checkout of this revision, after `npm ci`. Nothing here writes to GitHub.

| Command                                                            | Shows                                                            | Reads                                |
| ------------------------------------------------------------------ | ---------------------------------------------------------------- | ------------------------------------ |
| `node research/877/analyze.mjs window`                             | Every run and attempt of the window, against the kept record     | `attempts`, `observations`           |
| `node research/877/analyze.mjs failures`                           | Every failed job since September, and what today's plan omits    | `failures`, `failed-plans`           |
| `node research/877/analyze.mjs size`                               | What the plans of all merges select                              | `merge-plans`                        |
| `node research/877/analyze.mjs time`                               | When jobs end, and the modeled saving                            | `attempts`, `pulls`, `merge-plans`   |
| `node research/877/bound.mjs`                                      | Product merges that stay inside the prints and workshops         | `merge-plans`, Git                   |
| `node research/877/faults.mjs [--only a,b] [--out file]`           | The seeded faults, one build each; results in `data/faults.json` | `main` at `5a38b74e`                 |
| `node research/877/replay.mjs <root> <clone> <in.json> <out.json>` | Plans tested merges again; `<in.json>` lists `{run, base, head}` | a clone with every pull request head |

- **`data/` keeps names, times and outcomes only.** The job logs behind `failures.json.gz` expire 90 days after each run, the oldest from late December 2026.
- **How it was collected:** the jobs of every attempt of every pull request run (`actions/runs/<id>/attempts/<n>/jobs`), then the log of each job that failed, read with `parseJobLog` in `scripts/ci-failure.mjs`. The checkout step of each log names the head and base that were merged.
- **`observations.json.gz`** is the `verification-evidence` branch at `0f697913`.
- **`--since <date>`** moves the start of the 30 days (25 November 2026).
