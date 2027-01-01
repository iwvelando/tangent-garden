import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { deflateRawSync } from "node:zlib";
import { choosePreset } from "./helpers";
import { readModel } from "./threemf";
import {
  defaultFamilyPhysical,
  familyEntry,
  familyRemedyText,
  openingFamily,
  withFamilyRemedy,
  withTies,
  type FamilyPhysical,
} from "../web/paths/family";
import {
  defaultPathPhysical,
  pathProblem,
  pathSolidRequest,
  spatialPathSource,
} from "../web/paths/model";
import { turnBasis, turnToward } from "../web/paths/viewer";
import { spatialPresets } from "../web/spatial/presets";
import { presetStudy, spatialStudy } from "../web/spatial/link";
import { spatialFamilyDefaults } from "../web/spatial/family";

// Make physical for a spatial engraving (#796): the catalog's knots through the
// real worker, the changes Go offers, one member against the rest, slots that
// cannot print, links old and new. The geometry is physical/family_test.go's.

const remembers = "A knot remembers";
const index = spatialPresets.findIndex((p) => p.name === remembers);
const print = () =>
  structuredClone(spatialPresets[index].physical) as FamilyPhysical;
const entry = () => {
  const s = presetStudy(index);
  return familyEntry(s.config, s.family)!;
};

const workshop = (page: Page) =>
  page.getByRole("dialog", { name: "A printable family" });
const field = (w: Locator, name: string) => w.getByLabel(name, { exact: true });
const make = (page: Page) =>
  page
    .locator(".app:visible")
    .getByRole("button", { name: "Make physical…" })
    .click();
const link = (study: unknown) =>
  `/#s=${deflateRawSync(JSON.stringify({ v: 1, notebook: "3d", study })).toString("base64url")}`;
async function prepared(w: Locator, verdict = /^Validated/) {
  await expect(w.locator(".paths-view")).toHaveAttribute("aria-busy", "false", {
    timeout: 60_000,
  });
  await expect(w.locator(".paths-canvas")).not.toHaveAttribute("data-stale");
  await expect(w.locator(".paths-verdict")).toHaveText(verdict);
}
const prepare = (w: Locator) =>
  w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
async function saved(page: Page, button: Locator) {
  const download = page.waitForEvent("download");
  await button.click();
  const file = await download;
  return {
    name: file.suggestedFilename(),
    ...readModel(await readFile((await file.path())!)),
  };
}
const save = (w: Locator) => w.getByRole("button", { name: /^Save 3MF/ });

test("a family is asked for by its curve and the engraving's own values", () => {
  const s = presetStudy(index);
  const f = familyEntry(s.config, s.family)!;
  expect(f.values).toHaveLength(16);
  expect([f.values[0], f.values[15], f.selected, f.noun]).toEqual([
    0.15,
    1.3,
    7,
    "knot",
  ]);
  const q = pathSolidRequest(f.source, print());
  const { radius, tube, p, q: turns } = s.config;
  expect(q.sources).toEqual([
    {
      kind: "family",
      family: {
        spatial: { format: "torus", radius, tube, p, q: turns },
        target: "tube",
        values: f.values,
        meet: "apart",
        ties: { count: 3, diameter: 3 },
      },
      omit: print().omit,
    },
  ]);
  // Constructions, layers and sampling never reach it, nor what is selected.
  const other = {
    ...s.config,
    construction: "none" as const,
    samples: 90,
    lines: 2,
  };
  expect(
    pathSolidRequest(
      familyEntry(other, { ...s.family!, selected: 0 })!.source,
      print(),
    ),
  ).toEqual(q);
  // A reversed range keeps the engraving's order.
  expect(
    familyEntry(s.config, { ...s.family!, from: 1.3, to: 0.15 })!.values,
  ).toEqual([...f.values].reverse());
  // No family where the engraving shows none, or shows a surface's grids.
  expect(familyEntry(s.config, undefined)).toBeUndefined();
  expect(familyEntry(s.config, { ...s.family!, enabled: false })).toBe(
    undefined,
  );
  expect(familyEntry(s.config, { ...s.family!, count: 1 })).toBeUndefined();
  const bent = spatialPresets.find(
    (p) => p.name === "A surface remembers its bending",
  )!;
  expect(familyEntry(bent.config, bent.family)).toBeUndefined();
});

