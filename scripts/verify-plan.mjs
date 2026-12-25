// Plans the checks a change needs (#879): which spec files, Go packages,
// script tests and parts of `make check` could see what changed, and the
// evidence only a local run can supply. A plan compares two Git trees, so
// local work, a commit and CI's merge go through one path: locally the
// working tree (committed, staged, unstaged and untracked work) against
// its merge base with origin/main; in CI a pull request's merge commit
// against main. It reads sources as text and runs none of them.
//
//   make verify-plan                       the working tree
//   make verify-plan ARGS="--head <rev>"   a commit instead
//   make verify-plan ARGS="--add <unit> --reason <why> --role reviewer"
//   make verify-plan ARGS="--check <plan.json>"
//
// Locally, `make verify-change` (scripts/verify-change.mjs, #880) runs
// what the plan selects, or the full route when it expands to the full
// suite. Remote CI stays exhaustive: every pull request run compares the
// plan with its results (scripts/verify-observe.mjs), and a plan never
// decides what CI runs. docs/contributing.md, Verification plan,
// describes the manifest and explanation.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import {
  blankScript,
  buildGraph,
  closure,
  consumers,
  goClosure,
  goDependents,
  goProgram,
  goReaches,
  loadOrder,
  loadProblem,
  resolveSpecifier,
  scriptImports,
  treeSource,
} from "./verify-graph.mjs";
import * as defaultPolicy from "./verify-plan-policy.mjs";
import { workingTree } from "./pre-pr.mjs";
import {
  changedPackages,
  describeChange,
  raceRecordChange,
} from "./race-record.mjs";

export const planSchema = "tangent-garden/verification-plan";
export const planVersion = 1;
// Version 2 names the route `make verify-change` takes as the gate in force
// (#880); version 1 described the plan as a prediction beside make pre-pr.
// Version 3 follows Go's declarations to the engine's bridge functions
// (#918); version 2 took every page to reach the whole engine.
// Version 4 reads what a change to the race pass's record says (#919);
// version 3 took any for a change to the machinery.
// Version 5 tells a workshop's settings, which every page loads, from the
// code every page runs, and one print action of the worker from the rest
// (#924); version 4 took a change to either to reach every page.
// Version 6 plans what an import() loads as its module does with whatever
// loads that module (#939); version 5 took every import() to wait.
// Version 7 expands for a helper or fixture whose readers select nothing
// (#943); version 6 took any script naming its directory for a reader.
export const plannerVersion = 7;

const here = dirname(fileURLToPath(import.meta.url));
const hashFiles = (names) => {
  const h = createHash("sha256");
  for (const name of names) h.update(readFileSync(join(here, name)));
  return h.digest("hex").slice(0, 16);
};
// What decided a plan: the planner's code and the reviewed rules, each by
// version and the content of every file it is made of.
const plannerFiles = [
  "verify-plan.mjs",
  "verify-graph.mjs",
  "race-record.mjs",
  "pre-pr.mjs",
];
const policyFiles = ["verify-plan-policy.mjs", "webkit-relevance.mjs"];
export const revisions = () => ({
  planner: {
    version: plannerVersion,
    revision: hashFiles(plannerFiles),
    files: plannerFiles,
  },
  policy: {
    version: defaultPolicy.policyVersion,
    revision: hashFiles(policyFiles),
    files: policyFiles,
  },
});

const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const sorted = (items) => [...items].sort(order);

// ---------------------------------------------------------------------------
// Inventory: everything that could run, found from the tree itself, never
// from recorded durations.

const specPattern = /^tests\/[^/]+\.spec\.ts$/;

// The script tests a Makefile recipe runs, in the order it names them.
export function recipeTests(makefile, recipe) {
  if (!makefile) return null;
  const m = new RegExp(`^${recipe}:[^\\n]*\\n((?:\\t[^\\n]*\\n?)+)`, "m").exec(
    makefile,
  );
  if (!m) return null;
  return [...m[1].matchAll(/scripts\/[\w.-]+\.test\.mjs/g)].map((x) => x[0]);
}

export function inventory(source, graph, policy = defaultPolicy) {
  const specs = source.paths.filter((p) => specPattern.test(p));
  const scriptTests = recipeTests(
    source.read("Makefile"),
    policy.scriptTestRecipe,
  );
  const allScriptTests = source.paths.filter((p) =>
    /^scripts\/[^/]+\.test\.mjs$/.test(p),
  );
  return {
    chromium: specs.filter((p) => !policy.chromiumIgnore.test(p)),
    webkit: specs.filter((p) => policy.webkitSpecs.test(p)),
    go: sorted(
      [...graph.go].filter(([, p]) => p.testFiles.length).map(([dir]) => dir),
    ),
    scripts: scriptTests ?? [],
    checks: ["format", "vet", "typecheck", "build", "wasm"],
    // Script tests no recipe runs: nothing would ever select them.
    unrun: allScriptTests.filter(
      (p) => !(scriptTests ?? []).includes(p) && !policy.wasmChecks.includes(p),
    ),
    makefileReadable: scriptTests !== null,
  };
}

// The units a spec file is in: one per browser project that runs it.
export const specUnits = (spec, policy = defaultPolicy) => [
  ...(policy.chromiumIgnore.test(spec) ? [] : [`chromium:${spec}`]),
  ...(policy.webkitSpecs.test(spec) ? [`webkit:${spec}`] : []),
];

export const unitsOf = (inv) => [
  ...inv.chromium.map((p) => `chromium:${p}`),
  ...inv.webkit.map((p) => `webkit:${p}`),
  ...inv.go.map((p) => `go:${p}`),
  ...inv.scripts.map((p) => `script:${p}`),
  ...inv.checks.map((c) => `check:${c}`),
];

// ---------------------------------------------------------------------------
// The app's structure: the shell every page loads, and the areas loaded
// lazily, each with the modules only it loads.

export function appStructure(source, graph, policy = defaultPolicy) {
  const shell = closure(graph, [policy.appEntry]);
  const roots = new Set();
  for (const [path, m] of graph.modules)
    if (path.startsWith("web/")) for (const to of m.dynamic) roots.add(to);
  const areas = new Map();
  const unmapped = [];
  for (const root of sorted(roots)) {
    if (shell.has(root)) continue;
    const sub = /^web\/([^/]+)\//.exec(root)?.[1];
    const name = sub ?? policy.topLevelAreas[root];
    if (!name || !policy.areaMarkers[name]) {
      unmapped.push(root);
      continue;
    }
    const members = [...closure(graph, [root])].filter((p) => !shell.has(p));
    const area = areas.get(name) ?? { roots: [], members: new Set() };
    area.roots.push(root);
    for (const m of members) area.members.add(m);
    areas.set(name, area);
  }
  const areaOf = new Map();
  for (const [name, area] of areas)
    for (const m of area.members) {
      if (!areaOf.has(m)) areaOf.set(m, new Set());
      areaOf.get(m).add(name);
    }
  // Modules an unmapped root loads: a change there expands to full.
  const unmappedMembers = new Map();
  for (const root of unmapped)
    for (const m of closure(graph, [root]))
      if (!shell.has(m)) unmappedMembers.set(m, root);
  return { shell, areas, areaOf, unmapped, unmappedMembers };
}

// Which areas a spec exercises, and whether it walks every one. A spec
// that imports an area's module to test it directly is already selected
// as that module's consumer; importing it is no sign the spec opens the
// area's interface.
export function specProfile(spec, source, graph, app, policy = defaultPolicy) {
  // The spec's own text: a shared helper names many areas, of which a
  // spec calls few, and the helper it calls is named in the spec.
  const reach = closure(graph, [spec], ["static", "dynamic", "type"]);
  const omnibus = new Set(policy.omnibusHelpers ?? []);
  const texts = [...reach]
    .filter(
      (p) => p === spec || (/^tests\/[^/]+\.tsx?$/.test(p) && !omnibus.has(p)),
    )
    .map((p) => source.read(p) ?? "")
    .join("\n");
  const areas = new Set();
  const why = new Map();
  // Whether the same words show it opening something.
  const says = (pattern) => pattern.test(texts);
  for (const [name, pattern] of Object.entries(policy.areaMarkers))
    if (app.areas.has(name) && pattern.test(texts)) {
      areas.add(name);
      why.set(name, "named in the spec or a helper it imports");
    }
  for (const [catalog, name] of Object.entries(policy.areaCatalogs ?? {}))
    if (reach.has(catalog) && app.areas.has(name) && !areas.has(name)) {
      areas.add(name);
      why.set(name, `imports ${catalog}`);
    }
  const catalog = policy.catalogs.find((c) => reach.has(c));
  const broad = policy.broadSpecs.includes(spec)
    ? "walks every example or notebook"
    : catalog
      ? `imports the catalog ${catalog}`
      : null;
  return { areas, why, broad, says };
}

// ---------------------------------------------------------------------------
// The engine's boundaries (#918): which bridge functions can run each Go
// file, and whether a reviewed one's callers are still only those reviewed.

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// A block of formatted source: from this line to the first that closes it
// at the same indentation, alone on its line.
function blockOf(text, opening) {
  const at = text.indexOf(opening);
  if (at === -1 || text.indexOf(opening, at + 1) !== -1) return null;
  const indent = /^[ \t]*/.exec(opening.slice(1))[0];
  const end = text.indexOf(`\n${indent}}\n`, at + opening.length);
  return end === -1 ? null : { from: at, to: end };
}
const scriptText = /\.(?:[cm]?[jt]sx?)$/;

