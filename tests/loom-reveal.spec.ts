import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { runInThisContext } from "node:vm";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { holdFrames } from "./helpers";
import {
  decodeVideo,
  decodedFrame,
  frameDifference,
  probe as probeVideo,
} from "./video";
import { restore } from "../web/lifted";
import { presetStudy } from "../web/planar-link";
import {
  loomPresets,
  curveLoom,
  loomRequest,
  presetLoom,
  type LoomMember,
  type LoomRequest,
  type LoomResult,
  type LoomStudy,
} from "../web/loom/model";
import { loomReveal } from "../web/loom/reveal";

// The complex loom's reveal draws the source family and its image together:
// members in source order, each at uniform source parameter, keeping exactly
// the entries Go returned, so a partial member stops at one computed
// source/image pair in both panes (mathematics.md, Revealing the loom).

// The real engine, run here as the worker runs it (built by `make build`).
let engine: (json: string) => any;
test.beforeAll(async () => {
  runInThisContext(readFileSync("public/wasm_exec.js", "utf8"));
  const go = new (globalThis as any).Go();
  const { instance } = await WebAssembly.instantiate(
    readFileSync("public/engine.wasm"),
    go.importObject,
  );
  void go.run(instance);
  engine = (globalThis as any).tangentGardenLoom;
});
function computed(q: LoomRequest): LoomResult {
  const reply = engine(JSON.stringify(q));
  if (typeof reply === "string") throw new Error(reply);
  return restore(JSON.parse(reply.json), reply.lifted);
}
const config = presetStudy(0).config;
const preset = (title: string): LoomStudy =>
  presetLoom(
    loomPresets.findIndex((p) => p.title === title),
    config,
  );
const resultOf = (title: string) => computed(loomRequest(preset(title)));

// The family position of a member's entry: the source parameter of every
// earlier member's whole interval, then this member's own from its start.
function positions(result: LoomResult) {
  let before = 0;
  return result.members.map((m) => {
    const at = m.at.map((t) => before + (t - m.min));
    before += m.max - m.min;
    return at;
  });
}
const total = (result: LoomResult) =>
  result.members.reduce((s, m) => s + (m.max - m.min), 0);

// Each revealed member is the start of its own returned member, entry for
// entry in both panes (the same entries, not copies), and the members drawn
// are the first ones in order.
const families = new WeakMap<LoomResult, { pos: number[][]; total: number }>();
function expectPrefixes(result: LoomResult, p: number) {
  if (!families.has(result))
    families.set(result, { pos: positions(result), total: total(result) });
  const { pos, total: S } = families.get(result)!;
  const { result: shown } = loomReveal(result, p);
  const front = p * S;
  const wrong: string[] = [];
  shown.members.forEach((m, k) => {
    const full = result.members[k];
    if (m.id !== full.id) wrong.push(`member ${k} is ${m.id}`);
    let n = 0;
    while (n < pos[k].length && pos[k][n] <= front) n++;
    if (m.at.length !== n)
      wrong.push(`member ${k} keeps ${m.at.length} entries, not ${n}`);
    // A completed member is the returned member itself.
    if (n === full.at.length && m !== full)
      wrong.push(`member ${k} is complete but copied`);
    // A partial member keeps the gaps its front has entered.
    const entered = full.intervals.filter((g) => g.from <= m.at[n - 1]);
    if (
      m.intervals.length !== entered.length ||
      m.intervals.some((g, i) => g !== entered[i])
    )
      wrong.push(`member ${k} keeps other gaps`);
    for (const key of ["at", "source", "image", "critical"] as const) {
      if (m[key].length !== n) wrong.push(`member ${k} ${key} length`);
      for (let i = 0; i < n; i++)
        if (m[key][i] !== full[key][i]) {
          wrong.push(`member ${k} ${key}[${i}] differs`);
          break;
        }
    }
  });
  // Every member with an entry at or before the front is drawn.
  const reached = pos.filter((at) => at[0] <= front).length;
  if (shown.members.length !== reached)
    wrong.push(`${shown.members.length} members drawn, not ${reached}`);
  expect(wrong, `at p = ${p}`).toEqual([]);
  return shown;
}

