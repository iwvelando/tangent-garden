import { test, expect } from "@playwright/test";
import {
  choosePreset,
  examplesButton,
  chooseNotebook,
  exportImage,
  openAnimation,
  open,
} from "./helpers";
import {
  gallery,
  journeyTitles,
  settled,
  copiedStudy,
} from "./gallery-helpers";
import { excursion } from "./journey-helpers";
import { deflateRawSync } from "node:zlib";

// Journey failures and late results: invalid experiments, worker and WebGL
// failures, bounded work, and cancellation of motion and downloads. Split
// from the other journey specs (tests/journey-helpers.ts).

test("journey adoption waits for a lazy target and a newer link supersedes it", async ({
  page,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((done) => {
    release = done;
  });
  let requested = false;
  await page.route(/\/assets\/App-[^/]+\.js$/, async (route) => {
    requested = true;
    await gate;
    await route.continue();
  });
  await page.goto("/");
  await settled(page);
  const original = await page.locator("#artwork").innerHTML();
  const dialog = await excursion(page, journeyTitles[3]);
  await dialog.getByRole("button", { name: "Open study", exact: true }).click();
  await expect.poll(() => requested).toBe(true);
  await expect(
    page.getByText("Opening the fourth dimension…", { exact: true }),
  ).toBeVisible();
  const token = deflateRawSync(
    Buffer.from(
      JSON.stringify({
        v: 1,
        notebook: "4d",
        study: { config: { distance: 7 }, motion: "xw" },
      }),
    ),
  ).toString("base64url");
  await page.evaluate((token) => {
    location.hash = `s=${token}`;
  }, token);
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("");
  release();
  await settled(page);
  await expect(page.getByLabel("4D eye distance", { exact: true })).toHaveValue(
    "7",
  );
  await expect(
    page.locator(".app:visible").getByLabel("Animate", { exact: true }),
  ).toHaveValue("xw");
  await page.goBack();
  await settled(page);
  expect(await page.locator("#artwork").innerHTML()).toBe(original);
});

for (const notebook of ["3d", "4d"] as const)
  test(`journey entry from ${notebook} settles pending scalars and preserves invalid drafts`, async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const send = Worker.prototype.postMessage;
      const w = window as any;
      w.releaseScalar = () => {};
      Worker.prototype.postMessage = function (message: any, ...rest: any[]) {
        if (message.action === "scalars")
          w.releaseScalar = () => send.call(this, message, ...rest);
        else send.call(this, message, ...rest);
      };
    });
    await page.goto(`/?study=${notebook}`);
    await settled(page);
    const label = notebook === "3d" ? "Major radius R" : "4D eye distance";
    const input = page.getByLabel(label, { exact: true });
    await input.fill("2*pi");
    const trigger = examplesButton(page);
    const before = await trigger.boundingBox();
    const mode = await page
      .getByRole("radiogroup", { name: "Study dimension" })
      .boundingBox();
    await trigger.click();
    await gallery(page)
      .getByRole("button", { name: journeyTitles[3], exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: journeyTitles[3],
      exact: true,
    });
    await expect(dialog).toBeHidden();
    // The waiting notice appears below the gallery, never moving the
    // notebook switch or the gallery's trigger above it.
    await expect(
      page.getByText("Waiting for your study’s inputs…", { exact: true }),
    ).toBeVisible();
    expect(await trigger.boundingBox()).toEqual(before);
    expect(
      await page
        .getByRole("radiogroup", { name: "Study dimension" })
        .boundingBox(),
    ).toEqual(mode);
    await page.evaluate(() => (window as any).releaseScalar());
    await expect(dialog.locator(".journey-art")).toHaveAttribute(
      "aria-busy",
      "false",
    );
    await page.keyboard.press("Escape");
    await expect(input).toHaveValue("2*pi");
    await input.fill("sqrt(-1)");
    await examplesButton(page).click();
    await gallery(page)
      .getByRole("button", { name: journeyTitles[3], exact: true })
      .click();
    await page.evaluate(() => (window as any).releaseScalar());
    await expect(
      page.getByText(
        "Correct the highlighted input before starting the journey.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(input).toHaveValue("sqrt(-1)");
    await expect(input).toHaveAttribute("aria-invalid", "true");
  });

