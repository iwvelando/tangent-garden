// A climbing relief from the side (#768): the prepared solid's own
// triangles under a low light, where its slopes show, and one line followed
// from the curve to its center of curvature or its contact with the caustic
// (#772). A line-density relief is seen the same way, with a section across it
// (#774, Crowded.tsx), as are an iterated map's visits (#789, VisitView.tsx) and Newton basins (#790, BasinView.tsx) and a receiver's light (#791, LightView.tsx), an engraving that rises in order with one member
// followed instead (#775), and a packing that rises by generation with one
// circle (#777). A pursuit that climbs in time is followed by its clock, every
// pursuer at once (#786), and so are a vector field's lines, seed by seed (#787). The
// view, the light, the line followed and the section are the workshop's alone: they never reach the request, the file or a link.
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
  memberPaths,
  whyLow,
  type ClimbMember,
  type ClimbOrder,
  type ClimbReport,
  type Riser,
} from "./climb";
import {
  birthPaths,
  circleAt,
  circlesPrinted,
  circleText,
  landingGeneration,
  latest,
  openingCircle,
  placeOf,
  type BirthReport,
} from "./births";
import { sectionLine } from "./density";
import { levelText } from "./field";
import { outlineText } from "./history";
import {
  chaseMoment,
  lastMoment,
  smoothMoment,
  type ChaseReport,
} from "./pursuit";
import { ChaseSection } from "./ChaseSection";
import { followedLoom, followedStep, loomPath, loomPlace } from "./diptych";
import {
  flowMoment,
  lastStep,
  smoothPlace,
  type FlowReport,
} from "./streamline";
import { StreamSection } from "./StreamSection";
import {
  placesText,
  smoothTop,
  turnPoint,
  turnSection,
  turnText,
  turnTrack,
  type TurnReport,
} from "./turns";
import { basinAlong, basinSection } from "./basins";
import { lightAlong, lightSection } from "./light";
import { lightMap, outcomeMap } from "./outcomes";
import { placeAlong, visitSection } from "./visits";
import type { PlanarSolid } from "./model";
import "../paths/paths.css";

type Scheme = Parameters<typeof plotPalette>[1];
// What the view reads of a solid, a lace's (#779) as well as a relief's.
export type TiltedSolid = Pick<
  PlanarSolid,
  | "vertices"
  | "triangles"
  | "levels"
  | "mesh"
  | "clip"
  | "grid"
  | "settings"
  | "members"
  | "climb"
  | "density"
  | "visits"
  | "basins"
  | "light"
  | "colors"
  | "radius"
>;

const rgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16) / 255,
  parseInt(hex.slice(3, 5), 16) / 255,
  parseInt(hex.slice(5, 7), 16) / 255,
];
// Low enough to look across the slopes, the plaque filling the frame.
export const opening: Turn = { yaw: 0.5, pitch: 0.5, zoom: 1.75 };
// Two panels to compare (#784) are seen from higher, where their curves show whole.
export const pairOpening: Turn = { yaw: 0, pitch: 0.95, zoom: 1.48 };
// Where the lamp stands when the view opens, and its height, in degrees.
const openingLight = 235;
const lampHeight = (24 * Math.PI) / 180;

