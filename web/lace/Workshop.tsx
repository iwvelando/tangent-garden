// The plaque workshop, a mode of the lace dialog (docs/usage.md, Make a
// lace physical). It holds the lace's source frozen as it opened, edits
// the study's physical settings (a link saves them), prepares a solid in
// its own worker, one job at a time, draws the solid's actual top faces,
// reports every check, and saves the 3MF package. A disk may hang from a
// hidden keyhole cut into its back, with the relief workshop's controls
// and rear view (relief/KeyholeView.tsx); openwork from an eye grown from
// its rim (EyeView.tsx). Returning leaves the lace exactly as it was.
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { EngineClient, EngineError } from "../engine-client";
import { saveFile } from "../export-image";
import { CheckSetting, Field, FieldErrorContext, StudyError } from "../Field";
import { tiered } from "../help";
import { count, mebibytes, plural, readout } from "../number-format";
import {
  PlaqueChecks as Checks,
  PlaqueLegend,
  PlaqueTopView,
  geometryChecks as geometry,
  plaqueVerdict,
} from "../plaque-view";
import {
  ScalarInput,
  type ScalarDraft,
  type ScalarState,
} from "../ScalarInput";
import { useTheme } from "../useTheme";
import type { PlotPalette } from "../palette";
import { mountField, type Mount, type MountDraft } from "../relief/keyhole";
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
} from "../relief/KeyholeView";
import { BondedSide, BondedSideLegend, sideLayout } from "../relief/BondedSide";
import { FittingSave, WallGuideSave } from "../relief/WallGuide";
import { DetailPanel, detailInks } from "../detail/DetailPanel";
import { PlaqueRegion } from "../detail/PlaqueRegion";
import { heldFeatures } from "../detail/model";
import { useDetailMode } from "../detail/mode";
import { laceDetailSubject } from "./detail";
import { BowlLegend, BowlView, type BowlShow } from "./BowlView";
import type { EyeDraft } from "./eye";
import {
  EyeChoice,
  EyeControls,
  EyeReportList,
  chooseEye,
  drawEye,
  eyeExtent,
} from "./EyeView";
import {
  gradeClimb,
  gradeEnds,
  gradeHelp,
  gradeOf,
  gradeTops,
  gradeUnavailable,
  onBowl,
  shellHeights,
  landingTiles,
  obstructed,
  openingGrade,
  readBy,
  tileGenerationText,
  type Grade,
  type GradeBy,
} from "./grade";
import { Obstruction, ObstructionLegend } from "./Obstruction";
import {
  LandingNote,
  LandingSlider,
  shownLanding,
  TiltedControls,
  TiltedRelief,
  useTilted,
  type TiltedSolid,
} from "../relief/Tilted";
import { SteadyNote } from "../relief/SteadyNote";
import "../relief/relief.css";
import { landingArea, landingLayers } from "../relief/climb";
import type { LaceRequest, LaceResult } from "./model";
import {
  bowlMemory,
  bowlMemoryNote,
  cropClip,
  flatDisk,
  markPreparing,
  takePreparing,
  physicalLabel,
  physicalProblem,
  settledPhysical,
  solidRequest,
  type CheckItem,
  type LacePhysical,
  type LaceSolid,
  type LaceSolidRequest,
  type Lines,
  type Rim,
  type Shape,
  type Stand,
} from "./physical";
import {
  defaultProfile,
  defaultProfiles,
  profileEdited,
  withPrinter,
  type ProfileLength,
  type Treatment,
} from "../print-settings";

