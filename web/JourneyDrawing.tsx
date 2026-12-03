import { useState, useRef } from "react";
import { createPortal } from "react-dom";
import { AnimationPanel } from "./AnimationPanel";
import type { AnimationMode, AnimationView, Viewport } from "./animation";
import type { ColorScheme } from "./color-schemes";
import type { EngineClient } from "./engine-client";
import { Plot } from "./Plot";
import type { PlanarAnimation, PlanarStudy, PlotCamera } from "./planar-link";
import { probeSample, sampleProbe } from "./planar-probe";
import type { Frame } from "./types";

// A planar study previewed in a journey step or an atlas inspection: the
// notebook's Plot, which the reader pans and zooms, and its animation panel
// in preview, which plays the study's motion or its key-view flight
// (docs/architecture.md, Key-view flights through excursions). The view the
// reader leaves stays here; only the flight reaches adoption, through
// settings.
export function JourneyDrawing({
  step,
  requested,
  pending,
  slow,
  updating,
  revision,
  invalid,
  study,
  animation: retained,
  frame,
  error,
  client,
  dark,
  scheme,
  flight,
  settings,
  playerHost,
  refineView = false,
  id = "journey-artwork",
}: {
  step: number;
  requested: number;
  pending: boolean;
  slow: boolean;
  updating: boolean;
  revision: string;
  invalid: boolean;
  study: PlanarStudy;
  // The animation setup the reader left on this step, else the study's.
  animation?: PlanarAnimation;
  frame: Frame | null;
  error?: string;
  client: { current: EngineClient | null };
  dark: boolean;
  scheme: ColorScheme;
  // Where the flight's settings go, beside the study's own motion.
  flight?: { host: HTMLElement | null; own: AnimationMode; only?: boolean };
  // The animation setup as it stands, for adoption.
  settings?: { current: PlanarAnimation | null };
  // Where the feedback line and player go, when not beneath the drawing.
  playerHost?: HTMLElement | null;
  // Whether the study is refined to its view, which lets the drawing zoom
  // as deep as the notebook's (an atlas inspection, refined to the source's
  // manual camera). Its flight still keeps the plain limit.
  refineView?: boolean;
  id?: string;
}) {
  const [viewState, setViewState] = useState<{
    step: number;
    view: AnimationView | null;
  } | null>(null);
  // A key view shown to adjust it, as the drawing's manual camera.
  const [shown, setShown] = useState<{
    reset: number;
    camera: PlotCamera;
  } | null>(null);
  const animation =
    !pending && viewState?.step === step ? viewState.view : null;
  const view = useRef<Viewport | undefined>(undefined);
  const drawn = animation?.frame ?? frame;
  // A probe between samples is where Go placed it (an atlas inspection's).
  const probe =
    frame && study.probe.enabled
      ? (frame.result.probe ??
        sampleProbe(
          frame.result,
          probeSample(frame.result, study.probe) ?? 0,
        ) ??
        undefined)
      : undefined;
  const player = (
    <>
      <p
        className="journey-feedback note"
        role={error ? "alert" : pending && slow ? "status" : undefined}
      >
        {error
          ? `${error} Return to your study or try another step.`
          : pending && slow
            ? updating
              ? "Updating the drawing…"
              : `Preparing step ${requested + 1}…`
            : ""}
      </p>
      <div inert={pending || undefined}>
        <AnimationPanel
          key={step}
          preview
          flight={flight}
          settings={settings}
          frame={frame}
          client={client}
          length={study.length}
          stopAtCaustic={study.stop}
          revision={revision}
          disabled={(pending && slow) || !frame || !!error || invalid}
          dark={dark}
          scheme={scheme}
          layers={study.layers}
          weight={study.weight}
          probe={study.probe.enabled ? study.probe : null}
          getCurrentView={() => view.current}
          getFocus={() => null}
          refineView={false}
          onShowCamera={(camera) =>
            setShown((s) => ({ reset: (s?.reset ?? 0) + 1, camera }))
          }
          onView={(view) => setViewState({ step, view })}
          onRunning={() => {}}
          onReveal={() => {}}
          restore={
            frame ? { id: 0, settings: retained ?? study.animation } : null
          }
        />
      </div>
    </>
  );
  return (
    <div className="journey-drawing">
      <div className="journey-art" aria-busy={pending || (!frame && !error)}>
        {drawn && (
          <Plot
            key={step}
            id={id}
            result={drawn.result}
            config={drawn.config}
            layers={study.layers}
            weight={study.weight}
            dark={dark}
            scheme={scheme}
            length={animation?.length ?? study.length}
            stop={animation?.stop ?? study.stop}
            reset={shown?.reset ?? 0}
            initialCamera={shown ?? { reset: 0, camera: study.camera }}
            probe={probe}
            refineView={refineView}
            animation={animation}
            onViewport={(v) => {
              view.current = v;
            }}
          />
        )}
      </div>
      {playerHost === undefined
        ? player
        : playerHost && createPortal(player, playerHost)}
    </div>
  );
}
