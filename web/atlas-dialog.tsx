// The atlas dialog's shell, shared by the planar (AtlasPreview.tsx), 3D
// (spatial/AtlasPreview.tsx) and 4D (tesseract/AtlasPreview.tsx) atlases: a
// standalone workspace (Workspace.tsx, docs/architecture.md) whose bar holds
// Cancel atlas and the grid/variant tabs, whose panel holds the settings and
// whose stage shows the grid or the inspected variant; keyboard movement
// between cells; and the range fields with their scalar evaluation.
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import type { AtlasAxis, AtlasRanges } from "./atlas-queue";
import { atlasRangeHelp, atlasWholeRangeHelp } from "./atlas";
import {
  emptyPath,
  maxPathStops,
  pathError,
  removeStop,
  stepSeconds,
  type AtlasPath,
} from "./atlas-path";
import type { EngineClient } from "./engine-client";
import { CheckSetting, Field, FieldErrorContext } from "./Field";
import type { JourneyVia } from "./JourneyContext";
import type { useQuietFocus } from "./quiet-focus";
import { ScalarInput, ScalarStatus, type ScalarState } from "./ScalarInput";
import {
  CameraFlight,
  WorkspaceHeader,
  useWorkspaceViewport,
} from "./Workspace";

export type AtlasTab = "grid" | "variant";

// Open as a modal over an inert page and focus Cancel atlas. On a phone the
// shell fits the visual viewport above the keyboard, revealing a focused
// field in its own scroll, and the page behind keeps its place.
export function useAtlasModal(
  dialog: RefObject<HTMLDialogElement | null>,
  back: RefObject<HTMLButtonElement | null>,
  via: JourneyVia,
  quiet: ReturnType<typeof useQuietFocus>,
) {
  useWorkspaceViewport(dialog);
  useEffect(() => {
    if (via === "pointer") quiet.onPointerDown();
    dialog.current!.showModal();
    quiet.quiet();
    back.current!.focus();
  }, []);
}

// The grid and variant tabs: the variant tab exists once a cell is selected,
// the grid keeps where it was scrolled (its own region when split, the
// dialog when stacked), and focus follows the shown tab.
export function useAtlasTabs(
  dialog: RefObject<HTMLDialogElement | null>,
  selected: boolean,
  quiet: ReturnType<typeof useQuietFocus>,
) {
  const [tab, setTab] = useState<AtlasTab>("grid");
  const gridScroll = useRef({ dialog: 0, region: 0 });
  const buttons = useRef<Partial<Record<AtlasTab, HTMLButtonElement | null>>>(
    {},
  );
  const region = () =>
    dialog.current?.querySelector<HTMLElement>(".atlas-grid-scroll");
  const remember = () => {
    gridScroll.current = {
      dialog: dialog.current?.scrollTop ?? 0,
      region: region()?.scrollTop ?? 0,
    };
  };
  const activate = (next: AtlasTab) => {
    if (next === tab || (next === "variant" && !selected)) return;
    if (tab === "grid") remember();
    setTab(next);
  };
  // Selecting a cell shows its variant from wherever the grid was scrolled.
  const showVariant = () => {
    remember();
    setTab("variant");
  };
  useLayoutEffect(() => {
    if (tab === "variant" && !selected) {
      gridScroll.current = { dialog: 0, region: 0 };
      setTab("grid");
    }
  }, [tab, selected]);
  useLayoutEffect(() => {
    quiet.quiet();
    buttons.current[tab]?.focus({ preventScroll: true });
    if (!dialog.current) return;
    const grid = tab === "grid";
    dialog.current.scrollTop = grid ? gridScroll.current.dialog : 0;
    const cells = region();
    if (grid && cells) cells.scrollTop = gridScroll.current.region;
  }, [tab]);
  return { tab, activate, showVariant, buttons };
}

