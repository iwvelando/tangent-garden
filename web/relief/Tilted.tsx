// A climbing relief from the side (#768): the prepared solid's own
// triangles under a low light, where its slopes show, and one line followed
// from the curve to its center of curvature or its contact with the caustic
// (#772). A line-density relief is seen the same way, with a section across it
// (#774, Crowded.tsx), and an engraving that rises in order with one member
// followed instead (#775). The view, the light, the line followed and the section
// are the workshop's alone: they never reach the request, the file or a link.
import { useEffect, useMemo, useRef, useState } from "react";
import { LegendEntries } from "../Legend";
import { count, plural, readout } from "../number-format";
import { plotPalette } from "../palette";
import { createMeshViewer, turnBasis, type Turn } from "../paths/viewer";
import {
  climbInk,
  fieldInk,
  filamentEntries,
  filamentInk,
  floorInk,
  mix,
} from "../plaque-view";
import {
  colorLayers,
  filamentAt,
  filamentNames,
  frameApart,
  frameLayers,
  layerTop,
  type ColorsReport,
} from "./colors";
import { LayerNote, LayerSlider, shownLayer } from "./ColorPlan";
import { SteadyNote } from "./SteadyNote";
import {
  landingArea,
  landingAsked,
  landingLayers,
  whyLow,
  type ClimbMember,
  type ClimbOrder,
  type ClimbReport,
  type Riser,
} from "./climb";
import { sectionLine } from "./density";
import type { PlanarSolid } from "./model";
import "../paths/paths.css";

type Scheme = Parameters<typeof plotPalette>[1];

const rgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16) / 255,
  parseInt(hex.slice(3, 5), 16) / 255,
  parseInt(hex.slice(5, 7), 16) / 255,
];
// Low enough to look across the slopes, the plaque filling the frame.
export const opening: Turn = { yaw: 0.5, pitch: 0.5, zoom: 1.75 };
// Where the lamp stands when the view opens, and its height, in degrees.
const openingLight = 235;
const lampHeight = (24 * Math.PI) / 180;

// The view's state, held by the workshop so that looking from above, or at
// the back, keeps it.
export function useTilted() {
  const [turn, setTurn] = useState<Turn>(opening);
  const [light, setLight] = useState(openingLight);
  // The line picked to follow; none yet follows the opening one.
  const [followed, setFollowed] = useState<number>();
  // The member of an engraving followed, from 0, which stays the same member
  // when the climb turns around (#775).
  const [member, setMember] = useState(0);
  // How far a terraced climb is drawn from its smooth slopes to its landings
  // (#769), and the landing shown alone, counted from 1; 0 is none.
  const [blend, setBlend] = useState(1);
  const [landing, setLanding] = useState(0);
  // The layer a pre-colored print is stopped at (#770), counted from 1; 0 is
  // the whole print.
  const [layer, setLayer] = useState(0);
  // The way a line-density relief's section runs, in degrees (#774).
  const [section, setSection] = useState(90);
  return {
    turn,
    setTurn,
    light,
    setLight,
    followed,
    setFollowed,
    member,
    setMember,
    blend,
    setBlend,
    landing,
    setLanding,
    layer,
    setLayer,
    section,
    setSection,
    reset: () => {
      setTurn(opening);
      setLight(openingLight);
      setBlend(1);
      setLayer(0);
    },
    moved:
      turn !== opening || light !== openingLight || blend !== 1 || layer !== 0,
  };
}
export type Tilt = ReturnType<typeof useTilted>;

// The landing shown alone, if one is picked and still there.
export const shownLanding = (r: ClimbReport | undefined, landing: number) =>
  landing > 0 ? r?.landings?.[landing - 1] : undefined;

// How far from the smooth climb the view stands: all the way where there is
// no way between them to draw.
const drawnBlend = (r: ClimbReport, tilt: Tilt) => (r.between ? tilt.blend : 1);

// The line followed before any is picked: away from the axes, where a climb
// and its crossings both show, or the first past it that climbs.
const opened = 5;
const climbing = (line: NonNullable<ClimbReport["lines"]>[number]) =>
  !line.contact || line.contact === "real";

