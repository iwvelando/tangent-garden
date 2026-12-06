// #585 research bench (?research=585): runs each CAP3 fixture through the
// real worker, WASM engine, transport and production renderer on a
// dedicated worker per variant, and reports what the owner's devices do
// with it. Nothing here is reachable without the parameter, and nothing
// from this branch merges.
import { useLayoutEffect, useRef, useState } from "react";
import { EngineClient } from "../engine-client";
import { Plot } from "../Plot";
import { defaultLayers } from "../planar-layers";
import { defaultLength } from "../planar-link";
import { LaceStill } from "../lace/Drawing";
import { GardenStill } from "../garden/Drawing";
import { PairedDrawing } from "../loom/Drawing";
import { ShortenStill } from "../shorten/Drawing";
import { centerOf, extentOf, familyTimes } from "../shorten/model";
import { movedResult } from "../lace/model";
import { useTheme } from "../useTheme";
import { fixtures, probeEdit, type Fixture, type Variant } from "./fixtures";
import "./bench.css";

// Abort ceilings, set before any run (#585 plan): one request over 10 s,
// engine memory past 768 MB, or a reply past 64 MB stops a variant and
// every larger one in its ladder.
const ceilings = { ms: 10_000, wasm: 768 * 2 ** 20, bytes: 64 * 2 ** 20 };

