import { test, expect, type Page } from "@playwright/test";
import { deflateRawSync } from "node:zlib";
import { presetStudy, planarStudy } from "../web/planar-link";
import { presetStudy as spatialPresetStudy } from "../web/spatial/link";
import {
  spatialFamilyBudget,
  spatialFamilyDefaults,
} from "../web/spatial/family";
import {
  familyBudget,
  familyDefaults,
  familyTargets,
  familyValues,
} from "../web/planar-family";
import { observeAtlasWorkers, settled, copiedStudy } from "./gallery-helpers";
import { openAnimation, choosePreset, chooseColorScheme } from "./helpers";
import {
  countComputeRequests,
  expectEnd,
  recordDisabledChanges,
  stepper,
} from "./member-stepper";

const source = (format: "roulette" | "lissajous" | "implicit") => {
  const s = presetStudy(0);
  s.config.curve.format = format;
  s.config.samples = 300;
  s.config.lines = 12;
  s.config.curve.implicit.family.enabled = false;
  s.config.curve.implicit.cells = 48;
  return s;
};
const link = (study: unknown) =>
  `/#s=${deflateRawSync(JSON.stringify({ v: 1, notebook: "2d", study })).toString("base64url")}`;
async function load(page: Page, study: unknown) {
  await page.goto(link(study));
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("");
  await settled(page);
}

test("generator engraving admission has active continuous targets and separate contour ceilings", () => {
  const r = source("roulette");
  expect(familyTargets(r.config).map((t) => t.target)).toEqual([
    "rollArm",
    "rollPhase",
    "rollRadius",
    "rollFixed",
  ]);
  r.config.curve.roulette.roll = "line";
  expect(familyTargets(r.config).map((t) => t.target)).not.toContain(
    "rollFixed",
  );
  r.config.curve.roulette.arm = 0;
  expect(familyTargets(r.config).map((t) => t.target)).not.toContain(
    "rollPhase",
  );
  const l = source("lissajous");
  expect(familyTargets(l.config).map((t) => t.target)).toEqual([
    "lissajousA",
    "lissajousB",
    "lissajousPhase",
  ]);
  l.config.curve.lissajous.amplitudeX = 0;
  expect(familyTargets(l.config).map((t) => t.target)).not.toContain(
    "lissajousPhase",
  );
  l.config.curve.lissajous.frequencyY = 0;
  expect(familyTargets(l.config).map((t) => t.target)).not.toContain(
    "lissajousB",
  );
  l.config.curve.lissajous.frequencyX = 0;
  l.config.curve.lissajous.phase = 0;
  expect(familyTargets(l.config).map((t) => t.target)).not.toContain(
    "lissajousA",
  );
  const s = source("implicit");
  expect(familyTargets(s.config).map((t) => t.target)).toEqual([
    "contourLevel",
  ]);
  const f = { ...familyDefaults(s.config), enabled: true };
  expect(f.count).toBe(8);
  const budget = familyBudget(s.config, f);
  expect(budget).toMatchObject({
    grid: 8 * 49 ** 2,
    points: 8 * 131072,
    error: undefined,
  });
  expect(
    familyBudget(
      { ...s.config, samples: 32768, adaptive: true, adaptiveFrame: true },
      f,
    ),
  ).toEqual(budget);
  // The per-member contour ceiling admits exactly eight members; more is a
  // members error, not an aggregate refusal that fewer cells could fix.
  expect(familyBudget(s.config, { ...f, count: 9 })).toMatchObject({
    field: "Family members",
    error: "Family members must be a whole number from 2 to 8 for contours.",
  });
  expect(
    familyBudget(r.config, { ...familyDefaults(r.config), count: 9 }).error,
  ).toBeUndefined();
  s.config.curve.implicit.cells = 1024;
  expect(familyBudget(s.config, { ...f, count: 2 }).error).toMatch(/limit/);
  s.config.curve.implicit.family.enabled = true;
  expect(familyTargets(s.config)).toEqual([]);
  expect(
    familyTargets({
      ...r.config,
      kind: "offset",
      stack: { ...r.config.stack, enabled: true },
    }),
  ).toEqual([]);
  for (const format of ["field", "pursuit", "attractor"] as const)
    expect(
      familyTargets({ ...r.config, curve: { ...r.config.curve, format } }),
    ).toEqual([]);
});