test("a grid under squaring reveals its lines in order at uniform source parameter", () => {
  const result = resultOf("A square grid, curved");
  // 13 vertical and 13 horizontal lines over [−2, 2]²: each spans 4.
  expect(result.members).toHaveLength(26);
  for (const m of result.members) expect(m.max - m.min).toBe(4);
  // Progress 1 is the frozen drawing, unchanged, with the study's marker.
  const end = loomReveal(result, 1);
  expect(end.result).toBe(result);
  expect(end.marker).toBeUndefined();
  // Progress 0 is the first entry of the first line, at its start.
  const start = loomReveal(result, 0);
  expect(start.result.members).toHaveLength(1);
  expect(start.result.members[0].at).toEqual([-2]);
  expect(start.marker).toEqual({
    member: 0,
    parameter: -2,
    source: result.members[0].source[0],
    image: result.members[0].image[0],
    critical: false,
  });
  // Halfway, all 13 vertical lines are drawn and the first horizontal line
  // has its first point only.
  const half = loomReveal(result, 0.5).result;
  expect(half.members).toHaveLength(14);
  for (let k = 0; k < 13; k++) expect(half.members[k]).toBe(result.members[k]);
  expect(half.members[13].at).toEqual([-2]);
  // A quarter of the way through the third line, 2/26 + 1/104, it has drawn
  // from y = −2 up to y = −1, and stops at the last entry at or before it.
  const quarter = loomReveal(result, 9 / 104);
  const third = quarter.result.members[2];
  expect(third.at.at(-1)!).toBeLessThanOrEqual(-1);
  const next = result.members[2].at[third.at.length];
  expect(next).toBeGreaterThan(-1);
  // The marker is that entry's own computed pair, in both panes.
  const last = third.at.length - 1;
  expect(quarter.marker).toEqual({
    member: 2,
    parameter: third.at[last],
    source: third.source[last],
    image: third.image[last],
    critical: third.critical[last],
  });
  for (let i = 0; i <= 400; i++) expectPrefixes(result, i / 400);
});

test("a circle family reveals each circle and its image together, critical points included", () => {
  const result = resultOf("Circles opening into a rosette");
  expect(result.members).toHaveLength(12);
  for (const m of result.members) {
    expect(m.min).toBe(0);
    expect(m.max).toBe(2 * Math.PI);
  }
  // A third of the way, four circles are drawn and the fifth begins.
  const third = loomReveal(result, 1 / 3).result;
  expect(third.members.slice(0, 4)).toEqual(result.members.slice(0, 4));
  expect(third.members[4].at).toEqual([0]);
  for (let i = 0; i <= 600; i++) expectPrefixes(result, i / 600);
  // A sample on the origin, θ = π on a circle with 33 samples, is critical
  // under squaring; a front there keeps the flag on its marker.
  const circles = { ...loomRequest(preset("Circles opening into a rosette")) };
  const critical = computed({ ...circles, samples: 33 });
  const m = critical.members[0];
  const at = m.critical.indexOf(true);
  expect(at).toBeGreaterThan(0);
  expect(m.at[at]).toBe(Math.PI);
  expect(m.image[at]).toEqual({ x: 0, y: 0 });
  const front = loomReveal(critical, m.at[at] / total(critical));
  expect(front.marker).toMatchObject({
    member: 0,
    parameter: Math.PI,
    critical: true,
  });
});

// Each excluded, clipped or undefined interval Go returns breaks both panes
// with an empty entry; a front inside it never joins across it.
function expectGapsOpen(result: LoomResult, members: LoomMember[]) {
  const joined: string[] = [];
  members.forEach((m, k) => {
    const full = result.members[k];
    for (const pane of ["source", "image"] as const)
      for (let i = 1; i < m.at.length; i++) {
        if (!m[pane][i - 1] || !m[pane][i]) continue;
        // A drawn segment never spans a returned gap.
        for (const g of full.intervals)
          if (g.from >= m.at[i - 1] && g.to <= m.at[i])
            joined.push(`${pane} segment ${i} of member ${k}: ${g.reason}`);
      }
  });
  expect(joined).toEqual([]);
}

