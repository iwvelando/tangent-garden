// A true-size paper guide for hanging a relief from its hidden seats
// (#760; docs/usage.md, A wall guide): the front as it hangs, seen with the
// paper taped to the wall, its outline where it hangs and where it is
// pressed on, a crosshair where each fastener goes, the level line, the
// centerline, dimensions and rulers. It prints on Letter or A4 sheets that
// overlap at registration crosses, or on one full-size page.
//
// Coordinates are the wall's, in millimeters: x right and y up as seen
// from the front, about the fasteners' middle (one seat's fastener). Each
// fastener sits where its shank rests at the throat's end, the report's
// anchor, never at the entry; the art hangs the travel and the throat's
// rest below where it is pressed on. One seat hangs turned by the report's
// tilt about its fastener; a pair hangs as turned.
import { readout } from "./number-format";
import { PdfPage, pdfDocument, textWidth, type Jpeg } from "./pdf";
import type { KeyholeReport, Mount } from "./relief/keyhole";

export type XY = [number, number];
export type Paper = "letter" | "a4" | "full";
export const papers: Record<Exclude<Paper, "full">, XY> = {
  letter: [215.9, 279.4],
  a4: [210, 297],
};
export const paperLabels: Record<Paper, string> = {
  letter: "Letter sheets",
  a4: "A4 sheets",
  full: "One full-size page",
};

// A picture of the art's front, its box in the art's millimeters: x0, y0
// (lower left) to x1, y1.
export type GuideArt = Jpeg & { box: [number, number, number, number] };

export type GuideSource = {
  report: KeyholeReport;
  mount: Pick<Mount, "travel" | "throat" | "fastener">;
  // The back's edge in the art's millimeters.
  outline: XY[];
  art?: GuideArt;
  title: string;
};

// Where everything lies on the wall.
export function guideGeometry(src: GuideSource) {
  const r = src.report;
  const [ux, uy] = r.up;
  // The wall's right n = (cos θ, −sin θ) when up u = (sin θ, cos θ).
  const nx = uy,
    ny = -ux;
  const [ax, ay] = r.anchor;
  // The engine reports a pair's tilt as 0: two fasteners hold the turn.
  const tilt = r.tilt;
  const t = (tilt * Math.PI) / 180;
  const c = Math.cos(t),
    s = Math.sin(t);
  // The art's (x, y) to the wall's as it hangs: (n·d, u·d) about the
  // anchor, turned clockwise by the tilt. As cm's [a b c d e f].
  const a = c * nx + s * ux,
    b = -s * nx + c * ux,
    cc = c * ny + s * uy,
    d = -s * ny + c * uy;
  const toWall = [a, b, cc, d, -(a * ax + cc * ay), -(b * ax + d * ay)];
  const hung = ([x, y]: readonly number[]): XY => [
    toWall[0] * x + toWall[2] * y + toWall[4],
    toWall[1] * x + toWall[3] * y + toWall[5],
  ];
  const m = src.mount;
  const rest = (m.throat - m.fastener.shank) / 2;
  const lift = m.travel + rest;
  const turned = ([x, y]: readonly number[]): XY => [
    nx * (x - ax) + ny * (y - ay),
    ux * (x - ax) + uy * (y - ay) + lift,
  ];
  const outline = src.outline.map(hung);
  const pressed = src.outline.map(turned);
  const box = (pts: XY[]) => {
    const xs = pts.map((p) => p[0]),
      ys = pts.map((p) => p[1]);
    return {
      x0: Math.min(...xs),
      x1: Math.max(...xs),
      y0: Math.min(...ys),
      y1: Math.max(...ys),
    };
  };
  return {
    toWall,
    outline,
    pressed,
    bounds: box(outline),
    pressedTop: box(pressed).y1,
    fasteners: r.seats.map((st) => hung(st.anchor)),
    entries: r.seats.map((st) => hung(st.entry)),
    center: hung(r.center),
    spread: r.pair?.spread,
    lift,
    // Sideways, each shank may lie anywhere across the throat.
    tolerance: rest,
    standoff: r.standoff,
    tilt,
  };
}
export type GuideGeometry = ReturnType<typeof guideGeometry>;

const mm = (v: number) => `${readout(v, 4)} mm`;