const cases = [
  ["roulette", "rollArm", "arm"],
  ["roulette", "rollPhase", "phase"],
  ["roulette", "rollRadius", "radius"],
  ["roulette", "rollFixed", "fixedRadius"],
  ["lissajous", "lissajousA", "amplitudeX"],
  ["lissajous", "lissajousB", "amplitudeY"],
  ["lissajous", "lissajousPhase", "phase"],
  ["implicit", "contourLevel", "level"],
] as const;
for (const [format, target, field] of cases)
  test(`engraving ${target} matches independently assigned ordinary WASM requests`, async ({
    page,
  }, info) => {
    const s = source(format);
    if (target === "rollFixed") s.config.curve.roulette.radius = 0.1;
    s.family = {
      ...familyDefaults(s.config, target),
      enabled: true,
      count: 3,
      from: 0.25,
      to: 0.75,
      selected: 1,
    };
    // The schema must admit the target before a link can reach computation.
    expect(planarStudy(s).family).toEqual(s.family);
    await observeAtlasWorkers(page);
    await load(page, s);
    await expect(page.locator("#artwork [data-family-member]")).toHaveCount(3);
    const checks = await page.evaluate(
      async ({ s, format, field }) => {
        const log = (window as any).atlasWorkers.find(
          (l: any) => l.requests.length === 3,
        );
        const worker = new Worker(log.url);
        const out = [];
        for (let i = 0; i < 3; i++) {
          const config = structuredClone(s.config);
          (config.curve[format] as any)[field] = [0.25, 0.5, 0.75][i];
          const reply: any = await new Promise((resolve) => {
            worker.onmessage = (e) =>
              resolve((window as any).restoreLifted(e.data));
            worker.postMessage({
              ...log.requests[i].data,
              config,
              id: 100 + i,
            });
          });
          out.push({
            same:
              JSON.stringify(reply.result) ===
              JSON.stringify(log.replies[i].data.result),
            config: reply.config,
            actualConfig: log.replies[i].data.config,
            contours: reply.result.contours?.curve.contours.map((c: any) => ({
              closed: c.closed,
              n: c.points.length,
            })),
            normals: reply.result.contours?.normals.length,
            finite: reply.result.derived.filter(Boolean).length,
            took: log.replies[i].took,
          });
        }
        worker.terminate();
        return { out, maximum: log.maximum };
      },
      { s, format, field },
    );
    expect(checks.maximum).toBe(1);
    for (const c of checks.out) {
      expect(c.same).toBe(true);
      expect(c.actualConfig).toEqual(c.config);
    }
    if (format === "implicit") {
      for (const c of checks.out) {
        expect(c.contours).toHaveLength(2);
        expect(c.contours!.every((p: any) => p.closed && p.n > 20)).toBe(true);
        expect(c.normals).toBeGreaterThan(8);
      }
      await expect(
        page.locator("#artwork [data-testid=contour-path]"),
      ).toHaveCount(6);
      await page
        .getByLabel("Family presentation", { exact: true })
        .selectOption("selected");
      await expect(
        page.locator("#artwork [data-testid=contour-path]"),
      ).toHaveCount(2);
    } else expect(checks.out.every((c) => c.finite > 200)).toBe(true);
    await info.attach("worker-observations", {
      body: JSON.stringify(checks),
      contentType: "application/json",
    });
  });

test("contour engraving retains empty slots, source drafts, links and frozen reveal/window membership", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const s = source("implicit");
  s.config.curve.implicit.f = "x^2+y^2";
  s.family = {
    ...familyDefaults(s.config),
    enabled: true,
    count: 3,
    from: -1,
    to: 1,
    selected: 2,
  };
  await observeAtlasWorkers(page);
  await load(page, s);
  await expect(page.locator("#artwork [data-family-member]")).toHaveAttribute(
    "data-family-member",
    "2",
  );
  const meta = JSON.parse(
    (await page.locator("#artwork > desc").textContent())!,
  );
  expect(meta.family.partial).toBe(true);
  expect(
    meta.family.members.map((m: any) => [m.id, m.value, !!m.error]),
  ).toEqual([
    [0, -1, true],
    [1, 0, true],
    [2, 1, false],
  ]);
  const copied = await copiedStudy(page);
  expect(copied.study.family.target).toBe("contourLevel");
  await openAnimation(page);
  await page
    .getByRole("button", { name: "Play animation", exact: true })
    .click();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await page
    .getByRole("slider", { name: "Animation progress", exact: true })
    .fill("1");
  await expect(page.locator("#artwork [data-family-member]")).toHaveCount(1);
  const calls = await page.evaluate(() =>
    (window as any).atlasWorkers.reduce(
      (n: number, l: any) => n + l.requests.length,
      0,
    ),
  );
  await page
    .getByRole("slider", { name: "Animation progress", exact: true })
    .fill("0");
  await expect(page.locator("#artwork [data-family-member]")).toHaveCount(0);
  await expect(page.locator("#artwork [data-testid=contour-path]")).toHaveCount(
    0,
  );
  expect(
    await page.evaluate(() =>
      (window as any).atlasWorkers.reduce(
        (n: number, l: any) => n + l.requests.length,
        0,
      ),
    ),
  ).toBe(calls);
});

for (const title of ["A roulette's woven petals", "Contours around two foci"])
  test(`authored engraving ${title} opens and plays its own motion`, async ({
    page,
  }) => {
    const { presets } = await import("../web/presets");
    const index = presets.findIndex((p) => p.title === title);
    expect(index).toBeGreaterThanOrEqual(0);
    const s = presetStudy(index);
    if (s.config.curve.format === "roulette")
      expect(s.config.kind).toBe("pedal");
    if (s.config.curve.format === "roulette")
      expect(s.config.samples).toBe(9600);
    await observeAtlasWorkers(page);
    await load(page, s);
    await expect(page.locator("#artwork [data-family-member]")).toHaveCount(
      s.family!.count,
    );
    await expect(page.getByText("Tracing…", { exact: true })).toHaveCount(0);
    await expect(
      page.getByText("Checking whether the trace closes…", { exact: true }),
    ).toHaveCount(0);
    if (s.config.curve.format === "implicit") {
      expect(s.config.curve.a).toBe(1.25);
      expect(s.family!.animation).toMatchObject({
        mode: "window",
        width: 4,
        duration: 3,
        pace: "ease",
        repeat: "back-and-forth",
      });
      await page.getByText("Members and limits", { exact: true }).click();
      await expect(page.locator(".family-panel details")).toContainText(
        "1,048,576",
      );
    }
    await openAnimation(page);
    await page
      .getByRole("button", { name: "Play animation", exact: true })
      .click();
    await expect(page.locator("#artwork")).toHaveAttribute(
      "data-animation-time",
      /0\./,
    );
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(page.locator("#artwork [data-family-member]")).toHaveCount(
      s.family!.count,
    );
  });

