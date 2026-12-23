import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { presetStudy } from "../web/planar-link";
import { presets } from "../web/presets";
import { defaultRelief, type ReliefPhysical } from "../web/relief/model";
import { writeStudyLink } from "../web/study-link";
import { readModel } from "./threemf";

// Reflected and refracted rays that rise to where they really meet the
// caustic (#772): the ridge that moves when a mirror becomes a lens, a ray
// followed to its own contact, why a ray stays low, a study where nothing
// rises, and what a link carries. The solid's heights are
// physical/caustic_climb_test.go's; what a climb shares with an evolute's is
// tests/climbing-relief.spec.ts's.

const relief = (page: Page) =>
  page.getByRole("dialog", { name: "A printable relief" });
const field = (d: Locator, label: string) =>
  d.getByLabel(label, { exact: true });
const tilted = (d: Locator) => d.locator("canvas#relief-artwork");
const note = (d: Locator) => d.getByTestId("followed-normal");
async function prepared(d: Locator) {
  await expect(d.locator(".lace-workshop-view")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 90_000 },
  );
  await expect(d.getByRole("status")).toContainText("Prepared");
  return d.getByRole("region", { name: "Solid report" });
}
async function prepare(d: Locator) {
  await d.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
  return prepared(d);
}
// The messages posted to the workers that prepare a relief.
const requests = (page: Page) =>
  page.evaluate(() => (window as any).__reliefs as any[]);
const watchRequests = (page: Page) =>
  page.addInitScript(() => {
    const seen: unknown[] = ((window as any).__reliefs = []);
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (m: any, ...rest: any[]) {
      if (m?.planarSolid) seen.push(structuredClone(m.planarSolid));
      return (post as any).call(this, m, ...rest);
    };
  });
const cup = presets.findIndex((p) => p.title === "Parallel light & a circle");
const rising = (high = 9.2): ReliefPhysical => ({
  ...defaultRelief("curve"),
  simplify: true,
  roles: ["curve", "construction", "construction-lines"],
  climb: { high },
});
type Study = ReturnType<typeof presetStudy>;
const openLink = async (
  page: Page,
  physical: ReliefPhysical,
  change: (config: Study["config"]) => Study["config"] = (c) => c,
  bounds?: Study["bounds"],
) => {
  const study = presetStudy(cup);
  await page.goto(
    `/?study=2d#s=${await writeStudyLink("2d", {
      ...study,
      config: change(study.config),
      ...(bounds && { bounds }),
      physical: { ...physical, open: true },
    })}`,
  );
  return relief(page);
};
// How far to the right the picture's highest ink reaches from above, as a
// share of the drawing: the ridge's place on the plaque.
const ridge = async (d: Locator) => {
  const { plotPalette } = await import("../web/palette");
  const { climbInk } = await import("../web/plaque-view");
  const top = climbInk(plotPalette(false), 1);
  await d.getByRole("button", { name: "From above" }).click();
  const at = await d
    .locator(".lace-workshop-canvas")
    .evaluate((c: HTMLCanvasElement, top) => {
      const want = [1, 3, 5].map((i) => parseInt(top.slice(i, i + 2), 16));
      const { width, height } = c;
      const { data } = c.getContext("2d")!.getImageData(0, 0, width, height);
      let left = width,
        right = 0,
        count = 0;
      for (let i = 0; i < data.length; i += 4)
        if (want.every((v, k) => Math.abs(v - data[i + k]) < 6)) {
          const x = (i / 4) % width;
          left = Math.min(left, x);
          right = Math.max(right, x);
          count++;
        }
      return { left: left / width, right: right / width, count };
    }, top);
  await d.getByRole("button", { name: "Tilted" }).click();
  return at;
};

