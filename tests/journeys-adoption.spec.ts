import { test, expect } from "@playwright/test";
import {
  choosePreset,
  examplesButton,
  chooseNotebook,
  exportImage,
  open,
} from "./helpers";
import {
  gallery,
  journeyTitles,
  settled,
  copiedStudy,
} from "./gallery-helpers";
import {
  journey,
  expectGeodesic,
  journeyDrawingReady,
  startJourney,
  journeyReady,
  excursion,
} from "./journey-helpers";
import { readFile } from "node:fs/promises";
import { presets } from "../web/presets";
import { decodePng } from "./png";
import { decodeVideo, probe as videoProbe } from "./video";

// Entering a journey, adopting its study, and returning to the study left
// behind: edits, cameras, playback and exports. Split from the other journey
// specs (tests/journey-helpers.ts).

test("shadow journey keeps the edited root's complete paired composition through motion and navigation", async ({
  page,
}) => {
  // Keep a paired notebook mounted behind the preview as well: panel IDs
  // must belong to their own drawing, and neither pane may be dropped.
  await page.goto("/?study=4d");
  await choosePreset(page, { label: "The second time around" });
  await settled(page);
  const dialog = await excursion(page, journeyTitles[4], 2);
  const art = dialog.locator(".journey-art");
  const panels = art.locator("svg[data-representation]");
  await expect(panels).toHaveCount(2);
  for (const panel of await panels.all())
    await expect(panel).toHaveAttribute("viewBox", "0 0 1000 760");
  // Each pane must occupy its own half. CSS sizing the outer drawing must
  // not override the nested SVG viewport widths and clip the second view.
  const panelBoxes = await panels.evaluateAll((items) =>
    items.map((el) => {
      const box = el.getBoundingClientRect();
      return { x: box.x, width: box.width };
    }),
  );
  expect(panelBoxes[0].x + panelBoxes[0].width).toBeCloseTo(panelBoxes[1].x, 0);
  expect(panelBoxes[0].width).toBeCloseTo(panelBoxes[1].width, 0);
  expect(
    await panels.evaluateAll((items) =>
      items.map((el) => el.getAttribute("data-representation")),
    ),
  ).toEqual(["diagram", "orthographic"]);
  await expect(art.locator("svg text")).toHaveCount(0);
  const input = dialog.getByLabel("Radius r", { exact: true });
  await input.fill("pi/2");
  await expect
    .poll(
      async () =>
        JSON.parse((await art.locator("svg > desc").first().textContent())!)
          .config.root.radius,
    )
    .toBe(Math.PI / 2);
  const still = await panels.last().innerHTML();
  await dialog
    .getByRole("button", { name: "Play animation", exact: true })
    .click();
  const progress = dialog.getByLabel("Animation progress", { exact: true });
  await expect
    .poll(async () => Number(await progress.inputValue()))
    .toBeGreaterThan(0.03);
  await dialog.getByRole("button", { name: "Pause", exact: true }).click();
  await progress.fill("0.5");
  await expect.poll(async () => panels.last().innerHTML()).not.toBe(still);
  await expect(panels).toHaveCount(2);
  await dialog.getByRole("button", { name: "Stop", exact: true }).click();
  await expect.poll(async () => panels.last().innerHTML()).toBe(still);
  await dialog
    .getByRole("button", { name: "Previous step", exact: true })
    .click();
  await expect(
    dialog.getByRole("heading", {
      name: "A crystal meeting its own dual",
      exact: true,
    }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Next step", exact: true }).click();
  await expect(input).toHaveValue("pi/2");
  await expect(art).toHaveAttribute("aria-busy", "false");
  expect(
    await page.evaluate(() => {
      const ids = [...document.querySelectorAll("[id]")].map((e) => e.id);
      return ids.filter((id, n) => ids.indexOf(id) !== n);
    }),
  ).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(
    page.locator("#tesseract-artwork svg[data-representation]"),
  ).toHaveCount(2);
});

for (const item of [
  {
    notebook: "2d",
    source: "4d",
    journey: journeyTitles[2],
    step: 0,
    preset: "Clifford attractor",
    control: "Coefficient a",
    value: "-1.3",
  },
  {
    notebook: "3d",
    source: "2d",
    journey: journeyTitles[1],
    step: 1,
    preset: "A knot shedding filaments",
    control: "c from",
    value: "pi/4",
  },
  {
    notebook: "4d",
    source: "2d",
    journey: journeyTitles[3],
    step: 2,
    preset: "Hopf circles, flowing forever",
    control: "Central latitude α",
    value: "pi/4",
  },
  {
    notebook: "4d",
    source: "2d",
    journey: journeyTitles[4],
    step: 2,
    preset: "The second time around",
    control: "Radius r",
    value: "pi/2",
  },
  {
    notebook: "3d",
    source: "4d",
    journey: journeyTitles[5],
    step: 2,
    preset: "A staircase becoming a throat",
    control: "Associate angle θ",
    value: "pi/4",
  },
] as const)
  test(`journey adoption of ${item.preset} in ${item.notebook} equals a normal edited preset, preserves the source, and exports`, async ({
    page,
    context,
  }, info) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto(item.notebook === "2d" ? "/" : `/?study=${item.notebook}`);
    await choosePreset(page, { label: item.preset });
    await settled(page);
    await page.getByLabel(item.control, { exact: true }).fill(item.value);
    await settled(page);
    const expected = await copiedStudy(page);
    const plainDownload = page.waitForEvent("download");
    await exportImage(page, "PNG");
    const plainPNG = decodePng(
      await readFile((await (await plainDownload).path())!),
    );
    await chooseNotebook(page, item.source);
    await settled(page);
    const source = await copiedStudy(page);
    const historyLength = await page.evaluate(() => history.length);
    const dialog = await excursion(page, item.journey, item.step);
    await dialog.getByLabel(item.control, { exact: true }).fill(item.value);
    await expect(dialog.locator(".journey-art")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    await dialog
      .getByRole("button", { name: "Open study", exact: true })
      .click();
    await expect(dialog).toBeHidden();
    await settled(page);
    expect(new URL(page.url()).searchParams.get("study")).toBe(
      item.notebook === "2d" ? null : item.notebook,
    );
    expect(await page.evaluate(() => history.length)).toBe(historyLength + 1);
    await expect(page.locator(".app:visible .example-current")).toHaveText(
      "Custom study",
    );
    expect((await copiedStudy(page)).study).toEqual(expected.study);
    const download = page.waitForEvent("download");
    await exportImage(page, "PNG");
    const png = decodePng(await readFile((await (await download).path())!));
    expect(png.width).toBeGreaterThan(100);
    expect(png.height).toBeGreaterThan(100);
    expect(png.width).toBe(plainPNG.width);
    expect(png.height).toBe(plainPNG.height);
    expect(Buffer.from(png.rgba).equals(Buffer.from(plainPNG.rgba))).toBe(true);
    await page.screenshot({ path: info.outputPath("adopted.png") });
    // Exercise the preset's original motion through the normal target player.
    await page
      .getByRole("button", { name: "Play animation", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Pause", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await page
      .locator(".app:visible")
      .getByLabel("Duration (seconds)", { exact: true })
      .fill("0.4");
    await open(
      page,
      item.notebook === "2d"
        ? "#animation-section"
        : item.notebook === "3d"
          ? "#spatial-animation-section"
          : "#shape-animation-section",
    );
    await open(
      page,
      item.notebook === "2d"
        ? "#export-settings"
        : item.notebook === "3d"
          ? "#spatial-export-settings"
          : "#shape-export-settings",
    );
    await page
      .locator(".app:visible")
      .getByLabel("Export resolution", { exact: true })
      .fill("1");
    await page
      .locator(".app:visible")
      .getByLabel("Export frame rate", { exact: true })
      .selectOption("15");
    await page
      .locator(".app:visible")
      .getByLabel("Export format", { exact: true })
      .selectOption("mp4");
    const motionDownload = page.waitForEvent("download");
    await page.getByRole("button", { name: /^Export MP4 video/ }).click();
    const motionFile = await motionDownload;
    await motionFile.saveAs(info.outputPath("motion.mp4"));
    const motionPath = (await motionFile.path())!;
    const decoded = await decodeVideo(page, await readFile(motionPath));
    expect(decoded.duration).toBeCloseTo(0.4, 3);
    expect(decoded.height).toBe(760);
    expect(decoded.width / decoded.height).toBeCloseTo(
      plainPNG.width / plainPNG.height,
      5,
    );
    expect(decoded.last.ink).toBeGreaterThan(100);
    const demuxed = videoProbe(motionPath);
    if (demuxed) {
      expect(demuxed.frames).toBe(6);
      expect(demuxed.durations.reduce((a, b) => a + b, 0)).toBe(400);
    }
    const exported = await copiedStudy(page);
    await page.goBack();
    await settled(page);
    expect((await copiedStudy(page)).study).toEqual(source.study);
    await page.goForward();
    await settled(page);
    expect((await copiedStudy(page)).study).toEqual(exported.study);
  });

test("expanded geodesic journey matches the ordinary maximum-length study and retains its work cap", async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    const OriginalWorker = Worker;
    (window as any).geodesicObservations = [];
    window.Worker = class extends OriginalWorker {
      private requests = new Map<number, { length: number; start: number }>();
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.addEventListener("message", (event) => {
          const request = this.requests.get(event.data.id);
          if (!request) return;
          this.requests.delete(event.data.id);
          const elapsed = performance.now() - request.start;
          // EngineClient restores the typed geometry in its onmessage
          // handler, which runs after this listener and before the next
          // task; a microtask would read a lifted fan's points as null.
          setTimeout(async () => {
            const g = event.data.result?.surface?.geodesics;
            if (!g) return;
            const hash = await crypto.subtle.digest(
              "SHA-256",
              new TextEncoder().encode(JSON.stringify(g)),
            );
            (window as any).geodesicObservations.push({
              length: request.length,
              elapsed,
              prepare: event.data.timings?.prepare,
              bytes: event.data.timings?.bytes,
              hash: [...new Uint8Array(hash)]
                .map((n) => n.toString(16).padStart(2, "0"))
                .join(""),
              threads: g.threads.length,
              points: g.threads.reduce(
                (n: number, t: any) => n + t.points.length,
                0,
              ),
              steps: g.steps,
              exhausted: g.threads.filter((t: any) => t.reason === "exhausted")
                .length,
            });
          }, 0);
        });
      }
      postMessage(q: any, transfer?: any) {
        if (q.action === "spatial" && q.spatial?.surface?.geodesics)
          this.requests.set(q.id, {
            length: q.spatial.surface.geodesics.length,
            start: performance.now(),
          });
        super.postMessage(q, transfer);
      }
    };
  });
  const maximum = () =>
    page.evaluate(() =>
      (window as any).geodesicObservations.filter(
        (x: any) => x.length === 100000,
      ),
    );
  await page.goto("/?study=3d");
  await choosePreset(page, { label: "A torus woven from one point" });
  await page.getByLabel("Thread length L", { exact: true }).fill("100000");
  await expectGeodesic.poll(async () => (await maximum()).length).toBe(1);
  await settled(page);
  const dialog = await excursion(page, journeyTitles[5]);
  await dialog.getByLabel("Thread length L", { exact: true }).fill("100000");
  await expectGeodesic.poll(async () => (await maximum()).length).toBe(2);
  await journeyDrawingReady(dialog, journeyTitles[5]);
  const [ordinary, preview] = await maximum();
  expect(preview.hash).toBe(ordinary.hash);
  expect(preview.threads).toBe(32);
  expect(preview.points).toBeGreaterThan(32);
  expect(preview.points).toBeLessThanOrEqual(32 * 1501);
  // The fan's 400,000-step budget (engine3 geodesicStepBudget).
  expect(preview.steps).toBeLessThanOrEqual(400000);
  expect(preview.exhausted).toBeGreaterThan(0);
  const canceledAt = Date.now();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  const observations = {
    ordinary,
    preview,
    returnMs: Date.now() - canceledAt,
    browser: await page.evaluate(() => navigator.userAgent),
  };
  await info.attach("maximum-length-observations", {
    body: JSON.stringify(observations, null, 2),
    contentType: "application/json",
  });
  console.log(
    "Maximum-length geodesic observations:",
    JSON.stringify(observations),
  );
});