for (const [width, height] of [
  [1440, 700],
  [390, 844],
  [844, 390],
])
  test(`contour engraving controls, refusals and return stay reachable at ${width} × ${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const s = source("implicit");
    s.family = {
      ...familyDefaults(s.config),
      enabled: true,
      count: 3,
      from: 0.25,
      to: 0.75,
      selected: 1,
    };
    await load(page, s);
    const from = page.getByLabel("Family from", { exact: true });
    await from.fill("pi/10");
    await from.press("Tab");
    await settled(page);
    await expect(from).toHaveValue("pi/10");
    await page
      .getByLabel("Family presentation", { exact: true })
      .selectOption("selected");
    await page
      .getByRole("checkbox", { name: "Construction lines", exact: true })
      .check();
    await expect(
      page.locator(
        "#artwork [data-family-member='1'] [data-testid=contour-normal]",
      ),
    ).not.toHaveCount(0);
    await page
      .getByRole("checkbox", { name: "Family of levels", exact: true })
      .check();
    await expect(page.locator(".family-panel")).toContainText(
      "uses no parameter an engraving can vary",
    );
    await expect(
      page.getByLabel("Family parameter", { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Export image", exact: true }),
    ).toBeDisabled();
    await page
      .getByRole("checkbox", { name: "Family of levels", exact: true })
      .uncheck();
    await settled(page);
    const members = page.getByLabel("Family members", { exact: true });
    await expect(members).toHaveAttribute("max", "8");
    await members.fill("9");
    // Fewer cells cannot admit a ninth contour, so the count itself is named.
    await expect(members).toHaveAttribute("aria-invalid", "true");
    await expect(page.locator(".family-panel")).toContainText(
      "from 2 to 8 for contours",
    );
    await expect(page.locator(".family-panel")).not.toContainText(
      "Reduce members, grid cells or normals",
    );
    await members.fill("3");
    await settled(page);
    await expect(members).not.toHaveAttribute("aria-invalid", "true");
    const cells = page.getByLabel("Grid cells", { exact: true });
    await cells.fill("1024");
    await expect(page.locator(".family-panel")).toContainText(
      "Reduce members, grid cells or normals",
    );
    await cells.fill("48");
    await settled(page);
    await page.getByLabel("Level c", { exact: true }).fill("sqrt(2)");
    await page.getByLabel("Level c", { exact: true }).press("Tab");
    await settled(page);
    await page
      .getByRole("checkbox", { name: "Finite engraving", exact: true })
      .uncheck();
    await settled(page);
    await expect(page.getByLabel("Level c", { exact: true })).toHaveValue(
      "sqrt(2)",
    );
    await page
      .getByRole("checkbox", { name: "Finite engraving", exact: true })
      .check();
    await settled(page);
    await expect(from).toHaveValue("pi/10");
    // A source parameter that is dormant in the engraving remains intact.
    await expect(
      page.getByLabel("Family members", { exact: true }),
    ).toHaveValue("3");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  });

for (const format of ["roulette", "implicit"] as const)
  test(`engraving ${format} frozen motion exports independently decoded endpoints`, async ({
    page,
  }) => {
    test.slow();
    const { presets } = await import("../web/presets");
    const { openExportSettings } = await import("./helpers");
    const { readFile } = await import("node:fs/promises");
    const { probe, frameDifference, decodeVideo } = await import("./video");
    const s = presetStudy(
      presets.findIndex(
        (p) =>
          p.title ===
          (format === "roulette"
            ? "A roulette's woven petals"
            : "Contours around two foci"),
      ),
    );
    await page.addInitScript(() => {
      Object.assign(window, { movieSVGs: [], recordMovie: false });
      const create = URL.createObjectURL;
      URL.createObjectURL = function (blob: Blob | MediaSource) {
        if (
          (window as any).recordMovie &&
          blob instanceof Blob &&
          blob.type === "image/svg+xml"
        )
          void blob.text().then((text) => (window as any).movieSVGs.push(text));
        return create.call(this, blob);
      };
    });
    s.family!.animation = {
      ...s.family!.animation!,
      duration: 0.4,
      repeat: "once",
    };
    await load(page, s);
    await openExportSettings(page);
    await page.getByLabel("Export resolution", { exact: true }).fill("1");
    await page.getByLabel("Export quality", { exact: true }).fill("80");
    await page
      .getByLabel("Export frame rate", { exact: true })
      .selectOption("15");
    await page
      .getByRole("button", { name: "Play animation", exact: true })
      .click();
    // Start with a longer motion for reliable pause, then export the short setup.
    await expect(
      page.getByRole("button", { name: "Back to study", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Back to study", exact: true })
      .click();
    await page.getByLabel("Duration (seconds)", { exact: true }).fill("8");
    await page
      .getByRole("button", { name: "Play animation", exact: true })
      .click();
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    const refs = [];
    const vectors: string[] = [];
    for (const time of [0, 1]) {
      await page
        .getByRole("slider", { name: "Animation progress", exact: true })
        .fill(String(time));
      await expect(page.locator("#artwork")).toHaveAttribute(
        "data-animation-time",
        String(time),
      );
      vectors.push(
        await page
          .locator("#artwork")
          .evaluate((svg) => new XMLSerializer().serializeToString(svg)),
      );
      refs.push(
        await page.locator("#artwork").evaluate(async (svg) => {
          const url = URL.createObjectURL(
            new Blob([new XMLSerializer().serializeToString(svg)], {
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
      .getByRole("button", { name: "Back to study", exact: true })
      .click();
    await page.getByLabel("Duration (seconds)", { exact: true }).fill("0.4");
    await page.evaluate(() => {
      (window as any).recordMovie = true;
    });
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: /Export MP4 video/ }).click();
    const file = await download,
      path = (await file.path())!;
    const exact = await page.evaluate(
      ({ vectors }) => {
        const signature = (text: string) => {
          const svg = new DOMParser().parseFromString(text, "image/svg+xml");
          return {
            paths: [...svg.querySelectorAll("path")].map((p) => [
              p.getAttribute("d"),
              p.getAttribute("stroke"),
            ]),
            scale: svg.documentElement.getAttribute("data-camera-scale"),
            center: svg.documentElement.getAttribute("data-camera-center"),
          };
        };
        const frames = (window as any).movieSVGs;
        return [0, 5].map((i, k) => ({
          got: signature(frames[i]),
          want: signature(vectors[k]),
        }));
      },
      { vectors },
    );
    for (const frame of exact) expect(frame.got).toEqual(frame.want);
    const decoded = probe(path);
    expect(decoded).not.toBeNull();
    expect(decoded!.frames).toBe(6);
    expect(decoded!.durations.reduce((a, b) => a + b, 0)).toBe(400);
    for (const [i, reference] of [
      [0, refs[0]],
      [5, refs[1]],
    ] as const) {
      const diff = frameDifference(path, 1000, 760, i, reference);
      expect(diff).not.toBeNull();
      // Exact vectors/camera above establish endpoint identity; this permits
      // MP4's lossy color quantization on the dense weave (observed 2.68/255).
      expect(diff!.meanDifference).toBeLessThan(4);
      expect(diff!.unmatchedInk).toBeLessThan(0.08);
    }
    const video = await decodeVideo(page, await readFile(path));
    expect(video.duration).toBeCloseTo(0.4, 3);
    expect(video.first.hash).not.toBe(video.last.hash);
  });

test("contour reversal preserves every component and discontinuity without cross-gap joins", async ({
  page,
}) => {
  const s = source("implicit");
  s.config.curve.implicit.f = "1/(x-.0501)-y";
  s.family = {
    ...familyDefaults(s.config),
    enabled: true,
    count: 3,
    from: -0.3,
    to: 0.3,
  };
  await observeAtlasWorkers(page);
  await load(page, s);
  const result = () =>
    page.evaluate(() => {
      const logs = (window as any).atlasWorkers;
      return logs
        .filter((l: any) => l.requests.length >= 3)
        .at(-1)
        ?.replies.slice(-3)
        .map((r: any) => r.data.result.contours);
    });
  // A fragment-only load can settle on the previous study before the new
  // family starts, so wait for the replies of the requested levels.
  const levels = async (expected: number[]) => {
    await expect
      .poll(async () => ((await result()) ?? []).map((r: any) => r.curve.level))
      .toEqual(expected);
    return result();
  };
  const forward = await levels([-0.3, 0, 0.3]);
  for (const r of forward) {
    expect(r.curve.contours).toHaveLength(2);
    expect(r.discontinuities.length).toBeGreaterThan(0);
    for (const c of r.curve.contours) {
      expect(c.closed).toBe(false);
      expect(c.points.length).toBeGreaterThan(10);
      expect(
        c.points.every(
          (p: any) => (p.x - 0.0501) * (c.points[0].x - 0.0501) > 0,
        ),
      ).toBe(true);
      expect(
        c.points.every(
          (p: any) => Math.abs(1 / (p.x - 0.0501) - p.y - r.curve.level) < 1e-6,
        ),
      ).toBe(true);
    }
  }
  await load(page, { ...s, family: { ...s.family, from: 0.3, to: -0.3 } });
  expect(await levels([0.3, 0, -0.3])).toEqual(forward.reverse());
});

for (const theme of ["light", "dark"] as const)
  test(`new engraving artwork and transport observations in ${theme}`, async ({
    page,
  }, info) => {
    const { presets } = await import("../web/presets");
    await page.emulateMedia({ colorScheme: theme });
    await observeAtlasWorkers(page);
    await page.goto("/");
    await chooseColorScheme(page, "cobalt");
    for (const title of [
      "A roulette's woven petals",
      "Contours around two foci",
    ]) {
      const s = presetStudy(presets.findIndex((p) => p.title === title));
      await choosePreset(page, { label: title });
      await settled(page);
      await expect(page.locator("#artwork [data-family-member]")).toHaveCount(
        s.family!.count,
      );
      await expect(page.locator("#artwork text")).toHaveCount(0);
      const observation = await page.evaluate((members) => {
        const l = (window as any).atlasWorkers
          .filter((l: any) => l.requests.length > 1)
          .at(-1);
        const replies = l.replies.slice(-members);
        const requests = l.requests.slice(-members);
        const results = replies.map((r: any) => r.data.result);
        const count = (v: any): number =>
          typeof v === "number"
            ? 1
            : v && typeof v === "object"
              ? Object.values(v).reduce<number>((a, v) => a + count(v), 0)
              : 0;
        return {
          members: results.length,
          maximum: l.maximum,
          wallMilliseconds:
            replies.at(-1).took + requests.at(-1).started - requests[0].started,
          memberMilliseconds: replies.map((r: any) => r.took),
          retainedNumbers: results.reduce(
            (a: number, v: any) => a + count(v),
            0,
          ),
          maxDerivedRadius: results.reduce(
            (largest: number, r: any) =>
              r.derived.reduce(
                (largest: number, p: any) =>
                  p ? Math.max(largest, Math.hypot(p.x, p.y)) : largest,
                largest,
              ),
            0,
          ),
        };
      }, s.family!.count);
      expect(observation.members).toBe(s.family!.count);
      expect(observation.maximum).toBe(1);
      expect(observation.retainedNumbers).toBeLessThan(4000000);
      if (s.config.curve.format === "roulette")
        expect(observation.maxDerivedRadius).toBeLessThan(4);
      const { writeFile } = await import("node:fs/promises");
      await writeFile(
        `/tmp/372-${s.config.curve.format}-${theme}-metrics.json`,
        JSON.stringify(observation, null, 2),
      );
      await info.attach(`${s.config.curve.format}-transport`, {
        body: JSON.stringify(observation),
        contentType: "application/json",
      });
      await page.screenshot({
        path: `/tmp/372-${s.config.curve.format}-${theme}.png`,
      });
    }
  });

test("generator target defaults stay valid beside edited radii and nonnegative distances", () => {
  const s = source("roulette");
  s.config.curve.roulette = {
    roll: "inside",
    fixedRadius: 0.21,
    radius: 0.2,
    arm: 0.01,
    phase: 0,
  };
  const radius = familyDefaults(s.config, "rollRadius");
  expect(radius.from).toBeGreaterThan(0);
  expect(radius.to).toBeLessThan(0.21);
  const fixed = familyDefaults(s.config, "rollFixed");
  expect(fixed.from).toBeGreaterThan(0.2);
  expect(fixed.to).toBeGreaterThanOrEqual(0.21);
  const arm = familyDefaults(s.config, "rollArm");
  expect(arm.from).toBeGreaterThanOrEqual(0);
});

test("planar engraving member labels are short readouts that stay distinct", async ({
  page,
}) => {
  const panel = page.getByRole("region", {
    name: "Finite engraving settings",
  });
  const labels = async () => {
    await settled(page);
    await panel.locator("details").evaluate((d: HTMLDetailsElement) => {
      d.open = true;
    });
    return panel.locator("details li").allTextContents();
  };
  const contour = (from: number, to: number, count: number) => {
    const s = source("implicit");
    s.config.curve.implicit.f = "x^2+y^2";
    s.family = {
      ...familyDefaults(s.config),
      enabled: true,
      count,
      from,
      to,
      selected: 1,
    };
    return s;
  };
  // A π-valued endpoint and its interpolants would print sixteen digits.
  await load(page, contour(0.3, Math.PI / 3, 4));
  expect(await labels()).toEqual([
    "0.3: Available",
    "0.5491: Available",
    "0.7981: Available",
    "1.047: Available",
  ]);
  // Four digits would show three equal members; the labels lengthen instead.
  await load(page, contour(0.5, 0.500001, 3));
  expect(await labels()).toEqual([
    "0.5: Available",
    "0.5000005: Available",
    "0.500001: Available",
  ]);
  // The stepper above the drawing reads the selected member the same way.
  await panel
    .getByLabel("Family presentation", { exact: true })
    .selectOption("selected");
  await expect(stepper(page).readout).toHaveText(
    "Selected member 2 of 3 · Level c = 0.5000005",
  );
  // The members themselves keep their exact values.
  const meta = JSON.parse(
    (await page.locator("#artwork > desc").textContent())!,
  );
  expect(meta.family.members.map((m: any) => m.value)).toEqual([
    0.5, 0.5000005, 0.500001,
  ]);
});

test("expensive admitted contour engraving stays serial and disabling retires delayed work", async ({
  page,
}, info) => {
  const s = source("implicit");
  s.config.curve.implicit.cells = 496;
  s.family = {
    ...familyDefaults(s.config),
    enabled: true,
    from: 0.15,
    to: 2.6,
  };
  expect(familyBudget(s.config, s.family).error).toBeUndefined();
  await observeAtlasWorkers(page, 80);
  await load(page, s);
  const observation = await page.evaluate(() => {
    const l = (window as any).atlasWorkers.find(
      (l: any) => l.requests.length === 8,
    );
    return {
      maximum: l.maximum,
      requests: l.requests.length,
      memberMilliseconds: l.replies.map((r: any) => r.took),
      wallMilliseconds:
        l.replies.at(-1).took +
        l.requests.at(-1).started -
        l.requests[0].started,
      serializedBytes: l.replies.reduce(
        (a: number, r: any) => a + JSON.stringify(r.data.result).length,
        0,
      ),
    };
  });
  expect(observation.maximum).toBe(1);
  expect(observation.requests).toBe(8);
  await page.getByLabel("F(x, y)", { exact: true }).fill("x^2+y^2");
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as any).atlasWorkers.some((l: any) => l.requests.length > 8),
      ),
    )
    .toBe(true);
  const started = Date.now();
  await page
    .getByRole("checkbox", { name: "Finite engraving", exact: true })
    .uncheck();
  await settled(page);
  await expect(page.locator("#artwork [data-family-member]")).toHaveCount(0);
  expect(
    await page.evaluate(
      () =>
        (window as any).atlasWorkers.find((l: any) => l.requests.length > 8)
          .terminated,
    ),
  ).toBe(true);
  const ordinary = await page.evaluate(() => {
    const l = (window as any).atlasWorkers
      .filter((l: any) => !l.terminated && l.replies.length)
      .at(-1);
    return l.replies.at(-1).data.result.contours.curve;
  });
  expect(ordinary.contours).toHaveLength(1);
  for (const p of ordinary.contours[0].points)
    expect(Math.abs(p.x * p.x + p.y * p.y - 1)).toBeLessThan(1e-8);
  const metrics = {
    ...observation,
    disableAndRestoreMilliseconds: Date.now() - started,
    artificialReplyDelayMilliseconds: 80,
  };
  const { writeFile } = await import("node:fs/promises");
  await writeFile(
    "/tmp/372-expensive-contour-metrics.json",
    JSON.stringify(metrics, null, 2),
  );
  await info.attach("expensive-contour", {
    body: JSON.stringify(metrics),
    contentType: "application/json",
  });
});

// The engraving section's heading and the probe's legend, as a reader sees
// them: same rank, rule and spacing, so neither reads as part of the other.
const heading = (l: ReturnType<Page["locator"]>) =>
  l.evaluate((e) => {
    const s = getComputedStyle(e);
    return {
      text: (e as HTMLElement).innerText,
      size: s.fontSize,
      weight: s.fontWeight,
      spacing: s.letterSpacing,
      color: s.color,
    };
  });
const rule = (l: ReturnType<Page["locator"]>) =>
  l.evaluate((e) => {
    const s = getComputedStyle(e);
    return [s.borderTopWidth, s.borderTopStyle, s.paddingTop, s.marginTop];
  });
for (const theme of ["light", "dark"] as const)
  test(`finite engraving is offered only where the study admits a target, beside an independent Probe, in ${theme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/");
    await settled(page);
    const engraving = page.getByRole("region", {
      name: "Finite engraving settings",
    });
    const toggle = page.getByRole("checkbox", {
      name: "Finite engraving",
      exact: true,
    });
    const probe = page.getByRole("group", { name: "Probe", exact: true });
    const probing = probe.getByRole("checkbox", {
      name: "Tangent, normal & curvature at a point",
      exact: true,
    });
    // The opening ellipse and its evolute vary nothing an engraving admits.
    await expect(probe).toBeVisible();
    await expect(engraving).toHaveCount(0);
    await expect(toggle).toHaveCount(0);
    await choosePreset(page, { label: "Light inside a circle" });
    await settled(page);
    await expect(engraving).toBeVisible();
    await expect(engraving.getByRole("alert")).toHaveCount(0);
    // Peers: neither contains the other, Probe comes first, and the two
    // headings share rank, rule and spacing.
    expect(
      await probe.evaluate(
        (p) =>
          !p.closest(".family-panel") &&
          !p.querySelector(".family-panel") &&
          !!(
            p.compareDocumentPosition(
              document.querySelector(".family-panel")!,
            ) & Node.DOCUMENT_POSITION_FOLLOWING
          ),
      ),
    ).toBe(true);
    const probeHeading = await heading(probe.locator("legend"));
    expect(probeHeading.text).toBe("PROBE");
    expect({ ...probeHeading, text: "" }).toEqual({
      ...(await heading(engraving.locator(".section-label"))),
      text: "",
    });
    expect(await rule(probe)).toEqual(await rule(engraving));
    // The heading sits below its rule, as a section's does, not across it.
    const [line, label] = await Promise.all([
      probe.boundingBox(),
      probe.locator("legend").boundingBox(),
    ]);
    expect(label!.y).toBeGreaterThan(line!.y + 10);
    // Active: the probe stays its own visible group, waiting for the source.
    await toggle.check();
    await expect(
      engraving.getByLabel("Family parameter", { exact: true }),
    ).toBeVisible();
    await settled(page);
    await expect(probe).toBeVisible();
    await expect(probing).toBeDisabled();
    // Its heading and rule stay as strong as the engraving's; only its
    // controls are dimmed while they wait.
    const shown = (l: ReturnType<Page["locator"]>) =>
      l.evaluate((e) => {
        let o = 1;
        for (let n: Element | null = e; n; n = n.parentElement)
          o *= +getComputedStyle(n).opacity;
        return o;
      });
    expect(await shown(probe.locator("legend"))).toBe(1);
    expect(await shown(probe)).toBe(1);
    expect(await shown(probing)).toBeLessThan(1);
    await expect(probe).toContainText(
      "Disable engraving to use the source study’s probe.",
    );
    expect(await probe.evaluate((p) => !p.closest(".family-panel"))).toBe(true);
    // Refused: the count's error stays in the engraving, not the probe.
    const members = engraving.getByLabel("Family members", { exact: true });
    await members.fill("40");
    await expect(members).toHaveAttribute("aria-invalid", "true");
    await expect(probe).toBeVisible();
    await expect(probe.locator(".field-error")).toHaveCount(0);
    await members.fill("4");
    await settled(page);
    // Off: the source study's probe returns.
    await toggle.uncheck();
    await settled(page);
    await expect(probing).toBeEnabled();
    await probing.check();
    await expect(probe.getByText("Curvature κ")).toBeVisible();
    await choosePreset(page, 0);
    await settled(page);
    await expect(engraving).toHaveCount(0);
    await expect(probe).toBeVisible();
  });

