// The line-density relief's research preview (#773), behind ?research=773
// only: the surface the real worker makes from how much line stands near each
// point, following the blur as it is dragged, its section against the
// envelope's true place, and the sources a ridge must not come from. Not a
// feature: nothing here is linked from the app, saved in a study link or
// offered in the gallery.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { EngineClient } from "../engine-client";
import { saveFile } from "../export-image";
import { Field } from "../Field";
import { count, mebibytes, readout } from "../number-format";
import { plotPalette } from "../palette";
import { createMeshViewer, type Turn } from "../paths/viewer";
import { mix, PlaqueChecks } from "../plaque-view";
import { useTheme } from "../useTheme";
import { WorkspaceHeader, useWorkspaceViewport } from "../Workspace";
import {
  cases,
  densityRequest,
  diameter,
  floor,
  lineChoices,
  opening,
  share,
  type DensityCase,
  type DensitySettings,
} from "./density-research";
import type { PlanarSolid } from "./model";
import "../garden/garden.css";
import "../lace/lace.css";
import "../paths/paths.css";
import "./density-research.css";

const rgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16) / 255,
  parseInt(hex.slice(3, 5), 16) / 255,
  parseInt(hex.slice(5, 7), 16) / 255,
];
const low: Turn = { yaw: 0.5, pitch: 0.62, zoom: 1.7 };
const profile: Turn = { yaw: 1.5708, pitch: 0.12, zoom: 1.8 };
const above: Turn = { yaw: 0, pitch: 1.55, zoom: 1.45 };

type Shown = { solid: PlanarSolid; settings: DensitySettings; ms: number };

function Slide({
  label,
  value,
  text,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  text: string;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="density-slide">
      <span>{label}</span>
      <b>{text}</b>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={text}
        onChange={(e) => onChange(e.currentTarget.valueAsNumber)}
      />
    </label>
  );
}

