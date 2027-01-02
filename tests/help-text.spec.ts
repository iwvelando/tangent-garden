import { tesseractAtlasEntryHelp } from "../web/tesseract/atlas";
import { atlasPathHelp } from "../web/atlas-dialog";
import { spatialAtlasEntryHelp } from "../web/spatial/atlas";
import { test, expect, type Locator } from "@playwright/test";
import { choosePreset } from "./helpers";
import {
  briefWords,
  helps,
  moreWords,
  pairedBriefWords,
  words,
} from "./help-tiers";
import { helpText, isTiered, withMore, type Help } from "../web/help";
import { svgWeightHelp } from "../web/line-weight";
import {
  plainZoom,
  spatialPlainZoom,
  spatialViewHelp,
  viewHelp,
} from "../web/refinement";
import { planarPathHelp } from "../web/planar-path";
import { backAndForthHelp, onceHelp, paceHelp } from "../web/timing";
import { repeatHelp as planarRepeatHelp } from "../web/animation";
import { presets } from "../web/presets";
import {
  familyCameraHelp,
  familyFlightHelp,
  familyKeysHelp,
  familyMotionHelp,
} from "../web/family-motion";
import {
  engravingCameraHelp,
  engravingLayersHelp,
} from "../web/planar-engraving";
import {
  spatialEngravingCameraHelp,
  spatialEngravingLayersHelp,
} from "../web/spatial/engraving";
import {
  phraseCameraHelp,
  phraseHelp,
  phraseKeyHelp,
  phrasePaceHelp,
  phraseParameterHelp,
  phraseRayLengthHelp,
  phraseRevealHelp,
} from "../web/PhraseEditor";
import {
  atlasRangeHelp,
  atlasWholeRangeHelp,
  atlasEntryHelp,
  atlasControlHelp,
} from "../web/atlas";
import {
  fitEntryHelp,
  fitTermsHelp,
  fitSourceHelp,
  fitParameterHelp,
  fitErrorHelp,
  fitCorrectionHelp,
  fitOutlineViewHelp,
} from "../web/fourier-fit";
import {
  betweenHelp as planarBetweenHelp,
  betweenMotionHelp,
  probeHelp as planarProbeHelp,
} from "../web/planar-probe";
import { curveProbeMotionHelp } from "../web/probe";
import { cutHelp } from "../web/spatial/cut";
import { transportFieldHelp } from "../web/spatial/geodesics";
import {
  spatialPhraseCameraHelp,
  spatialPhraseHelp,
  spatialPhraseLayersHelp,
  spatialPhraseRevealHelp,
  spatialPhraseTurnsHelp,
} from "../web/spatial/PhraseControls";
import {
  harmonicFitEntryHelp,
  harmonicFitParameterHelp,
  harmonicFitTermsHelp,
} from "../web/spatial/harmonic-fit";
import {
  repeatHelp as spatialRepeatHelp,
  smoothLoopHelp,
} from "../web/spatial/loop";
import { pathHelp } from "../web/spatial/path";
import { oloidHelp } from "../web/oloid/model";
import { pathHelp as solidHelp } from "../web/paths/model";
import { familyHelp as familyPrintHelp } from "../web/paths/family";
import { chaseHelp as printedChaseHelp } from "../web/paths/chase";
import { flightHelp as flownHelp } from "../web/paths/flight";
import { ribbonHelp } from "../web/surfaces/ribbon";
import { workshopHelp } from "../web/lace/Workshop";
import { fractalHelp } from "../web/relief/fractal";
import { mountHelp } from "../web/relief/KeyholeView";
import { birthHelp } from "../web/relief/births";
import { fieldHelp } from "../web/relief/field";
import { historyHelp } from "../web/relief/history";
import { chaseHelp } from "../web/relief/pursuit";
import { flowHelp } from "../web/relief/streamline";
import { basinHelp } from "../web/relief/basins";
import { lightHelp } from "../web/relief/light";
import { visitHelp } from "../web/relief/visits";
import { diptychHelp } from "../web/relief/diptych";
import { climbHelp } from "../web/relief/climb";
import { crowdingHelp } from "../web/relief/density";
import { turnHelp } from "../web/relief/turns";
import { colorHelp } from "../web/relief/colors";
import { eyeHelp } from "../web/lace/eye";
import { gradeHelp } from "../web/lace/grade";
import { detailHelp } from "../web/detail/model";
import { guideHelp } from "../web/relief/WallGuide";
import { loomFlightHelp } from "../web/loom/flight";
import { escapeFlightHelp } from "../web/escape/flight";
import { revealHelp as loomRevealHelp } from "../web/loom/reveal";
import { fitFlightHelp } from "../web/fit-flight";
import { flightHelp as viewFlightHelp } from "../web/view-flight";
import { easedPath, easingFactorHelp, transitionHelp } from "../web/key-views";
import { spatialPresets } from "../web/spatial/presets";
import {
  betweenHelp as spatialBetweenHelp,
  describeHelp,
  probeHelp as spatialProbeHelp,
  probeMotionHelp as spatialProbeMotionHelp,
  probeSupport,
  surfacePlotsHelp,
  surfaceProbeHelp,
  pointProbed,
  betweenGridHelp,
} from "../web/spatial/probe";
import { fullRefinementHelp } from "../web/spatial/receiver-view";
import { restartHelp } from "../web/spatial/restart";
import { rideHelp } from "../web/spatial/ride";
import { sightHelp } from "../web/spatial/sight";
import { surfaceShape } from "../web/spatial/surface";
import {
  choiceHelp,
  defaultConfig as tesseractDefaults,
  objectHelp,
  objects,
  repeatHelp as tesseractRepeatHelp,
  viewHelp as tesseractViewHelp,
} from "../web/tesseract/objects";
import { tesseractPresets } from "../web/tesseract/presets";
import { motions } from "../web/tesseract/types";
import { flightHelp } from "../web/tesseract/path";

test("a tiered help opens on its essentials, and Show more reveals the rest", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("#artwork")).toBeVisible();
  const toggle = page.getByRole("button", {
    name: "About Line weight",
    exact: true,
  });
  await toggle.click();
  const help = page.locator(`#${await toggle.getAttribute("aria-controls")}`);
  const brief = help.locator(".hint-brief");
  await expect(brief).toContainText("How wide lines are drawn");
  const more = help.getByRole("button", { name: "Show more" });
  const detail = help.locator(".hint-more");
  await expect(detail).toBeHidden();
  await expect(more).toHaveAttribute(
    "aria-controls",
    (await detail.getAttribute("id"))!,
  );
  await more.click();
  await expect(detail).toBeVisible();
  // The detail keeps the limits the engine enforces.
  await expect(detail).toContainText("one pixel");
  await expect(help.getByRole("button", { name: "Show less" })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  // The field's control is described by the whole help while it is open.
  const select = page.getByRole("combobox", { name: "Line weight" });
  await expect(select).toHaveAttribute(
    "aria-describedby",
    (await help.getAttribute("id"))!,
  );
  // Closing the help folds the detail away again, so it reopens on its
  // essentials.
  await toggle.click();
  await expect(help).toBeHidden();
  await toggle.click();
  await expect(detail).toBeHidden();
  await expect(help.getByRole("button", { name: "Show more" })).toBeVisible();
});

