// Make physical for spatial linework and a 4D dual pair's projected
// framework (docs/spatial-study.md and docs/tesseracts.md, Make physical)
// and for three-body histories
// (docs/usage.md and docs/spatial-study.md, Make physical): a workshop
// over the 3D or 4D notebook, or over a three-body study, that holds the
// study's curves frozen as it opened (or its history, whose bodies it
// samples over the chosen interval), edits the study's physical settings
// (a link saves them), prepares a solid in its own worker, one job at a
// time, draws the solid's own triangles under a turntable that never
// reaches the request, reports every check, and saves the 3MF package.
// Returning leaves the study as it was, keeping the settings.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { WorkspaceHeader, useWorkspaceViewport } from "../Workspace";
import { EngineClient, EngineError } from "../engine-client";
import { saveFile } from "../export-image";
import { CheckSetting, Field, FieldErrorContext, StudyError } from "../Field";
import {
  defaultProfile,
  defaultProfiles,
  profileEdited,
  withPrinter,
} from "../print-settings";
import { count, mebibytes, plural, readout } from "../number-format";
import { axisInks, plotPalette } from "../palette";
import { useQuietFocus } from "../quiet-focus";
import {
  ScalarInput,
  ScalarStatus,
  type ScalarDraft,
  type ScalarState,
} from "../ScalarInput";
import { ShareLink } from "../ShareLink";
import { useTheme } from "../useTheme";
import type { PathWorkshopEntry } from "./Context";
import { assemblyAbove, assemblyMotions, assemblySteps } from "./assembly";
import {
  chaseHelp,
  chaseLabel,
  chaseMoment,
  pursuerId,
  pursuerInk,
} from "./chase";
import { ChaseGaps, ChaseMomentField } from "./ChasePanel";
import {
  flightBase,
  flightHelp,
  flightLabel,
  seedId,
  seedLabel,
  withDiameter,
  withRemedy,
  withStretch,
  type FlightAnswers,
  type FlightPhysical,
  type FlightQuestion,
  type FlightRemedy,
} from "./flight";
import { FlightInterval, FlightPosts, FlightReport } from "./FlightPanel";
import {
  familyHelp,
  familyLabel,
  slotId,
  slotNumber,
  slotList,
  withFamilyRemedy,
  type FamilyGap,
  type FamilyPhysical,
} from "./family";
import { FamilyGaps, FamilyPanel, slotLabels } from "./FamilyPanel";
import { SeatSection } from "./SeatSection";
import {
  defaultBase,
  defaultSeparate,
  pathFinest,
  pathHelp,
  pathLabel,
  pathMinimums,
  pathProblem,
  pathSolidRequest,
  type CheckItem,
  type PathBase,
  type PathPhysical,
  type PathSolid,
  type Policy,
} from "./model";
import { createMeshViewer, turnBasis, turnToward, type Turn } from "./viewer";
import { DetailPanel, detailInks } from "../detail/DetailPanel";
import { regionBox } from "../detail/box";
import type { DetailRegion } from "../detail/model";
import { pathDetailSubject } from "./detail";
import {
  agreementOver,
  agreementTo,
  bodyId,
  bodyLabel,
  historyHelp,
  historyLabels,
  historyPlan,
  historyProblem,
  historySource,
  type HistoryPaths,
  type HistoryPhysical,
  type HistoryPrint,
} from "../threebody/print";
import { isLong } from "../threebody/long";
import type { ThreeBodyTerminal } from "../threebody/model";
import type {
  FrameworkMembers,
  FrameworkReport,
} from "../tesseract/four-print";
import "../garden/garden.css";
import { ribbonHelp } from "../surfaces/ribbon";
import "./paths.css";

const opening: Turn = { yaw: 0.5, pitch: 0.75, zoom: 1 };
// A family stands on its bed too, its nested knots seen from above their rims.
const openingFamily: Turn = { yaw: 0.5, pitch: 0.6, zoom: 1 };
// A flight opens from lower down and to the left, where both of the Lorenz
// piece's wings face the reader.
const openingRun: Turn = { yaw: -0.8, pitch: 0.45, zoom: 1 };
// A chase opens a little above its summit, every path apart from the next.
const openingPursuit: Turn = { yaw: 0.5, pitch: 0.6, zoom: 1 };
const statusText: Record<CheckItem["status"], string> = {
  pass: "Passes",
  fail: "Fails",
  warn: "Note",
  unresolved: "Unresolved",
};
const rgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16) / 255,
  parseInt(hex.slice(3, 5), 16) / 255,
  parseInt(hex.slice(5, 7), 16) / 255,
];
// A printer's name without its process.
const printerName = (name: string) => name.split(", ")[0];
// The checks of the solid itself, whatever the printer.
const solidChecks = new Set(["mesh", "identity", "pieces", "volume"]);
// A base field's value can arrive from Go after the base it was for is gone.
const withBase = (s: Settings, change: Partial<PathBase>): Settings =>
  s.base ? { ...s, base: { ...s.base, ...change } } : s;
// The piece that holds a member, -1 where it did not print.
const componentOf = (s: PathSolid | undefined, id: string) =>
  s?.members.find((m) => m.id === id)?.component ?? -1;
// A file name's words from the source's name.
const slug = (s: string) =>
  s
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "curve";

type Prepared = {
  key: string;
  solid: PathSolid;
  // A history's paths, as Go sampled them for this solid.
  paths?: HistoryPaths;
  // The settings it was prepared with.
  about: Settings;
  wall: number;
  worker?: number;
};
type Settings = PathPhysical & { history?: HistoryPrint };
// How a history ended, for the note under its interval.
const endedText = (t: ThreeBodyTerminal) =>
  t.reason === "end"
    ? "where its duration ends"
    : t.reason === "encounter"
      ? `where bodies ${t.pair[0]} and ${t.pair[1]} meet the encounter floor`
      : t.reason === "drift"
        ? "where its energy error leaves its budget"
        : t.reason === "exhausted"
          ? "where its step budget runs out"
          : t.reason === "memory"
            ? "where its steps fill the memory allowed"
            : "where a step could not be resolved";

