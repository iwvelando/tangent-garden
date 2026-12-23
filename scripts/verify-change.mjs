// The local verification of a change (#880): plan the working tree with
// the verification planner (scripts/verify-plan.mjs, #879) and run what
// the plan selects, the evidence only a local run supplies, and nothing
// else. Remote CI stays exhaustive and compares the same plan with every
// test's outcome (scripts/verify-observe.mjs), so the reviewer can start
// while it runs.
//
//   make verify-change                         plan and run the working tree
//   make verify-change ARGS="--dry-run"        show the route, run nothing
//   make verify-change ARGS="--dry-run --head <rev>"  a commit's route
//   make verify-change ARGS="--local"          leaves no spec file to CI
//   make verify-change ARGS="--role reviewer"  a reviewer's run, which
//       takes the Chromium spec files CI has proved on this exact tree
//   make verify-change ARGS="--role reviewer --local"  runs those here too
//   make verify-change ARGS="--role reviewer --wait <minutes>"  waits for
//       unfinished shards that long, 0 not at all
//   make verify-change ARGS="--recheck"        before merge: do the last
//       run's credits still hold, and is Verify green?
//   make verify-change ARGS="--plan <plan.json>"  a saved, widened plan
//
// A plan takes one of four routes (`route`): Markdown alone runs nothing;
// durations alone run `make check-durations`, #878's whole gate; a plan
// that expands to the full suite (an unknown path, the machinery that
// decides what runs, the toolchain, no trustworthy comparison, or a
// widening to `full`) runs `make pre-pr`, the deliberate full route; and
// anything else runs the plan's units (`stagesFor`). Each unit runs by its
// exact name, and the run fails when a selected spec file or Go package
// leaves no result in its report, or a target the change exempts from the
// race pass or returns to it ran otherwise (#919), so nothing the plan
// selected can vanish on the way to the runner. The run builds the app once, regenerates the
// whole gallery when the plan owes artwork (until #875 decides otherwise),
// rebuilds only when that changed `web/examples`, serves each browser
// stage its own preview, and fails when the candidate changes under it.
//
// A reviewer's run on the affected route does its local work first, then
// asks scripts/verify-reuse.mjs which of its Chromium spec files a pull
// request run has proved on this exact tree (#920). It runs the others, and
// reads the evidence again at the end: whatever no longer holds runs too.
// The artwork's gallery check and any spec file added by hand always run
// here, and no other route or role asks CI anything.
//
// An implementer's run on the affected route leaves the same files to the
// pull request's own CI when that is expected to finish them sooner than
// this machine (`leaveToCi`, #930). They are pending: the record lists them
// apart from what ran, none is a pass, and the reviewer's run owes each.
//
// It writes a record and the pull request's verification section under
// .verification/verify-change (ignored by Git). docs/contributing.md,
// Verification plan, describes the routes and the handoff.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { localPool } from "./go-race.mjs";
import { digestTree, makeRunner, workingTree } from "./pre-pr.mjs";
import { repository } from "./verify-observe.mjs";
import {
  effectiveUnits,
  explain,
  makePlan,
  staleness,
  widen,
} from "./verify-plan.mjs";
import * as defaultPolicy from "./verify-plan-policy.mjs";
import {
  candidateState,
  ciSeconds,
  groupReasons,
  leaveToCi,
  listCases,
  localSeconds,
  packing,
  reader,
  scheduleOf,
  settle,
  trustedProblems,
} from "./verify-reuse.mjs";
import {
  changedPackages,
  describeChange,
  exemptionGaps,
  exemptionSkips,
  goCounts,
} from "./race-record.mjs";

export const recordSchema = "tangent-garden/verify-change-record";
export const recordVersion = 1;

const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const short = (sha) => (sha ? sha.slice(0, 12) : "unknown");
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const nameOf = (unit) => unit.slice(unit.indexOf(":") + 1);

// ---------------------------------------------------------------------------
// The route a plan takes.

// The base the plan compared with, for make check-durations, which
// compares with origin/main unless told otherwise.
const baseArgs = (plan) =>
  plan.base?.ref && plan.base.ref !== "origin/main"
    ? [`BASE=${plan.base.ref}`]
    : [];

export function route(plan) {
  const additions = plan.additions ?? [];
  const asked = additions.filter(
    (a) => a.unit === "full" || a.unit === "local:pre-pr",
  );
  if (
    !plan.source ||
    plan.full ||
    asked.length ||
    (plan.selected ?? []).some((s) => s.unit === "full")
  )
    return {
      kind: "full",
      command: "make pre-pr",
      args: ["pre-pr"],
      reasons: [
        ...(plan.full?.reasons ?? []).map(
          (r) => `${r.path ? `${r.path} ` : ""}${r.reason}`,
        ),
        ...asked.map((a) => `the ${a.role} asked for ${a.unit}: ${a.reason}`),
      ],
    };
  const widened = additions.some(
    (a) => !a.unit.startsWith("local:") || runnable.has(a.unit.slice(6)),
  );
  if (plan.class === "durations" && !widened)
    return {
      kind: "durations",
      command: "make check-durations",
      args: ["check-durations", ...baseArgs(plan)],
      reasons: ["only shard durations change: #878's whole local gate"],
    };
  const units = [...effectiveUnits(plan)].filter(
    (u) => !u.startsWith("local:"),
  );
  const runs = [...owedBy(plan)].some((id) => runnable.has(id));
  if (!units.length && !runs)
    return {
      kind: "none",
      command: null,
      reasons: [
        plan.class === "docs"
          ? "documentation and settings that no build or test reads"
          : "the plan selects no check",
      ],
    };
  return {
    kind: "affected",
    command: "make verify-change",
    reasons: ["the plan's affected checks"],
  };
}

// Local obligations a command can meet, which a widening asks this run to
// meet: the gallery, the WebKit spec files and the durations gate.
const runnable = new Set(["thumbnails", "webkit", "check-durations"]);

// Local obligations a plan owes, by id: the planner's and any added.
const owedBy = (plan) =>
  new Set([
    ...(plan.obligations ?? []).map((o) => o.id),
    ...(plan.additions ?? [])
      .filter((a) => a.unit.startsWith("local:"))
      .map((a) => a.unit.slice(6)),
  ]);

// ---------------------------------------------------------------------------
// The stages a plan's units map onto, each unit in exactly one.