test("journey WebGL failure is explicit and reversible while planar steps still work", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      kind: any,
      ...args: any[]
    ) {
      if (String(kind).startsWith("webgl")) return null;
      return (get as any).call(this, kind, ...args);
    } as any;
  });
  await page.goto("/");
  const original = await page.locator("#artwork").innerHTML();
  const dialog = await excursion(page, journeyTitles[2], 2);
  await expect(dialog.getByRole("alert")).toContainText(/WebGL|3D/);
  await expect(
    dialog.getByRole("button", { name: "Open study", exact: true }),
  ).toBeDisabled();
  await dialog
    .getByRole("button", { name: "Previous step", exact: true })
    .click();
  await expect(dialog.locator(".journey-art")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await expect(
    dialog.getByRole("heading", { name: "De Jong attractor", exact: true }),
  ).toBeVisible();
  await expect(dialog.locator(".journey-art svg")).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Open study", exact: true }),
  ).toBeEnabled();
  await page.keyboard.press("Escape");
  expect(await page.locator("#artwork").innerHTML()).toBe(original);
});

test("journey scalar range errors belong to the experiment field", async ({
  page,
}) => {
  await page.goto("/");
  const dialog = await excursion(page, journeyTitles[1], 2);
  const radius = dialog.getByLabel("Tube radius R", { exact: true });
  await radius.fill("-1");
  await expect(dialog.locator(".journey-art")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await expect(radius).toHaveAttribute("aria-invalid", "true");
  await expect(radius.locator("..").getByRole("alert")).toContainText(
    /radius/i,
  );
  await expect(
    dialog.getByRole("button", { name: "Open study", exact: true }),
  ).toBeDisabled();
  await radius.fill("1/4");
  await expect(
    dialog.getByRole("button", { name: "Open study", exact: true }),
  ).toBeEnabled();
  await expect(radius).toHaveValue("1/4");
});

test("completed notebook changes still prune unsupported animation tracks and light tracing", async ({
  page,
}) => {
  const controls = page.locator(".app:visible");
  await page.goto("/?study=3d");
  await choosePreset(page, { label: "A staircase becoming a throat" });
  await settled(page);
  await open(page, "#spatial-animation-section");
  await expect(controls.getByLabel("Parameter 1", { exact: true })).toHaveValue(
    "surfaceB",
  );
  await page
    .getByLabel("Spatial definition", { exact: true })
    .selectOption("torus");
  await expect(controls.getByLabel("Parameter 1", { exact: true })).toHaveValue(
    "length",
  );
  await page
    .getByLabel("Spatial definition", { exact: true })
    .selectOption("rays");
  await settled(page);
  await controls.getByLabel("Animate", { exact: true }).selectOption("trace");
  await expect(controls.getByLabel("Animate", { exact: true })).toHaveValue(
    "trace",
  );
  await page
    .getByLabel("Spatial definition", { exact: true })
    .selectOption("torus");
  await expect(controls.getByLabel("Animate", { exact: true })).toHaveValue(
    "reveal",
  );
  await chooseNotebook(page, "2d");
  await choosePreset(page, { label: "Parallel light & a circle" });
  await settled(page);
  await openAnimation(page);
  await expect(controls.getByLabel("Animate", { exact: true })).toHaveValue(
    "trace",
  );
  await controls.getByRole("button", { name: "evolute", exact: true }).click();
  await expect(controls.getByLabel("Animate", { exact: true })).toHaveValue(
    "reveal",
  );
});

test("staircase journey keeps its authored parameter track after typing through invalid pi", async ({
  page,
}, info) => {
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage;
    const property = Object.getOwnPropertyDescriptor(
      Worker.prototype,
      "onmessage",
    )!;
    const requests = new WeakMap<Worker, Set<number>>();
    (window as any).staircaseCornerZs = [];
    Worker.prototype.postMessage = function (q: any, ...rest: any[]) {
      if (
        q.action === "spatial" &&
        q.spatial.surface.kind === "helicoid-catenoid"
      ) {
        if (!requests.has(this)) requests.set(this, new Set());
        requests.get(this)!.add(q.id);
      }
      send.call(this, q, ...rest);
    };
    Object.defineProperty(Worker.prototype, "onmessage", {
      ...property,
      set(listener: (event: MessageEvent) => void) {
        property.set!.call(this, (event: MessageEvent) => {
          listener.call(this, event);
          // EngineClient has now restored Go's actual typed points.
          if (!requests.get(this)?.delete(event.data.id)) return;
          const point = event.data.result?.surface?.surface.points[0][0];
          if (point) (window as any).staircaseCornerZs.push(point.z);
        });
      },
    });
  });
  await page.goto("/");
  const dialog = await excursion(page, journeyTitles[5], 2);
  const theta = dialog.getByLabel("Associate angle θ", { exact: true });
  await theta.fill("");
  await theta.pressSequentially("p");
  await expect(theta).toHaveAttribute("aria-invalid", "true");
  // pi parses successfully but lies beyond the associate angle's pi/2
  // limit. Wait for that actual engine refusal before finishing the text.
  await theta.pressSequentially("i");
  await expect(dialog.locator(".journey-feedback")).toContainText(
    /associate angle/i,
  );
  await theta.pressSequentially("/");
  await expect(theta).toHaveAttribute("aria-invalid", "true");
  await theta.pressSequentially("4");
  await expect(theta).toHaveValue("pi/4");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(dialog.locator(".journey-art")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await dialog
    .getByRole("button", { name: "Play animation", exact: true })
    .click();
  await expect(
    dialog.getByRole("button", { name: "Pause", exact: true }),
  ).toBeVisible();
  const progress = dialog.getByLabel("Animation progress", { exact: true });
  await expect
    .poll(async () => Number(await progress.inputValue()))
    .toBeGreaterThan(0.01);
  await dialog.getByRole("button", { name: "Pause", exact: true }).click();
  await progress.fill("0.5");
  await expect(progress).toHaveValue("0.5");
  // Halfway through the back-and-forth film is the catenoid, theta=pi/2:
  // its first grid point has z=vMin=-1.2, independent of the edited still.
  // Endpoints are prepared at Play and reused by a seek; retain those
  // returned points rather than requiring another request for the same end.
  for (const z of [-0.85 * Math.PI, -1.2])
    await expect
      .poll(() =>
        page.evaluate(
          (z) =>
            (window as any).staircaseCornerZs.some(
              (value: number) => Math.abs(value - z) < 1e-10,
            ),
          z,
        ),
      )
      .toBe(true);
  await expect(dialog.getByRole("alert")).toHaveCount(0);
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
  await dialog.screenshot({ path: info.outputPath("recovered-staircase.png") });
});

