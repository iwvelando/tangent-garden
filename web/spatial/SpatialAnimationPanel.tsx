import { createPortal } from "react-dom";
import {
  count as formatCount,
  elapsed,
  liveReadout,
  mebibytes,
  progressPercent,
  readout as formatNumber,
} from "../number-format";
import {
  sampleSpatialFamily,
  type SpatialFamilySettings,
  type SpatialFamilyMember,
} from "./family";
import {
  familyCameraHelp,
  familyFlightHelp,
  familyMotionHelp,
} from "../family-motion";
import { cameraSource, flightLoops } from "../camera-composition";
import { engravingReadout } from "../engraving-phrase";
import {
  EngravingPhraseEditor,
  engravingProblemField,
} from "../EngravingPhraseEditor";
import {
  compileSpatialEngraving,
  defaultSpatialEngraving,
  engravingBounds,
  sampleSpatialEngraving,
  spatialEngravingCameraHelp,
  spatialEngravingError,
  spatialEngravingLayersHelp,
  type CompiledSpatialEngraving,
} from "./engraving";
import {
  fullRefinementHelp,
  lowersRefinement,
  playbackRefinement,
  withoutReceiverInset,
} from "./receiver-view";
import type { ColorScheme } from "../color-schemes";
import { AnimationValues } from "../AnimationValues";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { FrameRateField } from "../FrameRateField";
import { ProgressSlider } from "../ProgressSlider";
import type { SpatialAnimation } from "./link";
import { EngineClient, playbackEngineCount } from "../engine-client";
import { play } from "../playback";
import {
  asymptoteHelp,
  cycles,
  paceChoices,
  paceHelp,
  progressAt,
  repeatChoices,
  type Pace,
  type Repeat,
} from "../timing";
import { loopGap, loops, repeatHelp, smoothLoopHelp } from "./loop";
import {
  applyTracks,
  availableTargets,
  fitsFrames,
  flightLens,
  integerTargets,
  reveal,
  revealedThrough,
  targetLabel,
  targetValue,
  type AnimationMode,
  type AnimationView,
  type CameraMode,
  type NumericTrack,
  type Target,
  type Track,
  type Viewport,
} from "./animation";
import type {
  Bounds3,
  Frame,
  HarmonicChainTrack,
  RefinementView,
  SpatialConfig,
  SurfaceQuery,
} from "./types";
import { gridLayout, gridViews } from "./grid";
import type { ExportLayout } from "../export-quality";
import {
  probeIndex,
  probeSteps,
  probeTarget,
  probeWhere,
  probeStep,
  probeSample,
  surfaceTerms,
  gridded,
  probeOptions,
  heldProbe,
  columnShare,
  motionOn,
  type GridPlace,
  probeMotions,
  probeMotionHelp,
  probeBetween,
  probeBetweenGrid,
  probePlaced,
  isGridPoint,
  surfaceQuery,
  gridDomain,
  type GridPoint,
  parameterAt,
  curveDomain,
  curveStep,
  sampleProbe,
  type CurveProbe,
  type Probe,
  type ProbeMotion,
  type ProbePlace,
} from "./probe";
import {
  drawnLength,
  noLength,
  noShare,
  outsideFrame,
  revealedProbe,
  unreached,
} from "../probe";
import type { ProbeQuery } from "../types";
import type { Layers } from "./renderer";
import { buildScene, scenePasses } from "./scene";
import { movedCut, sweepExtent, sweepOffset, type CutSpec } from "./cut";
import { needsTarget, type Sight } from "./sight";
import { trace, traceTimeline, type Timeline } from "./raytrace";
import {
  defaultScale,
  exportEncoding,
  exportTiming,
  largestScale,
  resolutionHelp,
} from "../export-quality";
import { spatialFits } from "./limits";
import {
  defaultQuality,
  detectFormats,
  formatText,
  type ExportFormat,
  type Formats,
} from "../export-formats";
import { saveFile } from "../export-image";
import { KeyViews, KeyViewEasing, KeyViewSwitch } from "../KeyViews";
import {
  heldLevel,
  holdPlan,
  restsAtMost,
  holdShare,
  type Holds,
  type Story,
} from "./story";
import { easedPath, withEase } from "../key-views";
import { Field, FieldErrorContext, StudyError } from "../Field";
import { tiered, withMore } from "../help";
import { useDisclosure } from "../useDisclosure";
import {
  compileSpatialPhrase,
  createSpatialPhraseSampler,
  defaultSpatialPhrase,
  spatialPhraseError,
  spatialPhraseKeys,
  spatialPhraseProblemField,
  spatialPhraseTargets,
  spatialPhraseViewError,
  type CompiledSpatialPhrase,
  type SpatialPhrase,
  type SpatialPhraseView,
} from "./phrase";
import { phraseDuration, phraseKeyField } from "../phrase-timeline";
import {
  PhraseTimelineEditor,
  phraseParameterHelp,
  phrasePaceHelp,
} from "../PhraseEditor";
import {
  PhaseLayers,
  PhaseTurns,
  spatialPhraseCameraHelp,
  spatialPhraseHelp,
  spatialReveal,
} from "./PhraseControls";
import type { SpatialCamera } from "./link";
import {
  defaultPath,
  asFirst,
  flightPieces,
  keyFromView,
  keyLabel,
  maxTurns,
  pathError,
  fitFrame,
  pathView,
  pieceAt,
  framedDepths,
  pathHelp,
  pathPivots,
  pathLeg,
  pathStyles,
  type CameraPath,
  type KeyView,
  type PathPivot,
  type PathStyle,
  type Piece,
} from "./path";
import { refinementView } from "./scene";
import { spatialPlainZoom, viewZoom } from "../refinement";
import {
  rideChoices,
  rideError,
  rideFields,
  rideHelp,
  ridePath,
  rideRange,
  rideReadout,
  snapRide,
  defaultRide,
  type Ride,
  type RidePath,
} from "./ride";

type Status =
  "idle" | "preparing" | "playing" | "paused" | "complete" | "exporting";
type Session = {
  family?: {
    settings: SpatialFamilySettings;
    members: readonly SpatialFamilyMember[];
  };
  // Present only while playing an engraving phrase over the family.
  engraving?: CompiledSpatialEngraving;
  original: Frame;
  // Present only while revealing a harmonic study: its chain at every sample.
  chains?: HarmonicChainTrack;
  first: Frame;
  final: Frame;
  tracks: NumericTrack[];
  // The level's rests beside a story's event, when it has them.
  holds?: Holds;
  mode: AnimationMode;
  // Present only while tracing rays.
  timeline?: Timeline;
  // Present only while the probe is on, which every animation draws: its
  // setup when playback began, and, with parameters, how it moves as they
  // vary (see heldProbe).
  probe?: Probe;
  motion?: ProbeMotion;
  // The probe on the study as it begins, the curve probe or a patch's
  // point, and whether it stands between samples, where Go places it in
  // each frame.
  point?: CurveProbe | GridPoint | null;
  between?: boolean;
  // The entered cut when playback began, drawn by every mode, and the
  // range a peel moves it over.
  cut: CutSpec | null;
  extent?: [number, number];
  // The sight when playback began, for an export.
  sight: Sight;
  // Present only while flying a camera path, alone or while the geometry
  // moves: the path when playback began, and the study's bounds then, which
  // its key views were taken about.
  path?: CameraPath;
  around?: Bounds3;
  // How far each view's framed point stands from the plane through the
  // center, when the path turns about the geometry (see framedDepths).
  depths?: number[];
  // Present only while flying a path in a study refined to its view: the
  // page's size, which each frame's view is taken at. Over a fixed study
  // (every mode but parameters), the flight's pieces (path.ts), each
  // refined once when first needed and kept for the session, playback and
  // export alike, and the study refined to no view, which frames at the
  // fitted zoom or wider draw. While parameters vary, each frame is
  // refined to its own view.
  page?: { width: number; height: number };
  pieces?: Piece[];
  refined?: Map<number, Promise<Frame>>;
  plain?: Frame;
  // The last calculated frame of varying parameters and the request it
  // answers: a frame asking for the same, as every frame of a rest does
  // while the camera flies on, reuses it rather than calculating it again.
  // One is kept; an engine's reply depends on its request alone.
  last?: { key: string; frame: Promise<Frame> };
  // Present only while riding a ray: its polyline, the bounds its lens is
  // framed about, and the trace's total optical path.
  ride?: { path: RidePath; around: Bounds3; total: number };
  // Present only while playing a phrase: its compiled boundaries, and the
  // sampler every frame of playback, seeking and export comes from.
  phrase?: CompiledSpatialPhrase;
  phraseSample?: ReturnType<typeof createSpatialPhraseSampler>;
  camera: CameraMode;
  heldView?: Viewport;
  // Present only while parameters vary under the current view in a study
  // refined to it: what that view shows, which every frame is refined to.
  focus?: RefinementView;
  // Whether frames calculated while playing spread the receiver one
  // refinement level coarser (see playbackRefinement).
  coarse: boolean;
  duration: number;
  // How the duration is spent (see timing.ts): the progress is the time
  // the timeline stands at.
  repeat: Repeat;
  pace: Pace;
  length: number;
  progress: number;
};
// Whether the session's frames come without calculating, so playback may
// aim for 60 a second: they are calculated while parameters vary or the
// probe moves between samples, and every other mode draws the prepared
// study.
// A phrase calculates its frames while one of its phases moves a parameter.
export const redraws = (s: Pick<Session, "mode" | "between" | "phrase">) =>
  !(
    s.mode === "parameters" ||
    (s.mode === "probe" && !!s.between) ||
    !!s.phrase?.phases.some((p) => p.moves)
  );
// Every label the play button takes, so a player that sizes it to its label
// (a workspace's stage, web/workspace.css) keeps it one width.
const playReserve = "Play animation\nReplay\nPreparing…\nPause\nResume";
// The rests' help: where the level rests, and for how long.
const holdsHelp = (story: Story) => {
  const levels = story.sides.map((s) => formatNumber(s.level));
  if (story.order === "down") levels.reverse();
  const at =
    levels.length === 2
      ? `c = ${levels[0]} and c = ${levels[1]}`
      : `c = ${levels.slice(0, -1).join(", ")} and ${levels.at(-1)}`;
  return tiered(
    `The level rests at ${at} as it passes them.`,
    `Each rest takes ${progressPercent(Math.min(holdShare, restsAtMost / levels.length))} of the duration, and the level moves steadily between them, every frame calculated. It applies only while the study keeps its story's expression and box.`,
  );
};

// What each motion and camera is called in the notebook's menus, for a
// preview that offers the study's own beside the flight.
const spatialModeLabel = (mode: AnimationMode, format?: string) =>
  ({
    reveal:
      format === "implicit" ? "Rise through the box" : "Draw along the curve",
    parameters: "Vary parameters",
    orbit: "Orbit the study",
    trace: "Trace rays",
    probe: "Move the probe",
    cut: "Peel away with the cut",
    path: "Fly through key views",
    phrase: "Play a phrase",
  })[mode];
const cameraLabels: Record<CameraMode, string> = {
  hold: "Hold final view",
  current: "Hold current view",
  follow: "Follow center, fixed zoom",
  fit: "Fit each frame",
  path: "Fly through key views",
  ride: "Ride a ray · perspective",
};

