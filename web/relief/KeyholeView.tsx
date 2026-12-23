// A hidden keyhole seat in the relief and lace workshops (docs/usage.md, A
// hidden keyhole): its controls, its report, and its view from behind with an
// animated cutaway of the relief lowered over the fastener, all drawn from
// the engine's report: the outlines it cut, the sections of the solid it
// built through the seat, and the frames of its sweep. Geometry only in
// the drawings; every word sits beside them.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { CheckSetting, Field } from "../Field";
import { tiered } from "../help";
import type { ProfileValues } from "../print-settings";
import { readout } from "../number-format";
import { plotPalette } from "../palette";
import { mix } from "../plaque-view";
import { ScalarInput, type ScalarDraft } from "../ScalarInput";
import type { ColorScheme } from "../color-schemes";
import { regionCorners, type DetailRegion } from "../detail/model";
import {
  bondedMount,
  defaultMount,
  fasteners,
  keyholeMount,
  mountBacking,
  mountDimensions,
  stageLabels,
  wallFrame,
  type KeyholeReport,
  type Mount,
  type MountDraft,
} from "./keyhole";
import "./keyhole.css";

// Each field's label, units included, by its request path, so that an
// error shows under its control.
export const mountLabels: Record<string, string> = {
  mount: "Back",
  "mount.kind": "Back",
  "mount.thicken": "Thicken the back",
  "mount.seats": "Seats",
  "mount.spread": "Spread (mm)",
  "mount.turn": "Turn on the wall (°)",
  "mount.seat": "Seat x (mm)",
  "mount.seat.0": "Seat x (mm)",
  "mount.seat.1": "Seat y (mm)",
  "mount.travel": "Slide (mm)",
  "mount.fit": "Fit a side (mm)",
  "mount.entry": "Entry (mm)",
  "mount.throat": "Throat (mm)",
  "mount.chamber": "Chamber width (mm)",
  "mount.depth": "Chamber depth (mm)",
  "mount.lip": "Lip (mm)",
  "mount.skin": "Residual floor (mm)",
  "mount.window": "Standoff window (mm)",
  "mount.sag": "Sag allowance (mm)",
  "mount.fastener.name": "Fastener",
  "mount.fastener.head": "Head (mm)",
  "mount.fastener.headHeight": "Head height (mm)",
  "mount.fastener.shank": "Shank (mm)",
  "mount.fastener.standoff": "Standoff (mm)",
  "mount.bond": "Bond (mm)",
  "mount.pads": "Spacers",
  "mount.pads.size": "Spacer diameter (mm)",
  "mount.pads.spread": "Spacer spread (mm)",
  "mount.pads.height": "Spacer height (mm)",
  "mount.pads.at": "Spacers x (mm)",
  "mount.pads.at.0": "Spacers x (mm)",
  "mount.pads.at.1": "Spacers y (mm)",
};

