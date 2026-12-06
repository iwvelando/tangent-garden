import { readout as formatNumber, count as formatCount } from "./number-format";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type PointerEvent,
  type CSSProperties,
} from "react";
import { EngineClient } from "./engine-client";
import {
  FourierFitSession,
  curveFitAvailable,
  fittedStudy,
  fitTermsHelp,
  fitSourceHelp,
  fitParameterHelp,
  fitErrorHelp,
  loopFrequencyLimit,
  fitCorrectionHelp,
  fitOutlineViewHelp,
  maxStrokePoints,
  maxOutlinePoints,
  sampleLeaf,
  strokeWindow,
  type FitParameter,
  type FitState,
  type FourierFitResult,
} from "./fourier-fit";
import type { FourierFitRequest } from "./FourierFitContext";
import type { JourneyVia } from "./JourneyContext";
import {
  atHome,
  cameraMatching,
  drawingWindow,
  frameBox,
  paneView,
  pointsBox,
  usePaneCamera,
  viewBoxOf,
  type PaneFrame,
} from "./fit-view";
import { useQuietFocus } from "./quiet-focus";
import { useTheme } from "./useTheme";
import { Plot } from "./Plot";
import { reveal, ridesHead } from "./animation";
import { Field, HelpToggle, HelpText, useHelp } from "./Field";
import type { PlanarStudy } from "./planar-link";
import type { ConstructionTrack, Frame, Term, Vec } from "./types";
import { WorkspaceHeader, useWorkspaceViewport } from "./Workspace";
import { PairedFlightEditor } from "./PairedFlightEditor";
import {
  fitFlightHelp,
  fitKey,
  keyCamera,
  useFitFlight,
  type FitKeyView,
  type FitPane,
} from "./fit-flight";
import { flies } from "./pane-flight";
import "./fourier-fit.css";

// What a fit's terms are: the source's own, sampled in its parameter, or
// fitted by arc length to a polygon.
function fitKind(fit: FourierFitResult, edited?: boolean) {
  if (fit.parameter === "source")
    return fit.exact
      ? "The curve's own terms, exact"
      : "Sampled in the curve's own parameter";
  return edited ? "Arc length of the edited outline" : "Fitted by arc length";
}

// A press that makes its own button unavailable must not drop the keyboard's
// place, as `disabled` would: this one stays focusable, dimmed and inert.
function SteadyButton({
  unavailable,
  onClick,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { unavailable: boolean }) {
  return (
    <button
      type="button"
      aria-disabled={unavailable || undefined}
      onClick={unavailable ? undefined : onClick}
      {...rest}
    />
  );
}

// A refusal beside the action that caused it, brought into view on a phone.
function FitError({ message }: { message: string }) {
  const box = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    box.current?.scrollIntoView({ block: "nearest" });
  }, [message]);
  return (
    <p className="field-error" role="alert" ref={box}>
      {message.charAt(0).toUpperCase() + message.slice(1)}
    </p>
  );
}

// How far a press moves before it is a drag, in CSS pixels: wider for a finger.
const dragSlop = { touch: 8, other: 4 };
// How near the outline a press edits rather than pans, in CSS pixels.
const touchReach = 18,
  pointerReach = 10;
// A pane's heading: its step, and Fit, which returns its view to what it
// shows, in the place the loom's panes keep theirs.
function PaneHeading({
  noun,
  available,
  onFit,
  action,
  children,
}: {
  noun: string;
  available: boolean;
  onFit: () => void;
  // Another change of this pane's view, just before Fit.
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="workspace-pane-heading">
      <h3>{children}</h3>
      <div className="workspace-pane-actions">
        {action}
        <SteadyButton
          title={`Return the ${noun} to its fitted view`}
          unavailable={!available}
          onClick={onFit}
        >
          Fit {noun}
        </SteadyButton>
      </div>
    </div>
  );
}

