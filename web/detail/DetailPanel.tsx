// Print a detail (#717): a mode of a workshop over its prepared solid.
// The region's controls and what the region keeps, cut in a worker by
// physical.CutDetail from the solid's own arrays. The workshop keeps its
// settings and its prepared solid, and draws the region over the whole
// piece; this panel shows the specimen, its checks and its file.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { EngineClient, EngineError } from "../engine-client";
import { saveFile } from "../export-image";
import { Field, FieldErrorContext, StudyError } from "../Field";
import { count, mebibytes, plural, readout } from "../number-format";
import { axisInks, plotPalette } from "../palette";
import { PlaqueChecks as Checks, plaqueVerdict } from "../plaque-view";
import { ScalarInput, type ScalarDraft } from "../ScalarInput";
import { createMeshViewer, type Turn } from "../paths/viewer";
import type { ColorScheme } from "../color-schemes";
import {
  detailFile,
  detailHelp,
  detailLabel,
  detailLabels,
  heldFeatures,
  regionProblem,
  requestRegion,
  type Detail,
  type DetailProposal,
  type DetailRegion,
  type DetailSubject,
} from "./model";
import "./detail.css";

const rgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16) / 255,
  parseInt(hex.slice(3, 5), 16) / 255,
  parseInt(hex.slice(5, 7), 16) / 255,
];

// The inks of the specimen's preview and its legend: the cut faces in the
// neutral incident ink, which no piece takes, each piece in an ink of its
// own, taken in turn; and the region drawn over the whole piece, in the
// derived ink.
export function detailInks(dark: boolean, scheme: ColorScheme) {
  const p = plotPalette(dark, scheme);
  const axes = axisInks(dark, scheme);
  return {
    background: p.bg,
    cut: p.incident,
    region: p.derived,
    pieces: [p.base, p.line, p.third, axes[3], axes[1], p.probe],
  };
}

const paired = (fields: ReactNode[]) =>
  fields.map((f, i) =>
    i % 2 ? null : i + 1 < fields.length ? (
      <div className="pair" key={i}>
        {f}
        {fields[i + 1]}
      </div>
    ) : (
      f
    ),
  );

