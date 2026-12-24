# #925: can an earlier result survive a reviewer's correction?

Research for [#925](https://github.com/iwvelando/tangent-garden/issues/925). Nothing here is shipped, and nothing in the application, the tests or CI uses it. [RESULTS.md](RESULTS.md) has the findings and the recommendation.

Run everything from this branch, whose planner and policy are those of `5b4c3bc2`: the scripts read them from the checkout, and `invalidation.mjs` refuses another. Studied at `5b4c3bc2` (planner 5 `f604181875d9faa2`, policy 7 `c35632dd5a68392d`).

| File                                                 | What it does                                                                 | Needs                               |
| ---------------------------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------- |
| `carry.mjs`                                          | The three rules, and what a local record lacks                               |                                     |
| `invalidation.mjs`                                   | 34 ways a result could go stale, on real trees (about 15 s)                  | Git                                 |
| `history.mjs`                                        | The rules on #916's and #922's real evidence (about 10 s)                    | Git, `refs/research/pr916`, `pr922` |
| `timing.mjs`                                         | Ready and merge times with CI on time, late or absent (about 30 s)           | `data/` only                        |
| `runs.mjs`, `corrections.mjs`                        | Recent pushes, and what each reaches                                         | `gh` for the first; Git             |
| `oracle.mjs`                                         | Whether files a push would have kept passed in CI afterward                  | `gh`, before reports expire         |
| `tables.mjs`                                         | Every timing and push count RESULTS.md quotes                                | `data/` only                        |
| `score.mjs`                                          | Scores an exhaustive run against the correction's plan                       | Two Playwright JSON reports         |
| `policy.mjs`, `trees.mjs`, `pool.mjs`, `capture.mjs` | Shared: rules for older trees, edited trees, parallel runs, kept CI evidence |                                     |
| `scenarios/`                                         | The seeded trees, as patches on `5b4c3bc2`                                   |                                     |

```sh
git fetch origin refs/pull/916/head:refs/research/pr916 refs/pull/922/head:refs/research/pr922
node research/925/invalidation.mjs > /dev/null
node research/925/history.mjs
node research/925/timing.mjs > /dev/null
```

To repeat a seeded case, apply its earlier patch and then its correction to `5b4c3bc2`, run `npm ci && make build`, and run Playwright with `PREVIEW_PORT` set. For the first missed fault, `2-earlier.patch` then `2-shared-note.patch`:

```sh
PREVIEW_PORT=4322 npx playwright test tests/garden.spec.ts:547
```

For the second, `3-earlier.patch` then `3-new-test.patch`, and `tests/controls.spec.ts -g "crown's light"`.

`data/score-1.json` and `data/score-2.json` hold the exhaustive results. In both, `earlier` is the clean control of the first scenario. The earlier tree of the second ran only that garden test. `data/score-3.json` holds the third scenario: the selected files and the one new test, not a full run.
