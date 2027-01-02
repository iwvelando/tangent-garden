import { wireEnvelope, wireStudy } from "./study-link-wire";
import { test, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import {
  LinkError,
  linkToken,
  maxLinkLength,
  maxStudyBytes,
  readStudyLink,
  studyHref,
  writeStudyLink,
} from "../web/study-link";
import {
  presetStudy as planarPreset,
  planarStudy,
  type PlanarStudy,
} from "../web/planar-link";
import {
  presetStudy as spatialPreset,
  defaultAnimation,
  spatialStudy,
  type SpatialStudy,
} from "../web/spatial/link";
import {
  presetStudy as tesseractPreset,
  tesseractStudy,
  type TesseractStudy,
} from "../web/tesseract/link";
import { presets } from "../web/presets";
import { probeTarget } from "../web/spatial/probe";
import { spatialPresets } from "../web/spatial/presets";
import { tesseractPresets } from "../web/tesseract/presets";
import { defaultLayers } from "../web/spatial/renderer";
import { defaultCut } from "../web/spatial/cut";
import { defaultSight } from "../web/spatial/sight";
import { defaultPath, legRange, maxKeys } from "../web/spatial/path";
import { oloidPresets, presetOloid } from "../web/oloid/model";
import { defaultRide } from "../web/spatial/ride";
import { initialView } from "../web/tesseract/types";
import { journeys, journeyStudy, journeyTitle } from "../web/journeys";
import { fieldLabel as spatialFieldLabel } from "../web/spatial/fields";
import { fieldLabel as shapeFieldLabel } from "../web/tesseract/fields";

test("expanded journeys adopt complete independent presets with active scalar experiments and ordinary links", async () => {
  const expected = [
    [
      "What a shadow leaves out",
      [
        ["The heart of a cell", "angles.3"],
        ["A crystal meeting its own dual", "slice"],
        ["The second time around", "root.radius"],
      ],
    ],
    [
      "A thread learns the surface",
      [
        ["A torus woven from one point", "surface.geodesics.length"],
        [
          "An arrow carried along a torus thread",
          "surface.geodesics.transport.angle",
        ],
        ["A staircase becoming a throat", "surface.b"],
      ],
    ],
  ] as const;
  for (const [title, steps] of expected) {
    const journey = journeys.find((j) => j.title === title);
    expect(journey, title).toBeDefined();
    expect(
      journey!.steps.map((s) => [
        journeyTitle(s),
        s.control.kind === "scalar" && s.control.path.join("."),
      ]),
    ).toEqual(steps);
    for (const step of journey!.steps) {
      expect(step.notebook).not.toBe("2d");
      expect(step.control.kind).toBe("scalar");
      if (step.notebook === "2d" || step.control.kind !== "scalar") continue;
      const ordinary =
        step.notebook === "3d"
          ? spatialPreset(step.preset)
          : tesseractPreset(step.preset);
      const path = step.control.path;
      const label =
        step.notebook === "3d"
          ? spatialFieldLabel((ordinary as SpatialStudy).config, path.join("."))
          : shapeFieldLabel(
              (ordinary as TesseractStudy).config,
              path.join("."),
            );
      expect(step.control.label).toBe(label);
      const edited = structuredClone(ordinary);
      let target: any = edited.config;
      for (const key of path.slice(0, -1)) target = target[key];
      expect(typeof target[path.at(-1)!]).toBe("number");
      target[path.at(-1)!] = 0.5;
      const actual = journeyStudy(step, 0.5);
      expect(actual).toEqual(edited);
      expect(journeyStudy(step)).toEqual(ordinary);
      expect(
        (await readStudyLink(await writeStudyLink(step.notebook, actual)))
          .study,
      ).toEqual(edited);
      (actual.config as any)[path[0]] = null;
      expect(journeyStudy(step)).toEqual(ordinary);
    }
  }
});

// Links are encoded here independently of the app, with Node's zlib, so a
// fault shared by the app's encoder and decoder cannot hide.
const token = (value: unknown) =>
  deflateRawSync(Buffer.from(JSON.stringify(value))).toString("base64url");
const envelope = (notebook: string, study: unknown, v: unknown = 1) =>
  token({ v, notebook, study });
// The app's own compressor, for lengths that must match a written link's.
// Node builds bundle different zlib versions, so Node's zlib can differ.
const nativeToken = async (value: unknown) => {
  const stream = new Blob([JSON.stringify(value)])
    .stream()
    .pipeThrough(new CompressionStream("deflate-raw"));
  return Buffer.from(await new Response(stream).arrayBuffer()).toString(
    "base64url",
  );
};
const unpack = (t: string) =>
  JSON.parse(inflateRawSync(Buffer.from(t, "base64url")).toString());

async function refused(
  work: () => unknown,
  field: string,
  message?: RegExp,
): Promise<LinkError> {
  try {
    await work();
  } catch (e) {
    assert.ok(e instanceof LinkError, `expected a LinkError, got ${e}`);
    assert.equal(e.field, field, e.message);
    if (message) assert.match(e.message, message);
    return e;
  }
  assert.fail(`expected ${field} to be refused`);
}

const planar = (i = 0): PlanarStudy => ({
  config: structuredClone(presets[i].config),
  bounds: { min: String(presets[i].config.curve.min), max: "2*pi" },
  length: 0.8,
  stop: !!presets[i].stop,
  poleKind: "pedal",
  layers: {
    base: true,
    derived: true,
    lines: false,
    definitionGuides: false,
    rollingGuides: false,
    incident: true,
    virtual: true,
    axes: true,
  },
  camera: { x: 12.5, y: -40, zoom: 1.75 },
  weight: "fine",
  probe: { enabled: true, position: 0.25 },
  animation: {
    mode: "reveal",
    camera: "hold",
    duration: 10,
    tracks: [],
    repeat: "back-and-forth",
    pace: "ease",
    probeMotion: "length",
  },
});
const spatial = (i = 0): SpatialStudy => ({
  config: structuredClone(spatialPresets[i].config),
  layers: { ...defaultLayers, rulings: false },
  view: { yaw: 1.1, pitch: -0.4, zoom: 2.5, panX: 0.3, panY: -0.2 },
  animation: {
    mode: "orbit",
    camera: "fit",
    duration: 7.5,
    tracks: [],
    path: {
      style: "smooth",
      keys: [
        {
          name: "Above",
          yaw: 0.3,
          pitch: 1.5,
          zoom: 0.2,
          panX: 0,
          panY: 0,
          turns: 0,
        },
        {
          name: "",
          yaw: -7,
          pitch: -1.5,
          zoom: 8,
          panX: 0.5,
          panY: -2,
          turns: -8,
        },
        {
          name: "Out",
          yaw: 2,
          pitch: 0,
          zoom: 1,
          panX: 0,
          panY: 0,
          turns: 8,
          leg: 2.5,
        },
      ],
    },
    ride: { i: 4, j: 12, follow: 0.5, turn: 1.25 },
    repeat: "back-and-forth",
    pace: "ease",
    // A grid has no length to keep a share of.
    probeMotion: ["rays", "surface"].includes(spatialPresets[i].config.format)
      ? "along"
      : "length",
  },
  // A mirror's probe describes its light; a curve probe there is from a
  // link made before it had one.
  probe: {
    enabled: true,
    position: 0.25,
    target: spatialPresets[i].config.format === "rays" ? "light" : "curve",
    across: 0.5,
  },
  cut: {
    enabled: true,
    normal: { x: -0.25, y: 3, z: 1 / 3 },
    offset: -0.75,
    cuts: "surface",
    edge: false,
  },
  sight: { sheets: "through", opacity: 0.5, hidden: "dashed", weight: "bold" },
  projection: "normal",
  lensAngle: 50,
});

test("trajectory family scopes round trip and older links retain the first path", async () => {
  const study = structuredClone(spatial()) as any;
  study.config.format = "field";
  study.config.allPaths = true;
  study.config.shadow = { plane: "z", at: -3, allPaths: true };
  const read = await readStudyLink(await writeStudyLink("3d", study));
  const restored = spatialStudy(read.study) as any;
  assert.equal(restored.config.allPaths, true);
  assert.equal(restored.config.shadow.allPaths, true);
  delete study.config.allPaths;
  delete study.config.shadow.allPaths;
  const legacy = spatialStudy(study) as any;
  assert.equal(!!legacy.config.allPaths, false);
  assert.equal(!!legacy.config.shadow.allPaths, false);
  for (const bad of ["all", 1, null, {}]) {
    study.config.allPaths = bad;
    await refused(() => spatialStudy(study), "config.allPaths");
  }
});
test("a story and its rests round trip; older links and other studies have neither", async () => {
  const i = spatialPresets.findIndex((p) => p.story === "handle");
  const study = spatialPreset(i);
  assert.equal(study.story, "handle");
  assert.equal(study.animation.holds, true);
  const read = await readStudyLink(await writeStudyLink("3d", study));
  assert.deepEqual(spatialStudy(read.study), study);
  // A link made before stories opens without one, and without rests.
  const older = structuredClone(study) as any;
  delete older.story;
  delete older.animation.holds;
  const legacy = spatialStudy(older);
  assert.equal("story" in legacy, false);
  assert.equal("holds" in legacy.animation, false);
  // Rests set back to off carry no flag, as an older link's absence.
  const off = structuredClone(study) as any;
  off.animation.holds = false;
  assert.equal("holds" in spatialStudy(off).animation, false);
  for (const bad of ["drops", 1, null, {}]) {
    const wrong = structuredClone(study) as any;
    wrong.story = bad;
    await refused(() => spatialStudy(wrong), "story");
  }
  for (const bad of ["yes", 1, {}]) {
    const wrong = structuredClone(study) as any;
    wrong.animation.holds = bad;
    await refused(() => spatialStudy(wrong), "animation.holds");
  }
});
const tesseract = (i = 0): TesseractStudy => ({
  config: structuredClone(tesseractPresets[i].config),
  layers: {
    edges: true,
    guides: false,
    faces: true,
    selectedSection: 0,
    weight: "bold",
  },
  view: { ...initialView, zoom: 1.4 },
  diagramView: { ...initialView },
  motion: tesseractPresets[i].motion,
  duration: 12,
  repeat: "back-and-forth",
  pace: "ease",
  // A phrase preset's link carries its phrase.
  ...(tesseractPresets[i].phrase && {
    phrase: structuredClone(tesseractPresets[i].phrase),
  }),
});

test("every preset round-trips through a link unchanged", async () => {
  for (const [i] of presets.entries()) {
    const study = planar(i);
    const read = await readStudyLink(await writeStudyLink("2d", study));
    assert.equal(read.notebook, "2d");
    assert.deepEqual(planarStudy(read.study), study, presets[i].title);
  }
  for (const [i] of spatialPresets.entries()) {
    const study = spatial(i);
    const read = await readStudyLink(await writeStudyLink("3d", study));
    assert.equal(read.notebook, "3d");
    assert.deepEqual(spatialStudy(read.study), study, spatialPresets[i].name);
  }
  for (const [i] of tesseractPresets.entries()) {
    const study = tesseract(i);
    const read = await readStudyLink(await writeStudyLink("4d", study));
    assert.equal(read.notebook, "4d");
    assert.deepEqual(tesseractStudy(read.study), study, `4D preset ${i}`);
  }
});

// What choosing a 3D example opens is what its copied link carries
// (preset-study.ts compares the two in the browser), so each example's
// own layers, flight, probe, cut, sight, story and workshop settings
// must reopen unchanged: read back by the app, and by the independent
// decoder that preset-study.ts reads the browser's links with.
test("every 3D example's opening study round-trips through a link unchanged", async () => {
  for (const [i, { name }] of spatialPresets.entries()) {
    const study = spatialPreset(i),
      token = await writeStudyLink("3d", study);
    expect(wireStudy(token), name).toEqual(JSON.parse(JSON.stringify(study)));
    const read = await readStudyLink(token);
    assert.equal(read.notebook, "3d");
    expect(spatialStudy(read.study), name).toEqual(study);
  }
});

test("a 2D link carries a probe between samples; older ones snap it", async () => {
  const study = planar();
  study.probe = { enabled: true, position: 0.123456, between: true };
  const read = await readStudyLink(await writeStudyLink("2d", study));
  assert.deepEqual(planarStudy(read.study).probe, study.probe);
  // Links made before it, and a probe set back to snap, carry no flag.
  for (const probe of [
    { enabled: true, position: 0.123456 },
    { enabled: true, position: 0.123456, between: false },
  ])
    assert.deepEqual(planarStudy({ ...planar(), probe }).probe, {
      enabled: true,
      position: 0.123456,
    });
});

test("anchored contour normals round trip; older studies retain their drawing", async () => {
  const study = planarPreset(
    presets.findIndex((p) => p.title === "An engraving of standing waves"),
  );
  for (const stableNormals of [true, false]) {
    Object.assign(study.config.curve.implicit, { stableNormals });
    const read = await readStudyLink(await writeStudyLink("2d", study));
    assert.deepEqual(planarStudy(read.study), study);
  }
  const old = structuredClone(study) as any;
  delete old.config.curve.implicit.stableNormals;
  assert.equal(
    (planarStudy(old).config.curve.implicit as any).stableNormals,
    undefined,
  );
  const bad = structuredClone(study) as any;
  bad.config.curve.implicit.stableNormals = "true";
  await refused(() => planarStudy(bad), "config.curve.implicit.stableNormals");
});

test("a 3D link carries a probe between samples; older ones snap it", async () => {
  const study: SpatialStudy = {
    ...spatial(),
    probe: {
      enabled: true,
      position: 0.123456,
      target: "curve",
      across: 0.5,
      between: true,
    },
  };
  const read = await readStudyLink(await writeStudyLink("3d", study));
  assert.deepEqual(spatialStudy(read.study).probe, study.probe);
  // Links made before it, and a probe set back to snap, carry no flag.
  for (const between of [undefined, false]) {
    const old = structuredClone(spatial()) as any;
    old.probe = {
      enabled: true,
      position: 0.123456,
      target: "curve",
      across: 0.5,
      ...(between !== undefined && { between }),
    };
    assert.deepEqual(spatialStudy(old).probe, {
      enabled: true,
      position: 0.123456,
      target: "curve",
      across: 0.5,
    });
  }
});

test("a 3D link carries a patch's probe between grid samples; older ones snap it", async () => {
  const umbilic = spatialPresets.find(
    (p) => p.name === "Through an ellipsoid's umbilic",
  )!;
  const probe = {
    enabled: true,
    position: 0.123456,
    target: "focal1" as const,
    across: 0.654321,
  };
  const study: SpatialStudy = {
    ...spatial(),
    config: structuredClone(umbilic.config),
    probe: { ...probe, betweenGrid: true },
  };
  const read = await readStudyLink(await writeStudyLink("3d", study));
  assert.deepEqual(spatialStudy(read.study).probe, study.probe);
  // Links made before it, and a probe set back to snap, carry no flag.
  for (const betweenGrid of [undefined, false]) {
    const old = structuredClone(study) as any;
    old.probe = {
      ...probe,
      ...(betweenGrid !== undefined && { betweenGrid }),
    };
    assert.deepEqual(spatialStudy(old).probe, probe);
  }
});

test("a 3D link carries the surface probe's plots; older ones plot along the rows", async () => {
  const torus = spatialPresets.findIndex(
    (p) => p.name === "A torus revealing its centers",
  );
  for (const plots of ["around", "both"] as const) {
    const study: SpatialStudy = {
      ...spatial(torus),
      probe: {
        enabled: true,
        position: 0.25,
        target: "surface",
        across: 0.75,
        plots,
      },
    };
    const read = await readStudyLink(await writeStudyLink("3d", study));
    assert.deepEqual(spatialStudy(read.study).probe, study.probe);
  }
  // Links made before the choice, and plots set back along the rows, carry
  // no field.
  for (const plots of [undefined, "along"]) {
    const old = structuredClone(spatial(torus)) as any;
    old.probe = {
      enabled: true,
      position: 0.25,
      target: "surface",
      across: 0.75,
      ...(plots !== undefined && { plots }),
    };
    assert.deepEqual(spatialStudy(old).probe, {
      enabled: true,
      position: 0.25,
      target: "surface",
      across: 0.75,
    });
  }
});

test("a link carries probe playback with its probe", async () => {
  const study: SpatialStudy = {
    ...spatial(),
    animation: { ...spatial().animation, mode: "probe", camera: "current" },
  };
  const read = await readStudyLink(await writeStudyLink("3d", study));
  assert.deepEqual(spatialStudy(read.study), study);
  // On a surface, too: a canal's, a patch's, a tangent developable's, a
  // framed ribbon's or a ruled surface's.
  const named = (name: string) => {
    const i = spatialPresets.findIndex((p) => p.name === name);
    assert.ok(i >= 0, name);
    return i;
  };
  for (const i of [
    named("Beads that lose their envelope"),
    named("A torus revealing its centers"),
    named("Helix · a ribbon staircase"),
    named("The seam of a carried frame"),
    named("Chords of a rising helix"),
  ]) {
    const surface: SpatialStudy = {
      ...spatial(i),
      animation: { ...defaultAnimation, mode: "probe", duration: 4 },
      probe: { enabled: true, position: 0.7, target: "surface", across: 0.1 },
    };
    const back = await readStudyLink(await writeStudyLink("3d", surface));
    assert.deepEqual(spatialStudy(back.study), surface);
  }
});

test("links made before the surface probe keep their probe as it was", async () => {
  // A curve study's probe gains the defaults: the curve, half way across.
  const curve = structuredClone(spatial()) as any;
  curve.probe = { enabled: true, position: 0.25 };
  assert.deepEqual(spatialStudy(curve).probe, {
    enabled: true,
    position: 0.25,
    target: "curve",
    across: 0.5,
  });
  // A surface patch had no probe then, so its link opens without one.
  const torus = spatialPresets.findIndex(
    (p) => p.name === "A torus revealing its centers",
  );
  const patch = structuredClone(spatial(torus)) as any;
  patch.probe = { enabled: true, position: 0.25 };
  assert.equal(spatialStudy(patch).probe.enabled, false);
  patch.probe.target = "surface";
  assert.equal(spatialStudy(patch).probe.enabled, true);
  // A developable, framed or ruled study's probe then described its curve,
  // so the link keeps the curve probe on, as it drew.
  for (const name of [
    "Helix · a ribbon staircase",
    "The seam of a carried frame",
    "Chords of a rising helix",
  ]) {
    const ruled = structuredClone(
      spatial(spatialPresets.findIndex((p) => p.name === name)),
    ) as any;
    ruled.probe = { enabled: true, position: 0.25 };
    assert.deepEqual(spatialStudy(ruled).probe, {
      enabled: true,
      position: 0.25,
      target: "curve",
      across: 0.5,
    });
  }
});

test("a mirror's link carries the light or mirror probe; older ones open without it", async () => {
  const named = (name: string) =>
    spatialPresets.findIndex((p) => p.name === name);
  for (const name of [
    "A spherical bowl's cusped caustic",
    "A lamp in water over air",
  ])
    for (const target of ["light", "mirror"] as const) {
      const study: SpatialStudy = {
        ...spatial(named(name)),
        animation: { ...defaultAnimation, mode: "probe", duration: 4 },
        probe: { enabled: true, position: 0.3, target, across: 0.6 },
      };
      const back = await readStudyLink(await writeStudyLink("3d", study));
      assert.deepEqual(spatialStudy(back.study), study, `${name}: ${target}`);
    }
  // A mirror or interface offered no probe before, so a link from then,
  // whose probe named the curve or a surface, or nothing, opens without it.
  for (const target of ["curve", "surface", undefined]) {
    const old = structuredClone(
      spatial(named("A paraboloid gathering light")),
    ) as any;
    old.probe = { enabled: true, position: 0.25, ...(target && { target }) };
    assert.equal(spatialStudy(old).probe.enabled, false, String(target));
    // Probe playback needs the probe on.
    old.animation = {
      mode: "probe",
      camera: "hold",
      duration: 4,
      tracks: [],
    };
    await refused(() => Promise.resolve(spatialStudy(old)), "animation.mode");
  }
  // The light and the mirror name nothing in another study, whose probe
  // falls back to its own first target.
  const curve = structuredClone(spatial()) as any;
  curve.probe = { enabled: true, position: 0.25, target: "light", across: 0 };
  assert.equal(spatialStudy(curve).probe.enabled, true);
});

test("a link carries the probe on a patch's offset", async () => {
  const parallel = spatialPresets.findIndex(
    (p) => p.name === "An ellipsoid's parallel surface",
  );
  assert.ok(parallel >= 0);
  const study: SpatialStudy = {
    ...spatial(parallel),
    animation: { ...defaultAnimation, mode: "probe", duration: 4 },
    probe: { enabled: true, position: 0.3, target: "offset", across: 0.6 },
  };
  const back = await readStudyLink(await writeStudyLink("3d", study));
  assert.deepEqual(spatialStudy(back.study), study);
  // Without an offset, or in another study, the target is kept as written
  // and the probe describes the study's own first target.
  const flat = structuredClone(study) as any;
  flat.config.surface.offset = 0;
  assert.deepEqual(spatialStudy(flat).probe, study.probe);
  const curve = structuredClone(spatial()) as any;
  curve.probe = { enabled: true, position: 0.25, target: "offset", across: 0 };
  assert.equal(spatialStudy(curve).probe.enabled, true);
  const mirror = structuredClone(spatial(parallel)) as any;
  mirror.config.format = "rays";
  mirror.probe = { enabled: true, position: 0.25, target: "offset", across: 0 };
  // A mirror's probe describes the light or the mirror, not an offset.
  assert.equal(spatialStudy(mirror).probe.enabled, false);
  const unknown = structuredClone(study) as any;
  unknown.probe.target = "offsets";
  await refused(() => Promise.resolve(spatialStudy(unknown)), "probe.target");
});

test("a link carries the helicoid–catenoid family as a mirror or interface, with no new fields", async () => {
  const half = spatialPresets.findIndex(
    (p) => p.name === "A half-turn mirror opening into a throat",
  );
  assert.ok(half >= 0);
  const study: SpatialStudy = {
    ...spatial(half),
    probe: { enabled: true, position: 0.3, target: "light", across: 0.6 },
  };
  study.config.surface.b = 1.1;
  study.config.rays = {
    ...study.config.rays,
    interaction: "refract",
    n1: 1.5,
    n2: 1,
    edges: true,
    receiver: { plane: "z", at: -3, c1: 0, c2: 0, size: 6, bins: 64 },
  };
  const back = await readStudyLink(await writeStudyLink("3d", study));
  assert.deepEqual(spatialStudy(back.study), study);
  assert.equal(probeTarget(study.config, study.probe), "light");
  // The research prototype's first-hit option is no field: a link that
  // carries it is refused by name.
  const shaded = structuredClone(study) as any;
  shaded.config.rays.occlusion = true;
  await refused(
    () => Promise.resolve(spatialStudy(shaded)),
    "config.rays.occlusion",
  );
});

test("a link carries the helicoid–catenoid family, its offset and its focal sheets on request", async () => {
  const staircase = spatialPresets.findIndex(
    (p) => p.name === "A staircase becoming a throat",
  );
  assert.ok(staircase >= 0);
  const study: SpatialStudy = {
    ...spatial(staircase),
    probe: {
      enabled: true,
      position: 0.4,
      target: "surface",
      across: 0.7,
      betweenGrid: true,
    },
  };
  study.config.surface.b = 0.7;
  const back = await readStudyLink(await writeStudyLink("3d", study));
  assert.deepEqual(spatialStudy(back.study), study);
  // A link made before the family's focal sheets has none, and draws as
  // it did.
  assert.equal("focal" in spatialStudy(back.study).config.surface, false);
  // The offset, its edges, the focal sheets, their ridges and a focal
  // probe target travel and come back.
  const built = structuredClone(study) as any;
  Object.assign(built.config.surface, {
    offset: 2,
    edges: true,
    focal: true,
    ridges: true,
  });
  built.probe.target = "focal2";
  const returned = spatialStudy(
    (await readStudyLink(await writeStudyLink("3d", built))).study,
  );
  assert.deepEqual(returned, built);
  assert.equal(probeTarget(returned.config, returned.probe), "focal2");
  // Ridges without the focal sheets open without them, and a focal probe
  // target is kept as written but describes the surface.
  const asked = structuredClone(built) as any;
  delete asked.config.surface.focal;
  const opened = spatialStudy(asked);
  assert.equal("ridges" in opened.config.surface, false);
  assert.equal(opened.config.surface.offset, 2);
  assert.equal(opened.config.surface.edges, true);
  assert.equal(opened.probe.target, "focal2");
  assert.equal(probeTarget(opened.config, opened.probe), "surface");
  // Another surface always has its focal sheets, so it keeps the ridges
  // and drops the request.
  const torus = structuredClone(built) as any;
  torus.config.surface.kind = "torus";
  const ring = spatialStudy(torus).config.surface;
  assert.deepEqual(
    (({ offset, edges, ridges }) => ({ offset, edges, ridges }))(ring),
    { offset: 2, edges: true, ridges: true },
  );
  assert.equal("focal" in ring, false);
  // The offset is animated on the family as on other surfaces.
  const offsetTrack = structuredClone(study) as any;
  offsetTrack.animation = {
    ...defaultAnimation,
    mode: "parameters",
    tracks: [{ target: "surfaceOffset", from: "0", to: "1" }],
  };
  assert.deepEqual(spatialStudy(offsetTrack).animation, offsetTrack.animation);
  // The request is a flag.
  const wrong = structuredClone(built) as any;
  wrong.config.surface.focal = 1;
  await refused(
    () => Promise.resolve(spatialStudy(wrong)),
    "config.surface.focal",
  );
});

test("a link carries the probe on a patch's focal sheet", async () => {
  const sheet = spatialPresets.findIndex(
    (p) => p.name === "The curvature of an ellipsoid's focal sheet",
  );
  assert.ok(sheet >= 0);
  for (const target of ["focal1", "focal2"] as const) {
    const study: SpatialStudy = {
      ...spatial(sheet),
      animation: { ...defaultAnimation, mode: "probe", duration: 4 },
      probe: { enabled: true, position: 0.4, target, across: 0.625 },
    };
    const back = await readStudyLink(await writeStudyLink("3d", study));
    assert.deepEqual(spatialStudy(back.study), study);
  }
  // In a curve study the target is kept as written, and the probe
  // describes the curve; a mirror's probe describes the light or mirror.
  const curve = structuredClone(spatial()) as any;
  curve.probe = { enabled: true, position: 0.25, target: "focal2", across: 0 };
  assert.equal(spatialStudy(curve).probe.enabled, true);
  assert.equal(spatialStudy(curve).probe.target, "focal2");
  const mirror = structuredClone(spatial(sheet)) as any;
  mirror.config.format = "rays";
  mirror.probe = { enabled: true, position: 0.25, target: "focal1", across: 0 };
  assert.equal(spatialStudy(mirror).probe.enabled, false);
  const unknown = structuredClone(spatial(sheet)) as any;
  unknown.probe.target = "focal3";
  await refused(() => Promise.resolve(spatialStudy(unknown)), "probe.target");
});

test("links are compact, url-safe, and readable by an independent decoder", async () => {
  for (const [i] of spatialPresets.entries()) {
    const t = await writeStudyLink("3d", spatial(i));
    assert.match(t, /^[A-Za-z0-9_-]+$/);
    assert.equal(unpack(t).notebook, "3d");
    assert.deepEqual(wireStudy(t), JSON.parse(JSON.stringify(spatial(i))));
    // The bound applies to the full v1 encoding, which any study can still
    // fall back to, not only to the shorter selected link.
    // The tiny sink carries scale-matched inactive construction settings;
    // their scientific-notation values add a little to its shared link. A
    // polygon's vertices, exact multiples of π that compress poorly, add
    // about 120 characters to a sphere study already near the bound.
    const full = await nativeToken({ v: 1, notebook: "3d", study: spatial(i) });
    assert.ok(t.length <= full.length);
    const limit =
      spatialPresets[i].name === "Spirals into a tiny sink"
        ? 2150
        : spatialPresets[i].config.surface.geodesics?.transport?.vertices
          ? 2250
          : 2100;
    assert.ok(
      full.length < limit,
      `${spatialPresets[i].name} v1 link is ${full.length} characters (limit ${limit})`,
    );
  }
});

test("hrefs carry the notebook in the query and the study in the fragment", () => {
  const base = "https://example.test/garden/?study=3d#s=old";
  assert.equal(
    studyHref(base, "2d", "abc"),
    "https://example.test/garden/#s=abc",
  );
  assert.equal(
    studyHref("https://example.test/", "4d", "x_-y"),
    "https://example.test/?study=4d#s=x_-y",
  );
  assert.equal(linkToken("#s=abc_-9"), "abc_-9");
  assert.equal(linkToken("#other"), null);
  assert.equal(linkToken(""), null);
});

test("damaged, oversized, and future links are refused without a study", async () => {
  await refused(() => readStudyLink("not base64!"), "link", /damaged/);
  await refused(() => readStudyLink("AAAA"), "link", /damaged/);
  const whole = envelope("2d", planar());
  await refused(() => readStudyLink(whole.slice(0, 40)), "link", /damaged/);
  await refused(() => readStudyLink(token("just text")), "link", /damaged/);
  await refused(
    () => readStudyLink("A".repeat(maxLinkLength + 1)),
    "link",
    /too long/,
  );
  // A small link that inflates past the bound: a decompression bomb.
  const bomb = deflateRawSync(
    Buffer.from(
      JSON.stringify({ v: 1, notebook: "2d", study: "x".repeat(4e6) }),
    ),
  ).toString("base64url");
  assert.ok(bomb.length < maxLinkLength);
  await refused(() => readStudyLink(bomb), "link", /too large/);
  await refused(
    () => readStudyLink(envelope("2d", planar(), 3)),
    "link",
    /newer version/,
  );
  await refused(() => readStudyLink(envelope("2d", planar(), 0)), "link");
  await refused(() => readStudyLink(envelope("2d", planar(), "1")), "link");
  await refused(() => readStudyLink(envelope("5d", planar())), "notebook");
  await refused(() => readStudyLink(token({ v: 1, notebook: "2d" })), "study");
});

test("a too-large study is refused when the link is made", async () => {
  // Random text does not compress, so the link grows with it.
  const study = planar();
  study.config.curve.x = Array.from({ length: 30_000 }, () =>
    String.fromCharCode(33 + Math.floor(Math.random() * 90)),
  ).join("");
  await refused(() => writeStudyLink("2d", study), "link", /too large/);
});

test("every invalid field is refused by name", async () => {
  const cases: [string, (s: any) => void, RegExp?][] = [
    ["config.curve.x", (s) => (s.config.curve.x = 3), /text/],
    ["config.curve.x", (s) => (s.config.curve.x = "x".repeat(4001)), /long/],
    ["config.curve.a", (s) => (s.config.curve.a = "1"), /number/],
    ["config.curve.a", (s) => (s.config.curve.a = null), /number/],
    ["config.circles", (s) => (s.config.circles = 1), /true or false/],
    ["config.curve.format", (s) => (s.config.curve.format = "spline")],
    ["config.kind", (s) => (s.config.kind = "toString")],
    ["config.kind", (s) => (s.config.kind = "__proto__")],
    ["config.curve.color", (s) => (s.config.curve.color = 1), /known/],
    ["config.__proto__", (s) => (s.config = JSON.parse(`{"__proto__":{}}`))],
    ["config.curve", (s) => (s.config.curve = [])],
    ["config.curve.terms", (s) => (s.config.curve.terms = {}), /list/],
    [
      "config.curve.terms",
      (s) =>
        (s.config.curve.terms = Array.from({ length: 17 }, () => ({
          frequency: 1,
          radius: 1,
          phase: 0,
        }))),
      /16/,
    ],
    [
      "config.curve.terms[1].radius",
      (s) =>
        (s.config.curve.terms = [
          { frequency: 1, radius: 1, phase: 0 },
          { frequency: 2, radius: "big", phase: 0 },
        ]),
    ],
    ["config.source.coordinates", (s) => (s.config.source.coordinates = "")],
    ["camera.zoom", (s) => (s.camera.zoom = 5000)],
    ["camera.zoom", (s) => (s.camera.zoom = 0)],
    ["length", (s) => (s.length = 9)],
    ["stop", (s) => (s.stop = "yes"), /true or false/],
    ["poleKind", (s) => (s.poleKind = "evolute")],
    ["layers.axes", (s) => (s.layers.axes = "yes")],
    ["animation.duration", (s) => (s.animation.duration = 0)],
    ["animation.duration", (s) => (s.animation.duration = 4000)],
    ["animation.mode", (s) => (s.animation.mode = "trace")],
    [
      "animation.tracks[0].target",
      (s) =>
        (s.animation.tracks = [{ target: "surfaceA", from: "0", to: "1" }]),
    ],
    [
      "animation.tracks[1].target",
      (s) =>
        (s.animation.tracks = [
          { target: "a", from: "0", to: "1" },
          { target: "a", from: "1", to: "2" },
        ]),
      /twice/,
    ],
    ["bounds.max", (s) => (s.bounds.max = 2)],
    ["probe.between", (s) => (s.probe.between = "yes"), /true or false/],
  ];
  for (const [field, change, message] of cases) {
    const study = structuredClone(planar()) as any;
    change(study);
    await refused(() => planarStudy(study), field, message);
  }
  await refused(() => planarStudy(null), "study");
  await refused(() => planarStudy([]), "study");
});

test("3D and 4D fields are refused by name", async () => {
  const spatialCases: [string, (s: any) => void][] = [
    ["config.format", (s) => (s.config.format = "knot")],
    ["config.pole.w", (s) => (s.config.pole.w = 0)],
    ["config.surface.kind", (s) => (s.config.surface.kind = "klein")],
    ["config.implicit.refine", (s) => (s.config.implicit.refine = "2")],
    ["config.rays.stop", (s) => (s.config.rays.stop = 1)],
    ["config.rays.edges", (s) => (s.config.rays.edges = "on")],
    [
      "config.rays.receiver.refineView",
      (s) => (s.config.rays.receiver.refineView = "on"),
    ],
    ["config.rays.receiver.tilt", (s) => (s.config.rays.receiver.tilt = "20")],
    [
      "config.rays.receiver.refine",
      (s) => (s.config.rays.receiver.refine = "2"),
    ],
    ["config.surface.edges", (s) => (s.config.surface.edges = "on")],
    ["config.surface.ridges", (s) => (s.config.surface.ridges = 1)],
    ["config.surface.geodesics", (s) => (s.config.surface.geodesics = "on")],
    [
      "config.surface.geodesics.length",
      (s) =>
        (s.config.surface.geodesics = {
          u: 0,
          v: 0,
          direction: 0,
          spread: 0,
          count: 1,
          length: "2",
          samples: 100,
          selected: 1,
        }),
    ],
    [
      "config.surface.geodesics.transport.path",
      (s) =>
        (s.config.surface.geodesics = {
          u: 0,
          v: 0,
          direction: 0,
          spread: 0,
          count: 1,
          length: 2,
          samples: 100,
          selected: 1,
          transport: { path: "square", angle: 0, size: 0.3, arrows: 1 },
        }),
    ],
    [
      "config.surface.geodesics.transport.size",
      (s) =>
        (s.config.surface.geodesics = {
          u: 0,
          v: 0,
          direction: 0,
          spread: 0,
          count: 1,
          length: 2,
          samples: 100,
          selected: 1,
          transport: { path: "thread", angle: 0, size: "big", arrows: 1 },
        }),
    ],
    ["view.pitch", (s) => (s.view.pitch = 2)],
    ["view.zoom", (s) => (s.view.zoom = 1001)],
    ["probe.position", (s) => (s.probe.position = 1.5)],
    ["probe.enabled", (s) => (s.probe.enabled = "yes")],
    ["probe.glow", (s) => (s.probe.glow = true)],
    ["probe.target", (s) => (s.probe.target = "ribbon")],
    ["probe.across", (s) => (s.probe.across = -0.1)],
    ["probe.between", (s) => (s.probe.between = 1), /true or false/],
    ["probe.betweenGrid", (s) => (s.probe.betweenGrid = "on"), /true or false/],
    ["probe.plots", (s) => (s.probe.plots = "columns")],
    ["probe.plots", (s) => (s.probe.plots = 2)],
    ["layers.glow", (s) => (s.layers.glow = true)],
    ["animation.mode", (s) => (s.animation.mode = "spin")],
    [
      "animation.mode",
      (s) => {
        s.animation.mode = "probe";
        s.probe.enabled = false;
      },
    ],
    [
      "animation.mode",
      (s) => {
        s.animation.mode = "probe";
        s.config.format = "rays";
      },
    ],
    [
      "animation.tracks[0].target",
      (s) =>
        (s.animation.tracks = [{ target: "contourLevel", from: "0", to: "1" }]),
    ],
  ];
  for (const [field, change] of spatialCases) {
    const study = structuredClone(spatial()) as any;
    change(study);
    await refused(() => spatialStudy(study), field);
  }
  const lift = tesseractPresets.findIndex((p) => p.config.object === "lift");
  const tesseractCases: [string, (s: any) => void][] = [
    ["config.object", (s) => (s.config.object = "klein")],
    ["config.angles", (s) => (s.config.angles = [0, 0, 0])],
    ["config.angles[2]", (s) => (s.config.angles[2] = "0")],
    ["config.mode", (s) => (s.config.mode = "diagram")],
    ["config.lift.center", (s) => (s.config.lift.center = [0, 0])],
    ["motion", (s) => (s.motion = "latitude")],
    ["layers.selectedSection", (s) => (s.layers.selectedSection = "0")],
    ["diagramView.yaw", (s) => (s.diagramView.yaw = "0")],
  ];
  for (const [field, change] of tesseractCases) {
    const study = structuredClone(tesseract(lift)) as any;
    change(study);
    await refused(() => tesseractStudy(study), field);
  }
  // A quaternion Julia slice's own fields; its passage progress is the
  // sampler's alone, so a link may hold none but 0.
  const quaternion = tesseractPresets.findIndex(
    (p) => p.config.object === "quaternion",
  );
  const quaternionCases: [string, (s: any) => void][] = [
    ["config.quaternion.c", (s) => (s.config.quaternion.c = [0, 0, 0])],
    ["config.quaternion.c[3]", (s) => (s.config.quaternion.c[3] = "0")],
    ["config.quaternion.window", (s) => (s.config.quaternion.window = "1")],
    ["config.quaternion.cells", (s) => (s.config.quaternion.cells = "64")],
    ["config.quaternion.orbit", (s) => (s.config.quaternion.orbit = null)],
    ["config.quaternion.passage", (s) => (s.config.quaternion.passage = 0.5)],
    ["motion", (s) => (s.motion = "latitude")],
  ];
  for (const [field, change] of quaternionCases) {
    const study = structuredClone(tesseract(quaternion)) as any;
    change(study);
    await refused(() => tesseractStudy(study), field);
  }
});

test("construction subsets round-trip independently and old links preserve their combined visibility", async () => {
  for (const lines of [true, false]) {
    const old = planar() as any;
    delete old.layers.definitionGuides;
    delete old.layers.rollingGuides;
    old.layers.lines = lines;
    const read = planarStudy(old);
    expect(read.layers).toMatchObject({
      lines,
      definitionGuides: lines,
      rollingGuides: lines,
    });
  }
  const study = planar();
  study.layers = {
    ...study.layers,
    lines: false,
    definitionGuides: false,
    rollingGuides: true,
  };
  expect(planarStudy(study).layers).toEqual(study.layers);
  const read = await readStudyLink(envelope("2d", study));
  expect(read?.study.layers).toEqual(study.layers);
  for (const field of ["definitionGuides", "rollingGuides"]) {
    const bad = structuredClone(study) as any;
    bad.layers[field] = "yes";
    await refused(() => planarStudy(bad), `layers.${field}`);
  }
});

test("every planar preset retains the old construction visibility for all subsets", () => {
  presets.forEach((preset, i) => {
    const old = {
      base: true,
      derived: true,
      lines: true,
      incident: true,
      virtual: true,
      axes: false,
      ...preset.layers,
    };
    expect(planarPreset(i).layers, preset.title).toEqual({
      ...old,
      definitionGuides: old.lines,
      rollingGuides: old.lines,
    });
  });
});

test("fields a link predates take the notebook's defaults", async () => {
  const study = planar(3) as any;
  delete study.config.stack;
  delete study.config.curve.lissajous.phase;
  delete study.layers.axes;
  delete study.animation;
  const read = planarStudy(study);
  assert.deepEqual(read.config.stack, presets[0].config.stack);
  assert.equal(
    read.config.curve.lissajous.phase,
    presets[0].config.curve.lissajous.phase,
  );
  assert.equal(read.layers.axes, false);
  assert.deepEqual(read.animation, {
    mode: "reveal",
    camera: "hold",
    duration: 10,
    tracks: [],
    repeat: "once",
    pace: "steady",
    probeMotion: "stays",
  });
  // Optional fields stay absent rather than being invented.
  assert.equal("coordinates" in read.config.source, false);
  // Rays drawn before they could stop at the caustic run their full length.
  const caustic = planar(presets.findIndex((p) => p.stop)) as any;
  assert.equal(caustic.stop, true);
  assert.equal(planarStudy(caustic).stop, true);
  delete caustic.stop;
  assert.equal(planarStudy(caustic).stop, false);
  const coma = spatial(
    spatialPresets.findIndex((p) => p.config.rays.stop),
  ) as any;
  assert.equal(spatialStudy(coma).config.rays.stop, true);
  delete coma.config.rays.stop;
  assert.equal("stop" in spatialStudy(coma).config.rays, false);
  // An offset drawn before its cuspidal edges were located has none.
  const folding = spatial(
    spatialPresets.findIndex((p) => p.config.surface.edges),
  ) as any;
  assert.equal(spatialStudy(folding).config.surface.edges, true);
  delete folding.config.surface.edges;
  assert.equal("edges" in spatialStudy(folding).config.surface, false);
  // Caustics drawn before their cuspidal edges were located have none.
  const folded = spatial(
    spatialPresets.findIndex((p) => p.config.rays.edges),
  ) as any;
  assert.equal(spatialStudy(folded).config.rays.edges, true);
  delete folded.config.rays.edges;
  assert.equal("edges" in spatialStudy(folded).config.rays, false);
  // A surface drawn before its ridges were located has none.
  const ridged = spatial(
    spatialPresets.findIndex((p) => p.config.surface.ridges),
  ) as any;
  assert.equal(spatialStudy(ridged).config.surface.ridges, true);
  delete ridged.config.surface.ridges;
  assert.equal("ridges" in spatialStudy(ridged).config.surface, false);
  // A surface drawn before geodesic threads could be launched has none,
  // and one with threads keeps every field of its fan.
  for (const name of [
    "Threads finding their way around a torus",
    "Great circles through a pole",
  ]) {
    const index = spatialPresets.findIndex((p) => p.name === name);
    const threaded = spatial(index) as any;
    assert.deepEqual(
      spatialStudy(threaded).config.surface.geodesics,
      spatialPresets[index].config.surface.geodesics,
    );
    delete threaded.config.surface.geodesics;
    assert.equal("geodesics" in spatialStudy(threaded).config.surface, false);
  }
  // A fan drawn before an arrow could be carried has none, and one with an
  // arrow keeps its path, angle, length and reference count.
  for (const name of [
    "The arrow that came home turned",
    "An arrow carried along a torus thread",
  ]) {
    const index = spatialPresets.findIndex((p) => p.name === name);
    const carried = spatial(index) as any;
    assert.deepEqual(
      spatialStudy(carried).config.surface.geodesics,
      spatialPresets[index].config.surface.geodesics,
    );
    delete carried.config.surface.geodesics.transport;
    assert.equal(
      "transport" in spatialStudy(carried).config.surface.geodesics,
      false,
    );
  }
  // A receiver placed before it could turn stands square to its axis.
  const turned = spatial(
    spatialPresets.findIndex((p) => p.config.rays.receiver.tilt),
  ) as any;
  assert.equal(spatialStudy(turned).config.rays.receiver.tilt, 20);
  delete turned.config.rays.receiver.tilt;
  assert.equal("tilt" in spatialStudy(turned).config.rays.receiver, false);
  // A receiver linked before it could be refined spreads its cells whole,
  // and a refined one keeps its levels.
  assert.equal("refine" in spatialStudy(turned).config.rays.receiver, false);
  assert.equal(
    "refineView" in spatialStudy(turned).config.rays.receiver,
    false,
  );
  turned.config.rays.receiver.refineView = true;
  assert.equal(spatialStudy(turned).config.rays.receiver.refineView, true);
  turned.config.rays.receiver.refine = 2;
  assert.equal(spatialStudy(turned).config.rays.receiver.refine, 2);

  // A 4D object's own parameters come from that object's defaults.
  const lift = tesseractPresets.findIndex((p) => p.config.object === "lift");
  const four = tesseract(lift) as any;
  delete four.config.lift.height;
  const readFour = tesseractStudy(four);
  assert.equal(
    readFour.config.lift!.height,
    (await import("../web/tesseract/objects")).objects.lift.defaults(
      tesseractPresets[0].config,
    ).lift!.height,
  );
  const weave = structuredClone(tesseractPresets[0].config) as any;
  weave.object = "weave";
  weave.mode = "stereo";
  const readWeave = tesseractStudy({ ...tesseract(), config: weave });
  assert.equal(readWeave.config.weave!.family, "fibers");
  // A weave link without a selection, as every link before Base sphere and
  // fibers, keeps none; the paired study carries its selection and both
  // cameras.
  assert.equal("selected" in readWeave.config.weave!, false);
  const pairedIndex = tesseractPresets.findIndex(
    (p) => p.config.mode === "paired" && p.config.object === "weave",
  );
  const pairedStudy: TesseractStudy = {
    ...tesseract(pairedIndex),
    config: {
      ...tesseract(pairedIndex).config,
      weave: { ...tesseract(pairedIndex).config.weave!, selected: 7 },
    },
    view: { yaw: 1, pitch: 0.2, zoom: 1.5, panX: 10, panY: -4 },
    diagramView: { yaw: -0.4, pitch: 0.6, zoom: 0.8, panX: -3, panY: 9 },
  };
  assert.deepEqual(
    tesseractStudy(
      (await readStudyLink(await writeStudyLink("4d", pairedStudy))).study,
    ),
    pairedStudy,
  );
  for (const [key, value] of [
    ["selected", 32],
    ["selected", -1],
    ["trace", 0.5],
  ] as const) {
    const bad = structuredClone(pairedStudy) as any;
    bad.config.weave[key] = value;
    await refused(() => tesseractStudy(bad), `config.weave.${key}`, /from/);
  }
  const pane = structuredClone(pairedStudy) as any;
  // Flower fields are optional; old paired and stereo links keep the
  // original latitude. New controls survive the same portable schema.
  assert.equal((readWeave.config.weave as any).path, undefined);
  const flowerStudy = structuredClone(pairedStudy) as any;
  Object.assign(flowerStudy.config.weave, {
    path: "flower",
    amplitude: Math.PI / 8,
    petals: 5,
  });
  assert.deepEqual(
    tesseractStudy(
      (await readStudyLink(await writeStudyLink("4d", flowerStudy))).study,
    ),
    flowerStudy,
  );
  // The great circle and spherical Lissajous paths carry their own
  // optional fields; links without them keep every earlier path.
  for (const fields of [
    { path: "great-circle", tilt: (3 * Math.PI) / 4 },
    { path: "lissajous", azimuthal: 3, polar: 5 },
  ]) {
    const study = structuredClone(pairedStudy) as any;
    Object.assign(study.config.weave, fields);
    assert.deepEqual(
      tesseractStudy(
        (await readStudyLink(await writeStudyLink("4d", study))).study,
      ),
      study,
    );
  }
  for (const key of ["tilt", "azimuthal", "polar"])
    assert.equal(key in readWeave.config.weave!, false);
  // Neighborhood sampling carries its own optional fields, kept under the
  // whole path too; links without them open the whole path.
  for (const fields of [
    { path: "lissajous", sampling: "neighborhood", width: 0.12, nearby: 25 },
    { sampling: "path", width: 1 / 3, nearby: 4 },
  ]) {
    const study = structuredClone(pairedStudy) as any;
    Object.assign(study.config.weave, fields);
    assert.deepEqual(
      tesseractStudy(
        (await readStudyLink(await writeStudyLink("4d", study))).study,
      ),
      study,
    );
  }
  for (const key of ["sampling", "width", "nearby"])
    assert.equal(key in readWeave.config.weave!, false);
  // A carried point and its starting phase, kept while the point is not
  // carried; links without them carry no point.
  for (const fields of [
    { path: "polygon", transport: true, phase: Math.PI },
    { phase: -2.5 },
  ]) {
    const study = structuredClone(pairedStudy) as any;
    Object.assign(study.config.weave, fields);
    assert.deepEqual(
      tesseractStudy(
        (await readStudyLink(await writeStudyLink("4d", study))).study,
      ),
      study,
    );
  }
  for (const key of ["transport", "phase"])
    assert.equal(key in readWeave.config.weave!, false);
  const notCarried = structuredClone(pairedStudy) as any;
  notCarried.config.weave.transport = "yes";
  await refused(
    () => tesseractStudy(notCarried),
    "config.weave.transport",
    /boolean|true or false/,
  );
  const unknownSampling = structuredClone(pairedStudy) as any;
  unknownSampling.config.weave.sampling = "local";
  await refused(
    () => tesseractStudy(unknownSampling),
    "config.weave.sampling",
    /one of/,
  );
  const unknownPath = structuredClone(pairedStudy) as any;
  unknownPath.config.weave.path = "spiral";
  await refused(
    () => tesseractStudy(unknownPath),
    "config.weave.path",
    /one of/,
  );
  pane.config.mode = "base";
  await refused(() => tesseractStudy(pane), "config.mode", /one of/);
  // The 24-cell: links before it have no cell24 field and open unchanged;
  // its link restores the selection and view; a 24-cell link without them
  // opens the object's defaults; a cell beyond 24 or another view is
  // refused by name, and so is a mode the 24-cell does not offer.
  assert.equal("cell24" in tesseractStudy(tesseract()).config, false);
  const cellIndex = tesseractPresets.findIndex(
    (p) => p.config.object === "cell24",
  );
  const cellStudy: TesseractStudy = {
    ...tesseract(cellIndex),
    config: {
      ...tesseract(cellIndex).config,
      cell24: { selected: 17, view: "crystal" },
    },
    view: { yaw: 0.8, pitch: -0.3, zoom: 1.4, panX: 6, panY: 2 },
  };
  assert.deepEqual(
    tesseractStudy(
      (await readStudyLink(await writeStudyLink("4d", cellStudy))).study,
    ),
    cellStudy,
  );
  const bare = structuredClone(cellStudy) as any;
  delete bare.config.cell24;
  assert.deepEqual(tesseractStudy(bare).config.cell24, {
    selected: 0,
    view: "cell",
  });
  for (const [key, value] of [
    ["selected", 24],
    ["selected", -1],
    ["view", "faces"],
  ] as const) {
    const bad = structuredClone(cellStudy) as any;
    bad.config.cell24[key] = value;
    await refused(() => tesseractStudy(bad), `config.cell24.${key}`);
  }
  const sectioned = structuredClone(cellStudy) as any;
  sectioned.config.mode = "section";
  sectioned.config.slice = 0.25;
  sectioned.config.count = 25;
  sectioned.config.spread = 2.8;
  sectioned.motion = "crystal";
  assert.deepEqual(
    tesseractStudy(
      (await readStudyLink(await writeStudyLink("4d", sectioned))).study,
    ),
    sectioned,
  );
  const transient = structuredClone(sectioned);
  transient.config.cell24.emphasis = 0.5;
  await refused(() => tesseractStudy(transient), "config.cell24.emphasis");
  // Perspective is a 24-cell view with its eye distance; the section's
  // passage is not one of its motions, and a tesseract-only view is
  // refused by name.
  const perspective = structuredClone(cellStudy);
  perspective.config.mode = "perspective";
  perspective.config.distance = 2.05;
  perspective.motion = "xw";
  assert.deepEqual(
    tesseractStudy(
      (await readStudyLink(await writeStudyLink("4d", perspective))).study,
    ),
    perspective,
  );
  sectioned.config.mode = "perspective";
  await refused(() => tesseractStudy(sectioned), "motion", /one of/);
  sectioned.config.mode = "stereo";
  sectioned.motion = "double";
  await refused(() => tesseractStudy(sectioned), "config.mode", /one of/);
  // The tesseract and its 16-cell keep their own field: absent in every
  // earlier link, restored with its selection and view, defaulted when
  // missing, and refused by name beyond its eight cubes or with a
  // transient emphasis. A 24-cell link carries no cell16 field.
  assert.equal("cell16" in tesseractStudy(tesseract()).config, false);
  assert.equal("cell16" in tesseractStudy(cellStudy).config, false);
  const pairIndex = tesseractPresets.findIndex(
    (p) => p.config.object === "cell16",
  );
  const pairStudy: TesseractStudy = {
    ...tesseract(pairIndex),
    config: {
      ...tesseract(pairIndex).config,
      mode: "perspective",
      distance: 2.5,
      cell16: { selected: 7, view: "crystal" },
    },
    view: { yaw: 0.8, pitch: -0.3, zoom: 1.4, panX: 6, panY: 2 },
  };
  assert.deepEqual(
    tesseractStudy(
      (await readStudyLink(await writeStudyLink("4d", pairStudy))).study,
    ),
    pairStudy,
  );
  const barePair = structuredClone(pairStudy) as any;
  delete barePair.config.cell16;
  assert.deepEqual(tesseractStudy(barePair).config.cell16, {
    selected: 0,
    view: "cell",
  });
  for (const [key, value] of [
    ["selected", 8],
    ["selected", -1],
    ["view", "faces"],
    ["emphasis", 0.5],
  ] as const) {
    const bad = structuredClone(pairStudy) as any;
    bad.config.cell16[key] = value;
    await refused(() => tesseractStudy(bad), `config.cell16.${key}`);
  }
  const pairSections = structuredClone(pairStudy) as any;
  pairSections.config.mode = "section";
  pairSections.config.slice = -4.05;
  pairSections.config.spread = 4;
  pairSections.config.count = 25;
  pairSections.motion = "crystal";
  assert.deepEqual(
    tesseractStudy(
      (await readStudyLink(await writeStudyLink("4d", pairSections))).study,
    ),
    pairSections,
  );
  // The square-root journey: links before it have no root field; its link
  // restores radius, sheet, endpoints and both cameras; one without root
  // opens the object's defaults; a link never carries playback progress.
  assert.equal("root" in tesseractStudy(tesseract()).config, false);
  const rootIndex = tesseractPresets.findIndex(
    (p) => p.config.object === "root",
  );
  const journey: TesseractStudy = {
    ...tesseract(rootIndex),
    config: {
      ...tesseract(rootIndex).config,
      samples: 2048,
      root: { radius: 2.5, sheet: "minus", from: 4 * Math.PI, to: 0 },
    },
    view: { yaw: 0.8, pitch: -0.3, zoom: 1.4, panX: 6, panY: 2 },
    diagramView: { yaw: 0.32, pitch: 0.35, zoom: 0.7, panX: -40, panY: 12 },
  };
  assert.deepEqual(
    tesseractStudy(
      (await readStudyLink(await writeStudyLink("4d", journey))).study,
    ),
    journey,
  );
  // A translated circle carries its center; a link made before translated
  // circles carries none and opens the origin circle it drew.
  const translated: TesseractStudy = {
    ...journey,
    config: {
      ...journey.config,
      root: { ...journey.config.root!, offset: 1.1, direction: -2 * Math.PI },
    },
  };
  assert.deepEqual(
    tesseractStudy(
      (await readStudyLink(await writeStudyLink("4d", translated))).study,
    ),
    translated,
  );
  const before = tesseractStudy(
    (await readStudyLink(await writeStudyLink("4d", journey))).study,
  ).config.root!;
  assert.equal("offset" in before || "direction" in before, false);
  // A higher root carries its degree and its sheet's turn; a link made
  // before higher roots carries neither and opens the square root it drew.
  const higher: TesseractStudy = {
    ...translated,
    config: {
      ...translated.config,
      root: {
        ...translated.config.root!,
        sheet: "plus",
        degree: 5,
        branch: 3,
        to: 10 * Math.PI,
      },
    },
  };
  assert.deepEqual(
    tesseractStudy(
      (await readStudyLink(await writeStudyLink("4d", higher))).study,
    ),
    higher,
  );
  assert.equal("degree" in before || "branch" in before, false);
  const bareJourney = structuredClone(journey) as any;
  delete bareJourney.config.root;
  assert.deepEqual(
    tesseractStudy(bareJourney).config.root,
    (await import("../web/tesseract/objects")).objects.root.defaults(
      tesseractPresets[0].config,
    ).root,
  );
  for (const [key, value] of [
    ["sheet", "both"],
    ["trace", 0.5],
    ["radius", "2"],
    ["offset", "1"],
    ["direction", true],
    ["degree", 7],
    ["degree", 1],
    ["branch", 6],
    ["branch", -1],
  ] as const) {
    const bad = structuredClone(journey) as any;
    bad.config.root[key] = value;
    await refused(() => tesseractStudy(bad), `config.root.${key}`);
  }
  const offered = structuredClone(journey) as any;
  offered.config.mode = "orthographic";
  await refused(() => tesseractStudy(offered), "config.mode", /one of/);
});

// Links made by version 1 of the format, frozen when it shipped. They must
// keep opening with these values as studies gain fields: extend a schema's
// defaults rather than regenerating these.
const v1 = {
  "2d":
    "jVbbbuM2EP0XPiVOrFKkrv6ABYpiX4o-7KLYBWiJTrihSJWivHKD_HtnSFp2ahTNQxCNNdcz" +
    "Z2b0So5klz8SY73cW_tCdoT15JFMfu5PZPdKOmsO6gmfXpTp4bU8Wj17CTrd7I4S34jg4mDd" +
    "IDxoODtr6YPKgv42nZ3u_D2I4JHwzaRMFB2I-QPNeNDgm_DjoAzZUfgvwDhnWVlVvKZVXvCy" +
    "zWv2eHEPkZ3VGpwoM6ke4x3UIvvfRa_miezKrOBVWeFfmze0BdP0BrwIN5AdfyTjs5jAFX17" +
    "JFpNk_hhUQFqGkatAAT5JRS3il9jrU7-NUvTnb4EJ6v4NfhOPvOsrGndVpxVdVs0bVVBEC_d" +
    "AAH-fL0YBY_n1PLrlN4pbYuLFs2K8j8Vq2s9dqX2DZ5nN83KY4XhUbqYzBIinwLy0ygldDpH" +
    "twv6qBiH9BuaN2VTc15Fxaxu8obnRcOKqqGsbW4stxCesZLRlvMWGgE9LJJtWxctq9uc5eCE" +
    "octb25bStmoaAI-yIm-TZcF50_Cat3lelyXYfsA0lra9Mf5AxtXZ9H8zvsGpOJv-C6j2yhRa" +
    "0onRzw4blFEKzoDEUvfYIZyeUxobsbnLt8t3dr85bRccUHCwto5mqXkpFR4kjt7lBP6RjMhw" +
    "hSzuYvsP4PTubtmK--_s4YSOQXpYJQih5VHqSHcxKB3WgTRirzF172aJxLdDYpm3wP0MYOns" +
    "bCBCC_F-wsqwP0Mpn3Gst6C3fMbBhodT_AmmBJ_DtGclGHVSaxyECjMW3jvReevQySBGSLrT" +
    "6gC7BreUCPaA8x6NMXZItw_sxCUmnE9ArhBlCHGvABaHHaAUGK9gKoWXELWhNPxyQJBijR8r" +
    "or4UUV-KqCh9A2mys-vk1RIdrQKMYBztpLyyJiW5dpEI86TBYNuiYH41Hew3RDUPA221PJe1" +
    "Wpg_nDDToGAz9sGTPRwm6YMKlOuFwQxoQKV7edfLg9DT2kzgaxm7GR5SN3F1dcp1GkFK-rh8" +
    "lQm3Iaxf2Pzq6RnLmp4D55IFud5HZVq94em8ma5uCXL-fBHWmwFNay5n492FqDIGs9WUnNZ5" +
    "3ZZNtbYdQYk4nxnA0vbBlkgD5LZjiDnYkH33nFgVsYfD5R9G9QtLdwwzEps1J0wniXLx0lxw" +
    "PBcbb1u5WTVxAiGsm1LHO2ipdDedXE9B0B9nvKkRH6gNDxH2gAWaAv4oFGi2h0714XYFgAgl" +
    "CSJSbEaFwbU0T_4ZkWgiiX5LbJS90Djw4hTuwSvZh75E_vfSqeNl5FPIVKtamRnfHpXzMzhL" +
    "olhWXSSQGGDOUr1VLHjLgAd_W2ReHH9hFHxGJIRSZ0bhwNRjchcvYUYhvdkl9ToQF9bFS1yM" +
    "QIMnGT9ItP6EXwbkTHLoLaKJLCeIzbe3t7d_AA",
  "3d":
    "nVbbcts4DP2VDp-a1PLoYsmXf8jTvrSzk87QFGWzoUiVopzYHv_7AqAkK67TdvbFJgEQAMGD" +
    "A53ZgW2SGTPWy621L2zDspLNWOu78sg2ZyasqdQOV5V1Nfdg4K3rWrABVetdJ7yyBsSlPEht" +
    "G77VEpSNhT849Qbu5_mMgbN4xk6wu8yYMgfpWjoGEaTx0vW28cQyBkvHSwXBNikeajoMv-Wt" +
    "ZMGJ1Z2nKNyIvXV00FZVKz0tK14rTbeQBtMq2abiupWgcbZmmwi8ekvOhe0MHMov4HjPXW2N" +
    "En9MDjQ15PYv1MbJn5004kjFFLZVZrz9zaGJKvhLetVl9s5PlN44Sv_kKL3vKLvxE988xgcq" +
    "8PM8Y7UyJKg5qIt5usqSVZ7Fy2S5zlfFBSvJazr-ogzUlznrOQIigpOqVidldoAGJyvpIJ2P" +
    "cuBmh3ABgX9VrX__kAifV1X6Pa4zxKbjpmxDqbVtOwdHWSt5jbBwHT30mTXceYNvxxAbCGq_" +
    "d5KXfQosnS8eoTCf_QOjbEgAxQgCSIwl84I8cgQZBGv3qvIhYcEN1-hpAChkBmk2zlYKb8IS" +
    "8FFLp0rFDagXWCol9Rg9OvZR3_pgHLtOyjIA6lfg3EFMkEUfG0aDJbykbAVvILM0vnnVJJ3n" +
    "RZEt4yJZZPk6WQKOOF4ozSHppnNtpzwVFJfQt3cTnC8BFHGxXCXJqsgXywJu00h8ieRO7tFf" +
    "2Ef_y3_0NwGe8QEbT8CJ53Gc35ZkvsS7A7IqLqboHqiPU7dt8fQKfNHJ7ql30T3dbZYZOwwW" +
    "h48sun943WgJJcZXOIy7DHSicwdcJyn2ExKoHPlsQnoAcUGdkhN0jy2mr5DF-MDU0I1aCg_3" +
    "MElg_7Rnaa12e-RY6B2utdR41ZOqO-o9wJCWBx6cRGvYt7Zzd3s6g9hamh2eo3SFVIfAo43m" +
    "yDcwcQzOCR6yFkn4S-mvVSdJxLVV2DzrAmlZQS2UCFCssHG-p5--fDrS7-l7Gl4lwbgwh2i1" +
    "tW-UG5U9SpA73p7C-8LyOBEfr-LTRHwaxNjxUmts5BW2KVWSKmtwKuoPaK0fMwQSHDQBLZNR" +
    "M463-QIsui3hsfgFFkMpEzzfUEl_ggfIZADIuojx9UxY92AZuOYzuP8CsXPiu-zRPzzQKn0c" +
    "ue-eCXJhb4IERVqUZUH2-9EQXgPvqPmRSON87Sf4apDE1DAd2hHEstxh-kEJNAqDxfhRAKwf" +
    "rMMWmPaH7AEdJPA5YkBi3dWGvkHCOnxyyKuxc7JtrClxKl2DNHvpRqMB3mF3eO8c4KCaVk7z" +
    "C1Opzx_n4lWJw2kIrZzQV9VkSAQB-PlBodTViDtnXyfeZDm95HFnr8cHmgi7AM9xO_BEn6MV" +
    "XCfvdum1XkJBbUbbnjOQP_tyKOc7RP6gH1p8yHHokT5NbPtxR52Jyws6kq-IjiN_RfSvwVb5" +
    "QGH4RWOxhQLwufmK0oSW36ixMvp4UHXPSmdW2xLZxbqtQoIT8AoOkMj2VuMnQNm53rSgSosX" +
    "HGfPl8vlPw",
  "4d":
    "bZLbToQwEIbfZa6RwLYcH8AX0BiN8aJLB7YKLSktm3XDuzuFPWhiSMg_p38-JpxhhjqNQBuH" +
    "e2O-oAYuIYLJeXmC-gyN0a3qgjL7T2wcNfSqddRihVR-gnoXgfN7hDqJ8yyCxtsZKU1yMJLS" +
    "YLFFi7pBGhK660P1PYluz0cEUk1OhI6a0-5eBZWQGi0KCTWLKd0Yr90K21klt7oYxtUuD_Ve" +
    "jev8yhfQUTu01120ZfLjaKxbkQ-ouoML0GVSJWleVZwVvOJFdoEMpaLMWFWmOWNVwXnJImit" +
    "GcjxIY2zi6kzFN_D7SqPa1sSJ9k180xtu2UhOnFCOwU-lF1gd9YjfZNXMkSt6CcKW9HcaxP2" +
    "dHmUT_RWRpMx-cwKj8HlJI5hEy0alWsOQdMNvk0ASGNCHoV-Xa9F4m2blUp0Vgwvfy3Y7pcH" +
    "y24m_1oMZkMBabffQXorthRflh8",
};

// A polar source needs its radius and angle; one a link leaves out reads as
// 0, as its field shows it and as Go would take it, so the study opens
// rather than failing on a value the reader cannot see is missing.
test("a polar source's missing radius or angle opens as 0", async () => {
  const study = planar(2) as any;
  study.config.source = {
    ...study.config.source,
    kind: "point",
    coordinates: "polar",
    radius: 1.5,
  };
  let read = planarStudy(study);
  assert.equal(read.config.source.radius, 1.5);
  assert.equal(read.config.source.theta, 0);
  delete study.config.source.radius;
  study.config.source.theta = 0.5;
  read = planarStudy(study);
  assert.equal(read.config.source.radius, 0);
  assert.equal(read.config.source.theta, 0.5);
  // A Cartesian source keeps them absent.
  delete study.config.source.coordinates;
  delete study.config.source.theta;
  read = planarStudy(study);
  assert.equal("radius" in read.config.source, false);
  assert.equal("theta" in read.config.source, false);
});

test("links made by version 1 keep opening", async () => {
  const planarLink = await readStudyLink(v1["2d"]);
  assert.equal(planarLink.notebook, "2d");
  const p = planarStudy(planarLink.study);
  assert.equal(p.config.curve.format, "roulette");
  assert.equal(p.config.curve.roulette.fixedRadius, 2 * Math.E);
  assert.deepEqual(p.bounds, { min: "0", max: "4*pi" });
  assert.equal(p.layers.lines, false);
  assert.deepEqual(p.camera, { x: 60, y: -25, zoom: 1.5 });
  assert.deepEqual(p.animation, {
    mode: "parameters",
    camera: "fit",
    duration: 7.5,
    tracks: [{ target: "rollFixed", from: "2*e", to: "pi" }],
    // Links made before repeat and pace play once, steadily.
    repeat: "once",
    pace: "steady",
    // Links made before the 2D probe keep it at its t.
    probeMotion: "stays",
  });
  // Links made before the 2D probe open without it, and before line weights
  // with regular strokes.
  assert.deepEqual(p.probe, { enabled: false, position: 0.5 });
  assert.equal(p.weight, "regular");

  const spatialLink = await readStudyLink(v1["3d"]);
  assert.equal(spatialLink.notebook, "3d");
  const s = spatialStudy(spatialLink.study);
  assert.equal(s.config.format, "torus");
  assert.equal(s.config.tube, Math.PI / 5);
  assert.equal(s.layers.rulings, false);
  assert.deepEqual(s.view, {
    yaw: 0.9,
    pitch: 0.2,
    zoom: 1.8,
    panX: 0.1,
    panY: -0.3,
  });
  assert.equal(s.animation.mode, "orbit");
  // Links made before refinement mesh the grid alone.
  assert.equal(s.config.implicit.refine, 0);
  // Links made before the parameter probe open without it.
  assert.deepEqual(s.probe, {
    enabled: false,
    position: 0.5,
    target: "curve",
    across: 0.5,
  });
  // Links made before the cut open without it.
  assert.deepEqual(s.cut, defaultCut);
  // Links made before seeing through open opaque, hiding hidden lines, and
  // links made before line weights draw hairlines, as they did.
  assert.deepEqual(s.sight, { ...defaultSight, weight: "hairline" });
  // Links made before the perspective option open orthographic.
  assert.equal(s.projection, "orthographic");
  // Links made before camera paths fly none.
  assert.deepEqual(s.animation.path, defaultPath);
  // Links made before the probe moved with parameters keep it in place.
  assert.equal(s.animation.probeMotion, "stays");

  const fourLink = await readStudyLink(v1["4d"]);
  assert.equal(fourLink.notebook, "4d");
  const f = tesseractStudy(fourLink.study);
  assert.equal(f.config.object, "lift");
  assert.equal(f.config.lift!.height, (1 + Math.sqrt(5)) / 4);
  assert.equal(f.layers.guides, false);
  assert.equal(f.view.zoom, 1.3);
  assert.equal(f.motion, "drift");
  assert.equal(f.duration, 4);
  assert.equal(f.repeat, "once");
  assert.equal(f.pace, "steady");
});

test("a link carries a cut's other planes and their side, and refuses bad ones", async () => {
  const several: SpatialStudy = {
    ...spatial(),
    cut: {
      ...defaultCut,
      enabled: true,
      others: [
        { normal: { x: 1, y: 0, z: 0 }, offset: 0.25 },
        { normal: { x: 0, y: -100000, z: 0 }, offset: -100000 },
      ],
      beyond: "any",
    },
  };
  const read = await readStudyLink(await writeStudyLink("3d", several));
  assert.deepEqual(spatialStudy(read.study), several);
  // One-plane cuts, and links made before other planes, have neither field.
  const one: SpatialStudy = {
    ...spatial(),
    cut: { ...defaultCut, enabled: true },
  };
  const conformed = spatialStudy(structuredClone(one));
  assert.deepEqual(conformed, one);
  assert.equal("others" in conformed.cut, false);
  assert.equal("beyond" in conformed.cut, false);
  const bad = (change: (cut: any) => void) => {
    const s = structuredClone(several) as any;
    change(s.cut);
    return () => spatialStudy(s);
  };
  await refused(
    bad((c) => (c.others[1].normal = { x: 0, y: 0, z: 0 })),
    "cut.others[1].normal",
    /not be zero/,
  );
  // An off cut may keep any planes it was left with.
  assert.doesNotThrow(
    bad((c) => {
      c.others[0].normal = { x: 0, y: 0, z: 0 };
      c.enabled = false;
    }),
  );
  await refused(
    bad((c) => (c.others[0].offset = 100001)),
    "cut.others[0].offset",
  );
  await refused(
    bad((c) => (c.others[0].normal.z = Infinity)),
    "cut.others[0].normal.z",
  );
  await refused(
    bad((c) => (c.others[0].tilt = 1)),
    "cut.others[0].tilt",
  );
  // Six planes in all: the first and five others.
  await refused(
    bad(
      (c) =>
        (c.others = Array.from({ length: 6 }, () => ({
          normal: { x: 1, y: 0, z: 0 },
          offset: 0,
        }))),
    ),
    "cut.others",
    /more than 5/,
  );
  await refused(
    bad((c) => (c.beyond = "all")),
    "cut.beyond",
  );
});

test("a link carries the cut and a peel; refuses a zero normal and a peel without the cut", async () => {
  const study: SpatialStudy = {
    ...spatial(),
    animation: { ...spatial().animation, mode: "cut", camera: "follow" },
  };
  const read = await readStudyLink(await writeStudyLink("3d", study));
  assert.deepEqual(spatialStudy(read.study), study);
  // Every scope, and the limits themselves.
  for (const cuts of ["surface", "sheets", "all"] as const) {
    const edge: SpatialStudy = {
      ...spatial(),
      cut: {
        enabled: true,
        normal: { x: 100000, y: -100000, z: 0 },
        offset: -100000,
        cuts,
        edge: true,
      },
    };
    assert.deepEqual(spatialStudy(structuredClone(edge)), edge, cuts);
  }
  // A cut missing fields takes their defaults.
  const partial = structuredClone(spatial()) as any;
  partial.cut = { enabled: true, offset: 0.5 };
  assert.deepEqual(spatialStudy(partial).cut, {
    ...defaultCut,
    enabled: true,
    offset: 0.5,
  });
  const bad = (change: (cut: any, s: any) => void) => {
    const s = structuredClone(study) as any;
    change(s.cut, s);
    return () => spatialStudy(s);
  };
  await refused(
    bad((c) => (c.normal = { x: 0, y: 0, z: 0 })),
    "cut.normal",
    /not be zero/,
  );
  // An off cut may keep any plane it was left with.
  assert.doesNotThrow(
    bad((c, s) => {
      c.normal = { x: 0, y: 0, z: 0 };
      c.enabled = false;
      s.animation.mode = "reveal";
    }),
  );
  await refused(
    bad((c) => (c.offset = 100001)),
    "cut.offset",
  );
  await refused(
    bad((c) => (c.normal.y = -1e6)),
    "cut.normal.y",
  );
  await refused(
    bad((c) => (c.cuts = "lines")),
    "cut.cuts",
  );
  await refused(
    bad((c) => (c.edge = "yes")),
    "cut.edge",
  );
  await refused(
    bad((c) => (c.extra = 1)),
    "cut.extra",
  );
  await refused(
    bad((c) => (c.enabled = false)),
    "animation.mode",
    /only while the cut is on/,
  );
});

test("a link carries seeing through, line weight, taper, dashes and fading; refuses an opacity outside its range or an unknown way", async () => {
  for (const hidden of ["hide", "faint", "dashed"] as const)
    for (const sheets of ["opaque", "through"] as const)
      for (const opacity of [0.05, 0.8])
        for (const weight of ["hairline", "fine", "regular", "bold"] as const) {
          const study: SpatialStudy = {
            ...spatial(),
            sight: { sheets, opacity, hidden, weight },
          };
          const read = await readStudyLink(await writeStudyLink("3d", study));
          assert.deepEqual(spatialStudy(read.study), study);
        }
  // Strokes taper with depth, or stay even; links made before tapering
  // have no depth and draw even strokes.
  for (const depth of ["even", "taper"] as const) {
    const study: SpatialStudy = {
      ...spatial(),
      sight: { ...defaultSight, depth },
    };
    const read = await readStudyLink(await writeStudyLink("3d", study));
    assert.deepEqual(spatialStudy(read.study), study);
  }
  assert.equal(defaultSight.depth, undefined);
  assert.equal(spatialStudy(spatial()).sight.depth, undefined);
  // Dashes are measured in space or on the page; links made before the
  // choice have none and measure them in space.
  for (const dashes of ["space", "page"] as const) {
    const study: SpatialStudy = {
      ...spatial(),
      sight: { ...defaultSight, hidden: "dashed", dashes },
    };
    const read = await readStudyLink(await writeStudyLink("3d", study));
    assert.deepEqual(spatialStudy(read.study), study);
  }
  assert.equal(defaultSight.dashes, undefined);
  assert.equal(spatialStudy(spatial()).sight.dashes, undefined);
  // Hidden lines fade once or behind each layer; links made before the
  // choice have none and fade once.
  for (const fade of ["nearest", "each"] as const)
    for (const hidden of ["faint", "dashed"] as const) {
      const study: SpatialStudy = {
        ...spatial(),
        sight: { ...defaultSight, sheets: "through", hidden, fade },
      };
      const read = await readStudyLink(await writeStudyLink("3d", study));
      assert.deepEqual(spatialStudy(read.study), study);
    }
  assert.equal(defaultSight.fade, undefined);
  assert.equal(spatialStudy(spatial()).sight.fade, undefined);
  // The probe behind sheets has its own way, whatever other lines do;
  // links made before the choice have none, and the probe is drawn as
  // other lines are.
  for (const probe of ["hide", "faint", "dashed"] as const)
    for (const hidden of ["hide", "faint"] as const) {
      const study: SpatialStudy = {
        ...spatial(),
        sight: { ...defaultSight, hidden, probe },
      };
      const read = await readStudyLink(await writeStudyLink("3d", study));
      assert.deepEqual(spatialStudy(read.study), study);
    }
  assert.equal(defaultSight.probe, undefined);
  assert.equal(spatialStudy(spatial()).sight.probe, undefined);
  // Missing fields take their defaults, except the line weight: a link
  // without one was made before weights and keeps its hairlines.
  const partial = structuredClone(spatial()) as any;
  partial.sight = { hidden: "faint" };
  assert.deepEqual(spatialStudy(partial).sight, {
    ...defaultSight,
    hidden: "faint",
    weight: "hairline",
  });
  assert.equal(defaultSight.weight, "regular");
  const bad = (change: (sight: any) => void) => {
    const s = structuredClone(spatial()) as any;
    change(s.sight);
    return () => spatialStudy(s);
  };
  await refused(
    bad((v) => (v.opacity = 0.9)),
    "sight.opacity",
  );
  await refused(
    bad((v) => (v.opacity = 0.01)),
    "sight.opacity",
  );
  await refused(
    bad((v) => (v.sheets = "glass")),
    "sight.sheets",
  );
  await refused(
    bad((v) => (v.hidden = "dotted")),
    "sight.hidden",
  );
  await refused(
    bad((v) => (v.weight = "heavy")),
    "sight.weight",
  );
  await refused(
    bad((v) => (v.depth = "steep")),
    "sight.depth",
  );
  await refused(
    bad((v) => (v.dashes = "dotted")),
    "sight.dashes",
  );
  await refused(
    bad((v) => (v.fade = "every")),
    "sight.fade",
  );
  await refused(
    bad((v) => (v.probe = "lines")),
    "sight.probe",
  );
  await refused(
    bad((v) => (v.extra = 1)),
    "sight.extra",
  );
});

test("2D and 4D links carry the line weight; older links draw regular strokes; an unknown weight is refused", async () => {
  for (const weight of ["hairline", "fine", "regular", "bold"] as const) {
    const flat: PlanarStudy = { ...planar(), weight };
    const read2 = await readStudyLink(await writeStudyLink("2d", flat));
    assert.deepEqual(planarStudy(read2.study), flat, `2D ${weight}`);
    const four: TesseractStudy = {
      ...tesseract(),
      layers: { ...tesseract().layers, weight },
    };
    const read4 = await readStudyLink(await writeStudyLink("4d", four));
    assert.deepEqual(tesseractStudy(read4.study), four, `4D ${weight}`);
  }
  // Links made before line weights drew what regular draws.
  const old2 = structuredClone(planar()) as any;
  delete old2.weight;
  assert.equal(planarStudy(old2).weight, "regular");
  const old4 = structuredClone(tesseract()) as any;
  delete old4.layers.weight;
  assert.equal(tesseractStudy(old4).layers.weight, undefined);
  for (const value of ["heavy", 2, null]) {
    const bad2 = structuredClone(planar()) as any;
    bad2.weight = value;
    await refused(() => planarStudy(bad2), "weight");
    const bad4 = structuredClone(tesseract()) as any;
    bad4.layers.weight = value;
    await refused(() => tesseractStudy(bad4), "layers.weight");
  }
});

test("a link carries the manual camera's projection; refuses an unknown one", async () => {
  for (const projection of [
    "orthographic",
    "narrow",
    "normal",
    "wide",
  ] as const) {
    const study: SpatialStudy = { ...spatial(), projection };
    const read = await readStudyLink(await writeStudyLink("3d", study));
    assert.deepEqual(spatialStudy(read.study), study);
  }
  // A link without it opens orthographic.
  const partial = structuredClone(spatial()) as any;
  delete partial.projection;
  assert.equal(spatialStudy(partial).projection, "orthographic");
  for (const value of ["fisheye", 50, null]) {
    const s = structuredClone(spatial()) as any;
    s.projection = value;
    await refused(() => spatialStudy(s), "projection");
  }
});

test("a link carries the chosen lens angle in whole degrees, the normal lens's in older links; refuses others", async () => {
  for (const lensAngle of [1, 12, 140, 150]) {
    const study: SpatialStudy = {
      ...spatial(),
      projection: "chosen",
      lensAngle,
    };
    const read = await readStudyLink(await writeStudyLink("3d", study));
    assert.deepEqual(spatialStudy(read.study), study);
  }
  // A named lens keeps the angle last chosen, for when it is chosen again.
  const kept: SpatialStudy = { ...spatial(), projection: "wide", lensAngle: 9 };
  assert.deepEqual(
    spatialStudy((await readStudyLink(await writeStudyLink("3d", kept))).study),
    kept,
  );
  // A link from before the chosen angle opens at the normal lens's.
  const partial = structuredClone(spatial()) as any;
  delete partial.lensAngle;
  assert.equal(spatialStudy(partial).lensAngle, 50);
  for (const value of [0, 0.5, 12.5, 151, -10, "wide", null, Infinity]) {
    const s = structuredClone(spatial()) as any;
    s.projection = "chosen";
    s.lensAngle = value;
    await refused(() => spatialStudy(s), "lensAngle");
  }
});

test("a link carries a lens's target depth; older links have none, and nonfinite ones are refused", async () => {
  for (const targetDepth of [-3.25, 0, 7.5]) {
    const study: SpatialStudy = {
      ...spatial(),
      view: { ...spatial().view, targetDepth },
    };
    const read = await readStudyLink(await writeStudyLink("3d", study));
    assert.deepEqual(spatialStudy(read.study), study);
  }
  // A view that never zoomed toward a detail has none, as older links.
  const plain = spatialStudy(
    (await readStudyLink(await writeStudyLink("3d", spatial()))).study,
  );
  assert.equal("targetDepth" in plain.view, false);
  for (const value of ["near", null, Infinity, NaN]) {
    const s = structuredClone(spatial()) as any;
    s.view.targetDepth = value;
    await refused(() => spatialStudy(s), "view.targetDepth");
  }
});

test("a link carries how the probe moves while parameters vary; a grid's probe stays", async () => {
  for (const probeMotion of ["stays", "length", "along"] as const) {
    const study: SpatialStudy = {
      ...spatial(),
      animation: { ...spatial().animation, mode: "parameters", probeMotion },
    };
    const read = await readStudyLink(await writeStudyLink("3d", study));
    assert.deepEqual(spatialStudy(read.study), study);
  }
  // A link without it keeps the probe in place.
  const partial = structuredClone(spatial()) as any;
  delete partial.animation.probeMotion;
  assert.equal(spatialStudy(partial).animation.probeMotion, "stays");
  for (const value of ["slides", 1, null]) {
    const s = structuredClone(spatial()) as any;
    s.animation.probeMotion = value;
    await refused(() => spatialStudy(s), "animation.probeMotion");
  }
  // A surface's probe stands on a grid, which has rows, not a length: a
  // share of it stays, as the panel's does, even with the probe off.
  const patch = spatialPresets.findIndex((p) => p.config.format === "surface");
  for (const enabled of [true, false]) {
    const grid = structuredClone(spatial(patch)) as any;
    grid.probe = { ...grid.probe, target: "surface", enabled };
    grid.animation.probeMotion = "length";
    assert.equal(spatialStudy(grid).animation.probeMotion, "stays");
    grid.animation.probeMotion = "along";
    assert.equal(spatialStudy(grid).animation.probeMotion, "along");
  }
  // A grid's probe held at its own u and v travels in a link; on the curve
  // its point is its t, so it stays there.
  const held = structuredClone(spatial(patch)) as SpatialStudy;
  held.probe = { ...held.probe, target: "surface", enabled: true };
  held.animation = {
    ...held.animation,
    mode: "parameters",
    probeMotion: "point",
  };
  const read = await readStudyLink(await writeStudyLink("3d", held));
  assert.deepEqual(spatialStudy(read.study), held);
  const curve = structuredClone(spatial()) as any;
  curve.animation.probeMotion = "point";
  assert.equal(spatialStudy(curve).animation.probeMotion, "stays");
});

test("a link carries whether a refined receiver plays at full refinement", async () => {
  const study: SpatialStudy = {
    ...spatial(),
    animation: {
      ...spatial().animation,
      mode: "parameters",
      fullRefinement: true,
    },
  };
  const read = await readStudyLink(await writeStudyLink("3d", study));
  assert.deepEqual(spatialStudy(read.study), study);
  // Off is the default, which links leave out, as they did before it.
  assert.equal("fullRefinement" in spatial().animation, false);
  const off = structuredClone(study) as any;
  off.animation.fullRefinement = false;
  assert.equal("fullRefinement" in spatialStudy(off).animation, false);
  for (const value of ["yes", 1, null]) {
    const s = structuredClone(study) as any;
    s.animation.fullRefinement = value;
    await refused(() => spatialStudy(s), "animation.fullRefinement");
  }
});

test("a link carries a camera path, its leg times and its flight; refuses turns, times, views and names outside their limits", async () => {
  const study: SpatialStudy = {
    ...spatial(),
    animation: { ...spatial().animation, mode: "path", duration: 24 },
  };
  const read = await readStudyLink(await writeStudyLink("3d", study));
  assert.deepEqual(spatialStudy(read.study), study);
  // A path may be unfinished: no views, or one, while it is being made.
  for (const keys of [[], study.animation.path.keys.slice(0, 1)]) {
    const short = structuredClone(study);
    short.animation.path.keys = keys;
    assert.deepEqual(spatialStudy(structuredClone(short)), short);
  }
  // A path without a style flies steadily; an animation without a path
  // flies none.
  const partial = structuredClone(spatial()) as any;
  delete partial.animation.path.style;
  assert.equal(spatialStudy(partial).animation.path.style, "steady");
  delete partial.animation.path;
  assert.deepEqual(spatialStudy(partial).animation.path, defaultPath);
  const bad = (change: (path: any) => void) => {
    const s = structuredClone(study) as any;
    change(s.animation.path);
    return () => spatialStudy(s);
  };
  const keys = "animation.path.keys";
  await refused(
    bad((p) => (p.keys = Array.from({ length: maxKeys + 1 }, () => p.keys[0]))),
    keys,
  );
  await refused(
    bad((p) => (p.keys[1].turns = 1.5)),
    `${keys}[1].turns`,
    /whole/,
  );
  await refused(
    bad((p) => (p.keys[1].turns = 9)),
    `${keys}[1].turns`,
  );
  await refused(
    bad((p) => (p.keys[0].turns = 1)),
    `${keys}[0].turns`,
    /first/,
  );
  // A view without a leg time keeps none, as in links made before them;
  // the first view may state its 1 but no other time.
  const untimed = structuredClone(study) as any;
  delete untimed.animation.path.keys[2].leg;
  assert.equal("leg" in spatialStudy(untimed).animation.path.keys[2], false);
  const first = structuredClone(study);
  first.animation.path.keys[0].leg = 1;
  assert.equal(spatialStudy(first).animation.path.keys[0].leg, 1);
  for (const leg of [legRange[0], legRange[1]]) {
    const edge = structuredClone(study);
    edge.animation.path.keys[1].leg = leg;
    assert.equal(spatialStudy(edge).animation.path.keys[1].leg, leg);
  }
  for (const leg of [0, legRange[0] / 2, legRange[1] + 0.5, "2", null])
    await refused(
      bad((p) => (p.keys[1].leg = leg)),
      `${keys}[1].leg`,
    );
  await refused(
    bad((p) => (p.keys[0].leg = 2)),
    `${keys}[0].leg`,
    /first/,
  );
  await refused(
    bad((p) => (p.keys[2].pitch = 1.6)),
    `${keys}[2].pitch`,
  );
  await refused(
    bad((p) => (p.keys[2].zoom = 0.1)),
    `${keys}[2].zoom`,
  );
  await refused(
    bad((p) => (p.keys[2].yaw = "1")),
    `${keys}[2].yaw`,
  );
  await refused(
    bad((p) => (p.keys[2].name = "x".repeat(61))),
    `${keys}[2].name`,
    /60/,
  );
  await refused(
    bad((p) => (p.keys[2].roll = 0)),
    `${keys}[2].roll`,
  );
  await refused(
    bad((p) => (p.style = "bouncy")),
    "animation.path.style",
  );
  await refused(
    bad((p) => (p.keys = {})),
    keys,
  );
});

test("links preserve optional key-view easing and reject nonboolean values", async () => {
  for (const notebook of ["2d", "3d"] as const) {
    const s = notebook === "3d" ? spatial() : planar();
    const conform = notebook === "3d" ? spatialStudy : planarStudy;
    const study = s as any;
    study.animation.path ??= { style: "steady", keys: [] };
    assert.equal("ease" in conform(study).animation.path!, false);
    for (const ease of [true, false]) {
      study.animation.path.ease = ease;
      const back = await readStudyLink(await writeStudyLink(notebook, study));
      assert.equal((conform(back.study).animation.path as any).ease, ease);
    }
    for (const ease of ["true", 1, null]) {
      study.animation.path.ease = ease;
      await refused(() => conform(study), "animation.path.ease");
    }
  }
});

test("links round-trip easing factors in both notebooks and retain legacy defaults", async () => {
  for (const notebook of ["2d", "3d"] as const) {
    const study = (notebook === "3d" ? spatial() : planar()) as any;
    const conform = notebook === "3d" ? spatialStudy : planarStudy;
    study.animation.path ??= { style: "steady", keys: [] };
    study.animation.path.ease = true;
    assert.equal("easingFactor" in conform(study).animation.path!, false);
    for (const easingFactor of [0, 0.25, 0.5, 1]) {
      study.animation.path.easingFactor = easingFactor;
      const back = await readStudyLink(await writeStudyLink(notebook, study));
      assert.equal(
        (conform(back.study).animation.path as any).easingFactor,
        easingFactor,
      );
    }
    for (const easingFactor of [-0.01, 1.01, "0.5", null, NaN, Infinity]) {
      study.animation.path.easingFactor = easingFactor;
      await refused(() => conform(study), "animation.path.easingFactor");
    }
  }
});

test("a link carries what a camera path turns about; older links turn about the plane", async () => {
  const study: SpatialStudy = {
    ...spatial(),
    animation: { ...spatial().animation, mode: "path" },
  };
  // A path without a pivot, as every link made before it, keeps none: it
  // turns about the plane through the study's center.
  assert.equal(
    "pivot" in spatialStudy(structuredClone(study)).animation.path,
    false,
  );
  for (const pivot of ["plane", "geometry"] as const) {
    const s = structuredClone(study);
    s.animation.path.pivot = pivot;
    const read = await readStudyLink(await writeStudyLink("3d", s));
    assert.equal(spatialStudy(read.study).animation.path.pivot, pivot);
  }
  for (const pivot of ["center", "", 1, null]) {
    const s = structuredClone(study) as any;
    s.animation.path.pivot = pivot;
    await refused(() => spatialStudy(s), "animation.path.pivot");
  }
});

test("a link carries a flight that fits each frame; older links draw every frame about the starting study", async () => {
  const study: SpatialStudy = {
    ...spatial(),
    animation: { ...spatial().animation, mode: "parameters", camera: "path" },
  };
  // A path without the setting, as every link made before it, keeps none:
  // its frames are drawn about the study as playback starts.
  assert.equal(
    "fit" in spatialStudy(structuredClone(study)).animation.path,
    false,
  );
  for (const fit of [true, false]) {
    const s = structuredClone(study);
    s.animation.path.fit = fit;
    const read = await readStudyLink(await writeStudyLink("3d", s));
    assert.equal(spatialStudy(read.study).animation.path.fit, fit);
  }
  for (const fit of ["true", 1, null]) {
    const s = structuredClone(study) as any;
    s.animation.path.fit = fit;
    await refused(() => spatialStudy(s), "animation.path.fit");
  }
});

test("a link carries a camera flying its path while the geometry moves; never while orbiting", async () => {
  // Revealing, varying parameters, tracing, probing and peeling may fly the
  // path; the path mode keeps a chosen camera it ignores.
  for (const mode of ["reveal", "parameters", "path"] as const) {
    const study: SpatialStudy = {
      ...spatial(),
      animation: { ...spatial().animation, mode, camera: "path" },
    };
    const read = await readStudyLink(await writeStudyLink("3d", study));
    assert.deepEqual(spatialStudy(read.study), study);
  }
  // Every other camera still opens as it did.
  for (const camera of ["hold", "current", "follow", "fit"] as const) {
    const study: SpatialStudy = {
      ...spatial(),
      animation: { ...spatial().animation, mode: "reveal", camera },
    };
    assert.equal(spatialStudy(structuredClone(study)).animation.camera, camera);
  }
  // The orbit is a camera animation of its own.
  const orbiting = structuredClone(spatial()) as any;
  orbiting.animation.camera = "path";
  await refused(() => spatialStudy(orbiting), "animation.camera", /orbit/);
  const unknown = structuredClone(spatial()) as any;
  unknown.animation.camera = "chase";
  await refused(() => spatialStudy(unknown), "animation.camera");
});

test("a link carries how an animation repeats and paces; older links play once, steadily; never loops what cannot return", async () => {
  for (const [mode, repeat] of [
    ["orbit", "loop"],
    ["parameters", "loop"],
    ["path", "loop"],
    ["reveal", "back-and-forth"],
    ["orbit", "once"],
  ] as const)
    for (const pace of ["steady", "ease"] as const) {
      const study: SpatialStudy = {
        ...spatial(),
        animation: { ...spatial().animation, mode, repeat, pace },
      };
      const read = await readStudyLink(await writeStudyLink("3d", study));
      assert.deepEqual(spatialStudy(read.study), study, `${mode} ${repeat}`);
    }
  // A link made before them, whose animation drew once and steadily.
  const old = structuredClone(spatial()) as any;
  delete old.animation.repeat;
  delete old.animation.pace;
  const opened = spatialStudy(old).animation;
  assert.equal(opened.repeat, "once");
  assert.equal(opened.pace, "steady");
  // Only one of them given.
  const half = structuredClone(spatial()) as any;
  delete half.animation.pace;
  assert.equal(spatialStudy(half).animation.repeat, "back-and-forth");
  assert.equal(spatialStudy(half).animation.pace, "steady");
  // Drawing, tracing and peeling start and end differently.
  for (const mode of ["reveal", "cut"]) {
    const looped = structuredClone(spatial()) as any;
    looped.animation.mode = mode;
    looped.animation.repeat = "loop";
    if (mode === "cut") looped.cut.enabled = true;
    await refused(() => spatialStudy(looped), "animation.repeat", /loops only/);
  }
  for (const [field, value] of [
    ["repeat", "forever"],
    ["pace", "bounce"],
    ["repeat", 1],
  ] as const) {
    const bad = structuredClone(spatial()) as any;
    bad.animation[field] = value;
    await refused(() => spatialStudy(bad), `animation.${field}`);
  }
});

test("2D and 4D links carry how an animation repeats and paces; older links play once, steadily; never loops what cannot return", async () => {
  const phase: PlanarStudy = {
    ...planar(),
    animation: {
      ...planar().animation,
      mode: "parameters",
      tracks: [{ target: "a", from: "0", to: "2*pi" }],
    },
  };
  for (const repeat of ["once", "loop", "back-and-forth"] as const)
    for (const pace of ["steady", "ease"] as const) {
      const study: PlanarStudy = {
        ...phase,
        animation: { ...phase.animation, repeat, pace },
      };
      const read = await readStudyLink(await writeStudyLink("2d", study));
      assert.deepEqual(planarStudy(read.study), study, `2D ${repeat} ${pace}`);
    }
  // Rotations turn whole turns, and a slice passage starts and ends empty.
  const slicing = tesseractPresets.findIndex((p) => p.motion === "slice");
  for (const i of [0, slicing])
    for (const pace of ["steady", "ease"] as const) {
      const study: TesseractStudy = { ...tesseract(i), repeat: "loop", pace };
      const read = await readStudyLink(await writeStudyLink("4d", study));
      assert.deepEqual(tesseractStudy(read.study), study, `4D ${i} ${pace}`);
    }
  // Links made before them, which drew once and steadily.
  const old2 = structuredClone(planar()) as any;
  delete old2.animation.repeat;
  delete old2.animation.pace;
  assert.equal(planarStudy(old2).animation.repeat, "once");
  assert.equal(planarStudy(old2).animation.pace, "steady");
  const old4 = structuredClone(tesseract()) as any;
  delete old4.repeat;
  delete old4.pace;
  assert.equal(tesseractStudy(old4).repeat, "once");
  assert.equal(tesseractStudy(old4).pace, "steady");
  // Drawing and tracing start and end differently; so do a lift's drift
  // and a route.
  const drawn = structuredClone(planar()) as any;
  drawn.animation.repeat = "loop";
  await refused(() => planarStudy(drawn), "animation.repeat", /loops only/);
  for (const motion of ["drift", "route"]) {
    const i = tesseractPresets.findIndex((p) => p.motion === motion);
    const open = { ...tesseract(i), repeat: "loop" };
    await refused(() => tesseractStudy(open), "repeat", /loops only/);
  }
  for (const [field, value] of [
    ["repeat", "forever"],
    ["pace", "bounce"],
  ] as const) {
    const bad2 = structuredClone(planar()) as any;
    bad2.animation[field] = value;
    await refused(() => planarStudy(bad2), `animation.${field}`);
    const bad4 = structuredClone(tesseract()) as any;
    bad4[field] = value;
    await refused(() => tesseractStudy(bad4), field);
  }
});

test("a link carries a camera riding a ray while light is traced; never otherwise", async () => {
  const rays = spatialPresets.findIndex((p) => p.config.format === "rays");
  const study: SpatialStudy = {
    ...spatial(rays),
    animation: { ...spatial(rays).animation, mode: "trace", camera: "ride" },
  };
  const read = await readStudyLink(await writeStudyLink("3d", study));
  assert.deepEqual(spatialStudy(read.study), study);
  // The middle crossing is written as −1.
  const middle = structuredClone(study);
  middle.animation.ride = { ...middle.animation.ride, i: -1, j: -1 };
  assert.deepEqual(spatialStudy(structuredClone(middle)), middle);
  // Links made before the ride ride the default when asked to.
  const older = structuredClone(study) as any;
  delete older.animation.ride;
  assert.deepEqual(spatialStudy(older).animation.ride, defaultRide);
  // Only a trace has a ray to ride.
  for (const mode of ["reveal", "parameters", "orbit", "path"] as const) {
    const s = structuredClone(study) as any;
    s.animation.mode = mode;
    await refused(() => spatialStudy(s), "animation.camera", /traced/);
  }
  const bad = (change: (ride: any) => void) => {
    const s = structuredClone(study) as any;
    change(s.animation.ride);
    return () => spatialStudy(s);
  };
  const ride = "animation.ride";
  for (const value of [0, -1, 4.5, "1"])
    await refused(
      bad((r) => (r.follow = value)),
      `${ride}.follow`,
    );
  await refused(
    bad((r) => (r.turn = 0)),
    `${ride}.turn`,
  );
  await refused(
    bad((r) => (r.i = 1.5)),
    `${ride}.i`,
    /whole/,
  );
  await refused(
    bad((r) => (r.j = -2)),
    `${ride}.j`,
  );
  await refused(
    bad((r) => (r.roll = 0)),
    `${ride}.roll`,
  );
});

test("a link carries the curve a construction is built on; older links build on the base", async () => {
  for (const input of [
    "base",
    "tangent-foot",
    "orthotomic",
    "involute",
    "coil",
  ] as const) {
    const study = spatial();
    study.config = {
      ...study.config,
      construction: "involute",
      input,
      unwinding: { anchor: 0.25, offset: -Math.PI },
      pole: { x: -1, y: 0.5, z: 2 },
    };
    study.layers = { ...study.layers, parent: false, connectors: false };
    const read = await readStudyLink(await writeStudyLink("3d", study));
    assert.deepEqual(spatialStudy(read.study), study);
  }
  // A link made before composition drew every construction on the base,
  // with every layer it did not name shown.
  const older = structuredClone(spatial()) as any;
  delete older.config.input;
  delete older.layers.parent;
  const read = spatialStudy(older);
  assert.equal(read.config.input, "base");
  assert.equal(read.layers.parent, true);
  const bad = structuredClone(spatial()) as any;
  bad.config.input = "evolute";
  await refused(() => spatialStudy(bad), "config.input");
});

test("a link carries the involute a construction is built on; older links take the default", async () => {
  // A link made before the involute input has no unwinding, and draws
  // exactly as before, since only the involute input reads it.
  const older = structuredClone(spatial()) as any;
  delete older.config.unwinding;
  const read = spatialStudy(older);
  assert.deepEqual(read.config.unwinding, spatialPresets[0].config.unwinding);
  assert.equal(read.config.input, "base");
  const bad = structuredClone(spatial()) as any;
  bad.config.unwinding.offset = "1";
  await refused(() => spatialStudy(bad), "config.unwinding.offset");
  // The inversion's own input does not take the involute.
  const inverted = structuredClone(spatial()) as any;
  inverted.config.inversion.input = "involute";
  await refused(() => spatialStudy(inverted), "config.inversion.input");
});

test("a link carries restarts after a break; older links never restart", async () => {
  const study = spatial();
  study.config = {
    ...study.config,
    construction: "involute",
    input: "involute",
    involute: { ...study.config.involute, restart: true },
    unwinding: { ...study.config.unwinding, restart: true },
  };
  const read = await readStudyLink(await writeStudyLink("3d", study));
  assert.deepEqual(spatialStudy(read.study), study);
  // Links made before it carry no flag, and read back without one, so the
  // request Go receives is the one it always did.
  const older = structuredClone(spatial()) as any;
  delete older.config.involute.restart;
  delete older.config.unwinding.restart;
  const conformed = spatialStudy(older);
  assert.equal("restart" in conformed.config.involute, false);
  assert.equal("restart" in conformed.config.unwinding, false);
  for (const key of ["involute", "unwinding"] as const) {
    const bad = structuredClone(spatial()) as any;
    bad.config[key].restart = "yes";
    await refused(() => spatialStudy(bad), `config.${key}.restart`);
  }
});

test("a link carries the coil a construction is built on; older links take the default", async () => {
  const study = spatial();
  study.config = {
    ...study.config,
    construction: "canal",
    input: "coil",
    coil: { radius: 0.2, angle: -Math.PI / 3, turns: 2.5 },
  };
  const read = await readStudyLink(await writeStudyLink("3d", study));
  assert.deepEqual(spatialStudy(read.study), study);
  // A link made before the coil input has no coil, and draws exactly
  // as before, since only the coil input reads it.
  const older = structuredClone(spatial()) as any;
  delete older.config.coil;
  const opened = spatialStudy(older);
  assert.deepEqual(opened.config.coil, spatialPresets[0].config.coil);
  assert.equal(opened.config.input, "base");
  for (const key of ["radius", "angle", "turns"]) {
    const bad = structuredClone(spatial()) as any;
    bad.config.coil[key] = "1";
    await refused(() => spatialStudy(bad), `config.coil.${key}`);
  }
  // The inversion's own input does not take the coil.
  const inverted = structuredClone(spatial()) as any;
  inverted.config.inversion.input = "coil";
  await refused(() => spatialStudy(inverted), "config.inversion.input");
});

test("a link carries refinement between samples; older links draw on the even samples", async () => {
  for (const adaptive of [true, false]) {
    const study = spatial();
    study.config = { ...study.config, adaptive };
    const read = await readStudyLink(await writeStudyLink("3d", study));
    assert.deepEqual(spatialStudy(read.study), study);
  }
  // A link made before refinement drew every curve on its even samples.
  const older = structuredClone(spatial()) as any;
  delete older.config.adaptive;
  assert.equal(spatialStudy(older).config.adaptive, false);
  const bad = structuredClone(spatial()) as any;
  bad.config.adaptive = "yes";
  await refused(() => spatialStudy(bad), "config.adaptive");
});

test("a link carries refining the surface along the curve; older links leave the surface on the even samples", async () => {
  const study = spatial();
  study.config = { ...study.config, adaptive: true, adaptiveSurface: true };
  const read = await readStudyLink(await writeStudyLink("3d", study));
  assert.deepEqual(spatialStudy(read.study), study);
  // A link made before the setting leaves it out, which keeps the surface
  // on the even samples.
  const older = structuredClone(study) as any;
  delete older.config.adaptiveSurface;
  assert.equal(spatialStudy(older).config.adaptiveSurface, undefined);
  const bad = structuredClone(study) as any;
  bad.config.adaptiveSurface = "yes";
  await refused(() => spatialStudy(bad), "config.adaptiveSurface");
});

test("a 3D link carries framing by the points between samples; older links frame the samples alone", async () => {
  const study = spatial();
  study.config = { ...study.config, adaptive: true, adaptiveFrame: true };
  const read = await readStudyLink(await writeStudyLink("3d", study));
  assert.deepEqual(spatialStudy(read.study), study);
  // A link made before the setting leaves it out, which frames the
  // samples alone.
  const older = structuredClone(study) as any;
  delete older.config.adaptiveFrame;
  assert.equal(spatialStudy(older).config.adaptiveFrame, undefined);
  const bad = structuredClone(study) as any;
  bad.config.adaptiveFrame = 1;
  await refused(() => spatialStudy(bad), "config.adaptiveFrame");
});

test("a 3D link carries the shadow's plane; older links cast none", async () => {
  const study = spatial();
  study.config = { ...study.config, shadow: { plane: "y", at: -2.5 } };
  const read = await readStudyLink(await writeStudyLink("3d", study));
  assert.deepEqual(spatialStudy(read.study), study);
  // A link made before the shadow leaves it out, which casts none.
  const older = structuredClone(study) as any;
  delete older.config.shadow;
  assert.equal(spatialStudy(older).config.shadow, undefined);
  for (const [shadow, path] of [
    [{ plane: "w", at: 0 }, "config.shadow.plane"],
    [{ plane: "none", at: 0 }, "config.shadow.plane"],
    [{ plane: "z", at: "low" }, "config.shadow.at"],
    [{ plane: "z" }, "config.shadow.at"],
  ] as const) {
    const bad = structuredClone(study) as any;
    bad.config.shadow = shadow;
    await refused(() => spatialStudy(bad), path);
  }
});

test("a 3D link carries the grid of views beside a shadow; older links draw one", async () => {
  const study = spatial();
  study.config = {
    ...study.config,
    shadow: { plane: "z", at: -2, grid: true },
  };
  const read = await readStudyLink(await writeStudyLink("3d", study));
  assert.deepEqual(spatialStudy(read.study), study);
  // A link made before the grid leaves it out, which draws one view.
  const older = structuredClone(study) as any;
  delete older.config.shadow.grid;
  assert.equal(spatialStudy(older).config.shadow!.grid, undefined);
  const bad = structuredClone(study) as any;
  bad.config.shadow.grid = "yes";
  await refused(() => spatialStudy(bad), "config.shadow.grid");
});

test("a 3D link carries refinement to the view with its deep zoom; older links refine to the study alone", async () => {
  const study = spatial();
  study.config = { ...study.config, adaptive: true, adaptiveView: true };
  study.view = { ...study.view, zoom: 400 };
  const read = await readStudyLink(await writeStudyLink("3d", study));
  assert.deepEqual(spatialStudy(read.study), study);
  // A link made before the setting leaves it out, which refines to the
  // study's tolerance alone.
  const older = structuredClone(study) as any;
  delete older.config.adaptiveView;
  assert.equal(spatialStudy(older).config.adaptiveView, undefined);
  const bad = structuredClone(study) as any;
  bad.config.adaptiveView = "yes";
  await refused(() => spatialStudy(bad), "config.adaptiveView");
  // Its key views zoom as deep as its drawing, and no deeper.
  const flown = structuredClone(study);
  flown.animation.path.keys[1].zoom = 800;
  const back = await readStudyLink(await writeStudyLink("3d", flown));
  assert.deepEqual(spatialStudy(back.study), flown);
  const deep = structuredClone(flown) as any;
  deep.animation.path.keys[1].zoom = 1001;
  await refused(() => spatialStudy(deep), "animation.path.keys[1].zoom");
});

test("a 2D link carries refinement between samples; older links draw on the even samples", async () => {
  for (const adaptive of [true, false]) {
    const study = planar();
    study.config = { ...study.config, adaptive };
    const read = await readStudyLink(await writeStudyLink("2d", study));
    assert.deepEqual(planarStudy(read.study), study);
  }
  // A link made before refinement leaves it out, which draws the samples.
  const older = structuredClone(planar()) as any;
  delete older.config.adaptive;
  assert.equal(planarStudy(older).config.adaptive, undefined);
  const bad = structuredClone(planar()) as any;
  bad.config.adaptive = "yes";
  await refused(() => planarStudy(bad), "config.adaptive");
});

test("a 2D link carries a camera path; older links have none", async () => {
  const study: PlanarStudy = {
    ...planar(),
    animation: {
      ...planar().animation,
      mode: "path",
      repeat: "loop",
      path: {
        style: "smooth",
        keys: [
          { name: "Whole", x: 0, y: 0, zoom: 1 },
          { name: "Tip", x: 3.9585, y: -0.001, zoom: 800, leg: 2.5 },
          { name: "", x: 0, y: 0, zoom: 1 },
        ],
      },
    },
  };
  const read = await readStudyLink(await writeStudyLink("2d", study));
  assert.deepEqual(planarStudy(read.study), study);
  // A link made before 2D camera paths has none.
  assert.equal(planarStudy(planar()).animation.path, undefined);
  for (const [field, change] of [
    [
      "animation.path.keys[1].zoom",
      (s: any) => (s.animation.path.keys[1].zoom = 1001),
    ],
    [
      "animation.path.keys[1].leg",
      (s: any) => (s.animation.path.keys[1].leg = 11),
    ],
    [
      "animation.path.keys[0].leg",
      (s: any) => (s.animation.path.keys[0].leg = 2),
    ],
    [
      "animation.path.keys[0].name",
      (s: any) => (s.animation.path.keys[0].name = "x".repeat(61)),
    ],
    [
      "animation.path.keys[1].x",
      (s: any) => (s.animation.path.keys[1].x = "far"),
    ],
    ["animation.path.style", (s: any) => (s.animation.path.style = "wobbly")],
    [
      "animation.path.keys",
      (s: any) =>
        (s.animation.path.keys = Array(13).fill(s.animation.path.keys[0])),
    ],
  ] as const) {
    const bad = structuredClone(study) as any;
    change(bad);
    await refused(() => planarStudy(bad), field);
  }
});

test("a 2D link carries refinement to the view and its deeper zoom; older links refine to the study alone", async () => {
  const study: PlanarStudy = {
    ...planar(),
    config: { ...planar().config, adaptive: true, adaptiveView: true },
    camera: { x: -3000.5, y: 1250.25, zoom: 640 },
  };
  const read = await readStudyLink(await writeStudyLink("2d", study));
  assert.deepEqual(planarStudy(read.study), study);
  // A link made before the setting leaves it out, which refines to the
  // study's tolerance alone, and its zoom stays within 20.
  const older = structuredClone(study) as any;
  delete older.config.adaptiveView;
  assert.equal(planarStudy(older).config.adaptiveView, undefined);
  const bad = structuredClone(study) as any;
  bad.config.adaptiveView = "yes";
  await refused(() => planarStudy(bad), "config.adaptiveView");
  const far = structuredClone(study) as any;
  far.camera.zoom = 1001;
  await refused(() => planarStudy(far), "camera.zoom");
});

test("a 2D link carries framing by the points between samples; older links frame the samples alone", async () => {
  const study: PlanarStudy = {
    ...planar(),
    config: { ...planar().config, adaptive: true, adaptiveFrame: true },
  };
  const read = await readStudyLink(await writeStudyLink("2d", study));
  assert.deepEqual(planarStudy(read.study), study);
  // A link made before the setting leaves it out, which frames the
  // samples alone.
  const older = structuredClone(study) as any;
  delete older.config.adaptiveFrame;
  assert.equal(planarStudy(older).config.adaptiveFrame, undefined);
  const bad = structuredClone(study) as any;
  bad.config.adaptiveFrame = 1;
  await refused(() => planarStudy(bad), "config.adaptiveFrame");
});

test("a 2D link carries the probe and how it moves; older links open without it; it moves only while on", async () => {
  for (const probeMotion of ["stays", "length", "along"] as const) {
    const study: PlanarStudy = {
      ...planar(),
      animation: { ...planar().animation, mode: "probe", probeMotion },
    };
    const read = await readStudyLink(await writeStudyLink("2d", study));
    assert.deepEqual(planarStudy(read.study), study, probeMotion);
  }
  // A link made before the probe opens with it off, staying at its t.
  const older = structuredClone(planar()) as any;
  delete older.probe;
  delete older.animation.probeMotion;
  assert.deepEqual(planarStudy(older).probe, {
    enabled: false,
    position: 0.5,
  });
  assert.equal(planarStudy(older).animation.probeMotion, "stays");
  const off = structuredClone(planar()) as any;
  off.probe.enabled = false;
  off.animation.mode = "probe";
  await refused(
    () => planarStudy(off),
    "animation.mode",
    /only while it is on/,
  );
  const level = structuredClone(planar()) as any;
  level.config.curve.format = "implicit";
  level.animation.mode = "probe";
  await refused(() => planarStudy(level), "animation.mode");
  for (const [field, value] of [
    ["probe.position", 1.5],
    ["probe.enabled", "yes"],
    ["animation.probeMotion", "wanders"],
  ] as const) {
    const bad = structuredClone(planar()) as any;
    const [group, key] = field.split(".");
    bad[group][key] = value;
    await refused(() => planarStudy(bad), field);
  }
});

// Fixed independent fixtures: do not regenerate when defaults or presets change.
const compactFixtures = [
  [
    "2d",
    "q1YqU7Iy0lHKyy9JTcrPz1ayUjJKUdJRSknNKUlUsqqurQUA",
    "ffcc59367a1a31a60b2b40c3c82cb366ebb88fb12399fa79be487b3e752422f6",
  ],
  [
    "3d",
    "q1YqU7Iy0lHKyy9JTcrPz1ayUjJOUdJRSknNKUlUsqqurQUA",
    "27bf5f973d7449c03a225197ae7f47587e696a66263feccc13bacd9711a67c1c",
  ],
  [
    "4d",
    "q1YqU7Iy0lHKyy9JTcrPz1ayUjJJUdJRSknNKUlUsqqurQUA",
    "b62b2a13ceddd0b1b96cac81908e5d11faa89fef610c5eed488634f83ba8b093",
  ],
] as const;
const compact = (delta: unknown, notebook = "2d") =>
  token({ v: 2, notebook, delta });

test("a fixed v1 fixture retains historical defaults and probe presence", async () => {
  const read = await readStudyLink(
    "FYpLCoAwDAXv8tZF_OAmt2ltlKI2EqMg0rtrd8PMvLhBnUMW4yCygjBEOJx2xQf0YpI8p6XSLLp7-4fDq9_ZNE0oDodK4No5-7BxBJle_Hs5kyXJoLbpx1LKBw",
  );
  assert.deepEqual(read, {
    notebook: "3d",
    study: {
      config: { format: "parametric" },
      probe: { enabled: true, position: 0.25 },
    },
  });
  const study = spatialStudy(read.study);
  assert.equal(study.sight.weight, "hairline");
  assert.equal(study.probe.enabled, true);
  assert.equal(study.config.adaptive, false);
});

test("v2 empty deltas use frozen historical snapshots with fresh ownership", async () => {
  for (const [notebook, fixture, hash] of compactFixtures) {
    const read = await readStudyLink(fixture);
    assert.equal(read.notebook, notebook);
    assert.equal(
      createHash("sha256").update(JSON.stringify(read.study)).digest("hex"),
      hash,
    );
    (read.study as any).config = {};
    const again = await readStudyLink(fixture);
    assert.equal(
      createHash("sha256").update(JSON.stringify(again.study)).digest("hex"),
      hash,
    );
  }
});

test("v2 patches preserve falsy data, whole arrays, added groups and explicit absence", async () => {
  const baseline = (await readStudyLink(compactFixtures[0][1])).study as any;
  const delta = {
    camera: { x: 0, zoom: 2 },
    layers: { lines: false },
    bounds: { min: "" },
    animation: { tracks: [{ target: "a", from: "0", to: "pi" }] },
    probe: null,
    absent: null,
    newGroup: { nested: { zero: 0, removed: null }, empty: {} },
  };
  const read = (await readStudyLink(compact(delta))).study as any;
  assert.deepEqual(read, {
    ...Object.fromEntries(
      Object.entries(baseline).filter(([k]) => k !== "probe"),
    ),
    camera: { ...baseline.camera, x: 0, zoom: 2 },
    layers: { ...baseline.layers, lines: false },
    bounds: { ...baseline.bounds, min: "" },
    animation: {
      ...baseline.animation,
      tracks: [{ target: "a", from: "0", to: "pi" }],
    },
    newGroup: { nested: { zero: 0 }, empty: {} },
  });
  assert.deepEqual(
    (await readStudyLink(compact({ animation: { tracks: [] } }))).study,
    baseline,
  );
  assert.deepEqual(
    (await readStudyLink(compact({ camera: {} }))).study,
    baseline,
  );
  assert.deepEqual(
    (await readStudyLink(compact({ camera: { x: null, y: null, zoom: null } })))
      .study,
    { ...baseline, camera: {} },
  );
  const array = [{ nested: [0, false, ""] }];
  assert.deepEqual(
    ((await readStudyLink(compact({ added: array }))).study as any).added,
    array,
  );
  // A patch object replaces a scalar/array with an object, even if empty.
  assert.deepEqual(
    (
      (await readStudyLink(compact({ length: {}, animation: { tracks: {} } })))
        .study as any
    ).length,
    {},
  );
});

test("restored v2 fields still reach notebook validation by field name", async () => {
  const read = await readStudyLink(compact({ camera: { zoom: "far" } }));
  await refused(() => planarStudy(read.study), "camera.zoom");
  const spatial = await readStudyLink(
    compact({ sight: { weight: null }, probe: null }, "3d"),
  );
  const study = spatialStudy(spatial.study);
  assert.equal(study.sight.weight, "hairline");
  assert.equal(study.probe.enabled, false);
});

test("v2 refuses malformed envelopes and invalid literal subtrees", async () => {
  for (const delta of [undefined, null, [], 0, false, "bad"])
    await refused(() => readStudyLink(compact(delta)), "link", /damaged/);
  for (const delta of [{ a: [null] }, { a: [{ b: null }] }, { a: [[null]] }])
    await refused(() => readStudyLink(compact(delta)), "link", /damaged/);
  await refused(
    () => readStudyLink(token({ v: "2", notebook: "2d", delta: {} })),
    "link",
  );
  await refused(() => readStudyLink(compact({}, "unknown")), "notebook");
  const rawToken = (raw: Buffer | string) =>
    deflateRawSync(raw).toString("base64url");
  for (const raw of [
    Buffer.from([0xff]),
    "{",
    '{"v":2,"notebook":"2d","delta":{"a":1e400}}',
  ])
    await refused(() => readStudyLink(rawToken(raw)), "link", /damaged/);
  const whole = compact({ camera: { x: 3 } });
  await refused(() => readStudyLink(whole.slice(0, -5)), "link", /damaged/);
});

test("v2 rejects prototype keys at every patch and array depth", async () => {
  for (const key of ["__proto__", "constructor", "prototype"]) {
    const member = JSON.parse(`{"${key}":{"polluted":true}}`);
    for (const delta of [
      member,
      { added: member },
      { camera: member },
      { a: [member] },
      { a: [{ nested: member }] },
    ])
      await refused(() => readStudyLink(compact(delta)), "link", /damaged/);
  }
  assert.equal(({} as any).polluted, undefined);
  assert.equal(Object.getPrototypeOf({}), Object.prototype);
});

test("v2 bounds depth, traversal work, envelope bytes and reconstruction separately", async () => {
  const nested = (depth: number) => {
    let value: any = 0;
    for (let i = 0; i < depth; i++) value = { a: value };
    return value;
  };
  await readStudyLink(compact(nested(32)));
  await refused(() => readStudyLink(compact(nested(33))), "link", /too large/);
  // Root + array + elements. A baseline has fewer than 1024 nodes.
  await readStudyLink(compact({ added: Array(15000).fill(0) }));
  await refused(
    () => readStudyLink(compact({ added: Array(16384).fill(0) })),
    "link",
    /too large/,
  );
  await refused(
    () => readStudyLink(compact({ added: "x".repeat(maxStudyBytes) })),
    "link",
    /too large/,
  );
  const base = (await readStudyLink(compactFixtures[0][1])).study as any;
  const room =
    maxStudyBytes - Buffer.byteLength(JSON.stringify({ ...base, extra: "" }));
  const accepted = compact({
    extra: "é".repeat(Math.floor(room / 2)) + "x".repeat(room % 2),
  });
  const restored = await readStudyLink(accepted);
  assert.equal(
    Buffer.byteLength(JSON.stringify(restored.study)),
    maxStudyBytes,
  );
  // The envelope fits, but retaining the baseline would exceed the output cap.
  const overflow = compact({ extra: "x".repeat(room + 1) });
  assert.ok(
    Buffer.byteLength(JSON.stringify(unpack(overflow))) < maxStudyBytes,
  );
  await refused(() => readStudyLink(overflow), "link", /too large/);
});

test("compact writing emits exact independent deltas and preserves the click-time snapshot", async () => {
  const study = planarPreset(0);
  const expected = JSON.parse(JSON.stringify(study));
  const pending = writeStudyLink("2d", study);
  study.camera.x = 99;
  assert.deepEqual(unpack(await pending), {
    v: 2,
    notebook: "2d",
    delta: { layers: { definitionGuides: true, rollingGuides: true } },
  });
  assert.deepEqual((await readStudyLink(await pending)).study, expected);
  expected.camera.x = 0;
  expected.layers.lines = false;
  expected.bounds.min = "";
  delete expected.probe;
  expected.animation.tracks = [{ target: "a", from: "0", to: "pi" }];
  const encoded = await writeStudyLink("2d", expected);
  assert.deepEqual(unpack(encoded), {
    v: 2,
    notebook: "2d",
    delta: {
      layers: { lines: false, definitionGuides: true, rollingGuides: true },
      bounds: { min: "" },
      probe: null,
      animation: { tracks: [{ target: "a", from: "0", to: "pi" }] },
    },
  });
  assert.deepEqual((await readStudyLink(encoded)).study, expected);
});

test("the writer falls back exactly for full winners and ineligible delta data", async () => {
  for (const study of [
    {},
    { nullable: null },
    { array: [null] },
    false,
    [1, 2],
    JSON.parse('{"__proto__":{"x":1}}'),
  ]) {
    const encoded = await writeStudyLink("2d", study);
    assert.deepEqual(unpack(encoded), { v: 1, notebook: "2d", study });
    assert.deepEqual((await readStudyLink(encoded)).study, study);
  }
  const study = planarPreset(0);
  (study as any).nullable = null;
  const encoded = await writeStudyLink("2d", study);
  assert.equal(unpack(encoded).v, 1);
  assert.deepEqual(
    (await readStudyLink(encoded)).study,
    JSON.parse(JSON.stringify(study)),
  );
});

test("writer candidates enforce independent inflated and reconstructed limits", async () => {
  // Previously compressible oversized input produced a link its reader refused.
  await refused(
    () => writeStudyLink("2d", { data: "x".repeat(maxStudyBytes) }),
    "link",
    /too large/,
  );
  const study = JSON.parse(JSON.stringify(planarPreset(0)));
  const room =
    maxStudyBytes - Buffer.byteLength(JSON.stringify({ ...study, extra: "" }));
  study.extra = "x".repeat(room);
  // v1 envelope exceeds its inflated cap; v2 still restores exactly at the cap.
  const encoded = await writeStudyLink("2d", study);
  assert.equal(unpack(encoded).v, 2);
  assert.deepEqual((await readStudyLink(encoded)).study, study);
  study.extra += "x";
  await refused(() => writeStudyLink("2d", study), "link", /too large/);
});

test("every production preset and edited study restores exactly with measured savings", async () => {
  for (const [notebook, entries, make, conform] of [
    ["2d", presets, planarPreset, planarStudy],
    ["3d", spatialPresets, spatialPreset, spatialStudy],
    ["4d", tesseractPresets, tesseractPreset, tesseractStudy],
  ] as const) {
    const lengths: { full: number; selected: number }[] = [];
    for (const [i] of entries.entries()) {
      const study = JSON.parse(JSON.stringify(make(i)));
      const encoded = await writeStudyLink(notebook, study);
      const read = await readStudyLink(encoded);
      assert.deepEqual(read.study, study);
      assert.deepEqual(wireStudy(encoded), study);
      assert.deepEqual(conform(read.study), conform(study));
      const full = (await nativeToken({ v: 1, notebook, study })).length;
      assert.ok(
        encoded.length <= full,
        `${notebook} preset ${i}: ${encoded.length} > ${full}`,
      );
      lengths.push({ full, selected: encoded.length });
    }
    // A broad corpus bound leaves room for compressor changes. Every preset
    // shares most inactive settings with its notebook's frozen first study.
    // The 2D and 3D corpora measured 0.18 and 0.20 of their full length;
    // the 4D corpus 0.551 at 29 presets, since its paired weave presets
    // differ throughout from the frozen tesseract.
    const total = (key: "full" | "selected") =>
      lengths.reduce((n, x) => n + x[key], 0);
    assert.ok(
      total("selected") < (notebook === "4d" ? 0.6 : 0.3) * total("full"),
      `${notebook}: ${total("selected")} of ${total("full")}`,
    );
    const summary = (key: "full" | "selected") => {
      const xs = lengths.map((x) => x[key]).sort((a, b) => a - b);
      return [
        xs[0],
        (xs[Math.floor((xs.length - 1) / 2)] +
          xs[Math.ceil((xs.length - 1) / 2)]) /
          2,
        xs.at(-1),
      ];
    };
    console.log(
      JSON.stringify({
        notebook,
        count: entries.length,
        full: summary("full"),
        selected: summary("selected"),
      }),
    );
  }
  // Deliberately edited states: inactive settings and unique expressions,
  // whole/empty lists, tracks and detailed camera paths, optional absence,
  // and object-specific 4D parameters across all current objects.
  for (const [notebook, study, conform] of [
    ["2d", planar(), planarStudy],
    ["3d", spatial(), spatialStudy],
    ...tesseractPresets.map(
      (_, i) => ["4d", tesseract(i), tesseractStudy] as const,
    ),
  ] as const) {
    const original = JSON.parse(JSON.stringify(study));
    const encoded = await writeStudyLink(notebook as any, study);
    assert.deepEqual((await readStudyLink(encoded)).study, original);
    assert.deepEqual(
      conform((await readStudyLink(encoded)).study),
      conform(original),
    );
    const full = (await nativeToken({ v: 1, notebook, study })).length;
    assert.ok(encoded.length <= full);
    console.log(
      JSON.stringify({
        edited: notebook,
        full,
        selected: encoded.length,
      }),
    );
  }
});

test("a delta ignores member order, so reordered unchanged data adds nothing", async () => {
  const reversed = (value: any): any =>
    Array.isArray(value)
      ? value.map(reversed)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.entries(value)
              .reverse()
              .map(([k, v]) => [k, reversed(v)]),
          )
        : value;
  for (const [notebook, make] of [
    ["2d", planarPreset],
    ["3d", spatialPreset],
    ["4d", tesseractPreset],
  ] as const) {
    const study = JSON.parse(JSON.stringify(make(0)));
    // Reorder every object, including those inside arrays, which a
    // changed array would have to carry in full.
    const t = await writeStudyLink(notebook, reversed(study));
    assert.deepEqual(wireEnvelope(t), {
      v: 2,
      notebook,
      delta:
        notebook === "2d"
          ? { layers: { definitionGuides: true, rollingGuides: true } }
          : notebook === "3d"
            ? {
                layers: {
                  selected: true,
                  threads: true,
                  route: true,
                  carried: true,
                  references: true,
                },
              }
            : {},
    });
    assert.deepEqual((await readStudyLink(t)).study, study);
  }
});

