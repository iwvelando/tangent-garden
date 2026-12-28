import { test, expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { presetStudy } from "../web/planar-link";
import {
  historyProblem,
  offered,
  openingHistory,
  outlineText,
  settledHistory,
  stageText,
  type History,
  type HistoryReport,
} from "../web/relief/history";
import { openingBands } from "../web/relief/colors";
import {
  defaultRelief,
  reliefRequest,
  type ReliefPhysical,
} from "../web/relief/model";
import {
  defaultShorten,
  loopRelief,
  shortenRequest,
  type ShortenStudy,
} from "../web/shorten/model";
import { writeStudyLink } from "../web/study-link";
import { wireStudy } from "./study-link-wire";
import { readModel, unzip } from "./threemf";

// A shrinking loop's outlines on a plaque (#783): the way in from its flow and
// back, the forms, what cannot be filled and what is offered instead, the two
// files, the wait for a drawn loop, and what a link carries. The outlines, their
// nesting and the solids are engine/shorten's and physical/history_test.go's.

const relief = (page: Page) =>
  page.getByRole("dialog", { name: "A printable relief" });
const flow = (page: Page) =>
  page.getByRole("dialog", { name: "Curves that smooth themselves" });
const field = (d: Locator, label: string) =>
  d.getByLabel(label, { exact: true });
const reverse = (d: Locator) =>
  d.getByRole("button", { name: "Reverse the climb" });
const asking = (d: Locator) =>
  d.getByRole("button", { name: /^Prepare (solid|again)$/ });
const verdict = (d: Locator) => d.locator(".lace-workshop-verdict");
const passes = "Validated: every required check passes.";
async function prepared(d: Locator) {
  await expect(d.locator(".lace-workshop-view")).toHaveAttribute(
    "aria-busy",
    "false",
    { timeout: 90_000 },
  );
  await expect(
    d.locator(".lace-workshop-controls").getByRole("status"),
  ).toContainText("Prepared");
  return d.getByRole("region", { name: "Solid report" });
}
// The relief requests sent, and how often the workers told of following a loop.
const watch = (page: Page) =>
  page.addInitScript(() => {
    const seen: unknown[] = ((window as any).__reliefs = []);
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (m: any, ...rest: any[]) {
      if (m?.planarSolid) {
        seen.push(structuredClone(m.planarSolid));
        if (!(this as any).__heard) {
          (this as any).__heard = true;
          this.addEventListener("message", (e: MessageEvent) => {
            if (e.data?.progress)
              ((window as any).__stages ??= []).push(e.data.progress);
          });
        }
      }
      return (post as any).call(this, m, ...rest);
    };
  });
const requests = (page: Page) =>
  page.evaluate(() => (window as any).__reliefs as any[]);
const stages = (page: Page) =>
  page.evaluate(() => {
    const all = (window as any).__stages ?? [];
    (window as any).__stages = [];
    return (all as { name: string }[]).map((s) => s.name);
  });
const save = async (page: Page, d: Locator, name: RegExp) => {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    d.getByRole("button", { name }).click(),
  ]);
  return {
    file: readFileSync(await download.path()),
    name: download.suggestedFilename(),
  };
};
const open = async (
  page: Page,
  shorten: Partial<ShortenStudy>,
  physical?: ReliefPhysical,
) => {
  await page.goto(
    `/?study=2d#s=${await writeStudyLink("2d", {
      ...presetStudy(0),
      shorten: {
        ...defaultShorten,
        ...shorten,
        ...(physical && { physical: { ...physical, open: true } }),
      },
    })}`,
  );
  return physical ? relief(page) : flow(page);
};

