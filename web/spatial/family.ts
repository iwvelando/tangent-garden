import { surfaceShape, surfaceFamilyRange } from "./surface";
import { roundedGenerated } from "../atlas";
import { refineBudget } from "../refinement";
import { conform, LinkError, type SchemaOf } from "../study-link";
import type { SpatialConfig } from "./types";
import { EngineError, type EngineClient } from "../engine-client";
import {
  memberDeadline,
  noProgress,
  type EngravingProgress,
} from "../engraving-progress";
import { familyValues, noFamilyTarget } from "../planar-family";
import { sharedBounds } from "./atlas-paint";
import type { Frame, SpatialResult, RefinementView } from "./types";
import { familyMotionMembers, familyProgressAt } from "../family-motion";
import type { Pace, Repeat } from "../timing";
import type { Bounds3 } from "./types";
import type { CameraPath } from "./path";
import type { AnimationView } from "./animation";
import type { View } from "./renderer";
import { spatialEngravingLink, type SpatialEngravingPhrase } from "./engraving";
export type SpatialFamilySettings = {
  enabled: boolean;
  target: "radius" | "tube" | "a" | "surfaceA" | "surfaceB" | "surfaceC";
  from: number;
  to: number;
  count: number;
  selected: number;
  presentation: "family" | "selected";
  // "path" flies the animation's key views over the still, its
  // presentation unchanged (camera-composition.ts).
  motion: "reveal" | "window" | "phrase" | "path";
  width: number;
  // "path" flies the animation's key views beside a reveal or a band
  // (camera-composition.ts). Absent, the family holds the final view, or
  // the current one when the animation camera holds it, whatever else that
  // camera names: links made before it never flew a family.
  camera?: "path";
  // The phases a phrase plays, present once one has been chosen or linked
  // (engraving.ts). Another motion leaves it as it is.
  phrase?: SpatialEngravingPhrase;
};
const surfaceFields = { surfaceA: "a", surfaceB: "b", surfaceC: "c" } as const;
function surfaceField(target: SpatialFamilySettings["target"]) {
  return target in surfaceFields
    ? surfaceFields[target as keyof typeof surfaceFields]
    : undefined;
}
export function familyValue(
  c: SpatialConfig,
  target: SpatialFamilySettings["target"],
): number {
  const field = surfaceField(target);
  return field
    ? c.surface[field]
    : target === "a"
      ? c.curve.a
      : c[target as "radius" | "tube"];
}
export function spatialFamilyTargets(c: SpatialConfig) {
  if (c.shadow) return [];
  if (c.format === "surface") {
    if (c.surface.geodesics || c.surface.edges || c.surface.ridges) return [];
    return surfaceShape[c.surface.kind].map(({ key, label }) => ({
      target: ({ a: "surfaceA", b: "surfaceB", c: "surfaceC" } as const)[key],
      label,
    }));
  }
  if (
    !["none", "tangent-foot", "orthotomic", "inversion"].includes(
      c.construction,
    ) ||
    (c.construction === "inversion" && c.inversion.input !== "base")
  )
    return [];
  if (c.format === "torus")
    return [
      { target: "radius" as const, label: "Torus radius" },
      { target: "tube" as const, label: "Tube radius" },
    ];
  if (
    c.format === "parametric" &&
    [c.curve.x, c.curve.y, c.curve.z].some((e) => /\ba\b/.test(e))
  )
    return [{ target: "a" as const, label: "Shape a" }];
  return [];
}
// Whether the notebook offers the engraving: only to a study that admits a
// target, or to one already engraving, so it keeps its way back.
export const spatialFamilyOffered = (
  c: SpatialConfig,
  f?: Pick<SpatialFamilySettings, "enabled">,
) => !!f?.enabled || spatialFamilyTargets(c).length > 0;
export function spatialFamilyDefaults(
  c: SpatialConfig,
  target = spatialFamilyTargets(c)[0]?.target ?? "tube",
): SpatialFamilySettings {
  const value = familyValue(c, target);
  const field = surfaceField(target);
  const half =
    target === "a" ? Math.max(1, Math.abs(value) * 0.25) : value * 0.5;
  let from = roundedGenerated(value - half, Math.abs(value) + half);
  let to = roundedGenerated(value + half, Math.abs(value) + half);
  if (field) {
    [from, to] = surfaceFamilyRange(c.surface, field);
  } else if (target === "radius") {
    from = Math.max(0.1, from);
    if (from <= c.tube) {
      const middle = roundedGenerated(c.tube / 2 + c.radius / 2, c.radius);
      from = middle > c.tube ? middle : c.radius;
    }
    to = Math.min(20, to);
  } else if (target === "tube") {
    from = Math.max(0.01, from);
    if (to >= c.radius) {
      const middle = roundedGenerated(c.tube / 2 + c.radius / 2, c.radius);
      to = middle < c.radius ? middle : c.tube;
    }
  }
  const defaults: SpatialFamilySettings = {
    enabled: false,
    target,
    from,
    to,
    count: 16,
    selected: 0,
    presentation: "family",
    motion: "reveal",
    width: 3,
  };
  while (
    defaults.count > 2 &&
    spatialFamilyBudget(c, defaults).error?.includes("limit")
  )
    defaults.count--;
  defaults.width = Math.min(defaults.width, defaults.count);
  return defaults;
}
// A family's admission before any member computes: its settings, and the
// geometry its members are estimated to carry. Work is not limited again:
// each member's is its own study's, one is calculated at a time, and a long
// family shows its progress and can be stopped.
export function spatialFamilyBudget(
  c: SpatialConfig,
  f: SpatialFamilySettings,
) {
  const surface = c.format === "surface";
  // Reserve four full sheets even when layers are hidden or a kind has fewer.
  // Flags count as entries too; normals/representative lines are not free.
  const nodes = surface
    ? f.count * (c.surface.uSamples + 1) * (c.surface.vSamples + 1)
    : 0;
  const triangles = surface
    ? f.count * 4 * 2 * c.surface.uSamples * c.surface.vSamples
    : 0;
  const paths = c.construction === "none" ? 1 : 2;
  // The numbers members carry, calibrated against every preset's members as
  // they open, and refined and framed for curves (tests/admission.spec.ts):
  // at most 23.3 per surface node, over every sheet a kind draws, and for a
  // curve eight per sample on each path, forty per line, and four per
  // refined point (its position and parameter). A preset inserts at most
  // 7.3 times its samples and keeps 3.6 times them beyond its samples' box,
  // so refinement reserves eight and four times the samples, within Go's
  // ceiling. Retaining a member that carries more is still refused
  // (SpatialFamily).
  const inserted = Math.min(refineBudget, 8 * c.samples);
  const reach = Math.min(refineBudget, 4 * c.samples);
  const numbers = surface
    ? nodes * 25 + f.count * (c.surface.curves ** 2 * 8 + 128)
    : f.count *
      (paths * (c.samples + 1) * 8 +
        c.lines * 40 +
        64 +
        (c.adaptive
          ? paths * 4 * (c.samples + 1 + inserted) +
            (c.adaptiveFrame ? paths * 4 * reach : 0)
          : 0));
  const targets = spatialFamilyTargets(c);
  const [field, error] =
    !Number.isInteger(f.count) || f.count < 2 || f.count > 32
      ? [
          "Family members",
          "Family members must be a whole number from 2 to 32.",
        ]
      : !Number.isFinite(f.from)
        ? ["Family from", "Family from must be a finite constant."]
        : !Number.isFinite(f.to)
          ? ["Family to", "Family to must be a finite constant."]
          : !Number.isInteger(f.selected) ||
              f.selected < 0 ||
              f.selected >= f.count
            ? [
                "Family members",
                "Family members must include the selected member.",
              ]
            : !Number.isInteger(f.width) || f.width < 1 || f.width > f.count
              ? [
                  "Band width",
                  "Band width must be a whole number within the family.",
                ]
              : !targets.some((t) => t.target === f.target)
                ? [
                    "Family parameter",
                    targets.length
                      ? "This study does not support the selected family parameter. Disable engraving to return to your source study."
                      : noFamilyTarget,
                  ]
                : !Number.isFinite(numbers) ||
                    nodes > 100000 ||
                    triangles > 500000 ||
                    numbers > 4000000
                  ? [
                      undefined,
                      "This family exceeds the geometry limit. Reduce members, samples, grid cells, lines or refinement.",
                    ]
                  : [undefined, undefined];
  return { numbers, nodes, triangles, field, error };
}
const schema: SchemaOf<Omit<SpatialFamilySettings, "phrase">> = {
  fields: {
    enabled: "boolean",
    target: {
      options: {
        radius: true,
        tube: true,
        a: true,
        surfaceA: true,
        surfaceB: true,
        surfaceC: true,
      },
    },
    from: "number",
    to: "number",
    count: "number",
    selected: "number",
    presentation: { options: { family: true, selected: true } },
    motion: {
      options: { reveal: true, window: true, phrase: true, path: true },
    },
    width: "number",
    camera: { optional: { options: { path: true } } },
  },
};
export function spatialFamilyLink(
  raw: unknown,
  c: SpatialConfig,
): SpatialFamilySettings | undefined {
  if (raw === undefined) return undefined;
  // A phrase is conformed against the member count, after the rest.
  const record =
    typeof raw === "object" && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : undefined;
  const { phrase: rawPhrase, ...rest } = record ?? {};
  const { phrase: _, ...defaults } = spatialFamilyDefaults(c);
  const f: SpatialFamilySettings = conform(
    record ? rest : raw,
    schema,
    defaults,
    "family",
  );
  // Disabled settings still need bounded indices and counts. Applicability and
  // work are evaluated when enabled, so a source edit can remain shareable.
  const check = spatialFamilyBudget(c, f);
  if (
    check.error &&
    (f.enabled ||
      (check.field !== undefined && check.field !== "Family parameter"))
  )
    throw new LinkError("family", check.error);
  // A phrase's views are its camera (camera-composition.ts).
  if (f.motion === "phrase" && f.camera === "path")
    throw new LinkError(
      "family.camera",
      "family.camera cannot fly key views while a phrase plays: its views are its camera.",
    );
  if (rawPhrase !== undefined)
    f.phrase = spatialEngravingLink(rawPhrase, f.count, "family.phrase");
  if (f.motion === "phrase" && !f.phrase)
    throw new LinkError(
      "family.phrase",
      "family.phrase is needed to play a phrase.",
    );
  return f;
}