// The view's state, held by the workshop so that looking from above, or at
// the back, keeps it.
export function useTilted(home = opening) {
  const [turn, setTurn] = useState<Turn>(home);
  const [light, setLight] = useState(openingLight);
  // The line picked to follow; none yet follows the opening one.
  const [followed, setFollowed] = useState<number>();
  // The member of an engraving followed, from 0, which stays the same member
  // when the climb turns around (#775).
  const [member, setMember] = useState(0);
  // The circle of a packing followed, by its number there, which stays the same
  // when the climb turns around (#777); none yet follows the opening one.
  const [circle, setCircle] = useState<number>();
  // The place followed along a curve that rises with its curvature (#776), as a
  // share of its length; none yet follows its sharpest turn.
  const [place, setPlace] = useState<number>();
  // The step of time a chase (#786) or a flow (#787) is shown at; none yet is its
  // opening one.
  const [moment, setMoment] = useState<number>();
  // How far a terraced climb is drawn from its smooth slopes to its landings
  // (#769), and the landing shown alone, counted from 1; 0 is none.
  const [blend, setBlend] = useState(1);
  const [landing, setLanding] = useState(0);
  // The layer a pre-colored print is stopped at (#770), counted from 1; 0 is
  // the whole print.
  const [layer, setLayer] = useState(0);
  // The way a line-density relief's section runs (#774), or a map's visits' (#789),
  // Newton basins' (#790) or a receiver's light's (#791), in degrees.
  const [section, setSection] = useState(90);
  return {
    home,
    turn,
    setTurn,
    light,
    setLight,
    followed,
    setFollowed,
    member,
    setMember,
    circle,
    setCircle,
    place,
    setPlace,
    moment,
    setMoment,
    blend,
    setBlend,
    landing,
    setLanding,
    layer,
    setLayer,
    section,
    setSection,
    reset: () => {
      setTurn(home);
      setLight(openingLight);
      setBlend(1);
      setLayer(0);
    },
    moved:
      turn !== home || light !== openingLight || blend !== 1 || layer !== 0,
  };
}
export type Tilt = ReturnType<typeof useTilted>;

// The landing shown alone, if one is picked and still there.
export const shownLanding = (r: ClimbReport | undefined, landing: number) =>
  landing > 0 ? r?.landings?.[landing - 1] : undefined;

// How far from the smooth climb the view stands: all the way where there is
// no way between them to draw.
const drawnBlend = (r: ClimbReport, tilt: Tilt) => (r.between ? tilt.blend : 1);

// The place followed on a curve that rises with its curvature.
function useTurn(r: TurnReport | undefined, place: number | undefined) {
  const track = useMemo(() => r && turnTrack(r), [r]);
  return useMemo(() => {
    const point = r && track && turnPoint(r, track, place);
    return point && { track: track!, point };
  }, [r, track, place]);
}

// The moment a chase is shown at.
const useMoment = (r: ChaseReport | undefined, at: number | undefined) =>
  useMemo(() => r && chaseMoment(r, at), [r, at]);

const useStream = (r: FlowReport | undefined, at: number | undefined) =>
  useMemo(() => r && flowMoment(r, at), [r, at]);

