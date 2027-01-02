// #799's research page, opened only by ?research=799: the notebook's framed
// ribbon as a band of material through the real engine, worker and checks,
// with its edge to follow, and what goes wrong at a bad seam beside it. Not
// a feature; #800 designs that.
import { useEffect, useMemo, useRef, useState } from "react";
import { EngineClient } from "../engine-client";
import { saveFile } from "../export-image";
import { count, readout } from "../number-format";
import { createMeshViewer, type Turn } from "../paths/viewer";
import { defaultProfile } from "../print-settings";
import type { SurfaceSolid, SurfaceSolidRequest } from "../surfaces/model";
import { useTheme } from "../useTheme";
import "./ribbon.css";

type Ribbon = {
  closed: boolean;
  turned: boolean;
  width: number;
  length: number;
  edgeLength: number;
  seam: number;
  holonomy: number;
  mismatch: number;
  closes: [number, number];
  circuits: number;
  linking: number;
  stations: number;
};
type Solid = SurfaceSolid & { ribbon: Ribbon };
type State = {
  piece: string;
  twist: number;
  width: number;
  thickness: number;
  size: number;
  edge: "square" | "round";
};
type Piece = {
  label: string;
  note: string;
  curve: "circle" | "trefoil";
  twist: number;
  width: number;
  size: number;
  closure?: "seam";
  glue?: "plain" | "forced";
  gap?: number;
};
// As physical/ribbonreport_test.go's ribbonCases.
const pieces: Record<string, Piece> = {
  mobius: {
    label: "Half twist: one edge",
    note: "Follow the edge once round and you are on the other side of the strip. Go round again to come back.",
    curve: "circle",
    twist: 0.5,
    width: 0.25,
    size: 100,
  },
  circle: {
    label: "No twist: two edges",
    note: "Once round and you are back. The other edge is never touched.",
    curve: "circle",
    twist: 0,
    width: 0.25,
    size: 100,
  },
  full: {
    label: "Full twist: two linked edges",
    note: "Twisted, yet it still has two edges. Each winds once about the other.",
    curve: "circle",
    twist: 1,
    width: 0.25,
    size: 100,
  },
  trefoil: {
    label: "Trefoil: return angle spread",
    note: "Carried round this knot, the frame comes back turned by 121°. Spreading that along the knot closes the strip.",
    curve: "trefoil",
    twist: 0,
    width: 0.3,
    size: 140,
  },
  "trefoil-half": {
    label: "Trefoil: with a half twist",
    note: "A knotted strip with one edge.",
    curve: "trefoil",
    twist: 0.5,
    width: 0.3,
    size: 140,
  },
  seam: {
    label: "Trefoil: seam left open",
    note: "The ends arrive turned by 121° and do not meet. Not joined, and named where it happens.",
    curve: "trefoil",
    twist: 0,
    width: 0.3,
    size: 140,
    closure: "seam",
  },
  gap: {
    label: "Trefoil: the same seam, cut open 4 mm",
    note: "One way to keep the seam as the notebook draws it: an open strip with sealed ends.",
    curve: "trefoil",
    twist: 0,
    width: 0.3,
    size: 140,
    closure: "seam",
    gap: 4,
  },
  forced: {
    label: "Trefoil: the same seam, forced shut",
    note: "The mesh is closed and sound. Only the seam and wall checks see the neck.",
    curve: "trefoil",
    twist: 0,
    width: 0.3,
    size: 140,
    closure: "seam",
    glue: "forced",
  },
  plain: {
    label: "Half twist: joined without turning over",
    note: "The last step undoes the whole half turn and pinches the strip to a thread.",
    curve: "circle",
    twist: 0.5,
    width: 0.25,
    size: 100,
    glue: "plain",
  },
  wide: {
    label: "Trefoil: too wide",
    note: "The seam is good. The strip passes through its own neighbors.",
    curve: "trefoil",
    twist: 0,
    width: 0.85,
    size: 140,
  },
};
const opening = (piece: string): State => {
  const { twist, width, size } = pieces[piece];
  return { piece, twist, width, size, thickness: 3, edge: "square" };
};
const origin = { x: 0, y: 0, z: 0 };
// The notebook's own framed study.
const study = (s: State) => {
  const p = pieces[s.piece];
  const frame = {
    kind: "rotation-minimizing",
    reference:
      p.curve === "circle" ? { x: 1, y: 0, z: 0 } : { x: 0, y: 0, z: 1 },
    angle: 0,
    twist: s.twist,
    offset: 0,
    width: s.width,
    strands: 0,
    closure: p.closure ?? "distribute",
  };
  return p.curve === "circle"
    ? {
        format: "harmonic",
        construction: "framed",
        samples: 480,
        lines: 12,
        harmonic: {
          center: origin,
          terms: [
            {
              frequency: 1,
              cosine: { x: 1, y: 0, z: 0 },
              sine: { x: 0, y: 1, z: 0 },
            },
          ],
          min: 0,
          max: 2 * Math.PI,
        },
        frame,
      }
    : {
        format: "torus",
        construction: "framed",
        p: 2,
        q: 3,
        radius: 2,
        tube: 0.8,
        samples: 720,
        lines: 12,
        frame,
      };
};
const request = (s: State) => {
  const p = pieces[s.piece];
  return {
    version: 1,
    source: { kind: "ribbon", ribbon: study(s), name: p.label },
    treatment: "shell",
    side: "symmetric",
    thickness: s.thickness,
    size: s.size,
    tolerance: 0.05,
    ribbon: {
      edge: s.edge,
      ...(p.glue && { glue: p.glue }),
      ...(p.gap && { gap: p.gap }),
    },
    profile: defaultProfile("bambu-x1c-0.4"),
  } as unknown as SurfaceSolidRequest;
};
type RGB = [number, number, number];
const views: Record<string, Turn> = {
  "Three quarters": { yaw: 0.6, pitch: 0.6, zoom: 1.5 },
  "At the seam": { yaw: -Math.PI / 2, pitch: 0.25, zoom: 2.6 },
  Above: { yaw: 0, pitch: 1.5, zoom: 1.5 },
};

