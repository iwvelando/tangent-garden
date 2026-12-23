// Make physical for the zoetrope (docs/usage.md, Print a zoetrope): a
// workshop over the drum. It holds the study's history and drum frozen as it
// opened, edits the print's settings (a link saves them), prepares the print
// in its own worker, one job at a time, and saves one 3MF a print job: the
// drum, the stand and the tiles. Its drawings are the files' own solids, put
// together beside the tiles in order, cut open, and on the bed; and the view
// from the eye traced through them. Returning leaves the drum as it was. Its
// layout and controls follow the rolling oloid's workshop
// (web/oloid/Workshop.tsx); the separate files, the traced view and Print a
// detail's box over an assembly are its own.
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
import { regionBox } from "../detail/box";
import { DetailPanel, detailInks } from "../detail/DetailPanel";
import { useDetailMode } from "../detail/mode";
import { EngineClient, EngineError } from "../engine-client";
import { saveFile } from "../export-image";
import { Field, FieldErrorContext, StudyError } from "../Field";
import {
  defaultProfile,
  defaultProfiles,
  profileEdited,
  withPrinter,
  type ProfileLength,
} from "../print-settings";
import { count, mebibytes, readout } from "../number-format";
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
import type { ZoetropeWorkshopEntry } from "./Context";
import {
  black,
  fileText,
  holdable,
  joined,
  mm,
  only,
  paper,
  printInks,
  printParts,
  zoetropeDetail,
  zoetropeFileName,
  zoetropePrintHelp,
  zoetropePrintLabel,
  zoetropePrintMinimums,
  zoetropePrintProblem,
  zoetropePrintRequest,
  type CheckItem,
  type PrintLength,
  type PrintMesh,
  type ZoetropePhysical,
  type ZoetropeSolid,
} from "./physical";
import "../garden/garden.css";
import "../paths/paths.css";
import "../surfaces/surfaces.css";
import "./zoetrope.css";

type Prepared = {
  key: string;
  solid: ZoetropeSolid;
  wall: number;
  worker?: number;
};

// What the stage draws: the drum with its tiles in order above it, the same
// cut open through the spindle, the view from the eye, or one print job by
// its place among the files.
type Show = "set" | "open" | "look" | number;
const openings: Record<"set" | "open" | "upright" | "flat", Turn> = {
  set: { yaw: 0.12, pitch: 0.42, zoom: 1.3 },
  open: { yaw: 0.25, pitch: 0.2, zoom: 1.15 },
  upright: { yaw: 0.4, pitch: 0.6, zoom: 1.2 },
  flat: { yaw: 0, pitch: 1.25, zoom: 1.15 },
};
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
const pieceChecks = new Set(["solid", "assembly", "hold", "axle", "sight"]);
const paired = (fields: ReactNode[]) =>
  fields.map((f, i, all) =>
    i % 2 ? null : i + 1 < all.length ? (
      <div className="pair" key={i}>
        {f}
        {all[i + 1]}
      </div>
    ) : (
      f
    ),
  );
const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