test("a pole-bearing Möbius family keeps its excluded disks open at every front", () => {
  // The elliptic flow opens at s = −1, the inverse, whose pole lies on the
  // grid: two lines break around its excluded disk.
  const result = resultOf("A grid turned about two fixed points");
  expect(result.pole).toBeDefined();
  expect(loomReveal(result, 0.5).result.pole).toEqual(result.pole);
  const gaps = result.members.flatMap((m) => m.intervals);
  expect(gaps.some((g) => g.reason === "excluded")).toBe(true);
  for (let i = 0; i <= 400; i++) {
    const p = i / 400;
    expectGapsOpen(result, expectPrefixes(result, p).members);
  }
  // A front just short of an excluded interval's end stops on an entry
  // inside it: a break, or an excluded source point, with no image, so the
  // marker shows no image either.
  const pos = positions(result);
  const k = result.members.findIndex((m) =>
    m.intervals.some((g) => g.reason === "excluded"),
  );
  const m = result.members[k];
  const g = m.intervals.find((g) => g.reason === "excluded")!;
  const inside =
    (pos[k][0] + (g.to - (g.to - g.from) / 1000 - m.min)) / total(result);
  const shown = loomReveal(result, inside);
  const last = shown.result.members[k];
  expect(last.at.at(-1)!).toBeGreaterThan(g.from);
  expect(last.at.at(-1)!).toBeLessThan(g.to);
  expect(last.image.at(-1)).toBeNull();
  expect(shown.marker).toMatchObject({ member: k, image: null });
});

test("a derived path reveals its base curve at the same source parameter", () => {
  const result = resultOf("A star's offset raised to the fourth power");
  expect(result.members).toHaveLength(1);
  const base = result.base!;
  const m = result.members[0];
  expect(base.at[0]).toBe(m.min);
  for (let i = 0; i <= 200; i++) {
    const p = i / 200;
    const shown = expectPrefixes(result, p);
    const front = m.min + p * (m.max - m.min);
    const n = base.at.filter((t) => t - m.min <= p * (m.max - m.min)).length;
    if (p === 1) expect(shown.base).toBe(base);
    else {
      expect(shown.base!.at).toEqual(base.at.slice(0, n));
      expect(shown.base!.points).toEqual(base.points.slice(0, n));
      expect(shown.base!.at.at(-1)!).toBeLessThanOrEqual(front);
    }
  }
  // The reveal's marker carries no base point, so the construction at the
  // selected point waits for the whole drawing.
  expect(loomReveal(result, 0.5).marker!.base).toBeUndefined();
});

test("a derived path starting off zero breaks at each cusp in both panes through the reveal", () => {
  const result = resultOf("A hypocycloid's evolute squared into a star");
  const m = result.members[0];
  expect(m.min).toBe(Math.PI / 5);
  expect(m.intervals.length).toBeGreaterThanOrEqual(5);
  for (let i = 0; i <= 300; i++)
    expectGapsOpen(result, expectPrefixes(result, i / 300).members);
});

test("a curve on a negative domain with an undefined point keeps its gap open", () => {
  const base = curveLoom(config);
  const q = loomRequest({
    ...base,
    source: {
      ...base.source,
      kind: "curve",
      input: "curve",
      curve: {
        ...base.source.curve,
        format: "parametric",
        x: "t",
        y: "1/t",
        min: -2,
        max: 2,
      },
    },
    parameter: -2,
  });
  const result = computed(q);
  const m = result.members[0];
  expect(m.min).toBe(-2);
  expect(m.intervals.length).toBeGreaterThan(0);
  for (let i = 0; i <= 300; i++)
    expectGapsOpen(result, expectPrefixes(result, i / 300).members);
  // A reversed domain never reaches the reveal: Go refuses it.
  expect(() =>
    computed({
      ...q,
      source: { ...q.source, curve: { ...q.source.curve, min: 2, max: -2 } },
      parameter: 0,
    }),
  ).toThrow(/greater than domain end/);
});

