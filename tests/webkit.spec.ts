import {
  expect,
  devices,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { test } from "./crash-retry";
import { decodePng } from "./png";
import { middle, readPdf } from "./pdf-read";
import {
  delayJourneyDrawings,
  recordJourneyNavigation,
  expectStillNavigation,
} from "./gallery-helpers";

for (const viewport of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
]) {
  test(`atlas sheet export and return at ${viewport.width} × ${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto("/");
    await choosePreset(page, { label: "Hypotrochoid & its evolute" });
    const entry = page.getByRole("button", {
      name: "Explore parameter atlas",
      exact: true,
    });
    await entry.click();
    const atlas = page.getByRole("dialog", {
      name: "A field of possible flowers",
      exact: true,
    });
    await expect(atlas.locator(".atlas-cell")).toHaveCount(9);
    await expect(atlas.locator(".atlas-cell[data-state=pending]")).toHaveCount(
      0,
    );
    const disclosureGap = await atlas
      .locator(".atlas-sheet-export")
      .evaluate((sheet) => {
        const first = sheet.querySelector("summary")!.getBoundingClientRect();
        const next = sheet
          .nextElementSibling!.querySelector("summary")!
          .getBoundingClientRect();
        return {
          actual: next.top - first.bottom,
          reference: parseFloat(
            getComputedStyle(
              sheet.closest(".atlas-controls")!.querySelector(".atlas-ranges")!,
            ).rowGap,
          ),
        };
      });
    expect(disclosureGap.actual).toBeCloseTo(disclosureGap.reference, 1);
    await atlas.getByText("Export atlas sheet", { exact: true }).click();
    await expect(atlas.getByLabel("Sheet format", { exact: true })).toHaveValue(
      "png",
    );
    const labels = atlas.getByRole("checkbox", {
      name: "Include definitions and parameters",
      exact: true,
    });
    await expect(labels).not.toBeChecked();
    await labels.check();
    const download = page.waitForEvent("download");
    const button = atlas.getByRole("button", {
      name: "Export preview sheet",
      exact: true,
    });
    await button.click();
    const saved = await download;
    expect(saved.suggestedFilename()).toBe("atlas-2d-preview.png");
    const image = decodePng(await readFile((await saved.path())!));
    expect(image.width).toBe(2400);
    expect(image.height).toBeGreaterThan(1842);
    expect(image.height).toBeLessThanOrEqual(6144);
    await button.focus();
    await expect(button).toBeFocused();
    const box = await button.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
    await atlas
      .getByRole("button", { name: "Cancel atlas", exact: true })
      .click();
    await expect(atlas).not.toBeVisible();
    await expect(entry).toBeFocused();
  });
}
import { checkLoomPortraitPlayer, checkLoomLiveScrub } from "./loom-playback";
import {
  overlayViewport,
  expectWholeOverlayPage,
  expectZoomUsesWholeViewport,
} from "./overlay-viewport";

import { readFile } from "node:fs/promises";
import {
  exportImage,
  openExportSettings,
  choosePreset,
  open,
  openAnimation,
  openShapeAnimation,
  scriptedKeyboard,
} from "./helpers";
import { decodeVideo, probe, frameCoverage } from "./video";
import { exportTiming } from "../web/export-quality";
import { namedViews } from "../web/named-views";
import { deflateRawSync } from "node:zlib";
import { spatialPresets } from "../web/spatial/presets";
import { harmonicFitStudy } from "../web/spatial/harmonic-fit";
import { initialView } from "../web/spatial/scene";
import { defaultLayers } from "../web/spatial/renderer";
import { expectEnd, selectMember, stepper } from "./member-stepper";
import { defaultSight, strokeWidth } from "../web/spatial/sight";
import { lineColor, palette } from "../web/spatial/palette";
import {
  checkFitMouseAndReturn,
  checkFitPlaybackLayout,
  checkFitAdoptionVisibility,
  checkFitActionHelpLayout,
  checkCurrentCurveReturn,
  checkOutlineCorrection,
  checkOutlineZoom,
  checkOutlineOpenSpacePan,
  checkDrawnClosingSegment,
  checkKeyboardPointStepping,
  checkDrawingFocusRing,
  checkOpenCurveImport,
  checkFitErrorsBesideActions,
  checkOutlineTrackpad,
  checkFittingKeepsControls,
  checkPaneViewsAreIndependentAndKept,
  checkPreviewTrackpad,
  checkDisablingKeepsFocus,
  checkCorrectionDragThreshold,
  checkCorrectionStability,
  leafFit,
} from "./fourier-fit-checks";
import { pageBytes } from "./page-bytes";

for (const title of ["A square grid, curved", "Circles through infinity"])
  test(`loom drawings update during uninterrupted scrubbing in WebKit: ${title}`, async ({
    page,
  }) => {
    await checkLoomLiveScrub(page, title);
  });

for (const title of ["A square grid, curved", "Circles through infinity"])
  test(`portrait loom playback remains visible in WebKit: ${title}`, async ({
    page,
  }) => {
    await checkLoomPortraitPlayer(page, title);
  });

// Opens a guided journey from the open gallery by pointer. On CI's macOS
// runner a click on a journey from the 4D notebook three times never
// reached the button (#468): the gallery stayed open, and its entries close
// it as they open a journey, so the click is made again only while the
// gallery is open. The journey must still open.
async function openGalleryJourney(page: Page, gallery: Locator, name: string) {
  const entry = gallery.getByRole("button", { name, exact: true });
  const journey = page.getByRole("dialog", { name, exact: true });
  await expect(async () => {
    if (await gallery.isVisible()) await entry.click({ timeout: 5_000 });
    await expect(journey).toBeVisible({ timeout: 2_000 });
  }).toPass();
  return journey;
}

// A journey step changes asynchronously, so each click waits for the shown
// step's drawing, and for the step it reached, before the next.
async function nextSteps(dialog: Locator, count: number) {
  const status = dialog.getByText(/^Step \d+ of \d+$/);
  for (let i = 0; i < count; i++) {
    await expect(dialog.locator(".journey-art")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    const at = Number((await status.textContent())!.match(/\d+/)![0]);
    await dialog
      .getByRole("button", { name: "Next step", exact: true })
      .click();
    await expect(status).toHaveText(new RegExp(`^Step ${at + 1} of`));
  }
}

// Presenting a 3D or 4D journey's first drawing, once its renderer loads,
// never moves the step buttons, nor does a step change (#455).
for (const width of [390, 1440])
  for (const title of ["Threads becoming surfaces", "What a shadow leaves out"])
    test(`${title} keeps Next step still from opening through every step in WebKit at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
      await delayJourneyDrawings(page);
      await page.goto("/");
      await expect(page.locator(".plot-wrap")).toHaveAttribute(
        "aria-busy",
        "false",
      );
      expectStillNavigation(await recordJourneyNavigation(page, title));
    });

test("construction layer labels work by click, keyboard and scalar blur at phone width in WebKit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await choosePreset(page, { label: "Flower & a rolling circle" });
  await page.getByLabel("Definition", { exact: true }).selectOption("fourier");
  await expect(page.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const group = page.getByRole("group", {
    name: "Visible layers",
    exact: true,
  });
  const guides = group.getByRole("checkbox", {
    name: "Fourier circles & vectors",
    exact: true,
  });
  const rolling = group.getByRole("checkbox", {
    name: "Rolling circle & arm",
    exact: true,
  });
  await page.getByLabel("Circle radius ρ", { exact: true }).fill("pi/10");
  await group.getByText("Fourier circles & vectors", { exact: true }).click();
  await expect(guides).not.toBeChecked();
  await expect(page.getByTestId("epicycles")).toHaveCount(0);
  await expect(page.getByTestId("rolling-construction")).toBeVisible();
  await expect
    .poll(
      async () =>
        JSON.parse((await page.locator("#artwork desc").textContent())!).rolling
          .radius,
    )
    .toBe(Math.PI / 10);
  await group.getByText("Rolling circle & arm", { exact: true }).click();
  await expect(rolling).not.toBeChecked();
  await expect(page.getByTestId("rolling-construction")).toHaveCount(0);
  await rolling.focus();
  await page.keyboard.press("Space");
  await expect(rolling).toBeChecked();
  await expect(rolling).toBeFocused();
  await expect(page.getByTestId("rolling-construction")).toBeVisible();
  const overflow = await group.evaluate((el) =>
    [...el.querySelectorAll("label")].some(
      (label) =>
        label.getBoundingClientRect().right >
        el.getBoundingClientRect().right + 1,
    ),
  );
  expect(overflow).toBe(false);
});

test("drawn Fourier playback stays with the visible drawing through phone rotations in WebKit", async ({
  page,
}) => {
  await checkFitPlaybackLayout(page);
});

test("drawn Fourier adoption stays prominent and visible while scrolling in WebKit", async ({
  page,
}) => {
  await checkFitAdoptionVisibility(page);
});

test("drawn Fourier input preserves drafts and camera across click, blur and keyboard return in WebKit", async ({
  page,
}) => {
  await checkFitMouseAndReturn(page);
});

test("drawn Fourier controls fit, play, scrub and adopt from label clicks in WebKit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const dialog = await leafFit(page, 16);
  await dialog
    .getByLabel("Show target outline in preview", { exact: true })
    .check();
  await expect(dialog.getByTestId("fit-reference")).toBeVisible();
  await dialog
    .getByRole("button", { name: "Play circles", exact: true })
    .click();
  await expect(
    dialog.getByRole("button", { name: "Pause circles", exact: true }),
  ).toBeVisible();
  await dialog
    .getByRole("button", { name: "Pause circles", exact: true })
    .click();
  await dialog.getByLabel("Preview position", { exact: true }).fill("0.5");
  await expect(dialog.getByTestId("epicycles")).toBeVisible();
  await dialog.getByRole("button", { name: "Adopt fitted study" }).click();
  await expect(page.getByLabel("Definition", { exact: true })).toHaveValue(
    "fourier",
  );
  await expect
    .poll(
      async () =>
        JSON.parse((await page.locator("#artwork desc").textContent())!).curve
          .terms.length,
    )
    .toBe(16);
  await expect(page.getByTestId("fit-reference")).toHaveCount(0);
});

// Safari's engine, which every iOS browser also uses: no canvas WebP, and its
// own H.264 encoder and VideoFrame behavior. Runs in the WebKit project only
// (`make test-webkit`, and the macOS CI job).

const exportMP4 = (page: Page) =>
  page.getByRole("button", { name: "Export MP4 video" });

// Safari does not focus a clicked button or checkbox: the engraving's
// controls must work from a click on their labels, and a constant entered in
// a range field must resolve when it loses focus to a tap elsewhere.
test("finite engraving controls work from label clicks and scalar blur in WebKit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await choosePreset(page, { label: "A lamp's lace" });
  const members = page.locator("#artwork [data-family-member]");
  await expect(members).toHaveCount(16);
  const enabled = page.getByRole("checkbox", {
    name: "Finite engraving",
    exact: true,
  });
  const to = page.getByRole("textbox", { name: "Family to", exact: true });
  await to.fill("pi");
  await page.getByText("Family members", { exact: true }).click();
  await expect
    .poll(async () =>
      JSON.parse(
        (await page.locator(".plot-wrap").getAttribute("data-family")) ?? "{}",
      ),
    )
    .toMatchObject({ to: Math.PI });
  await expect(members).toHaveCount(16);
  await page
    .getByLabel("Family presentation", { exact: true })
    .selectOption("selected");
  await expect(members).toHaveCount(1);
  await page.getByText("Finite engraving", { exact: true }).click();
  await expect(enabled).not.toBeChecked();
  await expect(members).toHaveCount(0);
  await page.getByText("Finite engraving", { exact: true }).click();
  await expect(enabled).toBeChecked();
  await expect(members).toHaveCount(1);
  await expect(to).toHaveValue("pi");
});

test("anchoring contour normals preserves checkbox clicks and scalar blur in WebKit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await choosePreset(page, { label: "An engraving of standing waves" });
  const stable = page.getByRole("checkbox", {
    name: "Anchor contour normals",
    exact: true,
  });
  await expect(stable).toBeChecked();
  // Let the chosen study settle before clicking: under parallel load, a
  // click between Playwright's stability check and the first drawing's
  // arrival landed beside the label.
  await expect(page.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await expect(page.locator(".example-trigger .example-thumb")).toHaveAttribute(
    "data-state",
    "ready",
  );
  await page
    .getByRole("textbox", { name: "Shape parameter a", exact: true })
    .fill("pi/7");
  await page.getByText("Anchor contour normals", { exact: true }).click();
  await expect(stable).not.toBeChecked();
  await expect
    .poll(
      async () =>
        JSON.parse((await page.locator("#artwork desc").textContent())!).curve,
    )
    .toMatchObject({ a: Math.PI / 7, implicit: { stableNormals: false } });
  await expect(
    page.getByRole("textbox", { name: "Shape parameter a", exact: true }),
  ).toHaveValue("pi/7");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
});

async function ready(page: Page) {
  await page.goto("/");
  await expect(page.locator("#artwork")).toBeVisible();
  await openExportSettings(page);
  expect(
    await page.evaluate(() => typeof VideoEncoder),
    "WebKit here has no WebCodecs video encoder",
  ).toBe("function");
}
// Resolves with the download, or fails at once with the page's own error.
async function save(page: Page) {
  await expect(exportMP4(page)).toBeEnabled();
  const download = page.waitForEvent("download", { timeout: 120000 });
  const alert = page
    .getByRole("alert")
    .waitFor({ timeout: 120000 })
    .then(async () => {
      throw new Error(await page.getByRole("alert").innerText());
    });
  alert.catch(() => {});
  await exportMP4(page).click();
  return (await Promise.race([download, alert])).path();
}

