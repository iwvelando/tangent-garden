// The path workshop's panels for a flight: its interval and tilt, with the
// stretches of its run that stay apart; its posts; what opens a close pass; and
// where the solid came from (docs/mathematics.md#printed-flights).
import type { ReactNode } from "react";
import { HelpText, HelpToggle, useHelp, type Field } from "../Field";
import type { Help } from "../help";
import { count, plural, readout } from "../number-format";
import {
  flightHelp,
  remedyText,
  runNote,
  seedLabel,
  type FlightFit,
  type FlightPhysical,
  type FlightRemedy,
  type FlightRun,
  type FlightStretch,
} from "./flight";
import { maxPosts, type PathPost, type PathSolid } from "./model";

const time = (v: number) => readout(v, 6);

// Lengths and times as fields, given the settings' path and the change.
type Entry = (
  field: string,
  value: number | undefined,
  apply: (s: FlightPhysical, v: number) => FlightPhysical,
  help?: Parameters<typeof Field>[0]["help"],
) => ReactNode;

// A button with its help beside it.
function Ask({
  label,
  topic,
  help: text,
  ...rest
}: {
  label: string;
  topic: string;
  help: Help;
  disabled: boolean;
  onClick: () => void;
}) {
  const help = useHelp();
  return (
    <div className="flight-ask">
      <div>
        <button type="button" {...rest}>
          {label}
        </button>
        <HelpToggle topic={topic} help={help} />
      </div>
      <HelpText help={help}>{text}</HelpText>
    </div>
  );
}