test("selection prefers v1 on a real compressed tie and accepts compact beyond the full token limit", async () => {
  const study = {
    diagramView: { yaw: 0.32, zoom: 1, panY: 0 },
    motion: "double",
    repeat: "once",
  };
  const delta = {
    config: null,
    layers: null,
    view: null,
    diagramView: { pitch: null, panX: null },
    duration: null,
    pace: null,
  };
  // Node builds can bundle different zlib versions even at the same Node
  // version. Find a real tie with this runtime's production compressor;
  // never assume that one fixture compresses to fixed byte lengths.
  let tied: { study: unknown; full: string; sparse: string } | undefined;
  for (let i = -1; i < 256; i++) {
    const extra =
      i < 0
        ? {}
        : {
            extra: createHash("sha256").update(String(i)).digest("base64url"),
          };
    const candidate = { ...study, ...extra };
    const [full, sparse] = await Promise.all([
      nativeToken({ v: 1, notebook: "4d", study: candidate }),
      nativeToken({ v: 2, notebook: "4d", delta: { ...delta, ...extra } }),
    ]);
    if (full.length === sparse.length) {
      tied = { study: candidate, full, sparse };
      break;
    }
  }
  assert.ok(tied, "the bounded fixture search must exercise a compressed tie");
  assert.equal(tied.full.length, tied.sparse.length);
  const selected = await writeStudyLink("4d", tied.study);
  assert.equal(selected.length, tied.full.length);
  assert.deepEqual(unpack(selected), {
    v: 1,
    notebook: "4d",
    study: tied.study,
  });
  const random = Array.from({ length: 1500 }, (_, i) =>
    createHash("sha256").update(String(i)).digest("base64url"),
  ).join("");
  const large = { ...planarPreset(0), extra: random.slice(0, 31000) };
  assert.ok(envelope("2d", large).length > maxLinkLength);
  const encoded = await writeStudyLink("2d", large);
  assert.ok(encoded.length <= maxLinkLength);
  assert.equal(unpack(encoded).v, 2);
  assert.deepEqual(
    (await readStudyLink(encoded)).study,
    JSON.parse(JSON.stringify(large)),
  );
});