// The solid with a small octahedron at each marker, drawn as a part of its
// own, and every triangle's place along the edge as its part.
function marked(solid: Solid) {
  const at = solid.markers.map((m) => m.at);
  const r = 0.02 * Math.max(...solid.dimensions);
  const nv = solid.vertices.length / 3;
  const corners = [
    [1, 0, 0],
    [0, 1, 0],
    [-1, 0, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
  ];
  const faces = [0, 1, 2, 3].flatMap((k) => [
    [k, (k + 1) % 4, 4],
    [(k + 1) % 4, k, 5],
  ]);
  const vertices = new Float64Array(solid.vertices.length + 18 * at.length);
  vertices.set(solid.vertices);
  const triangles = new Int32Array(solid.triangles.length + 24 * at.length);
  triangles.set(solid.triangles);
  at.forEach((p, k) => {
    corners.forEach((c, j) =>
      c.forEach((v, a) => {
        vertices[3 * (nv + 6 * k + j) + a] = p[a] + r * v;
      }),
    );
    faces.flat().forEach((j, i) => {
      triangles[solid.triangles.length + 24 * k + i] = nv + 6 * k + j;
    });
  });
  return { vertices, triangles };
}

export default function Research() {
  const dark = useTheme().dark;
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewer = useRef<ReturnType<typeof createMeshViewer> | null>(null);
  const [s, setS] = useState(() => opening("mobius"));
  const [solid, setSolid] = useState<Solid>();
  const [status, setStatus] = useState("");
  const [refusal, setRefusal] = useState("");
  const [turn, setTurn] = useState(views["Three quarters"]);
  const [trips, setTrips] = useState(0.35);
  const [playing, setPlaying] = useState(false);
  const [resized, setResized] = useState(0);
  const drag = useRef<[number, number] | null>(null);
  const [running, setRunning] = useState<EngineClient>();
  const canceled = useRef(false);

  useEffect(() => {
    viewer.current = createMeshViewer(canvas.current!);
    const watch = new ResizeObserver(() => setResized((n) => n + 1));
    watch.observe(canvas.current!);
    return () => {
      watch.disconnect();
      viewer.current?.dispose();
    };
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
      .surfaceSolid(request(s))
      .then(({ result }) => {
        if (!live) return;
        setSolid(result as Solid);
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

  const ribbon = solid?.ribbon;
  // One trip comes home on a strip with two edges, two on a Möbius band. An
  // open strip's edge turns the corner at each end.
  const longest = ribbon && (ribbon.turned || !ribbon.closed) ? 2 : 1;
  const travelled = Math.min(trips, longest);
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.max(0, now - last);
      last = now;
      setTrips((t) => (t + dt / 9000) % longest);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [playing, longest]);

  const shape = useMemo(() => (solid ? marked(solid) : undefined), [solid]);
  const paper: RGB = dark ? [0.04, 0.08, 0.09] : [0.95, 0.94, 0.92];
  // The inks: the faces, the edge ahead, the edge behind, the traveler and a
  // trouble spot.
  useEffect(() => {
    const v = viewer.current;
    if (!v) return;
    if (!solid || !shape) {
      v.upload(new Float64Array(0), new Int32Array(0), new Int32Array(0), []);
      return;
    }
    const n = solid.ribbon.stations;
    const nt = shape.triangles.length / 3;
    const ink = new Int32Array(nt);
    const at = travelled * n;
    for (let t = 0; t < nt; t++) {
      if (t >= solid.parts.length) {
        ink[t] = 4;
        continue;
      }
      if (!solid.parts[t]) continue;
      // From whichever edge the opening view shows: a circle's inner one,
      // a trefoil's upper one.
      const from = pieces[s.piece].curve === "circle" ? 0 : n;
      const place = (solid.parts[t] - 1 + from) % (2 * n);
      // An open strip's second side is walked back from the far end.
      const along =
        place < n || solid.ribbon.turned ? place : n + (2 * n - 1 - place);
      const reached = solid.ribbon.closed && !solid.ribbon.turned && place >= n;
      ink[t] = reached || along > at ? 1 : at - along < n / 40 ? 3 : 2;
    }
    v.upload(shape.vertices, shape.triangles, ink, [
      dark ? [0.34, 0.55, 0.56] : [0.42, 0.62, 0.62],
      dark ? [0.2, 0.27, 0.29] : [0.28, 0.36, 0.38],
      [0.93, 0.55, 0.2],
      [1, 0.9, 0.45],
      [0.85, 0.16, 0.16],
    ]);
  }, [solid, shape, travelled, dark, s.piece]);
  useEffect(() => {
    const v = viewer.current;
    if (!v) return;
    // A narrow drawing fits the piece's width.
    const { clientWidth: w, clientHeight: h } = canvas.current!;
    v.draw(
      { ...turn, zoom: turn.zoom * Math.min(1, w / h / 1.1) },
      paper,
      true,
    );
  }, [solid, shape, travelled, turn, dark, resized]);

  const p = pieces[s.piece];
  const number = (
    key: "twist" | "width" | "thickness" | "size",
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
    <div className={dark ? "app dark ribbon-page" : "app ribbon-page"}>
      <div className="ribbon" role="main">
        <h1>Follow the edge (research)</h1>
        <div className="ribbon-controls">
          <label>
            Piece
            <select
              value={s.piece}
              onChange={(e) => setS(opening(e.target.value))}
            >
              {Object.entries(pieces).map(([k, { label }]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Edge
            <select
              value={s.edge}
              onChange={(e) =>
                setS({ ...s, edge: e.target.value as State["edge"] })
              }
            >
              <option value="square">Square</option>
              <option value="round">Round</option>
            </select>
          </label>
        </div>
        <p className="ribbon-note">{p.note}</p>
        <canvas
          ref={canvas}
          aria-label="The ribbon; drag to turn it"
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
                -1.5,
                Math.min(1.5, t.pitch + (e.clientY - y) * 0.008),
              ),
            }));
          }}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
        />
        <label className="ribbon-follow">
          Trips along the edge: {readout(travelled, 3)} of {longest}
          <input
            type="range"
            min={0}
            max={longest}
            step={0.005}
            value={travelled}
            onChange={(e) => {
              setPlaying(false);
              setTrips(Number(e.target.value));
            }}
          />
        </label>
        <div className="ribbon-actions">
          <button
            type="button"
            className="ribbon-play"
            onClick={() => setPlaying(!playing)}
          >
            {playing ? "Pause" : "Follow"}
          </button>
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
              setStatus("Canceled");
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!solid || !!running}
            onClick={() =>
              solid &&
              saveFile(
                new Blob([solid.package as BlobPart], { type: "model/3mf" }),
                `ribbon-${s.piece}.3mf`,
              )
            }
          >
            Save 3MF
          </button>
        </div>
        <p role="status">{status}</p>
        {refusal && <p className="ribbon-refusal">{refusal}</p>}
        {failed.length > 0 && (
          <div className="ribbon-refusal">
            <p>Not printable as it is (red marks show where):</p>
            <ul>
              {failed.map((c) => (
                <li key={c.id}>
                  {c.label}: {c.detail}. {c.hint}
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="ribbon-controls">
          {number("twist", "Twist (turns)", -3, 3, 0.05)}
          {number("width", "Half-width (study units)", 0.05, 1.2, 0.01)}
          {number("thickness", "Thickness (mm)", 1, 10, 0.2)}
          {number("size", "Size (mm)", 40, 240, 5)}
        </div>
        {ribbon && solid && (
          <table>
            <tbody>
              <tr>
                <th scope="row">Edges</th>
                <td />
                <td>
                  {ribbon.closed
                    ? `${ribbon.circuits}, ${readout(ribbon.edgeLength / ribbon.circuits, 4)} mm each, along a ${readout(ribbon.length, 4)} mm curve`
                    : "an open strip: one, round both ends"}
                </td>
              </tr>
              <tr>
                <th scope="row">Edge about the curve</th>
                <td />
                <td>
                  {ribbon.closed
                    ? `winds ${readout(ribbon.linking, 3)} before it returns (positive: right-handed)`
                    : "not closed"}
                </td>
              </tr>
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