test("an older link prints the study's own curve, and a new one its family", () => {
  const study = presetStudy(index);
  expect(spatialStudy(JSON.parse(JSON.stringify(study))).physical).toEqual(
    print(),
  );
  // Opened by a link from before families printed: the curve, by the request it
  // always made.
  const older = { ...defaultPathPhysical("spatial"), size: 90, open: true };
  const { open: _, ...kept } = older;
  const own = openingFamily(older, entry());
  expect(own.family.print).toBe("curve");
  expect(pathSolidRequest(spatialPathSource(study.config)!, own)).toEqual(
    pathSolidRequest(spatialPathSource(study.config)!, kept),
  );
  // Kept with a study but not opened, they gain the family that is shown.
  expect(openingFamily(kept, entry())).toMatchObject({
    size: 90,
    family: { print: "members", meet: "apart" },
  });
  expect(openingFamily(undefined, entry())).toEqual(defaultFamilyPhysical());
  // Members left out stay so, unless a smaller family has lost all the rest.
  expect(openingFamily(print(), entry()).omit).toEqual(print().omit);
  const two = { ...entry(), values: [1, 2] };
  const gone = { ...print(), omit: ["family/1", "family/2"] };
  expect(openingFamily(gone, two)).not.toHaveProperty("omit");
  for (const [change, says] of [
    [{ print: "both" }, "family.print"],
    [{ meet: "melt" }, "family.meet"],
    [{ ties: { count: 2.5, diameter: 3 } }, "family.ties.count"],
    [{ ties: { count: 361, diameter: 3 } }, "family.ties.count"],
    [{ ties: { count: 2 } }, "family.ties.diameter"],
  ] as const)
    expect(() =>
      spatialStudy({
        ...study,
        physical: { ...print(), family: { ...print().family, ...change } },
      }),
    ).toThrow(says);
});

test("a change takes along the ties and disk, and reads as what it keeps", () => {
  const p = print();
  const slots = entry().values.map((value, i) => ({
    id: `family/${i + 1}`,
    label: `Knot ${i + 1}`,
    value,
    status: p.omit!.includes(`family/${i + 1}`)
      ? ("omitted" as const)
      : ("printed" as const),
  }));
  const to = { step: 0, omit: p.omit!, size: 180, diameter: 2.4 };
  const thin = withFamilyRemedy(p, { ...to, kind: "diameter" });
  expect([thin.diameter, thin.base!.sink, thin.family.ties!.diameter]).toEqual([
    2.4, 2, 2.4,
  ]);
  const say = (m: Parameters<typeof familyRemedyText>[0]) =>
    familyRemedyText(m, p, entry(), slots);
  expect(say({ ...to, kind: "diameter" })).toBe("Thin the tube to 2.4 mm");
  const half = [...p.omit!, "family/4", "family/10", "family/16"];
  expect(say({ ...to, kind: "omit", step: 2, omit: half })).toBe(
    "Keep every 2nd knot: 1, 7 and 13",
  );
  expect(
    say({ ...to, kind: "omit", step: 1, omit: [...p.omit!, "family/1"] }),
  ).toBe("Leave out knot 1");
  // None is no ties; a width of their own survives another count.
  expect(withTies(p, 0).family).not.toHaveProperty("ties");
  expect(withTies(p, 5).family.ties).toEqual({ count: 5, diameter: 3 });
  expect(withTies(withTies(p, 0), 2).family.ties!.diameter).toBe(4);
  expect(pathProblem(withTies(p, NaN))).toEqual({
    field: "sources.0.family.ties.count",
    message: "Ties must be a whole number from 0 to 360.",
  });
});

test("turning to a gap looks along the direction Go names", () => {
  for (const [x, y, z] of [
    [0.6, 0, 0.8],
    [-0.36, 0.48, 0.8],
    [0, -1, 0],
    [0.48, 0.64, -0.6],
  ]) {
    const { back } = turnBasis(turnToward([x, y, z], 1), true);
    expect(back[0]).toBeCloseTo(x, 9);
    expect(back[1]).toBeCloseTo(y, 9);
    expect(back[2]).toBeCloseTo(z, 9);
  }
});

