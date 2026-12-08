import type { FamilyAnimation } from "./family-motion";
import {
  applyTracks,
  availableTargets,
  targetLabel,
  targetValue,
} from "./animation";
import { roundedGenerated } from "./atlas";
import { EngineError, type EngineClient } from "./engine-client";
import {
  memberDeadline,
  noProgress,
  predictsWait,
  type EngravingProgress,
} from "./engraving-progress";
import type { PlotCamera, PlanarStudy } from "./planar-link";
import { refineBudget } from "./refinement";
import {
  refinesBetweenSamples,
  usesPole,
  type Config,
  type Frame,
  type ViewRect,
} from "./types";

export type FamilyTarget =
  | "sourceTheta"
  | "sourceRadius"
  | "sourceX"
  | "sourceY"
  | "poleX"
  | "poleY"
  | "a"
  | "rollArm"
  | "rollPhase"
  | "rollRadius"
  | "rollFixed"
  | "lissajousA"
  | "lissajousB"
  | "lissajousPhase"
  | "contourLevel";
export type FamilySettings = {
  enabled: boolean;
  target: FamilyTarget;
  from: number;
  to: number;
  count: number;
  selected: number;
  presentation: "family" | "selected";
  allConstruction?: boolean;
  camera?: PlotCamera;
  animation?: FamilyAnimation;
};
const consumedA = (c: Config) => {
  const format = c.curve.format;
  const expressions =
    format === "parametric"
      ? [c.curve.x, c.curve.y]
      : format === "cartesian"
        ? [c.curve.y]
        : format === "polar"
          ? [c.curve.r]
          : [];
  if (c.kind === "envelope")
    expressions.push(
      ...(c.envelope.mode === "angle"
        ? [c.envelope.angle]
        : c.envelope.mode === "chord"
          ? [c.envelope.x, c.envelope.y]
          : [c.envelope.radius]),
    );
  if (c.kind === "rolling" && c.rolling.shape === "curve")
    expressions.push(c.rolling.curve.x, c.rolling.curve.y);
  return expressions.some((e) => /\ba\b/.test(e));
};
// One curated descriptor owns applicability and defaults; never change a
// study's definition to make a dormant source, pole or coefficient active.
const catalog: { target: FamilyTarget; supports: (c: Config) => boolean }[] = [
  ...(["sourceTheta", "sourceRadius", "sourceX", "sourceY"] as const).map(
    (target) => ({
      target,
      supports: (c: Config) => availableTargets(c).includes(target),
    }),
  ),
  ...(["poleX", "poleY"] as const).map((target) => ({
    target,
    supports: (c: Config) => usesPole(c.kind) || usesPole(c.input),
  })),
  { target: "a", supports: consumedA },
  ...(["rollArm", "rollPhase", "rollRadius", "rollFixed"] as const).map(
    (target) => ({
      target,
      supports: (c: Config) =>
        c.curve.format === "roulette" &&
        availableTargets(c).includes(target) &&
        (target !== "rollPhase" || c.curve.roulette.arm !== 0),
    }),
  ),
  ...(["lissajousA", "lissajousB", "lissajousPhase"] as const).map(
    (target) => ({
      target,
      supports: (c: Config) => {
        const l = c.curve.lissajous;
        return (
          c.curve.format === "lissajous" &&
          (target === "lissajousPhase"
            ? l.amplitudeX !== 0
            : target === "lissajousA"
              ? l.frequencyX !== 0 || Math.sin(l.phase) !== 0
              : l.frequencyY !== 0)
        );
      },
    }),
  ),
];
export function familyTargets(c: Config) {
  // Contours have no parametric construction. Never multiply their native
  // level stack, or expose dormant poles, sources or curve expressions.
  if (c.curve.format === "implicit")
    return c.curve.implicit.family.enabled
      ? []
      : [
          {
            target: "contourLevel" as const,
            label: targetLabel("contourLevel"),
          },
        ];
  if (
    ["attractor", "field", "pursuit"].includes(c.curve.format) ||
    (c.kind === "offset" && c.stack.enabled) ||
    (c.kind === "envelope" && c.envelope.mode === "circle")
  )
    return [];
  return catalog
    .filter((t) => t.supports(c))
    .map((t) => ({ ...t, label: targetLabel(t.target) }));
}
// The refusal for an engraving left on in a study that admits no target at
// all, as opposed to one target that this study does not use. Both notebooks
// show it in place of the engraving's settings.
export const noFamilyTarget =
  "Finite engraving is unavailable for this study: it uses no parameter an engraving can vary. Disable it to return to your source study.";
// Whether the notebook offers the engraving: only to a study that admits a
// target, or to one already engraving, so it keeps its way back.
export const familyOffered = (c: Config, f?: Pick<FamilySettings, "enabled">) =>
  !!f?.enabled || familyTargets(c).length > 0;
