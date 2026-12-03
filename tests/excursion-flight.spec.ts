// Key-view flights through guided journeys and atlas inspections
// (docs/architecture.md, Key-view flights through excursions). Each journey
// step and atlas inspection offers its study's own flight in a Camera flight
// disclosure; only recorded views and the flight choice reach the adopted
// study, and nothing passes between steps, cells or excursions.
import { test, expect, type Locator, type Page } from "@playwright/test";
import { choosePreset, examplesButton } from "./helpers";
import { gallery, settled, copiedStudy } from "./gallery-helpers";

const button = (scope: Page | Locator, name: string) =>
  scope.getByRole("button", { name, exact: true });
// Counts the engine requests the page sends to any worker.
const countRequests = (page: Page) =>
  page.addInitScript(() => {
    (window as any).requests = 0;
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (data: any, options?: any) {
      if (typeof data?.action === "string") (window as any).requests++;
      post.call(this, data, options);
    };
  });
const requests = (page: Page) =>
  page.evaluate(() => (window as any).requests as number);
// The request count once background preparation (an overlay journey's other
// stops) has stopped sending: unchanged for two seconds.
async function quietRequests(page: Page) {
  let last = -1;
  for (;;) {
    const now = await requests(page);
    if (now === last) return now;
    last = now;
    await page.waitForTimeout(2000);
  }
}

async function startJourney(page: Page, title: string) {
  await examplesButton(page).click();
  await gallery(page).getByRole("button", { name: title, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: title, exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(".journey-art")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  return dialog;
}
async function step(dialog: Locator, way: "Next step" | "Previous step") {
  const before = await dialog.locator(".journey-step").textContent();
  await button(dialog, way).click();
  await expect(dialog.locator(".journey-step")).not.toHaveText(before!);
  await expect(dialog.locator(".journey-art")).toHaveAttribute(
    "aria-busy",
    "false",
  );
}
// The disclosure that holds the flight's settings, opened.
async function cameraFlight(dialog: Locator) {
  const flight = dialog.locator("details.excursion-flight");
  if (!(await flight.evaluate((d) => (d as HTMLDetailsElement).open)))
    await flight.locator("summary").click();
  return flight;
}
const keyViews = (scope: Locator) =>
  scope.getByRole("group", { name: "Key views", exact: true });
// The recorded views, one Remove button each.
const views = (scope: Locator) =>
  keyViews(scope).getByRole("button", { name: /^Remove view \d+$/ });
// Zooms the planar drawing about its middle.
async function zoomPlanar(page: Page, plot: Locator, dy = -300) {
  const box = (await plot.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, dy);
}

test.describe("planar journey", () => {
  const title = "Light finding a cusp";
  test("records and flies key views over a step, keeps them with the step and carries them into Open study", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await countRequests(page);
    await page.goto("/");
    await settled(page);
    const dialog = await startJourney(page, title);
    const flight = await cameraFlight(dialog);
    const animate = flight.getByRole("combobox", {
      name: "Animate",
      exact: true,
    });
    // The step's own motion, or the flight.
    await expect(animate).toHaveValue("reveal");
    await animate.selectOption("path");
    const plot = dialog.locator("#journey-artwork");
    await button(flight, "+ Add the drawing's view").click();
    await zoomPlanar(page, plot);
    await expect
      .poll(async () => Number(await plot.getAttribute("data-camera-scale")))
      .toBeGreaterThan(0);
    const zoomed = await plot.getAttribute("data-camera-scale");
    await button(flight, "+ Add the drawing's view").click();
    await expect(views(flight)).toHaveCount(2);
    // The flight plays over the still step without asking the engine.
    const before = await requests(page);
    await button(dialog, "Play animation").click();
    await expect(button(dialog, "Back to study")).toBeVisible({
      timeout: 30_000,
    });
    expect(await requests(page)).toBe(before);
    // It ends at the second view.
    await expect(plot).toHaveAttribute("data-camera-scale", zoomed!);
    await button(dialog, "Back to study").click();
    // Another step has its own flight; this one keeps the reader's.
    await step(dialog, "Next step");
    await expect(
      (await cameraFlight(dialog)).getByRole("combobox", {
        name: "Animate",
        exact: true,
      }),
    ).toHaveValue("trace");
    await expect(keyViews(flight)).toHaveCount(0);
    await step(dialog, "Previous step");
    await expect(animate).toHaveValue("path");
    await expect(views(flight)).toHaveCount(2);
    await button(dialog, "Open study").click();
    await expect(dialog).toBeHidden();
    await settled(page);
    await expect(
      page.getByRole("combobox", { name: "Animate", exact: true }),
    ).toHaveValue("path");
    const { study } = await copiedStudy(page);
    expect(study.animation.mode).toBe("path");
    expect(study.animation.path.keys).toHaveLength(2);
    expect(study.animation.path.keys[1].zoom).toBeGreaterThan(1);
    // Recorded views make it the reader's own study.
    await expect(page.locator(".example-current:visible")).toHaveText(
      "Custom study",
    );
  });

  test("drops recorded views on return, so a new excursion starts from the step", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/");
    await choosePreset(page, 0);
    await settled(page);
    const original = (await copiedStudy(page)).study;
    let dialog = await startJourney(page, title);
    let flight = await cameraFlight(dialog);
    await flight
      .getByRole("combobox", { name: "Animate", exact: true })
      .selectOption("path");
    await button(flight, "+ Add the drawing's view").click();
    await expect(views(flight)).toHaveCount(1);
    await button(dialog, "Return to my study").click();
    await expect(dialog).toBeHidden();
    await settled(page);
    expect((await copiedStudy(page)).study).toEqual(original);
    dialog = await startJourney(page, title);
    flight = await cameraFlight(dialog);
    await expect(
      flight.getByRole("combobox", { name: "Animate", exact: true }),
    ).toHaveValue("reveal");
    await expect(keyViews(flight)).toHaveCount(0);
    // An unedited step opens as the example, not a custom study.
    await button(dialog, "Open study").click();
    await settled(page);
    await expect(page.locator(".example-current:visible")).not.toHaveText(
      "Custom study",
    );
  });
});

