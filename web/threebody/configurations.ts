// The three-body configurations: one descriptor per reference case of the
// Go corpus (engine/threebody/corpus.go), which owns the masses, initial
// states, sources, periods and the separate periodicity, stability and
// observed-evidence statements. Here each case has its short explanation,
// the playback and presentation it opens with, and the braid Make physical
// opens with (web/threebody/print.ts). Components read these and never
// branch on a configuration's name.
import type { PrintDefaults } from "./print";
export const threeBodyNames = [
  "figure-eight",
  "lagrange-equal",
  "lagrange-routh",
  "hierarchical",
  "pythagorean",
  "broken-triangle",
  "turning-eight",
  "breaking-eight",
  "woven-band",
  "head-on",
] as const;
export type ThreeBodyName = (typeof threeBodyNames)[number];

// A twin: one declared component of one body's initial state moved by
// size (engine/threebody.Twin); with conserve the other two bodies move
// the opposite way together, keeping the center of mass or the momentum.
export type ThreeBodyTwin = {
  body: 0 | 1 | 2;
  kind: "position" | "velocity";
  axis: "x" | "y";
  size: number;
  conserve: boolean;
};
type Defaults = {
  speed: number;
  trail: "whole" | "window";
  window: number;
  ghost: boolean;
  triangle: boolean;
  framing: "whole" | "close";
  weight?: "fine";
  opens?: "end";
};
// Each configuration's twin is the one a comparison starts from, when it
// is turned on or the configuration is chosen while comparing. A twin the
// reference integrator has checked states its evidence, measured in the
// WASM build (engine/threebody's TestExampleTwinsAgainstTheReference); it
// is shown only for that twin of the unedited configuration.
export const threeBodyConfigurations: Record<
  ThreeBodyName,
  {
    explanation: string;
    defaults: Defaults;
    twin: ThreeBodyTwin;
    twinEvidence?: string;
    print: PrintDefaults;
  }
