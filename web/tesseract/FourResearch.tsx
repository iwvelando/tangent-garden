// #550 research preview: true 4D sections and projected frameworks through
// the real worker, shown only with ?research=550. It is evidence for the
// owner's go/no-go, not the P5.2 workshop: no link, nothing saved with a
// study. Each case is a full request from Go's corpus
// (physical.FourCorpus), or the 4D study the preview was opened from. The
// drawing is the prepared solid's own triangles under a turntable that
// never reaches the request, as the 4D notebook's camera never does.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { EngineClient } from "../engine-client";
import { saveFile } from "../export-image";
import { Field, FieldErrorContext } from "../Field";
import { defaultProfiles } from "../lace/physical";
import { count, mebibytes, readout } from "../number-format";
import { axisInks, plotPalette } from "../palette";
import type { CheckItem, PathSolid, PathSolidRequest } from "../paths/model";
import { createMeshViewer, turnBasis, type Turn } from "../paths/viewer";
import { useQuietFocus } from "../quiet-focus";
import {
  ScalarInput,
  ScalarStatus,
  type ScalarDraft,
  type ScalarState,
} from "../ScalarInput";
import { useTheme } from "../useTheme";
import { WorkspaceHeader, useWorkspaceViewport } from "../Workspace";
import type { FourStudy } from "./FourContext";
import {
  configurationName,
  type FourCase,
  type FourRequest,
  type FrameworkMembers,
  type FrameworkSource,
  type SectionSolid,
  type SectionSolidRequest,
} from "./four-print";
import "../garden/garden.css";
import "../paths/paths.css";

const opening: Turn = { yaw: 0.6, pitch: 0.45, zoom: 1 };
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
const planes = ["xy", "xz", "yz", "xw", "yw", "zw"];

type Work =
  | { kind: "section"; q: SectionSolidRequest }
  | { kind: "framework"; q: PathSolidRequest };
type Prepared =
  | { kind: "section"; key: string; result: SectionSolid; prepare: number }
  | { kind: "framework"; key: string; result: PathSolid; prepare: number };

const profile = () => clone(defaultProfiles[0]);
// A study's request: the corpus's settings for its kind over its source.
function fromStudy(study: FourStudy): Work {
  if (study.source.kind === "section")
    return {
      kind: "section",
      q: {
        version: 1,
        source: {
          name: study.name,
          section: clone(study.source.section),
          configuration: "primal",
        },
        size: 80,
        orientation: "auto",
        profile: profile(),
      },
    };
  const shadow = clone(study.source.shadow);
  const pair = shadow.object === "cell24" ? shadow.cell24 : shadow.cell16;
  const p = profile();
  return {
    kind: "framework",
    q: {
      version: 1,
      sources: [
        {
          kind: "framework",
          framework: {
            shadow,
            members: pair?.view === "cell" ? "cell" : "primal",
            crossings: "refuse",
            rest: "hull",
          },
        },
      ],
      policy: "auto",
      size: 120,
      diameter: 3,
      clearance: p.gap,
      tolerance: 0.05,
      profile: p,
    },
  };
}
const fromCase = (c: FourCase): Work =>
  c.kind === "section"
    ? { kind: "section", q: clone(c.section!) }
    : { kind: "framework", q: clone(c.path!) };

