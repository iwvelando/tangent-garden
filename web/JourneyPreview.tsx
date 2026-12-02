import { readout as formatNumber } from "./number-format";
import { useWorkspaceViewport } from "./Workspace";
import { JourneyLayout } from "./JourneyLayout";
import { useEffect, useId, useMemo, useReducer, useRef, useState } from "react";
import { JourneyDrawing } from "./JourneyDrawing";
import {
  planarFlight,
  sameFlight,
  spatialFlight,
  tesseractFlight,
  withPlanarFlight,
  withSpatialFlight,
  withTesseractFlight,
} from "./excursion-flight";
import { getIn } from "./config-path";
import { EngineClient, EngineError } from "./engine-client";
import { Field, FieldErrorContext } from "./Field";
import {
  journeyStudy,
  journeyTitle,
  type StudyJourney,
  type JourneyStep,
  type JourneyAdoption,
  type JourneyValue,
} from "./journeys";
import { objects } from "./tesseract/objects";
import { ChoiceField, SelectionField } from "./tesseract/DescriptorControls";
import type { SpatialStudy } from "./spatial/link";
import type { TesseractStudy } from "./tesseract/link";
import type { Frame as SpatialFrame } from "./spatial/types";
import type {
  Result as ShapeResult,
  Config as ShapeConfig,
} from "./tesseract/types";
import { Plot } from "./Plot";
import type { PlanarStudy } from "./planar-link";
import { probeSample, sampleProbe } from "./planar-probe";
import { ScalarInput, ScalarStatus, type ScalarState } from "./ScalarInput";
import { useQuietFocus } from "./quiet-focus";
import { useTheme } from "./useTheme";
import { useMediaQuery } from "./useMediaQuery";
import { stackedWorkspace } from "./useDialogViewport";
import type { Frame } from "./types";

// A wait shorter than this changes nothing visible, so a quick step never
// flashes disabled buttons or a busy message.
const graceMs = 300;
export type ShapeFrame = { config: ShapeConfig; result: ShapeResult };
type Outcome = {
  frame?: Frame;
  spatial?: SpatialFrame;
  shape?: ShapeFrame;
  error?: string;
  field?: string;
};
// A step's calculation, by its example and the value of an edited field,
// choice or selection. A probe edit needs none: the probe is read from the
// example's result.
const calculation = (i: number, step: JourneyStep, edit?: JourneyValue) =>
  step.control.kind !== "probe" && edit !== undefined
    ? `${i}:${JSON.stringify(edit)}`
    : `${i}`;