test("hrefs preserve alternate hosts, subpaths and unrelated query values", () => {
  assert.equal(
    studyHref(
      "https://selfhost.test/art/garden/?q=two+words&study=3d&mode=x#old",
      "4d",
      "abc",
    ),
    "https://selfhost.test/art/garden/?q=two+words&study=4d&mode=x#s=abc",
  );
});

test("large supported expressions, lists, tracks and camera paths retain every stored value", async () => {
  const flat = planar();
  flat.config.curve.x = Array.from(
    { length: 270 },
    (_, i) => `${i}/997*cos(t)`,
  ).join("+");
  assert.ok(flat.config.curve.x.length <= 4000);
  flat.config.curve.terms = [];
  flat.config.curve.field.seeds = Array.from({ length: 16 }, (_, i) => ({
    x: i / 8,
    y: -i / 8,
  }));
  flat.animation = {
    ...flat.animation,
    mode: "parameters",
    tracks: [
      { target: "a", from: "0", to: "pi" },
      { target: "samples", from: "100", to: "200" },
    ],
    path: {
      style: "smooth",
      keys: Array.from({ length: 12 }, (_, i) => ({
        name: `Key ${i}`,
        x: i,
        y: -i,
        zoom: 1 + i / 10,
        ...(i ? { leg: 1.25 } : {}),
      })),
    },
  };
  const space = spatial();
  space.animation = {
    ...space.animation,
    mode: "parameters",
    tracks: [
      { target: "radius", from: "1", to: "2*pi" },
      { target: "tube", from: "0.2", to: "phi" },
    ],
    path: {
      style: "smooth",
      keys: Array.from({ length: 12 }, (_, i) => ({
        name: `Key ${i}`,
        yaw: i / 10,
        pitch: -0.3,
        zoom: 1 + i / 10,
        panX: i / 20,
        panY: -i / 20,
        turns: i % 2,
        ...(i ? { leg: 1.25 } : {}),
      })),
    },
  };
  for (const [notebook, study, conform] of [
    ["2d", flat, planarStudy],
    ["3d", space, spatialStudy],
  ] as const) {
    const original = JSON.parse(JSON.stringify(study));
    const encoded = await writeStudyLink(notebook, study);
    assert.equal(unpack(encoded).v, 2);
    assert.deepEqual(wireStudy(encoded), original);
    const decoded = await readStudyLink(encoded);
    assert.deepEqual(decoded.study, original);
    assert.deepEqual(conform(decoded.study), conform(original));
    console.log(
      JSON.stringify({
        large: notebook,
        full: (await nativeToken({ v: 1, notebook, study })).length,
        selected: encoded.length,
      }),
    );
  }
});