test("the catalog's knots open tied on a disk, save by name, and show one against the rest", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("/?study=3d");
  await choosePreset(page, { label: remembers });
  await make(page);
  const w = workshop(page);
  await prepared(w);
  const report = w.getByRole("list", {
    name: "From the engraving to the solid",
  });
  await expect(report).toContainText(
    "6 of 16 print, from knot 1 (tube radius 0.15) to knot 16 (1.3)",
  );
  await expect(report).toContainText("15 rods at t = 1.571, 3.665, 5.76");
  const model = await saved(page, save(w));
  // Six knots, the disk and fifteen rods, each closed on its own, in order.
  expect(model.parts).toBe(22);
  expect(model.bodies).toBe(22);
  expect(Math.max(...model.size)).toBeCloseTo(180, 0);
  expect(model.settings.sources[0].family.values).toEqual(entry().values);

  // Two neighbors, seen apart: the drawing turns, and only they keep an ink.
  const gaps = w.getByRole("list", { name: "Gaps between neighbors" });
  await expect(gaps.getByRole("button")).toHaveCount(5);
  await expect(gaps.getByRole("button").first()).toContainText(
    /^Knots 1 and 41\.7\d mm, linked 6 times$/,
  );
  const shot = () =>
    w
      .locator(".paths-canvas")
      .evaluate((c: HTMLCanvasElement) => c.toDataURL().length);
  const before = await shot();
  await gaps.getByRole("button", { name: /^Knots 7 and 10/ }).click();
  await expect(w.locator(".paths-mark.seen")).toHaveCount(1);
  const legend = w.getByRole("list", { name: "Pieces" });
  await expect(legend).toContainText("Knot 7");
  await expect(legend).toContainText("Knot 10");
  await expect.poll(shot).not.toBe(before);
  // Following one drops the other and the mark.
  await field(w, "Follow").selectOption("family/16");
  await expect(w.locator(".paths-mark.seen")).toHaveCount(0);
  await expect(legend).toContainText("Knot 16");
  await expect(legend).not.toContainText("Knot 10");

  // Untied and off the disk, each knot can be saved alone, at its own size.
  await expect(w.getByRole("group", { name: "Save one knot" })).toHaveCount(0);
  await field(w, "Ties").fill("0");
  await expect(save(w)).toBeDisabled();
  await w.getByLabel("Stand on a disk base").uncheck();
  await prepare(w);
  await prepared(w);
  const one = w
    .getByRole("group", { name: "Save one knot" })
    .getByRole("button", { name: "Knot 4" });
  const alone = await saved(page, one);
  expect(alone.name).toBe("a-knot-remembers-180mm-knot-4.3mf");
  expect([alone.parts, alone.bodies]).toEqual([1, 1]);
  // The knot of tube radius 0.38, as wide as it is beside the largest's 1.3.
  const { radius } = presetStudy(index).config;
  const wide = (tube: number) => {
    const y = Array.from({ length: 20_000 }, (_, i) => {
      const t = (i * Math.PI) / 10_000;
      return (radius + tube * Math.cos(3 * t)) * Math.sin(2 * t);
    });
    return y.reduce((m, v) => Math.max(m, v)) * 2;
  };
  expect(Math.max(...alone.size)).toBeCloseTo(
    4 + (176 * wide(0.38)) / wide(1.3),
    0,
  );
  // The workshop keeps the whole solid it had.
  await expect(save(w)).toBeEnabled();
  expect((await saved(page, save(w))).parts).toBe(6);

  // Each tie field takes a constant to its own setting, and refuses a variable
  // under itself.
  await field(w, "Ties").fill("2");
  const start = field(w, "First tie at (t)"),
    width = field(w, "Tie width (mm)");
  await expect(width).toHaveValue("4");
  for (const [input, name] of [
    [start, "First tie at (t)"],
    [width, "Tie width (mm)"],
  ] as const)
    for (const v of ["t", "x", "a"]) {
      await input.fill(v);
      await expect(
        w.locator(".field").filter({ hasText: name }).locator(".field-error"),
      ).toBeVisible();
      await expect(w.locator(".field-error")).toHaveCount(1);
      await input.fill(name === "Tie width (mm)" ? "5/2" : "pi/2");
      await expect(w.locator(".field-error")).toHaveCount(0);
    }
  await prepare(w);
  await prepared(w);
  const tied = await saved(page, save(w));
  expect(tied.settings.sources[0].family.ties).toEqual({
    count: 2,
    start: Math.PI / 2,
    diameter: 2.5,
  });
  // A tie or base field still being read when the ties and disk go stays gone
  // with them.
  const disk = w.getByLabel("Stand on a disk base");
  await disk.check();
  await expect(field(w, "Base margin (mm)")).toBeVisible();
  await w.evaluate((dialog) => {
    const enter = (label: string, value: string) => {
      const input = [...dialog.querySelectorAll("label")]
        .find((l) => l.textContent === label)!
        .closest(".field")!
        .querySelector("input")!;
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };
    enter("First tie at (t)", "pi/3");
    enter("Tie width (mm)", "3/2");
    enter("Ties", "0");
    enter("Base margin (mm)", "5/2");
    [...dialog.querySelectorAll("label")]
      .find((l) => l.textContent === "Stand on a disk base")!
      .querySelector("input")!
      .click();
  });
  await expect(start).toHaveCount(0);
  await expect(w.getByRole("button", { name: /^Prepare/ })).toBeEnabled();
  await expect(disk).not.toBeChecked();
  await expect(field(w, "Ties")).toHaveValue("0");
  await field(w, "Ties").fill("2");
  await expect(width).toHaveValue("4");
  // Empty again finds its own place.
  await start.fill("");
  await expect(w.locator(".field-error")).toHaveCount(0);
  await field(w, "Ties").fill("0");

  // Returning keeps the settings; the study's engraving is as it was.
  await w.getByRole("button", { name: "Return to study" }).click();
  await expect(
    page.getByLabel("Finite engraving", { exact: true }),
  ).toBeChecked();
  await make(page);
  await expect(field(workshop(page), "Ties")).toHaveValue("0");
});

