import { test, expect } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { packShards, shardFiles, shardSeconds, specFiles } from "./shards";

// CI's Chromium shards are packed by each spec file's recorded duration
// (tests/test-durations.json), not by test count: every spec file runs in
// exactly one shard whatever is recorded, and the recorded files balance.

const durations: Record<string, number> = JSON.parse(
  readFileSync("tests/test-durations.json", "utf8"),
);
const webkitOnly = /webkit\.spec\.ts$/;

// The browser job of CI's workflow, and the shard count its matrix runs.
function browserJob() {
  const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
  return workflow.match(/^  browser:[\s\S]*?(?=^  \w)/m)![0];
}
const configured = Number(browserJob().match(/total: \[(\d+)\]/)![1]);
const counts = (...totals: number[]) => [...new Set([...totals, configured])];

test("every Chromium spec file runs in exactly one shard", () => {
  const all = readdirSync("tests")
    .filter((f) => f.endsWith(".spec.ts") && !webkitOnly.test(f))
    .sort();
  expect(specFiles(webkitOnly)).toEqual(all);
  for (const total of counts(1, 2, 6, 8, 9, 10, 12)) {
    const shards = Array.from({ length: total }, (_, i) =>
      shardFiles(`${i + 1}/${total}`, webkitOnly),
    );
    for (const shard of shards) expect(shard.length).toBeGreaterThan(0);
    expect(shards.flat().sort()).toEqual(all);
  }
});

test("a file with no recorded duration is placed, at the average", () => {
  const shards = packShards(
    ["a.spec.ts", "b.spec.ts", "c.spec.ts", "new.spec.ts"],
    { "a.spec.ts": 20, "b.spec.ts": 10, "c.spec.ts": 10, "gone.spec.ts": 500 },
    2,
  );
  // The new file counts as 13⅓, the average of the three still on disk:
  // a (20) first, then the new file, then b with it and c with a.
  expect(shards).toEqual([
    ["a.spec.ts", "c.spec.ts"],
    ["b.spec.ts", "new.spec.ts"],
  ]);
});

// Discovery never depends on the record (#878): whatever durations say,
// every spec file on disk runs in exactly one shard and no shard is empty.
// Records go stale between maintenance refreshes, so each case here is one
// a pull request can meet: a new or renamed file, one split in two, a
// deleted file still recorded, a refresh that missed a shard, a file far
// heavier than recorded, or measured at zero.
test("every spec file runs in exactly one shard, whatever the durations record", () => {
  const all = specFiles(webkitOnly);
  const records: Record<string, Record<string, number>> = {
    missing: {},
    partial: Object.fromEntries(
      Object.entries(durations).filter((_, i) => i % 2),
    ),
    renamed: Object.fromEntries(
      Object.entries(durations).map(([file, s]) => [`old-${file}`, s]),
    ),
    deleted: { ...durations, "gone.spec.ts": 5000 },
    heavy: {
      ...durations,
      [all[0]]: 100 * Math.max(...Object.values(durations)),
    },
    zero: Object.fromEntries(all.map((file) => [file, 0])),
  };
  for (const [name, record] of Object.entries(records))
    for (const total of counts(2, 12)) {
      const shards = packShards(all, record, total);
      expect(shards.flat().sort(), `${name}, ${total} shards`).toEqual(all);
      for (const shard of shards)
        expect(shard.length, `${name}, ${total} shards`).toBeGreaterThan(0);
    }
});

// A file split in two, or renamed, takes the average of the files still on
// disk until a refresh records it; the old name's duration counts for
// nothing, so a stale record neither inflates nor deflates the estimate.
test("split and renamed files are placed at the average of the files on disk", () => {
  const record = { "a.spec.ts": 30, "b.spec.ts": 10, "whole.spec.ts": 600 };
  const split = [
    "a.spec.ts",
    "b.spec.ts",
    "whole-1.spec.ts",
    "whole-2.spec.ts",
  ];
  // The parts count 20 each: a (30) first, then the parts and b.
  expect(packShards(split, record, 2)).toEqual([
    ["a.spec.ts", "b.spec.ts"],
    ["whole-1.spec.ts", "whole-2.spec.ts"],
  ]);
});

