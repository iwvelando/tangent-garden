// Examples that open Make physical over a study of their own (#768): the
// study replaces the notebook's, as a preset's does, with the workshop's
// settings beside it, and the card's picture is the relief as it opens. A loop's
// history (#783) opens over the notebook's study instead, as its flow does. The
// settings are the example's own, not the workshop's defaults: it keeps them,
// and the gallery shows it without the workshop.
import { presetStudy, type PlanarStudy } from "../planar-link";
import { defaultLoom, type LoomStudy } from "../loom/model";
import { presets } from "../presets";
import { newtonPresets, presetNewton } from "../newton/study";
import { presetShorten } from "../shorten/model";
import {
  defaultProfiles,
  physicalVersion,
  profileValues,
} from "../print-settings";

const cassini = presets.findIndex(
  (p) => p.title === "Cassini ovals & the lemniscate",
);

const heptagon = presets.findIndex(
  (p) => p.title === "Seven pursuers & an evolute",
);
// Seven pursuers from a regular heptagon, their arms climbing to a height that
// stands for the time to, or for the end of the chase.
const chaseStudy = (to?: number): PlanarStudy => ({
  ...presetStudy(heptagon),
  physical: {
    version: physicalVersion,
    treatment: "raised" as const,
    diameter: 120,
    line: 2,
    floor: 1.6,
    relief: 1.2,
    rim: "frame" as const,
    profile: profileValues(defaultProfiles[0]),
    simplify: true,
    climb: { high: 25.2, ...(to !== undefined && { to }) },
  },
});

const cubic = newtonPresets.findIndex((p) => p.title === "Three roots");

const pendulum = presets.findIndex(
  (p) => p.title === "Pendulum phase portrait",
);
// A steady stream past a round stone of radius a = 1: the potential flow
// V = 1 − a²/z² in complex form, its conjugate as (dx/dt, dy/dt). It runs at 1 far
// away, at rest at the stone's front and back, and at 2 beside it. Fourteen drops
// start side by side upstream.
const streamStudy = (): PlanarStudy => {
  const study = presetStudy(pendulum);
  return {
    ...study,
    config: {
      ...study.config,
      kind: "offset",
      curve: {
        ...study.config.curve,
        a: 1,
        min: 0,
        max: 6.5,
        field: {
          x: "1-a^2*(x^2-y^2)/(x^2+y^2)^2",
          y: "-2*a^2*x*y/(x^2+y^2)^2",
          seeds: [
            2.6, 2.2, 1.8, 1.4, 1, 0.6, 0.2, -0.2, -0.6, -1, -1.4, -1.8, -2.2,
            -2.6,
          ].map((y) => ({ x: -3, y })),
          escape: 12,
        },
      },
    },
    bounds: { min: "0", max: "6.5" },
    layers: { ...study.layers, derived: false },
    physical: {
      version: physicalVersion,
      treatment: "raised",
      diameter: 120,
      line: 2,
      floor: 1.6,
      relief: 1.2,
      rim: "frame",
      profile: profileValues(defaultProfiles[0]),
      simplify: true,
      disk: { x: 0, y: 0, radius: 3 },
      climb: { high: 13.2, flow: "speed" as const },
    },
  };
};

// Thirteen equal circles through zero, turned evenly about it, and their squares. Each
// squares into a cardioid with its cusp at zero, and thirteen being odd, no two of them
// share one. The loom opens on the fourth, a quarter of the way round.
const cardioids = (config: PlanarStudy["config"]): LoomStudy => {
  const loom = defaultLoom(config);
  return {
    ...loom,
    source: { ...loom.source, kind: "rosette", count: 13, radius: 1 },
    selected: 3,
    parameter: Math.PI / 2,
    physical: {
      version: physicalVersion,
      open: true,
      treatment: "raised",
      diameter: 120,
      line: 2,
      floor: 1.6,
      relief: 1.2,
      rim: "frame",
      profile: profileValues(defaultProfiles[0]),
      simplify: true,
      diptych: {
        reading: "line",
        order: "up",
        first: "source",
        scale: "own",
        high: 13.2,
      },
    },
  };
};

