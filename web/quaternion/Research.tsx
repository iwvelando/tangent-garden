// Research preview (#566): a three-dimensional slice of a quaternion Julia
// set. Opened only by `?research=566`; it changes nothing else. Go samples
// the slice and extracts its shell (engine4/quaternion) in a pool of
// workers; the 3D notebook's renderer draws the shell and its sections, as
// it draws an implicit surface. The slice moves through four dimensions by
// recomputing every frame: nothing is interpolated between frames.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { WorkspaceHeader, useWorkspaceViewport } from "../Workspace";
import { EngineClient, EngineError } from "../engine-client";
import { count, readout } from "../number-format";
import { namedViews, type NamedView } from "../named-views";
import { useQuietFocus } from "../quiet-focus";
import { createRenderer, defaultLayers } from "../spatial/renderer";
import type { View } from "../spatial/scene";
import { useTheme } from "../useTheme";
import type { Quat, SliceReply, SliceRequest } from "./model";
import "../garden/garden.css";
import "../paths/paths.css";
import "../surfaces/surfaces.css";

type Angles = SliceRequest["angles"];
type Motion = "passage" | "xw" | "yw" | "orbit";

// Parameters with each kind of quaternion slice: c in a complex
// subalgebra with an attracting cycle, a genuinely four-component c, a
// dendrite with no interior, and a real c, whose set is the complex one
// turned about the real axis.
export const presets: {
  name: string;
  c: Quat;
  angles?: Angles;
  slice?: number;
  level: number;
  window: number;
  // The passage's reach E, about 0.05 past where the shell at N = 12
  // ends on a 64³ grid (measured), so both ends of the passage are empty.
  reach: number;
  motion: Motion;
}[] = [
  {
    name: "Cardioid, c = −0.2 + 0.6i",
    c: [-0.2, 0.6, 0, 0],
    level: 12,
    window: 1.6,
    reach: 1.05,
    motion: "xw",
  },
  {
    name: "Rabbit, c = −0.1226 + 0.7449i",
    c: [-0.122561, 0.744862, 0, 0],
    level: 12,
    window: 1.6,
    reach: 1.0,
    motion: "xw",
  },
  {
    name: "Four components, c = −0.291 − 0.399i + 0.339j + 0.437k",
    c: [-0.291, -0.399, 0.339, 0.437],
    level: 12,
    window: 1.6,
    reach: 1.05,
    motion: "yw",
  },
  {
    name: "Dendrite, c = i",
    c: [0, 1, 0, 0],
    level: 12,
    window: 1.6,
    reach: 1.1,
    motion: "passage",
  },
  {
    name: "Real, c = −1 (basilica turned)",
    c: [-1, 0, 0, 0],
    level: 12,
    window: 1.8,
    reach: 0.85,
    motion: "passage",
  },
  {
    name: "Tilted, c = −0.8 + 0.156i",
    c: [-0.8, 0.156, 0, 0],
    angles: [0, 0, 0, 0.6, 0, 0],
    level: 12,
    window: 1.8,
    reach: 0.95,
    motion: "xw",
  },
];

type Settings = {
  reach: string;
  c: string[];
  angles: string[];
  slice: string;
  window: string;
  level: string;
  cells: number;
  cap: number;
  sections: number;
  budget: number;
  solve: number;
};

const fromPreset = (p: (typeof presets)[number]): Settings => ({
  reach: String(p.reach),
  c: p.c.map(String),
  angles: (p.angles ?? [0, 0, 0, 0, 0, 0]).map(String),
  slice: String(p.slice ?? 0),
  window: String(p.window),
  level: String(p.level),
  cells: 64,
  cap: 256,
  sections: 7,
  budget: 20_000_000,
  solve: 8,
});

const angleNames = ["xy", "xz", "yz", "xw", "yw", "zw"];
const componentNames = ["1", "i", "j", "k"];

