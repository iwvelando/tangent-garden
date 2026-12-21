# #889 results: incremental thumbnails against a clean gallery

Base: `main` at `4cc7ba4f` (planner 2 `4937b3c90b5f0305`, policy 3 `84f28811e076fb97`). Every generation used the production build of the tree under test and Playwright's Chromium as locked in `package-lock.json` (`@playwright/test` 1.65.2), on one Apple MacBook Pro running macOS. Tools and commands are in [README.md](README.md); the compact results are under `results/`.

## Recommendation

**Retain full regeneration. Decline incremental thumbnails for now.**

- A clean full regeneration is exactly reproducible. Every run on this environment was byte-for-byte identical to the committed gallery. That makes full regeneration a cheap, trustworthy oracle; no tolerance is needed.
- A safe narrower scope almost never applies. Of the last 149 merged commits, 125 owed artwork. 34 were full plans, 90 reached the shell every page loads (the engine, the worker, `web/examples/index.ts`, shared modules, `style.css`, the notebooks' presets and links), and 1 reached lazily loaded areas alone. That commit changed no card.
- Where narrowing applies, it rarely saves time. The 3D notebook takes about 200 s, and the 2D and 4D notebooks finish within it in parallel (about 80 s and 14 s). A scope that still redraws 3D saves nothing, and even an unsafe path-prefix selector skips 3D in 4 of 125 commits. None of those 4 changed a card.
- The most the stage can save is small. Removing thumbnail generation entirely would bring the Chromium suite forward 120–201 s in the local full runs recorded, which took 3,133–3,564 s (3.8–6.0%). The expected saving of the safe selector is about 1 s per artwork-owing pull request; of the unsafe one, about 4 s.
- Misses would be silent. Inputs outside the preset fingerprint (renderer, style, layout, palette) change hundreds of files with every fingerprint unchanged. The gallery check cannot see stale or corrupt pixels. A missed card would reach `main` unnoticed.

Alternatives, for the owner's decision:

1. **Retain full (recommended).** No change to `make verify-change` or `make pre-pr`. Resolve #890 as not planned and keep #875 open or close it on the retained policy.
2. **Narrow scope: area-only changes.** Redraw only the notebooks or overlay kinds a plan's areas reach when it reaches no shell, engine or full path; anything else stays full. It would have applied to 1 commit in 149 and saves time only when the 3D notebook is not among the areas. It needs a maintained area-to-card map and a full fallback, which #890 would build.
3. **Go: the notebook-level candidate as tested.** Not recommended. It missed cards whenever a change crossed notebooks (below).

Separately from that decision, the fault matrix found gaps in `tests/gallery.spec.ts` that affect the full path too, proposed as a follow-up issue (below).

## Determinism

| Run                                    | Mode                              | Wall time | Against the committed gallery        |
| -------------------------------------- | --------------------------------- | --------- | ------------------------------------ |
| main, first                            | parallel                          | 200 s     | identical: 648 files, manifest bytes |
| main, second                           | parallel                          | 201 s     | identical                            |
| main                                   | serial (`make thumbnails`'s mode) | 291 s     | identical                            |
| separate worktree of `4cc7ba4f`        | parallel                          | 201 s     | identical                            |
| that worktree after `make build` again | parallel                          | 201 s     | identical                            |

Each scenario's full oracle (below) also matched the committed gallery everywhere the scenario could not reach. In parallel mode, 3D's 187 cards end at about 200 s, 2D's 174 at 75–83 s and 4D's 45 at 12–14 s (`results/timings.json`).

Untested: whether a different machine, GPU or Chromium produces the same bytes. Raster cards come from WebGL and canvas WebP encoding, so equality across environments should not be assumed.

## What can change a card

The preset fingerprint covers only a card's definition (`web/examples/index.ts`, `fingerprint`). Each of these changed files with every fingerprint unchanged in the scenarios below, or follows from the code that draws the card:

| Input                                                        | Cards it reached in the scenarios                                                    | Planner reach                               |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------ | ------------------------------------------- |
| A preset's own definition                                    | that card, both themes, and its fingerprint (s1)                                     | shell (presets are imported by the gallery) |
| Rename, delete, add or reorder a preset                      | old files gone, new files, manifest keys and order (s6)                              | shell                                       |
| The 3D renderer (`web/spatial/renderer.ts`)                  | 248 3D files and 12 4D files (the quaternion cards draw with it) (s2)                | shell                                       |
| The 3D notebook's stylesheet (canvas height, hence the crop) | 334 3D files (s3)                                                                    | area `spatial`                              |
| The shell's layout (`web/style.css` sidebar width)           | 200 3D and 5 4D files, no 2D (s4)                                                    | shell                                       |
| One dark palette ink (`web/palette.ts`)                      | 18 4D and 1 2D raster files, dark only; no 2D SVG, since SVG cards record roles (s5) | shell                                       |
| The shared ODE integrator (`engine/ode`)                     | generation failed at the zoetrope (s7, s7b)                                          | shell (engine)                              |
| Adaptive refinement (`engine/refine`, used by 2D and 3D)     | 8 2D SVGs and 28 3D files (s8)                                                       | shell (engine)                              |
| The generator, its crop and encoder settings, readiness wait | every card of its kind (by reading `scripts/build-thumbnails.mjs`)                   | artwork class                               |
| The browser, its WebGL stack and the WebP encoder            | every raster card (not exercised)                                                    | dependencies: full                          |

Raster cards do not change symmetrically: a small geometric change left some WebP files byte-identical under lossy encoding (s4: 105 dark, 95 light).

## Scenario matrix

Each scenario was applied to a worktree of `4cc7ba4f`, rebuilt, planned and regenerated in full (the oracle). The candidate redrew the notebooks an optimistic path-prefix selector would choose (`upper-bound.mjs`) and kept the rest from the committed gallery.

| Scenario                           | Plan           | Oracle: what changed                                        | Candidate redrew | Candidate against oracle | Oracle / candidate time |
| ---------------------------------- | -------------- | ----------------------------------------------------------- | ---------------- | ------------------------ | ----------------------- |
| s0 no-op                           | none           | nothing                                                     | nothing          | identical                | 201 s / 0 s             |
| s1 one 3D preset's tube width      | shell          | 2 files, 1 fingerprint                                      | 3D               | identical                | 199 s / 201 s           |
| s2 3D renderer's key light         | shell          | 260 files (3D and 4D)                                       | 3D               | **12 4D files stale**    | 198 s / 201 s           |
| s3 3D canvas height                | area `spatial` | 334 3D files                                                | 3D               | identical                | 199 s / 197 s           |
| s4 shell sidebar width             | shell          | 205 files (3D and 4D)                                       | none             | 205 files stale          | 202 s / 0 s             |
| s5 one dark palette ink            | shell          | 19 files (4D and 2D raster)                                 | none             | 19 files stale           | 199 s / 0 s             |
| s6 3D rename, delete, add, reorder | shell          | 4 files gone, 4 new, 2 keys each way, 3D order              | 3D               | identical                | 199 s / 215 s           |
| s7, s7b ODE error estimate         | shell          | generation failed at a zoetrope card; destination untouched | 2D               | not compared             | failed                  |
| s8 refinement tolerance            | shell          | 36 files (2D and 3D)                                        | 2D               | **28 3D files stale**    | 199 s / 75 s            |

The candidate was exact whenever a change stayed inside the notebook it redrew, including the structural case, which redraws a whole notebook and so removes obsolete files and keeps order. It missed cards the moment a change crossed a notebook (s2, s8). s4 and s5 show what any selector must not skip: changes outside every notebook directory. A planner-reach selector sends s2, s4, s5 and s8 to full, and so would have been correct on every scenario here; it narrows s3 alone, where redrawing 3D saves nothing.

## Gallery check faults

Each fault was seeded into the committed gallery of the worktree, the site rebuilt and `tests/gallery.spec.ts` run whole (30 tests).

| Fault                                                   | Detected                                                           |
| ------------------------------------------------------- | ------------------------------------------------------------------ |
| f1 a 3D card's dark WebP deleted                        | yes: "the 3D gallery shows every example with a current thumbnail" |
| f7 a 3D card's manifest fingerprint stale               | yes: same test                                                     |
| f2 a 2D overlay card's SVG deleted (recursive geometry) | **no**                                                             |
| f3 a 3D overlay card's dark WebP deleted (the oloid)    | **no**                                                             |
| f9 a 3D overlay card's manifest fingerprint stale       | **no**                                                             |
| f4 a 3D card's light WebP truncated to 100 bytes        | **no**                                                             |
| f5 a 3D card's light WebP replaced by another card's    | **no**                                                             |
| f5 a 3D card's dark WebP replaced by another card's     | **no**                                                             |
| f6 a 2D card's SVG replaced by another card's           | **no**                                                             |
| f8 an obsolete pair of WebP files for no example        | **no** (harmless, but stale)                                       |

The current-thumbnail test checks the cards with `data-example`: 88 2D, 171 3D and 45 4D. The 102 overlay cards (86 2D: loom, garden, lace, shortening, three bodies, recursive, escape, Newton, relief, zoetrope; 16 3D: three bodies in space, Menger, oloid) carry other attributes and are not checked. "Ready" means a file exists with a matching fingerprint; nothing checks that an image decodes. Stale pixels are invisible to any fingerprint check by design.

So the full regeneration, its `git status --porcelain web/examples` check and human inspection are what keep the gallery's pixels current. An incremental miss would pass the gallery spec.

## Failure and recovery

- A generation that fails part way (s7, s7b: a zoetrope card's wait timed out under a changed engine) left its destination exactly as it was, with no staging directory behind. `scripts/thumbnail-gallery.mjs` stages every notebook and swaps them in only after all succeed.
- A generation stopped by `SIGTERM` or `SIGKILL` 40 s in (`run-interrupt.sh`) left its destination byte-identical, and left its staging directory behind (in `web/`, that is `web/.gallery-*`, which `.gitignore` covers). No browser process survived it. The next full generation into the same destination reproduced the clean gallery exactly; it does not remove the earlier staging directory.
- Not run: a kill during the swap itself. By reading the code, the swap is four renames with an undo list, which recovers from an exception but not from a kill between renames.

## History replay

`classify-paths.mjs` planned each changed path of each first-parent commit from `16eacea0` to `4cc7ba4f` on its own, on the commit's tree, with today's planner and policy (`results/history-paths.json.gz`, `results/history-plans.json.gz`).

- 149 commits; 125 owe artwork; 46 of those changed gallery files.
- Of the 125: 34 full plans, 90 reaching the shell, 1 reaching areas alone (`91eb2ef1`, escape and Newton, no card changed).
- What brings the shell in: the worker (49 commits), `web/planar-link.ts` (36), `web/main.tsx` (34), the engine bridge `cmd/wasm` (21 for `main.go`), `web/engine-client.ts` (30), `web/examples/index.ts` (21), and the 3D and 4D notebooks' presets, links and types, which the shell imports.
- An optimistic path-prefix selector (`upper-bound.mjs`: each notebook directory reaches only its own cards, workshops none) would skip 3D in 4 commits and some notebook in 9. None of the 4 changed a card. Against the files each commit actually changed it shows no miss, but committed changes are not an oracle for cards a selector skipped, and s2 shows it is unsafe.

## The pre-PR critical path

From the successful local runs that regenerated thumbnails (`local-stage-records.json`): the thumbnail stage starts after the build and its 3D notebook waits for the Go stage; the Chromium suite starts when it ends.

| Run                                  | Total   | Thumbnail stage | Checks end | Chromium could start sooner by, at most |
| ------------------------------------ | ------- | --------------- | ---------- | --------------------------------------- |
| `make pre-pr` a879354e               | 3,364 s | 358 s           | 182 s      | 201 s                                   |
| `make pre-pr` 63846a19               | 3,564 s | 525 s           | 359 s      | 195 s                                   |
| `make pre-pr` 0a805cac               | 3,200 s | 200 s           | 100 s      | 128 s                                   |
| `make verify-change` (full) 7789b503 | 3,209 s | 204 s           | 103 s      | 130 s                                   |
| `make verify-change` (full) 2d81fba7 | 3,329 s | 375 s           | 233 s      | 197 s                                   |
| `make verify-change` (full) a06d6f23 | 3,133 s | 202 s           | 118 s      | 126 s                                   |
| `make verify-change` (full) 640bea7b | 3,253 s | 306 s           | 153 s      | 187 s                                   |
| `make verify-change` (full) 640bea7b | 3,147 s | 245 s           | 117 s      | 132 s                                   |

The last column assumes no thumbnail work at all; a narrowed generator that keeps 2D (about 80 s) or 4D (about 14 s) saves at most 6 s less. No affected-route run that owed artwork has been recorded since #898. Such a run would select every Chromium spec whenever it reaches the shell, so its total is close to a full run's. The figures are measured stage times; the savings are projections from them.

**Expected saving per artwork-owing pull request**, projecting from the history: a safe area-only selector, 1 in 125 commits × at most about 130 s ≈ 1 s; the unsafe prefix selector, 4 in 125 × about 120–130 s ≈ 4 s. Both are under 0.2% of a full local run.

Two hazards would grow with a finer selector than whole notebooks, by reading `scripts/build-thumbnails.mjs` and `web/examples/index.ts`:

- **Order within a page.** The generator draws a notebook's cards in one page in a fixed order (the 3D notebook in fresh pages of 15), and overlays open over the study the earlier cards left. Lazily loaded styles and state carried from one capture to the next are part of what a card's bytes depend on. Redrawing a subset changes that sequence, so a per-card or per-kind selector would first need evidence that each capture is independent of what was drawn before it. The notebook-level candidate redraws whole notebooks in the usual order and so kept it.
- **Alternate representations.** The 2D loader prefers a WebP pair to an SVG for the same name, and the 3D loader an SVG to a WebP pair. A kept obsolete file of the preferred kind would show in place of a current one, and the gallery spec would pass (compare f8). Full regeneration replaces each notebook's directory whole, so it leaves no such file.

## Operating cost

A narrowed generator would need an area-to-card map kept in step with every new overlay kind and notebook (twelve 2D and three 3D overlay kinds today), a full fallback for every unclassified input, a check that kept files still match their fingerprints, and a periodic full regeneration to catch what the map missed. Its misses would be silent (above). Against a saving of seconds per pull request, the cost is not repaid.

## For #877 (F)

CI does not regenerate artwork. The evidence that a pull request's gallery is current is local: a full regeneration on the final candidate leaving `git status --porcelain web/examples` empty, which `make verify-change` enforces, and both-theme inspection. Since regeneration is byte-for-byte reproducible on the same environment, a clean status after a full run is a real check, not a formality. CI's `tests/gallery.spec.ts` checks presence and fingerprints of the curve cards only. Neither selection policy changes this.

## Proposed follow-up (outside this decision)

The gallery spec's current-thumbnail test leaves the 102 overlay cards unchecked and does not detect a corrupt image (f2, f3, f4, f9). It could walk every card the gallery lists, whatever its kind, and assert that each image decodes. That is a test change in `tests/gallery.spec.ts`, independent of incremental generation.

## What was not run

- Cross-environment determinism (another machine, Linux, another Chromium).
- A kill during the swap's renames (by code reading only, above).
- A changed generator, font or dependency: each is classified full by the planner today; none was regenerated.
- The planner under missing history or an untracked dependency: its full fallback for an unsafe comparison and its reading of untracked files are covered by `scripts/verify-plan.test.mjs` (#879) and were not repeated here.
- A per-card selector inside the 3D notebook: no input the planner can see limits a change to particular 3D cards except a preset's own definition, which always arrives with the shell.
- Faster full generation (for example the 3D notebook in two pages at once): outside this question; not measured.
