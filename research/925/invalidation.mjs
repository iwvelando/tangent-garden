// Tries to make a stale result survive. Each case is a pair of real trees:
// `earlier`, where every Chromium spec passed, and a correction of it. The
// expected outcome is written down first; the script fails on a surprise.
//   node research/925/invalidation.mjs > research/925/data/invalidation.json
import { isWorker, pool, work } from "./pool.mjs";
import { effectiveUnits, makePlan, widen } from "../../scripts/verify-plan.mjs";
import { stagesFor } from "../../scripts/verify-change.mjs";
import { count, dispose, rules } from "./carry.mjs";
import { append, edit, git, swap } from "./trees.mjs";

// The revision studied, whose planner and policy this checkout must hold.
const base = git(["rev-parse", "5b4c3bc2"]);
for (const f of ["plan", "plan-policy", "graph", "change", "reuse"])
  git(["diff", "--quiet", base, "--", `scripts/verify-${f}.mjs`]);
const comment = append("\n// research\n");
// Earlier states of the pull request. `shell` touches a module every page
// loads; `narrow` only the lace workshop; `preload` loads a notebook with
// the page; `caller` gives a print function a second caller.
const earlier = {
  shell: { "web/Plot.tsx": comment },
  narrow: { "web/lace/Workshop.tsx": comment },
  preload: {
    "web/main.tsx": swap(
      'const LacePreview = lazy(() =>\n  import("./lace/Preview").then(',
      'const lacePreview = import("./lace/Preview");\nconst LacePreview = lazy(() =>\n  lacePreview.then(',
    ),
  },
  caller: {
    "web/spatial/research.ts":
      'import { EngineClient } from "../engine-client";\nexport const ask = async (q: never) => {\n  const client = new EngineClient();\n  return client.planarSolid(q);\n};\n',
    "web/spatial/SpatialApp.tsx": (t) =>
      `import { ask } from "./research";\nvoid ask;\n${t}`,
  },
  behind: {
    "web/garden/Preview.tsx": (t) =>
      `${t}\n// The lace opens from here, so it loads with the garden.\nvoid import("../lace/Preview");\n`,
  },
  // A new test beside the feature, in a spec whose words name no workshop.
  tested: {
    "tests/controls.spec.ts": append(
      '\ntest("the crown\'s light follows its slider", () => {});\n',
    ),
    "web/relief/Tilted.tsx": comment,
  },
  guard: {
    "web/planar-link.ts": append(
      '\n// Reads the last print settings as the page loads.\nconst readPhysical = (raw: { physical?: unknown }) =>\n  raw.physical === undefined\n    ? undefined\n    : reliefLink(raw.physical, "physical");\nexport const remembered = readPhysical({ physical: globalThis.localStorage?.getItem("print") ?? undefined });\n',
    ),
  },
};
const css = append("\n.pair > .field { align-self: end; }\n");
const landing = swap("+0.5+1e-9", "+1.5+1e-9");
const settings = swap(
  "export function reliefLink(value: unknown, path: string): ReliefPhysical {",
  "export function reliefLink(value: unknown, path: string): ReliefPhysical {\n  // research",
);
const print = swap(
  "export function reliefLink(value: unknown, path: string): ReliefPhysical {",
  'export function reliefLink(value: unknown, path: string): ReliefPhysical {\n  if (value === null) throw new LinkError(path, "none");',
);
void settings;
const spec = "tests/atlas.spec.ts";
const U = (f) => `chromium:tests/${f}.spec.ts`;
// `none`: no rule may keep anything. `runs`: units every rule must run.
// `keeps`: rules expected to keep something. `unsafe`: units the claim rule
// keeps although the correction reaches them.
const cases = [
  {
    id: "a helper most specs import",
    from: "shell",
    to: { "tests/helpers.ts": comment },
    runs: ["browser", "atlas"].map(U),
    keeps: rules,
  },
  {
    id: "a fixture a spec reads",
    from: "shell",
    to: {
      "tests/fixtures/research.txt": "x",
      "tests/atlas.spec.ts": append('\n// "tests/fixtures/research.txt"\n'),
    },
    runs: [U("atlas")],
    keeps: rules,
  },
  {
    id: "an older link's default",
    from: "shell",
    to: { "web/study-link.ts": comment },
    none: true,
  },
  {
    id: "the worker's transfer",
    from: "shell",
    to: { "web/lifted.ts": comment },
    none: true,
  },
  {
    id: "the worker",
    from: "shell",
    to: { "web/engine.worker.ts": append("\nself.name;\n") },
    none: true,
  },
  {
    id: "a shared renderer",
    from: "narrow",
    to: { "web/Plot.tsx": comment },
    none: true,
  },
  {
    id: "a renamed spec",
    from: "shell",
    to: {
      [spec]: null,
      "tests/atlas-renamed.spec.ts":
        'import { test } from "@playwright/test";\ntest("x", () => {});\n',
    },
    runs: [U("atlas-renamed"), U("shards")],
    keeps: rules,
  },
  {
    id: "a deleted spec",
    from: "shell",
    to: { [spec]: null },
    runs: [U("shards")],
    gone: [U("atlas")],
    keeps: rules,
  },
  {
    id: "a case added in a spec",
    from: "shell",
    to: { [spec]: append('\ntest("another", () => {});\n') },
    runs: [U("atlas")],
    keeps: rules,
  },
  {
    id: "a case added through data, the spec unchanged",
    from: "shell",
    to: { "README.md": comment },
    listing: (l) => l.get(U("atlas")).add("one more"),
    runs: [U("atlas")],
    keeps: rules,
  },
  {
    id: "a gallery picture not regenerated",
    from: "shell",
    to: { "web/examples/thumbnails.json": (t) => t + "\n" },
    runs: ["gallery", "browser"].map(U),
    keeps: ["composed", "claim"].slice(1),
  },
  {
    id: "the planner's rules",
    from: "shell",
    to: { "scripts/verify-plan-policy.mjs": comment },
    none: true,
  },
  {
    id: "the toolchain",
    from: "shell",
    to: {
      "package.json": (t) => t.replace(/\n}\s*$/, ',\n  "research": 1\n}\n'),
    },
    none: true,
  },
  {
    id: "the toolchain, in the earlier part",
    from: "shell",
    also: { ".nvmrc": (t) => `${t}\n` },
    to: { [spec]: comment },
    none: true,
  },
  {
    id: "a new print caller, then the print",
    from: "caller",
    to: { "physical/landings.go": landing },
    none: true,
  },
  {
    id: "a print, then its new caller",
    from: "narrow",
    also: { "physical/landings.go": landing },
    to: earlier.caller,
    runs: ["spatial", "atlas"].map(U),
    keeps: ["composed", "claim"],
  },
  {
    id: "a flaky case",
    from: "shell",
    to: { [spec]: comment },
    prior: (p) => p.units.get(U("loom")).cases.set("a", "flaky"),
    runs: ["loom", "atlas"].map(U),
    keeps: rules,
  },
  {
    id: "a skipped case",
    from: "shell",
    to: { [spec]: comment },
    prior: (p) => p.units.get(U("loom")).cases.set("a", "skipped"),
    runs: [U("loom")],
    keeps: rules,
  },
  {
    id: "one failed spec",
    from: "shell",
    to: { [spec]: comment },
    prior: (p) => p.units.get(U("loom")).cases.set("a", "failed"),
    runs: [U("loom")],
    keeps: rules,
  },
  {
    id: "an unfinished run",
    from: "shell",
    to: { [spec]: comment },
    prior: (p) => (p.complete = false),
    none: true,
  },
  {
    id: "no record",
    from: "shell",
    to: { [spec]: comment },
    prior: () => null,
    none: true,
  },
  {
    id: "an altered record",
    from: "shell",
    to: { [spec]: comment },
    prior: (p) => (p.digest = "other"),
    none: true,
  },
  {
    id: "a spec left pending or taken from CI",
    from: "shell",
    to: { [spec]: comment },
    prior: (p) => (p.units.get(U("loom")).how = "remote"),
    runs: [U("loom")],
    keeps: rules,
  },
  {
    id: "another merge base",
    from: "shell",
    to: { [spec]: comment },
    prior: (p) => (p.base.mergeBase = "0"),
    none: true,
  },
  {
    id: "uncommitted work",
    from: "shell",
    to: { [spec]: comment },
    whole: (w) => (w.source.working = { staged: 0, unstaged: 1, untracked: 0 }),
    none: true,
  },
  {
    id: "a spec added by hand",
    from: "shell",
    to: { [spec]: comment },
    whole: (w) =>
      widen(w, { unit: U("loom"), reason: "shared risk", role: "reviewer" }),
    runs: [U("loom")],
    keeps: rules,
  },
  {
    id: "a second correction, compared only with the first",
    from: "shell",
    also: {},
    to: { "web/lace/lace.css": css },
    second: { [spec]: comment },
    none: true,
  },
  {
    id: "a second correction, whose record kept results",
    from: "shell",
    to: { [spec]: comment },
    prior: (p) => {
      for (const [u, x] of p.units) if (u !== U("loom")) x.how = "carried";
    },
    onlyKeeps: [U("loom")],
    keeps: rules,
  },
  {
    id: "a print inside its boundary",
    from: "narrow",
    to: { "physical/landings.go": landing },
    runs: [U("climbing-relief")],
    keeps: ["composed", "claim"],
  },
  {
    id: "a print, after a change to every page",
    from: "shell",
    to: { "physical/landings.go": landing },
    runs: [U("climbing-relief")],
    keeps: ["claim"],
  },
  {
    id: "a notebook's styles, once every page loads them",
    from: "preload",
    to: { "web/lace/lace.css": css },
    keeps: ["claim"],
    unsafe: ["layout-pairs-2d", "layout-pairs-3d", "layout-pairs-4d"].map(U),
  },
  {
    id: "a notebook's styles, once another notebook loads them",
    from: "behind",
    to: { "web/lace/lace.css": css },
    keeps: ["composed", "claim"],
    unsafe: [U("garden")],
    unsafeUnder: ["composed", "claim"],
  },
  {
    id: "a feature, after its new test joined another spec",
    from: "tested",
    to: { "web/relief/Tilted.tsx": swap("} degrees`", "}°`") },
    keeps: ["composed", "claim"],
    unsafe: [U("controls")],
    unsafeUnder: ["composed", "claim"],
  },
  {
    id: "print settings, once every page reads them",
    from: "guard",
    to: { "web/relief/model.ts": print },
    keeps: ["claim"],
    unsafe: [U("layout-pairs-2d")],
  },
];