export function stagesFor(
  plan,
  {
    darwin,
    parallel = true,
    reportDir = join(".verification", "verify-change", "reports"),
    platform = process.platform,
    reuse = false,
    leave = false,
  },
) {
  const units = [...effectiveUnits(plan)]
    .filter((u) => u !== "full" && !u.startsWith("local:"))
    .sort(order);
  const of = (kind) => units.filter((u) => u.startsWith(`${kind}:`));
  const checks = of("check").map(nameOf);
  const owed = owedBy(plan);
  const quick = [
    ["format", "format-check"],
    ["typecheck", "typecheck"],
    ["vet", "vet"],
  ]
    .filter(([c]) => checks.includes(c))
    .map(([c, target]) => ({
      name: target,
      args: [target],
      units: [`check:${c}`],
    }));
  const scripts = of("script").length
    ? {
        name: "test-scripts",
        args: [
          "test-scripts",
          `SCRIPT_TESTS=${of("script").map(nameOf).join(" ")}`,
        ],
        units: of("script"),
      }
    : null;
  const go = of("go").length
    ? {
        name: "test-go",
        args: ["test-go", `GO_PACKAGES=${of("go").map(nameOf).join(" ")}`],
        env: { RACE_TIMINGS: join(reportDir, "go-timings.json") },
        units: of("go"),
        // The exemptions the change adds or returns, which the run's record
        // must bear out (scripts/race-record.mjs, #919).
        raceRecord: plan.raceRecord ?? null,
        stream: true,
      }
    : null;
  // Full regeneration until #875 decides otherwise: the artwork interface
  // a narrower generator would replace. Its gallery check runs after it.
  const thumbnails = owed.has("thumbnails")
    ? {
        name: "thumbnails",
        args: ["thumbnails"],
        artwork: "full",
        units: [],
        stream: true,
      }
    : null;
  const gallery = "chromium:tests/gallery.spec.ts";
  const chromium = of("chromium");
  // What CI can stand in for: a reviewer's run looks for these there first
  // (`reuse`), and an implementer's may leave them to it (`leave`). Not the
  // artwork's gallery check, which reads what this run drew, nor a file
  // asked for by hand.
  const byHand = new Set((plan.additions ?? []).map((a) => a.unit));
  const remote = chromium.filter(
    (u) => !byHand.has(u) && !(thumbnails && u === gallery),
  );
  const fromCi = reuse ? remote : [];
  const pending = leave ? remote : [];
  const here = chromium.filter(
    (u) => !fromCi.includes(u) && !pending.includes(u),
  );
  const extra = thumbnails && !chromium.includes(gallery) ? [gallery] : [];
  const webkit = of("webkit");
  // WebKit asked for without WebKit units (local:webkit): every WebKit
  // spec file the plan knows of.
  const webkitExtra =
    owed.has("webkit") && !webkit.length
      ? [...(plan.selected ?? []), ...(plan.excluded ?? [])]
          .map((x) => x.unit)
          .filter((u) => u.startsWith("webkit:"))
          .sort(order)
      : [];
  const gaps = [];
  const skipped = [];
  const runsWebkit = webkit.length + webkitExtra.length > 0 && darwin;
  if (webkit.length + webkitExtra.length && !darwin) {
    gaps.push(
      `WebKit not run on ${platform}: CI's webkit job runs ${plural(webkit.length + webkitExtra.length, "spec file")} on macOS`,
    );
    skipped.push(...webkit);
  }
  const needsBuild =
    checks.includes("build") ||
    checks.includes("wasm") ||
    here.length + fromCi.length + extra.length > 0 ||
    runsWebkit ||
    Boolean(thumbnails);
  const build = needsBuild
    ? {
        name: "build",
        args: ["build"],
        units: checks.includes("build") ? ["check:build"] : [],
      }
    : null;
  const wasm = checks.includes("wasm")
    ? {
        name: "test-wasm",
        args: ["test-wasm", "SKIP_WASM=1"],
        units: ["check:wasm"],
      }
    : null;
  const after = [];
  if (thumbnails)
    after.push({
      name: "rebuild",
      args: ["build", "SKIP_WASM=1"],
      onlyIfChanged: true,
      units: [],
      stream: true,
    });
  const files = (list) => list.map(nameOf).sort(order).join(" ");
  const browserStage = (units, extra, { name, report }) => ({
    name,
    args: ["test-browser", "SKIP_BUILD=1", "REPORTER=dot,json"],
    env: {
      TEST_FILES: files([...units, ...extra]),
      PLAYWRIGHT_JSON_OUTPUT_NAME: join(reportDir, `${report}.json`),
    },
    browser: "chromium",
    // This build on a preview of its own (scripts/pre-pr.mjs,
    // stageEnvironment), never a server already running or BASE_URL.
    preview: true,
    units,
    extra,
    stream: true,
  });
  if (here.length + extra.length)
    after.push(
      browserStage(here, extra, {
        name: "test-browser",
        report: "chromium-report",
      }),
    );
  if (runsWebkit)
    after.push({
      name: "test-webkit",
      args: [
        "test-webkit",
        "SKIP_BUILD=1",
        "REPORTER=dot,json",
        ...(parallel ? ["LOCAL_WEBKIT_JOBS=3"] : []),
      ],
      env: {
        TEST_FILES: files([...webkit, ...webkitExtra]),
        PLAYWRIGHT_JSON_OUTPUT_NAME: join(reportDir, "webkit-report.json"),
      },
      browser: "webkit",
      preview: true,
      units: webkit,
      extra: webkitExtra,
      stream: true,
    });
  if (owed.has("check-durations"))
    after.push({
      name: "check-durations",
      args: ["check-durations", ...baseArgs(plan)],
      units: [],
    });
  // Last, so that CI works while the local stages do.
  if (fromCi.length)
    after.push({
      name: "ci-evidence",
      units: fromCi,
      fromCi: true,
      // The files CI did not prove, and those whose proof was lost since.
      owed: (units) =>
        browserStage(units, [], {
          name: "test-browser-owed",
          report: "chromium-owed-report",
        }),
      lost: (units) =>
        browserStage(units, [], {
          name: "test-browser-lost",
          report: "chromium-lost-report",
        }),
    });
  return {
    quick,
    scripts,
    go,
    build,
    wasm,
    thumbnails,
    after,
    gaps,
    skipped,
    pending,
  };
}

const stageList = (stages) =>
  [
    ...stages.quick,
    stages.scripts,
    stages.go,
    stages.build,
    stages.wasm,
    stages.thumbnails,
    ...stages.after,
  ].filter(Boolean);

// Every plan unit the stages account for: run, left to CI as a gap, or left
// pending there.
export function stageUnits(stages) {
  return [
    ...new Set([
      ...stageList(stages).flatMap((s) => s.units),
      ...stages.skipped,
      ...stages.pending,
    ]),
  ].sort(order);
}

// ---------------------------------------------------------------------------
// What ran, from the reports.

// The spec files a Playwright JSON report holds at least one test of, in
// the given project and with a reported outcome (a skip counts):
// Chromium's results are no evidence for WebKit, and an entry naming no
// project or outcome is evidence of nothing.
export function specsSeen(report, env) {
  const seen = new Set();
  const walk = (suite, file) => {
    for (const spec of suite.specs ?? [])
      for (const t of spec.tests ?? [])
        if (t.projectName === env && typeof t.status === "string")
          seen.add(`${env}:tests/${file}`);
    for (const child of suite.suites ?? []) walk(child, file);
  };
  for (const suite of report?.suites ?? []) walk(suite, suite.file);
  return new Set([...seen].sort(order));
}

// The selected Go packages a local record (go-race.mjs --local,
// RACE_TIMINGS) does not show run: in each pass that lists the package
// (`planned`), at least one of its tests, in a record that finished. A
// pass whose build leaves a package's tests out owes nothing for it, and
// the race pass owes nothing for the targets the record names as exempt
// (scripts/go-race-exempt.json, #888).
export function goMissing(record, units) {
  const module = defaultPolicy.goModule;
  const pkgOf = (u) => {
    const dir = u.slice(3);
    return dir ? `${module}/${dir}` : module;
  };
  if (!record) return units.map((u) => `${u} (no record)`);
  if (record.complete !== true)
    return units.map((u) => `${u} (the record is incomplete)`);
  const missing = [];
  for (const u of units) {
    const pkg = pkgOf(u);
    const passes = ["race", "native"].filter((pass) =>
      record.planned ? record.planned[pass]?.includes(pkg) : true,
    );
    if (!passes.length) {
      missing.push(`${u} (Go listed no tests)`);
      continue;
    }
    for (const pass of passes) {
      const entry = record[pass]?.[pkg];
      const ran = Object.keys(entry?.tests ?? {});
      // A record that names what was due owes all of it; an older one, at
      // least one test. Only the race pass leaves exempt targets out.
      const due = entry?.planned;
      const exempt = pass === "race" && entry?.exempt?.length > 0;
      const owed = due
        ? due.some((name) => !ran.includes(name))
        : !ran.length && !exempt;
      if (owed) missing.push(`${u} (${pass})`);
    }
  }
  return missing;
}

