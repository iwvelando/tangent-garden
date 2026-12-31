// #793's research page, opened only by ?research=793: a stopped flow as a
// printable tube through the real solver, worker and checks, with the hero,
// its counterexamples and its bases side by side. Not a feature; #794 designs
// that.
import { useEffect, useRef, useState } from "react";
import { EngineClient } from "../engine-client";
import { saveFile } from "../export-image";
import { count, readout } from "../number-format";
import type { PathSolid, PathSolidRequest } from "../paths/model";
import { createMeshViewer, type Turn } from "../paths/viewer";
import { defaultProfile } from "../print-settings";
import { useTheme } from "../useTheme";
import "./flight.css";

type Seed = [number, number, number];
type Recipe = {
  label: string;
  note: string;
  field: { x: string; y: string; z: string; a: number; escape: number };
  seeds: Seed[];
  end: number;
  longest: number;
  turn: Seed;
  size: number;
  diameter: number;
  posts: number[];
};
const lorenz = {
  x: "10*(y-x)",
  y: "x*(a-z)-y",
  z: "x*y-8/3*z",
  a: 28,
  escape: 200,
};
const vortex = { x: "-y", y: "x", z: "a", a: 1, escape: 50 };
const ring: Seed[] = [
  [1, 0, 0],
  [0, 1, 0],
  [-1, 0, 0],
  [0, -1, 0],
];
// As physical/flightreport_test.go's flightCases.
const recipes: Record<string, Recipe> = {
  six: {
    label: "Two Wings of Chaos: three turns on each wing",
    note: "The recommended piece. Stop it later and its strands meet.",
    field: lorenz,
    seeds: [[-1.32, -2.43, 13.43]],
    end: 4.5,
    longest: 8,
    turn: [-24, -16, 0],
    size: 180,
    diameter: 6,
    posts: [0.0367, 0.8643],
  },
  eleven: {
    label: "Eleven turns, thin",
    note: "Every check passes, yet by the beam estimate it bends centimeters under its own weight.",
    field: lorenz,
    seeds: [[-10.7, -15.43, 23.06]],
    end: 7.89,
    longest: 10,
    turn: [0, -12, 0],
    size: 220,
    diameter: 4.8,
    posts: [],
  },
  vortex: {
    label: "A rising vortex at 45 degrees",
    note: "Four helices, one turn each. Prints without support.",
    field: vortex,
    seeds: ring,
    end: 2 * Math.PI,
    longest: 4 * Math.PI,
    turn: [0, 0, 0],
    size: 160,
    diameter: 7,
    posts: [],
  },
};
type State = {
  recipe: string;
  end: number;
  size: number;
  diameter: number;
  base: "feet" | "whole" | "none";
  posts: boolean;
};
const opening = (recipe: string): State => {
  const r = recipes[recipe];
  return {
    recipe,
    end: r.end,
    size: r.size,
    diameter: r.diameter,
    base: "feet",
    posts: r.posts.length > 0,
  };
};
// The request the worker hands Go: a source kind and two fields the shipped
// workshop does not send.
const request = (s: State) => {
  const r = recipes[s.recipe];
  return {
    version: 1,
    sources: [
      {
        kind: "flight",
        flight: {
          field: {
            ...r.field,
            seeds: r.seeds.map(([x, y, z]) => ({ x, y, z })),
            min: 0,
            max: s.end,
          },
          turn: r.turn,
        },
      },
    ],
    policy: "auto",
    size: s.size,
    diameter: s.diameter,
    clearance: 1,
    tolerance: 0.02,
    ...(s.base !== "none" && {
      base: {
        thickness: s.diameter / 2 + 1,
        sink: s.diameter / 2,
        margin: 4,
        ...(s.base === "feet" && { feet: true }),
      },
      ...(s.posts && {
        posts: r.posts.map((at) => ({ member: 0, at, diameter: s.diameter })),
      }),
    }),
    profile: defaultProfile("bambu-x1c-0.4"),
  } as unknown as PathSolidRequest;
};
const views: Record<string, Turn> = {
  Front: { yaw: 2.25, pitch: 0.12, zoom: 1.5 },
  "Edge on": { yaw: 0.85, pitch: 0.12, zoom: 1.5 },
  Above: { yaw: 0, pitch: 1.5, zoom: 1.3 },
};
type RGB = [number, number, number];

