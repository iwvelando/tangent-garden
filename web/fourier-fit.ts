import type { Box } from "./fit-view";
import type { EngineClient } from "./engine-client";
import {
  defaultAnimation,
  defaultLayers,
  presetStudy,
  type PlanarStudy,
} from "./planar-link";
import type { ConstructionTrack, Frame, Term, Vec } from "./types";
import { tiered } from "./help";
import { exampleLeafPoints } from "./example-leaf";

export const fitEntryHelp = tiered(
  "Draw any shape as one outline, then turn it into an editable study.",
  "Close an open outline explicitly, or use your current base curve. Compare 2–16 Fourier terms and watch their rotating circles trace the fit. Use the example leaf or a mouse, pen, or finger. Capture stops at 4,096 points. Cancel keeps your study; adoption replaces it, while weaving into lace or smoothing keeps it. Links preserve fitted terms, not the outline.",
);

export const fitSourceHelp = tiered(
  "Import a direct base curve without changing its model coordinates.",
  "Needs a parametric, polar, roulette, Lissajous or Fourier curve, with Construct on set to The curve itself. Open curves wait for Close outline. The outline permits 16,384 points and 131,072 evaluations, coordinates within ±100,000 and fitted radii up to 100,000. Gaps, jumps, lengths below 0.000001 and unresolved approximations are refused.",
);

export const fitParameterHelp = tiered(
  "The curve's own parameter keeps its terms; arc length evens out its pace.",
  "Own parameter: a Fourier, Lissajous or closed roulette curve keeps its exact terms when they turn a whole number of times, at most 1,000, with at most 15 moving; any other curve is sampled 4,096 times, frequencies within ±1,000. Arc length: 1,024 samples, frequencies within ±64. An edited outline is always fitted by arc length.",
);

export const fitTermsHelp = tiered(
  "Choose 2–16 terms, including the fixed translation.",
  "More terms recover finer detail. The first point fixes the phase origin; drawing direction is preserved. A drawing is sampled evenly along the closed outline, so drawing slowly does not add weight.",
);

export const fitCorrectionHelp = tiered(
  "Drag near a closed outline to move a point and its nearby arc, then refit.",
  "A tap selects without moving. Arrows move the point 1% of the frame span, [ and ] step 1% of the points; Shift is finer. Reach: 5%, 10% or 20% per direction. Keep 3–16,384 points (three distinct), length ≥0.000001, coordinates within ±100,000 and fitted radii ≤100,000. Undo retains the original and 32 edits, dropping oldest intermediate edits.",
);

export const fitErrorHelp = tiered(
  "How far the fit strays from what it fits, checked between its samples.",
  "Own parameter: the fit against the source at 16,381 parameters off its samples. Arc length: the distance from each curve to the other, both ways. Both are relative to the extent, the diagonal of what is fitted.",
);

export const fitOutlineViewHelp = tiered(
  "Each drawing has its own zoom and pan, kept through refits and undo.",
  "Pinch or scroll magnifies 1–32× about the pointer. Drag open space or use two fingers to pan; at the fit, a one-finger swipe moves the page. A second finger cancels a tentative edit. Plus, minus and Home work on a focused drawing; Fit resets. Match outline copies the outline's view.",
);

export const maxStrokePoints = 4096;
// engine.FourierFitMaxPoints: a closed or imported outline, and its edits.
export const maxOutlinePoints = 16384;
// Equal scale in the 1000 × 760 input rectangle; x right, y up.
export const strokeWindow = { width: 6, height: 4.56 };
// An authored single outline, available without a pointing device.
export const sampleLeaf: readonly Vec[] = exampleLeafPoints;
// How Use current curve fits a source (engine.ImportSource,
// engine.ImportArcLength). A drawing or an edited outline is always fitted
// by arc length.
export type FitParameter = "source" | "arc-length";
// The fit compared with what it fits, off its samples (engine.ImportFidelity).
export type FitCheck = {
  maxError: number;
  rmsError: number;
  extent: number;
  samples: number;
};
export type FourierFitResult = {
  terms: Term[];
  rms: number;
  maxResidual: number;
  sampleCount: number;
  length: number;
  parameter: FitParameter;
  // The source's own terms, rewritten on the fitted parameter.
  exact?: boolean;
  check: FitCheck;
  // The most terms Lace, Shortening and Follow its roots can take: every
  // frequency within ±64 (engine.LoopFrequencyLimit); 0 for none.
  withinLoopLimit: number;
  outline?: FourierOutline;
  editedPoints?: Vec[];
  closedPoints?: Vec[];
  previewBounds?: Box;
};
export const loopFrequencyLimit = 64;
export type FourierOutline = {
  points: Vec[];
  tolerance: number;
  evaluations: number;
  closureTolerance: number;
  // The source's ends are apart, and nothing has been fitted.
  open?: boolean;
  // An open source closed by Close outline, with a straight segment.
  joined?: boolean;
};

