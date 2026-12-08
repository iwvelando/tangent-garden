import { project } from "../spatial/scene";
import { threeBodyPage } from "../threebody/model";
import type { SpaceView } from "../threebody/space-configurations";
import { spaceCamera, type SpaceFrame } from "../threebody/SpaceDrawing";
import type { PageMap } from "./nodes";

// A spatial history's page map: its orthographic camera is linear.
export function spatialMap(
  f: SpaceFrame,
  v: SpaceView,
  masses: readonly number[],
): PageMap {
  const k = spaceCamera(f, v);
  const o = project(k, { x: 0, y: 0, z: 0 }),
    e = [
      project(k, { x: 1, y: 0, z: 0 }),
      project(k, { x: 0, y: 1, z: 0 }),
      project(k, { x: 0, y: 0, z: 1 }),
    ];
  const pair = masses[0] + masses[1];
  return {
    m: [
      e[0].x - o.x,
      e[1].x - o.x,
      e[2].x - o.x,
      e[0].y - o.y,
      e[1].y - o.y,
      e[2].y - o.y,
    ],
    x: o.x,
    y: o.y,
    scale:
      (v.zoom * Math.min(threeBodyPage.width, threeBodyPage.height)) /
      (2.32 * f.radius),
    ...(f.follow && {
      follow: [masses[0] / pair, masses[1] / pair] as [number, number],
    }),
  };
}
