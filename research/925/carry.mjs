// The experiment: which of an earlier revision's Chromium results could a
// corrected candidate keep? Nothing in the shipped commands uses this.
//
// Everything starts from `whole`, the plan of the current candidate against
// its current merge base. `delta`, the plan of the candidate against the
// revision the earlier results are of, only says which might survive. A
// result kept is never called run: each unit has one state and one reason.
//   run      executes on the candidate, here
//   remote   CI proved it on this exact tree (#920's rule, unchanged)
//   carried  a result of an earlier tree, named with it
//
// Three rules, from the strictest:
//   identity  everything a browser test loads is the same in both trees
//   composed  the planner's claim about the correction, refused whenever
//             the pull request's earlier part reaches what every page loads
//   claim     the planner's claim about the correction alone
import { effectiveUnits } from "../../scripts/verify-plan.mjs";
import { trustedPath } from "../../scripts/verify-reuse.mjs";

export const rules = ["identity", "composed", "claim"];
const gallery = "chromium:tests/gallery.spec.ts";
const everySpec = (plan) =>
  Boolean(plan.full) ||
  plan.selected.some((s) =>
    s.reasons.some((r) => r.startsWith("every spec: ")),
  );

// Why nothing of `prior` can be kept, or null. `prior` holds what ran on one
// tree: { tree, dirty, complete, base, planner, policy, digest, units:
// Map(unit -> { how, cases: Map(case -> outcome) }) }.
export function priorProblem({ whole, earlier, delta, prior, expectDigest }) {
  if (!prior) return "there is no earlier record";
  if (!prior.tree || !prior.units || !prior.base)
    return "the earlier record names no tree, base or results";
  if (prior.digest !== expectDigest)
    return "the earlier record is not the one that was made";
  if (prior.complete !== true) return "the earlier run did not finish";
  if (prior.dirty) return "the earlier run had uncommitted work";
  if (
    whole.source?.working &&
    Object.values(whole.source.working).some(Boolean)
  )
    return "the candidate has uncommitted work";
  if (delta.base?.tree !== prior.tree)
    return "the correction was not compared with the tree that ran";
  if (delta.source?.candidateTree !== whole.source?.candidateTree)
    return "the correction ends at another tree than the candidate";
  if (earlier.source?.candidateTree !== prior.tree)
    return "the earlier plan is of another tree";
  if (prior.base.mergeBase !== whole.base?.mergeBase)
    return "the merge base has changed";
  if (whole.base?.moved) return "main has moved";
  for (const side of ["planner", "policy"])
    if (prior[side] !== whole[side].revision) return `the ${side} has changed`;
  const trusted = [...whole.changes, ...delta.changes]
    .flatMap((c) => [c.path, c.from])
    .find((p) => p && trustedPath(p));
  if (trusted) return `${trusted} decides what runs or how it is built`;
  if (delta.full)
    return `the correction expands to the full suite (${delta.full.reasons[0].reason})`;
  return null;
}

// `listing`: Map(unit -> Set(case)), the candidate's own test list.
export function dispose({
  whole,
  earlier,
  delta,
  prior,
  listing,
  remote = new Set(),
  rule,
  expectDigest = prior?.digest,
}) {
  const out = new Map();
  const problem = priorProblem({ whole, earlier, delta, prior, expectDigest });
  const byHand = new Set((whole.additions ?? []).map((a) => a.unit));
  const reached = effectiveUnits(delta);
  const product = delta.classes.some((c) => c === "product" || c === "artwork");
  const owesArtwork = whole.obligations.some((o) => o.id === "thumbnails");
  for (const unit of [...effectiveUnits(whole)].sort()) {
    const run = (reason) => out.set(unit, { state: "run", reason });
    if (!unit.startsWith("chromium:"))
      run("only Chromium spec files are considered");
    else if (byHand.has(unit)) run("added by hand");
    else if (unit === gallery && owesArtwork)
      run("checks the artwork this run draws");
    else if (remote.has(unit))
      out.set(unit, {
        state: "remote",
        reason: "CI proved it on this exact tree",
      });
    else if (problem) run(problem);
    else if (reached.has(unit)) run("the correction reaches it");
    else if (rule === "identity" && product)
      run("the correction changes the build it loads");
    else if (rule === "composed" && product && everySpec(earlier))
      run(
        "the earlier part of the pull request reaches every page, so the correction may too",
      );
    else {
      const was = prior.units.get(unit);
      const now = listing.get(unit);
      const bad = was && [...was.cases].find(([, o]) => o !== "passed");
      if (!was) run("it has no earlier result");
      else if (was.how !== "run") run(`it was ${was.how} there, not run`);
      else if (!now?.size) run("the candidate lists no such test");
      else if (
        now.size !== was.cases.size ||
        [...now].some((c) => !was.cases.has(c))
      )
        run("its cases have changed");
      else if (bad) run(`a case ${bad[1]} there`);
      else
        out.set(unit, {
          state: "carried",
          from: prior.tree,
          reason: `passed on tree ${prior.tree.slice(0, 12)}; the correction does not select it`,
        });
    }
  }
  return out;
}
export const count = (d) => {
  const n = { run: 0, remote: 0, carried: 0 };
  for (const [u, x] of d) if (u.startsWith("chromium:")) n[x.state]++;
  return n;
};

// What a `make verify-change` record can establish by itself: nothing. It
// keeps names, not cases, and `specsSeen` counts a skip as seen.
export function localRecordProblem(record) {
  const lacks = [];
  if (!record.cases)
    lacks.push("no outcome per case, so a skip or a retry looks like a pass");
  if (!record.environment) lacks.push("no browser, Go or platform version");
  if (record.route?.kind === "full")
    lacks.push("no spec file named: the full route records only `full`");
  if (record.leftToCi?.units?.length)
    lacks.push(
      `${record.leftToCi.units.length} Chromium spec files pending, never run`,
    );
  if (!record.signature) lacks.push("nothing to show it was not edited");
  return lacks;
}