export default function Research() {
  const dark = useTheme().dark;
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewer = useRef<ReturnType<typeof createMeshViewer> | null>(null);
  const [s, setS] = useState(() => opening("six"));
  const [solid, setSolid] = useState<PathSolid & { tip?: number }>();
  const [status, setStatus] = useState("");
  const [refusal, setRefusal] = useState("");
  const [turn, setTurn] = useState(views.Front);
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
      .pathSolid(request(s))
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
  }, [s]);
  const paper: RGB = dark ? [0.04, 0.08, 0.09] : [0.95, 0.94, 0.92];
  useEffect(() => {
    const v = viewer.current;
    if (!v) return;
    if (solid) {
      const tubes: RGB[] = [
        [0.85, 0.48, 0.24],
        [0.2, 0.55, 0.55],
        [0.72, 0.36, 0.5],
        [0.5, 0.55, 0.25],
      ];
      const furniture: RGB = dark ? [0.42, 0.47, 0.5] : [0.66, 0.67, 0.68];
      v.upload(
        solid.vertices,
        solid.triangles,
        solid.parts,
        solid.components.map((c, i) => (c.base ? furniture : tubes[i % 4])),
      );
    } else
      v.upload(new Float64Array(0), new Int32Array(0), new Int32Array(0), []);
    // A narrow drawing fits the piece's width.
    const { clientWidth: w, clientHeight: h } = canvas.current!;
    v.draw(
      { ...turn, zoom: turn.zoom * Math.min(1, w / h / 1.1) },
      paper,
      true,
    );
  }, [solid, turn, dark]);
  const r = recipes[s.recipe];
  const number = (
    key: "end" | "size" | "diameter",
    label: string,
    min: number,
    max: number,
    step: number,
  ) => (
    <label>
      {label}: {readout(s[key], 4)}
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={s[key]}
        onChange={(e) => setS({ ...s, [key]: Number(e.target.value) })}
      />
    </label>
  );
  const failed =
    solid?.checks.filter((c) => c.required && c.status !== "pass") ?? [];
  return (
    <div className={dark ? "app dark flight-page" : "app flight-page"}>
      <div className="flight" role="main">
        <h1>A flight in the hand (research)</h1>
        <div className="flight-controls">
          <label>
            Piece
            <select
              value={s.recipe}
              onChange={(e) => setS(opening(e.target.value))}
            >
              {Object.entries(recipes).map(([k, { label }]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Base
            <select
              value={s.base}
              onChange={(e) =>
                setS({ ...s, base: e.target.value as State["base"] })
              }
            >
              <option value="feet">A disk under its feet</option>
              <option value="whole">A disk under all of it</option>
              <option value="none">None</option>
            </select>
          </label>
          {r.posts.length > 0 && (
            <label>
              Posts
              <select
                value={s.posts && s.base !== "none" ? "yes" : "no"}
                disabled={s.base === "none"}
                onChange={(e) =>
                  setS({ ...s, posts: e.target.value === "yes" })
                }
              >
                <option value="yes">{r.posts.length} posts</option>
                <option value="no">None</option>
              </select>
            </label>
          )}
          {number("end", "Stop time", 1, r.longest, 0.01)}
          {number("size", "Size (mm)", 80, 240, 5)}
          {number("diameter", "Tube (mm)", 2, 10, 0.2)}
        </div>
        <p className="flight-note">{r.note}</p>
        <p role="status">{status}</p>
        {refusal && <p className="flight-refusal">{refusal}</p>}
        {solid && failed.length > 0 && (
          <p className="flight-refusal">
            Not printable as it is:{" "}
            {failed.map((c) => `${c.label}: ${c.detail}`).join("; ")}
          </p>
        )}
        <canvas
          ref={canvas}
          aria-label="The piece; drag to turn it"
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
                -0.2,
                Math.min(Math.PI / 2, t.pitch + (e.clientY - y) * 0.008),
              ),
            }));
          }}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
        />
        <div className="flight-actions">
          {Object.entries(views).map(([name, t]) => (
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
              setSolid(undefined);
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
                `flight-${s.recipe}.3mf`,
              )
            }
          >
            Save 3MF
          </button>
        </div>
        {solid && (
          <table>
            <tbody>
              {solid.checks.map((c) => (
                <tr key={c.id}>
                  <th scope="row">{c.label}</th>
                  <td>{c.status}</td>
                  <td>{c.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
