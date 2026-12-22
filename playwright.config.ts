import { cpus } from "node:os";
import { defineConfig } from "@playwright/test";
import { shardFiles } from "./tests/shards";

// BASE_URL points the tests at a deployed site instead of a local preview
// build; empty, it names none.
const remote = process.env.BASE_URL || undefined;
// PREVIEW_PORT serves this build on a port of its own and never reuses a
// server already there: make verify-change and make pre-pr give each browser
// stage a free one, so a preview left on 4173, perhaps of another checkout,
// is never what they test (#880).
const ownPort = Number(process.env.PREVIEW_PORT) || undefined;
const local = `http://127.0.0.1:${ownPort ?? 4173}`;
// WEBKIT=1 adds Safari's engine and shared mobile-input checks (`make test-webkit`).
// It is opt-in so ordinary runs need only Chromium installed.
const webkit = /webkit\.spec\.ts$/;
// CI's shared runners draw WebGL in software, two tests at a time, and are
// slower still when GitHub is under load: heavy 3D studies there can take
// several times as long as locally to settle, render or play. A full local
// run is as loaded, with many workers sharing one machine and its other
// work, and lazily loading a notebook alone can then pass 5 s. A heavy 3D
// playback on the other worker can hold a 3D drawing past 15 s, whichever
// test draws it (#498, #506, #519). So every run gives each wait 30 s
// instead of Playwright's 5, toPass included, and each test 60 s instead of
// 30; a test that sets its own limit keeps it. A passing wait returns as
// soon as it holds, so only failures take longer. Each CI shard's per-test
// durations are uploaded (chromium-test-timings), so a test that slows down
// still shows.
// TEST_SHARD="2/6" runs one of CI's Chromium shards, packed by each spec
// file's recorded duration (tests/shards.ts) rather than by test count as
// --shard is. Each file is matched by its exact name: Playwright reads file
// arguments as patterns, so `export.spec.ts` would also run
// `mp4-export.spec.ts`.
const shard = process.env.TEST_SHARD;
const exact = (file: string) =>
  new RegExp(`/${file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
// TEST_FILES="a.spec.ts b.spec.ts" runs only those spec files, by exact
// name, in each project that would run them: `make verify-change` runs the
// files its plan selects this way (#880), and checks the report for each.
const files = process.env.TEST_FILES?.split(/\s+/)
  .filter(Boolean)
  .map((f) => f.replace(/^tests\//, ""));

export default defineConfig({
  testDir: "./tests",
  fullyParallel: false,
  // An unsharded run starts neighboring spatial specs together. Nine workers
  // exhausted six unrelated waits in the same burst (#661). Bound the
  // default locally and retain Playwright's half-CPU default on small hosts.
  ...(!process.env.CI &&
    !shard &&
    !process.env.WEBKIT && {
      workers: Math.max(1, Math.min(4, Math.floor(cpus().length / 2))),
    }),
  timeout: 60_000,
  expect: { timeout: 30_000, toPass: { timeout: 30_000 } },
  use: {
    baseURL: remote ?? local,
    viewport: { width: 1440, height: 1000 },
  },
  projects: [
    {
      name: "chromium",
      // A failed test keeps its steps, with their times and outcomes, and
      // the console (trace.zip, among CI's chromium-test-results): a page
      // that stopped answering left nothing to say which step it stopped at
      // (#868). Page snapshots and screenshots stay off, being the parts
      // that grow with every step; Playwright records requests only with
      // snapshots, so the trace's network list is always empty.
      use: {
        browserName: "chromium",
        trace: {
          mode: "retain-on-failure",
          screenshots: false,
          snapshots: false,
          sources: false,
        },
      },
      testIgnore: webkit,
      ...(shard && { testMatch: shardFiles(shard, webkit).map(exact) }),
      ...(files && { testMatch: files.map(exact) }),
    },
    ...(process.env.WEBKIT
      ? [
          {
            name: "webkit",
            use: { browserName: "webkit" as const },
            testMatch: /(?:webkit|mobile-inputs)\.spec\.ts$/,
            ...(files && {
              testMatch: files
                .filter((f) => /(?:webkit|mobile-inputs)\.spec\.ts$/.test(f))
                .map(exact),
            }),
            // Spent only on page or engine loss, or a page setup timeout
            // (tests/crash-retry.ts).
            retries: 1,
          },
        ]
      : []),
  ],
  webServer: remote
    ? undefined
    : {
        command: `npm run preview -- --port ${ownPort ?? 4173} --strictPort`,
        url: local,
        reuseExistingServer: !process.env.CI && !ownPort,
      },
});
