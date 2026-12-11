import {
  readout as formatNumber,
  liveReadout,
  type ReadoutRange,
  count as formatCount,
  withoutResidue,
} from "../number-format";
import {
  rotationPair,
  windowPair,
  eyePair,
  flowerPair,
  latitudePair,
  cubeAtlasPoints,
  weaveAtlasPoints,
  type TesseractAtlasPair,
} from "./atlas-pairs";
import { tiered, withMore, type Help } from "../help";
import { backAndForthHelp, onceHelp, type Repeat } from "../timing";
import { cellOf } from "./polytope";
import type { FrameworkMembers } from "./four-print";
import { exampleLeafTerms } from "../example-leaf";
import { polygonDefaults, type PolygonVertex } from "../sphere-polygon";
import {
  defaultAzimuthal,
  defaultNearby,
  defaultNeighborhoodWidth,
  defaultPolar,
  pathOf,
  resultPath,
  spherePaths,
} from "./sphere-paths";
import type {
  Config,
  Object4,
  Result,
  Motion,
  Lift,
  Bypass,
  Weave,
  Root,
  RootTerm,
  TesseractTarget,
  Layers,
} from "./types";
import {
  frameCap,
  orbitAt,
  quaternionLimits,
  type QuaternionJulia,
} from "./quaternion";
export const modes = {
  perspective: "Perspective shadow",
  orthographic: "Orthogonal shadow",
  stereo: "Stereographic loom",
  section: "Parallel cross-sections",
  reference: "Reference slice",
  lifted: "Lifted construction",
  shadow: "XYZ shadow",
  diagram: "Coordinate diagram",
  paired: "Side-by-side views",
  base: "Base sphere",
};
// A mode's name for an object, which may name its own views.
export const modeLabel = (object: Object4, mode: Config["mode"]) =>
  objects[object].modeLabels?.[mode] ?? modes[mode];
const explanations: Record<
  "perspective" | "orthographic" | "stereo" | "section",
  readonly [string, string, string]
> = {
  perspective: [
    "A shadow from four dimensions",
    "The vertices of [−1, 1]⁴ are joined when they differ in one coordinate. Look from the fourth axis toward w = 0: nearer cells grow, farther cells shrink. The nested cubes are a projection of eight connected cubic cells.",
    "P(x, y, z, w) = d(x, y, z) / (d − w)",
  ],
  orthographic: [
    "Four directions, one shadow",
    "Rotate in four dimensions, then drop w. Edge lengths change in the shadow, although every edge in four dimensions remains exactly 2 units long. Dragging changes only your 3D viewpoint; the six angle fields rotate the tesseract itself.",
    "P(x, y, z, w) = (x, y, z)",
  ],
  stereo: [
    "A sphere woven from a cube",
    "First carry the edges and face grids radially onto the unit 3-sphere in four dimensions. Stereographic projection opens that sphere into space: straight face lines become circular arcs or lines. Every thread comes from a line on a square face.",
    "p = v / |v|,   P(p) = (pₓ, pᵧ, p_z) / (1 − p_w)",
  ],
  section: [
    "A world passing through ours",
    "Intersect the rotated tesseract with w = h. Each cubic cell contributes a polygonal face. A diagonal passage grows from a point through tetrahedra to an octahedron, then shrinks again. Multiple slices share the same xyz coordinates; they are superimposed, not spaced into a new solid.",
    "R[−1, 1]⁴ ∩ {w = h}",
  ],
};

// The view menu's help behind Show more: each view in plain words, for a
// reader new to four dimensions. Objects override a view's explanation
// where it means something of their own (ObjectDescriptor.viewAbout).
const viewAbout: Partial<Record<Config["mode"], string>> = {
  perspective:
    "Like a photograph one dimension up: an eye placed out along the fourth direction sees nearer parts larger and farther parts smaller, so the far side appears nested inside the near side. Straight edges stay straight, but lengths and angles change. 4D eye distance sets how close the eye is.",
  orthographic:
    "Like a wire model's shadow in sunlight, one dimension up: the fourth coordinate is simply dropped, so nothing grows or shrinks with distance. Edges tilted toward the fourth direction look shorter than they are, and parts at different places along it can overlap.",
  stereo:
    "The edges are first carried out onto a round sphere in four dimensions, then that sphere is opened into space, as a globe can be opened into a flat map. Straight lines become circular arcs; arcs reaching the window's edge are left open.",
  section:
    "Slices rather than shadows: a flat three-dimensional cut, w = h, passes through the object, as a knife through an apple shows one cross-section. Moving h shows the slices grow, change and vanish. Several slices are drawn together in the same space.",
};
const objectBrief =
  "Which four-dimensional subject to draw; each keeps its own settings when you switch.";
const viewBrief = "How the four-dimensional subject is shown in the drawing.";
// The 4D object menu's help: the current object, explained.
export const objectHelp = (c: Config): Help<string> =>
  tiered(objectBrief, objects[c.object].about);
// The view menu's help: the current view of the current object, explained.
export const viewHelp = (c: Config): Help<string> => {
  const more = objects[c.object].viewAbout?.[c.mode] ?? viewAbout[c.mode];
  return more ? tiered(viewBrief, more) : viewBrief;
};

type Section = Result["sections"][number];
// Rotation choices shared by every study that turns in four dimensions.
// A motion that loops ends where it starts (see ../timing.ts): a whole
// turn, or a passage from empty to empty. Others offer back and forth.
export type MotionChoice = {
  value: Motion;
  label: string;
  help: Help<string>;
  loops?: boolean;
};
export const repeatHelp: Record<Repeat, Help<string>> = {
  once: onceHelp,
  loop: tiered(
    "Plays again and again; the last frame must match the first.",
    "A whole rotation returns to its start, and so do a slice passage empty at both ends and a phrase ending on its opening; other motions offer Back and forth instead. Play says what differs when the ends don't match. Exports drop the repeated last frame and loop forever.",
  ),
  "back-and-forth": backAndForthHelp,
};
export const rotationMotions: MotionChoice[] = [
  {
    value: "double",
    label: "Double rotation · xw + yz",
    help: "Turns a full revolution in the xw and yz planes at once: the object turns, not the 3D camera.",
    loops: true,
  },
  {
    value: "xw",
    label: "One plane · xw",
    help: "Turns one full revolution in the xw plane: the object turns, not the 3D camera.",
    loops: true,
  },
];
// Play a phrase: offered by every object whose descriptor names phrase
// parameters for the study. Whether it loops is checked on its drawing.
export const phraseMotion: MotionChoice = {
  value: "phrase",
  label: "Play a phrase",
  help: tiered(
    "Moves up to three parameters and the camera through phases you arrange.",
    "Add, remove, rename and reorder phases; edit their durations, end values and camera views. Empty end values hold the preceding value. Each phase lasts at least 0.1 seconds, with 1–12 phases and at most 3600 seconds in total. Stop restores your study and views.",
  ),
  loops: true,
};
// The rotation angles a phrase can move, xw first.
const phraseRotations: TesseractTarget[] = ["xw", "yw", "zw", "xy", "xz", "yz"];
type Explanation = readonly [string, string, string];
export type LegendItem = {
  label: string;
  family: number;
  roles?: Result["paths"][number]["role"][];
  // An index ink (sectionInk in ./Drawing.tsx) in place of the family's.
  ink?: number;
  // The 3D renderer's ink for a shaded surface or its curves (the
  // theme's --surface-ink and --thread-ink), in place of the family's,
  // and whether the drawing has it, in place of its paths' inks.
  swatch?: "surface" | "thread";
  shown?: (result: Result, layers: Layers) => boolean;
};
export type ObjectDescriptor = {
  atlas?: {
    pairs: readonly TesseractAtlasPair[];
    samples: Record<3 | 5, number>;
    grid?: Record<3 | 5, number>;
  } & (
    | {
        // The points one request returns, counted here before drawing.
        points: (c: Config) => number;
        planned?: never;
      }
    | {
        // Only Go counts them (engine4.Plan): the atlas asks it for each
        // request before drawing (TesseractAtlas.admit).
        planned: true;
        points?: never;
      }
  );
  name: string;
  noun: string;
  // What the object is, in plain words for a reader new to the subject:
  // the 4D object menu's help behind Show more.
  about: string;
  // Plain explanations of this object's views where they differ from the
  // shared ones (viewAbout below).
  viewAbout?: Partial<Record<Config["mode"], string>>;
  modes: readonly Config["mode"][];
  rotations: boolean;
  // An object's work budget may allow fewer live engines than the device.
  playbackEngines?: 1;
  controls:
    | "polyhedral"
    | "curved"
    | "lift"
    | "route"
    | "weave"
    | "polytope"
    | "root"
    | "quaternion";
  // An object whose frames are worth more engines than other studies use:
  // up to this many for the study, never more than the device's cores less
  // one (poolEngineCount in ../engine-client.ts), in playback and movies.
  playbackLanes?: (c: Config) => number;
  // An object that samples its own motions: the study at progress p, from
  // a copy of the immutable base (sample in ./types.ts).
  sample?: (c: Config, motion: Motion, p: number) => Config;
  // Section views draw one slice, without a count or spread of parallel
  // sections.
  singleSlice?: boolean;
  // The still image formats offered, PNG and both SVGs when absent.
  imageFormats?: readonly ("png" | "svg")[];
  linkedViews?: boolean;
  motionChoices?: MotionChoice[] | ((c: Config) => MotionChoice[]);
  sectionMotion?: MotionChoice;
  // Names of views for this object, where they differ from modes above.
  modeLabels?: Partial<Record<Config["mode"], string>>;
  // The legend's entries, each the geometry drawn in one ink family, and
  // only in the given roles where other geometry shares that ink. An entry
  // is shown while the drawing has such geometry (drawnInks in Drawing.tsx).
  // Without them, the legend names the four coordinate directions.
  legendItems?: LegendItem[] | ((c: Config) => LegendItem[]);
  parameterKey?:
    "lift" | "bypass" | "weave" | "cell24" | "cell16" | "root" | "quaternion";
  numericFields?: {
    key:
      | keyof Lift
      | keyof Omit<Bypass, "obstacle">
      | keyof Omit<Weave, "family" | "path">
      | keyof Omit<Root, "sheet" | "trace">
      | keyof Omit<QuaternionJulia, "passage">;
    index?: number;
    // A grouped field's own label after the group's name, x, y or z by
    // its index when absent.
    part?: string;
    label: string;
    help: Help<string> | ((c: Config) => Help<string>);
    group?: string;
    endpoint?: boolean;
    // Shown after the count fields, beside a choice placed there, or after
    // the selection, beside a check placed there.
    after?: "counts" | "selection";
    visible?: (c: Config) => boolean;
    fallback?: number;
    whole?: { min: number; max: number };
  }[];
  // Switches saved with the study, shown after the selection with the
  // numeric fields placed there. Absent means off, as in older links.
  checks?: {
    key: keyof Pick<Weave, "transport">;
    label: string;
    // The help toggle's topic, as in "Show help for <topic>".
    topic: string;
    help: Help<string>;
    visible: (c: Config) => boolean;
  }[];
  // Whole-number counts; studies without them use one sample count.
  countFields?: (c: Config) => {
    key: "count" | "curves" | "samples";
    label: string;
    min: number;
    max: number;
  }[];
  countNote?: string | ((c: Config) => string);
  // A whole-number selection among the drawing's items, saved with the
  // study: its control, and how to read and write it.
  selection?: {
    label: string;
    help: Help<string> | ((c: Config) => Help<string>);
    visible: (c: Config) => boolean;
    count: (c: Config) => number;
    get: (c: Config) => number;
    set: (c: Config, index: number) => Config;
    // The item a drawn source or marker ID selects; the Hopf pair's
    // samples (Drawing.tsx sampleOf) when absent.
    itemOf?: (id: string, result: Result) => number | undefined;
    // Where tapped items coincide on screen, choose the next after the
    // current selection in ID order, so repeated taps step through them.
    cycleCoincident?: boolean;
    instructions?: (c: Config) => string;
  };
  // A geodesic polygon's vertex list, edited with the 3D notebook's
  // vertex fields (../PolygonVertexFields.tsx), while visible. Its fields
  // are <parameterKey>.vertices.<k>.u and .v.
  vertexList?: {
    visible: (c: Config) => boolean;
    get: (c: Config) => PolygonVertex[];
    set: (c: Config, vertices: PolygonVertex[]) => Config;
    help: Help<string>;
  };
  // Make physical for a dual pair (docs/tesseracts.md, Make physical): a
  // one-plane section prints as the convex solid it is, and a shadow as a
  // framework of straight tubes. The names of the two configurations, and
  // the framework members offered, first the selected cell's view; a
  // whole configuration left out says why in `whole`.
  physical?: {
    configurations: { primal: string; dual: string };
    framework: readonly FrameworkMembers[];
    whole?: string;
  };
  // Keeps a study valid after a count or choice changes, such as a
  // selection beyond a reduced count, or a polygon chosen without vertices.
  reconcile?: (c: Config) => Config;
  // A source loop that Draw a loop can redraw, offered beside the choice
  // `after` while `visible`: the note naming the current loop, its terms
  // (Draw a loop's format) and the study with a drawn loop in its place.
  loop?: {
    after: string;
    visible: (c: Config) => boolean;
    note: (c: Config) => string;
    terms: (c: Config) => RootTerm[];
    apply: (c: Config, terms: RootTerm[]) => Config;
    // The branch point in the loop's own coordinates, where Draw a loop
    // rings it.
    zero: (c: Config) => { x: number; y: number };
  };
  choicesFirst?: boolean;
  choices?: {
    key:
      "obstacle" | "family" | "path" | "sampling" | "view" | "sheet" | "degree";
    label: string;
    help: Help<string> | ((c: Config) => Help<string>);
    // The options, which may depend on the study (read them with
    // choiceOptions in ./DescriptorControls.tsx).
    values:
      | { value: string; label: string }[]
      | ((c: Config) => { value: string; label: string }[]);
    // A choice stored other than as its option's text in its key, such as
    // a number, or in more than one field: how to read and apply it. The
    // notebook applies set only after pending numeric evaluations land, so
    // it may compute from those fields.
    get?: (c: Config) => string;
    set?: (c: Config, value: string) => Config;
    visible?: (c: Config) => boolean;
    // Shown after the count fields, with the numeric fields placed there.
    after?: "counts";
  }[];
  flat?: (c: Config) => boolean;
  // The result's mode, then its companion's.
  pairedModes?: readonly [Config["mode"], Config["mode"]];
  // Names of the paired panels above the drawing, where they differ.
  panelLabels?: Partial<Record<Config["mode"], string>>;
  // Draws the companion first: left, or on top when stacked.
  companionFirst?: boolean;
  pairedLabel?: string;
  // The heading's count of linked views, where it is not two.
  pairedEyebrow?: string;
  // The legend's entry for a moving point's accent ink, when drawn.
  movingLegend?: (c: Config) => string | undefined;
  animationFramingHelp?: (c: Config) => string;
  viewingHelp?: (c: Config) => string;
  viewingLabel?: (c: Config) => string;
  comparisonReadouts?: (r: Result) => { label: string; value: string }[];
  comparisonLabel?: string;
  comparisonNote?: string;
  layerOptions?: (c: Config) => {
    key:
      | "edges"
      | "guides"
      | "faces"
      | "missingGuide"
      | "connectors"
      | "comparison";
    label: string;
  }[];
  readouts?: (r: Result) => { label: string; value: string }[];
  sampleLabel?: string;
  motionEndpointsLabel?: string;
  viewLabel: string;
  selectorNote: string;
  constructionNumber: string;
  explanation: (config: Config) => Explanation;
  colorNote: (config: Config) => string;
  radiusFields: { key: "radius" | "tube"; label: string; help: string }[];
  // The 4D eye distance's help in perspective, where it names the object.
  distanceHelp?: Help<string>;
  support: (config: Config) => number;
  familyPassage: boolean;
  passageHelp: string;
  sliceHelp: Help<string>;
  spreadHelp: Help<string>;
  legend: "directions" | "sections" | "threads" | "latitudes";
  // Number, level and suffix columns of an indexed section or latitude key.
  sectionKey?: (
    s: Section,
    index: number,
    level?: string,
  ) => readonly [string, string, string];
  sectionDetail: (section: Section, range?: ReadoutRange) => string;
  diagnostics: (result: Result) => string;
  title: (config: Config) => string;
  limitations: string;
  defaults: (previous: Config) => Config;
  enterMode?: (c: Config, mode: Config["mode"]) => Config;
  motion: Motion;
  // The continuous values a phrase may move in this study, its default
  // first; none, or absent, and the object offers no phrase (./phrase.ts).
  phrase?: (c: Config) => TesseractTarget[];
};
export const defaultConfig: Config = {
  object: "tesseract",
  radius: 2,
  tube: 0.65,
  curves: 5,
  mode: "perspective",
  angles: [0, 0, 0, 0, 0, 0],
  distance: 4,
  slice: 0,
  spread: 3.4,
  count: 1,
  grid: 0,
  samples: 64,
  clip: 4,
};
export function curvedSectionDetail(s: Section, range?: ReadoutRange): string {
  return `h = ${range ? liveReadout(s.level, range) : formatNumber(s.level)} · ${s.dimension === -1 ? "Empty section" : s.dimension === 0 ? "Point contact" : s.kind === "core-circle" ? "Core circle · section dimension 1" : `Solid section · dimension 3 · boundary radius ${formatNumber(s.radius ?? 0)}`}`;
}
function tesseractSectionDetail(s: Section, range?: ReadoutRange): string {
  return `h = ${range ? liveReadout(s.level, range) : formatNumber(s.level)} · ${s.dimension === -1 ? "Empty section" : s.dimension === 0 ? "Point contact" : s.dimension === 1 ? "Line contact" : `${s.vertices} vertices · ${s.edges} edges · ${s.faces} faces`}`;
}
function diagnostics(noun: string, detail: (s: Section) => string) {
  return (result: Result): string =>
    result.sections.length > 1
      ? `${result.sections.filter((s) => s.dimension >= 0).length} of ${result.sections.length} sections intersect the ${noun}.`
      : result.sections[0]
        ? detail(result.sections[0])
        : "";
}
function curvedDefaults(object: Object4, support: (c: Config) => number) {
  return (previous: Config): Config => {
    const radius = Number.isFinite(previous.radius)
      ? Math.max(0.002, Math.min(100, previous.radius))
      : 2;
    const tube = Math.max(0.001, Math.min(0.65, radius / 2));
    const config: Config = {
      ...structuredClone(defaultConfig),
      object,
      radius,
      tube,
      mode: "section",
    };
    return { ...config, spread: 1.6 * support(config) };
  };
}
const ballSupport = (c: Config) => c.radius;
const tubeSupport = (c: Config) => c.tube;
const curvedCommon = {
  controls: "curved" as const,
  modes: ["section"] as const,
  rotations: false,
  viewLabel: "View operation",
  selectorNote: "Axis-aligned sections · ordinary 3D orbit",
  constructionNumber: "02",
  legend: "sections" as const,
  sectionDetail: curvedSectionDetail,
  sectionKey: (s: Section, i: number, level = formatNumber(s.level)) =>
    [`${i + 1}: h = `, level, s.level < 0 ? " (dashed)" : " (solid)"] as const,
  familyPassage: true,
  motion: "slice" as const,
  passageHelp:
    "The endpoints include a 2.5% support margin and half the family spread, so every section is empty there. Sections retain their entered spacing.",
  sliceHelp:
    "The slice w = h, within ±4 support radii; beyond the support it is empty.",
  spreadHelp: tiered(
    "Distance from first to last slice, up to 4 support radii.",
    "All slices share xyz coordinates; a single slice ignores spread.",
  ),
  colorNote: () =>
    "Each numbered section has its own color and h in the key; negative h is dashed, nonnegative h solid. The selected section is drawn stronger, and dragging orbits the 3D drawing.",
  limitations:
    "axis-aligned finite sections; representative boundary circles only; no interior or fourth-coordinate projection",
};
const weaveMotions: MotionChoice[] = [
  ...rotationMotions.map((m) => ({
    ...m,
    help: withMore(
      m.help,
      "The projection window stays fixed, so circles open into arcs as they pass the pole.",
    ),
  })),
  {
    value: "latitude",
    label: "Sweep latitudes",
    help: tiered(
      "Moves the central α from Latitude start to Latitude end.",
      "Spread and rotation stay fixed. A latitude reaching 0 or π/2 collapses to one circle.",
    ),
  },
];
type Correspondence = NonNullable<
  NonNullable<Result["weave"]>["correspondence"]