export function AtlasTabs({
  id,
  tab,
  selected,
  buttons,
  activate,
}: {
  id: string;
  tab: AtlasTab;
  selected: boolean;
  buttons: ReturnType<typeof useAtlasTabs>["buttons"];
  activate: (tab: AtlasTab) => void;
}) {
  return (
    <div className="atlas-tabs" role="tablist" aria-label="Atlas views">
      {(["grid", "variant"] as const).map((key) => (
        <button
          key={key}
          ref={(button) => {
            buttons.current[key] = button;
          }}
          type="button"
          role="tab"
          id={`${id}-${key}-tab`}
          aria-controls={`${id}-${key}-panel`}
          aria-selected={tab === key}
          tabIndex={tab === key ? 0 : -1}
          disabled={key === "variant" && !selected}
          onClick={() => activate(key)}
          onKeyDown={(event) => {
            const keys: AtlasTab[] = selected ? ["grid", "variant"] : ["grid"];
            const index = keys.indexOf(key);
            const target =
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? keys.length - 1
                  : event.key === "ArrowRight"
                    ? (index + 1) % keys.length
                    : event.key === "ArrowLeft"
                      ? (index + keys.length - 1) % keys.length
                      : null;
            if (target === null) return;
            event.preventDefault();
            activate(keys[target]);
          }}
        >
          {key === "grid" ? "Atlas grid" : "Selected variant"}
        </button>
      ))}
    </div>
  );
}

// The atlas's workspace (docs/architecture.md, Standalone workspace shell),
// as JourneyLayout is a journey's. The bar: Cancel atlas, what the atlas
// is, and the views, so switching never moves them. The panel: the intro
// and Parameter pair (the lead, before the grid when stacked), then the
// rest of the settings. The stage: the grid, in a region that alone scrolls
// its cells, beneath what choosing a cell does and with any path beside or
// beneath it; or the inspected variant, a single drawing at its proportions
// (`aspect`) with its values and notes. The footer: Adopt variant.
export function AtlasLayout({
  dialog,
  className,
  titleId,
  eyebrow,
  title,
  back,
  tabs,
  tabsId,
  selected,
  onCancel,
  onPointerDown,
  onKeyDownCapture,
  lead,
  settings,
  choice,
  grid,
  path,
  size,
  cellAspect = 1000 / 760,
  inspection,
  adopt,
  flight,
}: {
  dialog: RefObject<HTMLDialogElement | null>;
  className?: string;
  titleId: string;
  eyebrow: ReactNode;
  title: ReactNode;
  back: ReactNode;
  tabs: ReturnType<typeof useAtlasTabs>;
  tabsId: string;
  selected: boolean;
  onCancel: () => void;
  onPointerDown: () => void;
  onKeyDownCapture: () => void;
  lead: ReactNode;
  settings: ReactNode;
  choice: ReactNode;
  grid: ReactNode;
  path: ReactNode;
  size: number;
  // A cell's drawing, its width over its height.
  cellAspect?: number;
  // The inspected variant: its drawing's proportions, the drawing (or what
  // stands for it while it computes), its values and notes, and where its
  // key-view flight's player goes, after the figure.
  inspection: {
    aspect: number;
    busy: boolean;
    art: ReactNode;
    notes: ReactNode;
    player?: (host: HTMLDivElement | null) => void;
  } | null;
  // Where the inspection's key-view flight offers its settings, in the
  // panel while the variant shows (CameraFlight).
  flight?: (host: HTMLDivElement | null) => void;
  adopt: ReactNode;
}) {
  const panel = (key: AtlasTab) => ({
    role: "tabpanel",
    id: `${tabsId}-${key}-panel`,
    "aria-labelledby": `${tabsId}-${key}-tab`,
    hidden: tabs.tab !== key,
  });
  return (
    <dialog
      ref={dialog}
      className={`workspace atlas${className ? ` ${className}` : ""}`}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      onPointerDown={onPointerDown}
      onKeyDownCapture={onKeyDownCapture}
    >
      <WorkspaceHeader
        back={back}
        eyebrow={eyebrow}
        title={title}
        titleId={titleId}
      >
        <AtlasTabs
          id={tabsId}
          tab={tabs.tab}
          selected={selected}
          buttons={tabs.buttons}
          activate={tabs.activate}
        />
      </WorkspaceHeader>
      <div className="workspace-body atlas-body">
        <div className="workspace-panel atlas-controls">
          <div className="workspace-lead atlas-lead">{lead}</div>
          {settings}
          {flight && (
            <CameraFlight hidden={tabs.tab !== "variant" || !inspection}>
              <div ref={flight} />
            </CameraFlight>
          )}
        </div>
        <section {...panel("grid")} className="workspace-stage atlas-grid-view">
          <div className="atlas-grid-heading">{choice}</div>
          <div className="atlas-grid-area">
            <div
              className="atlas-grid-scroll"
              style={
                {
                  "--cells": size,
                  "--cell-aspect": cellAspect,
                } as CSSProperties
              }
            >
              {grid}
            </div>
            {path}
          </div>
        </section>
        <section {...panel("variant")} className="workspace-stage">
          {inspection && (
            <div
              className="workspace-figure atlas-inspection"
              role="region"
              aria-label="Full-quality inspection"
              aria-busy={inspection.busy}
              data-wide={inspection.aspect > 2 || undefined}
            >
              <div
                className="workspace-view"
                style={{ "--view-aspect": inspection.aspect } as CSSProperties}
              >
                {inspection.art}
              </div>
              <div className="workspace-notes">{inspection.notes}</div>
            </div>
          )}
          {inspection?.player && (
            <div className="atlas-player" ref={inspection.player} />
          )}
        </section>
        {tabs.tab === "variant" && (
          <div className="workspace-footer atlas-footer">{adopt}</div>
        )}
      </div>
    </dialog>
  );
}