// The line followed: its place in the report, its heights along it, and
// those of its own it would have with no higher line over it.
export function followedLine(
  r: ClimbReport,
  followed: number | undefined,
  blend = 1,
) {
  const lines = r.lines ?? [];
  if (!lines.length || !r.profiles) return undefined;
  const first = lines.findIndex((l, i) => i >= opened && climbing(l));
  const index = Math.min(
    followed ?? (first < 0 ? opened : first),
    lines.length - 1,
  );
  const n = r.profiles.length / lines.length;
  const line = lines[index];
  const at = (all: Float64Array) => all.subarray(index * n, (index + 1) * n);
  const heights = at(r.profiles);
  const slope = blend < 1 && r.smooth ? at(r.smooth) : undefined;
  const role = r.roles.find((x) => x.role === line.role)!;
  return {
    line,
    index,
    count: lines.length,
    heights: slope
      ? heights.map((z, i) => (1 - blend) * slope[i] + blend * z)
      : heights,
    from: role.from,
    to: climbing(line) ? role.to : role.from,
    crest: r.high,
  };
}

export function TiltedRelief({
  solid,
  tilt,
  stale,
  busy,
  dark,
  scheme,
  onFail,
}: {
  solid: PlanarSolid;
  tilt: Tilt;
  stale: boolean;
  busy: boolean;
  dark: boolean;
  scheme: Scheme;
  onFail: (message: string) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewer = useRef<ReturnType<typeof createMeshViewer> | null>(null);
  // The frame's width over its height, for what is drawn over it.
  const [aspect, setAspect] = useState(4 / 3);
  const { turn, setTurn, light } = tilt;
  // One or the other: lines that climb, or a height field.
  const { climb, density } = solid;
  const p = plotPalette(dark, scheme);
  const blend = climb ? drawnBlend(climb, tilt) : 1;
  const landing = shownLanding(climb, tilt.landing);
  const colors = solid.colors;
  const stopped = shownLayer(colors, tilt.layer);
  // Heights past the layer the print is stopped at end there.
  const printed = stopped ? layerTop(colors!, stopped) : undefined;
  useEffect(() => {
    const c = canvas.current!;
    try {
      viewer.current = createMeshViewer(c);
    } catch (e) {
      onFail((e as Error).message);
    }
    return () => {
      viewer.current?.dispose();
      viewer.current = null;
      // A browser keeps few contexts at once: give this one back.
      c.getContext("webgl")?.getExtension("WEBGL_lose_context")?.loseContext();
    };
  }, []);
  const draw = () => {
    const b = (light * Math.PI) / 180;
    viewer.current?.draw(
      turn,
      rgb(p.bg),
      true,
      undefined,
      false,
      [
        Math.cos(b) * Math.cos(lampHeight),
        Math.sin(b) * Math.cos(lampHeight),
        Math.sin(lampHeight),
      ],
      { blend, lit: landing?.top, printed },
    );
  };
  useEffect(() => {
    const { vertices: v, triangles: t } = solid;
    const floor = density ? -1 : solid.levels.Rest + 1e-6;
    const parts = new Int32Array(t.length / 3);
    for (let i = 0; i < parts.length; i++)
      parts[i] =
        Math.max(
          v[3 * t[3 * i] + 2],
          v[3 * t[3 * i + 1] + 2],
          v[3 * t[3 * i + 2] + 2],
        ) > floor
          ? 1
          : 0;
    const [ground, low, high] = [
      rgb(floorInk(p)),
      rgb(climbInk(p, 0)),
      rgb(climbInk(p, 1)),
    ];
    const [from, to] = climb
      ? [climb.low, climb.high]
      : [solid.levels.Rest, solid.levels.Plan];
    // A height field's few shades are worked out once: it is drawn again as a
    // control moves.
    const shades =
      density &&
      Array.from({ length: 256 }, (_, i) => rgb(fieldInk(p, i / 255)));
    const inkAt = (z: number) => {
      const s = Math.max(
        0,
        Math.min(1, (z - from) / Math.max(1e-9, to - from)),
      );
      return shades
        ? shades[Math.round(255 * s)]
        : (low.map((a, k) => a + s * (high[k] - a)) as typeof low);
    };
    viewer.current?.upload(v, t, parts, [ground, low], 0, (part, z) =>
      part ? inkAt(z) : ground,
    );
    viewer.current?.between(
      climb?.between ?? new Float32Array(),
      (z, highest) => (highest > floor ? inkAt(z) : ground),
    );
    // A pre-colored print's layers, each in its filament's ink.
    const filament = (f: number) => rgb(filamentInk(p, f));
    viewer.current?.layered(
      colors && {
        first: colors.layering[0],
        height: colors.layering[1],
        inks: Array.from({ length: colorLayers(colors) }, (_, i) =>
          filament(filamentAt(colors, i + 1)),
        ),
        floor: { top: solid.levels.Rest, layer: colors.floorLayer },
        ...(frameApart(colors) && {
          ring: {
            radius: solid.clip - solid.grid,
            from: frameLayers(colors)[0],
            to: frameLayers(colors)[1],
            ink: filament(colors.frame),
          },
        }),
      },
    );
  }, [solid, dark, scheme]);
  const redraw = useRef(draw);
  redraw.current = draw;
  useEffect(draw);
  useEffect(() => {
    const c = canvas.current!;
    const size = new ResizeObserver(() => {
      setAspect(c.clientWidth / Math.max(1, c.clientHeight));
      redraw.current();
    });
    size.observe(c);
    return () => size.disconnect();
  }, []);

  // The followed line over the drawing, at the surface's own height, as the
  // viewer projects it: about the center of the solid's box.
  const followed = useMemo(
    () =>
      climb
        ? followedLine(climb, tilt.followed, blend)
        : density && sectionLine(density, solid, tilt.section),
    [solid, tilt.followed, tilt.section, blend],
  );
  const member = followedMember(climb, tilt.member);
  // The line followed, and what of a member lies under higher ones.
  const [path, under] = useMemo(() => {
    if (!followed && !member) return ["", ""];
    const { min, max } = solid.mesh;
    const c = [0, 1, 2].map((k) => (min[k] + max[k]) / 2);
    const radius =
      Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2;
    const basis = turnBasis(turn, true);
    const scale = (0.92 * turn.zoom) / radius;
    const at = (px: number, py: number, z: number) => {
      const q = [px - c[0], py - c[1], Math.min(z, printed ?? Infinity) - c[2]];
      const dot = (a: number[]) => a[0] * q[0] + a[1] * q[1] + a[2] * q[2];
      const x = (dot(basis.right) * scale) / Math.max(aspect, 1),
        y = dot(basis.up) * scale * Math.min(aspect, 1);
      return `${50 * (x + 1)} ${50 * (1 - y)}`;
    };
    let d = "";
    if (member) {
      // At its own height throughout, so that it reads as one line passing
      // beneath the others.
      let hidden = "";
      let was: { at: string; under: boolean } | undefined;
      const trace = climb!.trace!;
      for (let i = member.trace[0]; i < member.trace[1]; i++) {
        const z = trace[3 * i + 2];
        if (Number.isNaN(z)) {
          was = undefined;
          continue;
        }
        const here = {
          at: at(trace[3 * i], trace[3 * i + 1], member.top),
          under: z > member.top + 1e-3,
        };
        if (was) {
          // A step belongs to what lies under where either end does.
          const covered = was.under || here.under;
          const line = covered ? hidden : d;
          const next = `${line.endsWith(was.at) ? "" : `M${was.at}`}L${here.at}`;
          if (covered) hidden += next;
          else d += next;
        }
        was = here;
      }
      return [d, hidden];
    }
    const { from, to } = followed!.line;
    const n = followed!.heights.length - 1;
    let on = false;
    followed!.heights.forEach((z, i) => {
      if (!z) {
        on = false;
        return;
      }
      d += `${on ? "L" : "M"}${at(
        from[0] + (i / n) * (to[0] - from[0]),
        from[1] + (i / n) * (to[1] - from[1]),
        z,
      )}`;
      on = true;
    });
    return [d, ""];
  }, [followed, member, turn, aspect, printed]);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef(0);
  const spread = () => {
    const [a, b] = [...pointers.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const zoomBy = (f: number) =>
    setTurn((t) => ({ ...t, zoom: Math.max(0.3, Math.min(16, t.zoom * f)) }));
  // From just above the bed to straight above.
  const pitched = (v: number) => Math.max(0.05, Math.min(1.55, v));
  const release = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    pinch.current = 0;
  };
  return (
    <div className="paths-frame relief-tilted">
      <canvas
        ref={canvas}
        id="relief-artwork"
        className="paths-canvas"
        role="img"
        aria-busy={busy}
        data-blur={density?.blur}
        aria-label={
          stale
            ? "The relief last prepared, tilted, before the settings changed"
            : "The prepared relief, tilted under a low light"
        }
        data-stale={stale || undefined}
        data-triangles={solid.triangles.length / 3}
        tabIndex={0}
        style={{ touchAction: "none" }}
        onPointerDown={(e) => {
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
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
            pitch: pitched(t.pitch + (now.y - was.y) * 0.01),
          }));
        }}
        onPointerUp={release}
        onPointerCancel={release}
        onWheel={(e) => zoomBy(Math.exp(-e.deltaY * 0.0015))}
        onKeyDown={(e) => {
          const by: Record<string, [number, number]> = {
            ArrowLeft: [0.1, 0],
            ArrowRight: [-0.1, 0],
            ArrowUp: [0, 0.1],
            ArrowDown: [0, -0.1],
          };
          const m = by[e.key];
          if (m)
            setTurn((t) => ({
              ...t,
              yaw: t.yaw + m[0],
              pitch: pitched(t.pitch + m[1]),
            }));
          else if (e.key === "+" || e.key === "=") zoomBy(1.2);
          else if (e.key === "-") zoomBy(1 / 1.2);
          else if (e.key === "Home") setTurn(opening);
          else return;
          e.preventDefault();
        }}
      />
      <svg
        className="paths-marks relief-followed"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <path
          d={path}
          fill="none"
          stroke={p.probe}
          strokeWidth={2.5}
          vectorEffect="non-scaling-stroke"
        />
        {under && (
          <path
            d={under}
            fill="none"
            stroke={p.probe}
            strokeWidth={1.5}
            strokeDasharray="4 3"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
    </div>
  );
}

export const capital = (text: string) =>
  `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

// Where a line runs and how much of it shows, or why it stays low.
export function followedText(climb: ClimbReport, index: number, riser: Riser) {
  const { line, count: n, heights, from, to } = followedLine(climb, index)!;
  const mm = (v: number) => `${readout(v, 3)} mm`;
  const shows = heights.every((z) => !z)
    ? "It lies outside the disk."
    : line.shown === 0
      ? "Higher lines cover all of it."
      : line.shown === 1
        ? "No higher line crosses it."
        : `Higher lines cover ${readout(Math.min(99, 100 * (1 - line.shown)), 2)}% of it.`;
  const more = climb.omitted
    ? ` ${plural(climb.omitted, `more ${riser.line}`)} ${climb.omitted === 1 ? "is" : "are"} drawn but not listed.`
    : "";
  const why = whyLow(line);
  const goes = why
    ? `stays ${mm(from)} high. ${why}`
    : `runs ${mm(line.length)} from the curve to ${riser.end}, from ${mm(from)} to ${mm(to)} high.`;
  return `${capital(riser.line)} ${index + 1} of ${n} ${goes} ${shows}${more}`;
}

// An engraving's member as the report's own label names it, or by its place.
export const memberName = (
  s: Pick<PlanarSolid, "members">,
  m: Pick<ClimbMember, "index">,
) => s.members?.[m.index]?.label || `member ${count(m.index + 1)}`;

// A share of a line, short of all of it unless it is all.
export const share = (v: number) =>
  v === 1 ? "all" : `${readout(Math.min(99, 100 * v), 2)}%`;

// Which end of the engraving stands low.
export function orderedEnds(solid: PlanarSolid, order: ClimbOrder) {
  const all = solid.climb!.members!;
  const [first, last] = [all[0], all.at(-1)!];
  return capital(
    `${memberName(solid, first)} stands ${order === "up" ? "low" : "high"} and ${readout(last.value)} ${order === "up" ? "high" : "low"}.`,
  );
}

const followedMember = (r: ClimbReport | undefined, member: number) =>
  r?.members && r.trace
    ? r.members[Math.min(member, r.members.length - 1)]
    : undefined;
// How far a member's value lies from the first's to the last's.
const valued = (all: ClimbMember[], m: ClimbMember) => {
  const a = all[0].value / 2;
  return (m.value / 2 - a) / (all.at(-1)!.value / 2 - a);
};

export function memberText(solid: PlanarSolid, index: number) {
  const all = solid.climb!.members!,
    m = all[index];
  const name = `Member ${count(index + 1)} of ${count(all.length)}, ${memberName(solid, m)},`;
  const top = `${readout(m.top, 3)} mm high`;
  if (!m.drawn)
    return `${name} draws no line here. Its step, ${top}, stays empty.`;
  const covered =
    m.shown === 1
      ? "No higher member crosses it."
      : `Higher members cover ${share(1 - m.shown)} of it.`;
  return `${name} stands ${top}, ${readout(100 * valued(all, m), 3)}% of the way from the first value to the last. ${covered}`;
}

// The member followed and where it stands among the others: each one's height
// over its value, from the first's at the left to the last's.
function MemberSteps({
  solid,
  tilt,
  fill,
  ink,
}: {
  solid: PlanarSolid;
  tilt: Tilt;
  fill: string;
  ink: string;
}) {
  const climb = solid.climb!,
    all = climb.members!;
  const at = followedMember(climb, tilt.member)!;
  const longest = useMemo(
    () => all.map((_, i) => memberText(solid, i)).reduce(longer, ""),
    [solid],
  );
  const width = Math.min(24, 600 / all.length);
  const bar = (m: ClimbMember) => {
    const height = (96 * m.top) / climb.high;
    return {
      x: width / 2 + valued(all, m) * (1000 - 2 * width),
      y: 100 - height,
      width,
      height,
    };
  };
  return (
    <>
      <svg
        className="relief-section"
        viewBox="0 0 1000 100"
        preserveAspectRatio="none"
        role="img"
        aria-label={`Each member's height over its value, from ${memberName(solid, all[0])} to ${readout(all.at(-1)!.value)}, with member ${count(at.index + 1)} marked`}
      >
        {all
          .filter((m) => m.drawn && m !== at)
          .map((m) => (
            <rect key={m.index} fill={fill} {...bar(m)} />
          ))}
        <rect
          {...bar(at)}
          fill={at.drawn ? ink : "none"}
          stroke={ink}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <SteadyNote
        testid="followed-member"
        text={memberText(solid, at.index)}
        longest={longest}
      />
    </>
  );
}

