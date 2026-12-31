import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { colorSchemes } from "../web/color-schemes";
import { plotPalette } from "../web/palette";
import {
  cutLight,
  lightAlong,
  lightProblem,
  lightSection,
  lightStage,
  openingLight,
  openingLightCut,
  placeLight,
  receiverRelief,
  settledLight,
  sideNames,
  type LightReport,
  type LightSetting,
} from "../web/relief/light";
import {
  defaultRelief,
  reliefLink,
  reliefProblem,
  reliefRequest,
} from "../web/relief/model";
import { darkInk, lightMap, unresolvedInk } from "../web/relief/outcomes";
import {
  presetStudy,
  spatialStudy,
  type SpatialStudy,
} from "../web/spatial/link";
import { spatialPresets } from "../web/spatial/presets";
import { LinkError, writeStudyLink } from "../web/study-link";
import { wireStudy } from "./study-link-wire";
import { unzip } from "./threemf";

// The light on a receiver in relief (#791): the way in from the 3D notebook and back, the
// surface changed beside the drawing, the plane a paused motion shows, what is refused and
// where, the files, and what a link carries. How much light lands, and how high it stands,
// are engine3/deposit_test.go's and physical/light_test.go's.

const deltoid = "A deltoid of light beneath a monkey saddle";
const ring = "A glass dome's luminous ring, close up";
const preset = (name: string) =>
  presetStudy(spatialPresets.findIndex((p) => p.name === name));
const relief = (page: Page) =>
  page.getByRole("dialog", { name: "A printable relief" });
const field = (d: Locator, label: string) =>
  d.getByLabel(label, { exact: true });
const errorOf = (page: Page, d: Locator, label: string) =>
  d
    .locator(".field", { has: page.getByLabel(label, { exact: true }) })
    .locator(".field-error");
const choose = (d: Locator, group: string, name: string) =>
  d
    .getByRole("group", { name: group })
    .getByRole("button", { name, exact: true });
const canvas = (d: Locator) => d.locator("#relief-artwork");
const passes = "Validated: every required check passes.";
const status = (d: Locator) =>
  d.locator(".lace-workshop-controls").getByRole("status");
async function prepared(d: Locator) {
  await expect(d.locator(".lace-workshop-view")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 90_000 },
  );
  await expect(status(d)).toContainText("Prepared");
  return d.getByRole("region", { name: "Solid report" });
}
const prepare = async (d: Locator) => {
  await d.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  return prepared(d);
};
const watch = (page: Page) =>
  page.addInitScript(() => {
    const seen: unknown[] = ((window as any).__reliefs = []);
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (m: any, ...rest: any[]) {
      if (m?.planarSolid) seen.push(structuredClone(m.planarSolid));
      return (post as any).call(this, m, ...rest);
    };
  });
const requests = (page: Page) =>
  page.evaluate(() => (window as any).__reliefs as any[]);
const save = async (page: Page, d: Locator, name: RegExp) => {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    d.getByRole("button", { name }).click(),
  ]);
  return readFileSync(await download.path());
};
const heightsOf = (file: Buffer) =>
  [
    ...new Set(
      [
        ...unzip(file)
          .get("3D/3dmodel.model")!
          .toString("utf8")
          .matchAll(/<vertex [^>]*z="([^"]+)"/g),
      ].map((m) => Math.round(Number(m[1]) * 1e4) / 1e4),
    ),
  ].sort((a, b) => a - b);
// A study whose workshop is small enough to be quick.
const having = (
  light: Partial<LightSetting> = {},
  study = preset(ring),
  open = false,
): SpatialStudy => ({
  ...study,
  lightPhysical: {
    ...defaultRelief("receiver"),
    ...(open && { open }),
    light: { ...openingLight, blur: 2, levels: 4, ...light },
  },
});
const link = async (page: Page, study: SpatialStudy) =>
  page.goto(`/?study=3d#s=${await writeStudyLink("3d", study)}`);
const entry = (page: Page) =>
  page.getByRole("button", { name: "Make physical…" });
const enter = async (page: Page) => {
  await expect(entry(page)).toBeEnabled({ timeout: 30_000 });
  await entry(page).click();
  return relief(page);
};
const copied = async (page: Page, within: Page | Locator) => {
  await within.getByRole("button", { name: "Copy link" }).click();
  await expect(within.getByText("Link copied").first()).toBeVisible();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  return wireStudy(new URL(url).hash.slice(3)) as SpatialStudy;
};