export type SpatialFamilyMember = {
  id: number;
  value: number;
  frame?: Frame;
  error?: string;
};
export type SpatialFamilyState = {
  members: SpatialFamilyMember[];
  pending: boolean;
  queued: number;
  retained: number;
  progress: EngravingProgress;
  error?: string;
};
export const emptySpatialFamily = (): SpatialFamilyState => ({
  members: [],
  pending: false,
  queued: 0,
  retained: 0,
  progress: noProgress,
});
export type SpatialEngraving = {
  settings: SpatialFamilySettings;
  members: readonly SpatialFamilyMember[];
  visible: number[];
};
// Typed arrays are counted without expanding them into object properties.
export function spatialFamilyNumbers(value: unknown): number {
  if (typeof value === "number") return 1;
  if (ArrayBuffer.isView(value))
    return value.byteLength / (value instanceof Float64Array ? 8 : 4);
  if (!value || typeof value !== "object") return 0;
  let n = 0;
  for (const v of Object.values(value)) n += spatialFamilyNumbers(v);
  return n;
}
type SpatialFamilyEngine = Pick<EngineClient, "computeSpatial"> &
  Partial<Pick<EngineClient, "dispose">>;
export class SpatialFamily {
  state = emptySpatialFamily();
  private epoch = 0;
  private working = false;
  private config: SpatialConfig | null = null;
  private remaining: number[] = [];
  private view?: RefinementView;
  private target: SpatialFamilySettings["target"] = "tube";
  private failed?: string;
  // When the member being calculated was asked for, and the timer that drops
  // it once its family has been replaced (release).
  private started = 0;
  private releasing?: ReturnType<typeof setTimeout>;
  constructor(
    private engine: SpatialFamilyEngine,
    private changed: (s: SpatialFamilyState) => void,
    // A new engine, when a long member's is dropped (release).
    private renew?: () => SpatialFamilyEngine,
  ) {}
  setChanged(changed: (s: SpatialFamilyState) => void) {
    this.changed = changed;
  }
  private emit() {
    this.state = { ...this.state, queued: this.remaining.length };
    this.changed(this.state);
  }
  // Stops the member being calculated once it has taken a second, by
  // replacing its engine, so a new family never waits longer for an obsolete
  // one; a quick one is left to finish, its reply ignored.
  private release() {
    clearTimeout(this.releasing);
    if (!this.working || !this.renew) return;
    const left = this.started + 1000 - performance.now();
    if (left <= 0) this.drop(this.renew);
    else
      this.releasing = setTimeout(() => {
        if (!this.renew) return;
        this.drop(this.renew);
        this.pump();
      }, left);
  }
  private drop(renew: () => SpatialFamilyEngine) {
    const engine = this.engine;
    this.engine = renew();
    this.working = false;
    engine.dispose?.();
  }
  // Ends the scheduler and its engine.
  dispose() {
    this.renew = undefined;
    this.cancel();
    this.engine.dispose?.();
  }
  cancel() {
    this.release();
    this.epoch++;
    this.config = null;
    this.remaining = [];
    this.state = emptySpatialFamily();
    this.emit();
  }
  generate(
    config: SpatialConfig,
    f: SpatialFamilySettings,
    view?: RefinementView,
  ) {
    this.cancel();
    const error = this.failed ?? spatialFamilyBudget(config, f).error;
    if (error) {
      this.state = { ...this.state, error };
      this.emit();
      return;
    }
    this.config = structuredClone(config);
    this.view = view && structuredClone(view);
    this.target = f.target;
    const current = familyValue(config, f.target);
    this.state = {
      ...emptySpatialFamily(),
      pending: true,
      members: familyValues(f, current).map((value, id) => ({ id, value })),
    };
    this.remaining = this.state.members.map((m) => m.id);
    this.emit();
    this.pump();
  }
  // A member's study: the source with the target at the member's value.
  private memberConfig(id: number) {
    const config = structuredClone(this.config!);
    const { value } = this.state.members[id];
    const field = surfaceField(this.target);
    if (field) config.surface[field] = value;
    else if (this.target === "a") config.curve.a = value;
    else config[this.target as "radius" | "tube"] = value;
    return config;
  }
  // The engine failing, rather than refusing: nothing more is sent to it.
  private fail(error: Error) {
    this.failed = `The family's numerical engine stopped: ${error.message} Disable and re-enable engraving to retry.`;
    this.remaining = [];
    this.config = null;
    this.state = { ...this.state, pending: false, error: this.failed };
    this.engine.dispose?.();
    this.emit();
  }
  private pump() {
    if (this.working || !this.config) return;
    const id = this.remaining.shift();
    if (id === undefined) {
      this.state = { ...this.state, pending: false };
      this.emit();
      return;
    }
    const member = this.state.members[id];
    // Equal settings identify exactly the same ordinary request, never merely
    // nearby curves. Slots remain separate for selection and timeline identity.
    const duplicate = this.state.members
      .slice(0, id)
      .find((m) => m.value === member.value && (m.frame || m.error));
    if (duplicate) {
      this.state = {
        ...this.state,
        members: this.state.members.map((m) =>
          m.id === id
            ? { ...m, frame: duplicate.frame, error: duplicate.error }
            : m,
        ),
      };
      this.emit();
      this.pump();
      return;
    }
    const config = this.memberConfig(id);
    const token = this.epoch,
      engine = this.engine;
    this.working = true;
    const started = (this.started = performance.now());
    this.emit();
    const refuse = (error: string) => {
      this.state = {
        ...this.state,
        members: this.state.members.map((m) =>
          m.id === id ? { ...m, error } : m,
        ),
      };
    };
    const took = () => {
      const { progress } = this.state;
      this.state = {
        ...this.state,
        progress: {
          ...progress,
          computed: progress.computed + 1,
          seconds: progress.seconds + (performance.now() - started) / 1000,
        },
      };
    };
    void engine
      .computeSpatial(config, {
        limit: memberDeadline,
        ...(this.view && { view: this.view }),
      })
      .then(
        (frame) => {
          if (token !== this.epoch) return;
          took();
          const path =
            config.construction === "none"
              ? frame.result.base
              : config.construction === "inversion"
                ? frame.result.inversion?.points
                : frame.result.projection?.points;
          const grid = frame.result.surface?.surface;
          const available =
            config.format === "surface"
              ? !!grid &&
                [...grid.alongU, ...grid.alongV].some((row) =>
                  row.some(Boolean),
                )
              : path?.some(
                  (p, i) =>
                    p &&
                    i > 0 &&
                    path[i - 1] &&
                    !(frame.result.inversion?.breaks ??
                      frame.result.projection?.breaks ??
                      frame.result.breaks)[i],
                );
          if (!available) {
            refuse(
              config.format === "surface"
                ? "No finite parameter grid for this member."
                : "No finite curve for this member.",
            );
            return;
          }
          const entries = spatialFamilyNumbers(frame.result);
          if (this.state.retained + entries > 4000000) {
            refuse("Family retained geometry limit reached.");
            return;
          }
          this.state = {
            ...this.state,
            retained: this.state.retained + entries,
            members: this.state.members.map((m) =>
              m.id === id ? { ...m, frame } : m,
            ),
          };
        },
        (error: Error) => {
          if (engine !== this.engine) return;
          if (!(error instanceof EngineError)) this.fail(error);
          else if (token === this.epoch) {
            took();
            refuse(error.message);
          }
        },
      )
      .finally(() => {
        if (engine !== this.engine) return;
        clearTimeout(this.releasing);
        this.working = false;
        if (token === this.epoch) this.emit();
        this.pump();
      });
  }
}
export function spatialFamilyVisible(
  f: SpatialFamilySettings,
  n: number,
  progress?: number,
) {
  if (f.presentation === "selected") return [f.selected];
  const slots = Array.from({ length: n }, (_, i) => i);
  // The planar engraving's slot timing, applied to slot indices. A phrase
  // gives its own slots (composeSpatialFamily's visible); a flight over the
  // still shows them all.
  return progress === undefined || f.motion === "phrase" || f.motion === "path"
    ? slots
    : familyMotionMembers(slots, { mode: f.motion, width: f.width, progress });
}
// visible, when given, is the slots a phrase shows at this frame.
export function composeSpatialFamily(
  config: SpatialConfig,
  settings: SpatialFamilySettings,
  members: readonly SpatialFamilyMember[],
  progress?: number,
  shown?: number[],
): Frame {
  const bounds = sharedBounds(
    members.flatMap((m) => (m.frame ? [m.frame.result.bounds] : [])),
  ) ?? { center: { x: 0, y: 0, z: 0 }, radius: 1 };
  const visible =
    shown ?? spatialFamilyVisible(settings, members.length, progress);
  const result: SpatialResult = {
    base: [],
    minus: [],
    plus: [],
    breaks: [],
    mesh: {
      vertices: new Float64Array(),
      triangles: new Int32Array(),
      sampleIndex: new Int32Array(),
    },
    rulings: [],
    bounds,
    radius: bounds.radius,
    omitted: 0,
    invalid: 0,
    engraving: { settings, members, visible },
    ...(!visible.some((id) => members[id]?.frame) && {
      unavailable:
        "No available member is visible. Select an available member or another timeline position.",
    }),
  };
  return { config, result };
}
export function spatialFamilyRecord(e: SpatialEngraving) {
  return {
    settings: e.settings,
    visible: e.visible,
    members: e.members.map((m) => ({
      id: m.id,
      value: m.value,
      ...(m.error ? { error: m.error } : { available: !!m.frame }),
    })),
    partial: e.members.some((m) => !m.frame),
  };
}