test("an engraving whose study loses every target keeps its way back and its settings", async ({
  page,
}) => {
  const s = source("implicit");
  s.family = {
    ...familyDefaults(s.config),
    enabled: true,
    count: 3,
    from: 0.25,
    to: 0.75,
    selected: 1,
  };
  await load(page, s);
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
  await expect(page.locator("#artwork [data-family-member]")).not.toHaveCount(
    0,
  );
  // A contour's native level family leaves nothing to engrave: one refusal
  // and the switch, not an editor of settings that cannot apply.
  await levels.check();
  await expect(engraving.getByRole("alert")).toHaveText(
    "Finite engraving is unavailable for this study: it uses no parameter an engraving can vary. Disable it to return to your source study.",
  );
  await expect(engraving.getByLabel("Family parameter")).toHaveCount(0);
  await expect(engraving.getByLabel("Family from")).toHaveCount(0);
  await expect(engraving.getByText("Members and limits")).toHaveCount(0);
  await expect(toggle).toBeChecked();
  await expect(page.locator("#artwork [data-family-member]")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Export image", exact: true }),
  ).toBeDisabled();
  // Turning it off from the keyboard returns the source study, removes the
  // empty entry and leaves focus in the sidebar rather than on the page.
  await toggle.focus();
  await page.keyboard.press("Space");
  await expect(engraving).toHaveCount(0);
  await settled(page);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document.activeElement !== document.body &&
          !!document.activeElement?.closest("aside"),
      ),
    )
    .toBe(true);
  await expect(
    page.getByRole("button", { name: "Export image", exact: true }),
  ).toBeEnabled();
  // Once the study offers a target again, the entry and its settings return.
  await levels.uncheck();
  await settled(page);
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await settled(page);
  await expect(
    engraving.getByLabel("Family from", { exact: true }),
  ).toHaveValue("0.25");
  await expect(
    engraving.getByLabel("Family members", { exact: true }),
  ).toHaveValue("3");
  await expect(page.locator("#artwork [data-family-member]")).not.toHaveCount(
    0,
  );
});

