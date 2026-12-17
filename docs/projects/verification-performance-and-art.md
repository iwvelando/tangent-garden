# Verification, performance and art in motion

Tangent Garden should make a mathematical relationship visible, keep it responsive enough to explore, and give a physical object the same relationship as the drawing. This project adds two waves and a few follow-ups to the [capacity and exploration brief](fluent-exploration-capacity.md) and the [physical-art workshop](physical-dynamics-fractals.md). The waves can proceed independently. GitHub issues hold assignments, measurements, decisions and verification. Follow [Project delivery](../contributing.md#project-delivery).

The next [three waves of printable sculpture](sculpture-sections-and-motion.md) explore Menger sections, tactile topology and mathematical objects set in motion by hand.

## Wave M — Verification that scales

A new study should still land with tests that demonstrate its mathematics, its interaction and its exported artwork. Place an exhaustive check at the least expensive layer that can reproduce the failure. Keep browser tests for the faults that require a browser, including incorrect control wiring, stale results, Safari behavior and files that differ from the live art. Require a replacement test to detect the fault before retiring repeated work.

Four changes make this practical. Cancel superseded revisions of the same PR while preserving independent PRs, final-head verification, verified-tree reuse and production deployment. Trial a smaller Chromium matrix against measured queue delays and the existing slow-runner margin. Pilot test consolidation on the spatial preset layer and SVG export journeys. Balance native race shards by measured duration while preserving every test, example and fuzz target. The existing [video-test transfer improvement](https://github.com/iwvelando/tangent-garden/issues/433) serves the same goal.

Judge an experiment by time to an actionable failure, time to green and total runner-minutes, comparing both isolated and overlapping PRs. Keep the normal targeted TDD and final verification procedure. Record the selected matrix and how to maintain it in the contributor guide when it ships.

The next [verification project](verification-for-the-change.md) builds on this scheduling work to reduce repeated checks across revisions and preserve coverage of affected behavior.

[Wave M milestone](https://github.com/iwvelando/tangent-garden/milestone/13) · [CI parent](https://github.com/iwvelando/tangent-garden/issues/666)

| Assignment | Outcome |
| --- | --- |
| [#667](https://github.com/iwvelando/tangent-garden/issues/667) | Cancel superseded PR work safely. |
| [#668](https://github.com/iwvelando/tangent-garden/issues/668) | Decide the Chromium matrix from overlapping and isolated runs. |
| [#669](https://github.com/iwvelando/tangent-garden/issues/669) | Preserve regression detection while reducing repeated preset exports. |
| [#670](https://github.com/iwvelando/tangent-garden/issues/670) | Balance Go race shards using recorded durations. |
| [#433](https://github.com/iwvelando/tangent-garden/issues/433) | Reduce the cost of sending actual exported video to the test decoder. |

## Computation and exploration follow-ups

- **Complex Loom movies.** Measure the cost of rendering paired SVG markup, parsing it and serializing it again for each movie frame. A fixed grid with a traveling marker distinguishes changes to the marker from changes to the geometry. Compare a camera flight and a moving map before sharing any cached paths.
- **Julia movies.** Measure whether a single export can reuse its bounded numerical field and pixel buffers between frames. A coarse frame following a complete one, a canceled export and a palette change must each produce the right pixels. Both movie experiments belong to [CAP7](https://github.com/iwvelando/tangent-garden/issues/587), with accepted changes delivered through [CAP8](https://github.com/iwvelando/tangent-garden/issues/590).
- **Physical packages.** [The workshop follow-up](https://github.com/iwvelando/tangent-garden/issues/682) copies each separate trajectory's 3MF directly into its assigned range in the transfer buffer and compares time, allocation and archive contents. Keep the existing [expression evaluator](https://github.com/iwvelando/tangent-garden/issues/501) and [plaque validator](https://github.com/iwvelando/tangent-garden/issues/600) investigations as the owners of those measured bottlenecks.
- **[Camera flights](https://github.com/iwvelando/tangent-garden/issues/680).** Wherever a user authors key views, **+ Return to view 1** appends the first camera as a closing leg. Offer it alongside **+ Add the drawing’s view** with visible spacing even when the actions wrap. **Show** on the first key still previews that view. This applies both to a flight as the motion and to a flight accompanying another animation, including [the Mandelbrot and Julia planes](https://github.com/iwvelando/tangent-garden/issues/660).
- **[Complex Loom controls](https://github.com/iwvelando/tangent-garden/issues/681).** Keep sampling and line weight reachable for every source family. Reserve **Source settings** for grid and circle parameters. A base-study curve exposes its **Path** selector directly and has no empty disclosure.

## Wave N — Art in motion and in hand

[Wave N milestone](https://github.com/iwvelando/tangent-garden/milestone/14)

| Feature | Digital or geometry assignment | Physical outcome |
| --- | --- | --- |
| [Moiré dial](https://github.com/iwvelando/tangent-garden/issues/671) | [Explore the two plates](https://github.com/iwvelando/tangent-garden/issues/672) | [Two rotating print parts](https://github.com/iwvelando/tangent-garden/issues/673) |
| [Elliptic billiards](https://github.com/iwvelando/tangent-garden/issues/674) | [Reveal a confocal caustic](https://github.com/iwvelando/tangent-garden/issues/675) | [Assess the finite engraving](https://github.com/iwvelando/tangent-garden/issues/676) and [deliver the admitted plaque](https://github.com/iwvelando/tangent-garden/issues/683) |
| [Two shadows, one sculpture](https://github.com/iwvelando/tangent-garden/issues/677) | [Prove the silhouette pair](https://github.com/iwvelando/tangent-garden/issues/678) | [Explore and print the turning solid](https://github.com/iwvelando/tangent-garden/issues/679) |

### The moiré dial

Two plates carry curved spokes. Hold the 33-spoke plate fixed and turn the 36-spoke plate through 10°. Three broad bands sweep through 120° while the front plate advances by just one spoke. Let the explorer separate the plates, inspect each simple pattern and bring them back together. Save the combined image and its motion from the ordinary export controls.

At a fixed radius, spoke counts give a difference of three angular cycles. Rotation of the upper plate advances the beat by twelve times that angle. The curvature can vary the phase with radius and give the bands their sweep. The authored dial is a reference case for the mathematics and the artwork.

To reproduce the concept sketch, take radius `r` as a fraction of the outer radius, polar angle `θ` and upper-plate rotation `α` in radians. Between the hub and rim, fill points where the cosine of the plate’s phase exceeds −0.05. Use phase `33θ + 3.8(r − 0.24)` for the fixed plate and `36(θ − α) − 4.5(r − 0.24)` for the turning plate. These drawing proportions are a starting point for exploration. At print scale the web and slot checks determine admissible dimensions.

For the physical dial, scale the same two patterns into flat, individually printable objects with a hub, a rim and adjustable running clearance. Measure webs and open slots along the curved paths, particularly near the hub. The assembly should turn without a filament change within either plate. Reuse the workshop’s editable printer profiles, millimeter geometry, 3MF readback and Bambu Studio layer review.

### A caustic drawn by one bouncing ray

A ray reflects inside an ellipse. As its chords accumulate, they trace the outline of an inner confocal ellipse without drawing that ellipse directly. Start from a periodic Poncelet example. Slide the launch point along the outer ellipse while preserving the inner caustic, then compare a nearby trajectory that continues weaving over the displayed bounce range. A finite near-return alone cannot establish periodicity. [Geometry of elliptic billiards](https://doi.org/10.1007/s00022-021-00606-2)

Make the first few reflections legible and the dense final figure worth saving. Seeking should reproduce the same finite chord prefix. A physical follow-up assesses a finite engraving at the selected width, gap and scale. If a legible plaque is admitted, carry the chosen chords into the workshop. The digital study stands on its own.

### Two shadows, one sculpture

Turn a single solid by a quarter revolution. A flower seen from the front becomes an arch from the side. Show the turning object beside its two orthographic silhouettes so the viewer can understand which parts serve each outline. Start with one deliberately constructed pair. [Silhouettes and bounding volumes](https://www.sciencedirect.com/science/article/pii/S1077314296905081)

Intersect the perpendicular extrusions of compatible silhouettes, then project the resulting solid onto both planes and compare it with both targets. Include its foot in those projections. A usable first piece needs a connected watertight mesh, printable walls, useful bed contact and a viable orientation. Carry the proved pair into the explorer and the workshop; bring any change to the signature outlines back for a design decision.

## Acceptance

Use the real calculation path for exploration, links, stills and motion. Keep study state, camera and geometry ownership consistent with the notebook that hosts the work. Check the actual exported files independently. For print assignments, owner-approved Bambu Studio slices and independent geometry/file checks provide the fabrication evidence. Physical printing is optional. Put shipped definitions, interfaces and usage in their permanent guides.
