// #587 research bench (?research=587). Runs each fixture through the real
// notebook, worker, transport, renderer and encoder, and reports what the
// owner's devices do with it. Nothing here is reachable without the
// parameter, and nothing from this branch merges.
import { useEffect, useRef, useState } from "react";
import { useTheme } from "../useTheme";
import {
  atlasFixtures,
  atlasHref,
  type AtlasFixture,
  familyFixtures,
  familyHref,
  spatialFamilyFixtures,
  type FamilyFixture,
  fixtureHref,
  movieFixtures,
  type MovieFixture,
  type Variant,
} from "./fixtures";
import type { ExportRecord, FamilyRecord, FrameRecord } from "./probe";
import { otherFixtures, type Row } from "./other";
import "./bench.css";

// Abort ceilings, set before any run (#587 plan).
export const ceilings = {
  exportMs: 120_000,
  requestMs: 10_000,
  wasm: 768 * 2 ** 20,
  reply: 64 * 2 ** 20,
  buffers: 512 * 2 ** 20,
};

const now = () => performance.now();
export const quantile = (xs: number[], q: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)];
};
export const ms = (x: number) => (Number.isFinite(x) ? x.toFixed(0) : "—");
export const ms1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : "—");
export const mb = (x: number | undefined) =>
  x !== undefined && Number.isFinite(x) ? (x / 2 ** 20).toFixed(1) : "—";

type Run = {
  fixture: MovieFixture;
  variant: Variant;
  pass: "frames" | "timing";
  records: ExportRecord[];
  error?: string;
  aborted?: string;
  // Wall-clock bounds, for matching a desktop heap trace taken outside.
  startedAt?: number;
  endedAt?: number;
  // From Cancel export's click to the export's stop, for a restart fixture.
  cancel?: number;
};

const wait = (t: number) => new Promise((r) => setTimeout(r, t));
async function until<T>(
  f: () => T | undefined | null | false,
  limit: number,
  what: string,
): Promise<T> {
  const start = now();
  for (;;) {
    const v = f();
    if (v) return v;
    if (now() - start > limit) throw new Error(`timed out: ${what}`);
    await wait(50);
  }
}

function byLabel(root: ParentNode, text: string) {
  const label = [...root.querySelectorAll("label")].find(
    (l) => l.textContent?.trim() === text,
  );
  return (label?.control ?? root.querySelector(`[aria-label="${text}"]`)) as
    HTMLInputElement | HTMLSelectElement | null;
}
const named = (b: Element) =>
  (b.getAttribute("aria-label") ?? b.textContent ?? "").trim();
const buttonNamed = (root: ParentNode, re: RegExp) =>
  [...root.querySelectorAll("button")].find((b) => re.test(named(b))) as
    HTMLButtonElement | undefined;
function setValue(el: HTMLInputElement | HTMLSelectElement, value: string) {
  Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(el),
    "value",
  )!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

// Opens href in the frame, from a blank page so a link differing only in
// its fragment still loads afresh; resolves once href's document loaded.
async function load(frame: HTMLIFrameElement, href: string) {
  frame.src = "about:blank";
  await until(
    () => frame.contentWindow?.location.href === "about:blank",
    10_000,
    "a blank frame",
  );
  const loaded = new Promise<void>((resolve) => {
    frame.onload = () => {
      if (frame.contentWindow?.location.href !== "about:blank") resolve();
    };
  });
  frame.src = href;
  await loaded;
  return frame.contentWindow!;
}

type Probe = { exports: ExportRecord[]; hashing: boolean };