export function ZoetropeWorkshop({
  entry,
  onReturn,
}: {
  entry: ZoetropeWorkshopEntry;
  onReturn: (settings: ZoetropePhysical, via: "keyboard" | "pointer") => void;
}) {
  const theme = useTheme();
  const dialog = useRef<HTMLDialogElement>(null);
  const quiet = useQuietFocus(dialog);
  const back = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const viewer = useRef<ReturnType<typeof createMeshViewer> | null>(null);
  const [settings, setSettings] = useState<ZoetropePhysical>(() => {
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
  const [turn, setTurn] = useState<Turn>(openings.set);
  const [chosen, setChosen] = useState<Show>("set");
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
      jobId.current++;
      job.current?.dispose();
      scalarClient.current?.dispose();
      generation.current++;
    };
  }, []);

  const p = settings;
  const request = useMemo(
    () => zoetropePrintRequest(entry.source, p),
    [entry.source, p],
  );
  const key = JSON.stringify(request);
  const current = prepared?.key === key;
  const problem = zoetropePrintProblem(p);
  const scalarError = Object.values(scalars).find((s) => s.error);
  const scalarPending = Object.values(scalars).some((s) => s.pending);
  const engineError = error?.key === key ? error : undefined;
  const blocked = !!problem || !!scalarError || scalarPending;
  const label = (field?: string) =>
    field ? zoetropePrintLabel(field) : undefined;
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
    const k = key;
    setRunning(true);
    setError(undefined);
    setStatus("Preparing the print…");
    const start = performance.now();
    try {
      const { result, timings } = await client.zoetropeSolid(request);
      if (id !== jobId.current) return;
      setPrepared({
        key: k,
        solid: result,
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
  const name = entry.configuration.name;
  const save = (k: number) =>
    s &&
    current &&
    saveFile(
      new Blob([s.packages[k] as BlobPart], { type: "model/3mf" }),
      zoetropeFileName(name, s, s.files[k]),
    );

  const inks = useMemo(
    () => printInks(theme.dark, theme.scheme),
    [theme.dark, theme.scheme],
  );
  const subject = useMemo(
    () => prepared && zoetropeDetail(prepared.key, name, prepared.solid, inks),
    [prepared, inks],
  );
  const mode = useDetailMode(subject, quiet.quiet, viewRef);
  const region = mode.region;
  const detail = mode.detailing && subject && region ? subject : undefined;

  const wanted =
    typeof chosen === "number" && chosen >= (s?.files.length ?? 0)
      ? "set"
      : chosen;
  // A detail is cut from the drum on its stand, drawn cut open so that the
  // axle and the pockets are in sight.
  const show: Show | "detail" = detail ? "detail" : wanted;
  const cut = show === "open" || show === "detail";
  const opening =
    typeof show === "number"
      ? openings[show < 2 ? "upright" : "flat"]
      : openings[cut ? "open" : "set"];
  useEffect(() => setTurn(opening), [show]);
  const mesh = useMemo<PrintMesh | undefined>(() => {
    if (!s || show === "look") return undefined;
    if (show === "set") return joined(s.assembled, s.unfolded);
    if (show === "open") return s.assembled;
    if (show === "detail")
      return {
        vertices: subject!.vertices,
        triangles: subject!.triangles,
        parts: subject!.labels,
      };
    return show < 2
      ? only(s.assembled, show === 0 ? printParts.drum : printParts.stand)
      : s.plates[show - 2];
  }, [s, show]);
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
    if (!mesh || !viewer.current) return;
    viewer.current.upload(
      mesh.vertices,
      mesh.triangles,
      mesh.parts,
      [inks.drum, inks.stand, inks.tile, inks.ink].map(rgb),
    );
  }, [mesh, inks]);
  const redraw = () =>
    mesh &&
    viewer.current?.draw(turn, rgb(inks.background), true, undefined, cut);
  useEffect(() => {
    redraw();
  });
  // The region's box follows the drawing's size as well as its turn.
  const [size, setSize] = useState("");
  useEffect(() => {
    const el = canvas.current!;
    const watch = new ResizeObserver(() =>
      setSize(`${el.clientWidth} × ${el.clientHeight}`),
    );
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const box = useMemo(
    () =>
      detail && region && canvas.current
        ? regionBox(detail.vertices, region, turn, true, canvas.current)
        : "",
    [detail, region, turn, size],
  );

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef(0);
  const spread = () => {
    const [a, b] = [...pointers.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const zoomBy = (f: number) =>
    setTurn((t) => ({ ...t, zoom: Math.max(0.3, Math.min(40, t.zoom * f)) }));
  const release = (id: number) => {
    pointers.current.delete(id);
    pinch.current = 0;
  };

  const update = (change: (p: ZoetropePhysical) => ZoetropePhysical) =>
    setSettings(change);
  // What the study keeps: the last settings a link can hold, never a field
  // left empty or out of range. An edit still being read is waited for, so
  // that it is kept too.
  const holds = holdable(settings);
  const kept = useRef(settings);
  if (holds) kept.current = settings;
  const [leaving, setLeaving] = useState<"keyboard" | "pointer">();
  const settled = !!scalarError || !scalarPending;
  const leave = (via: "keyboard" | "pointer") =>
    settled ? onReturn(kept.current, via) : setLeaving(via);
  useEffect(() => {
    if (leaving && settled) onReturn(kept.current, leaving);
  }, [leaving, settled]);
  const length = (
    field: string,
    value: number,
    apply: (s: ZoetropePhysical, v: number) => ZoetropePhysical,
    help?: Parameters<typeof Field>[0]["help"],
  ) => {
    const name = label(field)!;
    return (
      <Field key={field} label={name} help={help}>
        <ScalarInput
          name={name}
          value={value}
          retained={retained.current}
          onChange={(v) => update((s) => apply(s, v))}
        />
      </Field>
    );
  };
  const own = (k: PrintLength) =>
    length(k, p[k], (s, v) => ({ ...s, [k]: v }), zoetropePrintHelp[k]);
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
  const names: [Show, string][] = [
    ["set", "Drum and tiles"],
    ["open", "Cut open"],
    ["look", "Through the slits"],
    ...((s?.files ?? []).map((f, k) => [
      k,
      `${capital(fileText(s!, f))} on the bed`,
    ]) as [number, string][]),
  ];
  const drawing =
    show === "set"
      ? "The drum on its stand, and its tiles in order from the upper left"
      : show === "open"
        ? "The drum on its stand, cut open through the spindle"
        : show === "detail"
          ? "The drum on its stand, with the detail's region"
          : typeof show === "number"
            ? `${capital(fileText(s!, s!.files[show]))} as printed`
            : "";
  return (
    <dialog
      ref={dialog}
      className="workspace garden paths surfaces zoetrope-print"
      aria-labelledby="zoetrope-workshop-title"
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
            Return to the zoetrope
          </button>
        }
        eyebrow={<>Make physical · {entry.configuration.title}</>}
        title="A zoetrope to print"
        titleId="zoetrope-workshop-title"
      >
        <ShareLink
          notebook="2d"
          study={() => entry.link({ ...settings, open: true })}
          disabled={blocked || !holds}
          label={label}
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
                  onProposal={mode.onProposal}
                />
              ) : (
                <>
                  <p className="garden-intro">
                    The study's drum as a toy to spin by hand: a slotted drum, a
                    stand, and a flat tile for each picture.
                  </p>
                  <p className="note garden-gestures">
                    Drag to turn; scroll or pinch to zoom. Keys on the drawing:
                    arrows, + / −, Home.
                  </p>
                  <section
                    className="paths-controls"
                    aria-labelledby="zoetrope-workshop-print"
                  >
                    <h3 id="zoetrope-workshop-print" className="garden-section">
                      The print
                    </h3>
                    <div className="pair">
                      {own("base")}
                      {own("relief")}
                    </div>
                    {own("fit")}
                    <div className="pair">
                      {own("spindle")}
                      {own("play")}
                    </div>
                    <p className="note">
                      The drum's size, slits and pictures are the zoetrope's:
                      return to it to change them.
                    </p>
                    <h3 className="garden-section">The printer</h3>
                    <Field label="Printer" help={zoetropePrintHelp.printer}>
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
                        {printer < 0 && (
                          <option value="link">{p.profile.name}</option>
                        )}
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
                      {paired(zoetropePrintMinimums.map(profileField))}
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
                      <button
                        type="button"
                        disabled={!running}
                        onClick={cancel}
                      >
                        Cancel
                      </button>
                    </div>
                    <div
                      className="zoetrope-files"
                      role="group"
                      aria-label="Files to print"
                    >
                      {(
                        s?.files ?? [
                          { id: "drum" },
                          { id: "stand" },
                          { id: "tiles" },
                        ]
                      ).map((f, k) => (
                        <button
                          key={f.id}
                          type="button"
                          className="paths-save"
                          disabled={!current || running}
                          onClick={() => save(k)}
                        >
                          Save {s ? fileText(s, s.files[k]) : f.id}{" "}
                          {s && current && !s.validated
                            ? "(not validated) ↓"
                            : "↓"}
                        </button>
                      ))}
                    </div>
                    <button
                      ref={mode.entry}
                      type="button"
                      className="detail-open"
                      disabled={!current || running}
                      onClick={mode.open}
                    >
                      Print a detail…
                    </button>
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
                      Each file is one print job in millimeters, placed on the
                      bed, and records where every part goes.
                    </p>
                  </section>
                  {s && prepared && (
                    <Report solid={s} prepared={prepared} stale={!current} />
                  )}
                </>
              )}
            </aside>
            <section className="workspace-stage" aria-label="The print">
              <div className="workspace-figure">
                <div
                  ref={viewRef}
                  className="garden-view workspace-view paths-view"
                  aria-busy={running}
                >
                  <div className="paths-frame zoetrope-print-frame">
                    <canvas
                      ref={canvas}
                      className="paths-canvas"
                      data-kind="zoetrope"
                      hidden={show === "look"}
                      data-show={show}
                      role="img"
                      data-stale={(!!s && !current) || undefined}
                      data-triangles={mesh ? mesh.parts.length : undefined}
                      aria-label={
                        s
                          ? `${drawing}${current ? "" : ", as last prepared, before the settings changed"}`
                          : "The print, not yet prepared"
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
                      onPointerUp={(e) => release(e.pointerId)}
                      onPointerCancel={(e) => release(e.pointerId)}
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
                    {box && (
                      <svg
                        className="paths-marks"
                        viewBox="0 0 100 100"
                        preserveAspectRatio="none"
                        aria-hidden="true"
                      >
                        <path
                          className="detail-region-box"
                          d={box}
                          style={{
                            stroke: detailInks(theme.dark, theme.scheme).region,
                          }}
                          vectorEffect="non-scaling-stroke"
                        />
                      </svg>
                    )}
                    {show === "look" && s && (
                      <Look solid={s} room={inks.background} stale={!current} />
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
                  <div className="workspace-view-row zoetrope-print-row">
                    <label className="zoetrope-print-show">
                      <span>Show</span>
                      <select
                        aria-label="Show"
                        value={show}
                        disabled={!s || !!detail}
                        onChange={(e) => {
                          const v = e.currentTarget.value;
                          setChosen(
                            v === "set" || v === "open" || v === "look"
                              ? v
                              : Number(v),
                          );
                        }}
                      >
                        {detail && <option value="detail">The detail</option>}
                        {names.map(([v, text]) => (
                          <option key={v} value={v}>
                            {text}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      disabled={show === "look"}
                      onClick={() => setTurn(opening)}
                    >
                      Reset view
                    </button>
                  </div>
                  <Inks show={show} inks={inks} />
                </div>
              </div>
            </section>
          </div>
        </FieldErrorContext.Provider>
      </ScalarStatus.Provider>
    </dialog>
  );
}

// What the eye meets through the turning drum, in the filaments it is made
// for: each pixel's line of sight was followed through the files' solids.
function Look({
  solid: s,
  room,
  stale,
}: {
  solid: ZoetropeSolid;
  room: string;
  stale: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { width, height, pixels } = s.look;
  useLayoutEffect(() => {
    const c = ref.current!.getContext("2d")!;
    const image = c.createImageData(width, height);
    // Nothing, the drum, the stand, a tile, its ink.
    const inks = [room, black, black, paper, black].map((h) =>
      rgb(h).map((v) => Math.round(255 * v)),
    );
    pixels.forEach((p, i) => image.data.set([...inks[p], 255], 4 * i));
    c.putImageData(image, 0, 0);
  }, [s, room]);
  return (
    <canvas
      ref={ref}
      className="zoetrope-look"
      width={width}
      height={height}
      role="img"
      data-stale={stale || undefined}
      // The drum's black fills the frame around it.
      style={{ background: black }}
      aria-label={`What an eye ${readout(s.settings.source.drum.distance)} mm from the axis sees through the turning drum: about ${readout(s.optics.pictures, 2)} pictures side by side`}
    />
  );
}

function Inks({
  show,
  inks,
}: {
  show: Show | "detail";
  inks: ReturnType<typeof printInks>;
}) {
  const tiles: [string, string][] = [
    ["Tiles, in a light filament", inks.tile],
    ["Their ink, in a dark one", inks.ink],
  ];
  const drum: [string, string] = ["Drum", inks.drum],
    stand: [string, string] = ["Stand", inks.stand];
  const rows =
    show === "look"
      ? ([
          ["Tiles, in a light filament", paper],
          ["Their ink and the drum, in black", black],
        ] as [string, string][])
      : show === "detail"
        ? [drum, stand]
        : show === 0
          ? [drum]
          : show === 1
            ? [stand]
            : typeof show === "number"
              ? tiles
              : [drum, stand, ...tiles];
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
  solid: ZoetropeSolid;
  prepared: Prepared;
  stale: boolean;
}) {
  const failing = s.checks.filter((c) => c.required && c.status !== "pass");
  const verdict = s.validated
    ? "Validated: every required check passes."
    : `Not validated: ${failing.map((c) => c.label.toLowerCase()).join(", ")}.`;
  const q = s.settings,
    n = q.source.drum.count,
    { eyeLow, eyeHigh } = s.optics;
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
        The drum is {mm(s.drum.across, 4)} across and {mm(s.drum.height, 4)}{" "}
        tall, on a stand {mm(2 * s.stand.radius, 4)} wide. Each tile is{" "}
        {readout(s.tile.width, 4)} × {readout(s.tile.height + s.tile.grip, 4)} ×{" "}
        {mm(s.tile.base + s.tile.relief)}.
      </p>
      <div className="note surfaces-facts" data-testid="zoetrope-assembly">
        <h4 className="paths-group">Print it</h4>
        <ol>
          <li>
            Print the drum in black, so that its outside does not wash out the
            pictures; the stand in any color.
          </li>
          <li>
            Print the tiles in a light filament. In your slicer, change to a
            dark one at {mm(sliced(s))}, before layer {s.tile.layer}: one change
            serves the whole plate.
          </li>
        </ol>
        <h4 className="paths-group">Put it together</h4>
        <ol>
          <li>
            Stand at the drum's middle, looking out. The tiles run left to
            right, 1 to {count(n)}, pictures facing you
            {s.tile.grip > 0 ? " and grips up" : ""}.
          </li>
          <li>
            Slide each one down its rails to the floor
            {s.tile.digit > 0 && s.drum.digit > 0
              ? ", matching the number on its back to the one in the floor before its pocket"
              : ""}
            .
          </li>
          <li>Lower the drum over the spindle until it hangs on the tip.</li>
        </ol>
        <h4 className="paths-group">Use it</h4>
        <ul>
          <li>
            Light the drum from above. Look through the slits from{" "}
            {mm(q.source.drum.distance)} away
            {eyeLow < eyeHigh
              ? `, ${readout(eyeLow, 3)}–${mm(eyeHigh)} above the drum's floor`
              : ""}
            , and turn it counterclockwise by its wall to play the motion
            forward.
          </li>
          <li>
            {s.tile.grip > 0
              ? "Lift a tile by its grip to look at it. One put back upside down stands higher than its neighbors."
              : "To take a tile out, tip the drum over a soft cloth."}{" "}
            To replace one, keep only its numbered object from the tiles' file.
          </li>
        </ul>
      </div>
      <p className="note surfaces-facts">
        Fit, bearing and sight lines are computed from the files' own meshes. No
        printed drum has been turned or looked through to confirm them.
      </p>
      {(
        [
          [
            "The zoetrope",
            s.checks.filter((x) => x.required && pieceChecks.has(x.id)),
          ],
          [
            "Against the printer",
            s.checks.filter((x) => x.required && !pieceChecks.has(x.id)),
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
          ; the files are {readout(s.stats.packageBytes / 2 ** 20, 2)} MiB
          {s.stats.memory
            ? `, and the worker's memory reached ${mebibytes(s.stats.memory)}`
            : ""}
          .
        </p>
      </details>
    </section>
  );
}

// The height a slicer changes filament at: the ink's foot, at the nearest
// layer.
const sliced = (s: ZoetropeSolid) =>
  s.settings.profile.firstLayer +
  (s.tile.layer - 2) * s.settings.profile.layerHeight;
