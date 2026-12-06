import { percent, readout as formatNumber } from "../number-format";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { EngineClient } from "../engine-client";
import { Field, HelpText, HelpToggle, useHelp } from "../Field";
import type { JourneyVia } from "../JourneyContext";
import { useQuietFocus } from "../quiet-focus";
import { useTheme } from "../useTheme";
import { WorkspaceHeader, useWorkspaceViewport } from "../Workspace";
import type { HarmonicFitEntry } from "./HarmonicFitContext";
import JourneyDrawing from "./JourneyDrawing";
import {
  harmonicEllipseWords,
  harmonicFitOutlineFrame,
  HarmonicFitSession,
  harmonicFitOpeningView,
  harmonicFitSourcePoints,
  harmonicFitParameterHelp,
  harmonicFitStudy,
  harmonicFitTermsHelp,
  type HarmonicFitState,
  type HarmonicParameter,
} from "./harmonic-fit";
import type { SpatialStudy } from "./link";
import type { Frame } from "./types";
import "../fourier-fit.css";
import "../journey.css";
import "./harmonic-fit.css";

// Unavailable without leaving the tab order, so focus stays where a keyboard
// left it, as in the planar fit's SteadyButton.
function SteadyButton({
  unavailable,
  onClick,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { unavailable: boolean }) {
  return (
    <button
      type="button"
      aria-disabled={unavailable || undefined}
      onClick={unavailable ? undefined : onClick}
      {...rest}
    />
  );
}

// A note that varies with the fit, holding the height of its longest wording
// at any width, so that nothing beside or below it moves as it changes.
function SteadyNote({
  longest,
  testid,
  children,
}: {
  longest: string;
  testid: string;
  children: React.ReactNode;
}) {
  return (
    <p className="note harmonic-fit-steady">
      <span aria-hidden="true">{longest}</span>
      <span data-testid={testid}>{children}</span>
    </p>
  );
}

// The source notebook stays mounted and inert beneath this excursion, so its
// raw drafts and camera survive by construction.
export default function HarmonicFitPreview({
  request,
  onReturn,
  onAdopt,
}: {
  request: HarmonicFitEntry;
  onReturn: (via: JourneyVia) => void;
  onAdopt: (study: SpatialStudy, via: JourneyVia) => void;
}) {
  const theme = useTheme(),
    title = useId();
  const termsHelp = useHelp(),
    parameterHelp = useHelp();
  const dialog = useRef<HTMLDialogElement>(null),
    back = useRef<HTMLButtonElement>(null);
  const quiet = useQuietFocus(dialog),
    via = useRef(request.via);
  const session = useRef<HarmonicFitSession | null>(null);
  const client = useRef<EngineClient | null>(null);
  const [state, setState] = useState<HarmonicFitState>({
    count: 8,
    parameter: "source",
    pending: true,
  });
  // Where the drawing's animation offers its camera flight.
  const [flightSettings, setFlightSettings] = useState<HTMLElement | null>(
    null,
  );
  const [frame, setFrame] = useState<Frame | null>(null),
    [renderError, setRenderError] = useState(""),
    [showSource, setShowSource] = useState(true),
    [showVectors, setShowVectors] = useState(true),
    // The study whose drawing has arrived or failed.
    [settled, setSettled] = useState<object | null>(null);
  useEffect(() => {
    client.current = new EngineClient();
    session.current = new HarmonicFitSession(
      () => new EngineClient(),
      request.study.config,
      setState,
    );
    if (request.via === "pointer") quiet.onPointerDown();
    dialog.current!.showModal();
    quiet.quiet();
    back.current!.focus();
    return () => {
      session.current?.cancel();
      client.current?.dispose();
      client.current = null;
    };
  }, []);
  useWorkspaceViewport(dialog);
  const fit = state.fit;
  const curveKey = fit ? JSON.stringify(fit.curve) : "";
  // Fixed for the session by the source, whichever terms are shown and
  // whether or not it has been closed.
  const sourceKey = state.outline
    ? JSON.stringify(harmonicFitSourcePoints(state.outline))
    : "";
  const opening = useMemo(
    () =>
      state.outline
        ? harmonicFitOpeningView(harmonicFitSourcePoints(state.outline))
        : null,
    [sourceKey],
  );
  // An open source has no fit until it is closed and refitted: meanwhile its
  // study only carries the view and layers its outline is drawn with, and
  // nothing can play.
  const waiting = !fit && !!state.open && !state.error;
  const study = useMemo(
    () =>
      fit && opening
        ? harmonicFitStudy(fit.curve, opening)
        : waiting && opening
          ? harmonicFitStudy(
              {
                center: { x: 0, y: 0, z: 0 },
                terms: [],
                min: 0,
                max: 2 * Math.PI,
              },
              opening,
            )
          : null,
    [curveKey, opening, waiting],
  );
  // Layers change the picture, not the computation or the adopted study's
  // geometry, so toggling one need not compute a new frame.
  const drawn = useMemo(
    () =>
      study && {
        ...study,
        layers: { ...study.layers, vectors: showVectors },
      },
    [study, showVectors],
  );
  const bounds = fit?.bounds;
  useEffect(() => {
    if (!study || !fit) {
      setFrame(null);
      return;
    }
    let current = true;
    client.current
      ?.computeSpatial(study.config)
      .then((value) => {
        if (!current) return;
        setFrame(value);
        setSettled(study);
      })
      .catch((e: Error) => {
        if (!current) return;
        setRenderError(e.message);
        setSettled(study);
      });
    return () => {
      current = false;
    };
  }, [study]);
  // One frame for every term count, with the source beneath the fit. Both are
  // transient: an adopted study, its links and exports carry neither. An open
  // source's outline stays drawn until its closed-up fit is, so closing keeps
  // the drawing, and the view the reader orbited to.
  const shown = useMemo<Frame | null>(
    () =>
      frame && bounds
        ? {
            ...frame,
            result: {
              ...frame.result,
              bounds,
              ...(showSource && state.outline
                ? { fitSource: state.outline }
                : {}),
            },
          }
        : state.open && state.outline && !state.error
          ? harmonicFitOutlineFrame(request.study.config, state.outline)
          : null,
    [frame, bounds, showSource, state.outline, state.open, state.error],
  );
  // Derived, not set by the effect that starts the drawing: that runs after
  // the fit has been shown, and would leave the dialog reading as settled
  // over the placeholder, or over the previous count's drawing, until then.
  const pending = state.pending || (!!fit && !!study && settled !== study);
  const finish = (adopted?: SpatialStudy) => {
    session.current?.cancel();
    if (adopted) onAdopt(adopted, via.current);
    else onReturn(via.current);
  };
  const exact = fit && fit.maxResidual <= 1e-11 * fit.extent;
  const available = fit?.available ?? 8;
  const options = Array.from({ length: available }, (_, i) => i + 1);
  const firstPlane = fit?.ellipses.find((e) => e.minor > 1e-9 * e.major);
  return (
    <dialog
      ref={dialog}
      className="workspace fourier-fit harmonic-fit"
      aria-labelledby={title}
      data-pending={pending}
      data-count={fit ? fit.curve.terms.length : undefined}
      data-open={state.open || undefined}
      data-fit={fit ? JSON.stringify(fit) : undefined}
      onCancel={(e) => {
        e.preventDefault();
        finish();
      }}
      onPointerDownCapture={() => {
        via.current = "pointer";
        quiet.onPointerDown();
      }}
      onKeyDownCapture={() => {
        via.current = "keyboard";
        quiet.onKeyDownCapture();
      }}
    >
      <WorkspaceHeader
        back={
          <button ref={back} type="button" onClick={() => finish()}>
            Return to study
          </button>
        }
        eyebrow="FIT A CURVE · SPATIAL HARMONICS"
        title="Your curve, as turning vectors"
        titleId={title}
      />
      <div className="workspace-body harmonic-fit-layout">
        <div className="workspace-panel">
          <section
            className="workspace-lead harmonic-fit-choice"
            aria-label="Fit"
          >
            <Field label="Terms" help={harmonicFitTermsHelp}>
              <select
                value={Math.min(state.count, available)}
                disabled={!fit}
                onChange={(e) => {
                  setRenderError("");
                  session.current?.choose(+e.target.value);
                }}
              >
                {options.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </Field>
            <SteadyNote
              testid="fit-error"
              longest="Sample error: RMS 0.000123457, largest 0.000123457, over 99.9% of the source's 0.000123457 diagonal. Between samples, proved within 0.000123457 of the closed-up polygon."
            >
              {fit &&
                (exact
                  ? "These terms reproduce all 1,024 samples to rounding."
                  : `Sample error: RMS ${formatNumber(fit.rms)}, largest ${formatNumber(fit.maxResidual)}, ${percent(fit.maxResidual / fit.extent)} of the source's ${formatNumber(fit.extent)} diagonal.`)}
              {fit?.continuousBound
                ? ` Between samples, proved within ${formatNumber(fit.continuousBound)} of the ${fit.joined ? "closed-up" : "source's"} polygon.`
                : ""}
              {fit &&
              fit.parameter === "source" &&
              (fit.betweenSamples ?? 0) > 1e-11 * fit.extent
                ? ` Between samples, up to ${formatNumber(fit.betweenSamples!)} at the outline's points.`
                : ""}
            </SteadyNote>
            <fieldset className="harmonic-fit-parameter">
              <legend>
                Sampled by
                <HelpToggle
                  topic="how the source is sampled"
                  help={parameterHelp}
                />
              </legend>
              <div className="harmonic-fit-options">
                {(
                  [
                    ["source", "Source parameter"],
                    ["arc-length", "Even pace (arc length)"],
                  ] as [HarmonicParameter, string][]
                ).map(([value, label]) => (
                  <label key={value}>
                    <input
                      type="radio"
                      name={`${title}-parameter`}
                      checked={state.parameter === value}
                      onChange={() => session.current?.parameterize(value)}
                    />
                    {label}
                  </label>
                ))}
              </div>
              <HelpText help={parameterHelp}>
                {harmonicFitParameterHelp}
              </HelpText>
            </fieldset>
            {state.open && (
              <div className="harmonic-fit-close">
                <SteadyNote
                  testid="fit-closure"
                  longest="Closed by a straight segment of length 0.000123457, dashed in the source. The fit rounds the two corners it makes."
                >
                  {state.closed
                    ? fit?.joined
                      ? `Closed by a straight segment of length ${formatNumber(fit.joined)}, dashed in the source. The fit rounds the two corners it makes.`
                      : ""
                    : "This curve is open. Close outline joins its ends with a straight segment, then fits it."}
                </SteadyNote>
                <SteadyButton
                  unavailable={!!state.closed}
                  onClick={() => {
                    setRenderError("");
                    session.current?.close();
                  }}
                >
                  Close outline
                </SteadyButton>
              </div>
            )}
          </section>
          <section
            className="harmonic-fit-details"
            aria-label="Terms and layers"
          >
            <label className="fit-reference-choice">
              <input
                type="checkbox"
                checked={showSource}
                onChange={(e) => setShowSource(e.target.checked)}
              />
              Show the source beneath the fit
            </label>
            <label className="fit-reference-choice">
              <input
                type="checkbox"
                checked={showVectors}
                onChange={(e) => setShowVectors(e.target.checked)}
              />
              Vector sums
            </label>
            <p className="note">
              Each term is one vector turning around its own ellipse, in its own
              plane. Chained tip to tail, they add up to the curve.
            </p>
            <SteadyNote
              testid="fit-remainder"
              longest="These are all of this source's terms up to frequency 256; the error is detail finer than that."
            >
              {fit &&
                (fit.curve.terms.length < fit.available
                  ? `${fit.available - fit.curve.terms.length} more ${fit.available - fit.curve.terms.length === 1 ? "term is" : "terms are"} available.`
                  : fit.available === 8
                    ? "Eight is the budget; smaller terms beyond it stay in the error."
                    : exact
                      ? "These are all of this source's terms up to frequency 256."
                      : "These are all of this source's terms up to frequency 256; the error is detail finer than that.")}
            </SteadyNote>
            {fit && (
              <ol className="harmonic-fit-terms">
                {fit.curve.terms.map((term, i) => (
                  <li key={term.frequency} data-testid="fit-term">
                    <span>ω = {term.frequency}</span>{" "}
                    {harmonicEllipseWords(fit.ellipses[i], firstPlane)}
                  </li>
                ))}
              </ol>
            )}
          </section>
          <details className="fit-flight" hidden={!(drawn && shown)}>
            <summary className="section-label">CAMERA FLIGHT</summary>
            <div ref={setFlightSettings} />
          </details>
        </div>
        <section
          className="workspace-stage harmonic-fit-art"
          aria-label="Fitted curve"
        >
          {drawn && shown ? (
            <JourneyDrawing
              study={drawn}
              frame={shown}
              pending={pending}
              slow={false}
              requested={0}
              revision={curveKey}
              invalid={!fit}
              unavailable={
                waiting && !state.closed
                  ? "Close the outline to play."
                  : undefined
              }
              error={renderError || undefined}
              onError={setRenderError}
              client={client}
              dark={theme.dark}
              scheme={theme.scheme}
              viewControls
              flightSettings={flightSettings}
            />
          ) : (
            <div className="harmonic-fit-empty">
              {state.error ? (
                <p className="field-error" role="alert">
                  {state.error}
                </p>
              ) : (
                <p className="note" role="status">
                  Fitting the source…
                </p>
              )}
            </div>
          )}
        </section>
        <footer
          className="workspace-footer fit-footer"
          aria-label="Use the fitted study"
        >
          <p className="fit-adopt-copy">
            <strong>Make this your study</strong>
            <span id={`${title}-adopt-note`}>
              Replaces your study with these editable terms. The source outline
              is not kept.
            </span>
          </p>
          <button
            type="button"
            aria-describedby={`${title}-adopt-note`}
            disabled={!fit || !drawn || pending || !!state.error}
            onClick={() => fit && drawn && finish(drawn)}
          >
            Adopt fitted study
          </button>
        </footer>
      </div>
    </dialog>
  );
}