test("the flower's example opens in its filaments, saves both files, and returns to the flow", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  await gallery.getByRole("searchbox").fill("flower remembers");
  await gallery.locator('[data-relief-example="1"]').click();
  const d = relief(page);
  const report = await prepared(d);
  await expect(verdict(d)).toHaveText(passes);
  await expect(field(d, "Form")).toHaveValue("ridges");
  await expect(d.getByLabel("Assign filaments", { exact: true })).toBeChecked();
  for (const gone of ["Treatment", "Lines", "Face down"])
    await expect(field(d, gone)).toHaveCount(0);
  await expect(report).toContainText(
    "6 outlines, from the loop itself at 2.8 mm to t = 0.96 T at 10.8 mm, an even step apart.",
  );
  await expect(d.getByTestId("history-nesting")).toHaveText(
    /^Outlines 1 and 2 cross: 34% of the later one lies outside the earlier, by up to 5\.9\d mm\. Ridges show both; they cannot be filled\.$/,
  );
  // An outline followed, drawn dashed where higher ones cover it.
  await expect(d.getByTestId("followed-member")).toHaveText(
    /^Outline 1 of 6, the loop itself, stands 2\.8 mm high and encloses as much as a circle [\d.]+ mm in radius\. Higher outlines cover [\d.]+% of it\.$/,
  );
  await expect(d.locator(".relief-followed path")).toHaveCount(2);
  await d.getByLabel("Follow an outline").fill("6");
  await expect(d.getByTestId("followed-member")).toHaveText(
    /^Outline 6 of 6, t = 0\.96 T, stands 10\.8 mm high .* No higher outline crosses it\.$/,
  );

  const changes = d
    .getByRole("list", { name: "Each color change" })
    .locator("li");
  await expect(changes).toHaveText([
    "Start with filament 1 for the floor, layers 1–8.",
    "Before layer 9, at 1.6 mm, change to filament 2 for landings 1–3 and the frame.",
    "Before layer 31, at 6 mm, change to filament 3 for landings 4–5.",
    "Before layer 47, at 9.2 mm, change to filament 4 for landing 6.",
  ]);
  const plain = await save(page, d, /^Save 3MF/);
  expect(plain.name).toBe("a-flower-of-5-petals-raised-120mm.3mf");
  const model = readModel(plain.file);
  expect(model.bodies).toBe(1);
  // The edge is a polygon's, a few micrometers inside its circle.
  for (const [k, v] of [120, 120, 10.8].entries())
    expect(Math.abs(model.size[k] - v)).toBeLessThan(0.01);
  const settings = model.settings;
  expect(settings.source.kind).toBe("loop");
  expect(settings.source).not.toHaveProperty("polylines");
  expect(settings.source.loop.bloom.seed).toMatchObject({
    petals: 5,
    depth: 0.3,
  });
  expect(settings).not.toHaveProperty("colors");
  const times = model.source.history;
  expect(times.outlines).toHaveLength(6);
  for (const o of times.outlines)
    expect(o.t).toBeCloseTo(o.share * times.extinction, 12);

  const project = await save(page, d, /^Save for Bambu Studio/);
  expect(project.name).toBe("a-flower-of-5-petals-raised-120mm-filaments.3mf");
  const parts = unzip(project.file)
    .get("Metadata/model_settings.config")!
    .toString("utf8");
  expect(
    [
      ...parts.matchAll(
        /<part[^>]*>\s*<metadata key="name" value="([^"]+)"\/>\s*<metadata key="extruder" value="(\d+)"/g,
      ),
    ].map((m) => [m[1], m[2]]),
  ).toEqual([
    ["Floor", "1"],
    ["Band 1", "2"],
    ["Band 2", "3"],
    ["Band 3", "4"],
  ]);

  // Back to the flow as the example has it, with the settings kept.
  await field(d, "Outlines").fill("5");
  await d.getByRole("button", { name: "Return to study" }).click();
  const f = flow(page);
  await expect(d).toHaveCount(0);
  await expect(f.locator("#shorten-artwork")).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await expect(field(f, "Petals")).toHaveValue("5");
  await expect(field(f, "Loops")).toHaveValue("24");
  const entry = f.getByRole("button", { name: "Make physical…" });
  await expect(entry).toBeFocused();
  await entry.click();
  await expect(field(relief(page), "Outlines")).toHaveValue("5");
});

