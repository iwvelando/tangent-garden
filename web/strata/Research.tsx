// #782's research page, opened only by ?research=782: one loop's history,
// filled or as ridges, through the real solver, worker and mesh, with what
// nests and what does not. Not a feature; #783 designs that.
import { useEffect, useRef, useState } from "react";
import { EngineClient } from "../engine-client";
import { exampleLeafPoints } from "../example-leaf";
import { saveFile } from "../export-image";
import { count, percent, readout } from "../number-format";
import { createMeshViewer, type Turn } from "../paths/viewer";
import { defaultProfile } from "../print-settings";
import type { ShortenRequest } from "../shorten/model";
import { useTheme } from "../useTheme";
import "./strata.css";

export type StrataRequest = {
  version: 1;
  name: string;
  source: Omit<ShortenRequest, "times">;
  schedule: string;
  count: number;
  form: string;
  order: string;
  heights: string;
  high: number;
  diameter: number;
  design: {
    treatment: "raised";
    line: number;
    floor: number;
    relief: number;
    simplify: boolean;
  };
  profile: ReturnType<typeof defaultProfile>;
  overlap: boolean;
};
export type StrataSolid = {
  validated: boolean;
  checks: {
    label: string;
    status: string;
    required: boolean;
    detail: string;
  }[];
  top: number;
  levels: { Rest: number };
  stats: { triangles: number; memory: number };
  strata: {
    nested: boolean;
    reason?: string;
    strata: {
      share: number;
      square: number;
      radius: number;
      top: number;
      layer: number;
      shown: number;
      error: number;
    }[];
    steps: { relation: string; gap: number; beyond: number; outside: number }[];
  };
  vertices: Float64Array;
  triangles: Int32Array;
  package: Uint8Array;
};

// A drawn leaf whose cleft is two thirds of its height deep.
const cleft = [
  [0, -0.42],
  [0.09, -0.38],
  [0.13, -0.28],
  [0.13, 0.3],
  [0.16, 0.85],
  [0.28, 1.3],
  [0.65, 1.5],
  [1.15, 1.3],
  [1.6, 0.85],
  [1.85, 0.3],
  [1.7, -0.1],
  [1.2, -0.25],
  [0.75, -0.55],
  [0.35, -1],
  [0.1, -1.55],
  [-0.15, -1.5],
  [-0.45, -0.95],
  [-0.8, -0.5],
  [-1.2, -0.2],
  [-1.65, -0.1],
  [-1.8, 0.25],
  [-1.6, 0.8],
  [-1.2, 1.25],
  [-0.7, 1.5],
  [-0.3, 1.35],
  [-0.17, 0.9],
  [-0.13, 0.3],
  [-0.13, -0.28],
  [-0.09, -0.38],
].map(([x, y]) => ({ x, y }));
const bloom = (petals: number, depth: number): StrataRequest["source"] => ({
  bloom: {
    seed: {
      radius: 1,
      petals,
      depth,
      ruffles: 0,
      ruffle: 0,
      phase: 0,
      centerX: 0,
      centerY: 0,
    },
    nodes: 512,
    tau: 0.0025,
    horizon: 0.999,
  },
});
const drawn = (points: readonly { x: number; y: number }[]) => ({
  loop: { loop: { points: [...points] }, horizon: 0.999 },
});
// A C that draws back around its hollow and ends inside it, outside itself.
const thickC = [1, 0.6].flatMap((r) =>
  Array.from({ length: 60 }, (_, i) => {
    const a = 0.5 + ((2 * Math.PI - 1) * i) / 59;
    const b = r < 1 ? 2 * Math.PI - a : a;
    return { x: r * Math.cos(b), y: r * Math.sin(b) };
  }),
);
const loops: Record<string, [string, StrataRequest["source"]]> = {
  flower: ["A flower", bloom(5, 0.3)],
  trefoil: ["A trefoil", bloom(3, 0.5)],
  leaf: ["The example leaf, as drawn", drawn(exampleLeafPoints)],
  cleft: ["A leaf with a deep cleft", drawn(cleft)],
  c: ["A thick C", drawn(thickC)],
  circle: ["A circle", bloom(0, 0)],
};
const choices = {
  form: {
    ridges: "Ridges",
    filled: "Filled terraces",
    overlap: "Filled although they cross",
  },
  schedule: {
    seed: "Evenly from the first outline",
    inside: "The first outline, then only times inside it",
    inward: "Only once every point moves inward",
  },
  order: { up: "Later outlines higher", down: "First outline highest" },
  heights: { steps: "Even steps", time: "In proportion to time" },
};
const openings: Record<string, Turn> = {
  Tilted: { yaw: 0.5, pitch: 0.6, zoom: 1.7 },
  Above: { yaw: 0, pitch: 1.55, zoom: 1.35 },
};
type RGB = [number, number, number];

