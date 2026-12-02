// Draw a loop's key-view flight: the outline's and the preview's views at
// each key, flown over the preview's 10-second timeline, beside the circles
// or alone over the completed preview. Views are kept about the fixed drawing
// window rather than the panes' own frames, which refits, edits and Fit
// replace, so nothing but the reader moves a recorded view. Nothing here is
// saved: the drawing dialog is transient. See pane-flight.ts and
// mathematics.md#key-view-flights-over-paired-panes.
import { useState } from "react";
import {
  cameraMatching,
  drawingWindow,
  paneView,
  type PaneFrame,
} from "./fit-view";
import { tiered } from "./help";
import { maxKeys } from "./key-views";
import {
  flies,
  paneCamera,
  paneFlight,
  pairedFlightError,
  type PairedKey,
  type PairedPath,
  type PaneKey,
} from "./pane-flight";

export type FitPane = "outline" | "preview";
export type FitPath = PairedPath<FitPane>;
export type FitKeyView = PairedKey<FitPane>;
export const fitPanes: FitPane[] = ["outline", "preview"];
// A view zooms relative to the 6-unit drawing window, within the
// smallest and largest outlines the fit admits, with room to spare.
export const fitZoomRange: [number, number] = [1e-6, 1e6];
const paneLabel: Record<FitPane, string> = {
  outline: "outline",
  preview: "preview",
};

// A pane's view as a key: the point at its middle and its zoom about the
// drawing window.
export const fitKey = (view: PaneFrame): PaneKey => ({
  x: view.cx,
  y: view.cy,
  zoom: view.scale / drawingWindow.scale,
});
// A key's view, with the span of the frame the pane draws in, so lengths
// sized from it stay as the pane draws them.
export const keyView = (key: PaneKey, frame: PaneFrame): PaneFrame => ({
  ...paneView(drawingWindow, paneCamera(key, drawingWindow)),
  span: frame.span,
});
// The camera that shows a key's view from the pane's frame, for Show.
export const keyCamera = (key: PaneKey, frame: PaneFrame) =>
  cameraMatching(frame, keyView(key, frame));

export const fitFlightHelp = {
  motion: tiered(
    "Draw the fit with its circles, or fly the panes over the finished preview.",
    "Either plays over the preview's 10 seconds; each leg of a flight takes its share by its leg time. Outline editing and fitting are unchanged.",
  ),
  camera: tiered(
    "Hold your views, or fly the panes through your key views as the circles turn.",
    "Both stand at one progress. Stop returns each pane to its own view.",
  ),
  panes: tiered(
    "Which panes fly. A pane that doesn't fly keeps its own view.",
    "Every key view records both panes, so you can change this without recording again. Show sets only the panes that fly. The outline can't be edited while it flies.",
  ),
  keys: tiered(
    `Up to ${maxKeys} views, each of both panes. To adjust one, show it, move the panes, and set it again.`,
    "Refits, corrections and Fit leave recorded views where they are in the plane. Views are kept only while this dialog is open.",
  ),
};

export function useFitFlight() {
  const [path, setPath] = useState<FitPath>({ style: "steady", keys: [] });
  const [motion, setMotion] = useState<"circles" | "path">("circles");
  const [camera, setCamera] = useState<"hold" | "path">("hold");
  // While a flight shows: from Play until Stop or a new fit.
  const [active, setActive] = useState(false);
  const flown = motion === "path" || camera === "path";
  const problem = flown
    ? pairedFlightError(
        path,
        fitPanes.filter((pane) => flies(path, pane)),
        fitZoomRange,
        paneLabel,
      )
    : null;
  const showing = active && flown && !problem;
  return {
    path,
    setPath,
    motion,
    setMotion,
    camera,
    setCamera,
    active,
    setActive,
    flown,
    problem,
    // Whether a pane takes the flight's view now.
    flying: (pane: FitPane) => showing && flies(path, pane),
    // A pane's view at progress p, drawn in its frame.
    view: (pane: FitPane, frame: PaneFrame, p: number) => ({
      ...paneView(drawingWindow, paneFlight(path, pane, drawingWindow, p)),
      span: frame.span,
    }),
  };
}