test("WebKit offers MP4 only, with 60 fps and no loop setting", async ({
  page,
}) => {
  await ready(page);
  await expect(exportMP4(page)).toBeEnabled();
  await expect(
    page.getByRole("combobox", { name: "Export format" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("checkbox", { name: "Loop exported animation" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("combobox", { name: "Export frame rate" }).locator("option"),
  ).toHaveText([
    "60 fps · smoothest motion",
    "30 fps · smoother motion",
    "15 fps · smaller file",
  ]);
});

// The reported Safari failure: WebKit rounds VideoFrame timestamps, first at
// 8.033 s of a 10 s export. The file must be complete with exact timing.
test("a 10 s parameter animation exports every frame with exact timing", async ({
  page,
}) => {
  test.setTimeout(180000);
  await ready(page);
  await choosePreset(page, "2");
  // A preset's animation setup lands when its study has computed, and would
  // undo an animation edited before then.
  await expect(page.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await page
    .getByRole("combobox", { name: "Source coordinates" })
    .selectOption("polar");
  await page
    .getByRole("combobox", { name: "Animate", exact: true })
    .selectOption("parameters");
  await page
    .getByRole("combobox", { name: "Parameter 1", exact: true })
    .selectOption("sourceTheta");
  await page.getByRole("textbox", { name: "Track 1 from" }).fill("0");
  await page.getByRole("textbox", { name: "Track 1 to" }).fill("pi/4");
  // Timestamps do not depend on size; a small frame keeps the job quick.
  await page
    .getByRole("slider", { name: "Export resolution", exact: true })
    .fill("0.5");
  const path = (await save(page))!;
  const durations = exportTiming(10, 30).map((f) => f.duration);
  const probed = probe(path);
  if (probed) {
    expect(probed.codec).toBe("h264");
    // A macOS VM's encoder reports plain Baseline, hardware Constrained
    // Baseline. Neither allows B-frames, which is what the writer relies on.
    expect(probed.profile).toMatch(/^(Constrained )?Baseline$/);
    expect(probed.bFrames).toBe(0);
    expect([probed.width, probed.height]).toEqual([500, 380]);
    expect(probed.frames).toBe(300);
    expect(probed.durations).toEqual(durations);
  }
  // WebKit's own demuxer and decoder.
  const decoded = await decodeVideo(page, await readFile(path));
  expect(decoded.duration).toBeCloseTo(10, 3);
  expect(decoded.first.hash).not.toBe(decoded.last.hash);
});

test("a 60 fps MP4 decodes with exact timing", async ({ page }) => {
  await ready(page);
  await page
    .getByRole("combobox", { name: "Export frame rate" })
    .selectOption("60");
  await page
    .getByRole("slider", { name: "Export resolution", exact: true })
    .fill("0.5");
  await page.getByRole("spinbutton", { name: "Duration (seconds)" }).fill("1");
  const path = (await save(page))!;
  const probed = probe(path);
  if (probed) {
    expect(probed.frames).toBe(60);
    expect(probed.durations).toEqual(
      exportTiming(1, 60).map((f) => f.duration),
    );
  }
  const bytes = await readFile(path);
  const decoded = await decodeVideo(page, bytes);
  expect(decoded.duration).toBeCloseTo(1, 3);
  expect(decoded.first.hash).not.toBe(decoded.last.hash);
  // A paused seek can settle without a presentation notification (#429).
  // The real export's endpoints must not depend on one.
  await withholdPausedFrameCallbacks(page.context());
  expect(await decodeVideo(page, bytes)).toEqual(decoded);
});

// From now on, every video in this context reports presented frames only
// while it plays: what CI's stalled WebKit decodes were missing (#429).
function withholdPausedFrameCallbacks(context: BrowserContext) {
  return context.addInitScript(() => {
    const request = HTMLVideoElement.prototype.requestVideoFrameCallback;
    HTMLVideoElement.prototype.requestVideoFrameCallback = function (callback) {
      return request.call(this, (now, frame) => {
        if (!this.paused) callback(now, frame);
      });
    };
  });
}

test("WebKit decodes exact MP4 endpoints without paused presentation notifications", async ({
  page,
}) => {
  // Six 64 × 32 solid grays at 15 fps, encoded independently with ffmpeg.
  // Only the first is black and only the last is white.
  const bytes = await readFile("tests/fixtures/six-grays.mp4");
  await withholdPausedFrameCallbacks(page.context());
  await page.context().addInitScript(() => {
    // loadeddata can precede the first drawable frame. A blank draw is
    // transparent, including when the actual first picture is black.
    const draw = CanvasRenderingContext2D.prototype.drawImage;
    let waiting = true;
    CanvasRenderingContext2D.prototype.drawImage = function (...args) {
      if (waiting && args[0] instanceof HTMLVideoElement) {
        waiting = false;
        return;
      }
      return Reflect.apply(draw, this, args);
    };
  });
  const result = await decodeVideo(page, bytes);
  expect([result.width, result.height]).toEqual([64, 32]);
  expect(result.duration).toBeCloseTo(0.4, 3);
  expect(result.first.background[3]).toBe(255);
  expect(Math.max(...result.first.background.slice(0, 3))).toBeLessThan(16);
  expect(result.last.background[3]).toBe(255);
  expect(Math.min(...result.last.background.slice(0, 3))).toBeGreaterThan(239);
});

test("PNG export works in WebKit", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#artwork")).toBeVisible();
  const download = page.waitForEvent("download");
  await exportImage(page, "PNG");
  const bytes = await readFile((await (await download).path())!);
  expect(bytes.toString("ascii", 12, 16)).toBe("IHDR");
  expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([
    2000, 1520,
  ]);
});

for (const [preset, name] of [
  ["3", "custom developable"],
  ["7", "tangent-foot projection"],
  ["8", "tangent-line orthotomic"],
  ["11", "sphere inversion of a projection"],
  ["12", "harmonic generator with vectors and ellipses"],
  ["17", "framed ribbon with an exposed seam"],
  ["18", "ruled harmonic loom"],
  ["23", "canal surface with a vanishing envelope"],
  ["25", "vector-field trajectories standing alone"],
  ["27", "spatial cyclic pursuit with connecting polygons"],
  ["32", "surface with its focal sheets"],
  ["35", "mirror with its caustic sheets"],
  ["40", "refracting dome with its receiver"],
  ["48", "level surface with its sections"],
])
  test(`spatial ${name} renders and exports through WebKit WebGL and H.264`, async ({
    page,
  }) => {
    await page.goto("/?study=3d");
    await choosePreset(page, preset);
    await expect(page.locator(".spatial-stage")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    await expect(page.getByRole("alert")).toHaveCount(0);
    const image = page.waitForEvent("download");
    await exportImage(page, "PNG");
    const bytes = await readFile((await (await image).path())!);
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([
      2000, 1520,
    ]);
    await open(page, "#spatial-animation-section");
    await page.getByLabel("Duration (seconds)").fill("0.4");
    await open(page, "#spatial-export-settings");
    await page.getByLabel("Export frame rate").selectOption("15");
    await page
      .getByRole("slider", { name: "Export resolution", exact: true })
      .fill("0.5");
    const path = (await save(page))!;
    const data = probe(path);
    if (data) {
      expect(data.frames).toBe(6);
      expect(data.durations.reduce((a, b) => a + b, 0)).toBe(400);
    }
    const video = await decodeVideo(page, await readFile(path));
    expect(video.duration).toBeCloseTo(0.4, 3);
    expect(video.first.hash).not.toBe(video.last.hash);
  });

test("a link to a fitted study opens with its turn in WebKit", async ({
  page,
}) => {
  const view = { ...initialView, yaw: 1.1, pitch: 0.4 };
  const study = harmonicFitStudy(
    {
      center: { x: 0, y: 0, z: 0 },
      min: 0,
      max: 2 * Math.PI,
      terms: [
        {
          frequency: 2,
          cosine: { x: 2, y: 0, z: 0 },
          sine: { x: 0, y: 2, z: 0 },
        },
        {
          frequency: 3,
          cosine: { x: 0, y: 0, z: 1 },
          sine: { x: 0, y: 0, z: 0 },
        },
      ],
    },
    view,
  );
  const token = deflateRawSync(
    Buffer.from(JSON.stringify({ v: 1, notebook: "3d", study })),
  ).toString("base64url");
  await page.goto(`/?study=3d#s=${token}`);
  await expect(page.locator(".spatial-stage")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await open(page, "#spatial-animation-section");
  await expect(
    page.getByLabel("Animation camera", { exact: true }),
  ).toHaveValue("path");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("an adopted harmonic fit plays its turn and exports through WebKit WebGL and H.264", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  const stage = page.locator(".spatial-stage");
  await expect(stage).toHaveAttribute("aria-busy", "false");
  await page
    .getByRole("button", { name: "Fit into harmonic terms", exact: true })
    .click();
  const dialog = page.locator(".harmonic-fit");
  await expect(dialog).toHaveAttribute("data-pending", "false");
  await expect(dialog.locator("#journey-artwork")).toBeVisible();
  // The preview's own reveal runs in Safari's engine.
  await dialog.getByRole("button", { name: "Play animation" }).click();
  await dialog.getByRole("button", { name: "Pause", exact: true }).click();
  await dialog.getByRole("slider", { name: "Animation progress" }).fill("0.5");
  await page.getByRole("button", { name: "Adopt fitted study" }).click();
  await expect
    .poll(
      async () => JSON.parse((await stage.getAttribute("data-config"))!).format,
    )
    .toBe("harmonic");
  await expect(stage).toHaveAttribute("aria-busy", "false");
  await open(page, "#spatial-animation-section");
  await expect(
    page.getByLabel("Animation camera", { exact: true }),
  ).toHaveValue("path");
  await page.getByLabel("Duration (seconds)").fill("0.4");
  await open(page, "#spatial-export-settings");
  await page.getByLabel("Export frame rate").selectOption("15");
  await page
    .getByRole("slider", { name: "Export resolution", exact: true })
    .fill("0.5");
  const path = (await save(page))!;
  const data = probe(path);
  if (data) {
    expect(data.frames).toBe(6);
    expect(data.durations.reduce((a, b) => a + b, 0)).toBe(400);
  }
  const video = await decodeVideo(page, await readFile(path));
  expect(video.duration).toBeCloseTo(0.4, 3);
  expect(video.first.ink).toBeLessThan(video.last.ink);
});

test("the cut plane draws, exports and peels through WebKit WebGL and H.264", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await choosePreset(page, { label: "An ellipsoid hiding its centers" });
  const stage = page.locator(".spatial-stage");
  await expect(stage).toHaveAttribute("aria-busy", "false");
  await expect(page.getByRole("alert")).toHaveCount(0);
  const png = async () => {
    const image = page.waitForEvent("download");
    await exportImage(page, "PNG");
    return readFile((await (await image).path())!);
  };
  const cut = await png();
  expect([cut.readUInt32BE(16), cut.readUInt32BE(20)]).toEqual([2000, 1520]);
  const enable = page.getByRole("checkbox", { name: "Cut with a plane" });
  await enable.uncheck();
  const whole = await png();
  expect(whole.equals(cut)).toBe(false);
  await enable.check();
  expect((await png()).equals(cut)).toBe(true);
  // A peel exported as H.264 runs from the whole shell to none of it.
  await open(page, "#spatial-animation-section");
  await page.getByLabel("Animate", { exact: true }).selectOption("cut");
  await page.getByLabel("Duration (seconds)").fill("0.4");
  await open(page, "#spatial-export-settings");
  await page.getByLabel("Export frame rate").selectOption("15");
  await page
    .getByRole("slider", { name: "Export resolution", exact: true })
    .fill("0.5");
  const path = (await save(page))!;
  const data = probe(path);
  if (data) {
    expect(data.frames).toBe(6);
    expect(data.durations.reduce((a, b) => a + b, 0)).toBe(400);
  }
  const video = await decodeVideo(page, await readFile(path));
  expect(video.duration).toBeCloseTo(0.4, 3);
  expect(video.first.hash).not.toBe(video.last.hash);
});

test("see-through sheets and dashed hidden lines draw and export through WebKit WebGL and H.264", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await choosePreset(page, { label: "A Klein bottle passing through itself" });
  const stage = page.locator(".spatial-stage");
  await expect(stage).toHaveAttribute("aria-busy", "false");
  await expect(page.getByRole("alert")).toHaveCount(0);
  // WebKit renders to half-float targets, so the sheets are seen through,
  // not drawn opaque in their place.
  await expect(page.locator("#spatial-artwork")).toHaveAttribute(
    "data-sight",
    JSON.stringify({ sheets: "through", opacity: 0.3, hidden: "dashed" }),
  );
  const box = page.getByRole("group", { name: "See through" });
  await expect(box.getByText(/cannot draw see-through/)).toHaveCount(0);
  const png = async () => {
    const image = page.waitForEvent("download");
    await exportImage(page, "PNG");
    return readFile((await (await image).path())!);
  };
  const seen = await png();
  expect([seen.readUInt32BE(16), seen.readUInt32BE(20)]).toEqual([2000, 1520]);
  const sheets = box.getByLabel("Sheets", { exact: true });
  await sheets.selectOption("opaque");
  const opaque = await png();
  expect(opaque.equals(seen)).toBe(false);
  await sheets.selectOption("through");
  expect((await png()).equals(seen)).toBe(true);
  await open(page, "#spatial-animation-section");
  await page.getByLabel("Animate", { exact: true }).selectOption("reveal");
  await page.getByLabel("Duration (seconds)").fill("0.4");
  await open(page, "#spatial-export-settings");
  await page.getByLabel("Export frame rate").selectOption("15");
  await page
    .getByRole("slider", { name: "Export resolution", exact: true })
    .fill("0.5");
  const path = (await save(page))!;
  const data = probe(path);
  if (data) expect(data.frames).toBe(6);
  const video = await decodeVideo(page, await readFile(path));
  expect(video.duration).toBeCloseTo(0.4, 3);
  expect(video.first.hash).not.toBe(video.last.hash);
});

test("riding a ray draws in perspective and exports through WebKit WebGL and H.264", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await choosePreset(page, { label: "Riding a ray through coma" });
  const stage = page.locator(".spatial-stage");
  await expect(stage).toHaveAttribute("aria-busy", "false");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await open(page, "#spatial-animation-section");
  await expect(
    page.getByLabel("Animation camera", { exact: true }),
  ).toHaveValue("ride");
  await page.getByRole("button", { name: "Play animation" }).click();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page.getByRole("slider", { name: "Animation progress" }).fill("0.1");
  await expect(stage).toHaveAttribute("data-progress", "0.1");
  const view = JSON.parse(
    (await page.locator("#spatial-artwork").getAttribute("data-view"))!,
  );
  expect(view.lens.projection).toBe("perspective");
  // The shaded still has ink wherever the line drawing's visible mirror
  // curves are: WebKit's vertex shader projects as scene.ts does.
  const svgFile = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export image", exact: true }).click();
  await page
    .getByRole("menuitem", { name: "Lines (SVG) · visible only, sampled" })
    .click();
  const svg = (await readFile((await (await svgFile).path())!)).toString();
  const group = svg.match(/<g id="curves"[^>]*>(.*?)<\/g>/)![1];
  const points: [number, number][] = [];
  for (const d of group.matchAll(/ d="([^"]*)"/g))
    for (const line of d[1].split(/(?=M)/).filter(Boolean)) {
      const v = [...line.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map(
        (m) => [+m[1], +m[2]] as const,
      );
      for (let k = 1; k < v.length; k++) {
        const [a, b] = [v[k - 1], v[k]];
        const n = Math.floor(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4);
        for (let m = 0; m < n; m++) {
          const x = a[0] + ((b[0] - a[0]) * m) / n,
            y = a[1] + ((b[1] - a[1]) * m) / n;
          if (x > 4 && x < 1996 && y > 4 && y < 1516) points.push([x, y]);
        }
      }
    }
  expect(points.length).toBeGreaterThan(200);
  const image = page.waitForEvent("download");
  await exportImage(page, "PNG");
  const png = await readFile((await (await image).path())!);
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([2000, 1520]);
  const agreement = await page.evaluate(
    async ([input, at]) => {
      const picture = new Image();
      picture.src = `data:image/png;base64,${input}`;
      await picture.decode();
      const c = document.createElement("canvas");
      c.width = picture.width;
      c.height = picture.height;
      const g = c.getContext("2d")!;
      g.drawImage(picture, 0, 0);
      const data = g.getImageData(0, 0, c.width, c.height).data;
      const inked = (x: number, y: number) => {
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const i = 4 * ((Math.round(y) + dy) * c.width + Math.round(x) + dx);
            if (
              Math.abs(data[i] - data[0]) +
                Math.abs(data[i + 1] - data[1]) +
                Math.abs(data[i + 2] - data[2]) >
              30
            )
              return true;
          }
        return false;
      };
      return at.filter(([x, y]) => inked(x, y)).length / at.length;
    },
    [png.toString("base64"), points] as const,
  );
  expect(agreement).toBeGreaterThan(0.9);
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await page.getByLabel("Duration (seconds)").fill("0.4");
  await open(page, "#spatial-export-settings");
  await page.getByLabel("Export frame rate").selectOption("15");
  await page
    .getByRole("slider", { name: "Export resolution", exact: true })
    .fill("0.5");
  const path = (await save(page))!;
  const data = probe(path);
  if (data) expect(data.frames).toBe(6);
  const video = await decodeVideo(page, await readFile(path));
  expect(video.duration).toBeCloseTo(0.4, 3);
  expect(video.first.hash).not.toBe(video.last.hash);
});

test("the manual camera draws through a perspective lens in WebKit WebGL", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await choosePreset(page, { label: "A spiral stair, down its well" });
  const stage = page.locator(".spatial-stage");
  await expect(stage).toHaveAttribute("aria-busy", "false");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByLabel("Projection", { exact: true })).toHaveValue(
    "wide",
  );
  await expect(stage.locator(".plot-meta > span")).toHaveText(
    /^Drag to orbit · /,
  );
  // The shaded still has ink wherever the line drawing's visible curve and
  // rulings are: WebKit's vertex shader projects through the manual lens as
  // scene.ts does.
  const svgFile = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export image", exact: true }).click();
  await page
    .getByRole("menuitem", { name: "Lines (SVG) · visible only, sampled" })
    .click();
  const svg = (await readFile((await (await svgFile).path())!)).toString();
  expect(svg).toContain('"projection":"wide"');
  const points: [number, number][] = [];
  for (const layer of ["base", "rulings"]) {
    const group = svg.match(new RegExp(`<g id="${layer}"[^>]*>(.*?)</g>`))![1];
    for (const d of group.matchAll(/ d="([^"]*)"/g))
      for (const line of d[1].split(/(?=M)/).filter(Boolean)) {
        const v = [...line.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map(
          (m) => [+m[1], +m[2]] as const,
        );
        for (let k = 1; k < v.length; k++) {
          const [a, b] = [v[k - 1], v[k]];
          const n = Math.floor(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4);
          for (let m = 0; m < n; m++) {
            const x = a[0] + ((b[0] - a[0]) * m) / n,
              y = a[1] + ((b[1] - a[1]) * m) / n;
            if (x > 4 && x < 1996 && y > 4 && y < 1516) points.push([x, y]);
          }
        }
      }
  }
  expect(points.length).toBeGreaterThan(200);
  const image = page.waitForEvent("download");
  await exportImage(page, "PNG");
  const png = await readFile((await (await image).path())!);
  const agreement = await page.evaluate(
    async ([input, at]) => {
      const picture = new Image();
      picture.src = `data:image/png;base64,${input}`;
      await picture.decode();
      const c = document.createElement("canvas");
      c.width = picture.width;
      c.height = picture.height;
      const g = c.getContext("2d")!;
      g.drawImage(picture, 0, 0);
      const data = g.getImageData(0, 0, c.width, c.height).data;
      const inked = (x: number, y: number) => {
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const i = 4 * ((Math.round(y) + dy) * c.width + Math.round(x) + dx);
            if (
              Math.abs(data[i] - data[0]) +
                Math.abs(data[i + 1] - data[1]) +
                Math.abs(data[i + 2] - data[2]) >
              30
            )
              return true;
          }
        return false;
      };
      return at.filter(([x, y]) => inked(x, y)).length / at.length;
    },
    [png.toString("base64"), points] as const,
  );
  expect(agreement).toBeGreaterThan(0.9);
});

// Strokes need instanced drawing, which WebKit's WebGL offers: a bold
// curve is drawn its weight wide, a share of the page, in a still.
test("line weights draw strokes in WebKit WebGL", async ({ page }) => {
  await page.goto("/?study=3d");
  await choosePreset(page, { label: "An engraved trefoil tube" });
  const art = page.locator("#spatial-artwork");
  await expect(art).toHaveAttribute("data-strokes", '{"weight":"bold"}');
  const study = {
    config: {
      ...structuredClone(spatialPresets[0].config),
      format: "parametric",
      curve: {
        x: "2*cos(t)",
        y: "2*sin(t)",
        z: "0",
        a: 1,
        min: 0,
        max: 2 * Math.PI,
      },
    },
    layers: Object.fromEntries(
      Object.keys(defaultLayers).map((k) => [k, false]),
    ),
    view: { yaw: 0, pitch: 0, zoom: 1, panX: 0, panY: 0 },
    animation: { mode: "reveal", camera: "hold", duration: 10, tracks: [] },
    sight: { ...defaultSight, weight: "bold" },
  };
  await page.goto(
    `/?study=3d#s=${deflateRawSync(
      Buffer.from(JSON.stringify({ v: 1, notebook: "3d", study })),
    ).toString("base64url")}`,
  );
  await expect(page.locator(".spatial-stage")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await expect(art).toHaveAttribute("data-strokes", '{"weight":"bold"}');
  const image = page.waitForEvent("download");
  await exportImage(page, "PNG");
  const png = await readFile((await (await image).path())!);
  const ground = palette.background[0].map((v) => v * 255),
    ink = lineColor(2, 0, false).map((v) => v * 255);
  const width = await page.evaluate(
    async ([input, ink, ground]) => {
      const picture = new Image();
      picture.src = `data:image/png;base64,${input}`;
      await picture.decode();
      const c = document.createElement("canvas");
      c.width = picture.width;
      c.height = picture.height;
      const g = c.getContext("2d")!;
      g.drawImage(picture, 0, 0);
      // The circle's leftmost point is on the middle row, its tangent
      // vertical: each pixel's share of the way to the curve's color.
      const row = g.getImageData(0, c.height >> 1, c.width >> 1, 1).data;
      const d = [0, 1, 2].map((k) => ink[k] - ground[k]);
      const dd = d.reduce((s, v) => s + v * v, 0);
      let sum = 0;
      for (let i = 0; i < row.length; i += 4) {
        let dot = 0;
        for (let k = 0; k < 3; k++) dot += (row[i + k] - ground[k]) * d[k];
        sum += Math.max(0, Math.min(1, dot / dd));
      }
      return sum;
    },
    [png.toString("base64"), ink, ground] as const,
  );
  const want = strokeWidth({ ink: 2 }, "bold", { width: 2000, height: 1520 })!;
  console.log("WebKit bold stroke", { want, width });
  expect(Math.abs(width - want)).toBeLessThan(0.15 * want);
});

// An iterated map's density is a PNG embedded in the SVG; drawing that SVG
// to a canvas must keep it and must not taint the canvas.
test("PNG export keeps an iterated map's embedded density in WebKit", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("#artwork")).toBeVisible();
  await choosePreset(page, { label: "Clifford attractor" });
  await expect(page.getByTestId("attractor-density")).toHaveCount(1);
  await expect(page.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const download = page.waitForEvent("download");
  await exportImage(page, "PNG");
  const bytes = await readFile((await (await download).path())!);
  const shaded = await page.evaluate(async (png) => {
    const bitmap = await createImageBitmap(
      new Blob([new Uint8Array(png)], { type: "image/png" }),
    );
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
    let n = 0;
    for (let i = 0; i < data.length; i += 4)
      if (data[i] !== data[0] || data[i + 1] !== data[1]) n++;
    return n / (data.length / 4);
  }, pageBytes(bytes));
  expect(shaded).toBeGreaterThan(0.1);
});

for (const name of ["A sphere in passing", "A ring in passing"])
  test(`curved 4D ${name} renders and exports through WebKit`, async ({
    page,
  }) => {
    await page.goto("/?study=4d");
    await choosePreset(page, { label: name });
    await expect(page.locator(".tesseract-stage")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    await expect(page.getByRole("alert")).toHaveCount(0);
    const image = page.waitForEvent("download");
    await exportImage(page, "PNG");
    const bytes = await readFile((await (await image).path())!);
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([
      2000, 1520,
    ]);
    await page.getByLabel("Duration (seconds)").fill(".4");
    await open(page, "#shape-export-settings");
    await page.getByLabel("Export frame rate").selectOption("15");
    await page
      .getByRole("slider", { name: "Export resolution", exact: true })
      .fill("0.5");
    const path = (await save(page))!;
    const data = probe(path);
    if (data) {
      expect(data.frames).toBe(6);
      expect(data.durations.reduce((a, b) => a + b, 0)).toBe(400);
    }
    const video = await decodeVideo(page, await readFile(path));
    expect(video.duration).toBeCloseTo(0.4, 3);
    const coverage = frameCoverage(path, 500, 380);
    if (coverage) {
      console.log("WebKit curved decoded coverage", coverage);
      expect(coverage[0]).toBeLessThan(0.001);
      expect(coverage.at(-1)!).toBeLessThan(0.001);
      expect(coverage[2]).toBeGreaterThan(0.005);
    }
  });

for (const mode of ["reference", "lifted"])
  test(`localized lift ${mode} renders and exports through WebKit`, async ({
    page,
  }) => {
    await page.goto("/?study=4d");
    await choosePreset(page, { label: "The missing middle" });
    const settle = () =>
      expect(page.locator(".tesseract-stage")).toHaveAttribute(
        "aria-busy",
        "false",
      );
    await settle();
    await page
      .getByRole("combobox", { name: "View operation", exact: true })
      .selectOption(mode);
    await settle();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.locator("#tesseract-artwork text")).toHaveCount(0);
    await page
      .getByRole("checkbox", { name: "Missing-region guide", exact: true })
      .check();
    if (mode === "lifted")
      await page
        .getByRole("checkbox", { name: "Displacement connectors", exact: true })
        .check();
    const image = page.waitForEvent("download");
    await exportImage(page, "PNG");
    const bytes = await readFile((await (await image).path())!);
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([
      2000, 1520,
    ]);
    await page.getByLabel("Duration (seconds)").fill(".4");
    await open(page, "#shape-export-settings");
    await page.getByLabel("Export frame rate").selectOption("15");
    await page
      .getByRole("slider", { name: "Export resolution", exact: true })
      .fill("0.5");
    const path = (await save(page))!,
      data = probe(path);
    if (data) {
      expect(data.frames).toBe(6);
      expect(data.durations.reduce((a, b) => a + b, 0)).toBe(400);
    }
    const video = await decodeVideo(page, await readFile(path));
    expect(video.duration).toBeCloseTo(0.4, 3);
    expect(video.first.hash).not.toBe(video.last.hash);
  });

for (const name of ["Rings from a sphere", "Tori between two circles"])
  test(`spherical weave ${name} renders and exports through WebKit`, async ({
    page,
  }) => {
    await page.goto("/?study=4d");
    await choosePreset(page, { label: name });
    const settle = () =>
      expect(page.locator(".tesseract-stage")).toHaveAttribute(
        "aria-busy",
        "false",
      );
    await settle();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.locator("#tesseract-artwork text")).toHaveCount(0);
    await expect(
      page.locator('#tesseract-artwork path[data-role="window"]'),
    ).toHaveCount(3);
    const image = page.waitForEvent("download");
    await exportImage(page, "PNG");
    const bytes = await readFile((await (await image).path())!);
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([
      2000, 1520,
    ]);
    // A full rotation returns to its start; the latitude sweep does not.
    await page
      .getByRole("combobox", { name: "Animate", exact: true })
      .selectOption("latitude");
    await page.getByLabel("Duration (seconds)").fill(".4");
    await open(page, "#shape-export-settings");
    await page.getByLabel("Export frame rate").selectOption("15");
    await page
      .getByRole("slider", { name: "Export resolution", exact: true })
      .fill("0.5");
    const path = (await save(page))!,
      data = probe(path);
    if (data) {
      expect(data.frames).toBe(6);
      expect(data.durations.reduce((a, b) => a + b, 0)).toBe(400);
    }
    const video = await decodeVideo(page, await readFile(path));
    expect(video.duration).toBeCloseTo(0.4, 3);
    expect(video.first.hash).not.toBe(video.last.hash);
  });

for (const mode of ["shadow", "diagram"])
  test(`shell bypass ${mode} renders and exports through WebKit`, async ({
    page,
  }) => {
    await page.goto("/?study=4d");
    await choosePreset(page, { label: "Beside the wall" });
    const settle = () =>
      expect(page.locator(".tesseract-stage")).toHaveAttribute(
        "aria-busy",
        "false",
      );
    await settle();
    await page
      .getByRole("combobox", { name: "View operation", exact: true })
      .selectOption(mode);
    await settle();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.locator("#tesseract-artwork text")).toHaveCount(0);
    await page
      .getByRole("checkbox", { name: "Comparison points", exact: true })
      .check();
    const image = page.waitForEvent("download");
    await exportImage(page, "PNG");
    const bytes = await readFile((await (await image).path())!);
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([
      2000, 1520,
    ]);
    await page.getByLabel("Duration (seconds)").fill(".4");
    await open(page, "#shape-export-settings");
    await page.getByLabel("Export frame rate").selectOption("15");
    await page
      .getByRole("slider", { name: "Export resolution", exact: true })
      .fill("0.5");
    const path = (await save(page))!,
      data = probe(path);
    if (data) {
      expect(data.frames).toBe(6);
      expect(data.durations.reduce((a, b) => a + b, 0)).toBe(400);
    }
    const video = await decodeVideo(page, await readFile(path));
    expect(video.duration).toBeCloseTo(0.4, 3);
    expect(video.first.hash).not.toBe(video.last.hash);
  });

for (const width of [1440, 390])
  test(`paired bypass ${width}px exports synchronized geometry through WebKit`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/?study=4d");
    await choosePreset(page, { label: "Beside the wall" });
    const settle = () =>
      expect(page.locator(".tesseract-stage")).toHaveAttribute(
        "aria-busy",
        "false",
      );
    await settle();
    await page
      .getByRole("combobox", { name: "View operation", exact: true })
      .selectOption("paired");
    await settle();
    await expect(
      page.locator("#tesseract-artwork svg[data-representation]"),
    ).toHaveCount(2);
    await expect(page.locator("#tesseract-artwork text")).toHaveCount(0);
    await page
      .getByRole("spinbutton", { name: "Duration (seconds)" })
      .fill(".4");
    await open(page, "#shape-export-settings");
    await page.getByLabel("Export frame rate").selectOption("15");
    await page
      .getByRole("slider", { name: "Export resolution", exact: true })
      .fill("0.5");
    const path = (await save(page))!,
      data = probe(path);
    if (data) {
      expect([data.width, data.height, data.frames]).toEqual(
        width > 700 ? [1000, 380, 6] : [500, 760, 6],
      );
      expect(data.durations.reduce((a, b) => a + b, 0)).toBe(400);
    }
    const video = await decodeVideo(page, await readFile(path));
    expect(video.duration).toBeCloseTo(0.4, 3);
    expect(video.first.hash).not.toBe(video.last.hash);
  });