export function FourierFitPreview({
  request,
  onReturn,
  onAdopt,
  onWeave,
  onShorten,
  onRoots,
}: {
  request: FourierFitRequest;
  onReturn: (via: JourneyVia) => void;
  // Absent when opened from the root journey, whose loop is all it takes.
  onAdopt?: (study: PlanarStudy, via: JourneyVia) => void;
  // Opens hyperbolic lace with the fitted loop as its motif.
  onWeave?: (terms: Term[], via: JourneyVia) => void;
  // Opens curves that smooth themselves with this loop, its fitted terms
  // and the outline they were fitted to.
  onShorten?: (terms: Term[], points: Vec[] | null, via: JourneyVia) => void;
  // Opens the root journey with the fitted loop as z's source path.
  onRoots?: (terms: Term[], via: JourneyVia) => void;
}) {
  const theme = useTheme(),
    title = useId();
  const sourceHelp = useHelp(),
    outlineViewHelp = useHelp(),
    errorHelp = useHelp();
  const dialog = useRef<HTMLDialogElement>(null),
    back = useRef<HTMLButtonElement>(null),
    capture = useRef<SVGSVGElement>(null),
    art = useRef<HTMLDivElement>(null);
  const quiet = useQuietFocus(dialog),
    via = useRef(request.via);
  const engine = useRef<FourierFitSession | null>(null);
  const stroke = useRef<Vec[]>([]),
    pointer = useRef<number | null>(null);
  const [points, setPoints] = useState<Vec[]>([]),
    [closed, setClosed] = useState(false);
  const [drawing, setDrawing] = useState(false),
    [notice, setNotice] = useState("");
  const [reference, setReference] = useState(false);
  const [imported, setImported] = useState(false);
  const [selected, setSelected] = useState(0),
    [reach, setReach] = useState(0.1);
  const navigating = useRef(false),
    panning = useRef(false);
  const inputFrame = useRef<PaneFrame | null>(null),
    previewFrame = useRef<PaneFrame>(drawingWindow);
  const drag = useRef<{
    id: number;
    index: number;
    previousIndex: number;
    start: Vec;
    target: Vec;
    client: { x: number; y: number };
    slop: number;
    moved: boolean;
  } | null>(null);
  const [ghost, setGhost] = useState<Vec | null>(null);
  const [state, setState] = useState<FitState>({ count: 8, pending: false });
  const [progress, setProgress] = useState(1),
    [playing, setPlaying] = useState(false);
  const flight = useFitFlight();
  const clock = useRef({ time: 0, progress: 0 });
  const ending = useRef(false);
  useEffect(() => {
    engine.current = new FourierFitSession(() => new EngineClient(), setState);
    if (request.via === "pointer") quiet.onPointerDown();
    dialog.current!.showModal();
    quiet.quiet();
    back.current!.focus();
    return () => engine.current?.cancel();
  }, []);
  useWorkspaceViewport(dialog);
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = (time: number) => {
      const p = Math.min(
        1,
        clock.current.progress + Math.max(0, time - clock.current.time) / 10000,
      );
      setProgress(p);
      if (p === 1) setPlaying(false);
      else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
  // Playback belongs to the completed preview. A new completed fit stops the
  // preceding chain, while pending work leaves that drawing available.
  useEffect(() => {
    setPlaying(false);
    setProgress(1);
    // A new fit returns the panes to their own views.
    flight.setActive(false);
  }, [state.frame]);
  // The chain at every sample, so that played or scrubbed it turns with the
  // curve's head. Until it arrives, it turns between representative samples.
  const [track, setTrack] = useState<{
    frame: Frame;
    track: ConstructionTrack;
  } | null>(null);
  useEffect(() => {
    const frame = state.frame;
    if (!frame || !ridesHead(frame.result)) return;
    let current = true;
    engine.current
      ?.track(frame)
      .then((t) => {
        if (current && t) setTrack({ frame, track: t });
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [state.frame]);
  function reset(next: Vec[] = []) {
    engine.current?.cancel();
    stroke.current = next;
    setPoints(next);
    setClosed(false);
    setPlaying(false);
    setProgress(1);
    setNotice("");
    setImported(false);
    setSelected(0);
    drag.current = null;
    inputFrame.current = null;
    previewFrame.current = drawingWindow;
    input.home();
    preview.home();
    input.forgetPointers();
    navigating.current = false;
    panning.current = false;
    setGhost(null);
  }
  function model(e: PointerEvent<SVGSVGElement>): Vec {
    const box = e.currentTarget.getBoundingClientRect();
    const scale = Math.min(
      box.width / strokeWindow.width,
      box.height / strokeWindow.height,
    );
    return {
      x: Math.max(
        -3,
        Math.min(3, (e.clientX - box.left - box.width / 2) / scale),
      ),
      y: Math.max(
        -2.28,
        Math.min(2.28, -(e.clientY - box.top - box.height / 2) / scale),
      ),
    };
  }
  function append(e: PointerEvent<SVGSVGElement>) {
    if (pointer.current !== e.pointerId) return;
    if (stroke.current.length === maxStrokePoints) {
      setNotice(
        "4,096 points reached. Further samples are ignored; only the visible stroke will be fitted.",
      );
      return;
    }
    const p = model(e);
    stroke.current = [...stroke.current, p];
    setPoints(stroke.current);
  }
  function finishPointer(e: PointerEvent<SVGSVGElement>, canceled = false) {
    if (pointer.current !== e.pointerId) return;
    if (!canceled) append(e);
    pointer.current = null;
    setDrawing(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
    if (canceled)
      setNotice(
        "Stroke interrupted. The visible draft is kept open; redraw or explicitly close it.",
      );
  }
  function finish(
    action: "return" | "adopt" | "weave" | "shorten" | "roots" = "return",
  ) {
    const study = action === "adopt" ? engine.current?.candidate() : null;
    const terms =
      action === "weave" || action === "shorten" || action === "roots"
        ? engine.current?.candidateTerms()
        : null;
    const points =
      action === "shorten" ? (engine.current?.candidatePoints() ?? null) : null;
    if (ending.current || (action !== "return" && !study && !terms)) return;
    ending.current = true;
    engine.current?.cancel();
    setPlaying(false);
    dialog.current?.close();
    if (study && onAdopt) onAdopt(study, via.current);
    else if (terms && action === "shorten" && onShorten)
      onShorten(terms, points, via.current);
    else if (terms && action === "roots" && onRoots)
      onRoots(terms, via.current);
    else if (terms && onWeave) onWeave(terms, via.current);
    else onReturn(via.current);
  }
  // Opened from hyperbolic lace or curves that smooth themselves, the
  // source is that study's loop.
  const fromLace = !!request.lace;
  const fromShorten = !!request.shorten;
  const fromRoot = !!request.root;
  // Lace, Shortening and the root journey take frequencies within ±64.
  // Beyond it, their actions wait and say so, rather than open to refuse.
  const fastest = state.fit
    ? Math.max(...state.fit.terms.map((t) => Math.abs(t.frequency)))
    : 0;
  const beyond = fastest > loopFrequencyLimit;
  // In the footer's order, by what each button does.
  const consumers = [
    onShorten && "smoothing",
    onWeave && "weaving",
    onRoots && "following its roots",
  ].filter(Boolean) as string[];
  const named =
    consumers.length > 1
      ? `${consumers.slice(0, -1).join(", ")} and ${consumers[consumers.length - 1]}`
      : consumers[0];
  const limitNote =
    beyond && state.fit && named
      ? `${named[0].toUpperCase()}${named.slice(1)} ${consumers.length > 1 ? "take" : "takes"} frequencies within ±${loopFrequencyLimit}: ${state.fit.withinLoopLimit >= 2 ? `choose ${formatCount(state.fit.withinLoopLimit)} terms or fewer.` : "fit by arc length."}`
      : "";
  const viewHint = useMemo(
    () =>
      matchMedia("(pointer: coarse)").matches
        ? "Pinch to zoom · two fingers to pan"
        : "Scroll or pinch to zoom · drag to pan",
    [],
  );
  const frame = state.frame;
  const sourceAvailable = curveFitAvailable(request.study);
  const visiblePoints =
    state.editing?.points ??
    (imported ? (state.outline?.points ?? []) : points);
  const originalPoints = state.editing?.original ?? visiblePoints;
  const uniqueCount =
    visiblePoints.length -
    (visiblePoints.length > 1 &&
    visiblePoints[0].x === visiblePoints.at(-1)!.x &&
    visiblePoints[0].y === visiblePoints.at(-1)!.y
      ? 1
      : 0);
  const pointIndex = Math.min(selected, Math.max(0, uniqueCount - 1));
  const chosen = visiblePoints[pointIndex];
  const openSource = imported && !!state.outline?.open;
  const isClosed = imported ? !!state.outline && !openSource : closed;
  // What a press on the input means. Until an outline exists it draws. Once one
  // is retained there is nothing left to draw: it pans, and a closed outline
  // can also be edited in place.
  const editable = !!state.editing;
  const navigable = editable || (imported && visiblePoints.length > 0);
  const hit = (svg: SVGSVGElement, x: number, y: number) => {
    const m = svg.getScreenCTM()!.inverse();
    const p = new DOMPoint(x, y).matrixTransform(m),
      target = { x: p.x, y: -p.y };
    let index = 0,
      distance = Infinity,
      outlineDistance = Infinity;
    for (let i = 0; i < uniqueCount; i++) {
      const a = visiblePoints[i],
        d = Math.hypot(a.x - target.x, a.y - target.y);
      if (d < distance) {
        distance = d;
        index = i;
      }
      // Hit the visible closed polygon, including long edges and its closing
      // segment. Tolerance stays in CSS pixels.
      const next = visiblePoints[(i + 1) % uniqueCount];
      const dx = next.x - a.x,
        dy = next.y - a.y,
        length2 = dx * dx + dy * dy;
      const u =
        length2 === 0
          ? 0
          : Math.max(
              0,
              Math.min(
                1,
                ((target.x - a.x) * dx + (target.y - a.y) * dy) / length2,
              ),
            );
      outlineDistance = Math.min(
        outlineDistance,
        Math.hypot(target.x - a.x - u * dx, target.y - a.y - u * dy),
      );
    }
    const forward = svg.getScreenCTM()!;
    return {
      index,
      target,
      pixels: outlineDistance * Math.hypot(forward.a, forward.b),
    };
  };
  const input = usePaneCamera(capture, () => capture.current, {
    // A flying pane follows its flight until Stop.
    active: navigable && !flight.flying("outline"),
    claimsTouch: (x, y) =>
      editable &&
      !!capture.current &&
      hit(capture.current, x, y).pixels <= touchReach,
  });
  const preview = usePaneCamera(
    art,
    () => art.current?.querySelector("svg") ?? null,
    { active: !!frame && !flight.flying("preview") },
  );
  const targetPoints = state.fitPoints ?? visiblePoints;
  // Each pane fits its own content and is centered on it. The input keeps its
  // frame through edits, so a point stays under the pointer; Fit takes a new
  // one. A fitted preview follows each completed fit, until it has been moved.
  if (!inputFrame.current && navigable)
    inputFrame.current = frameBox(pointsBox(visiblePoints));
  if (!state.pending && state.fit && atHome(preview.camera))
    previewFrame.current = frameBox(
      pointsBox(
        [...targetPoints, ...originalPoints],
        state.fit.previewBounds ?? undefined,
      ),
    );
  // A pane that flies shows the flight's view at the preview's progress;
  // its own camera and frame wait beneath, unchanged.
  const outlineFlown = flight.flying("outline"),
    previewFlown = flight.flying("preview");
  const inputView = outlineFlown
    ? flight.view("outline", inputFrame.current ?? drawingWindow, progress)
    : paneView(inputFrame.current ?? drawingWindow, input.camera);
  const previewView = previewFlown
    ? flight.view("preview", previewFrame.current, progress)
    : paneView(previewFrame.current, preview.camera);
  function fitInput() {
    inputFrame.current = navigable ? frameBox(pointsBox(visiblePoints)) : null;
    drag.current = null;
    setGhost(null);
    navigating.current = false;
    panning.current = false;
    input.home();
  }
  const inputScale = inputView.scale;
  const noun = flight.motion === "path" ? "flight" : "circles";
  // Both panes' views as they show, as a key view.
  const drawnKey = (): FitKeyView | null =>
    frame && navigable
      ? { name: "", outline: fitKey(inputView), preview: fitKey(previewView) }
      : null;
  // Showing a view, or any edit of the flight, returns the panes to their own
  // views; Show then sets the panes that fly.
  const endFlight = () => {
    setPlaying(false);
    setProgress(1);
    flight.setActive(false);
  };
  const showKey = (key: FitKeyView) => {
    endFlight();
    if (flies(flight.path, "outline"))
      input.setCamera(
        keyCamera(key.outline, inputFrame.current ?? drawingWindow),
      );
    if (flies(flight.path, "preview"))
      preview.setCamera(keyCamera(key.preview, previewFrame.current));
  };
  const flightSettings = (
    <details className="fit-flight">
      <summary className="section-label">CAMERA FLIGHT</summary>
      <Field label="Motion" help={fitFlightHelp.motion}>
        <select
          value={flight.motion}
          onChange={(e) => {
            endFlight();
            flight.setMotion(e.currentTarget.value as "circles" | "path");
          }}
        >
          <option value="circles">Draw with circles</option>
          <option value="path">Fly through key views</option>
        </select>
      </Field>
      {flight.motion === "circles" && (
        <Field label="Animation camera" help={fitFlightHelp.camera}>
          <select
            value={flight.camera}
            onChange={(e) => {
              endFlight();
              flight.setCamera(e.currentTarget.value as "hold" | "path");
            }}
          >
            <option value="hold">Hold views</option>
            <option value="path">Fly through key views</option>
          </select>
        </Field>
      )}
      {flight.flown && (
        <PairedFlightEditor<FitPane>
          path={flight.path}
          onChange={(change) => {
            endFlight();
            flight.setPath(change);
          }}
          panes={[
            { value: "outline", label: "Outline", noun: "outline" },
            { value: "preview", label: "Preview", noun: "preview" },
          ]}
          panesHelp={fitFlightHelp.panes}
          drawn={drawnKey}
          onShow={showKey}
          help={fitFlightHelp.keys}
          problem={flight.problem}
        />
      )}
    </details>
  );

  const layers = useMemo(
    () => (state.fit ? fittedStudy(state.fit.terms).layers : undefined),
    [state.fit],
  );
  // A flight alone flies over the finished preview.
  const shown =
    frame &&
    (progress < 1 && flight.motion === "circles"
      ? {
          ...frame,
          result: reveal(
            frame.result,
            progress,
            track?.frame === frame ? track.track : undefined,
          ),
        }
      : frame);
  function correctionPoint(e: PointerEvent<SVGSVGElement>): Vec {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      e.currentTarget.getScreenCTM()!.inverse(),
    );
    return { x: p.x, y: -p.y };
  }
  function commitCorrection(index: number, target: Vec) {
    setPlaying(false);
    setProgress(1);
    setNotice("");
    engine.current?.correct({ index, target, reach });
  }
  function endCorrection(e: PointerEvent<SVGSVGElement>, canceled = false) {
    input.gesture.current.up(e);
    if (navigating.current) {
      if (input.gesture.current.count === 0) {
        navigating.current = false;
        panning.current = false;
      }
      return;
    }
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    setGhost(null);
    if (e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
    const source = visiblePoints[d.index];
    if (
      !canceled &&
      d.moved &&
      (source.x !== d.target.x || source.y !== d.target.y)
    )
      commitCorrection(d.index, d.target);
  }
  const path = (points: Vec[]) => points.map((p) => `${p.x},${-p.y}`).join(" ");
  const outline = (reference = false) => (
    <svg
      ref={reference ? undefined : capture}
      viewBox={viewBoxOf(reference ? previewView : inputView)}
      tabIndex={!reference && navigable ? 0 : undefined}
      aria-describedby={
        !reference && editable ? `${title}-correction-note` : undefined
      }
      onKeyDown={
        !reference && navigable
          ? (e) => {
              if (outlineFlown) return;
              // Leave browser shortcuts alone, such as Cmd+[ for Back. Only the
              // brackets allow Alt, since some layouts type them with Option or
              // AltGr; Alt+Left is Back elsewhere.
              if (e.metaKey || (e.ctrlKey && !e.altKey)) return;
              const direction: Record<string, Vec> = {
                ArrowLeft: { x: -1, y: 0 },
                ArrowRight: { x: 1, y: 0 },
                ArrowUp: { x: 0, y: 1 },
                ArrowDown: { x: 0, y: -1 },
              };
              // Step through the closed outline, about 1% at a time; Shift is
              // finer, as with the arrows, down to a single point.
              const stepping =
                editable &&
                (
                  { "[": -1, "]": 1, "{": -1, "}": 1 } as Record<string, number>
                )[e.key];
              if (stepping) {
                e.preventDefault();
                const step =
                  e.shiftKey || "{}".includes(e.key)
                    ? 1
                    : Math.max(1, Math.round(uniqueCount / 100));
                setSelected(
                  (pointIndex + stepping * step + uniqueCount) % uniqueCount,
                );
                return;
              }
              if (e.altKey) return;
              if (["+", "=", "-", "Home"].includes(e.key)) {
                e.preventDefault();
                if (e.key === "Home") fitInput();
                else input.zoomBy(e.key === "-" ? 1 / 1.6 : 1.6);
                return;
              }
              if (!editable || !direction[e.key]) return;
              e.preventDefault();
              if (state.pending || !chosen) return;
              const step = (1000 / inputScale) * (e.shiftKey ? 0.001 : 0.01),
                d = direction[e.key];
              commitCorrection(pointIndex, {
                x: chosen.x + step * d.x,
                y: chosen.y + step * d.y,
              });
            }
          : undefined
      }
      aria-hidden={reference || undefined}
      role={reference ? undefined : "img"}
      aria-label={
        reference
          ? undefined
          : (state.editing?.changed
              ? "Edited outline"
              : imported
                ? "Current curve outline"
                : "Draw one outline") +
            (editable ? `, point ${pointIndex + 1} of ${uniqueCount}` : "")
      }
      className={reference ? "fit-reference" : "fit-capture"}
      data-testid={reference ? "fit-reference" : "stroke-reference"}
      data-closed={String(isClosed)}
      data-point-count={visiblePoints.length}
      data-selected-point={pointIndex}
      data-source={imported ? "curve" : "drawing"}
      data-movable={!reference && navigable ? "" : undefined}
      data-zoom={reference ? undefined : input.camera.zoom}
      style={
        {
          "--outline-unit": `${(0.015 * (1000 / 6)) / (reference ? previewView.scale : inputScale)}px`,
          touchAction: navigable
            ? atHome(input.camera)
              ? "pan-y"
              : "none"
            : undefined,
        } as CSSProperties
      }
      onPointerDown={
        reference
          ? undefined
          : (e) => {
              // A flying outline is neither drawn, edited nor moved.
              if (e.button !== 0 || outlineFlown) return;
              if (navigable) {
                const gesture = input.gesture.current;
                if (gesture.count >= 2) return;
                e.preventDefault();
                gesture.down(e);
                e.currentTarget.setPointerCapture(e.pointerId);
                if (gesture.count === 2) {
                  navigating.current = true;
                  panning.current = false;
                  if (drag.current) setSelected(drag.current.previousIndex);
                  drag.current = null;
                  setGhost(null);
                  return;
                }
                if (navigating.current || drag.current) return;
                quiet.quiet();
                e.currentTarget.focus({ preventScroll: true });
                const { index, target, pixels } = hit(
                  e.currentTarget,
                  e.clientX,
                  e.clientY,
                );
                const touch = e.pointerType === "touch";
                if (!editable || pixels > (touch ? touchReach : pointerReach)) {
                  // Ownership is fixed at pointer-down; crossing the outline
                  // while panning must never start a correction.
                  panning.current = true;
                  navigating.current = true;
                  return;
                }
                if (state.pending) return;
                setSelected(index);
                drag.current = {
                  id: e.pointerId,
                  index,
                  previousIndex: pointIndex,
                  start: target,
                  target,
                  client: { x: e.clientX, y: e.clientY },
                  slop: touch ? dragSlop.touch : dragSlop.other,
                  moved: false,
                };
              } else if (!imported && e.isPrimary && pointer.current === null) {
                e.preventDefault();
                reset();
                pointer.current = e.pointerId;
                setDrawing(true);
                e.currentTarget.setPointerCapture(e.pointerId);
                append(e);
              }
            }
      }
      onPointerMove={
        reference
          ? undefined
          : (e) => {
              if (navigable) {
                const motion = input.gesture.current.move(e);
                if (navigating.current) {
                  if (motion) e.preventDefault();
                  input.follow(motion, e.currentTarget, panning.current);
                  return;
                }
                const d = drag.current;
                if (d?.id !== e.pointerId) return;
                e.preventDefault();
                // A tap's tremor selects. Once crossed, the drag keeps the
                // whole distance, so the point stays under the pointer.
                if (
                  !d.moved &&
                  Math.hypot(e.clientX - d.client.x, e.clientY - d.client.y) <
                    d.slop
                )
                  return;
                d.moved = true;
                // Move relative to the vertex, so grabbing near it never jumps it.
                const p = correctionPoint(e),
                  source = visiblePoints[d.index];
                d.target = {
                  x: source.x + (p.x - d.start.x),
                  y: source.y + (p.y - d.start.y),
                };
                setGhost(d.target);
              } else if (pointer.current === e.pointerId) {
                e.preventDefault();
                append(e);
              }
            }
      }
      onPointerUp={
        reference
          ? undefined
          : (e) => (navigable ? endCorrection(e) : finishPointer(e))
      }
      onPointerCancel={
        reference
          ? undefined
          : (e) => (navigable ? endCorrection(e, true) : finishPointer(e, true))
      }
      onLostPointerCapture={
        reference
          ? undefined
          : (e) => (navigable ? endCorrection(e, true) : finishPointer(e, true))
      }
    >
      {isClosed ? (
        <polygon points={path(reference ? targetPoints : visiblePoints)} />
      ) : (
        <polyline points={path(reference ? targetPoints : visiblePoints)} />
      )}
      {!reference && request.root && (
        <circle
          className="fit-branch-point"
          cx={request.root.zero.x}
          cy={-request.root.zero.y}
          r={6 / inputScale}
        />
      )}
      {!reference && editable && chosen && (
        <>
          {state.editing?.changed && (
            <polygon className="fit-original" points={path(originalPoints)} />
          )}
          {ghost && (
            <line
              className="fit-edit-vector"
              x1={chosen.x}
              y1={-chosen.y}
              x2={ghost.x}
              y2={-ghost.y}
            />
          )}
          <circle
            className="fit-edit-handle"
            cx={(ghost ?? chosen).x}
            cy={-(ghost ?? chosen).y}
            r={9 / inputScale}
          />
        </>
      )}
    </svg>
  );
  return (
    <dialog
      ref={dialog}
      className="workspace fourier-fit"
      aria-labelledby={title}
      onCancel={(e) => {
        e.preventDefault();
        finish();
      }}
      onPointerDownCapture={() => {
        via.current = "pointer";
        quiet.onPointerDown();
      }}
      onKeyDownCapture={() => {
        via.current = "keyboard";
        quiet.onKeyDownCapture();
      }}
    >
      <WorkspaceHeader
        back={
          <button ref={back} type="button" onClick={() => finish()}>
            Cancel drawing
          </button>
        }
        eyebrow="DRAW A LOOP · FOURIER"
        title={
          imported
            ? "Your curve, made of circles"
            : "Your leaf, made of circles"
        }
        titleId={title}
      />
      <div className="workspace-body fit-layout">
        <div className="workspace-panel fit-panel">
          <p className="note fit-intro">
            {fromLace
              ? "Draw a new outline or start with the example leaf, then close it. Or use the lace's current loop; the lace stays as it was until you weave."
              : fromShorten
                ? "Draw a new outline or start with the example leaf, then close it. Or use the current loop's fit; the smoothing study stays as it was until you smooth a new loop."
                : fromRoot
                  ? "Draw a new outline or start with the example leaf, then close it. Or use the root journey's current loop; the journey stays as it was until you follow the new loop's roots. The ring marks z = 0, the branch point: a loop around it makes the roots trade places."
                  : "Draw your own outline or start with the example leaf, then close it. Or use your current base curve; your original study stays here until adoption."}
          </p>
          <div className="fit-controls fit-draft-controls">
            <Field
              label="Correction reach"
              className="fit-reach"
              help={fitCorrectionHelp}
            >
              <select
                value={reach}
                disabled={!editable}
                onChange={(e) => setReach(+e.target.value)}
              >
                <option value="0.05">Narrow · 5%</option>
                <option value="0.1">Medium · 10%</option>
                <option value="0.2">Broad · 20%</option>
              </select>
            </Field>
            <div className="fit-actions">
              <div className="fit-source-action">
                <div className="fit-source-action-row">
                  <button
                    type="button"
                    disabled={drawing || !sourceAvailable}
                    onClick={() => {
                      reset();
                      setImported(true);
                      engine.current?.useCurve(request.study);
                    }}
                  >
                    {fromLace || fromShorten || fromRoot
                      ? "Use current loop"
                      : "Use current curve"}
                  </button>
                  <HelpToggle topic="current curve" help={sourceHelp} />
                </div>
                <HelpText help={sourceHelp}>{fitSourceHelp}</HelpText>
                {state.errorFrom === "source" && (
                  <FitError message={state.error!} />
                )}
              </div>
              <button
                type="button"
                className="fit-example-action"
                disabled={drawing}
                onClick={() => reset(sampleLeaf.map((p) => ({ ...p })))}
              >
                Use example leaf
              </button>
              <SteadyButton
                unavailable={drawing || (!points.length && !imported)}
                onClick={() => reset()}
              >
                Reset outline
              </SteadyButton>
              <SteadyButton
                unavailable={
                  drawing || (imported ? !openSource : closed || !points.length)
                }
                onClick={() => {
                  setNotice("");
                  setPlaying(false);
                  setProgress(1);
                  if (imported) engine.current?.closeSource();
                  else {
                    setClosed(true);
                    engine.current?.close(stroke.current);
                  }
                }}
              >
                Close outline
              </SteadyButton>
              {openSource && (
                <p className="note" data-testid="open-source-note">
                  This curve is open. Close outline joins its ends with a
                  straight segment, then fits it.
                </p>
              )}
              {state.errorFrom === "close" && (
                <FitError message={state.error!} />
              )}
            </div>
            <div className="fit-correction">
              {state.editing && (
                <div
                  className="fit-history"
                  role="group"
                  aria-label="Outline history"
                >
                  <SteadyButton
                    unavailable={!state.editing.canUndo}
                    onClick={() => {
                      setPlaying(false);
                      setProgress(1);
                      engine.current?.undo();
                    }}
                  >
                    Undo correction
                  </SteadyButton>
                  <SteadyButton
                    unavailable={!state.editing.canRedo}
                    onClick={() => {
                      setPlaying(false);
                      setProgress(1);
                      engine.current?.redo();
                    }}
                  >
                    Redo correction
                  </SteadyButton>
                  <SteadyButton
                    unavailable={!state.editing.changed}
                    onClick={() => {
                      setPlaying(false);
                      setProgress(1);
                      engine.current?.restoreOriginal();
                    }}
                  >
                    Restore original outline
                  </SteadyButton>
                </div>
              )}
              {state.errorFrom === "correction" && (
                <FitError message={state.error!} />
              )}
              {editable && (
                <p className="note" id={`${title}-correction-note`}>
                  Drag near the outline to correct; drag open space to pan.
                  Arrow keys nudge; [ and ] choose another point; Shift is
                  finer.
                </p>
              )}
              {navigable && (
                <div className="fit-outline-view-note">
                  <p className="note">{viewHint}</p>
                  <HelpToggle topic="outline view" help={outlineViewHelp} />
                </div>
              )}
              <HelpText help={outlineViewHelp}>{fitOutlineViewHelp}</HelpText>
            </div>
            <p className="note">
              {formatCount(visiblePoints.length)} /{" "}
              {formatCount(
                isClosed || imported ? maxOutlinePoints : maxStrokePoints,
              )}{" "}
              points ·{" "}
              {imported
                ? state.outline?.joined
                  ? "Closed by a straight segment · original model units"
                  : isClosed
                    ? "Closed source · original model units"
                    : openSource
                      ? "Open curve · original model units"
                      : state.pending
                        ? "Checking source closure and sampling"
                        : "Source not admitted"
                : closed
                  ? "Closed by a straight segment"
                  : "Open outline"}
            </p>
            {state.outline && (
              <p className="note" data-testid="source-sampling">
                Original sampled chord tolerance{" "}
                {formatNumber(state.outline.tolerance)} model units ·{" "}
                {formatCount(state.outline.evaluations)} evaluations: the
                outline admits the source and is the reference to correct,
                separate from the fit's error.
                {state.editing?.changed &&
                  " Corrections edit the polygon; this tolerance applies only to the original."}
              </p>
            )}
          </div>
          <div className="fit-controls fit-result-controls">
            <Field label="Total terms" help={fitTermsHelp}>
              <select
                value={state.count}
                onChange={(e) => {
                  setPlaying(false);
                  setProgress(1);
                  engine.current?.select(+e.target.value);
                }}
              >
                {Array.from({ length: 15 }, (_, i) => i + 2).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </Field>
            {state.errorFrom === "terms" && <FitError message={state.error!} />}
            {state.parameter && (
              <Field label="Fit parameter" help={fitParameterHelp}>
                <select
                  value={
                    state.editing?.changed ? "arc-length" : state.parameter
                  }
                  disabled={!!state.editing?.changed}
                  onChange={(e) => {
                    setPlaying(false);
                    setProgress(1);
                    engine.current?.reparameterize(
                      e.target.value as FitParameter,
                    );
                  }}
                >
                  <option value="source">The curve's own</option>
                  <option value="arc-length">Arc length</option>
                </select>
              </Field>
            )}
            <label className="fit-reference-choice">
              <input
                type="checkbox"
                checked={reference}
                onChange={(e) => setReference(e.target.checked)}
              />{" "}
              Show target outline in preview
            </label>
            {flightSettings}
            {state.fit && (
              <div className="fit-error-note">
                <p className="note" data-testid="fit-error">
                  {fitKind(state.fit, state.fitEdited)} ·{" "}
                  {state.fit.check.maxError === 0
                    ? "no error where checked."
                    : `error at most ${formatNumber(state.fit.check.maxError / state.fit.check.extent)} of the extent, RMS ${formatNumber(state.fit.check.rmsError / state.fit.check.extent)}.`}
                </p>
                <HelpToggle topic="fit error" help={errorHelp} />
              </div>
            )}
            <HelpText help={errorHelp}>{fitErrorHelp}</HelpText>
            <p className="note">
              Finite sums smooth corners and can overshoot.
            </p>
          </div>
          <p className="fit-feedback" role="status">
            {notice ||
              (openSource
                ? "Close the outline to fit this open curve."
                : state.fit
                  ? "Preview and error show the last completed fit."
                  : state.pending
                    ? "Fitting the closed outline…"
                    : "Draw your own shape or use the example leaf.")}
          </p>
          <div className="fit-notes">
            {onAdopt && (
              <p className="note">
                Adoption replaces your study with editable Fourier terms. A
                short offset is ready to show under Layers; reveal animation
                starts only when played.
              </p>
            )}
            <p className="note">
              Links and exports preserve the fitted study, never the raw
              outline. The reference and correction history are discarded when
              you leave.
            </p>
            {onShorten && (
              <p className="note">
                Smooth into a circle opens curves that smooth themselves with
                this loop shrinking by its curvature, keeping your study.
              </p>
            )}
            {onWeave && (
              <p className="note">
                Weave into lace opens hyperbolic lace with this loop mirrored
                into every tile, keeping your study.
              </p>
            )}
            {onRoots && (
              <p className="note">
                {fromRoot
                  ? "Follow its roots makes this loop the root journey’s source path; the journey keeps its other settings."
                  : "Follow its roots opens the root journey in the 4D notebook with this loop as the source path z, keeping your study."}
              </p>
            )}
          </div>
        </div>
        <section className="workspace-stage fit-stage">
          <div className="workspace-pair fit-panes">
            <section
              className="fit-pane fit-draft"
              aria-label="Outline input"
              data-view={JSON.stringify(inputView)}
            >
              <PaneHeading
                noun="outline"
                available={navigable && !outlineFlown}
                onFit={fitInput}
              >
                {state.editing?.changed
                  ? "1. Edited outline"
                  : imported
                    ? "1. Original curve"
                    : "1. Draw or try an example"}
              </PaneHeading>
              {outline()}
            </section>
            <section
              className="fit-pane fit-result"
              aria-label="Fitted preview"
              data-view={JSON.stringify(previewView)}
              aria-busy={state.pending}
            >
              <PaneHeading
                noun="preview"
                available={!!frame && !previewFlown}
                onFit={preview.home}
                action={
                  <SteadyButton
                    className="fit-match"
                    title="Show the same part of the plane as the outline"
                    unavailable={!frame || !navigable || previewFlown}
                    onClick={() =>
                      preview.setCamera(
                        cameraMatching(previewFrame.current, inputView),
                      )
                    }
                  >
                    Match outline
                  </SteadyButton>
                }
              >
                2. Find the shape in circles
              </PaneHeading>
              <div className="fit-player">
                <div
                  ref={art}
                  className="fit-art"
                  role="group"
                  aria-label="Fitted preview view"
                  tabIndex={frame ? 0 : undefined}
                  data-movable={frame ? "" : undefined}
                  data-zoom={preview.camera.zoom}
                  style={{
                    touchAction: atHome(preview.camera) ? "pan-y" : "none",
                  }}
                  onKeyDown={(e) => {
                    if (
                      !frame ||
                      previewFlown ||
                      e.metaKey ||
                      e.ctrlKey ||
                      e.altKey
                    )
                      return;
                    const pan: Record<string, [number, number]> = {
                      ArrowLeft: [40, 0],
                      ArrowRight: [-40, 0],
                      ArrowUp: [0, 40],
                      ArrowDown: [0, -40],
                    };
                    if (e.key === "Home") preview.home();
                    else if (e.key === "+" || e.key === "=")
                      preview.zoomBy(1.6);
                    else if (e.key === "-") preview.zoomBy(1 / 1.6);
                    else if (pan[e.key])
                      preview.setCamera((c) => ({
                        ...c,
                        x: c.x + pan[e.key][0],
                        y: c.y + pan[e.key][1],
                      }));
                    else return;
                    e.preventDefault();
                  }}
                  onPointerDown={(e) => {
                    if (!frame || previewFlown || e.button !== 0) return;
                    preview.gesture.current.down(e);
                    e.currentTarget.setPointerCapture(e.pointerId);
                    quiet.quiet();
                  }}
                  onPointerMove={(e) => {
                    const svg = art.current?.querySelector("svg");
                    const motion = preview.gesture.current.move(e);
                    if (motion && svg) {
                      e.preventDefault();
                      preview.follow(motion, svg);
                    }
                  }}
                  onPointerUp={(e) => preview.gesture.current.up(e)}
                  onPointerCancel={(e) => preview.gesture.current.up(e)}
                  onLostPointerCapture={(e) => preview.gesture.current.up(e)}
                >
                  {shown && (
                    <Plot
                      id="fit-artwork"
                      result={shown.result}
                      config={shown.config}
                      layers={layers!}
                      dark={theme.dark}
                      scheme={theme.scheme}
                      length={0.8}
                      reset={0}
                      framing={previewView}
                    />
                  )}
                  {reference && isClosed && outline(true)}
                  {request.root && shown && (
                    <svg
                      className="fit-reference"
                      viewBox={viewBoxOf(previewView)}
                      aria-hidden="true"
                      style={
                        {
                          "--outline-unit": `${(0.015 * (1000 / 6)) / previewView.scale}px`,
                        } as CSSProperties
                      }
                    >
                      <circle
                        className="fit-branch-point"
                        cx={request.root.zero.x}
                        cy={-request.root.zero.y}
                        r={6 / previewView.scale}
                      />
                    </svg>
                  )}
                </div>
                <div
                  className="fit-playback"
                  role="group"
                  aria-label="Preview playback"
                >
                  <button
                    type="button"
                    disabled={!frame || (!playing && !!flight.problem)}
                    onClick={() => {
                      if (playing) setPlaying(false);
                      else {
                        const p = progress === 1 ? 0 : progress;
                        setProgress(p);
                        clock.current = {
                          time: performance.now(),
                          progress: p,
                        };
                        if (flight.flown) flight.setActive(true);
                        setPlaying(true);
                      }
                    }}
                  >
                    {playing ? `Pause ${noun}` : `Play ${noun}`}
                  </button>
                  {flight.flown && (
                    <button
                      type="button"
                      className="fit-stop"
                      onClick={() => {
                        setPlaying(false);
                        setProgress(1);
                        flight.setActive(false);
                      }}
                    >
                      Stop {noun}
                    </button>
                  )}
                  <input
                    aria-label="Preview position"
                    type="range"
                    min="0"
                    max="1"
                    step="0.001"
                    value={progress}
                    // As in the notebooks, the scrubber rests while it plays,
                    // and a flight seeks once it has played.
                    disabled={
                      !frame ||
                      playing ||
                      (flight.motion === "path" && !flight.active)
                    }
                    onChange={(e) => {
                      setPlaying(false);
                      setProgress(+e.target.value);
                    }}
                  />
                </div>
              </div>
            </section>
          </div>
        </section>
        <footer
          className="workspace-footer fit-footer fit-footer-two"
          aria-label="Use the fitted loop"
        >
          <p className="fit-adopt-copy">
            <strong>Use the fitted loop</strong>
            {limitNote && (
              <span id={`${title}-limit-note`} className="fit-limit-note">
                {limitNote}
              </span>
            )}
            <span id={`${title}-adopt-note`}>
              {!onAdopt
                ? "Replaces the root journey’s source path."
                : onWeave || onShorten || onRoots
                  ? "Adopting replaces your study."
                  : "Replaces your current study."}
            </span>
          </p>
          <div className="fit-footer-actions">
            {onShorten && (
              <button
                type="button"
                className="fit-shorten"
                aria-describedby={
                  beyond
                    ? `${title}-limit-note ${title}-adopt-note`
                    : `${title}-adopt-note`
                }
                aria-busy={state.pending && !!state.frame}
                disabled={
                  !state.frame ||
                  state.pending ||
                  !!state.error ||
                  drawing ||
                  beyond
                }
                onClick={() => finish("shorten")}
              >
                Smooth into a circle
              </button>
            )}
            {onWeave && (
              <button
                type="button"
                className="fit-weave"
                aria-describedby={
                  beyond
                    ? `${title}-limit-note ${title}-adopt-note`
                    : `${title}-adopt-note`
                }
                aria-busy={state.pending && !!state.frame}
                disabled={
                  !state.frame ||
                  state.pending ||
                  !!state.error ||
                  drawing ||
                  beyond
                }
                onClick={() => finish("weave")}
              >
                Weave into lace
              </button>
            )}
            {onRoots && (
              <button
                type="button"
                className={onAdopt ? "fit-roots" : undefined}
                aria-describedby={
                  beyond
                    ? `${title}-limit-note ${title}-adopt-note`
                    : `${title}-adopt-note`
                }
                aria-busy={state.pending && !!state.frame}
                disabled={
                  !state.frame ||
                  state.pending ||
                  !!state.error ||
                  drawing ||
                  beyond
                }
                onClick={() => finish("roots")}
              >
                Follow its roots
              </button>
            )}
            {onAdopt && (
              <button
                type="button"
                aria-describedby={`${title}-adopt-note`}
                aria-busy={state.pending && !!state.frame}
                disabled={
                  !state.frame || state.pending || !!state.error || drawing
                }
                onClick={() => finish("adopt")}
              >
                Adopt fitted study
              </button>
            )}
          </div>
        </footer>
      </div>
    </dialog>
  );
}