test("what cannot be filled names its outlines and offers times that nest, which fill as terraces and turn into a bowl", async ({
  page,
}) => {
  test.setTimeout(150_000);
  await watch(page);
  const f = await open(page, {});
  await f.getByRole("button", { name: "Make physical…" }).click();
  const d = relief(page);
  await prepared(d);
  const before = (await requests(page)).at(-1);
  expect(before.source.loop).toEqual(
    (({ times: _, ...loop }) => loop)(shortenRequest(defaultShorten, [])),
  );
  await field(d, "Form").selectOption("filled");
  // Only ridges have steps to shape and small features to remove.
  for (const gone of ["Riser profile", "Remove features below the minimums"])
    await expect(field(d, gone)).toHaveCount(0);
  await asking(d).click();
  const error = d
    .locator(".field", { has: page.getByLabel("Form", { exact: true }) })
    .locator(".field-error");
  await expect(error).toHaveText(
    /^Outlines 1 and 2 cross: 34% .* by up to 5\.9\d mm\. Filled, they would show an outline no time had\.$/,
    { timeout: 60_000 },
  );
  const offers = d.getByRole("group", { name: "What would work" });
  await expect(offers.getByRole("button")).toHaveText([
    "Ridges at these times",
    /^The loop, then times from 5[56](\.\d)?% of T$/,
    /^Times from 1[67](\.\d)?% of T, when it only moves inward$/,
  ]);
  // One press changes the setting and prepares it.
  await offers.getByRole("button").nth(1).click();
  await expect(offers).toHaveCount(0);
  const report = await prepared(d);
  await expect(verdict(d)).toHaveText(passes);
  await expect(field(d, "Times")).toHaveValue("inside");
  const filled = (await requests(page)).at(-1);
  expect(filled.history).toEqual({
    ...before.history,
    form: "filled",
    start: "inside",
  });
  expect(filled.design).not.toHaveProperty("simplify");
  await expect(report).not.toContainText("Raised line width");
  for (const name of [
    "Each outline inside the one before",
    "Narrowest tread",
    "Terraces' narrowest width",
    "Channels beside the terraces",
  ])
    // Each a length against its need, in millimeters.
    await expect(report).toContainText(
      new RegExp(`${name}[^]{0,60}?[\\d.]+ mm, needs [\\d.]+ mm`),
    );
  await expect(d.getByTestId("climb-ends")).toHaveText(
    "The first outline stands low, and later ones rise from it in steps.",
  );

  await reverse(d).click();
  await expect(d.getByTestId("climb-ends")).toContainText("Preparing…");
  await prepared(d);
  await expect(verdict(d)).toHaveText(passes);
  await expect(d.getByTestId("climb-ends")).toHaveText(
    "The first outline is the rim of a bowl, and later ones step down into it.",
  );
  await expect(report).toContainText(
    /from the loop itself at 10\.8 mm to t = 0\.96 T at 2\.8 mm/,
  );
  // The bowl's rim is a wall of its own, as wide as a line at least, so the
  // times inside the loop start a little later.
  await report.getByText("Each outline's time").click();
  const [first] = await d
    .getByRole("list", { name: "Each outline" })
    .locator("li")
    .filter({ hasText: "Outline 2" })
    .allTextContents();
  expect(Number(/t = ([\d.]+) T/.exec(first)![1])).toBeGreaterThan(0.56);
});

test("a drawn loop says how its wait goes, can be canceled, and is followed once for all its forms", async ({
  page,
}) => {
  test.setTimeout(180_000);
  await watch(page);
  const d = await open(
    page,
    { family: "loop", loopSource: "outline" },
    defaultRelief("loop"),
  );
  const status = d.locator(".lace-workshop-controls").getByRole("status");
  await expect(status).toHaveText("Following the loop…");
  await expect(status).toHaveText(/^Following it more closely, 2 of 3/, {
    timeout: 60_000,
  });
  await d.getByRole("button", { name: "Cancel" }).click();
  await expect(status).toHaveText("Canceled; nothing was prepared.");
  await expect(d.locator("#relief-artwork")).toHaveCount(0);
  await stages(page);
  await asking(d).click();
  await prepared(d);
  await expect(verdict(d)).toHaveText(passes);
  expect((await stages(page)).filter((s) => s === "follow")).toHaveLength(3);
  const sent = (await requests(page)).at(-1);
  expect(sent.source.loop.loop.loop.points.length).toBeGreaterThan(20);

  // Another height, form and size of the same loop follow it no more.
  await field(d, "Heights").selectOption("time");
  await field(d, "Times").selectOption("inward");
  await field(d, "Form").selectOption("filled");
  await asking(d).click();
  await prepared(d);
  await expect(verdict(d)).toHaveText(passes);
  expect(await stages(page)).toEqual(["nesting", "solid"]);
  await expect(d.getByTestId("history-nesting")).toBeEmpty();
});