async function runMovie(
  frame: HTMLIFrameElement,
  f: MovieFixture,
  v: Variant,
  hashing: boolean,
  status: (s: string) => void,
): Promise<Run> {
  const run: Run = {
    fixture: f,
    variant: v,
    pass: hashing ? "frames" : "timing",
    records: [],
    startedAt: Date.now(),
  };
  try {
    if (f.budget)
      localStorage.setItem("tangent-garden.escape-budget", String(f.budget));
    const w = await load(frame, await fixtureHref(f, v));
    const doc = w.document;
    const probe = await until(
      () => (w as unknown as { __r587?: Probe }).__r587,
      20_000,
      "probe",
    );
    probe.hashing = hashing;
    const dialog = (
      await until(
        () =>
          doc.querySelector<HTMLElement>(
            f.kind === "loom"
              ? '.loom-panes[aria-busy="false"]'
              : '[data-pane="dynamical"][data-status="final"], [data-pane="dynamical"][data-status="stopped"]',
          ),
        60_000,
        "the study to open",
      )
    ).closest('dialog, [role="dialog"]')!;
    const settings = dialog.querySelector<HTMLDetailsElement>(
      f.kind === "loom" ? "#loom-export-settings" : "#escape-export-settings",
    )!;
    if (!settings.open) settings.querySelector("summary")!.click();
    await wait(100);
    const format = byLabel(dialog, "Export format") as HTMLSelectElement | null;
    if (format) {
      const offered = [...format.options].map((o) => o.value);
      setValue(format, offered.includes(f.format) ? f.format : offered[0]);
      await wait(50);
    }
    const fps = byLabel(dialog, "Export frame rate");
    if (fps) setValue(fps, String(f.fps));
    const resolution = byLabel(dialog, "Export resolution") as HTMLInputElement;
    setValue(
      resolution,
      String(Math.min(f.scale, Number(resolution.max || f.scale))),
    );
    await wait(100);
    const start = async () => {
      const button = await until(
        () => {
          const b = buttonNamed(dialog, /^Export (MP4 video|animated WebP)/);
          return b && !b.disabled && b;
        },
        30_000,
        "the movie button",
      );
      const before = probe.exports.length;
      button.click();
      return until(() => probe.exports[before], 30_000, "the export to begin");
    };
    let record = await start();
    status(`${f.title} · ${v.label} · ${run.pass}`);
    if (f.restart) {
      await until(
        () =>
          record.frames.length >= Math.round(f.restart! * f.fps * 2) ||
          record.outcome,
        ceilings.exportMs,
        "the cancel point",
      );
      const clicked = performance.now();
      buttonNamed(dialog, /^Cancel export$/)?.click();
      await until(() => record.outcome, 30_000, "the cancel");
      run.cancel = performance.now() - clicked;
      await wait(200);
      record = await start();
    }
    const started = now();
    while (!(record.outcome && (record.outcome !== "done" || record.file))) {
      if (now() - started > ceilings.exportMs) {
        buttonNamed(dialog, /^Cancel export$/)?.click();
        run.aborted = `an export passed ${ceilings.exportMs / 1000} s`;
        break;
      }
      status(
        `${f.title} · ${v.label} · ${run.pass} · frame ${record.frames.length}`,
      );
      await wait(250);
    }
    await wait(200);
    // Copy each file into this page's realm while the frame still holds it:
    // a frame's blobs cannot be read once it navigates away.
    run.records = await Promise.all(
      probe.exports.map(async (r) =>
        r.file ? { ...r, file: new Blob([await r.file.arrayBuffer()]) } : r,
      ),
    );
    if (record.outcome === "error") run.error = record.error;
  } catch (e) {
    run.error = e instanceof Error ? e.message : String(e);
  }
  run.endedAt = Date.now();
  return run;
}

type FamilyRun = {
  fixture: FamilyFixture;
  shares: string;
  refusedBy?: string;
  total?: number;
  slowest?: number;
  numbers?: number;
  paint?: number;
  failed?: number;
  error?: string;
};