// Arrow keys move between valid cells, Home and End to the first and last.
export function atlasCellKeyDown(
  event: KeyboardEvent<HTMLButtonElement>,
  index: number,
  size: number,
) {
  const step =
    event.key === "ArrowRight"
      ? 1
      : event.key === "ArrowLeft"
        ? -1
        : event.key === "ArrowDown"
          ? size
          : event.key === "ArrowUp"
            ? -size
            : 0;
  if (!step && event.key !== "Home" && event.key !== "End") return;
  event.preventDefault();
  const buttons = event.currentTarget
    .closest(".atlas-grid")!
    .querySelectorAll<HTMLButtonElement>(".atlas-cell > button");
  let target =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? buttons.length - 1
        : index + step;
  const direction = step || (event.key === "Home" ? 1 : -1);
  while (target >= 0 && target < buttons.length) {
    if (!buttons[target].disabled) {
      buttons[target].focus();
      break;
    }
    target += direction;
  }
}

// Range expressions resolve through the atlas's own worker. An edit cancels
// the grid at once and holds Generate for a typing pause.
export function useAtlasRanges(cancel: () => void) {
  const client = useRef<EngineClient | null>(null);
  const generation = useRef(0);
  const [scalars, setScalars] = useState<Record<string, ScalarState>>({});
  const [editing, setEditing] = useState(false);
  const editTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const status = useMemo(
    () => ({
      client,
      generation,
      track: () => {},
      report: (id: string, value: ScalarState | null) =>
        setScalars((previous) => {
          const next = { ...previous };
          if (value) next[id] = value;
          else delete next[id];
          return next;
        }),
    }),
    [],
  );
  useEffect(() => () => clearTimeout(editTimer.current), []);
  const edit = () => {
    cancel();
    setEditing(true);
    clearTimeout(editTimer.current);
    editTimer.current = setTimeout(() => setEditing(false), 300);
  };
  // A pair change drops outstanding evaluations and their drafts.
  const forget = () => {
    generation.current++;
    setScalars({});
  };
  return {
    client,
    generation,
    status,
    editing,
    edit,
    forget,
    pending: Object.values(scalars).some((s) => s.pending),
    invalid: Object.values(scalars).find((s) => s.error),
  };
}