const fittedOffset = 0.15;

// Known before any attempt, so the button is simply unavailable and its help
// says why. The engine still refuses these on its own.
export function curveFitAvailable(study: PlanarStudy) {
  return (
    study.config.input === "curve" &&
    ["parametric", "polar", "roulette", "lissajous", "fourier"].includes(
      study.config.curve.format,
    )
  );
}

// The fixed offset suits the drawing window and anything larger. An imported
// curve can be far smaller, where its normals would dwarf it, so below 2.4
// across it keeps the proportion a curve of that size has, as a short value.
function outlineOffset(outline?: FourierOutline) {
  if (!outline) return fittedOffset;
  const xs = outline.points.map((p) => p.x),
    ys = outline.points.map((p) => p.y);
  const across = Math.hypot(
    Math.max(...xs) - Math.min(...xs),
    Math.max(...ys) - Math.min(...ys),
  );
  return Math.min(fittedOffset, Number((across / 16).toPrecision(2)));
}

// A complete ordinary study, independent of the source's controls, camera,
// family, probe and animation. A short normal offset is hidden on opening;
// the base and its rotating circles lead. Motion remains explicitly opt-in.
export function fittedStudy(
  terms: Term[],
  distance = fittedOffset,
): PlanarStudy {
  const study = presetStudy(0);
  study.config = {
    ...study.config,
    kind: "offset",
    distance,
    stack: { ...study.config.stack, enabled: false },
    circles: false,
    input: "curve",
    curve: {
      ...study.config.curve,
      format: "fourier",
      min: 0,
      max: 2 * Math.PI,
      terms: structuredClone(terms),
    },
    inversion: { center: { x: 0, y: 0 }, radius: 2 },
    samples: fittedSamples(terms),
    lines: 48,
    adaptive: true,
    adaptiveView: false,
  };
  study.bounds = { min: "0", max: "2*pi" };
  study.layers = { ...defaultLayers, derived: false };
  study.animation = { ...structuredClone(defaultAnimation), duration: 10 };
  delete study.family;
  return study;
}

// About 32 samples a turn of the fastest term, as Loops upon loops opens
// with, and never fewer than 1,025, within the engine's 32,768.
export function fittedSamples(terms: Term[]) {
  const top = Math.max(0, ...terms.map((t) => Math.abs(t.frequency)));
  return Math.min(32768, Math.max(1025, 32 * Math.ceil(top) + 1));
}

export type FourierCorrection = { index: number; target: Vec; reach: number };
export const maxOutlineEdits = 32;
export type OutlineEditing = {
  points: Vec[];
  original: Vec[];
  canUndo: boolean;
  canRedo: boolean;
  retained: number;
  changed: boolean;
};
export type FitState = {
  count: number;
  pending: boolean;
  fit?: FourierFitResult;
  frame?: Frame;
  error?: string;
  // Which action a refusal answers, so it can be shown beside that action.
  errorFrom?: "source" | "close" | "correction" | "terms";
  outline?: FourierOutline;
  editing?: OutlineEditing;
  fitEdited?: boolean;
  fitPoints?: Vec[];
  // How an imported closed source is fitted, while its unchanged original
  // can be fitted again; absent for a drawing or a source closed by a
  // segment, which are polygons fitted by arc length.
  parameter?: FitParameter;
};
// An engine without tracks plays the circles at representative samples.
type FitEngine = Pick<EngineClient, "fitFourier" | "compute" | "dispose"> &
  Partial<Pick<EngineClient, "track">>;

