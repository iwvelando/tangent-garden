// A section through the largest foot and its pocket, across the foot's
// flat (physical.SeparateReport): the disk with its pocket, shoulder and
// glue well, and the foot resting on the shoulder, drawn to scale from
// the report. The figure is geometry only; its measurements are listed
// beside it.
import { readout } from "../number-format";
import type { SeparateReport } from "./model";

export function SeatSection({
  separate,
  top,
}: {
  separate: SeparateReport;
  top: number;
}) {
  const foot = separate.feet.reduce((a, b) => (b.radius > a.radius ? b : a));
  const { fit, depth: d, end, shoulder: w, chamfer: c } = separate;
  const a = foot.radius,
    h = foot.flat;
  // Across the flat: the arc's side at −a, the flat at +h; height z up.
  const X = a + fit + 3;
  const pt = (u: number, z: number) => `${u},${-z}`;
  const disk = [
    [-X, 0],
    [X, 0],
    [X, top],
    [h + fit, top],
    [h + fit, top - d],
    [h - w, top - d],
    [h - w, top - d - end],
    [-(a - w), top - d - end],
    [-(a - w), top - d],
    [-(a + fit), top - d],
    [-(a + fit), top],
    [-X, top],
  ];
  const piece = [
    [-a, top],
    [h, top],
    [h, top - d + c],
    [h - c, top - d],
    [-a + c, top - d],
    [-a, top - d + c],
  ];
  return (
    <figure className="paths-section">
      <svg
        viewBox={`${-X} ${-(top + 1)} ${2 * X} ${top + 1.5}`}
        role="img"
        aria-label="A seat in section: the foot resting on its pocket's shoulder, the glue well beneath it"
      >
        <polygon
          className="paths-section-disk"
          points={disk.map(([u, z]) => pt(u, z)).join(" ")}
          vectorEffect="non-scaling-stroke"
        />
        <polygon
          className="paths-section-foot"
          points={piece.map(([u, z]) => pt(u, z)).join(" ")}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <figcaption className="note">
        {separate.pieces[foot.piece].name}&apos;s foot, {readout(2 * a, 3)} mm
        across, its flat {readout(h, 3)} mm from its center (right). The pocket
        is {readout(fit, 2)} mm wider on every side and {readout(d, 2)} mm deep;
        the foot rests on a {readout(w, 2)} mm shoulder over a {readout(end, 2)}{" "}
        mm glue well, with {readout(separate.floor, 2)} mm of disk below. A{" "}
        {readout(c, 2)} mm chamfer on the foot&apos;s bottom edge eases it in
        and clears the first layer&apos;s flare.
      </figcaption>
    </figure>
  );
}