test("flower controls, pole selection and paired still work after click and blur in WebKit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?study=4d");
  await choosePreset(page, { label: "A flower below, a bouquet above" });
  const settle = () =>
    expect(page.locator(".tesseract-stage")).toHaveAttribute(
      "aria-busy",
      "false",
    );
  await settle();
  const amp = page.getByRole("textbox", {
    name: "Flower amplitude A",
    exact: true,
  });
  await amp.fill("pi/4");
  await page
    .getByRole("button", { name: "About Flower amplitude A", exact: true })
    .click();
  await settle();
  const petals = page.getByRole("spinbutton", { name: "Petals", exact: true });
  await petals.fill("8");
  await page
    .getByRole("spinbutton", { name: "Fibers on the flower", exact: true })
    .fill("32");
  await settle();
  await page
    .getByRole("spinbutton", { name: "Selected fiber", exact: true })
    .fill("17");
  await settle();
  await expect(
    page.locator(
      'svg[data-representation="base"] [data-correspondence="moving"]',
    ),
  ).toHaveAttribute("data-sample", "16");
  await expect(page.getByRole("alert")).toHaveCount(0);
  for (const v of Object.values(namedViews)) {
    await page
      .getByRole("group", { name: "Named views", exact: true })
      .getByRole("button", { name: v.label, exact: true })
      .click();
    await expect
      .poll(async () => {
        const meta = JSON.parse(
          (await page.locator("#tesseract-artwork > desc").textContent())!,
        );
        return meta.views.map((p: any) => ({
          yaw: p.view.yaw,
          pitch: p.view.pitch,
        }));
      })
      .toEqual(
        [0, 1].map(() => ({
          yaw: expect.closeTo(v.yaw, 12),
          pitch: expect.closeTo(v.pitch, 12),
        })),
      );
  }
  const download = page.waitForEvent("download");
  await exportImage(page, "SVG");
  const svg = await readFile((await (await download).path())!, "utf8");
  expect(svg).toContain('data-representation="base"');
  expect(svg).toContain('data-representation="stereo"');
  expect(svg).not.toMatch(/<text|<foreignObject/);
  await page
    .getByRole("combobox", { name: "Base path", exact: true })
    .selectOption("latitude");
  await settle();
  await expect(amp).toHaveCount(0);
});

// The polygon's vertex fields commit on blur and its buttons act on click,
// though Safari does not focus a clicked button.
test("a Hopf polygon's vertices edit, add and remove after click and blur in WebKit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?study=4d");
  await choosePreset(page, { label: "A flower below, a bouquet above" });
  const stage = page.locator(".tesseract-stage");
  const settle = () => expect(stage).toHaveAttribute("aria-busy", "false");
  const config = async () =>
    JSON.parse((await page.locator("#tesseract-artwork > desc").textContent())!)
      .config;
  await settle();
  await page
    .getByRole("combobox", { name: "Base path", exact: true })
    .selectOption("polygon");
  await settle();
  expect((await config()).weave.vertices).toEqual([
    { u: 0, v: 0 },
    { u: Math.PI / 2, v: 0 },
    { u: 0, v: Math.PI / 2 },
  ]);
  const v2 = page.getByRole("textbox", { name: "Vertex 2 v", exact: true });
  await v2.click();
  await v2.fill("-pi/8");
  await v2.blur();
  await settle();
  expect((await config()).weave.vertices[1].v).toBe(-Math.PI / 8);
  await page.getByRole("button", { name: "Add a vertex", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Vertex 4 u", exact: true }),
  ).toBeVisible();
  await settle();
  await page
    .getByRole("button", { name: "Remove vertex 1", exact: true })
    .click();
  await settle();
  const vertices = (await config()).weave.vertices;
  expect(vertices).toHaveLength(3);
  expect(vertices[0].v).toBe(-Math.PI / 8);
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(
    JSON.parse(
      (await page
        .locator('svg[data-representation="base"] > desc')
        .textContent())!,
    ).weave.correspondence,
  ).toMatchObject({ path: "polygon", sides: 3 });
});

// The neighborhood's choice and fields commit on change and blur, and a
// tap on the base sphere moves it, in Safari's engine on a phone layout.
test("a Hopf neighborhood opens, edits and moves after click and blur in WebKit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?study=4d");
  await choosePreset(page, { label: "A Lissajous path, a woven bouquet" });
  const stage = page.locator(".tesseract-stage");
  const settle = () => expect(stage).toHaveAttribute("aria-busy", "false");
  const config = async () =>
    JSON.parse((await page.locator("#tesseract-artwork > desc").textContent())!)
      .config;
  const neighborhood = async () =>
    JSON.parse(
      (await page
        .locator('svg[data-representation="base"] > desc')
        .textContent())!,
    ).weave.correspondence.neighborhood;
  await settle();
  await page
    .getByRole("combobox", { name: "Fiber sampling", exact: true })
    .selectOption("neighborhood");
  await settle();
  expect((await neighborhood()).fibers).toBe(17);
  const width = page.getByRole("textbox", {
    name: "Neighborhood width",
    exact: true,
  });
  await width.click();
  await width.fill("1/4");
  await width.blur();
  const nearby = page.getByRole("spinbutton", {
    name: "Fibers in the neighborhood",
    exact: true,
  });
  await nearby.click();
  await nearby.fill("9");
  await nearby.blur();
  await settle();
  expect((await config()).weave).toMatchObject({
    sampling: "neighborhood",
    width: 0.25,
    nearby: 9,
  });
  expect(await neighborhood()).toMatchObject({ width: 0.25, fibers: 9 });
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page
    .locator('svg[data-representation="base"] g[data-sample="3"]')
    .click();
  await settle();
  expect((await config()).weave.selected).toBe(3);
  await page
    .getByRole("combobox", { name: "Fiber sampling", exact: true })
    .selectOption("path");
  await settle();
  await expect(width).toHaveCount(0);
});

// Carrying a marked point turns on by a tap on its checkbox, its phase
// commits on blur, and unchecking drops the point, in Safari's engine on a
// phone layout.
test("a carried Hopf point turns on, edits and turns off after click and blur in WebKit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?study=4d");
  await choosePreset(page, { label: "A circle over every point" });
  const stage = page.locator(".tesseract-stage");
  const settle = () => expect(stage).toHaveAttribute("aria-busy", "false");
  const config = async () =>
    JSON.parse((await page.locator("#tesseract-artwork > desc").textContent())!)
      .config;
  const carried = page.locator(
    'svg[data-representation="stereo"] [data-role="marked"]',
  );
  await settle();
  const check = page.getByRole("checkbox", {
    name: "Carry a marked point",
    exact: true,
  });
  await check.click();
  await settle();
  await expect(check).toBeChecked();
  await expect(carried).toHaveCount(1);
  const phase = page.getByRole("textbox", {
    name: "Starting phase φ₀",
    exact: true,
  });
  await phase.click();
  await phase.fill("pi/2");
  await phase.blur();
  await settle();
  expect((await config()).weave).toMatchObject({
    transport: true,
    phase: Math.PI / 2,
  });
  await expect(page.getByRole("alert")).toHaveCount(0);
  await check.click();
  await settle();
  await expect(check).not.toBeChecked();
  await expect(phase).toHaveCount(0);
  await expect(carried).toHaveCount(0);
  expect("transport" in (await config()).weave).toBe(false);
});

test("the harmonic fit returns focus to its entry by click and by keyboard in WebKit", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await expect(page.locator(".spatial-stage")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const entry = page.getByRole("button", {
    name: "Fit into harmonic terms",
    exact: true,
  });
  const dialog = page.locator(".harmonic-fit");
  const back = page.getByRole("button", { name: "Return to study" });
  // Safari does not focus a clicked button; the excursion still takes focus
  // and restores it.
  await entry.click();
  await expect(dialog).toBeVisible();
  await expect(back).toBeFocused();
  await back.click();
  await expect(dialog).toHaveCount(0);
  await expect(entry).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await expect(back).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(entry).toBeFocused();
  // A scalar still being entered settles before the excursion begins.
  const radius = page.getByRole("textbox", {
    name: "Major radius R",
    exact: true,
  });
  await radius.fill("3");
  await entry.click();
  await expect(dialog).toHaveAttribute("data-pending", "false");
  const fit = JSON.parse((await dialog.getAttribute("data-fit"))!);
  expect(fit.curve.terms[0].cosine.x).toBe(3);
  await back.click();
  await expect(radius).toHaveValue("3");
});

test("an open spatial curve closes by click and by keyboard in WebKit", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await choosePreset(page, { label: "Helix · a ribbon staircase" });
  await expect(page.locator(".spatial-stage")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const entry = page.getByRole("button", {
    name: "Fit into harmonic terms",
    exact: true,
  });
  const dialog = page.locator(".harmonic-fit");
  const close = dialog.getByRole("button", {
    name: "Close outline",
    exact: true,
  });
  const adopt = page.getByRole("button", { name: "Adopt fitted study" });
  // Safari does not focus a clicked button: the click still closes, and
  // Escape still leaves for the entry.
  // The closed fit, or the reason the dialog shows for having none: once it
  // settled with no fit, and the wait could not say why (#634).
  const closedFit = () =>
    expect
      .poll(
        async () =>
          /"joined"/.test((await dialog.getAttribute("data-fit")) ?? "")
            ? "fitted"
            : (await dialog.getByRole("alert").allTextContents()).join(" ") ||
              "no fit yet",
        { message: "the closed outline's fit" },
      )
      .toBe("fitted");
  await entry.click();
  await expect(dialog).toHaveAttribute("data-open", "true");
  await expect(adopt).toBeDisabled();
  await close.click();
  await closedFit();
  await expect(adopt).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(entry).toBeFocused();
  // By keyboard, focus stays on the button its own press made unavailable.
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveAttribute("data-open", "true");
  await close.focus();
  await page.keyboard.press("Enter");
  await closedFit();
  await expect(close).toBeFocused();
  await expect(close).toHaveAttribute("aria-disabled", "true");
});