// Each control's help: the essentials first, the engine's limits stated
// (physical/keyhole.go, validate; keyhole.ts, mountProblem).
export const mountHelp = {
  back: tiered(
    "Flat for adhesive, a frame or a table; a keyhole or bonded hanger hangs it on a nail or screw.",
    "The keyhole is cut into the back, which grows to hold it; the front keeps every height as composed. The bonded hanger is the same seat in a plate of its own, bonded to the unchanged back above two spacers. Openwork keeps a flat back; face down takes only the hanger.",
  ),
  thicken: tiered(
    "Lets the back grow to hold the seat: the lip, chamber and residual floor.",
    "Every top rises with it, so the front reads as composed. Without it, a floor thinner than the seat's backing is refused.",
  ),
  fastener: tiered(
    "Nominal sizes from published tables, never measured: measure yours and enter them.",
    "Editing a size makes the fastener custom. The seat's dimensions follow the fastener and the fit until entered.",
  ),
  head: "The head's diameter: above 0, at most 300 mm.",
  headHeight: "Underside to top of the head: above 0, at most 300 mm.",
  shank: "The shank's diameter: above 0, at most 300 mm.",
  standoff: tiered(
    "Wall to the head's underside, at most 300 mm; empty is mid-window.",
    "It must lie from the lip to the lip plus the standoff window, or the head meets the lip or the roof.",
  ),
  fit: tiered(
    "Clearance a side, above 0 mm.",
    "The entry is the head plus twice it, the throat the shank plus twice it, and the chamber the head plus four times it.",
  ),
  travel: tiered(
    "How far the relief drops onto the fastener.",
    "The entry lies this far down the wall from the seat. It must be more than the entry's radius, at most 300 mm.",
  ),
  lip: "The ledge behind the head: above 0, at most 300 mm.",
  skin: tiered(
    "Material left over the chamber: above 0, at most 300 mm.",
    "The report measures it on the finished solid, under the lowest material over the chamber, a groove's floor in an engraved relief. Below the printer's minimum floor its check fails.",
  ),
  turn: tiered(
    "How far the art is turned on the wall, counterclockwise, in degrees.",
    "The slot runs up the wall, and the suggested seat lies above the center of mass. The relief still prints as drawn.",
  ),
  seat: tiered(
    "The seat's end, or the pair's center, in mm; empty is suggested.",
    "Each within 300 mm of the center. The suggestion lies up the wall from the finished relief's center of mass, assuming uniform density, its chambers a tenth of the diameter or the minimum wall inside the edge, whichever is more.",
  ),
  seats: tiered(
    "One seat, or two level seats sharing the weight.",
    "Two hold the turn exactly however the weight lies, if its center lies between their fasteners. Both take the same fastener, slide and turn.",
  ),
  spread: tiered(
    "Between the two seats, along the wall; empty is half the diameter.",
    "More than the chamber's width, at most 300 mm. The fasteners go the same distance apart, level. The report gives the spreads that fit at the pair's height.",
  ),
  dimension: tiered(
    "Empty follows the fastener and the fit.",
    "Each must stay within 300 mm; the throat narrower than the entry and the chamber wider.",
  ),
  window: tiered(
    "Room for the head's standoff: 0 mm or more.",
    "The chamber's depth is the head's height plus the window and sag allowance, rounded up to a whole layer.",
  ),
  sag: tiered(
    "Room for the roof's droop: 0 mm or more.",
    "Less than the chamber's depth, which it deepens unless the depth is entered.",
  ),
  hangerSeat: tiered(
    "The seat's end in the hanger, in mm; empty is suggested.",
    "Each within 300 mm of the center. The suggestion lies up the wall from the plaque's center of mass, assuming uniform density, the hanger a tenth of the diameter or the minimum wall inside the edge, whichever is more.",
  ),
  bond: tiered(
    "Adhesive layer under every part, assumed: 0 to 300 mm.",
    "Every part has the same bond, so it moves the plaque off the wall without tilting it.",
  ),
  padSize: "Each spacer's diameter: above 0, at most 300 mm.",
  padSpread: tiered(
    "Between the spacers, along the wall; empty is suggested.",
    "Suggested, half the diameter, or with their place suggested too, narrower on a small plaque so they clear the hanger. More than their diameter, at most 300 mm. They lie level, either side of the line down the wall from the fastener.",
  ),
  padHeight: tiered(
    "Wall face to bond face; empty matches the hanger.",
    "Matched, a spacer is as much taller than the hanger as the head holds the hanger off the wall, so the back hangs parallel to it. At most 300 mm.",
  ),
  padAt: tiered(
    "The spacers' center, in mm; empty is suggested.",
    "Each within 300 mm of the center. The suggestion lies down the wall from the fastener, the spacers a tenth of the diameter or the minimum wall inside the edge, whichever is more, or only the wall on a plaque too small for that.",
  ),
};

// The Back control's choice, the same in every workshop that offers a
// seat: flat, a hidden keyhole, or a bonded hanger (#763). A seat set
// aside by choosing flat returns when a seat is chosen again, as either
// kind, its fastener and footprint kept.
export type BackKind = "flat" | MountDraft["kind"];
export function chooseBack(
  v: BackKind,
  was: MountDraft | undefined,
  aside: { current?: MountDraft },
): MountDraft | undefined {
  if (v === "flat") {
    aside.current = was ?? aside.current;
    return undefined;
  }
  const from = was ?? aside.current ?? defaultMount();
  return v === "bonded" ? bondedMount(from) : keyholeMount(from);
}
export function BackChoice({
  value,
  onChoose,
}: {
  value: BackKind;
  onChoose: (v: BackKind) => void;
}) {
  return (
    <Field label="Back" help={mountHelp.back}>
      <select
        value={value}
        onChange={(e) => onChoose(e.currentTarget.value as BackKind)}
      >
        <option value="flat">Flat</option>
        <option value="keyhole">Hidden keyhole</option>
        <option value="bonded">Bonded hanger</option>
      </select>
    </Field>
  );
}

type Edit = (change: (m: MountDraft) => MountDraft) => void;

// A seat's coordinate, mm, to four figures. Below a hundredth of a
// millimeter, far under a nozzle's width, it reads 0: a suggestion on a
// symmetric drawing's axis is off it only by the sampled solid's residue.
const place = (v: number) => readout(Math.abs(v) < 0.005 ? 0 : v, 4);