// ---------------------------------------------------------------------------
// The runner. Stages overlap as in make pre-pr (#845): the quick checks,
// the script tests, Go and the build together, then the engine checks and
// the gallery, which may start its 2D and 4D pages beside Go; the browser
// suites run one at a time afterward. A failure stops everything still
// running, and a stop (Ctrl-C) is recorded as such.

export async function runChange({
  stages,
  run,
  now,
  digest,
  dirty,
  changedSince,
  readReport,
  readGo,
  log,
  parallel = true,
  // Asks CI for `wanted` units: scripts/verify-reuse.mjs's `settle`.
  settle: askCi = null,
  controller = new AbortController(),
}) {
  const all = stageList(stages);
  const start = now();
  const times = [];
  const results = [];
  const messages = [];
  const vanished = [];
  const done = new Set();
  const { signal } = controller;
  let failed;
  const fail = (name, message) => {
    if (failed) return;
    failed = name;
    if (message) {
      messages.push(message);
      log(message);
    }
    controller.abort();
  };
  // A stage that passed must also show a result for each spec file or Go
  // package it was given.
  const lost = (s) => {
    if (s.browser) {
      const seen = specsSeen(readReport(s), s.browser);
      return [...s.units, ...(s.extra ?? [])].filter((u) => !seen.has(u));
    }
    if (s.name === "test-go") {
      const record = readGo(s);
      return [
        ...goMissing(record, s.units),
        ...(s.raceRecord ? exemptionGaps(record, s.raceRecord) : []),
      ];
    }
    return [];
  };
  const timed = async (s, options = {}) => {
    if (signal.aborted) return;
    const t0 = now();
    let ok = false;
    try {
      ok = await run(s, { stream: Boolean(s.stream), signal, ...options });
    } catch (error) {
      if (!signal.aborted) log(error.stack ?? String(error));
    }
    ok = ok && !signal.aborted;
    if (ok) {
      let missing = [];
      try {
        missing = lost(s);
      } catch (error) {
        // Evidence that cannot be read fails this stage, which stops the
        // others, rather than escaping the run with no record.
        ok = false;
        const message = `${s.name} passed but its report could not be read (${String(error.message).split("\n")[0]}): what it ran is unknown`;
        messages.push(message);
        log(message);
      }
      if (missing.length) {
        ok = false;
        vanished.push(...missing);
        const message = `${s.name} passed but left no result for ${missing.join(", ")}: a selected test vanished between the plan and the runner`;
        messages.push(message);
        log(message);
      }
    }
    const seconds = (now() - t0) / 1000;
    // A stage still running when another failed, or the run was stopped,
    // did not fail: it was stopped, and did not run to its end.
    const stopped = !ok && signal.aborted;
    times.push({ name: s.name, seconds, offset: (t0 - start) / 1000, ok });
    results.push({
      name: s.name,
      units: s.units,
      ok,
      ...(stopped && { stopped }),
      seconds,
    });
    if (ok) done.add(s);
    else if (!signal.aborted) fail(s.name);
  };

  // What CI has proved is taken, and everything else in the stage runs
  // here, by what is missing from the credits and never by what a reply
  // says is owed. The credits are read again after that work.
  let reuse = null;
  const takeFromCi = async (s) => {
    // A drawing to commit makes this another tree, so the run has failed.
    const files = stages.thumbnails ? dirty() : "";
    if (files) {
      fail("gallery", `Commit the regenerated gallery files:\n${files}`);
      return;
    }
    const t0 = now();
    const ask = async (wanted, limit) => {
      const r = await askCi({ wanted, limit, signal });
      if (r.canceled) controller.abort();
      return r;
    };
    reuse = { ...(await ask(s.units)), lost: [], checkedAgain: false };
    const seconds = (now() - t0) / 1000;
    const offset = (t0 - start) / 1000;
    const ok = !signal.aborted;
    times.push({ name: s.name, seconds, offset, ok });
    results.push({ name: s.name, units: [], ok, seconds });
    const without = (credits, units) => {
      const held = new Set(credits.map((c) => c.unit));
      return units.filter((u) => !held.has(u));
    };
    if (!ok) reuse.credited = [];
    const owed = without(reuse.credited, s.units);
    if (!ok) return;
    if (owed.length) await timed(s.owed(owed), { stream: true });
    if (signal.aborted) return;
    if (owed.length && reuse.credited.length) {
      const first = reuse.credited.map((c) => c.unit);
      const again = await ask(first, 0);
      if (signal.aborted) {
        reuse.credited = [];
        return;
      }
      const lost = without(again.credited, first);
      reuse = {
        ...reuse,
        credited: again.credited,
        // A failure once shown stays, whatever this read can still say.
        failures: [...new Set([...reuse.failures, ...again.failures])],
        run: again.run ?? reuse.run,
        lost: again.owed.filter((o) => lost.includes(o.unit)),
        checkedAgain: true,
      };
      if (lost.length) {
        log(
          `verify-change: CI's evidence no longer holds for ${plural(lost.length, "spec file")}, so ${lost.length === 1 ? "it runs" : "they run"} here`,
        );
        await timed(s.lost(lost), { stream: true });
      }
    }
    if (!signal.aborted) done.add(s);
  };

  const before = stages.thumbnails ? digest() : null;
  const goDone = stages.go ? timed(stages.go, { stream: true }) : undefined;
  const checks = [...stages.quick, stages.scripts].filter(Boolean);
  const sequence = async () => {
    for (const s of checks) await timed(s);
  };
  const quickDone = parallel
    ? Promise.all(checks.map((s) => timed(s)))
    : sequence();
  if (!parallel) await quickDone;
  if (stages.build) await timed(stages.build);
  const checksDone = Promise.all([
    goDone,
    quickDone,
    stages.wasm ? timed(stages.wasm) : undefined,
  ]);
  if (!parallel) await checksDone;
  await Promise.all([
    checksDone,
    stages.thumbnails
      ? timed(stages.thumbnails, { stream: true, goDone, checksDone, parallel })
      : undefined,
  ]);

  let rebuilt = null;
  let guarded = false;
  for (const s of stages.after) {
    if (signal.aborted) break;
    if (s.onlyIfChanged) {
      rebuilt = digest() !== before;
      if (!rebuilt) continue;
    }
    if ((s.browser || s.fromCi) && !guarded) {
      guarded = true;
      const changed = changedSince();
      if (changed.length) {
        fail(
          "stale",
          `The candidate changed during the run (${changed.slice(0, 10).join(", ")}${changed.length > 10 ? ", …" : ""}): what ran no longer describes it. Plan and run again.`,
        );
        break;
      }
    }
    if (s.fromCi) await takeFromCi(s);
    else await timed(s, { stream: true });
  }
  if (!signal.aborted) {
    const changed = changedSince();
    if (changed.length)
      fail(
        "stale",
        `The candidate changed during the run (${changed.slice(0, 10).join(", ")}): what ran no longer describes it. Plan and run again.`,
      );
  }
  if (!signal.aborted && stages.thumbnails) {
    const files = dirty();
    if (files)
      fail("gallery", `Commit the regenerated gallery files:\n${files}`);
  }
  const canceled = signal.aborted && !failed;
  if (canceled) failed = "interrupted";
  times.sort((a, b) => a.offset - b.offset);
  times.push({ name: "verify-change", seconds: (now() - start) / 1000 });
  // What did not run to its end: stages started and then stopped, apart
  // from those never started.
  const started = new Set(results.map((r) => r.name));
  const notRun = failed
    ? all
        .filter((s) => !s.onlyIfChanged && !done.has(s) && s.name !== failed)
        .map((s) => s.name)
    : [];
  const stopped = notRun.filter((n) => started.has(n));
  const notStarted = notRun.filter((n) => !started.has(n));
  // Each pass's targets, from whatever record Go left, finished or not.
  let go = null;
  let raceSkips = [];
  if (stages.go && started.has("test-go"))
    try {
      const record = readGo(stages.go);
      go = goCounts(record);
      if (stages.go.raceRecord && !stages.go.raceRecord.refused)
        raceSkips = exemptionSkips(record, stages.go.raceRecord);
    } catch {
      // Unreadable: the stage has failed for it above.
    }
  return {
    ok: !failed,
    ...(failed && { failed }),
    canceled,
    times,
    results,
    notRun,
    stopped,
    notStarted,
    rebuilt,
    // What ran here: CI's stage holds units it may only have credited, and
    // those it did not were run by stages of their own.
    executed: [
      ...new Set([...done].flatMap((s) => (s.fromCi ? [] : s.units))),
    ].sort(order),
    reuse,
    extra: [...new Set([...done].flatMap((s) => s.extra ?? []))].sort(order),
    vanished: vanished.sort(order),
    go,
    raceSkips,
    messages,
  };
}