// Every help each example opens with is checked against the limits in
// help-tiers.ts by the replacement walk (preset-study.ts), on its visit to
// each 2D, 3D and 4D example. Helps that only another setting shows, which
// no example opens on, so that walk never reads them: Loop, Ease, a camera flight or ride, the
// cut's options, every probe target, and 4D motions. They are checked from
// the tables the notebooks show them from, at the paired limit where a
// table's help sits in a pair.
test("every help a setting reveals keeps to the same limits", () => {
  const helps: [string, Help<string>, boolean?][] = [];
  const add = (name: string, help: Help<string> | undefined, paired = false) =>
    help && helps.push([name, help, paired]);
  const table = (
    name: string,
    entries: Record<string, Help<string>>,
    paired: string[] = [],
  ) => {
    for (const [key, help] of Object.entries(entries))
      add(`${name}.${key}`, help, paired.includes(key));
  };
  add("line weight", svgWeightHelp);
  // A lace bowl's fields, shown once Make physical's Shape is a bowl; the
  // diameter, floor, band and lip sit in pairs.
  add("lace bowl shape", workshopHelp.shape);
  add("lace bowl diameter", workshopHelp.bowlDiameter, true);
  add("lace bowl floor", workshopHelp.bowlFloor, true);
  add("lace bowl band", workshopHelp.band, true);
  add("lace bowl lip", workshopHelp.lip, true);
  add("lace bowl show", workshopHelp.show);
  add("lace bowl foot", workshopHelp.foot, true);
  add("lace bowl stand", workshopHelp.stand, true);
  add("lace bowl slope", workshopHelp.slope);
  add("lace workshop grid", workshopHelp.grid);
  // A relief's hidden keyhole, shown once Back is a keyhole; its sizes,
  // fit, slide, heights, seat and dimensions sit in pairs.
  add("relief back", mountHelp.back);
  add("keyhole thicken", mountHelp.thicken);
  add("keyhole fastener", mountHelp.fastener);
  for (const k of [
    "head",
    "headHeight",
    "shank",
    "standoff",
    "fit",
    "travel",
    "lip",
    "skin",
    "seat",
    "dimension",
    "window",
    "sag",
    "seats",
    "spread",
  ] as const)
    add(`keyhole ${k}`, mountHelp[k], true);
  add("keyhole turn", mountHelp.turn);
  // An evolute's normals that rise (#768): the choice, its low rise beside
  // the floor and its high one below.
  add("relief heights", climbHelp.heights);
  add("relief low rise", climbHelp.low, true);
  add("relief high rise", climbHelp.high);
  add("relief climb", climbHelp.shape, true);
  add("relief landings", climbHelp.levels, true);
  // An engraving's members that rise in order (#775).
  add("relief engraving heights", climbHelp.engraving);
  add("relief lowest member", climbHelp.lowMember, true);
  add("relief highest member", climbHelp.highMember);
  add("relief members gathered", climbHelp.gather, true);
  // A curve that rises with its curvature (#776): its low rise beside the
  // floor, then its high one beside the full curvature.
  for (const k of ["low", "high", "full"] as const)
    add(`relief turns ${k}`, turnHelp[k], true);
  // A packing that rises by generation (#777): the choice, its low rise beside
  // the floor and its layers below.
  add("relief births", birthHelp.heights);
  add("relief births low", birthHelp.low, true);
  add("relief births layers", birthHelp.layers);
  // A loop's history (#783): its form and times, then the rest in pairs.
  for (const k of ["form", "start"] as const)
    add(`relief history ${k}`, historyHelp[k]);
  for (const k of ["count", "from", "until", "heights", "low", "high"] as const)
    add(`relief history ${k}`, historyHelp[k], true);
  // A field's levels (#785): their form and which stand, then the rest in pairs,
  // and the disk they are cut from.
  for (const k of ["form", "which", "high", "disk"] as const)
    add(`relief field ${k}`, fieldHelp[k]);
  for (const k of ["from", "to", "count", "heights", "low"] as const)
    add(`relief field ${k}`, fieldHelp[k], true);
  // A pursuit's arms (#786): the times that stand low and high in a pair, beside
  // the low rise, then the high one, and the disk.
  for (const k of ["from", "to", "low"] as const)
    add(`relief chase ${k}`, chaseHelp[k], true);
  for (const k of ["high", "disk"] as const)
    add(`relief chase ${k}`, chaseHelp[k]);
  // A vector field's lines (#787), likewise, with the full speed beside the high
  // rise, and what each reading says beside the drawing.
  for (const k of ["from", "to", "low", "high", "full"] as const)
    add(`relief flow ${k}`, flowHelp[k], true);
  add("relief flow disk", flowHelp.disk);
  // An iterated map's visits (#789), two to a row but for the disk and the grid.
  for (const [k, help] of Object.entries(visitHelp))
    add(`relief visits ${k}`, help, k !== "disk" && k !== "grid");
  // Newton basins' (#790), likewise, but for those with a row of their own.
  const { terraces, ...basins } = basinHelp;
  for (const [k, help] of Object.entries(basins))
    add(
      `relief basins ${k}`,
      help,
      k !== "disk" && k !== "grid" && k !== "unsettled",
    );
  for (const [k, help] of Object.entries(terraces))
    add(`relief basins terraces of ${k}`, help);
  // A receiver's light (#791): its settings beside another, and those in rows of their own.
  for (const [k, help] of Object.entries(lightHelp))
    add(
      `relief light ${k}`,
      help,
      k !== "disk" && k !== "grid" && k !== "back",
    );
  for (const k of ["time", "speed"] as const)
    add(`relief flow ${k}`, flowHelp.reading[k]);
  // A loom's two panels (#784): what a height tells, then the rises, the scale and
  // which hangs first in pairs, and each panel's part of its plane.
  for (const k of ["low", "high", "scale", "first"] as const)
    add(`relief loom ${k}`, diptychHelp[k], true);
  for (const k of ["reading", "frame"] as const)
    add(`relief loom ${k}`, diptychHelp[k]);
  // A rise where lines crowd (#774): its floor beside the diameter, then its
  // rise and blur, its transfer and full height, in pairs.
  for (const k of ["floor", "high", "blur", "transfer", "full"] as const)
    add(`relief crowding ${k}`, crowdingHelp[k], true);
  add("relief crowding count", crowdingHelp.count);
  add("relief crowding grid", crowdingHelp.grid);
  // A bonded hanger's (#763), shown once Back is a bonded hanger: its
  // seat in the hanger, bond and spacers sit in pairs.
  for (const k of [
    "hangerSeat",
    "bond",
    "padSize",
    "padSpread",
    "padHeight",
    "padAt",
  ] as const)
    add(`bonded ${k}`, mountHelp[k], true);
  // A lace disk's hanging eye (#764), its choice always beside Back; once
  // chosen, its opening, material, turn and root or frame sit in pairs.
  // A lace's heights (#779): the choice, the low rise beside the floor, the high
  // one beside the distance of full height, then the rest below.
  add("lace heights", gradeHelp.by);
  for (const k of ["low", "high", "full"] as const)
    add(`lace heights ${k}`, gradeHelp[k], true);
  add("lace heights from", gradeHelp.from);
  add("lace heights layers", gradeHelp.layers);
  add("lace bowl heights", gradeHelp.shell);
  add("lace bowl heights layers", gradeHelp.shellLayers);
  add("lace eye", eyeHelp.style);
  for (const k of ["opening", "material", "turn", "root", "band"] as const)
    add(`lace eye ${k}`, eyeHelp[k], true);
  // Print a detail's region, shown once a prepared solid's detail opens;
  // its center, size, bottom and top sit in pairs.
  add("detail center", detailHelp.center, true);
  add("detail size", detailHelp.size, true);
  add("detail turn", detailHelp.turn);
  add("detail bottom", detailHelp.bottom, true);
  add("detail top", detailHelp.top, true);
  // The wall guide's paper, beside Save 3MF once a seat is prepared.
  add("wall guide paper", guideHelp.paper);
  // Stepping a contour relief's levels, shown for raised lines of two or
  // more levels; its rise per level and direction sit in a pair.
  add("step the levels", fractalHelp.stepped);
  add("rise per level", fractalHelp.layers, true);
  add("rise direction", fractalHelp.away, true);
  add("fill as terraces", fractalHelp.terraces);
  add("assign filaments", fractalHelp.colors);
  add("filaments", fractalHelp.filaments, true);
  add("floor and frame filament", fractalHelp.base, true);
  // Bands of filament (#770), on a contour's levels or a climb's landings;
  // all but the climb's own switch sit in pairs.
  add("assign landings' filaments", colorHelp.climb);
  for (const k of ["coloring", "frame", "floor", "filament", "from"] as const)
    add(`filament ${k}`, colorHelp[k], true);
  // Printing a braid separately, shown once a base and the option are on.
  add("print separately", solidHelp.separate);
  add("separate fit", solidHelp.fit, true);
  add("separate glue well", solidHelp.end, true);
  // A printed flight's (#794): its interval, tilt and posts in pairs, the rest
  // in rows of their own.
  table("flight", flownHelp, ["start", "end", "tilt", "post", "width"]);
  // A printed chase's (#795): its interval and posts in pairs.
  table("printed chase", printedChaseHelp, ["start", "end", "post"]);
  // A printed engraving's (#796): a place and a width for its ties in a pair.
  table("printed family", familyPrintHelp, ["size", "start", "width"]);
  // A printed ribbon's (#800): its width and twist, edge and gap, size and
  // thickness in pairs.
  table("printed ribbon", ribbonHelp, [
    "width",
    "twist",
    "edge",
    "gap",
    "size",
    "thickness",
  ]);
  add("atlas ranges", atlasRangeHelp, true);
  add("atlas whole-number ranges", atlasWholeRangeHelp, true);
  add("atlas entry", atlasEntryHelp);
  add("spatial atlas entry", spatialAtlasEntryHelp);
  add("4D atlas entry", tesseractAtlasEntryHelp);
  add("harmonic fit entry", harmonicFitEntryHelp);
  add("harmonic fit terms", harmonicFitTermsHelp);
  add("harmonic fit sampling", harmonicFitParameterHelp);
  add("drawn Fourier terms", fitTermsHelp);
  add("drawn Fourier entry", fitEntryHelp);
  add("current-curve Fourier input", fitSourceHelp);
  add("current-curve fit parameter", fitParameterHelp);
  add("Fourier fit error", fitErrorHelp);
  add("Fourier outline correction", fitCorrectionHelp);
  add("Fourier outline view", fitOutlineViewHelp);
  // Key-view flights over paired panes: the loom's and Draw a loop's.
  table("loom flight", loomFlightHelp);
  // The loom's reveal, shown only once Motion chooses it.
  table("loom reveal", loomRevealHelp);
  table("Draw a loop flight", fitFlightHelp);
  // The Mandelbrot and Julia planes' flight, shown once Motion or Animation
  // camera chooses it; the movie plane once it flies the Mandelbrot plane.
  table("Mandelbrot and Julia flight", escapeFlightHelp);
  // The lace's, the garden's and curve shortening's, each naming what
  // holds still.
  for (const still of [
    "The lace holds still.",
    "The packing holds still.",
    "The nest holds still.",
  ])
    table(`standalone flight: ${still}`, viewFlightHelp(still));
  // The engraving phrase's member fields sit in pairs.
  table("family motion", familyMotionHelp, ["members", "opening"]);
  // A family's flight, with each notebook's plain zoom limit.
  for (const [notebook, zoom] of [
    ["2D", plainZoom],
    ["3D", spatialPlainZoom],
  ] as const) {
    add(`${notebook} family flight`, familyFlightHelp(zoom));
    add(`${notebook} family path camera`, familyCameraHelp(zoom));
    add(`${notebook} family key views`, familyKeysHelp(zoom));
  }
  add("engraving phrase layers", engravingLayersHelp);
  add("engraving phrase camera", engravingCameraHelp);
  add("3D engraving phrase layers", spatialEngravingLayersHelp);
  add("3D engraving phrase camera", spatialEngravingCameraHelp);
  add("phrase mode", phraseHelp);
  add("phrase pace", phrasePaceHelp, true);
  add("phrase ray length", phraseRayLengthHelp);
  add("phrase parameter", phraseParameterHelp);
  add("phrase end value", phraseKeyHelp, true);
  add("phrase reveal", phraseRevealHelp);
  add("phrase camera", phraseCameraHelp);
  add("3D phrase mode", spatialPhraseHelp);
  add("3D phrase reveal", spatialPhraseRevealHelp);
  add("3D phrase camera", spatialPhraseCameraHelp);
  add("3D phrase turns", spatialPhraseTurnsHelp);
  add("3D phrase layers", spatialPhraseLayersHelp);
  // The 4D flight's editor; Turns sits beside Leg time.
  table("4D flight", flightHelp, ["turns", "leg"]);
  table("atlas controls", atlasControlHelp, ["size", "framing"]);
  // Shown in the atlas's path mode.
  table("atlas path", atlasPathHelp);
  // The rolling oloid's controls; radius and cycles, duration and repeat
  // sit in pairs.
  table("rolling oloid", oloidHelp, ["radius", "cycles", "duration", "repeat"]);
  add("once", onceHelp);
  add("back and forth", backAndForthHelp);
  table("pace", paceHelp);
  table("2D repeat", planarRepeatHelp);
  table("3D repeat", spatialRepeatHelp);
  table("4D repeat", tesseractRepeatHelp);
  add("2D between samples", planarBetweenHelp);
  add("2D refinement to the view", viewHelp);
  table("2D key views", planarPathHelp);
  add("2D eased steady path", easedPath(planarPathHelp.steady));
  add("2D eased smooth path", easedPath(planarPathHelp.smooth));
  add("3D eased steady path", easedPath(pathHelp.steady));
  add("3D eased smooth path", easedPath(pathHelp.smooth));
  add("key-view easing", transitionHelp);
  add("key-view easing factor", easingFactorHelp);
  add("partial 2D easing", easedPath(planarPathHelp.smooth, 0.25));
  add("partial 3D easing", easedPath(pathHelp.smooth, 0.25));
  add("2D probe motion", curveProbeMotionHelp);
  add("2D probe motion between samples", betweenMotionHelp);
  add("3D between samples", spatialBetweenHelp);
  add("3D refinement to the view", spatialViewHelp);
  add("involute restart", restartHelp);
  add("3D full refinement while playing", fullRefinementHelp);
  // The arrow's fields, in pairs; a polygon's vertices show only with it.
  table("transport", transportFieldHelp, [
    "path",
    "angle",
    "size",
    "arrows",
    "vertices",
  ]);
  const { add: _title, ...cutHelps } = cutHelp;
  table("cut", cutHelps, ["offset", "cuts", "beyond"]);
  const { framing: _framing, ...pathHelps } = pathHelp;
  table("key views", pathHelps, ["turns", "leg"]);
  add("key views smooth in a loop", withMore(pathHelp.smooth, smoothLoopHelp));
  table("ride", rideHelp, ["ray", "follow", "turn"]);
  const {
    flat: _flat,
    unstroked: _unstroked,
    unavailable: _unavailable,
    ...sightHelps
  } = sightHelp;
  table("sight", sightHelps, [
    "weight",
    "depth",
    "sheets",
    "hidden",
    "opacity",
  ]);
  for (const [kind, fields] of Object.entries(surfaceShape))
    for (const field of fields) add(`${kind} ${field.label}`, field.help, true);
  for (const { title, config } of presets) {
    add(`${title} probe`, planarProbeHelp(config));
    add(
      `${title} probe between samples`,
      planarProbeHelp(config, undefined, true),
    );
  }
  for (const { name, config } of spatialPresets) {
    add(`${name} probe`, spatialProbeHelp(config));
    add(`${name} probe between samples`, spatialProbeHelp(config, true));
    add(`${name} describe`, describeHelp(config));
    for (const target of probeSupport(config).targets)
      if (target !== "curve") {
        add(`${name} ${target} probe`, surfaceProbeHelp(config, target));
        add(`${name} ${target} plots`, surfacePlotsHelp(config, target));
        add(
          `${name} ${target} probe motion`,
          spatialProbeMotionHelp(config, target),
        );
        if (pointProbed(config, target)) {
          add(
            `${name} ${target} probe between grid samples`,
            surfaceProbeHelp(config, target, true),
          );
          add(
            `${name} ${target} probe motion between grid samples`,
            spatialProbeMotionHelp(config, target, true),
          );
          add(
            `${name} ${target} between grid samples`,
            betweenGridHelp(config, target),
          );
        }
      }
  }
  for (const { name, config } of tesseractPresets) {
    const object = objects[config.object];
    for (const motion of motions(config))
      add(`${name} ${motion.label}`, motion.help);
    for (const field of object.numericFields ?? [])
      add(
        `${name} ${field.label}`,
        typeof field.help === "function" ? field.help(config) : field.help,
      );
    if (object.selection?.visible(config))
      add(
        `${name} ${object.selection.label}`,
        typeof object.selection.help === "function"
          ? object.selection.help(config)
          : object.selection.help,
      );
    for (const choice of object.choices ?? [])
      add(`${name} ${choice.label}`, choiceHelp(config, choice));
    for (const field of object.radiusFields)
      add(`${name} ${field.label}`, field.help);
    add(`${name} slice`, object.sliceHelp);
    add(`${name} spread`, object.spreadHelp, true);
  }
  // The 4D object and view menus explain the current choice behind Show
  // more, for every object and each of its views.
  const explained = new Set<string>();
  for (const [key, object] of Object.entries(objects)) {
    const config = object.defaults(tesseractDefaults);
    const help = objectHelp(config);
    add(`4D object ${key}`, help);
    expect(isTiered(help), key).toBe(true);
    explained.add(isTiered(help) ? help.more : "");
    for (const mode of object.modes) {
      const view = tesseractViewHelp({ ...config, mode });
      add(`4D ${key} view ${mode}`, view);
      expect(isTiered(view) && view.more.length > 0, `${key} ${mode}`).toBe(
        true,
      );
    }
    if (object.distanceHelp) add(`4D ${key} eye distance`, object.distanceHelp);
  }
  expect(explained.size).toBe(Object.keys(objects).length);
  for (const [name, help, paired] of helps) {
    const brief = isTiered(help) ? help.brief : help;
    expect
      .soft(words(brief), `${name} opens with ${words(brief)} words: ${brief}`)
      .toBeLessThanOrEqual(paired ? pairedBriefWords : briefWords);
    if (isTiered(help))
      expect
        .soft(
          words(help.more),
          `${name} shows ${words(help.more)} more words: ${help.more}`,
        )
        .toBeLessThanOrEqual(moreWords);
  }
  expect(helps.length).toBeGreaterThan(200);
});

