// What every workshop's print settings share: the printer and process profile
// a print is checked against, the defaults offered, and the profile as a study
// link carries it. Each workshop's own settings are beside it (lace/physical.ts,
// relief/model.ts, paths/model.ts and the others). An edit here reaches every
// workshop and every page that saves a print's settings.
import { LinkError, type SchemaOf } from "./study-link";

// Mirrors physical.Profile: machine, process, calibrated limits and the
// object's requested minima, kept apart, with their sources.
export type Profile = {
  version: 1;
  id: string;
  name: string;
  envelope: [number, number, number];
  nozzle: number;
  extrusionWidth: number;
  layerHeight: number;
  firstLayer: number;
  xyDetail: number;
  xyGap: number;
  zDetail: number;
  calibrated: boolean;
  wall: number;
  strut: number;
  floor: number;
  gap: number;
  sources: {
    fields: string;
    value: string;
    document: string;
    revision: string;
  }[];
};
// A profile as a link carries it: every value, without the citations,
// which belong to the default profile with its id.
export type ProfileValues = Omit<Profile, "sources">;
// The length fields of a profile, each one control.
export type ProfileLength = Exclude<
  keyof ProfileValues,
  "version" | "id" | "name" | "calibrated" | "envelope"
>;

export type Treatment = "raised" | "recessed";

// The physical settings version a link and a package record
// (physical.SettingsVersion).
export const physicalVersion = 1;

// physical.DefaultProfiles, mirrored for the controls: Go sees only the
// profile a request carries.
const bambuSources: Profile["sources"] = [
  {
    fields: "envelope x, y",
    value: "256 × 256 mm",
    document:
      "Bambu Lab X1-Carbon Technical Specifications (build volume 256 × 256 × 256 mm³)",
    revision: "manufacturer PDF",
  },
  {
    fields: "envelope z",
    value: "250 mm",
    document:
      "Bambu Studio machine profile fdm_machine_common printable_height, inherited by Bambu Lab X1 Carbon 0.4 nozzle (printable_area 256×256, bed_exclude_area 18×28 at the origin)",
    revision: "bambulab/BambuStudio@23a33758933e712c6041e1f8f135f7d6b50004aa",
  },
  {
    fields: "nozzle",
    value: "0.4 mm",
    document:
      "Technical Specifications (included nozzle); machine profile nozzle_diameter",
    revision:
      "manufacturer PDF; bambulab/BambuStudio@23a33758933e712c6041e1f8f135f7d6b50004aa",
  },
  {
    fields: "extrusion width, layer, first layer",
    value: "0.42, 0.2, 0.2 mm",
    document:
      "process 0.20mm Standard @BBL X1C → fdm_process_single_0.20 → fdm_process_common: outer_wall_line_width, layer_height, initial_layer_print_height",
    revision: "bambulab/BambuStudio@23a33758933e712c6041e1f8f135f7d6b50004aa",
  },
  {
    fields: "positioning",
    value: "not published",
    document:
      "Technical Specifications list tool-head speed 500 mm/s and acceleration 20 m/s², and a Micro Lidar without a resolution; no positioning precision",
    revision: "manufacturer PDF",
  },
  {
    fields: "xyDetail, xyGap, zDetail",
    value: "0.84, 0.4, 0.2 mm",
    document:
      "uncalibrated estimates: two extrusion widths, the nozzle, one layer",
    revision: "#543 research default",
  },
];
const prusaSettings =
  "prusa3d/PrusaSlicer-settings-prusa-fff@058c542282d5a512dcc73fc8be9288fc253ddcfd, PrusaResearch/2.5.16.ini";
const prusaGuide =
  "help.prusa3d.com/article/modeling-with-3d-printing-in-mind_164135";
