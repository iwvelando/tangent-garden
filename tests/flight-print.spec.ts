import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { choosePreset } from "./helpers";
import { wireStudy } from "./study-link-wire";
import { readModel } from "./threemf";
import {
  defaultFlightPhysical,
  flightRun,
  openingFlight,
  remedyText,
  withDiameter,
  withRemedy,
  type FlightPhysical,
} from "../web/paths/flight";
import { pathSolidRequest, spatialPathSource } from "../web/paths/model";
import { spatialPresets } from "../web/spatial/presets";
import { presetStudy, spatialStudy } from "../web/spatial/link";
import { checkSplitWorkspace } from "./workspace-checks";

// Make physical for a vector field's trajectories (#794): the two pieces of
// the catalog through the real worker, a run that must be cut, the changes and
// stretches Go offers, posts, links and a turned phone. The mathematics are
// engine3/flight_test.go's and physical/flight*_test.go's.

const wings = "Two Wings of Chaos";
const preset = (name: string) =>
  spatialPresets.findIndex((p) => p.name === name);
const print = (name: string) =>
  structuredClone(spatialPresets[preset(name)].physical) as FlightPhysical;

const workshop = (page: Page) =>
  page.getByRole("dialog", { name: "A printable flight" });
const field = (w: Locator, name: string) => w.getByLabel(name, { exact: true });
const save = (w: Locator) => w.getByRole("button", { name: /^Save 3MF/ });
async function enter(page: Page, name: string) {
  await page.goto("/?study=3d");
  await choosePreset(page, { label: name });
  await page
    .locator(".app:visible")
    .getByRole("button", { name: "Make physical…" })
    .click();
  const w = workshop(page);
  await expect(w).toBeVisible();
  return w;
}
async function prepared(w: Locator, verdict = /^Validated/) {
  await expect(w.locator(".paths-view")).toHaveAttribute("aria-busy", "false", {
    timeout: 60_000,
  });
  await expect(w.locator(".paths-canvas")).not.toHaveAttribute("data-stale");
  await expect(w.locator(".paths-verdict")).toHaveText(verdict);
}
const prepare = (w: Locator) =>
  w.getByRole("button", { name: /^Prepare (solid|again)$/ }).click();
async function saved(page: Page, w: Locator) {
  const download = page.waitForEvent("download");
  await save(w).click();
  return readModel(await readFile((await (await download).path())!));
}

test("a flight is asked for by its field, seeds and interval, never by drawn points", () => {
  const p = print(wings);
  const { config } = presetStudy(preset(wings));
  const q = pathSolidRequest(spatialPathSource(config)!, p);
  expect(q.sources).toEqual([
    {
      kind: "flight",
      flight: { field: config.field, start: 0, end: 4.5, tilt: [-24, -16] },
    },
  ]);
  expect(q.base).toEqual({ thickness: 4, sink: 3, margin: 4, feet: true });
  expect(q.posts).toEqual(p.posts);
  // Sampling, view and construction never reach it.
  const other = {
    ...config,
    samples: 300,
    lines: 2,
    construction: "developable" as const,
    allPaths: false,
  };
  expect(pathSolidRequest(spatialPathSource(other)!, p)).toEqual(q);
  // Posts need the disk; without it they wait in the settings.
  const { base: _, ...bare } = p;
  expect(pathSolidRequest(spatialPathSource(config)!, bare)).not.toHaveProperty(
    "posts",
  );
  // Another curve that kept them prints none of them.
  const knot = pathSolidRequest(
    spatialPathSource(spatialPresets[0].config)!,
    p,
  );
  expect(knot).not.toHaveProperty("posts");
  expect(knot.sources[0]).not.toHaveProperty("flight");
});

