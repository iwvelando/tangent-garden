import { test, expect, type Page } from "@playwright/test";
import {
  choosePreset,
  chooseNotebook,
  exportImage,
  openExportSettings,
  openAnimation,
  admitsAll,
} from "./helpers";
import { settled, copiedStudy, observeAtlasWorkers } from "./gallery-helpers";
import { readFile } from "node:fs/promises";
import { presets } from "../web/presets";
import { decodeVideo, frameDifference, probe as videoProbe } from "./video";
import { deflateRawSync } from "node:zlib";
import { selectMember, stepper } from "./member-stepper";

test("finite engraving sampling, curated applicability and literal aggregate ceilings", async () => {
  const { familyTargets, familyValues, familyBudget, familyDefaults } =
    await import("../web/planar-family");
  const { presetStudy } = await import("../web/planar-link");
  const s = presetStudy(0);
  expect(familyTargets(s.config)).toEqual([]); // unused a is not a track
  s.config.curve.x = "a*cos(t)";
  expect(familyTargets(s.config).map((t) => t.target)).toEqual(["a"]);
  s.config.kind = "pedal";
  expect(familyTargets(s.config).map((t) => t.target)).toEqual([
    "poleX",
    "poleY",
    "a",
  ]);
  s.config.kind = "catacaustic";
  expect(familyTargets(s.config).map((t) => t.target)).toEqual([
    "sourceX",
    "sourceY",
    "a",
  ]);
  s.config.source.coordinates = "polar";
  expect(familyTargets(s.config).map((t) => t.target)).toEqual([
    "sourceTheta",
    "sourceRadius",
    "a",
  ]);
  // A theta default turns once around the lamp's circle and stops one step
  // short, so its last member never repeats the first lamp position.
  s.config.source.theta = 1;
  const turn = familyDefaults(s.config, "sourceTheta");
  expect(turn.from).toBe(1);
  expect(turn.to).toBe(1 + (2 * Math.PI * 15) / 16);
  const positions = familyValues(turn, 1).map((v) =>
    [Math.cos(v), Math.sin(v)].map((c) => c.toFixed(9)).join(),
  );
  expect(new Set(positions).size).toBe(turn.count);
  const f = {
    ...familyDefaults(s.config),
    enabled: true,
    from: -1.2,
    to: 0.8,
    count: 5,
  };
  expect(familyValues(f, -0.2)).toEqual([-1.2, -0.7, -0.2, 0.3, 0.8]);
  expect(familyValues({ ...f, from: 0.8, to: -1.2 }, -0.2)).toEqual([
    0.8, 0.3, -0.2, -0.7, -1.2,
  ]);
  expect(
    familyValues(
      { ...f, from: 0.12345678901234567, to: 0.12345678901234567 },
      0,
    ),
  ).toEqual(Array(5).fill(0.12345678901234567));
  s.config.samples = 7800;
  s.config.lines = 32;
  // Storage binds at the retained guard's 4,000,000 numbers: 32 members of
  // two paths carry about three numbers a sample on each and twenty a line
  // (memberNumbers, calibrated in admission.spec.ts). Work is Go's to admit.
  const admitted = familyBudget(s.config, { ...f, count: 32 });
  expect(admitted.numbers).toBe(32 * (2 * 7800 * 3 + 32 * 20));
  expect(admitted).not.toHaveProperty("work");
  expect(admitted.error).toBeUndefined();
  const at = (samples: number, adaptive = false) =>
    familyBudget({ ...s.config, samples, adaptive }, { ...f, count: 32 });
  expect(at(20726)).toMatchObject({ numbers: 3999872, error: undefined });
  expect(at(20727)).toMatchObject({
    numbers: 4000064,
    error: expect.stringMatching(/geometry limit/),
  });
  // Refinement reserves twice the samples on each path, at three numbers a
  // point.
  expect(at(7800, true).numbers).toBe(
    admitted.numbers + 32 * 2 * 3 * (7800 + 15600),
  );
  expect(at(7800, true).error).toMatch(/limit/);
  expect(familyBudget(s.config, { ...f, target: "poleX" }).error).toMatch(
    /supported/,
  );
  for (const format of ["implicit", "attractor", "field", "pursuit"] as const)
    expect(
      familyTargets({ ...s.config, curve: { ...s.config.curve, format } }),
    ).toEqual([]);
  expect(
    familyTargets({
      ...s.config,
      kind: "offset",
      stack: { ...s.config.stack, enabled: true },
    }),
  ).toEqual([]);
});

test("finite engraving scheduler owns full-quality results and retires stale and fatal work", async () => {
  const { PlanarFamily, familyDefaults } = await import("../web/planar-family");
  const { presetStudy } = await import("../web/planar-link");
  const { EngineError } = await import("../web/engine-client");
  const s = presetStudy(0);
  s.config.kind = "pedal";
  const f = {
    ...familyDefaults(s.config),
    enabled: true,
    count: 3,
    from: -1,
    to: 1,
  };
  const calls: any[] = [];
  let disposed = false;
  const scheduler = new PlanarFamily(
    {
      work: admitsAll,
      compute: (config: any, bounds: any, options: any) =>
        new Promise<any>((resolve, reject) =>
          calls.push({ config, bounds, options, resolve, reject }),
        ),
      dispose: () => {
        disposed = true;
      },
    },
    () => {},
  );
  const tick = () => new Promise((r) => setTimeout(r, 0));
  scheduler.generate(s, f);
  // The first member is requested once Go admits the family's work.
  expect(calls).toHaveLength(0);
  await tick();
  expect(calls).toHaveLength(1);
  expect(scheduler.state.queued).toBe(2);
  expect(calls[0].config.samples).toBe(s.config.samples);
  const original = structuredClone(s);
  s.config.curve.x = "999";
  scheduler.generate(original, { ...f, from: 2, to: 4 });
  expect(calls).toHaveLength(1);
  const frame = (i: number) => ({
    config: calls[i].config,
    result: {
      base: [{ x: 1, y: 2 }],
      derived: [{ x: i, y: 3 }],
      rays: [],
      family: [],
    },
  });
  calls[0].resolve(frame(0));
  await tick();
  expect(scheduler.state.members.every((m) => !m.frame)).toBe(true);
  expect(calls[1].config.pole.x).toBe(2);
  calls[1].resolve(frame(1));
  await tick();
  const own = structuredClone(scheduler.state.members[0].frame);
  calls[1].config.curve.x = "corrupted";
  expect(scheduler.state.members[0].frame).toEqual(own);
  calls[2].reject(new EngineError("bad member"));
  await tick();
  expect(scheduler.state.members[1].error).toBe("bad member");
  calls[3].resolve(frame(3));
  await tick();
  expect(scheduler.state.members.filter((m) => m.frame)).toHaveLength(2);
  expect(scheduler.state.members.map((m) => m.value)).toEqual([2, 3, 4]);
  expect(scheduler.state.retained).toBeGreaterThan(0);
  scheduler.cancel();
  expect(scheduler.state.members).toEqual([]);
  scheduler.generate(original, f);
  await tick();
  calls[4].reject(new Error("worker deadline"));
  await tick();
  expect(disposed).toBe(true);
  expect(scheduler.state.queued).toBe(0);
  expect(scheduler.state.failed).toMatch(/worker deadline/);
  scheduler.generate(original, f);
  expect(calls).toHaveLength(5);
});

