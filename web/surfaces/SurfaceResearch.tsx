// #548 research preview: printable surfaces through the real worker, shown
// only with ?research=548. It is evidence for the owner's go/no-go, not the
// P4.4 workshop: no link, nothing saved with a study. Each case is a full
// request from Go's corpus (physical.SurfaceCorpus), or the 3D study the
// preview was opened from; a few fields can be edited. The drawing is the
// prepared solid's own triangles under the 3D notebook's turntable, which
// never reaches the request.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { EngineClient } from "../engine-client";
import { saveFile } from "../export-image";
import { Field, FieldErrorContext } from "../Field";
import { defaultProfiles } from "../lace/physical";
import { count, mebibytes, readout } from "../number-format";
import { axisInks, plotPalette } from "../palette";
import { createMeshViewer, type Turn } from "../paths/viewer";
import { useQuietFocus } from "../quiet-focus";
import {
  ScalarInput,
  ScalarStatus,
  type ScalarDraft,
  type ScalarState,
} from "../ScalarInput";
import { initialView, viewBasis } from "../spatial/scene";
import { useTheme } from "../useTheme";
import { WorkspaceHeader, useWorkspaceViewport } from "../Workspace";
import {
  defaultBase,
  patchShape,
  surfaceLabels,
  type CheckItem,
  type SurfaceCase,
  type SurfaceSolid,
  type SurfaceSolidRequest,
  type SurfaceSource,
} from "./model";
import "../garden/garden.css";
import "../paths/paths.css";
import "./surfaces.css";

const opening: Turn = { yaw: 0.6, pitch: 0.55, zoom: 1 };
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
const clone = <T,>(q: T): T => JSON.parse(JSON.stringify(q));
const studyCase = "study";

// The 3D study the preview opened from, as a case of its own.
export type SurfaceStudy = { name: string; source: SurfaceSource };

