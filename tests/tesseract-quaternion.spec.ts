import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { deflateRawSync } from "node:zlib";
import { openShapeAnimation, openShapeExport, playAndPause } from "./helpers";
import { decodeVideo, frameDifference, probe } from "./video";
import { presetStudy } from "../web/tesseract/link";
import { tesseractPresets } from "../web/tesseract/presets";
import type { Config } from "../web/tesseract/types";

// The quaternion Julia set in the 4D notebook (engine4/quaternion): its
// shell drawn by the 3D renderer, its fields, motions, links and output.
const stage = (page: Page) => page.locator(".tesseract-stage");
const art = (page: Page) => page.locator("#tesseract-artwork");
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const textbox = (page: Page, name: string) =>
  page.getByRole("textbox", { name, exact: true });
async function settled(page: Page) {
  await expect(stage(page)).toHaveAttribute("aria-busy", "false", {
    timeout: 60_000,
  });
}
const triangles = async (page: Page) =>
  Number(await art(page).getAttribute("data-triangles"));
const shownConfig = async (page: Page): Promise<Config> =>
  JSON.parse((await stage(page).getAttribute("data-config"))!);
const readout = (page: Page, label: string) =>
  page.locator(".lift-readout > span").filter({ hasText: `${label}:` });
const studyOf = (name: string, extra: object = {}) => {
  const index = tesseractPresets.findIndex((p) => p.name === name);
  expect(index).toBeGreaterThanOrEqual(0);
  return { ...presetStudy(index), ...extra };
};
async function openStudy(page: Page, study: unknown) {
  await page.goto(
    `/?study=4d#s=${deflateRawSync(
      Buffer.from(JSON.stringify({ v: 1, notebook: "4d", study })),
    ).toString("base64url")}`,
  );
  await expect(page).not.toHaveURL(/#s=/);
  await settled(page);
}
async function seek(page: Page, progress: number) {
  const time = String(Math.round(progress * 1000) / 1000);
  await page.getByRole("slider", { name: "Animation progress" }).fill(time);
  await expect(stage(page)).toHaveAttribute("data-time", time);
  await settled(page);
}

test("the object menu opens a shaded shell with its sections, fields and layers", async ({
  page,
}) => {
  await page.goto("/?study=4d");
  await settled(page);
  await page
    .getByLabel("4D object", { exact: true })
    .selectOption({ label: "Quaternion Julia set" });
  await settled(page);
  await expect(art(page)).toHaveAttribute("data-kind", "mesh");
  expect(await triangles(page)).toBeGreaterThan(1000);
  const legend = page.locator(".tesseract-legend");
  await expect(legend).toContainText("Shell ν = N");
  await expect(legend).toContainText("Sections");
  // c's four parts, the window and the level take constant expressions;
  // the grid, cap and sections are whole numbers; one slice, no family.
  for (const name of [
    "Parameter c 1",
    "Parameter c i",
    "Parameter c j",
    "Parameter c k",
    "Window half-width",
    "Shell level N",
    "Slice offset h",
  ])
    await expect(textbox(page, name)).toBeVisible();
  for (const name of [
    "Grid cells per side",
    "Iterations per sample",
    "Sections",
  ])
    await expect(page.getByRole("spinbutton", { name })).toBeVisible();
  await expect(page.getByLabel("Section count", { exact: true })).toHaveCount(
    0,
  );
  await expect(page.getByLabel("Section spread", { exact: true })).toHaveCount(
    0,
  );
  // A constant expression lands in the engine's request.
  await textbox(page, "Slice offset h").fill("pi/10");
  await settled(page);
  expect((await shownConfig(page)).slice).toBeCloseTo(Math.PI / 10, 12);
  await expect(readout(page, "Slice offset h")).toContainText("0.314159");
  // Layers: the shell's legend entry leaves with its layer.
  await page.getByRole("checkbox", { name: "Shaded shell" }).uncheck();
  await expect(legend.getByText("Shell ν = N")).toBeHidden();
  await page.getByRole("checkbox", { name: "Shaded shell" }).check();
  await expect(legend.getByText("Shell ν = N")).toBeVisible();
});

test("a refusal is shown under its field and keeps the previous drawing", async ({
  page,
}) => {
  await openStudy(page, studyOf("A cardioid's Julia body"));
  const before = await shownConfig(page);
  await textbox(page, "Parameter c 1").fill("5");
  const field = page
    .locator(".field")
    .filter({ has: textbox(page, "Parameter c 1") });
  await expect(field.getByRole("alert")).toContainText("|c| ≤ 4");
  await expect(stage(page).locator(".stale-study")).toHaveText(
    "Previous valid study",
  );
  expect(await shownConfig(page)).toEqual(before);
  await textbox(page, "Parameter c 1").fill("-0.2");
  await settled(page);
  await page
    .getByRole("spinbutton", { name: "Grid cells per side" })
    .fill("33");
  const cells = page.locator(".field").filter({
    has: page.getByRole("spinbutton", { name: "Grid cells per side" }),
  });
  await expect(cells.getByRole("alert")).toContainText("even count");
});

test("a slice passage runs from one empty end to the other and loops", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await openStudy(page, studyOf("A dendrite in passing"));
  await openShapeAnimation(page);
  await playAndPause(page);
  for (const [p, drawn] of [
    [0, false],
    [0.5, true],
    [1, false],
  ] as const) {
    await seek(page, p);
    if (drawn) expect(await triangles(page)).toBeGreaterThan(1000);
    else expect(await triangles(page)).toBe(0);
    await expect(readout(page, "Passage reach E")).toBeVisible();
  }
  // The reach is the engine's; h runs from −E to E.
  const reach = Number(
    (await readout(page, "Passage reach E").locator("b").textContent())!,
  );
  expect(reach).toBeGreaterThan(0.8);
  expect(reach).toBeLessThan(1.4);
  await expect(readout(page, "Slice offset h")).toContainText(String(reach));
  // The loop check finds the two empty ends the same, so it plays.
  await button(page, "Stop").click();
  await button(page, "Play animation").click();
  await expect(button(page, "Pause")).toBeVisible();
  await expect(page.getByText(/Repeat can loop only/)).toHaveCount(0);
});