for (const title of [
  journeyTitles[2],
  journeyTitles[4],
  journeyTitles[5],
  journeyTitles[7],
  journeyTitles[8],
])
  test(`${title} retains edited studies, raw drafts, layers, animations, probes and manual cameras in all notebooks`, async ({
    page,
    context,
  }) => {
    if (title === journeyTitles[5]) test.setTimeout(120_000);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/");
    await choosePreset(page, { label: "Sunlight gathering in an oval mirror" });
    await page
      .locator(".app:visible")
      .getByLabel("Shape parameter a", { exact: true })
      .fill("2*pi");
    await page
      .locator(".app:visible")
      .getByLabel("Duration (seconds)", { exact: true })
      .fill("23");
    await page
      .locator(".app:visible")
      .getByLabel("Line weight", { exact: true })
      .selectOption("bold");
    await settled(page);
    await page.locator("#artwork").focus();
    await page.keyboard.press("+");
    await page.keyboard.press("ArrowRight");
    const planar = await copiedStudy(page);
    await chooseNotebook(page, "3d");
    await choosePreset(page, {
      label: "A trefoil breathing under a moving probe",
    });
    await settled(page);
    await page
      .locator(".app:visible")
      .getByLabel("Major radius R", { exact: true })
      .fill("1+1/4");
    await page
      .locator(".app:visible")
      .getByLabel("Duration (seconds)", { exact: true })
      .fill("23");
    await settled(page);
    await page.locator("#spatial-artwork").focus();
    await page.keyboard.press("+");
    await page.keyboard.press("ArrowRight");
    const spatial = await copiedStudy(page);
    await chooseNotebook(page, "4d");
    await choosePreset(page, { label: "An octahedron within" });
    await page
      .locator(".app:visible")
      .getByLabel("Slice offset h", { exact: true })
      .fill("pi/12");
    await page
      .locator(".app:visible")
      .getByLabel("Duration (seconds)", { exact: true })
      .fill("23");
    await page
      .locator(".app:visible")
      .getByLabel("Line weight", { exact: true })
      .selectOption("bold");
    await settled(page);
    await page.locator("#tesseract-artwork").focus();
    await page.keyboard.press("+");
    await page.keyboard.press("ArrowRight");
    const shape = await copiedStudy(page);
    // An invalid raw draft in a dormant target is never captured or replaced.
    await page
      .locator(".app:visible")
      .getByLabel("Slice offset h", { exact: true })
      .fill("sqrt(-1)");
    await expect(
      page
        .locator(".app:visible")
        .getByLabel("Slice offset h", { exact: true }),
    ).toHaveAttribute("aria-invalid", "true");
    await chooseNotebook(page, "2d");
    const dialog = await excursion(page, title);
    for (let n = 0; n < 2; n++)
      await dialog
        .getByRole("button", { name: "Next step", exact: true })
        .click();
    await journeyDrawingReady(dialog, title);
    await page.keyboard.press("Escape");
    await settled(page);
    await expect(
      page
        .locator(".app:visible")
        .getByLabel("Shape parameter a", { exact: true }),
    ).toHaveValue("2*pi");
    expect((await copiedStudy(page)).study).toEqual(planar.study);
    await chooseNotebook(page, "3d");
    await settled(page);
    await expect(
      page
        .locator(".app:visible")
        .getByLabel("Major radius R", { exact: true }),
    ).toHaveValue("1+1/4");
    expect((await copiedStudy(page)).study).toEqual(spatial.study);
    await chooseNotebook(page, "4d");
    await expect(
      page
        .locator(".app:visible")
        .getByLabel("Slice offset h", { exact: true }),
    ).toHaveValue("sqrt(-1)");
    await expect(
      page
        .locator(".app:visible")
        .getByLabel("Slice offset h", { exact: true }),
    ).toHaveAttribute("aria-invalid", "true");
    await page
      .locator(".app:visible")
      .getByLabel("Slice offset h", { exact: true })
      .fill("pi/12");
    await settled(page);
    expect((await copiedStudy(page)).study).toEqual(shape.study);
  });