test("WebKit opens a study link made elsewhere and copies its own", async ({
  page,
}) => {
  // Encoded by Node's zlib, as another browser's deflate-raw stream would be.
  const { deflateRawSync } = await import("node:zlib");
  const { presets } = await import("../web/presets");
  const config = structuredClone(presets[1].config);
  config.curve.a = 1.25;
  const token = deflateRawSync(
    Buffer.from(
      JSON.stringify({
        v: 1,
        notebook: "2d",
        study: { config, bounds: { min: "0", max: "2*pi" } },
      }),
    ),
  ).toString("base64url");
  await page.goto(`/#s=${token}`);
  await expect(page.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await expect(page.getByRole("alert")).toHaveCount(0);
  const shown = JSON.parse(
    (await page.locator("#artwork desc").textContent())!,
  );
  expect(shown.curve.a).toBe(1.25);
  expect(new URL(page.url()).hash).toBe("");
  // Its own encoder round-trips through its decoder.
  const reopened = await page.evaluate(async () => {
    const stream = new Blob([new TextEncoder().encode('{"v":1}')])
      .stream()
      .pipeThrough(new CompressionStream("deflate-raw"))
      .pipeThrough(new DecompressionStream("deflate-raw"));
    return new Response(stream).text();
  });
  expect(reopened).toBe('{"v":1}');
});

// iOS WebKit ignores padding and height on a select drawn natively, so it
// shrank to about 21 px and clipped its text until tapped. Every select, in
// every notebook, must keep the fields' 36 px and padding on a phone.
// This file already runs in WebKit, so only the phone's viewport, scale,
// touch and mobile layout are taken from the device.
const { defaultBrowserType: _, ...iPhone } = devices["iPhone 16 Pro Max"];
test.describe("on an iPhone", () => {
  test.use(iPhone);
  test("the harmonic fit's sampling help and view controls leave the study alone", async ({
    page,
  }) => {
    await page.goto("/?study=3d");
    await expect(page.locator(".spatial-stage")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    await page
      .getByRole("button", { name: "Fit into harmonic terms", exact: true })
      .click();
    const dialog = page.locator(".harmonic-fit");
    await expect(dialog).toHaveAttribute("data-pending", "false");
    const chosen = await dialog.getAttribute("data-fit");
    // The two choices keep their places as the help opens beneath them.
    const choices = [
      page.getByRole("radio", { name: /Source parameter/ }),
      page.getByRole("radio", { name: /Even pace/ }),
    ];
    const where = () => Promise.all(choices.map((c) => c.boundingBox()));
    const before = await where();
    await page.getByRole("button", { name: /how the source is sampled/ }).tap();
    await expect(dialog.getByText(/can recover a finite sum/)).toBeVisible();
    expect(await where()).toEqual(before);
    // The named views and Reset view turn the drawing and nothing else.
    const art = dialog.locator("#journey-artwork");
    await expect(art).toBeVisible();
    const pixels = () => art.evaluate((c: HTMLCanvasElement) => c.toDataURL());
    const opening = await pixels();
    const front = dialog.getByRole("button", { name: "Front", exact: true });
    await front.scrollIntoViewIfNeeded();
    await front.tap();
    await expect.poll(pixels).not.toBe(opening);
    await dialog.getByRole("button", { name: "Reset view" }).tap();
    await expect.poll(pixels).toBe(opening);
    expect(await dialog.getAttribute("data-fit")).toBe(chosen);
  });

  for (const [study, setup] of [
    ["2d", async () => {}],
    [
      "3d",
      async (page: Page) =>
        page.getByRole("checkbox", { name: "Cut with a plane" }).check(),
    ],
    ["4d", async () => {}],
  ] as const)
    test(`every ${study} select keeps the fields' height`, async ({ page }) => {
      await page.goto(`/?study=${study}`);
      await expect(page.locator("select:visible").first()).toBeVisible();
      await setup(page);
      const selects = await page
        .locator(".app:visible select")
        .evaluateAll((els) =>
          els
            .filter((e) => (e as HTMLElement).offsetParent !== null)
            .map((e) => {
              const s = getComputedStyle(e);
              return {
                name: e.getAttribute("aria-label") ?? e.id ?? "",
                height: Math.round(e.getBoundingClientRect().height),
                padding: s.paddingTop,
              };
            }),
        );
      expect(selects.length).toBeGreaterThan(1);
      for (const s of selects) {
        expect(s.height, s.name).toBeGreaterThanOrEqual(36);
        expect(s.padding, s.name).toBe("7px");
      }
    });

  // A notebook's drawings take touches with nothing to switch on first:
  // the phone navigation offers Drawing and Controls only, every drawing
  // that takes touches tells Safari so, and face-on views stacked upright
  // keep a band of page a finger can swipe (44px) between them.
  test("notebook drawings own their touches with no mode to enter", async ({
    page,
  }) => {
    for (const [path, preset, selector] of [
      ["/", null, "#artwork"],
      [
        "/?study=3d",
        "A rippling rose's mirror images, face on",
        "#spatial-artwork, .plane-view",
      ],
      ["/?study=4d", null, "#tesseract-artwork"],
      ["/?study=4d", "A circle over every point", ".tesseract-panel"],
    ] as const) {
      await page.goto(path);
      if (preset) await choosePreset(page, { label: preset });
      const nav = page.getByRole("navigation", { name: "Notebook sections" });
      await expect(nav.getByRole("button")).toHaveText(["Drawing", "Controls"]);
      const drawings = page.locator(`.app:visible :is(${selector})`);
      // Go to the drawing once the study has drawn: views that arrive later
      // would otherwise let scroll anchoring hold the focused Examples
      // button in place and carry the drawing out of view (#632).
      if (preset) await expect.poll(() => drawings.count()).toBeGreaterThan(1);
      await expect(
        page.locator(".app:visible [aria-busy]").first(),
      ).toHaveAttribute("aria-busy", "false");
      await nav.getByRole("button", { name: "Drawing", exact: true }).tap();
      await expect(drawings.first()).toBeInViewport();
      const boxes = await drawings.evaluateAll((all) =>
        all.map((e) => ({
          touch: getComputedStyle(e).touchAction,
          top: e.getBoundingClientRect().top,
          bottom: e.getBoundingClientRect().bottom,
        })),
      );
      expect(boxes.map((b) => b.touch)).toEqual(boxes.map(() => "none"));
      if (selector.includes("plane-view")) {
        expect(boxes.length).toBeGreaterThan(1);
        for (let i = 1; i < boxes.length; i++)
          expect(boxes[i].top - boxes[i - 1].bottom).toBeGreaterThanOrEqual(44);
      }
    }
  });
});

// After a preset, focus is back on the Examples button below the drawing.
// When the study's views arrive after a tap on Drawing, WebKit's scroll
// anchoring held that button in place and carried the drawing out of view
// (#632). Drawing keeps the page where it put it until the reader moves.
test.describe("on an iPhone, a study arriving after Drawing", () => {
  test.use(iPhone);
  test("leaves the page at the drawing", async ({ page }) => {
    await page.addInitScript(() => {
      const send = Worker.prototype.postMessage;
      const held: [Worker, unknown[]][] = [];
      let holding = false;
      (window as any).holdWorker = () => (holding = true);
      (window as any).releaseWorker = () => {
        holding = false;
        for (const [worker, args] of held.splice(0))
          send.apply(worker, args as Parameters<typeof send>);
      };
      Worker.prototype.postMessage = function (...args: unknown[]) {
        if (holding) held.push([this, args]);
        else send.apply(this, args as Parameters<typeof send>);
      };
    });
    await page.goto("/?study=3d");
    const stage = page.locator(".app:visible .spatial-stage");
    await expect(stage).toHaveAttribute("aria-busy", "false");
    await page.evaluate(() => (window as any).holdWorker());
    await choosePreset(page, {
      label: "A rippling rose's mirror images, face on",
    });
    await expect(stage).toHaveAttribute("aria-busy", "true");
    const nav = page.getByRole("navigation", { name: "Notebook sections" });
    await nav.getByRole("button", { name: "Drawing", exact: true }).tap();
    const at = await page.evaluate(() => scrollY);
    const drawings = page.locator(
      ".app:visible :is(#spatial-artwork, .plane-view)",
    );
    await page.evaluate(() => (window as any).releaseWorker());
    await expect.poll(() => drawings.count()).toBeGreaterThan(1);
    await expect(stage).toHaveAttribute("aria-busy", "false");
    await page.evaluate(
      () =>
        new Promise((done) => requestAnimationFrame(() => setTimeout(done))),
    );
    expect(await page.evaluate(() => scrollY)).toBe(at);
    await expect(drawings.first()).toBeInViewport();
    // The reader's next touch gives the page back to the browser's
    // anchoring.
    await expect(
      page.locator(".app:visible main[data-hold-drawing]"),
    ).toHaveCount(1);
    await page.locator(".app:visible aside").tap({ position: { x: 4, y: 4 } });
    await expect(page.locator("main[data-hold-drawing]")).toHaveCount(0);
  });
});

// Safari does not focus a button it clicks, so pressing the palette button
// while its menu is open blurs the focused item to nothing first.
test("the palette button closes its open menu in WebKit", async ({ page }) => {
  await page.goto("/");
  const button = page.getByRole("button", {
    name: "Color scheme",
    exact: true,
  });
  const menu = page.getByRole("menu", { name: "Color scheme", exact: true });
  await button.click();
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitemradio").first()).toBeFocused();
  await button.click();
  await expect(menu).toHaveCount(0);
  await expect(button).toHaveAttribute("aria-expanded", "false");
  // And opens it again on the next press.
  await button.click();
  await expect(menu).toBeVisible();
});

test("a receiver view inset draws and exports through WebKit", async ({
  page,
}) => {
  await page.goto("/?study=3d");
  await choosePreset(page, { label: "A glass dome's luminous ring, close up" });
  const stage = page.locator(".spatial-stage");
  await expect(stage).toHaveAttribute("aria-busy", "false");
  await expect(page.getByTestId("rays-note")).toContainText("inset");
  await expect(page.getByRole("alert")).toHaveCount(0);
  const download = page.waitForEvent("download");
  await exportImage(page, "PNG");
  const bytes = await readFile((await (await download).path())!);
  expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([
    2000, 1520,
  ]);
  const option = page.getByRole("checkbox", {
    name: "Refine the receiver to the view",
    exact: true,
  });
  await option.uncheck();
  await expect(stage).toHaveAttribute("aria-busy", "false");
  await expect(page.getByTestId("rays-note")).not.toContainText("inset");
});

test("easing factor accepts edits and preserves them across checkbox click and blur in both notebooks", async ({
  page,
}) => {
  for (const [url, label] of [
    ["/", "Inside a star's point"],
    ["/?study=3d", "Viviani's curve, from every side"],
  ]) {
    await page.goto(url);
    await choosePreset(page, { label });
    const section = page.locator(
      url === "/" ? "#animation-section" : "#spatial-animation-section",
    );
    if ((await section.getAttribute("open")) === null)
      await section.locator(":scope > summary").click();
    const toggle = page.getByRole("checkbox", {
      name: "Ease key-view transitions",
      exact: true,
    });
    await toggle.check();
    const factor = page.getByRole("spinbutton", {
      name: "Easing factor",
      exact: true,
    });
    await factor.fill("0.75");
    await toggle.click();
    await expect(factor).toBeDisabled();
    await toggle.click();
    await expect(factor).toBeEnabled();
    await expect(factor).toHaveValue("0.75");
    await factor.focus();
    await factor.press("ArrowUp");
    await factor.press("Tab");
    await expect(factor).toHaveValue("0.8");
  }
});

// Safari's own masking and snapping of the gallery's journey row: only an
// end with more to scroll to fades, a scroll settles at a journey's start
// clear of the fade, and focus brings a journey fully past the fades.
for (const [width, height] of [
  [390, 844],
  [844, 390],
])
  test(`journey row fades, snaps and reveals focus in WebKit at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await page
      .getByRole("button", { name: "Browse notebook examples" })
      .click();
    const track = page
      .getByRole("dialog", { name: "Notebook examples" })
      .locator(".gallery-journey-list");
    const state = () =>
      track.evaluate((t) => ({
        start: t.hasAttribute("data-more-start"),
        end: t.hasAttribute("data-more-end"),
        mask:
          getComputedStyle(t).maskImage ||
          getComputedStyle(t).getPropertyValue("-webkit-mask-image"),
      }));
    expect(await state()).toMatchObject({ start: false, end: true });
    expect((await state()).mask).toContain("gradient");
    await track.evaluate((t) => {
      const b = t.children[1] as HTMLElement;
      t.scrollTo({ left: b.offsetLeft - t.offsetLeft + b.offsetWidth / 3 });
    });
    await expect
      .poll(() =>
        track.evaluate((t) => {
          const left = t.getBoundingClientRect().left;
          const max = t.scrollWidth - t.clientWidth;
          return (
            Math.abs(t.scrollLeft - max) < 1 ||
            [...t.children].some(
              (b) => Math.abs(b.getBoundingClientRect().left - left - 32) < 1.5,
            )
          );
        }),
      )
      .toBe(true);
    await expect.poll(async () => (await state()).start).toBe(true);
    await track.evaluate((t) => t.scrollTo({ left: 0 }));
    await expect.poll(async () => (await state()).start).toBe(false);
    const last = track.getByRole("button").last();
    await last.focus();
    await expect(last).toBeInViewport({ ratio: 1 });
    await expect.poll(async () => (await state()).end).toBe(false);
    const box = (await track.boundingBox())!;
    const ring = (await last.boundingBox())!;
    expect(ring.x - 5).toBeGreaterThanOrEqual(box.x + 32);
    expect(ring.x + ring.width + 5).toBeLessThanOrEqual(box.x + box.width);
  });

// The dialog's close event waits for a frame, which a page drawing a heavy study
// can hold back until the reader has moved on (#976). Focus returns to the button
// only if nobody has taken it since: Safari doesn't give it back by itself, the
// button having had no focus from the click.
test("closing the examples gives focus back, but never takes it from where the reader went", async ({
  page,
}) => {
  await page.goto("/");
  const browse = page.getByRole("button", { name: "Browse notebook examples" });
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  for (const leave of [false, true]) {
    await browse.click();
    await expect(gallery).toBeVisible();
    await gallery.evaluate(async (dialog, leave) => {
      const closed = new Promise((done) =>
        dialog.addEventListener("close", done, { once: true }),
      );
      dialog.querySelector<HTMLElement>('[data-example="1"]')!.click();
      if (leave)
        document
          .querySelector<HTMLElement>('button[aria-label="Color scheme"]')!
          .focus();
      await closed;
      await new Promise((done) => requestAnimationFrame(done));
    }, leave);
    await expect(
      leave
        ? page.getByRole("button", { name: "Color scheme", exact: true })
        : browse,
    ).toBeFocused();
  }
});

test("journey pointer and keyboard navigation restore focus without Safari rings", async ({
  page,
}) => {
  await page.goto("/");
  const browse = page.getByRole("button", { name: "Browse notebook examples" });
  await browse.click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  await gallery
    .getByRole("button", { name: "Light finding a cusp", exact: true })
    .click();
  const journey = page.getByRole("dialog", {
    name: "Light finding a cusp",
    exact: true,
  });
  await expect(journey).toBeVisible();
  await expect(
    journey.getByRole("button", { name: "Return to my study" }),
  ).toBeFocused();
  await expect(journey).toHaveAttribute("data-quiet", "");
  await page.keyboard.press("Tab");
  await expect(journey).not.toHaveAttribute("data-quiet", "");
  await journey.getByRole("button", { name: "Next step", exact: true }).click();
  await expect(
    journey.getByRole("heading", {
      name: "Parallel light & a circle",
      exact: true,
    }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(browse).toBeFocused();
  await expect(page.locator(".example-picker")).not.toHaveAttribute(
    "data-quiet",
    "",
  );
  await browse.press("Enter");
  const entry = gallery.getByRole("button", {
    name: "Light finding a cusp",
    exact: true,
  });
  await entry.focus();
  await entry.press("Enter");
  await expect(journey).toBeVisible();
  await expect(journey).not.toHaveAttribute("data-quiet", "");
  await journey.getByRole("button", { name: "Return to my study" }).click();
  await expect(browse).toBeFocused();
  await expect(page.locator(".example-picker")).toHaveAttribute(
    "data-quiet",
    "",
  );
  await page.getByRole("button", { name: "Color scheme", exact: true }).focus();
  await expect(page.locator(".example-picker")).not.toHaveAttribute(
    "data-quiet",
    "",
  );
});

test("journey navigation and playback keep the viewport and buttons steady in WebKit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page
    .getByRole("dialog", { name: "Notebook examples" })
    .getByRole("button", { name: "Light finding a cusp", exact: true })
    .click();
  const journey = page.getByRole("dialog", {
    name: "Light finding a cusp",
    exact: true,
  });
  const ready = () =>
    expect(journey.locator(".journey-art")).toHaveAttribute(
      "aria-busy",
      "false",
    );
  await ready();
  const positions = () =>
    journey.evaluate((d) =>
      [".journey-art", ".journey-navigation"].map((selector) => {
        const r = d.querySelector(selector)!.getBoundingClientRect();
        return [r.x + d.scrollLeft, r.y + d.scrollTop, r.width, r.height];
      }),
    );
  const original = await positions();
  for (let i = 0; i < 2; i++) {
    await journey
      .getByRole("button", { name: "Next step", exact: true })
      .click();
    await ready();
    expect(await positions()).toEqual(original);
  }
  await journey
    .getByRole("button", { name: "Play animation", exact: true })
    .click();
  await expect(
    journey.getByRole("button", { name: "Pause", exact: true }),
  ).toBeVisible();
  expect(await positions()).toEqual(original);
  await journey.getByRole("button", { name: "Pause", exact: true }).click();
  expect(await positions()).toEqual(original);
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Browse notebook examples" }),
  ).toBeFocused();
});

test("journey control keeps focus and its text while its drawing updates", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page
    .getByRole("dialog", { name: "Notebook examples" })
    .getByRole("button", { name: "Light finding a cusp", exact: true })
    .click();
  const journey = page.getByRole("dialog", {
    name: "Light finding a cusp",
    exact: true,
  });
  await expect(journey.locator(".journey-art")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const field = journey.getByRole("textbox", { name: "Source x", exact: true });
  await field.click();
  await field.press("Meta+a");
  await page.keyboard.type("1/2");
  await expect
    .poll(
      async () =>
        JSON.parse((await journey.locator("svg desc").textContent())!).source
          .position.x,
    )
    .toBe(0.5);
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("1/2");
});

for (const source of ["3d", "4d"] as const)
  test(`journey cross-notebook controls and adoption preserve Safari focus from ${source}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/?study=${source}`);
    const browse = page.getByRole("button", {
      name: "Browse notebook examples",
    });
    await browse.click();
    const gallery = page.getByRole("dialog", { name: "Notebook examples" });
    const mixed = await openGalleryJourney(
      page,
      gallery,
      "Order inside apparent chaos",
    );
    await nextSteps(mixed, 2);
    await expect(mixed.locator(".journey-art")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    await expect(
      mixed.getByRole("heading", { name: "Lorenz's two wings", exact: true }),
    ).toBeVisible();
    await mixed
      .getByRole("button", { name: "Return to my study", exact: true })
      .click();
    await expect(browse).toBeFocused();
    await expect(page.locator(".app:visible .example-picker")).toHaveAttribute(
      "data-quiet",
      "",
    );
    await browse.press("Enter");
    const entry = gallery.getByRole("button", {
      name: "A glimpse of four dimensions",
      exact: true,
    });
    await entry.focus();
    await entry.press("Enter");
    const dialog = page.getByRole("dialog", {
      name: "A glimpse of four dimensions",
      exact: true,
    });
    await expect(dialog.locator(".journey-art")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    await expect(dialog).not.toHaveAttribute("data-quiet", "");
    const control = dialog.getByLabel("4D eye distance", { exact: true });
    await control.fill("2*pi");
    await expect(control).toBeFocused();
    await expect(dialog.locator(".journey-art")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    await dialog
      .getByRole("button", { name: "Open study", exact: true })
      .click();
    await expect(dialog).toBeHidden();
    const target = page.locator(".app:visible");
    await expect(
      target.getByLabel("4D eye distance", { exact: true }),
    ).toHaveValue("2*pi");
    if (source === "3d") {
      await expect(
        target.getByRole("radio", { name: "4D studies", exact: true }),
      ).toBeFocused();
      await expect(target.locator(".notebook-mode")).toHaveAttribute(
        "data-quiet",
        "",
      );
    } else await expect(browse).toBeFocused();
  });

for (const [title, label, value, target, adopted] of [
  ["What a shadow leaves out", "Radius r", "1/2", "4D studies", "0.5"],
  [
    "A thread learns the surface",
    "Associate angle θ",
    "pi/4",
    "3D studies",
    "pi/4",
  ],
] as const)
  test(`${title} keeps Safari experiment focus, keyboard return and ordinary adoption`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const browse = page.getByRole("button", {
      name: "Browse notebook examples",
      exact: true,
    });
    await browse.click();
    const entry = page
      .getByRole("dialog", { name: "Notebook examples" })
      .getByRole("button", { name: title, exact: true });
    await entry.focus();
    await entry.press("Enter");
    const dialog = page.getByRole("dialog", { name: title, exact: true });
    await expect(dialog).not.toHaveAttribute("data-quiet", "");
    await nextSteps(dialog, 2);
    await expect(dialog.locator(".journey-art")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    const input = dialog.getByLabel(label, { exact: true });
    await input.fill(value);
    await expect(input).toBeFocused();
    await expect(
      dialog.getByRole("button", { name: "Open study", exact: true }),
    ).toBeEnabled();
    await input.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(browse).toBeFocused();
    await browse.click();
    await entry.click();
    await nextSteps(dialog, 2);
    await input.fill(value);
    await dialog
      .getByRole("button", { name: "Open study", exact: true })
      .click();
    await expect(dialog).toBeHidden();
    await expect(
      page.locator(".app:visible").getByLabel(label, { exact: true }),
    ).toHaveValue(adopted);
    await expect(
      page.getByRole("radio", { name: target, exact: true }),
    ).toBeFocused();
  });

test("staircase journey recovers its animation after an out-of-range typing intermediate in WebKit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Browse notebook examples", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Notebook examples" })
    .getByRole("button", { name: "A thread learns the surface", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "A thread learns the surface",
    exact: true,
  });
  await nextSteps(dialog, 2);
  const theta = dialog.getByLabel("Associate angle θ", { exact: true });
  await theta.fill("pi");
  await expect(dialog.locator(".journey-feedback")).toContainText(
    /associate angle/i,
  );
  await theta.pressSequentially("/4");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await dialog
    .getByRole("button", { name: "Play animation", exact: true })
    .click();
  await expect(
    dialog.getByRole("button", { name: "Pause", exact: true }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Stop", exact: true }).click();
  await theta.fill("0");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await dialog
    .getByRole("button", { name: "Play animation", exact: true })
    .click();
  await expect(
    dialog.getByRole("button", { name: "Pause", exact: true }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Stop", exact: true }).click();
});

for (const width of [390, 1440])
  test(`atlas pointer blur and keyboard focus preserve the study at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await page.goto("/");
    await choosePreset(page, { label: "Hypotrochoid & its evolute" });
    await expect(page.locator(".plot-wrap")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    const entry = page.getByRole("button", {
      name: "Explore parameter atlas",
      exact: true,
    });
    await entry.click();
    const atlas = page.getByRole("dialog", {
      name: "A field of possible flowers",
      exact: true,
    });
    await expect(atlas).toBeVisible();
    await expect(atlas).toHaveAttribute("data-quiet", "");
    const first = atlas.getByRole("button", {
      name: "Inspect row 1, column 1",
      exact: true,
    });
    await first.click();
    await expect(
      atlas.getByRole("button", { name: "Adopt variant", exact: true }),
    ).toBeEnabled();
    await expect(
      atlas.getByRole("tab", { name: "Selected variant", exact: true }),
    ).toBeFocused();
    await atlas.getByRole("tab", { name: "Atlas grid", exact: true }).click();
    await expect(
      atlas.getByRole("tab", { name: "Atlas grid", exact: true }),
    ).toBeFocused();
    await first.focus();
    await page.keyboard.press("Enter");
    await expect(atlas).not.toHaveAttribute("data-quiet", "");
    await page.keyboard.press("Escape");
    await expect(atlas).toBeHidden();
    await expect(entry).toBeFocused();
    await expect(page.locator(".atlas-entry")).not.toHaveAttribute(
      "data-quiet",
      "",
    );
    await entry.click();
    await atlas.getByLabel("Rolling radius from", { exact: true }).fill("pi/2");
    await atlas
      .getByRole("button", { name: "Generate atlas", exact: true })
      .click();
    await expect(atlas.locator('.atlas-cell[data-state="valid"]')).toHaveCount(
      9,
    );
    await atlas
      .getByRole("button", { name: "Cancel atlas", exact: true })
      .click();
    await expect(entry).toBeFocused();
    await expect(page.locator(".atlas-entry")).toHaveAttribute(
      "data-quiet",
      "",
    );
    await expect(page.locator("#artwork")).toBeVisible();
  });

test("an atlas path is planned by taps, adopted, and brings Play into view, focusing it after keyboard use, in WebKit at phone width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await choosePreset(page, { label: "Hypotrochoid & its evolute" });
  await expect(page.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const entry = page.getByRole("button", {
    name: "Explore parameter atlas",
    exact: true,
  });
  const atlas = page.getByRole("dialog", {
    name: "A field of possible flowers",
    exact: true,
  });
  for (const via of ["pointer", "keyboard"] as const) {
    await entry.click();
    await expect(atlas.locator('.atlas-cell[data-state="valid"]')).toHaveCount(
      9,
    );
    // The label's text, away from the radio's own box, chooses the mode.
    await atlas
      .locator(".atlas-choice label", { hasText: "Plan a path" })
      .click({
        position: { x: 12, y: 12 },
      });
    await expect(
      atlas.getByRole("radio", { name: "Plan a path", exact: true }),
    ).toBeChecked();
    for (const cell of [
      "row 1, column 1",
      "row 2, column 2",
      "row 3, column 3",
    ])
      await atlas
        .getByRole("button", { name: `Add ${cell} to the path` })
        .click();
    await expect(atlas.locator(".atlas-stops")).toHaveText(["1", "2", "3"]);
    await atlas.getByText("Return to the first stop", { exact: true }).click();
    await expect(
      atlas.getByLabel("Return to the first stop", { exact: true }),
    ).toBeChecked();
    const animate = atlas.getByRole("button", {
      name: "Animate this path",
      exact: true,
    });
    if (via === "keyboard") {
      await animate.focus();
      await page.keyboard.press("Enter");
    } else await animate.click();
    await expect(atlas).toBeHidden();
    const play = page.getByRole("button", {
      name: "Play animation",
      exact: true,
    });
    await expect(play).toBeEnabled();
    if (via === "keyboard") await expect(play).toBeFocused();
    else await expect(play).toBeInViewport();
  }
  await page
    .getByRole("button", { name: "Play animation", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Pause", exact: true }),
  ).toBeVisible();
});

test("atlas portrait Generate clearance survives first open and landscape rotation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await choosePreset(page, { label: "Hypotrochoid & its evolute" });
  await page
    .getByRole("button", { name: "Explore parameter atlas", exact: true })
    .click();
  const atlas = page.getByRole("dialog", {
    name: "A field of possible flowers",
    exact: true,
  });
  await expect(atlas).toBeVisible();
  const spacing = () =>
    atlas.evaluate((root) => {
      const inputs = [...root.querySelectorAll(".atlas-ranges input")];
      const input = inputs.at(-1)!.getBoundingClientRect();
      const generate = [...root.querySelectorAll("button")]
        .find((b) => b.textContent?.trim() === "Generate atlas")!
        .getBoundingClientRect();
      return generate.top - input.bottom;
    });
  await expect.poll(spacing).toBeGreaterThanOrEqual(12);
  const first = await spacing();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect.poll(spacing).toBeGreaterThanOrEqual(12);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(spacing).toBe(first);
  await atlas
    .getByRole("button", { name: "Inspect row 1, column 1", exact: true })
    .click();
  const adopt = atlas.getByRole("button", {
    name: "Adopt variant",
    exact: true,
  });
  await expect(adopt).toBeEnabled();
  await expect(adopt).toBeInViewport({ ratio: 1 });
});

// After a tapped Adopt variant, quiet focus returns to the atlas button and
// stays there while the adopted study computes (#480).
for (const [notebook, preset, name, stage] of [
  [
    "2d",
    "Hypotrochoid & its evolute",
    "A field of possible flowers",
    ".plot-wrap",
  ],
  [
    "3d",
    "The focal sheets of an ellipsoid",
    "A field of possible forms",
    ".spatial-stage",
  ],
])
  test(`${notebook} atlas pointer adoption keeps quiet focus on the atlas button`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(notebook === "2d" ? "/" : `/?study=${notebook}`);
    await choosePreset(page, { label: preset });
    const busy = page.locator(`${stage}[aria-busy]`).first();
    await expect(busy).toHaveAttribute("aria-busy", "false");
    const entry = page.getByRole("button", {
      name: "Explore parameter atlas",
      exact: true,
    });
    await entry.click();
    const atlas = page.getByRole("dialog", { name, exact: true });
    await atlas
      .getByRole("button", { name: "Inspect row 1, column 1", exact: true })
      .click();
    const adopt = atlas.getByRole("button", {
      name: "Adopt variant",
      exact: true,
    });
    await expect(adopt).toBeEnabled();
    await adopt.click();
    await expect(atlas).toBeHidden();
    await expect(busy).toHaveAttribute("aria-busy", "false");
    await page.waitForTimeout(300);
    await expect(entry).toBeFocused();
    await expect(page.locator(".atlas-entry").first()).toHaveAttribute(
      "data-quiet",
      "",
    );
  });

for (const [title, x, y] of [
  ["Ellipse & its pedal", "Pole x", "Pole y"],
  ["Light inside a circle", "Source x", "Source y"],
  ["De Jong attractor", "Coefficient a", "Coefficient b"],
])
  for (const width of [390, 1440])
    test(`atlas curated ${title} pair, size, framing and range controls preserve focus at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
      await page.goto("/");
      await choosePreset(page, { label: title });
      await expect(page.locator(".plot-wrap")).toHaveAttribute(
        "aria-busy",
        "false",
      );
      const entry = page.getByRole("button", {
        name: "Explore parameter atlas",
        exact: true,
      });
      await entry.click();
      const atlas = page.getByRole("dialog", {
        name: "A field of possible flowers",
        exact: true,
      });
      await atlas.getByLabel("Grid size", { exact: true }).selectOption("5");
      await atlas.getByLabel(`${x} from`, { exact: true }).fill("-pi");
      await atlas.getByLabel(`${x} to`, { exact: true }).fill("pi");
      await atlas.getByLabel(`${y} to`, { exact: true }).fill("-4");
      await expect(
        atlas.getByLabel(`${y} to`, { exact: true }),
      ).toHaveAttribute("aria-invalid", "true");
      await expect(
        atlas.getByRole("button", { name: "Generate atlas", exact: true }),
      ).toBeDisabled();
      await atlas.getByLabel(`${y} to`, { exact: true }).fill("phi");
      await atlas
        .getByRole("button", { name: "Generate atlas", exact: true })
        .click();
      await expect(
        atlas.locator('.atlas-cell[data-state="valid"]'),
      ).toHaveCount(25);
      await atlas.getByLabel("Framing", { exact: true }).selectOption("shared");
      await expect(
        atlas.getByText("Shared framing", { exact: true }),
      ).toBeVisible();
      const first = atlas.getByRole("button", {
        name: "Inspect row 1, column 1",
        exact: true,
      });
      await first.focus();
      await page.keyboard.press("ArrowRight");
      await expect(
        atlas.getByRole("button", {
          name: "Inspect row 1, column 2",
          exact: true,
        }),
      ).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(
        atlas.getByRole("button", {
          name: "Inspect row 2, column 2",
          exact: true,
        }),
      ).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(
        atlas.getByRole("button", { name: "Adopt variant", exact: true }),
      ).toBeEnabled();
      await expect(
        atlas.getByRole("tab", { name: "Selected variant", exact: true }),
      ).toBeFocused();
      await expect(atlas).not.toHaveAttribute("data-quiet", "");
      await atlas
        .getByRole("button", { name: "Cancel atlas", exact: true })
        .click();
      await expect(entry).toBeFocused();
      await expect(page.locator(".atlas-entry")).toHaveAttribute(
        "data-quiet",
        "",
      );
    });

for (const suppressMargins of [false, true])
  test(`atlas first range has independent portrait clearance before native UI relayout (margin suppression ${suppressMargins})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    if (suppressMargins)
      await page.addInitScript(() => {
        // Model the on-device first-paint loss of subgrid child margins.
        // Desktop WebKit alone cannot reproduce the native iPhone invalidation.
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(
          ".atlas-controls > .pair > .field { margin-bottom: 0 }",
        );
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      });
    await page.goto("/");
    await choosePreset(page, { label: "Clifford attractor" });
    await page
      .getByRole("button", { name: "Explore parameter atlas", exact: true })
      .click();
    const atlas = page.getByRole("dialog", {
      name: "A field of possible flowers",
      exact: true,
    });
    const spacing = () =>
      atlas.evaluate((root) => {
        const options = [
          ...root.querySelectorAll<HTMLSelectElement>(
            ".atlas-controls > .pair select",
          ),
        ];
        const first = [
          ...root.querySelectorAll(
            ".atlas-ranges > .pair:first-child .field-label",
          ),
        ];
        return (
          Math.min(...first.map((e) => e.getBoundingClientRect().top)) -
          Math.max(...options.map((e) => e.getBoundingClientRect().bottom))
        );
      });
    // Upright, the grid follows the parameter pair (the panel's lead).
    expect(
      await atlas.evaluate((root) => {
        const control = root
          .querySelector(".atlas-lead > .field select")!
          .getBoundingClientRect();
        const grid = root.querySelector(".atlas-grid-view")!;
        return grid.getBoundingClientRect().top - control.bottom;
      }),
    ).toBe(16);
    await expect.poll(spacing).toBeGreaterThanOrEqual(12);
    const first = await spacing();
    await atlas.getByLabel("Grid size", { exact: true }).focus();
    await page.keyboard.press("Tab");
    expect(await spacing()).toBe(first);
    await page.setViewportSize({ width: 844, height: 390 });
    await expect.poll(spacing).toBeGreaterThanOrEqual(12);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(spacing).toBe(first);
  });

