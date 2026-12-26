// The shape of the steps between landings (#948): the profile, the size of
// one that has a size, and, where Go refused it, the settings that fit the
// steps drawn.
import { Field } from "../Field";
import {
  chamferOf,
  chamferText,
  fittingRisers,
  riserHelp,
  riserNames,
  sized,
  type RiserProfile,
  type RiserSetting,
} from "./risers";

export function RiserControls({
  setting,
  layer,
  least,
  onChange,
}: {
  setting: RiserSetting;
  // An ordinary layer's height, in millimeters.
  layer: number;
  // How many layers the least step drawn rises, when the size asked for did
  // not fit it.
  least?: number;
  // Applied to the latest setting, never this render's.
  onChange: (change: (s: RiserSetting) => RiserSetting) => void;
}) {
  const chamfer = chamferOf(setting);
  return (
    <>
      <div className="pair">
        <Field label="Riser profile" help={riserHelp.profile}>
          <select
            value={setting.riser ?? "square"}
            onChange={(e) => {
              const to = e.currentTarget.value as RiserProfile | "square";
              // A size stays for the next profile that has one.
              onChange(({ riser: _, ...s }) =>
                to === "square"
                  ? s
                  : {
                      ...s,
                      riser: to,
                      ...(sized(to) && { chamfer: chamferOf(s) }),
                    },
              );
            }}
          >
            {(["square", "foot", "both", "slope"] as const).map((k) => (
              <option key={k} value={k}>
                {riserNames[k]}
              </option>
            ))}
          </select>
        </Field>
        {sized(setting.riser) && (
          <Field label="Chamfer (layers)" help={riserHelp.chamfer}>
            <input
              type="number"
              min={1}
              step={1}
              value={Number.isNaN(chamfer) ? "" : chamfer}
              onChange={(e) => {
                const chamfer = e.currentTarget.valueAsNumber;
                onChange((s) => ({ ...s, chamfer }));
              }}
            />
          </Field>
        )}
      </div>
      {least !== undefined && (
        <div className="riser-fits" role="group" aria-label="Risers that fit">
          {fittingRisers(setting, least).map((c) => (
            <button
              key={c.name}
              type="button"
              onClick={() => onChange(() => c.setting)}
            >
              {c.name}
            </button>
          ))}
        </div>
      )}
      {sized(setting.riser) && (
        <p className="note" data-testid="chamfer-size">
          {chamferText(chamfer, layer)}
        </p>
      )}
    </>
  );
}