const clifford = presets.findIndex((p) => p.title === "Clifford attractor");

export const reliefPresets: readonly {
  title: string;
  note: string;
  family: string;
  keywords: string;
  // A picture of two panels, twice as wide as others.
  wide?: true;
  study: () => PlanarStudy;
}[] = [
  {
    title: "The Crown of Curvature",
    note: "An ellipse's normals rise to their centers of curvature, ready to print",
    family: "Evolutes & involutes",
    keywords: "ellipse evolute normals centers of curvature climb rise height",
    // The notebook's first study, the reference relief of
    // docs/mathematics.md: at 200 mm, with features below the minimums
    // removed, every check passes.
    study: () => ({
      ...presetStudy(0),
      physical: {
        version: physicalVersion,
        treatment: "raised",
        diameter: 200,
        line: 2,
        floor: 1.6,
        relief: 1.2,
        rim: "frame",
        profile: profileValues(defaultProfiles[0]),
        simplify: true,
        roles: ["curve", "construction", "construction-lines"],
        climb: { high: 9.2 },
      },
    }),
  },
  {
    title: "The Flower Remembers",
    note: "Six moments of a flower smoothing into a circle, stacked in four filaments",
    family: "Curves that smooth themselves",
    keywords:
      "curve shortening flow flower petals history time terraces ridges filaments multicolor",
    // The first example of the flow, as its relief opens: six times an even
    // step of a round loop's radius apart, the seed low and the last, a fifth
    // of its size, on top, over a ground of its own.
    study: () => ({
      ...presetStudy(0),
      shorten: {
        ...presetShorten(0),
        physical: {
          version: physicalVersion,
          open: true,
          treatment: "raised",
          diameter: 120,
          line: 2,
          floor: 1.6,
          relief: 1.2,
          rim: "frame",
          profile: profileValues(defaultProfiles[0]),
          simplify: true,
          history: {
            form: "ridges",
            count: 6,
            start: "loop",
            until: 0.96,
            order: "up",
            heights: "steps",
            high: 9.2,
            colors: {
              floor: 1,
              frame: "layer",
              bands: [
                { from: 1, filament: 2 },
                { from: 4, filament: 3 },
                { from: 6, filament: 4 },
              ],
            },
          },
        },
      },
    }),
  },
  {
    title: "Where Two Islands Meet",
    note: "Cassini's ovals in terraces: two islands touch at the saddle, then share one shore",
    family: "Implicit curves",
    keywords:
      "cassini ovals lemniscate saddle contact implicit level set terraces islands filaments multicolor",
    // F = |z² − 1|² at seven levels through its saddle, F = 1 at the origin, the
    // fourth of them. A filament changes there: below it one shore holds both
    // foci, and from it up each has an island of its own.
    study: () => {
      const study = presetStudy(cassini);
      const { implicit } = study.config.curve;
      return {
        ...study,
        config: {
          ...study.config,
          curve: {
            ...study.config.curve,
            implicit: {
              ...implicit,
              family: { enabled: true, from: 0.1, to: 1.9, count: 7 },
            },
          },
        },
        physical: {
          version: physicalVersion,
          treatment: "raised",
          diameter: 120,
          line: 2,
          floor: 1.6,
          relief: 1.2,
          rim: "frame",
          profile: profileValues(defaultProfiles[0]),
          simplify: true,
          field: {
            form: "filled",
            which: "both",
            from: 0.1,
            to: 1.9,
            count: 7,
            order: "down",
            heights: "value",
            high: 13.2,
            colors: {
              floor: 1,
              frame: "layer",
              bands: [
                { from: 1, filament: 2 },
                { from: 4, filament: 3 },
                { from: 7, filament: 4 },
              ],
            },
          },
        },
      };
    },
  },
  {
    title: "Seven Climb as One",
    note: "Seven pursuers in raised arms: every moment of the chase is one height, up to where they meet",
    family: "Cyclic pursuit",
    keywords:
      "cyclic pursuit chase mice heptagon logarithmic spiral time climb arms summit",
    // From a regular heptagon at one speed, r = 1 − t sin(π/7): the arms are
    // logarithmic spirals on a cone, since the distance left falls as evenly as
    // the height grows. They come within 0.001 of one another at t ≈ 2.302.
    study: () => chaseStudy(),
  },
  {
    title: "The Slow One Is Caught",
    note: "The same seven, one of them slow and far out: a capture ends the climb with the arms apart",
    family: "Cyclic pursuit",
    keywords:
      "cyclic pursuit chase capture unequal speeds perturbed time climb arms apart",
    // The third starts a third farther out and runs at 0.8 of the others' speed.
    // The second catches it at t ≈ 2.061, and nothing is drawn after. Both
    // plaques climb by one scale of time, so equal heights are equal moments.
    study: () => {
      const study = chaseStudy(2.3021);
      const { pursuit } = study.config.curve;
      return {
        ...study,
        config: {
          ...study.config,
          curve: {
            ...study.config.curve,
            pursuit: {
              ...pursuit,
              pursuers: pursuit.pursuers.map((p, i) =>
                i === 2 ? { x: -0.3, y: 1.32, speed: 0.8 } : p,
              ),
            },
          },
        },
      };
    },
  },
  {
    title: "Round a Stone, by Speed",
    note: "A stream's lines stand by its speed: low before and behind the stone, highest beside it",
    family: "Vector fields",
    keywords:
      "vector field streamlines potential flow cylinder stone river speed stagnation",
    study: () => streamStudy(),
  },
  {
    title: "Where an Orbit Lingers",
    note: "Twenty million steps of one orbit, high where it comes often and bare where it never does",
    family: "Iterated maps",
    keywords:
      "Clifford attractor iterated map visits density logarithm chaos strange orbit landscape folds",
    // The preset's own orbit, followed 25 times as far as it draws. The contrast
    // sinks the haze of rare visits between the folds.
    study: () => ({
      ...presetStudy(clifford),
      physical: {
        version: physicalVersion,
        treatment: "raised",
        diameter: 120,
        line: 2,
        floor: 1.6,
        relief: 1.2,
        rim: "open",
        profile: profileValues(defaultProfiles[0]),
        visits: { high: 6, blur: 1, contrast: 5, iterates: 20_000_000 },
      },
    }),
  },
  {
    title: "Where Three Basins Meet",
    note: "Newton's method on z³ − 1: a braided ridge wherever a hair's breadth decides between roots",
    family: "Newton basins",
    keywords:
      "Newton method basins roots cubic z³ − 1 fractal boundary border iteration convergence speed landscape",
    // Opens over its basins, which open over the study as it is.
    study: () => ({
      ...presetStudy(0),
      newton: {
        ...presetNewton(cubic),
        physical: {
          version: physicalVersion,
          open: true,
          treatment: "raised",
          diameter: 120,
          line: 2,
          floor: 1.6,
          relief: 1.2,
          rim: "open",
          profile: profileValues(defaultProfiles[0]),
          basins: { reading: "borders", high: 5, width: 2, blur: 1 },
        },
      },
    }),
  },
  {
    title: "Thirteen Circles and Their Squares",
    note: "Two panels: circles through zero, and the cardioids they square into, each pair at one height",
    family: "Complex maps",
    wide: true,
    keywords:
      "complex loom squaring z² cardioid circles diptych pair two panels source image conformal map",
    // Opens over the loom, which opens over the study as it is.
    study: () => {
      const study = presetStudy(0);
      return { ...study, loom: cardioids(study.config) };
    },
  },
];
