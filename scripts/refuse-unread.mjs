// Holds the script tests to the planner's word (#943). A rule whose effect
// is `none` (scripts/verify-plan-policy.mjs) says no check reads the files it
// matches, documentation among them, so a change to those alone runs nothing
// locally. `make test-scripts` and `make test-wasm` load this module before
// their tests, and a test that reads such a file fails, naming it: give the
// file a rule that plans the test, or stop reading it.
//
//   node --import ./scripts/refuse-unread.mjs --test <file>...
//
// It watches Node's own file reads, in the test and in any Node process the
// test starts with its environment. It does not see a file copied and read
// elsewhere, one read by Git or another program, or a directory listed.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { rules } from "./verify-plan-policy.mjs";

const root = join(import.meta.dirname, "..");

const refuse = (file) => {
  if (typeof file === "number") return; // Already open.
  const path = relative(
    root,
    resolve(file instanceof URL ? fileURLToPath(file) : String(file)),
  );
  if (!path || isAbsolute(path) || path.startsWith("..")) return;
  const name = path.split(sep).join("/");
  // Ignored by Git, so no change holds them.
  if (/^(?:node_modules|\.verification)\//.test(name)) return;
  const rule = rules.find((r) => r.test(name));
  if (rule?.effect !== "none") return;
  // Fails the process too, for a caller that takes the error for a missing
  // file and goes on.
  process.exitCode = 1;
  const problem = `${name} is read here, but the planner's rule "${rule.id}" says no check reads it (scripts/refuse-unread.mjs)`;
  console.error(problem);
  throw new Error(problem);
};

for (const [of, names] of [
  [fs, ["readFileSync", "readFile", "openSync", "open", "createReadStream"]],
  [fs.promises, ["readFile", "open"]],
])
  for (const name of names) {
    const read = of[name];
    of[name] = Object.assign(function (file, ...rest) {
      refuse(file);
      return read.call(this, file, ...rest);
    }, read);
  }
syncBuiltinESMExports();

// The Node processes a test starts watch too.
const load = `--import=${import.meta.url}`;
if (!process.env.NODE_OPTIONS?.includes(load))
  process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ""} ${load}`.trim();
