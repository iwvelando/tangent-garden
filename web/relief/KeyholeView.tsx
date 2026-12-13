// #757 research: the hidden keyhole's controls, its rear view and an
// animated cutaway of the relief lowered over the fastener, all drawn from
// the engine's report: the outlines it cut, the section of the solid it
// built through the seat, and the frames of its sweep. Geometry only in
// the drawings; every word sits beside them.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Field } from "../Field";
import { readout } from "../number-format";
import { plotPalette } from "../palette";
import { mix } from "../plaque-view";
import { ScalarInput, type ScalarDraft } from "../ScalarInput";
import type { ColorScheme } from "../color-schemes";
import {
  fasteners,
  seatOf,
  stageLabels,
  type KeyholeReport,
  type Mount,
  type MountDraft,
} from "./keyhole";

// The seat's fields and their labels, as Go names them.
export const mountLabels: Record<string, string> = {
  "mount.seat": "Seat x (mm)",
  "mount.seat.0": "Seat x (mm)",
  "mount.seat.1": "Seat y (mm)",
  "mount.travel": "Travel (mm)",
  "mount.entry": "Entry (mm)",
  "mount.throat": "Throat (mm)",
  "mount.chamber": "Chamber width (mm)",
  "mount.lip": "Lip (mm)",
  "mount.depth": "Chamber depth (mm)",
  "mount.skin": "Skin (mm)",
  "mount.sag": "Sag allowance (mm)",
  "mount.fastener.head": "Head (mm)",
  "mount.fastener.headHeight": "Head height (mm)",
  "mount.fastener.shank": "Shank (mm)",
  "mount.fastener.standoff": "Standoff (mm)",
};

type Edit = (change: (m: MountDraft) => MountDraft) => void;