// Words wrapped to a width at a size.
export function wrap(text: string, width: number, size: number) {
  const out: string[] = [];
  let line = "";
  for (const w of text.split(" ")) {
    const next = line ? `${line} ${w}` : w;
    if (line && textWidth(next, size) > width) {
      out.push(line);
      line = w;
    } else line = next;
  }
  if (line) out.push(line);
  return out;
}

// The instructions, in order.
export function guideSteps(g: GuideGeometry, tiled: boolean) {
  const two = g.fasteners.length === 2;
  const steps = [
    "Print at 100% (Actual size), never Fit to page. Each sheet's 50 mm bar, and the rulers here, must measure true.",
    tiled
      ? "Trim each sheet along its dashed gray lines and lay it over its neighbor, crosses on crosses, then tape."
      : "",
    "This side faces you: the art's front as it hangs. Tape the guide where the art goes.",
    two
      ? `Level the line through both crosshairs with a spirit level. Drill and drive each fastener at the dot in its crosshair, where Drill here points, ${mm(g.spread!)} apart, the head's underside ${mm(g.standoff)} from the wall.`
      : `Drill and drive the fastener at the dot in the crosshair, where Drill here points, the head's underside ${mm(g.standoff)} from the wall; the level line shows how the art hangs.`,
    `Sideways, a fastener may stray ${mm(g.tolerance)} from its mark.${two ? ` A fastener 1 mm higher than the other tilts the art ${readout((Math.atan(1 / g.spread!) * 180) / Math.PI, 2)}°.` : ""}`,
    `Hold the art over the dashed outline, the head${two ? "s" : ""} in the entr${two ? "ies" : "y"}, press it flat to the wall, and lower it ${mm(g.lift)} onto the solid outline. Remove the guide first.`,
    `The gray diamond is the center of mass, assuming uniform density${two ? "; it must lie between the fasteners" : `; the art hangs ${g.tilt === 0 ? "as turned" : `${readout(Math.abs(g.tilt), 2)}° ${g.tilt > 0 ? "clockwise" : "counterclockwise"} of as turned`}`}.`,
  ];
  return steps.filter(Boolean);
}

export type Drawing = (page: PdfPage) => void;
export type Extent = { x0: number; x1: number; y0: number; y1: number };
// A legend of steps and rulers, width wide, drawn from (L, T) down, and
// its height.
export type Legend = {
  draw: (p: PdfPage, L: number, T: number) => void;
  height: number;
};

// A fastener's mark: a crosshair over the shank's circle, the head's
// dashed around it, and a solid dot at the center where it goes.
function fastenerMark(
  p: PdfPage,
  f: XY,
  fastener: { shank: number; head: number },
  tag: string,
) {
  p.tag(tag, () => {
    p.line(
      [
        [f[0] - 12, f[1]],
        [f[0] + 12, f[1]],
      ],
      { width: 0.15 },
    );
    p.line(
      [
        [f[0], f[1] - 12],
        [f[0], f[1] + 12],
      ],
      { width: 0.15 },
    );
    p.circle(f, fastener.shank / 2, { width: 0.2 });
    p.circle(f, fastener.head / 2, { width: 0.15, dash: [0.8, 0.8] });
  });
  p.tag(`${tag}Dot`, () =>
    p.fill(
      Array.from({ length: 16 }, (_, i): XY => [
        f[0] + 0.7 * Math.cos((i * Math.PI) / 8),
        f[1] + 0.7 * Math.sin((i * Math.PI) / 8),
      ]),
    ),
  );
}

// The center of mass's mark: a small gray diamond, unlike a fastener's.
function centerMark(p: PdfPage, [cx, cy]: XY, tag: string) {
  p.tag(tag, () =>
    p.line(
      [
        [cx, cy - 2.5],
        [cx + 2.5, cy],
        [cx, cy + 2.5],
        [cx - 2.5, cy],
        [cx, cy - 2.5],
      ],
      { width: 0.3, gray: 0.45 },
    ),
  );
}

