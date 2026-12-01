import { useEffect, useRef, useState } from "react";
import {
  CheckSetting,
  Field,
  FieldErrorContext,
  type FieldErrorTarget,
} from "../Field";
import { ScalarInput } from "../ScalarInput";
import { tiered } from "../help";
import { distinctReadouts } from "../number-format";
import { EngineClient } from "../engine-client";
import {
  SpatialFamily,
  emptySpatialFamily,
  spatialFamilyBudget,
  spatialFamilyDefaults,
  spatialFamilyOffered,
  spatialFamilyTargets,
  type SpatialFamilySettings,
  type SpatialFamilyState,
} from "./family";
import type { RefinementView, SpatialConfig } from "./types";
import { useEngravingExit } from "../engraving-entry";
import { noFamilyTarget } from "../planar-family";

export function useSpatialFamily(
  config: SpatialConfig,
  f: SpatialFamilySettings | undefined,
  active: boolean,
  blocked: boolean,
  view: RefinementView | null,
) {
  const enabled = !!f?.enabled && active;
  const key = JSON.stringify([
    config,
    f?.target,
    f?.from,
    f?.to,
    f?.count,
    enabled,
    blocked,
    view,
  ]);
  const [delivered, setDelivered] = useState({
    key: "",
    state: emptySpatialFamily(),
  });
  const scheduler = useRef<SpatialFamily | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const engine = new EngineClient();
    scheduler.current = new SpatialFamily(engine, () => {});
    return () => {
      scheduler.current?.cancel();
      engine.dispose();
      scheduler.current = null;
    };
  }, [enabled]);
  useEffect(() => {
    const job = scheduler.current;
    if (!job || !f) return;
    job.setChanged((state) => setDelivered({ key, state }));
    if (blocked) job.cancel();
    else job.generate(config, f, view ?? undefined);
    return () => job.cancel();
  }, [key]);
  return !enabled
    ? emptySpatialFamily()
    : delivered.key === key
      ? delivered.state
      : { ...emptySpatialFamily(), pending: true };
}
export function SpatialFamilyPanel({
  config,
  value,
  state,
  pending,
  fieldError,
  onChange,
}: {
  config: SpatialConfig;
  value?: SpatialFamilySettings;
  state: SpatialFamilyState;
  pending: boolean;
  fieldError: FieldErrorTarget;
  onChange: (
    change: (previous?: SpatialFamilySettings) => SpatialFamilySettings,
  ) => void;
}) {
  const exit = useEngravingExit();
  // A study that admits no target is offered no engraving; one left on keeps
  // its switch and the reason, without settings that cannot apply.
  if (!spatialFamilyOffered(config, value)) return null;
  const f = value ?? spatialFamilyDefaults(config),
    targets = spatialFamilyTargets(config),
    unavailable = !targets.length;
  const change = (patch: Partial<SpatialFamilySettings>) =>
    onChange((previous) => ({
      ...(previous ?? spatialFamilyDefaults(config)),
      ...patch,
    }));
  const budget = spatialFamilyBudget(config, f);
  const labels = distinctReadouts(state.members.map((m) => m.value));
  const target =
    fieldError.message || !budget.field || unavailable
      ? fieldError
      : {
          ...fieldError,
          id: undefined,
          label: budget.field,
          message: budget.error!,
        };
  // The scheduler repeats a budget refusal: a setting's goes under that
  // setting alone, as in 2D, and only the aggregate limit or a member's
  // failure is shown here.
  const general = budget.error
    ? budget.field
      ? undefined
      : budget.error
    : state.error;
  return (
    <FieldErrorContext.Provider value={target}>
      <section
        className="family-panel"
        aria-label="Spatial finite engraving settings"
        ref={exit.ref}
        onPointerDownCapture={exit.onPointerDownCapture}
        onKeyDownCapture={exit.onKeyDownCapture}
      >
        <div className="section-label">FINITE ENGRAVING</div>
        <CheckSetting
          topic="finite engraving"
          label="Finite engraving"
          checked={f.enabled}
          onChange={(enabled) => {
            if (unavailable && !enabled) exit.leaving();
            change({ enabled });
          }}
          help={tiered(
            "Overlay space curves or surface grids from one changing shape parameter.",
            "Supports analytic patch shapes, torus radii or expression a. Curves admit no construction, tangent-foot, orthotomic or base inversion. Shadows, native geodesic fans and edge/ridge tracing are excluded. Only the selected visible member supplies sheets and guides. Disable to restore the source study; reveal members, move a band or play a phrase in Animation.",
          )}
        />
        {f.enabled && unavailable && (
          <p className="field-error" role="alert">
            {noFamilyTarget}
          </p>
        )}
        {f.enabled && !unavailable && (
          <>
            <Field
              label="Family parameter"
              help="Only shape parameters used by an admitted curve or patch are offered."
            >
              <select
                value={f.target}
                disabled={pending}
                onChange={(e) =>
                  onChange(() => ({
                    ...spatialFamilyDefaults(
                      config,
                      e.target.value as SpatialFamilySettings["target"],
                    ),
                    enabled: true,
                  }))
                }
              >
                {!targets.some((t) => t.target === f.target) && (
                  <option value={f.target}>Unsupported parameter</option>
                )}
                {targets.map((t) => (
                  <option key={t.target} value={t.target}>
                    {t.label}
                  </option>
                ))}
              </select>
            </Field>
            <div className="pair" key={f.target}>
              <Field
                label="Family from"
                help="Both endpoints are members; descending and equal endpoints are allowed."
              >
                <ScalarInput
                  name="Family from"
                  value={f.from}
                  onChange={(from) => change({ from })}
                />
              </Field>
              <Field label="Family to">
                <ScalarInput
                  name="Family to"
                  value={f.to}
                  onChange={(to) => change({ to })}
                />
              </Field>
            </div>
            <Field
              label="Family members"
              help="2–32 whole members within work limits; refinement reserves additional geometry."
            >
              <input
                type="number"
                min="2"
                max="32"
                step="1"
                value={Number.isNaN(f.count) ? "" : f.count}
                onChange={(e) => {
                  const count = e.target.valueAsNumber;
                  onChange((previous) => {
                    const old = previous ?? f;
                    return {
                      ...old,
                      count,
                      ...(Number.isFinite(count) && count >= 2
                        ? {
                            selected: Math.min(old.selected, count - 1),
                            width: Math.min(old.width, count),
                          }
                        : {}),
                    };
                  });
                }}
              />
            </Field>
            <Field
              label="Family presentation"
              help="Inspect one member or show all linework with the selected member's sheets and guides."
            >
              <select
                value={f.presentation}
                onChange={(e) =>
                  change({
                    presentation: e.target
                      .value as SpatialFamilySettings["presentation"],
                  })
                }
              >
                <option value="family">Complete family</option>
                <option value="selected">Selected member · construction</option>
              </select>
            </Field>
            <Field label="Selected member">
              <select
                value={f.selected}
                onChange={(e) => change({ selected: Number(e.target.value) })}
              >
                {state.members.map((m, i) => (
                  <option key={m.id} value={m.id}>
                    {m.id + 1} · {labels[i]}
                    {m.error ? " · unavailable" : !m.frame ? " · pending" : ""}
                  </option>
                ))}
              </select>
            </Field>
            <p className="note" role="status">
              {state.pending
                ? "Calculating family…"
                : `${state.members.filter((m) => m.frame).length} of ${state.members.length} members available.`}
            </p>
            {general && (
              <p className="field-error" role="alert">
                {general}
              </p>
            )}
            <details>
              <summary>Members and limits</summary>
              <p className="note">
                A finite line overlay, with no surface between members. The
                selected member alone supplies enabled sheets and guides, while
                visible during motion. At most 500,000 reserved path points,
                four million retained numbers and 80 million weighted work
                units, including hidden geometry. Surface families also reserve
                at most 100,000 grid nodes and 500,000 triangles across all
                members. One calculation runs at a time. The probe and
                source-study excursions wait until engraving is disabled.
              </p>
              <ol>
                {state.members.map((m, i) => (
                  <li key={m.id}>
                    {labels[i]}:{" "}
                    {m.error ?? (m.frame ? "Available" : "Pending")}
                  </li>
                ))}
              </ol>
            </details>
          </>
        )}
      </section>
    </FieldErrorContext.Provider>
  );
}