> = {
  // Three periods; short trails chase one another around the faint eight.
  "figure-eight": {
    explanation:
      "Three equal masses follow one curve, each a third of a period behind the next. It is a choreography: after a third of a period the bodies have only traded places.",
    // One period: each strand returns above its start, and the three cross
    // as the choreography trades places.
    print: {
      start: 0,
      end: 10.96,
      lift: 0.4,
      size: 120,
      diameter: 4,
      base: true,
    },
    defaults: {
      speed: 2,
      trail: "window",
      window: 3,
      ghost: true,
      triangle: false,
      framing: "whole",
    },
    twin: { body: 0, kind: "velocity", axis: "x", size: 0.01, conserve: true },
    twinEvidence:
      "Both histories stay within 10⁻⁶ of the double-double reference throughout. Their separation grows about linearly, to 0.17 after one period: a neighboring orbit, not a sensitive one.",
  },
  "lagrange-equal": {
    explanation:
      "Three equal masses at the corners of an equilateral triangle turn rigidly about their center. The rotation is an exact solution, but an unstable one: the smallest error grows until the triangle breaks.",
    // One rigid turn: a triple helix.
    print: {
      start: 0,
      end: 14.32,
      lift: 0.3,
      size: 120,
      diameter: 4,
      base: true,
    },
    defaults: {
      speed: 2,
      trail: "whole",
      window: 3,
      ghost: true,
      triangle: true,
      framing: "whole",
    },
    twin: { body: 0, kind: "position", axis: "x", size: 1e-6, conserve: false },
  },
  "lagrange-routh": {
    explanation:
      "The same rigid rotation with one heavy body. When one mass dominates, Routh's condition holds and the rotation is linearly stable.",
    print: {
      start: 0,
      end: 12.9,
      lift: 0.3,
      size: 120,
      diameter: 4,
      base: true,
    },
    defaults: {
      speed: 3,
      trail: "whole",
      window: 3,
      ghost: true,
      triangle: true,
      framing: "whole",
    },
    twin: { body: 2, kind: "velocity", axis: "x", size: 0.01, conserve: true },
  },
  hierarchical: {
    explanation:
      "A tight binary of two equal masses orbits its center while a lighter third body circles the pair far outside it. Widely separated orbits like these stay regular, though no proof says so.",
    // The binary's double helix wound about the companion's slow one.
    print: { start: 0, end: 5, lift: 0.5, size: 120, diameter: 3, base: true },
    defaults: {
      speed: 1,
      trail: "whole",
      window: 3,
      ghost: true,
      triangle: false,
      framing: "whole",
    },
    twin: { body: 2, kind: "velocity", axis: "x", size: 0.01, conserve: true },
  },
  // The lightest body is ejected: the close dance keeps the others in view.
  pythagorean: {
    explanation:
      "Masses in the ratio 3 : 4 : 5 start at rest at the corners of a 3-4-5 right triangle, each opposite the side of its own length. They fall together, pass close again and again, and the lightest is finally thrown out while the other two leave as a bound pair.",
    // Up to the history's 10⁻⁶ horizon. The close passes bend tighter than
    // a printable tube, and the checks say so.
    print: {
      start: 0,
      end: 23.1,
      lift: 0.6,
      size: 150,
      diameter: 3,
      base: true,
    },
    defaults: {
      speed: 2,
      trail: "whole",
      window: 3,
      ghost: true,
      triangle: false,
      framing: "close",
    },
    twin: { body: 0, kind: "position", axis: "x", size: 1e-4, conserve: false },
    twinEvidence:
      "The twins pass 10⁻³ apart at t = 17.1, while both histories are still within 10⁻⁶ of the double-double reference (until t = 23.1), so the parting is the perturbation's, not rounding's. The reference confirms that body 1 leaves the history upward and the twin downward.",
  },
  "broken-triangle": {
    explanation:
      "Lagrange's equal-mass triangle with one body moved outward by a millionth of the distance. The rotation holds for a while; then the small error grows until the triangle comes apart.",
    // The turning triangle, then its coming apart.
    print: { start: 0, end: 60, lift: 0.2, size: 150, diameter: 3, base: true },
    defaults: {
      speed: 3,
      trail: "whole",
      window: 3,
      ghost: true,
      triangle: true,
      framing: "whole",
    },
    twin: { body: 0, kind: "position", axis: "x", size: 1e-6, conserve: false },
  },
  // Long histories, drawn fine, opening where they end: their artwork is
  // the whole path.
  "turning-eight": {
    explanation:
      "The figure-eight with one body nudged. It keeps its shape but no longer closes: the whole eight turns a little with each dance, and 500 time units draw a rosette.",
    print: {
      start: 0,
      end: 10.96,
      lift: 0.4,
      size: 120,
      diameter: 4,
      base: true,
    },
    defaults: {
      speed: 12.5,
      trail: "whole",
      window: 12,
      ghost: true,
      triangle: false,
      framing: "whole",
      weight: "fine",
      opens: "end",
    },
    twin: { body: 0, kind: "velocity", axis: "x", size: 0.001, conserve: true },
  },
  // The dance, with the moment it breaks: the thrown body leaves the frame.
  "breaking-eight": {
    explanation:
      "The figure-eight nudged a little harder. It turns and wavers for more than forty dances, and then, near t = 460, a close pass throws one body out for good.",
    print: {
      start: 0,
      end: 10.96,
      lift: 0.4,
      size: 120,
      diameter: 4,
      base: true,
    },
    defaults: {
      speed: 13,
      trail: "whole",
      window: 12,
      ghost: true,
      triangle: false,
      framing: "close",
      weight: "fine",
      opens: "end",
    },
    twin: { body: 0, kind: "velocity", axis: "x", size: 1e-4, conserve: true },
  },
  "woven-band": {
    explanation:
      "A light body circles a close pair on an ellipse. A pair does not pull quite as one point would, so the ellipse turns, and orbit after orbit weaves a band.",
    print: { start: 0, end: 5, lift: 0.5, size: 120, diameter: 3, base: true },
    defaults: {
      speed: 12.5,
      trail: "whole",
      window: 12,
      ghost: true,
      triangle: false,
      framing: "whole",
      weight: "fine",
      opens: "end",
    },
    twin: { body: 2, kind: "velocity", axis: "x", size: 0.01, conserve: true },
  },
  "head-on": {
    explanation:
      "Two bodies fall straight toward each other from rest while a light third body watches. Point masses collide, and the history stops honestly just before.",
    // To the encounter, where the strands meet: the checks report it.
    print: { start: 0, end: 2, lift: 3, size: 120, diameter: 4, base: true },
    defaults: {
      speed: 0.1,
      trail: "whole",
      window: 3,
      ghost: true,
      triangle: false,
      framing: "whole",
    },
    twin: { body: 2, kind: "position", axis: "y", size: 0.01, conserve: false },
  },
};