// Orbits a 3D or 4D drawing by dragging from a point across it, its middle
// unless at says where, as a share of its width.
async function drag(page: Page, target: Locator, dx = 120, dy = 40, at = 0.5) {
  const box = (await target.boundingBox())!;
  const x = box.x + box.width * at,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  await page.mouse.move(x + dx, y + dy, { steps: 4 });
  await page.mouse.up();
}

test.describe("spatial journey", () => {
  const title = "Threads becoming surfaces";
  test("flies views recorded over a step, keeps them with the step and carries them into Open study", async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await countRequests(page);
    await page.goto("/");
    await settled(page);
    const dialog = await startJourney(page, title);
    const flight = await cameraFlight(dialog);
    const animate = flight.getByRole("combobox", {
      name: "Animate",
      exact: true,
    });
    const own = await animate.inputValue();
    expect(own).not.toBe("path");
    await animate.selectOption("path");
    await button(flight, "+ Add the drawing's view").click();
    await drag(page, dialog.locator(".journey-art"));
    await button(flight, "+ Add the drawing's view").click();
    await expect(views(flight)).toHaveCount(2);
    const [first, second] = await Promise.all(
      [1, 2].map((k) =>
        keyViews(flight)
          .getByText(/^yaw /)
          .nth(k - 1)
          .textContent(),
      ),
    );
    expect(first).not.toBe(second);
    const before = await requests(page);
    await button(dialog, "Play animation").click();
    await expect(button(dialog, "Back to study")).toBeVisible({
      timeout: 60_000,
    });
    expect(await requests(page)).toBe(before);
    await button(dialog, "Back to study").click();
    await step(dialog, "Next step");
    await expect(keyViews(flight)).toHaveCount(0);
    await step(dialog, "Previous step");
    await expect(animate).toHaveValue("path");
    await expect(views(flight)).toHaveCount(2);
    await button(dialog, "Open study").click();
    await expect(dialog).toBeHidden();
    await settled(page);
    const { study } = await copiedStudy(page);
    expect(study.animation.mode).toBe("path");
    expect(study.animation.path.keys).toHaveLength(2);
    await expect(page.locator(".example-current:visible")).toHaveText(
      "Custom study",
    );
  });

  test("keeps an unedited step the example and offers the camera beside its own motion", async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/");
    await settled(page);
    let dialog = await startJourney(page, title);
    let flight = await cameraFlight(dialog);
    const camera = flight.getByRole("combobox", {
      name: "Animation camera",
      exact: true,
    });
    await camera.selectOption("path");
    await button(flight, "+ Add the drawing's view").click();
    await expect(views(flight)).toHaveCount(1);
    await button(dialog, "Return to my study").click();
    await expect(dialog).toBeHidden();
    dialog = await startJourney(page, title);
    flight = await cameraFlight(dialog);
    await expect(camera).not.toHaveValue("path");
    await expect(keyViews(flight)).toHaveCount(0);
    await button(dialog, "Open study").click();
    await settled(page);
    await expect(page.locator(".example-current:visible")).not.toHaveText(
      "Custom study",
    );
  });
});

