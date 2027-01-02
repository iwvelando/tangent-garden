import { readout as formatNumber, count as formatCount } from "./number-format";
import { focusPlayWhenReady } from "./atlas-dialog";
import { Icon, type IconName } from "./icons";
import { LoomContext, type LoomEntry } from "./loom/Context";
import { GardenContext, type GardenEntry } from "./garden/Context";
import { presetGarden } from "./garden/model";
import { LaceContext, type LaceEntry } from "./lace/Context";
import { defaultLace, presetLace, studyLoop } from "./lace/model";
import { drawnMotif } from "./lace/motifs";
import { ShortenContext, type ShortenEntry } from "./shorten/Context";
import {
  SpaceThreeBodyContext,
  ThreeBodyContext,
  type SpaceThreeBodyEntry,
  type ThreeBodyEntry,
} from "./threebody/Context";
import { PathWorkshopContext, type PathWorkshopEntry } from "./paths/Context";
import {
  ZoetropeContext,
  ZoetropeWorkshopContext,
  type ZoetropeEntry,
  type ZoetropeWorkshopEntry,
} from "./zoetrope/Context";
import {
  SectionWorkshopContext,
  type SectionWorkshopEntry,
} from "./sections/Context";
import {
  SurfaceWorkshopContext,
  type SurfaceWorkshopEntry,
} from "./surfaces/Context";
import {
  ReliefWorkshopContext,
  type ReliefWorkshopEntry,
} from "./relief/Context";
import { openingFor, studyRelief, type ReliefPhysical } from "./relief/model";
import { reliefFormats } from "./relief/formats";
import { reliefPresets } from "./relief/examples";
import { presetThreeBody } from "./threebody/model";
import { EscapeContext, type EscapeEntry } from "./escape/Context";
import { presetEscape } from "./escape/study";
import { NewtonContext, type NewtonEntry } from "./newton/Context";
import { presetNewton } from "./newton/study";
import { RecursiveContext, type RecursiveEntry } from "./recursive/Context";
import {
  RecursiveSolidContext,
  RecursiveWorkshopContext,
  type RecursiveSolidEntry,
  type RecursiveWorkshopEntry,
} from "./recursive-solid/Context";
import {
  OloidContext,
  OloidWorkshopContext,
  type OloidEntry,
  type OloidWorkshopEntry,
} from "./oloid/Context";
import { presetRecursive } from "./recursive/model";
import { defaultShorten, presetShorten, studyLoopTerms } from "./shorten/model";
import { curveLoom, presetLoom, supportedSource } from "./loom/model";

import { EngravingProgressBar } from "./EngravingProgress";
import { FamilyPanel, usePlanarFamily } from "./FamilyPanel";
import { defaultFamilyAnimation } from "./family-motion";
import { familyTargets, type FamilySettings } from "./planar-family";
import { MemberStepper } from "./MemberStepper";
import {
  planarEngravingConstruction,
  planarEngravingError,
} from "./planar-engraving";
import { StudyExplanation } from "./StudyExplanation";
import {
  NotebookContext,
  NotebookMode,
  type FocusRequest,
} from "./NotebookMode";
import { AnimationButton } from "./AnimationButton";
import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type ComponentProps,
} from "react";
import { createRoot } from "react-dom/client";
import { presets } from "./presets";
import { FourierFitPreview } from "./FourierFitPreview";
import { FourierFitContext, type FourierFitRequest } from "./FourierFitContext";
import type { DrawnLoop } from "./tesseract/App";
import {
  HarmonicFitContext,
  type HarmonicFitEntry,
} from "./spatial/HarmonicFitContext";
import { fitEntryHelp, fittedStudy } from "./fourier-fit";
import { AtlasPreview } from "./AtlasPreview";
import {
  AtlasContext,
  type AtlasRequest,
  type SpatialAtlasRequest,
  type TesseractAtlasRequest,
} from "./AtlasContext";
import { atlasBudget, atlasEntryHelp, atlasFacts } from "./atlas";
import { useQuietFocus } from "./quiet-focus";
import { JourneyPreview } from "./JourneyPreview";
import { OverlayJourneyPreview } from "./OverlayJourneyPreview";
import {
  JourneyContext,
  useJourneyEntry,
  type JourneyRequest,
} from "./JourneyContext";
import type { AdoptedJourney, JourneyAdoption } from "./journeys";
import { getIn, setIn } from "./config-path";
import { ExampleGallery } from "./ExampleGallery";
import {
  defaultDisk,
  defaultDiskMix,
  diskLimits,
  diskMixMotions,
  diskMixNote,
  diskNote,
} from "./disk-mode";
import {
  gardenExamples,
  laceExamples,
  shortenExamples,
  threeBodyExamples,
  escapeExamples,
  newtonExamples,
  recursiveExamples,
  reliefExamples,
  loomExamples,
  planarExamples,
  planarThumbnail,
} from "./examples";
import { Plot, legendGeometry, type Layers } from "./Plot";
import { PlanarLayers } from "./planar-layers";
import { LegendEntries } from "./Legend";
import { PhraseCaption } from "./PhraseCaption";
import { LineWeightField } from "./LineWeightField";
import { RefineBetweenSamples } from "./RefineBetweenSamples";
import { StopAtCaustic } from "./StopAtCaustic";
import { PlanarProbePanel } from "./PlanarProbePanel";
import {
  parameterAt,
  probeBetween,
  probeSample,
  probeSupported,
  sampleProbe,
  type HeldProbe,
  type PlanarProbe,
} from "./planar-probe";
import { frameHelp, refineBudget, refineDepth, viewHelp } from "./refinement";
import type { LineWeight } from "./line-weight";
import {
  isHarmonic,
  maxTerms,
  maxPursuers,
  maxSeeds,
  ownsShape,
  usesPole,
  inputAllowed,
  studyName,
  type Bounds,
  type Config,
  type Frame,
  type ConstructionInput,
  type Kind,
  type PoleKind,
  type AttractorMap,
  type DiskMode,
  type DiskMix,
  type Roll,
  type Vec,
  type ViewRect,
  refinesBetweenSamples,
} from "./types";
import { EngineClient, EngineError } from "./engine-client";
import { fieldLabel } from "./planar-fields";
import { useTheme } from "./useTheme";
import { AnimationPanel } from "./AnimationPanel";
import { AppHeader } from "./AppHeader";
import { AboutSite } from "./AboutSite";
import { NotebookMain } from "./MobileNotebookNav";
import { revealDrawing } from "./revealDrawing";
import { ExportImageMenu } from "./ExportImageMenu";
import { LinkNotice, ShareLink } from "./ShareLink";
import {
  LinkError,
  linkToken,
  readStudyLink,
  type SharedStudy,
} from "./study-link";
import {
  defaultAnimation,
  planarStudy,
  presetStudy,
  type PlanarAnimation,
  type PlanarStudy,
  type PlotCamera,
} from "./planar-link";
import {
  CheckSetting,
  Field,
  HelpToggle,
  HelpText,
  useHelp,
  FieldErrorContext,
  StudyError,
  type FieldErrorTarget,
} from "./Field";
import { tiered, type Help } from "./help";
import {
  ScalarInput,
  ScalarStatus,
  type ScalarDraft,
  type ScalarState,
} from "./ScalarInput";
import {
  defaultRectangle,
  rectangleNote,
  type RectangleMode,
} from "./rectangle-mode";
import { closureKey, closureNote, nextTerm, periodText } from "./harmonic";
import { captureNote, nextPursuer, regularPolygon } from "./pursuit";
import { endNote, nextSeed } from "./flow";
import { closedLevels, contourNote } from "./contour";
import { EventStrip } from "./EventStrip";
import { eventFor, type EventState } from "./event-story";
import {
  atLevel,
  describeClass,
  planarBracket,
  planarStories,
  planarStoryContext,
  planarStoryNote,
  type PlanarStoryId,
} from "./planar-story";
import {
  PlanarEventPreviews,
  previewPage,
  type PlanarPreview,
  type PlanarPreviewIntent,
  type PlanarPreviewSlots,
} from "./planar-event-previews";
import { plotPalette } from "./palette";
import { attractorNote, mapDefaults, mapFormulas, mapNames } from "./attractor";
import { pursuerLabels, seedLabels, termLabels } from "./animation";
import { useDisclosure } from "./useDisclosure";
import { useMediaQuery } from "./useMediaQuery";
import type { AnimationView, Viewport } from "./animation";
import "./style.css";

const descriptions: Record<
  Kind,
  { title: string; description: string; formula: string }