export function PathWorkshop({
  entry,
  onReturn,
}: {
  entry: PathWorkshopEntry;
  onReturn: (settings: PathPhysical, via: "keyboard" | "pointer") => void;
}) {
  const theme = useTheme();
  const dialog = useRef<HTMLDialogElement>(null);
  const quiet = useQuietFocus(dialog);
  const back = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const viewer = useRef<ReturnType<typeof createMeshViewer> | null>(null);
  const history = entry.history;
  // A dual pair's shadow, printed as a framework of straight tubes.
  const framework = entry.framework;
  // A vector field's trajectories, replayed over an interval of their run.
  const run = entry.run;
  // A pursuit's paths are a run too, replayed whole, that may meet at its end.
  const chase = run?.chase;
  const pathId = chase ? pursuerId : seedId;
  const home = chase
    ? openingPursuit
    : run
      ? openingRun
      : entry.family
        ? openingFamily
        : opening;
  // A braid's height is time, and a flight stands on its disk: both are drawn
  // standing, as they print.
  const upright = history?.dimension === 2 || !!run || !!entry.family;
  // A field's label: the path settings', then the history's.
  const labelOf = (field: string) =>
    (chase && chaseLabel(field)) ||
    (run && flightLabel(field)) ||
    (entry.family && familyLabel(field, entry.family)) ||
    (history && field === "sources.0.omit"
      ? "Bodies to print"
      : (pathLabel(field) ?? (history ? historyLabels[field] : undefined)));
  const [settings, setSettings] = useState<Settings>(() => {
    const { open: _, ...s } = structuredClone(entry.settings);
    return s;
  });
  // An engraving's members, where they print rather than the study's own curve.
  const family =
    settings.family?.print === "members" ? entry.family : undefined;
  // The members drawn in ink while the rest turn pale, by ID: one followed, or
  // two neighbors looked between, whose gap is marked at seen. Never saved.
  const [focus, setFocus] = useState<string[]>([]);
  const [seen, setSeen] = useState<FamilyGap>();
  // How far along its interval a chase is followed: 1 is its end, where nobody
  // is marked. Never saved.
  const [moment, setMoment] = useState(1);
  const [prepared, setPrepared] = useState<Prepared>();
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<{
    message: string;
    field?: string;
    key: string;
  }>();
  // What the source offered, from the last solid or from a refusal that
  // read it (past the member ceiling, say), so that rings can be left out
  // before any solid is prepared.
  const [refusedSources, setRefusedSources] = useState<PathSolid["sources"]>();
  const [turn, setTurn] = useState<Turn>(home);
  // What Go last answered about the flight, by the settings asked with, and
  // the question a reader asked that is under way. Each runs in a worker of
  // its own, the fit, asked with every solid, beside a reader's.
  const [answers, setAnswers] = useState<{
    // With the settings asked about, which its words name.
    fit?: { key: string; value: FlightAnswers["fit"]; about: FlightPhysical };
    stretches?: { key: string; value: FlightAnswers["stretches"] };
  }>({});
  const [asking, setAsking] = useState<FlightQuestion>();
  const [postNote, setPostNote] = useState("");
  const askers = useRef<{ fit?: EngineClient; reader?: EngineClient }>({});
  // How far assembly has gone, in steps: all of them is the assembled
  // sculpture.
  const [assembled, setAssembled] = useState(Infinity);
  // Print a detail (#717): the mode, its region and the pieces it keeps,
  // transient: no link carries them.
  const [detailing, setDetailing] = useState(false);
  const [region, setRegion] = useState<DetailRegion>();
  const [detailKeep, setDetailKeep] = useState<number[]>();
  const detailOpen = useRef<HTMLButtonElement>(null);
  // Back from the detail, focus returns to its entry.
  const leaveDetail = () => {
    setDetailing(false);
    requestAnimationFrame(() => {
      quiet.quiet();
      detailOpen.current?.focus();
    });
  };
  const [viewError, setViewError] = useState<string>();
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
      jobId.current++;
      job.current?.dispose();
      askers.current.fit?.dispose();
      askers.current.reader?.dispose();
      askers.current = {};
      scalarClient.current?.dispose();
      generation.current++;
    };
  }, []);

  // A history's paths are sampled for the settings: their plan joins the
  // solid's settings in what a prepared solid answers to.
  const plan = useMemo(
    () => history && historyPlan(history, settings as HistoryPhysical),
    [history, settings],
  );
  const request = useMemo(
    () =>
      pathSolidRequest(
        family?.source ?? entry.source ?? { kind: "polyline", polylines: [] },
        settings,
      ),
    [entry.source, family, settings],
  );
  const key = JSON.stringify(plan ? { plan, request } : request);
  const current = prepared?.key === key;
  const problem =
    pathProblem(settings) ??
    (history
      ? historyProblem(settings as HistoryPhysical, history.dimension)
      : undefined);
  // The stretches that stay apart answer to the whole run: the interval, the posts
  // and the disk change nothing about them.
  const runKey = useMemo(() => {
    const { base: _, posts: __, ...rest } = request;
    return JSON.stringify({
      ...rest,
      sources: rest.sources.map((s) =>
        s.kind === "flight"
          ? { ...s, flight: { ...s.flight, start: 0, end: 0 } }
          : s,
      ),
    });
  }, [request]);
  const scalarError = Object.values(scalars).find((s) => s.error);
  const scalarPending = Object.values(scalars).some((s) => s.pending);
  const engineError = error?.key === key ? error : undefined;
  const blocked = !!problem || !!scalarError || scalarPending;

  // One error under its control: an entry Go cannot read, a required
  // value left empty, then Go's refusal of this request. A refusal of the
  // source itself names the source.
  const shown = scalarError
    ? { label: scalarError.name, message: scalarError.error ?? "" }
    : problem
      ? { label: labelOf(problem.field), message: problem.message }
      : engineError
        ? {
            label: labelOf(engineError.field ?? ""),
            message:
              engineError.field?.startsWith("sources.") &&
              !labelOf(engineError.field)
                ? `${entry.name}: ${engineError.message}`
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

  // Asks Go about the flight as the settings stand. A later question or edit
  // drops an answer still on its way.
  const latest = useRef({ key, runKey });
  latest.current = { key, runKey };
  async function ask(question: FlightQuestion) {
    const who = question === "fit" ? "fit" : "reader";
    askers.current[who]?.dispose();
    const client = new EngineClient();
    askers.current[who] = client;
    const at = question === "stretches" ? runKey : key,
      about = settings as FlightPhysical;
    if (who === "reader") setAsking(question);
    const now = () =>
      askers.current[who] === client &&
      at === latest.current[question === "stretches" ? "runKey" : "key"];
    try {
      const { result } = await client.pathSolid(request, question);
      if (!now()) return;
      if (question === "post") {
        const { post } = result as FlightAnswers["post"];
        if (post) {
          setSettings((s) => ({ ...s, posts: [...(s.posts ?? []), post] }));
          setPostNote("Added. Prepare the solid again to see it.");
        } else
          setPostNote(
            "No further post both clears the other strands and stiffens the flight.",
          );
      } else
        setAnswers((a) => ({
          ...a,
          [question]: { key: at, value: result, about },
        }));
    } catch (e) {
      if (!now()) return;
      const message = e instanceof Error ? e.message : String(e);
      // What stops a question is what stops the solid, which says it itself.
      if (question !== "fit")
        setError({
          message,
          field: e instanceof EngineError ? e.field : undefined,
          key,
        });
    } finally {
      client.dispose();
      if (askers.current[who] === client) {
        delete askers.current[who];
        if (who === "reader") setAsking(undefined);
      }
    }
  }
  function stopAsking() {
    askers.current.reader?.dispose();
    delete askers.current.reader;
    setAsking(undefined);
  }

  async function prepare() {
    if (blocked) return;
    job.current?.dispose();
    const client = new EngineClient();
    job.current = client;
    const id = ++jobId.current;
    const k = key,
      at = settings,
      pl = plan;
    let q = request;
    setRunning(true);
    setError(undefined);
    // How far a flight can run is known long before a tangle of it is built.
    if (run) void ask("fit");
    const start = performance.now();
    try {
      // A history's bodies are sampled first, to the tolerance the
      // settings give, then built as a polyline source.
      let paths: HistoryPaths | undefined;
      if (history && pl) {
        setStatus("Sampling the history…");
        paths = (await client.threeBodyPaths(pl)).result;
        if (id !== jobId.current) return;
        q = pathSolidRequest(historySource(history, paths), at);
      }
      setStatus("Preparing the solid…");
      const { result, timings } = await client.pathSolid(q);
      if (id !== jobId.current) return;
      setAssembled(Infinity);
      setSeen(undefined);
      setFocus((f) =>
        f.length === 1 && result.members.some((m) => m.id === f[0]) ? f : [],
      );
      setPrepared({
        key: k,
        solid: result,
        paths,
        about: at,
        wall: performance.now() - start,
        worker: timings?.prepare,
      });
      // On a phone the drawing sits above the controls: bring the new
      // solid into view.
      requestAnimationFrame(() =>
        viewRef.current?.scrollIntoView({ block: "nearest" }),
      );
      setStatus(
        result.validated
          ? "Prepared and validated: every required check passes."
          : "Prepared, not validated: a required check fails or is unresolved.",
      );
    } catch (e) {
      if (id !== jobId.current) return;
      setStatus("");
      const message = e instanceof Error ? e.message : String(e);
      const ceiling = / would pass its ceiling$/.test(message);
      setError({
        // A ceiling stops the build before its work: say what to change.
        message: ceiling
          ? `Too large to prepare: ${message}. Choose ${run ? "an earlier end, " : ""}Automatic, a coarser grid step, a smaller size or fewer pieces.`
          : message,
        field: e instanceof EngineError ? e.field : undefined,
        key: k,
      });
      if (e instanceof EngineError && e.sources) setRefusedSources(e.sources);
    } finally {
      if (id === jobId.current) {
        setRunning(false);
        client.dispose();
        if (job.current === client) job.current = null;
      }
    }
  }
  function cancel() {
    jobId.current++;
    job.current?.dispose();
    job.current = null;
    setRunning(false);
    setStatus("Canceled; nothing was prepared.");
  }
  // The solid is prepared once on opening, so the sculpture is there to
  // see, and again when one of a flight's offered changes is chosen; other
  // edits wait for Prepare.
  const [chosen, setChosen] = useState(0);
  useEffect(() => {
    if (!blocked) void prepare();
  }, [chosen]);
  // A change that drops posts waits for the entries Go is still reading, which
  // know theirs by its number.
  const reshape = async <P extends Settings>(change: (s: P) => P) => {
    await Promise.allSettled([...jobs.current]);
    setSettings((s) => change(s as P));
    setPostNote("");
  };
  const choose = async <P extends Settings>(change: (s: P) => P) => {
    await reshape(change);
    setChosen((n) => n + 1);
  };
  // The ribbon opens in the tube's place once those entries have settled too.
  const [swapping, setSwapping] = useState(false);
  useEffect(() => {
    if (swapping) entry.ribbon!(settings, entry.via);
  }, [swapping]);
  const swap = async () => {
    await Promise.allSettled([...jobs.current]);
    setSwapping(true);
  };
  const solid = prepared?.solid;
  // One member of a family in a file of its own, at the size it has among the
  // others: the print that leaves the rest out, prepared as it is saved.
  async function saveMember(i: number) {
    if (!family || blocked) return;
    job.current?.dispose();
    const client = new EngineClient();
    job.current = client;
    const id = ++jobId.current;
    const alone = pathSolidRequest(family.source, {
      ...settings,
      omit: family.values.flatMap((_, k) => (k === i ? [] : [slotId(k)])),
    });
    const name = `${family.noun} ${i + 1}`;
    setRunning(true);
    setError(undefined);
    setStatus(`Preparing ${name}…`);
    try {
      const { result } = await client.pathSolid(alone);
      if (id !== jobId.current) return;
      saveFile(
        new Blob([result.package as BlobPart], { type: "model/3mf" }),
        `${slug(entry.name)}-${readout(settings.size)}mm-${slug(name)}${result.validated ? "" : "-not-validated"}.3mf`,
      );
      setStatus(
        result.validated
          ? `Saved ${name} alone: every required check passes.`
          : `Saved ${name} alone, not validated: ${result.checks
              .filter((c) => c.required && c.status !== "pass")
              .map((c) => c.label.toLowerCase())
              .join(", ")}.`,
      );
    } catch (e) {
      if (id !== jobId.current) return;
      setStatus("");
      setError({
        message: e instanceof Error ? e.message : String(e),
        field: e instanceof EngineError ? e.field : undefined,
        key,
      });
    } finally {
      if (id === jobId.current) {
        setRunning(false);
        client.dispose();
        if (job.current === client) job.current = null;
      }
    }
  }
  // Turns the drawing to look through the gap between two neighbors.
  const look = (g: FamilyGap) => {
    setSeen(g);
    setFocus([...g.ids]);
    setTurn((t) => turnToward(g.view, t.zoom));
    requestAnimationFrame(() =>
      viewRef.current?.scrollIntoView({ block: "nearest" }),
    );
  };
  function save(piece?: number) {
    if (!solid || !current) return;
    const part =
      piece === undefined ? "" : `-${slug(solid.separate!.pieces[piece].name)}`;
    const pieces = solid.separate && piece === undefined ? "-pieces" : "";
    const name = `${slug(entry.name)}-${readout(settings.size)}mm${pieces}${part}${solid.validated ? "" : "-not-validated"}.3mf`;
    const bytes =
      piece === undefined ? solid.package : solid.piecePackages[piece];
    saveFile(new Blob([bytes as BlobPart], { type: "model/3mf" }), name);
  }
  const separate = solid?.separate;
  const steps = separate?.assembly.found ? separate.assembly.steps.length : 0;
  const progress = Math.min(assembled, steps);
  const leave = (via: "keyboard" | "pointer") => onReturn(settings, via);

  // Pieces in six inks taken in turn, so neighbors in the list differ;
  // the base in the pale line ink.
  const palette = plotPalette(theme.dark, theme.scheme);
  const axes = axisInks(theme.dark, theme.scheme);
  const inks = [
    palette.base,
    palette.derived,
    palette.third,
    axes[3],
    axes[1],
    palette.probe,
  ];
  // A chase's paths keep the inks the notebook draws them in, whoever is left
  // out: drawing alone, which no file carries.
  const pathInk = (id: string) =>
    pursuerInk(
      Number(id.split("/")[1]) - 1,
      run!.ends.length,
      theme.dark,
      theme.scheme,
    );
  const inkOf = (component: number) => {
    const part = solid?.components[component];
    if (part?.base || part?.joint) return palette.line;
    const path = chase && solid?.members.find((m) => m.component === component);
    return path ? pathInk(path.id) : inks[component % inks.length];
  };
  // With members followed, their pieces in the first inks and the rest pale.
  const followed = focus.map((id) => componentOf(solid, id));
  const followInks = [palette.derived, palette.base];
  const pale = rgb(palette.line).map(
    (v, k) => 0.35 * v + 0.65 * rgb(palette.bg)[k],
  ) as [number, number, number];
  const drawnInk = (component: number) => {
    if (!followed.length) return rgb(inkOf(component));
    const at = followed.indexOf(component);
    return at < 0 ? pale : rgb(chase ? inkOf(component) : followInks[at]);
  };
  const subject = useMemo(
    () =>
      prepared
        ? pathDetailSubject(
            prepared.key,
            prepared.solid,
            `${entry.name}, ${readout(prepared.solid.settings.size)} mm`,
            `${slug(entry.name)}-${readout(prepared.solid.settings.size)}mm`,
            inkOf,
          )
        : undefined,
    [prepared, theme.dark, theme.scheme],
  );
  const detail = detailing && subject && region ? subject : undefined;
  useEffect(() => {
    if (!canvas.current) return;
    try {
      viewer.current = createMeshViewer(canvas.current);
    } catch (e) {
      setViewError((e as Error).message);
    }
    return () => viewer.current?.dispose();
  }, []);
  useEffect(() => {
    if (solid && viewer.current)
      viewer.current.upload(
        solid.vertices,
        solid.triangles,
        solid.parts,
        solid.components.map((_, i) => drawnInk(i)),
        solid.separate?.assembly.found
          ? assemblyAbove(solid.separate, solid.mesh.max[2] - solid.mesh.min[2])
          : 0,
      );
  }, [solid, theme.dark, theme.scheme, focus]);
  const motions = useMemo(
    () => (solid ? assemblyMotions(solid, progress) : undefined),
    [solid, progress],
  );
  const draw = useRef(() => {});
  draw.current = () =>
    viewer.current?.draw(turn, rgb(palette.bg), upright, motions);
  useEffect(() => draw.current());
  useEffect(() => {
    // Turning a phone changes the drawing's box after the window's, so the
    // canvas is followed itself.
    const box = new ResizeObserver(() => draw.current());
    box.observe(canvas.current!);
    return () => box.disconnect();
  }, []);

  // Markers sit over the drawing, projected as the viewer projects.
  const marks = useMemo(() => {
    if (!solid || !canvas.current) return [];
    const v = solid.vertices;
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < v.length; i += 3)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], v[i + k]);
        hi[k] = Math.max(hi[k], v[i + k]);
      }
    const c = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2);
    const radius = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2;
    const b = turnBasis(turn, upright);
    const w = canvas.current.clientWidth,
      h = canvas.current.clientHeight,
      aspect = w / Math.max(1, h);
    const s = (0.92 * turn.zoom) / radius;
    // A framework's joints made for printing are marked too.
    const made = (solid.framework?.manufactured ?? []).map((m) => ({
      kind: "made",
      at: m.at,
      members: m.members,
      detail: "joined for printing",
    }));
    const gap = seen
      ? [
          {
            kind: "seen",
            at: [0, 1, 2].map((k) => (seen.ends[0][k] + seen.ends[1][k]) / 2),
            members: [...seen.members],
            detail: "the gap looked through",
          },
        ]
      : [];
    // Everyone at the moment followed, in their own inks.
    const now =
      solid.chase && moment < 1
        ? chaseMoment(solid.chase, moment, solid.settings.diameter)
            .places.map((at, i) => ({
              kind: "now",
              at,
              members: [i, i],
              detail: solid.members[i].label,
              ink: pathInk(solid.members[i].id),
            }))
            .filter(
              (_, i) => !focus.length || focus.includes(solid.members[i].id),
            )
        : [];
    return [
      ...solid.markers.map((m) => ({ ...m, ink: undefined })),
      ...made.map((m) => ({ ...m, ink: undefined })),
      ...gap.map((m) => ({ ...m, ink: undefined })),
      ...now,
    ].map((m) => {
      const p = [0, 1, 2].map((k) => m.at[k] - c[k]);
      const dot = (a: number[]) => a[0] * p[0] + a[1] * p[1] + a[2] * p[2];
      const x = (dot(b.right) * s) / Math.max(aspect, 1),
        y = dot(b.up) * s * Math.min(aspect, 1);
      return { ...m, x: ((x + 1) / 2) * 100, y: ((1 - y) / 2) * 100 };
    });
  }, [solid, turn, upright, seen, moment, focus, theme.dark, theme.scheme]);

  // The detail's region over the drawing, its frame raised for an assembly
  // drawn above it.
  const box = useMemo(() => {
    if (!solid || !canvas.current || !detail || !region) return "";
    return regionBox(
      solid.vertices,
      region,
      turn,
      upright,
      canvas.current,
      solid.separate?.assembly.found
        ? assemblyAbove(solid.separate, solid.mesh.max[2] - solid.mesh.min[2])
        : 0,
    );
  }, [solid, turn, upright, detail, region]);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef(0);
  const spread = () => {
    const [a, b] = [...pointers.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const zoomBy = (f: number) =>
    setTurn((t) => ({ ...t, zoom: Math.max(0.3, Math.min(12, t.zoom * f)) }));

  const update = (change: (p: Settings) => Settings) => setSettings(change);
  // A length in millimeters as a constant expression. Empty is NaN, which
  // an optional field takes as automatic.
  const length = (
    field: string,
    value: number | undefined,
    apply: (s: Settings, v: number) => Settings,
    help?: Parameters<typeof Field>[0]["help"],
  ) => {
    const name = labelOf(field)!;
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
  const profileField = (k: (typeof pathMinimums | typeof pathFinest)[number]) =>
    length(`profile.${k}`, settings.profile[k], (s, v) => ({
      ...s,
      profile: { ...s.profile, [k]: v },
    }));
  const bedField = (i: 0 | 1 | 2) =>
    length(`profile.envelope.${i}`, settings.profile.envelope[i], (s, v) => {
      const envelope = [...s.profile.envelope] as [number, number, number];
      envelope[i] = v;
      return { ...s, profile: { ...s.profile, envelope } };
    });
  const printer = defaultProfiles.findIndex(
    (d) => d.id === settings.profile.id,
  );

  // The source's members, from the last solid prepared or a refusal that
  // read the source: it is frozen, so the list never changes while the
  // workshop is open.
  // A history always offers its three bodies.
  // A family's slots answer to its frozen values, so an older report's serve.
  const slots = (solid?.sources ?? refusedSources)?.[0]?.family;
  const offered = history
    ? {
        members: [0, 1, 2].map(bodyId),
        labels: [0, 1, 2].map(bodyLabel),
        clipped: [] as string[],
      }
    : run
      ? {
          members: run.ends.map((_, i) => pathId(i)),
          labels: run.ends.map((_, i) => seedLabel(pathId(i))),
          clipped: [] as string[],
        }
      : family
        ? {
            members: family.values.map((_, i) => slotId(i)),
            labels: slotLabels(family, slots).map((s) => s.name),
            clipped: [] as string[],
          }
        : entry.family
          ? undefined
          : (solid?.sources ?? refusedSources)?.[0];
  const cannot = family ? slotLabels(family, slots) : [];
  const printed = family
    ? familyLabel("sources.0.omit", family)!
    : run
      ? chase
        ? "Pursuers to print"
        : "Seeds to print"
      : history
        ? "Bodies to print"
        : "Pieces to print";
  const omitted = new Set(settings.omit ?? []);
  const components = new Map(
    solid?.members.map((m) => [m.id, m.component]) ?? [],
  );
  const setOmitted = (ids: Set<string>) =>
    update(({ omit: _, ...s }) =>
      ids.size ? { ...s, omit: [...ids].sort() } : s,
    );

  const failing =
    solid?.checks.filter((c) => c.required && c.status !== "pass") ?? [];
  const verdict = solid
    ? solid.validated
      ? "Validated: every required check passes."
      : `Not validated: ${failing.map((c) => c.label.toLowerCase()).join(", ")}.`
    : "";
  const pieces = solid?.components.filter((c) => !c.base).length ?? 0;
  const w = solid ? solid.mesh.max[0] - solid.mesh.min[0] : 0,
    d = solid ? solid.mesh.max[1] - solid.mesh.min[1] : 0,
    h = solid ? solid.mesh.max[2] - solid.mesh.min[2] : 0;

  return (
    <dialog
      ref={dialog}
      className="workspace garden paths"
      aria-labelledby="paths-title"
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
        eyebrow={<>Make physical · {entry.name}</>}
        title={
          <>
            {run
              ? chase
                ? "A printable chase"
                : "A printable flight"
              : entry.family
                ? "A printable family"
                : framework
                  ? "A projected framework"
                  : !history
                    ? "A printable sculpture"
                    : history.dimension === 2
                      ? "A space-time braid"
                      : "An orbital sculpture"}
          </>
        }
        titleId="paths-title"
      >
        <ShareLink
          notebook={entry.notebook}
          study={() =>
            entry.link
              ? entry.link({ ...settings, open: true })
              : { ...entry.study, physical: { ...settings, open: true } }
          }
          disabled={blocked}
          label={labelOf}
        />
      </WorkspaceHeader>
      <ScalarStatus.Provider value={scalarStatus}>
        <FieldErrorContext.Provider value={target ?? null}>
          <div className="workspace-body">
            <aside className="workspace-panel">
              {detail && region ? (
                <DetailPanel
                  subject={detail}
                  stale={!current}
                  region={region}
                  setRegion={(change) => setRegion((r) => (r ? change(r) : r))}
                  keep={detailKeep}
                  setKeep={setDetailKeep}
                  retained={retained.current}
                  dark={theme.dark}
                  scheme={theme.scheme}
                  onBack={leaveDetail}
                  quiet={quiet.quiet}
                />
              ) : (
                <>
                  <p className="garden-intro">
                    {entry.family
                      ? `Each ${entry.family.noun} of the engraving becomes a tube, all at one scale. The drawing is the solid the 3MF file holds, standing as it prints.`
                      : run
                        ? chase
                          ? "Each pursuer's path becomes a tube of its own, in its color from the study, replayed from the whole chase. The drawing is the solid the 3MF file holds; its colors are not in the file."
                          : "Each trajectory over the chosen interval becomes a tube, replayed from the field and its seed. The drawing is the solid the 3MF file holds."
                        : framework
                          ? "The study's shadow becomes a framework: each edge a straight tube, joined only where edges meet in four dimensions. The drawing is the solid the 3MF file holds, standing as it prints."
                          : !history
                            ? "Each curve becomes a tube: every point within half the diameter of it. The drawing is the solid the 3MF file holds, its separate pieces in alternating inks."
                            : history.dimension === 2
                              ? "Each body's path over the interval rises along a time axis and becomes a tube. Height is time: a construction, not the bodies' motion in space. The drawing is the solid the 3MF file holds, each body its own piece."
                              : "Each body's path through space over the interval becomes a tube. The drawing is the solid the 3MF file holds, each body its own piece."}
                  </p>
                  <p className="note garden-gestures">
                    Drag to turn; scroll or pinch to zoom. Keys on the drawing:
                    arrows, + / −, Home.
                  </p>
                  {run && settings.flight && (
                    <FlightInterval
                      run={run}
                      ended={solid?.chase}
                      settings={settings as FlightPhysical}
                      entry={
                        length as Parameters<typeof FlightInterval>[0]["entry"]
                      }
                      onChange={(change) =>
                        update((s) => change(s as FlightPhysical))
                      }
                      fit={answers.fit}
                      stale={answers.fit?.key !== key}
                      onRemedy={(m: FlightRemedy) =>
                        void choose((s: FlightPhysical) => withRemedy(s, m))
                      }
                      found={
                        answers.stretches?.key === runKey
                          ? answers.stretches.value
                          : undefined
                      }
                      searching={asking === "stretches"}
                      disabled={blocked}
                      onSearch={() =>
                        asking === "stretches"
                          ? stopAsking()
                          : void ask("stretches")
                      }
                      onStretch={(stretch) =>
                        void choose((s: FlightPhysical) =>
                          withStretch(s, stretch),
                        )
                      }
                    />
                  )}
                  {entry.family && settings.family && (
                    <FamilyPanel
                      family={entry.family}
                      settings={settings as FamilyPhysical}
                      entry={
                        length as Parameters<typeof FamilyPanel>[0]["entry"]
                      }
                      onChange={(change) =>
                        update((s) => change(s as FamilyPhysical))
                      }
                      offered={
                        solid?.family && {
                          remedies: solid.family.remedies,
                          slots: solid.family.slots,
                          about: prepared!.about as FamilyPhysical,
                          stale: !current,
                        }
                      }
                      onRemedy={(m) =>
                        void choose((s: FamilyPhysical) =>
                          withFamilyRemedy(s, m),
                        )
                      }
                    />
                  )}
                  {history && settings.history && (
                    <section
                      className="paths-controls paths-history"
                      aria-labelledby="paths-history-title"
                    >
                      <h3 id="paths-history-title" className="garden-section">
                        The history
                      </h3>
                      <div className="pair">
                        {length(
                          "history.start",
                          settings.history.start,
                          (s, v) => ({
                            ...s,
                            history: { ...s.history!, start: v },
                          }),
                          historyHelp.start,
                        )}
                        {length(
                          "history.end",
                          settings.history.end,
                          (s, v) => ({
                            ...s,
                            history: { ...s.history!, end: v },
                          }),
                          historyHelp.end,
                        )}
                      </div>
                      {history.dimension === 2 &&
                        length(
                          "history.lift",
                          settings.history.lift,
                          (s, v) => ({
                            ...s,
                            history: { ...s.history!, lift: v },
                          }),
                          historyHelp.lift,
                        )}
                      <p className="note">
                        The history runs from t = 0 to t ={" "}
                        {readout(history.terminal.time, 6)},{" "}
                        {endedText(history.terminal)}.{" "}
                        {history.edited
                          ? "Its state is edited, so it was not compared with the reference."
                          : history.agreement?.length
                            ? `It stays within ${agreementTo(
                                history.agreement,
                                history.terminal.time,
                              )
                                .map(
                                  (a) =>
                                    `${readout(a.within, 2)} of an independent reference until t = ${readout(a.until, 6)}`,
                                )
                                .join(", and within ")}.`
                            : "It was not compared with the reference."}
                        {history.dimension === 2
                          ? " Height is time, z = λt."
                          : ""}
                      </p>
                      {history.coincident && (
                        <p className="note">{history.coincident}</p>
                      )}
                      {history.twin && (
                        <p className="note">
                          The study compares this history with a twin; the print
                          holds this history alone.
                        </p>
                      )}
                    </section>
                  )}
                  <section
                    className="paths-controls"
                    aria-labelledby="paths-settings-title"
                  >
                    <h3 id="paths-settings-title" className="garden-section">
                      The sculpture
                    </h3>
                    {entry.ribbon && (
                      <Field label="What prints" help={ribbonHelp.prints}>
                        <select value="tube" onChange={() => void swap()}>
                          <option value="ribbon">The ribbon</option>
                          <option value="tube">The curve, as a tube</option>
                        </select>
                      </Field>
                    )}
                    <div className="pair">
                      {length(
                        "size",
                        settings.size,
                        (s, v) => ({ ...s, size: v }),
                        family ? familyHelp.size : pathHelp.size,
                      )}
                      {length(
                        "diameter",
                        settings.diameter,
                        withDiameter,
                        pathHelp.diameter,
                      )}
                    </div>
                    {framework ? (
                      length(
                        "clearance",
                        settings.clearance,
                        (s, v) => ({ ...s, clearance: v }),
                        pathHelp.clearance,
                      )
                    ) : (
                      <div className="pair">
                        {length(
                          "clearance",
                          settings.clearance,
                          (s, v) => ({ ...s, clearance: v }),
                          pathHelp.clearance,
                        )}
                        {length(
                          "tolerance",
                          settings.tolerance,
                          (s, v) => ({ ...s, tolerance: v }),
                          pathHelp.tolerance,
                        )}
                      </div>
                    )}
                    {framework && settings.framework && (
                      <>
                        {framework.offered.length > 1 ? (
                          <Field label="Print" help={pathHelp.members}>
                            <select
                              value={settings.framework.members}
                              onChange={(e) => {
                                const members = e.currentTarget
                                  .value as FrameworkMembers;
                                update((s) => ({
                                  ...s,
                                  framework: { ...s.framework!, members },
                                }));
                              }}
                            >
                              {framework.offered.map((m) => (
                                <option key={m} value={m}>
                                  {m === "cell"
                                    ? "The selected cell, its diagonals and the dual's edges from its center"
                                    : m === "both"
                                      ? "Both whole configurations"
                                      : `The whole ${framework.configurations[m]}`}
                                </option>
                              ))}
                            </select>
                          </Field>
                        ) : (
                          <p className="note">
                            The selected cell prints: its edges, its diagonals
                            and the dual's edges from its center.{" "}
                            {framework.whole ?? ""}
                          </p>
                        )}
                        <Field
                          label="Where the shadow crosses"
                          help={pathHelp.crossings}
                        >
                          <select
                            value={settings.framework.crossings}
                            onChange={(e) => {
                              const crossings = e.currentTarget.value as
                                "refuse" | "join";
                              update((s) => ({
                                ...s,
                                framework: { ...s.framework!, crossings },
                              }));
                            }}
                          >
                            <option value="refuse">
                              Refuse: crossing tubes fail the clearance
                            </option>
                            <option value="join">
                              Join, labeled as made for printing
                            </option>
                          </select>
                        </Field>
                        <Field label="On the bed" help={pathHelp.rest}>
                          <select
                            value={settings.framework.rest}
                            onChange={(e) => {
                              const rest = e.currentTarget.value as
                                "study" | "hull";
                              update((s) => ({
                                ...s,
                                framework: { ...s.framework!, rest },
                              }));
                            }}
                          >
                            <option value="study">As the study: z up</option>
                            <option value="hull">
                              On its widest flat side
                            </option>
                          </select>
                        </Field>
                      </>
                    )}
                    {!framework && offered && offered.members.length > 1 && (
                      <Field
                        label={printed}
                        help={
                          family
                            ? familyHelp.members
                            : run
                              ? chase
                                ? chaseHelp.pursuers
                                : flightHelp.seeds
                              : history
                                ? historyHelp.bodies
                                : pathHelp.pieces
                        }
                      >
                        <div
                          className="paths-pieces"
                          role="group"
                          aria-label={printed}
                        >
                          <ul
                            aria-label={
                              family
                                ? `${family.noun === "knot" ? "Knots" : "Curves"}`
                                : run
                                  ? chase
                                    ? "Pursuers"
                                    : "Seeds"
                                  : history
                                    ? "Bodies"
                                    : "Rings"
                            }
                          >
                            {offered.members.map((id, i) => {
                              const kept = !omitted.has(id);
                              const component = components.get(id);
                              const still = chase && run.resting[i];
                              return (
                                <li key={id}>
                                  <label className="check">
                                    <input
                                      type="checkbox"
                                      checked={kept && !cannot[i]?.missing}
                                      disabled={
                                        !!cannot[i]?.missing ||
                                        (!!still && !kept)
                                      }
                                      onChange={(e) => {
                                        const next = new Set(omitted);
                                        if (e.currentTarget.checked)
                                          next.delete(id);
                                        else next.add(id);
                                        setOmitted(next);
                                      }}
                                    />
                                    <span
                                      className="paths-swatch"
                                      style={{
                                        background: chase
                                          ? pathInk(id)
                                          : component !== undefined
                                            ? inkOf(component)
                                            : "transparent",
                                      }}
                                    />
                                    {offered.labels[i]}
                                    {still && ": never moves"}
                                    {cannot[i]?.missing &&
                                      `: ${cannot[i].missing}`}
                                    {cannot[i]?.repeat &&
                                      `, the same as ${slotList([cannot[i].repeat!], family!.noun)}`}
                                  </label>
                                </li>
                              );
                            })}
                          </ul>
                          <p className="note">
                            {count(offered.members.length - omitted.size)} of{" "}
                            {count(offered.members.length)} kept
                            {offered.clipped.length
                              ? `; ${plural(offered.clipped.length, "ring")} the window clips ${offered.clipped.length === 1 ? "is" : "are"} left out`
                              : ""}
                            .{" "}
                            <button
                              type="button"
                              className="text-button"
                              disabled={!omitted.size}
                              onClick={() => setOmitted(new Set())}
                            >
                              Keep all
                            </button>
                            {family && family.values.length > 1 && (
                              <>
                                {" "}
                                <button
                                  type="button"
                                  className="text-button"
                                  disabled={!!cannot[family.selected]?.missing}
                                  onClick={() =>
                                    setOmitted(
                                      new Set(
                                        family.values.flatMap((_, i) =>
                                          i === family.selected
                                            ? []
                                            : [slotId(i)],
                                        ),
                                      ),
                                    )
                                  }
                                >
                                  Keep only {family.noun} {family.selected + 1},
                                  the one selected
                                </button>
                              </>
                            )}
                          </p>
                        </div>
                      </Field>
                    )}
                    {!framework && (
                      <Field label="Construction" help={pathHelp.policy}>
                        <select
                          value={settings.policy}
                          onChange={(e) => {
                            const policy = e.currentTarget.value as Policy;
                            update((s) => ({ ...s, policy }));
                          }}
                        >
                          <option value="auto">Automatic</option>
                          <option value="union">Union field</option>
                          <option value="sweep">Swept tube</option>
                        </select>
                      </Field>
                    )}
                    {settings.policy !== "sweep" &&
                      length(
                        "grid",
                        settings.grid,
                        (s, v) => {
                          if (Number.isNaN(v)) {
                            const { grid: _, ...rest } = s;
                            return rest;
                          }
                          return { ...s, grid: v };
                        },
                        pathHelp.grid,
                      )}
                    <CheckSetting
                      label="Stand on a disk base"
                      topic="the disk base"
                      checked={!!settings.base}
                      onChange={(on) =>
                        update(({ base: _, separate: __, ...s }) =>
                          on
                            ? {
                                ...s,
                                base: run
                                  ? flightBase(s.diameter)
                                  : defaultBase(s.diameter),
                              }
                            : s,
                        )
                      }
                      help={pathHelp.base}
                    />
                    {settings.base && (
                      <>
                        <div className="pair">
                          {length(
                            "base.thickness",
                            settings.base.thickness,
                            (s, thickness) => withBase(s, { thickness }),
                            pathHelp.thickness,
                          )}
                          {length(
                            "base.sink",
                            settings.base.sink,
                            (s, sink) => withBase(s, { sink }),
                            pathHelp.sink,
                          )}
                        </div>
                        {length(
                          "base.margin",
                          settings.base.margin,
                          (s, margin) => withBase(s, { margin }),
                          pathHelp.margin,
                        )}
                        {!settings.separate && (
                          <CheckSetting
                            label="Only under what it holds"
                            topic="the smaller disk"
                            checked={!!settings.base.feet}
                            onChange={(on) =>
                              update((s) => {
                                const { feet: _, ...base } = s.base!;
                                return {
                                  ...s,
                                  base: on ? { ...base, feet: true } : base,
                                };
                              })
                            }
                            help={flightHelp.feet}
                          />
                        )}
                        {run && !(chase && settings.separate) && (
                          <FlightPosts
                            chase={!!chase}
                            settings={settings as FlightPhysical}
                            entry={
                              length as Parameters<
                                typeof FlightPosts
                              >[0]["entry"]
                            }
                            onChange={(change) => void reshape(change)}
                            asking={asking === "post"}
                            disabled={blocked || running}
                            note={postNote}
                            onAdd={() => void ask("post")}
                          />
                        )}
                        {(history?.dimension === 2 ||
                          (chase && settings.flight?.meet === "apart")) && (
                          <CheckSetting
                            label={
                              chase
                                ? "Print paths separately"
                                : "Print trajectories separately"
                            }
                            topic={`printing ${chase ? "paths" : "trajectories"} separately`}
                            checked={!!settings.separate}
                            onChange={(on) =>
                              update(({ separate: _, ...s }) =>
                                on ? { ...s, separate: defaultSeparate() } : s,
                              )
                            }
                            help={
                              chase ? chaseHelp.separate : pathHelp.separate
                            }
                          />
                        )}
                        {settings.separate && (
                          <>
                            <div className="pair">
                              {length(
                                "separate.fit",
                                settings.separate.fit,
                                (s, v) => ({
                                  ...s,
                                  separate: { ...s.separate!, fit: v },
                                }),
                                pathHelp.fit,
                              )}
                              {length(
                                "separate.end",
                                settings.separate.end,
                                (s, v) => ({
                                  ...s,
                                  separate: { ...s.separate!, end: v },
                                }),
                                pathHelp.end,
                              )}
                            </div>
                            {settings.separate.together && (
                              <p className="note">
                                {settings.separate.together
                                  .map((id) =>
                                    chase
                                      ? seedLabel(id)
                                      : bodyLabel(Number(id.split("/")[1]) - 1),
                                  )
                                  .join(" and ")}{" "}
                                print together on one foot.{" "}
                                <button
                                  type="button"
                                  className="text-button"
                                  onClick={() =>
                                    update((s) => {
                                      const { together: _, ...rest } =
                                        s.separate!;
                                      return { ...s, separate: rest };
                                    })
                                  }
                                >
                                  Print apart
                                </button>
                              </p>
                            )}
                          </>
                        )}
                      </>
                    )}
                    <Field label="Printer" help={pathHelp.printer}>
                      <select
                        value={printer < 0 ? "link" : String(printer)}
                        onChange={(e) => {
                          const p =
                            defaultProfiles[Number(e.currentTarget.value)];
                          if (p)
                            update((s) => ({
                              ...s,
                              profile: withPrinter(s.profile, p),
                            }));
                        }}
                      >
                        {defaultProfiles.map((p, i) => (
                          <option key={p.id} value={i}>
                            {printerName(p.name)}
                          </option>
                        ))}
                        {printer < 0 && (
                          <option value="link">
                            {printerName(settings.profile.name) ||
                              "From the link"}
                          </option>
                        )}
                      </select>
                    </Field>
                    <p className="note">
                      Bed {readout(settings.profile.envelope[0])} ×{" "}
                      {readout(settings.profile.envelope[1])} ×{" "}
                      {readout(settings.profile.envelope[2])} mm
                      {profileEdited(settings.profile)
                        ? defaultProfile(settings.profile.id)
                          ? "; values edited."
                          : "; values from the link."
                        : "."}
                    </p>
                    <details className="paths-profile">
                      <summary>Minimums the checks use</summary>
                      <div className="pair">
                        {pathMinimums.map(profileField)}
                      </div>
                      <div className="pair">{pathFinest.map(profileField)}</div>
                      <p className="note">
                        The tube needs the larger of the minimum tube and the
                        finest wall; the clearance, the larger of the minimum
                        gap and the finest gap.
                      </p>
                    </details>
                    <details className="paths-profile">
                      <summary>Printer bed</summary>
                      <div className="pair">
                        {bedField(0)}
                        {bedField(1)}
                      </div>
                      {bedField(2)}
                    </details>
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
                    {separate && current ? (
                      <div className="paths-saves">
                        <button
                          type="button"
                          className="paths-save"
                          disabled={running || !separate.together}
                          onClick={() => save()}
                        >
                          {solid.validated
                            ? "Save all pieces ↓"
                            : "Save all pieces (not validated) ↓"}
                        </button>
                        <div
                          className="paths-piece-saves"
                          role="group"
                          aria-label="Save one piece"
                        >
                          {separate.pieces.map((p, k) => (
                            <button
                              key={p.name}
                              type="button"
                              disabled={running}
                              onClick={() => save(k)}
                            >
                              {p.name} ↓
                            </button>
                          ))}
                        </div>
                        {!separate.together && (
                          <p className="note">
                            The pieces do not fit the bed together: save each
                            one.
                          </p>
                        )}
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="paths-save"
                        disabled={!current || running}
                        onClick={() => save()}
                      >
                        {solid && current && !solid.validated
                          ? "Save 3MF (not validated) ↓"
                          : "Save 3MF ↓"}
                      </button>
                    )}
                    {family &&
                      solid?.family &&
                      current &&
                      solid.members.length > 1 &&
                      !solid.family.joined.length &&
                      !solid.family.ties.length && (
                        <div
                          className="paths-piece-saves"
                          role="group"
                          aria-label={`Save one ${family.noun}`}
                        >
                          {solid.members.map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              disabled={running || blocked}
                              onClick={() =>
                                void saveMember(slotNumber(m.id) - 1)
                              }
                            >
                              {m.label} ↓
                            </button>
                          ))}
                        </div>
                      )}
                    {subject && (
                      <button
                        ref={detailOpen}
                        type="button"
                        className="detail-open"
                        disabled={!current || running}
                        onClick={() => {
                          if (!region) {
                            setRegion(subject.proposals[0].region);
                            setDetailKeep(subject.proposals[0].keep);
                          }
                          setAssembled(Infinity);
                          setDetailing(true);
                          // On a phone the drawing, with the region over it,
                          // sits above the panel: bring it into view.
                          requestAnimationFrame(() =>
                            viewRef.current?.scrollIntoView({
                              block: "nearest",
                            }),
                          );
                        }}
                      >
                        Print a detail…
                      </button>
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
                    <p className="note">
                      {settings.separate
                        ? "Each piece is its own object, standing on its foot as it prints; supports are the slicer's."
                        : family
                          ? `The file is the solid drawn, each separate ${family.noun} a part named by its number and value. Supports are the slicer's.`
                          : chase
                            ? "The file is the solid drawn, each pursuer's path and their joint a named part, with the chase and every setting. Filaments and supports are the slicer's."
                            : run
                              ? "The file is the solid drawn, with the field, its seeds and every setting. Supports are the slicer's."
                              : framework
                                ? "The file is the solid drawn, with its settings and its provenance: the joints where edges meet in four dimensions and, apart from them, any made for printing. Supports are the slicer's."
                                : "The file is the solid drawn, with its settings; orientation and supports are the slicer's."}
                    </p>
                  </section>
                  {solid && (
                    <section
                      className="paths-evidence"
                      aria-label="Solid report"
                      data-stale={!current || undefined}
                    >
                      <p
                        className={`paths-verdict ${solid.validated ? "ok" : "not"}`}
                      >
                        {verdict}
                        {current
                          ? ""
                          : " Settings changed since: prepare again."}
                      </p>
                      <p className="note">
                        {readout(w, 4)} × {readout(d, 4)} × {readout(h, 4)} mm,{" "}
                        {plural(solid.mesh.components, "body", "bodies")}
                        {solid.baseRadius > 0
                          ? ` with a base ${readout(2 * solid.baseRadius, 4)} mm across`
                          : ""}
                        ;{" "}
                        {history
                          ? `${plural(solid.members.length, "path")} at ${readout(solid.scale, 4)} mm per length unit`
                          : `${plural(solid.members.length, framework ? "edge" : chase ? "path" : (family?.noun ?? "curve"))} at ${readout(solid.scale, 4)} mm per unit of the study`}
                        .
                        {solid.excluded.length > 0 &&
                          ` ${plural(solid.excluded.length, "ring")} the window clips ${solid.excluded.length === 1 ? "is" : "are"} left out.`}
                      </p>
                      {history && prepared?.paths && current && (
                        <HistoryReport
                          paths={prepared.paths}
                          solid={solid}
                          agreement={
                            history.edited
                              ? undefined
                              : agreementOver(
                                  history.agreement,
                                  prepared.paths.end,
                                )
                          }
                          edited={history.edited}
                          states={
                            isLong(history.request) ? "kept steps" : "samples"
                          }
                        />
                      )}
                      {solid.flights && <FlightReport solid={solid} />}
                      {solid.chase && (
                        <ChaseGaps
                          report={solid.chase}
                          clearance={solid.settings.clearance}
                          seen={seen?.ids ?? []}
                          onLook={look}
                        />
                      )}
                      {entry.family && solid.family && (
                        <FamilyGaps
                          report={solid.family}
                          family={entry.family}
                          clearance={solid.settings.clearance}
                          seen={seen?.ids ?? []}
                          onLook={look}
                        />
                      )}
                      {framework && solid.framework && (
                        <FrameworkProvenance
                          report={solid.framework}
                          solid={solid}
                          configurations={framework.configurations}
                        />
                      )}
                      {separate && current && (
                        <AssemblyReport
                          separate={separate}
                          solid={solid}
                          onTogether={(ids) =>
                            update((s) => ({
                              ...s,
                              separate: { ...s.separate!, together: ids },
                            }))
                          }
                        />
                      )}
                      {(
                        [
                          [
                            "The solid",
                            solid.checks.filter(
                              (c) => c.required && solidChecks.has(c.id),
                            ),
                          ],
                          [
                            "Against the printer",
                            solid.checks.filter(
                              (c) => c.required && !solidChecks.has(c.id),
                            ),
                          ],
                          [
                            "Notes",
                            // The solver's own error stands with the path error.
                            solid.checks.filter(
                              (c) => !c.required && c.id !== "solver",
                            ),
                          ],
                        ] as const
                      ).map(
                        ([title, checks]) =>
                          checks.length > 0 && (
                            <div key={title}>
                              <h4 className="paths-group">{title}</h4>
                              <ul className="paths-checks" aria-label={title}>
                                {checks.map((c) => (
                                  <li key={c.id} data-status={c.status}>
                                    <span className="paths-status">
                                      {statusText[c.status]}
                                    </span>
                                    <span className="paths-check">
                                      <strong>{c.label}</strong>: {c.detail}{" "}
                                      <span className="paths-evidence-kind">
                                        · {c.evidence}
                                      </span>
                                      {c.hint && c.status !== "pass" && (
                                        <span className="paths-hint">
                                          {c.hint}
                                        </span>
                                      )}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ),
                      )}
                      <details className="paths-work">
                        <summary>
                          {history
                            ? "Bodies"
                            : framework
                              ? "Edges"
                              : run
                                ? chase
                                  ? "Paths"
                                  : "Trajectories"
                                : family?.noun === "knot"
                                  ? "Knots"
                                  : "Curves"}
                        </summary>
                        <ul className="paths-members">
                          {solid.members.map((m) => (
                            <li key={m.id}>
                              <strong>{m.label}</strong> ·{" "}
                              {m.closed ? "closed" : "open, capped"} ·{" "}
                              {readout(m.length, 4)} mm · {count(m.samples)}{" "}
                              samples · path error {readout(m.error, 2)} mm (
                              {m.evidence}) ·{" "}
                              {m.minRadius > 0
                                ? `tightest bend ${readout(m.minRadius, 3)} mm`
                                : "straight"}
                              {m.corners > 0 &&
                                ` · ${plural(m.corners, "corner")}`}
                            </li>
                          ))}
                        </ul>
                      </details>
                      <details className="paths-work">
                        <summary>Construction and work</summary>
                        <p className="note paths-stats">
                          {count(solid.stats.triangles)} triangles
                          {solid.sides > 0
                            ? `; swept tubes with ${solid.sides} sides`
                            : ""}
                          {solid.grid > 0
                            ? `; the union field on a ${readout(solid.grid, 3)} mm grid, ${count(solid.stats.nodes)} field nodes and ${count(solid.stats.evaluations)} capsule evaluations`
                            : ""}
                          ; {count(solid.stats.candidates)} centerline pairs,{" "}
                          {count(solid.stats.pairTests)} triangle pairs and{" "}
                          {count(solid.stats.rayTests)} ray tests. Prepared in{" "}
                          {readout(prepared!.wall / 1000, 3)} s
                          {prepared!.worker !== undefined
                            ? ` (${readout(prepared!.worker / 1000, 3)} s in the worker)`
                            : ""}
                          ; the file is {mebibytes(solid.stats.packageBytes)}
                          {solid.stats.memory
                            ? `, and the worker's memory reached ${mebibytes(solid.stats.memory)}`
                            : ""}
                          .
                        </p>
                      </details>
                    </section>
                  )}
                </>
              )}
            </aside>
            <section className="workspace-stage" aria-label="The solid">
              <div className="workspace-figure">
                <div
                  ref={viewRef}
                  className="garden-view workspace-view paths-view"
                  aria-busy={running}
                >
                  <div className="paths-frame">
                    <canvas
                      ref={canvas}
                      className="paths-canvas"
                      role="img"
                      data-stale={(!!solid && !current) || undefined}
                      data-triangles={solid?.stats.triangles}
                      aria-label={
                        !solid
                          ? "The solid, not yet prepared"
                          : current
                            ? "The prepared solid"
                            : "The solid last prepared, before the settings changed"
                      }
                      tabIndex={0}
                      style={{ touchAction: "none" }}
                      onPointerDown={(e) => {
                        pointers.current.set(e.pointerId, {
                          x: e.clientX,
                          y: e.clientY,
                        });
                        e.currentTarget.setPointerCapture(e.pointerId);
                        if (pointers.current.size === 2)
                          pinch.current = spread();
                      }}
                      onPointerMove={(e) => {
                        const was = pointers.current.get(e.pointerId);
                        if (!was) return;
                        const now = { x: e.clientX, y: e.clientY };
                        pointers.current.set(e.pointerId, now);
                        if (pointers.current.size === 2) {
                          const s = spread();
                          if (pinch.current > 0) zoomBy(s / pinch.current);
                          pinch.current = s;
                          return;
                        }
                        setTurn((t) => ({
                          ...t,
                          yaw: t.yaw - (now.x - was.x) * 0.01,
                          pitch: Math.max(
                            -1.55,
                            Math.min(1.55, t.pitch + (now.y - was.y) * 0.01),
                          ),
                        }));
                      }}
                      onPointerUp={(e) => {
                        pointers.current.delete(e.pointerId);
                        pinch.current = 0;
                      }}
                      onPointerCancel={(e) => {
                        pointers.current.delete(e.pointerId);
                        pinch.current = 0;
                      }}
                      onWheel={(e) => zoomBy(Math.exp(-e.deltaY * 0.0015))}
                      onKeyDown={(e) => {
                        const step = 0.1;
                        const map: Record<string, Partial<Turn>> = {
                          ArrowLeft: { yaw: turn.yaw + step },
                          ArrowRight: { yaw: turn.yaw - step },
                          ArrowUp: { pitch: Math.min(1.55, turn.pitch + step) },
                          ArrowDown: {
                            pitch: Math.max(-1.55, turn.pitch - step),
                          },
                          Home: home,
                        };
                        if (map[e.key]) {
                          e.preventDefault();
                          setTurn((t) => ({ ...t, ...map[e.key] }));
                        } else if (e.key === "+" || e.key === "=") {
                          e.preventDefault();
                          zoomBy(1.2);
                        } else if (e.key === "-") {
                          e.preventDefault();
                          zoomBy(1 / 1.2);
                        }
                      }}
                    />
                    <svg
                      className="paths-marks"
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                      aria-hidden="true"
                    >
                      {box && (
                        <path
                          className="detail-region-box"
                          d={box}
                          style={{
                            stroke: detailInks(theme.dark, theme.scheme).region,
                          }}
                          vectorEffect="non-scaling-stroke"
                        />
                      )}
                      {marks.map((m, i) => (
                        <ellipse
                          key={i}
                          cx={m.x}
                          cy={m.y}
                          // The drawing is 4:3: a pursuer's own mark is round.
                          rx={m.ink ? 1.05 : 1.4}
                          ry={1.4}
                          className={`paths-mark ${m.kind}`}
                          style={{
                            fill: m.ink,
                            stroke: m.ink
                              ? palette.probe
                              : m.kind === "bend" ||
                                  m.kind === "made" ||
                                  m.kind === "seen"
                                ? palette.probe
                                : palette.incident,
                          }}
                          vectorEffect="non-scaling-stroke"
                        />
                      ))}
                    </svg>
                    {(!solid || viewError) && (
                      <p className="garden-placeholder">
                        {viewError ??
                          (running
                            ? "Preparing the solid…"
                            : "Choose the settings, then prepare the solid.")}
                      </p>
                    )}
                  </div>
                </div>
                <div className="workspace-notes">
                  <div className="workspace-view-row">
                    {solid && (
                      <ul className="paths-legend" aria-label="Pieces">
                        {focus.length > 0 ? (
                          focus.map((id, i) => (
                            <li key={id}>
                              <span
                                className="paths-swatch"
                                style={{
                                  // Two that are joined are one piece's ink.
                                  background: chase
                                    ? pathInk(id)
                                    : followInks[followed.indexOf(followed[i])],
                                }}
                              />
                              {solid.members.find((m) => m.id === id)?.label}
                            </li>
                          ))
                        ) : chase ? (
                          solid.members.map((m) => (
                            <li key={m.id}>
                              <span
                                className="paths-swatch"
                                style={{ background: pathInk(m.id) }}
                              />
                              {m.label}
                            </li>
                          ))
                        ) : solid.members.length === 1 ? (
                          <li>
                            <span
                              className="paths-swatch"
                              style={{
                                background: inkOf(solid.members[0].component),
                              }}
                            />
                            {solid.members[0].closed
                              ? "The tube, closed"
                              : "The tube, its open ends capped"}
                          </li>
                        ) : (
                          <li>
                            <span
                              className="paths-swatch"
                              style={{ background: inks[0] }}
                            />
                            {plural(pieces, "piece")}
                            {pieces > 1
                              ? history
                                ? ", each body in its own ink"
                                : ", in alternating inks"
                              : ""}
                          </li>
                        )}
                        {solid.components.some((c) => c.joint) && (
                          <li>
                            <span
                              className="paths-swatch"
                              style={{
                                background: focus.length
                                  ? `rgb(${pale.map((v) => Math.round(255 * v)).join()})`
                                  : palette.line,
                              }}
                            />
                            Joint · where the paths end together
                          </li>
                        )}
                        {solid.components.some((c) => c.base) && (
                          <li>
                            <span
                              className="paths-swatch"
                              style={{
                                background: focus.length
                                  ? `rgb(${pale.map((v) => Math.round(255 * v)).join()})`
                                  : palette.line,
                              }}
                            />
                            {separate
                              ? "Base · each foot glues into its pocket"
                              : solid.family?.ties.length
                                ? `${solid.baseRadius > 0 ? "Base and ties" : "Ties"} · the slicer joins them to the tubes`
                                : settings.posts?.length && run
                                  ? `Base and posts · the slicer joins them to the tube${chase ? "s" : ""}`
                                  : "Base · the slicer joins the tubes sunk into it"}
                          </li>
                        )}
                        {seen && (
                          <li>
                            <span
                              className="paths-swatch paths-mark-swatch"
                              style={{ borderColor: palette.probe }}
                            />
                            The gap between them
                          </li>
                        )}
                        {solid.markers.length > 0 && (
                          <li>
                            <span
                              className="paths-swatch paths-mark-swatch"
                              style={{ borderColor: palette.incident }}
                            />
                            Where a check fails or notes something
                          </li>
                        )}
                        {!!solid.framework?.manufactured.length && (
                          <li>
                            <span
                              className="paths-swatch paths-mark-swatch"
                              style={{ borderColor: palette.probe }}
                            />
                            Joined for printing, not in four dimensions
                          </li>
                        )}
                      </ul>
                    )}
                    <button type="button" onClick={() => setTurn(home)}>
                      Reset view
                    </button>
                  </div>
                  {chase && solid?.chase && solid.members.length > 1 && (
                    <label className="paths-assembly paths-follow">
                      <span>Follow</span>
                      <select
                        aria-label="Follow"
                        value={focus.length > 1 ? "gap" : (focus[0] ?? "")}
                        onChange={(e) => {
                          const id = e.currentTarget.value;
                          setSeen(undefined);
                          setFocus(id ? [id] : []);
                        }}
                      >
                        <option value="">Every pursuer</option>
                        {focus.length > 1 && (
                          <option value="gap">
                            {focus.map(seedLabel).join(" and ")}
                          </option>
                        )}
                        {solid.members.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {chase && solid?.chase && !separate && (
                    <ChaseMomentField
                      report={solid.chase}
                      diameter={solid.settings.diameter}
                      moment={moment}
                      onMoment={setMoment}
                    />
                  )}
                  {family && solid?.family && pieces > 1 && (
                    <label className="paths-assembly paths-follow">
                      <span>Follow</span>
                      <select
                        aria-label="Follow"
                        value={focus.length > 1 ? "gap" : (focus[0] ?? "")}
                        onChange={(e) => {
                          const id = e.currentTarget.value;
                          setSeen(undefined);
                          setFocus(id ? [id] : []);
                        }}
                      >
                        <option value="">Every {family.noun}</option>
                        {focus.length > 1 && (
                          <option value="gap">
                            {slotList(focus, family.noun).replace(/^./, (c) =>
                              c.toUpperCase(),
                            )}
                          </option>
                        )}
                        {solid.members.map((m) => (
                          <option key={m.id} value={m.id}>
                            {
                              slotLabels(family, slots)[slotNumber(m.id) - 1]
                                .name
                            }
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {steps > 0 && current && (
                    <label className="paths-assembly">
                      <span>Assembly</span>
                      <input
                        type="range"
                        min={0}
                        max={steps}
                        step={0.01}
                        value={progress}
                        onChange={(e) =>
                          setAssembled(Number(e.currentTarget.value))
                        }
                        aria-valuetext={
                          progress >= steps
                            ? "Assembled"
                            : `Step ${Math.floor(progress) + 1} of ${steps}: ${separate!.pieces[separate!.assembly.steps[Math.floor(progress)].piece].name}`
                        }
                      />
                    </label>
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

// The history's part of the report, in millimeters: the scale, the
// history's agreement with the reference, the centerline's sampled error
// against the dense history, and how the tube approximates its
// neighborhood.
function HistoryReport({
  paths,
  solid,
  agreement,
  edited,
  states,
}: {
  paths: HistoryPaths;
  solid: PathSolid;
  agreement: ReturnType<typeof agreementOver>;
  edited: boolean;
  states: "samples" | "kept steps";
}) {
  const k = solid.scale;
  const kept = paths.bodies.filter((b) => b.kept);
  const between = Math.max(...kept.map((b) => b.between));
  const error = Math.max(...kept.map((b) => b.error));
  const points = kept.reduce((n, b) => n + b.points.length, 0);
  const steps = paths.stepError;
  return (
    <div>
      <h4 className="paths-group">From the history to the solid</h4>
      <ul
        className="paths-history-report"
        aria-label="From the history to the solid"
      >
        <li>
          <strong>Scale</strong>: 1 length unit is {readout(k, 4)} mm
          {paths.lift > 0
            ? `; the time axis rises ${readout(paths.lift * k, 4)} mm per time unit, so t = ${readout(paths.start, 6)}–${readout(paths.end, 6)} is ${readout(paths.lift * (paths.end - paths.start) * k, 4)} mm tall`
            : ""}
          .
        </li>
        <li>
          <strong>Integration</strong>:{" "}
          {agreement
            ? `within ${readout(agreement.within * k, 2)} mm (${readout(agreement.within, 2)} lengths) of an independent reference until t = ${readout(agreement.until, 6)}${agreement.beyond !== undefined ? `; past t = ${readout(agreement.beyond, 6)} it is one possible history, not a reproducible one` : ""}`
            : edited
              ? "an edited state, not compared with a reference"
              : "not compared with a reference"}
          ; each step's error estimate is at most {readout(steps, 2)} of the
          integrator's tolerance.
        </li>
        <li>
          <strong>Path</strong>: within {readout(between * k, 2)} mm of the
          dense solution between {states} ({count(paths.added)}{" "}
          {paths.added === 1 ? "state" : "states"} added among{" "}
          {count(paths.samples)} {states}), and simplified to {count(points)}{" "}
          points within {readout(error * k, 2)} mm of every state evaluated.
        </li>
        <li>
          <strong>Tube</strong>:{" "}
          {solid.sides > 0
            ? `swept with ${solid.sides}-sided rings inscribed within the path error`
            : ""}
          {solid.sides > 0 && solid.grid > 0 ? "; " : ""}
          {solid.grid > 0
            ? `the union field on a ${readout(solid.grid, 3)} mm grid`
            : ""}
          .
        </li>
      </ul>
    </div>
  );
}

// Printing separately's part of the report: the order and motions that
// seat the pieces, or what blocks them and the way to print them
// together; and a section through a seat.
function AssemblyReport({
  separate,
  solid,
  onTogether,
}: {
  separate: NonNullable<PathSolid["separate"]>;
  solid: PathSolid;
  onTogether: (ids: string[]) => void;
}) {
  const blocked = separate.assembly.blocked;
  const ids = blocked.flatMap((k) =>
    separate.pieces[k].members.map((i) => solid.members[i].id),
  );
  return (
    <div>
      <h4 className="paths-group">Assembly</h4>
      {separate.assembly.found ? (
        <ol className="paths-steps" aria-label="Assembly steps">
          {assemblySteps(separate).map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ol>
      ) : (
        blocked.length > 1 && (
          <p className="note">
            No straight lift or screw separates{" "}
            {blocked.map((k) => separate.pieces[k].name).join(" and ")}.{" "}
            <button
              type="button"
              className="text-button"
              onClick={() => onTogether(ids)}
            >
              Print {blocked.map((k) => separate.pieces[k].name).join(" and ")}{" "}
              together
            </button>
          </p>
        )
      )}
      <p className="note">
        Glue each foot into its pocket, flat to flat. Every route keeps at least{" "}
        {readout(separate.assembly.need, 2)} mm from the pieces already in
        place.
      </p>
      <details className="paths-work">
        <summary>A seat, in section</summary>
        <SeatSection separate={separate} top={solid.settings.base!.thickness} />
      </details>
    </div>
  );
}

// Where a framework comes from (physical.FrameworkReport): its edges and
// the joints where they meet in four dimensions, by source point; apart
// from them, the joints made for printing and the crossings the shadow
// brings within the clearance; and the shadow's exact coincidences.
const coincidenceText: Record<
  FrameworkReport["coincidences"][number]["kind"],
  string
> = {
  point: "an edge seen end on",
  vertices: "distinct vertices sharing a shadow",
  edges: "unjoined edges sharing a stretch of shadow",
  "vertex-edge": "a vertex shadowed onto an edge",
  crossing: "edges whose shadows cross",
  overlap: "edges from one vertex folded together",
};
function FrameworkProvenance({
  report: f,
  solid,
  configurations,
}: {
  report: FrameworkReport;
  solid: PathSolid;
  configurations: { primal: string; dual: string };
}) {
  const label = (id: string) =>
    solid.members.find((m) => m.id === id)?.label ?? id;
  const points = new Set(f.joints.map((j) => j.point)).size;
  const kinds = new Map<string, number>();
  for (const c of f.coincidences)
    kinds.set(c.kind, (kinds.get(c.kind) ?? 0) + 1);
  const shown =
    f.show === "cell"
      ? "the selected cell's view"
      : f.show === "both"
        ? "both whole configurations"
        : `the whole ${configurations[f.show]}`;
  return (
    <div className="note paths-framework" data-testid="framework-provenance">
      <h4 className="paths-group">Where it comes from</h4>
      <p>
        {plural(solid.members.length, "edge")} of {shown}, through the{" "}
        {f.projection === "perspective" ? "perspective" : "orthogonal"} shadow,
        joined at {plural(f.joints.length, "pair")} where they meet in four
        dimensions
        {f.joints.length > 0 ? `, at ${plural(points, "source point")}` : ""}.
        {f.joints.length > 0 &&
          ` The narrowest angle between joined edges is ${readout((f.junction.angle * 180) / Math.PI, 3)}°.`}
      </p>
      {f.manufactured.length > 0 && (
        <>
          <p>Joined for printing, not in four dimensions:</p>
          <ul data-testid="framework-manufactured">
            {f.manufactured.map((m, i) => (
              <li key={i}>
                {label(m.ids[0])} × {label(m.ids[1])}, centerlines{" "}
                {readout(m.distance, 3)} mm apart
              </li>
            ))}
          </ul>
        </>
      )}
      {f.crossings.length > 0 && (
        <>
          <p>The shadow brings these within the clearance:</p>
          <ul data-testid="framework-crossings">
            {f.crossings.map((m, i) => (
              <li key={i}>
                {label(m.ids[0])} × {label(m.ids[1])},{" "}
                {m.kind === "crossing" ? "tubes overlapping" : "a near miss"},
                centerlines {readout(m.distance, 3)} mm apart
              </li>
            ))}
          </ul>
        </>
      )}
      {kinds.size > 0 && (
        <>
          <p>What the shadow adds, exactly:</p>
          <ul>
            {[...kinds].map(([k, n]) => (
              <li key={k}>
                {count(n)} ×{" "}
                {coincidenceText[k as keyof typeof coincidenceText]}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
