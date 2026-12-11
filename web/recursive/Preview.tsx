import {
  count as formatCount,
  elapsed,
  progressPercent,
  readout,
} from "../number-format";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { WorkspaceHeader, useWorkspaceViewport } from "../Workspace";
import { ExportImageMenu } from "../ExportImageMenu";
import type { Still } from "../export-image";
import { EngineClient, EngineError } from "../engine-client";
import {
  Field,
  FieldErrorContext,
  HelpText,
  HelpToggle,
  useHelp,
} from "../Field";
import { useCameraMove } from "../camera-move";
import { planarStudy, type PlotCamera } from "../planar-link";
import { ScalarInput, ScalarStatus, type ScalarState } from "../ScalarInput";
import { ShareLink } from "../ShareLink";
import { useTheme } from "../useTheme";
import { useQuietFocus } from "../quiet-focus";
import { LegendEntries } from "../Legend";
import { LineWeightField } from "../LineWeightField";
import { MotionExportSettings, useMotionExport } from "../MotionExportSettings";
import { useDisclosure } from "../useDisclosure";
import { ProgressSlider } from "../ProgressSlider";
import { revealDrawing } from "../revealDrawing";
import { play } from "../playback";
import { plotPalette } from "../palette";
import { cycles, progressAt, repeatChoices, type Repeat } from "../timing";
import { LatestSession } from "../latest-session";
import { FractalReliefEntry } from "../relief/FractalEntry";
import { openingGeneration, recursiveRelief } from "../relief/fractal";
import { defaultRelief, type ReliefSource } from "../relief/model";
import type { RecursiveEntry } from "./Context";
import { RecursiveDrawing, type RecursiveDrawingProps } from "./Drawing";
import { recursiveMovie, recursiveStill } from "./export";
import {
  addressOf,
  ancestorsOf,
  defaultMotion,
  defaultRecursive,
  explain,
  familyOf,
  followView,
  generationAt,
  generationCount,
  nodeAt,
  pieceName,
  recursiveFamilies,
  recursiveHelp,
  recursiveLimits,
  recursivePage,
  recursiveRequest,
  summary,
  type RecursiveFamily,
  type RecursiveRequest,
  type RecursiveResult,
  type RecursiveStudy,
} from "./model";
import "../garden/garden.css";
import "./recursive.css";

const labels: Record<string, string> = {
  family: "Figure",
  generation: "Generation",
  ratio: "Ratio",
};

// The ratio as a reader reads it: the fractions the examples use, or its
// decimal value.
const ratioText = (r: number) =>
  ({ 0.25: "1/4", 0.5: "1/2" })[r] ?? readout(r, 4);