// A drawn loop's worker is kept for its next form. One whose Go runtime has
// exited, out of memory say, answers nothing more, so the next takes a new one.
test("a drawn loop prepares again after its engine is lost, and an unfinished count reads as words", async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  await context.route("**/wasm_exec.js", async (route) => {
    const runtime = await (await route.fetch()).text();
    await route.fulfill({
      contentType: "text/javascript",
      body: `${runtime}
{
  const wrap = Go.prototype._makeFuncWrapper;
  Go.prototype._makeFuncWrapper = function (id) {
    const call = wrap.call(this, id), go = this;
    return function (...args) {
      if (!String(args[0]).includes('"count":5')) return call.apply(this, args);
      go.exited = true;
      return undefined;
    };
  };
}`,
    });
  });
  await watch(page);
  const d = await open(
    page,
    { family: "loop", loopSource: "outline" },
    { ...defaultRelief("loop"), grid: 0.5 },
  );
  await prepared(d);
  await stages(page);
  await field(d, "Outlines").fill("");
  await expect(d).toContainText("outlines of it at later times as it shrinks");
  // A refusal keeps the loop already followed.
  await field(d, "Outlines").fill("4");
  await field(d, "High rise (mm)").fill("1");
  await asking(d).click();
  await expect(d.locator(".field-error")).toHaveText(
    "The high rise must be above the low rise.",
  );
  await field(d, "High rise (mm)").fill("9");
  await asking(d).click();
  await prepared(d);
  expect(await stages(page)).toEqual(["solid"]);
  await field(d, "Outlines").fill("5");
  await asking(d).click();
  await expect(d.getByRole("alert")).toHaveText(
    /Go program has already exited/,
  );
  await field(d, "Outlines").fill("3");
  await asking(d).click();
  await prepared(d);
  expect(await stages(page)).toContain("follow");
});

const small: ReliefPhysical = {
  ...defaultRelief("loop"),
  grid: 0.4,
  history: {
    ...openingHistory,
    count: 3,
    start: "share",
    from: 0.2,
    until: 0.9,
    order: "down",
    colors: openingBands(3),
  },
};

test("a link opens a loop's history as it was left", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (v: string) => {
          (window as any).copied = v;
        },
      },
    });
  });
  const d = await open(page, { petals: 4, depth: 0.2 }, small);
  await prepared(d);
  for (const [label, value] of [
    ["Times", "share"],
    ["Starts at (t/T)", "0.2"],
    ["Ends at (t/T)", "0.9"],
    ["Outlines", "3"],
  ] as const)
    await expect(field(d, label)).toHaveValue(value);
  await expect(d.getByTestId("climb-ends")).toHaveText(
    "The first outline stands high and the last low.",
  );
  await d.getByRole("button", { name: "Copy link", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).copied))
    .toBeTruthy();
  const { shorten } = wireStudy(
    new URL(await page.evaluate(() => (window as any).copied)).hash.slice(3),
  );
  expect(shorten.petals).toBe(4);
  expect(shorten.physical).toEqual({ ...small, open: true });
});

