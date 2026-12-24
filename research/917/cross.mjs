// node research/917/cross.mjs — edits that meet: in one file, through a
// rename, or where only the combination breaks a narrow claim. Each has the
// answer expected before it was planned: `kind`, files that must be there
// and files that must not.
import { writeFileSync } from "node:fs";
import { makePlan } from "../../scripts/verify-plan.mjs";
import { cases } from "./cases.mjs";
import { append, edit, git, swap } from "./trees.mjs";
const base = "6628d8d7";
const show = (p) => git(["show", `${base}:${p}`]) + "\n";
const both =
  (...f) =>
  (t) =>
    f.reduce((x, g) => g(x), t);
const { printGo, printSettings, printAction, laceStyle, recordReturn } = cases;
const go = "physical/landings.go",
  settings = "web/relief/climb.ts",
  worker = "web/engine.worker.ts";
const importers = [
  "web/relief/density.ts",
  "web/relief/model.ts",
  "web/relief/Tilted.tsx",
  "web/relief/Workshop.tsx",
];
const specs = [
  "tests/color-bands.spec.ts",
  "tests/caustic-relief.spec.ts",
  "tests/help-text.spec.ts",
];
const spec = (n) => `chromium:tests/${n}.spec.ts`;
const combos = {
  "one file: a print function, and an init the engine runs as it starts": {
    kind: "all",
    keep: [printGo],
    files: {
      [go]: both(printGo.files[go], append("\nfunc init() { _ = 917 }\n")),
    },
  },
  "one file: a setting, and a read of the window as it loads": {
    kind: "all",
    keep: [printSettings],
    files: {
      [settings]: both(
        printSettings.files[settings],
        append("export const wide917 = window.innerWidth;\n"),
      ),
    },
  },
  "one file: a print action, and the garden's": {
    kind: "all",
    keep: [printAction],
    files: {
      [worker]: both(printAction.files[worker], cases.drawAction.files[worker]),
    },
  },
  "one file: a record's list, and a reviewed join": {
    kind: "full",
    keep: [recordReturn],
    files: {
      "scripts/go-race-exempt.json": both(
        recordReturn.files["scripts/go-race-exempt.json"],
        cases.recordJoined.files["scripts/go-race-exempt.json"],
      ),
    },
  },
  "claim: a print's Go, and the lace workshop calling that print": {
    kind: "all",
    keep: [printGo, laceStyle],
    files: {
      ...printGo.files,
      "web/lace/Workshop.tsx": append(
        'import { EngineClient as Probe917 } from "../engine-client";\nexport const probe917 = () => new Probe917().planarSolid({} as never);\n',
      ),
    },
  },
  "claim: a setting, and the garden reading it": {
    kind: "all",
    keep: [printSettings],
    files: {
      ...printSettings.files,
      "web/garden/Preview.tsx": append(
        'import { probe917 as p917 } from "../relief/climb";\nexport const q917 = p917;\n',
      ),
    },
  },
  "claim: lace styles, and the garden loading the lace at once": {
    kind: "some",
    keep: [laceStyle],
    has: [spec("garden")],
    files: {
      ...laceStyle.files,
      "web/garden/Preview.tsx": append('void import("../lace/Workshop");\n'),
    },
  },
  "claim: a print action, and its client method": {
    kind: "all",
    keep: [printAction],
    files: {
      ...printAction.files,
      "web/engine-client.ts": swap(
        '{ action: "planarSolid", planarSolid: q }',
        '{ action: "planarSolid" as const, planarSolid: q }',
      ),
    },
  },
  "claim: a print's Go, and a new test in a spec that names no workshop": {
    kind: "some",
    keep: [printGo],
    has: [spec("controls")],
    files: { ...printGo.files, "tests/controls.spec.ts": append("// 917\n") },
  },
  "rename: a print's Go file, edited": {
    kind: "some",
    keep: [printGo],
    files: { [go]: null, "physical/terraces.go": printGo.files[go](show(go)) },
  },
  "rename: a settings module, edited, with its importers": {
    kind: "all",
    keep: [printSettings],
    files: {
      [settings]: null,
      "web/relief/rise.ts": printSettings.files[settings](show(settings)),
      ...Object.fromEntries(
        [...importers, ...specs].map((p) => [
          p,
          (t) => t.replaceAll('/climb"', '/rise"'),
        ]),
      ),
    },
  },
  "rename: a spec, beside a print's Go": {
    kind: "some",
    keep: [printGo],
    has: [spec("detail-view")],
    not: [spec("detail")],
    files: {
      ...printGo.files,
      "tests/detail.spec.ts": null,
      "tests/detail-view.spec.ts": show("tests/detail.spec.ts"),
    },
  },
  "rename: a workshop's styles, beside a print's Go": {
    kind: "some",
    keep: [printGo, laceStyle],
    files: {
      ...printGo.files,
      "web/lace/lace.css": null,
      "web/lace/thread.css": show("web/lace/lace.css"),
      "web/lace/Workshop.tsx": append("export const probe917 = 3;\n"),
      ...Object.fromEntries(
        git(["grep", "-l", 'lace.css"', base, "--", "web"])
          .split("\n")
          .map((p) => p.split(":")[1])
          .filter((p) => p !== "web/lace/Workshop.tsx")
          .map((p) => [p, (t) => t.replaceAll('lace.css"', 'thread.css"')]),
      ),
    },
  },
  "removal: a target returned to race and its test deleted": {
    kind: "none",
    keep: [recordReturn],
    files: {
      ...recordReturn.files,
      "physical/planar_test.go": append("// 917\n"),
    },
  },
};
const plan = (files) =>
  makePlan({ mode: "commit", base, head: edit(base, files) });
const units = (p) => new Set(p.selected.map((s) => s.unit));
const gone = (files) =>
  Object.keys(files)
    .filter((p) => files[p] === null)
    .map((p) => `chromium:${p}`);
// Script tests picked only because their text names the function: they read
// no app source, and pass with the claim broken.
const byName = ["change", "observe", "reuse"].map(
  (n) => `script:scripts/verify-${n}.test.mjs`,
);
let bad = 0;
const out = Object.entries(combos).map(([name, c]) => {
  const p = plan(c.files),
    u = units(p),
    n = [...u].filter((x) => x.startsWith("chromium:")).length;
  const kind = p.full ? "full" : n >= 253 ? "all" : n ? "some" : "none";
  const lost = p.full
    ? []
    : c.keep
        .flatMap((k) => [...units(plan(k.files))])
        .filter((x) => !u.has(x) && !gone(c.files).includes(x));
  const missing = (c.has ?? []).filter((x) => !u.has(x)),
    extra = (c.not ?? []).filter((x) => u.has(x));
  const named = lost.filter((x) => byName.includes(x));
  const ok =
    kind === c.kind &&
    lost.length === named.length &&
    !missing.length &&
    !extra.length;
  if (!ok) bad++;
  console.log(
    `${ok ? "  " : "!!"} ${name}: ${kind} ${n}${kind === c.kind ? "" : ` (expected ${c.kind})`}${lost.length ? ` LOST ${lost.join(" ")}` : ""}${missing.length ? ` MISSING ${missing}` : ""}${extra.length ? ` EXTRA ${extra}` : ""}`,
  );
  return {
    name,
    expected: c.kind,
    kind,
    chromium: n,
    lost: lost.filter((x) => !named.includes(x)),
    named,
    missing,
    extra,
  };
});
console.log(`${out.length} combinations, ${bad} not as expected`);
if (process.argv[2])
  writeFileSync(process.argv[2], JSON.stringify(out, null, 1) + "\n");
