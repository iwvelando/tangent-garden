// A printed chase's report (docs/mathematics.md#printed-chases): the gap each
// path leaves to the next, each a way to turn the drawing and look between them,
// and the moment followed back to everyone's start.
import { readout } from "../number-format";
import { chaseMoment, momentText, pursuers } from "./chase";
import type { FamilyGap } from "./family";
import type { ChaseReport } from "./model";

export function ChaseGaps({
  report,
  clearance,
  seen,
  onLook,
}: {
  report: ChaseReport;
  clearance: number;
  // The pair the drawing last turned to.
  seen: readonly string[];
  onLook: (g: FamilyGap) => void;
}) {
  if (!report.neighbors.length) return null;
  const joined = new Map(report.joined.map((j) => [j.ids.join(), j]));
  const jointOf = (ids: readonly string[]) =>
    joined.get(ids.join()) ?? joined.get([...ids].reverse().join());
  return (
    <>
      <p className="note">
        Choose a path and the one after it to look between them.
      </p>
      <ul className="flight-stretches" aria-label="Gaps between paths">
        {report.neighbors.map((g) => {
          const joint = jointOf(g.ids);
          return (
            <li key={g.ids.join()}>
              <button
                type="button"
                aria-pressed={seen.join() === g.ids.join()}
                data-status={joint || g.gap >= clearance ? undefined : "fail"}
                onClick={() => onLook(g)}
              >
                {pursuers(g.ids)}
                <span>
                  {joint
                    ? `joined over their last ${readout(joint.length ?? 0, 2)} mm`
                    : g.gap < 0
                      ? "overlapping"
                      : `${readout(g.gap, 3)} mm`}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

// The moment slider: from everyone's start, at 0, to the end, at 1.
export function ChaseMomentField({
  report,
  diameter,
  moment,
  onMoment,
}: {
  report: ChaseReport;
  diameter: number;
  moment: number;
  onMoment: (u: number) => void;
}) {
  const text = momentText(chaseMoment(report, moment, diameter));
  return (
    <div className="paths-moment">
      <label className="paths-assembly">
        <span>Moment</span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.005}
          value={moment}
          onChange={(e) => onMoment(Number(e.currentTarget.value))}
          aria-valuetext={text}
        />
      </label>
      <p className="note" data-testid="chase-moment">
        {text}
      </p>
    </div>
  );
}
