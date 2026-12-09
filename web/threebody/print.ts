// Make physical for three bodies (docs/mathematics.md#orbital-sculptures-and-space-time-braids):
// a history's bodies over an interval of physical time, sampled by Go
// (engine/threebody.HistoryPaths) and printed through the path solid as a
// polyline source. A spatial history prints its actual paths; a planar one
// rises along a time axis, z = λt, into a space-time braid. Types mirror
// Go's JSON; the points arrive as arrays.
import { tiered } from "../help";
import { readout } from "../number-format";
import { conform, type SchemaOf } from "../study-link";
import {
  defaultBase,
  defaultPathPhysical,
  pathPhysicalLink,
  separateSchema,
  type PathPhysical,
  type PathSeparate,
  type PathSource,
} from "../paths/model";
import { isLong } from "./long";
import type { ThreeBodyRequest, ThreeBodyTerminal } from "./model";
import type { SpatialRequest } from "./spatial";

// engine/threebody.Agreement: within `within` lengths of the independent
// reference until `until`, as the corpus observes in the WASM build.
export type Agreement = { within: number; until: number };

// The plan Go samples the paths by (engine/threebody.PathPlan): the
// interval, the time axis (0 in space), the tolerance as a fraction of the
// kept bodies' extent, and the bodies kept, numbered from 0.
export type PathPlan = {
  start: number;
  end: number;
  lift: number;
  tolerance: number;
  bodies?: number[];
};
export type HistoryPathsRequest = {
  request?: ThreeBodyRequest;
  spatial?: SpatialRequest;
  plan: PathPlan;
};
export type BodyPath = {
  body: number;
  kept: boolean;
  points: [number, number, number][];
  times: number[];
  // The largest distance of the dense solution's probes from the chords
  // through the samples and the points added between them, and the
  // declared error: of any evaluated state from the kept polyline.
  between: number;
  error: number;
};
export type HistoryPaths = {
  start: number;
  end: number;
  lift: number;
  final: boolean;
  terminal: ThreeBodyTerminal;
  samples: number;
  added: number;
  evaluations: number;
  stepError: number;
  extent: number;
  tolerance: number;
  bodies: BodyPath[];
};

// What a print of a history keeps: the interval in physical time and, for
// a planar history, the time axis in lengths per time unit.
export type HistoryPrint = { start: number; end: number; lift?: number };
// The workshop's settings for a history, as a study link saves them.
export type HistoryPhysical = PathPhysical & { history: HistoryPrint };

// What Make physical receives from a three-body study: the history's
// request, how and where it ended, the masses, what the study is called
// and the reference agreement of its unedited configuration.
export type HistoryEntry = {
  dimension: 2 | 3;
  request: ThreeBodyRequest | SpatialRequest;
  terminal: ThreeBodyTerminal;
  configuration: { name: string; title: string; source: string };
  edited: boolean;
  // Absent for an edited state or a case not compared with the reference.
  agreement?: Agreement[];
  // Bodies whose traces coincide or nearly so, for the note that says
  // why they fail together and how to print the shared path once.
  coincident?: string;
  // The study compares this history with a twin, which is not printed.
  twin?: boolean;
};

// A configuration's opening print: its interval and time axis, the
// sculpture's size and tube, whether it stands on a base, and any bodies
// it leaves out.
export type PrintDefaults = {
  start: number;
  end: number;
  lift?: number;
  size: number;
  diameter: number;
  base: boolean;
  omit?: string[];
};

export const bodyId = (i: number) => `body/${i + 1}`;
export const bodyLabel = (i: number) => `Body ${i + 1}`;
export const maxLift = 100;

// A print's opening settings, its end held within the history: an edited
// state's history may stop before the configuration's interval does.
export function defaultHistoryPhysical(
  d: PrintDefaults,
  dimension: 2 | 3,
  historyEnd: number,
): HistoryPhysical {
  const base = defaultPathPhysical("spatial");
  const end = Math.min(d.end, historyEnd);
  const start = d.start < end ? d.start : 0;
  return {
    ...base,
    size: d.size,
    diameter: d.diameter,
    ...(d.base && { base: defaultBase(d.diameter) }),
    ...(d.omit?.length && { omit: [...d.omit] }),
    history: {
      start,
      end,
      ...(dimension === 2 && { lift: d.lift ?? 1 }),
    },
  };
}