// The engraving's range pair sits between ordinary fields: the gaps above and
// below it are the same as between any two of its fields, owned by those
// fields rather than by the pair's subgrid children.
for (const suppressMargins of [false, true])
  test(`finite engraving range pair has ordinary field gaps on first open (margin suppression ${suppressMargins})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    if (suppressMargins)
      await page.addInitScript(() => {
        // Model the on-device first-paint loss of subgrid child margins.
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(".family-panel .pair > .field { margin: 0 }");
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      });
    await page.goto("/");
    await choosePreset(page, { label: "A lamp's lace" });
    const panel = page.locator(".family-panel");
    await expect(panel.locator(".pair")).toBeVisible();
    const gaps = () =>
      panel.evaluate((root) => {
        const control = (label: string) =>
          root
            .querySelector(
              `[id="${
                [...root.querySelectorAll("label")].find(
                  (l) => l.textContent === label,
                )!.htmlFor
              }"]`,
            )!
            .getBoundingClientRect();
        const label = (text: string) =>
          [...root.querySelectorAll(".field-label")]
            .find((l) => l.querySelector("label")!.textContent === text)!
            .getBoundingClientRect();
        return {
          above: label("Family from").top - control("Family parameter").bottom,
          below: label("Family members").top - control("Family to").bottom,
          ordinary:
            label("Family presentation").top - control("Family members").bottom,
        };
      });
    const first = await gaps();
    expect(first.ordinary).toBeGreaterThan(10);
    expect(first.above).toBe(first.ordinary);
    expect(first.below).toBe(first.ordinary);
  });

