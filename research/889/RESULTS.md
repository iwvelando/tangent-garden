# #889 results: incremental thumbnails against a clean gallery

Base: `main` at `4cc7ba4f` (planner 2 `4937b3c90b5f0305`, policy 3 `84f28811e076fb97`). Every generation used the production build of the tree under test and Playwright's Chromium as locked in `package-lock.json` (`@playwright/test` 1.65.2), on one Apple MacBook Pro running macOS. Tools and commands are in [README.md](README.md); the compact results are under `results/`. Measured values are marked as such; projections say what they assume.

## Recommendation

**Retain full regeneration. Decline incremental thumbnails for now.**

- **Full regeneration is an exact oracle here.** Every clean full generation on this environment was byte-for-byte identical to the committed gallery (measured: five determinism runs, every scenario oracle where its change could not reach, and three recovery runs). No tolerance is needed, so a clean `git status --porcelain web/examples` after a full run is a real check.
- **A safe narrower scope almost never applies.** Of the last 149 first-parent commits, 125 owe artwork under today's planner. 34 expand to the full suite, 90 reach the shell every page loads, and 1 reaches lazily loaded areas alone (measured by replay). That one commit changed no card, and its plan selected 179 of 224 Chromium spec files, so the cost of its route is unknown.
- **Where it could apply, it seldom shortens the run.** The 3D notebook takes about 200 s; 2D (75–83 s) and 4D (12–14 s) finish within it in parallel (measured). A scope that still redraws 3D saves nothing.
- **The stage's whole share is small, and on the full route narrowing cannot apply.** In the eight recorded local full runs, removing thumbnail generation entirely would have let the Chromium suite start 126–201 s sooner, 4.0–6.0% of their 3,133–3,564 s (counterfactual from measured stage times). Keeping 2D (about 80 s) gives back 0–8.5 s of that. Every route that expands to the full suite regenerates through `make pre-pr` by design (#880), so on those runs the actual saving of any selector is zero.
- **Misses would be silent.** Inputs outside the preset fingerprint (renderer, styles, layout, palette, engine) changed between 19 and 334 files with every fingerprint unchanged (measured). The gallery checks cannot see stale or corrupt pixels, and miss some deleted files (below).

Alternatives, for the owner's decision:

1. **Retain full (recommended).** No change to `make verify-change` or `make pre-pr`. Resolve #890 as not planned; keep the parent #875's retained policy and decision on record.
2. **Narrow scope: area-only plans.** Redraw only what a plan's lazily loaded areas reach when it reaches no shell, engine or full path; anything else stays full. It would have applied to 1 commit in 149, and saves time only when the 3D notebook is not among the areas. Its safety is not shown: no implementation of it was tested, the area-to-card map does not exist, and the one area-only scenario (s3) only shows that a whole-notebook redraw was exact for one 3D stylesheet change. #890 would need to build and prove it.
3. **Go: the notebook-level candidate as tested.** Not recommended. With notebooks chosen by an optimistic path-prefix rule, it left stale files whenever a change crossed notebooks (s2, s8).

Separately from that decision, the fault matrix found gaps in the gallery checks that matter for the full path too; a follow-up is proposed below.

## Determinism

