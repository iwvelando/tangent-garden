// node research/917/mutate.mjs — breaks today's rules one at a time in
// copies and reruns combined.test.mjs: every fault must fail it.
import { execFile } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
const root = join(import.meta.dirname, "../..");
const faults = {
  control: ["verify-change.mjs", "", ""],
  "record gaps ignored": [
    "verify-change.mjs",
    "...(s.raceRecord ? exemptionGaps(record, s.raceRecord) : []),",
    "",
  ],
  "a failed run hands files on": [
    "verify-change.mjs",
    "  handsOn(record) ? (record.leftToCi?.units ?? []) : [];",
    "  record.leftToCi?.units ?? [];",
  ],
  "owed files not run here": [
    "verify-change.mjs",
    "if (owed.length) await timed(s.owed(owed), { stream: true });",
    "",
  ],
  "vanished files accepted": [
    "verify-change.mjs",
    "return [...s.units, ...(s.extra ?? [])].filter((u) => !seen.has(u));",
    "return [];",
  ],
  "a moved base keeps credit": [
    "verify-reuse.mjs",
    "if (live.base !== c.base.commit)",
    "if (false)",
  ],
  "an edit during the run is not seen": [
    "verify-change.mjs",
    'if (changed.length)\n      fail(\n        "stale"',
    'if (false)\n      fail(\n        "stale"',
  ],
  "recheck takes an implementer's record": [
    "verify-change.mjs",
    'all.filter((r) => r.role === "reviewer")',
    "all",
  ],
  "recheck passes a red Verify": [
    "verify-change.mjs",
    'if (reply.run?.conclusion !== "success")',
    "if (false)",
  ],
};
const base = join(root, ".verification/research-917");
const one = ([name, [file, from, to]], i) =>
  new Promise((done) => {
    const dir = join(base, `m${i}`);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(join(dir, "research"), { recursive: true });
    cpSync(join(root, "scripts"), join(dir, "scripts"), { recursive: true });
    cpSync(join(root, "tests/shards.ts"), join(dir, "tests/shards.ts"));
    cpSync(join(root, "research/917"), join(dir, "research/917"), {
      recursive: true,
    });
    const f = join(dir, "scripts", file),
      text = readFileSync(f, "utf8");
    if (from && text.split(from).length !== 2)
      throw new Error(`${name}: ${text.split(from).length - 1} places`);
    writeFileSync(f, from ? text.replace(from, () => to) : text);
    execFile(
      "node",
      ["--test", "--test-reporter=tap", "research/917/combined.test.mjs"],
      { cwd: dir, encoding: "utf8", maxBuffer: 2 ** 26 },
      (_, out) => {
        const failed = [...out.matchAll(/^not ok \d+ - (.*)$/gm)].map(
          (m) => m[1],
        );
        rmSync(dir, { recursive: true, force: true });
        done({ name, failed });
      },
    );
  });
const all = await Promise.all(Object.entries(faults).map(one));
for (const { name, failed } of all)
  console.log(
    `${failed.length ? "caught  " : "passes  "} ${name}${failed.length ? `: ${failed.join(" | ")}` : ""}`,
  );
if (process.argv[2])
  writeFileSync(process.argv[2], JSON.stringify(all, null, 1) + "\n");
