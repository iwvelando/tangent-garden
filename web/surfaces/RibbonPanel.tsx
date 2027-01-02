// The surface workshop's panels for a framed study's ribbon (ribbon.ts): its
// own width, twist, seam and edge with how they depart from the study's, the
// changes that mend it, and its edge followed in the drawing.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Field } from "../Field";
import { ProgressSlider } from "../ProgressSlider";
import type { SurfacePhysical } from "./model";
import {
  followText,
  ribbonDepartures,
  ribbonHelp,
  ribbonLabels,
  ribbonRemedyText,
  ribbonTrips,
  ribbonValue,
  withRibbon,
  type RibbonOwn,
  type RibbonRemedy,
  type RibbonReport,
  type RibbonStudy,
} from "./ribbon";

// Lengths and numbers as fields, given the settings' path and the change.
type Entry = (
  field: string,
  value: number | undefined,
  apply: (s: SurfacePhysical, v: number) => SurfacePhysical,
  help?: Parameters<typeof Field>[0]["help"],
) => ReactNode;

export function RibbonControls({
  study,
  settings,
  report,
  stale,
  entry,
  onChange,
  onRemedy,
}: {
  study: RibbonStudy;
  settings: SurfacePhysical;
  // The ribbon last prepared; stale once the settings have changed.
  report?: RibbonReport;
  stale: boolean;
  entry: Entry;
  onChange: (change: (s: SurfacePhysical) => SurfacePhysical) => void;
  onRemedy: (m: RibbonRemedy) => void;
}) {
  const r = settings.ribbon;
  const departures = ribbonDepartures(study, r);
  const own = (k: "width" | "twist") =>
    entry(
      `ribbon.${k}`,
      ribbonValue(study, r, k),
      (s, v) => withRibbon(s, study, { [k]: v }),
      ribbonHelp[k],
    );
  const departed = (...fields: RibbonOwn[]) =>
    departures
      .filter((d) => fields.includes(d.field))
      .map((d) => (
        <p className="note" key={d.field}>
          {d.text}{" "}
          <button
            type="button"
            className="text-button"
            onClick={() =>
              onChange((s) =>
                withRibbon(s, study, { [d.field]: study.frame[d.field] }),
              )
            }
          >
            Use the study's {d.field === "closure" ? "seam" : d.field}
          </button>
        </p>
      ));
  // An open curve has no seam to close or to leave open.
  const loop = report?.loop !== false;
  return (
    <>
      <div className="pair">
        {own("width")}
        {own("twist")}
      </div>
      {departed("width", "twist")}
      {loop && study.frame.kind === "rotation-minimizing" && (
        <>
          <Field label={ribbonLabels.closure} help={ribbonHelp.closure}>
            <select
              value={ribbonValue(study, r, "closure")}
              onChange={(e) => {
                const closure = e.currentTarget
                  .value as RibbonStudy["frame"]["closure"];
                onChange((s) => withRibbon(s, study, { closure }));
              }}
            >
              <option value="seam">Leave it as the frame returns</option>
              <option value="distribute">Spread the return angle</option>
            </select>
          </Field>
          {departed("closure")}
        </>
      )}
      {report &&
        (["fold", "seam"] as const).map((fault) => (
          <RibbonAdvice
            key={fault}
            fault={fault}
            report={report}
            stale={stale}
            onRemedy={onRemedy}
          />
        ))}
      <div className="pair">
        <Field label={ribbonLabels.edge} help={ribbonHelp.edge}>
          <select
            value={r?.edge ?? "square"}
            onChange={(e) => {
              const edge =
                e.currentTarget.value === "round"
                  ? ("round" as const)
                  : undefined;
              onChange((s) => withRibbon(s, study, { edge }));
            }}
          >
            <option value="square">Square</option>
            <option value="round">Round</option>
          </select>
        </Field>
        {loop &&
          entry(
            "ribbon.gap",
            r?.gap,
            (s, v) =>
              withRibbon(s, study, { gap: Number.isNaN(v) ? undefined : v }),
            ribbonHelp.gap,
          )}
      </div>
    </>
  );
}

// Each fault with what is said of it, its list's name and the changes that
// mend it. A strip can have several at once, and a change mends only its own.
const faults: Record<
  "fold" | "seam" | "tips",
  { says: string; list: string; kinds: RibbonRemedy["kind"][] }
> = {
  fold: {
    says: "The strip folds over itself at a bend. This ends the fold:",
    list: "Ways to end the fold",
    kinds: ["width"],
  },
  seam: {
    says: "The strip's ends do not meet, so they are not joined. Any one of these settles it:",
    list: "Ways to mend it",
    kinds: ["spread", "twist", "gap"],
  },
  tips: {
    says: "Its weight is not safely over what it stands on. This steadies it:",
    list: "Ways to steady it",
    kinds: ["base"],
  },
};

// What is wrong and the changes that mend it, each a button that makes it.
export function RibbonAdvice({
  report: r,
  fault,
  stale,
  based = false,
  onRemedy,
}: {
  report: RibbonReport;
  fault: keyof typeof faults;
  stale: boolean;
  based?: boolean;
  onRemedy: (m: RibbonRemedy) => void;
}) {
  const { says, list, kinds } = faults[fault];
  const offered = r.remedies.filter((m) => kinds.includes(m.kind));
  if (!offered.length) return null;
  return (
    <div className="flight-advice" data-stale={stale || undefined}>
      <p className="note">{says}</p>
      <ul className="flight-remedies" aria-label={list}>
        {offered.map((m) => (
          <li key={`${m.kind}/${m.twist}`}>
            <button type="button" disabled={stale} onClick={() => onRemedy(m)}>
              {ribbonRemedyText(m, based)}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// How long the follower takes over one length of the curve.
const tripSeconds = 9;

// The edge followed from its start, at 0, until it returns, at 1.
export function FollowEdge({
  report,
  progress,
  onProgress,
}: {
  report: RibbonReport;
  progress: number;
  onProgress: (change: (p: number) => number) => void;
}) {
  const [playing, setPlaying] = useState(false);
  const frame = useRef(0);
  const trips = ribbonTrips(report);
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const step = (now: number) => {
      // A frame's time can precede the moment playing began.
      const dt = Math.max(0, now - last);
      last = Math.max(last, now);
      onProgress((p) => Math.min(1, p + dt / 1000 / tripSeconds / trips));
      frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame.current);
  }, [playing, trips]);
  useEffect(() => {
    if (progress >= 1) setPlaying(false);
  }, [progress]);
  const text = followText(report, progress);
  return (
    <div className="paths-moment">
      <div className="paths-assembly">
        <button
          type="button"
          className="ribbon-play"
          onClick={() => {
            if (!playing && progress >= 1) onProgress(() => 0);
            setPlaying(!playing);
          }}
        >
          {playing ? "Pause" : "Follow the edge"}
        </button>
        <ProgressSlider
          label="Along the edge"
          text={text}
          progress={progress}
          disabled={false}
          onSeek={(p) => {
            setPlaying(false);
            onProgress(() => p);
          }}
        />
      </div>
      <p className="note" data-testid="ribbon-follow">
        {text}
      </p>
    </div>
  );
}
