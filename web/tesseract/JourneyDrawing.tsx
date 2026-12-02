import { elapsed, progressPercent } from "../number-format";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cameraSource } from "../camera-composition";
import type { TesseractFlight } from "../excursion-flight";
import { TesseractFlightEditor } from "./FlightControls";
import {
  defaultTesseractPath,
  flightHelp,
  flightViews,
  tesseractPathError,
  type TesseractPath,
} from "./path";
import type { EngineClient } from "../engine-client";
import type { ColorScheme } from "../color-schemes";
import type { ShapeFrame } from "../JourneyPreview";
import { Field } from "../Field";
import { ProgressSlider } from "../ProgressSlider";
import { play } from "../playback";
import { cycles, progressAt } from "../timing";
import type { TesseractStudy } from "./link";
import { motions, sample, type Motion } from "./types";
import { StudyPlot } from "./Plot";
import { paneCaptions } from "./Composition";
import { useMediaQuery } from "../useMediaQuery";
import { stackedWorkspace } from "../useDialogViewport";
import { Sampler } from "./sampler";
import "./style.css";

// Every label Play and Stop take, so the stage's player keeps their widths.
const playReserve = "Play animation\nReplay\nPreparing…\nPause\nResume";

// The notebook's sampler, timeline and bounded playback scheduler, with only
// transport controls exposed. The retained notebook owns sharing and export.
// The study's key-view flight is offered where flightSettings says, beside
// the study's own motion; only it reaches adoption, through settings
// (docs/architecture.md, Key-view flights through excursions).
export default function JourneyDrawing(p: {
  study: TesseractStudy;
  frame: ShapeFrame | null;
  pending: boolean;
  slow: boolean;
  requested: number;
  revision: string;
  invalid: boolean;
  error?: string;
  client: { current: EngineClient | null };
  dark: boolean;
  scheme: ColorScheme;
  // A selection step's experiment, chosen in either pane or stepped with
  // [ and ]; absent where the step offers another experiment.
  onSelect?: (sample: number) => void;
  onStep?: (step: 1 | -1) => void;
  // Where the flight's settings go, and whether only the flight plays (an
  // atlas inspection, whose numerical requests belong to its grid).
  flightSettings?: HTMLElement | null;
  flightOnly?: boolean;
  // The flight the reader left on this step, else the study's, and the
  // flight as it stands, for adoption.
  flight?: TesseractFlight;
  settings?: { current: TesseractFlight | null };
  // Where the feedback line and player go, when not beneath the drawing.
  playerHost?: HTMLElement | null;
  id?: string;
}) {
  const [view, setView] = useState(p.study.view);
  const [diagramView, setDiagramView] = useState(p.study.diagramView);
  const own = p.study.motion;
  const [motionChoice, setMotionChoice] = useState<Motion>(
    () => p.flight?.motion ?? own,
  );
  const [camera, setCamera] = useState<"hold" | "path">(
    () => (p.flight ? p.flight.camera : p.study.camera) ?? "hold",
  );
  const [path, setPath] = useState<TesseractPath>(() =>
    structuredClone(p.flight?.path ?? p.study.path ?? defaultTesseractPath),
  );
  if (p.settings)
    p.settings.current = {
      motion: motionChoice,
      // The path camera flies beside the object's own motion only, as a
      // link holds it.
      ...(camera === "path" &&
        motionChoice !== "path" &&
        motionChoice !== "phrase" && { camera }),
      ...(path.keys.length > 0 && { path }),
    };
  const flying = cameraSource(motionChoice, camera) === "path";
  const cyclic = p.study.repeat === "loop";
  // Paired panes stack where the journey does (web/workspace.css).
  const narrow = useMediaQuery(stackedWorkspace);
  const [motion, setMotion] = useState<ShapeFrame | null>(null);
  const [progress, setProgress] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState("");
  const epoch = useRef(0);
  const sampler = useMemo(() => new Sampler(p.client.current!), []);
  const stop = () => {
    epoch.current++;
    sampler.cancel();
    setPlaying(false);
    setPreparing(false);
    setMotion(null);
    setProgress(0);
    setError("");
  };
  useLayoutEffect(stop, [p.revision]);
  // A flight over the still keeps the study as drawn, asking for nothing.
  const at = async (time: number): Promise<ShapeFrame> => {
    if (motionChoice === "path" && p.frame) return p.frame;
    const config = sample(
      p.study.config,
      motionChoice,
      progressAt(time, p.study.repeat, p.study.pace),
    );
    return { config, result: await p.client.current!.tesseract(config) };
  };
  useLayoutEffect(() => {
    if (!playing) return;
    const ticket = ++epoch.current;
    const halt = play({
      from: progress,
      duration: p.study.duration * 1000,
      repeat: cycles(p.study.repeat),
      lanes: [at],
      show: (frame, time) => {
        if (ticket === epoch.current) {
          setMotion(frame);
          setProgress(time);
        }
      },
      end: () => {
        if (ticket === epoch.current) setPlaying(false);
      },
      fail: (e) => {
        if (ticket === epoch.current) {
          setError((e as Error).message);
          setPlaying(false);
        }
      },
    });
    return () => {
      epoch.current++;
      halt();
    };
  }, [playing]);
  useEffect(
    () => () => {
      epoch.current++;
      sampler.cancel();
    },
    [],
  );
  const seek = async (time: number) => {
    const ticket = ++epoch.current;
    // Keep the controlled slider at the entered time while its calculation
    // settles; otherwise the browser's change event can re-enter at the old
    // value and supersede this request.
    setProgress(time);
    if (motionChoice === "path" && p.frame) return setMotion(p.frame);
    const config = sample(
      p.study.config,
      motionChoice,
      progressAt(time, p.study.repeat, p.study.pace),
    );
    try {
      const result = await sampler.request(config);
      if (result && ticket === epoch.current) setMotion({ config, result });
    } catch (e) {
      if (ticket === epoch.current) setError((e as Error).message);
    }
  };
  const start = async () => {
    if (preparing) return;
    const problem = flying ? tesseractPathError(path) : null;
    if (problem) return setError(`${problem.field} ${problem.message}`);
    const ticket = ++epoch.current;
    setPreparing(true);
    try {
      if (p.study.repeat === "loop") {
        const { tesseractLoopGap } = await import("./loop");
        const gap = await tesseractLoopGap({
          client: p.client.current!,
          config: p.study.config,
          motion: motionChoice,
          view,
          layers: p.study.layers,
          diagramView,
          ...(flying && {
            flight: { path: structuredClone(path), cyclic },
            ...(motionChoice === "path" && p.frame && { still: p.frame }),
          }),
        });
        if (ticket !== epoch.current) return;
        if (gap) {
          setError(gap);
          return;
        }
      }
      if (ticket !== epoch.current) return;
      if (progress >= 1) setProgress(0);
      setError("");
      setPlaying(true);
    } catch (e) {
      if (ticket === epoch.current) setError((e as Error).message);
    } finally {
      if (ticket === epoch.current) setPreparing(false);
    }
  };
  const shown = (p.pending ? null : motion) ?? p.frame;
  const failure = p.error || error;
  // An atlas inspection plays only the flight (see flightOnly).
  const waiting = !!p.flightOnly && motionChoice !== "path";
  const disabled =
    (p.pending && p.slow) ||
    !p.frame ||
    p.invalid ||
    !!p.error ||
    preparing ||
    waiting;
  // While a flight plays, paused or finished, its views are the camera
  // and the drawing's gestures wait for Stop, as in the notebook.
  const held = flying && (playing || !!motion);
  const flown = held
    ? flightViews(
        path,
        p.study.config,
        progressAt(progress, p.study.repeat, p.study.pace),
        cyclic,
        { view, diagramView },
      )
    : null;
  // Any change to the flight returns to the study.
  const changeFlight = (change: () => void) => {
    stop();
    change();
  };
  const choices = motions(p.study.config);
  const settingsPanel = p.flightSettings
    ? createPortal(
        <fieldset disabled={playing || preparing}>
          {own !== "path" && (
            <Field
              label="Animate"
              help={
                motionChoice === "path"
                  ? flightHelp.mode
                  : p.flightOnly
                    ? "Plays once the variant is adopted."
                    : undefined
              }
            >
              <select
                value={motionChoice === "path" ? "path" : own}
                onChange={(e) => {
                  const next = e.target.value as Motion;
                  changeFlight(() => setMotionChoice(next));
                }}
              >
                <option value={own}>
                  {choices.find((c) => c.value === own)?.label ?? own}
                </option>
                <option value="path">Fly through key views</option>
              </select>
            </Field>
          )}
          {motionChoice !== "path" && motionChoice !== "phrase" && (
            <Field
              label="Animation camera"
              help={camera === "path" ? flightHelp.camera : flightHelp.hold}
            >
              <select
                value={camera}
                onChange={(e) => {
                  const next = e.target.value as "hold" | "path";
                  changeFlight(() => setCamera(next));
                }}
              >
                <option value="hold">Hold current view</option>
                <option value="path">Fly through key views</option>
              </select>
            </Field>
          )}
          {flying && (
            <TesseractFlightEditor
              config={p.study.config}
              path={path}
              loop={cyclic}
              onChange={(change) => changeFlight(() => setPath(change))}
              drawn={() => ({ view, diagramView })}
              onShow={(key) =>
                changeFlight(() => {
                  const { yaw, pitch, zoom, panX, panY } = key;
                  setView({ yaw, pitch, zoom, panX, panY });
                  if (key.companion) setDiagramView({ ...key.companion });
                })
              }
            />
          )}
        </fieldset>,
        p.flightSettings,
      )
    : null;
  const player = (
    <>
      <p
        className="journey-feedback note"
        role={failure ? "alert" : p.pending && p.slow ? "status" : undefined}
      >
        {failure
          ? `${failure} Return to your study or try another step.`
          : p.pending && p.slow
            ? `Preparing step ${p.requested + 1}…`
            : ""}
      </p>
      <div
        inert={p.pending || undefined}
        className={motion || playing ? "playback active" : "playback"}
        role="group"
        aria-label="Playback"
      >
        <div className="animation-buttons">
          {playing ? (
            <button
              data-reserve={playReserve}
              onClick={() => {
                epoch.current++;
                setPlaying(false);
              }}
            >
              Pause
            </button>
          ) : (
            <button
              className="export"
              data-reserve={playReserve}
              disabled={disabled}
              onClick={() => void start()}
            >
              {preparing
                ? "Preparing…"
                : progress >= 1
                  ? "Replay"
                  : motion
                    ? "Resume"
                    : "Play animation"}
            </button>
          )}
          <button
            data-reserve={"Stop\nBack to study"}
            disabled={!motion && !playing && !preparing}
            onClick={stop}
          >
            {progress >= 1 ? "Back to study" : "Stop"}
          </button>
        </div>
        <div className="timeline">
          <Field label="Animation progress" value={progressPercent(progress)}>
            <ProgressSlider
              progress={progress}
              disabled={disabled || playing || !motion}
              onSeek={(time) => void seek(time)}
            />
          </Field>
          <div className="note" aria-live="off">
            {playing
              ? elapsed(progress * p.study.duration, p.study.duration)
              : progress >= 1
                ? "Complete"
                : motion
                  ? "Paused"
                  : waiting
                    ? "Plays once adopted"
                    : disabled
                      ? "Not ready to play"
                      : "Ready to play"}
          </div>
        </div>
      </div>
    </>
  );
  return (
    <div className="journey-drawing">
      <div
        className="paired-view-labels"
        data-layout={narrow ? "rows" : "columns"}
        aria-hidden={!shown?.result.companion || undefined}
      >
        {(shown?.result.companion
          ? paneCaptions(shown.config.object, narrow ? "rows" : "columns")
          : [undefined, undefined]
        ).map((caption, index) => (
          <span key={index}>{caption}</span>
        ))}
      </div>
      <div className="journey-art" aria-busy={p.pending}>
        {shown && (
          <StudyPlot
            id={p.id ?? "journey-artwork"}
            result={shown.result}
            config={shown.config}
            view={flown?.view ?? view}
            onView={held ? () => {} : setView}
            diagramView={flown?.diagramView ?? diagramView}
            onDiagramView={held ? () => {} : setDiagramView}
            layout={narrow ? "rows" : "columns"}
            layers={p.study.layers}
            dark={p.dark}
            scheme={p.scheme}
            onSelect={p.onSelect}
            onStep={p.onStep}
          />
        )}
      </div>
      {p.playerHost === undefined
        ? player
        : p.playerHost && createPortal(player, p.playerHost)}
      {settingsPanel}
    </div>
  );
}
