import { tesseractPresets } from "../tesseract/presets";
import { spatialPathSource, weavePathSource } from "../paths/model";
import { fourSource } from "../tesseract/four-print";
import { studySurface } from "../surfaces/model";
import {
  fingerprint,
  slug,
  type Example,
  type ThumbnailSource,
} from "../ExampleGallery";
import { presets } from "../presets";
import { loomPresets, maps, presetDefinition } from "../loom/model";
import { gardenPresets } from "../garden/model";
import { receivesLight, reliefFormats } from "../relief/formats";
import { reliefPresets } from "../relief/examples";
import { lacePresets } from "../lace/model";
import { shortenPresets } from "../shorten/model";
import { threeBodyPresets } from "../threebody/model";
import { mengerPresets } from "../recursive-solid/model";
import { oloidPresets } from "../oloid/model";
import { escapePresets } from "../escape/study";
import { newtonPresets } from "../newton/study";
import { recursivePresets } from "../recursive/model";
import { spacePresets } from "../threebody/space-model";
import { spatialPresets } from "../spatial/presets";
import { defaultSight, isPlain } from "../spatial/sight";
import { composes } from "../spatial/types";
import type { Config } from "../types";
import manifest from "./thumbnails.json";

// Thumbnails are drawn from the built site by scripts/build-thumbnails.mjs
// (`make thumbnails`), which records each preset's fingerprint here. A preset
// edited since shows no picture rather than an outdated one, and
// tests/gallery.spec.ts fails until they are drawn again.
const recorded: Record<"2d" | "3d", Record<string, string>> = manifest;
const svgs = import.meta.glob<string>("./2d/*.svg", {
  query: "?raw",
  import: "default",
});
// Drawings over the 3D study that are SVG, such as three bodies in space.
const spatialSvgs = import.meta.glob<string>("./3d/*.svg", {
  query: "?raw",
  import: "default",
});
const images = import.meta.glob<string>("./3d/*.webp", {
  query: "?url",
  import: "default",
  eager: true,
});

const planarFamily = (config: Config) => {
  if (config.curve.format === "implicit") return "Implicit curves";
  if (config.curve.format === "attractor") return "Iterated maps";
  switch (config.kind) {
    case "evolute":
    case "involute":
      return "Evolutes & involutes";
    case "catacaustic":
    case "diacaustic":
      return "Caustics";
    case "pedal":
    case "contrapedal":
    case "orthotomic":
      return "Pedals";
    case "offset":
      return "Offsets";
    case "rolling":
      return "Rolling";
    case "envelope":
      return "Envelopes";
    case "inversion":
      return "Inversion";
  }
};

export const planarExamples: Example[] = presets.map((p) => ({
  title: p.title,
  caption: p.note,
  family: planarFamily(p.config),
  keywords: `${p.config.kind} ${p.config.curve.format} ${p.config.input}${p.animation?.repeat === "loop" ? " seamless loop" : p.animation?.repeat === "back-and-forth" ? " back and forth" : ""}${p.probe ? " probe curvature" : ""}${reliefFormats(p.config) ? " printable 3d print relief plaque 3mf" : ""}`,
  // Make physical is offered for this study's curves.
  ...(reliefFormats(p.config) && { printable: true }),
  // A preset's probe and stopped rays are part of its picture; presets
  // without them keep the fingerprints they had before those existed.
  fingerprint: fingerprint(
    p.probe || p.stop || p.family || p.layers
      ? {
          config: p.config,
          ...(p.probe && { probe: p.probe }),
          ...(p.stop && { stop: p.stop }),
          ...(p.family && { family: p.family }),
          ...(p.layers && { layers: p.layers }),
        }
      : p.config,
  ),
}));

// Examples that open Make physical over a study of their own, beside the
// curves they print. Their thumbnails are the relief as it opens, one
// picture per theme, since the drawing is shaded pixels.
export const reliefExamples: Example[] = reliefPresets.map((p) => ({
  title: p.title,
  caption: p.note,
  family: p.family,
  keywords: `${p.keywords} relief printable 3d print plaque 3mf`,
  printable: true,
  ...(p.wide && { wide: true }),
  fingerprint: fingerprint(p.study()),
}));

