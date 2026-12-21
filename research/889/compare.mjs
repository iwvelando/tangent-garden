// Compare two galleries file by file and key by key.
//
//   node research/889/compare.mjs A B [--json FILE]
//
// A and B are directories holding 2d/, 3d/, 4d/ and thumbnails.json (such
// as web/examples or generate.mjs's OUT). Prints each path only in A, only
// in B or with different bytes, and each manifest difference: a key only on
// one side, a different fingerprint, and a different key order. Exits 1
// when anything differs, and 2 when either side is no gallery at all (no
// readable manifest or no files), which is never reported as the same.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function inventory(dir) {
  const files = new Map();
  for (const nb of ["2d", "3d", "4d"]) {
    const d = join(dir, nb);
    if (!existsSync(d)) continue;
    for (const f of readdirSync(d).sort())
      files.set(
        `${nb}/${f}`,
        createHash("sha256")
          .update(readFileSync(join(d, f)))
          .digest("hex"),
      );
  }
  const m = join(dir, "thumbnails.json");
  const manifestText = existsSync(m) ? readFileSync(m, "utf8") : null;
  let manifest = null;
  try {
    manifest = manifestText && JSON.parse(manifestText);
  } catch {
    manifest = undefined;
  }
  return { files, manifestText, manifest };
}

export function compare(a, b) {
  const A = inventory(a);
  const B = inventory(b);
  const onlyA = [...A.files.keys()].filter((k) => !B.files.has(k));
  const onlyB = [...B.files.keys()].filter((k) => !A.files.has(k));
  const differ = [...A.files.keys()].filter(
    (k) => B.files.has(k) && B.files.get(k) !== A.files.get(k),
  );
  const keys = { onlyA: [], onlyB: [], fingerprint: [], order: [] };
  for (const nb of ["2d", "3d", "4d"]) {
    const ma = A.manifest?.[nb] ?? {};
    const mb = B.manifest?.[nb] ?? {};
    for (const k of Object.keys(ma))
      if (!(k in mb)) keys.onlyA.push(`${nb}/${k}`);
      else if (ma[k] !== mb[k]) keys.fingerprint.push(`${nb}/${k}`);
    for (const k of Object.keys(mb))
      if (!(k in ma)) keys.onlyB.push(`${nb}/${k}`);
    const common = Object.keys(ma).filter((k) => k in mb);
    const commonB = Object.keys(mb).filter((k) => k in ma);
    if (common.join() !== commonB.join()) keys.order.push(nb);
  }
  const manifestBytes = A.manifestText === B.manifestText;
  const same =
    !onlyA.length &&
    !onlyB.length &&
    !differ.length &&
    manifestBytes &&
    A.manifest !== undefined &&
    B.manifest !== undefined;
  return {
    same,
    counts: { a: A.files.size, b: B.files.size },
    onlyA,
    onlyB,
    differ,
    manifestBytes,
    manifestParsed: {
      a: A.manifest !== undefined,
      b: B.manifest !== undefined,
    },
    manifestMissing: { a: A.manifestText === null, b: B.manifestText === null },
    keys,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [a, b, ...rest] = process.argv.slice(2);
  const r = compare(a, b);
  const empty = (side) =>
    !r.manifestParsed[side] || r.counts[side] === 0 || r.manifestMissing[side];
  if (empty("a") || empty("b")) {
    console.log(
      `INCOMPLETE: ${empty("a") ? a : b} holds no gallery (manifest ${r.manifestMissing[empty("a") ? "a" : "b"] ? "missing" : r.manifestParsed[empty("a") ? "a" : "b"] ? "present" : "unreadable"}, ${r.counts[empty("a") ? "a" : "b"]} files)`,
    );
    process.exit(2);
  }
  const json = rest[rest.indexOf("--json") + 1];
  if (rest.includes("--json"))
    writeFileSync(json, JSON.stringify(r, null, 1) + "\n");
  console.log(
    `${r.same ? "SAME" : "DIFFERENT"}: ${r.counts.a} vs ${r.counts.b} files; only in A ${r.onlyA.length}, only in B ${r.onlyB.length}, bytes differ ${r.differ.length}; manifest bytes ${r.manifestBytes ? "equal" : "differ"}; keys only A ${r.keys.onlyA.length}, only B ${r.keys.onlyB.length}, fingerprint ${r.keys.fingerprint.length}, order ${r.keys.order.join(",") || "same"}`,
  );
  for (const [label, list] of [
    ["only in A", r.onlyA],
    ["only in B", r.onlyB],
    ["bytes differ", r.differ],
  ])
    for (const p of list.slice(0, 40)) console.log(`  ${label}: ${p}`);
  process.exitCode = r.same ? 0 : 1;
}