export function FlightInterval({
  run,
  settings,
  entry,
  onChange,
  fit,
  stale,
  onRemedy,
  found,
  searching,
  disabled,
  onSearch,
  onStretch,
}: {
  run: FlightRun;
  settings: FlightPhysical;
  entry: Entry;
  onChange: (change: (s: FlightPhysical) => FlightPhysical) => void;
  // What the clearance allows, as last answered; stale once the settings have
  // changed, it keeps its place until the next answer.
  fit?: { value: FlightFit; about: FlightPhysical };
  stale: boolean;
  onRemedy: (m: FlightRemedy) => void;
  // The stretches found for these settings, or that none was.
  found?: FlightStretch[];
  searching: boolean;
  disabled: boolean;
  onSearch: () => void;
  onStretch: (s: FlightStretch) => void;
}) {
  const f = settings.flight;
  const set =
    (change: (v: number) => Partial<typeof f>) =>
    (s: FlightPhysical, v: number): FlightPhysical => ({
      ...s,
      flight: { ...s.flight, ...change(v) },
    });
  const drawn = run.drawnTo;
  return (
    <section
      className="paths-controls paths-history"
      aria-labelledby="paths-flight-title"
    >
      <h3 id="paths-flight-title" className="garden-section">
        The flight
      </h3>
      <div className="pair">
        {entry(
          "sources.0.flight.start",
          f.start,
          set((start) => ({ start })),
          flightHelp.start,
        )}
        {entry(
          "sources.0.flight.end",
          f.end,
          set((end) => ({ end })),
          flightHelp.end,
        )}
      </div>
      <p className="note">
        {runNote(run)}
        {drawn !== undefined && drawn > f.start && drawn !== f.end && (
          <>
            {" "}
            <button
              type="button"
              className="text-button"
              onClick={() =>
                onChange((s) => ({
                  ...s,
                  flight: { ...s.flight, end: drawn },
                }))
              }
            >
              End where the drawing stopped, t = {time(drawn)}
            </button>
          </>
        )}
      </p>
      {fit && (
        <FlightAdvice
          fit={fit.value}
          settings={fit.about}
          stale={stale}
          onRemedy={onRemedy}
        />
      )}
      <Ask
        label={searching ? "Stop searching" : "Find stretches that stay apart"}
        topic="stretches that stay apart"
        help={flightHelp.stretches}
        disabled={disabled && !searching}
        onClick={onSearch}
      />
      {found &&
        (found.length ? (
          <ul
            className="flight-stretches"
            aria-label="Stretches that stay apart"
          >
            {found.map((s) => (
              <li key={`${s.start}/${s.end}`}>
                <button
                  type="button"
                  aria-pressed={s.start === f.start && s.end === f.end}
                  onClick={() => onStretch(s)}
                >
                  t = {time(s.start)} to {time(s.end)}
                  <span>{count(Math.round(s.length))} mm of tube</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="note">
            No stretch longer than a bow keeps the clearance here. Thin the
            tube, enlarge the size or leave out a seed.
          </p>
        ))}
      <div className="pair">
        {entry(
          "sources.0.flight.tilt.0",
          f.tilt[0],
          set((x) => ({ tilt: [x, f.tilt[1]] })),
          flightHelp.tilt,
        )}
        {entry(
          "sources.0.flight.tilt.1",
          f.tilt[1],
          set((y) => ({ tilt: [f.tilt[0], y] })),
          flightHelp.tilt,
        )}
      </div>
    </section>
  );
}

export function FlightPosts({
  settings,
  entry,
  onChange,
  asking,
  disabled,
  note,
  onAdd,
}: {
  settings: FlightPhysical;
  entry: Entry;
  onChange: (change: (s: FlightPhysical) => FlightPhysical) => void;
  asking: boolean;
  disabled: boolean;
  note: string;
  onAdd: () => void;
}) {
  const posts = settings.posts ?? [];
  const set =
    (i: number, change: Partial<PathPost>) => (s: FlightPhysical) => ({
      ...s,
      posts: s.posts!.map((p, k) => (k === i ? { ...p, ...change } : p)),
    });
  const several = new Set(posts.map((p) => p.member)).size > 1;
  return (
    <div className="flight-posts" role="group" aria-label="Posts">
      {posts.map((p, i) => (
        <div key={i} className="flight-post">
          <div className="pair">
            {entry(
              `posts.${i}.t`,
              p.t,
              (s, t) => set(i, { t })(s),
              flightHelp.post,
            )}
            {entry(
              `posts.${i}.diameter`,
              p.diameter,
              (s, diameter) => set(i, { diameter })(s),
              flightHelp.width,
            )}
          </div>
          <button
            type="button"
            className="text-button"
            onClick={() =>
              onChange((s) => {
                const { posts: was, ...rest } = s;
                const left = was!.filter((_, k) => k !== i);
                return left.length ? { ...rest, posts: left } : rest;
              })
            }
          >
            Remove post {i + 1}
            {several ? ` (${seedLabel(p.member).toLowerCase()})` : ""}
          </button>
        </div>
      ))}
      <Ask
        label="Add a post"
        topic="adding a post"
        help={flightHelp.add}
        disabled={disabled || asking || posts.length >= maxPosts}
        onClick={onAdd}
      />
      <p className="note" role="status">
        {asking ? "Finding the best place…" : note}
      </p>
    </div>
  );
}

// How far the interval can run, or what opens the pass that stops it printing.
function FlightAdvice({
  fit,
  settings,
  stale,
  onRemedy,
}: {
  fit: FlightFit;
  settings: FlightPhysical;
  stale: boolean;
  onRemedy: (m: FlightRemedy) => void;
}) {
  const { start, end } = settings.flight;
  const further: FlightRemedy = {
    kind: "end",
    start,
    end: fit.run,
    size: settings.size,
    diameter: settings.diameter,
    omit: settings.omit ?? [],
  };
  if (fit.clear)
    return (
      <p className="note flight-advice" data-stale={stale || undefined}>
        {fit.run - end > 0.01 * (end - start) ? (
          <>
            From t = {time(start)} this flight can run to t = {time(fit.run)}
            {fit.whole ? ", where the run ends" : ""}, at this size and tube.{" "}
            <button
              type="button"
              className="text-button"
              disabled={stale}
              onClick={() => onRemedy(further)}
            >
              End there
            </button>
          </>
        ) : fit.whole && fit.run === end ? (
          "It prints to where the run ends."
        ) : (
          `From t = ${time(start)} this is about as far as it can run at this size and tube.`
        )}
      </p>
    );
  return (
    <div className="flight-advice" data-stale={stale || undefined}>
      <p className="note">
        {fit.remedies.length > 1
          ? "Strands come closer than the clearance and may fuse. Any one of these keeps them apart:"
          : fit.remedies.length
            ? "Strands come closer than the clearance and may fuse. This keeps them apart:"
            : "Strands come closer than the clearance and may fuse. No single change to the interval, tube, size or seeds keeps them apart; a stretch of the run may."}
      </p>
      {fit.remedies.length > 0 && (
        <ul className="flight-remedies" aria-label="Ways to keep it apart">
          {fit.remedies.map((m) => (
            <li key={m.kind}>
              <button
                type="button"
                disabled={stale}
                onClick={() => onRemedy(m)}
              >
                {remedyText(m, settings)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// From the flow to the solid: the interval, and the two errors apart. The
// path error is the tube's distance from the replay; the solver's own is the
// replay's estimated distance from the field's true path.
export function FlightReport({ solid }: { solid: PathSolid }) {
  const flights = solid.flights!;
  const solver = solid.checks.find((c) => c.id === "solver");
  const path = Math.max(...solid.members.map((m) => m.error));
  const stops = flights.filter((f) => f.final && f.stop.reason !== "end");
  return (
    <div>
      <h4 className="paths-group">From the flow to the solid</h4>
      <ul
        className="paths-history-report"
        aria-label="From the flow to the solid"
      >
        <li>
          <strong>Interval</strong>: t = {time(flights[0].start)} to{" "}
          {time(flights[0].end)},{" "}
          {plural(flights.length, "trajectory", "trajectories")} replayed from{" "}
          {flights.length > 1 ? "their seeds" : "its seed"}
          {stops.length
            ? `; ${stops.map((f) => `seed ${f.seed}`).join(" and ")} ${stops.length > 1 ? "stop" : "stops"} there`
            : ""}
          .
        </li>
        <li>
          <strong>Path error</strong>: the tube's centerline is within{" "}
          {readout(path, 2)} mm of the replay.
        </li>
        {solver && (
          <li data-status={solver.status}>
            <strong>{solver.label}</strong>: {solver.detail}.
          </li>
        )}
      </ul>
    </div>
  );
}