// One disposable engine for the entire excursion. At most one calculation
// runs: the requested step first, then each other example nearest it, once.
// A study is fixed by its example and edit, so each result stays valid until
// dismissal and returning to a step is immediate; only each step's latest
// edit is kept beside its example.
export function JourneyPreview({
  journey,
  onReturn,
  onOpen,
  via,
}: {
  journey: StudyJourney;
  onReturn: (via: "keyboard" | "pointer") => void;
  onOpen: (adoption: JourneyAdoption, via: "keyboard" | "pointer") => void;
  via: "keyboard" | "pointer";
}) {
  const theme = useTheme();
  const dialog = useRef<HTMLDialogElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const quiet = useQuietFocus(dialog);
  const title = useId();
  const interaction = useRef(via);
  const steps = journey.steps;
  const [index, setIndex] = useState(0);
  // Each step's edited control, as a resolved value; absent while unedited.
  // The field's own value follows an invalid entry (NaN), as the notebook's
  // configuration does, while the drawing and adoption keep the last valid
  // edit. A choice or selection is never invalid: its control offers only
  // what the descriptor allows. Edits live only as long as the excursion.
  const [entered, setEntered] = useState<Record<number, JourneyValue>>({});
  const [edits, setEdits] = useState<Record<number, JourneyValue>>({});
  const edit = (i: number, value: JourneyValue) => {
    setEntered((e) => ({ ...e, [i]: value }));
    if (!Number.isNaN(value)) setEdits((e) => ({ ...e, [i]: value }));
  };
  const outcomes = useRef(new Map<string, Outcome>());
  // Where the shown step offers its key-view flight, and each step's
  // animation setup as the reader left it, which Open study carries. Like
  // the edits, they live only as long as the excursion.
  const [flightHost, setFlightHost] = useState<HTMLElement | null>(null);
  const flights = useRef(new Map<number, { current: any }>());
  const flightOf = (i: number) => {
    if (!flights.current.has(i)) flights.current.set(i, { current: null });
    return flights.current.get(i)!;
  };
  // Load the renderer alongside its first calculation, before presenting
  // that step. A Suspense fallback would hide the completed drawing during
  // a cross-notebook transition, separating it from its retained prose.
  const drawings = useRef<{
    spatial?: typeof import("./spatial/JourneyDrawing").default;
    shape?: typeof import("./tesseract/JourneyDrawing").default;
  }>({});
  const SpatialJourneyDrawing = drawings.current.spatial;
  const ShapeJourneyDrawing = drawings.current.shape;
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const client = useRef<EngineClient | null>(null);
  const key = calculation(index, steps[index], edits[index]);
  const requested = useRef({ index, key, edit: edits[index] });
  requested.current = { index, key, edit: edits[index] };
  const pump = useRef<() => void>(() => {});
  useEffect(() => {
    const engine = new EngineClient();
    client.current = engine;
    let live = true;
    let working = false;
    pump.current = () => {
      if (!live || working) return;
      const known = outcomes.current;
      const from = requested.current;
      const want = !known.has(from.key)
        ? from
        : steps
            .map((step, i) => ({ index: i, key: calculation(i, step) }))
            .filter((s) => !known.has(s.key))
            .sort((a, b) => {
              const d =
                Math.abs(a.index - from.index) - Math.abs(b.index - from.index);
              return d || b.index - a.index;
            })[0];
      if (!want) return;
      working = true;
      const step = steps[want.index];
      const edit = want.key === from.key ? from.edit : undefined;
      const record = (outcome: Outcome) => {
        if (!live) return;
        // A step keeps its example and its latest edit.
        for (const k of known.keys())
          if (k.startsWith(`${want.index}:`)) known.delete(k);
        known.set(want.key, outcome);
        redraw();
      };
      const compute = async (): Promise<Outcome> => {
        if (step.notebook === "2d") {
          const study = journeyStudy(step, edit);
          return {
            frame: await engine.compute(study.config, study.bounds, {
              diagnostics: study.probe.enabled,
            }),
          };
        }
        if (step.notebook === "3d") {
          const study = journeyStudy(step, edit) as SpatialStudy;
          const [drawing, spatial] = await Promise.all([
            import("./spatial/JourneyDrawing"),
            engine.computeSpatial(study.config),
          ]);
          drawings.current.spatial = drawing.default;
          return { spatial };
        }
        const study = journeyStudy(step, edit) as TesseractStudy;
        const [drawing, result] = await Promise.all([
          import("./tesseract/JourneyDrawing"),
          engine.tesseract(study.config),
        ]);
        drawings.current.shape = drawing.default;
        return { shape: { config: study.config, result } };
      };
      void compute()
        .then(record, (error: Error) =>
          record({
            error: error.message,
            field: error instanceof EngineError ? error.field : undefined,
          }),
        )
        .finally(() => {
          working = false;
          pump.current();
        });
    };
    pump.current();
    return () => {
      live = false;
      engine.dispose();
    };
  }, []);
  useEffect(() => {
    pump.current();
  }, [key]);
  // Each step's control resolves its text through the notebook's own scalar
  // path, reporting pending and invalid entries for that step alone.
  const [scalars, setScalars] = useState<
    Record<number, Record<string, ScalarState>>
  >({});
  const statuses = useMemo(
    () =>
      steps.map((_, i) => ({
        client,
        generation: { current: 0 },
        track: () => {},
        report: (id: string, state: ScalarState | null) =>
          setScalars((all) => {
            const own = { ...all[i] };
            if (state) own[id] = state;
            else if (id in own) delete own[id];
            else return all;
            return { ...all, [i]: own };
          }),
      })),
    [],
  );
  const entries = Object.values(scalars[index] ?? {});
  const resolving = entries.some((s) => s.pending);
  const invalid =
    entries.find((s) => s.error)?.error ??
    (Number.isNaN(entered[index]) ? "empty" : undefined);
  // The study on screen changes only once the requested calculation has an
  // outcome, so the completed drawing and its explanation stay together
  // meanwhile. It is held here, so a later edit cannot evict it.
  const outcome = outcomes.current.get(key);
  const [presented, setPresented] = useState<{
    step: number;
    key: string;
    outcome: Outcome;
  } | null>(null);
  if (outcome && presented?.key !== key)
    setPresented({ step: index, key, outcome });
  const pending = !outcome || resolving;
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setSlow(true), graceMs);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [pending]);
  const previous = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  // A step button that disables itself at an end of the path hands focus
  // to the other, rather than dropping it.
  const go = (to: number, button: HTMLButtonElement) => {
    setIndex(to);
    const end = to === 0 ? next : to === steps.length - 1 ? previous : null;
    if (end && document.activeElement === button) {
      quiet.quiet();
      end.current!.focus();
    }
  };
  useWorkspaceViewport(dialog);
  useEffect(() => {
    if (via === "pointer") quiet.onPointerDown();
    dialog.current!.showModal();
    quiet.quiet();
    back.current!.focus();
  }, []);
  const ending = useRef(false);
  const finish = (action = () => onReturn(interaction.current)) => {
    if (ending.current) return;
    ending.current = true;
    dialog.current?.close();
    action();
  };
  const shown = presented?.step ?? index;
  const study = journeyStudy(steps[shown], edits[shown]);
  // On a selection step, choosing an item in either pane or stepping with
  // [ and ] is that step's one experiment, from its latest edit.
  const selecting =
    shown === index && steps[index].control.kind === "selection";
  const selectItem = (sample: number) => edit(index, sample);
  const stepItem = (by: 1 | -1) => {
    setEdits((all) => {
      const config = (journeyStudy(steps[index], all[index]) as TesseractStudy)
        .config;
      const selection = objects[config.object].selection!;
      const n = selection.count(config);
      return { ...all, [index]: (selection.get(config) + by + n) % n };
    });
    // The field then shows the stepped selection.
    setEntered(({ [index]: _, ...rest }) => rest);
  };
  const frame = presented?.outcome.frame ?? null;
  const [renderError, setRenderError] = useState<{
    key: string;
    message: string;
  } | null>(null);
  const error =
    outcome?.error ||
    (renderError?.key === key ? renderError.message : undefined);
  // An edit, like a step change, stops playback.
  const revision = JSON.stringify([
    index,
    key,
    edits[index],
    entered[index],
    resolving,
    !!invalid,
  ]);
  return (
    <dialog
      ref={dialog}
      className="workspace journey"
      aria-labelledby={title}
      onPointerDown={() => {
        interaction.current = "pointer";
        quiet.onPointerDown();
      }}
      onKeyDownCapture={() => {
        interaction.current = "keyboard";
        quiet.onKeyDownCapture();
      }}
      onCancel={(e) => {
        e.preventDefault();
        finish();
      }}
      onClose={() => finish()}
    >
      <JourneyLayout
        title={journey.title}
        titleId={title}
        back={
          <button ref={back} onClick={() => finish()}>
            Return to my study
          </button>
        }
        previous={
          <button
            ref={previous}
            disabled={index === 0}
            onClick={(e) => go(index - 1, e.currentTarget)}
          >
            Previous step
          </button>
        }
        next={
          <button
            ref={next}
            disabled={index === steps.length - 1}
            onClick={(e) => go(index + 1, e.currentTarget)}
          >
            Next step
          </button>
        }
        index={shown}
        count={steps.length}
        copies={steps.map((step) => ({
          key: step.preset,
          title: journeyTitle(step),
          note: step.note,
        }))}
        suggestions={steps.map((step) => ({
          key: step.preset,
          text: step.suggestion,
        }))}
        controls={
          <>
            {steps.map((step, i) => (
              <div
                key={step.preset}
                className="journey-control"
                data-current={i === shown}
                aria-hidden={i !== shown || undefined}
              >
                <ScalarStatus.Provider value={statuses[i]}>
                  <StepControl
                    step={step}
                    entered={entered[i] ?? edits[i]}
                    error={
                      Object.values(scalars[i] ?? {}).find((s) => s.error)
                        ?.error ??
                      (step.control.kind === "scalar" &&
                      outcomes.current.get(calculation(i, step, edits[i]))
                        ?.field === step.control.path.join(".")
                        ? outcomes.current.get(calculation(i, step, edits[i]))
                            ?.error
                        : "") ??
                      ""
                    }
                    frame={outcomes.current.get(calculation(i, step))?.frame}
                    onEdit={(value) => edit(i, value)}
                  />
                </ScalarStatus.Provider>
              </div>
            ))}
          </>
        }
        stage={
          <>
            {steps[shown].notebook === "2d" ? (
              <JourneyDrawing
                step={shown}
                animation={flightOf(shown).current ?? undefined}
                settings={flightOf(shown)}
                flight={{
                  host: flightHost,
                  own: (study as PlanarStudy).animation.mode,
                }}
                requested={index}
                study={study as PlanarStudy}
                frame={frame}
                pending={pending}
                slow={slow}
                updating={presented?.step === index}
                revision={revision}
                invalid={!!invalid}
                error={error}
                client={client}
                dark={theme.dark}
                scheme={theme.scheme}
              />
            ) : steps[shown].notebook === "3d" && SpatialJourneyDrawing ? (
              <SpatialJourneyDrawing
                key={`3d:${shown}`}
                study={study as SpatialStudy}
                flightSettings={flightHost}
                own={{
                  mode: (study as SpatialStudy).animation.mode,
                  camera: (study as SpatialStudy).animation.camera,
                }}
                animation={flightOf(shown).current ?? undefined}
                settings={flightOf(shown)}
                frame={presented?.outcome.spatial ?? null}
                pending={pending}
                slow={slow}
                requested={index}
                revision={revision}
                invalid={!!invalid}
                error={error}
                onError={(message) =>
                  setRenderError({ key: presented?.key ?? key, message })
                }
                client={client}
                dark={theme.dark}
                scheme={theme.scheme}
              />
            ) : ShapeJourneyDrawing ? (
              <ShapeJourneyDrawing
                key={`4d:${shown}`}
                study={study as TesseractStudy}
                flightSettings={flightHost}
                flight={flightOf(shown).current ?? undefined}
                settings={flightOf(shown)}
                frame={presented?.outcome.shape ?? null}
                pending={pending}
                slow={slow}
                requested={index}
                revision={revision}
                invalid={!!invalid}
                error={error}
                client={client}
                dark={theme.dark}
                scheme={theme.scheme}
                onSelect={selecting ? selectItem : undefined}
                onStep={selecting ? stepItem : undefined}
              />
            ) : (
              <PendingDrawing
                shape={steps[shown].notebook === "4d"}
                pending={pending}
                slow={slow}
                requested={index}
                error={error}
              />
            )}
          </>
        }
        flight={<div ref={setFlightHost} />}
        open={
          <>
            {/* Inert, not disabled, during the grace period: it looks unchanged
            but cannot open a study about to be replaced. The control
            stays editable while its drawing updates. */}
            <button
              className="export"
              inert={pending || undefined}
              disabled={(pending && slow) || !presented || !!invalid || !!error}
              onClick={() => {
                const step = steps[index];
                const { study, flown } = withFlight(
                  step,
                  journeyStudy(step, edits[index]),
                  flightOf(index).current,
                );
                finish(() =>
                  onOpen(
                    {
                      notebook: step.notebook,
                      preset: step.preset,
                      study,
                      // Recorded views make it the reader's own study, as
                      // an edited field does.
                      custom:
                        flown ||
                        (step.control.kind !== "probe" &&
                          edits[index] !== undefined),
                    } as JourneyAdoption,
                    interaction.current,
                  ),
                );
              }}
            >
              Open study
            </button>
          </>
        }
      />
    </dialog>
  );
}