test("published omissions stay historical even when live preset definitions change", async () => {
  const original = presets[0].config.curve.x;
  try {
    presets[0].config.curve.x = "99*cos(t)";
    const read = await readStudyLink(compactFixtures[0][1]);
    assert.equal((read.study as any).config.curve.x, "2*cos(t)");
    assert.equal(
      createHash("sha256").update(JSON.stringify(read.study)).digest("hex"),
      compactFixtures[0][2],
    );
  } finally {
    presets[0].config.curve.x = original;
  }
});

test("finite engraving links retain settings and old links remain ordinary", async () => {
  const s = planarPreset(0);
  expect((planarStudy(s) as any).family).toBeUndefined();
  s.config.kind = "catacaustic";
  s.config.source.coordinates = "polar";
  const family = {
    enabled: true,
    target: "sourceTheta",
    from: 2,
    to: -2,
    count: 16,
    selected: 7,
    presentation: "selected",
  };
  expect((planarStudy({ ...s, family }) as any).family).toEqual(family);
  for (const [field, value] of [
    ["count", 1],
    ["count", 33],
    ["count", 2.5],
    ["selected", 16],
    ["from", "pi"],
    ["target", "min"],
    ["presentation", "other"],
  ] as const)
    await refused(
      () => planarStudy({ ...s, family: { ...family, [field]: value } }),
      `family.${field}`,
    );
  await refused(
    () => planarStudy({ ...s, family: { ...family, target: "poleX" } }),
    "family.target",
    /supported/,
  );
  expect(
    (planarStudy({ ...s, family: { ...family, from: 1, to: 1 } }) as any).family
      .from,
  ).toBe(1);
});

test("finite engraving animation links keep independent saved setup and reject invalid windows", async () => {
  const { planarStudy, presetStudy } = await import("../web/planar-link");
  const { presets } = await import("../web/presets");
  const s = presetStudy(presets.findIndex((p) => p.title === "A lamp's lace"));
  const animation = {
    mode: "window",
    width: 3,
    duration: 8,
    repeat: "back-and-forth",
    pace: "ease",
    camera: "current",
  };
  const raw = { ...s, family: { ...s.family!, animation } };
  expect(planarStudy(raw).family!.animation).toEqual(animation);
  const old = structuredClone(s);
  delete old.family!.animation;
  expect(planarStudy(old).family!.animation).toBeUndefined();
  expect(planarStudy(raw).animation).toEqual(s.animation);
  for (const patch of [
    { width: 0 },
    { width: 17 },
    { width: 1.5 },
    { duration: 0 },
    { duration: 3601 },
    { repeat: "loop" },
    { camera: "follow" },
    { mode: "parameters" },
  ])
    expect(() =>
      planarStudy({
        ...raw,
        family: { ...raw.family, animation: { ...animation, ...patch } },
      }),
    ).toThrow(/family.animation/);
});

test("finite engraving phrase links conform spans, layer events and views within the family", async () => {
  const { planarStudy, presetStudy } = await import("../web/planar-link");
  const { presets } = await import("../web/presets");
  const s = presetStudy(presets.findIndex((p) => p.title === "A lamp's lace"));
  const phrase = {
    opening: { first: 1, last: 16 },
    phases: [
      {
        name: "Single out one",
        duration: 3,
        pace: "ease",
        members: { first: 5, last: 5 },
        layers: { lines: true, incident: true },
      },
      {
        name: "Closer",
        duration: 2,
        pace: "steady",
        view: { x: 0.25, y: -0.5, zoom: 4 },
      },
      {
        name: "Return",
        duration: 3,
        pace: "ease",
        members: { first: 1, last: 16 },
        view: "entry",
      },
    ],
  };
  const animation = {
    mode: "phrase",
    phrase,
    width: 3,
    duration: 8,
    repeat: "back-and-forth",
    pace: "steady",
    camera: "hold",
  };
  const raw = { ...s, family: { ...s.family!, animation } };
  expect(planarStudy(raw).family!.animation).toEqual(animation);
  // Through an actual link, as copied and opened.
  const read = await readStudyLink(
    await writeStudyLink("2d", planarStudy(raw)),
  );
  expect(planarStudy(read.study).family!.animation).toEqual(animation);
  // A phrase is kept, and checked, while another motion is chosen.
  expect(
    planarStudy({
      ...raw,
      family: { ...raw.family, animation: { ...animation, mode: "reveal" } },
    }).family!.animation!.phrase,
  ).toEqual(phrase);
  const refused = (change: (a: any) => void, field: RegExp) => {
    const a = structuredClone(animation) as any;
    change(a);
    expect(() =>
      planarStudy({ ...raw, family: { ...raw.family, animation: a } }),
    ).toThrow(field);
  };
  refused((a) => delete a.phrase, /family\.animation\.phrase/);
  refused((a) => (a.phrase.opening.last = 17), /Opening last member/);
  refused(
    (a) => (a.phrase.phases[0].members.first = 0),
    /Phase 1 first member/,
  );
  refused(
    (a) => (a.phrase.phases[0].members.first = 1.5),
    /Phase 1 first member/,
  );
  refused(
    (a) => (a.phrase.phases[0].layers.lines = "yes"),
    /family\.animation\.phrase/,
  );
  refused(
    (a) => (a.phrase.phases[0].layers.halo = true),
    /family\.animation\.phrase/,
  );
  refused((a) => (a.phrase.phases[1].view.zoom = 21), /Phase 2 view/);
  refused((a) => (a.phrase.phases[1].view = "nearby"), /phases\[1\]\.view/);
  refused((a) => (a.phrase.phases[0].key = "1"), /family\.animation\.phrase/);
  refused(
    (a) => (a.phrase.target = "sourceTheta"),
    /family\.animation\.phrase/,
  );
  refused((a) => (a.phrase.phases = []), /1–12 phases/);
  // A smaller family refuses a span it no longer holds, by name.
  expect(() =>
    planarStudy({ ...raw, family: { ...raw.family, count: 12, animation } }),
  ).toThrow(
    /Opening last member must be a whole number from the first member to 12/,
  );
  // A phrase is not offered as an ordinary loop.
  refused((a) => (a.repeat = "loop"), /family\.animation/);
});

test("finite engraving all-member construction links are opt-in and typed", async () => {
  const { planarStudy, presetStudy } = await import("../web/planar-link");
  const { presets } = await import("../web/presets");
  const s = presetStudy(presets.findIndex((p) => p.title === "A lamp's lace"));
  const raw = { ...s, family: { ...s.family!, allConstruction: true } };
  expect(planarStudy(raw).family!.allConstruction).toBe(true);
  expect(planarStudy(s).family!.allConstruction).toBeUndefined();
  expect(
    planarStudy({ ...raw, family: { ...raw.family, allConstruction: false } })
      .family!.allConstruction,
  ).toBe(false);
  for (const value of [1, "true", null, {}])
    expect(() =>
      planarStudy({
        ...raw,
        family: { ...raw.family, allConstruction: value },
      }),
    ).toThrow(/family.allConstruction/);
});

test("planar phrases conform bounded durations, consumed targets and explicit phase events without changing old modes", async () => {
  const { defaultPhrase } = await import("../web/phrase");
  const study = planar(2);
  const original = planarStudy(study);
  expect(original.animation.phrase).toBeUndefined();
  study.animation = {
    ...study.animation,
    mode: "phrase",
    camera: "current",
    phrase: defaultPhrase(study.config, study.length),
  };
  const conformed = planarStudy(study);
  expect(conformed.animation.phrase).toEqual(study.animation.phrase);
  expect(planarStudy(unpack(envelope("2d", study)).study)).toEqual(conformed);
  const bad = (change: (s: any) => void) => {
    const s = structuredClone(study);
    change(s);
    return s;
  };
  expect(() =>
    planarStudy(
      bad((s) =>
        s.animation.phrase.phases.push(
          ...Array(13).fill(s.animation.phrase.phases[0]),
        ),
      ),
    ),
  ).toThrow(/12/);
  expect(() =>
    planarStudy(bad((s) => (s.animation.phrase.phases[0].duration = 0))),
  ).toThrow(/duration/);
  expect(() =>
    planarStudy(bad((s) => (s.animation.phrase.target = "lines"))),
  ).toThrow(/target|parameter/);
  expect(() =>
    planarStudy(bad((s) => (s.animation.phrase.target = "a"))),
  ).toThrow(/target|parameter/);
  expect(() =>
    planarStudy(
      bad((s) => (s.animation.phrase.phases[0].reveal = { base: 2 })),
    ),
  ).toThrow(/reveal/);
  expect(() =>
    planarStudy(bad((s) => (s.animation.phrase.phases[0].surprise = true))),
  ).toThrow(/known field/);
  expect(() =>
    planarStudy(
      bad((s) => s.animation.phrase.phases.forEach((p) => (p.duration = 1000))),
    ),
  ).toThrow(/duration/);
  expect(() => planarStudy(bad((s) => (s.animation.camera = "fit")))).toThrow(
    /camera/,
  );
  expect(() => planarStudy(bad((s) => delete s.animation.phrase))).toThrow(
    /phrase/,
  );
});

