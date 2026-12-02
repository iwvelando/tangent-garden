// The settings of a key-view flight over a standalone drawing, shared by
// the hyperbolic lace, the Apollonian garden and curve shortening: the
// path's style and easing, and its key views. See view-flight.ts.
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
import {
  asFirst,
  describeKey,
  planarPathHelp,
  type PlanarKeyView,
  type PlanarPath,
} from "./planar-path";

export function ViewFlightEditor({
  path,
  onChange,
  drawn,
  onShow,
  help,
  loop,
  problem,
}: {
  path: PlanarPath;
  // Applied to the latest path, as a functional update.
  onChange: (change: (path: PlanarPath) => PlanarPath) => void;
  // The drawing's view as a key view, or null while there is none.
  drawn: () => PlanarKeyView | null;
  onShow: (key: PlanarKeyView) => void;
  help: Help;
  // Whether the flight loops, which offers Return to view 1.
  loop: boolean;
  // Why the path can't fly, while it can't.
  problem: PathError | null;
}) {
  const style =
    path.style === "smooth" ? planarPathHelp.smooth : planarPathHelp.steady;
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
      <KeyViews<PlanarKeyView>
        keys={path.keys}
        onChange={(change) => onChange((p) => ({ ...p, keys: change(p.keys) }))}
        asFirst={asFirst}
        describe={describeKey}
        drawn={drawn}
        onShow={onShow}
        help={help}
        loop={loop}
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