// A step's study with the flight the reader left on it (settings, the
// drawing's animation setup), and whether that differs from the step's own.
function withFlight(
  step: JourneyStep,
  study: JourneyAdoption["study"],
  settings: any,
): { study: JourneyAdoption["study"]; flown: boolean } {
  if (!settings) return { study, flown: false };
  if (step.notebook === "2d") {
    const own = (study as PlanarStudy).animation;
    const flight = planarFlight(settings);
    return sameFlight(flight, planarFlight(own))
      ? { study, flown: false }
      : { study: withPlanarFlight(study as PlanarStudy, flight), flown: true };
  }
  if (step.notebook === "3d") {
    const own = (study as SpatialStudy).animation;
    const flight = spatialFlight(settings);
    return sameFlight(flight, spatialFlight(own))
      ? { study, flown: false }
      : {
          study: withSpatialFlight(study as SpatialStudy, flight),
          flown: true,
        };
  }
  const own = tesseractFlight(study as TesseractStudy);
  const flight = settings as ReturnType<typeof tesseractFlight>;
  return sameFlight(flight, own)
    ? { study, flown: false }
    : {
        study: withTesseractFlight(study as TesseractStudy, flight),
        flown: true,
      };
}

// A step's one experiment control, labeled and validated as the notebook's
// own: a numeric field whose text resolves through Go, or the probe's point
// along the curve, which moves by sample over the example's result.
function StepControl({
  step,
  entered,
  error,
  frame,
  onEdit,
}: {
  step: JourneyStep;
  entered?: JourneyValue;
  error: string;
  frame?: Frame;
  onEdit: (value: JourneyValue) => void;
}) {
  const { control } = step;
  const study = journeyStudy(step, entered);
  const target = useMemo(
    () => ({
      label: control.label,
      message: error,
      claim: () => {},
      touch: () => {},
    }),
    [control.label, error],
  );
  if (control.kind === "scalar")
    return (
      <FieldErrorContext.Provider value={target}>
        <Field label={control.label}>
          <ScalarInput
            name={control.label}
            value={getIn(study.config, control.path)}
            onChange={onEdit}
          />
        </Field>
      </FieldErrorContext.Provider>
    );
  if (control.kind === "choice") {
    const config = (study as TesseractStudy).config;
    return (
      <ChoiceField
        choice={objects[config.object].choices!.find(
          (c) => c.key === control.key,
        )!}
        config={config}
        onChoose={onEdit}
      />
    );
  }
  if (control.kind === "selection")
    return (
      <SelectionField
        config={(study as TesseractStudy).config}
        onSelect={onEdit}
      />
    );
  const d = frame?.result.diagnostics;
  const n = d ? d.curvature.length - 1 : 1;
  const sample = frame
    ? (probeSample(frame.result, (study as PlanarStudy).probe) ?? 0)
    : 0;
  const at = frame ? sampleProbe(frame.result, sample) : null;
  return (
    <Field
      label={control.label}
      value={at ? `t = ${formatNumber(at.t)}` : ""}
      className="probe-slider"
    >
      <input
        type="range"
        min={0}
        max={n}
        step={1}
        value={sample}
        disabled={!frame}
        aria-valuetext={
          at ? `t = ${formatNumber(at.t)}, sample ${sample} of ${n}` : undefined
        }
        onChange={(e) => onEdit(e.target.valueAsNumber / n)}
      />
    </Field>
  );
}