// A slower or faster runner scales every duration alike, and the packing
// compares only sums and orders, so it places every file where it did. Twice is
// exact in binary; another factor rounds sums apart that were equal, as those
// with a new file's average are, and a tie then falls the other way.
test("a uniformly slower runner leaves the packing unchanged", () => {
  const files = specFiles(webkitOnly);
  const slower = Object.fromEntries(
    Object.entries(durations).map(([file, s]) => [file, s * 2]),
  );
  for (const total of counts(2, 6, 12))
    expect(packShards(files, slower, total)).toEqual(
      packShards(files, durations, total),
    );
});

test("packing is the same every time, whatever order files are listed in", () => {
  const files = specFiles(webkitOnly);
  const once = packShards(files, durations, 6);
  expect(packShards([...files].reverse(), durations, 6)).toEqual(once);
});

// Only recorded files are packed here: a new file has no duration to
// balance, and the packer would place it at the average while the loads
// counted it as nothing, judging a packing the shards don't run. A new
// file runs at the average until maintenance records it (docs/contributing.md,
// Schedule maintenance); the margin test below counts it at that average.
test("the recorded durations pack into shards of about equal length", () => {
  const files = specFiles(webkitOnly).filter((f) => f in durations);
  const total = files.reduce((s, f) => s + durations[f], 0);
  for (const n of counts(6, 8, 9, 10, 12)) {
    const loads = packShards(files, durations, n).map((shard) =>
      shard.reduce((s, f) => s + durations[f], 0),
    );
    expect(Math.max(...loads)).toBeLessThanOrEqual((1.05 * total) / n);
  }
});

// A shard's two workers take its files in name order (shardSeconds), so
// shards of equal sums can still end minutes apart: with every sum within 1%
// of an even split, the slowest was 10% past it (#864). The packer balances
// that time, so ordering costs little over an even split among the workers.
test("ordering keeps every shard near an even split of the workers", () => {
  const files = specFiles(webkitOnly).filter((f) => f in durations);
  const total = files.reduce((s, f) => s + durations[f], 0);
  for (const n of counts(8, 10, 12)) {
    const times = packShards(files, durations, n).map((shard) =>
      shardSeconds(shard, durations),
    );
    expect(Math.max(...times)).toBeLessThanOrEqual((1.02 * total) / (2 * n));
  }
});

test("a long file that would start last trades places", () => {
  // By sums alone m joins b and c, and starts after both: 30 s. Trading it
  // for a, which starts first, ends both shards at 20 s.
  const seconds = {
    "a.spec.ts": 20,
    "b.spec.ts": 10,
    "c.spec.ts": 10,
    "m.spec.ts": 20,
    "z.spec.ts": 20,
  };
  const shards = packShards(Object.keys(seconds), seconds, 2);
  expect(Math.max(...shards.map((s) => shardSeconds(s, seconds)))).toBe(20);
});

test("CI's Chromium shards retain five minutes of slow-runner margin", () => {
  const browser = browserJob();
  const shards = browser.match(/shard: \[([^\]]+)\]/)![1].split(",");
  expect(shards.map(Number)).toEqual(
    Array.from({ length: configured }, (_, i) => i + 1),
  );
  const limit = Number(browser.match(/timeout-minutes: (\d+)/)![1]);
  // A minute and a half of setup (the median of 94 archived runs was about
  // 80 s), the shard's files on two workers in name order, and the
  // documented one-third slow-runner allowance. New files use the packer's
  // mean estimate until CI records them.
  const files = specFiles(webkitOnly);
  const known = files.filter((file) => file in durations);
  const average =
    known.reduce((sum, file) => sum + durations[file], 0) / known.length;
  const estimate = Object.fromEntries(
    files.map((file) => [file, durations[file] ?? average]),
  );
  const slowest = Math.max(
    ...packShards(files, durations, shards.length).map((shard) =>
      shardSeconds(shard, estimate),
    ),
  );
  const predicted = 1.5 + (slowest / 60) * (4 / 3);
  expect(predicted).toBeLessThanOrEqual(limit - 5);
});

