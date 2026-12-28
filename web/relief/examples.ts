// Examples that open Make physical over a study of their own (#768): the
// study replaces the notebook's, as a preset's does, with the workshop's
// settings beside it, and the card's picture is the relief as it opens. A loop's
// history (#783) opens over the notebook's study instead, as its flow does. The
// settings are the example's own, not the workshop's defaults: it keeps them,
// and the gallery shows it without the workshop.
import { presetStudy, type PlanarStudy } from "../planar-link";
import { presets } from "../presets";
import { presetShorten } from "../shorten/model";
import {
  defaultProfiles,
  physicalVersion,
  profileValues,
} from "../print-settings";

const cassini = presets.findIndex(
  (p) => p.title === "Cassini ovals & the lemniscate",
);

export const reliefPresets: readonly {
  title: string;
  note: string;
  family: string;
  keywords: string;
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
];