// The place in the report of the circle followed.
const followedCircle = (r: BirthReport | undefined, circle?: number) =>
  r && placeOf(r, circle ?? openingCircle(r));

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
  mark,
  artwork = "relief-artwork",
  named,
}: {
  solid: TiltedSolid;
  tilt: Tilt;
  stale: boolean;
  busy: boolean;
  dark: boolean;
  scheme: Scheme;
  onFail: (message: string) => void;
  // A point to mark on the drawing, in millimeters (#779).
  mark?: [number, number, number];
  // Its canvas's ID and which relief it is, where two stand side by side (#784).
  artwork?: string;
  named?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewer = useRef<ReturnType<typeof createMeshViewer> | null>(null);
  // The frame's width over its height, for what is drawn over it.
  const [aspect, setAspect] = useState(4 / 3);
  // Its width in pixels, which the dots' size is a share of.
  const [wide, setWide] = useState(0);
  const { turn, setTurn, light } = tilt;
  // One or the other: lines that climb, or a height field. A map's visits (#789), Newton
  // basins (#790) or a receiver's light (#791) are the field, or the climb once they are cut into terraces.
  const { climb, density, visits, basins, light: lit } = solid;
  const field = density ?? (climb ? undefined : (visits ?? basins ?? lit));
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
      { blend, lit: landing?.top, printed, sloped: !!climb?.riser },
    );
  };
  useEffect(() => {
    const { vertices: v, triangles: t } = solid;
    const floor = field ? -1 : solid.levels.Rest + 1e-6;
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
      field && Array.from({ length: 256 }, (_, i) => rgb(fieldInk(p, i / 255)));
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
  // Newton basins tint their surface by where its starts end, and a receiver's light by
  // where it is dark or unresolved.
  useEffect(() => {
    viewer.current?.outcomes(
      colors
        ? undefined
        : basins?.marks
          ? outcomeMap(basins, dark)
          : lit?.marks
            ? lightMap(lit, plotPalette(dark, scheme))
            : undefined,
    );
  }, [solid, dark, scheme]);
  const redraw = useRef(draw);
  redraw.current = draw;
  useEffect(draw);
  useEffect(() => {
    const c = canvas.current!;
    const size = new ResizeObserver(() => {
      setAspect(c.clientWidth / Math.max(1, c.clientHeight));
      setWide(c.clientWidth);
      redraw.current();
    });
    size.observe(c);
    return () => size.disconnect();
  }, []);

  // The followed line over the drawing, at the surface's own height, as the
  // viewer projects it: about the center of the solid's box.
  const crossed = useMemo(
    () =>
      basins
        ? basinSection(basins, tilt.section)
        : lit
          ? lightSection(lit, tilt.section)
          : visits && visitSection(visits, tilt.section),
    [visits, basins, lit, tilt.section],
  );
  const followed = useMemo(
    () =>
      climb
        ? followedLine(climb, tilt.followed, blend)
        : density && sectionLine(density, solid, tilt.section),
    [solid, tilt.followed, tilt.section, blend],
  );
  const member = followedMember(climb, tilt.member);
  const circle = followedCircle(climb?.births, tilt.circle);
  const bend = useTurn(climb?.turns, tilt.place);
  const moment = useMoment(climb?.chase, tilt.moment);
  const stream = useStream(climb?.flow, tilt.moment);
  const loom = climb?.loom;
  // The line followed, and what of a member lies under higher ones; or the
  // place followed on a curve, and those without curvature, as dots.
  const [path, under, dot, places] = useMemo((): [
    string,
    string,
    string[],
    string[],
  ] => {
    if (
      !followed &&
      !crossed &&
      !member &&
      !bend &&
      !mark &&
      !moment &&
      !stream &&
      !loom &&
      circle === undefined
    )
      return ["", "", [], []];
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
    if (mark) return ["", "", [at(...mark)], []];
    if (crossed) {
      // The surface along the section, and the place followed there.
      const a = (tilt.section * Math.PI) / 180;
      const spot = ({ along, height }: { along: number; height: number }) => {
        const u = (2 * along - 1) * solid.radius;
        return at(u * Math.cos(a), u * Math.sin(a), height);
      };
      const place = basins
        ? basinAlong(basinSection(basins, tilt.section), tilt.place)
        : lit
          ? lightAlong(lightSection(lit, tilt.section), tilt.place)
          : placeAlong(visitSection(visits!, tilt.section), tilt.place);
      return [
        crossed.map((p, i) => `${i ? "L" : "M"}${spot(p)}`).join(""),
        "",
        place ? [spot(place)] : [],
        [],
      ];
    }
    if (bend) {
      // A stem from a straight stretch's height to the curve's own.
      const { x, y, curvature } = bend.point,
        r = climb!.turns!;
      // Partway to its landings, as far as the surface is drawn.
      const asked = solid.settings as { climb?: { high: number } };
      const slope = (k: number) =>
        smoothTop(
          r,
          k,
          solid.levels.Plan,
          solid.levels.Rest + (asked.climb?.high ?? 0),
        );
      const drawn = (k: number, landed: number) =>
        blend < 1 ? (1 - blend) * slope(k) + blend * landed : landed;
      // On the solid's own top, a step's slope included, unless a higher
      // stretch hides it.
      const { top: own, over, surface } = bend.point;
      const top = drawn(curvature, over > own + 0.03 ? own : surface),
        neutral = drawn(0, r.neutral);
      return [
        `M${at(x, y, neutral)}L${at(x, y, top)}`,
        "",
        [at(x, y, top)],
        (r.places ?? []).map((p) => at(p.at[0], p.at[1], neutral)),
      ];
    }
    if (moment) {
      // Every pursuer at this moment, joined to its target, at the one height.
      const { settings, levels } = solid;
      const asked = settings as { climb?: { high: number } };
      const slope = smoothMoment(
        climb!.chase!,
        moment.t,
        levels.Plan,
        levels.Rest + (asked.climb?.high ?? 0),
      );
      const own =
        blend < 1 ? (1 - blend) * slope + blend * moment.top : moment.top;
      const spots = moment.places.map((p) =>
        Number.isNaN(p.over) ? undefined : at(p.x, p.y, own),
      );
      const edges = spots
        .map((a, i) => {
          const b = spots[(i + 1) % spots.length];
          return a && b ? `M${a}L${b}` : "";
        })
        .join("");
      return [edges, "", spots.filter((a) => a !== undefined), []];
    }
    if (stream) {
      // Every seed at this moment, on a stem from the low rise to its own height.
      const { settings, levels } = solid;
      const asked = settings as { climb?: { high: number } };
      const spots = stream.places.flatMap((p) => {
        if (!p || Number.isNaN(p.over)) return [];
        const slope = smoothPlace(
          climb!.flow!,
          stream.t,
          p.speed,
          levels.Plan,
          levels.Rest + (asked.climb?.high ?? 0),
        );
        const top = blend < 1 ? (1 - blend) * slope + blend * p.top : p.top;
        return [[at(p.x, p.y, climb!.low), at(p.x, p.y, top)]];
      });
      return [
        spots.map(([low, top]) => `M${low}L${top}`).join(""),
        "",
        spots.map(([, top]) => top),
        [],
      ];
    }
    if (loom) {
      const line = followedLoom(loom, tilt.followed);
      const { at: p } = loomPlace(
        loom,
        line,
        followedStep(loom, line, tilt.moment),
      );
      return [
        loomPath(loom, line, at),
        "",
        p && !Number.isNaN(p.over) ? [at(p.x, p.y, p.top)] : [],
        [],
      ];
    }
    if (circle !== undefined)
      return [...birthPaths(climb!.births!, circle, at), [], []];
    if (member) {
      // At its own height throughout, so that it reads as one line passing
      // beneath the others.
      return [...memberPaths(climb!.trace!, member, at), [], []];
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
    return [d, "", [], []];
  }, [
    climb,
    followed,
    crossed,
    tilt.section,
    tilt.place,
    member,
    circle,
    bend,
    moment,
    stream,
    loom,
    tilt.followed,
    tilt.moment,
    mark,
    turn,
    aspect,
    printed,
    blend,
  ]);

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
        id={artwork}
        className="paths-canvas"
        role="img"
        aria-busy={busy}
        data-blur={density?.blur ?? visits?.blur ?? basins?.blur ?? lit?.blur}
        data-width={basins?.width}
        data-reading={basins?.reading}
        data-full={basins?.reading === "steps" ? basins.full : lit?.full}
        data-transfer={lit?.transfer}
        data-contrast={visits?.contrast ?? lit?.contrast}
        aria-label={`${named ? `${named}: t` : "T"}he ${
          stale
            ? "relief last prepared, tilted, before the settings changed"
            : "prepared relief, tilted under a low light"
        }`}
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
          else if (e.key === "Home") setTurn(tilt.home);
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
        {/* Ellipses, round once the drawing stretches them: iOS Safari
            stretches a dot drawn as a line's round end. */}
        {wide > 0 &&
          [
            { at: places, ink: p.probeTangent, radius: 4 },
            { at: dot, ink: p.probe, radius: 5.5 },
          ].flatMap(({ at, ink, radius }) =>
            at.map((spot, i) => {
              const [cx, cy] = spot.split(" ");
              const rx = (100 * radius) / wide;
              return (
                <ellipse
                  key={`${ink} ${i}`}
                  cx={cx}
                  cy={cy}
                  rx={rx}
                  ry={rx * aspect}
                  fill={ink}
                />
              );
            }),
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
export function orderedEnds(solid: TiltedSolid, order: ClimbOrder) {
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
  if (all.length < 2) return 0;
  const a = all[0].value / 2;
  return (m.value / 2 - a) / (all.at(-1)!.value / 2 - a);
};

export function memberText(solid: TiltedSolid, index: number) {
  const all = solid.climb!.members!,
    m = all[index];
  if (solid.climb!.history) return outlineText(solid.climb!.history, m);
  if (solid.climb!.field) return levelText(solid.climb!.field, m);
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
  solid: TiltedSolid;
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
        aria-label={
          climb.history
            ? `Each outline's height over its time, from the first to the last, with outline ${count(at.index + 1)} marked`
            : climb.field
              ? `Each level's height over its value, from the first to the last, with level ${count(at.index + 1)} marked`
              : `Each member's height over its value, from ${memberName(solid, all[0])} to ${readout(all.at(-1)!.value)}, with member ${count(at.index + 1)} marked`
        }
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

// The generation the followed circle was born in among the others: each one's
// height, the seeds' at the left, with a gap for one that prints nothing (#777).
function GenerationSteps({
  births: r,
  high,
  circle,
  fill,
  ink,
}: {
  births: BirthReport;
  high: number;
  circle: number;
  fill: string;
  ink: string;
}) {
  const longest = useMemo(
    () =>
      Array.from({ length: circlesPrinted(r) }, (_, i) =>
        circleText(r, i),
      ).reduce(longer, ""),
    [r],
  );
  const all = r.generations.slice(0, 1 + latest(r).generation);
  const own = circleAt(r, circle).generation;
  const step = 1000 / all.length;
  return (
    <>
      <svg
        className="relief-section"
        viewBox="0 0 1000 100"
        preserveAspectRatio="none"
        role="img"
        aria-label={`Each generation's height, from the seed circles to generation ${count(all.length - 1)}, with ${own ? `generation ${count(own)}` : "the seed circles"} marked`}
      >
        {all.map((g) => {
          const height = (96 * g.top) / high;
          return (
            <rect
              key={g.generation}
              fill={g.generation === own ? ink : fill}
              x={(g.generation + 0.06) * step}
              y={100 - height}
              width={0.88 * step}
              height={height}
            />
          );
        })}
      </svg>
      <SteadyNote
        testid="followed-circle"
        text={circleText(r, circle)}
        longest={longest}
      />
    </>
  );
}

// Heights along the whole curve, one end to the other, with the neutral height
// and the place followed, and what stands there (#776).
function TurnSection({
  solid,
  tilt,
  fill,
  ink,
  rule,
}: {
  solid: TiltedSolid;
  tilt: Tilt;
  fill: string;
  ink: string;
  rule: string;
}) {
  const climb = solid.climb!,
    r = climb.turns!;
  const { track, point } = useTurn(r, tilt.place)!;
  const Y = (z: number) => 100 - (96 * z) / climb.high;
  const { surface, own } = useMemo(
    () => turnSection(r, track, (u) => 1000 * u, Y),
    [r, track],
  );
  const text = turnText(
    r,
    point,
    r.members.length > 1
      ? memberName(solid, { index: point.member })
      : undefined,
  );
  const places = placesText(r);
  return (
    <>
      <svg
        className="relief-section"
        viewBox="0 0 1000 100"
        preserveAspectRatio="none"
        role="img"
        aria-label={`The curve's height along its whole length, over the surface there, with the ${r.reading === "signed" ? "neutral" : "straight stretch's"} height dashed and the place followed marked`}
      >
        <path fill={fill} d={surface} />
        <path
          fill="none"
          stroke={rule}
          strokeDasharray="5 4"
          vectorEffect="non-scaling-stroke"
          d={`M0 ${Y(r.neutral)}H1000`}
        />
        <path
          fill="none"
          stroke={rule}
          strokeWidth={1.5}
          vectorEffect="non-scaling-stroke"
          d={own}
        />
        <path
          fill="none"
          stroke={ink}
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
          d={`M${1000 * point.along} 0V100`}
        />
      </svg>
      <SteadyNote
        testid="followed-turn"
        text={text}
        // Room for the most that is ever said.
        longest={`${turnText(r, { ...point, t: -0.12345, curvature: -1.2345e-5, top: r.reading === "signed" ? r.neutral - 1.234 : point.top, over: 99.99 }, r.members.length > 1 ? longestName(solid) : undefined)}${r.cut ? " It is past full height, cut off level." : ""}`}
      />
      {places && (
        <p className="note" data-testid="turn-places">
          {places}
        </p>
      )}
    </>
  );
}
const longestName = (solid: TiltedSolid) =>
  solid
    .climb!.turns!.members.map((m) => memberName(solid, m))
    .reduce(longer, "");

// A solid with no line of its own to follow.
const noRiser: Riser = {
  choice: "",
  crest: "",
  line: "",
  climbers: "",
  end: "",
};

// The tilted view's controls and the line followed: its climb in section,
// the surface along it filled and its own height stroked.
export function TiltedControls({
  solid,
  riser = noRiser,
  tilt,
  dark,
  scheme,
  marked,
  named,
}: {
  solid: TiltedSolid;
  // The lines it can follow, where it has any.
  riser?: Riser;
  // What the marked point is, and what a landing holds, by its top (#779).
  marked?: string;
  named?: (top: number) => string;
  tilt: Tilt;
  dark: boolean;
  scheme: Scheme;
}) {
  const p = plotPalette(dark, scheme);
  const climb = solid.climb!;
  const blend = drawnBlend(climb, tilt);
  const f = followedLine(climb, tilt.followed, blend);
  const member = followedMember(climb, tilt.member);
  const noun = climb.history ? "outline" : climb.field ? "level" : "member";
  const circle = followedCircle(climb.births, tilt.circle);
  const turn = useTurn(climb.turns, tilt.place);
  const moment = useMoment(climb.chase, tilt.moment);
  const stream = useStream(climb.flow, tilt.moment);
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
        followed={
          member
            ? noun
            : circle !== undefined
              ? "circle"
              : climb.loom
                ? "line"
                : moment || stream
                  ? "moment"
                  : turn
                    ? "place"
                    : f && riser.line
        }
        between={
          circle !== undefined && circleAt(climb.births!, circle).generation > 0
        }
        places={!!climb.turns?.count}
        marked={marked}
        openwork={!solid.levels.Rest}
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
        {!climb.loom && <LandingSlider climb={climb} tilt={tilt} />}
        {solid.colors && (
          <LayerSlider
            colors={solid.colors}
            layer={tilt.layer}
            onLayer={tilt.setLayer}
          />
        )}
        {member && (
          <label>
            <span>
              Follow{" "}
              {climb.history
                ? "an outline"
                : climb.field
                  ? "a level"
                  : "a member"}
            </span>
            <input
              type="range"
              min={1}
              max={climb.members!.length}
              step={1}
              value={member.index + 1}
              aria-valuetext={`${noun} ${member.index + 1} of ${climb.members!.length}${climb.history ? "" : climb.field ? `, F = ${readout(member.value, 4)}` : `, ${memberName(solid, member)}`}`}
              onChange={(e) =>
                tilt.setMember(e.currentTarget.valueAsNumber - 1)
              }
            />
          </label>
        )}
        {circle !== undefined && (
          <label>
            <span>Follow a circle</span>
            <input
              type="range"
              min={1}
              max={circlesPrinted(climb.births!)}
              step={1}
              value={circle + 1}
              aria-valuetext={`circle ${count(circleAt(climb.births!, circle).number + 1)}, generation ${count(circleAt(climb.births!, circle).generation)}`}
              onChange={(e) =>
                tilt.setCircle(
                  circleAt(climb.births!, e.currentTarget.valueAsNumber - 1)
                    .number,
                )
              }
            />
          </label>
        )}
        {turn && (
          <label>
            <span>Follow the curve</span>
            <input
              type="range"
              min={0}
              max={1000}
              step={1}
              value={Math.round(1000 * (tilt.place ?? turn.point.along))}
              aria-valuetext={`t = ${readout(turn.point.t, 4)}, ${readout(turn.point.top, 3)} mm high`}
              onChange={(e) =>
                tilt.setPlace(e.currentTarget.valueAsNumber / 1000)
              }
            />
          </label>
        )}
        {moment && (
          <label>
            <span>Follow the chase</span>
            <input
              type="range"
              min={0}
              max={lastMoment(climb.chase!)}
              step={1}
              value={moment.index}
              aria-valuetext={`t = ${readout(moment.t, 4)}, ${readout(moment.top, 3)} mm high`}
              onChange={(e) => tilt.setMoment(e.currentTarget.valueAsNumber)}
            />
          </label>
        )}
        {stream && (
          <label>
            <span>Follow the flow</span>
            <input
              type="range"
              min={0}
              max={lastStep(climb.flow!)}
              step={1}
              value={stream.index}
              aria-valuetext={`t = ${readout(stream.t, 4)}`}
              onChange={(e) => tilt.setMoment(e.currentTarget.valueAsNumber)}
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
      {!climb.loom && <LandingNote climb={climb} tilt={tilt} named={named} />}
      {solid.colors && <LayerNote colors={solid.colors} layer={tilt.layer} />}
      {member && (
        <MemberSteps
          solid={solid}
          tilt={tilt}
          fill={mix(p.line, p.bg, 0.45)}
          ink={p.probe}
        />
      )}
      {circle !== undefined && (
        <GenerationSteps
          births={climb.births!}
          high={climb.high}
          circle={circle}
          fill={mix(p.line, p.bg, 0.45)}
          ink={p.probe}
        />
      )}
      {moment && (
        <ChaseSection
          chase={climb.chase!}
          moment={moment}
          line={p.incident}
          ink={p.probe}
        />
      )}
      {stream && (
        <StreamSection
          flow={climb.flow!}
          moment={stream}
          line={p.incident}
          ink={p.probe}
        />
      )}
      {turn && (
        <TurnSection
          solid={solid}
          tilt={tilt}
          fill={mix(p.line, p.bg, 0.45)}
          ink={p.probe}
          rule={p.incident}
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
  named,
}: {
  climb: ClimbReport;
  tilt: Tilt;
  above?: boolean;
  named?: (top: number) => string;
}) {
  const texts = useMemo(() => {
    const all = climb.landings ?? [];
    const mm = (v: number) => `${readout(v, 4)} mm`;
    // A packing's landing is a generation.
    const born = (top: number) => {
      if (named) return named(top);
      const g = climb.births && landingGeneration(climb.births, top);
      return g === undefined
        ? ""
        : g
          ? `, generation ${count(g)},`
          : ", the seed circles,";
    };
    // Between the landings that stand, which need not reach the climb's ends.
    const tops = [...new Set([all[0], all.at(-1)].map((l) => mm(l?.top ?? 0)))];
    return [
      `${plural(all.length, "landing")}${all.length < (climb.levels ?? 0) ? ` of the ${count(climb.levels!)} asked for` : ""}, ${tops.length > 1 ? `from ${tops.join(" to ")}` : tops[0]} high.${all.length > 1 ? " Show one to see its height, layers and area." : ""}`,
      ...all.map(
        (l, i) =>
          `Landing ${count(i + 1)} of ${count(all.length)}${born(l.top)} stands ${mm(l.top)} high. It prints on ${landingLayers(l)}, and ${landingArea(l, "of it shows")}.${landingAsked(l)}`,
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
    above || climb.members || climb.births || named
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
        (above || climb.members || climb.births || !climb.between
          ? rest
          : drawn(0))
      }
    />
  );
}

// The tilted view's inks.
function ClimbLegend({
  dark,
  scheme,
  followed,
  between = false,
  places,
  marked,
  openwork = false,
  colors,
}: {
  dark: boolean;
  scheme: Scheme;
  // The line followed, by what it is; none, no entry.
  followed?: string;
  // Whether the three circles a followed one was born between are dashed.
  between?: boolean;
  // Whether places without curvature are marked.
  places: boolean;
  marked?: string;
  openwork?: boolean;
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
                entry("rest", floorInk(p), "Floor", !openwork),
              ]),
          entry("marked", p.probe, marked ?? "", !!marked),
          entry(
            "followed",
            p.probe,
            `${capital(followed ?? "")} followed`,
            !!followed,
          ),
          {
            key: "between",
            shown: between,
            content: (
              <>
                <span
                  className="base-dot"
                  style={{
                    background: `repeating-linear-gradient(90deg, ${p.probe} 0 4px, transparent 4px 7px)`,
                  }}
                />
                Born between
              </>
            ),
          },
          entry("places", p.probeTangent, "No curvature", places),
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