export function DetailPanel({
  subject,
  stale,
  region,
  setRegion,
  keep,
  setKeep,
  retained,
  dark,
  scheme,
  onBack,
  quiet,
  moving = false,
  onProposal,
}: {
  subject: DetailSubject;
  // The whole piece's settings changed since it was prepared.
  stale: boolean;
  region: DetailRegion;
  setRegion: (change: (r: DetailRegion) => DetailRegion) => void;
  keep: number[] | undefined;
  setKeep: (keep: number[] | undefined) => void;
  retained: Map<string, ScalarDraft>;
  dark: boolean;
  scheme: ColorScheme;
  onBack: () => void;
  // Marks focus the panel moves after a tap as quiet (useQuietFocus).
  quiet?: () => void;
  // The region is being dragged: the buttons and status follow the drag,
  // not each detail it brings, until it is let go.
  moving?: boolean;
  // A proposal was chosen.
  onProposal?: (p: DetailProposal) => void;
}) {
  // Opening the panel moves focus to its way back.
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // Without scrolling: on a phone the drawing above, with the region
    // over it, stays in view.
    quiet?.();
    back.current?.focus({ preventScroll: true });
  }, []);
  const problem = regionProblem(region);
  const ask = useMemo(() => requestRegion(region), [region]);
  // The features the region holds whole, whose records its file keeps.
  const held = useMemo(
    () => (problem ? [] : heldFeatures(ask, subject.features ?? [])),
    [ask, subject.features, !problem],
  );
  const key = JSON.stringify({ k: subject.key, r: ask, keep });
  const [result, setResult] = useState<{ key: string; detail: Detail }>();
  const [error, setError] = useState<{
    key: string;
    message: string;
    field?: string;
  }>();
  const [running, setRunning] = useState(false);
  const [canceled, setCanceled] = useState<string>();
  // Whether the latest cut to return was refused: its refusal stays
  // until a detail arrives, so a drag across the piece's edge never makes
  // the message or Save blink with each cut.
  const [refused, setRefused] = useState(false);
  // Save pressed before the region's detail arrived: it saves when it does.
  const [saving, setSaving] = useState(false);
  const current = result?.key === key;
  // One job in flight; an edit made meanwhile is cut as soon as it
  // returns, the latest only. A cut still running a second after it
  // began, with a newer edit waiting, is abandoned: its client is
  // disposed and the edit sent on a new one, so a long cut of an old
  // region never holds up the current one. The cut sent in its place
  // runs to the end, so a drag over a slow detail still shows one about
  // every two cuts. Cancel disposes the client.
  const client = useRef<EngineClient | null>(null);
  const flight = useRef<string | null>(null);
  const settle = useRef(false);
  const started = useRef(0);
  const wanted = useRef<(() => void) | null>(null);
  const overtake = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(
    () => () => {
      clearTimeout(overtake.current);
      client.current?.dispose();
      client.current = null;
    },
    [],
  );
  useEffect(() => {
    if (stale || problem || canceled === key) return;
    const k = key;
    const request = {
      version: 1 as const,
      source: subject.source,
      region: ask,
      ...(keep ? { keep } : {}),
      ...(held.length > 0 && { features: held.map((f) => f.record) }),
    };
    const send = (overtook = false) => {
      clearTimeout(overtake.current);
      wanted.current = null;
      flight.current = k;
      settle.current = overtook;
      started.current = performance.now();
      client.current ??= new EngineClient();
      const c = client.current;
      setRunning(true);
      c.detail({
        request,
        vertices: subject.vertices,
        triangles: subject.triangles,
        labels: subject.labels,
      })
        .then(({ result }) => {
          if (client.current !== c) return;
          setResult({ key: k, detail: result });
          setError(undefined);
          setRefused(false);
        })
        .catch((e) => {
          if (client.current !== c) return;
          setError({
            key: k,
            message: e instanceof Error ? e.message : String(e),
            field: e instanceof EngineError ? e.field : undefined,
          });
          setRefused(true);
        })
        .finally(() => {
          if (client.current !== c) return;
          flight.current = null;
          const next = wanted.current;
          if (next) next();
          else setRunning(false);
        });
    };
    if (!flight.current) return send();
    wanted.current = send;
    if (settle.current) return;
    clearTimeout(overtake.current);
    overtake.current = setTimeout(
      () => {
        if (!flight.current || wanted.current !== send) return;
        client.current?.dispose();
        client.current = null;
        flight.current = null;
        send(true);
      },
      Math.max(0, 1000 - (performance.now() - started.current)),
    );
  }, [key, stale, problem?.field, canceled]);

  function cancel() {
    clearTimeout(overtake.current);
    client.current?.dispose();
    client.current = null;
    flight.current = null;
    wanted.current = null;
    setRunning(false);
    setSaving(false);
    setCanceled(key);
  }
  // Save needs nothing of the cut but its region: it stays enabled while
  // the region's detail is cut, and a press before it arrives saves it
  // when it does, the region the fields show then.
  const savable = !stale && !problem && canceled !== key && !refused;
  useEffect(() => {
    if (!saving) return;
    if (!savable) return setSaving(false);
    if (!result || !current) return;
    setSaving(false);
    saveFile(
      new Blob([result.detail.package as BlobPart], { type: "model/3mf" }),
      detailFile(subject.file, result.detail),
    );
  }, [saving, savable, result, current]);

  const set = (change: (r: DetailRegion) => DetailRegion) => {
    setCanceled(undefined);
    setRegion(change);
  };
  const engineError = refused ? error : undefined;
  const shown = problem
    ? { label: detailLabels[problem.field], message: problem.message }
    : engineError
      ? { label: detailLabel(engineError.field), message: engineError.message }
      : undefined;
  const [claimed, setClaimed] = useState(false);
  const target = useMemo(
    () =>
      shown && {
        label: shown.label ?? "",
        message: shown.message,
        claim: (_: string, on: boolean) => setClaimed(on),
        touch: () => {},
      },
    [shown?.label, shown?.message],
  );

  const length = (
    field: string,
    value: number | undefined,
    apply: (r: DetailRegion, v: number) => DetailRegion,
    help?: Parameters<typeof Field>[0]["help"],
  ) => {
    const name = detailLabels[field];
    return (
      <Field key={field} label={name} help={help}>
        <ScalarInput
          name={`detail ${name}`}
          value={value ?? NaN}
          retained={retained}
          onChange={(v) => set((r) => apply(r, v))}
        />
      </Field>
    );
  };
  const d = result?.detail;
  const pieces = subject.source.pieces;
  const status = stale
    ? "The whole piece's settings changed: prepare it again to cut a detail."
    : canceled === key
      ? "Canceled; change the region to cut again."
      : moving || (running && !current)
        ? "Cutting the detail…"
        : d && current
          ? d.validated
            ? "Cut and validated."
            : "Cut, not validated: a required check fails or is unresolved."
          : "";
  return (
    <FieldErrorContext.Provider value={target ?? null}>
      <section className="detail-panel" aria-labelledby="detail-title">
        <div className="detail-head">
          <h3 id="detail-title" className="lace-workshop-heading">
            Print a detail
          </h3>
          <button ref={back} type="button" onClick={onBack}>
            Back to the whole piece
          </button>
        </div>
        <p className="note">
          A piece of the file at its actual size: what lies inside the region,
          its cut faces flat and every other face the whole piece's own.
        </p>
        {subject.proposals.length > 0 && (
          <div
            className="detail-proposals"
            role="group"
            aria-label="Start from"
          >
            {subject.proposals.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setCanceled(undefined);
                  for (const k of [...retained.keys()])
                    if (k.startsWith("detail ")) retained.delete(k);
                  setRegion(() => p.region);
                  setKeep(p.keep);
                  onProposal?.(p);
                }}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}
        {paired([
          length(
            "region.center.0",
            region.center[0],
            (r, v) => ({ ...r, center: [v, r.center[1]] }),
            detailHelp.center,
          ),
          length("region.center.1", region.center[1], (r, v) => ({
            ...r,
            center: [r.center[0], v],
          })),
          length(
            "region.size.0",
            region.size[0],
            (r, v) => ({ ...r, size: [v, r.size[1]] }),
            detailHelp.size,
          ),
          length("region.size.1", region.size[1], (r, v) => ({
            ...r,
            size: [r.size[0], v],
          })),
        ])}
        {length(
          "region.turn",
          region.turn ?? 0,
          (r, v) => ({ ...r, turn: v }),
          detailHelp.turn,
        )}
        {paired([
          length(
            "region.bottom",
            region.bottom,
            (r, v) => ({ ...r, bottom: v }),
            detailHelp.bottom,
          ),
          length(
            "region.top",
            region.top,
            (r, v) => ({ ...r, top: v }),
            detailHelp.top,
          ),
        ])}
        {pieces.length > 1 && (
          <fieldset className="detail-pieces">
            <legend>Pieces</legend>
            {pieces.map((p, i) => (
              <label key={i}>
                <input
                  type="checkbox"
                  checked={!keep || keep.includes(i)}
                  onChange={(e) => {
                    const now = keep ?? pieces.map((_, j) => j);
                    const next = e.currentTarget.checked
                      ? [...now, i].sort((a, b) => a - b)
                      : now.filter((j) => j !== i);
                    setCanceled(undefined);
                    setKeep(next.length === pieces.length ? undefined : next);
                  }}
                />
                {p.name}
              </label>
            ))}
          </fieldset>
        )}
        <div className="animation-buttons">
          <button
            type="button"
            disabled={!savable}
            onClick={() => setSaving(true)}
          >
            {d && !d.validated
              ? "Save detail 3MF (not validated) ↓"
              : "Save detail 3MF ↓"}
          </button>
          <button
            type="button"
            disabled={!(running || moving)}
            onClick={cancel}
          >
            Cancel
          </button>
        </div>
        <p className="note" role="status">
          {status}
        </p>
        {held.map((f) => (
          <p key={f.id} className="note" data-testid="detail-feature">
            {f.note}
          </p>
        ))}
        {shown && !claimed && <StudyError message={shown.message} />}
        {d && (
          <DetailPreview
            detail={d}
            inks={subject.inks}
            busy={running || !current}
            dark={dark}
            scheme={scheme}
          />
        )}
        {d && <DetailReport detail={d} stale={!current} />}
      </section>
    </FieldErrorContext.Provider>
  );
}