test.describe("4D journey", () => {
  const title = "Every point owns a circle";
  test("flies views of both panes recorded over a step, keeps them with the step and carries them into Open study", async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await countRequests(page);
    await page.goto("/");
    await settled(page);
    const dialog = await startJourney(page, title);
    const flight = await cameraFlight(dialog);
    const animate = flight.getByRole("combobox", {
      name: "Animate",
      exact: true,
    });
    expect(await animate.inputValue()).not.toBe("path");
    await animate.selectOption("path");
    await button(flight, "+ Add the drawing's view").click();
    // The second pane, the fibers in space.
    await drag(page, dialog.locator("#journey-artwork"), 60, 20, 0.75);
    await button(flight, "+ Add the drawing's view").click();
    await expect(views(flight)).toHaveCount(2);
    const before = await requests(page);
    // The step loops, so the flight plays until paused.
    await button(dialog, "Play animation").click();
    await page.waitForTimeout(1000);
    await button(dialog, "Pause").click();
    expect(await requests(page)).toBe(before);
    await button(dialog, "Stop").click();
    await step(dialog, "Next step");
    await expect(keyViews(flight)).toHaveCount(0);
    await step(dialog, "Previous step");
    await expect(animate).toHaveValue("path");
    await expect(views(flight)).toHaveCount(2);
    await button(dialog, "Open study").click();
    await expect(dialog).toBeHidden();
    await settled(page);
    const { study } = await copiedStudy(page);
    expect(study.motion).toBe("path");
    expect(study.path.keys).toHaveLength(2);
    // The drag turned one pane between the two views.
    const { name: _, leg: __, ...first } = study.path.keys[0];
    const { name: ___, leg: ____, ...second } = study.path.keys[1];
    expect({ ...first, turns: 0 }).not.toEqual({ ...second, turns: 0 });
    if (study.config.mode === "paired")
      expect(study.path.keys[1].companion).toBeDefined();
    await expect(page.locator(".example-current:visible")).toHaveText(
      "Custom study",
    );
  });
});