test("both bright curves open as reliefs of the study's own light, and leave it as it was", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await watch(page);
  for (const name of [deltoid, ring]) {
    const study = preset(name);
    await page.goto("about:blank");
    await link(page, study);
    const d = await enter(page);
    const report = await prepared(d);
    await expect(d.locator(".lace-workshop-verdict")).toHaveText(passes);
    await expect(report).toContainText("highest where the light is brightest");
    const all = await requests(page);
    const whole = all.find((r) => !r.light?.draft);
    const { surface, rays } = study.config;
    expect(whole.source.kind).toBe("receiver");
    expect(whole.source.receiver.surface).toMatchObject({
      kind: surface.kind,
      a: surface.a,
      vMin: surface.vMin,
      uSamples: surface.uSamples,
    });
    expect(whole.source.receiver.rays).toMatchObject({
      n2: rays.n2,
      elevation: rays.elevation,
      receiver: { plane: "z", at: rays.receiver.at, size: rays.receiver.size },
    });
    expect(whole.light).toEqual(openingLight);
    expect(whole.rim).toBe("open");
    for (const k of ["roles", "tolerance", "climb", "density", "disk"])
      expect(whole).not.toHaveProperty(k);
    // Only what a surface of light has.
    for (const label of [
      "Treatment",
      "Heights",
      "Line width (mm)",
      "Rim",
      "Tolerance (mm)",
      "Face down",
      "Contrast (light)",
    ])
      await expect(field(d, label)).toHaveCount(0);
    const read = d.getByTestId("light-readout");
    await expect(read).toContainText("× the beam, 1% of the plaque");
    await expect(read).not.toContainText("Unresolved");
    await d.getByRole("button", { name: "Return to study" }).click();
    await expect(d).toHaveCount(0);
    await expect(entry(page)).toBeFocused();
  }
});

test("the drawing follows a slow drag of full height and of the blur, and blinks nothing", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await watch(page);
  await link(page, having({}, preset(ring), true));
  const d = relief(page);
  await prepared(d);
  await d.evaluate((root) => {
    const flips: string[] = ((window as any).__flips = []);
    new MutationObserver((all) =>
      all.forEach((m) => {
        const text = (m.target as HTMLElement).textContent ?? "";
        if (!/Save|Prepare|detail/.test(text)) flips.push(text);
      }),
    ).observe(root, {
      subtree: true,
      attributes: true,
      attributeFilter: ["disabled"],
    });
  });
  const drag = async (name: string, attribute: string, to: number) => {
    const slider = d.getByRole("slider", { name });
    const box = (await slider.boundingBox())!;
    const y = box.y + box.height / 2;
    const share = await slider.evaluate(
      (e: HTMLInputElement) => (+e.value - +e.min) / (+e.max - +e.min),
    );
    const x = (s: number) => box.x + 8 + s * (box.width - 16);
    await page.mouse.move(x(share), y);
    await page.mouse.down();
    const drawn = new Set<string>();
    for (let i = 1; i <= 10; i++) {
      await page.mouse.move(x(share + ((to - share) * i) / 10), y);
      await page.waitForTimeout(150);
      drawn.add((await canvas(d).getAttribute(attribute))!);
    }
    await page.mouse.up();
    expect(drawn.size, [...drawn].join()).toBeGreaterThan(3);
    await expect(canvas(d)).toHaveAttribute("aria-busy", "false");
    return slider;
  };
  const full = await drag("Full height", "data-full", 0.3);
  const said = Number((await canvas(d).getAttribute("data-full"))!);
  expect(await full.inputValue()).toBe(
    String(Math.round(Math.log10(said) * 20) / 20),
  );
  await expect(field(d, "Full height (light)")).toHaveValue(String(said));
  const blur = await drag("Blur radius", "data-blur", 0.6);
  await expect
    .poll(() => canvas(d).getAttribute("data-blur"))
    .toBe(await blur.inputValue());
  expect(await page.evaluate(() => (window as any).__flips)).toEqual([]);
  // What was prepared is of other settings now, and only a prepared solid is saved.
  await expect(d.getByRole("button", { name: /^Save 3MF/ })).toBeDisabled();
  expect(
    (await requests(page)).filter((r) => r.light.draft).length,
  ).toBeGreaterThan(5);
  await prepare(d);
  const top = heightsOf(await save(page, d, /^Save 3MF ↓$/)).at(-1);
  expect(top).toBeCloseTo(7.6, 4);
});

