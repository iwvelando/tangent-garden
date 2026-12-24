// Edited trees without a checkout: `edit(tree, { path: fn | null })` writes
// blobs and a tree through a temporary index and returns a commit of it.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const who = {
  GIT_AUTHOR_NAME: "research",
  GIT_AUTHOR_EMAIL: "r@example.invalid",
  GIT_COMMITTER_NAME: "research",
  GIT_COMMITTER_EMAIL: "r@example.invalid",
  GIT_AUTHOR_DATE: "2026-12-24T00:00:00Z",
  GIT_COMMITTER_DATE: "2026-12-24T00:00:00Z",
};
// From the top of the tree: `update-index` takes paths relative to where it
// runs, so a removal from a subdirectory would remove nothing.
const top = execFileSync("git", ["rev-parse", "--show-toplevel"], {
  encoding: "utf8",
}).trim();
export const git = (args, { input, env } = {}) =>
  execFileSync("git", args, {
    cwd: top,
    encoding: "utf8",
    input,
    maxBuffer: 2 ** 28,
    env: { ...process.env, ...who, ...env },
    stdio: ["pipe", "pipe", "pipe"],
  }).trimEnd();
export function edit(parent, files, message = "research") {
  const dir = mkdtempSync(join(tmpdir(), "tree-"));
  const env = { GIT_INDEX_FILE: join(dir, "index") };
  try {
    git(["read-tree", parent], { env });
    for (const [path, change] of Object.entries(files)) {
      if (change === null) {
        if (!git(["ls-files", path], { env }))
          throw new Error(`${path}: nothing to remove`);
        git(["update-index", "--force-remove", path], { env });
        continue;
      }
      let was = null;
      try {
        was = execFileSync("git", ["show", `${parent}:${path}`], {
          cwd: top,
          encoding: "utf8",
          maxBuffer: 2 ** 28,
          stdio: ["ignore", "pipe", "ignore"],
        });
      } catch {
        /* new */
      }
      const text = typeof change === "function" ? change(was) : change;
      if (text === was) throw new Error(`${path}: the edit changes nothing`);
      // Through a file: a synchronous spawn now and then never closes the
      // child's input here, and Git waits for it for good.
      const blob = join(dir, "blob");
      writeFileSync(blob, text);
      const oid = git(["hash-object", "-w", "--no-filters", blob]);
      git(["update-index", "--add", "--cacheinfo", `100644,${oid},${path}`], {
        env,
      });
    }
    return git([
      "commit-tree",
      git(["write-tree"], { env }),
      "-p",
      parent,
      "-m",
      message,
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
export const swap = (from, to) => (text) => {
  if (!text?.includes(from))
    throw new Error(`no such text: ${from.slice(0, 60)}`);
  return text.replace(from, to);
};
export const append = (more) => (text) => text + more;