export function SurfaceResearch({
  study,
  onReturn,
}: {
  study?: SurfaceStudy;
  onReturn: () => void;
}) {
  const theme = useTheme();
  const dialog = useRef<HTMLDialogElement>(null);
  const quiet = useQuietFocus(dialog);
  const back = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewer = useRef<ReturnType<typeof createMeshViewer> | null>(null);
  const [cases, setCases] = useState<SurfaceCase[]>([]);
  const [name, setName] = useState(study ? studyCase : "helicoid");
  const [request, setRequest] = useState<SurfaceSolidRequest | null>(null);
  const [prepared, setPrepared] = useState<{
    key: string;
    result: SurfaceSolid;
    prepare: number;
  } | null>(null);
  const [error, setError] = useState<{
    message: string;
    field?: string;
    key: string;
  } | null>(null);
  const [turn, setTurn] = useState<Turn>(opening);
  const [viewError, setViewError] = useState<string | null>(null);
  const job = useRef<EngineClient | null>(null);
  const serial = useRef(0);
  const retained = useRef(new Map<string, ScalarDraft>());
  const [, setScalars] = useState<Record<string, ScalarState>>({});
  const scalarClient = useRef<EngineClient | null>(null),
    generation = useRef(0);
  const scalarStatus = useMemo(
    () => ({
      client: scalarClient,
      generation,
      track: () => {},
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
    dialog.current?.showModal();
    quiet.onPointerDown();
    quiet.quiet();
    back.current?.focus();
  }, []);
  // A study's case: the corpus's helicoid settings over its source.
  const fromStudy = (list: SurfaceCase[]): SurfaceSolidRequest | null => {
    if (!study) return null;
    const base = clone(
      list.find((c) =>
        study.source.kind === "patch"
          ? c.name === "helicoid"
          : c.name === "double-torus",
      )!.request,
    );
    return {
      ...base,
      source: { ...clone(study.source), name: study.name },
      tolerance: study.source.kind === "implicit" ? 0.15 : base.tolerance,
    };
  };
  useEffect(() => {
    scalarClient.current = new EngineClient();
    const c = new EngineClient();
    c.surfaceCorpus().then(
      (list) => {
        setCases(list);
        setRequest(
          fromStudy(list) ??
            clone(list.find((x) => x.name === "helicoid")!.request),
        );
      },
      (e) => setError({ message: String(e.message), key: "" }),
    );
    return () => {
      c.dispose();
      job.current?.dispose();
      scalarClient.current?.dispose();
      generation.current++;
    };
  }, []);

  // Every edit prepares again on a client of its own; the newer request
  // ends the older job's worker, and the older reply is never shown.
  const key = request ? JSON.stringify(request) : "";
  useEffect(() => {
    if (!request) return;
    const id = ++serial.current;
    const timer = setTimeout(() => {
      job.current?.dispose();
      const c = new EngineClient();
      job.current = c;
      c.surfaceSolid(request).then(
        (r) => {
          if (id !== serial.current) return;
          setPrepared({
            key,
            result: r.result,
            prepare: r.timings?.prepare ?? NaN,
          });
          setError(null);
        },
        (e) => {
          if (id !== serial.current) return;
          setError({ message: String(e.message), field: e.field, key });
        },
      );
    }, 250);
    return () => clearTimeout(timer);
  }, [key]);

  const palette = plotPalette(theme.dark, theme.scheme);
  const axes = axisInks(theme.dark, theme.scheme);
  const inks = [palette.base, palette.derived, palette.third, axes[3]];
  const result = prepared?.result;
  const current = !!prepared && prepared.key === key;
  const refused = !!error && error.key === key;
  const pending = !!request && !current && !refused;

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
    viewer.current?.draw(turn, rgb(palette.bg), true);
  });
  useEffect(() => {
    const redraw = () => viewer.current?.draw(turn, rgb(palette.bg), true);
    window.addEventListener("resize", redraw);
    return () => window.removeEventListener("resize", redraw);
  });

  // Markers sit over the drawing, projected as the viewer projects (z up).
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
    const b0 = viewBasis({
      ...initialView,
      center: { x: 0, y: 0, z: 0 },
      radius: 1,
      yaw: turn.yaw,
      pitch: turn.pitch,
      zoom: 1,
    });
    const up = (w: number[]) => [w[0], -w[2], w[1]];
    const b = { right: up(b0.right), up: up(b0.up) };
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
    const q = next === studyCase ? fromStudy(cases) : c && clone(c.request);
    if (q) setRequest(q);
    retained.current.clear();
    generation.current++;
    setTurn(opening);
  };
  const edit = (f: (q: SurfaceSolidRequest) => void) =>
    setRequest((q) => {
      if (!q) return q;
      const n = clone(q);
      f(n);
      return n;
    });
  const scalar = (
    label: string,
    value: number | undefined,
    set: (q: SurfaceSolidRequest, v: number) => void,
  ) => (
    <Field label={label} key={`${name}-${label}`}>
      <ScalarInput
        name={label}
        value={value ?? NaN}
        retained={retained.current}
        onChange={(v) => {
          if (Number.isFinite(v)) edit((q) => set(q, v));
        }}
      />
    </Field>
  );

  const chosen = cases.find((c) => c.name === name);
  const patch = request?.source.patch;
  const level = request?.source.implicit;
  const shape = patch ? patchShape[patch.kind] : {};
  const labels: Record<string, string> = {
    ...surfaceLabels,
    ...(shape.a && { "source.patch.a": shape.a }),
    ...(shape.b && { "source.patch.b": shape.b }),
    ...(shape.c && { "source.patch.c": shape.c }),
  };
  const failing =
    result?.checks.filter((c) => c.required && c.status !== "pass") ?? [];
  const save = () => {
    if (!result) return;
    saveFile(
      new Blob([result.package as BlobPart], { type: "model/3mf" }),
      `${name}-${result.treatment}.3mf`,
    );
  };
  const target = error
    ? {
        label: labels[error.field ?? ""],
        message: error.message,
        claim: () => {},
        touch: () => {},
      }
    : null;

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const spread = () => {
    const [a, b] = [...pointers.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const pinch = useRef(0);
  const zoomBy = (f: number) =>
    setTurn((t) => ({ ...t, zoom: Math.max(0.3, Math.min(12, t.zoom * f)) }));
  const d = result?.dimensions;

  return (
    <dialog
      ref={dialog}
      className="workspace garden paths surfaces"
      aria-labelledby="surfaces-title"
      onCancel={(e) => {
        e.preventDefault();
        onReturn();
      }}
      onPointerDown={quiet.onPointerDown}
      onKeyDownCapture={quiet.onKeyDownCapture}
    >
      <WorkspaceHeader
        back={
          <button ref={back} onClick={onReturn}>
            Return to study
          </button>
        }
        eyebrow={<>Research preview · printable surfaces · #548</>}
        title="Sheets and closed surfaces as solids"
        titleId="surfaces-title"
      >
        <button onClick={save} disabled={!result || !current}>
          Save 3MF
        </button>
      </WorkspaceHeader>
      <ScalarStatus.Provider value={scalarStatus}>
        <FieldErrorContext.Provider value={target}>
          <div className="workspace-body">
            <aside className="workspace-panel">
              <p className="garden-intro">
                A closed surface prints as the solid it encloses or as a sealed
                shell; an open sheet as a band of even thickness, its rims the
                band's own edge. The drawing is the solid the 3MF file holds.
              </p>
              <p className="note garden-gestures">
                Drag to turn; scroll or pinch to zoom. Keys on the drawing:
                arrows, + / −, Home.
              </p>
              <h3 className="garden-section">Source</h3>
              <Field label="Case">
                <select
                  value={name}
                  onChange={(e) => choose(e.currentTarget.value)}
                >
                  {study && (
                    <option value={studyCase}>This study · {study.name}</option>
                  )}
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
              {name === studyCase ? (
                <p className="note">
                  The study's{" "}
                  {request?.source.kind === "patch" ? "patch" : "level set"},
                  frozen as it was opened.
                </p>
              ) : (
                chosen && <p className="note">{chosen.detail}</p>
              )}
              {patch && (
                <>
                  <div className="pair">
                    {shape.a &&
                      scalar(shape.a, patch.a, (q, v) => {
                        q.source.patch!.a = v;
                      })}
                    {shape.b &&
                      scalar(shape.b, patch.b, (q, v) => {
                        q.source.patch!.b = v;
                      })}
                  </div>
                  <div className="pair">
                    {scalar("u from", patch.uMin, (q, v) => {
                      q.source.patch!.uMin = v;
                    })}
                    {scalar("u to", patch.uMax, (q, v) => {
                      q.source.patch!.uMax = v;
                    })}
                  </div>
                  <div className="pair">
                    {scalar("v from", patch.vMin, (q, v) => {
                      q.source.patch!.vMin = v;
                    })}
                    {scalar("v to", patch.vMax, (q, v) => {
                      q.source.patch!.vMax = v;
                    })}
                  </div>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={patch.reverse}
                      onChange={(e) => {
                        const on = e.currentTarget.checked;
                        edit((q) => (q.source.patch!.reverse = on));
                      }}
                    />
                    Reverse the normal
                  </label>
                </>
              )}
              {level && (
                <>
                  <p className="note surfaces-formula">F = {level.f}</p>
                  <div className="pair">
                    {scalar("Level c", level.level, (q, v) => {
                      q.source.implicit!.level = v;
                    })}
                    {scalar("Shape a", level.a, (q, v) => {
                      q.source.implicit!.a = v;
                    })}
                  </div>
                  <Field label="Cells">
                    <input
                      type="number"
                      min={4}
                      max={128}
                      step={1}
                      key={`${name}-cells`}
                      defaultValue={level.cells}
                      onChange={(e) => {
                        const v = e.currentTarget.valueAsNumber;
                        if (Number.isFinite(v))
                          edit(
                            (q) => (q.source.implicit!.cells = Math.round(v)),
                          );
                      }}
                    />
                  </Field>
                </>
              )}
              <h3 className="garden-section">Solid</h3>
              <Field label="Treatment">
                <select
                  value={
                    request?.treatment === "shell"
                      ? (request.side ?? "symmetric")
                      : "solid"
                  }
                  onChange={(e) => {
                    const v = e.currentTarget.value;
                    edit((q) => {
                      if (v === "solid") {
                        q.treatment = "solid";
                        delete q.side;
                        delete q.thickness;
                      } else {
                        q.treatment = "shell";
                        q.side = v as SurfaceSolidRequest["side"];
                        q.thickness ??= 2;
                      }
                    });
                  }}
                >
                  <option value="solid">
                    Solid: fill what a closed surface encloses
                  </option>
                  <option value="symmetric">
                    Shell, centered on the surface
                  </option>
                  <option value="outward">Shell, outward</option>
                  <option value="inward">Shell, inward</option>
                </select>
              </Field>
              <div className="pair">
                {scalar("Size (mm)", request?.size, (q, v) => {
                  q.size = v;
                })}
                {request?.treatment === "shell" &&
                  scalar("Wall thickness (mm)", request.thickness, (q, v) => {
                    q.thickness = v;
                  })}
              </div>
              {scalar("Tolerance (mm)", request?.tolerance, (q, v) => {
                q.tolerance = v;
              })}
              <h3 className="garden-section">On the bed</h3>
              <Field label="Orientation">
                <select
                  value={request?.orientation ?? "study"}
                  onChange={(e) => {
                    const v = e.currentTarget.value as "study" | "auto";
                    edit((q) => {
                      if (v === "auto") q.orientation = "auto";
                      else delete q.orientation;
                    });
                  }}
                >
                  <option value="study">As the study: z up</option>
                  <option value="auto">Automatic: the least overhang</option>
                </select>
              </Field>
              <Field label="Base">
                <select
                  value={request?.base?.kind ?? "none"}
                  onChange={(e) => {
                    const v = e.currentTarget.value;
                    edit((q) => {
                      if (v === "none") delete q.base;
                      else
                        q.base = {
                          ...(q.base ?? defaultBase),
                          kind: v as "disk" | "ring",
                        };
                    });
                  }}
                >
                  <option value="none">
                    None: the solid stands on the bed
                  </option>
                  <option value="disk">
                    A disk under each place it touches
                  </option>
                  <option value="ring">
                    A ring under a rim, a disk elsewhere
                  </option>
                </select>
              </Field>
              {request?.base && (
                <>
                  <div className="pair">
                    {scalar(
                      "Base thickness (mm)",
                      request.base.thickness,
                      (q, v) => {
                        q.base!.thickness = v;
                      },
                    )}
                    {scalar(
                      "Sink into the base (mm)",
                      request.base.sink,
                      (q, v) => {
                        q.base!.sink = v;
                      },
                    )}
                  </div>
                  {scalar("Base margin (mm)", request.base.margin, (q, v) => {
                    q.base!.margin = v;
                  })}
                </>
              )}
              <Field label="Printer profile">
                <select
                  value={request?.profile.id}
                  onChange={(e) => {
                    const id = e.currentTarget.value;
                    edit(
                      (q) =>
                        (q.profile = clone(
                          defaultProfiles.find((p) => p.id === id)!,
                        )),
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
              {refused && !labels[error!.field ?? ""] && (
                <div className="study-error" role="alert">
                  {error!.message}
                </div>
              )}
              {result && (
                <section className="paths-evidence" aria-label="Checks">
                  <p
                    className={`paths-verdict ${result.validated ? "ok" : "not"}`}
                    role="status"
                  >
                    {pending
                      ? "Preparing · showing the previous solid · "
                      : refused
                        ? "Refused · showing the last solid prepared · "
                        : ""}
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
                          {c.hint && (
                            <span className="paths-hint">{c.hint}</span>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <h3 className="garden-section">The solid</h3>
                  <p className="note surfaces-facts">
                    {d &&
                      `${readout(d[0], 4)} × ${readout(d[1], 4)} × ${readout(d[2], 4)} mm · `}
                    {result.source.kind === "patch"
                      ? `${result.source.closed ? "closed" : "open"} patch` +
                        (result.source.seams.length
                          ? `, ${result.source.seams.join(" and ")} seam welded`
                          : "") +
                        (result.source.poles
                          ? `, ${result.source.poles} pole${result.source.poles > 1 ? "s" : ""}`
                          : "") +
                        ` · print grid ${result.source.grid[0]} × ${result.source.grid[1]}`
                      : `level set: ${result.source.components
                          .map((c) => `genus ${c.genus}`)
                          .join(", ")}`}
                    {result.treatment === "shell" &&
                      ` · band ${readout(result.band[0], 3)} to ${readout(result.band[1], 3)} mm along the normal`}
                    {result.voids > 0 &&
                      ` · ${result.voids} sealed void${result.voids > 1 ? "s" : ""}`}
                    {` · volume ${count(Math.round(result.volume.mesh))} mm³`}
                    {` · overhang ${count(Math.round(result.orientation.overhang))} mm² (${readout(100 * result.orientation.share, 2)}% of the surface)`}
                    {result.bases.length > 0 &&
                      ` · ${result.bases.length} base${result.bases.length > 1 ? "s" : ""}: ${result.bases
                        .map((b) =>
                          b.kind === "ring"
                            ? `ring ${readout(2 * b.inner, 3)}–${readout(2 * b.outer, 3)} mm across`
                            : `disk ${readout(2 * b.outer, 3)} mm across`,
                        )
                        .join(", ")}`}
                  </p>
                  <details className="paths-work">
                    <summary>Work</summary>
                    <p className="note paths-stats">
                      {count(result.stats.triangles)} triangles ·{" "}
                      {count(result.stats.samples)} samples ·{" "}
                      {count(result.stats.evaluations)} evaluations ·{" "}
                      {count(result.stats.pairTests)} triangle pairs ·{" "}
                      {count(result.stats.rayTests)} ray tests · package{" "}
                      {mebibytes(result.stats.packageBytes)} · worker{" "}
                      {readout(prepared!.prepare / 1000, 3)} s (source and build{" "}
                      {readout(
                        (result.stats.phases.Source +
                          result.stats.phases.Build) /
                          1000,
                        3,
                      )}{" "}
                      s, mesh check{" "}
                      {readout(result.stats.phases.Validate / 1000, 3)} s, rays{" "}
                      {readout(result.stats.phases.Measure / 1000, 3)} s) · Go
                      memory {mebibytes(result.stats.memory)}
                    </p>
                  </details>
                </section>
              )}
            </aside>
            <section className="workspace-stage" aria-label="The solid">
              <div className="workspace-figure">
                <div
                  className="garden-view workspace-view paths-view"
                  aria-busy={pending}
                >
                  <div className="paths-frame">
                    <canvas
                      ref={canvas}
                      className="paths-canvas"
                      role="img"
                      data-triangles={result?.stats.triangles}
                      data-stale={(!!result && !current) || undefined}
                      aria-label={
                        !result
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
                            stroke:
                              m.kind === "offset"
                                ? palette.probe
                                : palette.incident,
                          }}
                          vectorEffect="non-scaling-stroke"
                        />
                      ))}
                    </svg>
                    {(!result || viewError) && (
                      <p className="garden-placeholder">
                        {viewError ??
                          (refused ? error!.message : "Preparing the solid…")}
                      </p>
                    )}
                  </div>
                </div>
                <div className="workspace-notes">
                  <div className="workspace-view-row">
                    {result && (
                      <ul className="paths-legend" aria-label="Pieces">
                        <li>
                          <span
                            className="paths-swatch"
                            style={{ background: inks[0] }}
                          />
                          {result.mesh.components - result.voids > 1
                            ? "Separate pieces in alternating inks"
                            : "The solid"}
                        </li>
                        {result.bases.length > 0 && (
                          <li>
                            <span
                              className="paths-swatch"
                              style={{
                                background:
                                  inks[result.mesh.components % inks.length],
                              }}
                            />
                            {result.bases.length > 1 ? "Bases" : "Base"} · the
                            slicer joins the solid sunk into{" "}
                            {result.bases.length > 1 ? "them" : "it"}
                          </li>
                        )}
                        {result.voids > 0 && (
                          <li>
                            <span
                              className="paths-swatch"
                              style={{ background: inks[1] }}
                            />
                            The sealed void's wall, seen where cut away
                          </li>
                        )}
                        {result.markers.length > 0 && (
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
