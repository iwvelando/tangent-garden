import {
  distinctReadouts,
  count as formatCount,
  readout as formatNumber,
} from "../number-format";
import { focusPlayWhenReady } from "../atlas-dialog";
import { Icon } from "../icons";
import { AtlasContext } from "../AtlasContext";
import { FourierFitContext } from "../FourierFitContext";
import { fittedStudy } from "../fourier-fit";
import type { JourneyVia } from "../JourneyContext";
import { useQuietFocus } from "../quiet-focus";
import { tesseractAtlasBudget, tesseractAtlasEntryHelp } from "./atlas";
import {
  cloneElement,
  Fragment,
  useContext,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppHeader } from "../AppHeader";
import { AboutSite } from "../AboutSite";
import { NotebookMain } from "../MobileNotebookNav";
import { Orientation } from "../Orientation";
import { turnTo, turntableBasis } from "../named-views";
import { AnimationButton } from "../AnimationButton";
import { useJourneyEntry } from "../JourneyContext";
import type { AdoptedJourney } from "../journeys";
import { NotebookMode } from "../NotebookMode";
import { useTheme } from "../useTheme";
import { useMediaQuery } from "../useMediaQuery";
import {
  CheckSetting,
  Field,
  HelpText,
  HelpToggle,
  useHelp,
  FieldErrorContext,
  StudyError,
  type FieldErrorTarget,
} from "../Field";
import { tiered, type Help } from "../help";
import { ScalarInput, ScalarStatus, type ScalarState } from "../ScalarInput";
import {
  EngineClient,
  EngineError,
  playbackEngineCount,
  poolEngineCount,
} from "../engine-client";
import { play as playFrames } from "../playback";
import { LineWeightField } from "../LineWeightField";
import { ExampleGallery } from "../ExampleGallery";
import { tesseractExamples, tesseractThumbnail } from "../examples";
import { ExportImageMenu } from "../ExportImageMenu";
import {
  saveFile,
  pngFile,
  stillRecord,
  stillSize,
  svgFile,
  type Still,
} from "../export-image";
import { AnimationPanel, type MotionExport } from "./AnimationPanel";
import { StudyPlot } from "./Plot";
import { ChoiceField, SelectionField } from "./DescriptorControls";
import { PolygonVertexFields } from "../PolygonVertexFields";
import type { PolygonVertex } from "../sphere-polygon";
import { exportBaseSize, type ExportLayout } from "../export-quality";
import { drawnInks, inks, movingInk, sectionInk } from "./Drawing";
import { paneCaptions } from "./Composition";
import { LegendEntries } from "../Legend";
import { Sampler } from "./sampler";
import { meshPainter } from "./mesh-export";
import { spatialFits } from "../spatial/limits";
import { tesseractPresets } from "./presets";
import {
  motions,
  passageExtent,
  sample,
  initialView,
  type Config,
  type Result,
  type Layers,
  type Motion,
  type RootTerm,
  type View,
} from "./types";
import {
  applyChoice,
  choiceHelp,
  objects,
  modeLabel,
  objectHelp,
  viewHelp,
  type LegendItem,
} from "./objects";
import { axes, fieldLabel, labels } from "./fields";
import { LinkNotice, ShareLink } from "../ShareLink";
import { PathWorkshopContext } from "../paths/Context";
import { SectionWorkshopContext } from "../sections/Context";
import {
  defaultSectionPhysical,
  type SectionPhysical,
} from "../sections/model";
import {
  defaultFramework,
  fourSource,
  frameworkOffered,
  type FourRequest,
} from "./four-print";
import {
  defaultPathPhysical,
  frameworkPathSource,
  weavePathSource,
  type PathPhysical,
} from "../paths/model";
import { LinkError, type SharedStudy } from "../study-link";
import {
  defaultDuration,
  defaultLayers,
  presetStudy,
  tesseractStudy,
  type TesseractStudy,
} from "./link";
import { cycles, progressAt, type Pace, type Repeat } from "../timing";
import { liveReadout } from "../number-format";
import { phraseDuration, phraseKeyField } from "../phrase-timeline";
import {
  compileTesseractPhrase,
  createTesseractPhraseSampler,
  defaultTesseractPhrase,
  phraseConfig,
  phraseRanges,
  tesseractPhraseAt,
  tesseractPhraseError,
  tesseractPhraseKeys,
  tesseractPhraseTargets,
  type PhraseSession,
  type TesseractPhrase,
} from "./phrase";
import { TesseractPhraseEditor } from "./PhraseControls";
import { cameraSource } from "../camera-composition";
import {
  defaultTesseractPath,
  flightViews,
  pathLeg,
  tesseractPathError,
  type TesseractPath,
} from "./path";
import { TesseractFlightEditor } from "./FlightControls";

import "./style.css";