// ---------------------------------------------------------------------------
// The record and the handoff.

const evidenceText = {
  thumbnails: "Inspect the regenerated thumbnails in both themes",
};

export function changeRecord(result, context) {
  const {
    plan,
    planFile,
    route: rt,
    stages,
    role,
    head,
    startTree,
    endTree,
  } = context;
  const owed = owedBy(plan);
  const ran = new Set(result.results.filter((r) => r.ok).map((r) => r.name));
  const done = [];
  const evidence = [];
  if (rt.kind === "full" && result.ok)
    done.push(
      context.darwin
        ? "make pre-pr: check, thumbnails and the full Chromium and WebKit suites"
        : "make pre-pr: check, thumbnails and the full Chromium suite",
    );
  if (ran.has("thumbnails"))
    done.push(
      `Thumbnails regenerated in full${ran.has("test-browser") ? ", the gallery spec passed" : ""}${result.ok ? " and the gallery files are committed" : ""}`,
    );
  if (ran.has("test-webkit")) done.push("WebKit spec files on macOS");
  if (ran.has("check-durations")) done.push("make check-durations");
  const policyText = (id) =>
    defaultPolicy.obligations[id]?.text ??
    plan.obligations?.find((o) => o.id === id)?.text ??
    id;
  for (const id of [...owed].sort(order)) {
    if (id === "pre-pr" && rt.kind === "full" && result.ok) continue;
    if (id === "check-durations" && ran.has("check-durations")) continue;
    if (
      id === "webkit" &&
      (ran.has("test-webkit") ||
        (rt.kind === "full" && result.ok && context.darwin))
    )
      continue;
    if (id === "thumbnails") {
      if (!(ran.has("thumbnails") || (rt.kind === "full" && result.ok)))
        evidence.push({ id, text: policyText(id) });
      evidence.push({
        id: "thumbnails-inspection",
        text: evidenceText.thumbnails,
      });
      continue;
    }
    evidence.push({ id, text: policyText(id) });
  }
  // Every full route regenerates the gallery (make pre-pr), whatever its
  // plan lists: an unsafe comparison or a widening to full owes the
  // inspection too.
  if (
    rt.kind === "full" &&
    !evidence.some((e) => e.id === "thumbnails-inspection")
  )
    evidence.push({
      id: "thumbnails-inspection",
      text: evidenceText.thumbnails,
    });
  // The full route's cost is make pre-pr's own: its stages, their overlap
  // and its build, which make verification-report reads from this record.
  // Without a usable record of its own, the wrapper's stage stands.
  const own = rt.kind === "full" && result.inner?.stages?.length;
  const wrapper = result.times
    .filter((t) => t.name !== "verify-change")
    .map(({ name, offset, seconds, ok }) => ({ name, offset, seconds, ok }));
  if (result.ok && result.reuse?.credited.length)
    evidence.push({
      id: "ci-recheck",
      text: '`make verify-change ARGS="--recheck"` on the final head before merge: the files taken from CI still hold and Verify is green',
    });
  if (context.leftToCi?.units.length && handsOn(result))
    evidence.push({
      id: "reviewer-run",
      text: `The reviewer's \`make verify-change ARGS="--role reviewer"\` on the final head, whatever the last push changed, then \`ARGS="--recheck"\`: it takes each of the ${plural(context.leftToCi.units.length, "Chromium spec file")} pending in CI from there or runs it. No follow-up exception may reuse or complete this run, or an earlier one of the reviewer's`,
    });
  const gaps = [...(rt.kind === "affected" ? (stages?.gaps ?? []) : [])];
  if (rt.kind === "full" && !context.darwin)
    gaps.push(
      `WebKit not run on ${context.platform ?? process.platform}: CI's webkit job runs it on macOS`,
    );
  if (context.notApplied)
    gaps.push(
      `The saved plan of this tree added ${context.notApplied.units.join(", ")}, not run: it is stale (${context.notApplied.stale.join("; ")}), so widen the new plan again`,
    );
  if (plan.base?.moved)
    gaps.push(
      `The base has moved ${plural(plan.base.moved, "commit")} since the merge base: CI tests the merge with current main, so integrate it and run again before the handoff`,
    );
  if (!result.ok)
    gaps.push(
      result.canceled
        ? "The run was canceled: it verifies nothing past that point"
        : `The run failed at ${result.failed}: it verifies nothing past that point`,
    );
  return {
    schema: recordSchema,
    version: recordVersion,
    role,
    startedAt: context.startedAt,
    head,
    startTree,
    endTree,
    candidate: {
      tree: plan.source?.candidateTree ?? startTree,
      head: plan.source?.head ?? head,
      working: plan.source?.working ?? null,
    },
    base: plan.base
      ? {
          ref: plan.base.ref,
          commit: plan.base.commit,
          mergeBase: plan.base.mergeBase,
          moved: plan.base.moved,
        }
      : null,
    plan: {
      file: planFile ?? null,
      planner: plan.planner ?? null,
      policy: plan.policy ?? null,
      class: plan.class,
      classes: plan.classes ?? [],
      full: plan.full?.reasons ?? null,
      changes: (plan.changes ?? []).slice(0, 500),
      changeCount: (plan.changes ?? []).length,
      selected: (plan.selected ?? []).length,
      raceRecord: plan.raceRecord ?? null,
      additions: plan.additions ?? [],
    },
    route: rt,
    webkit: Boolean(context.darwin),
    parallel: context.parallel ?? null,
    ok: result.ok,
    failed: result.failed ?? null,
    canceled: Boolean(result.canceled),
    notRun: result.notRun,
    stopped: result.stopped ?? [],
    notStarted: result.notStarted ?? result.notRun,
    inner: result.inner ?? null,
    build: own
      ? (result.inner.build ?? null)
      : result.rebuilt === null || result.rebuilt === undefined
        ? null
        : result.rebuilt
          ? "rebuilt"
          : "reused",
    totalSeconds:
      result.times.find((t) => t.name === "verify-change")?.seconds ?? null,
    stages: own
      ? result.inner.stages.map(({ name, offset, seconds, ok }) => ({
          name,
          offset,
          seconds,
          ok,
        }))
      : wrapper,
    ...(own && { wrapper }),
    results: result.results,
    executed: result.executed,
    extra: result.extra ?? [],
    skipped: rt.kind === "affected" ? (stages?.skipped ?? []) : [],
    vanished: result.vanished,
    go: result.go ?? null,
    // Exemptions the change adds or returns that a pass only skipped.
    raceSkips: result.raceSkips ?? [],
    // What CI proved instead of this run, and why not the rest (#920).
    // Null for an implementer's run, which never asks.
    reuse: reuseRecord(result.reuse, context.reuse),
    // Chromium spec files left to the pull request's own CI, with the two
    // estimates, or why none was (#930). They did not run, and only a
    // reviewer's run can satisfy them. Null for a run that leaves none by
    // rule: a reviewer's, or one on another route.
    leftToCi: context.leftToCi ?? null,
    messages: result.messages,
    evidence: { done, owed: evidence },
    gaps,
    ci: "pending",
  };
}

