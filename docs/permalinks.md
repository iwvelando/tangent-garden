# Portable study links

Copy link automatically chooses the shorter eligible full-study or compact encoding. Both carry the study in the URL itself. There is no study upload, registry, storage lookup, account, or server to provision. A compatible self-host needs the decoder and frozen baseline data for the link's version.

## Wire format and versions

`ShareLink` reads the notebook when Copy link is clicked. The garden, hyperbolic lace, and curve-shortening overlays check the outgoing study against the reader’s schema and name the field if a value cannot be shared. `writeStudyLink` synchronously JSON-materializes that study before compression starts, so later edits cannot change either candidate. Each candidate uses UTF-8 JSON, native `CompressionStream("deflate-raw")`, then unpadded base64url in `#s=<token>`:

- **v1:** `{ "v": 1, "notebook": "2d" | "3d" | "4d", "study": <full study> }`.
- **v2:** `{ "v": 2, "notebook": "2d" | "3d" | "4d", "delta": <object patch> }`.

Version and notebook select exactly one immutable baseline and patch contract. There is no redundant baseline identifier. The writer compresses both eligible candidates with the same production compressor and compares final token lengths; v1 wins ties. Each candidate's size eligibility is independent, so a full candidate exceeding a limit does not prevent a valid compact link. Raw writer inputs containing null, unsupported structure or reserved keys use v1 when it fits. The writer serializes data; it does not perform notebook conformance.

`studyHref` preserves the page's origin, subpath and unrelated query parameters, selects the notebook with `?study=3d` or `?study=4d` (no selector for 2D), and puts the data in the fragment. Browsers do not send fragments to the server. Compression is not encryption. The token is data, not a hash or lookup key.

## Frozen baseline policy

[`web/study-link-baselines-v2.ts`](../web/study-link-baselines-v2.ts) contains one complete, JSON-materialized `presetStudy(0)` snapshot per notebook, captured at revision `6e7c35d69335b6b83688f5d8178063750345e5c3`. The first presets give substantial savings across all three notebooks without a maintained preset registry. The snapshots are literal JSON strings, with no imports from live defaults, presets, renderers or notebook modules. Parsing yields fresh data on every read. The module is about 6.7 KB of source (2.6 KB gzipped).

Published baseline data and patch semantics are append-only. Never regenerate v2 data after a preset or default changes. A new baseline set or incompatible patch contract requires a new version, retaining all older supported decoders and data. Fixed independently generated tokens and baseline checksums protect this contract.

Baselines freeze saved input data, not engine algorithms. They do not promise identical pixels after arbitrary numerical or rendering changes. Older app versions cannot read newer formats; compatible self-hosts must retain the corresponding baseline data.

## v2 patch semantics

1. The root delta is an object. `{}` retains the complete baseline study.
2. An omitted object member retains its baseline value. Scalars, including `0`, `false` and `""`, replace it exactly.
3. Object members compare in any order; arrays compare in order. Unchanged data needs no patch, however its members are ordered. Object patches recurse into a baseline object, or into an empty object if the baseline at that key is absent, scalar or array. An empty patch retains an existing object; clearing its members requires explicit deletions.
4. `null` at a patch object's member deletes that member. Deleting an absent member is an idempotent no-op. Nested deletions and optional-field absence are preserved.
5. Arrays replace in full, including empty arrays, preserving order, length and literal contents. Array indices are never merged. An array's entire subtree is literal data: null anywhere inside it is invalid. Current study schemas do not accept null data, so null is reserved for deletion elsewhere in v2.
6. Restored studies own fresh storage. Changing a decoded study cannot change another decode or the frozen snapshots.

For example, `{ "camera": { "x": 0 }, "probe": null, "animation": { "tracks": [] } }` retains the baseline's other camera values, removes the probe member, and replaces the tracks with an empty list.

Exactness is equality in the existing JSON-serialized data domain. Configuration for inactive modes, optional presence, numeric values, stored expression and bounds text, layer choices, manual cameras and animation settings all survive. JSON's normalization of undefined and negative zero still applies. A scalar field that stores only an evaluated number cannot preserve the spelling originally typed into that field. Theme, color scheme, computed geometry, playback position and export settings remain outside the study.

## Reading and untrusted input