test("finite engraving production overlay, selected construction, recovery and vector still", async ({
  page,
}) => {
  await page.goto("/");
  await settled(page);
  const before = await page.locator("#artwork").innerHTML();
  await page.getByRole("button", { name: "catacaustic", exact: true }).click();
  await settled(page);
  await page.getByLabel("Finite engraving", { exact: true }).check();
  await settled(page);
  await expect(page.locator("[data-family-member]")).toHaveCount(16);
  await expect(page.locator("#artwork text")).toHaveCount(0);
  const desc = JSON.parse(
    (await page.locator("#artwork > desc").textContent())!,
  );
  expect(desc.family.presentation).toBe("family");
  expect(desc.family.members).toHaveLength(16);
  await page
    .getByLabel("Family presentation", { exact: true })
    .selectOption("selected");
  await selectMember(page, 7);
  await settled(page);
  await expect(page.locator("[data-family-member]")).toHaveCount(1);
  await expect(page.locator("[data-family-member]")).toHaveAttribute(
    "data-family-member",
    "7",
  );
  await expect(
    page.locator('#artwork [data-family-member] circle[r="5"]'),
  ).toHaveCount(1);
  const download = page.waitForEvent("download");
  await exportImage(page, "SVG");
  const image = await readFile((await (await download).path())!, "utf8");
  expect(image).toContain("<path");
  expect(image).not.toContain("<image");
  expect(
    JSON.parse(/<desc>(.*?)<\/desc>/s.exec(image)![1]).family.selected,
  ).toBe(7);
  await page.getByLabel("Finite engraving", { exact: true }).uncheck();
  await settled(page);
  await page.getByRole("button", { name: "evolute", exact: true }).click();
  await settled(page);
  expect(await page.locator("#artwork").innerHTML()).toBe(before);
});

test("lamp lace preset declares a circular polar track and explanatory member", async () => {
  const { presetStudy } = await import("../web/planar-link");
  const index = presets.findIndex((p) => p.title === "A lamp's lace");
  expect(index).toBeGreaterThanOrEqual(0);
  const s = presetStudy(index);
  expect(s.family).toMatchObject({
    enabled: true,
    target: "sourceTheta",
    count: 16,
    presentation: "family",
  });
  expect(s.config.source).toMatchObject({
    kind: "point",
    coordinates: "polar",
    radius: 0.3,
  });
  expect(s.config.curve.x).toBe("1.02*cos(t)");
  expect(s.config.curve.y).toBe("sin(t)");
  expect(s.family!.from).toBe(0);
  // Inclusive sampling of a whole turn would draw the first lamp twice: the
  // last member stops one step short, so all sixteen positions are distinct.
  expect(s.family!.to).toBe((15 * Math.PI) / 8);
  const { familyValues } = await import("../web/planar-family");
  const turns = familyValues(s.family!, 0).map(
    (v) => Math.round((v / (2 * Math.PI)) * 16) % 16,
  );
  expect(new Set(turns).size).toBe(16);
});

test("lamp lace production WASM members match standalone geometry at their displayed values", async ({
  page,
}, info) => {
  await observeAtlasWorkers(page);
  await page.goto("/");
  await choosePreset(page, { label: "A lamp's lace" });
  await settled(page);
  const observations = await page.evaluate(async () => {
    const logs = (window as any).atlasWorkers;
    const family = logs.find((l: any) => l.requests.length === 16);
    const ordinary = new Worker(family.url);
    const members = [];
    for (const [i, item] of family.requests.entries()) {
      const expected: any = await new Promise((resolve) => {
        ordinary.onmessage = (e) =>
          resolve((window as any).restoreLifted(e.data));
        ordinary.postMessage({ ...item.data, id: i + 100 });
      });
      const actual = family.replies[i].data;
      members.push({
        same: JSON.stringify(actual.result) === JSON.stringify(expected.result),
        configSame:
          JSON.stringify(actual.config) === JSON.stringify(expected.config),
        value: actual.config.source.theta,
        samples: actual.result.base.length,
        finite: actual.result.derived.filter(Boolean).length,
        rays: actual.result.rays.length,
        bytes: JSON.stringify(actual.result).length,
        milliseconds: family.replies[i].took,
      });
    }
    ordinary.terminate();
    return { members, maximum: family.maximum };
  });
  expect(observations.maximum).toBe(1);
  expect(observations.members).toHaveLength(16);
  const values = await page
    .locator("[data-family-member]")
    .evaluateAll((nodes) =>
      nodes.map((n) => Number(n.getAttribute("data-family-value"))),
    );
  expect(values).toEqual(observations.members.map((m) => m.value));
  for (const m of observations.members) {
    expect(m.same).toBe(true);
    expect(m.configSame).toBe(true);
    expect(m.samples).toBe(1500);
    expect(m.finite).toBeGreaterThan(1400);
    expect(m.rays).toBe(24);
  }
  await info.attach("lamp-lace-worker-transport", {
    body: JSON.stringify(observations, null, 2),
    contentType: "application/json",
  });
});

test("finite engraving reverse sampling is bit-exact and coincident values preserve entered precision", async () => {
  const { familyValues, familyDefaults } = await import("../web/planar-family");
  const { presetStudy } = await import("../web/planar-link");
  const f = familyDefaults(presetStudy(0).config);
  for (const count of [3, 16, 31, 32]) {
    const forward = { ...f, from: 0, to: 2 * Math.PI, count };
    expect(
      familyValues({ ...forward, from: forward.to, to: forward.from }, 0),
    ).toEqual(familyValues(forward, 0).reverse());
    const value = 0.12345678901234567;
    expect(familyValues({ ...forward, from: value, to: value }, value)).toEqual(
      Array(count).fill(value),
    );
  }
});

test("finite engraving camera is shared independently and disabling restores the source camera", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await settled(page);
  const art = page.locator("#artwork");
  await art.focus();
  await page.keyboard.press("+");
  await page.keyboard.press("ArrowRight");
  const source = await art.getAttribute("data-camera-center");
  await page.getByRole("button", { name: "catacaustic", exact: true }).click();
  await settled(page);
  const sourceView = await art.getAttribute("data-camera-center");
  await page.getByLabel("Finite engraving", { exact: true }).check();
  await settled(page);
  await art.focus();
  await page.keyboard.press("+");
  await page.keyboard.press("ArrowLeft");
  const familyView = await art.getAttribute("data-camera-center");
  const shared = (await copiedStudy(page)).study as any;
  expect(shared.family.camera.zoom).toBeGreaterThan(1);
  await page.goto(
    `/#s=${deflateRawSync(Buffer.from(JSON.stringify({ v: 1, notebook: "2d", study: shared }))).toString("base64url")}`,
  );
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("");
  await settled(page);
  expect(await art.getAttribute("data-camera-center")).toBe(familyView);
  await page.getByLabel("Finite engraving", { exact: true }).uncheck();
  await settled(page);
  expect(await art.getAttribute("data-camera-center")).toBe(sourceView);
  expect(source).not.toBe("0,0");
});

