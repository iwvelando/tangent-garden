import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// CI's Chromium shards, packed by each spec file's recorded duration.
// Playwright's own --shard splits the alphabetical list of tests into
// blocks of equal count, so a run of heavy files (the every-preset sweeps,
// the spatial studies) makes one shard far slower than the rest. Here each
// spec file goes, longest first, to the shard with the least time so far, and
// the slowest shards then trade files until none ends sooner for it.
// Every spec file on disk is placed, so a new file is never left out; one
// with no recorded duration counts as the average until maintenance records
// it. `make schedule-report` says when a refresh is warranted
// (docs/contributing.md, Schedule maintenance).

const here = dirname(fileURLToPath(import.meta.url));

// The spec files in tests/ that the Chromium project runs, sorted.
export function specFiles(ignore: RegExp): string[] {
  return readdirSync(here)
    .filter((f) => f.endsWith(".spec.ts") && !ignore.test(f))
    .sort();
}

// The files split into `total` shards of about equal recorded time.
export function packShards(
  files: string[],
  durations: Record<string, number>,
  total: number,
): string[][] {
  const known = files.filter((f) => durations[f] !== undefined);
  const average = known.length
    ? known.reduce((s, f) => s + durations[f], 0) / known.length
    : 1;
  const time = (f: string) => durations[f] ?? average;
  const order = [...files].sort(
    (a, b) => time(b) - time(a) || (a < b ? -1 : a > b ? 1 : 0),
  );
  const shards = Array.from({ length: total }, () => ({
    load: 0,
    files: [] as string[],
  }));
  for (const f of order) {
    // The least loaded shard, the first of equals. Of shards still at 0 s,
    // the one with fewest files: files recorded at 0 s would otherwise all
    // join the first, leaving others nothing to run, which Playwright fails
    // as "No tests found" (#878). Only such files leave a shard with files
    // at 0 s, so this changes no packing of positive durations.
    const shard = shards.reduce((best, s) =>
      s.load < best.load ||
      (s.load === 0 && best.load === 0 && s.files.length < best.files.length)
        ? s
        : best,
    );
    shard.load += time(f);
    shard.files.push(f);
  }
  const packed = shards.map((s) => s.files.sort());
  balanceOrder(packed, Object.fromEntries(files.map((f) => [f, time(f)])));
  return packed;
}

// Shards of equal sums still end apart, since a shard's two workers take its
// files in name order (shardSeconds): a long file late in the alphabet runs
// on alone. While it helps, the slowest shard gives a file to another, or
// trades one for another's, taking the change that leaves the slower of the
// two soonest done. Its only file never goes, since that would end no sooner.
// Each step leaves both shards ending before the slowest did, so it stops,
// and the first of equal changes keeps it repeatable.
function balanceOrder(shards: string[][], durations: Record<string, number>) {
  const ends = shards.map((s) => shardSeconds(s, durations));
  for (;;) {
    const slow = ends.indexOf(Math.max(...ends));
    let best = ends[slow];
    let change: (() => void) | undefined;
    for (let other = 0; other < shards.length; other++) {
      if (other === slow) continue;
      for (const mine of shards[slow])
        for (const theirs of [undefined, ...shards[other]]) {
          const swap = (files: string[], out?: string, add?: string) => [
            ...files.filter((f) => f !== out),
            ...(add ? [add] : []),
          ];
          const a = swap(shards[slow], mine, theirs);
          const after = [shardSeconds(a, durations)];
          if (after[0] >= best) continue;
          const b = swap(shards[other], theirs, mine);
          after.push(shardSeconds(b, durations));
          if (after[1] >= best) continue;
          best = Math.max(...after);
          change = () => {
            [shards[slow], shards[other]] = [a.sort(), b.sort()];
            [ends[slow], ends[other]] = after;
          };
        }
    }
    if (!change) return;
    change();
  }
}

// How long a shard's tests take on CI's two workers. Playwright gives the
// files, in name order, each to the first free worker, so a long file that
// starts late runs past half the shard's load: replaying archived runs' own
// file times this way reproduced every shard's test time within 1% (#668).
export function shardSeconds(
  files: string[],
  durations: Record<string, number>,
): number {
  const workers = [0, 0];
  for (const f of [...files].sort()) {
    const free = workers[0] <= workers[1] ? 0 : 1;
    workers[free] += durations[f];
  }
  return Math.max(...workers);
}

// The files of one shard, given as "current/total" (TEST_SHARD).
export function shardFiles(shard: string, ignore: RegExp): string[] {
  const m = /^([1-9]\d*)\/([1-9]\d*)$/.exec(shard);
  if (!m || Number(m[1]) > Number(m[2]))
    throw new Error(
      `TEST_SHARD must be "current/total", such as 2/6, not "${shard}".`,
    );
  const path = join(here, "test-durations.json");
  const durations = existsSync(path)
    ? JSON.parse(readFileSync(path, "utf8"))
    : {};
  return packShards(specFiles(ignore), durations, Number(m[2]))[
    Number(m[1]) - 1
  ];
}