test("path help distinguishes zero, partial and fully settling easing factors", () => {
  for (const style of [
    planarPathHelp.steady,
    planarPathHelp.smooth,
    pathHelp.steady,
    pathHelp.smooth,
  ]) {
    expect(easedPath(style, 0)).toEqual(style);
    expect(helpText(easedPath(style, 0.25))).toContain(
      "softening speed changes",
    );
    expect(helpText(easedPath(style, 0.25))).not.toContain("easing to rest");
    expect(helpText(easedPath(style, 0.5))).toContain("easing to rest");
    expect(helpText(easedPath(style, 1))).toContain("easing to rest");
  }
});

test("phrase pace help explains interpolation within phases rather than retiming the complete phrase", async () => {
  const { phrasePaceHelp } = await import("../web/PhraseEditor");
  expect(phrasePaceHelp).toBeDefined();
  expect(helpText(phrasePaceHelp)).toContain("within each phase");
});

// The original seed's opening study, six around one, whose circle
// limit starts at 8 and whose seed note sits under the seed choice, the
// split diameter, whose split follows the seed choice, and the strip,
// which opens inverted and gliding, so the view's and the glide's fields
// show.
for (const [title, minimum, split, glide] of [
  ["A rose window made only of circles", "4–5,000", false, false],
  ["Six circles around a seventh", "8–5,000", false, false],
  ["Pearls in a crescent", "4–5,000", true, false],
  ["A rose window unrolled into a strip", "4–5,000", false, true],
] as const)
  test(`Apollonian garden help fits both tiers: ${title}`, async ({ page }) => {
    await page.goto("/");
    await page
      .getByRole("button", { name: "Browse notebook examples" })
      .click();
    await page
      .locator(`[data-garden-example][data-example-title="${title}"]`)
      .click();
    const d = page.getByRole("dialog", { name: "The Apollonian garden" });
    await expect(d.locator("#garden-artwork")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    const entries = await d.evaluate((root) =>
      Array.from(root.querySelectorAll(".help-toggle"), (toggle) => {
        const h = document.getElementById(
          toggle.getAttribute("aria-controls")!,
        )!;
        const brief = h.querySelector(".hint-brief")?.cloneNode(true) as
          HTMLElement | undefined;
        brief?.querySelector(".help-more")?.remove();
        return {
          topic: toggle.getAttribute("aria-label"),
          paired: !!toggle.closest(".pair"),
          brief: brief?.textContent ?? h.textContent ?? "",
          more: h.querySelector(".hint-more")?.textContent ?? "",
        };
      }),
    );
    expect(entries.map((e) => e.topic)).toEqual([
      "About Circle",
      "About following the selection",
      "About Presentation",
      "About the inversion",
      ...(glide
        ? ["About Pole x", "About Pole y", "About Inversion radius"]
        : []),
      "About Motion",
      "About Animation camera",
      ...(glide ? ["About Far pole x", "About Far pole y"] : []),
      glide ? "About Glide duration" : "About Reveal duration",
      "About Repeat",
      "About Export resolution",
      "About Export quality",
      "About Seed",
      ...(split ? ["About Split"] : []),
      "About Minimum radius",
      "About Depth",
      "About Circle limit",
      "About zoom detail",
      "About Line weight",
      // The player follows the settings: it is in the stage.
      "About Animation progress",
    ]);
    for (const e of entries) {
      expect(words(e.brief), e.topic!).toBeLessThanOrEqual(
        e.paired ? pairedBriefWords : 20,
      );
      expect(words(e.more), e.topic!).toBeLessThanOrEqual(moreWords);
    }
    // The help states the limits the engine enforces.
    const text = entries.map((e) => `${e.brief} ${e.more}`).join(" ");
    for (const limit of [
      "above 0, at most 1",
      "0–12",
      minimum,
      "20,000",
      // The reveal's duration, and the zoom past which detail begins.
      "0.1–3,600",
      "1.4×",
      ...(split ? ["0.05–0.95", "at most 100"] : []),
      // The pole and far pole, and the inversion radius.
      ...(glide ? ["within ±2", "0.05–2"] : []),
    ])
      expect(text).toContain(limit);
    // Right for every seed: none names a count of seed circles but the
    // circle limit's minimum.
    expect(text).not.toMatch(/four seed|4 seed|eight seed|8 seed/);
  });

test("hyperbolic lace help fits both tiers and states the engine's limits", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page.locator('[data-lace-example="1"]').click();
  const d = page.getByRole("dialog", { name: "Hyperbolic lace" });
  await expect(d.locator("#lace-artwork")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const read = () =>
    d.evaluate((root) =>
      Array.from(root.querySelectorAll(".help-toggle"), (toggle) => {
        const h = document.getElementById(
          toggle.getAttribute("aria-controls")!,
        )!;
        const brief = h.querySelector(".hint-brief")?.cloneNode(true) as
          HTMLElement | undefined;
        brief?.querySelector(".help-more")?.remove();
        return {
          topic: toggle.getAttribute("aria-label"),
          paired: !!toggle.closest(".pair"),
          brief: brief?.textContent ?? h.textContent ?? "",
          more: h.querySelector(".hint-more")?.textContent ?? "",
        };
      }),
    );
  const entries = await read();
  expect(entries.map((e) => e.topic)).toEqual([
    "About Tile",
    "About following the selection",
    "About Presentation",
    "About Motif",
    "About Tile sides",
    "About Motion",
    "About Farthest offset",
    "About Orbits",
    "About Turns",
    "About Animation camera",
    "About Duration",
    "About Repeat",
    "About Export resolution",
    "About Export quality",
    "About Offset",
    "About Direction",
    "About Rotation",
    "About Shape",
    "About Star point",
    "About Tiling",
    "About Depth",
    "About Tile limit",
    "About zoom detail",
    "About Line weight",
    // The player follows the settings: it is in the stage.
    "About Animation progress",
  ]);
  for (const e of entries) {
    expect(words(e.brief), e.topic!).toBeLessThanOrEqual(
      e.paired ? pairedBriefWords : 20,
    );
    expect(words(e.more), e.topic!).toBeLessThanOrEqual(moreWords);
  }
  // The help states the limits the engine enforces.
  const text = entries.map((e) => `${e.brief} ${e.more}`).join(" ");
  for (const limit of [
    "0–8",
    "1–2,000",
    "20,000",
    "(0)",
    "(1)",
    "617",
    // The isometry and motion (engine.LaceMaxOffset and so on).
    "0–0.8",
    "−100–100 radians",
    "−3–3",
    "0.1–3,600",
    "7,200 frames",
    // Zoom detail (laceDetailFor, engine.LaceMaxViewTiles).
    "past 1.4×",
    "3 drawing units",
    "3,000 tiles",
  ])
    expect(text).toContain(limit);
  // Each tiling's help fits too, and names its own depth bound and the
  // tiles its opening depth holds (engine.laceTilings; {3,7} reaches 11).
  for (const [tiling, limits] of [
    ["5,4", ["0–8", "Depth 5 holds 441", "five-pointed", "dual squares"]],
    ["4,5", ["0–8", "Depth 6 holds 597", "four-pointed", "dual pentagons"]],
    [
      "3,7",
      [
        "0–11",
        "Depth 10 holds 742",
        "three-pointed",
        "dual heptagons",
        "4 drawing units",
      ],
    ],
  ] as const) {
    await d.getByLabel("Tiling", { exact: true }).selectOption(tiling);
    await expect(d.locator("#lace-artwork")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    const each = await read();
    for (const e of each) {
      expect(words(e.brief), `${tiling} ${e.topic}`).toBeLessThanOrEqual(
        e.paired ? pairedBriefWords : 20,
      );
      expect(words(e.more), `${tiling} ${e.topic}`).toBeLessThanOrEqual(
        moreWords,
      );
    }
    const all = each.map((e) => `${e.brief} ${e.more}`).join(" ");
    for (const limit of limits) expect(all, tiling).toContain(limit);
    // Each motif's size help, shown only under its Shape, fits in this
    // tiling and states the range the engine admits.
    for (const [motif, label, range] of [
      ["petals", "Fullness", ["(0)", "(1)"]],
      ["leaves", "Fullness", ["(0)", "(1)"]],
      ["rings", "Ring radius", ["0.1–1"]],
      ["loop", "Loop size", ["0.1–1", "up to 16 terms"]],
    ] as const) {
      await d.getByLabel("Shape", { exact: true }).selectOption(motif);
      const size = (await read()).find((e) => e.topic === `About ${label}`)!;
      expect(words(size.brief), `${tiling} ${motif}`).toBeLessThanOrEqual(20);
      expect(words(size.more), `${tiling} ${motif}`).toBeLessThanOrEqual(
        moreWords,
      );
      for (const limit of range)
        expect(`${size.brief} ${size.more}`, motif).toContain(limit);
    }
    await d.getByLabel("Shape", { exact: true }).selectOption("star");
  }
});

test("complex loom help fits both tiers in every source family", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await page
    .getByRole("button", { name: "Open complex loom", exact: true })
    .click();
  const d = page.getByRole("dialog", { name: "The complex loom" });
  await expect(d.locator(".loom-panes")).toHaveAttribute("aria-busy", "false");
  await d.getByText("Sampling and limits", { exact: true }).click();
  for (const map of [
    "square",
    "power",
    "exp",
    "exp-power",
    "mobius",
    "joukowski",
    "fractional",
  ]) {
    await d.getByLabel("Complex map", { exact: true }).selectOption(map);
    await expect(d.locator(".loom-panes")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    if (
      map === "mobius" ||
      map === "joukowski" ||
      map === "fractional" ||
      map === "exp" ||
      map === "exp-power" ||
      map === "power"
    )
      await d.getByLabel("Motion", { exact: true }).selectOption("map");
    for (const family of ["rosette", "grid", "concentric", "curve"]) {
      await d.getByLabel("Source family", { exact: true }).selectOption(family);
      await expect(d.locator(".loom-panes")).toHaveAttribute(
        "aria-busy",
        "false",
      );
      const entries = await d.evaluate((root) =>
        Array.from(root.querySelectorAll(".help-toggle"), (toggle) => {
          const h = document.getElementById(
            toggle.getAttribute("aria-controls")!,
          )!;
          const brief = h.querySelector(".hint-brief")?.cloneNode(true) as
            HTMLElement | undefined;
          brief?.querySelector(".help-more")?.remove();
          return {
            topic: toggle.getAttribute("aria-label"),
            paired: !!toggle.closest(".pair"),
            brief: brief?.textContent ?? h.textContent ?? "",
            more: h.querySelector(".hint-more")?.textContent ?? "",
          };
        }),
      );
      expect(entries.length).toBeGreaterThan(5);
      for (const e of entries) {
        expect(words(e.brief), e.topic!).toBeLessThanOrEqual(
          e.paired ? 12 : 20,
        );
        expect(words(e.more), e.topic!).toBeLessThanOrEqual(60);
      }
    }
  }
});

test("curves that smooth themselves help fits both tiers and states the engine's limits", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page.locator('[data-shorten-example="0"]').click();
  const d = page.getByRole("dialog", { name: "Curves that smooth themselves" });
  const art = d.locator("#shorten-artwork");
  await expect(art).toHaveAttribute("aria-busy", "false");
  const read = () =>
    d.evaluate((root) =>
      Array.from(root.querySelectorAll(".help-toggle"), (toggle) => {
        const h = document.getElementById(
          toggle.getAttribute("aria-controls")!,
        )!;
        const brief = h.querySelector(".hint-brief")?.cloneNode(true) as
          HTMLElement | undefined;
        brief?.querySelector(".help-more")?.remove();
        return {
          topic: toggle.getAttribute("aria-label"),
          paired: !!toggle.closest(".pair"),
          brief: brief?.textContent ?? h.textContent ?? "",
          more: h.querySelector(".hint-more")?.textContent ?? "",
        };
      }),
    );
  const flower = await read();
  expect(flower.map((e) => e.topic)).toEqual([
    "About Seed",
    "About Petals",
    "About Petal depth",
    "About Ruffles",
    "About Ruffle depth",
    "About Phase",
    "About Loops",
    "About Spacing",
    "About Nest",
    "About View",
    "About Motion",
    "About Animation camera",
    "About Duration",
    "About Repeat",
    "About Pacing",
    "About Export resolution",
    "About Export quality",
    "About Line weight",
    // The player follows the settings: it is in the stage.
    "About Animation progress",
  ]);
  // The convex seed's own help, shown under another setting.
  await d.getByLabel("Seed", { exact: true }).selectOption("convex");
  await expect(art).toHaveAttribute("aria-busy", "false");
  const convex = (await read()).filter((e) =>
    ["About Lobes", "About Ripple"].includes(e.topic!),
  );
  expect(convex).toHaveLength(2);
  // Your loop's own help: the example leaf until one is drawn.
  await d.getByLabel("Seed", { exact: true }).selectOption("loop");
  await expect(art).toHaveAttribute("aria-busy", "false", { timeout: 30_000 });
  const loop = (await read()).filter((e) => e.topic === "About Your loop");
  expect(loop).toHaveLength(1);
  const entries = [...flower, ...convex, ...loop];
  for (const e of entries) {
    expect(words(e.brief), e.topic!).toBeLessThanOrEqual(
      e.paired ? pairedBriefWords : 20,
    );
    expect(words(e.more), e.topic!).toBeLessThanOrEqual(moreWords);
  }
  // The help states the limits the engine enforces.
  const text = entries.map((e) => `${e.brief} ${e.more}`).join(" ");
  for (const limit of [
    "2–12",
    "8–64",
    "at most 0.9",
    "1/16",
    "1/70",
    "1–48",
    "0.1–3,600",
    "7,200",
    "√(A₀/A)",
    "4,096",
  ])
    expect(text).toContain(limit);
});

test("three-body help fits both tiers and states the engine's limits", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page.locator('[data-threebody-example="0"]').click();
  const d = page.getByRole("dialog", { name: "Three bodies" });
  await expect(d.locator("#threebody-artwork")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const entries = await d.evaluate((root) =>
    Array.from(root.querySelectorAll(".help-toggle"), (toggle) => {
      const h = document.getElementById(toggle.getAttribute("aria-controls")!)!;
      const brief = h.querySelector(".hint-brief")?.cloneNode(true) as
        HTMLElement | undefined;
      brief?.querySelector(".help-more")?.remove();
      return {
        topic: toggle.getAttribute("aria-label"),
        paired: !!toggle.closest(".pair"),
        brief: brief?.textContent ?? h.textContent ?? "",
        more: h.querySelector(".hint-more")?.textContent ?? "",
      };
    }),
  );
  const bodies = [1, 2, 3].flatMap((i) => [
    `About Body ${i} mass`,
    `About Body ${i} position x`,
    `About Body ${i} position y`,
    `About Body ${i} velocity x`,
    `About Body ${i} velocity y`,
  ]);
  expect(entries.map((e) => e.topic)).toEqual([
    "About Configuration",
    "About Compare with a twin",
    "About Speed",
    "About Export resolution",
    "About Export quality",
    "About Trail",
    "About Trail length",
    "About Frame",
    ...bodies,
    "About Duration",
    "About Line weight",
    // The player follows the settings: it is in the stage.
    "About Animation progress",
  ]);
  for (const e of entries) {
    expect(words(e.brief), e.topic!).toBeLessThanOrEqual(
      e.paired ? pairedBriefWords : 20,
    );
    expect(words(e.more), e.topic!).toBeLessThanOrEqual(moreWords);
  }
  // The help and the editor's note state the limits the engine enforces,
  // the note's second tier one click away.
  await d
    .locator(".threebody-units")
    .getByRole("button", { name: "Show more" })
    .click();
  await expect(d.locator("#threebody-units-more")).toBeVisible();
  const text = [
    ...entries.map((e) => `${e.brief} ${e.more}`),
    await d.locator("#threebody-units-more").textContent(),
  ].join(" ");
  for (const limit of [
    "at least 1e−9",
    "total 1",
    "±100",
    "at most 100",
    "up to 10,000",
    "0.0001",
    "200,000",
    "20,000,000",
    "64 MiB",
    "1e−6",
    "0.01–100",
    "0.01–10,000",
    "closer than 0.001",
    "√(L³/GM)",
  ])
    expect(text).toContain(limit);
});

test("zoetrope help fits both tiers and states the engine's limits", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page
    .locator('[data-example-title="A figure-eight in a slotted drum"]')
    .click();
  const d = page.getByRole("dialog", { name: "A three-body zoetrope" });
  await expect(d.locator("#zoetrope-artwork")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const entries = await d.evaluate((root) =>
    Array.from(root.querySelectorAll(".help-toggle"), (toggle) => {
      const h = document.getElementById(toggle.getAttribute("aria-controls")!)!;
      const brief = h.querySelector(".hint-brief")?.cloneNode(true) as
        HTMLElement | undefined;
      brief?.querySelector(".help-more")?.remove();
      return {
        topic: toggle.getAttribute("aria-label"),
        paired: !!toggle.closest(".pair"),
        brief: brief?.textContent ?? h.textContent ?? "",
        more: h.querySelector(".hint-more")?.textContent ?? "",
      };
    }),
  );
  expect(entries.map((e) => e.topic)).toEqual([
    "About Turns a second",
    "About Direction",
    "About Light",
    "About Turns in the movie",
    "About Export resolution",
    "About Export quality",
    "About Pictures",
    "About First picture at",
    "About Figure",
    "About Mark size",
    "About Orbit line",
    "About Margin",
    "About Color each body",
    "About Drum radius",
    "About Picture height",
    "About Slit width",
    "About Slit height",
    "About Gap",
    "About Wall",
    "About Eye distance",
    "About Eye height",
    "About Light inside",
    // The player follows the settings: it is in the stage.
    "About Animation progress",
  ]);
  for (const e of entries) {
    expect(words(e.brief), e.topic!).toBeLessThanOrEqual(
      e.paired ? pairedBriefWords : 20,
    );
    expect(words(e.more), e.topic!).toBeLessThanOrEqual(moreWords);
  }
  const text = entries.map((e) => `${e.brief} ${e.more}`).join(" ");
  for (const limit of [
    "0.01–10",
    "1–4,800",
    "3 or more",
    "At most 100,000",
    "from 0 to one period",
    "outside the drum",
    "0 leaves it out",
    "can pass 1,000,000 mm",
    "outside, at most 1,000,000",
  ])
    expect(text).toContain(limit);
});

test("Mandelbrot and Julia help fits both tiers and states the engine's limits", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page.locator('[data-escape-example="0"]').click();
  const d = page.getByRole("dialog", { name: "Mandelbrot and Julia sets" });
  await expect(d.locator('[data-pane="dynamical"]')).toHaveAttribute(
    "data-status",
    /final|stopped/,
  );
  const entries = await d.evaluate((root) =>
    Array.from(root.querySelectorAll(".help-toggle"), (toggle) => {
      const h = document.getElementById(toggle.getAttribute("aria-controls")!)!;
      const brief = h.querySelector(".hint-brief")?.cloneNode(true) as
        HTMLElement | undefined;
      brief?.querySelector(".help-more")?.remove();
      return {
        topic: toggle.getAttribute("aria-label"),
        paired: !!toggle.closest(".pair"),
        brief: brief?.textContent ?? h.textContent ?? "",
        more: h.querySelector(".hint-more")?.textContent ?? "",
      };
    }),
  );
  expect(entries.map((e) => e.topic)).toEqual([
    "About Re c",
    "About Im c",
    "About Iterations",
    "About Palette",
    "About Show the orbit",
    "About Motion",
    "About End Re c",
    "About End Im c",
    "About Animation camera",
    "About Duration",
    "About Export resolution",
    "About Export quality",
    "About Budget per view",
    // The player follows the panes: it is in the stage.
    "About Animation progress",
  ]);
  for (const e of entries) {
    expect(words(e.brief), e.topic!).toBeLessThanOrEqual(
      e.paired ? pairedBriefWords : 20,
    );
    expect(words(e.more), e.topic!).toBeLessThanOrEqual(moreWords);
  }
  const text = entries.map((e) => `${e.brief} ${e.more}`).join(" ");
  for (const limit of [
    "at most 4 from 0",
    "from 1 to 60 seconds",
    "at most 1500 × 1140",
    "1,000 M",
  ])
    expect(text).toContain(limit);
});

