import { wait } from "../engraving-progress";
import { count, readout } from "../number-format";
import { isLong, type FollowProgress } from "./long";

// A long history being followed: how far it has come, when it began and
// the duration asked for.
export type Following = { fraction: number; began: number; duration: number };
// What a request starts with: nothing to show unless it is long.
export const beginFollowing = (q: { duration: number }) =>
  isLong(q)
    ? { fraction: 0, began: performance.now(), duration: q.duration }
    : undefined;
export const followed = (f: Following | undefined, p: FollowProgress) =>
  f && { ...f, fraction: p.fraction };

// Its progress over the drawing, as an engraving's is shown: how far it has
// come, the wait left once it can be told, and how to stop. It is not part
// of the drawing or announced.
export function FollowingProgress({
  following: f,
  onStop,
}: {
  following: Following;
  onStop: () => void;
}) {
  const seconds = (performance.now() - f.began) / 1000;
  const left =
    f.fraction > 0.02 && seconds > 1
      ? (seconds / f.fraction) * (1 - f.fraction)
      : 0;
  return (
    <div className="engraving-progress threebody-following">
      <span>
        Following the bodies: {count(Math.floor(100 * f.fraction))}% of t ={" "}
        {readout(f.duration, 6)}
      </span>
      <progress aria-label="Integration progress" max={1} value={f.fraction} />
      <span className="threebody-following-row">
        <span>{left >= 3 ? `about ${wait(left)} left` : ""}</span>
        <button type="button" onClick={onStop}>
          Stop
        </button>
      </span>
    </div>
  );
}