test("a crowded family is offered what keeps it apart, and a canceled one comes back", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const study = presetStudy(index);
  const physical = {
    ...defaultFamilyPhysical(),
    open: true,
  };
  await page.goto(link({ ...study, physical }));
  const w = workshop(page);
  await prepared(w, /^Not validated: clearance between curves/);
  const ways = w.getByRole("list", { name: "Ways to keep them apart" });
  await expect(ways.getByRole("button")).toHaveText([
    "Keep every 3rd knot: 1, 4, 7, 10, 13 and 16",
  ]);
  // An edit leaves the offer in place, out of use, and a build can be stopped.
  await field(w, "Clearance (mm)").fill("1.2");
  await expect(ways.getByRole("button")).toBeDisabled();
  await prepare(w);
  await w.getByRole("button", { name: "Cancel" }).click();
  await expect(w.locator(".paths-canvas")).toHaveAttribute(
    "data-stale",
    "true",
  );
  await field(w, "Clearance (mm)").fill("1");
  await expect(ways.getByRole("button")).toBeEnabled();
  await ways.getByRole("button").click();
  await prepared(w);
  await expect(
    w.getByRole("checkbox", { name: /^Knot 2 ·/ }),
  ).not.toBeChecked();
  // The study's own knot is still there to print, alone.
  await field(w, "Print").selectOption("curve");
  // Which offers no knots to choose among, even before it is prepared.
  await expect(w.getByRole("checkbox", { name: /^Knot/ })).toHaveCount(0);
  await prepare(w);
  await prepared(w);
  const model = await saved(page, save(w));
  expect(model.settings.sources[0].kind).toBe("spatial");
  expect(model.parts).toBe(1);
});

test("a member with no curve keeps its place, and overlapping members join when asked", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const study = presetStudy(0);
  study.config.format = "parametric";
  study.config.construction = "none";
  // The middle value has no square root, and the other two share six points.
  study.config.curve = {
    ...study.config.curve,
    x: "(2+cos(3*t))*cos(2*t)",
    y: "(2+cos(3*t))*sin(2*t)",
    z: "(0.6+sqrt((a-1)^2-0.01)*0+a/2)*sin(3*t)",
    a: 0,
    min: 0,
    max: 2 * Math.PI,
  };
  const family = {
    ...spatialFamilyDefaults(study.config, "a"),
    enabled: true,
    from: 0,
    to: 2,
    count: 3,
    selected: 2,
    width: 1,
  };
  await page.goto(
    link({
      ...study,
      family,
      physical: { ...defaultFamilyPhysical(), open: true },
    }),
  );
  const w = workshop(page);
  await prepared(w, /^Not validated/);
  const middle = w.getByRole("checkbox", { name: /^Curve 2 ·/ });
  await expect(middle).toBeDisabled();
  await expect(w.locator(".paths-pieces li").nth(1)).toContainText(
    "no valid point",
  );
  await expect(
    w.getByRole("list", { name: "From the engraving to the solid" }),
  ).toContainText(
    "2 of 3 print, from curve 1 (a 0) to curve 3 (2); curve 2 cannot print whole",
  );
  await expect(
    w.getByRole("list", { name: "Gaps between neighbors" }),
  ).toContainText("Curves 1 and 3overlapping");
  await field(w, "Where tubes overlap").selectOption("join");
  await prepare(w);
  await prepared(w);
  await expect(
    w.getByRole("list", { name: "Gaps between neighbors" }),
  ).toContainText("Curves 1 and 3joined");
  expect((await saved(page, save(w))).parts).toBe(1);
  // Looked at, the two are one piece in one ink, and the legend says so.
  await w
    .getByRole("list", { name: "Gaps between neighbors" })
    .getByRole("button")
    .click();
  const swatches = w
    .getByRole("list", { name: "Pieces" })
    .locator("li", { hasText: /^Curve/ })
    .locator(".paths-swatch");
  await expect(swatches).toHaveCount(2);
  const inks = await swatches.evaluateAll((all) =>
    all.map((e) => getComputedStyle(e).backgroundColor),
  );
  expect(inks[1]).toBe(inks[0]);
  // Ties with no room for them are refused under their own field.
  await field(w, "Ties").fill("361");
  await expect(
    w.locator(".field").filter({ hasText: /^Ties/ }).locator(".field-error"),
  ).toHaveText("Ties must be a whole number from 0 to 360.");
});
