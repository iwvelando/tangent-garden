import { expect } from "@playwright/test";
import { inflateRawSync } from "node:zlib";

// A saved 3MF package read back independently of the page and of Go: the
// zip's entries, and the model's unit, settings, extent and bodies.

export function unzip(data: Buffer) {
  let end = data.length - 22;
  while (end >= 0 && data.readUInt32LE(end) !== 0x06054b50) end--;
  const entries = data.readUInt16LE(end + 10);
  let at = data.readUInt32LE(end + 16);
  const out = new Map<string, Buffer>();
  for (let i = 0; i < entries; i++) {
    const method = data.readUInt16LE(at + 10);
    const size = data.readUInt32LE(at + 20);
    const nameLength = data.readUInt16LE(at + 28);
    const extra = data.readUInt16LE(at + 30);
    const comment = data.readUInt16LE(at + 32);
    const local = data.readUInt32LE(at + 42);
    const name = data.toString("utf8", at + 46, at + 46 + nameLength);
    const start =
      local +
      30 +
      data.readUInt16LE(local + 26) +
      data.readUInt16LE(local + 28);
    const raw = data.subarray(start, start + size);
    out.set(name, method === 8 ? inflateRawSync(raw) : Buffer.from(raw));
    at += 46 + nameLength + extra + comment;
  }
  return out;
}
const unescape = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

// A Tangent Garden record (tg:settings, tg:source, tg:assembly or
// tg:detail) as its
// text: the model's metadata, or, when too long for that, the part the
// model relates by the record's type (physical.MaxMetadataText). The model
// never holds both.
export function record(
  file: Buffer,
  name: "settings" | "source" | "assembly" | "detail",
) {
  const parts = unzip(file);
  const xml = parts.get("3D/3dmodel.model")!.toString("utf8");
  const meta = xml.match(
    new RegExp(`<metadata name="tg:${name}">([^<]*)</metadata>`),
  )?.[1];
  const rels = parts.get("3D/_rels/3dmodel.model.rels")?.toString("utf8");
  const target = rels?.match(
    new RegExp(
      `<Relationship Target="/([^"]+)" Id="[^"]+" Type="https://tangent-garden\\.isaacvelando\\.com/3mf/2026/${name}"/>`,
    ),
  )?.[1];
  if (target === undefined)
    return meta === undefined ? undefined : unescape(meta);
  expect(meta).toBeUndefined();
  const text = parts.get(target)!.toString("utf8");
  // Only a record too long for lib3mf's strict reader, as written with
  // its entities, leaves the metadata.
  const entities: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&apos;",
  };
  expect(
    Buffer.byteLength(text.replace(/[&<>"']/g, (c) => entities[c])),
  ).toBeGreaterThan(60 << 10);
  return text;
}

// The model's unit, settings, extent and bodies (vertices joined by
// triangles); each mesh numbers its own vertices from 0.
export function readModel(file: Buffer) {
  const xml = unzip(file).get("3D/3dmodel.model")!.toString("utf8");
  expect(xml).not.toMatch(/&#/);
  // No metadata text lib3mf's strict reader would refuse.
  for (const m of xml.matchAll(/<metadata name="[^"]*">([^<]*)</g))
    expect(Buffer.byteLength(m[1])).toBeLessThanOrEqual(60 << 10);
  const settings = record(file, "settings")!;
  const source = record(file, "source");
  let v = 0;
  const t: number[][] = [];
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (const mesh of xml.split("<mesh>").slice(1)) {
    for (const m of mesh.matchAll(
      /<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"/g,
    ))
      t.push([v + Number(m[1]), v + Number(m[2]), v + Number(m[3])]);
    for (const m of mesh.matchAll(
      /<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"/g,
    ))
      [1, 2, 3].forEach((k) => {
        lo[k - 1] = Math.min(lo[k - 1], Number(m[k]));
        hi[k - 1] = Math.max(hi[k - 1], Number(m[k]));
      });
    v += [...mesh.matchAll(/<vertex /g)].length;
  }
  const parent = Array.from({ length: v }, (_, i) => i);
  const find = (x: number): number =>
    parent[x] === x ? x : (parent[x] = find(parent[x]));
  for (const [a, b, c] of t) {
    parent[find(a)] = find(b);
    parent[find(b)] = find(c);
  }
  return {
    unit: xml.match(/<model unit="([^"]+)"/)![1],
    settings: JSON.parse(settings),
    // The tg:source record, when the package carries one.
    source: source === undefined ? undefined : JSON.parse(source),
    bodies: new Set(parent.map((_, i) => find(i))).size,
    parts: [...xml.matchAll(/<mesh>/g)].length,
    triangles: t.length,
    size: [0, 1, 2].map((k) => hi[k] - lo[k]),
    low: lo[2],
  };
}

// The model's objects by id and name, its build items (each object placed
// and its transform's twelve numbers) and the tg:assembly record, for
// pieces printed separately.
export function readItems(file: Buffer) {
  const xml = unzip(file).get("3D/3dmodel.model")!.toString("utf8");
  const names = new Map(
    [...xml.matchAll(/<object id="(\d+)" type="model" name="([^"]*)"/g)].map(
      (m) => [Number(m[1]), unescape(m[2])],
    ),
  );
  const items = [
    ...xml.matchAll(/<item objectid="(\d+)" transform="([^"]+)"\/>/g),
  ].map((m) => ({
    name: names.get(Number(m[1])),
    transform: m[2].split(" ").map(Number),
  }));
  const assembly = record(file, "assembly");
  return {
    names: [...names.values()],
    items,
    assembly: assembly ? JSON.parse(assembly) : undefined,
  };
}
