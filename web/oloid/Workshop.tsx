// Make physical for the rolling oloid (docs/spatial-study.md, Make the oloid
// physical): a workshop over the study. It holds the study's source frozen as
// it opened, edits the print's settings (a link saves them), prepares the
// print in its own worker, one job at a time, and saves the 3MF package. Its
// drawings are what the file holds standing on the bed, the halves put
// together, and one cycle of the rolling track with the marks the print
// leaves on it. Returning leaves the study exactly as it was. Its layout and
// controls follow the Menger construction's workshop
// (web/recursive-solid/Workshop.tsx); the choice of print, the assembled view
// and the track are its own.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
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
  type ProfileLength,
} from "../print-settings";
import { count, mebibytes, percent, plural, readout } from "../number-format";
import { plotPalette } from "../palette";
import { createMeshViewer, type Turn } from "../paths/viewer";
import { useQuietFocus } from "../quiet-focus";
import {
  ScalarInput,
  ScalarStatus,
  type ScalarDraft,
  type ScalarState,
} from "../ScalarInput";
import { ShareLink } from "../ShareLink";
import { useTheme } from "../useTheme";
import type { OloidWorkshopEntry } from "./Context";
import type { FramesReply } from "./model";
import {
  expectedSeconds,
  oloidFileName,
  oloidPrintHelp,
  oloidPrintLabel,
  oloidPrintMinimums,
  oloidPrintProblem,
  oloidPrintRequest,
  fittedPins,
  printInks,
  supportAngle,
  type CheckItem,
  type OloidPhysical,
  type OloidSolid,
  type PrintInks,
  type Rest,
  type Strategy,
} from "./physical";
import { OloidTrack, trackLines } from "./Track";
import "../garden/garden.css";
import "../paths/paths.css";
import "../surfaces/surfaces.css";
import "./oloid.css";

type Prepared = {
  key: string;
  solid: OloidSolid;
  // One cycle's contact lines on the floor, in the print's millimeters.
  frames: FramesReply;
  wall: number;
  worker?: number;
};

// What the stage draws: the file's parts on the bed, the halves put together,
// the same cut open along its pins, or the rolling track.
type Show = "bed" | "together" | "open" | "track";
const showNames: Record<Show, string> = {
  bed: "On the bed",
  together: "Together",
  open: "Cut open",
  track: "Rolling track",
};
// Cut open, the view faces the plane the pins stand in. One piece on the bed
// is seen from a little below, where its supports touch.
const below: Turn = { yaw: 0.5, pitch: -0.4, zoom: 1 };
const openings: Record<Show, Turn> = {
  bed: { yaw: 0.4, pitch: 0.75, zoom: 1 },
  together: { yaw: 0.5, pitch: 0.35, zoom: 1 },
  open: { yaw: 0, pitch: 0.2, zoom: 1 },
  track: { yaw: 0, pitch: 0, zoom: 1 },
};
// Milliseconds a triangle pair takes to check until this device has been
// timed: a desktop's, in Chromium.
const defaultPace = 0.0003;
// A print checking fewer pairs is too short to time the device by.
const pacedPairs = 200_000;
const waitText = (seconds: number) =>
  seconds < 90
    ? plural(Math.round(seconds), "second")
    : plural(Math.round(seconds / 60), "minute");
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
const printerName = (name: string) => name.split(", ")[0];
const bodyChecks = new Set(["solid", "surface", "roll", "seam"]);
const paired = (fields: ReactNode[]) =>
  fields.filter(Boolean).map((f, i, all) =>
    i % 2 ? null : i + 1 < all.length ? (
      <div className="pair" key={i}>
        {f}
        {all[i + 1]}
      </div>
    ) : (
      f
    ),
  );