>;
// A dual coordinate, a whole number or a half.
const rational = (n: number) =>
  (n < 0 ? "−" : "") + (Math.abs(n) === 0.5 ? "½" : String(Math.abs(n)));
// Base sphere and fibers sampled over a neighborhood of the moving point.
const sampledNeighborhood = (c: Config) =>
  c.mode === "paired" && c.weave?.sampling === "neighborhood";
// Base sphere and fibers carrying a marked point along the moving fiber.
const carriedPoint = (c: Config) => c.mode === "paired" && !!c.weave?.transport;
// A path's explanation, with what the carried point shows.
const transportExplanation = ([
  title,
  text,
  formula,
]: Explanation): Explanation => [
  title,
  `${text} A point carried along the moving fiber never turns about it: its velocity stays orthogonal to the fiber. One turn of the path brings it back to its own fiber turned by the holonomy, half the signed area the path encloses. Where it starts on the fiber is a convention; the turn is not.`,
  `${formula},   Im⟨q, q′⟩ = 0,   γ ≡ A/2 (mod 2π)`,
];
// The path's count: its fibers, or under a neighborhood its selectable
// points, which the neighborhood centers on.
const pathCountLabel = (c: Config) =>
  sampledNeighborhood(c)
    ? `Points on the ${spherePaths[pathOf(c)].noun}`
    : spherePaths[pathOf(c)].fibersLabel;
// A path's explanation, with what a neighborhood shows.
const neighborhoodExplanation = ([title, text, formula]: [
  string,
  string,
  string,
]): [string, string, string] => [
  title,
  `${text} Here a neighborhood draws many fibers over a short stretch instead: nearby points have nearby fibers, so the stretch lifts to a fan of linked circles that twists as it travels.`,
  formula,
];
function correspondenceReadouts(c: Correspondence) {
  const h = c.neighborhood,
    period = c.period ?? 2 * Math.PI;
  return [
    { label: "Selected fiber", value: `${c.selected + 1} of ${c.fibers}` },
    {
      label: resultPath(c.path).parameterLabel,
      value: liveReadout(c.parameter, [0, c.period ?? 2 * Math.PI]),
    },
    // One coordinate each, so every value fits its readout column. The
    // point moves on the unit sphere: live columns, and a coordinate plane
    // crossed in passing reads zero.
    ...c.base.map((n, i) => ({
      label: `Base point ${"xyz"[i]}`,
      value: liveReadout(withoutResidue(n), [-1, 1]),
    })),
    // The neighborhood's stretch, unwrapped around the moving point.
    ...(h
      ? [
          {
            label: "Neighborhood from",
            value: liveReadout(h.from, [-period / 2, period]),
          },
          {
            label: "Neighborhood to",
            value: liveReadout(h.to, [0, (3 * period) / 2]),
          },
        ]
      : []),
    // A geodesic polygon's side under the moving point.
    ...(c.sides
      ? [
          {
            label: "Moving point side",
            value: `${formatCount((c.side ?? 0) + 1)} of ${formatCount(c.sides)}`,
          },
        ]
      : []),
    // The carried point: the turn one whole turn of the path gives it,
    // which no chart choice changes, and whether it is drawn.
    ...(c.transport
      ? [
          {
            label: "Holonomy per turn",
            value: formatNumber(withoutResidue(c.transport.holonomy)),
          },
          {
            label: "Carried point",
            // Short enough for the readouts' value column.
            value: c.transport.inside ? "in window" : "outside",
          },
        ]
      : []),
  ];
}
// Entering a dual pair's sections or perspective reconciles only the newly
// active fields, keeping supported edits: a link or an earlier shadow may
// carry any inactive spread, slice, count or distance (the 24-cell's older
// shadows saved the tesseract's spread 3.4).
function pairEnterMode(spreadMax: number, sliceMax: number, spread: number) {
  return (c: Config, mode: Config["mode"]): Config =>
    mode === "section"
      ? {
          ...c,
          mode,
          spread: Number.isFinite(c.spread)
            ? Math.max(0, Math.min(spreadMax, c.spread))
            : spread,
          slice: Number.isFinite(c.slice)
            ? Math.max(-sliceMax, Math.min(sliceMax, c.slice))
            : 0,
          count:
            Number.isInteger(c.count) && c.count >= 1 && c.count <= 25
              ? c.count
              : 1,
        }
      : mode === "perspective"
        ? {
            ...c,
            mode,
            // The distance is inactive in the other views, so a link may
            // carry any number there. Keep a supported edit.
            distance: Number.isFinite(c.distance)
              ? Math.max(2.05, Math.min(20, c.distance))
              : 4,
          }
        : { ...c, mode };
}
// The root journey's degree n: 2, the square root, when absent.
export const rootDegree = (c: Config) => c.root?.degree ?? 2;
const superscripts = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const superscript = (m: number) =>
  [...String(m)].map((d) => superscripts[+d]).join("");
// ⁿ√ as one sign where there is one, and ω^m, ω = e^{2πi/n}.
const radical = (n: number) =>
  n === 2 ? "√" : n === 3 ? "∛" : n === 4 ? "∜" : `${superscript(n)}√`;
const omega = (m: number) =>
  m === 0 ? "" : m === 1 ? "ω" : `ω${superscript(m)}`;
const circuitWords = ["", "One", "Two", "Three", "Four", "Five", "Six"];
// The initial sheet's index j, w(0) = ω^j ⁿ√z(0): the turn b, and half a
// turn more for the minus sign, which names a root only at even degree.
export const rootSheet = (c: Config) => {
  const n = rootDegree(c);
  const { branch = 0, sheet } = c.root!;
  return (branch + (sheet === "minus" ? n / 2 : 0)) % n;
};
// The root with sheet j at degree n, written as links write it: the sign
// alone for the square root, as before higher roots; the turn otherwise.
function withRootSheet(root: Root, n: number, j: number): Root {
  const { branch: _, ...rest } = root;
  if (n === 2) return { ...rest, sheet: j === 1 ? "minus" : "plus" };
  return { ...rest, sheet: "plus", ...(j ? { branch: j } : {}) };
}
// A new degree scales both endpoints by n′/n, so a whole journey stays
// whole and a partial one keeps its share, with exact ends kept exact. The
// initial sheet is kept while it is one of the n′ roots, and otherwise is
// the principal root.
function withRootDegree(c: Config, next: number): Config {
  const n = rootDegree(c);
  if (next === n) return c;
  const scale = (t: number) =>
    Math.abs(t) <= 1e-12
      ? 0
      : Math.abs(t - 2 * Math.PI * n) <= 1e-12
        ? 2 * Math.PI * next
        : (t * next) / n;
  const j = rootSheet(c);
  const { degree: _, ...rest } = c.root!;
  const root = withRootSheet(
    {
      ...rest,
      ...(next === 2 ? {} : { degree: next }),
      from: scale(c.root!.from),
      to: scale(c.root!.to),
    },
    next,
    Number.isInteger(j) && j < next ? j : 0,
  );
  return { ...c, root };
}
// Which root journey a study draws: for the square root, the origin
// circle, or a translated one that encloses or misses the branch point
// z = 0; for a higher root, whether the sheets trade places or not.
const rootCase = (
  c: Config,
): "origin" | "encloses" | "misses" | "cycle" | "fixed" => {
  const k = c.root?.offset ?? 0;
  if (rootDegree(c) !== 2) return k < 1 ? "cycle" : "fixed";
  return k === 0 ? "origin" : k < 1 ? "encloses" : "misses";
};
const rootMisses = (c: Config) => !c.root?.path && (c.root?.offset ?? 0) > 1;
// A noncircular source path, absent for the circle.
const rootPath = (c: Config) => c.root?.path;
// R = r(k + Σρ) ≥ max |z|: the shape's terms' radii, 1 for the circle and
// 1 + a for the ripple.
const rootReach = (c: Config) => {
  const { radius, offset = 0, path, ripple = 0, terms = [] } = c.root!;
  const sum =
    path === "ripple"
      ? 1 + ripple
      : path === "fourier"
        ? terms.reduce((a, t) => a + t.radius, 0)
        : 1;
  return radius * (offset + sum);
};
// Whether a Fourier path's terms are still Draw a loop's example leaf.
const isExampleLeaf = (terms: readonly RootTerm[]) =>
  terms.length === exampleLeafTerms.length &&
  terms.every(
    (t, i) =>
      t.frequency === exampleLeafTerms[i].frequency &&
      t.radius === exampleLeafTerms[i].radius &&
      t.phase === exampleLeafTerms[i].phase,
  );
const pathExplanation = (c: Config): Explanation => [
  c.root?.path === "ripple" ? "A rippled path" : "A loop of any shape",
  "z follows a smooth loop, winding W times about the branch point z = 0 each circuit, as the readout counts. Each circuit turns w by ω^W, ω = e^{2πi/n}, so w is home after n/gcd(n, W) circuits; a loop that winds backward runs the cycle the other way. Every sheet the cycle never reaches has its loop drawn dashed. The winding is counted from the path itself, never from the drawing.",
  c.root?.path === "ripple"
    ? "z = r e^{iφ}(k + e^{it} + a e^{imt}),   wⁿ = z,   w(2π) = ω^W w(0),   0 ≤ t ≤ 2πn"
    : "z = r e^{iφ}(k + Σ ρⱼ e^{i(fⱼ t + ψⱼ)}),   wⁿ = z,   w(2π) = ω^W w(0),   0 ≤ t ≤ 2πn",
];
const rootFormula =
  "z = r e^{iφ}(k + e^{it}),   c = k r e^{iφ},   w² = z,   |w² − c| = r,   0 ≤ t ≤ 4π";
const higherRootFormula =
  "z = r e^{iφ}(k + e^{it}),   c = k r e^{iφ},   wⁿ = z,   |wⁿ − c| = r,   ω = e^{2πi/n},   0 ≤ t ≤ 2πn";