test("phrase links carry further parameters and their keys, and older single-parameter links are unchanged", async () => {
  const { defaultPhrase, addPhraseTrack, setPhaseKey } =
    await import("../web/phrase");
  const study = planar(2);
  const single = defaultPhrase(study.config, study.length);
  study.animation = {
    ...study.animation,
    mode: "phrase",
    camera: "hold",
    phrase: single,
  };
  // A link written before further parameters existed has neither field,
  // conforms to the same phrase and adds nothing when written again.
  const old = planarStudy(study);
  expect(old.animation.phrase).toEqual(single);
  expect(old.animation.phrase).not.toHaveProperty("also");
  for (const phase of old.animation.phrase!.phases)
    expect(phase).not.toHaveProperty("keys");
  expect(JSON.stringify(old.animation.phrase)).not.toMatch(/also|keys/);
  const two = setPhaseKey(
    setPhaseKey(addPhraseTrack(single, "sourceY"), 3, 1, "pi/8"),
    4,
    1,
    "-0.25",
  );
  study.animation.phrase = two;
  const conformed = planarStudy(study);
  expect(conformed.animation.phrase).toEqual(two);
  expect(conformed.animation.phrase!.also).toEqual(["sourceY"]);
  expect(conformed.animation.phrase!.phases[3].keys).toEqual({
    sourceY: "pi/8",
  });
  expect(planarStudy(unpack(envelope("2d", study)).study)).toEqual(conformed);
  const bad = (change: (p: any) => void) => {
    const s = structuredClone(study);
    change(s.animation.phrase);
    return () => planarStudy(s);
  };
  expect(bad((p) => (p.also = ["sourceX"]))).toThrow(/distinct/);
  expect(bad((p) => (p.also = ["sourceY", "sourceY"]))).toThrow(/distinct/);
  expect(bad((p) => (p.also = ["sourceY", "min", "max"]))).toThrow(
    /animation\.phrase\.also/,
  );
  expect(bad((p) => (p.also = ["lines"]))).toThrow(/animation\.phrase\.also/);
  expect(bad((p) => (p.also = "sourceY"))).toThrow(/animation\.phrase\.also/);
  expect(bad((p) => (p.phases[3].keys = { min: "0" }))).toThrow(
    /not one of the phrase's further parameters/,
  );
  expect(bad((p) => (p.phases[3].keys = { sourceY: 1 }))).toThrow(
    /animation\.phrase\.phases\[3\]\.keys\.sourceY/,
  );
  expect(bad((p) => (p.phases[3].keys = { sourceY: "" }))).toThrow(
    /Phase 4 key 2/,
  );
  expect(bad((p) => (p.phases[3].keys = { surprise: "1" }))).toThrow(
    /known field/,
  );
  expect(bad((p) => (p.phases[3].keys = ["1"]))).toThrow(/keys/);
});

test("phrase camera views round trip by phase, return to the entry view, and refuse malformed keys", async () => {
  const { defaultPhrase } = await import("../web/phrase");
  const study = planar(2);
  const phrase = defaultPhrase(study.config, study.length);
  phrase.phases[3].view = { x: 0.5, y: -0.25, zoom: 4 };
  phrase.phases[6].view = "entry";
  study.animation = {
    ...study.animation,
    mode: "phrase",
    camera: "current",
    phrase,
  };
  const conformed = planarStudy(study);
  expect(conformed.animation.phrase!.phases[3].view).toEqual({
    x: 0.5,
    y: -0.25,
    zoom: 4,
  });
  expect(conformed.animation.phrase!.phases[6].view).toBe("entry");
  expect(conformed.animation.phrase!.phases[0].view).toBeUndefined();
  expect(planarStudy(unpack(envelope("2d", study)).study)).toEqual(conformed);
  const bad = (view: unknown) => {
    const s: any = structuredClone(study);
    s.animation.phrase.phases[3].view = view;
    return () => planarStudy(s);
  };
  for (const view of [
    "exit",
    { x: 0, y: 0 },
    { x: 0, y: 0, zoom: 0.01 },
    { x: 0, y: 0, zoom: 2000 },
    { x: "0", y: 0, zoom: 1 },
    { x: 0, y: 0, zoom: 1, name: "extra" },
    null,
  ])
    expect(bad(view)).toThrow(
      /animation\.phrase\.phases\[3\]\.view|Phase 4 view/,
    );
});

test("phrase caption placement is a strictly conformed opt-in and older links keep it off", () => {
  const study = planar(2);
  const old = planarStudy(study);
  expect(old.animation.phraseLabelInDrawing ?? false).toBe(false);
  study.animation.phraseLabelInDrawing = true;
  expect(planarStudy(study).animation.phraseLabelInDrawing).toBe(true);
  study.animation.phraseLabelInDrawing = false;
  expect(planarStudy(study).animation.phraseLabelInDrawing).toBe(false);
  for (const invalid of ["true", 1, null, {}]) {
    study.animation.phraseLabelInDrawing = invalid as any;
    expect(() => planarStudy(study)).toThrow(/phraseLabelInDrawing/);
  }
});

test("loom links conform complete settings and keep older planar links unchanged", async () => {
  const { defaultLoom } = await import("../web/loom/model");
  const ordinary = planarPreset(0);
  const expected = structuredClone(ordinary);
  const loom = defaultLoom(ordinary.config);
  loom.selected = 3;
  loom.parameter = 1.25;
  loom.views.image = { x: 21, y: -12, zoom: 2.5 };
  const study = { ...ordinary, loom };
  const saved = planarStudy(study);
  assert.deepEqual(saved.loom, loom);
  const decoded = await readStudyLink(await writeStudyLink("2d", saved));
  assert.deepEqual(planarStudy(decoded.study).loom, loom);
  assert.deepEqual(planarStudy(ordinary), expected);
  assert.throws(
    () => planarStudy({ ...study, loom: { ...loom, map: "eval" } }),
    LinkError,
  );
  assert.throws(
    () => planarStudy({ ...study, loom: { ...loom, selected: 99 } }),
    LinkError,
  );
  assert.throws(
    () =>
      planarStudy({
        ...study,
        loom: { ...loom, source: { ...loom.source, kind: "implicit" } },
      }),
    LinkError,
  );
});

// The loom's reveal is a motion with no endpoints. An older link without
// one keeps point traversal; endpoints a reveal ignores are not kept; the
// path camera may fly beside it.
test("loom links carry the reveal and keep older links' motion", async () => {
  const { defaultLoom } = await import("../web/loom/model");
  const ordinary = planarPreset(0);
  const loom = defaultLoom(ordinary.config);
  const study = (extra: object) =>
    planarStudy(
      JSON.parse(JSON.stringify({ ...ordinary, loom: { ...loom, ...extra } })),
    ).loom!;
  assert.equal(study({}).motion, undefined);
  const reveal = study({ motion: { mode: "reveal" } });
  assert.deepEqual(reveal.motion, { mode: "reveal" });
  const decoded = await readStudyLink(
    await writeStudyLink("2d", { ...ordinary, loom: reveal }),
  );
  assert.deepEqual(planarStudy(decoded.study).loom, reveal);
  assert.deepEqual(
    study({ motion: { mode: "reveal", from: 0, to: 1 } }).motion,
    {
      mode: "reveal",
    },
  );
  const key = (zoom: number) => ({
    name: "",
    source: { x: 0, y: 0, zoom },
    image: { x: 1, y: 0, zoom },
  });
  const path = { style: "steady", keys: [key(1), { ...key(2), leg: 1 }] };
  const flown = study({ motion: { mode: "reveal" }, camera: "path", path });
  assert.equal(flown.camera, "path");
  assert.deepEqual(flown.path, path);
  assert.throws(() => study({ motion: { mode: "grow" } }), LinkError);
});

// A derived path of the frozen curve saves its path and the setting it
// reads. An older loom link, with neither pole nor distance, opens as it
// did; a path that reads a setting must have it, finite.
test("loom links carry derived paths with the pole or distance they read", async () => {
  const { defaultLoom, curveLoom, supportedSource } =
    await import("../web/loom/model");
  const ordinary = planarPreset(0);
  for (const input of [
    "evolute",
    "pedal",
    "contrapedal",
    "orthotomic",
    "offset",
  ] as const) {
    const loom = defaultLoom(ordinary.config);
    loom.source = {
      ...loom.source,
      kind: "curve",
      input,
      pole: { x: 0.4, y: -0.25 },
      distance: 0.3,
    };
    loom.parameter = loom.source.curve.min;
    assert.equal(supportedSource(loom.source), true);
    const saved = planarStudy({ ...ordinary, loom });
    assert.deepEqual(saved.loom, loom);
    const decoded = await readStudyLink(await writeStudyLink("2d", saved));
    assert.deepEqual(planarStudy(decoded.study).loom, loom);
  }
  const older = defaultLoom(ordinary.config);
  older.source = { ...older.source, kind: "curve" };
  delete older.source.pole;
  delete older.source.distance;
  assert.deepEqual(planarStudy({ ...ordinary, loom: older }).loom, older);
  const bad = (source: object, field: RegExp) =>
    assert.throws(
      () =>
        planarStudy({
          ...ordinary,
          loom: { ...older, source: { ...older.source, ...source } as any },
        }),
      (e: unknown) => e instanceof LinkError && field.test(e.field),
    );
  bad({ input: "pedal" }, /loom\.source\.pole/);
  bad({ input: "offset" }, /loom\.source\.distance/);
  bad({ input: "offset", distance: 1e6 }, /loom\.source\.distance/);
  bad({ input: "orthotomic", pole: { x: 1, y: "2" } }, /loom\.source\.pole/);
  // The loom opens on the path the study's construction acts on: the curve
  // itself, as it always did, or a derived input.
  const at = (patch: object) =>
    curveLoom({ ...ordinary.config, ...patch } as typeof ordinary.config).source
      .input;
  assert.equal(at({ kind: "evolute", input: "curve" }), "curve");
  assert.equal(at({ kind: "orthotomic", input: "curve" }), "curve");
  assert.equal(at({ kind: "pedal", input: "evolute" }), "evolute");
  assert.equal(at({ kind: "inversion", input: "offset" }), "offset");
});

test("three-body links conform the configuration, an edited state and the presentation, never the history", async () => {
  const { presetThreeBody, threeBodyPresets } =
    await import("../web/threebody/model");
  const ordinary = planarPreset(0);
  // Absent: an older link opens exactly as before, with no three bodies.
  assert.equal("threeBody" in planarStudy(ordinary), false);
  assert.deepEqual(planarStudy(ordinary), structuredClone(ordinary));
  const body = (mass: number, x: number) => ({
    mass,
    position: { x, y: -x / 2 },
    velocity: { x: 0.1, y: -0.2 },
  });
  const edited = {
    bodies: [body(0.5, -1), body(0.25, 0.5), body(0.25, 1.5)],
    duration: Math.PI,
  };
  for (let i = 0; i < threeBodyPresets.length; i++)
    for (const extra of [{}, edited]) {
      const threeBody = {
        ...presetThreeBody(i),
        ...extra,
        view: { x: 12, y: -4, zoom: 3.5 },
      };
      const saved = planarStudy({ ...ordinary, threeBody });
      assert.deepEqual(saved.threeBody, threeBody);
      const decoded = await readStudyLink(await writeStudyLink("2d", saved));
      assert.deepEqual(planarStudy(decoded.study).threeBody, threeBody);
      assert.deepEqual(
        Object.keys(planarStudy(decoded.study).threeBody!).sort(),
        [
          "configuration",
          "framing",
          "ghost",
          "speed",
          "trail",
          "triangle",
          "view",
          "weight",
          "window",
          ...Object.keys(extra),
          // A twin example's comparison, and a long one's opening.
          ...("twin" in threeBody ? ["twin"] : []),
          ...("opens" in threeBody ? ["opens"] : []),
          ...("zoetrope" in threeBody ? ["zoetrope"] : []),
        ].sort(),
      );
    }
  const threeBody = { ...presetThreeBody(0), ...edited };
  // A drum's own schema: its bounds are accepted, and a field an older link
  // lacks opens as the drum does.
  const { defaultZoetrope } = await import("../web/zoetrope/model");
  const withDrum = (zoetrope: unknown) =>
    planarStudy({ ...ordinary, threeBody: { ...threeBody, zoetrope } })
      .threeBody!.zoetrope;
  for (const patch of [
    { speed: 0.01 },
    { speed: 10 },
    { turns: 4800 },
    { drum: { ...defaultZoetrope.drum, count: 100_000 } },
  ])
    assert.deepEqual(withDrum({ ...defaultZoetrope, ...patch }), {
      ...defaultZoetrope,
      ...patch,
    });
  assert.deepEqual(withDrum({ clockwise: true }), {
    ...defaultZoetrope,
    clockwise: true,
  });
  for (const [patch, path] of [
    [{ speed: 10.5 }, "speed"],
    [{ turns: 4801 }, "turns"],
    [{ drum: { ...defaultZoetrope.drum, count: 100_001 } }, "drum.count"],
  ] as const)
    assert.throws(
      () => withDrum({ ...defaultZoetrope, ...patch }),
      (e: { field: string }) => e.field === `threeBody.zoetrope.${path}`,
    );
  // Bounds are accepted.
  for (const patch of [
    { duration: 100 },
    { duration: 10000 },
    { duration: Number.MIN_VALUE },
    { speed: 0.01 },
    { speed: 100 },
    { window: 0.01 },
    { window: 10000 },
    { bodies: [body(1e-9, -100), body(0.499999999, 100), body(0.5, 0)] },
    {
      twin: {
        body: 2,
        kind: "velocity",
        axis: "y",
        size: -0.1,
        conserve: true,
      },
    },
    {
      twin: {
        body: 0,
        kind: "position",
        axis: "x",
        size: 0.1,
        conserve: false,
      },
    },
  ])
    assert.deepEqual(
      planarStudy({ ...ordinary, threeBody: { ...threeBody, ...patch } })
        .threeBody,
      { ...threeBody, ...patch },
    );
  for (const [patch, field] of [
    [{ configuration: "four-body" }, "threeBody.configuration"],
    [{ duration: 0 }, "threeBody.duration"],
    [{ duration: 10000.5 }, "threeBody.duration"],
    [{ speed: 0.001 }, "threeBody.speed"],
    [{ window: 10001 }, "threeBody.window"],
    [{ opens: "middle" }, "threeBody.opens"],
    [{ trail: "comet" }, "threeBody.trail"],
    [{ framing: "follow" }, "threeBody.framing"],
    [{ ghost: 1 }, "threeBody.ghost"],
    [{ bodies: edited.bodies.slice(0, 2) }, "threeBody.bodies"],
    [
      { bodies: [body(5e-10, 0), ...edited.bodies.slice(1)] },
      "threeBody.bodies[0].mass",
    ],
    [
      { bodies: [...edited.bodies.slice(0, 2), body(0.25, 100.5)] },
      "threeBody.bodies[2].position.x",
    ],
    [{ samples: 20 }, "threeBody.samples"],
    [{ progress: 0.5 }, "threeBody.progress"],
    ...(
      [
        [{ body: 3 }, "threeBody.twin.body"],
        [{ body: 1.5 }, "threeBody.twin.body"],
        [{ kind: "mass" }, "threeBody.twin.kind"],
        [{ axis: "z" }, "threeBody.twin.axis"],
        [{ size: 0.11 }, "threeBody.twin.size"],
        [{ size: -0.11 }, "threeBody.twin.size"],
        [{ conserve: 0 }, "threeBody.twin.conserve"],
      ] as const
    ).map(
      ([twin, field]) =>
        [
          {
            twin: {
              body: 0,
              kind: "position",
              axis: "x",
              size: 0.01,
              conserve: false,
              ...twin,
            },
          },
          field,
        ] as const,
    ),
  ] as const)
    assert.throws(
      () => planarStudy({ ...ordinary, threeBody: { ...threeBody, ...patch } }),
      (e: Error) => e instanceof LinkError && e.field === field,
      field,
    );
});

test("Mandelbrot and Julia links conform the parameter, cameras and motion, never the budget", async () => {
  const { presetEscape, escapePresets } = await import("../web/escape/study");
  const ordinary = planarPreset(0);
  // Absent: an older link opens exactly as before.
  assert.equal("escape" in planarStudy(ordinary), false);
  for (let i = 0; i < escapePresets.length; i++) {
    const escape = {
      ...presetEscape(i),
      start: { x: -0.25, y: 0.5 },
      palette: "ink" as const,
      orbit: false,
      dynamical: { x: 0.1, y: -0.2, span: 1e-6 },
    };
    const saved = planarStudy({ ...ordinary, escape });
    assert.deepEqual(saved.escape, escape);
    const decoded = await readStudyLink(await writeStudyLink("2d", saved));
    assert.deepEqual(planarStudy(decoded.study).escape, escape);
    // A flight example carries its key views too.
    assert.deepEqual(Object.keys(planarStudy(decoded.study).escape!).sort(), [
      "c",
      "dynamical",
      "iterations",
      "motion",
      "orbit",
      "palette",
      "parameter",
      ...(escape.path ? ["path"] : []),
      "start",
    ]);
  }
  const escape = presetEscape(0);
  // A field the link leaves out takes the opening study's.
  const { palette: _, ...partial } = escape;
  assert.equal(
    planarStudy({ ...ordinary, escape: partial }).escape!.palette,
    "bands",
  );
  // Bounds are accepted.
  for (const patch of [
    { c: { x: -4, y: 0 } },
    { c: { x: 0, y: 4 } },
    { start: { x: 12, y: -12 } },
    { iterations: 64 },
    { iterations: 2048 },
    { parameter: { x: 4, y: -4, span: 16 } },
    { motion: { to: { x: 2.8, y: -2.8 }, duration: 1 } },
    { motion: { to: { x: 0, y: 0 }, duration: 60 } },
  ])
    assert.deepEqual(
      planarStudy({ ...ordinary, escape: { ...escape, ...patch } }).escape,
      { ...escape, ...patch },
    );
  for (const [patch, field] of [
    [{ c: { x: 3, y: 3 } }, "escape.c"],
    [{ c: { x: 4.5, y: 0 } }, "escape.c.x"],
    [{ start: { x: 0, y: 12.5 } }, "escape.start.y"],
    [{ iterations: 100 }, "escape.iterations"],
    [{ iterations: 4096 }, "escape.iterations"],
    [{ palette: "rainbow" }, "escape.palette"],
    [{ orbit: "yes" }, "escape.orbit"],
    [{ parameter: { x: 0, y: 0, span: 0 } }, "escape.parameter.span"],
    [{ dynamical: { x: 0, y: 0, span: 17 } }, "escape.dynamical.span"],
    [{ dynamical: { x: 5, y: 0, span: 1 } }, "escape.dynamical.x"],
    [{ motion: { to: { x: 3, y: 3 }, duration: 12 } }, "escape.motion.to"],
    [
      { motion: { to: { x: 0, y: 0 }, duration: 0.5 } },
      "escape.motion.duration",
    ],
    [
      { motion: { to: { x: 0, y: 0 }, duration: 61 } },
      "escape.motion.duration",
    ],
    // The budget is the device's, and playback is transient.
    [{ budget: 50e6 }, "escape.budget"],
    [{ progress: 0.5 }, "escape.progress"],
  ] as const)
    assert.throws(
      () =>
        planarStudy({
          ...ordinary,
          escape: { ...escape, ...(patch as object) },
        }),
      (e: LinkError) => e.field === field,
      field,
    );
});

test("Newton basin links conform the roots, their identities, the camera and the motion, never the budget", async () => {
  const { presetNewton, newtonPresets } = await import("../web/newton/study");
  const ordinary = planarPreset(0);
  // Absent: an older link opens exactly as before.
  assert.equal("newton" in planarStudy(ordinary), false);
  for (let i = 0; i < newtonPresets.length; i++) {
    const newton = {
      ...presetNewton(i),
      start: { x: -0.25, y: 0.5 },
      palette: "shaded" as const,
      orbit: false,
      camera: { x: 0.1, y: -0.2, span: 1e-6 },
    };
    const saved = planarStudy({ ...ordinary, newton });
    assert.deepEqual(saved.newton, newton);
    const decoded = await readStudyLink(await writeStudyLink("2d", saved));
    assert.deepEqual(planarStudy(decoded.study).newton, newton);
    assert.deepEqual(Object.keys(planarStudy(decoded.study).newton!).sort(), [
      "camera",
      "duration",
      "iterations",
      "orbit",
      "palette",
      "roots",
      "start",
    ]);
  }
  const newton = presetNewton(0);
  // A field the link leaves out takes the opening study's.
  const { palette: _, ...partial } = newton;
  assert.equal(
    planarStudy({ ...ordinary, newton: partial }).newton!.palette,
    "bands",
  );
  const root = (id: number, x: number, y = 0, to = { x, y }) => ({
    id,
    at: { x, y },
    to,
  });
  // Bounds are accepted, and so are coincident roots and any IDs from 1 to
  // 8 in any order.
  for (const patch of [
    { roots: [root(1, -4, 4), root(2, 4, -4, { x: -4, y: -4 })] },
    { roots: [root(8, 0.5), root(3, 0.5), root(5, -1)] },
    { roots: [1, 2, 3, 4, 5, 6, 7, 8].map((id) => root(id, id / 4)) },
    { start: { x: 12, y: -12 } },
    { iterations: 64 },
    { iterations: 2048 },
    { camera: { x: 4, y: -4, span: 16 } },
    { duration: 1 },
    { duration: 60 },
  ])
    assert.deepEqual(
      planarStudy({ ...ordinary, newton: { ...newton, ...patch } }).newton,
      { ...newton, ...patch },
    );
  for (const [patch, field] of [
    [{ roots: [root(1, 0)] }, "newton.roots"],
    [
      { roots: [1, 2, 3, 4, 5, 6, 7, 8, 1].map((id) => root(id, id / 4)) },
      "newton.roots",
    ],
    [{ roots: [root(1, 0), root(1, 1)] }, "newton.roots[1].id"],
    [{ roots: [root(0, 0), root(1, 1)] }, "newton.roots[0].id"],
    [{ roots: [root(9, 0), root(1, 1)] }, "newton.roots[0].id"],
    [{ roots: [root(1.5, 0), root(1, 1)] }, "newton.roots[0].id"],
    [{ roots: [root(1, 4.5), root(2, 1)] }, "newton.roots[0].at.x"],
    [
      { roots: [root(1, 0), root(2, 1, 0, { x: 0, y: -4.5 })] },
      "newton.roots[1].to.y",
    ],
    [{ start: { x: 0, y: 12.5 } }, "newton.start.y"],
    [{ iterations: 100 }, "newton.iterations"],
    [{ iterations: 4096 }, "newton.iterations"],
    [{ palette: "rainbow" }, "newton.palette"],
    [{ orbit: "yes" }, "newton.orbit"],
    [{ camera: { x: 0, y: 0, span: 0 } }, "newton.camera.span"],
    [{ camera: { x: 0, y: 0, span: 17 } }, "newton.camera.span"],
    [{ camera: { x: 5, y: 0, span: 1 } }, "newton.camera.x"],
    [{ duration: 0.5 }, "newton.duration"],
    [{ duration: 61 }, "newton.duration"],
    // The budget is the device's, and playback is transient.
    [{ budget: 50e6 }, "newton.budget"],
    [{ progress: 0.5 }, "newton.progress"],
  ] as const)
    assert.throws(
      () =>
        planarStudy({
          ...ordinary,
          newton: { ...newton, ...(patch as object) },
        }),
      (e: LinkError) => e.field === field,
      field,
    );
});

test("spatial three-body links conform the configuration, an edited state, the camera and the presentation, never the history", async () => {
  const { presetSpace, spacePresets } =
    await import("../web/threebody/space-model");
  const ordinary = spatialPreset(0);
  // Absent: an older link opens exactly as before, with no three bodies.
  assert.equal("threeBody" in spatialStudy(ordinary), false);
  const body = (mass: number, x: number) => ({
    mass,
    position: { x, y: -x / 2, z: x / 4 },
    velocity: { x: 0.1, y: -0.2, z: 0.05 },
  });
  const edited = {
    bodies: [body(0.5, -1), body(0.25, 0.5), body(0.25, 1.5)],
    duration: Math.PI,
  };
  const view = { yaw: -7.5, pitch: -1.2, zoom: 37, panX: 0.25, panY: -3 };
  for (let i = 0; i < spacePresets.length; i++)
    for (const extra of [{}, edited]) {
      const threeBody = { ...presetSpace(i), ...extra, view };
      const saved = spatialStudy({ ...ordinary, threeBody });
      assert.deepEqual(saved.threeBody, threeBody);
      const decoded = await readStudyLink(await writeStudyLink("3d", saved));
      assert.equal(decoded.notebook, "3d");
      assert.deepEqual(spatialStudy(decoded.study).threeBody, threeBody);
      assert.deepEqual(
        Object.keys(spatialStudy(decoded.study).threeBody!).sort(),
        [
          "camera",
          "configuration",
          "framing",
          "ghost",
          "plane",
          "speed",
          "trail",
          "triangle",
          "view",
          "weight",
          "window",
          ...Object.keys(extra),
          // A long example's opening and, for one, its duration.
          ...["opens", "duration"].filter(
            (k) => k in threeBody && !(k in extra),
          ),
        ].sort(),
      );
    }
  const threeBody = { ...presetSpace(0), ...edited };
  // Bounds are accepted.
  for (const patch of [
    { duration: 100 },
    { duration: 10000 },
    { speed: 0.01 },
    { speed: 100 },
    { window: 10000 },
    { bodies: [body(1e-9, -100), body(0.499999999, 100), body(0.5, 0)] },
    { view: { ...view, pitch: 1.5, zoom: 0.2 } },
    { view: { ...view, pitch: -1.5, zoom: 100 } },
    { framing: "pair" },
    { camera: "orbit" },
  ])
    assert.deepEqual(
      spatialStudy({ ...ordinary, threeBody: { ...threeBody, ...patch } })
        .threeBody,
      { ...threeBody, ...patch },
    );
  for (const [patch, field] of [
    [{ configuration: "figure-eight" }, "threeBody.configuration"],
    [{ duration: 0 }, "threeBody.duration"],
    [{ duration: 10000.5 }, "threeBody.duration"],
    [{ speed: 0.001 }, "threeBody.speed"],
    [{ window: 10001 }, "threeBody.window"],
    [{ opens: "middle" }, "threeBody.opens"],
    [{ trail: "comet" }, "threeBody.trail"],
    [{ framing: "follow" }, "threeBody.framing"],
    [{ camera: "fly" }, "threeBody.camera"],
    [{ plane: 1 }, "threeBody.plane"],
    [{ view: { ...view, pitch: 1.6 } }, "threeBody.view.pitch"],
    [{ view: { ...view, zoom: 101 } }, "threeBody.view.zoom"],
    [{ view: { ...view, zoom: 0.19 } }, "threeBody.view.zoom"],
    [{ view: { ...view, roll: 1 } }, "threeBody.view.roll"],
    [{ bodies: edited.bodies.slice(0, 2) }, "threeBody.bodies"],
    [
      {
        bodies: [
          ...edited.bodies.slice(0, 2),
          { ...body(0.25, 0), velocity: { x: 0, y: 0, z: 100.5 } },
        ],
      },
      "threeBody.bodies[2].velocity.z",
    ],
    [{ twin: { body: 0 } }, "threeBody.twin"],
    [{ progress: 0.5 }, "threeBody.progress"],
  ] as const)
    assert.throws(
      () =>
        spatialStudy({ ...ordinary, threeBody: { ...threeBody, ...patch } }),
      (e: Error) => e instanceof LinkError && e.field === field,
      field,
    );
});

test("garden links conform settings, selection and view without geometry, and older planar links stay unchanged", async () => {
  const { presetGarden, gardenPresets } = await import("../web/garden/model");
  const ordinary = planarPreset(0);
  const expected = structuredClone(ordinary);
  // Absent: an older link opens exactly as before, with no garden.
  assert.equal("garden" in planarStudy(ordinary), false);
  assert.deepEqual(planarStudy(ordinary), expected);
  for (let i = 0; i < gardenPresets.length; i++) {
    const garden = { ...presetGarden(i), view: { x: 12, y: -4, zoom: 3.5 } };
    const study = { ...ordinary, garden };
    const saved = planarStudy(study);
    assert.deepEqual(saved.garden, garden);
    const decoded = await readStudyLink(await writeStudyLink("2d", saved));
    assert.deepEqual(planarStudy(decoded.study).garden, garden);
    assert.deepEqual(
      Object.keys(planarStudy(decoded.study).garden!).sort(),
      [
        "depth",
        "maxCircles",
        "minRadius",
        "presentation",
        "seed",
        "view",
        "weight",
        ...(garden.selected ? ["selected"] : []),
        ...("detail" in garden ? ["detail"] : []),
        ...("split" in garden ? ["split"] : []),
        // The view, the glide's far pole, the motion and its timing,
        // written once set.
        ...["inversion", "glide", "motion", "reveal"].filter(
          (k) => k in garden,
        ),
      ].sort(),
    );
  }
  const garden = presetGarden(1);
  // Bounds are accepted.
  for (const patch of [
    { depth: 0 },
    { depth: 12 },
    { minRadius: 1 },
    { minRadius: Number.MIN_VALUE },
    { maxCircles: 4 },
    { maxCircles: 5000 },
  ])
    assert.deepEqual(
      planarStudy({ ...ordinary, garden: { ...garden, ...patch } }).garden,
      { ...garden, ...patch },
    );
  for (const [patch, field] of [
    [{ seed: "0,0,1,1" }, "garden.seed"],
    [{ depth: 13 }, "garden.depth"],
    [{ depth: 2.5 }, "garden.depth"],
    [{ minRadius: 0 }, "garden.minRadius"],
    [{ minRadius: 1.5 }, "garden.minRadius"],
    [{ minRadius: "0.01" }, "garden.minRadius"],
    [{ maxCircles: 3 }, "garden.maxCircles"],
    [{ maxCircles: 100.5 }, "garden.maxCircles"],
    [{ presentation: "sparse" }, "garden.presentation"],
    [
      { selected: { curvature: 23.5, x: 8, y: 12 } },
      "garden.selected.curvature",
    ],
    [{ selected: { curvature: 23, x: 8 } }, "garden.selected.y"],
    [{ view: { x: 0, y: 0, zoom: 1000 } }, "garden.view.zoom"],
    [{ weight: "heavy" }, "garden.weight"],
    [{ follow: "yes" }, "garden.follow"],
    [
      { follow: true, viewBeforeFollow: { x: 0, y: 0, zoom: 0 } },
      "garden.viewBeforeFollow.zoom",
    ],
    [{ circles: [] }, "garden"],
  ] as const) {
    let error: unknown;
    try {
      planarStudy({ ...ordinary, garden: { ...garden, ...patch } });
    } catch (e) {
      error = e;
    }
    assert.ok(error instanceof LinkError, JSON.stringify(patch));
    assert.equal(
      error.field.startsWith(field),
      true,
      `${error.field} for ${JSON.stringify(patch)}`,
    );
  }
  // Following, with the view to return to, round-trips.
  const following = {
    ...garden,
    follow: true,
    viewBeforeFollow: { x: -40, y: 12, zoom: 2 },
  };
  assert.deepEqual(
    planarStudy({ ...ordinary, garden: following }).garden,
    following,
  );
  // An absent selection is valid: nothing is selected.
  const { selected: _selected, ...none } = garden;
  assert.equal(
    "selected" in planarStudy({ ...ordinary, garden: none }).garden!,
    false,
  );
});

test("lace links conform settings, selection and view without geometry, and older planar links stay unchanged", async () => {
  const { presetLace, lacePresets } = await import("../web/lace/model");
  const ordinary = planarPreset(0);
  const expected = structuredClone(ordinary);
  // Absent: an older link opens exactly as before, with no lace.
  assert.equal("lace" in planarStudy(ordinary), false);
  assert.deepEqual(planarStudy(ordinary), expected);
  for (let i = 0; i < lacePresets.length; i++) {
    const lace = { ...presetLace(i), view: { x: 12, y: -4, zoom: 3.5 } };
    const saved = planarStudy({ ...ordinary, lace });
    assert.deepEqual(saved.lace, lace);
    const decoded = await readStudyLink(await writeStudyLink("2d", saved));
    assert.deepEqual(planarStudy(decoded.study).lace, lace);
    assert.deepEqual(
      Object.keys(planarStudy(decoded.study).lace!).sort(),
      [
        "depth",
        "edges",
        "maxTiles",
        "motif",
        "presentation",
        "starPoint",
        "tiling",
        "view",
        "weight",
        ...(lace.selected ? ["selected"] : []),
        ...(lace.isometry ? ["isometry"] : []),
        ...(lace.motion ? ["motion"] : []),
        ...(lace.physical ? ["physical"] : []),
        ...(
          ["motifKind", "petalFullness", "leafFullness", "ringRadius"] as const
        ).filter((k) => k in lace),
      ].sort(),
    );
    // A link and a garden link are separate modes on the same study.
    assert.equal("garden" in saved, false);
  }
  const lace = presetLace(1);
  for (const patch of [
    { depth: 0 },
    { depth: 8 },
    { maxTiles: 1 },
    { maxTiles: 1000 },
    { maxTiles: 2000 },
    { starPoint: 0 },
    { starPoint: 1 },
    { selected: [] },
    { selected: [6, 6, 6, 6, 6, 6, 6, 6] },
    { edges: false, motif: false },
    // The isometry and motion at their bounds; absent, the lace opens in
    // place and still (R08.1's links).
    { isometry: { offset: 0, direction: 0, rotation: 0 } },
    { isometry: { offset: 0.8, direction: -100, rotation: 100 } },
    {
      motion: {
        offset: 0,
        orbits: -3,
        turns: 3,
        duration: 0.1,
        repeat: "once",
      },
    },
    {
      motion: {
        offset: 0.8,
        orbits: 3,
        turns: -3,
        duration: 3600,
        repeat: "back-and-forth",
      },
    },
  ])
    assert.deepEqual(
      planarStudy({ ...ordinary, lace: { ...lace, ...patch } }).lace,
      { ...lace, ...patch },
    );
  for (const k of ["isometry", "motion"] as const)
    assert.equal(k in planarStudy({ ...ordinary, lace }).lace!, false);
  const motion = {
    offset: 0.5,
    orbits: 1,
    turns: 0,
    duration: 8,
    repeat: "loop",
  };
  for (const [patch, field] of [
    [{ tiling: "8,3" }, "lace.tiling"],
    [{ depth: 9 }, "lace.depth"],
    [{ tiling: "3,7", depth: 12 }, "lace.depth"],
    [{ depth: 2.5 }, "lace.depth"],
    [{ maxTiles: 0 }, "lace.maxTiles"],
    [{ maxTiles: 2001 }, "lace.maxTiles"],
    [{ maxTiles: 10.5 }, "lace.maxTiles"],
    [{ starPoint: -0.1 }, "lace.starPoint"],
    [{ starPoint: 1.1 }, "lace.starPoint"],
    [{ starPoint: "0.3" }, "lace.starPoint"],
    [{ edges: "yes" }, "lace.edges"],
    [{ motif: 1 }, "lace.motif"],
    [{ presentation: "sparse" }, "lace.presentation"],
    [{ selected: [7] }, "lace.selected"],
    [{ selected: [1.5] }, "lace.selected"],
    [{ selected: [0, 1, 2, 3, 4, 5, 6, 0, 1] }, "lace.selected"],
    [{ selected: "0.3" }, "lace.selected"],
    [{ view: { x: 0, y: 0, zoom: 1000 } }, "lace.view.zoom"],
    [{ weight: "heavy" }, "lace.weight"],
    [{ tiles: [] }, "lace"],
    [{ follow: "yes" }, "lace.follow"],
    [
      { follow: true, viewBeforeFollow: { x: 0, y: 0, zoom: 0 } },
      "lace.viewBeforeFollow.zoom",
    ],
    [
      { isometry: { offset: 0.81, direction: 0, rotation: 0 } },
      "lace.isometry.offset",
    ],
    [
      { isometry: { offset: -0.1, direction: 0, rotation: 0 } },
      "lace.isometry.offset",
    ],
    [
      { isometry: { offset: 0, direction: 101, rotation: 0 } },
      "lace.isometry.direction",
    ],
    [
      { isometry: { offset: 0, direction: 0, rotation: "pi" } },
      "lace.isometry.rotation",
    ],
    [{ isometry: { offset: 0, direction: 0 } }, "lace.isometry.rotation"],
    [{ motion: { ...motion, offset: 0.9 } }, "lace.motion.offset"],
    [{ motion: { ...motion, orbits: 4 } }, "lace.motion.orbits"],
    [{ motion: { ...motion, orbits: 1.5 } }, "lace.motion.orbits"],
    [{ motion: { ...motion, turns: -3.5 } }, "lace.motion.turns"],
    [{ motion: { ...motion, duration: 0 } }, "lace.motion.duration"],
    [{ motion: { ...motion, repeat: "bounce" } }, "lace.motion.repeat"],
  ] as const) {
    let error: unknown;
    try {
      planarStudy({ ...ordinary, lace: { ...lace, ...patch } });
    } catch (e) {
      error = e;
    }
    assert.ok(error instanceof LinkError, JSON.stringify(patch));
    assert.equal(
      error.field.startsWith(field),
      true,
      `${error.field} for ${JSON.stringify(patch)}`,
    );
  }
  // An absent selection is valid: nothing is selected.
  const { selected: _selected, ...none } = lace;
  assert.equal(
    "selected" in planarStudy({ ...ordinary, lace: none }).lace!,
    false,
  );
  // Following, with the view to return to, round-trips; absent, it is off.
  const following = {
    ...lace,
    follow: true,
    viewBeforeFollow: { x: -40, y: 12, zoom: 2 },
  };
  assert.deepEqual(
    planarStudy({ ...ordinary, lace: following }).lace,
    following,
  );
  assert.equal("follow" in planarStudy({ ...ordinary, lace }).lace!, false);
});