// Each control's help: the essentials first, the engine's limits stated
// (physical/lace.go, validate; physical/profile.go, Validate).
export const workshopHelp = {
  shape: tiered(
    "A flat plaque, or the lace wrapped over a hollow bowl with an open mouth.",
    "The bowl carries the disk's center to its crown and its rim to the lip, preserving angles. Widths, gaps and the band are measured on the bowl, beneath the relief.",
  ),
  treatment: "Raised lines on a floor, or grooves cut into a slab.",
  diameter: tiered(
    "The plaque's diameter: 10–300 mm.",
    "A plaque wider than the printer's bed fails the build envelope check; it is never shrunk to fit.",
  ),
  bowlDiameter: tiered(
    "Outside at the lip: 10–300 mm.",
    "The opening is the diameter less twice the lip, and must be at least 10 mm. A bowl wider than the bed or taller than the build height fails the envelope check; it is never shrunk to fit.",
  ),
  bowlFloor: tiered(
    "The shell under the relief: 0–20 mm; 0 is openwork.",
    "Openwork must still be one body: a clean rim or a crop joins the lace to the band.",
  ),
  band: tiered(
    "The plain band above the lip; empty uses the wall or line.",
    "Measured along the bowl, above 0 and at most a third of the way to the crown. Empty takes the minimum wall or the line width, whichever is wider. The lace's rim, or a crop's edge, sits at its top; openwork's band stands as high as the lines it frames.",
  ),
  lip: tiered(
    "The ring at the mouth; empty matches the band or the wall.",
    "From the cavity out: at least the band's thickness (the floor raised, floor and relief recessed or openwork), at most 20 mm more. Openwork rising by distance toward its rim matches the high rise. Wider, the band's outside ramps evenly out to it; the cavity stays as it is.",
  ),
  show: "As printed, as used mouth up, or cut in half to see the hollow inside.",
  foot: tiered(
    "A flat to stand on, its diameter; empty is none.",
    "At least 10 mm, and short of the band. The bowl is cut flat across it, lace and all, and the cavity's bottom is flat a full wall above it, so the wall is nowhere thinner.",
  ),
  stand: "On its lip, mouth down, or on its foot, mouth up.",
  slope: tiered(
    "Slopes relief sides that would overhang past this angle from vertical; empty keeps them upright.",
    "20–80°, as the bowl stands. A side's foot widens the line, or narrows the groove, by at most twice the relief and 8 mm, keeping the minimum gap; the lines keep their outline on top. Where a gap leaves no room, the report marks the side.",
  ),
  line: "Every line's width, and the frame's: above 0, at most 20 mm.",
  floor: tiered(
    "Material under the lines: 0–20 mm; 0 is openwork.",
    "Openwork must still be one body: a clean rim or a crop frames the lace so that every piece is held.",
  ),
  relief: {
    raised: "Height above the floor: above 0, at most 20 mm.",
    recessed: "Depth below the top: above 0, at most 20 mm.",
  },
  preset:
    "Sets the line width, minimum wall and minimum raised line together: 2 or 3 mm.",
  lines:
    "The motif, the tile sides, or both; it starts as the study draws them.",
  rim: tiered(
    "Where lines grow too fine: whole tiles, a framed circle, or an enlarged crop.",
    "Whole tiles keeps the largest tiles while every gap holds the minimum. A clean rim cuts the lace at a circle joined to a frame. A crop enlarges a disk of the lace to fill the plaque.",
  ),
  clip: {
    rim: tiered(
      "Where the frame cuts the lace: 0.05–0.98 of the disk.",
      "Empty chooses it from the whole tiles that hold the minimums, drawing it in while any check still fails.",
    ),
    crop: "The disk of lace enlarged to the plaque: 0.05–0.95 of the disk's radius.",
  },
  simplify: tiered(
    "Removes material thinner than the minimum wall and fills narrower gaps.",
    "Off, those features fail the checks instead. On, what changed is marked on the drawing, and cells it filled or pieces it joined become notes.",
  ),
  faceDown:
    "Turns the plaque over so its face prints on the bed: suits recessed plaques and openwork.",
  printer: tiered(
    "The bed and minimums the checks use; only a bowl's slope shapes the solid by them.",
    "Choosing another printer keeps the requested minimums. The printers' finest values are uncalibrated estimates. A link and the file carry every value, never only the printer's name.",
  ),
  grid: tiered(
    "The field's sampling step: 0.05–1 mm; empty chooses 0.2 mm.",
    "A finer step follows curves more closely and takes longer. A step needing more than 4,000,000 field nodes is refused.",
  ),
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
// A printer's name without its process, which the note below states.
const printerName = (name: string) => name.split(", ")[0];
const minimums: ProfileLength[] = ["wall", "strut", "gap", "floor"];
const finest: ProfileLength[] = ["xyDetail", "xyGap", "zDetail"];
const slicing: ProfileLength[] = [
  "nozzle",
  "extrusionWidth",
  "layerHeight",
  "firstLayer",
];
type Prepared = {
  key: string;
  request: LaceSolidRequest;
  solid: LaceSolid;
  // The seat the solid was cut with, for its report and rear view.
  mount?: Mount;
  wall: number;
  worker?: number;
  bytes?: number;
};

export function PhysicalWorkshop({
  source,
  settings,
  update,
  retained,
  scalarError,
  scalarPending,
  quiet,
}: {
  // The lace's generation settings and static isometry, frozen.
  source: LaceRequest;
  settings: LacePhysical;
  // Applied to the latest settings, as ScalarInput resolves late.
  update: (change: (p: LacePhysical) => LacePhysical) => void;
  // Raw scalar text, kept while the workshop is closed.
  retained: Map<string, ScalarDraft>;
  scalarError?: ScalarState;
  scalarPending: boolean;
  // Marks focus moved after a tap as quiet (useQuietFocus).
  quiet?: () => void;
}) {
  const theme = useTheme();
  const [prepared, setPrepared] = useState<Prepared>();
  // The last seat set aside by choosing a flat back, restored by choosing
  // the keyhole again.
  const setAside = useRef<MountDraft | undefined>(undefined);
  // Likewise the last eye set aside by choosing none.
  const eyeAside = useRef<EyeDraft | undefined>(undefined);
  // Which face the stage shows, when the solid has a seat.
  const [face, setFace] = useState<Face>(() =>
    settings.shape !== "bowl" ? faceFor(settings.mount?.kind) : "front",
  );
  const [running, setRunning] = useState(false);
  // A preparation that closed the page last time, said once on opening.
  const [status, setStatus] = useState(() => {
    const what = takePreparing();
    return what
      ? `The last preparation, ${what}, closed the page before it finished: this device most likely ran out of memory. A smaller size or a coarser grid step needs less.`
      : "";
  });
  const [error, setError] = useState<{
    message: string;
    field?: string;
    key: string;
  }>();
  const [overlay, setOverlay] = useState<LaceResult>();
  const job = useRef<EngineClient | null>(null);
  const jobId = useRef(0);
  const viewRef = useRef<HTMLDivElement>(null);

  // The source patch without its view's detail, for showing what the
  // cutoff left out.
  useEffect(() => {
    const client = new EngineClient();
    client
      .lace(source)
      .then(setOverlay)
      .catch(() => {})
      .finally(() => client.dispose());
    return () => client.dispose();
  }, [source]);
  // Returning ends any job; its result is never applied.
  useEffect(
    () => () => {
      if (job.current) markPreparing(null);
      jobId.current++;
      job.current?.dispose();
    },
    [],
  );

  const p = settings;
  const raised = p.treatment === "raised";
  const bowl = p.shape === "bowl";
  // A graded lace opens tilted, where its heights show, unless asked from
  // above, and turning it around prepares it at once.
  const tilt = useTilted();
  const [above, setAbove] = useState(false);
  const [viewFailed, setViewFailed] = useState("");
  const turned = useRef(false);
  const [show, setShow] = useState<BowlShow>("printed");
  const [turnReset, setTurnReset] = useState(0);
  // The flat disk of a graded bowl's settings, beside it when asked for: its
  // own job, which a new bowl or a second press ends (#780).
  const [beside, setBeside] = useState(false);
  const [flat, setFlat] = useState<{
    key: string;
    solid?: LaceSolid;
    error?: string;
  }>();
  const request = useMemo(() => solidRequest(source, p), [source, p]);
  const key = JSON.stringify(request);
  const current = prepared?.key === key;
  // The lines' heights, where they can differ, and the tiles that keep
  // neighbors from alternating.
  const grade = gradeOf(p);
  const noGrade = gradeUnavailable(p);
  const obstruction = obstructed(grade, source.tiling);
  const lastGrade = useRef<Grade | undefined>(undefined);
  const problem = physicalProblem(p) ?? obstruction;
  const engineError = error?.key === key ? error : undefined;
  const blocked = !!problem || !!scalarError || scalarPending;

  // One error under its control: an entry Go cannot read, a required
  // value left empty, then Go's refusal of this request.
  const label = (field?: string) =>
    field
      ? (mountLabels[mountField(field, p.mount)] ?? physicalLabel(field, p))
      : undefined;
  const shown = scalarError
    ? { label: scalarError.name, message: scalarError.error ?? "" }
    : problem
      ? { label: label(problem.field), message: problem.message }
      : engineError
        ? {
            label: label(engineError.field),
            message: engineError.field?.startsWith("lace.")
              ? `The lace: ${engineError.message}`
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
    job.current?.dispose();
    const client = new EngineClient();
    job.current = client;
    const id = ++jobId.current;
    const q = request;
    const k = key;
    setRunning(true);
    setError(undefined);
    setStatus("Preparing the solid…");
    markPreparing(
      `${p.shape === "bowl" ? "a bowl" : "a plaque"} ${readout(p.diameter)} mm across`,
    );
    const start = performance.now();
    try {
      const { result, timings } = await client.laceSolid(q);
      if (id !== jobId.current) return;
      setPrepared({
        key: k,
        request: q,
        solid: result,
        mount: q.mount,
        wall: performance.now() - start,
        worker: timings?.prepare,
        bytes: timings?.bytes,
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
      setError({
        message: e instanceof Error ? e.message : String(e),
        field: e instanceof EngineError ? e.field : undefined,
        key: k,
      });
    } finally {
      if (id === jobId.current) {
        setRunning(false);
        markPreparing(null);
        client.dispose();
        if (job.current === client) job.current = null;
      }
    }
  }
  function cancel() {
    markPreparing(null);
    jobId.current++;
    job.current?.dispose();
    job.current = null;
    setRunning(false);
    setStatus("Canceled; nothing was prepared.");
  }
  function save() {
    if (!prepared || !current) return;
    const s = prepared.solid;
    const name = `hyperbolic-lace-${source.tiling.replace(",", "-")}-${p.treatment}${s.bowl ? "-bowl" : ""}-${readout(p.diameter)}mm${s.validated ? "" : "-not-validated"}.3mf`;
    saveFile(new Blob([s.package as BlobPart], { type: "model/3mf" }), name);
  }

  useEffect(() => {
    if (!turned.current) return;
    turned.current = false;
    void prepare();
  }, [key]);

  const wanted =
    beside && !running && prepared?.solid.bowl && prepared.solid.grade;
  useEffect(() => {
    // One that failed is tried again when asked for again.
    if (!wanted || !prepared || (flat?.key === prepared.key && flat.solid))
      return;
    setFlat(undefined);
    const client = new EngineClient();
    let ended = false;
    const { key, request, solid } = prepared;
    client
      .laceSolid(flatDisk(request, solid.grade?.full))
      .then(({ result }) => !ended && setFlat({ key, solid: result }))
      .catch(
        (e) => !ended && setFlat({ key, error: (e as Error).message ?? "" }),
      )
      .finally(() => client.dispose());
    return () => {
      ended = true;
      client.dispose();
    };
  }, [wanted, prepared]);

  const regrade = (change: (g: Grade) => Grade) =>
    update((s) => (s.grade ? { ...s, grade: change(s.grade) } : s));
  const set = <K extends keyof LacePhysical>(k: K, v: LacePhysical[K]) =>
    update((s) => ({ ...s, [k]: v }));
  // A length in millimeters, or a fraction of the disk, as a constant
  // expression. Empty is NaN, which an optional field takes as automatic.
  const length = (
    field: string,
    value: number | undefined,
    apply: (s: LacePhysical, v: number) => LacePhysical,
    help?: Parameters<typeof Field>[0]["help"],
  ) => {
    const name = label(field)!;
    return (
      <Field key={field} label={name} help={help}>
        <ScalarInput
          name={name}
          value={value ?? NaN}
          retained={retained}
          onChange={(v) => update((s) => apply(s, v))}
        />
      </Field>
    );
  };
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
  const s = prepared?.solid;
  const fileBase = `hyperbolic-lace-${source.tiling.replace(",", "-")}-${p.treatment}${s?.bowl ? "-bowl" : ""}-${readout(p.diameter)}mm`;
  const keyhole = s && !s.bowl && prepared?.mount ? s.keyhole : undefined;
  // Print a detail (#717): a seat's fit sample first when the back has
  // one (#761). The mode is transient: no link carries it.
  const subject = useMemo(
    () =>
      prepared && !prepared.solid.bowl
        ? laceDetailSubject(
            prepared.key,
            prepared.solid,
            (
              prepared.solid.settings as {
                profile?: { envelope: [number, number, number] };
              }
            ).profile?.envelope ?? p.profile.envelope,
            `Hyperbolic lace {${source.tiling}}, ${p.treatment}, ${readout(p.diameter)} mm`,
            fileBase,
            keyhole && prepared.mount && !keyhole.bonded
              ? { report: keyhole, mount: prepared.mount }
              : undefined,
          )
        : undefined,
    [prepared],
  );
  const mode = useDetailMode(subject, quiet, viewRef);
  const region = mode.region;
  const detail = mode.detailing && subject && region ? subject : undefined;
  // The graded solid as the tilted view reads a climb.
  const graded = s?.grade;
  const climb = useMemo(() => graded && gradeClimb(graded), [graded]);
  const slanted = useMemo<TiltedSolid | undefined>(
    () => (s && !s.bowl && climb ? { ...s, climb } : undefined),
    [s, climb],
  );
  // The slivers removal lowered are among what it changed.
  const drawn = useMemo(
    () =>
      s && {
        ...s,
        ...(graded?.loweredAt && {
          simplifiedAt: [...(s.simplifiedAt ?? []), ...graded.loweredAt],
        }),
      },
    [s, graded],
  );
  // The point heights are read from, where the plaque holds it.
  const reference = useMemo<[number, number, number] | undefined>(
    () =>
      graded && s && Math.hypot(...graded.at) < s.radius
        ? [...graded.at, graded.order === "up" ? graded.low : graded.high]
        : undefined,
    [graded, s],
  );
  const marked =
    reference && (graded!.from ? "Disk's center" : "First tile's center");
  // The suggestion beside the seat's fields, from a current report.
  const suggestion = current ? keyhole?.suggestion : undefined;
  const padSuggestion = current ? keyhole?.bonded?.suggestion : undefined;
  const motion = useKeyholeMotion(keyhole);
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
  // The source's tiles the cutoff left out, faintly.
  const leftOutTiles = useCallback(
    (
      g: CanvasRenderingContext2D,
      X: (x: number) => number,
      Y: (y: number) => number,
      k: number,
      p: { incident: string },
    ) => {
      if (!overlay || !s?.cutoff.tiles) return;
      const kept = new Set(s.cutoff.tiles);
      const n = overlay.center.length;
      const per = overlay.arcFirst ? 0 : overlay.arcStart.length / n;
      g.strokeStyle = p.incident;
      g.globalAlpha = 0.55;
      g.lineWidth = 1;
      g.beginPath();
      for (let i = 0; i < n; i++) {
        if (kept.has(i)) continue;
        const lo = overlay.arcFirst ? overlay.arcFirst[i] : i * per,
          hi = overlay.arcFirst ? overlay.arcFirst[i + 1] : (i + 1) * per;
        for (let j = lo; j < hi; j++) {
          const sc = s.scale;
          const a = overlay.arcStart[j],
            b = overlay.arcEnd[j];
          g.moveTo(X(a.x * sc), Y(a.y * sc));
          if (overlay.arcStraight[j]) g.lineTo(X(b.x * sc), Y(b.y * sc));
          else {
            const c = overlay.arcCenter[j];
            const t0 = Math.atan2(-(a.y - c.y), a.x - c.x),
              t1 = Math.atan2(-(b.y - c.y), b.x - c.x);
            let d = t1 - t0;
            while (d > Math.PI) d -= 2 * Math.PI;
            while (d < -Math.PI) d += 2 * Math.PI;
            g.arc(
              X(c.x * sc),
              Y(c.y * sc),
              overlay.arcRadius[j] * sc * k,
              t0,
              t0 + d,
              d < 0,
            );
          }
        }
      }
      g.stroke();
      g.globalAlpha = 1;
    },
    [overlay, s],
  );
  // With an eye, its joint and hanging line over the left-out tiles.
  const decorate = useCallback(
    (
      g: CanvasRenderingContext2D,
      X: (x: number) => number,
      Y: (y: number) => number,
      k: number,
      p: PlotPalette,
    ) => {
      leftOutTiles(g, X, Y, k, p);
      if (s?.eye) drawEye(s.eye, g, X, Y, k, p);
      if (reference) {
        g.fillStyle = p.probe;
        g.beginPath();
        g.arc(
          X(reference[0]),
          Y(reference[1]),
          5 * devicePixelRatio,
          0,
          2 * Math.PI,
        );
        g.fill();
      }
    },
    [leftOutTiles, s, reference],
  );
  const plain = !behind && !sideways && !detail;
  const besideHere = beside && !!s?.bowl && !!graded;
  const tilted = !!slanted && !above && !viewFailed && plain;
  // In place of a drawing that no longer answers the settings.
  const barred = !!obstruction && !!overlay && !detail;
  return (
    <FieldErrorContext.Provider value={target ?? null}>
      <div className="workspace-body lace-workshop">
        <aside className="workspace-panel">
          {detail && region ? (
            <DetailPanel
              subject={detail}
              stale={!current}
              region={region}
              setRegion={(change) => mode.setRegion((r) => (r ? change(r) : r))}
              keep={mode.keep}
              setKeep={mode.setKeep}
              retained={retained}
              dark={theme.dark}
              scheme={theme.scheme}
              onBack={mode.leave}
              quiet={quiet}
              moving={mode.grabbed}
              onProposal={mode.onProposal}
            />
          ) : (
            <>
              <section
                className="lace-workshop-controls"
                aria-labelledby="lace-workshop-title"
              >
                <h3 id="lace-workshop-title" className="lace-workshop-heading">
                  Make physical
                </h3>
                <p className="note">
                  {bowl
                    ? "A printable bowl of this lace, from its crown to an open mouth, drawn as the 3MF file holds it."
                    : "A printable plaque of this lace, drawn as the 3MF file holds it."}
                </p>
                <Field label="Shape" help={workshopHelp.shape}>
                  <select
                    value={p.shape ?? "disk"}
                    onChange={(e) => {
                      const shape = e.currentTarget.value as Shape;
                      update(({ shape: _, ...s }) =>
                        settledPhysical(
                          shape === "bowl"
                            ? {
                                ...s,
                                shape,
                                ...(gradeOf(s) && { grade: onBowl(s.grade!) }),
                              }
                            : s,
                        ),
                      );
                    }}
                  >
                    <option value="disk">Disk</option>
                    <option value="bowl">Bowl</option>
                  </select>
                </Field>
                <Field label="Treatment" help={workshopHelp.treatment}>
                  <select
                    value={p.treatment}
                    onChange={(e) => {
                      const treatment = e.currentTarget.value as Treatment;
                      update((s) => settledPhysical({ ...s, treatment }));
                    }}
                  >
                    <option value="raised">Raised lines</option>
                    <option value="recessed">Recessed grooves</option>
                  </select>
                </Field>
                <div className="pair">
                  {length(
                    "diameter",
                    p.diameter,
                    (s, v) => ({ ...s, diameter: v }),
                    bowl ? workshopHelp.bowlDiameter : workshopHelp.diameter,
                  )}
                  {length(
                    "design.line",
                    p.line,
                    (s, v) => ({ ...s, line: v }),
                    workshopHelp.line,
                  )}
                </div>
                <div className="pair">
                  {length(
                    "design.floor",
                    p.floor,
                    (s, v) => ({ ...s, floor: v }),
                    bowl ? workshopHelp.bowlFloor : workshopHelp.floor,
                  )}
                  {length(
                    "design.relief",
                    p.relief,
                    (s, v) => ({ ...s, relief: v }),
                    grade ? gradeHelp.low : workshopHelp.relief[p.treatment],
                  )}
                </div>
                <Field
                  label="Heights"
                  help={bowl ? gradeHelp.shell : gradeHelp.by}
                >
                  <select
                    value={grade?.by ?? "one"}
                    disabled={!!noGrade}
                    onChange={(e) => {
                      const by = e.currentTarget.value;
                      if (p.grade) lastGrade.current = p.grade;
                      update(({ grade: was, ...s }) => {
                        if (by === "one") return s;
                        const from = was ?? lastGrade.current;
                        const g = from
                          ? readBy(from, by as GradeBy)
                          : openingGrade(by as GradeBy);
                        return {
                          ...s,
                          grade: s.shape === "bowl" ? onBowl(g) : g,
                        };
                      });
                    }}
                  >
                    <option value="one">One height</option>
                    <option value="distance">Rise by distance</option>
                    <option value="generation">Rise by generation</option>
                    <option value="neighbors">Alternate neighbors</option>
                  </select>
                </Field>
                {noGrade && <p className="note">{noGrade}</p>}
                {grade?.by === "distance" && (
                  <>
                    <div className="pair">
                      {length(
                        "grade.high",
                        grade.high,
                        (s, v) =>
                          s.grade
                            ? { ...s, grade: { ...s.grade, high: v } }
                            : s,
                        gradeHelp.high,
                      )}
                      {length(
                        "grade.full",
                        grade.full,
                        (s, v) => {
                          if (!s.grade) return s;
                          const { full: _, ...g } = s.grade;
                          return {
                            ...s,
                            grade: Number.isNaN(v) ? g : { ...g, full: v },
                          };
                        },
                        gradeHelp.full,
                      )}
                    </div>
                    <Field label="Measured from" help={gradeHelp.from}>
                      <select
                        value={grade.from ?? "tile"}
                        onChange={(e) => {
                          const disk = e.currentTarget.value === "disk";
                          regrade(({ from: _, ...g }) =>
                            disk ? { ...g, from: "disk" } : g,
                          );
                        }}
                      >
                        <option value="tile">The first tile's center</option>
                        <option value="disk">The disk's center</option>
                      </select>
                    </Field>
                  </>
                )}
                {grade && grade.by !== "distance" && !obstruction && (
                  <Field
                    label="Layers per step"
                    help={bowl ? gradeHelp.shellLayers : gradeHelp.layers}
                  >
                    <input
                      type="number"
                      min={1}
                      step={1}
                      value={Number.isNaN(grade.layers) ? "" : grade.layers}
                      onChange={(e) => {
                        const layers = e.currentTarget.valueAsNumber;
                        regrade((g) => ({ ...g, layers }));
                      }}
                    />
                  </Field>
                )}
                <Field label="Wall preset" help={workshopHelp.preset}>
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
                <Field label="Lines" help={workshopHelp.lines}>
                  <select
                    value={p.lines}
                    onChange={(e) =>
                      set("lines", e.currentTarget.value as Lines)
                    }
                  >
                    <option value="motif">Motif</option>
                    <option value="sides">Tile sides</option>
                    <option value="both">Motif and tile sides</option>
                  </select>
                </Field>
                <Field label="Rim" help={workshopHelp.rim}>
                  <select
                    value={p.rim}
                    onChange={(e) => {
                      const rim = e.currentTarget.value as Rim;
                      update((s) => ({
                        ...s,
                        rim,
                        // A crop needs a radius it accepts.
                        ...(rim === "crop" &&
                          !(s.clip !== undefined && s.clip <= 0.95) && {
                            clip: cropClip,
                          }),
                      }));
                    }}
                  >
                    <option value="motif">Whole tiles</option>
                    <option value="rim">Clean rim</option>
                    <option value="crop">Crop and enlarge</option>
                  </select>
                </Field>
                {p.rim !== "motif" &&
                  length(
                    "clip",
                    p.clip,
                    (s, v) => {
                      if (Number.isNaN(v) && s.rim === "rim") {
                        const { clip: _, ...rest } = s;
                        return rest;
                      }
                      return { ...s, clip: v };
                    },
                    workshopHelp.clip[p.rim],
                  )}
                {bowl && (
                  <div className="pair">
                    {length(
                      "band",
                      p.band,
                      (s, v) => {
                        if (Number.isNaN(v)) {
                          const { band: _, ...rest } = s;
                          return rest;
                        }
                        return { ...s, band: v };
                      },
                      workshopHelp.band,
                    )}
                    {length(
                      "lip",
                      p.lip,
                      (s, v) => {
                        if (Number.isNaN(v)) {
                          const { lip: _, ...rest } = s;
                          return rest;
                        }
                        return { ...s, lip: v };
                      },
                      workshopHelp.lip,
                    )}
                  </div>
                )}
                {bowl && (
                  <div className="pair">
                    {length(
                      "foot",
                      p.foot,
                      (s, v) => {
                        if (Number.isNaN(v)) {
                          const { foot: _, ...rest } = s;
                          return rest;
                        }
                        return { ...s, foot: v };
                      },
                      workshopHelp.foot,
                    )}
                    <Field label="Stands on" help={workshopHelp.stand}>
                      <select
                        value={
                          p.foot !== undefined ? (p.stand ?? "lip") : "lip"
                        }
                        disabled={p.foot === undefined}
                        onChange={(e) => {
                          const stand = e.currentTarget.value as Stand;
                          update(({ stand: _, ...s }) =>
                            stand === "foot" ? { ...s, stand } : s,
                          );
                        }}
                      >
                        <option value="lip">Its lip</option>
                        <option value="foot">Its foot</option>
                      </select>
                    </Field>
                  </div>
                )}
                {bowl &&
                  length(
                    "slope",
                    p.slope,
                    (s, v) => {
                      if (Number.isNaN(v)) {
                        const { slope: _, ...rest } = s;
                        return rest;
                      }
                      return { ...s, slope: v };
                    },
                    workshopHelp.slope,
                  )}
                <CheckSetting
                  label="Remove features below the minimums"
                  topic="removing features below the minimums"
                  checked={!!p.simplify}
                  onChange={(on) =>
                    update(({ simplify: _, ...s }) =>
                      on ? { ...s, simplify: true } : s,
                    )
                  }
                  help={workshopHelp.simplify}
                />
                {!bowl && (
                  <CheckSetting
                    label="Face down"
                    topic="Face down"
                    checked={!!p.faceDown}
                    onChange={(on) =>
                      update(({ faceDown: _, ...s }) =>
                        on ? { ...s, faceDown: true } : s,
                      )
                    }
                    help={workshopHelp.faceDown}
                  />
                )}
                {/* A bowl has no flat back: its seat waits for the disk. */}
                {!bowl && (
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
                )}
                {!bowl && p.mount && (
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
                    retained={retained}
                  />
                )}
                {/* A bowl keeps its hollow: its eye waits for the disk. */}
                {!bowl && (
                  <EyeChoice
                    value={p.eye?.style ?? "none"}
                    onChoose={(v) =>
                      update(({ eye: was, ...s }) => {
                        const eye = chooseEye(v, was, eyeAside);
                        return eye ? { ...s, eye } : s;
                      })
                    }
                  />
                )}
                {!bowl && p.eye && (
                  <EyeControls
                    eye={p.eye}
                    onChange={(change) =>
                      update((s) => (s.eye ? { ...s, eye: change(s.eye) } : s))
                    }
                    retained={retained}
                  />
                )}
                <Field label="Printer" help={workshopHelp.printer}>
                  <select
                    value={printer < 0 ? "link" : String(printer)}
                    onChange={(e) => {
                      const d = defaultProfiles[Number(e.currentTarget.value)];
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
                    Each check needs the larger of a minimum and the printer's
                    finest value.
                  </p>
                </details>
                <details className="lace-workshop-profile">
                  <summary>Printer bed and slicing</summary>
                  {paired(([0, 1, 2] as const).map(bedField))}
                  {paired(slicing.map(profileField))}
                  <p className="note">
                    The slicing values only count the layers each height prints
                    in; choose them in the slicer.
                  </p>
                </details>
                {length(
                  "grid",
                  p.grid,
                  (s, v) => {
                    if (Number.isNaN(v)) {
                      const { grid: _, ...rest } = s;
                      return rest;
                    }
                    return { ...s, grid: v };
                  },
                  workshopHelp.grid,
                )}
                <div className="animation-buttons">
                  <button
                    type="button"
                    disabled={running || blocked}
                    onClick={() => void prepare()}
                  >
                    {current ? "Prepare again" : "Prepare solid"}
                  </button>
                  <button type="button" disabled={!running} onClick={cancel}>
                    Cancel
                  </button>
                </div>
                <button
                  type="button"
                  className="lace-workshop-save"
                  disabled={!current || running}
                  onClick={save}
                >
                  {s && current && !s.validated
                    ? "Save 3MF (not validated) ↓"
                    : "Save 3MF ↓"}
                </button>
                {subject && (
                  <button
                    ref={mode.entry}
                    type="button"
                    className="detail-open"
                    disabled={!current || running}
                    onClick={mode.open}
                  >
                    Print a detail…
                  </button>
                )}
                {keyhole?.bonded && s && (
                  <FittingSave
                    fitting={s.fitting}
                    file={`hyperbolic-lace-${source.tiling.replace(",", "-")}-${p.treatment}-${readout(p.diameter)}mm${s.validated ? "" : "-not-validated"}`}
                    disabled={!current || running}
                  />
                )}
                {keyhole && s && (
                  <WallGuideSave
                    report={keyhole}
                    mount={prepared!.mount!}
                    solid={s}
                    radius={s.radius}
                    title={`Hyperbolic lace {${source.tiling}}, ${readout(p.diameter)} mm`}
                    file={`hyperbolic-lace-${source.tiling.replace(",", "-")}-${p.treatment}-${readout(p.diameter)}mm${s.validated ? "" : "-not-validated"}`}
                    disabled={!current || running}
                    scheme={theme.scheme}
                  />
                )}
                {(() => {
                  const need = bowlMemory(p);
                  return need !== undefined && need >= bowlMemoryNote ? (
                    <p className="note lace-bowl-memory">
                      This bowl needs about{" "}
                      {mebibytes(
                        Math.round(need / 2 ** 20 / 10) * 10 * 2 ** 20,
                      )}{" "}
                      of memory to prepare; a phone may close the page first.
                    </p>
                  ) : null;
                })()}
                <p className="note" role="status">
                  {status}
                  {prepared && !current && !running
                    ? " Settings changed: prepare again before saving."
                    : ""}
                </p>
                {shown && !claimed && <StudyError message={shown.message} />}
              </section>
              {s && <Report solid={s} prepared={prepared!} stale={!current} />}
              {keyhole && (
                <KeyholeReportList
                  report={keyhole}
                  mount={prepared!.mount!}
                  stale={!current}
                />
              )}
              {s?.eye && <EyeReportList report={s.eye} stale={!current} />}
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
              className={`garden-view workspace-view lace-workshop-view${tilted && !barred ? " tilted" : besideHere && !barred ? " beside" : ""}`}
              aria-busy={running}
              style={
                behind
                  ? ({ "--view-aspect": keyholeBackAspect } as CSSProperties)
                  : sideways
                    ? ({
                        "--view-aspect": sideLayout(sideways, prepared!.mount!)
                          .aspect,
                      } as CSSProperties)
                    : undefined
              }
            >
              {barred ? (
                <Obstruction
                  lace={overlay}
                  dark={theme.dark}
                  scheme={theme.scheme}
                />
              ) : behind ? (
                <KeyholeBack
                  report={keyhole}
                  which={which}
                  region={detail ? region : undefined}
                  mount={prepared!.mount!}
                  radius={s!.radius}
                  wall={s!.checks.find((c) => c.id === "mount-rim")?.limit ?? 0}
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
              ) : s?.bowl ? (
                <BowlView
                  solid={s}
                  stale={!current}
                  running={running}
                  dark={theme.dark}
                  scheme={theme.scheme}
                  show={show}
                  reset={turnReset}
                  beside={
                    besideHere
                      ? flat?.key === prepared!.key
                        ? (flat.solid ?? `The flat disk: ${flat.error}`)
                        : "Preparing the flat disk…"
                      : undefined
                  }
                />
              ) : tilted ? (
                <TiltedRelief
                  solid={slanted}
                  tilt={tilt}
                  stale={!current}
                  busy={running}
                  dark={theme.dark}
                  scheme={theme.scheme}
                  onFail={setViewFailed}
                  mark={reference}
                />
              ) : s ? (
                <div className="detail-plaque">
                  <PlaqueTopView
                    solid={drawn!}
                    decorate={decorate}
                    climb={graded}
                    smooth={graded?.by === "distance"}
                    landing={shownLanding(climb, tilt.landing)?.top}
                    extent={s.eye && eyeExtent(s.eye)}
                    dark={theme.dark}
                    scheme={theme.scheme}
                    stale={!current}
                  />
                  {detail && region && (
                    <PlaqueRegion
                      region={region}
                      radius={s.radius}
                      faceDown={s.faceDown}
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
              {barred && (
                <ObstructionLegend dark={theme.dark} scheme={theme.scheme} />
              )}
              {graded && !s?.bowl && plain && !barred && (
                <div className="keyhole-faces" role="group" aria-label="View">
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
              {graded && plain && !barred && (
                <div className="relief-order">
                  <button
                    type="button"
                    disabled={!grade}
                    onClick={() => {
                      turned.current = true;
                      regrade((g) => ({
                        ...g,
                        order: g.order === "up" ? "down" : "up",
                      }));
                    }}
                  >
                    Reverse the climb
                  </button>
                  <SteadyNote
                    testid="grade-ends"
                    text={`${gradeEnds(graded, grade?.order ?? graded.order)}${running ? " Preparing…" : ""}`}
                    longest={`${gradeEnds(graded, "down")} Preparing…`}
                  />
                </div>
              )}
              {graded && viewFailed && (
                <p className="note">The tilted view: {viewFailed}</p>
              )}
              {tilted && !barred && (
                <TiltedControls
                  solid={slanted}
                  tilt={tilt}
                  dark={theme.dark}
                  scheme={theme.scheme}
                  marked={marked}
                  named={(top) => landingTiles(graded!, top)}
                />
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
              {behind && <KeyholeMotionControls motion={motion} />}
              {behind && <KeyholeLegend bonded={!!keyhole.bonded} />}
              {sideways && <BondedSideLegend report={sideways} />}
              {s?.bowl && (
                <div className="workspace-view-row lace-bowl-row">
                  <Field label="Show" help={workshopHelp.show}>
                    <select
                      value={show}
                      onChange={(e) =>
                        setShow(e.currentTarget.value as BowlShow)
                      }
                    >
                      <option value="printed">As printed</option>
                      <option value="use">In use</option>
                      <option value="cut">Cut in half</option>
                    </select>
                  </Field>
                  <div className="lace-bowl-buttons">
                    <button
                      type="button"
                      onClick={() => setTurnReset((n) => n + 1)}
                    >
                      Reset view
                    </button>
                    {graded && (
                      <button
                        type="button"
                        aria-pressed={beside}
                        onClick={() => setBeside((on) => !on)}
                      >
                        Beside the disk
                      </button>
                    )}
                  </div>
                </div>
              )}
              {s?.bowl && (
                <BowlLegend
                  solid={s}
                  marked={
                    graded &&
                    (graded.from ? "Disk's center" : "First tile's center")
                  }
                  dark={theme.dark}
                  scheme={theme.scheme}
                />
              )}
              {s && !s.bowl && !behind && !sideways && !tilted && !barred && (
                <PlaqueLegend
                  solid={drawn!}
                  climbing={!!graded}
                  marked={marked}
                  dark={theme.dark}
                  scheme={theme.scheme}
                  leftOut={!!s.cutoff.tiles}
                  eye={!!s.eye}
                />
              )}
              {climb?.landings && !tilted && plain && !barred && (
                <>
                  <div className="relief-sliders">
                    <LandingSlider climb={climb} tilt={tilt} />
                  </div>
                  <LandingNote
                    climb={climb}
                    tilt={tilt}
                    above
                    named={(top) => landingTiles(graded!, top)}
                  />
                </>
              )}
            </div>
          </div>
        </section>
      </div>
    </FieldErrorContext.Provider>
  );
}

const eyeCheck = (c: CheckItem) => c.id.startsWith("eye-");

function Report({
  solid: s,
  prepared,
  stale,
}: {
  solid: LaceSolid;
  prepared: Prepared;
  stale: boolean;
}) {
  const verdict = plaqueVerdict(s.checks, s.validated);
  const why =
    s.cutoff.reason === "manufacturing"
      ? `Whole tiles from ${readout(s.cutoff.radius, 3)} of the disk's radius on are left out, where they grow too fine.`
      : s.cutoff.reason === "clip"
        ? `A frame cuts the lace at ${readout(s.clip, 3)} of the disk's radius.`
        : "The source patch ends before any tile grows too fine.";
  const w = s.mesh.max[0] - s.mesh.min[0],
    d = s.mesh.max[1] - s.mesh.min[1],
    h = s.mesh.max[2] - s.mesh.min[2];
  const b = s.bowl;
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
        <strong>{verdict}</strong>
        {stale ? " Settings changed since: prepare again." : ""}
      </p>
      <p className="note">
        {readout(w, 5)} × {readout(d, 5)} × {readout(h, 5)} mm,{" "}
        {plural(s.mesh.components, "body", "bodies")}
        {s.faceDown ? ", turned face down for printing" : ""}
        {b
          ? b.stand === "foot"
            ? ", mouth up on its foot for printing"
            : ", mouth down for printing"
          : ""}
        .{" "}
        {b &&
          `The mouth opens ${readout(b.opening, 4)} mm wide inside a lip ${readout(b.lip, 3)} mm wide${b.flare > 0 ? `, the band flaring ${readout(b.flare, 3)} mm toward it` : ""}; the plain band rises ${readout(b.plain, 3)} mm above it. `}
        {b &&
          b.foot > 0 &&
          `${b.stand === "foot" ? "It stands mouth up on a" : "It has a"} ${readout(b.foot, 4)} mm foot. `}
        {b?.slope
          ? `The relief's sides slope to ${readout(b.slope)}° from vertical as it prints, each foot reaching at most ${readout(b.inset ?? 0, 2)} mm out. `
          : null}
        {count(s.cutoff.admitted)} of {count(s.source.tiles)} tiles kept. {why}{" "}
        {s.grade
          ? `${b ? `${shellHeights} ` : ""}${gradeTops(s.grade, s.levels.Rest, s.cutoff.reason === "clip" || (!!b && !s.levels.Rest), b && !s.levels.Rest ? b.lip : undefined)}`
          : s.levels.Plan > s.levels.Rest
            ? `Lines rise to ${readout(s.levels.Plan)} mm${s.levels.Rest ? `, the floor's top at ${readout(s.levels.Rest)} mm` : ""}.`
            : `The slab's top is at ${readout(s.levels.Rest)} mm, the grooves' floors at ${readout(s.levels.Plan)} mm.`}
      </p>
      <Checks
        title="The solid"
        checks={s.checks.filter((c) => geometry.has(c.id))}
      />
      <Checks
        title="Against the printer"
        checks={s.checks.filter(
          (c) => c.required && !geometry.has(c.id) && !eyeCheck(c),
        )}
      />
      <Checks title="The eye" checks={s.checks.filter(eyeCheck)} />
      <Checks
        title="Notes"
        checks={s.checks.filter((c) => !c.required && !eyeCheck(c))}
      />
      {s.grade?.generations && (
        <details className="lace-workshop-work">
          <summary>Each generation's height</summary>
          <ol className="fractal-levels" aria-label="Each generation">
            {s.grade.generations.map((g) => (
              <li key={g.generation}>{tileGenerationText(g)}</li>
            ))}
          </ol>
        </details>
      )}
      {s.grade?.landings && (
        <details className="lace-workshop-work">
          <summary>Each landing's layers</summary>
          <ol className="fractal-levels" aria-label="Each landing">
            {s.grade.landings.map((l) => (
              <li key={l.from}>
                {readout(l.top, 4)} mm high, {landingLayers(l)},{" "}
                {landingArea(l, "of it shows")}.
              </li>
            ))}
          </ol>
        </details>
      )}
      <details className="lace-workshop-work">
        <summary>Construction and work</summary>
        {b && (
          <p className="note">
            The disk wraps the bowl by inverse stereographic projection onto a
            sphere of radius {readout(b.design, 4)} mm beneath the relief, where
            widths and gaps are measured; the cavity's radius is{" "}
            {readout(b.inner, 4)} mm. Every triangle lies within{" "}
            {readout(b.wrap.chord, 2)} mm of its surface (budget{" "}
            {readout(b.chord, 2)} mm).
          </p>
        )}
        <p className="note">
          Scale {readout(s.scale, 4)} mm per unit of the disk's radius
          {b ? " on the plane of that sphere" : ""}; grid step{" "}
          {readout(s.grid, 3)} mm. The contour lies within{" "}
          {readout(s.stats.deviation, 3)} mm of the exact boundary;{" "}
          {plural(s.stats.specks, "speck")} under a grid step filled.{" "}
          {plural(s.source.pieces, "separate source piece")}.
        </p>
        <p className="note">
          {count(s.stats.strokes)} strokes, {count(s.stats.nodes)} field nodes,{" "}
          {count(s.stats.vertices)} vertices, {count(s.stats.triangles)}{" "}
          triangles, {count(s.stats.pairTests)} triangle-pair tests. Prepared in{" "}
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
