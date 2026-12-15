// A lace disk's hanging eye in the plaque workshop (#764): its choice and
// fields beside the back's, its report, and its marks on the top view.
import { Field } from "../Field";
import { readout } from "../number-format";
import type { PlotPalette } from "../palette";
import { ScalarInput, type ScalarDraft } from "../ScalarInput";
import {
  defaultEye,
  eyeHelp,
  eyeLabels,
  type EyeDraft,
  type EyeReport,
  type EyeStyle,
} from "./eye";

export type EyeChoiceValue = "none" | EyeStyle;

// The eye for a choice: none sets the current one aside; either style
// restores the one set aside, or starts a new one.
export function chooseEye(
  v: EyeChoiceValue,
  was: EyeDraft | undefined,
  aside: { current?: EyeDraft },
): EyeDraft | undefined {
  if (v === "none") {
    aside.current = was ?? aside.current;
    return undefined;
  }
  return { ...(was ?? aside.current ?? defaultEye()), style: v };
}

export function EyeChoice({
  value,
  onChoose,
}: {
  value: EyeChoiceValue;
  onChoose: (v: EyeChoiceValue) => void;
}) {
  return (
    <Field label={eyeLabels.eye} help={eyeHelp.style}>
      <select
        value={value}
        onChange={(e) => onChoose(e.currentTarget.value as EyeChoiceValue)}
      >
        <option value="none">None</option>
        <option value="tab">Tab above the rim</option>
        <option value="rim">Hole in the rim</option>
      </select>
    </Field>
  );
}

type Edit = (change: (e: EyeDraft) => EyeDraft) => void;

// The eye's fields, two to a row: the opening and its material, then the
// turn and the tab's root or the hole's frame.
export function EyeControls({
  eye,
  onChange,
  retained,
}: {
  eye: EyeDraft;
  onChange: Edit;
  retained: Map<string, ScalarDraft>;
}) {
  const num = (
    field: keyof EyeDraft,
    help: Parameters<typeof Field>[0]["help"],
    // Empty (NaN) clears an optional length, as 0 clears the turn.
    optional: boolean,
  ) => {
    const name = eyeLabels[`eye.${field}`];
    const value = eye[field] as number | undefined;
    return (
      <Field key={field} label={name} help={help}>
        <ScalarInput
          name={name}
          value={value ?? (field === "turn" ? 0 : NaN)}
          retained={retained}
          onChange={(v) =>
            onChange((e) => {
              // The turn reads 0 when absent: an unreadable one stays NaN,
              // so that its error is not superseded by that 0, and
              // eyeProblem names it.
              if (field === "turn" ? v === 0 : optional && Number.isNaN(v)) {
                const { [field]: _, ...rest } = e;
                return rest as EyeDraft;
              }
              return { ...e, [field]: v };
            })
          }
        />
      </Field>
    );
  };
  return (
    <>
      <div className="pair">
        {num("opening", eyeHelp.opening, false)}
        {num("material", eyeHelp.material, true)}
      </div>
      <div className="pair">
        {num("turn", eyeHelp.turn, true)}
        {eye.style === "tab"
          ? num("root", eyeHelp.root, true)
          : num("band", eyeHelp.band, true)}
      </div>
    </>
  );
}

// How far from the plaque's center the drawing must reach to show the
// eye whole, in millimeters.
export const eyeExtent = (r: EyeReport) =>
  Math.hypot(r.center[0], r.center[1]) + r.opening / 2 + r.material + 1;

// The eye's marks over the top view: its joint with the lace, and the
// line it hangs along, from the cord through the center of mass. Geometry
// only; the legend names them.
export function drawEye(
  r: EyeReport,
  g: CanvasRenderingContext2D,
  X: (x: number) => number,
  Y: (y: number) => number,
  k: number,
  p: PlotPalette,
) {
  g.save();
  g.lineCap = "round";
  if (r.jointAt) {
    g.strokeStyle = p.third;
    g.lineWidth = Math.max(3, 0.6 * k);
    g.beginPath();
    for (let i = 0; i + 3 < r.jointAt.length; i += 4) {
      g.moveTo(X(r.jointAt[i]), Y(r.jointAt[i + 1]));
      g.lineTo(X(r.jointAt[i + 2]), Y(r.jointAt[i + 3]));
    }
    g.stroke();
  }
  // The hanging line: from the cord's bearing through the center of mass,
  // as far again below it.
  const [px, py] = r.pivot,
    [mx, my] = r.mass;
  g.strokeStyle = p.probeNormal;
  g.fillStyle = p.probeNormal;
  g.lineWidth = 1.5;
  g.setLineDash([6, 4]);
  g.beginPath();
  g.moveTo(X(px), Y(py));
  g.lineTo(X(2 * mx - px), Y(2 * my - py));
  g.stroke();
  g.setLineDash([]);
  const s = 5;
  g.beginPath();
  g.moveTo(X(mx), Y(my) - s);
  g.lineTo(X(mx) + s, Y(my));
  g.lineTo(X(mx), Y(my) + s);
  g.lineTo(X(mx) - s, Y(my));
  g.closePath();
  g.fill();
  g.restore();
}

// The eye's report: what it changed of the outline, the opening and its
// joint, and how the piece hangs.
export function EyeReportList({
  report: r,
  stale,
}: {
  report: EyeReport;
  stale: boolean;
}) {
  const mm = (v: number) => `${readout(v, 3)} mm`;
  const mm2 = (v: number) => `${readout(v, 3)} mm²`;
  const size = (s: [number, number]) =>
    `${readout(s[0], 4)} × ${readout(s[1], 4)} mm`;
  const tilt = Math.abs(r.tilt);
  return (
    <section
      className="lace-workshop-report"
      aria-labelledby="eye-report-title"
      data-stale={stale || undefined}
    >
      <h3 id="eye-report-title" className="lace-workshop-heading">
        Hanging eye
      </h3>
      <p className="note" data-testid="eye-outline">
        {r.style === "tab"
          ? `A tab rises ${mm(r.added)} above the lace: ${size(r.size)} as it hangs, ${size(r.before)} without it.`
          : `The frame widens from ${mm(r.frame)} to ${mm(r.band)} to hold the opening: ${size(r.size)} as it hangs, ${size(r.before)} without it; ${
              r.shrink > 0
                ? `the crop's lace is drawn ${readout(100 * r.shrink, 3)}% smaller.`
                : "the lace keeps its cut."
            }`}
        {r.style === "tab"
          ? ` Its corners are rounded and filleted into the lace at ${mm(r.fillet)}${r.closed > 0 ? `, the fillets adding ${mm2(r.closed)}` : ""}.`
          : ""}
        {r.filled > 0
          ? ` It covers ${mm2(r.filled)} of the lace's openings.`
          : ""}
      </p>
      <p className="note" data-testid="eye-opening">
        The {mm(r.opening)} opening{" "}
        {r.through ? "goes through" : "does not go through"}, with {mm(r.least)}{" "}
        of material at its thinnest and {mm(r.roots[0])} and {mm(r.roots[1])}{" "}
        either side.
        {r.style === "tab"
          ? ` The tab is ${mm(r.joint)} across where it joins the lace, at its narrowest.`
          : ""}
      </p>
      <p className="note" data-testid="eye-hang">
        It hangs from the opening's top, {mm(r.drop)} above the center of mass,{" "}
        {tilt < 0.005
          ? "level as turned"
          : `${readout(tilt, 2)}° ${r.tilt > 0 ? "clockwise" : "counterclockwise"} from as turned`}
        , assuming uniform density. It prints flat on the bed, with no support.
      </p>
    </section>
  );
}