// Exactly one worker and one request at a time. Selection changes replace a
// single wanted count; the current worker caches only this stroke's fit. The
// stroke is resent until Go accepts it, since a refusal leaves no cached fit.
export class FourierFitSession {
  private generation = 0;
  private client: FitEngine | null = null;
  private stroke?: Vec[];
  private source?: Pick<PlanarStudy, "config" | "bounds">;
  private outline?: FourierOutline;
  private history: Vec[][] = [];
  private cursor = 0;
  private correction?: FourierCorrection;
  // The stroke still needs its closing segment divided by Go.
  private closing = false;
  private wanted = 8;
  private state: FitState = { count: 8, pending: false };
  private running = false;
  // The closed source an import came from: Undo or Restore to the
  // unchanged original imports it again, in the chosen parameter.
  private origin?: Pick<PlanarStudy, "config" | "bounds">;
  private parameter: FitParameter = "source";
  constructor(
    private factory: () => FitEngine,
    private publish: (state: FitState) => void,
  ) {}
  close(points: Vec[]) {
    this.cancel();
    this.client = this.factory();
    this.stroke = structuredClone(points);
    this.closing = true;
    this.state = { count: this.wanted, pending: true };
    this.publish(this.state);
    void this.run();
  }
  useCurve(study: PlanarStudy) {
    this.cancel();
    this.client = this.factory();
    this.source = structuredClone({
      config: study.config,
      bounds: study.bounds,
    });
    this.origin = structuredClone(this.source);
    this.state = {
      count: this.wanted,
      pending: true,
      parameter: this.parameter,
    };
    this.publish(this.state);
    void this.run();
  }
  // An open source's only way forward: its ends joined by a straight segment.
  closeSource() {
    if (!this.outline?.open) return;
    this.origin = undefined;
    this.outline = { ...this.outline, open: false, joined: true };
    this.closing = true;
    this.refit(this.outline.points);
  }
  private changed() {
    const points = this.history[this.cursor],
      original = this.history[0];
    return (
      !!points &&
      (points.length !== original.length ||
        points.some((p, i) => p.x !== original[i].x || p.y !== original[i].y))
    );
  }
  private editing(): OutlineEditing | undefined {
    if (!this.history.length) return;
    return {
      points: structuredClone(this.history[this.cursor]),
      original: structuredClone(this.history[0]),
      canUndo: this.cursor > 0 || !!this.correction,
      canRedo: this.cursor < this.history.length - 1,
      retained: this.history.length,
      changed: this.changed(),
    };
  }
  private remember(points: Vec[]) {
    this.history = this.history.slice(0, this.cursor + 1);
    this.history.push(structuredClone(points));
    // Pin the original; discard the oldest intermediate edit at the cap.
    if (this.history.length > maxOutlineEdits + 1) this.history.splice(1, 1);
    this.cursor = this.history.length - 1;
  }
  private refit(points: Vec[], correction?: FourierCorrection) {
    this.generation++;
    this.client?.dispose();
    this.client = this.factory();
    this.running = false;
    this.source = undefined;
    this.stroke = structuredClone(points);
    this.correction = correction && structuredClone(correction);
    // The unchanged original is the source's own import, in its chosen
    // parameter, never an arc-length fit of its outline.
    if (this.origin && !correction && !this.changed()) {
      this.source = structuredClone(this.origin);
      this.stroke = undefined;
    }
    this.state = {
      ...this.state,
      count: this.wanted,
      pending: true,
      error: undefined,
      errorFrom: undefined,
      outline: this.outline,
      editing: this.editing(),
      parameter: this.origin && this.parameter,
    };
    this.publish(this.state);
    void this.run();
  }
  // Fits the unchanged original source again in the other parameter.
  // Nothing else has one: a drawing, an edit and a joined source are
  // polygons, fitted by arc length.
  reparameterize(parameter: FitParameter) {
    if (parameter === this.parameter) return;
    this.parameter = parameter;
    if (!this.origin || this.changed()) return;
    if (this.history.length) {
      this.refit(this.history[this.cursor]);
      return;
    }
    // A source refused in one parameter may be admitted in the other.
    this.generation++;
    this.client?.dispose();
    this.client = this.factory();
    this.running = false;
    this.source = structuredClone(this.origin);
    this.state = {
      count: this.wanted,
      pending: true,
      parameter: this.parameter,
    };
    this.publish(this.state);
    void this.run();
  }
  correct(correction: FourierCorrection) {
    if (!this.history.length || this.state.pending) return;
    this.refit(this.history[this.cursor], correction);
  }
  undo() {
    if (!this.history.length) return;
    if (!this.correction && this.cursor > 0) this.cursor--;
    this.refit(this.history[this.cursor]);
  }
  redo() {
    if (this.cursor >= this.history.length - 1) return;
    this.refit(this.history[++this.cursor]);
  }
  restoreOriginal() {
    if (!this.history.length) return;
    this.remember(this.history[0]);
    this.refit(this.history[this.cursor]);
  }
  select(count: number) {
    if (!Number.isInteger(count) || count < 2 || count > 16) return;
    this.wanted = count;
    // Keep the last fitted drawing and its residuals together while the
    // replacement computes. candidate() still refuses pending adoption.
    this.state = {
      ...this.state,
      count,
      pending: !!this.client,
      error: undefined,
      errorFrom: undefined,
    };
    this.publish(this.state);
    if (this.client && !this.running) void this.run();
  }
  private async run() {
    const client = this.client,
      generation = this.generation;
    if (!client) return;
    this.running = true;
    try {
      while (generation === this.generation) {
        const count = this.wanted;
        try {
          const input = this.stroke;
          const correction = this.correction;
          const fit = await client.fitFourier(
            count,
            input,
            this.source,
            correction,
            this.closing,
            this.parameter,
          );
          if (generation !== this.generation) return;
          // Nothing to fit until an explicit close, which starts a new worker.
          if (fit.outline?.open) {
            this.outline = fit.outline;
            this.source = undefined;
            this.client?.dispose();
            this.client = null;
            this.state = {
              count: this.wanted,
              pending: false,
              outline: this.outline,
            };
            this.publish(this.state);
            return;
          }
          if (!this.history.length && (fit.outline?.points || input)) {
            this.history = [
              structuredClone(
                fit.closedPoints ?? fit.outline?.points ?? input!,
              ),
            ];
            this.cursor = 0;
          }
          if (correction && fit.editedPoints) this.remember(fit.editedPoints);
          this.correction = undefined;
          this.closing = false;
          this.stroke = undefined;
          this.source = undefined;
          this.outline ??= fit.outline;
          if (count !== this.wanted) continue;
          const study = fittedStudy(fit.terms, outlineOffset(this.outline));
          const frame = await client.compute(study.config, study.bounds);
          if (generation !== this.generation) return;
          if (count !== this.wanted) continue;
          this.state = {
            count,
            pending: false,
            fit,
            frame,
            outline: this.outline,
            editing: this.editing(),
            fitEdited: this.changed(),
            fitPoints: this.history.length
              ? structuredClone(this.history[this.cursor])
              : undefined,
            parameter: this.origin && this.parameter,
          };
          this.publish(this.state);
          return;
        } catch (error) {
          if (generation !== this.generation) return;
          if (count !== this.wanted) continue;
          this.state = {
            ...this.state,
            count,
            pending: false,
            error: (error as Error).message,
            errorFrom: this.source
              ? "source"
              : this.correction || (this.stroke && this.history.length)
                ? "correction"
                : this.stroke
                  ? "close"
                  : "terms",
            outline: this.outline,
            editing: this.editing(),
          };
          this.publish(this.state);
          return;
        }
      }
    } finally {
      if (generation === this.generation) this.running = false;
    }
  }
  // A completed frame's construction track, for its preview's reveal, asked
  // of the worker that holds the fit and refused once the worker is
  // replaced.
  async track(frame: Frame): Promise<ConstructionTrack | undefined> {
    return this.client?.track?.(frame.config);
  }
  // The completed fit's terms, for weaving into hyperbolic lace, under the
  // same conditions as adoption.
  candidateTerms(): Term[] | null {
    return !this.state.pending &&
      this.state.frame &&
      this.state.fit &&
      !this.state.error
      ? structuredClone(this.state.fit.terms)
      : null;
  }
  // The outline the completed fit was made from, for curves that smooth
  // themselves, under the same conditions.
  candidatePoints(): Vec[] | null {
    return this.candidateTerms() && this.state.fitPoints
      ? structuredClone(this.state.fitPoints)
      : null;
  }
  candidate(): PlanarStudy | null {
    return !this.state.pending &&
      this.state.frame &&
      this.state.fit &&
      !this.state.error
      ? fittedStudy(this.state.fit.terms, outlineOffset(this.outline))
      : null;
  }
  cancel() {
    this.generation++;
    this.client?.dispose();
    this.client = null;
    this.stroke = undefined;
    this.source = undefined;
    this.outline = undefined;
    this.history = [];
    this.cursor = 0;
    this.correction = undefined;
    this.closing = false;
    this.running = false;
    this.origin = undefined;
    this.state = { count: this.wanted, pending: false };
    this.publish(this.state);
  }
}
