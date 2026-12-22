# #923: could an implementer start exhaustive CI on a draft?

Research for [#923](https://github.com/iwvelando/tangent-garden/issues/923). Nothing here is shipped, and nothing in the application, the tests or CI uses it. [RESULTS.md](RESULTS.md) has the findings and the recommendation.

Base `fde8975d` (planner 4 `3e7790e918faad55`, policy 6 `e23e4758d7d6e159`).

| File                                   | What it does                                                                                                  | Needs                                         |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `replay.mjs`                           | Replays the orders of work over the merged pull requests                                                      | `data/` only                                  |
| `challenge.test.mjs`, `clock.test.mjs` | Try to break an early or transferred run, against the shipped `assess`, `settle`, `stagesFor` and `runChange` | `data/` and this repository's history         |
| `settle-sim.mjs`                       | Drives the shipped `settle` over a past run with a simulated clock                                            | `data/run-*.json.gz`, or `gh` for another run |
| `plans.mjs`                            | Plans the last merges on `main` under the policy checked out                                                  | Git                                           |
| `pushes.mjs`                           | What each review push touched, and whether the shipped rule refuses the change outright                       | Git, with the pull requests' heads fetched    |
| `evidence.mjs`                         | What each past run's Chromium reports would prove                                                             | `gh`, before the reports expire (30 days)     |
| `capture.mjs`, `state.mjs`             | Keep one run's evidence without its output, about 200 KB each                                                 | `gh`, once                                    |

```sh
node research/923/replay.mjs
node --test research/923/challenge.test.mjs research/923/clock.test.mjs
node research/923/settle-sim.mjs 480 50929652306 50446517283
node research/923/plans.mjs fde8975d 60
```

The first three need no network.

## Data

- `plans.json`: the last 60 merges on `main`, planned under today's policy.
- `timelines.json`: each one's heads, runs, review start and merge, in minutes from the pull request's opening. Review starts and the eleven exploration approvals were read from private session records; only the times are kept.
- `evidence.json`: 66 completed pull request runs since 13 December, with #711's and #746's first runs, read through the shipped rule. One (`#858`'s first) could not be read, because its base commit was not available locally.
- `local-gates.json`: every `make pre-pr` result in the project's session logs since 12 December that reached Chromium. A gate whose output was never printed leaves nothing here.
- `local-records.json`: the `make verify-change` records since 18 December, without paths.
- `settle-480.json`: `settle` over 32 real runs, asked 8 minutes after the push.
- `pushes.json`: `pushes.mjs`'s output.
- `replay.json`: `replay.mjs`'s output.
- `run-<id>.json.gz`: seven runs' evidence, which outlives the artifacts: #916's handoff and correction, #922, two failed runs of #902, #912's slow one and #913's rerun.
