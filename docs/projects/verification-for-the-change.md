# Wave X — Verification that scales with the change

A maker should be able to try a new relief, ask for a change and receive a carefully reviewed result while the details of that exploration are still fresh. An unrelated tour of every notebook can take longer than making the change. Keep the evidence that protects the art, including the mathematics, the interactions and the files people take home. Make the cost of obtaining it proportional to what could have broken.

[Wave M](verification-performance-and-art.md#wave-m--verification-that-scales) made exhaustive runs more efficient. Wave X asks which checks belong on each revision, which already ran elsewhere and how we would find out if we chose poorly. This brief describes the intended workflow. The instructions in [AGENTS.md](../../AGENTS.md), [contributing](../contributing.md) and [reviewing](../reviewing.md) govern each assignment as its changes ship. GitHub holds the assignments and decisions.

[Wave X milestone](https://github.com/iwvelando/tangent-garden/milestone/24) · [Project delivery](../contributing.md#project-delivery)

| Batch | Feature |
| --- | --- |
| A | [Measure verification and batch scheduling maintenance #871](https://github.com/iwvelando/tangent-garden/issues/871) |
| B | [Plan affected checks, shorten local handoff and start remote observation #872](https://github.com/iwvelando/tangent-garden/issues/872) |
| C | [Preserve browser coverage while reducing repeated work #873](https://github.com/iwvelando/tangent-garden/issues/873) |
| D | [Keep Go verification proportional to the numerical and concurrency risks #874](https://github.com/iwvelando/tangent-garden/issues/874) |
| E | [Regenerate affected artwork with a full reconstruction check #875](https://github.com/iwvelando/tangent-garden/issues/875) |
| Local follow-up before F | [Reduce local verification time on product changes and reviewer fixes #917](https://github.com/iwvelando/tangent-garden/issues/917) |
| F and G | [Keep remote verification exhaustive, after weighing narrower runs #876](https://github.com/iwvelando/tangent-garden/issues/876) |

Start with [measurement and maintenance #878](https://github.com/iwvelando/tangent-garden/issues/878). One implementer can handle both A and B with an independent review and merge between them. C and D can start independently after A. E uses B’s local workflow. The evidence for F starts in B, even when other work proceeds in parallel.

## A · Measure the work and maintain the schedule

Separate the time an owner waits from the minutes runners spend. Include review revisions, the time to the first actionable failure and overlapping PRs. Distinguish waiting for a runner, setup, useful tests and retries. A faster test can free capacity even when another job still determines the finish.

Discover tests independently of recorded timings. An unknown duration gets an estimate and an opportunity to be measured. Collect timings with normal runs and refresh the versioned schedules in batches when the evidence warrants it. A real timeout, growing imbalance or loss of headroom needs attention immediately. Routine schedule maintenance should no longer create a new feature revision.

## B · Plan once and verify the change

Let an agent ask which behaviors a change reaches and why each check belongs. Use a common planner for local work, review and remote observation. An edit to a shared mesh predicate or viewer may affect prints in three notebooks. Even a small edit can deserve full verification. Include new tests and consumers of changed helpers. Expand to the full suite for unknown scope, missing comparisons or changes to the machinery deciding what runs.

Preserve targeted test-driven iteration and the owner's exploration checkpoint. On approval, the implementer runs affected checks and supplies the evidence available only locally, including artwork, device and fabrication checks where applicable. The reviewer can start while exhaustive remote verification runs. The reviewer independently checks the plan, widens it as needed and reassesses changes on the actual merge candidate. Material product changes return to exploration. Keep a deliberate full local command and require passing final verification before an authorized merge.

### Start observation with the planner

Batch B also starts the evidence collection for Batch F. From the first usable planner, every eligible exhaustive PR run should record what it would have selected and compare that plan with what actually ran. Keep remote verification exhaustive under its established rules. A prediction cannot suppress a job or clear a failure.

Make collection automatic across ordinary PRs as well as Wave X. The implementer supplies a reproducible comparison. The reviewer verifies a real run and records the first usable evidence for F before closing the assignment. Preserve compact evidence beyond routine artifact expiry. Record gaps, canceled attempts and selection misses explicitly. A later agent should be able to find the record from the evaluation issue without the original session.

[Planner and first comparison #879](https://github.com/iwvelando/tangent-garden/issues/879) · [Local handoff #880](https://github.com/iwvelando/tangent-garden/issues/880) · [Evidence and decision #877](https://github.com/iwvelando/tangent-garden/issues/877)

## C · Make browser checks earn their cost

Preserve a browser journey when the failure depends on real controls, layout, focus, the worker, a renderer or a decoded file. Check exhaustive data contracts at the cheapest layer that can observe the fault. Look for expensive assertions inside tight loops, unrelated workflows sharing a spec and repeated setup that could serve several independent checks. Retain different starting states and interactions that catch different failures.

Use a defect or deliberate fault to demonstrate that a replacement still detects the regression. When the replacement misses a fault, retain or improve the check. A long history of passing tests gives little evidence about the failures a test can catch.

## D · Preserve numerical and concurrency evidence

Audit native and race-instrumented Go work independently. Keep analytic witnesses, convergence, negative cases and realistic physical builds. Distinguish repeated deterministic computation from behavior that can reveal a race in shared state, cancellation or concurrent callers. Show which work remains in each pass, what invalidates the choice and how every target stays accounted for.

## E · Regenerate the right artwork

A thumbnail can change when the preset stays the same. Trace renderer, worker, style, palette and shared dependencies in both themes. Compare incremental output with clean full regeneration, including missing and obsolete files. Where impact is uncertain, regenerate everything. Keep inspection and the gallery check, and preserve a reliable way to reconstruct the whole collection.

The owner decided in [#875](https://github.com/iwvelando/tangent-garden/issues/875) to keep regenerating every thumbnail whenever a change owes artwork.

## Local follow-up · Verify product changes and reviewer fixes

A feature may reach a shared engine without exercising every notebook. Trace the behavior a change can affect, including indirect callers, saved studies and exports. Demonstrate that proposed browser selections catch real regressions and faults across feature boundaries. Keep shared or uncertain changes broad. Distinguish a reviewed change in race exemption membership from an edit to the guard itself. Preserve independent target discovery and the proof required for each exemption.

The reviewer still assesses the whole candidate. For work already done by exhaustive PR verification, establish which results can prove an equivalent obligation on the exact tree. Run everything still owed locally. Keep explicit widening, local evidence and independent review. A green status alone cannot establish equivalence.

[Browser selection #918](https://github.com/iwvelando/tangent-garden/issues/918) and [race exemption membership #919](https://github.com/iwvelando/tangent-garden/issues/919) can proceed independently. [Reviewer reuse #920](https://github.com/iwvelando/tangent-garden/issues/920) uses both outcomes. Then take the following assignments in order.

1. [Study implementer use of draft PR verification #923](https://github.com/iwvelando/tangent-garden/issues/923). After exploration approval, could the implementer start exhaustive CI while finishing local checks? Compare time to verified handoff and merge readiness with the review work that already overlaps CI. Identify who handles failures and what must be complete before publishing a candidate.
2. [Select browser checks for feature-specific TypeScript #924](https://github.com/iwvelando/tangent-garden/issues/924). A page may load a workshop’s saved settings long before anyone opens it. Distinguish a change to those settings from one to the decoder every study uses. Prove the boundary on complete feature changes, including indirect consumers and shared failures.
3. [Study reuse after a reviewer correction #925](https://github.com/iwvelando/tangent-garden/issues/925). Plan the entire current pull request. Determine whether a prior result can still establish an obligation after the tree changes, what invalidates it and how much time this saves beyond reuse on the exact candidate. Preserve the original result’s provenance.

Both studies required an owner decision, and any accepted implementation got its own assignment. [#917](https://github.com/iwvelando/tangent-garden/issues/917) then checked the combined workflow on an isolated change, a shared change and a reviewer correction, before the [evaluation in #877](https://github.com/iwvelando/tangent-garden/issues/877).

## F · Evaluate the evidence and decide

The owner decided in [#877](https://github.com/iwvelando/tangent-garden/issues/877) to **keep remote verification exhaustive for every kind of change.** Local runs keep their narrower plans.

- **There was almost nothing to save.** Most features touch code that every page shares, so their plans already select nearly every browser file. Go and WebKit also finish only a few minutes before Chromium, so leaving Chromium out would barely shorten the wait.
- **Nothing showed that narrowing product changes was safe.** No live product pull request had left out a browser file, and seeded faults showed that a plan can miss a check it needs.
- **The full run is what makes the local savings safe.** The implementer can leave Chromium pending and the reviewer can reuse its results because CI runs everything.

The [evidence and the figures for each class](https://github.com/iwvelando/tangent-garden/blob/research/877-remote-decision/research/877/RESULTS.md) say what would be worth another look. Documentation alone came closest to an exception.

Every pull request run still compares its plan with every result. That now serves the local plan: a real failure that the plan omitted is a fault in the planner.

## G · Narrow remote work only if approved

Not planned, following that decision. If it is ever reopened, an approved class would need a final check that proves the expected work ran on the right tree, full audits without deployment privileges, periodic exhaustive samples and a tested return to full verification. Deployment, dependency updates, shared infrastructure and uncertain changes would stay exhaustive.

## Guidance ships with each change

Update the applicable instructions, commands, templates and owner prompts with every delivered change. Preserve explicit review and merge authority. A new implementer must be able to discover the current checks and a new reviewer must be able to reproduce the decision from the repository and GitHub alone. At the final decision or rollout, walk through both roles from a fresh start and reconcile the guides with the behavior that actually shipped.
