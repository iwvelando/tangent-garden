// The 4D notebook's key-view path editor: the shared key views, easing and
// leg times (../KeyViews.tsx), the path's style and each view's whole
// turns. A view holds the drawing's camera, and in paired views the second
// pane's too (./path.ts). Nothing here branches on an object's name.
import { Field } from "../Field";
import { withMore } from "../help";
import { easedPath, withEase } from "../key-views";
import { KeyViewEasing, KeyViews } from "../KeyViews";
import { describeTesseractView } from "./PhraseControls";
import { maxTurns, paneLabel } from "./phrase";
import {
  asFirst,
  flightHelp,
  keyFromDrawing,
  paneFlat,
  pathStyles,
  smoothLoopHelp,
  type PathStyle,
  type TesseractKeyView,
  type TesseractPath,
} from "./path";
import type { Config, View } from "./types";

export function TesseractFlightEditor({
  config,
  path,
  onChange,
  loop,
  drawn,
  onShow,
}: {
  config: Config;
  path: TesseractPath;
  // Applied to the latest path, as a functional update.
  onChange: (change: (path: TesseractPath) => TesseractPath) => void;
  loop: boolean;
  // Both panes' manual views, as the drawing shows them now.
  drawn: () => { view: View; diagramView: View };
  onShow: (key: TesseractKeyView) => void;
}) {
  // Turns are offered while a pane turns: a flat diagram never does.
  const turning =
    !paneFlat(config, "view") ||
    (config.mode === "paired" && !paneFlat(config, "diagram"));
  const style =
    path.style === "smooth"
      ? loop
        ? withMore(flightHelp.smooth, smoothLoopHelp)
        : flightHelp.smooth
      : flightHelp.steady;
  return (
    <>
      <Field
        label="Path"
        help={
          path.ease && path.easingFactor !== 0
            ? easedPath(style, path.easingFactor)
            : style
        }
      >
        <select
          value={path.style}
          onChange={(e) => {
            const style = e.target.value as PathStyle;
            onChange((p) => ({ ...p, style }));
          }}
        >
          {pathStyles.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
      </Field>
      <KeyViewEasing
        checked={path.ease ?? false}
        onChange={(ease) => onChange((p) => withEase(p, ease))}
        factor={path.easingFactor}
        onFactorChange={(easingFactor) =>
          onChange((p) => ({ ...p, easingFactor }))
        }
      />
      <KeyViews
        keys={path.keys}
        onChange={(change) => onChange((p) => ({ ...p, keys: change(p.keys) }))}
        asFirst={asFirst}
        // In paired views, each pane by its caption.
        describe={(key) =>
          key.companion && config.mode === "paired"
            ? `${paneLabel(config, "view")}: ${describeTesseractView(key)}; ${paneLabel(config, "companionView")}: ${describeTesseractView({ ...key.companion, turns: 0 })}`
            : describeTesseractView(key)
        }
        fields={
          turning
            ? (key, k, change) => (
                <Field
                  label="Turns"
                  help={k === 1 ? flightHelp.turns : undefined}
                  topic={`view ${k + 1} turns`}
                >
                  <input
                    aria-label={`View ${k + 1} turns`}
                    type="number"
                    min={-maxTurns}
                    max={maxTurns}
                    step="1"
                    value={Number.isNaN(key.turns) ? "" : key.turns}
                    onChange={(e) => {
                      const turns = e.target.valueAsNumber;
                      change((old) => ({ ...old, turns }));
                    }}
                  />
                </Field>
              )
            : undefined
        }
        drawn={() => {
          const { view, diagramView } = drawn();
          return keyFromDrawing(config, view, diagramView);
        }}
        keep={(old, view) => ({ ...view, turns: old.turns })}
        onShow={onShow}
        help={flightHelp.keys}
        loop={loop}
      />
    </>
  );
}
