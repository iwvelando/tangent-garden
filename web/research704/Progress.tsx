import { count, readout } from "../number-format";
import type { LongProgress } from "./client";
import "./research704.css";

export type Following = LongProgress & { began: number; duration: number };

// A long history being integrated: how far it has come, the wait left once
// it can be told, and how to stop. Over the drawing, as an engraving's
// progress is.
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
    <div className="engraving-progress research704-progress">
      <span>
        Following the bodies… t = {count(Math.round(f.fraction * f.duration))}{" "}
        of {readout(f.duration, 6)}
      </span>
      <progress aria-label="Integration progress" max={1} value={f.fraction} />
      <span>
        {left >= 3
          ? left < 55
            ? `about ${count(5 * Math.ceil(left / 5))} s left`
            : `about ${count(Math.max(1, Math.round(left / 60)))} min left`
          : " "}
      </span>
      <button type="button" onClick={onStop}>
        Stop
      </button>
    </div>
  );
}
