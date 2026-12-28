// Which 2D studies offer Make physical. The 2D notebook and its gallery ask
// this of every study, so it stands apart from the workshop's own settings
// (model.ts), which nothing asks for until the workshop opens or a link
// carries them.
import type { Config } from "../types";

// The curve formats a relief admits: those refined between samples, so
// the approximation is bounded (physical.planarFormats), and an implicit
// field's levels, which are traced on the field itself, and a pursuit, which is
// read from its solver.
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
]);

// Whether a 2D study's curve is one a relief admits.
export const reliefFormats = (c: Config) => formats.has(c.curve.format);
