// Recomputes CI's native shard placement at the checked-out commit, without
// CI artifacts: the plan depends only on `go test -list` and
// scripts/go-race-durations.json (docs/contributing.md, Race shards).
// node research/886/model/placement.mjs > placement.json   (from the repo root)
import { execFileSync } from "node:child_process";
const { inventory, packShards } = await import(`${process.cwd()}/scripts/go-race.mjs`);
const { readFileSync } = await import("node:fs");
const durations = JSON.parse(readFileSync("scripts/go-race-durations.json", "utf8"));
const listing = execFileSync("go", ["test", "-cover", "-list", ".", "./..."], { encoding: "utf8", maxBuffer: 1 << 26 });
const shards = packShards(inventory(listing), durations, 6);
const out = {};
shards.forEach((s, i) => { for (const t of s) out[`${t.pkg} ${t.name}`] = i + 1; });
console.log(JSON.stringify(out));
