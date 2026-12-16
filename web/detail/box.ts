// A detail's region over a solid's 3D drawing: the box's twelve edges as a
// path in percent of the drawing, projected exactly as the mesh viewer
// frames the solid (web/paths/viewer.ts). Geometry only.
import { turnBasis, type Turn } from "../paths/viewer";
import { regionCorners, type DetailRegion } from "./model";

export function regionBox(
  vertices: Float64Array,
  region: DetailRegion,
  turn: Turn,
  upright: boolean,
  { clientWidth: w, clientHeight: h }: HTMLCanvasElement,
  // How far the viewer's frame is raised above the solid.
  above = 0,
) {
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vertices.length; i += 3)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], vertices[i + k]);
      hi[k] = Math.max(hi[k], vertices[i + k]);
    }
  const z0 = Number.isFinite(region.bottom ?? NaN) ? region.bottom! : lo[2],
    z1 = Number.isFinite(region.top ?? NaN) ? region.top! : hi[2];
  hi[2] += above;
  const c = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2);
  const radius = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2;
  const b = turnBasis(turn, upright);
  const aspect = w / Math.max(1, h);
  const sc = (0.92 * turn.zoom) / radius;
  const at = ([x, y]: [number, number], z: number) => {
    const p = [x - c[0], y - c[1], z - c[2]];
    const dot = (a: number[]) => a[0] * p[0] + a[1] * p[1] + a[2] * p[2];
    const px = (dot(b.right) * sc) / Math.max(aspect, 1),
      py = dot(b.up) * sc * Math.min(aspect, 1);
    return `${((px + 1) / 2) * 100},${((1 - py) / 2) * 100}`;
  };
  const k = regionCorners(region);
  const ring = (z: number) => `M${k.map((p) => at(p, z)).join("L")}Z`;
  return (
    ring(z0) + ring(z1) + k.map((p) => `M${at(p, z0)}L${at(p, z1)}`).join("")
  );
}