test("a flight opens on what its run has: to the first stop, without seeds that rest", () => {
  const f = { ...spatialPresets[preset(wings)].config.field, min: 1, max: 9 };
  f.seeds = [f.seeds[0], f.seeds[0], f.seeds[0]];
  const run = flightRun(f, {
    ends: [
      { time: 9, reason: "end", point: null, steps: 9 },
      { time: 7.123456789012, reason: "escape", point: null, steps: 9 },
      { time: 9, reason: "end", point: null, steps: 9 },
    ],
    resting: [false, false, true],
  });
  const p = defaultFlightPhysical(run);
  expect(p.omit).toEqual(["flight/3"]);
  expect(p.flight.start).toBe(1);
  // Short of the stop, by less than a millionth of the run, in few digits.
  expect(p.flight.end).toBeLessThanOrEqual(7.123456789012);
  expect(7.123456789012 - p.flight.end).toBeLessThan(1e-5);
  expect(String(p.flight.end).length).toBeLessThan(10);
  // Kept settings stay while the run still holds them, and only then.
  const kept = { ...p, size: 77, flight: { ...p.flight, start: 2, end: 3 } };
  expect(openingFlight(kept, run)).toBe(kept);
  expect(openingFlight(kept, { ...run, min: 4 }).size).toBe(180);
  expect(openingFlight({ ...kept, flight: undefined }, run).size).toBe(180);
  // Seeds deleted from the study can leave only ones the print had left out,
  // and one seed alone has no list to bring it back from: it is printed.
  const one = flightRun({ ...f, seeds: [f.seeds[0]] });
  const alone = openingFlight({ ...kept, omit: ["flight/1"] }, one);
  expect(alone).not.toHaveProperty("omit");
  expect(alone.size).toBe(77);
  expect(openingFlight({ ...kept, omit: ["flight/1"] }, run).omit).toEqual([
    "flight/1",
  ]);
});

test("a change takes along the disk and posts that follow it, and says which posts go", () => {
  const p = print(wings);
  const to = {
    start: 0,
    end: 4.5,
    size: 180,
    diameter: 4,
    omit: null,
  };
  const thin = withRemedy(p, to);
  expect(thin.base).toEqual({ thickness: 3, sink: 2, margin: 4, feet: true });
  expect(thin.posts!.map((q) => q.diameter)).toEqual([4, 4]);
  // A disk or a post given its own size keeps it, no wider than the tube.
  const own = {
    ...p,
    base: { ...p.base!, sink: 1 },
    posts: [{ ...p.posts![0], diameter: 3 }, p.posts![1]],
  };
  expect(withDiameter(own, 4).base).toEqual(own.base);
  expect(withDiameter(own, 4).posts!.map((q) => q.diameter)).toEqual([3, 4]);
  expect(withDiameter(own, 2).posts!.map((q) => q.diameter)).toEqual([2, 2]);
  // The second post stands at t = 3.691.
  const shorter = { ...to, kind: "end" as const, end: 3, diameter: 6 };
  expect(remedyText(shorter, p)).toBe("End at t = 3, without post 2");
  expect(withRemedy(p, shorter).posts).toEqual([p.posts![0]]);
  expect(withRemedy(p, shorter).flight).toEqual({
    start: 0,
    end: 3,
    tilt: [-24, -16],
  });
  expect(
    remedyText({ ...to, kind: "omit", end: 3.2, omit: ["flight/2"] }, p),
  ).toBe("Leave out seed 2 and end at t = 3.2, without post 2");
});

test("a link carries a flight, and one made before flights printed opens without", () => {
  const study = presetStudy(preset(wings));
  expect(spatialStudy(JSON.parse(JSON.stringify(study))).physical).toEqual(
    print(wings),
  );
  const { physical: _, ...older } = study;
  expect(spatialStudy(older)).not.toHaveProperty("physical");
  for (const [change, says] of [
    [{ flight: { start: 0, end: 4.5, tilt: [0, 400] } }, "flight.tilt[1]"],
    [{ flight: { start: 0, tilt: [0, 0] } }, "flight.end"],
    [{ posts: [{ member: "x".repeat(65), t: 1, diameter: 6 }] }, "member"],
    [{ posts: Array(25).fill(print(wings).posts![0]) }, "posts"],
  ] as const)
    expect(() =>
      spatialStudy({ ...study, physical: { ...print(wings), ...change } }),
    ).toThrow(says);
});

