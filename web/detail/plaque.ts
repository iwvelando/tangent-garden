// The regions a prepared plaque offers Print a detail (#717), a lace's
// or a planar relief's: its rim, a narrow gap, a failing cell and its
// center, then any seat in its back (#761), and the subject the panel
// cuts from it. Each plaque is one piece, every triangle its own, at the
// bed's center as its file places it.
import type { LaceSolid } from "../lace/physical";
import type { KeyholeReport, Mount } from "../relief/keyhole";
import { seatFeatures, seatProposals } from "../relief/seat-sample";
import type { DetailProposal, DetailSubject } from "./model";

export type DetailPlaque = Pick<
  LaceSolid,
  "radius" | "faceDown" | "narrow" | "problems" | "vertices" | "triangles"
> & { settings: unknown };

// A tenth of a millimeter: a proposal's numbers stay short to edit.
const tenth = (v: number) => Math.round(v * 10) / 10;

// A point the top view draws, as designed, in the file's frame: a plaque
// turned face down has (x, y) ↦ (x, −y).
export const plaqueToFile = (s: DetailPlaque, x: number, y: number) =>
  [x, s.faceDown ? -y : y] as [number, number];

export function plaqueDetailProposals(s: DetailPlaque): DetailProposal[] {
  const R = s.radius;
  const D = 2 * R;
  const w = tenth(Math.min(40, Math.max(12, D * 0.25)));
  const d = tenth(Math.min(24, Math.max(8, D * 0.15)));
  const at = (
    id: string,
    label: string,
    x: number,
    y: number,
    size = [w, d],
  ) => {
    const [fx, fy] = plaqueToFile(s, x, y);
    return {
      id,
      label,
      region: {
        center: [tenth(fx), tenth(fy)] as [number, number],
        size: size as [number, number],
      },
    };
  };
  // The rim at the top of the drawing, reaching 2 mm past it so its outer
  // edge stays the plaque's own.
  const out: DetailProposal[] = [at("rim", "The rim", 0, R - d / 2 + 2)];
  if (s.narrow?.length)
    out.push(at("narrow", "A narrow gap", s.narrow[0], s.narrow[1], [12, 12]));
  const cell = s.problems?.find((c) => !c.vanished);
  if (cell) out.push(at("cell", "A failing cell", cell.x, cell.y, [12, 12]));
  out.push(at("center", "The center", 0, 0, [w, w]));
  return out;
}

// The subject of a plaque: a seat's sample first when its back has one,
// which a seat's back is never face down, so its art coordinates are the
// file's.
export function plaqueDetailSubject(
  key: string,
  s: DetailPlaque,
  // The bed the whole piece's file centers it on.
  envelope: [number, number, number],
  title: string,
  file: string,
  seat?: { report: KeyholeReport; mount: Mount },
): DetailSubject {
  return {
    key,
    source: {
      title,
      settings: s.settings,
      pieces: [
        {
          name: "Plaque",
          labels: [0],
          print: [envelope[0] / 2, envelope[1] / 2, 0],
        },
      ],
    },
    vertices: s.vertices,
    triangles: s.triangles,
    labels: new Int32Array(s.triangles.length / 3),
    proposals: [
      ...(seat ? seatProposals(seat.report) : []),
      ...plaqueDetailProposals(s),
    ],
    ...(seat && { features: seatFeatures(seat.report, seat.mount) }),
    file,
  };
}