test("journey previews all three presets statically and restores the edited study and camera", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await settled(page);
  await choosePreset(page, { label: "Light inside a circle" });
  await settled(page);
  await page.getByLabel("Shape parameter a", { exact: true }).fill("2*pi");
  await page
    .getByRole("checkbox", { name: "Construction lines", exact: true })
    .uncheck();
  await page.getByLabel("Line weight", { exact: true }).selectOption("bold");
  await page.getByLabel("Duration (seconds)", { exact: true }).fill("23");
  await page
    .getByLabel("Tangent, normal & curvature at a point", { exact: true })
    .check();
  await settled(page);
  await page.locator("#artwork").focus();
  await page.keyboard.press("+");
  await page.keyboard.press("ArrowRight");
  const before = await copiedStudy(page);
  expect((before.study as any).camera.zoom).toBeGreaterThan(1);
  expect((before.study as any).camera.x).not.toBe(0);
  expect((before.study as any).config.curve.a).toBe(2 * Math.PI);
  const svg = await page.locator("#artwork").innerHTML();
  await startJourney(page);
  const titles = [
    "Light inside a circle",
    "Parallel light & a circle",
    "Sunlight gathering in an oval mirror",
  ];
  for (const [i, title] of titles.entries()) {
    await journeyReady(page);
    await expect(
      journey(page).getByRole("heading", { name: title, exact: true }),
    ).toBeVisible();
    await expect(
      journey(page).getByRole("button", {
        name: "Play animation",
        exact: true,
      }),
    ).toBeEnabled();
    await expect(
      journey(page).getByRole("button", { name: "Pause", exact: true }),
    ).toHaveCount(0);
    await expect(journey(page).locator("svg text")).toHaveCount(0);
    const observed = JSON.parse(
      (await journey(page).locator("svg desc").textContent())!,
    );
    const declared = presets.find((p) => p.title === title)!.config;
    expect(observed.curve).toEqual(declared.curve);
    expect(observed.source).toEqual(declared.source);
    expect(observed.kind).toBe("catacaustic");
    if (i < 2)
      await journey(page)
        .getByRole("button", { name: "Next step", exact: true })
        .click();
  }
  await journey(page)
    .getByRole("button", { name: "Play animation", exact: true })
    .click();
  await expect(
    journey(page).getByRole("button", { name: "Pause", exact: true }),
  ).toBeVisible();
  await expect
    .poll(
      async () =>
        JSON.parse((await journey(page).locator("svg desc").textContent())!)
          .animation?.mode,
    )
    .toBe("trace");
  await journey(page)
    .getByRole("button", { name: "Previous step", exact: true })
    .click();
  await page.keyboard.press("Escape");
  await expect(journey(page)).toBeHidden();
  await expect(examplesButton(page)).toBeFocused();
  await settled(page);
  await expect(
    page.getByLabel("Shape parameter a", { exact: true }),
  ).toHaveValue("2*pi");
  expect((await copiedStudy(page)).study).toEqual(before.study);
  expect(await page.locator("#artwork").innerHTML()).toBe(svg);
});

