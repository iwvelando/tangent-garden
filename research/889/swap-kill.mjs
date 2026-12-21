// The production gallery swap (scripts/thumbnail-gallery.mjs) under an
// exception or an exit between its renames (#889). Each case runs in a
// child process over a tiny gallery: a previous complete one marked "old",
// and a new one, drawn by a stand-in, marked "new".
//
//   node research/889/swap-kill.mjs SCRATCH
//
// SCRATCH must not exist. For each rename k of the swap, one child exits
// just before it and another throws from it; the result lists which of
// 2d, 3d, 4d and the manifest the destination then holds, and what is left
// beside it.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const self = fileURLToPath(import.meta.url);
const [mode, root, kArg] = process.argv.slice(2);
if (mode === "child") {
  const fs = (await import("node:fs")).default;
  const { syncBuiltinESMExports } = await import("node:module");
  const real = fs.renameSync;
  let n = 0;
  const k = Number(kArg.slice(1));
  fs.renameSync = (from, to) => {
    n++;
    if (n === k && kArg[0] === "x") process.exit(9);
    if (n === k && kArg[0] === "t") throw new Error(`rename ${k} failed`);
    return real(from, to);
  };
  syncBuiltinESMExports();
  const { generateGallery } =
    await import("../../scripts/thumbnail-gallery.mjs");
  await generateGallery({
    root,
    parallel: false,
    draw: async (name, out, recorded) => {
      writeFileSync(join(out, name, "card.txt"), "new\n");
      recorded[name].card = "new";
    },
  }).catch((e) => {
    console.log(`threw: ${e.message}`);
  });
  console.log(`renames attempted: ${n}`);
} else {
  const scratch = mode;
  if (!scratch || existsSync(scratch))
    throw new Error("usage: swap-kill.mjs NEW-SCRATCH");
  mkdirSync(scratch, { recursive: true });
  const seed = (dir) => {
    mkdirSync(dir, { recursive: true });
    for (const nb of ["2d", "3d", "4d"]) {
      mkdirSync(join(dir, nb));
      writeFileSync(join(dir, nb, "card.txt"), "old\n");
    }
    writeFileSync(
      join(dir, "thumbnails.json"),
      JSON.stringify({
        "2d": { card: "old" },
        "3d": { card: "old" },
        "4d": { card: "old" },
      }) + "\n",
    );
  };
  const state = (dir) => {
    const s = {};
    for (const nb of ["2d", "3d", "4d"])
      s[nb] = existsSync(join(dir, nb, "card.txt"))
        ? readFileSync(join(dir, nb, "card.txt"), "utf8").trim()
        : "missing";
    s.manifest = existsSync(join(dir, "thumbnails.json"))
      ? JSON.parse(readFileSync(join(dir, "thumbnails.json"), "utf8"))["2d"]
          .card
      : "missing";
    return s;
  };
  const rows = [];
  for (const kind of ["x", "t"])
    for (let k = 1; k <= 8; k++) {
      const caseDir = join(scratch, `${kind}${k}`);
      const root = join(caseDir, "examples");
      seed(root);
      let log = "";
      try {
        log = execFileSync("node", [self, "child", root, `${kind}${k}`], {
          encoding: "utf8",
        });
      } catch (e) {
        log = `${e.stdout ?? ""}exit ${e.status}`;
      }
      const left = readdirSync(caseDir).filter((f) => f !== "examples");
      rows.push({
        case: `${kind === "x" ? "exit before" : "throw from"} rename ${k}`,
        destination: state(root),
        beside: left,
        log: log.trim().split("\n"),
      });
    }
  // Recovery: a clean run over a destination left mixed.
  const mixed = join(scratch, "x3", "examples");
  execFileSync("node", [self, "child", mixed, "n0"], { encoding: "utf8" });
  rows.push({
    case: "clean rerun over the mixed result of exit before rename 3",
    destination: state(mixed),
    beside: readdirSync(join(scratch, "x3")).filter((f) => f !== "examples"),
  });
  console.log(JSON.stringify(rows, null, 1));
}
