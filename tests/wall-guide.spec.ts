import { test, expect } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import type { KeyholeReport } from "../web/relief/keyhole";
import { wallGuidePdf, type Paper } from "../web/wall-guide";
import { middle, printedWidth, readPdf, type Sheet } from "./pdf-read";

// The wall guide's paper (#760; web/wall-guide.ts), reread with an
// independent reader (tests/pdf-read.ts) and measured in the file's own
// points: the fasteners where the report's anchors hang, the art's outline
// about them, rulers true to size, and sheets that register at their
// crosses on Letter and A4 alike. The positions are worked out here from
// the seat's geometry (docs/mathematics.md, A hidden keyhole seat), not
// from the guide's code.

const travel = 10,
  throat = 4.5,
  shank = 3.5,
  head = 6.6;
const rest = (throat - shank) / 2;

// A report for seats about center c on a disk of radius R about the
// origin, turned θ on the wall, a pair spread apart or one seat, its
// center of mass at m.
function report(o: {
  turn: number;
  c: [number, number];
  spread?: number;
  m: [number, number];
  tilt?: number;
}): KeyholeReport {
  const t = (o.turn * Math.PI) / 180;
  const u: [number, number] = [Math.sin(t), Math.cos(t)];
  const n: [number, number] = [Math.cos(t), -Math.sin(t)];
  const along = (
    p: [number, number],
    a: number,
    b: number,
  ): [number, number] => [
    p[0] + a * n[0] + b * u[0],
    p[1] + a * n[1] + b * u[1],
  ];
  const sides = o.spread ? [-o.spread / 2, o.spread / 2] : [0];
  const seats = sides.map((s) => {
    const seat = along(o.c, s, 0);
    return {
      seat,
      entry: along(seat, 0, -travel),
      anchor: along(seat, 0, rest),
      opening: [],
      chamber: [],
      rim: 10,
      skin: 1.6,
      share: 1 / sides.length,
      cutaway: [],
    };
  });
  const anchor = along(o.c, 0, rest);
  return {
    seats,
    seat: o.c,
    anchor,
    up: u,
    center: [o.m[0], o.m[1], 3],
    tilt: o.tilt ?? 0,
    drop: 30,
    standoff: 2.5,
    ...(o.spread && {
      pair: {
        spread: o.spread,
        suggested: false,
        least: 12,
        most: 150,
        gap: 5,
        offset: 0,
      },
    }),
  } as unknown as KeyholeReport;
}
const disk = (R: number) =>
  Array.from({ length: 720 }, (_, i): [number, number] => [
    R * Math.cos((i * Math.PI) / 360),
    R * Math.sin((i * Math.PI) / 360),
  ]);
const guide = (r: KeyholeReport, paper: Paper, R = 100) =>
  readPdf(
    wallGuidePdf(
      {
        report: r,
        mount: { travel, throat, fastener: { head, headHeight: 2.4, shank } },
        outline: disk(R),
        title: "Test",
      },
      paper,
    ).bytes,
  );

// Each fastener's shank circle's center: the smaller of its two circles.
function fasteners(s: Sheet) {
  return s.marks
    .filter((m) => m.tag === "Fastener" && m.points.length === 5 && m.shown)
    .map((m) => ({
      at: middle(m.points),
      r:
        (Math.max(...m.points.map((p) => p[0])) -
          Math.min(...m.points.map((p) => p[0]))) /
        2,
    }))
    .filter((c) => Math.abs(c.r - shank / 2) < 1e-3)
    .map((c) => c.at);
}
const outlineCenter = (s: Sheet) =>
  middle(s.marks.find((m) => m.tag === "Outline")!.points);
const length = (pts: [number, number][]) =>
  Math.hypot(
    pts[pts.length - 1][0] - pts[0][0],
    pts[pts.length - 1][1] - pts[0][1],
  );

