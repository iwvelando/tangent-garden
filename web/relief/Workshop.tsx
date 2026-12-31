// Make physical for planar linework (docs/usage.md, Make physical): a
// workshop over the 2D notebook's study or the Apollonian garden. It holds
// the source frozen as it opened, edits the plaque's settings (a link
// saves them), prepares the solid in its own worker, one job at a time,
// draws the solid's actual top faces, reports every check, and saves the
// 3MF package. Returning leaves the study exactly as it was.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { WorkspaceHeader, useWorkspaceViewport } from "../Workspace";
import { EngineClient, EngineError } from "../engine-client";
import { saveFile } from "../export-image";
import { CheckSetting, Field, FieldErrorContext, StudyError } from "../Field";
import {
  markPreparing,
  reliefPreparingKey,
  takePreparing,
} from "../lace/physical";
import {
  defaultProfile,
  defaultProfiles,
  profileEdited,
  withPrinter,
  type ProfileLength,
} from "../print-settings";
import {
  count,
  distinctReadouts,
  mebibytes,
  plural,
  readout,
} from "../number-format";
import {
  PlaqueChecks,
  PlaqueLegend,
  PlaqueTopView,
  geometryChecks,
  plaqueVerdict,
  filamentInk,
} from "../plaque-view";
import { plotPalette } from "../palette";
import { useQuietFocus } from "../quiet-focus";
import {
  ScalarInput,
  ScalarStatus,
  type ScalarDraft,
  type ScalarState,
} from "../ScalarInput";
import { ShareLink } from "../ShareLink";
import { useTheme } from "../useTheme";
import { SteadyNote } from "./SteadyNote";
import type { ReliefWorkshopEntry } from "./Context";
import { FractalControls, StepControls } from "./FractalControls";
import {
  draftLevels,
  fractalMemory,
  fractalMemoryNote,
  fractalName,
  fractalProblem,
  fractalSourceOf,
  fractalColors,
  fractalSteps,
  settledRise,
  steppable,
  type FractalDraft,
} from "./fractal";
import {
  defaultRelief,
  fractalRequest,
  type FractalSolid,
  type FractalSolidMessage,
  type StepsReport,
  type PlanarSolidMessage,
  reliefFileName,
  reliefHelp,
  reliefLabel,
  linkField,
  reliefProblem,
  reliefRequest,
  type PlanarSolid,
  type ReliefPhysical,
  type ReliefRole,
  type ReliefSource,
} from "./model";
import {
  mountField,
  mountProblem,
  type Mount,
  type MountDraft,
} from "./keyhole";
import {
  KeyholeBack,
  KeyholeControls,
  BackChoice,
  chooseBack,
  faceFor,
  type Face,
  KeyholeFaces,
  KeyholeLegend,
  KeyholeMotionControls,
  KeyholeReportList,
  KeyholeSeatChoice,
  keyholeBackAspect,
  mountLabels,
  useKeyholeMotion,
} from "./KeyholeView";
import { BondedSide, BondedSideLegend, sideLayout } from "./BondedSide";
import { FittingSave, WallGuideSave } from "./WallGuide";
import {
  capital,
  LandingNote,
  memberName,
  orderedEnds,
  share,
  LandingSlider,
  shownLanding,
  pairOpening,
  TiltedControls,
  TiltedRelief,
  useTilted,
} from "./Tilted";
import {
  climbHelp,
  climbOf,
  climbRoles,
  climbUnavailable,
  orderUnavailable,
  turnsUnavailable,
  riserOf,
  landingArea,
  landingAsked,
  landingLayers,
  openingClimb,
  openingLevels,
  settledClimb,
  maxClimbLevels,
  wholeLevels,
  type Climb,
  type ClimbOrder,
  type ClimbReport,
  type Riser,
} from "./climb";
import { armRow, chaseEnd, chaseHelp, chaseTops, contactText } from "./pursuit";
import {
  flowHelp,
  flowNote,
  flowRow,
  flowTops,
  type FlowReading,
} from "./streamline";
import { turnHelp, turnTops, type TurnReading } from "./turns";
import {
  birthEnds,
  birthHelp,
  birthsOf,
  birthsUnavailable,
  birthTops,
  generationsOf,
  generationText,
  openingBirths,
  settledBirths,
  type Births,
} from "./births";
import {
  crowdingHelp,
  crowdingOf,
  crowdingUnavailable,
  openingCrowding,
  settledCrowding,
  type Crowding,
} from "./density";
import { CrowdedControls, crowdedViews, useDraft } from "./Crowded";
import { BasinControls, BasinFields, ReadingChoice } from "./BasinView";
import { lightMap, outcomeMap, tintPlaque } from "./outcomes";
import {
  basinHelp,
  basinTops,
  cutBasins,
  openingCuts,
  settledBasins,
  type BasinReading,
  type BasinSetting,
} from "./basins";
import { LightControls, LightFields, TransferChoice } from "./LightView";
import {
  cutLight,
  lightHelp,
  lightTops,
  openingLightCut,
  settledLight,
  type LightSetting,
} from "./light";
import { SurfaceChoice, VisitControls, VisitFields } from "./VisitView";
import {
  settledVisits,
  terraced,
  visitHelp,
  visitTops,
  type VisitSetting,
} from "./visits";
import { ColorControls } from "./ColorControls";
import { ColorPlan, LayerNote, LayerSlider, topFilaments } from "./ColorPlan";
import { RiserControls } from "./RiserControls";
import {
  clearStarts,
  openingChamfer,
  riserText,
  type RiserSetting,
  wholeChamfer,
} from "./risers";
import {
  filamentNames,
  usedFilaments,
  type ColorsReport,
  type StepColors,
} from "./colors";
import {
  fieldEnds,
  fieldHelp,
  fieldMarked,
  fieldOf,
  fieldTops,
  fillNote,
  levelRow,
  listed,
  saddleNote,
  settledField,
  type FieldRefusal,
  type FieldSetting,
} from "./field";
import { FieldControls } from "./FieldControls";
import {
  diptychEnds,
  diptychHelp,
  diptychTops,
  landingsOf,
  loomRow,
  otherPane,
  settledDiptych,
  paneNames,
  type Diptych,
  type LoomPane,
} from "./diptych";
import { DiptychControls, FrameControls } from "./DiptychControls";
import { FollowLoom, PairedPanels, useLoomMarks } from "./PairedPanels";
import { HistoryControls } from "./HistoryControls";
import {
  crossingNote,
  historyEnds,
  historyHelp,
  historyOf,
  historyTops,
  openingHistory,
  outlineRow,
  settledHistory,
  stageText,
  wholeOutlines,
  type History,
  type HistoryRefusal,
} from "./history";
import { DetailPanel, detailInks } from "../detail/DetailPanel";
import { PlaqueRegion } from "../detail/PlaqueRegion";
import { heldFeatures } from "../detail/model";
import { useDetailMode } from "../detail/mode";
import { plaqueDetailSubject } from "../detail/plaque";
import "../garden/garden.css";
import "../lace/lace.css";
import "./relief.css";

type Prepared = {
  key: string;
  // The request without its steps, which whether terraces are available
  // doesn't depend on.
  unstepped: string;
  solid: PlanarSolid | FractalSolid;
  // A loom's other panel, the second to hang (#784).
  mate?: PlanarSolid;
  wall: number;
  worker?: number;
  // The seat the solid was prepared with, as Go was asked for it.
  mount?: Mount;
};

// Fields side by side, two to a row; an odd one out stands alone.
const paired = (fields: ReactNode[]) =>
  fields.map((f, i) =>
    i % 2 ? null : i + 1 < fields.length ? (
      <div className="pair" key={i}>
        {f}
        {fields[i + 1]}
      </div>
    ) : (
      f
    ),
  );
const printerName = (name: string) => name.split(", ")[0];
const minimums: ProfileLength[] = ["wall", "strut", "gap", "floor"];
const finest: ProfileLength[] = ["xyDetail", "xyGap", "zDetail"];
const slicing: ProfileLength[] = [
  "nozzle",
  "extrusionWidth",
  "layerHeight",
  "firstLayer",
];
// The Lines choice, as roles.
const lineChoices: { value: string; label: string; roles?: ReliefRole[] }[] = [
  { value: "both", label: "Curve and construction" },
  { value: "curve", label: "Curve", roles: ["curve"] },
  { value: "construction", label: "Construction", roles: ["construction"] },
];

