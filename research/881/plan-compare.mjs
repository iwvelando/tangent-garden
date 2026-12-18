#!/usr/bin/env node
// Research for #881: what `make verify-plan` selects for representative
// changes with gallery.spec.ts whole and with it split
// (research/881/split-gallery.mjs).
//
//   node research/881/plan-compare.mjs <worktree> <original> <split> <out.json>
//
// For each change, the worktree checks out each base, makes the change,
// commits it locally (never pushed) and plans HEAD against that base. The
// result lists the Chromium spec files selected under each base.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [wt, original, split, out] = process.argv.slice(2);
const git = (...a) =>
  execFileSync("git", a, { cwd: wt, encoding: "utf8" }).trim();
const comment = (file) => () =>
  appendFileSync(join(wt, file), "\n// x881 synthetic change\n");
const changes = {
  "gallery artwork": () =>
    appendFileSync(join(wt, "web/examples/thumbnails.json"), "\n"),
  "3D module (web/spatial/sight.ts)": comment("web/spatial/sight.ts"),
  "4D module (web/tesseract/objects.ts)": comment("web/tesseract/objects.ts"),
  "relief workshop (web/relief/model.ts)": comment("web/relief/model.ts"),
  "escape-time preview (web/escape/render.ts)": comment("web/escape/render.ts"),
  "atlas queue (web/atlas-queue.ts)": comment("web/atlas-queue.ts"),
  "finite engraving (web/planar-family.ts)": comment("web/planar-family.ts"),
  "shell (web/main.tsx)": comment("web/main.tsx"),
  "test helper (tests/member-stepper.ts)": comment("tests/member-stepper.ts"),
};
const result = [];
for (const [name, make] of Object.entries(changes)) {
  const row = { change: name };
  for (const [label, base] of [
    ["original", original],
    ["split", split],
  ]) {
    git("checkout", "-q", "--detach", base);
    make();
    git("add", "-A");
    git(
      "-c",
      "user.name=research",
      "-c",
      "user.email=research@invalid",
      "commit",
      "-qm",
      `x881 synthetic: ${name}`,
    );
    const json = join(wt, ".verification", "x881-plan.json");
    execFileSync(
      "node",
      [
        "scripts/verify-plan.mjs",
        "--head",
        "HEAD",
        "--base",
        base,
        "--json",
        json,
        "--quiet",
      ],
      { cwd: wt, stdio: "ignore" },
    );
    const plan = JSON.parse(readFileSync(json, "utf8"));
    row[label] = {
      full: plan.full?.reasons?.length
        ? plan.full.reasons
        : (plan.full ?? null),
      class: plan.class,
      chromium: plan.selected
        .map((s) => s.unit)
        .filter((u) => u.startsWith("chromium:"))
        .map((u) => u.slice("chromium:tests/".length)),
    };
  }
  result.push(row);
  console.log(
    `${name}: ${row.original.chromium.length} → ${row.split.chromium.length} Chromium files`,
  );
}
git("checkout", "-q", "--detach", split);
writeFileSync(out, JSON.stringify(result, null, 2) + "\n");
