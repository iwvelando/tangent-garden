// A loom's two panels side by side in the order they hang (#784), turned together under
// one light, or from straight above, with one line and one place on it marked on both.
import { useCallback } from "react";
import { readout } from "../number-format";
import { PlaqueTopView, type TopFilaments } from "../plaque-view";
import {
  followedLoom,
  followedStep,
  longestPair,
  loomPaths,
  loomPlace,
  paneNames,
  pairText,
  type LoomReport,
} from "./diptych";
import type { PlanarSolid } from "./model";
import { SteadyNote } from "./SteadyNote";
import { TiltedRelief, type Tilt } from "./Tilted";

type Scheme = Parameters<typeof PlaqueTopView>[0]["scheme"];

// The line and place followed, drawn over a panel seen from above.
export function useLoomMarks(r: LoomReport | undefined, tilt: Tilt) {
  return useCallback(
    (
      g: CanvasRenderingContext2D,
      X: (x: number) => number,
      Y: (y: number) => number,
      _: number,
      pal: { probe: string; bg: string },
    ) => {
      if (!r?.track) return;
      const line = followedLoom(r, tilt.followed);
      const [shown, under] = loomPaths(r, line, (x, y) => `${X(x)} ${Y(y)}`);
      g.save();
      g.strokeStyle = pal.probe;
      g.lineWidth = 2.5 * devicePixelRatio;
      g.lineJoin = "round";
      g.stroke(new Path2D(shown));
      g.setLineDash([4 * devicePixelRatio, 3 * devicePixelRatio]);
      g.lineWidth = 1.5 * devicePixelRatio;
      g.stroke(new Path2D(under));
      g.setLineDash([]);
      const { at } = loomPlace(r, line, followedStep(r, line, tilt.moment));
      if (at && !Number.isNaN(at.over)) {
        g.beginPath();
        g.arc(X(at.x), Y(at.y), 6 * devicePixelRatio, 0, 2 * Math.PI);
        g.fillStyle = pal.probe;
        g.fill();
        g.strokeStyle = pal.bg;
        g.lineWidth = 1.5 * devicePixelRatio;
        g.stroke();
      }
      g.restore();
    },
    [r, tilt.followed, tilt.moment],
  );
}

export function PairedPanels({
  solids,
  tilt,
  above,
  stale,
  busy,
  dark,
  scheme,
  tops,
  filaments,
  onFail,
}: {
  // In the order they hang.
  solids: PlanarSolid[];
  tilt: Tilt;
  above: boolean;
  stale: boolean;
  busy: boolean;
  dark: boolean;
  scheme: Scheme;
  // Each panel's landings and their filaments as printed so far, when assigned.
  tops: (number[] | undefined)[];
  filaments: (TopFilaments | undefined)[];
  onFail: (message: string) => void;
}) {
  return (
    <div className="relief-pair">
      {solids.map((s, i) => (
        <OnePanel
          key={s.climb!.loom!.pane}
          solid={s}
          place={i}
          {...{ tilt, above, stale, busy, dark, scheme, onFail }}
          tops={tops[i]}
          filaments={filaments[i]}
        />
      ))}
    </div>
  );
}

function OnePanel({
  solid: s,
  place,
  tilt,
  above,
  stale,
  busy,
  dark,
  scheme,
  tops,
  filaments,
  onFail,
}: {
  solid: PlanarSolid;
  place: number;
  tilt: Tilt;
  above: boolean;
  stale: boolean;
  busy: boolean;
  dark: boolean;
  scheme: Scheme;
  tops?: number[];
  filaments?: TopFilaments;
  onFail: (message: string) => void;
}) {
  const r = s.climb!.loom!;
  const marks = useLoomMarks(r, tilt);
  return (
    <div className="relief-panel" data-pane={r.pane}>
      {above ? (
        <PlaqueTopView
          solid={s}
          decorate={marks}
          dark={dark}
          scheme={scheme}
          stale={stale}
          tops={tops}
          filaments={filaments}
          climb={s.climb}
        />
      ) : (
        <TiltedRelief
          solid={s}
          tilt={tilt}
          stale={stale}
          busy={busy}
          dark={dark}
          scheme={scheme}
          onFail={onFail}
          artwork={place ? "relief-artwork-2" : "relief-artwork"}
          named={paneNames[r.pane]}
        />
      )}
    </div>
  );
}

// The line and the source parameter followed on every panel shown, and what stands
// there.
export function FollowLoom({
  reports,
  tilt,
}: {
  reports: LoomReport[];
  tilt: Tilt;
}) {
  const r = reports[0];
  const line = followedLoom(r, tilt.followed);
  const k = followedStep(r, line, tilt.moment);
  const l = r.members[line];
  return (
    <>
      <div className="relief-sliders">
        {r.members.length > 1 && (
          <label>
            <span>Follow a line</span>
            <input
              type="range"
              min={1}
              max={r.members.length}
              step={1}
              value={line + 1}
              aria-valuetext={`${l.name}, ${readout(l.top, 3)} mm high`}
              onChange={(e) =>
                tilt.setFollowed(e.currentTarget.valueAsNumber - 1)
              }
            />
          </label>
        )}
        <label>
          <span>Source parameter</span>
          <input
            type="range"
            min={0}
            max={r.steps}
            step={1}
            value={k}
            aria-valuetext={`t = ${readout(loomPlace(r, line, k).t, 4)}`}
            onChange={(e) => tilt.setMoment(e.currentTarget.valueAsNumber)}
          />
        </label>
      </div>
      <SteadyNote
        testid="followed-loom"
        text={pairText(reports, line, k)}
        longest={longestPair(reports)}
      />
    </>
  );
}
