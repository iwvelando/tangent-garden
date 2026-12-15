// The drum turning: the view through its slits, the plan and the flat
// pictures, all at one moment, and the player beneath. Only this part draws
// again as the drum turns.
import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type Ref,
} from "react";
import { Field } from "../Field";
import { liveReadout, readout } from "../number-format";
import { ProgressSlider } from "../ProgressSlider";
import { revealDrawing } from "../revealDrawing";
import type { PlotPalette } from "../palette";
import { Flat, Mark, Plan } from "./Figures";
import {
  pictureAt,
  throughSlits,
  turnedAt,
  turnsAt,
  zoetropeHelp,
  type ZoetropeBuild,
  type ZoetropeShow,
  type ZoetropeStudy,
} from "./model";
import { createObserver, type Inks, type Observer } from "./observer";

const turn = 2 * Math.PI;
// A drag drawn live asks for the pictures at this many pixels tall: a
// closer view on a large sharp screen.
const livePixels = 2000;
const names: [ZoetropeShow, string][] = [
  ["slits", "Through the slits"],
  ["closer", "Up close"],
  ["above", "From above"],
  ["flat", "Laid flat"],
];

// Where the drum stands, for a still: its angle, which way it last went,
// and the picture straight ahead.
export type Standing = { turned: number; clockwise: boolean; ahead: number };
export type StageHandle = { standing: () => Standing; pause: () => void };

