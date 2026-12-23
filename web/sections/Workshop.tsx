// Make physical for a 4D dual pair's one-plane section (docs/tesseracts.md,
// Make physical): a workshop over the notebook. It holds the section
// frozen as it opened, edits the print's settings (a link saves them),
// prepares the solid in its own worker, one job at a time, draws the
// solid's own facets standing as they print, with its base in its own
// ink and markers where a check fails, reports every check and where the
// solid comes from, and saves the 3MF package. Returning leaves the study
// exactly as it was.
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
import { axisInks, plotPalette } from "../palette";
import { createMeshViewer, turnBasis, type Turn } from "../paths/viewer";
import { useQuietFocus } from "../quiet-focus";
import {
  ScalarInput,
  ScalarStatus,
  type ScalarDraft,
  type ScalarState,
} from "../ScalarInput";
import { ShareLink } from "../ShareLink";
import { useTheme } from "../useTheme";
import { configurationName } from "../tesseract/four-print";
import type { SectionWorkshopEntry } from "./Context";
import {
  defaultSectionBase,
  sectionFileName,
  sectionHelp,
  sectionLabel,
  sectionMinimums,
  sectionProblem,
  sectionRequest,
  type CheckItem,
  type Configuration,
  type SectionPhysical,
  type SectionSolid,
} from "./model";
import "../garden/garden.css";
import "../paths/paths.css";
import "../surfaces/surfaces.css";

type Prepared = {
  key: string;
  solid: SectionSolid;
  wall: number;
  worker?: number;
};

const opening: Turn = { yaw: 0.6, pitch: 0.45, zoom: 1 };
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
// The checks of the section itself, whatever the printer.
const sectionChecks = new Set(["incidence", "euler", "precision", "solid"]);
// Fields side by side, two to a row; an odd one out stands alone.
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

