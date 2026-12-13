// A minimal PDF writer for paper printed at true size (the wall guide,
// wall-guide.ts): pages measured in millimeters, y up from the lower left,
// with vector paths, Helvetica text and JPEG pictures. Content streams are
// left uncompressed, so the file can be read again as text, and the
// catalog asks viewers to print without scaling.

export const ptPerMm = 72 / 25.4;

// Machine-read numbers in a content stream, to 1e-4 mm.
const num = (v: number) => String(+v.toFixed(4));

// Helvetica's advance widths, per 1000 of the size, for ASCII 32–126 (the
// font's metrics, as every viewer has them).
const ascii = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278,
  278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584,
  584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556,
  833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278,
  278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222,
  500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500,
  500, 334, 260, 334, 584,
];
// The few characters beyond ASCII the guide writes, as WinAnsi codes and
// widths. A minus sign, which WinAnsi lacks, prints as a hyphen.
const extra: Record<string, [number, number]> = {
  "°": [0xb0, 400],
  "±": [0xb1, 584],
  "×": [0xd7, 584],
  "–": [0x96, 556],
  "’": [0x92, 222],
  "‘": [0x91, 222],
  "“": [0x93, 333],
  "”": [0x94, 333],
  "—": [0x97, 1000],
  "…": [0x85, 1000],
  "·": [0xb7, 278],
  "−": [0x2d, 333],
};
function code(ch: string): [number, number] {
  const c = ch.charCodeAt(0);
  if (c >= 32 && c <= 126) return [c, ascii[c - 32]];
  return extra[ch] ?? [0x3f, 556];
}
// A line of text's width at a size, mm; bold is taken as 5% wider.
export function textWidth(text: string, size: number, bold = false) {
  let w = 0;
  for (const ch of text) w += code(ch)[1];
  return ((w * size) / 1000) * (bold ? 1.05 : 1);
}
function literal(text: string) {
  let s = "(";
  for (const ch of text) {
    const [c] = code(ch);
    if (c === 0x28 || c === 0x29 || c === 0x5c) s += "\\" + ch;
    else s += String.fromCharCode(c);
  }
  return s + ")";
}

export type Jpeg = { bytes: Uint8Array; width: number; height: number };

// One page's drawing. Lengths are millimeters, gray levels 0 (black) to 1.
export class PdfPage {
  readonly ops: string[] = [];
  image?: Jpeg;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {}
  private path(pts: [number, number][], closed: boolean) {
    this.ops.push(
      pts.map(([x, y], i) => `${num(x)} ${num(y)} ${i ? "l" : "m"}`).join(" ") +
        (closed ? " h" : ""),
    );
  }
  private style(width: number, gray: number, dash?: number[]) {
    this.ops.push(
      `${num(width)} w ${num(gray)} G [${(dash ?? []).map(num).join(" ")}] 0 d`,
    );
  }
  // Marked content: what a reader of the file can find a mark by.
  tag<T>(name: string, draw: () => T): T {
    this.ops.push(`/${name} BMC`);
    const out = draw();
    this.ops.push("EMC");
    return out;
  }
  line(
    pts: [number, number][],
    o: {
      width?: number;
      gray?: number;
      dash?: number[];
      closed?: boolean;
    } = {},
  ) {
    this.style(o.width ?? 0.25, o.gray ?? 0, o.dash);
    this.path(pts, !!o.closed);
    this.ops.push("S");
  }
  fill(pts: [number, number][], gray = 0) {
    this.ops.push(`${num(gray)} g`);
    this.path(pts, true);
    this.ops.push("f");
  }
  // A circle by four cubic arcs, within 0.03% of its radius.
  circle(
    [cx, cy]: [number, number],
    r: number,
    o: { width?: number; gray?: number; dash?: number[] } = {},
  ) {
    const k = 0.5523 * r;
    this.style(o.width ?? 0.25, o.gray ?? 0, o.dash);
    const p = (x: number, y: number) => `${num(cx + x)} ${num(cy + y)}`;
    this.ops.push(
      `${p(r, 0)} m ${p(r, k)} ${p(k, r)} ${p(0, r)} c ${p(-k, r)} ${p(-r, k)} ${p(-r, 0)} c ` +
        `${p(-r, -k)} ${p(-k, -r)} ${p(0, -r)} c ${p(k, -r)} ${p(r, -k)} ${p(r, 0)} c h S`,
    );
  }
  text(
    [x, y]: [number, number],
    text: string,
    size: number,
    o: {
      align?: "left" | "center" | "right";
      bold?: boolean;
      gray?: number;
    } = {},
  ) {
    const w = textWidth(text, size, o.bold);
    const x0 =
      o.align === "center" ? x - w / 2 : o.align === "right" ? x - w : x;
    this.ops.push(
      `BT ${num(o.gray ?? 0)} g /${o.bold ? "F2" : "F1"} ${num(size)} Tf ${num(x0)} ${num(y)} Td ${literal(text)} Tj ET`,
    );
  }
  // Drawing clipped to a polygon until the matching restore.
  clip(pts: [number, number][], draw: () => void) {
    this.ops.push("q");
    this.path(pts, true);
    this.ops.push("W n");
    draw();
    this.ops.push("Q");
  }
  // Moves what follows by (dx, dy) until the enclosing restore.
  translate(dx: number, dy: number) {
    this.ops.push(`1 0 0 1 ${num(dx)} ${num(dy)} cm`);
  }
  // The page's picture through the matrix that takes its unit square to
  // the page, [a b c d e f] as PDF's cm.
  picture(image: Jpeg, m: number[]) {
    this.image = image;
    this.ops.push(`q ${m.map(num).join(" ")} cm /Im1 Do Q`);
  }
}