const prusaSources: Profile["sources"] = [
  {
    fields: "envelope",
    value: "250 × 210 × 210 mm",
    document:
      "PrusaSlicer printer Original Prusa i3 MK3S & MK3S+: bed_shape 0x0,250x0,250x210,0x210 and max_print_height 210",
    revision: prusaSettings,
  },
  {
    fields: "nozzle, layer, first layer, extrusion width",
    value: "0.4, 0.15, 0.2, 0.45 mm",
    document:
      "default_print_profile 0.15mm QUALITY @MK3, resolved through its inherits: layer_height, first_layer_height, external_perimeter_extrusion_width",
    revision: prusaSettings,
  },
  {
    fields: "walls",
    value: "1 perimeter 0.45 mm; 2 perimeters 0.9 mm",
    document:
      "Prusa Knowledge Base, Modeling with 3D printing in mind: walls under one perimeter are not printable; between one and two perimeters not printable",
    revision: prusaGuide,
  },
  {
    fields: "positioning",
    value: "accurate to at least 0.2 mm",
    document:
      "Prusa Knowledge Base, Modeling with 3D printing in mind (tolerances)",
    revision: prusaGuide,
  },
  {
    fields: "xyDetail, xyGap, zDetail",
    value: "0.9, 0.4, 0.15 mm",
    document: "uncalibrated estimates: two perimeters, the nozzle, one layer",
    revision: "#543 research default",
  },
];
export const defaultProfiles: readonly Profile[] = [
  {
    version: 1,
    id: "bambu-x1c-0.4",
    name: "Bambu Lab X1-Carbon, 0.4 mm nozzle, 0.20 mm Standard",
    envelope: [256, 256, 250],
    nozzle: 0.4,
    extrusionWidth: 0.42,
    layerHeight: 0.2,
    firstLayer: 0.2,
    xyDetail: 0.84,
    xyGap: 0.4,
    zDetail: 0.2,
    calibrated: false,
    wall: 2,
    strut: 2,
    floor: 1.2,
    gap: 1,
    sources: bambuSources,
  },
  {
    version: 1,
    id: "prusa-mk3s-0.4",
    name: "Original Prusa i3 MK3S+, 0.4 mm nozzle, 0.15 mm QUALITY",
    envelope: [250, 210, 210],
    nozzle: 0.4,
    extrusionWidth: 0.45,
    layerHeight: 0.15,
    firstLayer: 0.2,
    xyDetail: 0.9,
    xyGap: 0.4,
    zDetail: 0.15,
    calibrated: false,
    wall: 2,
    strut: 2,
    floor: 1.2,
    gap: 1,
    sources: prusaSources,
  },
];

// A profile as a study link carries it, for every workshop (Go checks each
// range again); profileText bounds its id and name as Go does.
export const profileLinkSchema: SchemaOf<ProfileValues> = {
  fields: {
    version: { range: [1, 1] },
    id: "text",
    name: "text",
    envelope: { tuple: { range: [0, 2000] }, length: 3 },
    nozzle: { range: [0, 5] },
    extrusionWidth: { range: [0, 5] },
    layerHeight: { range: [0, 2] },
    firstLayer: { range: [0, 2] },
    xyDetail: { range: [0, 50] },
    xyGap: { range: [0, 50] },
    zDetail: { range: [0, 20] },
    calibrated: "boolean",
    wall: { range: [0, 50] },
    strut: { range: [0, 50] },
    floor: { range: [0, 50] },
    gap: { range: [0, 50] },
  },
};
export function profileText(p: ProfileValues, path: string) {
  if (p.id.length > 64)
    throw new LinkError(
      `${path}.id`,
      `${path}.id must be at most 64 characters.`,
    );
  if (p.name.length > 120)
    throw new LinkError(
      `${path}.name`,
      `${path}.name must be at most 120 characters.`,
    );
}

// The requested minima belong to the object: choosing another printer
// keeps them and takes the rest of its profile.
export const requestedMinima = ["wall", "strut", "floor", "gap"] as const;
export const profileValues = (p: Profile): ProfileValues => {
  const { sources: _, ...values } = structuredClone(p);
  return values;
};
export function withPrinter(
  current: ProfileValues,
  printer: Profile,
): ProfileValues {
  const next = profileValues(printer);
  for (const k of requestedMinima) next[k] = current[k];
  return next;
}
// The default a profile's values started from, if its id names one.
export const defaultProfile = (id: string) =>
  defaultProfiles.find((p) => p.id === id);
// Whether a profile's values differ from its default's.
export function profileEdited(p: ProfileValues) {
  const d = defaultProfile(p.id);
  if (!d) return true;
  const values = profileValues(d);
  return (Object.keys(values) as (keyof ProfileValues)[]).some(
    (k) => JSON.stringify(values[k]) !== JSON.stringify(p[k]),
  );
}

// The profile's length fields in the order the workshop shows them.
export const profileLengths: readonly ProfileLength[] = [
  "wall",
  "strut",
  "gap",
  "floor",
  "xyDetail",
  "xyGap",
  "zDetail",
  "nozzle",
  "extrusionWidth",
  "layerHeight",
  "firstLayer",
];
