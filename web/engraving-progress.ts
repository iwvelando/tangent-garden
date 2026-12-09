import { count } from "./number-format";

// How an engraving's calculation is going, in either notebook: how many
// members it has calculated and the seconds they took, which predict the
// rest, and whether Go's estimate of their work predicts a wait before any
// is done.
export type EngravingProgress = {
  computed: number;
  seconds: number;
  long: boolean;
};
export const noProgress: EngravingProgress = {
  computed: 0,
  seconds: 0,
  long: false,
};

// How long one member may calculate, in ms, before its engine is taken for
// dead: far past the costliest the engine admits, since its progress is
// shown and turning the engraving off stops it.
export const memberDeadline = 300000;

// Whether a family whose members are estimated at work, of one study's max
// (engine.MaxWork, 11 to 19 s on an iPhone), is likely to take more than a
// few seconds. Refinement's cost is not in the estimate, so a refined family
// says so sooner.
export const predictsWait = (work: number[], max: number, refined: boolean) =>
  work.reduce((a, b) => a + b, 0) > max / (refined ? 16 : 4);

// A wait in words, to the nearest five seconds above or minute.
export const wait = (seconds: number) =>
  seconds <= 55
    ? `${count(5 * Math.ceil(seconds / 5))} s`
    : `${count(Math.max(1, Math.round(seconds / 60)))} min`;

// What a calculating engraving reads: the member in hand, and the wait left
// when it is more than a few seconds.
export function describeProgress(
  members: readonly { frame?: unknown; error?: string }[],
  p: EngravingProgress,
) {
  const total = members.length;
  const done = members.filter((m) => m.frame || m.error).length;
  const left = p.computed ? (p.seconds / p.computed) * (total - done) : 0;
  return {
    done,
    total,
    member: total
      ? `Member ${count(Math.min(done + 1, total))} of ${count(total)}`
      : "",
    wait:
      left >= 5
        ? `about ${wait(left)} left`
        : !p.computed && p.long
          ? "this may take a while"
          : "",
  };
}
