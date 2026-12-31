// The verification planner (scripts/verify-plan.mjs, #879): independent
// expected-scope fixtures against this repository's own tree, omission
// tests that remove a mapping or change a consumer, and Git fixtures for
// every state a comparison can start from. Each expected scope below was
// worked out by hand from the imports and rules it names, not copied from
// the planner's output.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { getFileInfo } from "prettier";
import {
  buildGraph,
  loadProblem,
  memorySource,
  runsAtLoad,
  scriptImports,
  treeSource,
} from "./verify-graph.mjs";
import * as policy from "./verify-plan-policy.mjs";
import {
  classify,
  comparison,
  effectiveUnits,
  engineReach,
  explain,
  inventory,
  makePlan,
  planChanges,
  policyInForce,
  revisions,
  settingsReach,
  staleness,
  widen,
} from "./verify-plan.mjs";
import { workingTree } from "./pre-pr.mjs";

const root = join(import.meta.dirname, "..");
const repoSource = (() => {
  let cached;
  return () =>
    (cached ??= treeSource(
      workingTree((args, env) =>
        execFileSync("git", args, { cwd: root, encoding: "utf8", env }),
      ),
      root,
    ));
})();
const planOf = (changes, p = policy) =>
  planChanges({ changes, source: repoSource(), policy: p });
const units = (plan) => new Set(plan.selected.map((s) => s.unit));
const has = (plan, ...expected) => {
  const got = units(plan);
  for (const u of expected) assert.ok(got.has(u), `expected ${u}`);
};
const lacks = (plan, ...unexpected) => {
  const got = units(plan);
  for (const u of unexpected) assert.ok(!got.has(u), `did not expect ${u}`);
};
const count = (plan, kind) =>
  plan.selected.filter((s) => s.unit.startsWith(`${kind}:`)).length;
const obligations = (plan) => plan.obligations.map((o) => o.id).sort();
const reasonsOf = (plan, unit) =>
  plan.selected.find((s) => s.unit === unit)?.reasons ?? [];
// A unit selected only as an invariant of every product change, not by
// anything the change reaches.
const onlyInvariant = (plan, ...units) => {
  for (const u of units)
    assert.deepEqual(
      reasonsOf(plan, u),
      [policy.productInvariants.reason],
      `${u} is selected only as an invariant`,
    );
};
const m = (path) => ({ status: "M", path });

// ---------------------------------------------------------------------------
// Expected scopes, on this repository.

test("a documentation edit selects nothing and keeps its own gate", () => {
  const changes = [m("docs/usage.md"), m("README.md")];
  const plan = planOf(changes);
  assert.equal(plan.class, "docs");
  assert.equal(plan.full, null);
  assert.equal(plan.selected.length, 0);
  assert.deepEqual(obligations(plan), ["docs-links"]);
  assert.equal(plan.excluded.length > 250, true);
});

// A rule's word that no check reads a file, held to the tests and the format
// check themselves (#943).