The reader restores the full raw study before handing it to `planarStudy`, `spatialStudy` or `tesseractStudy`. The ordinary schemas then validate every field, reject unknown fields and supply historical compatibility defaults; Go validates numerical limits. In particular, older 3D links retain historical line weights and probe-presence behavior, and 4D links retain object-specific defaults. Compact omissions are expanded from the frozen snapshot, never today's defaults. Planar layers include independent `definitionGuides` (Fourier, Lissajous and roulette guides) and `rollingGuides` (the Rolling study's circle or curve, arm and markers). Older links inherit both from their conformed `layers.lines` value. Legacy phrase events that set `lines` inherit that same combined behavior unless they explicitly set the new flags. The frozen compact baselines remain unchanged.

A 24-cell study saves its orthogonal or perspective shadow or `section` mode, the ordinary slice/count/spread, the eye `distance` (active only in perspective, 2.05–20), and `config.cell24`: `selected` (0–23, the cell centered on that dual vertex) and `view` (`cell` or `crystal`). Links made before it carry no `cell24` field and open their own objects unchanged; a 24-cell link without it opens cell 1 and one cell. Absent mode retains the orthogonal shadow. Links made before the perspective shadow open their orthogonal or section drawings unchanged; the distance they carry is inactive there. The `crystal` motion is a shared-plane passage with alternating emphasis; `cell24.emphasis` is transient and a link accepts it only when absent or zero. The tesseract and its 16-cell (`object: cell16`) save the same modes and fields, with `config.cell16`: `selected` (0–7, the cube centered on that 16-cell vertex), `view` (`cell` or `crystal`) and the transient `emphasis` (absent or zero), the tesseract's slice/count/spread limits and the eye `distance` active only in perspective. Links made before it carry no `cell16` field and open unchanged; a link to it without the field opens cube 1 and one cube. The paired 4D weave also saves `weave.path` (`latitude`, `flower`, `great-circle`, `lissajous` or `polygon`), `amplitude` and `petals`, the great circle's `tilt`, the Lissajous curve's whole `azimuthal` and `polar` frequencies, and a polygon's `vertices`, a list of at most 12 `{u, v}`. Their absence preserves the original latitude, zero amplitude, five petals, tilt 0 and the frequencies 2 and 1; links made before polygons carry no vertices. Each path reads only its own fields, and a study keeps a polygon's vertices while another path is chosen. It also saves `weave.sampling` (`path` or `neighborhood`), and the neighborhood's `width` (a fraction of the path's period, above 0 and at most 1) and whole `nearby` fiber count (1–32); absent sampling is the whole path, and absent fields open a neighborhood at width 1/8 with 17 fibers. Links made before neighborhoods carry none of them and open unchanged, and a study keeps the neighborhood's fields under the whole path. `weave.transport` is true while a marked point is carried, and `weave.phase` is its starting phase φ₀ in radians (absent 0); links made before them carry no point, and a study keeps the phase while the point is not carried. `weave.selected` retains the original parameter-sample index even when pole-coincident fibers share one drawing; `view` and `diagramView` save its two cameras. Tracing progress and its `trace` offset remain transient (only zero is accepted in a link). See [the spherical flower](tesseracts.md#spherical-flower). A root journey saves `config.root`: `radius`, `sheet` (`plus` or `minus`), `from` and `to`, with `samples` as its interval count and `view` and `diagramView` as its two cameras. Links made before it carry no `root` field and open unchanged; a journey link without it opens the object's defaults. A translated circle also saves the center's `offset`, in radii, and `direction`, in radians; links made before translated circles carry neither and open the origin circle they drew. A higher root saves its `degree` (2–6) and its initial sheet's turn `branch` (0–5, absent for 0), so `w(0) = σ ω^branch ⁿ√z(0)` with σ the `sheet` sign; the notebook writes `sheet` alone for the square root and `sheet: "plus"` with `branch` otherwise. Links made before higher roots carry neither and open the square root they drew. A noncircular source saves `path` (`ripple` or `fourier`, absent for the circle), the ripple's `ripple` (0–3) and whole `frequency` (−12 to 12), and the Fourier loop's `terms`, at most 16 `{frequency, radius, phase}` (whole frequencies within ±64, radii 0–1,000, phases within ±10⁶). A study keeps each path's fields while another path is chosen, and a link carries them too; links made before paths carry none and open the circle. A fractional frequency, a loop that does not move, a path within `r/20` of `z = 0` and one over the point budget are refused by the engine under their fields. The worker refuses a fractional degree or turn, a turn of n or more and `minus` at odd degree, each under its field. Its `trace` progress is transient: a link accepts it only when absent or zero. See [the root journey](tesseracts.md#the-root-journey). A quaternion Julia slice (`object: quaternion`, section mode) saves `config.quaternion`: `c`, four numbers, real part first; `window`; whole `cells`, `cap` and `sections`; `level`; and `orbit`, the circle motion's radius. The engine refuses each out of range under its field (`|c| ≤ 4`, window 0.01–8, an even 4–256 cells, cap 4–2,048, level 1 to the cap less 3, 0–25 sections), and the worker refuses fractional counts and a radius outside 0–1. It uses the ordinary `angles` and `slice`. Its `passage` progress is transient: a link accepts it only when absent or zero. Links made before it carry no `quaternion` field and open their own objects unchanged. See [quaternion Julia slices](tesseracts.md#quaternion-julia-slices). Every 4D study may save `path`, the key views **Fly through key views** flies: `style` (`steady` or `smooth`), optional `ease` and `easingFactor` (0–1), and at most 12 `keys`, each `{ name, yaw, pitch, zoom, panX, panY, turns, leg?, companion? }` within pitch ±1.5, zoom 0.2–8, whole turns −8…8 (0 for the first) and leg 0.1–10, with `companion` the second pane's view in paired views. `camera: "path"` flies them beside the object's own motion and is refused with a phrase or `motion: "path"`; a link that flies without `path` is refused, while one with too few views opens and Play names them. Links made before flights carry neither and hold the view.

A hyperbolic lace link may carry `lace.physical`, its Make physical settings ([usage](usage.md#make-a-lace-physical)), once the workshop has been opened. These are:

- `version` (1);
- `open` (true while the workshop is open, so the link reopens it);
- `treatment` (`raised` or `recessed`), `diameter`, `line`, `floor` and `relief` in millimeters;
- `lines` (`motif`, `sides` or `both`) and `rim` (`motif`, `rim` or `crop`);
- `clip` (a fraction of the disk's radius; absent for an automatic clean rim), `simplify` and `faceDown` (absent when off), and `grid` (absent for the automatic step);
- `shape` (`bowl`; absent for the disk), and a bowl's `band` and `lip` in millimeters (absent when automatic), `foot` (its diameter in millimeters, absent for none), `stand` (`foot` to print on it; absent on the lip), and `slope` (the overhang limit in degrees; absent for upright sides). A study keeps them while the disk is chosen, and keeps `stand` while there is no foot; neither the disk nor a bowl without a foot reads them;
- `profile`, every printer value with its own `version` (1), `id`, `name`, `envelope` (three lengths), `nozzle`, `extrusionWidth`, `layerHeight`, `firstLayer`, `xyDetail`, `xyGap`, `zDetail`, `calibrated`, `wall`, `strut`, `floor` and `gap`;
- `mount`, a disk's [hidden keyhole](usage.md#a-hidden-keyhole), as a study's `mount` below; absent for a flat back, and kept while the bowl is chosen, whose request leaves it out. Links made before it carry none and open with a flat back.
- `eye`, an openwork disk's [hanging eye](usage.md#a-hanging-eye): `style` (`tab` or `rim`), `opening` in millimeters, `turn` in degrees (absent for 0), and `material`, a tab's `root` and a hole's `band` in millimeters (each absent when automatic). Each length is 0–300, as Go bounds it; Go refuses 0 under its control. A study keeps `root` while the hole is chosen and `band` while the tab is, and only the style chosen reads its own. Absent for no eye, and kept while the bowl is chosen, whose request leaves it out. Links made before it carry none and open without an eye.

The profile travels by its values, never by a printer's name alone, so a recipient whose build lacks that printer gets the same checks. Its citations stay with the build's defaults and are never in a link. Links made before it carry no `physical` field and open the lace as before. The workshop then starts from its defaults, with lines as the study draws them.

Links made before bowls carry no `shape` and open the disk. The schema bounds each value as Go does: diameter 10–300, the clip 0.05–0.98 and the grid 0.05–1, a band at most 80, a lip at most 60, a foot at most 300 and a slope at most 90 (Go refuses a band past a third of the way to the crown, a lip outside the wall to 20 mm more and a slope outside 20–80° under their controls), and the profile's envelope at most 2,000, nozzle and extrusion width 5, layer heights 2, finest values and minima 50, its `id` at most 64 characters and `name` 120. Unknown members, damaged values and an incomplete profile are refused by their field. A settings or profile version newer than this build reads is refused under `lace.physical.version` or `lace.physical.profile.version`, saying a newer version is needed; the study beneath is left as it was. Go refuses the exclusive bounds (a line or relief of 0) and a crop's radius past 0.95 under their controls when the plaque is prepared. The prepared solid, the job and the file never enter a link.

A 2D link may carry `physical`, the Make physical settings for its curves or engraving ([usage](usage.md#make-a-study-physical)), and a garden `garden.physical`, its packing's, once the workshop has been opened. These are:

- `version` (1) and `open` (true while the workshop is open, so the link reopens it);
- `treatment` (`raised` or `recessed`), `diameter` (10–300), `line`, `floor` and `relief` (each 0–20) in millimeters;
- for a study, `roles` (`curve`, `construction` and `construction-lines`; absent for the curve and construction), `rim` (`frame` or `open`) and `disk` (`x`, `y` within ±10⁶ and `radius` up to 10⁶, in the study's units; absent for the whole drawing);
- `tolerance` (0.001–1) and `grid` (0.05–1), absent for automatic, and `simplify` and `faceDown`, absent when off;
- `profile`, every printer value, as the lace's;
- `mount`, the [hidden keyhole](usage.md#a-hidden-keyhole) or [bonded hanger](usage.md#a-bonded-hanger), absent for a flat back:
  - `kind` (`keyhole` or `bonded`);
  - for a bonded hanger, `bond` and `pads`: `size`, with `spread` (absent for the suggestion), `height` (absent to match the hanger) and `at`, two coordinates (absent for the suggestion). A bonded hanger carries no `seats`, `spread` or `thicken`, and a link's are left out of its request;
  - `fastener`: `head`, `headHeight` and `shank`, an optional `name` (at most 120 bytes) and `standoff` (absent for the window's middle);
  - `fit` (a side), `travel`, `lip`, `skin`, `window` and `sag`;
  - `thicken: true` once the back may grow, and `turn`, any finite number of degrees, absent upright;
  - `seat`, two coordinates, absent for the suggested seat (a pair's center with two seats);
  - `seats: 2` for two seats, absent for one, and `spread`, absent for half the plaque's diameter;
  - `entry`, `throat`, `chamber` and `depth`, each absent to follow the fastener and fit.

  Every length is 0–300 mm and each seat or spacer coordinate within ±300. Go refuses a fit or spacer size of 0, and the seat's and spacers' own bounds, again when the plaque is prepared.

The source is never in `physical`: the recipient's workshop freezes it from the link's own study or garden. Go refuses the exclusive bounds again when the plaque is prepared: a line or relief of 0, a disk radius of 0, and a rim or disk on a garden. Links made before it carry no `physical` field and open the study alone; the workshop then starts from its defaults, a 120 mm raised plaque with a frame and lines as the study draws them. The prepared solid, the job and the file never enter a link. Links made before the keyhole carry no `mount` and open with a flat back; links made before two seats carry no `seats` and open with one; every link made before the bonded hanger has `kind: "keyhole"` and opens unchanged. The wall guide's paper is a preference kept on the device, never in a link.

Recursive geometry may carry `recursive.physical` and the Mandelbrot and Julia sets `escape.physical`, the [fractal relief](usage.md#make-a-fractal-physical)'s settings, once the workshop has been opened: a study's fields above without `roles`, with `tolerance` opening at 0.2. The recursive figure, generation and ratio are the study's own `recursive` fields, and the escape-time parameter and views are `escape`'s. `escape.physical` adds `contour`, the contour the workshop keeps:

- `plane` (`parameter` or `dynamical`) and `field` (`smooth` or `distance`);
- `first`, `step` and `count` (a whole number, 1–128), naming the levels `first + k·step`; the workshop refuses a step of 0 or less under **Level step**;
- `across` (640, 1,280, 2,048, 4,096, 8,192 or 16,384) and `iterations` (64, 256, 1,024 or 2,048);
- `span`, the plane's span the levels were chosen at (0–16): once the plane's span differs, the levels reopen at that view's opening levels;
- `rise`, present only when the levels [step](mathematics.md#stepped-contour-reliefs): `layers`, a whole number of layers at least 1 (Go refuses a step over 20 mm), `away: true` when they rise away from the set, and `terraces: true` when the bands between the levels [fill as terraces](mathematics.md#terraces) instead of the lines rising. It may add `colors`, the [filaments assigned](mathematics.md#filaments-by-band) to the levels: `filaments`, a whole number from 2 to 32 (Go also refuses more than the levels, or more than 31 with the floor's own), and `base: true` when the floor and frame take one of their own. Absent, as in older links, the lines share one height; without `terraces`, the lines step; without `colors`, no second file is offered.

A recursive link's `physical` carries no `contour`. Go refuses each level again when the plaque is prepared. Links made before it carry no `physical` field and open the study alone; Make physical then starts from its defaults.

A study adopted from **Draw a loop** or **Fit into harmonic terms** is an ordinary Fourier or harmonic study, and its link has no field of its own. It carries the fitted terms and the ordinary `samples`, which an import sets to about 32 a turn of its fastest term (1,025–32,768), never the outline, the source it was fitted from, the fitting parameter or the error. Links made before imports in a source's own parameter open unchanged.

A 2D link may carry one study open over the notebook's: `garden`, `lace`, `shorten`, `threeBody`, `escape`, `newton` or `recursive`, each conformed by its own schema in `planar-link.ts` ([architecture](architecture.md)). A three-body link carries the configuration's name, an edited initial state and duration only once edited, the `twin` (`body`, `kind`, `axis`, `size`, `conserve`) only when comparing, and the presentation, with `opens: "end"` when it opens on its last moment; never the integrated history or the playback position, which the recipient's worker prepares again. An `escape` link carries the Mandelbrot and Julia study: the parameter `c`, the orbit's `start`, the cap `iterations` (64, 256, 1,024 or 2,048), the `palette` (`bands` or `ink`), whether the `orbit` is drawn, each plane's camera (`parameter` and `dynamical`, each `x`, `y` within ±4 and `span` above 0 and at most 16) and the `motion` (`to`, at most 4 from 0 like `c`, and `duration`, 1–60 seconds, with `mode: "path"` when the planes fly with `c` held). A flight adds `path`: `style`, `ease`, `easingFactor`, `panes` (`parameter` or `dynamical`, absent for both) and 0 to 12 `keys`, each a `name`, an optional `leg` and both planes' cameras, held to the same limits as the planes'; `camera: "path"` flies them beside c's motion. A flight motion without `path`, or with `camera`, is refused; links without these fields open as before. It never carries the view budget, which each device keeps for itself, or the playback position. A `newton` link carries the Newton basins study: its roots (2 to 8, each with an `id` from 1 to 8, its position `at` and its motion end `to`, within ±4), the orbit's `start`, the cap `iterations` (64, 256, 1,024 or 2,048), the `palette` (`bands` or `shaded`), whether the `orbit` is drawn, the `camera` (`x`, `y` within ±4 and `span` above 0 and at most 16) and the motion's `duration` (1–60 seconds); never the view budget or the playback position.

The garden, the lace and curve shortening may each carry a key-view flight ([definitions](mathematics.md#key-view-flights-over-standalone-drawings)): `path`, the key views as a 2D camera path's (`style`, `ease`, `easingFactor`, `keys` with `name`, `x`, `y`, `zoom` and `leg`), and `camera: "path"`, which flies them beside the motion. A flight as the motion is `lace.motion.mode: "path"`, `garden.motion: "path"` or `shorten.motion.mode: "path"`; it needs `path` and takes no `camera`, and either is refused by its field. Key names and leg times are bounded as a 2D path's. A path with too few views, or one zooming past 100×, opens, and Play names the view. Links made before flights carry none of these fields and hold their view; a garden flight stays when the view is off, while a glide still needs it.

A 2D link's `loom` may carry a key-view flight over its two panes ([architecture](architecture.md#key-view-flights-over-paired-panes)), conformed in `planar-link.ts`: `motion: {mode: "path"}` (a flight over the drawing, which carries no `from` or `to`) or `camera: "path"` beside point traversal or map motion, and `path`, with `style`, `ease`, `easingFactor`, an optional `panes` (`source` or `image`) and up to 12 `keys`, each a `name`, an optional `leg` (0.1–10, none on the first) and a `source` and `image` view (`x`, `y`, `zoom` 0.1–100). A flight without `path`, or with `camera` as well, is refused; a path with fewer than two views opens, and Play names the problem. Loom links made before it carry none of these and hold their views.

A 3D link may carry `threeBody`, three bodies in space open over the notebook's study, conformed in `spatial/link.ts`: the configuration's name (one of the spatial corpus's), the initial state with `z` coordinates and velocities and the duration only once edited, `speed`, `trail`, `window`, `ghost`, `triangle`, `plane`, `framing` (`whole`, `close` or `pair`), `camera` (`hold` or `orbit`), the manual `view` (`yaw`, `pitch` within ±1.5, `zoom` 0.2–100, `panX`, `panY`), `weight` and the optional `opens` (`end`). Its bounds are the planar study's: masses 10⁻⁹–1, coordinates within ±100, velocity components within ±100, a duration above 0 and at most 10,000. It never carries the history or the playback position. 3D links made before it have no `threeBody` and open the notebook's study alone.

A 3D link may instead carry `recursiveSolid`, the Menger construction open over the notebook's study, conformed in `recursive-solid/model.ts`: `family` (`menger`), a whole `generation` 0–4, the `view` (`yaw`, `pitch` within ±1.55, `zoom` 0.5–40, `panX` and `panY` within ±2 cube edges), `cut`, the `selected` cube as at most four whole slot indices 0–19 (a selection past the generation is kept and reported), and the `motion` (`duration` 0.1–3,600 seconds, `repeat`, and `camera`, `hold` or `orbit`). Its optional `physical` is Make physical's print: `version` 1, `open`, `size` (above 0 and at most 2,000 mm), `orientation` (`corner` or `face`), the optional disk `base` (`thickness` 0.4–20, `sink` 0.1–10, `margin` 0–50) and the `profile`, whose values Go checks again. It never carries the surface, the playback position or the camera's orbit. 3D links made before it have none and open unchanged.

A 3D link may instead carry `oloid`, the rolling oloid open over the notebook's study, conformed in `oloid/model.ts`: `family` (`oloid`), the `source` (`version` 1, which must match the engine's, and `radius` 1e-100 to 1e100), whole `cycles` 1–100 and `samples` (contact lines a quarter) 1–4,000, `framing` (`roll` or `body`), the eight `layers` flags (`body`, `circles`, `contact`, `strip`, `traces`, `centroid`, `envelope`, `floor`), the `view` (`yaw`, `pitch` within ±1.55, `zoom` 0.25–40, `panX` and `panY` within ±250 radii) and the `motion` (`duration` 0.1–3,600 seconds, `repeat`, and `camera`, `hold` or `orbit`). Go checks the source, cycles and samples again. Its optional `physical` is Make physical's print: `version` 1, `open`, `radius` (above 0 and at most 2,000 mm), `tolerance` (0.00001–10 mm), `strategy` (`halves` or `whole`), `rest` (`middle` or `seam`), `support` (0–90°), the optional `pins` (`diameter` and `depth`, each above 0 and at most 2,000 mm; absent, they follow the size), `fit` (0–10 mm) and the `profile`. Go checks these again too, and refuses a tolerance under a ten-millionth of the radius. It never carries the roll, the playback position or the camera's orbit. 3D links made before it have none and open unchanged.

A 2D or 3D `threeBody` may carry `physical`, Make physical's print of the history ([usage](usage.md#three-bodies), [spatial study](spatial-study.md#three-bodies-in-space)): the path settings described below for `physical`, with `open`, and `history`, its interval `start` and `end` (each 0–10,000) and, for a planar braid, its time axis `lift` (0–100). Go refuses an interval past the history's end and a time axis of 0 again when the print is prepared. A braid printed separately adds `separate`: its `fit` (0–0.5) and `end` (0–1) in millimeters, and `together`, the IDs of strands printed on one foot (at most three, such as `body/1`). Links made before it carry none, and the print then starts from the configuration's own. Links without `separate` print the braid joined, as before. Choosing another configuration drops it.

A 2D `threeBody` may also carry `zoetrope`, the drum that plays one period of its history ([usage](usage.md#a-three-body-zoetrope)), conformed in `zoetrope/model.ts`:

- `drum`: `start` (0–10,000), `count` (3–100,000), and in millimeters from 0 to 1,000,000 `radius`, `tileHeight`, `gap`, `slit`, `slitHeight`, `wall`, `distance`, `height`, `body`, `line` and `margin`; `upright`; and `light` (0–1,000,000), the times the inside is brighter;
- `speed` (0.01–10 turns a second), `clockwise`, `turns` (1–4,800), `show` (`slits`, `closer`, `above` or `flat`) and `color`;
- `open`, when the drum is open over the study;
- `physical`, Make physical's print of the drum, once opened: `version` 1, `open`, the printer `profile` as for `physical` below, and in millimeters from 0 to 2,000 `base`, `relief`, `fit`, `spindle` and `play`, all but `fit` above 0.

Go checks the drum again, and whether the history loops. Whether the view flickers and where the drum stands are never saved. Links made before it carry no `zoetrope` and open the study alone.

A 3D or 4D link may carry `physical`, the Make physical settings for its curve, weave or a dual pair's framework ([spatial study](spatial-study.md#make-physical), [tesseracts](tesseracts.md#make-physical), [dual pairs](tesseracts.md#make-a-dual-pair-physical)), once the workshop has been opened or when the study is one of the catalog's frameworks. These are:

- `version` (1) and `open` (true while the workshop is open, so the link reopens it over the study);
- `policy` (`auto`, `union` or `sweep`);
- `size` (10–300), `diameter` (0.4–20), `clearance` (0.1–20) and `tolerance` (0.002–0.5), in millimeters;
- `grid` (0.05–2; absent for the automatic step);
- `base` (`thickness` 0.4–20, `sink` 0–20, `margin` 0–50; absent without a base);
- `omit`, at most 64 member IDs of at most 64 characters each, left out of the sculpture;
- `framework`, a dual pair's framework settings: `members` (`cell`, `primal`, `dual` or `both`), `crossings` (`refuse` or `join`) and `rest` (`study` or `hull`); absent until a framework's workshop has opened, and ignored for any other source;
- `profile`, every printer value, as the lace's.

The source is never in `physical`: the recipient's workshop freezes it from the link's own study. Go checks the exclusive bounds again when the solid is prepared: a diameter at most half the size, a path error at most a quarter of the diameter, a grid at most half the diameter, and a sink no deeper than the base or the tube. Links made before it carry no `physical` field and open the study alone. The workshop then starts from its defaults: 120 mm and a 4 mm tube for a curve, 160 mm and 2.5 mm for a weave, 120 mm and 3 mm for a framework. A framework's own settings start from the study: the selected cell's view, or the first whole configuration the object offers for a study showing the crystal, refusing crossings and resting on its widest flat side. Members the object does not offer (a whole 24-cell) start again from the study's view, keeping the other two, and a swept tube becomes automatic, since a framework's edges are joined. The prepared solid, the job and the file never enter a link.

A 4D link may carry `sectionPhysical`, the Make physical settings for a dual pair's one-plane section ([tesseracts](tesseracts.md#make-a-dual-pair-physical)), once the workshop has been opened. These are:

- `version` (1) and `open` (true while the workshop is open, so the link reopens it over the study);
- `configuration` (`primal` or `dual`), whose section prints;
- `size` (10–300), in millimeters;
- `orientation` (`auto`; absent for the study's frame);
- `base` (`kind` `disk`, `thickness` 0.4–20, `sink` 0.1–10, `margin` 0–50; absent without a base);
- `profile`, every printer value, as the lace's.

The section is never in `sectionPhysical`: the recipient's workshop freezes it from the link's own study. Go checks again when the solid is prepared: a sink no deeper than the base, and a plane that cuts the chosen configuration in a solid. Links made before it carry none and open the study alone; the workshop then starts from its defaults, the primal's section 80 mm across, resting on its facet with the least overhang. The prepared solid, the job and the file never enter a link.

A 3D link may carry `surfacePhysical`, the Make physical settings for its surface or level set ([spatial study](spatial-study.md#make-a-surface-physical)), once the workshop has been opened or when the study is one of the catalog's examples. These are:

- `version` (1) and `open` (true while the workshop is open, so the link reopens it over the study);
- `treatment` (`solid` or `shell`), `side` (`outward`, `inward` or `symmetric`) and `thickness` (0.2–50), kept while a solid is chosen;
- `size` (10–300) and `tolerance` (0.002–1), in millimeters;
- `cells` (a whole number, 4–128; absent for the study's own grid), used only for a level set;
- `orientation` (`auto`; absent for the study's);
- `base` (`kind` `disk` or `ring`, `thickness` 0.4–20, `sink` 0.1–10, `margin` 0–50; absent without a base);
- `profile`, every printer value, as the lace's.

The surface is never in `surfacePhysical`: the recipient's workshop freezes it from the link's own study. Go checks again when the solid is prepared: a thickness at most half the size, a sink no deeper than the base, a mesher grid of at most 262,144 cells, and a solid only of a closed surface. A level set is always filled, whatever `treatment` says. Links made before it carry none and open the study alone; the workshop then starts from its defaults, a 2 mm centered shell for a patch or the filled solid for a level set, 100 mm across. The prepared solid, the job and the file never enter a link.

Limits apply independently:

| Budget | Limit |
| --- | ---: |
| Encoded fragment token | 32,768 characters |
| Inflated JSON envelope, v1 and v2 | 262,144 UTF-8 bytes |
| Reconstructed v2 study JSON | 262,144 UTF-8 bytes |
| v2 patch and restored tree depth | 32 edges from the root |
| v2 patch and restored tree nodes, each | 16,384 values |
| Text field after notebook conformance | 4,000 JavaScript string units |

Supported studies have nesting below 12; list limits include 12 camera keys, up to 16 planar terms, seeds or pursuers, and up to 16 spatial pursuers. The structural budgets leave ample room for these settings and tracks. Patch validation runs before recursive restoration, scans newly inserted groups and replacement arrays, rejects nonfinite numbers and prototype-related keys (`__proto__`, `constructor`, `prototype`) at every depth, and bounds traversal. Restoration charges JSON bytes and nodes while building output, before storing each value. An envelope fitting its cap can still fail the reconstruction budget because retained baseline fields add bytes. Syntactic or budget refusals are `LinkError`s; restored invalid fields still receive ordinary field-specific schema errors.

`main.tsx` rejects stale asynchronous link reads, consumes the fragment after the latest read, and applies a valid study through the preset replacement path. A failed link leaves user work intact. A successful link invalidates pending scalar evaluations and restores layers, manual framing and animation setup. Clipboard denial still offers a selected manual-copy field.

## Measurements

Measurements use the production compressor for both candidates and `presetStudy(index)` for all 218 presets as of `4249e17`, after the frozen baseline was captured. Lengths count token characters, excluding the URL prefix. Every selected token is no longer than its eligible full equivalent; all preset studies restore exactly both before and after notebook conformance.

| Notebook | Presets | v1 full, min / median / max | Selected, min / median / max |
| --- | ---: | ---: | ---: |
| 2D | 65 | 1,264 / 1,420 / 1,539 | 48 / 190 / 383 |
| 3D | 140 | 1,803 / 1,858 / 2,078 | 48 / 304 / 610 |
| 4D | 13 | 344 / 378 / 450 | 48 / 136 / 258 |

Edited study examples measured 1,428 → 223 (2D), 1,962 → 560 (3D), and 376–478 → 144–326 (4D across all presets' objects). Larger examples with multiple tracks and 12 camera keys measured 2,698 → 1,534 in 2D (including a long unique expression and 16 seeds), and 2,174 → 788 in 3D. These are examples, not a promise that arbitrary studies shrink. Unique expressions, detailed paths and changed lists still need to travel in the URL. A delta can exceed a full encoding; automatic selection then retains v1.

The browser-free codec tests import production TypeScript directly and independently inflate emitted links with Node zlib. To reproduce the corpus measurements without a server or build:

```sh
BASE_URL=http://127.0.0.1:43971 npx playwright test tests/study-link.spec.ts --workers=1 --reporter=line
```

The dummy address suppresses the preview server only for this source-import spec. Actual browser specs require a production build and a real preview server, as [contributing](contributing.md#running-the-tests) describes.

Uniformly tiny identifiers for arbitrary studies require a retained mapping somewhere. Hashing a study cannot reconstruct it. A hosted shortener, object-storage write service or arbitrary-study registry would introduce shared state and a publication path. Those remain outside this static, self-contained format; alternative compressors and preset-ID registries are deferred too.
