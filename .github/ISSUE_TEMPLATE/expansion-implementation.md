---
name: Expansion implementation or research
about: Prepare one bounded assignment with explicit inputs, outcomes and verification
title: "[Rxx.n] Outcome"
labels: "expansion, kind:implementation, stage:needs-design"
---

## Outcome and visual target

<!-- Set the native parent. Name the parent acceptance criteria advanced by this change. -->

## Scope

Included:

Excluded:

## Starting context

<!-- Current docs, code symbols, existing tests and the revision checked. -->

## Dependencies and required capabilities

<!-- Set native blocked-by relationships too. Explain what is consumed and delivered. -->

## Application integration and user path

<!-- Entry, edit/explore, share/export, return/adopt; source/view/preference ownership.
     Name existing application precedents and intentional departures. The implementer
     records concrete reuse decisions and performs the contributor walkthrough before preview. -->

## Design constraints

<!-- Mathematical definitions, invariants, state/compatibility semantics and work bounds.
     Label suggested approaches separately from mandatory constraints. -->

## Acceptance criteria

<!-- Observable behavior and independent assertions, including difficult cases and regressions.
     Each limit carried over from research or another study is confirmed or changed
     (docs/contributing.md, Choosing a limit). -->

## Early product checkpoint and performance

<!-- Signature still/motion and central interaction through the real production path.
     Separate enforced work/storage caps from representative responsiveness measurements.
     Identify any owner-requested sign-off before final verification. -->

## Verification

<!-- Feature-specific checks plus the normal repository requirements.
     Targeted checks are the default during product iteration; the implementing session owns
     final full verification after iteration settles. Additional deferrals need user authorization.
     A new test that adds material time names its fault, layer and estimated cost
     (docs/contributing.md, Choosing a test's layer); new spec files and Go tests need no
     duration refresh (Schedule maintenance). `make verify-plan` explains which checks
     the change could need, and `make verify-change` runs them as final verification
     (say so here if a change must keep its Chromium run local, `ARGS="--local"`);
     a new caller of a printable-solid bridge function needs its engine boundary reviewed,
     and so does a new use of a workshop's settings outside it (Workshop settings and print actions);
     a heavy Go test exempted from the race pass is recorded in the same PR (Race eligibility);
     name any local evidence beyond the plan's obligations (a slicer, a device). -->

## Documentation and downstream effects

<!-- Permanent guides to update; capabilities and references needed by dependent issues. -->

## Delivery procedure

Follow `AGENTS.md` and `docs/contributing.md`, Project delivery. Read the parent and dependency outcomes, recheck current `main`, record a plan and active branch, and use TDD. The PR owns verification evidence. Leave a concise outcome and refresh downstream context after authorized merge; opening a PR does not authorize merging it.

<!-- For a research assignment, replace kind:implementation with kind:research and specify
     the bounded experiment, evidence and go/no-go deliverable. Keep stage:needs-design
     until the assignment is fully specified; stage:ready alone does not resolve blockers. -->