test("lace motifs and their sizes round-trip, older links open the star, and invalid ones are refused", async () => {
  const { presetLace, laceRequest } = await import("../web/lace/model");
  const ordinary = planarPreset(0);
  const lace = presetLace(0);
  // Absent: the star, with a request exactly as before other motifs.
  const old = planarStudy({ ...ordinary, lace }).lace!;
  for (const k of ["motifKind", "petalFullness", "leafFullness", "ringRadius"])
    assert.equal(k in old, false);
  assert.deepEqual(Object.keys(laceRequest(old)).sort(), [
    "depth",
    "maxTiles",
    "starPoint",
    "tiling",
  ]);
  for (const patch of [
    { motifKind: "star" },
    { motifKind: "petals" },
    { motifKind: "leaves", leafFullness: 0 },
    { motifKind: "rings", ringRadius: 0.1 },
    { motifKind: "rings", ringRadius: 1, petalFullness: 0, leafFullness: 1 },
    // A size kept for a motif not shown.
    { motifKind: "star", petalFullness: 0.5 },
  ]) {
    const study = { ...lace, ...patch };
    const decoded = await readStudyLink(
      await writeStudyLink("2d", planarStudy({ ...ordinary, lace: study })),
    );
    assert.deepEqual(planarStudy(decoded.study).lace, study);
  }
  for (const [patch, field] of [
    [{ motifKind: "spiral" }, "lace.motifKind"],
    [{ motifKind: 1 }, "lace.motifKind"],
    [{ petalFullness: -0.1 }, "lace.petalFullness"],
    [{ petalFullness: 1.1 }, "lace.petalFullness"],
    [{ leafFullness: "1" }, "lace.leafFullness"],
    [{ ringRadius: 0.09 }, "lace.ringRadius"],
    [{ ringRadius: 1.01 }, "lace.ringRadius"],
  ] as const) {
    let error: unknown;
    try {
      planarStudy({ ...ordinary, lace: { ...lace, ...patch } });
    } catch (e) {
      error = e;
    }
    assert.ok(error instanceof LinkError, JSON.stringify(patch));
    assert.equal(error.field, field, JSON.stringify(patch));
  }
});

test("garden detail and reveal settings round-trip, default to the static garden, and refuse invalid values", async () => {
  const { presetGarden, gardenRequest, defaultReveal } =
    await import("../web/garden/model");
  const ordinary = planarPreset(0);
  const garden = { ...presetGarden(0), view: { x: 30, y: -12, zoom: 8 } };
  // Absent: R07.1's static garden, which asks for no view window even when
  // zoomed, and the default reveal.
  const old = planarStudy({ ...ordinary, garden }).garden!;
  assert.equal("detail" in old, false);
  assert.equal("reveal" in old, false);
  assert.equal(gardenRequest(old).window, undefined);
  assert.deepEqual(defaultReveal, { duration: 8, repeat: "once" });
  for (const extra of [
    { detail: true },
    { reveal: { duration: 2.5, repeat: "back-and-forth" } },
    { reveal: { duration: 3600, repeat: "loop" } },
    { detail: true, reveal: { duration: 0.1, repeat: "once" } },
  ]) {
    const study = { ...ordinary, garden: { ...garden, ...extra } };
    const decoded = await readStudyLink(
      await writeStudyLink("2d", planarStudy(study)),
    );
    assert.deepEqual(planarStudy(decoded.study).garden, study.garden);
  }
  // Detail is saved only as the view's policy, never as its geometry.
  const detailed = planarStudy({
    ...ordinary,
    garden: { ...garden, detail: true },
  }).garden!;
  assert.ok(gardenRequest(detailed).window);
  for (const [patch, field] of [
    [{ detail: "yes" }, "garden.detail"],
    [{ reveal: { duration: 0, repeat: "once" } }, "garden.reveal.duration"],
    [{ reveal: { duration: 3601, repeat: "once" } }, "garden.reveal.duration"],
    [{ reveal: { duration: 5, repeat: "bounce" } }, "garden.reveal.repeat"],
    [{ reveal: { duration: 5 } }, "garden.reveal.repeat"],
    [{ reveal: { duration: 5, repeat: "once", time: 0.5 } }, "garden.reveal"],
    [{ window: { xMin: 0, xMax: 1, yMin: 0, yMax: 1 } }, "garden"],
  ] as const) {
    let error: unknown;
    try {
      planarStudy({ ...ordinary, garden: { ...garden, ...patch } });
    } catch (e) {
      error = e;
    }
    assert.ok(error instanceof LinkError, JSON.stringify(patch));
    assert.equal(
      error.field.startsWith(field),
      true,
      `${error.field} for ${JSON.stringify(patch)}`,
    );
  }
});

test("rational loom links and map motion preserve frozen sources and manual views", async () => {
  const model = await import("../web/loom/model");
  const ordinary = planarPreset(0);
  const square = model.defaultLoom(ordinary.config);
  const before = structuredClone(square);
  square.views.image = { x: 37, y: -19, zoom: 2 };
  for (const map of ["mobius", "joukowski"] as const) {
    const study = model.replaceMap(square, map);
    assert.deepEqual(study.source, square.source);
    assert.deepEqual(study.views, square.views);
    assert.ok(study.exclusionRadius! > 0);
    const motion = {
      ...study,
      motion: {
        mode: "map" as const,
        from: map === "mobius" ? -0.9 : 0,
        to: map === "mobius" ? 0.9 : 1,
      },
    };
    assert.equal(model.loomFrame(motion, 0).mapParameter, motion.motion.from);
    assert.equal(model.loomFrame(motion, 1).mapParameter, motion.motion.to);
    assert.equal(
      model.loomFrame(motion, 0.5).mapParameter,
      (motion.motion.from + motion.motion.to) / 2,
    );
    assert.equal(model.loomFrame(motion, 0.5).parameter, motion.parameter);
    const saved = planarStudy({ ...ordinary, loom: motion });
    assert.deepEqual(saved.loom, motion);
    const decoded = await readStudyLink(await writeStudyLink("2d", saved));
    assert.deepEqual(planarStudy(decoded.study).loom, motion);
    for (const patch of [
      { exclusionRadius: 0 },
      { exclusionRadius: 1e-7 },
      { exclusionRadius: Infinity },
      { mapParameter: 2 },
      { motion: { mode: "map", from: -2, to: 1 } },
    ])
      assert.throws(
        () => planarStudy({ ...ordinary, loom: { ...motion, ...patch } }),
        LinkError,
      );
  }
  assert.deepEqual(model.defaultLoom(ordinary.config), before);
  assert.deepEqual(planarStudy({ ...ordinary, loom: before }).loom, before);
});

test("rational loom performances open at their own motion start without replacing the base curve", async () => {
  const model = await import("../web/loom/model");
  for (const [title, map] of [
    ["Circles through infinity", "mobius"],
    ["Circles folded into ellipses", "joukowski"],
  ] as const) {
    const index = model.loomPresets.findIndex((p) => p.title === title);
    assert.ok(index >= 0, `${title} is missing`);
    const s = model.presetLoom(index, planarPreset(0).config);
    assert.equal(s.map, map);
    assert.equal(model.loomFrame(s, 0).mapParameter, s.mapParameter);
    assert.deepEqual(s.source.curve, planarPreset(0).config.curve);
    assert.equal(s.source.kind, "concentric");
    assert.ok(s.motion && s.motion.from !== s.motion.to);
    assert.deepEqual(planarStudy({ ...planarPreset(0), loom: s }).loom, s);
  }
});

test("loom generated exclusions use source scale without exposing arithmetic tails", async () => {
  const { defaultLoom, replaceMap } = await import("../web/loom/model");
  const s = defaultLoom(planarPreset(0).config);
  s.source.radius = 1.6;
  assert.equal(replaceMap(s, "mobius").exclusionRadius, 0.04);
  s.source.kind = "curve";
  assert.equal(replaceMap(s, "mobius", 16).exclusionRadius, 0.4);
});

test("loom ownership coalesces changes and rejects stale/canceled replies", async () => {
  const { LoomSession } = await import("../web/loom/session");
  const { defaultLoom, loomRequest } = await import("../web/loom/model");
  const q = loomRequest(defaultLoom(planarPreset(0).config));
  const replies: ((v: any) => void)[] = [];
  let inFlight = 0,
    peak = 0,
    calls = 0,
    disposed = false;
  const client = {
    loom: async () => {
      calls++;
      peak = Math.max(peak, ++inFlight);
      return new Promise((resolve) =>
        replies.push((v) => {
          inFlight--;
          resolve(v);
        }),
      );
    },
    dispose: () => {
      disposed = true;
    },
  };
  const shown: number[] = [];
  const session = new LoomSession(() => client as any);
  session.update(
    q,
    false,
    () => shown.push(1),
    () => assert.fail("unexpected refusal"),
  );
  session.update(
    { ...q, selected: 1 },
    false,
    () => shown.push(2),
    () => {},
  );
  session.update(
    { ...q, selected: 2 },
    false,
    () => shown.push(3),
    () => {},
  );
  assert.equal(calls, 1);
  replies.shift()!({});
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(shown, []);
  assert.equal(calls, 2);
  replies.shift()!({});
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(shown, [3]);
  assert.equal(peak, 1);
  session.update(
    q,
    true,
    () => shown.push(4),
    () => {},
  );
  session.cancel();
  replies.shift()!({});
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(shown, [3]);
  assert.equal(disposed, true);
});

test("replacing a loom point request settles its superseded sampler", async () => {
  const { LoomSession } = await import("../web/loom/session");
  const { defaultLoom, loomRequest } = await import("../web/loom/model");
  const q = loomRequest(defaultLoom(planarPreset(0).config));
  let resolve: (v: any) => void = () => {};
  const session = new LoomSession(
    () =>
      ({
        loom: () =>
          new Promise((r) => {
            resolve = r;
          }),
        dispose: () => {},
      }) as any,
  );
  let rejected = false;
  const sample = session.point(q).catch(() => {
    rejected = true;
  });
  session.update(
    { ...q, parameter: 1 },
    true,
    () => {},
    () => {},
  );
  for (let i = 0; i < 10; i++) await Promise.resolve();
  assert.equal(rejected, true, "superseded export must not wait forever");
  session.cancel();
  resolve({ marker: {} });
  await sample;
});

test("loom live scrubbing publishes completed frames while coalescing the newest intent", async () => {
  const { LoomSession } = await import("../web/loom/session");
  const { defaultLoom, loomRequest } = await import("../web/loom/model");
  const q = loomRequest(defaultLoom(planarPreset(0).config));
  const jobs: { q: any; resolve: (v: any) => void }[] = [];
  const sent: number[] = [],
    shown: number[] = [];
  const session = new LoomSession(
    () =>
      ({
        loom: (request: any) => {
          sent.push(request.parameter);
          return new Promise((resolve) => jobs.push({ q: request, resolve }));
        },
        dispose: () => {},
      }) as any,
  );
  const scrub = (t: number) =>
    (session as any).scrub(
      { ...q, parameter: t },
      true,
      (r: any) => shown.push(r.marker.parameter),
      () => assert.fail("unexpected refusal"),
    );
  const flush = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  };
  scrub(0.1);
  scrub(0.2);
  scrub(0.3);
  assert.deepEqual(
    sent,
    [0.1],
    "one active request, one replaceable pending intent",
  );
  jobs.shift()!.resolve({ marker: { parameter: 0.1 } });
  await flush();
  assert.deepEqual(
    shown,
    [0.1],
    "finished work must show even while the thumb keeps moving",
  );
  assert.deepEqual(
    sent,
    [0.1, 0.3],
    "the unsent middle intent must be replaced",
  );
  session.update(
    { ...q, parameter: 0.4 },
    true,
    (r: any) => shown.push(r.marker.parameter),
    () => assert.fail("unexpected refusal"),
  );
  jobs.shift()!.resolve({ marker: { parameter: 0.3 } });
  await flush();
  assert.deepEqual(
    shown,
    [0.1],
    "an ordinary edit invalidates the old scrub generation",
  );
  jobs.shift()!.resolve({ marker: { parameter: 0.4 } });
  await flush();
  assert.deepEqual(shown, [0.1, 0.4]);
  session.cancel();
});

test("loom traversal preserves exact entered endpoints under cancellation in subtraction", async () => {
  const { defaultLoom, traversal } = await import("../web/loom/model");
  const s = defaultLoom(planarPreset(0).config);
  s.source.kind = "curve";
  s.source.curve.min = -10000;
  s.source.curve.max = 0.001;
  assert.equal(traversal(s, 0).parameter, -10000);
  assert.equal(traversal(s, 1).parameter, 0.001);
  assert.equal(traversal(s, -0.2).parameter, -10000);
  assert.equal(traversal(s, 1.2).parameter, 0.001);
});

// A sampled source or map parameter is generated arithmetic shown in an
// editable field, so it carries no rounding tail (Generated numeric
// defaults): −5/4 + (5/2)(0.676) is 0.44000000000000017 in binary, shown as
// 0.44. Only a shorter decimal within the interpolation's own rounding,
// scaled by the larger endpoint, replaces a value; endpoints and order are
// kept.
test("loom traversal and map motion samples carry no arithmetic tails", async () => {
  const model = await import("../web/loom/model");
  const base = planarPreset(0).config;
  const web = model.presetLoom(
    model.loomPresets.findIndex(
      (p) => p.title === "A squared grid wrapped into a web",
    ),
    base,
  );
  const [a, b] = model.memberInterval(web.source, web.selected);
  assert.deepEqual([a, b], [-1.25, 1.25]);
  assert.equal(a + (b - a) * 0.676, 0.44000000000000017);
  assert.equal(model.loomFrame(web, 0.676).parameter, 0.44);
  assert.equal(model.traversal(web, 0.68).parameter, 0.45);
  // A meaningful double has no short decimal within the budget: a quarter
  // of the way around a circle is exactly π/2, kept.
  const shell = model.presetLoom(
    model.loomPresets.findIndex(
      (p) => p.title === "A quintic rosette wrapped into a shell",
    ),
    base,
  );
  assert.equal(model.traversal(shell, 0.25).parameter, Math.PI / 2);
  assert.equal(model.traversal(shell, 0.5).parameter, Math.PI);
  let previous = -Infinity;
  for (let i = 0; i <= 2000; i++) {
    const p = i / 2000 + (i % 7) * 1e-7;
    const raw = p >= 1 ? b : a + (b - a) * p,
      sampled = model.traversal(web, p).parameter;
    assert.ok(
      Math.abs(sampled - raw) <= Number.EPSILON * Math.max(Math.abs(raw), 1.25),
      `p = ${p}`,
    );
    assert.ok(sampled >= previous, `order at p = ${p}`);
    previous = sampled;
  }
  assert.equal(model.traversal(web, 0).parameter, a);
  assert.equal(model.traversal(web, 1).parameter, b);
  // Map motion from −1 to 1: −1 + 2(0.35) is −0.30000000000000004.
  const flow = model.presetLoom(
    model.loomPresets.findIndex(
      (p) => p.title === "Circles whirled between two fixed points",
    ),
    base,
  );
  assert.deepEqual(flow.motion, { mode: "map", from: -1, to: 1 });
  assert.equal(model.loomFrame(flow, 0.35).mapParameter, -0.3);
  assert.equal(model.loomFrame(flow, 0).mapParameter, -1);
  assert.equal(model.loomFrame(flow, 1).mapParameter, 1);
});

test("loom replaces a timed-out worker before processing coalesced replacement work", async () => {
  const { LoomSession } = await import("../web/loom/session");
  const { defaultLoom, loomRequest } = await import("../web/loom/model");
  const q = loomRequest(defaultLoom(planarPreset(0).config));
  let rejectFirst: (e: Error) => void = () => {};
  let created = 0,
    disposed = false,
    shown = false;
  const session = new LoomSession(() => {
    created++;
    if (created === 1)
      return {
        loom: () => new Promise((_r, reject) => (rejectFirst = reject)),
        dispose: () => (disposed = true),
      } as any;
    assert.equal(
      disposed,
      true,
      "old worker must terminate before its replacement starts",
    );
    return { loom: async () => ({}), dispose: () => {} } as any;
  });
  session.update(
    q,
    false,
    () => assert.fail("obsolete work"),
    () => {},
  );
  session.update(
    { ...q, selected: 1 },
    false,
    () => (shown = true),
    () => {},
  );
  rejectFirst(new Error("Calculation timed out."));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(created, 2);
  assert.equal(shown, true);
  session.cancel();
});

test("power loom links carry a whole-number degree and older loom links keep their requests", async () => {
  const model = await import("../web/loom/model");
  const ordinary = planarPreset(0);
  const square = model.defaultLoom(ordinary.config);
  square.views.image = { x: 37, y: -19, zoom: 2 };
  const squareRequest = structuredClone(model.loomRequest(square));
  // An older squaring link has no degree, and its request gains none.
  assert.equal("degree" in square, false);
  assert.equal("degree" in squareRequest, false);
  const power = model.replaceMap(square, "power");
  assert.equal(power.map, "power");
  assert.equal(power.degree, 3);
  assert.deepEqual(power.source, square.source);
  assert.deepEqual(power.views, square.views);
  assert.equal(model.loomRequest(power).degree, 3);
  for (const degree of [2, 6]) {
    const study = { ...power, degree };
    const saved = planarStudy({ ...ordinary, loom: study });
    assert.deepEqual(saved.loom, study);
    const decoded = await readStudyLink(await writeStudyLink("2d", saved));
    assert.deepEqual(planarStudy(decoded.study).loom, study);
  }
  for (const degree of [undefined, 1, 7, 2.5, Number.NaN, "3"]) {
    const { degree: _d, ...rest } = power;
    const loom = degree === undefined ? rest : { ...rest, degree };
    assert.throws(
      () => planarStudy({ ...ordinary, loom }),
      (e: unknown) =>
        e instanceof LinkError && /degree/.test(String((e as any).field ?? e)),
      `degree ${String(degree)}`,
    );
  }
  // Powers are categorical: no map motion.
  assert.throws(
    () =>
      planarStudy({
        ...ordinary,
        loom: { ...power, motion: { mode: "map", from: 2, to: 6 } },
      }),
    LinkError,
  );
  // A retained degree survives a change to squaring and back, without
  // entering squaring's request.
  const back = model.replaceMap({ ...power, degree: 5 }, "square");
  assert.deepEqual(model.loomRequest(back), {
    ...squareRequest,
    ...(back.mapParameter !== undefined && { mapParameter: back.mapParameter }),
  });
  assert.deepEqual(planarStudy({ ...ordinary, loom: back }).loom, back);
  assert.equal(model.replaceMap(back, "power").degree, 5);
  // An invalid retained degree restarts from the initial degree.
  assert.equal(model.replaceMap({ ...back, degree: 9 }, "power").degree, 3);
  // Rational settings retained from another map stay on the study.
  const fold = model.replaceMap(square, "joukowski");
  const powered = model.replaceMap(fold, "power");
  assert.equal(powered.exclusionRadius, fold.exclusionRadius);
  assert.equal(
    model.replaceMap(powered, "joukowski").exclusionRadius,
    fold.exclusionRadius,
  );
});

test("power loom presets open their own degree and selection over the base curve", async () => {
  const model = await import("../web/loom/model");
  const base = planarPreset(0).config;
  for (const [title, degree, kind] of [
    ["A quintic rosette", 5, "rosette"],
    ["A grid cubed into a star", 3, "grid"],
  ] as const) {
    const index = model.loomPresets.findIndex((p) => p.title === title);
    assert.ok(index >= 0, `${title} is missing`);
    const s = model.presetLoom(index, base);
    assert.equal(s.map, "power");
    assert.equal(s.degree, degree);
    assert.equal(s.source.kind, kind);
    assert.equal("motion" in s, false);
    assert.deepEqual(s.source.curve, base.curve);
    assert.equal(s.parameter, model.memberInterval(s.source, s.selected)[0]);
    assert.deepEqual(planarStudy({ ...planarPreset(0), loom: s }).loom, s);
  }
  // Existing presets are unchanged by the power entries.
  for (const [i, map] of [
    "square",
    "square",
    "square",
    "mobius",
    "joukowski",
  ].entries())
    assert.equal(model.presetLoom(i, base).map, map);
});

test("exponential loom links carry no map settings at eᶻ and older loom links keep their requests", async () => {
  const model = await import("../web/loom/model");
  const ordinary = planarPreset(0);
  const square = model.defaultLoom(ordinary.config);
  square.views.image = { x: 37, y: -19, zoom: 2 };
  const exp = model.replaceMap(square, "exp");
  assert.equal(exp.map, "exp");
  assert.deepEqual(exp.source, square.source);
  assert.deepEqual(exp.views, square.views);
  // No degree, parameter, exclusion or motion enters the request or study.
  assert.deepEqual(model.loomRequest(exp), {
    ...model.loomRequest(square),
    map: "exp",
  });
  for (const key of ["degree", "mapParameter", "exclusionRadius", "motion"])
    assert.equal(key in exp, false, key);
  const saved = planarStudy({ ...ordinary, loom: exp });
  assert.deepEqual(saved.loom, exp);
  const decoded = await readStudyLink(await writeStudyLink("2d", saved));
  assert.deepEqual(planarStudy(decoded.study).loom, exp);
  // Map motion runs over its own s alone (tested with its family below).
  assert.throws(
    () =>
      planarStudy({
        ...ordinary,
        loom: { ...exp, motion: { mode: "map", from: 0, to: 5 } },
      }),
    LinkError,
  );
  // Retained settings of other maps survive a visit to the exponential.
  const fold = model.replaceMap({ ...square, degree: 5 }, "joukowski");
  const through = model.replaceMap(model.replaceMap(fold, "exp"), "joukowski");
  assert.equal(through.exclusionRadius, fold.exclusionRadius);
  assert.equal(model.replaceMap(through, "power").degree, 5);
  assert.equal(model.mapText(exp).formula, "w = eᶻ");
  assert.equal(model.mapText(exp).kind, "exp");
});

test("exponential loom presets open a strip and a nautilus over the base curve", async () => {
  const model = await import("../web/loom/model");
  const base = planarPreset(0).config;
  for (const [title, kind] of [
    ["A strip wrapped into rings", "grid"],
    ["Circles curled into a nautilus", "concentric"],
  ] as const) {
    const index = model.loomPresets.findIndex((p) => p.title === title);
    assert.ok(index >= 0, `${title} is missing`);
    const s = model.presetLoom(index, base);
    assert.equal(s.map, "exp");
    assert.equal(s.source.kind, kind);
    for (const key of ["degree", "mapParameter", "motion", "framing"])
      assert.equal(key in s, false, key);
    assert.deepEqual(s.source.curve, base.curve);
    assert.equal(s.parameter, model.memberInterval(s.source, s.selected)[0]);
    assert.deepEqual(planarStudy({ ...planarPreset(0), loom: s }).loom, s);
  }
  // The strip spans exactly one period, so its edges share their images.
  const strip = model.presetLoom(
    model.loomPresets.findIndex(
      (p) => p.title === "A strip wrapped into rings",
    ),
    base,
  );
  assert.equal(strip.source.yMax - strip.source.yMin, 2 * Math.PI);
  // Existing presets are unchanged by the exponential entries.
  for (const [i, map] of [
    "square",
    "square",
    "square",
    "mobius",
    "joukowski",
    "power",
    "power",
  ].entries())
    assert.equal(model.presetLoom(i, base).map, map);
});

test("general Möbius loom links carry their coefficients and flow, and older loom links keep their requests", async () => {
  const model = await import("../web/loom/model");
  const ordinary = planarPreset(0);
  const square = model.defaultLoom(ordinary.config);
  const general = model.replaceMap(square, "fractional");
  assert.equal(general.map, "fractional");
  // Opens on the map itself, s = 1, with the loxodromic default and the
  // rational maps' generated exclusion radius.
  assert.equal(general.mapParameter, 1);
  assert.deepEqual(general.coefficients, {
    a: { x: 2, y: 1 },
    b: { x: 0, y: -1 },
    c: { x: 0, y: -1 },
    d: { x: 2, y: 1 },
  });
  assert.equal(
    general.exclusionRadius,
    model.replaceMap(square, "mobius").exclusionRadius,
  );
  // Only the general map sends coefficients, though other maps retain them.
  assert.deepEqual(
    model.loomRequest(general).coefficients,
    general.coefficients,
  );
  for (const map of [
    "square",
    "power",
    "exp",
    "mobius",
    "joukowski",
  ] as const) {
    const other = model.replaceMap(general, map);
    assert.deepEqual(other.coefficients, general.coefficients, map);
    assert.equal("coefficients" in model.loomRequest(other), false, map);
  }
  // Edited coefficients survive a round trip through another map.
  const edited = {
    ...general,
    coefficients: { ...general.coefficients!, b: { x: 3, y: -0.5 } },
  };
  assert.deepEqual(
    model.replaceMap(model.replaceMap(edited, "exp"), "fractional")
      .coefficients,
    edited.coefficients,
  );
  // Invalid retained coefficients start again from the default.
  assert.deepEqual(
    model.replaceMap(
      {
        ...model.replaceMap(edited, "square"),
        coefficients: { ...edited.coefficients, a: { x: 2e6, y: 0 } },
      },
      "fractional",
    ).coefficients,
    general.coefficients,
  );
  const motion = { mode: "map" as const, from: -1, to: 1 };
  const saved = planarStudy({ ...ordinary, loom: { ...edited, motion } });
  assert.deepEqual(saved.loom, { ...edited, motion });
  const decoded = await readStudyLink(await writeStudyLink("2d", saved));
  assert.deepEqual(planarStudy(decoded.study).loom, { ...edited, motion });
  // The flow parameter and motion endpoints are −1–1; coefficients are
  // required for the general map.
  for (const loom of [
    { ...edited, mapParameter: 1.5 },
    { ...edited, motion: { ...motion, to: 1.5 } },
    { ...edited, coefficients: undefined },
    { ...edited, coefficients: { ...edited.coefficients, d: { x: 1 } } },
  ])
    assert.throws(() => planarStudy({ ...ordinary, loom }), LinkError);
  // An older link with no coefficients field opens exactly as before.
  const legacy = model.replaceMap(square, "mobius");
  assert.equal("coefficients" in legacy, false);
  assert.deepEqual(planarStudy({ ...ordinary, loom: legacy }).loom, legacy);
  assert.equal(model.mapText(general).formula, "w = (az + b)/(cz + d)");
  assert.equal(model.mapText(general).kind, "fractional");
});

test("general Möbius loom presets open their flow at the inverse over the base curve", async () => {
  const model = await import("../web/loom/model");
  const base = planarPreset(0).config;
  for (const [title, kind] of [
    ["Circles whirled between two fixed points", "concentric"],
    ["A grid turned about two fixed points", "grid"],
  ] as const) {
    const index = model.loomPresets.findIndex((p) => p.title === title);
    assert.ok(index >= 0, `${title} is missing`);
    const s = model.presetLoom(index, base);
    assert.equal(s.map, "fractional");
    assert.equal(s.source.kind, kind);
    assert.equal(s.mapParameter, -1);
    assert.deepEqual(s.motion, { mode: "map", from: -1, to: 1 });
    assert.ok(s.coefficients && s.exclusionRadius);
    assert.deepEqual(s.source.curve, base.curve);
    assert.equal(s.parameter, model.memberInterval(s.source, s.selected)[0]);
    assert.deepEqual(planarStudy({ ...planarPreset(0), loom: s }).loom, s);
  }
  // Existing presets are unchanged by the general Möbius entries.
  for (const [i, map] of [
    "square",
    "square",
    "square",
    "mobius",
    "joukowski",
    "power",
    "power",
    "exp",
    "exp",
  ].entries())
    assert.equal(model.presetLoom(i, base).map, map);
});

test("composite loom links carry a whole-number degree, never animate it, and older loom links keep their requests", async () => {
  const model = await import("../web/loom/model");
  const ordinary = planarPreset(0);
  const square = model.defaultLoom(ordinary.config);
  square.views.image = { x: 37, y: -19, zoom: 2 };
  const composite = model.replaceMap(square, "exp-power");
  assert.equal(composite.map, "exp-power");
  assert.equal(composite.degree, 2);
  assert.deepEqual(composite.source, square.source);
  assert.deepEqual(composite.views, square.views);
  // Only the degree joins the request: s = 1 sends nothing, and there is
  // no exclusion or motion.
  assert.deepEqual(model.loomRequest(composite), {
    ...model.loomRequest(square),
    map: "exp-power",
    degree: 2,
  });
  for (const key of ["mapParameter", "exclusionRadius", "motion"])
    assert.equal(key in composite, false, key);
  for (const degree of [2, 6]) {
    const study = { ...composite, degree };
    const saved = planarStudy({ ...ordinary, loom: study });
    assert.deepEqual(saved.loom, study);
    const decoded = await readStudyLink(await writeStudyLink("2d", saved));
    assert.deepEqual(planarStudy(decoded.study).loom, study);
  }
  for (const degree of [undefined, 1, 7, 2.5, "3"]) {
    const { degree: _d, ...rest } = composite;
    const loom = degree === undefined ? rest : { ...rest, degree };
    assert.throws(
      () => planarStudy({ ...ordinary, loom }),
      (e: unknown) =>
        e instanceof LinkError && /degree/.test(String((e as any).field ?? e)),
      `degree ${String(degree)}`,
    );
  }
  // The degree is never animated: map motion runs over s, 0–1.
  assert.throws(
    () =>
      planarStudy({
        ...ordinary,
        loom: { ...composite, motion: { mode: "map", from: 2, to: 6 } },
      }),
    LinkError,
  );
  // The degree is shared with the power map in both directions.
  assert.equal(
    model.replaceMap(model.replaceMap(square, "power"), "exp-power").degree,
    3,
  );
  assert.equal(
    model.replaceMap({ ...composite, degree: 5 }, "power").degree,
    5,
  );
  // Rational settings retained from another map survive a visit.
  const fold = model.replaceMap(square, "joukowski");
  const through = model.replaceMap(
    model.replaceMap(fold, "exp-power"),
    "joukowski",
  );
  assert.equal(through.exclusionRadius, fold.exclusionRadius);
  // Words fill the degree into both stages' formula.
  const quintic = { ...composite, degree: 5 };
  assert.equal(model.mapText(quintic).formula, "w = exp(z⁵)");
  assert.equal(model.mapText(quintic).imageHeading, "Image plane · exp(z⁵)");
  assert.equal(model.mapText(quintic).kind, "exp-power-5");
});

test("composite loom map motion grows the power into exp(zⁿ) in its own field, and older composite links keep the composite", async () => {
  const model = await import("../web/loom/model");
  const ordinary = planarPreset(0);
  const square = model.defaultLoom(ordinary.config);
  const composite = model.replaceMap(square, "exp-power");
  // The composite is s = 1 of its family, with no field written for it, so
  // its requests and links are as before.
  assert.equal(model.maps["exp-power"].parameterized, true);
  assert.deepEqual(model.maps["exp-power"].range, [0, 1]);
  assert.equal(model.mapParameterOf(composite), 1);
  assert.equal("wrap" in composite, false);
  assert.equal("wrap" in model.loomRequest(composite), false);
  // A link made before the family existed can carry another map's retained
  // parameter, which the composite ignored; it still opens on the composite.
  const fold = model.replaceMap(square, "joukowski");
  const older = { ...fold, map: "exp-power" as const, degree: 3 };
  const opened = planarStudy({ ...ordinary, loom: older }).loom!;
  assert.equal(opened.mapParameter, fold.mapParameter);
  assert.equal(model.mapParameterOf(opened), 1);
  assert.equal("wrap" in model.loomRequest(opened), false);
  // A frame or an edited parameter writes s in its own field, never in the
  // retained rational parameter.
  const half = model.withMapParameter(opened, 0.5);
  assert.equal(half.wrap, 0.5);
  assert.equal(half.mapParameter, fold.mapParameter);
  assert.equal(model.loomRequest(half).wrap, 0.5);
  const motion = {
    ...composite,
    degree: 5,
    motion: { mode: "map" as const, from: 0, to: 1 },
  };
  assert.equal(model.loomFrame(motion, 0).wrap, 0);
  assert.equal(model.loomFrame(motion, 1).wrap, 1);
  assert.equal(model.loomFrame(motion, 0.3).wrap, 0.3);
  assert.equal("mapParameter" in model.loomFrame(motion, 0.3), false);
  for (const study of [half, { ...motion, wrap: 0 }]) {
    const saved = planarStudy({ ...ordinary, loom: study });
    assert.deepEqual(saved.loom, study);
    const decoded = await readStudyLink(await writeStudyLink("2d", saved));
    assert.deepEqual(planarStudy(decoded.study).loom, study);
  }
  for (const [loom, field] of [
    [{ ...composite, wrap: 1.5 }, "loom.wrap"],
    [{ ...composite, wrap: -0.1 }, "loom.wrap"],
    [{ ...motion, motion: { mode: "map", from: -0.5, to: 1 } }, "loom.motion"],
    [{ ...motion, motion: { mode: "map", from: 0, to: 2 } }, "loom.motion"],
  ] as const)
    assert.throws(
      () => planarStudy({ ...ordinary, loom }),
      (e: unknown) => e instanceof LinkError && e.field === field,
      field,
    );
  // Other maps keep but never send s; the rational maps' parameter is their
  // own, and a motion from the composite does not carry over.
  const power = model.replaceMap({ ...half, motion: motion.motion }, "power");
  assert.equal("wrap" in model.loomRequest(power), false);
  assert.equal("motion" in power, false);
  assert.equal(model.mapParameterOf(fold), fold.mapParameter);
  assert.equal(model.withMapParameter(fold, 0.2).mapParameter, 0.2);
  assert.equal("wrap" in model.withMapParameter(fold, 0.2), false);
  // Returning to the composite starts again from the composite.
  assert.equal(model.mapParameterOf(model.replaceMap(power, "exp-power")), 1);
});

test("composite map-motion presets open on the power at s = 0 and grow into the composite", async () => {
  const model = await import("../web/loom/model");
  const base = planarPreset(0).config;
  for (const [title, degree, kind, members, selected, fixed] of [
    ["A quintic rosette grown into a shell", 5, "rosette", 24, 0, true],
    ["A squared grid grown into a web", 2, "grid", 34, 16, false],
  ] as const) {
    const index = model.loomPresets.findIndex((p) => p.title === title);
    assert.ok(index >= 0, `${title} is missing`);
    const s = model.presetLoom(index, base);
    assert.equal(s.map, "exp-power");
    assert.equal(s.degree, degree);
    assert.equal(s.source.kind, kind);
    assert.equal(model.memberCount(s.source), members);
    assert.equal(s.selected, selected);
    assert.equal(s.parameter, model.memberInterval(s.source, selected)[0]);
    // It opens where its motion starts, on the power map, and ends on the
    // composite; no rational setting rides along.
    assert.deepEqual(s.motion, { mode: "map", from: 0, to: 1 });
    assert.equal(s.wrap, 0);
    assert.equal(model.mapParameterOf(s), 0);
    assert.equal(model.loomFrame(s, 0).wrap, 0);
    assert.equal(model.loomFrame(s, 1).wrap, 1);
    for (const key of ["mapParameter", "exclusionRadius", "coefficients"])
      assert.equal(key in s, false, key);
    // A fixed reference framing, or the fit of its opening frame, which
    // the loom then keeps through the motion.
    assert.equal("framing" in s, fixed);
    assert.deepEqual(s.source.curve, base.curve);
    assert.deepEqual(planarStudy({ ...planarPreset(0), loom: s }).loom, s);
  }
  // The static composite presets keep their definitions.
  for (const title of [
    "A quintic rosette wrapped into a shell",
    "A squared grid wrapped into a web",
  ]) {
    const s = model.presetLoom(
      model.loomPresets.findIndex((p) => p.title === title),
      base,
    );
    for (const key of ["wrap", "motion", "framing"])
      assert.equal(key in s, false, `${title}: ${key}`);
  }
});