// The guide's content on the wall, and its extent.
function content(src: GuideSource, g: GuideGeometry) {
  const { x0, x1, y0, y1 } = g.bounds;
  const top = Math.max(y1, g.pressedTop);
  const draws: Drawing[] = [];
  // The picture, faint, inside the hung outline.
  if (src.art) {
    const art = src.art;
    const [bx0, by0, bx1, by1] = art.box;
    const [a, b, c, d, e, f] = g.toWall;
    const w = bx1 - bx0,
      h = by1 - by0;
    // The unit square to the art's box, then to the wall.
    const m = [
      a * w,
      b * w,
      c * h,
      d * h,
      a * bx0 + c * by0 + e,
      b * bx0 + d * by0 + f,
    ];
    draws.push((p) => p.clip(g.outline, () => p.picture(art, m)));
  }
  draws.push((p) => {
    p.tag("Pressed", () =>
      p.line(g.pressed, { closed: true, width: 0.3, gray: 0.45, dash: [3, 2] }),
    );
    p.tag("Outline", () => p.line(g.outline, { closed: true, width: 0.5 }));
    p.tag("Level", () =>
      p.line(
        [
          [x0 - 15, 0],
          [x1 + 15, 0],
        ],
        { width: 0.3 },
      ),
    );
    p.tag("Centerline", () =>
      p.line(
        [
          [0, y0 - 6],
          [0, top + 6],
        ],
        { width: 0.2, dash: [6, 1.5, 1, 1.5] },
      ),
    );
    for (const f of g.fasteners)
      fastenerMark(p, f, src.mount.fastener, "Fastener");
    centerMark(p, g.center, "Center");
  });
  // Dimensions, outside the outline.
  const tick = (p: PdfPage, at: XY, vertical: boolean) =>
    p.line(
      vertical
        ? [
            [at[0] - 1.5, at[1]],
            [at[0] + 1.5, at[1]],
          ]
        : [
            [at[0], at[1] - 1.5],
            [at[0], at[1] + 1.5],
          ],
      { width: 0.2 },
    );
  const size = 3;
  draws.push((p) =>
    p.tag("Dimensions", () => {
      // Up the right: the level line to the art's top and bottom.
      const xd = x1 + 10;
      const topAt = g.outline.find((q) => q[1] === y1)!;
      const lowAt = g.outline.find((q) => q[1] === y0)!;
      p.line(
        [
          [topAt[0], y1],
          [xd + 2, y1],
        ],
        { width: 0.1, gray: 0.5 },
      );
      p.line(
        [
          [lowAt[0], y0],
          [xd + 2, y0],
        ],
        { width: 0.1, gray: 0.5 },
      );
      p.line(
        [
          [xd, y0],
          [xd, y1],
        ],
        { width: 0.2 },
      );
      for (const y of [y0, 0, y1]) tick(p, [xd, y], true);
      p.text([xd + 2.5, y1 / 2 - 1], `${mm(y1)} to the top`, size);
      p.text([xd + 2.5, y0 / 2 - 1], `${mm(-y0)} below`, size);
      // Above: the centerline to the art's sides.
      const yd = top + 8;
      const leftAt = g.outline.find((q) => q[0] === x0)!;
      const rightAt = g.outline.find((q) => q[0] === x1)!;
      for (const s of [leftAt, rightAt])
        p.line(
          [
            [s[0], s[1]],
            [s[0], yd + 2],
          ],
          { width: 0.1, gray: 0.5 },
        );
      p.line(
        [
          [x0, yd],
          [x1, yd],
        ],
        { width: 0.2 },
      );
      for (const x of [x0, 0, x1]) tick(p, [x, yd], false);
      p.text([x0 / 2, yd + 1.5], mm(-x0), size, { align: "center" });
      p.text([x1 / 2, yd + 1.5], mm(x1), size, { align: "center" });
      // Up, above it all.
      p.tag("Up", () => {
        p.line(
          [
            [0, yd + 8],
            [0, yd + 20],
          ],
          { width: 0.4 },
        );
        p.fill([
          [0, yd + 23],
          [-2, yd + 18],
          [2, yd + 18],
        ]);
      });
      p.text([3, yd + 18], "Up", 4, { bold: true });
      // Below: an arrow up to each fastener's dot from "Drill here",
      // under the outline.
      for (const f of g.fasteners) {
        p.tag("Leader", () =>
          p.line(
            [
              [f[0], y0 - 6],
              [f[0], f[1] - 1.2],
            ],
            { width: 0.3 },
          ),
        );
        p.tag("LeaderHead", () =>
          p.fill([
            [f[0], f[1] - 1.2],
            [f[0] - 1, f[1] - 4.2],
            [f[0] + 1, f[1] - 4.2],
          ]),
        );
        p.text([f[0], y0 - 10.5], "Drill here", 3.2, { align: "center" });
      }
      // Then the fasteners' spacing.
      if (g.fasteners.length === 2) {
        const [f0, f1] = g.fasteners;
        const yb = y0 - 17;
        for (const f of g.fasteners)
          p.line(
            [
              [f[0], y0 - 13],
              [f[0], yb - 2],
            ],
            { width: 0.1, gray: 0.5, dash: [1, 1] },
          );
        p.tag("Spacing", () => {
          p.line(
            [
              [f0[0], yb],
              [f1[0], yb],
            ],
            { width: 0.2 },
          );
          tick(p, [f0[0], yb], false);
          tick(p, [f1[0], yb], false);
        });
        p.text(
          [(f0[0] + f1[0]) / 2, yb - 5],
          `${mm(g.spread!)} between the fasteners`,
          size,
          { align: "center" },
        );
      }
    }),
  );
  const extent = {
    x0: x0 - 20,
    x1: x1 + 55,
    y0: y0 - (g.fasteners.length === 2 ? 26 : 14),
    y1: top + 8 + 26,
  };
  return { draws, extent };
}