test("planar journey preserves its authored light trace across a temporary worker failure", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message: any, ...rest: any[]) {
      if (message.action === "compute" && message.config.source.angle === 1) {
        queueMicrotask(() =>
          this.dispatchEvent(
            new MessageEvent("message", {
              data: { id: message.id, error: "Temporary calculation failure." },
            }),
          ),
        );
      } else send.call(this, message, ...rest);
    };
  });
  await page.goto("/");
  const dialog = await excursion(page, journeyTitles[0], 1);
  const direction = dialog.getByLabel("Travel direction (degrees)", {
    exact: true,
  });
  await direction.fill("1");
  await expect(dialog.locator(".journey-feedback")).toContainText(
    "Temporary calculation failure.",
  );
  await direction.fill("0");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await dialog
    .getByRole("button", { name: "Play animation", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        JSON.parse((await dialog.locator("svg desc").textContent())!).animation
          ?.mode,
    )
    .toBe("trace");
  await dialog.getByRole("button", { name: "Stop", exact: true }).click();
});

for (const [title, control] of [
  [journeyTitles[0], "Source x"],
  [journeyTitles[1], "Tangent reach L"],
  [journeyTitles[3], "4D eye distance"],
])
  test(`journey ${title} stops motion immediately on an invalid experiment`, async ({
    page,
  }) => {
    await page.goto("/");
    const dialog = await excursion(page, title);
    await dialog
      .getByRole("button", { name: "Play animation", exact: true })
      .click();
    await expect(
      dialog.getByRole("button", { name: "Pause", exact: true }),
    ).toBeVisible();
    await dialog.getByLabel(control, { exact: true }).fill("sqrt(-1)");
    await expect(dialog.getByLabel(control, { exact: true })).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await expect(
      dialog.getByRole("button", { name: "Pause", exact: true }),
    ).toHaveCount(0);
    await expect(
      dialog.getByRole("button", { name: "Play animation", exact: true }),
    ).toBeDisabled();
  });

