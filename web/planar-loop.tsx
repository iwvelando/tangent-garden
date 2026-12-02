// The 2D notebook's loop check (see loop-check.ts), loaded only when a loop
// is played, since it draws with React's static renderer as export does.
import { renderToStaticMarkup } from "react-dom/server";
import { Plot, type Layers } from "./Plot";
import type { LineWeight } from "./line-weight";
import type { AnimationView } from "./animation";
import { loopRefusal } from "./loop-check";
import { exportBaseSize } from "./export-quality";

// Why the drawing at the end of a parameter animation, or a family's flight,
// is not the drawing at its start, or null when a loop can join them. A
// family's frames are drawn with their members, as export draws them. start and end are the
// frames at progress 0 and 1, drawn with these layers and line weight.
export function planarLoopGap(
  start: AnimationView,
  end: AnimationView,
  layers: Layers,
  weight: LineWeight,
  advice = " End each track one period after it starts, for example a from 0 to 2*pi in cos(t + a), or choose Back and forth.",
): Promise<string | null> {
  const draw = (view: AnimationView) =>
    renderToStaticMarkup(
      <Plot
        family={view.family}
        result={view.frame.result}
        config={view.frame.config}
        layers={layers}
        weight={weight}
        dark={false}
        length={view.length}
        animation={view}
        reset={0}
      />,
    );
  return loopRefusal(draw(start), draw(end), advice, exportBaseSize());
}