test("Two Wings of Chaos opens on its recipe, saves, and refuses an interval past its run", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const w = await enter(page, wings);
  await prepared(w);
  await expect(field(w, "End (time)")).toHaveValue("4.5");
  await expect(field(w, "Tilt about x (°)")).toHaveValue("-24");
  await expect(field(w, "Post 2 at (time)")).toHaveValue("3.691");
  const report = w.getByRole("list", { name: "From the flow to the solid" });
  await expect(report).toContainText("Path error: the tube's centerline");
  await expect(report).toContainText("Solver's own error: the replay lies");
  const model = await saved(page, w);
  // The tube, its disk and two posts, each closed on its own.
  expect(model.parts).toBe(4);
  expect(model.bodies).toBe(4);
  expect(Math.max(...model.size)).toBeCloseTo(180, 0);
  expect(model.settings.sources).toEqual([
    {
      kind: "flight",
      flight: {
        field: presetStudy(preset(wings)).config.field,
        start: 0,
        end: 4.5,
        tilt: [-24, -16],
      },
    },
  ]);
  expect(model.settings.posts).toHaveLength(2);

  // A time the run never reaches is refused under its field.
  await field(w, "End (time)").fill("5");
  await prepare(w);
  const end = w.locator(".field").filter({ hasText: "End (time)" });
  await expect(end.locator(".field-error")).toHaveText(
    "End must be at most the run's own end, t = 4.5.",
  );
  await expect(save(w)).toBeDisabled();
  // A stop before a post says so under the post, which stays where it was.
  await field(w, "End (time)").fill("3");
  await prepare(w);
  await expect(
    w
      .locator(".field")
      .filter({ hasText: "Post 2 at (time)" })
      .locator(".field-error"),
  ).toHaveText("Post 2 must stand between t = 0 and 3.");
  await w.getByRole("button", { name: "Remove post 2" }).click();
  await expect(field(w, "Post 1 at (time)")).toHaveValue("0.235");
  await prepare(w);
  await prepared(w);

  // The advice stands under the interval it is about.
  const advice = w.locator(".flight-advice");
  await expect(advice).toContainText("this flight can run to t = 4.5");
  // Another post goes where it helps most, once the solid is prepared.
  await w.getByRole("button", { name: "Add a post" }).click();
  await expect(field(w, "Post 2 at (time)")).toHaveValue(/^[\d.]+$/, {
    timeout: 30_000,
  });
  await expect(save(w)).toBeDisabled();
  await prepare(w);
  await prepared(w);
  expect((await saved(page, w)).parts).toBe(4);

  // Returning keeps the settings; choosing the example again restores its own.
  await w.getByRole("button", { name: "Return to study" }).click();
  await page
    .locator(".app:visible")
    .getByRole("button", { name: "Make physical…" })
    .click();
  await expect(field(workshop(page), "End (time)")).toHaveValue("3");
  await workshop(page).getByRole("button", { name: "Return to study" }).click();
  await choosePreset(page, { label: "One turn of a vortex" });
  await choosePreset(page, { label: wings });
  await page
    .locator(".app:visible")
    .getByRole("button", { name: "Make physical…" })
    .click();
  await expect(field(workshop(page), "End (time)")).toHaveValue("4.5");
});

// Go reads an entry a moment after it is typed, and a post's fields are known
// by its number: removing one waits for what is still being read.
test("removing a post while its time is being read leaves the other as it was", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const w = await enter(page, wings);
  await prepared(w);
  const typeAndRemove = (n: number, text: string) =>
    w.evaluate(
      (dialog, { n, text }) => {
        const button = [...dialog.querySelectorAll("button")].find(
          (b) => b.textContent === `Remove post ${n}`,
        )!;
        const input = button
          .closest(".flight-post")!
          .querySelector<HTMLInputElement>("input")!;
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )!.set!.call(input, text);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        button.click();
      },
      { n, text },
    );
  await typeAndRemove(1, "2");
  await expect(field(w, "Post 2 at (time)")).toHaveCount(0);
  await prepare(w);
  await expect(field(w, "Post 1 at (time)")).toHaveValue("3.691");
  await prepared(w);
  // The last one goes the same way.
  await typeAndRemove(1, "2");
  await expect(field(w, "Post 1 at (time)")).toHaveCount(0);
  await prepare(w);
  await prepared(w);
  expect((await saved(page, w)).settings).not.toHaveProperty("posts");
});