// The steps and rulers, width wide, from (L, T) down: the drawing and
// its height.
function legend(
  g: GuideGeometry,
  tiled: boolean,
  width: number,
  fastener: { shank: number; head: number },
) {
  const lines = guideSteps(g, tiled).flatMap((s, i) =>
    wrap(`${i + 1}. ${s}`, width - 16, 3.2).map((l, j) => ({
      l,
      gap: j === 0 && i > 0,
    })),
  );
  const keyed = 36;
  const height = Math.max(
    104,
    keyed + 4 + lines.length * 4.4 + lines.length * 1.2 + 40,
  );
  const draw = (p: PdfPage, L: number, T: number) => {
    // The key: each mark as the drawing prints it, and what it means.
    fastenerMark(p, [L + 28, T - 14], fastener, "KeyFastener");
    p.text(
      [L + 46, T - 15],
      "Fastener: drill and drive it at the dot, where the arrow marked Drill here points.",
      3.2,
    );
    centerMark(p, [L + 28, T - 31], "KeyCenter");
    p.text(
      [L + 46, T - 32],
      "Center of mass: for reference; nothing goes here.",
      3.2,
    );
    let y = T - keyed - 4;
    for (const { l, gap } of lines) {
      if (gap) y -= 1.2;
      p.text([L + 14, y], l, 3.2);
      y -= 4.4;
    }
    rulers(p, L, T, y);
  };
  return { draw, height };
}

// The rulers under a legend's steps, the last of them at y: 100 mm across
// with millimeters marked, four inches in eighths, and 100 mm up the left
// from T.
export function rulers(p: PdfPage, L: number, T: number, y: number) {
  // A 100 mm ruler across, millimeters marked.
  const ry = y - 10;
  p.tag("RulerH", () => {
    p.line(
      [
        [L + 14, ry],
        [L + 114, ry],
      ],
      { width: 0.2 },
    );
    for (let i = 0; i <= 100; i++)
      p.line(
        [
          [L + 14 + i, ry],
          [L + 14 + i, ry + (i % 10 === 0 ? 5 : i % 5 === 0 ? 3.5 : 2)],
        ],
        { width: 0.12 },
      );
  });
  for (let i = 0; i <= 100; i += 10)
    p.text([L + 14 + i, ry - 4], i === 100 ? "100 mm" : String(i), 2.6, {
      align: i === 100 ? "left" : "center",
    });
  // Four inches, eighths marked.
  const iy = ry - 16;
  p.tag("Inches", () => {
    p.line(
      [
        [L + 14, iy],
        [L + 14 + 101.6, iy],
      ],
      { width: 0.2 },
    );
    for (let i = 0; i <= 32; i++)
      p.line(
        [
          [L + 14 + i * 3.175, iy],
          [L + 14 + i * 3.175, iy + (i % 8 === 0 ? 5 : i % 4 === 0 ? 3.5 : 2)],
        ],
        { width: 0.12 },
      );
  });
  for (let i = 0; i <= 4; i++)
    p.text([L + 14 + i * 25.4, iy - 4], i === 4 ? "4 in" : String(i), 2.6, {
      align: i === 4 ? "left" : "center",
    });
  // And 100 mm up the left.
  p.tag("RulerV", () => {
    p.line(
      [
        [L + 2, T],
        [L + 2, T - 100],
      ],
      { width: 0.2 },
    );
    for (let i = 0; i <= 100; i++)
      p.line(
        [
          [L + 2, T - i],
          [L + 2 + (i % 10 === 0 ? 5 : i % 5 === 0 ? 3.5 : 2), T - i],
        ],
        { width: 0.12 },
      );
  });
}