test("the reveal is deterministic and never shrinks as progress grows", () => {
  const result = resultOf("A strip wrapped into rings");
  // Vertical lines span 2π, horizontal ones 3.5: shares follow the spans.
  expect(result.members[0].max - result.members[0].min).toBe(2 * Math.PI);
  expect(result.members.at(-1)!.max - result.members.at(-1)!.min).toBe(3.5);
  let drawn = 0;
  for (let i = 0; i <= 500; i++) {
    const p = i / 500;
    const a = loomReveal(result, p),
      b = loomReveal(result, p);
    expect(a.marker).toEqual(b.marker);
    expect(a.result.members.map((m) => m.at.length)).toEqual(
      b.result.members.map((m) => m.at.length),
    );
    const n = a.result.members.reduce((s, m) => s + m.at.length, 0);
    expect(n).toBeGreaterThanOrEqual(drawn);
    drawn = n;
  }
  // Out-of-range progress is the nearer end.
  expect(loomReveal(result, -1)).toEqual(loomReveal(result, 0));
  expect(loomReveal(result, 2).result).toBe(result);
});

// The complex loom, through its workspace.

async function settled(page: Page) {
  await expect(
    page.locator(".app:visible .plot-wrap[aria-busy]"),
  ).toHaveAttribute("aria-busy", "false");
}
async function openLoom(page: Page, title: string) {
  await page.addInitScript(() => {
    (window as any).loomRequests = 0;
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (q: any, ...rest: any[]) {
      if (q?.action === "loom") (window as any).loomRequests++;
      send.call(this, q, ...rest);
    };
  });
  await page.goto("/");
  await settled(page);
  await page.getByRole("button", { name: "Browse notebook examples" }).click();
  const gallery = page.getByRole("dialog", { name: "Notebook examples" });
  await gallery
    .locator(`[data-loom-example][data-example-title="${title}"]`)
    .click();
  await gallery.waitFor({ state: "hidden" });
  const d = page.getByRole("dialog", { name: "The complex loom" });
  await idle(d);
  return d;
}
const idle = (d: Locator) =>
  expect(d.locator(".loom-panes")).toHaveAttribute("aria-busy", "false");
const loomRequests = (page: Page) =>
  page.evaluate(() => (window as any).loomRequests as number);
const button = (d: Locator, name: string) =>
  d.getByRole("button", { name, exact: true });
const members = (d: Locator, pane: "source" | "image") =>
  d.locator(`[data-pane="${pane}"] [data-member]`);
const point = async (d: Locator, pane: "source" | "image") => {
  const marker = d.locator(`[data-pane="${pane}"] [data-marker]`);
  return (await marker.count())
    ? JSON.parse((await marker.getAttribute("data-point"))!)
    : null;
};
const seek = (d: Locator, p: number) =>
  d.getByLabel("Reveal progress", { exact: true }).fill(String(p));
// The drawing on screen is the model's reveal of the engine's own result:
// its members in both panes, its highlighted member and its marker.
async function expectShown(d: Locator, result: LoomResult, p: number) {
  const { result: shown, marker } = loomReveal(result, p);
  for (const pane of ["source", "image"] as const) {
    await expect(members(d, pane)).toHaveCount(shown.members.length);
    if (marker) {
      expect(await point(d, pane)).toEqual(marker[pane]);
      await expect(
        d.locator(`[data-pane="${pane}"] [data-selected="true"]`),
      ).toHaveAttribute("data-member", String(marker.member));
    }
  }
}