const rootExplanations: Record<ReturnType<typeof rootCase>, Explanation> = {
  origin: [
    "The second time around",
    "Follow z once around the origin and z is home, but its square root w has only gone halfway: it ends at −w. A second circuit brings w home. The z plane cannot tell the circuits apart; the pair (z, w) in four dimensions can. Turned and projected into space, it is one closed curve whose two passes over each z stay apart. The principal root's cut on the negative real axis is a naming convention only: the path crosses it without a break.",
    "z = r e^{it},   w = ±√r e^{it/2},   w² = z,   0 ≤ t ≤ 4π,   P = (R(Re z, Im z, Re w, Im w))_xyz",
  ],
  encloses: [
    "Around an off-center branch point",
    "The circle is off center but still encloses the branch point z = 0, so z winds once about it each circuit, and w changes sheet just as before: after one circuit it is −w(0), after two it is home. Off center, w traces one Cassini oval, |w − √c||w + √c| = r, pinched toward 0 where z passes nearest. In four dimensions the two circuits are one closed curve.",
    rootFormula,
  ],
  misses: [
    "A loop that misses zero",
    "The circle misses the branch point z = 0, so z winds about it zero times, and w comes home after a single circuit: the second retraces the first in every view. w keeps to one of two Cassini ovals, |w − √c||w + √c| = r, about +√c or −√c; the other sheet's oval is never visited. Where the circle crosses the principal cut, only the ±√z label changes.",
    rootFormula,
  ],
  cycle: [
    "Roots that trade places",
    "z winds once about the branch point z = 0 each circuit, and its n-th root w moves on to the next of the n roots, turned by ω = e^{2πi/n}: the n sheets trade places in a cycle, and only after n circuits is w home. In the w plane the circuits join into one loop, |wⁿ − c| = r, each circuit one stretch of it; in four dimensions, one closed curve. The principal cut changes only the ωᵐ ⁿ√z label.",
    higherRootFormula,
  ],
  fixed: [
    "Roots that never trade",
    "The circle misses the branch point z = 0, so z winds about it zero times, and w comes home after every circuit: the n circuits retrace one loop in every view. |wⁿ − c| = r has n separate loops, one about each n-th root of c, and w keeps to the one it starts on; the other n − 1 are never visited. Where the circle crosses the principal cut, only the ωᵐ ⁿ√z label changes.",
    higherRootFormula,
  ],
};

type Choice = NonNullable<ObjectDescriptor["choices"]>[number];

// The choice's options for this study.
export const choiceOptions = (config: Config, choice: Choice) =>
  typeof choice.values === "function" ? choice.values(config) : choice.values;

// The choice's help for this study.
export const choiceHelp = (config: Config, choice: Choice): Help<string> =>
  typeof choice.help === "function" ? choice.help(config) : choice.help;

// The choice's current option: the study's value, or the first option for
// a study that has never set it.
export function choiceValue(config: Config, choice: Choice): string {
  if (choice.get) return choice.get(config);
  const key = objects[config.object].parameterKey!;
  return (
    (config[key] as unknown as Record<string, string | undefined>)[
      choice.key
    ] ?? choiceOptions(config, choice)[0].value
  );
}

// The study with an option chosen, as the notebook's control applies it
// before the descriptor reconciles the rest.
export function applyChoice(
  config: Config,
  choice: Choice,
  value: string,
): Config {
  if (choice.set) return choice.set(config, value);
  const key = objects[config.object].parameterKey!;
  return { ...config, [key]: { ...config[key], [choice.key]: value } };
}

