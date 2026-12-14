// What a prepared lace plaque offers Print a detail (#717): a plaque's
// regions (web/detail/plaque.ts), its seat's sample first when its back
// has one (#761).
import { plaqueDetailSubject } from "../detail/plaque";
import type { KeyholeReport, Mount } from "../relief/keyhole";
import type { LaceSolid } from "./physical";

export function laceDetailSubject(
  key: string,
  s: LaceSolid,
  // The bed the whole piece's file centers it on.
  envelope: [number, number, number],
  title: string,
  file: string,
  seat?: { report: KeyholeReport; mount: Mount },
) {
  return plaqueDetailSubject(key, s, envelope, title, file, seat);
}
