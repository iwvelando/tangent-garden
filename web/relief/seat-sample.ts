// A seat's fit sample (#761; docs/mathematics.md, A seat's fit sample):
// each seat of a hidden keyhole proposes the region Go gives it
// (physical.seatSample), and is a feature the file records while the
// region holds its whole chamber from the bed to the top of the backing.
import type { DetailFeature, DetailProposal } from "../detail/model";
import { readout } from "../number-format";
import type { KeyholeReport, KeyholeSeat, Mount } from "./keyhole";

// A hundredth of a millimeter, no printer's step: short to edit. A size
// rounds up, so a grown sample keeps the wall it grew for.
const hundredth = (v: number) => Math.round(v * 100) / 100 || 0;
const upHundredth = (v: number) => Math.ceil(v * 100 - 1e-6) / 100;

const seatId = (st: KeyholeSeat) => (st.side ? `seat-${st.side}` : "seat");
const seatLabel = (st: KeyholeSeat) =>
  st.side ? `The ${st.side} seat` : "The seat";

export function seatProposals(r: KeyholeReport): DetailProposal[] {
  return r.seats.map((st) => ({
    id: seatId(st),
    label: seatLabel(st),
    region: {
      center: [hundredth(st.sample.center[0]), hundredth(st.sample.center[1])],
      size: [upHundredth(st.sample.size[0]), upHundredth(st.sample.size[1])],
      ...(st.sample.turn && { turn: st.sample.turn }),
    },
  }));
}

// Fit, not load: what the sample tries and what it leaves out.
export function seatFeatures(r: KeyholeReport, m: Mount): DetailFeature[] {
  const f = m.fastener;
  const what = f.name ? `the ${f.name}` : "your fastener";
  return r.seats.map((st) => {
    const label = seatLabel(st);
    const grown = st.grown
      ? ` It grows to ${readout(st.sample.size[0], 4)} × ${readout(st.sample.size[1], 4)} mm to hold the chamber and the wall around it.`
      : "";
    return {
      id: seatId(st),
      label,
      outline: st.chamber,
      bottom: 0,
      top: r.backing.total,
      note: `A fit sample of ${label.toLowerCase()}: try ${what} in its entry, slide and capture. It leaves out the rest of the piece, so it says nothing of balance, tilt or what the seat holds.${grown}`,
      record: {
        kind: "keyhole seat",
        label,
        ...(st.side && { side: st.side }),
        frame:
          "the whole piece's model frame, in millimeters, as seen from the front: the art's own coordinates",
        seat: st.seat,
        entry: st.entry,
        anchor: st.anchor,
        up: r.up,
        turn: m.turn ?? 0,
        fastener: f,
        footprint: {
          travel: m.travel,
          entry: m.entry,
          throat: m.throat,
          chamber: m.chamber,
          lip: m.lip,
          depth: m.depth,
          skin: m.skin,
          sag: m.sag ?? 0,
        },
        backing: r.backing.total,
        bridge: { layer: r.bridge.layer, z: r.bridge.z, span: r.bridge.span },
        sample: { size: st.sample.size, grown: !!st.grown },
        tests:
          "fit: the head through the entry, the shank up the throat and the head held behind the lip, with the bridge and first layers as the whole piece prints them",
        omits:
          "the rest of the piece: its weight, balance and tilt, and what the seat holds, which no sample shows",
      },
    };
  });
}