export const objects: Record<Object4, ObjectDescriptor> = {
  tesseract: {
    atlas: {
      pairs: [rotationPair, windowPair, eyePair],
      samples: { 3: 64, 5: 32 },
      grid: { 3: 4, 5: 2 },
      points: cubeAtlasPoints,
    },
    name: "Tesseract",
    noun: "tesseract",
    about:
      "The tesseract is the four-dimensional cube. A square has four edges and a cube six square faces; a tesseract is bounded by eight cubes, joined face to face around a fourth direction at right angles to the other three. We cannot see it whole, only its shadows and slices.",
    modes: ["perspective", "orthographic", "stereo", "section"],
    rotations: true,
    controls: "polyhedral",
    viewLabel: "View of the tesseract",
    selectorNote: "16 vertices · 32 edges · 24 squares · 8 cubes",
    constructionNumber: "03",
    radiusFields: [],
    support: () => 2,
    familyPassage: true,
    passageHelp:
      "The endpoints lie 2.5% beyond the tesseract's circumradius 2, and half the family spread further, so every section is empty there. Sections retain their entered spacing.",
    sliceHelp:
      "The slice w = h through the rotated tesseract, from −4.05 to 4.05.",
    spreadHelp: tiered(
      "Distance from first to last slice, from 0 to 4.",
      "A single slice ignores spread.",
    ),
    explanation: (c) => explanations[c.mode as keyof typeof explanations],
    colorNote: (c) =>
      c.mode === "section"
        ? "Colors identify the original cell axis. Faces are translucent; all contours remain visible."
        : "Colors identify the original edge direction, before 4D rotation. Thin threads subdivide square faces; they are construction lines, not additional tesseract edges.",
    legend: "directions",
    sectionDetail: tesseractSectionDetail,
    diagnostics: (r) =>
      r.operation === "stereo"
        ? `${r.clipped} source curves clipped at the projection window. Open ends are intentional.`
        : diagnostics("tesseract", tesseractSectionDetail)(r),
    title: (c) =>
      `Tangent Garden — ${c.mode === "section" ? "tesseract cross-sections" : c.mode === "stereo" ? "stereographic tesseract" : "tesseract projection"}`,
    limitations: "transparent illustrative faces; no opaque visibility",
    defaults: () => structuredClone(defaultConfig),
    motion: "double",
    phrase: (c) =>
      c.mode === "section"
        ? [
            "slice",
            ...(c.count > 1 ? (["spread"] as const) : []),
            ...phraseRotations,
          ]
        : [
            ...phraseRotations,
            ...(c.mode === "perspective" ? (["distance"] as const) : []),
            ...(c.mode === "stereo" ? (["clip"] as const) : []),
          ],
  },
  ball: {
    ...curvedCommon,
    name: "4-ball",
    noun: "4-ball",
    about:
      "A 4-ball is a solid ball one dimension up: every point within distance R of the center, measured with four coordinates. Each flat slice through it is an ordinary solid ball, as each slice of an orange is a disk, growing from a point to radius R and shrinking again.",
    support: ballSupport,
    radiusFields: [
      {
        key: "radius",
        label: "4-ball radius R",
        help: "From 0.001 to 100; sections reach w = ±R.",
      },
    ],
    defaults: curvedDefaults("ball", ballSupport),
    title: () => "Tangent Garden — 4-ball sections",
    diagnostics: diagnostics("4-ball", curvedSectionDetail),
    explanation: () => [
      "A sphere is a section of a 4-ball",
      "The object is the solid x² + y² + z² + w² ≤ R². At w = h its section is a 3-ball; these circles illustrate the boundary sphere. At tangency only a point remains. A finite family overlays original xyz coordinates: +h and −h have the same outline, but occupy different slices. The drawing omits the interior and unsampled levels.",
      "ρ(h) = √(R² − h²),   |h| ≤ R",
    ],
  },
  tube: {
    ...curvedCommon,
    name: "Circular 4D tube",
    noun: "circular 4D tube",
    about:
      "A circle of radius R, thickened by r in every other direction of four-dimensional space. Each flat slice through it is a solid doughnut (a solid torus) whose tube thins as the slice moves away, until only the circle remains, and then nothing.",
    support: tubeSupport,
    radiusFields: [
      {
        key: "radius",
        label: "Core radius R",
        help: "From 0.001 to 100, and larger than r.",
      },
      {
        key: "tube",
        label: "Tube radius r",
        help: "At least 0.001 and smaller than R; sections reach w = ±r.",
      },
    ],
    defaults: curvedDefaults("tube", tubeSupport),
    title: () => "Tangent Garden — Circular 4D tube sections",
    diagnostics: diagnostics("circular 4D tube", curvedSectionDetail),
    explanation: () => [
      "A ring with depth",
      "This circular 4D tube is the solid (√(x² + y²) − R)² + z² + w² ≤ r², with 0 < r < R. Its axis-aligned section is a solid torus. Representative fixed-u and fixed-v circles illustrate its boundary. At |h| = r the section becomes its core circle, then disappears. Coincident outlines at opposite offsets retain different slice identities; the drawing omits interior points and unsampled levels.",
      "ρ(h) = √(r² − h²),   p(u,v) = ((R + ρ cos v) cos u, (R + ρ cos v) sin u, ρ sin v)",
    ],
  },
  lift: {
    name: "Localized thread lift",
    noun: "lifted threads",
    about:
      "Six threads in ordinary space whose middles are lifted a little into a fourth direction. Seen in our space alone, each thread seems to have a gap; drawn with the fourth direction, it is still one connected curve. A fourth dimension lets part of a curve leave our space without cutting it.",
    controls: "lift",
    parameterKey: "lift",
    modes: ["reference", "lifted"],
    viewAbout: {
      reference:
        "Only what lies in our own space, the slice w = 0. The middle of each thread has moved into the fourth direction, so it seems missing, though no thread is cut.",
      lifted:
        "The whole of each thread, including the part lifted into the fourth direction, tilted into view before that direction is dropped. The gap seen in the reference slice closes: each thread is still connected.",
    },
    rotations: false,
    linkedViews: true,
    sampleLabel: "Thread samples",
    motionEndpointsLabel: "Lift motion endpoints",
    readouts: (r) =>
      r.lift
        ? [
            {
              label: "Missing radius",
              value: formatNumber(r.lift.missingRadius),
            },
            {
              label: "Slab half-thickness ε",
              value: formatNumber(r.lift.thickness),
            },
            {
              label: "Present intervals",
              value: formatCount(r.lift.visibleIntervals),
            },
            {
              label: "Absent sources",
              value: formatCount(r.lift.absentSources),
            },
          ]
        : [],
    viewLabel: "View operation",
    selectorNote:
      "Six connected curves · two linked representations · fixed slab half-thickness ε = 0.02",
    constructionNumber: "02",
    radiusFields: [],
    support: (c) => c.lift!.support,
    familyPassage: false,
    passageHelp: "",
    sliceHelp: "",
    spreadHelp: "",
    legend: "threads",
    sectionDetail: () => "",
    legendItems: [
      { label: "Straight threads", family: 0 },
      { label: "Circular strand", family: 1 },
      { label: "Missing-region guide", family: 2 },
      { label: "Displacement connectors", family: 3 },
    ],
    numericFields: [
      ...["x", "y", "z"].map((axis, index) => ({
        key: "center" as const,
        index,
        label: `Lift center ${axis}`,
        group: "Lift center",
        help: "From −20 to 20.",
      })),
      {
        key: "support",
        label: "Lift support radius L",
        help: "From 0.05 to 20; the lift vanishes outside L.",
      },
      {
        key: "height",
        label: "Lift height A",
        help: "From 0 to 10. At 0.02 (ε) or less, nothing is missing.",
      },
      {
        key: "angle",
        label: "Presentation xw angle",
        help: tiered(
          "Radians within ±1000000; turns x toward w for display only.",
          "x′ = x cos θ − w sin θ. It never changes what lies in the reference slice.",
        ),
        visible: (c) => c.mode === "lifted",
      },
      ...(["from", "to"] as const).flatMap((key) =>
        ["x", "y", "z"].map((axis, index) => ({
          key,
          index,
          label: `Drift ${key === "from" ? "start" : "end"} ${axis}`,
          group: `Drift ${key === "from" ? "start" : "end"}`,
          help: "From −20 to 20.",
          endpoint: true,
        })),
      ),
      {
        key: "radiusFrom",
        label: "Support start",
        help: "From 0.05 to 20; L where Change lift support begins.",
        endpoint: true,
      },
      {
        key: "radiusTo",
        label: "Support end",
        help: "From 0.05 to 20; L where Change lift support ends.",
        endpoint: true,
      },
    ],
    layerOptions: (c) => [
      {
        key: "edges",
        label:
          c.mode === "reference"
            ? "Present thread intervals"
            : "Lifted centerlines",
      },
      { key: "missingGuide", label: "Missing-region guide" },
      ...(c.mode === "lifted"
        ? [{ key: "connectors" as const, label: "Displacement connectors" }]
        : []),
    ],
    diagnostics: () =>
      "6 connected source curves; reference-slice gaps do not cut the lifted curves.",
    colorNote: (c) =>
      `The guide marks the derived missing region, not the lift's whole support. ${c.mode === "lifted" ? "Connectors explain displacement along w; they are not material threads. " : ""}Apparent screen crossings add no connections.`,
    title: (c) => `Tangent Garden — ${modes[c.mode]}`,
    explanation: (c) =>
      c.mode === "reference"
        ? [
            "The missing middle",
            "The middle of each thread has left the reference slice. The drawing keeps the parts of its slab present at w = 0, with ε = 0.02. The lift's support radius L is larger than the missing radius. Changing the boundary changes what appears without cutting the connected centerline. This declared embedding is a connectivity model; it does not preserve lengths or model physical tension.",
            "H(p) = A(1 − |p − c|²/L²)² inside L; present when H(p) ≤ ε",
          ]
        : [
            "Still attached to both ends",
            "This explanatory projection shows the entire lifted centerline (p, H(p)). A declared xw rotation exposes the displacement before dropping w. It is additional mathematical information unavailable in the reference slice. The slab can meet w = 0 even when its centerline is up to ε away; the projection is not the intersection. Switching views keeps the same animation position.",
            "x′ = x cos θ − H(p) sin θ,   y′ = y,   z′ = z",
          ],
    limitations:
      "fixed analytic threads and circle; reference slab w = 0 only; explanatory xw projection; no physical dynamics or length preservation",
    defaults: () => ({
      ...structuredClone(defaultConfig),
      object: "lift",
      mode: "reference",
      lift: {
        center: [0, 0, 0],
        support: 2,
        height: 0.32,
        angle: Math.PI / 4,
        from: [-1.5, 0, 0],
        to: [1.5, 0, 0],
        radiusFrom: 0.05,
        radiusTo: 2,
      },
    }),
    motion: "drift",
    motionChoices: [
      {
        value: "drift",
        label: "Move lift center",
        help: "Moves the center from Drift start to Drift end, with A and ε fixed.",
      },
      {
        value: "support",
        label: "Change lift support",
        help: "Changes L from Support start to Support end, with the center, A and ε fixed.",
      },
    ],
  },
  bypass: {
    name: "Shell bypass",
    noun: "shell bypass",
    about:
      "A closed wall surrounds a point, and a route reaches the point without crossing the wall by stepping briefly into a fourth direction, as a person can step over a circle drawn on the floor. A truly four-dimensional shell, closed in all four directions, cannot be stepped around.",
    controls: "route",
    parameterKey: "bypass",
    modes: ["shadow", "diagram", "paired"],
    viewAbout: {
      shadow:
        "The route in ordinary space, with the fourth coordinate dropped. The route can seem to pass through the wall, because the shadow hides how far it has moved in the fourth direction.",
      diagram:
        "A flat chart, not a camera view: across is distance from the center in ordinary space, up is the fourth coordinate. There the route visibly climbs beside the wall and comes back down, or meets it.",
      paired:
        "The ordinary-space shadow and the coordinate chart side by side, showing the same moment of the route in each.",
    },
    pairedModes: ["shadow", "diagram"],
    rotations: false,
    linkedViews: true,
    viewLabel: "View operation",
    selectorNote:
      "One closed shell · three complete route legs · two linked representations",
    constructionNumber: "03",
    radiusFields: [],
    support: (c) => c.bypass!.outer,
    familyPassage: false,
    passageHelp: "",
    sliceHelp: "",
    spreadHelp: "",
    sectionDetail: () => "",
    legend: "threads",
    sampleLabel: "Shell samples",
    // The radial shell's XYZ shadow is a filled ball: no inner boundary.
    legendItems: (c) =>
      (
        [
          { label: "Route (solid clear / dashed blocked)", family: 0 },
          // Comparison points share the boundaries' inks.
          { label: "Inner boundary", family: 1, roles: ["shell"] },
          { label: "Outer boundary", family: 2, roles: ["shell"] },
          { label: "Coordinate guides", family: 2, roles: ["axes"] },
          { label: "Collision intervals", family: 3 },
        ] satisfies LegendItem[]
      ).filter(
        (item) =>
          item.family !== 1 ||
          !(c.mode === "shadow" && c.bypass!.obstacle === "radial"),
      ),
    flat: (c) => c.mode === "diagram",
    animationFramingHelp: (c) =>
      c.mode === "paired"
        ? "Both views share one timeline. Orbit the XYZ shadow and pan the coordinate diagram independently before playback; animation holds both views."
        : "Animation holds your current view. Drag, pan, or zoom before playback to choose the framing.",
    viewingHelp: (c) =>
      c.mode === "paired"
        ? "1: XYZ shadow · drag to orbit · shift-drag to pan · 2: diagram · drag or arrows to pan · horizontal: |p| · vertical: w · each view zooms independently"
        : c.mode === "diagram"
          ? "Coordinate diagram · horizontal: radial position |p| · vertical: w · drag or arrows to pan · scroll or pinch to zoom"
          : "XYZ shadow · drag to orbit · shift-drag or two fingers to pan · scroll or pinch to zoom · keys: arrows, + / −, Home",
    viewingLabel: (c) =>
      c.mode === "diagram"
        ? "Radial position and fourth coordinate diagram. Drag or arrow keys to pan; scroll or pinch to zoom; Home resets."
        : "Interactive shell bypass XYZ shadow. Drag to orbit; shift-drag or two fingers to pan; scroll or pinch to zoom.",
    numericFields: [
      {
        key: "inner",
        label: "Inner radius a",
        help: "From 0.05 to 10.",
      },
      {
        key: "outer",
        label: "Outer radius b",
        help: "Up to 20, and at least a + 0.001.",
      },
      {
        key: "extent",
        label: "Fourth-coordinate extent ε",
        help: "From 0 to 5; the embedded shell spans |w| ≤ ε.",
        visible: (c) => c.bypass!.obstacle === "embedded",
      },
      {
        key: "height",
        label: "Route height H",
        help: tiered(
          "From 0 to 20; H > ε clears the embedded shell.",
          "At H = ε the route touches it. No height clears the radial 4D shell.",
        ),
      },
      ...["x", "y", "z"].map((axis, index) => ({
        key: "outside" as const,
        index,
        group: "Outside point",
        label: `Outside point ${axis}`,
        help: tiered(
          "From −20 to 20.",
          "The point's radius must exceed b and be at most 40.",
        ),
      })),
      {
        key: "position",
        label: "Route position s",
        help: tiered(
          "From 0 to 1, outside point to origin.",
          "Each of the three legs takes a third, so the corners fall at 1/3 and 2/3.",
        ),
      },
      {
        key: "w1",
        label: "First comparison w",
        help: "Within ±20; the w of q₁ = (a/2, 0, 0, w₁).",
      },
      {
        key: "w2",
        label: "Second comparison w",
        help: "Within ±20; the w of q₂, which shares q₁'s xyz.",
      },
    ],
    choices: [
      {
        key: "obstacle",
        label: "Obstacle",
        help: tiered(
          "An embedded 3D wall, or a 4D shell every route must cross.",
          "Embedded: a ≤ |p| ≤ b and |w| ≤ ε. Radial: a ≤ |q| ≤ b.",
        ),
        values: [
          { value: "embedded", label: "Embedded 3D shell" },
          { value: "radial", label: "Radial 4D shell" },
        ],
      },
    ],
    layerOptions: () => [
      { key: "edges", label: "Route and moving point" },
      { key: "guides", label: "Shell and coordinate guides" },
      { key: "comparison", label: "Comparison points" },
    ],
    diagnostics: (r) =>
      r.bypass?.state === "clear"
        ? "Complete route is clear of the embedded shell."
        : r.bypass?.state === "contact"
          ? "Complete route contacts the shell boundary."
          : "Complete route crosses the shell.",
    readouts: (r) =>
      r.bypass
        ? [
            { label: "Current w", value: formatNumber(r.bypass.current[3]) },
            { label: "Route state", value: r.bypass.state },
            { label: "4D clearance", value: formatNumber(r.bypass.clearance) },
          ]
        : [],
    comparisonLabel: "Same shadow, different points",
    comparisonNote:
      "q₁ is the small ring; q₂ is the larger ring. Both have xyz = (a/2, 0, 0). Coincident rings in the XYZ shadow retain separate identities; the coordinate diagram reveals their w separation.",
    comparisonReadouts: (r) =>
      r.bypass && r.markers
        ? [
            {
              label: "q₁: w",
              value: formatNumber(
                r.markers.find((m) => m.id === "bypass/q1")!.fourPoint[3],
              ),
            },
            {
              label: "q₂: w",
              value: formatNumber(
                r.markers.find((m) => m.id === "bypass/q2")!.fourPoint[3],
              ),
            },
            {
              label: "XYZ separation",
              value: formatNumber(r.bypass.shadowDistance),
            },
            { label: "4D separation", value: formatNumber(r.bypass.distance) },
          ]
        : [],
    colorNote: (c) => {
      const shadow =
        c.bypass!.obstacle === "radial"
          ? "The radial shell's shadow fills the ball |p| ≤ b, because every cavity point lifts in w into the shell; only its outer boundary is drawn."
          : "Boundary circles outline the embedded shell's shadow, a ≤ |p| ≤ b, which is also its w = 0 section.";
      return c.mode === "paired"
        ? `Both panels show the same route position. Panel 1, the XYZ shadow, drops w. ${shadow} Panel 2, the coordinate diagram, retains radial position |p| and w at equal scale; its outlines represent the defining inequalities. Each view has its own framing. Solid means clear; dashed route and red intervals indicate contact or crossing.`
        : c.mode === "diagram"
          ? `A coordinate diagram, not another 3D camera. Horizontal distance is radial position |p|; vertical distance is w, at equal scale. Shell outlines represent the defining inequalities. In the XYZ shadow, ${c.bypass!.obstacle === "radial" ? "this shell fills the ball |p| ≤ b" : "this shell covers a ≤ |p| ≤ b"}. Dashed route and red intervals indicate contact or crossing.`
          : `The shadow drops w. ${shadow} The full route may look as though it crosses the wall; dashed styling and the state readout report its actual 4D intersections.`;
    },
    explanation: (c) => [
      "Beside the wall",
      c.bypass!.obstacle === "embedded"
        ? "This wall encloses the center within its three-dimensional slice. The route (p_out,0) → (p_out,H) → (0,H) → (0,0) leaves that slice, travels beside the wall along a fourth coordinate, and returns inside. It clears the complete shell exactly when H > ε. This is a geometric path, with no collision simulation or physical passage model."
        : "A genuinely four-dimensional shell surrounds the origin in all four coordinates. Its radial distance must pass from greater than b to zero, so it must cross [a,b]. Increasing route height cannot evade this shell. The defining inequality establishes containment; a wireframe alone does not.",
      c.bypass!.obstacle === "embedded"
        ? "K = {(p,w): a ≤ |p| ≤ b, |w| ≤ ε}"
        : "K₄ = {q: a ≤ |q| ≤ b}",
    ],
    title: (c) => `Tangent Garden — Shell bypass / ${modes[c.mode]}`,
    limitations:
      "one fixed three-leg route; canonical embedded or radial shell; exact segment events; sparse linework; coordinate diagram is not a camera; no general obstacle editor or physical collision simulation",
    defaults: () => ({
      ...structuredClone(defaultConfig),
      object: "bypass",
      mode: "shadow",
      bypass: {
        inner: 1,
        outer: 2,
        extent: 0.15,
        outside: [3, 0, 0],
        height: 1.2,
        position: 0.5,
        obstacle: "embedded",
        w1: 0,
        w2: 1.2,
      },
    }),
    motion: "route",
    motionChoices: [
      {
        value: "route",
        label: "Traverse route",
        help: "Moves from the outside point to the origin, a third of the time on each leg.",
      },
      {
        value: "return",
        label: "Return along route",
        help: "Runs the same route back, from the origin to the outside point.",
      },
    ],
  },
  weave: {
    atlas: {
      pairs: [flowerPair, latitudePair, rotationPair, windowPair],
      samples: { 3: 64, 5: 32 },
      points: weaveAtlasPoints,
    },
    name: "Spherical ring weave",
    noun: "spherical ring weave",
    about:
      "The 3-sphere is the round sphere one dimension up: the points at distance 1 from the center, in four coordinates. The Hopf map makes each point of an ordinary sphere stand for a whole circle on it; these circles fill it, and every two of them link like chain links.",
    controls: "weave",
    parameterKey: "weave",
    modes: ["stereo", "paired"],
    viewAbout: {
      stereo:
        "Circles on the round sphere in four dimensions, opened into space as a globe can be opened into a map. Circles stay circles, or become straight lines through the pole, so the drawing keeps how they link; arcs reaching the window's edge stay open.",
      paired:
        "Two linked pictures: an ordinary sphere of points, and in space the circle each point stands for. Pick a point or its circle to see the pair; any two of these circles link once.",
    },
    modeLabels: {
      paired: "Base sphere and fibers",
      stereo: "Stereographic loom",
    },
    pairedModes: ["stereo", "base"],
    panelLabels: { base: "Base sphere S²", stereo: "Fibers in space" },
    companionFirst: true,
    pairedLabel: "Base sphere and its Hopf fibers",
    animationFramingHelp: (c) =>
      c.mode === "paired"
        ? "Both views share one timeline. Orbit, pan or zoom either view before playback; animation holds both."
        : "Animation holds your current view. Drag, pan, or zoom before playback to choose the framing.",
    viewingHelp: (c) =>
      sampledNeighborhood(c)
        ? "1: base sphere · 2: fibers · tap a point on the sphere to move the neighborhood · [ and ] step it · drag to orbit · shift-drag to pan · each view zooms independently"
        : c.mode === "paired"
          ? "1: base sphere · 2: fibers · tap a point or fiber to select it · [ and ] step the selection · drag to orbit · shift-drag to pan · each view zooms independently"
          : "Orthographic · drag to orbit · shift-drag or two fingers to pan · scroll or pinch to zoom · keys: arrows, + / −, Home",
    movingLegend: (c) =>
      carriedPoint(c)
        ? "Moving point, its fiber and the carried point; the ring marks its start"
        : c.mode === "paired"
          ? "Moving point and its fiber"
          : undefined,
    rotations: true,
    viewLabel: "View operation",
    selectorNote:
      "Circles on the unit 3-sphere · stereographic projection through a fixed window",
    constructionNumber: "03",
    radiusFields: [],
    support: (c) => c.clip,
    familyPassage: false,
    passageHelp: "",
    sliceHelp: "",
    spreadHelp: "",
    sectionDetail: () => "",
    legend: "latitudes",
    sectionKey: (s, i, level = formatNumber(s.level)) =>
      s.kind === "flower" ||
      s.kind === "great-circle" ||
      s.kind === "lissajous" ||
      s.kind === "polygon"
        ? ["1: ", spherePaths[s.kind].label, ""]
        : ([
            `${i + 1}: α = `,
            level,
            s.kind === "circle" ? " (one circle)" : " (torus)",
          ] as const),
    countFields: (c) =>
      c.mode === "paired"
        ? [
            { key: "curves", label: pathCountLabel(c), min: 1, max: 64 },
            { key: "samples", label: "Arc samples", min: 8, max: 256 },
          ]
        : [
            { key: "count", label: "Latitudes", min: 1, max: 9 },
            {
              key: "curves",
              label:
                c.weave!.family === "fibers"
                  ? "Fibers per latitude"
                  : "Curves per direction",
              min: 1,
              max: 16,
            },
            { key: "samples", label: "Arc samples", min: 8, max: 256 },
          ],
    countNote: (c) =>
      sampledNeighborhood(c)
        ? "The points are evenly spaced along the path, as its fibers would be; select one to center the neighborhood there. Arc samples divide each fiber and the path."
        : c.mode === "paired"
          ? spherePaths[pathOf(c)].countNote
          : "Arc samples divide each full circle. A study draws at most 65,536 points: latitudes × circles per latitude × (samples + 2), plus the window guides.",
    selection: {
      label: "Selected fiber",
      help: (c) =>
        tiered(
          "Which sampled point and fiber are selected, from 1 to the number of fibers.",
          sampledNeighborhood(c)
            ? `Tap a point on the base sphere, or press [ or ] in either view, to move the neighborhood. ${spherePaths[pathOf(c)].traceLabel} starts from it.`
            : `Tap a point or fiber in either view, or press [ or ] there, to choose another. ${spherePaths[pathOf(c)].traceLabel} starts from it.`,
        ),
      visible: (c) => c.mode === "paired",
      count: (c) => c.curves,
      get: (c) => c.weave!.selected ?? 0,
      set: (c, index) => ({ ...c, weave: { ...c.weave!, selected: index } }),
    },
    checks: [
      {
        key: "transport",
        label: "Carry a marked point",
        topic: "carrying a marked point",
        help: tiered(
          "Carries a point along the moving fiber without turning it about the fiber.",
          "It starts on the selected fiber. One turn of the path brings it home turned by the holonomy, half the signed area the path encloses, modulo a whole turn. Its trail is the lift over the last whole turn, so both ends lie on the moving fiber.",
        ),
        visible: (c) => c.mode === "paired",
      },
    ],
    // A selection beyond a reduced count moves to the last fiber. Choosing
    // the polygon fills in the octant triangle when there are no vertices;
    // any vertices are kept whatever the path.
    reconcile: (c) => {
      if (c.mode !== "paired") return c;
      if (pathOf(c) === "polygon" && !c.weave!.vertices?.length)
        c = { ...c, weave: { ...c.weave!, vertices: polygonDefaults() } };
      return Number.isInteger(c.curves) &&
        c.curves >= 1 &&
        (c.weave!.selected ?? 0) >= c.curves
        ? { ...c, weave: { ...c.weave!, selected: c.curves - 1 } }
        : c;
    },
    vertexList: {
      visible: (c) => c.mode === "paired" && pathOf(c) === "polygon",
      get: (c) => c.weave!.vertices ?? [],
      set: (c, vertices) => ({ ...c, weave: { ...c.weave!, vertices } }),
      help: tiered(
        "Each corner's longitude u and latitude v on the base sphere.",
        "3–12 vertices, u within ±100000 and v within ±π/2, joined in order by shorter great-circle arcs. Neighbors, and the last and first, may neither coincide nor lie opposite, within 10⁻⁶ radians; sides may cross.",
      ),
    },
    choicesFirst: true,
    choices: [
      {
        key: "path",
        label: "Base path",
        help: tiered(
          "A latitude, smooth flower, great circle, spherical Lissajous curve or geodesic polygon on the base sphere.",
          "The flower varies α as α₀ + A cos(kt); with amplitude zero it is the latitude. A polygon joins its vertices by shorter great-circle arcs. Repeated pole samples share one fiber; the selected sample keeps its identity.",
        ),
        values: Object.entries(spherePaths).map(([value, p]) => ({
          value,
          label: p.label,
        })),
        visible: (c) => c.mode === "paired",
      },
      {
        key: "sampling",
        label: "Fiber sampling",
        help: tiered(
          "Fibers over the whole path, or densely over a stretch around the selected point.",
          "A neighborhood keeps the path's points for selection and travels with the traced point. Repeated pole points share one fiber.",
        ),
        values: [
          { value: "path", label: "Whole path" },
          { value: "neighborhood", label: "Neighborhood" },
        ],
        visible: (c) => c.mode === "paired",
        after: "counts",
      },
      {
        key: "family",
        label: "Weave family",
        help: tiered(
          "Which circles to draw on each latitude torus.",
          "Clifford tori draw fixed-u and fixed-v circles. Hopf fibers draw great circles (e^{it}z₁, e^{it}z₂), spaced evenly in phase.",
        ),
        values: [
          { value: "tori", label: "Clifford tori" },
          { value: "fibers", label: "Hopf fibers" },
        ],
        // The base sphere's correspondence draws Hopf fibers only.
        visible: (c) => c.mode !== "paired",
      },
    ],
    numericFields: [
      {
        key: "alpha",
        label: "Central latitude α",
        visible: (c) => c.mode !== "paired" || spherePaths[pathOf(c)].usesAlpha,
        help: (c) =>
          c.mode === "paired"
            ? c.weave!.path === "flower"
              ? tiered(
                  "Radians, 0 to π/2; the flower's central value α₀.",
                  "Flower amplitude A must keep the entire range α₀ ± A within 0 and π/2. The path is p(t) = (sin(2α) cos t, sin(2α) sin t, cos(2α)).",
                )
              : tiered(
                  "Radians, 0 to π/2 (pi/2); the latitude is z = cos 2α.",
                  "At 0 or π/2 the latitude is a pole: every fiber is then one circle, drawn once.",
                )
            : tiered(
                "Radians, from 0 to π/2 (pi/2).",
                "Every latitude α ± spread/2 must stay within 0 and π/2. At 0 or π/2 a torus collapses to one circle; pi/4 gives the Clifford torus.",
              ),
      },
      {
        key: "amplitude",
        label: "Flower amplitude A",
        fallback: 0,
        help: tiered(
          "Nonnegative radians; keep α₀ ± A within 0 and π/2.",
          "Zero reduces the flower to the latitude. Equality touches a pole: coincident sampled fibers are drawn once. Invalid ranges are refused, never clipped into shape.",
        ),
        visible: (c) => c.mode === "paired" && c.weave!.path === "flower",
      },
      {
        key: "petals",
        label: "Petals",
        fallback: 5,
        whole: { min: 1, max: 8 },
        help: "Whole-number oscillations of α per turn, from 1 to 8.",
        visible: (c) => c.mode === "paired" && c.weave!.path === "flower",
      },
      {
        key: "tilt",
        label: "Tilt β",
        fallback: 0,
        help: tiered(
          "Radians, 0 to π: the tilt from the equator about x.",
          "0 is the equator and π the equator reversed. At π/2 the circle passes over both poles.",
        ),
        visible: (c) => c.mode === "paired" && c.weave!.path === "great-circle",
      },
      {
        key: "azimuthal",
        label: "Azimuthal frequency m₁",
        fallback: defaultAzimuthal,
        whole: { min: 1, max: 8 },
        help: tiered(
          "Turns around the polar axis per period, 1 to 8.",
          "Frequencies with a common factor g trace the reduced curve once, in a period of 2π/g.",
        ),
        visible: (c) => c.mode === "paired" && c.weave!.path === "lissajous",
      },
      {
        key: "polar",
        label: "Polar frequency m₂",
        fallback: defaultPolar,
        whole: { min: 1, max: 8 },
        help: tiered(
          "Swings from pole to pole per period, 1 to 8.",
          "Each swing passes over both poles, where repeated passages share one fiber.",
        ),
        visible: (c) => c.mode === "paired" && c.weave!.path === "lissajous",
      },
      {
        key: "width",
        label: "Neighborhood width",
        fallback: defaultNeighborhoodWidth,
        help: tiered(
          "Fraction of the path, above 0 and at most 1.",
          "Measured in the path's own parameter: arc length on the great circle and polygon, t elsewhere. Its fibers sit at the centers of equal cells, so at 1 they are spaced evenly around the whole path.",
        ),
        visible: sampledNeighborhood,
        after: "counts",
      },
      {
        key: "nearby",
        label: "Fibers in the neighborhood",
        fallback: defaultNearby,
        whole: { min: 1, max: 32 },
        help: tiered(
          "Whole number from 1 to 32.",
          "An odd count puts the middle fiber on the selected or moving point, drawn once in the accent color.",
        ),
        visible: sampledNeighborhood,
        after: "counts",
      },
      {
        key: "phase",
        label: "Starting phase φ₀",
        fallback: 0,
        help: tiered(
          "Radians along the selected fiber where the carried point starts.",
          "Measured from the fiber's point with z₁ real and positive, or (0, 0, 1, 0) at the south pole; within ±100000. It moves the start, never the holonomy.",
        ),
        visible: carriedPoint,
        after: "selection",
      },
      {
        key: "spread",
        label: "Latitude spread",
        help: tiered(
          "Radians from first to last latitude, 0 to π/2.",
          "It must be positive when there is more than one latitude; a single latitude ignores it.",
        ),
        visible: (c) => c.mode !== "paired",
      },
      {
        key: "alphaFrom",
        label: "Latitude start",
        help: (c) =>
          tiered(
            "Radians; α where Sweep latitudes begins.",
            c.mode === "paired"
              ? "It must stay within 0 and π/2."
              : "Every latitude α ± spread/2 must stay within 0 and π/2.",
          ),
        endpoint: true,
        visible: (c) => c.mode !== "paired" || spherePaths[pathOf(c)].sweep,
      },
      {
        key: "alphaTo",
        label: "Latitude end",
        help: (c) =>
          tiered(
            "Radians; α where Sweep latitudes ends.",
            c.mode === "paired"
              ? "It must stay within 0 and π/2."
              : "Every latitude α ± spread/2 must stay within 0 and π/2.",
          ),
        endpoint: true,
        visible: (c) => c.mode !== "paired" || spherePaths[pathOf(c)].sweep,
      },
    ],
    motionEndpointsLabel: "Latitude motion endpoints",
    layerOptions: (c) =>
      c.mode === "paired"
        ? [
            {
              key: "edges",
              label: spherePaths[pathOf(c)].layerLabel,
            },
            { key: "guides", label: "Sphere and window guides" },
          ]
        : [
            { key: "edges", label: "Circles and open arcs" },
            { key: "guides", label: "Projection window" },
          ],
    // A summary that stays the same through the motion: the moving fiber
    // is counted among the sources only between samples.
    diagnostics: (r) =>
      r.weave?.correspondence?.neighborhood
        ? `${r.weave.correspondence.neighborhood.fibers} ${r.weave.correspondence.neighborhood.fibers === 1 ? "fiber" : "fibers"} over a stretch of one ${resultPath(r.weave.correspondence.path).noun} of S², around the moving point. Open ends mark the projection window, not broken curves.`
        : r.weave?.correspondence
          ? `${r.weave.correspondence.fibers} ${r.weave.correspondence.fibers === 1 ? "fiber" : "fibers"} over one ${resultPath(r.weave.correspondence.path).noun} of S², and the moving point's fiber. Open ends mark the projection window, not broken curves.`
          : r.weave
            ? `${r.weave.sources} source circles on the unit 3-sphere. Open ends mark the projection window, not broken curves.`
            : "",
    readouts: (r) =>
      r.weave
        ? [
            ...(r.weave.correspondence
              ? correspondenceReadouts(r.weave.correspondence)
              : []),
            {
              label: "Complete circles",
              value: formatCount(r.weave.completeCircles),
            },
            { label: "Open arcs", value: formatCount(r.weave.retainedArcs) },
            { label: "Window contacts", value: formatCount(r.weave.contacts) },
            {
              label: "Outside the window",
              value: formatCount(r.weave.absentSources),
            },
            {
              label: "Retained where w ≤",
              value: formatNumber(r.weave.window),
            },
          ]
        : [],
    colorNote: (c) =>
      c.mode === "paired"
        ? [
            spherePaths[pathOf(c)].colorNote,
            sampledNeighborhood(c) &&
              "A broad wash marks the neighborhood's stretch on the base sphere.",
            carriedPoint(c) &&
              "The carried point, its dotted trail and a wash along its fiber, the gap between the trail's ends, share the accent color; an open ring marks where it started.",
          ]
            .filter(Boolean)
            .join(" ")
        : `Each numbered latitude has its own color and α in the key${c.weave!.family === "tori" ? "; fixed-u and fixed-v circles share it" : ""}. Thin circles mark the projection window |P| = C, where open ends stop. Screen crossings are not intersections, and a clipped arc does not have the linking of its complete circle.`,
    explanation: (c) =>
      c.mode === "paired"
        ? (carriedPoint(c) ? transportExplanation : (e: Explanation) => e)(
            sampledNeighborhood(c)
              ? neighborhoodExplanation(spherePaths[pathOf(c)].explanation)
              : spherePaths[pathOf(c)].explanation,
          )
        : c.weave!.family === "tori"
          ? [
              "Tori on a sphere",
              "Each latitude α of the unit 3-sphere is a torus, with |(x, y)| = cos α and |(z, w)| = sin α. Fixed-u and fixed-v circles expose its two directions. At α = 0 or π/2 the torus collapses to one circle, drawn once. The declared 4D rotation turns the whole sphere; stereographic projection from (0, 0, 0, 1) then opens it into space, where each circle stays a circle, or opens into a line when it passes through the pole. A Clifford torus is a two-dimensional surface, not a solid.",
              "q(u, v, α) = (cos α cos u, cos α sin u, sin α cos v, sin α sin v),   P(q) = q_xyz / (1 − q_w)",
            ]
          : [
              "Rings from a sphere",
              "These curves lie on a sphere in four dimensions. Stereographic projection turns them into a weave of circles and open arcs. Open ends mark the drawing's finite window, not broken connections. Each Hopf fiber is a great circle that the Hopf map sends to a single point of S², and any two distinct fibers link once. Fibers over one latitude lie on its torus; at α = 0 or π/2 they coincide and are drawn once. The declared 4D rotation turns the whole sphere before projection. Fibers are circles, not sealed solids.",
              "H(z₁, z₂) = (2 Re z₁z̄₂, 2 Im z₁z̄₂, |z₁|² − |z₂|²),   z₁ = x + iy, z₂ = z + iw",
            ],
    title: (c) =>
      c.mode === "paired" || c.mode === "base"
        ? "Tangent Garden — Hopf fibers over a base sphere"
        : `Tangent Garden — ${c.weave!.family === "fibers" ? "Hopf fibers" : "Clifford tori"} on the 3-sphere`,
    limitations:
      "finite selected circles on the unit 3-sphere; analytic stereographic window clipping; transparent linework; screen crossings are not intersections; clipped arcs do not carry the complete circles' linking",
    defaults: () => ({
      ...structuredClone(defaultConfig),
      object: "weave",
      mode: "stereo",
      count: 4,
      curves: 10,
      samples: 96,
      clip: 3.2,
      weave: {
        family: "fibers",
        alpha: 0.72,
        spread: 0.66,
        alphaFrom: 0.33,
        alphaTo: Math.PI / 2 - 0.33,
      },
    }),
    motion: "double",
    motionChoices: (c) =>
      c.mode === "paired"
        ? [
            {
              value: "trace",
              label: spherePaths[pathOf(c)].traceLabel,
              help: [
                sampledNeighborhood(c) &&
                  "The neighborhood travels with the point.",
                carriedPoint(c) &&
                  "A carried point comes home turned by the holonomy, so the trace goes back and forth; a phrase of whole turns that add up to a whole turn of phase loops.",
              ].reduce<Help<string>>(
                (h, more) => (more ? withMore(h, more) : h),
                spherePaths[pathOf(c)].traceHelp,
              ),
              // One turn returns a carried point turned by the holonomy.
              loops: !carriedPoint(c),
            },
            ...rotationMotions.map((m) => ({
              ...m,
              help: withMore(
                m.help,
                "The base sphere stays fixed: it shows where each fiber maps before the rotation.",
              ),
            })),
            ...(!spherePaths[pathOf(c)].sweep
              ? []
              : [
                  {
                    value: "latitude",
                    label: "Sweep latitudes",
                    help: tiered(
                      "Moves α from Latitude start to Latitude end.",
                      "The latitude and its fibers move together; rotation stays fixed. At 0 or π/2 every fiber is one circle.",
                    ),
                  } satisfies MotionChoice,
                ]),
          ]
        : weaveMotions,
    phrase: (c) =>
      c.mode === "paired"
        ? [
            "weave.trace",
            ...(spherePaths[pathOf(c)].usesAlpha
              ? (["weave.alpha"] as const)
              : []),
            ...spherePaths[pathOf(c)].phrase,
            ...(sampledNeighborhood(c) ? (["weave.width"] as const) : []),
            ...phraseRotations,
            "clip",
          ]
        : [
            "weave.alpha",
            ...(c.count > 1 ? (["weave.spread"] as const) : []),
            ...phraseRotations,
            "clip",
          ],
  },
  cell24: {
    atlas: {
      pairs: [rotationPair, eyePair],
      samples: { 3: 64, 5: 32 },
      points: () => 4096,
    },
    name: "24-cell and its dual",
    noun: "24-cell",
    about:
      "The 24-cell is a four-dimensional crystal bounded by 24 octahedra (eight-faced solids), a regular shape with no counterpart in three dimensions. Its dual, drawn with it, has one corner at the center of each octahedron, and turns out to be another 24-cell, smaller and turned.",
    controls: "polytope",
    parameterKey: "cell24",
    physical: {
      configurations: { primal: "24-cell", dual: "dual 24-cell" },
      // Each whole 24-cell has 96 edges, past the 64 tubes a framework
      // prints (#550).
      framework: ["cell"],
      whole:
        "A whole 24-cell's 96 edges are more than a printed framework holds.",
    },
    choicesFirst: true,
    sectionMotion: {
      value: "crystal",
      label: "A crystal meeting its own dual",
      loops: true,
      help: tiered(
        "Pass one plane through both crystals, alternating their emphasis.",
        "The selected cell's section and crossings of its dual vertex's edges stay accented. Source scale, rotation and camera stay fixed. Ends are empty; repeating joins them without a cut in the geometry.",
      ),
    },
    modes: ["orthographic", "perspective", "section"],
    rotations: true,
    viewLabel: "View of the 24-cell",
    selectorNote:
      "24 vertices · 96 edges · 96 triangles · 24 octahedral cells, and the same for its dual",
    constructionNumber: "03",
    radiusFields: [],
    distanceHelp: tiered(
      "From 2.05 to 20; the eye stays outside the sphere of radius √2 holding both crystals.",
      "A nearer eye enlarges the near side more. The drawing frames radius √2·d/√(d² − 2), which depends on d alone, so rotation never rescales it.",
    ),
    support: () => Math.SQRT2,
    familyPassage: true,
    passageHelp:
      "Both configurations meet the same w = h plane after the same rotation. A 2.5% margin beyond √2, plus half the family spread, leaves every endpoint empty.",
    sliceHelp:
      "Shared plane w = h, within ±2.025√2 (about 2.864); outside either solid gives an empty section.",
    spreadHelp: tiered(
      "Distance from first to last plane, 0 to 2√2.",
      "One plane ignores the spread. Up to 25 parallel planes intersect both objects under one combined work budget. They share xyz coordinates, without artificial spacing.",
    ),
    sectionDetail: tesseractSectionDetail,
    legend: "threads",
    legendItems: (c) =>
      c.mode === "section"
        ? [
            { label: "24-cell section", family: 0 },
            { label: "Selected cell's section", family: 1 },
            { label: "Dual section", family: 2 },
            { label: "Edges from the selected center, sliced", family: 3 },
          ]
        : [
            { label: "24-cell", family: 0 },
            { label: "Selected octahedral cell", family: 1 },
            { label: "Dual vertices and edges", family: 2 },
            { label: "The cell's center, a dual vertex", family: 3 },
          ],
    choices: [
      {
        key: "view",
        label: "Show",
        visible: (c) => c.mode !== "section",
        help: tiered(
          "One cell and its center, or both whole crystals.",
          "One cell draws its 12 edges, 3 diagonals, its center and the 8 dual edges to neighboring centers. The whole crystal adds every other edge of both, fainter.",
        ),
        values: [
          { value: "cell", label: "One cell and its center" },
          { value: "crystal", label: "The whole crystal" },
        ],
      },
      {
        key: "view",
        label: "Show",
        visible: (c) => c.mode === "section",
        help: tiered(
          "Selected correspondence, or both complete sections.",
          "The primal accent is the selected cell intersected by the plane. Dual accents mark intersections of edges from its corresponding dual vertex. That vertex itself need not lie in the slice.",
        ),
        values: [
          { value: "cell", label: "Selected correspondence" },
          { value: "crystal", label: "Both complete sections" },
        ],
      },
    ],
    selection: {
      label: "Selected cell",
      help: (c) =>
        tiered(
          "Which of the 24 octahedral cells is selected, from 1 to 24.",
          c.mode === "section"
            ? "Press [ or ] on the drawing to step. Its facet and intersections of edges from its corresponding dual vertex are accented; either can be absent at this plane."
            : "Tap a cell's center, a dual vertex, to select it, or press [ or ] on the drawing. Tapping again where centers coincide steps through them. Distinct cells can coincide in a particular view; the field and center readouts tell them apart.",
        ),
      visible: () => true,
      count: () => 24,
      get: (c) => c.cell24!.selected,
      set: (c, index) => ({ ...c, cell24: { ...c.cell24!, selected: index } }),
      itemOf: cellOf,
      cycleCoincident: true,
      instructions: (c) =>
        c.mode === "section"
          ? " [ and ] step the selected cell."
          : " Tap a cell center to select it; [ and ] step the selected cell.",
    },
    layerOptions: (c) => [
      { key: "edges", label: "24-cell" },
      { key: "guides", label: "Dual 24-cell" },
      ...(c.mode === "section" && c.count === 1
        ? [{ key: "faces" as const, label: "Translucent section faces" }]
        : []),
    ],
    viewingHelp: (c) =>
      c.mode === "section"
        ? "Shared plane w = h · [ and ] select a cell · drag to orbit · shift-drag or two fingers to pan · scroll or pinch to zoom"
        : `${c.mode === "perspective" ? "Perspective" : "Orthographic"} · tap a center to select its cell · [ and ] step · drag to orbit · shift-drag or two fingers to pan · scroll or pinch to zoom`,
    viewingLabel: () =>
      "Interactive 24-cell and its dual. Drag to orbit; shift-drag or two fingers to pan; scroll or pinch to zoom.",
    readouts: (r) => {
      const p = r.polytope;
      if (!p) return [];
      return [
        ...(p.sections
          ? p.sections.flatMap((s, i) => [
              {
                label: `${s.object === "primal" ? "24-cell" : "Dual"}${p.sections!.length > 2 ? ` ${Math.floor(i / 2) + 1}` : ""}`,
                value:
                  s.dimension < 0
                    ? "Empty"
                    : ["Point", "Segment", "Polygon", "Solid"][s.dimension],
              },
              {
                label: `${s.object === "primal" ? "24-cell" : "Dual"}${p.sections!.length > 2 ? ` ${Math.floor(i / 2) + 1}` : ""} V/E/F`,
                value: `${s.points.length}/${s.edges.length}/${s.facets.length}`,
              },
            ])
          : []),
        { label: "Selected cell", value: `${p.selected + 1} of 24` },
        ...p.dual.source[p.selected].map((n, i) => ({
          label: `Center ${"xyzw"[i]}`,
          value: rational(n),
        })),
        ...(!p.sections
          ? [
              {
                label: "Shortest shadow edge",
                value: formatNumber(p.shadowEdges[0]),
              },
              {
                label: "Longest shadow edge",
                value: formatNumber(p.shadowEdges[1]),
              },
              { label: "Cell edges in 4D", value: "√2 ≈ 1.414" },
            ]
          : []),
      ];
    },
    diagnostics: (r) =>
      r.polytope?.sections
        ? `${r.polytope.sections.length / 2} shared ${r.polytope.sections.length === 2 ? "plane" : "planes"} through the 24-cell and its dual. Selected cell ${r.polytope.selected + 1} of 24.`
        : r.polytope
          ? `Cell ${r.polytope.selected + 1} of 24 and its center, a vertex of the dual${r.polytope.view === "crystal" ? ", in both whole crystals" : ""}.`
          : "",
    colorNote: (c) =>
      c.mode === "section"
        ? "Inks distinguish both sections and the selected correspondence; multiple slices overlay their real coordinates. Sections of a polar pair need not be 3D polar duals."
        : `Inks mark roles, not coordinate directions. The cell's three dashed diagonals cross at its center in every shadow${c.mode === "perspective" ? ", though perspective moves it off their midpoints" : ""}. ${c.cell24!.view === "crystal" ? "The rest of both crystals is drawn fainter. " : ""}Coinciding shadows of distinct vertices are not merged.`,
    explanation: (c) =>
      c.mode === "section"
        ? [
            "A crystal meeting its own dual",
            "One plane passes through both rotated crystals. Each octahedral cell contributes its actual intersection; a whole cell lying in the plane is a solid region. The selected primal cell's section shares an accent with the crossings of edges leaving its corresponding dual vertex. Those crossings can disappear as the plane moves. At the unrotated center the primal is a cuboctahedron; its polar's section is a rhombic dodecahedron. General rotated sections need not be polar duals.",
            "RP ∩ {w = h},   RP° ∩ {w = h}",
          ]
        : c.mode === "perspective"
          ? [
              "Looking into the crystal",
              "An eye on the w axis, at distance d from the center, looks at both rotated crystals. Nearer cells grow and farther cells shrink, so the far side of the crystal nests inside the near side. Lines stay straight: the selected cell's three diagonals still cross at its center, the dual vertex, though no longer at their midpoints. Drawn lengths change; every edge is still √2 long in four dimensions.",
              "P(x, y, z, w) = d(x, y, z) / (d − w),   2.05 ≤ d ≤ 20",
            ]
          : [
              "A crystal and its companion",
              "The 24-cell's vertices are the permutations of (±1, ±1, 0, 0). Each of its 24 octahedral cells lies in a hyperplane d · x = 1, and these 24 vectors d, ±eᵢ and (±½, ±½, ±½, ±½), are the vertices of its polar dual. So every dual vertex is the center of one cell, where the cell's three diagonals cross. Dual edges join the centers of cells that share a triangle. The dual is the same shape, turned and scaled by 1/√2.",
              "P = { x : d · x ≤ 1 for every dual vertex d },   cell d = P ∩ { d · x = 1 }",
            ],
    title: () => "Tangent Garden — the 24-cell and its dual",
    limitations:
      "exact-incidence orthogonal and perspective shadows and shared-plane sections; transparent linework; projected crossings are not incidences; perspective keeps lines straight but not lengths or midpoints; sections are not generally polar duals",
    defaults: () => ({
      ...structuredClone(defaultConfig),
      object: "cell24",
      mode: "orthographic",
      angles: [0.3, 0.2, 0.1, 0.7, 0.5, 0.3],
      spread: 2.4,
      cell24: { selected: 0, view: "cell" },
    }),
    enterMode: pairEnterMode(2 * Math.SQRT2, 2.025 * Math.SQRT2, 2.4),
    motion: "double",
  },
  cell16: {
    atlas: {
      pairs: [rotationPair, eyePair],
      samples: { 3: 64, 5: 32 },
      points: () => 4096,
    },
    name: "Tesseract and its dual",
    noun: "tesseract and 16-cell",
    about:
      "Unlike the 24-cell, the tesseract's dual is a different shape: the 16-cell, with one corner at the center of each of the tesseract's eight cubes, joined wherever two cubes share a square. Its own sixteen cells are tetrahedra, one for each corner of the tesseract.",
    controls: "polytope",
    parameterKey: "cell16",
    physical: {
      configurations: { primal: "tesseract", dual: "16-cell" },
      framework: ["cell", "primal", "dual", "both"],
    },
    choicesFirst: true,
    sectionMotion: {
      value: "crystal",
      label: "A tesseract meeting its dual",
      loops: true,
      help: tiered(
        "Pass one plane through both, alternating their emphasis.",
        "The selected cube's section and crossings of its center's edges stay accented. Source scale, rotation and camera stay fixed. Ends are empty; repeating joins them without a cut in the geometry.",
      ),
    },
    modes: ["orthographic", "perspective", "section"],
    rotations: true,
    viewLabel: "View of the tesseract and 16-cell",
    selectorNote:
      "16 vertices · 32 edges · 24 squares · 8 cubes; the 16-cell 8 · 24 · 32 triangles · 16 tetrahedra",
    constructionNumber: "03",
    radiusFields: [],
    distanceHelp: tiered(
      "From 2.05 to 20; the eye stays outside the sphere of radius 2 holding both.",
      "A nearer eye enlarges the near side more. The drawing frames radius 2d/√(d² − 4), which depends on d alone, so rotation never rescales it.",
    ),
    support: () => 2,
    familyPassage: true,
    passageHelp:
      "Both meet the same w = h plane after the same rotation. A 2.5% margin beyond the tesseract's circumradius 2, plus half the family spread, leaves every endpoint empty.",
    sliceHelp:
      "Shared plane w = h, within ±4.05; outside either solid gives an empty section.",
    spreadHelp: tiered(
      "Distance from first to last plane, 0 to 4.",
      "One plane ignores the spread. Up to 25 parallel planes intersect both objects under one combined work budget. They share xyz coordinates, without artificial spacing.",
    ),
    sectionDetail: tesseractSectionDetail,
    legend: "threads",
    legendItems: (c) =>
      c.mode === "section"
        ? [
            { label: "Tesseract section", family: 0 },
            { label: "Selected cube's section", family: 1 },
            { label: "16-cell section", family: 2 },
            { label: "Edges from the selected center, sliced", family: 3 },
          ]
        : [
            { label: "Tesseract", family: 0 },
            { label: "Selected cube", family: 1 },
            { label: "16-cell vertices and edges", family: 2 },
            { label: "The cube's center, a 16-cell vertex", family: 3 },
          ],
    choices: [
      {
        key: "view",
        label: "Show",
        visible: (c) => c.mode !== "section",
        help: tiered(
          "One cube and its center, or both whole polytopes.",
          "One cube draws its 12 edges, its 4 diagonals, its center and the 16-cell's edges to the centers of the six cubes beside it. Both whole adds every other edge of each, fainter.",
        ),
        values: [
          { value: "cell", label: "One cube and its center" },
          { value: "crystal", label: "Both whole polytopes" },
        ],
      },
      {
        key: "view",
        label: "Show",
        visible: (c) => c.mode === "section",
        help: tiered(
          "Selected correspondence, or both complete sections.",
          "The tesseract's accent is the selected cube intersected by the plane. The 16-cell's accents mark intersections of edges from that cube's center, a 16-cell vertex, which itself need not lie in the slice.",
        ),
        values: [
          { value: "cell", label: "Selected correspondence" },
          { value: "crystal", label: "Both complete sections" },
        ],
      },
    ],
    selection: {
      label: "Selected cube",
      help: (c) =>
        tiered(
          "Which of the tesseract's 8 cubes is selected, from 1 to 8.",
          c.mode === "section"
            ? "Press [ or ] on the drawing to step. Its section and intersections of edges from its center, a 16-cell vertex, are accented; either can be absent at this plane."
            : "Tap a cube's center, a 16-cell vertex, to select it, or press [ or ] on the drawing. Tapping again where centers coincide steps through them; the field and center readouts tell them apart.",
        ),
      visible: () => true,
      count: () => 8,
      get: (c) => c.cell16!.selected,
      set: (c, index) => ({ ...c, cell16: { ...c.cell16!, selected: index } }),
      itemOf: cellOf,
      cycleCoincident: true,
      instructions: (c) =>
        c.mode === "section"
          ? " [ and ] step the selected cube."
          : " Tap a cube center to select it; [ and ] step the selected cube.",
    },
    layerOptions: (c) => [
      { key: "edges", label: "Tesseract" },
      { key: "guides", label: "16-cell" },
      ...(c.mode === "section" && c.count === 1
        ? [{ key: "faces" as const, label: "Translucent section faces" }]
        : []),
    ],
    viewingHelp: (c) =>
      c.mode === "section"
        ? "Shared plane w = h · [ and ] select a cube · drag to orbit · shift-drag or two fingers to pan · scroll or pinch to zoom"
        : `${c.mode === "perspective" ? "Perspective" : "Orthographic"} · tap a center to select its cube · [ and ] step · drag to orbit · shift-drag or two fingers to pan · scroll or pinch to zoom`,
    viewingLabel: () =>
      "Interactive tesseract and its dual 16-cell. Drag to orbit; shift-drag or two fingers to pan; scroll or pinch to zoom.",
    readouts: (r) => {
      const p = r.polytope;
      if (!p) return [];
      return [
        ...(p.sections
          ? p.sections.flatMap((s, i) => {
              const name = `${s.object === "primal" ? "Tesseract" : "16-cell"}${p.sections!.length > 2 ? ` ${Math.floor(i / 2) + 1}` : ""}`;
              return [
                {
                  label: name,
                  value:
                    s.dimension < 0
                      ? "Empty"
                      : ["Point", "Segment", "Polygon", "Solid"][s.dimension],
                },
                {
                  label: `${name} V/E/F`,
                  value: `${s.points.length}/${s.edges.length}/${s.facets.length}`,
                },
              ];
            })
          : []),
        { label: "Selected cube", value: `${p.selected + 1} of 8` },
        ...p.dual.source[p.selected].map((n, i) => ({
          label: `Center ${"xyzw"[i]}`,
          value: rational(n),
        })),
        ...(!p.sections
          ? [
              {
                label: "Shortest shadow edge",
                value: formatNumber(p.shadowEdges[0]),
              },
              {
                label: "Longest shadow edge",
                value: formatNumber(p.shadowEdges[1]),
              },
              { label: "Cube edges in 4D", value: "2" },
            ]
          : []),
      ];
    },
    diagnostics: (r) =>
      r.polytope?.sections
        ? `${r.polytope.sections.length / 2} shared ${r.polytope.sections.length === 2 ? "plane" : "planes"} through the tesseract and its 16-cell. Selected cube ${r.polytope.selected + 1} of 8.`
        : r.polytope
          ? `Cube ${r.polytope.selected + 1} of 8 and its center, a vertex of the 16-cell${r.polytope.view === "crystal" ? ", in both whole polytopes" : ""}.`
          : "",
    colorNote: (c) =>
      c.mode === "section"
        ? "Inks distinguish both sections and the selected correspondence; multiple slices overlay their real coordinates. The section of a dual is generally not the dual of the section."
        : `Inks mark roles, not coordinate directions. The cube's four dashed diagonals cross at its center in every shadow${c.mode === "perspective" ? ", though perspective moves it off their midpoints" : ""}. ${c.cell16!.view === "crystal" ? "The rest of both polytopes is drawn fainter. " : ""}Coinciding shadows of distinct vertices are not merged.`,
    explanation: (c) =>
      c.mode === "section"
        ? [
            "A tesseract meeting its dual",
            "One plane passes through both rotated polytopes. Each cube and tetrahedron contributes its actual intersection; a whole cube lying in the plane is a solid region. Unrotated, the central plane cuts a cube and an octahedron, which are 3D duals. Move the plane and the cube stays while the octahedron shrinks: the section of the dual is not the dual of the section.",
            "RC ∩ {w = h},   RC° ∩ {w = h}",
          ]
        : c.mode === "perspective"
          ? [
              "Looking into the tesseract",
              "An eye on the w axis, at distance d from the center, looks at both rotated polytopes: the familiar cube within a cube, threaded by the 16-cell joining the cubes' centers. Lines stay straight: the selected cube's four diagonals still cross at its center, a 16-cell vertex, though no longer at their midpoints. Every tesseract edge is still 2 long in four dimensions.",
              "P(x, y, z, w) = d(x, y, z) / (d − w),   2.05 ≤ d ≤ 20",
            ]
          : [
              "Eight cubes, eight centers",
              "The tesseract [−1, 1]⁴ is bounded by eight cubes, each in a hyperplane u · x = 1 for one of the eight vectors u = ±eᵢ. These are the vertices of its polar dual, the 16-cell, so every 16-cell vertex is the center of one cube, where its four diagonals cross. 16-cell edges join the centers of cubes that share a square.",
              "C = { x : u · x ≤ 1 for every 16-cell vertex u },   cube u = C ∩ { u · x = 1 }",
            ],
    title: () => "Tangent Garden — the tesseract and its dual 16-cell",
    limitations:
      "exact-incidence orthogonal and perspective shadows and shared-plane sections; transparent linework; projected crossings are not incidences; perspective keeps lines straight but not lengths or midpoints; sections are not generally polar duals; only a cube's center is a vertex of the dual",
    defaults: () => ({
      ...structuredClone(defaultConfig),
      object: "cell16",
      mode: "orthographic",
      angles: [0.3, 0.2, 0.1, 0.7, 0.5, 0.3],
      spread: 3.4,
      cell16: { selected: 0, view: "cell" },
    }),
    enterMode: pairEnterMode(4, 4.05, 3.4),
    motion: "double",
  },
  root: {
    atlas: {
      pairs: [rotationPair],
      samples: { 3: 256, 5: 128 },
      planned: true,
    },
    name: "Root journey",
    noun: "root journey",
    about:
      "Not a solid but a journey. A point circles a loop, around zero or past it, and its square root, or a higher root, follows smoothly. Around zero an n-th root needs n circuits to come home; past it, one suffices. The pair of numbers, four coordinates in all, traces a closed curve in four dimensions.",
    controls: "root",
    playbackEngines: 1,
    parameterKey: "root",
    modes: ["paired"],
    modeLabels: { paired: "Source, value and lift" },
    viewAbout: {
      paired:
        "Three linked pictures: the point z circling its loop, its root w, and the pair (z, w) as one path in four dimensions, turned and with its fourth coordinate dropped. That path shows how many circuits are needed.",
    },
    // The 4D curve is the result; its companion is one flat diagram that
    // holds the z and w planes side by side.
    pairedModes: ["orthographic", "diagram"],
    panelLabels: {
      diagram: "Source z · value w",
      orthographic: "The path in 4D",
    },
    companionFirst: true,
    pairedLabel: "Source and value planes and the lifted 4D path",
    pairedEyebrow: "THREE LINKED VIEWS",
    flat: (c) => c.mode === "diagram",
    rotations: true,
    viewLabel: "View operation",
    selectorNote:
      "Flat z and w planes · the 4D path turned, then its fourth coordinate dropped",
    constructionNumber: "03",
    radiusFields: [],
    // |q|² = |z|² + |z|^{2/n} ≤ R² + R^{2/n}, with R = max |z| = r(1 + k).
    support: (c) => {
      const big = rootReach(c);
      const n = rootDegree(c);
      return Math.sqrt(big * big + (n === 2 ? big : big ** (2 / n)));
    },
    familyPassage: false,
    passageHelp: "",
    sliceHelp: "",
    spreadHelp: "",
    sectionDetail: () => "",
    legend: "threads",
    legendItems: (c) => {
      const n = rootDegree(c);
      if (n !== 2)
        return [
          ...Array.from({ length: n }, (_, i) => ({
            label: `Circuit ${i + 1}`,
            family: 0,
            roles: ["circuit", "trace"] as Result["paths"][number]["role"][],
            ink: i,
          })),
          {
            label: rootPath(c)
              ? "Axes, branch point, principal cut and any unvisited roots' loops (dashed)"
              : rootMisses(c)
                ? "Axes, branch point, principal cut and the other roots' loops (dashed)"
                : "Axes, branch point and principal cut",
            family: 3,
          },
        ];
      return [
        { label: "First circuit, 0 ≤ t ≤ 2π", family: 0 },
        { label: "Second circuit, 2π ≤ t ≤ 4π (dashed)", family: 2 },
        {
          label: rootPath(c)
            ? "Axes, branch point, principal cut and any unvisited root's loop (dashed)"
            : rootCase(c) === "misses"
              ? "Axes, branch point, principal cut and the other root's loop (dashed)"
              : "Axes, branch point and principal cut",
          family: 3,
        },
      ];
    },
    movingLegend: () => "Moving point; the ring marks the start",
    loop: {
      after: "path",
      visible: (c) => rootPath(c) === "fourier",
      note: (c) => {
        const terms = c.root?.terms ?? [];
        return isExampleLeaf(terms)
          ? `The example leaf, ${formatCount(terms.length)} terms, until you draw a loop.`
          : `Your loop, ${formatCount(terms.length)} ${terms.length === 1 ? "term" : "terms"}.`;
      },
      terms: (c) => structuredClone(c.root?.terms ?? [...exampleLeafTerms]),
      // z = r e^{iφ}(k + s) vanishes at s = −k, whatever r and φ.
      zero: (c) => ({ x: -(c.root?.offset ?? 0), y: 0 }),
      apply: (c, terms) => ({
        ...c,
        root: {
          ...c.root!,
          path: "fourier",
          terms: terms.map(({ frequency, radius, phase }) => ({
            frequency,
            radius,
            phase,
          })),
        },
      }),
    },
    choicesFirst: true,
    choices: [
      {
        key: "path",
        label: "Source path",
        help: tiered(
          "The loop z travels: a circle, a ripple eⁱᵗ + a eⁱᵐᵗ, or a loop from Draw a loop.",
          "A path must stay at least r/20 from z = 0, proved from its formula, or is refused under Center offset, as is one too near r/20 to decide. A Fourier loop has 1 to 16 terms of frequency within ±64. A path needing over 65,536 points to draw within 0.02% of its size is refused.",
        ),
        values: [
          { value: "circle", label: "Circle" },
          { value: "ripple", label: "Ripple: eⁱᵗ + a eⁱᵐᵗ" },
          { value: "fourier", label: "Fourier loop" },
        ],
        get: (c) => rootPath(c) ?? "circle",
        // The other paths' fields stay in the study while one is chosen.
        set: (c, value) => {
          const { path: _, ...root } = c.root!;
          if (value === "ripple")
            return {
              ...c,
              root: {
                ...root,
                path: "ripple",
                ripple: root.ripple ?? 0.5,
                frequency: root.frequency ?? 3,
              },
            };
          if (value === "fourier")
            return {
              ...c,
              root: {
                ...root,
                path: "fourier",
                terms: root.terms ?? exampleLeafTerms.map((t) => ({ ...t })),
              },
            };
          return { ...c, root };
        },
      },
      {
        key: "degree",
        label: "Degree n",
        help: tiered(
          "Which root w follows: wⁿ = z, from the square root (2) to 6.",
          "The journey is n circuits, 0 ≤ t ≤ 2πn. A new degree scales Trace start and Trace end with it, so a whole journey stays whole, and keeps the initial sheet when it is one of the n roots.",
        ),
        values: [2, 3, 4, 5, 6].map((n) => ({
          value: String(n),
          label: `w${superscript(n)} = z${n === 2 ? " (square root)" : n === 3 ? " (cube root)" : ""}`,
        })),
        get: (c) => String(rootDegree(c)),
        set: (c, value) => withRootDegree(c, Number(value)),
      },
      {
        key: "sheet",
        label: "Initial sheet",
        help: (c) =>
          rootDegree(c) === 2
            ? tiered(
                "Which square root w starts on, at t = 0.",
                "+√z(0) starts on the principal root; −√z(0) on the other. Either returns after two circuits. Around a circle that misses 0, they trace different ovals.",
              )
            : tiered(
                "Which of the n roots w starts on, at t = 0; ω = e^{2πi/n}.",
                "ⁿ√z(0) is the principal root, with argument Arg z(0)/n; each power of ω turns it a further 1/n turn. Every sheet returns after n circuits. Around a circle that misses 0, each traces its own loop.",
              ),
        values: (c) => {
          const n = rootDegree(c);
          return n === 2
            ? [
                { value: "plus", label: "w(0) = +√z(0)" },
                { value: "minus", label: "w(0) = −√z(0)" },
              ]
            : Array.from({ length: n }, (_, j) => ({
                value: String(j),
                label: `w(0) = ${j ? `${omega(j)} ` : ""}${radical(n)}z(0)${j === 0 ? " (principal)" : ""}`,
              }));
        },
        get: (c) =>
          rootDegree(c) === 2
            ? rootSheet(c) === 1
              ? "minus"
              : "plus"
            : String(rootSheet(c)),
        set: (c, value) => {
          const n = rootDegree(c);
          const j = n === 2 ? (value === "minus" ? 1 : 0) : Number(value);
          return { ...c, root: withRootSheet(c.root!, n, j) };
        },
      },
    ],
    numericFields: [
      {
        key: "ripple",
        label: "Ripple a",
        help: tiered(
          "The ripple's amplitude, from 0 to 3, in radii.",
          "Above 1 the ripple can wind z about 0 more than once, or backward when m is negative.",
        ),
        visible: (c) => rootPath(c) === "ripple",
        // The worker draws an absent ripple and frequency with these same
        // values (engine.worker.ts), so a sparse link shows what it draws.
        fallback: 0.5,
      },
      {
        key: "frequency",
        label: "Frequency m",
        help: tiered(
          "Ripples per circuit, a whole number from −12 to 12.",
          "Negative m turns the ripple against the circle.",
        ),
        visible: (c) => rootPath(c) === "ripple",
        fallback: 3,
        whole: { min: -12, max: 12 },
      },
      {
        key: "radius",
        label: "Radius r",
        help: tiered(
          "The source circle's radius, from 0.25 to 4.",
          "w is drawn at one scale with z, so |w| = √|z| reads directly. The branch point z = 0 is drawn separately.",
        ),
      },
      {
        key: "offset",
        label: "Center offset",
        help: (c) =>
          rootPath(c)
            ? tiered(
                "Center's distance from 0, in radii: 0 to 3.",
                "The path must stay at least r/20 from the branch point z = 0, certified from its formula; nearer, or too near the clearance to decide, it is refused.",
              )
            : tiered(
                "Center's distance from 0, in radii: 0 to 3.",
                "Below 1 the circle encloses the branch point z = 0, and w changes sheet each circuit; above 1 it misses it, and w returns. Within 0.05 of 1 the circle passes too near the branch point and is refused.",
              ),
        fallback: 0,
      },
      {
        key: "direction",
        label: "Center direction",
        help: (c) =>
          tiered(
            "Center's angle from the positive real axis: radians, −2π to 2π.",
            `Turns the whole circle about 0, its start included; w turns by ${rootDegree(c) === 2 ? "half" : `1/${rootDegree(c)}`} as much. Only where the circle crosses the principal cut changes.`,
          ),
        fallback: 0,
      },
      {
        key: "from",
        label: "Trace start",
        help: (c) => {
          const end = 2 * rootDegree(c);
          return tiered(
            `Radians, 0 to ${end}π (${end}*pi); t where the trace begins.`,
            `A start after the end traverses in reverse. Values within rounding of 0 or ${end}π are those ends.`,
          );
        },
        endpoint: true,
      },
      {
        key: "to",
        label: "Trace end",
        help: (c) => {
          const end = 2 * rootDegree(c);
          return tiered(
            `Radians, 0 to ${end}π (${end}*pi); t where the trace ends.`,
            `Only a whole ${end}π journey returns every view, so only it can loop.`,
          );
        },
        endpoint: true,
      },
    ],
    motionEndpointsLabel: "Journey endpoints",
    countFields: () => [
      { key: "samples", label: "Path intervals", min: 64, max: 4096 },
    ],
    countNote: (c) =>
      rootPath(c)
        ? `Intervals divide 0 ≤ t ≤ ${2 * rootDegree(c)}π, split further near the branch point and where the path curves, so every view is drawn within 0.02% of its scale.`
        : rootDegree(c) === 2
          ? "Intervals divide 0 ≤ t ≤ 4π, split further near the branch point. Exact points are added at 2π and the moving point."
          : `Intervals divide 0 ≤ t ≤ ${2 * rootDegree(c)}π, split further near the branch point. Exact points are added where circuits meet and at the moving point.`,
    layerOptions: (c) => [
      { key: "edges", label: "Circuits, trace and points" },
      {
        key: "guides",
        label: rootPath(c)
          ? "Axes, branch point, principal cut and any unvisited roots' loops"
          : !rootMisses(c)
            ? "Axes, branch point and principal cut"
            : rootDegree(c) === 2
              ? "Axes, branch point, principal cut and the other root's loop"
              : "Axes, branch point, principal cut and the other roots' loops",
      },
    ],
    animationFramingHelp: () =>
      "All views share one parameter. Orbit the 4D view, or pan and zoom the planes, before playback; animation holds both.",
    viewingHelp: () =>
      "1: z and w planes · drag to pan · 2: 4D path · drag to orbit · shift-drag to pan · each view zooms independently",
    // A summary that stays the same through the motion; the circuit is
    // among the readouts.
    diagnostics: (r) => {
      if (!r.root) return "";
      const n = r.root.degree ?? 2;
      if (r.root.path)
        return `${circuitWords[n]} circuits of z, ${formatCount(r.root.intervals)} intervals over 0 ≤ t ≤ ${2 * n}π, ${formatCount(r.root.refined)} after refinement, drawn within ${formatNumber(r.root.tolerance ?? 0, 2)}. The bright trace is the last circuit behind the moving point.`;
      return `${circuitWords[n]} circuits of z, ${formatCount(r.root.intervals)} intervals over 0 ≤ t ≤ ${2 * n}π${r.root.refined > r.root.intervals ? `, ${formatCount(r.root.refined)} after refinement near the branch point` : ""}. The bright trace is the last circuit behind the moving point.`;
    },
    readouts: (r) => {
      const d = r.root;
      if (!d) return [];
      const degree = d.degree ?? 2;
      // z and w move within the norm bound: live columns, and an axis
      // crossed at a quarter turn reads zero.
      const n = (x: number) =>
        liveReadout(withoutResidue(x, d.normBound), [
          -d.normBound,
          d.normBound,
        ]);
      return [
        {
          label: "Parameter t",
          value: liveReadout(d.parameter, [0, 2 * degree * Math.PI]),
        },
        {
          label: "Turns of z",
          value: liveReadout(d.parameter / (2 * Math.PI), [0, degree]),
        },
        { label: "Circuit", value: `${d.circuit} of ${degree}` },
        {
          label: "Winding about 0",
          value: d.path
            ? d.winding === 0
              ? "0: w returns each circuit"
              : // ω^W, with a raised minus sign backward: as short
                // as the forward readout, so it fits its column.
                `${d.winding < 0 ? "−" : ""}${Math.abs(d.winding)}: w turns by ω${d.winding < 0 ? "⁻" : ""}${d.winding === 1 ? "" : superscript(Math.abs(d.winding))} each circuit`
            : d.winding === 1
              ? degree === 2
                ? "1: w changes sheet each circuit"
                : "1: w moves to the next root"
              : "0: w returns each circuit",
        },
        ...(d.path
          ? [
              {
                label: "w home after",
                value: `${d.period} ${d.period === 1 ? "circuit" : "circuits"}`,
              },
            ]
          : []),
        { label: "Re z", value: n(d.z[0]) },
        { label: "Im z", value: n(d.z[1]) },
        { label: "Re w", value: n(d.w[0]) },
        { label: "Im w", value: n(d.w[1]) },
        {
          label: "w as a root of z",
          value:
            degree === 2
              ? d.principal > 0
                ? "+√z (principal)"
                : "−√z"
              : d.index
                ? `${omega(d.index)} ${radical(degree)}z`
                : `${radical(degree)}z (principal)`,
        },
        ...(d.path
          ? [
              {
                label: "Closest |z|",
                value: `${formatNumber(d.closest)}, certified ≥ ${formatNumber(d.closestBound ?? 0)}`,
              },
            ]
          : [{ label: "Closest |z|", value: formatNumber(d.closest) }]),
        // A rounding-sized bound: two figures say all it means.
        {
          label: `Largest |w${superscript(degree)} − z|`,
          value: formatNumber(d.residual, 2),
        },
        // Constant on the origin circle; otherwise it moves with the point.
        {
          label: "Norm |(z, w)|",
          value:
            d.offset === 0
              ? formatNumber(d.normBound)
              : liveReadout(d.norm, [0, d.normBound]),
        },
      ];
    },
    colorNote: (c) =>
      rootPath(c)
        ? rootDegree(c) === 2
          ? "Each circuit has one ink in all three views; the second is dashed. Where w returns each circuit the second retraces the first. The bright trace is the last circuit behind the moving point."
          : "Each circuit has its own ink in all three views. In the z plane they coincide; in the w plane and the 4D view each carries w on by ω^W, and circuits that bring w home retrace the first. The bright trace is the last circuit behind the moving point."
        : rootCase(c) === "cycle"
          ? "Each circuit has its own ink in all three views. In the z plane they coincide; in the w plane and the 4D view each carries w on to the next root, and together they close one loop. The bright trace is the last circuit behind the moving point."
          : rootCase(c) === "fixed"
            ? "Each circuit has its own ink in all three views. Around a circle that misses 0 every circuit retraces the first in every view. The bright trace is the last circuit behind the moving point."
            : rootCase(c) === "misses"
              ? "Each circuit has one ink in all three views; the second is dashed. Around a circle that misses 0 the second retraces the first in every view. The bright trace is the last circuit behind the moving point."
              : "Each circuit has one ink in all three views; the second is dashed. In the z plane they coincide; w and the 4D view separate them. The bright trace is the last circuit behind the moving point.",
    explanation: (c) =>
      rootPath(c) ? pathExplanation(c) : rootExplanations[rootCase(c)],
    title: (c) =>
      `Tangent Garden — ${(rootPath(c) ? pathExplanation(c) : rootExplanations[rootCase(c)])[0]}`,
    limitations:
      "one source loop, a circle, a ripple or a Fourier loop of 1 to 16 terms: radius 0.25 to 4, center offset 0 to 3 radii; a circle at least 0.05 radii from 1, any other loop certified at least r/20 from z = 0; roots of degree 2 to 6; at most 4,096 parameter intervals over the journey, refined near the branch point, and another loop refined to 0.02% of its size within 65,536 points; orthogonal projection after a declared 4D rotation; one branch point, no surface continuation",
    defaults: () => ({
      ...structuredClone(defaultConfig),
      object: "root",
      mode: "paired",
      samples: 1024,
      angles: [0, 0, -1, 0, 0, 0.6],
      root: { radius: 1.6, sheet: "plus", from: 0, to: 4 * Math.PI },
    }),
    motion: "trace",
    motionChoices: (c) => [
      {
        value: "trace",
        label: "Follow the root",
        help: tiered(
          "Moves t from Trace start to Trace end, carrying z, w and the 4D point.",
          `The trace is the last circuit behind the point. After one circuit z returns, and w only if the circle misses 0; a whole ${2 * rootDegree(c)}π journey returns every view, so it can loop.`,
        ),
        loops: true,
      },
    ],
    phrase: () => ["root.t", "root.radius", ...phraseRotations],
  },
  quaternion: {
    name: "Quaternion Julia set",
    noun: "quaternion Julia set",
    about:
      "Quaternions extend the complex numbers to four real coordinates. Squaring a point and adding c, again and again, sorts space into points whose iterates fly away and points whose iterates stay near: those that stay make a four-dimensional Julia set. We see it one flat three-dimensional slice at a time.",
    modes: ["section"],
    modeLabels: { section: "Three-dimensional slice" },
    viewAbout: {
      section:
        "One flat three-dimensional slice of four-dimensional space: the drawn x, y and z, at offset h along the fourth direction after the turns above.",
    },
    rotations: true,
    controls: "quaternion",
    // Each engine holds its own grid: about 20 MiB of WebAssembly at 64
    // cells a side, 73 MiB at 128 and 414 MiB at 256 (docs/mathematics.md,
    // quaternion limits), so larger grids play on fewer.
    playbackLanes: (c) => {
      const cells = c.quaternion?.cells ?? 64;
      return cells <= 64 ? 6 : cells <= 128 ? 2 : 1;
    },
    singleSlice: true,
    imageFormats: ["png"],
    parameterKey: "quaternion",
    numericFields: [
      ...(["1", "i", "j", "k"] as const).map((part, index) => ({
        key: "c" as const,
        index,
        part,
        label: `c, ${part} part`,
        group: "Parameter c",
        help: tiered(
          "One part of c; |c| must be at most 4.",
          "Turning c's imaginary part about an axis turns the set with it, so a c in the plane of 1 and i shows every shape up to a turn.",
        ),
      })),
      {
        key: "window",
        label: "Window half-width",
        help: tiered(
          "The drawn box [−w, w]³, from 0.01 to 8.",
          "The shell is cut where it meets the box's faces: those edges are the drawing's, not the set's.",
        ),
      },
      {
        key: "level",
        label: "Shell level N",
        help: tiered(
          "The escape count drawn, from 1 to the cap less 3.",
          "The shell is where the smoothed escape count reaches N. A larger N lies closer to the filled Julia set, with finer detail and more iterations per sample.",
        ),
      },
      {
        key: "cells",
        label: "Grid cells per side",
        whole: quaternionLimits.cells,
        help: tiered(
          "An even count, 4 to 256; the work grows with its cube.",
          "Playback and movies compute every frame at this grid.",
        ),
      },
      {
        key: "cap",
        label: "Iterations per sample",
        whole: quaternionLimits.cap,
        help: tiered(
          "From 4 to 2,048; samples still undecided lie inside the shell.",
          "Only the inside's classification needs more than N + 3 iterations, so playback and movies use that many. Samples and vertices share 1,000,000,000 attempts: past them, samples are left pending, the shell open beside them, and vertices lie between grid points.",
        ),
      },
      {
        key: "sections",
        label: "Sections",
        whole: quaternionLimits.sections,
        help: "Shell contours on planes z = constant, from 0 to 25.",
      },
      {
        key: "orbit",
        label: "Circle radius",
        endpoint: true,
        help: tiered(
          "The radius of the circle c travels round, from 0 to 1.",
          "The circle passes through c, in the plane of 1 and c's imaginary direction (i for a real c), so a complex c stays complex. Every point on it must keep |c| ≤ 4: playback and movies stop with an error at a frame past it.",
        ),
      },
    ],
    motionEndpointsLabel: "c's circle",
    sample: (q, motion, p) => {
      const j = q.quaternion!;
      // A whole turn and the circle end where they begin: the end is
      // sampled as the start, exactly, so a loop closes.
      const whole = p >= 1 ? 0 : p;
      if (motion === "xw" || motion === "yw")
        q.angles[motion === "xw" ? 3 : 4] += 2 * Math.PI * whole;
      else if (motion === "orbit") j.c = orbitAt(j, whole);
      else if (motion === "slice") j.passage = p;
      j.cap = frameCap(j);
      return q;
    },
    motionChoices: [
      {
        value: "xw",
        label: "Turn in xw",
        help: tiered(
          "Turns the slice one revolution in the xw plane; the 3D camera stays.",
          "Frames sample N + 3 iterations, which draws the same shell as the cap.",
        ),
        loops: true,
      },
      {
        value: "yw",
        label: "Turn in yw",
        help: tiered(
          "Turns the slice one revolution in the yw plane; the 3D camera stays.",
          "Frames sample N + 3 iterations, which draws the same shell as the cap.",
        ),
        loops: true,
      },
      {
        value: "slice",
        label: "Slice passage",
        help: tiered(
          "Moves h through the shell's whole reach, empty at both ends.",
          "The engine finds the reach E, the shell's extent along the slice's normal, with a margin of two cells of its own search grid. The readouts show it.",
        ),
        loops: true,
      },
      {
        value: "orbit",
        label: "Carry c round a circle",
        help: tiered(
          "Carries c once round a small circle and back to its start.",
          "Set its radius under c's circle.",
        ),
        loops: true,
      },
    ],
    viewLabel: "View operation",
    selectorNote: "One flat 3D slice of a 4D set · ordinary 3D orbit",
    constructionNumber: "03",
    radiusFields: [],
    // The passage's reach is the engine's (engine4/quaternion Reach).
    support: () => 0,
    familyPassage: false,
    passageHelp: "",
    sliceHelp: tiered(
      "The slice's offset h along the fourth direction, from −8 to 8.",
      "The slice is w = h after the turns above; past the shell's reach it is empty.",
    ),
    spreadHelp: "",
    legend: "directions",
    legendItems: [
      {
        label: "Shell ν = N",
        family: 0,
        swatch: "surface",
        shown: (r, layers) =>
          !!layers.faces && !!r.quaternion?.spatial.implicit?.triangles.length,
      },
      {
        label: "Sections",
        family: 0,
        swatch: "thread",
        shown: (r, layers) =>
          layers.edges &&
          !!r.quaternion?.spatial.implicit?.sections.some(
            (s) => s.paths.length,
          ),
      },
    ],
    layerOptions: () => [
      { key: "faces", label: "Shaded shell" },
      { key: "edges", label: "Sections" },
    ],
    viewingLabel: () =>
      "Interactive quaternion Julia slice. Drag to orbit; shift-drag or two fingers to pan; scroll or pinch to zoom. Arrow keys orbit, shift-arrows pan, plus and minus zoom, Home resets.",
    readouts: (r) => quaternionReadouts(r),
    sectionDetail: () => "",
    diagnostics: (r) => quaternionDiagnostics(r),
    explanation: () => [
      "A slice of a quaternion Julia set",
      "Quaternions q = q₀ + q₁i + q₂j + q₃k multiply with i² = j² = k² = ijk = −1, so q ↦ q² + c runs in four real dimensions. A flat 3D slice is sampled on a grid, and each sample's orbit is followed until it provably escapes, enters a verified trap, or reaches the cap. The shell is where the smoothed escape count reaches N; the slice of the filled Julia set lies inside it. Where the slice holds the plane of 1 and c's imaginary direction, it meets the complex Julia set.",
      "f(q) = q² + c,   ν = m − log₂(ln|qₘ| / ln 1024),   shell ν = N",
    ],
    colorNote: () =>
      "The shell is shaded by its normal, and sections lie on planes z = constant. Its edges at the box's faces are the drawing's; edges beside samples left pending are left open.",
    title: () => "Tangent Garden — quaternion Julia slice",
    limitations:
      "one sampled 3D slice; the shell is an equipotential near the filled Julia set, not its boundary; no distance estimate",
    defaults: () => ({
      ...structuredClone(defaultConfig),
      object: "quaternion",
      mode: "section",
      quaternion: {
        c: [-0.2, 0.6, 0, 0],
        window: 1.6,
        cells: 64,
        cap: 256,
        level: 12,
        sections: 7,
        orbit: 0.08,
      },
    }),
    motion: "xw",
  },
};