test("a logarithm brings its contrast, and terraces their filaments, on whole layers", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await link(page, having({}, preset(ring), true));
  const d = relief(page);
  await prepared(d);
  await choose(d, "Heights follow", "Logarithm").click();
  await expect(canvas(d)).toHaveAttribute("data-transfer", "log");
  await expect(d.getByRole("slider", { name: "Contrast" })).toBeVisible();
  await expect(field(d, "Contrast (light)")).toHaveValue("");
  await expect(d.getByTestId("light-readout")).toContainText("Contrast");
  await field(d, "Contrast (light)").fill("5");
  await expect(canvas(d)).toHaveAttribute("data-contrast", "5");
  await choose(d, "Surface", "Terraced").click();
  await expect(field(d, "Terraces")).toHaveValue("5");
  await expect(d.getByTestId("landing-note")).toContainText("5 landings");
  await prepare(d);
  await expect(d.locator(".lace-workshop-verdict")).toHaveText(passes);
  const file = await save(page, d, /^Save 3MF ↓$/);
  // The bed, the floor's top and five terraces, each on a 0.2 mm layer.
  const tops = heightsOf(file);
  expect(tops[0]).toBe(0);
  expect(tops.length).toBe(7);
  for (const z of tops)
    expect(Math.abs(z / 0.2 - Math.round(z / 0.2))).toBeLessThan(1e-6);
  expect(
    unzip(await save(page, d, /^Save for Bambu Studio ↓$/)).has(
      "Metadata/model_settings.config",
    ),
  ).toBe(true);
  // Smooth and back gives the same terraces, and the same goes for the contrast.
  await field(d, "Terraces").fill("4");
  await choose(d, "Surface", "Smooth").click();
  await expect(field(d, "Terraces")).toHaveCount(0);
  await choose(d, "Surface", "Terraced").click();
  await expect(field(d, "Terraces")).toHaveValue("4");
  await choose(d, "Heights follow", "Light").click();
  await expect(field(d, "Contrast (light)")).toHaveCount(0);
  await choose(d, "Heights follow", "Logarithm").click();
  await expect(field(d, "Contrast (light)")).toHaveValue("5");
});

test("a paused motion prints the surface, light and plane it shows, and its link opens those", async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await watch(page);
  const moving = having();
  moving.animation.tracks = [
    ...moving.animation.tracks,
    { target: "surfaceC", from: "1.5", to: "1.4" },
    { target: "n2", from: "1.5", to: "1.6" },
  ];
  await link(page, moving);
  await expect(entry(page)).toBeEnabled({ timeout: 30_000 });
  await page
    .getByRole("button", { name: /^Play\b/ })
    .first()
    .click();
  const slider = page.getByRole("slider", { name: /progress/i }).first();
  await expect
    .poll(async () => Number(await slider.inputValue()), { timeout: 30_000 })
    .toBeGreaterThan(0.02);
  await page
    .getByRole("button", { name: /^Pause\b/ })
    .first()
    .click();
  const d = await enter(page);
  await prepared(d);
  const { surface, rays } = (await requests(page))[0].source.receiver;
  const at = rays.receiver.at;
  expect(at).toBeLessThan(-1.9);
  expect(at).toBeGreaterThan(-2.05);
  expect(surface.c).toBeLessThan(1.5);
  expect(surface.c).toBeGreaterThan(1.4);
  expect(rays.n2).toBeGreaterThan(1.5);
  expect(rays.n2).toBeLessThan(1.6);
  const saved = await copied(page, d);
  expect(saved.config.rays.receiver).toMatchObject({ at, refine: 2 });
  expect(saved.config.surface.c).toBe(surface.c);
  expect(saved.config.rays.n2).toBe(rays.n2);
  expect(saved.lightPhysical!.open).toBe(true);
  // The study itself stays where it was.
  await d.getByRole("button", { name: "Return to study" }).click();
  await expect(d).toHaveCount(0);
  const kept = await copied(page, page);
  expect(kept.config.rays.receiver.at).toBe(-1.9);
  expect(kept.config.surface.c).toBe(1.5);
  expect(kept.config.rays.n2).toBe(1.5);
  expect(kept.lightPhysical).not.toHaveProperty("open");
});