// `asked` is how the run stood toward CI before any reply: null when it
// never asks, else its repository and why nothing was asked for.
function reuseRecord(reply, asked) {
  if (!asked) return null;
  return {
    repository: asked.repository ?? null,
    refused: [...(asked.refused ?? []), ...(reply?.refused ?? [])],
    run: reply?.run ?? null,
    waitedSeconds: reply?.waited ?? 0,
    checkedAgain: reply?.checkedAgain ?? false,
    credited: reply?.credited ?? [],
    ranHere: [...(reply?.owed ?? []), ...(reply?.lost ?? [])],
    failures: reply?.failures ?? [],
  };
}

// The section's account of CI's evidence, apart from what ran here.
function reuseLines(reuse) {
  const out = [];
  const { credited, run } = reuse;
  if (credited.length) {
    const cases = credited.reduce((n, c) => n + c.cases, 0);
    const link = reuse.repository
      ? `[run ${run.id}](https://github.com/${reuse.repository}/actions/runs/${run.id})`
      : `run ${run.id}`;
    const attempts = [...new Set(credited.map((c) => c.attempt))].sort();
    out.push(
      `- **Satisfied by CI, not run here:** ${plural(credited.length, "Chromium spec file")} (${plural(cases, "case")}), each passed the first time in ${link}, attempt ${attempts.join(" and ")}, whose shards tested merge \`${short(run.merge)}\` of this base and head, the same tree. Reading CI took ${Math.round(reuse.waitedSeconds)} s, any wait included${reuse.checkedAgain ? "; it was read again after the local work" : ""}.`,
    );
  } else out.push("- **Satisfied by CI, not run here:** nothing.");
  if (reuse.refused.length)
    out.push(`- **CI's results not used:** ${reuse.refused.join("; ")}.`);
  else if (reuse.ranHere.length)
    out.push(
      `- **Run here instead:** ${groupReasons(reuse.ranHere).join("; ")}.`,
    );
  if (reuse.failures.length)
    out.push(
      `- **Failed in CI on this tree:** ${reuse.failures.join("; ")}. No pass here clears it.`,
    );
  return out;
}

const minutes = (seconds) => Math.ceil(seconds / 60);

// The files a run left pending in CI, or none. A run that failed hands
// nothing on, unless it stopped only at the end, for pictures to commit.
const handsOn = ({ ok, failed }) => ok || failed === "gallery";
const pendingOf = (record) =>
  handsOn(record) ? (record.leftToCi?.units ?? []) : [];
const pendingText = (record) =>
  `${plural(pendingOf(record).length, "Chromium spec file")} ${pendingOf(record).length === 1 ? "is" : "are"} pending in CI, not passed`;

const listed = (items, n = 30) =>
  items.length > n
    ? `${items.slice(0, n).join(", ")} and ${items.length - n} more`
    : items.join(", ");