test("Newton basin help fits both tiers and states the engine's limits", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page.locator('[data-newton-example="0"]').click();
  const d = page.getByRole("dialog", { name: "Newton basins" });
  await expect(d.locator('[data-pane="newton"]')).toHaveAttribute(
    "data-status",
    /final|stopped/,
  );
  const entries = await d.evaluate((root) =>
    Array.from(root.querySelectorAll(".help-toggle"), (toggle) => {
      const h = document.getElementById(toggle.getAttribute("aria-controls")!)!;
      const brief = h.querySelector(".hint-brief")?.cloneNode(true) as
        HTMLElement | undefined;
      brief?.querySelector(".help-more")?.remove();
      return {
        topic: toggle.getAttribute("aria-label"),
        paired: !!toggle.closest(".pair"),
        brief: brief?.textContent ?? h.textContent ?? "",
        more: h.querySelector(".hint-more")?.textContent ?? "",
      };
    }),
  );
  const roots = [1, 2, 3].flatMap((i) => [
    `About Re r${"₀₁₂₃"[i]}`,
    `About Im r${"₀₁₂₃"[i]}`,
  ]);
  expect(entries.map((e) => e.topic)).toEqual([
    ...roots,
    "About Iterations",
    "About Palette",
    "About Show the orbit",
    ...roots.map((r) => r.replace("About ", "About End ")),
    "About Duration",
    "About Export resolution",
    "About Export quality",
    "About Budget per view",
    // The player follows the plane: it is in the stage.
    "About Animation progress",
  ]);
  for (const e of entries) {
    expect(words(e.brief), e.topic!).toBeLessThanOrEqual(
      e.paired ? pairedBriefWords : 20,
    );
    expect(words(e.more), e.topic!).toBeLessThanOrEqual(moreWords);
  }
  const text = entries.map((e) => `${e.brief} ${e.more}`).join(" ");
  for (const limit of [
    "within ±4",
    "from 1 to 60 seconds",
    "at most 1500 × 1140",
    "1,000 M",
  ])
    expect(text).toContain(limit);
});

