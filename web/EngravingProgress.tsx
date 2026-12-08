import { describeProgress, type EngravingProgress } from "./engraving-progress";

type Calculating = {
  members: readonly { frame?: unknown; error?: string }[];
  progress: EngravingProgress;
};

// A calculating engraving's progress over the drawing, in both notebooks,
// where Computing… stands for an ordinary study. It is not part of the
// drawing or announced: the panel's status announces the beginning and end.
export function EngravingProgressBar({ members, progress }: Calculating) {
  const p = describeProgress(members, progress);
  return (
    <span className="engraving-progress">
      Calculating {p.member ? p.member.toLowerCase() : "members"}…
      {p.wait && <span>{p.wait}</span>}
      <progress
        aria-label="Engraving progress"
        max={Math.max(1, p.total)}
        value={p.done}
      />
    </span>
  );
}

// The same beside the panel's status, with how to stop a long one.
export function EngravingProgressNote({ members, progress }: Calculating) {
  const p = describeProgress(members, progress);
  if (!p.wait) return null;
  return (
    <span>
      {p.member}, {p.wait}. Turn off Finite engraving to stop.
    </span>
  );
}
