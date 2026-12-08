// #586 research bench (?research=586): runs each spatial and 4D fixture
// through the real worker, WASM engine, transport and production renderers
// on a dedicated worker per variant, and reports what the owner's devices
// do with it. Candidate ceilings apply only on the bench's own workers.
// Nothing here is reachable without the parameter, and nothing from this
// branch merges.
import { useLayoutEffect, useRef, useState } from "react";
import { EngineClient } from "../engine-client";
import { SpatialPlot } from "../spatial/SpatialPlot";
import { defaultLayers, initialView, type View } from "../spatial/scene";
import { imageFile } from "../spatial/export";
import { defaultSight } from "../spatial/sight";
import type { SpatialConfig, SpatialResult } from "../spatial/types";
import { Plot as FourPlot } from "../tesseract/Plot";
import { defaultLayers as fourLayers } from "../tesseract/link";
import { expandPolytope } from "../tesseract/polytope";
import {
  initialView as fourView,
  type Config as FourConfig,
  type Result as FourResult,
} from "../tesseract/types";
import { useTheme } from "../useTheme";
import {
  atlasWork,
  editProbe,
  fixtures,
  spatialPreset,
  tesseractPreset,
  type Fixture,
  type Variant,
} from "./fixtures";
import "./bench.css";

// Abort ceilings, set before any run (#586 plan). Any one stops a variant
// and the larger ones after it in its ladder.
const ceilings = {
  ms: 10_000,
  exportMs: 120_000,
  wasm: 768 * 2 ** 20,
  reply: 64 * 2 ** 20,
  buffers: 512 * 2 ** 20,
};

type Sample = {
  roundTrip: number;
  worker: number;
  paint: number;
  wasm: number;
};
type Outcome = {
  fixture: Fixture;
  variant: Variant;
  start?: number;
  samples: Sample[];
  // The first reply's size: transferred buffers and its JSON.
  transferred?: number;
  json?: number;
  // Buffers transferred to the page over the whole variant, by accounting.
  buffers: number;
  peaks?: any;
  measure?: string;
  orbit?: number[];
  seek?: number[];
  edit?: { waits: number; alone: number };
  steps?: number[];
  still2?: { ms: number; bytes: number };
  still4?: { ms: number; bytes: number };
  heap?: number;
  aborted?: string;
  error?: string;
};

