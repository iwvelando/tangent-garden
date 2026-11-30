import type { PreparedOverlay, OverlayFailure } from "./overlay-preparation";
import {
  useId,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";
import { useWorkspaceViewport } from "./Workspace";
import { JourneyLayout } from "./JourneyLayout";
import type { JourneyVia } from "./JourneyContext";
import type { PlanarStudy } from "./planar-link";
import {
  overlayJourneyTitle,
  type OverlayJourneyStep,
} from "./overlay-journeys";

export type OverlayGuide = {
  title: string;
  steps: OverlayJourneyStep[];
  index: number;
  requested: number;
  prepared?: PreparedOverlay;
  failure?: OverlayFailure;
  pending?: boolean;
  slow?: boolean;
  capture: (
    study: PlanarStudy,
    prepared?: PreparedOverlay,
    failure?: OverlayFailure,
  ) => void;
  go: (index: number, via: JourneyVia) => void;
  open: (study: PlanarStudy, via: JourneyVia) => void;
};

// Native workspaces supply their real field, drawing and player to the
// journey's layout (JourneyLayout), inside their own dialog, which this
// fits to the viewport in their place.
export function OverlayJourneyLayout({
  guide,
  study,
  disabled,
  busy,
  error,
  backRef,
  onReturn,
  control,
  drawing,
  player,
  prepared,
  failure,
}: {
  guide: OverlayGuide;
  study: PlanarStudy;
  disabled: boolean;
  busy: boolean;
  error: string;
  backRef: RefObject<HTMLButtonElement | null>;
  onReturn: (via: JourneyVia) => void;
  control: ReactNode;
  drawing: ReactNode;
  player: ReactNode;
  prepared?: PreparedOverlay;
  failure?: OverlayFailure;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useWorkspaceViewport(anchor);
  useLayoutEffect(() => {
    guide.capture(study, prepared, failure);
  });
  const via = (e: { detail: number }): JourneyVia =>
    e.detail ? "pointer" : "keyboard";
  return (
    <JourneyLayout
      title={guide.title}
      titleId={titleId}
      back={
        <button ref={backRef} onClick={(e) => onReturn(via(e))}>
          Return to my study
        </button>
      }
      previous={
        <button
          disabled={guide.requested === 0}
          onClick={(e) => guide.go(guide.requested - 1, via(e))}
        >
          Previous step
        </button>
      }
      next={
        <button
          disabled={guide.requested === guide.steps.length - 1}
          onClick={(e) => guide.go(guide.requested + 1, via(e))}
        >
          Next step
        </button>
      }
      index={guide.index}
      count={guide.steps.length}
      copies={guide.steps.map((step, i) => ({
        key: i,
        title: overlayJourneyTitle(step),
        note: step.note,
      }))}
      suggestions={guide.steps.map((step, i) => ({
        key: i,
        text: step.suggestion,
      }))}
      controls={
        <div
          className="journey-control"
          data-current="true"
          inert={guide.pending || undefined}
        >
          {control}
        </div>
      }
      stage={
        <div ref={anchor} className="journey-drawing">
          <div
            className="journey-art"
            data-overlay={guide.steps[guide.index].overlay}
            aria-busy={busy}
          >
            {drawing}
          </div>
          <p
            className="journey-feedback note"
            role={error ? "alert" : undefined}
          >
            {error ||
              guide.failure?.message ||
              (guide.pending && guide.slow ? "Preparing the next step…" : "")}
          </p>
          <div inert={guide.pending || undefined}>{player}</div>
        </div>
      }
      open={
        <button
          className="export"
          inert={guide.pending || undefined}
          disabled={
            disabled || (!!guide.pending && !!guide.slow) || !!guide.failure
          }
          onClick={(e) => guide.open(study, via(e))}
        >
          Open study
        </button>
      }
    />
  );
}