for (const title of [
  "Light finding a cusp",
  journeyTitles[4],
  journeyTitles[5],
])
  for (const [source, label] of [
    ["2d", "Shape parameter a"],
    ["3d", "Major radius R"],
    ["4d", "4D eye distance"],
  ])
    test(`${title} entry from ${source} waits for delayed scalar resolution and keeps invalid drafts editable`, async ({
      page,
    }) => {
      if (title === journeyTitles[5]) test.setTimeout(90_000);
      await page.addInitScript(() => {
        const send = Worker.prototype.postMessage;
        (window as any).releaseScalar = () => {};
        Worker.prototype.postMessage = function (message: any, ...rest: any[]) {
          if (message.action === "scalars") {
            (window as any).releaseScalar = () =>
              send.call(this, message, ...rest);
          } else send.call(this, message, ...rest);
        };
      });
      await page.goto(source === "2d" ? "/" : `/?study=${source}`);
      await settled(page);
      const input = page.getByLabel(label, { exact: true });
      await input.fill("2*pi");
      await startJourney(page, title);
      const dialog = page.getByRole("dialog", { name: title, exact: true });
      await expect(dialog).toBeHidden();
      await page.evaluate(() => (window as any).releaseScalar());
      await journeyDrawingReady(dialog, title);
      await dialog
        .getByRole("button", { name: "Return to my study", exact: true })
        .click();
      await expect(input).toHaveValue("2*pi");
      await input.fill("sqrt(-1)");
      await startJourney(page, title);
      await page.evaluate(() => (window as any).releaseScalar());
      await expect(
        page.getByText(
          "Correct the highlighted input before starting the journey.",
          { exact: true },
        ),
      ).toBeVisible();
      await expect(dialog).toBeHidden();
      await expect(input).toBeVisible();
      await expect(input).toHaveValue("sqrt(-1)");
      await expect(input).toHaveAttribute("aria-invalid", "true");
    });