test("a run that tangles is told at once what keeps it apart, and saves marked as not validated", async ({
  page,
}) => {
  test.setTimeout(150_000);
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (v: string) => void ((window as any).copied = v),
      },
    }),
  );
  const w = await enter(page, "Lorenz's two wings");
  // The advice comes while the whole tangle is still being built.
  const ways = w.getByRole("list", { name: "Ways to keep it apart" });
  await expect(ways).toBeVisible({ timeout: 30_000 });
  await expect(w.locator(".paths-view")).toHaveAttribute("aria-busy", "true");
  await expect(save(w)).toBeDisabled();
  // So can a search of the run, which needs no solid.
  await expect(
    w.getByRole("button", { name: "Find stretches that stay apart" }),
  ).toBeEnabled();
  // An edit leaves it where it is, so that nothing moves, but out of use.
  const place = await ways.boundingBox();
  await field(w, "End (time)").fill("29");
  await expect(ways.getByRole("button").first()).toBeDisabled();
  expect((await ways.boundingBox())!.y).toBe(place!.y);
  await field(w, "End (time)").fill("30");
  await expect(ways.getByRole("button").first()).toBeEnabled();
  // Choosing one replaces the build under way.
  await ways.getByRole("button", { name: /^Leave out seed 2 and end/ }).click();
  await prepared(w);
  await expect(
    w.getByRole("list", { name: "Seeds" }).getByRole("checkbox").nth(1),
  ).not.toBeChecked();
  await expect(save(w)).toBeEnabled();
  await expect(ways).toHaveCount(0);

  // A thicker tube closes a pass: marked and named, and still saved, as every
  // other solid here is, saying that it is not validated.
  await field(w, "Tube diameter (mm)").fill("7");
  await prepare(w);
  await prepared(w, /^Not validated: .*strands of one curve/);
  await expect(w.locator(".paths-mark.self").first()).toBeAttached();
  await expect(save(w)).toHaveText("Save 3MF (not validated) ↓");
  await expect(ways).toBeVisible();
  const download = page.waitForEvent("download");
  await save(w).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe(
    "lorenz-s-two-wings-180mm-not-validated.3mf",
  );
  const fused = readModel(await readFile((await file.path())!));
  expect(fused.settings.diameter).toBe(7);
  await expect(
    w.getByRole("button", { name: "Print a detail…" }),
  ).toBeEnabled();

  // The run's own stretches: a search can be stopped, and one of them prints.
  const find = w.getByRole("button", {
    name: "Find stretches that stay apart",
  });
  await find.click();
  await w.getByRole("button", { name: "Stop searching" }).click();
  await expect(find).toBeEnabled();
  await find.click();
  const stretch = w
    .getByRole("list", { name: "Stretches that stay apart" })
    .getByRole("button")
    .first();
  await stretch.click({ timeout: 60_000 });
  await prepared(w);
  await expect(stretch).toHaveAttribute("aria-pressed", "true");
  const end = await field(w, "End (time)").inputValue();
  // Another tube has other stretches: these are gone with the edit.
  await field(w, "Size (mm)").fill("150");
  await expect(stretch).toHaveCount(0);

  // The link reopens the flight as it stands.
  await w.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).copied))
    .toBeTruthy();
  const link: string = await page.evaluate(() => (window as any).copied);
  expect(wireStudy(new URL(link).hash.slice(3)).physical).toMatchObject({
    open: true,
    size: 150,
    diameter: 7,
    omit: ["flight/2"],
    flight: { end: Number(end), tilt: [0, 0] },
  });
  await page.goto("/");
  await page.goto(link);
  await expect(field(workshop(page), "End (time)")).toHaveValue(end);
  await expect(field(workshop(page), "Size (mm)")).toHaveValue("150");
});

test("a paused drawing offers the time it reached as the end", async ({
  page,
}) => {
  test.setTimeout(30_000);
  await page.goto("/?study=3d");
  await choosePreset(page, { label: wings });
  const app = page.locator(".app:visible");
  await app
    .getByRole("button", { name: "Play animation", exact: true })
    .click();
  await app.getByRole("button", { name: "Pause", exact: true }).click();
  const scrub = app.getByRole("slider", {
    name: "Animation progress",
    exact: true,
  });
  await scrub.fill("0.5");
  await expect(page.locator(".app:visible .spatial-stage")).toHaveAttribute(
    "data-progress",
    "0.5",
  );
  await page
    .locator(".app:visible")
    .getByRole("button", { name: "Make physical…" })
    .click();
  const w = workshop(page);
  await w
    .getByRole("button", { name: "End where the drawing stopped, t = 2.25" })
    .click();
  await expect(field(w, "End (time)")).toHaveValue("2.25");
});

// A phone turned while the workshop is open: everything stays in reach and the
// drawing keeps its proportions without a touch.
test("turning a phone redraws the flight and leaves nothing out of reach", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const w = await enter(page, "One turn of a vortex");
  await prepared(w);
  const shape = () =>
    w.locator(".paths-canvas").evaluate((c: HTMLCanvasElement) => ({
      css: c.clientWidth / c.clientHeight,
      drawn: c.width / c.height,
      wide: c.width / c.clientWidth,
    }));
  const upright = await shape();
  expect(upright.drawn).toBeCloseTo(upright.css, 1);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect
    .poll(async () => {
      const s = await shape();
      return Math.abs(s.drawn - s.css) < 0.02 && s.wide === upright.wide;
    })
    .toBe(true);
  await checkSplitWorkspace(page, w, {
    back: w.getByRole("button", { name: "Return to study", exact: true }),
    drawings: w.locator(".paths-canvas"),
    aspect: 4 / 3,
    least: 130,
    inView: [],
    first: w.locator(".workspace-panel :is(input, select)").first(),
  });
  const last = w.locator("summary", { hasText: "Construction and work" });
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  // The page itself never scrolls behind it.
  expect(await page.evaluate(() => document.documentElement.scrollTop)).toBe(0);
});