// The pull request's verification section: what was compared, what ran
// and how it went, the evidence still owed, the gaps and CI.
export function handoff(record) {
  const lines = [];
  const p = (s = "") => lines.push(s);
  const w = record.candidate.working;
  p("### Local verification");
  p();
  p(
    `\`make verify-change\` (${record.role}) on candidate tree \`${short(record.candidate.tree)}\` from \`${short(record.candidate.head)}\`` +
      (w
        ? ` (${w.staged} staged, ${w.unstaged} unstaged, ${w.untracked} untracked)`
        : "") +
      (record.base
        ? `, base \`${record.base.ref}\` at \`${short(record.base.commit)}\`, merge base \`${short(record.base.mergeBase)}\`.`
        : ", with no trustworthy base."),
  );
  p();
  const pl = record.plan;
  p(
    `- **Plan:** planner ${pl.planner?.version ?? "?"} \`${pl.planner?.revision ?? "?"}\`, policy ${pl.policy?.version ?? "?"} \`${pl.policy?.revision ?? "?"}\`; class \`${pl.class}\`${pl.classes.length > 1 ? ` (${pl.classes.join(", ")})` : ""}; ${plural(pl.changeCount, "changed path")}.`,
  );
  const rt = record.route;
  p(
    `- **Route:** ${
      rt.kind === "affected"
        ? "the plan's affected checks"
        : rt.kind === "full"
          ? "the full suite, `make pre-pr`"
          : rt.kind === "durations"
            ? "`make check-durations`, the durations-only gate"
            : "no build or test"
    }${rt.kind === "affected" ? "" : `: ${rt.reasons.join("; ")}`}.`,
  );
  p(
    `- **Additions:** ${
      pl.additions.length
        ? pl.additions
            .map((a) => `the ${a.role} added \`${a.unit}\`: ${a.reason}`)
            .join("; ")
        : "none"
    }.`,
  );
  if (rt.kind === "affected") {
    const of = (kind) =>
      record.executed.filter((u) => u.startsWith(`${kind}:`)).map(nameOf);
    // A summary line, and every unit behind it, however many.
    const parts = [
      of("check").length && `checks: ${of("check").join(", ")}`,
      of("chromium").length &&
        plural(of("chromium").length, "Chromium spec file"),
      of("webkit").length && plural(of("webkit").length, "WebKit spec file"),
      of("go").length &&
        `${plural(of("go").length, "Go package")} in both passes`,
      of("script").length && plural(of("script").length, "script test"),
      record.extra.length &&
        `added for the artwork: ${record.extra.join(", ")}`,
    ].filter(Boolean);
    p(
      `- **Ran:** ${parts.length ? parts.join("; ") : "nothing"} (every unit below).`,
    );
  }
  if (record.reuse) for (const line of reuseLines(record.reuse)) p(line);
  if (pendingOf(record).length)
    p(
      `- **Pending in CI, not run here:** ${plural(pendingOf(record).length, "Chromium spec file")}, left to this pull request's own CI, expected to finish them in about ${minutes(record.leftToCi.ciSeconds)} min against ${minutes(record.leftToCi.hereSeconds)} here. None has passed, and the reviewer's run owes each one.`,
    );
  else if (record.leftToCi?.units.length)
    p(
      `- **Not run:** ${plural(record.leftToCi.units.length, "Chromium spec file")} that would have been left to CI. This run did not pass, so it hands nothing on: run it again.`,
    );
  if (rt.kind === "affected" && pl.raceRecord)
    p(
      `- **Race record:** ${describeChange(pl.raceRecord)}.${
        record.raceSkips.length
          ? ` Skipped, so not shown to run: ${record.raceSkips
              .map(
                (x) =>
                  `${x.pkg.slice(x.pkg.indexOf("/") + 1)} ${x.test} (${x.pass}: ${x.reason})`,
              )
              .join(", ")}.`
          : ""
      }${
        record.ok && changedPackages(pl.raceRecord).length
          ? ` Every ${record.raceSkips.length ? "other " : ""}changed target has the results it owes.`
          : ""
      }`,
    );
  if (record.go) {
    const pass = (name) => {
      const n = record.go[name];
      return `${name}: ${n.discovered} targets, ${n.exempt} exempt, ${n.passed} passed, ${n.skipped} skipped, ${n.failed} failed, ${n.missing} with no result`;
    };
    p(
      `- **Go targets:** ${pass("race")}; ${pass("native")}${record.go.complete ? "" : " (the record is incomplete)"}.`,
    );
  }
  if (rt.kind === "full" && record.inner)
    p(
      `- **make pre-pr:** ${
        record.inner.ok
          ? "passed"
          : `make pre-pr failed at ${record.inner.failed}${record.inner.notRun.length ? `; not run: ${record.inner.notRun.join(", ")}` : ""}`
      }.`,
    );
  p(
    `- **Result:** ${
      record.ok
        ? record.reuse?.failures.length
          ? "passed here, though CI showed a failure on this tree"
          : pendingOf(record).length
            ? `passed for what ran here; ${pendingText(record)}`
            : "passed"
        : record.canceled
          ? "canceled"
          : `failed at ${record.failed}`
    }.${record.stopped.length ? ` Stopped: ${record.stopped.join(", ")}.` : ""}${record.notStarted.length ? ` Never started: ${record.notStarted.join(", ")}.` : ""}${record.vanished.length ? ` Vanished: ${record.vanished.join(", ")}.` : ""}`,
  );
  if (record.stages.length)
    p(
      `- **Stage times (wall clock, overlapping):** ${record.stages
        .map(
          (s) =>
            `${s.name} ${Math.round(s.seconds)} s (+${Math.round(s.offset)} s)`,
        )
        .join(", ")}; ${Math.round(record.totalSeconds ?? 0)} s in all.`,
    );
  p("- **Local evidence:**");
  for (const d of record.evidence.done) p(`  - Done: ${d}.`);
  for (const o of record.evidence.owed) p(`  - Owed: ${o.text}.`);
  if (!record.evidence.done.length && !record.evidence.owed.length)
    p("  - None owed.");
  p(`- **Gaps:** ${record.gaps.length ? record.gaps.join("; ") : "none"}.`);
  p(
    `- **Remote CI:** ${record.reuse?.run ? `run ${record.reuse.run.id}, attempt ${record.reuse.run.attempt}, was ${record.reuse.run.conclusion ?? record.reuse.run.status} when last read` : "pending"}. Every pull request run is exhaustive, and its \`observe\` job compares this plan with every result; the reviewer reads both.`,
  );
  if (record.executed.length && rt.kind === "affected") {
    p();
    p("<details><summary>Every unit run</summary>");
    p();
    for (const u of record.executed) p(`- \`${u}\``);
    for (const u of record.extra) p(`- \`${u}\` (for the artwork)`);
    p();
    p("</details>");
  }
  if (pendingOf(record).length) {
    p();
    p("<details><summary>Every spec file pending in CI</summary>");
    p();
    for (const u of pendingOf(record)) p(`- \`${u}\``);
    p();
    p("</details>");
  }
  if (record.reuse?.credited.length) {
    p();
    p("<details><summary>Every spec file satisfied by CI</summary>");
    p();
    for (const c of record.reuse.credited)
      p(
        `- \`${c.unit}\`: ${plural(c.cases, "case")}, shard ${c.shard}, attempt ${c.attempt}`,
      );
    p();
    p("</details>");
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Plans: a fresh one of the working tree, with what was added to it.

// The current plan with a saved plan's additions, each replayed as a
// widening of the current plan, which validates it. Nothing else of the
// saved plan counts: its selection, class and source could describe
// another state, or have been edited. A stale saved plan, of another tree,
// base or planner, is dropped, and `onStale` hears of its additions, which
// then do not run; `strict` (--plan) refuses it instead.
export function preparePlan({
  current,
  saved,
  strict = false,
  file = "the saved plan",
  onStale = () => {},
}) {
  if (!saved) return current;
  const stale = staleness(saved, current);
  if (stale) {
    if (strict)
      throw new Error(
        `${file} is stale:\n${stale.map((s) => `- ${s}`).join("\n")}\nplan again (make verify-plan) and widen the new plan`,
      );
    if (saved.additions?.length) onStale(saved.additions, stale);
    return current;
  }
  let plan = current;
  for (const a of saved.additions ?? [])
    try {
      plan = widen(plan, a);
    } catch (error) {
      throw new Error(`${file} adds ${a.unit}: ${error.message}`);
    }
  return plan;
}

function parseArgs(argv) {
  const opts = { role: "implementer" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      return argv[++i];
    };
    if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--base") opts.base = value();
    else if (a === "--head") opts.head = value();
    else if (a === "--plan") opts.plan = value();
    else if (a === "--role") opts.role = value();
    else if (a === "--local") opts.local = true;
    else if (a === "--recheck") opts.recheck = true;
    else if (a === "--wait") {
      const minutes = Number(value());
      if (!(minutes >= 0) || !Number.isFinite(minutes))
        throw new Error("--wait takes a number of minutes, 0 or more");
      opts.wait = minutes * 60;
    } else throw new Error(`unknown option ${a}`);
  }
  if (!["implementer", "reviewer"].includes(opts.role))
    throw new Error("--role is implementer or reviewer");
  // Only the working tree can be run; a commit's route can be shown.
  if (opts.head && !opts.dryRun)
    throw new Error(
      "--head shows a commit's route and needs --dry-run: only the working tree runs",
    );
  return opts;
}

const gitIn = (cwd) => (args, env) =>
  execFileSync("git", args, { cwd, encoding: "utf8", env });

const describe = (s) => {
  if (s.fromCi)
    return `${s.name}: ${plural(s.units.length, "spec file")} from CI's run of this exact tree where its results prove them, else make test-browser`;
  const files = s.env?.TEST_FILES?.split(" ") ?? [];
  return `${s.name}: make ${s.args.join(" ")}${
    files.length
      ? ` (${plural(files.length, "spec file")}: ${listed(files, 8)})`
      : ""
  }`;
};

// What an implementer's run of this plan leaves to CI, from the checkout
// alone. The change is compared with its merge base: what `main` has gained
// since is not its own.
function expectCi({ cwd, plan, units }) {
  return leaveToCi({
    units,
    schedule: scheduleOf(cwd),
    untrusted: trustedProblems({
      cwd,
      base: plan.base.mergeBase,
      tree: plan.source.candidateTree,
    }),
    ref: plan.base.ref,
  });
}