test("a loom reveal draws both planes from the frozen result, asks nothing of the engine, and rests whole", async ({
  page,
}) => {
  const result = resultOf("A square grid, curved");
  const d = await openLoom(page, "A square grid, curved");
  const resting = await point(d, "image");
  await d.getByLabel("Motion", { exact: true }).selectOption("reveal");
  // Choosing the reveal changes nothing until it plays or seeks.
  await expect(d.getByLabel("Reveal progress", { exact: true })).toHaveValue(
    "1",
  );
  await expect(members(d, "image")).toHaveCount(26);
  expect(await point(d, "image")).toEqual(resting);
  await expect(button(d, "Play reveal")).toBeEnabled();
  const before = await loomRequests(page);
  // Seeking draws the model's frames: half the lines, and a quarter of the
  // way through the third.
  for (const p of [0.5, 9 / 104, 0, 0.73]) {
    await seek(d, p);
    await expectShown(d, result, p);
    if (p === 9 / 104)
      await expect(d.locator(".animation-values")).toContainText(
        "Vertical 3 · t = ",
      );
  }
  // Play runs from the start to the whole drawing and its own marker.
  await d.getByLabel("Reveal duration", { exact: true }).fill("0.6");
  await button(d, "Play reveal").click();
  await expect(button(d, "Play reveal")).toBeVisible();
  await expectShown(d, result, 1);
  expect(await point(d, "image")).toEqual(resting);
  // Pause holds the frame it reached; Resume carries on from it.
  await d.getByLabel("Reveal duration", { exact: true }).fill("3");
  const release = await holdFrames(page);
  try {
    await button(d, "Play reveal").click();
    await button(d, "Pause reveal").click();
    await expect(button(d, "Resume reveal")).toBeVisible();
  } finally {
    await release();
  }
  const paused = Number(
    await d.getByLabel("Reveal progress", { exact: true }).inputValue(),
  );
  expect(paused).toBeLessThan(1);
  await expectShown(d, result, paused);
  await expect(d.locator(".playback .note")).toContainText("Paused");
  await button(d, "Resume reveal").click();
  await expect(button(d, "Play reveal")).toBeVisible({ timeout: 10_000 });
  await expectShown(d, result, 1);
  // Stop returns to the whole drawing from anywhere.
  await seek(d, 0.3);
  await button(d, "Stop reveal").click();
  await expect(d.getByLabel("Reveal progress", { exact: true })).toHaveValue(
    "1",
  );
  await expectShown(d, result, 1);
  expect(await loomRequests(page)).toBe(before);
});

test("an edit ends a paused reveal, and the new drawing opens whole", async ({
  page,
}) => {
  const d = await openLoom(page, "A square grid, curved");
  await d.getByLabel("Motion", { exact: true }).selectOption("reveal");
  await d.getByLabel("Reveal duration", { exact: true }).fill("3");
  const release = await holdFrames(page);
  try {
    await button(d, "Play reveal").click();
    await button(d, "Pause reveal").click();
    await expect(button(d, "Resume reveal")).toBeVisible();
  } finally {
    await release();
  }
  await seek(d, 0.4);
  await expect(members(d, "image")).not.toHaveCount(26);
  await d.getByLabel("Vertical lines", { exact: true }).fill("5");
  await idle(d);
  await expect(members(d, "source")).toHaveCount(18);
  await expect(members(d, "image")).toHaveCount(18);
  await expect(d.getByLabel("Reveal progress", { exact: true })).toHaveValue(
    "1",
  );
  await expect(button(d, "Play reveal")).toBeVisible();
  // The new drawing reveals from its own result.
  await seek(d, 0.5);
  const q = loomRequest(preset("A square grid, curved"));
  const result = computed({ ...q, source: { ...q.source, xCount: 5 } });
  await expectShown(d, result, 0.5);
});