test.describe("overlay journey", () => {
  const title = "Rules that grow a garden";
  const ready = async (d: Locator) => {
    await expect(
      d.locator(".loom-panes[aria-busy], svg[aria-busy]").first(),
    ).toHaveAttribute("aria-busy", "false");
    await expect(button(d, "Open study")).toBeEnabled();
  };
  async function stop(d: Locator, way: "Next step" | "Previous step") {
    const before = await d.locator(".journey-step").textContent();
    await button(d, way).click();
    await expect(d.locator(".journey-step")).not.toHaveText(before!);
    await ready(d);
  }
  async function start(page: Page) {
    await examplesButton(page).click();
    await gallery(page)
      .getByRole("button", { name: title, exact: true })
      .click();
    const d = page.getByRole("dialog", { name: title, exact: true });
    await ready(d);
    return d;
  }

  test("a stop flies its workspace's own key views, keeps them while the reader moves between stops, and Open study carries them", async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await countRequests(page);
    await page.goto("/");
    await settled(page);
    const d = await start(page);
    // The loom: its panes fly over the still drawing.
    let flight = await cameraFlight(d);
    const motion = flight.getByRole("combobox", {
      name: "Motion",
      exact: true,
    });
    await expect(motion).toHaveValue("own");
    await motion.selectOption("path");
    await button(flight, "+ Add the drawing's view").click();
    await zoomPlanar(page, d.locator(".loom-panes svg").first());
    await button(flight, "+ Add the drawing's view").click();
    await expect(views(flight)).toHaveCount(2);
    const before = await quietRequests(page);
    await button(d, "Play flight").click();
    await expect(
      d.getByRole("slider", { name: "Flight progress", exact: true }),
    ).toHaveValue("1", { timeout: 30_000 });
    expect(await requests(page)).toBe(before);
    await button(d, "Stop flight").click();
    // The garden has its own; the loom keeps the reader's.
    await stop(d, "Next step");
    flight = await cameraFlight(d);
    await expect(motion).toHaveValue("own");
    await expect(keyViews(flight)).toHaveCount(0);
    await stop(d, "Previous step");
    flight = await cameraFlight(d);
    await expect(motion).toHaveValue("path");
    await expect(views(flight)).toHaveCount(2);
    // Choosing the stop's own motion again restores it exactly; the views
    // stay with the stop.
    await motion.selectOption("own");
    await motion.selectOption("path");
    await expect(views(flight)).toHaveCount(2);
    await button(d, "Open study").click();
    await expect(
      page.getByRole("dialog", { name: "The complex loom", exact: true }),
    ).toBeVisible();
    const { study } = await copiedStudy(page);
    expect(study.loom.motion.mode).toBe("path");
    expect(study.loom.path.keys).toHaveLength(2);
  });

  test("the path camera beside a stop's own motion reaches Open study, and return drops it", async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/");
    await settled(page);
    let d = await start(page);
    await stop(d, "Next step");
    await stop(d, "Next step");
    // The lace: its camera flies beside the lace's own motion.
    let flight = await cameraFlight(d);
    await flight
      .getByRole("combobox", { name: "Animation camera", exact: true })
      .selectOption("path");
    await button(flight, "+ Add the drawing's view").click();
    await expect(views(flight)).toHaveCount(1);
    await button(d, "Return to my study").click();
    await expect(d).toBeHidden();
    d = await start(page);
    await stop(d, "Next step");
    await stop(d, "Next step");
    flight = await cameraFlight(d);
    const camera = flight.getByRole("combobox", {
      name: "Animation camera",
      exact: true,
    });
    await expect(camera).toHaveValue("hold");
    await camera.selectOption("path");
    await button(flight, "+ Add the drawing's view").click();
    await button(d, "Open study").click();
    await expect(
      page.getByRole("dialog", { name: "Hyperbolic lace", exact: true }),
    ).toBeVisible();
    const { study } = await copiedStudy(page);
    expect(study.lace.camera).toBe("path");
    expect(study.lace.motion?.mode).toBeUndefined();
    expect(study.lace.path.keys).toHaveLength(1);
  });
});

