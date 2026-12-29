// Each seed's speed through the times drawn, with the moment followed marked, and
// what stands there (#787).
import { useMemo } from "react";
import { count, readout } from "../number-format";
import {
  flowCells,
  flowText,
  longestFlow,
  speedLines,
  type FlowMoment,
  type FlowReport,
} from "./streamline";
import { SteadyNote } from "./SteadyNote";

export function StreamSection({
  flow: r,
  moment,
  line,
  ink,
}: {
  flow: FlowReport;
  moment: FlowMoment;
  line: string;
  ink: string;
}) {
  const { lines, full } = useMemo(() => speedLines(r), [r]);
  return (
    <>
      <svg
        className="relief-section"
        viewBox="0 0 1000 100"
        preserveAspectRatio="none"
        role="img"
        aria-label="Each seed's speed, from the first time drawn to the last, with the moment followed marked"
      >
        {full !== undefined && (
          <path
            fill="none"
            stroke={line}
            strokeWidth={1}
            strokeDasharray="4 4"
            vectorEffect="non-scaling-stroke"
            d={`M0 ${full}H1000`}
          />
        )}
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
        The curves are each seed's speed, start to end
        {full !== undefined ? ", the dashes the full one" : ""}.
      </p>
      <SteadyNote
        testid="followed-flow"
        text={flowText(r, moment)}
        longest={longestFlow(r)}
      />
      <details className="lace-workshop-work">
        <summary>Every seed at t = {readout(moment.t, 4)}</summary>
        <table className="relief-values" aria-label="Every seed at this moment">
          <thead>
            <tr>
              <th scope="col">Seed</th>
              <th scope="col">Speed</th>
              <th scope="col">Height</th>
            </tr>
          </thead>
          <tbody>
            {r.lines.map((_, i) => {
              const [speed, height] = flowCells(r, moment, i);
              return (
                <tr key={i}>
                  <th scope="row">{count(i + 1)}</th>
                  <td>{speed}</td>
                  <td>{height}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </details>
    </>
  );
}