// WebKit's tests run in one job on one worker, and macOS runners differ: over
// 62 passing runs the job took 9 to 20 minutes, 14 on average. The slowest
// (run 49139150273, #849) was stopped at 20.5 minutes with 8 of its 168
// tests to go, about 21.5 minutes in all. Keep the same 5 minutes over it as
// the Chromium shards keep; when a slower run comes, record it here.
test("the webkit job's limit leaves 5 minutes over its slowest run", () => {
  const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
  const job = workflow.match(/^  webkit:[\s\S]*?(?=^  \w)/m)![0];
  const limit = Number(job.match(/^    timeout-minutes: (\d+)$/m)![1]);
  const slowest = 21.5;
  expect(slowest).toBeLessThanOrEqual(limit - 5);
});

// The account runs at most 20 jobs at once, macOS included. A pull request
// run starts `changes`, `check` and every race and Chromium shard together,
// and `webkit` takes the runner `changes` leaves, so one more would leave a
// lone run queued behind itself (#668).
test("a pull request run's jobs fit the account's 20 concurrent runners", () => {
  const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
  const jobs = new Map(
    workflow
      .slice(workflow.search(/^jobs:\n/m))
      .split(/^(?=  [\w-]+:)/m)
      .slice(1)
      .map((job): [string, string] => [job.match(/^  ([\w-]+):/)![1], job]),
  );
  // `reuse` runs only on main. Every other job that waits for nothing else
  // starts at once, whether or not `verify` requires it.
  expect(jobs.get("reuse")).toMatch(
    /^    if: github.event_name != 'pull_request'$/m,
  );
  jobs.delete("reuse");
  expect(jobs.get("verify")).toMatch(
    /^    needs: \[reuse, changes, check, race, browser, webkit\]$/m,
  );
  // `changes` is the only job `webkit` waits for, and it waits for nothing.
  expect(jobs.get("webkit")).toMatch(/^    needs: \[reuse, changes\]$/m);
  expect(jobs.get("changes")).not.toMatch(/^    needs:/m);
  const first = [...jobs].filter(([, job]) => {
    const needs = job.match(/^    needs: (.+)$/m)?.[1].match(/[\w-]+/g) ?? [];
    return needs.every((name) => name === "reuse");
  });
  expect(first.map(([name]) => name)).toEqual(
    expect.arrayContaining(["changes", "check", "race", "browser"]),
  );
  const runners = first.map(([name, job]) => {
    if (!/^      matrix:/m.test(job)) return 1;
    const total = job.match(/^        total: \[(\d+)\]$/m);
    expect(total, `${name}'s matrix needs a total`).not.toBeNull();
    return Number(total![1]);
  });
  expect(runners.reduce((sum, n) => sum + n, 0)).toBeLessThanOrEqual(20);
});

// `verify` is the one required check, so it must fail whenever a test job
// did not pass, and excuse a skipped one only for the reason it was skipped.
test("verify excuses a skipped webkit only when changes found it irrelevant", () => {
  const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
  const verify = workflow.match(/^  verify:[\s\S]*?(?=^  \w)/m)![0];
  const script = verify
    .match(/^        run: \|\n((?:          .*\n|\n)+)/m)![1]
    .replace(/^ {10}/gm, "");
  const passes = (env: Record<string, string>) =>
    spawnSync("bash", ["-e", "-c", script], {
      env: {
        PATH: process.env.PATH,
        REUSED: "",
        CHANGES: "success",
        WEBKIT_RELEVANT: "true",
        RESULTS: "success success success",
        WEBKIT: "success",
        ...env,
      },
    }).status === 0;

  expect(passes({})).toBe(true);
  expect(passes({ WEBKIT: "skipped", WEBKIT_RELEVANT: "false" })).toBe(true);
  // A test job skipped for any other reason, or failed, fails verify.
  expect(passes({ WEBKIT: "skipped" })).toBe(false);
  expect(passes({ WEBKIT: "skipped", WEBKIT_RELEVANT: "" })).toBe(false);
  expect(passes({ RESULTS: "success skipped success" })).toBe(false);
  expect(
    passes({ RESULTS: "success skipped success", WEBKIT_RELEVANT: "false" }),
  ).toBe(false);
  for (const result of ["failure", "cancelled", "abandoned"]) {
    expect(passes({ WEBKIT: result })).toBe(false);
    expect(passes({ WEBKIT: result, WEBKIT_RELEVANT: "false" })).toBe(false);
    expect(passes({ RESULTS: `success ${result} success` })).toBe(false);
  }
  // `changes` must itself pass, so a broken decision never goes unnoticed.
  expect(passes({ CHANGES: "failure" })).toBe(false);
  expect(passes({ CHANGES: "skipped", REUSED: "48605614623" })).toBe(false);
  // On main, `reuse` found a passing run of this tree and skipped every test.
  expect(
    passes({
      REUSED: "48591462015",
      RESULTS: "skipped skipped skipped",
      WEBKIT: "skipped",
    }),
  ).toBe(true);
});

