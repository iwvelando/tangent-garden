// Today's rules for a tree older than some files they name. A boundary's
// caller that a tree does not have yet cannot call anything, and a script
// test it lacks cannot run. Without this every older change would look
// broad for a reason that says nothing about it. Nothing else is relaxed.
import { execFileSync } from "node:child_process";
import * as policy from "../../scripts/verify-plan-policy.mjs";

const known = new Map();
const paths = (rev) => {
  if (!known.has(rev))
    known.set(
      rev,
      new Set(
        execFileSync("git", ["ls-tree", "-r", "--name-only", rev], {
          encoding: "utf8",
          maxBuffer: 2 ** 28,
        }).split("\n"),
      ),
    );
  return known.get(rev);
};
export function policyFor(...revs) {
  const has = (p) => revs.some((r) => paths(r).has(p));
  return {
    ...policy,
    engineBoundaries: Object.fromEntries(
      Object.entries(policy.engineBoundaries).map(([name, b]) => [
        name,
        { ...b, consumers: b.consumers.filter(has) },
      ]),
    ),
    rules: policy.rules.map((r) =>
      r.id === "race-record"
        ? {
            ...r,
            units: r.units.filter(
              (u) => !u.startsWith("script:") || has(u.slice(7)),
            ),
          }
        : r,
    ),
  };
}