const latin1 = (s: string) => {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff;
  return b;
};

// The document: each page's content in millimeters, scaled to points.
export function pdfDocument(pages: PdfPage[], title: string): Uint8Array {
  const parts: Uint8Array[] = [];
  let length = 0;
  const offsets: number[] = [];
  const push = (b: Uint8Array) => {
    parts.push(b);
    length += b.length;
  };
  const obj = (n: number, body: string | Uint8Array[]) => {
    offsets[n] = length;
    if (typeof body === "string") push(latin1(`${n} 0 obj\n${body}\nendobj\n`));
    else {
      push(latin1(`${n} 0 obj\n`));
      for (const b of body) push(b);
      push(latin1(`\nendobj\n`));
    }
  };
  const stream = (dict: string, data: Uint8Array) => [
    latin1(`<< ${dict} /Length ${data.length} >>\nstream\n`),
    data,
    latin1("\nendstream"),
  ];
  push(latin1("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"));
  const fonts = 3;
  let next = 5;
  const kids: number[] = [];
  const bodies: [number, string | Uint8Array[]][] = [];
  for (const page of pages) {
    const pageN = next++;
    const contentN = next++;
    let imageN: number | undefined;
    if (page.image) {
      imageN = next++;
      const im = page.image;
      bodies.push([
        imageN,
        stream(
          `/Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`,
          im.bytes,
        ),
      ]);
    }
    kids.push(pageN);
    const W = page.width * ptPerMm,
      H = page.height * ptPerMm;
    bodies.push([
      pageN,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(W)} ${num(H)}] /Resources << /Font << /F1 ${fonts} 0 R /F2 ${fonts + 1} 0 R >>${imageN ? ` /XObject << /Im1 ${imageN} 0 R >>` : ""} >> /Contents ${contentN} 0 R >>`,
    ]);
    const content = latin1(
      `${ptPerMm} 0 0 ${ptPerMm} 0 0 cm 1 J 1 j\n${page.ops.join("\n")}\n`,
    );
    bodies.push([contentN, stream("", content)]);
  }
  obj(
    1,
    `<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>`,
  );
  obj(
    2,
    `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`,
  );
  obj(
    fonts,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
  );
  obj(
    fonts + 1,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
  );
  for (const [n, b] of bodies.sort((a, b) => a[0] - b[0])) obj(n, b);
  const info = next++;
  obj(info, `<< /Title ${literal(title)} /Producer (Tangent Garden) >>`);
  const xref = length;
  let table = `xref\n0 ${next}\n0000000000 65535 f \n`;
  for (let n = 1; n < next; n++)
    table += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  push(
    latin1(
      `${table}trailer\n<< /Size ${next} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`,
    ),
  );
  const out = new Uint8Array(length);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