function parse(s: Settings): SliceRequest | string {
  const n = (t: string) => Number(t.trim() === "" ? NaN : t);
  const c = s.c.map(n) as Quat;
  const angles = s.angles.map(n) as Angles;
  const q: SliceRequest = {
    c,
    angles,
    slice: n(s.slice),
    window: n(s.window),
    cells: s.cells,
    cap: s.cap,
    level: n(s.level),
    budget: s.budget,
    sections: s.sections,
    solve: s.solve,
  };
  if (![...c, ...angles, q.slice, q.window, q.level].every(Number.isFinite))
    return "Enter finite numbers.";
  return q;
}

// The request at motion progress p in [0, 1]: the slice offset from −E to
// E (E the passage's reach), a
// whole turn added to xw or yw, or c carried once round a small circle in
// the plane of its real part and its imaginary direction.
function frameAt(
  q: SliceRequest,
  motion: Motion,
  p: number,
  reach: number,
): SliceRequest {
  const angles = [...q.angles] as Angles;
  switch (motion) {
    case "passage": {
      return { ...q, slice: -reach + 2 * reach * p };
    }
    case "xw":
      angles[3] += 2 * Math.PI * p;
      return { ...q, angles };
    case "yw":
      angles[4] += 2 * Math.PI * p;
      return { ...q, angles };
    case "orbit": {
      const v = Math.hypot(q.c[1], q.c[2], q.c[3]);
      const axis = v > 0 ? q.c.slice(1).map((x) => x / v) : [1, 0, 0];
      const r = 0.08,
        a = 2 * Math.PI * p;
      const dr = r * (Math.cos(a) - 1),
        di = r * Math.sin(a);
      return {
        ...q,
        c: [
          q.c[0] + dr,
          q.c[1] + di * axis[0],
          q.c[2] + di * axis[1],
          q.c[3] + di * axis[2],
        ],
      };
    }
  }
}

type Shown = { reply: SliceReply; key: string; progress?: number };