test("a cup's ridge moves with its caustic when the light passes through instead", async ({
  page,
}) => {
  test.setTimeout(150_000);
  await watchRequests(page);
  await page.goto(
    `/?study=2d#s=${await writeStudyLink("2d", presetStudy(cup))}`,
  );
  const entry = page.getByRole("button", { name: "Make physical…" });
  await expect(entry).toBeEnabled();
  await entry.click();
  let d = relief(page);
  await prepared(d);
  const heights = field(d, "Heights");
  await expect(heights).toHaveValue("one");
  await expect(heights.locator('option[value="centers"]')).toHaveText(
    "Rise to the caustic",
  );
  await heights.selectOption({ label: "Rise to the caustic" });
  await expect(
    d.getByRole("checkbox", { name: "Construction lines" }),
  ).toBeChecked();
  await d
    .getByRole("checkbox", { name: "Remove features below the minimums" })
    .check();
  const report = await prepare(d);
  expect((await requests(page)).at(-1)).toMatchObject({
    climb: { high: 9.2 },
    roles: ["curve", "construction", "construction-lines"],
  });
  await expect(d.locator(".lace-workshop-verdict")).toHaveText(
    "Validated: every required check passes.",
  );
  await expect(report).toContainText(
    "The curve, frame and incident light stand at 2.8 mm and the caustic at 10.8 mm; each ray with a real contact climbs from one to the other.",
  );
  await expect(
    report.locator("li", { hasText: "Rays that stay low" }),
  ).toContainText("would meet their neighbors only behind the curve");
  const mirror = await ridge(d);
  expect(mirror.count).toBeGreaterThan(50);

  // Back in the study, the same light refracts, and the plaque's settings
  // are as they were left.
  await d.getByRole("button", { name: "Return to study" }).click();
  await page
    .getByRole("group", { name: "Construction" })
    .getByRole("button", { name: /refract|diacaustic/i })
    .click();
  await expect(entry).toBeEnabled();
  await entry.click();
  d = relief(page);
  await prepared(d);
  await expect(field(d, "Heights")).toHaveValue("centers");
  const last = (await requests(page)).at(-1);
  expect(last.climb).toEqual({ high: 9.2 });
  expect(last.source.studies[0].config.kind).toBe("diacaustic");
  const lens = await ridge(d);
  expect(lens.count).toBeGreaterThan(50);
  // The mirror's nephroid spans the right half of the cup; glass throws its
  // cusp past the circle, to three radii from the lit face.
  expect(Math.abs(lens.left - mirror.left)).toBeGreaterThan(0.05);

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    d.getByRole("button", { name: "Save 3MF ↓" }).click(),
  ]);
  const model = readModel(readFileSync(await download.path()));
  expect(model.bodies).toBe(1);
  expect(model.unit).toBe("millimeter");
  expect(model.size[2]).toBeCloseTo(10.8, 9);
  expect(model.settings.climb).toEqual({ high: 9.2 });
});