export function AtlasRangeFields({
  pairKey,
  axes,
  ranges,
  setRanges,
  failure,
  scalars,
}: {
  pairKey: string;
  axes: readonly AtlasAxis[];
  ranges: AtlasRanges;
  setRanges: (change: (previous: AtlasRanges) => AtlasRanges) => void;
  failure: { label: string; message: string } | null;
  scalars: ReturnType<typeof useAtlasRanges>;
}) {
  return (
    <ScalarStatus.Provider value={scalars.status}>
      <FieldErrorContext.Provider
        value={{
          ...failure,
          message: failure?.message ?? "",
          claim: () => {},
          touch: () => {},
        }}
      >
        <div
          className="atlas-ranges"
          key={pairKey}
          onChangeCapture={scalars.edit}
        >
          {axes.map(({ key, label, integer }) => (
            <div className="pair" key={key}>
              {([0, 1] as const).map((index) => {
                const name = `${label} ${index === 0 ? "from" : "to"}`;
                return (
                  <Field
                    key={index}
                    label={name}
                    help={
                      index !== 0
                        ? undefined
                        : integer
                          ? atlasWholeRangeHelp
                          : atlasRangeHelp
                    }
                  >
                    <ScalarInput
                      name={name}
                      value={ranges[key][index]}
                      onChange={(value) =>
                        setRanges((previous) => {
                          const pair = [...previous[key]] as [number, number];
                          pair[index] = value;
                          return { ...previous, [key]: pair };
                        })
                      }
                    />
                  </Field>
                );
              })}
            </div>
          ))}
        </div>
      </FieldErrorContext.Provider>
    </ScalarStatus.Provider>
  );
}

// What activating a cell does: open its full-quality variant, or add it to
// a path (../atlas-path.ts). Planning is offered only when the pair's
// parameters are phrase parameters; otherwise the reason shows beneath.
export type AtlasChoice = "inspect" | "path";
export function AtlasChoiceGroup({
  choice,
  setChoice,
  refusal,
}: {
  choice: AtlasChoice;
  setChoice: (choice: AtlasChoice) => void;
  refusal: string | null;
}) {
  const name = useId();
  return (
    <>
      <div
        className="notebook-mode atlas-choice"
        role="radiogroup"
        aria-label="Choosing a cell"
      >
        {(
          [
            ["inspect", "Inspect a variant"],
            ["path", "Plan a path"],
          ] as const
        ).map(([value, label]) => (
          <label key={value}>
            <input
              type="radio"
              name={name}
              aria-label={label}
              checked={choice === value}
              disabled={value === "path" && !!refusal}
              onChange={() => setChoice(value)}
            />
            {label}
          </label>
        ))}
      </div>
      {refusal && <p className="note atlas-choice-note">{refusal}</p>}
    </>
  );
}

// A path's stops beside its grid, until a range, pair or size edit
// regenerates the cells.
export function useAtlasPath() {
  const [choice, setChoice] = useState<AtlasChoice>("inspect");
  const [path, setPath] = useState<AtlasPath>(emptyPath);
  return {
    choice,
    setChoice,
    path,
    setPath,
    clear: () => setPath((p) => (p.stops.length ? { ...p, stops: [] } : p)),
  };
}
// The 1-based stops a cell stands for, for its caption.
export const stopsAt = (path: AtlasPath, index: number) =>
  path.stops.flatMap((stop, i) => (stop === index ? [i + 1] : []));
export const pathCellLabel = (path: AtlasPath, index: number, size: number) => {
  const stops = stopsAt(path, index);
  return `Add row ${Math.floor(index / size) + 1}, column ${(index % size) + 1} to the path${stops.length ? ` (${stops.length === 1 ? "stop" : "stops"} ${stops.join(", ")})` : ""}`;
};
export const atlasPathHelp = {
  seconds: "Each move's duration, 0.1–300 seconds, eased in and out.",
  closed: "Adds a last move back, so a loop closes exactly.",
};