// A checkbox below a pair keeps the pair's clearance: the pair owns it, so
// it survives WebKit leaving subgrid children's margins out (modeled here as
// on a phone's first paint) and Safari's own layout.
for (const suppressMargins of [false, true])
  test(`a checkbox below a surface's pair keeps its clearance (margin suppression ${suppressMargins})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    if (suppressMargins)
      await page.addInitScript(() => {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(".pair > .field { margin: 0 !important }");
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      });
    await page.goto("/?study=3d");
    await choosePreset(page, { label: "A torus revealing its centers" });
    const reach = page.getByRole("textbox", {
      name: "Normal reach ℓ",
      exact: true,
    });
    const ridges = page.locator(".probe-switch", { hasText: "Locate ridges" });
    await expect(ridges).toBeVisible();
    const offset = page.getByRole("textbox", { name: "Offset d", exact: true });
    const gap = async () =>
      (await ridges.boundingBox())!.y -
      Math.max(
        ...(await Promise.all(
          [offset, reach].map(async (l) => {
            const box = (await l.boundingBox())!;
            return box.y + box.height;
          }),
        )),
      );
    expect(await gap()).toBeGreaterThanOrEqual(13);
  });

test("finite engraving shares Safari playback, slider keys and selected construction clicks", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await choosePreset(page, { label: "A lamp's lace" });
  await expect(page.locator("#artwork [data-family-member]")).toHaveCount(16);
  await page.getByText("Incident rays", { exact: true }).click();
  await expect
    .poll(() => page.locator('#artwork [data-family-member="4"] line').count())
    .toBe(24);
  await openAnimation(page);
  await page
    .getByRole("button", { name: "Play animation", exact: true })
    .click();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const slider = page.getByRole("slider", {
    name: "Animation progress",
    exact: true,
  });
  await slider.fill("0.45");
  await slider.press("ArrowRight");
  await expect(page.locator("#artwork [data-family-member]")).toHaveCount(16);
  await slider.press("Home");
  await expect(page.locator("#artwork [data-family-member]")).toHaveAttribute(
    "data-family-member",
    "0",
  );
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.locator("#artwork [data-family-member]")).toHaveCount(16);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
});

test("finite engraving all-member construction label clicks work in WebKit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await choosePreset(page, { label: "A lamp's lace" });
  await expect(page.locator("#artwork [data-family-member]")).toHaveCount(16);
  await page.getByText("Incident rays", { exact: true }).click();
  await page
    .getByText("Construction lines for all members", { exact: true })
    .click();
  await expect(
    page.getByRole("checkbox", {
      name: "Construction lines for all members",
      exact: true,
    }),
  ).toBeChecked();
  await expect
    .poll(() => page.locator('#artwork [data-family-member="0"] line').count())
    .toBe(24);
  await openAnimation(page);
  await page
    .getByRole("button", { name: "Play animation", exact: true })
    .click();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page
    .getByRole("slider", { name: "Animation progress", exact: true })
    .press("Home");
  await expect(page.locator("#artwork [data-family-member]")).toHaveAttribute(
    "data-family-member",
    "0",
  );
  await expect
    .poll(() => page.locator('#artwork [data-family-member="0"] line').count())
    .toBe(24);
});

// Safari does not focus a clicked button: the member stepper's Previous and
// Next act on the click alone, at an end too, and take keys once focused,
// at phone width.
test("finite engraving member stepper clicks and keys work in WebKit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await choosePreset(page, { label: "A lamp's lace" });
  await expect(page.locator("#artwork [data-family-member]")).toHaveCount(16);
  await page
    .getByLabel("Family presentation", { exact: true })
    .selectOption("selected");
  const { previous, next, readout } = stepper(page);
  await expect(readout).toContainText("Selected member 5 of 16");
  await next.click();
  await expect(readout).toContainText("Selected member 6 of 16");
  await previous.click();
  await previous.click();
  await expect(readout).toContainText("Selected member 4 of 16");
  await next.focus();
  await page.keyboard.press("End");
  await expect(readout).toContainText("Selected member 16 of 16");
  await expectEnd(next, true);
  await next.click({ force: true });
  await expect(readout).toContainText("Selected member 16 of 16");
  // The click leaves no focus on the button in Safari; keys need it again.
  await next.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(readout).toContainText("Selected member 15 of 16");
  await page.keyboard.press("Home");
  await expect(readout).toContainText("Selected member 1 of 16");
  await expect(page.locator("#artwork [data-family-member]")).toHaveAttribute(
    "data-family-member",
    "0",
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
});

// Safari does not focus a clicked button; the phase camera's buttons act on
// the click alone, and Show returns a paused phrase to the study.
test("phrase camera buttons set and show a key view in WebKit at phone width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await choosePreset(page, { label: "A circle's caustic, opened" });
  await expect(page.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await openAnimation(page);
  const hint = page.locator(".phrase-phases li").nth(4).locator(".hint");
  await expect(hint).toContainText("zoom 1.7×, centered at (−0.19, 0)");
  await page
    .getByRole("button", { name: "Play animation", exact: true })
    .click();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page
    .getByRole("button", {
      name: "Set phase 5 view to the drawing's view",
      exact: true,
    })
    .click();
  await expect(page.locator("#artwork")).not.toHaveAttribute(
    "data-animation-time",
  );
  await expect(hint).toContainText("zoom 1×");
  const fitted = await page.locator("#artwork path").first().getAttribute("d");
  await page
    .getByRole("combobox", { name: "Phase 5 camera", exact: true })
    .selectOption("view");
  await page.locator("#artwork").hover();
  await page.mouse.wheel(0, -300);
  await expect(page.locator("#artwork path").first()).not.toHaveAttribute(
    "d",
    fitted!,
  );
  await page
    .getByRole("button", { name: "Show phase 5 view", exact: true })
    .click();
  await expect(page.locator("#artwork path").first()).toHaveAttribute(
    "d",
    fitted!,
  );
});

// The 4D phrase's second camera, at phone width where the panes stack: its
// buttons act on the click alone, and Show returns the base sphere's view to
// its key; the selection cut is a native select.
test("a 4D phrase keys the base sphere's camera and cuts the selection in WebKit at phone width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?study=4d");
  const stage = page.locator(".tesseract-stage");
  await expect(stage).toHaveAttribute("aria-busy", "false");
  await choosePreset(page, { label: "A bouquet answers its path" });
  await expect(stage).toHaveAttribute("aria-busy", "false");
  await openShapeAnimation(page);
  const camera = page.getByRole("combobox", {
    name: "Phase 1 camera 2",
    exact: true,
  });
  await camera.selectOption("view");
  const hint = page
    .locator(".phrase-phases li")
    .first()
    .locator("p.hint", { hasText: /^yaw / });
  await expect(hint).toContainText("zoom 1×");
  const base = async () =>
    JSON.parse(
      (await page.locator("#tesseract-artwork > desc").textContent())!,
    ).views.find((v: { operation: string }) => v.operation === "base").view;
  await page.locator("#tesseract-base").hover();
  await page.mouse.wheel(0, -300);
  await expect.poll(async () => (await base()).zoom).toBeGreaterThan(1);
  await page
    .getByRole("button", {
      name: "Set phase 1 view 2 to the drawing's view",
      exact: true,
    })
    .click();
  await expect(hint).not.toContainText("zoom 1×");
  const keyed = await base();
  await page.getByRole("button", { name: "Reset view", exact: true }).click();
  await expect.poll(async () => (await base()).zoom).toBe(1);
  await page
    .getByRole("button", { name: "Show phase 1 view 2", exact: true })
    .click();
  await expect.poll(base).toEqual(keyed);
  await page
    .getByRole("combobox", { name: "Phase 2 selected fiber", exact: true })
    .selectOption({ value: "3" });
  await expect(
    page.getByRole("combobox", { name: "Phase 2 selected fiber", exact: true }),
  ).toHaveValue("3");
  // The keyed base sphere no longer returns to its opening, so the film
  // plays once rather than looping.
  await page
    .getByRole("combobox", { name: "Repeat", exact: true })
    .selectOption("once");
  await page
    .getByRole("button", { name: "Play animation", exact: true })
    .click();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page
    .getByRole("slider", { name: "Animation progress", exact: true })
    .fill("0.3");
  await expect(stage).toHaveAttribute("aria-busy", "false");
  expect(
    JSON.parse((await stage.getAttribute("data-config"))!).weave.selected,
  ).toBe(3);
});

// Safari leaves a pressed button unfocused, so focus reaches a moved or
// removed phase's place only by script; arranging acts on the click alone.
test("phrase phases are arranged and a second parameter keyed in WebKit at phone width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await choosePreset(page, { label: "A caustic gathered into a focus" });
  await expect(page.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await openAnimation(page);
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const names = () =>
    page
      .locator(".phrase-phases li textarea")
      .evaluateAll((all) => all.map((e) => (e as HTMLTextAreaElement).value));
  await button("Move phase 3 down").click();
  await expect(button("Move phase 4 down")).toBeFocused();
  await expect(page.locator(".phrase-phases")).toHaveAttribute(
    "data-quiet",
    "",
  );
  await page.keyboard.press("Tab");
  await expect(page.locator(".phrase-phases")).not.toHaveAttribute(
    "data-quiet",
    "",
  );
  expect((await names()).slice(2, 4)).toEqual([
    "Cross the axis",
    "Find the caustic",
  ]);
  // The last phase moved down to the end can only move up.
  await button("Move phase 6 down").click();
  await expect(button("Move phase 7 up")).toBeFocused();
  await button("Remove phase 7").click();
  await expect(button("Remove phase 6")).toBeFocused();
  await button("Add a phase after phase 6").click();
  expect(await names()).toHaveLength(7);
  const key = page.getByRole("textbox", { name: "Phase 7 key 2", exact: true });
  await key.fill("pi/8");
  await button("About animation modes").click();
  await expect(key).toHaveValue("pi/8");
  // An emptied end value holds; the phrase still plays.
  const first = page.getByRole("textbox", { name: "Phase 5 key", exact: true });
  await first.fill("");
  await button("About animation modes").click();
  await expect(first).toHaveValue("");
  await button("Play animation").click();
  await button("Pause").click();
  await page
    .getByRole("slider", { name: "Animation progress", exact: true })
    .fill("1");
  await expect(page.locator("#artwork")).toHaveAttribute(
    "data-animation-time",
    "1",
  );
  const config = JSON.parse(
    (await page.locator("#artwork desc").textContent())!,
  );
  // With the carry's x emptied, x is keyed only by the return, to where
  // it began.
  expect(config.source.position.x).toBe(0.4);
  expect(config.source.position.y).toBe(Math.PI / 8);
  // Both parameter rows stay above the playback dock at the narrowest width,
  // and the in-drawing caption carries them too.
  const caption = page.getByRole("group", {
    name: "Animation stage",
    exact: true,
  });
  await expect(caption.locator(".phrase-caption-value")).toHaveCount(2);
  await page.setViewportSize({ width: 320, height: 667 });
  await page.locator(".plot-wrap").scrollIntoViewIfNeeded();
  const captionBox = (await caption.boundingBox())!;
  const dockBox = (await page.locator("#playback").boundingBox())!;
  expect(captionBox.y + captionBox.height).toBeLessThanOrEqual(dockBox.y);
  await page
    .getByRole("checkbox", { name: "Stage label in drawing", exact: true })
    .check();
  await expect(page.locator("#artwork [data-phrase-caption] text")).toHaveText([
    "Hold",
    /^Source x = 0\.4/,
    /^Source y = /,
  ]);
});

// An engraving phrase uses the same editor without parameters: its member
// fields hold when cleared, a moved phase keeps its span and focus follows
// it quietly, and the phrase plays from the edited spans.
test("engraving phrase spans and arranging work in WebKit at phone width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await choosePreset(page, { label: "A lamp's lace" });
  await expect(page.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await openAnimation(page);
  await page.getByLabel("Repeat", { exact: true }).selectOption("once");
  await page.getByLabel("Animate", { exact: true }).selectOption("phrase");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const member = (phase: number, end: "first" | "last") =>
    page.getByRole("spinbutton", {
      name: `Phase ${phase} ${end} member`,
      exact: true,
    });
  // Typing one end of a held span completes it from the span it held.
  await member(3, "first").fill("4");
  await button("About animation modes").click();
  await expect(member(3, "first")).toHaveValue("4");
  await expect(member(3, "last")).toHaveValue("5");
  // Clearing both holds again.
  await member(3, "first").fill("");
  await member(3, "last").fill("");
  await button("About animation modes").click();
  await expect(member(3, "first")).toHaveValue("");
  await expect(member(3, "last")).toHaveValue("");
  await button("Move phase 1 down").click();
  await expect(button("Move phase 2 down")).toBeFocused();
  await expect(page.locator(".phrase-phases")).toHaveAttribute(
    "data-quiet",
    "",
  );
  await expect(member(2, "first")).toHaveValue("5");
  await expect(member(1, "first")).toHaveValue("");
  await button("Play animation").click();
  await button("Pause").click();
  // The construction now shows first, over the whole family.
  await page
    .getByRole("slider", { name: "Animation progress", exact: true })
    .fill("0.111");
  await expect
    .poll(() =>
      page
        .locator("#artwork [data-family-member]")
        .evaluateAll((all) => all.length),
    )
    .toBe(16);
  await expect(page.locator("#artwork [data-family-member] line")).toHaveCount(
    48,
  );
});

// The 3D phrase editor shares the 2D one; its own parts, the layers
// disclosure, turns and Set to drawing, act on the click alone, and a moved
// phase keeps its views, turns and layer events.
test("spatial phrase layers, turns and arranging work in WebKit at phone width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?study=3d");
  const stage = page.locator(".spatial-stage");
  await expect(stage).toHaveAttribute("aria-busy", "false");
  await choosePreset(page, { label: "Threads that find the hole" });
  await expect(stage).toHaveAttribute("aria-busy", "false", {
    timeout: 60000,
  });
  const panel = page.locator("#spatial-animation-section");
  if ((await panel.getAttribute("open")) === null)
    await panel.locator(":scope > summary").click();
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const turns = page.getByRole("spinbutton", {
    name: "Phase 6 turns",
    exact: true,
  });
  await expect(turns).toHaveValue("1");
  await turns.fill("2");
  await button("About animation modes").click();
  await expect(turns).toHaveValue("2");
  // Set to drawing takes the drawing's view and keeps the phase's turns.
  const hint = page
    .locator(".phrase-phases li")
    .nth(5)
    .locator("p.hint")
    .first();
  await expect(hint).toContainText("pitch 54°");
  await button("Set phase 6 view to the drawing's view").click();
  await expect(hint).not.toContainText("pitch 54°");
  await expect(turns).toHaveValue("2");
  // The layers disclosure opens on a tap and its choice applies.
  const thinned = "hide Geodesic threads; hide Reference arrows";
  await page.getByText(thinned, { exact: true }).click();
  await page
    .getByRole("combobox", { name: "Phase 2 Surface patch", exact: true })
    .selectOption("hide");
  const summary = `hide Surface patch; ${thinned}`;
  await expect(page.getByText(summary, { exact: true })).toBeVisible();
  // Arranging moves a phase with everything it holds.
  await button("Move phase 6 up").click();
  await expect(button("Move phase 5 up")).toBeFocused();
  await expect(page.locator(".phrase-phases")).toHaveAttribute(
    "data-quiet",
    "",
  );
  await expect(
    page.getByRole("spinbutton", { name: "Phase 5 turns", exact: true }),
  ).toHaveValue("2");
  await expect(page.getByLabel("Phase 6 name", { exact: true })).toHaveValue(
    "Through the hole",
  );
  await expect(page.getByText(summary, { exact: true })).toBeVisible();
  // Keyboard arrangement restores visible focus; removing by pointer is
  // quiet again. iOS's focus-visible heuristic still needs a device check.
  await button("Move phase 5 up").press("Enter");
  await expect(button("Move phase 4 up")).toBeFocused();
  await expect(page.locator(".phrase-phases")).not.toHaveAttribute(
    "data-quiet",
    "",
  );
  await expect(button("Move phase 4 up")).toHaveCSS("outline-style", "solid");
  await button("Remove phase 4").click();
  await expect(button("Remove phase 4")).toBeFocused();
  await expect(page.locator(".phrase-phases")).toHaveAttribute(
    "data-quiet",
    "",
  );
});

test("phrase keys survive scalar blur, invalid drafts and seek in WebKit at phone width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await choosePreset(page, { label: "A circle's caustic, opened" });
  await expect(page.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await openAnimation(page);
  const key = page.getByRole("textbox", { name: "Phase 4 key", exact: true });
  await key.fill("pi/4");
  await page
    .getByRole("button", { name: "About animation modes", exact: true })
    .click();
  await expect(key).toHaveValue("pi/4");
  await page
    .getByRole("button", { name: "Play animation", exact: true })
    .click();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page
    .getByRole("slider", { name: "Animation progress", exact: true })
    .fill("0.5");
  await expect(page.locator("#artwork")).toHaveAttribute(
    "data-animation-time",
    "0.5",
  );
  const config = JSON.parse(
    (await page.locator("#artwork desc").textContent())!,
  );
  expect(config.source.position.x).toBe(Math.PI / 4);
  const caption = page.getByRole("group", {
    name: "Animation stage",
    exact: true,
  });
  await expect(caption).toContainText("Separate the cusps");
  const placement = page.getByRole("checkbox", {
    name: "Stage label in drawing",
    exact: true,
  });
  await placement.check();
  await page
    .getByRole("button", { name: "About stage label in drawing", exact: true })
    .click();
  await expect(page.locator("#artwork [data-phrase-caption]")).toContainText(
    "Separate the cusps",
  );
  await expect(page.locator("#artwork")).toHaveAttribute(
    "data-animation-time",
    "0.5",
  );
  await expect(
    page.getByRole("button", { name: "Resume", exact: true }),
  ).toBeVisible();
  await placement.uncheck();
  await page.setViewportSize({ width: 320, height: 667 });
  await page.locator(".plot-wrap").scrollIntoViewIfNeeded();
  const captionBox = (await caption.boundingBox())!;
  const dockBox = (await page.locator("#playback").boundingBox())!;
  expect(captionBox.y + captionBox.height).toBeLessThanOrEqual(dockBox.y);
  await expect(page.locator("#artwork text")).toHaveCount(0);
  // Rotating to landscape restores the same minimum as ordinary drawings.
  await page.setViewportSize({ width: 956, height: 440 });
  expect((await page.locator("#artwork").boundingBox())!.height).toBe(420);
  await placement.check();
  expect((await page.locator("#artwork").boundingBox())!.height).toBe(420);
  await key.fill("t");
  await page
    .getByRole("button", { name: "About animation modes", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Play animation", exact: true }),
  ).toBeDisabled();
  await expect(key).toHaveValue("t");
  await expect(key.locator("..").getByRole("alert")).toContainText(
    "Phase 4 key",
  );
  await expect(page.locator("#artwork")).not.toHaveAttribute(
    "data-animation-progress",
  );
});

test("complex loom entry, scalar blur, paired phone controls and return preserve focus", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const entry = page.getByRole("button", {
    name: "Open complex loom",
    exact: true,
  });
  await entry.click();
  const d = page.getByRole("dialog", { name: "The complex loom" });
  await expect(d).toHaveAttribute("data-quiet", "");
  await expect(
    d.getByRole("button", { name: "Return to study", exact: true }),
  ).toBeFocused();
  await expect(d.locator(".loom-panes")).toHaveAttribute("aria-busy", "false");
  const family = (await d
    .getByLabel("Source family", { exact: true })
    .boundingBox())!;
  const art = (await d.locator(".loom-panes").boundingBox())!;
  expect(family.y + family.height).toBeLessThan(art.y);
  await d.getByText("Source settings", { exact: true }).click();
  const slider = d.getByLabel("Source parameter", { exact: true });
  await slider.press("End");
  await expect(d.locator(".loom-correspondence")).toHaveAttribute(
    "data-parameter",
    String(2 * Math.PI),
  );
  await slider.press("Home");
  await expect(d.locator(".loom-correspondence")).toHaveAttribute(
    "data-parameter",
    "0",
  );
  await expect(d.getByRole("alert")).toHaveCount(0);
  // The button opens the study's own curve; the circle fields belong to a
  // family.
  await d.getByLabel("Source family", { exact: true }).selectOption("rosette");
  await expect(d.locator(".loom-panes")).toHaveAttribute("aria-busy", "false");
  await d.getByLabel("Circle radius", { exact: true }).fill("1/phi");
  await d.getByLabel("Source family", { exact: true }).selectOption("grid");
  await expect(d.locator(".loom-panes")).toHaveAttribute("aria-busy", "false");
  const first = await d.locator(".pair").first().boundingBox();
  const second = await d.locator(".pair").nth(1).boundingBox();
  expect(second!.y - first!.y - first!.height).toBeGreaterThanOrEqual(0);
  await d.getByLabel("Complex map", { exact: true }).selectOption("mobius");
  await d.getByText("Map settings", { exact: true }).click();
  await d.getByLabel("Map parameter", { exact: true }).fill("1/phi");
  await d.getByLabel("Pole exclusion radius", { exact: true }).fill("1/20");
  await d.getByLabel("Show pole exclusion", { exact: true }).click();
  await expect(d.locator(".loom-panes")).toHaveAttribute("aria-busy", "false");
  await expect(
    d.getByLabel("Show pole exclusion", { exact: true }),
  ).not.toBeChecked();
  await expect(d.locator("[data-exclusion]")).toHaveCount(0);
  await d.getByLabel("Show pole exclusion", { exact: true }).click();
  await expect(d.locator("[data-exclusion]")).toHaveCount(1);
  await d.getByRole("button", { name: "Return to study", exact: true }).click();
  await expect(entry).toBeFocused();
  await expect(
    entry.locator("xpath=ancestor::div[@class='fit-entry'][1]"),
  ).toHaveAttribute("data-quiet", "");
});

// The loom's hit paths are hidden from painting, since Safari rasterized
// even transparent wide strokes of large results; under pointer-events
// stroke they must still take a tap.
test("complex loom threads stay selectable through hidden hit paths in WebKit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await page
    .getByRole("button", { name: "Open complex loom", exact: true })
    .click();
  const d = page.getByRole("dialog", { name: "The complex loom" });
  await d.getByLabel("Source family", { exact: true }).selectOption("rosette");
  await expect(d.locator(".loom-panes")).toHaveAttribute("aria-busy", "false");
  const members = d.getByLabel("Selected member", { exact: true });
  await expect(members).toHaveValue("0");
  for (const pane of ["source", "image"]) {
    const hit = d.locator(`[data-pane="${pane}"] [data-hit-member="3"]`);
    expect(await hit.evaluate((e) => getComputedStyle(e).visibility)).toBe(
      "hidden",
    );
  }
  const target = await d
    .locator('[data-pane="image"] [data-member="3"]')
    .evaluate((path: SVGPathElement) => {
      path.scrollIntoView({ block: "center" });
      const p = path.getPointAtLength(path.getTotalLength() / 5);
      const m = path.getScreenCTM()!;
      const x = m.a * p.x + m.c * p.y + m.e,
        y = m.b * p.x + m.d * p.y + m.f;
      return {
        x,
        y,
        hit: document
          .elementFromPoint(x, y)
          ?.closest("[data-hit-member]")
          ?.getAttribute("data-hit-member"),
      };
    });
  expect(target.hit).toBeDefined();
  expect(target.hit).not.toBe("0");
  await page.mouse.click(target.x, target.y);
  await expect(members).toHaveValue(target.hit!);
});

test("Apollonian garden entry, scalar blur, phone controls and return preserve focus", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const trigger = page.getByRole("button", {
    name: "Browse notebook examples",
  });
  await trigger.click();
  await page.locator('[data-garden-example="1"]').click();
  const d = page.getByRole("dialog", { name: "The Apollonian garden" });
  await expect(d).toHaveAttribute("data-quiet", "");
  await expect(
    d.getByRole("button", { name: "Return to study", exact: true }),
  ).toBeFocused();
  const art = d.locator("#garden-artwork");
  await expect(art).toHaveAttribute("aria-busy", "false");
  // On a phone the drawing leads, then the selection's explanation.
  const drawing = (await art.boundingBox())!;
  const circle = (await d.getByLabel("Circle", { exact: true }).boundingBox())!;
  expect(drawing.y + drawing.height).toBeLessThan(circle.y);
  // The picker's rows, as first painted: its step buttons below the
  // field, clear of Follow selection, and still when the field's help
  // opens beneath them.
  const steps = d.locator(".garden-step button");
  const places = () =>
    steps.evaluateAll((all) => all.map((b) => b.getBoundingClientRect().y));
  const before = await places();
  for (const y of before) expect(y).toBeGreaterThan(circle.y + circle.height);
  const follow = (await d
    .getByRole("checkbox", { name: "Follow selection" })
    .boundingBox())!;
  const stepsBottom = await steps
    .first()
    .evaluate((b) => b.getBoundingClientRect().bottom);
  expect(follow.y - stepsBottom).toBeGreaterThanOrEqual(12);
  await d.getByRole("button", { name: "About Circle", exact: true }).click();
  await expect(d.locator(".garden-picker .hint")).toBeVisible();
  expect(await places()).toEqual(before);
  await d.getByRole("button", { name: "About Circle", exact: true }).click();
  // A constant typed and left resolves through the shared parser.
  const radius = d.getByLabel("Minimum radius", { exact: true });
  await radius.fill("1/400");
  await radius.blur();
  await expect(d.locator(".garden-summary")).toContainText(
    "minimum radius 0.0025",
  );
  await expect(art).toHaveAttribute("aria-busy", "false");
  await expect(d.getByRole("alert")).toHaveCount(0);
  // The paired cutoffs and the reveal's pair keep their clearance from
  // what follows, as first painted.
  for (const [field, after] of [
    ["Depth", d.getByLabel("Finer circles when zoomed in")],
    ["Repeat", d.locator("#garden-export-settings")],
  ] as const) {
    const bottom = await d
      .locator(".pair", { has: page.getByLabel(field, { exact: true }) })
      .evaluate((pair) =>
        Math.max(
          ...Array.from(
            pair.querySelectorAll(":scope > .field"),
            (f) => f.getBoundingClientRect().bottom,
          ),
        ),
      );
    const next = (await after.boundingBox())!;
    expect(next.y - bottom, field).toBeGreaterThanOrEqual(12);
  }
  // Playback docks at the bottom of the phone's screen while active, with
  // the drawing in view above it; clicks work without focus.
  await d.getByRole("button", { name: "Play reveal" }).click();
  const bar = d.locator("#garden-playback");
  await expect(bar).toHaveCSS("position", "fixed");
  await d.getByRole("button", { name: "Pause reveal" }).click();
  const docked = (await bar.boundingBox())!;
  expect(docked.y + docked.height).toBeLessThanOrEqual(844 + 0.5);
  const shown = (await art.boundingBox())!;
  expect(shown.y).toBeGreaterThanOrEqual(-0.5);
  expect(shown.y + shown.height).toBeLessThanOrEqual(docked.y + 0.5);
  await d.getByRole("button", { name: "Stop reveal" }).click();
  await expect(bar).not.toHaveCSS("position", "fixed");
  // A click on a generator selects it; Safari does not focus buttons it
  // clicks, so selection must not depend on focus.
  const generator = d
    .getByRole("group", { name: "Generating circles" })
    .getByRole("button")
    .first();
  const name = (await generator.textContent())!.split(" · ")[0];
  await generator.click();
  await expect(d.locator(".garden-about h3")).toHaveText(name);
  await d.getByRole("button", { name: "Return to study", exact: true }).click();
  await expect(d).toBeHidden();
  await expect(trigger).toBeFocused();
});

for (const viewport of [
  { width: 440, height: 860 },
  { width: 956, height: 376 },
]) {
  test(`full-screen lace follows a panned keyboard viewport at ${viewport.width}px`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const keyboard = await scriptedKeyboard(page);
    await page.goto("/");
    const browse = page.getByRole("button", {
      name: "Browse notebook examples",
    });
    await browse.click();
    await page
      .getByRole("button", {
        name: "Seven-pointed stars receding to the rim",
        exact: true,
      })
      .click();
    const d = page.getByRole("dialog", { name: "Hyperbolic lace" });
    await expect(d.locator("#lace-artwork")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    const offset = d.getByLabel("Offset", { exact: true });
    await offset.evaluate((field) => field.scrollIntoView({ block: "end" }));
    await offset.focus();
    await keyboard(100, viewport.height / 2);
    await expect
      .poll(() =>
        d.evaluate((dialog) => {
          const b = dialog.getBoundingClientRect();
          return [b.top, b.height];
        }),
      )
      .toEqual([100, viewport.height / 2]);
    await expect
      .poll(() =>
        offset.evaluate((field) => {
          const b = field.closest(".field")!.getBoundingClientRect();
          const frame = field.closest("dialog")!.getBoundingClientRect();
          const hit = document.elementFromPoint(
            b.left + b.width / 2,
            b.bottom - 1,
          );
          return (
            b.top >= frame.top &&
            b.bottom <= frame.bottom &&
            !!hit?.closest("dialog")
          );
        }),
      )
      .toBe(true);
    await offset.fill("1/5");
    await offset.blur();
    await keyboard(0, viewport.height);
    await expect(d).toHaveCSS("height", `${viewport.height}px`);
    await d
      .getByRole("button", { name: "Return to study", exact: true })
      .click();
    await expect(d).toBeHidden();
    await expect(browse).toBeFocused();
  });
}

test("hyperbolic lace entry, scalar blur, phone controls and return preserve focus", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const trigger = page.getByRole("button", {
    name: "Browse notebook examples",
  });
  await trigger.click();
  await page.locator('[data-lace-example="1"]').click();
  const d = page.getByRole("dialog", { name: "Hyperbolic lace" });
  await expect(d).toHaveAttribute("data-quiet", "");
  await expect(
    d.getByRole("button", { name: "Return to study", exact: true }),
  ).toBeFocused();
  const art = d.locator("#lace-artwork");
  await expect(art).toHaveAttribute("aria-busy", "false");
  // On a phone the drawing leads, then the selection's explanation.
  const drawing = (await art.boundingBox())!;
  const tile = (await d.getByLabel("Tile", { exact: true }).boundingBox())!;
  expect(drawing.y + drawing.height).toBeLessThan(tile.y);
  // A constant typed and left resolves through the shared parser.
  const star = d.getByLabel("Star point", { exact: true });
  await star.fill("1/phi^2");
  await star.blur();
  await expect(art).toHaveAttribute("aria-busy", "false");
  await expect(d.getByRole("alert")).toHaveCount(0);
  // Another shape's size takes a constant too, and the star's is kept.
  const shape = d.getByRole("combobox", { name: "Shape" });
  await shape.selectOption("petals");
  const fullness = d.getByLabel("Fullness", { exact: true });
  await fullness.fill("1/phi");
  await fullness.blur();
  await expect(art).toHaveAttribute("aria-busy", "false");
  await expect(d.getByRole("alert")).toHaveCount(0);
  await shape.selectOption("star");
  await expect(d.getByLabel("Star point", { exact: true })).toHaveValue(
    String(1 / ((1 + Math.sqrt(5)) / 2) ** 2),
  );
  await expect(art).toHaveAttribute("aria-busy", "false");
  // The paired cutoffs keep their clearance from what follows.
  const pair = (await d
    .locator(".pair")
    .filter({ has: page.getByLabel("Depth", { exact: true }) })
    .boundingBox())!;
  const next = (await d.locator(".lace-summary").boundingBox())!;
  expect(next.y - pair.y - pair.height).toBeGreaterThanOrEqual(0);
  // The motion plays, pauses and stops by clicks alone, which Safari does
  // not follow with focus; its playback docks within reach.
  await d.getByRole("button", { name: "Play motion" }).click();
  const pauseButton = d.getByRole("button", { name: "Pause motion" });
  await expect(pauseButton).toBeInViewport();
  await pauseButton.click();
  await expect(d.getByRole("button", { name: "Resume motion" })).toBeVisible();
  await d.getByRole("button", { name: "Stop motion" }).click();
  await expect(d.locator(".garden-view")).not.toHaveAttribute(
    "data-motion-time",
    /.*/,
  );
  // A constant typed as the isometry's direction and left resolves too.
  const direction = d.getByLabel("Direction", { exact: true });
  await direction.fill("pi/2");
  await direction.blur();
  await d.getByLabel("Offset", { exact: true }).fill("0.4");
  await d.getByLabel("Offset", { exact: true }).blur();
  await expect(art).toHaveAttribute("aria-busy", "false");
  await expect(d.getByRole("alert")).toHaveCount(0);
  await expect(d.locator(".lace-summary")).toContainText("Moved off center");
  // A click on a neighbor selects it; Safari does not focus buttons it
  // clicks, so selection must not depend on focus.
  const neighbor = d
    .getByRole("group", { name: "Neighboring tiles" })
    .getByRole("button", { name: /^Across side 4: Tile/ });
  const name = (await neighbor.getAttribute("aria-label"))!.split(": ")[1];
  await neighbor.click();
  await expect(d.locator(".garden-about h3")).toHaveText(name);
  await d.getByRole("button", { name: "Return to study", exact: true }).click();
  await expect(d).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("the loop's round trip between Draw a loop and the lace keeps its place and focus by clicks", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const fitDialog = await leafFit(page, 8);
  await fitDialog
    .getByRole("button", { name: "Weave into lace", exact: true })
    .click();
  const d = page.getByRole("dialog", { name: "Hyperbolic lace" });
  const back = d.getByRole("button", { name: "Return to study", exact: true });
  await expect(back).toBeFocused();
  const art = d.locator("#lace-artwork");
  await expect(art).toHaveAttribute("aria-busy", "false");
  await expect(d.getByRole("combobox", { name: "Shape" })).toHaveValue("loop");
  // The loop's size takes a constant, resolved when left.
  const size = d.getByLabel("Loop size", { exact: true });
  await size.fill("1/phi");
  await size.blur();
  await expect(art).toHaveAttribute("aria-busy", "false");
  await expect(d.getByRole("alert")).toHaveCount(0);
  // Draw a new loop and cancel it: the lace comes back as it was.
  await d.getByRole("button", { name: "Draw a new loop…" }).click();
  const again = page.getByRole("dialog", { name: /made of circles/ });
  await expect(
    again.getByRole("button", { name: "Cancel drawing", exact: true }),
  ).toBeFocused();
  await again
    .getByRole("button", { name: "Cancel drawing", exact: true })
    .click();
  await expect(again).toBeHidden();
  await expect(back).toBeFocused();
  await expect(d.getByLabel("Loop size", { exact: true })).toHaveValue(
    String(1 / ((1 + Math.sqrt(5)) / 2)),
  );
  await expect(art).toHaveAttribute("aria-busy", "false");
  await back.click();
  await expect(d).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Draw a loop", exact: true }),
  ).toBeFocused();
});

test("a loop's round trip between Draw a loop and curves that smooth themselves keeps its place and focus by clicks", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const fitDialog = await leafFit(page, 8);
  const smooth = fitDialog.getByRole("button", {
    name: "Smooth into a circle",
    exact: true,
  });
  await expect(smooth).toBeEnabled();
  await smooth.click();
  const d = page.getByRole("dialog", { name: "Curves that smooth themselves" });
  const back = d.getByRole("button", { name: "Return to study", exact: true });
  await expect(back).toBeFocused();
  const art = d.locator("#shorten-artwork");
  await expect(art).toHaveAttribute("aria-busy", "false", { timeout: 60_000 });
  const source = d.getByLabel("Your loop", { exact: true });
  await expect(source).toHaveValue("terms");
  await source.selectOption("outline");
  await expect(art).toHaveAttribute("aria-busy", "false", { timeout: 60_000 });
  // Draw a new loop and cancel it: the study comes back as it was, the
  // outline as drawn still evolved.
  await d.getByRole("button", { name: "Draw a new loop…" }).click();
  const again = page.getByRole("dialog", { name: /made of circles/ });
  await expect(
    again.getByRole("button", { name: "Cancel drawing", exact: true }),
  ).toBeFocused();
  await again
    .getByRole("button", { name: "Cancel drawing", exact: true })
    .click();
  await expect(again).toBeHidden();
  await expect(back).toBeFocused();
  await expect(source).toHaveValue("outline");
  await expect(art).toHaveAttribute("aria-busy", "false", { timeout: 60_000 });
  await back.click();
  await expect(d).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Draw a loop", exact: true }),
  ).toBeFocused();
});

test("curves that smooth themselves: entry, scalar blur, phone playback and return preserve focus", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const trigger = page.getByRole("button", {
    name: "Browse notebook examples",
  });
  await trigger.click();
  await page.locator('[data-shorten-example="0"]').click();
  const d = page.getByRole("dialog", { name: "Curves that smooth themselves" });
  await expect(d).toHaveAttribute("data-quiet", "");
  await expect(
    d.getByRole("button", { name: "Return to study", exact: true }),
  ).toBeFocused();
  const art = d.locator("#shorten-artwork");
  await expect(art).toHaveAttribute("aria-busy", "false");
  // On a phone the drawing leads the controls.
  const drawing = (await art.boundingBox())!;
  const seed = (await d.getByLabel("Seed", { exact: true }).boundingBox())!;
  expect(drawing.y + drawing.height).toBeLessThan(seed.y);
  // A constant typed and left resolves through the shared parser.
  const depth = d.getByLabel("Petal depth", { exact: true });
  await depth.fill("pi/12");
  await depth.blur();
  await expect(art).toHaveAttribute("aria-busy", "false");
  await expect(d.getByRole("alert")).toHaveCount(0);
  // Play, pause and stop by clicks alone, which Safari does not follow with
  // focus; Play brings the drawing into view and the playback docks within
  // reach.
  const play = d.getByRole("button", { name: "Play motion" });
  await play.scrollIntoViewIfNeeded();
  await play.click();
  await expect(art).toBeInViewport({ ratio: 0.9 });
  const pauseButton = d.getByRole("button", { name: "Pause motion" });
  await expect(pauseButton).toBeInViewport();
  await pauseButton.click();
  await expect(d.getByRole("button", { name: "Resume motion" })).toBeVisible();
  await d.getByRole("button", { name: "Stop motion" }).click();
  await expect(art.locator("path[data-role=current]")).toHaveCount(0);
  await d.getByRole("button", { name: "Return to study", exact: true }).click();
  await expect(d).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("24-cell section controls and stills survive scalar click and blur in WebKit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?study=4d");
  await choosePreset(page, { label: "A crystal meeting its own dual" });
  const stage = page.locator(".tesseract-stage"),
    art = page.locator("#tesseract-artwork");
  const meta = async () =>
    JSON.parse((await art.locator(":scope > desc").textContent())!);
  await expect(stage).toHaveAttribute("aria-busy", "false");
  const offset = page.getByRole("textbox", {
    name: "Slice offset h",
    exact: true,
  });
  await offset.fill("1/5");
  await page
    .getByRole("button", { name: "About Slice offset h", exact: true })
    .click();
  await expect.poll(async () => (await meta()).config.slice).toBe(0.2);
  await page
    .getByRole("combobox", { name: "Show", exact: true })
    .selectOption("cell");
  await page
    .getByRole("spinbutton", { name: "Selected cell", exact: true })
    .fill("5");
  await offset.click();
  await expect.poll(async () => (await meta()).polytope.selectedCell).toBe(4);
  await page
    .getByRole("combobox", { name: "Show", exact: true })
    .selectOption("crystal");
  await page
    .getByRole("button", { name: "About Section spread", exact: true })
    .click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(art.locator("text, foreignObject")).toHaveCount(0);
  const download = page.waitForEvent("download");
  await exportImage(page, "SVG");
  const svg = await readFile((await (await download).path())!, "utf8");
  expect(svg).toContain('data-face="cell24/');
  expect(svg).not.toMatch(/<text|<foreignObject/);
  const mode = page.getByRole("combobox", { name: "View of the 24-cell" });
  await mode.selectOption("orthographic");
  await expect(stage).toHaveAttribute("aria-busy", "false");
  await mode.selectOption("section");
  await expect
    .poll(async () => (await meta()).config)
    .toMatchObject({ mode: "section", slice: 0.2, cell24: { selected: 4 } });
});

for (const [width, height] of [
  [390, 844],
  [844, 390],
])
  test(`overlay journey focus, scalar blur and stable navigation in WebKit at ${width}x${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await page
      .getByRole("button", { name: "Browse notebook examples", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "Notebook examples", exact: true })
      .getByRole("button", { name: "Rules that grow a garden", exact: true })
      .click();
    const d = page.getByRole("dialog", {
      name: "Rules that grow a garden",
      exact: true,
    });
    const positions: number[] = [];
    for (const [i, label, value] of [
      [0, "Circle radius", "1/2"],
      [1, "Minimum radius", "1/50"],
      [2, "Star point", "1/10"],
      [3, "Petal depth", "1/5"],
    ] as const) {
      await expect(d.locator(".journey-art")).toHaveAttribute(
        "aria-busy",
        "false",
      );
      await expect(d.getByRole("textbox")).toHaveCount(1);
      await expect(d.getByRole("combobox")).toHaveCount(0);
      const field = d.getByLabel(label, { exact: true });
      await field.fill(value);
      await d
        .getByRole("button", { name: `About ${label}`, exact: true })
        .click();
      await expect(
        d.getByRole("button", { name: "Open study", exact: true }),
      ).toBeEnabled();
      await expect(d.getByRole("alert")).toHaveCount(0);
      const nav = d.getByRole("group", { name: "Journey steps", exact: true });
      positions.push(
        await nav.evaluate((el) => {
          const box = el.closest("dialog")!;
          return (
            el.getBoundingClientRect().top -
            box.getBoundingClientRect().top +
            box.scrollTop
          );
        }),
      );
      const play = d.getByRole("button", {
        name: /^Play (traversal|reveal|motion)$/,
      });
      await play.scrollIntoViewIfNeeded();
      await play.click();
      await d.getByRole("button", { name: /^Pause / }).click();
      await d.getByRole("button", { name: /^Stop / }).click();
      if (i < 3)
        await nav
          .getByRole("button", { name: "Next step", exact: true })
          .click();
    }
    expect(Math.max(...positions) - Math.min(...positions)).toBeLessThanOrEqual(
      1,
    );
    await d.getByRole("button", { name: "Open study", exact: true }).click();
    const ordinary = page.getByRole("dialog", {
      name: "Curves that smooth themselves",
      exact: true,
    });
    await expect(
      ordinary.getByLabel("Petal depth", { exact: true }),
    ).toHaveValue("0.2");
    await ordinary
      .getByRole("button", { name: "Return to study", exact: true })
      .click();
    await expect(
      page.getByRole("button", {
        name: "Browse notebook examples",
        exact: true,
      }),
    ).toBeFocused();
  });

