// Make physical for the Menger study (docs/spatial-study.md, Make a
// recursive solid physical): a workshop over the study. It holds the
// study's generation frozen as it opened, edits the print's settings (a
// link saves them), prepares the solid in its own worker, one job at a
// time, draws the solid's own triangles standing as they print, each face
// in the ink of the generation whose removal exposed it, reports every
// check and the construction, and saves the 3MF package. Returning leaves
// the study exactly as it was. Its layout and controls follow the 4D
// section workshop (web/sections/Workshop.tsx).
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
import type { RecursiveWorkshopEntry } from "./Context";
import {
  defaultRecursiveBase,
  generationInks,
  generationName,
  recursiveFileName,
  recursiveHelp,
  recursiveLabel,
  recursiveMinimums,
  recursiveProblem,
  recursiveRequest,
  type CheckItem,
  type RecursivePhysical,
  type RecursiveSolid,
  type Stance,
} from "./model";
import "../garden/garden.css";
import "../paths/paths.css";
import "../surfaces/surfaces.css";

type Prepared = {
  key: string;
  solid: RecursiveSolid;
  wall: number;
  worker?: number;
};

const opening: Turn = { yaw: 0.4, pitch: 0.5, zoom: 1 };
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
const constructionChecks = new Set(["construction", "solid", "volume"]);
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
export function RecursiveWorkshop({
  entry,
  onReturn,
}: {
  entry: RecursiveWorkshopEntry;
  onReturn: (settings: RecursivePhysical, via: "keyboard" | "pointer") => void;
}) {
  const theme = useTheme();
  const dialog = useRef<HTMLDialogElement>(null);
  const quiet = useQuietFocus(dialog);
  const back = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const viewer = useRef<ReturnType<typeof createMeshViewer> | null>(null);
  const depth = entry.depth;
  const [settings, setSettings] = useState<RecursivePhysical>(() => {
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
  const [turn, setTurn] = useState<Turn>(opening);
  const [cut, setCut] = useState(false);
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
  const request = useMemo(() => recursiveRequest(depth, p), [depth, p]);
  const key = JSON.stringify(request);
  const current = prepared?.key === key;
  const problem = recursiveProblem(p);
  const scalarError = Object.values(scalars).find((s) => s.error);
  const scalarPending = Object.values(scalars).some((s) => s.pending);
  const engineError = error?.key === key ? error : undefined;
  const blocked = !!problem || !!scalarError || scalarPending;
  const label = (field?: string) => (field ? recursiveLabel(field) : undefined);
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
    setStatus(
      q.source.depth >= 4
        ? "Preparing the solid: generation 4 checks 672,768 triangles, which takes several seconds…"
        : "Preparing the solid…",
    );
    const start = performance.now();
    try {
      const { result, timings } = await client.recursiveSolid(q);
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
  function save() {
    if (!s || !current) return;
    saveFile(
      new Blob([s.package as BlobPart], { type: "model/3mf" }),
      recursiveFileName(depth, p, s.validated),
    );
  }

  // Each generation's ink, as the study draws it; the base in the neutral
  // ink.
  const palette = plotPalette(theme.dark, theme.scheme);
  const inks = generationInks(theme.dark, theme.scheme);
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
    if (!s || !viewer.current) return;
    viewer.current.upload(s.vertices, s.triangles, s.parts, [
      ...Array.from({ length: depth + 1 }, (_, i) =>
        rgb(inks[i % inks.length]),
      ),
      rgb(palette.incident),
    ]);
  }, [s, theme.dark, theme.scheme]);
  useEffect(() => {
    viewer.current?.draw(turn, rgb(palette.bg), true, undefined, cut);
  });
  useEffect(() => {
    const redraw = () =>
      viewer.current?.draw(turn, rgb(palette.bg), true, undefined, cut);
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

  const update = (change: (p: RecursivePhysical) => RecursivePhysical) =>
    setSettings(change);
  const leave = (via: "keyboard" | "pointer") => onReturn(settings, via);
  const length = (
    field: string,
    value: number | undefined,
    apply: (s: RecursivePhysical, v: number) => RecursivePhysical,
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
  const baseField = (
    k: "thickness" | "sink" | "margin",
    help: Parameters<typeof Field>[0]["help"],
  ) =>
    length(
      `base.${k}`,
      p.base?.[k],
      (s, v) => (s.base ? { ...s, base: { ...s.base, [k]: v } } : s),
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
  const printer = defaultProfiles.findIndex((d) => d.id === p.profile.id);
  const cell = p.size / 3 ** depth;
  const need = Math.max(
    p.profile.wall,
    p.profile.xyDetail,
    p.profile.gap,
    p.profile.xyGap,
  );

  return (
    <dialog
      ref={dialog}
      className="workspace garden paths surfaces"
      aria-labelledby="recursive-workshop-title"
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
        eyebrow={
          <>Make physical · Menger construction, generation {count(depth)}</>
        }
        title="A finite Menger solid"
        titleId="recursive-workshop-title"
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
                Generation {count(depth)} of the Menger construction as a solid
                to print: {plural(20 ** depth, "cube")}, a finite union, never
                the infinite sponge. The drawing is the solid the 3MF file
                holds, standing as it prints, each face in the ink of the
                generation that exposed it.
              </p>
              <p className="note garden-gestures">
                Drag to turn; scroll or pinch to zoom. Keys on the drawing:
                arrows, + / −, Home. Cut away the near half shows the tunnels
                inside; the file keeps the whole solid.
              </p>
              <section
                className="paths-controls"
                aria-labelledby="recursive-workshop-solid"
              >
                <h3 id="recursive-workshop-solid" className="garden-section">
                  The solid
                </h3>
                <p className="note recursive-solid-generation">
                  Generation {count(depth)}, from the study: return to it to
                  choose another.
                </p>
                {length(
                  "size",
                  p.size,
                  (s, v) => ({ ...s, size: v }),
                  recursiveHelp.size,
                )}
                <p className="note">
                  {Number.isFinite(cell)
                    ? `One cell is ${readout(cell, 3)} mm; this printer's webs and channels need ${readout(need, 3)} mm, so generation ${count(depth)} prints from a ${readout(need * 3 ** depth, 4)} mm cube.`
                    : ""}
                </p>
                <h3 className="garden-section">On the bed</h3>
                <Field label="Stand on" help={recursiveHelp.orientation}>
                  <select
                    value={p.orientation}
                    onChange={(e) => {
                      const orientation = e.currentTarget.value as Stance;
                      // A face rests on its whole carpet and needs no
                      // base; a corner needs one.
                      update(({ base: _, ...s }) =>
                        orientation === "corner"
                          ? {
                              ...s,
                              orientation,
                              base: { ...defaultRecursiveBase },
                            }
                          : { ...s, orientation },
                      );
                    }}
                  >
                    <option value="corner">A corner, diagonal upright</option>
                    <option value="face">A face, as constructed</option>
                  </select>
                </Field>
                <CheckSetting
                  label="Stand on a disk base"
                  topic="the disk base"
                  checked={!!p.base}
                  onChange={(on) =>
                    update(({ base: _, ...s }) =>
                      on ? { ...s, base: { ...defaultRecursiveBase } } : s,
                    )
                  }
                  help={recursiveHelp.base}
                />
                {p.base &&
                  paired([
                    baseField("thickness", recursiveHelp.baseThickness),
                    baseField("sink", recursiveHelp.sink),
                    baseField("margin", recursiveHelp.margin),
                  ])}
                <Field label="Printer" help={recursiveHelp.printer}>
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
                  <summary>Minimums the checks use</summary>
                  {paired(recursiveMinimums.map(profileField))}
                  <p className="note">
                    A web needs the larger of the minimum and finest wall; a
                    channel the larger of the minimum and finest gap.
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
                    {current ? "Prepare again" : "Prepare solid"}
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
                  {p.base
                    ? "The file is the solid drawn and its base, each a part of one object, with the construction's counts; the slicer joins them."
                    : "The file is the solid drawn, standing as drawn, with its settings and the construction's counts."}
                </p>
              </section>
              {s && prepared && (
                <Report solid={s} prepared={prepared} stale={!current} />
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
                      data-kind="recursive"
                      role="img"
                      data-stale={(!!s && !current) || undefined}
                      data-triangles={s?.stats.triangles}
                      aria-label={
                        !s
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
                    {(!s || viewError) && (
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
                  <div className="workspace-view-row recursive-view-row">
                    {s && (
                      <ul className="paths-legend" aria-label="The solid">
                        {Array.from({ length: depth + 1 }, (_, g) => (
                          <li key={g}>
                            <span
                              className="paths-swatch"
                              style={{ background: inks[g % inks.length] }}
                            />
                            {generationName(g)}
                          </li>
                        ))}
                        {s.bases.length > 0 && (
                          <li>
                            <span
                              className="paths-swatch"
                              style={{ background: palette.incident }}
                            />
                            Base · the slicer joins the solid sunk into it
                          </li>
                        )}
                      </ul>
                    )}
                    <CutSwitch cut={cut} onCut={setCut} />
                    <button type="button" onClick={() => setTurn(opening)}>
                      Reset view
                    </button>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </FieldErrorContext.Provider>
      </ScalarStatus.Provider>
    </dialog>
  );
}

// The cut beside the legend and Reset view, in line with them. Like Reset
// view it has no help to open, so nothing appears beside it and the row
// never moves; what it does is in the gesture note.
export function CutSwitch({
  cut,
  onCut,
}: {
  cut: boolean;
  onCut: (on: boolean) => void;
}) {
  return (
    <label className="check recursive-cut">
      <input
        type="checkbox"
        checked={cut}
        onChange={(e) => onCut(e.target.checked)}
      />
      Cut away the near half
    </label>
  );
}

function Report({
  solid: s,
  prepared,
  stale,
}: {
  solid: RecursiveSolid;
  prepared: Prepared;
  stale: boolean;
}) {
  const failing = s.checks.filter((c) => c.required && c.status !== "pass");
  const verdict = s.validated
    ? "Validated: every required check passes."
    : `Not validated: ${failing.map((c) => c.label.toLowerCase()).join(", ")}.`;
  const d = s.dimensions;
  const c = s.construction;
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
        {readout(d[0], 4)} × {readout(d[1], 4)} × {readout(d[2], 4)} mm,
        standing on {s.orientation.kind === "corner" ? "a corner" : "a face"};{" "}
        {percent(s.orientation.share)} of its surface faces down past 45°.
        {s.bases.length
          ? ` On a disk ${readout(2 * s.bases[0].outer, 3)} mm across.`
          : ""}
      </p>
      <div className="note surfaces-facts" data-testid="recursive-provenance">
        <h4 className="paths-group">The construction</h4>
        <p>
          Generation {count(c.depth)}: {plural(c.cells, "cell")} of{" "}
          {readout(c.cell, 4)} mm, bounded by {count(c.squares)} unit squares on{" "}
          {count(c.vertices)} vertices. The surface has genus {count(c.genus)}.
          The file records these counts.
        </p>
      </div>
      {(
        [
          [
            "The construction",
            s.checks.filter((x) => x.required && constructionChecks.has(x.id)),
          ],
          [
            "Against the printer",
            s.checks.filter((x) => x.required && !constructionChecks.has(x.id)),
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
            ? ` (${readout(prepared.worker / 1000, 3)} s in the worker: boundary ${readout(s.stats.phases[1] / 1000, 3)} s, mesh check ${readout(s.stats.phases[2] / 1000, 3)} s, package ${readout(s.stats.phases[3] / 1000, 3)} s)`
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