// Why a boundary's chain does not hold, or null while it does. `registered`
// is what registers each global.
function boundaryProblem(source, graph, policy, name, boundary, registered) {
  const { action, consumers: reviewed = [], opened } = boundary;
  if (!opened) return "its boundary names nothing that opens its consumers";
  const by = registered.get(name) ?? [];
  if (by.length !== 1) return `it is registered ${by.length} times`;
  // The registration alone, so nothing of its file runs at the start:
  // func registerX() { js.Global().Set("name", js.FuncOf(func(…) any {…})) }
  const body = by[0].code
    .slice(0, by[0].code.lastIndexOf("}") + 1)
    .replace(/\s+/g, " ")
    .trim();
  const opening = new RegExp(
    `^func \\w+\\(\\) \\{ js\\.Global\\(\\)\\.Set\\("${escapeRegex(name)}", js\\.FuncOf\\(func\\(this js\\.Value, args \\[\\]js\\.Value\\) any \\{`,
  );
  if (!opening.test(body) || !registersOnly(by[0].text))
    return "its register function does more than register it";
  const worker = source.read(policy.engineWorker) ?? "";
  const block = blockOf(worker, `\n    if (data.action === "${action}") {`);
  if (!block) return `the worker gives "${action}" no block of its own`;
  // Its declaration and the comments that name it call nothing.
  const calls = [...worker.matchAll(new RegExp(`\\b${name}\\b`, "g"))].filter(
    (m) =>
      !/(?:declare const |^[ \t]*\/\/.*)$/m.test(
        worker.slice(worker.lastIndexOf("\n", m.index) + 1, m.index),
      ),
  );
  if (
    !calls.length ||
    calls.some((m) => m.index < block.from || m.index > block.to)
  )
    return "the worker calls it outside its own action";
  const importers = graph.importers.get(policy.engineWorker);
  for (const kind of ["static", "dynamic"])
    for (const from of importers?.[kind] ?? [])
      if (from !== policy.engineClient && from.startsWith("web/"))
        return `${from} also loads the worker`;
  // One method of the client sends the action, by the action's own name.
  const client = source.read(policy.engineClient) ?? "";
  const method = blockOf(client, `\n  async ${action}(`);
  const sends = [
    ...client.matchAll(/\baction\b\s*[:,}]\s*(?:"([^"]*)"(?=\s*[,}]))?/g),
  ];
  if (
    !method ||
    sends.some((m) => m[1] === undefined) ||
    sends.filter((m) => m[1] === action).length !== 1 ||
    !sends.some(
      (m) => m[1] === action && m.index > method.from && m.index < method.to,
    )
  )
    return `the client does not send "${action}" from that method alone`;
  // A call, or the method taken from what is named a client or an engine: a
  // study's setting of the same name is neither.
  const holder = "\\w*(?:[Cc]lient|[Ee]ngine)\\w*(?:\\s*[?!]?\\.\\s*current)?";
  const called = new RegExp(
    [
      `\\.\\s*${action}\\s*(?:\\?\\.\\s*)?\\(`,
      `\\[\\s*["'\`]${action}["'\`]\\s*\\]`,
      `\\b${holder}\\s*[?!]?\\.\\s*${action}\\b`,
      `\\{[^{}]*\\b${action}\\b[^{}]*\\}\\s*=\\s*(?:await\\s+)?${holder}\\b`,
    ].join("|"),
  );
  const consumers = source.paths.filter(
    (p) =>
      p.startsWith("web/") &&
      scriptText.test(p) &&
      p !== policy.engineClient &&
      p !== policy.engineWorker &&
      called.test(source.read(p) ?? ""),
  );
  const extra = consumers.find((p) => !reviewed.includes(p));
  if (extra) return `${extra} calls it, outside its reviewed consumers`;
  const gone = reviewed.find((p) => !consumers.includes(p));
  if (gone) return `${gone} no longer calls it`;
  if (!consumers.length) return "it has no reviewed consumer";
  // Its name as a string could be looked up to call it, wherever it is not
  // reviewed as meaning something else.
  const quoted = new RegExp(`["'\`]${action}["'\`]`);
  const named = source.paths.find(
    (p) =>
      p.startsWith("web/") &&
      scriptText.test(p) &&
      ![policy.engineClient, policy.engineWorker].includes(p) &&
      !reviewed.includes(p) &&
      !(boundary.alsoNamed ?? []).includes(p) &&
      quoted.test(source.read(p) ?? ""),
  );
  if (named) return `${named} names it, outside its reviewed consumers`;
  const borrowed = consumers.find((p) => !onOwnEngine(source.read(p), action));
  return borrowed ? `${borrowed} calls it on no engine of its own` : null;
}

// Whether each call of the method in a module is on an engine the module
// made: a name whose nearest introduction before the call gives it one, and
// which is given nothing else anywhere, or a ref's `current` that holds one.
// A parameter or a destructured name may be anyone's.
function onOwnEngine(text, action) {
  const given = (held) =>
    [
      ...text.matchAll(
        new RegExp(
          `(?<![\\w$.])${escapeRegex(held)}\\s*(?:\\?\\?|\\|\\|)?=(?![=>])\\s*([^;\\n]*)`,
          "g",
        ),
      ),
    ].map((m) => ({ at: m.index, value: m[1].trim() }));
  const made = (value) => value === "new EngineClient()";
  const own = (value) => {
    if (made(value)) return true;
    if (!/^[\w$]+\.current$/.test(value)) return false;
    const kept = given(value).filter((g) => g.value !== "null");
    return kept.length > 0 && kept.every((g) => made(g.value));
  };
  const isOwn = (name, call) => {
    const n = `(?<![\\w$.])${escapeRegex(name)}\\b`;
    const handed = new RegExp(
      [
        `\\bfunction\\b[^{(]*\\([^)]*${n}[^)]*\\)`,
        `\\([^()]*${n}[^()]*\\)\\s*(?::[^=;{}]*)?=>`,
        `${n}\\s*=>`,
        `\\{[^{}]*${n}[^{}]*\\}\\s*=(?!=)`,
      ].join("|"),
      "g",
    );
    const before = text.slice(0, call);
    const values = given(name);
    const bound = values.filter((g) => g.at < call).at(-1)?.at ?? -1;
    const last = [...before.matchAll(handed)].at(-1)?.index ?? -1;
    return bound > last && values.every((g) => own(g.value));
  };
  return [...text.matchAll(new RegExp(`\\.\\s*${action}\\s*\\(`, "g"))].every(
    (m) => {
      const on = /(?<![\w$.])([\w$]+)\s*$/.exec(text.slice(0, m.index));
      return !!on && isOwn(on[1], m.index);
    },
  );
}

// Whether a register function's body is one statement: its text, comments
// and strings blanked, opens four brackets on the way to the function it
// registers and closes them one after another.
function registersOnly(text) {
  const body = text.slice(text.indexOf("{") + 1, text.lastIndexOf("}"));
  let depth = 0;
  const outer = [...body]
    .map((c) => {
      if (/[)}\]]/.test(c)) depth--;
      const kept = depth === 0 ? c : "";
      if (/[({[]/.test(c)) depth++;
      return kept;
    })
    .join("");
  return /^\s*js\.Global\(\)\.Set\(\)\s*;?\s*$/.test(outer);
}

