// node history.mjs <dir of the planner before> [out.json]
// Real changes under the rules before #917 and today's: whole pull requests
// (merge against its first parent) and a reviewer's correction alone.
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { policyFor } from "./policy.mjs";
import { git } from "./trees.mjs";
const root = git(["rev-parse", "--show-toplevel"]);
const planners = {
  before: await import(`${resolve(process.argv[2])}/verify-plan.mjs`),
  now: await import(`${root}/scripts/verify-plan.mjs`),
};
const rows = [
  ["#916", "92a40ed5^1", "92a40ed5"],
  ["#916 correction alone", "420a775a", "a2a50dea"],
  ["#922", "e90b6701^1", "e90b6701"],
  ["#927", "df0deb3b^1", "df0deb3b"],
  ["#928", "fde8975d^1", "fde8975d"],
  ["#931", "42eacb22^1", "42eacb22"],
  ["#934", "3accc0bd^1", "3accc0bd"],
  ["#935", "fc989208^1", "fc989208"],
  ["#936", "3e18c35b^1", "3e18c35b"],
  ["#937", "052bd6df^1", "052bd6df"],
  ["#937 correction alone", "fabe1ece", "54b950ed"],
  ["#938", "5b4c3bc2^1", "5b4c3bc2"],
  ["#940", "6628d8d7^1", "6628d8d7"],
];
const out = rows.map(([name, base, head]) => {
  const one = (w) => {
    const p = planners[w].makePlan({
      cwd: root,
      mode: "commit",
      base,
      head,
      ...(w === "now" && { policy: policyFor(base, head) }),
    });
    const n = (k) => p.selected.filter((s) => s.unit.startsWith(k)).length;
    return {
      route: p.full ? "full" : "affected",
      chromium: n("chromium:"),
      webkit: n("webkit:"),
      go: n("go:"),
      why: p.full?.reasons.map((r) => r.path),
    };
  };
  const r = { name, before: one("before"), now: one("now") };
  const s = (x) => `${x.route} ${x.chromium}+${x.webkit} go ${x.go}`;
  console.log(
    name.padEnd(24),
    s(r.before).padEnd(26),
    s(r.now),
    (r.now.why ?? []).slice(0, 3).join(" "),
  );
  return r;
});
if (process.argv[3])
  writeFileSync(process.argv[3], JSON.stringify(out, null, 1) + "\n");
