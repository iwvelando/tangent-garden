// The settings of a key-view flight over paired panes, shared by the complex
// loom, Draw a loop and the Mandelbrot and Julia planes: which panes fly, the
// path's style and easing, and its key views, each holding both panes. See
// pane-flight.ts.
import { Field } from "./Field";
import type { Help } from "./help";
import { KeyViewEasing, KeyViews } from "./KeyViews";
import {
  easedPath,
  pathStyles,
  withEase,
  type PathError,
  type PathStyle,
} from "./key-views";
import type { PairedKey, PairedPath, PaneKey } from "./pane-flight";
import { describeKey, planarPathHelp } from "./planar-path";

export function PairedFlightEditor<P extends string, V = PaneKey>({
  path,
  onChange,
  panes,
  panesHelp,
  drawn,
  onShow,
  help,
  problem,
  describeView = (view) => describeKey({ name: "", ...(view as PaneKey) }),
  returnLeg = false,
}: {
  path: PairedPath<P, V>;
  // Applied to the latest path, as a functional update.
  onChange: (change: (path: PairedPath<P, V>) => PairedPath<P, V>) => void;
  // Each pane's value and the words for it alone, in drawing order.
  panes: { value: P; label: string; noun: string }[];
  panesHelp: Help;
  // Both panes' views as the drawing shows them, or null while there are
  // none.
  drawn: () => PairedKey<P, V> | null;
  onShow: (key: PairedKey<P, V>) => void;
  help: Help;
  // Why the path can't fly, while it can't.
  problem: PathError | null;
  // One pane's view in words, for a key's hint.
  describeView?: (view: V) => string;
  // Whether Return to view 1 is offered: it appends the first view, every
  // pane of it.
  returnLeg?: boolean;
}) {
  const style =
    path.style === "smooth" ? planarPathHelp.smooth : planarPathHelp.steady;
  return (
    <>
      <Field label="Panes" help={panesHelp}>
        <select
          value={path.panes ?? "both"}
          onChange={(e) => {
            const value = e.currentTarget.value;
            onChange(({ panes: _, ...rest }) =>
              value === "both" ? rest : { ...rest, panes: value as P },
            );
          }}
        >
          <option value="both">Both panes</option>
          {panes.map((pane) => (
            <option key={pane.value} value={pane.value}>
              {pane.label} only
            </option>
          ))}
        </select>
      </Field>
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
            const style = e.currentTarget.value as PathStyle;
            onChange((p) => ({ ...p, style }));
          }}
        >
          {pathStyles.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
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
      <KeyViews<PairedKey<P, V>>
        keys={path.keys}
        onChange={(change) => onChange((p) => ({ ...p, keys: change(p.keys) }))}
        asFirst={({ leg: _, ...key }) => key as PairedKey<P, V>}
        describe={(key) =>
          panes
            .map((pane) => `${pane.noun} ${describeView(key[pane.value] as V)}`)
            .join("; ")
        }
        drawn={drawn}
        onShow={onShow}
        help={help}
        loop={returnLeg}
      />
      {/* Not an alert: Play stays unavailable while it stands. */}
      {problem && (
        <p className="field-error">
          {problem.field} {problem.message}
        </p>
      )}
    </>
  );
}