// Playwright gives a shard's files, in name order, each to the first free
// worker, so a long file that starts late outlasts half the shard's load.
test("a shard's time follows its two workers, files in name order", () => {
  const seconds = { "a.spec.ts": 10, "b.spec.ts": 10, "z.spec.ts": 30 };
  // a and b start together; z follows a on the first worker.
  expect(shardSeconds(["z.spec.ts", "b.spec.ts", "a.spec.ts"], seconds)).toBe(
    40,
  );
  // Started first, the long file runs beside the others.
  expect(
    shardSeconds(["a.spec.ts", "b.spec.ts", "c.spec.ts"], {
      "a.spec.ts": 30,
      "b.spec.ts": 10,
      "c.spec.ts": 10,
    }),
  ).toBe(30);
  expect(shardSeconds([], seconds)).toBe(0);
});

test("a malformed shard is refused", () => {
  for (const shard of ["", "3", "0/6", "7/6", "2/0", "a/b", "1.5/6"])
    expect(() => shardFiles(shard, webkitOnly)).toThrow(/TEST_SHARD/);
});

// Evaluates the subset of GitHub's expression syntax the workflow's
// concurrency settings use: context paths, string and number literals,
// parentheses, `==`, `!=`, `&&` and `||`. As in Actions, a missing property is
// null, `&&` and `||` return an operand, strings compare ignoring case, and
// null interpolates as an empty string.
type Value = string | number | boolean | null | object;
function evaluate(expression: string, context: Record<string, unknown>) {
  const tokens = expression.match(
    /'(?:[^']|'')*'|&&|\|\||[=!]=|[()]|[^\s()=!&|']+/g,
  )!;
  // `match` skips what it cannot read, such as a `!` that inverts the rest.
  const bare = (text: string) => text.replace(/\s+/g, "");
  expect(bare(tokens.join("")), `unreadable: ${expression}`).toBe(
    bare(expression),
  );
  let at = 0;
  const truthy = (v: Value) => v !== null && v !== false && v !== 0 && v !== "";
  const equal = (a: Value, b: Value) =>
    typeof a === "string" && typeof b === "string"
      ? a.toLowerCase() === b.toLowerCase()
      : a === b;
  const operand = (): Value => {
    const token = tokens[at++];
    if (token === "(") {
      const value = or();
      expect(tokens[at++]).toBe(")");
      return value;
    }
    if (token.startsWith("'")) return token.slice(1, -1).replace(/''/g, "'");
    if (/^\d+$/.test(token)) return Number(token);
    if (token === "true" || token === "false") return token === "true";
    let value: unknown = context;
    for (const key of token.split("."))
      value = (value as Record<string, unknown> | null)?.[key] ?? null;
    return value as Value;
  };
  const comparison = (): Value => {
    const left = operand();
    if (tokens[at] !== "==" && tokens[at] !== "!=") return left;
    const negate = tokens[at++] === "!=";
    return equal(left, operand()) !== negate;
  };
  const and = (): Value => {
    let value = comparison();
    while (tokens[at] === "&&") {
      at++;
      const right = comparison();
      value = truthy(value) ? right : value;
    }
    return value;
  };
  const or = (): Value => {
    let value = and();
    while (tokens[at] === "||") {
      at++;
      const right = and();
      value = truthy(value) ? value : right;
    }
    return value;
  };
  const value = or();
  expect(at, `unparsed: ${tokens.slice(at).join(" ")}`).toBe(tokens.length);
  return value;
}
function interpolate(text: string, context: Record<string, unknown>) {
  const inner = text.trim().replace(/^"(.*)"$/, "$1");
  return inner.replace(/\$\{\{(.*?)\}\}/g, (_, expression: string) => {
    const value = evaluate(expression, context);
    return value === null ? "" : String(value);
  });
}