test("a ray is followed to its own contact, and a low one says why it is low", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await watchRequests(page);
  // 24 rays, one every 2π/23: the first meets the cup head on, and its
  // neighbors cross it half a radius away.
  const d = await openLink(page, rising(), (c) => ({ ...c, lines: 24 }));
  await prepared(d);
  const solid = (await requests(page)).length;
  const follow = d.getByLabel("Follow a ray");
  await expect(note(d)).toContainText(/^Ray 6 of 24 /);
  const scale = await d.getByRole("region", { name: "Solid report" });
  await scale.getByText("Construction and work").click();
  const mm = Number(
    (await scale.textContent())!.match(/Scale ([\d.]+) mm per unit/)![1],
  );
  await follow.fill("1");
  await expect(note(d)).toContainText(
    /^Ray 1 of 24 runs [\d.]+ mm from the curve to its contact with the caustic, from 2\.8 mm to 10\.8 mm high\./,
  );
  const length = Number(
    (await note(d).textContent())!.match(/runs ([\d.]+) mm/)![1],
  );
  expect(length).toBeCloseTo(mm / 2, 0);
  await expect(follow).toHaveAttribute("aria-valuetext", "ray 1 of 24");
  await expect(d.locator(".garden-legend")).toContainText("Ray followed");
  // The far side of the circle turns the light away.
  await follow.fill("12");
  await expect(note(d)).toContainText(
    /^Ray 12 of 24 stays 2\.8 mm high\. Its neighbors would cross it [\d.]+ mm behind the curve, where no light goes\./,
  );
  await expect(d.locator(".relief-followed path").first()).toHaveAttribute(
    "d",
    /^M/,
  );
  await expect(
    d.getByRole("img", { name: /^The ray's own height over the surface/ }),
  ).toBeVisible();
  expect((await requests(page)).length).toBe(solid);
});

test("light that stays in the glass says so, and terraces keep the words", async ({
  page,
}) => {
  test.setTimeout(120_000);
  // Out of glass through a round face, past the critical angle near its ends.
  const d = await openLink(
    page,
    { ...rising(), climb: { high: 9.2, levels: 5 } },
    (c) => ({
      ...c,
      kind: "diacaustic",
      nIncident: 1.5,
      nTransmitted: 1,
      lines: 25,
    }),
    { min: "-0.45*pi", max: "0.45*pi" },
  );
  const report = await prepared(d);
  await expect(
    report.locator("li", { hasText: "Rays that stay low" }),
  ).toContainText("are totally reflected");
  await expect(report).toContainText(
    "each ray with a real contact climbs from one to the other in 5 landings.",
  );
  const follow = d.getByLabel("Follow a ray");
  await follow.fill("1");
  await expect(note(d)).toContainText(
    /^Ray 1 of 25 stays 2\.8 mm high\. No light passes the curve here: it is totally reflected\./,
  );
  await follow.fill("13");
  await expect(note(d)).toContainText(
    /^Ray 13 of 25 runs [\d.]+ mm from the curve/,
  );
  await expect(
    d.getByRole("img", { name: /^The ray's smooth climb over the landings/ }),
  ).toBeVisible();
});

test("where no ray has a real contact, Heights says so and another height prepares", async ({
  page,
}) => {
  test.setTimeout(120_000);
  // The left half of the circle alone: sunlight spreads from it.
  const d = await openLink(page, rising(), (c) => ({ ...c, lines: 9 }), {
    min: "0.6*pi",
    max: "1.4*pi",
  });
  const heights = field(d, "Heights");
  await expect(d.getByRole("alert")).toHaveText(
    "Nothing rises here: no ray meets its neighbors ahead of the curve. All 9 would meet their neighbors only behind the curve. Move the light or change the study, or choose another height.",
  );
  await expect(heights).toHaveAttribute("aria-invalid", "true");
  await expect(d.getByRole("button", { name: "Save 3MF ↓" })).toBeDisabled();
  await heights.selectOption("one");
  await expect(d.getByRole("alert")).toHaveCount(0);
  await prepare(d);
  await expect(d.getByRole("button", { name: /^Save 3MF/ })).toBeEnabled();
});

test("a link without a rise opens a caustic at one height, and one with it rises", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await watchRequests(page);
  const { climb: _, ...flat } = rising();
  let d = await openLink(page, flat);
  await prepared(d);
  await expect(field(d, "Heights")).toHaveValue("one");
  expect((await requests(page)).at(-1)).not.toHaveProperty("climb");
  await expect(tilted(d)).toHaveCount(0);
  d = await openLink(page, rising(7));
  await prepared(d);
  await expect(field(d, "Heights")).toHaveValue("centers");
  await expect(field(d, "High rise (mm)")).toHaveValue("7");
  await expect(tilted(d)).toBeVisible();
});

test("a low ray's section has room for the crest it crosses", async ({
  page,
}) => {
  test.setTimeout(120_000);
  // Out of glass, two rays past the critical angle: neither climbs, and each
  // crosses the caustic of the light between them.
  const d = await openLink(
    page,
    rising(),
    (c) => ({
      ...c,
      kind: "diacaustic",
      nIncident: 1.5,
      nTransmitted: 1,
      lines: 2,
    }),
    { min: "-0.3*pi", max: "0.3*pi" },
  );
  await prepared(d);
  await expect(note(d)).toContainText(/^Ray 2 of 2 stays 2\.8 mm high\./);
  const heights = await d
    .locator(".relief-section path")
    .first()
    .evaluate((path: SVGPathElement) => {
      const box = path.getBBox();
      return { top: box.y, bottom: box.y + box.height };
    });
  // The crest's 10.8 mm fill the section's 96 of 100, from the bed up.
  expect(heights.top).toBeCloseTo(4, 3);
  expect(heights.bottom).toBeCloseTo(100, 3);
});

test("a share just short of all of a line reads as a number", async () => {
  const { followedText } = await import("../web/relief/Tilted");
  const { riserOf } = await import("../web/relief/climb");
  const riser = riserOf({
    kind: "curve",
    name: "",
    studies: [presetStudy(cup)],
  } as Parameters<typeof riserOf>[0]);
  const text = (shown: number) =>
    followedText(
      {
        low: 2.8,
        high: 10.8,
        regions: 1,
        walls: 0,
        roles: [{ role: "construction-lines", from: 2.8, to: 10.8 }],
        lines: [
          {
            id: "m0/lines/0",
            role: "construction-lines",
            from: [0, 0],
            to: [1, 0],
            length: 1,
            shown,
            contact: "real",
          },
        ],
        profiles: new Float64Array([2.8, 10.8]),
      },
      0,
      riser,
    );
  // One point of a short ray's 257 shows: 99.6% covered, not all of it.
  expect(text(1 / 257)).toContain("Higher lines cover 99% of it.");
  expect(text(0.44)).toContain("Higher lines cover 56% of it.");
  expect(text(0)).toContain("Higher lines cover all of it.");
});
