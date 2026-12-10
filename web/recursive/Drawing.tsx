import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { usePageGestures } from "../page-gestures";
import type { PlotCamera } from "../planar-link";
import type { ColorScheme } from "../color-schemes";
import { plotPalette } from "../palette";
import { svgStroke, type LineWeight } from "../line-weight";
import {
  ancestorsOf,
  branchOf,
  familyOf,
  hitPiece,
  recursiveLimits,
  recursivePage,
  type RecursiveResult,
} from "./model";
import {
  drawnDepth,
  drawnView,
  piecePaths,
  segmentsPath,
  trianglesPath,
  type DrawnView,
} from "./paths";

export type RecursiveDrawingProps = {
  result: RecursiveResult;
  // The generation drawn: the result's own, or an earlier one while the
  // generations play.
  shown: number;
  // The selected node, or −1.
  selected: number;
  camera: PlotCamera;
  dark: boolean;
  scheme: ColorScheme;
  weight: LineWeight;
  // While the generations play, the one before is drawn faintly beneath.
  ghost?: boolean;
  // Device pixels per page unit, below which pieces are drawn as their
  // ancestors (paths.ts); absent for a vector still, which holds every
  // piece in view.
  pixels?: number;
};
const { width, height } = recursivePage;

function Pieces(p: RecursiveDrawingProps) {
  const palette = plotPalette(p.dark, p.scheme),
    stroke = svgStroke(p.weight);
  const r = p.result,
    g = p.shown;
  const f = familyOf(r.family);
  // The path data depends on the zoom and the pan's anchor cell only.
  const view = drawnView(p.camera);
  const { zoom, ax, ay } = view;
  const at: DrawnView = useMemo(() => ({ zoom, ax, ay }), [zoom, ax, ay]);
  const pathOf = (nodes: Iterable<number>) =>
    f.regions ? trianglesPath(r, nodes, at) : segmentsPath(r, nodes, at);
  const inks = [palette.base, palette.derived, palette.third];
  // A selection past the generation drawn is not drawn.
  const selected =
    p.selected >= 0 && r.generation[p.selected] <= g ? p.selected : -1;
  // Generation g's pieces as drawn, and the one before for the ghost.
  const paths = useMemo(() => {
    const main = piecePaths(r, g, at, p.pixels);
    const before =
      p.ghost && g > 0 ? piecePaths(r, g - 1, at, p.pixels) : undefined;
    return {
      ...main,
      ghost: before ? before.seed + before.branches.join("") : "",
    };
  }, [r, g, at, p.ghost, p.pixels]);
  const highlight = useMemo(() => {
    if (selected < 0) return null;
    const ancestors = ancestorsOf(r, selected);
    return {
      ancestors: ancestors.length ? pathOf(ancestors) : "",
      parent: ancestors.length && !f.regions ? pathOf(ancestors.slice(-1)) : "",
      piece: pathOf([selected]),
      branch: branchOf(r, selected),
    };
  }, [r, selected, at]);
  const recede = selected >= 0 ? 0.32 : undefined;
  const out: ReactNode[] = [];
  if (paths.ghost)
    out.push(
      <path
        key="ghost"
        data-role="ghost"
        d={paths.ghost}
        fill="none"
        stroke={palette.line}
        opacity={0.45}
        {...stroke(0.8)}
      />,
    );
  if (f.regions) {
    if (paths.seed)
      out.push(
        <path
          key="seed"
          data-role="pieces"
          data-branch="seed"
          d={paths.seed}
          fill={palette.base}
          opacity={recede}
          fillOpacity={paths.coverage < 1 ? paths.coverage : undefined}
        />,
      );
    paths.branches.forEach((d, b) =>
      out.push(
        <path
          key={b}
          data-role="pieces"
          data-branch={b}
          d={d}
          fill={inks[b]}
          opacity={recede}
          fillOpacity={paths.coverage < 1 ? paths.coverage : undefined}
        />,
      ),
    );
  } else {
    out.push(
      <path
        key="fill"
        data-role="interior"
        d={paths.region}
        fill={palette.base}
        opacity={0.1}
        stroke="none"
      />,
    );
    paths.branches.forEach((d, b) =>
      out.push(
        <path
          key={b}
          data-role="pieces"
          data-branch={b}
          d={d}
          fill="none"
          stroke={inks[b]}
          strokeLinejoin="round"
          opacity={recede}
          {...stroke(1.4)}
        />,
      ),
    );
  }
  if (highlight) {
    const ink = highlight.branch < 0 ? palette.base : inks[highlight.branch];
    if (highlight.ancestors && f.regions)
      out.push(
        <path
          key="ancestors"
          data-role="ancestors"
          d={highlight.ancestors}
          fill="none"
          stroke={palette.text}
          strokeLinejoin="round"
          {...stroke(1.2)}
        />,
      );
    if (highlight.parent)
      out.push(
        <path
          key="parent"
          data-role="parent"
          d={highlight.parent}
          fill="none"
          stroke={palette.text}
          strokeDasharray="6 5"
          {...stroke(1.2)}
        />,
      );
    out.push(
      <path
        key="selected"
        data-role="selected"
        d={highlight.piece}
        fill={f.regions ? ink : "none"}
        stroke={f.regions ? palette.text : ink}
        strokeLinejoin="round"
        strokeLinecap="round"
        {...stroke(f.regions ? 1.6 : 4)}
      />,
    );
  }
  return <>{out}</>;
}