export function ReliefWorkshop({
  entry,
  onReturn,
}: {
  entry: ReliefWorkshopEntry;
  onReturn: (
    settings: ReliefPhysical,
    source: ReliefSource,
    via: "keyboard" | "pointer",
  ) => void;
}) {
  const theme = useTheme();
  const dialog = useRef<HTMLDialogElement>(null);
  const quiet = useQuietFocus(dialog);
  const back = useRef<HTMLButtonElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const source = entry.source;
  const garden = source.kind === "garden";
  // A loop's history: its own controls choose its times and form.
  const loop = source.kind === "loop";
  // An implicit field's levels, likewise (#785).
  const implicit = source.kind === "field";
  // A pursuit, whose arms climb in time (#786).
  const chase = source.kind === "pursuit";
  // A vector field, whose lines stand by time or speed (#787).
  const flow = source.kind === "flow";
  // An iterated map, whose visits stand by how many there are (#789).
  const orbit = source.kind === "attractor";
  // A polynomial, whose Newton basins stand by their borders or steps (#790).
  const newton = source.kind === "newton";
  // A ray study's receiver, which stands by the light on it (#791).
  const receiver = source.kind === "receiver" ? source.receiver : undefined;
  // A complex loom, whose two planes are a pair of panels (#784).
  const loom = source.kind === "loom" ? source : undefined;
  // The rest draw lines that may rise or crowd, or stand raised or cut.
  const drawsLines =
    !loop && !implicit && !loom && !orbit && !newton && !receiver;
  // One whose solver takes long keeps its worker, which keeps the loop it
  // followed: another form, size or color of it is then quick.
  const keeps = loop && !!source.loop.loop;
  // A finite fractal source: its own controls edit the source, which the
  // plaque's settings never change.
  const fractal = source.kind === "fractal";
  const [kept, setDraft] = useState<FractalDraft | undefined>(() =>
    source.kind === "fractal" ? structuredClone(source.draft) : undefined,
  );
  const [settings, setSettings] = useState<ReliefPhysical>(() => {
    const { open: _, ...s } = structuredClone(entry.settings);
    return settle(s);
  });
  // Every value whose field is hidden can be prepared and linked.
  function settle(s: ReliefPhysical) {
    return settledCrowding(
      source,
      settledBirths(
        source,
        settledClimb(
          source,
          settledHistory(
            source,
            settledField(
              source,
              settledDiptych(
                source,
                settledVisits(
                  source,
                  settledBasins(
                    source,
                    settledLight(source, s, defaultRelief(source.kind)),
                    defaultRelief(source.kind),
                  ),
                  defaultRelief(source.kind),
                ),
              ),
            ),
          ),
        ),
      ),
      defaultRelief(source.kind),
    );
  }
  const [prepared, setPrepared] = useState<Prepared>();
  // The last seat set aside by choosing a flat back, restored by choosing
  // the keyhole again.
  const setAside = useRef<MountDraft | undefined>(undefined);
  // Which face the stage shows, when the solid has a seat.
  const [face, setFace] = useState<Face>(() =>
    faceFor(entry.settings.mount?.kind),
  );
  // A climbing relief opens tilted, where its slopes show (#768), unless
  // seen from above or where the browser cannot draw it.
  const [above, setAbove] = useState(false);
  const [viewFailed, setViewFailed] = useState("");
  // Which of a loom's panels the stage shows; both, until one is chosen.
  const [panel, setPanel] = useState<LoomPane>();
  const tilt = useTilted(loom ? pairOpening : undefined);
  // What choosing one height sets aside, and the lines rising chose: the
  // rise comes back with the next choice, and the lines when they were not
  // changed since.
  const levelRise = useRef<Climb | undefined>(undefined);
  // And a packing's rise by generation (#777).
  const lastBirths = useRef<Births | undefined>(undefined);
  // The way members last rose.
  const lastOrder = useRef<ClimbOrder>("up");
  // And how curvature was last read, with its full height.
  const lastTurns = useRef<{ turns: TurnReading; full?: number }>({
    turns: "magnitude",
  });
  // A rise where lines crowd, set aside in the same way (#774).
  const lastCrowding = useRef<Crowding | undefined>(undefined);
  // And the terraces a map's visits last had, with their filaments (#789).
  const lastTerraces =
    useRef<Pick<VisitSetting, "terraces" | "colors">>(undefined);
  // And those each reading of Newton basins last had (#790).
  const lastCuts = useRef<
    Partial<Record<BasinReading, Pick<BasinSetting, "terraces" | "colors">>>
  >({});
  // And those a receiver's light last had (#791).
  const lastLightCut =
    useRef<Pick<LightSetting, "terraces" | "colors">>(undefined);
  // The count of landings a smooth climb set aside, if any was chosen.
  const lastLevels = useRef<number | undefined>(undefined);
  // And its landings' filaments.
  const lastColors = useRef<StepColors | undefined>(undefined);
  // And the shape of the steps between them.
  const lastRiser = useRef<RiserSetting>({});
  const levelRoles = useRef<{ roles?: ReliefRole[] } | undefined>(undefined);
  // Set by turning a climb around, or reading curvature the other way, which
  // prepares it again at once (#775, #776).
  const turned = useRef(false);
  const [running, setRunning] = useState(false);
  // A preparation that closed the page last time, said once on opening
  // (a phone closes a page that runs out of memory, with no message).
  const [status, setStatus] = useState(() => {
    const mark = takePreparing(reliefPreparingKey);
    if (!mark) return "";
    let last: { what?: unknown; less?: unknown } = {};
    try {
      last = JSON.parse(mark);
    } catch {
      return "";
    }
    return typeof last.what === "string" && typeof last.less === "string"
      ? `The last preparation, ${last.what}, closed the page before it finished: this device most likely ran out of memory. ${last.less}`
      : "";
  });
  const [error, setError] = useState<{
    message: string;
    field?: string;
    key: string;
    // The layers the least step rises, when a riser's size did not fit it.
    least?: number;
    // Why a loop's outlines cannot be filled, and what would nest.
    history?: HistoryRefusal;
    // What keeps a field's levels from filling.
    fieldBreaks?: FieldRefusal;
  }>();
  const job = useRef<EngineClient | null>(null);
  const jobId = useRef(0);
  const retained = useRef(new Map<string, ScalarDraft>());
  const [scalars, setScalars] = useState<Record<string, ScalarState>>({});
  const scalarClient = useRef<EngineClient | null>(null),
    generation = useRef(0),
    jobs = useRef(new Set<Promise<void>>());
  const scalarStatus = useMemo(
    () => ({
      client: scalarClient,
      generation,
      track: (j: Promise<void>) => {
        jobs.current.add(j);
        void j.finally(() => jobs.current.delete(j));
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

  useWorkspaceViewport(dialog);
  useLayoutEffect(() => {
    if (entry.via === "pointer") quiet.onPointerDown();
    dialog.current!.showModal();
    quiet.quiet();
    back.current!.focus();
  }, []);
  useEffect(() => {
    scalarClient.current = new EngineClient();
    return () => {
      // Returning ends any job; its result is never applied.
      if (job.current) markPreparing(null, reliefPreparingKey);
      jobId.current++;
      job.current?.dispose();
      scalarClient.current?.dispose();
      generation.current++;
    };
  }, []);

  const p = settings;
  // A rise hidden by either the settings or the levels settles at once.
  const draft = kept && settledRise(kept, p.treatment);
  if (draft !== kept) setDraft(draft);
  // A fractal source's name follows its draft: the generation or levels
  // as edited here.
  const name = draft ? fractalName(draft) : source.name;
  // The source as edited here, which returning and a link carry.
  const edited: ReliefSource = draft
    ? { kind: "fractal", name, draft }
    : source;
  const request = useMemo(
    () =>
      source.kind === "fractal"
        ? fractalRequest(
            fractalSourceOf(draft!),
            name,
            p,
            fractalSteps(draft!, p.treatment),
            fractalColors(draft!, p.treatment, p.floor),
          )
        : reliefRequest(source, p),
    [source, p, draft],
  );
  // Named for what is made: a source that only stands raised keeps a treatment
  // chosen for another.
  const made = { ...p, treatment: request.design.treatment };
  const key = JSON.stringify(request);
  const unstepped = JSON.stringify({
    ...request,
    steps: undefined,
    colors: undefined,
  });
  const current = prepared?.key === key;
  // Height where the lines crowd (#774): the settings in force, if they are.
  const crowding = crowdingOf(source, p);
  // Either is one surface, without lines, whose drawing follows the settings: this,
  // a map's visits (#789), Newton basins (#790) and a receiver's light (#791).
  const lineless = !!crowding || orbit || newton || !!receiver;
  const problem =
    (draft && fractalProblem(draft, p.treatment, p.floor)) ??
    reliefProblem(p, !!crowding, source) ??
    (p.mount && mountProblem(p.mount));
  // The worker's memory, about, when it is worth saying.
  const need = draft && fractalMemory(draft, p);
  const heavy = need !== undefined && need >= fractalMemoryNote;
  const scalarError = Object.values(scalars).find((s) => s.error);
  const scalarPending = Object.values(scalars).some((s) => s.pending);
  const engineError = error?.key === key ? error : undefined;
  const blocked = !!problem || !!scalarError || scalarPending;
  // Its drawing follows the settings; only a prepared solid is checked and
  // saved.
  const drafted = useDraft(
    lineless,
    lineless && !blocked && !current
      ? (request as PlanarSolidMessage)
      : undefined,
    current,
    key,
    setError,
  );

  // Why no line may rise here, if none may, and whether they do.
  const stays = climbUnavailable(source, p);
  const level = crowdingUnavailable(source, p);
  const rising = !!climbOf(source, p);
  // Or whether a packing's circles do, by generation (#777).
  const births = birthsOf(source, p);
  // Or whether an engraving's members do, one after another (#775).
  const order = climbOf(source, p)?.order;
  const inOrder = !orderUnavailable(source, { treatment: "raised" });
  // Or whether a loop's outlines do, by their times (#783).
  const history = historyOf(source, p);
  // Or whether a field's levels do, by their values (#785).
  const levelled = fieldOf(source, p);
  const noBirths = garden ? birthsUnavailable(source, p) : undefined;
  // Or whether the curve alone does, with its own curvature (#776).
  const turning = climbOf(source, p)?.turns;
  const bends = !turnsUnavailable(source, { treatment: "raised" });
  const riser = riserOf(source);
  // A loom's settings, and its landings, if it is cut into any.
  const hung = loom ? p.diptych : undefined;
  const cuts = loom && hung && landingsOf(loom, hung);
  // One error under its control: an entry Go cannot read, a required
  // value left empty, then Go's refusal of this request. A refusal of the
  // source names the source.
  const label = (field?: string) =>
    field
      ? (mountLabels[mountField(field, p.mount)] ??
        reliefLabel(
          field,
          p,
          rising || !!births || !!history || !!levelled || !!hung,
        ))
      : undefined;
  const shown = scalarError
    ? { label: scalarError.name, message: scalarError.error ?? "" }
    : problem
      ? { label: label(problem.field), message: problem.message }
      : engineError
        ? {
            label: label(engineError.field),
            message: engineError.field?.startsWith("source.")
              ? `${name}: ${engineError.message}`
              : engineError.message,
          }
        : undefined;
  const [claimed, setClaimed] = useState(false);
  const claim = useCallback((_: string, on: boolean) => setClaimed(on), []);
  const target = useMemo(
    () =>
      shown && {
        label: shown.label,
        message: shown.message,
        claim,
        touch: () => {},
      },
    [shown?.label, shown?.message, claim],
  );

  async function prepare() {
    if (blocked) return;
    if (running || !keeps) {
      job.current?.dispose();
      job.current = null;
    }
    job.current ??= new EngineClient();
    const client = job.current;
    const id = ++jobId.current;
    const q = request;
    const k = key;
    setRunning(true);
    setError(undefined);
    setStatus("Preparing the solid…");
    markPreparing(
      JSON.stringify({
        what: `${name}, ${readout(p.diameter)} mm across`,
        less:
          draft?.kind === "recursive"
            ? "An earlier generation needs less."
            : draft
              ? "Fewer samples across need less."
              : "A smaller plaque or a coarser grid step needs less.",
      }),
      reliefPreparingKey,
    );
    const start = performance.now();
    // A worker is kept past a refusal, but not past a failure: one whose engine
    // has exited, out of memory say, would answer nothing more.
    let lost = false;
    try {
      const { result, timings } = fractal
        ? await client.fractalSolid(q as FractalSolidMessage)
        : await client.planarSolid(q as PlanarSolidMessage, (stage) => {
            if (id === jobId.current) setStatus(stageText(stage));
          });
      if (id !== jobId.current) return;
      // A loom's second panel, by the same settings, one after the other so that
      // both never stand in the worker's memory at once.
      let mate: PlanarSolid | undefined;
      let both = result.validated;
      if (loom) {
        setStatus("Preparing the second panel…");
        mate = (
          await client.planarSolid(
            reliefRequest(loom, p, otherPane(p.diptych!.first)),
          )
        ).result;
        if (id !== jobId.current) return;
        both &&= mate.validated;
      }
      setPrepared({
        key: k,
        unstepped: JSON.stringify({
          ...q,
          steps: undefined,
          colors: undefined,
        }),
        solid: result,
        mate,
        wall: performance.now() - start,
        worker: timings?.prepare,
        mount: "mount" in q ? q.mount : undefined,
      });
      // On a phone the drawing sits above the controls: bring the new
      // solid into view.
      requestAnimationFrame(() =>
        viewRef.current?.scrollIntoView({ block: "nearest" }),
      );
      setStatus(
        both
          ? `Prepared and validated: every required check passes${loom ? " on both panels" : ""}.`
          : "Prepared, not validated: a required check fails or is unresolved.",
      );
    } catch (e) {
      if (id !== jobId.current) return;
      setStatus("");
      const message = e instanceof Error ? e.message : String(e);
      const tooLarge = / would pass its ceiling$/.test(message);
      lost = !tooLarge && !(e instanceof EngineError && e.field);
      setError({
        message: tooLarge
          ? `Too large to prepare: ${message}. Choose a coarser grid step, a smaller plaque or ${draft?.kind === "recursive" ? "an earlier generation" : draft ? "fewer levels" : climbOf(source, p)?.levels ? "fewer landings" : births ? "one height" : loop ? "fewer outlines" : implicit ? "fewer levels" : loom ? "one line, or a smaller part of each plane" : orbit || newton || receiver ? `a wider ${newton && p.basins?.reading === "borders" ? "ridge" : "blur"}` : "fewer lines"}.`
          : message,
        field: e instanceof EngineError ? e.field : undefined,
        key: k,
        ...(e instanceof EngineError && {
          least: e.least,
          history: e.history,
          fieldBreaks: e.fieldBreaks,
        }),
      });
    } finally {
      if (id === jobId.current) {
        markPreparing(null, reliefPreparingKey);
        setRunning(false);
        if (!keeps || lost) {
          client.dispose();
          if (job.current === client) job.current = null;
        }
      }
    }
  }
  function cancel() {
    markPreparing(null, reliefPreparingKey);
    jobId.current++;
    job.current?.dispose();
    job.current = null;
    setRunning(false);
    setStatus("Canceled; nothing was prepared.");
  }
  // The solid is prepared once on opening, so the plaque is there to see;
  // later edits wait for Prepare. A relief whose memory note shows waits
  // too, so the note is read before a phone runs out, and so does one
  // after a preparation closed the page: a link reopening the same
  // settings would close it again.
  useEffect(() => {
    if (!blocked && !status && !heavy) void prepare();
  }, []);
  // Turning a climb around, or choosing a reading, is one action: the settings
  // and the solid of them.
  useEffect(() => {
    if (!turned.current) return;
    turned.current = false;
    void prepare();
  }, [key]);
  // A loom's panels in the order they hang, and the one the rest is about.
  const pair = useMemo(
    () =>
      prepared?.mate
        ? [prepared.solid as PlanarSolid, prepared.mate]
        : undefined,
    [prepared],
  );
  const s = pair
    ? (pair.find((x) => x.climb?.loom?.pane === panel) ?? pair[0])
    : prepared?.solid;
  // What a panel is called, and its file.
  const titled = (x: { climb?: ClimbReport } | undefined) => {
    const r = x?.climb?.loom;
    return r
      ? `${name}, ${r.pane === r.first ? 1 : 2} ${r.pane}`.normalize("NFKD")
      : name;
  };
  const keyhole =
    s && "keyhole" in s && prepared?.mount ? s.keyhole : undefined;
  // The suggestion beside the seat's fields, from a current report.
  const suggestion = current ? keyhole?.suggestion : undefined;
  const padSuggestion = current ? keyhole?.bonded?.suggestion : undefined;
  const motion = useKeyholeMotion(keyhole);
  // Print a detail (#717): any prepared plaque, a seat's fit sample first
  // when its back has one (#761).
  const subject = useMemo(
    () =>
      prepared
        ? plaqueDetailSubject(
            pair ? `${prepared.key} ${panel}` : prepared.key,
            s as PlanarSolid,
            (
              s!.settings as {
                profile?: { envelope: [number, number, number] };
              }
            )?.profile?.envelope ?? p.profile.envelope,
            `${titled(s as PlanarSolid)}, ${made.treatment}, ${readout(p.diameter)} mm`,
            reliefFileName(titled(s as PlanarSolid), made, true).replace(
              /\.3mf$/,
              "",
            ),
            keyhole && prepared.mount && !keyhole.bonded
              ? { report: keyhole, mount: prepared.mount }
              : undefined,
          )
        : undefined,
    [prepared, s],
  );
  const mode = useDetailMode(subject, quiet.quiet, viewRef);
  const region = mode.region;
  const detail = mode.detailing && subject && region ? subject : undefined;
  const behind = keyhole && face === "back";
  // A bonded hanger from the side (#763).
  const sideways = keyhole?.bonded && face === "side" ? keyhole : undefined;
  // A pair's seat the back's close view and cutaway show: during a
  // detail, the seat its region holds.
  const [which, setWhich] = useState(0);
  const holds = useMemo(() => {
    if (!detail || !region || !detail.features) return undefined;
    const held = heldFeatures(region, detail.features);
    return held.length === 1
      ? detail.features.findIndex((f) => f.id === held[0].id)
      : undefined;
  }, [detail, region]);
  useEffect(() => {
    if (holds !== undefined && holds >= 0) setWhich(holds);
  }, [holds]);
  // A climbing relief's heights, and whether the stage shows it tilted: a
  // detail's region is placed from above.
  const climb = s && "climb" in s ? s.climb : undefined;
  // The surface drawn where lines crowd: the latest draft, until the solid is
  // prepared.
  const drawn =
    lineless && !current && drafted ? drafted.solid : (s as PlanarSolid);
  const crowded = drawn && "density" in drawn ? drawn.density : undefined;
  const visits = drawn && "visits" in drawn ? drawn.visits : undefined;
  const basins = drawn && "basins" in drawn ? drawn.basins : undefined;
  const lit = drawn && "light" in drawn ? drawn.light : undefined;
  const surface = crowded ?? visits ?? basins ?? lit;
  const fresh = current || (!!surface && drafted?.key === key);
  // A draft on its way only lags; nothing is on its way while a field waits for
  // a value, Go has refused one, or another height is chosen.
  const following = lineless && !!surface;
  const outdated = following ? blocked || !!engineError : !current;
  const tilted =
    (!!climb || !!surface) &&
    (!above || !!surface) &&
    !viewFailed &&
    !behind &&
    !sideways &&
    !detail;
  // Both of a loom's panels, side by side.
  const hanging =
    pair && !panel && !behind && !sideways && !detail ? pair : undefined;
  const marks = useLoomMarks(climb?.loom, tilt);
  // What the top view draws, inks and all: a detail is of the prepared solid.
  const flat = detail ? s : drawn;
  const flatClimb = flat && "climb" in flat ? flat.climb : undefined;
  const flatField =
    !flatClimb &&
    !!flat &&
    (("density" in flat && !!flat.density) ||
      ("visits" in flat && !!flat.visits) ||
      ("basins" in flat && !!flat.basins) ||
      ("light" in flat && !!flat.light));
  // A stepped relief's tops, or a pre-colored climb's landings, lowest first,
  // for the top view's inks.
  const steps = flat && "fractal" in flat ? flat.fractal.steps : undefined;
  const assigned =
    flat &&
    ("fractal" in flat ? flat.fractal.colors : (flat as PlanarSolid).colors);
  const levels = useMemo(
    () =>
      (steps?.levels ?? (assigned && flatClimb?.landings))
        ?.map((l) => ({ top: l.top, last: l.layer }))
        .sort((a, b) => a.top - b.top),
    [flat],
  );
  const tops = useMemo(() => levels?.map((l) => l.top), [levels]);
  // Their filaments as printed so far (#750, #770), and the frame's modifier,
  // which gives the frame the floor's from a grid step inside the clip
  // radius.
  const filaments = useMemo(
    () =>
      assigned &&
      topFilaments(
        assigned,
        levels!.map((l) => l.last),
        tilt.layer,
        flat!.clip - flat!.grid,
      ),
    [levels, tilt.layer],
  );
  // The filaments this request asks for, which a second file holds; its
  // button carries a stripe of each filament's ink, as the top view and
  // legend draw them, behind a label on the panel's color.
  const colors = request.colors;
  const used = colors ? usedFilaments(colors) : [];
  const ribbon = useMemo(() => {
    const n = used.length;
    if (!(n >= 1 && n <= 32)) return undefined;
    const p = plotPalette(theme.dark, theme.scheme);
    const stops = used.map(
      (f, i) =>
        `${filamentInk(p, f)} ${(100 * i) / n}% ${(100 * (i + 1)) / n}%`,
    );
    return `linear-gradient(90deg, ${stops.join(", ")})`;
  }, [used.join(), theme.dark, theme.scheme]);
  function save(project?: boolean, of = s) {
    if (!of || !current) return;
    const bytes = project ? of.project : of.package;
    if (!bytes) return;
    const file = reliefFileName(titled(of as PlanarSolid), made, of.validated);
    saveFile(
      new Blob([bytes as BlobPart], { type: "model/3mf" }),
      project ? file.replace(/\.3mf$/, "-filaments.3mf") : file,
    );
  }
  const leave = (via: "keyboard" | "pointer") =>
    onReturn(settings, edited, via);

  const update = (change: (p: ReliefPhysical) => ReliefPhysical) =>
    setSettings((s) => settle(change(s)));
  const set = <K extends keyof ReliefPhysical>(k: K, v: ReliefPhysical[K]) =>
    update((s) => ({ ...s, [k]: v }));
  // A length or a coordinate as a constant expression. Empty is NaN,
  // which an optional field takes as automatic.
  const length = (
    field: string,
    value: number | undefined,
    apply: (s: ReliefPhysical, v: number) => ReliefPhysical,
    help?: Parameters<typeof Field>[0]["help"],
  ) => {
    const name = label(field)!;
    return (
      <Field key={field} label={name} help={help}>
        <ScalarInput
          name={name}
          value={value ?? NaN}
          retained={retained.current}
          onChange={(v) => update((s) => apply(s, v))}
        />
      </Field>
    );
  };
  const optional =
    (k: "grid" | "tolerance") => (s: ReliefPhysical, v: number) => {
      if (Number.isNaN(v)) {
        const { [k]: _, ...rest } = s;
        return rest;
      }
      return { ...s, [k]: v };
    };
  // A disk coordinate: the disk is whole or absent, the whole drawing.
  const diskField = (k: "x" | "y" | "radius") =>
    length(
      `disk.${k}`,
      p.disk?.[k],
      (s, v) => {
        const disk = { ...(s.disk ?? { x: NaN, y: NaN, radius: NaN }), [k]: v };
        const { disk: _, ...rest } = s;
        return [disk.x, disk.y, disk.radius].every(Number.isNaN)
          ? rest
          : { ...rest, disk };
      },
      k === "radius"
        ? implicit
          ? fieldHelp.disk
          : chase
            ? chaseHelp.disk
            : flow
              ? flowHelp.disk
              : orbit
                ? visitHelp.disk
                : newton
                  ? basinHelp.disk
                  : receiver
                    ? lightHelp.disk
                    : reliefHelp.disk
        : undefined,
    );
  const profileField = (k: ProfileLength) =>
    length(`profile.${k}`, p.profile[k], (s, v) => ({
      ...s,
      profile: { ...s.profile, [k]: v },
    }));
  const bedField = (i: 0 | 1 | 2) =>
    length(`profile.envelope.${i}`, p.profile.envelope[i], (s, v) => {
      const envelope = [...s.profile.envelope] as [number, number, number];
      envelope[i] = v;
      return { ...s, profile: { ...s.profile, envelope } };
    });
  const printer = defaultProfiles.findIndex((d) => d.id === p.profile.id);
  const preset = [2, 3].find(
    (w) => p.line === w && p.profile.wall === w && p.profile.strut === w,
  );
  // The curve and construction, chosen apart from the construction lines.
  const withLines = !!p.roles?.includes("construction-lines");
  const curves = p.roles?.filter((r) => r !== "construction-lines");
  const lines =
    lineChoices.find(
      (c) =>
        JSON.stringify(c.roles ?? ["curve", "construction"]) ===
        JSON.stringify(curves?.length ? curves : ["curve", "construction"]),
    ) ?? lineChoices[0];
  // Roles from the two choices: absent when they are the default.
  const rolesOf = (choice: ReliefRole[] | undefined, extra: boolean) =>
    !choice && !extra
      ? undefined
      : [
          ...(choice ?? (["curve", "construction"] as ReliefRole[])),
          ...(extra ? (["construction-lines"] as ReliefRole[]) : []),
        ];

  // Rising draws the curve, what its lines rise to and those lines. Members
  // that rise in order are the lines already chosen. A curve that rises with
  // its curvature is drawn alone, and a rise where lines crowd draws no line of
  // its own, so the lines chosen wait.
  function rise(choice: string) {
    if (p.density) lastCrowding.current = p.density;
    if (p.climb) levelRise.current = p.climb;
    const {
      order: way,
      turns,
      full,
      ...climb
    }: Climb = levelRise.current ?? openingClimb;
    if (way) lastOrder.current = way;
    if (turns)
      lastTurns.current = { turns, ...(full !== undefined && { full }) };
    if (choice === "centers") {
      levelRoles.current = { roles: p.roles };
      update(({ density: _, ...s }) => ({
        ...s,
        roles: [...climbRoles],
        climb,
      }));
      return;
    }
    const before = levelRoles.current;
    const climbed = !!p.climb && !p.climb.order && !p.climb.turns;
    update(({ climb: _, density: __, roles, ...s }) => {
      const next =
        climbed &&
        before &&
        JSON.stringify(roles) === JSON.stringify(climbRoles)
          ? before.roles
          : roles;
      return {
        ...s,
        ...(next && { roles: next }),
        ...(choice === "order" && {
          climb: { ...climb, order: lastOrder.current },
        }),
        ...(choice === "turns" && {
          climb: { ...climb, ...lastTurns.current },
        }),
        ...(choice === "crowd" && {
          density: { ...(lastCrowding.current ?? openingCrowding) },
        }),
      };
    });
  }
  const bear = (change: (b: Births) => Births) =>
    update((s) => (s.births ? { ...s, births: change(s.births) } : s));
  const recall = (change: (h: History) => History) =>
    update((s) => ({ ...s, history: change(s.history ?? openingHistory) }));
  const relevel = (change: (f: FieldSetting) => FieldSetting) =>
    update((s) => (s.field ? { ...s, field: change(s.field) } : s));
  const hang = (change: (d: Diptych) => Diptych) =>
    update((s) => (s.diptych ? { ...s, diptych: change(s.diptych) } : s));
  const tally = (change: (v: VisitSetting) => VisitSetting) =>
    update((s) => (s.visits ? { ...s, visits: change(s.visits) } : s));
  // A smooth surface keeps its terraces for the next time, but a count left
  // unfinished.
  function cut(terraces: boolean) {
    if (terraces === (p.visits?.terraces !== undefined)) return;
    if (p.visits?.terraces !== undefined)
      lastTerraces.current = Number.isInteger(p.visits.terraces)
        ? { terraces: p.visits.terraces, colors: p.visits.colors }
        : undefined;
    tally(({ terraces: _, colors: __, ...v }) =>
      terraces ? terraced(v, lastTerraces.current) : v,
    );
  }
  const settleBasins = (change: (b: BasinSetting) => BasinSetting) =>
    update((s) => (s.basins ? { ...s, basins: change(s.basins) } : s));
  // Each reading keeps the terraces it last had, but a count left unfinished: a ridge
  // takes few, and steps many.
  function cutPlane(terraces: boolean, reading = p.basins!.reading) {
    const was = p.basins!;
    if (terraces === (was.terraces !== undefined) && reading === was.reading)
      return;
    if (was.terraces !== undefined)
      lastCuts.current[was.reading] = Number.isInteger(was.terraces)
        ? { terraces: was.terraces, ...(was.colors && { colors: was.colors }) }
        : undefined;
    const cut = lastCuts.current[reading] ?? openingCuts[reading];
    settleBasins((b) =>
      cutBasins({ ...b, reading }, terraces ? cut : undefined),
    );
  }
  const settleLight = (change: (l: LightSetting) => LightSetting) =>
    update((s) => (s.light ? { ...s, light: change(s.light) } : s));
  // As a map's visits, light keeps its terraces for the next time.
  function cutReceiver(terraces: boolean) {
    const was = p.light!;
    if (terraces === (was.terraces !== undefined)) return;
    if (was.terraces !== undefined)
      lastLightCut.current = Number.isInteger(was.terraces)
        ? { terraces: was.terraces, ...(was.colors && { colors: was.colors }) }
        : undefined;
    const cut = lastLightCut.current ?? openingLightCut;
    settleLight((l) => cutLight(l, terraces ? cut : undefined));
  }
  const crowd = (change: (d: Crowding) => Crowding) =>
    update((s) => (s.density ? { ...s, density: change(s.density) } : s));

  // Terraces cut the same climb into landings; smooth slopes keep their
  // count for the next time.
  function terrace(choice: string) {
    const levels = p.climb?.levels;
    if (levels !== undefined && wholeLevels(levels))
      lastLevels.current = levels;
    if (levels !== undefined) {
      const { colors, riser, chamfer } = p.climb!;
      lastColors.current = colors;
      lastRiser.current = {
        ...(riser && { riser }),
        // A size left unfinished does not come back.
        ...(chamfer !== undefined &&
          wholeChamfer({ riser, chamfer }) && { chamfer }),
      };
    }
    update((s) =>
      s.climb
        ? {
            ...s,
            climb: {
              high: s.climb.high,
              ...(s.climb.from !== undefined && { from: s.climb.from }),
              ...(s.climb.to !== undefined && { to: s.climb.to }),
              ...(s.climb.flow && { flow: s.climb.flow }),
              ...(s.climb.fullSpeed !== undefined && {
                fullSpeed: s.climb.fullSpeed,
              }),
              ...(s.climb.order && { order: s.climb.order }),
              ...(s.climb.turns && { turns: s.climb.turns }),
              ...(s.climb.full !== undefined && { full: s.climb.full }),
              ...(choice === "terraces" && {
                // Members open on a landing each, and a signed reading on an
                // odd count, whose middle one is the neutral height.
                levels:
                  lastLevels.current ??
                  (s.climb.order && source.kind === "engraving"
                    ? source.studies.length
                    : s.climb.turns === "signed"
                      ? openingLevels - 1
                      : openingLevels),
                ...(lastColors.current && { colors: lastColors.current }),
                ...lastRiser.current,
              }),
            },
          }
        : s,
    );
  }

  const reshaped = <T extends RiserSetting>(
    { riser, chamfer, ...rest }: T,
    change: (s: RiserSetting) => RiserSetting,
  ) => ({
    ...rest,
    ...change({
      ...(riser && { riser }),
      ...(chamfer !== undefined && { chamfer }),
    }),
  });
  const shapeRisers = (change: (s: RiserSetting) => RiserSetting) =>
    garden
      ? bear((b) => reshaped(b, change))
      : loop
        ? recall((h) => reshaped(h, change))
        : implicit
          ? relevel((f) => reshaped(f, change))
          : loom
            ? hang((d) => reshaped(d, change))
            : update((s) =>
                s.climb ? { ...s, climb: reshaped(s.climb, change) } : s,
              );

  // Reading curvature the other way is one action, as turning a climb around.
  function readTurns(turns: TurnReading) {
    if (p.climb?.turns === turns) return;
    turned.current = true;
    update((s) =>
      s.climb?.turns ? { ...s, climb: { ...s.climb, turns } } : s,
    );
  }

  // So is telling a flow's other quantity, along the same lines.
  const telling = flow ? (p.climb?.flow ?? "time") : undefined;
  function tell(flow: FlowReading) {
    if (telling === flow) return;
    turned.current = true;
    update((s) => (s.climb ? { ...s, climb: { ...s.climb, flow } } : s));
  }

  // Where a field's levels touch themselves, ringed, and where F passes them
  // without reaching them, crossed (#785).
  const fieldMarks = useCallback(
    (
      g: CanvasRenderingContext2D,
      X: (x: number) => number,
      Y: (y: number) => number,
      _: number,
      pal: { probe: string },
    ) => {
      const f = s?.climb?.field;
      if (!f) return;
      const r = 6 * devicePixelRatio;
      g.strokeStyle = pal.probe;
      g.lineWidth = 1.5 * devicePixelRatio;
      g.beginPath();
      for (const { at } of f.contacts ?? []) {
        g.moveTo(X(at[0]) + r, Y(at[1]));
        g.arc(X(at[0]), Y(at[1]), r, 0, 2 * Math.PI);
      }
      const jumps = f.jumps ?? [];
      for (let i = 0; i < jumps.length; i += 2) {
        const [x, y] = [X(jumps[i]), Y(jumps[i + 1])];
        g.moveTo(x - r / 3, y - r / 3);
        g.lineTo(x + r / 3, y + r / 3);
        g.moveTo(x - r / 3, y + r / 3);
        g.lineTo(x + r / 3, y - r / 3);
      }
      g.stroke();
    },
    [s],
  );
  // Where the starts of Newton basins end (#790), or where a receiver is dark or its light
  // unresolved (#791), over the surface from above.
  const tint = useMemo(() => {
    const r = flat && "basins" in flat ? flat.basins : undefined;
    const l = flat && "light" in flat ? flat.light : undefined;
    if (!(r?.marks || l?.marks) || assigned) return undefined;
    const map = r?.marks
      ? outcomeMap(r, theme.dark)
      : lightMap(l!, plotPalette(theme.dark, theme.scheme));
    return (
      g: CanvasRenderingContext2D,
      X: (x: number) => number,
      Y: (y: number) => number,
      k: number,
    ) => tintPlaque(g, X, Y, k, map, flat!.radius);
  }, [flat, assigned, theme.dark, theme.scheme]);
  // A garden's circles the cutoff left out, faintly.
  const leftOutCircles = useCallback(
    (
      g: CanvasRenderingContext2D,
      X: (x: number) => number,
      Y: (y: number) => number,
      k: number,
      pal: { incident: string },
    ) => {
      const c = s?.cutoff?.circles;
      if (!c) return;
      g.strokeStyle = pal.incident;
      g.globalAlpha = 0.55;
      g.lineWidth = 1;
      g.beginPath();
      for (let i = 0; i < c.length; i += 3) {
        g.moveTo(X(c[i] + c[i + 2]), Y(c[i + 1]));
        g.arc(X(c[i]), Y(c[i + 1]), c[i + 2] * k, 0, 2 * Math.PI);
      }
      g.stroke();
      g.globalAlpha = 1;
    },
    [s],
  );
  const intro = crowding
    ? "The study's construction lines blur into one surface, highest where they crowd. The drawing follows the settings; prepare the solid to check and save it."
    : turning
      ? `${source.kind === "engraving" ? "Each member's curve" : "The study's curve"} becomes a line of the plaque that rises with its own curvature. The curve is drawn alone.`
      : draft?.kind === "recursive"
        ? `Every piece of generation ${draft.generation} becomes a line along its outline, exactly as the generation holds it; it is never the infinite figure.`
        : draft?.kind === "contour"
          ? `Each named level of the ${draft.field === "smooth" ? "smoothed escape" : "distance estimate"} becomes a line: a level set of the sampled field, never the set's boundary.`
          : source.kind === "garden"
            ? births
              ? "Every circle of the packing becomes a line of the plaque, standing by the generation it was born in; circles too small to print leave whole."
              : "Every circle of the packing becomes a line of the plaque, drawn as the 3MF file holds it; circles too small to print leave whole."
            : history
              ? `The loop as it stood when this opened, and outlines of it at ${wholeOutlines(history.count) ? plural(history.count - 1, "later time") : "later times"} as it shrinks, each at a height of its own. All keep the one place and scale.`
              : chase
                ? "The pursuers' paths as the study stood when this opened. Every arm climbs with the one clock, so all the pursuers of a moment stand level."
                : flow
                  ? "The field's trajectories as the study stood when this opened. The same lines can stand by the time or by the speed along them."
                  : orbit
                    ? "The study's orbit as it stood when this opened, high where it comes often. The drawing follows the settings; prepare the solid to check and save it."
                    : receiver
                      ? "The light on the study's receiver as it stood when this opened. The surface rises where more of it lands, so bright curves become ridges."
                      : newton
                        ? "The study's roots as they stood when this opened. The surface rises where their basins meet, or where starts take longest to settle. Colors tell which root each start reaches."
                        : loom
                          ? "The loom's lines and their images as they stood when this opened, one panel for each plane. Matching lines stand at matching heights."
                          : implicit
                            ? "The study's field as it stood when this opened. Each level stands at a height that comes from its value."
                            : source.kind === "engraving"
                              ? `Each of the engraving's ${source.studies.length} members becomes lines of the plaque, drawn as the 3MF file holds it; no member is left out.`
                              : "The study's curves become lines of the plaque, drawn as the 3MF file holds it.";

  return (
    <dialog
      ref={dialog}
      className="workspace garden relief"
      aria-labelledby="relief-title"
      onCancel={(e) => {
        e.preventDefault();
        leave("keyboard");
      }}
      onPointerDown={quiet.onPointerDown}
      onKeyDownCapture={quiet.onKeyDownCapture}
    >
      <WorkspaceHeader
        back={
          <button
            ref={back}
            onClick={(e) => leave(e.detail === 0 ? "keyboard" : "pointer")}
          >
            Return to study
          </button>
        }
        eyebrow={<>Make physical · {name}</>}
        title="A printable relief"
        titleId="relief-title"
      >
        <ShareLink
          notebook={receiver ? "3d" : "2d"}
          study={() => entry.link({ ...settings, open: true }, edited)}
          disabled={blocked}
          label={(path) => label(linkField(path))}
        />
      </WorkspaceHeader>
      <ScalarStatus.Provider value={scalarStatus}>
        <FieldErrorContext.Provider value={target ?? null}>
          <div className="workspace-body lace-workshop">
            <aside className="workspace-panel">
              {detail && region ? (
                <DetailPanel
                  subject={detail}
                  stale={!current}
                  region={region}
                  setRegion={(change) =>
                    mode.setRegion((r) => (r ? change(r) : r))
                  }
                  keep={mode.keep}
                  setKeep={mode.setKeep}
                  retained={retained.current}
                  dark={theme.dark}
                  scheme={theme.scheme}
                  onBack={mode.leave}
                  quiet={quiet.quiet}
                  moving={mode.grabbed}
                  onProposal={mode.onProposal}
                />
              ) : (
                <>
                  <section
                    className="lace-workshop-controls"
                    aria-labelledby="relief-controls-title"
                  >
                    <h3
                      id="relief-controls-title"
                      className="lace-workshop-heading"
                    >
                      Make physical
                    </h3>
                    <p className="note">{intro}</p>
                    {draft && (
                      <FractalControls
                        draft={draft}
                        onChange={(change) =>
                          setDraft((d) => (d ? change(d) : d))
                        }
                        retained={retained.current}
                      />
                    )}
                    {loop && (
                      <HistoryControls
                        history={p.history!}
                        refused={engineError?.history}
                        share={(k) =>
                          length(
                            `history.${k}`,
                            p.history![k] ?? 0,
                            (s, v) => ({
                              ...s,
                              history: { ...s.history!, [k]: v },
                            }),
                            historyHelp[k],
                          )
                        }
                        high={length(
                          "history.high",
                          p.history!.high,
                          (s, v) => ({
                            ...s,
                            history: { ...s.history!, high: v },
                          }),
                          historyHelp.high,
                        )}
                        onChange={recall}
                        // One action: the settings and the solid of them.
                        onOffer={(change) => {
                          turned.current = true;
                          recall((h) => ({ ...h, ...change }));
                        }}
                      />
                    )}
                    {implicit && (
                      <FieldControls
                        field={p.field!}
                        levels={levelled!.levels.length}
                        refused={!!engineError?.fieldBreaks}
                        value={(k) =>
                          length(
                            `field.${k}`,
                            p.field![k],
                            (s, v) => ({
                              ...s,
                              field: { ...s.field!, [k]: v },
                            }),
                            fieldHelp[k],
                          )
                        }
                        high={length(
                          "field.high",
                          p.field!.high,
                          (s, v) => ({
                            ...s,
                            field: { ...s.field!, high: v },
                          }),
                          fieldHelp.high,
                        )}
                        onChange={relevel}
                        // One action: the settings and the solid of them.
                        onLines={() => {
                          turned.current = true;
                          relevel((f) => ({ ...f, form: "ridges" }));
                        }}
                      />
                    )}
                    {drawsLines && !chase && !flow && (
                      <Field label="Treatment" help={reliefHelp.treatment}>
                        <select
                          value={p.treatment}
                          onChange={(e) =>
                            set(
                              "treatment",
                              e.currentTarget
                                .value as ReliefPhysical["treatment"],
                            )
                          }
                        >
                          <option value="raised">Raised lines</option>
                          <option value="recessed">Recessed grooves</option>
                        </select>
                      </Field>
                    )}
                    {paired([
                      length(
                        "diameter",
                        p.diameter,
                        (s, v) => ({ ...s, diameter: v }),
                        reliefHelp.diameter,
                      ),
                      // Where lines crowd there is no line to be wide, or low.
                      ...(lineless
                        ? []
                        : [
                            length(
                              "design.line",
                              p.line,
                              (s, v) => ({ ...s, line: v }),
                              reliefHelp.line,
                            ),
                          ]),
                      length(
                        "design.floor",
                        p.floor,
                        (s, v) => ({ ...s, floor: v }),
                        lineless && !crowding
                          ? visitHelp.floor
                          : crowding
                            ? crowdingHelp.floor
                            : reliefHelp.floor,
                      ),
                      ...(lineless || loom
                        ? []
                        : [
                            length(
                              "design.relief",
                              p.relief,
                              (s, v) => ({ ...s, relief: v }),
                              history
                                ? historyHelp.low
                                : levelled
                                  ? fieldHelp.low
                                  : births
                                    ? birthHelp.low
                                    : rising
                                      ? chase
                                        ? chaseHelp.low
                                        : flow
                                          ? flowHelp.low
                                          : order
                                            ? climbHelp.lowMember
                                            : turning
                                              ? turnHelp.low
                                              : climbHelp.low
                                      : reliefHelp.relief[p.treatment],
                            ),
                          ]),
                    ])}
                    {p.visits && orbit && (
                      <VisitFields
                        setting={p.visits}
                        floor={p.floor}
                        value={(k) =>
                          length(
                            `visits.${k}`,
                            p.visits![k],
                            (s, v) => {
                              if (!s.visits) return s;
                              const { full: _, ...visits } = s.visits;
                              return {
                                ...s,
                                visits:
                                  k === "full" && Number.isNaN(v)
                                    ? visits
                                    : { ...s.visits, [k]: v },
                              };
                            },
                            visitHelp[k],
                          )
                        }
                        name={(k) => label(`visits.${k}`)!}
                        onChange={tally}
                      />
                    )}
                    {newton && p.basins && (
                      <BasinFields
                        setting={p.basins}
                        floor={p.floor}
                        value={(k) =>
                          length(
                            `basins.${k}`,
                            p.basins![k],
                            (s, v) => {
                              if (!s.basins) return s;
                              const { [k]: _, ...rest } = s.basins;
                              return {
                                ...s,
                                basins:
                                  (k === "from" || k === "full") &&
                                  Number.isNaN(v)
                                    ? (rest as BasinSetting)
                                    : { ...s.basins, [k]: v },
                              };
                            },
                            basinHelp[k],
                          )
                        }
                        name={(k) => label(`basins.${k}`)!}
                        onChange={settleBasins}
                      />
                    )}
                    {receiver && p.light && (
                      <LightFields
                        setting={p.light}
                        receiver={receiver.rays.receiver}
                        floor={p.floor}
                        value={(k) =>
                          length(
                            `light.${k}`,
                            p.light![k],
                            (s, v) => {
                              if (!s.light) return s;
                              const { [k]: _, ...rest } = s.light;
                              return {
                                ...s,
                                light:
                                  (k === "contrast" || k === "full") &&
                                  Number.isNaN(v)
                                    ? (rest as LightSetting)
                                    : { ...s.light, [k]: v },
                              };
                            },
                            lightHelp[k],
                          )
                        }
                        name={(k) => label(`light.${k}`)!}
                        onChange={settleLight}
                      />
                    )}
                    {loom && hung && (
                      <>
                        <DiptychControls
                          source={loom}
                          diptych={hung}
                          low={length(
                            "design.relief",
                            p.relief,
                            (s, v) => ({ ...s, relief: v }),
                            diptychHelp.low,
                          )}
                          high={length(
                            "climb.high",
                            hung.high,
                            (s, v) =>
                              s.diptych
                                ? { ...s, diptych: { ...s.diptych, high: v } }
                                : s,
                            diptychHelp.high,
                          )}
                          onChange={hang}
                        />
                        {cuts !== undefined && (
                          <>
                            <RiserControls
                              setting={hung}
                              layer={p.profile.layerHeight}
                              least={engineError?.least}
                              onChange={shapeRisers}
                            />
                            <ColorControls
                              colors={hung.colors}
                              levels={cuts}
                              what="landing"
                              floor={p.floor}
                              framed={p.rim !== "open"}
                              onChange={(change) =>
                                hang(({ colors, ...d }) => {
                                  const next = change(colors);
                                  return next ? { ...d, colors: next } : d;
                                })
                              }
                            />
                          </>
                        )}
                      </>
                    )}
                    {history && (
                      <>
                        {history.form === "ridges" && (
                          <RiserControls
                            setting={p.history!}
                            layer={p.profile.layerHeight}
                            least={engineError?.least}
                            onChange={shapeRisers}
                          />
                        )}
                        <ColorControls
                          colors={p.history!.colors}
                          levels={history.count}
                          what="landing"
                          floor={p.floor}
                          framed={p.rim !== "open"}
                          onChange={(change) =>
                            recall(({ colors, ...h }) => {
                              const next = change(colors);
                              return next ? { ...h, colors: next } : h;
                            })
                          }
                        />
                      </>
                    )}
                    {levelled && levelled.levels.length > 1 && (
                      <>
                        {levelled.form === "ridges" && (
                          <RiserControls
                            setting={p.field!}
                            layer={p.profile.layerHeight}
                            least={engineError?.least}
                            onChange={shapeRisers}
                          />
                        )}
                        <ColorControls
                          colors={p.field!.colors}
                          levels={levelled.levels.length}
                          what="level"
                          floor={p.floor}
                          framed={p.rim !== "open"}
                          onChange={(change) =>
                            relevel(({ colors, ...f }) => {
                              const next = change(colors);
                              return next ? { ...f, colors: next } : f;
                            })
                          }
                        />
                      </>
                    )}
                    {garden && (
                      <>
                        <Field label="Heights" help={birthHelp.heights}>
                          <select
                            value={births ? "births" : "one"}
                            disabled={!!noBirths}
                            onChange={(e) => {
                              const on = e.currentTarget.value === "births";
                              if (p.births) lastBirths.current = p.births;
                              update(({ births: _, ...s }) =>
                                on
                                  ? {
                                      ...s,
                                      births:
                                        lastBirths.current ?? openingBirths,
                                    }
                                  : s,
                              );
                            }}
                          >
                            <option value="one">One height</option>
                            <option value="births">Rise by generation</option>
                          </select>
                        </Field>
                        {noBirths && <p className="note">{noBirths}</p>}
                        {births && (
                          <>
                            <Field
                              label={label("births.layers")!}
                              help={birthHelp.layers}
                            >
                              <input
                                type="number"
                                min={1}
                                step={1}
                                value={
                                  Number.isNaN(births.layers)
                                    ? ""
                                    : births.layers
                                }
                                onChange={(e) => {
                                  const layers = e.currentTarget.valueAsNumber;
                                  bear((b) => ({ ...b, layers }));
                                }}
                              />
                            </Field>
                            <RiserControls
                              setting={p.births!}
                              layer={p.profile.layerHeight}
                              least={engineError?.least}
                              onChange={shapeRisers}
                            />
                            <ColorControls
                              colors={p.births!.colors}
                              levels={
                                climb?.births && climb.landings
                                  ? climb.landings.length
                                  : generationsOf(source.garden)
                              }
                              what="landing"
                              floor={p.floor}
                              framed={false}
                              onChange={(change) =>
                                bear(({ colors, ...b }) => {
                                  const next = change(colors);
                                  return next ? { ...b, colors: next } : b;
                                })
                              }
                            />
                          </>
                        )}
                      </>
                    )}
                    {!garden && !fractal && drawsLines && (
                      <>
                        {!chase && !flow && (
                          <Field
                            label="Heights"
                            help={
                              inOrder ? climbHelp.engraving : climbHelp.heights
                            }
                          >
                            <select
                              value={
                                order
                                  ? "order"
                                  : turning
                                    ? "turns"
                                    : rising
                                      ? "centers"
                                      : crowding
                                        ? "crowd"
                                        : "one"
                              }
                              disabled={!!level}
                              onChange={(e) => rise(e.currentTarget.value)}
                            >
                              <option value="one">One height</option>
                              {inOrder && (
                                <option value="order">
                                  Rise in the engraving's order
                                </option>
                              )}
                              <option value="centers" disabled={!!stays}>
                                {riser.choice}
                              </option>
                              {bends && (
                                <option value="turns">
                                  Rise where the curve turns
                                </option>
                              )}
                              <option value="crowd">
                                Rise where lines crowd
                              </option>
                            </select>
                          </Field>
                        )}
                        {!chase &&
                          !flow &&
                          stays &&
                          !crowding &&
                          !order &&
                          !turning && <p className="note">{stays}</p>}
                        {crowding && (
                          <>
                            <div className="pair">
                              {length(
                                "density.high",
                                crowding.high,
                                (s, v) =>
                                  s.density
                                    ? {
                                        ...s,
                                        density: { ...s.density, high: v },
                                      }
                                    : s,
                                crowdingHelp.high,
                              )}
                              {length(
                                "density.blur",
                                crowding.blur,
                                (s, v) =>
                                  s.density
                                    ? {
                                        ...s,
                                        density: { ...s.density, blur: v },
                                      }
                                    : s,
                                crowdingHelp.blur,
                              )}
                            </div>
                            <div className="pair">
                              <Field
                                label={label("density.transfer")!}
                                help={crowdingHelp.transfer}
                              >
                                <select
                                  value={crowding.transfer ?? "linear"}
                                  onChange={(e) => {
                                    const log = e.currentTarget.value === "log";
                                    crowd(({ transfer: _, ...d }) =>
                                      log ? { ...d, transfer: "log" } : d,
                                    );
                                  }}
                                >
                                  <option value="linear">In proportion</option>
                                  <option value="log">By the logarithm</option>
                                </select>
                              </Field>
                              {length(
                                "density.full",
                                crowding.full,
                                (s, v) => {
                                  if (!s.density) return s;
                                  const { full: _, ...d } = s.density;
                                  return {
                                    ...s,
                                    density: Number.isNaN(v)
                                      ? d
                                      : { ...d, full: v },
                                  };
                                },
                                crowdingHelp.full,
                              )}
                            </div>
                            <Field
                              label={label("density.count")!}
                              help={crowdingHelp.count}
                            >
                              <select
                                value={crowding.count ?? "family"}
                                onChange={(e) => {
                                  const set = e.currentTarget.value === "lines";
                                  crowd(({ count: _, ...d }) =>
                                    set ? { ...d, count: "lines" } : d,
                                  );
                                }}
                              >
                                <option value="family">
                                  Samples of a family
                                </option>
                                <option value="lines">A finite set</option>
                              </select>
                            </Field>
                          </>
                        )}
                        {rising && (
                          <>
                            {(chase || flow) && (
                              <div className="pair">
                                {(["from", "to"] as const).map((k) =>
                                  length(
                                    `climb.${k}`,
                                    p.climb![k],
                                    (s, v) => {
                                      if (!s.climb) return s;
                                      const { [k]: _, ...climb } = s.climb;
                                      return {
                                        ...s,
                                        climb: Number.isNaN(v)
                                          ? climb
                                          : { ...climb, [k]: v },
                                      };
                                    },
                                    (chase ? chaseHelp : flowHelp)[k],
                                  ),
                                )}
                              </div>
                            )}
                            {paired([
                              length(
                                "climb.high",
                                p.climb!.high,
                                (s, v) =>
                                  s.climb
                                    ? { ...s, climb: { ...s.climb, high: v } }
                                    : s,
                                chase
                                  ? chaseHelp.high
                                  : flow
                                    ? flowHelp.high
                                    : order
                                      ? climbHelp.highMember
                                      : turning
                                        ? turnHelp.high
                                        : climbHelp.high,
                              ),
                              ...(turning
                                ? [
                                    length(
                                      "climb.full",
                                      p.climb!.full,
                                      (s, v) => {
                                        if (!s.climb) return s;
                                        const { full: _, ...climb } = s.climb;
                                        return {
                                          ...s,
                                          climb: Number.isNaN(v)
                                            ? climb
                                            : { ...climb, full: v },
                                        };
                                      },
                                      turnHelp.full,
                                    ),
                                  ]
                                : []),
                              ...(telling === "speed"
                                ? [
                                    length(
                                      "climb.fullSpeed",
                                      p.climb!.fullSpeed,
                                      (s, v) => {
                                        if (!s.climb) return s;
                                        const { fullSpeed: _, ...climb } =
                                          s.climb;
                                        return {
                                          ...s,
                                          climb: Number.isNaN(v)
                                            ? climb
                                            : { ...climb, fullSpeed: v },
                                        };
                                      },
                                      flowHelp.full,
                                    ),
                                  ]
                                : []),
                            ])}
                            <div className="pair">
                              <Field
                                label="Climb"
                                help={
                                  order ? climbHelp.gather : climbHelp.shape
                                }
                              >
                                <select
                                  value={
                                    p.climb!.levels === undefined
                                      ? "smooth"
                                      : "terraces"
                                  }
                                  onChange={(e) =>
                                    terrace(e.currentTarget.value)
                                  }
                                >
                                  <option value="smooth">
                                    {order ? "By member" : "Smooth slopes"}
                                  </option>
                                  <option value="terraces">
                                    {order ? "Landings" : "Terraces"}
                                  </option>
                                </select>
                              </Field>
                              {p.climb!.levels !== undefined && (
                                <Field label="Landings" help={climbHelp.levels}>
                                  <input
                                    type="number"
                                    min={2}
                                    max={maxClimbLevels}
                                    step={1}
                                    value={
                                      Number.isNaN(p.climb!.levels)
                                        ? ""
                                        : p.climb!.levels
                                    }
                                    onChange={(e) => {
                                      const levels =
                                        e.currentTarget.valueAsNumber;
                                      update((s) =>
                                        s.climb
                                          ? {
                                              ...s,
                                              climb: { ...s.climb, levels },
                                            }
                                          : s,
                                      );
                                    }}
                                  />
                                </Field>
                              )}
                            </div>
                            {p.climb!.levels !== undefined && (
                              <RiserControls
                                setting={p.climb!}
                                layer={p.profile.layerHeight}
                                least={engineError?.least}
                                onChange={shapeRisers}
                              />
                            )}
                            {p.climb!.levels !== undefined && (
                              <ColorControls
                                colors={p.climb!.colors}
                                levels={p.climb!.levels}
                                what="landing"
                                floor={p.floor}
                                // A signed reading's frame stands through
                                // several landings, and prints with them.
                                framed={
                                  p.rim !== "open" && turning !== "signed"
                                }
                                onChange={(change) =>
                                  update((s) => {
                                    if (!s.climb) return s;
                                    const { colors, ...climb } = s.climb;
                                    const next = change(colors);
                                    return {
                                      ...s,
                                      climb: next
                                        ? { ...climb, colors: next }
                                        : climb,
                                    };
                                  })
                                }
                              />
                            )}
                            {!withLines &&
                              !order &&
                              !turning &&
                              !chase &&
                              !flow && (
                                <p className="note">
                                  Turn on Construction lines to draw the{" "}
                                  {riser.line}s that rise.
                                </p>
                              )}
                          </>
                        )}
                      </>
                    )}
                    {steppable(draft, p.treatment) && (
                      <StepControls
                        draft={draft}
                        onChange={(change) =>
                          setDraft((d) => (d ? change(d) : d))
                        }
                        terraces={
                          prepared?.unstepped === unstepped &&
                          "fractal" in prepared.solid
                            ? prepared.solid.fractal.terraces
                            : undefined
                        }
                        floor={p.floor}
                        framed={p.rim !== "open"}
                      />
                    )}
                    {!lineless && (
                      <Field label="Wall preset" help={reliefHelp.preset}>
                        <select
                          value={preset ?? ""}
                          onChange={(e) => {
                            const w = Number(e.currentTarget.value);
                            if (!w) return;
                            update((s) => ({
                              ...s,
                              line: w,
                              profile: { ...s.profile, wall: w, strut: w },
                            }));
                          }}
                        >
                          <option value="">Custom</option>
                          <option value="2">2 mm</option>
                          <option value="3">3 mm</option>
                        </select>
                      </Field>
                    )}
                    {!garden && (
                      <>
                        {!fractal &&
                          !loop &&
                          !implicit &&
                          !chase &&
                          !flow &&
                          !loom &&
                          !lineless &&
                          !turning && (
                            <>
                              <Field label="Lines" help={reliefHelp.roles}>
                                <select
                                  value={lines.value}
                                  onChange={(e) => {
                                    const roles = lineChoices.find(
                                      (c) => c.value === e.currentTarget.value,
                                    )?.roles;
                                    update(({ roles: was, ...s }) => {
                                      const next = rolesOf(
                                        roles,
                                        !!was?.includes("construction-lines"),
                                      );
                                      return next ? { ...s, roles: next } : s;
                                    });
                                  }}
                                >
                                  {lineChoices.map((c) => (
                                    <option key={c.value} value={c.value}>
                                      {c.label}
                                    </option>
                                  ))}
                                </select>
                              </Field>
                              <CheckSetting
                                label="Construction lines"
                                topic="Construction lines"
                                checked={withLines}
                                onChange={(on) =>
                                  update(({ roles: was, ...s }) => {
                                    const choice = was?.filter(
                                      (r) => r !== "construction-lines",
                                    );
                                    const next = rolesOf(
                                      choice?.length ? choice : undefined,
                                      on,
                                    );
                                    return next ? { ...s, roles: next } : s;
                                  })
                                }
                                help={reliefHelp.constructionLines}
                              />
                            </>
                          )}
                        {!lineless && (
                          <Field label="Rim" help={reliefHelp.rim}>
                            <select
                              value={p.rim ?? "frame"}
                              onChange={(e) =>
                                set(
                                  "rim",
                                  e.currentTarget
                                    .value as ReliefPhysical["rim"],
                                )
                              }
                            >
                              <option value="frame">Frame</option>
                              <option value="open">Open</option>
                            </select>
                          </Field>
                        )}
                        {loom && hung && (
                          <FrameControls
                            source={loom}
                            diptych={hung}
                            report={pair?.[0].climb?.loom}
                            onChange={hang}
                            field={(pane, k) =>
                              length(
                                `panel.${pane}.${k}`,
                                hung[pane]?.[k],
                                (s, v) => {
                                  if (!s.diptych) return s;
                                  const { [pane]: was, ...d } = s.diptych;
                                  const f = {
                                    ...(was ?? { x: NaN, y: NaN, radius: NaN }),
                                    [k]: v,
                                  };
                                  return {
                                    ...s,
                                    diptych: [f.x, f.y, f.radius].every(
                                      Number.isNaN,
                                    )
                                      ? d
                                      : { ...d, [pane]: f },
                                  };
                                },
                                k === "radius" ? diptychHelp.frame : undefined,
                              )
                            }
                          />
                        )}
                        {!loop && !loom && (
                          <details className="lace-workshop-profile relief-disk">
                            <summary>Part of the drawing</summary>
                            {paired([diskField("x"), diskField("y")])}
                            {diskField("radius")}
                            <p className="note">
                              {p.disk
                                ? "A disk of the study's plane, in its units."
                                : drawn?.automatic
                                  ? `${newton ? "The study's view" : receiver ? "The receiver's window" : "The whole drawing"}: center (${readout(drawn.disk.x, 4)}, ${readout(drawn.disk.y, 4)}), radius ${readout(drawn.disk.radius, 4)}.`
                                  : newton
                                    ? "Empty: the study's view."
                                    : receiver
                                      ? "Empty: the receiver's window."
                                      : "Empty: the whole drawing."}
                            </p>
                          </details>
                        )}
                      </>
                    )}
                    {!lineless &&
                      history?.form !== "filled" &&
                      levelled?.form !== "filled" && (
                        <CheckSetting
                          label="Remove features below the minimums"
                          topic="removing features below the minimums"
                          checked={!!p.simplify}
                          onChange={(on) =>
                            update(({ simplify: _, ...s }) =>
                              on ? { ...s, simplify: true } : s,
                            )
                          }
                          help={
                            chase || turning || flow || loom
                              ? reliefHelp.simplifyOpenings
                              : reliefHelp.simplify
                          }
                        />
                      )}
                    {!lineless &&
                      !loop &&
                      !implicit &&
                      !chase &&
                      !flow &&
                      !loom && (
                        <CheckSetting
                          label="Face down"
                          topic="Face down"
                          checked={!!p.faceDown}
                          onChange={(on) =>
                            update(({ faceDown: _, ...s }) =>
                              on ? { ...s, faceDown: true } : s,
                            )
                          }
                          help={reliefHelp.faceDown}
                        />
                      )}
                    <BackChoice
                      value={p.mount?.kind ?? "flat"}
                      onChoose={(v) => {
                        update(({ mount: was, ...s }) => {
                          const mount = chooseBack(v, was, setAside);
                          return mount ? { ...s, mount } : s;
                        });
                        setFace(faceFor(v));
                      }}
                    />
                    {p.mount && (
                      <KeyholeControls
                        mount={p.mount}
                        profile={p.profile}
                        floor={p.floor}
                        suggestion={suggestion}
                        padSuggestion={padSuggestion}
                        onChange={(change) =>
                          update((s) =>
                            s.mount ? { ...s, mount: change(s.mount) } : s,
                          )
                        }
                        retained={retained.current}
                      />
                    )}
                    <Field label="Printer" help={reliefHelp.printer}>
                      <select
                        value={printer < 0 ? "link" : String(printer)}
                        onChange={(e) => {
                          const d =
                            defaultProfiles[Number(e.currentTarget.value)];
                          if (d)
                            update((s) => ({
                              ...s,
                              profile: withPrinter(s.profile, d),
                            }));
                        }}
                      >
                        {defaultProfiles.map((d, i) => (
                          <option key={d.id} value={i}>
                            {printerName(d.name)}
                          </option>
                        ))}
                        {printer < 0 && (
                          <option value="link">
                            {printerName(p.profile.name) || "From the link"}
                          </option>
                        )}
                      </select>
                    </Field>
                    <p className="note">
                      {readout(p.profile.nozzle)} mm nozzle,{" "}
                      {readout(p.profile.layerHeight)} mm layers; bed{" "}
                      {readout(p.profile.envelope[0])} ×{" "}
                      {readout(p.profile.envelope[1])} ×{" "}
                      {readout(p.profile.envelope[2])} mm
                      {profileEdited(p.profile)
                        ? defaultProfile(p.profile.id)
                          ? "; values edited."
                          : "; values from the link."
                        : "."}
                    </p>
                    <details className="lace-workshop-profile">
                      <summary>Minimums the checks use</summary>
                      {paired(minimums.map(profileField))}
                      {paired(finest.map(profileField))}
                      <p className="note">
                        Each check needs the larger of a minimum and the
                        printer's finest value.
                      </p>
                    </details>
                    <details className="lace-workshop-profile">
                      <summary>Printer bed and slicing</summary>
                      {paired(([0, 1, 2] as const).map(bedField))}
                      {paired(slicing.map(profileField))}
                      <p className="note">
                        The slicing values only count the layers each height
                        prints in; choose them in the slicer.
                      </p>
                    </details>
                    {paired([
                      ...(garden || lineless
                        ? []
                        : [
                            length(
                              "tolerance",
                              p.tolerance,
                              optional("tolerance"),
                              reliefHelp.tolerance,
                            ),
                          ]),
                      length(
                        "grid",
                        p.grid,
                        optional("grid"),
                        receiver
                          ? lightHelp.grid
                          : newton
                            ? basinHelp.grid
                            : orbit
                              ? visitHelp.grid
                              : crowding
                                ? crowdingHelp.grid
                                : reliefHelp.grid,
                      ),
                    ])}
                    <div className="animation-buttons">
                      <button
                        type="button"
                        disabled={running || blocked}
                        onClick={() => void prepare()}
                      >
                        {current ? "Prepare again" : "Prepare solid"}
                      </button>
                      <button
                        type="button"
                        disabled={!running}
                        onClick={cancel}
                      >
                        Cancel
                      </button>
                    </div>
                    {(pair ?? [s]).map((x, i) => {
                      // A loom's panels are a file each, in the order they hang.
                      const which = pair
                        ? `the ${pair[i].climb!.loom!.pane} panel `
                        : "";
                      const loose =
                        x && current && !x.validated ? "(not validated) " : "";
                      return (
                        <div className="relief-save" key={i}>
                          <button
                            type="button"
                            className="lace-workshop-save"
                            disabled={!current || running}
                            onClick={() => save(false, x)}
                          >
                            {which
                              ? `Save ${which}${loose}↓`
                              : `Save 3MF ${loose}↓`}
                          </button>
                          {colors && (
                            <button
                              type="button"
                              className="lace-workshop-save relief-filament-save"
                              style={
                                ribbon ? { backgroundImage: ribbon } : undefined
                              }
                              disabled={!current || running || !x?.project}
                              onClick={() => save(true, x)}
                            >
                              <span>{`Save ${which}for Bambu Studio ${loose}↓`}</span>
                            </button>
                          )}
                        </div>
                      );
                    })}
                    {subject && (
                      <button
                        ref={mode.entry}
                        type="button"
                        className="detail-open"
                        disabled={!current || running}
                        onClick={mode.open}
                      >
                        {pair
                          ? `Print a detail of the ${(s as PlanarSolid).climb!.loom!.pane} panel…`
                          : "Print a detail…"}
                      </button>
                    )}
                    {keyhole?.bonded && s && "fitting" in s && (
                      <FittingSave
                        fitting={s.fitting}
                        file={reliefFileName(
                          titled(s as PlanarSolid),
                          made,
                          s.validated,
                        ).replace(/\.3mf$/, "")}
                        disabled={!current || running}
                      />
                    )}
                    {keyhole && s && (
                      <WallGuideSave
                        report={keyhole}
                        mount={prepared!.mount!}
                        solid={s as PlanarSolid}
                        radius={s.radius}
                        title={`${name}, ${readout(p.diameter)} mm`}
                        file={reliefFileName(name, made, s.validated).replace(
                          /\.3mf$/,
                          "",
                        )}
                        disabled={!current || running}
                        scheme={theme.scheme}
                      />
                    )}
                    {heavy && (
                      // As a large bowl's: said before preparing, since a phone
                      // closes the page that runs out of memory without a word.
                      <p className="note relief-memory">
                        This relief needs about{" "}
                        {mebibytes(
                          Math.round(need! / 2 ** 20 / 10) * 10 * 2 ** 20,
                        )}{" "}
                        of memory to prepare; a phone may close the page first.
                      </p>
                    )}
                    <p className="note" role="status">
                      {status}
                      {prepared && !current && !running
                        ? " Settings changed: prepare again before saving."
                        : ""}
                    </p>
                    {shown && !claimed && (
                      <StudyError message={shown.message} />
                    )}
                  </section>
                  {s &&
                    (("density" in s && s.density) ||
                    ("visits" in s && s.visits) ||
                    ("basins" in s && s.basins) ||
                    ("light" in s && s.light) ? (
                      <SurfaceReport
                        solid={s as PlanarSolid}
                        prepared={prepared!}
                        stale={!current}
                      />
                    ) : (
                      (pair ?? [s as PlanarSolid]).map((x, i) => (
                        <Report
                          key={i}
                          solid={x}
                          riser={riser}
                          prepared={prepared!}
                          stale={!current}
                          onFoot={(chamfer) =>
                            shapeRisers(() => ({ riser: "foot", chamfer }))
                          }
                        />
                      ))
                    ))}
                  {s && "fractal" in s && (
                    <FractalReport solid={s} stale={!current} />
                  )}
                  {keyhole && (
                    <KeyholeReportList
                      report={keyhole}
                      mount={prepared!.mount!}
                      stale={!current}
                    />
                  )}
                </>
              )}
            </aside>
            <section
              className="workspace-stage lace-workshop-figure"
              aria-label="The plaque"
            >
              <div className="workspace-figure">
                <div
                  ref={viewRef}
                  className={`garden-view workspace-view lace-workshop-view${hanging ? " paired" : tilted ? " tilted" : ""}`}
                  aria-busy={running}
                  style={
                    behind
                      ? ({
                          "--view-aspect": keyholeBackAspect,
                        } as CSSProperties)
                      : sideways
                        ? ({
                            "--view-aspect": sideLayout(
                              sideways,
                              prepared!.mount!,
                            ).aspect,
                          } as CSSProperties)
                        : undefined
                  }
                >
                  {behind ? (
                    <KeyholeBack
                      report={keyhole}
                      which={which}
                      region={detail ? region : undefined}
                      mount={prepared!.mount!}
                      radius={s!.radius}
                      wall={
                        s!.checks.find((c) => c.id === "mount-rim")?.limit ?? 0
                      }
                      motion={motion}
                      stale={!current}
                      dark={theme.dark}
                      scheme={theme.scheme}
                    />
                  ) : sideways ? (
                    <BondedSide
                      report={sideways}
                      mount={prepared!.mount!}
                      stale={!current}
                      dark={theme.dark}
                      scheme={theme.scheme}
                    />
                  ) : hanging ? (
                    <PairedPanels
                      solids={hanging}
                      tilt={tilt}
                      above={above || !!viewFailed}
                      stale={!current}
                      busy={running}
                      dark={theme.dark}
                      scheme={theme.scheme}
                      tops={hanging.map((x) => printedLevels(x)?.tops)}
                      filaments={hanging.map((x) => {
                        const l = printedLevels(x);
                        return (
                          l &&
                          topFilaments(
                            x.colors!,
                            l.last,
                            tilt.layer,
                            x.clip - x.grid,
                          )
                        );
                      })}
                      onFail={setViewFailed}
                    />
                  ) : tilted ? (
                    <TiltedRelief
                      solid={surface ? drawn : (s as PlanarSolid)}
                      tilt={tilt}
                      stale={outdated}
                      busy={following ? !fresh : running}
                      dark={theme.dark}
                      scheme={theme.scheme}
                      onFail={setViewFailed}
                    />
                  ) : drawn ? (
                    <div className="detail-plaque">
                      <PlaqueTopView
                        solid={flat as PlanarSolid}
                        decorate={
                          climb?.field
                            ? fieldMarks
                            : climb?.loom
                              ? marks
                              : (tint ?? leftOutCircles)
                        }
                        dark={theme.dark}
                        scheme={theme.scheme}
                        stale={detail ? !current : outdated}
                        tops={tops}
                        filaments={filaments}
                        climb={flatClimb}
                        field={
                          flatField
                            ? {
                                low: flat!.levels.Rest,
                                high: flat!.levels.Plan,
                              }
                            : undefined
                        }
                        landing={shownLanding(flatClimb, tilt.landing)?.top}
                        lost={flatClimb?.riser?.lost}
                      />
                      {detail && region && (
                        <PlaqueRegion
                          region={region}
                          radius={drawn.radius}
                          faceDown={!!drawn.faceDown}
                          ink={detailInks(theme.dark, theme.scheme).region}
                          onMove={(center) =>
                            mode.setRegion((r) => (r ? { ...r, center } : r))
                          }
                          onGrab={mode.setGrabbed}
                        />
                      )}
                    </div>
                  ) : (
                    <p className="garden-placeholder">
                      {running
                        ? "Preparing the solid…"
                        : "Choose a size and treatment, then prepare the solid."}
                    </p>
                  )}
                </div>
                <div className="workspace-notes">
                  {pair && !detail && (
                    <div
                      className="keyhole-faces relief-panels"
                      role="group"
                      aria-label="Panels"
                    >
                      <button
                        type="button"
                        aria-pressed={!!hanging}
                        onClick={() => {
                          setPanel(undefined);
                          setFace("front");
                        }}
                      >
                        Both
                      </button>
                      {pair.map((x) => {
                        const { pane } = x.climb!.loom!;
                        return (
                          <button
                            key={pane}
                            type="button"
                            aria-pressed={!hanging && x === s}
                            onClick={() => setPanel(pane)}
                          >
                            {paneNames[pane]}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {keyhole && (
                    <div className="keyhole-toggles">
                      <KeyholeFaces
                        face={face}
                        onFace={setFace}
                        side={!!keyhole.bonded}
                      />
                      {behind && keyhole.pair && (
                        <KeyholeSeatChoice which={which} onWhich={setWhich} />
                      )}
                    </div>
                  )}
                  {surface && !behind && !sideways && !detail && (
                    <div
                      className={
                        orbit || newton || receiver
                          ? "keyhole-toggles"
                          : undefined
                      }
                    >
                      <div
                        className="keyhole-faces"
                        role="group"
                        aria-label="View"
                      >
                        {crowdedViews.map((v) => (
                          <button
                            key={v.name}
                            type="button"
                            aria-pressed={tilt.turn === v.turn}
                            disabled={!!viewFailed}
                            onClick={() => tilt.setTurn(v.turn)}
                          >
                            {v.name}
                          </button>
                        ))}
                      </div>
                      {orbit && p.visits && (
                        <SurfaceChoice
                          terraced={p.visits.terraces !== undefined}
                          onChoose={cut}
                        />
                      )}
                      {receiver && p.light && (
                        <>
                          <TransferChoice
                            transfer={p.light.transfer}
                            onChoose={(transfer) =>
                              settleLight((l) => ({ ...l, transfer }))
                            }
                          />
                          <SurfaceChoice
                            terraced={p.light.terraces !== undefined}
                            onChoose={cutReceiver}
                          />
                        </>
                      )}
                      {newton && p.basins && (
                        <>
                          <ReadingChoice
                            reading={p.basins.reading}
                            onChoose={(reading) =>
                              cutPlane(
                                p.basins!.terraces !== undefined,
                                reading,
                              )
                            }
                          />
                          <SurfaceChoice
                            terraced={p.basins.terraces !== undefined}
                            onChoose={(on) => cutPlane(on)}
                          />
                        </>
                      )}
                    </div>
                  )}
                  {climb && !surface && !behind && !sideways && !detail && (
                    <div
                      className="keyhole-faces"
                      role="group"
                      aria-label="View"
                    >
                      {[false, true].map((v) => (
                        <button
                          key={String(v)}
                          type="button"
                          aria-pressed={tilted === !v}
                          disabled={!v && !!viewFailed}
                          onClick={() => setAbove(v)}
                        >
                          {v ? "From above" : "Tilted"}
                        </button>
                      ))}
                    </div>
                  )}
                  {climb?.members &&
                    !climb.history &&
                    !climb.field &&
                    !crowded &&
                    !behind &&
                    !sideways &&
                    !detail && (
                      <div className="relief-order">
                        <button
                          type="button"
                          disabled={!order}
                          onClick={() => {
                            turned.current = true;
                            update((s) =>
                              s.climb?.order
                                ? {
                                    ...s,
                                    climb: {
                                      ...s.climb,
                                      order:
                                        s.climb.order === "up" ? "down" : "up",
                                    },
                                  }
                                : s,
                            );
                          }}
                        >
                          Reverse the climb
                        </button>
                        <SteadyNote
                          testid="climb-ends"
                          text={`${orderedEnds(s as PlanarSolid, order ?? climb.order!)}${running ? " Preparing…" : ""}`}
                          longest={`${orderedEnds(s as PlanarSolid, order ?? climb.order!)} Preparing…`}
                        />
                      </div>
                    )}
                  {climb?.history && !behind && !sideways && !detail && (
                    <div className="relief-order">
                      <button
                        type="button"
                        onClick={() => {
                          turned.current = true;
                          recall((h) => ({
                            ...h,
                            order: h.order === "up" ? "down" : "up",
                          }));
                        }}
                      >
                        Reverse the climb
                      </button>
                      <SteadyNote
                        testid="climb-ends"
                        text={`${historyEnds(history!.form, history!.order)}${running ? " Preparing…" : ""}`}
                        longest={`${historyEnds("filled", "down")} Preparing…`}
                      />
                    </div>
                  )}
                  {climb?.field &&
                    climb.field.levels.length > 1 &&
                    !behind &&
                    !sideways &&
                    !detail && (
                      <div className="relief-order">
                        <button
                          type="button"
                          onClick={() => {
                            turned.current = true;
                            relevel((f) => ({
                              ...f,
                              order: f.order === "up" ? "down" : "up",
                            }));
                          }}
                        >
                          Reverse the climb
                        </button>
                        <SteadyNote
                          testid="climb-ends"
                          text={`${fieldEnds(p.field!.order)}${running ? " Preparing…" : ""}`}
                          longest={`${fieldEnds("up")} Preparing…`}
                        />
                      </div>
                    )}
                  {climb?.loom && !behind && !sideways && !detail && (
                    <>
                      <div className="relief-order">
                        <button
                          type="button"
                          onClick={() => {
                            turned.current = true;
                            hang((d) => ({
                              ...d,
                              order: d.order === "up" ? "down" : "up",
                            }));
                          }}
                        >
                          Reverse the climb
                        </button>
                        <SteadyNote
                          testid="climb-ends"
                          text={`${diptychEnds(climb.loom, hung!.order)}${running ? " Preparing…" : ""}`}
                          longest={`${diptychEnds(climb.loom, "down")} Preparing…`}
                        />
                      </div>
                      <FollowLoom
                        reports={(hanging ?? [s as PlanarSolid]).map(
                          (x) => x.climb!.loom!,
                        )}
                        tilt={tilt}
                      />
                    </>
                  )}
                  {climb?.births && !behind && !sideways && !detail && (
                    <div className="relief-order">
                      <button
                        type="button"
                        disabled={!births}
                        onClick={() => {
                          turned.current = true;
                          bear((b) => ({
                            ...b,
                            order: b.order === "up" ? "down" : "up",
                          }));
                        }}
                      >
                        Reverse the climb
                      </button>
                      <SteadyNote
                        testid="climb-ends"
                        text={`${birthEnds(climb.births, births?.order ?? climb.births.order)}${running ? " Preparing…" : ""}`}
                        longest={`${birthEnds(climb.births, "down")} Preparing…`}
                      />
                    </div>
                  )}
                  {turning && !behind && !sideways && !detail && (
                    <div className="relief-order">
                      <div
                        className="keyhole-faces"
                        role="group"
                        aria-label="Read curvature by"
                      >
                        {(["magnitude", "signed"] as const).map((v) => (
                          <button
                            key={v}
                            type="button"
                            aria-pressed={turning === v}
                            onClick={() => readTurns(v)}
                          >
                            {v === "signed" ? "Signed" : "Magnitude"}
                          </button>
                        ))}
                      </div>
                      <SteadyNote
                        testid="turn-reading"
                        text={`${turnHelp.reading[turning]}${running ? " Preparing…" : ""}`}
                        longest={`${turnHelp.reading.signed} Preparing…`}
                      />
                    </div>
                  )}
                  {telling && !behind && !sideways && !detail && (
                    <div className="relief-order">
                      <div
                        className="keyhole-faces"
                        role="group"
                        aria-label="Heights tell"
                      >
                        {(["time", "speed"] as const).map((v) => (
                          <button
                            key={v}
                            type="button"
                            aria-pressed={telling === v}
                            onClick={() => tell(v)}
                          >
                            {v === "time" ? "Time" : "Speed"}
                          </button>
                        ))}
                      </div>
                      <SteadyNote
                        testid="flow-reading"
                        text={`${flowHelp.reading[telling]}${running ? " Preparing…" : ""}`}
                        longest={`${flowHelp.reading.time} Preparing…`}
                      />
                    </div>
                  )}
                  {(climb || surface) && viewFailed && (
                    <p className="note">The tilted view: {viewFailed}</p>
                  )}
                  {behind && <KeyholeMotionControls motion={motion} />}
                  {behind ? (
                    <KeyholeLegend bonded={!!keyhole.bonded} />
                  ) : sideways ? (
                    <BondedSideLegend report={sideways} />
                  ) : crowded && !detail ? (
                    <CrowdedControls
                      solid={drawn}
                      tilt={tilt}
                      blur={crowding?.blur ?? crowded.blur}
                      onBlur={
                        crowding && ((blur) => crowd((d) => ({ ...d, blur })))
                      }
                      dark={theme.dark}
                      scheme={theme.scheme}
                    />
                  ) : visits && p.visits && !detail ? (
                    <VisitControls
                      solid={drawn}
                      tilt={tilt}
                      setting={p.visits}
                      onChange={(change) => tally((v) => ({ ...v, ...change }))}
                      dark={theme.dark}
                      scheme={theme.scheme}
                    />
                  ) : basins && p.basins && !detail ? (
                    <BasinControls
                      solid={drawn}
                      tilt={tilt}
                      setting={p.basins}
                      onChange={(change) =>
                        settleBasins((b) => ({ ...b, ...change }))
                      }
                      dark={theme.dark}
                      scheme={theme.scheme}
                    />
                  ) : lit && p.light && !detail ? (
                    <LightControls
                      solid={drawn}
                      tilt={tilt}
                      setting={p.light}
                      onChange={(change) =>
                        settleLight((l) => ({ ...l, ...change }))
                      }
                      dark={theme.dark}
                      scheme={theme.scheme}
                    />
                  ) : tilted ? (
                    <TiltedControls
                      solid={s as PlanarSolid}
                      riser={riser}
                      tilt={tilt}
                      dark={theme.dark}
                      scheme={theme.scheme}
                    />
                  ) : (
                    s && (
                      <>
                        {(climb?.landings || assigned) && !detail && (
                          <>
                            <div className="relief-sliders">
                              {climb && !climb.loom && (
                                <LandingSlider climb={climb} tilt={tilt} />
                              )}
                              {assigned && (
                                <LayerSlider
                                  colors={assigned}
                                  layer={tilt.layer}
                                  onLayer={tilt.setLayer}
                                />
                              )}
                            </div>
                            {climb && !climb.loom && (
                              <LandingNote climb={climb} tilt={tilt} above />
                            )}
                            {assigned && (
                              <LayerNote colors={assigned} layer={tilt.layer} />
                            )}
                          </>
                        )}
                        <PlaqueLegend
                          solid={s as PlanarSolid}
                          dark={theme.dark}
                          scheme={theme.scheme}
                          leftOut={!!s.cutoff?.circles?.length}
                          stepped={!!steps}
                          terraced={
                            "fractal" in s! && !!s.fractal.steps?.terraces
                          }
                          filaments={assigned?.filaments}
                          bands={
                            assigned && !assigned.cycles
                              ? filamentNames(
                                  assigned,
                                  steps ? "level" : "landing",
                                )
                              : undefined
                          }
                          climbing={!!climb}
                          marked={
                            climb?.field
                              ? fieldMarked(climb.field)
                              : climb?.loom && "Line followed"
                          }
                          lost={!!climb?.riser?.lost?.length}
                          field={!!surface && !climb}
                        />
                      </>
                    )
                  )}
                </div>
              </div>
            </section>
          </div>
        </FieldErrorContext.Provider>
      </ScalarStatus.Provider>
    </dialog>
  );
}

// The tops of a pre-colored climb's landings, lowest first, and the layers they end on.
function printedLevels(s: PlanarSolid) {
  const l = s.colors && s.climb?.landings;
  return l && { tops: l.map((x) => x.top), last: l.map((x) => x.layer) };
}

// Where a climbing relief's lines stand, by what they are (#768).
function climbTops(c: ClimbReport, rest: number, riser: Riser) {
  const names: Record<string, string> = {
    curve: "curve",
    construction: riser.crest,
    frame: "frame",
  };
  const at = (z: number) =>
    c.roles
      .filter((r) => r.from === z && r.to === z && names[r.role])
      .map((r) => names[r.role]);
  const lines = c.roles.some((r) => r.from !== r.to);
  const low = [...at(c.low), ...(lines && riser.low ? [riser.low] : [])],
    high = at(c.high);
  const tops = [
    low.length &&
      `the ${listed(low)} ${low.length > 1 ? "stand" : "stands"} at ${readout(c.low)} mm`,
    high.length &&
      `the ${listed(high)} ${low.length ? "" : "stands "}at ${readout(c.high)} mm`,
  ]
    .filter(Boolean)
    .join(" and ");
  const climbs =
    lines &&
    `${riser.climbers} climbs from ${low.length && high.length ? "one to the other" : `${readout(c.low)} mm to ${readout(c.high)} mm`}${c.landings ? ` in ${plural(c.landings.length, "landing")}` : ""}`;
  const text = [tops, climbs].filter(Boolean).join("; ");
  return `${capital(text)}. The floor's top is at ${readout(rest)} mm.`;
}

// Where an engraving's members stand (#775), and what stays low beside them.
function memberTops(s: PlanarSolid) {
  const c = s.climb!,
    all = c.members!;
  const first = all[0],
    last = all.at(-1)!;
  const framed = c.roles.some((r) => r.role === "frame");
  const alike = (c.shared ?? []).map(
    (r) =>
      ({
        curve: "curve",
        construction: "construction",
        "construction-lines": "construction lines",
      })[r],
  );
  const low = [...(framed ? ["frame"] : []), ...alike];
  const which = alike.length
    ? `, which every member draws alike, ${low.length > 1 || alike[0] === "construction lines" ? "stay" : "stays"}`
    : " stays";
  const gone = all.filter((m) => !m.drawn).length;
  return `Members stand by their values, from ${memberName(s, first)} at ${readout(first.top)} mm to ${readout(last.value)} at ${readout(last.top)} mm${c.landings ? `, on ${plural(c.landings.length, "landing")}` : ""}.${gone ? ` ${count(gone)} of them ${gone === 1 ? "draws" : "draw"} nothing, and ${gone === 1 ? "its step stays" : "their steps stay"} empty.` : ""}${low.length ? ` The ${low.length > 1 ? low.join(" and the ") : low[0]}${which} at ${readout(c.low)} mm.` : ""} The floor's top is at ${readout(s.levels.Rest)} mm.`;
}

// The report of a line-density relief (#774), a map's visits (#789), Newton basins (#790)
// or a receiver's light (#791): a surface with no lines of its own to count, clip or keep
// apart.
function SurfaceReport({
  solid: s,
  prepared,
  stale,
}: {
  solid: PlanarSolid;
  prepared: Prepared;
  stale: boolean;
}) {
  const r = s.density,
    visits = s.visits,
    basins = s.basins,
    lit = s.light;
  const size = [0, 1, 2].map((k) => s.mesh.max[k] - s.mesh.min[k]);
  return (
    <section
      className="lace-workshop-report"
      aria-label="Solid report"
      data-stale={stale || undefined}
    >
      <p
        className="lace-workshop-verdict"
        data-validated={s.validated || undefined}
      >
        <strong>{plaqueVerdict(s.checks, s.validated)}</strong>
        {stale ? " Settings changed since: prepare again." : ""}
      </p>
      <p className="note">
        {size.map((v) => readout(v, 5)).join(" × ")} mm,{" "}
        {plural(s.mesh.components, "body", "bodies")}.{" "}
        {visits
          ? visitTops(visits, s.levels.Rest, s.top!, s.climb?.landings?.length)
          : lit
            ? lightTops(lit, s.levels.Rest, s.top!, s.climb?.landings?.length)
            : basins
              ? basinTops(
                  basins,
                  s.levels.Rest,
                  s.top!,
                  s.climb?.landings?.length,
                )
              : `The surface rises from the floor's top at ${readout(s.levels.Rest)} mm to ${readout(s.top!, 5)} mm, highest where ${plural(r!.drawn, "construction line")} ${r!.drawn === 1 ? "runs" : "crowd"}.`}
      </p>
      {s.colors && <ColorPlan colors={s.colors} what="landing" />}
      <PlaqueChecks
        title="The solid"
        checks={s.checks.filter((c) => geometryChecks.has(c.id))}
      />
      <PlaqueChecks
        title="Against the printer"
        checks={s.checks.filter((c) => c.required && !geometryChecks.has(c.id))}
      />
      <PlaqueChecks
        title="Notes"
        checks={s.checks.filter((c) => !c.required)}
      />
      <details className="lace-workshop-work">
        <summary>Construction and work</summary>
        <p className="note">
          Scale {readout(s.scale, 4)} mm per unit of the source; grid step{" "}
          {readout(s.grid, 3)} mm.
          {s.climb
            ? ""
            : ` Triangles merge where they stay within ${readout(s.stats.deviation, 3)} mm of the grid's heights.`}
        </p>
        <p className="note">
          {visits
            ? `${plural(visits.counted, "visit")} counted in bins ${readout(visits.bin, 3)} mm wide`
            : lit
              ? `Light from ${plural(lit.cells, "cell")} collected in bins ${readout(lit.bin, 3)} mm wide`
              : basins
                ? `${plural(basins.samples, "start")} followed, ${readout(basins.spacing, 2)} mm apart${basins.borders ? `, ${plural(basins.borders, "border point")} found` : ""}`
                : `${plural(r!.lines, "line")} integrated`}
          , {count(s.stats.nodes)} field nodes, {count(s.stats.vertices)}{" "}
          vertices, {count(s.stats.triangles)} triangles,{" "}
          {count(s.stats.pairTests)} triangle-pair tests. Prepared in{" "}
          {readout(prepared.wall / 1000, 3)} s
          {prepared.worker !== undefined
            ? ` (${readout(prepared.worker / 1000, 3)} s in the worker)`
            : ""}
          ; the file is {mebibytes(s.stats.packageBytes)}
          {s.stats.memory
            ? `, and the worker's memory reached ${mebibytes(s.stats.memory)}`
            : ""}
          .
        </p>
      </details>
    </section>
  );
}

function Report({
  solid: s,
  riser,
  prepared,
  stale,
  onFoot,
}: {
  solid: PlanarSolid;
  riser: Riser;
  prepared: Prepared;
  stale: boolean;
  // Gives the steps a foot in place of the slopes a change of filament crosses.
  onFoot: (layers: number) => void;
}) {
  const verdict = plaqueVerdict(s.checks, s.validated);
  // A relief filled as terraces (#747) has no lines to rise.
  const terraced =
    "fractal" in s && !!(s as FractalSolid).fractal.steps?.terraces;
  const w = s.mesh.max[0] - s.mesh.min[0],
    d = s.mesh.max[1] - s.mesh.min[1],
    h = s.mesh.max[2] - s.mesh.min[2];
  const past = s.climb?.history;
  const field = s.climb?.field;
  const chase = s.climb?.chase;
  const flow = s.climb?.flow;
  const loom = s.climb?.loom;
  const kept = s.members?.filter((m) => m.status === "kept").length ?? 0;
  const values = distinctReadouts(s.climb?.members?.map((m) => m.value) ?? []);
  const what =
    past || field || chase || flow || loom
      ? ""
      : s.cutoff
        ? `${count(s.cutoff.admitted)} of ${count(s.cutoff.total)} circles kept${s.cutoff.left?.length ? `; circles of ${readout(s.cutoff.radius, 3)} mm or less leave whole` : ""}.`
        : s.members && s.members.length > 1
          ? `${count(kept)} of ${count(s.members.length)} members drawn.`
          : `${plural(s.paths.length, "path")} drawn${s.source.clipped ? `, ${count(s.source.clipped)} cut at the disk` : ""}.`;
  return (
    <section
      className="lace-workshop-report"
      aria-label={
        loom ? `${paneNames[loom.pane]}, solid report` : "Solid report"
      }
      data-stale={stale || undefined}
    >
      {loom && (
        <h3 className="lace-workshop-heading">
          {loom.pane === loom.first ? 1 : 2} · {paneNames[loom.pane]}
        </h3>
      )}
      <p
        className="lace-workshop-verdict"
        data-validated={s.validated || undefined}
      >
        <strong>{verdict}</strong>
        {stale ? " Settings changed since: prepare again." : ""}
      </p>
      <p className="note">
        {readout(w, 5)} × {readout(d, 5)} × {readout(h, 5)} mm,{" "}
        {plural(s.mesh.components, "body", "bodies")}
        {s.faceDown ? ", turned face down for printing" : ""}. {what}{" "}
        {s.climb
          ? past
            ? historyTops(
                past,
                s.levels.Rest,
                s.climb.roles.some((r) => r.role === "frame"),
              )
            : field
              ? fieldTops(
                  field,
                  s.levels.Rest,
                  s.climb.roles.some((r) => r.role === "frame"),
                )
              : chase
                ? chaseTops(
                    chase,
                    s.climb.low,
                    s.levels.Rest,
                    s.climb.roles.some((r) => r.role === "frame"),
                    s.climb.landings?.length,
                  )
                : loom
                  ? diptychTops(
                      loom,
                      s.climb.low,
                      s.climb.high,
                      s.levels.Rest,
                      s.climb.roles.some((r) => r.role === "frame"),
                      s.climb.landings?.length,
                    )
                  : flow
                    ? flowTops(
                        flow,
                        s.climb.low,
                        s.climb.high,
                        s.levels.Rest,
                        s.climb.roles.some((r) => r.role === "frame"),
                        s.climb.landings?.length,
                      )
                    : s.climb.members
                      ? memberTops(s)
                      : s.climb.turns
                        ? turnTops(
                            s.climb.turns,
                            s.levels.Rest,
                            s.climb.roles.some((r) => r.role === "frame"),
                            s.climb.landings?.length,
                          )
                        : s.climb.births
                          ? birthTops(s.climb.births, s.levels.Rest)
                          : climbTops(s.climb, s.levels.Rest, riser)
          : terraced
            ? `Terraces rise from ${readout(s.levels.Plan)} mm past the first level, stepping by band to ${readout(s.top!)} mm${s.levels.Rest ? `, the floor's top at ${readout(s.levels.Rest)} mm outside every level` : ", open outside every level"}.`
            : s.levels.Plan > s.levels.Rest
              ? `Lines rise to ${readout(s.levels.Plan)} mm${s.top ? `, stepping by level to ${readout(s.top)} mm` : ""}${s.levels.Rest ? `, the floor's top at ${readout(s.levels.Rest)} mm` : ""}.`
              : `The slab's top is at ${readout(s.levels.Rest)} mm, the grooves' floors at ${readout(s.levels.Plan)} mm.`}
      </p>
      {past && (
        <p className="note" data-testid="history-nesting">
          {crossingNote(past)}
        </p>
      )}
      {field && (
        <p className="note" data-testid="field-note">
          {[fillNote(field), saddleNote(field)].filter(Boolean).join(" ")}
        </p>
      )}
      {chase && (
        <p className="note" data-testid="chase-end">
          {chaseEnd(chase)}
        </p>
      )}
      {flow && flowNote(flow) && (
        <p className="note" data-testid="flow-note">
          {flowNote(flow)}
        </p>
      )}
      {s.climb?.riser && (
        <p className="note" data-testid="riser-report">
          {riserText(
            s.climb.riser,
            ...((["area", "plan"] as const).map((k) =>
              s.climb!.landings!.reduce((sum, l) => sum + (l[k] ?? 0), 0),
            ) as [number, number]),
          )}
        </p>
      )}
      <PlaqueChecks
        title="The solid"
        checks={s.checks.filter((c) => geometryChecks.has(c.id))}
      />
      <PlaqueChecks
        title="Against the printer"
        checks={s.checks.filter((c) => c.required && !geometryChecks.has(c.id))}
      />
      <PlaqueChecks
        title="Notes"
        checks={s.checks.filter((c) => !c.required)}
      />
      {past && (
        <details className="lace-workshop-work">
          <summary>Each outline's time</summary>
          <ol className="fractal-levels" aria-label="Each outline">
            {past.outlines.map((o, i) => (
              <li key={o.share}>
                {outlineRow(past, i, s.climb!.members?.[i])}
              </li>
            ))}
          </ol>
        </details>
      )}
      {field && (
        <details className="lace-workshop-work">
          <summary>Each level</summary>
          <ol className="fractal-levels" aria-label="Each level">
            {field.levels.map((l, i) => (
              <li key={l.level}>{levelRow(field, i)}</li>
            ))}
          </ol>
        </details>
      )}
      {chase && (
        <details className="lace-workshop-work">
          <summary>Each pursuer's arm</summary>
          <p className="note">{contactText(chase)}</p>
          <ol className="fractal-levels" aria-label="Each pursuer">
            {chase.arms.map((_, i) => (
              <li key={i}>{armRow(chase, i)}</li>
            ))}
          </ol>
        </details>
      )}
      {flow && (
        <details className="lace-workshop-work">
          <summary>Each seed's line</summary>
          <ol className="fractal-levels" aria-label="Each seed">
            {flow.lines.map((_, i) => (
              <li key={i}>{flowRow(flow, i)}</li>
            ))}
          </ol>
        </details>
      )}
      {loom && (
        <details className="lace-workshop-work">
          <summary>Each line</summary>
          <ol className="fractal-levels" aria-label="Each line">
            {loom.members.map((m, i) => (
              <li key={m.id}>{loomRow(loom, i)}</li>
            ))}
          </ol>
        </details>
      )}
      {s.climb?.members && !past && !field && (
        <details className="lace-workshop-work">
          <summary>Each member's height</summary>
          <ol className="fractal-levels" aria-label="Each member">
            {s.climb.members.map((m) => (
              <li key={m.index}>
                Member {count(m.index + 1)}, at {values[m.index]}:{" "}
                {m.drawn
                  ? `${readout(m.top, 4)} mm high, ${share(m.shown)} of it showing.`
                  : `draws no line here; its step, ${readout(m.top, 4)} mm high, stays empty.`}
              </li>
            ))}
          </ol>
        </details>
      )}
      {s.climb?.births && (
        <details className="lace-workshop-work">
          <summary>Each generation's height</summary>
          <ol className="fractal-levels" aria-label="Each generation">
            {s.climb.births.generations.map((g) => (
              <li key={g.generation}>{generationText(g)}</li>
            ))}
          </ol>
        </details>
      )}
      {s.climb?.landings && (
        <details className="lace-workshop-work">
          <summary>Each landing's layers</summary>
          <p className="note">
            {s.climb.floorLayer
              ? `The floor ends on layer ${count(s.climb.floorLayer)}. Layers count from 1, the first.`
              : ""}
          </p>
          <ol className="fractal-levels" aria-label="Each landing">
            {s.climb.landings.map((l, i) => (
              <li key={l.from}>
                {readout(l.top, 4)} mm high, {landingLayers(l)}
                {s.colors
                  ? `, filament ${count(s.colors.levels[i])}`
                  : ""}; {landingArea(l)}.{landingAsked(l)}
              </li>
            ))}
          </ol>
        </details>
      )}
      {s.colors && (
        <ColorPlan
          colors={s.colors}
          what="landing"
          clear={clearStarts(s.climb?.riser, s.climb?.landings?.length ?? 0)}
          onFoot={
            s.climb?.riser &&
            s.climb.riser.kind !== "foot" &&
            s.climb.riser.least > 1
              ? () =>
                  onFoot(Math.min(openingChamfer, s.climb!.riser!.least - 1))
              : undefined
          }
        />
      )}
      <details className="lace-workshop-work">
        <summary>Construction and work</summary>
        {past?.form === "filled" ? (
          <p className="note">
            Scale {readout(s.scale, 4)} mm per unit of the loop; grid step{" "}
            {readout(s.grid, 3)} mm. Terrace edges lie within about{" "}
            {readout(s.approximation.bound, 3)} mm of the flow's own outlines.
          </p>
        ) : field?.form === "filled" ? (
          <p className="note">
            Scale {readout(s.scale, 4)} mm per unit of the study; grid step{" "}
            {readout(s.grid, 3)} mm. Terrace edges are found on F itself.
          </p>
        ) : terraced ? (
          <p className="note">
            Scale {readout(s.scale, 4)} mm per unit of the source; grid step{" "}
            {readout(s.grid, 3)} mm. Terrace edges follow the sampled field,
            within {readout(s.approximation.bound, 3)} mm of the level sets it
            samples.
          </p>
        ) : (
          <p className="note">
            Scale {readout(s.scale, 4)} mm per unit of the source; grid step{" "}
            {readout(s.grid, 3)} mm. Centerlines lie within{" "}
            {readout(s.approximation.bound, 3)} mm of the source, and the
            contour within {readout(s.stats.deviation, 3)} mm of their bands;{" "}
            {plural(s.stats.specks, "speck")} under a grid step filled.{" "}
            {plural(s.source.pieces, "separate source piece")}.
          </p>
        )}
        {s.climb && (
          <p className="note">
            The top is {plural(s.climb.regions, "region")}
            {s.climb.turns || chase || flow || loom || s.climb.riser
              ? ""
              : ", each one plane"}
            , with {count(Math.round(s.climb.walls))} mm² of upright wall
            between them.
          </p>
        )}
        <p className="note">
          {count(s.source.points)} source points,{" "}
          {terraced || (past ?? field)?.form === "filled"
            ? ""
            : `${count(s.stats.strokes)} strokes, `}
          {count(s.stats.nodes)} field nodes, {count(s.stats.vertices)}{" "}
          vertices, {count(s.stats.triangles)} triangles,{" "}
          {count(s.stats.pairTests)} triangle-pair tests. Prepared in{" "}
          {readout(prepared.wall / 1000, 3)} s
          {prepared.worker !== undefined
            ? ` (${readout(prepared.worker / 1000, 3)} s in the worker)`
            : ""}
          ; the file is {mebibytes(s.stats.packageBytes)}
          {s.stats.memory
            ? `, and the worker's memory reached ${mebibytes(s.stats.memory)}`
            : ""}
          .
        </p>
      </details>
    </section>
  );
}

// The fractal source's provenance and what the sampled field could not
// settle.
function FractalReport({
  solid: s,
  stale,
}: {
  solid: FractalSolid;
  stale: boolean;
}) {
  const f = s.fractal;
  const r = f.recursive;
  const c = f.contour;
  const steps = f.steps;
  return (
    <section
      className="lace-workshop-report"
      aria-label="Source report"
      data-stale={stale || undefined}
      data-testid="fractal-report"
      data-view={c ? JSON.stringify(c.view) : undefined}
    >
      <h3 className="lace-workshop-heading">The source</h3>
      {r && (
        <p className="note">
          {r.family === "koch" ? "Koch snowflake" : "Sierpiński triangle"}{" "}
          generation {r.depth}
          {r.family === "koch"
            ? ""
            : `, ratio ${readout(r.ratio ?? 0, 4)}`}:{" "}
          {plural(r.primitives, "piece")}, {plural(r.paths, "outline")} of{" "}
          {count(r.points)} exact points ({r.version}). It is not the limit set:
          within {readout(r.hausdorff, 3)} model units of{" "}
          {r.family === "koch" ? "the next generation" : "it"}.
        </p>
      )}
      {c && (
        <>
          <p className="note">
            {c.field === "smooth" ? "Smoothed escape ν" : "Distance estimate E"}{" "}
            in the {c.plane === "parameter" ? "Mandelbrot" : "Julia"} plane
            {c.c
              ? ` at c = ${readout(c.c.x, 5)} + ${readout(c.c.y, 5)}i`
              : ""}, {count(c.view.width)} × {count(c.view.height)} samples of{" "}
            {readout(c.spacing, 3)}, capped at {count(c.iterations)} (
            {c.version}). Points lie within {readout(c.declared, 3)} of the
            sampled field's level set where each cell settles it (
            {readout(c.declared * s.scale, 3)} mm on the plaque).
          </p>
          <p className="note">
            Samples: {count(c.classes.escaped)} escaped with a value,{" "}
            {count(c.classes.interior)} interior, {count(c.classes.undecided)}{" "}
            undecided, {count(c.classes.precision)} unresolved by precision,{" "}
            {count(c.classes.unsmoothed)} escaped without a value.
          </p>
          {steps && <StepBands steps={steps} />}
          {steps &&
            f.colors &&
            (f.colors.cycles ? (
              <FilamentNote steps={steps} colors={f.colors} />
            ) : (
              <ColorPlan colors={f.colors} what="level" />
            ))}
          <ul className="fractal-levels" aria-label="Contour levels">
            {c.levels.map((l, i) => (
              <li key={i} data-level={l.level}>
                {c.field === "smooth" ? "ν" : "E"} = {readout(l.level, 4)}:{" "}
                {plural(l.loops, "loop")}
                {l.open
                  ? `, ${plural(l.open, "open piece")} (${count(l.edgeEnds)} ends at the view's edge)`
                  : ""}
                {l.maxDepth ? `, nested ${l.maxDepth} deep` : ""}
                {l.unresolved
                  ? `; ${plural(l.unresolved, "crossing")} into samples without a value`
                  : ""}
                {l.ambiguous ? `; ${plural(l.ambiguous, "saddle cell")}` : ""}
                {steps
                  ? `; ${steps.terraces ? "the terrace past it" : "top"} at ${readout(steps.levels[i].top)} mm, ${bandLayers(steps.levels[i])}${f.colors ? `, filament ${count(f.colors.levels[i])}` : ""}`
                  : ""}
                .
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="note">
        Source work: {count(f.work.samples)} samples, {count(f.work.attempts)}{" "}
        iterations, {count(f.work.points)} points,{" "}
        {readout(f.work.millis / 1000, 3)} s.
      </p>
    </section>
  );
}

// Which filament prints what in a pre-colored relief (#750), and the
// changes Bambu Studio makes at the profile's layers, with their purge.
function FilamentNote({
  steps,
  colors: c,
}: {
  steps: StepsReport;
  colors: ColorsReport;
}) {
  const holder = [c.floor && "floor", c.frame && "frame"]
    .filter(Boolean)
    .join(" and ");
  const rest = !holder
    ? ""
    : c.base
      ? c.frame > 1
        ? "; filament 1 prints the floor, and the frame prints in the lowest's"
        : `; filament 1 prints the ${holder}`
      : `; the ${holder} print${holder.includes(" and ") ? "" : "s"} in the lowest's`;
  return (
    <p className="note" data-testid="filament-note">
      The {steps.terraces ? "terraces" : "levels"} cycle through filaments{" "}
      {count(c.base ? 2 : 1)}–{count(c.filaments)}, lowest first{rest}. At{" "}
      {readout(steps.step / steps.layers)} mm layers, Bambu Studio changes
      filament {plural(c.changes, "time")}, purging about{" "}
      {readout(c.purge[0], 2)}–{readout(c.purge[1], 2)} g besides its prime
      tower.
      {c.within
        ? " Each layer of the lowest level, beside the frame, takes one, so finer layers take more."
        : ""}
    </p>
  );
}

// A level's color band, in the slicer's layers.
const bandLayers = (l: { from: number; layer: number }) =>
  l.from === l.layer ? `layer ${l.layer}` : `layers ${l.from}–${l.layer}`;

// Where filament changes print each level of a stepped relief in its own
// color: before the first layer of each level's band above the lowest, and
// before the lowest's to set the lines (or terraces) apart from the floor.
function StepBands({ steps }: { steps: StepsReport }) {
  const byRank = [...steps.levels].sort((a, b) => a.rank - b.rank);
  const changes = byRank.slice(1).map((l) => count(l.from));
  const what = steps.terraces ? "terrace" : "level";
  return (
    <p className="note" data-testid="step-bands">
      Each {what} rises {readout(steps.step)} mm (
      {plural(steps.layers, "layer")}){" "}
      {steps.away ? "outward, away from" : "inward, toward"} the set. For a
      color a {what}, change filament before{" "}
      {changes.length === 1 ? "layer " : "layers "}
      {changes.join(", ")}
      {steps.floor
        ? `; before layer ${count(byRank[0].from)} as well to set the ${steps.terraces ? "terraces" : "lines"} apart from the floor`
        : ""}
      .
    </p>
  );
}