// The complex loom's authored families open the loom over the study rather
// than replacing it. Their thumbnails pair the source plane with the image
// plane, twice as wide as others, as the loom opens or, for an animated
// preset that names one, at another map parameter of its motion.
export const loomExamples: Example[] = loomPresets.map((p, i) => ({
  title: p.title,
  caption: p.note,
  family: "Complex maps",
  keywords: `complex loom square squaring z² ${p.kind}${"map" in p ? maps[p.map].keywords : ""}`,
  fingerprint: fingerprint(
    "thumbnail" in p
      ? { ...presetDefinition(i), thumbnail: p.thumbnail }
      : presetDefinition(i),
  ),
  wide: true,
  ...("thumbnail" in p && { thumbnailParameter: p.thumbnail }),
}));

// The Apollonian garden's authored studies likewise open over the study.
// Their thumbnails are the garden's drawing as it opens.
export const gardenExamples: Example[] = gardenPresets.map((p) => ({
  title: p.title,
  caption: p.note,
  family: "Circle packings",
  keywords: `apollonian circle packing descartes tangent circles rose window garden curvature${p.study.inversion && !p.held ? "" : " printable 3d print relief plaque 3mf"}`,
  // Make physical is offered for the packing, and for an inverted view that one
  // circle holds.
  ...((!p.study.inversion || p.held) && { printable: true }),
  fingerprint: fingerprint(p.study),
}));

// Hyperbolic lace's authored studies likewise open over the study. Their
// thumbnails are the lace's drawing as it opens.
export const laceExamples: Example[] = lacePresets.map((p) => ({
  title: p.title,
  caption: p.note,
  family: "Hyperbolic tilings",
  keywords:
    "hyperbolic lace tiling tessellation poincare disk heptagon reflection escher circle limit infinity star motif printable 3d print plaque 3mf",
  fingerprint: fingerprint(p.study),
  // Make physical turns every lace into a printable plaque.
  printable: true,
}));

// Curves that smooth themselves likewise open over the study. Their
// thumbnails are the nest as it opens.
export const shortenExamples: Example[] = shortenPresets.map((p) => ({
  title: p.title,
  caption: p.note,
  family: "Curves that smooth themselves",
  keywords:
    "curve shortening flow curvature smoothing flower petals nest contours grayson circle shrink heat printable 3d print relief plaque 3mf",
  // Make physical stands any loop's history on a plaque.
  printable: true,
  fingerprint: fingerprint(p.study),
}));

// Three bodies likewise open over the study. Their thumbnails are the
// drawing as it opens, or the view through a zoetrope's slits, one picture
// per theme. Make physical raises every history into a braid; a drum that
// opens over its study has no print of its own.
export const threeBodyExamples: Example[] = threeBodyPresets.map((p) => ({
  title: p.title,
  caption: p.note,
  family: "Three bodies",
  keywords: `three body problem gravity newton orbit choreography figure eight lagrange triangle burrau pythagorean chaos encounter ejection binary ${p.study.zoetrope ? "zoetrope drum slits animation loop pictures printable 3d print tiles 3mf" : "printable 3d print sculpture 3mf braid space-time"}`,
  ...(p.study.zoetrope && { over: "zoetrope" }),
  printable: true,
  fingerprint: fingerprint(p.study),
}));

// The Mandelbrot and Julia sets likewise open over the study. Their
// thumbnails are both planes as they open, one picture per theme, since
// the drawing is made of pixels.
export const escapeExamples: Example[] = escapePresets.map((p) => ({
  title: p.title,
  caption: p.note,
  family: "Mandelbrot and Julia sets",
  keywords:
    "mandelbrot julia set fractal escape time complex quadratic z squared plus c iteration orbit filled julia rabbit basilica dendrite cantor dust seahorse",
  fingerprint: fingerprint(p.study),
  wide: true,
}));

// Newton basins likewise open over the study, with thumbnails of the
// basins as they open, one picture per theme.
export const newtonExamples: Example[] = newtonPresets.map((p) => ({
  title: p.title,
  caption: p.note,
  family: "Newton basins",
  keywords:
    "newton method basins of attraction roots polynomial fractal root finding cayley convergence cycle iteration complex printable 3d print relief plaque 3mf",
  // Make physical raises every polynomial's basins (#790).
  printable: true,
  fingerprint: fingerprint(p.study),
}));

// Recursive geometry likewise opens over the study. Its thumbnails are the
// drawing as it opens.
export const recursiveExamples: Example[] = recursivePresets.map((p) => ({
  title: p.title,
  caption: p.note,
  family: "Recursive geometry",
  keywords:
    "fractal recursive self-similar sierpinski triangle gasket koch snowflake curve iterated function system ifs similarity maps generations ancestry address",
  fingerprint: fingerprint(p.study),
}));