// The tilted view's controls and the line followed: its climb in section,
// the surface along it filled and its own height stroked.
export function TiltedControls({
  solid,
  riser,
  tilt,
  dark,
  scheme,
}: {
  solid: PlanarSolid;
  riser: Riser;
  tilt: Tilt;
  dark: boolean;
  scheme: Scheme;
}) {
  const p = plotPalette(dark, scheme);
  const climb = solid.climb!;
  const blend = drawnBlend(climb, tilt);
  const f = followedLine(climb, tilt.followed, blend);
  const member = followedMember(climb, tilt.member);
  const longest = useMemo(
    () =>
      (climb.lines ?? [])
        .map((_, i) => (climb.profiles ? followedText(climb, i, riser) : ""))
        .reduce(longer, ""),
    [climb, riser],
  );
  return (
    <>
      <ClimbLegend
        dark={dark}
        scheme={scheme}
        followed={member ? "member" : f && riser.line}
        colors={solid.colors}
      />
      <div className="relief-sliders">
        <button type="button" disabled={!tilt.moved} onClick={tilt.reset}>
          Reset view
        </button>
        <label>
          <span>Light from</span>
          <input
            type="range"
            min={0}
            max={359}
            step={1}
            value={tilt.light}
            aria-valuetext={`${readout(tilt.light)} degrees`}
            onChange={(e) => tilt.setLight(e.currentTarget.valueAsNumber)}
          />
        </label>
        {climb.between && (
          <label>
            <span>Smooth to terraced</span>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={Math.round(100 * blend)}
              aria-valuetext={
                blend === 0
                  ? "the smooth climb"
                  : blend === 1
                    ? "the landings"
                    : `${readout(100 * blend)}% terraced`
              }
              onChange={(e) =>
                tilt.setBlend(e.currentTarget.valueAsNumber / 100)
              }
            />
          </label>
        )}
        <LandingSlider climb={climb} tilt={tilt} />
        {solid.colors && (
          <LayerSlider
            colors={solid.colors}
            layer={tilt.layer}
            onLayer={tilt.setLayer}
          />
        )}
        {member && (
          <label>
            <span>Follow a member</span>
            <input
              type="range"
              min={1}
              max={climb.members!.length}
              step={1}
              value={member.index + 1}
              aria-valuetext={`member ${member.index + 1} of ${climb.members!.length}, ${memberName(solid, member)}`}
              onChange={(e) =>
                tilt.setMember(e.currentTarget.valueAsNumber - 1)
              }
            />
          </label>
        )}
        {f && f.count > 1 && (
          <label>
            <span>Follow a {riser.line}</span>
            <input
              type="range"
              min={1}
              max={f.count}
              step={1}
              value={f.index + 1}
              aria-valuetext={`${riser.line} ${f.index + 1} of ${f.count}`}
              onChange={(e) =>
                tilt.setFollowed(e.currentTarget.valueAsNumber - 1)
              }
            />
          </label>
        )}
      </div>
      <LandingNote climb={climb} tilt={tilt} />
      {solid.colors && <LayerNote colors={solid.colors} layer={tilt.layer} />}
      {member && (
        <MemberSteps
          solid={solid}
          tilt={tilt}
          fill={mix(p.line, p.bg, 0.45)}
          ink={p.probe}
        />
      )}
      {f && (
        <>
          <ClimbSection
            heights={f.heights}
            from={f.from}
            to={f.to}
            crest={f.crest}
            riser={riser}
            fill={mix(p.line, p.bg, 0.45)}
            ink={p.probe}
            terraced={!!climb.landings}
          />
          <SteadyNote
            testid="followed-normal"
            text={followedText(climb, f.index, riser)}
            longest={longest}
          />
        </>
      )}
    </>
  );
}