type Props = {
  family?: {
    settings: SpatialFamilySettings;
    error?: string;
    members: readonly SpatialFamilyMember[];
    onChange: (
      change: (previous?: SpatialFamilySettings) => SpatialFamilySettings,
    ) => void;
  };
  preview?: boolean;
  // In a preview, where to offer the reveal and the key-view flight with
  // their settings, for a drawing the reader turns over: the workspace's
  // settings panel, beside the rest of its settings.
  flightSettings?: HTMLElement | null;
  // The motion and camera offered beside the flight there: the study's
  // own, else the spatial fit's reveal under a held view.
  own?: { mode: AnimationMode; camera: CameraMode };
  // Whether only the flight plays: an atlas inspection's numerical requests
  // belong to its grid, so the variant's own motion waits for adoption.
  flightOnly?: boolean;
  // Why a preview cannot play while Play is unavailable, in place of a
  // general note.
  unavailable?: string;
  frame: Frame | null;
  client: RefObject<EngineClient | null>;
  length: number;
  revision: string;
  disabled: boolean;
  // The parameter probe while it is on in a study that offers it, else
  // null.
  probe: Probe | null;
  // The entered cut while it is on and valid, else null.
  cut: CutSpec | null;
  // The sight as drawn (see sight.ts).
  sight: Sight;
  dark: boolean;
  scheme?: ColorScheme;
  layers: Layers;
  getCurrentView: () => Viewport | undefined;
  // What the drawing shows, while the study is refined to its view and
  // zoomed in, else null.
  getFocus?: () => RefinementView | null;
  // Whether the study is refined to its view, which lets a camera path zoom
  // to viewZoom and refines each frame to its own view, and the drawing's
  // page size then.
  refineView?: boolean;
  getPage?: () => { width: number; height: number } | undefined;
  onView: (view: AnimationView | null) => void;
  onRunning: (running: boolean) => void;
  // Called when Play or Resume is pressed, before the held view is read.
  onPlay: () => void;
  // Called once playback shows its first frame, or resumes, so the drawing
  // can be shown; never for a start that is refused.
  onReveal: () => void;
  // The animation setup, kept current for a study link.
  settings?: { current: SpatialAnimation | null };
  // A setup from a study link or an example, applied once per id. The
  // notebook passes it only once the frame belongs to that study, so
  // neither its tracks nor a trace mode is judged against the previous one.
  restore?: { id: number; settings: SpatialAnimation } | null;
  // Shows a key view in the drawing as its manual camera, to adjust it.
  onShowView: (view: SpatialCamera) => void;
  // The curated event the study is, while it is its story's (story.ts),
  // whose level can rest beside the event; else null.
  event?: Story | null;
  // The layers the study offers, with their labels, which a phrase's
  // phases can show or hide.
  layerOptions?: readonly (readonly [keyof Layers, string])[];
};

