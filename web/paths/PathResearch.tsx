// #546 research preview: printable spatial paths through the real worker,
// shown only with ?research=546. It is evidence for the owner's go/no-go,
// not the P4.2 workshop: no link, no notebook entry. Each case is a full
// request from Go's corpus (physical.PathCorpus); a few fields can be
// edited. The drawing is the prepared solid's own triangles under the 3D
// notebook's turntable, which never reaches the request.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AppHeader } from "../AppHeader";
import { EngineClient } from "../engine-client";
import { saveFile } from "../export-image";
import { Field, FieldErrorContext } from "../Field";
import { defaultProfiles } from "../lace/physical";
import { count, mebibytes, readout } from "../number-format";
import { axisInks, plotPalette } from "../palette";
import { useQuietFocus } from "../quiet-focus";
import { initialView, viewBasis } from "../spatial/scene";
import { useTheme } from "../useTheme";
import type { CheckItem, PathCase, PathSolid, PathSolidRequest } from "./model";
import { createMeshViewer, type Turn } from "./viewer";
import "../garden/garden.css";
import "./paths.css";

const opening: Turn = { yaw: 0.5, pitch: 0.75, zoom: 1 };
const statusText: Record<CheckItem["status"], string> = {
  pass: "Pass",
  fail: "Fail",
  warn: "Note",
  unresolved: "Unresolved",
};
const rgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16) / 255,
  parseInt(hex.slice(3, 5), 16) / 255,
  parseInt(hex.slice(5, 7), 16) / 255,
];
// The control each refused request path is shown under.
const fieldLabels: Record<string, string> = {
  policy: "Construction",
  size: "Size (mm)",
  diameter: "Tube diameter (mm)",
  clearance: "Clearance (mm)",
  tolerance: "Path error (mm)",
  grid: "Grid step (mm, 0 automatic)",
  "base.thickness": "Base thickness (mm)",
  "base.sink": "Sink (mm)",
  "sources.0.spatial.p": "Windings p",
  "sources.0.spatial.q": "Windings q",
  "sources.0.weave.curves": "Fibers",
  "sources.0.weave.alpha": "Latitude α",
};
const clone = (q: PathSolidRequest): PathSolidRequest =>
  JSON.parse(JSON.stringify(q));

