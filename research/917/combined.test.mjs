// Several things at once, on #937's own inputs: its commit, its merge base,
// its live CI run (51411764197) and the Go record its reviewer's run left.
// Today's runner decides; only the commands themselves are stand-ins. Each
// case spoils one or two things and checks that neither hides the other.
//   node --test research/917/combined.test.mjs
// Adapted: the pull request predates planner 5, so the rule that the
// running code is the base's is asked of its diff alone.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { handoff, verifyChange } from "../../scripts/verify-change.mjs";
import {
  asOf,
  ciSeconds,
  leaveToCi,
  localSeconds,
  scheduleOf,
  settle,
  trustedProblems,
} from "../../scripts/verify-reuse.mjs";
import { load } from "./capture.mjs";

const RUN = 51411764197;
const HEAD = "54b950ed",
  BASE = "3e18c35b";
const root = execFileSync("git", ["rev-parse", "--show-toplevel"], {
  cwd: import.meta.dirname,
  encoding: "utf8",
}).trim();
const dir = mkdtempSync(join(tmpdir(), "combined-"));
const git = (...a) =>
  execFileSync("git", a, {
    cwd: dir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
execFileSync("git", ["clone", "-q", "--shared", "--no-checkout", root, dir]);
git("checkout", "-q", "--detach", HEAD);
git("update-ref", "refs/remotes/origin/main", BASE);
git("config", "user.email", "r@example.invalid");
git("config", "user.name", "research");
after(() => rmSync(dir, { recursive: true, force: true }));

const goRecord = () =>
  JSON.parse(
    gunzipSync(
      readFileSync(join(import.meta.dirname, "data", "go-937.json.gz")),
    ),
  );
const seen = (s) => ({
  suites: [...s.units, ...(s.extra ?? [])].map((u) => ({
    file: u.replace(/^\w+:tests\//, ""),
    specs: [{ tests: [{ projectName: s.browser, status: "expected" }] }],
  })),
});

async function go(
  argv,
  {
    fail = [],
    vanish = [],
    record = (r) => r,
    ci = (s) => s,
    at = null,
    onRun = () => {},
  } = {},
) {
  const ran = [],
    lines = [];
  const { durations } = scheduleOf(dir);
  const s = load(RUN);
  let state = ci(s.state) ?? s.state;
  if (at) state = asOf(state, Date.parse(at));
  const out = await verifyChange({
    argv,
    cwd: dir,
    darwin: true,
    parallel: true,
    env: {
      ...process.env,
      CI: "",
      VERIFICATION_DIR: join(dir, ".verification"),
    },
    log: (l) => lines.push(l),
    run: async (st) => {
      ran.push(st.name);
      onRun(st);
      return !fail.includes(st.name);
    },
    readReport: (st) => {
      const r = seen(st);
      r.suites = r.suites.filter((x) => !vanish.includes(x.file));
      return r;
    },
    readGo: () => record(goRecord()),
    expect: ({ plan, units }) =>
      leaveToCi({
        units,
        schedule: scheduleOf(dir),
        ref: plan.base.ref,
        untrusted: trustedProblems({
          cwd: dir,
          base: plan.base.mergeBase,
          tree: plan.source.candidateTree,
          names: [],
        }),
      }),
    evidence: () => ({
      repository: "iwvelando/tangent-garden",
      refusal: async () => [],
      settle: (o) =>
        settle({
          gather: async () => state,
          localSeconds: (u) => localSeconds(u, durations),
          ciSeconds: (j, f) =>
            ciSeconds(j, f, durations, at ? Date.parse(at) : Date.now()),
          sleep: async () => {},
          ...o,
          limit: 0,
        }),
    }),
  });
  return {
    ...out,
    ran,
    text: lines.join("\n"),
    section: out.record && handoff(out.record),
  };
}
const chromium = (list) =>
  (list ?? []).filter((u) => u.startsWith("chromium:"));
const pending = (r) => r.leftToCi?.units ?? [];
const recheck = (o) => go(["--recheck"], o);
const target = "TestCausticRaysClimbToTheirNeighborsCrossing";
const reviewer = ["--role", "reviewer"];
const attempt = (st) => st.byAttempt.get(st.run.attempt);

test("the live handoff, replayed: everything else passes, 253 files pending, none counted as run", async () => {
  const { code, record, section } = await go([]);
  assert.equal(code, 0);
  assert.equal(pending(record).length, 253);
  assert.deepEqual(chromium([...record.executed, ...record.extra]), [
    "chromium:tests/gallery.spec.ts",
  ]);
  assert.match(section, /passed for what ran here/);
  assert.match(section, /Pending in CI, not run here/);
  assert.match(section, new RegExp(target));
  assert.equal((await recheck()).code, 1);
});

test("a race record edit with no native result fails, though the browser work is pending", async () => {
  const { code, record, section } = await go([], {
    record: (r) => (delete r.native["tangentgarden/physical"].tests[target], r),
  });
  assert.equal(code, 1);
  assert.equal(record.failed, "test-go");
  assert.match(
    record.vanished.join(),
    new RegExp(`${target}.*no native result`),
  );
  assert.doesNotMatch(section, /Pending in CI, not run here:\*\* 253/);
});

test("a target the race pass still ran is not taken for an exemption, whatever CI proved", async () => {
  const { code, record } = await go(reviewer, {
    record: (r) => {
      const p = r.race["tangentgarden/physical"];
      p.exempt = p.exempt.filter((n) => n !== target);
      p.tests[target] = 1;
      return r;
    },
  });
  assert.equal(code, 1);
  assert.equal(record.failed, "test-go");
  assert.equal(chromium(record.reuse.credited?.map((c) => c.unit)).length, 0);
});

test("a changed exemption that only skips natively is named as run nowhere", async () => {
  const { code, record, section } = await go([], {
    record: (r) => (
      ((r.native["tangentgarden/physical"].skipped ??= {})[target] = "x"),
      r
    ),
  });
  assert.equal(code, 0);
  assert.equal(record.raceSkips[0].test, target);
  assert.match(section, /skipp/);
});

test("a WebKit failure ends the implementer's run and hands nothing on", async () => {
  const { code, record, section } = await go([], { fail: ["test-webkit"] });
  assert.equal(code, 1);
  assert.equal(record.failed, "test-webkit");
  assert.doesNotMatch(section, /Pending in CI, not run here/);
});

test("the reviewer's run takes 253 and runs the gallery, WebKit and Go here", async () => {
  const { code, record, ran } = await go(reviewer);
  assert.equal(code, 0);
  assert.equal(record.reuse.credited.length, 253);
  assert.deepEqual(chromium(record.executed.concat(record.extra)), [
    "chromium:tests/gallery.spec.ts",
  ]);
  for (const s of ["test-go", "test-webkit", "thumbnails", "test-browser"])
    assert.ok(ran.includes(s), s);
  assert.equal(pending(record).length, 0);
  assert.equal((await recheck()).code, 0);
});

test("CI part-way: the finished shards' files are taken and every other one runs here, in one accounting", async () => {
  const { code, record } = await go(reviewer, { at: "2026-12-23T19:09:45Z" });
  assert.equal(code, 0);
  const took = record.reuse.credited.map((c) => c.unit),
    here = chromium(record.executed.concat(record.extra));
  assert.equal(took.length, 130);
  assert.equal(new Set([...took, ...here]).size, 254);
  assert.equal(took.filter((u) => here.includes(u)).length, 0);
});

test("CI part-way and a fallback that loses a file: the run fails and says which", async () => {
  const lost = "relief.spec.ts";
  const { code, record } = await go(reviewer, {
    at: "2026-12-23T19:00:00Z",
    vanish: [lost],
  });
  assert.equal(code, 1);
  assert.deepEqual(record.vanished, [`chromium:tests/${lost}`]);
});

test("a failed shard and a missing report return exactly their files; the failure stays in the section and the merge check", async () => {
  const two = (st) => {
    Object.assign(
      attempt(st).find((j) => j.name === "chromium (3/12)"),
      { conclusion: "failure" },
    );
    st.artifacts = st.artifacts.filter(
      (a) => a.name !== "chromium-test-timings-5",
    );
  };
  const packed = load(RUN).state.packed(12);
  const back = [...packed[2], ...packed[4]].filter(
    (f) => f !== "gallery.spec.ts",
  );
  const { code, record, section } = await go(reviewer, { ci: two });
  assert.equal(code, 0);
  assert.equal(record.reuse.credited.length, 253 - back.length);
  for (const f of back)
    assert.ok(record.executed.includes(`chromium:tests/${f}`), f);
  assert.match(section, /Failed in CI on this tree/);
  assert.equal(
    (
      await recheck({
        ci: (st) => {
          two(st);
          st.run.conclusion = "failure";
        },
      })
    ).code,
    1,
  );
});

test("WebKit without a runner: Chromium is still taken, WebKit still runs here, and the merge check waits", async () => {
  const first = (st) => {
    st.run = { ...st.run, attempt: 1, conclusion: "failure" };
  };
  const { code, record, section, ran } = await go(reviewer, { ci: first });
  assert.equal(code, 0);
  assert.equal(record.reuse.credited.length, 253);
  assert.ok(ran.includes("test-webkit"));
  assert.match(section, /webkit/);
  assert.equal((await recheck({ ci: first })).code, 1);
  assert.equal((await recheck()).code, 0);
});

test("a widening keeps its file here beside 252 taken ones; a full widening takes nothing", async () => {
  const add = ["--unit"];
  void add;
  const { widen, makePlan } = await import("../../scripts/verify-plan.mjs");
  const plan = (unit) => {
    const file = join(dir, ".git", "saved.json");
    writeFileSync(
      file,
      JSON.stringify(
        widen(makePlan({ cwd: dir }), {
          unit,
          reason: "shared risk",
          role: "reviewer",
          at: "2026-12-24T00:00:00Z",
        }),
      ),
    );
    return ["--plan", file];
  };
  const one = await go([...reviewer, ...plan("chromium:tests/relief.spec.ts")]);
  assert.equal(one.code, 0);
  assert.equal(one.record.reuse.credited.length, 252);
  assert.ok(one.record.executed.includes("chromium:tests/relief.spec.ts"));
  const kept = await go(plan("chromium:tests/relief.spec.ts"));
  assert.equal(pending(kept.record).length, 252);
  assert.ok(kept.record.executed.includes("chromium:tests/relief.spec.ts"));
  const full = await go([...reviewer, ...plan("full")]);
  assert.deepEqual(full.ran, ["pre-pr"]);
  assert.equal(full.record.reuse.credited?.length ?? 0, 0);
  rmSync(join(dir, ".verification"), { recursive: true, force: true });
});

test("a moved base takes every credit, before the run and before the merge", async () => {
  const moved = (st) => {
    st.live = { ...st.live, base: "f".repeat(40) };
  };
  const { record } = await go(reviewer, { ci: moved });
  assert.equal(record.reuse.credited.length, 0);
  assert.equal(chromium(record.executed.concat(record.extra)).length, 254);
  rmSync(join(dir, ".verification"), { recursive: true, force: true });
  assert.equal((await go(reviewer)).code, 0);
  assert.equal((await recheck({ ci: moved })).code, 1);
});

test("an edit during the run, or after a passing one, leaves no credit", async () => {
  const file = join(dir, "web/relief/climb.ts"),
    was = readFileSync(file, "utf8");
  try {
    const during = await go(reviewer, {
      onRun: (s) =>
        s.name === "test-webkit" && writeFileSync(file, was + "\n// later\n"),
    });
    assert.equal(during.code, 1);
    assert.equal(during.record.failed, "stale");
    writeFileSync(file, was);
    assert.equal((await go(reviewer)).code, 0);
    writeFileSync(file, was + "\n// later\n");
    const r = await recheck();
    assert.equal(r.code, 1);
    assert.match(r.text, /no reviewer's record of tree/);
  } finally {
    writeFileSync(file, was);
  }
});

test("an exhaustive control: every unit the plan owes is run, taken or named pending", async () => {
  for (const argv of [[], reviewer]) {
    const { record, plan } = await go(argv);
    const have = new Set([
      ...record.executed,
      ...record.extra,
      ...pending(record),
      ...(record.reuse?.credited ?? []).map((c) => c.unit),
    ]);
    assert.deepEqual(
      plan.selected.map((s) => s.unit).filter((u) => !have.has(u)),
      [],
    );
  }
});