for (const target of [
  "sourceX",
  "sourceY",
  "sourceRadius",
  "poleX",
  "poleY",
  "a",
] as const)
  test(`finite engraving curated ${target} uses real standalone requests`, async ({
    page,
  }) => {
    const { presetStudy } = await import("../web/planar-link");
    const { familyDefaults } = await import("../web/planar-family");
    const study = presetStudy(0);
    study.config.kind = target.startsWith("source") ? "catacaustic" : "pedal";
    study.config.curve.x = "a*cos(t)";
    if (target === "sourceRadius")
      study.config.source = {
        ...study.config.source,
        coordinates: "polar",
        radius: 0.3,
        theta: 0.4,
      };
    study.family = {
      ...familyDefaults(study.config, target),
      enabled: true,
      count: 3,
      from: target === "a" ? -1 : 0.1,
      to: 0.6,
    };
    await observeAtlasWorkers(page);
    await page.goto(
      `/#s=${deflateRawSync(Buffer.from(JSON.stringify({ v: 1, notebook: "2d", study }))).toString("base64url")}`,
    );
    await expect.poll(() => page.evaluate(() => location.hash)).toBe("");
    await settled(page);
    const outcome = await page.evaluate(async () => {
      const logs = (window as any).atlasWorkers;
      const family = logs.find((l: any) => l.requests.length === 3);
      const ordinary = new Worker(family.url);
      const checks = [];
      for (const [i, call] of family.requests.entries()) {
        const data: any = await new Promise((resolve) => {
          ordinary.onmessage = (e) =>
            resolve((window as any).restoreLifted(e.data));
          ordinary.postMessage({ ...call.data, id: 100 + i });
        });
        checks.push({
          same:
            JSON.stringify(data.result) ===
            JSON.stringify(family.replies[i].data.result),
          finite: data.result.derived.filter(Boolean).length,
          rays: data.result.rays.length,
        });
      }
      ordinary.terminate();
      return checks;
    });
    expect(outcome).toHaveLength(3);
    for (const result of outcome) {
      expect(result.same).toBe(true);
      expect(result.finite).toBeGreaterThan(900);
      expect(result.rays).toBe(48);
    }
    if (target === "a")
      await expect(
        page.locator("#artwork [data-testid=base-curve]"),
      ).toHaveCount(3);
    else
      await expect(
        page.locator("#artwork [data-testid=base-curve]"),
      ).toHaveCount(1);
  });