| Run                                    | Mode                              | Wall time | Against the committed gallery        |
| -------------------------------------- | --------------------------------- | --------- | ------------------------------------ |
| main, first                            | parallel                          | 200 s     | identical: 648 files, manifest bytes |
| main, second                           | parallel                          | 201 s     | identical                            |
| main                                   | serial (`make thumbnails`'s mode) | 291 s     | identical                            |
| separate worktree of `4cc7ba4f`        | parallel                          | 201 s     | identical                            |
| that worktree after `make build` again | parallel                          | 201 s     | identical                            |

Each scenario's full oracle also matched the committed gallery wherever the scenario could not reach. In parallel mode, 3D's 187 cards end at about 200 s, 2D's 174 at 75–83 s and 4D's 45 at 12–14 s (`results/timings.json`).

The engine's bytes depend on whether the working tree is dirty: Go embeds `vcs.modified`, so the same source built beside an edited `web/examples` gives a different `engine.wasm` checksum (measured: `cb53d25c` dirty, `9606ba7f` clean, both reproduced). The engine's code is the same, and no gallery file changed with it.

Untested: whether a different machine, GPU or Chromium produces the same bytes. Raster cards come from WebGL and canvas WebP encoding, so equality across environments should not be assumed.

## What can change a card

The preset fingerprint covers only a card's definition (`web/examples/index.ts`, `fingerprint`). In the scenarios below, these changed gallery files with every fingerprint unchanged, except where noted:

| Input                                                                    | Files it changed                                                                        | Planner reach                       |
| ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- | ----------------------------------- |
| A preset's own definition (s1)                                           | that card, both themes, and its fingerprint                                             | shell (the gallery imports presets) |
| Rename, delete, add or reorder presets (s6)                              | 4 files gone, 4 new, 2 keys each way, the 3D order                                      | shell                               |
| The 3D renderer, `web/spatial/renderer.ts` (s2)                          | 248 3D and 12 4D files: the quaternion cards draw with it                               | shell                               |
| The 3D notebook's stylesheet: canvas height, hence the crop (s3)         | 334 3D files                                                                            | area `spatial`                      |
| The shell's layout: `web/style.css` sidebar width (s4)                   | 200 3D and 5 4D files, no 2D                                                            | shell                               |
| One dark palette ink, `web/palette.ts` (s5)                              | 18 4D and 1 2D raster files, dark only; no SVG card, since SVG cards record color roles | shell                               |
| The shared ODE error estimate, `engine/ode` (s7, s7b)                    | generation failed at a zoetrope card                                                    | shell (engine)                      |
| Adaptive refinement's tolerance, `engine/refine`, used by 2D and 3D (s8) | 8 2D SVGs and 28 3D files                                                               | shell (engine)                      |

Not exercised, by reading the code and the planner: the generator (`scripts/build-thumbnails.mjs`: crop, encoder quality, readiness wait) can change every card of a kind, and the planner gives it the artwork class, not a full plan; a font in `public/` is a product change that reaches the shell. Both owe full regeneration today. The browser, its WebGL stack and the WebP encoder are dependencies, which plan the full suite.

Lossy WebP does not change symmetrically: s4 changed 97 light and 108 dark files (95 and 105 of them 3D), leaving some byte-identical in one theme.

## Scenario matrix

Each scenario was applied to a disposable worktree of `4cc7ba4f`, built, planned and regenerated in full (the oracle). The candidate (`incremental.mjs`) redrew whole notebooks named by hand and kept the others from the committed gallery. The notebooks were chosen three ways, kept apart below.

| Scenario                                               | Plan           | Oracle: what changed                                    | Candidate redrew | Candidate against oracle | Oracle / candidate time |
| ------------------------------------------------------ | -------------- | ------------------------------------------------------- | ---------------- | ------------------------ | ----------------------- |
| **Chosen by the path-prefix rule** (`upper-bound.mjs`) |                |                                                         |                  |                          |                         |
| s1 one 3D preset's tube width                          | shell          | 2 files, 1 fingerprint                                  | 3D               | identical                | 199 s / 201 s           |
| s2 3D renderer's key light                             | shell          | 260 files (3D and 4D)                                   | 3D               | **12 4D files stale**    | 198 s / 201 s           |
| s3 3D canvas height                                    | area `spatial` | 334 3D files                                            | 3D               | identical                | 199 s / 197 s           |
| s6 3D rename, delete, add, reorder                     | shell          | as above                                                | 3D               | identical                | 199 s / 215 s           |
| s8 refinement tolerance                                | shell          | 36 files (2D and 3D)                                    | 2D               | **28 3D files stale**    | 199 s / 75 s            |
| **Nothing redrawn on purpose**                         |                |                                                         |                  |                          |                         |
| s0 no-op                                               | none           | nothing                                                 | nothing          | identical                | 201 s / 0 s             |
| s4 shell sidebar width                                 | shell          | 205 files (3D and 4D)                                   | nothing          | 205 files stale          | 202 s / 0 s             |
| s5 one dark palette ink                                | shell          | 19 files (4D and 2D raster)                             | nothing          | 19 files stale           | 199 s / 0 s             |
| **Generation failed**                                  |                |                                                         |                  |                          |                         |
| s7, s7b ODE error estimate                             | shell          | a zoetrope card's wait timed out; destination untouched | not run          | not compared             | failed                  |

Build provenance. These scenarios ran before the scripts gained their guards (`worktree-guard.sh`), in this order: s0, then s1–s6, each built with `npm run build:site` over the engine of the worktree's first clean `make build`; then s7, s7b and s8, each built with `make build` from its own patched source. So no Go patch preceded a site-only build. The guarded runner, which builds afresh for every case, reproduced s0 exactly, and the independent reviewer reproduced s2 on the frozen tree (260 paths changed, 12 4D files stale in the candidate). The gallery faults below were rerun under the guards, after an earlier run had reused a patched engine.

The candidate was exact whenever a change stayed inside the notebooks it redrew, including the structural case: redrawing a whole notebook removes its obsolete files and keeps its order. It left stale files whenever a change crossed into a notebook it kept (s2, s8). s0 is the no-op control. s4 and s5 are negative controls, redrawn nothing on purpose although the prefix rule would redraw all three notebooks for them; they show the size of a miss outside every notebook directory. A selector driven by the planner's reach would have sent s1, s2, s4–s8 to full and narrowed only s3, where redrawing 3D saves nothing; that rule itself was not implemented or tested.

## Gallery check faults

Each fault was seeded into the committed gallery of a disposable worktree, the engine and site rebuilt afresh (`make build`), and `tests/gallery.spec.ts` run whole (30 tests). Every case used the base engine (checksums in the build logs).

| Fault                                                 | Detected by `tests/gallery.spec.ts`                                |
| ----------------------------------------------------- | ------------------------------------------------------------------ |
| f1 a 3D card's dark WebP deleted                      | yes: "the 3D gallery shows every example with a current thumbnail" |
| f7 a 3D card's manifest fingerprint stale             | yes: same test                                                     |
| f10 a 2D curve card's SVG deleted                     | yes: "the 2D gallery shows every example with a current thumbnail" |
| f13 a loom card's SVG deleted                         | yes: "complex-map thumbnails pair the source and image planes"     |
| f2 a recursive-geometry card's SVG deleted            | **no**                                                             |
| f3 an oloid card's dark WebP deleted                  | **no**                                                             |
| f9 an oloid card's manifest fingerprint stale         | **no**                                                             |
| f4 a 3D card's light WebP truncated to 100 bytes      | **no**                                                             |
| f5 a 3D card's light WebP replaced by another card's  | **no**                                                             |
| f5 a 3D card's dark WebP replaced by another card's   | **no**                                                             |
| f6 a 2D card's SVG replaced by another card's         | **no**                                                             |
| f8 an obsolete WebP pair for no example               | **no** (harmless, but stale)                                       |
| f11 a spurious 3D SVG beside a card's valid WebP pair | **no** (the 3D loader prefers the SVG and shows it)                |
| f12 the manifest made invalid JSON                    | the build fails, so nothing was scored                             |

Which cards a test checks for a ready thumbnail (`count-cards.mjs` for the counts, the specs for the checks):

| Cards                                                                                                                     | Count         | Checked by                                                          |
| ------------------------------------------------------------------------------------------------------------------------- | ------------- | ------------------------------------------------------------------- |
| 2D, 3D and 4D curve cards (`data-example`)                                                                                | 88 + 171 + 45 | `gallery.spec.ts`, "… shows every example with a current thumbnail" |
| loom                                                                                                                      | 20            | `gallery.spec.ts` (complex-map pairs), `loom.spec.ts`               |
| escape                                                                                                                    | 10            | `escape.spec.ts`, both themes                                       |
| Newton                                                                                                                    | 6             | `newton.spec.ts`, both themes                                       |
| three bodies in space                                                                                                     | 8             | `three-body-space.spec.ts`                                          |
| garden 12, lace 15, shortening 7, planar three bodies and zoetropes 11, recursive geometry 4, relief 1, Menger 4, oloid 4 | 58            | none found                                                          |

So `tests/gallery.spec.ts` checks readiness for 324 of 406 cards and the whole suite for 348. "Ready" means a file of the expected name exists and the manifest's fingerprint matches; nothing checks that an image decodes, and stale pixels are invisible to any fingerprint check by design.

The full regeneration, the `git status --porcelain web/examples` check after it and human inspection are what keep the gallery's pixels current. An incremental miss would pass the gallery checks.

## What a kept gallery carries

`seed-base.sh` made a faulted copy of the committed gallery: two deleted 2D cards (one recursive-geometry overlay, one curve card), a truncated 3D WebP, a 3D WebP with another card's pixels, a 2D SVG with another card's drawing, an obsolete 3D pair and a spurious 3D SVG. Compared with the clean oracle (the committed gallery):

- Redrawing nothing kept every one: 2 files missing, 3 extra and 3 with wrong bytes, the manifest unchanged.
- Redrawing 3D alone (197 s) cleared the four 3D faults, including the obsolete pair and the spurious SVG, since the 3D directory is replaced whole. The three 2D faults remained: 2 files missing and 1 with another card's drawing.

A kept notebook keeps whatever is wrong in it, and the candidate does not notice (`results/kept.json`). Of these faults, the gallery checks would catch only the deleted curve card (f10); the others are among those they miss.

## Stale builds and planner inputs

- **A stale build is trusted.** The generator draws whatever `dist/` holds. With s2 built and its source then reverted, a 4D-only redraw still produced s2's 12 changed 4D files; rebuilt from the reverted source, the same redraw matched the committed gallery (`results/stale-build.json`). `make thumbnails` rebuilds first (its `build` prerequisite, unless `SKIP_BUILD`), and `make verify-change` and `make pre-pr` build before the thumbnail stage; running `node scripts/build-thumbnails.mjs` directly, or this harness, does not. A targeted `npx playwright test` neither rebuilds nor replaces a preview already serving its port, as `AGENTS.md` says.
- **Missing base.** With a base not in the clone, the planner reports an unsafe comparison and plans the full suite (route `make pre-pr`, which regenerates in full).
- **Untracked inputs.** An untracked stylesheet imported by `web/spatial/SpatialApp.tsx` is listed as added and reaches area `spatial`, owing artwork (228 Chromium spec files). An untracked module imported by `web/main.tsx` reaches the shell (250). An untracked module nothing imports owes no artwork, correctly, since nothing loads it. (`results/planner-probes.json`.)

## Failure and recovery

- **A failed generation** (s7, s7b) left its destination as it was. `scripts/thumbnail-gallery.mjs` stages every notebook beside the destination and swaps them in only after all succeed, and removes the staging directory when the generation throws.
- **A stopped process.** A generation stopped by `SIGTERM` or `SIGKILL` 40 s in left its destination byte-identical and its staging directory behind (in `web/` that is `web/.gallery-*`, which `.gitignore` covers). Each time the script had listed 5 processes descended from the generator, and none survived it. In a separate `SIGKILL` run, an unrelated process named `chrome-headless-shell`, started beforehand, survived. A clean run afterwards reproduced the committed gallery and does not remove the earlier staging directory. Each recovery is counted only because the second run succeeded and wrote its own timings for all 406 cards, which the seeded copy did not hold (for these three runs, from the generator's final log line and that file; the harness now also requires its exit status, and a stand-in generator that failed on its second run was reported as a failed recovery, not scored). (`results/interrupts.json`.)
- **The swap is not atomic against an exit.** Over an existing gallery it is eight renames: each of 2D, 3D, 4D and the manifest moves aside, then its replacement moves in. `swap-kill.mjs` ran the production `generateGallery` over a tiny gallery and stopped it before each rename in turn. An exception from any rename rolled the destination back to the old gallery entirely. An exit before rename 2, 4, 6 or 8 left one notebook or the manifest missing; before rename 3, 5 or 7, new notebooks beside old ones and the old manifest. A clean rerun restored a complete new gallery. The swap is synchronous, so a signal handler cannot interrupt it; an uncaught signal with the default action, `SIGKILL` or a crash in that window can. (`results/swap.json`.)

## History replay

`classify-paths.mjs` planned each changed path of each first-parent commit from `16eacea0` to `4cc7ba4f` on its own, on the commit's tree, with today's planner and policy (`results/history-paths.json.gz`, `results/history-plans.json.gz`). Today's policy did not exist when most of these merged; the replay says what it would plan for those changes now.

- 149 commits; 125 owe artwork; 46 of those changed gallery files.
- Of the 125: 34 full plans, 90 reaching the shell, 1 reaching areas alone (`91eb2ef1`: escape and Newton, no card changed, 179 of 224 Chromium spec files selected, no Go).
- What brings the shell in: the worker (49 commits), `web/planar-link.ts` (36), `web/main.tsx` (34), `web/engine-client.ts` (30), `cmd/wasm/main.go` (21), `web/examples/index.ts` (21), and the 3D and 4D notebooks' presets, links and types, which the shell imports.
- The optimistic path-prefix rule (`upper-bound.mjs`: each notebook directory reaches only its own cards, workshops none) would skip 3D in 4 commits and some notebook in 9. None of the 4 changed a card. That count bounds only this rule, not other designs. Against the files each commit changed it shows no miss, but committed changes are not an oracle for cards a selector skipped, and s2 and s8 show the rule is unsafe.

## The pre-PR critical path

From the successful local runs that regenerated thumbnails (`local-stage-records.json`, `critical-path.mjs`). Measured: when each stage started and ended. The thumbnail stage starts after the build; its 3D notebook waits for the Go stage; the Chromium suite starts when both it and the other checks have ended.

| Run                                  | Total   | Thumbnail stage | Other checks end | Chromium starts | Sooner if no thumbnails | Sooner if 2D only (80 s) |
| ------------------------------------ | ------- | --------------- | ---------------- | --------------- | ----------------------- | ------------------------ |
| `make pre-pr` a879354e               | 3,364 s | 25 s + 358 s    | 182 s            | 383 s           | 200.8 s                 | 200.8 s                  |
| `make pre-pr` 63846a19               | 3,564 s | 29 s + 525 s    | 359 s            | 554 s           | 195.0 s                 | 195.0 s                  |
| `make pre-pr` 0a805cac               | 3,200 s | 29 s + 200 s    | 100 s            | 228 s           | 128.2 s                 | 119.7 s                  |
| `make verify-change` (full) 7789b503 | 3,209 s | 29 s + 204 s    | 103 s            | 233 s           | 129.9 s                 | 123.9 s                  |
| `make verify-change` (full) 2d81fba7 | 3,329 s | 55 s + 375 s    | 233 s            | 430 s           | 197.0 s                 | 197.0 s                  |
| `make verify-change` (full) a06d6f23 | 3,133 s | 42 s + 202 s    | 118 s            | 244 s           | 126.2 s                 | 122.3 s                  |
| `make verify-change` (full) 640bea7b | 3,253 s | 35 s + 306 s    | 153 s            | 340 s           | 187.2 s                 | 187.2 s                  |
| `make verify-change` (full) 640bea7b | 3,147 s | 3 s + 245 s     | 117 s            | 248 s           | 131.8 s                 | 131.8 s                  |

The last two columns are counterfactual ceilings: they assume nothing else moves. Every one of these runs took the full route, where no selector applies, so their actual saving is zero. No affected-route run that owed artwork has been recorded since #898, so no measured affected route exists to set against.

Not measured, and the same with or without narrowing: the rebuild after regenerated artwork changes `web/examples`, the `tests/gallery.spec.ts` run (about 41 s locally for the whole spec here), and both-theme inspection, which a human does over the changed files either way.

Sensitivity, for a reader who wants a number per pull request: at the replay's rate (1 area-only commit in 125) and the largest ceiling above (201 s), a safe area-only selector would average under 2 s per artwork-owing pull request; at the prefix rule's rate (4 in 125), under 7 s. These are illustrative upper bounds, not estimates: the one area-only commit selected most of the Chromium suite, and the prefix rule is unsafe.

Two hazards would grow with a finer selector than whole notebooks, by reading `scripts/build-thumbnails.mjs` and `web/examples/index.ts`:

- **Order within a page.** The generator draws a notebook's cards in one page in a fixed order (the 3D notebook in fresh pages of 15), and overlays open over the study the earlier cards left. Lazily loaded styles and state carried from one capture to the next are part of what a card's bytes depend on. Redrawing a subset changes that sequence, so a per-card or per-kind selector would first need evidence that each capture is independent of what was drawn before it. The notebook-level candidate redraws whole notebooks in the usual order and so kept it.
- **Alternate representations.** The 2D loader prefers a WebP pair to an SVG for the same name, and the 3D loader an SVG to a WebP pair. A kept obsolete file of the preferred kind shows in place of a current one, and the gallery spec passes (f11). Full regeneration replaces each notebook's directory whole, so it leaves no such file.

## Operating cost

A narrowed generator would need an area-to-card map kept in step with every new overlay kind and notebook (nine 2D and three 3D overlay kinds today), a full fallback for every unclassified input, a check that kept files still match their fingerprints and decode, removal of obsolete and alternate files, and a periodic full regeneration to catch what the map missed. Its misses would be silent (above). Against a saving of seconds per pull request at best, the cost is not repaid.

## For #877 (F)

CI does not regenerate artwork. The evidence that a pull request's gallery is current is local: a full regeneration on the final candidate leaving `git status --porcelain web/examples` empty, which `make verify-change` enforces, and both-theme inspection. Since regeneration is byte-for-byte reproducible on the same environment, a clean status after a full run is a real check. CI's browser suite checks presence and fingerprints for 348 of 406 cards, and decoding and pixels for none. Neither selection policy changes this.

## Proposed follow-up (outside this decision)

The gallery checks leave 58 overlay cards without a readiness check, and none detects a corrupt image or a spurious alternate file (f2, f3, f4, f9, f11). The current-thumbnail test could walk every card the gallery lists, whatever its kind, and assert that each image decodes and that no file in `web/examples` is left without an example. That is a test change, independent of incremental generation, to open as an issue once the decision here is made.

## What was not run

- Cross-environment determinism (another machine, Linux, another Chromium).
- An implementation of the area-only rule, or any planner-driven selector.
- A changed generator, font or dependency: each owes full regeneration today; none was regenerated.
- History older than `16eacea0`, and the affected route with artwork: no such local run is recorded.
- A per-card selector inside the 3D notebook: no input the planner can see limits a change to particular 3D cards except a preset's own definition, which always arrives with the shell.
- Faster full generation (for example the 3D notebook in two pages at once): outside this question; not measured.
