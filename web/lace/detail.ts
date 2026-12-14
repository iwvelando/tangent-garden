// What a prepared lace plaque offers Print a detail (#717): one piece,
// every triangle its own, at the bed's center as its file places it, and
// the regions worth trying at actual size.
import type { DetailProposal, DetailSubject } from "../detail/model";
import type { LaceSolid } from "./physical";

// A tenth of a millimeter: a proposal's numbers stay short to edit.
const tenth = (v: number) => Math.round(v * 10) / 10;

// A point the top view draws, as designed, in the file's frame: a plaque
// turned face down has (x, y) ↦ (x, −y).
export const laceToFile = (s: LaceSolid, x: number, y: number) =>
  [x, s.faceDown ? -y : y] as [number, number];

export function laceDetailProposals(s: LaceSolid): DetailProposal[] {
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
    const [fx, fy] = laceToFile(s, x, y);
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

export function laceDetailSubject(
  key: string,
  s: LaceSolid,
  // The bed the whole piece's file centers it on.
  envelope: [number, number, number],
  title: string,
  file: string,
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
    proposals: laceDetailProposals(s),
    file,
  };
}
