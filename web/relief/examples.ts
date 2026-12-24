// Examples that open Make physical over a study of their own (#768): the
// study replaces the notebook's, as a preset's does, with the workshop's
// settings beside it, and the card's picture is the relief as it opens. The
// settings are the example's own, not the workshop's defaults: it keeps them,
// and the gallery shows it without the workshop.
import { presetStudy, type PlanarStudy } from "../planar-link";
import {
  defaultProfiles,
  physicalVersion,
  profileValues,
} from "../print-settings";

export const reliefPresets: readonly {
  title: string;
  note: string;
  study: () => PlanarStudy;
}[] = [
  {
    title: "The Crown of Curvature",
    note: "An ellipse's normals rise to their centers of curvature, ready to print",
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
];