// An SVG export's page is the still's size, as a 3D export's is, so a
// viewer shows the drawing and nothing beyond it; a size other than the
// default is recorded as the 3D notebook records it.
function sized(
  svg: SVGSVGElement,
  still: Still,
  base: { width: number; height: number },
) {
  const copy = svg.cloneNode(true) as SVGSVGElement,
    size = stillSize(still, base);
  copy.setAttribute("width", String(size.width));
  copy.setAttribute("height", String(size.height));
  const desc = copy.querySelector(":scope > desc"),
    { image } = stillRecord(still, base);
  if (image && desc?.textContent)
    desc.textContent = JSON.stringify({
      ...JSON.parse(desc.textContent),
      image,
    });
  return copy;
}
// The still sizes this device's WebGL draws a shell at, opaque sheets.
const meshFits = spatialFits(false);
// Each of the six rotation angles shares one help.
const angleHelp = tiered(
  "Radians; pi/2 is a quarter turn.",
  "Each angle stays within ±1000000. Turns apply in order xy, xz, yz, xw, yw, zw, each carrying its first axis toward its second.",
);
// A loop drawn in Draw a loop, to become the source loop of `object`.
export type DrawnLoop = {
  object: Config["object"];
  terms: RootTerm[];
  id: number;
};
export default function TesseractApp({
  active = true,
  shared,
  adoption,
  drawnLoop,
}: {
  active?: boolean;
  shared?: SharedStudy;
  adoption?: AdoptedJourney;
  drawnLoop?: DrawnLoop;
}) {
  const theme = useTheme(),
    narrow = useMediaQuery("(max-width: 700px)"),
    { dark, scheme } = theme;
  const [config, setConfig] = useState<Config>(() =>
    structuredClone(tesseractPresets[0].config),
  );
  const remembered = useRef<Partial<Record<Config["object"], Config>>>({
    tesseract: structuredClone(tesseractPresets[0].config),
  });
  // Make physical's settings for the weave or a dual pair's framework, and
  // for a dual pair's section, each kept with the study once its workshop
  // has opened (paths/model.ts, sections/model.ts).
  const [physical, setPhysical] = useState<PathPhysical | undefined>();
  const [sectionPhysical, setSectionPhysical] = useState<
    SectionPhysical | undefined
  >();
  const pathWorkshop = useContext(PathWorkshopContext);
  const sectionWorkshop = useContext(SectionWorkshopContext);
  const physicalEntry = useRef<HTMLButtonElement>(null),
    physicalWrap = useRef<HTMLSpanElement>(null),
    physicalQuiet = useQuietFocus(physicalWrap);
  const [preset, setPreset] = useState<number | null>(0),
    [view, setView] = useState({ ...initialView }),
    [spinning, setSpinning] = useState(false),
    [diagramView, setDiagramView] = useState<View>({ ...initialView }),
    // Where Reset view and Home return: an example's opening cameras until
    // another example or a link replaces the study, or the defaults.
    [home, setHome] = useState<{ view: View; diagramView: View } | null>(null),
    [stacked, setStacked] = useState(
      () => matchMedia("(max-width: 700px)").matches,
    );
  const pairedShadow = useRef<View | null>(null);
  useEffect(() => {
    const media = matchMedia("(max-width: 700px)");
    const change = () => setStacked(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  const [layers, setLayers] = useState<Layers>(defaultLayers);
  const [motion, setMotion] = useState<Motion>("double"),
    [progress, setProgress] = useState(0),
    [playing, setPlaying] = useState(false),
    [duration, setDuration] = useState(defaultDuration),
    // How the duration is spent (../timing.ts); progress is the time on
    // the timeline, from which the motion's progress follows.
    [repeat, setRepeat] = useState<Repeat>("once"),
    [pace, setPace] = useState<Pace>("steady"),
    [loopError, setLoopError] = useState("");
  // The phrase the user arranged, if any (a starter is offered until then),
  // the refusal that stopped it, and the session Play prepared from it.
  const [phrase, setPhrase] = useState<TesseractPhrase | undefined>(),
    [phraseProblem, setPhraseProblem] = useState<string>(),
    [session, setSession] = useState<PhraseSession | null>(null);
  // The key views Fly through key views flies, and whether the camera flies
  // them beside the object's own motion (./path.ts).
  const [path, setPath] = useState<TesseractPath>(defaultTesseractPath),
    [camera, setCamera] = useState<"hold" | "path">("hold");
  const [frame, setFrame] = useState<{ config: Config; result: Result } | null>(
      null,
    ),
    // The engine's error, and the request path of the field it names.
    [failed, setFailed] = useState<{ message: string; field?: string }>({
      message: "",
    });
  const error = failed.message,
    setError = (message: string, field?: string) =>
      setFailed({ message, field });
  // The field showing the failure under its control, if any, and the label
  // of the control last changed.
  const [claimed, setClaimed] = useState<string | null>(null);
  const claim = useCallback(
    (key: string, on: boolean) =>
      setClaimed((c) => (on ? key : c === key ? null : c)),
    [],
  );
  const touched = useRef<string | null>(null);
  const touch = useCallback((label: string) => {
    touched.current = label;
  }, []);
  const [scalars, setScalars] = useState<Record<string, ScalarState>>({});
  const client = useRef<EngineClient | null>(null),
    sampler = useRef<Sampler | null>(null),
    generation = useRef(0),
    epoch = useRef(0),
    jobs = useRef(new Set<Promise<void>>());
  const [preview, setPreview] = useState(false);
  // Whole seconds playback has waited for its next frame, once past one:
  // a slow study's frames take seconds, and the drawing alone would not
  // show that work is under way.
  const [stalled, setStalled] = useState<number | null>(null);
  // Whole seconds Play has waited for its loop check, once past one, and
  // the seconds the study's own drawing last took to compute.
  const [checking, setChecking] = useState<number | null>(null),
    [frameCost, setFrameCost] = useState(0);
  const [revision, setRevision] = useState(0);
  const [ready, setReady] = useState(false),
    [settled, setSettled] = useState(""),
    [shownDefinition, setShownDefinition] = useState("");
  const [exporting, setExporting] = useState(""),
    [exportProgress, setExportProgress] = useState(0),
    [exportError, setExportError] = useState("");
  const controller = useRef<AbortController | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const scalarBusy = Object.values(scalars).some((s) => s.pending),
    scalarState = Object.values(scalars).find((s) => s.error),
    scalarError = scalarState?.error;
  // A phrase paces each phase itself; its duration is its phases'.
  const phraseMode = motion === "phrase",
    phraseTargets = tesseractPhraseTargets(config),
    phraseDraft =
      phrase ??
      (phraseTargets.length ? defaultTesseractPhrase(config) : undefined),
    timelinePace: Pace = phraseMode ? "steady" : pace,
    timelineDuration =
      phraseMode && phraseDraft
        ? (session?.compiled.duration ?? phraseDuration(phraseDraft))
        : duration;
  // Only a single pass completes; a repeating animation is never finished.
  const complete = repeat === "once" && progress >= 1,
    motionProgress = progressAt(progress, repeat, timelinePace);
  // A phrase's whole state at this time: its study and both views.
  const phraseState =
    preview && phraseMode && session
      ? tesseractPhraseAt(
          session.compiled,
          motionProgress * session.compiled.duration,
        )
      : null;
  // Where the camera comes from (../camera-composition.ts): a phrase's
  // views, the key views flown at the motion's own progress, or the views
  // held as you left them.
  const flying = cameraSource(motion, camera) === "path",
    cyclic = repeat === "loop";
  const flightState =
    preview && flying
      ? flightViews(path, config, motionProgress, cyclic, {
          view,
          diagramView,
        })
      : null;
  // Playback holds the view buttons; a finished animation hands them back,
  // except a phrase's or a flight's, whose views are theirs until Back to
  // study.
  const held = preview && (playing || !complete || phraseMode || flying);
  const request = phraseState
      ? phraseState.config
      : preview
        ? sample(config, motion, motionProgress)
        : config,
    key = JSON.stringify(request);
  const shownView = phraseState?.view ?? flightState?.view ?? view,
    shownDiagramView =
      phraseState?.companionView ?? flightState?.diagramView ?? diagramView;
  // The study apart from the timeline's position. Changing it, starting
  // or stopping playback, or leaving the notebook drops every result in
  // flight; moving along a paused timeline does not, so a quick scrub
  // shows each frame the engine finishes, as playback does.
  const definition = preview
    ? JSON.stringify([config, motion, repeat, pace, phraseMode && phrase])
    : key;
  // Busy while the study itself is being computed. A scrub's frame catching
  // up with the scrubber only lags, as in the 3D notebook: it leaves the
  // link and image buttons and the drawing's label alone, and is visible
  // to tests and assistive technology through aria-busy.
  const busy =
      !ready || scalarBusy || (!playing && definition !== shownDefinition),
    lagging = !playing && key !== settled;
  useEffect(() => {
    const c = new EngineClient();
    client.current = c;
    sampler.current = new Sampler(c);
    setReady(true);
    return () => {
      epoch.current++;
      sampler.current?.cancel();
      c.dispose();
      controller.current?.abort();
    };
  }, []);
  const checks = useRef(0);
  const stop = () => {
    epoch.current++;
    checks.current++;
    setRevision((r) => r + 1);
    sampler.current?.cancel();
    setPlaying(false);
    controller.current?.abort();
  };
  useEffect(() => {
    if (!active) {
      stop();
      setSpinning(false);
    }
  }, [active]);
  const asked = useRef(0),
    shown = useRef(0);
  useEffect(() => {
    epoch.current++;
  }, [definition, ready, playing, active, scalarBusy, revision]);
  useEffect(() => {
    if (!ready || playing || !active || scalarBusy) return;
    // A flight over the still shows the study as drawn: pausing or
    // finishing it asks for nothing again.
    if (
      preview &&
      motion === "path" &&
      key === settled &&
      definition === shownDefinition
    )
      return;
    const ticket = epoch.current,
      order = ++asked.current;
    // An edit waits for typing to pause; a scrub asks at once, since the
    // sampler holds at most one waiting request.
    const timer = setTimeout(
      () => {
        const began = performance.now();
        void sampler
          .current!.request(request)
          .then((result) => {
            if (ticket !== epoch.current || !result || order < shown.current)
              return;
            shown.current = order;
            if (!preview) {
              remembered.current[request.object] = structuredClone(request);
              setFrameCost((performance.now() - began) / 1000);
            }
            setFrame({ config: request, result });
            setSettled(key);
            setShownDefinition(definition);
            setError("");
          })
          .catch((e: Error) => {
            if (ticket === epoch.current && order >= shown.current) {
              shown.current = order;
              setError(
                e.message,
                e instanceof EngineError ? e.field : undefined,
              );
              setSettled(key);
              setShownDefinition(definition);
            }
          });
      },
      preview ? 0 : 40,
    );
    return () => clearTimeout(timer);
  }, [key, ready, playing, active, scalarBusy, revision]);
  useEffect(() => {
    if (!playing || !ready || !active) return;
    const ticket = ++epoch.current,
      played = JSON.stringify([
        config,
        motion,
        repeat,
        pace,
        phraseMode && phrase,
      ]);
    const phrased = phraseMode ? session : null;
    // A flight over the still draws the study as Play found it: no frame
    // is calculated.
    const still = stillFrame();
    // Every other frame is calculated; while one engine calculates,
    // helpers, alive only while playback runs, can calculate the next: one,
    // or as many as an export may use for an object whose descriptor
    // allows more lanes.
    const lanesOf = objects[config.object].playbackLanes;
    const lanes = still
      ? 1
      : (objects[config.object].playbackEngines ??
        (lanesOf ? poolEngineCount(lanesOf(config)) : playbackEngineCount()));
    const helpers = Array.from(
      { length: Math.max(0, lanes - 1) },
      () => new EngineClient(),
    );
    const frameAt = async (engine: EngineClient, p: number) => {
      if (still) return still;
      if (phrased) {
        const f = await phrased.sample(
          progressAt(p, repeat, "steady") * phrased.compiled.duration,
          engine,
        );
        return { config: f.config, result: f.result };
      }
      const q = sample(config, motion, progressAt(p, repeat, pace));
      return { config: q, result: await engine.tesseract(q) };
    };
    // Each engine holds at most one calculation; slow devices skip
    // intermediate times instead of queuing work.
    let last = performance.now();
    const waiting = setInterval(() => {
      const waited = performance.now() - last;
      if (waited >= 1000 && ticket === epoch.current)
        setStalled(Math.floor(waited / 1000));
    }, 250);
    const halt = playFrames({
      from: progress,
      duration: (phrased?.compiled.duration ?? duration) * 1000,
      repeat: cycles(repeat),
      redraw: !!still,
      lanes: [client.current!, ...helpers].map(
        (engine) => (p: number) => frameAt(engine, p),
      ),
      show: (next, p) => {
        if (ticket !== epoch.current) return;
        last = performance.now();
        setStalled(null);
        setFrame(next);
        setSettled(JSON.stringify(next.config));
        setShownDefinition(played);
        setProgress(p);
        setError("");
      },
      // Ending playback releases the helpers with the effect.
      end: () => {
        if (ticket === epoch.current) setPlaying(false);
      },
      fail: (e) => {
        if (ticket !== epoch.current) return;
        setError(
          (e as Error).message,
          e instanceof EngineError ? e.field : undefined,
        );
        setPlaying(false);
      },
    });
    return () => {
      epoch.current++;
      halt();
      clearInterval(waiting);
      setStalled(null);
      helpers.forEach((h) => h.dispose());
    };
  }, [playing, ready, active]);
  useEffect(() => {
    if (!spinning || !active || preview || exporting) return;
    let raf = 0,
      last = performance.now();
    const tick = (now: number) => {
      const delta = Math.max(0, Math.min(50, now - last));
      last = now;
      setView((v) => ({ ...v, yaw: v.yaw + delta * 0.00018 }));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [spinning, active, preview, exporting]);
  const resetMotion = () => {
    stop();
    setProgress(0);
    setPreview(false);
    setLoopError("");
    setSession(null);
  };
  // A descriptor choice can change the available motions as a view can.
  // Reconcile the actual state; a native select displaying its first
  // option does not change an unavailable value held in React.
  useEffect(() => {
    const offered = motions(config);
    if (!offered.some((m) => m.value === motion)) {
      resetMotion();
      setMotion(offered[0].value);
    }
  }, [config, motion]);
  // Only a whole turn or a slice passage returns to its start; another
  // motion keeps repeating, back and forth.
  const loopable = !!motions(config).find((m) => m.value === motion)?.loops;
  useEffect(() => {
    if (!loopable && repeat === "loop") setRepeat("back-and-forth");
  }, [loopable, repeat]);
  const update = (change: (c: Config) => Config) => {
    stop();
    setProgress(0);
    setPreview(false);
    setLoopError("");
    setSession(null);
    setPhraseProblem(undefined);
    setPreset(null);
    setConfig(change);
  };
  const scalar = (
    label: string,
    value: number,
    change: (c: Config, n: number) => Config,
    help?: Help<string>,
  ) => (
    <Field label={label} help={help}>
      <ScalarInput
        name={label}
        value={value}
        onChange={(n) => update((c) => change(c, n))}
      />
    </Field>
  );
  const count = (
    label: string,
    value: number,
    min: number,
    max: number,
    change: (c: Config, n: number) => Config,
    help?: Help<string>,
  ) => (
    <Field label={label} help={help}>
      <input
        type="number"
        min={min}
        max={max}
        step="1"
        value={Number.isNaN(value) ? "" : value}
        onChange={(e) => {
          const n = e.target.value === "" ? NaN : Number(e.target.value);
          update((c) => change(c, n));
        }}
      />
    </Field>
  );
  // An example replaces the whole study, as a link does (link.ts).
  const choose = (i: number) => openStudy(presetStudy(i), i);
  // A shared study replaces the whole study, as a preset does, and restores
  // the sender's layers, views, and motion.
  const [linkNotice, setLinkNotice] = useState("");
  const openStudy = (study: TesseractStudy, preset: number | null = null) => {
    // An example's opening cameras are home while its study stays open; a
    // link's are not.
    setHome(
      preset === null
        ? null
        : { view: { ...study.view }, diagramView: { ...study.diagramView } },
    );
    touched.current = null;
    stop();
    generation.current++;
    setScalars({});
    setConfig(study.config);
    setPreset(preset);
    setLayers(study.layers);
    setMotion(study.motion);
    setDuration(study.duration);
    setRepeat(study.repeat);
    setPace(study.pace);
    setLoopError("");
    setPhrase(study.phrase && structuredClone(study.phrase));
    setPath(study.path ? structuredClone(study.path) : defaultTesseractPath);
    setCamera(study.camera ?? "hold");
    setPhysical(
      study.physical &&
        (({ open: _, ...settings }) => settings)(study.physical),
    );
    setSectionPhysical(
      study.sectionPhysical &&
        (({ open: _, ...settings }) => settings)(study.sectionPhysical),
    );
    setPhraseProblem(undefined);
    setSession(null);
    setProgress(0);
    setPreview(false);
    setView(study.view);
    setDiagramView(study.diagramView);
    pairedShadow.current = null;
    setSpinning(false);
    setError("");
  };
  useEffect(() => {
    if (!shared) return;
    setLinkNotice(shared.error ?? "");
    if (shared.error !== undefined) return;
    try {
      const incoming = tesseractStudy(shared.study);
      openStudy(incoming);
      if (incoming.physical?.open) openPhysical(incoming, "keyboard");
      else if (incoming.sectionPhysical?.open)
        openSection(incoming, "keyboard");
    } catch (e) {
      setLinkNotice(
        e instanceof LinkError ? e.message : "This link could not be read.",
      );
    }
  }, [shared?.id]);
  const journey = useJourneyEntry(active, busy, scalarError ?? error);
  const atlasOwner = useContext(AtlasContext);
  const [atlasWaiting, setAtlasWaiting] = useState<JourneyVia | null>(null);
  const [atlasNotice, setAtlasNotice] = useState("");
  const atlasEntry = useRef<HTMLDivElement>(null);
  const atlasButton = useRef<HTMLButtonElement>(null);
  const atlasQuiet = useQuietFocus(atlasEntry);
  const atlasHelp = useHelp();
  // Draw a loop, opened over this study to redraw a source loop.
  const fitOwner = useContext(FourierFitContext);
  const loopEntry = useRef<HTMLParagraphElement>(null);
  const loopButton = useRef<HTMLButtonElement>(null);
  const loopQuiet = useQuietFocus(loopEntry);
  const atlasRequested = atlasWaiting !== null;

  // Still images use the custom export callback below, independently of
  // motion export. Native PNG encoding cannot be aborted, but entry must
  // discard its eventual file and any error before returning to the study.
  const imageGeneration = useRef(0);
  useLayoutEffect(() => {
    imageGeneration.current++;
    return () => {
      imageGeneration.current++;
    };
  }, [journey.requested, atlasRequested]);
  const chooseObject = (object: Config["object"]) => {
    // An object replacement invalidates scalar jobs from the previous definition.
    stop();
    generation.current++;
    setScalars({});
    setMotion(objects[object].motion);
    // A phrase names the values of one object.
    setPhrase(undefined);
    update((c) => {
      const saved = remembered.current[object];
      if (saved) return structuredClone(saved);
      return objects[object].defaults(c);
    });
  };
  // A loop from Draw a loop replaces only the source loop of an open
  // study; another object is first chosen as the object menu would.
  useEffect(() => {
    if (!drawnLoop) return;
    if (config.object !== drawnLoop.object) chooseObject(drawnLoop.object);
    update((c) => objects[drawnLoop.object].loop!.apply(c, drawnLoop.terms));
  }, [drawnLoop?.id]);
  useEffect(() => {
    if (adoption?.notebook !== "4d") return;
    if (!adoption.edit)
      return openStudy(
        adoption.study,
        adoption.custom ? null : adoption.preset,
      );
    update(() => structuredClone(adoption.study.config));
    // A path also brings its phrase; cameras, layers and timing stay. Key
    // views recorded in the atlas stay stored beside it.
    if (adoption.phrase) {
      setMotion(adoption.study.motion);
      setPhrase(
        adoption.study.phrase && structuredClone(adoption.study.phrase),
      );
      if (adoption.study.path) setPath(structuredClone(adoption.study.path));
    }
    // An inspection's flight brings its motion, camera and key views.
    if (adoption.flight) {
      setMotion(adoption.study.motion);
      setCamera(adoption.study.camera ?? "hold");
      setPath(
        adoption.study.path
          ? structuredClone(adoption.study.path)
          : defaultTesseractPath,
      );
    }
  }, [adoption?.id]);
  useEffect(() => {
    if (journey.requested || atlasRequested) {
      resetMotion();
      setSpinning(false);
    }
  }, [journey.requested, atlasRequested]);
  // Make physical opens over the study with the weave's circles, or a dual
  // pair's shadow, frozen as they are; returning keeps the settings with
  // the study. A framework keeps its own settings; members its object
  // does not offer start again from the study's view.
  const openPhysical = (
    study: TesseractStudy,
    via: "keyboard" | "pointer",
    name = objects[study.config.object].name,
  ) => {
    const four = fourSource(study.config);
    const shadow: FourRequest | undefined =
      four?.kind === "framework" ? four.shadow : undefined;
    const source =
      weavePathSource(study.config) ??
      (shadow && frameworkPathSource(shadow, defaultFramework(shadow)));
    if (!source) return;
    const { physical: kept, ...beneath } = structuredClone(study);
    let settings = kept ?? defaultPathPhysical(source.kind);
    if (shadow) {
      const own = settings.framework;
      settings = {
        ...settings,
        // A framework's edges are joined: never a swept tube, which only
        // the weave offers.
        policy: settings.policy === "sweep" ? "auto" : settings.policy,
        // Members the object does not offer (a whole 24-cell) start
        // again from the study's view; the other settings are kept.
        framework: !own
          ? defaultFramework(shadow)
          : frameworkOffered(shadow.object).includes(own.members)
            ? own
            : { ...own, members: defaultFramework(shadow).members },
      };
    }
    const offer = objects[study.config.object].physical;
    pathWorkshop.begin({
      notebook: "4d",
      study: beneath,
      source,
      ...(shadow &&
        offer && {
          framework: {
            offered: offer.framework,
            whole: offer.whole,
            configurations: offer.configurations,
          },
        }),
      name,
      settings,
      keep: setPhysical,
      via,
      restoreFocus: (returnVia) => {
        if (returnVia === "pointer") physicalQuiet.onPointerDown();
        else physicalQuiet.onKeyDownCapture();
        physicalQuiet.quiet();
        physicalEntry.current?.focus({ preventScroll: true });
      },
    });
  };
  // Make physical opens over a dual pair's one-plane section frozen as it
  // is; returning keeps the settings with the study.
  const openSection = (
    study: TesseractStudy,
    via: "keyboard" | "pointer",
    name = objects[study.config.object].name,
  ) => {
    const four = fourSource(study.config);
    if (four?.kind !== "section") return;
    const { sectionPhysical: settings, ...beneath } = structuredClone(study);
    sectionWorkshop.begin({
      section: four.section,
      name,
      settings: settings ?? defaultSectionPhysical(),
      keep: setSectionPhysical,
      link: (s) => ({ ...beneath, sectionPhysical: s }),
      via,
      restoreFocus: (returnVia) => {
        if (returnVia === "pointer") physicalQuiet.onPointerDown();
        else physicalQuiet.onKeyDownCapture();
        physicalQuiet.quiet();
        physicalEntry.current?.focus({ preventScroll: true });
      },
    });
  };
  const snapshot = (): TesseractStudy => ({
    config,
    layers,
    view,
    diagramView,
    motion,
    duration,
    repeat,
    pace,
    // The phrase arranged, or the starter a phrase animation plays.
    ...((phrase ?? (phraseMode ? phraseDraft : undefined)) && {
      phrase: structuredClone(phrase ?? phraseDraft),
    }),
    // Key views travel once there are any, and whenever the camera flies
    // them; the path camera only beside the object's own motion.
    ...((path.keys.length || flying) && { path: structuredClone(path) }),
    ...(flying &&
      motion !== "path" &&
      motion !== "phrase" && { camera: "path" as const }),
    ...(physical && { physical }),
    ...(sectionPhysical && { sectionPhysical }),
  });
  useEffect(() => {
    if (!active) {
      setAtlasWaiting(null);
      setAtlasNotice("");
    } else if (atlasWaiting && !busy && !preview) {
      const via = atlasWaiting;
      setAtlasWaiting(null);
      const refusal = tesseractAtlasBudget(config).error;
      if (scalarError || error || !frame)
        setAtlasNotice(
          "Correct the highlighted input before starting the atlas.",
        );
      else if (refusal) setAtlasNotice(refusal);
      else {
        setAtlasNotice("");
        atlasOwner.beginTesseract({
          study: structuredClone(snapshot()),
          via,
          restoreFocus: (returnVia, play) => {
            if (returnVia === "pointer") atlasQuiet.onPointerDown();
            else atlasQuiet.onKeyDownCapture();
            atlasQuiet.quiet();
            atlasButton.current?.focus({ preventScroll: true });
            if (play) focusPlayWhenReady(atlasButton.current, returnVia);
          },
        });
      }
    }
  }, [active, atlasWaiting, busy, preview, scalarError, error]);
  // Prepares the phrase over the study as it stands: each key resolved by
  // Go on its own, so a refusal names its field; every phase end that moves
  // a parameter computed once, so a refusal stops Play under the end value
  // that caused it rather than mid-film. Null once refused or superseded.
  const preparePhrase = async (): Promise<PhraseSession | null> => {
    const ticket = ++checks.current,
      engine = client.current!,
      draft = phraseDraft;
    setPhraseProblem(undefined);
    const refuse = (problem: string) => {
      if (ticket === checks.current) setPhraseProblem(problem);
      return null;
    };
    if (!draft) return refuse("This study has no value for a phrase to move.");
    const problem = tesseractPhraseError(config, draft);
    if (problem) return refuse(problem);
    const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));
    const keys: number[] = [];
    for (const key of tesseractPhraseKeys(draft)) {
      try {
        keys.push((await engine.scalars([key.text]))[0]);
      } catch (e) {
        return refuse(`${phraseKeyField(key.phase, key.track)}: ${reason(e)}`);
      }
      if (ticket !== checks.current) return null;
    }
    const compiled = compileTesseractPhrase(config, draft, keys, {
      view,
      diagramView,
    });
    const at = (values: number[], selected?: number) =>
      phraseConfig(compiled, values, selected);
    let original: PhraseSession["original"];
    try {
      original = {
        config: compiled.config,
        result: await engine.tesseract(compiled.config),
      };
    } catch (e) {
      return refuse(reason(e));
    }
    if (ticket !== checks.current) return null;
    for (const [i, phase] of compiled.phases.entries()) {
      if (!phase.moves) continue;
      try {
        await engine.tesseract(at(phase.to.values, phase.to.selected));
      } catch (e) {
        if (ticket !== checks.current) return null;
        // With several parameters moving, each but the last is tried alone.
        const moved = phase.to.values.flatMap((v, k) =>
          v !== phase.from.values[k] ? [k] : [],
        );
        let blamed = moved[moved.length - 1];
        for (const k of moved.slice(0, -1)) {
          const alone = phase.from.values.map((v, j) =>
            j === k ? phase.to.values[k] : v,
          );
          const refused = await engine
            .tesseract(at(alone, phase.to.selected))
            .then(
              () => false,
              () => true,
            );
          if (ticket !== checks.current) return null;
          if (refused) {
            blamed = k;
            break;
          }
        }
        return refuse(`${phraseKeyField(i, blamed)}: ${reason(e)}`);
      }
      if (ticket !== checks.current) return null;
    }
    return {
      compiled,
      original,
      sample: createTesseractPhraseSampler({ phrase: compiled, original }),
    };
  };
  // Why the key views cannot fly, while the camera flies them.
  const flightProblem = () => {
    const problem = flying ? tesseractPathError(path) : null;
    return problem && `${problem.field} ${problem.message}`;
  };
  // The study as drawn, which a flight over the still keeps: the frame
  // shown, once it belongs to the study as it stands. Otherwise the
  // engine computes it.
  const stillFrame = () =>
    motion === "path" &&
    frame &&
    JSON.stringify(frame.config) === JSON.stringify(config)
      ? frame
      : null;
  // The flight a loop check or an export draws, with the study as drawn.
  const flight = () => {
    const still = stillFrame();
    return flying
      ? {
          flight: { path: structuredClone(path), cyclic },
          ...(still && { still }),
        }
      : {};
  };
  const play = async () => {
    setLoopError("");
    const refused = flightProblem();
    if (refused) return setLoopError(refused);
    // A phrase is prepared from the study when Play starts it, and kept
    // while it is paused or finished.
    let phrased = phraseMode ? session : null;
    if (phraseMode && (!phrased || !preview)) {
      phrased = await preparePhrase();
      if (!phrased) return;
      setSession(phrased);
    }
    // A loop joins the end to the start, so they must be the same drawing.
    if (repeat === "loop") {
      const ticket = ++checks.current;
      // A check that computes both ends says so, and Stop ends it.
      const began = performance.now();
      const waiting = setInterval(() => {
        const waited = performance.now() - began;
        if (waited >= 1000 && ticket === checks.current)
          setChecking(Math.floor(waited / 1000));
      }, 250);
      try {
        const { tesseractLoopGap } = await import("./loop");
        const gap = await tesseractLoopGap({
          client: client.current!,
          config,
          motion,
          view,
          diagramView,
          layers,
          layout,
          ...(phrased && { phrase: phrased }),
          ...flight(),
        });
        if (ticket !== checks.current) return;
        if (gap) {
          setLoopError(gap);
          return;
        }
      } catch (e) {
        if (ticket === checks.current) setLoopError((e as Error).message);
        return;
      } finally {
        clearInterval(waiting);
        setChecking(null);
      }
    }
    if (complete) setProgress(0);
    setSpinning(false);
    setPreview(true);
    setPlaying(true);
    if (matchMedia("(max-width: 700px)").matches)
      stage.current?.scrollIntoView({
        behavior: "instant",
        block: "start",
      });
  };
  // Scrubbing pauses playback; a paused timeline keeps the frame being
  // computed, which the next scrub position follows (see definition).
  const editTimeline = (p: number) => {
    if (playing) stop();
    else {
      checks.current++;
      controller.current?.abort();
    }
    setPreview(true);
    setProgress(p);
  };
  const save = async (options: MotionExport) => {
    stop();
    setSpinning(false);
    setExportError("");
    const abort = new AbortController();
    controller.current = abort;
    setExporting("Preparing…");
    setExportProgress(0);
    try {
      const refused = flightProblem();
      if (refused) throw new Error(refused);
      const phrased = phraseMode ? await preparePhrase() : null;
      if (phraseMode && !phrased) return;
      abort.signal.throwIfAborted();
      const { exportMotion } = await import("./export");
      const blob = await exportMotion({
        ...(phrased && { phrase: phrased }),
        ...flight(),
        config: structuredClone(config),
        motion,
        view: { ...view },
        diagramView: { ...diagramView },
        layers: { ...layers },
        dark,
        scheme,
        duration,
        repeat,
        pace,
        ...options,
        signal: abort.signal,
        onProgress: (n, total) => {
          if (controller.current !== abort) return;
          setExporting(`${n} / ${total} frames`);
          setExportProgress(n / total);
        },
      });
      abort.signal.throwIfAborted();
      saveFile(blob, `tangent-garden-tesseract.${options.format}`);
    } catch (e) {
      if (!abort.signal.aborted) setExportError((e as Error).message);
    } finally {
      if (controller.current === abort) {
        controller.current = null;
        setExporting("");
      }
    }
  };
  useEffect(() => {
    controller.current?.abort();
  }, [dark, scheme]);
  const descriptor = objects[config.object];
  const layout: ExportLayout | undefined =
    config.mode === "paired" && descriptor.pairedModes
      ? stacked
        ? "rows"
        : "columns"
      : undefined;
  const liveLayout: ExportLayout | undefined = frame?.result.companion
    ? stacked
      ? "rows"
      : "columns"
    : undefined;
  const curved = descriptor.legend === "sections";
  const indexed = curved || descriptor.legend === "latitudes";
  const sectionLevels = distinctReadouts(
    frame?.result.sections.map((section) => section.level) ?? [],
    6,
  );
  // What the drawing shows, by ink, and the drawn study's legend items.
  const drawn = frame ? drawnInks(frame.result, layers) : null;
  const drawnDescriptor = objects[(frame?.config ?? config).object];
  const numericStudy = descriptor.parameterKey !== undefined;
  const parameterKey = descriptor.parameterKey ?? "lift";
  const parameters = config[parameterKey] as unknown as Record<
    string,
    number | number[]
  >;
  const liftFields =
    descriptor.numericFields?.filter((f) => !f.visible || f.visible(config)) ??
    [];
  const renderNumericFields = (
    endpoints: boolean,
    after?: "counts" | "selection",
  ) => {
    const fields = liftFields.filter(
      (f) => !!f.endpoint === endpoints && f.after === after,
    );
    const rows: (typeof fields)[] = [];
    for (const f of fields) {
      const previous = rows.at(-1);
      if (
        previous &&
        (f.group
          ? previous[0].group === f.group
          : !previous[0].group && previous.length < 2)
      )
        previous.push(f);
      else rows.push([f]);
    }
    return rows.map((row) => (
      <div
        key={row[0].label}
        role={row[0].group ? "group" : undefined}
        aria-label={row[0].group}
      >
        {row[0].group && <div className="term-heading">{row[0].group}</div>}
        <div
          className={
            row[0].group
              ? row.length === 4
                ? "pair quad"
                : "pair trio"
              : "pair"
          }
        >
          {row.map((f) => {
            const value =
              (f.index === undefined
                ? (parameters[f.key] as number | undefined)
                : (parameters[f.key] as number[])[f.index]) ?? f.fallback!;
            const help = typeof f.help === "function" ? f.help(config) : f.help;
            const change = (c: Config, n: number): Config => {
              const lift = { ...c[parameterKey] } as unknown as Record<
                string,
                number | number[]
              >;
              if (f.index === undefined) Object.assign(lift, { [f.key]: n });
              else {
                const values = [...(lift[f.key] as number[])];
                values[f.index] = n;
                Object.assign(lift, { [f.key]: values });
              }
              return { ...c, [parameterKey]: lift };
            };
            return cloneElement(
              f.whole
                ? count(f.label, value, f.whole.min, f.whole.max, change, help)
                : scalar(f.label, value, change, help),
              {
                key: f.label,
                ...(f.group
                  ? {
                      label: (
                        <>
                          <span className="lift-coordinate-context">
                            {f.group}{" "}
                          </span>
                          {f.part ?? ["x", "y", "z"][f.index!]}
                        </>
                      ),
                      topic: f.label,
                    }
                  : {}),
              },
            );
          })}
        </div>
      </div>
    ));
  };
  const choiceFields = (afterCounts: boolean) =>
    descriptor.choices
      ?.filter(
        (choice) =>
          !!choice.after === afterCounts &&
          (!choice.visible || choice.visible(config)),
      )
      .map((choice) => (
        <Fragment key={choice.key}>
          <ChoiceField
            choice={choice}
            config={config}
            help={choiceHelp(config, choice)}
            onChoose={async (value) => {
              // A choice with its own set hook may compute from numeric
              // fields (the root's degree scales the endpoints), so
              // evaluations still pending for them land first; a preset or
              // object chosen meanwhile wins.
              if (choice.set) {
                const token = generation.current;
                await Promise.allSettled([...jobs.current]);
                if (token !== generation.current) return;
              }
              update((c) =>
                (descriptor.reconcile ?? ((c) => c))(
                  applyChoice(c, choice, value),
                ),
              );
            }}
          />
          {descriptor.loop?.after === choice.key &&
            descriptor.loop.visible(config) && (
              <p
                className="note loop-entry"
                ref={loopEntry}
                onPointerDown={loopQuiet.onPointerDown}
                onKeyDownCapture={loopQuiet.onKeyDownCapture}
              >
                {descriptor.loop.note(config)}{" "}
                <button
                  ref={loopButton}
                  type="button"
                  className="text-button"
                  onClick={(e) =>
                    fitOwner.begin({
                      study: fittedStudy(descriptor.loop!.terms(config)),
                      via: e.detail === 0 ? "keyboard" : "pointer",
                      root: { zero: descriptor.loop!.zero(config) },
                      restoreFocus: (via) => {
                        if (via === "pointer") loopQuiet.onPointerDown();
                        else loopQuiet.onKeyDownCapture();
                        loopQuiet.quiet();
                        loopButton.current?.focus({ preventScroll: true });
                      },
                    })
                  }
                >
                  Draw a new loop…
                </button>
              </p>
            )}
        </Fragment>
      ));
  const choices = choiceFields(false);
  const info = descriptor.explanation(config);
  // Adding or removing a vertex renumbers the fields after it, so
  // evaluations still pending for them land first; a preset or object
  // chosen meanwhile wins.
  const vertexList = descriptor.vertexList;
  async function editVertices(
    change: (vs: PolygonVertex[]) => PolygonVertex[],
  ) {
    const token = generation.current;
    await Promise.allSettled([...jobs.current]);
    if (token !== generation.current || !vertexList) return;
    update((c) => vertexList.set(c, change(vertexList.get(c))));
  }
  const selection = descriptor.selection;
  // Choosing a sample from either view or the field stops playback and
  // returns to the entered study, as any edit does.
  const select = (index: number) => {
    if (playing || exporting || !selection) return;
    update((c) => selection.set(c, index));
  };
  // Keys step from the latest study, so quick presses all count.
  const step = (by: 1 | -1) => {
    if (playing || exporting || !selection) return;
    update((c) => {
      const n = selection.count(c);
      return Number.isInteger(n) && n >= 1
        ? selection.set(c, (selection.get(c) + by + n) % n)
        : c;
    });
  };
  const movingLegend = drawnDescriptor.movingLegend?.(frame?.config ?? config);
  const selected =
    frame?.result.sections[
      Math.min(
        layers.selectedSection ?? 0,
        (frame?.result.sections.length ?? 1) - 1,
      )
    ];
  // Where the failure is shown: under the input that failed to parse, or
  // under the control the engine's error names, or, for an error about the
  // whole study, the control just changed; the drawing shows it only when
  // no such field can.
  const failure = scalarError || error;
  const failureTarget: Pick<FieldErrorTarget, "id" | "label"> = scalarState
    ? scalarState.control
      ? { id: scalarState.control }
      : { label: scalarState.name }
    : {
        label:
          (failed.field && fieldLabel(config, failed.field)) ??
          touched.current ??
          undefined,
      };
  const fieldError = useMemo<FieldErrorTarget>(
    () => ({ ...failureTarget, message: failure, claim, touch }),
    [failureTarget.id, failureTarget.label, failure],
  );
  const claimedHere = !!failure && claimed !== null;
  // On phones the explanation follows the controls, as in the other
  // notebooks, so the examples come straight after the drawing.
  const explanation = (
    <div className="tesseract-explanation">
      <h2>{info[0]}</h2>
      <p>{info[1]}</p>
      <code>{info[2]}</code>
      <p className="note">{descriptor.colorNote(config)}</p>
      {frame && descriptor.readouts && (
        <div className="lift-readout">
          {descriptor.readouts(frame.result).map(({ label, value }) => (
            <span key={label}>
              {label}: <b>{value}</b>
            </span>
          ))}
        </div>
      )}
      {frame && descriptor.comparisonReadouts && (
        <details className="comparison-readout">
          <summary>{descriptor.comparisonLabel}</summary>
          {descriptor.comparisonNote && <p>{descriptor.comparisonNote}</p>}
          <div className="lift-readout">
            {descriptor
              .comparisonReadouts(frame.result)
              .map(({ label, value }) => (
                <span key={label}>
                  {label}: <b>{value}</b>
                </span>
              ))}
          </div>
        </details>
      )}
      {curved && selected ? (
        <p className="section-identity" data-section={selected.id}>
          Selected section{" "}
          {Math.min(
            layers.selectedSection ?? 0,
            frame!.result.sections.length - 1,
          ) + 1}{" "}
          ·{" "}
          {descriptor.sectionDetail(selected, [
            -passageExtent(config),
            passageExtent(config),
          ])}
        </p>
      ) : null}
      <p className="tesseract-diagnostics" role="status">
        {frame && descriptor.diagnostics(frame.result)}
      </p>
    </div>
  );
  return (
    <div
      style={theme.style}
      className={`app tesseract-app ${dark ? "dark" : ""}`}
    >
      <AppHeader theme={theme} inert={journey.active}>
        <ShareLink
          notebook="4d"
          study={() => {
            const study = snapshot();
            // A hidden draft may name a target or camera of a different
            // view. Keep it locally, without making an ordinary study's
            // link impossible to open. Valid dormant phrases still travel.
            if (
              study.motion !== "phrase" &&
              study.phrase &&
              tesseractPhraseError(study.config, study.phrase)
            )
              delete study.phrase;
            return study;
          }}
          disabled={busy || !!error || !!scalarError}
        />
        <AnimationButton section="shape-animation-section" />
        <ExportImageMenu
          revision={`${journey.requested}:${atlasRequested}`}
          menuId="tesseract-export-image"
          kind="tesseract"
          disabled={busy || !!error || !!scalarError || playing || !!exporting}
          base={exportBaseSize(liveLayout)}
          // A shell drawn by WebGL saves as PNG alone, at sizes this
          // device's WebGL can draw.
          {...(descriptor.imageFormats &&
            !descriptor.imageFormats.includes("svg") && {
              pngItems: [{ format: "png", label: "PNG image" }],
              fits: meshFits,
            })}
          onSave={async (format, still) => {
            const ticket = imageGeneration.current;
            const mesh = frame?.result.quaternion;
            if (mesh) {
              const painter = meshPainter(scheme);
              try {
                const blob = await painter.png(
                  mesh.spatial,
                  shownView,
                  layers,
                  dark,
                  stillSize(still, exportBaseSize()),
                  still.transparent,
                );
                if (ticket === imageGeneration.current)
                  saveFile(blob, "tangent-garden-quaternion-julia.png");
              } catch (error) {
                if (ticket === imageGeneration.current) throw error;
              } finally {
                painter.dispose();
              }
              return;
            }
            try {
              const svg = document.getElementById(
                "tesseract-artwork",
              ) as unknown as SVGSVGElement;
              const size = stillSize(still, exportBaseSize(liveLayout));
              const blob =
                format === "svg"
                  ? svgFile(
                      sized(svg, still, exportBaseSize(liveLayout)),
                      still.transparent,
                    )
                  : await pngFile(
                      svg,
                      size.width,
                      size.height,
                      still.transparent,
                    );
              if (ticket === imageGeneration.current)
                saveFile(blob, `tangent-garden-tesseract.${format}`);
            } catch (error) {
              if (ticket === imageGeneration.current) throw error;
            }
          }}
        />
        {(weavePathSource(config) || fourSource(config)) && (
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
              disabled={busy || !!error || !!scalarError}
              onClick={(e) => {
                const via = e.detail === 0 ? "keyboard" : "pointer";
                const name =
                  preset !== null
                    ? tesseractPresets[preset].name
                    : objects[config.object].name;
                if (fourSource(config)?.kind === "section")
                  openSection(snapshot(), via, name);
                else openPhysical(snapshot(), via, name);
              }}
            >
              Make physical…
            </button>
          </span>
        )}
      </AppHeader>
      <NotebookMain inert={journey.active}>
        <ScalarStatus.Provider
          value={{
            client,
            generation,
            track: (job) => {
              jobs.current.add(job);
              void job.finally(() => jobs.current.delete(job));
            },
            report: (id, s) => {
              if (s?.pending) stop();
              setScalars((prev) => {
                const next = { ...prev };
                if (s) next[id] = s;
                else delete next[id];
                return next;
              });
            },
          }}
        >
          <aside className="tesseract-controls">
            <FieldErrorContext.Provider value={fieldError}>
              <section>
                {linkNotice && (
                  <LinkNotice
                    text={linkNotice}
                    onDismiss={() => setLinkNotice("")}
                  />
                )}
                <div className="section-label">
                  01 / BEYOND THREE DIMENSIONS
                </div>
                <NotebookMode />
                <ExampleGallery
                  onJourney={journey.onJourney}
                  onBrowse={journey.onBrowse}
                  examples={tesseractExamples}
                  current={preset}
                  onChoose={choose}
                  thumbnail={tesseractThumbnail}
                  dark={dark}
                />
                {journey.notice && (
                  <p className="note" role="status">
                    {journey.notice}
                  </p>
                )}
                <div
                  className="atlas-entry"
                  ref={atlasEntry}
                  onPointerDown={atlasQuiet.onPointerDown}
                  onKeyDownCapture={atlasQuiet.onKeyDownCapture}
                >
                  <div className="atlas-entry-actions">
                    <button
                      ref={atlasButton}
                      type="button"
                      disabled={
                        !frame ||
                        !!error ||
                        !!scalarError ||
                        (!busy && !!tesseractAtlasBudget(config).error)
                      }
                      aria-describedby={
                        atlasHelp.open ? atlasHelp.id : undefined
                      }
                      className="with-icon"
                      onClick={(e) => {
                        setAtlasWaiting(
                          e.detail === 0 ? "keyboard" : "pointer",
                        );
                        setAtlasNotice("Waiting for your study’s inputs…");
                      }}
                    >
                      <Icon name="atlas" />
                      Explore parameter atlas
                    </button>
                    <HelpToggle topic="parameter atlas" help={atlasHelp} />
                  </div>
                  <HelpText help={atlasHelp}>
                    {tesseractAtlasEntryHelp}
                  </HelpText>
                  {(atlasNotice ||
                    (!busy && tesseractAtlasBudget(config).error)) && (
                    <p className="note" role="status">
                      {atlasNotice || tesseractAtlasBudget(config).error}
                    </p>
                  )}
                </div>
                <Field label={labels.object} help={objectHelp(config)}>
                  <select
                    value={config.object}
                    onChange={(e) =>
                      chooseObject(e.target.value as Config["object"])
                    }
                  >
                    {Object.entries(objects).map(([key, object]) => (
                      <option key={key} value={key}>
                        {object.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={descriptor.viewLabel} help={viewHelp(config)}>
                  <select
                    value={config.mode}
                    onChange={(e) => {
                      const mode = e.target.value as Config["mode"];
                      if (descriptor.linkedViews) {
                        stop();
                        // The paired shadow camera is kept only across a
                        // paired → diagram → paired excursion.
                        if (config.mode === "paired" && mode === "diagram") {
                          pairedShadow.current = { ...view };
                          setView({ ...diagramView });
                        } else {
                          if (mode === "paired" && config.mode === "diagram") {
                            setDiagramView({ ...view });
                            if (pairedShadow.current)
                              setView({ ...pairedShadow.current });
                          }
                          pairedShadow.current = null;
                        }
                        if (descriptor.flat?.({ ...config, mode }))
                          setSpinning(false);
                        setPreset(null);
                        setConfig((c) => ({ ...c, mode }));
                        return;
                      }
                      // A motion the new view does not offer gives way to
                      // the first one it does.
                      const offered = motions({ ...config, mode });
                      if (!offered.some((m) => m.value === motion))
                        setMotion(offered[0].value);
                      update(
                        (c) =>
                          descriptor.enterMode?.(c, mode) ?? { ...c, mode },
                      );
                    }}
                  >
                    {descriptor.modes.map((mode) => (
                      <option key={mode} value={mode}>
                        {modeLabel(config.object, mode)}
                      </option>
                    ))}
                  </select>
                </Field>
                <p className="note">{descriptor.selectorNote}</p>
              </section>
              {descriptor.rotations && (
                <section>
                  <div className="section-label">
                    02 / TURN IN FOUR DIMENSIONS
                  </div>
                  {[0, 2, 4].map((i) => (
                    <div className="pair" key={i}>
                      {[i, i + 1].map((k) =>
                        cloneElement(
                          scalar(
                            `${axes[k]} angle`,
                            config.angles[k],
                            (c, n) => {
                              const angles = [...c.angles] as Config["angles"];
                              angles[k] = n;
                              return { ...c, angles };
                            },
                            angleHelp,
                          ),
                          { key: k },
                        ),
                      )}
                    </div>
                  ))}
                  <p className="note">
                    The w planes turn through the fourth dimension. Drag the
                    drawing to change your viewpoint in 3D.
                  </p>
                </section>
              )}
              <section>
                <div className="section-label">
                  {descriptor.constructionNumber} / THE CONSTRUCTION
                </div>
                {curved && (
                  <>
                    <div className="pair">
                      {descriptor.radiusFields.map((field) =>
                        cloneElement(
                          scalar(
                            field.label,
                            config[field.key],
                            (c, n) => ({ ...c, [field.key]: n }),
                            field.help,
                          ),
                          { key: field.key },
                        ),
                      )}
                    </div>
                    <div className="pair">
                      {count(
                        labels.curves,
                        config.curves,
                        3,
                        16,
                        (c, curves) => ({ ...c, curves }),
                      )}
                      {count(
                        labels.curveSamples,
                        config.samples,
                        8,
                        256,
                        (c, samples) => ({ ...c, samples }),
                      )}
                    </div>
                    <p className="note">
                      Finite boundary linework. Families share a budget of 512
                      curves and 65,536 points; reduce counts if the budget is
                      exceeded.
                    </p>
                  </>
                )}
                {numericStudy && (
                  <>
                    {descriptor.choicesFirst && choices}
                    {renderNumericFields(false)}
                    {vertexList?.visible(config) && (
                      <PolygonVertexFields
                        vertices={vertexList.get(config)}
                        idPrefix="tesseract"
                        help={vertexList.help}
                        field={(label, value, change, help) => (
                          <Field label={label} help={help}>
                            <ScalarInput
                              name={label}
                              value={value}
                              onChange={change}
                            />
                          </Field>
                        )}
                        edit={(i, k, value) =>
                          update((c) =>
                            vertexList.set(
                              c,
                              vertexList
                                .get(c)
                                .map((p, j) =>
                                  j === i ? { ...p, [k]: value } : p,
                                ),
                            ),
                          )
                        }
                        editVertices={(change) => void editVertices(change)}
                      />
                    )}
                    {descriptor.countFields ? (
                      <>
                        {[0, 2].map((start) => (
                          <div className="pair" key={start}>
                            {descriptor.countFields!(config)
                              .slice(start, start + 2)
                              .map((f) =>
                                cloneElement(
                                  count(
                                    f.label,
                                    config[f.key],
                                    f.min,
                                    f.max,
                                    (c, n) =>
                                      (descriptor.reconcile ?? ((c) => c))({
                                        ...c,
                                        [f.key]: n,
                                      }),
                                  ),
                                  { key: f.key },
                                ),
                              )}
                          </div>
                        ))}
                        {descriptor.countNote && (
                          <p className="note">
                            {typeof descriptor.countNote === "function"
                              ? descriptor.countNote(config)
                              : descriptor.countNote}
                          </p>
                        )}
                      </>
                    ) : (
                      descriptor.sampleLabel &&
                      count(
                        descriptor.sampleLabel,
                        config.samples,
                        8,
                        256,
                        (c, samples) => ({ ...c, samples }),
                      )
                    )}
                    {choiceFields(true)}
                    {renderNumericFields(false, "counts")}
                    {selection?.visible(config) && (
                      <SelectionField
                        config={config}
                        help={
                          typeof selection.help === "function"
                            ? selection.help(config)
                            : selection.help
                        }
                        onSelect={select}
                      />
                    )}
                    {descriptor.checks
                      ?.filter((check) => check.visible(config))
                      .map((check) => (
                        <CheckSetting
                          key={check.key}
                          label={check.label}
                          topic={check.topic}
                          help={check.help}
                          checked={
                            !!(
                              config[parameterKey] as unknown as Record<
                                string,
                                unknown
                              >
                            )[check.key]
                          }
                          // Unchecking drops the field, as in links made
                          // before it existed.
                          onChange={(on) =>
                            update((c) => {
                              const { [check.key]: _, ...rest } = c[
                                parameterKey
                              ] as unknown as Record<string, unknown>;
                              return {
                                ...c,
                                [parameterKey]: on
                                  ? { ...rest, [check.key]: true }
                                  : rest,
                              };
                            })
                          }
                        />
                      ))}
                    {renderNumericFields(false, "selection")}
                    {descriptor.motionEndpointsLabel &&
                      liftFields.some((f) => f.endpoint) && (
                        <details className="subsection">
                          <summary>{descriptor.motionEndpointsLabel}</summary>
                          {renderNumericFields(true)}
                        </details>
                      )}
                    {!descriptor.choicesFirst && choices}
                  </>
                )}
                {config.mode === "perspective" &&
                  scalar(
                    labels.distance,
                    config.distance,
                    (c, distance) => ({ ...c, distance }),
                    descriptor.distanceHelp ??
                      "From 2.05 to 20, so the eye stays outside the tesseract.",
                  )}
                {(config.mode === "stereo" ||
                  (config.mode === "paired" &&
                    descriptor.pairedModes?.includes("stereo"))) &&
                  scalar(
                    labels.clip,
                    config.clip,
                    (c, clip) => ({ ...c, clip }),
                    "From 2 to 12. Arcs reaching this sphere are left open; a larger window shows more.",
                  )}
                {config.mode === "section" ? (
                  <>
                    {scalar(
                      labels.slice,
                      config.slice,
                      (c, slice) => ({ ...c, slice }),
                      descriptor.sliceHelp,
                    )}
                    {!descriptor.singleSlice && (
                      <div className="pair">
                        {count(
                          labels.count,
                          config.count,
                          1,
                          25,
                          (c, count) => ({
                            ...c,
                            count,
                          }),
                        )}
                        {scalar(
                          labels.spread,
                          config.spread,
                          (c, spread) => ({ ...c, spread }),
                          descriptor.spreadHelp,
                        )}
                      </div>
                    )}
                    {curved && (
                      <Field
                        label="Selected section"
                        help={tiered(
                          "Which section is drawn stronger, counted in slice order.",
                          "It stays the same through the passage and in exports.",
                        )}
                      >
                        <input
                          type="number"
                          min="1"
                          max={config.count}
                          step="1"
                          value={
                            Math.min(
                              layers.selectedSection ?? 0,
                              config.count - 1,
                            ) + 1
                          }
                          onChange={(e) => {
                            const n = Number(e.target.value);
                            if (
                              !Number.isInteger(n) ||
                              n < 1 ||
                              n > config.count
                            )
                              return;
                            controller.current?.abort();
                            setLayers((l) => ({
                              ...l,
                              selectedSection: n - 1,
                            }));
                          }}
                        />
                      </Field>
                    )}
                  </>
                ) : (
                  !numericStudy && (
                    <>
                      {count(labels.grid, config.grid, 0, 12, (c, grid) => ({
                        ...c,
                        grid,
                      }))}
                      {config.mode === "stereo" &&
                        count(
                          labels.arcSamples,
                          config.samples,
                          8,
                          256,
                          (c, samples) => ({ ...c, samples }),
                        )}
                    </>
                  )
                )}
                <div className="layer-grid">
                  {(
                    descriptor.layerOptions?.(config) ??
                    (["edges", "guides", "faces"] as const)
                      .filter(
                        (k) =>
                          k === "edges" ||
                          (k === "faces"
                            ? !curved &&
                              config.mode === "section" &&
                              config.count === 1
                            : config.mode !== "section"),
                      )
                      .map((k) => ({
                        key: k,
                        label: {
                          edges: "Edges & section contours",
                          guides: "Face lattice",
                          faces: "Translucent section faces",
                        }[k],
                      }))
                  ).map(({ key: k, label }) => (
                    <label className="check" key={k}>
                      <input
                        type="checkbox"
                        checked={!!layers[k]}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          controller.current?.abort();
                          setLayers((l) => ({ ...l, [k]: checked }));
                        }}
                      />
                      {label}
                    </label>
                  ))}
                </div>
                <LineWeightField
                  value={layers.weight ?? "regular"}
                  onChange={(weight) => {
                    controller.current?.abort();
                    // Regular is the drawing without a weight, as before.
                    setLayers(({ weight: _, ...l }) =>
                      weight === "regular" ? l : { ...l, weight },
                    );
                  }}
                />
              </section>
            </FieldErrorContext.Provider>
            {failure && !claimedHere && <StudyError message={failure} />}
            <AnimationPanel
              {...{
                config,
                layout,
                motion,
                repeat,
                pace,
                preview,
                playing,
                exporting,
              }}
              duration={timelineDuration}
              complete={!exporting && complete}
              checking={checking !== null}
              waitNote={
                frameCost >= 1
                  ? `Each frame of this study took about ${formatNumber(frameCost, 2)} s to compute here, so playback draws one every few seconds.`
                  : undefined
              }
              phraseEditor={
                phraseMode && phraseDraft ? (
                  <TesseractPhraseEditor
                    config={config}
                    phrase={phraseDraft}
                    problem={phraseProblem}
                    onChange={(change) => {
                      // Any edit returns to the study.
                      resetMotion();
                      setPhraseProblem(undefined);
                      setPhrase((previous) => change(previous ?? phraseDraft));
                    }}
                    drawn={(pane) => (pane === "view" ? view : diagramView)}
                    onShow={(pane, shown) => {
                      resetMotion();
                      setSpinning(false);
                      if (pane === "view") setView(shown);
                      else setDiagramView(shown);
                    }}
                  />
                ) : undefined
              }
              phraseStage={
                phraseState && session
                  ? [
                      phraseState.phase,
                      ...phraseRanges(session.compiled).map(
                        (range, k) =>
                          `${session.compiled.labels[k]} = ${liveReadout(phraseState.values[k], range)}`,
                      ),
                    ].join(" · ")
                  : undefined
              }
              camera={camera}
              onCamera={(c) => {
                resetMotion();
                setCamera(c);
              }}
              flightEditor={
                flying ? (
                  <TesseractFlightEditor
                    config={config}
                    path={path}
                    loop={cyclic}
                    onChange={(change) => {
                      // Any edit returns to the study.
                      resetMotion();
                      setPath(change);
                    }}
                    drawn={() => ({ view, diagramView })}
                    onShow={(key) => {
                      resetMotion();
                      setSpinning(false);
                      const { yaw, pitch, zoom, panX, panY } = key;
                      setView({ yaw, pitch, zoom, panX, panY });
                      if (key.companion) setDiagramView({ ...key.companion });
                    }}
                  />
                ) : undefined
              }
              flightStage={
                flightState ? pathLeg(path, motionProgress) : undefined
              }
              // Export renders frames apart from the live preview, whose
              // progress would otherwise resample the drawing on every frame.
              progress={exporting ? exportProgress : progress}
              error={exportError || loopError}
              disabled={!ready || !!error || !!scalarError || scalarBusy}
              onMotion={(m) => {
                resetMotion();
                setMotion(m);
              }}
              onDuration={(n) => {
                stop();
                setDuration(n);
              }}
              onRepeat={(r) => {
                stop();
                setLoopError("");
                setRepeat(r);
              }}
              onPace={(n) => {
                stop();
                setPace(n);
              }}
              onPause={stop}
              onStop={exporting ? stop : resetMotion}
              onSeek={editTimeline}
              onPlay={() => void play()}
              onExport={(options) => void save(options)}
            />
            <AboutSite />
          </aside>
        </ScalarStatus.Provider>
        <article>
          <div className="plot-heading">
            <div>
              <div className="eyebrow">
                FOUR DIMENSIONS /{" "}
                {config.mode === "paired"
                  ? (descriptor.pairedEyebrow ?? "TWO LINKED VIEWS")
                  : config.mode === "diagram"
                    ? "A COORDINATE DIAGRAM"
                    : config.mode === "section" || config.mode === "reference"
                      ? "A CROSS-SECTION"
                      : "A PROJECTION"}
              </div>
              <h1>
                {preset === null
                  ? modeLabel(config.object, config.mode)
                  : tesseractPresets[preset].name}
              </h1>
            </div>
            <div className="view-buttons">
              <button
                className="fit"
                aria-pressed={spinning}
                disabled={held || !!exporting || descriptor.flat?.(config)}
                onClick={() => setSpinning((s) => !s)}
              >
                {spinning ? "Pause rotation" : "Rotate view"}
              </button>
              <button
                className="fit"
                disabled={held || !!exporting}
                onClick={() => {
                  setSpinning(false);
                  setView({ ...(home?.view ?? initialView) });
                  setDiagramView({ ...(home?.diagramView ?? initialView) });
                  pairedShadow.current = null;
                }}
              >
                Reset view
              </button>
            </div>
          </div>
          <div
            className="plot-wrap tesseract-stage"
            ref={stage}
            aria-busy={busy || lagging}
            data-config={frame ? JSON.stringify(frame.config) : undefined}
            // An example's own cameras, part of its thumbnail fingerprint.
            data-opening={
              preset !== null &&
              (tesseractPresets[preset].view ||
                tesseractPresets[preset].diagramView)
                ? JSON.stringify({
                    view: tesseractPresets[preset].view,
                    diagramView: tesseractPresets[preset].diagramView,
                  })
                : undefined
            }
            data-progress={preview ? motionProgress : progress}
            data-time={preview ? progress : undefined}
          >
            {frame?.result.companion && (
              <div className="paired-view-labels" data-layout={liveLayout}>
                {paneCaptions(frame.config.object, liveLayout).map(
                  (caption, index) => (
                    <span key={index}>{caption}</span>
                  ),
                )}
              </div>
            )}
            <div
              className={`tesseract-canvas-wrap ${liveLayout ? "paired-canvas" : ""}`}
              data-layout={liveLayout}
            >
              {frame && (
                <StudyPlot
                  result={frame.result}
                  config={frame.config}
                  view={shownView}
                  diagramView={shownDiagramView}
                  home={home?.view}
                  diagramHome={home?.diagramView}
                  {...{ layers, dark, scheme }}
                  layout={liveLayout}
                  onSelect={
                    selection?.visible(frame.config) ? select : undefined
                  }
                  onStep={selection?.visible(frame.config) ? step : undefined}
                  onDiagramView={(v) => {
                    if (held || exporting) return;
                    controller.current?.abort();
                    setDiagramView(v);
                  }}
                  onView={(v) => {
                    if (held || exporting) return;
                    controller.current?.abort();
                    setView(v);
                  }}
                />
              )}
              {!frame && (
                <div className="loading">
                  {failure
                    ? "Check the study definition to begin."
                    : "Opening the fourth dimension…"}
                </div>
              )}
              {frame && failure && (
                <span className="stale-study">Previous valid study</span>
              )}
              {busy && frame && <span className="computing">Computing…</span>}
              {checking !== null && (
                <span className="computing" data-checking={checking}>
                  Checking that the loop closes · {formatCount(checking)} s
                </span>
              )}
              {playing && stalled !== null && (
                <span className="computing" data-waiting={stalled}>
                  Computing the next frame · {formatCount(stalled)} s
                </span>
              )}
            </div>
            <div
              className={`plot-meta ${indexed ? "section-meta" : descriptor.legend === "threads" ? "thread-meta" : ""}`}
            >
              <div className="tesseract-legend">
                <LegendEntries
                  entries={[
                    ...(indexed
                      ? // The section key reports every section, an empty
                        // one too, while the layer that draws them is on.
                        (frame?.result.sections ?? []).map((s, i) => {
                          const [number, level, suffix] =
                            descriptor.sectionKey!(s, i, sectionLevels[i]);
                          return {
                            key: s.id,
                            shown: layers.edges,
                            attributes: { "data-section": s.id },
                            content: (
                              <>
                                <i
                                  style={{
                                    background: sectionInk(i, dark, scheme),
                                  }}
                                />
                                <span className="section-number">{number}</span>
                                <span className="section-level">{level}</span>
                                <span className="section-stroke">{suffix}</span>
                              </>
                            ),
                          };
                        })
                      : (
                          (typeof drawnDescriptor.legendItems === "function"
                            ? drawnDescriptor.legendItems(
                                frame?.config ?? config,
                              )
                            : drawnDescriptor.legendItems) ??
                          inks(dark, scheme).map((_, i): LegendItem => ({
                            label: ["x", "y", "z", "w"][i],
                            family: i,
                          }))
                        ).map(
                          ({ label, family, roles, ink, swatch, shown }) => ({
                            key: label,
                            shown: shown
                              ? !frame || shown(frame.result, layers)
                              : !drawn ||
                                drawn.some(
                                  (ink) =>
                                    ink.family === family &&
                                    (!roles ||
                                      roles.some((role) => role === ink.role)),
                                ),
                            content: (
                              <>
                                <i
                                  style={{
                                    background: swatch
                                      ? `var(--${swatch}-ink)`
                                      : ink === undefined
                                        ? inks(dark, scheme)[family]
                                        : sectionInk(ink, dark, scheme),
                                  }}
                                />
                                {label}
                              </>
                            ),
                          }),
                        )),
                    ...(movingLegend
                      ? [
                          {
                            key: movingLegend,
                            shown: layers.edges,
                            content: (
                              <>
                                <i
                                  style={{
                                    background: movingInk(dark, scheme),
                                  }}
                                />
                                {movingLegend}
                              </>
                            ),
                          },
                        ]
                      : []),
                  ]}
                />
              </div>
              <span>
                {descriptor.viewingHelp?.(config) ??
                  "Orthographic · drag to orbit · shift-drag or two fingers to pan · scroll or pinch to zoom · keys: arrows, + / −, Home"}
              </span>
            </div>
          </div>
          {frame && !descriptor.flat?.(config) && (
            <Orientation
              basis={turntableBasis(view.yaw, view.pitch)}
              dark={dark}
              disabled={held || !!exporting}
              onTurn={(name) => {
                if (held || exporting) return;
                controller.current?.abort();
                setSpinning(false);
                setView((v) => turnTo(v, name));
                const companionMode =
                  config.mode === "paired" && descriptor.pairedModes?.[1];
                if (
                  companionMode &&
                  !descriptor.flat?.({ ...config, mode: companionMode })
                )
                  setDiagramView((v) => turnTo(v, name));
              }}
            />
          )}
          {!narrow && explanation}
        </article>
        {narrow && <div className="behind">{explanation}</div>}
      </NotebookMain>
    </div>
  );
}