test("recursive geometry help fits both tiers and states the engine's limits", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page.locator('[data-recursive-example="0"]').click();
  // The dialog is named for its figure.
  const d = page.getByRole("dialog", {
    name: /The (Sierpiński triangle|Koch snowflake)/,
  });
  await expect(d.locator("#recursive-artwork")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const read = () =>
    d.evaluate((root) =>
      Array.from(root.querySelectorAll(".help-toggle"), (toggle) => {
        const h = document.getElementById(
          toggle.getAttribute("aria-controls")!,
        )!;
        const brief = h.querySelector(".hint-brief")?.cloneNode(true) as
          HTMLElement | undefined;
        brief?.querySelector(".help-more")?.remove();
        return {
          topic: toggle.getAttribute("aria-label"),
          paired: !!toggle.closest(".pair"),
          brief: brief?.textContent ?? h.textContent ?? "",
          more: h.querySelector(".hint-more")?.textContent ?? "",
        };
      }),
    );
  const triangle = await read();
  expect(triangle.map((e) => e.topic)).toEqual([
    "About following the selection",
    "About Figure",
    "About Generation",
    "About Ratio",
    "About Duration",
    "About Repeat",
    "About Export resolution",
    "About Export quality",
    "About Line weight",
    "About Animation progress",
  ]);
  // The snowflake's generation has its own range, and no ratio.
  await d.getByLabel("Figure", { exact: true }).selectOption("koch");
  const snowflake = (await read()).filter(
    (e) => e.topic === "About Generation",
  );
  for (const e of [...triangle, ...snowflake]) {
    expect(words(e.brief), e.topic!).toBeLessThanOrEqual(
      e.paired ? pairedBriefWords : 20,
    );
    expect(words(e.more), e.topic!).toBeLessThanOrEqual(moreWords);
  }
  const text = [...triangle, ...snowflake]
    .map((e) => `${e.brief} ${e.more}`)
    .join(" ");
  for (const limit of [
    "0 to 13",
    "0 to 10",
    "from 1/4 to 1/2",
    "0.1 to 3,600 seconds",
    "1,594,323 at 13",
    "3,145,728 at 10",
    "256 MiB",
  ])
    expect(text).toContain(limit);
});

// The oloid's print help under both kinds of print: both tiers within their
// limits, and the limits the engine enforces stated.
test("oloid print help fits both tiers and states the engine's limits", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page.locator('[data-oloid-example="0"]').click();
  await page
    .getByRole("dialog", { name: "The rolling oloid" })
    .getByRole("button", { name: "Make physical…" })
    .click();
  const w = page.getByRole("dialog", { name: "An oloid that rolls" });
  await expect(w.locator(".paths-verdict")).toBeVisible({ timeout: 60_000 });
  const read = () =>
    w.evaluate((root) =>
      Array.from(root.querySelectorAll(".help-toggle"), (toggle) => {
        const h = document.getElementById(
          toggle.getAttribute("aria-controls")!,
        )!;
        const brief = h.querySelector(".hint-brief")?.cloneNode(true) as
          HTMLElement | undefined;
        brief?.querySelector(".help-more")?.remove();
        return {
          topic: toggle.getAttribute("aria-label"),
          paired: !!toggle.closest(".pair"),
          brief: brief?.textContent ?? h.textContent ?? "",
          more: h.querySelector(".hint-more")?.textContent ?? "",
        };
      }),
    );
  await w.getByLabel("Fit the pins to the size", { exact: true }).uncheck();
  const halves = await read();
  expect(halves.map((e) => e.topic)).toEqual([
    "About Circle radius (mm)",
    "About Print as",
    "About fitting the pins",
    "About Pin diameter (mm)",
    "About Hole depth (mm)",
    "About Pin clearance (mm)",
    "About Surface tolerance (mm)",
    "About Printer",
  ]);
  await w.getByLabel("Print as", { exact: true }).selectOption("whole");
  const whole = await read();
  expect(whole.map((e) => e.topic)).toEqual([
    "About Circle radius (mm)",
    "About Print as",
    "About Rest on",
    "About Support angle (°)",
    "About Surface tolerance (mm)",
    "About Printer",
  ]);
  const all = [...halves, ...whole];
  for (const e of all) {
    expect(words(e.brief), e.topic!).toBeLessThanOrEqual(
      e.paired ? pairedBriefWords : 20,
    );
    expect(words(e.more), e.topic!).toBeLessThanOrEqual(moreWords);
  }
  const text = all.map((e) => `${e.brief} ${e.more}`).join(" ");
  for (const limit of [
    "at most 2,000 mm",
    "0.00001–10 mm",
    "0–10 mm",
    "0–90°",
    "above 0.25 mm",
  ])
    expect(text).toContain(limit);
});

// The zoetrope's print help: both tiers within their limits, and the limits
// the engine enforces stated. The thickest tile named is what the engine
// allows the opening drum.
test("zoetrope print help fits both tiers and states the engine's limits", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page
    .locator(
      '[data-threebody-example][data-example-title="A figure-eight in a slotted drum"]',
    )
    .click();
  await page
    .getByRole("dialog", { name: "A three-body zoetrope" })
    .getByRole("button", { name: "Make physical…" })
    .click();
  const w = page.getByRole("dialog", { name: "A zoetrope to print" });
  await expect(w.locator(".paths-verdict")).toBeVisible({ timeout: 60_000 });
  const all = await w.evaluate((root) =>
    Array.from(root.querySelectorAll(".help-toggle"), (toggle) => {
      const h = document.getElementById(toggle.getAttribute("aria-controls")!)!;
      const brief = h.querySelector(".hint-brief")?.cloneNode(true) as
        HTMLElement | undefined;
      brief?.querySelector(".help-more")?.remove();
      return {
        topic: toggle.getAttribute("aria-label"),
        paired: !!toggle.closest(".pair"),
        brief: brief?.textContent ?? h.textContent ?? "",
        more: h.querySelector(".hint-more")?.textContent ?? "",
      };
    }),
  );
  expect(all.map((e) => e.topic)).toEqual([
    "About Tile thickness (mm)",
    "About Ink height (mm)",
    "About Tile clearance (mm)",
    "About Spindle diameter (mm)",
    "About Spindle clearance (mm)",
    "About Printer",
  ]);
  for (const e of all) {
    expect(words(e.brief), e.topic!).toBeLessThanOrEqual(
      e.paired ? pairedBriefWords : 20,
    );
    expect(words(e.more), e.topic!).toBeLessThanOrEqual(moreWords);
  }
  const text = all.map((e) => `${e.brief} ${e.more}`).join(" ");
  expect(text).toContain("about 2.3 mm thick in the opening drum");
  expect(text.match(/above 0 mm|0 mm or more/g)).toHaveLength(5);
  const thick = w.getByLabel("Tile thickness (mm)", { exact: true });
  await thick.fill("2.4");
  await thick.blur();
  await w.getByRole("button", { name: "Prepare print" }).click();
  await expect(w.locator(".workspace-panel")).toContainText(
    "it can be 2.35 mm or less",
  );
  expect(text).toContain("about 0.4 mm in the opening drum");
  await thick.fill("2");
  await thick.blur();
  const loose = w.getByLabel("Tile clearance (mm)", { exact: true });
  await loose.fill("0.5");
  await loose.blur();
  await w.getByRole("button", { name: "Prepare print" }).click();
  await expect(w.locator(".workspace-panel")).toContainText(
    /this loose clear of the ink: it can be 0\.4\d* mm or less/,
  );
});

// The Menger study's help and its workshop's: both tiers within their
// limits, and the limits the engine enforces stated.
test("recursive solid help fits both tiers and states the engine's limits", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page.locator('[data-solid-example="0"]').click();
  const d = page.getByRole("dialog", { name: "The Menger construction" });
  await expect(d.locator("#recursive-solid-artwork")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const read = (root: Locator) =>
    root.evaluate((root) =>
      Array.from(root.querySelectorAll(".help-toggle"), (toggle) => {
        const h = document.getElementById(
          toggle.getAttribute("aria-controls")!,
        )!;
        const brief = h.querySelector(".hint-brief")?.cloneNode(true) as
          HTMLElement | undefined;
        brief?.querySelector(".help-more")?.remove();
        return {
          topic: toggle.getAttribute("aria-label"),
          paired: !!toggle.closest(".pair"),
          brief: brief?.textContent ?? h.textContent ?? "",
          more: h.querySelector(".hint-more")?.textContent ?? "",
        };
      }),
    );
  const study = await read(d);
  expect(study.map((e) => e.topic)).toEqual([
    "About Generation",
    "About Duration",
    "About Repeat",
    "About Camera while playing",
    "About Export resolution",
    "About Export quality",
    "About Animation progress",
  ]);
  await d.getByRole("button", { name: "Make physical…" }).click();
  const w = page.getByRole("dialog", { name: "A finite Menger solid" });
  await expect(w.locator(".paths-verdict")).toBeVisible({ timeout: 60_000 });
  const print = await read(w);
  expect(print.map((e) => e.topic)).toEqual([
    "About Cube edge (mm)",
    "About Stand on",
    "About the disk base",
    "About Base thickness (mm)",
    "About Sink into the base (mm)",
    "About Base margin (mm)",
    "About Printer",
  ]);
  const all = [...study, ...print];
  for (const e of all) {
    expect(words(e.brief), e.topic!).toBeLessThanOrEqual(
      e.paired ? pairedBriefWords : 20,
    );
    expect(words(e.more), e.topic!).toBeLessThanOrEqual(moreWords);
  }
  const text = all.map((e) => `${e.brief} ${e.more}`).join(" ");
  for (const limit of [
    "0–4",
    "0.1–3,600",
    "at most 2,000 mm",
    "0.4–20 mm",
    "0.1–10 mm",
    "0–50 mm",
  ])
    expect(text).toContain(limit);
});

