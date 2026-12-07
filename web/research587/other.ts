// #587 research bench: the fixtures that run on the bench page itself
// rather than in a notebook. Nothing here is reachable without
// ?research=587, and nothing from this branch merges.
import { EngineClient } from "../engine-client";
import { presets } from "../presets";
import { planarStudy } from "../planar-link";
import { maxLinkLength, readStudyLink } from "../study-link";
import { canvasFits } from "../export-image";
import { videoConfig } from "../export-formats";
import {
  exportBaseSize,
  exportEncoding,
  exportScales,
  largestScale,
  type ExportLayout,
} from "../export-quality";

export type Row = { group: string; case: string; result: string };
type Fixture = {
  id: string;
  title: string;
  run: (status: (s: string) => void, stopped: () => boolean) => Promise<Row[]>;
};

const now = () => performance.now();
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)];
};

// The same generated formulas as engine/research587_formula_test.go.
export function harmonic(fn: string, terms: number, shift: number) {
  const out: string[] = [];
  for (let k = 1; k <= terms; k++)
    out.push(`${(1 / k).toFixed(3)}*${fn}(${k}*t+${(shift * k).toFixed(2)})`);
  return out.join("+");
}

const formula: Fixture = {
  id: "formula",
  title: "Formula length: a diacaustic of the pedal in WebAssembly",
  run: async (status, stopped) => {
    const rows: Row[] = [];
    const base = presets.find((p) => p.title === "Through a parabola")!;
    for (const terms of [1, 4, 16, 40]) {
      if (stopped()) break;
      status(`formula: ${terms} terms`);
      const config = structuredClone(base.config);
      config.curve.format = "parametric";
      config.curve.x = harmonic("cos", terms, 0.1);
      config.curve.y = harmonic("sin", terms, 0.2);
      Object.assign(config, {
        kind: "diacaustic",
        input: "pedal",
        samples: 4096,
        lines: Math.min(config.lines, 64),
        adaptive: false,
      });
      const client = new EngineClient();
      try {
        const times: number[] = [];
        let first = NaN;
        for (let k = 0; k < 4; k++) {
          const t = now();
          await client.compute(config);
          const d = now() - t;
          if (k === 0) first = d;
          else times.push(d);
          if (d > 10_000) break;
        }
        rows.push({
          group: "Formula length (4,096 samples)",
          case: `${terms}-term harmonic sum, ${config.curve.x.length + config.curve.y.length} characters`,
          result: `first ${first.toFixed(0)} ms; warm median ${median(times).toFixed(0)} ms (${times.length})`,
        });
      } catch (e) {
        rows.push({
          group: "Formula length (4,096 samples)",
          case: `${terms} terms`,
          result: `error: ${(e as Error).message}`,
        });
      } finally {
        client.dispose();
      }
    }
    return rows;
  },
};