// A 3D or 4D step's drawing before its renderer has loaded. It keeps the
// rows that drawing fills, so presenting it moves nothing beside it, such as
// the step buttons below it on a phone: a 4D drawing's paired captions, and
// the player every notebook's journey drawing ends with (the Play and Stop
// buttons above the progress slider and its note). The reserved rows repeat
// the player's classes, so they take its size wherever it is drawn, but are
// hidden, hold no text and are left out of the accessibility tree.
function PendingDrawing({
  shape,
  pending,
  slow,
  requested,
  error,
}: {
  shape: boolean;
  pending: boolean;
  slow: boolean;
  requested: number;
  error?: string;
}) {
  const narrow = useMediaQuery(stackedWorkspace);
  const blank = "\u00a0";
  return (
    <div className="journey-drawing">
      {shape && (
        <div
          className="paired-view-labels journey-reserve"
          data-layout={narrow ? "rows" : "columns"}
          aria-hidden="true"
        >
          <span />
          <span />
        </div>
      )}
      <div className="journey-art" aria-busy={pending} />
      <p
        className="journey-feedback note"
        role={error ? "alert" : pending && slow ? "status" : undefined}
      >
        {error
          ? `${error} Return to your study or try another step.`
          : pending && slow
            ? `Preparing step ${requested + 1}…`
            : ""}
      </p>
      <div className="playback journey-reserve" aria-hidden="true" inert>
        <div className="animation-buttons">
          <button type="button" className="export" tabIndex={-1} disabled>
            {blank}
          </button>
          <button type="button" tabIndex={-1} disabled>
            {blank}
          </button>
        </div>
        <div className="timeline">
          <div className="field">
            <div className="field-label">
              <span>{blank}</span>
            </div>
            <input type="range" tabIndex={-1} disabled />
          </div>
          <div className="note">{blank}</div>
        </div>
      </div>
    </div>
  );
}
