// The Menger study (docs/spatial-study.md, Recursive solids): a finite
// generation of the Menger construction over the retained 3D notebook. Go
// builds the generation's boundary in the worker; the drawing is its own
// triangles, each face in the ink of the generation that exposed it. A
// tap selects the cube under it and names its ancestry; Play generations
// carves the cube into the study's generation; stills, movies and links
// are the study's; Make physical… opens the print workshop over it.
import {
  useCallback,
  useContext,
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
import { Field, FieldErrorContext } from "../Field";
import { LegendEntries } from "../Legend";
import { MotionExportSettings, useMotionExport } from "../MotionExportSettings";
import { useDisclosure } from "../useDisclosure";
import { ProgressSlider } from "../ProgressSlider";
import { revealDrawing } from "../revealDrawing";
import { play } from "../playback";
import { plotPalette } from "../palette";
import { createGesture } from "../gestures";
import { cycles, progressAt, repeatChoices, type Repeat } from "../timing";
import { LatestSession } from "../latest-session";
import { ShareLink } from "../ShareLink";
import { useTheme } from "../useTheme";
import { useQuietFocus } from "../quiet-focus";
import {
  count as formatCount,
  elapsed,
  plural,
  progressPercent,
} from "../number-format";
import { spatialStudy, type SpatialStudy } from "../spatial/link";
import { RecursiveWorkshopContext, type RecursiveSolidEntry } from "./Context";
import { CutSwitch } from "./Workshop";
import { mengerMovie, mengerStill, shownView } from "./export";
import {
  addressOf,
  carvingAt,
  carvingLabel,
  cellOf,
  defaultMenger,
  defaultMotion,
  defaultRecursivePhysical,
  explain,
  generationInks,
  generationName,
  maxDepth,
  mengerHelp,
  mengerLimits,
  mengerPage,
  mengerRequest,
  pieceName,
  sharesAt,
  summary,
  type MengerMotion,
  type MengerRequest,
  type MengerStudy,
  type MengerSurface,
  type MengerView,
} from "./model";
import { clipScale, createMengerViewer, pickCell, type Drawn } from "./viewer";
import "../garden/garden.css";
import "./recursive-solid.css";

const rgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16) / 255,
  parseInt(hex.slice(3, 5), 16) / 255,
  parseInt(hex.slice(5, 7), 16) / 255,
];
const clampPitch = (p: number) =>
  Math.max(-mengerLimits.pitch, Math.min(mengerLimits.pitch, p));
const clampPan = (v: number) =>
  Math.max(-mengerLimits.pan, Math.min(mengerLimits.pan, v));
// The manual camera's moves, as the 3D notebook makes them: a drag orbits
// by 0.008 radians a pixel, or pans with shift; two fingers zoom about
// their midpoint and pan as it moves, and never turn; the wheel zooms
// about the pointer. A point under the pointer keeps showing what it
// showed. at is in clip units, −1 to 1.
export function zoomAt(
  v: MengerView,
  at: { x: number; y: number },
  factor: number,
  width: number,
  height: number,
): MengerView {
  const [lo, hi] = mengerLimits.zoom;
  const zoom = Math.max(lo, Math.min(hi, v.zoom * factor));
  const [sx, sy] = clipScale(v, width, height);
  const [tx, ty] = clipScale({ ...v, zoom }, width, height);
  return {
    ...v,
    zoom,
    panX: clampPan(at.x / sx + v.panX - at.x / tx),
    panY: clampPan(at.y / sy + v.panY - at.y / ty),
  };
}
function panBy(
  v: MengerView,
  dx: number,
  dy: number,
  width: number,
  height: number,
): MengerView {
  const [sx, sy] = clipScale(v, width, height);
  return {
    ...v,
    panX: clampPan(v.panX - (2 * dx) / width / sx),
    panY: clampPan(v.panY + (2 * dy) / height / sy),
  };
}

