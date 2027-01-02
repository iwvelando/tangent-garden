// The reviewed rules `make verify-plan` applies (scripts/verify-plan.mjs,
// #879): how each kind of path is classified, the dependencies imports
// miss, which spec files exercise each lazily loaded part of the app, and
// the evidence only a local run can supply. Imports, path literals and Go
// packages are followed automatically; this file covers the rest.
//
// A path no rule classifies expands the plan to the full suite, and so do
// a lazily loaded module no area names, a change to this file or to the
// machinery that decides what runs, and a build or toolchain change. Add a
// rule here, with its reason, rather than letting such a path through.
// Bump `policyVersion` when a rule's meaning changes: version 2 adds the
// product invariants below (#880); version 3 counts the race pass's record
// and guard as machinery, and finds Go packages as `go list ./...` does,
// leaving out testdata and nested modules (#888); version 4 adds the engine
// boundaries (#918); version 5 takes a change to which targets that record
// exempts out of the machinery (#919); version 6 counts what credits CI's
// results to a reviewer's run as machinery (#920); version 7 adds the
// workshop settings (#924); version 8 runs the planner's own tests with
// every product change and test helper (#917); version 9 plans the format
// check with every file it reads, and counts what holds the tests to the
// rules' word that no check reads a file as machinery (#943).

export const policyVersion = 9;

export const goModule = "tangentgarden";

// Top-level names a path literal in a test or script may start with
// (scripts/verify-graph.mjs, pathLiterals).
export const literalRoots = [
  "web",
  "tests",
  "engine",
  "engine3",
  "engine4",
  "physical",
  "oloid",
  "zoetrope",
  "cmd",
  "public",
  "docs",
  "scripts",
  "deploy",
  ".github",
];

// What Vite builds the app from: index.html names the shell.
export const appEntry = "index.html";
// The engine's Go entry, built to public/engine.wasm (scripts/build-wasm.mjs).
export const wasmEntry = "cmd/wasm";
// Built files that tests and scripts read by name; a change that reaches
// the engine reaches whatever names them.
export const buildProducts = ["public/engine.wasm", "public/wasm_exec.js"];

// Each browser project's spec files, as playwright.config.ts selects them:
// Chromium ignores only webkit.spec.ts, and WebKit takes it and
// mobile-inputs.spec.ts, which so runs in both
// (scripts/webkit-relevance.test.mjs checks WebKit's pattern against the
// config, and scripts/verify-plan.test.mjs both against Playwright's own
// list).
export { webkitSpecs } from "./webkit-relevance.mjs";
export const chromiumIgnore = /webkit\.spec\.ts$/;

// Lazily loaded parts of the app, by the module `import()` loads: each
// subdirectory of web/ is an area of its own name, and a lazily loaded
// module directly in web/ needs an entry here. A lazily loaded module no
// area names expands the plan to the full suite.
export const topLevelAreas = {
  "web/export-animation.tsx": "animation-export",
  "web/planar-loop.tsx": "planar-loop",
};