test("a newer head cancels only its own pull request's older run", () => {
  const workflow = readFileSync(".github/workflows/ci.yml", "utf8");
  const block = workflow.match(/^concurrency:\n((?:[ \t]+.*\n)+)/m);
  expect(
    block,
    "ci.yml needs a workflow-level concurrency group",
  ).not.toBeNull();
  const group = block![1].match(/^\s+group:\s*(.+)$/m)![1];
  const cancel = block![1].match(/^\s+cancel-in-progress:\s*(.+)$/m)![1];

  let runs = 0;
  const trigger = (
    event: string,
    extra: { pr?: number; fork?: boolean; branch?: string } = {},
  ) => {
    const run = String(48000000000 + ++runs);
    const context = {
      github: {
        workflow: "Verify",
        event_name: event,
        run_id: run,
        repository: "iwvelando/tangent-garden",
        ref:
          extra.pr === undefined
            ? "refs/heads/main"
            : `refs/pull/${extra.pr}/merge`,
        head_ref: extra.pr === undefined ? "" : (extra.branch ?? "topic"),
        event:
          extra.pr === undefined
            ? {}
            : {
                pull_request: {
                  number: extra.pr,
                  head: {
                    ref: extra.branch ?? "topic",
                    repo: {
                      full_name: extra.fork
                        ? "someone/tangent-garden"
                        : "iwvelando/tangent-garden",
                    },
                  },
                },
              },
      },
    };
    const cancels = interpolate(cancel, context);
    expect(["true", "false"]).toContain(cancels);
    return { group: interpolate(group, context), cancels: cancels === "true" };
  };

  // Successive heads of one pull request share a group, and the newer run
  // cancels the older; a fork's pull request is identified the same way.
  const first = trigger("pull_request", { pr: 667 });
  const second = trigger("pull_request", { pr: 667 });
  expect(second).toEqual(first);
  expect(first.cancels).toBe(true);
  const fork = trigger("pull_request", { pr: 668, fork: true, branch: "main" });
  expect(
    trigger("pull_request", { pr: 668, fork: true, branch: "main" }),
  ).toEqual(fork);

  // Distinct pull requests proceed independently, even when a fork's branch
  // has the same name as another pull request's.
  const other = trigger("pull_request", { pr: 669, branch: "main" });
  expect(new Set([first.group, fork.group, other.group]).size).toBe(3);

  // Every push to main and every manual run has its own group, and cancels
  // nothing, so neither a pull request nor a later push stops a deployment,
  // its smoke test or a requested run, or replaces it while it is pending.
  const pushes = [trigger("push"), trigger("push")];
  const manual = [trigger("workflow_dispatch"), trigger("workflow_dispatch")];
  for (const run of [...pushes, ...manual]) expect(run.cancels).toBe(false);
  const groups = [first, fork, other, ...pushes, ...manual].map((r) => r.group);
  expect(new Set(groups).size).toBe(groups.length);
  for (const g of groups) expect(g).toMatch(/^Verify-/);

  // A main run whose run ID equals a pull request's number keeps its own group.
  const push = trigger("push");
  const sameNumber = 48000000000 + runs;
  expect(push.group).toContain(String(sameNumber));
  expect(push.group).not.toBe(
    trigger("pull_request", { pr: sameNumber }).group,
  );

  // Deployments still queue behind each other rather than canceling.
  const deploy = workflow.match(/^  deploy:[\s\S]*?(?=^  \w)/m)![0];
  expect(deploy).toMatch(
    /concurrency:\n\s+group: deploy\n\s+cancel-in-progress: false\n/,
  );
});