// A sheet's tile of the wall, its place in the grid, and the guide's page.
export type Tile = {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  row: number;
  column: number;
};

export const sheetMargin = 8;
export const headerBand = 16;
export const sheetOverlap = 20;

// The tiles that cover the extent on paper of the given size, overlapping
// by sheetOverlap, the grid centered on it.
export function guideTiles(
  extent: { x0: number; x1: number; y0: number; y1: number },
  paper: Paper,
) {
  const W = extent.x1 - extent.x0,
    H = extent.y1 - extent.y0;
  if (paper === "full")
    return {
      page: [W + 2 * sheetMargin, H + 2 * sheetMargin + headerBand] as XY,
      rows: 1,
      columns: 1,
      tiles: [{ ...extent, row: 0, column: 0 }] as Tile[],
    };
  const [pw, ph] = papers[paper];
  const tw = pw - 2 * sheetMargin,
    th = ph - 2 * sheetMargin - headerBand;
  const columns = Math.max(
    1,
    Math.ceil((W - sheetOverlap) / (tw - sheetOverlap)),
  );
  const rows = Math.max(1, Math.ceil((H - sheetOverlap) / (th - sheetOverlap)));
  const gw = columns * (tw - sheetOverlap) + sheetOverlap,
    gh = rows * (th - sheetOverlap) + sheetOverlap;
  const left = extent.x0 - (gw - W) / 2,
    top = extent.y1 + (gh - H) / 2;
  const tiles: Tile[] = [];
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) {
      const x0 = left + column * (tw - sheetOverlap),
        y1 = top - row * (th - sheetOverlap);
      tiles.push({ x0, x1: x0 + tw, y0: y1 - th, y1, row, column });
    }
  return { page: [pw, ph] as XY, rows, columns, tiles };
}

// Where neighboring sheets meet: the middles of their overlaps, and the
// crosses on them that both sheets print.
function seams(tiles: Tile[], rows: number, columns: number) {
  const at = (r: number, c: number) => tiles[r * columns + c];
  const xs: number[] = [],
    ys: number[] = [];
  for (let c = 1; c < columns; c++)
    xs.push((at(0, c).x0 + at(0, c - 1).x1) / 2);
  for (let r = 1; r < rows; r++) ys.push((at(r, 0).y1 + at(r - 1, 0).y0) / 2);
  const crosses: XY[] = [];
  const colMids = Array.from(
    { length: columns },
    (_, c) => (at(0, c).x0 + at(0, c).x1) / 2,
  );
  const rowMids = Array.from(
    { length: rows },
    (_, r) => (at(r, 0).y0 + at(r, 0).y1) / 2,
  );
  for (const x of xs) for (const y of [...rowMids, ...ys]) crosses.push([x, y]);
  for (const y of ys) for (const x of colMids) crosses.push([x, y]);
  return { xs, ys, crosses };
}

// The guide as a PDF on the chosen paper. When the drawing, its steps
// and rulers fit one page they share it; otherwise the first sheet holds
// the steps and rulers, and the drawing alone is tiled.
export function wallGuidePdf(src: GuideSource, paper: Paper) {
  const g = guideGeometry(src);
  return {
    ...tiledGuidePdf(
      "Wall guide",
      src.title,
      content(src, g),
      (width, tiled) => legend(g, tiled, width, src.mount.fastener),
      paper,
    ),
    geometry: g,
  };
}