export function Stage({
  ref,
  b,
  period,
  study,
  held,
  inks,
  palette,
  accent,
  ready,
  reason,
  speedValid,
  playing,
  setPlaying,
  exporting,
  cancelExport,
  present,
}: {
  ref: Ref<StageHandle>;
  b?: ZoetropeBuild;
  period: number;
  study: ZoetropeStudy;
  held: boolean;
  inks: Inks;
  palette: PlotPalette;
  accent: string;
  ready: boolean;
  // Why there is no drum, when there is none.
  reason?: string;
  speedValid: boolean;
  playing: boolean;
  setPlaying: (on: boolean) => void;
  exporting: boolean;
  cancelExport: () => void;
  present: (change: Partial<ZoetropeStudy>) => void;
}) {
  const { clockwise, speed, show } = study,
    through = throughSlits(show),
    closer = show === "closer";
  const count = b?.drum.count ?? study.drum.count;
  const view = useRef<HTMLDivElement>(null),
    playback = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    observer = useRef<Observer | null>(null);
  const [failed, setFailed] = useState<string>();
  // Away from the start once the drum has been turned; Stop brings it back.
  const [moved, setMoved] = useState(false);
  const home = b ? turnedAt(0, b.drum, clockwise) : 0;
  const [turned, setTurned] = useState(home);
  // The same as it was last drawn, and which way it last went.
  const at = useRef({ turned: home, clockwise });
  // A push by hand: radians a second, coasting to rest.
  const push = useRef(0);
  const [coasting, setCoasting] = useState(false);
  const running = (playing || coasting) && !!b;
  const ahead = b ? pictureAt(b, turned, at.current.clockwise) : 0;

  const place = (to: number, way: boolean) => {
    at.current = { turned: to, clockwise: way };
    setTurned(to);
  };
  // A drum still at its start stays there as its count or direction
  // changes; one that has been turned keeps its angle. Before painting, so
  // that nothing is drawn, or pressed, between the two.
  useLayoutEffect(() => {
    if (!moved && b) place(home, clockwise);
  }, [home, moved, !!b]);

  useEffect(() => {
    try {
      observer.current = createObserver(canvas.current!);
    } catch (e) {
      setFailed((e as Error).message);
    }
    return () => {
      observer.current?.dispose();
      observer.current = null;
    };
  }, []);
  useEffect(() => {
    if (!b || !observer.current) return;
    try {
      observer.current.load(b, inks, livePixels);
      setFailed(undefined);
    } catch (e) {
      setFailed((e as Error).message);
    }
  }, [b, inks]);
  const draw = (from: number, to: number) =>
    observer.current?.draw({
      from,
      to,
      clockwise: at.current.clockwise,
      held,
      closer,
      room: palette.bg,
    });
  // Every change but a turning drum's own, which draws as it moves.
  const drawn = useRef(NaN);
  useEffect(() => {
    if (!through) return;
    if (drawn.current !== at.current.turned)
      draw(at.current.turned, at.current.turned);
    drawn.current = NaN;
  });
  useEffect(() => {
    const el = canvas.current!;
    const sized = new ResizeObserver(() => latest.current.redraw());
    sized.observe(el);
    return () => sized.disconnect();
  }, []);

  // To an angle, going the way the turn goes.
  const move = (to: number) => {
    const from = at.current.turned;
    if (to !== from) at.current.clockwise = to < from;
    at.current.turned = to;
    setMoved(true);
    if (through) {
      draw(from, to);
      drawn.current = to;
    }
    setTurned(to);
  };
  const latest = useRef({ move, redraw: () => {} });
  latest.current = {
    move,
    redraw: () => draw(at.current.turned, at.current.turned),
  };
  const pace = useRef(0);
  pace.current = (clockwise ? -1 : 1) * turn * speed;
  useEffect(() => {
    if (!running) return;
    let last: number | null = null,
      frame = 0;
    const tick = (now: number) => {
      if (last !== null) {
        // A frame's timestamp can precede the last; and a stalled page
        // skips time rather than blurring a whole turn.
        const dt = Math.min(0.1, Math.max(0, now - last) / 1000);
        const rate = playing ? pace.current : push.current;
        latest.current.move(at.current.turned + dt * rate);
        if (!playing) {
          push.current *= Math.exp(-dt / 3);
          if (Math.abs(push.current) < 0.05) setCoasting(false);
        }
      }
      last = now;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [running, playing]);

  const pause = () => {
    setPlaying(false);
    setCoasting(false);
  };
  const stop = () => {
    pause();
    setMoved(false);
  };
  useImperativeHandle(ref, () => ({
    standing: () => ({ ...at.current, ahead }),
    pause,
  }));

  // Turns since the start, and the share of the one it is in. A hair under
  // a whole turn is the turn.
  const turns = b ? turnsAt(turned, b.drum, clockwise) : 0;
  const whole = Math.floor(turns + 1e-9),
    progress = Math.max(0, turns - whole);
  // As if the drum had turned there the way Play turns it, so that a place
  // on the slider always shows the same picture.
  const seek = (share: number) => {
    if (!b || exporting) return;
    pause();
    setMoved(true);
    place(
      turnedAt(whole + Math.min(share, 1 - 1e-6), b.drum, clockwise),
      clockwise,
    );
  };

  // Turning it by hand: the near side follows the finger, and keeps going.
  const grip = useRef<{ id: number; x: number; t: number; v: number } | null>(
    null,
  );
  const hold = {
    onPointerDown: (e: PointerEvent<HTMLCanvasElement>) => {
      if (!b || !observer.current || exporting || e.button !== 0) return;
      grip.current = { id: e.pointerId, x: e.clientX, t: e.timeStamp, v: 0 };
      pause();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* uncaptured */
      }
    },
    onPointerMove: (e: PointerEvent<HTMLCanvasElement>) => {
      const g = grip.current;
      if (!g || g.id !== e.pointerId || !observer.current) return;
      const by = observer.current.radians(e.clientX - g.x, closer),
        dt = Math.max(1, e.timeStamp - g.t) / 1000;
      g.v = 0.6 * (by / dt) + 0.4 * g.v;
      g.x = e.clientX;
      g.t = e.timeStamp;
      if (by) move(at.current.turned + by);
    },
    onPointerUp: (e: PointerEvent<HTMLCanvasElement>) => {
      const g = grip.current;
      if (!g || g.id !== e.pointerId) return;
      grip.current = null;
      if (e.timeStamp - g.t > 80 || Math.abs(g.v) < 0.3) return;
      push.current = Math.max(-2 * turn, Math.min(2 * turn, g.v));
      setCoasting(true);
    },
    onPointerCancel: () => {
      grip.current = null;
    },
    onKeyDown: (e: KeyboardEvent<HTMLCanvasElement>) => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!b || exporting || (step === undefined && e.key !== "Home")) return;
      e.preventDefault();
      if (step === undefined) stop();
      else {
        pause();
        setMoved(true);
        place(
          turnedAt(turns + step / b.drum.count, b.drum, clockwise),
          clockwise,
        );
      }
    },
  };

  const canPlay = ready && !!b && speedValid;
  const message = reason ?? (b ? undefined : "Working out the drum…");
  const figure = b && { b, turned, ahead, palette, inks, accent };
  return (
    <section className="workspace-stage" aria-label="The zoetrope">
      <div className="workspace-figure">
        <div
          ref={view}
          className="garden-view workspace-view"
          data-motion-time={moved ? progress : undefined}
          data-playing={playing || undefined}
        >
          <canvas
            ref={canvas}
            id={through ? "zoetrope-artwork" : undefined}
            className="zoetrope-canvas"
            role="img"
            tabIndex={0}
            aria-label="The view through the turning slits. Drag across it to spin the drum; left and right arrows turn it one picture, and Home returns to the start."
            aria-busy={!ready}
            data-picture={ahead + 1}
            hidden={!through || !!message || !!failed}
            {...hold}
          />
          {figure && !message && show === "above" && <Plan {...figure} />}
          {figure && !message && show === "flat" && <Flat {...figure} />}
          {(message || (failed && through)) && (
            <div className="garden-placeholder" role="status">
              <p>{message ?? failed}</p>
            </div>
          )}
        </div>
        <div className="workspace-notes">
          <div className="workspace-view-row zoetrope-row">
            <fieldset className="zoetrope-show" disabled={!b}>
              <legend className="section-label">SHOW</legend>
              {names.map(([k, label]) => (
                <label key={k} className="check">
                  <input
                    type="radio"
                    name="zoetrope-show"
                    checked={show === k}
                    onChange={() => present({ show: k })}
                  />
                  {label}
                </label>
              ))}
            </fieldset>
            {b && (
              <ul className="zoetrope-legend" aria-label="Bodies">
                {[0, 1, 2].map((i) => (
                  <li key={i}>
                    <Mark
                      b={b}
                      i={i}
                      ink={study.color ? legend(palette)[i] : "currentColor"}
                    />
                    Body {i + 1}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
      <div
        ref={playback}
        id="zoetrope-playback"
        className={`playback ${moved || playing || exporting ? "active" : ""}`}
        role="group"
        aria-label="Motion playback"
      >
        <div className="animation-buttons">
          <button
            disabled={(!canPlay && !playing) || exporting}
            onClick={() => {
              if (playing) return pause();
              setCoasting(false);
              setMoved(true);
              setPlaying(true);
              revealDrawing(view.current, playback.current);
            }}
            data-reserve={"Play motion\nPause motion\nResume motion"}
          >
            {playing ? "Pause motion" : moved ? "Resume motion" : "Play motion"}
          </button>
          <button
            disabled={!moved && !playing && !exporting}
            onClick={() => (exporting ? cancelExport() : stop())}
            data-reserve={"Stop motion\nCancel export"}
          >
            {exporting ? "Cancel export" : "Stop motion"}
          </button>
        </div>
        <div className="timeline">
          <Field
            label="Animation progress"
            help={zoetropeHelp.progress}
            helpBeforeControl
          >
            <ProgressSlider
              progress={progress}
              disabled={!b || exporting || playing}
              onSeek={seek}
            />
          </Field>
          <p className="note garden-reveal-status" aria-live="off">
            {b
              ? `Picture ${String(ahead + 1).padStart(String(count).length, "\u2007")} of ${count} · t = ${liveReadout(b.strip.times[ahead], [0, b.strip.times[0] + period])}${moved && !playing && !coasting ? " · Paused" : ""}`
              : "—"}
          </p>
        </div>
      </div>
    </section>
  );
}

// The bodies' inks on the page's own ground, where a legend stands.
export const legend = (p: PlotPalette) => [p.base, p.derived, p.third];
// The turns a second a drum shows its pictures at.
export const rate = (speed: number, count: number) =>
  readout(Math.abs(speed) * count, 3);