// One composed frame for each visible set of a session's frozen family:
// the renderer uploads a scene when its frame changes, so a flight over the
// still uploads once, and a reveal or a band only as its slots change.
// Keyed by the session's own settings object; the frames go with it.
const composedFrames = new WeakMap<
  SpatialFamilySettings,
  {
    config: SpatialConfig;
    members: readonly SpatialFamilyMember[];
    frames: Map<string, Frame>;
  }
>();
function sessionFrame(
  config: SpatialConfig,
  settings: SpatialFamilySettings,
  members: readonly SpatialFamilyMember[],
  progress?: number,
): Frame {
  let held = composedFrames.get(settings);
  if (!held || held.config !== config || held.members !== members) {
    held = { config, members, frames: new Map() };
    composedFrames.set(settings, held);
  }
  const key =
    progress === undefined
      ? "still"
      : spatialFamilyVisible(settings, members.length, progress).join(",");
  let frame = held.frames.get(key);
  if (!frame) {
    frame = composeSpatialFamily(config, settings, members, progress);
    held.frames.set(key, frame);
  }
  return frame;
}
// flight, while key views are flown: the path when playback began, the
// family's shared bounds its views were taken about, whether a loop passes
// its seam smoothly, and how far each view's framed point stands from the
// plane (see framedDepths). The members and the camera stand at one
// progress (camera-composition.ts).
export function sampleSpatialFamily(
  config: SpatialConfig,
  settings: SpatialFamilySettings,
  members: readonly SpatialFamilyMember[],
  setup: { duration: number; repeat: Repeat; pace: Pace },
  view: View,
  time: number,
  length: number,
  camera: "hold" | "current",
  flight?: {
    path: CameraPath;
    around: Bounds3;
    cyclic: boolean;
    depths?: number[];
  },
): AnimationView {
  const progress = familyProgressAt(time, setup);
  return {
    frame: sessionFrame(config, settings, members, progress),
    final: sessionFrame(config, settings, members),
    camera,
    heldView: view,
    length,
    progress,
    time,
    mode: "reveal",
    complete: setup.repeat === "once" && time === 1,
    ...(flight && {
      path: flight.path,
      around: flight.around,
      cyclic: flight.cyclic,
      ...(flight.depths && { depths: flight.depths }),
    }),
  };
}