export function PathResearch({ onReturn }: { onReturn: () => void }) {
  const theme = useTheme();
  const dialog = useRef<HTMLDialogElement>(null);
  const quiet = useQuietFocus(dialog);
  const back = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewer = useRef<ReturnType<typeof createMeshViewer> | null>(null);
  const [cases, setCases] = useState<PathCase[]>([]);
  const [name, setName] = useState("trefoil");
  const [request, setRequest] = useState<PathSolidRequest | null>(null);
  const [prepared, setPrepared] = useState<{
    key: string;
    result: PathSolid;
    prepare: number;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{
    message: string;
    field?: string;
  } | null>(null);
  const [turn, setTurn] = useState<Turn>(opening);
  const [viewError, setViewError] = useState<string | null>(null);
  const job = useRef<EngineClient | null>(null);
  const serial = useRef(0);

  useLayoutEffect(() => {
    dialog.current?.showModal();
    quiet.onPointerDown();
    quiet.quiet();
    back.current?.focus();
    document.documentElement.classList.add("garden-open");
    return () => document.documentElement.classList.remove("garden-open");
  }, []);
  useEffect(() => {
    const c = new EngineClient();
    c.pathCorpus().then(
      (list) => {
        setCases(list);
        setRequest(clone(list.find((x) => x.name === "trefoil")!.request));
      },
      (e) => setError({ message: String(e.message) }),
    );
    return () => {
      c.dispose();
      job.current?.dispose();
    };
  }, []);

  // Every edit prepares again on a client of its own; the newer request
  // ends the older job's worker, and the older reply is never shown.
  const key = request ? JSON.stringify(request) : "";
  useEffect(() => {
    if (!request) return;
    const id = ++serial.current;
    // A newer request supersedes the last one's refusal.
    setError(null);
    const timer = setTimeout(() => {
      job.current?.dispose();
      const c = new EngineClient();
      job.current = c;
      setBusy(true);
      c.pathSolid(request).then(
        (r) => {
          if (id !== serial.current) return;
          setPrepared({
            key,
            result: r.result,
            prepare: r.timings?.prepare ?? NaN,
          });
          setError(null);
          setBusy(false);
        },
        (e) => {
          if (id !== serial.current) return;
          setError({ message: String(e.message), field: e.field });
          setBusy(false);
        },
      );
    }, 250);
    return () => clearTimeout(timer);
  }, [key]);

  const palette = plotPalette(theme.dark, theme.scheme);
  const axes = axisInks(theme.dark, theme.scheme);
  const inks = [
    palette.base,
    palette.derived,
    palette.third,
    palette.line,
    axes[3],
    axes[1],
  ];
  const result = prepared?.result;
  const current = !!prepared && prepared.key === key;
  // Waiting for the solid the controls ask for: until it arrives (or is
  // refused) the drawing is the previous one, marked busy.
  const pending = !!request && !error && !current;

  useEffect(() => {
    if (!canvas.current) return;
    try {
      viewer.current = createMeshViewer(canvas.current);
    } catch (e) {
      setViewError(String((e as Error).message));
    }
    return () => viewer.current?.dispose();
  }, []);
  useEffect(() => {
    if (result && viewer.current)
      viewer.current.upload(
        result.vertices,
        result.triangles,
        result.parts,
        inks.map(rgb),
      );
  }, [result, theme.dark, theme.scheme]);
  useEffect(() => {
    viewer.current?.draw(turn, rgb(palette.bg));
  });
  useEffect(() => {
    const redraw = () => viewer.current?.draw(turn, rgb(palette.bg));
    window.addEventListener("resize", redraw);
    return () => window.removeEventListener("resize", redraw);
  });

  // Markers sit over the drawing, projected as the viewer projects.
  const marks = useMemo(() => {
    if (!result || !canvas.current) return [];
    const v = result.vertices;
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < v.length; i += 3)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], v[i + k]);
        hi[k] = Math.max(hi[k], v[i + k]);
      }
    const c = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2);
    const radius = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2;
    const b = viewBasis({
      ...initialView,
      center: { x: 0, y: 0, z: 0 },
      radius: 1,
      ...turn,
    });
    const w = canvas.current.clientWidth,
      h = canvas.current.clientHeight,
      aspect = w / Math.max(1, h);
    const s = (0.92 * turn.zoom) / radius;
    return result.markers.map((m) => {
      const p = [0, 1, 2].map((k) => m.at[k] - c[k]);
      const dot = (a: number[]) => a[0] * p[0] + a[1] * p[1] + a[2] * p[2];
      const x = (dot(b.right) * s) / Math.max(aspect, 1),
        y = dot(b.up) * s * Math.min(aspect, 1);
      return { ...m, x: ((x + 1) / 2) * 100, y: ((1 - y) / 2) * 100 };
    });
  }, [result, turn]);

  const choose = (next: string) => {
    setName(next);
    const c = cases.find((x) => x.name === next);
    if (c) setRequest(clone(c.request));
    setTurn(opening);
  };
  const edit = (f: (q: PathSolidRequest) => void) =>
    setRequest((q) => {
      if (!q) return q;
      const n = clone(q);
      f(n);
      return n;
    });
  const number = (
    label: string,
    value: number | undefined,
    set: (q: PathSolidRequest, v: number) => void,
    field: string,
    props: { min?: number; max?: number; step?: number | "any" } = {},
  ) => (
    <Field label={label}>
      <input
        type="number"
        inputMode="decimal"
        step={props.step ?? "any"}
        min={props.min}
        max={props.max}
        defaultValue={value}
        key={`${name}-${field}`}
        onChange={(e) => {
          const v = e.currentTarget.valueAsNumber;
          if (Number.isFinite(v)) edit((q) => set(q, v));
        }}
      />
    </Field>
  );

  const chosen = cases.find((c) => c.name === name);
  const source = request?.sources[0];
  const twoCurves = request?.sources.length === 2;
  const failing =
    result?.checks.filter((c) => c.required && c.status !== "pass") ?? [];
  const save = () => {
    if (!result) return;
    saveFile(
      new Blob([result.package as BlobPart], { type: "model/3mf" }),
      `${name}-${result.policy}.3mf`,
    );
  };

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const spread = () => {
    const [a, b] = [...pointers.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const pinch = useRef(0);

  return (
    <dialog
      ref={dialog}
      className="garden paths"
      aria-labelledby="paths-title"
      onCancel={(e) => {
        e.preventDefault();
        onReturn();
      }}
      onPointerDown={quiet.onPointerDown}
      onKeyDownCapture={quiet.onKeyDownCapture}
    >
      <AppHeader theme={theme} appearance={false}>
        <button ref={back} onClick={onReturn}>
          Return to study
        </button>
      </AppHeader>
      <div className="garden-content">
        <div className="garden-heading">
          <p className="eyebrow">
            Research preview · printable spatial paths · #546
          </p>
          <h2 id="paths-title">Knots and linked rings as solids</h2>
          <p>
            Each curve becomes a tube of the chosen diameter: every point within
            half the diameter of its centerline. The drawing is the solid's own
            triangles, each separate piece in its own ink.
          </p>
        </div>
        <div className="garden-layout">
          <main>
            <div className="garden-view paths-view" aria-busy={pending || busy}>
              <div className="paths-frame">
                <canvas
                  ref={canvas}
                  className="paths-canvas"
                  role="img"
                  aria-label="The prepared solid"
                  tabIndex={0}
                  style={{ touchAction: "none" }}
                  onPointerDown={(e) => {
                    pointers.current.set(e.pointerId, {
                      x: e.clientX,
                      y: e.clientY,
                    });
                    e.currentTarget.setPointerCapture(e.pointerId);
                    if (pointers.current.size === 2) pinch.current = spread();
                  }}
                  onPointerMove={(e) => {
                    const was = pointers.current.get(e.pointerId);
                    if (!was) return;
                    const now = { x: e.clientX, y: e.clientY };
                    pointers.current.set(e.pointerId, now);
                    if (pointers.current.size === 2) {
                      const d = spread();
                      if (pinch.current > 0)
                        setTurn((t) => ({
                          ...t,
                          zoom: Math.max(
                            0.3,
                            Math.min(12, (t.zoom * d) / pinch.current),
                          ),
                        }));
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
                  onWheel={(e) =>
                    setTurn((t) => ({
                      ...t,
                      zoom: Math.max(
                        0.3,
                        Math.min(12, t.zoom * Math.exp(-e.deltaY * 0.0015)),
                      ),
                    }))
                  }
                  onKeyDown={(e) => {
                    const step = 0.1;
                    const map: Record<string, Partial<Turn>> = {
                      ArrowLeft: { yaw: turn.yaw + step },
                      ArrowRight: { yaw: turn.yaw - step },
                      ArrowUp: { pitch: Math.min(1.55, turn.pitch + step) },
                      ArrowDown: { pitch: Math.max(-1.55, turn.pitch - step) },
                      Home: opening,
                    };
                    if (map[e.key]) {
                      e.preventDefault();
                      setTurn((t) => ({ ...t, ...map[e.key] }));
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
                      vectorEffect="non-scaling-stroke"
                    />
                  ))}
                </svg>
              </div>
              {(!result || viewError) && (
                <p className="garden-placeholder" role="status">
                  {viewError ?? error?.message ?? "Preparing the solid…"}
                </p>
              )}
            </div>
            <p className="note garden-gestures">
              Drag to turn; scroll or pinch to zoom. Keys on the drawing:
              arrows, Home.{" "}
              <button
                type="button"
                className="text-button"
                onClick={() => setTurn(opening)}
              >
                Reset view
              </button>
            </p>
            {result && (
              <ul className="paths-legend">
                {result.components.map((c, i) => (
                  <li key={i}>
                    <span
                      className="paths-swatch"
                      style={{ background: inks[i % inks.length] }}
                    />
                    {!c.base && `Piece ${i + 1}`}
                    {c.members.length > 0 &&
                      ` · curve${c.members.length > 1 ? "s" : ""} ${c.members.map((m) => m + 1).join(", ")}`}
                    {c.base && "Base · the slicer joins the tubes sunk into it"}
                  </li>
                ))}
                {result.markers.length > 0 && (
                  <li>
                    <span className="paths-swatch paths-mark-swatch" /> Places a
                    check failed or noted
                  </li>
                )}
              </ul>
            )}
          </main>
          <aside>
            <FieldErrorContext.Provider
              value={{
                label: fieldLabels[error?.field ?? ""],
                message: error?.message ?? "",
                claim: () => {},
                touch: () => {},
              }}
            >
              <h3 className="garden-section">Source</h3>
              <Field label="Case">
                <select
                  value={name}
                  onChange={(e) => choose(e.currentTarget.value)}
                >
                  {cases
                    .filter((c) => !c.fixture)
                    .map((c) => (
                      <option key={c.name} value={c.name}>
                        {c.label}
                      </option>
                    ))}
                  <optgroup label="Test fixtures (not for the garden)">
                    {cases
                      .filter((c) => c.fixture)
                      .map((c) => (
                        <option key={c.name} value={c.name}>
                          {c.label}
                        </option>
                      ))}
                  </optgroup>
                </select>
              </Field>
              {chosen && <p className="note">{chosen.detail}</p>}
              {source?.kind === "spatial" &&
                source.spatial?.format === "torus" && (
                  <div className="pair">
                    {number(
                      "Windings p",
                      source.spatial.p as number,
                      (q, v) => (q.sources[0].spatial!.p = Math.round(v)),
                      "sources.0.spatial.p",
                      { min: 1, max: 8, step: 1 },
                    )}
                    {number(
                      "Windings q",
                      source.spatial.q as number,
                      (q, v) => (q.sources[0].spatial!.q = Math.round(v)),
                      "sources.0.spatial.q",
                      { min: 1, max: 9, step: 1 },
                    )}
                  </div>
                )}
              {source?.kind === "weave" && (
                <div className="pair">
                  {number(
                    "Fibers",
                    source.weave?.curves,
                    (q, v) => (q.sources[0].weave!.curves = Math.round(v)),
                    "sources.0.weave.curves",
                    { min: 1, max: 16, step: 1 },
                  )}
                  {number(
                    "Latitude α",
                    source.weave?.weave?.alpha,
                    (q, v) => {
                      const w = q.sources[0].weave!.weave!;
                      w.alpha = w.alphaFrom = w.alphaTo = v;
                    },
                    "sources.0.weave.alpha",
                    { min: 0, max: 1.5708 },
                  )}
                </div>
              )}
              {twoCurves && (
                <label className="check">
                  <input
                    type="checkbox"
                    checked={!!request?.joints?.length}
                    onChange={(e) => {
                      const on = e.currentTarget.checked;
                      edit((q) => (q.joints = on ? [[0, 1]] : undefined));
                    }}
                  />
                  The two curves are meant to meet (a joint)
                </label>
              )}
              <h3 className="garden-section">Solid</h3>
              <Field label="Construction">
                <select
                  value={request?.policy ?? "union"}
                  onChange={(e) => {
                    const policy = e.currentTarget
                      .value as PathSolidRequest["policy"];
                    edit((q) => (q.policy = policy));
                  }}
                >
                  <option value="auto">
                    Automatic: swept tubes, the union where curves join
                  </option>
                  <option value="union">
                    Union field (marching tetrahedra)
                  </option>
                  <option value="sweep">
                    Swept tube (rotation-minimizing frame)
                  </option>
                </select>
              </Field>
              <div className="pair">
                {number(
                  "Size (mm)",
                  request?.size,
                  (q, v) => (q.size = v),
                  "size",
                  { min: 10, max: 300 },
                )}
                {number(
                  "Tube diameter (mm)",
                  request?.diameter,
                  (q, v) => (q.diameter = v),
                  "diameter",
                  { min: 0.4, max: 20 },
                )}
              </div>
              <div className="pair">
                {number(
                  "Clearance (mm)",
                  request?.clearance,
                  (q, v) => (q.clearance = v),
                  "clearance",
                  { min: 0.1, max: 20 },
                )}
                {number(
                  "Path error (mm)",
                  request?.tolerance,
                  (q, v) => (q.tolerance = v),
                  "tolerance",
                  { min: 0.002, max: 0.5 },
                )}
              </div>
              {request?.policy !== "sweep" &&
                number(
                  "Grid step (mm, 0 automatic)",
                  request?.grid ?? 0,
                  (q, v) => (q.grid = v > 0 ? v : undefined),
                  "grid",
                  { min: 0, max: 2 },
                )}
              <label className="check">
                <input
                  type="checkbox"
                  checked={!!request?.base}
                  onChange={(e) => {
                    const on = e.currentTarget.checked;
                    edit(
                      (q) =>
                        (q.base = on
                          ? {
                              thickness: 3,
                              sink: q.diameter / 4,
                              margin: 4,
                            }
                          : undefined),
                    );
                  }}
                />
                Stand on a disk base
              </label>
              {request?.base && (
                <div className="pair">
                  {number(
                    "Base thickness (mm)",
                    request.base.thickness,
                    (q, v) => (q.base!.thickness = v),
                    "base.thickness",
                    { min: 0.4, max: 20 },
                  )}
                  {number(
                    "Sink (mm)",
                    request.base.sink,
                    (q, v) => (q.base!.sink = v),
                    "base.sink",
                    { min: 0, max: 20 },
                  )}
                </div>
              )}
              <Field label="Printer profile">
                <select
                  value={request?.profile.id}
                  onChange={(e) => {
                    const id = e.currentTarget.value;
                    edit(
                      (q) =>
                        (q.profile = defaultProfiles.find((p) => p.id === id)!),
                    );
                  }}
                >
                  {defaultProfiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </Field>
              {error && result && !fieldLabels[error.field ?? ""] && (
                <div className="study-error" role="alert">
                  {error.message}
                </div>
              )}
              <div className="paths-save">
                <button onClick={save} disabled={!result}>
                  Save 3MF
                </button>
                <p className="note">
                  Saves exactly the solid drawn, with its own settings
                  {result && !result.validated ? ", marked not validated" : ""}.
                  Orientation and supports are the slicer's.
                </p>
              </div>
            </FieldErrorContext.Provider>
            {result && (
              <section className="paths-evidence" aria-label="Checks">
                <p
                  className={`paths-verdict ${result.validated ? "ok" : "not"}`}
                  role="status"
                >
                  {pending
                    ? "Preparing · showing the previous solid · "
                    : current
                      ? ""
                      : "Showing the last solid prepared · "}
                  {result.validated
                    ? "Validated: every required check passes."
                    : `Not validated: ${failing.map((c) => c.label.toLowerCase()).join(", ")}.`}
                </p>
                <ul className="paths-checks">
                  {result.checks.map((c) => (
                    <li key={c.id} data-status={c.status}>
                      <span className="paths-status">
                        {statusText[c.status]}
                      </span>
                      <span className="paths-check">
                        <strong>{c.label}</strong>
                        {c.required ? "" : " (advisory)"}: {c.detail}{" "}
                        <span className="paths-evidence-kind">
                          · {c.evidence}
                        </span>
                        {c.hint && <span className="paths-hint">{c.hint}</span>}
                      </span>
                    </li>
                  ))}
                </ul>
                <h3 className="garden-section">Curves</h3>
                <ul className="paths-members">
                  {result.members.map((m, i) => (
                    <li key={i}>
                      <strong>Curve {i + 1}</strong> ·{" "}
                      {m.closed ? "closed" : "open, capped"} ·{" "}
                      {readout(m.length, 4)} mm · {count(m.samples)} samples ·
                      path error {readout(m.error, 2)} mm ({m.evidence}) ·{" "}
                      {m.minRadius > 0
                        ? `tightest bend ${readout(m.minRadius, 3)} mm`
                        : "straight"}
                      <span className="paths-provenance">{m.id}</span>
                    </li>
                  ))}
                </ul>
                {result.excluded.length > 0 && (
                  <p className="note">
                    Left out, clipped by the projection window:{" "}
                    {result.excluded.join(", ")}.
                  </p>
                )}
                <h3 className="garden-section">Work</h3>
                <p className="note paths-stats">
                  {count(result.stats.triangles)} triangles ·{" "}
                  {[
                    result.sides > 0 && `swept with ${result.sides} sides`,
                    result.grid > 0 &&
                      `union grid step ${readout(result.grid, 3)} mm · ${count(result.stats.nodes)} field nodes · ${count(result.stats.evaluations)} capsule evaluations`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}{" "}
                  · {count(result.stats.candidates)} centerline pairs ·{" "}
                  {count(result.stats.pairTests)} triangle pairs ·{" "}
                  {count(result.stats.gapTests)} gap pairs · package{" "}
                  {mebibytes(result.stats.packageBytes)} · worker{" "}
                  {readout(prepared!.prepare / 1000, 3)} s (build{" "}
                  {readout(result.stats.phases.Build / 1000, 3)} s, checks{" "}
                  {readout(result.stats.phases.Validate / 1000, 3)} s) · Go
                  memory {mebibytes(result.stats.memory)}
                </p>
              </section>
            )}
          </aside>
        </div>
      </div>
    </dialog>
  );
}