// The share of a still's derived-ink pixels (the highlighted thread, warm
// against the teal family) with derived ink within two pixels in a frame,
// in the source pane: in the image pane the highlight can lie over another
// member's identical image, and the blend loses its warmth in a movie.
function highlightOverlap(
  frame: ArrayLike<number>,
  stride: number,
  still: ArrayLike<number>,
) {
  const width = 2000,
    height = 760;
  const warm = (data: ArrayLike<number>, i: number, k: number) =>
    data[i * k] - data[i * k + 2] > 60;
  let total = 0,
    found = 0;
  for (let i = 0; i < width * height; i++) {
    if (i % width >= 1000 || !warm(still, i, 4)) continue;
    total++;
    const x = i % width,
      y = Math.floor(i / width);
    search: for (let dy = -2; dy <= 2; dy++)
      for (let dx = -2; dx <= 2; dx++) {
        const u = x + dx,
          v = y + dy;
        if (u < 0 || v < 0 || u >= width || v >= height) continue;
        if (warm(frame, v * width + u, stride)) {
          found++;
          break search;
        }
      }
  }
  return total ? found / total : 1;
}

test("a paused reveal's still and a decoded reveal movie draw the reveal's own frames", async ({
  page,
}) => {
  const result = resultOf("Circles opening into a rosette");
  const d = await openLoom(page, "Circles opening into a rosette");
  await d.getByLabel("Motion", { exact: true }).selectOption("reveal");
  const exportAs = async (format: RegExp, size?: string) => {
    await d.getByRole("button", { name: "Export image", exact: false }).click();
    if (size)
      await d.getByRole("menuitemradio", { name: size, exact: true }).click();
    const download = page.waitForEvent("download");
    await d.getByRole("menuitem", { name: format }).click();
    return readFile((await (await download).path())!);
  };
  // The vector still of a paused frame: its members, its marker and its
  // progress in the record.
  await seek(d, 0.5);
  const svg = (await exportAs(/^SVG/)).toString();
  const { result: half, marker } = loomReveal(result, 0.5);
  expect(svg.match(/data-member="/g)).toHaveLength(2 * half.members.length);
  expect(svg).toContain(
    `data-point="${JSON.stringify(marker!.image).replaceAll('"', "&quot;")}"`,
  );
  expect(svg).toContain('"progress":0.5');
  expect(svg).toContain('"motion":{"mode":"reveal"}');
  // Stills at the movie's frame times are its references.
  const { decodePng } = await import("./png");
  const refs: Record<number, Uint8Array> = {};
  for (const p of [0, 0.4, 1]) {
    await seek(d, p);
    refs[p] = decodePng(await exportAs(/^PNG/, "2000 × 760")).rgba;
  }
  await d.getByLabel("Reveal duration", { exact: true }).fill("0.4");
  const settings = d.locator("#loom-export-settings");
  if (!(await settings.evaluate((e) => (e as HTMLDetailsElement).open)))
    await settings.locator(":scope > summary").click();
  await d.getByLabel("Export resolution", { exact: true }).evaluate((input) => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(input, "1");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await d.getByLabel("Export frame rate", { exact: true }).selectOption("15");
  await d.getByLabel("Export format", { exact: true }).selectOption("mp4");
  const before = await loomRequests(page);
  const download = page.waitForEvent("download");
  await d.getByRole("button", { name: /^Export MP4 video/ }).click();
  const path = (await (await download).path())!;
  const bytes = await readFile(path);
  expect(bytes.includes(Buffer.from('"mode":"reveal"'))).toBe(true);
  expect(await loomRequests(page)).toBe(before);
  // Six frames at p = 0, 0.2, …, 1: each matches its own still and not the
  // others.
  const p = probeVideo(path);
  if (p) {
    expect(p).toMatchObject({ width: 2000, height: 760, frames: 6 });
    const times = [0, 0.4, 1];
    for (const [index, k] of [
      [0, 0],
      [2, 0.4],
      [5, 1],
    ]) {
      const own = frameDifference(path, 2000, 760, index, refs[k])!;
      expect(own.unmatchedInk, `frame ${index}`).toBeLessThan(0.03);
      // The highlighted thread, in the derived ink, is the one the still
      // highlights: the member being drawn, or the study's own at the end.
      // At p = 0 it has no length yet.
      if (k > 0)
        expect(
          highlightOverlap(decodedFrame(path, 2000, 760, index)!, 3, refs[k]),
          `frame ${index} highlight`,
        ).toBeGreaterThan(0.9);
      for (const other of times.filter((t) => t !== k)) {
        const theirs = frameDifference(path, 2000, 760, index, refs[other])!;
        expect(theirs.meanDifference).toBeGreaterThan(own.meanDifference);
      }
    }
  }
  const decoded = await decodeVideo(page, bytes);
  expect(decoded.duration).toBeCloseTo(0.4, 3);
});

test("the path camera flies beside the reveal at its progress, and Stop restores the manual views", async ({
  page,
}) => {
  const result = resultOf("Circles opening into a rosette");
  const d = await openLoom(page, "Circles opening into a rosette");
  await d.getByLabel("Motion", { exact: true }).selectOption("reveal");
  await d.getByLabel("Animation camera", { exact: true }).selectOption("path");
  const camera = async (pane: 0 | 1) =>
    JSON.parse(
      (await d
        .locator(".loom-panes > section")
        .nth(pane)
        .getAttribute("data-camera"))!,
    );
  await button(d, "+ Add the drawing's view").click();
  const first = [await camera(0), await camera(1)];
  await d.locator('[data-pane="source"]').press("+");
  await d.locator('[data-pane="image"]').press("-");
  await button(d, "+ Add the drawing's view").click();
  const last = [await camera(0), await camera(1)];
  await d.locator('[data-pane="source"]').press("Home");
  await d.locator('[data-pane="image"]').press("Home");
  await d.getByLabel("Reveal duration", { exact: true }).fill("0.5");
  await button(d, "Play reveal").click();
  await expect(button(d, "Play reveal")).toBeVisible();
  expect([await camera(0), await camera(1)]).toEqual(last);
  await expectShown(d, result, 1);
  // Seeking moves the camera and the reveal together.
  await seek(d, 0);
  expect([await camera(0), await camera(1)]).toEqual(first);
  await expectShown(d, result, 0);
  await button(d, "Stop reveal").click();
  expect(await camera(0)).toEqual({ x: 0, y: 0, zoom: 1 });
  expect(await camera(1)).toEqual({ x: 0, y: 0, zoom: 1 });
});

test("scrubbing the reveal never disables a button", async ({ page }) => {
  const d = await openLoom(page, "Circles curled into a nautilus");
  await d.getByLabel("Motion", { exact: true }).selectOption("reveal");
  const actions = [
    button(d, "Play reveal"),
    button(d, "Copy link"),
    d.getByRole("button", { name: "Export image", exact: false }),
    d.getByRole("button", { name: /^Export (MP4 video|animated WebP)/ }),
  ];
  for (const action of actions) await expect(action).toBeEnabled();
  await d.evaluate((dialog) => {
    const blinked: string[] = ((window as any).blinked = []);
    new MutationObserver((records) => {
      for (const r of records) {
        const b = r.target as HTMLButtonElement;
        if (b.disabled) blinked.push(b.textContent ?? "");
      }
    }).observe(dialog, {
      attributes: true,
      attributeFilter: ["disabled"],
      subtree: true,
    });
  });
  const slider = d.getByRole("slider", {
    name: "Reveal progress",
    exact: true,
  });
  const box = (await slider.boundingBox())!;
  await page.mouse.move(box.x + box.width - 5, box.y + box.height / 2);
  await page.mouse.down();
  for (let i = 30; i >= 0; i--) {
    await page.mouse.move(
      box.x + 5 + ((box.width - 10) * i) / 30,
      box.y + box.height / 2,
    );
    await page.waitForTimeout(25);
  }
  await page.mouse.up();
  expect(await page.evaluate(() => (window as any).blinked)).toEqual([]);
  for (const action of actions) await expect(action).toBeEnabled();
});