for (const [width, height] of [
  [440, 860],
  [956, 376],
])
  test(`overlay viewport contains the whole page in WebKit at ${width}x${height}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await page
      .getByRole("button", { name: "Browse notebook examples", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "Notebook examples", exact: true })
      .getByRole("button", { name: "Rules that grow a garden", exact: true })
      .click();
    const d = page.getByRole("dialog", {
      name: "Rules that grow a garden",
      exact: true,
    });
    for (let i = 1; i < 4; i++) {
      await expect(
        d.getByRole("button", { name: "Open study", exact: true }),
      ).toBeEnabled();
      await d.getByRole("button", { name: "Next step", exact: true }).click();
      await expect(d.locator(".journey-step")).toHaveText(`Step ${i + 1} of 4`);
      await expect(d.locator(".journey-art")).toHaveAttribute(
        "aria-busy",
        "false",
      );
      const m = await overlayViewport(d);
      console.log(JSON.stringify({ width, height, step: i + 1, ...m }));
      await page.screenshot({ path: testInfo.outputPath(`step-${i + 1}.png`) });
      expectWholeOverlayPage(m);
      expect(m.borders).toEqual([{ element: "journey-art", width: 1 }]);
    }
  });

// Drawing boxes taller (a tablet upright) and wider (a phone sideways) than
// the page; upright on a phone the box has the page's proportions.
for (const [width, height] of [
  [768, 1024],
  [956, 376],
])
  test(`zoomed overlays paint the whole WebKit viewport at ${width}x${height}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.setViewportSize({ width, height });
    await page.goto("/");
    await page
      .getByRole("button", { name: "Color scheme", exact: true })
      .click();
    await page.getByText("Cobalt & rose", { exact: true }).click();
    await page
      .getByRole("button", { name: "Browse notebook examples", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "Notebook examples", exact: true })
      .getByRole("button", { name: "Rules that grow a garden", exact: true })
      .click();
    const d = page.getByRole("dialog", {
      name: "Rules that grow a garden",
      exact: true,
    });
    for (let i = 1; i < 4; i++) {
      await expect(
        d.getByRole("button", { name: "Open study", exact: true }),
      ).toBeEnabled();
      await d.getByRole("button", { name: "Next step", exact: true }).click();
      await expect(d.locator(".journey-step")).toHaveText(`Step ${i + 1} of 4`);
      await expect(
        d.getByRole("button", { name: "Open study", exact: true }),
      ).toBeEnabled();
      await expectZoomUsesWholeViewport(d);
    }
  });

for (const [width, height] of [
  [1280, 600],
  [390, 844],
  [844, 390],
])
  test(`crystal journey selection, scalar blur and return focus in WebKit at ${width}x${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    const browse = page.getByRole("button", {
      name: "Browse notebook examples",
    });
    await browse.click();
    await page
      .getByRole("dialog", { name: "Notebook examples" })
      .getByRole("button", {
        name: "When a crystal meets its dual",
        exact: true,
      })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "When a crystal meets its dual",
      exact: true,
    });
    const ready = () =>
      expect(dialog.locator(".journey-art")).toHaveAttribute(
        "aria-busy",
        "false",
      );
    await ready();
    for (const [i, label] of [
      "Selected cell",
      "Selected cube",
      "Slice offset h",
    ].entries()) {
      const field = dialog.getByRole(i === 2 ? "textbox" : "spinbutton", {
        name: label,
        exact: true,
      });
      await field.fill(i === 2 ? "1/4" : "7");
      await ready();
      // Safari does not focus a heading or a clicked button. Blurring an
      // input onto either must retain the accepted experiment.
      await dialog.getByRole("heading", { level: 3 }).first().click();
      await expect(field).not.toBeFocused();
      await expect(field).toHaveValue(i === 2 ? "1/4" : "7");
      const meta = JSON.parse(
        (await dialog
          .locator("svg[data-representation] > desc")
          .textContent())!,
      );
      if (i < 2) {
        expect(meta.polytope.selectedCell).toBe(6);
        await dialog.locator("svg[data-representation]").focus();
        await page.keyboard.press("]");
        await expect(field).toHaveValue("8");
        await dialog
          .getByRole("button", { name: "Next step", exact: true })
          .click();
        await expect(dialog.locator(".journey-step")).toHaveText(
          `Step ${i + 2} of 3`,
        );
        await ready();
      } else expect(meta.config.slice).toBe(0.25);
    }
    await dialog
      .getByRole("button", { name: "Return to my study", exact: true })
      .click();
    await expect(dialog).toBeHidden();
    await expect(browse).toBeFocused();
    await expect(page.locator(".example-picker")).toHaveAttribute(
      "data-quiet",
      "",
    );
  });

// The Hopf journey's selection and choice experiments: Safari does not
// focus a clicked button, and a select keeps its choice after blur.
for (const [width, height] of [
  [390, 844],
  [844, 390],
])
  test(`Hopf journey selection and Base path keep focus and choice in WebKit at ${width}x${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    const browse = page.getByRole("button", {
      name: "Browse notebook examples",
    });
    await browse.click();
    await page
      .getByRole("dialog", { name: "Notebook examples" })
      .getByRole("button", { name: "Every point owns a circle", exact: true })
      .click();
    const journey = page.getByRole("dialog", {
      name: "Every point owns a circle",
      exact: true,
    });
    const ready = () =>
      expect(journey.locator(".journey-art")).toHaveAttribute(
        "aria-busy",
        "false",
      );
    const selected = async () =>
      JSON.parse(
        (await journey
          .locator('svg[data-representation="stereo"] > desc')
          .textContent())!,
      ).weave.correspondence.selected;
    await ready();
    const navigation = () =>
      journey.evaluate((d) => {
        const r = d
          .querySelector(".journey-navigation")!
          .getBoundingClientRect();
        return [r.x + d.scrollLeft, r.y + d.scrollTop, r.width, r.height];
      });
    const original = await navigation();
    const field = journey.getByRole("spinbutton", {
      name: "Selected fiber",
      exact: true,
    });
    await field.click();
    await field.fill("4");
    await expect(field).toBeFocused();
    await ready();
    expect(await selected()).toBe(3);
    await journey.getByRole("heading", { level: 3 }).first().click();
    await expect(field).not.toBeFocused();
    await expect(field).toHaveValue("4");
    // A tap on a base point selects it.
    const base = journey.locator('svg[data-representation="base"]');
    await base.locator('g[data-sample="6"]').scrollIntoViewIfNeeded();
    const at = await base.locator('g[data-sample="6"]').evaluate((g) => {
      const c = g.querySelector("circle:last-child") as SVGCircleElement;
      const m = (g as SVGGElement).ownerSVGElement!.getScreenCTM()!;
      const x = c.cx.baseVal.value,
        y = c.cy.baseVal.value;
      return { x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f };
    });
    await page.mouse.click(at.x, at.y);
    await ready();
    await expect(field).toHaveValue("7");
    await base.focus();
    await page.keyboard.press("[");
    await ready();
    await expect(field).toHaveValue("6");
    expect(await selected()).toBe(5);
    await journey
      .getByRole("button", { name: "Next step", exact: true })
      .click();
    await ready();
    expect(await navigation()).toEqual(original);
    const path = journey.getByRole("combobox", {
      name: "Base path",
      exact: true,
    });
    await path.selectOption("latitude");
    await ready();
    await journey.getByRole("heading", { level: 3 }).first().click();
    await expect(path).toHaveValue("latitude");
    await journey
      .getByRole("button", { name: "Return to my study", exact: true })
      .click();
    await expect(journey).toBeHidden();
    await expect(browse).toBeFocused();
    await expect(page.locator(".example-picker")).toHaveAttribute(
      "data-quiet",
      "",
    );
  });

