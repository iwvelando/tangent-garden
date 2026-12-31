// Which 2D studies offer Make physical. The 2D notebook and its gallery ask
// this of every study, so it stands apart from the workshop's own settings
// (model.ts), which nothing asks for until the workshop opens or a link
// carries them.
import type { SpatialConfig } from "../spatial/types";
import type { Config } from "../types";

// The curve formats a relief admits: those refined between samples, so
// the approximation is bounded (physical.planarFormats), and an implicit
// field's levels, which are traced on the field itself, a pursuit and a vector field,
// which are read from their solvers, and an iterated map's orbit.
const formats = new Set([
  "parametric",
  "cartesian",
  "polar",
  "roulette",
  "lissajous",
  "fourier",
  // A level set, whose field's levels stand instead (field.ts).
  "implicit",
  // A chase, whose arms climb in its own time (pursuit.ts).
  "pursuit",
  // A vector field, whose lines stand by their time or speed (streamline.ts).
  "field",
  // An iterated map, whose visits stand by how many there are (visits.ts).
  "attractor",
]);

// Whether a 3D study is light on a receiver, which stands by how much of it lands
// (light.ts).
export const receivesLight = (c: Pick<SpatialConfig, "format" | "rays">) =>
  c.format === "rays" && c.rays.receiver.plane !== "none";

// Whether a 2D study's curve is one a relief admits.
export const reliefFormats = (c: Config) => formats.has(c.curve.format);