test("spatial three-body help fits both tiers and states the engine's limits", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page.locator('[data-threebody-example="0"]').click();
  const d = page.getByRole("dialog", { name: "Three bodies in space" });
  await expect(d.locator("#threebody-space-artwork")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const entries = await d.evaluate((root) =>
    Array.from(root.querySelectorAll(".help-toggle"), (toggle) => {
      const h = document.getElementById(toggle.getAttribute("aria-controls")!)!;
      const brief = h.querySelector(".hint-brief")?.cloneNode(true) as
        HTMLElement | undefined;
      brief?.querySelector(".help-more")?.remove();
      return {
        topic: toggle.getAttribute("aria-label"),
        paired: !!toggle.closest(".pair"),
        brief: brief?.textContent ?? h.textContent ?? "",
        more: h.querySelector(".hint-more")?.textContent ?? "",
      };
    }),
  );
  const bodies = [1, 2, 3].flatMap((i) => [
    `About Body ${i} mass`,
    ...["position", "velocity"].flatMap((kind) =>
      ["x", "y", "z"].map((axis) => `About Body ${i} ${kind} ${axis}`),
    ),
  ]);
  expect(entries.map((e) => e.topic)).toEqual([
    "About Configuration",
    "About Speed",
    "About Camera while playing",
    "About Export resolution",
    "About Export quality",
    "About Trail",
    "About Trail length",
    "About Frame",
    "About The whole path, faintly",
    "About Connecting triangle",
    "About The history's plane, faintly",
    ...bodies,
    "About Duration",
    "About Line weight",
    // The player follows the settings: it is in the stage.
    "About Animation progress",
  ]);
  for (const e of entries) {
    expect(words(e.brief), e.topic!).toBeLessThanOrEqual(
      e.paired ? pairedBriefWords : 20,
    );
    expect(words(e.more), e.topic!).toBeLessThanOrEqual(moreWords);
  }
  await d
    .locator(".threebody-units")
    .getByRole("button", { name: "Show more" })
    .click();
  await expect(d.locator("#threebody-space-units-more")).toBeVisible();
  const text = [
    ...entries.map((e) => `${e.brief} ${e.more}`),
    await d.locator("#threebody-space-units-more").textContent(),
  ].join(" ");
  for (const limit of [
    "at least 1e−9",
    "total 1",
    "±100",
    "at most 100",
    "up to 10,000",
    "0.0001",
    "200,000",
    "20,000,000",
    "64 MiB",
    "1e−6",
    "0.01–100",
    "0.01–10,000",
    "closer than 0.001",
    "measured in space",
    "√(L³/GM)",
  ])
    expect(text).toContain(limit);
});

test("three-body twin help fits both tiers and states its limits", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page
    .locator(
      '[data-threebody-example][data-example-title="A figure-eight and its twin"]',
    )
    .click();
  const d = page.getByRole("dialog", { name: "Three bodies" });
  await expect(d.locator("#threebody-artwork")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const twin = [
    "About Compare with a twin",
    "About Body",
    "About Component",
    "About Twin size",
    "About Keep the center of mass and momentum",
  ];
  const entries = await d.evaluate(
    (root, topics) =>
      Array.from(root.querySelectorAll(".help-toggle"))
        .filter((t) => topics.includes(t.getAttribute("aria-label")!))
        .map((toggle) => {
          const h = document.getElementById(
            toggle.getAttribute("aria-controls")!,
          )!;
          const brief = h.querySelector(".hint-brief")?.cloneNode(true) as
            HTMLElement | undefined;
          brief?.querySelector(".help-more")?.remove();
          return {
            topic: toggle.getAttribute("aria-label"),
            paired: !!toggle.closest(".pair"),
            brief: brief?.textContent ?? h.textContent ?? "",
            more: h.querySelector(".hint-more")?.textContent ?? "",
          };
        }),
    twin,
  );
  expect(entries.map((e) => e.topic)).toEqual(twin);
  for (const e of entries) {
    expect(words(e.brief), e.topic!).toBeLessThanOrEqual(
      e.paired ? pairedBriefWords : 20,
    );
    expect(words(e.more), e.topic!).toBeLessThanOrEqual(moreWords);
  }
  const text = entries.map((e) => `${e.brief} ${e.more}`).join(" ");
  for (const limit of ["±0.1", "length units", "velocity units", "refused"])
    expect(text).toContain(limit);
});

test("surface engraving help states its scope within the sidebar word limits", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await choosePreset(page, { label: "A surface remembers its bending" });
  await expect(page.locator(".spatial-stage")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const entries = await helps(page);
  expect(entries.some((h) => h.topic === "About finite engraving")).toBe(true);
  for (const h of entries) {
    // A toggle whose help isn't in the page has nothing to measure.
    expect(h.missing, `${h.topic} controls a help in the page`).toBeNull();
    expect(words(h.essentials), h.topic).toBeLessThanOrEqual(
      h.paired ? pairedBriefWords : briefWords,
    );
    if (h.more !== null)
      expect(words(h.more), h.topic).toBeLessThanOrEqual(moreWords);
  }
});

// Show more and Show less are one toggle in one place: its label changing
// must never rewrap the essentials beside it, as a paired field's narrow
// help did (Ripple a beside Frequency m).
test("a tiered help's Show more toggle stays where it is when it becomes Show less", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/?study=4d");
  await choosePreset(page, { label: "Roots in star order" });
  const controls = page.locator(".tesseract-controls");
  const toggles = controls.locator(".help-toggle:visible");
  const count = await toggles.count();
  let tiered = 0;
  for (let i = 0; i < count; i++) {
    const toggle = toggles.nth(i);
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();
    const help = page.locator(
      `[id="${await toggle.getAttribute("aria-controls")}"]`,
    );
    const more = help.locator(".help-more");
    if ((await more.count()) === 0) {
      await toggle.click();
      continue;
    }
    tiered++;
    // Relative to its own help, since opening the rest can scroll the
    // sidebar.
    const at = () =>
      more.evaluate((e) => {
        const b = e.getBoundingClientRect(),
          h = e.closest(".hint")!.getBoundingClientRect();
        return { x: b.x - h.x, y: b.y - h.y };
      });
    const before = await at();
    await more.click();
    await expect(more).toHaveAccessibleName("Show less");
    const after = await at();
    const topic = await toggle.getAttribute("aria-label");
    expect([after.x, after.y], topic!).toEqual([before.x, before.y]);
    await more.click();
    await toggle.click();
  }
  expect(tiered).toBeGreaterThan(5);
});

test("the plaque workshop's help fits both tiers and states the engine's limits", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page.locator('[data-lace-example="0"]').click();
  const d = page.getByRole("dialog", { name: "Hyperbolic lace" });
  await expect(d.locator("#lace-artwork")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await d.getByRole("button", { name: "Make physical…" }).click();
  const w = d.locator("section.lace-workshop-controls");
  const read = () =>
    w.evaluate((root) =>
      Array.from(root.querySelectorAll(".help-toggle"), (toggle) => {
        const h = document.getElementById(
          toggle.getAttribute("aria-controls")!,
        )!;
        const brief = h.querySelector(".hint-brief")?.cloneNode(true) as
          HTMLElement | undefined;
        brief?.querySelector(".help-more")?.remove();
        return {
          topic: toggle.getAttribute("aria-label"),
          paired: !!toggle.closest(".pair"),
          brief: brief?.textContent ?? h.textContent ?? "",
          more: h.querySelector(".hint-more")?.textContent ?? "",
        };
      }),
    );
  const seen: Awaited<ReturnType<typeof read>> = [];
  const fits = async () => {
    const entries = await read();
    for (const e of entries) {
      expect(words(e.brief), e.topic!).toBeLessThanOrEqual(
        e.paired ? pairedBriefWords : 20,
      );
      expect(words(e.more), e.topic!).toBeLessThanOrEqual(moreWords);
    }
    seen.push(...entries);
    return entries;
  };
  expect((await fits()).map((e) => e.topic)).toEqual([
    "About Shape",
    "About Treatment",
    "About Diameter (mm)",
    "About Line width (mm)",
    "About Floor (mm)",
    "About Relief (mm)",
    "About Heights",
    "About Wall preset",
    "About Lines",
    "About Rim",
    "About removing features below the minimums",
    "About Face down",
    "About Back",
    "About Eye",
    "About Printer",
    "About Grid step (mm)",
  ]);
  // A hanging eye's fields (#764): a tab's root, then a hole's frame.
  await w.getByLabel("Eye", { exact: true }).selectOption("tab");
  expect((await fits()).map((e) => e.topic)).toEqual(
    expect.arrayContaining([
      "About Opening (mm)",
      "About Around it (mm)",
      "About Turn (°)",
      "About Root (mm)",
    ]),
  );
  await w.getByLabel("Eye", { exact: true }).selectOption("rim");
  expect((await fits()).map((e) => e.topic)).toContain("About Frame (mm)");
  await w.getByLabel("Eye", { exact: true }).selectOption("none");
  // Helps shown only under other settings: a disk's hidden keyhole (the
  // relief workshop's, whose tables are checked above), recessed depth,
  // and each rim's radius.
  await w.getByLabel("Back", { exact: true }).selectOption("keyhole");
  await w.getByText("Seat position and dimensions").click();
  await fits();
  await w.getByLabel("Back", { exact: true }).selectOption("bonded");
  await w.getByText("Hanger and spacers' places and dimensions").click();
  await fits();
  await w.getByLabel("Back", { exact: true }).selectOption("keyhole");
  await w.getByLabel("Treatment", { exact: true }).selectOption("recessed");
  await fits();
  for (const rim of ["rim", "crop"]) {
    await w.getByLabel("Rim", { exact: true }).selectOption(rim);
    await fits();
  }
  // A bowl's own fields.
  await w.getByLabel("Shape", { exact: true }).selectOption("bowl");
  await w.getByLabel("Foot (mm)", { exact: true }).fill("30");
  expect((await fits()).map((e) => e.topic)).toEqual(
    expect.arrayContaining([
      "About Plain band (mm)",
      "About Lip width (mm)",
      "About Foot (mm)",
      "About Stands on",
      "About Overhang limit (°)",
    ]),
  );
  const text = seen.map((e) => `${e.brief} ${e.more}`).join(" ");
  // physical/lace.go (validate), physical/field.go (DefaultLimits) and
  // the automatic grid step.
  for (const limit of [
    "10–300 mm",
    "above 0, at most 20 mm",
    "0–20 mm; 0 is openwork",
    "0.05–0.98",
    "0.05–0.95",
    "0.05–1 mm",
    "empty chooses 0.2 mm",
    "4,000,000 field nodes",
    "2 or 3 mm",
    "never shrunk",
    // physical/eye.go (eyeRefusal).
    "above 0, at most 300 mm",
    "Above 0, at most 300 mm",
    "needs a clean rim or crop",
    "a third of the way to the crown",
    "at most 20 mm more",
    "At least 10 mm",
    "20–80°",
    "twice the relief and 8 mm",
  ])
    expect(text).toContain(limit);
});