// The specimen as its file holds it, the pieces in their assembled
// places, under a turntable of its own: rendering only.
function DetailPreview({
  detail: d,
  inks: own,
  busy,
  dark,
  scheme,
}: {
  detail: Detail;
  inks?: string[];
  busy: boolean;
  dark: boolean;
  scheme: ColorScheme;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewer = useRef<ReturnType<typeof createMeshViewer> | null>(null);
  const [failed, setFailed] = useState("");
  const [turn, setTurn] = useState<Turn>({ yaw: -0.6, pitch: 0.5, zoom: 1 });
  const base = detailInks(dark, scheme);
  const ink = (k: number) =>
    own?.[d.pieces[k].source] ?? base.pieces[k % base.pieces.length];
  const inks = { ...base, pieces: d.pieces.map((_, k) => ink(k)) };
  useEffect(() => {
    if (!canvas.current) return;
    try {
      viewer.current = createMeshViewer(canvas.current);
    } catch (e) {
      setFailed((e as Error).message);
    }
    return () => viewer.current?.dispose();
  }, []);
  useEffect(() => {
    // Ink 0 is the cut faces', then each piece's.
    const parts = new Int32Array(d.parts.length);
    for (let t = 0; t < parts.length; t++)
      parts[t] = d.cuts[t] ? 0 : 1 + d.parts[t];
    viewer.current?.upload(d.vertices, d.triangles, parts, [
      rgb(inks.cut),
      ...inks.pieces.map(rgb),
    ]);
  }, [d, dark, scheme, own]);
  useEffect(() => {
    viewer.current?.draw(turn, rgb(inks.background), true);
  });
  const drag = useRef<{ x: number; y: number } | null>(null);
  return (
    <figure className="detail-preview">
      <div className="detail-preview-view" aria-busy={busy}>
        <canvas
          ref={canvas}
          role="img"
          aria-label="What the region keeps, its cut faces marked"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { x: e.clientX, y: e.clientY };
          }}
          onPointerMove={(e) => {
            const at = drag.current;
            if (!at) return;
            const dx = e.clientX - at.x,
              dy = e.clientY - at.y;
            drag.current = { x: e.clientX, y: e.clientY };
            setTurn((t) => ({
              ...t,
              yaw: t.yaw - dx * 0.01,
              pitch: Math.max(-1.5, Math.min(1.5, t.pitch + dy * 0.01)),
            }));
          }}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
        />
        {failed && <p className="garden-placeholder">{failed}</p>}
      </div>
      <figcaption>
        <ul className="detail-legend" aria-label="Legend">
          <li>
            <span className="swatch" style={{ background: inks.cut }} /> Cut
            faces
          </li>
          {d.pieces.map((p, k) => (
            <li key={k}>
              <span className="swatch" style={{ background: inks.pieces[k] }} />{" "}
              {p.name}
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}

function DetailReport({
  detail: d,
  stale,
}: {
  detail: Detail;
  stale: boolean;
}) {
  return (
    <section
      className="lace-workshop-report detail-report"
      aria-label="Detail report"
      data-stale={stale || undefined}
    >
      <p
        className="lace-workshop-verdict"
        data-validated={d.validated || undefined}
      >
        <strong>{plaqueVerdict(d.checks, d.validated)}</strong>
        {stale ? " The region changed since: cutting again." : ""}
      </p>
      <ul className="detail-pieces-list">
        {d.pieces.map((p, k) => (
          <li key={k}>
            <strong>{p.name}</strong>: {readout(p.max[0] - p.min[0], 4)} ×{" "}
            {readout(p.max[1] - p.min[1], 4)} ×{" "}
            {readout(p.max[2] - p.min[2], 4)} mm, {readout(p.volume, 4)} mm³,{" "}
            {plural(p.parts, "part")}, {readout(p.cutArea, 4)} mm² of cut faces.{" "}
            {p.lowered > 0
              ? `Lowered ${readout(p.lowered, 4)} mm onto the bed.`
              : "On the bed at its own height."}
          </li>
        ))}
      </ul>
      {d.outside.length > 0 && (
        <p className="note">Outside the region: {d.outside.join(", ")}.</p>
      )}
      <Checks title="The detail" checks={d.checks.filter((c) => c.required)} />
      <Checks title="Notes" checks={d.checks.filter((c) => !c.required)} />
      <p className="note">
        Cut from {count(d.stats.visited)} triangles, keeping{" "}
        {count(d.stats.retained)} and adding {count(d.stats.cut)} on the cut
        faces, in {readout(d.stats.milliseconds / 1000, 3)} s; the file is{" "}
        {d.stats.packageBytes < 2 ** 20
          ? `${readout(d.stats.packageBytes / 1024, 3)} KiB`
          : mebibytes(d.stats.packageBytes)}
        {d.memory
          ? `, and the worker's memory reached ${mebibytes(d.memory)}`
          : ""}
        .
      </p>
    </section>
  );
}