const meta = async (page: Page) =>
  JSON.parse((await page.locator("#artwork > desc").textContent())!);

test("planar member stepper browses selected members above the drawing without regenerating or blinking", async ({
  page,
}) => {
  const requests = await countComputeRequests(page);
  await page.goto("/");
  await choosePreset(page, { label: "A lamp's lace" });
  await expect(page.locator("#artwork [data-family-member]")).toHaveCount(16);
  await settled(page);
  const panel = page.getByRole("region", {
    name: "Finite engraving settings",
  });
  const { line, previous, next, readout } = stepper(page);
  // One control: none in the panel, and none above a complete family.
  await expect(
    panel.getByLabel("Selected member", { exact: true }),
  ).toHaveCount(0);
  await expect(panel.getByRole("slider")).toHaveCount(0);
  await expect(panel.getByRole("button", { name: /member$/ })).toHaveCount(0);
  await expect(line).toHaveCount(0);
  const presentation = panel.getByLabel("Family presentation", {
    exact: true,
  });
  await presentation.selectOption("selected");
  // The preset singles out its fifth lamp position.
  await expect(readout).toHaveText(
    "Selected member 5 of 16 · Source theta θ (radians) = 1.571",
  );
  await expect(readout).toHaveAttribute("aria-live", "polite");
  await expect(page.locator("#artwork [data-family-member]")).toHaveAttribute(
    "data-family-member",
    "4",
  );
  // The buttons come first, so a longer value never moves them.
  const nextAt = (await next.boundingBox())!.x;
  expect(nextAt).toBeLessThan((await readout.boundingBox())!.x);
  const before = await requests();
  const blinks = await recordDisabledChanges(page);

  await next.click();
  await expect(readout).toContainText("Selected member 6 of 16");
  await expect(page.locator("#artwork [data-family-member]")).toHaveAttribute(
    "data-family-member",
    "5",
  );
  expect((await meta(page)).family).toMatchObject({
    selected: 5,
    presentation: "selected",
  });
  expect((await next.boundingBox())!.x).toBe(nextAt);
  await previous.click();
  await previous.click();
  await expect(readout).toContainText("Selected member 4 of 16");

  // Keys move the selection while a stepper button has focus; the ends stop.
  await next.focus();
  await page.keyboard.press("End");
  await expect(readout).toContainText("Selected member 16 of 16");
  await expectEnd(next, true);
  await expectEnd(previous, false);
  // At an end the button stays focusable but does nothing.
  await page.keyboard.press("Enter");
  await expect(next).toBeFocused();
  await expect(readout).toContainText("Selected member 16 of 16");
  await page.keyboard.press("ArrowRight");
  await expect(readout).toContainText("Selected member 16 of 16");
  await page.keyboard.press("ArrowLeft");
  await expect(readout).toContainText("Selected member 15 of 16");
  await page.keyboard.press("Home");
  await expect(readout).toContainText("Selected member 1 of 16");
  await expectEnd(previous, true);
  await previous.click({ force: true });
  await expect(readout).toContainText("Selected member 1 of 16");
  // A held key steps through every slot in turn.
  await next.focus();
  for (let i = 2; i <= 16; i++) {
    await page.keyboard.press("ArrowRight");
    await expect(readout).toContainText(`Selected member ${i} of 16`);
    await expect(page.locator("#artwork [data-family-member]")).toHaveAttribute(
      "data-family-member",
      String(i - 1),
    );
  }
  // Only the selection and its drawing changed: nothing was computed again
  // and no control blinked.
  expect(await requests()).toBe(before);
  expect(await blinks()).toEqual([]);
  // The drawing's own arrow keys pan its camera, not the selection.
  await page.locator("#artwork").focus();
  await page.keyboard.press("ArrowLeft");
  await expect(readout).toContainText("Selected member 16 of 16");

  // Back in the complete family, the stepper goes while no construction is
  // drawn, and the selection stays.
  await next.focus();
  await page.keyboard.press("Home");
  await previous.click({ force: true });
  await next.click();
  await presentation.selectOption("family");
  await expect(line).toHaveCount(0);
  await expect(page.locator("#artwork [data-family-member]")).toHaveCount(16);
  expect((await meta(page)).family.selected).toBe(1);
  // With a construction layer on, the selected member carries it, and the
  // stepper returns to choose which member that is.
  await page.getByText("Incident rays", { exact: true }).click();
  await expect(readout).toContainText("Selected member 2 of 16");
  await expect
    .poll(() => page.locator('#artwork [data-family-member="1"] line').count())
    .toBe(24);
  await next.click();
  await expect
    .poll(() => page.locator('#artwork [data-family-member="2"] line').count())
    .toBe(24);
  await expect(
    page.locator('#artwork [data-family-member="1"] line'),
  ).toHaveCount(0);
  await expect(page.locator("#artwork [data-family-member]")).toHaveCount(16);
  // When every member draws its construction, the selection picks nothing.
  await page
    .getByText("Construction lines for all members", { exact: true })
    .click();
  await expect(line).toHaveCount(0);
  await page
    .getByText("Construction lines for all members", { exact: true })
    .click();
  await expect(line).toHaveCount(1);
  await page.getByText("Incident rays", { exact: true }).click();
  await expect(line).toHaveCount(0);
  expect(await requests()).toBe(before);
  // Every member's value stays listed under Members and limits.
  await panel.locator("details").evaluate((d: HTMLDetailsElement) => {
    d.open = true;
  });
  await expect(panel.locator("details li")).toHaveCount(16);
});