// Which spec files exercise each area: a spec whose text, or a test helper
// it imports, matches the area's pattern, or that imports a module only
// that area loads. A spec matching none exercises the shell alone. These
// patterns are deliberately loose: an extra match runs a spec too many,
// while a missing one is a selection miss that the comparison with
// exhaustive CI reports (docs/contributing.md, Verification plan).
const workshop = /Make physical|[Ww]orkshop|3MF|threemf|\bphysical\b/;
export const areaMarkers = {
  "animation-export": /export|Export|\.mp4|\.webp|mp4|webm|video/,
  "planar-loop": /\bloop\b|Loop/,
  // Not "Escape", which many specs press.
  escape: /[Jj]ulia|[Mm]andelbrot|escape-time|escape time|web\/escape\//,
  garden: /garden|Garden/,
  lace: /\blace\b|Lace/,
  loom: /\bloom|Loom/,
  newton: /newton|Newton/,
  oloid: /oloid|Oloid/,
  paths: new RegExp(`${workshop.source}|[Pp]ath workshop|tube`),
  recursive: /recursive|Recursive/,
  "recursive-solid": new RegExp(`recursive|Recursive|${workshop.source}`),
  relief: new RegExp(`relief|Relief|plaque|${workshop.source}`),
  sections: new RegExp(`[Ss]ections\\b|true section|${workshop.source}`),
  shorten: /shorten|Shorten/,
  spatial:
    /study=3d|["'`]3d["'`]|\b3D\b|spatial|Spatial|harmonic|Harmonic|atlas|Atlas|journey|Journey/,
  surfaces: new RegExp(`surface|Surface|${workshop.source}`),
  tesseract:
    /study=4d|["'`]4d["'`]|\b4D\b|tesseract|Tesseract|cell(?:16|24)|hopf|Hopf|weave|four|Four|atlas|Atlas|journey|Journey/,
  // Not "Space", which many specs press.
  threebody: /three-?body|[Tt]hree bodies|threebody|Three-?body/,
  zoetrope: new RegExp(`zoetrope|Zoetrope|${workshop.source}`),
};

// Go that only these bridge functions reach is planned as an edit of the
// modules that call them, not of every page that loads the engine (#918).
// Each entry is a reviewed claim, and the planner proves its whole chain
// from the sources on every plan (scripts/verify-plan.mjs, engineReach):
//
// - one function of cmd/wasm registers the global, and does nothing else;
// - the worker calls it only in the block of `action`;
// - one method of the client, of the same name, sends that action;
// - exactly `consumers` call that method, each on an engine it made, and no
//   other module holds the method's name in a string that could look it up,
//   except `alsoNamed`, reviewed as meaning something else by it.
//
// A spec can run it when it exercises an area that loads a consumer and its
// words, or a helper's, match `opened`, what shows the consumer: a workshop
// prepares its solid as it opens. So can one that walks every example, or
// makes the call itself. An edit of the consumer still reaches every spec of
// its area.
//
// The last step is why a print cannot disturb a drawing: its Go runs in a
// worker the workshop made for itself, so no state, memory or panic of its reaches another
// request. A step that does not hold leaves the function's Go reaching
// every spec, with the reason; so does any function not listed here. Add one
// only with evidence that every spec that can run it is selected
// (docs/contributing.md, Engine boundaries).
export const engineClient = "web/engine-client.ts";
export const engineWorker = "web/engine.worker.ts";
export const engineBoundaries = {
  tangentGardenPlanarSolid: {
    action: "planarSolid",
    consumers: ["web/relief/Crowded.tsx", "web/relief/Workshop.tsx"],
    opened: workshop,
  },
  tangentGardenFractalSolid: {
    action: "fractalSolid",
    consumers: ["web/relief/Workshop.tsx"],
    opened: workshop,
  },
  tangentGardenLaceSolid: {
    action: "laceSolid",
    consumers: ["web/lace/Workshop.tsx"],
    opened: workshop,
  },
  tangentGardenPathSolid: {
    action: "pathSolid",
    consumers: ["web/paths/Workshop.tsx"],
    opened: workshop,
  },
  tangentGardenSurfaceSolid: {
    action: "surfaceSolid",
    consumers: ["web/surfaces/Workshop.tsx"],
    opened: workshop,
  },
  tangentGardenSectionSolid: {
    action: "sectionSolid",
    consumers: ["web/sections/Workshop.tsx"],
    opened: workshop,
  },
  tangentGardenRecursiveSolid: {
    action: "recursiveSolid",
    consumers: ["web/recursive-solid/Workshop.tsx"],
    // The study link's field of that name.
    alsoNamed: ["web/recursive-solid/Context.ts", "web/spatial/link.ts"],
    opened: workshop,
  },
  tangentGardenOloidSolid: {
    action: "oloidSolid",
    consumers: ["web/oloid/Workshop.tsx"],
    opened: workshop,
  },
  tangentGardenZoetropeSolid: {
    action: "zoetropeSolid",
    consumers: ["web/zoetrope/Workshop.tsx"],
    opened: workshop,
  },
  // A detail of any prepared solid.
  tangentGardenDetail: {
    action: "detail",
    consumers: ["web/detail/DetailPanel.tsx"],
    // The drum's view of a detail, and a shader's uniform.
    alsoNamed: ["web/zoetrope/Workshop.tsx", "web/zoetrope/observer.ts"],
    opened: workshop,
  },
};

// A workshop's settings that every page loads (#924): a study's link reads
// them and the Make physical button opens on them, but nothing in them runs
// until a study carries them or a workshop opens. The planner finds these
// modules on every plan and proves each on both sides of a change
// (scripts/verify-plan.mjs, settingsReach): loading it only builds data, and
// each module that imports it is another of them, one only a workshop loads,
// or one of `uses`.
//
// `uses` are the reviewed claims. A module there may name what it imports
// from them, and `names`, its own functions that run it, only in the code
// `at` gives, in any layout; each shows what guards the use. Review a new
// place for when it runs: never as a page loads, draws or answers a control
// outside the workshop. `builds` are the functions such a module may call as
// it loads. `opened` is what a spec says when it opens a workshop, or a
// relief's example or link (docs/contributing.md, Workshop settings).
const reliefEntry = (body) =>
  `const openPhysical = (${body.args}) => { const source = ${body.source}; if (!source) return; const { physical: settings, ...beneath } = structuredClone(study); reliefOwner.begin({ source, settings: settings ?? ${body.opening},`;
export const workshopSettings = {
  opened: areaMarkers.relief,
  builds: { "web/help.ts": ["tiered", "withMore"] },
  uses: {
    "web/main.tsx": {
      names: ["openPhysical"],
      at: [
        reliefEntry({
          args: 'study: PlanarStudy, via: "keyboard" | "pointer", name = physicalName(study.config, "custom"),',
          source: "studyRelief(study, name)",
          opening:
            "openingFor( source, study, closedLevels( family?.enabled ? (drawnMembers ?? []).map((m) => m.frame?.result) : [result], ), )",
        }),
        // A link saved with the workshop open, over no other study.
        'if ( incoming.physical?.open && !incoming.loom && !incoming.garden && !incoming.lace && !incoming.shorten && !incoming.threeBody && !incoming.escape && !incoming.newton && !incoming.recursive ) openPhysical(incoming, "keyboard");',
        "onClick={(e) => openPhysical(",
        // A relief's example, opened from the gallery.
        "const { title, study } = reliefPresets[index]; const incoming = study(); if (incoming.shorten) return shortenOwner.begin({ study: { ...structuredClone(snapshot()), shorten: incoming.shorten, }, via, restoreFocus, }); if (incoming.loom) return loomOwner.begin({ study: { ...structuredClone(snapshot()), loom: incoming.loom, }, via, restoreFocus, }); if (incoming.newton) return newtonOwner.begin({ study: { ...structuredClone(snapshot()), newton: incoming.newton, }, via, restoreFocus, }); openStudy(-++presetAnimations.current, incoming); openPhysical(incoming, via, title);",
      ],
    },
    "web/planar-link.ts": {
      at: [
        'raw.physical === undefined ? undefined : reliefLink(raw.physical, "physical")',
        'if (physical !== undefined) return { ...gardenStudyFields(rest), physical: reliefLink(physical, "garden.physical")',
        'if (physical !== undefined) return { ...shortenStudyFields(rest), physical: reliefLink(physical, "shorten.physical")',
        'physical === undefined ? out : { ...out, physical: reliefLink(physical, "loom.physical") }',
        'physical === undefined ? undefined : lacePhysicalLink(physical, "lace.physical")',
        'physical === undefined ? out : { ...out, physical: escapeReliefLink(physical, "escape.physical") }',
        'physical === undefined ? out : { ...out, physical: reliefLink(physical, "recursive.physical") }',
        'physical === undefined ? out : { ...out, physical: reliefLink(physical, "newton.physical") }',
        // Called for settings a link carries and cannot keep (study-link.ts,
        // settleStudy).
        'linkedGroups("2d", planarStudy, { physical: (p: ReliefPhysical, study) => openingStudyRelief(p, study), "garden.physical": (p: ReliefPhysical) => openingRelief("garden", p), "shorten.physical": (p: ReliefPhysical) => openingRelief("loop", p), "loom.physical": (p: ReliefPhysical) => openingRelief("loom", p), "escape.physical": (p: EscapePhysical) => openingEscapeRelief(p), "recursive.physical": (p: ReliefPhysical) => openingRelief("fractal", p), "newton.physical": (p: ReliefPhysical) => openingRelief("newton", p),',
      ],
    },
    "web/garden/Preview.tsx": {
      names: ["openPhysical"],
      at: [
        reliefEntry({
          args: 'via: "keyboard" | "pointer"',
          source: "gardenRelief(study, physicalName)",
          opening: 'defaultRelief("garden")',
        }),
        'if (entry.study.garden?.physical?.open) openPhysical("keyboard");',
        'onClick={(e) => openPhysical(e.detail === 0 ? "keyboard" : "pointer")',
      ],
    },
    "web/loom/Preview.tsx": {
      names: ["openPhysical"],
      at: [
        reliefEntry({
          args: 'via: "keyboard" | "pointer"',
          source: "loomRelief(study)",
          opening: "openingLoom(source)",
        }),
        // A link saved with the workshop open, or its example.
        "if (!opening.current || !canAct || !study.framing) return; opening.current = false; openPhysical(entry.via);",
        'onClick={(e) => openPhysical(e.detail === 0 ? "keyboard" : "pointer")',
      ],
    },
    "web/shorten/Preview.tsx": {
      names: ["openPhysical"],
      at: [
        reliefEntry({
          args: 'via: "keyboard" | "pointer"',
          source: "loopRelief(study, physicalName)",
          opening: 'defaultRelief("loop")',
        }),
        "if (entry.study.shorten?.physical?.open) openPhysical(entry.via);",
        'onClick={(e) => openPhysical(e.detail === 0 ? "keyboard" : "pointer")',
      ],
    },
    "web/escape/Preview.tsx": {
      names: ["withRelief"],
      at: [
        'const withRelief = ( s: EscapeStudy, physical: ReliefPhysical, source: ReliefSource, ): EscapeStudy => ({ ...s, physical: { ...physical, ...(source.kind === "fractal" && source.draft.kind === "contour" && { contour: contourSettings(source.draft),',
        "<FractalReliefEntry source={() => escapeRelief(",
        'settings={() => { const kept: EscapePhysical = studyNow.current.physical ?? defaultRelief("fractal");',
        "keep={(physical, source) => setStudy((s) => withRelief(s, physical, source))",
        "link={(physical, source) => linkStudy(withRelief(studyNow.current, physical, source))",
      ],
    },
    "web/newton/Preview.tsx": {
      at: [
        // Opening Make physical, and the settings a link of it carries.
        'settings={() => { const p = settledMoment(study.physical ?? defaultRelief("newton")); const moment = film?.progress; return moment ? { ...p, basins: { ...(p.basins ?? openingBasins), moment }, } : p;',
      ],
    },
    "web/spatial/link.ts": {
      at: [
        'raw.lightPhysical !== undefined && { lightPhysical: reliefLink(raw.lightPhysical, "lightPhysical")',
        'lightPhysical: (p: ReliefPhysical) => openingRelief("receiver", p),',
      ],
    },
    "web/spatial/SpatialApp.tsx": {
      names: ["openLight"],
      at: [
        'const openLight = ( study: SpatialStudy, via: "keyboard" | "pointer", name = "Light on a receiver", ) => { const source = receiverRelief(study.config, name); if (!source) return; const { lightPhysical: settings, ...beneath } = structuredClone(study); reliefWorkshop.begin({ source, settings: settings ?? defaultRelief("receiver"),',
        'else if (incoming.lightPhysical?.open && receivesLight(incoming.config)) openLight(incoming, "keyboard");',
        "if (receivesLight(config)) openLight( asDrawn(snapshot()),",
      ],
    },
    "web/recursive/Preview.tsx": {
      names: ["withRelief"],
      at: [
        'const withRelief = (s: RecursiveStudy, source: ReliefSource) => { const d = source.kind === "fractal" && source.draft.kind === "recursive" ? source.draft : undefined;',
        "d.generation === openingGeneration(s) ? s.generation : d.generation",
        "<FractalReliefEntry source={() => recursiveRelief(",
        'settings={() => study.physical ?? defaultRelief("fractal")}',
        "keep={(physical, source) => edit((s) => ({ ...withRelief(s, source), physical }))",
        "link={(physical, source) => linkStudy({ ...withRelief(study, source), physical })",
      ],
    },
    "web/lace/Preview.tsx": {
      names: ["openWorkshop", "PhysicalWorkshop"],
      at: [
        "return lace?.physical?.open ? frozenSource(laceRequest(lace)) : undefined;",
        "const openWorkshop = () => { setStudy((s) => ({ ...s, physical: { ...(s.physical ?? defaultPhysical(studyLines(s))), open: true, }, })); setWorkshop(frozenSource(laceRequest(study))); };",
        "onClick={openWorkshop}",
        "study.physical && physicalProblem(study.physical)",
        "!workshop && physicalHeld ? { title: `${physicalLabel(physicalHeld.field, study.physical!)} in Make physical`",
        "{workshop && study.physical && ( <PhysicalWorkshop source={workshop} settings={study.physical} update={(change) => setStudy((s) => ({ ...s, physical: change(s.physical ?? defaultPhysical(studyLines(s))),",
      ],
    },
  },
};

// A spec's area evidence includes the words of the test helpers it
// imports, except helpers that name more than `omnibusAreas` areas: they
// serve many specs and would make each of them exercise everything. Such a
// helper is listed here, deliberately (scripts/verify-plan.test.mjs fails
// on one that is not), and a spec that relies on it names its area itself.
// Test infrastructure is listed too: its words describe the harness, not
// what a spec opens.
export const omnibusAreas = 3;
export const omnibusHelpers = [
  "tests/crash-retry.ts",
  "tests/shards.ts",
  "tests/fourier-fit-checks.ts",
  "tests/gallery-helpers.ts",
  "tests/helpers.ts",
  "tests/overlay-viewport.ts",
  "tests/preset-study.ts",
  "tests/threemf.ts",
  "tests/workspace-checks.ts",
];

// Spec files that walk every example, journey or notebook, and so reach
// every area: a spec importing one of these, or named here. Importing a
// single notebook's presets is no such walk: `areaCatalogs` gives that
// spec the notebook's area instead.
export const catalogs = [
  "web/examples/index.ts",
  "web/journeys.ts",
  "web/overlay-journeys.ts",
  "tests/journey-helpers.ts",
  "tests/preset-study.ts",
];
export const areaCatalogs = {
  "web/spatial/presets.ts": "spatial",
  "web/tesseract/presets.ts": "tesseract",
};
export const broadSpecs = [
  "tests/gallery.spec.ts",
  "tests/help-text.spec.ts",
  "tests/smoke.spec.ts",
  "tests/sitemap.spec.ts",
  "tests/notebook-consistency.spec.ts",
  "tests/csp.spec.ts",
  "tests/browser.spec.ts",
];

// Script tests: the Node test files `make test-scripts` runs. A script
// test the Makefile does not run is reported, never selected silently.
export const scriptTestRecipe = "test-scripts";
// What `make test-wasm` runs within `make check`: the engine's checks.
export const wasmChecks = [
  "scripts/preset-hashes.test.mjs",
  "scripts/test-wasm.mjs",
  "scripts/test-dev-worker.mjs",
];

const any =
  (...patterns) =>
  (path) =>
    patterns.some((p) => p.test(path));
const exact =
  (...paths) =>
  (path) =>
    paths.includes(path);

// The race pass's record (#919). A change to which targets it exempts is
// one of data that the guard proves again on every run, so it is planned as
// both passes of each package it names, with the guard's and the race
// runner's own tests (the `race-record` rule's units). Any other change to
// it expands to the full suite, and so does a change beside it to a file
// `checkedBy` names: the tests and durations that judge its margins, which
// it must not bring with it.
export const raceRecord = {
  path: "scripts/go-race-exempt.json",
  checkedBy: [
    "scripts/go-race.test.mjs",
    "scripts/race-record.test.mjs",
    "scripts/go-race-durations.json",
    "scripts/go-local-durations.json",
  ],
};

// Changes to the machinery that decides what runs: the plan cannot judge
// its own rules, so these expand to the full suite. The race pass's guard
// (#888) decides which exemptions hold.
const machinery = (path) =>
  path.startsWith("scripts/raceguard/") || machineryFiles(path);
const machineryFiles = exact(
  "scripts/verify-plan.mjs",
  "scripts/verify-plan-policy.mjs",
  "scripts/verify-change.mjs",
  "scripts/verify-reuse.mjs",
  "scripts/verify-graph.mjs",
  "scripts/verify-observe.mjs",
  "scripts/go-race.mjs",
  "scripts/race-record.mjs",
  "scripts/pre-pr.mjs",
  "scripts/webkit-relevance.mjs",
  "scripts/refuse-unread.mjs",
  "scripts/check-durations.mjs",
  "tests/shards.ts",
  "tests/crash-retry.ts",
  "playwright.config.ts",
  "Makefile",
);

// Each changed path takes the first rule that matches it. `effect` is one
// of:
// - full: the whole suite, with `reason`;
// - none: no test reads it (`reason`), which scripts/refuse-unread.mjs holds
//   the script tests to (#943); any `units` and `obligations` still apply;
// - durations: a shard schedule (#878's maintenance class);
// - go, module, spec, helper: followed through the graphs;
// - race-record: the race pass's record, read on both sides (`raceRecord`);
// - select: the named `units`, `obligations` and `reach` ("shell" or
//   "engine" for everything the app or engine reaches).
export const rules = [
  {
    id: "machinery",
    test: machinery,
    effect: "full",
    reason: "changes the machinery that decides what runs",
  },
  {
    id: "race-record",
    test: exact(raceRecord.path),
    effect: "race-record",
    class: "tests",
    units: [
      "check:format",
      "go:scripts/raceguard",
      "script:scripts/go-race.test.mjs",
      "script:scripts/race-record.test.mjs",
    ],
    reason: "records which Go targets run natively only",
  },
  {
    id: "durations",
    test: exact("tests/test-durations.json", "scripts/go-race-durations.json"),
    effect: "durations",
    reason: "records the shard schedule only",
  },
  {
    id: "ci",
    test: any(/^\.github\/workflows\//, /^\.github\/scripts\//),
    effect: "full",
    reason: "changes CI, which runs every check",
  },
  {
    id: "toolchain",
    test: exact(
      "go.mod",
      "go.sum",
      ".nvmrc",
      "package.json",
      "package-lock.json",
      "vite.config.ts",
      "tsconfig.json",
      "index.html",
    ),
    effect: "full",
    reason: "changes the toolchain, dependencies or build every check uses",
    obligations: ["notices"],
  },
  {
    id: "build-scripts",
    test: exact(
      "scripts/build-wasm.mjs",
      "scripts/compress-wasm.mjs",
      "scripts/build-notices.mjs",
      "scripts/check-dist.mjs",
      "scripts/precompressed-preview.mjs",
    ),
    effect: "full",
    reason: "changes the build or the preview every browser test runs on",
  },
  {
    id: "markdown",
    test: (path) => path.endsWith(".md") && !/^(?:web|public)\//.test(path),
    effect: "none",
    class: "docs",
    reason: "documentation, which no build step or test reads",
    obligations: ["docs-links"],
  },
  {
    id: "repository-settings",
    test: exact(".gitattributes", ".github/dependabot.yml"),
    effect: "none",
    class: "docs",
    reason: "repository settings that no check reads",
  },
  {
    id: "format-settings",
    test: exact(".prettierignore", ".gitignore", ".editorconfig"),
    effect: "select",
    class: "tooling",
    units: ["check:format"],
    reason: "decides what the format check covers and expects",
  },
  {
    id: "license",
    test: exact("LICENSE"),
    effect: "select",
    class: "product",
    units: ["check:build"],
    reason: "is copied into the build",
    obligations: ["notices"],
  },
  {
    id: "csp",
    test: exact("deploy/content-security-policy.txt"),
    effect: "select",
    class: "product",
    reach: "shell",
    units: ["check:build"],
    reason: "is the policy every browser test's preview serves",
    obligations: ["csp"],
  },
  {
    id: "public",
    test: (path) => path.startsWith("public/"),
    effect: "select",
    class: "product",
    reach: "shell",
    units: ["check:build"],
    reason: "is served with the app",
    obligations: ["exploration"],
  },
  {
    id: "artwork",
    test: (path) =>
      /^web\/examples\/.+\.(?:webp|svg|png)$/.test(path) ||
      path === "web/examples/thumbnails.json",
    effect: "select",
    class: "artwork",
    units: ["check:format", "check:build", "chromium:tests/gallery.spec.ts"],
    broad: true,
    reason: "is gallery artwork, which the gallery and catalog specs show",
    obligations: ["thumbnails"],
  },
  {
    id: "go",
    test: (path) => path.endsWith(".go"),
    effect: "go",
  },
  {
    id: "go-data",
    test: (path) =>
      /^(?:engine|engine3|engine4|physical|oloid|zoetrope|cmd)\//.test(path),
    effect: "go",
    reason: "is data of the Go package whose directory holds it",
  },
  {
    id: "spec",
    test: (path) => /^tests\/[^/]+\.spec\.ts$/.test(path),
    effect: "spec",
  },
  {
    id: "crash-retry-cases",
    test: (path) => path.startsWith("tests/crash-retry/"),
    effect: "select",
    class: "tests",
    units: ["check:format", "chromium:tests/crash-retry.spec.ts"],
    reason: "is the crash retry's own test project",
  },
  {
    id: "test-helper",
    test: (path) => /^tests\/[^/]+\.tsx?$/.test(path),
    effect: "helper",
    // Fails when a helper names many areas and omnibusHelpers does not
    // list it (#917).
    units: ["script:scripts/verify-plan.test.mjs"],
    reason: "is a test helper, whose words can name areas",
  },
  {
    id: "test-fixture",
    test: (path) => path.startsWith("tests/fixtures/"),
    effect: "helper",
    reason: "is a fixture that tests read by name",
  },
  {
    id: "web-module",
    test: (path) => /^web\/.+\.(?:[cm]?[jt]sx?|css)$/.test(path),
    effect: "module",
  },
  {
    id: "artwork-scripts",
    test: exact(
      "scripts/build-thumbnails.mjs",
      "scripts/thumbnail-gallery.mjs",
      "scripts/thumbnail-readiness.mjs",
      "scripts/build-share-card.mjs",
    ),
    effect: "module",
    class: "artwork",
    units: ["chromium:tests/gallery.spec.ts"],
    reason: "generates artwork that only a local run regenerates",
    obligations: ["thumbnails"],
  },
  {
    id: "engine-checks",
    test: exact(
      "scripts/test-wasm.mjs",
      "scripts/test-dev-worker.mjs",
      "scripts/preset-hashes.mjs",
      "scripts/preset-hashes.test.mjs",
      "scripts/preset-fixtures.mjs",
      "scripts/fourier-fit-checks.mjs",
    ),
    effect: "module",
    class: "tooling",
    units: ["check:wasm"],
    reason: "is part of the engine's checks in make check",
  },
  {
    id: "script-tests",
    test: (path) => /^scripts\/[^/]+\.test\.mjs$/.test(path),
    effect: "module",
    class: "tooling",
  },
  {
    id: "reporting-tools",
    test: exact(
      "scripts/verification-report.mjs",
      "scripts/verification-cost.mjs",
      "scripts/ci-failure.mjs",
      "scripts/test-durations.mjs",
      "scripts/go-race-durations.mjs",
      "scripts/rerun-unacquired.mjs",
      "scripts/scan-timing.mjs",
    ),
    effect: "module",
    class: "tooling",
    reason: "is a reporting or maintenance tool, checked by its own tests",
  },
  {
    id: "research-tools",
    test: any(
      /^scripts\/(?:bench-spatial|climb-slices|density-slices|keyhole-slices|oloid-slices|ribbon-slices|lace-tilings-research|garden-seeds-research)\.mjs$/,
      /^scripts\/playback-probe\.js$/,
      /^scripts\/implicit-atlas-research\//,
    ),
    effect: "none",
    class: "tooling",
    units: ["check:format"],
    reason: "is a research or measuring tool that no check runs",
    obligations: ["run-tool"],
  },
  {
    id: "script-fixtures",
    test: (path) => path.startsWith("scripts/fixtures/"),
    effect: "helper",
    units: ["check:format"],
    reason: "is a fixture that script tests read by name",
  },
  {
    id: "local-go-schedule",
    test: exact("scripts/go-local-durations.json"),
    effect: "select",
    class: "tooling",
    units: ["check:format", "script:scripts/go-race.test.mjs"],
    reason: "orders the local Go pool, which go-race's tests check",
  },
];

// What every product change runs, whatever it reaches (#880): the format,
// types and vet; the production build and the engine's checks, which
// include the development worker's (scripts/test-dev-worker.mjs); the
// production CSP with real SVG, PNG, WebP and MP4 exports under it
// (csp.spec.ts); the engine loading, the planar presets computing and a
// real SVG export (browser.spec.ts); and links made by earlier versions
// (study-link.spec.ts). Each is cheap beside the rest of a product
// change's checks. Opening all three notebooks is gallery.spec.ts, which
// every change that reaches what the app loads runs after regenerating the
// artwork it owes (scripts/verify-change.mjs); a product input the app
// never loads, such as LICENSE or a module nothing imports yet, owes none.
// Affected Go packages and their consumers are already selected whole.
export const productInvariants = {
  reason: "an invariant of every product change",
  units: [
    "check:format",
    "check:typecheck",
    "check:vet",
    "check:build",
    "check:wasm",
    "chromium:tests/csp.spec.ts",
    "chromium:tests/browser.spec.ts",
    "chromium:tests/study-link.spec.ts",
    // Holds this policy to the app: it fails when an edit gives a print
    // function a caller, or a workshop's settings a use, nobody reviewed.
    "script:scripts/verify-plan.test.mjs",
  ],
};

// Modules whose change calls for local checks only a person can make:
// printable output (requests, geometry and export of a print) asks for a
// slicer, and the worker's transport for timing against the deployed site.
export const physicalModules =
  /^web\/(?:.+\/)?(?:physical|print|print-settings|[\w-]*solid[\w-]*|plaque[\w-]*|[\w-]*3mf[\w-]*)\.tsx?$|^web\/relief\/(?:model|climb)\.ts$|^web\/[\w-]+\/Workshop\.tsx$/;
export const transportModules = [
  "web/engine.worker.ts",
  "web/engine-client.ts",
  "web/lifted.ts",
];

// Evidence a local run supplies and CI cannot, by id: what to do, where
// the procedure is, and which capability calls for it.
export const obligations = {
  exploration: {
    text: "Owner exploration checkpoint on an HTTPS preview (make preview-lan)",
    doc: "docs/contributing.md#product-iteration-before-final-verification",
  },
  thumbnails: {
    text: "make thumbnails: inspect both themes, run tests/gallery.spec.ts, commit web/examples",
    doc: "docs/contributing.md#thumbnails",
  },
  phone: {
    text: "Phone layouts at portrait and landscape; anything only a phone shows is an on-device check",
    doc: "docs/contributing.md#safari-and-ios",
  },
  webkit: {
    text: "make test-webkit on macOS",
    doc: "docs/contributing.md#running-the-tests",
  },
  numerical: {
    text: "Go tests of the changed packages under GOARCH=amd64 on arm64, and every preset's hashes with refinement on and off against the deployed site",
    doc: "docs/contributing.md#transport-and-performance",
  },
  transport: {
    text: 'Time the transport against the deployed site (make preset-hashes ARGS="--compare <site>")',
    doc: "docs/contributing.md#transport-and-performance",
  },
  physical: {
    text: "Open a generated 3MF in a slicer when printable output changes",
    doc: "docs/architecture.md",
  },
  csp: {
    text: "Make the same change in iwvelando/cloud-accounts before this merges",
    doc: "AGENTS.md",
  },
  notices: {
    text: "Regenerate distribution notices; check the three license files in dist/",
    doc: "AGENTS.md",
  },
  "docs-links": {
    text: "Check the changed Markdown's links and anchors",
    doc: "AGENTS.md",
  },
  "check-durations": {
    text: "make check-durations, the whole local gate of a durations-only pull request",
    doc: "docs/contributing.md#schedule-maintenance",
  },
  "run-tool": {
    text: "Run the changed research or measuring tool by hand; no check runs it",
    doc: "docs/contributing.md",
  },
  "pre-pr": {
    text: "make pre-pr: the deliberate full local route",
    doc: "AGENTS.md#verification",
  },
};

// Capabilities named in a plan's explanation: what a change reaches, by
// the modules and packages on its way. Areas and Go packages are named
// automatically; these add the shared machinery imports alone would not
// name.
export const capabilityPatterns = [
  ["WASM engine and transport", /^cmd\/wasm\//],
  ["worker messages", /^web\/(?:engine\.worker|engine-client)\.ts$/],
  ["study links", /^web\/(?:.*\/)?(?:study-link|planar-link|link)[\w-]*\.ts$/],
  [
    "exports",
    /^web\/(?:.*\/)?(?:export|export-[\w-]+|mp4-video|animated-webp|[\w-]*-export|grid-export)\.tsx?$/,
  ],
  [
    "renderers",
    /^web\/(?:.*\/)?(?:renderer|viewer|Plot|[\w]*Plot|Drawing|[\w]*Drawing|plaque-view|MeshPlot)\.tsx?$/,
  ],
  ["physical mesh validation", /^physical\//],
  ["styles", /\.css$/],
  ["fixtures", /\/(?:testdata|fixtures)\//],
  ["dynamic registration", /^web\/examples\/index\.ts$/],
  ["presets", /^web\/(?:.*\/)?presets\.ts$|^web\/(?:.*\/)?examples\.ts$/],
];
