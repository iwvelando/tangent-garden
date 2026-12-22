// What CI's Chromium reports would have proved, run by run, under the
// shipped rule (scripts/verify-reuse.mjs). Read-only: GET requests, and JSON
// read out of archives. It keeps counts, reasons and shard times.
//   node research/923/evidence.mjs <run id>... > research/923/data/evidence.json
// It shows how often a retry, skip, failure or rerun costs a file its credit.
// `spared` repeats the answer with the checking code taken as the base's,
// which separates "this PR edits the machinery" from "the evidence is poor".
import { assess } from "../../scripts/verify-reuse.mjs";
import { stateOf } from "./state.mjs";

const time = (s) => (s ? Date.parse(s) / 1000 : null);
async function one(id) {
  const { info, state, tree, wanted, error } = await stateOf(id);
  if (error) return { run: Number(id), conclusion: info.conclusion, error };
  const count = (a) => {
    const reasons = {};
    let credited = 0;
    for (const u of wanted) {
      const x = a.units.get(u);
      if (x.state === "credited") credited++;
      else
        reasons[x.reason?.replace(/“.*”/, "a case") ?? x.state] =
          (reasons[x.reason?.replace(/“.*”/, "a case") ?? x.state] ?? 0) + 1;
    }
    return { credited, reasons };
  };
  const shipped = count(assess(state, wanted));
  const spared = count(
    assess(
      { ...state, candidate: { ...state.candidate, untrusted: [] } },
      wanted,
    ),
  );
  const attempts = [...state.byAttempt].map(([attempt, jobs]) => {
    const t0 = Math.min(...jobs.map((j) => time(j.created_at)));
    const end = (re) =>
      Math.round(
        Math.max(
          ...jobs
            .filter(
              (j) =>
                re.test(j.name) && j.completed_at && j.conclusion !== "skipped",
            )
            .map((j) => time(j.completed_at)),
        ) - t0,
      );
    return {
      attempt,
      chromiumEnd: end(/^chromium/),
      goEnd: end(/^go/),
      webkitEnd: jobs.some(
        (j) => j.name === "webkit" && j.conclusion !== "skipped",
      )
        ? end(/^webkit/)
        : null,
      verifyEnd: end(/^verify$/),
      queueMax: Math.max(
        ...jobs
          .filter((j) => j.started_at && j.conclusion !== "skipped")
          .map((j) => time(j.started_at) - time(j.created_at)),
      ),
      failed: jobs
        .filter(
          (j) => !["success", "skipped", "neutral"].includes(j.conclusion),
        )
        .map((j) => ({
          job: j.name,
          conclusion: j.conclusion,
          at: Math.round(time(j.completed_at) - t0),
          acquired: Boolean(j.runner_name),
        })),
      runnerSeconds: Math.round(
        jobs.reduce(
          (n, j) =>
            n +
            (j.started_at && j.completed_at && j.conclusion !== "skipped"
              ? time(j.completed_at) - time(j.started_at)
              : 0),
          0,
        ),
      ),
    };
  });
  return {
    run: Number(id),
    number: info.run_number,
    head: info.head_sha.slice(0, 12),
    conclusion: info.conclusion,
    tested: tree.slice(0, 12),
    files: wanted.length,
    shipped,
    spared,
    attempts,
  };
}
const out = await Promise.all(
  process.argv
    .slice(2)
    .map((id) =>
      one(id).catch((e) => ({
        run: Number(id),
        error: String(e.stderr || e.message).split("\n")[0],
      })),
    ),
);
console.log(JSON.stringify(out, null, 1));