export function RecursiveSolidPreview({
  entry,
  onReturn,
}: {
  entry: RecursiveSolidEntry;
  onReturn: (via: "keyboard" | "pointer") => void;
}) {
  const theme = useTheme(),
    dialog = useRef<HTMLDialogElement>(null),
    back = useRef<HTMLButtonElement>(null),
    physicalEntry = useRef<HTMLButtonElement>(null),
    physicalWrap = useRef<HTMLSpanElement>(null),
    quiet = useQuietFocus(dialog),
    physicalQuiet = useQuietFocus(physicalWrap);
  const workshop = useContext(RecursiveWorkshopContext);
  const [study, setStudy] = useState<MengerStudy>(() =>
    structuredClone(entry.study.recursiveSolid ?? defaultMenger),
  );
  // The view Home and Reset view return to: the one the study opened with.
  const home = useRef(study.view);
  const [shown, setShown] = useState<{ key: string; surface: MengerSurface }>();
  const [error, setError] = useState<{
    message: string;
    field?: string;
    key?: string;
  }>({ message: "" });
  const [attempt, setAttempt] = useState(0);
  // The face last tapped: the generation that exposed it, or −1 for the
  // inside of a cube the cut opens.
  const [face, setFace] = useState<{ address: string; exposed: number }>();
  const session = useRef<LatestSession<MengerRequest, MengerSurface> | null>(
    null,
  );
  const key = JSON.stringify(mengerRequest(study));
  const current = shown?.key === key;
  const surface = shown?.surface;
  const depth = surface?.depth ?? 0;
  const motion: MengerMotion = study.motion ?? defaultMotion;
  // Playing the generations: where the timeline stands, from 0 to 1.
  const [film, setFilm] = useState<{ time: number }>();
  const [playing, setPlaying] = useState(false);
  const [finished, setFinished] = useState(false);
  const [exporting, setExporting] = useState(false),
    [exportProgress, setExportProgress] = useState(0);
  const stopClock = useRef<() => void>(() => {}),
    stillGeneration = useRef(0),
    movieGeneration = useRef(0),
    exportAbort = useRef<AbortController | null>(null);
  const exportState = useMotionExport();
  const exportSection = useDisclosure("recursive-solid-export");
  const view = useRef<HTMLDivElement>(null),
    playback = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    viewer = useRef<ReturnType<typeof createMengerViewer> | null>(null);
  const [viewError, setViewError] = useState<string>();
  // Where the carving stands: the study's generation, or between the
  // generations at the timeline's time.
  const carving = film
    ? carvingAt(progressAt(film.time, motion.repeat, "steady"), depth)
    : depth;
  const drawnView = film
    ? shownView(study.view, motion, film.time)
    : study.view;
  const durationError =
    !Number.isFinite(motion.duration) ||
    motion.duration < mengerLimits.duration[0] ||
    motion.duration > mengerLimits.duration[1]
      ? "Duration must be 0.1–3,600 seconds."
      : "";
  const activeError =
    error.message && error.key === key
      ? { field: error.field, message: error.message }
      : undefined;
  const valid = !activeError;
  const ready = valid && current;
  // The selection as drawn: a piece of this generation or an ancestor of
  // one; a longer address lies past it.
  const selected =
    study.selected && study.selected.length <= depth
      ? study.selected
      : undefined;
  const palette = plotPalette(theme.dark, theme.scheme);
  const inks = generationInks(theme.dark, theme.scheme);
  const drawn = (): Drawn => ({
    view: drawnView,
    shares: sharesAt(carving, depth),
    inks: inks.map(rgb),
    background: rgb(palette.bg),
    cut: study.cut,
    ...(selected && {
      block: { cell: cellOf(selected), generation: selected.length },
    }),
  });
  // The 3D study a link saves: one overlay per link.
  const linkStudy = (recursiveSolid: MengerStudy): SpatialStudy => {
    const {
      threeBody: _,
      oloid: __,
      physical,
      surfacePhysical,
      lightPhysical,
      ...base
    } = entry.study;
    const closed = <T extends { open?: boolean }>(p: T) => {
      const { open: _, ...rest } = p;
      return rest;
    };
    return {
      ...base,
      ...(physical && { physical: closed(physical) }),
      ...(surfacePhysical && { surfacePhysical: closed(surfacePhysical) }),
      ...(lightPhysical && { lightPhysical: closed(lightPhysical) }),
      recursiveSolid,
    } as SpatialStudy;
  };

  useEffect(() => {
    session.current = new LatestSession(
      () => new EngineClient(),
      (client, q: MengerRequest) => client.recursiveSurface(q),
    );
    return () => {
      stillGeneration.current++;
      movieGeneration.current++;
      exportAbort.current?.abort();
      stopClock.current();
      session.current?.cancel();
    };
  }, []);
  useWorkspaceViewport(dialog, true);
  useLayoutEffect(() => {
    if (entry.via === "pointer") quiet.onPointerDown();
    dialog.current!.showModal();
    quiet.quiet();
    back.current!.focus();
  }, []);
  // Generation follows the settings; the session keeps only the newest
  // unsent request, and a superseded reply is never shown.
  useEffect(() => {
    if (current) return;
    const request = mengerRequest(study);
    session.current!.update(
      request,
      (r) => {
        setShown({ key, surface: r });
        setError({ message: "" });
      },
      (e) =>
        setError({
          message: e.message,
          field: e instanceof EngineError ? e.field : undefined,
          key,
        }),
    );
    return () => session.current?.invalidate();
  }, [key, attempt]);

  useEffect(() => {
    if (!canvas.current) return;
    try {
      viewer.current = createMengerViewer(canvas.current);
    } catch (e) {
      setViewError((e as Error).message);
    }
    return () => {
      viewer.current?.dispose();
      viewer.current = null;
    };
  }, []);
  useEffect(() => {
    if (surface && viewer.current) viewer.current.upload(surface);
  }, [surface]);
  const latest = useRef(drawn);
  latest.current = drawn;
  useEffect(() => {
    viewer.current?.draw(drawn());
  });
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const observer = new ResizeObserver(() =>
      viewer.current?.draw(latest.current()),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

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
  const canPlay = ready && !durationError && !exporting && depth > 0;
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
  const edit = (change: (s: MengerStudy) => MengerStudy) => {
    endFilm();
    setStudy(change);
  };
  const setMotion = (change: Partial<MengerMotion>) => {
    pause();
    setStudy((s) => ({ ...s, motion: { ...s.motion, ...change } }));
  };
  const setView = (v: MengerView) => setStudy((s) => ({ ...s, view: v }));
  const select = (address: number[] | undefined) =>
    setStudy(({ selected: _, ...s }) =>
      address ? { ...s, selected: address } : s,
    );
  const aboutHeading = useRef<HTMLHeadingElement>(null);
  const selectFromList = (address: number[]) => {
    select(address);
    setFace(undefined);
    requestAnimationFrame(() => {
      quiet.quiet();
      aboutHeading.current?.focus({ preventScroll: true });
    });
  };

  function openPhysical(via: "keyboard" | "pointer") {
    if (!ready) return;
    endFilm();
    const { open: _, ...settings } =
      study.physical ?? defaultRecursivePhysical(study.generation);
    workshop.begin({
      depth: study.generation,
      settings,
      keep: (physical) => setStudy((t) => ({ ...t, physical })),
      link: (physical) => linkStudy({ ...study, physical }),
      via,
      restoreFocus: (returnVia) => {
        if (returnVia === "pointer") physicalQuiet.onPointerDown();
        else physicalQuiet.onKeyDownCapture();
        physicalQuiet.quiet();
        physicalEntry.current?.focus({ preventScroll: true });
      },
    });
  }
  // A link that saved the workshop open reopens it once its generation is
  // ready.
  const reopened = useRef(!entry.study.recursiveSolid?.physical?.open);
  useEffect(() => {
    if (reopened.current || !ready) return;
    reopened.current = true;
    openPhysical("keyboard");
  }, [ready]);

  const metadata = () => ({
    kind: "menger-construction",
    version: surface?.version,
    family: "menger",
    generation: depth,
    units: "cube edge = 1, centered at the origin",
    ...(surface && { ...surface.admission, side: surface.side }),
    statement:
      "A finite generation of the Menger construction, never the infinite sponge. Each face is drawn in the ink of the generation whose removal exposed it.",
    ...(selected && {
      selected: {
        address: selected,
        generation: selected.length,
        cell: cellOf(selected),
      },
    }),
    view: drawnView,
    cut: study.cut,
    theme: theme.dark ? "dark" : "light",
    scheme: theme.scheme,
    ...(film && {
      carving: {
        time: film.time,
        at: carving,
        shown: carvingLabel(carving),
      },
    }),
  });
  async function still(_format: string, settings: Still) {
    if (!ready || !surface) return;
    const id = ++stillGeneration.current;
    try {
      await mengerStill({
        surface,
        drawn: drawn(),
        metadata: metadata(),
        still: settings,
        current: () => id === stillGeneration.current,
      });
    } catch (e) {
      if (id === stillGeneration.current)
        setError({ message: (e as Error).message, key });
    }
  }
  useEffect(() => {
    stillGeneration.current++;
  }, [
    key,
    carving,
    JSON.stringify(drawnView),
    study.cut,
    JSON.stringify(selected),
    theme.dark,
    theme.scheme,
  ]);
  // The movie freezes the surface, view and appearance when it starts;
  // only Cancel or Return discards it.
  async function movie() {
    if (!canPlay || !surface) return;
    pause();
    setExporting(true);
    setExportProgress(0);
    const id = ++movieGeneration.current;
    const controller = new AbortController();
    exportAbort.current = controller;
    const { view: _, shares: __, ...appearance } = drawn();
    try {
      await mengerMovie({
        surface,
        drawn: appearance,
        view: study.view,
        motion: { ...motion },
        metadata: {
          ...metadata(),
          view: study.view,
          motion: {
            ...motion,
            carving:
              "generation g's tunnels open from no width to a third of their cell over the g-th of n equal spans of the timeline, eased",
          },
        },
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

  // Gestures: a drag turns, shift-drag pans, two fingers zoom and pan, the
  // wheel zooms about the pointer, and a tap selects.
  const gesture = useRef(createGesture()),
    panning = useRef(false),
    tap = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const viewNow = useRef(study.view);
  viewNow.current = study.view;
  const box = () => canvas.current!.getBoundingClientRect();
  const clipAt = (clientX: number, clientY: number) => {
    const b = box();
    return {
      x: ((clientX - b.left) / b.width) * 2 - 1,
      y: 1 - ((clientY - b.top) / b.height) * 2,
    };
  };
  const move = (v: MengerView) => {
    viewNow.current = v;
    setView(v);
  };
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const b = el.getBoundingClientRect();
      move(
        zoomAt(
          viewNow.current,
          clipAt(e.clientX, e.clientY),
          Math.exp(-e.deltaY * 0.001),
          b.width,
          b.height,
        ),
      );
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  const choose = (clientX: number, clientY: number) => {
    if (!ready || film || !surface) return;
    const b = box(),
      at = clipAt(clientX, clientY);
    const hit = pickCell(
      depth,
      study.view,
      at.x,
      at.y,
      b.width,
      b.height,
      study.cut,
    );
    if (!hit) {
      select(undefined);
      setFace(undefined);
      return;
    }
    const address = addressOf(hit.cell, depth);
    select(address);
    setFace({ address: address.join("."), exposed: hit.exposed });
  };
  const keyMove = (key: string, shift: boolean): MengerView | undefined => {
    const v = viewNow.current;
    const b = box();
    const d = 0.05 / v.zoom;
    switch (key) {
      case "ArrowLeft":
        return shift
          ? { ...v, panX: clampPan(v.panX - d) }
          : { ...v, yaw: v.yaw - 0.1 };
      case "ArrowRight":
        return shift
          ? { ...v, panX: clampPan(v.panX + d) }
          : { ...v, yaw: v.yaw + 0.1 };
      case "ArrowUp":
        return shift
          ? { ...v, panY: clampPan(v.panY + d) }
          : { ...v, pitch: clampPitch(v.pitch - 0.1) };
      case "ArrowDown":
        return shift
          ? { ...v, panY: clampPan(v.panY - d) }
          : { ...v, pitch: clampPitch(v.pitch + 0.1) };
      case "+":
      case "=":
        return zoomAt(v, { x: 0, y: 0 }, 1.1, b.width, b.height);
      case "-":
        return zoomAt(v, { x: 0, y: 0 }, 1 / 1.1, b.width, b.height);
      case "Home":
        return home.current;
    }
    return undefined;
  };

  const message = activeError?.message ?? durationError;
  const title = activeError
    ? activeError.field
      ? "Generation"
      : undefined
    : durationError
      ? "Duration"
      : undefined;
  const [claimed, setClaimed] = useState(false);
  const claim = useCallback((_key: string, on: boolean) => setClaimed(on), []);
  const target = useMemo(
    () => ({ label: title, message, claim, touch: () => {} }),
    [title, message, claim],
  );
  const about = selected ? explain(selected, depth) : undefined;
  const faceNote =
    face && selected && face.address === selected.join(".")
      ? face.exposed < 0
        ? "You tapped its inside, opened by the cut."
        : face.exposed === 0
          ? "The face you tapped is one of the cube's own."
          : `The face you tapped was exposed by generation ${formatCount(face.exposed)}.`
      : undefined;
  const legendUpTo = film ? Math.ceil(carving - 1e-9) : depth;
  const playbackControls = (
    <div
      ref={playback}
      id="recursive-solid-playback"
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
          help={mengerHelp.progress}
          helpBeforeControl
        >
          <ProgressSlider
            progress={film?.time ?? (finished ? 1 : 0)}
            disabled={!ready || exporting || playing || depth === 0}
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
          {surface
            ? ` · ${carvingLabel(carving)} of ${formatCount(depth)}`
            : ""}
          {film && !playing && film.time < 1 ? " · Paused" : ""}
        </p>
      </div>
    </div>
  );
  return (
    <dialog
      ref={dialog}
      className="workspace garden recursive-solid"
      aria-labelledby="recursive-solid-title"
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
          <>Recursive solids · generation {formatCount(study.generation)}</>
        }
        title="The Menger construction"
        titleId="recursive-solid-title"
      >
        <ShareLink
          notebook="3d"
          validate={spatialStudy}
          study={() => linkStudy(study)}
          disabled={!valid || !current}
        />
        <ExportImageMenu
          kind="menger-construction"
          revision={JSON.stringify([
            key,
            carving,
            drawnView,
            study.cut,
            selected,
            theme.dark,
            theme.scheme,
          ])}
          disabled={!ready || playing || exporting}
          base={mengerPage}
          pngItems={[{ format: "png", label: "PNG image" }]}
          onSave={still}
        />
        <span
          ref={physicalWrap}
          className="paths-entry"
          onPointerDown={physicalQuiet.onPointerDown}
          onKeyDownCapture={physicalQuiet.onKeyDownCapture}
        >
          <button
            ref={physicalEntry}
            type="button"
            className="export"
            disabled={!ready || exporting}
            onClick={(e) =>
              openPhysical(e.detail === 0 ? "keyboard" : "pointer")
            }
          >
            Make physical…
          </button>
        </span>
      </WorkspaceHeader>
      <FieldErrorContext.Provider value={target}>
        <div className="workspace-body">
          <aside className="workspace-panel">
            <p className="garden-intro">
              A cube is cut into 27 cubes, and the center and the six face
              centers are removed; each of the 20 left is cut the same way.
              Every generation is an exact finite union of cubes, never the
              infinite sponge. Each face is drawn in the ink of the generation
              that exposed it.
            </p>
            <p className="note garden-gestures">
              Click or tap a cube to see where it came from. Drag to turn,
              shift-drag to pan; scroll or pinch to zoom. Keys on the drawing:
              arrows, shift-arrows, + / −, Home. Cut away the near half shows
              the tunnels inside.
            </p>
            <h3 className="garden-section">The construction</h3>
            <Field label="Generation" help={mengerHelp.generation}>
              <select
                value={study.generation}
                disabled={exporting}
                onChange={(e) => {
                  const generation = Number(e.currentTarget.value);
                  setFace(undefined);
                  edit((s) => ({ ...s, generation }));
                }}
              >
                {Array.from({ length: maxDepth + 1 }, (_, n) => (
                  <option key={n} value={n}>
                    {n} · {plural(20 ** n, "cube")}
                  </option>
                ))}
              </select>
            </Field>
            <p
              className="note garden-summary"
              data-current={current || undefined}
            >
              {surface ? summary(depth) : "Building the generation…"}
            </p>
            <section
              className="garden-selection recursive-selection"
              aria-label="Selected cube"
            >
              {surface && (
                <>
                  <div
                    className="garden-step"
                    role="group"
                    aria-label="Selection"
                  >
                    <button
                      type="button"
                      disabled={!study.selected}
                      onClick={() => {
                        select(undefined);
                        setFace(undefined);
                      }}
                    >
                      Clear selection
                    </button>
                  </div>
                  {about && selected ? (
                    <div className="garden-about">
                      <h3 ref={aboutHeading} tabIndex={-1}>
                        {pieceName(selected)}
                      </h3>
                      <p className="garden-facts">{about.facts}</p>
                      <p>{about.text}</p>
                      {faceNote && <p className="note">{faceNote}</p>}
                      {selected.length > 1 && (
                        <div
                          className="recursive-ancestry"
                          role="group"
                          aria-label="Ancestors"
                        >
                          {selected.slice(0, -1).map((_, i) => {
                            const a = selected.slice(0, i + 1);
                            return (
                              <button
                                key={i}
                                type="button"
                                onClick={() => selectFromList(a)}
                              >
                                {pieceName(a)}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ) : (
                    <p className="note">
                      {study.selected
                        ? `The selected cube lies past generation ${formatCount(depth)}.`
                        : "No cube selected."}
                    </p>
                  )}
                </>
              )}
            </section>
            <h3 className="garden-section">Motion</h3>
            <fieldset disabled={exporting} className="garden-reveal">
              <div className="pair">
                <Field label="Duration" help={mengerHelp.duration}>
                  <input
                    type="number"
                    min={0.1}
                    max={3600}
                    step="any"
                    value={Number.isNaN(motion.duration) ? "" : motion.duration}
                    onChange={(e) =>
                      setMotion({ duration: e.currentTarget.valueAsNumber })
                    }
                  />
                </Field>
                <Field label="Repeat" help={mengerHelp.repeat}>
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
              <Field label="Camera while playing" help={mengerHelp.camera}>
                <select
                  value={motion.camera}
                  onChange={(e) =>
                    setMotion({
                      camera: e.currentTarget.value as MengerMotion["camera"],
                    })
                  }
                >
                  <option value="orbit">Orbit once</option>
                  <option value="hold">Hold your view</option>
                </select>
              </Field>
              <MotionExportSettings
                state={exportState}
                id="recursive-solid-export-settings"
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
            aria-label="The Menger construction"
          >
            <div className="workspace-figure">
              <div
                className="garden-view workspace-view"
                ref={view}
                data-motion-time={film?.time}
                data-playing={playing || undefined}
              >
                <canvas
                  ref={canvas}
                  id="recursive-solid-artwork"
                  className="recursive-solid-canvas"
                  role="img"
                  tabIndex={0}
                  aria-label={`The Menger construction, ${carvingLabel(carving).toLowerCase()}. Drag to turn, shift-drag to pan, scroll or pinch to zoom; click or tap a cube to select it. Arrow keys turn; shift-arrows pan; plus and minus zoom; Home returns to the opening view.`}
                  aria-busy={!ready}
                  data-depth={surface?.depth}
                  data-carving={carving}
                  data-cut={study.cut || undefined}
                  data-triangles={surface?.exposed.length}
                  data-view={JSON.stringify(drawnView)}
                  style={{ touchAction: "none" }}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    try {
                      e.currentTarget.setPointerCapture(e.pointerId);
                    } catch {
                      /* uncaptured */
                    }
                    if (!gesture.current.count) {
                      panning.current = e.shiftKey;
                      tap.current = {
                        x: e.clientX,
                        y: e.clientY,
                        moved: false,
                      };
                    } else tap.current = null;
                    gesture.current.down(e);
                  }}
                  onPointerMove={(e) => {
                    const m = gesture.current.move(e);
                    if (!m) return;
                    const t = tap.current;
                    if (t && Math.hypot(e.clientX - t.x, e.clientY - t.y) > 4)
                      t.moved = true;
                    if (t && !t.moved) return;
                    const b = box();
                    if (m.kind === "pinch") {
                      const zoomed = zoomAt(
                        viewNow.current,
                        clipAt(m.mid.x, m.mid.y),
                        m.scale,
                        b.width,
                        b.height,
                      );
                      move(panBy(zoomed, m.dx, m.dy, b.width, b.height));
                    } else if (panning.current)
                      move(
                        panBy(viewNow.current, m.dx, m.dy, b.width, b.height),
                      );
                    else
                      move({
                        ...viewNow.current,
                        yaw: viewNow.current.yaw + m.dx * 0.008,
                        pitch: clampPitch(viewNow.current.pitch + m.dy * 0.008),
                      });
                  }}
                  onPointerUp={(e) => {
                    gesture.current.up(e);
                    const t = tap.current;
                    tap.current = null;
                    if (t && !t.moved) choose(e.clientX, e.clientY);
                  }}
                  onPointerCancel={(e) => {
                    gesture.current.up(e);
                    tap.current = null;
                  }}
                  onLostPointerCapture={(e) => gesture.current.up(e)}
                  onKeyDown={(e) => {
                    const next = keyMove(e.key, e.shiftKey);
                    if (!next) return;
                    e.preventDefault();
                    move(next);
                  }}
                />
                {(!surface || viewError) && (
                  <p className="garden-placeholder" role="status">
                    {viewError ?? "Building the generation…"}
                  </p>
                )}
              </div>
              <div className="workspace-notes">
                <div className="workspace-view-row recursive-view-row">
                  <div
                    className="legend garden-legend"
                    aria-label="Generations"
                  >
                    <LegendEntries
                      entries={Array.from({ length: maxDepth + 1 }, (_, g) => ({
                        key: `generation-${g}`,
                        shown: !!surface && g <= legendUpTo,
                        content: (
                          <>
                            <span
                              className="recursive-swatch"
                              style={{ background: inks[g] }}
                            />
                            {generationName(g)}
                          </>
                        ),
                      }))}
                    />
                  </div>
                  <CutSwitch
                    cut={study.cut}
                    onCut={(cut) => setStudy((s) => ({ ...s, cut }))}
                  />
                  <button type="button" onClick={() => move(home.current)}>
                    Reset view
                  </button>
                </div>
              </div>
            </div>
            {playbackControls}
          </section>
        </div>
      </FieldErrorContext.Provider>
    </dialog>
  );
}
