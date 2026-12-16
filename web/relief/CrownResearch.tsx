// The climbing relief's research preview (#767), behind ?research=767
// only: the solid the real worker prepares, under a low light that can be
// moved around it, one normal's climb against the surface that stands
// there, and the cases that decide what a height means. Not a feature:
// nothing here is linked from the app, saved in a study link or offered in
// the gallery.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { EngineClient, EngineError } from "../engine-client";
import { saveFile } from "../export-image";
import { Field } from "../Field";
import { count, mebibytes, readout } from "../number-format";
import { plotPalette } from "../palette";
import { createMeshViewer, turnBasis, type Turn } from "../paths/viewer";
import { PlaqueChecks } from "../plaque-view";
import {
  ScalarInput,
  ScalarStatus,
  type ScalarDraft,
  type ScalarState,
} from "../ScalarInput";
import { useTheme } from "../useTheme";
import { WorkspaceHeader, useWorkspaceViewport } from "../Workspace";
import {
  cases,
  crownRequest,
  opening,
  ownHeight,
  type CrownCase,
  type CrownSettings,
  type Heights,
} from "./crown-research";
import type { PlanarSolid } from "./model";
import "../garden/garden.css";
import "../lace/lace.css";
import "../paths/paths.css";
import "./crown-research.css";

const rgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16) / 255,
  parseInt(hex.slice(3, 5), 16) / 255,
  parseInt(hex.slice(5, 7), 16) / 255,
];
const low: Turn = { yaw: 0.5, pitch: 0.5, zoom: 1.75 };
const above: Turn = { yaw: 0, pitch: 1.55, zoom: 1.45 };
// Seconds the light takes around the plaque.
const lapSeconds = 12;

type Prepared = {
  solid: PlanarSolid;
  settings: CrownSettings;
  key: string;
  ms: number;
};

