// Each case: edits of `main`, and the answer expected of the planner before
// #917 (`before`) and today (`now`), written before any plan was made.
// full = the full route; all = the affected route with every Chromium file;
// some = the affected route with fewer; none = no browser file.
import { append, swap } from "./trees.mjs";
const json = (f) => (t) => JSON.stringify(f(JSON.parse(t)), null, 2) + "\n";
export const cases = {
  // Isolated product changes.
  printGo: {
    before: "all",
    now: "some",
    files: {
      "physical/landings.go": swap(
        "math.Round(h*1e9) / 1e9",
        "math.Round(h*1e8) / 1e8",
      ),
    },
  },
  printSettings: {
    before: "all",
    now: "some",
    files: { "web/relief/climb.ts": append("export const probe917 = 3;\n") },
  },
  printAction: {
    before: "all",
    now: "some",
    files: {
      "web/engine.worker.ts": swap(
        "Enter relief settings.",
        "Enter the relief settings.",
      ),
    },
  },
  workshopView: {
    before: "some",
    now: "some",
    files: {
      "web/relief/Workshop.tsx": append("export const probe917 = 3;\n"),
    },
  },
  laceStyle: {
    before: "some",
    now: "some",
    files: { "web/lace/lace.css": append("\n.probe917 { color: red; }\n") },
  },
  // Shared product changes.
  engineGo: {
    before: "all",
    now: "all",
    files: {
      "engine/engine.go": swap(
        "func Compute(q Request) (Result, error) {",
        "func Compute(q Request) (Result, error) {\n\t_ = 917\n",
      ),
    },
  },
  drawAction: {
    before: "all",
    now: "all",
    files: {
      "web/engine.worker.ts": swap(
        "Enter garden settings.",
        "Enter the garden settings.",
      ),
    },
  },
  page: {
    before: "all",
    now: "all",
    files: { "web/main.tsx": append("export const probe917 = 3;\n") },
  },
  colors: {
    before: "all",
    now: "all",
    files: {
      "web/color-schemes.ts": swap(
        'label: "Turquoise & orange"',
        'label: "Turquoise and orange"',
      ),
    },
  },
  links: {
    before: "all",
    now: "all",
    files: { "web/study-link.ts": append("export const probe917 = 3;\n") },
  },
  // The race pass's record.
  recordReturn: {
    before: "full",
    now: "none",
    files: {
      "scripts/go-race-exempt.json": swap('      "TestAutomaticGrid",\n', ""),
    },
  },
  recordJoined: {
    before: "full",
    now: "full",
    files: {
      "scripts/go-race-exempt.json": swap(
        "sha256:95dc438db45d2a67",
        "sha256:95dc438db45d2a68",
      ),
    },
  },
  // Tests, documentation, durations, machinery, an unknown path.
  spec: {
    before: "some",
    now: "some",
    files: { "tests/detail.spec.ts": append("// 917\n") },
  },
  helper: {
    before: "some",
    now: "some",
    files: { "tests/help-tiers.ts": append("// 917\n") },
  },
  goTest: {
    before: "none",
    now: "none",
    files: { "physical/landings_test.go": append("// 917\n") },
  },
  removedSpec: {
    before: "none",
    now: "none",
    files: { "tests/four-legend.spec.ts": null },
  },
  docs: {
    before: "none",
    now: "none",
    files: { "docs/usage.md": append("\n917\n") },
  },
  durations: {
    before: "none",
    now: "none",
    files: {
      "tests/test-durations.json": json((d) => ({
        ...d,
        "admission.spec.ts": 93,
      })),
    },
  },
  ci: {
    before: "full",
    now: "full",
    files: { ".github/workflows/ci.yml": append("# 917\n") },
  },
  planner: {
    before: "full",
    now: "full",
    files: { "scripts/verify-plan.mjs": append("// 917\n") },
  },
  unknown: {
    before: "full",
    now: "full",
    files: { "web/probe.917": "?\n" },
  },
};