export default function DensityResearch() {
  const theme = useTheme();
  const palette = plotPalette(theme.dark, theme.scheme);
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewer = useRef<ReturnType<typeof createMeshViewer> | null>(null);
  const [settings, setSettings] = useState<DensitySettings>(opening);
  const [shown, setShown] = useState<Shown>();
  const [prepared, setPrepared] = useState<Shown>();
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState<string>();
  const [turn, setTurn] = useState<Turn>(low);
  const [bearing, setBearing] = useState(235);
  const key = JSON.stringify(settings);
  const latest = useRef(settings);
  latest.current = settings;

  useWorkspaceViewport(dialog);
  useLayoutEffect(() => {
    dialog.current!.showModal();
  }, []);

  // The surface follows the controls: one draft at a time, and the latest
  // settings as soon as it returns.
  const live = useRef<{ client: EngineClient; busy: boolean } | null>(null);
  const follow = useRef(async () => {});
  follow.current = async () => {
    const l = live.current;
    if (!l || l.busy) return;
    l.busy = true;
    const asked = latest.current;
    const start = performance.now();
    try {
      const { result } = await l.client.planarSolid(
        densityRequest(asked, true),
      );
      if (live.current !== l) return;
      setShown({
        solid: result,
        settings: asked,
        ms: performance.now() - start,
      });
      setError(undefined);
    } catch (e) {
      if (live.current !== l) return;
      setShown(undefined);
      setError((e as Error).message);
    } finally {
      l.busy = false;
    }
    if (live.current === l && latest.current !== asked) void follow.current();
  };
  useEffect(() => {
    live.current = { client: new EngineClient(), busy: false };
    return () => {
      live.current?.client.dispose();
      live.current = null;
    };
  }, []);
  useEffect(() => {
    void follow.current();
  }, [key]);

  // The whole solid, checked, with its file.
  const job = useRef<EngineClient | null>(null);
  async function prepare() {
    job.current?.dispose();
    const client = new EngineClient();
    job.current = client;
    setPreparing(true);
    const start = performance.now();
    try {
      const { result } = await client.planarSolid(
        densityRequest(settings, false),
      );
      if (job.current === client)
        setPrepared({ solid: result, settings, ms: performance.now() - start });
    } catch (e) {
      if (job.current === client) setError((e as Error).message);
    } finally {
      if (job.current === client) {
        job.current = null;
        setPreparing(false);
      }
      client.dispose();
    }
  }
  function cancel() {
    job.current?.dispose();
    job.current = null;
    setPreparing(false);
  }
  useEffect(() => () => job.current?.dispose(), []);

  const done = prepared && JSON.stringify(prepared.settings) === key;
  const s = shown?.solid;
  useEffect(() => {
    if (!canvas.current) return;
    try {
      viewer.current = createMeshViewer(canvas.current);
    } catch (e) {
      setError((e as Error).message);
    }
    return () => viewer.current?.dispose();
  }, []);
  const ground = theme.dark ? "#4a5d63" : "#8fa3a6",
    crest = theme.dark ? "#e8d3a2" : "#e9cf8d";
  useEffect(() => {
    if (!s || !viewer.current) return;
    const from = rgb(ground),
      to = rgb(crest);
    viewer.current.upload(
      s.vertices,
      s.triangles,
      new Int32Array(s.triangles.length / 3),
      [from],
      0,
      (_, z) => {
        const u = Math.max(0, Math.min(1, ((z - floor) / settings.high) * 1.6));
        return [0, 1, 2].map((k) => from[k] + u * (to[k] - from[k])) as [
          number,
          number,
          number,
        ];
      },
    );
  }, [s, theme.dark]);
  const draw = () => {
    const b = (bearing * Math.PI) / 180,
      h = (28 * Math.PI) / 180;
    viewer.current?.draw(turn, rgb(palette.bg), true, undefined, false, [
      Math.cos(b) * Math.cos(h),
      Math.sin(b) * Math.cos(h),
      Math.sin(h),
    ]);
  };
  useEffect(draw);
  useEffect(() => {
    window.addEventListener("resize", draw);
    return () => window.removeEventListener("resize", draw);
  });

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

  const set = <K extends keyof DensitySettings>(k: K, v: DensitySettings[K]) =>
    setSettings((s) => ({ ...s, [k]: v }));
  const choose = <K extends keyof DensitySettings>(
    k: K,
    label: string,
    options: [DensitySettings[K] & (string | number), string][],
    help?: string,
  ) => (
    <Field label={label} help={help}>
      <select
        value={settings[k]}
        onChange={(e) => {
          const at = e.currentTarget.selectedIndex;
          set(k, options[at][0]);
        }}
      >
        {options.map(([v, name]) => (
          <option key={v} value={v}>
            {name}
          </option>
        ))}
      </select>
    </Field>
  );
  const c = cases[settings.study];
  const density = settings.surface === "density";
  const r = s?.density;
  const mm = (v: number) => `${readout(v, 3)} mm`;
  const times = (v: number) => `${readout(v, 3)}×`;

  return (
    <div
      className={theme.dark ? "app dark" : "app"}
      style={{ ...theme.style, display: "contents" }}
    >
      <dialog
        ref={dialog}
        className="workspace garden paths density"
        aria-labelledby="density-title"
        onCancel={(e) => e.preventDefault()}
      >
        <WorkspaceHeader
          back={
            <button onClick={() => (location.href = location.pathname)}>
              Open the garden
            </button>
          }
          eyebrow={<>Research preview · #773</>}
          title="Where the chords crowd"
          titleId="density-title"
        />
        <div className="workspace-body lace-workshop">
          <aside className="workspace-panel">
            <p className="garden-intro">
              Height is how much line stands near each point: the length of line
              within the blur, per area. Drag the blur and watch a ridge gather
              along the curve the chords touch.
            </p>
            <Field label="Study">
              <select
                value={settings.study}
                onChange={(e) => {
                  const study = e.currentTarget.value as DensityCase;
                  setSettings((s) => ({
                    ...s,
                    study,
                    lines: cases[study].lines ?? s.lines,
                    section: cases[study].section,
                  }));
                }}
              >
                {Object.entries(cases).map(([k, c]) => (
                  <option key={k} value={k}>
                    {c.label}
                  </option>
                ))}
              </select>
            </Field>
            <p className="note">{c.note}</p>
            {choose("surface", "Surface", [
              ["density", "Line density"],
              ["strokes", "Raised lines, as now"],
            ])}
            {density && (
              <>
                {choose(
                  "transfer",
                  "Height from density",
                  [
                    ["linear", "In proportion"],
                    ["log", "Logarithm"],
                  ],
                  "In proportion, twice the lines stand twice as high. The logarithm lifts thin places: a tenth of full density stands at half height.",
                )}
                <Slide
                  label="Full height at"
                  value={
                    settings.full || (r ? Math.min(20, r.crowded / r.even) : 1)
                  }
                  text={
                    settings.full
                      ? `${times(settings.full)} even`
                      : r
                        ? `${times(r.crowded / r.even)} even, automatic`
                        : "automatic"
                  }
                  min={0.5}
                  max={20}
                  step={0.1}
                  onChange={(v) => set("full", v)}
                />
                <button
                  disabled={!settings.full}
                  onClick={() => set("full", 0)}
                >
                  Automatic full height
                </button>
                <Slide
                  label="High rise"
                  value={settings.high}
                  text={mm(settings.high)}
                  min={1}
                  max={15}
                  step={0.5}
                  onChange={(v) => set("high", v)}
                />
              </>
            )}
            {c.lines && (
              <>
                <h3 className="garden-section">What a line counts</h3>
                {choose(
                  "count",
                  "Lines are",
                  [
                    ["family", "Samples of a family"],
                    ["lines", "A finite set"],
                  ],
                  "Samples share the family between them, so more of them change nothing. In a finite set each line counts once.",
                )}
                {choose(
                  "lines",
                  "Lines drawn",
                  lineChoices.map((n) => [n, count(n)]),
                )}
              </>
            )}
            {density && (
              <>
                <h3 className="garden-section">For comparison</h3>
                {choose(
                  "kernel",
                  "Blur",
                  [
                    ["compact", "Compact, as recommended"],
                    ["gaussian", "Gaussian of the same spread"],
                    ["strokes", "None: count the strokes"],
                  ],
                  "The compact blur ends at its radius, so a gap stays empty. A Gaussian never quite ends. Counted strokes make a step at every edge.",
                )}
              </>
            )}
            <div className="density-row">
              {preparing ? (
                <button onClick={cancel}>Cancel</button>
              ) : (
                <button onClick={() => void prepare()} disabled={!!error}>
                  Prepare solid
                </button>
              )}
              <button
                disabled={!done}
                onClick={() =>
                  saveFile(
                    new Blob([prepared!.solid.package as BlobPart], {
                      type: "model/3mf",
                    }),
                    `density-${settings.study}${prepared!.solid.validated ? "" : "-not-validated"}.3mf`,
                  )
                }
              >
                Save 3MF
              </button>
            </div>
            <p className="note" role="status">
              {preparing
                ? "Preparing the solid…"
                : done
                  ? prepared.solid.validated
                    ? "Prepared: every required check passes."
                    : "Prepared, not validated: a required check fails."
                  : ""}
            </p>
            {error && (
              <p className="note error" role="alert">
                {error}
              </p>
            )}
            {done && (
              <section aria-labelledby="density-report">
                <h3 id="density-report" className="garden-section">
                  As prepared
                </h3>
                <dl className="density-readouts">
                  <dt>Mesh</dt>
                  <dd>
                    {count(prepared.solid.triangles.length / 3)} triangles
                  </dd>
                  <dt>Volume</dt>
                  <dd>{readout(prepared.solid.mesh.volume / 1000, 4)} cm³</dd>
                  <dt>Prepared in</dt>
                  <dd data-testid="density-cost">
                    {readout(prepared.ms / 1000, 3)} s
                    {prepared.solid.stats.memory
                      ? `, ${mebibytes(Math.round(prepared.solid.stats.memory / 2 ** 20) * 2 ** 20)} in the worker`
                      : ""}
                  </dd>
                </dl>
                <PlaqueChecks title="Checks" checks={prepared.solid.checks} />
              </section>
            )}
          </aside>
          <section className="workspace-stage" aria-label="The relief">
            <div className="workspace-figure">
              <div className="garden-view workspace-view paths-view">
                <div className="paths-frame">
                  <canvas
                    ref={canvas}
                    className="paths-canvas"
                    role="img"
                    aria-label="The relief under a low light"
                    aria-busy={!!shown && shown.settings !== settings}
                    data-triangles={s ? s.triangles.length / 3 : undefined}
                    data-blur={shown?.settings.blur}
                    data-zoom={turn.zoom.toFixed(3)}
                    data-ms={shown ? Math.round(shown.ms) : undefined}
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
                </div>
              </div>
              <div className="workspace-notes">
                {density && (
                  <Slide
                    label="Blur radius"
                    value={settings.blur}
                    text={mm(settings.blur)}
                    min={0.8}
                    max={8}
                    step={0.1}
                    onChange={(v) => set("blur", v)}
                  />
                )}
                <div className="density-row">
                  <button onClick={() => setTurn(low)}>Low view</button>
                  <button onClick={() => setTurn(profile)}>In profile</button>
                  <button onClick={() => setTurn(above)}>From above</button>
                </div>
                <Slide
                  label="Light from"
                  value={bearing}
                  text={`${bearing}°`}
                  min={0}
                  max={359}
                  step={1}
                  onChange={setBearing}
                />
                {density && (
                  <>
                    <Slide
                      label="Section turned"
                      value={settings.section}
                      text={`${settings.section}°`}
                      min={0}
                      max={179}
                      step={1}
                      onChange={(v) => set("section", v)}
                    />
                    {r && (
                      <Section
                        section={r.section}
                        contacts={r.contacts ?? []}
                        full={r.full}
                        transfer={shown!.settings.transfer}
                        fill={mix(crest, palette.bg, 0.35)}
                        other={palette.line}
                        mark={palette.derived}
                      />
                    )}
                    {r && (
                      <dl className="density-readouts">
                        <dt>Even density</dt>
                        <dd>{readout(r.even, 3)} lines/mm</dd>
                        <dt>Full height at</dt>
                        <dd>
                          {readout(r.full, 3)} lines/mm,{" "}
                          {times(r.full / r.even)} even
                        </dd>
                        <dt>Densest</dt>
                        <dd>
                          {readout(r.peak, 3)} lines/mm,{" "}
                          {times(r.peak / r.even)} even
                        </dd>
                        <dt>Cut off at the top</dt>
                        <dd>{readout(100 * r.clipped, 2)}% of the plaque</dd>
                        <dt>Lines blurred</dt>
                        <dd>
                          {count(r.lines)} for {count(r.drawn)} drawn
                          {r.resolved ? "" : ", too few for this blur"}
                        </dd>
                      </dl>
                    )}
                  </>
                )}
              </div>
            </div>
          </section>
        </div>
      </dialog>
    </div>
  );
}

// The surface along the section, with the other transfer's height over it and
// a mark where the study's own envelope crosses. Heights are drawn larger
// than lengths.
function Section({
  section,
  contacts,
  full,
  transfer,
  fill,
  other,
  mark,
}: {
  section: number[];
  contacts: number[];
  full: number;
  transfer: "linear" | "log";
  fill: string;
  other: string;
  mark: string;
}) {
  const n = section.length - 1;
  const line = (t: "linear" | "log") =>
    section
      .map((v, i) => `L${(1000 * i) / n} ${98 - 92 * share(t, v / full)}`)
      .join("");
  const compared = transfer === "log" ? "linear" : "log";
  return (
    <>
      <svg
        className="density-section"
        viewBox="0 0 1000 100"
        preserveAspectRatio="none"
        role="img"
        aria-label="The surface's height along the section"
        data-testid="density-section"
      >
        <path fill={fill} d={`M0 100${line(transfer)}L1000 100Z`} />
        <path
          fill="none"
          stroke={other}
          strokeWidth={1.5}
          vectorEffect="non-scaling-stroke"
          d={line(compared).replace("L", "M")}
        />
        {contacts.map((x) => (
          <path
            key={x}
            fill="none"
            stroke={mark}
            strokeWidth={2}
            strokeDasharray="4 3"
            vectorEffect="non-scaling-stroke"
            d={`M${500 + (1000 * x) / diameter} 0V100`}
          />
        ))}
      </svg>
      <ul className="density-key">
        <li>
          <i style={{ borderTopColor: fill, borderTopWidth: 10 }} />
          This surface
        </li>
        <li>
          <i style={{ borderTopColor: other }} />
          {compared === "log" ? "With the logarithm" : "In proportion"}
        </li>
        {contacts.length > 0 && (
          <li>
            <i style={{ borderTopColor: mark, borderTopStyle: "dashed" }} />
            The envelope itself
          </li>
        )}
      </ul>
    </>
  );
}
