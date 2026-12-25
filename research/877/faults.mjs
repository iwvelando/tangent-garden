// node research/877/faults.mjs [--only name,...] [--out file] [--lab dir]
// Seeds one fault at a time in a scratch clone, plans it with today's
// planner, and runs the checks expected to fail. `probe` lists units; the
// first that fails ends the case. A fault is scored only once some check
// fails on it. The same probes run on the unedited tree as a control.
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { makePlan } from "../../scripts/verify-plan.mjs";
const root = execFileSync("git", ["rev-parse", "--show-toplevel"], {
  encoding: "utf8",
}).trim();
const arg = (n, d) => {
  const i = process.argv.indexOf(n);
  return i < 0 ? d : process.argv[i + 1];
};
const base = arg("--base", "5a38b74e");
const lab = resolve(arg("--lab", join(root, ".verification", "faults")));
const swap = (from, to) => (t) => {
  if (!t.includes(from)) throw new Error(`no such text: ${from}`);
  return t.replace(from, to);
};
const after = (mark, from, to) => (t) => {
  const i = t.indexOf(mark);
  if (i < 0) throw new Error(mark);
  return t.slice(0, i) + swap(from, to)(t.slice(i));
};
const landing = swap("ClimbLanding{From: k + 1,", "ClimbLanding{From: k,");
export const faults = {
  "mesh-touching": {
    area: "shared mesh validation",
    files: { "physical/mesh.go": swap("r.Touching == 0 && ", "") },
    probe: ["go:physical"],
    goRun: "^TestCheck",
  },
  "mesh-crossing": {
    area: "shared mesh validation",
    files: { "physical/mesh.go": swap("r.SelfIntersections == 0 && ", "") },
    probe: ["go:physical"],
    goRun: "^TestCheck",
  },
  "mesh-blind": {
    area: "shared mesh validation",
    files: {
      "physical/mesh.go": swap(
        "intersections(m, lim)\n\treturn r",
        "intersections(m, lim)\n\tr.SelfIntersections = 0\n\treturn r",
      ),
    },
    probe: ["go:physical"],
    goRun: "^TestCheck",
  },
  "landing-number": {
    area: "print engine code",
    files: { "physical/landings.go": landing },
    probe: ["go:physical", "chromium:tests/climbing-relief.spec.ts"],
    all: true,
    goRun: "^TestLanding",
  },
  "3mf-winding": {
    area: "exported files",
    files: {
      "physical/threemf.go": swap(
        '" v2="` + strconv.Itoa(int(m.T[i+1])) + `" v3="` + strconv.Itoa(int(m.T[i+2]))',
        '" v2="` + strconv.Itoa(int(m.T[i+2])) + `" v3="` + strconv.Itoa(int(m.T[i+1]))',
      ),
    },
    probe: ["go:physical", "chromium:tests/relief.spec.ts"],
    goRun: "^TestThreeMF",
  },
  "worker-triangles": {
    area: "worker messages, one print action",
    files: {
      "web/engine.worker.ts": after(
        "tangentGardenLaceSolid(json)",
        "result.triangles = raw.triangles;",
        "",
      ),
    },
    probe: ["chromium:tests/lace-physical.spec.ts"],
  },
  "client-timings": {
    area: "renderer and worker messages, shared",
    files: {
      "web/engine-client.ts": after(
        '{ action: "compute", config, track: true }',
        "track: true",
        "track: false",
      ),
    },
    probe: [
      "chromium:tests/animation.spec.ts",
      "chromium:tests/planar-path-playback.spec.ts",
      "chromium:tests/planar-loop.spec.ts",
    ],
  },
  "link-default": {
    area: "links",
    files: {
      "web/study-link.ts": swap(
        'defaultTiming: Timing = { repeat: "once"',
        'defaultTiming: Timing = { repeat: "loop"',
      ),
    },
    probe: ["chromium:tests/study-link.spec.ts"],
  },
  "stale-download": {
    area: "dynamic controls and stale state",
    files: {
      "web/lace/Workshop.tsx": (t) =>
        t.replaceAll("disabled={!current || running}", "disabled={running}"),
    },
    probe: ["chromium:tests/lace-physical.spec.ts"],
  },
  "stale-job": {
    area: "stale async state",
    files: {
      "web/relief/Workshop.tsx": swap(
        "      job.current?.dispose();\n      scalarClient.current?.dispose();",
        "      scalarClient.current?.dispose();",
      ),
    },
    probe: [
      "chromium:tests/relief.spec.ts",
      "chromium:tests/climbing-relief.spec.ts",
      "chromium:tests/density-relief.spec.ts",
    ],
  },
  "stale-answer": {
    area: "stale async state",
    files: {
      "web/ScalarInput.tsx": swap(
        "if (request !== latest.current) return false;",
        "",
      ),
    },
    probe: ["chromium:tests/scalar-fields.spec.ts"],
  },
  "fixture-cut": {
    area: "imported fixtures",
    files: {
      "tests/fixtures/six-grays.mp4": (b) => b.subarray(0, b.length >> 1),
    },
    binary: true,
    probe: ["webkit:tests/webkit.spec.ts"],
    grep: "six|gray|grey|paused frame|decode",
  },
  "helper-unzip": {
    area: "test helpers",
    files: {
      "tests/threemf.ts": swap("data.length - 22", "data.length - 220"),
    },
    probe: ["chromium:tests/ordered-relief.spec.ts"],
  },
  "picture-cut": {
    area: "thumbnail invalidation",
    files: {
      "web/examples/2d/a-circle-s-caustic-opened.svg": (t) =>
        t.slice(0, t.length >> 1),
    },
    probe: ["chromium:tests/gallery.spec.ts"],
  },
  "picture-stale": {
    area: "thumbnail invalidation",
    files: {
      "web/examples/2d/a-circle-s-caustic-opened.svg": (t) =>
        t.replace(/ d="M[^"]*"/, ""),
    },
    probe: ["chromium:tests/gallery.spec.ts"],
  },
  "guide-phrase": {
    area: "documentation alone",
    files: {
      "docs/contributing.md": swap(
        "and of flaky and skipped tests at 200",
        "and of flaky and skipped ones at 200",
      ),
    },
    probe: ["script:scripts/verify-observe.test.mjs"],
  },
  "rename-sitemap": {
    area: "a rename",
    rename: ["tests/sitemap.spec.ts", "tests/site-map.spec.ts"],
    files: {},
    probe: ["script:scripts/verify-plan.test.mjs"],
  },
  mixed: {
    area: "a mixed change",
    files: {
      "physical/landings.go": landing,
      "docs/usage.md": (t) => t + "\nProbe.\n",
      "tests/detail.spec.ts": (t) => t + "// probe\n",
      "web/lace/lace.css": (t) => t + "\n.probe { color: red; }\n",
    },
    probe: ["go:physical"],
    goRun: "^TestLanding",
  },
  "startup-call": {
    area: "a workshop called at startup (#939's limit)",
    before: {
      "web/garden/Preview.tsx": (t) =>
        t +
        '\nconst openLace = () => import("../lace/Preview");\nvoid openLace();\n',
    },
    files: {
      "web/lace/lace.css": (t) =>
        t + "\n.garden-stopped { font-weight: 400; }\n",
    },
    probe: ["chromium:tests/garden.spec.ts"],
  },
};
const who = {
  GIT_AUTHOR_NAME: "research",
  GIT_AUTHOR_EMAIL: "r@example.invalid",
  GIT_COMMITTER_NAME: "research",
  GIT_COMMITTER_EMAIL: "r@example.invalid",
};
const sh = (cmd, args, env = {}) =>
  spawnSync(cmd, args, {
    cwd: lab,
    encoding: "utf8",
    maxBuffer: 2 ** 28,
    env: { ...process.env, ...who, ...env },
  });