// CI's evidence for the working directory, read through `gh`. `refusal`
// says early why there can be none; `settle` takes what there is.
function ciEvidence({ cwd, env, base, units, log }) {
  const repo = repository(env, cwd);
  const { durations, names, total } = scheduleOf(cwd);
  const files = units.map((u) => u.slice(u.indexOf(":") + 1));
  let cases;
  const r = reader({
    repo,
    candidate: () => candidateState({ cwd, base, repo }),
    listing: () => (cases ??= listCases({ cwd, files })),
    packed: packing(names, durations),
    total,
  });
  return {
    repository: repo,
    refusal: () => r.refusal(),
    settle: (options) =>
      settle({
        gather: r.gather,
        localSeconds: (list) => localSeconds(list, durations),
        ciSeconds: (job, list) => ciSeconds(job, list, durations, Date.now()),
        log,
        ...options,
      }),
  };
}

// Before a merge: the reviewer's newest finished record of exactly this
// tree, whether each file it took from CI is still proved, and whether
// Verify is green. A failure after a pass decides; a canceled run finished
// nothing, so it is named and the one before it stands.
async function recheck({ dir, tree, evidence, log }) {
  const now = tree();
  const all = (existsSync(dir) ? readdirSync(dir) : [])
    .filter((f) => f.endsWith(".json"))
    .sort()
    .reverse()
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")))
    .filter((r) => r.schema === recordSchema && r.candidate?.tree === now);
  const own = all.filter((r) => r.role === "reviewer");
  const record = own.find((r) => !r.canceled);
  const stopped = own.length && own[0].canceled;
  const problems = [];
  let reply = null;
  const wanted = record?.reuse?.credited.map((c) => c.unit) ?? [];
  if (!record)
    problems.push(
      `no reviewer's record of tree ${short(now)} has finished${all.length && !own.length ? `, only an implementer's${pendingOf(all[0]).length ? `, which left ${plural(pendingOf(all[0]).length, "Chromium spec file")} pending in CI` : ""}` : ""}: run make verify-change ARGS="--role reviewer" on it`,
    );
  else if (!record.ok)
    problems.push(
      `the reviewer's newest finished run of tree ${short(now)} failed at ${record.failed} (${record.startedAt})`,
    );
  else {
    reply = await evidence(record.base, wanted).settle({ wanted, limit: 0 });
    problems.push(...reply.refused);
    if (!reply.refused.length) {
      const held = new Set(reply.credited.map((c) => c.unit));
      for (const unit of wanted)
        if (!held.has(unit))
          problems.push(
            `${unit}: ${reply.owed.find((o) => o.unit === unit)?.reason ?? "no longer proved"}`,
          );
      if (reply.run?.conclusion !== "success")
        problems.push(
          `Verify is ${reply.run?.conclusion ?? reply.run?.status ?? "missing"}: a merge needs it green`,
        );
    }
  }
  if (problems.length) {
    log(
      `verify-change: not ready to merge:\n${problems.map((p) => `- ${p}`).join("\n")}`,
    );
    return { code: 1, problems };
  }
  log(
    `Rechecked ${new Date().toISOString()}: on \`${short(record.head)}\`, tree \`${short(now)}\`, ${wanted.length ? `the ${plural(wanted.length, "spec file")} taken from CI still hold` : "nothing was taken from CI"} and Verify run ${reply.run.id}, attempt ${reply.run.attempt}, is green.${stopped ? " A newer reviewer run of this tree was canceled and proves nothing." : ""}`,
  );
  return { code: 0, problems };
}

