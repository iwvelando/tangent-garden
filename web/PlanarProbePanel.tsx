import { readout as formatNumber } from "./number-format";
import { Field, HelpText, HelpToggle, useHelp } from "./Field";
import { ProbePlot } from "./ProbePlot";
import { probeColor } from "./probe";
import {
  betweenHelp,
  probeBetween,
  probeHelp,
  probeHighlight,
  probeReadout,
  probeStep,
  probeStraight,
  probeSupported,
  type HeldProbe,
  type PlanarProbe,
} from "./planar-probe";
import { refinesBetweenSamples, type Config, type Frame } from "./types";
import { plural } from "./number-format";

// The 2D probe's controls and readout. `frame` is the study's own result
// with diagnostics, or null while they are computed. `at` is the probe it
// describes, at a sample or between samples, or absent while Go places it;
// `moving` says an animation has placed it, and the slider waits until it
// stops. `away` says why an animation that draws the probe has none on
// the frame it shows. `suspended` says a finite engraving has replaced the
// source study: the probe keeps its setting and waits, as in 3D.
export function PlanarProbePanel({
  config,
  frame,
  probe,
  onProbe,
  animating,
  at,
  moving,
  away,
  dark,
  suspended = false,
}: {
  config: Config;
  frame: Frame | null;
  probe: PlanarProbe;
  onProbe: (change: (p: PlanarProbe) => PlanarProbe) => void;
  animating: boolean;
  at?: HeldProbe;
  moving: boolean;
  away?: string;
  dark: boolean;
  suspended?: boolean;
}) {
  const help = useHelp();
  const betweenHelpState = useHelp();
  if (!probeSupported(config)) return null;
  const d = frame?.result.diagnostics;
  const n = d ? d.curvature.length - 1 : 0;
  const between = probeBetween(config, probe);
  const readout = frame && d && at ? probeReadout(at) : null;
  const step = frame && at ? probeStep(frame.result, at) : 0;
  const swatch = (ink: "mark" | "tangent" | "normal") => ({
    background: probeColor(ink, dark),
  });
  return (
    // A section of its own, a peer of the engraving's and the animation's.
    <fieldset className="planar-probe" disabled={suspended}>
      <legend className="section-label">Probe</legend>
      {/* Content that comes and goes stays inside this wrapper: Chromium
          ends a slider's drag when a child is inserted directly into its
          fieldset. */}
      <div>
        <div className="probe-switch">
          <label className="check">
            <input
              type="checkbox"
              checked={probe.enabled}
              onChange={(e) => {
                const enabled = e.target.checked;
                onProbe((p) => ({ ...p, enabled }));
              }}
            />
            Tangent, normal & curvature at a point
          </label>
          <HelpToggle topic="the probe" help={help} />
        </div>
        <HelpText help={help}>
          {probeHelp(config, frame?.result, between)}
        </HelpText>
        {suspended && (
          <p className="probe-caption">
            Disable engraving to use the source study’s probe.
          </p>
        )}
        {!suspended &&
          probe.enabled &&
          refinesBetweenSamples(config.curve.format) && (
            <div className="probe-switch">
              <label className="check">
                <input
                  type="checkbox"
                  checked={!!probe.between}
                  onChange={(e) => {
                    const on = e.target.checked;
                    onProbe(({ between: _, ...p }) =>
                      on ? { ...p, between: true } : p,
                    );
                  }}
                />
                At any t, between samples
              </label>
              <HelpToggle topic="between samples" help={betweenHelpState} />
            </div>
          )}
        <HelpText help={betweenHelpState}>{betweenHelp}</HelpText>
        {!suspended &&
          probe.enabled &&
          (animating && !moving ? (
            <p className="probe-caption">
              {away ?? "The probe returns when the animation stops."}
            </p>
          ) : !readout || !d ? (
            <p className="probe-caption">Finding the curvature…</p>
          ) : (
            <>
              {probeStraight(frame!.result) && (
                <p className="probe-caption" data-testid="probe-straight">
                  This curve is straight: its curvature is zero everywhere, so
                  it has no osculating circle.
                </p>
              )}
              <Field
                label="Point"
                value={`t = ${formatNumber(readout.t)}`}
                className="probe-slider"
              >
                {between ? (
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step="any"
                    value={
                      moving && d && d.max > d.min
                        ? (readout.t - d.min) / (d.max - d.min)
                        : probe.position
                    }
                    disabled={moving}
                    aria-valuetext={`t = ${formatNumber(readout.t)}`}
                    onChange={(e) => {
                      const position = e.target.valueAsNumber;
                      onProbe((p) => ({ ...p, position }));
                    }}
                  />
                ) : (
                  <input
                    type="range"
                    min={0}
                    max={n}
                    step={1}
                    value={at!.sample ?? Math.round(step)}
                    disabled={moving}
                    aria-valuetext={`t = ${formatNumber(readout.t)}, sample ${at!.sample ?? Math.round(step)} of ${n}`}
                    onChange={(e) => {
                      const position = e.target.valueAsNumber / n;
                      onProbe((p) => ({ ...p, position }));
                    }}
                  />
                )}
              </Field>
              <dl className="probe-readout">
                <dt>Curvature κ</dt>
                <dd>
                  {readout.curvature === null
                    ? at!.point
                      ? "unknown here"
                      : "undefined: no point here"
                    : readout.flat
                      ? "0 (flat: no circle)"
                      : `${formatNumber(readout.curvature)} (turning ${readout.curvature > 0 ? "left" : "right"})`}
                </dd>
                <dt>Radius 1/|κ|</dt>
                <dd>
                  {readout.radius === null
                    ? "undefined"
                    : readout.infinite
                      ? `${formatNumber(readout.radius)} (circle not drawn)`
                      : formatNumber(readout.radius)}
                </dd>
                <dt>Arc length s</dt>
                <dd>
                  {readout.length === null
                    ? "undefined"
                    : formatNumber(readout.length)}
                </dd>
              </dl>
              {!probeStraight(frame!.result) && (
                <ProbePlot
                  values={d.curvature}
                  fromZero={false}
                  at={step}
                  label="κ"
                  ink={probeColor("mark", dark)}
                />
              )}
              <ul className="probe-legend">
                <li>
                  <span className="probe-dot" style={swatch("tangent")} />T
                </li>
                <li>
                  <span className="probe-dot" style={swatch("normal")} />N
                </li>
                <li>
                  <span className="probe-dot" style={swatch("mark")} />
                  Point, circle
                  {probeHighlight(frame!.config, frame!.result)
                    ? " & construction"
                    : ""}
                </li>
              </ul>
              {((d.flat > 0 && !probeStraight(frame!.result)) ||
                d.unknown > 0 ||
                d.clipped > 0) && (
                <p className="probe-caption probe-notes">
                  {[
                    d.flat > 0 &&
                      !probeStraight(frame!.result) &&
                      `κ vanishes at ${plural(d.flat, "sample", "samples")}, where there is no circle`,
                    d.unknown > 0 &&
                      `κ is unknown at ${plural(d.unknown, "sample", "samples")}, where the second derivative is unstable`,
                    d.clipped > 0 &&
                      `${plural(d.clipped, "center lies", "centers lie")} beyond 100 study radii, at infinity`,
                  ]
                    .filter(Boolean)
                    .join("; ")}
                  .
                </p>
              )}
            </>
          ))}
      </div>
    </fieldset>
  );
}