test("the path workshop's help fits both tiers and states the engine's limits", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("/?study=4d");
  await choosePreset(page, { label: "Rings from a sphere" });
  await page
    .locator(".app:visible")
    .getByRole("button", { name: "Make physical…" })
    .click();
  const w = page.getByRole("dialog", { name: "A printable sculpture" });
  await expect(w.locator(".paths-view")).toHaveAttribute("aria-busy", "false", {
    timeout: 60_000,
  });
  await expect(w.locator(".paths-verdict")).toBeVisible();
  const read = () =>
    w.locator(".paths-controls").evaluate((root) =>
      Array.from(root.querySelectorAll(".help-toggle"), (toggle) => {
        const h = document.getElementById(
          toggle.getAttribute("aria-controls")!,
        )!;
        const brief = h.querySelector(".hint-brief")?.cloneNode(true) as
          HTMLElement | undefined;
        brief?.querySelector(".help-more")?.remove();
        return {
          topic: toggle.getAttribute("aria-label"),
          paired: !!toggle.closest(".pair"),
          brief: brief?.textContent ?? h.textContent ?? "",
          more: h.querySelector(".hint-more")?.textContent ?? "",
        };
      }),
    );
  const seen: Awaited<ReturnType<typeof read>> = [];
  const fits = async () => {
    const entries = await read();
    for (const e of entries) {
      expect(words(e.brief), e.topic!).toBeLessThanOrEqual(
        e.paired ? pairedBriefWords : 20,
      );
      expect(words(e.more), e.topic!).toBeLessThanOrEqual(moreWords);
    }
    seen.push(...entries);
    return entries;
  };
  expect((await fits()).map((e) => e.topic)).toEqual([
    "About Size (mm)",
    "About Tube diameter (mm)",
    "About Clearance (mm)",
    "About Path error (mm)",
    "About Pieces to print",
    "About Construction",
    "About Grid step (mm)",
    "About the disk base",
    "About Printer",
  ]);
  // The base's own helps show only with a base.
  await w.getByRole("checkbox", { name: "Stand on a disk base" }).check();
  await fits();
  const text = seen.map((e) => `${e.brief} ${e.more}`).join(" ");
  // physical/pathsolid.go (validate) and the automatic grid step.
  for (const limit of [
    "10–300 mm",
    "0.4–20 mm, at most half the size",
    "0.1–20 mm",
    "0.002–0.5 mm",
    "At most a quarter of the diameter",
    "0.05–2 mm; empty chooses it",
    "At most half the diameter",
    "0.4–20 mm",
    "up to the tube's diameter",
    "0–50 mm",
    "never shrunk",
  ])
    expect(text).toContain(limit);
});

test("the 4D workshops' help fits both tiers and states the engine's limits", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const seen: { topic: string | null; brief: string; more: string }[] = [];
  const read = (w: Locator) =>
    w.locator(".paths-controls").evaluate((root) =>
      Array.from(root.querySelectorAll(".help-toggle"), (toggle) => {
        const h = document.getElementById(
          toggle.getAttribute("aria-controls")!,
        )!;
        const brief = h.querySelector(".hint-brief")?.cloneNode(true) as
          HTMLElement | undefined;
        brief?.querySelector(".help-more")?.remove();
        return {
          topic: toggle.getAttribute("aria-label"),
          paired: !!toggle.closest(".pair"),
          brief: brief?.textContent ?? h.textContent ?? "",
          more: h.querySelector(".hint-more")?.textContent ?? "",
        };
      }),
    );
  const fits = async (w: Locator) => {
    const entries = await read(w);
    for (const e of entries) {
      expect(words(e.brief), e.topic!).toBeLessThanOrEqual(
        e.paired ? pairedBriefWords : 20,
      );
      expect(words(e.more), e.topic!).toBeLessThanOrEqual(moreWords);
    }
    seen.push(...entries);
    return entries.map((e) => e.topic);
  };
  const open = async (example: string, title: string) => {
    await page.goto("/?study=4d");
    await choosePreset(page, { label: example });
    await page
      .locator(".app:visible")
      .getByRole("button", { name: "Make physical…" })
      .click();
    const w = page.getByRole("dialog", { name: title });
    await expect(w.locator(".paths-verdict")).toBeVisible({ timeout: 90_000 });
    return w;
  };
  // A section, then on a disk base.
  const s = await open("A tesseract meeting its dual", "A true section");
  expect(await fits(s)).toEqual([
    "About Section of",
    "About Size (mm)",
    "About Orientation",
    "About the disk base",
    "About Printer",
  ]);
  await s.getByRole("checkbox", { name: "Stand on a disk base" }).check();
  expect(await fits(s)).toEqual([
    "About Section of",
    "About Size (mm)",
    "About Orientation",
    "About the disk base",
    "About Base thickness (mm)",
    "About Sink into the base (mm)",
    "About Base margin (mm)",
    "About Printer",
  ]);
  // A framework offering its members.
  const f = await open(
    "Cube within a cube, and its dual",
    "A projected framework",
  );
  expect(await fits(f)).toEqual([
    "About Size (mm)",
    "About Tube diameter (mm)",
    "About Clearance (mm)",
    "About Print",
    "About Where the shadow crosses",
    "About On the bed",
    "About Grid step (mm)",
    "About the disk base",
    "About Printer",
  ]);
  const text = seen.map((e) => `${e.brief} ${e.more}`).join(" ");
  // physical/section.go, surfacebase.go and pathsolid.go (validate), and
  // the crossing policy (framework.go).
  for (const limit of [
    "10–300 mm",
    "0.4–20 mm",
    "0.1–10 mm, at most the base's thickness",
    "0–50 mm",
    "45° of vertical",
    "never shrunk",
    "never needs a ring",
    "meet in four dimensions",
    "neck as thick as the minimum tube",
    "a near miss still fails",
    "Edges apart near their vertices",
  ])
    expect(text).toContain(limit);
});

test("the relief workshop's help fits both tiers and states the engine's limits", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await page.getByRole("button", { name: "Make physical…" }).click();
  const w = page.getByRole("dialog", { name: "A printable relief" });
  await expect(w.getByRole("status")).toContainText("Prepared", {
    timeout: 60_000,
  });
  const read = () =>
    w.locator(".lace-workshop-controls").evaluate((root) =>
      Array.from(root.querySelectorAll(".help-toggle"), (toggle) => {
        const h = document.getElementById(
          toggle.getAttribute("aria-controls")!,
        )!;
        const brief = h.querySelector(".hint-brief")?.cloneNode(true) as
          HTMLElement | undefined;
        brief?.querySelector(".help-more")?.remove();
        return {
          topic: toggle.getAttribute("aria-label"),
          paired: !!toggle.closest(".pair"),
          brief: brief?.textContent ?? h.textContent ?? "",
          more: h.querySelector(".hint-more")?.textContent ?? "",
        };
      }),
    );
  const seen: Awaited<ReturnType<typeof read>> = [];
  const fits = async () => {
    const entries = await read();
    for (const e of entries) {
      expect(words(e.brief), e.topic!).toBeLessThanOrEqual(
        e.paired ? pairedBriefWords : 20,
      );
      expect(words(e.more), e.topic!).toBeLessThanOrEqual(moreWords);
    }
    seen.push(...entries);
    return entries;
  };
  expect((await fits()).map((e) => e.topic)).toEqual([
    "About Treatment",
    "About Diameter (mm)",
    "About Line width (mm)",
    "About Floor (mm)",
    "About Relief (mm)",
    "About Heights",
    "About Wall preset",
    "About Lines",
    "About Construction lines",
    "About Rim",
    "About Disk radius",
    "About removing features below the minimums",
    "About Face down",
    "About Back",
    "About Printer",
    "About Tolerance (mm)",
    "About Grid step (mm)",
  ]);
  // The rises, shown once an evolute's normals climb.
  await w
    .getByLabel("Heights", { exact: true })
    .selectOption({ label: "Rise to the centers of curvature" });
  expect((await fits()).map((e) => e.topic)).toEqual(
    expect.arrayContaining([
      "About Low rise (mm)",
      "About High rise (mm)",
      "About Climb",
    ]),
  );
  // Where lines crowd, in place of the flat relief's own (#774).
  await w.getByLabel("Heights", { exact: true }).selectOption("crowd");
  expect((await fits()).map((e) => e.topic)).toEqual([
    "About Treatment",
    "About Diameter (mm)",
    "About Floor (mm)",
    "About Heights",
    "About High rise (mm)",
    "About Blur radius (mm)",
    "About Height from density",
    "About Full height (× even)",
    "About Lines are",
    "About Disk radius",
    "About Back",
    "About Printer",
    "About Grid step (mm)",
  ]);
  await w.getByLabel("Heights", { exact: true }).selectOption("centers");
  // Its landings, once it is cut into them.
  await w.getByLabel("Climb", { exact: true }).selectOption("terraces");
  expect((await fits()).map((e) => e.topic)).toEqual(
    expect.arrayContaining(["About Climb", "About Landings"]),
  );
  // And their filaments, once assigned (#770).
  await w.getByRole("checkbox", { name: "Assign filaments" }).check();
  expect((await fits()).map((e) => e.topic)).toEqual(
    expect.arrayContaining([
      "About assigning filaments",
      "About Coloring",
      "About Frame",
      "About Floor filament",
      "About Band 2 starts at",
      "About Band 3 filament",
    ]),
  );
  // Recessed depth is shown only under its treatment.
  await w.getByLabel("Treatment", { exact: true }).selectOption("recessed");
  await fits();
  // A hidden keyhole's controls, shown once Back is a keyhole; the spread
  // once it has two seats.
  await w.getByLabel("Back", { exact: true }).selectOption("keyhole");
  await w.getByLabel("Seats", { exact: true }).selectOption("2");
  expect((await fits()).map((e) => e.topic)).toEqual(
    expect.arrayContaining([
      "About Seats",
      "About Spread (mm)",
      "About Thicken the back",
      "About Fastener",
      "About Head (mm)",
      "About Head height (mm)",
      "About Shank (mm)",
      "About Standoff (mm)",
      "About Fit a side (mm)",
      "About Slide (mm)",
      "About Lip (mm)",
      "About Residual floor (mm)",
      "About Turn on the wall (°)",
      "About Seat x (mm)",
      "About Entry (mm)",
      "About Standoff window (mm)",
      "About Sag allowance (mm)",
    ]),
  );
  // A bonded hanger's own controls (#763).
  await w.getByLabel("Back", { exact: true }).selectOption("bonded");
  await w.getByText("Hanger and spacers' places and dimensions").click();
  expect((await fits()).map((e) => e.topic)).toEqual(
    expect.arrayContaining([
      "About Bond (mm)",
      "About Spacer diameter (mm)",
      "About Spacer spread (mm)",
      "About Spacer height (mm)",
      "About Spacers x (mm)",
    ]),
  );
  const text = seen.map((e) => `${e.brief} ${e.more}`).join(" ");
  // physical/planar.go (validate), physical/field.go (DefaultLimits) and
  // the automatic grid step and tolerance.
  for (const limit of [
    "10–300 mm",
    "above 0, at most 20 mm",
    "0–20 mm; 0 is openwork",
    "0.001–1 mm; empty is 0.05 mm",
    "0.05–1 mm",
    "empty chooses 0.2 mm",
    "4,000,000 field nodes",
    "2 or 3 mm",
    "never shrunk",
    "empty is the whole drawing",
    // physical/climb.go (validate).
    "The curve's and frame's rise: above 0, at most 20 mm",
    "above the low rise, at most 2,000 mm",
    "An evolute's normals rise",
    "a caustic's rays to their real contacts",
    "Incident light stays low",
    "need raised lines and a floor, and print face up",
    "The curve alone can rise by how sharply it turns",
    "The rise at full density: above 0, at most 2,000 mm",
    "a radius of 0.2–300 mm",
    "Above 0, at most 10,000",
    "empty takes a sixth of the blur, at most 0.5 mm",
    "How many landings, an equal rise apart: 2–1,000",
    // physical/keyhole.go (validate) and keyhole.ts (mountProblem).
    "above 0, at most 300 mm",
    "at most 300 mm; empty is mid-window",
    "Clearance a side, above 0 mm",
    "0 mm or more",
    "Each within 300 mm of the center",
    "Each must stay within 300 mm; the throat narrower than the entry and the chamber wider",
    "Less than the chamber's depth",
    "more than the entry's radius, at most 300 mm",
    "a floor thinner than the seat's backing is refused",
    "Openwork keeps a flat back; face down takes only the hanger",
    // physical/fitting.go (validateBonded).
    "Adhesive layer under every part, assumed: 0 to 300 mm",
    "Each spacer's diameter: above 0, at most 300 mm",
    "More than their diameter, at most 300 mm",
    "empty matches the hanger",
  ])
    expect(text).toContain(limit);
});

