// How near each pursuer is to its target through the time drawn, with the moment
// followed marked, and what stands there (#786).
import { useMemo } from "react";
import {
  gapLines,
  longestMoment,
  momentText,
  type ChaseMoment,
  type ChaseReport,
} from "./pursuit";
import { SteadyNote } from "./SteadyNote";

export function ChaseSection({
  chase: r,
  moment,
  line,
  ink,
}: {
  chase: ChaseReport;
  moment: ChaseMoment;
  line: string;
  ink: string;
}) {
  const lines = useMemo(() => gapLines(r), [r]);
  return (
    <>
      <svg
        className="relief-section"
        viewBox="0 0 1000 100"
        preserveAspectRatio="none"
        role="img"
        aria-label="Each pursuer's distance to its target, from the first moment drawn to the last, with the moment followed marked"
      >
        {lines.map((d, i) => (
          <path
            key={i}
            d={d}
            fill="none"
            stroke={line}
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
          />
        ))}
        <path
          fill="none"
          stroke={ink}
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
          d={`M${1000 * moment.along} 0V100`}
        />
      </svg>
      <p className="note">
        The curves are each pursuer's distance to its target, start to end.
      </p>
      <SteadyNote
        testid="followed-moment"
        text={momentText(r, moment)}
        longest={longestMoment(r)}
      />
    </>
  );
}
