// #587 research only (nothing from this branch merges): runs the bench
// (?research=587) in Chromium, prints its table, and independently decodes
// each movie variant's file with ffprobe and ffmpeg.
import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

const out = process.env.R587_OUT ?? "test-results/research587";

test("the #587 bench", async ({ page }) => {
  test.setTimeout(Number(process.env.R587_TIMEOUT ?? 3_600_000));
  mkdirSync(out, { recursive: true });
  await page.goto("/?research=587");
  await page.locator("fieldset .check").first().waitFor();
  const only = process.env.R587_FIXTURES?.split(",");
  if (only)
    for (const box of await page.locator("fieldset .check input").all()) {
      const label = (await box.locator("xpath=..").textContent()) ?? "";
      if (/pixels first/.test(label)) continue;
      await box.setChecked(only.some((o) => label.includes(o)));
    }
  console.log(
    await page
      .locator("fieldset .check")
      .evaluateAll((ls) =>
        ls
          .map(
            (l) =>
              `${(l.querySelector("input") as HTMLInputElement).checked ? "x" : " "} ${l.textContent}`,
          )
          .join("\n"),
      ),
  );
  if (process.env.R587_REPEATS)
    await page
      .getByLabel("Timing runs per variant")
      .fill(process.env.R587_REPEATS);
  // Desktop memory: the page's JS heap and its ArrayBuffer backing store,
  // sampled through the DevTools protocol every 100 ms. A same-origin frame
  // shares the page's heap.
  // Chromium alone speaks the protocol; elsewhere no trace is taken.
  const cdp = await page
    .context()
    .newCDPSession(page)
    .catch(() => null);
  const trace: { t: number; heap: number; buffers: number }[] = [];
  let tracing = !!cdp;
  const sampling = (async () => {
    while (tracing) {
      const u = (await cdp!.send("Runtime.getHeapUsage").catch(() => null)) as {
        usedSize: number;
        backingStorageSize?: number;
      } | null;
      if (u)
        trace.push({
          t: Date.now(),
          heap: u.usedSize,
          buffers: u.backingStorageSize ?? NaN,
        });
      await new Promise((r) => setTimeout(r, 100));
    }
  })();
  if (process.env.R587_NO_FRAMES)
    await page.getByLabel("Check every frame's pixels first").uncheck();
  if (process.env.R587_CHECK_ALL)
    await page
      .getByLabel("Check pixels on every run (slower; for repeatability)")
      .check();
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.getByRole("status")).toContainText(/Done\.|Stopped\./, {
    timeout: Number(process.env.R587_TIMEOUT ?? 3_600_000),
  });
  tracing = false;
  await sampling;
  const spans: {
    fixture: string;
    variant: string;
    pass: string;
    startedAt: number;
    endedAt: number;
  }[] = await page.evaluate(() =>
    (
      (
        window as unknown as {
          __bench587?: {
            runs: {
              fixture: { id: string };
              variant: { r587: string };
              pass: string;
              startedAt: number;
              endedAt: number;
            }[];
          };
        }
      ).__bench587?.runs ?? []
    ).map((r) => ({
      fixture: r.fixture.id,
      variant: r.variant.r587,
      pass: r.pass,
      startedAt: r.startedAt,
      endedAt: r.endedAt,
    })),
  );
  const memory = [
    "| Fixture | Variant | Pass | Heap at start MB | Peak heap MB | Peak ArrayBuffers MB | Samples |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const r of spans) {
    const inside = trace.filter((x) => x.t >= r.startedAt && x.t <= r.endedAt);
    if (!inside.length) continue;
    const mbs = (x: number) => (x / 2 ** 20).toFixed(0);
    memory.push(
      `| ${r.fixture} | ${r.variant} | ${r.pass} | ${mbs(inside[0].heap)} | ${mbs(Math.max(...inside.map((x) => x.heap)))} | ${mbs(Math.max(...inside.map((x) => x.buffers)))} | ${inside.length} |`,
    );
  }
  writeFileSync(`${out}/memory.md`, memory.join("\n"));
  console.log(memory.join("\n"));
  const markdown = await page.locator(".bench587-results").textContent();
  writeFileSync(`${out}/bench.md`, markdown ?? "");
  console.log(markdown);
  // Each variant's frame-check file, decoded independently.
  const files: {
    fixture: string;
    variant: string;
    data: string;
    hashes?: string;
  }[] = await page.evaluate(async (all) => {
    const runs =
      (
        window as unknown as {
          __bench587?: {
            runs: {
              fixture: { id: string };
              variant: { r587: string };
              pass: string;
              records: { outcome?: string; file?: Blob }[];
            }[];
          };
        }
      ).__bench587?.runs ?? [];
    const out = [];
    const seen = new Map<string, number>();
    for (const r of runs) {
      const key = `${r.fixture.id}|${r.variant.r587}`;
      const index = seen.get(key) ?? 0;
      seen.set(key, index + 1);
      if (!all && index > 1) continue;
      const file = r.records.filter((x) => x.outcome === "done").at(-1)?.file;
      if (!file) continue;
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 0x8000)
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      out.push({
        fixture: r.fixture.id,
        variant: r.variant.r587 + (index === 0 ? "" : `-run${index + 1}`),
        hashes: r.records
          .filter((x) => x.outcome === "done")
          .at(-1)
          ?.frames.map((x) => x.hash ?? "")
          .join(" "),
        data: btoa(binary),
      });
    }
    return out;
  }, !!process.env.R587_CHECK_ALL);
  const lines = [
    "| Fixture | Variant | Bytes (sha-256) | ffprobe frames | Duration s | Frame durations ms | First / interior / last decoded (sha-256) |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const f of files) {
    const path = `${out}/${f.fixture}-${f.variant}.mp4`;
    const bytes = Buffer.from(f.data, "base64");
    writeFileSync(path, bytes);
    const probe = JSON.parse(
      execFileSync("ffprobe", [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height,nb_frames,duration:frame=duration_time,best_effort_timestamp_time",
        "-of",
        "json",
        path,
      ]).toString(),
    );
    const frames = probe.frames as { duration_time?: string }[];
    const durations = [
      ...new Set(frames.map((x) => Math.round(Number(x.duration_time) * 1000))),
    ].join("/");
    const n = frames.length;
    const decoded = [0, Math.floor(n / 2), n - 1].map((k) =>
      createHash("sha256")
        .update(
          execFileSync(
            "ffmpeg",
            [
              "-v",
              "error",
              "-i",
              path,
              "-vf",
              `select=eq(n\\,${k})`,
              "-vframes",
              "1",
              "-f",
              "rawvideo",
              "-pix_fmt",
              "rgb24",
              "-",
            ],
            { maxBuffer: 64 * 2 ** 20 },
          ),
        )
        .digest("hex")
        .slice(0, 8),
    );
    lines.push(
      `| ${f.fixture} | ${f.variant} | ${bytes.length} (${createHash("sha256").update(bytes).digest("hex").slice(0, 8)}) | ${n} | ${probe.streams[0].duration} | ${durations} | ${decoded.join(" / ")} |`,
    );
  }
  // Decoded agreement between the two variants of each fixture: the
  // encoder need not be deterministic, so PSNR over every frame.
  lines.push(
    "",
    "| Fixture | Variants compared | Mean PSNR dB (min) |",
    "| --- | --- | --- |",
  );
  for (const id of [...new Set(files.map((f) => f.fixture))]) {
    const mine = files.filter((f) => f.fixture === id);
    const main = mine.find((f) => f.variant === "probe");
    const trial = mine.find(
      (f) => f.variant !== "probe" && !f.variant.includes("-run"),
    );
    const again = mine.find((f) => f.variant === "probe-run2");
    for (const pair of [
      [main, trial],
      [main, again],
    ]) {
      if (!pair[0] || !pair[1]) continue;
      const [a, b] = pair.map((f) => `${out}/${f!.fixture}-${f!.variant}.mp4`);
      const report = execFileSync(
        "ffmpeg",
        [
          "-v",
          "info",
          "-i",
          a,
          "-i",
          b,
          "-lavfi",
          "psnr=stats_file=-",
          "-f",
          "null",
          "-",
        ],
        { maxBuffer: 64 * 2 ** 20, stdio: ["ignore", "pipe", "pipe"] },
      ).toString();
      const per = [...report.matchAll(/psnr_avg:(\S+)/g)].map((m) =>
        m[1] === "inf" ? Infinity : Number(m[1]),
      );
      const mean = per.length
        ? per.reduce((x, y) => x + Math.min(y, 100), 0) / per.length
        : NaN;
      lines.push(
        `| ${id} | ${pair.map((f) => f!.variant).join(" vs ")} | ${per.every((x) => x === Infinity) ? "identical (∞)" : `${mean.toFixed(1)} (${Math.min(...per).toFixed(1)})`} |`,
      );
    }
  }
  writeFileSync(`${out}/decoded.md`, lines.join("\n"));
  writeFileSync(
    `${out}/hashes.json`,
    JSON.stringify(
      files.map((f) => ({
        fixture: f.fixture,
        variant: f.variant,
        hashes: f.hashes,
      })),
    ),
  );
  console.log(lines.join("\n"));
});