test.describe("planar atlas", () => {
  async function openPlanar(page: Page, source: unknown) {
    const { deflateRawSync } = await import("node:zlib");
    await page.goto(
      `/#s=${deflateRawSync(JSON.stringify({ v: 1, notebook: "2d", study: source })).toString("base64url")}`,
    );
    await settled(page);
  }
  async function openAtlas(page: Page) {
    const { openAtlas } = await import("./gallery-helpers");
    const atlas = await openAtlas(page);
    await expect(atlas.locator('.atlas-cell[data-state="valid"]')).toHaveCount(
      9,
    );
    return atlas;
  }
  const inspect = async (atlas: Locator, cell: string) => {
    await atlas.getByRole("tab", { name: "Atlas grid", exact: true }).click();
    await button(atlas, `Inspect ${cell}`).click();
    await expect(button(atlas, "Adopt variant")).toBeEnabled();
  };

  test("an inspection flies views shared by every variant without asking the engine, and Adopt variant carries them", async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await countRequests(page);
    const { presetStudy } = await import("../web/planar-link");
    // The circle's caustic with a lamp at (1, 0): x ∈ {0, 1, 2} across
    // columns and y ∈ {−1, 0, 1} down rows.
    await openPlanar(page, presetStudy(2));
    const atlas = await openAtlas(page);
    await inspect(atlas, "row 1, column 1");
    const flight = await cameraFlight(atlas);
    const animate = flight.getByRole("combobox", {
      name: "Animate",
      exact: true,
    });
    // The variant's own motion waits for adoption.
    expect(await animate.inputValue()).not.toBe("path");
    await expect(button(atlas, "Play animation")).toBeDisabled();
    await expect(atlas.getByText("Plays once adopted")).toBeVisible();
    await animate.selectOption("path");
    const plot = atlas.locator("#atlas-inspected");
    await button(flight, "+ Add the drawing's view").click();
    await zoomPlanar(page, plot);
    await button(flight, "+ Add the drawing's view").click();
    await expect(views(flight)).toHaveCount(2);
    const before = await quietRequests(page);
    await button(atlas, "Play animation").click();
    await expect(button(atlas, "Back to study")).toBeVisible({
      timeout: 30_000,
    });
    expect(await requests(page)).toBe(before);
    await button(atlas, "Back to study").click();
    // Another variant keeps the excursion's views.
    await inspect(atlas, "row 2, column 3");
    await expect(animate).toHaveValue("path");
    await expect(views(flight)).toHaveCount(2);
    await button(atlas, "Adopt variant").click();
    await expect(atlas).toBeHidden();
    await settled(page);
    const { study } = await copiedStudy(page);
    expect(study.config.source.position).toEqual({ x: 2, y: 0 });
    expect(study.animation.mode).toBe("path");
    expect(study.animation.path.keys).toHaveLength(2);
    expect(study.animation.path.keys[1].zoom).toBeGreaterThan(1);
  });

  test("Animate this path keeps the phrase as the camera, with the inspection's views stored unflown", async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const { presetStudy } = await import("../web/planar-link");
    await openPlanar(page, presetStudy(2));
    const atlas = await openAtlas(page);
    await inspect(atlas, "row 1, column 1");
    const flight = await cameraFlight(atlas);
    await flight
      .getByRole("combobox", { name: "Animate", exact: true })
      .selectOption("path");
    await button(flight, "+ Add the drawing's view").click();
    await zoomPlanar(page, atlas.locator("#atlas-inspected"));
    await button(flight, "+ Add the drawing's view").click();
    await expect(views(flight)).toHaveCount(2);
    await planPath(atlas, ["row 1, column 1", "row 2, column 2"]);
    await button(atlas, "Animate this path").click();
    await expect(atlas).toBeHidden();
    await settled(page);
    const { study } = await copiedStudy(page);
    expect(study.animation.mode).toBe("phrase");
    expect(study.animation.path.keys).toHaveLength(2);
    expect(study.animation.path.keys[1].zoom).toBeGreaterThan(1);
  });

  test("cancel drops the inspection's views, and a new atlas starts from the source", async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const { presetStudy } = await import("../web/planar-link");
    await openPlanar(page, presetStudy(2));
    const original = (await copiedStudy(page)).study;
    let atlas = await openAtlas(page);
    await inspect(atlas, "row 1, column 1");
    let flight = await cameraFlight(atlas);
    await flight
      .getByRole("combobox", { name: "Animate", exact: true })
      .selectOption("path");
    await button(flight, "+ Add the drawing's view").click();
    await expect(views(flight)).toHaveCount(1);
    await button(atlas, "Cancel atlas").click();
    await expect(atlas).toBeHidden();
    expect((await copiedStudy(page)).study).toEqual(original);
    atlas = await openAtlas(page);
    await inspect(atlas, "row 1, column 1");
    flight = await cameraFlight(atlas);
    await expect(
      flight.getByRole("combobox", { name: "Animate", exact: true }),
    ).not.toHaveValue("path");
    await expect(keyViews(flight)).toHaveCount(0);
    // Unchanged, adoption takes the source's own motion.
    await button(atlas, "Adopt variant").click();
    await settled(page);
    expect((await copiedStudy(page)).study.animation).toEqual(
      original.animation,
    );
  });
});

// Chooses Plan a path and adds each cell, in order, as a stop.
async function planPath(atlas: Locator, cells: string[]) {
  await atlas.getByRole("tab", { name: "Atlas grid", exact: true }).click();
  await atlas.getByRole("radio", { name: "Plan a path", exact: true }).check();
  for (const cell of cells)
    await button(atlas, `Add ${cell} to the path`).click();
}

