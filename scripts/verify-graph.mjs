// The dependency graphs `make verify-plan` follows (scripts/verify-plan.mjs,
// #879): which TypeScript, JavaScript and CSS modules import which, which
// files name another file by a path literal (a spec that reads a Go test
// file, a script that reads a fixture), and which Go packages import which.
// It reads sources as text from a Git tree and never runs them. Every edge
// it cannot be sure of is kept: a spare edge selects a check too many, while
// a missing one would lose a check.
import { execFileSync, spawnSync } from "node:child_process";
import { dirname, posix } from "node:path";

// Every file a tree holds: path -> { mode, oid }. A submodule or link is
// listed with its mode, and never read.
export function treeEntries(tree, cwd = process.cwd()) {
  const out = execFileSync(
    "git",
    ["ls-tree", "-r", "-z", "--full-tree", tree],
    {
      cwd,
      encoding: "utf8",
      maxBuffer: 64 * 2 ** 20,
    },
  );
  const entries = new Map();
  for (const line of out.split("\0")) {
    if (!line) continue;
    const tab = line.indexOf("\t");
    const [mode, type, oid] = line.slice(0, tab).split(" ");
    if (type === "blob" || type === "commit")
      entries.set(line.slice(tab + 1), { mode, oid, type });
  }
  return entries;
}

// The contents of these blobs as text, by object id, in one `git cat-file
// --batch`. A missing object reads as null.
export function readBlobs(oids, cwd = process.cwd()) {
  const unique = [...new Set(oids)];
  const texts = new Map();
  if (!unique.length) return texts;
  const result = spawnSync("git", ["cat-file", "--batch"], {
    cwd,
    input: unique.join("\n") + "\n",
    maxBuffer: 512 * 2 ** 20,
  });
  if (result.status !== 0)
    throw new Error(`git cat-file failed: ${String(result.stderr).trim()}`);
  const buf = result.stdout;
  let at = 0;
  for (const oid of unique) {
    const eol = buf.indexOf(10, at);
    const header = buf.subarray(at, eol).toString("utf8");
    at = eol + 1;
    if (header.endsWith(" missing")) {
      texts.set(oid, null);
      continue;
    }
    const size = Number(header.split(" ")[2]);
    texts.set(oid, buf.subarray(at, at + size).toString("utf8"));
    at += size + 1;
  }
  return texts;
}

// Sources the graphs read: scripts, styles, markup and Go.
export const sourcePattern = /(?:\.(?:[cm]?[jt]sx?|css|html|go)|^Makefile)$/;

// A tree's files as a source: its paths, and the text of each source file.
export function treeSource(tree, cwd = process.cwd()) {
  const entries = treeEntries(tree, cwd);
  const wanted = [...entries]
    .filter(([path, e]) => e.type === "blob" && sourcePattern.test(path))
    .map(([path, e]) => [path, e.oid]);
  const blobs = readBlobs(
    wanted.map(([, oid]) => oid),
    cwd,
  );
  const texts = new Map(wanted.map(([path, oid]) => [path, blobs.get(oid)]));
  return {
    tree,
    paths: [...entries.keys()].sort(),
    has: (path) => entries.has(path),
    read: (path) => texts.get(path) ?? null,
  };
}

// A source from a map of path -> text, for tests.
export function memorySource(files) {
  const paths = Object.keys(files).sort();
  return {
    tree: null,
    paths,
    has: (path) => Object.hasOwn(files, path),
    read: (path) => (Object.hasOwn(files, path) ? files[path] : null),
  };
}

const resolvable = [
  "",
  ".ts",
  ".tsx",
  ".mts",
  ".js",
  ".mjs",
  ".jsx",
  ".css",
  ".json",
  "/index.ts",
  "/index.tsx",
  "/index.js",
  "/index.mjs",
];

