// #704 research page (?research=704): the long histories, each a link into
// the real notebook with the limits lifted, and a bench that drives those
// notebooks' own three-body studies. Nothing here is reachable without the
// parameter, and nothing from this branch merges.
import { useEffect, useRef, useState } from "react";
import { EngineClient } from "../engine-client";
import { presetStudy as planarPreset, type PlanarStudy } from "../planar-link";
import { presetStudy as spatialPreset } from "../spatial/link";
import { writeStudyLink } from "../study-link";
import { ThreeBodyPreview } from "../threebody/Preview";
import { SpacePreview } from "../threebody/SpacePreview";
import { configurationStudy, threeBodyRequest } from "../threebody/model";
import { useTheme } from "../useTheme";
import { fixtures, heaviest, type Fixture } from "./fixtures";
import { painted } from "./Trails";
import { trails } from "./flag";
import "../workspace.css";
import "./bench.css";

const now = () => performance.now();
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const frame = () => new Promise<number>((r) => requestAnimationFrame(r));
const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length
    ? s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]
    : NaN;
};
const round = (x: number, d = 0) => (Number.isFinite(x) ? x.toFixed(d) : "—");

async function until<T>(f: () => T | undefined | null | false, limit = 60000) {
  const began = now();
  for (;;) {
    const v = f();
    if (v) return v;
    if (now() - began > limit) throw new Error("timed out");
    await pause(20);
  }
}
const button = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("dialog button")].find(
    (b) => b.textContent?.trim() === name,
  );
const drawing = () =>
  document.querySelector<SVGSVGElement>(
    "#threebody-artwork[aria-busy=false], #threebody-space-artwork[aria-busy=false]",
  );
function slide(to: number) {
  const el = document.querySelector<HTMLInputElement>(
    "dialog input[type=range][aria-label='Animation progress']",
  )!;
  Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!.call(el, String(to));
  el.dispatchEvent(new Event("input", { bubbles: true }));
}
const fact = (name: string) =>
  [...document.querySelectorAll("dialog dt")]
    .find((d) => d.textContent === name)
    ?.nextElementSibling?.textContent?.trim() ?? "—";

type Row = {
  title: string;
  open?: number;
  kept: string;
  prepared: string;
  seek: number[];
  gaps: number[];
  fill: number[];
  error?: string;
};