test("a fractal relief's help fits both tiers and states the engine's limits", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const w = page.getByRole("dialog", { name: "A printable relief" });
  const read = () =>
    w.locator(".lace-workshop-controls").evaluate((root) =>
      Array.from(root.querySelectorAll(".help-toggle"), (toggle) => {
        const h = document.getElementById(
          toggle.getAttribute("aria-controls")!,
        )!;
        const brief = h.querySelector(".hint-brief")?.cloneNode(true) as
          HTMLElement | undefined;
        brief?.querySelector(".help-more")?.remove();
        return {
          topic: toggle.getAttribute("aria-label"),
          paired: !!toggle.closest(".pair"),
          brief: brief?.textContent ?? h.textContent ?? "",
          more: h.querySelector(".hint-more")?.textContent ?? "",
        };
      }),
    );
  const seen: Awaited<ReturnType<typeof read>> = [];
  const fits = async () => {
    const entries = await read();
    for (const e of entries) {
      expect(words(e.brief), e.topic!).toBeLessThanOrEqual(
        e.paired ? pairedBriefWords : 20,
      );
      expect(words(e.more), e.topic!).toBeLessThanOrEqual(moreWords);
    }
    seen.push(...entries);
    return entries.map((e) => e.topic);
  };
  // The relief's own settings, without a study's lines.
  const plaque = [
    "About Treatment",
    "About Diameter (mm)",
    "About Line width (mm)",
    "About Floor (mm)",
    "About Relief (mm)",
    "About Wall preset",
    "About Rim",
    "About Disk radius",
    "About removing features below the minimums",
    "About Face down",
    "About Back",
    "About Printer",
    "About Tolerance (mm)",
    "About Grid step (mm)",
  ];
  const open = async (kind: string, title: string) => {
    await page.goto("/");
    await page
      .getByRole("button", { name: "Browse notebook examples" })
      .click();
    const gallery = page.getByRole("dialog", { name: "Notebook examples" });
    await gallery
      .locator(`[data-${kind}-example][data-example-title="${title}"]`)
      .click();
    await gallery.waitFor({ state: "hidden" });
    await page
      .getByRole("dialog", { name: /Sierpiński|Koch|Mandelbrot/ })
      .getByRole("button", { name: "Make physical…" })
      .click();
  };
  await open("recursive", "Triangles made of triangles");
  expect(await fits()).toEqual(["About Generation", "About Ratio", ...plaque]);
  await open("escape", "Douady's rabbit");
  expect(await fits()).toEqual([
    "About Plane",
    "About Field",
    "About First level",
    "About Level step",
    "About Levels",
    "About Samples across",
    "About Iterations",
    ...plaque,
  ]);
  const text = seen.map((e) => `${e.brief} ${e.more}`).join(" ");
  // physical/fractal.go (MaxFractalLevels, the generation ceiling) and
  // engine/escape's 4,096 samples a side.
  for (const limit of [
    "0–12 for the triangle, 0–10 for the snowflake",
    "13th passes the 4,000,000 points",
    "1/4 to 1/2",
    "1–128",
    "up to 16,384",
    "above 0",
    "never the set's boundary",
  ])
    expect(text).toContain(limit);
});

test("a history print's help fits both tiers and states the engine's limits", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  await gallery
    .locator(
      '[data-threebody-example][data-example-title="Three bodies share a figure-eight"]',
    )
    .click();
  await gallery.waitFor({ state: "hidden" });
  const d = page.getByRole("dialog", { name: "Three bodies" });
  const entry = d.getByRole("button", { name: "Make physical…" });
  await expect(entry).toBeEnabled({ timeout: 60_000 });
  await entry.click();
  const w = page.getByRole("dialog", { name: "A space-time braid" });
  await expect(w.locator(".paths-verdict")).toBeVisible({ timeout: 60_000 });
  const entries = await w.locator(".paths-controls").evaluateAll((roots) =>
    roots.flatMap((root) =>
      Array.from(root.querySelectorAll(".help-toggle"), (toggle) => {
        const h = document.getElementById(
          toggle.getAttribute("aria-controls")!,
        )!;
        const brief = h.querySelector(".hint-brief")?.cloneNode(true) as
          HTMLElement | undefined;
        brief?.querySelector(".help-more")?.remove();
        return {
          topic: toggle.getAttribute("aria-label"),
          paired: !!toggle.closest(".pair"),
          brief: brief?.textContent ?? h.textContent ?? "",
          more: h.querySelector(".hint-more")?.textContent ?? "",
        };
      }),
    ),
  );
  for (const e of entries) {
    expect(words(e.brief), e.topic!).toBeLessThanOrEqual(
      e.paired ? pairedBriefWords : 20,
    );
    expect(words(e.more), e.topic!).toBeLessThanOrEqual(moreWords);
  }
  expect(entries.map((e) => e.topic).slice(0, 3)).toEqual([
    "About Start (time)",
    "About End (time)",
    "About Time axis (length per time)",
  ]);
  expect(entries.map((e) => e.topic)).toContain("About Bodies to print");
  const text = entries.map((e) => `${e.brief} ${e.more}`).join(" ");
  // engine/threebody's checkPlan.
  for (const limit of [
    "0 or later, before the end",
    "at most where the history stops",
    "above 0, at most 100",
    "nothing is extrapolated or closed",
  ])
    expect(text).toContain(limit);
  // Printing separately, shown on the braid's base: physical's validate
  // and MaxSeparate.
  await w
    .getByRole("checkbox", { name: "Print trajectories separately" })
    .check();
  const more = await w.locator(".paths-controls").evaluateAll((roots) =>
    roots.flatMap((root) =>
      Array.from(root.querySelectorAll(".help-toggle"), (toggle) => {
        const h = document.getElementById(
          toggle.getAttribute("aria-controls")!,
        )!;
        return {
          topic: toggle.getAttribute("aria-label"),
          paired: !!toggle.closest(".pair"),
          text: h.textContent ?? "",
        };
      }),
    ),
  );
  const separate = more.filter((e) =>
    [
      "About printing trajectories separately",
      "About Fit per side (mm)",
      "About Glue well (mm)",
    ].includes(e.topic!),
  );
  expect(separate.map((e) => [e.topic, e.paired])).toEqual([
    ["About printing trajectories separately", false],
    ["About Fit per side (mm)", true],
    ["About Glue well (mm)", true],
  ]);
  const said = separate.map((e) => e.text).join(" ");
  for (const limit of ["Up to three strands", "0–0.5 mm", "0–1 mm"])
    expect(said).toContain(limit);
});

test("the surface workshop's help fits both tiers and states the engine's limits", async ({
  page,
}) => {
  test.setTimeout(150_000);
  const seen: { topic: string | null; brief: string; more: string }[] = [];
  const fits = async (example: string) => {
    await page.goto("/?study=3d");
    await choosePreset(page, { label: example });
    await page
      .locator(".app:visible")
      .getByRole("button", { name: "Make physical…" })
      .click();
    const w = page.getByRole("dialog", { name: "A printable surface" });
    await expect(w.locator(".paths-verdict")).toBeVisible({ timeout: 60_000 });
    const entries = await w.locator(".paths-controls").evaluate((root) =>
      Array.from(root.querySelectorAll(".help-toggle"), (toggle) => {
        const h = document.getElementById(
          toggle.getAttribute("aria-controls")!,
        )!;
        const brief = h.querySelector(".hint-brief")?.cloneNode(true) as
          HTMLElement | undefined;
        brief?.querySelector(".help-more")?.remove();
        return {
          topic: toggle.getAttribute("aria-label"),
          paired: !!toggle.closest(".pair"),
          brief: brief?.textContent ?? h.textContent ?? "",
          more: h.querySelector(".hint-more")?.textContent ?? "",
        };
      }),
    );
    for (const e of entries) {
      expect(words(e.brief), e.topic!).toBeLessThanOrEqual(
        e.paired ? pairedBriefWords : 20,
      );
      expect(words(e.more), e.topic!).toBeLessThanOrEqual(moreWords);
    }
    seen.push(...entries);
    return entries.map((e) => e.topic);
  };
  // An open sheet on a disk: a shell only, with the base's own helps.
  expect(await fits("A helicoid staircase")).toEqual([
    "About Wall side",
    "About Size (mm)",
    "About Wall thickness (mm)",
    "About Tolerance (mm)",
    "About Orientation",
    "About Base",
    "About Base thickness (mm)",
    "About Sink into the base (mm)",
    "About Base margin (mm)",
    "About Printer",
  ]);
  // A level set: filled on its own grid.
  expect(await fits("The tanglecube")).toEqual([
    "About Size (mm)",
    "About Tolerance (mm)",
    "About Cells for printing",
    "About Orientation",
    "About Base",
    "About Base thickness (mm)",
    "About Sink into the base (mm)",
    "About Base margin (mm)",
    "About Printer",
  ]);
  // A kind whose chart closes offers the solid too.
  expect(await fits("A torus revealing its centers")).toContain(
    "About Treatment",
  );
  const text = seen.map((e) => `${e.brief} ${e.more}`).join(" ");
  // physical/surface.go and surfacebase.go (validate), engine3's mesher.
  for (const limit of [
    "10–300 mm",
    "0.2–50 mm, at most half the size",
    "0.002–1 mm",
    "4–128",
    "262,144 cells",
    "250,000 samples",
    "0.4–20 mm",
    "0.1–10 mm, at most the base's thickness",
    "0–50 mm",
    "45° of vertical",
    "within 3 mm",
    "never shrunk",
  ])
    expect(text).toContain(limit);
});