test("journey 4D loop preparation is bounded and Stop rejects its delayed completion", async ({
  page,
}) => {
  await page.goto("/");
  const dialog = await excursion(page, journeyTitles[3], 2);
  await page.evaluate(() => {
    const w = window as any;
    w.shapeJobs = [];
    w.loopRequests = 0;
    w.loopReplies = 0;
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message: any, ...rest: any[]) {
      if (message.action === "tesseract") {
        const replied = (event: MessageEvent) => {
          if (event.data.id !== message.id) return;
          w.loopReplies++;
          this.removeEventListener("message", replied);
        };
        this.addEventListener("message", replied);
        // Hold the endpoint, after the first frame has actually completed:
        // releasing this reply finishes the loop check rather than merely
        // allowing it to start another still-held calculation.
        if (++w.loopRequests === 2) {
          w.shapeJobs.push(() => send.call(this, message, ...rest));
          return;
        }
      }
      send.call(this, message, ...rest);
    };
  });
  await dialog
    .getByRole("button", { name: "Play animation", exact: true })
    .click();
  await expect
    .poll(() => page.evaluate(() => (window as any).shapeJobs.length))
    .toBe(1);
  await expect(
    dialog.getByRole("button", { name: "Preparing…", exact: true }),
  ).toBeDisabled();
  await dialog.getByRole("button", { name: "Stop", exact: true }).click();
  await page.evaluate(() =>
    (window as any).shapeJobs.splice(0).forEach((run: () => void) => run()),
  );
  await expect
    .poll(() => page.evaluate(() => (window as any).loopReplies))
    .toBe(2);
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await expect(
    dialog.getByRole("button", { name: "Play animation", exact: true }),
  ).toBeEnabled();
  await expect(
    dialog.getByRole("button", { name: "Pause", exact: true }),
  ).toHaveCount(0);
});

for (const notebook of ["3d", "4d"] as const)
  test(`journey ${notebook} worker is bounded and disposed before delayed completion`, async ({
    page,
    context,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.addInitScript(() => {
      const w = window as any;
      w.workers = 0;
      w.disposedWorkers = 0;
      w.holdJourney = false;
      w.journeyJobs = [];
      const Native = Worker;
      window.Worker = class extends Native {
        constructor(url: string | URL, options?: WorkerOptions) {
          super(url, options);
          w.workers++;
        }
        terminate() {
          w.disposedWorkers++;
          super.terminate();
        }
        postMessage(message: any, ...rest: any[]) {
          const send = () =>
            (Native.prototype.postMessage as any).call(this, message, ...rest);
          if (
            w.holdJourney &&
            ["spatial", "tesseract"].includes(message.action)
          )
            w.journeyJobs.push(send);
          else send();
        }
      };
    });
    await page.goto(`/?study=${notebook}`);
    await settled(page);
    const retained = await copiedStudy(page);
    await chooseNotebook(page, "2d");
    await settled(page);
    const planar = await copiedStudy(page);
    const before = await page.evaluate(() => ({
      workers: (window as any).workers,
      disposed: (window as any).disposedWorkers,
    }));
    await page.evaluate(() => {
      (window as any).holdJourney = true;
    });
    await examplesButton(page).click();
    const title = notebook === "3d" ? journeyTitles[1] : journeyTitles[3];
    await gallery(page)
      .getByRole("button", { name: title, exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: title, exact: true });
    await expect
      .poll(() => page.evaluate(() => (window as any).journeyJobs.length))
      .toBe(1);
    await dialog
      .getByRole("button", { name: "Next step", exact: true })
      .click();
    await dialog
      .getByRole("button", { name: "Next step", exact: true })
      .click();
    expect(await page.evaluate(() => (window as any).journeyJobs.length)).toBe(
      1,
    );
    expect(await page.evaluate(() => (window as any).workers)).toBe(
      before.workers + 1,
    );
    await page.keyboard.press("Escape");
    await expect
      .poll(() => page.evaluate(() => (window as any).disposedWorkers))
      .toBe(before.disposed + 1);
    await page.evaluate(() => {
      (window as any).holdJourney = false;
      (window as any).journeyJobs.splice(0).forEach((run: () => void) => run());
    });
    expect((await copiedStudy(page)).study).toEqual(planar.study);
    await chooseNotebook(page, notebook);
    await settled(page);
    expect((await copiedStudy(page)).study).toEqual(retained.study);
  });

for (const notebook of ["3d", "4d"] as const)
  test(`journey entry cancels retained ${notebook} motion and never resumes it`, async ({
    page,
  }) => {
    await page.goto(`/?study=${notebook}`);
    await settled(page);
    await page
      .getByRole("button", { name: "Play animation", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Pause", exact: true }),
    ).toBeVisible();
    const dialog = await excursion(page, journeyTitles[0]);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Play animation", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Resume", exact: true }),
    ).toHaveCount(0);
  });