test("exponential loom map motion grows the identity into eᶻ in its own field, and older exponential links keep eᶻ", async () => {
  const model = await import("../web/loom/model");
  const ordinary = planarPreset(0);
  const square = model.defaultLoom(ordinary.config);
  square.views.image = { x: 37, y: -19, zoom: 2 };
  const exp = model.replaceMap(square, "exp");
  // The exponential is s = 1 of its family, with no field written for it,
  // so its requests and links are as before: no exclusion, no motion.
  assert.equal(model.maps.exp.parameterized, true);
  assert.equal(model.maps.exp.parameterKey, "wrap");
  assert.equal(model.maps.exp.exclusion, false);
  assert.deepEqual(model.maps.exp.range, [0, 1]);
  assert.equal(model.maps.exp.motionFrom, 0);
  assert.equal(model.mapParameterOf(exp), 1);
  assert.deepEqual(exp.source, square.source);
  assert.deepEqual(exp.views, square.views);
  assert.deepEqual(model.loomRequest(exp), {
    ...model.loomRequest(square),
    map: "exp",
  });
  for (const key of ["wrap", "mapParameter", "exclusionRadius", "motion"])
    assert.equal(key in exp, false, key);
  // A link made before the family existed can carry another map's retained
  // parameter and exclusion, which the exponential ignored; it still opens
  // on eᶻ.
  const fold = model.replaceMap(square, "joukowski");
  const older = { ...fold, map: "exp" as const };
  const opened = planarStudy({ ...ordinary, loom: older }).loom!;
  assert.equal(opened.mapParameter, fold.mapParameter);
  assert.equal(model.mapParameterOf(opened), 1);
  assert.equal("wrap" in model.loomRequest(opened), false);
  assert.equal(model.mapText(opened).formula, "w = eᶻ");
  // A frame or an edited parameter writes s in its own field, never in the
  // retained rational parameter, and names the frame's own map.
  const half = model.withMapParameter(opened, 0.5);
  assert.equal(half.wrap, 0.5);
  assert.equal(half.mapParameter, fold.mapParameter);
  assert.equal(model.loomRequest(half).wrap, 0.5);
  assert.equal(model.mapText(half).formula, "w = s + (exp(sz) − 1)/s");
  assert.equal(model.mapText(half).imageHeading, "Image plane · w");
  assert.equal(model.mapText(half).kind, "exp");
  const motion = {
    ...exp,
    motion: { mode: "map" as const, from: 0, to: 1 },
  };
  assert.equal(model.mapText(motion).formula, "w = s + (exp(sz) − 1)/s");
  assert.equal(model.loomFrame(motion, 0).wrap, 0);
  assert.equal(model.loomFrame(motion, 1).wrap, 1);
  assert.equal(model.loomFrame(motion, 0.3).wrap, 0.3);
  assert.equal("mapParameter" in model.loomFrame(motion, 0.3), false);
  for (const study of [half, { ...motion, wrap: 0 }]) {
    const saved = planarStudy({ ...ordinary, loom: study });
    assert.deepEqual(saved.loom, study);
    const decoded = await readStudyLink(await writeStudyLink("2d", saved));
    assert.deepEqual(planarStudy(decoded.study).loom, study);
  }
  for (const [loom, field] of [
    [{ ...exp, wrap: 1.5 }, "loom.wrap"],
    [{ ...exp, wrap: -0.1 }, "loom.wrap"],
    [{ ...motion, motion: { mode: "map", from: -0.5, to: 1 } }, "loom.motion"],
    [{ ...motion, motion: { mode: "map", from: 0, to: 2 } }, "loom.motion"],
  ] as const)
    assert.throws(
      () => planarStudy({ ...ordinary, loom }),
      (e: unknown) => e instanceof LinkError && e.field === field,
      field,
    );
  // Leaving and returning starts again from eᶻ; rational settings retained
  // from another map survive a visit, and a motion does not carry over.
  const away = model.replaceMap({ ...half, motion: motion.motion }, "square");
  assert.equal("wrap" in model.loomRequest(away), false);
  assert.equal("motion" in away, false);
  assert.equal(model.mapParameterOf(model.replaceMap(away, "exp")), 1);
  const through = model.replaceMap(model.replaceMap(fold, "exp"), "joukowski");
  assert.equal(through.exclusionRadius, fold.exclusionRadius);
  assert.equal(through.mapParameter, fold.mapParameter);
  // The composite's s is its own: switching between the two starts each
  // again at s = 1.
  const composite = model.replaceMap(half, "exp-power");
  assert.equal(model.mapParameterOf(composite), 1);
  assert.equal(model.mapParameterOf(model.replaceMap(composite, "exp")), 1);
});

test("exponential map-motion preset opens on the identity at s = 0 and curls a strip into rings", async () => {
  const model = await import("../web/loom/model");
  const base = planarPreset(0).config;
  const index = model.loomPresets.findIndex(
    (p) => p.title === "A strip curled into rings",
  );
  assert.ok(index >= 0, "the preset is missing");
  const s = model.presetLoom(index, base);
  assert.equal(s.map, "exp");
  assert.equal(s.source.kind, "grid");
  // A strip one period tall, selecting the line Re z = 0.
  assert.equal(s.source.yMax - s.source.yMin, 2 * Math.PI);
  assert.equal(model.memberCount(s.source), 40);
  assert.equal(s.selected, 10);
  assert.equal(s.source.xMin + ((s.source.xMax - s.source.xMin) * 10) / 14, 0);
  assert.equal(s.parameter, model.memberInterval(s.source, s.selected)[0]);
  // One fixed framing in both panes, so the identity's image is its source.
  assert.deepEqual(s.framing?.source, s.framing?.image);
  // It opens where its motion starts, on the identity, and ends on eᶻ.
  assert.deepEqual(s.motion, { mode: "map", from: 0, to: 1 });
  assert.equal(s.wrap, 0);
  assert.equal(model.mapParameterOf(s), 0);
  assert.equal(model.loomFrame(s, 0).wrap, 0);
  assert.equal(model.loomFrame(s, 1).wrap, 1);
  for (const key of ["degree", "mapParameter", "exclusionRadius"])
    assert.equal(key in s, false, key);
  assert.deepEqual(s.source.curve, base.curve);
  assert.deepEqual(planarStudy({ ...planarPreset(0), loom: s }).loom, s);
  // The static exponential presets keep their definitions.
  for (const title of [
    "A strip wrapped into rings",
    "Circles curled into a nautilus",
  ]) {
    const p = model.presetLoom(
      model.loomPresets.findIndex((q) => q.title === title),
      base,
    );
    for (const key of ["wrap", "motion", "framing"])
      assert.equal(key in p, false, `${title}: ${key}`);
  }
});

test("power loom map motion folds the identity into zⁿ in its own field, and older power and squaring links keep their maps", async () => {
  const model = await import("../web/loom/model");
  const ordinary = planarPreset(0);
  const square = model.defaultLoom(ordinary.config);
  square.views.image = { x: 37, y: -19, zoom: 2 };
  const power = model.replaceMap(square, "power");
  // The power is s = 1 of its family, with no field written for it, so its
  // requests and links are as before: no exclusion, no motion.
  assert.equal(model.maps.power.parameterized, true);
  assert.equal(model.maps.power.parameterKey, "fold");
  assert.equal(model.maps.power.exclusion, false);
  assert.deepEqual(model.maps.power.range, [0, 1]);
  assert.equal(model.maps.power.motionFrom, 0);
  assert.equal(model.mapParameterOf(power), 1);
  assert.deepEqual(power.source, square.source);
  assert.deepEqual(power.views, square.views);
  assert.deepEqual(model.loomRequest(power), {
    ...model.loomRequest(square),
    map: "power",
    degree: 3,
  });
  for (const key of ["fold", "wrap", "mapParameter", "exclusionRadius"])
    assert.equal(key in power, false, key);
  // Squaring is unchanged: no parameter, no family, the same request.
  assert.equal(model.maps.square.parameterized, false);
  assert.equal("family" in model.maps.square, false);
  assert.deepEqual(model.loomRequest({ ...square, fold: 0.5 }), {
    map: "square",
    source: square.source,
    samples: square.samples,
    tolerance: square.tolerance,
    selected: square.selected,
    parameter: square.parameter,
  });
  // A link made before the family existed can carry another map's retained
  // parameter and exclusion, which the power ignored; it still opens on zⁿ.
  const lens = model.replaceMap(square, "joukowski");
  const older = { ...lens, map: "power" as const, degree: 4 };
  const opened = planarStudy({ ...ordinary, loom: older }).loom!;
  assert.equal(opened.mapParameter, lens.mapParameter);
  assert.equal(model.mapParameterOf(opened), 1);
  assert.equal("fold" in model.loomRequest(opened), false);
  assert.equal(model.mapText(opened).formula, "w = z⁴");
  // So does a squaring link carrying a stray fold, which squaring ignores.
  const stray = planarStudy({
    ...ordinary,
    loom: { ...square, fold: 0.25 },
  }).loom!;
  assert.equal("fold" in model.loomRequest(stray), false);
  assert.equal(model.mapText(stray).formula, "w = z²");
  // A frame or an edited parameter writes s in its own field, never in the
  // retained rational parameter or the exponentials' s, and names the
  // frame's own map with its degree.
  const half = model.withMapParameter(opened, 0.5);
  assert.equal(half.fold, 0.5);
  assert.equal(half.mapParameter, lens.mapParameter);
  assert.equal("wrap" in half, false);
  assert.equal(model.loomRequest(half).fold, 0.5);
  assert.equal(model.mapText(half).formula, "w = (1 − s)z + s·z⁴");
  assert.equal(model.mapText(half).imageHeading, "Image plane · w");
  assert.equal(model.mapText(half).kind, "power-4");
  const motion = {
    ...power,
    motion: { mode: "map" as const, from: 0, to: 1 },
  };
  assert.equal(model.mapText(motion).formula, "w = (1 − s)z + s·z³");
  assert.equal(model.loomFrame(motion, 0).fold, 0);
  assert.equal(model.loomFrame(motion, 1).fold, 1);
  assert.equal(model.loomFrame(motion, 0.3).fold, 0.3);
  assert.equal("mapParameter" in model.loomFrame(motion, 0.3), false);
  assert.equal("wrap" in model.loomFrame(motion, 0.3), false);
  for (const study of [half, { ...motion, fold: 0 }]) {
    const saved = planarStudy({ ...ordinary, loom: study });
    assert.deepEqual(saved.loom, study);
    const decoded = await readStudyLink(await writeStudyLink("2d", saved));
    assert.deepEqual(planarStudy(decoded.study).loom, study);
  }
  for (const [loom, field] of [
    [{ ...power, fold: 1.5 }, "loom.fold"],
    [{ ...power, fold: -0.1 }, "loom.fold"],
    [{ ...motion, motion: { mode: "map", from: -0.5, to: 1 } }, "loom.motion"],
    [{ ...motion, motion: { mode: "map", from: 0, to: 2 } }, "loom.motion"],
  ] as const)
    assert.throws(
      () => planarStudy({ ...ordinary, loom }),
      (e: unknown) => e instanceof LinkError && e.field === field,
      field,
    );
  // Leaving and returning starts again from the power, keeping its degree;
  // a motion does not carry over, and the composite's s is its own.
  const away = model.replaceMap({ ...half, motion: motion.motion }, "square");
  assert.equal("fold" in away, false);
  assert.equal("motion" in away, false);
  const back = model.replaceMap(away, "power");
  assert.equal(model.mapParameterOf(back), 1);
  assert.equal(back.degree, 4);
  const composite = model.replaceMap(half, "exp-power");
  assert.equal("fold" in composite, false);
  assert.equal(model.mapParameterOf(composite), 1);
  assert.equal(model.mapParameterOf(model.replaceMap(composite, "power")), 1);
  // A degree change keeps the frame.
  assert.equal(model.mapParameterOf({ ...half, degree: 6 }), 0.5);
});

test("power map-motion preset opens on the identity at s = 0 and folds circles into a flower", async () => {
  const model = await import("../web/loom/model");
  const base = planarPreset(0).config;
  const index = model.loomPresets.findIndex(
    (p) => p.title === "Circles folded into a flower",
  );
  assert.ok(index >= 0, "the preset is missing");
  const s = model.presetLoom(index, base);
  assert.equal(s.map, "power");
  assert.equal(s.degree, 6);
  assert.equal(s.source.kind, "concentric");
  assert.equal(model.memberCount(s.source), 20);
  // The unit circle's image stays within the unit disk at every s, so one
  // fixed framing in both panes holds the whole motion.
  assert.equal(s.source.radius, 1);
  assert.deepEqual(s.framing?.source, s.framing?.image);
  assert.equal(s.selected, 15);
  assert.equal(s.parameter, model.memberInterval(s.source, s.selected)[0]);
  // It opens where its motion starts, on the identity, and ends on z⁶.
  assert.deepEqual(s.motion, { mode: "map", from: 0, to: 1 });
  assert.equal(s.fold, 0);
  assert.equal(model.mapParameterOf(s), 0);
  assert.equal(model.loomFrame(s, 0).fold, 0);
  assert.equal(model.loomFrame(s, 1).fold, 1);
  for (const key of ["wrap", "mapParameter", "exclusionRadius"])
    assert.equal(key in s, false, key);
  assert.deepEqual(s.source.curve, base.curve);
  assert.deepEqual(planarStudy({ ...planarPreset(0), loom: s }).loom, s);
  // The static power presets keep their definitions.
  for (const title of [
    "A quintic rosette",
    "A grid cubed into a star",
    "A star's offset raised to the fourth power",
  ]) {
    const p = model.presetLoom(
      model.loomPresets.findIndex((q) => q.title === title),
      base,
    );
    for (const key of ["fold", "motion", "framing"])
      assert.equal(key in p, false, `${title}: ${key}`);
  }
});

test("composite loom presets open a shell and a web over the base curve", async () => {
  const model = await import("../web/loom/model");
  const base = planarPreset(0).config;
  for (const [title, degree, kind, members] of [
    ["A quintic rosette wrapped into a shell", 5, "rosette", 24],
    ["A squared grid wrapped into a web", 2, "grid", 34],
  ] as const) {
    const index = model.loomPresets.findIndex((p) => p.title === title);
    assert.ok(index >= 0, `${title} is missing`);
    const s = model.presetLoom(index, base);
    assert.equal(s.map, "exp-power");
    assert.equal(s.degree, degree);
    assert.equal(s.source.kind, kind);
    assert.equal(model.memberCount(s.source), members);
    for (const key of ["mapParameter", "motion", "framing"])
      assert.equal(key in s, false, key);
    assert.deepEqual(s.source.curve, base.curve);
    assert.equal(s.parameter, model.memberInterval(s.source, s.selected)[0]);
    assert.deepEqual(planarStudy({ ...planarPreset(0), loom: s }).loom, s);
  }
  // Existing presets are unchanged by the composite entries.
  for (const [i, map] of [
    "square",
    "square",
    "square",
    "mobius",
    "joukowski",
    "power",
    "power",
    "exp",
    "exp",
    "fractional",
    "power",
    "square",
    "joukowski",
    "fractional",
  ].entries())
    assert.equal(model.presetLoom(i, base).map, map);
});

test("continuous generator and separate contour engraving targets round-trip without enabling native families", async () => {
  const { familyDefaults } = await import("../web/planar-family");
  const { presetStudy } = await import("../web/planar-link");
  for (const [format, targets] of [
    ["roulette", ["rollArm", "rollPhase", "rollRadius", "rollFixed"]],
    ["lissajous", ["lissajousA", "lissajousB", "lissajousPhase"]],
    ["implicit", ["contourLevel"]],
  ] as const) {
    const s = presetStudy(0);
    s.config.curve.format = format;
    s.config.curve.implicit.family.enabled = false;
    for (const target of targets) {
      s.family = {
        ...familyDefaults(s.config, target),
        enabled: true,
        count: 3,
        selected: 1,
      };
      const decoded = await readStudyLink(await writeStudyLink("2d", s));
      expect(planarStudy(decoded.study).family).toEqual(s.family);
      expect((decoded.study as any).config.curve.implicit.family.enabled).toBe(
        false,
      );
    }
    if (format === "implicit") {
      s.config.curve.implicit.family.enabled = true;
      expect(() => planarStudy(s)).toThrow(/family.target.*supported/);
    }
  }
});

test("spatial phrases conform tracks, reveal, layer events and key views; older links have none", async () => {
  const { defaultSpatialPhrase } = await import("../web/spatial/phrase");
  const i = spatialPresets.findIndex(
    (p) => p.name === "Threads finding their way around a torus",
  );
  const study = spatialPreset(i);
  // Links made before phrases have no phrase and write none.
  expect(study.animation).not.toHaveProperty("phrase");
  expect(spatialStudy(structuredClone(study)).animation).not.toHaveProperty(
    "phrase",
  );
  const phrase = defaultSpatialPhrase(study.config);
  phrase.also = ["geodesicSpread"];
  phrase.phases[1].keys = { geodesicSpread: "pi" };
  phrase.phases[1].layers = { surface: false, threads: true };
  phrase.phases[2].view = {
    yaw: -2,
    pitch: 1.2,
    zoom: 1.5,
    panX: 0.1,
    panY: 0,
    turns: -1,
  };
  phrase.phases[3].view = "entry";
  phrase.phases[3].reveal = 0.25;
  study.animation = { ...study.animation, mode: "phrase", phrase };
  const conformed = spatialStudy(structuredClone(study));
  expect(conformed.animation.phrase).toEqual(phrase);
  const read = await readStudyLink(await writeStudyLink("3d", study));
  expect(spatialStudy(read.study)).toEqual(conformed);
  const bad = (change: (p: any) => void) => {
    const s = structuredClone(study) as any;
    change(s.animation.phrase);
    return () => spatialStudy(s);
  };
  expect(bad((p) => (p.target = "geodesicCount"))).toThrow(
    /animation\.phrase\.target/,
  );
  expect(bad((p) => (p.also = [p.target]))).toThrow(/distinct/);
  expect(bad((p) => (p.also = ["a", "b", "c"]))).toThrow(
    /animation\.phrase\.also/,
  );
  expect(bad((p) => (p.opening = 2))).toThrow(/animation\.phrase\.opening/);
  expect(bad((p) => (p.phases[0].reveal = -1))).toThrow(
    /animation\.phrase\.phases\[0\]\.reveal/,
  );
  expect(bad((p) => (p.phases[1].layers = { nope: true }))).toThrow(/nope/);
  expect(bad((p) => (p.phases[1].layers = { surface: 1 }))).toThrow(
    /animation\.phrase\.phases\[1\]\.layers\.surface/,
  );
  expect(bad((p) => (p.phases[2].view.pitch = 2))).toThrow(
    /animation\.phrase\.phases\[2\]\.view\.pitch/,
  );
  expect(bad((p) => (p.phases[2].view.zoom = 2000))).toThrow(
    /animation\.phrase\.phases\[2\]\.view\.zoom/,
  );
  expect(bad((p) => (p.phases[2].view.turns = 0.5))).toThrow(
    /animation\.phrase\.phases\[2\]\.view\.turns must be a whole number/,
  );
  expect(bad((p) => (p.phases[2].view = "opening"))).toThrow(
    /animation\.phrase\.phases\[2\]\.view/,
  );
  expect(bad((p) => (p.phases[2].surprise = true))).toThrow(/known field/);
  expect(bad((p) => (p.phases[0].keys = { geodesicLength: "3" }))).toThrow(
    /not one of the phrase's further parameters/,
  );
  expect(bad((p) => (p.phases[0].key = ""))).toThrow(/Phase 1 key/);
  expect(bad((p) => p.phases.push(...Array(12).fill(p.phases[0])))).toThrow(
    /12/,
  );
  const missing = structuredClone(study) as any;
  delete missing.animation.phrase;
  expect(() => spatialStudy(missing)).toThrow(/phrase/);
  // A phrase loops; drawing alone does not.
  const looped = structuredClone(study) as any;
  looped.animation.repeat = "loop";
  expect(spatialStudy(looped).animation.repeat).toBe("loop");
});

test("disk mixture links retain their sampled position and reject conflicting or invalid fields", async () => {
  const find = (title: string) =>
    planarPreset(presets.findIndex((p) => p.title === title));
  const source = find("Two rhythms in a round drum");
  const mix = source.config.curve.implicit.diskMix!;
  mix.position = 3.25;
  mix.first = -0.6;
  expect(planarStudy(source)).toEqual(source);
  expect((await readStudyLink(envelope("2d", source))).study).toEqual(source);
  const old = find("A drum's rose");
  expect(planarStudy(old).config.curve.implicit).toEqual(
    old.config.curve.implicit,
  );

  const conflict = structuredClone(source);
  conflict.config.curve.implicit.disk = old.config.curve.implicit.disk;
  await refused(() => planarStudy(conflict), "config.curve.implicit.diskMix");
  mix.motion = "sweep";
  await refused(
    () => planarStudy(source),
    "config.curve.implicit.diskMix.position",
  );
});

test("rectangle links keep the aspect track and reject incompatible fields", async () => {
  const source = planarPreset(
    presets.findIndex((p) => p.title === "A lattice stretches"),
  );
  expect((await readStudyLink(envelope("2d", source))).study).toEqual(source);
  expect(source.animation.tracks).toEqual([
    { target: "rectangleAspect", from: "2", to: "1/2" },
  ]);
  const conflict = structuredClone(source);
  conflict.config.curve.implicit.disk = { order: 2, ring: 3, radius: 1 };
  await refused(() => planarStudy(conflict), "config.curve.implicit.rectangle");
  source.config.curve.implicit.rectangle!.aspect = 0.49;
  await refused(
    () => planarStudy(source),
    "config.curve.implicit.rectangle.aspect",
  );
  const old = planarPreset(
    presets.findIndex((p) => p.title === "A lattice changing its mind"),
  );
  expect(planarStudy(old)).toEqual(old);
});

test("a lace's plaque settings conform, older lace links open without them, and future, damaged or oversized settings are refused by their field", async () => {
  const { presetLace } = await import("../web/lace/model");
  const { defaultPhysical } = await import("../web/lace/physical");
  const { defaultProfiles, profileValues } =
    await import("../web/print-settings");
  const ordinary = planarPreset(0);
  const lace = presetLace(1);
  // Absent in older lace links, which open the lace without a workshop.
  assert.equal("physical" in planarStudy({ ...ordinary, lace }).lace!, false);
  const physical = {
    ...defaultPhysical("both"),
    open: true,
    treatment: "recessed",
    diameter: 100,
    rim: "crop",
    clip: 0.7,
    faceDown: true,
    simplify: true,
    grid: 0.25,
    profile: { ...profileValues(defaultProfiles[1]), gap: 1.2 },
    // Absent in older links and for no eye (#764).
    eye: { style: "tab", opening: 4, turn: -30, root: 6, band: 9 },
  } as const;
  for (const p of [
    physical,
    defaultPhysical("motif"),
    // A profile no build names travels by its values alone.
    {
      ...physical,
      profile: { ...physical.profile, id: "my-printer", name: "My printer" },
    },
  ]) {
    const saved = planarStudy({ ...ordinary, lace: { ...lace, physical: p } });
    assert.deepEqual(saved.lace!.physical, p);
    const decoded = await readStudyLink(await writeStudyLink("2d", saved));
    assert.deepEqual(planarStudy(decoded.study).lace!.physical, p);
  }
  // Citations stay with the build's defaults: a link carries values only.
  assert.equal("sources" in physical.profile, false);
  for (const [patch, field] of [
    [{ version: 2 }, "lace.physical.version"],
    [{ version: 0 }, "lace.physical.version"],
    [
      { profile: { ...physical.profile, version: 2 } },
      "lace.physical.profile.version",
    ],
    [{ diameter: 400 }, "lace.physical.diameter"],
    [{ diameter: null }, "lace.physical.diameter"],
    [{ diameter: "100" }, "lace.physical.diameter"],
    [{ treatment: "embossed" }, "lace.physical.treatment"],
    [{ rim: "fade" }, "lace.physical.rim"],
    [{ lines: "all" }, "lace.physical.lines"],
    [{ clip: 1.5 }, "lace.physical.clip"],
    [{ grid: 0.01 }, "lace.physical.grid"],
    [{ open: "yes" }, "lace.physical.open"],
    [{ prepared: true }, "lace.physical.prepared"],
    [
      { profile: { ...physical.profile, envelope: [250, 210] } },
      "lace.physical.profile.envelope",
    ],
    [
      { profile: { ...physical.profile, sources: [] } },
      "lace.physical.profile.sources",
    ],
    [
      { profile: { ...physical.profile, name: "x".repeat(121) } },
      "lace.physical.profile.name",
    ],
    [
      { profile: { ...physical.profile, id: "x".repeat(65) } },
      "lace.physical.profile.id",
    ],
    [
      { profile: { ...physical.profile, nozzle: 6 } },
      "lace.physical.profile.nozzle",
    ],
    [{ profile: "bambu-x1c-0.4" }, "lace.physical.profile"],
    [{ eye: { style: "hook", opening: 4 } }, "lace.physical.eye.style"],
    [{ eye: { style: "tab", opening: 301 } }, "lace.physical.eye.opening"],
    [{ eye: { style: "tab" } }, "lace.physical.eye.opening"],
    [
      { eye: { style: "tab", opening: 4, material: -1 } },
      "lace.physical.eye.material",
    ],
    [
      { eye: { style: "tab", opening: 4, turn: "up" } },
      "lace.physical.eye.turn",
    ],
    [
      { eye: { style: "tab", opening: 4, hook: true } },
      "lace.physical.eye.hook",
    ],
  ] as const) {
    let error: unknown;
    try {
      planarStudy({
        ...ordinary,
        lace: { ...lace, physical: { ...physical, ...patch } },
      });
    } catch (e) {
      error = e;
    }
    assert.ok(error instanceof LinkError, JSON.stringify(patch));
    assert.equal(error.field, field, JSON.stringify(patch));
  }
  // A newer version says what to do.
  assert.throws(
    () =>
      planarStudy({
        ...ordinary,
        lace: { ...lace, physical: { ...physical, version: 2 } },
      }),
    /newer than this version of Tangent Garden reads \(1\)/,
  );
});

test("three-body links carry Make physical's print, open or closed, and older links open without it", async () => {
  const { presetThreeBody } = await import("../web/threebody/model");
  const { presetSpace } = await import("../web/threebody/space-model");
  const { threeBodyConfigurations } =
    await import("../web/threebody/configurations");
  const { spaceConfigurations } =
    await import("../web/threebody/space-configurations");
  const { defaultHistoryPhysical } = await import("../web/threebody/print");
  const braid = {
    ...defaultHistoryPhysical(
      threeBodyConfigurations["figure-eight"].print,
      2,
      100,
    ),
    open: true,
  };
  const orbit = defaultHistoryPhysical(
    spaceConfigurations["twisted-eight"].print,
    3,
    100,
  );
  assert.deepEqual(braid.history, { start: 0, end: 10.96, lift: 0.4 });
  assert.deepEqual(orbit.history, { start: 60, end: 71 });
  assert.deepEqual(orbit.omit, ["body/2", "body/3"]);
  // Held within a history that stops sooner; a start past it opens at 0.
  assert.deepEqual(
    defaultHistoryPhysical(spaceConfigurations["twisted-eight"].print, 3, 50)
      .history,
    { start: 0, end: 50 },
  );
  const planar = { ...presetThreeBody(0), physical: braid };
  const saved = planarStudy({ ...planarPreset(0), threeBody: planar });
  assert.deepEqual(saved.threeBody, planar);
  const decoded = await readStudyLink(await writeStudyLink("2d", saved));
  assert.deepEqual(planarStudy(decoded.study).threeBody, planar);
  const space = { ...presetSpace(1), physical: orbit };
  const kept = spatialStudy({ ...spatialPreset(0), threeBody: space });
  assert.deepEqual(kept.threeBody, space);
  const read = await readStudyLink(await writeStudyLink("3d", kept));
  assert.deepEqual(spatialStudy(read.study).threeBody, space);
  // A braid printed separately keeps its fit, glue well and strands
  // printed together; a print without it, as every older link, prints the
  // braid joined.
  assert.equal("separate" in braid, false);
  for (const separate of [
    { fit: 0, end: 0 },
    { fit: 0.5, end: 1 },
    { fit: 0.15, end: 0.2, together: ["body/1", "body/2"] },
  ]) {
    const apart = { ...presetThreeBody(3), physical: { ...braid, separate } };
    const study = planarStudy({ ...planarPreset(0), threeBody: apart });
    assert.deepEqual(study.threeBody, apart);
    const back = await readStudyLink(await writeStudyLink("2d", study));
    assert.deepEqual(planarStudy(back.study).threeBody, apart);
  }
  // Absent: an older link's three bodies open without a print.
  assert.equal(
    "physical" in
      planarStudy({ ...planarPreset(0), threeBody: presetThreeBody(0) })
        .threeBody!,
    false,
  );
  for (const [patch, field] of [
    [
      { history: { start: -1, end: 5, lift: 1 } },
      "threeBody.physical.history.start",
    ],
    [
      { history: { start: 0, end: 10000.5, lift: 1 } },
      "threeBody.physical.history.end",
    ],
    [
      { history: { start: 0, end: 5, lift: 101 } },
      "threeBody.physical.history.lift",
    ],
    [
      { history: { start: 0, end: 5, step: 1 } },
      "threeBody.physical.history.step",
    ],
    [{ history: undefined }, "threeBody.physical.history"],
    [{ size: 5 }, "threeBody.physical.size"],
    [{ omit: "body/2" }, "threeBody.physical.omit"],
    [{ separate: { fit: 0.6, end: 0.2 } }, "threeBody.physical.separate.fit"],
    [{ separate: { fit: 0.1, end: 1.5 } }, "threeBody.physical.separate.end"],
    [{ separate: { fit: 0.1 } }, "threeBody.physical.separate.end"],
    [
      { separate: { fit: 0.1, end: 0.2, together: "body/1" } },
      "threeBody.physical.separate.together",
    ],
    [
      { separate: { fit: 0.1, end: 0.2, tilt: 1 } },
      "threeBody.physical.separate.tilt",
    ],
  ] as const)
    assert.throws(
      () =>
        planarStudy({
          ...planarPreset(0),
          threeBody: {
            ...presetThreeBody(0),
            physical: { ...braid, ...patch },
          },
        }),
      (e: Error) => e instanceof LinkError && e.field === field,
      field,
    );
});

// Make physical for a surface or level set (web/surfaces/model.ts): its
// settings travel in a 3D link as surfacePhysical, open or closed; the
// catalog's presets carry theirs; older links have none.
test("3D links carry a surface's print settings, open or closed; presets carry the catalog's; older and damaged links are refused by their field", async () => {
  const { defaultSurfacePhysical, studySurface } =
    await import("../web/surfaces/model");
  const { defaultProfiles, profileValues } =
    await import("../web/print-settings");
  const surfaceIndex = spatialPresets.findIndex(
    (p) => p.config.format === "surface",
  );
  const study = spatialPreset(surfaceIndex);
  // Older links, and every study that never opened the workshop, carry none.
  assert.equal("surfacePhysical" in spatialStudy(study), false);
  const source = studySurface(study.config)!;
  const settings = {
    ...defaultSurfacePhysical(source),
    open: true,
    side: "outward",
    thickness: 1.6,
    size: 2 * 45,
    orientation: "auto",
    base: { kind: "ring", thickness: 3, sink: 1, margin: 6 },
    profile: { ...profileValues(defaultProfiles[1]), gap: 1.2 },
  } as const;
  const level = {
    ...defaultSurfacePhysical({
      kind: "implicit",
      implicit: {
        f: "x^2+y^2+z^2",
        a: 1,
        level: 1,
        box: {
          xMin: -2,
          xMax: 2,
          yMin: -2,
          yMax: 2,
          zMin: -2,
          zMax: 2,
        },
        cells: 32,
        refine: 0,
      },
    }),
    cells: 64,
  };
  assert.equal(level.treatment, "solid");
  for (const p of [settings, level, defaultSurfacePhysical(source)]) {
    const saved = spatialStudy({ ...study, surfacePhysical: p });
    assert.deepEqual(saved.surfacePhysical, p);
    const decoded = await readStudyLink(await writeStudyLink("3d", saved));
    assert.deepEqual(spatialStudy(decoded.study).surfacePhysical, p);
  }
  for (const [patch, field] of [
    [{ version: 2 }, "surfacePhysical.version"],
    [{ treatment: "lattice" }, "surfacePhysical.treatment"],
    [{ side: "both" }, "surfacePhysical.side"],
    [{ thickness: 80 }, "surfacePhysical.thickness"],
    [{ size: 5 }, "surfacePhysical.size"],
    [{ tolerance: 0 }, "surfacePhysical.tolerance"],
    [{ cells: 300 }, "surfacePhysical.cells"],
    [{ cells: 32.5 }, "surfacePhysical.cells"],
    [{ orientation: "study" }, "surfacePhysical.orientation"],
    [{ base: { ...settings.base, kind: "cone" } }, "surfacePhysical.base.kind"],
    [{ base: { ...settings.base, sink: 20 } }, "surfacePhysical.base.sink"],
    [{ open: "yes" }, "surfacePhysical.open"],
    [{ prepared: true }, "surfacePhysical.prepared"],
    [
      { profile: { ...settings.profile, nozzle: 6 } },
      "surfacePhysical.profile.nozzle",
    ],
  ] as const)
    await refused(
      () =>
        spatialStudy({ ...study, surfacePhysical: { ...settings, ...patch } }),
      field,
    );
  // The catalog's presets open with their print settings; Make physical
  // starts from them.
  const catalog = spatialPresets
    .map((p, i) => ({ name: p.name, study: spatialPreset(i) }))
    .filter((p) => p.study.surfacePhysical);
  assert.deepEqual(
    catalog.map((p) => p.name),
    [
      "A helicoid staircase",
      "A catenoid's throat",
      "Midway from helicoid to catenoid",
      "A catenoid coiling past its seam",
      "A monkey saddle",
      "A double torus",
      "The tanglecube",
      "A band with one edge",
    ].sort(
      (a, b) =>
        spatialPresets.findIndex((p) => p.name === a) -
        spatialPresets.findIndex((p) => p.name === b),
    ),
  );
  for (const p of catalog) {
    assert.ok(studySurface(p.study.config), p.name);
    assert.equal(p.study.surfacePhysical!.open, undefined, p.name);
    assert.deepEqual(spatialStudy(p.study), p.study, p.name);
  }
});