test("a slow scrub draws frames while it drags, and no control blinks", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await openStudy(page, studyOf("A cardioid's Julia body"));
  await openShapeAnimation(page);
  await playAndPause(page);
  await settled(page);
  // Each step waits longer than an edit's pause, so a scrub that waited
  // for its input to rest would draw nothing until the drag ends.
  const { during, flickered, found } = await page.evaluate(async () => {
    const slider = document.querySelector(
      'input[aria-label="Animation progress"]',
    ) as HTMLInputElement;
    const stage = document.querySelector(".tesseract-stage")!;
    const seen = new Set<string | null>();
    const buttons = [...document.querySelectorAll("button")].filter(
      (b) => b.closest("header") || b.closest("#shape-playback"),
    );
    const states = new Map(buttons.map((b) => [b, b.disabled]));
    let flickered = 0;
    const look = () => {
      seen.add(stage.getAttribute("data-config"));
      for (const b of buttons)
        if (b.disabled !== states.get(b)) {
          flickered++;
          states.set(b, b.disabled);
        }
      if (stage.querySelector(".computing")) flickered++;
    };
    const watch = new MutationObserver(look);
    watch.observe(document.body, {
      attributes: true,
      childList: true,
      subtree: true,
      attributeFilter: ["data-config", "disabled"],
    });
    const set = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    for (let i = 1; i <= 30; i++) {
      set.call(slider, (i / 100).toFixed(3));
      slider.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 120));
    }
    const during = seen.size;
    watch.disconnect();
    return { during, flickered, found: buttons.length };
  });
  expect(found).toBeGreaterThan(3);
  expect(during).toBeGreaterThan(3);
  expect(flickered).toBe(0);
});

test("an edit while a slice is computing draws only the new slice", async ({
  page,
}) => {
  await openStudy(page, studyOf("The rabbit, turning"));
  await textbox(page, "Slice offset h").fill("0.25");
  await textbox(page, "Slice offset h").fill("0.5");
  await settled(page);
  expect((await shownConfig(page)).slice).toBe(0.5);
  // The readout is the engine's own echo of the drawn slice.
  await expect(readout(page, "Slice offset h")).toContainText("0.5");
});