// The art's center (the plaque's, at the origin) on the wall, from the
// fasteners' middle: (n·(0 − A), u·(0 − A)), turned clockwise by the tilt.
function expectedCenter(r: KeyholeReport, from: [number, number]) {
  const [ux, uy] = r.up;
  const [nx, ny] = [uy, -ux];
  const [ax, ay] = from;
  let x = -(nx * ax + ny * ay),
    y = -(ux * ax + uy * ay);
  const t = (r.tilt * Math.PI) / 180;
  [x, y] = [
    x * Math.cos(t) + y * Math.sin(t),
    -x * Math.sin(t) + y * Math.cos(t),
  ];
  return [x, y];
}

for (const c of [
  {
    name: "a level pair",
    turn: 0,
    c: [0, 40] as [number, number],
    spread: 100,
    m: [0, 0] as [number, number],
  },
  {
    name: "a pair off the center of mass, turned 30°",
    turn: 30,
    c: [12, 35] as [number, number],
    spread: 80,
    m: [-6, 4] as [number, number],
  },
  {
    name: "one seat hanging 4° clockwise",
    turn: 0,
    c: [8, 60] as [number, number],
    m: [4, 0] as [number, number],
    tilt: 4,
  },
])
  test(`the full-size guide puts ${c.name}'s fasteners where the anchors hang, true to size`, () => {
    const r = report(c);
    const pdf = guide(r, "full");
    expect(pdf.noScaling).toBe(true);
    expect(pdf.sheets).toHaveLength(1);
    const s = pdf.sheets[0];
    const f = fasteners(s);
    expect(f).toHaveLength(r.seats.length);
    // Level, and the spread apart in the file's own units.
    if (c.spread) {
      expect(Math.abs(f[1][1] - f[0][1])).toBeLessThan(1e-3);
      expect(Math.abs(f[1][0] - f[0][0] - c.spread)).toBeLessThan(1e-3);
    }
    const mid: [number, number] = [
      (f[0][0] + f[f.length - 1][0]) / 2,
      (f[0][1] + f[f.length - 1][1]) / 2,
    ];
    // The plaque's outline hangs about the fasteners where the anchors put
    // it: an outline placed about the entries would lie the travel off.
    const got = outlineCenter(s);
    const want = expectedCenter(r, r.anchor);
    const off = Math.hypot(
      got[0] - mid[0] - want[0],
      got[1] - mid[1] - want[1],
    );
    expect(off).toBeLessThan(0.02);
    const entry: [number, number] = [
      (r.seats[0].entry[0] + r.seats[r.seats.length - 1].entry[0]) / 2,
      (r.seats[0].entry[1] + r.seats[r.seats.length - 1].entry[1]) / 2,
    ];
    const byMouth = expectedCenter(r, entry);
    expect(
      Math.hypot(got[0] - mid[0] - byMouth[0], got[1] - mid[1] - byMouth[1]),
    ).toBeGreaterThan(travel);
    // The dashed outline where it is pressed on: the travel and the
    // throat's rest higher, as turned.
    const pressed = middle(s.marks.find((m) => m.tag === "Pressed")!.points);
    const asTurned = expectedCenter(
      { ...r, tilt: 0 } as KeyholeReport,
      r.anchor,
    );
    expect(Math.abs(pressed[0] - mid[0] - asTurned[0])).toBeLessThan(0.02);
    expect(
      Math.abs(pressed[1] - mid[1] - asTurned[1] - travel - rest),
    ).toBeLessThan(0.02);
    // Rulers true in both directions, inches too.
    const mark = (tag: string) =>
      s.marks.filter((m) => m.tag === tag)[0].points;
    expect(Math.abs(length(mark("RulerH")) - 100)).toBeLessThan(1e-3);
    expect(Math.abs(length(mark("RulerV")) - 100)).toBeLessThan(1e-3);
    expect(Math.abs(length(mark("Inches")) - 101.6)).toBeLessThan(1e-3);
    expect(Math.abs(length(mark("ScaleBar")) - 50)).toBeLessThan(1e-3);
    // Words lie outside the outline.
    const ring = s.marks.find((m) => m.tag === "Outline")!.points;
    const inRing = ([x, y]: [number, number]) => {
      let inside = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i],
          [xj, yj] = ring[j];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi)
          inside = !inside;
      }
      return inside;
    };
    for (const t of s.texts) {
      const end: [number, number] = [t.at[0] + printedWidth(t), t.at[1]];
      expect(inRing(t.at) || inRing(end), t.text).toBe(false);
    }
    expect(s.texts.map((t) => t.text).join(" ")).toContain("Print at 100%");
    // Where to drill is pointed out, not only marked: an arrow up to each
    // fastener's center from a "Drill here" below the outline.
    const leaders = s.marks.filter((m) => m.tag === "Leader");
    expect(leaders).toHaveLength(f.length);
    const low = Math.min(...ring.map((p) => p[1]));
    for (const fa of f) {
      const l = leaders.find((m) => Math.abs(m.points[0][0] - fa[0]) < 1e-3)!;
      expect(l, `a leader under ${fa}`).toBeTruthy();
      const tip = l.points[l.points.length - 1];
      expect(Math.abs(tip[0] - fa[0])).toBeLessThan(1e-3);
      expect(fa[1] - tip[1]).toBeGreaterThan(0);
      expect(fa[1] - tip[1]).toBeLessThan(2);
      expect(l.points[0][1]).toBeLessThan(low);
      const label = s.texts.find(
        (t) =>
          t.text === "Drill here" &&
          Math.abs(t.at[0] + printedWidth(t) / 2 - fa[0]) < 0.01 &&
          t.at[1] < l.points[0][1],
      );
      expect(label, `"Drill here" under ${fa}`).toBeTruthy();
    }
    // The fastener's mark and the center of mass's differ in shape: a
    // crosshair with a solid dot, and a diamond. The key beside the steps
    // shows each with its meaning.
    expect(s.marks.filter((m) => m.tag === "FastenerDot")).toHaveLength(
      f.length,
    );
    const diamond = s.marks.find((m) => m.tag === "Center")!.points;
    expect(diamond).toHaveLength(5);
    for (const tag of ["KeyFastener", "KeyCenter"])
      expect(
        s.marks.some((m) => m.tag === tag),
        tag,
      ).toBe(true);
    const words = s.texts.map((t) => t.text).join(" ");
    expect(words).toContain("Fastener: drill and drive it at the dot");
    expect(words).toContain("Center of mass: for reference; nothing goes here");
  });