test("a refusal names its field, and a long trace says how far it is and stops", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await link(page, having({ transfer: "log" }, preset(ring), true));
  const d = relief(page);
  await prepared(d);
  const prep = d.getByRole("button", { name: /^Prepare (solid|again)$/ });
  for (const [label, bad, says, good] of [
    ["Refinement levels", "17", "0–16", "4"],
    ["Contrast (light)", "0", "above 0", ""],
    ["Full height (light)", "0", "above 0", ""],
    ["High rise (mm)", "", "Enter a length", "6"],
  ] as const) {
    await field(d, label).fill(bad);
    await field(d, label).blur();
    await expect(errorOf(page, d, label)).toContainText(says);
    await expect(prep).toBeDisabled();
    await field(d, label).fill(good);
    await field(d, label).blur();
    await expect(errorOf(page, d, label)).toHaveCount(0);
  }
  // Constants are read, and variables refused.
  await field(d, "Full height (light)").fill("a");
  await expect(field(d, "Full height (light)")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await field(d, "Full height (light)").fill("10*pi");
  await expect(canvas(d)).toHaveAttribute("data-full", /^31\.4159/);
  await field(d, "Full height (light)").fill("");
  // Found by Go, as the drawing follows: a disk off to one side is dark.
  await d.getByText("Part of the drawing").click();
  await field(d, "Disk center x").fill("9");
  await field(d, "Disk center y").fill("0");
  await field(d, "Disk radius").fill("0.1");
  await expect(
    d.getByText("No light falls on the plaque.").first(),
  ).toBeVisible();
  for (const label of ["Disk center x", "Disk center y", "Disk radius"])
    await field(d, label).fill("");
  await expect(d.getByText("No light falls on the plaque.")).toHaveCount(0);
  await field(d, "Refinement levels").fill("16");
  await prep.click();
  await expect(status(d)).toContainText(/Following light, \d/, {
    timeout: 30_000,
  });
  await d.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(status(d)).toContainText("Canceled; nothing was prepared.");
  await field(d, "Refinement levels").fill("4");
  await prepare(d);
  await expect(d.locator(".lace-workshop-verdict")).toHaveText(passes);
});

test("coarse light is marked unresolved, and finer cells clear it", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const study = preset(ring);
  study.config.surface.uSamples = 24;
  study.config.surface.vSamples = 12;
  await link(page, having({ levels: 0, blur: 1 }, study, true));
  const d = relief(page);
  await prepared(d);
  const read = d.getByTestId("light-readout");
  await expect(read).toContainText("Unresolved");
  const entry = d.locator(".garden-legend").getByText("Unresolved");
  await expect(entry).toBeVisible();
  await expect(d.getByTestId("followed-light")).toContainText(
    "too far apart to place it well",
  );
  await field(d, "Refinement levels").fill("8");
  await expect(read).not.toContainText("Unresolved", { timeout: 30_000 });
  await expect(entry).toBeHidden();
});

test("only light with a receiver to land on is offered", async ({ page }) => {
  const study = preset(ring);
  expect(receiverRelief(study.config, "Ring")).toBeDefined();
  study.config.rays.receiver.plane = "none";
  expect(receiverRelief(study.config, "Ring")).toBeUndefined();
  study.config.rays.receiver.plane = "z";
  study.config.format = "surface";
  expect(receiverRelief(study.config, "Ring")).toBeUndefined();
  // The entry comes and goes with the receiver.
  await link(page, preset(ring));
  await expect(entry(page)).toBeEnabled({ timeout: 30_000 });
  const plane = page.getByLabel("Receiver", { exact: true });
  await plane.selectOption("none");
  await expect(entry(page)).toHaveCount(0);
  await plane.selectOption("z");
  await expect(entry(page)).toBeVisible();
});

const source = (name = ring) => receiverRelief(preset(name).config, "Light")!;

