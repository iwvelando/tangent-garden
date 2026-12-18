# Verification plan observations

This branch holds the durable record of how each pull request run's
verification plan compared with its exhaustive results (#879, #877): one
compact record per run attempt in `observations.json.gz`
(`tangent-garden/verification-observations` v1, gzipped JSON). Records
name runs, trees, plan revisions, outcome counts and missed tests; no logs,
paths or machine details.

Read it from a checkout of main:

    make verification-observations ARGS="--from-branch verification-evidence"

The `Record verification observations` workflow and
`make verification-observations ARGS="... --publish verification-evidence"`
update it. See docs/contributing.md, Verification plan.
