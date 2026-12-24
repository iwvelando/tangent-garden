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

// Sources the graphs read: scripts, styles, markup and Go; and the race
// pass's record, whose changes the planner reads (scripts/race-record.mjs).
export const sourcePattern =
  /(?:\.(?:[cm]?[jt]sx?|css|html|go)|^Makefile|^scripts\/go-race-exempt\.json)$/;

// A tree's files as a source: its paths, and the text of each source file
// whose path matches.
export function treeSource(tree, cwd = process.cwd(), pattern = sourcePattern) {
  const entries = treeEntries(tree, cwd);
  const wanted = [...entries]
    .filter(([path, e]) => e.type === "blob" && pattern.test(path))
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
//   `import.meta.glob`; and an `import("...")` that runs as its module loads
//   (`runsAtLoad`, #939);
// - dynamic: any other `import("...")`, loaded when the code asks for it;
// - type: erased at build, so it reaches the type check and nothing else.
export function scriptImports(text) {
  const found = [];
  const add = (specifier, kind, at) => found.push({ specifier, kind, at });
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
    add(specifier, allTypes ? "type" : "static", m.index);
  }
  for (const m of text.matchAll(/(?:^|[\n;}])\s*import\s*["']([^"']+)["']/g))
    add(m[1], "static", m.index);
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
        : runsAtLoad(text, m.index)
          ? "static"
          : "dynamic",
      m.index,
    );
  }
  for (const m of text.matchAll(
    /new\s+URL\(\s*["'`]([^"'`$]+)["'`]\s*,\s*import\.meta\.url\s*\)/g,
  ))
    add(m[1], "static", m.index);
  for (const m of text.matchAll(
    /import\.meta\.glob(?:<[^>]*>)?\(\s*(\[[^\]]*\]|["'`][^"'`]+["'`])/g,
  ))
    for (const g of m[1].matchAll(/["'`]([^"'`]+)["'`]/g))
      found.push({ glob: g[1], kind: "static", at: m.index });
  // In the order the text names them, which is the order they load.
  return found.sort((a, b) => a.at - b.at).map(({ at: _, ...rest }) => rest);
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
  for (const m of text.matchAll(/^\s*import\s+(?:[^\s"(]+\s+)?"([^"]+)"/gm))
    take(m[1]);
  for (const m of text.matchAll(/^\s*import\s*\(([\s\S]*?)^\s*\)/gm))
    for (const s of m[1].matchAll(/^\s*(?:[^\s"]+\s+)?"([^"]+)"/gm)) take(s[1]);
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

// The modules a start loads, in the order they run: each after those it
// imports, as their imports are written.
export function loadOrder(graph, start) {
  const seen = new Set();
  const order = [];
  const visit = (path) => {
    if (seen.has(path)) return;
    seen.add(path);
    for (const to of graph.modules.get(path)?.static ?? []) visit(to);
    order.push(path);
  };
  visit(start);
  return order;
}

// Everything that imports a module, directly or through others, along
// these kinds of edge, with the chain that reaches each: consumer ->
// the module it imports on the way. The modules in `stops` are reached, and
// what imports them is not.
export function consumers(
  graph,
  start,
  kinds = ["static", "dynamic", "type"],
  stops = new Set(),
) {
  const via = new Map([[start, null]]);
  const queue = [start];
  while (queue.length) {
    const path = queue.shift();
    if (stops.has(path) && path !== start) continue;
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

// ---------------------------------------------------------------------------
// Go's declarations (#918): what each one names, so a changed file can be
// followed to the functions whose results it can alter, not only to the
// packages that import it.

const goLiterals =
  /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:[^"\\\n]|\\.)*"|`[^`]*`|'(?:[^'\\\n]|\\.)+'/g;
const blank = (text) => text.replace(/[^\n]/g, " ");
// A Go identifier: any letters, not only ASCII's, which \w and \b know alone.
const letter = "[\\p{L}\\p{Nd}_]";
const name = `[\\p{L}_]${letter}*`;
const names = `${name}(?:\\s*,\\s*${name})*`;
const go = (pattern, flags = "") => new RegExp(pattern, `u${flags}`);
// The same text with every comment, string and rune blanked, and its length,
// its lines and a literal's quotes kept.
const blankGo = (text) =>
  text.replace(goLiterals, (m) =>
    m.startsWith("/") ? blank(m) : m[0] + blank(m.slice(1, -1)) + m.at(-1),
  );
// The same with comments alone blanked, directives such as //go:build kept.
const codeGo = (text) =>
  text.replace(goLiterals, (m) =>
    /^\/[/*]/.test(m) && !m.startsWith("//go:") ? blank(m) : m,
  );
// The text with everything below its outermost brackets blanked.
function outermost(text) {
  let depth = 0,
    out = "";
  for (const c of text) {
    if (/[)}\]]/.test(c)) depth--;
    out += depth > 0 && c !== "\n" ? " " : c;
    if (/[({[]/.test(c)) depth++;
  }
  return out;
}

// A Go file's top-level declarations, found by their brackets, not by its
// layout: each with its kind, the names it declares (a group's together),
// a method's receiver type, its code with comments blanked (`code`) and
// with strings blanked too (`text`). `header` is the code outside them, the
// package clause, constraints and imports. `problem` says why the file
// cannot be followed.
export function goDeclarations(source) {
  const text = blankGo(source);
  const code = codeGo(source);
  if (/^\s*\/\/go:linkname\b/m.test(source))
    return { decls: [], header: "", problem: "a //go:linkname directive" };
  const starts = [];
  let depth = 0;
  for (const m of text.matchAll(
    go(
      `[({[]|[)}\\]]|(?<=^|\\n|;)[ \\t]*(?:func|type|var|const|import)(?!${letter})`,
      "g",
    ),
  )) {
    if (/^[({[]$/.test(m[0])) depth++;
    else if (/^[)}\]]$/.test(m[0])) depth--;
    else if (depth === 0) starts.push(m.index);
    if (depth < 0) break;
  }
  if (depth !== 0)
    return { decls: [], header: "", problem: "unbalanced brackets" };
  const decls = [];
  let header = code.slice(0, starts[0] ?? code.length).trim();
  for (const [i, at] of starts.entries()) {
    const end = starts[i + 1] ?? text.length;
    const part = text.slice(at, end).trim();
    const kind = /^\w+/.exec(part)[0];
    if (kind === "import") {
      header += `\n${code.slice(at, end).trim()}`;
      continue;
    }
    const d = { kind, names: [], recv: null, text: part };
    d.code = code.slice(at, end).trim();
    // A line that ends in an operator goes on, as Go reads it: a function
    // type or literal on the next is part of the same declaration. A dot
    // there ends a number (1.), since no function follows a selector's.
    const last = decls.at(-1);
    if (last && /[-=,+*/%&|^<>!:]$/.test(text.slice(0, at).trimEnd())) {
      last.text += `\n${part}`;
      last.code += `\n${d.code}`;
      continue;
    }
    if (kind === "func") {
      const method = go(
        `^func\\s*\\(([^)]*[^)\\s])\\s*\\)\\s*(${name})\\s*\\(`,
      ).exec(part);
      const own =
        method?.[2] ?? go(`^func\\s+(${name})\\s*[[(]`).exec(part)?.[1];
      if (own) d.names.push(own);
      if (method) {
        d.recv = go(`(${name})\\s*(?:\\[[^\\]]*\\]\\s*)?$`).exec(
          method[1],
        )?.[1];
        if (!d.recv) d.names = [];
      }
    } else {
      const group = /^\w+\s*\(([\s\S]*)\)\s*;?$/.exec(part);
      const lists = group
        ? outermost(group[1]).matchAll(go(`(?:^|[\\n;])\\s*(${names})`, "g"))
        : part.matchAll(go(`^\\w+\\s+(${names})`, "g"));
      for (const m of lists) d.names.push(...m[1].split(/\s*,\s*/));
    }
    if (!d.names.length)
      return { decls: [], header: "", problem: "a declaration it cannot name" };
    decls.push(d);
  }
  return { decls, header, problem: null };
}

// The module packages a Go file imports, by the name its code uses.
function goImportNames(text, goModule, packageName) {
  const imported = new Map();
  let dot = false;
  for (const m of text.matchAll(
    new RegExp(`([^\\s"(;]+)?[ \\t]*"${goModule}/([^"\\n]+)"`, "g"),
  )) {
    const alias = m[1] === "import" ? undefined : m[1];
    if (alias === ".") dot = true;
    imported.set(alias ?? packageName(m[2]), m[2]);
  }
  return { names: imported, dot };
}

// Every declaration a program is built from, and what each names. `entry`
// is the program's package, and `goModule` the module's name.
export function goProgram(source, graph, { entry, goModule }) {
  const packageName = (dir) =>
    [...(graph.go.get(dir)?.names ?? [])].find((n) => !n.endsWith("_test")) ??
    posix.basename(dir);
  const files = new Map(); // path -> { decls, header }
  const problems = new Map(); // path -> why it cannot be followed
  const byName = new Map(); // "<package> <name>" -> declarations
  const methods = new Map(); // "<package> <type>" -> its methods
  const put = (map, key, d) => {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(d);
  };
  for (const dir of goClosure(graph, entry))
    for (const path of graph.go.get(dir)?.files ?? []) {
      const text = source.read(path);
      const { decls, header, problem } = goDeclarations(text);
      const imports = goImportNames(text, goModule, packageName);
      files.set(path, { decls, header });
      if (problem ?? imports.dot)
        problems.set(path, problem ?? "a dot import of this module");
      for (const d of decls) {
        Object.assign(d, { path, dir, imports: imports.names });
        for (const n of d.names)
          if (d.recv) put(methods, `${dir} ${d.recv}`, d);
          else put(byName, `${dir} ${n}`, d);
      }
    }
  // What a declaration names: the package's own declarations by any use of
  // the name (a local variable or a field of the same name counts too), and
  // another package's through its import.
  for (const { decls } of files.values())
    for (const d of decls) {
      d.words = new Set(d.text.match(go(name, "g")));
      d.uses = new Set();
      for (const w of d.words)
        for (const x of byName.get(`${d.dir} ${w}`) ?? []) d.uses.add(x);
      for (const m of d.text.matchAll(
        go(`(?<!${letter})(${name})\\s*\\.\\s*(${name})`, "g"),
      )) {
        const from = d.imports.get(m[1]);
        if (from !== undefined)
          for (const x of byName.get(`${from} ${m[2]}`) ?? []) d.uses.add(x);
      }
    }
  return { files, problems, byName, methods };
}

// Every declaration that can run or be read from these, themselves
// included. A method joins when its type is reached and anything reached
// uses its name, in a call through an interface too, or when it is
// exported, since the standard library may call it on a value it is handed.
// `skip(from, to)` leaves an edge out.
export function goReaches(program, starts, skip = () => false) {
  const seen = new Set(starts);
  const stack = [...starts];
  const words = new Set();
  const waiting = new Map(); // method name -> methods of reached types
  const add = (d) => {
    if (seen.has(d)) return;
    seen.add(d);
    stack.push(d);
  };
  while (stack.length) {
    const d = stack.pop();
    for (const x of d.uses) if (!skip(d, x)) add(x);
    if (d.kind === "type")
      for (const n of d.names)
        for (const m of program.methods.get(`${d.dir} ${n}`) ?? []) {
          const [own] = m.names;
          if (/^\p{Lu}/u.test(own) || words.has(own)) add(m);
          else {
            if (!waiting.has(own)) waiting.set(own, []);
            waiting.get(own).push(m);
          }
        }
    for (const w of d.words)
      if (!words.has(w)) {
        words.add(w);
        for (const m of waiting.get(w) ?? []) add(m);
      }
  }
  return seen;
}

// ---------------------------------------------------------------------------
// A TypeScript module's load (#924): whether loading it only builds data, so
// that nothing in it runs until another module calls it.

// The source with comments, strings and patterns blanked, at the same length,
// and with comments alone blanked (`code`). A template becomes brackets
// around the code it holds, since that runs where the template does.
// `problem` says why the text cannot be read; JSX is not.
// `open` reads the start of a text, whose brackets may still be open.
export function blankScript(source, { open = false } = {}) {
  const out = [...source];
  const code = [...source];
  const wipe = (list, from, to) => {
    for (let i = from; i < to; i++) if (list[i] !== "\n") list[i] = " ";
  };
  const templates = []; // the depth each open template's code began at
  let depth = 0,
    last = "", // the last character that is no space or comment
    i = 0;
  const lastWord = (at) => /[\w$]+$/.exec(out.slice(0, at).join(""))?.[0];
  // Reads a template's text from `i` to its end or the code it holds next.
  const template = () => {
    const from = i;
    while (i < source.length) {
      if (source[i] === "\\") i += 2;
      else if (source[i] === "`") {
        wipe(out, from, i);
        out[i++] = ")";
        last = ")";
        return true;
      } else if (source.startsWith("${", i)) {
        wipe(out, from, i);
        out[i] = ",";
        out[i + 1] = "(";
        i += 2;
        templates.push(++depth);
        last = "(";
        return true;
      } else i++;
    }
    return false;
  };
  while (i < source.length) {
    const c = source[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (source.startsWith("//", i) || source.startsWith("/*", i)) {
      const line = source[i + 1] === "/";
      const end = source.indexOf(line ? "\n" : "*/", i + 2);
      const to = end === -1 ? source.length : line ? end : end + 2;
      if (end === -1 && !line) return { problem: "an unclosed comment" };
      wipe(out, i, to);
      wipe(code, i, to);
      i = to;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < source.length && source[j] !== c && source[j] !== "\n")
        j += source[j] === "\\" ? 2 : 1;
      if (source[j] !== c) return { problem: "a string it cannot read" };
      wipe(out, i + 1, j);
      last = c;
      i = j + 1;
      continue;
    }
    if (c === "`") {
      out[i++] = "(";
      if (!template()) return { problem: "an unclosed template" };
      continue;
    }
    if (c === "/") {
      // After a value's own !, as after the value, it divides.
      let end = i;
      if (last === "!") {
        end = out.lastIndexOf("!", i - 1);
        while (end > 0 && /\s/.test(out[end - 1])) end--;
      }
      const before = last === "!" ? (out[end - 1] ?? "") : last;
      const after = /[\w$)\]"']/.test(before)
        ? /[\w$]/.test(before) &&
          /^(?:return|typeof|case|in|of|delete|void|throw|new|else|do|instanceof|await|yield)$/.test(
            lastWord(end) ?? "",
          )
        : true;
      if (last === "}") return { problem: "a slash after a brace" };
      if (after) {
        let j = i + 1,
          set = false;
        for (; j < source.length && source[j] !== "\n"; j++) {
          if (source[j] === "\\") j++;
          else if (source[j] === "[") set = true;
          else if (source[j] === "]") set = false;
          else if (source[j] === "/" && !set) break;
        }
        if (source[j] !== "/") return { problem: "a pattern it cannot read" };
        while (/[a-z]/.test(source[j + 1] ?? "")) j++;
        wipe(out, i, j + 1);
        out[i] = '"';
        out[j] = '"';
        last = '"';
        i = j + 1;
        continue;
      }
    }
    if (/[({[]/.test(c)) depth++;
    if (/[)}\]]/.test(c)) {
      if (c === "}" && templates.at(-1) === depth) {
        templates.pop();
        depth--;
        out[i++] = ")";
        if (!template()) return { problem: "an unclosed template" };
        continue;
      }
      if (--depth < 0) return { problem: "unbalanced brackets" };
    }
    last = c;
    i++;
  }
  if (depth !== 0 && !open) return { problem: "unbalanced brackets" };
  return { text: out.join(""), code: code.join(""), problem: null };
}

// Where the bracket group opening at `at` ends, past its last bracket.
function groupEnd(text, at) {
  let depth = 0;
  for (let i = at; i < text.length; i++) {
    if (/[({[]/.test(text[i])) depth++;
    else if (/[)}\]]/.test(text[i]) && --depth === 0) return i + 1;
  }
  return -1;
}
const skipSpace = (text, i) => {
  while (i < text.length && /\s/.test(text[i])) i++;
  return i;
};

// Where a type alias ends, or null when a line break in it could end it
// sooner, with code after it.
function typeEnd(text, at) {
  let last = "=";
  for (let i = at; i < text.length;) {
    if (text[i] === ";") return i + 1;
    if (/\s/.test(text[i])) {
      const next = skipSpace(text, i);
      if (
        text.slice(i, next).includes("\n") &&
        !/(?:=>|[=|&?:<,])$/.test(last) &&
        !/^(?:[|&?:=>,;)}\]]|extends\b)/.test(text.slice(next, next + 8))
      )
        return null;
      i = next;
      continue;
    }
    const end = /[({[]/.test(text[i]) ? groupEnd(text, i) : i + 1;
    if (end === -1) return null;
    last = (last + text.slice(i, end)).slice(-2);
    i = end;
  }
  return null;
}

// Where a function's declaration ends: past its body, or past the ; of an
// overload. The braces of a type it returns are told from its body's by what
// comes before them.
function functionEnd(text, at) {
  let i = at;
  if (text[i] === "<") {
    for (let depth = 0; i < text.length; i++) {
      if (text[i] === "(") return null;
      if (text[i] === "<") depth++;
      if (text[i] === ">" && text[i - 1] !== "=" && --depth === 0) break;
    }
    i = skipSpace(text, i + 1);
  }
  if (text[i] !== "(") return null;
  i = skipSpace(text, groupEnd(text, i));
  if (text[i] === "{") return groupEnd(text, i);
  if (text[i] !== ":") return null;
  for (; i < text.length; i++) {
    if (text[i] === ";") return i + 1;
    if (!/[({[]/.test(text[i])) continue;
    const end = groupEnd(text, i);
    if (
      text[i] === "{" &&
      !/(?:=>|[:|&,<?]|\b(?:is|extends|keyof|readonly))$/.test(
        text.slice(at, i).trimEnd(),
      )
    )
      return end;
    i = end - 1;
  }
  return null;
}

// Why an initializer runs code as its module loads, or null when it only
// builds data. The bodies of functions it makes are left out: nothing calls
// them there. `calls` names the functions it may call and `known` the names
// it may read: what the browser holds, or a module that read it, differs from
// page to page, so only some visits would show a fault. `code` is the same
// with its strings.
function runsCode(expression, { calls, known, code }) {
  let text = expression;
  // A conversion or a loop runs these.
  const hook =
    /(?<![\w$.])["']?(toString|valueOf|toJSON|__proto__)["']?\s*[:,}]/.exec(
      code,
    );
  if (hook) return `it gives something a ${hook[1]}`;
  if (/["'][^"'\n]*\\[^"'\n]*["']\s*:/.test(code))
    return "it has a key it cannot read";
  for (
    let at = text.indexOf("=>");
    at !== -1;
    at = text.indexOf("=>", at + 2)
  ) {
    const from = skipSpace(text, at + 2);
    const start = parametersStart(text, at);
    if (typesFunction(text, start)) return "it names a function's type";
    let to = from,
      choices = 0; // the choices open in its body, whose : is not its end
    if (text[from] === "{") to = groupEnd(text, from);
    else
      while (to < text.length && !/[,;)}\]]/.test(text[to])) {
        if (/^\?(?![.?])/.test(text.slice(to, to + 2)) && text[to - 1] !== "?")
          choices++;
        else if (text[to] === ":" && --choices < 0) break;
        const next = /[({[]/.test(text[to])
          ? groupEnd(text, to)
          : /\s/.test(text[to])
            ? skipSpace(text, to)
            : to + 1;
        // A line that can start a statement does, with no semicolon before.
        if (
          text.slice(to, next).trim() === "" &&
          text.slice(to, next).includes("\n") &&
          /[\w$)\]}"']/.test(text[to - 1]) &&
          /^(?!(?:in|instanceof|as|satisfies)\b)(?:[\w$"'{]|\+\+|--)/.test(
            text.slice(next, next + 12),
          )
        )
          return "it cannot tell the line after a function from its body";
        to = next;
      }
    // Its parameters go with its body: their defaults run in a call.
    text =
      text.slice(0, start) +
      blank(text.slice(start, at)) +
      text.slice(at, from) +
      blank(text.slice(from, to)) +
      text.slice(to);
  }
  if (/[{,]\s*\[[^\]]*\]\s*:/.test(text)) return "it has a key it works out";
  const word =
    /(?<![\w$.])(?:function|class|delete|await|yield|import|throw|debugger)\b/.exec(
      text,
    );
  if (word) return `it uses ${word[0]}`;
  if (/\+\+|--|<<=|>>=|(?<![=!<>])=(?![=>])/.test(text))
    return "it assigns something";
  const make = /\bnew\s+(?!(?:Set|Map|WeakMap|WeakSet)\b)([\w$.]*)/.exec(text);
  if (make) return `it makes a ${make[1] || "value"}`;
  for (const m of text.matchAll(/\(/g)) {
    const before = text.slice(0, m.index).trimEnd();
    if (/\bnew\s+(?:Set|Map|WeakMap|WeakSet)(?:<[^()]*>)?$/.test(before))
      continue;
    const callee = /[\w$]+(?:\s*\??\.\s*[\w$]+)*$/.exec(before)?.[0];
    if (callee) {
      if (/^(?:typeof|in|of|void|as|satisfies)$/.test(callee)) continue;
      const name = callee.replace(/\s/g, "");
      if (!calls.has(name)) return `it calls ${name}`;
    } else if (/[)\]}"'>!.]$/.test(before) && !before.endsWith("=>"))
      return "it calls what an expression gives";
  }
  for (const m of text.matchAll(/(?<![\w$]|(?<!\.\.)\.)[A-Za-z_$][\w$]*/g)) {
    const [before, after] = [
      text.slice(0, m.index).trimEnd(),
      text.slice(m.index + m[0].length).trimStart(),
    ];
    // A key of an object.
    if (/[{,]$/.test(before) && /^:/.test(after)) continue;
    if (!known.has(m[0]) && !(calls.has(m[0]) && after.startsWith("(")))
      return `it reads ${m[0]}`;
  }
  return null;
}

// Whether the parameters starting at `at` are of a function's type, which
// ends where a function's body would not: after "as" or "satisfies", or in a
// list of types, whose < is still open. A < that compares counts as one.
function typesFunction(text, at) {
  if (/(?<![\w$.])(?:as|satisfies)\s*$/.test(text.slice(0, at))) return true;
  let brackets = 0,
    types = 0;
  for (let i = at - 1; i >= 0; i--) {
    if (/[)}\]]/.test(text[i])) brackets++;
    else if (/[({[]/.test(text[i])) {
      if (--brackets < 0) return false;
    } else if (brackets) continue;
    else if (text[i] === ">" && text[i - 1] !== "=") types++;
    else if (text[i] === "<" && --types < 0) return true;
  }
  return false;
}

// Where an arrow function's parameters start, before its arrow: a name, or
// a list with or without a type it returns. Where that cannot be told, the
// arrow, and the names left behind are read as any others.
function parametersStart(text, arrow) {
  let i = text.slice(0, arrow).trimEnd().length;
  const name = /[\w$]+$/.exec(text.slice(0, i))?.[0];
  const open = (end) => {
    for (let depth = 0, j = end - 1; j >= 0; j--) {
      if (/[)}\]]/.test(text[j])) depth++;
      else if (/[({[]/.test(text[j]) && --depth === 0) return j;
    }
    return arrow;
  };
  if (name && /(?:^|[=(,:?[{])\s*$/.test(text.slice(0, i - name.length))) {
    // A name alone, unless it is the type a list returns.
    const list = text.slice(0, i - name.length).trimEnd();
    if (!/\)\s*:$/.test(list)) return i - name.length;
  }
  if (text[i - 1] === ")") return open(i);
  while (i > 0) {
    if (/[)}\]]/.test(text[i - 1])) {
      const from = open(i);
      // Before a colon a list has its type after it, where nothing before it
      // could be a choice's first arm.
      if (text[i - 1] === ")" && /^\s*:/.test(text.slice(i)))
        return /(?:^|[=(,[]|=>|[{,]\s*[\w$]+\s*:)\s*$/.test(text.slice(0, from))
          ? from
          : arrow;
      i = from;
    } else if (/[;=({[]/.test(text[i - 1])) return arrow;
    else i--;
  }
  return arrow;
}
// Names that mean the same on every page, and words of types.
const constantNames = [
  ..."true false null undefined NaN Infinity Math Set Map WeakMap WeakSet new".split(
    " ",
  ),
  ..."as const satisfies readonly keyof typeof in void".split(" "),
  ..."never string number boolean unknown any object Record Partial Pick Omit Readonly".split(
    " ",
  ),
];

// Why loading a module does more than build data, or null when it does not.
// `pure(specifier, name)` says whether an imported function may be called
// as it loads, and `plain(specifier)` whether a module's own load only
// builds data, so that what it exports is the same on every page.
export function loadProblem(source, pure = () => false, plain = () => false) {
  const { text, code, problem } = blankScript(source);
  if (problem) return `it has ${problem}`;
  if (/[^\x00-\x7f]/.test(text)) return "it has a name it cannot read";
  const calls = new Set(["Math.max", "Math.min"]);
  const declared = new Set();
  const opaque = new Set();
  const initializers = [];
  let i = skipSpace(text, 0);
  while (i < text.length) {
    const rest = text.slice(i);
    const at = (length) => skipSpace(text, i + length);
    let m, end;
    if (text[i] === ";") end = i + 1;
    else if (
      (m = /^import\s+(?:type\s+)?([\w$*\s{},]+?)\s*from\s*"\s*"\s*;/.exec(
        rest,
      ))
    ) {
      end = i + m[0].length;
      const specifier = /["']([^"']+)["']\s*;$/.exec(code.slice(i, end))[1];
      for (const n of m[1].matchAll(/([\w$]+)(?:\s+as\s+([\w$]+))?/g)) {
        if (n[1] === "type") continue;
        declared.add(n[2] ?? n[1]);
        if (!plain(specifier)) opaque.add(n[2] ?? n[1]);
        if (pure(specifier, n[1])) calls.add(n[2] ?? n[1]);
      }
    } else if ((m = /^export\s+type\s*\{[^}]*\}\s*;/.exec(rest)))
      end = i + m[0].length;
    else if ((m = /^(?:export\s+)?type\s+([\w$]+)(?=[\s<=])/.exec(rest))) {
      declared.add(m[1]);
      end = typeEnd(text, at(m[0].length));
    } else if (
      (m = /^(?:export\s+)?interface\s+([\w$]+)[^{};()]*(?=\{)/.exec(rest))
    ) {
      declared.add(m[1]);
      end = groupEnd(text, i + m[0].length);
    } else if (
      (m = /^(?:export\s+)?(?:async\s+)?function\b\s*\*?\s*([\w$]+)/.exec(rest))
    ) {
      declared.add(m[1]);
      end = functionEnd(text, at(m[0].length));
    } else if ((m = /^(?:export\s+)?const\s+([\w$]+)\s*(?=[:=])/.exec(rest))) {
      declared.add(m[1]);
      let j = i + m[0].length;
      while (j < text.length && !(text[j] === "=" && !/[=>]/.test(text[j + 1])))
        j = /[({[]/.test(text[j]) ? groupEnd(text, j) : j + 1;
      end = ++j;
      while (end < text.length && text[end] !== ";")
        end = /[({[]/.test(text[end]) ? groupEnd(text, end) : end + 1;
      if (end >= text.length) end = null;
      else initializers.push([m[1], text.slice(j, end), code.slice(j, end++)]);
    }
    if (!end || end === -1)
      return `it cannot tell what "${code
        .slice(i, i + 60)
        .split("\n")[0]
        .trim()}" does as it loads`;
    i = skipSpace(text, end);
  }
  for (const n of ["Math", "Set", "Map", "WeakMap", "WeakSet"])
    if (declared.has(n)) return `it gives ${n} a meaning of its own`;
  const known = new Set(
    [...constantNames, ...declared].filter((n) => !opaque.has(n)),
  );
  for (const [name, initializer, strings] of initializers) {
    const why = runsCode(initializer, { calls, known, code: strings });
    if (why) return `${name} does more than hold data: ${why}`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Startup imports (#939): when an import() runs.

// Whether the import() at `at` runs as its module loads, so that whatever
// loads the module loads what it names. It waits only inside a function the
// module declares, one that a constant holds, alone or in an object or a
// list, or one given to React's `lazy`. Everything else counts as running,
// what cannot be read included: a call's other callbacks, a class, a block,
// a list or an object used on the spot (`[() => import("x")].map(run)`).
//
// A component's text is no code this reads, so a declared function is told
// by its layout, which the format check keeps: it opens on a line at the
// margin and ends on the next one there.
export function runsAtLoad(text, at) {
  const own = text.lastIndexOf("\n", at - 1) + 1;
  const lead = text.slice(own, at);
  const inComment =
    /^\s*\/\//.test(lead) ||
    (/^\s*\/?\*/.test(lead) &&
      text.lastIndexOf("/*", at) > text.lastIndexOf("*/", at));
  if (inComment || /\btypeof\s*$/.test(lead)) return false;
  let from = own,
    margin = null; // the last whole line at the margin, before this one
  for (;;) {
    const line = text.slice(from, from === own ? at : text.indexOf("\n", from));
    if (/^\S/.test(line) && !/^\/[/*]/.test(line)) {
      if (from !== own) margin ??= line.trimEnd();
      // Not where a statement ends or goes on, such as `}: Props) {`.
      if (!/^[)}\]>]/.test(line)) break;
    }
    if (from === 0) return true;
    from = text.lastIndexOf("\n", from - 2) + 1;
  }
  const statement = text.slice(from, at);
  if (/^(?:export\s+(?:default\s+)?)?(?:async\s+)?function\b/.test(statement))
    return !margin?.endsWith("{");
  const { text: bare, problem } = blankScript(statement, { open: true });
  if (problem) return true;
  const start = outermostFunction(bare);
  if (start === null) return true;
  const before = bare
    .slice(0, start)
    .trimEnd()
    .replace(/(?<![\w$.])async$/, "")
    .trimEnd();
  const open = openBrackets(before);
  const brackets = open.map((i) => before[i]).join("");
  if (/(?<![\w$.])(?:React\s*\.\s*)?lazy\s*\($/.test(before))
    return brackets !== "(";
  return !(
    /^(?:export\s+)?(?:const|let|var|default)\b/.test(before) &&
    !brackets.includes("(") &&
    (brackets
      ? /[[,:]$/.test(before) && onlyHeld(text, from, at, open)
      : /(?<![=!<>])=$|^export\s+default$/.test(before))
  );
}

// Where the brackets still open at the end of a text are, outermost first.
function openBrackets(text) {
  const open = [];
  for (let i = 0; i < text.length; i++)
    if (/[({[]/.test(text[i])) open.push(i);
    else if (/[)}\]]/.test(text[i])) open.pop();
  return open;
}

// Whether the lists and objects of a statement that are open at `at` only
// hold what is in them: nothing follows one but the end of what it is in, or
// a type. `open` is where they start, counted from the statement's `from`.
function onlyHeld(text, from, at, open) {
  for (let to = at; to < text.length;) {
    const line = to + 1;
    to = text.indexOf("\n", line);
    if (to === -1) to = text.length;
    const { text: bare, problem } = blankScript(text.slice(from, to), {
      open: true,
    });
    const ends = problem ? [-1] : open.map((i) => groupEnd(bare, i));
    if (!ends.includes(-1))
      return ends.every((end) =>
        /^\s*(?:[;,)}\]]|(?:as|satisfies)\b)/.test(bare.slice(end)),
      );
    // The next statement: this one cannot be read, however far it is read.
    if (line > at + 1 && /^[^\s)}\]]/.test(text.slice(line, to))) return false;
  }
  return false;
}

// Where the outermost function still open at the end of a text starts, its
// parameters included, or null.
function outermostFunction(text) {
  const starts = [];
  for (const m of text.matchAll(/=>/g))
    if (arrowOpen(text, skipSpace(text, m.index + 2)))
      starts.push(parametersStart(text, m.index));
  for (const m of text.matchAll(
    /(?<![\w$.])function\b\s*\*?\s*[\w$]*\s*(?=[(<])/g,
  ))
    if (functionEnd(text, m.index + m[0].length) === -1) starts.push(m.index);
  return starts.length ? Math.min(...starts) : null;
}

// Whether an arrow function's body, from `at`, is still open at the end.
function arrowOpen(text, at) {
  if (text[at] === "{") return groupEnd(text, at) === -1;
  for (let i = at; i < text.length;) {
    if (/[({[]/.test(text[i])) {
      i = groupEnd(text, i);
      if (i === -1) return true;
      continue;
    }
    if (/[,;)}\]]/.test(text[i])) return false;
    // The end of a type: `const load: () => Promise<void> = ...`.
    if (/^=(?![=>])/.test(text.slice(i, i + 2)) && !/[=!<>]/.test(text[i - 1]))
      return false;
    // A line that can start a statement may, with no semicolon before it.
    const next = /\s/.test(text[i]) ? skipSpace(text, i) : i + 1;
    if (
      text.slice(i, next).trim() === "" &&
      text.slice(i, next).includes("\n") &&
      /[\w$)\]}"']/.test(text[i - 1]) &&
      /[\w$]/.test(text[next] ?? "")
    )
      return false;
    i = next;
  }
  return true;
}