test("journey Open study adopts the whole preset, its animation, link and image", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await choosePreset(page, { label: "Sunlight gathering in an oval mirror" });
  await settled(page);
  const expected = await copiedStudy(page);
  await choosePreset(page, 0);
  await settled(page);
  await page.getByLabel("Shape parameter a", { exact: true }).fill("2*pi");
  await startJourney(page);
  await journeyReady(page);
  await journey(page)
    .getByRole("button", { name: "Next step", exact: true })
    .click();
  await journey(page)
    .getByRole("button", { name: "Next step", exact: true })
    .click();
  await journeyReady(page);
  await journey(page)
    .getByRole("button", { name: "Open study", exact: true })
    .click();
  await expect(journey(page)).toBeHidden();
  await settled(page);
  expect((await copiedStudy(page)).study).toEqual(expected.study);
  await page
    .getByRole("button", { name: "Play animation", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Pause", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  const download = page.waitForEvent("download");
  await exportImage(page, "SVG");
  const file = await (await download).path();
  const image = await readFile(file!, "utf8");
  expect(image).toContain("<svg");
  expect(image).toContain("catacaustic");
  expect(image).not.toContain("<text");
  await page.goto(expected.url);
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("");
  await settled(page);
  expect((await copiedStudy(page)).study).toEqual(expected.study);
});

test("journey dismissal and notebook switching reject delayed preview replies", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage;
    (window as any).holdPreview = false;
    (window as any).previewJobs = [];
    Worker.prototype.postMessage = function (message: any, ...rest: any[]) {
      if ((window as any).holdPreview && message.action === "compute")
        (window as any).previewJobs.push(() =>
          send.call(this, message, ...rest),
        );
      else send.call(this, message, ...rest);
    };
  });
  await page.goto("/");
  await settled(page);
  const original = await page.locator("#artwork").innerHTML();
  await page.evaluate(() => ((window as any).holdPreview = true));
  await startJourney(page);
  await expect(journey(page)).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => (window as any).previewJobs.length))
    .toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    (window as any).holdPreview = false;
    (window as any).previewJobs.splice(0).forEach((run: () => void) => run());
  });
  await expect(journey(page)).toBeHidden();
  expect(await page.locator("#artwork").innerHTML()).toBe(original);
  await chooseNotebook(page, "3d");
  await chooseNotebook(page, "2d");
  await startJourney(page);
  await journeyReady(page);
  await page.goBack();
  await expect(journey(page)).toBeHidden();
  await chooseNotebook(page, "2d");
  await settled(page);
  expect(await page.locator("#artwork").innerHTML()).toBe(original);
  await examplesButton(page).click();
  await expect(gallery(page)).toBeVisible();
});