// Opens the engraving, then times its members and its paint.
async function runFamily(
  frame: HTMLIFrameElement,
  f: FamilyFixture,
): Promise<FamilyRun> {
  const { href, budget, defaults } = await familyHref(f);
  const implicit = budget.grid > 0;
  const triangles = (budget as { triangles?: number }).triangles;
  const shares = [
    `default ${defaults} members`,
    `points ${((100 * budget.points) / (implicit ? 1048576 : 500000)).toFixed(0)}%`,
    `work ${((100 * budget.work) / (implicit ? 8e8 : 8e7)).toFixed(0)}%`,
    `numbers ${((100 * budget.numbers) / 4e6).toFixed(0)}%`,
    ...(triangles
      ? [`triangles ${((100 * triangles) / 5e5).toFixed(0)}%`]
      : []),
  ].join(", ");
  const run: FamilyRun = { fixture: f, shares, refusedBy: budget.error };
  try {
    const w = await load(frame, href);
    const probe = await until(
      () => (w as unknown as { __r587?: { family?: FamilyRecord } }).__r587,
      20_000,
      "probe",
    );
    const record = await until(
      () => probe.family?.finished !== undefined && probe.family,
      ceilings.exportMs,
      "the engraving",
    );
    const doc = w.document;
    const done = performance.now();
    await until(
      () =>
        f.notebook === "3d"
          ? doc.querySelector('.spatial-stage[aria-busy="false"]')
          : doc.querySelector('.plot-wrap[aria-busy="false"] #artwork') &&
            doc.querySelectorAll("#artwork [data-family-member]").length > 0,
      ceilings.exportMs,
      "the engraving's paint",
    );
    await new Promise((r) =>
      requestAnimationFrame(() => requestAnimationFrame(r)),
    );
    run.paint = performance.now() - done;
    run.total = record.finished! - record.started;
    run.slowest = Math.max(...record.members.map((m) => m.ms));
    run.numbers = record.members
      .filter((m) => m.kept)
      .reduce((a, m) => a + m.numbers, 0);
    run.failed = f.count - record.members.filter((m) => m.kept).length;
  } catch (e) {
    run.error = e instanceof Error ? e.message : String(e);
  }
  return run;
}

type AtlasRun = {
  fixture: AtlasFixture;
  shares: string;
  refusedBy?: string;
  grid?: number;
  valid?: number;
  inspect?: number;
  error?: string;
};

// Opens the atlas from the notebook's own button, times the grid's every
// cell, then one full-quality inspection.
async function runAtlas(
  frame: HTMLIFrameElement,
  f: AtlasFixture,
): Promise<AtlasRun> {
  const { href, budget } = await atlasHref(f);
  const shares = [
    `points ${((100 * budget.points) / 5e5).toFixed(0)}%`,
    `work ${((100 * budget.work) / 8e7).toFixed(0)}%`,
    `iterations ${((100 * budget.iterations) / 2e7).toFixed(0)}%`,
    `density ${((100 * budget.density) / 2e6).toFixed(0)}%`,
    `source samples ${budget.samples.toLocaleString("en-US")} (cap 8,000)`,
  ].join(", ");
  const run: AtlasRun = { fixture: f, shares, refusedBy: budget.error };
  try {
    localStorage.setItem("tangent-garden.atlas-size", String(f.size));
    const w = await load(frame, href);
    const doc = w.document;
    const open = await until(
      () => {
        const b = buttonNamed(doc, /^Explore parameter atlas$/);
        return (
          b &&
          !b.disabled &&
          doc.querySelector('.plot-wrap[aria-busy="false"]') &&
          b
        );
      },
      60_000,
      "the atlas button",
    );
    const start = performance.now();
    open.click();
    const cells = await until(
      () => {
        const all = doc.querySelectorAll(".atlas-cell");
        return (
          all.length === f.size * f.size &&
          ![...all].some((c) => c.getAttribute("data-state") === "pending") &&
          all
        );
      },
      ceilings.exportMs,
      "the atlas grid",
    );
    run.grid = performance.now() - start;
    run.valid = [...cells].filter(
      (c) => c.getAttribute("data-state") === "valid",
    ).length;
    const middle = Math.ceil(f.size / 2);
    const cell = buttonNamed(
      doc,
      new RegExp(`^Inspect row ${middle}, column ${middle}$`),
    );
    if (cell && !cell.disabled) {
      const t = performance.now();
      cell.click();
      await until(
        () => {
          const b = buttonNamed(doc, /^Adopt variant$/);
          return b && !b.disabled;
        },
        ceilings.exportMs,
        "the inspection",
      );
      run.inspect = performance.now() - t;
    }
  } catch (e) {
    run.error = e instanceof Error ? e.message : String(e);
  } finally {
    localStorage.removeItem("tangent-garden.atlas-size");
  }
  return run;
}