export function KeyholeControls({
  mount,
  diameter,
  onChange,
  retained,
}: {
  mount: MountDraft;
  diameter: number;
  onChange: Edit;
  retained: Map<string, ScalarDraft>;
}) {
  const seat = seatOf(mount, diameter);
  const num = (
    field: string,
    value: number,
    apply: (m: MountDraft, v: number) => MountDraft,
    help?: string,
  ) => {
    const name = mountLabels[field];
    return (
      <Field key={field} label={name} help={help}>
        <ScalarInput
          name={name}
          value={value}
          retained={retained}
          onChange={(v) => onChange((m) => apply(m, v))}
        />
      </Field>
    );
  };
  const pair = (a: ReactNode, b: ReactNode) => (
    <div className="pair">
      {a}
      {b}
    </div>
  );
  const chosen = fasteners.find(
    (f) =>
      f.fastener.head === mount.fastener.head &&
      f.fastener.headHeight === mount.fastener.headHeight &&
      f.fastener.shank === mount.fastener.shank,
  );
  const f = mount.fastener;
  return (
    <>
      <Field
        label="Fastener"
        help="Nominal dimensions from published tables; measure your own and enter them."
      >
        <select
          value={chosen?.id ?? ""}
          onChange={(e) => {
            const pick = fasteners.find((x) => x.id === e.currentTarget.value);
            if (pick)
              onChange((m) => ({
                ...m,
                fastener: { ...pick.fastener, standoff: m.fastener.standoff },
              }));
          }}
        >
          {!chosen && <option value="">Custom</option>}
          {fasteners.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </select>
      </Field>
      {pair(
        num("mount.fastener.head", f.head, (m, v) => ({
          ...m,
          fastener: { ...m.fastener, head: v, name: undefined },
        })),
        num("mount.fastener.headHeight", f.headHeight, (m, v) => ({
          ...m,
          fastener: { ...m.fastener, headHeight: v, name: undefined },
        })),
      )}
      {pair(
        num("mount.fastener.shank", f.shank, (m, v) => ({
          ...m,
          fastener: { ...m.fastener, shank: v, name: undefined },
        })),
        num(
          "mount.fastener.standoff",
          f.standoff ?? 0,
          (m, v) => ({ ...m, fastener: { ...m.fastener, standoff: v } }),
          "From the wall to the head's underside; 0 for the middle of the window.",
        ),
      )}
      <details className="lace-workshop-profile">
        <summary>Seat dimensions</summary>
        {pair(
          num("mount.seat.0", seat[0], (m, v) => ({
            ...m,
            seat: [v, seatOf(m, diameter)[1]],
          })),
          num("mount.seat.1", seat[1], (m, v) => ({
            ...m,
            seat: [seatOf(m, diameter)[0], v],
          })),
        )}
        {pair(
          num("mount.entry", mount.entry, (m, v) => ({ ...m, entry: v })),
          num("mount.throat", mount.throat, (m, v) => ({ ...m, throat: v })),
        )}
        {pair(
          num("mount.chamber", mount.chamber, (m, v) => ({
            ...m,
            chamber: v,
          })),
          num("mount.travel", mount.travel, (m, v) => ({ ...m, travel: v })),
        )}
        {pair(
          num("mount.lip", mount.lip, (m, v) => ({ ...m, lip: v })),
          num("mount.depth", mount.depth, (m, v) => ({ ...m, depth: v })),
        )}
        {pair(
          num("mount.skin", mount.skin, (m, v) => ({ ...m, skin: v })),
          num("mount.sag", mount.sag ?? 0, (m, v) => ({ ...m, sag: v })),
        )}
        <p className="note">
          Art coordinates, seen from the front: the entry lies the travel below
          the seat. Seen from behind, x changes sign. Until entered, the seat
          follows the plaque, 22 mm inside its top.
        </p>
      </details>
    </>
  );
}

// The seat's report: backing, stages, clearances and the roof's bridge.
export function KeyholeReportList({
  report,
  stale,
}: {
  report: KeyholeReport;
  stale: boolean;
}) {
  const r = report;
  const c = r.clearance;
  const mm = (v: number) => `${readout(v, 3)} mm`;
  return (
    <section
      className="lace-workshop-report"
      aria-labelledby="keyhole-report-title"
      data-stale={stale || undefined}
    >
      <h3 id="keyhole-report-title" className="lace-workshop-heading">
        Hidden keyhole
      </h3>
      <p className="note">
        Backing {mm(r.backing.total)}: {mm(r.backing.flat)} asked,{" "}
        {mm(r.backing.required)} for the seat
        {r.backing.growth > 0 ? `, ${mm(r.backing.growth)} more` : ""}. Skin
        over the roof {mm(r.skin)}.
      </p>
      <ul className="keyhole-stages">
        {r.stages.map((s) => (
          <li key={s.id} data-ok={s.ok}>
            {s.ok ? "✓" : "✗"} {stageLabels[s.id]}: {s.detail}
          </li>
        ))}
      </ul>
      <dl className="keyhole-clearances">
        <dt>Entry, a side</dt>
        <dd>{mm(c.entry)}</dd>
        <dt>Shank in the throat, a side</dt>
        <dd>{mm(c.shank)}</dd>
        <dt>Lip under the head, a side</dt>
        <dd>{mm(c.capture)}</dd>
        <dt>Head along the chamber, a side</dt>
        <dd>{mm(c.chamber)}</dd>
        <dt>Seated head to the chamber's end</dt>
        <dd>{mm(c.end)}</dd>
        <dt>Seated head clear of the entry</dt>
        <dd>{mm(c.ring)}</dd>
        <dt>Axial window</dt>
        <dd>
          {mm(c.window)} (standoff {mm(r.standoff)})
        </dd>
        <dt>Wall beside the chamber</dt>
        <dd>{mm(c.rim)}</dd>
        <dt>Roof</dt>
        <dd>
          bridges {mm(r.bridge.span)} across, {mm(r.bridge.length)} along; first
          roof layer {r.bridge.layer}, Z {mm(r.bridge.z)}
          {r.bridge.onLayer ? "" : ", off a layer boundary"}
        </dd>
      </dl>
    </section>
  );
}

const ring = (xy: number[], mirror: boolean) => {
  let d = "";
  for (let i = 0; i < xy.length; i += 2)
    d += `${i ? "L" : "M"}${(mirror ? -xy[i] : xy[i]).toFixed(3)} ${(-xy[i + 1]).toFixed(3)}`;
  return d + "Z";
};

// The motion's progress, from 0 to the frames' count less one, and Play:
// 1.1 s a stage. A new report starts at the beginning.
export function useKeyholeMotion(report: KeyholeReport | undefined) {
  const last = report ? report.frames.length - 1 : 0;
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const raf = useRef(0);
  useEffect(() => {
    setT(0);
    setPlaying(false);
  }, [report]);
  useEffect(() => {
    if (!playing) return;
    let start: number | undefined;
    const from = t >= last ? 0 : t;
    const step = (now: number) => {
      start ??= now;
      const next = Math.min(last, from + (now - start) / 1100);
      setT(next);
      if (next < last) raf.current = requestAnimationFrame(step);
      else setPlaying(false);
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [playing]);
  return {
    t,
    last,
    playing,
    toggle: () => setPlaying((v) => !v),
    seek: (v: number) => {
      setPlaying(false);
      setT(v);
    },
  };
}
export type KeyholeMotion = ReturnType<typeof useKeyholeMotion>;

export function KeyholeMotionControls({ motion }: { motion: KeyholeMotion }) {
  const { t, last, playing } = motion;
  return (
    <div className="animation-buttons keyhole-motion">
      <button type="button" onClick={motion.toggle}>
        {playing ? "Pause" : t >= last ? "Play again" : "Play"}
      </button>
      <input
        type="range"
        aria-label="Lowering"
        min={0}
        max={last}
        step={0.01}
        value={t}
        onChange={(e) => motion.seek(Number(e.currentTarget.value))}
      />
    </div>
  );
}

// Where the motion is at progress t.
function at(report: KeyholeReport, t: number) {
  const f = report.frames;
  const i = Math.min(Math.max(0, Math.floor(t)), f.length - 2);
  const s = Math.min(1, Math.max(0, t - i));
  return {
    y: f[i].y + (f[i + 1].y - f[i].y) * s,
    z: f[i].z + (f[i + 1].z - f[i].z) * s,
  };
}

// The back's proportions, its width over its height: the seat's 30 × 40
// mm and two cutaways 24 × 40 mm, the wall's 4 mm and 20 mm out from it.
export const keyholeBackAspect = (30 + 24 + 24) / 40;

// The back, drawn in place of the front: the seat's 30 × 40 mm
// neighborhood seen from behind (mirrored), the whole back in its corner
// with that neighborhood marked, then the cutaway along the seat by two
// planes: through the throat's middle, where the shank travels, and
// through the lip beside it, where the lip lies under the head. In the
// cutaway the wall is at the left with the fastener in it; the relief's
// sections are pressed over the head at the entry, lowered, then pulled.
// A stage that fails stops the motion where its geometry stops it, and
// the fastener turns to the diagnostic ink. The fastener is cut by each
// plane; where the plane misses a part, its outline is dashed.
export function KeyholeBack({
  report,
  mount,
  radius,
  motion,
  stale,
  dark,
  scheme,
}: {
  report: KeyholeReport;
  mount: Mount;
  radius: number;
  motion: KeyholeMotion;
  stale: boolean;
  dark: boolean;
  scheme: ColorScheme;
}) {
  const p = plotPalette(dark, scheme);
  const floor = mix(p.line, p.bg, 0.25);
  const cx = -(report.entry[0] + report.seat[0]) / 2,
    cy = -(report.entry[1] + report.seat[1]) / 2;
  const R = radius;
  const seat = (
    <>
      <path d={ring(report.chamber, true)} fill={mix(floor, p.bg, 0.5)} />
      <path d={ring(report.opening, true)} fill={p.bg} />
      <path
        d={ring(report.chamber, true)}
        fill="none"
        stroke={p.base}
        strokeWidth="0.25"
        strokeDasharray="0.8 0.6"
      />
    </>
  );
  // The wall: a neutral gray apart from the relief's ink in either theme.
  const wall = mix(p.text, p.bg, 0.45);
  const f = mount.fastener;
  const L = report.standoff,
    H = f.headHeight;
  // The fastener's axis, in the relief's coordinates, when it hangs.
  const rest = report.frames[0].y - (report.seat[1] - report.entry[1]);
  const anchor = report.seat[1] + rest;
  const pos = at(report, motion.t);
  const bad =
    report.stages.some((s) => !s.ok) && motion.t >= motion.last - 1e-6;
  const ink = bad ? p.probeTangent : p.derived;
  const panels = report.cutaway.map((plane, n) => {
    // (y, z) pairs drawn as (z, −y): out from the wall to the right, up
    // the wall up.
    let path = "";
    for (const l of plane.loops)
      path += ring(
        l.flatMap((v, i) => (i % 2 ? [] : [l[i + 1], v])),
        false,
      );
    const off = Math.abs(plane.x - report.seat[0]);
    const part = (x0: number, w: number, diameter: number) => {
      const c =
        diameter / 2 > off ? Math.sqrt((diameter / 2) ** 2 - off ** 2) : 0;
      return c > 0 ? (
        <rect x={x0} y={-c} width={w} height={2 * c} fill={ink} />
      ) : (
        <rect
          x={x0}
          y={-diameter / 2}
          width={w}
          height={diameter}
          fill="none"
          stroke={ink}
          strokeWidth="0.2"
          strokeDasharray="0.6 0.5"
        />
      );
    };
    return (
      <svg
        key={n}
        viewBox="-4 -20 24 40"
        role="img"
        aria-label={
          n === 0
            ? "Cutaway through the throat's middle"
            : "Cutaway through the lip beside the throat"
        }
      >
        <rect x="-4" y="-20" width="4" height="40" fill={wall} />
        <g transform={`translate(${pos.z} ${anchor - pos.y})`}>
          <path d={path} fill={floor} fillRule="evenodd" />
        </g>
        {part(-4, 4 + L, f.shank)}
        {part(L, H, f.head)}
      </svg>
    );
  });
  return (
    <div className="keyhole-back" data-stale={stale || undefined}>
      <div className="keyhole-rear">
        <svg
          viewBox={`${cx - 15} ${cy - 20} 30 40`}
          role="img"
          aria-label="The seat seen from behind, 30 by 40 millimeters"
        >
          <rect x={cx - 15} y={cy - 20} width="30" height="40" fill={floor} />
          {seat}
          {/* The fastener as the wall holds it, seen through the back:
              the head's outline over the shank. */}
          <circle
            cx={-report.seat[0]}
            cy={-(anchor - pos.y)}
            r={f.shank / 2}
            fill={ink}
          />
          <circle
            cx={-report.seat[0]}
            cy={-(anchor - pos.y)}
            r={f.head / 2}
            fill="none"
            stroke={ink}
            strokeWidth="0.3"
          />
        </svg>
        <svg
          className="keyhole-whole"
          viewBox={`${-R - 2} ${-R - 2} ${2 * R + 4} ${2 * R + 4}`}
          role="img"
          aria-label="The plaque's back, seen from behind"
        >
          <circle r={R} fill={floor} stroke={p.bg} strokeWidth={R / 40} />
          {seat}
          <rect
            x={cx - 15}
            y={cy - 20}
            width="30"
            height="40"
            fill="none"
            stroke={p.derived}
            strokeWidth={R / 80}
          />
        </svg>
      </div>
      {panels}
    </div>
  );
}