test("a link reopens the edited study and its frame", async ({ page }) => {
  const study = studyOf("Four components");
  study.config.quaternion = {
    ...study.config.quaternion!,
    level: 10,
    window: 1.4,
    sections: 3,
  };
  study.config.angles = [0, 0, 0, 0.2, 0, 0];
  await openStudy(page, study);
  const shown = await shownConfig(page);
  expect(shown.quaternion).toEqual(study.config.quaternion);
  expect(shown.angles).toEqual(study.config.angles);
  await expect(textbox(page, "Shell level N")).toHaveValue("10");
  await expect(page.getByRole("spinbutton", { name: "Sections" })).toHaveValue(
    "3",
  );
});

test("the still and the movie draw the shell playback shows, at their own size", async ({
  page,
}) => {
  test.setTimeout(240_000);
  await openStudy(
    page,
    studyOf("A cardioid's Julia body", { duration: 0.4, repeat: "once" }),
  );
  // Small and quick: the exported frames are the playback frames.
  await page
    .getByRole("spinbutton", { name: "Grid cells per side" })
    .fill("24");
  await settled(page);
  await openShapeAnimation(page);
  await playAndPause(page);
  const stills: Buffer[] = [];
  for (const p of [0, 1]) {
    await seek(page, p);
    await page.getByRole("button", { name: "Export image" }).click();
    const event = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: /^PNG image/ }).click();
    const file = await event;
    expect(file.suggestedFilename()).toBe(
      "tangent-garden-quaternion-julia.png",
    );
    const png = await readFile((await file.path())!);
    const rgba = await page.evaluate(async (input) => {
      const image = new Image();
      image.src = `data:image/png;base64,${input}`;
      await image.decode();
      const c = document.createElement("canvas");
      c.width = image.width;
      c.height = image.height;
      const g = c.getContext("2d")!;
      g.drawImage(image, 0, 0);
      if (c.width !== 2000 || c.height !== 1520)
        throw new Error(`still ${c.width} × ${c.height}`);
      const data = g.getImageData(0, 0, c.width, c.height).data;
      let text = "";
      for (let i = 0; i < data.length; i += 0x8000)
        text += String.fromCharCode(...data.subarray(i, i + 0x8000));
      return btoa(text);
    }, png.toString("base64"));
    stills.push(Buffer.from(rgba, "base64"));
  }
  // A whole turn ends on its start: the two stills are the same picture.
  expect(stills[0].equals(stills[1])).toBe(true);
  await page.getByRole("button", { name: /^(Stop|Back to study)$/ }).click();
  await openShapeExport(page);
  await page.getByLabel("Export format", { exact: true }).selectOption("mp4");
  await page.getByLabel("Export frame rate").selectOption("15");
  await page
    .getByRole("slider", { name: "Export resolution", exact: true })
    .fill("2");
  await page
    .getByRole("slider", { name: "Export quality", exact: true })
    .fill("100");
  const download = page.waitForEvent("download", { timeout: 180_000 });
  await page.getByRole("button", { name: /Export MP4/ }).click();
  const file = await download;
  const path = (await file.path())!;
  const data = probe(path);
  if (data) expect(data.frames).toBe(6);
  const video = await decodeVideo(page, await readFile(path));
  expect(video.duration).toBeCloseTo(0.4, 3);
  const first = frameDifference(path, 2000, 1520, 0, stills[0]);
  const last = frameDifference(path, 2000, 1520, 5, stills[1]);
  if (first && last) {
    expect(first.meanDifference).toBeLessThan(2);
    expect(last.meanDifference).toBeLessThan(2);
  }
});

test("playback computes on more engines for small grids, fewer for large", async ({
  page,
}) => {
  test.setTimeout(120_000);
  // Six cores, as a phone has, so five engines at most, and a count of
  // live workers.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "hardwareConcurrency", { get: () => 6 });
    const W = window.Worker;
    const live = { count: 0 };
    (window as unknown as { live: typeof live }).live = live;
    window.Worker = class extends W {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        live.count++;
      }
      terminate() {
        live.count--;
        super.terminate();
      }
    } as typeof Worker;
  });
  const live = () =>
    page.evaluate(
      () => (window as unknown as { live: { count: number } }).live.count,
    );
  for (const [cells, helpers] of [
    [64, 4],
    [128, 1],
    [192, 0],
  ] as const) {
    const study = studyOf("A cardioid's Julia body");
    study.config.quaternion!.cells = cells;
    await openStudy(page, study);
    await openShapeAnimation(page);
    const before = await live();
    await button(page, "Play animation").click();
    await expect.poll(live).toBe(before + helpers);
    await button(page, "Pause").click();
    await expect.poll(live).toBe(before);
  }
});