test("journey 4D playback uses the shared grace period while an experiment computes", async ({
  page,
}) => {
  await page.goto("/");
  const dialog = await excursion(page, journeyTitles[3]);
  await page.evaluate(() => {
    const w = window as any;
    w.grace = [];
    w.heldShapes = [];
    const timeout = window.setTimeout;
    window.setTimeout = ((
      callback: () => void,
      delay?: number,
      ...args: any[]
    ) => {
      if (delay === 300) {
        w.grace.push(callback);
        return 900000 + w.grace.length;
      }
      return timeout(callback, delay, ...args);
    }) as typeof window.setTimeout;
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message: any, ...rest: any[]) {
      if (message.action === "tesseract")
        w.heldShapes.push(() => send.call(this, message, ...rest));
      else send.call(this, message, ...rest);
    };
  });
  await dialog.getByLabel("4D eye distance", { exact: true }).fill("6");
  await expect
    .poll(() => page.evaluate(() => (window as any).heldShapes.length))
    .toBe(1);
  const play = dialog.getByRole("button", {
    name: "Play animation",
    exact: true,
    includeHidden: true,
  });
  // The player cannot be activated, but looks unchanged until the common
  // grace timer fires. Hold that timer to make this independent of CPU load.
  await expect(play).toBeEnabled();
  await expect(dialog.locator(".playback")).toHaveAttribute("inert", "");
  await page.evaluate(() =>
    (window as any).grace.splice(0).forEach((run: () => void) => run()),
  );
  await expect(play).toBeDisabled();
  await page.evaluate(() =>
    (window as any).heldShapes.splice(0).forEach((run: () => void) => run()),
  );
  await expect(dialog.locator(".journey-art")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await expect(play).toBeEnabled();
  await expect(dialog.locator(".playback")).not.toHaveAttribute("inert", "");
});

for (const dimension of ["3d", "4d"] as const)
  for (const fails of [false, true])
    test(`journey entry discards a late ${dimension} PNG ${fails ? "error" : "download"}`, async ({
      page,
    }) => {
      await page.addInitScript(() => {
        const w = window as any;
        w.pngEncodings = [];
        w.pngDownloads = [];
        const encode = HTMLCanvasElement.prototype.toBlob;
        HTMLCanvasElement.prototype.toBlob = function (callback, ...options) {
          w.pngEncodings.push(
            (fails: boolean) =>
              new Promise<void>((done) => {
                if (fails) {
                  callback(null);
                  done();
                  return;
                }
                encode.call(
                  this,
                  (blob) => {
                    callback(blob);
                    done();
                  },
                  ...options,
                );
              }),
          );
        };
        const click = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function () {
          if (this.download && this.href.startsWith("blob:"))
            w.pngDownloads.push(this.download);
          click.call(this);
        };
      });
      await page.goto(`/?study=${dimension}`);
      await settled(page);
      await exportImage(page, "PNG");
      await expect
        .poll(() => page.evaluate(() => (window as any).pngEncodings.length))
        .toBe(1);
      const dialog = await excursion(page, journeyTitles[0]);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await page.evaluate(async (fails) => {
        await (window as any).pngEncodings.shift()(fails);
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
      }, fails);
      expect(await page.evaluate(() => (window as any).pngDownloads)).toEqual(
        [],
      );
      await expect(page.getByRole("alert")).toHaveCount(0);
    });