// Which landing to show alone, in either view of the relief from the front.
export function LandingSlider({
  climb,
  tilt,
}: {
  climb: ClimbReport;
  tilt: Tilt;
}) {
  const n = climb.landings?.length ?? 0;
  if (n < 2) return null;
  const k = shownLanding(climb, tilt.landing) ? tilt.landing : 0;
  return (
    <label>
      <span>Show a landing</span>
      <input
        type="range"
        min={0}
        max={n}
        step={1}
        value={k}
        aria-valuetext={k ? `landing ${k} of ${n}` : "all of them"}
        onChange={(e) => tilt.setLanding(e.currentTarget.valueAsNumber)}
      />
    </label>
  );
}

const longer = (a: string, b: string) => (b.length > a.length ? b : a);

// The landing shown: its height, its layers and what shows of it.
export function LandingNote({
  climb,
  tilt,
  above = false,
}: {
  climb: ClimbReport;
  tilt: Tilt;
  above?: boolean;
}) {
  const texts = useMemo(() => {
    const all = climb.landings ?? [];
    const mm = (v: number) => `${readout(v, 4)} mm`;
    // Between the landings that stand, which need not reach the climb's ends.
    const tops = [...new Set([all[0], all.at(-1)].map((l) => mm(l?.top ?? 0)))];
    return [
      `${plural(all.length, "landing")}${all.length < (climb.levels ?? 0) ? ` of the ${count(climb.levels!)} asked for` : ""}, ${tops.length > 1 ? `from ${tops.join(" to ")}` : tops[0]} high.${all.length > 1 ? " Show one to see its height, layers and area." : ""}`,
      ...all.map(
        (l, i) =>
          `Landing ${count(i + 1)} of ${count(all.length)} stands ${mm(l.top)} high. It prints on ${landingLayers(l)}, and ${landingArea(l)} of it shows.${landingAsked(l)}`,
      ),
    ];
  }, [climb]);
  if (!climb.landings) return null;
  const drawn = (blend: number) =>
    blend === 1
      ? ""
      : ` Drawn ${blend === 0 ? "as the smooth climb" : `${readout(100 * blend)}% terraced`}; the file holds the landings.`;
  // Members move whole onto their landings: there is no way between to draw.
  const rest =
    above || climb.members
      ? ""
      : climb.between
        ? drawn(tilt.blend)
        : " There are too many to draw the way from the smooth climb.";
  return (
    <SteadyNote
      testid="landing-note"
      text={texts[shownLanding(climb, tilt.landing) ? tilt.landing : 0] + rest}
      longest={
        texts.reduce(longer) +
        (above || climb.members || !climb.between ? rest : drawn(0))
      }
    />
  );
}

