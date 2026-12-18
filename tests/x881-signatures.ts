// Research for #881: group the 3D examples by the shape of what they bring,
// so a representative walk can visit one example of each.
import { spatialPresets } from "../web/spatial/presets";

const keys = (o: unknown) =>
  o && typeof o === "object" ? Object.keys(o).sort().join(",") : "";
export function signature(i: number) {
  const p = spatialPresets[i] as Record<string, any>;
  const f = p.flight ?? {};
  return [
    `p:${Object.keys(p)
      .filter(
        (k) =>
          !["name", "detail", "config", "scan", "group", "family"].includes(k),
      )
      .sort()}`,
    `fmt:${p.config.format}`,
    `f:${keys(f)}`,
    `a:${keys(f.animate)}`,
    `cam:${f.ride ? "ride" : (f.camera ?? "")}`,
    `fam:${p.family ? keys(p.family) : ""}`,
  ].join(" ");
}
export function representatives() {
  const seen = new Map<string, number>();
  spatialPresets.forEach((_, i) => {
    const s = signature(i);
    if (!seen.has(s)) seen.set(s, i);
  });
  return [...seen.values()];
}
