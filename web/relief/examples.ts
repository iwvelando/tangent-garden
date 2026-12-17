// Examples that open Make physical over a study of their own (#768): the
// study replaces the notebook's, as a preset's does, with the workshop's
// settings beside it, and the card's picture is the relief as it opens.
import { presetStudy, type PlanarStudy } from "../planar-link";
import { climbRoles, openingClimb } from "./climb";
import { defaultRelief } from "./model";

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
        ...defaultRelief("curve"),
        diameter: 200,
        simplify: true,
        roles: [...climbRoles],
        climb: { ...openingClimb },
      },
    }),
  },
];