// The tilted view's inks.
function ClimbLegend({
  dark,
  scheme,
  followed,
  colors,
}: {
  dark: boolean;
  scheme: Scheme;
  // The line followed, by what it is; none, no entry.
  followed?: string;
  colors?: ColorsReport;
}) {
  const p = plotPalette(dark, scheme);
  const entry = (key: string, color: string, name: string, shown = true) => ({
    key,
    shown,
    content: (
      <>
        <span
          className="base-dot"
          style={{ background: color, borderColor: color }}
        />
        {name}
      </>
    ),
  });
  return (
    <div className="legend garden-legend">
      <LegendEntries
        entries={[
          // Filaments that cycle are too many to say what each prints.
          ...(colors
            ? filamentEntries(
                p,
                colors.cycles
                  ? Array.from({ length: colors.filaments }, (_, i) => ({
                      filament: i + 1,
                      name: "",
                    }))
                  : filamentNames(colors, "landing"),
              )
            : [
                entry("low", climbInk(p, 0), "Low"),
                entry("high", climbInk(p, 1), "High"),
                entry("rest", floorInk(p), "Floor"),
              ]),
          entry(
            "followed",
            p.probe,
            `${capital(followed ?? "")} followed`,
            !!followed,
          ),
        ]}
      />
    </div>
  );
}