test("finite engraving partial and all-invalid families preserve gaps and disclose missing members", async ({
  page,
}) => {
  const { presetStudy } = await import("../web/planar-link");
  const { familyDefaults } = await import("../web/planar-family");
  const study = presetStudy(0);
  study.config.kind = "pedal";
  study.config.curve.x = "sqrt(a)*cos(t)";
  study.config.curve.y = "sqrt(a)*sin(t)";
  study.family = {
    ...familyDefaults(study.config, "a"),
    enabled: true,
    count: 3,
    from: -1,
    to: 1,
  };
  await page.goto(
    `/#s=${deflateRawSync(Buffer.from(JSON.stringify({ v: 1, notebook: "2d", study }))).toString("base64url")}`,
  );
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("");
  await settled(page);
  await expect(page.locator("[data-family-member]")).toHaveCount(1);
  await expect(
    page.getByText("1 of 3 members available.", { exact: true }),
  ).toBeVisible();
  let desc = JSON.parse((await page.locator("#artwork > desc").textContent())!);
  expect(desc.family.partial).toBe(true);
  expect(desc.family.members.filter((m: any) => m.error)).toHaveLength(2);
  const download = page.waitForEvent("download");
  await exportImage(page, "SVG");
  expect(await readFile((await (await download).path())!, "utf8")).toContain(
    '\"partial\":true',
  );
  await page.getByLabel("Family to", { exact: true }).fill("-1");
  await settled(page);
  await expect(
    page.getByRole("button", { name: "Export image", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByText("0 of 3 members available.", { exact: true }),
  ).toBeVisible();
  await page.getByLabel("Finite engraving", { exact: true }).uncheck();
  await settled(page);
  await expect(page.getByLabel("x(t)", { exact: true })).toHaveValue(
    "sqrt(a)*cos(t)",
  );
});

test("finite engraving scalar edits reset target ranges and preserve work on a refused budget", async ({
  page,
}) => {
  await page.goto("/");
  await choosePreset(page, { label: "A lamp's lace" });
  await settled(page);
  await page.getByLabel("Family from", { exact: true }).fill("-pi");
  await page.getByLabel("Family to", { exact: true }).fill("pi");
  await settled(page);
  await page
    .getByLabel("Family parameter", { exact: true })
    .selectOption("sourceRadius");
  await settled(page);
  await expect(page.getByLabel("Family from", { exact: true })).toHaveValue(
    "0",
  );
  await expect(page.getByLabel("Family to", { exact: true })).toHaveValue(
    "1.3",
  );
  await page.getByLabel("Family members", { exact: true }).fill("32");
  await page.getByLabel("Numerical samples", { exact: true }).fill("32768");
  await settled(page);
  await expect(page.getByRole("alert")).toContainText(/limit/);
  await expect(
    page.getByRole("button", { name: "Export image", exact: true }),
  ).toBeDisabled();
  await page.getByLabel("Finite engraving", { exact: true }).uncheck();
  await settled(page);
  await expect(
    page.getByLabel("Numerical samples", { exact: true }),
  ).toHaveValue("32768");
  await expect(page.getByLabel("Source radius r", { exact: true })).toHaveValue(
    "0.3",
  );
});

test("finite engraving invalid constants identify their own field", async ({
  page,
}) => {
  await page.goto("/");
  await choosePreset(page, { label: "A lamp's lace" });
  await settled(page);
  const from = page.getByLabel("Family from", { exact: true });
  await from.fill("a");
  await expect(from).toHaveAttribute("aria-invalid", "true");
  await expect(from.locator("..").locator(".field-error")).toContainText(
    /constant|variable|a/,
  );
  await expect(
    page.getByRole("button", { name: "Export image", exact: true }),
  ).toBeDisabled();
  await from.fill("pi/2");
  await settled(page);
  await expect(from).not.toHaveAttribute("aria-invalid", "true");
  // A refused setting, not a parse error, also belongs to its own control,
  // and the panel does not repeat it.
  const to = page.getByLabel("Family to", { exact: true });
  await to.fill("");
  await expect(to).toHaveAttribute("aria-invalid", "true");
  await expect(to.locator("..").locator(".field-error")).toHaveText(
    "Family to must be a finite constant.",
  );
  await expect(page.getByRole("alert")).toHaveCount(1);
  await to.fill("2*pi");
  await settled(page);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("finite engraving cancels deferred generations, selection coalesces and notebook replacement retires its worker", async ({
  page,
}) => {
  await observeAtlasWorkers(page, 200);
  await page.goto("/");
  // Hold the family worker's replies while its first member is in flight:
  // the work estimate it sends first absorbs the worker's start-up, so
  // without the hold the first member's request can be answered, and the
  // next sent, between two polls.
  await page.evaluate(() => ((window as any).atlasDelay = 5000));
  await choosePreset(page, { label: "A lamp's lace" });
  await expect
    .poll(() =>
      page.evaluate(
        () => (window as any).atlasWorkers[1]?.requests.length ?? 0,
      ),
    )
    .toBe(1);
  await page.getByLabel("Finite engraving", { exact: true }).uncheck();
  await expect
    .poll(() => page.evaluate(() => (window as any).atlasWorkers[1].terminated))
    .toBe(true);
  await page.evaluate(() => ((window as any).atlasDelay = 200));
  await page.getByLabel("Finite engraving", { exact: true }).check();
  for (const id of [3, 9, 1]) await selectMember(page, id);
  await settled(page);
  const data = await page.evaluate(() =>
    (window as any).atlasWorkers.map((l: any) => ({
      requests: l.requests.length,
      maximum: l.maximum,
      terminated: l.terminated,
    })),
  );
  expect(data[1].requests).toBe(1);
  expect(data[2].requests).toBe(16);
  expect(data[2].maximum).toBe(1);
  await page
    .getByLabel("Family presentation", { exact: true })
    .selectOption("selected");
  await expect(page.locator("[data-family-member]")).toHaveAttribute(
    "data-family-member",
    "1",
  );
  await chooseNotebook(page, "3d");
  await expect
    .poll(() => page.evaluate(() => (window as any).atlasWorkers[2].terminated))
    .toBe(true);
  await chooseNotebook(page, "2d");
  await settled(page);
  await expect(page.locator("[data-family-member]")).toHaveAttribute(
    "data-family-member",
    "1",
  );
});

test("finite engraving worker deadline stops the queue and re-enable starts a fresh engine", async ({
  page,
}) => {
  await observeAtlasWorkers(page);
  await page.goto("/");
  await settled(page);
  await page.evaluate(() => {
    const post = Worker.prototype.postMessage;
    const later = window.setTimeout;
    (window as any).blockFamily = true;
    Worker.prototype.postMessage = function (data: any, options?: any) {
      if (data.action !== "compute" || !(window as any).blockFamily)
        post.call(this, data, options);
    };
    // Only while delivery is blocked: a fresh engine's first request loads
    // its WASM, which a loaded CI runner cannot do in 80 ms.
    window.setTimeout = ((handler: TimerHandler, ms?: number, ...rest: any[]) =>
      later(
        handler,
        ms === 300000 && (window as any).blockFamily ? 80 : ms,
        ...rest,
      )) as typeof setTimeout;
  });
  await choosePreset(page, { label: "A lamp's lace" });
  await expect(page.getByRole("alert")).toContainText("timed out");
  const dead = await page.evaluate(() => (window as any).atlasWorkers[1]);
  expect(dead.requests).toHaveLength(0); // the test blocked delivery to the native worker
  expect(dead.terminated).toBe(true);
  await page.getByLabel("Family from", { exact: true }).fill("1");
  await expect(page.getByRole("alert")).toContainText("timed out");
  await page.evaluate(() => {
    (window as any).blockFamily = false;
  });
  await page.getByLabel("Finite engraving", { exact: true }).uncheck();
  await page.getByLabel("Finite engraving", { exact: true }).check();
  await settled(page);
  await expect(page.locator("[data-family-member]")).toHaveCount(16);
});

test("finite engraving legend names the members it draws, not the previous study", async ({
  page,
}) => {
  // The notebook opens on an evolute; the family's members are catacaustics.
  await page.goto("/");
  await settled(page);
  await expect(page.locator('.legend [data-legend="derived"]')).toHaveText(
    "evolute",
  );
  await choosePreset(page, { label: "A lamp's lace" });
  await settled(page);
  await expect(page.locator("[data-family-member]")).toHaveCount(16);
  await expect(page.locator('.legend [data-legend="derived"]')).toHaveText(
    "catacaustic",
  );
});

test("choosing an ordinary preset after the lamp's lace leaves no family behind", async ({
  page,
}) => {
  await page.goto("/");
  await settled(page);
  const opening = await page.locator("#artwork").innerHTML();
  await choosePreset(page, { label: "A lamp's lace" });
  await settled(page);
  await expect(page.locator("[data-family-member]")).toHaveCount(16);
  await choosePreset(page, 0);
  await settled(page);
  // The opening ellipse admits no target: no engraving is offered or left on.
  await expect(
    page.getByLabel("Finite engraving", { exact: true }),
  ).toHaveCount(0);
  await expect(page.locator(".plot-wrap")).not.toHaveAttribute("data-family");
  await expect(page.locator("[data-family-member]")).toHaveCount(0);
  await expect(page.locator("#artwork")).toHaveJSProperty("innerHTML", opening);
  await expect(
    page.getByRole("button", { name: "Animation", exact: true }),
  ).toBeVisible();
});

test("finite engraving caps bind independently at their literal limits and the scheduler retires what it refuses", async () => {
  const {
    PlanarFamily,
    familyBudget,
    familyDefaults,
    familyValues,
    familyWorkLimit,
  } = await import("../web/planar-family");
  const { presetStudy } = await import("../web/planar-link");
  const { EngineError } = await import("../web/engine-client");
  const s = presetStudy(0);
  s.config.curve.x = "a*cos(t)";
  s.config.lines = 24;
  const f = { ...familyDefaults(s.config, "a"), enabled: true };
  // Retained numbers alone: eight members refined to the view, each path
  // reserving twice its samples' refined points within Go's 16,384, and as
  // many again beyond its samples' box.
  const framed = { ...s.config, adaptive: true, adaptiveFrame: true };
  const numbers = (samples: number) =>
    familyBudget({ ...framed, samples }, { ...f, count: 8 });
  expect(numbers(25242)).toMatchObject({
    numbers: 3999936,
    error: undefined,
  });
  expect(numbers(25243)).toMatchObject({
    numbers: 4000032,
    error: expect.stringMatching(/geometry limit/),
  });
  // Member count, and the field each setting's refusal names.
  expect(familyBudget(s.config, { ...f, count: 32 }).error).toBeUndefined();
  expect(familyBudget(s.config, { ...f, count: 33 })).toMatchObject({
    field: "Family members",
  });
  expect(familyBudget(s.config, { ...f, count: 1 }).field).toBe(
    "Family members",
  );
  // A generated midpoint that lands on the entered value keeps it exactly,
  // where shortening would otherwise drop its last digits.
  const entered = 0.12345678901234568;
  expect(
    familyValues({ ...f, from: 0, to: 2 * entered, count: 3 }, entered)[1],
  ).toBe(entered);

  const calls: any[] = [];
  const scheduler = new PlanarFamily(
    {
      work: admitsAll,
      compute: () =>
        new Promise<any>((resolve, reject) => calls.push({ resolve, reject })),
    },
    () => {},
  );
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const points = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ x: i, y: 0 }));
  const frame = (derived: unknown[]) => ({
    config: s.config,
    result: { base: [], derived, rays: [], family: [] },
  });
  // A stale member's refusal never reaches its replacement.
  scheduler.generate(s, { ...f, count: 3 });
  await tick();
  scheduler.generate(s, { ...f, count: 3, from: 5, to: 6 });
  calls[0].reject(new EngineError("stale refusal"));
  await tick();
  expect(scheduler.state.members.some((m) => m.error)).toBe(false);
  // Delivered geometry is counted against four million numbers: a member
  // that would pass it is refused, and later small members still arrive.
  calls[1].resolve(frame(points(1500000)));
  await tick();
  expect(scheduler.state.retained).toBe(3000000);
  calls[2].resolve(frame(points(500001)));
  await tick();
  expect(scheduler.state.members[1].error).toMatch(/retained geometry limit/);
  expect(scheduler.state.retained).toBe(3000000);
  // A member with no finite derived point is explicitly unavailable.
  calls[3].resolve(frame([null, null]));
  await tick();
  expect(scheduler.state.members[2].error).toMatch(/No finite derived/);
  expect(scheduler.state.pending).toBe(false);
  // Canceling drops the queue: the request in flight is the last one.
  scheduler.generate(s, { ...f, count: 3 });
  await tick();
  expect(calls).toHaveLength(5);
  expect(scheduler.state.queued).toBe(2);
  scheduler.cancel();
  expect(scheduler.state.queued).toBe(0);
  calls[4].resolve(frame(points(2)));
  await tick();
  expect(calls).toHaveLength(5);
  expect(scheduler.state.members).toEqual([]);

  // Work: Go's estimates of every member, summed, within a family's limit,
  // before any member computes; one more is refused whole.
  for (const [each, refused] of [
    [40, false],
    [40.25, true],
  ] as const) {
    let requested = 0;
    const states: (string | undefined)[] = [];
    const gated = new PlanarFamily(
      {
        work: async (configs) => ({
          work: configs.map(() => each),
          max: 20,
          family: 160,
        }),
        compute: () => {
          requested++;
          return new Promise<any>(() => {});
        },
      },
      (state) => states.push(state.error),
    );
    gated.generate(s, { ...f, count: 4 });
    await tick();
    expect(requested).toBe(refused ? 0 : 1);
    expect(gated.state.error).toBe(refused ? familyWorkLimit : undefined);
    expect(gated.state.members).toHaveLength(refused ? 0 : 4);
  }
});

test("finite engraving survives clearing the member count before typing a new one", async ({
  page,
}) => {
  await page.goto("/");
  await choosePreset(page, { label: "A lamp's lace" });
  await settled(page);
  const count = page.getByLabel("Family members", { exact: true });
  await count.fill("");
  await expect(count).toHaveAttribute("aria-invalid", "true");
  await count.fill("8");
  await settled(page);
  await expect(page.locator("#artwork [data-family-member]")).toHaveCount(8);
  expect(
    JSON.parse((await page.locator("#artwork > desc").textContent())!).family
      .selected,
  ).toBe(4);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("finite engraving refined to its view keeps its drawing while a zoom recomputes it", async ({
  page,
}) => {
  await page.goto("/");
  await choosePreset(page, { label: "A lamp's lace" });
  await page.getByLabel("Family members", { exact: true }).fill("8");
  await page.getByText("Refine between samples", { exact: true }).click();
  await page
    .getByText("Refine to the view as you zoom", { exact: true })
    .click();
  await settled(page);
  const members = page.locator("#artwork [data-family-member]");
  await expect(members).toHaveCount(8);
  await page.evaluate(() => {
    const seen = ((window as any).seen = { busy: false, lost: false });
    const wrap = document.querySelector(".plot-wrap")!;
    new MutationObserver(() => {
      if (wrap.getAttribute("aria-busy") === "true") seen.busy = true;
      if (
        !wrap.querySelector("[data-family-member]") ||
        wrap.querySelector(".loading")
      )
        seen.lost = true;
    }).observe(wrap, { subtree: true, childList: true, attributes: true });
  });
  await page.locator("#artwork").focus();
  await page.keyboard.press("+");
  await page.keyboard.press("+");
  await expect
    .poll(() => page.evaluate(() => (window as any).seen.busy))
    .toBe(true);
  await settled(page);
  await expect(members).toHaveCount(8);
  expect(await page.evaluate(() => (window as any).seen.lost)).toBe(false);
});

test("a linked trace animation survives opening with the engraving on", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await choosePreset(page, { label: "A lamp's lace" });
  await settled(page);
  const shared = (await copiedStudy(page)).study as any;
  shared.animation.mode = "trace";
  // A fresh page, so the notebook has no frame of its own yet.
  await page.goto(
    `/#s=${deflateRawSync(Buffer.from(JSON.stringify({ v: 1, notebook: "2d", study: shared }))).toString("base64url")}`,
  );
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("");
  await settled(page);
  await expect(page.locator("#artwork [data-family-member]")).toHaveCount(16);
  // Shared again with the engraving on, the animation is unchanged.
  expect(((await copiedStudy(page)).study as any).animation.mode).toBe("trace");
  await page.getByLabel("Finite engraving", { exact: true }).uncheck();
  await settled(page);
  await expect(
    page.getByRole("combobox", { name: "Animate", exact: true }),
  ).toHaveValue("trace");
});

test("finite engraving motion membership has exact boundaries and keeps unavailable slots", async () => {
  const { familyMotionMembers } = await import("../web/family-motion");
  const members = Array.from({ length: 16 }, (_, id) => ({
    id,
    value: id,
    ...(id === 2 ? { error: "singular" } : {}),
  }));
  const ids = (mode: "reveal" | "window", width: number, progress: number) =>
    familyMotionMembers(members, { mode, width, progress }).map((m) => m.id);
  // Expectations are literal, independent of the production membership rule.
  expect(ids("reveal", 3, 0)).toEqual([0]);
  expect(ids("reveal", 3, 1 / 15 - 1e-9)).toEqual([0]);
  expect(ids("reveal", 3, 1 / 15)).toEqual([0, 1]);
  expect(ids("reveal", 3, 0.5)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  expect(ids("reveal", 3, 0.999999999)).toHaveLength(15);
  expect(ids("reveal", 3, 1)).toEqual(members.map((m) => m.id));
  expect(ids("window", 3, 0)).toEqual([0, 1, 2]);
  expect(ids("window", 3, 1 / 14 - 1e-9)).toEqual([0, 1, 2]);
  expect(ids("window", 3, 1 / 14)).toEqual([1, 2, 3]);
  expect(ids("window", 3, 0.5)).toEqual([7, 8, 9]);
  expect(ids("window", 3, 1)).toEqual([13, 14, 15]);
  expect(ids("window", 16, 1)).toEqual(members.map((m) => m.id));
  expect(ids("window", 1, 1)).toEqual([15]);
  expect(
    familyMotionMembers(members, { mode: "window", width: 3, progress: 0 })[2],
  ).toBe(members[2]);
  for (const progress of [1, 0.5, 0, 0.5, 1])
    expect(ids("window", 3, progress)).toEqual(
      progress === 0 ? [0, 1, 2] : progress === 1 ? [13, 14, 15] : [7, 8, 9],
    );
  const { sampleFamily, defaultFamilyAnimation } =
    await import("../web/family-motion");
  const { presetStudy } = await import("../web/planar-link");
  const source = presetStudy(0);
  const frame = {
    config: source.config,
    result: { base: [], derived: [], rays: [], family: [] },
  } as any;
  const prepared = {
    settings: { ...source.family, count: 16 } as any,
    members,
    setup: { ...defaultFamilyAnimation, mode: "window" as const },
    view: { cx: 0, cy: 0, span: 2, scale: 100 },
  };
  for (let i = 0; i < 1000; i++) {
    const sampled = sampleFamily(
      prepared,
      frame,
      i / 999,
      0.8,
      false,
      "source-generation",
    );
    expect(sampled.family!.members).toBe(members);
    expect(sampled.frame).toBe(frame);
    expect(sampled.owner).toBe("source-generation");
  }
  expect(members).toHaveLength(16);
  expect(members[2].error).toBe("singular");
});

test("finite engraving turnaround holds the exact endpoint for visible absolute time", async () => {
  const { familyProgressAt } = await import("../web/family-motion");
  const p = (time: number, duration = 8) =>
    familyProgressAt(time, {
      duration,
      repeat: "back-and-forth",
      pace: "steady",
    });
  expect(p(0)).toBe(0);
  expect(p(0.4375 - 1e-8)).toBeLessThan(1);
  for (const t of [0.4375, 0.45, 0.499, 0.5, 0.501, 0.55, 0.5625])
    expect(p(t)).toBe(1);
  expect(p(0.5625 + 1e-8)).toBeLessThan(1);
  expect(p(1)).toBe(0);
  expect(p(0.25)).toBeCloseTo(4 / 7, 14);
  expect(p(0.75)).toBeCloseTo(4 / 7, 14);
  // Very short animations spend at most a quarter of their time resting.
  expect(p(0.375, 0.4)).toBe(1);
  expect(p(0.625, 0.4)).toBe(1);
  expect(p(0.25, 0.4)).toBeCloseTo(2 / 3, 14);
  expect(
    familyProgressAt(0.5, { duration: 8, repeat: "once", pace: "steady" }),
  ).toBe(0.5);
  expect(
    familyProgressAt(0.4375, {
      duration: 8,
      repeat: "back-and-forth",
      pace: "ease",
    }),
  ).toBe(1);
});

async function familyAnimation(page: Page) {
  await openAnimation(page);
  await expect(page.locator("#animation-section")).toHaveCount(1);
  await page.getByLabel("Repeat", { exact: true }).selectOption("once");
}
async function pauseFamily(page: Page) {
  await expect(
    page.getByRole("button", { name: "Play animation", exact: true }),
  ).toBeEnabled();
  await page
    .getByRole("button", { name: "Play animation", exact: true })
    .click();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
}

test("finite engraving uses the normal animation panel and prepared member geometry", async ({
  page,
}) => {
  await page.addInitScript(() => {
    (window as any).motionComputes = 0;
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (data: any, options?: any) {
      if (data.action === "compute") (window as any).motionComputes++;
      post.call(this, data, options);
    };
  });
  await page.goto("/");
  await choosePreset(page, { label: "A lamp's lace" });
  await settled(page);
  const art = page.locator("#artwork"),
    members = art.locator("[data-family-member]");
  const paths = await members
    .getByTestId("derived-curve")
    .evaluateAll((ns) => ns.map((n) => n.getAttribute("d")));
  expect(paths).toHaveLength(16);
  expect(paths.every((d) => d && d.length > 100)).toBe(true);
  const requests = await page.evaluate(() => (window as any).motionComputes);
  await page
    .locator(".family-panel")
    .getByRole("button", { name: "About finite engraving", exact: true })
    .click();
  await page
    .locator(".family-panel")
    .getByRole("button", { name: "Show more", exact: true })
    .click();
  await expect(page.locator(".family-panel")).toContainText("in Animation");
  await familyAnimation(page);
  await expect(
    page.getByRole("button", { name: "Preview engraving motion", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Stop", exact: true }),
  ).toBeDisabled();
  await selectMember(page, 0);
  await page
    .getByRole("checkbox", { name: "Incident rays", exact: true })
    .check();
  await pauseFamily(page);
  const slider = page.getByRole("slider", {
    name: "Animation progress",
    exact: true,
  });
  for (const [time, ids] of [
    [0, [0]],
    [0.5, [0, 1, 2, 3, 4, 5, 6, 7]],
    [1, Array.from({ length: 16 }, (_, i) => i)],
  ] as const) {
    await slider.fill(String(time));
    await expect
      .poll(() =>
        members.evaluateAll((ns) =>
          ns.map((n) => Number(n.getAttribute("data-family-member"))),
        ),
      )
      .toEqual(ids);
    await expect(art.getByTestId("base-curve")).toHaveCount(1);
    await expect(art.locator('[data-family-member="0"] line')).toHaveCount(24);
  }
  expect(await page.evaluate(() => (window as any).motionComputes)).toBe(
    requests,
  );
  await page
    .getByRole("button", { name: "Back to study", exact: true })
    .click();
  expect(
    await members
      .getByTestId("derived-curve")
      .evaluateAll((ns) => ns.map((n) => n.getAttribute("d"))),
  ).toEqual(paths);
  await page.getByLabel("Animate", { exact: true }).selectOption("window");
  await page.getByLabel("Window members", { exact: true }).fill("3");
  await pauseFamily(page);
  await slider.fill("1");
  await expect
    .poll(() =>
      members.evaluateAll((ns) =>
        ns.map((n) => Number(n.getAttribute("data-family-member"))),
      ),
    )
    .toEqual([13, 14, 15]);
  await slider.fill("0");
  await expect
    .poll(() =>
      members.evaluateAll((ns) =>
        ns.map((n) => Number(n.getAttribute("data-family-member"))),
      ),
    )
    .toEqual([0, 1, 2]);
  await page.getByRole("button", { name: "Resume", exact: true }).click();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const at = await slider.inputValue();
  await page.waitForTimeout(100);
  await expect(slider).toHaveValue(at);
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(slider).toHaveCount(0);
  await page.getByLabel("Family members", { exact: true }).fill("2");
  await settled(page);
  await expect(page.getByLabel("Window members", { exact: true })).toHaveValue(
    "2",
  );
  await pauseFamily(page);
  await choosePreset(page, 0);
  await settled(page);
  await expect(members).toHaveCount(0);
  await openAnimation(page);
  await expect(page.getByLabel("Animate", { exact: true })).toHaveValue(
    "reveal",
  );
});

for (const narrow of [false, true])
  test(`finite engraving shared playback restores edited camera and vector capture at ${narrow ? "phone" : "desktop"} width`, async ({
    page,
  }) => {
    if (narrow) await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await choosePreset(page, { label: "A lamp's lace" });
    await settled(page);
    await page
      .getByLabel("Family presentation", { exact: true })
      .selectOption("selected");
    await selectMember(page, 7);
    const art = page.locator("#artwork");
    await art.focus();
    await page.keyboard.press("+");
    await page.keyboard.press("ArrowRight");
    await expect
      .poll(
        async () =>
          JSON.parse(
            (await page.locator(".plot-wrap").getAttribute("data-family"))!,
          ).camera,
      )
      .toEqual({ x: 20, y: 0, zoom: 1.1 });
    const scale = await art.getAttribute("data-camera-scale"),
      center = await art.getAttribute("data-camera-center");
    await familyAnimation(page);
    await page
      .getByLabel("Animation camera", { exact: true })
      .selectOption("current");
    await pauseFamily(page);
    const slider = page.getByRole("slider", {
      name: "Animation progress",
      exact: true,
    });
    await slider.fill("0.5");
    await expect(art.locator("[data-family-member]")).toHaveCount(8);
    await expect(art).toHaveAttribute("data-camera-scale", scale!);
    await expect(art).toHaveAttribute("data-camera-center", center!);
    const download = page.waitForEvent("download");
    await exportImage(page, "SVG");
    const svg = await readFile((await (await download).path())!, "utf8");
    expect(svg).not.toContain("<image");
    expect(
      [...svg.matchAll(/data-family-member="(\d+)"/g)].map((m) => Number(m[1])),
    ).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(
      JSON.parse(/<desc>(.*?)<\/desc>/s.exec(svg)![1]).family.motion.progress,
    ).toBe(0.5);
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    // Saved animation setup changes metadata but never the original geometry/camera.
    await expect(art.locator("[data-family-member]")).toHaveAttribute(
      "data-family-member",
      "7",
    );
    await expect(art).toHaveAttribute("data-camera-scale", scale!);
    await expect(art).toHaveAttribute("data-camera-center", center!);
    await expect(stepper(page).readout).toContainText(
      "Selected member 8 of 16",
    );
  });

test("finite engraving construction toggles draw only its selected member", async ({
  page,
}) => {
  await page.goto("/");
  await choosePreset(page, { label: "A lamp's lace" });
  await settled(page);
  const member = page.locator('#artwork [data-family-member="4"]');
  await page
    .getByRole("checkbox", { name: "Construction lines", exact: true })
    .check();
  await page
    .getByRole("checkbox", { name: "Incident rays", exact: true })
    .check();
  await page
    .getByRole("checkbox", { name: "Virtual extensions", exact: true })
    .check();
  await expect.poll(() => member.locator("line").count()).toBeGreaterThan(24);
  expect(
    await page
      .locator(
        '#artwork [data-family-member]:not([data-family-member="4"]) line',
      )
      .count(),
  ).toBe(0);
  const before = await member
    .locator("line")
    .evaluateAll((ns) => ns.map((n) => n.outerHTML));
  await page
    .getByRole("checkbox", { name: "Stop rays at the caustic", exact: true })
    .check();
  await expect
    .poll(() =>
      member.locator("line").evaluateAll((ns) => ns.map((n) => n.outerHTML)),
    )
    .not.toEqual(before);
  await page
    .getByRole("checkbox", { name: "Construction lines", exact: true })
    .uncheck();
  await page
    .getByRole("checkbox", { name: "Incident rays", exact: true })
    .uncheck();
  await expect(member.locator("line")).toHaveCount(0);
});

test("lamp lace opens clean with authored family playback and working construction layers", async () => {
  const { presetStudy } = await import("../web/planar-link");
  const s = presetStudy(presets.findIndex((p) => p.title === "A lamp's lace"));
  expect(s.layers).toMatchObject({
    lines: false,
    incident: false,
    virtual: false,
  });
  expect(s.family!.animation).toEqual({
    mode: "reveal",
    width: 3,
    duration: 8,
    repeat: "back-and-forth",
    pace: "steady",
    camera: "hold",
  });
});

for (const family of [false, true])
  test(`shared ${family ? "family" : "ordinary"} playback keeps its timeline inside the scrolled desktop sidebar`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 700 });
    await page.goto("/");
    if (family) await choosePreset(page, { label: "A lamp's lace" });
    await settled(page);
    await openAnimation(page);
    await page.locator("aside").evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    const art = await page.locator("#artwork").boundingBox();
    await page
      .getByRole("button", { name: "Play animation", exact: true })
      .click();
    const slider = page.getByRole("slider", {
      name: "Animation progress",
      exact: true,
    });
    await expect(slider).toBeVisible();
    await expect
      .poll(async () => {
        const bounds = await slider.boundingBox(),
          aside = await page.locator("aside").boundingBox();
        return (
          !!bounds &&
          !!aside &&
          bounds.y >= aside.y &&
          bounds.y + bounds.height <= aside.y + aside.height
        );
      })
      .toBe(true);
    expect(await page.locator("#artwork").boundingBox()).toEqual(art);
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    const buttons = await page
      .locator("#playback button")
      .evaluateAll((ns) => ns.map((n) => n.getBoundingClientRect().height));
    expect(Math.max(...buttons)).toBeLessThanOrEqual(50);
  });

for (const [mode, repeat, allConstruction] of [
  ["reveal", "once", false],
  ["window", "once", false],
  ["reveal", "back-and-forth", false],
  ["window", "once", true],
] as const)
  test(`finite engraving ${mode} ${repeat}${allConstruction ? " all-construction" : ""} movie decodes with exact timing and held-current endpoint geometry`, async ({
    page,
  }) => {
    // Full-page reference rasters and a decoded movie: 27–41 s per variant
    // on CI runners, and back-and-forth's third reference exceeded 60 s.
    test.slow();
    await page.addInitScript(() => {
      (window as any).exportSVGs = [];
      const create = URL.createObjectURL;
      URL.createObjectURL = function (blob: Blob | MediaSource) {
        if (
          (window as any).recordExportSVG &&
          blob instanceof Blob &&
          blob.type === "image/svg+xml"
        )
          void blob
            .text()
            .then((text) => (window as any).exportSVGs.push(text));
        return create.call(this, blob);
      };
    });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/");
    await choosePreset(page, { label: "A lamp's lace" });
    await settled(page);
    await page
      .getByRole("button", { name: "Color scheme", exact: true })
      .click();
    await page.getByText("Cobalt & rose", { exact: true }).click();
    const art = page.locator("#artwork");
    await art.focus();
    await page.keyboard.press("+");
    await page.keyboard.press("ArrowRight");
    await expect
      .poll(
        async () =>
          JSON.parse(
            (await page.locator(".plot-wrap").getAttribute("data-family"))!,
          ).camera,
      )
      .toEqual({ x: 20, y: 0, zoom: 1.1 });
    if (allConstruction) {
      await page.getByLabel("Family members", { exact: true }).fill("4");
      await page
        .getByRole("spinbutton", { name: "Construction lines", exact: true })
        .fill("4");
      await settled(page);
      await page
        .getByRole("checkbox", {
          name: "Construction lines for all members",
          exact: true,
        })
        .check();
      await page
        .getByRole("checkbox", { name: "Construction lines", exact: true })
        .check();
      await page
        .getByRole("checkbox", { name: "Incident rays", exact: true })
        .check();
    }
    await familyAnimation(page);
    await page.getByLabel("Animate", { exact: true }).selectOption(mode);
    if (allConstruction)
      await page.getByLabel("Window members", { exact: true }).fill("2");
    if (repeat === "back-and-forth") {
      await page.getByLabel("Repeat", { exact: true }).selectOption(repeat);
      await page.getByLabel("Duration (seconds)", { exact: true }).fill("0.4");
    }
    await page
      .getByLabel("Animation camera", { exact: true })
      .selectOption("current");
    await openExportSettings(page);
    await page.getByLabel("Export resolution", { exact: true }).fill("1");
    await page.getByLabel("Export quality", { exact: true }).fill("80");
    await page
      .getByLabel("Export frame rate", { exact: true })
      .selectOption("15");
    await pauseFamily(page);
    const slider = page.getByRole("slider", {
      name: "Animation progress",
      exact: true,
    });
    const refs = [];
    const liveSVGs: string[] = [];
    for (const time of repeat === "once" ? [0, 1] : [0, 0.5, 0.833]) {
      await slider.fill(String(time));
      await expect(art).toHaveAttribute("data-animation-time", String(time));
      if (repeat === "back-and-forth")
        await expect(art.locator("[data-family-member]")).toHaveCount(
          time === 0 ? 1 : time === 0.5 ? 16 : 7,
        );
      liveSVGs.push(
        await art.evaluate((svg) => new XMLSerializer().serializeToString(svg)),
      );
      refs.push(
        await art.evaluate(async (svg) => {
          const copy = svg.cloneNode(true) as SVGSVGElement;
          const url = URL.createObjectURL(
            new Blob([new XMLSerializer().serializeToString(copy)], {
              type: "image/svg+xml",
            }),
          );
          try {
            const image = new Image();
            image.src = url;
            await image.decode();
            const canvas = document.createElement("canvas");
            canvas.width = 1000;
            canvas.height = 760;
            const ctx = canvas.getContext("2d")!;
            ctx.drawImage(image, 0, 0, 1000, 760);
            return Array.from(ctx.getImageData(0, 0, 1000, 760).data);
          } finally {
            URL.revokeObjectURL(url);
          }
        }),
      );
    }
    await page
      .getByRole("button", {
        name: repeat === "once" ? "Back to study" : "Stop",
        exact: true,
      })
      .click();
    await page.getByLabel("Duration (seconds)", { exact: true }).fill("0.4");
    await page.evaluate(() => {
      (window as any).recordExportSVG = true;
    });
    const download = page.waitForEvent("download");
    await page
      .getByRole("button", { name: "Export MP4 video", exact: false })
      .click();
    const saved = await download,
      path = (await saved.path())!;
    expect(saved.suggestedFilename()).toContain(`family-${mode}`);
    const exportedSVGs = await page.evaluate(
      () => (window as any).exportSVGs as string[],
    );
    expect(exportedSVGs).toHaveLength(6);
    const indices = repeat === "once" ? [0, 5] : [0, 3, 5];
    const comparison = await page.evaluate(
      ({ exportedSVGs, liveSVGs, indices }) => {
        const lines = (text: string) =>
          [
            ...new DOMParser()
              .parseFromString(text, "image/svg+xml")
              .querySelectorAll("line"),
          ].map((n) =>
            ["x1", "y1", "x2", "y2", "stroke", "opacity"].map((a) =>
              n.getAttribute(a),
            ),
          );
        return indices.map((index, k) => {
          const actual = lines(exportedSVGs[index]),
            expected = lines(liveSVGs[k]);
          const mismatch = actual.findIndex(
            (line, j) => JSON.stringify(line) !== JSON.stringify(expected[j]),
          );
          return {
            index,
            actual: actual.length,
            expected: expected.length,
            mismatch,
            got: actual[mismatch],
            want: expected[mismatch],
          };
        });
      },
      { exportedSVGs, liveSVGs, indices },
    );
    for (const frame of comparison) {
      expect(frame.actual).toBe(frame.expected);
      expect(frame.mismatch).toBe(-1);
      if (allConstruction) expect(frame.actual).toBe(16);
    }
    const probed = videoProbe(path);
    expect(probed).not.toBeNull();
    expect(probed!.frames).toBe(6);
    expect(probed!.durations.reduce((a, b) => a + b, 0)).toBe(400);
    expect([probed!.width, probed!.height]).toEqual([1000, 760]);
    for (const [i, reference] of (repeat === "once"
      ? [
          [0, refs[0]],
          [5, refs[1]],
        ]
      : [
          [0, refs[0]],
          [3, refs[1]],
          [5, refs[2]],
        ]) as [number, number[]][]) {
      const diff = frameDifference(path, 1000, 760, i, reference);
      expect(diff).not.toBeNull();
      expect(diff!.meanDifference).toBeLessThan(2);
      expect(diff!.unmatchedInk).toBeLessThan(0.08);
    }
    const decoded = await decodeVideo(page, await readFile(path));
    expect(decoded.duration).toBeCloseTo(0.4, 3);
    expect(decoded.first.hash).not.toBe(decoded.last.hash);
    await expect(page.locator("#artwork [data-family-member]")).toHaveCount(
      allConstruction ? 4 : 16,
    );
  });

test("finite engraving edits and cancellation discard obsolete shared movie and playback sessions", async ({
  page,
}) => {
  const downloads: string[] = [];
  page.on("download", (d) => downloads.push(d.suggestedFilename()));
  await page.goto("/");
  await choosePreset(page, { label: "A lamp's lace" });
  await settled(page);
  await familyAnimation(page);
  await openExportSettings(page);
  await page.getByLabel("Export resolution", { exact: true }).fill("0.5");
  await page.getByLabel("Duration (seconds)", { exact: true }).fill("10");
  const save = page.getByRole("button", {
    name: "Export MP4 video",
    exact: false,
  });
  await save.click();
  await page
    .getByRole("button", { name: "Cancel export", exact: true })
    .click();
  await expect(save).toBeEnabled();
  await save.click();
  await expect(
    page.getByRole("button", { name: "Cancel export", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("checkbox", {
      name: "Construction lines for all members",
      exact: true,
    })
    .check();
  await expect(save).toBeEnabled();
  await save.click();
  await expect(
    page.getByRole("button", { name: "Cancel export", exact: true }),
  ).toBeVisible();
  await page.getByLabel("Family members", { exact: true }).fill("8");
  await settled(page);
  await expect(save).toBeEnabled();
  await expect(page.locator("#artwork [data-family-member]")).toHaveCount(8);
  await expect(
    page.getByRole("button", { name: "Play animation", exact: true }),
  ).toBeEnabled();
  await page
    .getByRole("button", { name: "Play animation", exact: true })
    .click();
  await page.getByLabel("Family from", { exact: true }).fill("pi");
  await page.getByLabel("Family to", { exact: true }).focus();
  await settled(page);
  await expect(
    page.getByRole("slider", { name: "Animation progress", exact: true }),
  ).toHaveCount(0);
  await page.waitForTimeout(100);
  await expect(page.locator("#artwork")).not.toHaveAttribute(
    "data-animation-time",
  );
  await pauseFamily(page);
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await page.waitForTimeout(150);
  expect(downloads).toEqual([]);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("finite engraving all-member construction applies to visible slots and retires stale sessions without resampling", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(() => {
    (window as any).familyComputes = 0;
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (data: any, options?: any) {
      if (data.action === "compute") (window as any).familyComputes++;
      post.call(this, data, options);
    };
  });
  await page.goto("/");
  await choosePreset(page, { label: "A lamp's lace" });
  await settled(page);
  const scope = page.getByRole("checkbox", {
    name: "Construction lines for all members",
    exact: true,
  });
  await expect(scope).toBeVisible();
  await expect(scope).not.toBeChecked();
  const requests = await page.evaluate(() => (window as any).familyComputes);
  const members = page.locator("#artwork [data-family-member]");
  const ink = () =>
    members.evaluateAll((ns) =>
      ns.map((n) => ({
        id: Number(n.getAttribute("data-family-member")),
        lines: n.querySelectorAll("line").length,
      })),
    );
  await page
    .getByRole("checkbox", { name: "Incident rays", exact: true })
    .check();
  await expect
    .poll(ink)
    .toEqual(
      Array.from({ length: 16 }, (_, id) => ({ id, lines: id === 4 ? 24 : 0 })),
    );
  await scope.check();
  await expect
    .poll(ink)
    .toEqual(Array.from({ length: 16 }, (_, id) => ({ id, lines: 24 })));
  // All-member scope does not turn on outgoing/virtual layers implicitly.
  await expect(
    page.getByRole("checkbox", { name: "Construction lines", exact: true }),
  ).not.toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: "Virtual extensions", exact: true }),
  ).not.toBeChecked();
  expect(((await copiedStudy(page)).study as any).family.allConstruction).toBe(
    true,
  );
  await familyAnimation(page);
  await page.getByLabel("Animate", { exact: true }).selectOption("window");
  await page.getByLabel("Window members", { exact: true }).fill("3");
  await pauseFamily(page);
  const slider = page.getByRole("slider", {
    name: "Animation progress",
    exact: true,
  });
  await slider.fill("1");
  await expect.poll(ink).toEqual([
    { id: 13, lines: 24 },
    { id: 14, lines: 24 },
    { id: 15, lines: 24 },
  ]);
  const download = page.waitForEvent("download");
  await exportImage(page, "SVG");
  const svg = await readFile((await (await download).path())!, "utf8");
  expect(
    JSON.parse(/<desc>(.*?)<\/desc>/s.exec(svg)![1]).family.allConstruction,
  ).toBe(true);
  expect(
    [...svg.matchAll(/data-family-member="(\d+)"/g)].map((m) => +m[1]),
  ).toEqual([13, 14, 15]);
  expect((svg.match(/<line /g) ?? []).length).toBe(72);
  await scope.uncheck();
  await expect(slider).toHaveCount(0);
  await expect
    .poll(ink)
    .toEqual(
      Array.from({ length: 16 }, (_, id) => ({ id, lines: id === 4 ? 24 : 0 })),
    );
  await pauseFamily(page);
  await slider.fill("1");
  await expect.poll(ink).toEqual([
    { id: 13, lines: 0 },
    { id: 14, lines: 0 },
    { id: 15, lines: 0 },
  ]);
  expect(await page.evaluate(() => (window as any).familyComputes)).toBe(
    requests,
  );
});

test("finite engraving all-member construction also applies to pedal constructions", async ({
  page,
}) => {
  await page.goto("/");
  await choosePreset(page, { label: "Ellipse & its pedal" });
  await settled(page);
  await page.getByLabel("Finite engraving", { exact: true }).check();
  await page.getByLabel("Family members", { exact: true }).fill("3");
  await settled(page);
  const members = page.locator("#artwork [data-family-member]");
  await expect(members).toHaveCount(3);
  const counts = () =>
    members.evaluateAll((ns) =>
      ns.map((n) => n.querySelectorAll("line").length),
    );
  await expect
    .poll(async () => (await counts()).map((n) => n > 0))
    .toEqual([true, false, false]);
  await page
    .getByRole("checkbox", {
      name: "Construction lines for all members",
      exact: true,
    })
    .check();
  await expect
    .poll(async () => (await counts()).map((n) => n > 0))
    .toEqual([true, true, true]);
});
