// The thumbnail stage's place on the local critical path (#889), from
// local-stage-records.json: when the browser suite started, what else had
// to finish first, and how much sooner it could start if the thumbnail
// stage took T seconds instead (T = 0, about 14 s for 4D alone, about
// 80 s for 2D alone). Measured: offsets and durations. Counterfactual:
// the earlier start, which assumes nothing else moves.
//
//   node research/889/critical-path.mjs
import { readFileSync } from "node:fs";

const records = JSON.parse(
  readFileSync(new URL("./local-stage-records.json", import.meta.url), "utf8"),
);
const rows = [];
for (const r of records) {
  const at = (n) => r.stages.find((s) => s.name === n);
  const end = (s) => (s ? s.offset + s.seconds : 0);
  const thumbs = at("thumbnails");
  const browser = at("test-browser");
  const others = r.stages.filter(
    (s) =>
      !["thumbnails", "test-browser", "test-webkit", "rebuild"].includes(
        s.name,
      ),
  );
  const checksEnd = Math.max(...others.map(end));
  const go = end(at("test-go"));
  const start = browser.offset;
  const sooner = (t) =>
    +(start - Math.max(checksEnd, thumbs.offset + t)).toFixed(1);
  rows.push({
    head: r.head,
    command: r.command,
    route: r.route,
    total: r.totalSeconds,
    thumbnails: { offset: thumbs.offset, seconds: thumbs.seconds },
    goEnds: +go.toFixed(1),
    otherChecksEnd: +checksEnd.toFixed(1),
    browserStarts: start,
    overlap: +Math.max(0, checksEnd - thumbs.offset).toFixed(1),
    soonerIf: { 0: sooner(0), 14: sooner(14), 80: sooner(80) },
    shareOfTotalIf0: +((100 * sooner(0)) / r.totalSeconds).toFixed(2),
  });
}
console.log(JSON.stringify(rows, null, 1));