// The frames' stage times across a variant's timing runs.
function summarize(runs: Run[]) {
  const frames: FrameRecord[] = [];
  const records: ExportRecord[] = [];
  for (const r of runs)
    for (const x of r.records)
      if (x.outcome === "done") {
        records.push(x);
        frames.push(...x.frames);
      }
  const pick = (k: keyof FrameRecord) =>
    frames.map((f) => (f[k] as number) ?? NaN);
  const total = records.map((r) => (r.finished ?? NaN) - r.started);
  return {
    count: records.length,
    frames: frames.length,
    size: records[0] ? `${records[0].width} × ${records[0].height}` : "—",
    total: quantile(total, 0.5),
    totalMax: Math.max(...total),
    perFrame: frames.length
      ? quantile(total, 0.5) / (frames.length / records.length)
      : NaN,
    wait: [quantile(pick("wait"), 0.5), quantile(pick("wait"), 0.95)],
    draw: [quantile(pick("draw"), 0.5), quantile(pick("draw"), 0.95)],
    paint: [quantile(pick("paint"), 0.5), quantile(pick("paint"), 0.95)],
    encode: [quantile(pick("encode"), 0.5), quantile(pick("encode"), 0.95)],
    markup: quantile(pick("markup"), 0.5),
    allocated: records.length
      ? records
          .map((r) => r.frames.reduce((a, f) => a + (f.allocated ?? 0), 0))
          .reduce((a, b) => Math.max(a, b), 0)
      : NaN,
    replies: records.length
      ? records
          .map((r) => r.frames.reduce((a, f) => a + (f.replies ?? 0), 0))
          .reduce((a, b) => Math.max(a, b), 0)
      : NaN,
    heapPeak: records.length
      ? Math.max(
          ...records.map((r) => (r.heapPeak ?? NaN) - (r.heapStart ?? NaN)),
        )
      : NaN,
    file:
      records[0]?.file?.size ??
      (records[0] as { fileSize?: number } | undefined)?.fileSize,
  };
}

(window as unknown as { __familyHref587: object }).__familyHref587 = (
  id: string,
) =>
  familyHref(
    [...familyFixtures, ...spatialFamilyFixtures].find((f) => f.id === id)!,
  );
(window as unknown as { __hrefs587: object }).__hrefs587 = (
  id: string,
  k: number,
) => {
  const f = movieFixtures.find((x) => x.id === id)!;
  return fixtureHref(f, f.variants[k]);
};