// Heights are drawn larger than lengths, from the bed up.
function ClimbSection({
  heights,
  from,
  to,
  crest,
  riser,
  fill,
  ink,
  terraced,
}: {
  heights: Float64Array;
  from: number;
  to: number;
  // The highest top, which every line's section has room for.
  crest: number;
  riser: Riser;
  fill: string;
  ink: string;
  terraced: boolean;
}) {
  const n = heights.length - 1;
  const Y = (z: number) => 100 - (96 * z) / crest;
  let d = "M0 100";
  heights.forEach((z, i) => {
    d += `L${(1000 * i) / n} ${Y(z)}`;
  });
  return (
    <svg
      className="relief-section"
      viewBox="0 0 1000 100"
      preserveAspectRatio="none"
      role="img"
      aria-label={
        from === to
          ? `The ${riser.line}'s own height over the surface along it, from the curve to the disk's edge`
          : terraced
            ? `The ${riser.line}'s smooth climb over the landings along it, from the curve to ${riser.end}`
            : `The ${riser.line}'s own climb over the surface along it, from the curve to ${riser.end}`
      }
    >
      <path fill={fill} d={`${d}L1000 100Z`} />
      <path
        fill="none"
        stroke={ink}
        strokeWidth={2}
        vectorEffect="non-scaling-stroke"
        d={`M0 ${Y(from)}L1000 ${Y(to)}`}
      />
    </svg>
  );
}