type Sample = {
  roundTrip: number;
  worker: number;
  bytes: number;
  commit: number;
  paint: number;
  wasm: number;
};
type Outcome = {
  fixture: Fixture;
  variant: Variant;
  start?: number;
  samples: Sample[];
  aborted?: string;
  error?: string;
  probe?: { alone: number; waits: number };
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

type Shown = { fixture: Fixture; reply: any; source?: any; n: number };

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
  const painted = useRef<
    ((t: { commit: number; paint: number }) => void) | undefined
  >(undefined);
  const paintStart = useRef(0);
  const stop = useRef(false);

  useLayoutEffect(() => {
    const done = painted.current;
    if (!shown || !done) return;
    const commit = now() - paintStart.current;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        painted.current = undefined;
        done({ commit, paint: now() - paintStart.current });
      }),
    );
  }, [shown]);

  const paint = (s: Omit<Shown, "n">) =>
    new Promise<{ commit: number; paint: number }>((resolve) => {
      painted.current = resolve;
      paintStart.current = now();
      setShown({ ...s, n: Math.random() });
    });

  async function runVariant(fixture: Fixture, variant: Variant) {
    const out: Outcome = { fixture, variant, samples: [] };
    const client = new EngineClient();
    let source: any;
    try {
      const t0 = now();
      const caps = await client.research585({
        action: "research585Caps",
        caps: variant.caps,
      });
      if (caps.error) throw new Error(caps.error);
      out.start = now() - t0;
      // The first sample is the worker's first engine call; the rest warm.
      for (let k = 0; k <= count && !stop.current; k++) {
        setStatus(
          `${fixture.title} · ${variant.label} · ${k === 0 ? "first" : `${k}/${count}`}`,
        );
        const t = now();
        let reply = await client.research585(variant.message(k), ceilings.ms);
        if (reply.error) throw new Error(reply.error);
        let worker = reply.research.workerMs as number;
        let bytes = reply.research.bytes as number;
        if (variant.nest) {
          const times = familyTimes(
            reply.result.end,
            variant.nest,
            fixture.render.kind === "shorten"
              ? fixture.render.study.spacing
              : "radius",
          );
          const m = variant.message(k) as { shorten: object };
          const nest = await client.research585(
            { action: "shorten", shorten: { ...m.shorten, times } },
            ceilings.ms,
          );
          if (nest.error) throw new Error(nest.error);
          worker += nest.research.workerMs;
          bytes += nest.research.bytes;
          reply = nest;
        }
        const roundTrip = now() - t;
        if (fixture.render.kind === "laceFrame" && k === 0)
          source = (
            await client.research585(
              {
                action: "lace",
                lace: (variant.message(0) as any).laceFrame.lace,
              },
              ceilings.ms,
            )
          ).result;
        const drawn = await paint({ fixture, reply, source });
        const sample: Sample = {
          roundTrip,
          worker,
          bytes,
          ...drawn,
          wasm: reply.research.wasmBytes,
        };
        out.samples.push(sample);
        if (sample.wasm > ceilings.wasm) {
          out.aborted = `engine memory ${mb(sample.wasm)} MB`;
          break;
        }
        if (sample.bytes > ceilings.bytes) {
          out.aborted = `reply ${mb(sample.bytes)} MB`;
          break;
        }
      }
      if (fixture.probe && !out.aborted && !stop.current) {
        // An edit sent 30 ms after the request waits for all of it: the
        // worker cannot stop a call in flight.
        const alone: number[] = [],
          waits: number[] = [];
        for (let r = 0; r < 3; r++) {
          setStatus(
            `${fixture.title} · ${variant.label} · edit probe ${r + 1}/3`,
          );
          const t = now();
          const big = client.research585(variant.message(r + 1), ceilings.ms);
          await new Promise((f) => setTimeout(f, 30));
          const e = now();
          const edit = client.research585(probeEdit(), ceilings.ms);
          await edit;
          waits.push(now() - e);
          await big;
          alone.push(now() - t);
        }
        out.probe = { alone: median(alone), waits: median(waits) };
      }
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      if (/timed out/.test(text))
        out.aborted = `a request passed ${ceilings.ms / 1000} s`;
      else out.error = text;
    } finally {
      client.dispose();
    }
    return out;
  }

  async function run() {
    stop.current = false;
    setRunning(true);
    setOutcomes([]);
    const all: Outcome[] = [];
    for (const fixture of fixtures) {
      if (!selected.has(fixture.id)) continue;
      for (const variant of fixture.variants) {
        if (stop.current) break;
        const o = await runVariant(fixture, variant);
        all.push(o);
        setOutcomes([...all]);
        // A ladder stops at its first failure.
        if (o.aborted || o.error) break;
      }
    }
    setStatus(stop.current ? "Stopped." : "Done.");
    setRunning(false);
  }

  const rows = outcomes.map((o) => {
    const warm = o.samples.slice(1);
    const pick = (f: (s: Sample) => number) => warm.map(f);
    return {
      o,
      first: o.samples[0],
      rt50: median(pick((s) => s.roundTrip)),
      rt95: quantile(
        pick((s) => s.roundTrip),
        0.95,
      ),
      worker50: median(pick((s) => s.worker)),
      paint50: median(pick((s) => s.paint)),
      paint95: quantile(
        pick((s) => s.paint),
        0.95,
      ),
      bytes: median(pick((s) => s.bytes)),
      wasm: Math.max(...o.samples.map((s) => s.wasm)),
    };
  });

  const markdown = () =>
    [
      `#585 bench · ${navigator.userAgent} · ${new Date().toISOString()} · ${count} warm samples after the first`,
      "",
      "| Fixture | Variant | Worker start | First: round trip / paint | Warm round trip p50 / p95 | Worker p50 | Paint p50 / p95 | Reply MB | Engine memory MB | Edit waits / request alone | Outcome |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      ...rows.map(
        (r) =>
          `| ${r.o.fixture.title} | ${r.o.variant.label} | ${ms(r.o.start ?? NaN)} | ${r.first ? `${ms(r.first.roundTrip)} / ${ms(r.first.paint)}` : "—"} | ${ms(r.rt50)} / ${ms(r.rt95)} | ${ms(r.worker50)} | ${ms(r.paint50)} / ${ms(r.paint95)} | ${mb(r.bytes)} | ${mb(r.wasm)} | ${r.o.probe ? `${ms(r.o.probe.waits)} / ${ms(r.o.probe.alone)}` : "—"} | ${r.o.aborted ? `aborted: ${r.o.aborted}` : r.o.error ? `refused: ${r.o.error}` : `ok (${r.o.samples.length - 1} warm)`} |`,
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
      <h1>Capacity bench (#585 research)</h1>
      <p>
        Each variant runs on a fresh worker: one first request, then warm
        samples, each drawn by the production renderer. Times are from sending a
        request to its reply, and from setting the result to the second
        animation frame after React commits it. A request over 10 s, engine
        memory past 768 MB or a reply past 64 MB stops a variant and the larger
        ones after it.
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
                    ({f.why}; {f.variants.map((v) => v.label).join(" → ")})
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
        {shown && <Art shown={shown} dark={theme.dark} />}
      </div>
      <div className="bench-results">
        <table>
          <thead>
            <tr>
              <th>Fixture</th>
              <th>Variant</th>
              <th>First round trip / paint</th>
              <th>Warm round trip p50 / p95</th>
              <th>Paint p50 / p95</th>
              <th>Reply MB</th>
              <th>Engine MB</th>
              <th>Edit waits</th>
              <th>Outcome</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td>{r.o.fixture.title}</td>
                <td>{r.o.variant.label}</td>
                <td>
                  {r.first
                    ? `${ms(r.first.roundTrip)} / ${ms(r.first.paint)}`
                    : "—"}
                </td>
                <td>
                  {ms(r.rt50)} / {ms(r.rt95)}
                </td>
                <td>
                  {ms(r.paint50)} / {ms(r.paint95)}
                </td>
                <td>{mb(r.bytes)}</td>
                <td>{mb(r.wasm)}</td>
                <td>{r.o.probe ? ms(r.o.probe.waits) : "—"}</td>
                <td>
                  {r.o.aborted
                    ? `aborted: ${r.o.aborted}`
                    : r.o.error
                      ? `refused: ${r.o.error}`
                      : "ok"}
                </td>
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

const camera = { x: 0, y: 0, zoom: 1 };
function Art({ shown, dark }: { shown: Shown; dark: boolean }) {
  const { fixture, reply } = shown;
  const common = {
    camera,
    dark,
    scheme: "default" as const,
    weight: "regular" as const,
  };
  switch (fixture.render.kind) {
    case "plot":
      return (
        <Plot
          result={reply.result}
          config={reply.config}
          layers={defaultLayers}
          dark={dark}
          length={defaultLength}
          reset={shown.n}
          id="bench-artwork"
        />
      );
    case "lace":
    case "laceFrame":
      return (
        <LaceStill
          {...common}
          result={
            fixture.render.kind === "lace"
              ? reply.result
              : movedResult(shown.source, reply.result)
          }
          edges
          motif
          presentation="complete"
          selected={-1}
          metadata={{}}
        />
      );
    case "garden":
      return (
        <GardenStill
          {...common}
          result={reply.result}
          presentation="complete"
          selected={-1}
          metadata={{}}
        />
      );
    case "loom": {
      const pane = (p: "source" | "image") => ({
        ...common,
        result: reply.result,
        marker: reply.result.marker,
        pane: p,
        selected: -1,
      });
      return (
        <PairedDrawing
          source={pane("source")}
          image={pane("image")}
          metadata={{}}
        />
      );
    }
    case "shorten": {
      const study = fixture.render.study;
      const contours = reply.result.contours;
      return (
        <ShortenStill
          {...common}
          extent={extentOf(study, contours[0])}
          {...(study.family === "loop" &&
            contours[0] && { center: centerOf(contours[0]) })}
          family={contours}
          framing={study.framing}
          nest={study.nest}
          metadata={{}}
        />
      );
    }
  }
}