// Opens a study from a link in its notebook, then its atlas, and inspects a
// cell.
async function atlasFrom(page: Page, notebook: "3d" | "4d", study: unknown) {
  const { deflateRawSync } = await import("node:zlib");
  const token = deflateRawSync(
    JSON.stringify({ v: 1, notebook, study }),
  ).toString("base64url");
  await page.goto(`/?study=${notebook}#s=${token}`);
  await expect(page).not.toHaveURL(/#s=/);
  await settled(page);
  const name =
    notebook === "3d"
      ? "A field of possible forms"
      : "A field of possible worlds";
  const atlas = page.getByRole("dialog", { name, exact: true });
  await expect(async () => {
    if (!(await atlas.isVisible()))
      await button(page, "Explore parameter atlas")
        .click({ timeout: 2_000 })
        .catch(() => {});
    await expect(atlas).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
  // Some cells can be unavailable (a knot's windings must be coprime);
  // the corners these tests inspect are not.
  await expect(
    atlas.locator('.atlas-cell[data-state="valid"]'),
  ).not.toHaveCount(0, { timeout: 60_000 });
  return atlas;
}
async function inspectCell(atlas: Locator, cell: string) {
  await atlas.getByRole("tab", { name: "Atlas grid", exact: true }).click();
  await button(atlas, `Inspect ${cell}`).click();
  await expect(button(atlas, "Adopt variant")).toBeEnabled({
    timeout: 60_000,
  });
  await expect(atlas.locator("#atlas-inspected")).toBeVisible();
  // A drawing that draws reports no failure.
  await expect(atlas.locator(".atlas-inspection")).not.toContainText(
    "could not be drawn",
  );
}

for (const [notebook, preset] of [
  ["3d", "Trefoil · (2, 3)"],
  ["4d", "A flower below, a bouquet above"],
] as const)
  test(`a ${notebook} atlas inspection flies views shared by every variant without asking the engine, and Adopt variant carries them`, async ({
    page,
    context,
  }) => {
    test.setTimeout(180_000);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await countRequests(page);
    const presets =
      notebook === "3d"
        ? (await import("../web/spatial/presets")).spatialPresets
        : (await import("../web/tesseract/presets")).tesseractPresets;
    const index = presets.findIndex((p) => p.name === preset);
    expect(index).toBeGreaterThanOrEqual(0);
    const source =
      notebook === "3d"
        ? (await import("../web/spatial/link")).presetStudy(index)
        : (await import("../web/tesseract/link")).presetStudy(index);
    const atlas = await atlasFrom(page, notebook, source);
    await inspectCell(atlas, "row 1, column 1");
    const flight = await cameraFlight(atlas);
    const animate = flight.getByRole("combobox", {
      name: "Animate",
      exact: true,
    });
    expect(await animate.inputValue()).not.toBe("path");
    await expect(button(atlas, "Play animation")).toBeDisabled();
    await animate.selectOption("path");
    await button(flight, "+ Add the drawing's view").click();
    await drag(page, atlas.locator("#atlas-inspected"), 80, 30, 0.75);
    await button(flight, "+ Add the drawing's view").click();
    await expect(views(flight)).toHaveCount(2);
    const before = await quietRequests(page);
    await button(atlas, "Play animation").click();
    await page.waitForTimeout(1500);
    expect(await requests(page)).toBe(before);
    await atlas.getByRole("button", { name: /^(Stop|Back to study)$/ }).click();
    // Another variant keeps the excursion's views.
    // (Row 3, column 2 is a coprime winding on the knot's grid.)
    await inspectCell(atlas, "row 3, column 2");
    await expect(animate).toHaveValue("path");
    await expect(views(flight)).toHaveCount(2);
    await button(atlas, "Adopt variant").click();
    await expect(atlas).toBeHidden();
    await settled(page);
    const { study } = await copiedStudy(page);
    if (notebook === "3d") {
      expect(study.animation.mode).toBe("path");
      expect(study.animation.path.keys).toHaveLength(2);
    } else {
      expect(study.motion).toBe("path");
      expect(study.path.keys).toHaveLength(2);
    }
  });

test("a 4D Animate this path keeps the phrase as the camera, with the inspection's views stored unflown", async ({
  page,
  context,
}) => {
  test.setTimeout(180_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const { tesseractPresets } = await import("../web/tesseract/presets");
  const { presetStudy } = await import("../web/tesseract/link");
  const source = presetStudy(
    tesseractPresets.findIndex((p) => p.name === "A bouquet answers its path"),
  );
  // The source holds no views of its own, so stored views are the atlas's.
  expect(source.path).toBeUndefined();
  const atlas = await atlasFrom(page, "4d", source);
  await inspectCell(atlas, "row 1, column 1");
  const flight = await cameraFlight(atlas);
  await flight
    .getByRole("combobox", { name: "Animate", exact: true })
    .selectOption("path");
  await button(flight, "+ Add the drawing's view").click();
  await drag(page, atlas.locator("#atlas-inspected"), 80, 30, 0.75);
  await button(flight, "+ Add the drawing's view").click();
  await expect(views(flight)).toHaveCount(2);
  await planPath(atlas, ["row 1, column 1", "row 2, column 2"]);
  await button(atlas, "Animate this path").click();
  await expect(atlas).toBeHidden();
  await settled(page);
  const { study } = await copiedStudy(page);
  expect(study.motion).toBe("phrase");
  expect(study.camera).toBeUndefined();
  expect(study.path.keys).toHaveLength(2);
});
