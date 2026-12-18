import { test, expect } from "@playwright/test";
import { stories, type StoryId } from "../web/spatial/story";
import { spatialPresets } from "../web/spatial/presets";
import type { SpatialConfig } from "../web/spatial/types";

// Research for #881, not for merge: spatial-events.spec.ts's proved-region
// test with the same lattice, field and oracle, but one assertion per story
// after the loop instead of three per lattice point inside it.
const fields: Partial<
  Record<StoryId, (x: number, y: number, z: number) => number>
> = {
  "two-drops": (x, y, z) =>
    ((x - 1) ** 2 + y ** 2 + z ** 2) * ((x + 1) ** 2 + y ** 2 + z ** 2),
  handle: (x, y, z) => (x ** 2 + y ** 2 - 1) ** 2 + z ** 2,
};
const ids = Object.keys(fields) as ("two-drops" | "handle")[];
const storyConfig = (id: StoryId): SpatialConfig =>
  structuredClone(spatialPresets.find((p) => p.story === id)!.config);

test("x881: the proved region holds every point with F ≤ c up to the story's reach", () => {
  for (const id of ids) {
    const s = stories[id],
      f = fields[id]!,
      c = s.range[1],
      e = s.extent(c);
    let inside = 0,
      beyond = 0;
    const outside: string[] = [];
    const reached = { x: 0, y: 0, z: 0 };
    const n = 81,
      h = 6 / (n - 1);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++)
        for (let k = 0; k < n; k++) {
          const x = -3 + i * h,
            y = -3 + j * h,
            z = -3 + k * h;
          if (f(x, y, z) > c) continue;
          inside++;
          if (Math.abs(x) > e.x || Math.abs(y) > e.y || Math.abs(z) > e.z) {
            beyond++;
            if (outside.length < 5) outside.push(`(${x}, ${y}, ${z})`);
          }
          reached.x = Math.max(reached.x, Math.abs(x));
          reached.y = Math.max(reached.y, Math.abs(y));
          reached.z = Math.max(reached.z, Math.abs(z));
        }
    expect(
      { beyond, outside },
      `${id}: points of F ≤ ${c} beyond ${JSON.stringify(e)}`,
    ).toEqual({ beyond: 0, outside: [] });
    expect(inside).toBeGreaterThan(1000);
    for (const axis of ["x", "y", "z"] as const)
      expect(e[axis] - reached[axis], `${id} ${axis}`).toBeLessThan(2 * h);
    const box = storyConfig(id).implicit.box;
    expect(box.xMin).toBeLessThan(-e.x);
    expect(box.xMax).toBeGreaterThan(e.x);
    expect(box.zMin).toBeLessThan(-e.z);
  }
});