export function SpatialAnimationPanel({
  family,
  preview = false,
  flightSettings,
  own = { mode: "reveal", camera: "hold" },
  flightOnly = false,
  unavailable,
  frame,
  client,
  length,
  revision,
  disabled,
  probe,
  cut,
  sight,
  dark,
  scheme = "default",
  layers,
  getCurrentView,
  getFocus,
  refineView = false,
  getPage,
  onView,
  onRunning,
  onPlay,
  onReveal,
  settings,
  restore,
  onShowView,
  event = null,
  layerOptions = [],
}: Props) {
  const [modeChoice, setMode] = useState<AnimationMode>("reveal");
  const mode = family ? "reveal" : modeChoice;
  const probing = probe !== null;
  // What a probe animation moves along: the curve, or a surface.
  const target = frame && probe ? probeTarget(frame.config, probe) : "curve";
  const traceable = frame?.config.format === "rays";
  // Light is traced only in a mirror or interface study; another falls back
  // to revealing.
  useEffect(() => {
    if (frame && !traceable && modeChoice === "trace") setMode("reveal");
  }, [!!frame, traceable, modeChoice]);
  // The probe moves only while it is on; another study falls back to
  // revealing.
  useEffect(() => {
    if (!probing && mode === "probe") setMode("reveal");
  }, [probing, mode]);
  // The cut peels only while it is on and valid.
  const cutting = cut !== null;
  useEffect(() => {
    if (!cutting && modeChoice === "cut") setMode("reveal");
  }, [cutting, modeChoice]);
  const [cameraChoice, setCamera] = useState<CameraMode>("hold");
  // A family holds a view or flies key views; a phrase's views are its
  // camera (camera-composition.ts). Its path camera is its own choice, so
  // a source's path camera never carries into it.
  const camera = family
    ? family.settings.camera === "path"
      ? "path"
      : cameraChoice === "current"
        ? "current"
        : "hold"
    : cameraChoice;
  const chooseCamera = (value: CameraMode) => {
    if (family)
      family.onChange((previous) => {
        const { camera: _, ...settings } = previous ?? family.settings;
        return value === "path" ? { ...settings, camera: "path" } : settings;
      });
    if (!family || value !== "path") setCamera(value);
  };
  const [duration, setDuration] = useState(10);
  const [repeatChoice, setRepeat] = useState<Repeat>("once");
  // A family loops only while it flies over the still.
  const repeat =
    family && repeatChoice === "loop" && !flightLoops(family.settings.motion)
      ? "back-and-forth"
      : repeatChoice;
  const [pace, setPace] = useState<Pace>("steady");
  // Only motion that can return to its start loops; another keeps
  // repeating, back and forth.
  useEffect(() => {
    if (!family && !loops(mode) && repeat === "loop")
      setRepeat("back-and-forth");
  }, [mode, repeat]);
  const [tracks, setTracks] = useState<Track[]>([]);
  // How the probe moves while parameters vary; a grid has no length, so
  // keeping its share falls back to staying.
  const [probeMotion, setProbeMotion] = useState<ProbeMotion>("stays");
  const [fullRefinement, setFullRefinement] = useState(false);
  // Whether a story's level rests beside its event (story.ts's holdPlan).
  const [holds, setHolds] = useState(false);
  // The phrase a phrase animation plays, once edited or linked; until then
  // a starter over the current study. A refusal that names one of its
  // fields is shown under that field until the phrase or study changes.
  const [phrase, setPhrase] = useState<SpatialPhrase | undefined>();
  const [phraseProblem, setPhraseProblem] = useState<string | undefined>();
  const phrasable = !!frame && spatialPhraseTargets(frame.config).length > 0;
  const phraseDraft =
    phrase ??
    (frame && phrasable ? defaultSpatialPhrase(frame.config) : undefined);
  // A phrase's pace is its phases' own: the one they share, or the last
  // chosen when a link gives them several.
  const sharedPace = (p: { phases: { pace: Pace }[] }, chosen: Pace) =>
    p.phases.every((phase) => phase.pace === p.phases[0].pace)
      ? p.phases[0].pace
      : chosen;
  // An engraving phrase over the family, once chosen or linked, and the
  // first field it refuses.
  const engraving =
    family?.settings.motion === "phrase" ? family.settings.phrase : undefined;
  const engravingProblem =
    family && engraving
      ? (spatialEngravingError(engraving, family.settings.count) ?? undefined)
      : undefined;
  const phrasing = mode === "phrase" || !!engraving;
  // A phrase's duration is its phases'.
  const total = engraving
    ? phraseDuration(engraving)
    : mode === "phrase" && phraseDraft
      ? phraseDuration(phraseDraft)
      : duration;
  useEffect(() => {
    if (frame && !phrasable && modeChoice === "phrase") setMode("reveal");
  }, [!!frame, phrasable, modeChoice]);
  const motions =
    frame && probing
      ? probeMotions(
          frame.config,
          target,
          probeBetweenGrid(frame.config, probe!),
        )
      : [];
  useEffect(() => {
    if (motions.length && !motions.some((m) => m.value === probeMotion))
      setProbeMotion("stays");
  }, [motions.map((m) => m.value).join(","), probeMotion]);
  const [path, setPath] = useState<CameraPath>(defaultPath);
  const [ride, setRide] = useState<Ride>(defaultRide);
  // Only traced light has a ray to ride; another mode holds the final view.
  const rides = mode === "trace" && camera === "ride";
  useEffect(() => {
    if (modeChoice !== "trace" && cameraChoice === "ride") setCamera("hold");
  }, [modeChoice, cameraChoice]);
  // The path mode flies the key views with the geometry fixed; the path
  // camera flies them while it moves. The orbit turns the camera itself.
  // A family flies them over the still, or beside its members' motion.
  const flies = family
    ? cameraSource(family.settings.motion, camera) === "path"
    : mode === "path" ||
      (camera === "path" && mode !== "orbit" && mode !== "phrase");
  const [status, setStatus] = useState<Status>("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [live, setLive] = useState("");
  const section = useDisclosure("spatial-animation", true);
  const exportSection = useDisclosure("spatial-export");
  const [fps, setFPS] = useState(30);
  const [loop, setLoop] = useState(false);
  // Whether a grid's video names its views; off until chosen.
  const [captionChoice, setCaptions] = useState(false);
  const [scaleChoice, setExportScale] = useState(defaultScale);
  // Only resolutions this device draws are offered; a larger choice waits.
  // A study shown beside its face-on views exports them all, in their
  // layout.
  const planeViews = frame ? gridViews(frame.config) : null;
  const layout: ExportLayout | undefined = planeViews
    ? gridLayout(planeViews) === "grid"
      ? "grid"
      : "columns"
    : undefined;
  const captions = !!planeViews && captionChoice;
  const topScale = useMemo(() => {
    const fits = spatialFits(needsTarget(sight));
    return largestScale((size) => fits(size, false), layout, captions);
  }, [sight, layout, captions]);
  const exportScale = Math.min(scaleChoice, topScale);
  const resetScale = Math.min(defaultScale, topScale);
  // Each format keeps its own quality, starting from its default.
  const [qualities, setQualities] = useState(defaultQuality);
  const [exportNotice, setExportNotice] = useState("");
  const [format, setFormat] = useState<ExportFormat>("mp4");
  const [formats, setFormats] = useState<Formats | null>(null);
  // Offer only what this browser can encode. Safari and every iOS browser
  // cannot encode canvas WebP; some encoders refuse large H.264 frames.
  useEffect(() => {
    let current = true;
    const settings = {
      scale: exportScale,
      quality: qualities.mp4,
      layout,
      captions,
    };
    void detectFormats(settings, fps).then((found) => {
      if (current) setFormats(found);
    });
    return () => {
      current = false;
    };
  }, [exportScale, qualities.mp4, fps, layout, captions]);
  // MP4 is far smaller at comparable quality, so it leads when available.
  const offered = (["mp4", "webp"] satisfies ExportFormat[]).filter(
    (f) => formats && formats[f] !== "no",
  );
  const chosen = offered.includes(format) ? format : (offered[0] ?? format);
  const text = formatText[chosen];
  const quality = qualities[chosen];
  const setQuality = (value: number) =>
    setQualities((q) => ({ ...q, [chosen]: value }));
  const exportSize = exportEncoding({
    scale: exportScale,
    quality,
    layout,
    captions,
  });
  const defaultSize = exportEncoding({
    scale: resetScale,
    quality,
    layout,
    captions,
  });
  const exportReady = formats?.[chosen] === "yes";
  const exportHint = !formats
    ? ""
    : offered.length === 0
      ? "This browser can't save animations. You can still save single frames as PNG."
      : formats[chosen] === "size"
        ? `This browser can't save ${text.name} at ${exportSize.width} × ${exportSize.height}. Choose a lower export resolution${offered.length > 1 ? " or another format" : ""}.`
        : "";
  const exportAbort = useRef<AbortController | null>(null);
  const seekTarget = useRef<number | null>(null),
    scrubbing = useRef(-1);
  const epoch = useRef(0),
    playing = useRef<(() => void) | null>(null),
    session = useRef<Session | null>(null);
  // A second engine for parameter playback, alive only while it plays.
  const helper = useRef<EngineClient | null>(null);
  const release = () => {
    helper.current?.dispose();
    helper.current = null;
  };
  const targets = frame ? availableTargets(frame.config) : [];
  useEffect(() => {
    // A failed or unfinished calculation says nothing about which tracks
    // the study supports. Keep its setup until a result can decide.
    if (!frame) return;
    setTracks((previous) => {
      const retained = previous.filter((track) =>
        targets.includes(track.target),
      );
      if (retained.length === previous.length) return previous;
      return retained.length
        ? retained
        : targets.length
          ? [defaultTrack(targets[0])]
          : [];
    });
  }, [!!frame, targets.join(",")]);
  // After the retention and trace fallbacks below, which then see the
  // linked study's own frame.
  const restored = useRef<number | null>(null);
  // A preview's setup is the one it restored, never the defaults before it,
  // including while it waits for its first frame (restore null).
  if (settings && !(preview && restored.current !== restore?.id))
    settings.current = {
      mode: modeChoice,
      camera: cameraChoice,
      duration,
      tracks,
      probeMotion,
      ...(fullRefinement && { fullRefinement }),
      ...(holds && { holds }),
      ...(modeChoice === "phrase" && phraseDraft && { phrase: phraseDraft }),
      path,
      ride,
      repeat: repeatChoice,
      pace,
    };
  useEffect(() => {
    if (!restore || restore.id === restored.current) return;
    restored.current = restore.id;
    setMode(restore.settings.mode);
    setCamera(restore.settings.camera);
    setDuration(restore.settings.duration);
    setTracks(restore.settings.tracks);
    setProbeMotion(restore.settings.probeMotion);
    setFullRefinement(!!restore.settings.fullRefinement);
    setHolds(!!restore.settings.holds);
    setPhrase(restore.settings.phrase);
    setPhraseProblem(undefined);
    setPath(restore.settings.path);
    setRide(restore.settings.ride);
    setRepeat(restore.settings.repeat);
    setPace(restore.settings.pace);
  }, [restore]);
  const actionDisabled = disabled || !!family?.error || !!engravingProblem;
  const running =
    status === "playing" || status === "preparing" || status === "exporting";
  const active = status !== "idle";
  // An atlas inspection plays only the flight (see flightOnly).
  const waiting = preview && flightOnly && mode !== "path";
  const changeStatus = (next: Status) => {
    setStatus(next);
    onRunning(
      next === "playing" || next === "preparing" || next === "exporting",
    );
  };
  const cancel = (keepHelper = false) => {
    epoch.current++;
    seekTarget.current = null;
    playing.current?.();
    playing.current = null;
    if (!keepHelper) release();
    exportAbort.current?.abort();
    exportAbort.current = null;
  };
  const stop = () => {
    cancel();
    session.current = null;
    onView(null);
    changeStatus("idle");
    setProgress(0);
    setLive("");
    setError("");
    setExportNotice("");
  };
  useEffect(() => {
    stop();
    setPhraseProblem(undefined);
  }, [revision]);
  // A phrase compiles its layer events from the study's layers as it
  // begins; changing them returns to the study.
  const layerKey = JSON.stringify(layers);
  useEffect(() => {
    // Preparation has no installed session yet, but already owns the
    // entry layers. Invalidate its scalar and endpoint requests too.
    if (
      session.current?.phrase ||
      (mode === "phrase" && status === "preparing")
    )
      stop();
  }, [layerKey]);
  // Turning the probe off ends an animation that draws it.
  useEffect(() => {
    if (!probing && session.current?.probe) stop();
  }, [probing]);
  // So does turning the cut off, or leaving it invalid, during a peel.
  useEffect(() => {
    if (!cutting && session.current?.mode === "cut") stop();
  }, [cutting]);
  useEffect(
    () => () => {
      epoch.current++;
      playing.current?.();
      release();
      exportAbort.current?.abort();
    },
    [],
  );
  // Don't count time in a background tab. Resume is explicit when returning.
  useEffect(() => {
    const hidden = () => {
      if (document.hidden && status === "playing") pause();
    };
    document.addEventListener("visibilitychange", hidden);
    return () => document.removeEventListener("visibilitychange", hidden);
  }, [status]);

  function defaultTrack(target: Target): Track {
    const from = frame ? targetValue(frame.config, target, length) : 1;
    const to =
      target === "samples"
        ? Math.min(4800, from * 2)
        : target === "lines"
          ? Math.min(240, from + 20)
          : target === "count"
            ? Math.min(24, from + 4)
            : target === "uSamples" || target === "vSamples"
              ? Math.max(12, Math.round(from / 2))
              : target === "curves"
                ? Math.min(48, from + 4)
                : target === "azimuth"
                  ? from + 45
                  : target === "tube"
                    ? from * 0.75
                    : from + 1;
    return { target, from: String(from), to: String(to) };
  }
  function parameterMode(next: AnimationMode) {
    setMode(next);
    // Traced light enters a fixed view; a moving camera would chase it.
    if (next === "trace" && (camera === "follow" || camera === "fit"))
      setCamera("hold");
    // The orbit turns the camera itself.
    if (next === "orbit" && camera === "path") setCamera("hold");
    if (next === "parameters" && !tracks.length && targets.length)
      setTracks([defaultTrack(targets[0])]);
  }
  // The frame at a time on the timeline: the motion at its progress then.
  // Playback's own frames may be coarser, but a single pass ends on the
  // study's levels.
  async function sample(
    s: Session,
    time: number,
    engine = client.current!,
    playing = false,
  ): Promise<AnimationView> {
    if (s.family && s.engraving) {
      // Once and back and forth, each phase at its own pace.
      const progress = progressAt(
        time,
        s.repeat === "loop" ? "back-and-forth" : s.repeat,
        "steady",
      );
      return sampleSpatialEngraving(
        s.engraving,
        s.original.config,
        s.family.settings,
        s.family.members,
        progress * s.engraving.duration,
        { progress, time, complete: s.repeat === "once" && time === 1 },
        s.length,
      );
    }
    if (s.family)
      return sampleSpatialFamily(
        s.original.config,
        s.family.settings,
        s.family.members,
        { duration: s.duration, repeat: s.repeat, pace: s.pace },
        s.heldView!,
        time,
        s.length,
        s.camera === "current" ? "current" : "hold",
        s.path && {
          path: s.path,
          around: s.around!,
          cyclic: s.repeat === "loop",
          ...(s.depths && { depths: s.depths }),
        },
      );
    if (s.phrase) {
      // The phrase at its own seconds: repeating maps the timeline onto
      // them; each phase keeps its own pace.
      const progress = progressAt(time, s.repeat, "steady");
      const view = await s.phraseSample!(
        progress * s.phrase.duration,
        engine,
        playing && s.coarse && !(s.repeat === "once" && time === 1),
      );
      return {
        ...view,
        progress,
        time,
        complete: s.repeat === "once" && time === 1,
      };
    }
    const view = await frameAt(
      s,
      progressAt(time, s.repeat, s.pace),
      engine,
      playing && s.coarse && !(s.repeat === "once" && time === 1),
    );
    return {
      ...view,
      time,
      complete: s.repeat === "once" && time === 1,
    };
  }
  // The frame at a progress of the motion.
  async function frameAt(
    s: Session,
    p: number,
    engine = client.current!,
    coarse = false,
  ): Promise<AnimationView> {
    const values = applyTracks(s.original.config, s.tracks, p, s.length);
    if (s.holds) values.config.implicit.level = heldLevel(s.holds, p);
    if (coarse) values.config = playbackRefinement(values.config);
    let current: Frame;
    let held: ProbePlace | GridPlace | string | null | undefined;
    if (s.mode === "parameters" && s.between && isGridPoint(s.point)) {
      // Between a surface's samples, likewise, at its (u, v) or (t, v).
      const query = gridQuery(s, values.config, p);
      current = await refinedFrame(s, p, (view) =>
        engine.computeSpatial(values.config, {
          ...probeOptions(probeTarget(s.original.config, s.probe!)),
          ...(typeof query !== "string" && { surfaceProbe: query }),
          ...(view && { view }),
        }),
      );
      held =
        typeof query === "string"
          ? query
          : { grid: current.result.surfaceProbe! };
    } else if (s.mode === "parameters" && s.between) {
      // Between samples, each frame's probe is placed by Go with the frame
      // itself, the ends included.
      const query = heldQuery(s, values.config, p);
      current = await refinedFrame(s, p, (view) =>
        engine.computeSpatial(values.config, {
          diagnostics: true,
          ...(typeof query !== "string" && { probe: query }),
          ...(view && { view }),
        }),
      );
      held =
        typeof query === "string"
          ? query
          : "share" in query &&
              !(drawnLength(current.result.diagnostics!.length) > 0)
            ? noLength
            : current.result.probe!;
    } else if (s.mode === "reveal")
      current = {
        config: s.original.config,
        result: reveal((await fixedStudy(s, p, engine)).result, p, s.chains),
      };
    else if (
      s.mode === "orbit" ||
      s.mode === "probe" ||
      s.mode === "cut" ||
      s.mode === "path"
    )
      current = await fixedStudy(s, p, engine);
    else if (s.mode === "trace")
      current = {
        config: s.original.config,
        result: trace((await fixedStudy(s, p, engine)).result, s.timeline!, p),
      };
    else if (p === 0 && !coarse) current = s.first;
    else if (p === 1 && !coarse) current = s.final;
    else
      current = await refinedFrame(s, p, (view) => {
        const options = {
          ...(s.probe
            ? probeOptions(probeTarget(s.original.config, s.probe))
            : {}),
          ...(view && { view }),
        };
        const key = JSON.stringify([values.config, options]);
        if (s.last?.key === key) return s.last.frame;
        const frame = engine.computeSpatial(values.config, options);
        const last = (s.last = { key, frame });
        // A failed calculation is not kept, so the next frame asks again.
        frame.catch(() => {
          if (s.last === last) s.last = undefined;
        });
        return frame;
      });
    // The probe moves along the fixed study from the start of the curve
    // (or a surface's first row) to its end, exactly: one sample at a time,
    // or through every t between them. While parameters vary it stands on
    // each frame's own diagnostics, or is absent from it with a reason.
    // Animations that keep the study fixed hold it where the user put it,
    // once a reveal has drawn it.
    if (held === undefined)
      held =
        s.mode === "probe" && s.between && isGridPoint(s.point)
          ? {
              grid: await engine.spatialSurfaceProbe(
                s.original.config,
                probeOptions(probeTarget(s.original.config, s.probe!)),
                surfaceQuery(s.original.config, p, s.probe!.across),
              ),
            }
          : s.mode === "probe" && s.between
            ? await engine.spatialProbe(s.original.config, {
                t: parameterAt(
                  s.original.result.diagnostics!.min,
                  s.original.result.diagnostics!.max,
                  p,
                ),
              })
            : s.mode === "probe"
              ? probeIndex(
                  p,
                  probeSteps(
                    s.original.result,
                    probeTarget(s.original.config, s.probe!),
                  )!,
                )
              : s.mode === "parameters" && s.probe
                ? heldProbe(
                    s.original.result,
                    s.probe,
                    probeTarget(s.original.config, s.probe),
                    s.motion!,
                    current.result,
                    p,
                  )
                : s.probe
                  ? fixedProbe(s, p)
                  : null;
    // A grid probe held at its point stands in its own column, drawn and
    // read as the share across the frame's grid that picks it.
    let setup = s.probe;
    if (held !== null && typeof held === "object" && "row" in held) {
      setup = {
        ...s.probe!,
        across: columnShare(current.result.surfaceDiagnostics!, held.column),
      };
      held = held.row;
    }
    // A probe moved between grid samples stands at the motion's progress.
    if (s.mode === "probe" && typeof held !== "string" && isGridPoint(held))
      setup = { ...s.probe!, position: p };
    // The curve probe at a sample is described as between samples.
    if (
      typeof held === "number" &&
      probeTarget(s.original.config, s.probe!) === "curve"
    )
      held = sampleProbe(current.result, held);
    return {
      frame: current,
      final: s.final,
      camera: s.camera,
      heldView: s.heldView,
      length: s.mode === "parameters" ? values.length : s.length,
      progress: p,
      mode: s.mode,
      complete: p === 1,
      ...(s.path && {
        path: s.path,
        around: s.around,
        cyclic: s.repeat === "loop",
        ...(s.depths && { depths: s.depths }),
      }),
      ...(s.ride && { ride: s.ride }),
      ...(held !== null &&
        (typeof held === "string"
          ? { probeAway: held, probeSetup: setup }
          : { probe: held, probeSetup: setup })),
      // The farthest extent at the start and the nearest at the end, exactly.
      ...(s.mode === "cut" && {
        cut: movedCut(s.cut!, sweepOffset(p, s.extent!)),
      }),
    };
  }
  // The fixed study a frame at progress p draws: under a flight in a study
  // refined to its view, zoomed in, its piece's refinement, or else the
  // study refined to no view; otherwise the study as it stood.
  async function fixedStudy(s: Session, p: number, engine: EngineClient) {
    if (!s.pieces) return s.original;
    return flownView(s, p) !== undefined
      ? await piece(s, pieceAt(s.pieces, p), engine)
      : s.plain!;
  }
  // What a flown frame at progress p shows, as its study is refined to it,
  // while it is zoomed in past the fitted framing in a study refined to its
  // view; else undefined. A flight that fits each frame needs the frame's
  // own bounds.
  function flownView(
    s: Session,
    p: number,
    bounds?: Bounds3,
  ): RefinementView | undefined {
    if (!s.page || !s.path) return undefined;
    const flown = pathView(
      s.path,
      s.around!,
      p,
      s.repeat === "loop",
      s.depths,
      flightLens(s.heldView!),
    );
    const view = fitsFrames(s.path, s.mode)
      ? fitFrame(flown, s.around!, bounds!)
      : flown;
    return view.zoom > 1 ? refinementView(view, s.page) : undefined;
  }
  // A parameter frame at progress p, refined to the current view when it is
  // held, or to its own view under a flight in a study refined to its view.
  // A flight that fits each frame draws it about the frame's own bounds,
  // which refining to a view never moves: zoomed in, the frame is computed
  // once to find them, and again refined to the view they give.
  async function refinedFrame(
    s: Session,
    p: number,
    compute: (view?: RefinementView) => Promise<Frame>,
  ): Promise<Frame> {
    if (!s.page) return compute(s.focus);
    if (!fitsFrames(s.path!, s.mode)) return compute(flownView(s, p));
    // Fitting keeps the zoom, so only a zoomed-in frame needs its bounds.
    if (flownView(s, p, s.around) === undefined) return compute();
    const plain = await compute();
    return compute(flownView(s, p, plain.result.bounds));
  }
  // A flight's piece k, refined once to its views: started when first
  // needed, with the two pieces after it and the one before, so the next is
  // ready when the flight reaches it, whichever way it is going. While
  // playback has a helper engine, the pieces alternate between the two.
  function piece(s: Session, k: number, engine: EngineClient) {
    const engines = helper.current ? [engine, helper.current] : [engine];
    const start = (j: number) => {
      if (j < 0 || j >= s.pieces!.length || s.refined!.has(j)) return;
      const refined = engines[j % engines.length].computeSpatial(
        s.original.config,
        {
          ...(s.probe
            ? probeOptions(probeTarget(s.original.config, s.probe))
            : {}),
          views: s.pieces![j].views,
        },
      );
      s.refined!.set(j, refined);
      // A failed piece is tried again when a frame next needs it.
      refined.catch(() => s.refined!.delete(j));
    };
    start(k);
    const needed = s.refined!.get(k)!;
    start(k + 1);
    start(k + 2);
    start(k - 1);
    return needed;
  }
  // The probe in an animation that keeps the study fixed: where the user
  // put it, once a reveal has drawn the sample (or a surface's row) it
  // describes; between samples, once it has drawn the sample after it.
  function fixedProbe(s: Session, p: number): ProbePlace | string | null {
    if (s.between && isGridPoint(s.point)) {
      // A surface's point is reached once the row (a patch's) or base
      // sample (a surface built on a curve's) after it is revealed.
      const rows = s.original.result.surface
        ? s.original.result.surfaceDiagnostics!.u.length - 1
        : revealedThrough(s.original.result, 1);
      return s.mode === "reveal" &&
        Math.ceil(s.probe!.position * rows) >
          revealedThrough(s.original.result, p)
        ? unreached
        : s.point!;
    }
    if (s.between) {
      const at = s.point as CurveProbe | null;
      if (!at) return null;
      return s.mode === "reveal" &&
        Math.ceil(curveStep(s.original.result, at)) >
          revealedThrough(s.original.result, p)
        ? unreached
        : at;
    }
    const target = probeTarget(s.original.config, s.probe!),
      step = probeStep(s.original.result, target, s.probe!);
    return s.mode === "reveal"
      ? revealedProbe(
          step,
          probeSample(s.original.result, target, step),
          revealedThrough(s.original.result, p),
        )
      : step;
  }
  // Where Go is to place a probe between samples in a frame whose study is
  // config, at progress p: at its own t, the same share of the drawn
  // length, or along the domain; or why it has no place there.
  function heldQuery(
    s: Session,
    config: SpatialConfig,
    p: number,
  ): ProbeQuery | string {
    const [min, max] = curveDomain(config);
    if (s.motion === "along") return { t: parameterAt(min, max, p) };
    const at = s.point as CurveProbe | null;
    if (!at) return "This frame has no curve for the probe to describe.";
    if (s.motion === "stays")
      return at.t >= min && at.t <= max
        ? { t: at.t }
        : outsideFrame(at.t, min, max);
    const whole = drawnLength(s.original.result.diagnostics!.length);
    return at.length === null || !(whole > 0)
      ? noShare
      : { share: Math.min(1, at.length / whole) };
  }
  // Where Go is to place a surface's probe between samples in a frame whose
  // study is config, at progress p: at the same shares of its domain, at
  // its own (u, v), or through every u at its share of v; or why it has no
  // place there.
  function gridQuery(
    s: Session,
    config: SpatialConfig,
    p: number,
  ): SurfaceQuery | string {
    const probe = s.probe!;
    if (s.motion === "along") return surfaceQuery(config, p, probe.across);
    if (s.motion === "stays")
      return surfaceQuery(config, probe.position, probe.across);
    const { u, v } = (s.point as GridPoint).grid,
      {
        u: [uMin, uMax],
        v: [vMin, vMax],
      } = gridDomain(config),
      names = surfaceTerms(config, probeTarget(config, probe));
    return !(u[0] >= uMin && u[0] <= uMax)
      ? outsideFrame(u[0], uMin, uMax, names.along)
      : !(v[0] >= vMin && v[0] <= vMax)
        ? outsideFrame(v[0], vMin, vMax, names.around)
        : { u: u[0], v: v[0] };
  }
  function display(s: Session, view: AnimationView) {
    s.progress = view.time!;
    setProgress(view.time!);
    onView(view);
    const leg = s.path ? pathLeg(s.path, view.progress) : "";
    // A path flown while the geometry moves names its leg after the
    // geometry's readout, and a ride its ray and stage.
    const riding = s.ride
      ? rideReadout(
          s.ride.path,
          s.original.result,
          s.original.config,
          view.progress * s.ride.total,
        )
      : "";
    setLive(
      view.phrase?.members
        ? engravingReadout({ phase: view.phrase.phase, ...view.phrase.members })
        : view.phrase
          ? [
              view.phrase.phase,
              ...view.phrase.tracks.map(
                (t) => `${t.label} = ${liveReadout(t.value, t.range)}`,
              ),
            ].join(" · ")
          : s.mode === "path"
            ? leg
            : [animationReadout(s, view), leg, riding]
                .filter(Boolean)
                .join(" · "),
    );
  }
  function animationReadout(s: Session, view: AnimationView) {
    if (s.family)
      return `${view.frame.result.engraving!.visible.length} family slots shown`;
    if (s.mode === "reveal" && s.original.config.format === "implicit") {
      // A level surface reveals upward through its box.
      const { zMin, zMax } = s.original.config.implicit.box;
      return `z = ${liveReadout(zMin + (zMax - zMin) * view.progress, [zMin, zMax])}`;
    }
    if (
      s.mode === "reveal" &&
      (s.original.config.format === "surface" ||
        s.original.config.format === "rays")
    ) {
      // A surface or mirror reveals along u.
      const { uMin, uMax } = s.original.config.surface;
      return `u = ${liveReadout(uMin + (uMax - uMin) * view.progress, [uMin, uMax])}`;
    }
    if (s.mode === "reveal")
      return `t = ${liveReadout(s.original.config.curve.min + (s.original.config.curve.max - s.original.config.curve.min) * view.progress, [s.original.config.curve.min, s.original.config.curve.max])}`;
    if (s.mode === "trace")
      return `Optical path τ = ${liveReadout(view.progress * s.timeline!.total, [0, s.timeline!.total])} · ${formatCount(
        view.frame.result.rays!.caustics.reduce(
          (n, c) => n + c.points.flat().filter((q) => q).length,
          0,
        ),
      )} caustic points reached`;
    if (s.mode === "orbit")
      return `Camera rotation · ${formatCount(Math.round(view.progress * 360))}°`;
    if (s.mode === "cut")
      return `Cut at d = ${liveReadout(view.cut!.plane.offset, s.extent!)}`;
    if (s.mode === "probe")
      return `Probe at ${probeWhere(view.frame.result, view.frame.config, s.probe!, view.probe!)}`;
    // A probe that moves as the parameters vary says where it stands.
    const probed =
      s.probe &&
      s.motion !== "stays" &&
      s.motion !== "point" &&
      view.probe !== undefined
        ? [
            `Probe at ${probeWhere(view.frame.result, view.frame.config, s.probe, view.probe)}`,
          ]
        : [];
    return [
      ...s.tracks.map(
        (t) =>
          `${targetLabel(view.frame.config, t.target)} = ${integerTargets.includes(t.target) ? formatCount(targetValue(view.frame.config, t.target, view.length)) : liveReadout(targetValue(view.frame.config, t.target, view.length), [t.from, t.to])}`,
      ),
      ...probed,
    ].join(" · ");
  }
  function fail(reason: unknown, what = "Animation") {
    cancel();
    session.current = null;
    onView(null);
    changeStatus("idle");
    const message = reason instanceof Error ? reason.message : String(reason);
    // A phrase's refusal that names one of its fields is shown there.
    if (mode === "phrase" && spatialPhraseProblemField(message)) {
      setPhraseProblem(message);
      setError("");
    } else setError(`${what} stopped: ${message}`);
  }
  function schedule(s: Session, from: number) {
    cancel(true);
    const token = epoch.current;
    changeStatus("playing");
    // Parameter frames are calculated; while one engine calculates, a helper
    // can calculate the next. A flight's pieces are shared between the two
    // (see piece). Other modes draw from the prepared study.
    const calculates = s.mode === "parameters" || !redraws(s);
    if (
      (calculates || s.pieces) &&
      !helper.current &&
      playbackEngineCount() > 1
    )
      helper.current = new EngineClient();
    const engines =
      calculates && helper.current
        ? [client.current!, helper.current]
        : [client.current!];
    // Each engine holds at most one calculation. Slow devices skip
    // intermediate times instead of queuing work or lengthening a 30-second
    // animation.
    playing.current = play({
      from,
      duration: s.duration * 1000,
      repeat: cycles(s.repeat),
      redraw: redraws(s),
      lanes: engines.map((engine) => (p: number) => sample(s, p, engine, true)),
      show: (view) => {
        if (epoch.current === token) display(s, view);
      },
      end: () => {
        if (epoch.current !== token) return;
        playing.current = null;
        release();
        changeStatus("complete");
      },
      fail: (error) => {
        if (epoch.current === token) fail(error);
      },
    });
  }
  async function start(save = false) {
    if (!frame || !client.current) return;
    if (!save) onPlay();
    cancel();
    const token = epoch.current;
    setError("");
    setExportNotice("");
    changeStatus("preparing");
    const heldView = getCurrentView();
    // Frames held at the current view are refined to what it shows, as the
    // still is.
    const focus =
      (mode === "parameters" && camera === "current" && getFocus?.()) ||
      undefined;
    try {
      if (
        mode !== "phrase" &&
        (!Number.isFinite(duration) || duration < 0.1 || duration > 3600)
      )
        throw new Error("Duration must be between 0.1 and 3600 seconds.");
      if (!heldView) throw new Error("The current view is not ready yet.");
      if (save) exportTiming(total, fps);
      if (family && engraving) {
        if (engravingProblem) throw new Error(engravingProblem);
        const around = engravingBounds(family.members);
        if (!around) throw new Error("No family members are available.");
        // Keys are taken about the members' shared bounds; the phrase opens
        // at the manual view. Nothing here asks the engine.
        const compiled = compileSpatialEngraving(
          engraving,
          family.settings.count,
          layers,
          { around, entry: heldView },
        );
        const s: Session = {
          original: frame,
          first: frame,
          final: frame,
          tracks: [],
          mode: "reveal",
          cut,
          sight,
          camera: "hold",
          heldView,
          coarse: false,
          duration: compiled.duration,
          repeat,
          pace,
          length,
          progress: 0,
          // A phrase draws the family as its still does, whatever the
          // presentation.
          family: {
            settings: {
              ...structuredClone(family.settings),
              presentation: "family",
            },
            members: family.members,
          },
          engraving: compiled,
        };
        await launch(s, token, save);
        return;
      }
      if (mode === "phrase") {
        const s = await phraseSession(heldView, token);
        if (s) await launch(s, token, save);
        return;
      }
      let numeric: NumericTrack[] = [];
      if (mode === "parameters") {
        if (!tracks.length)
          throw new Error("Add at least one parameter track.");
        if (
          tracks.some((t) => !targets.includes(t.target)) ||
          new Set(tracks.map((t) => t.target)).size !== tracks.length
        )
          throw new Error(
            "Choose distinct parameters available in this study.",
          );
        const values = await client.current.scalars(
          tracks.flatMap((t) => [t.from, t.to]),
        );
        numeric = tracks.map((t, i) => ({
          target: t.target,
          from: values[2 * i],
          to: values[2 * i + 1],
        }));
        for (const t of numeric) {
          if (
            integerTargets.includes(t.target) &&
            (!Number.isInteger(t.from) || !Number.isInteger(t.to))
          )
            throw new Error(
              "Sample, line, and involute count endpoints must be whole numbers.",
            );
        }
      }
      if (flies) {
        const problem = pathError(
          path,
          refineView ? viewZoom : spatialPlainZoom,
          !!family,
        );
        if (problem) throw new Error(`${problem.field} ${problem.message}`);
      }
      const ray = rides ? snapRide(frame.result, ride) : null;
      if (ray) {
        const problem = rideError(frame.result, ray);
        if (problem) throw new Error(`${problem.field} ${problem.message}`);
      }
      if (epoch.current !== token) return;
      // The probe moves over the study's own diagnostics, fetched here only
      // if the study was drawn without them; while parameters vary, it
      // stays at what it describes there, and while the study is fixed, at
      // the user's point.
      const drawsProbe = probing;
      let original = withoutReceiverInset(frame);
      if (drawsProbe && probeSteps(frame.result, target) === null) {
        original = await client.current.computeSpatial(
          frame.config,
          probeOptions(target),
        );
        if (epoch.current !== token) return;
      }
      // A peel runs over what the cut reaches in the drawing as it stands.
      let extent: [number, number] | undefined;
      if (mode === "cut") {
        if (!cut) throw new Error("Turn the cut on to peel with it.");
        extent =
          sweepExtent(
            scenePasses(buildScene(frame.result), layers),
            cut.plane,
            cut.scope,
            cut.others,
            cut.beyond,
          ) ?? undefined;
        if (!extent)
          throw new Error(
            "The cut reaches nothing drawn. Show a sheet, or let the cut reach lines too.",
          );
      }
      // A probe between samples stands at its own t, which Go places on the
      // study as it begins.
      const between = drawsProbe && probePlaced(frame.config, probe!);
      const point = !drawsProbe
        ? undefined
        : between && target !== "curve"
          ? {
              grid: await client.current.spatialSurfaceProbe(
                original.config,
                probeOptions(target),
                surfaceQuery(original.config, probe!.position, probe!.across),
              ),
            }
          : between
            ? await client.current.spatialProbe(original.config, {
                t: parameterAt(
                  original.result.diagnostics!.min,
                  original.result.diagnostics!.max,
                  probe!.position,
                ),
              })
            : target === "curve"
              ? sampleProbe(
                  original.result,
                  probeIndex(probe!.position, original.result.base.length - 1),
                )
              : undefined;
      if (epoch.current !== token) return;
      // The geometry a path's views frame, as drawn now, through the held
      // view's projection, which the path flies in.
      const depths =
        flies && path.pivot === "geometry"
          ? framedDepths(
              path,
              scenePasses(buildScene(frame.result), layers),
              frame.result.bounds,
              {
                projection: heldView.projection,
                lensAngle: heldView.lensAngle,
              },
              cut,
            )
          : undefined;
      // A flight in a study refined to its view refines each frame to its
      // own view, at the page's size.
      const page = flies && refineView ? getPage?.() : undefined;
      if (flies && refineView && !page)
        throw new Error("The current view is not ready yet.");
      const flown: Pick<Session, "path" | "around" | "depths" | "page"> = {
        ...(flies && {
          path: structuredClone(path),
          around: frame.result.bounds,
          ...(depths && { depths }),
          ...(page && { page }),
        }),
      };
      // While the geometry moves, a flown end is refined to its own view.
      const end = (p: number, engine: EngineClient) =>
        refinedFrame(
          { ...flown, heldView, repeat, mode, focus } as Session,
          p,
          (view) =>
            engine.computeSpatial(
              applyTracks(frame.config, numeric, p, length).config,
              {
                ...(drawsProbe ? probeOptions(target) : {}),
                view,
              },
            ),
        );
      let first = original,
        final = original;
      if (mode === "parameters") {
        // Playback's helper engine prepares the end while the app's engine
        // prepares the start.
        if (!save && playbackEngineCount() > 1)
          helper.current = new EngineClient();
        const results = await Promise.all([
          end(0, client.current).catch((reason) => {
            throw new Error(`At animation start: ${reason.message}`);
          }),
          end(1, helper.current ?? client.current).catch((reason) => {
            throw new Error(`At animation end: ${reason.message}`);
          }),
        ]);
        [first, final] = results;
      }
      // Asked for once, so every frame, scrubbed or exported, draws from it.
      const chains =
        mode === "reveal" && frame.result.harmonic
          ? await client.current.harmonicChains(frame.config)
          : undefined;
      if (epoch.current !== token) return;
      // The story's level rests at its bracket's levels, when asked and
      // while the study is its story's.
      const level = numeric.find((t) => t.target === "level");
      const rests =
        mode === "parameters" && holds && event && level
          ? holdPlan(level, event)
          : null;
      // Light enters the sphere the animation camera frames.
      const timeline =
        mode === "trace"
          ? traceTimeline(
              frame.result,
              frame.config,
              camera === "current" && heldView
                ? { center: heldView.center, radius: heldView.radius }
                : frame.result.bounds,
            )
          : undefined;
      // The ride's lens is framed about the study's own bounds, which the
      // light enters.
      const rode =
        ray && timeline
          ? ridePath(frame.result, timeline, ray, frame.result.bounds)
          : null;
      if (ray && !rode) throw new Error("This ray cannot be ridden.");
      const s: Session = {
        original,
        ...(family && {
          family: {
            settings: structuredClone(family.settings),
            members: family.members,
          },
        }),
        ...(chains && { chains }),
        timeline,
        ...(rode && {
          ride: {
            path: rode,
            around: frame.result.bounds,
            total: timeline!.total,
          },
        }),
        first,
        final,
        tracks: numeric,
        mode,
        ...(rests && { holds: rests }),
        ...(drawsProbe && { probe: probe!, between, point }),
        ...(mode === "parameters" &&
          probing && { motion: motionOn(target, probeMotion) }),
        cut,
        extent,
        sight,
        ...flown,
        // Over a fixed study, the flight is refined in pieces; frames at
        // the fitted zoom or wider draw the study refined to no view.
        ...(mode !== "parameters" &&
          page && {
            pieces: flightPieces(
              path,
              frame.result.bounds,
              repeat === "loop",
              page,
              depths,
              flightLens(heldView),
            ),
            refined: new Map(),
            plain: getFocus?.()
              ? await client.current.computeSpatial(
                  original.config,
                  drawsProbe ? probeOptions(target) : {},
                )
              : original,
          }),
        camera,
        heldView,
        ...(focus && { focus }),
        coarse:
          mode === "parameters" &&
          !fullRefinement &&
          lowersRefinement(frame.config),
        duration,
        repeat,
        pace,
        length,
        progress: 0,
      };
      await launch(s, token, save);
    } catch (error) {
      if (epoch.current === token) fail(error, save ? "Export" : "Animation");
    }
  }
  // Plays or exports a prepared session: a loop first checks that its last
  // frame is its first.
  async function launch(s: Session, token: number, save: boolean) {
    // A loop plays only when its last frame is its first.
    if (s.repeat === "loop") {
      // A phrase and a family sample their own frames.
      const [a, b] = await Promise.all(
        s.phrase || s.family
          ? [sample(s, 0), sample(s, 1)]
          : [frameAt(s, 0), frameAt(s, 1)],
      );
      if (epoch.current !== token) return;
      const gap = loopGap(a, b, layers);
      if (gap) throw new Error(gap);
    }
    session.current = s;
    if (save) {
      const controller = new AbortController();
      exportAbort.current = controller;
      changeStatus("exporting");
      setProgress(0);
      onView(null);
      const { exportAnimation } = await import("./export");
      if (epoch.current !== token) return;
      // Spatial meshes are larger than planar paths. Keep one numerical
      // frame and one GPU upload in flight, including during export.
      const engine = client.current!;
      const blob = await exportAnimation({
        format: chosen,
        duration: s.duration,
        fps: fps,
        // A repeating animation loops forever.
        loop: chosen === "webp" && (loop || cycles(s.repeat)),
        cyclic: cycles(s.repeat),
        settings: { scale: exportScale, quality, layout, captions },
        grid: planeViews
          ? { views: planeViews, weight: sight.weight }
          : undefined,
        dark,
        scheme,
        layers: { ...layers },
        cut: s.cut,
        sight: s.sight,
        signal: controller.signal,
        sample: (p) => sample(s, p, engine),
        onProgress: (completed, total) => {
          if (epoch.current !== token) return;
          setProgress(completed / total);
          setLive(`Rendering frame ${completed} of ${total}`);
        },
      });
      if (epoch.current !== token) return;
      saveFile(blob, `tangent-garden-spatial-${s.mode}.${text.extension}`);
      exportAbort.current = null;
      session.current = null;
      changeStatus("idle");
      setExportNotice(`Saved ${text.name} · ${mebibytes(blob.size)}`);
      return;
    }
    const firstView = await sample(s, 0);
    if (epoch.current !== token) return;
    display(s, firstView);
    onReveal();
    schedule(s, 0);
  }
  // Prepares a phrase over the study as it stands: each key resolved by Go
  // on its own, so a refusal names its field; every phase end that moves a
  // parameter computed once, so a refusal stops Play under the end value
  // that caused it rather than mid-film; and the sampler every frame comes
  // from. Returns null once superseded.
  async function phraseSession(
    heldView: Viewport,
    token: number,
  ): Promise<Session | null> {
    const draft = phraseDraft;
    if (!frame || !client.current || !draft)
      throw new Error(
        "This study has no continuous parameter for a phrase to move.",
      );
    if (probing)
      throw new Error(
        "A phrase doesn't draw the probe. Turn the probe off to play it.",
      );
    const problem =
      spatialPhraseError(frame.config, draft) ??
      spatialPhraseViewError(draft, refineView ? viewZoom : spatialPlainZoom);
    if (problem) throw new Error(problem);
    const engine = client.current;
    const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));
    const keys = await Promise.all(
      spatialPhraseKeys(draft).map(async (key) => {
        try {
          return (await engine.scalars([key.text]))[0];
        } catch (e) {
          throw new Error(
            `${phraseKeyField(key.phase, key.track)}: ${reason(e)}`,
          );
        }
      }),
    );
    if (epoch.current !== token) return null;
    const compiled = compileSpatialPhrase(
      frame.config,
      layers,
      length,
      draft,
      keys,
      { around: frame.result.bounds, entry: heldView },
    );
    const at = (values: number[]) =>
      applyTracks(
        compiled.config,
        compiled.targets.map((target, k) => ({
          target,
          from: values[k],
          to: values[k],
        })),
        0,
        length,
      ).config;
    for (const [i, phase] of compiled.phases.entries()) {
      if (!phase.moves) continue;
      try {
        await engine.computeSpatial(at(phase.to.values));
      } catch (e) {
        if (epoch.current !== token) return null;
        // With several parameters moving, each but the last is tried alone.
        const moved = phase.to.values.flatMap((v, k) =>
          v !== phase.from.values[k] ? [k] : [],
        );
        let blamed = moved[moved.length - 1];
        for (const k of moved.slice(0, -1)) {
          const alone = phase.from.values.map((v, j) =>
            j === k ? phase.to.values[k] : v,
          );
          const refused = await engine.computeSpatial(at(alone)).then(
            () => false,
            () => true,
          );
          if (epoch.current !== token) return null;
          if (refused) {
            blamed = k;
            break;
          }
        }
        throw new Error(`${phraseKeyField(i, blamed)}: ${reason(e)}`);
      }
      if (epoch.current !== token) return null;
    }
    const original = withoutReceiverInset(frame);
    // In a study refined to its view, a flown phrase refines its zoomed
    // frames to their own views, at the page's size, and draws the others
    // from the study refined to no view; one that holds its view refines
    // every calculated frame to it, as the still is.
    const page = compiled.flies && refineView ? getPage?.() : undefined;
    if (compiled.flies && refineView && !page)
      throw new Error("The current view is not ready yet.");
    const focus = (!compiled.flies && getFocus?.()) || undefined;
    const plain =
      page && getFocus?.()
        ? await engine.computeSpatial(original.config)
        : undefined;
    // A harmonic chain follows the curve's head while it is drawn.
    const draws = compiled.phases.some(
      (p) => p.from.reveal < 1 || p.to.reveal < 1,
    );
    const chains =
      draws && frame.result.harmonic
        ? await engine.harmonicChains(frame.config)
        : undefined;
    if (epoch.current !== token) return null;
    const moves = compiled.phases.some((p) => p.moves);
    return {
      original,
      first: original,
      final: original,
      tracks: [],
      mode: "phrase",
      cut,
      sight,
      camera: "current",
      heldView,
      coarse: moves && !fullRefinement && lowersRefinement(frame.config),
      duration: compiled.duration,
      repeat,
      pace: "steady",
      length,
      progress: 0,
      phrase: compiled,
      phraseSample: createSpatialPhraseSampler({
        phrase: compiled,
        original,
        ...(plain && { plain }),
        ...(page && { page }),
        ...(focus && { focus }),
        ...(chains && { chains }),
        coarse: playbackRefinement,
      }),
    };
  }
  // A click can reach Pause after playback ended, before Replay is drawn
  // in its place; the animation stays complete.
  // A coarser frame is calculated again at the study's levels.
  function pause() {
    if (!playing.current) return;
    cancel();
    changeStatus("paused");
    if (session.current?.coarse) seek(session.current.progress);
  }
  // Scrubbing keeps the slider enabled and its thumb under the pointer; a
  // disabled or lagging range input would drop the drag. At most one frame is
  // calculated at a time, and only the latest requested position is kept.
  function seek(p: number) {
    if (!session.current) return;
    setProgress(p);
    seekTarget.current = p;
    if (scrubbing.current !== epoch.current) void scrub(session.current);
  }
  async function scrub(s: Session) {
    const token = epoch.current;
    scrubbing.current = token;
    try {
      while (seekTarget.current !== null) {
        const p = seekTarget.current;
        seekTarget.current = null;
        const view = await sample(s, p);
        if (token !== epoch.current) return;
        display(s, view);
        if (seekTarget.current !== null) setProgress(seekTarget.current);
        changeStatus(s.repeat === "once" && p === 1 ? "complete" : "paused");
      }
    } catch (error) {
      if (token === epoch.current) fail(error);
    } finally {
      if (scrubbing.current === token) scrubbing.current = -1;
    }
  }
  // The drawing's view as a key view about the study's bounds.
  const drawn = (): KeyView | null => {
    const view = getCurrentView();
    return frame && view
      ? keyFromView(
          view,
          frame.result.bounds,
          "",
          refineView ? viewZoom : spatialPlainZoom,
        )
      : null;
  };
  const degrees = (x: number) => {
    const d = Math.round((((x * 180) / Math.PI) % 360) + 360) % 360;
    return d > 180 ? d - 360 : d;
  };
  const describeView = (key: SpatialPhraseView) =>
    `yaw ${formatNumber(degrees(key.yaw))}°, pitch ${formatNumber(degrees(key.pitch))}°, zoom ${formatNumber(key.zoom)}×${key.panX !== 0 || key.panY !== 0 ? ", panned" : ""}`;
  const pathEditor = (
    <>
      <Field
        label="Path"
        help={
          path.ease && path.easingFactor !== 0
            ? easedPath(
                path.style === "smooth" ? pathHelp.smooth : pathHelp.steady,
                path.easingFactor,
              )
            : path.style === "smooth"
              ? repeat === "loop"
                ? withMore(pathHelp.smooth, smoothLoopHelp)
                : pathHelp.smooth
              : pathHelp.steady
        }
      >
        <select
          value={path.style}
          onChange={(e) => {
            const style = e.target.value as PathStyle;
            setPath((p) => ({ ...p, style }));
          }}
        >
          {pathStyles.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
      </Field>
      <KeyViewEasing
        checked={path.ease ?? false}
        onChange={(ease) => setPath((p) => withEase(p, ease))}
        factor={path.easingFactor}
        onFactorChange={(easingFactor) =>
          setPath((p) => ({ ...p, easingFactor }))
        }
      />
      {mode === "parameters" && (
        <KeyViewSwitch
          checked={path.fit ?? false}
          // Off is the default, which links leave out.
          onChange={(fit) =>
            setPath(({ fit: _, ...p }) => (fit ? { ...p, fit } : p))
          }
          label="Fit each frame to the views"
          topic="fitting each frame to the views"
          help={pathHelp.fit}
        />
      )}
      <Field
        label="Turn about"
        help={path.pivot === "geometry" ? pathHelp.geometry : pathHelp.plane}
      >
        <select
          value={path.pivot ?? "plane"}
          onChange={(e) => {
            const pivot = e.target.value as PathPivot;
            // The plane is the default, which links leave out.
            setPath(({ pivot: _, ...p }) =>
              pivot === "geometry" ? { ...p, pivot } : p,
            );
          }}
        >
          {pathPivots.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
      </Field>
      <KeyViews
        keys={path.keys}
        onChange={(change) => setPath((p) => ({ ...p, keys: change(p.keys) }))}
        asFirst={asFirst}
        describe={describeView}
        fields={(key, k, change) => (
          <Field
            label="Turns"
            help={k === 1 ? pathHelp.turns : undefined}
            topic={`view ${k + 1} turns`}
          >
            <input
              aria-label={`View ${k + 1} turns`}
              type="number"
              min={-maxTurns}
              max={maxTurns}
              step="1"
              value={Number.isNaN(key.turns) ? "" : key.turns}
              onChange={(e) => {
                const turns = e.target.valueAsNumber;
                change((old) => ({ ...old, turns }));
              }}
            />
          </Field>
        )}
        drawn={drawn}
        keep={(old, view) => ({ ...view, turns: old.turns })}
        onShow={(key) => {
          if (status === "complete") stop();
          onShowView({
            yaw: key.yaw,
            pitch: key.pitch,
            zoom: key.zoom,
            panX: key.panX,
            panY: key.panY,
          });
        }}
        help={family ? pathHelp.familyKeys : pathHelp.keys}
        loop={repeat === "loop"}
      />
    </>
  );
  // The ride's crossing as drawn: the nearest to the one chosen.
  const choices = frame ? rideChoices(frame.result, frame.config) : null;
  const snapped = frame ? snapRide(frame.result, ride) : ride;
  const rideEditor = choices && (
    <>
      <div className="pair">
        {(["u", "v"] as const).map((axis) => (
          <Field
            key={axis}
            label={rideFields[axis]}
            help={axis === "u" ? rideHelp.ray : undefined}
            topic={`ray at ${axis}`}
          >
            <select
              value={axis === "u" ? snapped.i : snapped.j}
              onChange={(e) => {
                const k = +e.target.value;
                setRide((r) =>
                  axis === "u" ? { ...r, i: k } : { ...r, j: k },
                );
              }}
            >
              {choices[axis].map((c) => (
                <option key={c.index} value={c.index}>
                  {axis} = {formatNumber(c.value)}
                </option>
              ))}
            </select>
          </Field>
        ))}
      </div>
      <div className="pair">
        {(["follow", "turn"] as const).map((key) => (
          <Field
            key={key}
            label={`${rideFields[key]} (radii)`}
            help={rideHelp[key]}
            topic={rideFields[key].toLowerCase()}
          >
            <input
              aria-label={rideFields[key]}
              type="number"
              min={rideRange[0]}
              max={rideRange[1]}
              step="any"
              value={Number.isNaN(ride[key]) ? "" : ride[key]}
              onChange={(e) => {
                const value = e.target.valueAsNumber;
                setRide((r) => ({ ...r, [key]: value }));
              }}
            />
          </Field>
        ))}
      </div>
    </>
  );
  return (
    <section className="animation-section">
      <details
        id={preview ? undefined : "spatial-animation-section"}
        {...(preview ? { open: true } : section)}
      >
        <summary
          hidden={preview}
          className="section-label"
          onClick={(e) => {
            // Keep playback controls reachable until the animation is stopped.
            if (active) e.preventDefault();
          }}
        >
          ANIMATION
        </summary>
        {preview &&
          flightSettings &&
          createPortal(
            // A preview (the spatial fit, a journey step, an atlas
            // inspection) offers its study's own motion and the key-view
            // flight, with the camera beside the motion where the notebook
            // offers one, and nothing else of the notebook's setup.
            <fieldset
              disabled={
                running || status === "paused" || (disabled && !flightOnly)
              }
              onChangeCapture={() => {
                if (status === "complete") stop();
              }}
            >
              {own.mode !== "path" && (
                <Field
                  label="Animate"
                  help={
                    mode === "path"
                      ? pathHelp.mode
                      : flightOnly
                        ? "Plays once the variant is adopted."
                        : undefined
                  }
                >
                  <select
                    value={mode === "path" ? "path" : own.mode}
                    onChange={(e) =>
                      parameterMode(e.target.value as typeof mode)
                    }
                  >
                    <option value={own.mode}>
                      {spatialModeLabel(own.mode, frame?.config.format)}
                    </option>
                    <option value="path">Fly through key views</option>
                  </select>
                </Field>
              )}
              {mode !== "path" &&
                mode !== "orbit" &&
                mode !== "phrase" &&
                own.camera !== "path" && (
                  <Field
                    label="Animation camera"
                    help={camera === "path" ? pathHelp.camera : undefined}
                  >
                    <select
                      value={camera === "path" ? "path" : own.camera}
                      onChange={(e) =>
                        chooseCamera(e.target.value as CameraMode)
                      }
                    >
                      <option value={own.camera}>
                        {cameraLabels[own.camera]}
                      </option>
                      <option value="path">Fly through key views</option>
                    </select>
                  </Field>
                )}
              {flies && pathEditor}
            </fieldset>,
            flightSettings,
          )}
        {!preview && (
          <fieldset
            disabled={
              phrasing ? disabled : running || status === "paused" || disabled
            }
            onChangeCapture={() => {
              // A phrase stays editable while it plays; an edit returns to
              // the study.
              if (status === "complete" || (phrasing && active)) stop();
            }}
          >
            {family && (
              <>
                <Field
                  label="Family motion"
                  help={
                    family.settings.motion === "path"
                      ? familyFlightHelp(spatialPlainZoom)
                      : familyMotionHelp[family.settings.motion]
                  }
                >
                  <select
                    value={family.settings.motion}
                    onChange={(e) => {
                      const motion = e.target
                        .value as SpatialFamilySettings["motion"];
                      family.onChange((previous) => {
                        const { camera, ...settings } =
                          previous ?? family.settings;
                        // A phrase starts from the current family and
                        // selection. Its views are its camera: it lets the
                        // path camera go.
                        return {
                          ...settings,
                          ...(motion !== "phrase" && camera && { camera }),
                          motion,
                          ...(motion === "phrase" &&
                            !settings.phrase &&
                            frame && {
                              phrase: defaultSpatialEngraving(
                                frame.config,
                                settings,
                                layers,
                                layerOptions.map(([key]) => key),
                              ),
                            }),
                        };
                      });
                      if (motion === "phrase") setPace("ease");
                    }}
                  >
                    <option value="reveal">Reveal members</option>
                    <option value="window">Moving band</option>
                    <option value="phrase">Play a phrase</option>
                    <option value="path">Fly through key views</option>
                  </select>
                </Field>
                {family.settings.motion === "path" && pathEditor}
                {engraving && (
                  <EngravingPhraseEditor
                    phrase={engraving}
                    count={family.settings.count}
                    problem={engravingProblem}
                    layers={layerOptions}
                    layersHelp={spatialEngravingLayersHelp}
                    onChange={(change) => {
                      // Arranging and Set to drawing edit outside a change
                      // event; any edit returns to the study.
                      if (active) stop();
                      family.onChange((previous) => {
                        const settings = previous ?? family.settings;
                        return settings.phrase
                          ? { ...settings, phrase: change(settings.phrase) }
                          : settings;
                      });
                    }}
                    camera={{
                      drawn: () => {
                        const view = getCurrentView();
                        const around = engravingBounds(family.members);
                        if (!view || !around) return null;
                        const {
                          name: _,
                          leg: __,
                          ...key
                        } = keyFromView(view, around, "", spatialPlainZoom);
                        return key;
                      },
                      keep: (old, view) => ({ ...view, turns: old.turns }),
                      onShow: (view) => {
                        if (active) stop();
                        onShowView({
                          yaw: view.yaw,
                          pitch: view.pitch,
                          zoom: view.zoom,
                          panX: view.panX,
                          panY: view.panY,
                        });
                      },
                      describe: describeView,
                      help: spatialEngravingCameraHelp,
                    }}
                    extra={(phase, i, patch) => (
                      <PhaseTurns
                        phase={phase}
                        index={i}
                        onChange={(turns) =>
                          patch((p) =>
                            typeof p.view === "object"
                              ? { ...p, view: { ...p.view, turns } }
                              : p,
                          )
                        }
                      />
                    )}
                  />
                )}
                {family.settings.motion === "window" && (
                  <FieldErrorContext.Provider
                    value={{
                      label: "Band width",
                      message: family.error ?? "",
                      claim: () => {},
                      touch: () => {},
                    }}
                  >
                    <Field
                      label="Band width"
                      help="Show consecutive slots, from one up to the family size."
                    >
                      <input
                        type="number"
                        min="1"
                        max={family.settings.count}
                        step="1"
                        value={
                          Number.isNaN(family.settings.width)
                            ? ""
                            : family.settings.width
                        }
                        onChange={(e) => {
                          const width = e.target.valueAsNumber;
                          family.onChange((previous) => ({
                            ...(previous ?? family.settings),
                            width,
                          }));
                        }}
                      />
                    </Field>
                  </FieldErrorContext.Provider>
                )}
              </>
            )}
            <div hidden={!!family}>
              <Field
                label="Animate"
                topic="animation modes"
                help={
                  mode === "phrase"
                    ? spatialPhraseHelp
                    : mode === "path"
                      ? pathHelp.mode
                      : mode === "cut"
                        ? tiered(
                            "Sweep the cut plane along its normal, peeling the drawing away until all it cuts is hidden. Geometry stays fixed.",
                            "The plane moves from the farthest point it reaches to the nearest, peeling from the side the normal points to; flip the normal to peel from the other side. Other planes move with the first, by as much, so a notch or a box keeps its shape while it grows or shrinks.",
                          )
                        : mode === "probe"
                          ? gridded(target) &&
                            frame &&
                            probe &&
                            probeBetweenGrid(frame.config, probe)
                            ? tiered(
                                `Move the probe through every ${surfaceTerms(frame.config, target).along} of the ${surfaceTerms(frame.config, target).surface}. Geometry stays fixed.`,
                                `It runs from its first ${surfaceTerms(frame.config, target).along} to its last at its ${surfaceTerms(frame.config, target).around}, between the grid's rows, with its principal directions and circles.`,
                              )
                            : gridded(target) && frame
                              ? tiered(
                                  `Move the probe along the ${surfaceTerms(frame.config, target).surface}. Geometry stays fixed.`,
                                  `It runs from its first ${surfaceTerms(frame.config, target).along} to its last, row by row at its ${surfaceTerms(frame.config, target).around}, with its principal directions and circles.`,
                                )
                              : probe &&
                                  frame &&
                                  probeBetween(frame.config, probe)
                                ? tiered(
                                    "Move the probe through every t of the curve. Geometry stays fixed.",
                                    "It carries its frame, osculating circle and readout from the start of the curve to its end.",
                                  )
                                : tiered(
                                    "Move the probe along the curve, sample by sample. Geometry stays fixed.",
                                    "It carries its frame, osculating circle and readout from the start of the curve to its end.",
                                  )
                          : mode === "trace"
                            ? tiered(
                                "Send light from the source to the surface and on; each caustic point appears as its ray reaches it.",
                                "Parallel light comes in from past the edge of the view. Light slows to c/n in each medium, so wavefronts stay together.",
                              )
                            : mode === "orbit"
                              ? "Turn the camera once around the study, from your current orientation. Geometry stays fixed."
                              : mode === "reveal"
                                ? frame?.config.format === "implicit"
                                  ? "Reveal the level surface upward through its box, with the parts of its sections below, preserving the final mesh."
                                  : "Reveal the sampled space curve and its tangent ribbon, preserving the final sample grid and every gap."
                                : tiered<ReactNode>(
                                    "Tracks vary together, linearly. Endpoints accept constants.",
                                    <>
                                      Use <var>a</var> in a curve expression to
                                      animate any coefficient, for example{" "}
                                      <code>
                                        <var>a</var>*cos(t)
                                      </code>
                                      . Integer counts change in whole steps.
                                    </>,
                                  )
                }
              >
                <select
                  value={mode}
                  onChange={(e) => parameterMode(e.target.value as typeof mode)}
                >
                  <option value="reveal">
                    {frame?.config.format === "implicit"
                      ? "Rise through the box"
                      : "Draw along the curve"}
                  </option>
                  <option value="parameters">Vary parameters</option>
                  <option value="orbit">Orbit the study</option>
                  {traceable && <option value="trace">Trace rays</option>}
                  {probing && (
                    <option value="probe">
                      {gridded(target) && frame
                        ? `Move the probe along the ${surfaceTerms(frame.config, target).surface}`
                        : "Move the probe along the curve"}
                    </option>
                  )}
                  {cutting && (
                    <option value="cut">Peel away with the cut</option>
                  )}
                  <option value="path">Fly through key views</option>
                  {phrasable && <option value="phrase">Play a phrase</option>}
                </select>
              </Field>
            </div>
            {mode === "parameters" && (
              <>
                {tracks.map((track, i) => (
                  <div className="animation-track" key={i}>
                    <Field label={`Parameter ${i + 1}`}>
                      <select
                        value={track.target}
                        onChange={(e) =>
                          setTracks(
                            tracks.map((t, j) =>
                              j === i
                                ? defaultTrack(e.target.value as Target)
                                : t,
                            ),
                          )
                        }
                      >
                        {targets
                          .filter(
                            (target) =>
                              target === track.target ||
                              !tracks.some((t) => t.target === target),
                          )
                          .map((target) => (
                            <option key={target} value={target}>
                              {frame
                                ? targetLabel(frame.config, target)
                                : target}
                            </option>
                          ))}
                      </select>
                    </Field>
                    <div className="pair">
                      {(["from", "to"] as const).map((endpoint) => (
                        <Field
                          label={endpoint === "from" ? "From" : "To"}
                          key={endpoint}
                        >
                          <input
                            aria-label={`Track ${i + 1} ${endpoint}`}
                            value={track[endpoint]}
                            onChange={(e) =>
                              setTracks(
                                tracks.map((t, j) =>
                                  j === i
                                    ? { ...t, [endpoint]: e.target.value }
                                    : t,
                                ),
                              )
                            }
                            spellCheck={false}
                          />
                        </Field>
                      ))}
                    </div>
                    <button
                      className="text-button"
                      onClick={() =>
                        setTracks(tracks.filter((_, j) => j !== i))
                      }
                      aria-label={`Remove parameter ${i + 1}`}
                    >
                      Remove track
                    </button>
                  </div>
                ))}
                <button
                  disabled={tracks.length >= targets.length}
                  onClick={() => {
                    const next = targets.find(
                      (t) => !tracks.some((track) => track.target === t),
                    );
                    if (next) setTracks([...tracks, defaultTrack(next)]);
                  }}
                >
                  + Add parameter
                </button>
                {event && tracks.some((t) => t.target === "level") && (
                  <div className="full-refinement">
                    <KeyViewSwitch
                      checked={holds}
                      onChange={setHolds}
                      label="Rest beside the event"
                      topic="resting beside the event"
                      help={holdsHelp(event)}
                    />
                  </div>
                )}
                {frame && lowersRefinement(frame.config) && (
                  <div className="full-refinement">
                    <KeyViewSwitch
                      checked={fullRefinement}
                      onChange={setFullRefinement}
                      label="Play the receiver at full refinement"
                      topic="playing the receiver at full refinement"
                      help={fullRefinementHelp}
                    />
                  </div>
                )}
                {motions.length > 0 && frame && (
                  <Field
                    label="Probe"
                    help={probeMotionHelp(
                      frame.config,
                      target,
                      !!probe && probePlaced(frame.config, probe),
                    )}
                  >
                    <select
                      value={probeMotion}
                      onChange={(e) =>
                        setProbeMotion(e.target.value as ProbeMotion)
                      }
                    >
                      {motions.map((m) => (
                        <option key={m.value} value={m.value}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
              </>
            )}
            {mode === "path" && pathEditor}
            {mode === "phrase" && phraseDraft && frame && (
              <PhraseTimelineEditor
                phrase={phraseDraft}
                targets={spatialPhraseTargets(frame.config)}
                label={(t) => targetLabel(frame.config, t)}
                current={(t) => String(targetValue(frame.config, t, length))}
                onChange={(change) => {
                  // Arranging and Set to drawing edit outside a change event;
                  // any edit returns to the study.
                  if (active) stop();
                  setPhraseProblem(undefined);
                  setPhrase((previous) => change(previous ?? phraseDraft));
                }}
                problem={phraseProblem}
                problemField={spatialPhraseProblemField}
                parameterHelp={(_, track) =>
                  track === 0 ? phraseParameterHelp : undefined
                }
                reveal={spatialReveal}
                camera={{
                  drawn: () => {
                    const key = drawn();
                    if (!key) return null;
                    const { name: _, leg: __, ...view } = key;
                    return view;
                  },
                  keep: (old, view) => ({ ...view, turns: old.turns }),
                  onShow: (view) => {
                    if (active) stop();
                    onShowView({
                      yaw: view.yaw,
                      pitch: view.pitch,
                      zoom: view.zoom,
                      panX: view.panX,
                      panY: view.panY,
                    });
                  },
                  describe: describeView,
                  help: spatialPhraseCameraHelp,
                }}
                extra={(phase, i, patch) => (
                  <>
                    <PhaseTurns
                      phase={phase}
                      index={i}
                      onChange={(turns) =>
                        patch((p) =>
                          typeof p.view === "object"
                            ? { ...p, view: { ...p.view, turns } }
                            : p,
                        )
                      }
                    />
                    <PhaseLayers
                      phase={phase}
                      index={i}
                      offered={layerOptions}
                      onChange={(events) =>
                        patch(({ layers: _, ...p }) =>
                          events ? { ...p, layers: events } : p,
                        )
                      }
                    />
                  </>
                )}
              />
            )}
            {!phrasing && (
              <Field label="Duration (seconds)">
                <input
                  type="number"
                  min="0.1"
                  max="3600"
                  step="any"
                  value={Number.isNaN(duration) ? "" : duration}
                  onChange={(e) => setDuration(e.target.valueAsNumber)}
                />
              </Field>
            )}
            <div className="pair">
              <Field label="Repeat" help={repeatHelp[repeat]}>
                <select
                  value={repeat}
                  onChange={(e) => setRepeat(e.target.value as Repeat)}
                >
                  {repeatChoices
                    .filter(
                      (c) =>
                        c.value !== "loop" ||
                        (family
                          ? flightLoops(family.settings.motion)
                          : loops(mode)),
                    )
                    .map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                </select>
              </Field>
              <Field
                label="Pace"
                help={phrasing ? phrasePaceHelp : paceHelp[pace]}
              >
                <select
                  value={
                    engraving
                      ? sharedPace(engraving, pace)
                      : mode === "phrase" && phraseDraft
                        ? sharedPace(phraseDraft, pace)
                        : pace
                  }
                  onChange={(e) => {
                    const next = e.target.value as Pace;
                    setPace(next);
                    if (family && engraving) {
                      family.onChange((previous) => {
                        const settings = previous ?? family.settings;
                        return settings.phrase
                          ? {
                              ...settings,
                              phrase: {
                                ...settings.phrase,
                                phases: settings.phrase.phases.map((p) => ({
                                  ...p,
                                  pace: next,
                                })),
                              },
                            }
                          : settings;
                      });
                      return;
                    }
                    // A phrase's pace applies to every phase.
                    if (mode === "phrase" && phraseDraft)
                      setPhrase({
                        ...phraseDraft,
                        phases: phraseDraft.phases.map((p) => ({
                          ...p,
                          pace: next,
                        })),
                      });
                  }}
                >
                  {paceChoices.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            {mode !== "path" &&
              !phrasing &&
              family?.settings.motion !== "path" && (
                <Field
                  label="Animation camera"
                  help={
                    camera === "path"
                      ? family
                        ? familyCameraHelp(spatialPlainZoom)
                        : pathHelp.camera
                      : camera === "ride"
                        ? rideHelp.camera
                        : camera === "current"
                          ? "Keeps your current orbit, pan, and zoom throughout, including export."
                          : camera === "hold"
                            ? family
                              ? "Frames the complete family once and holds that view."
                              : "Frames the final result once and holds that view."
                            : tiered(
                                camera === "follow"
                                  ? "Keeps the final zoom and recenters on the evolving geometry; growing shapes may leave the frame."
                                  : "Recenters and zooms to fit the evolving geometry.",
                                asymptoteHelp,
                              )
                  }
                >
                  <select
                    value={camera}
                    onChange={(e) => chooseCamera(e.target.value as CameraMode)}
                  >
                    <option value="hold">Hold final view</option>
                    <option value="current">Hold current view</option>
                    {!family && mode !== "trace" && (
                      <>
                        <option value="follow">
                          Follow center, fixed zoom
                        </option>
                        <option value="fit">Fit each frame</option>
                      </>
                    )}
                    {mode !== "orbit" && (
                      <option value="path">Fly through key views</option>
                    )}
                    {mode === "trace" && (
                      <option value="ride">Ride a ray · perspective</option>
                    )}
                  </select>
                </Field>
              )}
            {mode !== "path" &&
              flies &&
              family?.settings.motion !== "path" &&
              pathEditor}
            {rides && rideEditor}
            <details
              id={preview ? undefined : "spatial-export-settings"}
              className="subsection"
              {...exportSection}
            >
              <summary>
                Export settings
                <span className="summary-detail">
                  {text.short} · {fps} fps · {exportSize.width} ×{" "}
                  {exportSize.height} · quality {quality}
                </span>
              </summary>
              {offered.length > 1 && (
                <Field label="Export format">
                  <select
                    value={chosen}
                    onChange={(e) => setFormat(e.target.value as ExportFormat)}
                  >
                    {offered.map((f) => (
                      <option key={f} value={f}>
                        {formatText[f].option}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              <FrameRateField format={chosen} fps={fps} onChange={setFPS} />
              <Field
                label="Export resolution"
                value={`${exportSize.width} × ${exportSize.height}`}
                help={resolutionHelp(topScale, layout, captions)}
              >
                <input
                  aria-label="Export resolution"
                  aria-valuetext={`${exportSize.width} by ${exportSize.height} pixels`}
                  type="range"
                  min="0.5"
                  max={topScale}
                  step="0.25"
                  value={exportScale}
                  onChange={(e) => setExportScale(+e.target.value)}
                />
              </Field>
              <Field
                label="Export quality"
                value={`${quality} / 100`}
                help={`${text.short} starts at ${defaultQuality[chosen]}. Lower values make smaller files; near 100, files can grow much larger.`}
              >
                <input
                  aria-label="Export quality"
                  aria-valuetext={`${quality} out of 100`}
                  type="range"
                  min="1"
                  max="100"
                  step="1"
                  value={quality}
                  onChange={(e) => setQuality(+e.target.value)}
                />
              </Field>
              {planeViews && (
                <label className="check">
                  <input
                    type="checkbox"
                    checked={captionChoice}
                    onChange={(e) => setCaptions(e.target.checked)}
                  />
                  Include view captions
                </label>
              )}
              {chosen === "webp" && cycles(repeat) ? (
                <p className="hint">
                  This animation repeats, so the file loops forever.
                </p>
              ) : chosen === "webp" ? (
                <label className="check">
                  <input
                    type="checkbox"
                    checked={loop}
                    onChange={(e) => setLoop(e.target.checked)}
                  />
                  Loop exported animation
                </label>
              ) : (
                <p className="hint">
                  MP4 files have no loop setting; video players decide whether
                  to loop.
                </p>
              )}
              <button
                className="text-button export-reset"
                disabled={
                  exportScale === resetScale &&
                  quality === defaultQuality[chosen]
                }
                onClick={() => {
                  if (status === "complete") stop();
                  setExportScale(defaultScale);
                  setQuality(defaultQuality[chosen]);
                }}
              >
                Reset export settings to {defaultSize.width} ×{" "}
                {defaultSize.height} · quality {defaultQuality[chosen]}
              </button>
              <p className="hint">
                Export renders every frame in your browser with the current
                theme, layers, probe and camera, and can take longer than
                playback. Up to 7,200 frames or 256 MiB.
              </p>
            </details>
          </fieldset>
        )}
        {/* On narrow screens this docks below the drawing while active. */}
        <div
          id={preview ? undefined : "spatial-playback"}
          className={active ? "playback active" : "playback"}
          role="group"
          aria-label="Playback"
        >
          <div className="animation-buttons">
            {status === "playing" ? (
              <button data-reserve={playReserve} onClick={pause}>
                Pause
              </button>
            ) : status === "paused" ? (
              <button
                data-reserve={playReserve}
                onClick={() => {
                  if (!session.current) return;
                  onPlay();
                  onReveal();
                  schedule(session.current, progress);
                }}
              >
                Resume
              </button>
            ) : (
              <button
                className="export"
                data-reserve={playReserve}
                disabled={actionDisabled || running || !frame || waiting}
                onClick={() => void start()}
              >
                {status === "complete"
                  ? "Replay"
                  : status === "preparing"
                    ? "Preparing…"
                    : "Play animation"}
              </button>
            )}
            <button
              data-reserve={"Stop\nBack to study\nCancel export"}
              disabled={!active}
              onClick={stop}
            >
              {status === "exporting"
                ? "Cancel export"
                : status === "complete"
                  ? "Back to study"
                  : "Stop"}
            </button>
          </div>
          {(active || preview) && (
            <div className="timeline">
              <Field
                label="Animation progress"
                value={progressPercent(progress)}
              >
                <ProgressSlider
                  progress={progress}
                  disabled={running || !active || (preview && disabled)}
                  onSeek={(p) => void seek(p)}
                />
              </Field>
              <div className="note" role="status" aria-live="off">
                {preview && status === "idle"
                  ? waiting
                    ? "Plays once adopted"
                    : disabled || !frame
                      ? (unavailable ?? "Not ready to play")
                      : "Ready to play"
                  : status === "exporting"
                    ? `Exporting ${text.short}…`
                    : status === "complete"
                      ? "Complete"
                      : status === "paused"
                        ? "Paused"
                        : status === "preparing"
                          ? "Preparing"
                          : elapsed(progress * total, total)}
              </div>
              {!preview && <AnimationValues text={live} />}
              <p className="note playback-tip" hidden={preview}>
                {status === "exporting"
                  ? "Cancel export discards the file; your study stays as it was."
                  : status === "complete"
                    ? "Orbit the finished drawing, scrub the timeline, or save this frame as an image. Back to study restores your study and manual view."
                    : status === "playing" && session.current?.coarse
                      ? "Playing the receiver one refinement level coarser; pausing restores every level. Stop restores your study and manual view."
                      : "Pause to scrub or save this frame as an image. Stop restores your study and manual view."}
              </p>
            </div>
          )}
        </div>
        <button
          hidden={preview}
          className="animation-export"
          disabled={actionDisabled || running || !frame || !exportReady}
          onClick={() => void start(true)}
        >
          Export {text.name} ↗
        </button>
        {!preview && exportHint && <p className="hint">{exportHint}</p>}
        {!preview && exportNotice && (
          <p className="note" role="status">
            {exportNotice}
          </p>
        )}
        {(error ||
          (engravingProblem && !engravingProblemField(engravingProblem))) && (
          <StudyError
            className="animation-error"
            message={error || engravingProblem!}
          />
        )}
      </details>
    </section>
  );
}