export function QuaternionResearch({ onReturn }: { onReturn: () => void }) {
  const theme = useTheme();
  const dialog = useRef<HTMLDialogElement>(null);
  const quiet = useQuietFocus(dialog);
  const back = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<ReturnType<typeof createRenderer> | null>(null);
  const [preset, setPreset] = useState(0);
  const [settings, setSettings] = useState<Settings>(() =>
    fromPreset(presets[0]),
  );
  const [shown, setShown] = useState<Shown>();
  const [error, setError] = useState<{ message: string; field?: string }>();
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState({ yaw: 0.35, pitch: 0.45, zoom: 1.15 });
  const [showSections, setShowSections] = useState(true);
  const [showSurface, setShowSurface] = useState(true);
  const [motion, setMotion] = useState<Motion>(presets[0].motion);
  const [seconds, setSeconds] = useState(12);
  const [playing, setPlaying] = useState(false);
  // Where the motion stands once played or scrubbed; null shows the
  // entered slice. Edits recompute the frame shown.
  const [progress, setProgress] = useState<number | null>(null);
  const [rate, setRate] = useState<number>();
  const pool = useRef<EngineClient[]>([]);
  const idle = useRef<boolean[]>([]);
  const latest = useRef(0);
  const waiting = useRef<{ q: SliceRequest; key: string; p?: number } | null>(
    null,
  );
  const pointers = useRef(new Map<number, { x: number; y: number }>());

  useWorkspaceViewport(dialog);
  useLayoutEffect(() => {
    dialog.current!.showModal();
    quiet.quiet();
    back.current!.focus();
  }, []);
  // The pool: the cores less one, at most four, each with its own engine.
  useEffect(() => {
    const size = Math.max(
      1,
      Math.min(4, (navigator.hardwareConcurrency || 2) - 1),
    );
    pool.current = Array.from({ length: size }, () => new EngineClient());
    idle.current = pool.current.map(() => true);
    return () => {
      latest.current++;
      pool.current.forEach((c) => c.dispose());
      pool.current = [];
    };
  }, []);
  useEffect(() => {
    try {
      renderer.current = createRenderer(canvas.current!, theme.scheme);
    } catch (e) {
      setError({ message: e instanceof Error ? e.message : String(e) });
    }
    return () => {
      renderer.current?.dispose();
      renderer.current = null;
    };
  }, [theme.scheme]);

  const request = useMemo(() => parse(settings), [settings]);
  const reachValue = Number(settings.reach) || 1;
  const key = typeof request === "string" ? "" : JSON.stringify(request);

  // One still request at a time on the first engine, and one waiting:
  // an edit replaces the waiting one, and a reply older than the latest
  // edit is dropped.
  function still(q: SliceRequest, k: string, p?: number) {
    const id = ++latest.current;
    if (!idle.current[0]) {
      waiting.current = { q, key: k, p };
      return;
    }
    idle.current[0] = false;
    setBusy(true);
    pool.current[0]
      .quaternion(q)
      .then((reply) => {
        if (id === latest.current) {
          setShown({ reply, key: k, progress: p });
          setError(undefined);
        }
      })
      .catch((e) => {
        if (id === latest.current)
          setError({
            message: e instanceof Error ? e.message : String(e),
            field: e instanceof EngineError ? e.field : undefined,
          });
      })
      .finally(() => {
        idle.current[0] = true;
        const w = waiting.current;
        waiting.current = null;
        if (w) still(w.q, w.key, w.p);
        else setBusy(false);
      });
  }
  useEffect(() => {
    if (typeof request === "string" || playing) return;
    const q =
      progress === null
        ? request
        : frameAt(request, motion, progress, reachValue);
    const t = setTimeout(
      () => still(q, JSON.stringify(q), progress ?? undefined),
      120,
    );
    return () => clearTimeout(t);
  }, [key, playing, progress, motion, reachValue]);

  // Playback: every idle engine takes the next frame ahead of the clock;
  // a frame is drawn when it arrives, unless a later one already has.
  useEffect(() => {
    if (!playing || typeof request === "string") return;
    const fps = 30;
    const frames = Math.max(2, Math.round(seconds * fps));
    const start = performance.now() - (progress ?? 0) * seconds * 1000;
    let drawn = -1,
      asked = -1,
      stopped = false,
      raf = 0,
      arrivals: number[] = [];
    const id = ++latest.current;
    const tick = () => {
      if (stopped) return;
      const t = ((performance.now() - start) / (seconds * 1000)) % 1;
      const target = Math.round(t * (frames - 1));
      pool.current.forEach((client, w) => {
        if (!idle.current[w]) return;
        let next = Math.max(asked + 1, target);
        if (next - target > frames / 2) next = target;
        asked = next;
        const index = next % frames;
        idle.current[w] = false;
        // A frame's shell needs only min(ν, N + 2): sampled with the cap
        // ⌈N⌉ + 3 it is the same, bit for bit, and the inside is left
        // undecided rather than classified.
        const q = {
          ...frameAt(request, motion, index / (frames - 1), reachValue),
          cap: Math.min(request.cap, Math.ceil(request.level) + 3),
        };
        client
          .quaternion(q)
          .then((reply) => {
            if (stopped || id !== latest.current) return;
            const ahead = (index - drawn + frames) % frames;
            if (drawn < 0 || (ahead > 0 && ahead < frames / 2)) {
              drawn = index;
              const now = performance.now();
              arrivals = [...arrivals.filter((a) => now - a < 2000), now];
              setRate(arrivals.length / 2);
              setShown({
                reply,
                key: JSON.stringify(q),
                progress: index / (frames - 1),
              });
              setProgress(index / (frames - 1));
            }
          })
          .catch(() => {})
          .finally(() => {
            idle.current[w] = true;
          });
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
    };
  }, [playing, key, motion, seconds, reachValue]);

  // Draw on every reply, camera change and layer change.
  useEffect(() => {
    const r = renderer.current;
    if (!r || !shown) return;
    r.upload(shown.reply.spatial);
  }, [shown, theme.scheme]);
  useEffect(() => {
    const r = renderer.current;
    if (!r || !shown) return;
    const v: View = {
      ...shown.reply.spatial.bounds,
      yaw: view.yaw,
      pitch: view.pitch,
      zoom: view.zoom,
      panX: 0,
      panY: 0,
    };
    r.draw(
      v,
      {
        ...defaultLayers,
        surface: showSurface,
        sections: showSections,
        box: false,
        planes: false,
      },
      theme.dark,
    );
  }, [shown, view, theme.dark, theme.scheme, showSections, showSurface]);

  const s = shown?.reply.slice;
  const shell = shown?.reply.spatial.implicit;
  const pieces = shell?.components ?? [];
  const closed = pieces.filter((p) => p.closed).length;
  const set = (edit: (s: Settings) => Settings) => setSettings(edit);
  const numberField = (
    label: string,
    value: string,
    onChange: (v: string) => void,
    field: string,
  ) => (
    <label className="field" key={field}>
      <span className="label">{label}</span>
      <input
        inputMode="decimal"
        value={value}
        aria-invalid={error?.field === field || undefined}
        onChange={(e) => onChange(e.currentTarget.value)}
      />
    </label>
  );

  return (
    <dialog
      ref={dialog}
      className="workspace garden paths surfaces"
      aria-labelledby="quaternion-title"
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
            Close preview
          </button>
        }
        eyebrow={<>Research preview · not a study</>}
        title="A quaternion Julia slice"
        titleId="quaternion-title"
      />
      <div className="workspace-body">
        <aside className="workspace-panel">
          <p className="garden-intro">
            The quaternions q = q₀ + q₁i + q₂j + q₃k iterate q ↦ q² + c in four
            real dimensions. A three-dimensional slice through them is sampled
            on a grid, and each sample's orbit is followed until it provably
            escapes, enters a verified trap, or runs out of iterations. The
            shell is the surface where the smoothed escape count reaches N:
            every sample outside it escapes sooner, and the slice of the filled
            Julia set lies inside it.
          </p>
          <p className="note garden-gestures">
            Drag to turn; scroll or pinch to zoom.
          </p>
          <section className="paths-controls" aria-labelledby="q-c-title">
            <h3 id="q-c-title" className="garden-section">
              The parameter
            </h3>
            <label className="field">
              <span className="label">Example</span>
              <select
                value={preset}
                onChange={(e) => {
                  const i = Number(e.currentTarget.value);
                  setPreset(i);
                  setPlaying(false);
                  setProgress(null);
                  setMotion(presets[i].motion);
                  setSettings((s) => ({
                    ...fromPreset(presets[i]),
                    cells: s.cells,
                    cap: s.cap,
                    sections: s.sections,
                    solve: s.solve,
                  }));
                }}
              >
                {presets.map((p, i) => (
                  <option key={p.name} value={i}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="pair">
              {settings.c.slice(0, 2).map((v, k) =>
                numberField(
                  `c, ${componentNames[k]} part`,
                  v,
                  (t) =>
                    set((s) => ({
                      ...s,
                      c: s.c.map((x, j) => (j === k ? t : x)),
                    })),
                  `c.${k}`,
                ),
              )}
            </div>
            <div className="pair">
              {settings.c.slice(2).map((v, k) =>
                numberField(
                  `c, ${componentNames[k + 2]} part`,
                  v,
                  (t) =>
                    set((s) => ({
                      ...s,
                      c: s.c.map((x, j) => (j === k + 2 ? t : x)),
                    })),
                  `c.${k + 2}`,
                ),
              )}
            </div>
            <h3 className="garden-section">The slice</h3>
            <p className="note">
              Drawn (x, y, z) is the point R⁻¹(x, y, z, h) of the quaternions,
              with (x, y, z, w) = (1, i, j, k) parts and R the rotations below,
              in the 4D notebook's order.
            </p>
            {numberField(
              "Offset h",
              settings.slice,
              (t) => set((s) => ({ ...s, slice: t })),
              "slice",
            )}
            {[0, 2, 4].map((k) => (
              <div className="pair" key={k}>
                {[k, k + 1].map((j) =>
                  numberField(
                    `Angle ${angleNames[j]}`,
                    settings.angles[j],
                    (t) =>
                      set((s) => ({
                        ...s,
                        angles: s.angles.map((x, i) => (i === j ? t : x)),
                      })),
                    `angles.${j}`,
                  ),
                )}
              </div>
            ))}
            <h3 className="garden-section">The shell</h3>
            <div className="pair">
              {numberField(
                "Escape count N",
                settings.level,
                (t) => set((s) => ({ ...s, level: t })),
                "level",
              )}
              {numberField(
                "Window half-width",
                settings.window,
                (t) => set((s) => ({ ...s, window: t })),
                "window",
              )}
            </div>
            <div className="pair">
              <label className="field">
                <span className="label">Grid cells per side</span>
                <select
                  value={settings.cells}
                  onChange={(e) => {
                    const cells = Number(e.currentTarget.value);
                    set((s) => ({ ...s, cells }));
                  }}
                >
                  {[16, 24, 32, 48, 64, 96, 128, 192, 256].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="label">Iterations per sample</span>
                <select
                  value={settings.cap}
                  onChange={(e) => {
                    const cap = Number(e.currentTarget.value);
                    set((s) => ({ ...s, cap }));
                  }}
                >
                  {[32, 64, 128, 256, 512, 1024, 2048].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="pair">
              <label className="field">
                <span className="label">Sections</span>
                <select
                  value={settings.sections}
                  onChange={(e) => {
                    const sections = Number(e.currentTarget.value);
                    set((s) => ({ ...s, sections }));
                  }}
                >
                  {[0, 1, 3, 5, 7, 9, 13].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span className="label">Attempts in all</span>
                <select
                  value={settings.budget}
                  onChange={(e) => {
                    const budget = Number(e.currentTarget.value);
                    set((s) => ({ ...s, budget }));
                  }}
                >
                  {[1e6, 5e6, 20e6, 100e6, 200e6].map((n) => (
                    <option key={n} value={n}>
                      {count(n)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="field">
              <span className="label">Vertices</span>
              <select
                value={settings.solve}
                onChange={(e) => {
                  const solve = Number(e.currentTarget.value);
                  set((s) => ({ ...s, solve }));
                }}
              >
                <option value={8}>Solved on the escape count</option>
                <option value={0}>Interpolated between samples</option>
              </select>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={showSurface}
                onChange={(e) => setShowSurface(e.currentTarget.checked)}
              />
              <span>Shell</span>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={showSections}
                onChange={(e) => setShowSections(e.currentTarget.checked)}
              />
              <span>Sections (z = constant; the middle one is z = 0)</span>
            </label>
            <h3 className="garden-section">Motion</h3>
            <div className="pair">
              <label className="field">
                <span className="label">Animate</span>
                <select
                  value={motion}
                  onChange={(e) => {
                    setMotion(e.currentTarget.value as Motion);
                    setProgress(null);
                  }}
                >
                  <option value="passage">Slice passage, h from −E to E</option>
                  <option value="xw">A whole turn in xw</option>
                  <option value="yw">A whole turn in yw</option>
                  <option value="orbit">c once round a circle</option>
                </select>
              </label>
              <label className="field">
                <span className="label">Seconds</span>
                <select
                  value={seconds}
                  onChange={(e) => setSeconds(Number(e.currentTarget.value))}
                >
                  {[6, 12, 20, 40].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {motion === "passage" &&
              numberField(
                "Passage reach E",
                settings.reach,
                (t) => set((s) => ({ ...s, reach: t })),
                "reach",
              )}
            <div className="animation-buttons">
              <button
                onClick={() => setPlaying((p) => !p)}
                disabled={typeof request === "string"}
              >
                {playing ? "Pause" : "Play"}
              </button>
              <button
                onClick={() => {
                  setPlaying(false);
                  setProgress(null);
                }}
                disabled={progress === null}
              >
                Back to study
              </button>
            </div>
            <label className="field">
              <span className="label">Progress</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.001}
                value={progress ?? 0}
                aria-label="Motion progress"
                onChange={(e) => {
                  setPlaying(false);
                  setProgress(Number(e.currentTarget.value));
                }}
              />
            </label>
            {(error || typeof request === "string") && (
              <p className="note error" role="alert">
                {typeof request === "string" ? request : error?.message}
              </p>
            )}
          </section>
        </aside>
        <section className="workspace-stage" aria-label="The slice">
          <div className="workspace-figure">
            <div
              className="garden-view workspace-view paths-view"
              aria-busy={busy}
            >
              <div className="paths-frame">
                <canvas
                  ref={canvas}
                  className="paths-canvas"
                  data-kind="quaternion"
                  data-triangles={
                    shell ? shell.triangles.length / 3 : undefined
                  }
                  data-progress={shown?.progress}
                  role="img"
                  aria-label="The slice's shell and its sections"
                  tabIndex={0}
                  style={{ touchAction: "none" }}
                  onPointerDown={(e) => {
                    pointers.current.set(e.pointerId, {
                      x: e.clientX,
                      y: e.clientY,
                    });
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }}
                  onPointerMove={(e) => {
                    const was = pointers.current.get(e.pointerId);
                    if (!was) return;
                    const now = { x: e.clientX, y: e.clientY };
                    pointers.current.set(e.pointerId, now);
                    if (pointers.current.size > 1) return;
                    setView((v) => ({
                      ...v,
                      yaw: v.yaw - (now.x - was.x) * 0.01,
                      pitch: Math.max(
                        -1.5,
                        Math.min(1.5, v.pitch + (now.y - was.y) * 0.01),
                      ),
                    }));
                  }}
                  onPointerUp={(e) => pointers.current.delete(e.pointerId)}
                  onPointerCancel={(e) => pointers.current.delete(e.pointerId)}
                  onWheel={(e) =>
                    setView((v) => ({
                      ...v,
                      zoom: Math.max(
                        0.3,
                        Math.min(8, v.zoom * Math.exp(-e.deltaY * 0.0015)),
                      ),
                    }))
                  }
                />
              </div>
            </div>
            <div className="workspace-notes">
              <div
                className="animation-buttons"
                aria-label="Named views"
                style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}
              >
                {(Object.keys(namedViews) as NamedView[]).map((name) => (
                  <button
                    key={name}
                    title={namedViews[name].help}
                    onClick={() =>
                      setView((v) => ({
                        ...v,
                        yaw: namedViews[name].yaw,
                        pitch: namedViews[name].pitch,
                      }))
                    }
                  >
                    {namedViews[name].label}
                  </button>
                ))}
              </div>
              {s && shell && (
                <div className="note surfaces-facts" data-testid="q-readout">
                  <p>
                    {count(shell.triangles.length / 3)} triangles in{" "}
                    {count(pieces.length)}{" "}
                    {pieces.length === 1 ? "piece" : "pieces"}, {count(closed)}{" "}
                    closed
                    {shell.cut.length > 0 &&
                      `; the window cuts the shell along ${count(shell.cut.length / 2)} edges (display clipping)`}
                    {shell.open.length > 0 &&
                      `; open beside unknown samples along ${count(shell.open.length / 2)} edges`}
                    .
                  </p>
                  <p>
                    Of {count((s.request.cells + 1) ** 3)} samples:{" "}
                    {count(s.counts.escaped - s.counts.within)} escape outside
                    the shell, {count(s.counts.within)} escape later inside it,{" "}
                    {count(s.counts.interior)} are certified members by a trap
                    ball{s.trap ? ` of period ${count(s.trap.cycle)}` : ""},{" "}
                    {count(s.counts.undecided)} stay undecided,{" "}
                    {count(s.counts.precision)} lost precision and{" "}
                    {count(s.counts.pending)} are pending.
                  </p>
                  <p>
                    {count(s.counts.attempts)} attempts sampling
                    {s.counts.solving > 0
                      ? ` and ${count(s.counts.solving)} placing vertices`
                      : ""}
                    {s.stopped ? " — the budget stopped the slice" : ""}; grid
                    spacing {readout(s.spacing, 3)}; escape radius{" "}
                    {readout(s.radius, 3)}. Worker{" "}
                    {readout(shown!.reply.timings.prepare, 3)} ms
                    {playing && rate !== undefined
                      ? `; ${readout(rate, 2)} frames/s`
                      : ""}
                    .
                  </p>
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
    </dialog>
  );
}