function Art(p: RecursiveDrawingProps & { clip?: string }) {
  const palette = plotPalette(p.dark, p.scheme);
  return (
    <>
      {p.clip && (
        <defs>
          <clipPath id={p.clip}>
            <rect width={width} height={height} />
          </clipPath>
        </defs>
      )}
      <rect width={width} height={height} fill={palette.bg} />
      <g clipPath={p.clip ? `url(#${p.clip})` : undefined}>
        <g
          transform={`translate(${drawnView(p.camera).dx} ${drawnView(p.camera).dy})`}
        >
          <Pieces {...p} />
        </g>
      </g>
    </>
  );
}

// The still and export page: the same vector pieces, with the study's
// record in the root's desc rather than in the drawing.
export function RecursiveStill(
  p: RecursiveDrawingProps & { metadata: unknown },
) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      style={{ background: plotPalette(p.dark, p.scheme).bg }}
    >
      <desc>{JSON.stringify(p.metadata)}</desc>
      <Art {...p} clip="recursive-clip" />
    </svg>
  );
}

// The live drawing: drag to pan, wheel or pinch to zoom, keys to move, and
// a click or tap on a piece to select it.
export function RecursiveDrawing(
  p: RecursiveDrawingProps & {
    busy: boolean;
    label: string;
    onCamera?: (c: PlotCamera) => void;
    onSelect?: (i: number) => void;
    // The generation drawn, when detail under a pixel is drawn coarser.
    onDepth?: (depth: number) => void;
  },
) {
  const gestures = usePageGestures({
    page: recursivePage,
    range: recursiveLimits.zoom,
    camera: p.camera,
    onCamera: p.onCamera,
    onTap:
      p.onSelect &&
      ((at, tolerance) => {
        const i = hitPiece(p.result, p.shown, at, p.camera, tolerance);
        if (i >= 0) p.onSelect?.(i);
      }),
  });
  // Device pixels per page unit, as the drawing is laid out now: the
  // detail pieces are drawn at (paths.ts).
  const [pixels, setPixels] = useState<number>();
  const svg = gestures.ref;
  useLayoutEffect(() => {
    const e = svg.current;
    if (!e) return;
    // Laid out at no width (hidden), it draws as at one pixel per unit.
    const measure = () =>
      setPixels(
        (e.getBoundingClientRect().width * (devicePixelRatio || 1)) / width ||
          1,
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(e);
    return () => observer.disconnect();
  }, []);
  const depth =
    pixels === undefined
      ? undefined
      : drawnDepth(p.result, p.shown, p.camera.zoom, pixels);
  const onDepth = useRef(p.onDepth);
  onDepth.current = p.onDepth;
  useLayoutEffect(() => {
    if (depth !== undefined) onDepth.current?.(depth);
  }, [depth]);
  return (
    <svg
      {...gestures}
      id="recursive-artwork"
      overflow="hidden"
      style={{ background: plotPalette(p.dark, p.scheme).bg }}
      className="recursive-drawing"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={p.label}
      aria-busy={p.busy}
      data-zoom={p.camera.zoom}
      data-pan={`${p.camera.x},${p.camera.y}`}
      data-selected={p.selected}
      data-shown={p.shown}
      data-depth={depth}
    >
      {pixels !== undefined && <Art {...p} pixels={pixels} />}
    </svg>
  );
}