// The seat's controls: the fastener, the fit and heights, the turn on the
// wall, and under a disclosure the seat's place and entered dimensions.
export function KeyholeControls({
  mount,
  profile,
  floor,
  suggestion,
  padSuggestion,
  onChange,
  retained,
}: {
  mount: MountDraft;
  profile: Pick<ProfileValues, "firstLayer" | "layerHeight">;
  floor: number;
  // The engine's suggestion, when a current report has one.
  suggestion?: [number, number];
  // A bonded hanger's spacers' suggested center, likewise.
  padSuggestion?: [number, number];
  onChange: Edit;
  retained: Map<string, ScalarDraft>;
}) {
  const num = (
    field: string,
    value: number | undefined,
    apply: (m: MountDraft, v: number) => MountDraft,
    help?: Parameters<typeof Field>[0]["help"],
  ) => {
    const name = mountLabels[field];
    return (
      <Field key={field} label={name} help={help}>
        <ScalarInput
          name={name}
          value={value ?? NaN}
          retained={retained}
          onChange={(v) => onChange((m) => apply(m, v))}
        />
      </Field>
    );
  };
  // An entered value, or empty for derived.
  const entered =
    (k: "entry" | "throat" | "chamber" | "depth") =>
    (m: MountDraft, v: number): MountDraft => {
      const { [k]: _, ...rest } = m;
      return Number.isNaN(v) ? rest : { ...rest, [k]: v };
    };
  const bonded = mount.kind === "bonded";
  const seatField = (i: 0 | 1) =>
    num(
      `mount.seat.${i}`,
      mount.seat?.[i],
      (m, v) => {
        const seat: [number, number] = [...(m.seat ?? [NaN, NaN])];
        seat[i] = v;
        const { seat: _, ...rest } = m;
        return seat.every(Number.isNaN) ? rest : { ...rest, seat };
      },
      i === 0 ? (bonded ? mountHelp.hangerSeat : mountHelp.seat) : undefined,
    );
  // A bonded hanger's spacers: a value entered, or empty for suggested or
  // matched.
  const padValue =
    (k: "size" | "spread" | "height") =>
    (m: MountDraft, v: number): MountDraft => {
      const { [k]: _, ...rest } = m.pads ?? { size: NaN };
      return {
        ...m,
        pads: (Number.isNaN(v) && k !== "size"
          ? rest
          : { ...rest, [k]: v }) as MountDraft["pads"],
      };
    };
  const padField = (i: 0 | 1) =>
    num(
      `mount.pads.at.${i}`,
      mount.pads?.at?.[i],
      (m, v) => {
        const at: [number, number] = [...(m.pads?.at ?? [NaN, NaN])];
        at[i] = v;
        const { at: _, ...rest } = m.pads ?? { size: NaN };
        return {
          ...m,
          pads: at.every(Number.isNaN) ? rest : { ...rest, at },
        };
      },
      i === 0 ? mountHelp.padAt : undefined,
    );
  const pair = (a: ReactNode, b: ReactNode) => (
    <div className="pair">
      {a}
      {b}
    </div>
  );
  const f = mount.fastener;
  const chosen = fasteners.find(
    (x) =>
      x.fastener.head === f.head &&
      x.fastener.headHeight === f.headHeight &&
      x.fastener.shank === f.shank,
  );
  // A size edited by hand is the user's own fastener.
  const size =
    (k: "head" | "headHeight" | "shank") => (m: MountDraft, v: number) => {
      const { name: _, ...rest } = m.fastener;
      return { ...m, fastener: { ...rest, [k]: v } };
    };
  const dims = mountDimensions(mount, profile);
  const backing = mountBacking(mount, profile);
  const thin = !bonded && Number.isFinite(backing) && floor < backing;
  const two = !bonded && mount.seats === 2;
  return (
    <>
      {!bonded &&
        pair(
          <Field label={mountLabels["mount.seats"]} help={mountHelp.seats}>
            <select
              value={two ? "2" : "1"}
              onChange={(e) => {
                const on = e.currentTarget.value === "2";
                onChange(({ seats: _, ...m }) => (on ? { ...m, seats: 2 } : m));
              }}
            >
              <option value="1">One</option>
              <option value="2">Two</option>
            </select>
          </Field>,
          two &&
            num(
              "mount.spread",
              mount.spread,
              (m, v) => {
                const { spread: _, ...rest } = m;
                return Number.isNaN(v) ? rest : { ...rest, spread: v };
              },
              mountHelp.spread,
            ),
        )}
      {thin && (
        <CheckSetting
          label={mountLabels["mount.thicken"]}
          topic="Thicken the back"
          checked={!!mount.thicken}
          onChange={(on) =>
            onChange(({ thicken: _, ...m }) =>
              on ? { ...m, thicken: true } : m,
            )
          }
          help={mountHelp.thicken}
          note={`The seat needs a ${readout(backing)} mm back, ${readout(backing - floor, 4)} mm more than the floor.`}
        />
      )}
      <Field label="Fastener" help={mountHelp.fastener}>
        <select
          value={chosen?.id ?? ""}
          onChange={(e) => {
            const pick = fasteners.find((x) => x.id === e.currentTarget.value);
            if (pick)
              onChange((m) => ({
                ...m,
                fastener: {
                  ...pick.fastener,
                  ...(m.fastener.standoff !== undefined && {
                    standoff: m.fastener.standoff,
                  }),
                },
              }));
          }}
        >
          {!chosen && <option value="">Custom</option>}
          {fasteners.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </select>
      </Field>
      {pair(
        num("mount.fastener.head", f.head, size("head"), mountHelp.head),
        num(
          "mount.fastener.headHeight",
          f.headHeight,
          size("headHeight"),
          mountHelp.headHeight,
        ),
      )}
      {pair(
        num("mount.fastener.shank", f.shank, size("shank"), mountHelp.shank),
        num(
          "mount.fastener.standoff",
          f.standoff,
          (m, v) => {
            const { standoff: _, ...rest } = m.fastener;
            return {
              ...m,
              fastener: Number.isNaN(v) ? rest : { ...rest, standoff: v },
            };
          },
          mountHelp.standoff,
        ),
      )}
      {pair(
        num(
          "mount.fit",
          mount.fit,
          (m, v) => ({ ...m, fit: v }),
          mountHelp.fit,
        ),
        num(
          "mount.travel",
          mount.travel,
          (m, v) => ({ ...m, travel: v }),
          mountHelp.travel,
        ),
      )}
      {pair(
        num(
          "mount.lip",
          mount.lip,
          (m, v) => ({ ...m, lip: v }),
          mountHelp.lip,
        ),
        num(
          "mount.skin",
          mount.skin,
          (m, v) => ({ ...m, skin: v }),
          mountHelp.skin,
        ),
      )}
      {num(
        "mount.turn",
        mount.turn ?? 0,
        (m, v) => {
          // Upright is absent; an entry still to correct stays NaN.
          const { turn: _, ...rest } = m;
          return v === 0 ? rest : { ...rest, turn: v };
        },
        mountHelp.turn,
      )}
      {bonded && (
        <>
          {pair(
            num(
              "mount.bond",
              mount.bond,
              (m, v) => ({ ...m, bond: v }),
              mountHelp.bond,
            ),
            num(
              "mount.pads.size",
              mount.pads?.size,
              padValue("size"),
              mountHelp.padSize,
            ),
          )}
          {pair(
            num(
              "mount.pads.spread",
              mount.pads?.spread,
              padValue("spread"),
              mountHelp.padSpread,
            ),
            num(
              "mount.pads.height",
              mount.pads?.height,
              padValue("height"),
              mountHelp.padHeight,
            ),
          )}
        </>
      )}
      <details className="lace-workshop-profile keyhole-seat">
        <summary>
          {bonded ? "Hanger and spacers' places" : "Seat position"} and
          dimensions
        </summary>
        {pair(seatField(0), seatField(1))}
        <div className="keyhole-suggest">
          <button
            type="button"
            disabled={!mount.seat}
            onClick={() => onChange(({ seat: _, ...m }) => m)}
          >
            Use the suggested seat
          </button>
          <p className="note">
            {mount.seat
              ? suggestion
                ? `Suggested: (${place(suggestion[0])}, ${place(suggestion[1])}).`
                : "Entered."
              : suggestion
                ? `Suggested: (${place(suggestion[0])}, ${place(suggestion[1])}), above the center of mass.`
                : "Empty: suggested above the center of mass."}
          </p>
        </div>
        {bonded && (
          <>
            {pair(padField(0), padField(1))}
            <div className="keyhole-suggest">
              <button
                type="button"
                disabled={!mount.pads?.at}
                onClick={() =>
                  onChange((m) => {
                    const { at: _, ...rest } = m.pads ?? { size: NaN };
                    return { ...m, pads: rest };
                  })
                }
              >
                Use the suggested spacers
              </button>
              <p className="note">
                {mount.pads?.at
                  ? padSuggestion
                    ? `Suggested: (${place(padSuggestion[0])}, ${place(padSuggestion[1])}).`
                    : "Entered."
                  : padSuggestion
                    ? `Suggested: (${place(padSuggestion[0])}, ${place(padSuggestion[1])}), below the fastener.`
                    : "Empty: suggested below the fastener."}
              </p>
            </div>
          </>
        )}
        {pair(
          num(
            "mount.entry",
            mount.entry,
            entered("entry"),
            mountHelp.dimension,
          ),
          num("mount.throat", mount.throat, entered("throat")),
        )}
        {pair(
          num("mount.chamber", mount.chamber, entered("chamber")),
          num("mount.depth", mount.depth, entered("depth")),
        )}
        {pair(
          num(
            "mount.window",
            mount.window,
            (m, v) => ({ ...m, window: v }),
            mountHelp.window,
          ),
          num(
            "mount.sag",
            mount.sag,
            (m, v) => ({ ...m, sag: v }),
            mountHelp.sag,
          ),
        )}
        <p className="note" data-testid="keyhole-dimensions">
          Entry {readout(dims.entry, 4)}, throat {readout(dims.throat, 4)},
          chamber {readout(dims.chamber, 4)} wide and {readout(dims.depth, 4)}{" "}
          deep, in millimeters
          {(mount.entry ?? mount.throat ?? mount.chamber ?? mount.depth)
            ? "; empty ones follow the fastener and fit."
            : ", from the fastener and fit."}
        </p>
      </details>
    </>
  );
}

// The seat's report: the backing and its cost, how it hangs, the stages
// of the head's path and the clearances.
export function KeyholeReportList({
  report,
  mount,
  stale,
}: {
  report: KeyholeReport;
  mount: Mount;
  stale: boolean;
}) {
  const r = report;
  const c = r.clearance;
  const mm = (v: number) => `${readout(v, 3)} mm`;
  const cm3 = (v: number) => `${readout(v / 1000, 3)} cm³`;
  const tilt = Math.abs(r.tilt);
  const b = r.bonded;
  const pct = (v: number) => `${readout(100 * v, 3)}%`;
  return (
    <section
      className="lace-workshop-report"
      aria-labelledby="keyhole-report-title"
      data-stale={stale || undefined}
    >
      <h3 id="keyhole-report-title" className="lace-workshop-heading">
        {b ? "Bonded hanger" : "Hidden keyhole"}
      </h3>
      {b ? (
        <>
          <p className="note" data-testid="keyhole-backing">
            Back {mm(r.backing.flat)} as asked. The hanger is{" "}
            {readout(r.seats[0].sample.size[0], 4)} ×{" "}
            {readout(r.seats[0].sample.size[1], 4)} mm and{" "}
            {mm(b.parts[0].height)} thick; the spacers {mm(b.parts[1].height)}{" "}
            tall
            {b.parts[1].height === b.matched ? ", matched" : ""}. The kit is{" "}
            {cm3(b.kit)} of solid; a hidden keyhole would grow the back{" "}
            {mm(b.integrated.growth)} to {mm(b.integrated.total)}, adding{" "}
            {cm3(b.integrated.added)}. Residual floor {mm(r.skin)} over the
            hanger's roof.
          </p>
          <p className="note" data-testid="keyhole-hang">
            Seat at ({place(r.seat[0])}, {place(r.seat[1])})
            {r.suggested ? ", suggested" : ""}. It hangs from the shank{" "}
            {r.drop > 0
              ? `${mm(r.drop)} above the center of mass, ${
                  tilt < 0.005
                    ? "level"
                    : `turned ${readout(tilt, 2)}° ${r.tilt > 0 ? "clockwise" : "counterclockwise"} from as drawn`
                }`
              : `${mm(-r.drop)} below the center of mass, and turns over`}
            , assuming uniform density and the parts with it.
          </p>
          <p className="note" data-testid="bonded-spacers">
            Spacers centered at ({place(b.at[0])}, {place(b.at[1])})
            {b.suggested ? ", suggested" : ""}, {mm(b.spread)} apart and{" "}
            {mm(b.drop)} below the fastener: the left presses on the wall{" "}
            {pct(b.parts[1].share ?? 0)}, the right {pct(b.parts[2].share ?? 0)}
            . The back stands {mm(b.gap)} off the wall,{" "}
            {Math.max(Math.abs(b.pitch[0]), Math.abs(b.pitch[1])) < 0.005
              ? "parallel to it"
              : `${readout(b.pitch[0], 2)}° to ${readout(b.pitch[1], 2)}° from parallel, top out,`}{" "}
            for a fastener anywhere in its window.
          </p>
        </>
      ) : (
        <p className="note" data-testid="keyhole-backing">
          Back {mm(r.backing.total)}: {mm(r.backing.flat)} asked,{" "}
          {mm(r.backing.required)} for the seat
          {r.backing.growth > 0
            ? `, ${mm(r.backing.growth)} more, adding ${readout(r.backing.added / 1000, 3)} cm³ of solid`
            : ""}
          . Residual floor {mm(r.skin)} over the roof at its thinnest.
        </p>
      )}
      {b ? null : r.pair ? (
        <>
          <p className="note" data-testid="keyhole-hang">
            Two seats centered at ({place(r.seat[0])}, {place(r.seat[1])})
            {r.suggested ? ", suggested" : ""}. It hangs from both fasteners as
            turned, the center of mass{" "}
            {r.drop >= 0
              ? `${mm(r.drop)} below them`
              : `${mm(-r.drop)} above them`}
            , assuming uniform density.
          </p>
          <p className="note" data-testid="keyhole-pair">
            Fasteners {mm(r.pair.spread)} apart, level
            {r.pair.suggested ? ", suggested" : ""}; from {mm(r.pair.least)} to{" "}
            {r.pair.most >= r.pair.least ? mm(r.pair.most) : "none"} fits at
            this height. The center of mass lies{" "}
            {Math.abs(r.pair.offset) < 0.005
              ? "midway"
              : `${mm(Math.abs(r.pair.offset))} ${r.pair.offset > 0 ? "right" : "left"} of their middle`}
            : the left carries {readout(100 * r.seats[0].share, 2)}%, the right{" "}
            {readout(100 * r.seats[1].share, 2)}%.
          </p>
        </>
      ) : (
        <p className="note" data-testid="keyhole-hang">
          Seat at ({place(r.seat[0])}, {place(r.seat[1])})
          {r.suggested ? ", suggested" : ""}. It hangs from the shank{" "}
          {r.drop > 0
            ? `${mm(r.drop)} above the center of mass, `
            : `${mm(-r.drop)} below the center of mass, and turns over; `}
          {r.drop > 0
            ? tilt < 0.005
              ? "level"
              : `turned ${readout(tilt, 2)}° ${r.tilt > 0 ? "clockwise" : "counterclockwise"} from as drawn`
            : "assuming uniform density"}
          {r.drop > 0 ? ", assuming uniform density" : ""}.
        </p>
      )}
      <p className="note">
        Entry {mm(mount.entry)}, throat {mm(mount.throat)}, chamber{" "}
        {mm(mount.chamber)} wide and {mm(mount.depth)} deep over a{" "}
        {mm(mount.lip)} lip.
      </p>
      <ul className="keyhole-stages">
        {r.stages.map((s) => (
          <li key={s.id} data-ok={s.ok}>
            {s.ok ? "✓" : "✗"} {stageLabels[s.id]}: {s.detail}
          </li>
        ))}
      </ul>
      <dl className="keyhole-clearances">
        <dt>Entry, a side</dt>
        <dd>{mm(c.entry)}</dd>
        <dt>Shank in the throat, a side</dt>
        <dd>{mm(c.shank)}</dd>
        <dt>Lip under the head, a side</dt>
        <dd>{mm(c.capture)}</dd>
        <dt>Head along the chamber, a side</dt>
        <dd>{mm(c.chamber)}</dd>
        <dt>Seated head to the chamber's end</dt>
        <dd>{mm(c.end)}</dd>
        <dt>Seated head clear of the entry</dt>
        <dd>{mm(c.ring)}</dd>
        <dt>Standoff window</dt>
        <dd>
          {mm(c.window)} (standoff {mm(r.standoff)})
        </dd>
        <dt>
          Wall beside the chamber{r.pair ? "s, at least" : ""}
          {b ? ", in the hanger" : ""}
        </dt>
        <dd>{mm(c.rim)}</dd>
        {b && (
          <>
            <dt>Bond face on the back</dt>
            <dd>
              {b.parts
                .map((pt) => pct(pt.area > 0 ? pt.contact / pt.area : 0))
                .join(", ")}
            </dd>
            <dt>Parts apart, at least</dt>
            <dd>{mm(b.apart)}</dd>
          </>
        )}
        {r.pair && (
          <>
            <dt>Wall between the chambers</dt>
            <dd>{mm(r.pair.gap)}</dd>
          </>
        )}
        <dt>Roof</dt>
        <dd>
          bridges {mm(r.bridge.span)} across, {mm(r.bridge.length)} along; first
          roof layer {r.bridge.layer}, Z {mm(r.bridge.z)}
          {r.bridge.onLayer ? "" : ", off a layer boundary"}
        </dd>
      </dl>
    </section>
  );
}

// A loop of points in the drawing's (x, y) as path data.
const ring = (xy: number[]) => {
  let d = "";
  for (let i = 0; i < xy.length; i += 2)
    d += `${i ? "L" : "M"}${xy[i].toFixed(3)} ${xy[i + 1].toFixed(3)}`;
  return d + "Z";
};

// The motion's progress, from 0 to the frames' count less one, and Play:
// 1.1 s a stage. A new report starts at the beginning.
export function useKeyholeMotion(report: KeyholeReport | undefined) {
  const last = report ? report.frames.length - 1 : 0;
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const raf = useRef(0);
  useEffect(() => {
    setT(0);
    setPlaying(false);
  }, [report]);
  useEffect(() => {
    if (!playing) return;
    let start: number | undefined;
    const from = t >= last ? 0 : t;
    const step = (now: number) => {
      start ??= now;
      // A frame's timestamp can precede the start: never before it.
      const next = Math.min(last, from + Math.max(0, now - start) / 1100);
      setT(next);
      if (next < last) raf.current = requestAnimationFrame(step);
      else setPlaying(false);
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [playing]);
  return {
    t,
    last,
    playing,
    toggle: () => setPlaying((v) => !v),
    seek: (v: number) => {
      setPlaying(false);
      setT(v);
    },
  };
}
export type KeyholeMotion = ReturnType<typeof useKeyholeMotion>;

export function KeyholeMotionControls({ motion }: { motion: KeyholeMotion }) {
  const { t, last, playing } = motion;
  return (
    <div className="animation-buttons keyhole-motion">
      <button type="button" onClick={motion.toggle}>
        {playing ? "Pause" : t >= last ? "Play again" : "Play"}
      </button>
      <input
        type="range"
        aria-label="Lowering"
        min={0}
        max={last}
        step={0.01}
        value={t}
        onChange={(e) => motion.seek(Number(e.currentTarget.value))}
      />
    </div>
  );
}

// Which face the stage shows: the front, the back as it hangs, or for a
// bonded hanger (#763) the side, sideways on the wall.
export type Face = "front" | "back" | "side";
// The face a back shows on choosing it: a hidden seat from behind, a
// bonded hanger from the side.
export const faceFor = (kind?: BackKind): Face =>
  kind === "bonded" ? "side" : kind === "keyhole" ? "back" : "front";
export function KeyholeFaces({
  face,
  onFace,
  side,
}: {
  face: Face;
  onFace: (face: Face) => void;
  // Offer the side: a bonded hanger's.
  side?: boolean;
}) {
  const faces: Face[] = side ? ["front", "back", "side"] : ["front", "back"];
  return (
    <div className="keyhole-faces" role="group" aria-label="Face shown">
      {faces.map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={face === v}
          onClick={() => onFace(v)}
        >
          {v === "front" ? "Front" : v === "back" ? "Back" : "Side"}
        </button>
      ))}
    </div>
  );
}

// Which of a pair's seats the back's close view and cutaway show, as seen
// from the front.
export function KeyholeSeatChoice({
  which,
  onWhich,
}: {
  which: number;
  onWhich: (which: number) => void;
}) {
  return (
    <div className="keyhole-faces" role="group" aria-label="Seat shown">
      {["Left", "Right"].map((v, i) => (
        <button
          key={v}
          type="button"
          aria-pressed={which === i}
          onClick={() => onWhich(i)}
        >
          {v}
        </button>
      ))}
    </div>
  );
}

// What the back's drawing shows, beside it.
export function KeyholeLegend({ bonded }: { bonded?: boolean }) {
  if (bonded)
    return (
      <p className="note keyhole-legend">
        From behind, as it hangs: the hanger's wall face, its keyhole open and
        the chamber dashed, the fastener's head outlined over its shank, and in
        its corner the whole back with the hanger and both spacers. Then the
        cutaway through the throat's middle and through the lip beside it, the
        wall at the left: the hanger, then the plaque past the bond, pressed
        over the head at the entry, lowered until the shank rests at the
        throat's end, then pulled from the wall.
      </p>
    );
  return (
    <p className="note keyhole-legend">
      From behind, as it hangs: the seat's fit-sample window, 30 × 40 mm or
      larger for a long chamber (a pair's left or right, as chosen), the chamber
      dashed, the fastener's head outlined over its shank, and in its corner the
      whole back, the window or a detail's region marked. Then the cutaway
      through the throat's middle and through the lip beside it, the wall at the
      left: the relief is pressed over the head at the entry, lowered until the
      shank rests at the throat's end, then pulled from the wall. A part of the
      fastener the plane misses is dashed.
    </p>
  );
}

// Where the motion is at progress t.
function at(report: KeyholeReport, t: number) {
  const f = report.frames;
  const i = Math.min(Math.max(0, Math.floor(t)), f.length - 2);
  const s = Math.min(1, Math.max(0, t - i));
  return {
    y: f[i].y + (f[i + 1].y - f[i].y) * s,
    z: f[i].z + (f[i + 1].z - f[i].z) * s,
  };
}

// The back's proportions, its width over its height: the seat's 30 × 40
// mm and two cutaways 24 × 40 mm, the wall's 4 mm and 20 mm out from it.
export const keyholeBackAspect = (30 + 24 + 24) / 40;

// The back, drawn in place of the front as it hangs seen from behind: up
// the wall is up, and the wall's right is to the left. First the seat's
// neighborhood, its fit sample's window (30 × 40 mm, or grown to hold a
// longer chamber), then the whole back in its corner with that window
// marked, or the region of a detail being printed (#761), then the
// cutaway up the wall by two planes:
// through the throat's middle, where the shank travels, and through the
// lip beside it, where the lip lies under the head. In the cutaway the
// wall is at the left with the fastener in it; the relief's sections are
// pressed over the head at the entry, lowered, then pulled. A stage that
// fails stops the motion where its geometry stops it, and the fastener
// turns to the diagnostic ink, as does a chamber too near the edge. The
// fastener is cut by each plane; where the plane misses a part, its
// outline is dashed.
export function KeyholeBack({
  report,
  which = 0,
  mount,
  radius,
  wall: rimWall,
  motion,
  stale,
  dark,
  scheme,
  region,
}: {
  report: KeyholeReport;
  // The seat drawn close and cut away: a pair's left (0) or right (1).
  which?: number;
  // A detail's region, marked on the whole back in the window's place.
  region?: DetailRegion;
  mount: Mount;
  radius: number;
  // The wall the rim check needs beside the chamber, mm.
  wall: number;
  motion: KeyholeMotion;
  stale: boolean;
  dark: boolean;
  scheme: ColorScheme;
}) {
  const p = plotPalette(dark, scheme);
  const floor = mix(p.line, p.bg, 0.25);
  const shown = report.seats[Math.min(which, report.seats.length - 1)];
  // The wall's frame about the seat shown.
  const toWall = wallFrame({ seat: shown.seat, up: report.up });
  // From behind: the wall's right mirrored, up the wall up.
  const behind = (xy: number[]) => {
    const out: number[] = [];
    for (let i = 0; i < xy.length; i += 2) {
      const [right, up] = toWall(xy[i], xy[i + 1]);
      out.push(-right, -up);
    }
    return out;
  };
  const travel = mount.travel;
  // The view's middle, halfway down the slide, and its size: the seat's
  // sample's.
  const cy = travel / 2;
  const [W, Hv] = shown.sample?.size ?? [30, 40];
  const [pr, pu] = toWall(0, 0);
  const plaque = { x: -pr, y: -pu };
  const seat = report.seats.map((st, i) => {
    const tight = st.rim < rimWall;
    return (
      <g key={i}>
        <path d={ring(behind(st.chamber))} fill={mix(floor, p.bg, 0.5)} />
        <path d={ring(behind(st.opening))} fill={p.bg} />
        <path
          d={ring(behind(st.chamber))}
          fill="none"
          stroke={tight ? p.probeTangent : p.base}
          strokeWidth={tight ? "0.4" : "0.25"}
          strokeDasharray="0.8 0.6"
        />
      </g>
    );
  });
  // The wall: a neutral gray apart from the relief's ink in either theme.
  const wall = mix(p.text, p.bg, 0.45);
  const f = mount.fastener;
  const L = report.standoff,
    H = f.headHeight;
  // The fastener's axis about the seat when it hangs: the shank's rest at
  // the throat's end.
  const rest = report.frames[0].y - travel;
  const pos = at(report, motion.t);
  const bad =
    report.stages.some((s) => !s.ok) && motion.t >= motion.last - 1e-6;
  const ink = bad ? p.probeTangent : p.derived;
  const panels = shown.cutaway.map((plane, n) => {
    // (along, z) pairs drawn as (z, −along): out from the wall to the
    // right, up the wall up.
    let path = "";
    for (const l of plane.loops)
      path += ring(l.flatMap((v, i) => (i % 2 ? [] : [l[i + 1], -v])));
    const off = Math.abs(plane.offset);
    const part = (x0: number, w: number, diameter: number) => {
      const c =
        diameter / 2 > off ? Math.sqrt((diameter / 2) ** 2 - off ** 2) : 0;
      return c > 0 ? (
        <rect x={x0} y={-c} width={w} height={2 * c} fill={ink} />
      ) : (
        <rect
          x={x0}
          y={-diameter / 2}
          width={w}
          height={diameter}
          fill="none"
          stroke={ink}
          strokeWidth="0.2"
          strokeDasharray="0.6 0.5"
        />
      );
    };
    return (
      <svg
        key={n}
        viewBox="-4 -20 24 40"
        role="img"
        aria-label={
          n === 0
            ? "Cutaway through the throat's middle"
            : "Cutaway through the lip beside the throat"
        }
      >
        <rect x="-4" y="-20" width="4" height="40" fill={wall} />
        <g transform={`translate(${pos.z} ${rest - pos.y})`}>
          <path d={path} fill={floor} fillRule="evenodd" />
        </g>
        {part(-4, 4 + L, f.shank)}
        {part(L, H, f.head)}
      </svg>
    );
  });
  // The fastener seen through the back: the head's outline over the
  // shank, where the wall holds it.
  const fy = -(rest - pos.y);
  return (
    <div className="keyhole-back" data-stale={stale || undefined}>
      <div className="keyhole-rear">
        <svg
          viewBox={`${-W / 2} ${cy - Hv / 2} ${W} ${Hv}`}
          role="img"
          aria-label={`The seat seen from behind, ${readout(W, 4)} by ${readout(Hv, 4)} millimeters`}
        >
          <rect x={-W / 2} y={cy - Hv / 2} width={W} height={Hv} fill={floor} />
          {seat}
          <circle cx={0} cy={fy} r={f.shank / 2} fill={ink} />
          <circle
            cx={0}
            cy={fy}
            r={f.head / 2}
            fill={bad ? ink : "none"}
            fillOpacity={bad ? 0.35 : undefined}
            stroke={ink}
            strokeWidth="0.3"
          />
        </svg>
        <svg
          className="keyhole-whole"
          viewBox={`${plaque.x - radius - 2} ${plaque.y - radius - 2} ${2 * radius + 4} ${2 * radius + 4}`}
          role="img"
          aria-label="The plaque's back, seen from behind"
        >
          <circle
            cx={plaque.x}
            cy={plaque.y}
            r={radius}
            fill={floor}
            stroke={p.bg}
            strokeWidth={radius / 40}
          />
          {seat}
          {report.bonded ? (
            report.bonded.parts.map((pt) => (
              <path
                key={pt.name}
                data-part={pt.name}
                d={ring(behind(pt.outline))}
                fill="none"
                stroke={
                  pt.contact < pt.area * (1 - 1e-6) ? p.probeTangent : p.derived
                }
                strokeWidth={radius / 80}
              />
            ))
          ) : region ? (
            <polygon
              data-detail-region
              points={behind(regionCorners(region).flat()).join(" ")}
              fill="none"
              stroke={p.derived}
              strokeWidth={radius / 80}
            />
          ) : (
            <rect
              x={-W / 2}
              y={cy - Hv / 2}
              width={W}
              height={Hv}
              fill="none"
              stroke={p.derived}
              strokeWidth={radius / 80}
            />
          )}
        </svg>
      </div>
      {panels}
    </div>
  );
}