export function OloidWorkshop({
  entry,
  onReturn,
}: {
  entry: OloidWorkshopEntry;
  onReturn: (settings: OloidPhysical, via: "keyboard" | "pointer") => void;
}) {
  const theme = useTheme();
  const dialog = useRef<HTMLDialogElement>(null);
  const quiet = useQuietFocus(dialog);
  const back = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const viewer = useRef<ReturnType<typeof createMeshViewer> | null>(null);
  const [settings, setSettings] = useState<OloidPhysical>(() => {
    const { open: _, ...s } = structuredClone(entry.settings);
    return s;
  });
  const [prepared, setPrepared] = useState<Prepared>();
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<{
    message: string;
    field?: string;
    key: string;
  }>();
  const [turn, setTurn] = useState<Turn>(openings.bed);
  const [chosen, setChosen] = useState<Show>("bed");
  const pace = useRef(defaultPace);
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
    dialog.current!.showModal();
    quiet.quiet();
    back.current!.focus();
  }, []);
  useEffect(() => {
    scalarClient.current = new EngineClient();
    return () => {
      jobId.current++;
      job.current?.dispose();
      scalarClient.current?.dispose();
      generation.current++;
    };
  }, []);

  const p = settings;
  const request = useMemo(
    () => oloidPrintRequest(entry.source, p),
    [entry.source, p],
  );
  const key = JSON.stringify(request);
  const current = prepared?.key === key;
  const problem = oloidPrintProblem(p);
  const scalarError = Object.values(scalars).find((s) => s.error);
  const scalarPending = Object.values(scalars).some((s) => s.pending);
  const engineError = error?.key === key ? error : undefined;
  const blocked = !!problem || !!scalarError || scalarPending;
  const label = (field?: string) =>
    field ? oloidPrintLabel(field) : undefined;
  const shown = scalarError
    ? { label: scalarError.name, message: scalarError.error ?? "" }
    : problem
      ? { label: label(problem.field), message: problem.message }
      : engineError
        ? { label: label(engineError.field), message: engineError.message }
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
    const seconds = expectedSeconds(p, pace.current);
    setStatus(
      seconds >= 3
        ? `Preparing the print: a surface this fine takes about ${waitText(seconds)} to check here. Cancel stops it.`
        : "Preparing the print…",
    );
    const start = performance.now();
    try {
      const { result, timings } = await client.oloidSolid(q);
      if (id !== jobId.current) return;
      const frames = await client.oloidFrames({
        source: { version: 1, radius: q.radius },
        phi: trackLines(result.track.marks),
      });
      if (id !== jobId.current) return;
      if (timings && result.stats.pairTests >= pacedPairs)
        pace.current = timings.prepare / result.stats.pairTests;
      setPrepared({
        key: k,
        solid: result,
        frames,
        wall: performance.now() - start,
        worker: timings?.prepare,
      });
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
  useEffect(() => {
    if (!blocked) void prepare();
  }, []);
  const s = prepared?.solid;
  function save() {
    if (!s || !current) return;
    saveFile(
      new Blob([s.package as BlobPart], { type: "model/3mf" }),
      oloidFileName(s),
    );
  }

  // Only halves are put together.
  const shows: Show[] = s?.joint
    ? ["bed", "together", "open", "track"]
    : ["bed", "track"];
  const show = shows.includes(chosen) ? chosen : "bed";
  const opening = show === "bed" && s && !s.joint ? below : openings[show];
  const choose = (next: Show) => {
    setChosen(next);
    setTurn(next === "bed" && s && !s.joint ? below : openings[next]);
  };
  // Another kind of print opens on its own view.
  const kind = s?.settings.strategy;
  useEffect(() => setTurn(opening), [kind]);
  const inks = printInks(theme.dark, theme.scheme);
  useEffect(() => {
    if (!canvas.current) return;
    try {
      viewer.current = createMeshViewer(canvas.current);
    } catch (e) {
      setViewError((e as Error).message);
    }
    return () => viewer.current?.dispose();
  }, []);
  const assembled = show === "together" || show === "open";
  useEffect(() => {
    if (!s || !viewer.current) return;
    const m = assembled ? s.together : s;
    // By part (physical.OloidPart*): a surface, the other half, a pin, and
    // where supports touch.
    viewer.current.upload(m.vertices, m.triangles, m.parts, [
      rgb(s.joint ? inks.halfA : inks.surface),
      rgb(inks.halfB),
      rgb(inks.line),
      rgb(inks.support),
    ]);
  }, [s, assembled, theme.dark, theme.scheme]);
  const redraw = () =>
    show !== "track" &&
    viewer.current?.draw(
      turn,
      rgb(inks.background),
      true,
      undefined,
      show === "open",
    );
  useEffect(() => {
    redraw();
  });
  useEffect(() => {
    window.addEventListener("resize", redraw);
    return () => window.removeEventListener("resize", redraw);
  });

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef(0);
  const spread = () => {
    const [a, b] = [...pointers.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const zoomBy = (f: number) =>
    setTurn((t) => ({ ...t, zoom: Math.max(0.3, Math.min(40, t.zoom * f)) }));

  const update = (change: (p: OloidPhysical) => OloidPhysical) =>
    setSettings(change);
  const leave = (via: "keyboard" | "pointer") => onReturn(settings, via);
  const length = (
    field: string,
    value: number | undefined,
    apply: (s: OloidPhysical, v: number) => OloidPhysical,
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
  const pinField = (
    k: "diameter" | "depth",
    help: Parameters<typeof Field>[0]["help"],
  ) =>
    length(
      `pins.${k}`,
      p.pins?.[k],
      (s, v) => (s.pins ? { ...s, pins: { ...s.pins, [k]: v } } : s),
      help,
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
  // Setting the pins by hand starts from those fitted to the size, so a size
  // still being read lands first. A later choice made meanwhile wins.
  const pinChoice = useRef(0);
  async function fitPins(on: boolean) {
    const choice = ++pinChoice.current;
    if (!on) await Promise.allSettled([...jobs.current]);
    if (choice !== pinChoice.current) return;
    update(({ pins, ...s }) =>
      on ? s : { ...s, pins: pins ?? fittedPins(s) },
    );
  }
  const printer = defaultProfiles.findIndex((d) => d.id === p.profile.id);
  return (
    <dialog
      ref={dialog}
      className="workspace garden paths surfaces"
      aria-labelledby="oloid-workshop-title"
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
        eyebrow="Make physical · the rolling oloid"
        title="An oloid that rolls"
        titleId="oloid-workshop-title"
      >
        <ShareLink
          notebook="3d"
          study={() => entry.link({ ...settings, open: true })}
          disabled={blocked}
          label={label}
        />
      </WorkspaceHeader>
      <ScalarStatus.Provider value={scalarStatus}>
        <FieldErrorContext.Provider value={target ?? null}>
          <div className="workspace-body">
            <aside className="workspace-panel">
              <p className="garden-intro">
                The study's oloid as a solid to print and roll by hand. Every
                part of its surface meets the floor once a cycle, so there is
                nowhere to hide a seam or a support: choose which mark to leave,
                and see where the roll crosses it.
              </p>
              <p className="note garden-gestures">
                Drag to turn; scroll or pinch to zoom. Keys on the drawing:
                arrows, + / −, Home. The file holds what stands on the bed.
              </p>
              <section
                className="paths-controls"
                aria-labelledby="oloid-workshop-print"
              >
                <h3 id="oloid-workshop-print" className="garden-section">
                  The print
                </h3>
                {length(
                  "radius",
                  p.radius,
                  (s, v) => ({ ...s, radius: v }),
                  oloidPrintHelp.radius,
                )}
                <p className="note" data-testid="oloid-size">
                  {Number.isFinite(p.radius)
                    ? `${readout(3 * p.radius, 4)} × ${readout(2 * p.radius, 4)} × ${readout(2 * p.radius, 4)} mm, rolling ${readout(4.83679830462458 * p.radius, 4)} mm a cycle.`
                    : ""}
                </p>
                <Field label="Print as" help={oloidPrintHelp.strategy}>
                  <select
                    value={p.strategy}
                    onChange={(e) => {
                      const strategy = e.currentTarget.value as Strategy;
                      update((s) => ({ ...s, strategy }));
                    }}
                  >
                    <option value="halves">Two halves, pinned</option>
                    <option value="whole">One piece, on supports</option>
                  </select>
                </Field>
                {p.strategy === "halves" ? (
                  <>
                    <CheckSetting
                      label="Fit the pins to the size"
                      topic="fitting the pins"
                      checked={!p.pins}
                      onChange={(on) => void fitPins(on)}
                      help={oloidPrintHelp.fitted}
                    />
                    {p.pins &&
                      paired([
                        pinField("diameter", oloidPrintHelp.pin),
                        pinField("depth", oloidPrintHelp.depth),
                      ])}
                    {length(
                      "fit",
                      p.fit,
                      (s, v) => ({ ...s, fit: v }),
                      oloidPrintHelp.fit,
                    )}
                  </>
                ) : (
                  <div className="pair">
                    <Field label="Rest on" help={oloidPrintHelp.rest}>
                      <select
                        value={p.rest}
                        onChange={(e) => {
                          const rest = e.currentTarget.value as Rest;
                          update((s) => ({ ...s, rest }));
                        }}
                      >
                        <option value="middle">Mid-sheet line</option>
                        <option value="seam">Between sheets</option>
                      </select>
                    </Field>
                    {length(
                      "support",
                      p.support,
                      (s, v) => ({ ...s, support: v }),
                      oloidPrintHelp.support,
                    )}
                  </div>
                )}
                {length(
                  "tolerance",
                  p.tolerance,
                  (s, v) => ({ ...s, tolerance: v }),
                  oloidPrintHelp.tolerance,
                )}
                <h3 className="garden-section">The printer</h3>
                <Field label="Printer" help={oloidPrintHelp.printer}>
                  <select
                    value={printer < 0 ? "link" : String(printer)}
                    onChange={(e) => {
                      const d = defaultProfiles[Number(e.currentTarget.value)];
                      if (d)
                        update((s) => ({
                          ...s,
                          profile: withPrinter(s.profile, d),
                          // A support angle still the last printer's
                          // default follows the printer.
                          support:
                            s.support === supportAngle(s.profile.id)
                              ? supportAngle(d.id)
                              : s.support,
                        }));
                    }}
                  >
                    {defaultProfiles.map((d, i) => (
                      <option key={d.id} value={i}>
                        {printerName(d.name)}
                      </option>
                    ))}
                  </select>
                </Field>
                <p className="note">
                  Bed {readout(p.profile.envelope[0])} ×{" "}
                  {readout(p.profile.envelope[1])} ×{" "}
                  {readout(p.profile.envelope[2])} mm
                  {profileEdited(p.profile) && defaultProfile(p.profile.id)
                    ? "; values edited."
                    : "."}
                </p>
                <details className="paths-profile">
                  <summary>Minimums and layers the checks use</summary>
                  {paired(oloidPrintMinimums.map(profileField))}
                  <p className="note">
                    The walls beside the holes need the larger of the minimum
                    and finest wall, and a pin the larger of the minimum pin and
                    finest wall.
                  </p>
                </details>
                <details className="paths-profile">
                  <summary>Printer bed</summary>
                  {paired(([0, 1, 2] as const).map(bedField))}
                </details>
                <div className="animation-buttons">
                  <button
                    type="button"
                    disabled={running || blocked}
                    onClick={() => void prepare()}
                  >
                    {current ? "Prepare again" : "Prepare print"}
                  </button>
                  <button type="button" disabled={!running} onClick={cancel}>
                    Cancel
                  </button>
                </div>
                <button
                  type="button"
                  className="paths-save"
                  disabled={!current || running}
                  onClick={save}
                >
                  {s && current && !s.validated
                    ? "Save 3MF (not validated) ↓"
                    : "Save 3MF ↓"}
                </button>
                <p className="note" role="status">
                  {status}
                  {prepared && !current && !running
                    ? " Settings changed: prepare again before saving."
                    : ""}
                </p>
                {shown && !claimed && <StudyError message={shown.message} />}
                <p className="note">
                  The file is in millimeters, its parts placed as drawn on the
                  bed, with these settings and how the parts go together.
                </p>
              </section>
              {s && prepared && (
                <Report solid={s} prepared={prepared} stale={!current} />
              )}
            </aside>
            <section className="workspace-stage" aria-label="The print">
              <div className="workspace-figure">
                <div
                  ref={viewRef}
                  className="garden-view workspace-view paths-view"
                  aria-busy={running}
                >
                  <div className="paths-frame oloid-print-frame">
                    <canvas
                      ref={canvas}
                      className="paths-canvas"
                      data-kind="oloid"
                      hidden={show === "track"}
                      data-show={show}
                      role="img"
                      data-stale={(!!s && !current) || undefined}
                      data-triangles={s?.stats.triangles}
                      aria-label={
                        !s
                          ? "The print, not yet prepared"
                          : `${assembled ? "The halves put together" : "The print on the bed"}${current ? "" : ", as last prepared, before the settings changed"}`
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
                          const d = spread();
                          if (pinch.current > 0) zoomBy(d / pinch.current);
                          pinch.current = d;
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
                          Home: opening,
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
                    {show === "track" && s && prepared && (
                      <OloidTrack
                        frames={prepared.frames}
                        marks={s.track.marks}
                        inks={inks}
                        stale={!current}
                        label={trackLabel(s)}
                      />
                    )}
                    {(!s || viewError) && (
                      <p className="garden-placeholder">
                        {viewError ??
                          (running
                            ? "Preparing the print…"
                            : "Choose the settings, then prepare the print.")}
                      </p>
                    )}
                  </div>
                </div>
                <div className="workspace-notes">
                  <div className="workspace-view-row oloid-print-row">
                    <label className="oloid-show">
                      <span>Show</span>
                      <select
                        aria-label="Show"
                        value={show}
                        disabled={!s}
                        onChange={(e) => choose(e.currentTarget.value as Show)}
                      >
                        {shows.map((v) => (
                          <option key={v} value={v}>
                            {showNames[v]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button type="button" onClick={() => setTurn(opening)}>
                      Reset view
                    </button>
                  </div>
                  {s && <Inks solid={s} show={show} inks={inks} />}
                </div>
              </div>
            </section>
          </div>
        </FieldErrorContext.Provider>
      </ScalarStatus.Provider>
    </dialog>
  );
}

// What the track's drawing says to someone who cannot see it.
function trackLabel(s: OloidSolid) {
  const cycle = "One cycle of the rolling track from above";
  return s.joint
    ? `${cycle}: the halves' seam lies along two of its contact lines and under one edge.`
    : `${cycle}: the line the piece stood on, and the ${percent(s.track.supported)} of it that supports touched.`;
}

function Inks({
  solid: s,
  show,
  inks,
}: {
  solid: OloidSolid;
  show: Show;
  inks: PrintInks;
}) {
  const facets = s.track.marks.some((m) => m.kind === "facets");
  const rows: [string, string][] =
    show === "track"
      ? [
          ["One cycle's track", inks.surface],
          ...((s.joint
            ? [["The glued seam", inks.line]]
            : [
                ["Supports touch here", inks.support],
                ["The line it stood on", inks.line],
              ]) as [string, string][]),
          ...((facets ? [["Rolls on flats", inks.halfB]] : []) as [
            string,
            string,
          ][]),
        ]
      : s.joint
        ? [
            [
              s.joint.copies === 2 && show === "bed"
                ? "The half, to print twice"
                : "One half",
              inks.halfA,
            ],
            ...((s.joint.copies === 2 && show === "bed"
              ? []
              : [["The other", inks.halfB]]) as [string, string][]),
            ["Pins", inks.line],
          ]
        : [
            ["Rolling surface", inks.surface],
            ["Supports touch here", inks.support],
          ];
  return (
    <ul className="paths-legend" aria-label="The drawing's inks">
      {rows.map(([name, ink]) => (
        <li key={name}>
          <span className="paths-swatch" style={{ background: ink }} />
          {name}
        </li>
      ))}
    </ul>
  );
}

function Report({
  solid: s,
  prepared,
  stale,
}: {
  solid: OloidSolid;
  prepared: Prepared;
  stale: boolean;
}) {
  const failing = s.checks.filter((c) => c.required && c.status !== "pass");
  const verdict = s.validated
    ? "Validated: every required check passes."
    : `Not validated: ${failing.map((c) => c.label.toLowerCase()).join(", ")}.`;
  const d = s.dimensions;
  const j = s.joint;
  return (
    <section
      className="paths-evidence"
      aria-label="Solid report"
      data-stale={stale || undefined}
    >
      <p className={`paths-verdict ${s.validated ? "ok" : "not"}`}>
        {verdict}
        {stale ? " Settings changed since: prepare again." : ""}
      </p>
      <p className="note surfaces-facts">
        {readout(d[0], 4)} × {readout(d[1], 4)} × {readout(d[2], 4)} mm on the
        bed. The true surface stands at most {readout(s.surface.gap, 2)} mm
        outside the flat facets.
      </p>
      {j ? (
        <div className="note surfaces-facts" data-testid="oloid-joint">
          <h4 className="paths-group">Putting it together</h4>
          <p>
            {j.copies === 2
              ? "The bed holds one half: print the file twice. "
              : ""}
            Two pins {readout(j.pin, 4)} mm across and {readout(j.length, 4)} mm
            long stand in holes {readout(j.depth, 4)} mm deep. The halves are
            the same part: turn one over, pin and glue the flat faces, and press
            the rims flush while the glue sets. Sand the seam before rolling.
          </p>
        </div>
      ) : (
        <div className="note surfaces-facts">
          <h4 className="paths-group">After printing</h4>
          <p>
            Supports leave {percent(s.track.supported)} of the rolling surface
            rough, beneath the lower sheets. Take them off from outside, and
            sand there and along the line it stood on.
          </p>
        </div>
      )}
      <p className="note surfaces-facts">
        Contact and fit are computed from the file's own mesh. No printed oloid
        has been rolled to confirm them.
      </p>
      {(
        [
          [
            "The oloid",
            s.checks.filter((x) => x.required && bodyChecks.has(x.id)),
          ],
          [
            "Against the printer",
            s.checks.filter((x) => x.required && !bodyChecks.has(x.id)),
          ],
          ["Notes", s.checks.filter((x) => !x.required)],
        ] as const
      ).map(
        ([title, checks]) =>
          checks.length > 0 && (
            <div key={title}>
              <h4 className="paths-group">{title}</h4>
              <ul className="paths-checks" aria-label={title}>
                {checks.map((x) => (
                  <li key={x.id} data-status={x.status}>
                    <span className="paths-status">{statusText[x.status]}</span>
                    <span className="paths-check">
                      <strong>{x.label}</strong>: {x.detail}{" "}
                      <span className="paths-evidence-kind">
                        · {x.evidence}
                      </span>
                      {x.hint && x.status !== "pass" && (
                        <span className="paths-hint">{x.hint}</span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ),
      )}
      <details className="paths-work">
        <summary>Work</summary>
        <p className="note paths-stats">
          {count(s.stats.triangles)} triangles, and {count(s.stats.pairTests)}{" "}
          triangle pairs checked. Prepared in {readout(prepared.wall / 1000, 3)}{" "}
          s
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