export function FourResearch({
  study,
  onReturn,
}: {
  study?: FourStudy;
  onReturn: () => void;
}) {
  const theme = useTheme();
  const dialog = useRef<HTMLDialogElement>(null);
  const quiet = useQuietFocus(dialog);
  const back = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewer = useRef<ReturnType<typeof createMeshViewer> | null>(null);
  const [cases, setCases] = useState<FourCase[]>([]);
  const [name, setName] = useState(study ? studyCase : "meeting-dual-24");
  const [work, setWork] = useState<Work | null>(
    study ? fromStudy(study) : null,
  );
  const [prepared, setPrepared] = useState<Prepared | null>(null);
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
  useEffect(() => {
    scalarClient.current = new EngineClient();
    const c = new EngineClient();
    c.fourCorpus().then(
      (list) => {
        setCases(list);
        if (!study)
          setWork(fromCase(list.find((x) => x.name === "meeting-dual-24")!));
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
  const key = work ? JSON.stringify(work) : "";
  useEffect(() => {
    if (!work) return;
    const id = ++serial.current;
    const timer = setTimeout(() => {
      job.current?.dispose();
      const c = new EngineClient();
      job.current = c;
      const done = (p: Prepared) => {
        if (id !== serial.current) return;
        setPrepared(p);
        setError(null);
      };
      const fail = (e: { message: string; field?: string }) => {
        if (id !== serial.current) return;
        setError({ message: String(e.message), field: e.field, key });
      };
      if (work.kind === "section")
        c.sectionSolid(work.q).then(
          (r) =>
            done({
              kind: "section",
              key,
              result: r.result,
              prepare: r.timings?.prepare ?? NaN,
            }),
          fail,
        );
      else
        c.pathSolid(work.q).then(
          (r) =>
            done({
              kind: "framework",
              key,
              result: r.result,
              prepare: r.timings?.prepare ?? NaN,
            }),
          fail,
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
  const pending = !!work && !current && !refused;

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

  // Places a framework's checks name: its markers, and its joints made for
  // printing, projected as the viewer projects (z up).
  const marks = useMemo(() => {
    if (!prepared || prepared.kind !== "framework" || !canvas.current)
      return [];
    const r = prepared.result;
    const v = r.vertices;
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
    const s = (0.92 * turn.zoom) / radius;
    const places = [
      ...r.markers.map((m) => ({ kind: m.kind, at: m.at })),
      ...(r.framework?.manufactured ?? []).map((m) => ({
        kind: "made",
        at: m.at,
      })),
    ];
    return places.map((m) => {
      const p = [0, 1, 2].map((k) => m.at[k] - c[k]);
      const dot = (a: number[]) => a[0] * p[0] + a[1] * p[1] + a[2] * p[2];
      const x = (dot(b.right) * s) / Math.max(aspect, 1),
        y = dot(b.up) * s * Math.min(aspect, 1);
      return { kind: m.kind, x: ((x + 1) / 2) * 100, y: ((1 - y) / 2) * 100 };
    });
  }, [prepared, turn]);

  const choose = (next: string) => {
    setName(next);
    const c = cases.find((x) => x.name === next);
    const w = next === studyCase && study ? fromStudy(study) : c && fromCase(c);
    if (w) setWork(w);
    retained.current.clear();
    generation.current++;
    setTurn(opening);
  };
  const editSection = (f: (q: SectionSolidRequest) => void) =>
    setWork((w) => {
      if (!w || w.kind !== "section") return w;
      const q = clone(w.q);
      f(q);
      return { kind: "section", q };
    });
  const editFrame = (f: (q: PathSolidRequest, s: FrameworkSource) => void) =>
    setWork((w) => {
      if (!w || w.kind !== "framework") return w;
      const q = clone(w.q);
      const src = q.sources[0];
      if (src.kind === "framework") f(q, src.framework);
      return { kind: "framework", q };
    });
  // The 4D definition either kind reads.
  const editFour = (f: (r: FourRequest) => void) =>
    setWork((w) => {
      if (!w) return w;
      const n = clone(w);
      if (n.kind === "section") f(n.q.source.section);
      else if (n.q.sources[0].kind === "framework")
        f(n.q.sources[0].framework.shadow);
      return n;
    });
  const scalar = (
    label: string,
    value: number | undefined,
    set: (v: number) => void,
  ) => (
    <Field label={label} key={`${name}-${label}`}>
      <ScalarInput
        name={label}
        value={value ?? NaN}
        retained={retained.current}
        onChange={(v) => {
          if (Number.isFinite(v)) set(v);
        }}
      />
    </Field>
  );

  const chosen = cases.find((c) => c.name === name);
  const four =
    work?.kind === "section"
      ? work.q.source.section
      : work?.q.sources[0].kind === "framework"
        ? work.q.sources[0].framework.shadow
        : undefined;
  const frame =
    work?.kind === "framework" && work.q.sources[0].kind === "framework"
      ? work.q.sources[0].framework
      : undefined;
  const prefix =
    work?.kind === "section" ? "source.section" : "sources.0.framework.shadow";
  const labels: Record<string, string> = {
    size: "Size (mm)",
    diameter: "Tube diameter (mm)",
    clearance: "Clearance (mm)",
    orientation: "On the bed",
    "source.configuration": "Section of",
    [`${prefix}.slice`]: "Offset h",
    [`${prefix}.distance`]: "4D eye distance",
    "sources.0.framework.members": "Print",
    ...Object.fromEntries(
      planes.map((p, i) => [`${prefix}.angles.${i}`, `Angle ${p}`]),
    ),
  };
  const failing =
    result?.checks.filter((c) => c.required && c.status !== "pass") ?? [];
  const save = () => {
    if (!result) return;
    saveFile(
      new Blob([result.package as BlobPart], { type: "model/3mf" }),
      `${name}-${prepared!.kind}.3mf`,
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
  const d =
    prepared?.kind === "section" ? prepared.result.dimensions : undefined;
  const object = four?.object ?? "cell24";
  const memberLabel = (i: number) =>
    prepared?.kind === "framework"
      ? (prepared.result.members[i]?.label ?? `member ${i + 1}`)
      : "";
  const idLabel = (id: string) => {
    if (prepared?.kind !== "framework") return id;
    const i = prepared.result.members.findIndex((m) => m.id === id);
    return i >= 0 ? memberLabel(i) : id;
  };
  const pointLabel = (id: string) => {
    const [obj, part, , n] = id.split("/");
    if (n === undefined) return id;
    return `${configurationName(obj as "cell24" | "cell16", part as "primal" | "dual")} vertex ${+n + 1}`;
  };
  const coincidenceText: Record<string, string> = {
    point: "edges seen end on",
    vertices: "distinct vertices sharing a shadow",
    edges: "unjoined edges sharing a stretch of shadow",
    "vertex-edge": "vertices shadowed onto an edge",
    crossing: "edges whose shadows cross",
    overlap: "edges from one vertex folded together",
  };

  return (
    <dialog
      ref={dialog}
      className="workspace garden paths"
      aria-labelledby="four-title"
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
        eyebrow={<>Research preview · physical 4D · #550</>}
        title="True sections and projected frameworks"
        titleId="four-title"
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
                A section is the 3D slice of a 4D solid, printed as the convex
                solid it is. A framework is a shadow's edges as tubes, joined
                only where they meet in four dimensions; where the shadow alone
                makes edges cross, that is reported, refused or joined and
                labeled as made for printing.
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
                        {c.kind === "section" ? "Section" : "Framework"} ·{" "}
                        {c.label}
                      </option>
                    ))}
                  <optgroup label="Test fixtures (not for the garden)">
                    {cases
                      .filter((c) => c.fixture)
                      .map((c) => (
                        <option key={c.name} value={c.name}>
                          {c.kind === "section" ? "Section" : "Framework"} ·{" "}
                          {c.label}
                        </option>
                      ))}
                  </optgroup>
                </select>
              </Field>
              {name === studyCase ? (
                <p className="note">
                  The study's {work?.kind === "section" ? "section" : "shadow"},
                  frozen as it was opened: its 4D rotation and{" "}
                  {work?.kind === "section" ? "plane" : "projection"}, never its
                  3D camera.
                </p>
              ) : (
                chosen && <p className="note">{chosen.detail}</p>
              )}
              {work?.kind === "section" && (
                <>
                  <div className="pair">
                    <Field label="Section of">
                      <select
                        value={work.q.source.configuration}
                        onChange={(e) => {
                          const v = e.currentTarget.value as "primal" | "dual";
                          editSection((q) => (q.source.configuration = v));
                        }}
                      >
                        <option value="primal">
                          The {configurationName(object, "primal")}
                        </option>
                        <option value="dual">
                          The {configurationName(object, "dual")}
                        </option>
                      </select>
                    </Field>
                    {scalar("Offset h", four?.slice, (v) =>
                      editFour((r) => (r.slice = v)),
                    )}
                  </div>
                </>
              )}
              {frame && (
                <>
                  <Field label="Print">
                    <select
                      value={frame.members}
                      onChange={(e) => {
                        const v = e.currentTarget.value as FrameworkMembers;
                        editFrame((_, s) => (s.members = v));
                      }}
                    >
                      <option value="cell">
                        The selected cell, its diagonals and spokes
                      </option>
                      <option value="primal">
                        The whole {configurationName(object, "primal")}
                      </option>
                      <option value="dual">
                        The whole {configurationName(object, "dual")}
                      </option>
                      <option value="both">Both whole configurations</option>
                    </select>
                  </Field>
                  <Field label="Where the shadow crosses">
                    <select
                      value={frame.crossings}
                      onChange={(e) => {
                        const v = e.currentTarget.value as "refuse" | "join";
                        editFrame((_, s) => (s.crossings = v));
                      }}
                    >
                      <option value="refuse">
                        Refuse: crossing tubes fail the clearance
                      </option>
                      <option value="join">
                        Join and label as made for printing
                      </option>
                    </select>
                  </Field>
                  {four?.mode === "perspective" &&
                    scalar("4D eye distance", four.distance, (v) =>
                      editFour((r) => (r.distance = v)),
                    )}
                </>
              )}
              <details className="paths-work">
                <summary>4D rotation</summary>
                {[0, 2, 4].map((i) => (
                  <div className="pair" key={i}>
                    {[i, i + 1].map((k) =>
                      scalar(`Angle ${planes[k]}`, four?.angles[k], (v) =>
                        editFour((r) => (r.angles[k] = v)),
                      ),
                    )}
                  </div>
                ))}
              </details>
              <h3 className="garden-section">The print</h3>
              <div className="pair">
                {work?.kind === "section"
                  ? scalar("Size (mm)", work.q.size, (v) =>
                      editSection((q) => (q.size = v)),
                    )
                  : scalar("Size (mm)", work?.q.size, (v) =>
                      editFrame((q) => (q.size = v)),
                    )}
                {work?.kind === "framework" &&
                  scalar("Tube diameter (mm)", work.q.diameter, (v) =>
                    editFrame((q) => (q.diameter = v)),
                  )}
              </div>
              {work?.kind === "framework" &&
                scalar("Clearance (mm)", work.q.clearance, (v) =>
                  editFrame((q) => (q.clearance = v)),
                )}
              <Field label="On the bed">
                {work?.kind === "section" ? (
                  <select
                    value={work.q.orientation ?? "study"}
                    onChange={(e) => {
                      const v = e.currentTarget.value as "study" | "auto";
                      editSection((q) => (q.orientation = v));
                    }}
                  >
                    <option value="study">As the study: z up</option>
                    <option value="auto">
                      On the facet with the least overhang
                    </option>
                  </select>
                ) : (
                  <select
                    value={frame?.rest ?? "study"}
                    onChange={(e) => {
                      const v = e.currentTarget.value as "study" | "hull";
                      editFrame((_, s) => (s.rest = v));
                    }}
                  >
                    <option value="study">As the study: z up</option>
                    <option value="hull">On its widest flat side</option>
                  </select>
                )}
              </Field>
              <Field label="Printer profile">
                <select
                  value={
                    work?.kind === "section"
                      ? work.q.profile.id
                      : work?.q.profile.id
                  }
                  onChange={(e) => {
                    const p = clone(
                      defaultProfiles.find(
                        (x) => x.id === e.currentTarget.value,
                      )!,
                    );
                    if (work?.kind === "section")
                      editSection((q) => (q.profile = p));
                    else editFrame((q) => (q.profile = p));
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
                  <h3 className="garden-section">Where it comes from</h3>
                  {prepared?.kind === "section" && (
                    <SectionFacts s={prepared.result} />
                  )}
                  {prepared?.kind === "framework" &&
                    prepared.result.framework && (
                      <div
                        className="note four-facts"
                        data-testid="four-provenance"
                      >
                        <p>
                          {count(prepared.result.members.length)} edges of the{" "}
                          {prepared.result.framework.projection ===
                          "perspective"
                            ? "perspective"
                            : "orthogonal"}{" "}
                          shadow, joined at{" "}
                          {count(prepared.result.framework.joints.length)} pairs
                          where they meet in four dimensions
                          {prepared.result.framework.joints.length > 0 &&
                            `, at ${count(new Set(prepared.result.framework.joints.map((j) => j.point)).size)} source points`}
                          . The least angle between joined edges is{" "}
                          {readout(
                            (prepared.result.framework.junction.angle * 180) /
                              Math.PI,
                            3,
                          )}
                          °.
                        </p>
                        {prepared.result.framework.manufactured.length > 0 && (
                          <>
                            <p>
                              Joined for printing, not in 4D (the shadow made
                              them cross):
                            </p>
                            <ul data-testid="four-manufactured">
                              {prepared.result.framework.manufactured.map(
                                (m, i) => (
                                  <li key={i}>
                                    {idLabel(m.ids[0])} × {idLabel(m.ids[1])},
                                    centerlines {readout(m.distance, 3)} mm
                                    apart
                                  </li>
                                ),
                              )}
                            </ul>
                          </>
                        )}
                        {prepared.result.framework.crossings.length > 0 && (
                          <>
                            <p>The shadow brings these within the clearance:</p>
                            <ul data-testid="four-crossings">
                              {prepared.result.framework.crossings.map(
                                (m, i) => (
                                  <li key={i}>
                                    {idLabel(m.ids[0])} × {idLabel(m.ids[1])},{" "}
                                    {m.kind === "crossing"
                                      ? "tubes overlapping"
                                      : "a near miss"}
                                    , centerlines {readout(m.distance, 3)} mm
                                    apart
                                  </li>
                                ),
                              )}
                            </ul>
                          </>
                        )}
                        {prepared.result.framework.coincidences.length > 0 && (
                          <>
                            <p>Exact coincidences of the shadow:</p>
                            <ul>
                              {Object.entries(
                                prepared.result.framework.coincidences.reduce(
                                  (a, c) => ({
                                    ...a,
                                    [c.kind]: (a[c.kind] ?? 0) + 1,
                                  }),
                                  {} as Record<string, number>,
                                ),
                              ).map(([k, n]) => (
                                <li key={k}>
                                  {count(n)} {coincidenceText[k]}
                                  {k === "vertices" &&
                                    `: ${prepared.result
                                      .framework!.coincidences.filter(
                                        (c) => c.kind === k,
                                      )
                                      .slice(0, 2)
                                      .map((c) =>
                                        (c.points ?? [])
                                          .map(pointLabel)
                                          .join(" and "),
                                      )
                                      .join("; ")}`}
                                </li>
                              ))}
                            </ul>
                          </>
                        )}
                      </div>
                    )}
                  <p className="note surfaces-facts">
                    {d &&
                      `${readout(d[0], 4)} × ${readout(d[1], 4)} × ${readout(d[2], 4)} mm · `}
                    {`volume ${count(Math.round(result.mesh.volume))} mm³`}
                  </p>
                  <details className="paths-work">
                    <summary>Work</summary>
                    <p className="note paths-stats">
                      {count(result.stats.triangles)} triangles ·{" "}
                      {count(result.stats.pairTests)} triangle pairs · package{" "}
                      {mebibytes(result.stats.packageBytes)} · worker{" "}
                      {readout(prepared!.prepare / 1000, 3)} s · Go memory{" "}
                      {mebibytes(result.stats.memory)}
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
                      data-kind={prepared?.kind}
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
                              m.kind === "made"
                                ? palette.probe
                                : palette.incident,
                          }}
                          vectorEffect="non-scaling-stroke"
                        />
                      ))}
                    </svg>
                    {(!result || viewError) && (
                      <p className="paths-placeholder" role="status">
                        {viewError ??
                          (refused ? error!.message : "Preparing the solid…")}
                      </p>
                    )}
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

// What a section solid is, by the engine's own incidence.
function SectionFacts({ s }: { s: SectionSolid }) {
  const x = s.section;
  const name = configurationName(x.object, x.configuration);
  const contacts = x.origins.filter(([a, b]) => a === b).length;
  const cells = new Set(x.facetCells.flat());
  const shared = x.facetCells.filter((c) => c.length > 1).length;
  return (
    <div className="note four-facts" data-testid="four-provenance">
      <p>
        The {name}'s section by w = {readout(x.level, 6)} after the 4D rotation:{" "}
        {count(x.vertices)} vertices, {count(x.edges)} edges and{" "}
        {count(x.facets)} facets, V − E + F ={" "}
        {count(x.vertices - x.edges + x.facets)}.
      </p>
      <p>
        {count(x.vertices - contacts)} vertices are where source edges cross the
        plane, {count(contacts)} are source vertices in it. Each facet is the
        plane's cut through one cell of the {name}; {count(cells.size)} of its
        cells are cut
        {shared > 0 && `, and ${count(shared)} facets lie in two`}.
      </p>
      <p>
        {s.orientation.facet >= 0
          ? `It rests on facet ${count(s.orientation.facet + 1)}, from cell ${s.orientation.cells.map((c) => count(c + 1)).join(" and ")}; `
          : "It stands as the study holds it; "}
        {readout(100 * s.orientation.share, 2)}% of its surface faces down past
        45°. Least width {readout(s.width.min, 3)} mm; shortest edge{" "}
        {readout(s.shortest, 3)} mm.
      </p>
    </div>
  );
}