export default function Research() {
  const dark = useTheme().dark;
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewer = useRef<ReturnType<typeof createMeshViewer> | null>(null);
  const [q, setQ] = useState({
    loop: "flower",
    form: "ridges",
    schedule: "seed",
    order: "up",
    heights: "steps",
    count: 6,
  });
  const [solid, setSolid] = useState<StrataSolid>();
  const [status, setStatus] = useState("");
  const [refusal, setRefusal] = useState("");
  const [turn, setTurn] = useState(openings.Tilted);
  const drag = useRef<[number, number] | null>(null);
  const [running, setRunning] = useState<EngineClient>();
  const canceled = useRef(false);

  useEffect(() => {
    viewer.current = createMeshViewer(canvas.current!);
    return () => viewer.current?.dispose();
  }, []);
  useEffect(() => {
    const client = new EngineClient();
    let live = true;
    canceled.current = false;
    setRunning(client);
    setRefusal("");
    setStatus("Working…");
    const start = performance.now();
    client
      .strata({
        version: 1,
        name: `${loops[q.loop][0]}, ${q.form}`,
        source: loops[q.loop][1],
        schedule: q.schedule,
        count: q.count,
        form: q.form === "ridges" ? "ridges" : "filled",
        overlap: q.form === "overlap",
        order: q.order,
        heights: q.heights,
        high: 10,
        diameter: 200,
        design: {
          treatment: "raised",
          line: 2,
          floor: 1.6,
          relief: 1.2,
          simplify: q.form === "ridges",
        },
        profile: defaultProfile("bambu-x1c-0.4"),
      })
      .then(({ result }) => {
        if (!live) return;
        setSolid(result);
        setStatus(
          `Ready in ${readout((performance.now() - start) / 1000, 2)} s, ${count(Math.round(result.stats.memory / 2 ** 20))} MiB in the worker`,
        );
      })
      .catch((e: Error) => {
        if (!live || canceled.current) return;
        setSolid(undefined);
        setStatus("");
        setRefusal(e.message);
      })
      .finally(() => {
        client.dispose();
        if (live) setRunning(undefined);
      });
    return () => {
      live = false;
      client.dispose();
    };
  }, [q]);
  const paper: RGB = dark ? [0.04, 0.08, 0.09] : [0.95, 0.94, 0.92];
  useEffect(() => {
    const v = viewer.current;
    if (!v) return;
    if (solid) {
      const low: RGB = [0.13, 0.42, 0.42],
        high: RGB = [0.95, 0.72, 0.36],
        floor: RGB = dark ? [0.24, 0.28, 0.29] : [0.8, 0.79, 0.76];
      const rest = solid.levels.Rest;
      v.upload(
        solid.vertices,
        solid.triangles,
        new Int32Array(solid.triangles.length / 3),
        [floor],
        0,
        (_, z) => {
          if (z <= rest + 1e-6) return floor;
          const f = (z - rest) / (solid.top - rest);
          return low.map((c, k) => c + f * (high[k] - c)) as RGB;
        },
      );
    }
    v.draw(turn, paper, true, undefined, false, [-0.62, 0.62, 0.48]);
  }, [solid, turn, dark]);
  const pick = (key: keyof typeof choices, label: string) => (
    <label>
      {label}
      <select
        value={q[key]}
        onChange={(e) => setQ({ ...q, [key]: e.target.value })}
      >
        {Object.entries(choices[key]).map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
  const s = solid?.strata;
  return (
    <div className={dark ? "app dark strata-page" : "app strata-page"}>
      <div className="strata" role="main">
        <h1>A loop’s history in relief (research)</h1>
        <div className="strata-controls">
          <label>
            Loop
            <select
              value={q.loop}
              onChange={(e) => setQ({ ...q, loop: e.target.value })}
            >
              {Object.entries(loops).map(([v, [text]]) => (
                <option key={v} value={v}>
                  {text}
                </option>
              ))}
            </select>
          </label>
          {pick("form", "Form")}
          {pick("schedule", "Times")}
          {pick("order", "Direction")}
          {pick("heights", "Heights")}
          <label>
            Outlines
            <input
              type="number"
              min={2}
              max={24}
              value={q.count}
              onChange={(e) => setQ({ ...q, count: Number(e.target.value) })}
            />
          </label>
        </div>
        <p role="status">{status}</p>
        {refusal && <p className="strata-refusal">{refusal}</p>}
        {s?.reason && (
          <p className="strata-note">These times do not nest. {s.reason}</p>
        )}
        {s && !s.reason && (
          <p className="strata-note">
            Every outline lies inside the one before it.
          </p>
        )}
        <canvas
          ref={canvas}
          aria-label="The relief; drag to turn it"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = [e.clientX, e.clientY];
          }}
          onPointerMove={(e) => {
            if (!drag.current) return;
            const [x, y] = drag.current;
            drag.current = [e.clientX, e.clientY];
            setTurn((t) => ({
              ...t,
              yaw: t.yaw + (e.clientX - x) * 0.008,
              pitch: Math.max(
                0,
                Math.min(Math.PI / 2, t.pitch + (e.clientY - y) * 0.008),
              ),
            }));
          }}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
        />
        <div className="strata-actions">
          {Object.entries(openings).map(([name, t]) => (
            <button key={name} type="button" onClick={() => setTurn(t)}>
              {name}
            </button>
          ))}
          <button
            type="button"
            disabled={!running}
            onClick={() => {
              canceled.current = true;
              running?.dispose();
              setRunning(undefined);
              setStatus("Canceled");
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!solid}
            onClick={() =>
              solid &&
              saveFile(
                new Blob([solid.package as BlobPart], { type: "model/3mf" }),
                `history-${q.loop}-${q.form}.3mf`,
              )
            }
          >
            Save 3MF
          </button>
        </div>
        {s && (
          <div className="strata-table">
            <table>
              <thead>
                <tr>
                  <th>Time / extinction</th>
                  <th>Time on the plaque (mm²)</th>
                  <th>Equal-area radius (mm)</th>
                  <th>Top (mm)</th>
                  <th>Layer</th>
                  <th>Its edge showing</th>
                  <th>Against the one before</th>
                </tr>
              </thead>
              <tbody>
                {s.strata.map((r, k) => {
                  const p = s.steps[k - 1];
                  return (
                    <tr key={k}>
                      <td>{readout(r.share, 3)}</td>
                      <td>{readout(r.square, 4)}</td>
                      <td>{readout(r.radius, 3)}</td>
                      <td>{readout(r.top, 3)}</td>
                      <td>{r.layer}</td>
                      <td>{percent(r.shown)}</td>
                      <td>
                        {!p
                          ? "—"
                          : p.relation === "inside"
                            ? `inside, ${readout(p.gap, 2)} mm at the narrowest`
                            : p.relation === "cross"
                              ? `crosses: ${percent(p.outside)} outside, up to ${readout(p.beyond, 2)} mm`
                              : p.relation}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p>
              {solid.validated
                ? "Every required check passes."
                : "A required check fails: " +
                  solid.checks
                    .filter((c) => c.required && c.status !== "pass")
                    .map((c) => `${c.label} (${c.detail})`)
                    .join("; ")}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