const now = () => performance.now();
const quantile = (xs: number[], q: number) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)];
};
const median = (xs: number[]) => quantile(xs, 0.5);
const ms = (x: number) => (Number.isFinite(x) ? x.toFixed(0) : "—");
const mb = (x: number) => (Number.isFinite(x) ? (x / 2 ** 20).toFixed(1) : "—");
const heap = () =>
  (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory
    ?.usedJSHeapSize ?? NaN;
const frames = () =>
  new Promise<void>((r) =>
    requestAnimationFrame(() => requestAnimationFrame(() => r())),
  );

type Shown =
  | {
      kind: "spatial";
      result: SpatialResult;
      layers: typeof defaultLayers;
      view?: View;
      n: number;
    }
  | { kind: "tesseract"; result: FourResult; config: FourConfig; n: number };

type Showing = Shown extends infer S
  ? S extends Shown
    ? Omit<S, "n">
    : never
  : never;

// What a variant's result shows of its own size, for the table.
function measureOf(f: Fixture, result: any, peaks: any): string {
  if (f.kind === "tesseract")
    return `${result.emittedPoints} points, ${result.evaluations} evaluations`;
  const parts: string[] = [];
  const m = result.mesh;
  if (m?.vertices?.length)
    parts.push(`mesh ${(m.vertices.length / 3) | 0} vertices`);
  if (result.implicit) {
    const im = result.implicit;
    parts.push(`${(im.triangles.length / 3) | 0} triangles`);
    parts.push(`${peaks.spatial.crossings} edges searched`);
    if (peaks.spatial.sectionPoints)
      parts.push(`${peaks.spatial.sectionPoints} section points`);
    if (im.refinement?.exhausted) parts.push("refinement exhausted");
    if (im.truncated) parts.push("sections truncated");
  }
  const rc = result.rays?.receiver;
  if (rc) {
    parts.push(
      `split ${rc.split ?? 0}${rc.exhausted ? ", cells exhausted" : ""}`,
    );
    // The first frame of a family retains nothing (see engine3/session.go).
  }
  const threads = result.surface?.geodesics?.threads;
  if (threads) {
    const short = threads.filter(
      (t: { reason: string }) => t.reason === "exhausted",
    ).length;
    parts.push(
      `${threads.length} threads${short ? `, ${short} out of steps` : ""}`,
    );
  }
  return parts.join("; ");
}

export default function Bench() {
  const theme = useTheme();
  const [selected, setSelected] = useState(
    () => new Set(fixtures.map((f) => f.id)),
  );
  const [count, setCount] = useState(12);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const [shown, setShown] = useState<Shown>();
  const painted = useRef<((ms: number) => void) | undefined>(undefined);
  const paintStart = useRef(0);
  const stop = useRef(false);

  useLayoutEffect(() => {
    const done = painted.current;
    if (!shown || !done) return;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        painted.current = undefined;
        done(now() - paintStart.current);
      }),
    );
  }, [shown]);

  // Time from setting a result (or camera) to the second animation frame
  // after React commits it: the drawing has been painted.
  const paint = (s: Showing) =>
    new Promise<number>((resolve) => {
      painted.current = resolve;
      paintStart.current = now();
      setShown({ ...s, n: Math.random() } as Shown);
    });

  async function runVariant(fixture: Fixture, variant: Variant) {
    const out: Outcome = { fixture, variant, samples: [], buffers: 0 };
    const client = new EngineClient();
    // Where a refusal or abort happened: the study, its scrub, or export.
    let phase = "";
    const dark = theme.dark;
    try {
      const t0 = now();
      await client.research586({
        action: "research586",
        research586Body: variant.caps,
      });
      out.start = now() - t0;
      if (fixture.kind === "scan") {
        await runScan(client, fixture, variant, out);
        return out;
      }
      if (fixture.kind === "atlas") {
        const { size } = variant.edit(undefined);
        const work = atlasWork(fixture, size);
        const t0 = now();
        const requests = [...work.previews, work.inspection];
        let reply: any;
        for (const [k, m] of requests.entries()) {
          setStatus(
            `${fixture.title} · ${variant.label} · ${k + 1}/${requests.length}`,
          );
          const t = now();
          reply = await client.research586(m, false, ceilings.ms);
          out.samples.push({
            roundTrip: now() - t,
            worker: reply.research.workerMs,
            paint: NaN,
            wasm: reply.research.wasmBytes,
          });
          out.buffers += reply.research.transferred;
        }
        const last = requests.at(-1) as any;
        const p = await (fixture.notebook === "spatial"
          ? paint({
              kind: "spatial",
              result: reply.result,
              layers: {
                ...defaultLayers,
                ...spatialPreset(fixture.preset).layers,
              },
            })
          : paint({
              kind: "tesseract",
              result: expandPolytope(reply.result),
              config: last.tesseract,
            }));
        out.measure = `${((now() - t0) / 1000).toFixed(2)} s for ${work.previews.length} previews and the inspection (inspection paint ${ms(p)} ms); reserves ${work.reserved}`;
        out.heap = heap();
        return out;
      }
      const preset =
        fixture.kind === "spatial"
          ? spatialPreset(fixture.preset)
          : tesseractPreset(fixture.preset);
      const config = variant.edit(structuredClone(preset.config));
      const layers = {
        ...defaultLayers,
        ...("layers" in preset ? preset.layers : {}),
      };
      const message = (c: any) =>
        fixture.kind === "spatial"
          ? { action: "spatial", spatial: c }
          : { action: "tesseract", tesseract: c };
      const show = (result: any, c: any, view?: View) =>
        fixture.kind === "spatial"
          ? paint({ kind: "spatial", result, layers, view })
          : paint({
              kind: "tesseract",
              result: expandPolytope(result),
              config: c,
            });
      const check = (reply: any) => {
        const r = reply.research;
        out.buffers += r.transferred;
        if (r.wasmBytes > ceilings.wasm)
          return `engine memory ${mb(r.wasmBytes)} MB`;
        if (
          r.transferred + (Number.isFinite(r.json) ? r.json : 0) >
          ceilings.reply
        )
          return `reply ${mb(r.transferred + r.json)} MB`;
        if (out.buffers > ceilings.buffers)
          return `transferred buffers ${mb(out.buffers)} MB`;
      };
      let last: any;
      // The first sample is the worker's first engine call; the rest warm.
      for (let k = 0; k <= count && !stop.current; k++) {
        setStatus(
          `${fixture.title} · ${variant.label} · ${k === 0 ? "first" : `${k}/${count}`}`,
        );
        const t = now();
        const reply = await client.research586(
          message(config),
          k === 0,
          ceilings.ms,
        );
        const roundTrip = now() - t;
        if (k === 0) {
          out.transferred = reply.research.transferred;
          out.json = reply.research.json;
          out.peaks = (
            await client.research586({
              action: "research586",
              research586Body: { peaks: true },
            })
          ).result;
          out.measure = measureOf(fixture, reply.result, out.peaks);
        }
        const aborted = check(reply);
        const p = await show(reply.result, config);
        out.samples.push({
          roundTrip,
          worker: reply.research.workerMs,
          paint: p,
          wasm: reply.research.wasmBytes,
        });
        last = reply.result;
        if (aborted) {
          out.aborted = aborted;
          break;
        }
      }
      if (out.aborted || stop.current) return out;
      // Turning the camera: each frame from setting the view to its paint.
      if (fixture.kind === "spatial") {
        out.orbit = [];
        const base: View = { ...last.bounds, ...initialView };
        for (let k = 1; k <= 24 && !stop.current; k++) {
          setStatus(`${fixture.title} · ${variant.label} · orbit ${k}/24`);
          out.orbit.push(
            await show(last, config, {
              ...base,
              yaw: base.yaw + (2 * Math.PI * k) / 24,
            }),
          );
        }
        await show(last, config);
      }
      // Scrubbing: each frame from the request to its paint, one at a
      // time, as playback asks.
      if (fixture.seek) {
        out.seek = [];
        for (let k = 0; k <= 12 && !stop.current; k++) {
          setStatus(`${fixture.title} · ${variant.label} · seek ${k}/12`);
          phase = `scrub ${fixture.seek.label} at ${k}/12: `;
          const c = structuredClone(config);
          fixture.seek.at(c as any, k / 12);
          const t = now();
          const reply = await client.research586(
            message(c),
            false,
            ceilings.ms,
          );
          const aborted = check(reply);
          await show(reply.result, c);
          out.seek.push(now() - t);
          if (aborted) {
            out.aborted = aborted;
            return out;
          }
        }
      }
      // A receiver keeps its caches once its family repeats, as the
      // scrub's dragged plane does: what they hold afterward.
      if (last?.rays?.receiver) {
        const later = (
          await client.research586({
            action: "research586",
            research586Body: { peaks: true },
          })
        ).result.spatial;
        out.measure += `; after the scrub: traces ${mb(later.traceBytes)} / landings ${mb(later.landingBytes)} / queues ${mb(later.queueBytes)} MiB`;
      }
      // An edit sent 30 ms after the request waits for all of it: the
      // worker cannot stop a call in flight.
      const alone: number[] = [],
        waits: number[] = [];
      for (let r = 0; r < 3 && !stop.current; r++) {
        setStatus(
          `${fixture.title} · ${variant.label} · edit probe ${r + 1}/3`,
        );
        const t = now();
        const big = client.research586(message(config), false, ceilings.ms);
        await new Promise((f) => setTimeout(f, 30));
        const e = now();
        await client.research586(
          { action: "spatial", spatial: editProbe },
          false,
          ceilings.ms,
        );
        waits.push(now() - e);
        out.buffers += (await big).research.transferred;
        alone.push(now() - t);
      }
      out.edit = { waits: median(waits), alone: median(alone) };
      // A still at the default size, and at 4× for production, through
      // the notebook's own exporter.
      if (fixture.kind === "spatial" && !stop.current) {
        const still = async (scale: number) => {
          setStatus(`${fixture.title} · ${variant.label} · still ${scale}×`);
          phase = `still ${scale}×: `;
          const t = now();
          const blob = await Promise.race([
            imageFile(
              { config: config as SpatialConfig, result: last },
              { ...last.bounds, ...initialView },
              layers,
              dark,
              "png",
              new AbortController().signal,
              undefined,
              null,
              defaultSight,
              { scale, transparent: false },
              theme.scheme,
            ),
            new Promise<never>((_, reject) =>
              setTimeout(
                () => reject(new Error("export passed 120 s")),
                ceilings.exportMs,
              ),
            ),
          ]);
          return { ms: now() - t, bytes: blob.size };
        };
        out.still2 = await still(2);
        if (fixture.variants[0] === variant) out.still4 = await still(4);
      }
      out.heap = heap();
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      if (/timed out/.test(text))
        out.aborted = `${phase}a request passed ${ceilings.ms / 1000} s`;
      else if (/120 s/.test(text)) out.aborted = phase + text;
      else out.error = phase + text;
    } finally {
      client.dispose();
    }
    return out;
  }

  // A scan steps one mesher call per message until it stops; a cancel
  // closes the worker, so it waits at most one step.
  async function runScan(
    client: EngineClient,
    fixture: Extract<Fixture, { kind: "scan" }>,
    variant: Variant,
    out: Outcome,
  ) {
    const preset = spatialPreset(fixture.preset);
    const s = variant.edit(undefined);
    const range = preset.scan!;
    const t0 = now();
    let reply = await client.research586(
      {
        action: "implicit-scan",
        scan: {
          start: {
            implicit: preset.config.implicit,
            axis: range.axis,
            from: range.from,
            to: range.to,
            samples: s.samples,
            depth: s.depth,
            recheck: true,
            critical: true,
          },
        },
      },
      false,
      ceilings.ms,
    );
    out.steps = [];
    while (reply.result.stop === "running" && !stop.current) {
      setStatus(
        `${fixture.title} · ${variant.label} · step ${out.steps.length + 1}`,
      );
      const t = now();
      reply = await client.research586(
        { action: "implicit-scan", scan: { step: true } },
        false,
        ceilings.ms,
      );
      out.steps.push(now() - t);
      out.samples.push({
        roundTrip: now() - t,
        worker: reply.research.workerMs,
        paint: NaN,
        wasm: reply.research.wasmBytes,
      });
      if (reply.research.wasmBytes > ceilings.wasm) {
        out.aborted = `engine memory ${mb(reply.research.wasmBytes)} MB`;
        return;
      }
    }
    const r = reply.result;
    out.measure = `${(now() - t0) / 1000 < 0.05 ? "" : `${((now() - t0) / 1000).toFixed(1)} s in all; `}${r.calls} calls, ${r.cells.toLocaleString("en-US")} cells, stop ${r.stop}, ${r.candidates.length} candidates${r.curtailed ? ", curtailed" : ""}`;
    out.heap = heap();
  }

  async function run() {
    stop.current = false;
    setRunning(true);
    setOutcomes([]);
    const all: Outcome[] = [];
    for (const fixture of fixtures) {
      if (!selected.has(fixture.id)) continue;
      for (const variant of fixture.variants as Variant[]) {
        if (stop.current) break;
        const o = await runVariant(fixture, variant);
        all.push(o);
        setOutcomes([...all]);
        // A ladder stops at its first failure, unless production refusing
        // the request is the point.
        if (o.aborted || (o.error && !variant.refusedOnMain)) break;
      }
    }
    setStatus(stop.current ? "Stopped." : "Done.");
    setRunning(false);
  }

  const rows = outcomes.map((o) => {
    const warm = o.samples.slice(1);
    const pick = (f: (s: Sample) => number) => warm.map(f);
    const steps = o.steps ?? [];
    return {
      o,
      first: o.samples[0],
      rt50: median(o.steps ? steps : pick((s) => s.roundTrip)),
      rt95: quantile(o.steps ? steps : pick((s) => s.roundTrip), 0.95),
      worker50: median(pick((s) => s.worker)),
      paint50: median(pick((s) => s.paint)),
      paint95: quantile(
        pick((s) => s.paint),
        0.95,
      ),
      orbit50: median(o.orbit ?? []),
      orbit95: quantile(o.orbit ?? [], 0.95),
      seek50: median(o.seek ?? []),
      seek95: quantile(o.seek ?? [], 0.95),
      wasm: Math.max(...o.samples.map((s) => s.wasm)),
    };
  });
  const outcomeText = (o: Outcome) =>
    o.aborted
      ? `aborted: ${o.aborted}`
      : o.error
        ? `refused: ${o.error}`
        : o.steps
          ? `ok (${o.steps.length} steps)`
          : `ok (${o.samples.length - 1} warm)`;

  const markdown = () =>
    [
      `#586 bench · ${navigator.userAgent} · ${new Date().toISOString()} · ${count} warm samples after the first`,
      "",
      "| Fixture | Variant | What it drew | First: round trip / paint | Warm round trip p50 / p95 | Worker p50 | Paint p50 / p95 | Orbit frame p50 / p95 | Seek p50 / p95 (fps) | Edit waits / request alone | Reply MB (buffers + JSON) | Engine MB | JS heap MB | Still 2× / 4× ms (MB) | Outcome |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      ...rows.map(
        (r) =>
          `| ${r.o.fixture.title} | ${r.o.variant.label} | ${r.o.measure ?? "—"} | ${r.first ? `${ms(r.first.roundTrip)} / ${ms(r.first.paint)}` : "—"} | ${ms(r.rt50)} / ${ms(r.rt95)} | ${ms(r.worker50)} | ${ms(r.paint50)} / ${ms(r.paint95)} | ${r.o.orbit ? `${ms(r.orbit50)} / ${ms(r.orbit95)}` : "—"} | ${r.o.seek ? `${ms(r.seek50)} / ${ms(r.seek95)} (${(1000 / r.seek50).toFixed(1)})` : "—"} | ${r.o.edit ? `${ms(r.o.edit.waits)} / ${ms(r.o.edit.alone)}` : "—"} | ${r.o.transferred !== undefined ? `${mb(r.o.transferred)} + ${mb(r.o.json ?? NaN)}` : "—"} | ${mb(r.wasm)} | ${mb(r.o.heap ?? NaN)} | ${r.o.still2 ? `${ms(r.o.still2.ms)} (${mb(r.o.still2.bytes)})${r.o.still4 ? ` / ${ms(r.o.still4.ms)} (${mb(r.o.still4.bytes)})` : ""}` : "—"} | ${outcomeText(r.o)} |`,
      ),
    ].join("\n");

  const [copied, setCopied] = useState("");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(markdown());
      setCopied("Copied.");
    } catch {
      setCopied("Copying was refused; select the text below instead.");
    }
  };

  const families = [...new Set(fixtures.map((f) => f.family))];
  return (
    <main className="bench">
      <h1>Capacity bench (#586 research)</h1>
      <p>
        Each variant runs on a fresh worker: one first request, then warm
        samples, each drawn by the production 3D or 4D renderer. Then 24
        camera-orbit frames (3D), a 13-frame scrub through the worker, three
        edits sent while a request runs, and a still at 2× (and 4× for
        production). A request over 10 s, an export over 120 s, engine memory
        past 768 MB, a reply past 64 MB or 512 MB of transferred buffers stops a
        variant and the larger ones after it.
      </p>
      <fieldset disabled={running}>
        <legend>Fixtures</legend>
        {families.map((family) => (
          <div key={family} className="bench-family">
            <strong>{family}</strong>
            {fixtures
              .filter((f) => f.family === family)
              .map((f) => (
                <label key={f.id}>
                  <input
                    type="checkbox"
                    checked={selected.has(f.id)}
                    onChange={(e) => {
                      const next = new Set(selected);
                      if (e.target.checked) next.add(f.id);
                      else next.delete(f.id);
                      setSelected(next);
                    }}
                  />{" "}
                  {f.title}{" "}
                  <span className="bench-why">
                    ({f.why};{" "}
                    {(f.variants as Variant[]).map((v) => v.label).join(" → ")})
                  </span>
                </label>
              ))}
          </div>
        ))}
        <label>
          Warm samples{" "}
          <select
            value={count}
            onChange={(e) => setCount(Number(e.target.value))}
          >
            {[6, 12, 24].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
      </fieldset>
      <div className="bench-actions">
        <button type="button" onClick={run} disabled={running}>
          Run selected
        </button>
        <button
          type="button"
          onClick={() => (stop.current = true)}
          disabled={!running}
        >
          Stop after this sample
        </button>
        <button
          type="button"
          onClick={copy}
          disabled={running || !outcomes.length}
        >
          Copy results
        </button>
        <span role="status">{copied || status}</span>
      </div>
      <div className="bench-art" aria-hidden="true">
        {shown?.kind === "spatial" && (
          <SpatialPlot
            id="bench-artwork"
            result={shown.result}
            dark={theme.dark}
            scheme={theme.scheme}
            layers={shown.layers}
            reset={0}
            spinning={false}
            override={shown.view}
            onViewport={() => {}}
            onError={() => {}}
          />
        )}
        {shown?.kind === "tesseract" && (
          <FourPlot
            id="bench-artwork"
            result={shown.result}
            config={shown.config}
            dark={theme.dark}
            scheme={theme.scheme}
            layers={fourLayers}
            view={fourView}
            onView={() => {}}
          />
        )}
      </div>
      <div className="bench-results">
        <table>
          <thead>
            <tr>
              <th>Fixture</th>
              <th>Variant</th>
              <th>Drew</th>
              <th>Warm round trip p50 / p95</th>
              <th>Paint p50 / p95</th>
              <th>Orbit p50 / p95</th>
              <th>Seek p50 / p95</th>
              <th>Edit waits</th>
              <th>Engine MB</th>
              <th>Outcome</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td>{r.o.fixture.title}</td>
                <td>{r.o.variant.label}</td>
                <td>{r.o.measure ?? "—"}</td>
                <td>
                  {ms(r.rt50)} / {ms(r.rt95)}
                </td>
                <td>
                  {ms(r.paint50)} / {ms(r.paint95)}
                </td>
                <td>
                  {r.o.orbit ? `${ms(r.orbit50)} / ${ms(r.orbit95)}` : "—"}
                </td>
                <td>{r.o.seek ? `${ms(r.seek50)} / ${ms(r.seek95)}` : "—"}</td>
                <td>{r.o.edit ? ms(r.o.edit.waits) : "—"}</td>
                <td>{mb(r.wasm)}</td>
                <td>{outcomeText(r.o)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {outcomes.length > 0 && !running && (
        <textarea readOnly value={markdown()} rows={8} />
      )}
    </main>
  );
}
