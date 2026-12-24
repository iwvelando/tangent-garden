// The rule on real evidence: #916's handoff and correction, with CI's own
// reports as the earlier results; #922, two runs of one tree that edits the
// machinery; and what the local records of both could show.
//   node research/925/history.mjs > research/925/data/history.json
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { effectiveUnits, makePlan } from "../../scripts/verify-plan.mjs";
import { assess, caseList } from "../../scripts/verify-reuse.mjs";
import { load } from "./capture.mjs";
import { count, dispose, localRecordProblem, rules } from "./carry.mjs";
import { policyFor } from "./policy.mjs";
import { git } from "./trees.mjs";

const units = (p, k) =>
  [...effectiveUnits(p)].filter((u) => u.startsWith(`${k}:`)).length;
const shape = (p) => ({
  full: p.full?.reasons.map((r) => r.reason) ?? null,
  chromium: units(p, "chromium"),
  webkit: units(p, "webkit"),
  go: units(p, "go"),
  script: units(p, "script"),
});
function evidence(run) {
  const s = load(run);
  s.state.candidate.untrusted = [];
  const proved = assess(s.state, s.wanted);
  const cases = caseList(s.state.listing);
  return {
    ...s,
    tree: s.state.candidate.tree,
    base: s.state.candidate.base,
    proved,
    cases,
  };
}
const asPrior = (e, plan) => ({
  tree: e.tree,
  dirty: false,
  complete: true,
  digest: "ci",
  base: { mergeBase: e.base.commit },
  planner: plan.planner.revision,
  policy: plan.policy.revision,
  units: new Map(
    [...e.proved.units]
      .filter(([, x]) => x.state === "credited")
      .map(([u]) => [
        u,
        {
          how: "run",
          cases: new Map(
            [...e.cases.get(u.slice(15)).keys()].map((c) => [c, "passed"]),
          ),
        },
      ]),
  ),
});
const listingOf = (e) =>
  new Map(e.wanted.map((u) => [u, new Set(e.cases.get(u.slice(15)).keys())]));
const compare = (base, H, C, runH, runC) => {
  const policy = policyFor(base, H, C);
  const plan = (b, h) => makePlan({ base: b, head: h, policy });
  const [whole, earlier, delta] = [plan(base, C), plan(base, H), plan(H, C)];
  // main has moved on since; the plans here compare with the base of the time.
  const [h, c] = [evidence(runH), evidence(runC)];
  const out = {
    whole: shape(whole),
    earlier: shape(earlier),
    correction: shape(delta),
    earlierProved:
      h.proved.units.size &&
      [...h.proved.units.values()].filter((x) => x.state === "credited").length,
    rules: {},
  };
  for (const rule of rules) {
    const d = dispose({
      whole,
      earlier,
      delta,
      prior: asPrior(h, whole),
      listing: listingOf(c),
      rule,
      expectDigest: "ci",
    });
    const kept = [...d]
      .filter(([, x]) => x.state === "carried")
      .map(([u]) => u);
    const reasons = {};
    for (const [u, x] of d)
      if (u.startsWith("chromium:") && x.state === "run")
        reasons[x.reason] = (reasons[x.reason] ?? 0) + 1;
    out.rules[rule] = {
      ...count(d),
      notPassedOnCorrection: kept.filter(
        (u) => c.proved.units.get(u)?.state !== "credited",
      ),
      reasons,
    };
  }
  return out;
};
const [, h922] = [0, evidence(50972798119)];
const records = readdirSync(join(import.meta.dirname, "data/records")).map(
  (f) => {
    const r = JSON.parse(
      readFileSync(join(import.meta.dirname, "data/records", f), "utf8"),
    );
    return {
      record: f,
      role: r.role,
      tree: r.candidate.tree.slice(0, 12),
      route: r.route.kind,
      executed: r.executed.length,
      lacks: localRecordProblem(r),
    };
  },
);
const m = git(["rev-parse", "e90b6701^"]);
console.log(
  JSON.stringify(
    {
      916: compare(
        "fa61eb07",
        "420a775a",
        "a2a50dea",
        50929652306,
        50933213666,
      ),
      922: {
        note: "one tree, verified twice; it edits the machinery",
        ...compare(
          m,
          "refs/research/pr922",
          "refs/research/pr922",
          50972798119,
          50972798119,
        ),
        tree: h922.tree.slice(0, 12),
      },
      records,
    },
    null,
    1,
  ),
);