// Each contour member reserves Go's whole 131,072-point ceiling, so the
// 1,048,576-point family limit admits at most eight of them.
export const maxMembers = (c: Config) =>
  c.curve.format === "implicit" ? 8 : 32;
export function familyDefaults(
  c: Config,
  target = familyTargets(c)[0]?.target ?? "a",
): FamilySettings {
  const value = targetValue(c, target, 0.8);
  const half = Math.max(1, Math.abs(value) * 0.25);
  const count = c.curve.format === "implicit" ? 8 : 16;
  const positive = [
    "sourceRadius",
    "rollRadius",
    "rollFixed",
    "rollArm",
    "lissajousA",
    "lissajousB",
  ].includes(target);
  const floor =
    target === "rollRadius" || target === "rollFixed" ? value / 2 : 0;
  let from =
    target === "sourceTheta"
      ? value
      : positive
        ? Math.max(
            floor ||
              (target === "rollRadius" || target === "rollFixed" ? value : 0),
            roundedGenerated(value - half, half + Math.abs(value)),
          )
        : roundedGenerated(value - half, half + Math.abs(value));
  let to =
    target === "sourceTheta"
      ? value + (2 * Math.PI * (count - 1)) / count
      : roundedGenerated(value + half, half + Math.abs(value));
  // A target switch must start with valid generator geometry even beside
  // edited radii. Only generated endpoints are shortened/clamped here.
  const roulette = c.curve.roulette;
  if (roulette.roll === "inside" && target === "rollRadius") {
    const middle = roundedGenerated(
      value / 2 + roulette.fixedRadius / 2,
      roulette.fixedRadius,
    );
    to = Math.min(to, middle < roulette.fixedRadius ? middle : value);
  }
  if (roulette.roll === "inside" && target === "rollFixed") {
    const middle = roundedGenerated(value / 2 + roulette.radius / 2, value);
    from = Math.max(from, middle > roulette.radius ? middle : value);
  }
  if (
    ["rollRadius", "rollFixed", "rollArm", "lissajousA", "lissajousB"].includes(
      target,
    )
  )
    to = Math.min(100000, to);
  // Theta is periodic: stop one step short so the first lamp never repeats.
  return {
    enabled: false,
    target,
    from,
    to,
    count,
    selected: 0,
    presentation: "family",
  };
}
export function familyValues(
  f: Pick<FamilySettings, "from" | "to" | "count">,
  current: number,
) {
  if (f.from === f.to) return Array(f.count).fill(f.from) as number[];
  const reverse = f.from > f.to;
  const a = reverse ? f.to : f.from,
    b = reverse ? f.from : f.to;
  return Array.from({ length: f.count }, (_, index) => {
    const i = reverse ? f.count - 1 - index : index;
    if (i === 0) return a;
    if (i === f.count - 1) return b;
    const p = i / (f.count - 1);
    const value = (1 - p) * a + p * b;
    const scale = Math.max(Math.abs(f.from), Math.abs(f.to), Math.abs(current));
    return i * 2 === f.count - 1 &&
      Math.abs(value - current) <= Number.EPSILON * scale
      ? current
      : roundedGenerated(value, scale);
  });
}
// The numbers one member's result carries, calibrated against every
// preset's members as they open, refined and framed, with and without
// diagnostics (tests/admission.spec.ts): about two per sample on each drawn
// path, nine per construction line, three per refined point (its position
// and parameter), and eight per sample of diagnostics. A preset inserts at
// most 1.8 times its samples between them, so refinement reserves twice the
// samples, within Go's ceiling, on every path, and as many again for points
// a framed study keeps beyond its samples' box. Retaining a member that
// carries more is still refused (PlanarFamily).
export function memberNumbers(c: Config, diagnostics = false) {
  const paths = 2 + (c.input === "curve" ? 0 : 1);
  const refined = !!c.adaptive && refinesBetweenSamples(c.curve.format);
  const inserted = Math.min(refineBudget, 2 * c.samples);
  return (
    paths * c.samples * 3 +
    c.lines *
      (20 + (c.curve.format === "fourier" ? c.curve.terms.length * 8 : 0)) +
    (refined
      ? paths * 3 * (c.samples + inserted) +
        (c.adaptiveFrame ? paths * 3 * inserted : 0)
      : 0) +
    (diagnostics ? c.samples * 9 : 0)
  );
}
// The retained numbers a family may hold (PlanarFamily refuses a member past
// them).
export const familyNumbers = 4000000;
// A family's admission before any member computes: its settings, the numbers
// its members are estimated to carry, and for contours their reserved grid,
// points and work. A curve family's work is admitted by Go afterwards: the
// sum of its members' estimates (engine.Work) within
// engine.MaxFamilyWork (PlanarFamily.generate).
export function familyBudget(
  c: Config,
  f: FamilySettings,
  diagnostics = false,
) {
  let points = 0;
  let work: number | undefined;
  let numbers = f.count * memberNumbers(c, diagnostics);
  const implicit = c.curve.format === "implicit";
  const grid = implicit ? f.count * (c.curve.implicit.cells + 1) ** 2 : 0;
  if (implicit) {
    // Ordinary Go contours cap crossings at 65,536 and points at 131,072,
    // including their refinement. Reserve the entire per-request ceiling:
    // no quality reduction, reliance on authored F, or hidden sample budget.
    const crossings = Math.min(
      65536,
      2 * c.curve.implicit.cells * (c.curve.implicit.cells + 1),
    );
    points = f.count * 131072;
    // Weighted admission score for grid, edge roots, Newton projection and
    // normals, not a count of F evaluations or a latency guarantee.
    work = grid + f.count * (crossings * 128 + 131072 * 512 + c.lines * 4096);
    // Coordinates, per-component level/closure bookkeeping, discontinuity
    // coordinates, normals and the ordinary result's scalar metadata.
    numbers = points * 2.5 + f.count * (2 * crossings + c.lines * 16 + 64);
  }
  // An error about one setting names the field shown under that control; the
  // aggregate limit belongs to no single field.
  const targets = familyTargets(c);
  const [field, error] = !targets.some((t) => t.target === f.target)
    ? [
        "Family parameter",
        targets.length
          ? "This family target is not supported by the current study. Your source study is kept."
          : noFamilyTarget,
      ]
    : !Number.isInteger(f.count) || f.count < 2 || f.count > maxMembers(c)
      ? [
          "Family members",
          implicit
            ? "Family members must be a whole number from 2 to 8 for contours."
            : "Family members must be a whole number from 2 to 32.",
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
            : grid > 2000000 ||
                points > 1048576 ||
                numbers > familyNumbers ||
                (work ?? 0) > 800000000
              ? [
                  undefined,
                  implicit
                    ? "This contour family exceeds the work or geometry limit. Reduce members, grid cells or normals. Your source study is kept."
                    : "This family exceeds the geometry limit. Reduce members, samples, lines or refinement. Your source study is kept.",
                ]
              : [undefined, undefined];
  return { points, ...(implicit && { work }), numbers, grid, error, field };
}
export type FamilyMember = {
  id: number;
  value: number;
  frame?: Frame;
  error?: string;
};
export type FamilyState = {
  members: FamilyMember[];
  queued: number;
  pending: boolean;
  retained: number;
  progress: EngravingProgress;
  error?: string;
  failed?: string;
};
export const emptyFamily = (): FamilyState => ({
  members: [],
  queued: 0,
  pending: false,
  retained: 0,
  progress: noProgress,
});
export function numericEntries(value: unknown): number {
  if (typeof value === "number") return 1;
  if (!value || typeof value !== "object") return 0;
  return Object.values(value).reduce<number>(
    (n, v) => n + numericEntries(v),
    0,
  );
}
// Full-quality frames are retained exactly once. Selection never recomputes
// or duplicates geometry. One active computation and at most 31 unsent indices;
// a replacement waits at most a second for an obsolete one (release).
// The refusal of a family whose members' work, summed, exceeds a family's
// (engine.MaxFamilyWork).
export const familyWorkLimit =
  "This family exceeds the work limit. Reduce members or samples. Your source study is kept.";
type FamilyEngine = Pick<EngineClient, "compute" | "work"> &
  Partial<Pick<EngineClient, "dispose">>;
export class PlanarFamily {
  state = emptyFamily();
  private generation = 0;
  private working = false;
  // Whether Go has admitted the current family's work (generate).
  private admitted = false;
  // When the member being calculated was asked for, and the timer that drops
  // it once its family has been replaced (release).
  private started = 0;
  private releasing?: ReturnType<typeof setTimeout>;
  private source: PlanarStudy | null = null;
  private settings: FamilySettings | null = null;
  private view?: ViewRect;
  private remaining: number[] = [];
  private failed?: string;
  constructor(
    private engine: FamilyEngine,
    private changed: (state: FamilyState) => void,
    // A new engine, when a long member's is dropped (release).
    private renew?: () => FamilyEngine,
  ) {}
  setChanged(changed: (state: FamilyState) => void) {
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
        if (!this.source) return;
        // An estimate queued behind the member went with its engine.
        if (this.admitted) this.pump();
        else this.admit();
      }, left);
  }
  private drop(renew: () => FamilyEngine) {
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
    this.generation++;
    this.source = null;
    this.settings = null;
    this.remaining = [];
    this.state = {
      ...emptyFamily(),
      ...(this.failed && { error: this.failed, failed: this.failed }),
    };
    this.emit();
  }
  generate(study: PlanarStudy, settings: FamilySettings, view?: ViewRect) {
    this.cancel();
    const error =
      this.failed ??
      familyBudget(study.config, settings, study.probe.enabled).error;
    if (error) {
      this.state = { ...this.state, error };
      this.emit();
      return;
    }
    this.source = structuredClone(study);
    this.settings = structuredClone(settings);
    this.view = view && { ...view };
    this.state = {
      ...emptyFamily(),
      pending: true,
      members: familyValues(
        settings,
        targetValue(study.config, settings.target, study.length),
      ).map((value, id) => ({ id, value })),
    };
    this.remaining = this.state.members.map((m) => m.id);
    this.emit();
    this.admit();
  }
  // A member's study: the source with the target at the member's value.
  private memberConfig(index: number) {
    const study = this.source!;
    return applyTracks(
      study.config,
      [
        {
          target: this.settings!.target,
          from: this.state.members[index].value,
          to: this.state.members[index].value,
        },
      ],
      0,
      study.length,
    ).config;
  }
  // Before any member computes, Go estimates every member's work
  // (engine.Work); a family whose sum exceeds engine.MaxFamilyWork is
  // refused whole. A contour's work is its own reservation (familyBudget).
  // A member Go itself refuses reports so.
  private admit() {
    this.admitted = false;
    if (this.source!.config.curve.format === "implicit") {
      this.admitted = true;
      this.pump();
      return;
    }
    const generation = this.generation;
    const current = () => generation === this.generation;
    const { config, bounds } = this.source!;
    const engine = this.engine;
    void engine
      .work(
        this.state.members.map((_, i) => this.memberConfig(i)),
        bounds,
      )
      .then(
        ({ work, max, family }) => {
          if (!current()) return;
          if (work.reduce((a, b) => a + b, 0) > family) {
            this.remaining = [];
            this.source = null;
            this.state = {
              ...emptyFamily(),
              error: familyWorkLimit,
            };
            this.emit();
            return;
          }
          this.admitted = true;
          if (
            predictsWait(
              work,
              max,
              !!config.adaptive && refinesBetweenSamples(config.curve.format),
            )
          ) {
            this.state = {
              ...this.state,
              progress: { ...noProgress, long: true },
            };
            this.emit();
          }
          this.pump();
        },
        (error: Error) => {
          if (engine !== this.engine) return;
          if (!(error instanceof EngineError)) this.fail(error);
          else if (current()) {
            this.admitted = true;
            this.pump();
          }
        },
      );
  }
  // The engine failing, rather than refusing: nothing more is sent to it.
  private fail(error: Error) {
    this.failed = `The family’s numerical engine stopped: ${error.message} Disable and re-enable the family to retry.`;
    this.remaining = [];
    this.source = null;
    this.state = {
      ...this.state,
      pending: false,
      error: this.failed,
      failed: this.failed,
    };
    this.engine.dispose?.();
    this.emit();
  }
  private pump() {
    if (this.working || !this.source || !this.settings || !this.admitted)
      return;
    const index = this.remaining.shift();
    if (index === undefined) {
      this.state = { ...this.state, pending: false };
      this.emit();
      return;
    }
    const generation = this.generation;
    const study = this.source;
    const config = this.memberConfig(index);
    const engine = this.engine;
    this.working = true;
    const started = (this.started = performance.now());
    this.emit();
    const current = () => generation === this.generation;
    const refuse = (error: string) => {
      this.state = {
        ...this.state,
        members: this.state.members.map((m, i) =>
          i === index ? { ...m, error } : m,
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
      .compute(config, study.bounds, {
        limit: memberDeadline,
        diagnostics: study.probe.enabled,
        ...(this.view && { view: this.view }),
      })
      .then(
        (frame) => {
          if (!current()) return;
          took();
          const count = numericEntries(frame.result);
          if (this.state.retained + count > familyNumbers) {
            refuse("Family retained geometry limit reached.");
            return;
          }
          if (
            frame.result.contours
              ? !frame.result.contours.curve.contours.some(
                  (c) => c.points.length > 1,
                )
              : !frame.result.derived.some((p) => p)
          ) {
            refuse(
              frame.result.contours
                ? "No finite contour for this member."
                : "No finite derived curve for this member.",
            );
            return;
          }
          this.state = {
            ...this.state,
            retained: this.state.retained + count,
            members: this.state.members.map((m, i) =>
              i === index ? { ...m, frame: structuredClone(frame) } : m,
            ),
          };
        },
        (error: Error) => {
          if (engine !== this.engine) return;
          if (!(error instanceof EngineError)) this.fail(error);
          else if (current()) {
            took();
            refuse(error.message);
          }
        },
      )
      .finally(() => {
        if (engine !== this.engine) return;
        clearTimeout(this.releasing);
        this.working = false;
        if (current()) this.emit();
        this.pump();
      });
  }
}