export default function CrownResearch() {
  const theme = useTheme();
  const palette = plotPalette(theme.dark, theme.scheme);
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const viewer = useRef<ReturnType<typeof createMeshViewer> | null>(null);
  const job = useRef<EngineClient | null>(null);
  const [settings, setSettings] = useState<CrownSettings>(opening);
  const [prepared, setPrepared] = useState<Prepared>();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string>();
  const [turn, setTurn] = useState<Turn>(low);
  // Where the light stands: its bearing and height, in degrees.
  const [bearing, setBearing] = useState(235);
  const [height, setHeight] = useState(24);
  const [playing, setPlaying] = useState(false);
  const [followed, setFollowed] = useState(5);
  const [marks, setMarks] = useState({ line: true, filled: false });

  const retained = useRef(new Map<string, ScalarDraft>());
  const [scalars, setScalars] = useState<Record<string, ScalarState>>({});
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
  useEffect(() => {
    scalarClient.current = new EngineClient();
    return () => scalarClient.current?.dispose();
  }, []);
  const scalarError = Object.values(scalars).find((s) => s.error);
  const pending = Object.values(scalars).some((s) => s.pending);

  useWorkspaceViewport(dialog);
  useLayoutEffect(() => {
    dialog.current!.showModal();
  }, []);

  const key = JSON.stringify(settings);
  async function prepare() {
    job.current?.dispose();
    const client = new EngineClient();
    job.current = client;
    setRunning(true);
    setError(undefined);
    const start = performance.now();
    try {
      const { result } = await client.planarSolid(crownRequest(settings));
      if (job.current !== client) return;
      setPrepared({
        solid: result,
        settings,
        key,
        ms: performance.now() - start,
      });
    } catch (e) {
      if (job.current === client)
        setError(
          e instanceof EngineError || e instanceof Error
            ? e.message
            : String(e),
        );
    } finally {
      if (job.current === client) {
        job.current = null;
        client.dispose();
        setRunning(false);
      }
    }
  }
  function cancel() {
    job.current?.dispose();
    job.current = null;
    setRunning(false);
  }
  // Choosing prepares; typing waits for Prepare.
  const choices = JSON.stringify([
    settings.study,
    settings.heights,
    settings.method,
    settings.simplify,
  ]);
  useEffect(() => {
    if (!scalarError && !pending) void prepare();
  }, [choices]);
  useEffect(() => () => job.current?.dispose(), []);

  const s = prepared?.solid;
  const lines = s?.climb?.lines ?? [];
  const at = Math.min(followed, Math.max(0, lines.length - 1));
  const line = lines[at];

  useEffect(() => {
    if (!canvas.current) return;
    try {
      viewer.current = createMeshViewer(canvas.current);
    } catch (e) {
      setError((e as Error).message);
    }
    return () => viewer.current?.dispose();
  }, []);
  // The relief in one ink and the floor in another, so that the light alone
  // shows the slopes.
  useEffect(() => {
    if (!s || !viewer.current) return;
    const { vertices: v, triangles: t } = s;
    const parts = new Int32Array(t.length / 3);
    const floor = s.levels.Rest + 1e-6;
    for (let i = 0; i < parts.length; i++)
      parts[i] =
        Math.max(
          v[3 * t[3 * i] + 2],
          v[3 * t[3 * i + 1] + 2],
          v[3 * t[3 * i + 2] + 2],
        ) > floor
          ? 1
          : 0;
    viewer.current.upload(v, t, parts, [
      rgb(theme.dark ? "#4a5d63" : "#8fa3a6"),
      rgb(theme.dark ? "#d9c7a0" : "#e3cf9f"),
    ]);
  }, [s, theme.dark]);

  const draw = () => {
    const b = (bearing * Math.PI) / 180,
      h = (height * Math.PI) / 180;
    viewer.current?.draw(turn, rgb(palette.bg), true, undefined, false, [
      Math.cos(b) * Math.cos(h),
      Math.sin(b) * Math.cos(h),
      Math.sin(h),
    ]);
    const c = overlay.current;
    const g = c?.getContext("2d");
    if (!c || !g) return;
    const w = c.clientWidth,
      hh = c.clientHeight,
      ratio = window.devicePixelRatio || 1;
    c.width = Math.round(w * ratio);
    c.height = Math.round(hh * ratio);
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (!s) return;
    // As the viewer projects (paths/viewer.ts): about the box's center.
    const top = s.climb ? s.climb.high : s.levels.Plan;
    const radius = Math.hypot(2 * s.radius, 2 * s.radius, top) / 2;
    const basis = turnBasis(turn, true);
    const aspect = w / Math.max(1, hh);
    const scale = (0.92 * turn.zoom) / radius;
    const dot = (a: number[], q: number[]) =>
      a[0] * q[0] + a[1] * q[1] + a[2] * q[2];
    const place = (x: number, y: number, z: number) => {
      const q = [x, y, z - top / 2];
      return [
        (((dot(basis.right, q) * scale) / Math.max(aspect, 1) + 1) / 2) * w,
        ((1 - dot(basis.up, q) * scale * Math.min(aspect, 1)) / 2) * hh,
      ];
    };
    if (marks.filled && s.climb?.filled && s.simplifiedAt) {
      const at = s.simplifiedAt;
      g.fillStyle = palette.probe;
      s.climb.filled.forEach((z, i) => {
        const [X, Y] = place(at[2 * i], at[2 * i + 1], z);
        g.fillRect(X - 1, Y - 1, 2, 2);
      });
    }
    if (marks.line && line) {
      g.lineWidth = 2.5;
      g.strokeStyle = palette.derived;
      g.beginPath();
      let on = false;
      line.profile.forEach((z, i) => {
        const u = i / (line.profile.length - 1);
        if (!z) {
          on = false;
          return;
        }
        const [X, Y] = place(
          line.from[0] + u * (line.to[0] - line.from[0]),
          line.from[1] + u * (line.to[1] - line.from[1]),
          z,
        );
        if (on) g.lineTo(X, Y);
        else g.moveTo(X, Y);
        on = true;
      });
      g.stroke();
    }
  };
  useEffect(draw);
  useEffect(() => {
    window.addEventListener("resize", draw);
    return () => window.removeEventListener("resize", draw);
  });

  useEffect(() => {
    if (!playing) return;
    let last: number | null = null;
    let raf = 0;
    const tick = (now: number) => {
      if (last !== null) {
        const d = (Math.max(0, now - last) / 1000) * (360 / lapSeconds);
        setBearing((b) => (b + d) % 360);
      }
      last = now;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef(0);
  const spread = () => {
    const [a, c] = [...pointers.current.values()];
    return Math.hypot(a.x - c.x, a.y - c.y);
  };
  const zoomBy = (f: number) =>
    setTurn((t) => ({ ...t, zoom: Math.max(0.3, Math.min(16, t.zoom * f)) }));
  const tilt = (p: number) => Math.max(0.05, Math.min(1.55, p));
  const up = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    pinch.current = 0;
  };

  const set = <K extends keyof CrownSettings>(k: K, v: CrownSettings[K]) =>
    setSettings((s) => ({ ...s, [k]: v }));
  const length = (k: "low" | "high" | "grid", label: string, help: string) => (
    <Field label={label} help={help}>
      <ScalarInput
        name={label}
        value={settings[k]}
        retained={retained.current}
        onChange={(v) => set(k, v)}
      />
    </Field>
  );
  const current = prepared?.key === key;
  const climbs = settings.heights !== "flat";
  const mm = (v: number) => `${readout(v, 4)} mm`;
  const shownTop = prepared ? Math.max(12, 1.6 + prepared.settings.high) : 12;

  return (
    <div
      className={theme.dark ? "app dark" : "app"}
      style={{ ...theme.style, display: "contents" }}
    >
      <dialog
        ref={dialog}
        className="workspace garden paths crown"
        aria-labelledby="crown-title"
        onCancel={(e) => e.preventDefault()}
      >
        <WorkspaceHeader
          back={
            <button onClick={() => (location.href = location.pathname)}>
              Open the garden
            </button>
          }
          eyebrow={<>Research preview · #767</>}
          title="The Crown of Curvature"
          titleId="crown-title"
        />
        <ScalarStatus.Provider value={scalarStatus}>
          <div className="workspace-body lace-workshop">
            <aside className="workspace-panel">
              <p className="garden-intro">
                Each normal of an ellipse climbs from the curve to its own
                center of curvature. Where lines cross the higher one stands,
                and material fills everything below.
              </p>
              <Field label="Study">
                <select
                  value={settings.study}
                  onChange={(e) =>
                    set("study", e.currentTarget.value as CrownCase)
                  }
                >
                  {Object.entries(cases).map(([k, c]) => (
                    <option key={k} value={k}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </Field>
              <p className="note">{cases[settings.study].note}</p>
              <Field
                label="Heights"
                help="How a line stands from its source to its target."
              >
                <select
                  value={settings.heights}
                  onChange={(e) =>
                    set("heights", e.currentTarget.value as Heights)
                  }
                >
                  <option value="smooth">Smooth climb</option>
                  <option value="six">Six terraces</option>
                  <option value="flat">One height</option>
                </select>
              </Field>
              <Field
                label="Construction"
                help="Partition cuts the plan where the higher line changes. The sampled surface, for comparison, needs a 0.4 mm step to validate here."
              >
                <select
                  value={
                    settings.heights === "smooth"
                      ? settings.method
                      : "partition"
                  }
                  disabled={settings.heights !== "smooth"}
                  onChange={(e) =>
                    set(
                      "method",
                      e.currentTarget.value as CrownSettings["method"],
                    )
                  }
                >
                  <option value="partition">Partition</option>
                  <option value="sampled">Sampled surface</option>
                </select>
              </Field>
              <div className="pair">
                {length(
                  "low",
                  "Low rise (mm)",
                  "The curve and frame, above the 1.6 mm floor.",
                )}
                {length(
                  "high",
                  "High rise (mm)",
                  "The evolute, above the floor.",
                )}
              </div>
              {length(
                "grid",
                "Grid step (mm)",
                "Where borders are traced, 0.05–1 mm.",
              )}
              <label className="check">
                <input
                  type="checkbox"
                  checked={settings.simplify}
                  onChange={(e) => set("simplify", e.currentTarget.checked)}
                />{" "}
                Remove features below the minimums
              </label>
              <div className="crown-row">
                {running ? (
                  <button onClick={cancel}>Cancel</button>
                ) : (
                  <button
                    onClick={() => void prepare()}
                    disabled={!!scalarError || pending}
                  >
                    Prepare
                  </button>
                )}
                <button
                  disabled={!s || !current || running}
                  onClick={() =>
                    s &&
                    saveFile(
                      new Blob([s.package as BlobPart], { type: "model/3mf" }),
                      `${settings.study}-${settings.heights}${s.validated ? "" : "-not-validated"}.3mf`,
                    )
                  }
                >
                  Save 3MF
                </button>
              </div>
              <p className="note" role="status">
                {running
                  ? "Preparing the solid…"
                  : error || scalarError
                    ? ""
                    : s && !current
                      ? "Settings changed: prepare again to see them."
                      : s
                        ? s.validated
                          ? "Prepared: every required check passes."
                          : "Prepared, not validated: a required check fails."
                        : ""}
              </p>
              {(error || scalarError) && (
                <p className="note error" role="alert">
                  {scalarError
                    ? `${scalarError.name}: ${scalarError.error}`
                    : error}
                </p>
              )}
              {s && prepared && (
                <section aria-labelledby="crown-report-title">
                  <h3 id="crown-report-title" className="garden-section">
                    As prepared
                  </h3>
                  <dl className="crown-readouts">
                    <dt>Highest top</dt>
                    <dd>{mm(s.climb?.high ?? s.levels.Plan)}</dd>
                    {!!s.climb?.regions && (
                      <>
                        <dt>Regions</dt>
                        <dd>{count(s.climb.regions)}, each one plane</dd>
                      </>
                    )}
                    <dt>Mesh</dt>
                    <dd>{count(s.triangles.length / 3)} triangles</dd>
                    <dt>Volume</dt>
                    <dd>{readout(s.mesh.volume / 1000, 4)} cm³</dd>
                    <dt>Prepared in</dt>
                    <dd>
                      {readout(prepared.ms / 1000, 3)} s
                      {s.stats.memory
                        ? `, ${mebibytes(Math.round(s.stats.memory / 2 ** 20) * 2 ** 20)} in the worker`
                        : ""}
                    </dd>
                  </dl>
                  <PlaqueChecks title="Checks" checks={s.checks} />
                </section>
              )}
            </aside>
            <section className="workspace-stage" aria-label="The relief">
              <div className="workspace-figure">
                <div
                  className="garden-view workspace-view paths-view"
                  aria-busy={running}
                >
                  <div className="paths-frame">
                    <canvas
                      ref={canvas}
                      className="paths-canvas"
                      role="img"
                      aria-label="The prepared relief under a low light"
                      data-triangles={s ? s.triangles.length / 3 : undefined}
                      data-bearing={Math.round(bearing)}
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
                          pitch: tilt(t.pitch + (now.y - was.y) * 0.01),
                        }));
                      }}
                      onPointerUp={up}
                      onPointerCancel={up}
                      onWheel={(e) => zoomBy(Math.exp(-e.deltaY * 0.0015))}
                      onKeyDown={(e) => {
                        const d: Record<string, [number, number]> = {
                          ArrowLeft: [0.1, 0],
                          ArrowRight: [-0.1, 0],
                          ArrowUp: [0, 0.1],
                          ArrowDown: [0, -0.1],
                        };
                        const m = d[e.key];
                        if (m) {
                          e.preventDefault();
                          setTurn((t) => ({
                            ...t,
                            yaw: t.yaw + m[0],
                            pitch: tilt(t.pitch + m[1]),
                          }));
                        } else if (e.key === "+" || e.key === "=") zoomBy(1.2);
                        else if (e.key === "-") zoomBy(1 / 1.2);
                      }}
                    />
                    <canvas
                      ref={overlay}
                      className="paths-marks"
                      aria-hidden="true"
                    />
                    {!s && (
                      <p className="garden-placeholder">
                        {error ?? "Preparing the relief…"}
                      </p>
                    )}
                  </div>
                </div>
                <div className="workspace-notes">
                  <div className="crown-row">
                    <button onClick={() => setTurn(low)}>Low view</button>
                    <button onClick={() => setTurn(above)}>From above</button>
                    <button
                      className="crown-play"
                      onClick={() => setPlaying((p) => !p)}
                    >
                      {playing ? "Stop light" : "Turn light"}
                    </button>
                  </div>
                  <div className="crown-row">
                    <label>
                      <span>Light from</span>
                      <input
                        type="range"
                        min={0}
                        max={359}
                        step={1}
                        value={Math.round(bearing) % 360}
                        aria-valuetext={`${Math.round(bearing) % 360} degrees`}
                        onChange={(e) => {
                          setPlaying(false);
                          setBearing(Number(e.currentTarget.value));
                        }}
                      />
                    </label>
                    <label>
                      <span>Light height</span>
                      <input
                        type="range"
                        min={4}
                        max={80}
                        step={1}
                        value={height}
                        aria-valuetext={`${height} degrees`}
                        onChange={(e) =>
                          setHeight(Number(e.currentTarget.value))
                        }
                      />
                    </label>
                  </div>
                  {line && prepared && (
                    <>
                      <div className="crown-row">
                        <label>
                          <span>Follow line</span>
                          <input
                            type="range"
                            min={0}
                            max={lines.length - 1}
                            step={1}
                            value={at}
                            aria-valuetext={`line ${at + 1} of ${lines.length}`}
                            onChange={(e) =>
                              setFollowed(Number(e.currentTarget.value))
                            }
                          />
                        </label>
                      </div>
                      <Profile
                        profile={line.profile}
                        own={(u) => ownHeight(prepared.settings, u)}
                        top={shownTop}
                        surface={theme.dark ? "#d9c7a0" : "#cfb87f"}
                        ink={palette.derived}
                      />
                      <p className="note">
                        Line {at + 1} of {lines.length}, {mm(line.length)} from
                        source to target, left to right. The stroke is its own
                        climb; the fill is the surface standing there.{" "}
                        {line.shown === 1
                          ? "It shows along its whole length."
                          : `It shows over ${Math.round(100 * line.shown)}% of its length inside the disk; higher lines cover the rest.`}
                      </p>
                    </>
                  )}
                  <div className="crown-row">
                    <label>
                      <input
                        type="checkbox"
                        checked={marks.line}
                        disabled={!climbs}
                        onChange={(e) => {
                          const on = e.currentTarget.checked;
                          setMarks((m) => ({ ...m, line: on }));
                        }}
                      />
                      Mark the followed line
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={marks.filled}
                        disabled={!climbs}
                        onChange={(e) => {
                          const on = e.currentTarget.checked;
                          setMarks((m) => ({ ...m, filled: on }));
                        }}
                      />
                      Mark gaps that removal filled
                    </label>
                  </div>
                </div>
              </div>
            </section>
          </div>
        </ScalarStatus.Provider>
      </dialog>
    </div>
  );
}

// One line's climb in section: the surface filled, the line's own height
// stroked over it. Heights are drawn larger than lengths.
function Profile({
  profile,
  own,
  top,
  surface,
  ink,
}: {
  profile: number[];
  own: (u: number) => number;
  top: number;
  surface: string;
  ink: string;
}) {
  const n = profile.length - 1;
  const X = (i: number) => (1000 * i) / n,
    Y = (z: number) => 100 - (100 * z) / top;
  const steps = 240;
  return (
    <svg
      className="crown-profile"
      viewBox="0 0 1000 100"
      preserveAspectRatio="none"
      role="img"
      aria-label="The followed line's own height, and the surface along it"
    >
      <path
        fill={surface}
        d={`M0 100${profile.map((z, i) => `L${X(i)} ${Y(z)}`).join("")}L1000 100Z`}
      />
      <path
        fill="none"
        stroke={ink}
        strokeWidth={2}
        vectorEffect="non-scaling-stroke"
        d={Array.from(
          { length: steps + 1 },
          (_, i) =>
            `${i ? "L" : "M"}${(1000 * i) / steps} ${Y(own(i / steps))}`,
        ).join("")}
      />
    </svg>
  );
}