test("playback that waits for a slow frame says so, and Pause clears it", async ({
  page,
}) => {
  test.setTimeout(180_000);
  // A 192-cell grid computes each frame for seconds, on one engine.
  const study = studyOf("A cardioid's Julia body");
  study.config.quaternion!.cells = 192;
  await openStudy(page, study);
  await openShapeAnimation(page);
  await button(page, "Play animation").click();
  const waiting = stage(page).locator(".computing[data-waiting]");
  await expect(waiting).toContainText("Computing the next frame", {
    timeout: 10_000,
  });
  // The controls that stop it stay available.
  await expect(button(page, "Pause")).toBeEnabled();
  await button(page, "Pause").click();
  await expect(waiting).toHaveCount(0);
});

test("a looping turn plays at once; a passage's loop check says so and Stop ends it", async ({
  page,
}) => {
  test.setTimeout(180_000);
  // A turn samples its end as its start, so its loop needs no frames
  // computed before playback begins, however slow they are.
  const turn = studyOf("A cardioid's Julia body");
  turn.config.quaternion!.cells = 192;
  await openStudy(page, turn);
  await openShapeAnimation(page);
  await expect(
    page.getByText(
      /Each frame of this study took about [\d.]+ s to compute here/,
    ),
  ).toBeVisible();
  await button(page, "Play animation").click();
  await expect(button(page, "Pause")).toBeVisible({ timeout: 2_000 });
  await button(page, "Pause").click();
  // A passage's ends are different studies: the check computes both.
  const passage = studyOf("A dendrite in passing");
  passage.config.quaternion!.cells = 192;
  await openStudy(page, passage);
  await openShapeAnimation(page);
  await button(page, "Play animation").click();
  const checking = stage(page).locator(".computing[data-checking]");
  await expect(checking).toContainText("Checking that the loop closes", {
    timeout: 10_000,
  });
  await button(page, "Stop").click();
  await expect(checking).toHaveCount(0);
  await expect(button(page, "Play animation")).toBeVisible();
  await expect(button(page, "Pause")).toHaveCount(0);
});

test("a quick study adds no note about its frames' time", async ({ page }) => {
  await openStudy(page, studyOf("The basilica, turned"));
  await openShapeAnimation(page);
  await expect(page.getByText(/Each frame of this study took/)).toHaveCount(0);
});

test("a lost context is rebuilt on restore, drawing the current shell", async ({
  page,
}) => {
  // As the 3D notebook's drawing does (spatial-context.spec.ts): a phone
  // can drop a backgrounded page's WebGL context, and the shell, camera
  // and layers live in the page, so restoring it redraws them.
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/?study=4d");
  await settled(page);
  await page
    .getByLabel("4D object", { exact: true })
    .selectOption({ label: "Quaternion Julia set" });
  await settled(page);
  const pixels = () =>
    art(page).evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  const drawn = await pixels(),
    offset = await textbox(page, "Slice offset h").inputValue();
  await art(page).evaluate((canvas: HTMLCanvasElement) => {
    const extension = canvas
      .getContext("webgl")!
      .getExtension("WEBGL_lose_context")!;
    (window as unknown as { lost: WEBGL_lose_context }).lost = extension;
    extension.loseContext();
  });
  await expect(page.getByRole("alert")).toContainText("context was lost");
  // An edit while it is lost is drawn once it returns.
  await textbox(page, "Slice offset h").fill("0.2");
  await settled(page);
  await page.evaluate(() =>
    (window as unknown as { lost: WEBGL_lose_context }).lost.restoreContext(),
  );
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect.poll(pixels).not.toBe(drawn);
  await textbox(page, "Slice offset h").fill(offset);
  await settled(page);
  await expect.poll(pixels).toBe(drawn);
  expect(errors).toEqual([]);
});