for (const colorScheme of ["light", "dark"] as const)
  test(`journey is static, readable and bounded at phone width in ${colorScheme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.goto("/");
    await startJourney(page);
    await journeyReady(page);
    const dialog = journey(page);
    expect(await dialog.evaluate((d) => d.scrollWidth - d.clientWidth)).toBe(0);
    const box = (await dialog.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    // Existing notebook controls are inaccessible until the excursion ends.
    await expect(
      page.getByRole("button", { name: "Copy link", exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Export image", exact: true }),
    ).toHaveCount(0);
    await expect(
      dialog.getByRole("button", { name: "Pause", exact: true }),
    ).toHaveCount(0);
    const duplicateIds = await page.evaluate(() => {
      const ids = [...document.querySelectorAll("[id]")].map((e) => e.id);
      return ids.filter((id, i) => ids.indexOf(id) !== i);
    });
    expect(duplicateIds).toEqual([]);
    await dialog
      .getByRole("button", { name: "Play animation", exact: true })
      .click();
    await expect(
      dialog.getByRole("button", { name: "Pause", exact: true }),
    ).toBeVisible();
    await dialog
      .getByRole("button", { name: "Next step", exact: true })
      .click();
    await journeyReady(page);
    await expect(
      dialog.getByRole("button", { name: "Pause", exact: true }),
    ).toHaveCount(0);
    await expect(
      dialog.getByRole("button", { name: "Play animation", exact: true }),
    ).toBeEnabled();
    await dialog.getByRole("button", { name: "Return to my study" }).click();
    await expect(
      page.getByRole("button", { name: "Play animation", exact: true }),
    ).toBeVisible();
  });

test("journey cancels original playback and supersedes waiting entry on gallery reopen or replacement", async ({
  page,
}) => {
  await page.goto("/");
  await settled(page);
  await page
    .getByRole("button", { name: "Play animation", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Pause", exact: true }),
  ).toBeVisible();
  await startJourney(page);
  await journeyReady(page);
  await journey(page)
    .getByRole("button", { name: "Return to my study" })
    .click();
  await expect(
    page.getByRole("button", { name: "Play animation", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Resume", exact: true }),
  ).toHaveCount(0);
  await page.evaluate(() => {
    const send = Worker.prototype.postMessage;
    (window as any).releaseScalar = () => {};
    Worker.prototype.postMessage = function (message: any, ...rest: any[]) {
      if (message.action === "scalars")
        (window as any).releaseScalar = () => send.call(this, message, ...rest);
      else send.call(this, message, ...rest);
    };
  });
  await page.getByLabel("Shape parameter a", { exact: true }).fill("2*pi");
  await startJourney(page);
  await expect(journey(page)).toBeHidden();
  await examplesButton(page).click();
  await page.evaluate(() => (window as any).releaseScalar());
  await page.keyboard.press("Escape");
  await settled(page);
  await expect(journey(page)).toBeHidden();
  await expect(
    page.getByLabel("Shape parameter a", { exact: true }),
  ).toHaveValue("2*pi");
  await startJourney(page);
  await journeyReady(page);
  // A real shared-study replacement dismisses the modal and adopts normally.
  await page.evaluate(() => {
    location.hash = "s=not-a-study";
  });
  // Invalid links must also release the preview so the refusal is visible.
  await expect(journey(page)).toBeHidden();
  await expect(page.getByText(/This link/).first()).toBeVisible();
});

test("journey keeps playback visible in a short desktop window", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/");
  await startJourney(page);
  await journeyReady(page);
  const play = (await journey(page)
    .getByRole("button", { name: "Play animation", exact: true })
    .boundingBox())!;
  expect(play.y + play.height).toBeLessThanOrEqual(720);
});