test("Letter and A4 sheets register at their crosses into the full-size guide", async () => {
  const r = report({ turn: 30, c: [12, 35], spread: 80, m: [-6, 4] });
  const full = fasteners(guide(r, "full").sheets[0]);
  const spacing = Math.hypot(full[1][0] - full[0][0], full[1][1] - full[0][1]);
  for (const [paper, size] of [
    ["letter", [215.9, 279.4]],
    ["a4", [210, 297]],
  ] as const) {
    const all0 = guide(r, paper).sheets;
    expect(all0.length, paper).toBeGreaterThan(2);
    // The first sheet holds the steps and whole rulers; the drawing's
    // sheets follow.
    const first = all0[0];
    expect(first.marks.some((m) => m.tag === "Outline")).toBe(false);
    for (const [tag, mm] of [
      ["RulerH", 100],
      ["RulerV", 100],
      ["Inches", 101.6],
    ] as const)
      expect(
        Math.abs(length(first.marks.find((m) => m.tag === tag)!.points) - mm),
      ).toBeLessThan(1e-3);
    expect(first.texts.map((t) => t.text).join(" ")).toContain(
      "Trim each sheet",
    );
    for (const t of first.texts) {
      expect(t.at[0]).toBeGreaterThanOrEqual(8 - 1e-9);
      expect(
        t.at[0] + printedWidth(t),
        `${t.text} at ${t.at[0]}, ${t.size} mm`,
      ).toBeLessThan(first.width - 8);
    }
    const sheets = all0.slice(1);
    if (process.env.KEYHOLE_SHOTS)
      await writeFile(
        `${process.env.KEYHOLE_SHOTS}/wall-guide-${paper}.pdf`,
        wallGuidePdf(
          {
            report: r,
            mount: {
              travel,
              throat,
              fastener: { head, headHeight: 2.4, shank },
            },
            outline: disk(100),
            title: "Test",
          },
          paper,
        ).bytes,
      );
    for (const s of all0) {
      expect(Math.abs(s.width - size[0])).toBeLessThan(1e-3);
      expect(Math.abs(s.height - size[1])).toBeLessThan(1e-3);
      expect(
        Math.abs(
          length(s.marks.find((m) => m.tag === "ScaleBar")!.points) - 50,
        ),
      ).toBeLessThan(1e-3);
    }
    // Lay each sheet on the first by the crosses it shares with a sheet
    // already laid: whole crosses printed on both.
    const crosses = (s: Sheet) =>
      s.marks
        .filter(
          (m) => m.tag === "Registration" && m.points.length === 5 && m.shown,
        )
        .map((m) => middle(m.points));
    const shift: ([number, number] | undefined)[] = sheets.map((_, i) =>
      i ? undefined : [0, 0],
    );
    for (let pass = 0; pass < sheets.length; pass++)
      for (let b = 0; b < sheets.length; b++) {
        if (shift[b]) continue;
        for (let a = 0; a < sheets.length; a++) {
          if (!shift[a]) continue;
          const ca = crosses(sheets[a]),
            cb = crosses(sheets[b]);
          // Shared crosses: the same offset between every pair that match.
          const offsets = cb.flatMap((q) =>
            ca.map(
              (p) =>
                [p[0] + shift[a]![0] - q[0], p[1] + shift[a]![1] - q[1]] as [
                  number,
                  number,
                ],
            ),
          );
          // The offset most pairs agree on, by at least two crosses: the
          // grid's regular spacing lets a wrong one match at most one fewer.
          const votes = offsets.map(
            (o) =>
              offsets.filter((x) => Math.hypot(x[0] - o[0], x[1] - o[1]) < 1e-3)
                .length,
          );
          const most = Math.max(0, ...votes);
          const best = most >= 2 ? offsets[votes.indexOf(most)] : undefined;
          if (best) {
            shift[b] = best;
            break;
          }
        }
      }
    expect(shift.every(Boolean), `${paper}: every sheet registers`).toBe(true);
    // The fasteners, gathered across the sheets in the first's frame, are
    // the full-size guide's: two, the same distance apart, level.
    const all: [number, number][] = [];
    sheets.forEach((s, i) => {
      for (const f of fasteners(s)) {
        const p: [number, number] = [f[0] + shift[i]![0], f[1] + shift[i]![1]];
        if (!all.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-3))
          all.push(p);
      }
    });
    expect(all, paper).toHaveLength(2);
    all.sort((a, b) => a[0] - b[0]);
    expect(
      Math.abs(
        Math.hypot(all[1][0] - all[0][0], all[1][1] - all[0][1]) - spacing,
      ),
    ).toBeLessThan(1e-3);
    expect(Math.abs(all[1][1] - all[0][1])).toBeLessThan(1e-3);
  }
});

test("a guide wider than a sheet tiles it rather than shrinking it", () => {
  // A 300 mm plaque on Letter: sheets, never a scale.
  const r = report({ turn: 0, c: [0, 60], spread: 150, m: [0, 0] });
  const { sheets } = guide(r, "letter", 150);
  expect(sheets.length).toBeGreaterThanOrEqual(4);
  const full = guide(r, "full", 150).sheets[0];
  expect(full.width).toBeGreaterThan(300);
  expect(
    Math.abs(length(full.marks.find((m) => m.tag === "RulerH")!.points) - 100),
  ).toBeLessThan(1e-3);
});