// The command, with every effect injectable for the tests.
export async function verifyChange({
  argv = [],
  cwd = process.cwd(),
  env = process.env,
  log = (s) => console.log(s),
  darwin = process.platform === "darwin",
  parallel = !env.CI && localPool().slots >= 4,
  run,
  now = () => performance.now(),
  readReport,
  readGo,
  evidence = ciEvidence,
  expect = expectCi,
  controller = new AbortController(),
} = {}) {
  const opts = parseArgs(argv);
  const state = resolve(cwd, env.VERIFICATION_DIR ?? ".verification");
  const git = gitIn(cwd);
  const tree = () => workingTree(git);
  if (opts.recheck)
    return recheck({
      dir: join(state, "verify-change"),
      tree,
      evidence: (base, units) => evidence({ cwd, env, base, units, log }),
      log,
    });
  const startedAt = new Date().toISOString();
  const head = git(["rev-parse", "HEAD"]).trim();
  const current = makePlan({ cwd, base: opts.base, head: opts.head, tree });
  const planFile = current.source
    ? join(state, "plans", `${current.source.candidateTree}.json`)
    : null;
  // The fresh plan decides; a saved one adds only its validated widenings.
  const savedFile =
    opts.plan ?? (planFile && existsSync(planFile) ? planFile : null);
  // A stale saved plan's additions do not run. Say so, and keep that plan
  // as it is: it is the only record of what was added (#880 review).
  let notApplied = null;
  const plan = preparePlan({
    current,
    saved: savedFile ? JSON.parse(readFileSync(savedFile, "utf8")) : null,
    strict: Boolean(opts.plan),
    file: opts.plan ?? "the saved plan of this tree",
    onStale: (additions, stale) => {
      notApplied = { units: additions.map((a) => a.unit), stale };
      log(
        `verify-change: the saved plan of this tree is stale (${stale.join("; ")}), so its additions are not run: ${notApplied.units.join(", ")}. Plan again (make verify-plan) and widen the new plan.`,
      );
    },
  });
  if (planFile && !notApplied) {
    mkdirSync(dirname(planFile), { recursive: true });
    writeFileSync(planFile, JSON.stringify(plan, null, 2) + "\n");
  }
  const rt = route(plan);
  const reportDir = join(state, "verify-change", "reports");
  const stagesWith = (options) =>
    rt.kind === "affected"
      ? stagesFor(plan, { darwin, parallel, reportDir, ...options })
      : null;
  let stages = stagesWith();
  // Only a reviewer's run looks to CI, and only for spec files a plan
  // selected. Anything that rules it out leaves the run as it always was.
  let ci = null;
  let reuse = null;
  if (opts.role === "reviewer") {
    const units =
      stagesWith({ reuse: true })?.after.find((s) => s.fromCi)?.units ?? [];
    const refused = opts.local
      ? ["the reviewer asked for a wholly local run (--local)"]
      : rt.kind === "full"
        ? ["the full route runs everything here"]
        : !units.length
          ? ["the plan leaves no Chromium spec file to look for"]
          : [];
    reuse = { repository: null, refused };
    if (!refused.length && !opts.dryRun)
      try {
        ci = evidence({ cwd, env, base: plan.base, units, log });
        reuse.repository = ci.repository ?? null;
        reuse.refused = await ci.refusal().catch((error) => {
          if (error.final) throw error;
          // This only asks early. The local stages take minutes, and the
          // evidence is read after them with tries of its own.
          log(
            `verify-change: CI could not be read yet (${
              String(error.stderr || error.message)
                .trim()
                .split("\n")[0]
            }); it is asked again after the local stages`,
          );
          return [];
        });
      } catch (error) {
        reuse.refused = [error.message];
      }
    if (!reuse.refused.length) stages = stagesWith({ reuse: true });
  }
  // Only an implementer's run leaves files to CI, for the reviewer's to
  // take or run. Without a sound estimate, they run here.
  let leftToCi = null;
  if (opts.role === "implementer" && stages) {
    const left = stagesWith({ leave: true });
    const none = (reason) => ({
      units: [],
      reason,
      hereSeconds: null,
      ciSeconds: null,
    });
    if (opts.local) leftToCi = none("this run keeps everything here (--local)");
    else if (left.pending.length)
      try {
        leftToCi = expect({ cwd, plan, units: left.pending });
      } catch (error) {
        leftToCi = none(
          `no estimate could be made (${String(error.message).split("\n")[0]})`,
        );
      }
    if (leftToCi?.units.length) stages = left;
  }
  log(explain(plan));
  log(`Route: ${rt.command ?? "nothing to run"} (${rt.reasons.join("; ")})`);
  if (stages) for (const s of stageList(stages)) log(`  ${describe(s)}`);
  if (reuse?.refused.length)
    log(`CI's results are not used: ${reuse.refused.join("; ")}`);
  if (leftToCi?.units.length)
    log(
      `Left to CI: ${plural(leftToCi.units.length, "Chromium spec file")}, expected there in about ${minutes(leftToCi.ciSeconds)} min against ${minutes(leftToCi.hereSeconds)} here. They stay pending, owed by the reviewer's run; ARGS="--local" runs them here.`,
    );
  else if (leftToCi)
    log(`No Chromium spec file is left to CI: ${leftToCi.reason}`);
  if (opts.dryRun) return { code: 0, plan, route: rt, stages, leftToCi };

  const runner = run ?? makeRunner(log);
  // A report left by an earlier run must never stand for this one.
  const fresh = async (s, options) => {
    for (const file of [
      s.env?.PLAYWRIGHT_JSON_OUTPUT_NAME,
      s.env?.RACE_TIMINGS,
      s.env?.PRE_PR_RECORD,
    ])
      if (file) {
        mkdirSync(dirname(resolve(cwd, file)), { recursive: true });
        rmSync(resolve(cwd, file), { force: true });
      }
    return runner(s, options);
  };
  const readJson = (file) => {
    const path = resolve(cwd, file);
    return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
  };
  const startTree = current.source?.candidateTree ?? tree();
  let result;
  if (rt.kind === "affected") {
    result = await runChange({
      stages,
      run: fresh,
      now,
      parallel,
      controller,
      log,
      digest: () => digestTree(join(cwd, "web", "examples")),
      dirty: () => git(["status", "--porcelain", "web/examples"]),
      changedSince: () =>
        git(["diff-tree", "-r", "--name-only", startTree, tree()])
          .split("\n")
          .filter(Boolean)
          .filter((p) => !(stages.thumbnails && p.startsWith("web/examples/"))),
      readReport:
        readReport ?? ((s) => readJson(s.env.PLAYWRIGHT_JSON_OUTPUT_NAME)),
      readGo: readGo ?? ((s) => readJson(s.env.RACE_TIMINGS)),
      settle: ({ limit = opts.wait ?? null, ...options }) =>
        ci.settle({ limit, ...options }),
    });
  } else {
    const start = now();
    // The full route's make pre-pr writes its own record where this run
    // can read it, so a failure names what it stopped before.
    const innerFile = join(reportDir, "pre-pr.json");
    const one =
      rt.kind === "none"
        ? null
        : {
            name: rt.args[0],
            args: rt.args,
            units: [],
            stream: true,
            ...(rt.kind === "full" && { env: { PRE_PR_RECORD: innerFile } }),
          };
    let ok = true;
    if (one)
      try {
        ok = await fresh(one, { stream: true, signal: controller.signal });
      } catch (error) {
        log(error.stack ?? String(error));
        ok = false;
      }
    const canceled = controller.signal.aborted;
    ok = ok && !canceled;
    const seconds = (now() - start) / 1000;
    result = {
      ok,
      ...(!ok && { failed: canceled ? "interrupted" : one.name }),
      canceled,
      times: [
        ...(one ? [{ name: one.name, seconds, offset: 0, ok }] : []),
        { name: "verify-change", seconds },
      ],
      results: one ? [{ name: one.name, units: [], ok, seconds }] : [],
      notRun: [],
      stopped: [],
      notStarted: [],
      ...(rt.kind === "full" && { inner: innerRecord(readJson, innerFile) }),
      rebuilt: null,
      executed: ok && rt.kind === "full" ? ["full"] : [],
      vanished: [],
      messages: [],
    };
  }
  // Every route ran a check of the tree it planned. The full route's
  // gallery may be regenerated, which make pre-pr itself requires to be
  // committed; anything else changed means what ran describes another tree.
  const endTree = tree();
  if (rt.kind !== "affected" && result.ok) {
    const changed = git(["diff-tree", "-r", "--name-only", startTree, endTree])
      .split("\n")
      .filter(Boolean)
      .filter((p) => !(rt.kind === "full" && p.startsWith("web/examples/")));
    if (changed.length) {
      const message = `The candidate changed during the run (${changed.slice(0, 10).join(", ")}${changed.length > 10 ? ", …" : ""}): what ran no longer describes it. Plan and run again.`;
      log(message);
      result = {
        ...result,
        ok: false,
        failed: "stale",
        messages: [...result.messages, message],
      };
    }
  }
  const record = changeRecord(result, {
    plan,
    planFile: planFile && relativeTo(cwd, planFile),
    route: rt,
    stages,
    role: opts.role,
    head,
    startTree,
    endTree,
    startedAt,
    darwin,
    parallel,
    notApplied,
    reuse,
    leftToCi,
  });
  const text = handoff(record);
  log("");
  log(text);
  try {
    const dir = join(state, "verify-change");
    mkdirSync(dir, { recursive: true });
    const base = join(
      dir,
      `${startedAt.replace(/[:.]/g, "-")}-${head.slice(0, 8)}`,
    );
    writeFileSync(`${base}.json`, JSON.stringify(record, null, 2) + "\n");
    writeFileSync(`${base}.md`, text + "\n");
    log(
      `\nverify-change: record and verification section in ${relativeTo(cwd, base)}.{json,md}`,
    );
  } catch (error) {
    log(`verify-change: no record: ${error.message}`);
  }
  log(
    record.ok
      ? `verify-change: ${rt.kind === "none" ? "nothing to run" : "passed"}${record.reuse?.failures.length ? ` here, though CI showed a failure on this tree: ${record.reuse.failures.join("; ")}` : ""}${pendingOf(record).length ? ` here; ${pendingText(record)}` : ""}`
      : `verify-change: ${record.canceled ? "canceled" : `${record.failed} failed`}${record.notRun.length ? `; not run: ${record.notRun.join(", ")}` : ""}`,
  );
  return { code: record.ok ? 0 : record.canceled ? 130 : 1, record, plan };
}

// What the full route's make pre-pr recorded of itself, or null.
function innerRecord(readJson, file) {
  try {
    const r = readJson(file);
    if (r?.schema !== "tangent-garden/pre-pr-record") return null;
    return {
      ok: r.ok,
      failed: r.failed ?? null,
      notRun: r.notRun ?? [],
      build: r.build ?? null,
      totalSeconds: r.totalSeconds ?? null,
      stages: r.stages ?? [],
    };
  } catch {
    return null;
  }
}

const relativeTo = (cwd, path) => {
  const r = resolve(path);
  const c = resolve(cwd);
  return r.startsWith(`${c}/`) ? r.slice(c.length + 1) : r;
};

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const controller = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"])
    process.on(signal, () => controller.abort());
  verifyChange({ argv: process.argv.slice(2), controller })
    .then(({ code }) => (process.exitCode = code))
    .catch((error) => {
      console.error(`verify-change: ${error.message}`);
      process.exitCode = 2;
    });
}