// A quaternion slice's readouts: where the slice is, what its samples
// were found to be, and what the shell cost.
function quaternionReadouts(r: Result): { label: string; value: string }[] {
  const q = r.quaternion;
  if (!q) return [];
  const s = q.slice,
    n = s.counts,
    c = s.request.c;
  const parts = c
    .map((x, k) => [x, ["", "i", "j", "k"][k]] as const)
    .filter(([x], k) => k === 0 || x !== 0);
  return [
    {
      label: "c",
      value: parts
        .map(([x, unit], k) =>
          k === 0
            ? `${formatNumber(x)}${unit}`
            : `${x < 0 ? " − " : " + "}${formatNumber(Math.abs(x))}${unit}`,
        )
        .join(""),
    },
    { label: "Slice offset h", value: formatNumber(s.request.slice) },
    ...(s.extent
      ? [
          {
            label: "Passage reach E",
            value: `${formatNumber(s.extent.reach)}${s.extent.clipped ? " (shell beyond the largest window)" : ""}`,
          },
        ]
      : []),
    { label: "Escaped", value: formatCount(n.escaped) },
    { label: "Inside", value: formatCount(n.interior) },
    { label: "Undecided", value: formatCount(n.undecided + n.precision) },
    ...(n.pending ? [{ label: "Pending", value: formatCount(n.pending) }] : []),
    ...(n.unsolved
      ? [{ label: "Vertices interpolated", value: formatCount(n.unsolved) }]
      : []),
    {
      label: "Trap",
      value: s.trap ? `period ${formatCount(s.trap.period)}` : "none",
    },
    {
      label: "Triangles",
      value: formatCount((q.spatial.implicit?.triangles.length ?? 0) / 3),
    },
    { label: "Attempts", value: formatCount(n.attempts + n.solving) },
  ];
}

// The slice's state in a short sentence.
function quaternionDiagnostics(r: Result): string {
  const q = r.quaternion;
  if (!q) return "";
  const pieces = q.spatial.implicit?.components ?? [];
  if (q.slice.stopped)
    return `Stopped at ${formatCount(quaternionLimits.budget)} attempts: ${formatCount(q.slice.counts.pending)} samples pending, the shell open beside them.`;
  if (!pieces.length) return "This slice misses the shell.";
  if (q.slice.counts.unsolved)
    return `The attempts ran out placing the shell: ${formatCount(q.slice.counts.unsolved)} vertices lie between grid points, not on the equipotential.`;
  const closed = pieces.filter((p) => p.closed).length;
  return `${formatCount(pieces.length)} ${pieces.length === 1 ? "piece" : "pieces"} of shell, ${closed === pieces.length ? (pieces.length === 1 ? "closed" : "all closed") : `${formatCount(closed)} closed`}.`;
}