async function deflate(text: string) {
  const stream = new Blob([text])
    .stream()
    .pipeThrough(new CompressionStream("deflate-raw"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

const links: Fixture = {
  id: "links",
  title: "Hostile links and expressions",
  run: async (status) => {
    const rows: Row[] = [];
    const cases: [string, () => Promise<string>][] = [
      [
        "a deflate bomb: 16 MiB of spaces",
        () => deflate(" ".repeat(16 * 2 ** 20)),
      ],
      [
        "nesting 120,000 deep (240 KB)",
        () =>
          deflate(
            `{"v":1,"notebook":"2d","study":${"[".repeat(120000)}${"]".repeat(120000)}}`,
          ),
      ],
      [
        "a v2 delta of 16,385 members",
        () => {
          const delta: Record<string, number> = {};
          for (let i = 0; i <= 16384; i++) delta[`k${i}`] = i;
          return deflate(JSON.stringify({ v: 2, notebook: "2d", delta }));
        },
      ],
      [
        "incompressible bytes at the length limit",
        async () => {
          const bytes = crypto.getRandomValues(
            new Uint8Array(Math.floor((maxLinkLength * 3) / 4)),
          );
          let binary = "";
          for (const b of bytes) binary += String.fromCharCode(b);
          return btoa(binary)
            .replace(/\+/g, "-")
            .replace(/\//g, "_")
            .replace(/=+$/, "");
        },
      ],
    ];
    for (const [name, make] of cases) {
      status(`links: ${name}`);
      const token = await make();
      const t = now();
      let outcome: string;
      try {
        const { study } = await readStudyLink(token);
        planarStudy(study);
        outcome = "opened";
      } catch (e) {
        outcome = `refused: ${(e as Error).message}`;
      }
      rows.push({
        group: "Links",
        case: `${name} (${token.length.toLocaleString("en-US")}-character token)`,
        result: `${(now() - t).toFixed(1)} ms; ${outcome}`,
      });
    }
    const client = new EngineClient();
    try {
      const nested = (depth: number) => {
        const core = "(".repeat(depth) + "1" + ")".repeat(depth);
        return (
          core + "+0".repeat(Math.max(0, Math.floor((1024 - core.length) / 2)))
        );
      };
      for (const [name, text] of [
        ["1,024 bytes nested 63 deep", nested(63)],
        ["nested 65 deep", nested(65)],
        ["1,025 bytes", "1" + "+1".repeat(512)],
        [
          "1,024 bytes of sines",
          ("sin(" + "1" + ")+").repeat(146).slice(0, 1022) + "+1",
        ],
      ] as const) {
        status(`expressions: ${name}`);
        const t = now();
        let outcome: string;
        try {
          await client.scalars([text]);
          outcome = "evaluated";
        } catch (e) {
          outcome = `refused: ${(e as Error).message}`;
        }
        rows.push({
          group: "Expressions",
          case: `${name} (${text.length} bytes)`,
          result: `${(now() - t).toFixed(1)} ms; ${outcome}`,
        });
      }
    } finally {
      client.dispose();
    }
    return rows;
  },
};

const output: Fixture = {
  id: "output",
  title: "Output: the sizes this device can draw",
  run: async () => {
    const rows: Row[] = [];
    for (const [page, base] of [
      ["a page", { width: 1000, height: 760 }],
      ["paired panes", { width: 2000, height: 760 }],
    ] as const) {
      const fits = [1, 2, 3, 4, 5, 6, 8].map(
        (k) =>
          `${k}× ${canvasFits({ width: base.width * k, height: base.height * k }) ? "yes" : "no"}`,
      );
      rows.push({
        group: "Still canvas",
        case: `${page}, ${base.width} × ${base.height}`,
        result: fits.join(", "),
      });
    }
    for (const layout of [undefined, "columns", "rows", "grid"] as (
      ExportLayout | undefined
    )[]) {
      const top = largestScale(canvasFits, layout);
      const size = exportEncoding({ scale: top, quality: 100, layout });
      // Past the offered 2×, sized as exportEncoding would.
      const base = exportBaseSize(layout);
      const beyond = { width: base.width * 3, height: base.height * 3 };
      rows.push({
        group: "Movie canvas",
        case: layout ?? "single page",
        result: `largest offered ${top}× (${size.width} × ${size.height}) of ${exportScales.at(-1)}×; 3× (${beyond.width} × ${beyond.height}) ${canvasFits(beyond) ? "would fit" : "would not fit"}`,
      });
    }
    // The app's own encoder configuration at each movie size, 30 fps.
    const codecs: string[] = [];
    const VE = (globalThis as { VideoEncoder?: typeof VideoEncoder })
      .VideoEncoder;
    if (VE)
      for (const [scale, layout] of [
        [1, undefined],
        [2, undefined],
        [2, "columns"],
        [2, "grid"],
        [3, "grid"],
      ] as [number, ExportLayout | undefined][]) {
        const base = exportBaseSize(layout);
        const encoding = {
          width: Math.round(base.width * scale),
          height: Math.round(base.height * scale),
          scale,
          compression: 1,
        };
        let support: { supported?: boolean } = { supported: false };
        try {
          support = await VE.isConfigSupported(videoConfig(encoding, 30));
        } catch {
          // videoConfig refuses a size past H.264's levels.
        }
        codecs.push(
          `${encoding.width} × ${encoding.height} ${support.supported ? "yes" : "no"}`,
        );
      }
    rows.push({
      group: "H.264 encoder",
      case: "the app's configuration, 30 fps",
      result: VE ? codecs.join(", ") : "no VideoEncoder",
    });
    return rows;
  },
};

export const otherFixtures: Fixture[] = [output, links, formula];