// Runs `make test-scripts` on a script test written for the purpose.
const scriptTest = (body) => {
  const dir = mkdtempSync(join(tmpdir(), "verify-plan-"));
  try {
    const file = join(dir, "reads.test.mjs");
    const at = JSON.stringify(root);
    writeFileSync(
      file,
      `import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
const root = ${at};
test("reads", async () => {
${body}
});
`,
    );
    const env = { ...process.env };
    // This process's own, which would have the inner run report to it, take
    // the outer Make's selection or load the module without the recipe.
    for (const name of ["NODE_TEST_CONTEXT", "NODE_OPTIONS", "MAKEFLAGS"])
      delete env[name];
    const r = spawnSync("make", ["test-scripts", `SCRIPT_TESTS=${file}`], {
      cwd: root,
      encoding: "utf8",
      env,
    });
    return { passed: r.status === 0, text: r.stdout + r.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test("a script test that reads what no rule plans it for fails, naming the file", () => {
  // The guide, however a test comes to read it.
  for (const body of [
    'readFileSync(root + "/docs/contributing.md", "utf8");',
    'await readFile(new URL("file://" + root + "/docs/contributing.md"));',
    // Through a program the test starts.
    `execFileSync(process.execPath, ["-e", "fs.readFileSync('docs/contributing.md')"], { cwd: root });`,
    // Taken for a missing file, so the test itself passes.
    'try { readFileSync(root + "/docs/contributing.md"); } catch {}',
  ]) {
    const { passed, text } = scriptTest(body);
    assert.equal(passed, false, body);
    assert.match(
      text,
      /docs\/contributing\.md is read here, but the planner's rule "markdown"/,
      body,
    );
  }
  // A file whose changes the planner follows, the guide's name alone, and a
  // document no change can hold.
  const { passed, text } = scriptTest(
    'readFileSync(root + "/Makefile"); String("docs/contributing.md"); readFileSync(root + "/node_modules/prettier/README.md");',
  );
  assert.equal(passed, true, text);
});

test("the engine's checks in make check are held to the same word", () => {
  const recipe = execFileSync(
    "make",
    ["-n", "--no-print-directory", "test-wasm", "SKIP_WASM=1"],
    { cwd: root, encoding: "utf8" },
  );
  for (const check of policy.wasmChecks)
    assert.match(
      recipe,
      new RegExp(`^node --import \\S+/refuse-unread\\.mjs .*${check}$`, "m"),
    );
});

test("every file the format check reads is planned with it", async () => {
  const script = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
    .scripts["format:check"];
  const names = script.replace("prettier --check ", "").split(" ");
  const files = execFileSync(
    "git",
    ["ls-files", "--", ...names.map((n) => `:(glob)${n}`)],
    { cwd: root, encoding: "utf8" },
  )
    .trim()
    .split("\n");
  // The settings Prettier reads, then one file of each kind each rule takes.
  const kinds = new Map(
    [".editorconfig", ".gitignore", ".prettierignore"].map((f) => [f, f]),
  );
  for (const f of files) {
    const { ignored, inferredParser } = await getFileInfo(join(root, f), {
      ignorePath: [".gitignore", ".prettierignore"].map((n) => join(root, n)),
    });
    // A rule that asks for the full suite plans every check.
    if (!ignored && inferredParser && classify(f)?.effect !== "full")
      kinds.set(`${classify(f)?.id} ${extname(f)}`, f);
  }
  assert.ok(kinds.size > 10, [...kinds].join("\n"));
  const missing = [...kinds.values()].filter((f) => {
    const plan = planOf([m(f)]);
    // Durations alone have their own gate, which checks how they are written.
    return plan.class !== "durations" && !units(plan).has("check:format");
  });
  assert.deepEqual(missing, []);
});

test("an isolated calculation reaches its area, its spec and the catalogs", () => {
  // web/recursive/paths.ts is imported by web/recursive/Drawing.tsx, which
  // only the lazily loaded recursive preview loads, and directly by
  // tests/recursive.spec.ts.
  const plan = planOf([m("web/recursive/paths.ts")]);
  assert.equal(plan.full, null);
  assert.equal(plan.class, "product");
  has(
    plan,
    "chromium:tests/recursive.spec.ts",
    "chromium:tests/recursive-solid.spec.ts", // names "recursive"
    "chromium:tests/gallery.spec.ts", // walks every example
    "chromium:tests/help-text.spec.ts",
    "check:typecheck",
    "check:build",
    "check:format",
  );
  lacks(
    plan,
    "chromium:tests/tesseract-loop.spec.ts",
    "chromium:tests/planar-path.spec.ts",
    "chromium:tests/mp4.spec.ts",
    "webkit:tests/webkit.spec.ts",
  );
  // Nothing the change reaches needs the engine's checks or vet; they run
  // as invariants of every product change (#880).
  onlyInvariant(plan, "check:wasm", "check:vet");
  assert.equal(count(plan, "go"), 0);
  assert.ok(count(plan, "chromium") < 120, `${count(plan, "chromium")} specs`);
  assert.deepEqual(obligations(plan), ["exploration", "thumbnails"]);
  assert.ok(plan.capabilities.some((c) => c.name === "area recursive"));
});

test("a Go calculation few use runs their packages and every browser spec", () => {
  // engine/newton is imported only by cmd/wasm and physical (#790), so their
  // tests and its own build it; the engine reaches every page.
  const plan = planOf([m("engine/newton/newton.go")]);
  assert.equal(plan.full, null);
  has(
    plan,
    "go:engine/newton",
    "go:physical",
    "check:wasm",
    "check:vet",
    "check:build",
  );
  assert.equal(count(plan, "go"), 2);
  assert.equal(count(plan, "chromium"), plan.inventory.chromium);
  assert.equal(count(plan, "webkit"), plan.inventory.webkit);
  assert.ok(obligations(plan).includes("numerical"));
  assert.ok(!obligations(plan).includes("transport"));
});

test("a shared Go package runs every package whose tests build it", () => {
  // engine/expr is imported by engine, engine3 and cmd/wasm; engine3/
  // recursive and engine4 build engine3 or engine, and so on outward.
  const plan = planOf([m("engine/expr/parse.go")]);
  has(
    plan,
    "go:engine/expr",
    "go:engine",
    "go:engine3",
    "go:cmd/wasm/lift",
    "go:engine/fourierimport", // its tests import engine
  );
  lacks(plan, "go:oloid", "go:engine/ode", "go:engine4");
  assert.ok(count(plan, "go") > 3);
  const reasons = plan.selected.find((s) => s.unit === "go:engine3").reasons;
  assert.match(reasons.join(" "), /its tests build engine\/expr/);
});

// Go's own view of which tests build which packages is the independent
// oracle: the planner ignores build constraints, so it may select more,
// never less.
test("Go dependents include every package go list says builds them into its tests", () => {
  const lines = execFileSync(
    "go",
    ["list", "-test", "-f", '{{.ImportPath}} {{join .Deps " "}}', "./..."],
    { cwd: root, encoding: "utf8", maxBuffer: 64 * 2 ** 20 },
  )
    .trim()
    .split("\n");
  const prefix = `${policy.goModule}/`;
  for (const dir of [
    "engine/expr",
    "physical",
    "engine3",
    "engine4/quaternion",
  ]) {
    const expected = new Set();
    for (const line of lines) {
      const [path, ...deps] = line.split(" ");
      // Test binaries are "pkg.test" or "pkg [pkg.test]".
      const owner = path.replace(/ \[.*$/, "").replace(/\.test$/, "");
      if (!owner.startsWith(prefix) && owner !== policy.goModule) continue;
      if (deps.includes(prefix + dir) || owner === prefix + dir)
        expected.add(owner.slice(prefix.length));
    }
    const plan = planOf([m(`${dir}/zz_probe.go`)]);
    const got = new Set(
      plan.selected
        .filter((x) => x.unit.startsWith("go:"))
        .map((x) => x.unit.slice(3)),
    );
    const withTests = new Set(plan.inventory ? [...got] : []);
    for (const e of expected)
      if (
        repoSource().paths.some(
          (p) =>
            p.startsWith(`${e}/`) &&
            p.endsWith("_test.go") &&
            !p.slice(e.length + 1).includes("/"),
        )
      )
        assert.ok(
          withTests.has(e),
          `${dir}: go list says ${e}'s tests build it`,
        );
  }
});

test("a Go test file alone runs its package and the specs that read it", () => {
  // tests/planar-field-errors.spec.ts and its 3D and 4D siblings read
  // each engine's fielderror_test.go to compare field paths.
  const plan = planOf([m("engine/fielderror_test.go")]);
  assert.equal(plan.class, "tests");
  has(plan, "go:engine", "check:vet");
  assert.equal(count(plan, "go"), 1);
  const specs = plan.selected
    .filter((s) => s.unit.startsWith("chromium:"))
    .map((s) => s.unit);
  assert.ok(specs.length >= 1 && specs.length < 5, specs.join(" "));
  lacks(plan, "check:wasm", "check:build");
  assert.deepEqual(obligations(plan), []);
});

test("a test helper edit selects the specs that import it and nothing else", () => {
  // tests/png.ts is imported by the specs listed here, among others, and
  // through tests/overlay-viewport.ts; it reaches no app code. Of the specs
  // split from one file (#883), only the atlas's decodes a PNG.
  const plan = planOf([m("tests/png.ts")]);
  assert.equal(plan.class, "tests");
  has(
    plan,
    "chromium:tests/lace.spec.ts",
    "chromium:tests/atlas.spec.ts",
    "chromium:tests/zoetrope.spec.ts",
    "webkit:tests/webkit.spec.ts",
    "check:format",
  );
  lacks(
    plan,
    "chromium:tests/tesseract-loop.spec.ts",
    "chromium:tests/gallery.spec.ts",
    "chromium:tests/finite-engraving.spec.ts",
    "check:build",
    "check:typecheck",
  );
  assert.equal(count(plan, "go"), 0);
  assert.deepEqual(obligations(plan), ["webkit"]);
});

test("the paired sweep and scalar fields are selected per notebook", () => {
  // #885 gave each notebook its own paired-help sweep and scalar-field file.
  // The sweep's helper is imported by the three sweeps and by the atlas
  // check in layout.spec.ts; the scalar helper by the 2D, 3D and 4D files
  // (the relief's uses none of it). Neither helper names a notebook, so
  // that each spec is selected by its own words.
  const sweep = planOf([m("tests/pair-sweep.ts")]);
  assert.equal(sweep.class, "tests");
  has(
    sweep,
    "chromium:tests/layout-pairs-2d.spec.ts",
    "chromium:tests/layout-pairs-3d.spec.ts",
    "chromium:tests/layout-pairs-4d.spec.ts",
    "chromium:tests/layout.spec.ts",
  );
  lacks(
    sweep,
    "chromium:tests/scalar-fields.spec.ts",
    "chromium:tests/scalar-fields-3d.spec.ts",
  );
  const scalar = planOf([m("tests/scalar-field-helpers.ts")]);
  assert.equal(scalar.class, "tests");
  has(
    scalar,
    "chromium:tests/scalar-fields.spec.ts",
    "chromium:tests/scalar-fields-3d.spec.ts",
    "chromium:tests/scalar-fields-4d.spec.ts",
  );
  lacks(
    scalar,
    "chromium:tests/scalar-fields-relief.spec.ts",
    "chromium:tests/layout.spec.ts",
    "chromium:tests/layout-pairs-3d.spec.ts",
  );
  // A change only the 3D notebook loads runs its sweep and scalar fields,
  // not the 2D ones.
  const spatial = planOf([m("web/spatial/CutPanel.tsx")]);
  has(
    spatial,
    "chromium:tests/layout-pairs-3d.spec.ts",
    "chromium:tests/scalar-fields-3d.spec.ts",
  );
  lacks(
    spatial,
    "chromium:tests/layout-pairs-2d.spec.ts",
    "chromium:tests/layout-pairs-4d.spec.ts",
    "chromium:tests/scalar-fields.spec.ts",
    "chromium:tests/scalar-fields-relief.spec.ts",
  );
});

test("a preset addition reaches every spec through the shell's catalogs", () => {
  // The example gallery lists every notebook's presets, so the catalogs
  // load with the shell.
  const plan = planOf([
    m("web/spatial/presets.ts"),
    { status: "A", path: "web/examples/3d/a-new-knot-dark.webp" },
    { status: "A", path: "web/examples/3d/a-new-knot-light.webp" },
    m("web/examples/thumbnails.json"),
  ]);
  assert.equal(plan.full, null);
  assert.equal(count(plan, "chromium"), plan.inventory.chromium);
  has(plan, "chromium:tests/gallery.spec.ts", "check:build");
  assert.ok(obligations(plan).includes("thumbnails"));
  assert.ok(plan.capabilities.some((c) => c.name === "presets"));
});

test("artwork alone reaches the gallery and the catalog specs", () => {
  const plan = planOf([m("web/examples/2d/the-crown-of-curvature-dark.webp")]);
  assert.equal(plan.class, "artwork");
  has(
    plan,
    "chromium:tests/gallery.spec.ts",
    "chromium:tests/help-text.spec.ts",
  );
  // The atlas and finite engraving left the gallery's file (#883): artwork
  // runs neither.
  lacks(
    plan,
    "chromium:tests/tesseract-loop.spec.ts",
    "chromium:tests/atlas.spec.ts",
    "chromium:tests/finite-engraving.spec.ts",
    "check:typecheck",
  );
  assert.deepEqual(obligations(plan), ["thumbnails"]);
});

test("a shared renderer reaches every workshop that draws with it", () => {
  // web/paths/viewer.ts is imported by the paths, sections, surfaces,
  // relief, oloid, recursive-solid and zoetrope workshops and lace's
  // bowl view.
  const plan = planOf([m("web/paths/viewer.ts")]);
  assert.equal(plan.full, null);
  const areas = plan.capabilities
    .filter((c) => c.name.startsWith("area "))
    .map((c) => c.name.slice(5));
  for (const a of [
    "paths",
    "sections",
    "surfaces",
    "lace",
    "relief",
    "oloid",
    "recursive-solid",
    "zoetrope",
  ])
    assert.ok(areas.includes(a), `area ${a} in ${areas}`);
  has(
    plan,
    "chromium:tests/path-workshop.spec.ts",
    "chromium:tests/surface-workshop.spec.ts",
    "chromium:tests/oloid-physical.spec.ts",
    "chromium:tests/recursive-solid-physical.spec.ts",
    "chromium:tests/zoetrope-physical.spec.ts",
    "chromium:tests/lace-physical.spec.ts",
    "chromium:tests/climbing-relief.spec.ts",
  );
  lacks(plan, "chromium:tests/tesseract-loop.spec.ts");
  onlyInvariant(plan, "check:wasm");
  assert.ok(plan.capabilities.some((c) => c.name === "renderers"));
});

test("a worker dispatch change reaches every spec and the engine checks", () => {
  const plan = planOf([m("web/engine.worker.ts")]);
  assert.equal(plan.full, null);
  assert.equal(count(plan, "chromium"), plan.inventory.chromium);
  assert.equal(count(plan, "webkit"), plan.inventory.webkit);
  // scripts/test-dev-worker.mjs and preset-hashes run the worker.
  has(plan, "check:wasm", "check:typecheck", "check:build");
  assert.ok(plan.capabilities.some((c) => c.name === "worker messages"));
});

test("a dependency update expands to the full suite", () => {
  const plan = planOf([m("package.json"), m("package-lock.json")]);
  assert.equal(plan.class, "full");
  assert.match(plan.full.reasons[0].reason, /dependencies/);
  assert.equal(count(plan, "go"), plan.inventory.go);
  assert.ok(obligations(plan).includes("notices"));
  assert.ok(obligations(plan).includes("pre-pr"));
});

test("#768's change reaches physical mesh validation and the shared viewer's users", () => {
  // The paths #869 changed (git show --stat 20d31747), against today's tree.
  const changes = [
    ...[
      "cmd/wasm/planarsolid.go",
      "physical/checks.go",
      "physical/mesh.go",
      "physical/mesh_test.go",
      "physical/planar.go",
      "physical/triangulate.go",
      "physical/triangulate_test.go",
      "scripts/build-thumbnails.mjs",
      "scripts/go-local-durations.json",
      "scripts/go-race-durations.json",
      "tests/help-text.spec.ts",
      "tests/lace-physical.spec.ts",
      "tests/relief.spec.ts",
      "tests/scalar-fields.spec.ts",
      "tests/study-link.spec.ts",
      "tests/test-durations.json",
      "tests/threemf.ts",
      "web/ExampleGallery.tsx",
      "web/engine.worker.ts",
      "web/examples/index.ts",
      "web/examples/thumbnails.json",
      "web/main.tsx",
      "web/paths/viewer.ts",
      "web/plaque-view.tsx",
      "web/relief/Workshop.tsx",
      "web/relief/model.ts",
      "web/relief/relief.css",
      "docs/architecture.md",
      "docs/mathematics.md",
    ].map(m),
    ...[
      "physical/climb.go",
      "physical/climb_test.go",
      "physical/climbreport_test.go",
      "scripts/climb-slices.mjs",
      "scripts/density-slices.mjs",
      "tests/climbing-relief.spec.ts",
      "web/examples/2d/the-crown-of-curvature-dark.webp",
      "web/relief/Tilted.tsx",
      "web/relief/climb.ts",
      "web/relief/examples.ts",
    ].map((path) => ({ status: "A", path })),
  ];
  const plan = planOf(changes);
  assert.equal(plan.full, null);
  assert.equal(plan.class, "mixed");
  const caps = plan.capabilities.map((c) => c.name);
  for (const c of [
    "physical mesh validation",
    "WASM engine and transport",
    "Go package physical",
    "worker messages",
    "renderers",
    "area paths",
    "area sections",
    "area surfaces",
    "area lace",
    "area relief",
  ])
    assert.ok(caps.includes(c), `${c} in ${caps.join(", ")}`);
  has(
    plan,
    "go:physical",
    "chromium:tests/climbing-relief.spec.ts",
    "chromium:tests/path-workshop.spec.ts",
    "chromium:tests/shards.spec.ts",
    "script:scripts/go-race.test.mjs",
    "check:wasm",
  );
  assert.equal(count(plan, "chromium"), plan.inventory.chromium);
  for (const o of [
    "exploration",
    "numerical",
    "transport",
    "physical",
    "thumbnails",
    "run-tool",
    "docs-links",
    "webkit",
  ])
    assert.ok(obligations(plan).includes(o), o);
});

// Every product change runs a few cheap checks whatever it reaches: the
// format, types, vet, the build and the engine's and worker's checks, the
// production CSP with real exports under it, every notebook opening, and
// older links (#880). A change to tests alone carries none of them.
test("a product change carries the invariants; a test change does not", () => {
  const product = planOf([m("web/recursive/paths.ts")]);
  has(product, ...policy.productInvariants.units);
  for (const u of policy.productInvariants.units)
    assert.ok(reasonsOf(product, u).includes(policy.productInvariants.reason));
  assert.deepEqual([...policy.productInvariants.units].sort(), [
    "check:build",
    "check:format",
    "check:typecheck",
    "check:vet",
    "check:wasm",
    "chromium:tests/browser.spec.ts",
    "chromium:tests/csp.spec.ts",
    "chromium:tests/study-link.spec.ts",
    "script:scripts/verify-plan.test.mjs",
  ]);
  const testsOnly = planOf([m("tests/png.ts")]);
  for (const u of ["check:vet", "check:wasm", "chromium:tests/csp.spec.ts"])
    assert.ok(!units(testsOnly).has(u), u);
  // Artwork and documentation are not product changes either.
  lacks(planOf([m("docs/usage.md")]), ...policy.productInvariants.units);
  // A product change to Go carries them too.
  has(planOf([m("engine/newton/newton.go")]), "chromium:tests/csp.spec.ts");
});

// This file holds the policy to the repository: a print function's callers,
// where a workshop's settings are used, an area for each lazy import. An
// edit that breaks one names nothing here, so without the invariant both
// roles' local runs passed and only CI's `check` failed (#917).
test("an edit that ends a narrow claim runs the test that says so", () => {
  // Joined, since a path written out here would select this file by itself.
  const path = ["web", "lace", "Workshop.tsx"].join("/");
  const source = repoSource();
  const caller =
    'import { EngineClient as Other } from "../engine-client";\nexport const other = () => new Other().planarSolid({} as never);\n';
  const edited = {
    ...source,
    read: (p) => (p === path ? source.read(p) + caller : source.read(p)),
  };
  const { boundaries } = engineReach(edited, policy);
  assert.match(
    boundaries.get("tangentGardenPlanarSolid").problem,
    /web\/lace\/Workshop\.tsx calls it/,
  );
  const plan = planChanges({
    changes: [m(path)],
    source: edited,
    base: () => source,
    policy,
  });
  has(plan, "script:scripts/verify-plan.test.mjs");
});

test("a new test helper runs the test that lists the helpers of many areas", () => {
  // Joined, as above: a name written out here would select this file.
  const helper = ["tests", "tour.ts"].join("/");
  const user = ["tests", "lace-eye.spec.ts"].join("/");
  const source = repoSource();
  const text = {
    [helper]: "export const tour = 1;\n",
    [user]: `import { tour } from "./tour";\n${source.read(user)}`,
  };
  const plan = planChanges({
    changes: [{ status: "A", path: helper }, m(user)],
    source: {
      ...source,
      paths: [...source.paths, helper].sort(),
      has: (p) => p === helper || source.has(p),
      read: (p) => text[p] ?? source.read(p),
    },
    policy,
  });
  assert.equal(plan.full, null);
  has(plan, "script:scripts/verify-plan.test.mjs");
});

// The plan names the local route `make verify-change` takes (#880).
test("the gate in force follows the plan's route", () => {
  const gate = (changes) => {
    const plan = planOf(changes);
    return policyInForce(changes, plan).command;
  };
  assert.equal(gate([m("docs/usage.md")]), null);
  assert.equal(gate([m("tests/test-durations.json")]), "make check-durations");
  assert.equal(gate([m("web/recursive/paths.ts")]), "make verify-change");
  assert.equal(gate([m("tests/png.ts")]), "make verify-change");
  assert.equal(gate([m("package.json")]), "make pre-pr");
  assert.equal(gate([m("scripts/verify-change.mjs")]), "make pre-pr");
});

test("durations alone are #878's maintenance class with its own gate", () => {
  const plan = planOf([m("tests/test-durations.json")]);
  assert.equal(plan.class, "durations");
  has(plan, "chromium:tests/shards.spec.ts", "script:scripts/go-race.test.mjs");
  assert.deepEqual(obligations(plan), ["check-durations"]);
  assert.equal(plan.selected.length, 2);
});

// The planner's Go packages are Go's own: testdata, "_" and "." trees and
// nested modules (the guard's fixtures, #888) are no packages of this
// module, so no plan may owe results for them.
test("the plan's Go inventory is go list ./... with tests", () => {
  const listed = execFileSync(
    "go",
    [
      "list",
      "-f",
      "{{if or .TestGoFiles .XTestGoFiles}}{{.ImportPath}}{{end}}",
      "./...",
    ],
    { cwd: root, encoding: "utf8" },
  )
    .split("\n")
    .filter(Boolean)
    .map((p) =>
      p === policy.goModule ? "" : p.slice(policy.goModule.length + 1),
    )
    .sort();
  const graph = buildGraph(repoSource(), {
    roots: policy.literalRoots,
    goModule: policy.goModule,
  });
  const go = inventory(repoSource(), graph, policy).go;
  assert.deepEqual([...go].sort(), listed);
  assert.equal(
    planOf([m("scripts/raceguard/guard.go")]).inventory.go,
    listed.length,
  );
});

test("machinery, CI and unclassified paths expand to the full suite", () => {
  for (const [path, reason] of [
    ["scripts/verify-plan-policy.mjs", /machinery/],
    ["scripts/verify-change.mjs", /machinery/],
    ["tests/shards.ts", /machinery/],
    // The guard that proves what the race pass leaves out (#888), and the
    // planner's reading of its record (#919).
    ["scripts/race-record.mjs", /machinery/],
    ["scripts/raceguard/guard.go", /machinery/],
    ["scripts/raceguard/testdata/mod/safe/s_test.go", /machinery/],
    [".github/workflows/ci.yml", /CI/],
    ["vite.config.ts", /build/],
    ["notes.txt", /no rule/],
    ["web/notes.md", /no rule/],
    ["docs/figure.png", /no rule/],
  ]) {
    const plan = planOf([m("docs/usage.md"), m(path)]);
    assert.equal(plan.class, "full", path);
    assert.match(
      plan.full.reasons.map((r) => r.reason).join(" "),
      reason,
      path,
    );
    assert.equal(count(plan, "chromium"), plan.inventory.chromium, path);
  }
});

test("a new or moved spec file also runs the shard checks", () => {
  const added = planOf([{ status: "A", path: "tests/lace-view.spec.ts" }]);
  has(
    added,
    "chromium:tests/lace-view.spec.ts",
    "chromium:tests/shards.spec.ts",
  );
  const edited = planOf([m("tests/lace-view.spec.ts")]);
  lacks(edited, "chromium:tests/shards.spec.ts");
  // A rename counts both paths: the old one leaves the shards.
  const moved = planOf([
    {
      status: "R",
      from: "tests/lace-old.spec.ts",
      path: "tests/lace-view.spec.ts",
    },
  ]);
  has(
    moved,
    "chromium:tests/lace-view.spec.ts",
    "chromium:tests/shards.spec.ts",
  );
});

// ---------------------------------------------------------------------------
// Omissions: a mapping removed, a consumer changed.

test("an area the policy does not name expands to the full suite", () => {
  const { lace, ...markers } = policy.areaMarkers;
  const without = { ...policy, areaMarkers: markers };
  const plan = planOf([m("web/lace/EyeView.tsx")], without);
  assert.equal(plan.class, "full");
  assert.match(
    plan.full.reasons[0].reason,
    /web\/lace\/Preview\.tsx, which no area/,
  );
  // With the mapping, the same change stays narrow.
  assert.equal(planOf([m("web/lace/EyeView.tsx")]).full, null);

  const { ["web/planar-loop.tsx"]: _, ...areas } = policy.topLevelAreas;
  const plan2 = planOf([m("web/planar-loop.tsx")], {
    ...policy,
    topLevelAreas: areas,
  });
  assert.equal(plan2.class, "full");
});

test("a path no rule classifies expands to the full suite", () => {
  const without = {
    ...policy,
    rules: policy.rules.filter((r) => r.id !== "markdown"),
  };
  const plan = planOf([m("docs/usage.md")], without);
  assert.equal(plan.class, "full");
  assert.match(plan.full.reasons[0].reason, /no rule classifies it/);
});

const mini = (extra = {}) =>
  memorySource({
    Makefile: "test-scripts:\n\tnode --test scripts/a.test.mjs\n",
    "index.html": '<script type="module" src="/web/main.tsx"></script>',
    "web/main.tsx":
      'import { shared } from "./shared";\nconst Far = () => import("./far/Preview");\n',
    "web/shared.ts": "export const shared = 1;\n",
    "web/far/Preview.tsx":
      'import { calc } from "./calc";\nexport default calc;\n',
    "web/far/calc.ts": "export const calc = 2;\n",
    "tests/helper.ts": "export const help = 1;\n",
    "tests/a.spec.ts": 'import { help } from "./helper";\n',
    "tests/b.spec.ts": 'test("far", () => page.goto("/far"));\n',
    "tests/c.spec.ts": 'test("plain", () => page.goto("/"));\n',
    "scripts/a.test.mjs": 'import x from "./tool.mjs";\n',
    "scripts/tool.mjs": "export default 1;\n",
    ...extra,
  });
// A spec that walks every example, and the shell naming an area's module
// only as a type, which loads nothing at run time.
const miniBroad = () =>
  mini({
    "tests/d.spec.ts": 'test("every example", () => {});\n',
    "web/main.tsx":
      'import { shared } from "./shared";\nimport type { Calc } from "./far/calc";\nconst Far = () => import("./far/Preview");\n',
  });
const miniPolicy = {
  ...policy,
  topLevelAreas: {},
  areaMarkers: { far: /\/far/ },
  catalogs: [],
  broadSpecs: [],
};

test("changing a consumer changes the selection", () => {
  const before = planChanges({
    changes: [m("tests/helper.ts")],
    source: mini(),
    policy: miniPolicy,
  });
  assert.deepEqual(
    before.selected
      .filter((s) => s.unit.startsWith("chromium:"))
      .map((s) => s.unit),
    ["chromium:tests/a.spec.ts"],
  );
  const after = planChanges({
    changes: [m("tests/helper.ts")],
    source: mini({ "tests/c.spec.ts": 'import { help } from "./helper";\n' }),
    policy: miniPolicy,
  });
  assert.deepEqual(
    after.selected
      .filter((s) => s.unit.startsWith("chromium:"))
      .map((s) => s.unit),
    ["chromium:tests/a.spec.ts", "chromium:tests/c.spec.ts"],
  );
});

test("an area's module reaches its specs; a shell module reaches all", () => {
  const far = planChanges({
    changes: [m("web/far/calc.ts")],
    source: mini(),
    policy: miniPolicy,
  });
  assert.deepEqual(
    far.selected
      .filter((s) => /^(chromium|webkit):/.test(s.unit))
      .map((s) => s.unit),
    ["chromium:tests/b.spec.ts"],
  );
  assert.match(
    far.excluded.find((e) => e.unit === "chromium:tests/c.spec.ts").reason,
    /none of the areas reached \(far\)/,
  );
  const shell = planChanges({
    changes: [m("web/shared.ts")],
    source: mini(),
    policy: miniPolicy,
  });
  assert.equal(
    shell.selected.filter((s) => s.unit.startsWith("chromium:")).length,
    3,
  );
});

test("a walk of every example reaches every area; a type import reaches none", () => {
  const plan = planChanges({
    changes: [m("web/far/calc.ts")],
    source: miniBroad(),
    policy: { ...miniPolicy, broadSpecs: ["tests/d.spec.ts"] },
  });
  assert.deepEqual(
    plan.selected
      .filter((s) => s.unit.startsWith("chromium:"))
      .map((s) => s.unit),
    ["chromium:tests/b.spec.ts", "chromium:tests/d.spec.ts"],
  );
  assert.match(
    plan.selected.find((s) => s.unit === "chromium:tests/d.spec.ts").reasons[0],
    /walks every example/,
  );
  // In this repository the shell names a 4D module only as a type.
  const fourD = planOf([m("web/tesseract/App.tsx")]);
  assert.ok(count(fourD, "chromium") < fourD.inventory.chromium);
});

test("a removed module selects what still imports it", () => {
  const files = Object.fromEntries(
    mini().paths.map((p) => [p, mini().read(p)]),
  );
  delete files["tests/helper.ts"];
  const gone = planChanges({
    changes: [{ status: "D", path: "tests/helper.ts" }],
    source: memorySource(files),
    policy: miniPolicy,
  });
  assert.ok(units(gone).has("chromium:tests/a.spec.ts"));
  assert.equal(gone.full, null);
});

test("a helper nothing imports or names expands to the full suite", () => {
  const plan = planChanges({
    changes: [{ status: "A", path: "tests/orphan.ts" }],
    source: mini({ "tests/orphan.ts": "export const x = 1;\n" }),
    policy: miniPolicy,
  });
  assert.equal(plan.class, "full");
  assert.match(plan.full.reasons[0].reason, /no test imports or names it/);
});

test("a fixture runs the test that reads it, and one nothing reads the full suite", () => {
  // Every script fixture of this repository (#943). No string here names one,
  // which would have the planner select this file for it.
  const fixtures = repoSource().paths.filter((p) =>
    /^scripts\/fixtures\//.test(p),
  );
  assert.ok(fixtures.length > 1);
  for (const f of fixtures) {
    const plan = planOf([m(f)]);
    assert.equal(plan.full, null, f);
    assert.ok(count(plan, "script") > 0, f);
    lacks(plan, "script:scripts/verify-plan.test.mjs");
    if (/rerun-unacquired/.test(f))
      has(plan, "script:scripts/rerun-unacquired.test.mjs");
  }
  // A script that names the directory, as the policy does, reads none.
  const unread = "scripts/fixtures/unread.json";
  const plan = planChanges({
    changes: [{ status: "A", path: unread }],
    source: mini({
      [unread]: "{}\n",
      "scripts/rules.mjs": 'export const at = "scripts/fixtures/";\n',
    }),
    policy: miniPolicy,
  });
  assert.equal(plan.class, "full");
  assert.match(plan.full.reasons[0].reason, /no test imports or names it/);
});

test("a helper edited with what already selects its spec stays affected", () => {
  for (const changes of [
    [m("tests/a.spec.ts"), m("tests/helper.ts")],
    [m("tests/helper.ts"), m("tests/a.spec.ts")],
  ]) {
    const plan = planChanges({ changes, source: mini(), policy: miniPolicy });
    assert.equal(plan.full, null);
    has(plan, "chromium:tests/a.spec.ts");
  }
});

test("a script test no recipe runs is reported, not silently selected", () => {
  const plan = planChanges({
    changes: [{ status: "A", path: "scripts/b.test.mjs" }],
    source: mini({ "scripts/b.test.mjs": "1;\n" }),
    policy: miniPolicy,
  });
  assert.deepEqual(plan.inventory.unrunScriptTests, ["scripts/b.test.mjs"]);
  assert.match(plan.notes.join(" "), /does not run it/);
  const tool = planChanges({
    changes: [m("scripts/tool.mjs")],
    source: mini(),
    policy: {
      ...miniPolicy,
      rules: [
        {
          id: "tool",
          test: (p) => p === "scripts/tool.mjs",
          effect: "module",
          class: "tooling",
        },
        ...policy.rules,
      ],
    },
  });
  assert.ok(units(tool).has("script:scripts/a.test.mjs"));
});

// ---------------------------------------------------------------------------
// Git: where a comparison starts.

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "verify-plan-"));
  const run = (...args) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  run("init", "-q", "-b", "main");
  run("config", "user.email", "test@example.com");
  run("config", "user.name", "Test");
  run("config", "commit.gpgsign", "false");
  const write = (files) => {
    for (const [path, text] of Object.entries(files)) {
      const full = join(dir, path);
      if (text === null) rmSync(full, { force: true });
      else {
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, text);
      }
    }
  };
  const commit = (files, message) => {
    write(files);
    run("add", "--all");
    run("commit", "-q", "-m", message);
    return run("rev-parse", "HEAD");
  };
  return {
    dir,
    run,
    write,
    commit,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}
const seed = {
  Makefile: "test-scripts:\n\tnode --test scripts/a.test.mjs\n",
  "docs/a.md": "a\n",
  "tests/helper.ts": "export const h = 1;\n",
  "tests/a.spec.ts": 'import { h } from "./helper";\n',
  "tests/b.spec.ts": "test();\n",
  "scripts/a.test.mjs": "1;\n",
};
const tree = (r) => () =>
  workingTree((args, env) =>
    execFileSync("git", args, { cwd: r.dir, encoding: "utf8", env }),
  );

test("a local plan sees committed, staged, unstaged and untracked work", () => {
  const r = repo();
  try {
    r.commit(seed, "seed");
    r.run("update-ref", "refs/remotes/origin/main", "HEAD");
    r.run("switch", "-q", "-c", "work");
    r.commit({ "docs/committed.md": "c\n" }, "committed");
    r.write({ "docs/staged.md": "s\n" });
    r.run("add", "docs/staged.md");
    r.write({ "docs/a.md": "unstaged\n", "docs/untracked.md": "u\n" });
    const plan = makePlan({ cwd: r.dir, tree: tree(r) });
    assert.deepEqual(
      plan.changes.map((c) => `${c.status} ${c.path}`),
      [
        "M docs/a.md",
        "A docs/committed.md",
        "A docs/staged.md",
        "A docs/untracked.md",
      ],
    );
    assert.deepEqual(plan.source.working, {
      staged: 1,
      unstaged: 1,
      untracked: 1,
    });
    assert.equal(plan.class, "docs");
    assert.equal(plan.base.moved, 0);
    assert.equal(plan.policyInForce.command, null);
    // The tree is the one a commit of exactly this state would have.
    r.run("add", "--all");
    assert.equal(plan.source.candidateTree, r.run("write-tree"));
  } finally {
    r.cleanup();
  }
});

test("renames count both paths; deletions select what still imports them", () => {
  const r = repo();
  try {
    r.commit(seed, "seed");
    r.run("update-ref", "refs/remotes/origin/main", "HEAD");
    r.run("mv", "tests/b.spec.ts", "tests/c.spec.ts");
    r.run("rm", "-q", "tests/helper.ts");
    const plan = makePlan({ cwd: r.dir, tree: tree(r) });
    assert.deepEqual(
      plan.changes,
      [
        { status: "R", from: "tests/b.spec.ts", path: "tests/c.spec.ts" },
        { status: "D", path: "tests/helper.ts" },
      ].sort((a, b) => (a.path < b.path ? -1 : 1)),
    );
    const got = effectiveUnits(plan);
    assert.ok(got.has("chromium:tests/c.spec.ts"));
    assert.ok(
      got.has("chromium:tests/a.spec.ts"),
      "a.spec still imports the removed helper",
    );
    assert.ok(!got.has("chromium:tests/b.spec.ts"));
    // A mixed change: documentation beside them changes nothing else.
    r.write({ "docs/a.md": "b\n" });
    const mixed = makePlan({ cwd: r.dir, tree: tree(r) });
    assert.equal(mixed.class, "mixed");
    assert.deepEqual(mixed.classes, ["docs", "tests"]);
    assert.equal(mixed.changes.length, 3);
  } finally {
    r.cleanup();
  }
});

test("a base that moved is reported, and the change stays its own", () => {
  const r = repo();
  try {
    r.commit(seed, "seed");
    r.run("switch", "-q", "-c", "work");
    r.commit({ "docs/mine.md": "m\n" }, "mine");
    r.run("switch", "-q", "main");
    r.commit({ "tests/b.spec.ts": "moved on\n" }, "main moves");
    r.run("update-ref", "refs/remotes/origin/main", "main");
    r.run("switch", "-q", "work");
    const plan = makePlan({ cwd: r.dir, tree: tree(r) });
    assert.equal(plan.base.moved, 1);
    assert.deepEqual(
      plan.changes.map((c) => c.path),
      ["docs/mine.md"],
    );
    assert.match(explain(plan), /moved 1 commit since, so replan/);
  } finally {
    r.cleanup();
  }
});

test("missing or shallow history is an unsafe comparison and a full plan", () => {
  const r = repo();
  const shallow = mkdtempSync(join(tmpdir(), "verify-plan-shallow-"));
  try {
    r.commit(seed, "seed");
    const noBase = makePlan({ cwd: r.dir, tree: tree(r) });
    assert.equal(noBase.class, "full");
    assert.match(
      noBase.full.reasons[0].reason,
      /origin\/main is not in this clone/,
    );
    assert.deepEqual([...effectiveUnits(noBase)], ["full"]);
    assert.equal(noBase.policyInForce.command, "make pre-pr");

    r.commit({ "docs/b.md": "b\n" }, "second");
    r.run("switch", "-q", "-c", "side", "HEAD~1");
    r.commit({ "docs/c.md": "c\n" }, "side");
    execFileSync("git", [
      "clone",
      "-q",
      "--depth",
      "1",
      "--branch",
      "side",
      `file://${r.dir}`,
      shallow,
    ]);
    execFileSync(
      "git",
      [
        "fetch",
        "-q",
        "--depth",
        "1",
        "origin",
        "main:refs/remotes/origin/main",
      ],
      { cwd: shallow },
    );
    const cut = makePlan({
      cwd: shallow,
      tree: () =>
        execFileSync("git", ["rev-parse", "HEAD^{tree}"], {
          cwd: shallow,
          encoding: "utf8",
        }).trim(),
    });
    assert.equal(cut.class, "full");
    assert.match(cut.full.reasons[0].reason, /shallow clone/);
  } finally {
    r.cleanup();
    rmSync(shallow, { recursive: true, force: true });
  }
});

test("a CI plan compares the merge commit with its first parent", () => {
  const r = repo();
  try {
    r.commit(seed, "seed");
    r.run("switch", "-q", "-c", "work");
    r.commit({ "tests/helper.ts": "export const h = 2;\n" }, "helper");
    r.run("switch", "-q", "main");
    r.commit({ "docs/b.md": "b\n" }, "main moves");
    r.run("merge", "-q", "--no-ff", "-m", "merge", "work");
    const plan = makePlan({
      cwd: r.dir,
      mode: "ci",
      run: { id: 1, attempt: 1 },
    });
    assert.equal(plan.mode, "ci");
    assert.deepEqual(plan.changes, [{ status: "M", path: "tests/helper.ts" }]);
    assert.equal(plan.source.candidateTree, r.run("rev-parse", "HEAD^{tree}"));
    assert.equal(plan.base.commit, r.run("rev-parse", "HEAD^1"));
    assert.ok(effectiveUnits(plan).has("chromium:tests/a.spec.ts"));

    // A past merge, planned later the same way: a replay's plan.
    const mergeSha = r.run("rev-parse", "HEAD");
    r.commit({ "docs/c.md": "c\n" }, "not a merge");
    const past = makePlan({ cwd: r.dir, mode: "merge", head: mergeSha });
    assert.equal(past.mode, "merge");
    assert.deepEqual(past.changes, plan.changes);
    assert.equal(past.source.candidateTree, plan.source.candidateTree);
    const notMerge = makePlan({ cwd: r.dir, mode: "merge", head: "HEAD" });
    assert.equal(notMerge.class, "full");
    const single = makePlan({ cwd: r.dir, mode: "ci" });
    assert.equal(single.class, "full");
    assert.match(single.full.reasons[0].reason, /not a pull request's merge/);
  } finally {
    r.cleanup();
  }
});

test("a stale plan is named stale for its tree, base and policy", () => {
  const r = repo();
  try {
    r.commit(seed, "seed");
    r.run("update-ref", "refs/remotes/origin/main", "HEAD");
    r.run("switch", "-q", "-c", "work");
    r.write({ "docs/a.md": "edit\n" });
    const plan = makePlan({ cwd: r.dir, tree: tree(r) });
    assert.equal(
      staleness(plan, makePlan({ cwd: r.dir, tree: tree(r) })),
      null,
    );

    r.write({ "docs/a.md": "edited again\n" });
    const edited = makePlan({ cwd: r.dir, tree: tree(r) });
    assert.match(staleness(plan, edited).join(" "), /candidate tree/);

    r.run("switch", "-q", "main");
    r.run("stash", "-q");
    r.commit({ "docs/z.md": "z\n" }, "main moves");
    r.run("update-ref", "refs/remotes/origin/main", "main");
    r.run("switch", "-q", "work");
    r.run("stash", "pop", "-q");
    const moved = makePlan({ cwd: r.dir, tree: tree(r) });
    assert.match(staleness(edited, moved).join(" "), /base moved/);

    const other = { ...plan, policy: { ...plan.policy, revision: "0" } };
    assert.match(staleness(other, plan).join(" "), /policy has changed/);
  } finally {
    r.cleanup();
  }
});

test("widening keeps the prediction and records who added what", () => {
  const plan = planOf([m("docs/usage.md")]);
  const base = {
    ...plan,
    ...revisions(),
    additions: [],
  };
  const wider = widen(base, {
    unit: "chromium:tests/gallery.spec.ts",
    reason: "the change renames a gallery card",
    role: "reviewer",
    at: "2026-12-17T00:00:00Z",
  });
  assert.deepEqual(wider.selected, base.selected);
  assert.deepEqual(wider.additions, [
    {
      unit: "chromium:tests/gallery.spec.ts",
      reason: "the change renames a gallery card",
      role: "reviewer",
      at: "2026-12-17T00:00:00Z",
    },
  ]);
  assert.ok(effectiveUnits(wider).has("chromium:tests/gallery.spec.ts"));
  assert.throws(
    () =>
      widen(base, { unit: "chromium:gallery", reason: "x", role: "reviewer" }),
    /not a unit/,
  );
  assert.throws(
    () => widen(base, { unit: "full", role: "reviewer" }),
    /--reason/,
  );
  assert.throws(
    () => widen(base, { unit: "full", reason: "x", role: "owner" }),
    /--role/,
  );
});

test("the command plans this repository and writes a manifest", () => {
  const dir = mkdtempSync(join(tmpdir(), "verify-plan-cmd-"));
  try {
    const out = execFileSync(
      process.execPath,
      [
        join(import.meta.dirname, "verify-plan.mjs"),
        "--json",
        join(dir, "plan.json"),
      ],
      { cwd: root, encoding: "utf8" },
    );
    assert.match(out, /^Verification plan \(planner 7 /);
    const plan = JSON.parse(readFileSync(join(dir, "plan.json"), "utf8"));
    assert.equal(plan.schema, "tangent-garden/verification-plan");
    assert.equal(plan.version, 1);
    for (const key of [
      "planner",
      "policy",
      "createdAt",
      "source",
      "base",
      "changes",
      "inventory",
      "capabilities",
      "class",
      "selected",
      "excluded",
      "obligations",
      "additions",
      "policyInForce",
    ])
      assert.ok(key in plan, key);
    // CI's checkout is shallow and has no origin/main, so whether this
    // checkout yields a comparison depends on its clone: `--check` must
    // pass a plan with one and refuse a plan without one.
    const check = spawnSync(
      process.execPath,
      [
        join(import.meta.dirname, "verify-plan.mjs"),
        "--check",
        join(dir, "plan.json"),
      ],
      { cwd: root, encoding: "utf8" },
    );
    if (plan.base?.mergeBase) {
      assert.equal(check.status, 0, check.stdout + check.stderr);
      assert.match(check.stdout, /still describes this tree/);
    } else {
      assert.equal(check.status, 1, check.stdout + check.stderr);
      assert.match(check.stdout, /records no comparison/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a plan from the command checks out against its tree, and not after an edit", () => {
  const r = repo();
  const outside = mkdtempSync(join(tmpdir(), "verify-plan-check-"));
  const cli = (...args) =>
    spawnSync(
      process.execPath,
      [join(import.meta.dirname, "verify-plan.mjs"), ...args],
      { cwd: r.dir, encoding: "utf8" },
    );
  try {
    r.commit(seed, "seed");
    r.run("update-ref", "refs/remotes/origin/main", "HEAD");
    r.run("switch", "-q", "-c", "work");
    r.commit({ "docs/b.md": "b\n" }, "work");
    const out = join(outside, "plan.json");
    assert.equal(cli("--json", out).status, 0);
    assert.ok(JSON.parse(readFileSync(out, "utf8")).base.mergeBase);
    const fresh = cli("--check", out);
    assert.equal(fresh.status, 0, fresh.stdout + fresh.stderr);
    assert.match(fresh.stdout, /still describes this tree/);
    r.write({ "docs/b.md": "edited\n" });
    const edited = cli("--check", out);
    assert.equal(edited.status, 1, edited.stdout + edited.stderr);
    assert.match(edited.stdout, /candidate tree/);
  } finally {
    r.cleanup();
    rmSync(outside, { recursive: true, force: true });
  }
});

test("the policy names an area for every lazily loaded module, and each area's specs exist", () => {
  const plan = planOf([m("docs/usage.md")]);
  assert.deepEqual(plan.inventory.unmappedAreas, []);
  assert.deepEqual(plan.inventory.unrunScriptTests, []);
  for (const spec of policy.broadSpecs)
    assert.ok(repoSource().has(spec), `${spec} exists`);
  for (const c of policy.catalogs)
    assert.ok(repoSource().has(c), `${c} exists`);
  const used = new Set(plan.inventory.areas);
  for (const name of Object.keys(policy.areaMarkers))
    assert.ok(used.has(name), `area ${name} still loads lazily`);
});

test("in CI the planner writes a manifest and never fails the job", () => {
  const r = repo();
  const outside = mkdtempSync(join(tmpdir(), "verify-plan-nogit-"));
  try {
    r.commit(seed, "seed");
    const run = (cwd) => {
      const out = join(outside, "plan.json");
      const summary = join(outside, "summary.md");
      const result = spawnSync(
        process.execPath,
        [join(import.meta.dirname, "verify-plan.mjs"), "--ci", "--json", out],
        {
          cwd,
          encoding: "utf8",
          env: {
            ...process.env,
            RUN_ID: "77",
            RUN_ATTEMPT: "2",
            EVENT: "pull_request",
            GITHUB_STEP_SUMMARY: summary,
          },
        },
      );
      return {
        result,
        plan: JSON.parse(readFileSync(out, "utf8")),
        summary: readFileSync(summary, "utf8"),
      };
    };
    // Not a merge: an unsafe comparison, so the full plan.
    const single = run(r.dir);
    assert.equal(single.result.status, 0);
    assert.equal(single.plan.class, "full");
    assert.deepEqual(single.plan.run, {
      id: 77,
      attempt: 2,
      event: "pull_request",
      pr: null,
    });
    assert.match(single.summary, /### Verification plan/);
    // Not a repository at all: no comparison, the full plan, still exit 0.
    const none = run(outside);
    assert.equal(none.result.status, 0);
    assert.equal(none.plan.class, "full");
    assert.match(none.plan.full.reasons[0].reason, /unsafe comparison/);
  } finally {
    r.cleanup();
    rmSync(outside, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// From the exploration review: project membership, helpers, uncertain
// globs, staleness of the comparison itself, kept additions, classes and
// local obligations of the TypeScript side.

test("project membership matches what Playwright discovers, both projects of a shared file included", () => {
  const listed = execFileSync(
    join(root, "node_modules", ".bin", "playwright"),
    ["test", "--list", "--reporter=json"],
    {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, WEBKIT: "1" },
      maxBuffer: 256 * 2 ** 20,
    },
  );
  const discovered = new Set();
  for (const suite of JSON.parse(listed).suites) {
    const walk = (s) => {
      for (const spec of s.specs ?? [])
        for (const t of spec.tests ?? [])
          discovered.add(`${t.projectName}:tests/${suite.file}`);
      for (const c of s.suites ?? []) walk(c);
    };
    walk(suite);
  }
  const plan = planOf([m("web/main.tsx")]);
  const selected = new Set(
    plan.selected
      .map((s) => s.unit)
      .filter((u) => /^(chromium|webkit):/.test(u)),
  );
  assert.deepEqual([...selected].sort(), [...discovered].sort());
  assert.ok(selected.has("chromium:tests/mobile-inputs.spec.ts"));
  assert.ok(selected.has("webkit:tests/mobile-inputs.spec.ts"));
  // A change to the shared file runs it in both projects.
  has(
    planOf([m("tests/mobile-inputs.spec.ts")]),
    "chromium:tests/mobile-inputs.spec.ts",
    "webkit:tests/mobile-inputs.spec.ts",
  );
});

test("a helper's own words count as area evidence; an omnibus helper's do not", () => {
  const visit = 'export const visit = (page) => page.goto("/far");\n';
  const viaHelper = planChanges({
    changes: [m("web/far/calc.ts")],
    source: mini({
      "tests/visit.ts": visit,
      "tests/c.spec.ts":
        'import { visit } from "./visit";\ntest("x", () => visit(page));\n',
    }),
    policy: miniPolicy,
  });
  assert.ok(units(viaHelper).has("chromium:tests/c.spec.ts"));
  const inSpec = planChanges({
    changes: [m("web/far/calc.ts")],
    source: mini({
      "tests/c.spec.ts": `${visit}test("x", () => visit(page));\n`,
    }),
    policy: miniPolicy,
  });
  assert.ok(units(inSpec).has("chromium:tests/c.spec.ts"));
  // A helper the policy names as omnibus speaks for no area.
  const omnibus = planChanges({
    changes: [m("web/far/calc.ts")],
    source: mini({
      "tests/visit.ts": visit,
      "tests/c.spec.ts":
        'import { visit } from "./visit";\ntest("x", () => {});\n',
    }),
    policy: { ...miniPolicy, omnibusHelpers: ["tests/visit.ts"] },
  });
  assert.ok(!units(omnibus).has("chromium:tests/c.spec.ts"));
});

test("every helper that names many areas is listed as omnibus, with the rest followed", () => {
  const source = repoSource();
  const crowded = source.paths
    .filter((p) => /^tests\/[^/]+\.tsx?$/.test(p) && !p.endsWith(".spec.ts"))
    .filter(
      (p) =>
        Object.values(policy.areaMarkers).filter((re) =>
          re.test(source.read(p)),
        ).length > policy.omnibusAreas,
    );
  assert.deepEqual(
    crowded.filter((p) => !policy.omnibusHelpers.includes(p)),
    [],
    "name these in omnibusHelpers or narrow them",
  );
  for (const h of policy.omnibusHelpers) assert.ok(source.has(h), h);
});

test("a glob the planner cannot read expands to the full suite, promptly", () => {
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { globPattern } from ${JSON.stringify(join(import.meta.dirname, "verify-graph.mjs"))};
       console.log(String(globPattern("web/main.tsx", "./a/{one.ts")));`,
    ],
    { encoding: "utf8", timeout: 5000 },
  );
  assert.equal(result.status, 0, "globPattern returned");
  assert.match(result.stdout, /^null/);
  const plan = planChanges({
    changes: [m("web/shared.ts")],
    source: mini({
      "web/shared.ts":
        'export const all = import.meta.glob("./x/" + "{a.ts");\n'.replace(
          '" + "',
          "",
        ),
    }),
    policy: miniPolicy,
  });
  assert.equal(plan.class, "full");
  assert.match(plan.full.reasons.map((r) => r.reason).join(" "), /cannot read/);
});

test("a plan for another merge base is stale even with the same tree and target", () => {
  const r = repo();
  try {
    const a = r.commit(seed, "A");
    r.run("switch", "-q", "-c", "work");
    const b = r.commit({ "tests/helper.ts": "export const h = 2;\n" }, "B");
    r.commit({ "docs/readme.md": "r\n" }, "C");
    r.run("update-ref", "refs/remotes/origin/main", b);
    const onB = makePlan({ cwd: r.dir, tree: tree(r) });
    assert.deepEqual(
      onB.changes.map((c) => c.path),
      ["docs/readme.md"],
    );
    // D: C's exact tree, with A as its parent. Same target and tree; the
    // merge base, and so the change, is different.
    const d = r.run(
      "commit-tree",
      r.run("rev-parse", "HEAD^{tree}"),
      "-p",
      a,
      "-m",
      "D",
    );
    r.run("reset", "-q", "--hard", d);
    const onA = makePlan({ cwd: r.dir, tree: tree(r) });
    assert.equal(onA.source.candidateTree, onB.source.candidateTree);
    assert.equal(onA.base.commit, onB.base.commit);
    assert.match(staleness(onB, onA).join(" "), /merge base/);
    // A plan missing what makes it checkable fails closed.
    const { base, ...bare } = onB;
    assert.ok(staleness(bare, onB));
    // Two plans with no comparison at all agree on nothing checkable.
    const unsafe = { ...onB, source: null, base: null };
    assert.ok(staleness(unsafe, unsafe));
  } finally {
    r.cleanup();
  }
});

test("the policy's revision covers every policy input it imports", () => {
  assert.ok(revisions().policy.files.includes("webkit-relevance.mjs"));
  assert.ok(revisions().planner.files.includes("pre-pr.mjs"));
});

test("re-planning an unchanged tree keeps its additions; a changed tree starts again", () => {
  const r = repo();
  const state = mkdtempSync(join(tmpdir(), "verify-plan-state-"));
  try {
    r.commit(seed, "seed");
    r.run("update-ref", "refs/remotes/origin/main", "HEAD");
    r.write({ "tests/helper.ts": "export const h = 3;\n" });
    const cli = (...args) =>
      execFileSync(
        process.execPath,
        [join(import.meta.dirname, "verify-plan.mjs"), "--quiet", ...args],
        {
          cwd: r.dir,
          encoding: "utf8",
          env: { ...process.env, VERIFICATION_DIR: state },
        },
      );
    cli(
      "--add",
      "chromium:tests/b.spec.ts",
      "--reason",
      "cross-check",
      "--role",
      "reviewer",
    );
    const file = cli().match(/Manifest: (.*)/)[1];
    const kept = JSON.parse(readFileSync(file, "utf8"));
    assert.deepEqual(
      kept.additions.map((a) => a.unit),
      ["chromium:tests/b.spec.ts"],
    );
    assert.ok(
      !kept.selected.some((s) => s.unit === "chromium:tests/b.spec.ts"),
    );
    r.write({ "tests/helper.ts": "export const h = 4;\n" });
    const fresh = JSON.parse(
      readFileSync(cli().match(/Manifest: (.*)/)[1], "utf8"),
    );
    assert.deepEqual(fresh.additions, []);
  } finally {
    r.cleanup();
    rmSync(state, { recursive: true, force: true });
  }
});

test("a change's classes do not depend on the order of its paths", () => {
  const a = planOf([
    m("engine/newton/newton.go"),
    m("engine/newton/newton_test.go"),
  ]);
  const b = planOf([
    m("engine/newton/newton_test.go"),
    m("engine/newton/newton.go"),
  ]);
  assert.deepEqual(a.classes, ["product", "tests"]);
  assert.deepEqual(b.classes, a.classes);
  assert.equal(a.class, "mixed");
});

test("printable output and the transport call for their local checks from TypeScript too", () => {
  for (const path of [
    "web/threebody/print.ts",
    "web/lace/physical.ts",
    "web/relief/model.ts",
  ])
    assert.ok(obligations(planOf([m(path)])).includes("physical"), path);
  for (const path of ["web/engine-client.ts", "web/lifted.ts"])
    assert.ok(obligations(planOf([m(path)])).includes("transport"), path);
  assert.ok(
    !obligations(planOf([m("web/recursive/paths.ts")])).includes("physical"),
  );
});

test("an addition must name a unit of this plan or a known obligation", () => {
  const plan = {
    ...planOf([m("docs/usage.md")]),
    ...revisions(),
    additions: [],
  };
  const add = (unit) =>
    widen(plan, { unit, reason: "r", role: "reviewer", at: "t" });
  assert.throws(() => add("go:physcial"), /not a unit of this plan/);
  assert.throws(() => add("local:slicer"), /not a unit of this plan/);
  assert.equal(add("go:physical").additions.length, 1);
  assert.equal(add("local:physical").additions.length, 1);
  assert.equal(add("full").additions.length, 1);
});

// ---------------------------------------------------------------------------
// Engine boundaries (#918): Go that only a reviewed bridge function reaches
// is planned as an edit of the module that calls it. Every page loads the
// engine, so anything else it holds still reaches every spec.

// The same tree on both sides: a modified file is judged by what reaches
// its declarations before and after.
const engineOf = (...paths) =>
  planChanges({
    changes: paths.map(m),
    source: repoSource(),
    base: repoSource,
    policy,
  });
const explained = (plan) =>
  explain({
    ...plan,
    ...revisions(),
    policyInForce: policyInForce(plan.changes ?? [], plan),
  });
const allBrowsers = (plan) => {
  assert.equal(count(plan, "chromium"), plan.inventory.chromium);
  assert.equal(count(plan, "webkit"), plan.inventory.webkit);
};

test("Go only the print functions reach is planned by the workshops that call them", () => {
  // physical/climb.go raises lines for a relief (BuildPlanarSolid and, on a
  // field, BuildFractalSolid) and shares its smoothing with a path's
  // pieces. No drawing in the 2D, 3D or 4D notebooks calls it.
  const plan = engineOf("physical/climb.go");
  assert.equal(plan.full, null);
  has(
    plan,
    "chromium:tests/climbing-relief.spec.ts",
    "chromium:tests/relief.spec.ts",
    "chromium:tests/fractal-relief.spec.ts",
    "chromium:tests/path-workshop.spec.ts",
    "chromium:tests/gallery.spec.ts", // walks every example
    "chromium:tests/help-text.spec.ts",
    "chromium:tests/csp.spec.ts", // the invariants
    "chromium:tests/study-link.spec.ts",
    "go:physical",
    "check:wasm",
    "check:vet",
    "check:build",
  );
  lacks(
    plan,
    "chromium:tests/tesseract-flight.spec.ts",
    "chromium:tests/planar-path.spec.ts",
    "chromium:tests/spatial-ride.spec.ts",
    "chromium:tests/loom.spec.ts",
  );
  assert.ok(count(plan, "chromium") < 70, `${count(plan, "chromium")} specs`);
  // What only a local run supplies is owed as before.
  for (const o of ["exploration", "numerical", "physical", "thumbnails"])
    assert.ok(obligations(plan).includes(o), o);
  const [found] = plan.engine;
  assert.equal(found.path, "physical/climb.go");
  assert.ok(found.functions.includes("tangentGardenPlanarSolid"));
  assert.ok(found.consumers.includes("web/relief/Workshop.tsx"));
  assert.match(
    explained(plan),
    /Engine: physical\/climb\.go is reached only through .*tangentGardenPlanarSolid.*web\/relief\/Workshop\.tsx/,
  );
});

test("a print function's own bridge file is planned by its workshop alone", () => {
  const plan = engineOf("cmd/wasm/planarsolid.go");
  assert.deepEqual(plan.engine[0].functions, ["tangentGardenPlanarSolid"]);
  assert.deepEqual(plan.engine[0].consumers, [
    "web/relief/Crowded.tsx",
    "web/relief/Workshop.tsx",
  ]);
  assert.ok(obligations(plan).includes("transport"));
  has(
    plan,
    "chromium:tests/relief.spec.ts",
    "chromium:tests/relief-bonded.spec.ts",
    "chromium:tests/relief-keyhole.spec.ts",
    "chromium:tests/three-body-print.spec.ts", // prints a history's relief
    "webkit:tests/webkit.spec.ts", // opens a workshop
  );
  // No more than an edit of the module that calls it, and the specs that
  // make the call themselves.
  const relief = units(planOf([m("web/relief/Workshop.tsx")]));
  for (const { unit, reasons } of plan.selected)
    if (unit.startsWith("chromium:") && !relief.has(unit))
      assert.match(reasons.join(), /calls it/, unit);
});

test("Go the notebooks or an unreviewed function share still reaches every spec", () => {
  for (const [path, why] of [
    ["engine/engine.go", /tangentGardenCompute|when the engine starts|main/],
    ["engine/expr/expr.go", /./],
    ["engine3/surface.go", /./],
    ["cmd/wasm/main.go", /./],
    ["cmd/wasm/mesh.go", /./],
    ["engine/newton/newton.go", /tangentGardenNewton.*no reviewed boundary/],
    ["engine/shorten/shorten.go", /tangentGardenShorten/],
  ]) {
    const plan = engineOf(path);
    allBrowsers(plan);
    assert.match(plan.engine[0].broad, why, path);
  }
  assert.match(
    explained(engineOf("engine/newton/newton.go")),
    /Engine: engine\/newton\/newton\.go reaches every page: .*tangentGardenNewton/,
  );
});

test("a mixed change keeps the union: one shared file reaches every spec", () => {
  allBrowsers(engineOf("physical/climb.go", "web/engine.worker.ts"));
  allBrowsers(engineOf("physical/climb.go", "web/planar-link.ts"));
  allBrowsers(engineOf("physical/climb.go", "engine/expr/expr.go"));
  // Two narrow files select what each does.
  const both = engineOf("physical/climb.go", "web/recursive/paths.ts");
  has(
    both,
    ...units(engineOf("physical/climb.go")),
    ...units(engineOf("web/recursive/paths.ts")),
  );
  const full = engineOf("physical/climb.go", "scripts/raceguard/guard.go");
  assert.ok(full.full);
  assert.equal(full.excluded.length, 0);
});

test("without the base tree an engine change reaches every spec", () => {
  allBrowsers(planOf([m("physical/climb.go")]));
  const unreadable = planChanges({
    changes: [m("physical/climb.go")],
    source: repoSource(),
    base: () => {
      throw new Error("missing blob");
    },
    policy,
  });
  allBrowsers(unreadable);
  assert.match(unreadable.engine[0].broad, /base/);
});

test("every reviewed boundary still holds in this repository", () => {
  // A boundary whose chain no longer holds only costs time (its Go reaches
  // every spec), so nothing else would report it.
  const { boundaries } = engineReach(repoSource(), policy);
  assert.deepEqual(
    [...boundaries.keys()].sort(),
    Object.keys(policy.engineBoundaries).sort(),
  );
  for (const [name, b] of boundaries) assert.equal(b.problem, null, name);
});

// A small app with an engine: two print functions of their own package, a
// drawing the shell asks for, a lazily loaded workshop for each print, and
// a spec for each workshop beside a plain one.
const bridge = (name, body, more = "") =>
  `package main\n\nimport "tangentgarden/solid"\n\n${more}func register${name}() {\n\tjs.Global().Set("tangentGarden${name}", js.FuncOf(func(this js.Value, args []js.Value) any {\n\t\treturn ${body}\n\t}))\n}\n`;
const workshop = (call) =>
  `import { EngineClient } from "../engine-client";\nexport async function prepare() {\n  const client = new EngineClient();\n  return client.${call}({});\n}\n`;
const engineApp = {
  "go.mod": "module tangentgarden\n",
  "cmd/wasm/main.go":
    'package main\n\nimport "tangentgarden/draw"\n\nfunc main() {\n\tregisterCup()\n\tregisterDish()\n\tjs.Global().Set("tangentGardenDraw", js.FuncOf(func(this js.Value, args []js.Value) any {\n\t\treturn draw.Curve()\n\t}))\n\tselect {}\n}\n',
  "cmd/wasm/cup.go": bridge("Cup", "solid.Cup()"),
  "cmd/wasm/dish.go": bridge("Dish", "solid.Dish()"),
  "draw/draw.go": "package draw\n\nfunc Curve() int { return 1 }\n",
  "solid/cup.go":
    "package solid\n\n// Cup calls Dish in a comment only.\nfunc Cup() int { return wall(2) }\n",
  "solid/dish.go":
    "package solid\n\nfunc Dish() int { return wall(3) + rim() }\n",
  "solid/rim.go": "package solid\n\nfunc rim() int { return 1 }\n",
  "solid/wall.go": "package solid\n\nfunc wall(n int) int { return n }\n",
  "solid/cup_test.go": "package solid\n",
  "web/engine-client.ts":
    'export class EngineClient {\n  private worker = new Worker(new URL("./engine.worker.ts", import.meta.url));\n  async cup(q: object) {\n    return this.request({ action: "cup", cup: q });\n  }\n  async dish(q: object) {\n    return this.request({ action: "dish", dish: q });\n  }\n}\n',
  "web/engine.worker.ts":
    'declare const tangentGardenCup: (json: string) => string;\ndeclare const tangentGardenDish: (json: string) => string;\nself.onmessage = async ({ data }) => {\n  try {\n    if (data.action === "cup") {\n      self.postMessage(tangentGardenCup(data.cup));\n      return;\n    }\n    if (data.action === "dish") {\n      self.postMessage(tangentGardenDish(data.dish));\n      return;\n    }\n  } catch {}\n};\n',
  "web/main.tsx":
    'import { shared } from "./shared";\nimport { EngineClient } from "./engine-client";\nconst Cups = () => import("./cups/Workshop");\nconst Dishes = () => import("./dishes/Workshop");\n',
  "web/cups/Workshop.tsx": workshop("cup"),
  "web/dishes/Workshop.tsx": workshop("dish"),
  "tests/cups.spec.ts": 'test("cups", () => open("Print", "/cups"));\n',
  "tests/dishes.spec.ts": 'test("dishes", () => open("Print", "/dishes"));\n',
};
const enginePolicy = {
  ...miniPolicy,
  areaMarkers: { far: /\/far/, cups: /\/cups/, dishes: /\/dishes/ },
  engineBoundaries: {
    tangentGardenCup: {
      action: "cup",
      consumers: ["web/cups/Workshop.tsx"],
      opened: /Print/,
    },
    tangentGardenDish: {
      action: "dish",
      consumers: ["web/dishes/Workshop.tsx"],
      opened: /Print/,
    },
  },
};
// The plan of a change to `path`, from the app to the app with `after` in
// it (null removes a file).
const enginePlan = (path, after = {}, { before = {}, over = {} } = {}) => {
  const files = { ...engineApp, ...before };
  const base = mini(files);
  const next = { ...files, ...after };
  for (const k of Object.keys(next)) if (next[k] === null) delete next[k];
  const status = after[path] === null ? "D" : path in files ? "M" : "A";
  return planChanges({
    changes: [{ status, path }],
    source: mini(next),
    base: () => base,
    policy: { ...enginePolicy, ...over },
  });
};
const specsOf = (plan) =>
  [...units(plan)]
    .filter((u) => u.startsWith("chromium:"))
    .map((u) => u.slice("chromium:tests/".length, -".spec.ts".length))
    .sort();
const everySpec = ["a", "b", "c", "cups", "dishes"];
const broadPlan = (plan, why, message) => {
  assert.deepEqual(specsOf(plan), everySpec, message);
  assert.match(plan.engine[0].broad, why, message);
};

test("a declaration reaches the bridge functions that can run it, and no others", () => {
  assert.deepEqual(specsOf(enginePlan("solid/cup.go")), ["cups"]);
  assert.deepEqual(specsOf(enginePlan("solid/rim.go")), ["dishes"]);
  assert.deepEqual(specsOf(enginePlan("solid/wall.go")), ["cups", "dishes"]);
  assert.deepEqual(specsOf(enginePlan("cmd/wasm/cup.go")), ["cups"]);
  broadPlan(enginePlan("draw/draw.go"), /main/);
  // A comment or a string is no reference, and a test file builds nothing.
  assert.deepEqual(specsOf(enginePlan("solid/cup_test.go")), []);
});

test("a new caller in another file ends the isolation, with no edit to the mapping", () => {
  const drawn =
    'package draw\n\nimport "tangentgarden/solid"\n\nfunc Curve() int { return solid.Cup() }\n';
  // The drawing calls the cup already: an edit of the cup alone is broad.
  broadPlan(
    enginePlan("solid/cup.go", {}, { before: { "draw/draw.go": drawn } }),
    /main/,
  );
  // The change itself adds the call: either file's edit sees it.
  for (const path of ["solid/cup.go", "draw/draw.go"])
    broadPlan(enginePlan(path, { "draw/draw.go": drawn }), /main/);
  // It removes the call: the drawing could reach it until now.
  broadPlan(
    enginePlan(
      "solid/cup.go",
      { "draw/draw.go": engineApp["draw/draw.go"] },
      { before: { "draw/draw.go": drawn } },
    ),
    /main/,
  );
  // Another print function starts to use it.
  assert.deepEqual(
    specsOf(
      enginePlan("solid/cup.go", {
        "solid/dish.go":
          "package solid\n\nfunc Dish() int { return Cup() + rim() }\n",
      }),
    ),
    ["cups", "dishes"],
  );
  // A method on a type the drawing holds, declared beside the cup.
  broadPlan(
    enginePlan(
      "solid/cup.go",
      {
        "solid/cup.go":
          "package solid\n\nfunc Cup() int { return wall(2) }\n\nfunc (s Shape) String() string { return s.name }\n",
      },
      {
        before: {
          "solid/shape.go":
            "package solid\n\ntype Shape struct{ name string }\n",
          "draw/draw.go":
            'package draw\n\nimport "tangentgarden/solid"\n\nfunc Curve() any { return solid.Shape{} }\n',
        },
      },
    ),
    /main/,
  );
});

test("only a spec that opens the calling workshop, or walks every example, runs its Go", () => {
  const before = {
    // Names the area, and never opens what calls the engine.
    "tests/b.spec.ts": 'test("a view", () => page.goto("/cups"));\n',
    // Opens a workshop, of another area.
    "tests/c.spec.ts": 'test("other", () => open("Print", "/dishes"));\n',
    // Opens it through a helper's words.
    "tests/a.spec.ts": 'import { cup } from "./helper";\n',
    "tests/helper.ts": 'export const cup = () => open("Print", "/cups");\n',
    "tests/walk.spec.ts": 'test("every example", () => {});\n',
  };
  const over = { broadSpecs: ["tests/walk.spec.ts"] };
  const plan = enginePlan("solid/cup.go", {}, { before, over });
  assert.deepEqual(specsOf(plan), ["a", "cups", "walk"]);
  // An edit of the workshop itself still reaches every spec of its area.
  assert.deepEqual(
    specsOf(enginePlan("web/cups/Workshop.tsx", {}, { before, over })),
    ["a", "b", "cups", "walk"],
  );
  // A boundary that does not say what opens its workshop is not one.
  broadPlan(
    enginePlan(
      "solid/cup.go",
      {},
      {
        over: {
          engineBoundaries: {
            tangentGardenCup: {
              action: "cup",
              consumers: ["web/cups/Workshop.tsx"],
            },
          },
        },
      },
    ),
    /names nothing that opens/,
  );
});

test("both sides of a change count: what used a removed or added declaration", () => {
  // Dish used rim before the change; the candidate no longer names it.
  assert.deepEqual(
    specsOf(
      enginePlan("solid/rim.go", {
        "solid/rim.go": null,
        "solid/dish.go":
          "package solid\n\nfunc Dish() int { return wall(3) }\n",
      }),
    ),
    ["dishes"],
  );
  // A new file takes over a name Cup already calls.
  assert.deepEqual(
    specsOf(
      enginePlan(
        "solid/min.go",
        {
          "solid/min.go":
            "package solid\n\nfunc min(a, b int) int { return b }\n",
        },
        {
          before: {
            "solid/cup.go":
              "package solid\n\nfunc Cup() int { return min(1, 2) }\n",
          },
        },
      ),
    ),
    ["cups"],
  );
});

test("a file is judged by the declarations that differ, unless its imports do", () => {
  const file = (cup, dish, head = "") =>
    `package solid\n${head}\nfunc Cup() int { return ${cup} }\n\nfunc Dish() int { return ${dish} }\n`;
  const before = { "solid/cup.go": file(1, 1), "solid/dish.go": null };
  const edit = (text) => {
    const files = { ...before };
    delete files["solid/dish.go"];
    return enginePlan(
      "solid/cup.go",
      { "solid/cup.go": text, "solid/dish.go": null },
      { before: files },
    );
  };
  assert.deepEqual(specsOf(edit(file(2, 1))), ["cups"]);
  assert.deepEqual(specsOf(edit(file(1, '"2"'))), ["dishes"]);
  assert.deepEqual(specsOf(edit(file(2, 2))), ["cups", "dishes"]);
  // Imports, constraints and an edit no declaration shows are the whole file.
  for (const head of [
    '\nimport "tangentgarden/draw"\n',
    "\n// Only a comment.\n",
  ])
    assert.deepEqual(
      specsOf(edit(file(2, 1, head))).length,
      head.includes("import") ? 2 : 1,
    );
  assert.deepEqual(specsOf(edit(file(1, 1, "\n// Only a comment.\n"))), [
    "cups",
    "dishes",
  ]);
});

test("names are read as Go reads them, beyond ASCII", () => {
  // Each puts code the drawing runs in the cup's own file, under a name no
  // ASCII pattern sees; only its body or value changes.
  const after = "package solid\n\nfunc Cup() int { return wall(2) }\n\n";
  const drawing = (use) =>
    `package draw\n\nimport "tangentgarden/solid"\n\nfunc Curve() any { return ${use} }\n`;
  for (const [declared, use, more = {}] of [
    [(n) => `func Δh() int { return ${n} }\n`, "solid.Δh()"],
    [(n) => `var Δh = [1]int{${n}}\n`, "solid.Δh"],
    [(n) => `const (\n\ta = 1\n\tΔh = ${n}\n)\n`, "solid.Δh"],
    [(n) => `type Δh struct{ a [${n}]int }\n`, "solid.Δh{}"],
    [
      (n) => `func (s Größe) Weite() int { return ${n} }\n`,
      "solid.Größe{}",
      { "solid/shape.go": "package solid\n\ntype Größe struct{}\n" },
    ],
    // Reached inside its own package, through an ASCII name.
    [
      (n) => `func δ() int { return ${n} }\n`,
      "solid.Shared()",
      {
        "solid/shared.go":
          "package solid\n\nfunc Shared() int { return 2*δ() }\n",
      },
    ],
    // A letter that is no ASCII word character beside an ASCII name.
    [
      (n) => `func hΔ() int { return ${n} }\n`,
      "solid.Shared()",
      {
        "solid/shared.go":
          "package solid\n\nfunc Shared() int { return hΔ() }\n",
      },
    ],
  ])
    broadPlan(
      enginePlan(
        "solid/cup.go",
        { "solid/cup.go": after + declared(2) },
        {
          before: {
            ...more,
            "solid/cup.go": after + declared(1),
            "draw/draw.go": drawing(use),
          },
        },
      ),
      /main/,
      declared(1),
    );
  // An import's own name for the package.
  broadPlan(
    enginePlan(
      "solid/cup.go",
      {},
      {
        before: {
          "draw/draw.go":
            'package draw\n\nimport σ "tangentgarden/solid"\n\nfunc Curve() int { return σ.Cup() }\n',
        },
      },
    ),
    /main/,
  );
  // Prose and strings stay free to use any letter.
  assert.deepEqual(
    specsOf(
      enginePlan("solid/cup.go", {
        "solid/cup.go":
          'package solid\n\n// δ is small.\nfunc Cup() int { δ := wall(3); return len("Δ") + δ }\n',
      }),
    ),
    ["cups"],
  );
});

test("a function on a line of its own continues a declaration only as Go would", () => {
  // var cup = <newline> func() error {…}: one declaration, whose calls count.
  const split = (n) =>
    `package solid\n\nfunc Cup() int { return run(hook) }\n\nvar hook =\nfunc() error { return rim(${n}) }\n`;
  const plan = enginePlan(
    "solid/rim.go",
    {
      "solid/rim.go": "package solid\n\nfunc rim(n int) error { return nil }\n",
    },
    { before: { "solid/cup.go": split(1) } },
  );
  broadPlan(plan, /starts/);
  // A literal ends its line however it is written: what follows is a
  // function of its own, here one the drawing calls.
  for (const literal of ["1.", "2 * 1.", "0x1p4", "'='", '"="', "`+`", "1i"]) {
    const file = (n) =>
      `package solid\n\nfunc Cup() any { return k }\n\nconst k = ${literal}\nfunc Lid() int { return ${n} }\n`;
    broadPlan(
      enginePlan(
        "solid/cup.go",
        { "solid/cup.go": file(2) },
        {
          before: {
            "solid/cup.go": file(1),
            "draw/draw.go":
              'package draw\n\nimport "tangentgarden/solid"\n\nfunc Curve() int { return solid.Lid() }\n',
          },
        },
      ),
      /main/,
      literal,
    );
  }
  // After a complete declaration, a function must have a name.
  for (const text of [
    "package solid\n\nvar a = 1\nfunc (n int) int { return n }\n",
    'package solid\n\nvar a = ""\nfunc !odd() int { return 1 }\n',
    "package solid\n\nfunc (c cup) Fill[T any](v T) {}\n",
    "package solid\n\nfunc (*) Fill() {}\n",
  ])
    broadPlan(
      enginePlan("solid/cup.go", { "solid/cup.go": text }),
      /cannot name/,
      text,
    );
});

test("a method is reached through an interface, an embedded type or the standard library", () => {
  const types = (method) => ({
    "solid/shape.go":
      "package solid\n\ntype shape interface{ area() int }\n\ntype disk struct{ r int }\n",
    "solid/disk.go": `package solid\n\nfunc (d disk) ${method} { return 0 }\n`,
  });
  // Through an interface value: Cup names disk, measure calls area.
  assert.deepEqual(
    specsOf(
      enginePlan(
        "solid/disk.go",
        {},
        {
          before: {
            ...types("area() int"),
            "solid/measure.go":
              "package solid\n\nfunc measure(s shape) int { return s.area() }\n",
            "solid/cup.go":
              "package solid\n\nfunc Cup() int { return measure(disk{1}) }\n",
          },
        },
      ),
    ),
    ["cups"],
  );
  // Its name is read before the type is met.
  assert.deepEqual(
    specsOf(
      enginePlan(
        "solid/disk.go",
        {},
        {
          before: {
            ...types("area() int"),
            "solid/one.go":
              "package solid\n\nfunc one() disk { return disk{1} }\n",
            "solid/cup.go":
              "package solid\n\nfunc Cup() int { return one().area() }\n",
          },
        },
      ),
    ),
    ["cups"],
  );
  // The standard library may call any exported method of a value it is
  // handed, whether or not the module names it.
  assert.deepEqual(
    specsOf(
      enginePlan(
        "solid/disk.go",
        {},
        {
          before: {
            ...types("MarshalText() int"),
            "solid/cup.go":
              "package solid\n\nfunc Cup() any { return print(disk{1}) }\n",
          },
        },
      ),
    ),
    ["cups"],
  );
  // Removing a method changes what its type's users do, though the
  // candidate holds no trace of it.
  assert.deepEqual(
    specsOf(
      enginePlan(
        "solid/disk.go",
        { "solid/disk.go": "package solid\n" },
        {
          before: {
            ...types("String() int"),
            "solid/cup.go":
              "package solid\n\nfunc Cup() any { return print(disk{1}) }\n",
          },
        },
      ),
    ),
    ["cups"],
  );
});

test("what runs as the engine starts reaches every page", () => {
  const cup = "package solid\n\nfunc Cup() int { return wall(2) }\n";
  broadPlan(
    enginePlan("solid/cup.go", {
      "solid/cup.go": `${cup}\nfunc init() { wall(1) }\n`,
    }),
    /starts/,
  );
  broadPlan(
    enginePlan("solid/cup.go", {
      "solid/cup.go": `${cup}\nvar size = wall(4)\n`,
    }),
    /starts/,
  );
  // As before: a removed initializer ran on every page too.
  broadPlan(
    enginePlan(
      "solid/cup.go",
      { "solid/cup.go": cup },
      { before: { "solid/cup.go": `${cup}\nvar size = wall(4)\n` } },
    ),
    /starts/,
  );
  // A literal, or an error's text, runs nothing.
  assert.deepEqual(
    specsOf(
      enginePlan("solid/cup.go", {
        "solid/cup.go": `${cup.replace("wall(2)", "wall(sizes[0], errCup)")}\nvar sizes = [2]int{1, 2}\nvar errCup = errors.New("no (cup)")\n`,
      }),
    ),
    ["cups"],
  );
  // Work beside the registration, before or after it, runs at the start.
  for (const [at, more] of [
    ["func registerCup() {\n", "func registerCup() {\n\tsolid.Cup()\n"],
    ["\n\t}))\n}", "\n\t}))\n\tsolid.Cup()\n}"],
  ]) {
    const file = engineApp["cmd/wasm/cup.go"];
    assert.ok(file.includes(at));
    broadPlan(
      enginePlan("cmd/wasm/cup.go", {
        "cmd/wasm/cup.go": file.replace(at, more),
      }),
      /does more than register/,
    );
  }
});

test("Go the planner cannot follow reaches every page", () => {
  for (const [text, why] of [
    [
      'package solid\n\nimport . "tangentgarden/draw"\n\nfunc Cup() int { return Curve() }\n',
      /dot import/,
    ],
    ["package solid\n\nfunc Cup() int { return wall(2) \n", /unbalanced/],
    [
      "package solid\n\n//go:linkname Cup other.Cup\nfunc Cup() int\n",
      /linkname/,
    ],
  ])
    broadPlan(enginePlan("solid/cup.go", { "solid/cup.go": text }), why);
  // Layout is no evidence: gofmt does not check every package.
  const crowded = (n) =>
    `package solid\n  func other() int { return 2 }; func rim() int { return ${n} }\n`;
  assert.deepEqual(
    specsOf(
      enginePlan(
        "solid/rim.go",
        { "solid/rim.go": crowded(2) },
        { before: { "solid/rim.go": crowded(1) } },
      ),
    ),
    ["dishes"],
  );
  // A declaration nothing reaches may be one the reading missed.
  broadPlan(
    enginePlan("solid/spare.go", {
      "solid/spare.go": "package solid\n\nfunc spare() int { return 1 }\n",
    }),
    /no bridge function/,
  );
});

test("a boundary holds only while every step of its chain does", () => {
  const worker = engineApp["web/engine.worker.ts"];
  const client = engineApp["web/engine-client.ts"];
  const cases = [
    // A consumer outside the reviewed set, in the shell or lazily loaded.
    [
      { "web/shared.ts": workshop("cup") },
      /web\/shared\.ts calls it, outside its reviewed consumers/,
    ],
    [{ "web/dishes/Workshop.tsx": workshop("cup") }, /outside its reviewed/],
    // It takes the method without calling it by its name.
    ...[
      "client.cup.bind(client)",
      'client["cup"]',
      "engineRef.current!.cup",
      "client?.cup?.({})",
    ].map((use) => [
      {
        "web/shared.ts": `export const f = (client: any, engineRef: any) => ${use};\n`,
      },
      /web\/shared\.ts calls it, outside/,
    ]),
    [
      {
        "web/shared.ts":
          "export function f(client: any) {\n  const { dish, cup } = client;\n}\n",
      },
      /web\/shared\.ts calls it, outside/,
    ],
    // The reviewed consumer moved or no longer calls it.
    [{ "web/cups/Workshop.tsx": workshop("dish") }, /no longer calls it/],
    // The consumer asks through a worker it did not make.
    [
      {
        "web/cups/Workshop.tsx":
          "export const prepare = (client: any) => client.cup({});\n",
      },
      /no engine of its own/,
    ],
    // It makes one, and prints on another handed to it.
    [
      {
        "web/cups/Workshop.tsx":
          "const scalars = new EngineClient();\nexport const prepare = (props: any) => props.engine.cup({});\n",
      },
      /no engine of its own/,
    ],
    [
      {
        "web/cups/Workshop.tsx":
          "const scalars = new EngineClient();\nexport function prepare(props: any) {\n  const client = props.engine;\n  return client.cup({});\n}\n",
      },
      /no engine of its own/,
    ],
    [
      {
        "web/cups/Workshop.tsx":
          "export function prepare(props: any) {\n  let client = new EngineClient();\n  if (props.engine) client = props.engine;\n  return client.cup({});\n}\n",
      },
      /no engine of its own/,
    ],
    [
      {
        "web/cups/Workshop.tsx":
          "export function prepare(client: any) {\n  return client.cup({});\n}\nconst client = new EngineClient();\n",
      },
      /no engine of its own/,
    ],
    // It keeps one that a notebook may have given it.
    [
      {
        "web/cups/Workshop.tsx":
          "export function prepare(kept: any, props: any) {\n  kept.current = props.engine;\n  kept.current ??= new EngineClient();\n  const c = kept.current;\n  return c.cup({});\n}\n",
      },
      /no engine of its own/,
    ],
    // Called by a name looked up at run time.
    [
      {
        "web/shared.ts":
          'const kinds = ["cup", "dish"];\nexport const run = (c: any, k: number) => c[kinds[k]]({});\n',
      },
      /web\/shared\.ts names it, outside/,
    ],
    // The worker calls it elsewhere: another action, or before dispatch.
    [
      {
        "web/engine.worker.ts": worker.replace(
          "tangentGardenDish(data.dish)",
          "tangentGardenDish(tangentGardenCup(data.dish))",
        ),
      },
      /outside its own action/,
    ],
    // The action was renamed on one side.
    [
      { "web/engine.worker.ts": worker.replace('=== "cup"', '=== "mug"') },
      /no block of its own/,
    ],
    [
      { "web/engine-client.ts": client.replace('action: "cup"', "action: x") },
      /client/,
    ],
    // A second method, or another module, sends the action.
    [
      {
        "web/engine-client.ts": client.replace(
          'action: "dish"',
          'action: x ? "dish" : "cup"',
        ),
      },
      /client/,
    ],
    [
      {
        "web/engine-client.ts": client.replace(
          /}\n$/,
          '  async mug(q: object) {\n    return this.request({ action: "cup", cup: q });\n  }\n}\n',
        ),
      },
      /client/,
    ],
    // Another module starts the worker.
    [
      {
        "web/shared.ts":
          'export const w = new Worker(new URL("./engine.worker.ts", import.meta.url));\n',
      },
      /web\/shared\.ts also loads the worker/,
    ],
    // Another file registers the same global.
    [
      {
        "cmd/wasm/dish.go": bridge("Dish", "solid.Dish()").replace(
          "tangentGardenDish",
          "tangentGardenCup",
        ),
      },
      /registered/,
    ],
  ];
  for (const [before, why] of cases)
    broadPlan(enginePlan("solid/cup.go", {}, { before }), why, String(why));
  // A setting that shares the method's name is no call.
  assert.deepEqual(
    specsOf(
      enginePlan(
        "solid/cup.go",
        {},
        {
          before: {
            "web/shared.ts":
              "export const shared = (study: any) => [study.cup, study.cup.size];\n",
          },
        },
      ),
    ),
    ["cups"],
  );
  // A module reviewed as naming something else by the same word.
  const cups = enginePolicy.engineBoundaries.tangentGardenCup;
  assert.deepEqual(
    specsOf(
      enginePlan(
        "solid/cup.go",
        {},
        {
          before: { "web/shared.ts": 'export const shared = "cup";\n' },
          over: {
            engineBoundaries: {
              tangentGardenCup: { ...cups, alsoNamed: ["web/shared.ts"] },
            },
          },
        },
      ),
    ),
    ["cups"],
  );
  // One client kept across jobs, and still the module's own.
  assert.deepEqual(
    specsOf(
      enginePlan(
        "solid/cup.go",
        {},
        {
          before: {
            "web/cups/Workshop.tsx":
              "export function prepare(kept: any) {\n  kept.current ??= new EngineClient();\n  const c = kept.current;\n  return c.cup({});\n}\nexport const stop = (kept: any, all: any[]) => {\n  kept.current = null;\n  return all.filter((c) => c.size);\n};\n",
          },
        },
      ),
    ),
    ["cups"],
  );
  // The change itself may break the chain: only the candidate shows it.
  broadPlan(
    enginePlan("solid/cup.go", { "web/shared.ts": workshop("cup") }),
    /outside its reviewed/,
  );
  // A reviewed consumer that every page loads isolates nothing.
  broadPlan(
    enginePlan(
      "solid/cup.go",
      {},
      {
        before: {
          "web/shared.ts": workshop("cup"),
          "web/cups/Workshop.tsx": workshop("dish"),
        },
        over: {
          engineBoundaries: {
            tangentGardenCup: {
              action: "cup",
              consumers: ["web/shared.ts"],
              opened: /Print/,
            },
          },
        },
      },
    ),
    /every page loads web\/shared\.ts/,
  );
  // A mapping removed from the policy leaves its Go broad.
  broadPlan(
    enginePlan(
      "solid/cup.go",
      {},
      { over: { engineBoundaries: { tangentGardenDish: {} } } },
    ),
    /no reviewed boundary/,
  );
  // A mapping wrong about its consumer is caught, not believed.
  broadPlan(
    enginePlan(
      "solid/cup.go",
      {},
      {
        over: {
          engineBoundaries: {
            tangentGardenCup: {
              action: "cup",
              consumers: ["web/dishes/Workshop.tsx"],
              opened: /Print/,
            },
          },
        },
      },
    ),
    /outside its reviewed/,
  );
});

test("a spec or script that names a bridge call itself is selected with it", () => {
  const plan = enginePlan(
    "solid/cup.go",
    {},
    {
      before: {
        "tests/c.spec.ts":
          'test("direct", () => (globalThis as any).tangentGardenCup("{}"));\n',
        "tests/helper.ts":
          'export const help = (worker: any) => worker.postMessage({ action: "cup" });\n',
      },
    },
  );
  // c names the function; a imports the helper that names the action.
  assert.deepEqual(specsOf(plan), ["a", "c", "cups"]);
});

test("a plan from Git reads both trees: renames, deletions and a partial clone", () => {
  const r = repo();
  const partial = mkdtempSync(join(tmpdir(), "verify-plan-partial-"));
  const plan = (cwd, options) =>
    makePlan({ cwd, policy: enginePolicy, ...options });
  const local = () => plan(r.dir, { tree: tree(r) });
  try {
    r.run("config", "uploadpack.allowFilter", "true");
    r.run("config", "uploadpack.allowAnySHA1InWant", "true");
    const app = mini(engineApp);
    const solidRecord = (...names) =>
      JSON.stringify({ exempt: { "tangentgarden/solid": names }, joined: {} });
    r.commit(
      {
        ...Object.fromEntries(app.paths.map((p) => [p, app.read(p)])),
        // What a record edit is checked with, and a package it can name.
        Makefile:
          "test-scripts:\n\tnode --test scripts/a.test.mjs scripts/go-race.test.mjs scripts/race-record.test.mjs\n",
        "scripts/go-race.test.mjs": "1;\n",
        "scripts/race-record.test.mjs": "1;\n",
        "scripts/raceguard/guard_test.go": "package main\n",
        "solid/solid_test.go": "package solid\n",
        [recordPath]: solidRecord("TestA"),
      },
      "seed",
    );
    r.run("update-ref", "refs/remotes/origin/main", "HEAD");
    // Renamed: the old file's declarations and the new one's are the same.
    r.run("mv", "solid/cup.go", "solid/mug.go");
    assert.deepEqual(specsOf(local()), ["cups"]);
    assert.deepEqual(
      local().engine.map((e) => e.path),
      ["solid/cup.go", "solid/mug.go"],
    );
    r.run("reset", "-q", "--hard");
    // Deleted, with its caller's use of it.
    r.run("rm", "-q", "solid/rim.go");
    r.write({
      "solid/dish.go": "package solid\n\nfunc Dish() int { return wall(3) }\n",
    });
    assert.deepEqual(specsOf(local()), ["dishes"]);
    r.run("reset", "-q", "--hard");
    // CI's changes job: a merge in a clone without the base's old blobs.
    r.run("switch", "-q", "-c", "work");
    r.commit(
      {
        "solid/cup.go": "package solid\n\nfunc Cup() int { return wall(9) }\n",
        [recordPath]: solidRecord("TestA", "TestB"),
      },
      "work",
    );
    r.run("switch", "-q", "main");
    r.commit({ "docs/other.md": "o\n" }, "main moves");
    r.run("merge", "-q", "--no-ff", "-m", "merge", "work");
    execFileSync("git", [
      "clone",
      "-q",
      "--filter=blob:none",
      `file://${r.dir}`,
      partial,
    ]);
    const ci = plan(partial, { mode: "ci" });
    assert.equal(ci.full, null);
    assert.deepEqual(specsOf(ci), ["cups"]);
    assert.equal(ci.engine[0].broad, undefined);
    // The race pass's record is read on both sides there too (#919).
    assert.deepEqual(ci.raceRecord.added, { "tangentgarden/solid": ["TestB"] });
  } finally {
    r.cleanup();
    rmSync(partial, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// The race pass's record (#919): which Go targets run natively only.

// A record of the tests' own, on both sides: an ordinary edit of the
// committed one must not change what these expect.
const recordPath = policy.raceRecord.path;
const fixtureRecord = JSON.stringify({
  exempt: {
    "tangentgarden/engine/expr": ["TestExpr"],
    "tangentgarden/engine4": ["TestFour", "TestFourMore"],
    "tangentgarden/physical": ["TestSolid", "TestSolidMore"],
    "tangentgarden/zoetrope": ["TestSight", "TestStrip"],
  },
  joined: { "tangentgarden/physical": { TestReport: "sha256:1" } },
});
// This repository with another record on either side, and other files.
const withFiles = (files) => {
  const source = repoSource();
  return {
    ...source,
    paths: [
      ...new Set([
        ...source.paths.filter((p) => files[p] !== null),
        ...Object.keys(files).filter((p) => files[p] !== null),
      ]),
    ].sort(),
    has: (p) => (Object.hasOwn(files, p) ? files[p] !== null : source.has(p)),
    read: (p) => (Object.hasOwn(files, p) ? files[p] : source.read(p)),
  };
};
const fixture = () => JSON.parse(fixtureRecord);
const edited = (edit) => {
  const r = fixture();
  edit(r);
  return JSON.stringify(r, null, 2);
};
const recordPlan = (
  after,
  { changes = [m(recordPath)], before, base = {}, candidate = {} } = {},
) =>
  planChanges({
    changes,
    source: withFiles({ [recordPath]: after, ...candidate }),
    base: () =>
      withFiles({
        ...base,
        [recordPath]: before === undefined ? edited(() => {}) : before,
      }),
    policy,
  });
const addFlat = (r) =>
  r.exempt["tangentgarden/physical"].push("TestSomethingHeavy");
const refusedFor = (plan, why) => {
  assert.equal(plan.class, "full");
  assert.match(
    plan.full.reasons
      .filter((r) => r.path === recordPath)
      .map((r) => r.reason)
      .join(" "),
    why,
  );
  assert.equal(plan.excluded.length, 0);
  assert.match(plan.raceRecord.refused, why);
};

test("an added exemption is planned as its package, the guard and the race runner's checks", () => {
  const plan = recordPlan(edited(addFlat));
  assert.equal(plan.full, null);
  assert.deepEqual(plan.classes, ["tests"]);
  assert.deepEqual(
    [...units(plan)].filter((u) => !u.startsWith("script:")).sort(),
    ["check:format", "go:physical", "go:scripts/raceguard"],
  );
  // The tests that read the committed record, and no others.
  assert.deepEqual(
    [...units(plan)].filter((u) => u.startsWith("script:")).sort(),
    ["script:scripts/go-race.test.mjs", "script:scripts/race-record.test.mjs"],
  );
  // No page, picture or printed file reads it.
  assert.deepEqual(obligations(plan), []);
  assert.deepEqual(plan.raceRecord, {
    path: recordPath,
    added: { "tangentgarden/physical": ["TestSomethingHeavy"] },
    removed: {},
    exempt: {
      "tangentgarden/physical":
        fixture().exempt["tangentgarden/physical"].length + 1,
    },
  });
  assert.match(
    explained(plan),
    /Race record: natively only from now: physical TestSomethingHeavy/,
  );
  assert.equal(
    policyInForce([m(recordPath)], plan).command,
    "make verify-change",
  );
});

test("a target returned to race, a rename and a move between packages run every package named", () => {
  const plan = recordPlan(
    edited((r) => {
      r.exempt["tangentgarden/engine4"].shift();
      delete r.exempt["tangentgarden/zoetrope"];
      r.exempt["tangentgarden/engine/expr"].push("TestMovedHere");
    }),
  );
  assert.equal(plan.full, null);
  assert.deepEqual([...units(plan)].filter((u) => u.startsWith("go:")).sort(), [
    "go:engine/expr",
    "go:engine4",
    "go:scripts/raceguard",
    "go:zoetrope",
  ]);
  assert.match(explained(plan), /back under race: .*zoetrope/);
});

test("a record laid out differently still runs the guard and the runner's checks", () => {
  const plan = recordPlan(`\n${JSON.stringify(fixture())}\n`);
  assert.equal(plan.full, null);
  assert.deepEqual(plan.raceRecord.added, {});
  assert.deepEqual(
    [...units(plan)].filter((u) => u.startsWith("go:")),
    ["go:scripts/raceguard"],
  );
  has(plan, "script:scripts/go-race.test.mjs");
});

test("the rest of a change keeps every check of its own beside the record's", () => {
  const paths = ["physical/climb.go", "web/recursive/paths.ts"];
  const plan = recordPlan(edited(addFlat), {
    changes: [...paths, recordPath].map(m),
  });
  assert.equal(plan.full, null);
  const alone = engineOf(...paths);
  has(plan, ...units(alone), ...units(recordPlan(edited(addFlat))));
  assert.deepEqual(obligations(plan), obligations(alone));
  // Neither side adds more than its own.
  assert.equal(
    units(plan).size,
    new Set([...units(alone), ...units(recordPlan(edited(addFlat)))]).size,
  );
  // Shared code still reaches every spec.
  allBrowsers(
    recordPlan(edited(addFlat), {
      changes: [m("web/engine.worker.ts"), m(recordPath)],
    }),
  );
});

test("a record change the planner cannot take for membership alone keeps the full suite", () => {
  const same = edited(() => {});
  const joins = (r) => {
    r.joined["tangentgarden/physical"].TestReport = "sha256:0";
  };
  refusedFor(recordPlan(edited(joins)), /join/);
  refusedFor(
    recordPlan(
      edited((r) => {
        addFlat(r);
        joins(r);
      }),
    ),
    /join/,
  );
  refusedFor(recordPlan(edited((r) => (r.version = 2))), /version/);
  // A duplicate key: JSON.parse would drop the first block unnoticed.
  refusedFor(
    recordPlan(
      same.replace(
        '"exempt": {',
        '"exempt": {\n    "tangentgarden/physical": ["TestA"],',
      ),
    ),
    /twice/,
  );
  refusedFor(recordPlan("{"), /candidate/);
  refusedFor(recordPlan(same, { before: "{" }), /base/);
  // Added, deleted or moved, and a base that cannot be read.
  for (const change of [
    { status: "A", path: recordPath },
    { status: "D", path: recordPath },
    { status: "T", path: recordPath },
    { status: "R", path: recordPath, from: "scripts/old.json" },
    { status: "R", from: recordPath, path: "scripts/new.json" },
  ])
    assert.equal(
      recordPlan(same, { changes: [change] }).class,
      "full",
      JSON.stringify(change),
    );
  const unread = planChanges({
    changes: [m(recordPath)],
    source: withFiles({}),
    policy,
  });
  refusedFor(unread, /base/);
});

test("an exemption in a package without tests on both sides keeps the full suite", () => {
  const named = (pkg) =>
    edited((r) => (r.exempt[`tangentgarden/${pkg}`] = ["TestNew"]));
  refusedFor(recordPlan(named("nowhere")), /nowhere/);
  const born = { "fresh/fresh_test.go": "package fresh\n" };
  refusedFor(recordPlan(named("fresh"), { candidate: born }), /fresh/);
  refusedFor(recordPlan(named("fresh"), { base: born }), /fresh/);
  // With tests on both sides, the same entry is membership.
  assert.equal(
    recordPlan(named("fresh"), { base: born, candidate: born }).full,
    null,
  );
  // Another module's package is none of this one's.
  refusedFor(
    recordPlan(edited((r) => (r.exempt["elsewhere/engine"] = ["TestNew"]))),
    /elsewhere/,
  );
});

test("a record never narrows beside a change to what checks it", () => {
  // Named here, so that one the policy loses is missed.
  for (const path of [
    "scripts/go-race.test.mjs",
    "scripts/race-record.test.mjs",
    "scripts/go-race-durations.json",
    "scripts/go-local-durations.json",
  ]) {
    assert.ok(repoSource().has(path), path);
    refusedFor(
      recordPlan(edited(addFlat), { changes: [m(path), m(recordPath)] }),
      new RegExp(path.replaceAll(".", "\\.")),
    );
  }
  for (const path of [
    "scripts/raceguard/guard.go",
    "scripts/raceguard/testdata/mod/safe/s_test.go",
    "scripts/go-race.mjs",
    "scripts/race-record.mjs",
    "scripts/verify-change.mjs",
    ".github/workflows/ci.yml",
    "go.mod",
  ]) {
    const plan = recordPlan(edited(addFlat), {
      changes: [m(path), m(recordPath)],
    });
    assert.equal(plan.class, "full", path);
    assert.equal(plan.excluded.length, 0, path);
  }
  // Without the guard's own tests to run, nothing would check the guard.
  refusedFor(
    recordPlan(edited(addFlat), {
      candidate: { "scripts/raceguard/guard_test.go": null },
    }),
    /go:scripts\/raceguard/,
  );
});

test("a saved plan goes stale when any module the planner is made of changes", () => {
  const { planner, policy: rules } = revisions();
  const files = new Set([...planner.files, ...rules.files]);
  const imported = [
    ...readFileSync(join(root, "scripts/verify-plan.mjs"), "utf8").matchAll(
      /from "\.\/([\w-]+\.mjs)"/g,
    ),
  ].map((x) => x[1]);
  assert.ok(imported.includes("race-record.mjs"));
  for (const f of imported) assert.ok(files.has(f), f);
});

// ---------------------------------------------------------------------------
// Workshop settings (#924): modules every page loads, whose code only an
// open workshop or a study that carries its settings runs.

const pure = (specifier, name) => specifier === "./help" && name === "tiered";
const plain = (specifier) => specifier === "./data";

test("a module that only builds data as it loads is told from one that runs", () => {
  const builds = [
    'import { tiered } from "./help";\nexport const help = { a: tiered("x", "y") };\n',
    'import type { A } from "./a";\nexport type B = A | { c: (d: string) => void };\n',
    "export const f = (a: number, b?: number) => go(a, b);\n",
    "export function d(a = go()) {\n  return a;\n}\n",
    "export const g = {\n  run: () => {\n    document.title = `${name()} x`;\n  },\n  n: -1,\n};\n",
    "function h(a: { b: string }): { c: string } | undefined {\n  return boom(a);\n}\n",
    "export function k<T extends Record<string, number>>(t: T): T[] {\n  return [t];\n}\n",
    "const s = new Set<string>(['a', 'b']);\nexport const top = Math.max(...[1, 2]);\n",
    'export const t = `${1 + 2} mm, ${(3)}`;\nexport const r = /[/"`]+/g;\n',
    "// boom()\nexport interface I {\n  a: string;\n}\nexport type { J };\n",
    'import { list, base } from "./data";\nexport const m = [...list, list[0].x, base];\n',
    "export const n = (a: { b: string }[], c?: Set<number>): [number, X] => go(a);\n",
    "export const o = { p: 1, q: true ? undefined : null } as const satisfies Record<string, unknown>;\n",
    // It throws, on every page alike: the invariants see that.
    "const q = [1];\nexport const r = q[9].name;\n",
    "export const l = (a) =>\n  a\n    ? go(a)\n    : [\n        a,\n      ].map((x) => x)\n        .length;\n",
    "export type P = Pick<\n  Q,\n  | 'a'\n  | 'b'\n> & {\n  c?: number;\n};\n",
    "export const u = { a: (x) => (x ? 1 : 2), b: (x) => x ? go(x) : 2, c: (x): B => x };\n",
    "export const w = 1 ? new Set<string>([]) : (x) => go(x);\n",
    "export const v = 1 > 2 ? (x) => x > go(x) : (x) => !/[)]/.test(x);\n",
  ];
  for (const text of builds)
    assert.equal(loadProblem(text, pure, plain), null, text);
  const runs = [
    ["boom();\n", /cannot tell what "boom\(\);" does/],
    ["export const a = boom();\n", /a does more than hold data: it calls boom/],
    ["export const a = [1].map((x) => x);\n", /it calls/],
    ["export const a = (() => boom())();\n", /it calls/],
    ["export const a = boom`x`;\n", /it calls boom/],
    ["export const a = `x ${boom()}`;\n", /it calls boom/],
    ["export const a = { get b() { return 1; } };\n", /it calls b/],
    ["export const a = new Widget;\n", /it makes a Widget/],
    ["export const a = (shared.b = 2);\n", /it assigns/],
    ["export const a = shared.b++;\n", /it assigns/],
    ["export const a = 1, b = boom;\n", /it assigns/],
    ["export const a = (1)\nboom()\n", /cannot tell|calls boom/],
    ["export let a = 1;\n", /cannot tell/],
    ["export class A {}\n", /cannot tell/],
    ["export enum A { b }\n", /cannot tell/],
    ['import "./style.css";\n', /cannot tell/],
    ['export * from "./b";\n', /cannot tell/],
    ['export { a } from "./b";\n', /cannot tell/],
    ["export default { a: 1 };\n", /cannot tell/],
    ["type A = B\nboom();\n", /cannot tell/],
    ["function f() {}\n(() => boom())();\n", /cannot tell/],
    ["function f(): A {}\n{ boom(); }\n", /cannot tell/],
    ["export const { a } = b;\n", /cannot tell/],
    ["if (a) boom();\n", /cannot tell/],
    ["export const a = 'x;\n", /a string it cannot read/],
    ["export const a = {} / 2;\n", /a slash after a brace/],
    ["export const a = import('./b');\n", /it uses import/],
    ["const Math = b;\nexport const a = Math.max(1);\n", /meaning of its own/],
    // No semicolon: the call after a function's own expression runs.
    ["export const f = (x) => x\nboom();\n", /the line after a function/],
    ["export const f = () => ({\n  a: 1,\n})\nboom();\n", /the line after/],
    // A shared object changed, and a name \\w does not spell.
    ["export const a = Object.freeze(shared);\n", /calls Object\.freeze/],
    ["export const a = bö();\n", /a name it cannot read/],
    // What the browser holds, which can differ or throw from page to page.
    [
      'export const a =\n  typeof window === "undefined" ? 1 : (window.localStorage.x ?? 2);\n',
      /it reads window/,
    ],
    ["export const a = { wide: innerWidth > 600 };\n", /it reads innerWidth/],
    ["export const a = { document };\n", /it reads document/],
    ["export const a = [...navigator.languages];\n", /it reads navigator/],
    ["export const a = import.meta.env.DEV;\n", /it uses import/],
    ["export const a = `${globalThis.x}`;\n", /it reads globalThis/],
    ["export const f = (x = 1): number => x, w = window;\n", /./],
    ["export const f = [(x) => x, window];\n", /it reads window/],
    // Read through another module's data, which its own load decides.
    [
      'import { kept } from "./storage";\nexport const a = kept.paper;\n',
      /it reads kept/,
    ],
    [
      'import { kept } from "./storage";\nexport const a = [...kept];\n',
      /it reads kept/,
    ],
    [
      'import { kept } from "./storage";\nexport const a = (kept as { p: string }).p;\n',
      /it reads kept/,
    ],
    [
      'import { kept } from "./storage";\nconst b = kept;\nexport const a = b.p;\n',
      /it reads kept/,
    ],
    [
      'import { kept } from "./storage";\nconst b = { kept };\nexport const a = b.kept.p;\n',
      /it reads kept/,
    ],
    [
      'import { kept } from "./storage";\nexport const a = [kept][0].p;\n',
      /it reads kept/,
    ],
    [
      'import { kept } from "./storage";\nexport const a = (kept ?? null)!.p;\n',
      /it reads kept/,
    ],
    [
      "import { kept } from \"./storage\";\nexport const a = 'p' in kept;\n",
      /it reads kept/,
    ],
    [
      'import { kept } from "./storage";\nexport const a = new Set(kept);\n',
      /it reads kept/,
    ],
    [
      'import { kept } from "./storage";\nexport const a = `${kept}`;\n',
      /it reads kept/,
    ],
    // Even handed to a function it may call.
    [
      'import { tiered } from "./help";\nimport { kept } from "./storage";\nexport const a = tiered(kept);\n',
      /it reads kept/,
    ],
    // Or that function itself, read and not called.
    [
      'import { tiered } from "./help";\nexport const a = tiered.kept;\n',
      /it reads tiered/,
    ],
    // A ternary's middle is no list of parameters.
    [
      "export const a = b0 ? (window.innerWidth) : (x) => x;\nconst b0 = 1;\n",
      /it reads window/,
    ],
    [
      "export const a = b0 ? (window.innerWidth) : x => x;\nconst b0 = 1;\n",
      /it reads window/,
    ],
    // A function that is one arm of a choice ends where the other begins.
    ["export const a = on ? () => 1 : boom();\nconst on = 1;\n", /calls boom/],
    [
      "export const a = on ? () => 1 : window.x;\nconst on = 1;\n",
      /it reads window/,
    ],
    [
      "export const a = `${on ? (x) => (y) => y : boom()}`;\nconst on = 1;\n",
      /calls boom/,
    ],
    [
      "export const a = on ? (x) => (x ? 1 : 2) : { b: boom() };\nconst on = 1;\n",
      /calls boom/,
    ],
    // Nor is what comes before the colon a list of parameters.
    [
      "export const a = on ? boom(1) : x => x;\nconst on = 1;\nfunction boom() {}\n",
      /./,
    ],
    ["export const a = on ? 1 + (window.x) : x => x;\nconst on = 1;\n", /./],
    [
      "export const a = on ? on ? 1 : (window.x) : x => x;\nconst on = 1;\n",
      /./,
    ],
    // A function's type ends sooner than a function would.
    ["export const a = new Set<(x: B) => void>([boom()]);\n", /a function's/],
    [
      "export const a = new Map<string, () => void>([boom()]);\n",
      /a function's type/,
    ],
    ["export const a = <() => void>boom();\n", /a function's type/],
    [
      "const b = 0;\nexport const a = (b as () => void) || (b as () => void || boom());\n",
      /a function's type/,
    ],
    // A slash after a value divides.
    ["const b = 4;\nexport const a = b! / boom() / 2;\n", /calls boom/],
    ["type A = B\n<any>boom();\n", /cannot tell/],
    ["function toString() {}\nexport const a = +{ toString };\n", /toString/],
    // Code a conversion or a loop would run.
    ["export const a = `${{ toString: () => go() }}`;\n", /toString/],
    ["export const a = +{ 'valueOf': () => go() };\n", /valueOf/],
    ["export const a = [...{ [Symbol.iterator]: go }];\n", /./],
    ["export const a = +{ [k]: () => go() };\n", /a key it works out/],
    ['export const a = +{ "\\u0076alueOf": () => go() };\n', /a key it/],
    // An allowed name imported from somewhere else.
    [
      'import { tiered } from "./b";\nexport const a = tiered("x");\n',
      /calls tiered/,
    ],
  ];
  for (const [text, why] of runs)
    assert.match(loadProblem(text, pure, plain) ?? "", why, text);
});

const settingsModules = [
  "web/lace/eye.ts",
  "web/lace/grade.ts",
  "web/lace/physical.ts",
  "web/relief/basins.ts",
  "web/relief/births.ts",
  "web/relief/climb.ts",
  "web/relief/colors.ts",
  "web/relief/density.ts",
  "web/relief/diptych.ts",
  "web/relief/field.ts",
  "web/relief/fractal.ts",
  "web/relief/history.ts",
  "web/relief/keyhole.ts",
  "web/relief/light.ts",
  "web/relief/model.ts",
  "web/relief/pursuit.ts",
  "web/relief/risers.ts",
  "web/relief/streamline.ts",
  "web/relief/visits.ts",
];

test("every workshop settings module still stands apart in this repository", () => {
  // One that stops costs only time (it reaches every spec), so nothing else
  // would report it: review its new use, then pin it or leave it broad.
  const reach = settingsReach(repoSource(), policy);
  for (const path of settingsModules)
    assert.equal(reach.refusal(path), null, path);
  assert.deepEqual([...reach.members].sort(), settingsModules);
  assert.deepEqual(reach.unused(), [], "reviewed places no module uses");
});

test("a settings module that stops standing apart is named by its own fault", () => {
  // web/lace/physical.ts reads keyhole.ts's link schema as it loads, so it
  // stops too: the reason is still the edit's, not that importer's.
  const source = repoSource();
  const path = "web/relief/keyhole.ts";
  const edited = {
    ...source,
    read: (p) =>
      p === path
        ? `${source.read(p)}export const theme = localStorage.theme;\n`
        : source.read(p),
  };
  assert.equal(
    settingsReach(edited, policy).refusal(path),
    "theme does more than hold data: it reads localStorage",
  );
});

test("a workshop's settings are planned by the specs that open a workshop or relief", () => {
  for (const path of settingsModules) {
    const plan = engineOf(path);
    assert.equal(plan.full, null);
    has(
      plan,
      "chromium:tests/climbing-relief.spec.ts",
      "chromium:tests/relief-keyhole.spec.ts",
      "chromium:tests/lace-physical.spec.ts",
      "chromium:tests/fractal-relief.spec.ts",
      "chromium:tests/gallery.spec.ts", // walks every example
      "chromium:tests/study-link.spec.ts", // old links and defaults
      "chromium:tests/csp.spec.ts",
      "webkit:tests/webkit.spec.ts", // opens a workshop
      "check:typecheck",
      "check:build",
      "check:wasm",
    );
    lacks(
      plan,
      "chromium:tests/tesseract-flight.spec.ts",
      "chromium:tests/planar-path.spec.ts",
      "chromium:tests/spatial-ride.spec.ts",
    );
    assert.ok(count(plan, "chromium") < 90, `${count(plan, "chromium")} specs`);
    for (const o of ["exploration", "thumbnails"])
      assert.ok(obligations(plan).includes(o), o);
    assert.match(
      explained(plan),
      new RegExp(`Settings: ${path.replace(/[.]/g, "\\.")} is used only`),
    );
  }
});

test("shared settings, links, presets and startup modules stay broad", () => {
  for (const path of [
    "web/print-settings.ts",
    "web/relief/formats.ts",
    "web/relief/examples.ts",
    "web/planar-link.ts",
    "web/study-link.ts",
    "web/main.tsx",
    "web/lace/model.ts",
    "web/paths/model.ts",
    "web/engine-client.ts",
    "web/examples/index.ts",
    "web/help.ts",
  ]) {
    // Beside a module that is planned narrowly, and so on its own.
    allBrowsers(engineOf("web/relief/climb.ts", path));
  }
  // A module no workshop uses has no line of its own.
  assert.deepEqual(engineOf("web/main.tsx").settings, []);
  // Without the base, or with one that cannot be read, nothing is proved.
  allBrowsers(planOf([m("web/relief/climb.ts")]));
});

// A small app: a workshop's settings that the shell's link and button use,
// a module only they import, and a spec for each kind of visit.
const settingsApp = {
  "web/help.ts": "export const tiered = (a: string) => a;\n",
  "web/main.tsx":
    'import { shared } from "./shared";\nimport { read } from "./link";\nimport { opening } from "./cups/settings";\nconst Far = () => import("./far/Preview");\nconst Cups = () => import("./cups/Workshop");\nconst open = () => begin(opening());\nshow(read(location.hash));\n',
  "web/link.ts":
    'import { cupLink, type Cup } from "./cups/settings";\nexport const read = (raw) =>\n  raw.cup === undefined\n    ? undefined\n    : cupLink(raw.cup);\n',
  "web/cups/settings.ts":
    'import { tiered } from "../help";\nimport { rim } from "./rim";\nexport type Cup = { a: number };\nexport const help = tiered("x");\nexport const opening = () => ({ a: rim });\nexport function cupLink(v: unknown): Cup {\n  return v as Cup;\n}\n',
  "web/cups/rim.ts": "export const rim = 2;\n",
  "web/cups/Workshop.tsx":
    'import { help } from "./settings";\nexport const W = help;\n',
  "tests/cups.spec.ts": 'test("cups", () => open("Print", "/cups"));\n',
  "tests/link.spec.ts":
    'import { read } from "../web/link";\ntest("a link", () => read({}));\n',
  "tests/direct.spec.ts": 'import { rim } from "../web/cups/rim";\n',
};
const settingsPolicy = {
  ...miniPolicy,
  areaMarkers: { far: /\/far/, cups: /\/cups/ },
  engineBoundaries: {
    tangentGardenCup: { action: "cup", consumers: ["web/cups/Workshop.tsx"] },
  },
  workshopSettings: {
    opened: /Print/,
    builds: { "web/help.ts": ["tiered"] },
    uses: {
      "web/main.tsx": {
        names: ["open"],
        at: ["const open = () => begin(opening());", "onClick={open}"],
      },
      "web/link.ts": {
        at: ["raw.cup === undefined ? undefined : cupLink(raw.cup)"],
      },
    },
  },
};
const settingsPlan = (path, after = {}, before = {}) => {
  const files = { ...settingsApp, ...before };
  const next = { ...files, ...after };
  for (const k of Object.keys(next)) if (next[k] === null) delete next[k];
  const status = after[path] === null ? "D" : path in files ? "M" : "A";
  return planChanges({
    changes: [{ status, path }],
    source: mini(next),
    base: () => mini(files),
    policy: settingsPolicy,
  });
};
const settingsSpecs = ["a", "b", "c", "cups", "direct", "link"];
const broadSettings = (plan, why, message) => {
  assert.deepEqual(specsOf(plan), settingsSpecs, message);
  assert.match(plan.settings[0].broad, why, message);
};
const swap = (path, from, to) => {
  assert.ok(settingsApp[path].includes(from), from);
  return { [path]: settingsApp[path].replace(from, to) };
};

test("an edit of a workshop's settings selects what opens it and what calls it", () => {
  assert.deepEqual(specsOf(settingsPlan("web/cups/settings.ts")), ["cups"]);
  // One only the settings import joins them, and a spec importing it runs.
  assert.deepEqual(specsOf(settingsPlan("web/cups/rim.ts")), [
    "cups",
    "direct",
  ]);
  // A new one, added with the import of it.
  assert.deepEqual(
    specsOf(
      settingsPlan("web/cups/foot.ts", {
        "web/cups/foot.ts": "export const foot = 1;\n",
        ...swap(
          "web/cups/settings.ts",
          'import { rim } from "./rim";',
          'import { rim } from "./rim";\nimport { foot } from "./foot";',
        ),
      }),
    ),
    ["cups"],
  );
});

test("an unreviewed, renamed or indirect use of the settings reaches every spec", () => {
  const settings = "web/cups/settings.ts";
  const cases = [
    // A second use beside the reviewed one, or the reviewed one unguarded.
    [
      swap("web/main.tsx", "const open", "opening();\nconst open"),
      /web\/main\.tsx uses opening outside its reviewed places/,
    ],
    [
      swap("web/link.ts", "raw.cup === undefined\n    ? undefined\n    : ", ""),
      /web\/link\.ts uses cupLink outside/,
    ],
    // What runs them, called at another time.
    [
      swap("web/main.tsx", "show(read", "open();\nshow(read"),
      /web\/main\.tsx uses open outside its reviewed places/,
    ],
    // Under another name, as a namespace, re-exported, or loaded later.
    [
      swap("web/main.tsx", "{ opening }", "{ opening, help as h }"),
      null, // imported and never used: nothing runs
    ],
    [
      {
        "web/main.tsx":
          settingsApp["web/main.tsx"].replace(
            "{ opening }",
            "{ opening, help as h }",
          ) + "show(h);\n",
      },
      /uses h outside/,
    ],
    [
      {
        "web/main.tsx":
          settingsApp["web/main.tsx"].replace(
            "{ opening }",
            "{\n  opening, // the default\n  help,\n}",
          ) + "show(help);\n",
      },
      /by no plain import/,
    ],
    [
      swap("web/main.tsx", "{ opening }", "* as cups"),
      /web\/main\.tsx loads .* by no plain import/,
    ],
    [
      swap(
        "web/main.tsx",
        "const Far",
        'export { help } from "./cups/settings";\nconst Far',
      ),
      /passes .* on/,
    ],
    [
      swap(
        "web/main.tsx",
        "const Far",
        'const later = () => import("./cups/settings");\nconst Far',
      ),
      /loads .* later/,
    ],
    // A module nobody reviewed: of the shell, or of another area.
    [
      {
        "web/shared.ts":
          'import { help } from "./cups/settings";\nuse(help);\n',
      },
      /web\/shared\.ts uses it, at no reviewed place/,
    ],
    [
      {
        "web/far/Preview.tsx":
          'import { help } from "../cups/settings";\nexport const P = help;\n',
      },
      /web\/far\/Preview\.tsx uses it/,
    ],
    // It runs as it loads, or brings another module into the page.
    [
      { [settings]: settingsApp[settings] + "document.title = 'x';\n" },
      /cannot tell what "document\.title/,
    ],
    [
      { [settings]: settingsApp[settings] + "export let kept = 0;\n" },
      /cannot tell/,
    ],
    [
      {
        [settings]:
          'import { far } from "../far/data";\n' + settingsApp[settings],
        "web/far/data.ts": "export const far = start();\n",
      },
      /adds, removes or reorders web\/far\/data\.ts/,
    ],
    [
      {
        [settings]: 'import css from "./cups.css";\n' + settingsApp[settings],
        "web/cups/cups.css": "a { color: red }\n",
      },
      /cups\.css/,
    ],
    // The browser's own state, or another module's reading of it.
    [
      {
        [settings]:
          settingsApp[settings] +
          'export const paper =\n  typeof window === "undefined" ? "a4" : (window.localStorage.p ?? "a4");\n',
      },
      /paper does more than hold data: it reads window/,
    ],
    [
      {
        [settings]:
          'import { shared } from "../shared";\n' +
          settingsApp[settings] +
          "export const paper = shared.p;\n",
        "web/shared.ts": "export const shared = localStorage;\n",
      },
      /it reads shared/,
    ],
    // A package's code, which no module of the app shows.
    [
      { [settings]: 'import { x } from "three";\n' + settingsApp[settings] },
      /it loads the package three/,
    ],
    // A lazy import nobody can read.
    [
      swap(
        "web/main.tsx",
        "const Far",
        "const any = (p) => import(p);\nconst Far",
      ),
      /web\/main\.tsx imports what it names as it runs/,
    ],
  ];
  for (const [edit, why] of cases) {
    // In the change itself, already there, and there until the change.
    const label = JSON.stringify(edit);
    if (!why) {
      assert.deepEqual(specsOf(settingsPlan(settings, edit)), ["cups"], label);
      continue;
    }
    broadSettings(settingsPlan(settings, edit), why, `after ${label}`);
    if (!/adds, removes/.test(why.source))
      broadSettings(settingsPlan(settings, {}, edit), why, `both ${label}`);
    const undo = Object.fromEntries(
      Object.keys(edit).map((k) => [k, settingsApp[k]]),
    );
    if (Object.values(undo).every(Boolean))
      broadSettings(settingsPlan(settings, undo, edit), why, `before ${label}`);
  }
});

test("a removed or moved settings module is judged on the side that has it", () => {
  const moved = {
    "web/cups/rim.ts": null,
    ...swap(
      "web/cups/settings.ts",
      'import { rim } from "./rim";\n',
      "const rim = 2;\n",
    ),
    "tests/direct.spec.ts": null,
  };
  const plan = settingsPlan("web/cups/rim.ts", moved);
  assert.ok(!specsOf(plan).includes("a"), specsOf(plan).join());
  // Nothing says what a module the shell also used did before it left.
  const shared = {
    "web/shared.ts": 'import { rim } from "./cups/rim";\nuse(rim);\n',
  };
  const left = settingsPlan(
    "web/cups/rim.ts",
    { ...moved, "web/shared.ts": "export const s = 1;\n" },
    shared,
  );
  assert.match(left.settings[0].broad, /web\/shared\.ts uses it/);
});

// ---------------------------------------------------------------------------
// The worker's print actions (#924).

const workerPath = "web/engine.worker.ts";
const cupBlock =
  "      self.postMessage(tangentGardenCup(data.cup));\n      return;\n";
const workerEdit = (from, to) => {
  assert.ok(engineApp[workerPath].includes(from), from);
  return { [workerPath]: engineApp[workerPath].replace(from, to) };
};

test("an edit inside one print action's own block is planned as the Go it calls", () => {
  const plan = enginePlan(
    workerPath,
    workerEdit(cupBlock, `      const raw = 1;\n${cupBlock}`),
  );
  assert.deepEqual(specsOf(plan), ["cups"]);
  assert.deepEqual(plan.engine[0].functions, ["tangentGardenCup"]);
  has(plan, "check:build");
  // Its declared type with it, and both actions together.
  const typed = workerEdit(
    "tangentGardenCup: (json: string) => string;",
    "tangentGardenCup: (json: string) => { json: string; rim: number };",
  );
  assert.deepEqual(specsOf(enginePlan(workerPath, typed)), ["cups"]);
  assert.deepEqual(
    specsOf(
      enginePlan(workerPath, {
        [workerPath]: engineApp[workerPath]
          .replace("(data.cup)", "(data.cup, 1)")
          .replace("(data.dish)", "(data.dish, 1)"),
      }),
    ),
    ["cups", "dishes"],
  );
});

test("any other edit of the worker reaches every spec", () => {
  const outside = /outside the print actions' own blocks/;
  for (const [edit, why, before] of [
    [workerEdit("  try {\n", "  data.id++;\n  try {\n"), outside],
    [workerEdit("} catch {}", "} catch { stop(); }"), outside],
    // An edit of a block beside one of the shared dispatch.
    [
      {
        [workerPath]: engineApp[workerPath]
          .replace("(data.cup)", "(data.cup, 1)")
          .replace("  try {\n", "  data.id++;\n  try {\n"),
      },
      outside,
    ],
    // Space that means something, outside the block and beside its edit.
    [
      {
        [workerPath]: engineApp[workerPath]
          .replace("(data.cup)", "(data.cup, 1)")
          .replace("  } catch {}", '  } catch { say("a  b"); }'),
      },
      outside,
      {
        [workerPath]: workerEdit("  } catch {}", '  } catch { say("a b"); }')[
          workerPath
        ],
      },
    ],
    [
      {
        [workerPath]: engineApp[workerPath]
          .replace("(data.cup)", "(data.cup, 1)")
          .replace("  } catch {}", "  } catch { return\n go(); }"),
      },
      outside,
      {
        [workerPath]: workerEdit("  } catch {}", "  } catch { return go(); }")[
          workerPath
        ],
      },
    ],
    // Out of the block by its own brace, or into every action by its name.
    [
      workerEdit(cupBlock, `${cupBlock}      } start(); {\n`),
      /declares more than its own block/,
    ],
    [
      workerEdit(cupBlock, `      var data = 1;\n${cupBlock}`),
      /declares more than its own block/,
    ],
    [
      workerEdit(cupBlock, `      function check() {}\n${cupBlock}`),
      /declares more than its own block/,
    ],
    // The other action's result, taken by this one: its boundary ends.
    [
      workerEdit("tangentGardenCup(data.cup)", "tangentGardenDish(data.cup)"),
      /./,
    ],
    // A comment alone says nothing of where to look.
    [workerEdit(cupBlock, `      // Next.\n${cupBlock}`), /no print action/],
    [workerEdit("    if (data", "    // Next.\n    if (data"), outside],
  ])
    broadPlan(
      enginePlan(workerPath, edit, { before }),
      why,
      JSON.stringify(edit),
    );
  // An action no boundary covers, and a worker added or gone.
  broadPlan(
    enginePlan(workerPath, workerEdit("(data.cup)", "(data.cup, 1)"), {
      over: {
        engineBoundaries: {
          tangentGardenDish: enginePolicy.engineBoundaries.tangentGardenDish,
        },
      },
    }),
    outside,
  );
  broadPlan(enginePlan(workerPath, { [workerPath]: null }), /removed/);
  // A drawing called the action until this change.
  const drawing = `${engineApp["web/main.tsx"]}new EngineClient().cup({});\n`;
  broadPlan(
    enginePlan(
      workerPath,
      {
        ...workerEdit("(data.cup)", "(data.cup, 1)"),
        "web/main.tsx": engineApp["web/main.tsx"],
      },
      { before: { "web/main.tsx": drawing } },
    ),
    outside,
  );
});

test("this repository's print actions narrow, and its shared dispatch does not", () => {
  const worker = readFileSync(join(root, workerPath), "utf8");
  const edited = (from, to) => {
    assert.equal(worker.split(from).length, 2, from);
    const source = repoSource();
    return planChanges({
      changes: [m(workerPath)],
      source: {
        ...source,
        read: (p) =>
          p === workerPath ? worker.replace(from, to) : source.read(p),
      },
      base: repoSource,
      policy,
    });
  };
  const plan = edited(
    "if (raw.between) result.climb.between = raw.between;",
    "if (raw.between) result.climb.smooth = raw.between;",
  );
  assert.deepEqual(plan.engine[0].functions, ["tangentGardenPlanarSolid"]);
  has(
    plan,
    "chromium:tests/climbing-relief.spec.ts",
    "chromium:tests/gallery.spec.ts",
    "check:wasm", // the development worker's and the hashes' checks
  );
  lacks(plan, "chromium:tests/loom.spec.ts");
  assert.ok(count(plan, "chromium") < 70, `${count(plan, "chromium")} specs`);
  assert.ok(obligations(plan).includes("transport"));
  // An action of a notebook's own.
  allBrowsers(
    edited(
      'if (data.action === "loom") {',
      'if (data.action === "loom" && data.loom) {',
    ),
  );
});

// ---------------------------------------------------------------------------
// Startup imports (#939): an import() that runs as its module loads brings
// what it names with that module, whatever a person opens.

const importKinds = (text) =>
  scriptImports(text)
    .filter((i) => i.specifier === "./far")
    .map((i) => i.kind);

test("an import() waits only inside a function that something else calls", () => {
  for (const later of [
    'const Far = lazy(() => import("./far"));',
    'const Far = lazy(() =>\n  import("./far").then((m) => ({ default: m.Far })),\n);',
    'const Far = React.lazy(() => import("./far"));',
    'export default lazy(() => import("./far"));',
    'const load = () => import("./far");',
    'export const load = async (a = 1, { b } = {}) => {\n  await import("./far");\n};',
    'const load: () => Promise<unknown> = () => import("./far");',
    'const load = async function () {\n  await import("./far");\n};',
    'const parts = {\n  near: () => 1,\n  far: () => import("./far").then((m) => m.Far),\n};',
    'function load() {\n  return import("./far");\n}',
    'export async function load({\n  a,\n}: Props): Promise<void> {\n  await import("./far");\n}',
    'export function pick<\n  P extends Far,\n>({\n  a,\n}: { a: P } & Omit<\n  Props,\n  "b"\n>) {\n  void import("./far");\n}',
    'const load = () => {\n  run(() => import("./far"));\n};',
    'function load({\n  a,\n}) {\n// At the margin.\n  void import("./far");\n}',
    // A component's text, whose apostrophes and slashes are no code's.
    'export function Panel() {\n  const go = async () => {\n    await import("./far");\n  };\n  return <p>It doesn\'t load {"}"} / wait</p>;\n}',
    'export function Panel() {\n  const a = <p>It doesn\'t load yet</p>;\n  const go = () => import("./far");\n  return a;\n}',
    'type Far = typeof import("./far");\nfunction load() {\n  return import("./far");\n}',
    '// Once: void import("./far");',
    '/* Once: void import("./far"); */',
    '/**\n * Once: void import("./far");\n */',
    'const all = {\n  far: [() => import("./far")],\n} as const satisfies Loaders;',
    'const all = [\n  () => import("./far"),\n  () => {\n    return `],\n    ${1}`;\n  },\n];',
  ])
    assert.ok(
      importKinds(later).every((k) => k === "dynamic") &&
        importKinds(later).length,
      `${JSON.stringify(importKinds(later))}: ${later}`,
    );
  for (const now of [
    'void import("./far");',
    'import("./far");',
    'await import("./far");',
    'const far = import("./far");\nconst Far = lazy(() => far);',
    'const { a } = await import("./far");',
    'const Far = lazy(() => 1);\nvoid import("./far");',
    'function load() {\n  return 1;\n}\nvoid import("./far");',
    'if (location.hash) {\n  void import("./far");\n}',
    '(async () => {\n  await import("./far");\n})();',
    'const far = (() => import("./far"))();',
    'const far = (function () {\n  return import("./far");\n})();',
    'const all = ["a"].map(() => import("./far"));',
    'const all = Promise.all([import("./far")]);',
    'const parts = { near: () => 1, far: import("./far") };',
    'const pick = on ? () => 1 : import("./far");',
    'const near = () => {}, far = import("./far");',
    // Held in a list or an object that is used on the spot.
    'const all = [() => import("./far")].map((load) => load());',
    'const all = [\n  () => import("./far"),\n  () => 1,\n].map((load) => load());',
    'const all = [() => 1, () => import("./far")]\n  .map((load) => load())\n  .filter(Boolean);',
    'const all = { far: [() => import("./far")].map((load) => load()) };',
    'const far = { load: () => import("./far") }.load();',
    'const all = { far: [() => import("./far")] }.far.map((load) => load());',
    // Held with a component's text, which it cannot read.
    'const all = [\n  () => import("./far"),\n  () => <p>It doesn\'t load</p>,\n];\nconst near = 1;',
    'const all = [\n  () => import("./far"),\n  () => <p>It doesn\'t load</p>,\n];',
    // After a comment that has ended.
    '/* Preload. */ void import("./far");',
    'const n =\n  /* Preload. */ await import("./far");',
    // Called at some time the reader cannot tell.
    'window.load = () => import("./far");',
    'const parts = make({ far: () => import("./far") });',
    'start(lazy(() => import("./far")));',
    // A component no declared function holds, whose text it cannot read.
    'const Panel = () => {\n  const a = <p>It doesn\'t load</p>;\n  const go = () => import("./far");\n  return a;\n};',
    'requestIdleCallback(() => import("./far"));',
    'class Loader {\n  static far = import("./far");\n}',
    // Laid out as no formatter would: the function is already closed.
    'function load() { return 1; }\n  void import("./far");',
    'const load = () => 1;\n  void import("./far");',
    'const load = () => 1\n  void import("./far");',
    'function load() {\n  return 1;\n}\n  void import("./far");',
  ])
    assert.deepEqual(importKinds(now), ["static"], now);
});

// This repository with some files edited, planned as a change to one of them.
const repoWith = (edits) => {
  const source = repoSource();
  const texts = new Map(
    Object.entries(edits).map(([path, [from, to]]) => {
      assert.equal(source.read(path).split(from).length, 2, from);
      return [path, source.read(path).replace(from, to)];
    }),
  );
  return { ...source, read: (p) => texts.get(p) ?? source.read(p) };
};
const laceStyles = m("web/lace/lace.css");

test("a notebook another one loads at startup is planned with it", () => {
  // The lace's stylesheet reaches the garden once the garden loads the lace
  // (#925): only garden.spec.ts sees its note of where it stopped.
  const garden = "chromium:tests/garden.spec.ts";
  lacks(planOf([laceStyles]), garden);
  const first =
    'import { WorkspaceHeader, useWorkspaceViewport } from "../Workspace";';
  const source = repoWith({
    "web/garden/Preview.tsx": [
      first,
      `${first}\nvoid import("../lace/Preview");`,
    ],
  });
  const plan = planChanges({ changes: [laceStyles], source, policy });
  assert.equal(plan.full, null);
  has(plan, garden, "chromium:tests/lace.spec.ts");
  // A spec that opens neither stays out.
  lacks(plan, "chromium:tests/planar-field-errors.spec.ts");
  assert.ok(plan.capabilities.some((c) => c.name === "area garden"));
});

test("a notebook the page loads at startup reaches every spec", () => {
  const lazily =
    'const LacePreview = lazy(() =>\n  import("./lace/Preview").then(';
  const source = repoWith({
    "web/main.tsx": [
      lazily,
      'const lacePreview = import("./lace/Preview");\nconst LacePreview = lazy(() =>\n  lacePreview.then(',
    ],
  });
  const plan = planChanges({ changes: [laceStyles], source, policy });
  assert.equal(count(plan, "chromium"), plan.inventory.chromium);
  assert.match(
    reasonsOf(plan, "chromium:tests/newton.spec.ts")[0],
    /every spec: web\/lace\/lace\.css is part of the shell every page loads/,
  );
});

test("no module of the app loads another at startup through import()", () => {
  // Not a rule, only what is true today: such an import widens every later
  // plan of what it loads. If one is meant, name it here.
  const started = repoSource()
    .paths.filter((p) => /^web\/.+\.tsx?$/.test(p))
    .flatMap((p) => {
      const text = repoSource().read(p);
      return [...text.matchAll(/\bimport\(\s*"[^"]+"\s*\)(?!\.[A-Z])/g)]
        .filter((i) => runsAtLoad(text, i.index))
        .map((i) => `${p}: ${i[0]}`);
    });
  assert.deepEqual(started, []);
});