// Three bodies in space open over the 3D study in the same way. Their
// thumbnails are the drawing as it opens. Make physical prints every
// history's paths.
export const spaceThreeBodyExamples: Example[] = spacePresets.map((p) => ({
  title: p.title,
  caption: p.note,
  family: "Three bodies",
  keywords:
    "three body problem gravity newton orbit space spatial inclined kozai lidov figure eight twisted burrau pythagorean chaos encounter plane printable 3d print sculpture 3mf",
  printable: true,
  fingerprint: fingerprint(p.study),
}));

// The Menger construction likewise opens over the 3D study. Its thumbnails
// are the drawing as it opens, one picture per theme, since the drawing is
// shaded pixels. Make physical prints every generation it offers.
export const recursiveSolidExamples: Example[] = mengerPresets.map((p) => ({
  title: p.title,
  caption: p.note,
  family: "Recursive solids",
  keywords:
    "menger sponge cube fractal recursive self-similar generations carpet sierpinski tunnels genus finite construction printable 3d print sculpture 3mf",
  printable: true,
  fingerprint: fingerprint(p.study),
}));

// The rolling oloid likewise opens over the 3D study. Its thumbnails are
// the drawing as it opens, at the roll's end, one picture per theme. Make
// physical prints the oloid.
export const oloidExamples: Example[] = oloidPresets.map((p) => ({
  title: p.title,
  caption: p.note,
  family: "Rolling solids",
  keywords:
    "oloid rolling roll circles convex hull developable ruled surface footprint contact line strip no slip paul schatz motion printable 3d print sculpture 3mf",
  printable: true,
  fingerprint: fingerprint(p.study),
}));

export const spatialExamples: Example[] = spatialPresets.map((p) => ({
  title: p.name,
  caption: p.detail,
  // Make physical is offered for this study's curve, surface, level set or the light on
  // its receiver.
  ...((spatialPathSource(p.config) ||
    studySurface(p.config) ||
    receivesLight(p.config)) && {
    printable: true,
  }),
  family:
    p.family && p.config.format !== "surface"
      ? p.config.format === "torus"
        ? "Torus knots"
        : "Parametric curves"
      : p.config.format === "implicit"
        ? "Implicit surfaces and sections"
        : p.config.format === "surface" &&
            p.config.surface.kind === "helicoid-catenoid"
          ? "Minimal surfaces"
          : p.config.format === "surface"
            ? "Surface normals and focal sheets"
            : p.config.format === "rays"
              ? p.config.rays.interaction === "refract" ||
                p.config.rays.receiver.plane !== "none"
                ? "Refraction and receivers"
                : "Mirrors and caustics"
              : p.config.format === "pursuit"
                ? "Spatial pursuit"
                : p.config.format === "field"
                  ? "Vector-field trajectories"
                  : composes(p.config)
                    ? "Built on a derived curve"
                    : p.config.construction === "canal"
                      ? "Tubes and canal surfaces"
                      : p.config.construction === "ruled"
                        ? "Ruled surfaces"
                        : p.config.construction === "framed"
                          ? "Framed ribbons"
                          : p.config.format === "harmonic"
                            ? "Harmonic generators"
                            : p.config.construction === "involute"
                              ? "Involute filaments"
                              : p.config.construction === "tangent-foot" ||
                                  p.config.construction === "orthotomic"
                                ? "Tangent projections"
                                : p.config.construction === "inversion"
                                  ? "Sphere inversions"
                                  : p.config.format === "torus"
                                    ? "Torus knots"
                                    : "Parametric curves",
  keywords: `${p.family ? "engraving family reveal window " : ""}${p.config.format} ${p.config.construction}${composes(p.config) ? ` ${p.config.input} composition` : ""}${p.cut ? " cut" : ""}${p.cut?.others?.length ? (p.cut.beyond === "any" ? " planes slab box" : " planes notch corner wedge") : ""}${p.sight && !isPlain(p.sight) ? " see-through" : ""}${p.sight && p.sight.weight !== defaultSight.weight ? ` ${p.sight.weight} line weight strokes` : ""}${p.projection && p.projection !== "orthographic" ? ` perspective${p.projection === "chosen" ? " lens angle" : ""}` : ""}${p.flight ? `${p.flight.path.keys.length ? " flight" : ""}${p.flight.path.keys.some((k) => k.leg !== undefined) ? " leg times linger" : ""}${p.flight.ride ? " ride perspective" : ""}${p.flight.repeat === "loop" ? " seamless loop" : p.flight.repeat === "back-and-forth" ? " back and forth" : ""}` : ""}${p.config.adaptive ? " refined adaptive aliasing" : ""}${p.config.adaptive && p.config.adaptiveSurface ? " refined surface" : ""}${p.config.adaptive && p.config.adaptiveView ? " refined to the view deep zoom" : ""}${p.probe?.enabled ? " probe curvature torsion" : ""}${p.story ? " event topology critical level singular strip" : ""}${spatialPathSource(p.config) || studySurface(p.config) ? " printable 3d print sculpture 3mf" : receivesLight(p.config) ? " light caustic printable 3d print relief plaque 3mf" : ""}`,
  // A preset's cut, sight, projection (with its lens angle), opening view,
  // probe and layers are
  // part of its picture; presets without them keep the fingerprints they
  // had before those existed.
  fingerprint: fingerprint(
    p.cut ||
      p.sight ||
      p.projection ||
      p.view ||
      p.probe ||
      p.layers ||
      p.family
      ? {
          config: p.config,
          ...(p.cut && { cut: p.cut }),
          ...(p.sight && { sight: p.sight }),
          ...(p.projection && { projection: p.projection }),
          ...(p.lensAngle !== undefined && { lensAngle: p.lensAngle }),
          ...(p.view && { view: p.view }),
          ...(p.probe && { probe: p.probe }),
          ...(p.layers && { layers: p.layers }),
          ...(p.family && { family: p.family }),
        }
      : p.config,
  ),
}));

