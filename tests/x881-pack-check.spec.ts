import { test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { packShards, shardSeconds, specFiles } from "./shards";

// Research for #881, not for merge: the TypeScript packer's prediction for
// the committed durations, to check research/881/pack.py against.
test("x881: the committed durations' slowest Chromium shard", () => {
  const durations = JSON.parse(
    readFileSync("tests/test-durations.json", "utf8"),
  ) as Record<string, number>;
  const files = specFiles(/webkit\.spec\.ts$|^x881-/).filter(
    (f) => durations[f] !== undefined,
  );
  const ends = packShards(files, durations, 12)
    .map((s) => shardSeconds(s, durations))
    .sort((a, b) => b - a);
  console.log(`x881 pack: slowest ${ends[0]}, next ${ends[1]}`);
});
