// A true-size placement template for a bonded hanger and its spacers
// (#763; docs/usage.md, A bonded hanger): the plaque's back as seen with
// the art face down, its outline to lay on the plaque's own edge, a
// window to cut for each part, the up mark to meet a piece of tape on the
// rim, and the distances. It prints as the wall guide does
// (wall-guide.ts), on Letter or A4 sheets or one full-size page.
//
// Coordinates are the back's, in millimeters, about the plaque's center:
// up the page is up the wall as the art is turned, and right is the wall's
// left, since the back is seen from behind. An art point p lies at
// (−n·p, u·p), with u the wall's up and n its right.
import { readout } from "./number-format";
import type { PdfPage } from "./pdf";
import type { KeyholeReport, Mount } from "./relief/keyhole";
import {
  rulers,
  tiledGuidePdf,
  wrap,
  type Drawing,
  type Paper,
  type XY,
} from "./wall-guide";

// How much wider each window is than its part, a side, mm: room to drop a
// part in without the paper catching it, and how far it may sit off its
// place.
export const placementClearance = 0.5;

export type PlacementSource = {
  report: KeyholeReport;
  mount: Pick<Mount, "lip" | "depth" | "skin">;
  // The plaque's radius about the origin, mm.
  radius: number;
  title: string;
};

// Where everything lies on the back.
export function placementGeometry(src: PlacementSource) {
  const r = src.report;
  const b = r.bonded!;
  const [ux, uy] = r.up;
  const nx = uy,
    ny = -ux;
  const back = ([x, y]: readonly number[]): XY => [
    -(nx * x + ny * y),
    ux * x + uy * y,
  ];
  const pts = (xy: number[]) => {
    const out: XY[] = [];
    for (let i = 0; i < xy.length; i += 2) out.push(back([xy[i], xy[i + 1]]));
    return out;
  };
  const R = src.radius;
  const c = placementClearance;
  const outline = Array.from({ length: 360 }, (_, i): XY =>
    back([
      R * Math.cos((i * Math.PI) / 180),
      R * Math.sin((i * Math.PI) / 180),
    ]),
  );
  // Each part's outline and its window: the plate's rectangle grown c a
  // side at every corner, a spacer's circle c wider.
  const parts = b.parts.map((pt) => {
    const o = pts(pt.outline);
    const center = back(pt.center);
    let window: XY[];
    if (pt.name === "Hanger") {
      const unit = (a: XY, q: XY): XY => {
        const d = Math.hypot(q[0] - a[0], q[1] - a[1]);
        return [(q[0] - a[0]) / d, (q[1] - a[1]) / d];
      };
      // At a right-angled corner the incoming edge's direction less the
      // outgoing one's points out, whichever way the corners turn.
      window = o.map((v, i) => {
        const a = unit(o[(i + o.length - 1) % o.length], v),
          q = unit(v, o[(i + 1) % o.length]);
        return [v[0] + c * (a[0] - q[0]), v[1] + c * (a[1] - q[1])];
      });
    } else {
      const radius = Math.sqrt(pt.area / Math.PI);
      window = Array.from({ length: 72 }, (_, i): XY => [
        center[0] + (radius + c) * Math.cos((i * Math.PI) / 36),
        center[1] + (radius + c) * Math.sin((i * Math.PI) / 36),
      ]);
    }
    return { name: pt.name, outline: o, window, center, rim: pt.rim };
  });
  // The hanger's keyhole, seen from behind, and the end of its entry.
  const seat = r.seats[0];
  return {
    outline,
    parts,
    opening: pts(seat.opening),
    chamber: pts(seat.chamber),
    entry: back(seat.entry),
    radius: R,
    bond: b.bond,
    hanger: b.parts[0].height,
    spacers: b.parts[1].height,
    spacer: 2 * Math.sqrt(b.parts[1].area / Math.PI),
    spread: b.spread,
    plate: r.seats[0].sample.size,
    gap: b.gap,
    matched: b.parts[1].height === b.matched,
  };
}
export type PlacementGeometry = ReturnType<typeof placementGeometry>;

const mm = (v: number) => `${readout(v, 4)} mm`;

// The instructions, in order.
export function placementSteps(g: PlacementGeometry, tiled: boolean) {
  return [
    "Print at 100% (Actual size), never Fit to page. Each sheet's 50 mm bar, and the rulers here, must measure true.",
    tiled
      ? "Trim each sheet along its dashed gray lines and lay it over its neighbor, crosses on crosses, then tape."
      : "",
    "This side shows the back as you see it with the art face down. Cut out the three windows along their dashed lines.",
    "With the art face up and turned as it will hang, put a piece of tape on its edge at the top. Then turn it face down.",
    "Lay the template on the back, its circle on the plaque's edge and Up at the tape.",
    "Bond each part through its window, its bond face down: either spacer in either round window, and the hanger with its keyhole showing, the round entry toward the bottom, away from Up.",
    `Assumed: a ${mm(g.bond)} bond under every part. The hanger is ${mm(g.hanger)} thick and the spacers ${mm(g.spacers)} tall${g.matched ? ", matched to it" : ""}, so the back stands ${mm(g.gap)} off the wall.`,
    `Each window is ${mm(placementClearance)} wider a side than its part, so a part may sit that far from its place.`,
  ].filter(Boolean);
}

