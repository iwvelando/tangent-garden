// A study's key-view flight as an excursion keeps it: the fields of the
// study's own animation that a journey step's or an atlas inspection's
// Camera flight edits, and that adoption carries
// (docs/architecture.md, Key-view flights through excursions). Each notebook
// keeps its own flight; nothing here is a camera model of its own.
import type { PlanarAnimation, PlanarStudy } from "./planar-link";
import type { SpatialAnimation, SpatialStudy } from "./spatial/link";
import type { TesseractStudy } from "./tesseract/link";

// Planar: the motion, which flies the key views as "path", and the views.
export type PlanarFlight = Pick<PlanarAnimation, "mode" | "path">;
// Spatial: the motion, the camera beside it and the views.
export type SpatialFlight = Pick<SpatialAnimation, "mode" | "camera" | "path">;
// 4D: the motion, the path camera beside it and the views.
export type TesseractFlight = Pick<
  TesseractStudy,
  "motion" | "camera" | "path"
>;

export const planarFlight = ({
  mode,
  path,
}: PlanarAnimation): PlanarFlight => ({
  mode,
  ...(path && path.keys.length > 0 && { path: structuredClone(path) }),
});
export function withPlanarFlight(
  study: PlanarStudy,
  flight: PlanarFlight,
): PlanarStudy {
  const { path: _, ...animation } = study.animation;
  return {
    ...study,
    animation: { ...animation, ...structuredClone(flight) },
  };
}

export const spatialFlight = ({
  mode,
  camera,
  path,
}: SpatialAnimation): SpatialFlight => ({
  mode,
  camera,
  path: structuredClone(path),
});
export const withSpatialFlight = (
  study: SpatialStudy,
  flight: SpatialFlight,
): SpatialStudy => ({
  ...study,
  animation: { ...study.animation, ...structuredClone(flight) },
});

export const tesseractFlight = ({
  motion,
  camera,
  path,
}: TesseractStudy): TesseractFlight => ({
  motion,
  ...(camera && { camera }),
  ...(path && path.keys.length > 0 && { path: structuredClone(path) }),
});
export function withTesseractFlight(
  study: TesseractStudy,
  flight: TesseractFlight,
): TesseractStudy {
  const { camera: _, path: __, ...rest } = study;
  return { ...rest, ...structuredClone(flight) };
}

// Whether two flights are the same, field by field, whatever their order.
export const sameFlight = (a: object, b: object) =>
  canonical(a) === canonical(b);
const canonical = (value: unknown): string =>
  Array.isArray(value)
    ? `[${value.map(canonical).join(",")}]`
    : value && typeof value === "object"
      ? `{${Object.keys(value)
          .filter((k) => (value as any)[k] !== undefined)
          .sort()
          .map((k) => `${k}:${canonical((value as any)[k])}`)
          .join(",")}}`
      : JSON.stringify(value);
