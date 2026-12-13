// Each notebook owns a directory and a manifest entry. Keep both private
// until every drawing and check has succeeded. A failed drawing must leave
// the last complete gallery available for the next build.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

export async function generateGallery({
  root = resolve("web/examples"),
  draw,
  parallel = true,
  goDone,
  checksDone,
  signal,
}) {
  const out = mkdtempSync(join(dirname(root), ".gallery-"));
  const recorded = { "2d": {}, "3d": {}, "4d": {} };
  const notebooks = Object.keys(recorded);
  let closed = false;
  const render = async (name) => {
    if (closed) return;
    signal?.throwIfAborted();
    mkdirSync(join(out, name));
    await draw(name, out, recorded);
  };
  try {
    if (parallel) {
      await Promise.all([
        render("2d"),
        render("4d"),
        Promise.resolve(goDone).then(() => render("3d")),
      ]);
    } else {
      await checksDone;
      for (const name of notebooks) await render(name);
    }
    await checksDone;
    signal?.throwIfAborted();
    const manifest = "thumbnails.json";
    writeFileSync(
      join(out, manifest),
      JSON.stringify(recorded, null, 2) + "\n",
    );
    // Keep hand-written files such as index.ts. Replace the manifest last.
    const undo = [];
    const move = (from, to) => {
      renameSync(from, to);
      undo.push(() => renameSync(to, from));
    };
    try {
      for (const name of [...notebooks, manifest]) {
        const current = join(root, name);
        if (existsSync(current)) move(current, join(out, "old-" + name));
        move(join(out, name), current);
      }
    } catch (error) {
      for (const restore of undo.reverse()) restore();
      throw error;
    }
  } finally {
    closed = true;
    rmSync(out, { recursive: true, force: true });
  }
}