test("planar member stepper keeps unavailable and pending slots, reversal, equal values and count edits", async ({
  page,
}) => {
  const s = source("implicit");
  s.config.curve.implicit.f = "x^2+y^2";
  // Descending levels: the negative ones have no contour.
  s.family = {
    ...familyDefaults(s.config),
    enabled: true,
    from: 1,
    to: -1,
    count: 5,
    selected: 0,
    presentation: "selected",
  };
  await load(page, s);
  const panel = page.getByRole("region", {
    name: "Finite engraving settings",
  });
  const { previous, next, readout } = stepper(page);
  await expect(readout).toHaveText("Selected member 1 of 5 · Level c = 1");
  await expectEnd(previous, true);
  // No slot is skipped: every member is stepped to, unavailable or not.
  // (An unavailable member has no drawing, so the readout tells.)
  const visited: string[] = [];
  for (let i = 0; i < 5; i++) {
    visited.push(/member (\d+) of/.exec((await readout.textContent())!)![1]);
    if (i < 4) {
      await next.click();
      await expect(readout).toContainText(`member ${i + 2} of`);
    }
  }
  expect(visited).toEqual(["1", "2", "3", "4", "5"]);
  await expect(readout).toHaveText(
    "Selected member 5 of 5 · Level c = −1 · unavailable: No finite contour for this member.",
  );
  await expectEnd(next, true);
  // The drawing gives the reason too.
  await expect(page.locator(".plot-wrap .loading")).toHaveText(
    "No finite contour for this member.",
  );

  // A smaller count clamps the selection.
  await panel.getByLabel("Family members", { exact: true }).fill("3");
  await settled(page);
  await expect(readout).toContainText("Selected member 3 of 3");
  await expectEnd(next, true);

  // Equal endpoints keep separate slots, told apart by their ordinals.
  await panel.getByLabel("Family to", { exact: true }).fill("1");
  await panel.getByLabel("Family to", { exact: true }).blur();
  await settled(page);
  await previous.click();
  await expect(readout).toHaveText("Selected member 2 of 3 · Level c = 1");
  await panel.locator("details").evaluate((d: HTMLDetailsElement) => {
    d.open = true;
  });
  await expect(panel.locator("details li")).toHaveText([
    "1: Available",
    "1: Available",
    "1: Available",
  ]);
});