const git = (...a) => {
  const r = sh("git", a);
  if (r.status) throw new Error(r.stderr);
  return r.stdout.trim();
};
function edit(files, binary) {
  for (const [p, f] of Object.entries(files)) {
    const at = join(lab, p);
    const was = readFileSync(at, binary ? undefined : "utf8");
    const now = f(was);
    if (now.length === was.length && String(now) === String(was))
      throw new Error(`${p}: unchanged`);
    writeFileSync(at, now);
  }
}
let port = 4300;
function run(unit, grep, goRun) {
  const [kind, path] = [
    unit.slice(0, unit.indexOf(":")),
    unit.slice(unit.indexOf(":") + 1),
  ];
  let r;
  if (kind === "go")
    r = sh("go", [
      "test",
      "-failfast",
      ...(goRun ? ["-run", goRun] : []),
      `./${path}`,
    ]); // named tests of a package the plan runs whole
  else if (kind === "script") r = sh("node", ["--test", path]);
  else
    r = sh(
      "npx",
      [
        "playwright",
        "test",
        "--reporter=line",
        "--max-failures=1",
        ...(grep ? ["--grep", grep] : []),
      ],
      {
        TEST_FILES: path,
        PREVIEW_PORT: String(port++),
        ...(kind === "webkit" && { WEBKIT: "1" }),
      },
    );
  const text = (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
  const named = [
    ...text.matchAll(
      /--- FAIL: (Test\w+)|^\s*\d+\) \[\w+\] › (.+?)$|^✖ (.+?) \(/gm,
    ),
  ].map((m) => m[1] ?? m[2] ?? m[3]);
  return {
    unit,
    status: r.status,
    failed: [...new Set(named)].slice(0, 6),
    passed: /(\d+) passed/.exec(text)?.[1] ?? null,
    tail: r.status
      ? text.trim().split("\n").slice(-4).join(" | ").slice(0, 300)
      : undefined,
  };
}
if (!existsSync(lab)) {
  mkdirSync(join(lab, ".."), { recursive: true });
  execFileSync("git", ["clone", "-q", "--shared", "--no-checkout", root, lab]);
}
if (process.argv[1].endsWith("faults.mjs")) {
  git("checkout", "-q", "-f", "--detach", base);
  if (!existsSync(join(lab, "node_modules")))
    symlinkSync(join(root, "node_modules"), join(lab, "node_modules"));
  const only = arg("--only")?.split(","),
    out = [];
  const build = () => {
    const r = sh("npm", ["run", "build"]);
    if (r.status)
      throw new Error("build: " + (r.stdout + r.stderr).slice(-600));
  };
  if (!only || only.includes("control")) {
    build();
    const units = [
      ...new Set(Object.values(faults).flatMap((f) => f.probe)),
    ].map((u) =>
      run(
        u,
        u.startsWith("webkit") ? faults["fixture-cut"].grep : undefined,
        "^Test(Check|Landing|ThreeMF)",
      ),
    );
    out.push({ name: "control", runs: units });
    console.log(
      "control",
      units.map((u) => `${u.unit}:${u.status} (${u.passed ?? "ok"})`).join(" "),
    );
  }
  for (const [name, f] of Object.entries(faults)) {
    if (only && !only.includes(name)) continue;
    git("checkout", "-q", "-f", "--detach", base);
    git("clean", "-fdq", "-e", "node_modules");
    try {
      if (f.before) {
        edit(f.before);
        git("commit", "-qam", "before");
      }
      const from = git("rev-parse", "HEAD");
      if (f.rename) git("mv", ...f.rename);
      edit(f.files, f.binary);
      git("add", "-A", "--", ".", ":!node_modules");
      git("commit", "-qm", name);
      const plan = makePlan({
        cwd: lab,
        mode: "commit",
        base: from,
        head: "HEAD",
      });
      const units = plan.selected.map((s) => s.unit),
        n = (k) => units.filter((u) => u.startsWith(k)).length;
      if (f.probe.some((u) => /^(chromium|webkit):/.test(u))) build();
      const runs = [];
      for (const u of f.probe) {
        runs.push(run(u, f.grep, f.goRun));
        if (runs.at(-1).status && !f.all) break;
      }
      const hit = runs.filter((r) => r.status),
        caught = hit.filter((r) => plan.full || units.includes(r.unit));
      const row = {
        name,
        area: f.area,
        class: plan.class,
        full: !!plan.full,
        chromium: n("chromium:"),
        webkit: n("webkit:"),
        go: n("go:"),
        script: n("script:"),
        runs,
        verdict: !hit.length
          ? "no probe failed"
          : caught.length
            ? "caught by a selected check"
            : "missed by the plan",
      };
      out.push(row);
      console.log(
        name.padEnd(17),
        row.class.padEnd(8),
        row.full
          ? "full"
          : `${row.chromium}+${row.webkit} go ${row.go} script ${row.script}`,
        "|",
        row.verdict,
        "|",
        hit
          .map((r) => `${r.unit}: ${r.failed.slice(0, 2).join("; ") || r.tail}`)
          .join(" || "),
      );
    } catch (e) {
      out.push({ name, error: String(e.message).slice(0, 300) });
      console.log(name, "ERROR", String(e.message).slice(0, 300));
    }
  }
  if (arg("--out"))
    writeFileSync(arg("--out"), JSON.stringify(out, null, 1) + "\n");
}