export function AtlasPathPanel({
  path,
  setPath,
  cells,
  axes,
  describe,
  blocked,
  onAnimate,
}: {
  path: AtlasPath;
  setPath: (change: (path: AtlasPath) => AtlasPath) => void;
  cells: readonly { values: [number, number]; frame?: unknown }[];
  axes: readonly AtlasAxis[];
  // A cell's values, as its caption shows them.
  describe: (index: number) => string;
  blocked: boolean;
  onAnimate: () => void;
}) {
  const error = pathError(path, cells);
  const ends = path.stops.length >= 2 && path.stops[0] === path.stops.at(-1);
  const whole = axes.filter((a) => a.integer).map((a) => a.symbol);
  return (
    <section className="atlas-path" aria-label="Path">
      <h3>Path</h3>
      {path.stops.length ? (
        <ol className="atlas-path-stops">
          {path.stops.map((index, i) => (
            <li key={i}>
              <span>
                Stop {i + 1} · {describe(index)}
              </span>
              <button
                type="button"
                aria-label={`Remove stop ${i + 1}`}
                onClick={() => setPath((p) => removeStop(p, i))}
              >
                Remove
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <p className="note">Choose cells in the order to visit them.</p>
      )}
      {path.stops.length >= maxPathStops && (
        <p className="note">A path holds at most {maxPathStops} stops.</p>
      )}
      {whole.length > 0 && (
        <p className="note atlas-path-whole">
          Between stops, {whole.join(" and ")} sweep
          {whole.length === 1 ? "s" : ""} through fractional values: genuine
          curves that generally do not close. Only the stops are whole.
        </p>
      )}
      <CheckSetting
        label="Return to the first stop"
        topic="Return to the first stop"
        help={atlasPathHelp.closed}
        checked={ends || path.closed}
        disabled={ends}
        onChange={(closed) => setPath((p) => ({ ...p, closed }))}
      />
      <Field label="Seconds per step" help={atlasPathHelp.seconds}>
        <input
          type="number"
          min={stepSeconds[0]}
          max={stepSeconds[1]}
          step="any"
          value={Number.isNaN(path.seconds) ? "" : path.seconds}
          onChange={(e) => {
            const seconds = e.target.valueAsNumber;
            setPath((p) => ({ ...p, seconds }));
          }}
        />
      </Field>
      {path.stops.length > 0 && error && (
        <p className="note" role="status">
          {error}
        </p>
      )}
      <div className="atlas-path-actions">
        <button
          type="button"
          disabled={!path.stops.length}
          onClick={() => setPath((p) => ({ ...p, stops: [] }))}
        >
          Clear path
        </button>
        <button type="button" disabled={blocked || !!error} onClick={onAnimate}>
          Animate this path
        </button>
      </div>
    </section>
  );
}

// A cell's place in the path: a badge in its caption's corner, which never
// changes the cell's height. The cell's own name says it to assistive
// technology (pathCellLabel).
export function PathStops({ stops }: { stops: number[] }) {
  if (!stops.length) return null;
  return (
    <span className="atlas-stops" aria-hidden="true">
      {stops.join(", ")}
    </span>
  );
}

// After a path is adopted, playing it is the next step. Focus returns to
// the atlas button as after any adoption, and the notebook's animation
// section opens. Whenever its Play button is enabled (it waits for the
// adopted study's frame, the previous study's can be enabled before that,
// and the adopted study's layout can move it), it takes focus after keyboard
// use, or else comes into view: iOS would ring a focus moved after a tap.
// This stops once the reader taps, types or scrolls, or after ten seconds.
export function focusPlayWhenReady(from: HTMLElement | null, via: JourneyVia) {
  const root = from?.closest(".app");
  if (!from || !root) return;
  // As from the header's Animation button (AnimationButton.tsx).
  const section = root.querySelector<HTMLDetailsElement>(
    ".animation-section > details[id]",
  );
  if (section) section.open = true;
  const play = () =>
    [...root.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent === "Play animation" && b.checkVisibility(),
    );
  const check = () => {
    const button = play();
    if (!button || button.disabled) return;
    if (via === "keyboard") {
      if (document.activeElement !== button) button.focus();
      return;
    }
    // Clear of the phone's sticky notebook navigation, too.
    const { top, bottom } = button.getBoundingClientRect();
    if (top < innerHeight * 0.15 || bottom > innerHeight)
      button.scrollIntoView({ block: "center" });
  };
  const done = () => {
    observer.disconnect();
    clearTimeout(timer);
    for (const type of stops) document.removeEventListener(type, done, true);
  };
  // The reader's own input, including scrolling, ends it.
  const stops = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
  const observer = new MutationObserver(check);
  observer.observe(root, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["disabled"],
  });
  const timer = setTimeout(done, 10_000);
  for (const type of stops) document.addEventListener(type, done, true);
  requestAnimationFrame(check);
}
