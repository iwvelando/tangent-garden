// Runs jobs over separate processes.
import { fork } from "node:child_process";
import { cpus } from "node:os";

export const isWorker = process.env.RESEARCH_WORKER === "1";
export async function pool(url, jobs) {
  const out = [];
  let next = 0;
  await Promise.all(
    Array.from(
      { length: Math.min(8, jobs.length, Math.floor(cpus().length / 2)) },
      () =>
        new Promise((done, fail) => {
          const w = fork(new URL(url), {
            env: { ...process.env, RESEARCH_WORKER: "1" },
          });
          let busy = false;
          const give = () => {
            busy = next < jobs.length;
            if (busy) w.send({ i: next, job: jobs[next++] });
            else w.disconnect();
          };
          w.on("message", ({ i, row }) => {
            out[i] = row;
            give();
          });
          w.on("exit", (code) =>
            code || busy ? fail(new Error(`a worker ended (${code})`)) : done(),
          );
          give();
        }),
    ),
  );
  return out;
}
export const work = (run) =>
  process.on("message", async ({ i, job }) =>
    process.send({ i, row: await run(job) }),
  );