// The repository path a relative or root-absolute specifier names, with
// `found` false when no file of the tree matches. Packages resolve to null.
export function resolveSpecifier(from, specifier, has) {
  const bare = specifier.replace(/[?#].*$/, "");
  let base;
  if (bare.startsWith("./") || bare.startsWith("../"))
    base = posix.normalize(posix.join(dirname(from), bare));
  else if (bare.startsWith("/")) base = bare.slice(1);
  else return null;
  if (base.startsWith("../")) return { path: base, found: false };
  const tries = resolvable.map((suffix) => base + suffix);
  // TypeScript lets a specifier name the emitted .js of a .ts file.
  const js = /\.(m?)js$/.exec(base);
  if (js)
    tries.push(
      base.replace(/\.m?js$/, `.${js[1]}ts`),
      base.replace(/\.m?js$/, ".tsx"),
    );
  const path = tries.find((p) => has(p));
  return path ? { path, found: true } : { path: base, found: false };
}

// A glob of `import.meta.glob` as a pattern over repository paths, or null
// for one it cannot read (an unclosed or nested brace, a negation).
export function globPattern(from, glob) {
  if (glob.startsWith("!")) return null;
  const base = glob.startsWith("/")
    ? glob.slice(1)
    : posix.normalize(posix.join(dirname(from), glob));
  let re = "";
  for (let i = 0; i < base.length; i++) {
    const c = base[i];
    if (c === "*" && base[i + 1] === "*") {
      re += ".*";
      i++;
      if (base[i + 1] === "/") i++;
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else if (c === "{") {
      const end = base.indexOf("}", i);
      if (end === -1 || base.slice(i + 1, end).includes("{")) return null;
      re += `(?:${base
        .slice(i + 1, end)
        .split(",")
        .map((s) => s.replace(/[.+^$()|[\]\\]/g, "\\$&"))
        .join("|")})`;
      i = end;
    } else re += c.replace(/[.+^$()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

// The imports a script or style names, each with its kind:
// - static: an import or re-export whose values run with the importer, a
//   worker or asset named through `new URL(..., import.meta.url)`, or an
//   `import.meta.glob`;
// - dynamic: `import("...")`, loaded when the code asks for it;
// - type: erased at build, so it reaches the type check and nothing else.
export function scriptImports(text) {
  const found = [];
  const add = (specifier, kind) => found.push({ specifier, kind });
  for (const m of text.matchAll(
    /(?:^|[\n;}])\s*(import|export)\s+(type\s+)?([^;"'`]*?)\s*from\s*["']([^"']+)["']/g,
  )) {
    const [, , type, clause, specifier] = m;
    // `import { type A, b }` still imports b's module at run time; only a
    // clause of types alone is erased.
    const allTypes =
      Boolean(type) ||
      (/^\{[\s\S]*\}$/.test(clause.trim()) &&
        clause
          .trim()
          .slice(1, -1)
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .every((s) => s.startsWith("type ")));
    add(specifier, allTypes ? "type" : "static");
  }
  for (const m of text.matchAll(/(?:^|[\n;}])\s*import\s*["']([^"']+)["']/g))
    add(m[1], "static");
  for (const m of text.matchAll(
    /\bimport\(\s*["'`]([^"'`$]+)["'`]\s*\)(\s*\.\s*([A-Za-z_$][\w$]*))?/g,
  )) {
    // import("./x").Name in a type position names a type; anything else
    // loads the module.
    const member = m[3];
    add(
      m[1],
      member && !["then", "catch", "finally"].includes(member)
        ? "type"
        : "dynamic",
    );
  }
  for (const m of text.matchAll(
    /new\s+URL\(\s*["'`]([^"'`$]+)["'`]\s*,\s*import\.meta\.url\s*\)/g,
  ))
    add(m[1], "static");
  for (const m of text.matchAll(
    /import\.meta\.glob(?:<[^>]*>)?\(\s*(\[[^\]]*\]|["'`][^"'`]+["'`])/g,
  ))
    for (const g of m[1].matchAll(/["'`]([^"'`]+)["'`]/g))
      found.push({ glob: g[1], kind: "static" });
  return found;
}

// A stylesheet's imports and the assets it names.
export function styleImports(text) {
  const found = [];
  for (const m of text.matchAll(
    /@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?/g,
  ))
    found.push({ specifier: m[1], kind: "static" });
  for (const m of text.matchAll(/url\(\s*["']?([^"')\s]+)["']?\s*\)/g))
    if (!/^(?:data:|https?:|#)/.test(m[1]))
      found.push({ specifier: m[1], kind: "static" });
  return found;
}

// Markup's scripts and styles, as Vite reads index.html.
export function markupImports(text) {
  const found = [];
  for (const m of text.matchAll(/\b(?:src|href)\s*=\s*["']([^"']+)["']/g))
    if (/^\.{0,2}\//.test(m[1]) && /\.(?:[cm]?[jt]sx?|css)$/.test(m[1]))
      found.push({ specifier: m[1], kind: "static" });
  return found;
}

// The repository paths a script names in string literals, such as a spec
// reading `engine/fielderror_test.go` or listing `web/${dir}`. A literal
// starting with ./ or ../ is relative to the file; any other is relative to
// the repository, where the tests and scripts run. A literal cut off by
// `${` names the directory before it. Each is a path or, ending in "/", a
// directory prefix. A literal must name a directory under one of `roots`.
export function pathLiterals(text, roots, from = "") {
  const out = new Set();
  const root = new RegExp(
    `^((?:${roots.map((r) => r.replace(/[.]/g, "\\.")).join("|")})/[^\\s"'\`$]*)`,
  );
  for (const m of text.matchAll(/(["'`])((?:(?!\1)[^\\\n]|\\.)*)\1/g)) {
    const template = m[1] === "`" && m[2].includes("${");
    let literal = m[1] === "`" ? m[2].split("${")[0] : m[2];
    if (template) literal = literal.slice(0, literal.lastIndexOf("/") + 1);
    // A root-absolute path, as Vite's dev server takes it.
    literal = literal.replace(/[?#].*$/, "");
    if (/^\/[^/]/.test(literal)) literal = literal.slice(1);
    else if (/^\.{1,2}\//.test(literal)) {
      const joined = posix.normalize(posix.join(dirname(from), literal));
      if (joined.startsWith("../")) continue;
      literal =
        literal.endsWith("/") && !joined.endsWith("/") ? `${joined}/` : joined;
    }
    const r = root.exec(literal);
    if (r) out.add(r[1]);
  }
  return out;
}

// A Go file's package clause and the module's packages it imports.
export function goImports(text, module) {
  const pkg = /^\s*package\s+(\w+)/m.exec(text)?.[1] ?? null;
  const imports = new Set();
  const take = (spec) => {
    if (spec === module) imports.add("");
    else if (spec.startsWith(`${module}/`))
      imports.add(spec.slice(module.length + 1));
  };
  for (const m of text.matchAll(/^\s*import\s+(?:[\w.]+\s+)?"([^"]+)"/gm))
    take(m[1]);
  for (const m of text.matchAll(/^\s*import\s*\(([\s\S]*?)^\s*\)/gm))
    for (const s of m[1].matchAll(/^\s*(?:[\w.]+\s+)?"([^"]+)"/gm)) take(s[1]);
  return { pkg, imports };
}

const scriptFile = /\.(?:[cm]?[jt]sx?)$/;

// The whole graph of a source: modules with their edges by kind, the path
// literals of tests and scripts, and Go packages with their imports and
// test imports. `roots` are the top-level names a path literal may start
// with.
export function buildGraph(source, { roots, goModule }) {
  const modules = new Map();
  const literals = new Map();
  const unresolved = [];
  // Imports the graph cannot follow: a change anywhere might reach them.
  const uncertain = [];
  const edge = (from, to, kind) => {
    const m = modules.get(from);
    m[kind].add(to);
  };
  for (const path of source.paths) {
    if (!/\.(?:[cm]?[jt]sx?|css|html)$/.test(path)) continue;
    const text = source.read(path);
    if (text === null) continue;
    modules.set(path, {
      static: new Set(),
      dynamic: new Set(),
      type: new Set(),
    });
    const found = path.endsWith(".css")
      ? styleImports(text)
      : path.endsWith(".html")
        ? markupImports(text)
        : scriptImports(text);
    for (const f of found) {
      if (f.glob) {
        // Only Vite reads import.meta.glob: in the app's sources. Elsewhere
        // it is text, such as a test's fixture.
        if (!path.startsWith("web/")) continue;
        const re = globPattern(path, f.glob);
        if (!re) {
          uncertain.push({ from: path, glob: f.glob });
          continue;
        }
        const hits = source.paths.filter((p) => re.test(p));
        for (const hit of hits) edge(path, hit, f.kind);
        // A glob that matches nothing yet still names where files would
        // be added.
        if (!hits.length) unresolved.push({ from: path, glob: f.glob });
        continue;
      }
      const r = resolveSpecifier(path, f.specifier, source.has);
      if (!r) continue;
      if (r.found) edge(path, r.path, f.kind);
      else unresolved.push({ from: path, path: r.path, kind: f.kind });
    }
    if (scriptFile.test(path) && /^(?:tests|scripts)\//.test(path)) {
      const named = pathLiterals(text, roots, path);
      if (named.size) literals.set(path, named);
    }
  }

  // Go's packages, as `go list ./...` finds them: it skips testdata, "_"
  // and "." directories and every nested module (the guard's fixtures,
  // #888), none of which is a package of this module.
  const nested = source.paths
    .filter((p) => p !== "go.mod" && p.endsWith("/go.mod"))
    .map((p) => posix.dirname(p) + "/");
  const goPackageFile = (path) =>
    !path
      .split("/")
      .slice(0, -1)
      .some(
        (d) => d === "testdata" || d.startsWith("_") || d.startsWith("."),
      ) && !nested.some((dir) => path.startsWith(dir));
  const go = new Map();
  for (const path of source.paths) {
    if (!path.endsWith(".go") || !goPackageFile(path)) continue;
    const text = source.read(path);
    if (text === null) continue;
    const dir = posix.dirname(path) === "." ? "" : posix.dirname(path);
    if (!go.has(dir))
      go.set(dir, {
        files: [],
        testFiles: [],
        imports: new Set(),
        testImports: new Set(),
        names: new Set(),
      });
    const p = go.get(dir);
    const { pkg, imports } = goImports(text, goModule);
    const test = path.endsWith("_test.go");
    (test ? p.testFiles : p.files).push(path);
    if (pkg) p.names.add(pkg);
    for (const i of imports) (test ? p.testImports : p.imports).add(i);
  }

  // Reverse edges, by kind.
  const importers = new Map();
  for (const [from, m] of modules)
    for (const kind of ["static", "dynamic", "type"])
      for (const to of m[kind]) {
        if (!importers.has(to))
          importers.set(to, {
            static: new Set(),
            dynamic: new Set(),
            type: new Set(),
          });
        importers.get(to)[kind].add(from);
      }
  return { modules, importers, literals, unresolved, uncertain, go };
}

// The modules a start reaches along these kinds of edge, itself included.
export function closure(graph, starts, kinds = ["static"]) {
  const seen = new Set();
  const stack = [...starts];
  while (stack.length) {
    const path = stack.pop();
    if (seen.has(path)) continue;
    seen.add(path);
    const m = graph.modules.get(path);
    if (!m) continue;
    for (const kind of kinds) for (const to of m[kind]) stack.push(to);
  }
  return seen;
}

// Everything that imports a module, directly or through others, along
// these kinds of edge, with the chain that reaches each: consumer ->
// the module it imports on the way.
export function consumers(graph, start, kinds = ["static", "dynamic", "type"]) {
  const via = new Map([[start, null]]);
  const queue = [start];
  while (queue.length) {
    const path = queue.shift();
    const r = graph.importers.get(path);
    if (!r) continue;
    for (const kind of kinds)
      for (const from of [...r[kind]].sort())
        if (!via.has(from)) {
          via.set(from, path);
          queue.push(from);
        }
  }
  via.delete(start);
  return via;
}

// Go packages whose tests build `start`: every package whose own or test
// imports reach it through non-test imports, and itself.
export function goDependents(graph, start) {
  const reaches = new Map();
  const reach = (dir, seen = new Set()) => {
    if (reaches.has(dir)) return reaches.get(dir);
    if (seen.has(dir)) return new Set();
    seen.add(dir);
    const p = graph.go.get(dir);
    const out = new Set([dir]);
    if (p)
      for (const i of p.imports) for (const r of reach(i, seen)) out.add(r);
    reaches.set(dir, out);
    return out;
  };
  const out = new Set();
  for (const [dir, p] of graph.go) {
    if (dir === start) {
      out.add(dir);
      continue;
    }
    for (const i of [...p.imports, ...p.testImports])
      if (reach(i).has(start)) {
        out.add(dir);
        break;
      }
  }
  return out;
}

// The Go packages a package's non-test build includes, itself too.
export function goClosure(graph, start) {
  const seen = new Set();
  const stack = [start];
  while (stack.length) {
    const dir = stack.pop();
    if (seen.has(dir)) continue;
    seen.add(dir);
    for (const i of graph.go.get(dir)?.imports ?? []) stack.push(i);
  }
  return seen;
}