test("the setting, its problems and what a link keeps", async () => {
  const p = defaultRelief("receiver");
  expect(p.light).toEqual(openingLight);
  // The request carries a contrast only for a logarithm, and filaments apart.
  const cut = cutLight({ ...openingLight, contrast: 2 }, openingLightCut);
  const q = reliefRequest(source(), { ...p, light: cut });
  expect(q.light).toEqual({ ...openingLight, terraces: 5 });
  expect(q.colors).toBeDefined();
  expect(q.design).toMatchObject({ treatment: "raised", floor: 1.6 });
  expect(
    reliefRequest(source(), { ...p, light: { ...cut, transfer: "log" } }).light,
  ).toMatchObject({ contrast: 2 });
  expect(cutLight(cut)).toEqual({ ...openingLight, contrast: 2 });
  // What the page finds.
  for (const [change, at] of [
    [{ high: NaN }, "high"],
    [{ blur: NaN }, "blur"],
    [{ full: 0 }, "full"],
    [{ transfer: "log", contrast: 0 }, "contrast"],
    [{ levels: 1.5 }, "levels"],
    [{ levels: 17 }, "levels"],
    [{ terraces: 0 }, "terraces"],
  ] as const)
    expect(lightProblem({ ...openingLight, ...change })?.field).toBe(
      `light.${at}`,
    );
  expect(lightProblem({ ...openingLight, contrast: 0 })).toBeUndefined();
  expect(reliefProblem(p, false, source())).toBeUndefined();
  // A hidden contrast left unusable goes, and settings of another kind bring the light.
  expect(
    settledLight(
      source(),
      { ...p, light: { ...openingLight, contrast: -1 } },
      p,
    ).light,
  ).toEqual(openingLight);
  const { light: _, ...bare } = p;
  expect(settledLight(source(), bare, p).light).toEqual(openingLight);
  // A link keeps every setting, and refuses a damaged one by its field.
  const study = preset(ring);
  expect(spatialStudy(study)).not.toHaveProperty("lightPhysical");
  for (const light of [
    openingLight,
    { ...openingLight, transfer: "log", contrast: 0.5, full: 9, back: true },
    { ...openingLight, ...openingLightCut },
  ] as LightSetting[]) {
    const lightPhysical = { ...p, light, open: true };
    expect(
      spatialStudy({ ...study, lightPhysical } as never).lightPhysical,
    ).toEqual(lightPhysical);
  }
  for (const [change, at] of [
    [{ transfer: "sqrt" }, "transfer"],
    [{ blur: 0.1 }, "blur"],
    [{ levels: 2.5 }, "levels"],
    [{ levels: 99 }, "levels"],
    [{ full: -1 }, "full"],
    [{ back: "yes" }, "back"],
    [{ terraces: 1.5 }, "terraces"],
  ] as const) {
    let error: unknown;
    try {
      reliefLink(
        { ...p, light: { ...openingLight, ...change } },
        "lightPhysical",
      );
    } catch (e) {
      error = e;
    }
    expect(error, at).toBeInstanceOf(LinkError);
    expect((error as LinkError).field).toBe(`lightPhysical.light.${at}`);
  }
});

test("a place's words come from its own numbers, and its marks from palette inks of their own", () => {
  const n = 257,
    sections = new Float64Array(180 * n * 3);
  const put = (turn: number, i: number, ...v: number[]) =>
    sections.set(v, 3 * (turn * n + i));
  for (let i = 0; i < n; i++) put(30, i, 0, 1.6, 1);
  put(30, 40, 12.34, 7.6, 0);
  put(30, 41, 3, 3.4, 2);
  const r = {
    blur: 1.5,
    point: false,
    full: 10,
    sections,
    map: { side: 2, step: 1, off: [0, 0] },
    marks: new Uint8Array([0, 1, 2, 0]),
  } as unknown as LightReport;
  const all = lightSection(r, 30);
  expect(all).toHaveLength(n);
  expect(lightAlong(all, undefined)!.along).toBe(40 / 256);
  expect(placeLight(r, all[40])).toBe(
    "The light is 12.3 × the beam, past full height and cut off. The surface stands 7.6 mm above the bed.",
  );
  expect(placeLight(r, all[41])).toBe(
    "The light is 3 × the beam. The surface stands 3.4 mm above the bed. Its rays land too far apart to place it well.",
  );
  expect(placeLight(r, all[0])).toBe(
    "No light lands within 1.5 mm. The floor is bare here, 1.6 mm above the bed.",
  );
  expect(placeLight({ ...r, point: true }, all[41])).toContain(
    "3 per unit area.",
  );
  expect(lightStage({ name: "light", step: 1, of: 4, left: 90 })).toMatch(
    /^Following light, 25%, about .+ left…$/,
  );
  // Which side is which, by the plane's axis, unless its tilt takes the normal off it.
  const plane = { plane: "y", at: 0, c1: 0, c2: 0, size: 1, bins: 8 } as const;
  expect(sideNames(plane)).toEqual(["The +y side", "The −y side, mirrored"]);
  expect(sideNames({ ...plane, tilt: 720 })).toEqual(sideNames(plane));
  expect(sideNames({ ...plane, tilt: 20 })[0]).toContain("tilted y axis");
  // Lit places keep the surface's own ink; the other two never share one, in any scheme.
  for (const dark of [false, true])
    for (const { id } of colorSchemes) {
      const p = plotPalette(dark, id);
      const { texels } = lightMap(r, p);
      const at = (k: number) =>
        `#${[0, 1, 2].map((i) => texels[4 * k + i].toString(16).padStart(2, "0")).join("")}`;
      expect([texels[3], texels[7], texels[11]]).toEqual([0, 255, 255]);
      expect(at(1)).toBe(darkInk(p));
      expect(at(2)).toBe(unresolvedInk(p));
      expect(new Set([at(1), at(2), p.base, p.derived, p.probe]).size).toBe(5);
    }
});