if (!isWorker) {
  const out = await pool(import.meta.url, [...cases.keys()]);
  console.log(JSON.stringify({ base, cases: out }, null, 1));
  const bad = out.filter((r) => r.problems.length);
  for (const r of out)
    console.error(
      `${r.problems.length ? "UNEXPECTED" : "ok        "} ${r.id}: owed ${r.owed}; kept ${rules.map((x) => `${x} ${r.kept[x]}`).join(", ")}${r.why ? ` — ${r.why}` : ""}${r.problems.length ? `\n   ${r.problems.join("\n   ")}` : ""}`,
    );
  process.exitCode = bad.length ? 1 : 0;
} else {
  work((i) => {
    const c = cases[i];
    const H = edit(
      edit(base, earlier[c.from]),
      c.also && Object.keys(c.also).length
        ? c.also
        : { "docs/research-note.md": "x\n" },
    );
    const mid = edit(H, c.to);
    const C = c.second ? edit(mid, c.second) : mid;
    const plan = (b, h) => makePlan({ base: b, head: h });
    let whole = plan(base, C);
    const before = plan(base, H);
    // The mistake of comparing with the last candidate instead of the tree
    // that ran is `second`.
    const delta = plan(c.second ? mid : H, C);
    const chromium = (p) =>
      [...effectiveUnits(p)].filter((u) => u.startsWith("chromium:"));
    const all = [...before.selected, ...before.excluded]
      .map((s) => s.unit)
      .filter((u) => u.startsWith("chromium:"));
    let prior = {
      tree: git(["rev-parse", `${H}^{tree}`]),
      dirty: false,
      complete: true,
      digest: "made",
      base: { mergeBase: base },
      planner: whole.planner.revision,
      policy: whole.policy.revision,
      units: new Map(
        all.map((u) => [
          u,
          {
            how: "run",
            cases: new Map([
              ["a", "passed"],
              ["b", "passed"],
            ]),
          },
        ]),
      ),
    };
    const listing = new Map(
      [...whole.selected, ...whole.excluded]
        .map((s) => s.unit)
        .filter((u) => u.startsWith("chromium:"))
        .map((u) => [u, new Set(["a", "b"])]),
    );
    if (c.prior && c.prior(prior) === null) prior = null;
    c.listing?.(listing);
    const w = c.whole?.(whole);
    if (w?.selected) whole = w;
    const row = {
      id: c.id,
      owed: chromium(whole).length,
      correction: delta.full ? "full" : chromium(delta).length,
      kept: {},
      problems: [],
    };
    for (const rule of rules) {
      const d = dispose({
        whole,
        earlier: before,
        delta,
        prior,
        listing,
        rule,
        expectDigest: "made",
      });
      const kept = [...d]
        .filter(([, x]) => x.state === "carried")
        .map(([u]) => u);
      row.kept[rule] = kept.length;
      if (rule === "claim" && !kept.length)
        row.why = d.get(U("loom"))?.reason ?? [...d.values()][0]?.reason;
      const fail = (m) => row.problems.push(`${rule}: ${m}`);
      if (c.none && kept.length) fail(`kept ${kept.length}`);
      for (const u of c.runs ?? [])
        if (d.get(u)?.state !== "run")
          fail(`${u} is ${d.get(u)?.state ?? "not owed"}`);
      for (const u of c.gone ?? []) if (d.has(u)) fail(`${u} is still owed`);
      if (c.onlyKeeps && kept.some((u) => !c.onlyKeeps.includes(u)))
        fail("kept what was itself kept");
      if (!c.none && Boolean(kept.length) !== (c.keeps ?? []).includes(rule))
        fail(
          kept.length ? `kept ${kept.length}, expected none` : "kept nothing",
        );
      for (const u of c.unsafe ?? [])
        if (
          (c.unsafeUnder ?? ["claim"]).includes(rule) !==
          (d.get(u)?.state === "carried")
        )
          fail(`${u} is ${d.get(u)?.state}`);
      // Every owed unit has one state, and all that is not kept is handed to
      // the shipped stages by exact name.
      const { run, remote, carried } = count(d);
      if (run + remote + carried !== row.owed)
        fail("a unit is unaccounted for");
      if (!whole.full) {
        const left = {
          ...whole,
          selected: whole.selected.filter(
            (s) => d.get(s.unit)?.state !== "carried",
          ),
        };
        const st = stagesFor(left, { darwin: true });
        const handed = new Set(
          st.after
            .filter((s) => s.name === "test-browser")
            .flatMap((s) => s.env.TEST_FILES.split(" ")),
        );
        for (const [u, x] of d)
          if (
            u.startsWith("chromium:") &&
            (x.state === "run") !== handed.has(u.slice(9))
          )
            if (!(u === U("gallery")))
              fail(
                `${u} is ${x.state} but ${handed.has(u.slice(9)) ? "" : "not "}handed over`,
              );
      }
    }
    if (c.unsafe) row.unsafe = c.unsafe;
    return row;
  });
}