const planarImages = import.meta.glob<string>("./2d/*.webp", {
  query: "?url",
  import: "default",
  eager: true,
});
export const planarThumbnail: ThumbnailSource = async (example) => {
  const name = slug(example.title);
  if (recorded["2d"][name] !== example.fingerprint) return;
  const [light, dark] = [
    planarImages[`./2d/${name}-light.webp`],
    planarImages[`./2d/${name}-dark.webp`],
  ];
  if (light && dark) return { kind: "image", light, dark };
  const load = svgs[`./2d/${name}.svg`];
  if (!load) return;
  return { kind: "svg", markup: await load() };
};

export const spatialThumbnail: ThumbnailSource = async (example) => {
  const name = slug(example.title);
  const svg = spatialSvgs[`./3d/${name}.svg`];
  if (svg)
    return recorded["3d"][name] === example.fingerprint
      ? { kind: "svg", markup: await svg() }
      : undefined;
  const [light, dark] = [
    images[`./3d/${name}-light.webp`],
    images[`./3d/${name}-dark.webp`],
  ];
  if (!light || !dark || recorded["3d"][name] !== example.fingerprint) return;
  return { kind: "image", light, dark };
};

export const tesseractExamples: Example[] = tesseractPresets.map((p) => ({
  title: p.name,
  caption: p.detail,
  // Make physical is offered for this weave's complete rings, and for a
  // dual pair's one-plane section or shadow.
  ...((weavePathSource(p.config) || fourSource(p.config)) && {
    printable: true,
  }),
  family:
    p.config.object === "bypass"
      ? "Extra-coordinate routes"
      : p.config.object === "cell24" || p.config.object === "cell16"
        ? "Polytope duality"
        : p.config.object === "root"
          ? "Complex branches"
          : p.config.mode === "reference" || p.config.mode === "lifted"
            ? "Lifted threads"
            : p.config.mode === "section"
              ? "Sections"
              : p.config.mode === "stereo"
                ? "Stereographic curves"
                : "Shadows",
  keywords: `${p.config.object} 4D ${p.config.mode}${p.repeat === "loop" ? " seamless loop" : p.repeat === "back-and-forth" ? " back and forth" : ""}${weavePathSource(p.config) || fourSource(p.config) ? " printable 3d print sculpture 3mf" : ""}`,
  // A preset's own cameras are part of its picture; presets without them
  // keep the fingerprints they had before those existed.
  fingerprint: fingerprint(
    p.view || p.diagramView
      ? { config: p.config, view: p.view, diagramView: p.diagramView }
      : p.config,
  ),
}));
const hyperImages = import.meta.glob<string>("./4d/*.webp", {
  query: "?url",
  import: "default",
  eager: true,
});
export const tesseractThumbnail: ThumbnailSource = async (example) => {
  const name = slug(example.title),
    light = hyperImages[`./4d/${name}-light.webp`],
    dark = hyperImages[`./4d/${name}-dark.webp`];
  const records = manifest as Record<string, Record<string, string>>;
  if (!light || !dark || records["4d"]?.[name] !== example.fingerprint) return;
  return { kind: "image", light, dark };
};