for (const viewport of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
])
  test(
    "implicit atlas entry, scalar blur, inspection and return in WebKit " +
      viewport.width,
    async ({ page }) => {
      const { presetStudy } = await import("../web/spatial/link");
      const source = presetStudy(
        spatialPresets.findIndex((p) => p.name === "Two drops meeting"),
      );
      source.config.implicit.cells = 32;
      await page.setViewportSize(viewport);
      const token = deflateRawSync(
        JSON.stringify({ v: 1, notebook: "3d", study: source }),
      ).toString("base64url");
      await page.goto("/?study=3d#s=" + token);
      await expect(page).not.toHaveURL(/#s=/);
      await expect(page.locator(".spatial-stage")).toHaveAttribute(
        "aria-busy",
        "false",
      );
      await page.getByLabel("Normal x", { exact: true }).fill("7/10");
      await page
        .getByRole("button", { name: "Explore parameter atlas", exact: true })
        .click();
      const atlas = page.getByRole("dialog", {
        name: "A field of possible forms",
        exact: true,
      });
      await expect(atlas).toBeVisible();
      await expect(atlas).toHaveAttribute("data-quiet", "");
      await atlas.getByLabel("Level c to", { exact: true }).fill("pi/2");
      await atlas.getByText("Original quality:", { exact: false }).click();
      await atlas
        .getByRole("button", { name: "Generate atlas", exact: true })
        .click();
      await expect(
        atlas.locator('.atlas-cell[data-state="valid"]'),
      ).toHaveCount(9);
      const last = atlas.getByRole("button", {
        name: "Inspect row 3, column 3",
        exact: true,
      });
      await last.click();
      const adopt = atlas.getByRole("button", {
        name: "Adopt variant",
        exact: true,
      });
      await expect(adopt).toBeEnabled();
      await expect(adopt).toBeInViewport({ ratio: 1 });
      await atlas
        .getByRole("button", { name: "Cancel atlas", exact: true })
        .click();
      await expect(atlas).toBeHidden();
      await expect(page.getByLabel("Normal x", { exact: true })).toHaveValue(
        "7/10",
      );
      await expect(page.getByLabel("Level c", { exact: true })).toHaveValue(
        "0.9",
      );
    },
  );

for (const viewport of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
])
  test(`4D atlas scalar blur, paired inspection and quiet return in WebKit ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto("/?study=4d");
    await choosePreset(page, { label: "A flower below, a bouquet above" });
    await expect(page.locator(".tesseract-stage")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    const entry = page.getByRole("button", {
      name: "Explore parameter atlas",
      exact: true,
    });
    await entry.click();
    const atlas = page.getByRole("dialog", {
      name: "A field of possible worlds",
      exact: true,
    });
    await expect(atlas).toBeVisible();
    await expect(atlas).toHaveAttribute("data-quiet", "");
    await atlas
      .getByLabel("Central latitude α from", { exact: true })
      .fill("pi/5");
    await atlas.getByText("Original quality:", { exact: false }).click();
    await atlas
      .getByRole("button", { name: "Generate atlas", exact: true })
      .click();
    await expect(atlas.locator('.atlas-cell[data-state="valid"]')).toHaveCount(
      9,
    );
    await atlas
      .getByRole("button", { name: "Inspect row 2, column 2", exact: true })
      .click();
    // The paired inspection is drawn live, both panes.
    await expect(
      atlas.locator("#atlas-inspected svg[data-representation]"),
    ).toHaveCount(2);
    await expect(
      atlas.getByRole("button", { name: "Adopt variant", exact: true }),
    ).toBeEnabled();
    await atlas
      .getByRole("button", { name: "Cancel atlas", exact: true })
      .click();
    await expect(entry).toBeFocused();
    await expect(page.locator(".tesseract-app .atlas-entry")).toHaveAttribute(
      "data-quiet",
      "",
    );
    await expect(
      page.locator("#tesseract-artwork svg[data-representation]"),
    ).toHaveCount(2);
  });

test("current-curve import preserves focus, labels and scroll ownership in WebKit", async ({
  page,
}) => {
  await checkCurrentCurveReturn(page);
});

test("fitting action help stays centered and immediately below its button across layouts", async ({
  page,
}) => {
  await checkFitActionHelpLayout(page);
});

test("outline correction handles pointer, keyboard, history and rotations in WebKit", async ({
  page,
}) => {
  await checkOutlineCorrection(page);
});

test("correction recomputation keeps controls and measurements steady in WebKit", async ({
  page,
}) => {
  await checkCorrectionStability(page);
});

test("outline close-up zoom preserves geometry and separates multitouch from correction", async ({
  page,
}) => {
  await checkOutlineZoom(page);
});

test("an open current curve waits for Close outline, then behaves as any outline", async ({
  page,
}) => {
  await checkOpenCurveImport(page);
});

test("fit refusals read as errors beside the action that caused them", async ({
  page,
}) => {
  await checkFitErrorsBesideActions(page);
});

test("a pinch or a scroll zooms the outline about the pointer, as on the loom's panes", async ({
  page,
}) => {
  await checkOutlineTrackpad(page);
});

test("fitting an outline moves no control above it", async ({ page }) => {
  await checkFittingKeepsControls(page);
});

test("a button its own press disables keeps keyboard focus", async ({
  page,
}) => {
  await checkDisablingKeepsFocus(page);
});

test("a press near the outline selects; only a deliberate drag corrects", async ({
  page,
}) => {
  await checkCorrectionDragThreshold(page);
});

test("a drawn stroke's closing segment can be corrected", async ({ page }) => {
  await checkDrawnClosingSegment(page);
});

test("the keyboard steps through outline points", async ({ page }) => {
  await checkKeyboardPointStepping(page);
});

test("pressing the drawing focuses it without a ring", async ({ page }) => {
  await checkDrawingFocusRing(page);
});

test("outline drags pan open space and reserve nearby strokes for correction", async ({
  page,
}) => {
  await checkOutlineOpenSpacePan(page);
});

test("each drawing pane keeps its own zoom and trackpad behavior in Safari's engine", async ({
  page,
}) => {
  await checkPaneViewsAreIndependentAndKept(page);
  await checkPreviewTrackpad(page);
});

test("an engraving left without a target hands on keyboard focus, not a click's, and Probe heads its own section in Safari", async ({
  page,
}) => {
  await page.goto("/");
  const plot = page.locator(".plot-wrap");
  const frames = () =>
    page.evaluate(
      () =>
        new Promise((done) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => setTimeout(done, 100)),
          ),
        ),
    );
  await choosePreset(page, { label: "Light inside a circle" });
  await expect(plot).toHaveAttribute("aria-busy", "false");
  const probe = page.getByRole("group", { name: "Probe", exact: true });
  const [rule, heading] = await Promise.all([
    probe.boundingBox(),
    probe.locator("legend").boundingBox(),
  ]);
  expect(heading!.y).toBeGreaterThan(rule!.y + 10);
  await expect(probe.locator("legend")).toHaveText("PROBE", {
    useInnerText: true,
  });
  await choosePreset(page, { label: "Contours around two foci" });
  await expect(plot).toHaveAttribute("aria-busy", "false");
  const engraving = page.getByRole("region", {
    name: "Finite engraving settings",
  });
  const toggle = engraving.getByRole("checkbox", {
    name: "Finite engraving",
    exact: true,
  });
  const levels = page.getByRole("checkbox", {
    name: "Family of levels",
    exact: true,
  });
  await levels.click();
  await expect(engraving.getByRole("alert")).toContainText(
    "uses no parameter an engraving can vary",
  );
  // A click on the label: Safari focuses nothing, and no script does.
  await engraving.getByText("Finite engraving", { exact: true }).click();
  await expect(engraving).toHaveCount(0);
  await frames();
  expect(
    await page.evaluate(() => document.activeElement === document.body),
  ).toBe(true);
  await levels.click();
  await expect(plot).toHaveAttribute("aria-busy", "false");
  await engraving.getByText("Finite engraving", { exact: true }).click();
  await expect(toggle).toBeChecked();
  await levels.click();
  await expect(engraving.getByRole("alert")).toBeVisible();
  // From the keyboard, the reader continues after where the section stood.
  await toggle.focus();
  await page.keyboard.press("Space");
  await expect(engraving).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.activeElement !== document.body &&
          !!document.activeElement?.closest("aside"),
      ),
    )
    .toBe(true);
});

test("implicit engraving scalar blur, selection and native-stack refusal work in Safari", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await choosePreset(page, { label: "Contours around two foci" });
  const plot = page.locator(".plot-wrap");
  await expect(plot).toHaveAttribute("aria-busy", "false");
  const from = page.getByLabel("Family from", { exact: true });
  await from.fill("pi/10");
  // Tab settles the draft nearby before a pointer action scrolls the
  // distant layer controls into view on the phone layout.
  await from.press("Tab");
  await expect(from).not.toBeFocused();
  await expect
    .poll(
      async () => JSON.parse((await plot.getAttribute("data-family"))!).from,
    )
    .toBeCloseTo(Math.PI / 10, 12);
  await expect(plot).toHaveAttribute("aria-busy", "false");
  await page
    .getByRole("checkbox", { name: "Construction lines", exact: true })
    .check();
  await page
    .getByLabel("Family presentation", { exact: true })
    .selectOption("selected");
  await expect(page.locator("#artwork [data-testid=contour-path]")).toHaveCount(
    2,
  );
  await expect(
    page.locator("#artwork [data-testid=contour-normal]"),
  ).not.toHaveCount(0);
  await page
    .getByRole("checkbox", { name: "Family of levels", exact: true })
    .click();
  await expect(page.locator(".family-panel")).toContainText(
    "uses no parameter an engraving can vary",
  );
  await page
    .getByRole("checkbox", { name: "Family of levels", exact: true })
    .click();
  await expect(page.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await expect(
    page.getByRole("button", { name: "Export image", exact: true }),
  ).toBeEnabled();
  await page
    .getByRole("checkbox", { name: "Finite engraving", exact: true })
    .click();
  await expect(page.locator("#artwork [data-family-member]")).toHaveCount(0);
  await page
    .getByRole("checkbox", { name: "Finite engraving", exact: true })
    .click();
  await expect(from).toHaveValue("pi/10");
});

for (const label of ["A knot remembers", "A surface remembers its bending"])
  test(`${label}: engraving scalar blur, label clicks and range spacing work in WebKit`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/?study=3d");
    await choosePreset(page, { label });
    const stage = page.locator(".spatial-stage"),
      panel = page.getByRole("region", {
        name: "Spatial finite engraving settings",
      });
    await expect(stage).toHaveAttribute("aria-busy", "false");
    const from = panel.getByRole("textbox", {
      name: "Family from",
      exact: true,
    });
    const gaps = await panel.evaluate((p) => {
      const pair = p.querySelector(".pair")!,
        before = pair.previousElementSibling!,
        after = pair.nextElementSibling!;
      return [
        pair.getBoundingClientRect().top -
          before.getBoundingClientRect().bottom,
        after.getBoundingClientRect().top - pair.getBoundingClientRect().bottom,
      ];
    });
    expect(gaps.every((g) => g >= 0)).toBe(true);
    await from.fill("pi/10");
    await panel.getByText("Family members", { exact: true }).click();
    await expect
      .poll(
        async () =>
          JSON.parse((await stage.getAttribute("data-family")) ?? "{}").from,
      )
      .toBe(Math.PI / 10);
    await expect(stage).toHaveAttribute("aria-busy", "false");
    await panel
      .getByLabel("Family presentation", { exact: true })
      .selectOption("selected");
    await selectMember(page, 4);
    await expect
      .poll(
        async () =>
          JSON.parse((await stage.getAttribute("data-engraving")) ?? "{}")
            .visible,
      )
      .toEqual([4]);
    await panel.getByText("Finite engraving", { exact: true }).click();
    await expect(
      panel.getByLabel("Finite engraving", { exact: true }),
    ).not.toBeChecked();
    await panel.getByText("Finite engraving", { exact: true }).click();
    await expect(from).toHaveValue("pi/10");
    await expect(stage).toHaveAttribute("aria-busy", "false");
    await page.getByRole("button", { name: "Animation", exact: true }).click();
    await page
      .getByRole("button", { name: "Play animation", exact: true })
      .click();
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    const progress = page.getByRole("slider", {
      name: "Animation progress",
      exact: true,
    });
    await progress.focus();
    await page.keyboard.press("End");
    await expect(stage).toHaveAttribute("data-time", "1");
    // The knot plays its phrase once, ending at its end; the surface's
    // reveal goes back and forth, ending where it began.
    await expect(stage).toHaveAttribute(
      "data-progress",
      label === "A knot remembers" ? "1" : "0",
    );
    await page
      .getByRole("button", { name: /^(Stop|Back to study)$/, exact: true })
      .click();
  });

test("a rectangle aspect edit, field switch and blur stay reachable in WebKit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 760 });
  await page.goto("/");
  await choosePreset(page, { label: "Two modes in a rectangular window" });
  const aspect = page.getByLabel("Aspect ratio W", { exact: true });
  const field = page.getByLabel("Field", { exact: true });
  const border = page.getByTestId("rectangle-boundary");
  await aspect.click();
  await expect(aspect).toBeFocused();
  await aspect.fill("2/3");
  await aspect.blur();
  await expect(aspect).not.toBeFocused();
  await expect
    .poll(() =>
      border.evaluate(
        (e) =>
          Number(e.getAttribute("width")) / Number(e.getAttribute("height")),
      ),
    )
    .toBeCloseTo(2 / 3, 12);
  await field.selectOption("expression");
  await expect(border).toHaveCount(0);
  await field.selectOption("rectangle");
  await expect(aspect).toHaveValue("2/3");
  await expect(border).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});

test("the plaque workshop moves focus in and back out without Safari rings after a click, and with them from the keyboard", async ({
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
  const entry = d.getByRole("button", { name: "Make physical…" });
  const back = d.getByRole("button", { name: "Back to the lace" });
  // By click: Safari focuses no clicked button, so the script does, quietly.
  await entry.click();
  await expect(back).toBeFocused();
  await expect(d).toHaveAttribute("data-quiet", "");
  await back.click();
  await expect(entry).toBeFocused();
  await expect(d).toHaveAttribute("data-quiet", "");
  // By keyboard: the same moves, ringed; Escape returns to the lace.
  await entry.press("Enter");
  await expect(back).toBeFocused();
  await expect(d).not.toHaveAttribute("data-quiet", "");
  await page.keyboard.press("Escape");
  await expect(entry).toBeFocused();
  await expect(d).toBeVisible();
});

test("Print a detail moves focus in and back out quietly after a click, ringed from the keyboard, and takes a region typed and left", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page
    .locator(
      '[data-lace-example][data-example-title="Seven-pointed stars receding to the rim"]',
    )
    .click();
  const d = page.getByRole("dialog", { name: "Hyperbolic lace" });
  await expect(d.locator("#lace-artwork")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await d.getByRole("button", { name: "Make physical…" }).click();
  const w = d.locator("section.lace-workshop-controls");
  await w.getByLabel("Lines", { exact: true }).selectOption("motif");
  await w.getByLabel("Diameter (mm)", { exact: true }).fill("80");
  await w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await expect(w.getByRole("status")).toContainText("Prepared", {
    timeout: 60_000,
  });
  const entry = d.getByRole("button", { name: "Print a detail…" });
  const back = d.getByRole("button", { name: "Back to the whole piece" });
  // By click: the script moves focus, quietly.
  await entry.click();
  await expect(back).toBeFocused();
  await expect(d).toHaveAttribute("data-quiet", "");
  const status = d
    .getByRole("region", { name: "Print a detail" })
    .getByRole("status");
  await expect(status).toHaveText("Cut and validated.", { timeout: 30_000 });
  // A constant typed and left resolves, and the detail is cut again.
  const x = d.getByLabel("Center x", { exact: true });
  await x.fill("pi");
  await x.blur();
  await expect(x).toHaveValue("pi");
  await expect(status).toHaveText("Cut and validated.", { timeout: 30_000 });
  await back.click();
  await expect(entry).toBeFocused();
  await expect(d).toHaveAttribute("data-quiet", "");
  // By keyboard: the same moves, ringed.
  await entry.press("Enter");
  await expect(back).toBeFocused();
  await expect(d).not.toHaveAttribute("data-quiet", "");
  await back.press("Enter");
  await expect(entry).toBeFocused();
  await expect(d).not.toHaveAttribute("data-quiet", "");
});

test("three bodies: entry, scalar blur, restore, phone playback and return preserve focus", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.locator(".plot-wrap")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const trigger = page.getByRole("button", {
    name: "Browse notebook examples",
  });
  await trigger.click();
  await page.locator('[data-threebody-example="0"]').click();
  const d = page.getByRole("dialog", { name: "Three bodies" });
  await expect(d).toHaveAttribute("data-quiet", "");
  await expect(
    d.getByRole("button", { name: "Return to study", exact: true }),
  ).toBeFocused();
  const art = d.locator("#threebody-artwork");
  await expect(art).toHaveAttribute("aria-busy", "false", { timeout: 30_000 });
  // On a phone the drawing leads the controls.
  const drawing = (await art.boundingBox())!;
  const pick = d.getByLabel("Configuration", { exact: true });
  expect(drawing.y + drawing.height).toBeLessThan(
    (await pick.boundingBox())!.y,
  );
  // A constant typed and left resolves through the shared parser.
  const x = d
    .locator('fieldset.threebody-body[data-body="3"]')
    .getByLabel("Velocity x", { exact: true });
  await x.fill("pi/4");
  await x.blur();
  await expect(art).toHaveAttribute("aria-busy", "false", { timeout: 30_000 });
  await expect(d.getByRole("alert")).toHaveCount(0);
  // Restore by a click brings back the configuration.
  await d.getByRole("button", { name: "Restore Figure-eight" }).click();
  await expect(art).toHaveAttribute("aria-busy", "false", { timeout: 30_000 });
  await expect(d.locator(".threebody-edited")).toHaveCount(0);
  // Play, pause and stop by clicks alone, which Safari does not follow
  // with focus; Play brings the drawing into view.
  const play = d.getByRole("button", { name: "Play motion" });
  await play.scrollIntoViewIfNeeded();
  await play.click();
  await expect(art).toBeInViewport({ ratio: 0.9 });
  const pauseButton = d.getByRole("button", { name: "Pause motion" });
  await expect(pauseButton).toBeInViewport();
  await pauseButton.click();
  await expect(d.getByRole("button", { name: "Resume motion" })).toBeVisible();
  await d.getByRole("button", { name: "Stop motion" }).click();
  await expect(
    d.getByRole("slider", { name: "Animation progress" }),
  ).toHaveValue("0");
  await d.getByRole("button", { name: "Return to study", exact: true }).click();
  await expect(d).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("three bodies in space: entry, a z value's blur, named views, restore, phone playback and return preserve focus", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?study=3d");
  await expect(page.locator(".spatial-stage")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 30_000 },
  );
  const trigger = page.getByRole("button", {
    name: "Browse notebook examples",
  });
  await trigger.click();
  await page
    .locator(
      '[data-threebody-example][data-example-title="The figure-eight, seen in space"]',
    )
    .click();
  const d = page.getByRole("dialog", { name: "Three bodies in space" });
  await expect(d).toHaveAttribute("data-quiet", "");
  await expect(
    d.getByRole("button", { name: "Return to study", exact: true }),
  ).toBeFocused();
  const art = d.locator("#threebody-space-artwork");
  await expect(art).toHaveAttribute("aria-busy", "false", { timeout: 30_000 });
  const drawing = (await art.boundingBox())!;
  const pick = d.getByLabel("Configuration", { exact: true });
  expect(drawing.y + drawing.height).toBeLessThan(
    (await pick.boundingBox())!.y,
  );
  // A named view by a click turns the drawing, though Safari leaves focus
  // where it was.
  const view = await art.getAttribute("data-view");
  await d.getByRole("button", { name: "Side", exact: true }).click();
  await expect(art).not.toHaveAttribute("data-view", view!);
  // A constant typed into a z value and left resolves through the shared
  // parser.
  const z = d
    .locator('fieldset.threebody-body[data-body="1"]')
    .getByLabel("Velocity z", { exact: true });
  await z.fill("pi/40");
  await z.blur();
  await expect(art).toHaveAttribute("aria-busy", "false", { timeout: 30_000 });
  await expect(d.getByRole("alert")).toHaveCount(0);
  await expect(d.locator(".threebody-edited")).toHaveCount(1);
  await d
    .getByRole("button", { name: "Restore The figure-eight, in its plane" })
    .click();
  await expect(art).toHaveAttribute("aria-busy", "false", { timeout: 30_000 });
  await expect(d.locator(".threebody-edited")).toHaveCount(0);
  const play = d.getByRole("button", { name: "Play motion" });
  await play.scrollIntoViewIfNeeded();
  await play.click();
  await expect(art).toBeInViewport({ ratio: 0.9 });
  const pauseButton = d.getByRole("button", { name: "Pause motion" });
  await expect(pauseButton).toBeInViewport();
  await pauseButton.click();
  await expect(d.getByRole("button", { name: "Resume motion" })).toBeVisible();
  await d.getByRole("button", { name: "Stop motion" }).click();
  await expect(
    d.getByRole("slider", { name: "Animation progress" }),
  ).toHaveValue("0");
  await d.getByRole("button", { name: "Return to study", exact: true }).click();
  await expect(d).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("Make physical opens, prepares and returns by clicks in WebKit", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?study=3d");
  await expect(page.locator(".app:visible .spatial-stage")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const entry = page
    .locator(".app:visible")
    .getByRole("button", { name: "Make physical…" });
  await entry.click();
  const d = page.getByRole("dialog", { name: "A printable sculpture" });
  await expect(d).toHaveAttribute("data-quiet", "");
  await expect(
    d.getByRole("button", { name: "Return to study", exact: true }),
  ).toBeFocused();
  const view = d.locator(".paths-view");
  await expect(view).toHaveAttribute("aria-busy", "false", { timeout: 60_000 });
  await expect(d.locator(".paths-verdict")).toContainText("Validated");
  // On a phone the drawing leads the controls.
  const drawing = (await d.locator(".paths-canvas").boundingBox())!;
  const size = (await d
    .getByLabel("Size (mm)", { exact: true })
    .boundingBox())!;
  expect(drawing.y + drawing.height).toBeLessThan(size.y);
  // A constant typed and left resolves through the shared parser, and
  // Prepare by a click alone builds it.
  const diameter = d.getByLabel("Tube diameter (mm)", { exact: true });
  await diameter.fill("7/2");
  await diameter.blur();
  await expect(d.locator(".paths-canvas")).toHaveAttribute(
    "data-stale",
    "true",
  );
  await d.getByRole("button", { name: "Prepare solid" }).click();
  await expect(d.locator(".paths-canvas")).not.toHaveAttribute("data-stale", {
    timeout: 60_000,
  });
  await expect(d.getByRole("alert")).toHaveCount(0);
  await d.getByRole("button", { name: "Return to study", exact: true }).click();
  await expect(d).toBeHidden();
  await expect(entry).toBeFocused();
});

test("Make physical for a 2D study opens, prepares and returns by clicks in WebKit", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const entry = page.getByRole("button", { name: "Make physical…" });
  await expect(entry).toBeEnabled();
  await entry.click();
  const d = page.getByRole("dialog", { name: "A printable relief" });
  await expect(d).toHaveAttribute("data-quiet", "");
  await expect(
    d.getByRole("button", { name: "Return to study", exact: true }),
  ).toBeFocused();
  const canvas = d.locator(".lace-workshop-canvas");
  await expect(d.getByRole("status")).toContainText("Prepared", {
    timeout: 60_000,
  });
  // On a phone the drawing leads the controls.
  const drawing = (await canvas.boundingBox())!;
  const diameter = d.getByLabel("Diameter (mm)", { exact: true });
  expect(drawing.y + drawing.height).toBeLessThan(
    (await diameter.boundingBox())!.y,
  );
  // A constant typed and left resolves through the shared parser, and
  // Prepare by a click alone builds it.
  await diameter.fill("2*50");
  await diameter.blur();
  await expect(canvas).toHaveAttribute("data-stale", "true");
  await d.getByRole("button", { name: "Prepare solid" }).click();
  await expect(canvas).not.toHaveAttribute("data-stale", { timeout: 60_000 });
  await expect(d.getByRole("alert")).toHaveCount(0);
  await d.getByRole("button", { name: "Return to study", exact: true }).click();
  await expect(d).toBeHidden();
  await expect(entry).toBeFocused();
});

test("Make physical over a three-body study returns focus to that study in WebKit", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page.locator('[data-threebody-example="0"]').click();
  const study = page.getByRole("dialog", { name: "Three bodies" });
  const entry = study.getByRole("button", { name: "Make physical…" });
  await expect(entry).toBeEnabled({ timeout: 60_000 });
  // By click: Safari focuses no clicked button, so the script does, quietly.
  await entry.click();
  const w = page.getByRole("dialog", { name: "A space-time braid" });
  await expect(w).toHaveAttribute("data-quiet", "");
  await expect(
    w.getByRole("button", { name: "Return to study", exact: true }),
  ).toBeFocused();
  await expect(w.locator(".paths-verdict")).toContainText("Validated", {
    timeout: 60_000,
  });
  // A time axis typed as a constant resolves through the shared parser.
  const lift = w.getByLabel("Time axis (length per time)", { exact: true });
  await lift.fill("1/4");
  await lift.blur();
  await expect(w.locator(".paths-canvas")).toHaveAttribute(
    "data-stale",
    "true",
  );
  await w.getByRole("button", { name: "Prepare solid" }).click();
  await expect(w.locator(".paths-canvas")).not.toHaveAttribute("data-stale", {
    timeout: 60_000,
  });
  await w.getByRole("button", { name: "Return to study", exact: true }).click();
  await expect(w).toBeHidden();
  await expect(study).toBeVisible();
  await expect(entry).toBeFocused();
  await expect(study).toHaveAttribute("data-quiet", "");
  // By keyboard: Escape leaves the workshop for the study, not the
  // notebook.
  await entry.press("Enter");
  await expect(
    w.getByRole("button", { name: "Return to study", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(w).toBeHidden();
  await expect(entry).toBeFocused();
  await expect(study).toBeVisible();
});

test("the zoetrope opens over a three-body study, turns and returns the focus in WebKit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page.locator('[data-threebody-example="0"]').click();
  const study = page.getByRole("dialog", { name: "Three bodies" });
  const entry = study.getByRole("button", { name: "Open the zoetrope…" });
  await expect(entry).toBeEnabled({ timeout: 60_000 });
  // By click: Safari focuses no clicked button, so the script does, quietly.
  await entry.click();
  const d = page.getByRole("dialog", { name: "A three-body zoetrope" });
  const back = d.getByRole("button", { name: "Return to three bodies" });
  await expect(d).toHaveAttribute("data-quiet", "");
  await expect(back).toBeFocused();
  const art = d.locator("canvas#zoetrope-artwork");
  await expect(art).toHaveAttribute("aria-busy", "false", { timeout: 60_000 });
  // The view is drawn, and a turned drum draws another.
  const picture = () =>
    art.evaluate((c) => (c as HTMLCanvasElement).toDataURL("image/png"));
  const first = await picture();
  expect(first.length).toBeGreaterThan(20_000);
  await d.getByRole("slider", { name: "Animation progress" }).fill("0.25");
  await expect(art).toHaveAttribute("data-picture", "5");
  expect(await picture()).not.toBe(first);
  await d.getByRole("button", { name: "Resume motion" }).click();
  await expect(art).not.toHaveAttribute("data-picture", "5");
  await d.getByRole("button", { name: "Stop motion" }).click();
  await expect(art).toHaveAttribute("data-picture", "1");
  await back.click();
  await expect(d).toBeHidden();
  await expect(entry).toBeFocused();
  await expect(study).toHaveAttribute("data-quiet", "");
});

// Safari encodes no WebP, so the export settings offer MP4 alone. Changing a
// setting checks the formats again; until then the form kept showing what
// was last found, rather than offering both formats for a moment. An
// Export format menu flashing in above the sliders moved each one from
// under the finger mid-drag, so in a workspace on iOS a drag moved the
// resolution one step (the page's own scroll anchoring hid it in the
// notebooks).
test("the export sliders stay put while their formats are checked again", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page.locator('[data-garden-example="0"]').click();
  const d = page.getByRole("dialog", { name: "The Apollonian garden" });
  await expect(d.locator("#garden-artwork")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  const settings = d.locator("#garden-export-settings");
  await settings.locator("summary").click();
  const resolution = settings.getByLabel("Export resolution", { exact: true });
  await expect(resolution).toBeVisible();
  // The formats as first checked: MP4 alone, so no menu.
  await expect(
    settings.getByLabel("Export format", { exact: true }),
  ).toHaveCount(0);
  await expect(
    d.getByRole("button", { name: /^Export MP4 video/ }),
  ).toBeEnabled();
  // Watch every change to the form while the resolution steps down.
  await settings.evaluate((s) => {
    const w = window as unknown as { seen: number[]; menus: number };
    const slider = s.querySelector('[aria-label="Export resolution"]')!;
    w.seen = [];
    w.menus = 0;
    new MutationObserver(() => {
      w.seen.push(slider.getBoundingClientRect().top);
      if (
        Array.from(s.querySelectorAll("label")).some(
          (l) => l.textContent === "Export format",
        )
      )
        w.menus++;
    }).observe(s, { subtree: true, childList: true, characterData: true });
  });
  const top = (await resolution.boundingBox())!.y;
  await resolution.focus();
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("ArrowLeft");
    await expect(
      d.getByRole("button", { name: /^Export MP4 video/ }),
    ).toBeEnabled();
  }
  const { seen, menus } = await page.evaluate(() => {
    const w = window as unknown as { seen: number[]; menus: number };
    return { seen: w.seen, menus: w.menus };
  });
  expect(menus).toBe(0);
  expect(seen.length).toBeGreaterThan(0);
  for (const y of seen) expect(Math.abs(y - top)).toBeLessThan(0.5);
});

test("Newton basins: removing a root by click moves focus to Add root without a ring, and a root field keeps its text on blur", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page.locator('[data-newton-example="3"]').click();
  const d = page.getByRole("dialog", { name: "Newton basins" });
  const plane = d.locator('[data-pane="newton"]');
  await expect(plane).toHaveAttribute("data-status", /final|stopped/, {
    timeout: 30_000,
  });
  // Opened by a click, the way back has focus without a ring.
  await expect(
    d.getByRole("button", { name: "Return to study", exact: true }),
  ).toBeFocused();
  await expect(d).toHaveAttribute("data-quiet", "");
  // Safari does not focus a clicked button; the removed one's focus goes
  // to Add root, quiet after the pointer.
  await d.getByRole("button", { name: "Remove root 2" }).click();
  await expect(d.locator("[data-root-row]")).toHaveCount(3);
  await expect(d.getByRole("button", { name: "Add root" })).toBeFocused();
  await expect(d).toHaveAttribute("data-quiet", "");
  // A root's text survives blur, and its value reaches the plane.
  const re = d.getByRole("textbox", { name: "Re r₁", exact: true });
  await re.fill("1/2");
  await d.getByRole("heading", { name: "Roots" }).click();
  await expect(re).toHaveValue("1/2");
  await expect
    .poll(
      async () => JSON.parse((await plane.getAttribute("data-roots"))!)[0].at.x,
    )
    .toBe(0.5);
  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(d).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Browse notebook examples" }),
  ).toBeFocused();
});

// Opened by a click, the Mandelbrot and Julia sets give the way back focus
// without a ring, as iOS Safari would otherwise draw after a tap; opened
// from the keyboard, the ring shows.
test("Mandelbrot and Julia sets: a click entry focuses Return to study without a ring, as does the progress help's export link", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  await page.locator('[data-escape-example="0"]').click();
  const d = page.getByRole("dialog", { name: "Mandelbrot and Julia sets" });
  const back = d.getByRole("button", { name: "Return to study", exact: true });
  await expect(back).toBeFocused();
  await expect(d).toHaveAttribute("data-quiet", "");
  // The progress help's link focuses the export settings, quiet after a
  // click, though Safari does not focus the clicked link itself.
  await d.getByRole("button", { name: "About Animation progress" }).click();
  await d.getByRole("button", { name: "exported movie" }).click();
  await expect(d.locator("#escape-export-settings summary")).toBeFocused();
  await expect(d).toHaveAttribute("data-quiet", "");
  await back.click();
  await expect(d).toHaveCount(0);
  // From the keyboard, the way back is focused with its ring.
  const browse = page.getByRole("button", { name: "Browse notebook examples" });
  await browse.focus();
  await page.keyboard.press("Enter");
  const card = page.locator('[data-escape-example="0"]');
  await card.focus();
  await page.keyboard.press("Enter");
  await expect(back).toBeFocused();
  await expect(d).not.toHaveAttribute("data-quiet", "");
});

test("a relief's wall guide saves in Safari as a PDF that rereads at true size", async ({
  page,
}) => {
  test.setTimeout(300_000);
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const g = page.getByRole("dialog", { name: "Notebook examples" });
  await g
    .locator(`[data-example-title="Ellipse & its evolute"]`)
    .first()
    .click();
  await g.waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Make physical…" }).click();
  const d = page.getByRole("dialog", { name: "A printable relief" });
  const field = (label: string) => d.getByLabel(label, { exact: true });
  await field("Back").selectOption("keyhole");
  await field("Thicken the back").check();
  await field("Seats").selectOption("2");
  await field("Spread (mm)").fill("70");
  await d.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  await expect(d.getByRole("status")).toContainText("Prepared", {
    timeout: 120_000,
  });
  // Saved as bytes, so iOS Safari keeps the workshop rather than opening
  // the PDF in its place; the file is still a PDF by name and content.
  await field("Wall guide paper").selectOption("full");
  const download = page.waitForEvent("download");
  await d.getByRole("button", { name: "Save wall guide (PDF) ↓" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/-wall-guide-full\.pdf$/);
  const pdf = readPdf(await readFile((await file.path())!));
  const shanks = pdf.sheets[0].marks
    .filter((m) => m.tag === "Fastener" && m.points.length === 5)
    .map((m) => ({
      at: middle(m.points),
      r: middle(m.points)[0] - Math.min(...m.points.map((p) => p[0])),
    }))
    .filter((c) => Math.abs(c.r - 1.75) < 1e-3)
    .map((c) => c.at);
  expect(shanks).toHaveLength(2);
  expect(Math.abs(shanks[1][0] - shanks[0][0] - 70)).toBeLessThan(1e-3);
  await expect(d).toBeVisible();
});

// Safari rings a way back focused by script after a tap. A loop's history opens
// its flow first and the relief from there, which must still know of the tap.
for (const [title, over] of [
  ["The Flower Remembers", "Curves that smooth themselves"],
  ["Thirteen Circles and Their Squares", "The complex loom"],
  ["Where Three Basins Meet", "Newton basins"],
  ["The Crown of Curvature", undefined],
] as const)
  test(`${title} opens and closes in Safari with a ring only for the keyboard`, async ({
    page,
  }) => {
    await page.goto("/");
    const d = page.getByRole("dialog", { name: "A printable relief" });
    const back = d.getByRole("button", { name: "Return to study" });
    const quiet = "[data-quiet] :focus, [data-quiet]:focus";
    for (const via of ["pointer", "keyboard"] as const) {
      await page
        .getByRole("button", { name: "Browse notebook examples" })
        .click();
      const card = page
        .getByRole("dialog", { name: "Notebook examples" })
        .locator(`[data-example-title="${title}"]`);
      if (via === "pointer") await card.click();
      else await card.press("Enter");
      await expect(back).toBeFocused();
      const rings = via === "pointer" ? 1 : 0;
      await expect(page.locator(quiet)).toHaveCount(rings);
      if (via === "pointer") await back.click();
      else await back.press("Enter");
      await expect(d).toBeHidden();
      if (!over) continue;
      // Back to the flow, as it was reached, then to the notebook.
      const flow = page.getByRole("dialog", { name: over });
      await expect(
        flow.getByRole("button", { name: "Make physical…" }),
      ).toBeFocused();
      await expect(page.locator(quiet)).toHaveCount(rings);
      await flow.getByRole("button", { name: "Return to study" }).click();
      await expect(flow).toBeHidden();
    }
  });