// The bodies kept, numbered from 0.
export const keptBodies = (p: PathPhysical) =>
  [0, 1, 2].filter((i) => !p.omit?.includes(bodyId(i)));

// The plan for Go: the tolerance is the path error over the length the
// sculpture's largest extent maps to (size − diameter), so the polylines
// stay within the path error once scaled. Outside the solid's own ranges
// it is held inside Go's, and the solid then refuses the settings by
// their field.
export function historyPlan(
  h: HistoryEntry,
  p: HistoryPhysical,
): HistoryPathsRequest {
  const rel = p.tolerance / (p.size - p.diameter);
  const tolerance = Number.isFinite(rel) && rel > 0 ? Math.min(rel, 0.1) : 0.1;
  const plan: PathPlan = {
    start: p.history.start,
    end: p.history.end,
    lift: h.dimension === 2 ? (p.history.lift ?? NaN) : 0,
    tolerance,
    bodies: keptBodies(p),
  };
  return h.dimension === 3
    ? { spatial: structuredClone(h.request as SpatialRequest), plan }
    : { request: structuredClone(h.request as ThreeBodyRequest), plan };
}

// How the history's agreement with the reference covers an interval: the
// tightest bound holding to its end, or none past every horizon.
export function agreementOver(
  agreement: Agreement[] | undefined,
  end: number,
): { within: number; until: number; beyond?: number } | undefined {
  if (!agreement?.length) return undefined;
  const hold = agreement.find((a) => end <= a.until);
  if (hold) return hold;
  const last = agreement[agreement.length - 1];
  return { ...last, beyond: last.until };
}

// The agreement that bears on a history ending at end: each bound up to the
// first that holds throughout.
export function agreementTo(agreement: Agreement[], end: number) {
  const hold = agreement.findIndex((a) => end <= a.until);
  return hold < 0 ? agreement : agreement.slice(0, hold + 1);
}

// What a long history's readout says of its accuracy: how far it has been
// compared with the reference, when its state is a configuration's own, and
// that past that a sensitive history is only one of many.
export function referenceNote(agreement: Agreement[] | undefined, end: number) {
  const over = agreementOver(agreement, end);
  if (!over)
    return "This state has not been compared with a reference. If it is sensitive to its start, its later positions are one possible history, not a reproducible one.";
  const within = `Within ${readout(over.within)} of a high-precision reference`;
  return over.beyond === undefined
    ? `${within} to the end.`
    : `${within} until t = ${readout(over.until, 6)}. Past that nothing confirms it, and a sensitive history is not reproducible.`;
}

// The record a print carries into the 3MF (kind "three-body-print"): the
// model and units, the configuration and whether its state was edited,
// the initial state and duration, the method, the sample plan, the
// interval, the construction (a spatial path, or a space-time braid with
// its time axis), how the history ended, and each body's sampling.
export function historyRecord(h: HistoryEntry, paths: HistoryPaths) {
  const over = agreementOver(h.agreement, paths.end);
  return {
    kind: "three-body-print",
    model:
      "Newtonian point masses, G = 1, total mass 1; no softening, collision or merger",
    configuration: h.configuration,
    edited: h.edited,
    bodies: structuredClone(h.request.bodies),
    duration: h.request.duration,
    method: `Dormand–Prince 5(4) at tolerance 1e-12, encounter floor 1e-4, ${isLong(h.request) ? "20,000,000" : "200,000"} attempted steps`,
    ...(isLong(h.request)
      ? { kept: { within: paths.samples } }
      : { samples: { count: h.request.samples, within: paths.samples } }),
    interval: { start: paths.start, end: paths.end, final: paths.final },
    construction:
      h.dimension === 3
        ? { kind: "spatial", detail: "each body's path in space, as it moves" }
        : {
            kind: "space-time",
            lift: paths.lift,
            detail:
              "each body's planar position (x, y) at time t raised to (x, y, lift·t): height is time, not a motion in space",
          },
    // A long history's paths stop at the interval's end; how it ended is
    // the study's to say.
    terminal: h.terminal,
    stepError: paths.stepError,
    reference: over
      ? {
          within: over.within,
          until: over.until,
          ...(over.beyond !== undefined && { beyond: over.beyond }),
        }
      : h.edited
        ? "edited state: not compared with the reference"
        : "not compared with the reference",
    paths: {
      extent: paths.extent,
      tolerance: paths.tolerance,
      added: paths.added,
      evaluations: paths.evaluations,
      bodies: paths.bodies.map((b) => ({
        id: bodyId(b.body),
        mass: h.request.bodies[b.body].mass,
        points: b.points.length,
        between: b.between,
        error: b.error,
      })),
    },
  };
}

