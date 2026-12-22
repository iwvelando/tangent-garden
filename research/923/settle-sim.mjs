// When would an implementer's run have had CI's Chromium results? Drives the
// shipped `settle` over a past run's real evidence with a simulated clock:
// the draft is pushed at 0 and the local work outside Chromium ends at `local`.
//   node research/923/settle-sim.mjs <local seconds> <run id>...
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  assess,
  asOf,
  ciSeconds,
  localSeconds,
  settle,
} from "../../scripts/verify-reuse.mjs";
import { load } from "./capture.mjs";

// The run's first attempt alone, as an implementer would have met it.
export function firstAttempt(state) {
  const jobs = state.byAttempt.get(1);
  const end = Math.max(...jobs.map((j) => Date.parse(j.completed_at ?? 0)));
  return {
    ...state,
    byAttempt: new Map([[1, jobs]]),
    artifacts: state.artifacts.filter((a) => Date.parse(a.created_at) <= end),
    run: {
      ...state.run,
      attempt: 1,
      status: "completed",
      conclusion: jobs.some((j) =>
        ["failure", "cancelled"].includes(j.conclusion),
      )
        ? "failure"
        : "success",
    },
  };
}

export async function simulate({
  state,
  wanted,
  durations,
  local,
  limit = null,
  frozen = null,
  edit = (s) => s,
}) {
  const first = firstAttempt(state);
  const origin = Math.min(
    ...first.byAttempt.get(1).map((j) => Date.parse(j.created_at)),
  );
  let clock = origin + local * 1000;
  const seen = [];
  const reply = await settle({
    // `frozen`: CI makes no progress after this many seconds.
    gather: async () =>
      edit(
        asOf(
          first,
          frozen === null ? clock : Math.min(clock, origin + frozen * 1000),
        ),
        (clock - origin) / 1000,
      ),
    wanted,
    localSeconds: (units) => localSeconds(units, durations),
    ciSeconds: (job, files) => ciSeconds(job, files, durations, clock),
    limit,
    now: () => clock,
    sleep: async (s) => void (clock += s * 1000),
    log: (line) =>
      /shows a failure/.test(line) &&
      seen.push({
        at: Math.round((clock - origin) / 1000),
        line: line.replace(/^.*tree: /, ""),
      }),
  });
  const owedSeconds = Math.round(
    localSeconds(
      reply.owed.map((o) => o.unit),
      durations,
    ),
  );
  return {
    asked: local,
    waited: reply.waited,
    credited: reply.credited.length,
    owed: reply.owed.length,
    owedSeconds,
    refused: reply.refused,
    failures: seen,
    // The end of the implementer's Chromium obligation, from the push.
    done: Math.round((clock - origin) / 1000) + owedSeconds,
    allLocal: local + Math.round(localSeconds(wanted, durations)),
  };
}

if (process.argv[1]?.endsWith("settle-sim.mjs")) {
  const [local, ...ids] = process.argv.slice(2);
  const rows = await Promise.all(
    ids.map(async (id) => {
      // A captured run, or a live read of any other.
      const s = existsSync(
        join(import.meta.dirname, "data", `run-${id}.json.gz`),
      )
        ? load(id)
        : await (await import("./state.mjs")).stateOf(id);
      if (s.error) return { run: Number(id), error: s.error };
      const spare = (x) => ({
        ...x,
        candidate: { ...x.candidate, untrusted: [] },
      });
      const r = await simulate({ ...s, local: Number(local), edit: spare });
      return {
        run: Number(id),
        number: s.info.run_number,
        head: s.info.head_sha.slice(0, 12),
        ...r,
        control: assess(spare(firstAttempt(s.state)), s.wanted).failures.length,
      };
    }),
  );
  console.log(JSON.stringify(rows, null, 1));
}