// Results survive a reload: after each step they are saved here, with the
// step in progress, so a tab Safari ends for memory shows what it reached.
const savedKey = "tangent-garden.research587";
type SavedRun = Omit<Run, "fixture" | "variant" | "records"> & {
  fixture: string;
  variant: string;
  records: (Omit<ExportRecord, "file"> & { fileSize?: number })[];
};
type Saved = {
  startedAt: string;
  settings: {
    selected: string[];
    repeats: number;
    checkFrames: boolean;
    checkAll: boolean;
  };
  done: string[];
  current?: { key: string; label: string };
  other: Row[];
  runs: SavedRun[];
  families: (Omit<FamilyRun, "fixture"> & { fixture: string })[];
  atlases: (Omit<AtlasRun, "fixture"> & { fixture: string })[];
};
function persist(s: {
  startedAt: string;
  settings: Saved["settings"];
  done: string[];
  current?: Saved["current"];
  other: Row[];
  runs: Run[];
  families: FamilyRun[];
  atlases: AtlasRun[];
}) {
  const saved: Saved = {
    ...s,
    runs: s.runs.map((r) => ({
      ...r,
      fixture: r.fixture.id,
      variant: r.variant.r587,
      records: r.records.map(({ file, ...x }) => ({
        ...x,
        fileSize: file?.size ?? (x as { fileSize?: number }).fileSize,
      })),
    })),
    families: s.families.map((r) => ({ ...r, fixture: r.fixture.id })),
    atlases: s.atlases.map((r) => ({ ...r, fixture: r.fixture.id })),
  };
  try {
    localStorage.setItem(savedKey, JSON.stringify(saved));
  } catch {
    /* Without storage the run still shows its results here. */
  }
}
function loadSaved(): Saved | undefined {
  try {
    const text = localStorage.getItem(savedKey);
    return text ? (JSON.parse(text) as Saved) : undefined;
  } catch {
    return undefined;
  }
}
function revive(s: Saved) {
  const families = [...familyFixtures, ...spatialFamilyFixtures];
  return {
    runs: s.runs.flatMap((r) => {
      const fixture = movieFixtures.find((f) => f.id === r.fixture);
      const variant = fixture?.variants.find((v) => v.r587 === r.variant);
      return fixture && variant
        ? [{ ...r, fixture, variant, records: r.records as ExportRecord[] }]
        : [];
    }),
    families: s.families.flatMap((r) => {
      const fixture = families.find((f) => f.id === r.fixture);
      return fixture ? [{ ...r, fixture }] : [];
    }),
    atlases: s.atlases.flatMap((r) => {
      const fixture = atlasFixtures.find((f) => f.id === r.fixture);
      return fixture ? [{ ...r, fixture }] : [];
    }),
  };
}

