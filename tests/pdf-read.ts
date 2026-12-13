// An independent reader of the wall guide's PDF (web/pdf.ts writes it):
// the cross-reference table, each page's media box, and its content
// stream interpreted through the transformation matrix, so that every
// marked path's points and every line of text come out in millimeters on
// the sheet, from the file's own points (1/72 inch). It shares nothing
// with the writer.

// A marked path, and whether all of it lies inside the clip it was drawn
// under (a sheet prints only its tile).
export type Mark = { tag: string; points: [number, number][]; shown: boolean };
export type Sheet = {
  width: number;
  height: number;
  marks: Mark[];
  texts: { text: string; at: [number, number]; size: number }[];
  images: number;
};

const mmPerPt = 25.4 / 72;

// Helvetica's advance widths from its AFM, per 1000 of the size: ASCII 32
// to 126, then the WinAnsi codes the guide uses (° ± × – — … ‘ ’ “ ” ·).
const afm = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278,
  278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584,
  584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556,
  833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278,
  278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222,
  500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500,
  500, 334, 260, 334, 584,
];
const winAnsi: Record<number, number> = {
  0xb0: 400,
  0xb1: 584,
  0xd7: 584,
  0x96: 556,
  0x97: 1000,
  0x85: 1000,
  0x91: 222,
  0x92: 222,
  0x93: 333,
  0x94: 333,
  0xb7: 278,
};
// A line's width in millimeters at its size, as printed in Helvetica
// (bold, a little wider, is not measured here).
export function printedWidth(t: { text: string; size: number }) {
  let w = 0;
  for (const ch of t.text) {
    const c = ch.charCodeAt(0);
    w += c >= 32 && c <= 126 ? afm[c - 32] : (winAnsi[c] ?? 1000);
  }
  return (w * t.size) / 1000;
}

function objects(file: string) {
  // The xref table's offsets, checked against each object's header.
  const start = Number(file.match(/startxref\s+(\d+)\s+%%EOF\s*$/)![1]);
  const table = file.slice(start).match(/^xref\s+0 (\d+)\s+([\s\S]*?)trailer/)!;
  const count = Number(table[1]);
  const rows = table[2].trim().split(/\s*\n\s*/);
  if (rows.length !== count)
    throw new Error(`xref has ${rows.length} rows, not ${count}`);
  const out = new Map<number, string>();
  for (let n = 1; n < count; n++) {
    const offset = Number(rows[n].slice(0, 10));
    const head = `${n} 0 obj`;
    if (file.slice(offset, offset + head.length) !== head)
      throw new Error(`object ${n} is not at ${offset}`);
    const end = file.indexOf("endobj", offset);
    out.set(n, file.slice(offset + head.length, end));
  }
  return out;
}

function streamOf(body: string) {
  const len = Number(body.match(/\/Length (\d+)/)![1]);
  const at = body.indexOf("stream\n") + "stream\n".length;
  return body.slice(at, at + len);
}

type M = [number, number, number, number, number, number];
const mul = (a: M, b: M): M => [
  a[0] * b[0] + a[1] * b[2],
  a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2],
  a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4],
  a[4] * b[1] + a[5] * b[3] + b[5],
];

function tokens(s: string) {
  const out: (string | number | { str: string } | number[])[] = [];
  const re =
    /\((?:\\.|[^\\)])*\)|\[[^\]]*\]|\/[^\s/\[\]()<>]+|[-+]?\d*\.?\d+|[A-Za-z*'"]+/g;
  for (const m of s.matchAll(re)) {
    const t = m[0];
    if (t[0] === "(") out.push({ str: t.slice(1, -1).replace(/\\(.)/g, "$1") });
    else if (t[0] === "[")
      out.push(t.slice(1, -1).trim().split(/\s+/).filter(Boolean).map(Number));
    else if (/^[-+]?\d*\.?\d+$/.test(t)) out.push(Number(t));
    else out.push(t);
  }
  return out;
}