// The template's content and its extent.
function content(g: PlacementGeometry) {
  const R = g.radius;
  const draws: Drawing[] = [];
  const cross = (p: PdfPage, [x, y]: XY, s: number) => {
    p.line(
      [
        [x - s, y],
        [x + s, y],
      ],
      { width: 0.15 },
    );
    p.line(
      [
        [x, y - s],
        [x, y + s],
      ],
      { width: 0.15 },
    );
  };
  draws.push((p) => {
    p.tag("Outline", () => p.line(g.outline, { closed: true, width: 0.5 }));
    p.tag("Centerline", () =>
      p.line(
        [
          [0, -R - 6],
          [0, R + 6],
        ],
        { width: 0.2, dash: [6, 1.5, 1, 1.5] },
      ),
    );
    for (const pt of g.parts) {
      p.tag("Window", () =>
        p.line(pt.window, { closed: true, width: 0.3, dash: [2, 1.2] }),
      );
      p.tag(pt.name === "Hanger" ? "Hanger" : "Spacer", () =>
        p.line(pt.outline, { closed: true, width: 0.15, gray: 0.5 }),
      );
      p.tag("PartCenter", () => cross(p, pt.center, 3));
    }
    p.tag("Opening", () =>
      p.line(g.opening, { closed: true, width: 0.2, gray: 0.35 }),
    );
    p.tag("Chamber", () =>
      p.line(g.chamber, {
        closed: true,
        width: 0.15,
        gray: 0.5,
        dash: [0.8, 0.6],
      }),
    );
    // Up: a tick on the rim and an arrow above it, outside the outline.
    p.tag("Up", () => {
      p.line(
        [
          [0, R + 1],
          [0, R + 14],
        ],
        { width: 0.4 },
      );
      p.fill([
        [0, R + 17],
        [-2, R + 12],
        [2, R + 12],
      ]);
    });
    p.text([3, R + 12], "Up: the tape on the edge", 4, { bold: true });
  });
  // To the right of the outline, beside each part, what it is and how far
  // it lies inside the edge.
  const x1 = R + 12;
  const notes = g.parts.filter((pt, i) => pt.name === "Hanger" || i === 1);
  draws.push((p) =>
    p.tag("Notes", () => {
      for (const pt of notes) {
        const y = pt.center[1];
        p.line(
          [
            [pt.center[0] + 3, y],
            [x1 - 1, y],
          ],
          { width: 0.1, gray: 0.5, dash: [1, 1] },
        );
        const lines =
          pt.name === "Hanger"
            ? [
                `Hanger, ${readout(g.plate[0], 4)} × ${readout(g.plate[1], 4)} mm`,
                `${mm(pt.rim)} inside the edge at its nearest`,
              ]
            : [
                `Spacers, ${mm(g.spacer)} across, two alike`,
                `${mm(g.spread)} apart; ${mm(pt.rim)} inside the edge`,
              ];
        lines.forEach((l, k) => p.text([x1, y + 1 - 4.4 * k], l, 3.2));
      }
    }),
  );
  return {
    draws,
    extent: { x0: -R - 12, x1: x1 + 70, y0: -R - 10, y1: R + 24 },
  };
}

// The steps and rulers.
function legend(g: PlacementGeometry, tiled: boolean, width: number) {
  const lines = placementSteps(g, tiled).flatMap((s, i) =>
    wrap(`${i + 1}. ${s}`, width - 16, 3.2).map((l, j) => ({
      l,
      gap: j === 0 && i > 0,
    })),
  );
  const keyed = 18;
  const height = Math.max(
    104,
    keyed + 4 + lines.length * 4.4 + lines.length * 1.2 + 40,
  );
  const draw = (p: PdfPage, L: number, T: number) => {
    // The key: a window's cut line and a part's outline, as drawn.
    p.tag("KeyWindow", () =>
      p.line(
        [
          [L + 14, T - 6],
          [L + 34, T - 6],
        ],
        { width: 0.3, dash: [2, 1.2] },
      ),
    );
    p.text([L + 38, T - 7], "Cut along it: a window.", 3.2);
    p.tag("KeyPart", () =>
      p.line(
        [
          [L + 14, T - 13],
          [L + 34, T - 13],
        ],
        { width: 0.15, gray: 0.5 },
      ),
    );
    p.text([L + 38, T - 14], "The part's own outline, inside its window.", 3.2);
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

// The template as a PDF on the chosen paper.
export function placementPdf(src: PlacementSource, paper: Paper) {
  const g = placementGeometry(src);
  return {
    ...tiledGuidePdf(
      "Placement template",
      src.title,
      content(g),
      (width, tiled) => legend(g, tiled, width),
      paper,
    ),
    geometry: g,
  };
}