// The paths as the path solid's source: each body its own open member,
// its points the centerline and its declared error the path error, with
// the history's record.
export function historySource(
  h: HistoryEntry,
  paths: HistoryPaths,
): Extract<PathSource, { kind: "polyline" }> {
  return {
    kind: "polyline",
    polylines: paths.bodies.map((b) => ({
      id: bodyId(b.body),
      label: bodyLabel(b.body),
      closed: false,
      points: b.points,
      error: b.error,
    })),
    provenance: historyRecord(h, paths),
  };
}

// The history fields' labels by request path, as the workshop shows them.
export const historyLabels: Record<string, string> = {
  "history.start": "Start (time)",
  "history.end": "End (time)",
  "history.lift": "Time axis (length per time)",
  "plan.start": "Start (time)",
  "plan.end": "End (time)",
  "plan.lift": "Time axis (length per time)",
  "plan.tolerance": "Path error (mm)",
  "plan.bodies": "Bodies to print",
};

// A required history value left empty, found before Go is asked.
export function historyProblem(
  p: HistoryPhysical,
  dimension: 2 | 3,
): { field: string; message: string } | undefined {
  const values: [string, number | undefined][] = [
    ["history.start", p.history.start],
    ["history.end", p.history.end],
    ...(dimension === 2
      ? ([["history.lift", p.history.lift]] as [string, number | undefined][])
      : []),
  ];
  for (const [field, v] of values)
    if (v === undefined || !Number.isFinite(v))
      return { field, message: "Enter a number." };
  return undefined;
}

// The history fields' help: the limits Go enforces (engine/threebody's
// checkPlan).
export const historyHelp = {
  start: tiered(
    "The print's first moment: 0 or later, before the end.",
    "Times are the history's physical time. The interval is cut from the history as it was integrated; nothing is added before or after it.",
  ),
  end: tiered(
    "The print's last moment: at most where the history stops.",
    "A history that stops at an encounter or a budget prints only up to that moment, and its ends stay open: nothing is extrapolated or closed.",
  ),
  lift: tiered(
    "How far the braid rises per time unit: above 0, at most 100.",
    "Height is time, z = λt, a construction rather than motion in space. A steep axis shrinks the plane figure until strands touch; the checks report it.",
  ),
  bodies: tiered(
    "The bodies the sculpture keeps; each stays a separate piece.",
    "Bodies tracing one path overlap and fail the clearance; keep one of them to print the shared path once. The scale follows the bodies kept.",
  ),
};

const historySchema: SchemaOf<HistoryPrint> = {
  fields: {
    start: { range: [0, 10000] },
    end: { range: [0, 10000] },
    lift: { optional: { range: [0, maxLift] } },
  },
};
// A history print's settings in a study link: the path settings, a
// braid's separate printing and the interval. Go checks the interval
// against the history, and the strands printed together, again.
export function historyPhysicalLink(
  value: unknown,
  path: string,
): HistoryPhysical {
  const { history, separate, ...rest } = (value ?? {}) as Record<
    string,
    unknown
  >;
  return {
    ...pathPhysicalLink(rest, path),
    ...(separate !== undefined && {
      separate: conform<PathSeparate>(
        separate,
        separateSchema,
        undefined,
        `${path}.separate`,
      ),
    }),
    history: conform<HistoryPrint>(
      history,
      historySchema,
      undefined,
      `${path}.history`,
    ),
  };
}