function interpret(content: string) {
  let ctm: M = [1, 0, 0, 1, 0, 0];
  type Box = [number, number, number, number];
  let clip: Box | undefined;
  let clipNext = false;
  const stack: [M, Box | undefined][] = [];
  const inside = (pts: [number, number][]) =>
    !clip ||
    pts.every(
      ([x, y]) =>
        x >= clip![0] - 1e-6 &&
        x <= clip![2] + 1e-6 &&
        y >= clip![1] - 1e-6 &&
        y <= clip![3] + 1e-6,
    );
  const tags: string[] = [];
  const marks: Mark[] = [];
  const texts: Sheet["texts"] = [];
  let images = 0;
  let path: [number, number][] = [];
  let operands: (number | { str: string } | number[] | string)[] = [];
  let td: [number, number] = [0, 0];
  let size = 0;
  const at = (x: number, y: number): [number, number] => [
    (ctm[0] * x + ctm[2] * y + ctm[4]) * mmPerPt,
    (ctm[1] * x + ctm[3] * y + ctm[5]) * mmPerPt,
  ];
  for (const t of tokens(content)) {
    if (typeof t !== "string" || t.startsWith("/")) {
      operands.push(t);
      continue;
    }
    const n = operands.filter((o): o is number => typeof o === "number");
    switch (t) {
      case "q":
        stack.push([ctm, clip]);
        break;
      case "Q":
        [ctm, clip] = stack.pop()!;
        break;
      case "W":
        clipNext = true;
        break;
      case "cm":
        ctm = mul(n as M, ctm);
        break;
      case "BMC":
        tags.push((operands[0] as string).slice(1));
        break;
      case "EMC":
        tags.pop();
        break;
      case "m":
      case "l":
        path.push(at(n[0], n[1]));
        break;
      case "c":
        path.push(at(n[4], n[5]));
        break;
      case "S":
      case "f":
      case "n":
        if (tags.length && t !== "n")
          marks.push({
            tag: tags[tags.length - 1],
            points: path,
            shown: inside(path),
          });
        if (clipNext) {
          const xs = path.map((p) => p[0]),
            ys = path.map((p) => p[1]);
          clip = [
            Math.min(...xs),
            Math.min(...ys),
            Math.max(...xs),
            Math.max(...ys),
          ];
          clipNext = false;
        }
        path = [];
        break;
      case "Tf":
        size = n[0] * Math.hypot(ctm[0], ctm[1]) * mmPerPt;
        break;
      case "Td":
        td = [n[0], n[1]];
        break;
      case "Tj":
        texts.push({
          text: (operands[operands.length - 1] as { str: string }).str,
          at: at(td[0], td[1]),
          size,
        });
        break;
      case "Do":
        images++;
        break;
    }
    operands = [];
  }
  return { marks, texts, images };
}

export function readPdf(bytes: Uint8Array) {
  const file = Buffer.from(bytes).toString("latin1");
  const objs = objects(file);
  const catalog = [...objs.values()].find((b) => b.includes("/Type /Catalog"))!;
  const pagesN = Number(catalog.match(/\/Pages (\d+) 0 R/)![1]);
  const kids = [...objs.get(pagesN)!.matchAll(/(\d+) 0 R/g)].map((m) =>
    Number(m[1]),
  );
  const sheets: Sheet[] = kids.map((k) => {
    const page = objs.get(k)!;
    const box = page
      .match(/\/MediaBox \[([^\]]+)\]/)![1]
      .trim()
      .split(/\s+/)
      .map(Number);
    const content = streamOf(
      objs.get(Number(page.match(/\/Contents (\d+) 0 R/)![1]))!,
    );
    return {
      width: box[2] * mmPerPt,
      height: box[3] * mmPerPt,
      ...interpret(content),
    };
  });
  return {
    sheets,
    noScaling: /\/PrintScaling \/None/.test(catalog),
  };
}

// A path's bounding box's center, mm.
export function middle(points: [number, number][]): [number, number] {
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  return [
    (Math.min(...xs) + Math.max(...xs)) / 2,
    (Math.min(...ys) + Math.max(...ys)) / 2,
  ];
}