// Make physical for a 4D dual pair (web/sections/model.ts, web/paths/
// model.ts): a section's settings travel in a 4D link as sectionPhysical,
// a framework's in physical with its own framework settings, each open or
// closed; the catalog's presets carry theirs; older links have none.
test("4D links carry a section's and a framework's print settings, open or closed; presets carry the catalog's; damaged ones are refused by their field", async () => {
  const { defaultSectionPhysical } = await import("../web/sections/model");
  const { defaultPathPhysical } = await import("../web/paths/model");
  const { defaultProfiles, profileValues } =
    await import("../web/print-settings");
  const index = (name: string) =>
    tesseractPresets.findIndex((p) => p.name === name);
  const sectionStudy = tesseractPreset(index("A tesseract meeting its dual"));
  const shadowStudy = tesseractPreset(
    index("Cube within a cube, and its dual"),
  );
  // Older links, and studies that never opened a workshop, carry none.
  assert.equal("sectionPhysical" in tesseractStudy(sectionStudy), false);
  assert.equal("physical" in tesseractStudy(shadowStudy), false);
  const section = {
    ...defaultSectionPhysical(),
    open: true,
    configuration: "dual",
    size: 2 * 45,
    base: { kind: "disk", thickness: 3, sink: 1, margin: 6 },
    profile: { ...profileValues(defaultProfiles[1]), wall: 1.6 },
  } as const;
  const { orientation: _, ...standing } = defaultSectionPhysical();
  for (const p of [section, defaultSectionPhysical(), standing]) {
    const saved = tesseractStudy({ ...sectionStudy, sectionPhysical: p });
    assert.deepEqual(saved.sectionPhysical, p);
    const decoded = await readStudyLink(await writeStudyLink("4d", saved));
    assert.deepEqual(tesseractStudy(decoded.study).sectionPhysical, p);
  }
  const frame = {
    ...defaultPathPhysical("framework"),
    open: true,
    base: { thickness: 3, sink: 0.75, margin: 4 },
    framework: { members: "both", crossings: "join", rest: "study" },
  } as const;
  for (const p of [frame, defaultPathPhysical("framework")]) {
    const saved = tesseractStudy({ ...shadowStudy, physical: p });
    assert.deepEqual(saved.physical, p);
    const decoded = await readStudyLink(await writeStudyLink("4d", saved));
    assert.deepEqual(tesseractStudy(decoded.study).physical, p);
  }
  for (const [patch, field] of [
    [{ version: 2 }, "sectionPhysical.version"],
    [{ configuration: "both" }, "sectionPhysical.configuration"],
    [{ size: 5 }, "sectionPhysical.size"],
    [{ orientation: "study" }, "sectionPhysical.orientation"],
    [{ base: { ...section.base, kind: "ring" } }, "sectionPhysical.base.kind"],
    [{ base: { ...section.base, sink: 20 } }, "sectionPhysical.base.sink"],
    [{ open: "yes" }, "sectionPhysical.open"],
    [{ prepared: true }, "sectionPhysical.prepared"],
    [
      { profile: { ...section.profile, nozzle: 6 } },
      "sectionPhysical.profile.nozzle",
    ],
  ] as const)
    await refused(
      () =>
        tesseractStudy({
          ...sectionStudy,
          sectionPhysical: { ...section, ...patch },
        }),
      field,
    );
  for (const [patch, field] of [
    [{ members: "crystal" }, "physical.framework.members"],
    [{ crossings: "weld" }, "physical.framework.crossings"],
    [{ rest: "side" }, "physical.framework.rest"],
    [{ shadow: {} }, "physical.framework.shadow"],
  ] as const)
    await refused(
      () =>
        tesseractStudy({
          ...shadowStudy,
          physical: { ...frame, framework: { ...frame.framework, ...patch } },
        }),
      field,
    );
  // The catalog's frameworks open with their print settings; the others
  // and the sections start from the defaults.
  const catalog = tesseractPresets
    .map((p, i) => ({ name: p.name, study: tesseractPreset(i) }))
    .filter((p) => p.study.physical || p.study.sectionPhysical);
  assert.deepEqual(
    catalog.map((p) => p.name),
    [
      "The heart of a cell",
      "A crystal and its companion",
      "Eight cubes, eight centers",
    ],
  );
  for (const p of catalog) {
    assert.equal(p.study.physical!.open, undefined, p.name);
    assert.deepEqual(tesseractStudy(p.study), p.study, p.name);
  }
});

test("recursive geometry links conform the figure, generation, ratio, selection and view, never the geometry", async () => {
  const { presetRecursive, recursivePresets } =
    await import("../web/recursive/model");
  const ordinary = planarPreset(0);
  // Absent: an older link opens exactly as before.
  assert.equal("recursive" in planarStudy(ordinary), false);
  for (let i = 0; i < recursivePresets.length; i++) {
    const recursive = presetRecursive(i);
    const saved = planarStudy({ ...ordinary, recursive });
    assert.deepEqual(saved.recursive, recursive);
    const decoded = await readStudyLink(await writeStudyLink("2d", saved));
    assert.deepEqual(planarStudy(decoded.study).recursive, recursive);
  }
  const recursive = presetRecursive(0);
  // A field the link leaves out takes the opening study's.
  const { ratio: _, ...partial } = recursive;
  assert.equal(
    planarStudy({ ...ordinary, recursive: partial }).recursive!.ratio,
    0.5,
  );
  // Bounds are accepted; a selection past the generation is kept.
  for (const patch of [
    { generation: 0 },
    { generation: 13 },
    { family: "koch", generation: 10 },
    { ratio: 0.25 },
    { ratio: 1 / 3 },
    { selected: Array(13).fill(2) },
    { family: "koch", generation: 2, selected: [2, 3, 3, 0, 1] },
    { selected: [] },
    { view: { x: -50, y: 20, zoom: 1e8 } },
    { follow: true, viewBeforeFollow: { x: 3, y: -4, zoom: 2 } },
    { view: { x: 0, y: 0, zoom: 0.5 } },
    { motion: { duration: 0.1, repeat: "loop" } },
    { motion: { duration: 3600, repeat: "back-and-forth" } },
    { weight: "hairline" },
  ])
    assert.deepEqual(
      planarStudy({ ...ordinary, recursive: { ...recursive, ...patch } })
        .recursive,
      { ...recursive, ...patch },
    );
  for (const [patch, field] of [
    [{ family: "fern" }, "recursive.family"],
    [{ generation: 14 }, "recursive.generation"],
    [{ generation: 2.5 }, "recursive.generation"],
    [{ family: "koch", generation: 11 }, "recursive.generation"],
    [{ generation: -1 }, "recursive.generation"],
    [{ ratio: 0.2 }, "recursive.ratio"],
    [{ ratio: 0.51 }, "recursive.ratio"],
    [{ selected: [3] }, "recursive.selected[0]"],
    [{ selected: [0, 1.5] }, "recursive.selected[1]"],
    [{ selected: Array(14).fill(0) }, "recursive.selected"],
    [{ family: "koch", selected: [3, 0] }, "recursive.selected[0]"],
    [{ family: "koch", selected: [0, 3, 4] }, "recursive.selected[2]"],
    [{ family: "koch", selected: [] }, "recursive.selected"],
    [{ view: { x: 0, y: 0, zoom: 2e8 } }, "recursive.view.zoom"],
    [{ follow: "yes" }, "recursive.follow"],
    [
      { viewBeforeFollow: { x: 0, y: 0, zoom: 0.1 } },
      "recursive.viewBeforeFollow.zoom",
    ],
    [{ motion: { duration: 0, repeat: "once" } }, "recursive.motion.duration"],
    [{ motion: { duration: 1, repeat: "bounce" } }, "recursive.motion.repeat"],
    // The geometry and playback are never part of a link.
    [{ points: [0, 1] }, "recursive.points"],
    [{ progress: 0.5 }, "recursive.progress"],
  ] as const)
    assert.throws(
      () =>
        planarStudy({
          ...ordinary,
          recursive: { ...recursive, ...(patch as object) },
        }),
      (e: LinkError) => e.field === field,
      field,
    );
});

test("a fractal relief's settings conform under recursive geometry and the Mandelbrot and Julia sets, older links open without them, and damaged ones are refused by their field", async () => {
  const { presetRecursive } = await import("../web/recursive/model");
  const { presetEscape } = await import("../web/escape/study");
  const { defaultRelief } = await import("../web/relief/model");
  const ordinary = planarPreset(0);
  const recursive = presetRecursive(0);
  const escape = presetEscape(0);
  // Absent in older links, which open the study without a workshop.
  assert.equal(
    "physical" in planarStudy({ ...ordinary, recursive }).recursive!,
    false,
  );
  assert.equal(
    "physical" in planarStudy({ ...ordinary, escape }).escape!,
    false,
  );
  const physical = { ...defaultRelief("fractal"), open: true, diameter: 90 };
  assert.equal(physical.tolerance, 0.2);
  const contour = {
    plane: "parameter",
    field: "smooth",
    first: 5,
    step: 0.5,
    count: 12,
    across: 2048,
    iterations: 1024,
    span: escape.parameter.span,
  } as const;
  for (const study of [
    { ...ordinary, recursive: { ...recursive, physical } },
    { ...ordinary, escape: { ...escape, physical } },
    { ...ordinary, escape: { ...escape, physical: { ...physical, contour } } },
    // Stepped levels (#745); a contour without them stays flat.
    {
      ...ordinary,
      escape: {
        ...escape,
        physical: { ...physical, contour: { ...contour, rise: { layers: 2 } } },
      },
    },
    {
      ...ordinary,
      escape: {
        ...escape,
        physical: {
          ...physical,
          contour: { ...contour, rise: { layers: 1, away: true } },
        },
      },
    },
    // Filaments assigned to terraces (#750), with and without the
    // floor's own.
    {
      ...ordinary,
      escape: {
        ...escape,
        physical: {
          ...physical,
          contour: {
            ...contour,
            rise: {
              layers: 2,
              terraces: true,
              colors: { filaments: 3, base: true },
            },
          },
        },
      },
    },
    {
      ...ordinary,
      escape: {
        ...escape,
        physical: {
          ...physical,
          contour: {
            ...contour,
            rise: { layers: 2, colors: { filaments: 12 } },
          },
        },
      },
    },
  ]) {
    const saved = planarStudy(study);
    expect(saved).toEqual(study);
    const decoded = await readStudyLink(await writeStudyLink("2d", saved));
    expect(planarStudy(decoded.study)).toEqual(study);
  }
  const refused = (study: object, field: string) => {
    let error: unknown;
    try {
      planarStudy({ ...ordinary, ...study });
    } catch (e) {
      error = e;
    }
    assert.ok(error instanceof LinkError, field);
    assert.equal(error.field, field);
  };
  refused(
    { recursive: { ...recursive, physical: { ...physical, diameter: 400 } } },
    "recursive.physical.diameter",
  );
  // A recursive relief keeps no contour; its generation is the study's.
  refused(
    { recursive: { ...recursive, physical: { ...physical, contour } } },
    "recursive.physical.contour",
  );
  for (const [patch, field] of [
    [{ plane: "julia" }, "escape.physical.contour.plane"],
    [{ field: "palette" }, "escape.physical.contour.field"],
    [{ count: 0 }, "escape.physical.contour.count"],
    [{ count: 129 }, "escape.physical.contour.count"],
    [{ count: 2.5 }, "escape.physical.contour.count"],
    [{ across: 1000 }, "escape.physical.contour.across"],
    [{ across: 32768 }, "escape.physical.contour.across"],
    [{ iterations: 100 }, "escape.physical.contour.iterations"],
    [{ step: -1 }, "escape.physical.contour.step"],
    [{ first: Infinity }, "escape.physical.contour.first"],
    [{ span: 20 }, "escape.physical.contour.span"],
    [{ levels: [1] }, "escape.physical.contour.levels"],
    [{ rise: { layers: 0 } }, "escape.physical.contour.rise.layers"],
    [{ rise: { layers: 1.5 } }, "escape.physical.contour.rise.layers"],
    [{ rise: { layers: 2, away: "yes" } }, "escape.physical.contour.rise.away"],
    [{ rise: { layers: 2, height: 1 } }, "escape.physical.contour.rise.height"],
    [
      { rise: { layers: 2, colors: { filaments: 1 } } },
      "escape.physical.contour.rise.colors.filaments",
    ],
    [
      { rise: { layers: 2, colors: { filaments: 33 } } },
      "escape.physical.contour.rise.colors.filaments",
    ],
    [
      { rise: { layers: 2, colors: { filaments: 2.5 } } },
      "escape.physical.contour.rise.colors.filaments",
    ],
    [
      { rise: { layers: 2, colors: { filaments: 2, base: "yes" } } },
      "escape.physical.contour.rise.colors.base",
    ],
    [
      { rise: { layers: 2, colors: { filaments: 2, inks: [] } } },
      "escape.physical.contour.rise.colors.inks",
    ],
  ] as const)
    refused(
      {
        escape: {
          ...escape,
          physical: { ...physical, contour: { ...contour, ...patch } },
        },
      },
      field,
    );
});

test("a relief's rising normals conform in its settings, older links open at one height, and a damaged rise is refused by its field", async () => {
  const { defaultRelief } = await import("../web/relief/model");
  const { reliefPresets } = await import("../web/relief/examples");
  const ordinary = planarPreset(0);
  const physical = { ...defaultRelief("curve"), open: true };
  assert.equal(
    "climb" in planarStudy({ ...ordinary, physical }).physical!,
    false,
  );
  for (const study of [
    { ...ordinary, physical: { ...physical, climb: { high: 9.2 } } },
    {
      ...ordinary,
      physical: { ...physical, climb: { high: 9.2, levels: 6 } },
    },
    // Its steps' profile (#948), whose size waits beside one without.
    ...[
      { riser: "foot" as const, chamfer: 2 },
      { riser: "both" as const, chamfer: 3 },
      { riser: "slope" as const },
      { riser: "slope" as const, chamfer: 2 },
      { chamfer: 2 },
    ].map((riser) => ({
      ...ordinary,
      physical: { ...physical, climb: { high: 9.2, levels: 6, ...riser } },
    })),
    ...reliefPresets.map((p) => p.study()),
  ]) {
    const saved = planarStudy(study);
    expect(saved).toEqual(study);
    const decoded = await readStudyLink(await writeStudyLink("2d", saved));
    expect(planarStudy(decoded.study)).toEqual(study);
  }
  for (const [climb, field] of [
    [{ high: -1 }, "physical.climb.high"],
    [{ high: 2001 }, "physical.climb.high"],
    [{ high: "9" }, "physical.climb.high"],
    [{}, "physical.climb.high"],
    // Landings (#769) are a whole number, 2 to 1,000.
    [{ high: 9, levels: 1 }, "physical.climb.levels"],
    [{ high: 9, levels: 2.5 }, "physical.climb.levels"],
    [{ high: 9, levels: 1001 }, "physical.climb.levels"],
    [{ high: 9, levels: "6" }, "physical.climb.levels"],
    [{ high: 9, landings: 6 }, "physical.climb.landings"],
    // A step's profile (#948) is one of three, and its size whole layers.
    [{ high: 9, levels: 6, riser: "square" }, "physical.climb.riser"],
    [
      { high: 9, levels: 6, riser: "foot", chamfer: 0 },
      "physical.climb.chamfer",
    ],
    [
      { high: 9, levels: 6, riser: "both", chamfer: 1.5 },
      "physical.climb.chamfer",
    ],
    [
      { high: 9, levels: 6, riser: "foot", chamfer: "2" },
      "physical.climb.chamfer",
    ],
    [
      { high: 9, levels: 6, riser: "foot", chamfer: 1e9 },
      "physical.climb.chamfer",
    ],
    [null, "physical.climb"],
  ] as const) {
    let error: unknown;
    try {
      planarStudy({ ...ordinary, physical: { ...physical, climb } });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(LinkError);
    expect((error as LinkError).field).toBe(field);
  }
});

test("a packing's rise by generation conforms in its settings, older links open at one height, and a damaged one is refused by its field", async () => {
  const { defaultRelief } = await import("../web/relief/model");
  const { openingBands } = await import("../web/relief/colors");
  const { defaultGarden } = await import("../web/garden/model");
  const garden = {
    ...planarPreset(0),
    garden: structuredClone(defaultGarden),
  };
  const physical = { ...defaultRelief("garden"), open: true };
  const at = (births?: unknown) => ({
    ...garden,
    garden: {
      ...garden.garden,
      physical: { ...physical, ...(births !== undefined && { births }) },
    },
  });
  assert.equal("births" in planarStudy(at()).garden!.physical!, false);
  for (const births of [
    { order: "up", layers: 4 },
    { order: "down", layers: 1, colors: openingBands(7) },
    { order: "up", layers: 6, riser: "foot", chamfer: 2 },
    { order: "down", layers: 2, riser: "slope" },
  ]) {
    const saved = planarStudy(at(births));
    expect(saved).toEqual(at(births));
    const decoded = await readStudyLink(await writeStudyLink("2d", saved));
    expect(planarStudy(decoded.study)).toEqual(saved);
  }
  for (const [births, field] of [
    [{ order: "up" }, "layers"],
    [{ layers: 4 }, "order"],
    [{ order: "out", layers: 4 }, "order"],
    [{ order: "up", layers: 0 }, "layers"],
    [{ order: "up", layers: 2.5 }, "layers"],
    [{ order: "up", layers: 1e9 }, "layers"],
    [{ order: "up", layers: "4" }, "layers"],
    [{ order: "up", layers: 4, high: 9 }, "high"],
    [{ order: "up", layers: 4, riser: "square" }, "riser"],
    [{ order: "up", layers: 4, riser: "foot", chamfer: 1.5 }, "chamfer"],
    [
      { order: "up", layers: 4, colors: { filaments: 2.5 } },
      "colors.filaments",
    ],
  ] as const) {
    let error: unknown;
    try {
      planarStudy(at(births) as never);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(LinkError);
    expect((error as LinkError).field).toBe(`garden.physical.births.${field}`);
  }
});

test("a loop's history conforms in its settings, links from before it open without one, and a damaged one is refused by its field", async () => {
  const { defaultRelief } = await import("../web/relief/model");
  const { openingHistory } = await import("../web/relief/history");
  const { defaultShorten } = await import("../web/shorten/model");
  const at = (physical?: unknown) => ({
    ...planarPreset(0),
    shorten: {
      ...structuredClone(defaultShorten),
      ...(physical !== undefined && { physical }),
    },
  });
  expect(planarStudy(at()).shorten).toEqual(defaultShorten);
  const settings = { ...defaultRelief("loop"), open: true };
  const having = (history: unknown) => at({ ...settings, history });
  for (const history of [
    openingHistory,
    {
      form: "filled",
      count: 64,
      start: "share",
      from: 0.25,
      until: 0.5,
      order: "down",
      heights: "time",
      high: 12,
    },
    { ...openingHistory, riser: "foot", chamfer: 2 },
  ]) {
    const saved = planarStudy(having(history));
    expect(saved).toEqual(having(history));
    const decoded = await readStudyLink(await writeStudyLink("2d", saved));
    expect(planarStudy(decoded.study)).toEqual(saved);
  }
  const { form: _, ...formless } = openingHistory;
  for (const [history, field] of [
    [formless, "form"],
    [{ ...openingHistory, form: "lace" }, "form"],
    [{ ...openingHistory, count: 65 }, "count"],
    [{ ...openingHistory, count: 2.5 }, "count"],
    [{ ...openingHistory, start: "end" }, "start"],
    [{ ...openingHistory, from: 2 }, "from"],
    [{ ...openingHistory, until: "1" }, "until"],
    [{ ...openingHistory, order: "out" }, "order"],
    [{ ...openingHistory, heights: "log" }, "heights"],
    [{ ...openingHistory, high: 2001 }, "high"],
    [{ ...openingHistory, riser: "both", chamfer: 1.5 }, "chamfer"],
    [{ ...openingHistory, times: [0] }, "times"],
    [{ ...openingHistory, colors: { filaments: 2.5 } }, "colors.filaments"],
  ] as const) {
    let error: unknown;
    try {
      planarStudy(having(history) as never);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(LinkError);
    expect((error as LinkError).field).toBe(
      `shorten.physical.history.${field}`,
    );
  }
});

test("a field's levels conform in a study's settings, links from before them open without any, and a damaged one is refused by its field", async () => {
  const { defaultRelief } = await import("../web/relief/model");
  const { openingField } = await import("../web/relief/field");
  const { presets } = await import("../web/presets");
  const study = planarPreset(
    presets.findIndex((p) => p.title === "Cassini ovals & the lemniscate"),
  );
  expect(planarStudy(study)).not.toHaveProperty("physical");
  const settings = { ...defaultRelief("field"), open: true };
  const having = (field: unknown) => ({
    ...study,
    physical: { ...settings, field },
  });
  const opening = openingField(study.config, undefined, true);
  for (const field of [
    opening,
    {
      form: "ridges",
      which: "own",
      from: -1e9,
      to: 1e-9,
      count: 64,
      order: "up",
      heights: "steps",
      high: 12,
      riser: "foot",
      chamfer: 2,
    },
  ]) {
    const saved = planarStudy(having(field) as never);
    expect(saved).toEqual(having(field));
    const decoded = await readStudyLink(await writeStudyLink("2d", saved));
    expect(planarStudy(decoded.study)).toEqual(saved);
  }
  const { which: _, ...without } = opening;
  for (const [field, at] of [
    [without, "which"],
    [{ ...opening, form: "lace" }, "form"],
    [{ ...opening, which: "none" }, "which"],
    [{ ...opening, from: "0" }, "from"],
    [{ ...opening, to: 1e301 }, "to"],
    [{ ...opening, count: 65 }, "count"],
    [{ ...opening, count: 2.5 }, "count"],
    [{ ...opening, order: "out" }, "order"],
    [{ ...opening, heights: "log" }, "heights"],
    [{ ...opening, high: 2001 }, "high"],
    [{ ...opening, riser: "both", chamfer: 1.5 }, "chamfer"],
    [{ ...opening, levels: [0] }, "levels"],
    [{ ...opening, colors: { filaments: 2.5 } }, "colors.filaments"],
  ] as const) {
    let error: unknown;
    try {
      planarStudy(having(field) as never);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(LinkError);
    expect((error as LinkError).field).toBe(`physical.field.${at}`);
  }
});

test("a map's visits conform in its settings, links from before them open the study alone, and a damaged one is refused by its field", async () => {
  const { defaultRelief } = await import("../web/relief/model");
  const { presets } = await import("../web/presets");
  const study = planarPreset(
    presets.findIndex((p) => p.title === "Clifford attractor"),
  );
  expect(planarStudy(study)).not.toHaveProperty("physical");
  const least = { high: 6, blur: 1, contrast: 5, iterates: 1 };
  const having = (visits: unknown) => ({
    ...study,
    physical: { ...defaultRelief("attractor"), open: true, visits },
  });
  for (const visits of [
    least,
    { ...least, full: 0.5, iterates: 1_000_000_000 },
    { ...least, terraces: 1000, colors: { filaments: 4, base: true } },
  ]) {
    const saved = planarStudy(having(visits) as never);
    expect(saved).toEqual(having(visits));
    const decoded = await readStudyLink(await writeStudyLink("2d", saved));
    expect(planarStudy(decoded.study)).toEqual(saved);
  }
  for (const [change, at] of [
    [{ blur: 0.1 }, "blur"],
    [{ contrast: -1 }, "contrast"],
    [{ contrast: undefined }, "contrast"],
    [{ iterates: 0 }, "iterates"],
    [{ iterates: 2.5 }, "iterates"],
    [{ full: "2" }, "full"],
    [{ terraces: 1.5 }, "terraces"],
  ] as const) {
    let error: unknown;
    try {
      planarStudy(having({ ...least, ...change }) as never);
    } catch (e) {
      error = e;
    }
    expect(error, at).toBeInstanceOf(LinkError);
    expect((error as LinkError).field).toBe(`physical.visits.${at}`);
  }
});

test("a flow's reading and full speed conform in its settings, links from before them open without either, and a damaged one is refused by its field", async () => {
  const { defaultRelief } = await import("../web/relief/model");
  const { presets } = await import("../web/presets");
  const study = planarPreset(
    presets.findIndex((p) => p.title === "Pendulum phase portrait"),
  );
  expect(planarStudy(study)).not.toHaveProperty("physical");
  const having = (climb: unknown) => ({
    ...study,
    physical: { ...defaultRelief("flow"), open: true, climb },
  });
  for (const climb of [
    { high: 9 },
    { high: 9, flow: "time" },
    { high: 9, from: -1.5, flow: "speed", fullSpeed: 0.25, levels: 5 },
  ]) {
    const saved = planarStudy(having(climb) as never);
    expect(saved).toEqual(having(climb));
    const decoded = await readStudyLink(await writeStudyLink("2d", saved));
    expect(planarStudy(decoded.study)).toEqual(saved);
  }
  for (const [climb, at] of [
    [{ high: 9, flow: "length" }, "flow"],
    [{ high: 9, flow: "speed", fullSpeed: -1 }, "fullSpeed"],
    [{ high: 9, fullSpeed: "2" }, "fullSpeed"],
  ] as const) {
    let error: unknown;
    try {
      planarStudy(having(climb) as never);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(LinkError);
    expect((error as LinkError).field).toBe(`physical.climb.${at}`);
  }
});

test("a chase's times conform in its settings, links from before them open without any, and a damaged one is refused by its field", async () => {
  const { defaultRelief } = await import("../web/relief/model");
  const { presets } = await import("../web/presets");
  const study = planarPreset(
    presets.findIndex((p) => p.title === "Seven pursuers & an evolute"),
  );
  expect(planarStudy(study)).not.toHaveProperty("physical");
  const having = (climb: unknown) => ({
    ...study,
    physical: { ...defaultRelief("pursuit"), open: true, climb },
  });
  for (const climb of [
    { high: 9 },
    { high: 9, from: -1.5 },
    { high: 9, from: 0, to: 1e6, levels: 5, riser: "foot", chamfer: 2 },
  ]) {
    const saved = planarStudy(having(climb) as never);
    expect(saved).toEqual(having(climb));
    const decoded = await readStudyLink(await writeStudyLink("2d", saved));
    expect(planarStudy(decoded.study)).toEqual(saved);
  }
  for (const [climb, at] of [
    [{ high: 9, from: "0" }, "from"],
    [{ high: 9, to: null }, "to"],
    [{ high: 9, until: 2 }, "until"],
  ] as const) {
    let error: unknown;
    try {
      planarStudy(having(climb) as never);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(LinkError);
    expect((error as LinkError).field).toBe(`physical.climb.${at}`);
  }
});

test("a lace's heights conform in its settings, older links open at one height, and a damaged one is refused by its field", async () => {
  const { defaultLace } = await import("../web/lace/model");
  const { defaultPhysical } = await import("../web/lace/physical");
  const physical = { ...defaultPhysical("motif"), open: true };
  const at = (grade?: unknown, more = {}) => ({
    ...planarPreset(0),
    lace: {
      ...structuredClone(defaultLace),
      physical: { ...physical, ...(grade !== undefined && { grade }), ...more },
    },
  });
  const whole = { by: "distance", order: "up", high: 6, layers: 4 };
  assert.equal("grade" in planarStudy(at()).lace!.physical!, false);
  for (const saved of [
    at(whole),
    at({ ...whole, order: "down", full: 2.5, from: "disk" }),
    at({ ...whole, by: "generation", layers: 1 }),
    // Kept where they do not apply: a tiling that cannot alternate, a bowl.
    at({ ...whole, by: "neighbors", layers: 10 }),
    at(whole, { shape: "bowl" }),
  ]) {
    expect(planarStudy(saved as never)).toEqual(saved);
    const decoded = await readStudyLink(
      await writeStudyLink("2d", planarStudy(saved as never)),
    );
    expect(planarStudy(decoded.study)).toEqual(saved);
  }
  for (const [grade, field] of [
    [{ ...whole, by: "color" }, "by"],
    [{ ...whole, order: "out" }, "order"],
    [{ ...whole, high: -1 }, "high"],
    [{ ...whole, high: 2001 }, "high"],
    [{ ...whole, high: undefined }, "high"],
    [{ ...whole, full: -1 }, "full"],
    [{ ...whole, from: "moon" }, "from"],
    [{ ...whole, layers: 2.5 }, "layers"],
    [{ ...whole, layers: 0 }, "layers"],
    [{ ...whole, layers: 1e9 }, "layers"],
    [{ ...whole, riser: "foot" }, "riser"],
  ] as const) {
    let error: unknown;
    try {
      planarStudy(at(grade) as never);
    } catch (e) {
      error = e;
    }
    expect(error, field).toBeInstanceOf(LinkError);
    expect((error as LinkError).field).toBe(`lace.physical.grade.${field}`);
  }
});

test("a relief that rises where lines crowd conforms in its settings, older links open without it, and a damaged one is refused by its field", async () => {
  const { defaultRelief } = await import("../web/relief/model");
  const ordinary = planarPreset(0);
  const physical = { ...defaultRelief("curve"), open: true };
  assert.equal(
    "density" in planarStudy({ ...ordinary, physical }).physical!,
    false,
  );
  for (const density of [
    { blur: 2, high: 6 },
    { blur: 0.2, high: 2000, full: 10_000, count: "lines", transfer: "log" },
    { blur: 300, high: 0.1, full: 0.5, count: "family", transfer: "linear" },
  ]) {
    const study = { ...ordinary, physical: { ...physical, density } };
    expect(planarStudy(study)).toEqual(study);
    const decoded = await readStudyLink(await writeStudyLink("2d", study));
    expect(planarStudy(decoded.study)).toEqual(study);
  }
  for (const [density, field] of [
    [{ blur: 0.19, high: 6 }, "physical.density.blur"],
    [{ blur: 301, high: 6 }, "physical.density.blur"],
    [{ blur: null, high: 6 }, "physical.density.blur"],
    [{ blur: 2, high: 2001 }, "physical.density.high"],
    [{ blur: 2 }, "physical.density.high"],
    [{ blur: 2, high: 6, full: 10_001 }, "physical.density.full"],
    [{ blur: 2, high: 6, count: "points" }, "physical.density.count"],
    [{ blur: 2, high: 6, transfer: "root" }, "physical.density.transfer"],
    // A draft is the page's own business, never a link's.
    [{ blur: 2, high: 6, draft: true }, "physical.density.draft"],
    [null, "physical.density"],
  ] as const) {
    let error: unknown;
    try {
      planarStudy({ ...ordinary, physical: { ...physical, density } });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(LinkError);
    expect((error as LinkError).field).toBe(field);
  }
});

test("a relief's hidden keyhole conforms in a study's, a garden's, a fractal's and a lace disk's settings, older links open with a flat back, and a damaged seat is refused by its field", async () => {
  const { presetRecursive } = await import("../web/recursive/model");
  const { presetGarden } = await import("../web/garden/model");
  const { defaultRelief } = await import("../web/relief/model");
  const { defaultMount } = await import("../web/relief/keyhole");
  const ordinary = planarPreset(0);
  // Absent in older links: a flat back.
  const flat = { ...defaultRelief("curve"), open: true };
  assert.equal(
    "mount" in planarStudy({ ...ordinary, physical: flat }).physical!,
    false,
  );
  const mount = defaultMount();
  const edited = {
    ...mount,
    fastener: { ...mount.fastener, name: undefined, head: 7, standoff: 2.6 },
    thicken: true,
    turn: -30,
    seat: [-12.5, 40] as [number, number],
    entry: 9,
    throat: 4.6,
    chamber: 10,
    depth: 3,
  };
  delete (edited.fastener as { name?: string }).name;
  for (const study of [
    { ...ordinary, physical: { ...flat, mount } },
    { ...ordinary, physical: { ...flat, mount: edited } },
    {
      ...ordinary,
      garden: {
        ...presetGarden(0),
        physical: { ...defaultRelief("garden"), mount },
      },
    },
    {
      ...ordinary,
      recursive: {
        ...presetRecursive(0),
        physical: { ...defaultRelief("fractal"), mount: edited },
      },
    },
  ]) {
    const saved = planarStudy(study);
    expect(saved).toEqual(study);
    const decoded = await readStudyLink(await writeStudyLink("2d", saved));
    expect(planarStudy(decoded.study)).toEqual(study);
  }
  const refused = (patch: object, field: string) => {
    let error: unknown;
    try {
      planarStudy({
        ...ordinary,
        physical: { ...flat, mount: { ...mount, ...patch } },
      });
    } catch (e) {
      error = e;
    }
    assert.ok(error instanceof LinkError, field);
    assert.equal(error.field, field);
  };
  for (const [patch, field] of [
    [{ kind: "hook" }, "physical.mount.kind"],
    [{ fit: -1 }, "physical.mount.fit"],
    [{ travel: 301 }, "physical.mount.travel"],
    [{ window: NaN }, "physical.mount.window"],
    [{ turn: Infinity }, "physical.mount.turn"],
    [{ thicken: "yes" }, "physical.mount.thicken"],
    [{ seat: [0] }, "physical.mount.seat"],
    [{ seat: [0, 400] }, "physical.mount.seat[1]"],
    [{ depth: -2 }, "physical.mount.depth"],
    [
      { fastener: { ...mount.fastener, head: "6" } },
      "physical.mount.fastener.head",
    ],
    [
      { fastener: { ...mount.fastener, name: "x".repeat(121) } },
      "physical.mount.fastener.name",
    ],
  ] as const)
    refused(patch, field);
  // A lace disk's seat (#759), kept while the bowl is chosen.
  const { presetLace } = await import("../web/lace/model");
  const { defaultPhysical } = await import("../web/lace/physical");
  const lace = { ...defaultPhysical("motif"), open: true };
  for (const physical of [
    { ...lace, mount },
    { ...lace, shape: "bowl" as const, mount: edited },
  ]) {
    const study = { ...ordinary, lace: { ...presetLace(0), physical } };
    const saved = planarStudy(study);
    expect(saved).toEqual(study);
    const decoded = await readStudyLink(await writeStudyLink("2d", saved));
    expect(planarStudy(decoded.study)).toEqual(study);
  }
  assert.equal(
    "mount" in
      planarStudy({ ...ordinary, lace: { ...presetLace(0), physical: lace } })
        .lace!.physical!,
    false,
  );
  for (const [patch, field] of [
    [{ fit: -1 }, "lace.physical.mount.fit"],
    [
      { fastener: { ...mount.fastener, name: "x".repeat(121) } },
      "lace.physical.mount.fastener.name",
    ],
  ] as const) {
    let error: unknown;
    try {
      planarStudy({
        ...ordinary,
        lace: {
          ...presetLace(0),
          physical: { ...lace, mount: { ...mount, ...patch } },
        },
      });
    } catch (e) {
      error = e;
    }
    assert.ok(error instanceof LinkError, field);
    assert.equal(error.field, field);
  }
});

// The rolling oloid (web/oloid) travels over the 3D study: every authored
// study round-trips, and a link without it has none. Each impossible or
// unknown value is refused by its path; the source's version must be the
// engine's.
test("a link carries the rolling oloid; refuses an impossible one by its field", async () => {
  for (const [i, { title }] of oloidPresets.entries()) {
    const study: SpatialStudy = { ...spatial(), oloid: presetOloid(i) };
    const read = await readStudyLink(await writeStudyLink("3d", study));
    expect(spatialStudy(read.study), title).toEqual(study);
  }
  expect(spatialStudy(spatial()).oloid).toBeUndefined();
  const bad: [string, (o: any) => void][] = [
    ["oloid.source.radius", (o) => (o.source.radius = 0)],
    ["oloid.source.radius", (o) => (o.source.radius = 1e101)],
    ["oloid.source.version", (o) => (o.source.version = 2)],
    ["oloid.source.version", (o) => delete o.source],
    ["oloid.cycles", (o) => (o.cycles = 0)],
    ["oloid.cycles", (o) => (o.cycles = 1.5)],
    ["oloid.samples", (o) => (o.samples = 4001)],
    ["oloid.framing", (o) => (o.framing = "tumble")],
    ["oloid.layers.envelope", (o) => (o.layers.envelope = 1)],
    ["oloid.view.zoom", (o) => (o.view.zoom = 100)],
    ["oloid.motion.duration", (o) => (o.motion.duration = 0)],
    ["oloid.motion.camera", (o) => (o.motion.camera = "fly")],
  ];
  for (const [field, change] of bad) {
    const s = structuredClone({ ...spatial(), oloid: presetOloid(0) }) as any;
    change(s.oloid);
    await refused(() => spatialStudy(s), field);
  }
});
