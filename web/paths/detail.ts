// What a prepared path solid offers Print a detail (#717): its printed
// pieces, each with the triangle labels that are its own, and the regions
// worth trying at actual size. Printed separately, each strand's tube
// component labels its foot too, and the disk is the last label
// (physical/separate.go); joined, the whole solid is one piece.
import type {
  DetailProposal,
  DetailSource,
  DetailSubject,
} from "../detail/model";
import type { PathSolid } from "./model";

const tenth = (v: number) => Math.round(v * 10) / 10;
const upTenth = (v: number) => Math.ceil(v * 10) / 10;

export function pathDetailSource(s: PathSolid, title: string): DetailSource {
  let last = 0;
  for (const l of s.parts) last = Math.max(last, l);
  const env = s.settings.profile.envelope;
  if (!s.separate)
    return {
      title,
      settings: s.settings,
      pieces: [
        {
          name: "Solid",
          labels: [...new Set(s.parts)].sort((a, b) => a - b),
          print: [env[0] / 2, env[1] / 2, 0],
        },
      ],
    };
  return {
    title,
    settings: s.settings,
    pieces: s.separate.pieces.map((p) => ({
      name: p.name,
      labels: p.disk
        ? [last]
        : [...new Set(p.members.map((i) => s.members[i].component))],
      print: p.print,
    })),
  };
}

// The highest point of the triangles a label holds.
function top(s: PathSolid, label: number) {
  let z = -Infinity;
  for (let t = 0; t < s.parts.length; t++)
    if (s.parts[t] === label)
      for (let j = 0; j < 3; j++)
        z = Math.max(z, s.vertices[3 * s.triangles[3 * t + j] + 2]);
  return z;
}

export function pathDetailProposals(s: PathSolid): DetailProposal[] {
  const sep = s.separate;
  if (!sep) {
    const lo = s.mesh.min,
      hi = s.mesh.max;
    return [
      {
        id: "middle",
        label: "The middle",
        region: {
          center: [tenth((lo[0] + hi[0]) / 2), tenth((lo[1] + hi[1]) / 2)],
          size: [20, 20],
        },
      },
    ];
  }
  let last = 0;
  for (const l of s.parts) last = Math.max(last, l);
  const disk = sep.pieces.findIndex((p) => p.disk);
  // The disk's top, and a strand's first 8 mm above it.
  const reach = tenth(top(s, last) + 8);
  // Each foot in its pocket, with 4 mm of the disk around it.
  return sep.feet.map((f) => ({
    id: `foot-${f.piece}`,
    label: `${sep.pieces[f.piece].name}'s foot`,
    region: {
      center: [tenth(f.center[0]), tenth(f.center[1])] as [number, number],
      size: [upTenth(2 * f.radius + 8), upTenth(2 * f.radius + 8)] as [
        number,
        number,
      ],
      top: reach,
    },
    keep: [f.piece, disk].sort((a, b) => a - b),
  }));
}

export function pathDetailSubject(
  key: string,
  s: PathSolid,
  title: string,
  file: string,
  // Each triangle label's ink in the workshop's drawing.
  inkOf?: (label: number) => string,
): DetailSubject {
  const source = pathDetailSource(s, title);
  return {
    inks: inkOf && source.pieces.map((p) => inkOf(p.labels[0])),
    key,
    source,
    vertices: s.vertices,
    triangles: s.triangles,
    labels: s.parts,
    proposals: pathDetailProposals(s),
    file,
  };
}