> = {
  evolute: {
    title: "The envelope of normals",
    description:
      "Each normal meets its neighbors at a center of curvature. Together, those centers trace the evolute.",
    formula: "E(t) = r(t) + |r′(t)|² J r′(t) / det(r′(t), r″(t))",
  },
  involute: {
    title: "A curve, unwound",
    description:
      "Imagine unwinding a taut string from a curve. Its free end draws the involute; each line is a length of that string.",
    formula: "I(t) = r(t) − (s(t) + c) T(t)",
  },
  catacaustic: {
    title: "The envelope of reflected light",
    description:
      "A family of reflected rays gathers into a curve. Dashed extensions reveal the places where rays appear to meet behind the surface.",
    formula: "C(t) = r(t) − det(d, r′) / det(d, d′) · d",
  },
  diacaustic: {
    title: "The envelope of refracted light",
    description:
      "Light bends as it crosses a curve between two media. The envelope of transmitted rays is the diacaustic.",
    formula: "n₁ sin θ₁ = n₂ sin θ₂",
  },
  pedal: {
    title: "The feet of the tangents",
    description:
      "Drop a perpendicular from a fixed point, the pole, onto each tangent line. The feet of those perpendiculars trace the pedal curve. The two segments meet at a right angle.",
    formula: "H(t) = r(t) + ((P − r(t)) · T(t)) T(t)",
  },
  contrapedal: {
    title: "The feet of the normals",
    description:
      "Drop a perpendicular from the pole onto each normal line instead. The feet trace the contrapedal, which is also the pedal of the evolute. The two segments meet at a right angle.",
    formula: "K(t) = r(t) + ((P − r(t)) · N(t)) N(t)",
  },
  orthotomic: {
    title: "The pole, reflected",
    description:
      "Reflect the pole across each tangent line: continue past the pedal foot by the same distance. The reflections trace the orthotomic, twice the pedal as seen from the pole. Dashed segments show the reflected half.",
    formula: "Q(t) = 2H(t) − P",
  },
  offset: {
    title: "The curve, carried along its normals",
    description:
      "Move every point the same signed distance along its normal; positive distances go to the left of travel. Where the distance reaches the radius of curvature, the offset folds back in a cusp that lies on the evolute.",
    formula: "O(t) = r(t) + d N(t)",
  },
  rolling: {
    title: "A circle, rolled along the curve",
    description:
      "A circle rolls along the curve without slipping, touching it on one side. A point fixed to the circle traces a roulette. The contact is momentarily at rest, so each line from the contact to the tracing point is normal to the roulette.",
    formula: "P(t) = r + σρN + ℓ · rot(ψ − σs/ρ)(−σN)",
  },
  envelope: {
    title: "The envelope of turning lines",
    description:
      "Through each point of the curve passes a line, turned to the direction angle θ(t). Neighboring lines cross ever closer together; the curve they all touch is their envelope.",
    formula: "E = r + λu,  det(r′ + λu′, u) = 0",
  },
  inversion: {
    title: "Inversion in a circle",
    description:
      "Carry each point along its ray from the center O until the product of the two distances is R². Points inside the circle go outside, the circle itself stays put, and lines and circles become lines or circles. Where the curve passes through O its image runs off to infinity; where the curve runs off to infinity its image passes through O. Inversion reverses the sense of turning.",
    formula: "I(p) = O + R² (p − O) / |p − O|²",
  },
};
// Chords share the envelope tab but explain their two endpoints.
const chordDescription = {
  title: "The envelope of chords",
  description:
    "Join each point of the curve to a second point moving with the same t. Neighboring chords cross ever closer together; the curve they all touch is their envelope. Dashed parts lie on the chords' extensions, beyond the segments.",
  formula: "E = r + λ(q − r),  det(r′ + λu′, u) = 0",
};
// Circles share the envelope tab but explain their two branches.
const circleDescription = {
  title: "The envelope of moving circles",
  description:
    "Center a circle of radius R(t) on each point of the curve. Neighboring circles cross ever closer together, touching their envelope on either side of travel. The branches meet where the radius changes as fast as the center moves, and vanish where it changes faster: there each circle nests inside its neighbors.",
  formula: "E = c + R(−kT ± √(1−k²) N),  k = R′/|c′|",
};
// A rolling curve shares the rolling tab but explains contact matching.
const rollingCurveDescription = {
  title: "A curve, rolled along the curve",
  description:
    "A second curve rolls along the first without slipping: equal arc lengths are laid against each other, and the two stay tangent at the contact. A point fixed to the rolling curve traces a roulette. The contact is momentarily at rest, so each line from it to the tracing point is normal to the roulette.",
  formula: "P = r + rot(θ)(Q − m(u)),  arc m(u₀→u) = s",
};
// A stack of offsets shares the offset tab but explains the family.
const stackDescription = {
  title: "A stack of parallel curves",
  description:
    "Offset the curve by evenly spaced signed distances along its normals. Each normal segment crosses the whole stack at a right angle. Circles centered on the curve touch the offsets at their radius: the offsets ±R are the envelope of those circles.",
  formula: "Oₖ(t) = r(t) + dₖ N(t)",
};
// An implicit curve replaces the construction altogether.
const implicitDescription = {
  title: "A level set and its gradient",
  description:
    "Sample F on a grid and mark where it lies above or below the level c. The curve F = c runs between them, through every cell whose corners disagree; each crossing is then found exactly and the pieces refined onto the curve. Where F has a saddle the pieces split or join as c passes it. The gradient of F is normal to the curve, pointing toward larger values.",
  formula: "F(x, y) = c,  ∇F ⟂ curve",
};
// The planar event strip's help (EventStrip.tsx).
const planarEventHelp = tiered(
  "Each state is the study at one level; choose one to draw it.",
  "Before and after are regular levels, where the analysis says what the curve is and the trace is compared with it; the event is singular. Previews draw the curve alone, at the study's window, grid and theme. Choosing changes only the level.",
);
const planarEventsHelp = tiered(
  "Choose an event to preview its three states, then a state to draw the study at that level.",
  "Before and after are regular levels, where the analysis says what the curve is and the trace is compared with it; each event is singular. A level between two events is one's after and the next one's before. Previews draw the curve alone. Choosing changes only the level.",
);
// So does an iterated map, whose formula depends on the map.
const attractorDescription = (map: AttractorMap) => ({
  title: "The visit density of an iterated map",
  description:
    "An iterated map sends each point to the next. From the start, the first iterates are discarded and the rest counted in the cells of a grid; each cell is shaded by the logarithm of its visits. The iterates are separate points, never joined into a curve. Coefficients that give a strange attractor are found by trying, and a picture like this does not prove the orbit is chaotic.",
  formula: mapFormulas[map],
});
// One tab per family; the pole constructions share a tab and a selector.
const tabs = [
  "evolute",
  "involute",
  "catacaustic",
  "diacaustic",
  "pedal",
  "offset",
  "rolling",
  "envelope",
  "inversion",
] as const satisfies (Kind & IconName)[];
const inputOptions: Record<ConstructionInput, string> = {
  curve: "The curve itself",
  evolute: "Its evolute",
  pedal: "Its pedal",
  contrapedal: "Its contrapedal",
  orthotomic: "Its orthotomic",
  offset: "Its offset",
};
const poleOptions: Record<PoleKind, { label: string; note: string }> = {
  pedal: {
    label: "Pedal · tangent foot",
    note: "Project this point onto each tangent.",
  },
  contrapedal: {
    label: "Contrapedal · normal foot",
    note: "Project this point onto each normal.",
  },
  orthotomic: {
    label: "Orthotomic · reflected pole",
    note: "Reflect this point across each tangent.",
  },
};
// Numeric parameters addressed by their path in the configuration. An unset
// optional value, such as a polar source radius before first use, reads as 0.
// The notebook opens on its first example.
// Capture a family's opening camera once. Fit view then resets it normally;
// the source drawing keeps its own camera while this composition is mounted.
function FamilyDrawing(props: ComponentProps<typeof Plot>) {
  const initialCamera = useRef(props.initialCamera);
  return <Plot {...props} initialCamera={initialCamera.current} />;
}
const opening = presetStudy(0);
function App({
  active,
  shared,
  adoption,
  sourceSnapshot,
}: {
  active: boolean;
  shared?: SharedStudy;
  adoption?: AdoptedJourney;
  sourceSnapshot?: { current: () => PlanarStudy };
}) {
  const loomOwner = useContext(LoomContext);
  const gardenOwner = useContext(GardenContext);
  const laceOwner = useContext(LaceContext);
  const shortenOwner = useContext(ShortenContext);
  const threeBodyOwner = useContext(ThreeBodyContext);
  const escapeOwner = useContext(EscapeContext);
  const newtonOwner = useContext(NewtonContext);
  const recursiveOwner = useContext(RecursiveContext);
  const loomHelp = useHelp();
  // An entry waiting for the study's inputs to settle: the study's own curve
  // from the loom button, or an authored family from the gallery.
  const [loomWaiting, setLoomWaiting] = useState<{
    via: "keyboard" | "pointer";
    preset?: number;
    restoreFocus?: (via: "keyboard" | "pointer") => void;
  } | null>(null);
  const [loomNotice, setLoomNotice] = useState("");
  const loomEntry = useRef<HTMLDivElement>(null),
    loomButton = useRef<HTMLButtonElement>(null),
    loomQuiet = useQuietFocus(loomEntry);
  const fitOwner = useContext(FourierFitContext);
  const [fitWaiting, setFitWaiting] = useState<"keyboard" | "pointer" | null>(
    null,
  );
  const [fitNotice, setFitNotice] = useState("");
  const fitEntry = useRef<HTMLDivElement>(null);
  const fitButton = useRef<HTMLButtonElement>(null);
  const fitQuiet = useQuietFocus(fitEntry);
  const fitHelp = useHelp();
  const atlasOwner = useContext(AtlasContext);
  const excursionActive = useContext(JourneyContext).active;
  const [atlasWaiting, setAtlasWaiting] = useState<
    "keyboard" | "pointer" | null
  >(null);
  const [atlasNotice, setAtlasNotice] = useState("");
  const atlasEntry = useRef<HTMLDivElement>(null);
  const atlasButton = useRef<HTMLButtonElement>(null);
  const atlasQuiet = useQuietFocus(atlasEntry);
  const atlasHelp = useHelp();
  // Make physical's settings for the study's curves, kept with the study
  // once the workshop has opened; a link carries them.
  const reliefOwner = useContext(ReliefWorkshopContext);
  const [physical, setPhysical] = useState<ReliefPhysical | undefined>();
  const physicalEntry = useRef<HTMLButtonElement>(null),
    physicalWrap = useRef<HTMLSpanElement>(null),
    physicalQuiet = useQuietFocus(physicalWrap);
  const [family, setFamily] = useState<FamilySettings | undefined>(
    opening.family,
  );
  const [config, setConfig] = useState<Config>(opening.config);
  const [preset, setPreset] = useState("0");
  // The planar event the study opened as (planar-story.ts), kept until a
  // whole study replaces it; the event its strip shows, transient view
  // state never in a link, decided by the level when a study opens; and a
  // count of states chosen, which ends playback even when the study
  // already stands at the chosen level.
  const [story, setStory] = useState<PlanarStoryId | undefined>(opening.story);
  const [shownEvent, setShownEvent] = useState<number | undefined>(undefined);
  const [eventSelection, setEventSelection] = useState(0);
  const storyEvent = useMemo(
    () => planarStoryContext(config, story, shownEvent),
    [config, story, shownEvent],
  );
  const eventStory = storyEvent?.eligible ? storyEvent.story : null;
  // Remembers the pole construction while another tab is selected.
  const [poleKind, setPoleKind] = useState<PoleKind>(opening.poleKind);
  const [frame, setFrame] = useState<Frame | null>(null);
  const [bounds, setBounds] = useState<Bounds>(opening.bounds);
  const [animation, setAnimation] = useState<AnimationView | null>(null);
  const [animationRunning, setAnimationRunning] = useState(false);
  // The engine's error, and the configuration path of the field it names.
  const [computeError, setError] = useState<{
    message: string;
    field?: string;
  }>({ message: "" });
  // The field showing the failure under its control, if any, and the name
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
  const [settledKey, setSettledKey] = useState("");
  // The probe asks Go for the base curve's diagnostics (planar-probe.ts).
  const [probe, setProbe] = useState<PlanarProbe>(opening.probe);
  const probing = probe.enabled && probeSupported(config);
  // A study refined to its view is refined to what the drawing shows while
  // it is zoomed in, once the camera has rested for a moment; until then
  // the drawing is busy, so nothing exports the coarser curve.
  const refineView =
    refinesBetweenSamples(config.curve.format) &&
    !!config.adaptive &&
    !!config.adaptiveView;
  const [focus, setFocus] = useState<ViewRect | null>(null);
  const [focusPending, setFocusPending] = useState(false);
  const focusTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const onFocus = useCallback((next: ViewRect | null) => {
    clearTimeout(focusTimer.current);
    const settle = () => {
      setFocus((previous) =>
        JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
      );
      setFocusPending(false);
    };
    if (!next) settle();
    else {
      setFocusPending(true);
      focusTimer.current = setTimeout(settle, 200);
    }
  }, []);
  useEffect(() => () => clearTimeout(focusTimer.current), []);
  const view = refineView ? focus : null;
  const viewRef = useRef(view);
  viewRef.current = view;
  const requestKey = JSON.stringify([config, bounds, probing, view]);
  // Derive readiness from the exact inputs, so neither export nor animation can
  // briefly consume the previous frame before the debounce effect runs.
  // Fields whose constant expressions Go is still evaluating, or rejected.
  const [scalars, setScalars] = useState<Record<string, ScalarState>>({});
  const scalarStates = Object.values(scalars);
  const scalarError = scalarStates.find((s) => s.error);
  // An active family suspends the ordinary computation, so only its fields'
  // evaluations decide readiness and errors; its members report their own.
  const busy =
    (!family?.enabled &&
      (settledKey !== requestKey || (refineView && focusPending))) ||
    scalarStates.some((s) => s.pending);
  const error = busy
    ? ""
    : scalarError
      ? `${scalarError.name}: ${scalarError.error}`
      : family?.enabled
        ? ""
        : computeError.message;
  const theme = useTheme();
  const { dark, preference, scheme } = theme;
  const [reset, setReset] = useState(0);
  const [refit, setRefit] = useState(0);
  const [length, setLength] = useState(opening.length);
  const [stopAtCaustic, setStopAtCaustic] = useState(opening.stop);
  const [layers, setLayers] = useState<Layers>(opening.layers);
  const [weight, setWeight] = useState<LineWeight>(opening.weight);
  const narrow = useMediaQuery("(max-width: 700px)");
  const expressions = useDisclosure("expressions");
  const indices = useDisclosure("indices");
  const diagnostics = useDisclosure("diagnostics");
  const refinable = refinesBetweenSamples(config.curve.format);
  const samplesBrief =
    "Whole numbers from 64 to 32,768. More samples draw the curve more finely but take longer.";
  // Admission by work (engine/work.go): the error names the most samples
  // a costly study admits, and refinement stops when its work runs out.
  const samplesHelp = refinable
    ? tiered(
        samplesBrief,
        `Between samples, an interval is halved up to ${refineDepth} times where the curve strays from its chord, adding at most ${formatCount(refineBudget)} points per curve, derived curves included; construction lines and circles stay on the even samples. A feature narrower than a sample can still be missed. Costly studies admit fewer samples, named in the error, and may refine less.`,
      )
    : tiered(
        samplesBrief,
        "Costly studies admit fewer: an integrated curve under a derived input or a caustic evaluates the curve many times per sample. The error names the most allowed.",
      );
  const client = useRef<EngineClient | null>(null);
  const scalarJobs = useRef(new Set<Promise<void>>());
  const scalarGeneration = useRef(0);
  const implicitScalarDrafts = useRef(new Map<string, ScalarDraft>());
  const scalarStatus = useMemo(
    () => ({
      client,
      generation: scalarGeneration,
      // Handlers that compute from other numeric fields wait for pending
      // evaluations, so they see the values just entered.
      track: (job: Promise<void>) => {
        scalarJobs.current.add(job);
        void job.finally(() => scalarJobs.current.delete(job));
      },
      resolved: () => Promise.allSettled([...scalarJobs.current]),
      report: (id: string, state: ScalarState | null) =>
        setScalars((previous) => {
          if (!state && !(id in previous)) return previous;
          const next = { ...previous };
          if (state) next[id] = state;
          else delete next[id];
          return next;
        }),
    }),
    [],
  );
  const manualView = useRef<Viewport | undefined>(undefined);
  const familyView = useRef<Viewport | undefined>(undefined);
  // Counts key views shown on the family drawing, which remounts at each.
  const [familyShown, setFamilyShown] = useState(0);
  const plotWrap = useRef<HTMLDivElement>(null);
  const revealPlot = () =>
    revealDrawing(plotWrap.current, document.getElementById("playback"));
  useEffect(() => {
    const engine = new EngineClient();
    client.current = engine;
    return () => engine.dispose();
  }, []);
  // While a story applies, the engine classifies the curve's level set for
  // the study, its previews and playback's frames, whose notes read it.
  useEffect(() => {
    client.current!.levelTopology = !!eventStory;
  }, [eventStory]);
  useEffect(() => {
    if (excursionActive || family?.enabled) return;
    let canceled = false;
    const timer = setTimeout(() => {
      client
        .current!.compute(config, bounds, {
          diagnostics: probing,
          ...(view && { view }),
          topology: !!eventStory,
        })
        .then((next) => {
          if (canceled) return;
          setFrame(next);
          setError({ message: "" });
          setSettledKey(requestKey);
        })
        .catch((reason) => {
          if (canceled) return;
          // The previous valid study stays in view, marked as such.
          setError({
            message: reason.message,
            field: reason instanceof EngineError ? reason.field : undefined,
          });
          setSettledKey(requestKey);
        });
    }, 120);
    return () => {
      canceled = true;
      clearTimeout(timer);
    };
  }, [
    config,
    bounds,
    probing,
    view,
    excursionActive,
    family?.enabled,
    !!eventStory,
  ]);
  // Between samples, Go places the probe at its own t over the drawn
  // study, apart from the study itself, so moving it redraws only the
  // probe. A point belongs to the frame and position it was asked for, and
  // the drawing is busy until it arrives (or the study refuses it). At most
  // one request is in flight: while it runs, moves only update the place
  // wanted, and its reply asks for the latest one, so a drag never queues
  // work behind it.
  const between = probing && probeBetween(config, probe);
  const [placed, setPlaced] = useState<{
    frame: Frame;
    position: number;
    at: HeldProbe | null;
  } | null>(null);
  const wanted = useRef<{ frame: Frame; position: number } | null>(null);
  const asking = useRef(false);
  function askForProbe() {
    const want = wanted.current;
    if (asking.current || !want || !client.current) return;
    asking.current = true;
    const { min, max } = want.frame.config.curve;
    client.current
      .probe(want.frame.config, { t: parameterAt(min, max, want.position) })
      // A study that fails is reported by its own computation.
      .then(
        (at): HeldProbe | null => at,
        () => null,
      )
      .then((at) => {
        asking.current = false;
        setPlaced({ ...want, at });
        const next = wanted.current;
        if (
          next &&
          (next.frame !== want.frame || next.position !== want.position)
        )
          askForProbe();
      });
  }
  useEffect(() => {
    wanted.current =
      between && frame?.result.diagnostics
        ? { frame, position: probe.position }
        : null;
    askForProbe();
  }, [between, frame, probe.position]);
  const current = placed?.frame === frame ? placed : null;
  const placing =
    between &&
    !!frame?.result.diagnostics &&
    current?.position !== probe.position;
  const heldProbe =
    !probing || !frame
      ? undefined
      : between
        ? (current?.at ?? undefined)
        : (sampleProbe(frame.result, probeSample(frame.result, probe) ?? 0) ??
          undefined);
  const shown = animation?.frame ?? frame;
  const result = shown?.result;
  // What the legend names: the drawn study's entries, each while its layer
  // draws something.
  // A level set and an iterated map have no parameter, so no construction
  // applies to them.
  const implicit = config.curve.format === "implicit";
  const attractor = config.curve.format === "attractor";
  const unparametrized = implicit || attractor;
  const optical =
    !unparametrized &&
    (config.kind === "catacaustic" || config.kind === "diacaustic");
  // Chords that are not extended have envelope points beyond the segments.
  const chords =
    !unparametrized &&
    config.kind === "envelope" &&
    config.envelope.mode === "chord" &&
    !config.envelope.extend;
  const info = implicit
    ? implicitDescription
    : attractor
      ? attractorDescription(config.curve.attractor.map)
      : config.kind === "offset" && config.stack.enabled
        ? stackDescription
        : config.kind === "rolling" && config.rolling.shape === "curve"
          ? rollingCurveDescription
          : config.kind === "envelope" && config.envelope.mode === "chord"
            ? chordDescription
            : config.kind === "envelope" && config.envelope.mode === "circle"
              ? circleDescription
              : descriptions[config.kind];
  // Changes apply to the latest configuration, never to this render's copy:
  // a constant expression resolved by Go can land between a state update and
  // the next render, and a stale copy would overwrite it.
  const update = (
    patch: Partial<Config> | ((c: Config) => Partial<Config>),
  ) => {
    setPreset("custom");
    setConfig((c) => ({
      ...c,
      ...(typeof patch === "function" ? patch(c) : patch),
    }));
  };
  const curve = (patch: Partial<Config["curve"]>) =>
    update((c) => ({ curve: { ...c.curve, ...patch } }));
  const number = (
    label: ReactNode,
    value: number,
    change: (n: number) => void,
    options: {
      step?: number | string;
      min?: number;
      max?: number;
      help?: Help;
      topic?: string;
    } = {},
  ) => (
    <Field label={label} help={options.help} topic={options.topic}>
      <input
        type="number"
        value={Number.isNaN(value) ? "" : value}
        step={options.step ?? "any"}
        min={options.min}
        max={options.max}
        onChange={(e) => change(e.target.valueAsNumber)}
      />
    </Field>
  );
  // A numeric parameter entered as a constant expression; see ScalarInput.
  // The value is applied to the latest configuration, since it arrives after
  // Go has evaluated the text.
  const scalar = (
    label: ReactNode,
    path: string[],
    options: {
      help?: Help;
      topic?: string;
      name?: string;
      retain?: boolean;
    } = {},
  ) => (
    <Field label={label} help={options.help} topic={options.topic}>
      <ScalarInput
        name={options.name ?? String(label)}
        retained={options.retain ? implicitScalarDrafts.current : undefined}
        value={getIn(config, path)}
        onChange={(value) => {
          setPreset("custom");
          setConfig((c) => setIn(c, path, value));
        }}
      />
    </Field>
  );
  const roll = config.curve.roulette;
  const rollTo = (patch: Partial<Config["curve"]["roulette"]>) =>
    update((c) => ({
      curve: { ...c.curve, roulette: { ...c.curve.roulette, ...patch } },
    }));
  // Closure comes from the engine and depends only on the roll and radii, so
  // the last result stays valid while other inputs recompute. Showing it
  // throughout keeps the note and button from reflowing the controls.
  const computed = frame?.config.curve.roulette;
  const closure =
    frame?.config.curve.format === "roulette" &&
    computed?.roll === roll.roll &&
    computed.radius === roll.radius &&
    (roll.roll === "line" || computed.fixedRadius === roll.fixedRadius)
      ? frame.result.roulette
      : undefined;
  const rouletteControls = (
    <>
      <Field label="Rolling">
        <select
          value={roll.roll}
          onChange={(e) => rollTo({ roll: e.target.value as Roll })}
        >
          <option value="inside">Inside a fixed circle · hypotrochoid</option>
          <option value="outside">Outside a fixed circle · epitrochoid</option>
          <option value="line">Along a line · trochoid</option>
        </select>
      </Field>
      <div className="pair">
        {roll.roll !== "line" &&
          scalar("Fixed radius R", ["curve", "roulette", "fixedRadius"])}
        {scalar("Rolling radius r", ["curve", "roulette", "radius"], {
          topic: "roulette radii",
          help: tiered(
            "Positive, at most 100,000.",
            "A circle rolling inside must be smaller than the fixed circle.",
          ),
        })}
      </div>
      <div className="pair">
        {scalar("Tracing distance d", ["curve", "roulette", "arm"], {
          topic: "tracing distance",
          help: tiered(
            "From the rolling center, 0–100,000.",
            "d = r traces the rim, with cusps; larger values give loops.",
          ),
        })}
        {scalar("Phase φ (radians)", ["curve", "roulette", "phase"], {
          topic: "roulette phase",
          help: tiered(
            "Turns the tracing arm counterclockwise, in radians.",
            "At t = 0, before turning, the arm points at the contact.",
          ),
        })}
      </div>
      <p className="note" data-testid="closure-note">
        {family?.enabled
          ? "Disable the engraving to inspect the source curve’s closure."
          : roll.roll === "line"
            ? "Along a line the trace repeats every turn of the circle, shifted by 2πr. It never closes."
            : !closure
              ? "Checking whether the trace closes…"
              : closure.turns > 0
                ? `R/r = ${closure.lobes}/${closure.turns}: the trace closes after ${closure.turns} ${closure.turns === 1 ? "turn" : "turns"} of the rolling center (t over ${2 * closure.turns}π), with ${closure.lobes} ${closure.lobes === 1 ? "arch" : "arches"}.`
                : "R/r is not a ratio of whole numbers with at most 200 turns, so the trace never closes exactly. It is not forced closed."}
      </p>
      {!family?.enabled && closure && closure.turns > 0 && (
        <button
          className="closure"
          type="button"
          onClick={() => {
            const span = `${2 * closure.turns}*pi`;
            setPreset("custom");
            setBounds({
              ...bounds,
              max: bounds.min.trim() === "0" ? span : `(${bounds.min})+${span}`,
            });
          }}
        >
          Trace one full period
        </button>
      )}
    </>
  );
  const harmonic = isHarmonic(config.curve.format);
  // Like a roulette's, a harmonic curve's closure note stays while inputs
  // that cannot change it recompute.
  const harmonicClosure =
    frame &&
    frame.config.curve.format === config.curve.format &&
    closureKey(frame.config.curve) === closureKey(config.curve)
      ? frame.result.harmonic
      : undefined;
  const periodButton = !family?.enabled &&
    harmonicClosure &&
    harmonicClosure.period > 0 && (
      <button
        className="closure"
        type="button"
        onClick={() => {
          const span = periodText(harmonicClosure.period).expression;
          setPreset("custom");
          setBounds({
            ...bounds,
            max: bounds.min.trim() === "0" ? span : `(${bounds.min})+${span}`,
          });
        }}
      >
        Trace one full period
      </button>
    );
  const harmonicNote = (
    <>
      <p className="note" data-testid="closure-note">
        {family?.enabled
          ? "Disable the engraving to inspect the source curve’s closure."
          : harmonicClosure
            ? closureNote(harmonicClosure)
            : "Checking whether the curve closes…"}
      </p>
      {periodButton}
    </>
  );
  const lissajous = ["curve", "lissajous"];
  const lissajousControls = (
    <>
      <div className="pair">
        {scalar("Amplitude A", [...lissajous, "amplitudeX"], {
          topic: "Lissajous amplitudes",
          help: "Half-widths, 0–100,000: x swings within ±A, y within ±B.",
        })}
        {scalar("Amplitude B", [...lissajous, "amplitudeY"])}
      </div>
      <div className="pair">
        {scalar("Frequency m", [...lissajous, "frequencyX"], {
          topic: "Lissajous frequencies",
          help: tiered(
            "Radians per unit t, within ±1,000.",
            "Whole numbers close after t spans 2π, other whole-number ratios eventually, and the rest never.",
          ),
        })}
        {scalar("Frequency n", [...lissajous, "frequencyY"])}
      </div>
      {scalar("Phase φ (radians)", [...lissajous, "phase"], {
        topic: "Lissajous phase",
        help: "Shifts x against y. With m = n, φ = π/2 draws an ellipse and φ = 0 a segment.",
      })}
      {harmonicNote}
    </>
  );
  const terms = config.curve.terms;
  // Adding or removing a term renumbers the fields after it, so evaluations
  // still pending for them land first.
  const editTerms = async (
    change: (terms: Config["curve"]["terms"]) => Config["curve"]["terms"],
  ) => {
    await scalarStatus.resolved();
    update((c) => ({ curve: { ...c.curve, terms: change(c.curve.terms) } }));
  };
  const fourierControls = (
    <>
      <p className="note">
        Each term is a vector of radius r (0–100,000) turning k radians per unit
        t (within ±1,000; positive is counterclockwise) from angle φ at t = 0.
        The vectors chain from the origin in order.
      </p>
      {terms.map((_, i) => (
        <div
          className="term"
          role="group"
          aria-labelledby={`term-${i}`}
          key={i}
        >
          <div className="term-heading">
            <span id={`term-${i}`}>Term {i + 1}</span>
            <button
              type="button"
              aria-label={`Remove term ${i + 1}`}
              disabled={terms.length === 1}
              onClick={() => editTerms((t) => t.filter((_, j) => j !== i))}
            >
              Remove
            </button>
          </div>
          <div className="pair trio">
            {scalar(termLabels.Frequency(i + 1), [
              "curve",
              "terms",
              String(i),
              "frequency",
            ])}
            {scalar(termLabels.Radius(i + 1), [
              "curve",
              "terms",
              String(i),
              "radius",
            ])}
            {scalar(termLabels.Phase(i + 1), [
              "curve",
              "terms",
              String(i),
              "phase",
            ])}
          </div>
        </div>
      ))}
      <button
        className="closure"
        type="button"
        disabled={terms.length >= maxTerms}
        onClick={() => editTerms((t) => [...t, nextTerm(t)])}
      >
        {terms.length >= maxTerms ? "At most 16 terms" : "Add a term"}
      </button>
      {harmonicNote}
    </>
  );
  const pursuers = config.curve.pursuit.pursuers;
  // Like term edits, adding or removing a pursuer renumbers the fields after
  // it, so pending evaluations land first.
  const editPursuers = async (
    change: (
      pursuers: Config["curve"]["pursuit"]["pursuers"],
    ) => Config["curve"]["pursuit"]["pursuers"],
  ) => {
    await scalarStatus.resolved();
    update((c) => ({
      curve: {
        ...c.curve,
        pursuit: {
          ...c.curve.pursuit,
          pursuers: change(c.curve.pursuit.pursuers),
        },
      },
    }));
  };
  const chase =
    frame?.config.curve.format === "pursuit" ? frame.result.pursuit : undefined;
  const captured =
    chase?.capture && chase.capture.time > frame!.config.curve.min
      ? chase.capture
      : undefined;
  const pursuitControls = (
    <>
      <p className="note">
        Each pursuer starts at (x, y) (within ±100,000) and runs straight at the
        next, the last at the first, at its own speed v (0–100,000). The first
        pursuer&rsquo;s path is the curve the construction uses.
      </p>
      {pursuers.map((_, i) => (
        <div
          className="term"
          role="group"
          aria-labelledby={`pursuer-${i}`}
          key={i}
        >
          <div className="term-heading">
            <span id={`pursuer-${i}`}>
              Pursuer {i + 1}, chasing {i + 1 === pursuers.length ? 1 : i + 2}
            </span>
            <button
              type="button"
              aria-label={`Remove pursuer ${i + 1}`}
              disabled={pursuers.length === 2}
              onClick={() => editPursuers((p) => p.filter((_, j) => j !== i))}
            >
              Remove
            </button>
          </div>
          <div className="pair trio">
            {(["X", "Y", "Speed"] as const).map((field) =>
              scalar(pursuerLabels[field](i + 1), [
                "curve",
                "pursuit",
                "pursuers",
                String(i),
                field.toLowerCase(),
              ]),
            )}
          </div>
        </div>
      ))}
      <div className="pair">
        <button
          className="closure"
          type="button"
          disabled={pursuers.length >= maxPursuers}
          onClick={() => editPursuers((p) => [...p, nextPursuer(p)])}
        >
          {pursuers.length >= maxPursuers
            ? "At most 16 pursuers"
            : "Add a pursuer"}
        </button>
        <button
          className="closure"
          type="button"
          onClick={() => editPursuers(regularPolygon)}
        >
          Space evenly on a circle
        </button>
      </div>
      {scalar("Capture distance ε", ["curve", "pursuit", "capture"], {
        topic: "capture distance",
        help: tiered(
          "The chase stops for everyone the first time any pursuer comes this close to its target (0–100,000).",
          "A pursuer’s direction is undefined on its target. Nobody merges or changes target.",
        ),
      })}
      <p className="note" data-testid="capture-note">
        {chase ? captureNote(chase, frame!.config.curve.min) : "Chasing…"}
      </p>
      {captured && (
        <button
          className="closure"
          type="button"
          onClick={() => {
            setPreset("custom");
            setBounds({ ...bounds, max: String(captured.time) });
          }}
        >
          End the domain at the capture
        </button>
      )}
    </>
  );
  const seeds = config.curve.field.seeds;
  const toField = (patch: Partial<Config["curve"]["field"]>) =>
    update((c) => ({
      curve: { ...c.curve, field: { ...c.curve.field, ...patch } },
    }));
  // Adding or removing a seed renumbers the fields after it, so pending
  // evaluations land first.
  const editSeeds = async (change: (seeds: Vec[]) => Vec[]) => {
    await scalarStatus.resolved();
    update((c) => ({
      curve: {
        ...c.curve,
        field: { ...c.curve.field, seeds: change(c.curve.field.seeds) },
      },
    }));
  };
  const flows =
    frame?.config.curve.format === "field" ? frame.result.field : undefined;
  const fieldControls = (
    <>
      <p className="note">
        Each trajectory starts at its seed (within ±100,000) and moves with
        velocity (dx/dt, dy/dt) at (x, y) and time t. Use <var>x</var>,{" "}
        <var>y</var>, <var>t</var>, and <var>a</var>. The first seed&rsquo;s
        trajectory is the curve the construction uses.
      </p>
      <Field label="dx/dt" className="equation">
        <input
          value={config.curve.field.x}
          onChange={(e) => toField({ x: e.target.value })}
          spellCheck={false}
        />
      </Field>
      <Field label="dy/dt" className="equation">
        <input
          value={config.curve.field.y}
          onChange={(e) => toField({ y: e.target.value })}
          spellCheck={false}
        />
      </Field>
      {seeds.map((_, i) => (
        <div
          className="term"
          role="group"
          aria-labelledby={`seed-${i}`}
          key={i}
        >
          <div className="term-heading">
            <span id={`seed-${i}`}>Seed {i + 1}</span>
            <button
              type="button"
              aria-label={`Remove seed ${i + 1}`}
              disabled={seeds.length === 1}
              onClick={() => editSeeds((s) => s.filter((_, j) => j !== i))}
            >
              Remove
            </button>
          </div>
          <div className="pair">
            {(["X", "Y"] as const).map((field) =>
              scalar(seedLabels[field](i + 1), [
                "curve",
                "field",
                "seeds",
                String(i),
                field.toLowerCase(),
              ]),
            )}
          </div>
        </div>
      ))}
      <button
        className="closure"
        type="button"
        disabled={seeds.length >= maxSeeds}
        onClick={() => editSeeds((s) => [...s, nextSeed(s)])}
      >
        {seeds.length >= maxSeeds ? "At most 16 seeds" : "Add a seed"}
      </button>
      {scalar("Escape radius R", ["curve", "field", "escape"], {
        topic: "escape radius",
        help: tiered(
          "A trajectory ends when it leaves this circle about the origin, 0–100,000.",
          "This keeps a runaway field in view. A seed outside the circle has no path.",
        ),
      })}
      <p className="note" data-testid="field-note">
        {flows ? endNote(flows, frame!.config.curve.min) : "Integrating…"}
      </p>
    </>
  );
  const toImplicit = (patch: Partial<Config["curve"]["implicit"]>) =>
    update((c) => ({
      curve: { ...c.curve, implicit: { ...c.curve.implicit, ...patch } },
    }));
  const levels = config.curve.implicit.family;
  // Each field keeps its own values while set aside within this study.
  const { disk, diskMix, rectangle } = config.curve.implicit;
  const diskDraft = useRef<DiskMode>(defaultDisk);
  const diskMixDraft = useRef<DiskMix>(defaultDiskMix);
  const rectangleDraft = useRef<RectangleMode>(defaultRectangle);
  const unfinishedWindow = useRef<
    Config["curve"]["implicit"]["window"] | undefined
  >(undefined);
  const afterScalarEdits = async (change: () => void) => {
    const generation = scalarGeneration.current;
    await scalarStatus.resolved();
    if (generation === scalarGeneration.current) change();
  };
  const chooseField = (kind: string) =>
    afterScalarEdits(() =>
      update((c) => {
        const {
          disk: current,
          diskMix: currentMix,
          rectangle: currentRectangle,
          ...rest
        } = c.curve.implicit;
        if (current) diskDraft.current = current;
        if (currentMix) diskMixDraft.current = currentMix;
        if (currentRectangle) rectangleDraft.current = currentRectangle;
        // An unfinished window stays in the editor draft. Active rectangle
        // snapshots still need finite fields to open as portable links.
        if (kind === "rectangle" && !currentRectangle) {
          unfinishedWindow.current = Object.values(rest.window).every(
            Number.isFinite,
          )
            ? undefined
            : rest.window;
          if (unfinishedWindow.current)
            rest.window = presets[0].config.curve.implicit.window;
        } else if (currentRectangle && unfinishedWindow.current) {
          rest.window = unfinishedWindow.current;
        }
        return {
          curve: {
            ...c.curve,
            implicit:
              kind === "diskMix"
                ? { ...rest, diskMix: diskMixDraft.current }
                : kind === "disk"
                  ? { ...rest, disk: diskDraft.current }
                  : kind === "rectangle"
                    ? { ...rest, rectangle: rectangleDraft.current }
                    : rest,
          },
        };
      }),
    );
  const chooseDiskMixMotion = (motion: DiskMix["motion"]) =>
    afterScalarEdits(() =>
      update((c) => {
        const { implicit } = c.curve;
        if (!implicit.diskMix || implicit.diskMix.motion === motion) return {};
        return {
          curve: {
            ...c.curve,
            implicit: {
              ...implicit,
              diskMix: {
                ...implicit.diskMix,
                motion,
                position: motion === "sweep" ? defaultDiskMix.position : 0,
              },
            },
          },
        };
      }),
    );
  const toDisk = (patch: Partial<DiskMode>) =>
    update((c) =>
      c.curve.implicit.disk
        ? {
            curve: {
              ...c.curve,
              implicit: {
                ...c.curve.implicit,
                disk: { ...c.curve.implicit.disk, ...patch },
              },
            },
          }
        : {},
    );
  // While its story applies, the note reads the displayed frame, as
  // playback and seeks move the level; otherwise the study's own.
  const shownFrame = animation?.frame ?? frame;
  const drawnStory =
    shownFrame?.config.curve.format === "implicit"
      ? planarStoryContext(shownFrame.config, story)
      : null;
  const storyNoteFrame =
    drawnStory?.eligible && shownFrame?.result.contours ? shownFrame : null;
  const levelSets =
    frame?.config.curve.format === "implicit"
      ? frame.result.contours
      : undefined;
  const shownMix = shownFrame?.config.curve.implicit.diskMix;
  const shownContours = shownFrame?.result.contours;
  const mixNote =
    diskMix && shownMix && shownContours?.diskMix
      ? `${diskMixNote(shownMix, shownContours.diskMix)} ${contourNote(shownContours)}`
      : null;
  const shownRectangle = shownFrame?.config.curve.implicit.rectangle;
  const rectangleReadout =
    rectangle && shownRectangle && shownContours?.rectangle
      ? `${rectangleNote(shownContours.rectangle)} ${contourNote(shownContours)}`
      : null;
  const implicitControls = (
    <>
      {diskMix ? (
        <p className="note">
          Amplitude A weights the three-diameter mode (3, 1). Amplitude B
          weights the circular mode (0, 2). Both vanish at the boundary.
        </p>
      ) : rectangle ? (
        <p className="note">
          The membrane has height 1 and is fixed along all four edges. Its modes
          (2, 3) and (3, 2) blend as <var>a</var> changes.
        </p>
      ) : disk ? (
        <p className="note">
          The curve is every point of the disk where the mode u = c. It has no
          parameter, so no construction applies; the normals show u&rsquo;s
          gradient, pointing toward larger values.
        </p>
      ) : (
        <p className="note">
          The curve is every point of the window where F(x, y) = c. Use{" "}
          <var>x</var>, <var>y</var> and <var>a</var>. It has no parameter, so
          no construction applies; the normals show F&rsquo;s gradient, pointing
          toward larger values.
        </p>
      )}
      <Field
        label="Field"
        topic="field"
        help={tiered(
          "Choose an expression or modes on a disk or rectangle.",
          "A single disk mode turns as a changes. The disk superposition combines two modes. The rectangle blends two modes on a unit-height domain.",
        )}
      >
        <select
          value={
            rectangle
              ? "rectangle"
              : diskMix
                ? "diskMix"
                : disk
                  ? "disk"
                  : "expression"
          }
          onChange={(e) => chooseField(e.target.value)}
        >
          <option value="expression">Expression F(x, y)</option>
          <option value="disk">Disk membrane mode</option>
          <option value="diskMix">Disk mode superposition</option>
          <option value="rectangle">Rectangular nodal modes</option>
        </select>
      </Field>
      {rectangle ? (
        <div key="rectangle">
          {scalar(
            "Aspect ratio W",
            ["curve", "implicit", "rectangle", "aspect"],
            {
              topic: "aspect ratio W",
              help: tiered(
                "Width divided by height, from 0.5 to 2.",
                "The rectangle starts at the origin. The grid searches the whole rectangle, so the expression’s window is set aside.",
              ),
              retain: true,
            },
          )}
        </div>
      ) : diskMix ? (
        <>
          <Field
            label="Superposition motion"
            topic="superposition motion"
            help={tiered(
              "Blend the two shapes or follow an ideal membrane released from rest.",
              "The artistic sweep trades A's weight for B's. In membrane oscillation each amplitude follows a cosine at its mode's frequency, proportional to the Bessel zero divided by the shared radius.",
            )}
          >
            <select
              value={diskMix.motion}
              onChange={(e) =>
                chooseDiskMixMotion(e.target.value as DiskMix["motion"])
              }
            >
              <option value="sweep">{diskMixMotions.sweep.name}</option>
              <option value="oscillation">
                {diskMixMotions.oscillation.name}
              </option>
            </select>
          </Field>
          {scalar("Radius R", ["curve", "implicit", "diskMix", "radius"], {
            topic: "radius R",
            help: "The shared disk radius about the origin, from 0.001 to 10,000.",
          })}
          <div className="pair">
            {scalar("Amplitude A", ["curve", "implicit", "diskMix", "first"], {
              topic: "Amplitude A",
              help: "Weight of the three-diameter mode, from −1 to 1.",
            })}
            {scalar("Amplitude B", ["curve", "implicit", "diskMix", "second"], {
              topic: "Amplitude B",
              help: "Weight of the circular mode, from −1 to 1.",
            })}
          </div>
          <div key={diskMix.motion}>
            {scalar(
              diskMixMotions[diskMix.motion].position,
              ["curve", "implicit", "diskMix", "position"],
              {
                topic: diskMixMotions[diskMix.motion].position,
                help:
                  diskMix.motion === "sweep"
                    ? "From 0 (only A) to 1 (only B)."
                    : tiered(
                        "Time from 0 to 4 cycles of mode A.",
                        "Mode B oscillates at its own relative frequency. Animation duration sets playback speed.",
                      ),
              },
            )}
          </div>
        </>
      ) : disk ? (
        <>
          <div className="pair">
            {number("Order m", disk.order, (n) => toDisk({ order: n }), {
              step: 1,
              min: diskLimits.order[0],
              max: diskLimits.order[1],
              topic: "order m",
              help: "Whole numbers 0–12: the nodal diameters.",
            })}
            {number("Ring k", disk.ring, (n) => toDisk({ ring: n }), {
              step: 1,
              min: diskLimits.ring[0],
              max: diskLimits.ring[1],
              topic: "ring k",
              help: "Whole numbers 1–10: the boundary and k − 1 nodal circles.",
            })}
          </div>
          {scalar("Radius R", ["curve", "implicit", "disk", "radius"], {
            topic: "radius R",
            help: tiered(
              "The disk's radius, from 0.001 to 10,000, about the origin.",
              "a turns the pattern by a/m; a full turn of a restores it. With m = 0 the mode is round and a does nothing.",
            ),
          })}
        </>
      ) : (
        <Field label="F(x, y)" className="equation">
          <input
            value={config.curve.implicit.f}
            onChange={(e) => toImplicit({ f: e.target.value })}
            spellCheck={false}
          />
        </Field>
      )}
      {scalar("Level c", ["curve", "implicit", "level"], {
        topic: "level c",
        help: "The curve is F = c. Its pieces split or join as c passes a saddle of F.",
      })}
      {!rectangle && (
        <>
          <div className="pair">
            {scalar("Window x from", ["curve", "implicit", "window", "xMin"], {
              retain: true,
            })}
            {scalar("Window x to", ["curve", "implicit", "window", "xMax"], {
              topic: "window",
              retain: true,
              help: tiered(
                "The rectangle searched, within ±100,000.",
                "Contours that leave it are cut off at its edge.",
              ),
            })}
          </div>
          <div className="pair">
            {scalar("Window y from", ["curve", "implicit", "window", "yMin"], {
              retain: true,
            })}
            {scalar("Window y to", ["curve", "implicit", "window", "yMax"], {
              retain: true,
            })}
          </div>
        </>
      )}
      {number(
        "Grid cells",
        config.curve.implicit.cells,
        (n) => toImplicit({ cells: n }),
        {
          step: 1,
          min: 4,
          max: 1024,
          topic: "grid cells",
          help: tiered(
            "Whole numbers from 4 to 1,024 along the window's longer side.",
            "A piece of the curve smaller than a cell can be missed.",
          ),
        },
      )}
      <label className="check">
        <input
          type="checkbox"
          checked={levels.enabled}
          onChange={(e) =>
            toImplicit({ family: { ...levels, enabled: e.target.checked } })
          }
        />
        Family of levels
      </label>
      <CheckSetting
        label="Anchor contour normals"
        topic="anchoring contour normals"
        checked={!!config.curve.implicit.stableNormals}
        onChange={(on) => toImplicit({ stableNormals: on })}
        help={tiered(
          "Space arrows along each piece from its own origin, so changes elsewhere leave them in place.",
          "A closed piece starts at its lower centerline crossing, an open piece at its end. Each piece takes the arrows that fit its length at the usual spacing, so their number can differ slightly from Construction lines. Arrows still move where pieces split, join or vanish.",
        )}
      />
      {levels.enabled && (
        <>
          <div className="pair">
            {scalar("Levels from", ["curve", "implicit", "family", "from"])}
            {scalar("Levels to", ["curve", "implicit", "family", "to"], {
              topic: "family of levels",
              help: "Evenly spaced levels, ends included, drawn beside the curve.",
            })}
          </div>
          {number(
            "Level count",
            levels.count,
            (n) =>
              update((c) => ({
                curve: {
                  ...c.curve,
                  implicit: {
                    ...c.curve.implicit,
                    family: { ...c.curve.implicit.family, count: n },
                  },
                },
              })),
            { step: 1, min: 2, max: 64, help: "Whole numbers from 2 to 64." },
          )}
        </>
      )}
      <p className="note" data-testid="contour-note">
        {family?.enabled
          ? "Inspect an engraving member below; disable it to inspect the source level."
          : storyNoteFrame
            ? `${planarStoryNote(drawnStory!.story, storyNoteFrame.config.curve.implicit.level, storyNoteFrame.result.contours!)} ${contourNote(storyNoteFrame.result.contours!)}`
            : (rectangleReadout ??
              mixNote ??
              (levelSets
                ? `${levelSets.disk ? `${diskNote(levelSets.disk)} ` : ""}${contourNote(levelSets)}`
                : "Tracing…"))}
      </p>
    </>
  );
  const iterated = config.curve.attractor;
  const toAttractor = (patch: Partial<Config["curve"]["attractor"]>) =>
    update((c) => ({
      curve: { ...c.curve, attractor: { ...c.curve.attractor, ...patch } },
    }));
  const visits =
    frame?.config.curve.format === "attractor"
      ? frame.result.attractor
      : undefined;
  const attractorControls = (
    <>
      <p className="note">
        Iterates are counted in the grid cells they land in, never joined, and
        each cell is shaded by the logarithm of its visits. Another device may
        round differently and give a slightly different density.
      </p>
      <Field
        label="Map"
        topic="iterated map"
        help={tiered(
          "Each map loads coefficients known to give an intricate orbit.",
          "Other coefficients may give a few points, a cycle, or an orbit that escapes.",
        )}
      >
        <select
          value={iterated.map}
          onChange={(e) => {
            const map = e.target.value as AttractorMap;
            toAttractor({ map, ...mapDefaults[map] });
          }}
        >
          {(Object.keys(mapNames) as AttractorMap[]).map((m) => (
            <option key={m} value={m}>
              {mapNames[m]}
            </option>
          ))}
        </select>
      </Field>
      <div className="pair">
        {scalar("Coefficient a", ["curve", "attractor", "a"])}
        {scalar("Coefficient b", ["curve", "attractor", "b"], {
          topic: "map coefficients",
          help: "Finite, within ±1,000. The formula above shows where each enters.",
        })}
      </div>
      {iterated.map !== "henon" && (
        <div className="pair">
          {scalar("Coefficient c", ["curve", "attractor", "c"])}
          {scalar("Coefficient d", ["curve", "attractor", "d"])}
        </div>
      )}
      <div className="pair">
        {scalar("Start x₀", ["curve", "attractor", "start", "x"])}
        {scalar("Start y₀", ["curve", "attractor", "start", "y"], {
          topic: "start",
          help: tiered(
            "Where the orbit begins, within ±100,000.",
            "The orbit ends if an iterate leaves |x|, |y| ≤ 100,000.",
          ),
        })}
      </div>
      <div className="pair">
        {number(
          "Discarded iterates",
          iterated.discard,
          (n) => toAttractor({ discard: n }),
          { step: 1, min: 0, max: 1000000 },
        )}
        {number(
          "Accumulated iterates",
          iterated.iterates,
          (n) => toAttractor({ iterates: n }),
          {
            step: 1,
            min: 0,
            max: 5000000,
            topic: "iterates",
            help: tiered(
              "Up to 1,000,000 discarded, then up to 5,000,000 counted.",
              "Whole numbers. Discarded iterates let the orbit settle; more counted iterates give a smoother density and take longer.",
            ),
          },
        )}
      </div>
      {number("Grid cells", iterated.cells, (n) => toAttractor({ cells: n }), {
        step: 1,
        min: 4,
        max: 1024,
        topic: "density grid",
        help: tiered(
          "Whole numbers from 4 to 1,024 along the window's longer side.",
          "Each cell is one pixel of the density, drawn with square edges at any size.",
        ),
      })}
      <label className="check">
        <input
          type="checkbox"
          checked={iterated.fit}
          onChange={(e) => toAttractor({ fit: e.target.checked })}
        />
        Fit the window to the iterates
      </label>
      {!iterated.fit && (
        <>
          <div className="pair">
            {scalar("Window x from", ["curve", "attractor", "window", "xMin"])}
            {scalar("Window x to", ["curve", "attractor", "window", "xMax"], {
              topic: "density window",
              help: tiered(
                "The rectangle counted, within ±100,000.",
                "Iterates outside it are left out; the note counts them.",
              ),
            })}
          </div>
          <div className="pair">
            {scalar("Window y from", ["curve", "attractor", "window", "yMin"])}
            {scalar("Window y to", ["curve", "attractor", "window", "yMax"])}
          </div>
        </>
      )}
      <p className="note" data-testid="attractor-note">
        {visits
          ? attractorNote(visits, frame!.config.curve.attractor.discard)
          : "Iterating…"}
      </p>
    </>
  );
  // The event strip, while the study has a story: its context now, its
  // previews, and choosing a state. When the level moves onto another
  // event's state, the strip follows it there; choosing an event leaves the
  // level where it is.
  const eventLevel = implicit ? config.curve.implicit.level : NaN;
  useEffect(() => {
    const s = story && planarStories[story];
    if (!s) return;
    setShownEvent((shown) => eventFor(s, eventLevel, shown));
  }, [eventLevel, story]);
  const previews = useRef<PlanarEventPreviews | null>(null);
  const [slots, setSlots] = useState<PlanarPreviewSlots | null>(null);
  useEffect(() => {
    const p = new PlanarEventPreviews(
      (c) => client.current!.compute(c, undefined, { topology: true }),
      (next) => setSlots(next),
    );
    previews.current = p;
    return () => p.dispose();
  }, []);
  const eventShown = storyEvent?.eligible ? storyEvent.event : 0;
  // Everything a preview depends on but the level and the theme, which
  // previews draw in when shown; a change of level alone asks for nothing.
  // The family is not traced for them. Their calculations wait for the
  // study to settle without error, so they never delay its own.
  const previewIntent: PlanarPreviewIntent | null = eventStory
    ? (() => {
        const base: Config = {
          ...config,
          curve: {
            ...config.curve,
            implicit: {
              ...config.curve.implicit,
              family: { ...config.curve.implicit.family, enabled: false },
            },
          },
        };
        const { levels } = planarBracket(eventStory, eventShown);
        return {
          key: JSON.stringify([eventStory.id, eventShown, atLevel(base, 0)]),
          story: eventStory,
          event: eventShown,
          configs: {
            before: atLevel(base, levels.before),
            critical: atLevel(base, levels.critical),
            after: atLevel(base, levels.after),
          },
        };
      })()
    : null;
  useEffect(() => {
    previews.current?.hold(busy || !!error);
    previews.current?.request(previewIntent);
  }, [previewIntent?.key ?? "", busy, !!error]);
  // A state changes only the level, after any evaluation still pending, so
  // a late one cannot overwrite it; a study chosen meanwhile wins.
  async function chooseState(state: EventState) {
    if (!eventStory) return;
    setEventSelection((n) => n + 1);
    const token = scalarGeneration.current;
    await scalarStatus.resolved();
    if (token !== scalarGeneration.current) return;
    const level = planarBracket(eventStory, eventShown).levels[state];
    setConfig((c) => (c.curve.format === "implicit" ? atLevel(c, level) : c));
  }
  const palette = plotPalette(dark, scheme);
  const previewImage = (slot: PlanarPreview) => (
    <svg
      viewBox={`0 0 ${previewPage.width} ${previewPage.height}`}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden="true"
    >
      {slot.paths.map((d, k) => (
        <path
          key={k}
          d={d}
          fill="none"
          stroke={palette.base}
          strokeWidth={3}
          strokeLinejoin="round"
        />
      ))}
    </svg>
  );
  const previewReading = (slot: PlanarPreview) => {
    switch (slot.reading) {
      case "agrees":
        return "Trace agrees";
      case "differs":
        return `Trace reads ${describeClass(slot.class)}`;
      case "incomplete":
        return "Trace incomplete";
      case "singular":
        return slot.class
          ? `Singular · traced ${describeClass(slot.class)}`
          : "Singular";
    }
  };
  const eventStrip = storyEvent && !family?.enabled && (
    <EventStrip
      context={storyEvent}
      slots={slots}
      waiting={!!error}
      onSelect={(state) => void chooseState(state)}
      onShow={setShownEvent}
      image={previewImage}
      read={previewReading}
      computing="Tracing…"
      help={{ one: planarEventHelp, several: planarEventsHelp }}
    />
  );
  // On phones the controls follow the drawing directly, so the explanation
  // moves after them instead of separating the two.
  const behind =
    eventStory && !family?.enabled ? (
      <StudyExplanation
        label="BEHIND THE EVENT"
        title={eventStory.explanation.title}
        formula={
          <>
            {eventStory.explanation.formula[0]}{" "}
            <span>{eventStory.explanation.formula[1]}</span>
          </>
        }
        diagnostics={
          result &&
          result.warnings.length > 0 && (
            <details className="diagnostics" {...diagnostics}>
              <summary>
                Numerical notes · {result.invalid} omitted samples
              </summary>
              {result.warnings.map((w) => (
                <p key={w}>{w}</p>
              ))}
            </details>
          )
        }
        note="The strip's previews are this study at each state's level, drawn alone; the analysis, not the trace, says what the curve is."
      >
        <p>{eventStory.explanation.text}</p>
      </StudyExplanation>
    ) : (
      <StudyExplanation
        title="Curves, revealed by construction."
        formula={info.formula}
        diagnostics={
          result &&
          result.warnings.length > 0 && (
            <details className="diagnostics" {...diagnostics}>
              <summary>
                Numerical notes · {result.invalid} omitted samples
              </summary>
              {result.warnings.map((w) => (
                <p key={w}>{w}</p>
              ))}
            </details>
          )
        }
        note={
          optical
            ? "A mathematical ray family: every sampled point participates. No occlusion or multiple bounces."
            : "The connecting lines reveal the geometry of the construction."
        }
      >
        <p>{info.description}</p>
        {!unparametrized && config.input !== "curve" && (
          <p data-testid="input-description">
            Here it acts on the curve&rsquo;s {config.input}, drawn faintly with
            the curve, which is evaluated from the curve&rsquo;s definition at
            every t rather than from its drawn points.
          </p>
        )}
      </StudyExplanation>
    );
  // An example replaces the whole study, as a link does (planar-link.ts).
  const choosePreset = (index: number) =>
    openStudy(-++presetAnimations.current, presetStudy(index), String(index));
  // A shared study replaces the whole study, as a preset does, and restores
  // the sender's layers, framing, and animation setup.
  const [linkNotice, setLinkNotice] = useState("");
  const camera = useRef<PlotCamera>({ x: 0, y: 0, zoom: 1 });
  const [restoredCamera, setRestoredCamera] = useState<{
    reset: number;
    camera: PlotCamera;
  } | null>(null);
  const animationSettings = useRef<PlanarAnimation | null>(null);
  const [animationSettingsReady, setAnimationSettingsReady] = useState(true);
  // Preset setups count down from -1, apart from links' ids.
  const presetAnimations = useRef(0);
  const [restoredAnimation, setRestoredAnimation] = useState<{
    id: number;
    settings: PlanarAnimation;
  } | null>(null);
  const openStudy = (id: number, study: PlanarStudy, preset = "custom") => {
    setLoomWaiting(null);
    setLoomNotice("");
    setFitWaiting(null);
    setFitNotice("");
    setAtlasWaiting(null);
    setAtlasNotice("");
    touched.current = null;
    // A mode set aside for the previous study's expression stays with it.
    diskDraft.current = defaultDisk;
    diskMixDraft.current = defaultDiskMix;
    rectangleDraft.current = defaultRectangle;
    unfinishedWindow.current = undefined;
    implicitScalarDrafts.current.clear();
    setPreset(preset);
    scalarGeneration.current++;
    setPoleKind(study.poleKind);
    setConfig(study.config);
    setBounds(study.bounds);
    setLength(study.length);
    setStopAtCaustic(study.stop);
    setLayers(study.layers);
    setWeight(study.weight);
    setProbe(study.probe);
    setFamily(study.family);
    setStory(study.story);
    setPhysical(
      study.physical &&
        (({ open: _, ...settings }) => settings)(study.physical),
    );
    setShownEvent(undefined);
    camera.current = { ...study.camera };
    setRestoredCamera({ reset: reset + 1, camera: study.camera });
    setReset(reset + 1);
    setRestoredAnimation({ id, settings: study.animation });
  };
  // A restored animation reaches the panel only once the frame belongs to
  // the restored study, so neither its tracks nor a trace mode is judged
  // against another frame. An engraving suspends that frame; until then a
  // link records the restored settings, not the panel's previous ones.
  const animationHeld = busy || !!family?.enabled;
  const handedAnimation = useRef<number | null>(null);
  if (!animationHeld && restoredAnimation)
    handedAnimation.current = restoredAnimation.id;
  const pendingAnimation =
    restoredAnimation && handedAnimation.current !== restoredAnimation.id
      ? restoredAnimation.settings
      : undefined;
  useEffect(() => {
    if (!shared) return;
    setLinkNotice(shared.error ?? "");
    if (shared.error !== undefined) return;
    try {
      const incoming = planarStudy(shared.study);
      // A loom link's base study lies beneath the loom, as it was when the
      // link was copied, so returning shows the study its curve came from.
      openStudy(shared.id, incoming);
      // Make physical opens over the study it was saved with.
      if (
        incoming.physical?.open &&
        !incoming.loom &&
        !incoming.garden &&
        !incoming.lace &&
        !incoming.shorten &&
        !incoming.threeBody &&
        !incoming.escape &&
        !incoming.newton &&
        !incoming.recursive
      )
        openPhysical(incoming, "keyboard");
      if (incoming.loom)
        loomOwner.begin({
          study: incoming,
          via: "keyboard",
          restoreFocus: () =>
            loomButton.current?.focus({ preventScroll: true }),
        });
      // A garden link's base study lies beneath the garden in the same way.
      if (incoming.garden)
        gardenOwner.begin({
          study: incoming,
          via: "keyboard",
          restoreFocus: () =>
            document
              .querySelector<HTMLButtonElement>(".example-trigger")
              ?.focus({ preventScroll: true }),
        });
      // So does a lace link's; one mode opens, the garden first.
      else if (incoming.lace)
        laceOwner.begin({
          study: incoming,
          via: "keyboard",
          restoreFocus: () =>
            document
              .querySelector<HTMLButtonElement>(".example-trigger")
              ?.focus({ preventScroll: true }),
        });
      // And curves that smooth themselves, after the lace.
      else if (incoming.shorten)
        shortenOwner.begin({
          study: incoming,
          via: "keyboard",
          restoreFocus: () =>
            document
              .querySelector<HTMLButtonElement>(".example-trigger")
              ?.focus({ preventScroll: true }),
        });
      // And three bodies.
      else if (incoming.threeBody)
        threeBodyOwner.begin({
          study: incoming,
          via: "keyboard",
          restoreFocus: () =>
            document
              .querySelector<HTMLButtonElement>(".example-trigger")
              ?.focus({ preventScroll: true }),
        });
      // And the Mandelbrot and Julia sets.
      else if (incoming.escape)
        escapeOwner.begin({
          study: incoming,
          via: "keyboard",
          restoreFocus: () =>
            document
              .querySelector<HTMLButtonElement>(".example-trigger")
              ?.focus({ preventScroll: true }),
        });
      // And Newton basins.
      else if (incoming.newton)
        newtonOwner.begin({
          study: incoming,
          via: "keyboard",
          restoreFocus: () =>
            document
              .querySelector<HTMLButtonElement>(".example-trigger")
              ?.focus({ preventScroll: true }),
        });
      // And recursive geometry, last.
      else if (incoming.recursive)
        recursiveOwner.begin({
          study: incoming,
          via: "keyboard",
          restoreFocus: () =>
            document
              .querySelector<HTMLButtonElement>(".example-trigger")
              ?.focus({ preventScroll: true }),
        });
    } catch (e) {
      setLinkNotice(
        e instanceof LinkError ? e.message : "This link could not be read.",
      );
    }
  }, [shared?.id]);
  const journey = useJourneyEntry(active, busy, error);
  useEffect(() => {
    if (adoption?.notebook === "2d")
      openStudy(
        -++presetAnimations.current,
        adoption.study,
        adoption.custom ? "custom" : String(adoption.preset),
      );
  }, [adoption?.id]);
  // Make physical opens over the study with its curves frozen as they
  // are; returning keeps the settings with the study.
  const physicalName = (c: Config, p: string) =>
    p !== "custom" && presets[+p]
      ? presets[+p].title
      : // Its construction is not printed.
        c.curve.format === "pursuit"
        ? "Cyclic pursuit"
        : c.curve.format === "field"
          ? "Vector field"
          : `${studyName(c)
              .replace(/-/g, " ")
              .replace(/^./, (x) => x.toUpperCase())} study`;
  const openPhysical = (
    study: PlanarStudy,
    via: "keyboard" | "pointer",
    name = physicalName(study.config, "custom"),
  ) => {
    const source = studyRelief(study, name);
    if (!source) return;
    const { physical: settings, ...beneath } = structuredClone(study);
    reliefOwner.begin({
      source,
      settings:
        settings ??
        openingFor(
          source,
          study,
          closedLevels(
            family?.enabled
              ? (drawnMembers ?? []).map((m) => m.frame?.result)
              : [result],
          ),
        ),
      keep: setPhysical,
      link: (s) => ({ ...beneath, physical: s }),
      via,
      restoreFocus: (returnVia) => {
        if (returnVia === "pointer") physicalQuiet.onPointerDown();
        else physicalQuiet.onKeyDownCapture();
        physicalQuiet.quiet();
        physicalEntry.current?.focus({ preventScroll: true });
      },
    });
  };
  const snapshot = (): PlanarStudy => ({
    config,
    bounds,
    length,
    stop: stopAtCaustic,
    poleKind,
    layers,
    camera: camera.current,
    weight,
    probe,
    animation:
      pendingAnimation ?? animationSettings.current ?? defaultAnimation,
    ...(story && { story }),
    ...(physical && { physical }),
    // As an ordinary phrase, a family's phrase is recorded only while it
    // is the chosen motion.
    ...(family && {
      family:
        family.animation?.phrase && family.animation.mode !== "phrase"
          ? {
              ...family,
              animation: (({ phrase: _, ...rest }) => rest)(family.animation),
            }
          : family,
    }),
  });
  // Keep the last settled definition available to excursions from any
  // notebook. Raw drafts stay in this mounted editor, including invalid ones.
  if (
    sourceSnapshot &&
    !busy &&
    !error &&
    !scalarStates.some((s) => s.pending || s.error)
  )
    sourceSnapshot.current = snapshot;
  const familyState = usePlanarFamily(
    snapshot(),
    active && !excursionActive,
    scalarStates.some((s) => s.pending || !!s.error),
    view,
  );
  const familyReady =
    !!family?.enabled &&
    !familyState.pending &&
    !familyState.error &&
    (family.presentation === "selected"
      ? !!familyState.members[family.selected]?.frame
      : familyState.members.some((m) => m.frame));
  // What the drawing shows: the settled family, or while a newer one
  // computes, the last settled one beneath its progress.
  const drawnMembers = familyReady ? familyState.members : familyState.held;
  const familyRevision = JSON.stringify([
    familyState.revision,
    active,
    excursionActive,
    family?.selected,
    family?.presentation,
    family?.allConstruction,
    family?.animation,
    length,
    stopAtCaustic,
    layers,
    weight,
    dark,
    scheme,
  ]);
  const familyPlayback =
    familyReady && animation?.family && animation.owner === familyRevision
      ? animation
      : null;
  const familyFrame = drawnMembers?.find((m) => m.frame)?.frame;
  const familyDrawing = useMemo(
    () =>
      family?.enabled && drawnMembers
        ? (familyPlayback?.family ?? {
            settings: family,
            members: drawnMembers,
          })
        : undefined,
    [family, drawnMembers, familyPlayback],
  );
  const drawingBusy = family?.enabled
    ? familyState.pending || scalarStates.some((s) => s.pending)
    : busy || placing;
  // A family's phrase opens from a link only when every field is valid.
  const familyPhraseReady =
    family?.animation?.mode !== "phrase" ||
    !family.animation.phrase ||
    !planarEngravingError(family.animation.phrase, family.count);
  const outputReady = family?.enabled
    ? familyReady && !drawingBusy
    : !!result && !busy && !error;
  const displayFrame = family?.enabled
    ? family.presentation === "selected"
      ? drawnMembers?.[family.selected]?.frame
      : familyFrame
    : shown;
  const drawnFormat = (displayFrame?.config ?? config).curve.format;
  // A membrane field shows the level set of u.
  const drawnImplicit = (displayFrame?.config ?? config).curve.implicit;
  const drawnMembrane = !!(
    drawnImplicit.disk ||
    drawnImplicit.diskMix ||
    drawnImplicit.rectangle
  );
  const drawn = displayFrame
    ? legendGeometry(
        displayFrame.result,
        displayFrame.config,
        animation?.phrase?.layers ?? animation?.engraving?.layers ?? layers,
      )
    : { base: false, derived: false };
  useEffect(() => {
    if (!active) {
      setAtlasWaiting(null);
      setAtlasNotice("");
    } else if (atlasWaiting && !busy) {
      setAtlasWaiting(null);
      // The study may have changed since the request; admit what settled.
      const facts = atlasFacts(frame, config);
      const refusal = atlasBudget(config, 3, facts).error;
      if (error)
        setAtlasNotice(
          "Correct the highlighted input before starting the atlas.",
        );
      else if (refusal) setAtlasNotice(refusal);
      else {
        setAtlasNotice("");
        atlasOwner.begin({
          study: structuredClone(snapshot()),
          facts,
          via: atlasWaiting,
          restoreFocus: (via, play) => {
            if (via === "pointer") atlasQuiet.onPointerDown();
            else atlasQuiet.onKeyDownCapture();
            atlasQuiet.quiet();
            atlasButton.current?.focus({ preventScroll: true });
            if (play) focusPlayWhenReady(atlasButton.current, via);
          },
        });
      }
    }
  }, [active, atlasWaiting, busy, error]);
  useEffect(() => {
    if (!active) {
      setFitWaiting(null);
      setFitNotice("");
    } else if (fitWaiting && !busy) {
      setFitWaiting(null);
      if (error)
        setFitNotice("Correct the highlighted input before drawing a loop.");
      else {
        setFitNotice("");
        fitOwner.begin({
          study: structuredClone(snapshot()),
          via: fitWaiting,
          restoreFocus: (via) => {
            if (via === "pointer") fitQuiet.onPointerDown();
            else fitQuiet.onKeyDownCapture();
            fitQuiet.quiet();
            fitButton.current?.focus({ preventScroll: true });
          },
        });
      }
    }
  }, [active, fitWaiting, busy, error]);
  useEffect(() => {
    if (!active) {
      setLoomWaiting(null);
      return;
    }
    if (!loomWaiting || busy) return;
    const { via, preset } = loomWaiting;
    const frozen = structuredClone(snapshot());
    const begin = () => {
      setLoomWaiting(null);
      setLoomNotice("");
      loomOwner.begin({
        study: {
          ...frozen,
          loom:
            preset === undefined
              ? curveLoom(frozen.config)
              : presetLoom(preset, frozen.config),
        },
        via,
        restoreFocus:
          loomWaiting.restoreFocus ??
          ((via) => {
            if (via === "pointer") loomQuiet.onPointerDown();
            else loomQuiet.onKeyDownCapture();
            loomQuiet.quiet();
            loomButton.current?.focus({ preventScroll: true });
          }),
      });
    };
    // An authored family needs nothing from the study, so it opens even when
    // the study's inputs do not; its curve source is then refused if chosen.
    if (error) {
      if (preset !== undefined) begin();
      else {
        setLoomWaiting(null);
        setLoomNotice(
          "Correct the highlighted inputs before opening the loom.",
        );
      }
      return;
    }
    let canceled = false;
    // A finite engraving suspends the ordinary frame. Freeze the current
    // editor definition, resolving its raw bounds through the shared parser.
    void client.current!.scalars([bounds.min, bounds.max]).then(
      ([min, max]) => {
        if (canceled) return;
        frozen.config.curve.min = min;
        frozen.config.curve.max = max;
        begin();
      },
      (e) => {
        if (canceled) return;
        if (preset !== undefined) begin();
        else {
          setLoomWaiting(null);
          setLoomNotice(e.message);
        }
      },
    );
    return () => {
      canceled = true;
    };
  }, [active, loomWaiting, busy, error, config, bounds]);
  // Where the error is shown: under the input that failed to parse, or
  // under the control the engine's error names, or, for an error about the
  // whole study, the control just changed; the drawing shows it only when
  // no such field can.
  const failureTarget: Pick<FieldErrorTarget, "id" | "label"> = scalarError
    ? scalarError.control
      ? { id: scalarError.control }
      : { label: scalarError.name }
    : {
        label:
          (computeError.field && fieldLabel(config, computeError.field)) ??
          touched.current ??
          undefined,
      };
  const fieldError = useMemo<FieldErrorTarget>(
    () => ({ ...failureTarget, message: error, claim, touch }),
    [failureTarget.id, failureTarget.label, error],
  );
  const claimedHere = !!error && claimed !== null;
  return (
    <div
      className={dark ? "app dark" : "app"}
      style={theme.style}
      data-theme-preference={preference}
    >
      <AppHeader theme={theme} inert={journey.active}>
        <ShareLink
          notebook="2d"
          study={snapshot}
          disabled={
            !outputReady || !animationSettingsReady || !familyPhraseReady
          }
        />
        <AnimationButton section="animation-section" />
        <ExportImageMenu
          revision={JSON.stringify([
            journey.requested,
            atlasWaiting,
            family,
            config,
            bounds,
            layers,
            weight,
            reset,
          ])}
          disabled={!outputReady || animationRunning}
          kind={
            family?.enabled
              ? `engraving-${family.presentation}`
              : studyName(config)
          }
        />
        {reliefFormats(config) && (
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
              disabled={!outputReady || animationRunning}
              onClick={(e) =>
                openPhysical(
                  snapshot(),
                  e.detail === 0 ? "keyboard" : "pointer",
                  physicalName(config, preset),
                )
              }
            >
              Make physical…
            </button>
          </span>
        )}
      </AppHeader>
      <NotebookMain inert={journey.active}>
        <ScalarStatus.Provider value={scalarStatus}>
          <aside aria-label="Study parameters">
            {linkNotice && (
              <LinkNotice
                text={linkNotice}
                onDismiss={() => setLinkNotice("")}
              />
            )}
            <FieldErrorContext.Provider value={fieldError}>
              <div className="section-label">01 / THE STUDY</div>
              <NotebookMode />
              <ExampleGallery
                onJourney={journey.onJourney}
                onBrowse={() => {
                  journey.onBrowse();
                  setAtlasWaiting(null);
                  setAtlasNotice("");
                }}
                examples={planarExamples}
                current={preset === "custom" ? null : +preset}
                onChoose={choosePreset}
                thumbnail={planarThumbnail}
                dark={dark}
                looms={{
                  examples: loomExamples,
                  open: (preset, restoreFocus, via) =>
                    setLoomWaiting({ via, preset, restoreFocus }),
                }}
                // A garden needs nothing from the study, which it leaves
                // beneath it exactly as it is.
                gardens={{
                  examples: gardenExamples,
                  open: (preset, restoreFocus, via) =>
                    gardenOwner.begin({
                      study: {
                        ...structuredClone(snapshot()),
                        garden: presetGarden(preset),
                      },
                      via,
                      restoreFocus,
                    }),
                }}
                // Nor does hyperbolic lace.
                laces={{
                  examples: laceExamples,
                  open: (preset, restoreFocus, via) =>
                    laceOwner.begin({
                      study: {
                        ...structuredClone(snapshot()),
                        lace: presetLace(preset),
                      },
                      via,
                      restoreFocus,
                    }),
                }}
                // Nor do curves that smooth themselves.
                shortens={{
                  examples: shortenExamples,
                  open: (preset, restoreFocus, via) =>
                    shortenOwner.begin({
                      study: {
                        ...structuredClone(snapshot()),
                        shorten: presetShorten(preset),
                      },
                      via,
                      restoreFocus,
                    }),
                }}
                // Nor do three bodies.
                threeBodies={{
                  examples: threeBodyExamples,
                  open: (preset, restoreFocus, via) =>
                    threeBodyOwner.begin({
                      study: {
                        ...structuredClone(snapshot()),
                        threeBody: presetThreeBody(preset),
                      },
                      via,
                      restoreFocus,
                    }),
                }}
                // Nor do the Mandelbrot and Julia sets.
                escapes={{
                  examples: escapeExamples,
                  open: (preset, restoreFocus, via) =>
                    escapeOwner.begin({
                      study: {
                        ...structuredClone(snapshot()),
                        escape: presetEscape(preset),
                      },
                      via,
                      restoreFocus,
                    }),
                }}
                // Nor do Newton basins.
                newtons={{
                  examples: newtonExamples,
                  open: (preset, restoreFocus, via) =>
                    newtonOwner.begin({
                      study: {
                        ...structuredClone(snapshot()),
                        newton: presetNewton(preset),
                      },
                      via,
                      restoreFocus,
                    }),
                }}
                // Nor does recursive geometry.
                recursives={{
                  examples: recursiveExamples,
                  open: (preset, restoreFocus, via) =>
                    recursiveOwner.begin({
                      study: {
                        ...structuredClone(snapshot()),
                        recursive: presetRecursive(preset),
                      },
                      via,
                      restoreFocus,
                    }),
                }}
                // A relief's example brings its own study, as a preset
                // does, and opens Make physical over it. A loop's history opens
                // over its flow, a loom's panels over the loom, and Newton's basins
                // over theirs, which open over the study as it is.
                reliefs={{
                  examples: reliefExamples,
                  open: (index, restoreFocus, via) => {
                    const { title, study } = reliefPresets[index];
                    const incoming = study();
                    if (incoming.shorten)
                      return shortenOwner.begin({
                        study: {
                          ...structuredClone(snapshot()),
                          shorten: incoming.shorten,
                        },
                        via,
                        restoreFocus,
                      });
                    if (incoming.loom)
                      return loomOwner.begin({
                        study: {
                          ...structuredClone(snapshot()),
                          loom: incoming.loom,
                        },
                        via,
                        restoreFocus,
                      });
                    if (incoming.newton)
                      return newtonOwner.begin({
                        study: {
                          ...structuredClone(snapshot()),
                          newton: incoming.newton,
                        },
                        via,
                        restoreFocus,
                      });
                    openStudy(-++presetAnimations.current, incoming);
                    openPhysical(incoming, via, title);
                  },
                }}
              />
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
                    // Disabled while an edited field is still evaluating,
                    // but not while the study computes: the click waits for
                    // it, and a focused button that is disabled drops focus
                    // to the page, as after an adoption returns it here.
                    disabled={
                      family?.enabled ||
                      !frame ||
                      scalarStates.some((s) => s.pending) ||
                      !!error ||
                      !!atlasBudget(config, 3, atlasFacts(frame, config)).error
                    }
                    aria-describedby={atlasHelp.open ? atlasHelp.id : undefined}
                    className="with-icon"
                    onClick={(e) => {
                      setAtlasWaiting(e.detail === 0 ? "keyboard" : "pointer");
                      setAtlasNotice("Waiting for your study’s inputs…");
                    }}
                  >
                    <Icon name="atlas" />
                    Explore parameter atlas
                  </button>
                  <HelpToggle topic="parameter atlas" help={atlasHelp} />
                </div>
                <HelpText help={atlasHelp}>{atlasEntryHelp}</HelpText>
                {atlasNotice && (
                  <p className="note" role="status">
                    {atlasNotice}
                  </p>
                )}
              </div>
              <div
                className="fit-entry"
                ref={fitEntry}
                onPointerDown={fitQuiet.onPointerDown}
                onKeyDownCapture={fitQuiet.onKeyDownCapture}
              >
                <div className="fit-entry-actions">
                  <button
                    ref={fitButton}
                    type="button"
                    disabled={animationRunning}
                    aria-describedby={fitHelp.open ? fitHelp.id : undefined}
                    className="with-icon"
                    onClick={(e) => {
                      setFitWaiting(e.detail === 0 ? "keyboard" : "pointer");
                      setFitNotice("Waiting for your study’s inputs…");
                    }}
                  >
                    <Icon name="loop" />
                    Draw a loop
                  </button>
                  <HelpToggle topic="Draw a loop" help={fitHelp} />
                </div>
                <HelpText help={fitHelp}>{fitEntryHelp}</HelpText>
                {fitNotice && (
                  <p className="note" role="status">
                    {fitNotice}
                  </p>
                )}
              </div>
              <div
                ref={loomEntry}
                className="fit-entry"
                onPointerDown={loomQuiet.onPointerDown}
                onKeyDownCapture={loomQuiet.onKeyDownCapture}
              >
                <div className="fit-entry-actions">
                  <button
                    ref={loomButton}
                    disabled={
                      animationRunning ||
                      !supportedSource({
                        input: config.input,
                        curve: config.curve,
                      })
                    }
                    aria-describedby={loomHelp.open ? loomHelp.id : undefined}
                    className="with-icon"
                    onClick={(e) => {
                      setLoomWaiting({
                        via: e.detail === 0 ? "keyboard" : "pointer",
                      });
                      setLoomNotice("Waiting for your study’s inputs…");
                    }}
                  >
                    <Icon name="loom" />
                    Open complex loom
                  </button>
                  <HelpToggle topic="complex loom" help={loomHelp} />
                </div>
                <HelpText help={loomHelp}>
                  {tiered(
                    "Map this study's curve or its derived curve through complex maps, in paired planes with corresponding points.",
                    "Available for parametric, Cartesian, polar, roulette, Lissajous and Fourier curves. It opens on the curve your construction acts on; Path switches to its evolute, pedal family or offset. Return restores your study. Families are under Complex maps in the examples. Links and exports save the pairing.",
                  )}
                </HelpText>
                {loomNotice && (
                  <p className="note" role="status">
                    {loomNotice}
                  </p>
                )}
              </div>
              {journey.notice && (
                <p className="note" role="status">
                  {journey.notice}
                </p>
              )}
              <div className="tabs" role="group" aria-label="Construction">
                {tabs.map((k) => {
                  const active =
                    !unparametrized &&
                    (config.kind === k ||
                      (k === "pedal" && usesPole(config.kind)));
                  return (
                    <button
                      className={active ? "active" : ""}
                      aria-pressed={active}
                      key={k}
                      disabled={unparametrized}
                      title={
                        implicit
                          ? "An implicit curve has no parameter to build a construction on."
                          : attractor
                            ? "An iterated map has no parameter to build a construction on."
                            : undefined
                      }
                      onClick={() => {
                        if (active) return;
                        const kind = k === "pedal" ? poleKind : k;
                        // An evolute cannot feed every construction.
                        update((c) => ({
                          kind,
                          input: inputAllowed(kind, c.input)
                            ? c.input
                            : "curve",
                        }));
                      }}
                    >
                      <Icon name={k} />
                      {k}
                    </button>
                  );
                })}
              </div>
              <section>
                <div className="section-label">02 / THE CURVE</div>
                <Field label="Definition">
                  <select
                    value={config.curve.format}
                    onChange={(e) =>
                      curve({
                        format: e.target.value as Config["curve"]["format"],
                      })
                    }
                  >
                    <option value="parametric">Parametric · x(t), y(t)</option>
                    <option value="cartesian">Cartesian · y = f(x)</option>
                    <option value="polar">Polar · r(t)</option>
                    <option value="roulette">Roulette · rolling circle</option>
                    <option value="lissajous">
                      Lissajous · A sin(mt + φ), B sin(nt)
                    </option>
                    <option value="fourier">Fourier · rotating circles</option>
                    <option value="pursuit">
                      Pursuit · each chases the next
                    </option>
                    <option value="field">Vector field · trajectories</option>
                    <option value="implicit">Implicit · F(x, y) = c</option>
                    <option value="attractor">Attractor · iterated map</option>
                  </select>
                </Field>
                {config.curve.format === "roulette" ? (
                  rouletteControls
                ) : config.curve.format === "lissajous" ? (
                  lissajousControls
                ) : config.curve.format === "fourier" ? (
                  fourierControls
                ) : config.curve.format === "pursuit" ? (
                  pursuitControls
                ) : config.curve.format === "field" ? (
                  fieldControls
                ) : implicit ? (
                  implicitControls
                ) : attractor ? (
                  attractorControls
                ) : (
                  <>
                    {config.curve.format === "parametric" && (
                      <Field label="x(t)" className="equation">
                        <input
                          value={config.curve.x}
                          onChange={(e) => curve({ x: e.target.value })}
                          spellCheck={false}
                        />
                      </Field>
                    )}
                    {config.curve.format !== "polar" ? (
                      <Field
                        label={
                          config.curve.format === "cartesian" ? "f(x)" : "y(t)"
                        }
                        className="equation"
                      >
                        <input
                          value={config.curve.y}
                          onChange={(e) => curve({ y: e.target.value })}
                          spellCheck={false}
                        />
                      </Field>
                    ) : (
                      <Field label="r(t)" className="equation">
                        <input
                          value={config.curve.r}
                          onChange={(e) => curve({ r: e.target.value })}
                          spellCheck={false}
                        />
                      </Field>
                    )}
                  </>
                )}
                {!unparametrized && (
                  <div className="pair">
                    {(["min", "max"] as const).map((key) => (
                      <Field
                        className="equation"
                        key={key}
                        topic={
                          key !== "min"
                            ? undefined
                            : config.curve.format === "roulette"
                              ? "rolling parameter t"
                              : harmonic ||
                                  config.curve.format === "pursuit" ||
                                  config.curve.format === "field"
                                ? "time parameter t"
                                : undefined
                        }
                        help={
                          key !== "min"
                            ? undefined
                            : config.curve.format === "roulette"
                              ? config.curve.roulette.roll === "line"
                                ? tiered(
                                    "t is the rolling circle's turn, in radians.",
                                    "Its center moves r·t along the line.",
                                  )
                                : tiered(
                                    "t is the rolling center's angle, in radians.",
                                    "It turns about the fixed center; one turn is 2*pi.",
                                  )
                              : harmonic
                                ? "t is time: a vector of frequency k turns through k·t radians."
                                : config.curve.format === "pursuit"
                                  ? tiered(
                                      "t is time; the pursuers start here.",
                                      "A pursuer of speed v runs v·t in time t.",
                                    )
                                  : config.curve.format === "field"
                                    ? tiered(
                                        "t is time; every trajectory starts from its seed here.",
                                        "Fields may depend on t.",
                                      )
                                    : undefined
                        }
                        label={
                          key === "min"
                            ? config.curve.format === "cartesian"
                              ? "x from"
                              : "t from"
                            : "to"
                        }
                      >
                        <input
                          value={bounds[key]}
                          onChange={(e) => {
                            setPreset("custom");
                            setBounds({ ...bounds, [key]: e.target.value });
                          }}
                          spellCheck={false}
                        />
                      </Field>
                    ))}
                  </div>
                )}
                {config.curve.format !== "roulette" &&
                  !(config.curve.format === "implicit" && diskMix) &&
                  !ownsShape(config.curve.format) &&
                  scalar(
                    <>
                      Shape parameter <var>a</var>
                    </>,
                    ["curve", "a"],
                    {
                      topic: "shape parameter a",
                      help:
                        config.curve.format === "implicit" && rectangle ? (
                          tiered(
                            "Angle in radians for the artistic blend of the two rectangle modes.",
                            "The weights are cos(a) for (2, 3) and sin(a) for (3, 2). At 0 and π/2 you see each mode alone.",
                          )
                        ) : (
                          <>
                            Use <var>a</var> as an adjustable coefficient in
                            your curve, for example <code>a*cos(t)</code>, then
                            animate it. Expressions without a are unaffected.
                          </>
                        ),
                      name: "Shape parameter a",
                    },
                  )}
                <details {...expressions}>
                  <summary>Expression reference</summary>
                  <p>
                    Use explicit multiplication: <code>2*cos(t)</code>. Supports
                    + − * / ^, parentheses, pi, e, phi, sin, cos, tan, asin,
                    acos, atan, sinh, cosh, tanh, sech, exp, log, ln, sqrt, abs.
                    Angles are radians. Use <var>t</var> (or <var>x</var> for a
                    graph), and <var>a</var> for an adjustable shape
                    coefficient. A vector field uses <var>x</var>, <var>y</var>,
                    and <var>t</var>; an implicit curve uses <var>x</var> and{" "}
                    <var>y</var>. Bounds, numeric parameters such as radii and
                    phases, and animation endpoints accept constant expressions
                    such as 2*pi or -phi; they cannot contain <var>t</var>,{" "}
                    <var>x</var>,<var>y</var>, or <var>a</var>.
                  </p>
                  <p>
                    <code>pi ≈ 3.1415926536</code> · circle constant
                    <br />
                    <code>e ≈ 2.7182818285</code> · natural logarithm base
                    <br />
                    <code>phi ≈ 1.6180339887</code> · golden ratio, (1+√5)/2
                  </p>
                </details>
                {!unparametrized && (
                  <>
                    <Field
                      label="Construct on"
                      topic="construction input"
                      help={tiered(
                        "The curve the construction acts on: the curve itself, or a curve derived from it, drawn faintly.",
                        "A derived curve is evaluated from the curve's definition at every t, never from its drawn points. The evolute cannot feed the evolute or the caustics, which would need the curve's fourth derivative.",
                      )}
                    >
                      <select
                        value={config.input}
                        onChange={(e) =>
                          update({ input: e.target.value as ConstructionInput })
                        }
                      >
                        {(Object.keys(inputOptions) as ConstructionInput[]).map(
                          (k) => (
                            <option
                              key={k}
                              value={k}
                              disabled={!inputAllowed(config.kind, k)}
                            >
                              {inputOptions[k]}
                            </option>
                          ),
                        )}
                      </select>
                    </Field>
                    {usesPole(config.input) && !usesPole(config.kind) && (
                      <div className="pair">
                        {scalar("Pole x", ["pole", "x"])}
                        {scalar("Pole y", ["pole", "y"])}
                      </div>
                    )}
                    {config.input === "offset" &&
                      (config.kind !== "offset" || config.stack.enabled) &&
                      scalar("Offset distance d", ["distance"], {
                        topic: "offset distance",
                        help: "Signed distance along the left normal, within ±100,000. Positive values move to the left of travel.",
                      })}
                  </>
                )}
              </section>
              {!unparametrized && usesPole(config.kind) && (
                <section>
                  <div className="section-label">03 / THE POLE</div>
                  <Field label="Projection">
                    <select
                      value={config.kind}
                      onChange={(e) => {
                        const kind = e.target.value as PoleKind;
                        setPoleKind(kind);
                        update({ kind });
                      }}
                    >
                      {(Object.keys(poleOptions) as PoleKind[]).map((k) => (
                        <option key={k} value={k}>
                          {poleOptions[k].label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <p className="note">
                    {poleOptions[config.kind].note} The pole is independent of
                    the light source and can lie on the curve.
                  </p>
                  <div className="pair">
                    {scalar("Pole x", ["pole", "x"])}
                    {scalar("Pole y", ["pole", "y"])}
                  </div>
                </section>
              )}
              {optical && (
                <section>
                  <div className="section-label">03 / THE LIGHT</div>
                  <Field label="Source">
                    <select
                      value={config.source.kind}
                      onChange={(e) =>
                        update((c) => ({
                          source: {
                            ...c.source,
                            kind: e.target.value as "point" | "parallel",
                          },
                        }))
                      }
                    >
                      <option value="point">Point source</option>
                      <option value="parallel">
                        At infinity · parallel rays
                      </option>
                    </select>
                  </Field>
                  {config.source.kind === "point" && (
                    <Field
                      label="Source coordinates"
                      help={
                        config.source.coordinates === "polar"
                          ? tiered(
                              "Radius r ≥ 0 from the origin, and angle θ in radians, counterclockwise from +x.",
                              "Angles are not wrapped: animate θ from 0 to pi/2 for a quarter orbit.",
                            )
                          : undefined
                      }
                    >
                      <select
                        value={config.source.coordinates ?? "cartesian"}
                        onChange={(e) => {
                          const coordinates = e.target.value as
                            "cartesian" | "polar";
                          setPreset("custom");
                          // Convert the coordinates just entered, not those
                          // from before Go finished evaluating them.
                          void scalarStatus.resolved().then(() =>
                            setConfig((c) => {
                              const position =
                                c.source.coordinates === "polar"
                                  ? {
                                      x:
                                        (c.source.radius ?? 0) *
                                        Math.cos(c.source.theta ?? 0),
                                      y:
                                        (c.source.radius ?? 0) *
                                        Math.sin(c.source.theta ?? 0),
                                    }
                                  : c.source.position;
                              return {
                                ...c,
                                source: {
                                  ...c.source,
                                  coordinates,
                                  position,
                                  radius: Math.hypot(position.x, position.y),
                                  theta: Math.atan2(position.y, position.x),
                                },
                              };
                            }),
                          );
                        }}
                      >
                        <option value="cartesian">Cartesian · x, y</option>
                        <option value="polar">Polar · r, θ</option>
                      </select>
                    </Field>
                  )}
                  {config.source.kind === "point" &&
                  config.source.coordinates === "polar" ? (
                    <div className="pair">
                      {scalar("Source radius r", ["source", "radius"])}
                      {scalar("Source theta θ (radians)", ["source", "theta"])}
                    </div>
                  ) : config.source.kind === "point" ? (
                    <div className="pair">
                      {scalar("Source x", ["source", "position", "x"])}
                      {scalar("Source y", ["source", "position", "y"])}
                    </div>
                  ) : (
                    scalar("Travel direction (degrees)", ["source", "angle"])
                  )}
                  {config.source.kind === "parallel" && (
                    <p className="note">0° travels right; 90° travels up.</p>
                  )}
                  {config.kind === "diacaustic" && (
                    <>
                      <div className="pair">
                        {scalar("Incident index n₁", ["nIncident"])}
                        {scalar("Transmitted n₂", ["nTransmitted"])}
                      </div>
                      <p className="note">
                        Ratio n₁/n₂ ={" "}
                        {formatNumber(config.nIncident / config.nTransmitted)}.
                        Each ray crosses once.
                      </p>
                      <details {...indices}>
                        <summary>How the refractive indices work</summary>
                        <p>
                          The incident index n₁ describes the medium light is
                          leaving; transmitted index n₂ describes the medium it
                          enters. The index is the ratio of the speed of light
                          in vacuum to its phase speed in that medium. Familiar
                          examples are air ≈ 1, water ≈ 1.33, and glass ≈ 1.5;
                          real values depend on material and wavelength.
                        </p>
                        <p>
                          Snell’s law is n₁ sin θ₁ = n₂ sin θ₂, with angles
                          measured from the normal. If n₂ is larger, light bends
                          toward the normal; if smaller, it bends away. Equal
                          indices leave the direction unchanged. When n₁ &gt; n₂
                          and the incident angle exceeds asin(n₂/n₁), there is
                          total internal reflection: amber reflected rays
                          replace transmitted rays at those samples.
                        </p>
                        <p>
                          Either index accepts any finite decimal from{" "}
                          <strong>0.01 through 10</strong>, inclusive, such as
                          1.333. The construction uses only the ratio n₁/n₂, so
                          scaling both equally gives the same rays.
                        </p>
                      </details>
                    </>
                  )}
                </section>
              )}
              {!unparametrized && config.kind === "offset" && (
                <section>
                  <div className="section-label">03 / THE OFFSET</div>
                  <Field label="Offsets">
                    <select
                      value={config.stack.enabled ? "stack" : "single"}
                      onChange={(e) =>
                        update((c) => ({
                          stack: {
                            ...c.stack,
                            enabled: e.target.value === "stack",
                          },
                        }))
                      }
                    >
                      <option value="single">One offset</option>
                      <option value="stack">A stack of offsets</option>
                    </select>
                  </Field>
                  {config.stack.enabled ? (
                    <>
                      <div className="pair">
                        {scalar("First offset distance", ["stack", "from"], {
                          topic: "offset stack distances",
                          help: tiered(
                            "Evenly spaced, ends included, each within ±100,000.",
                            "Positive values move to the left of travel.",
                          ),
                        })}
                        {scalar("Last offset distance", ["stack", "to"])}
                      </div>
                      {number(
                        "Number of offsets",
                        config.stack.count,
                        (count) =>
                          update((c) => ({ stack: { ...c.stack, count } })),
                        {
                          step: 1,
                          min: 2,
                          max: 64,
                          help: "Whole numbers from 2 to 64. Offsets × samples may not exceed 131,072.",
                        },
                      )}
                    </>
                  ) : (
                    scalar("Offset distance d", ["distance"], {
                      topic: "offset distance",
                      help: tiered(
                        "Signed distance along the left normal, within ±100,000.",
                        "Positive moves left of travel, inward on a counterclockwise closed curve; negative moves right.",
                      ),
                    })
                  )}
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={config.circles}
                      onChange={(e) => update({ circles: e.target.checked })}
                    />
                    Generating circles
                  </label>
                  <p className="note">
                    Circles have the largest distance as their radius. Cusps and
                    self-crossings are part of the offset, not errors: it is the
                    full parallel curve, not a trimmed outline.
                  </p>
                </section>
              )}
              {!unparametrized && config.kind === "rolling" && (
                <section>
                  <div className="section-label">
                    03 / THE ROLLING{" "}
                    {config.rolling.shape === "curve" ? "CURVE" : "CIRCLE"}
                  </div>
                  <div className="pair">
                    <Field label="Rolling shape">
                      <select
                        value={config.rolling.shape}
                        onChange={(e) =>
                          update((c) => ({
                            rolling: {
                              ...c.rolling,
                              shape: e.target.value as "circle" | "curve",
                            },
                          }))
                        }
                      >
                        <option value="circle">Circle</option>
                        <option value="curve">Curve · x(t), y(t)</option>
                      </select>
                    </Field>
                    <Field label="Side of the curve">
                      <select
                        value={config.rolling.side}
                        onChange={(e) =>
                          update((c) => ({
                            rolling: {
                              ...c.rolling,
                              side: e.target.value as "left" | "right",
                            },
                          }))
                        }
                      >
                        <option value="left">Left of travel</option>
                        <option value="right">Right of travel</option>
                      </select>
                    </Field>
                  </div>
                  {config.rolling.shape === "curve" ? (
                    <>
                      {(["x", "y"] as const).map((key) => (
                        <Field
                          key={key}
                          label={`Rolling ${key}(t)`}
                          className="equation"
                          topic={key === "x" ? "rolling curve" : undefined}
                          help={
                            key === "x"
                              ? tiered(
                                  "The rolling curve in its own frame, in t (and a).",
                                  "It stays tangent to the base, rolling equal arc lengths on each.",
                                )
                              : undefined
                          }
                        >
                          <input
                            value={config.rolling.curve[key]}
                            onChange={(e) => {
                              const text = e.target.value;
                              update((c) => ({
                                rolling: {
                                  ...c.rolling,
                                  curve: { ...c.rolling.curve, [key]: text },
                                },
                              }));
                            }}
                            spellCheck={false}
                          />
                        </Field>
                      ))}
                      <div className="pair">
                        {scalar("Rolling t from", ["rolling", "curve", "min"])}
                        {scalar("Rolling t to", ["rolling", "curve", "max"])}
                      </div>
                      {scalar(
                        "Contact starts at t",
                        ["rolling", "curve", "start"],
                        {
                          topic: "rolling curve start",
                          help: tiered(
                            "The rolling curve's point that touches the base at its domain start.",
                            "On the left the contact runs toward the end of the rolling curve's domain; on the right, toward its start.",
                          ),
                        },
                      )}
                      <div className="pair">
                        {scalar("Tracing point x", ["rolling", "point", "x"], {
                          topic: "rolling curve tracing point",
                          help: tiered(
                            "Fixed to the rolling curve, within ±100,000.",
                            "It uses the same frame as the rolling x(t), y(t).",
                          ),
                        })}
                        {scalar("Tracing point y", ["rolling", "point", "y"])}
                      </div>
                      <p className="note">
                        On the left, the rolling curve's left side faces the
                        base's left; on the right, the base's right. For a
                        counterclockwise closed curve its left is its inside. A
                        closed rolling curve wraps around; an open one stops at
                        its end or a cusp. Overlaps are part of the roulette.
                      </p>
                    </>
                  ) : (
                    <>
                      <div className="pair">
                        {scalar("Circle radius ρ", ["rolling", "radius"], {
                          topic: "rolling circle radius",
                          help: "Positive and at most 100,000.",
                        })}
                        {scalar("Tracing distance ℓ", ["rolling", "arm"], {
                          topic: "rolling tracing distance",
                          help: tiered(
                            "From the circle's center, 0–100,000.",
                            "ℓ = ρ traces the rim, with cusps on the curve; larger values give loops.",
                          ),
                        })}
                      </div>
                      {scalar("Phase ψ (radians)", ["rolling", "phase"], {
                        topic: "rolling phase",
                        help: tiered(
                          "Turns the tracing arm counterclockwise, in radians.",
                          "At the domain start, before turning, the arm points at the contact.",
                        ),
                      })}
                      <p className="note">
                        On a counterclockwise closed curve the left is the
                        inside. The circle rolls from the domain start and stops
                        at a cusp; where it overlaps the curve, that is still
                        the roulette.
                      </p>
                    </>
                  )}
                </section>
              )}
              {!unparametrized && config.kind === "envelope" && (
                <section>
                  <div className="section-label">03 / THE FAMILY</div>
                  <Field label="Family">
                    <select
                      value={config.envelope.mode}
                      onChange={(e) =>
                        update((c) => ({
                          envelope: {
                            ...c.envelope,
                            mode: e.target.value as
                              "angle" | "chord" | "circle",
                          },
                        }))
                      }
                    >
                      <option value="chord">Chords to a second point</option>
                      <option value="angle">
                        Lines turned to an angle θ(t)
                      </option>
                      <option value="circle">Circles of radius R(t)</option>
                    </select>
                  </Field>
                  {config.envelope.mode === "circle" ? (
                    <>
                      <Field
                        label="Circle radius R(t)"
                        className="equation"
                        topic="circle radius"
                        help={tiered(
                          "Positive, in t (and a); each circle is centered on the curve's point at t.",
                          "Where the radius is not positive there is no circle.",
                        )}
                      >
                        <input
                          value={config.envelope.radius}
                          onChange={(e) => {
                            const radius = e.target.value;
                            update((c) => ({
                              envelope: { ...c.envelope, radius },
                            }));
                          }}
                          spellCheck={false}
                        />
                      </Field>
                      <p className="note">
                        Each circle is drawn with its radii to the touching
                        points. Where |R′| exceeds the curve's speed the circles
                        nest, and the envelope has gaps; a stationary center has
                        no envelope point.
                      </p>
                    </>
                  ) : config.envelope.mode === "chord" ? (
                    <>
                      {(["x", "y"] as const).map((key) => (
                        <Field
                          key={key}
                          label={`Second point ${key}(t)`}
                          className="equation"
                          topic={key === "x" ? "second point" : undefined}
                          help={
                            key === "x"
                              ? tiered(
                                  "The chord's other endpoint, in t (and a), over the curve's domain.",
                                  "With x = cos(a*t), y = sin(a*t) on the unit circle, animate a for the multiplication tables.",
                                )
                              : undefined
                          }
                        >
                          <input
                            value={config.envelope[key]}
                            onChange={(e) => {
                              const text = e.target.value;
                              update((c) => ({
                                envelope: { ...c.envelope, [key]: text },
                              }));
                            }}
                            spellCheck={false}
                          />
                        </Field>
                      ))}
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={config.envelope.extend}
                          onChange={(e) => {
                            const extend = e.target.checked;
                            update((c) => ({
                              envelope: { ...c.envelope, extend },
                            }));
                          }}
                        />
                        Extend chords to full lines
                      </label>
                      <p className="note">
                        Where the two endpoints coincide the chord has no
                        direction, and the envelope has a gap.
                      </p>
                    </>
                  ) : (
                    <>
                      <Field
                        label="Direction angle θ(t)"
                        className="equation"
                        topic="direction angle"
                        help={tiered(
                          "The line's angle in radians, counterclockwise from +x, in t (and a).",
                          "Each line passes through the curve's point at t. A turn by exactly pi gives the same line.",
                        )}
                      >
                        <input
                          value={config.envelope.angle}
                          onChange={(e) => {
                            const angle = e.target.value;
                            update((c) => ({
                              envelope: { ...c.envelope, angle },
                            }));
                          }}
                          spellCheck={false}
                        />
                      </Field>
                      <p className="note">
                        Lines are unbounded and drawn across the view. Parallel
                        neighbors meet at infinity, so the envelope has gaps
                        there.
                      </p>
                    </>
                  )}
                </section>
              )}
              {!unparametrized && config.kind === "inversion" && (
                <section>
                  <div className="section-label">03 / THE INVERSION</div>
                  <div className="pair">
                    {scalar("Inversion center x", ["inversion", "center", "x"])}
                    {scalar("Inversion center y", ["inversion", "center", "y"])}
                  </div>
                  {scalar("Inversion radius R", ["inversion", "radius"], {
                    topic: "inversion radius",
                    help: tiered(
                      "Positive, at most 100,000. Points at distance R from the center stay fixed.",
                      "A point's distance from the center times its image's is R².",
                    ),
                  })}
                  <p className="note">
                    {config.input === "curve"
                      ? "Each segment joins a point of the curve to its image, along a ray from the center."
                      : "Each segment joins a point of the curve's " +
                        config.input +
                        " to its image, along a ray from the center."}{" "}
                    The image is left open where it runs off to infinity.
                  </p>
                </section>
              )}
              {!unparametrized && config.kind === "involute" && (
                <section>
                  {scalar("Initial string offset c", ["offset"], {
                    topic: "initial string offset",
                    help: "Arc length starts at the domain minimum. The offset selects a member of the involute family.",
                  })}
                </section>
              )}
              <section>
                <div className="section-label">
                  {!unparametrized &&
                  (optical ||
                    usesPole(config.kind) ||
                    config.kind === "offset" ||
                    config.kind === "rolling" ||
                    config.kind === "envelope" ||
                    config.kind === "inversion")
                    ? "04"
                    : "03"}{" "}
                  / THE DRAWING
                </div>
                {number(
                  "Construction lines",
                  config.lines,
                  (n) => update({ lines: n }),
                  {
                    step: 1,
                    min: 2,
                    max: Math.min(2048, config.samples),
                    help: "Whole numbers from 2 to 2,048, no more than the samples. Dense drawings slow interaction and export.",
                  },
                )}
                {optical && (
                  <Field label="Ray length" value={`${formatNumber(length)}×`}>
                    <input
                      type="range"
                      min=".1"
                      max="3"
                      step=".1"
                      value={length}
                      onChange={(e) => setLength(+e.target.value)}
                    />
                  </Field>
                )}
                {optical && (
                  <StopAtCaustic
                    checked={stopAtCaustic}
                    onChange={setStopAtCaustic}
                    help={tiered(
                      "Each ray ends at its caustic point, or at the ray length if that comes first.",
                      "A ray whose caustic point is virtual extends dashed behind the curve to that point, and runs as far ahead; other rays have no extension. A ray with no caustic point, such as one totally reflected, runs the full length.",
                    )}
                  />
                )}
                <PlanarLayers
                  config={config}
                  layers={layers}
                  onChange={(key, visible) =>
                    setLayers((current) => ({ ...current, [key]: visible }))
                  }
                />
                <LineWeightField value={weight} onChange={setWeight} />
                {!unparametrized &&
                  number(
                    "Numerical samples",
                    config.samples,
                    (n) => update({ samples: n }),
                    { step: 1, min: 64, max: 32768, help: samplesHelp },
                  )}
                {refinable && (
                  <RefineBetweenSamples
                    checked={!!config.adaptive}
                    onChange={(adaptive) => update({ adaptive })}
                    refined={
                      result?.adaptive && Object.values(result.adaptive).flat()
                    }
                    view={{
                      checked: !!config.adaptiveView,
                      onChange: (adaptiveView) => update({ adaptiveView }),
                      help: viewHelp,
                    }}
                    frame={{
                      checked: !!config.adaptiveFrame,
                      // Left out when off, as in a study made before it.
                      onChange: (on) =>
                        update({ adaptiveFrame: on || undefined }),
                      help: frameHelp,
                    }}
                  />
                )}
              </section>
            </FieldErrorContext.Provider>
            {error && !claimedHere && <StudyError message={error} />}
            <PlanarProbePanel
              config={config}
              frame={
                // While an animation holds or moves the probe, the readout
                // describes the frame it shows.
                animation?.probe !== undefined
                  ? animation.frame
                  : probing && !busy
                    ? frame
                    : null
              }
              probe={probe}
              onProbe={setProbe}
              animating={!!animation && !animation.complete}
              at={animation?.probe !== undefined ? animation.probe : heldProbe}
              moving={animation?.probe !== undefined}
              away={animation?.probeAway}
              dark={dark}
              suspended={!!family?.enabled}
            />
            <FamilyPanel
              study={snapshot()}
              value={family}
              state={familyState}
              pending={scalarStates.some((s) => s.pending)}
              fieldError={fieldError}
              onChange={(update) => {
                setPreset("custom");
                const next = update(family);
                if (family?.enabled && !next.enabled) {
                  setRestoredCamera({
                    reset: reset + 1,
                    camera: camera.current,
                  });
                  setReset(reset + 1);
                }
                setFamily(update);
              }}
            />
            <div hidden={!!family?.enabled}>
              <AnimationPanel
                suspended={!!family?.enabled}
                getCurrentView={() => manualView.current}
                getFocus={() => viewRef.current}
                refineView={refineView}
                onShowCamera={(camera) => {
                  setRestoredCamera({ reset: reset + 1, camera });
                  setReset(reset + 1);
                }}
                dark={dark}
                scheme={scheme}
                layers={layers}
                weight={weight}
                probe={probing ? probe : null}
                frame={frame}
                client={client}
                length={length}
                stopAtCaustic={stopAtCaustic}
                revision={JSON.stringify([
                  config,
                  bounds,
                  length,
                  stopAtCaustic,
                  active,
                  journey.requested,
                  atlasWaiting,
                  probing,
                  family?.enabled,
                  eventSelection,
                ])}
                disabled={!!family?.enabled || busy || !!error}
                onView={setAnimation}
                onRunning={setAnimationRunning}
                onReveal={revealPlot}
                settings={animationSettings}
                onSettingsReady={setAnimationSettingsReady}
                restore={animationHeld ? null : restoredAnimation}
              />
            </div>
            {family?.enabled && (
              <AnimationPanel
                family={{
                  settings: family,
                  members: drawnMembers ?? [],
                  onAnimation: (patch) => {
                    setPreset("custom");
                    setFamily((previous) => {
                      if (!previous) return previous;
                      const animation = {
                        ...defaultFamilyAnimation,
                        width: Math.min(3, previous.count),
                        ...previous.animation,
                      };
                      return {
                        ...previous,
                        animation: {
                          ...animation,
                          // A function patches the latest setup.
                          ...(typeof patch === "function"
                            ? patch(animation)
                            : patch),
                        },
                      };
                    });
                  },
                }}
                frame={familyFrame ?? null}
                client={client}
                length={length}
                stopAtCaustic={stopAtCaustic}
                revision={familyRevision}
                disabled={
                  !familyReady ||
                  scalarStates.some((s) => s.pending || !!s.error)
                }
                dark={dark}
                scheme={scheme}
                layers={layers}
                weight={weight}
                probe={null}
                getCurrentView={() => familyView.current}
                getFocus={() => viewRef.current}
                refineView={refineView}
                // A phrase's key view becomes the family's own camera; the
                // drawing takes it as it mounts again.
                onShowCamera={(next) => {
                  setFamily((previous) =>
                    previous?.enabled
                      ? { ...previous, camera: next }
                      : previous,
                  );
                  setFamilyShown((n) => n + 1);
                }}
                onView={setAnimation}
                onRunning={setAnimationRunning}
                onReveal={revealPlot}
              />
            )}
            <AboutSite />
          </aside>
        </ScalarStatus.Provider>
        <article>
          <div className="plot-heading">
            <div>
              <div className="eyebrow">
                {preset === "custom"
                  ? "YOUR OWN EXPLORATION"
                  : presets[+preset].note}
              </div>
              <h1>{info.title}</h1>
              {/* The one member control: while one member is shown alone,
                  or while the complete family draws the selected member's
                  construction (not every member's). A refused family has
                  no members to step through. */}
              {family?.enabled &&
                (family.presentation === "selected" ||
                  (!family.allConstruction &&
                    planarEngravingConstruction(config).some(
                      (key) => layers[key],
                    ))) &&
                familyTargets(config).length > 0 &&
                !(familyState.error && !familyState.members.length) && (
                  <MemberStepper
                    members={familyState.members}
                    count={family.count}
                    selected={family.selected}
                    parameter={
                      familyTargets(config).find(
                        (t) => t.target === family.target,
                      )?.label ?? "Parameter"
                    }
                    pending={familyState.pending}
                    onSelect={(selected) => {
                      setPreset("custom");
                      setFamily(
                        (previous) => previous && { ...previous, selected },
                      );
                    }}
                  />
                )}
            </div>
            <button
              className="fit"
              disabled={
                !!(family?.enabled ? familyPlayback : animation) &&
                !(family?.enabled ? familyPlayback : animation)!.complete
              }
              onClick={() =>
                animation ? setRefit(refit + 1) : setReset(reset + 1)
              }
            >
              ↔ Fit view
            </button>
          </div>
          <div
            className="plot-wrap"
            ref={plotWrap}
            aria-busy={drawingBusy}
            // The probe while it is on, and stopped rays, as an example's
            // fingerprint records them (examples/index.ts).
            data-probe={probing ? JSON.stringify(probe) : undefined}
            data-stop={stopAtCaustic ? "true" : undefined}
            data-family={family?.enabled ? JSON.stringify(family) : undefined}
            data-opening-layers={
              preset !== "custom" && presets[+preset]?.layers
                ? JSON.stringify(
                    Object.fromEntries(
                      Object.keys(presets[+preset].layers!).map((key) => [
                        key,
                        layers[key as keyof Layers],
                      ]),
                    ),
                  )
                : undefined
            }
          >
            {family?.enabled && familyFrame && familyDrawing ? (
              <FamilyDrawing
                key={`family-${restoredAnimation?.id ?? 0}-${familyShown}`}
                family={familyDrawing}
                animation={familyPlayback}
                refit={refit}
                onViewport={(view) => {
                  familyView.current = view;
                }}
                result={familyFrame.result}
                config={config}
                layers={layers}
                weight={weight}
                dark={dark}
                scheme={scheme}
                length={length}
                stop={stopAtCaustic}
                reset={reset}
                initialCamera={{
                  reset,
                  camera: family.camera ?? camera.current,
                }}
                onCamera={(next) =>
                  setFamily((previous) => {
                    if (!previous?.enabled) return previous;
                    const before = previous.camera ?? camera.current;
                    return before.x === next.x &&
                      before.y === next.y &&
                      before.zoom === next.zoom
                      ? previous
                      : { ...previous, camera: next };
                  })
                }
                refineView={refineView}
                onFocus={onFocus}
              />
            ) : family?.enabled ? (
              <div className="loading">
                {familyState.pending
                  ? null
                  : (familyState.members[family.selected]?.error ??
                    familyState.error ??
                    "No family members are available. Your source study is kept.")}
              </div>
            ) : result && shown ? (
              <Plot
                onViewport={(view) => {
                  manualView.current = view;
                }}
                initialCamera={restoredCamera}
                onCamera={(c) => {
                  camera.current = c;
                }}
                result={result}
                config={shown.config}
                layers={layers}
                weight={weight}
                probe={heldProbe}
                refineView={refineView}
                onFocus={onFocus}
                dark={dark}
                scheme={scheme}
                length={animation?.length ?? length}
                stop={animation?.stop ?? stopAtCaustic}
                reset={reset}
                refit={refit}
                animation={animation}
              />
            ) : (
              <div className="loading">
                {error
                  ? "Check the study definition to begin."
                  : "Preparing the numerical engine…"}
              </div>
            )}
            {frame && error && (
              <span className="stale-study">Previous valid study</span>
            )}
            {family?.enabled
              ? drawingBusy && <EngravingProgressBar {...familyState} />
              : drawingBusy &&
                result && <span className="computing">Computing…</span>}
            {animation?.phrase && !family?.enabled && (
              <PhraseCaption phrase={animation.phrase} />
            )}
            <div className="plot-meta">
              <div className="legend">
                <LegendEntries
                  entries={[
                    {
                      key: "base",
                      shown: drawn.base,
                      content: (
                        <>
                          <span className="base-dot" />
                          {drawnFormat === "implicit"
                            ? drawnMembrane
                              ? "Curve u = c"
                              : "Curve F = c"
                            : drawnFormat === "attractor"
                              ? "Visit density"
                              : "Base curve"}
                        </>
                      ),
                    },
                    ...(drawnFormat === "attractor"
                      ? []
                      : [
                          {
                            key: "derived",
                            shown: drawn.derived,
                            content: (
                              <>
                                <span className="derived-dot" />
                                {drawnFormat === "implicit"
                                  ? "Other levels"
                                  : (displayFrame?.config ?? config).kind}
                              </>
                            ),
                          },
                        ]),
                  ]}
                />
              </div>
              <span>
                {animation?.complete
                  ? "Drag to pan · scroll or pinch to zoom · keys: arrows, + / −, Home · Back to study restores your study"
                  : animation
                    ? "Animation camera · Stop restores manual framing"
                    : "Drag to pan · scroll or pinch to zoom · keys: arrows, + / −, Home"}
              </span>
            </div>
          </div>
          {eventStrip}
          {!narrow && behind}
        </article>
        {narrow && <div className="behind">{behind}</div>}
      </NotebookMain>
    </div>
  );
}
const LoomPreview = lazy(() =>
  import("./loom/Preview").then((m) => ({ default: m.LoomPreview })),
);
const GardenPreview = lazy(() =>
  import("./garden/Preview").then((m) => ({ default: m.GardenPreview })),
);
const LacePreview = lazy(() =>
  import("./lace/Preview").then((m) => ({ default: m.LacePreview })),
);
const ShortenPreview = lazy(() =>
  import("./shorten/Preview").then((m) => ({ default: m.ShortenPreview })),
);
// The Mandelbrot and Julia sets, loaded when an example or link opens them.
const EscapePreview = lazy(() =>
  import("./escape/Preview").then((m) => ({ default: m.EscapePreview })),
);
// Newton basins, likewise.
const NewtonPreview = lazy(() =>
  import("./newton/Preview").then((m) => ({ default: m.NewtonPreview })),
);
// Recursive geometry, likewise.
const RecursivePreview = lazy(() =>
  import("./recursive/Preview").then((m) => ({ default: m.RecursivePreview })),
);
const ThreeBodyPreview = lazy(() =>
  import("./threebody/Preview").then((m) => ({ default: m.ThreeBodyPreview })),
);
const SpacePreview = lazy(() =>
  import("./threebody/SpacePreview").then((m) => ({
    default: m.SpacePreview,
  })),
);
const ZoetropePreview = lazy(() =>
  import("./zoetrope/Preview").then((m) => ({ default: m.ZoetropePreview })),
);
const ZoetropeWorkshop = lazy(() =>
  import("./zoetrope/Workshop").then((m) => ({ default: m.ZoetropeWorkshop })),
);
const PathWorkshop = lazy(() =>
  import("./paths/Workshop").then((m) => ({ default: m.PathWorkshop })),
);
const ReliefWorkshop = lazy(() =>
  import("./relief/Workshop").then((m) => ({ default: m.ReliefWorkshop })),
);
const SurfaceWorkshop = lazy(() =>
  import("./surfaces/Workshop").then((m) => ({ default: m.SurfaceWorkshop })),
);
const SpatialApp = lazy(() => import("./spatial/SpatialApp"));
const SpatialAtlasPreview = lazy(() => import("./spatial/AtlasPreview"));
const HarmonicFitPreview = lazy(() => import("./spatial/HarmonicFitPreview"));
const TesseractAtlasPreview = lazy(() => import("./tesseract/AtlasPreview"));
const TesseractApp = lazy(() => import("./tesseract/App"));
const RecursiveSolidPreview = lazy(() =>
  import("./recursive-solid/Preview").then((m) => ({
    default: m.RecursiveSolidPreview,
  })),
);
const RecursiveWorkshop = lazy(() =>
  import("./recursive-solid/Workshop").then((m) => ({
    default: m.RecursiveWorkshop,
  })),
);
const OloidPreview = lazy(() =>
  import("./oloid/Preview").then((m) => ({ default: m.OloidPreview })),
);
const OloidWorkshop = lazy(() =>
  import("./oloid/Workshop").then((m) => ({ default: m.OloidWorkshop })),
);
const SectionWorkshop = lazy(() =>
  import("./sections/Workshop").then((m) => ({ default: m.SectionWorkshop })),
);
type NotebookKind = "2d" | "3d" | "4d";
const canonicalOrigin = "https://tangent-garden.isaacvelando.com";
const notebookKind = (): NotebookKind => {
  const study = new URLSearchParams(location.search).get("study");
  return study === "3d" || study === "4d" ? study : "2d";
};
function Notebook() {
  const focusRequest = useRef<FocusRequest>(false);
  const theme = useTheme();
  const [excursion, setExcursion] = useState<JourneyRequest | null>(null);
  const sourceSnapshot = useRef<() => PlanarStudy>(() => opening);
  const overlayBase = useRef<PlanarStudy>(opening);
  const planarContainer = useRef<HTMLDivElement>(null);
  const planarQuiet = useQuietFocus(planarContainer);
  const [atlas, setAtlas] = useState<AtlasRequest | null>(null);
  const [spatialAtlas, setSpatialAtlas] = useState<SpatialAtlasRequest | null>(
    null,
  );
  const [tesseractAtlas, setTesseractAtlas] =
    useState<TesseractAtlasRequest | null>(null);
  const [fit, setFit] = useState<FourierFitRequest | null>(null);
  const [spatialFit, setSpatialFit] = useState<HarmonicFitEntry | null>(null);
  const [loom, setLoom] = useState<LoomEntry | null>(null);
  const [garden, setGarden] = useState<GardenEntry | null>(null);
  const [lace, setLace] = useState<LaceEntry | null>(null);
  const [shorten, setShorten] = useState<ShortenEntry | null>(null);
  const [escape, setEscape] = useState<EscapeEntry | null>(null);
  const [newton, setNewton] = useState<NewtonEntry | null>(null);
  const [recursive, setRecursive] = useState<RecursiveEntry | null>(null);
  const [threeBody, setThreeBody] = useState<ThreeBodyEntry | null>(null);
  const [spaceThreeBody, setSpaceThreeBody] =
    useState<SpaceThreeBodyEntry | null>(null);
  const [pathWorkshop, setPathWorkshop] = useState<PathWorkshopEntry | null>(
    null,
  );
  const [zoetrope, setZoetrope] = useState<ZoetropeEntry | null>(null);
  const [zoetropeWorkshop, setZoetropeWorkshop] =
    useState<ZoetropeWorkshopEntry | null>(null);
  const [reliefWorkshop, setReliefWorkshop] =
    useState<ReliefWorkshopEntry | null>(null);
  const [surfaceWorkshop, setSurfaceWorkshop] =
    useState<SurfaceWorkshopEntry | null>(null);
  const [sectionWorkshop, setSectionWorkshop] =
    useState<SectionWorkshopEntry | null>(null);
  const [recursiveSolid, setRecursiveSolid] =
    useState<RecursiveSolidEntry | null>(null);
  const [recursiveWorkshop, setRecursiveWorkshop] =
    useState<RecursiveWorkshopEntry | null>(null);
  const [oloid, setOloid] = useState<OloidEntry | null>(null);
  const [oloidWorkshop, setOloidWorkshop] = useState<OloidWorkshopEntry | null>(
    null,
  );
  // An overlay study holds the notebooks beneath it inert.
  const overlay =
    !!oloidWorkshop ||
    !!oloid ||
    !!recursiveWorkshop ||
    !!recursiveSolid ||
    !!sectionWorkshop ||
    !!surfaceWorkshop ||
    !!reliefWorkshop ||
    !!pathWorkshop ||
    !!zoetropeWorkshop ||
    !!zoetrope ||
    !!spaceThreeBody ||
    !!threeBody ||
    !!excursion ||
    !!atlas ||
    !!spatialAtlas ||
    !!tesseractAtlas ||
    !!fit ||
    !!spatialFit ||
    !!loom ||
    !!garden ||
    !!lace ||
    !!shorten ||
    !!escape ||
    !!newton ||
    !!recursive;
  const [adoptions, setAdoptions] = useState<
    Partial<Record<NotebookKind, AdoptedJourney>>
  >({});
  const adoptionId = useRef(0);
  // A loop from Draw a loop for the 4D root journey's source path.
  const [drawnLoop, setDrawnLoop] = useState<DrawnLoop | undefined>();
  const restoreFocus = useRef<(() => void) | null>(null);
  // Make physical over a three-body study gives focus back to that study,
  // which stays open beneath it, as the zoetrope does, and as the zoetrope's
  // own print gives it back to the zoetrope.
  const restoreBeneath = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (
      !pathWorkshop &&
      !zoetropeWorkshop &&
      !reliefWorkshop &&
      !recursiveWorkshop &&
      !oloidWorkshop &&
      restoreBeneath.current
    ) {
      const focus = restoreBeneath.current;
      restoreBeneath.current = null;
      focus();
    }
  }, [
    pathWorkshop,
    zoetropeWorkshop,
    zoetrope,
    reliefWorkshop,
    recursiveWorkshop,
    oloidWorkshop,
  ]);
  useLayoutEffect(() => {
    if (!overlay && restoreFocus.current) {
      const focus = restoreFocus.current;
      restoreFocus.current = null;
      focus();
    }
  }, [
    excursion,
    atlas,
    spatialAtlas,
    tesseractAtlas,
    fit,
    spatialFit,
    loom,
    garden,
    lace,
    shorten,
    threeBody,
    escape,
    newton,
    recursive,
    spaceThreeBody,
    recursiveSolid,
    recursiveWorkshop,
    oloid,
    oloidWorkshop,
    pathWorkshop,
    zoetropeWorkshop,
    zoetrope,
    reliefWorkshop,
    surfaceWorkshop,
    sectionWorkshop,
  ]);
  const initial = notebookKind();
  const [mode, setMode] = useState<NotebookKind>(initial);
  const [seen, setSeen] = useState({
    "2d": initial === "2d",
    "3d": initial === "3d",
    "4d": initial === "4d",
  });
  const show = (next: NotebookKind) => {
    setSeen((s) => ({ ...s, [next]: true }));
    setMode(next);
  };
  const choose = (next: NotebookKind, via: "keyboard" | "pointer") => {
    if (next === mode) return;
    setAtlas(null);
    setSpatialAtlas(null);
    setTesseractAtlas(null);
    setFit(null);
    setSpatialFit(null);
    setLoom(null);
    setGarden(null);
    setLace(null);
    setShorten(null);
    setThreeBody(null);
    setEscape(null);
    setNewton(null);
    setRecursive(null);
    setSpaceThreeBody(null);
    setRecursiveSolid(null);
    setRecursiveWorkshop(null);
    setOloid(null);
    setOloidWorkshop(null);
    setPathWorkshop(null);
    setZoetrope(null);
    setZoetropeWorkshop(null);
    setReliefWorkshop(null);
    setSurfaceWorkshop(null);
    setSectionWorkshop(null);
    setExcursion(null);
    focusRequest.current = via;
    show(next);
    const url = new URL(location.href);
    if (next === "2d") url.searchParams.delete("study");
    else url.searchParams.set("study", next);
    history.pushState(null, "", url);
  };
  // Each notebook is its own canonical address, matching public/sitemap.xml.
  useEffect(() => {
    const url = new URL("/", canonicalOrigin);
    if (mode !== "2d") url.searchParams.set("study", mode);
    document
      .querySelector('link[rel="canonical"]')
      ?.setAttribute("href", url.href);
    document
      .querySelector('meta[property="og:url"]')
      ?.setAttribute("content", url.href);
  }, [mode]);
  useEffect(() => {
    const pop = () => {
      setExcursion(null);
      setAtlas(null);
      setSpatialAtlas(null);
      setTesseractAtlas(null);
      setFit(null);
      setSpatialFit(null);
      setLoom(null);
      setGarden(null);
      setLace(null);
      setShorten(null);
      setThreeBody(null);
      setEscape(null);
      setNewton(null);
      setRecursive(null);
      setSpaceThreeBody(null);
      setRecursiveSolid(null);
      setRecursiveWorkshop(null);
      setOloid(null);
      setOloidWorkshop(null);
      setPathWorkshop(null);
      setZoetrope(null);
      setZoetropeWorkshop(null);
      setReliefWorkshop(null);
      setSurfaceWorkshop(null);
      setSectionWorkshop(null);
      show(notebookKind());
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);
  // A study link in the fragment opens in its notebook. The fragment is then
  // removed, so later edits never sit under a link to the original.
  const [shared, setShared] = useState<
    Partial<Record<NotebookKind, SharedStudy>>
  >({});
  const links = useRef(0);
  useEffect(() => {
    const receive = async () => {
      const token = linkToken(location.hash);
      if (token === null) return;
      setExcursion(null);
      setAtlas(null);
      setSpatialAtlas(null);
      setTesseractAtlas(null);
      setFit(null);
      setSpatialFit(null);
      setLoom(null);
      setGarden(null);
      setLace(null);
      setShorten(null);
      setThreeBody(null);
      setEscape(null);
      setNewton(null);
      setRecursive(null);
      setSpaceThreeBody(null);
      setRecursiveSolid(null);
      setRecursiveWorkshop(null);
      setOloid(null);
      setOloidWorkshop(null);
      setPathWorkshop(null);
      setZoetrope(null);
      setZoetropeWorkshop(null);
      setReliefWorkshop(null);
      setSurfaceWorkshop(null);
      setSectionWorkshop(null);
      const id = ++links.current;
      let next: { notebook: NotebookKind; link: SharedStudy };
      try {
        const { notebook, study } = await readStudyLink(token);
        next = { notebook, link: { id, study } };
      } catch (e) {
        const error =
          e instanceof LinkError ? e.message : "This link could not be read.";
        next = { notebook: notebookKind(), link: { id, error } };
      }
      // A later link replaces one still being read.
      if (id !== links.current) return;
      const url = new URL(location.href);
      url.hash = "";
      if (next.notebook === "2d") url.searchParams.delete("study");
      else url.searchParams.set("study", next.notebook);
      history.replaceState(null, "", url);
      show(next.notebook);
      // A lazy notebook must consume only the latest whole-study request.
      // Otherwise an adoption queued before this link could overwrite it
      // when the target module eventually mounts.
      if (next.link.error === undefined)
        setAdoptions((a) => ({ ...a, [next.notebook]: undefined }));
      setShared((s) => ({ ...s, [next.notebook]: next.link }));
    };
    void receive();
    window.addEventListener("hashchange", receive);
    return () => window.removeEventListener("hashchange", receive);
  }, []);
  return (
    <NotebookContext.Provider value={{ mode, choose, focusRequest }}>
      <ReliefWorkshopContext.Provider value={{ begin: setReliefWorkshop }}>
        <FourierFitContext.Provider value={{ begin: setFit }}>
          <AtlasContext.Provider
            value={{
              begin: setAtlas,
              beginSpatial: setSpatialAtlas,
              beginTesseract: setTesseractAtlas,
            }}
          >
            <JourneyContext.Provider
              value={{
                active: overlay,
                begin: (request) => {
                  overlayBase.current = structuredClone(
                    sourceSnapshot.current(),
                  );
                  setExcursion(request);
                },
              }}
            >
              {loom && (
                <div
                  className={theme.dark ? "app dark" : "app"}
                  style={{ ...theme.style, display: "contents" }}
                >
                  <Suspense
                    fallback={
                      <div className="loom-loading" role="status">
                        Opening the complex loom…
                      </div>
                    }
                  >
                    <LoomPreview
                      key={shared["2d"]?.id ?? "local"}
                      entry={loom}
                      onReturn={(via) => {
                        restoreFocus.current = () => loom.restoreFocus(via);
                        setLoom(null);
                      }}
                    />
                  </Suspense>
                </div>
              )}
              {spaceThreeBody && (
                <div
                  className={theme.dark ? "app dark" : "app"}
                  style={{ ...theme.style, display: "contents" }}
                >
                  <Suspense
                    fallback={
                      <div className="loom-loading" role="status">
                        Opening three bodies in space…
                      </div>
                    }
                  >
                    <PathWorkshopContext.Provider
                      value={{ begin: setPathWorkshop }}
                    >
                      <SpacePreview
                        key={shared["3d"]?.id ?? "local"}
                        entry={spaceThreeBody}
                        onReturn={(via) => {
                          restoreFocus.current = () =>
                            spaceThreeBody.restoreFocus(via);
                          setSpaceThreeBody(null);
                        }}
                      />
                    </PathWorkshopContext.Provider>
                  </Suspense>
                </div>
              )}
              {recursiveSolid && (
                <div
                  className={theme.dark ? "app dark" : "app"}
                  style={{ ...theme.style, display: "contents" }}
                >
                  <Suspense
                    fallback={
                      <div className="loom-loading" role="status">
                        Opening the Menger construction…
                      </div>
                    }
                  >
                    <RecursiveWorkshopContext.Provider
                      value={{ begin: setRecursiveWorkshop }}
                    >
                      <RecursiveSolidPreview
                        key={shared["3d"]?.id ?? "local"}
                        entry={recursiveSolid}
                        onReturn={(via) => {
                          restoreFocus.current = () =>
                            recursiveSolid.restoreFocus(via);
                          setRecursiveSolid(null);
                        }}
                      />
                    </RecursiveWorkshopContext.Provider>
                  </Suspense>
                </div>
              )}
              {oloid && (
                <div
                  className={theme.dark ? "app dark" : "app"}
                  style={{ ...theme.style, display: "contents" }}
                >
                  <Suspense
                    fallback={
                      <div className="loom-loading" role="status">
                        Opening the rolling oloid…
                      </div>
                    }
                  >
                    <OloidWorkshopContext.Provider
                      value={{ begin: setOloidWorkshop }}
                    >
                      <OloidPreview
                        key={shared["3d"]?.id ?? "local"}
                        entry={oloid}
                        onReturn={(via) => {
                          restoreFocus.current = () => oloid.restoreFocus(via);
                          setOloid(null);
                        }}
                      />
                    </OloidWorkshopContext.Provider>
                  </Suspense>
                </div>
              )}
              {oloidWorkshop && (
                <div
                  className={theme.dark ? "app dark" : "app"}
                  style={{ ...theme.style, display: "contents" }}
                >
                  <Suspense
                    fallback={
                      <div className="loom-loading" role="status">
                        Opening Make physical…
                      </div>
                    }
                  >
                    <OloidWorkshop
                      key={shared["3d"]?.id ?? "local"}
                      entry={oloidWorkshop}
                      onReturn={(settings, via) => {
                        oloidWorkshop.keep(settings);
                        restoreBeneath.current = () =>
                          oloidWorkshop.restoreFocus(via);
                        setOloidWorkshop(null);
                      }}
                    />
                  </Suspense>
                </div>
              )}
              {recursiveWorkshop && (
                <div
                  className={theme.dark ? "app dark" : "app"}
                  style={{ ...theme.style, display: "contents" }}
                >
                  <Suspense
                    fallback={
                      <div className="loom-loading" role="status">
                        Opening Make physical…
                      </div>
                    }
                  >
                    <RecursiveWorkshop
                      key={shared["3d"]?.id ?? "local"}
                      entry={recursiveWorkshop}
                      onReturn={(settings, via) => {
                        recursiveWorkshop.keep(settings);
                        // Focus returns to the study beneath as soon as the
                        // workshop closes.
                        restoreBeneath.current = () =>
                          recursiveWorkshop.restoreFocus(via);
                        setRecursiveWorkshop(null);
                      }}
                    />
                  </Suspense>
                </div>
              )}
              {sectionWorkshop && (
                <div
                  className={theme.dark ? "app dark" : "app"}
                  style={{ ...theme.style, display: "contents" }}
                >
                  <Suspense
                    fallback={
                      <div className="loom-loading" role="status">
                        Opening Make physical…
                      </div>
                    }
                  >
                    <SectionWorkshop
                      key={shared["4d"]?.id ?? "local"}
                      entry={sectionWorkshop}
                      onReturn={(settings, via) => {
                        sectionWorkshop.keep(settings);
                        restoreFocus.current = () =>
                          sectionWorkshop.restoreFocus(via);
                        setSectionWorkshop(null);
                      }}
                    />
                  </Suspense>
                </div>
              )}
              {surfaceWorkshop && (
                <div
                  className={theme.dark ? "app dark" : "app"}
                  style={{ ...theme.style, display: "contents" }}
                >
                  <Suspense
                    fallback={
                      <div className="loom-loading" role="status">
                        Opening Make physical…
                      </div>
                    }
                  >
                    <SurfaceWorkshop
                      key={shared["3d"]?.id ?? "local"}
                      entry={surfaceWorkshop}
                      onReturn={(settings, via) => {
                        surfaceWorkshop.keep(settings);
                        restoreFocus.current = () =>
                          surfaceWorkshop.restoreFocus(via);
                        setSurfaceWorkshop(null);
                        setSectionWorkshop(null);
                      }}
                    />
                  </Suspense>
                </div>
              )}
              {pathWorkshop && (
                <div
                  className={theme.dark ? "app dark" : "app"}
                  style={{ ...theme.style, display: "contents" }}
                >
                  <Suspense
                    fallback={
                      <div className="loom-loading" role="status">
                        Opening Make physical…
                      </div>
                    }
                  >
                    <PathWorkshop
                      key={shared[pathWorkshop.notebook]?.id ?? "local"}
                      entry={pathWorkshop}
                      onReturn={(settings, via) => {
                        pathWorkshop.keep(settings);
                        // Over a three-body study, focus returns to it as
                        // soon as the workshop closes; over a notebook, once
                        // every overlay has.
                        if (threeBody || spaceThreeBody)
                          restoreBeneath.current = () =>
                            pathWorkshop.restoreFocus(via);
                        else
                          restoreFocus.current = () =>
                            pathWorkshop.restoreFocus(via);
                        setPathWorkshop(null);
                      }}
                    />
                  </Suspense>
                </div>
              )}
              {zoetrope && (
                <div
                  className={theme.dark ? "app dark" : "app"}
                  style={{ ...theme.style, display: "contents" }}
                >
                  <Suspense
                    fallback={
                      <div className="loom-loading" role="status">
                        Opening the zoetrope…
                      </div>
                    }
                  >
                    <ZoetropeWorkshopContext.Provider
                      value={{ begin: setZoetropeWorkshop }}
                    >
                      <ZoetropePreview
                        key={shared["2d"]?.id ?? "local"}
                        entry={zoetrope}
                        onReturn={(settings, via) => {
                          zoetrope.keep(settings);
                          // Over its three-body study, which takes the focus.
                          restoreBeneath.current = () =>
                            zoetrope.restoreFocus(via);
                          setZoetrope(null);
                        }}
                      />
                    </ZoetropeWorkshopContext.Provider>
                  </Suspense>
                </div>
              )}
              {zoetropeWorkshop && (
                <div
                  className={theme.dark ? "app dark" : "app"}
                  style={{ ...theme.style, display: "contents" }}
                >
                  <Suspense
                    fallback={
                      <div className="loom-loading" role="status">
                        Opening Make physical…
                      </div>
                    }
                  >
                    <ZoetropeWorkshop
                      key={shared["2d"]?.id ?? "local"}
                      entry={zoetropeWorkshop}
                      onReturn={(settings, via) => {
                        zoetropeWorkshop.keep(settings);
                        restoreBeneath.current = () =>
                          zoetropeWorkshop.restoreFocus(via);
                        setZoetropeWorkshop(null);
                      }}
                    />
                  </Suspense>
                </div>
              )}
              {reliefWorkshop && (
                <div
                  className={theme.dark ? "app dark" : "app"}
                  style={{ ...theme.style, display: "contents" }}
                >
                  <Suspense
                    fallback={
                      <div className="loom-loading" role="status">
                        Opening Make physical…
                      </div>
                    }
                  >
                    <ReliefWorkshop
                      key={
                        shared[
                          reliefWorkshop.source.kind === "receiver"
                            ? "3d"
                            : "2d"
                        ]?.id ?? "local"
                      }
                      entry={reliefWorkshop}
                      onReturn={(settings, source, via) => {
                        reliefWorkshop.keep(settings, source);
                        // Over the loom, the garden, curves that smooth
                        // themselves, recursive geometry, the Mandelbrot and
                        // Julia sets or Newton basins, focus returns to it as soon
                        // as the workshop closes; over the notebook, once every
                        // overlay has.
                        if (
                          loom ||
                          garden ||
                          shorten ||
                          recursive ||
                          escape ||
                          newton
                        )
                          restoreBeneath.current = () =>
                            reliefWorkshop.restoreFocus(via);
                        else
                          restoreFocus.current = () =>
                            reliefWorkshop.restoreFocus(via);
                        setReliefWorkshop(null);
                      }}
                    />
                  </Suspense>
                </div>
              )}
              {escape && (
                <div
                  className={theme.dark ? "app dark" : "app"}
                  style={{ ...theme.style, display: "contents" }}
                >
                  <Suspense
                    fallback={
                      <div className="loom-loading" role="status">
                        Opening the Mandelbrot and Julia sets…
                      </div>
                    }
                  >
                    <EscapePreview
                      key={shared["2d"]?.id ?? "local"}
                      entry={escape}
                      onReturn={(via) => {
                        restoreFocus.current = () => escape.restoreFocus(via);
                        setEscape(null);
                      }}
                    />
                  </Suspense>
                </div>
              )}
              {newton && (
                <div
                  className={theme.dark ? "app dark" : "app"}
                  style={{ ...theme.style, display: "contents" }}
                >
                  <Suspense
                    fallback={
                      <div className="loom-loading" role="status">
                        Opening Newton basins…
                      </div>
                    }
                  >
                    <NewtonPreview
                      key={shared["2d"]?.id ?? "local"}
                      entry={newton}
                      onReturn={(via) => {
                        restoreFocus.current = () => newton.restoreFocus(via);
                        setNewton(null);
                      }}
                    />
                  </Suspense>
                </div>
              )}
              {recursive && (
                <div
                  className={theme.dark ? "app dark" : "app"}
                  style={{ ...theme.style, display: "contents" }}
                >
                  <Suspense
                    fallback={
                      <div className="loom-loading" role="status">
                        Opening recursive geometry…
                      </div>
                    }
                  >
                    <RecursivePreview
                      key={shared["2d"]?.id ?? "local"}
                      entry={recursive}
                      onReturn={(via) => {
                        restoreFocus.current = () =>
                          recursive.restoreFocus(via);
                        setRecursive(null);
                      }}
                    />
                  </Suspense>
                </div>
              )}
              {threeBody && (
                <div
                  className={theme.dark ? "app dark" : "app"}
                  style={{ ...theme.style, display: "contents" }}
                >
                  <Suspense
                    fallback={
                      <div className="loom-loading" role="status">
                        Opening three bodies…
                      </div>
                    }
                  >
                    <PathWorkshopContext.Provider
                      value={{ begin: setPathWorkshop }}
                    >
                      <ZoetropeContext.Provider value={{ begin: setZoetrope }}>
                        <ThreeBodyPreview
                          key={shared["2d"]?.id ?? "local"}
                          entry={threeBody}
                          onReturn={(via) => {
                            restoreFocus.current = () =>
                              threeBody.restoreFocus(via);
                            setThreeBody(null);
                          }}
                        />
                      </ZoetropeContext.Provider>
                    </PathWorkshopContext.Provider>
                  </Suspense>
                </div>
              )}
              {garden && (
                <div
                  className={theme.dark ? "app dark" : "app"}
                  style={{ ...theme.style, display: "contents" }}
                >
                  <Suspense
                    fallback={
                      <div className="loom-loading" role="status">
                        Opening the Apollonian garden…
                      </div>
                    }
                  >
                    <GardenPreview
                      key={shared["2d"]?.id ?? "local"}
                      entry={garden}
                      onReturn={(via) => {
                        restoreFocus.current = () => garden.restoreFocus(via);
                        setGarden(null);
                      }}
                    />
                  </Suspense>
                </div>
              )}
              {shorten && (
                <div
                  className={theme.dark ? "app dark" : "app"}
                  style={{ ...theme.style, display: "contents" }}
                >
                  <Suspense
                    fallback={
                      <div className="loom-loading" role="status">
                        Opening curves that smooth themselves…
                      </div>
                    }
                  >
                    <ShortenPreview
                      key={shared["2d"]?.id ?? "local"}
                      entry={shorten}
                      onReturn={(via) => {
                        restoreFocus.current = () => shorten.restoreFocus(via);
                        setShorten(null);
                      }}
                      // Draw a loop over this study: it comes back to the
                      // study as it stands, whether the loop is smoothed or
                      // canceled.
                      onDrawLoop={(shortenStudy, via) => {
                        const entry = {
                          ...shorten,
                          study: { ...shorten.study, shorten: shortenStudy },
                        };
                        setShorten(null);
                        setFit({
                          study: fittedStudy([...studyLoopTerms(shortenStudy)]),
                          via,
                          restoreFocus: shorten.restoreFocus,
                          shorten: entry,
                        });
                      }}
                    />
                  </Suspense>
                </div>
              )}
              {lace && (
                <div
                  className={theme.dark ? "app dark" : "app"}
                  style={{ ...theme.style, display: "contents" }}
                >
                  <Suspense
                    fallback={
                      <div className="loom-loading" role="status">
                        Opening hyperbolic lace…
                      </div>
                    }
                  >
                    <LacePreview
                      key={shared["2d"]?.id ?? "local"}
                      entry={lace}
                      onReturn={(via) => {
                        restoreFocus.current = () => lace.restoreFocus(via);
                        setLace(null);
                        setShorten(null);
                        setShorten(null);
                      }}
                      // Draw a loop over the lace: it comes back to this lace,
                      // as it stands, whether the loop is woven or canceled.
                      onDrawLoop={(laceStudy, via) => {
                        const entry = {
                          ...lace,
                          study: { ...lace.study, lace: laceStudy },
                        };
                        setLace(null);
                        setFit({
                          study: fittedStudy([...studyLoop(laceStudy)]),
                          via,
                          restoreFocus: lace.restoreFocus,
                          lace: entry,
                        });
                      }}
                    />
                  </Suspense>
                </div>
              )}
              {spatialFit && (
                <div
                  className={theme.dark ? "app dark" : "app"}
                  style={{ ...theme.style, display: "contents" }}
                >
                  <Suspense
                    fallback={
                      <div className="loom-loading" role="status">
                        Opening the fit…
                      </div>
                    }
                  >
                    <HarmonicFitPreview
                      request={spatialFit}
                      onReturn={(via) => {
                        restoreFocus.current = () =>
                          spatialFit.restoreFocus(via);
                        setSpatialFit(null);
                      }}
                      onAdopt={(study, via) => {
                        links.current++;
                        setShared((s) => ({ ...s, "3d": undefined }));
                        setAdoptions((a) => ({
                          ...a,
                          "3d": {
                            notebook: "3d",
                            study,
                            custom: true,
                            preset: 0,
                            id: ++adoptionId.current,
                          },
                        }));
                        restoreFocus.current = () =>
                          spatialFit.restoreFocus(via);
                        setSpatialFit(null);
                      }}
                    />
                  </Suspense>
                </div>
              )}
              {fit && (
                <div
                  className={theme.dark ? "app dark" : "app"}
                  style={{ ...theme.style, display: "contents" }}
                >
                  <FourierFitPreview
                    request={fit}
                    onReturn={(via) => {
                      setFit(null);
                      // Back to the lace or the smoothing study it was opened
                      // from, unchanged.
                      if (fit.lace) setLace({ ...fit.lace, via });
                      else if (fit.shorten) setShorten({ ...fit.shorten, via });
                      else restoreFocus.current = () => fit.restoreFocus(via);
                    }}
                    // The 4D root journey with the fitted loop as its source
                    // path. Opened from the journey, only its path changes
                    // and focus returns to where Draw a loop was opened;
                    // otherwise the 4D notebook opens on it, and the 2D study
                    // stays as it was.
                    onRoots={(terms, via) => {
                      links.current++;
                      setShared((s) => ({ ...s, "4d": undefined }));
                      setDrawnLoop({
                        object: "root",
                        terms,
                        id: ++adoptionId.current,
                      });
                      setFit(null);
                      if (fit.root)
                        restoreFocus.current = () => fit.restoreFocus(via);
                      else choose("4d", via);
                    }}
                    // Hyperbolic lace with the fitted loop as its motif: the
                    // lace it was opened from, or the default lace over the
                    // notebook's study, which stays as it was. Weaving,
                    // smoothing and adopting belong to the 2D notebook, so
                    // Draw a loop opened from the root journey offers none.
                    onWeave={
                      fit.root
                        ? undefined
                        : (terms, via) => {
                            const base = fit.lace ?? {
                              study: {
                                ...(fit.shorten?.study ?? fit.study),
                                lace: defaultLace,
                              },
                              restoreFocus:
                                fit.shorten?.restoreFocus ?? fit.restoreFocus,
                            };
                            setFit(null);
                            setLace({
                              ...base,
                              via,
                              study: {
                                ...base.study,
                                lace: {
                                  ...structuredClone(
                                    base.study.lace ?? defaultLace,
                                  ),
                                  motifKind: drawnMotif.id,
                                  loopTerms: terms,
                                },
                              },
                            });
                          }
                    }
                    // Curves that smooth themselves with the fitted loop and the
                    // outline it was fitted to: the study it was opened from,
                    // keeping its other settings, or the default study over
                    // the notebook's study, which stays as it was.
                    onShorten={
                      fit.root
                        ? undefined
                        : (terms, points, via) => {
                            const base = fit.shorten ?? {
                              study: { ...(fit.lace?.study ?? fit.study) },
                              restoreFocus:
                                fit.lace?.restoreFocus ?? fit.restoreFocus,
                            };
                            const { loopPoints: _, ...kept } = structuredClone(
                              base.study.shorten ?? defaultShorten,
                            );
                            setFit(null);
                            setShorten({
                              ...base,
                              via,
                              study: {
                                ...base.study,
                                shorten: {
                                  ...kept,
                                  family: "loop",
                                  loopTerms: terms,
                                  ...(points && { loopPoints: points }),
                                },
                              },
                            });
                          }
                    }
                    onAdopt={
                      fit.root
                        ? undefined
                        : (study, via) => {
                            links.current++;
                            setShared((s) => ({ ...s, "2d": undefined }));
                            setAdoptions((a) => ({
                              ...a,
                              "2d": {
                                notebook: "2d",
                                study,
                                custom: true,
                                preset: 0,
                                id: ++adoptionId.current,
                              },
                            }));
                            restoreFocus.current = () => fit.restoreFocus(via);
                            setFit(null);
                          }
                    }
                  />
                </div>
              )}
              {atlas && (
                <div
                  className={theme.dark ? "app dark" : "app"}
                  style={{ ...theme.style, display: "contents" }}
                >
                  <AtlasPreview
                    request={atlas}
                    onReturn={(via) => {
                      restoreFocus.current = () => atlas.restoreFocus(via);
                      setAtlas(null);
                      setFit(null);
                    }}
                    onAdopt={(study, via, play) => {
                      links.current++;
                      setShared((s) => ({ ...s, "2d": undefined }));
                      setAdoptions((a) => ({
                        ...a,
                        "2d": {
                          notebook: "2d",
                          study,
                          custom: true,
                          preset: 0,
                          id: ++adoptionId.current,
                        },
                      }));
                      restoreFocus.current = () =>
                        atlas.restoreFocus(via, play);
                      setAtlas(null);
                      setFit(null);
                    }}
                  />
                </div>
              )}
              {spatialAtlas && (
                <div
                  className={theme.dark ? "app dark" : "app"}
                  style={{ ...theme.style, display: "contents" }}
                >
                  <Suspense
                    fallback={
                      <div className="loom-loading" role="status">
                        Opening the parameter atlas…
                      </div>
                    }
                  >
                    <SpatialAtlasPreview
                      request={spatialAtlas}
                      onReturn={(via) => {
                        restoreFocus.current = () =>
                          spatialAtlas.restoreFocus(via);
                        setSpatialAtlas(null);
                      }}
                      onAdopt={(study, via, play) => {
                        links.current++;
                        setShared((s) => ({ ...s, "3d": undefined }));
                        setAdoptions((a) => ({
                          ...a,
                          "3d": {
                            notebook: "3d",
                            study,
                            custom: true,
                            preset: 0,
                            edit: true,
                            id: ++adoptionId.current,
                          },
                        }));
                        restoreFocus.current = () =>
                          spatialAtlas.restoreFocus(via, play);
                        setSpatialAtlas(null);
                      }}
                    />
                  </Suspense>
                </div>
              )}
              {tesseractAtlas && (
                <div
                  className={theme.dark ? "app dark" : "app"}
                  style={{ ...theme.style, display: "contents" }}
                >
                  <Suspense
                    fallback={
                      <div className="loom-loading" role="status">
                        Opening the parameter atlas…
                      </div>
                    }
                  >
                    <TesseractAtlasPreview
                      request={tesseractAtlas}
                      onReturn={(via) => {
                        restoreFocus.current = () =>
                          tesseractAtlas.restoreFocus(via);
                        setTesseractAtlas(null);
                      }}
                      onAdopt={(study, via, play, flight) => {
                        links.current++;
                        setShared((s) => ({ ...s, "4d": undefined }));
                        setAdoptions((a) => ({
                          ...a,
                          "4d": {
                            notebook: "4d",
                            study,
                            custom: true,
                            preset: 0,
                            edit: true,
                            ...(play && { phrase: true as const }),
                            ...(flight && { flight: true as const }),
                            id: ++adoptionId.current,
                          },
                        }));
                        restoreFocus.current = () =>
                          tesseractAtlas.restoreFocus(via, play);
                        setTesseractAtlas(null);
                      }}
                    />
                  </Suspense>
                </div>
              )}
              {excursion && (
                <div
                  className={theme.dark ? "app dark" : "app"}
                  style={{ ...theme.style, display: "contents" }}
                >
                  {excursion.journey.kind === "overlay" ? (
                    <OverlayJourneyPreview
                      journey={excursion.journey}
                      base={overlayBase.current}
                      via={excursion.via}
                      onReturn={(via) => {
                        restoreFocus.current = () =>
                          excursion.restoreFocus(via);
                        setExcursion(null);
                      }}
                      onOpen={(kind, study, via) => {
                        if (mode !== "2d") choose("2d", via);
                        const entry = {
                          study,
                          via,
                          restoreFocus: (returnVia: "keyboard" | "pointer") => {
                            if (returnVia === "pointer")
                              planarQuiet.onPointerDown();
                            else planarQuiet.onKeyDownCapture();
                            planarQuiet.quiet();
                            planarContainer.current
                              ?.querySelector<HTMLButtonElement>(
                                ".example-trigger",
                              )
                              ?.focus();
                          },
                        };
                        if (kind === "loom") setLoom(entry);
                        else if (kind === "garden") setGarden(entry);
                        else if (kind === "lace") setLace(entry);
                        else setShorten(entry);
                        setExcursion(null);
                      }}
                    />
                  ) : (
                    <JourneyPreview
                      journey={excursion.journey}
                      via={excursion.via}
                      onReturn={(via) => {
                        restoreFocus.current = () =>
                          excursion.restoreFocus(via);
                        setExcursion(null);
                      }}
                      onOpen={(adoption: JourneyAdoption, via) => {
                        links.current++;
                        setShared((s) => ({
                          ...s,
                          [adoption.notebook]: undefined,
                        }));
                        setAdoptions((a) => ({
                          ...a,
                          [adoption.notebook]: {
                            ...adoption,
                            id: ++adoptionId.current,
                          },
                        }));
                        if (adoption.notebook === mode)
                          restoreFocus.current = () =>
                            excursion.restoreFocus(via);
                        else choose(adoption.notebook, via);
                        setExcursion(null);
                      }}
                    />
                  )}
                </div>
              )}
              {seen["2d"] && (
                <div
                  ref={planarContainer}
                  inert={overlay}
                  hidden={mode !== "2d"}
                  onPointerDown={planarQuiet.onPointerDown}
                  onKeyDownCapture={planarQuiet.onKeyDownCapture}
                >
                  <LoomContext.Provider value={{ begin: setLoom }}>
                    <GardenContext.Provider value={{ begin: setGarden }}>
                      <LaceContext.Provider value={{ begin: setLace }}>
                        <ShortenContext.Provider value={{ begin: setShorten }}>
                          <ThreeBodyContext.Provider
                            value={{ begin: setThreeBody }}
                          >
                            <EscapeContext.Provider
                              value={{ begin: setEscape }}
                            >
                              <NewtonContext.Provider
                                value={{ begin: setNewton }}
                              >
                                <RecursiveContext.Provider
                                  value={{ begin: setRecursive }}
                                >
                                  <App
                                    active={mode === "2d"}
                                    shared={shared["2d"]}
                                    adoption={adoptions["2d"]}
                                    sourceSnapshot={sourceSnapshot}
                                  />
                                </RecursiveContext.Provider>
                              </NewtonContext.Provider>
                            </EscapeContext.Provider>
                          </ThreeBodyContext.Provider>
                        </ShortenContext.Provider>
                      </LaceContext.Provider>
                    </GardenContext.Provider>
                  </LoomContext.Provider>
                </div>
              )}
              {seen["3d"] && (
                <div inert={overlay} hidden={mode !== "3d"}>
                  <Suspense
                    fallback={
                      <div className="loading">
                        Opening the spatial notebook…
                      </div>
                    }
                  >
                    <HarmonicFitContext.Provider
                      value={{ begin: setSpatialFit }}
                    >
                      <SpaceThreeBodyContext.Provider
                        value={{ begin: setSpaceThreeBody }}
                      >
                        <RecursiveSolidContext.Provider
                          value={{ begin: setRecursiveSolid }}
                        >
                          <OloidContext.Provider value={{ begin: setOloid }}>
                            {/* A framed study's two prints take each
                                other's place. */}
                            <PathWorkshopContext.Provider
                              value={{
                                begin: (entry) => {
                                  setSurfaceWorkshop(null);
                                  setPathWorkshop(entry);
                                },
                              }}
                            >
                              <SurfaceWorkshopContext.Provider
                                value={{
                                  begin: (entry) => {
                                    setPathWorkshop(null);
                                    setSurfaceWorkshop(entry);
                                  },
                                }}
                              >
                                <SpatialApp
                                  active={mode === "3d"}
                                  shared={shared["3d"]}
                                  adoption={adoptions["3d"]}
                                />
                              </SurfaceWorkshopContext.Provider>
                            </PathWorkshopContext.Provider>
                          </OloidContext.Provider>
                        </RecursiveSolidContext.Provider>
                      </SpaceThreeBodyContext.Provider>
                    </HarmonicFitContext.Provider>
                  </Suspense>
                </div>
              )}
              {seen["4d"] && (
                <div inert={overlay} hidden={mode !== "4d"}>
                  <Suspense
                    fallback={
                      <div className="loading">
                        Opening the fourth dimension…
                      </div>
                    }
                  >
                    <PathWorkshopContext.Provider
                      value={{ begin: setPathWorkshop }}
                    >
                      <SectionWorkshopContext.Provider
                        value={{ begin: setSectionWorkshop }}
                      >
                        <TesseractApp
                          active={mode === "4d"}
                          shared={shared["4d"]}
                          adoption={adoptions["4d"]}
                          drawnLoop={drawnLoop}
                        />
                      </SectionWorkshopContext.Provider>
                    </PathWorkshopContext.Provider>
                  </Suspense>
                </div>
              )}
            </JourneyContext.Provider>
          </AtlasContext.Provider>
        </FourierFitContext.Provider>
      </ReliefWorkshopContext.Provider>
    </NotebookContext.Provider>
  );
}
createRoot(document.getElementById("root")!).render(<Notebook />);