export function SectionWorkshop({
  entry,
  onReturn,
}: {
  entry: SectionWorkshopEntry;
  onReturn: (settings: SectionPhysical, via: "keyboard" | "pointer") => void;
}) {
  const theme = useTheme();
  const dialog = useRef<HTMLDialogElement>(null);
  const quiet = useQuietFocus(dialog);
  const back = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const viewer = useRef<ReturnType<typeof createMeshViewer> | null>(null);
  const object = entry.section.object;
  const [settings, setSettings] = useState<SectionPhysical>(() => {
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
      scalarClient.current?.dispose();
      generation.current++;
    };
  }, []);

  const p = settings;
  const request = useMemo(
    () => sectionRequest(entry.section, entry.name, p),
    [entry.section, entry.name, p],
  );
  const key = JSON.stringify(request);
  const current = prepared?.key === key;
  const problem = sectionProblem(p);
  const scalarError = Object.values(scalars).find((s) => s.error);
  const scalarPending = Object.values(scalars).some((s) => s.pending);
  const engineError = error?.key === key ? error : undefined;
  const blocked = !!problem || !!scalarError || scalarPending;

  // One error under its control: an entry Go cannot read, a required
  // value left empty, then Go's refusal of this request. A refusal of the
  // study's own section names the study.
  const label = (field?: string) => (field ? sectionLabel(field) : undefined);
  const shown = scalarError
    ? { label: scalarError.name, message: scalarError.error ?? "" }
    : problem
      ? { label: label(problem.field), message: problem.message }
      : engineError
        ? {
            label: label(engineError.field),
            message:
              engineError.field?.startsWith("source") &&
              !label(engineError.field)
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
    const start = performance.now();
    try {
      const { result, timings } = await client.sectionSolid(q);
      if (id !== jobId.current) return;
      setPrepared({
        key: k,
        solid: result,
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
  // The solid is prepared once on opening, so the print is there to see;
  // later edits wait for Prepare.
  useEffect(() => {
    if (!blocked) void prepare();
  }, []);
  const s = prepared?.solid;
  function save() {
    if (!s || !current) return;
    saveFile(
      new Blob([s.package as BlobPart], { type: "model/3mf" }),
      sectionFileName(entry.name, object, p, s.validated),
    );
  }
  const leave = (via: "keyboard" | "pointer") => onReturn(settings, via);

  // The facets in four inks taken in turn, the base in the neutral
  // incident ink, a plate apart from every facet's ink.
  const palette = plotPalette(theme.dark, theme.scheme);
  const axes = axisInks(theme.dark, theme.scheme);
  const inks = [palette.base, palette.derived, palette.third, axes[3]];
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
    const facets = s.section.facets;
    viewer.current.upload(s.vertices, s.triangles, s.parts, [
      ...Array.from({ length: facets }, (_, i) => rgb(inks[i % inks.length])),
      rgb(palette.incident),
    ]);
  }, [s, theme.dark, theme.scheme]);
  useEffect(() => {
    viewer.current?.draw(turn, rgb(palette.bg), true);
  });
  useEffect(() => {
    const redraw = () => viewer.current?.draw(turn, rgb(palette.bg), true);
    window.addEventListener("resize", redraw);
    return () => window.removeEventListener("resize", redraw);
  });

  // Markers sit over the drawing, projected as the viewer projects.
  const marks = useMemo(() => {
    if (!s || !canvas.current) return [];
    const v = s.vertices;
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < v.length; i += 3)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], v[i + k]);
        hi[k] = Math.max(hi[k], v[i + k]);
      }
    const c = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2);
    const radius = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2;
    const b = turnBasis(turn, true);
    const w = canvas.current.clientWidth,
      h = canvas.current.clientHeight,
      aspect = w / Math.max(1, h);
    const scale = (0.92 * turn.zoom) / radius;
    return s.markers.map((m) => {
      const q = [0, 1, 2].map((k) => m.at[k] - c[k]);
      const dot = (a: number[]) => a[0] * q[0] + a[1] * q[1] + a[2] * q[2];
      const x = (dot(b.right) * scale) / Math.max(aspect, 1),
        y = dot(b.up) * scale * Math.min(aspect, 1);
      return { ...m, x: ((x + 1) / 2) * 100, y: ((1 - y) / 2) * 100 };
    });
  }, [s, turn]);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef(0);
  const spread = () => {
    const [a, b] = [...pointers.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const zoomBy = (f: number) =>
    setTurn((t) => ({ ...t, zoom: Math.max(0.3, Math.min(12, t.zoom * f)) }));

  const update = (change: (p: SectionPhysical) => SectionPhysical) =>
    setSettings(change);
  // A length as a constant expression.
  const length = (
    field: string,
    value: number | undefined,
    apply: (s: SectionPhysical, v: number) => SectionPhysical,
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
  const names = (c: Configuration) => configurationName(object, c);

  return (
    <dialog
      ref={dialog}
      className="workspace garden paths surfaces"
      aria-labelledby="sections-title"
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
        title="A true section"
        titleId="sections-title"
      >
        <ShareLink
          notebook="4d"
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
                The study's plane cuts the four-dimensional solid in a convex
                solid, printed as it is: each facet is the plane's cut through
                one cell. The drawing is the solid the 3MF file holds, standing
                as it prints.
              </p>
              <p className="note garden-gestures">
                Drag to turn; scroll or pinch to zoom. Keys on the drawing:
                arrows, + / −, Home.
              </p>
              <section
                className="paths-controls"
                aria-labelledby="sections-solid-title"
              >
                <h3 id="sections-solid-title" className="garden-section">
                  The solid
                </h3>
                <Field
                  label="Section of"
                  help={sectionHelp.configuration(object)}
                >
                  <select
                    value={p.configuration}
                    onChange={(e) => {
                      const configuration = e.currentTarget
                        .value as Configuration;
                      update((s) => ({ ...s, configuration }));
                    }}
                  >
                    <option value="primal">The {names("primal")}</option>
                    <option value="dual">The {names("dual")}</option>
                  </select>
                </Field>
                {length(
                  "size",
                  p.size,
                  (s, v) => ({ ...s, size: v }),
                  sectionHelp.size,
                )}
                <h3 className="garden-section">On the bed</h3>
                <Field label="Orientation" help={sectionHelp.orientation}>
                  <select
                    value={p.orientation ?? "study"}
                    onChange={(e) => {
                      const auto = e.currentTarget.value === "auto";
                      update(({ orientation: _, ...s }) =>
                        auto ? { ...s, orientation: "auto" } : s,
                      );
                    }}
                  >
                    <option value="study">As the study: z up</option>
                    <option value="auto">
                      On the facet with the least overhang
                    </option>
                  </select>
                </Field>
                <CheckSetting
                  label="Stand on a disk base"
                  topic="the disk base"
                  checked={!!p.base}
                  onChange={(on) =>
                    update(({ base: _, ...s }) =>
                      on ? { ...s, base: { ...defaultSectionBase } } : s,
                    )
                  }
                  help={sectionHelp.base}
                />
                {p.base &&
                  paired([
                    baseField("thickness", sectionHelp.baseThickness),
                    baseField("sink", sectionHelp.sink),
                    baseField("margin", sectionHelp.margin),
                  ])}
                <Field label="Printer" help={sectionHelp.printer}>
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
                  Bed {readout(p.profile.envelope[0])} ×{" "}
                  {readout(p.profile.envelope[1])} ×{" "}
                  {readout(p.profile.envelope[2])} mm
                  {profileEdited(p.profile)
                    ? defaultProfile(p.profile.id)
                      ? "; values edited."
                      : "; values from the link."
                    : "."}
                </p>
                <details className="paths-profile">
                  <summary>Minimums the checks use</summary>
                  {paired(sectionMinimums.map(profileField))}
                  <p className="note">
                    The least width needs the larger of the minimum wall and the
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
                    ? "The file is the solid drawn and its base, each a part of one object, with the section's incidence; the slicer joins them."
                    : "The file is the solid drawn, standing as drawn, with its settings and the section's incidence."}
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
                      data-kind="section"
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
                    <svg
                      className="paths-marks"
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                      aria-hidden="true"
                    >
                      {marks.map((m, i) => (
                        <circle
                          key={i}
                          cx={m.x}
                          cy={m.y}
                          r={1.4}
                          className={`paths-mark ${m.kind}`}
                          style={{
                            stroke: palette.incident,
                          }}
                          vectorEffect="non-scaling-stroke"
                        />
                      ))}
                    </svg>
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
                  <div className="workspace-view-row">
                    {s && (
                      <ul className="paths-legend" aria-label="The solid">
                        <li>
                          <span
                            className="paths-swatch"
                            style={{ background: inks[0] }}
                          />
                          Its facets, one cell of the{" "}
                          {configurationName(
                            s.section.object,
                            s.section.configuration,
                          )}{" "}
                          each, in alternating inks
                        </li>
                        {s.bases.length > 0 && (
                          <li>
                            <span
                              className="paths-swatch"
                              style={{ background: palette.incident }}
                            />
                            Base · the slicer joins the solid sunk into it
                          </li>
                        )}
                        {s.markers.length > 0 && (
                          <li>
                            <span
                              className="paths-swatch paths-mark-swatch"
                              style={{ borderColor: palette.incident }}
                            />
                            Where a check fails
                          </li>
                        )}
                      </ul>
                    )}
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

function Report({
  solid: s,
  prepared,
  stale,
}: {
  solid: SectionSolid;
  prepared: Prepared;
  stale: boolean;
}) {
  const failing = s.checks.filter((c) => c.required && c.status !== "pass");
  const verdict = s.validated
    ? "Validated: every required check passes."
    : `Not validated: ${failing.map((c) => c.label.toLowerCase()).join(", ")}.`;
  const d = s.dimensions;
  const x = s.section;
  const name = configurationName(x.object, x.configuration);
  const corners = x.origins.filter(([a, b]) => a === b).length;
  const cells = new Set(x.facetCells.flat());
  const shared = x.facetCells.filter((c) => c.length > 1).length;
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
        {readout(d[0], 4)} × {readout(d[1], 4)} × {readout(d[2], 4)} mm, at{" "}
        {readout(s.scale, 4)} mm per unit of the study.{" "}
        {s.orientation.facet >= 0
          ? `It rests on facet ${count(s.orientation.facet + 1)}, from cell ${s.orientation.cells.map((c) => count(c + 1)).join(" and ")}; `
          : "It stands as the study holds it; "}
        {percent(s.orientation.share)} of its surface faces down past 45°.
        {s.bases.length
          ? ` On a disk ${readout(2 * s.bases[0].outer, 3)} mm across.`
          : ""}
      </p>
      <div className="note surfaces-facts" data-testid="section-provenance">
        <h4 className="paths-group">Where it comes from</h4>
        <p>
          The {name}'s section by w = {readout(x.level, 6)} after the 4D
          rotation: {count(x.vertices)} vertices, {count(x.edges)} edges and{" "}
          {plural(x.facets, "facet")}, V − E + F ={" "}
          {count(x.vertices - x.edges + x.facets)}.
        </p>
        <p>
          {corners === 0
            ? `Every vertex is where an edge of the ${name} crosses the plane.`
            : `${count(x.vertices - corners)} of its vertices are where the ${name}'s edges cross the plane, and ${count(corners)} ${corners === 1 ? "is a corner" : "are corners"} of the ${name} in it.`}
          Each facet is the plane's cut through one cell; {count(cells.size)} of
          its cells are cut
          {shared > 0
            ? `, and ${plural(shared, "facet")} ${shared === 1 ? "lies" : "lie"} in two`
            : ""}
          . The file holds this incidence.
        </p>
      </div>
      {(
        [
          [
            "The section",
            s.checks.filter((c) => c.required && sectionChecks.has(c.id)),
          ],
          [
            "Against the printer",
            s.checks.filter((c) => c.required && !sectionChecks.has(c.id)),
          ],
          ["Notes", s.checks.filter((c) => !c.required)],
        ] as const
      ).map(
        ([title, checks]) =>
          checks.length > 0 && (
            <div key={title}>
              <h4 className="paths-group">{title}</h4>
              <ul className="paths-checks" aria-label={title}>
                {checks.map((c) => (
                  <li key={c.id} data-status={c.status}>
                    <span className="paths-status">{statusText[c.status]}</span>
                    <span className="paths-check">
                      <strong>{c.label}</strong>: {c.detail}{" "}
                      <span className="paths-evidence-kind">
                        · {c.evidence}
                      </span>
                      {c.hint && c.status !== "pass" && (
                        <span className="paths-hint">{c.hint}</span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ),
      )}
      <details className="paths-work">
        <summary>Construction and work</summary>
        <p className="note paths-stats">
          {count(s.stats.triangles)} triangles in exact fans of the facets, and{" "}
          {count(s.stats.pairTests)} triangle pairs checked. Prepared in{" "}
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