export default function Bench() {
  useTheme();
  const frame = useRef<HTMLIFrameElement>(null);
  const [selected, setSelected] = useState(
    () =>
      new Set([
        ...familyFixtures.map((f) => f.id),
        ...spatialFamilyFixtures.map((f) => f.id),
        ...atlasFixtures.map((f) => f.id),
        ...movieFixtures.map((f) => f.id),
        ...otherFixtures.map((f) => f.id),
      ]),
  );
  const [repeats, setRepeats] = useState(2);
  const [checkFrames, setCheckFrames] = useState(true);
  // Hash every run's frames, to tell a variant's own repeatability from a
  // difference between variants.
  const [checkAll, setCheckAll] = useState(false);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");
  const [runs, setRuns] = useState<Run[]>([]);
  const [families, setFamilies] = useState<FamilyRun[]>([]);
  const [atlases, setAtlases] = useState<AtlasRun[]>([]);
  const [other, setOther] = useState<Row[]>([]);
  const [copied, setCopied] = useState("");
  const stop = useRef(false);
  const started = useRef(new Date().toISOString());
  // A run saved before the page reloaded, restored on opening.
  const [restored, setRestored] = useState<Saved | undefined>(() => {
    const saved = loadSaved();
    if (!saved) return undefined;
    return saved;
  });
  useEffect(() => {
    if (!restored) return;
    const r = revive(restored);
    setRuns(r.runs);
    setOther(restored.other);
    setFamilies(r.families);
    setAtlases(r.atlases);
    setStatus(
      restored.current
        ? `Restored results from a run begun ${restored.startedAt}. It stopped during: ${restored.current.label}.`
        : `Restored results from a run begun ${restored.startedAt}.`,
    );
    // Restoring happens once, on opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Every step of a run, in order, each with a key the saved progress
  // names: a step whose page reloaded is recorded and skipped on Resume.
  type Step = { key: string; label: string; act: () => Promise<void> };
  async function run(resume?: Saved) {
    stop.current = false;
    setRunning(true);
    setCopied("");
    const all: Run[] = resume ? revive(resume).runs : [];
    const rows: Row[] = resume ? [...resume.other] : [];
    const fams: FamilyRun[] = resume ? revive(resume).families : [];
    const atls: AtlasRun[] = resume ? revive(resume).atlases : [];
    const done = new Set(resume?.done ?? []);
    const settings = resume?.settings ?? {
      selected: [...selected],
      repeats,
      checkFrames,
      checkAll,
    };
    const chosen = new Set(settings.selected);
    if (resume?.current && !done.has(resume.current.key)) {
      rows.push({
        group: "Reloaded",
        case: resume.current.label,
        result:
          "the page reloaded during this step (Safari ends a tab that runs out of memory); skipped on Resume",
      });
      done.add(resume.current.key);
    }
    const show = () => {
      setRuns([...all]);
      setOther([...rows]);
      setFamilies([...fams]);
      setAtlases([...atls]);
      (window as unknown as { __bench587: object }).__bench587 = {
        runs: all,
      };
    };
    show();
    const save = (current?: { key: string; label: string }) =>
      persist({
        startedAt: resume?.startedAt ?? started.current,
        settings,
        done: [...done],
        current,
        other: rows,
        runs: all,
        families: fams,
        atlases: atls,
      });
    if (!resume) started.current = new Date().toISOString();
    const steps: Step[] = [];
    for (const f of otherFixtures)
      if (chosen.has(f.id))
        steps.push({
          key: `other|${f.id}`,
          label: f.title,
          act: async () => {
            try {
              rows.push(...(await f.run(setStatus, () => stop.current)));
            } catch (e) {
              rows.push({
                group: f.title,
                case: "—",
                result: `error: ${e instanceof Error ? e.message : String(e)}`,
              });
            }
          },
        });
    for (const f of [...familyFixtures, ...spatialFamilyFixtures])
      if (chosen.has(f.id))
        for (let k = 0; k < settings.repeats; k++)
          steps.push({
            key: `family|${f.id}|${k}`,
            label: `${f.title} · run ${k + 1}`,
            act: async () => {
              fams.push(await runFamily(frame.current!, f));
            },
          });
    for (const f of atlasFixtures)
      if (chosen.has(f.id))
        for (let k = 0; k < settings.repeats; k++)
          steps.push({
            key: `atlas|${f.id}|${k}`,
            label: `${f.title} · run ${k + 1}`,
            act: async () => {
              atls.push(await runAtlas(frame.current!, f));
            },
          });
    for (const f of movieFixtures)
      if (chosen.has(f.id))
        for (const v of f.variants)
          for (
            let k = 0;
            k < settings.repeats + (settings.checkFrames ? 1 : 0);
            k++
          )
            steps.push({
              key: `movie|${f.id}|${v.r587}|${k}`,
              label: `${f.title} · ${v.label} · run ${k + 1}`,
              act: async () => {
                all.push(
                  await runMovie(
                    frame.current!,
                    f,
                    v,
                    settings.checkFrames && (k === 0 || settings.checkAll),
                    setStatus,
                  ),
                );
              },
            });
    for (const step of steps) {
      if (stop.current) break;
      if (done.has(step.key)) continue;
      setStatus(step.label);
      save({ key: step.key, label: step.label });
      await step.act();
      done.add(step.key);
      save();
      show();
    }
    if (frame.current) frame.current.src = "about:blank";
    localStorage.removeItem("tangent-garden.escape-budget");
    setRestored(undefined);
    setStatus(stop.current ? "Stopped." : "Done.");
    setRunning(false);
  }

  const table = movieFixtures.flatMap((f) =>
    f.variants.map((v) => {
      const mine = runs.filter((r) => r.fixture === f && r.variant === v);
      const timing = mine.filter((r) => r.pass === "timing");
      const s = summarize(timing.length ? timing : mine);
      const all = mine
        .filter((r) => r.pass === "frames")
        .map((r) =>
          r.records
            .filter((x) => x.outcome === "done")
            .at(-1)
            ?.frames.map((x) => x.hash)
            .join(""),
        );
      const repeat =
        all.length < 2
          ? ""
          : all.every((h) => h === all[0])
            ? `, repeats itself over ${all.length} runs`
            : `, differs from itself over ${all.length} runs`;
      const hashes = mine
        .find((r) => r.pass === "frames")
        ?.records.filter((r) => r.outcome === "done")
        .at(-1)
        ?.frames.map((x) => x.hash)
        .join("");
      const problem = mine.find((r) => r.error || r.aborted);
      const cancels = mine
        .map((r) => r.cancel)
        .filter((x): x is number => x !== undefined);
      return {
        f,
        v,
        s,
        hashes,
        repeat,
        problem,
        cancels,
        ran: mine.length > 0,
      };
    }),
  );
  const identity = (f: MovieFixture) => {
    const rows = table.filter((t) => t.f === f && t.hashes);
    if (rows.some((r) => !r.hashes!.length)) return "—";
    if (rows.length < 2) return "—";
    return rows.every((r) => r.hashes === rows[0].hashes)
      ? "identical frames"
      : "frames differ";
  };

  const markdown = () =>
    [
      `#587 bench · ${navigator.userAgent} · ${new Date().toISOString()} · ${repeats} timing runs per variant${checkFrames ? " after one frame-check run" : ""}`,
      "",
      "| Group | Case | Result |",
      "| --- | --- | --- |",
      ...other.map((r) => `| ${r.group} | ${r.case} | ${r.result} |`),
      "",
      "Engravings opened with the browser's estimate skipped: Go still admits each member, and the retained-geometry guard (4,000,000 numbers) still applies. Total: from generation to the last member; paint: from then to the drawing settled.",
      "",
      "| Engraving | Estimate (share of each limit) | Main refuses | Total ms | Slowest member ms | Retained numbers | Members refused | Paint ms | Outcome |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      ...families.map(
        (r) =>
          `| ${r.fixture.title} | ${r.shares} | ${r.refusedBy ? "yes" : "no"} | ${ms(r.total ?? NaN)} | ${ms(r.slowest ?? NaN)} | ${r.numbers?.toLocaleString("en-US") ?? "—"} | ${r.failed ?? "—"} | ${ms(r.paint ?? NaN)} | ${r.error ? `error: ${r.error}` : "ok"} |`,
      ),
      "",
      "Atlases opened from the notebook's button, with the estimate skipped where it refuses. Grid: from the click to every cell drawn or refused; inspection: a middle cell at full quality.",
      "",
      "| Atlas | Estimate (share of each limit) | Main refuses | Grid ms | Valid cells | Inspection ms | Outcome |",
      "| --- | --- | --- | --- | --- | --- | --- |",
      ...atlases.map(
        (r) =>
          `| ${r.fixture.title} | ${r.shares} | ${r.refusedBy ? "yes" : "no"} | ${ms(r.grid ?? NaN)} | ${r.valid ?? "—"} | ${ms(r.inspect ?? NaN)} | ${r.error ? `error: ${r.error}` : "ok"} |`,
      ),
      "",
      "Movie stages: medians and p95 over every frame of the timing runs (ms). Allocated: fields and pixels allocated over one export; step replies: the workers' reply buffers received over one export (raster movies). Both are buffer accounting, not heap. Heap is not measured here: Safari offers none and Chromium's is coarse; a desktop trace measures it.",
      "",
      "| Fixture | Variant | Size | Runs / frames | Export p50 (max) | Per frame | Wait p50 / p95 | Draw p50 / p95 | Paint p50 / p95 | Encode p50 / p95 | Markup MB | Allocated MB | Step replies MB | File MB | Frames | Outcome |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      ...table
        .filter((t) => t.ran)
        .map(
          ({ f, v, s, problem, repeat, cancels }) =>
            `| ${f.title} | ${v.label} | ${s.size} | ${s.count} / ${s.frames} | ${ms(s.total)} (${ms(s.totalMax)}) | ${ms1(s.perFrame)} | ${ms1(s.wait[0])} / ${ms1(s.wait[1])} | ${ms1(s.draw[0])} / ${ms1(s.draw[1])} | ${ms1(s.paint[0])} / ${ms1(s.paint[1])} | ${ms1(s.encode[0])} / ${ms1(s.encode[1])} | ${mb(s.markup * 2)} | ${mb(s.allocated)} | ${mb(s.replies)} | ${mb(s.file)} | ${identity(f)}${repeat} | ${problem ? (problem.aborted ? `aborted: ${problem.aborted}` : `error: ${problem.error}`) : "ok"}${cancels.length ? `; cancel took ${cancels.map(ms).join(", ")} ms` : ""} |`,
        ),
    ].join("\n");

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(markdown());
      setCopied("Copied.");
    } catch {
      setCopied("Copy failed: select the text below.");
    }
  };

  return (
    <main className="bench587">
      <h1>#587 composition, link and export bench</h1>
      <p>
        Each movie fixture opens a study link in the real notebook below and
        exports it through its own controls, once per variant. The first run of
        each variant checks every frame's pixels; the timing runs do not. Abort
        ceilings: an export past {ceilings.exportMs / 1000} s, an engine request
        past {ceilings.requestMs / 1000} s.
      </p>
      <fieldset disabled={running}>
        <legend>Fixtures</legend>
        {[
          ...otherFixtures,
          ...familyFixtures,
          ...spatialFamilyFixtures,
          ...atlasFixtures,
          ...movieFixtures,
        ].map((f) => (
          <label key={f.id} className="check">
            <input
              type="checkbox"
              checked={selected.has(f.id)}
              onChange={(e) => {
                const on = e.target.checked;
                setSelected((selected) => {
                  const next = new Set(selected);
                  if (on) next.add(f.id);
                  else next.delete(f.id);
                  return next;
                });
              }}
            />
            {f.title}
          </label>
        ))}
        <label>
          Timing runs per variant{" "}
          <input
            type="number"
            min={1}
            max={10}
            value={repeats}
            onChange={(e) =>
              setRepeats(Math.max(1, Math.min(10, +e.target.value)))
            }
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={checkFrames}
            onChange={(e) => setCheckFrames(e.target.checked)}
          />
          Check every frame's pixels first
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={checkAll}
            onChange={(e) => setCheckAll(e.target.checked)}
          />
          Check pixels on every run (slower; for repeatability)
        </label>
      </fieldset>
      <div className="bench587-actions">
        <button onClick={() => run()} disabled={running}>
          Run
        </button>
        {restored?.current && (
          <button onClick={() => run(restored)} disabled={running}>
            Resume
          </button>
        )}
        <button
          onClick={() => {
            localStorage.removeItem(savedKey);
            setRestored(undefined);
            setRuns([]);
            setOther([]);
            setFamilies([]);
            setAtlases([]);
            setStatus("");
          }}
          disabled={running}
        >
          Clear saved results
        </button>
        <button onClick={() => (stop.current = true)} disabled={!running}>
          Stop
        </button>
        <button
          onClick={copy}
          disabled={
            running ||
            (!runs.length &&
              !other.length &&
              !families.length &&
              !atlases.length)
          }
        >
          Copy results
        </button>
        <span role="status">
          {status} {copied}
        </span>
      </div>
      <pre className="bench587-results">{markdown()}</pre>
      <iframe
        ref={frame}
        title="Notebook under test"
        className="bench587-frame"
      />
    </main>
  );
}
