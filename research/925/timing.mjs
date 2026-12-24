// When could a reviewer's correction be handed back as verified, and when
// could it merge? Drives the shipped `settle` over #916's real correction
// run with a simulated clock, with CI on time, late or absent.
//   node research/925/timing.mjs > research/925/data/timing.json
//
// The push and the local work start together at 0. `ready` is the end of the
// reviewer's own run. A merge also needs a green Verify on that head, so it
// comes at the later of the two. Local seconds are the shipped estimates.
import { cpus } from "node:os";
import { isMainThread, parentPort, Worker } from "node:worker_threads";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { asOf, ciSeconds, localSeconds, settle } from "../../scripts/verify-reuse.mjs";
import { load } from "./capture.mjs";

const RUN = 50933213666;
const { state, durations, wanted } = load(RUN);
state.candidate.untrusted = [];
const data = (f) => JSON.parse(readFileSync(join(import.meta.dirname, "data", f), "utf8"));
const reached = new Set(data("pr916.json").reached);
const gallery = "chromium:tests/gallery.spec.ts";
const jobs = state.byAttempt.get(1);
const origin = Math.min(...jobs.map((j) => Date.parse(j.created_at)));
const verifyEnd = (Date.parse(jobs.find((j) => j.name === "verify").completed_at) - origin) / 1000;
const late = (s) => (iso) => (iso ? new Date(Date.parse(iso) + s * 1000).toISOString() : iso);
const shifted = (seconds) => {
  const at = late(seconds);
  return {
    ...state,
    byAttempt: new Map([[1, jobs.map((j) => ({ ...j, started_at: at(j.started_at), completed_at: at(j.completed_at) }))]]),
    artifacts: state.artifacts.map((a) => ({ ...a, created_at: at(a.created_at) })),
  };
};
async function reuse(units, L, delay) {
  const s = delay === null ? state : shifted(delay);
  let clock = origin + L * 1000;
  const r = await settle({
    gather: async () => asOf(s, delay === null ? origin + 1000 : clock),
    wanted: units,
    localSeconds: (u) => localSeconds(u, durations),
    ciSeconds: (job, files) => ciSeconds(job, files, durations, clock),
    now: () => clock,
    sleep: async (x) => void (clock += x * 1000),
  });
  const here = localSeconds(r.owed.map((o) => o.unit), durations);
  return { waited: r.waited, credited: r.credited.length, ran: r.owed.length, ready: L + r.waited + here };
}
const all = wanted.filter((u) => u !== gallery);
const left = all.filter((u) => reached.has(u));
const min = (s) => +(s / 60).toFixed(1);
async function row({ L, delay }) {
  const verify = delay === null ? null : verifyEnd + delay;
  const routes = {
    "all here": { ready: L + localSeconds(all, durations), ran: all.length },
    today: await reuse(all, L, delay),
    "kept, rest from CI or here": await reuse(left, L, delay),
    "kept, rest here": { ready: L + localSeconds(left, durations), ran: left.length },
  };
  for (const r of Object.values(routes)) {
    r.merge = verify === null ? null : min(Math.max(r.ready, verify));
    r.ready = min(r.ready);
  }
  return { localMinutes: min(L), ciLateBy: delay === null ? "never" : delay / 60, verifyGreen: verify && min(verify), routes };
}
if (isMainThread) {
  const todo = [380, 582].flatMap((L) => [0, 300, 600, 900, 1200, 1800, 2700, 3600, 5400, null].map((delay) => ({ L, delay })));
  const rows = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(8, Math.floor(cpus().length / 2)) }, () => new Promise((done, fail) => {
    const w = new Worker(new URL(import.meta.url));
    const give = () => (next >= todo.length ? (w.terminate(), done()) : w.postMessage({ i: next, job: todo[next++] }));
    w.on("message", ({ i, r }) => { rows[i] = r; give(); });
    w.on("error", fail);
    give();
  })));
  console.log(JSON.stringify({ run: RUN, chromium: all.length, kept: all.length - left.length, rows }, null, 1));
  for (const r of rows) console.error(`local ${r.localMinutes} CI+${r.ciLateBy} verify ${r.verifyGreen} | ${Object.entries(r.routes).map(([k, x]) => `${k}: ready ${x.ready} merge ${x.merge}${x.credited !== undefined ? ` (CI ${x.credited}, here ${x.ran})` : ""}`).join(" | ")}`);
} else parentPort.on("message", async ({ i, job }) => parentPort.postMessage({ i, r: await row(job) }));