export default function Bench() {
  const theme = useTheme();
  const [links, setLinks] = useState<Record<string, string>>({});
  const [shown, setShown] = useState<Fixture>();
  const [rows, setRows] = useState<Row[]>([]);
  const [stop, setStop] = useState<string>("");
  const [status, setStatus] = useState("");
  const canceled = useRef(false);
  useEffect(() => {
    for (const f of [...fixtures, heaviest])
      void (async () => {
        const token = f.planar
          ? await writeStudyLink("2d", {
              ...planarPreset(0),
              threeBody: f.planar,
            })
          : await writeStudyLink("3d", {
              ...spatialPreset(0),
              threeBody: f.spatial,
            });
        setLinks((l) => ({
          ...l,
          [f.id]: `?research=704&app${f.spatial ? "&study=3d" : ""}#s=${token}`,
        }));
      })();
  }, []);

  // One fixture in the real study: opened, sought twelve times, then played
  // for eight seconds from the middle.
  async function measure(f: Fixture): Promise<Row> {
    const row: Row = {
      title: f.title,
      kept: "—",
      prepared: "—",
      seek: [],
      gaps: [],
      fill: [],
    };
    const began = now();
    setShown(f);
    try {
      await until(() => document.querySelector("dialog[open]"));
      await until(drawing, 120000);
      await frame();
      row.open = now() - began;
      row.kept = fact("Kept");
      row.prepared = fact("Prepared").split(";")[0];
      await pause(400);
      for (let k = 0; k < 12; k++) {
        const at = now();
        slide(((k * 7) % 12) / 12 + 0.04);
        await frame();
        await frame();
        row.seek.push(now() - at);
        row.fill.push(painted.trail);
      }
      slide(0.5);
      await frame();
      await frame();
      button("Resume motion")?.click();
      await pause(300);
      let last = await frame();
      const end = now() + 8000;
      while (now() < end && button("Pause motion")) {
        const t = await frame();
        row.gaps.push(t - last);
        last = t;
      }
      button("Stop motion")?.click();
    } catch (e) {
      row.error = (e as Error).message;
    }
    setShown(undefined);
    await pause(400);
    return row;
  }
  // How long after a long run is stopped the engine answers an ordinary
  // history again, from a fresh worker.
  async function stopping() {
    const q = threeBodyRequest(
      configurationStudy("figure-eight"),
      (await new EngineClient().threeBodyCorpus())[0],
    );
    const times: number[] = [];
    let reached = 0;
    for (let k = 0; k < 5; k++) {
      const client = new EngineClient();
      const spatial = new EngineClient();
      const corpus = await spatial.threeBodySpatialCorpus();
      spatial.dispose();
      client
        .threeBodyLong(
          {
            spatial: {
              bodies: corpus.find((c) => c.name === "spatial-pythagorean")!
                .bodies,
              duration: 10000,
              samples: 2,
            },
          },
          (p) => (reached = Math.max(reached, p.attempts)),
        )
        .catch(() => {});
      await pause(1500);
      const at = now();
      client.dispose();
      const next = new EngineClient();
      await next.threeBody(q);
      times.push(now() - at);
      next.dispose();
    }
    setStop(
      `Stopping: ${round(quantile(times, 0.5))} ms (longest ${round(Math.max(...times))}) from Stop to the next history; ${reached.toLocaleString("en-US")} steps in 1.5 s.`,
    );
  }
  async function run(list: Fixture[]) {
    canceled.current = false;
    setRows([]);
    setStop("");
    const before = scrollY;
    const one = async (f: Fixture, svg: boolean) => {
      if (canceled.current) return;
      setStatus(`Measuring: ${f.title}`);
      trails.svg = svg;
      const row = await measure(f);
      trails.svg = false;
      if (svg) row.title += " (trails as SVG)";
      setRows((r) => [...r, row]);
    };
    for (const f of list) await one(f, false);
    // How the shipped way of drawing a trail would do with the longest.
    if (list.length > 1)
      for (const id of ["rosette", "polar"])
        await one(
          list.find((f) => f.id === id)!,
          true,
        );
    if (!canceled.current && list.length > 1) {
      setStatus("Measuring: stopping a long run");
      await stopping().catch((e) => setStop(`Stopping: ${e.message}`));
    }
    setStatus("Finished.");
    scrollTo(0, before);
  }
  const text = () =>
    [
      "| history | open ms | kept | prepared | seek p50 / p95 ms | trail redraw p50 / max ms | frame p50 / p95 ms | frames per second |",
      "|---|---|---|---|---|---|---|---|",
      ...rows.map(
        (r) =>
          `| ${r.title} | ${round(r.open ?? NaN)} | ${r.kept} | ${r.prepared} | ${round(quantile(r.seek, 0.5))} / ${round(quantile(r.seek, 0.95))} | ${round(quantile(r.fill, 0.5), 1)} / ${round(Math.max(...r.fill), 1)} | ${round(quantile(r.gaps, 0.5), 1)} / ${round(quantile(r.gaps, 0.95), 1)} | ${round((1000 * r.gaps.length) / r.gaps.reduce((a, b) => a + b, 0), 1)}${r.error ? ` (${r.error})` : ""} |`,
      ),
      "",
      stop,
    ].join("\n");
  const base = (s: object) => s as unknown as PlanarStudy;
  return (
    <div className={theme.dark ? "app dark" : "app"} style={theme.style}>
      <main className="research704">
        <h1>Long three-body histories</h1>
        <p>
          A research preview for #704. Each opens in the real notebook, where
          the duration now goes to 10,000. Use Back to return here.
        </p>
        <ul>
          {fixtures.map((f) => (
            <li key={f.id}>
              <a href={links[f.id]}>{f.title}</a>
              <span>{f.note}</span>
            </li>
          ))}
          <li>
            <a href={links[heaviest.id]}>{heaviest.title}</a>
            <span>{heaviest.note}</span>
          </li>
          <li>
            <a href="?research=704&app">The notebooks, with limits lifted</a>
            <span>Try your own: raise any three-body study's Duration.</span>
          </li>
        </ul>
        <h2>Measurements</h2>
        <p>
          About two minutes. It opens each history, seeks and plays it by
          itself; leave the page in front.
        </p>
        <p className="research704-buttons">
          <button onClick={() => void run(fixtures)}>Run measurements</button>
          <button onClick={() => void run([heaviest])}>
            Run the heaviest alone
          </button>
          <button
            disabled={!rows.length}
            onClick={() => void navigator.clipboard.writeText(text())}
          >
            Copy results
          </button>
        </p>
        <p role="status">{status}</p>
        {rows.length > 0 && <pre>{text()}</pre>}
      </main>
      {shown?.planar && (
        <ThreeBodyPreview
          entry={{
            study: base({ ...planarPreset(0), threeBody: shown.planar }),
            via: "pointer",
            restoreFocus: () => {},
          }}
          onReturn={() => {
            canceled.current = true;
            setShown(undefined);
          }}
        />
      )}
      {shown?.spatial && (
        <SpacePreview
          entry={{
            study: { ...spatialPreset(0), threeBody: shown.spatial },
            via: "pointer",
            restoreFocus: () => {},
          }}
          onReturn={() => {
            canceled.current = true;
            setShown(undefined);
          }}
        />
      )}
    </div>
  );
}