test("planar member stepper steps through members still being calculated", async ({
  page,
}) => {
  // The family's own worker answers late, so its members stay pending.
  await observeAtlasWorkers(page, 2000);
  const s = source("implicit");
  s.config.curve.implicit.f = "x^2+y^2";
  s.family = {
    ...familyDefaults(s.config),
    enabled: true,
    from: 0.25,
    to: 1,
    count: 4,
    selected: 0,
    presentation: "selected",
  };
  await page.goto(link(s));
  const panel = page.getByRole("region", {
    name: "Finite engraving settings",
  });
  const { next, readout } = stepper(page);
  await expect(page.getByText("Calculating family…")).toBeVisible();
  await next.click();
  await next.click();
  await expect(readout).toContainText("Selected member 3 of 4");
  await expect(readout).toContainText("· calculating");
  await settled(page);
  await expect(readout).toHaveText("Selected member 3 of 4 · Level c = 0.75");
  // A step taken while a typed constant settles keeps both changes.
  await panel.getByLabel("Family from", { exact: true }).fill("pi/8");
  await next.click();
  await settled(page);
  await expect(readout).toHaveText("Selected member 4 of 4 · Level c = 1");
  expect((await meta(page)).family).toMatchObject({
    from: Math.PI / 8,
    selected: 3,
  });
});

// With no member control in the panel, a selection outside the family is
// refused under Family members, the setting it contradicts, in both
// notebooks.
test("an out-of-range selection is refused under Family members", () => {
  const s = source("roulette");
  const planar = familyBudget(
    s.config,
    { ...familyDefaults(s.config), count: 3, selected: 3 },
    false,
  );
  expect([planar.field, planar.error]).toEqual([
    "Family members",
    "Family members must include the selected member.",
  ]);
  const t = spatialPresetStudy(0);
  t.config.construction = "orthotomic";
  const spatial = spatialFamilyBudget(t.config, {
    ...spatialFamilyDefaults(t.config, "tube"),
    count: 3,
    selected: 3,
  });
  expect([spatial.field, spatial.error]).toEqual([
    "Family members",
    "Family members must include the selected member.",
  ]);
});