export function RecursivePreview({
  entry,
  onReturn,
}: {
  entry: RecursiveEntry;
  onReturn: (via: "keyboard" | "pointer") => void;
}) {
  const theme = useTheme(),
    dialog = useRef<HTMLDialogElement>(null),
    back = useRef<HTMLButtonElement>(null),
    quiet = useQuietFocus(dialog);
  const [study, setStudy] = useState<RecursiveStudy>(() => {
    const r = structuredClone(entry.study.recursive ?? defaultRecursive);
    // Whether Make physical is open belongs to the link, not the study.
    if (r.physical) delete r.physical.open;
    return r;
  });
  // The result shown and the request it answers.
  const [shown, setShown] = useState<{
    key: string;
    result: RecursiveResult;
  }>();
  const [error, setError] = useState<{
    message: string;
    field?: string;
    key?: string;
  }>({ message: "" });
  const [scalars, setScalars] = useState<Record<string, ScalarState>>({});
  // Asking again after a failure that names no field, such as a timeout.
  const [attempt, setAttempt] = useState(0);
  const scalarClient = useRef<EngineClient | null>(null),
    generationRef = useRef(0),
    jobs = useRef(new Set<Promise<void>>());
  const session = useRef<LatestSession<
    RecursiveRequest,
    RecursiveResult
  > | null>(null);
  const exportGeneration = useRef(0);
  // The generation the drawing shows its pieces at: coarser than the one
  // drawn when its pieces are under a device pixel.
  const [detail, setDetail] = useState<number>();
  const family = familyOf(study.family);
  const key = JSON.stringify(recursiveRequest(study));
  const current = shown?.key === key;
  // Playing the generations: where the timeline stands, from 0 to 1.
  const [film, setFilm] = useState<{ time: number }>();
  const [playing, setPlaying] = useState(false);
  const [finished, setFinished] = useState(false);
  const [exporting, setExporting] = useState(false),
    [exportProgress, setExportProgress] = useState(0);
  const stopClock = useRef<() => void>(() => {}),
    movieGeneration = useRef(0),
    exportAbort = useRef<AbortController | null>(null);
  const exportState = useMotionExport();
  const exportSection = useDisclosure("recursive-export");
  const view = useRef<HTMLDivElement>(null),
    playback = useRef<HTMLDivElement>(null);
  const motion = study.motion ?? defaultMotion;
  const result = shown?.result;
  const depth = result?.depth ?? 0;
  // The generation drawn: the result's own, or the one the timeline is in.
  const drawn = film
    ? generationAt(progressAt(film.time, motion.repeat, "steady"), depth)
    : depth;
  const generationError = !Number.isInteger(study.generation)
    ? "Enter a whole number."
    : study.generation < 0 || study.generation > family.maxGeneration
      ? `Enter a generation from 0 to ${family.maxGeneration}.`
      : "";
  const countError = generationError
    ? { field: "generation", message: generationError }
    : undefined;
  const durationError =
    !Number.isFinite(motion.duration) ||
    motion.duration < recursiveLimits.duration[0] ||
    motion.duration > recursiveLimits.duration[1]
      ? "Duration must be 0.1–3,600 seconds."
      : "";
  const scalarError = Object.values(scalars).find((s) => s.error);
  const scalarPending = Object.values(scalars).some((s) => s.pending);
  const activeError =
    countError ??
    (error.message && error.key === key
      ? { field: error.field, message: error.message }
      : undefined);
  const valid = !activeError && !scalarError && !scalarPending;
  const ready = valid && current;
  const selected =
    result && study.selected ? nodeAt(result, study.selected) : -1;
  // The planar study a link saves: one mode per link.
  // The workshop's generation and ratio are the study's: returning, or a
  // link saved there, carries them.
  const withRelief = (s: RecursiveStudy, source: ReliefSource) => {
    const d =
      source.kind === "fractal" && source.draft.kind === "recursive"
        ? source.draft
        : undefined;
    // A study past the generations a relief offers keeps its own unless
    // another was chosen there.
    return d
      ? {
          ...s,
          generation:
            d.generation === openingGeneration(s) ? s.generation : d.generation,
          ...(Number.isFinite(d.ratio) && { ratio: d.ratio }),
        }
      : s;
  };
  const linkStudy = (recursive: RecursiveStudy) => {
    const {
      loom: _,
      garden: __,
      lace: ___,
      shorten: ____,
      threeBody: _____,
      escape: ______,
      newton: _______,
      ...base
    } = entry.study;
    return { ...base, recursive };
  };
  const scalarStatus = useMemo(
    () => ({
      client: scalarClient,
      generation: generationRef,
      track: (job: Promise<void>) => {
        jobs.current.add(job);
        void job.finally(() => jobs.current.delete(job));
      },
      report: (id: string, state: ScalarState | null) =>
        setScalars((s) => {
          const next = { ...s };
          if (state) next[id] = state;
          else delete next[id];
          return next;
        }),
    }),
    [],
  );
  useEffect(() => {
    session.current = new LatestSession(
      () => new EngineClient(),
      (client, q: RecursiveRequest) => client.recursive(q),
    );
    scalarClient.current = new EngineClient();
    return () => {
      exportGeneration.current++;
      movieGeneration.current++;
      exportAbort.current?.abort();
      stopClock.current();
      session.current?.cancel();
      scalarClient.current?.dispose();
      generationRef.current++;
    };
  }, []);
  useWorkspaceViewport(dialog, true);
  useLayoutEffect(() => {
    if (entry.via === "pointer") quiet.onPointerDown();
    dialog.current!.showModal();
    quiet.quiet();
    back.current!.focus();
  }, []);
  // Generation follows the settings. Typed edits wait briefly, as the
  // ordinary editor does; the session keeps only the newest unsent intent,
  // and a superseded reply is never shown.
  useEffect(() => {
    if (current || countError || scalarError || scalarPending) return;
    const request = recursiveRequest(study);
    const timer = setTimeout(
      () =>
        session.current!.update(
          request,
          (r) => {
            setShown({ key, result: r });
            setError({ message: "" });
          },
          (e) =>
            setError({
              message: e.message,
              field: e instanceof EngineError ? e.field : undefined,
              key,
            }),
        ),
      result ? 120 : 0,
    );
    return () => {
      clearTimeout(timer);
      session.current?.invalidate();
    };
  }, [key, !!countError, !!scalarError, scalarPending, attempt]);
  const pause = () => {
    stopClock.current();
    stopClock.current = () => {};
    setPlaying(false);
  };
  const endFilm = () => {
    pause();
    setFilm(undefined);
    setFinished(false);
  };
  const canPlay = ready && !durationError && !exporting;
  const start = () => {
    if (!canPlay) return;
    const from = finished || !film || film.time >= 1 ? 0 : film.time;
    setFilm({ time: from });
    setFinished(false);
    setPlaying(true);
    revealDrawing(view.current, playback.current);
    stopClock.current = play<number>({
      from,
      duration: motion.duration * 1000,
      repeat: cycles(motion.repeat),
      redraw: true,
      lanes: [async (p) => p],
      show: (p) => setFilm({ time: p }),
      end: () => {
        stopClock.current = () => {};
        setPlaying(false);
        setFilm(undefined);
        setFinished(true);
      },
      fail: () => endFilm(),
    });
  };
  const seek = (time: number) => {
    if (!ready || exporting) return;
    pause();
    setFinished(false);
    setFilm({ time });
  };
  // What generation needs ends the motion before it changes.
  const edit = (change: (s: RecursiveStudy) => RecursiveStudy) => {
    endFilm();
    setStudy(change);
  };
  const setMotion = (change: Partial<RecursiveStudy["motion"]>) => {
    pause();
    setStudy((s) => ({ ...s, motion: { ...s.motion, ...change } }));
  };
  // An ancestry button's own piece leaves the list it was in, so focus
  // moves to the newly selected piece's name rather than to the page.
  const aboutHeading = useRef<HTMLHeadingElement>(null);
  const selectFromList = (i: number) => {
    select(i);
    requestAnimationFrame(() => {
      quiet.quiet();
      aboutHeading.current?.focus({ preventScroll: true });
    });
  };
  // Follow selection's eased camera move, which a manual change stops.
  const { moveTo, halt } = useCameraMove({
    view: study.view,
    setView: (view) => setStudy((s) => ({ ...s, view })),
    scale: family.frame.scale,
  });
  const followHelp = useHelp();
  const select = (i: number) => {
    if (!result) return;
    setStudy((s) => ({
      ...s,
      selected: i >= 0 ? addressOf(result, i) : undefined,
    }));
    if (study.follow && i >= 0) moveTo(followView(result, i));
  };
  // Following starts by remembering the reader's view, and ends by going
  // back to it.
  const setFollow = (on: boolean) => {
    if (on) {
      setStudy((s) => ({ ...s, follow: true, viewBeforeFollow: s.view }));
      if (result && selected >= 0) moveTo(followView(result, selected));
    } else {
      const back = study.viewBeforeFollow ?? study.view;
      setStudy(({ follow: _, viewBeforeFollow: __, ...s }) => s);
      moveTo(back);
    }
  };
  const manual = (view: PlotCamera) => {
    halt();
    setStudy((s) => ({ ...s, view }));
  };
  const drawing = (): RecursiveDrawingProps | undefined =>
    result && {
      result,
      shown: drawn,
      selected,
      camera: study.view,
      dark: theme.dark,
      scheme: theme.scheme,
      weight: study.weight,
      ghost: !!film,
    };
  const metadata = () => ({
    kind: "recursive-geometry",
    version: result?.version,
    family: study.family,
    generation: result?.depth,
    ...(family.ratio && { ratio: study.ratio }),
    units: "seed triangle's circumradius = 1",
    ...(result && {
      [family.pieces]: result.primitives,
      nodes: result.nodes,
      maps: result.maps,
      ...(result.seedMaps && { seedMaps: result.seedMaps }),
    }),
    ...(selected >= 0 &&
      result && {
        selected: {
          address: addressOf(result, selected),
          generation: result.generation[selected],
        },
      }),
    view: study.view,
    theme: theme.dark ? "dark" : "light",
    scheme: theme.scheme,
    weight: study.weight,
    ...(film && {
      motion: {
        ...motion,
        time: film.time,
        shown: drawn,
        cuts: "per generation",
      },
    }),
  });
  async function still(format: string, settings: Still) {
    const props = drawing();
    if (!ready || !props) return;
    const id = ++exportGeneration.current;
    try {
      await recursiveStill(
        format as "svg" | "png",
        props,
        metadata(),
        () => id === exportGeneration.current,
        settings,
      );
    } catch (e) {
      if (id === exportGeneration.current)
        setError({ message: (e as Error).message, key });
    }
  }
  useEffect(() => {
    exportGeneration.current++;
  }, [
    key,
    drawn,
    selected,
    study.view,
    study.weight,
    theme.dark,
    theme.scheme,
  ]);
  // The movie freezes the result, view and appearance when it starts; only
  // Cancel or Return discards it.
  async function movie() {
    const props = drawing();
    if (!canPlay || !props) return;
    pause();
    setExporting(true);
    setExportProgress(0);
    const id = ++movieGeneration.current;
    const controller = new AbortController();
    exportAbort.current = controller;
    try {
      await recursiveMovie({
        drawing: { ...props, shown: depth },
        metadata: {
          ...metadata(),
          motion: { ...motion, cuts: "per generation" },
        },
        motion: { ...motion },
        options: {
          format: exportState.chosen,
          fps: exportState.fps,
          settings: { scale: exportState.scale, quality: exportState.quality },
          loop: exportState.loop,
        },
        signal: controller.signal,
        current: () => id === movieGeneration.current,
        progress: setExportProgress,
      });
    } catch (e) {
      if (id === movieGeneration.current && !controller.signal.aborted)
        setError({ message: (e as Error).message, key });
    } finally {
      if (id === movieGeneration.current) setExporting(false);
    }
  }
  function cancelExport() {
    movieGeneration.current++;
    exportAbort.current?.abort();
    setExporting(false);
  }
  const message = scalarError
    ? `${scalarError.name}: ${scalarError.error}`
    : (activeError?.message ?? durationError);
  const title =
    scalarError?.name ??
    (activeError
      ? activeError.field
        ? labels[activeError.field]
        : undefined
      : durationError
        ? "Duration"
        : undefined);
  const [claimed, setClaimed] = useState(false);
  const claim = useCallback((_key: string, on: boolean) => setClaimed(on), []);
  const target = useMemo(
    () => ({ label: title, message, claim, touch: () => {} }),
    [title, message, claim],
  );
  const props = drawing();
  const about =
    result && selected >= 0
      ? explain(result, selected, ratioText(result.ratio ?? 0))
      : undefined;
  const palette = plotPalette(theme.dark, theme.scheme);
  const inks = [palette.base, palette.derived, palette.third];
  // Stepping runs through the pieces of the selection's generation, or of
  // the drawn generation when nothing is selected.
  const stepGeneration =
    result && selected >= 0 ? result.generation[selected] : drawn;
  const first = result?.levels[stepGeneration] ?? 0,
    last = (result?.levels[stepGeneration + 1] ?? 1) - 1;
  const children =
    result && selected >= 0 && result.generation[selected] < depth
      ? Array.from(
          { length: result.branching },
          (_, k) =>
            result.levels[result.generation[selected] + 1] +
            (selected - result.levels[result.generation[selected]]) *
              result.branching +
            k,
        )
      : [];
  const artwork = (
    <div
      className="garden-view workspace-view"
      ref={view}
      data-motion-time={film?.time}
      data-playing={playing || undefined}
    >
      {props ? (
        <RecursiveDrawing
          {...props}
          label={`${family.label}, generation ${drawn}`}
          busy={!ready}
          onDepth={setDetail}
          onCamera={manual}
          onSelect={select}
        />
      ) : (
        <p className="garden-placeholder" role="status">
          Building the generations…
        </p>
      )}
    </div>
  );
  const playbackControls = (
    <div
      ref={playback}
      id="recursive-playback"
      className={`playback ${film || playing || exporting ? "active" : ""}`}
      role="group"
      aria-label="Generations playback"
    >
      <div className="animation-buttons">
        <button
          disabled={(!canPlay && !playing) || exporting}
          onClick={() => (playing ? pause() : start())}
          data-reserve={
            "Play generations\nPause generations\nResume generations"
          }
        >
          {playing
            ? "Pause generations"
            : film && film.time < 1
              ? "Resume generations"
              : "Play generations"}
        </button>
        <button
          disabled={!film && !playing && !exporting && !finished}
          onClick={() => (exporting ? cancelExport() : endFilm())}
          data-reserve={"Stop generations\nCancel export"}
        >
          {exporting ? "Cancel export" : "Stop generations"}
        </button>
      </div>
      <div className="timeline">
        <Field
          label="Animation progress"
          help={recursiveHelp.progress}
          helpBeforeControl
        >
          <ProgressSlider
            progress={film?.time ?? (finished ? 1 : 0)}
            disabled={!ready || exporting || playing}
            onSeek={seek}
          />
        </Field>
        <p className="note garden-reveal-status" aria-live="off">
          {durationError
            ? "—"
            : elapsed(
                (film?.time ?? (finished ? 1 : 0)) * motion.duration,
                motion.duration,
              )}
          {result
            ? ` · Generation ${formatCount(drawn)} of ${formatCount(depth)}, ${generationCount(family, result.levels[drawn + 1] - result.levels[drawn])}`
            : ""}
          {film && !playing && film.time < 1 ? " · Paused" : ""}
        </p>
      </div>
    </div>
  );
  return (
    <dialog
      ref={dialog}
      className="workspace garden recursive"
      aria-labelledby="recursive-title"
      onCancel={(e) => {
        e.preventDefault();
        onReturn("keyboard");
      }}
      onPointerDown={quiet.onPointerDown}
      onKeyDownCapture={quiet.onKeyDownCapture}
    >
      <WorkspaceHeader
        back={
          <button
            ref={back}
            onClick={(e) => onReturn(e.detail === 0 ? "keyboard" : "pointer")}
          >
            Return to study
          </button>
        }
        eyebrow={
          <>
            Recursive geometry · generation {formatCount(study.generation)}
            {family.ratio ? ` · ratio ${ratioText(study.ratio)}` : ""}
          </>
        }
        title={`The ${family.label}`}
        titleId="recursive-title"
      >
        <ShareLink
          notebook="2d"
          validate={planarStudy}
          study={() => linkStudy(study)}
          disabled={!valid || !current}
        />
        <ExportImageMenu
          kind={
            study.family === "koch" ? "koch-snowflake" : "sierpinski-triangle"
          }
          revision={JSON.stringify([
            key,
            drawn,
            selected,
            study.view,
            study.weight,
            theme.dark,
            theme.scheme,
          ])}
          disabled={!ready || playing || exporting}
          base={recursivePage}
          onSave={still}
        />
        <FractalReliefEntry
          source={() =>
            recursiveRelief(
              study,
              `${family.label} generation ${study.generation}`,
            )
          }
          settings={() => study.physical ?? defaultRelief("fractal")}
          keep={(physical, source) =>
            edit((s) => ({ ...withRelief(s, source), physical }))
          }
          link={(physical, source) =>
            linkStudy({ ...withRelief(study, source), physical })
          }
          reopen={!!entry.study.recursive?.physical?.open}
          // As the garden's: the workshop computes its own source, so the
          // drawing need not be current, and a generation returned from it
          // keeps the focus here while the drawing catches up.
          disabled={!valid || playing || !!exporting}
        />
      </WorkspaceHeader>
      <ScalarStatus.Provider value={scalarStatus}>
        <FieldErrorContext.Provider value={target}>
          <div className="workspace-body">
            <aside className="workspace-panel">
              <p className="garden-intro">{family.intro}</p>
              <p className="note garden-gestures">
                Click or tap a {family.piece} to see the maps that made it. Drag
                to pan; scroll or pinch to zoom. Keys: arrows, + / −, Home.
              </p>
              <section
                className="garden-selection recursive-selection"
                aria-label={`Selected ${family.piece}`}
              >
                {result && (
                  <>
                    <div
                      className="garden-step"
                      role="group"
                      aria-label={`Step through ${family.pieces}`}
                    >
                      <button
                        type="button"
                        disabled={
                          selected === first || (selected < 0 && last < first)
                        }
                        onClick={() =>
                          select(selected < 0 ? last : selected - 1)
                        }
                        aria-label={`Previous ${family.piece}`}
                      >
                        ‹ Previous
                      </button>
                      <button
                        type="button"
                        disabled={selected === last}
                        onClick={() =>
                          select(selected < 0 ? first : selected + 1)
                        }
                        aria-label={`Next ${family.piece}`}
                      >
                        Next ›
                      </button>
                      <button
                        type="button"
                        disabled={!study.selected}
                        onClick={() => setStudy(({ selected: _, ...s }) => s)}
                      >
                        Clear selection
                      </button>
                    </div>
                    <div className="garden-follow">
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={!!study.follow}
                          onChange={(e) => setFollow(e.target.checked)}
                        />
                        Follow selection
                      </label>
                      <HelpToggle
                        topic="following the selection"
                        help={followHelp}
                      />
                    </div>
                    <HelpText help={followHelp}>
                      {recursiveHelp.follow}
                    </HelpText>
                    {about ? (
                      <div className="garden-about">
                        <h3 ref={aboutHeading} tabIndex={-1}>
                          {pieceName(result, selected)}
                        </h3>
                        <p className="garden-facts">{about.facts}</p>
                        <p>{about.text}</p>
                        {(ancestorsOf(result, selected).length > 0 ||
                          children.length > 0) && (
                          <div
                            className="recursive-ancestry"
                            role="group"
                            aria-label="Ancestors and pieces"
                          >
                            {ancestorsOf(result, selected).map((a) => (
                              <button
                                key={a}
                                type="button"
                                onClick={() => selectFromList(a)}
                              >
                                {pieceName(result, a)}
                              </button>
                            ))}
                            {children.map((c) => (
                              <button
                                key={c}
                                type="button"
                                onClick={() => selectFromList(c)}
                              >
                                {pieceName(result, c)}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="note">
                        {study.selected
                          ? `The selected ${family.piece} lies past generation ${formatCount(depth)}.`
                          : `No ${family.piece} selected.`}
                      </p>
                    )}
                  </>
                )}
              </section>
              <h3 className="garden-section">Figure</h3>
              <Field label="Figure" help={recursiveHelp.family}>
                <select
                  value={study.family}
                  disabled={exporting}
                  onChange={(e) => {
                    const next = e.currentTarget.value as RecursiveFamily;
                    // Another figure opens whole: a view into this one
                    // means nothing there, and following returns to it.
                    const whole = { x: 0, y: 0, zoom: 1 };
                    halt();
                    edit(({ selected: _, ...s }) => ({
                      ...s,
                      family: next,
                      generation: Math.min(
                        Number.isInteger(s.generation) ? s.generation : 0,
                        recursiveFamilies[next].maxGeneration,
                      ),
                      view: whole,
                      ...(s.follow && { viewBeforeFollow: whole }),
                    }));
                  }}
                >
                  {Object.values(recursiveFamilies).map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="pair">
                <Field label="Generation" help={family.generationHelp}>
                  <input
                    type="number"
                    min={0}
                    max={family.maxGeneration}
                    disabled={exporting}
                    value={
                      Number.isNaN(study.generation) ? "" : study.generation
                    }
                    onChange={(e) => {
                      const generation = e.currentTarget.valueAsNumber;
                      edit((s) => ({ ...s, generation }));
                    }}
                  />
                </Field>
                {family.ratio && (
                  <Field label="Ratio" help={recursiveHelp.ratio}>
                    <ScalarInput
                      name="Ratio"
                      value={study.ratio}
                      disabled={exporting}
                      onChange={(ratio) => edit((s) => ({ ...s, ratio }))}
                    />
                  </Field>
                )}
              </div>
              <p
                className="note garden-summary"
                data-current={current || undefined}
              >
                {result ? summary(result) : "Generating…"}
              </p>
              <h3 className="garden-section">Motion</h3>
              <fieldset disabled={exporting} className="garden-reveal">
                <div className="pair">
                  <Field label="Duration" help={recursiveHelp.duration}>
                    <input
                      type="number"
                      min={0.1}
                      max={3600}
                      step="any"
                      value={
                        Number.isNaN(motion.duration) ? "" : motion.duration
                      }
                      onChange={(e) =>
                        setMotion({ duration: e.currentTarget.valueAsNumber })
                      }
                    />
                  </Field>
                  <Field label="Repeat" help={recursiveHelp.repeat}>
                    <select
                      value={motion.repeat}
                      onChange={(e) =>
                        setMotion({ repeat: e.currentTarget.value as Repeat })
                      }
                    >
                      {repeatChoices.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                <MotionExportSettings
                  state={exportState}
                  id="recursive-export-settings"
                  cyclic={cycles(motion.repeat)}
                  disclosure={exportSection}
                />
              </fieldset>
              <button
                className="animation-export"
                disabled={
                  !canPlay ||
                  exportState.formats?.[exportState.chosen] !== "yes" ||
                  Math.ceil(motion.duration * exportState.fps) > 7200
                }
                onClick={() => void movie()}
              >
                Export {exportState.text.name} ↗
              </button>
              {exporting && (
                <p role="status" aria-live="off">
                  Exporting {exportState.text.short}…{" "}
                  {progressPercent(exportProgress)}
                </p>
              )}
              <h3 className="garden-section">Appearance</h3>
              <LineWeightField
                value={study.weight}
                onChange={(weight) => setStudy((s) => ({ ...s, weight }))}
              />
              {!claimed && message && (
                <div className="study-error" role="alert">
                  <p>
                    {title ? `${title}: ` : ""}
                    {message}
                  </p>
                  {!title && (
                    <button
                      type="button"
                      onClick={() => {
                        scalarClient.current?.dispose();
                        scalarClient.current = new EngineClient();
                        setError({ message: "" });
                        setAttempt((n) => n + 1);
                      }}
                    >
                      Try again
                    </button>
                  )}
                </div>
              )}
            </aside>
            <section
              className="workspace-stage"
              aria-label={`The ${family.label}`}
            >
              <div className="workspace-figure">
                {artwork}
                <div className="workspace-notes">
                  <p
                    className="note recursive-detail"
                    data-depth={detail}
                    hidden={detail === undefined || detail >= drawn}
                  >
                    {detail !== undefined && detail < drawn
                      ? family.detailNote(detail)
                      : ""}
                  </p>
                  <div className="workspace-view-row">
                    <div className="legend garden-legend">
                      <LegendEntries
                        entries={[
                          ...family.branchNames.map((name, b) => ({
                            key: `branch-${b}`,
                            shown: drawn > 0 || !family.regions,
                            content: (
                              <>
                                <span
                                  className="recursive-swatch"
                                  style={{ background: inks[b] }}
                                />
                                {name}
                              </>
                            ),
                          })),
                          {
                            key: "ancestors",
                            shown:
                              selected >= 0 && !!result?.generation[selected],
                            content: (
                              <>
                                <span
                                  className="recursive-swatch"
                                  data-ancestors
                                  style={{ background: palette.text }}
                                />
                                {family.regions ? "Ancestors" : "Parent"}
                              </>
                            ),
                          },
                        ]}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => manual({ x: 0, y: 0, zoom: 1 })}
                    >
                      Reset view
                    </button>
                  </div>
                </div>
              </div>
              {playbackControls}
            </section>
          </div>
        </FieldErrorContext.Provider>
      </ScalarStatus.Provider>
    </dialog>
  );
}
