import type { ReactNode } from "react";
import { CameraFlight, WorkspaceHeader } from "./Workspace";
import "./journey.css";

// A guided journey in the workspace shell (docs/architecture.md, Reversible
// journey previews), for notebook and overlay journeys alike. The bar holds
// the way back, the journey's title and the step navigation, so none of
// them moves as a step's copy, help, error or playback changes. The panel
// leads with the step's copy, then its suggestion and one control; the
// stage holds the drawing and its player; the footer holds Open study, as
// Draw a loop's holds its adoption. Every step's copy, suggestion and
// control share sizing cells, the largest setting their size.
export function JourneyLayout({
  title,
  titleId,
  back,
  previous,
  next,
  index,
  count,
  copies,
  suggestions,
  controls,
  stage,
  open,
  flight,
}: {
  title: string;
  titleId: string;
  back: ReactNode;
  previous: ReactNode;
  next: ReactNode;
  index: number;
  count: number;
  // One per step, all mounted: the current one is shown.
  copies: { key: string | number; title: string; note: string }[];
  suggestions: { key: string | number; text: string }[];
  controls: ReactNode;
  stage: ReactNode;
  open: ReactNode;
  // The step's key-view flight: its settings, or where they go.
  flight?: ReactNode;
}) {
  return (
    <>
      <WorkspaceHeader
        back={back}
        eyebrow="A path through the garden"
        title={title}
        titleId={titleId}
      >
        <div
          className="journey-navigation"
          role="group"
          aria-label="Journey steps"
        >
          {previous}
          {next}
        </div>
      </WorkspaceHeader>
      <div className="workspace-body journey-body">
        <div className="workspace-panel">
          <div className="workspace-lead journey-lead">
            <p className="example-kicker journey-step" role="status">
              Step {index + 1} of {count}
            </p>
            <div className="journey-intro">
              {copies.map((copy, i) => (
                <div
                  key={copy.key}
                  className="journey-copy"
                  data-current={i === index}
                  aria-hidden={i !== index || undefined}
                >
                  <h3>{copy.title}</h3>
                  <p>{copy.note}</p>
                </div>
              ))}
            </div>
          </div>
          <div
            className="journey-adopt"
            role="group"
            aria-label="Explore this study"
          >
            <div className="journey-experiments">
              {suggestions.map((s, i) => (
                <p
                  key={s.key}
                  className="note"
                  data-current={i === index}
                  aria-hidden={i !== index || undefined}
                >
                  {s.text}
                </p>
              ))}
            </div>
            <div className="journey-controls">{controls}</div>
            <p className="note journey-adopt-note">
              Open study keeps your change; then edit anything, copy a link or
              export.
            </p>
          </div>
          {flight && <CameraFlight>{flight}</CameraFlight>}
        </div>
        <section className="workspace-stage journey-stage">{stage}</section>
        <div className="workspace-footer journey-footer">{open}</div>
      </div>
    </>
  );
}