// Calls a package-level initializer may make and still run nothing of the
// module's and change nothing another request reads.
const inertCalls = /\b(?:errors\.New|strings\.NewReplacer|math\.\w+)\s*\(/g;
const runsAtStart = (d) =>
  (d.kind === "func" && !d.recv && d.names[0] === "init") ||
  (d.kind === "var" &&
    /\(/.test(d.text.replace(/^var\s*\(/, "").replace(inertCalls, "")));

// The engine as its Go declares it: `reach(declarations)` gives the bridge
// functions that can run any of them, or why they reach every page, and
// `boundaries` each reviewed function's chain.
export function engineReach(
  source,
  policy = defaultPolicy,
  graph = buildGraph(source, {
    roots: policy.literalRoots,
    goModule: policy.goModule,
  }),
) {
  const program = goProgram(source, graph, {
    entry: policy.wasmEntry,
    goModule: policy.goModule,
  });
  const all = [...program.files.values()].flatMap((f) => f.decls);
  const main = all.find(
    (d) => d.dir === policy.wasmEntry && !d.recv && d.names[0] === "main",
  );
  // A register function main calls, and what it registers.
  const registers = main
    ? [...main.uses].filter((d) => /^register[A-Z]/.test(d.names[0]))
    : [];
  const registered = new Map();
  for (const d of all)
    for (const m of d.code.matchAll(/"(tangentGarden\w+)"/g)) {
      if (!registered.has(m[1])) registered.set(m[1], []);
      registered.get(m[1]).push(d);
    }
  // Lazily, since most plans change no Go.
  let closures;
  const follow = () =>
    (closures ??= {
      main: goReaches(
        program,
        main ? [main] : [],
        (from, to) => from === main && registers.includes(to),
      ),
      start: goReaches(program, all.filter(runsAtStart)),
      functions: registers.map((d) => ({
        names: [...registered]
          .filter(([, by]) => by.includes(d))
          .map(([n]) => n),
        declarations: goReaches(program, [d]),
      })),
    });
  const reach = (decls) => {
    if (program.problems.size) {
      const [at, why] = [...program.problems][0];
      return { broad: `${at} has ${why}, which the planner cannot follow` };
    }
    if (!main) return { broad: "the engine has no main function to follow" };
    const { main: page, start, functions } = follow();
    const within = (set) => decls.some((d) => set.has(d));
    if (within(page))
      return {
        broad: `it is reached from ${policy.wasmEntry}'s main, which every page runs`,
      };
    if (within(start)) return { broad: "it runs as the engine starts" };
    const found = functions.filter((f) => within(f.declarations));
    if (found.some((f) => !f.names.length))
      return {
        broad: "it is reached by a register function that names nothing",
      };
    return { functions: sorted(new Set(found.flatMap((f) => f.names))) };
  };
  const boundaries = new Map(
    Object.entries(policy.engineBoundaries ?? {}).map(([name, b]) => [
      name,
      {
        ...b,
        problem: boundaryProblem(source, graph, policy, name, b, registered),
      },
    ]),
  );
  return { reach, boundaries, file: (path) => program.files.get(path) };
}

// ---------------------------------------------------------------------------
// Workshop settings (#924): modules every page loads, for its links and its
// Make physical button, whose code runs only for an open workshop or a study
// that carries its settings.

// A reviewed place as a pattern that any layout of the same code matches.
const placePattern = (code) =>
  new RegExp(
    code
      .match(/[\w$]+|[^\w\s$]/g)
      .map((token) =>
        /^[\w$]/.test(token)
          ? `(?<![\\w$])${escapeRegex(token)}(?![\\w$])`
          : escapeRegex(token),
      )
      .join("\\s*"),
    "g",
  );
const named = (name) => new RegExp(`(?<![\\w$])${escapeRegex(name)}(?![\\w$])`);

// Which modules of the shell are workshop settings, proved from the sources:
// loading one only builds data, and each module that imports it is another,
// one that only a workshop loads, or one the policy reviews (`uses`), which
// names what it imports nowhere but at the reviewed places. `refusal` says
// why a module is not one.
export function settingsReach(
  source,
  policy = defaultPolicy,
  graph = buildGraph(source, {
    roots: policy.literalRoots,
    goModule: policy.goModule,
  }),
  shell = closure(graph, [policy.appEntry]),
) {
  const rule = policy.workshopSettings ?? { uses: {}, builds: {} };
  const importersOf = (path) => {
    const by = graph.importers.get(path);
    return sorted(
      new Set(
        [...(by?.static ?? []), ...(by?.dynamic ?? [])].filter((p) =>
          p.startsWith("web/"),
        ),
      ),
    );
  };
  // What only a workshop loads: the modules that call for a solid, and
  // whatever nothing else imports.
  const workshop = new Set(
    Object.values(policy.engineBoundaries ?? {}).flatMap((b) => b.consumers),
  );
  const grow = (set, paths, joins) => {
    for (let size = -1; size !== set.size;) {
      size = set.size;
      for (const p of paths) if (!set.has(p) && joins(p)) set.add(p);
    }
  };
  grow(
    workshop,
    [...graph.modules.keys()].filter(
      (p) => p.startsWith("web/") && !shell.has(p),
    ),
    (p) => {
      const by = importersOf(p);
      return by.length > 0 && by.every((i) => workshop.has(i));
    },
  );

  const loads = new Map();
  const loading = (path) => {
    if (!loads.has(path)) {
      loads.set(
        path,
        // While it is read, a module that imports it back is no plain data.
        "it is read in a circle",
      );
      const from = (specifier) =>
        resolveSpecifier(path, specifier, source.has)?.path;
      loads.set(
        path,
        loadProblem(
          source.read(path) ?? "",
          (specifier, name) => !!rule.builds[from(specifier)]?.includes(name),
          (specifier) =>
            /\.ts$/.test(from(specifier) ?? "") &&
            loading(from(specifier)) === null,
        ),
      );
    }
    return loads.get(path);
  };
  // What a reviewed module imports, by the names it uses, apart from its
  // import statements, whole-line comments and reviewed places.
  const consumers = new Map();
  const consumer = (path) => {
    if (consumers.has(path)) return consumers.get(path);
    const text = source.read(path) ?? "";
    const found = { names: new Map(), odd: new Map(), used: new Set() };
    const resolve = (specifier) =>
      resolveSpecifier(path, specifier, source.has)?.path;
    let rest = text.replace(
      /(^|\n)[ \t]*import\s+([^;"']*?)\s*from\s*["']([^"']+)["'][ \t]*;?/g,
      (all, start, clause, specifier) => {
        const to = resolve(specifier);
        if (/^type\b(?!\s*,)/.test(clause)) return start;
        const list = /^\{([^{}]*)\}$/.exec(clause)?.[1];
        const items = list
          ?.split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        const plain = /^(?:type\s+)?[\w$]+(?:\s+as\s+[\w$]+)?$/;
        if (!items?.every((item) => plain.test(item))) {
          found.odd.set(to, "by no plain import");
          return start;
        }
        for (const item of items) {
          if (/^type\s/.test(item)) continue;
          if (!found.names.has(to)) found.names.set(to, new Set());
          found.names.get(to).add(item.split(/\s+as\s+/).at(-1));
        }
        return start;
      },
    );
    for (const m of rest.matchAll(
      /(?:^|\n)\s*export\s+[^;"']*?\s*from\s*["']([^"']+)["']/g,
    ))
      found.odd.set(resolve(m[1]), null);
    rest = rest.replace(/^[ \t]*\/\/.*$/gm, "");
    for (const [i, place] of (rule.uses[path]?.at ?? []).entries())
      rest = rest.replace(placePattern(place), () => {
        found.used.add(i);
        return " ";
      });
    found.rest = rest;
    consumers.set(path, found);
    return found;
  };
  // Why a reviewed module's use of a settings module is not a reviewed one.
  const useProblem = (from, path) => {
    if (graph.modules.get(from).dynamic.has(path))
      return `${from} loads ${path} later`;
    const { names, odd, rest } = consumer(from);
    if (odd.has(path))
      return odd.get(path)
        ? `${from} loads ${path} ${odd.get(path)}`
        : `${from} passes ${path} on`;
    if (!names.has(path)) return `${from} loads ${path} by no plain import`;
    const loose = [...names.get(path), ...(rule.uses[from].names ?? [])].find(
      (n) => named(n).test(rest),
    );
    return loose ? `${from} uses ${loose} outside its reviewed places` : null;
  };
  // A lazy import whose path is worked out as it runs could load any module.
  const unread = source.paths.find(
    (p) =>
      p.startsWith("web/") &&
      scriptText.test(p) &&
      /\bimport\(\s*(?!["'][^"']+["']\s*\)|`[^`$]+`\s*\))/.test(
        source.read(p) ?? "",
      ),
  );
  const members = new Set();
  const refusal = (path) => {
    if (!/^web\/.+\.ts$/.test(path)) return "it is no plain module";
    if (unread) return `${unread} imports what it names as it runs`;
    const by = importersOf(path);
    if (!by.length) return "no module of the app imports it";
    for (const from of by) {
      if (from === path || members.has(from) || workshop.has(from)) continue;
      if (!rule.uses[from]) return `${from} uses it, at no reviewed place`;
      const problem = useProblem(from, path);
      if (problem) return problem;
    }
    const style = [...graph.modules.get(path).static].find(
      (p) => !scriptText.test(p),
    );
    if (style) return `it loads ${style}`;
    // The graph holds no package, so nothing would show one joining the page.
    const outside = scriptImports(source.read(path) ?? "").find(
      (i) => i.specifier && i.kind !== "type" && !/^[./]/.test(i.specifier),
    );
    if (outside) return `it loads the package ${outside.specifier}`;
    return loading(path);
  };
  grow(members, [...shell], (p) => refusal(p) === null);
  return {
    members,
    // A module's own load is the reason to give first: its importers may have
    // stopped being settings only because it did.
    refusal: (path) =>
      members.has(path)
        ? null
        : ((/^web\/.+\.ts$/.test(path) ? loading(path) : null) ??
          refusal(path)),
    // Whether a workshop uses a module, so that its reason is worth giving.
    near: (path) =>
      importersOf(path).some((p) => members.has(p) || workshop.has(p)),
    // The rest of the shell, in the order it runs.
    others: () =>
      loadOrder(graph, policy.appEntry).filter((p) => !members.has(p)),
    // Reviewed places the sources no longer hold.
    unused: () =>
      Object.entries(rule.uses).flatMap(([path, { at }]) =>
        at
          .filter((_, i) => !consumer(path).used.has(i))
          .map((place) => `${path}: ${place}`),
      ),
  };
}

// The worker apart from its print actions (#924): the text outside the
// blocks and type declarations of the functions a boundary covers, and each
// function's own. `held` says whether a function's boundary holds.
function workerParts(source, policy, held) {
  const text = source.read(policy.engineWorker) ?? "";
  const { text: bare, code, problem } = blankScript(text);
  if (problem) return { problem: `the worker has ${problem}` };
  const cuts = [];
  const parts = new Map();
  for (const [name, { action }] of Object.entries(policy.engineBoundaries)) {
    if (!held(name)) continue;
    const opening = `\n    if (data.action === "${action}") {`;
    const block = blockOf(text, opening);
    const typed = new RegExp(`\\bdeclare const ${name}\\b`).exec(bare);
    if (!block || !typed) continue;
    let end = typed.index;
    for (let depth = 0; bare[end] !== ";" || depth; end++) {
      if (end >= bare.length) return { problem: `${name}'s type does not end` };
      if (/[({[]/.test(bare[end])) depth++;
      if (/[)}\]]/.test(bare[end])) depth--;
    }
    const body = bare.slice(block.from + opening.length, block.to);
    let depth = 0;
    for (const c of body) {
      if (/[({[]/.test(c)) depth++;
      if (/[)}\]]/.test(c) && --depth < 0) break;
    }
    // A name either declares would belong to every action's function.
    if (depth !== 0 || /\bvar\b|\bfunction\s*\*?\s*[\w$]/.test(body))
      return { problem: `"${action}" declares more than its own block` };
    cuts.push([block.from, block.to], [typed.index, end]);
    parts.set(
      name,
      `${code.slice(typed.index, end)}\n${code.slice(block.from, block.to)}`,
    );
  }
  let rest = "",
    at = 0;
  for (const [from, to] of cuts.sort((a, b) => a[0] - b[0])) {
    rest += `${code.slice(at, from)}\0`;
    at = to;
  }
  // The rest as written, comments apart: space can mean something, in a
  // string or where a line ends. A block that differs in space alone counts
  // as one that does not differ, which reaches every spec.
  return {
    rest: rest + code.slice(at),
    parts: new Map([...parts].map(([n, s]) => [n, s.replace(/\s+/g, " ")])),
  };
}

// The declarations of a file that another version of it does not hold as
// they are. A new import can change what every name in the file means, and a
// file that differs in no declaration (in a comment, say, or their order)
// is not looked into further: then it is all of them.
function changedDeclarations(file, other) {
  if (!file) return [];
  if (!other || other.header !== file.header) return file.decls;
  const same = new Set(other.decls.map((d) => d.code));
  const own = new Set(file.decls.map((d) => d.code));
  const changed = file.decls.filter((d) => !same.has(d.code));
  return changed.length || other.decls.some((d) => !own.has(d.code))
    ? changed
    : file.decls;
}

// ---------------------------------------------------------------------------
// The plan.

export function classify(path, policy = defaultPolicy) {
  return policy.rules.find((r) => r.test(path)) ?? null;
}

// The Go package a path belongs to: its own directory for a Go file, else
// the nearest directory above it holding Go files.
function goPackageOf(path, graph) {
  if (path.endsWith(".go")) return posix.dirname(path);
  for (let dir = posix.dirname(path); dir !== "."; dir = posix.dirname(dir))
    if (graph.go.has(dir)) return dir;
  return null;
}

// Files that name a path in a literal: an exact path, a directory, or a
// directory prefix ending in "/".
function literalConsumers(graph, path) {
  const out = [];
  for (const [file, names] of graph.literals)
    for (const name of names)
      if (
        name === path ||
        (name.endsWith("/")
          ? path.startsWith(name)
          : path.startsWith(`${name}/`))
      ) {
        out.push(file);
        break;
      }
  return out;
}

// The plan's core: the changes and the candidate tree in, the selection
// out. Pure apart from reading `source` and `base`, a call for the tree the
// changes start from: without it, a change to the engine reaches every page.
export function planChanges({
  changes,
  source,
  base = null,
  policy = defaultPolicy,
}) {
  const graph = buildGraph(source, {
    roots: policy.literalRoots,
    goModule: policy.goModule,
  });
  const inv = inventory(source, graph, policy);
  const app = appStructure(source, graph, policy);
  const wasm = goClosure(graph, policy.wasmEntry);
  const units = new Map(); // unit -> Set(reason)
  let selections = 0; // Repeats too: a unit may have several reasons.
  const select = (unit, reason) => {
    selections++;
    if (!units.has(unit)) units.set(unit, new Set());
    units.get(unit).add(reason);
  };
  const full = [];
  const classes = new Set();
  const capabilities = new Map(); // name -> Set(path)
  const reachCap = (name, path) => {
    if (!capabilities.has(name)) capabilities.set(name, new Set());
    capabilities.get(name).add(path);
  };
  const obligations = new Map(); // id -> Set(reason)
  const oblige = (id, reason) => {
    if (!obligations.has(id)) obligations.set(id, new Set());
    obligations.get(id).add(reason);
  };
  const notes = [];
  let shellReason = null;
  const areaReasons = new Map(); // area -> reason
  // Engine code only a module of an area runs (#918): area and what opens
  // that module -> reason. Without an area, any spec that opens it (#924).
  const openedReasons = new Map();
  let broadReason = null;

  const reachShell = (reason) => {
    shellReason ??= reason;
  };
  const reachArea = (area, reason) => {
    if (!areaReasons.has(area)) areaReasons.set(area, reason);
  };
  const product = (path) => {
    classes.add("product");
    oblige("exploration", `${path} changes what people see or make`);
    oblige("thumbnails", `${path} can change the artwork`);
    if (/\.(?:tsx|css|html)$/.test(path) || path.startsWith("public/"))
      oblige("phone", `${path} changes layout or controls`);
  };
  const capabilitiesOf = (path) => {
    for (const [name, pattern] of policy.capabilityPatterns)
      if (pattern.test(path)) reachCap(name, path);
  };

  // An import the graph cannot follow could reach anything.
  for (const u of graph.uncertain)
    full.push({
      path: u.from,
      reason: `has an import.meta.glob the planner cannot read (${u.glob})`,
    });

  // A web module, test helper or script: its importers and the files
  // that name it, then where the app loads it. `stops` are modules a change
  // goes no further through, and `opened` how a module of the shell that is
  // a workshop's settings is reached, in place of the shell.
  const followModule = (path, deleted, { stops, opened } = {}) => {
    if (policy.physicalModules?.test(path))
      oblige("physical", `${path} changes printable output or its export`);
    if (policy.transportModules?.includes(path))
      oblige("transport", `${path} changes the worker's transport`);
    const affected = new Map([[path, null]]);
    // Past a stop only code that runs matters, and a type runs nothing.
    const kinds = stops && ["static", "dynamic"];
    for (const [c, via] of consumers(graph, path, kinds, stops))
      affected.set(c, via);
    for (const c of literalConsumers(graph, path))
      if (!affected.has(c)) affected.set(c, `names ${path}`);
    if (deleted)
      for (const u of graph.unresolved)
        if (
          u.path &&
          (u.path === path || path.replace(/\.[^.\/]+$/, "") === u.path)
        ) {
          affected.set(u.from, `still imports the removed ${path}`);
          for (const [c] of consumers(graph, u.from)) affected.set(c, u.from);
        }
    for (const [file, via] of affected) {
      const why =
        file === path
          ? `${path} changed`
          : typeof via === "string" && via.startsWith("names ")
            ? `${via.slice(6)} is named here`
            : `imports ${path}${via && via !== path ? ` through ${via}` : ""}`;
      if (specPattern.test(file) && source.has(file))
        for (const u of specUnits(file, policy)) select(u, why);
      if (inv.scripts.includes(file)) select(`script:${file}`, why);
      if (policy.wasmChecks.includes(file)) select("check:wasm", why);
      if (file.startsWith("web/") && /\.tsx?$/.test(file))
        select("check:typecheck", `${path} is type checked through ${file}`);
      if (file !== path && file.startsWith("web/")) capabilitiesOf(file);
      if (file !== path) {
        const areas = app.areaOf.get(file);
        if (areas) for (const a of areas) reachCap(`area ${a}`, file);
      }
    }
    // Where the app loads the module itself, or what still imports it.
    const targets = deleted
      ? graph.unresolved
          .filter(
            (u) =>
              u.path &&
              (u.path === path || path.replace(/\.[^.\/]+$/, "") === u.path),
          )
          .map((u) => u.from)
      : [path];
    if (opened) {
      opened();
      product(path);
      select("check:build", `${path} is built into the app`);
      return;
    }
    for (const t of targets) {
      if (app.shell.has(t)) {
        reachShell(`${t} is part of the shell every page loads`);
        product(path);
        select("check:build", `${path} is built into the app`);
      } else if (app.unmappedMembers.has(t))
        full.push({
          path,
          reason: `is loaded lazily through ${app.unmappedMembers.get(t)}, which no area of the policy names`,
        });
      else if (app.areaOf.has(t)) {
        for (const a of app.areaOf.get(t)) {
          reachArea(a, `${path} is loaded by area ${a}`);
          reachCap(`area ${a}`, path);
        }
        product(path);
        select("check:build", `${path} is built into the app`);
      }
    }
  };

  // The bridge functions a change to a Go file can alter, before or after
  // it, with the modules that call them; or why it reaches every page.
  const engine = [];
  let sides = null;
  let baseTree = null;
  const baseSource = () => {
    if (!base) throw new Error("no base tree was given");
    return (baseTree ??= base());
  };
  // A workshop's settings (#924), read on both sides: how the change reaches
  // them, or why it reaches every page.
  const settings = [];
  let settingsBoth = null;
  let settingsHere = null;
  const settingsAfter = () =>
    (settingsHere ??= settingsReach(source, policy, graph, app.shell));
  const settingsSides = () => {
    if (settingsBoth) return settingsBoth;
    try {
      const before = baseSource();
      const own = settingsReach(before, policy);
      const after = settingsAfter();
      const [was, is] = [own.others(), after.others()];
      const at = is.findIndex((p, i) => p !== was[i]);
      const moved = at === -1 ? was[is.length] : is[at];
      settingsBoth = {
        before: own,
        shellBefore: closure(
          buildGraph(before, {
            roots: policy.literalRoots,
            goModule: policy.goModule,
          }),
          [policy.appEntry],
        ),
        problem: moved
          ? `the change adds, removes or reorders ${moved}, which every page loads`
          : null,
      };
    } catch (error) {
      settingsBoth = {
        problem: `the base tree could not be read (${String(error.message).split("\n")[0]})`,
      };
    }
    return settingsBoth;
  };
  // Whether a changed module of the shell is a workshop's settings: null
  // when the shell never loaded it.
  const settingsOf = (path) => {
    if (!policy.workshopSettings || !/^web\/.+\.tsx?$/.test(path)) return null;
    if (app.shell.has(path)) {
      // Most modules of the shell are not, without a look at the base.
      const own = settingsAfter();
      const why = own.refusal(path);
      if (why) return { broad: why, near: own.near(path) };
    }
    const { before, shellBefore, problem } = settingsSides();
    if (!before)
      return app.shell.has(path) ? { broad: problem, near: true } : null;
    const inBefore = shellBefore.has(path);
    if (!inBefore && !app.shell.has(path)) return null;
    const why = (inBefore && before.refusal(path)) || problem;
    return why
      ? { broad: why, near: true }
      : { opened: policy.workshopSettings.opened };
  };
  const followSettings = (path, deleted) => {
    const found = settingsOf(path);
    if (!found) return followModule(path, deleted);
    if (!found.broad) settings.push({ path, opened: true });
    else if (found.near) settings.push({ path, broad: found.broad });
    if (found.broad) {
      followModule(path, deleted);
      // Removed, it may leave no import behind to follow.
      if (!app.shell.has(path))
        reachShell(`${path} was part of the shell, and ${found.broad}`);
      return;
    }
    followModule(path, deleted, {
      stops: new Set(Object.keys(policy.workshopSettings.uses)),
      opened: () =>
        openedReasons.set(`settings ${path}`, {
          area: null,
          opened: found.opened,
          reason: `${path} runs only for an open workshop or a study's print settings`,
        }),
    });
  };

  const engineSides = () => {
    if (sides) return sides;
    try {
      const before = baseSource();
      const own = before && engineReach(before, policy);
      sides = { before: own, after: engineReach(source, policy, graph) };
    } catch (error) {
      sides = {
        problem: `the base tree could not be read (${String(error.message).split("\n")[0]})`,
      };
    }
    return sides;
  };
  const callersOf = (path) => {
    const { before, after, problem } = engineSides();
    if (problem) return { broad: problem };
    const functions = new Set();
    for (const [side, other] of [
      [before, after],
      [after, before],
    ]) {
      const found = side.reach(
        changedDeclarations(side.file(path), other.file(path)),
      );
      if (found.broad) return found;
      for (const f of found.functions) functions.add(f);
    }
    // Go nothing appears to reach may be Go the reading missed.
    if (!functions.size)
      return { broad: "no bridge function appears to reach it" };
    return callersThrough(functions, after);
  };
  const callersThrough = (functions, after) => {
    const callers = new Set();
    for (const f of sorted(functions)) {
      const b = after.boundaries.get(f);
      if (!b)
        return { broad: `${f} reaches it, which no reviewed boundary covers` };
      if (b.problem) return { broad: `${f} reaches it, and ${b.problem}` };
      for (const c of b.consumers) {
        if (app.shell.has(c))
          return { broad: `${f} reaches it, and every page loads ${c}` };
        if (!app.areaOf.has(c))
          return { broad: `${f} reaches it, and no area loads ${c}` };
        callers.add(c);
      }
    }
    return { functions: sorted(functions), consumers: sorted(callers) };
  };
  // Tests and scripts that make a bridge call themselves, by its function,
  // its action or its method, and what imports them.
  const directCalls = (functions, why) => {
    const names = functions.flatMap((f) => {
      const { action } = policy.engineBoundaries[f];
      return [
        `\\b${f}\\b`,
        `\\.\\s*${action}\\s*\\(`,
        `\\baction\\b["']?\\s*[:=]+\\s*["'\`]${action}["'\`]`,
      ];
    });
    const calls = new RegExp(names.join("|"));
    for (const p of source.paths) {
      if (!/^(?:tests|scripts)\//.test(p) || !scriptText.test(p)) continue;
      if (!calls.test(source.read(p) ?? "")) continue;
      for (const f of [p, ...consumers(graph, p).keys()]) {
        if (specPattern.test(f))
          for (const u of specUnits(f, policy)) select(u, `calls it: ${why}`);
        if (inv.scripts.includes(f)) select(`script:${f}`, `calls it: ${why}`);
      }
    }
  };
  const followEngine = (path, dir) => {
    const found = callersOf(path);
    engine.push({ path, ...found });
    if (found.broad) {
      reachShell(
        `${dir} is built into the engine every page loads, and ${found.broad}`,
      );
      return;
    }
    openCallers(path, found);
  };
  const openCallers = (path, found) => {
    const why = `${path} is reached only through ${found.functions.join(", ")}`;
    for (const f of found.functions) {
      const { consumers: callers, opened } = policy.engineBoundaries[f];
      for (const c of callers)
        for (const area of app.areaOf.get(c)) {
          const key = `${area} ${opened}`;
          if (!openedReasons.has(key))
            openedReasons.set(key, {
              area,
              opened,
              reason: `${path} runs only through ${f}, which ${c} calls`,
            });
          reachCap(`area ${area}`, c);
        }
    }
    for (const c of found.consumers)
      for (const [spec] of consumers(graph, c))
        if (specPattern.test(spec))
          for (const u of specUnits(spec, policy))
            select(u, `imports ${c}: ${why}`);
    directCalls(found.functions, why);
  };

  // The worker: a change to print actions' own blocks alone is planned as
  // the Go they call is (#924).
  const workerActions = () => {
    const { before, after, problem } = engineSides();
    if (problem) return { broad: problem };
    const [was, is] = [
      [baseSource(), before],
      [source, after],
    ].map(([tree, { boundaries }]) =>
      workerParts(tree, policy, (f) =>
        [before, after].every((s) => s.boundaries.get(f)?.problem === null),
      ),
    );
    if (was.problem ?? is.problem) return { broad: was.problem ?? is.problem };
    if (was.rest !== is.rest)
      return { broad: "the change is outside the print actions' own blocks" };
    const functions = sorted(
      [...is.parts.keys()].filter((f) => is.parts.get(f) !== was.parts.get(f)),
    );
    if (!functions.length)
      return { broad: "no print action's own block differs" };
    return callersThrough(functions, after);
  };
  const followWorker = (path, deleted, status) => {
    const found =
      status === "M" && policy.engineBoundaries
        ? workerActions()
        : { broad: "it is added, removed or moved" };
    engine.push({ path, ...found });
    if (found.broad) return followModule(path, deleted);
    followModule(path, deleted, {
      stops: new Set([policy.engineClient]),
      opened: () => openCallers(path, found),
    });
  };

  const followGo = (path, deleted) => {
    const dir = goPackageOf(path, graph);
    const testOnly =
      path.endsWith("_test.go") || /\/testdata\//.test(`/${path}`);
    // Each path's class on its own: the change's classes are their union.
    classes.add(testOnly ? "tests" : "product");
    select("check:vet", `${path} is Go`);
    if (path.endsWith(".go")) select("check:format", `${path} is Go`);
    for (const c of literalConsumers(graph, path))
      if (specPattern.test(c))
        for (const u of specUnits(c, policy))
          select(u, `${path} is named here`);
      else if (inv.scripts.includes(c))
        select(`script:${c}`, `${path} is named here`);
    if (dir === null) {
      full.push({ path, reason: "belongs to no Go package" });
      return;
    }
    reachCap(`Go package ${dir}`, path);
    if (testOnly) {
      if (inv.go.includes(dir))
        select(`go:${dir}`, `${path} is its test or data`);
      else if (!deleted)
        notes.push(`${path}: package ${dir} has no tests left to run`);
      return;
    }
    for (const dep of goDependents(graph, dir))
      if (inv.go.includes(dep))
        select(
          `go:${dep}`,
          dep === dir ? `${path} changed` : `its tests build ${dir}`,
        );
    if (wasm.has(dir)) {
      reachCap("WASM engine and transport", path);
      if (dir === "physical") reachCap("physical mesh validation", path);
      followEngine(path, dir);
      product(path);
      select("check:wasm", `${dir} is built into the engine`);
      select("check:build", `${dir} is built into the engine`);
      oblige("numerical", `${path} changes the engine`);
      if (dir.startsWith(policy.wasmEntry))
        oblige("transport", `${path} changes the WASM bridge`);
      for (const product of policy.buildProducts)
        for (const c of literalConsumers(graph, product))
          if (inv.scripts.includes(c))
            select(`script:${c}`, `reads ${product}, built from ${dir}`);
    }
    if (dir === "physical" || /physical/.test(path))
      oblige("physical", `${path} changes printable output`);
  };

  // The race pass's record (#919): the targets a change exempts or returns,
  // or why the change is more than that.
  let raceRecord = null;
  const followRaceRecord = (change, rule) => {
    const { path, checkedBy } = policy.raceRecord;
    const said = (() => {
      if (change.status !== "M")
        return { refused: "it is added, removed or moved" };
      const judge = changes
        .flatMap((c) => [c.path, c.from])
        .find((p) => checkedBy.includes(p));
      if (judge) return { refused: `${judge}, which checks it, changes too` };
      const lost = rule.units.find((u) => !unitsOf(inv).includes(u));
      if (lost) return { refused: `nothing would run ${lost}` };
      let before;
      try {
        before = baseSource();
      } catch (error) {
        return {
          refused: `the base tree could not be read (${String(error.message).split("\n")[0]})`,
        };
      }
      const found = raceRecordChange(before.read(path), source.read(path));
      if (found.refused) return found;
      for (const pkg of changedPackages(found)) {
        const dir = pkg.startsWith(`${policy.goModule}/`)
          ? pkg.slice(policy.goModule.length + 1)
          : null;
        const tested = before.paths.some(
          (p) => p.endsWith("_test.go") && posix.dirname(p) === dir,
        );
        if (!inv.go.includes(dir) || !tested)
          return {
            refused: `it changes the exemptions of ${pkg}, which has no tests in the ${tested ? "candidate" : "base"}`,
          };
      }
      return found;
    })();
    raceRecord = { path, ...said };
    if (said.refused) {
      full.push({
        path,
        reason: `changes more than which targets it exempts: ${said.refused}`,
      });
      classes.add("infrastructure");
      return;
    }
    for (const pkg of changedPackages(said))
      select(
        `go:${pkg.slice(policy.goModule.length + 1)}`,
        `${path} changes which of its targets run natively only`,
      );
    for (const c of literalConsumers(graph, path))
      if (inv.scripts.includes(c))
        select(`script:${c}`, `${path} is named here`);
  };

  for (const change of changes) {
    const paths = [];
    if (change.from) paths.push({ path: change.from, deleted: true });
    paths.push({ path: change.path, deleted: change.status === "D" });
    for (const { path, deleted } of paths) {
      const rule = classify(path, policy);
      if (!rule) {
        full.push({ path, reason: "no rule classifies it" });
        continue;
      }
      if (rule.class) classes.add(rule.class);
      for (const id of rule.obligations ?? [])
        oblige(id, `${path} ${rule.reason}`);
      for (const unit of rule.units ?? [])
        select(unit, `${path} ${rule.reason}`);
      if (rule.broad) broadReason ??= `${path} ${rule.reason}`;
      if (rule.reach === "shell") {
        reachShell(`${path} ${rule.reason}`);
        product(path);
      }
      capabilitiesOf(path);
      switch (rule.effect) {
        case "full":
          full.push({ path, reason: rule.reason });
          classes.add("infrastructure");
          break;
        case "none":
          break;
        case "durations":
          classes.add("durations");
          select("chromium:tests/shards.spec.ts", `${path} ${rule.reason}`);
          select("script:scripts/go-race.test.mjs", `${path} ${rule.reason}`);
          break;
        case "race-record":
          followRaceRecord(change, rule);
          break;
        case "go":
          followGo(path, deleted);
          break;
        case "spec": {
          classes.add("tests");
          select("check:format", `${path} is formatted`);
          if (!deleted)
            for (const u of specUnits(path, policy))
              select(u, `${path} changed`);
          if (deleted || change.status === "A" || change.from)
            select(
              "chromium:tests/shards.spec.ts",
              `${path} ${deleted ? "left" : "joined"} the spec files the shards pack`,
            );
          followModule(path, deleted);
          break;
        }
        case "helper": {
          classes.add("tests");
          if (/\.tsx?$/.test(path))
            select("check:format", `${path} is formatted`);
          const before = selections;
          followModule(path, deleted);
          if (!deleted && selections === before)
            full.push({ path, reason: "no test imports or names it" });
          break;
        }
        case "module":
          if (!rule.class)
            classes.add(path.startsWith("web/") ? "product" : "tooling");
          if (/\.(?:[cm]?[jt]sx?|css)$/.test(path))
            select("check:format", `${path} is formatted`);
          if (rule.id === "script-tests" && !deleted) {
            if (inv.scripts.includes(path))
              select(`script:${path}`, `${path} changed`);
            else
              notes.push(
                `${path}: make ${policy.scriptTestRecipe} does not run it`,
              );
          }
          if (path === policy.engineWorker)
            followWorker(path, deleted, change.status);
          else followSettings(path, deleted);
          break;
        case "select":
          break;
        default:
          full.push({ path, reason: `rule ${rule.id} has no known effect` });
      }
    }
  }

  // The app's reach, as spec files.
  const allSpecs = [...new Set([...inv.chromium, ...inv.webkit])].sort(order);
  const profiles = new Map();
  const profile = (s) => {
    if (!profiles.has(s))
      profiles.set(s, specProfile(s, source, graph, app, policy));
    return profiles.get(s);
  };
  if (shellReason)
    for (const s of allSpecs)
      for (const u of specUnits(s, policy))
        select(u, `every spec: ${shellReason}`);
  else {
    if (areaReasons.size)
      for (const s of allSpecs) {
        const p = profile(s);
        for (const [area, reason] of areaReasons)
          if (p.areas.has(area))
            for (const u of specUnits(s, policy))
              select(
                u,
                `exercises area ${area} (${p.why.get(area)}): ${reason}`,
              );
        if (p.broad)
          for (const u of specUnits(s, policy))
            select(u, `${p.broad}: ${[...areaReasons.values()][0]}`);
      }
    if (openedReasons.size)
      for (const s of allSpecs) {
        const p = profile(s);
        for (const { area, opened, reason } of openedReasons.values()) {
          const how = p.broad
            ? p.broad
            : (area === null || p.areas.has(area)) && p.says(opened)
              ? area === null
                ? "opens a workshop or its relief"
                : `opens what calls it in area ${area}`
              : null;
          if (how)
            for (const u of specUnits(s, policy))
              select(u, `${how}: ${reason}`);
        }
      }
    if (broadReason)
      for (const s of allSpecs) {
        const p = profile(s);
        if (p.broad)
          for (const u of specUnits(s, policy))
            select(u, `${p.broad}: ${broadReason}`);
      }
  }
  if ([...units.keys()].some((u) => u.startsWith("webkit:")))
    oblige("webkit", "WebKit specs are selected");

  const fullPlan = full.length > 0;
  const allUnits = unitsOf(inv);
  if (classes.has("product") && policy.productInvariants)
    for (const u of policy.productInvariants.units)
      if (allUnits.includes(u)) select(u, policy.productInvariants.reason);
  if (fullPlan) {
    oblige("pre-pr", "the plan expands to the full suite");
    oblige("thumbnails", "the full suite regenerates the artwork");
    for (const u of allUnits) if (!units.has(u)) select(u, "full plan");
  }
  if (
    classes.size === 1 &&
    classes.has("durations") &&
    !fullPlan &&
    changes.length
  )
    oblige("check-durations", "only shard durations change");

  const excluded = allUnits
    .filter((u) => !units.has(u))
    .map((u) => ({ unit: u, reason: exclusionReason(u) }));
  function exclusionReason(u) {
    const [kind, name] = [
      u.slice(0, u.indexOf(":")),
      u.slice(u.indexOf(":") + 1),
    ];
    if (kind === "chromium" || kind === "webkit") {
      if (openedReasons.size && !areaReasons.size && !broadReason)
        return "neither opens nor calls what runs the changed code, and walks no catalog";
      if (!areaReasons.size && !broadReason)
        return "no change reaches the app, and the spec neither imports nor names a changed file";
      const p = profile(name);
      const areas = [...areaReasons.keys()].join(", ");
      return areas
        ? `exercises none of the areas reached (${areas}) and walks no catalog`
        : "walks no catalog and imports no changed file";
    }
    if (kind === "go") return "builds none of the changed Go packages";
    if (kind === "script") return "imports and names none of the changed files";
    return "no changed path needs it";
  }

  const ordered = (m) =>
    sorted(m.keys()).map((k) => ({ id: k, reasons: sorted(m.get(k)) }));
  const cls = fullPlan
    ? "full"
    : classes.size === 0
      ? "none"
      : classes.size === 1
        ? [...classes][0]
        : "mixed";
  return {
    class: cls,
    classes: sorted(classes),
    full: fullPlan ? { reasons: full } : null,
    capabilities: sorted(capabilities.keys()).map((name) => ({
      name,
      paths: sorted(capabilities.get(name)).slice(0, 20),
    })),
    engine,
    settings,
    raceRecord,
    selected: ordered(units).map(({ id, reasons }) => ({
      unit: id,
      reasons: reasons.slice(0, 5),
      ...(reasons.length > 5 && { more: reasons.length - 5 }),
    })),
    excluded,
    obligations: ordered(obligations).map(({ id, reasons }) => ({
      id,
      text: policy.obligations[id]?.text ?? id,
      doc: policy.obligations[id]?.doc ?? null,
      reasons: reasons.slice(0, 5),
    })),
    inventory: {
      chromium: inv.chromium.length,
      webkit: inv.webkit.length,
      go: inv.go.length,
      scripts: inv.scripts.length,
      checks: inv.checks.length,
      areas: sorted(app.areas.keys()),
      unmappedAreas: app.unmapped,
      unrunScriptTests: inv.unrun,
      makefileReadable: inv.makefileReadable,
    },
    notes,
  };
}

// The local gate in force for this kind of change (AGENTS.md,
// Verification): the route `make verify-change` takes (#880). Markdown
// alone needs no build or test, durations alone are #878's maintenance
// class, a plan that expands to the full suite runs the deliberate full
// route, and anything else runs the plan's affected checks.
export function policyInForce(changes, plan) {
  const docsOnly =
    changes.length > 0 &&
    changes.every((c) =>
      [c.path, c.from]
        .filter(Boolean)
        .every((p) => p.endsWith(".md") && !/^(?:web|public)\//.test(p)),
    );
  if (docsOnly)
    return {
      command: null,
      reason: "Markdown-only: no build, test or thumbnail reads it",
    };
  if (plan.class === "durations" && !plan.full)
    return {
      command: "make check-durations",
      reason: "durations-only maintenance (#878)",
    };
  if (plan.full)
    return {
      command: "make pre-pr",
      reason: "the plan expands to the full suite, the deliberate full route",
    };
  return {
    command: "make verify-change",
    reason: "the plan's affected checks and local evidence (#880)",
  };
}

// ---------------------------------------------------------------------------
// Git: what a plan compares.

const git = (cwd, args, input) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    input,
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: 256 * 2 ** 20,
  });
const tryGit = (cwd, args) => {
  try {
    return git(cwd, args).trim();
  } catch {
    return null;
  }
};

// The paths that differ between two trees, renames with both paths.
export function treeChanges(from, to, cwd) {
  const out = git(cwd, [
    "diff-tree",
    "-r",
    "-z",
    "-M",
    "--no-commit-id",
    "--name-status",
    from,
    to,
  ]);
  const parts = out.split("\0").filter((x, i, all) => x || i < all.length - 1);
  const changes = [];
  for (let i = 0; i < parts.length;) {
    const status = parts[i++];
    if (!status) continue;
    const s = status[0];
    if (s === "R" || s === "C") {
      const from = parts[i++];
      const path = parts[i++];
      changes.push(
        s === "R" ? { status: "R", path, from } : { status: "A", path },
      );
    } else changes.push({ status: s, path: parts[i++] });
  }
  return changes.sort((a, b) => order(a.path, b.path));
}

// The working directory's uncommitted state, by kind.
export function workingState(cwd) {
  const out = git(cwd, [
    "status",
    "--porcelain=v1",
    "-z",
    "--untracked-files=all",
  ]);
  const state = { staged: 0, unstaged: 0, untracked: 0 };
  const entries = out.split("\0");
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e) continue;
    const [x, y] = [e[0], e[1]];
    if (x === "?") state.untracked++;
    else {
      if (x !== " ") state.staged++;
      if (y !== " ") state.unstaged++;
      if (x === "R" || x === "C") i++;
    }
  }
  return state;
}

// What a plan compares, or `unsafe` with the reason no comparison can be
// trusted. `mode` is local (the working tree), commit (`head`) or ci (a
// pull request's merge commit).
export function comparison({
  cwd = process.cwd(),
  mode = "local",
  base = "origin/main",
  head = null,
  tree = () =>
    workingTree((args, env) =>
      execFileSync("git", args, { cwd, encoding: "utf8", env }),
    ),
}) {
  const shallow =
    tryGit(cwd, ["rev-parse", "--is-shallow-repository"]) === "true";
  if (mode === "ci" || mode === "merge") {
    // CI tests HEAD, the merge of a pull request's head into its base; a
    // replay plans a past merge commit (`--merge <rev>`) the same way.
    const rev = mode === "merge" ? (head ?? "HEAD") : "HEAD";
    const parents = tryGit(cwd, [
      "rev-list",
      "--parents",
      "-n",
      "1",
      rev,
    ])?.split(" ");
    if (!parents || parents.length !== 3)
      return {
        unsafe: "HEAD is not a pull request's merge of its head into its base",
        shallow,
      };
    const [commit, baseCommit, headCommit] = parents;
    const baseTree = tryGit(cwd, ["rev-parse", `${baseCommit}^{tree}`]);
    if (!baseTree)
      return { unsafe: `the base ${baseCommit} is not in this clone`, shallow };
    return {
      mode,
      shallow,
      head: headCommit,
      merge: commit,
      candidateTree: git(cwd, ["rev-parse", `${commit}^{tree}`]).trim(),
      base: {
        ref: `${rev}^1`,
        commit: baseCommit,
        mergeBase: baseCommit,
        tree: baseTree,
        moved: 0,
      },
      working: null,
    };
  }
  const baseCommit = tryGit(cwd, [
    "rev-parse",
    "--verify",
    "--quiet",
    `${base}^{commit}`,
  ]);
  if (!baseCommit)
    return {
      unsafe: `the base ${base} is not in this clone; fetch it`,
      shallow,
    };
  const headRev = head ?? "HEAD";
  const headCommit = tryGit(cwd, [
    "rev-parse",
    "--verify",
    "--quiet",
    `${headRev}^{commit}`,
  ]);
  if (!headCommit)
    return { unsafe: `${headRev} is not a commit here`, shallow };
  const mergeBase = tryGit(cwd, ["merge-base", headCommit, baseCommit]);
  if (!mergeBase)
    return {
      unsafe: shallow
        ? `no merge base of ${headRev} and ${base} in this shallow clone; fetch more history`
        : `${headRev} and ${base} share no history`,
      shallow,
    };
  const moved = Number(
    git(cwd, ["rev-list", "--count", `${mergeBase}..${baseCommit}`]).trim(),
  );
  return {
    mode: head ? "commit" : "local",
    shallow,
    head: headCommit,
    candidateTree: head
      ? git(cwd, ["rev-parse", `${headCommit}^{tree}`]).trim()
      : tree(),
    base: {
      ref: base,
      commit: baseCommit,
      mergeBase,
      tree: git(cwd, ["rev-parse", `${mergeBase}^{tree}`]).trim(),
      moved,
    },
    working: head ? null : workingState(cwd),
  };
}

// A whole plan: the comparison, the selection, and what decided it.
export function makePlan({
  cwd = process.cwd(),
  mode = "local",
  base = "origin/main",
  head = null,
  run = null,
  now = () => new Date().toISOString(),
  policy = defaultPolicy,
  tree,
} = {}) {
  const cmp = comparison({ cwd, mode, base, head, ...(tree && { tree }) });
  const header = {
    schema: planSchema,
    version: planVersion,
    ...revisions(),
    createdAt: now(),
    mode: cmp.mode ?? mode,
    run,
  };
  if (cmp.unsafe) {
    const plan = {
      ...header,
      source: null,
      base: null,
      changes: [],
      class: "full",
      classes: [],
      full: {
        reasons: [{ path: null, reason: `unsafe comparison: ${cmp.unsafe}` }],
      },
      capabilities: [],
      selected: [{ unit: "full", reasons: ["no trustworthy comparison"] }],
      excluded: [],
      obligations: [
        {
          id: "pre-pr",
          text: policy.obligations["pre-pr"].text,
          doc: policy.obligations["pre-pr"].doc,
          reasons: ["no trustworthy comparison"],
        },
      ],
      inventory: null,
      notes: [],
      additions: [],
    };
    plan.policyInForce = policyInForce([], plan);
    return plan;
  }
  const changes = treeChanges(cmp.base.tree, cmp.candidateTree, cwd);
  const source = treeSource(cmp.candidateTree, cwd);
  const core = planChanges({
    changes,
    source,
    // Its Go, its app and the race pass's record alone: in CI's partial
    // clone a blob the change replaced is fetched when it is read.
    base: () =>
      treeSource(
        cmp.base.tree,
        cwd,
        /\.go$|^web\/.*\.(?:[cm]?[jt]sx?|css)$|^index\.html$|^scripts\/go-race-exempt\.json$/,
      ),
    policy,
  });
  const plan = {
    ...header,
    source: {
      head: cmp.head,
      ...(cmp.merge && { merge: cmp.merge }),
      candidateTree: cmp.candidateTree,
      working: cmp.working,
      shallow: cmp.shallow,
    },
    base: cmp.base,
    changes,
    ...core,
    additions: [],
  };
  plan.policyInForce = policyInForce(changes, plan);
  return plan;
}

// Units a plan finally asks for: its prediction and every addition.
export function effectiveUnits(plan) {
  const out = new Set(plan.selected.map((s) => s.unit));
  for (const a of plan.additions ?? []) out.add(a.unit);
  return out;
}

const unitPattern =
  /^(?:full|(?:chromium|webkit):tests\/[^/]+\.spec\.ts|go:[\w./-]+|script:scripts\/[\w.-]+\.test\.mjs|check:(?:format|vet|typecheck|build|wasm)|local:[\w-]+)$/;

// Widens a plan without touching its prediction: the original selection
// stays as it was, and each addition records who added it and why.
export function widen(
  plan,
  { unit, reason, role, at },
  policy = defaultPolicy,
) {
  if (!unitPattern.test(unit)) throw new Error(`not a unit: ${unit}`);
  // A plausible typo would widen nothing: a unit must be one this plan
  // knows, or a local obligation the policy names.
  const known = new Set([
    "full",
    ...(plan.selected ?? []).map((s) => s.unit),
    ...(plan.excluded ?? []).map((e) => e.unit),
    ...Object.keys(policy.obligations).map((id) => `local:${id}`),
  ]);
  if (!known.has(unit))
    throw new Error(
      `${unit} is not a unit of this plan or a known local obligation`,
    );
  if (!reason) throw new Error("an addition needs --reason");
  if (!["implementer", "reviewer"].includes(role))
    throw new Error("--role is implementer or reviewer");
  return {
    ...plan,
    additions: [...(plan.additions ?? []), { unit, reason, role, at }],
  };
}

// Why a plan no longer describes this tree, or null when it still does.
export function staleness(plan, current) {
  const reasons = [];
  // A plan without its comparison cannot be checked, so it never passes.
  if (
    !plan.source?.candidateTree ||
    !plan.base?.commit ||
    !plan.base?.mergeBase
  )
    reasons.push("the plan records no comparison to check");
  if (plan.schema !== planSchema || plan.version !== planVersion)
    reasons.push(`it is not a ${planSchema} v${planVersion} plan`);
  if (plan.planner?.revision !== current.planner.revision)
    reasons.push("the planner has changed since");
  if (plan.policy?.revision !== current.policy.revision)
    reasons.push("the policy has changed since");
  if (plan.source?.candidateTree !== current.source?.candidateTree)
    reasons.push(
      `the candidate tree is ${current.source?.candidateTree?.slice(0, 12) ?? "unknown"}, not ${plan.source?.candidateTree?.slice(0, 12) ?? "unknown"}`,
    );
  if (plan.base?.mergeBase !== current.base?.mergeBase)
    reasons.push(
      `the merge base is ${current.base?.mergeBase?.slice(0, 12) ?? "unknown"}, not ${plan.base?.mergeBase?.slice(0, 12) ?? "unknown"}`,
    );
  if (plan.base?.commit !== current.base?.commit)
    reasons.push(
      `the base moved to ${current.base?.commit?.slice(0, 12) ?? "unknown"} from ${plan.base?.commit?.slice(0, 12) ?? "unknown"}`,
    );
  return reasons.length ? reasons : null;
}

// ---------------------------------------------------------------------------
// The explanation.

const short = (sha) => (sha ? sha.slice(0, 12) : "unknown");
export function explain(plan) {
  const lines = [];
  const p = (s = "") => lines.push(s);
  p(
    `Verification plan (planner ${plan.planner.version} ${plan.planner.revision}, policy ${plan.policy.version} ${plan.policy.revision})`,
  );
  const gate = plan.policyInForce;
  p(
    `Local gate: ${gate.command ? `\`${gate.command}\`` : "no build or test"} (${gate.reason}); CI runs everything.`,
  );
  if (plan.source) {
    const w = plan.source.working;
    p(
      `Candidate: tree ${short(plan.source.candidateTree)} from ${short(plan.source.head)}` +
        (w
          ? `, with ${w.staged} staged, ${w.unstaged} unstaged and ${w.untracked} untracked`
          : plan.source.merge
            ? ` merged into its base as ${short(plan.source.merge)}`
            : ""),
    );
    p(
      `Base: ${plan.base.ref} at ${short(plan.base.commit)}, merge base ${short(plan.base.mergeBase)}` +
        (plan.base.moved
          ? `; the base has moved ${plan.base.moved} commit${plan.base.moved === 1 ? "" : "s"} since, so replan after integrating it`
          : ""),
    );
    const listed = plan.changes
      .slice(0, 12)
      .map((c) =>
        c.from ? `${c.status} ${c.from} -> ${c.path}` : `${c.status} ${c.path}`,
      );
    p(
      `Changes (${plan.changes.length}): ${listed.join(", ")}${plan.changes.length > 12 ? `, and ${plan.changes.length - 12} more` : ""}`,
    );
  }
  p(
    `Class: ${plan.class}${plan.classes.length > 1 ? ` (${plan.classes.join(", ")})` : ""}`,
  );
  if (plan.full)
    for (const r of plan.full.reasons)
      p(`Full suite: ${r.path ? `${r.path} ` : ""}${r.reason}`);
  if (plan.capabilities.length) {
    const areas = plan.capabilities
      .filter((c) => c.name.startsWith("area "))
      .map((c) => c.name.slice(5));
    const packages = plan.capabilities
      .filter((c) => c.name.startsWith("Go package "))
      .map((c) => c.name.slice(11));
    const other = plan.capabilities.filter(
      (c) => !/^(?:area|Go package) /.test(c.name),
    );
    const parts = [
      ...(areas.length ? [`areas ${areas.join(", ")}`] : []),
      ...(packages.length ? [`Go packages ${packages.join(", ")}`] : []),
      ...other.map(
        (c) => `${c.name} (${c.paths[0]}${c.paths.length > 1 ? ", …" : ""})`,
      ),
    ];
    p(`Reaches: ${parts.join("; ")}`);
  }
  for (const e of (plan.engine ?? []).slice(0, 12))
    p(
      e.broad
        ? `Engine: ${e.path} reaches every page: ${e.broad}`
        : `Engine: ${e.path} is reached only through ${e.functions.join(", ")}, called by ${e.consumers.join(", ")}`,
    );
  if (plan.engine?.length > 12)
    p(`Engine: and ${plan.engine.length - 12} more files in the manifest`);
  for (const s of (plan.settings ?? []).slice(0, 12))
    p(
      s.broad
        ? `Settings: ${s.path} reaches every page: ${s.broad}`
        : `Settings: ${s.path} is used only by an open workshop or a study's print settings`,
    );
  if (plan.settings?.length > 12)
    p(`Settings: and ${plan.settings.length - 12} more files in the manifest`);
  if (plan.raceRecord && !plan.raceRecord.refused)
    p(
      `Race record: ${describeChange(plan.raceRecord)}; scripts/raceguard proves the whole record before Go runs`,
    );
  const inv = plan.inventory;
  if (inv) {
    const kinds = [
      ["chromium", "Chromium spec files", inv.chromium],
      ["webkit", "WebKit spec files", inv.webkit],
      ["go", "Go packages", inv.go],
      ["script", "script tests", inv.scripts],
    ];
    const of = (kind) =>
      plan.selected.filter((s) => s.unit.startsWith(`${kind}:`));
    p(
      `Selected: ${kinds.map(([k, name, n]) => `${of(k).length} of ${n} ${name}`).join(", ")}; checks: ${
        of("check")
          .map((s) => s.unit.slice(6))
          .join(", ") || "none"
      }`,
    );
    // Every unit of a kind is one line; a partial selection lists each.
    let listed = 0;
    for (const [k, name, n] of kinds) {
      const chosen = of(k);
      if (!chosen.length) continue;
      if (chosen.length === n) {
        p(`  all ${n} ${name}: ${chosen[0].reasons[0]}`);
        continue;
      }
      for (const s of chosen) {
        if (listed++ >= 40) continue;
        p(
          `  ${s.unit}: ${s.reasons[0]}${s.reasons.length > 1 || s.more ? ` (+${s.reasons.length - 1 + (s.more ?? 0)})` : ""}`,
        );
      }
    }
    if (listed > 40) p(`  and ${listed - 40} more in the manifest`);
    const groups = new Map();
    for (const e of plan.excluded) {
      const kind = e.unit.slice(0, e.unit.indexOf(":"));
      const k = `${kind}: ${e.reason}`;
      groups.set(k, (groups.get(k) ?? 0) + 1);
    }
    for (const [k, n] of groups) p(`Excluded ${n} ${k}`);
    if (inv.unmappedAreas.length)
      p(`Lazily loaded modules no area names: ${inv.unmappedAreas.join(", ")}`);
    if (inv.unrunScriptTests.length)
      p(`Script tests no recipe runs: ${inv.unrunScriptTests.join(", ")}`);
  }
  for (const o of plan.obligations) p(`Local: ${o.text} — ${o.reasons[0]}`);
  for (const n of plan.notes) p(`Note: ${n}`);
  for (const a of plan.additions ?? [])
    p(`Added by the ${a.role}: ${a.unit} — ${a.reason}`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// The command.

function parseArgs(argv) {
  const opts = { add: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      return argv[++i];
    };
    if (a === "--ci") opts.ci = true;
    else if (a === "--base") opts.base = value();
    else if (a === "--head") opts.head = value();
    else if (a === "--merge") opts.merge = value();
    else if (a === "--json") opts.json = value();
    else if (a === "--check") opts.check = value();
    else if (a === "--from") opts.from = value();
    else if (a === "--add") opts.add.push(value());
    else if (a === "--reason") opts.reason = value();
    else if (a === "--role") opts.role = value();
    else if (a === "--quiet") opts.quiet = true;
    else throw new Error(`unknown option ${a}`);
  }
  return opts;
}

const plansDir = () =>
  join(process.env.VERIFICATION_DIR ?? ".verification", "plans");

function main(argv, env, log) {
  const opts = parseArgs(argv);
  if (opts.ci) {
    // CI: never fails the job. A planner error is recorded in the manifest
    // as a collection problem, apart from any verification result.
    let plan;
    try {
      plan = makePlan({
        mode: "ci",
        run: {
          id: Number(env.RUN_ID) || null,
          attempt: Number(env.RUN_ATTEMPT) || null,
          event: env.EVENT ?? null,
          pr: Number(env.PR_NUMBER) || null,
        },
      });
    } catch (error) {
      plan = {
        schema: planSchema,
        version: planVersion,
        ...revisions(),
        createdAt: new Date().toISOString(),
        mode: "ci",
        run: {
          id: Number(env.RUN_ID) || null,
          attempt: Number(env.RUN_ATTEMPT) || null,
        },
        error: String(error.message).split("\n")[0],
      };
      log(`::warning::The verification plan could not be made: ${plan.error}`);
    }
    if (opts.json)
      writeFileSync(opts.json, JSON.stringify(plan, null, 2) + "\n");
    const text = plan.error
      ? `### Verification plan\n\nNo plan: ${plan.error}\n`
      : `### Verification plan\n\n\`\`\`\n${explain(plan)}\n\`\`\`\n`;
    log(text);
    if (env.GITHUB_STEP_SUMMARY)
      writeFileSync(env.GITHUB_STEP_SUMMARY, text, { flag: "a" });
    return 0;
  }
  const current = opts.merge
    ? makePlan({ mode: "merge", head: opts.merge })
    : makePlan({ base: opts.base, head: opts.head });
  if (opts.check) {
    const saved = JSON.parse(readFileSync(opts.check, "utf8"));
    const stale = staleness(saved, current);
    if (stale) {
      log(
        `Stale plan ${opts.check}:\n${stale.map((s) => `- ${s}`).join("\n")}`,
      );
      return 1;
    }
    log(`Plan ${opts.check} still describes this tree.`);
    return 0;
  }
  let plan = current;
  const file =
    opts.json ??
    (current.source
      ? join(plansDir(), `${current.source.candidateTree}.json`)
      : null);
  if (!opts.add.length && file && existsSync(file)) {
    // Planning the same comparison again keeps what was added to it.
    const saved = JSON.parse(readFileSync(file, "utf8"));
    if (!staleness(saved, current) && saved.additions?.length)
      plan = { ...current, additions: saved.additions };
  }
  if (opts.add.length) {
    // Widen the saved plan for this tree, or a fresh one.
    const from = opts.from ?? (file && existsSync(file) ? file : null);
    if (from) {
      const saved = JSON.parse(readFileSync(from, "utf8"));
      const stale = staleness(saved, current);
      if (stale)
        throw new Error(
          `${from} is stale (${stale.join("; ")}); plan again before widening it`,
        );
      plan = saved;
    }
    for (const unit of opts.add)
      plan = widen(plan, {
        unit,
        reason: opts.reason,
        role: opts.role ?? "implementer",
        at: new Date().toISOString(),
      });
  }
  if (file) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(plan, null, 2) + "\n");
  }
  if (!opts.quiet) log(explain(plan));
  if (file) log(`Manifest: ${file}`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
  try {
    process.exitCode = main(process.argv.slice(2), process.env, (s) =>
      console.log(s),
    );
  } catch (error) {
    console.error(`verify-plan: ${error.message}`);
    process.exitCode = 2;
  }