// A guide on the chosen paper: a drawing in millimeters, its extent, and
// the legend for a width, laid out as wallGuidePdf says, headed with
// heading and title.
export function tiledGuidePdf(
  heading: string,
  title: string,
  art: { draws: Drawing[]; extent: Extent },
  legendFor: (width: number, tiled: boolean) => Legend,
  paper: Paper,
) {
  const e = art.extent;
  // Together: the steps and rulers under the drawing.
  const together = (tiled: boolean) => {
    const width = Math.max(e.x1 - e.x0, 190);
    const lg = legendFor(width, tiled);
    return {
      draws: [...art.draws, (p: PdfPage) => lg.draw(p, e.x0, e.y0 - 4)],
      extent: { ...e, x1: e.x0 + width, y0: e.y0 - 4 - lg.height },
    };
  };
  const one = together(false);
  const fits = guideTiles(one.extent, paper).tiles.length === 1;
  const { draws, extent } = fits ? one : art;
  const { page, rows, columns, tiles } = guideTiles(extent, paper);
  const { xs, ys, crosses } = seams(tiles, rows, columns);
  const count = tiles.length + (fits ? 0 : 1);
  const m = sheetMargin;
  // The header: what the sheet is, where it goes, and a bar to measure.
  const header = (p: PdfPage, place: string, at?: Tile) => {
    const hy = page[1] - m - 5;
    p.text([m, hy], `${heading}: ${title}`, 4, { bold: true });
    p.text([m, hy - 5.5], place, 3);
    const bx = page[0] - m - 50;
    p.tag("ScaleBar", () =>
      p.line(
        [
          [bx, hy - 5],
          [bx + 50, hy - 5],
        ],
        { width: 0.3 },
      ),
    );
    tick50(p, bx, hy - 5);
    p.text([bx + 25, hy - 3], "50 mm", 2.6, { align: "center" });
    if (tiles.length > 1) {
      // A map of the drawing's sheets, this one filled.
      const cell = 3,
        mx = bx - 6 - columns * cell;
      for (const t of tiles) {
        const x = mx + t.column * cell,
          y = hy + 1 - (t.row + 1) * cell;
        const sq: XY[] = [
          [x, y],
          [x + cell, y],
          [x + cell, y + cell],
          [x, y + cell],
        ];
        if (t === at) p.fill(sq, 0.4);
        p.line(sq, { closed: true, width: 0.1 });
      }
    }
  };
  const pages: PdfPage[] = [];
  if (!fits) {
    const p = new PdfPage(page[0], page[1]);
    header(
      p,
      `Sheet 1 of ${count}: the steps and rulers. The drawing follows on ${tiles.length} sheet${tiles.length > 1 ? "s" : ""}, ${rows} × ${columns}. Print at 100%.`,
    );
    legendFor(page[0] - 2 * m, tiles.length > 1).draw(
      p,
      m,
      page[1] - m - headerBand - 4,
    );
    pages.push(p);
  }
  tiles.forEach((tile) => {
    const p = new PdfPage(page[0], page[1]);
    const n = pages.length + 1;
    header(
      p,
      count > 1
        ? `Sheet ${n} of ${count}${tiles.length > 1 ? `: row ${tile.row + 1}, column ${tile.column + 1}` : ""}. Print at 100%.`
        : "Print at 100% (Actual size).",
      tile,
    );
    // The tile, clipped, the wall's millimeters moved onto the sheet.
    const frame: XY[] = [
      [m, m],
      [m + tile.x1 - tile.x0, m],
      [m + tile.x1 - tile.x0, m + tile.y1 - tile.y0],
      [m, m + tile.y1 - tile.y0],
    ];
    p.clip(frame, () => {
      p.translate(m - tile.x0, m - tile.y0);
      for (const d of draws) d(p);
      for (const c of crosses)
        p.tag("Registration", () => {
          p.line(
            [
              [c[0] - 5, c[1]],
              [c[0] + 5, c[1]],
            ],
            { width: 0.15 },
          );
          p.line(
            [
              [c[0], c[1] - 5],
              [c[0], c[1] + 5],
            ],
            { width: 0.15 },
          );
          p.circle(c, 2.5, { width: 0.15 });
        });
      // Each sheet but the first in its row and column is trimmed along
      // the overlap's middle and laid over its neighbor.
      p.tag("Cut", () => {
        if (tile.column > 0)
          p.line(
            [
              [xs[tile.column - 1], tile.y0],
              [xs[tile.column - 1], tile.y1],
            ],
            { width: 0.15, gray: 0.55, dash: [2, 1.2] },
          );
        if (tile.row > 0)
          p.line(
            [
              [tile.x0, ys[tile.row - 1]],
              [tile.x1, ys[tile.row - 1]],
            ],
            { width: 0.15, gray: 0.55, dash: [2, 1.2] },
          );
      });
    });
    p.line(frame, { closed: true, width: 0.1, gray: 0.8 });
    pages.push(p);
  });
  return {
    bytes: pdfDocument(pages, `${heading}: ${title}`),
    tiles,
    page,
  };
}

function tick50(p: PdfPage, x: number, y: number) {
  for (const t of [0, 10, 20, 30, 40, 50])
    p.line(
      [
        [x + t, y],
        [x + t, y + (t % 50 === 0 ? 2.5 : 1.5)],
      ],
      { width: 0.15 },
    );
}