test("a history's settings settle, ask and refuse as their fields show", () => {
  const source = loopRelief(defaultShorten, "A flower");
  const p = defaultRelief("loop");
  const asked = (
    history: Partial<History>,
    more: Partial<ReliefPhysical> = {},
  ) =>
    reliefRequest(source as never, {
      ...p,
      ...more,
      history: { ...openingHistory, ...history },
    });
  // What the workshop shows alone is asked for.
  const q = asked({});
  expect(q.source).toEqual({
    kind: "loop",
    name: "A flower",
    loop: (({ times: _, ...loop }) => loop)(shortenRequest(defaultShorten, [])),
  });
  expect(q.colors).toEqual(openingBands(6));
  expect(openingHistory.colors).toEqual(openingBands(6));
  expect(q).not.toHaveProperty("roles");
  expect(q).not.toHaveProperty("disk");
  const { colors: _, ...plain } = openingHistory;
  expect(q.history).toEqual(plain);
  expect(asked({ from: 0.3 }).history).not.toHaveProperty("from");
  expect(asked({ from: 0.3, start: "share" }).history).toMatchObject({
    from: 0.3,
  });
  const foot = { riser: "foot", chamfer: 2 } as const;
  expect(asked(foot).history).toMatchObject(foot);
  expect(asked({ ...foot, form: "filled" }).history).not.toHaveProperty(
    "riser",
  );
  // Kept from another source, a treatment or a way to lie does not reach Go.
  expect(asked({}, { treatment: "recessed", faceDown: true }).design).toEqual({
    treatment: "raised",
    line: 2,
    floor: 1.6,
    relief: 1.2,
    simplify: true,
  });

  for (const [history, at] of [
    [{ count: 1 }, "history.count"],
    [{ count: 2.5 }, "history.count"],
    [{ high: NaN }, "history.high"],
    [{ until: 1 }, "history.until"],
    [{ until: 0 }, "history.until"],
    [{ start: "share", from: 1 }, "history.from"],
    [{ riser: "foot", chamfer: NaN }, "history.chamfer"],
    [{ colors: { filaments: 7 } }, "colors.filaments"],
  ] as [Partial<History>, string][])
    expect(historyProblem({ ...openingHistory, ...history })?.field).toBe(at);
  expect(historyProblem({ ...openingHistory, from: 2 })).toBeUndefined();
  // A value left unusable goes once its field does.
  const settled = settledHistory(source, {
    ...p,
    history: {
      ...openingHistory,
      from: NaN,
      form: "filled",
      ...foot,
      chamfer: NaN,
    },
  }).history!;
  expect(settled).not.toHaveProperty("from");
  expect(settled).not.toHaveProperty("chamfer");
  expect(settled.riser).toBe("foot");
  // A link from before histories opens one.
  const { history: __, ...older } = p;
  expect(settledHistory(source, older as ReliefPhysical).history).toEqual(
    openingHistory,
  );
});

test("the wait, the offers and an outline read as they stand", () => {
  expect(stageText({ name: "follow", step: 1, of: 3, left: 0 })).toBe(
    "Following the loop…",
  );
  expect(stageText({ name: "follow", step: 2, of: 3, left: 4.4 })).toBe(
    "Following it more closely, 2 of 3, about 5 s left…",
  );
  expect(stageText({ name: "follow", step: 3, of: 3, left: 0.4 })).toBe(
    "Following it more closely, 3 of 3…",
  );
  const step = { relation: "cross", gap: 0, need: 0.1 } as const;
  expect(
    offered({
      pair: [1, 2],
      step,
      offers: [{ start: "inward", from: 0 }],
    }).map((o) => o.name),
  ).toEqual(["Ridges at these times", "Every time: it only moves inward"]);
  const outline = {
    t: 0.1,
    share: 0.2,
    square: 1,
    area: 100,
    radius: 5.64,
    error: 0.01,
    top: 4.4,
    layer: 22,
  };
  const h = {
    form: "ridges",
    outlines: [outline, { ...outline, share: 0.5 }],
  } as HistoryReport;
  expect(
    outlineText(h, {
      index: 1,
      value: 0.5,
      top: 4.4,
      drawn: true,
      shown: 0,
      trace: [0, 0],
    }),
  ).toBe(
    "Outline 2 of 2, t = 0.5 T, stands 4.4 mm high and encloses as much as a circle 5.64 mm in radius. Higher outlines cover all of it.",
  );
});

test("the times and heights take constants and refuse variables", async ({
  page,
}) => {
  await watch(page);
  const d = await open(
    page,
    {},
    {
      ...defaultRelief("loop"),
      grid: 0.5,
      history: { ...openingHistory, start: "share", from: 0.1 },
    },
  );
  await expect(asking(d)).toBeEnabled({ timeout: 60_000 });
  for (const [label, text] of [
    ["Starts at (t/T)", "1/5"],
    ["Ends at (t/T)", "2/e"],
    ["High rise (mm)", "3*pi"],
    ["Low rise (mm)", "phi"],
  ] as const) {
    for (const bad of ["t", "x", "a", ""]) {
      await field(d, label).fill(bad);
      await expect(
        d
          .locator(".field", { has: page.getByLabel(label, { exact: true }) })
          .locator(".field-error"),
      ).toBeVisible();
      await expect(asking(d)).toBeDisabled();
    }
    await field(d, label).fill(text);
  }
  await expect(asking(d)).toBeEnabled();
  await asking(d).click();
  await expect
    .poll(async () => (await requests(page)).at(-1))
    .toMatchObject({
      design: { relief: (1 + Math.sqrt(5)) / 2 },
      history: { from: 0.2, until: 2 / Math.E, high: 3 * Math.PI },
    });
});
