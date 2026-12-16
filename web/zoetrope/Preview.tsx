// The zoetrope, over a three-body study: its settings, the drum they make,
// and its exports. Go works the drum out (zoetrope.Plan) from the study's
// own history; a motion that does not loop is explained, and the study
// beneath stays as it was.
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { EngineClient, EngineError } from "../engine-client";
import { ExportImageMenu } from "../ExportImageMenu";
import type { Still } from "../export-image";
import { CheckSetting, Field, FieldErrorContext } from "../Field";
import { LatestSession } from "../latest-session";
import { MotionExportSettings, useMotionExport } from "../MotionExportSettings";
import {
  count as formatCount,
  percent,
  progressPercent,
  readout,
} from "../number-format";
import { plotPalette } from "../palette";
import { useQuietFocus } from "../quiet-focus";
import {
  ScalarInput,
  ScalarStatus,
  type ScalarDraft,
  type ScalarState,
} from "../ScalarInput";
import { ShareLink } from "../ShareLink";
import { useDisclosure } from "../useDisclosure";
import { useTheme } from "../useTheme";
import { WorkspaceHeader, useWorkspaceViewport } from "../Workspace";
import { ZoetropeWorkshopContext, type ZoetropeEntry } from "./Context";
import { zoetropeMovie, zoetropeStill } from "./export";
import {
  drumFields,
  pictureList,
  throughSlits,
  zoetropeHelp,
  zoetropeLimits,
  zoetropePage,
  zoetropeRecord,
  type DrumNumber,
  type ZoetropeDrum,
  type ZoetropeReport,
  type ZoetropeRequest,
  type ZoetropeStudy,
} from "./model";
import type { Inks } from "./observer";
import { defaultZoetropePhysical } from "./physical";
import { rate, Stage, type StageHandle } from "./Stage";
import "../garden/garden.css";
import "./zoetrope.css";

// The pictures are light with dark marks in either theme, as they print.
const dark = "#1b2426",
  orbit = "#8b9692";
// A movie's most frames (exportTiming).
const mostFrames = 7200;

export function ZoetropePreview({
  entry,
  onReturn,
}: {
  entry: ZoetropeEntry;
  onReturn: (settings: ZoetropeStudy, via: "keyboard" | "pointer") => void;
}) {
  const theme = useTheme(),
    dialog = useRef<HTMLDialogElement>(null),
    back = useRef<HTMLButtonElement>(null),
    stage = useRef<StageHandle>(null),
    physicalEntry = useRef<HTMLButtonElement>(null),
    physicalWrap = useRef<HTMLSpanElement>(null),
    quiet = useQuietFocus(dialog),
    physicalQuiet = useQuietFocus(physicalWrap);
  const workshop = useContext(ZoetropeWorkshopContext);
  const [study, setStudy] = useState<ZoetropeStudy>(() =>
    structuredClone(entry.settings),
  );
  const [shown, setShown] = useState<{
    key: string;
    drum: ZoetropeDrum;
    report: ZoetropeReport;
  }>();
  const [error, setError] = useState<{
    message: string;
    field?: string;
    key?: string;
  }>({ message: "" });
  const [attempt, setAttempt] = useState(0);
  const [held, setHeld] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [exporting, setExporting] = useState(false),
    [exportProgress, setExportProgress] = useState(0);
  const stillGeneration = useRef(0),
    movieGeneration = useRef(0),
    exportAbort = useRef<AbortController | null>(null);
  const exportState = useMotionExport();
  const exportSection = useDisclosure("zoetrope-export");
  const session = useRef<LatestSession<ZoetropeRequest, ZoetropeReport> | null>(
    null,
  );

  // Constant expressions for the dimensions, evaluated by Go.
  const retained = useRef(new Map<string, ScalarDraft>());
  const [scalars, setScalars] = useState<Record<string, ScalarState>>({});
  const scalarClient = useRef<EngineClient | null>(null),
    generation = useRef(0),
    jobs = useRef(new Set<Promise<void>>());
  const scalarStatus = useMemo(
    () => ({
      client: scalarClient,
      generation,
      track: (j: Promise<void>) => {
        jobs.current.add(j);
        void j.finally(() => jobs.current.delete(j));
      },
      report: (id: string, state: ScalarState | null) =>
        setScalars((s) => {
          const next = { ...s };
          if (state) next[id] = state;
          else delete next[id];
          return next;
        }),
    }),
    [],
  );
  const scalarPending = Object.values(scalars).some((s) => s.pending);
  const scalarError = Object.values(scalars).find((s) => s.error);

  const key = JSON.stringify(study.drum);
  const current = shown?.key === key;
  const loop = shown?.report.loop,
    b = shown?.report.build;
  const activeError = error.message && error.key === key ? error : undefined;
  const ready = current && !activeError && !scalarPending && !scalarError;

  const within = (v: number, [lo, hi]: readonly [number, number]) =>
    v >= lo && v <= hi;
  const { speed: speeds, turns: turnsRange } = zoetropeLimits;
  const speedValid = within(study.speed, speeds),
    turnsValid =
      Number.isInteger(study.turns) && within(study.turns, turnsRange);
  const frames = Math.ceil((study.turns / study.speed) * exportState.fps);
  const speedError = speedValid
      ? ""
      : `Turns a second must be ${speeds[0]}–${speeds[1]}.`,
    turnsError = !turnsValid
      ? `The movie takes a whole number of turns, ${turnsRange[0]}–${formatCount(turnsRange[1])}.`
      : speedValid && frames > mostFrames
        ? `That movie needs ${formatCount(frames)} frames; a file has at most ${formatCount(mostFrames)}. Use fewer turns or a lower frame rate.`
        : "";

  useEffect(() => {
    scalarClient.current = new EngineClient();
    session.current = new LatestSession(
      () => new EngineClient(),
      (client, q: ZoetropeRequest) => client.zoetrope(q),
    );
    return () => {
      stillGeneration.current++;
      movieGeneration.current++;
      generation.current++;
      exportAbort.current?.abort();
      session.current?.cancel();
      scalarClient.current?.dispose();
    };
  }, []);
  useWorkspaceViewport(dialog);
  useLayoutEffect(() => {
    if (entry.via === "pointer") quiet.onPointerDown();
    dialog.current!.showModal();
    quiet.quiet();
    back.current!.focus();
  }, []);
  // The drum follows its settings; the one shown stays, and keeps turning,
  // until the next is worked out.
  useEffect(() => {
    if (current || scalarPending || scalarError) return;
    const drum = structuredClone(study.drum);
    session.current!.update(
      { history: entry.history, period: entry.period, drum },
      (report) => {
        setShown({ key, drum, report });
        setError({ message: "" });
      },
      (e) =>
        setError({
          message: e.message,
          field: e instanceof EngineError ? e.field : undefined,
          key,
        }),
    );
    return () => session.current?.invalidate();
  }, [key, attempt, scalarPending, !!scalarError]);

  const present = (change: Partial<ZoetropeStudy>) =>
    setStudy((s) => ({ ...s, ...change }));
  const setDrum = (change: Partial<ZoetropeDrum>) =>
    setStudy((s) => ({ ...s, drum: { ...s.drum, ...change } }));
  // What the study keeps: the last drum Go accepted and settings a link can
  // hold, never a field left empty or refused.
  const kept = (): ZoetropeStudy => ({
    ...study,
    drum: shown?.drum ?? entry.settings.drum,
    speed: speedValid ? study.speed : entry.settings.speed,
    turns: turnsValid ? study.turns : entry.settings.turns,
  });
  // An edit still being worked out is waited for, so that it is kept too.
  const [leaving, setLeaving] = useState<"keyboard" | "pointer">();
  const settled =
    !shown || scalarError || (!scalarPending && (current || activeError));
  const leave = (via: "keyboard" | "pointer") =>
    settled ? onReturn(kept(), via) : setLeaving(via);
  useEffect(() => {
    if (leaving && settled) onReturn(kept(), leaving);
  }, [leaving, !!settled]);

  // Make physical freezes the drum as it stands worked out; its turning, its
  // colors and its light stay here.
  function openPhysical(via: "keyboard" | "pointer") {
    if (!ready || !b || !shown) return;
    stage.current?.pause();
    const { open: _, ...settings } = study.physical ?? defaultZoetropePhysical;
    workshop.begin({
      source: {
        history: entry.history,
        period: entry.period,
        drum: structuredClone(shown.drum),
      },
      configuration: entry.configuration,
      settings,
      keep: (physical) => present({ physical }),
      link: (physical) => entry.link({ ...kept(), open: true, physical }),
      via,
      restoreFocus: (returnVia) => {
        if (returnVia === "pointer") physicalQuiet.onPointerDown();
        else physicalQuiet.onKeyDownCapture();
        physicalQuiet.quiet();
        physicalEntry.current?.focus({ preventScroll: true });
      },
    });
  }
  // A link that saved the workshop open reopens it once its drum is ready.
  const reopened = useRef(!entry.settings.physical?.open);
  useEffect(() => {
    if (reopened.current || !ready || !b) return;
    reopened.current = true;
    openPhysical("keyboard");
  }, [ready, !!b]);

  const palette = plotPalette(theme.dark, theme.scheme),
    onPaper = plotPalette(false, theme.scheme);
  const inks: Inks = useMemo(
    () => ({
      marks: study.color
        ? [onPaper.base, onPaper.derived, onPaper.third]
        : [dark, dark, dark],
      orbit,
    }),
    [study.color, theme.scheme],
  );

  const record = () => ({
    ...zoetropeRecord(entry, loop!, b!),
    show: study.show,
    inks,
    theme: theme.dark ? "dark" : "light",
    scheme: theme.scheme,
  });
  const moment = { held, closer: study.show === "closer", room: palette.bg };
  async function still(format: string, settings: Still) {
    if (!ready || !b) return;
    const id = ++stillGeneration.current;
    const { path, ahead } = stage.current!.standing(),
      { turned, clockwise } = path;
    try {
      await zoetropeStill({
        show: study.show,
        format: format as "png" | "svg",
        drawing: { b, turned, ahead, palette, inks, accent: onPaper.derived },
        moment: { ...moment, from: turned, path, held: true },
        metadata: {
          ...record(),
          turned,
          clockwise,
          ahead: ahead + 1,
          // A vector file has room for every picture's bodies.
          ...(format === "svg" &&
            study.show === "flat" && { list: pictureList(b.strip) }),
        },
        still: settings,
        current: () => id === stillGeneration.current,
      });
    } catch (e) {
      if (id === stillGeneration.current)
        setError({ message: (e as Error).message, key });
    }
  }
  const appearance = [key, study.show, inks, theme.dark];
  useEffect(() => {
    stillGeneration.current++;
  }, appearance);
  // The movie freezes the drum, its turning and its appearance when it
  // starts; only Cancel or Return discards it.
  async function movie() {
    if (!ready || !b || speedError || turnsError) return;
    stage.current!.pause();
    setExporting(true);
    setExportProgress(0);
    const id = ++movieGeneration.current;
    const controller = new AbortController();
    exportAbort.current = controller;
    const { turns, speed, clockwise } = study;
    try {
      await zoetropeMovie({
        b,
        inks,
        moment,
        clockwise,
        turns,
        speed,
        metadata: {
          ...record(),
          motion: {
            turns,
            turnsPerSecond: speed,
            clockwise,
            light: held ? "steady" : "flickering",
            picturesPerSecond: speed * b.drum.count,
            start: "half a pitch past the first slit, picture 1 straight ahead",
            timing:
              "frame k at k/fps seconds; one turn is one period, so t = start ± period·turns turned, shown only at the pictures' phases",
          },
        },
        options: {
          format: exportState.chosen,
          fps: exportState.fps,
          settings: { scale: exportState.scale, quality: exportState.quality },
          loop: true,
        },
        signal: controller.signal,
        current: () => id === movieGeneration.current,
        progress: setExportProgress,
      });
    } catch (e) {
      if (id === movieGeneration.current && !controller.signal.aborted)
        setError({ message: (e as Error).message, key });
    } finally {
      if (id === movieGeneration.current) setExporting(false);
    }
  }
  function cancelExport() {
    movieGeneration.current++;
    exportAbort.current?.abort();
    setExporting(false);
  }

  // A refusal under the field it names, else at the panel's end.
  const named = activeError?.field?.replace(/^drum\./, "") as
    DrumNumber | undefined;
  const message = scalarError
    ? `${scalarError.name}: ${scalarError.error}`
    : (activeError?.message ?? (speedError || turnsError));
  const title = scalarError
    ? scalarError.name
    : activeError
      ? named && drumFields[named]?.[0]
      : speedError
        ? "Turns a second"
        : turnsError
          ? "Turns in the movie"
          : undefined;
  const [claimed, setClaimed] = useState(false);
  const claim = useCallback((_key: string, on: boolean) => setClaimed(on), []);
  const target = useMemo(
    () => ({ label: title, message, claim, touch: () => {} }),
    [title, message, claim],
  );

  const num = (k: DrumNumber) => {
    const [label, help] = drumFields[k];
    const value = study.drum[k];
    return (
      <Field label={label} help={help}>
        {k === "count" ? (
          <input
            type="number"
            min={zoetropeLimits.count[0]}
            max={zoetropeLimits.count[1]}
            step={1}
            value={Number.isNaN(value) ? "" : value}
            onChange={(e) => setDrum({ count: e.currentTarget.valueAsNumber })}
          />
        ) : (
          <ScalarInput
            name={label}
            value={value}
            retained={retained.current}
            onChange={(v) => setDrum({ [k]: v })}
          />
        )}
      </Field>
    );
  };
  const choice = <T extends string>(
    label: string,
    help: (typeof zoetropeHelp)[keyof typeof zoetropeHelp],
    value: T,
    options: [T, string][],
    onChange: (v: T) => void,
  ) => (
    <Field label={label} help={help}>
      <select
        value={value}
        onChange={(e) => onChange(e.currentTarget.value as T)}
      >
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </Field>
  );
  const mm = (v: number, digits = 3) => `${readout(v, digits)} mm`;
  const o = b?.optics,
    eyeSees = o && b.drum.height >= o.eyeLow && b.drum.height <= o.eyeHigh;
  // What would keep someone from following the bodies in this drum.
  const troubles = b && [
    ...(b.strip.leap >= 1
      ? [
          "Between two pictures a body can step farther than the distance to another, so the eye may join the wrong ones. More pictures help.",
        ]
      : []),
    ...(b.strip.clearance <= 0
      ? ["Two marks overlap in some picture. Make the marks smaller."]
      : []),
    ...(b.distinct < 0.5
      ? [
          "The slits blur the ring's hole shut, so it looks like the disk. Narrower slits help.",
        ]
      : []),
    ...(eyeSees
      ? []
      : [
          o!.eyeLow < o!.eyeHigh
            ? `From this eye height the slits hide part of each picture; ${readout(o!.eyeLow, 3)}–${mm(o!.eyeHigh)} shows it whole.`
            : "No eye height shows a whole picture. Make the slits taller.",
        ]),
  ];
  const perSecond = formatCount(
    Math.round(study.speed * (b?.drum.count ?? study.drum.count)),
  );

  return (
    <dialog
      ref={dialog}
      className="workspace garden zoetrope"
      aria-labelledby="zoetrope-title"
      onCancel={(e) => {
        e.preventDefault();
        leave("keyboard");
      }}
      onPointerDown={quiet.onPointerDown}
      onKeyDownCapture={quiet.onKeyDownCapture}
    >
      <WorkspaceHeader
        back={
          <button
            ref={back}
            onClick={(e) => leave(e.detail === 0 ? "keyboard" : "pointer")}
          >
            Return to three bodies
          </button>
        }
        eyebrow={<>Three bodies · {entry.configuration.title}</>}
        title="A three-body zoetrope"
        titleId="zoetrope-title"
      >
        <ShareLink
          notebook="2d"
          study={() => entry.link({ ...study, open: true })}
          disabled={!ready || !!speedError || !turnsValid}
        />
        <ExportImageMenu
          kind="zoetrope"
          revision={JSON.stringify(appearance)}
          disabled={!ready || !b || playing || exporting}
          base={zoetropePage}
          pngItems={
            throughSlits(study.show)
              ? [{ format: "png", label: "PNG image" }]
              : undefined
          }
          transparency={!throughSlits(study.show)}
          onSave={still}
        />
        <span
          ref={physicalWrap}
          className="paths-entry"
          onPointerDown={physicalQuiet.onPointerDown}
          onKeyDownCapture={physicalQuiet.onKeyDownCapture}
        >
          <button
            ref={physicalEntry}
            type="button"
            className="export"
            disabled={!ready || !b || exporting}
            onClick={(e) =>
              openPhysical(e.detail === 0 ? "keyboard" : "pointer")
            }
          >
            Make physical…
          </button>
        </span>
      </WorkspaceHeader>
      <ScalarStatus.Provider value={scalarStatus}>
        <FieldErrorContext.Provider value={target}>
          <div className="workspace-body">
            <aside className="workspace-panel">
              <p className="garden-intro">
                One period of the dance, cut into pictures and set facing inward
                around a drum. Turn the drum and look through its slits, and the
                bodies move again.
              </p>
              <p className="note garden-gestures">
                Drag across the view to spin the drum by hand. Keys on the
                drawing: ← and → turn it one picture, Home returns to the start.
              </p>
              {loop && (
                <div>
                  <h3 className="garden-section">The loop</h3>
                  <p className="zoetrope-verdict" data-eligible={loop.eligible}>
                    {loop.eligible
                      ? `Every body returns to its own start after ${readout(loop.period, 11)} time units, so the last picture leads into the first.`
                      : `${loop.reason} A drum repeats forever, so it needs a motion that does. The study beneath is unchanged.`}
                  </p>
                  {loop.position > 0 && (
                    <dl className="zoetrope-readouts">
                      <dt>Largest miss</dt>
                      <dd>
                        {readout(loop.position, 2)} in place,{" "}
                        {readout(loop.velocity, 2)} in velocity
                      </dd>
                      <dt>Allowed</dt>
                      <dd>{readout(loop.tolerance, 2)} in each</dd>
                    </dl>
                  )}
                </div>
              )}
              <h3 className="garden-section">Motion</h3>
              <fieldset disabled={exporting} className="garden-reveal">
                <div className="pair">
                  <Field label="Turns a second" help={zoetropeHelp.speed}>
                    <input
                      type="number"
                      min={speeds[0]}
                      max={speeds[1]}
                      step="any"
                      value={Number.isNaN(study.speed) ? "" : study.speed}
                      onChange={(e) =>
                        present({ speed: e.currentTarget.valueAsNumber })
                      }
                    />
                  </Field>
                  {choice(
                    "Direction",
                    zoetropeHelp.direction,
                    study.clockwise ? "clockwise" : "counterclockwise",
                    [
                      ["counterclockwise", "Counterclockwise"],
                      ["clockwise", "Clockwise"],
                    ],
                    (v) => present({ clockwise: v === "clockwise" }),
                  )}
                </div>
                {choice(
                  "Light",
                  zoetropeHelp.light,
                  held ? "steady" : "flickering",
                  [
                    ["steady", "Steady"],
                    ["flickering", "Flickering, as a real drum"],
                  ],
                  (v) => setHeld(v === "steady"),
                )}
                <p className="note zoetrope-warning">
                  Flickering flashes{" "}
                  {speedValid ? `about ${perSecond} times a second` : "quickly"}
                  . Avoid it if flashing light troubles you.
                </p>
                <Field label="Turns in the movie" help={zoetropeHelp.turns}>
                  <input
                    type="number"
                    min={turnsRange[0]}
                    max={turnsRange[1]}
                    step={1}
                    value={Number.isNaN(study.turns) ? "" : study.turns}
                    onChange={(e) =>
                      present({ turns: e.currentTarget.valueAsNumber })
                    }
                  />
                </Field>
                <MotionExportSettings
                  state={exportState}
                  id="zoetrope-export-settings"
                  cyclic
                  disclosure={exportSection}
                />
              </fieldset>
              <button
                className="animation-export"
                disabled={
                  !ready ||
                  !b ||
                  exporting ||
                  !!speedError ||
                  !!turnsError ||
                  exportState.formats?.[exportState.chosen] !== "yes"
                }
                onClick={() => void movie()}
              >
                Export {exportState.text.name} ↗
              </button>
              <p className="note">
                The movie shows the view through the slits.
              </p>
              {exporting && (
                <p role="status" aria-live="off">
                  Exporting {exportState.text.short}…{" "}
                  {progressPercent(exportProgress)}
                </p>
              )}
              <h3 className="garden-section">Pictures</h3>
              <div className="pair">
                {num("count")}
                {num("start")}
              </div>
              {choice(
                "Figure",
                zoetropeHelp.figure,
                study.drum.upright ? "upright" : "lying",
                [
                  ["upright", "Turned upright"],
                  ["lying", "As the study draws it"],
                ],
                (v) => setDrum({ upright: v === "upright" }),
              )}
              <div className="pair">
                {num("body")}
                {num("line")}
              </div>
              {num("margin")}
              <CheckSetting
                label="Color each body"
                topic="Color each body"
                help={zoetropeHelp.color}
                checked={study.color}
                onChange={(color) => present({ color })}
              />
              <h3 className="garden-section">Drum</h3>
              <div className="pair">
                {num("radius")}
                {num("tileHeight")}
              </div>
              <div className="pair">
                {num("slit")}
                {num("slitHeight")}
              </div>
              <div className="pair">
                {num("gap")}
                {num("wall")}
              </div>
              <h3 className="garden-section">Eye and light</h3>
              <div className="pair">
                {num("distance")}
                {num("height")}
              </div>
              {num("light")}
              {!claimed && message && (
                <div className="study-error" role="alert">
                  <p>
                    {title ? `${title}: ` : ""}
                    {message}
                  </p>
                  {!title && (
                    <button
                      type="button"
                      onClick={() => {
                        setError({ message: "" });
                        setAttempt((n) => n + 1);
                      }}
                    >
                      Try again
                    </button>
                  )}
                </div>
              )}
              {b && o && (
                <div>
                  <h3 className="garden-section">What reaches the eye</h3>
                  {troubles!.map((t) => (
                    <p key={t} className="note zoetrope-trouble">
                      {t}
                    </p>
                  ))}
                  <dl className="zoetrope-readouts">
                    <dt>Pictures a second</dt>
                    <dd>
                      {speedValid ? rate(study.speed, b.drum.count) : "—"}
                    </dd>
                    <dt>Each picture</dt>
                    <dd>
                      {readout(o.tileWidth, 4)} × {mm(b.drum.tileHeight)}
                    </dd>
                    <dt>Drum across</dt>
                    <dd>{mm(2 * (b.drum.shell + b.drum.wall), 4)}</dd>
                    <dt>Drawn wider by</dt>
                    <dd>
                      {readout(o.stretch, 4)} times, to look in proportion
                    </dd>
                    <dt>Sideways blur</dt>
                    <dd>{mm(o.blur)}</dd>
                    <dt>Between marks</dt>
                    <dd>
                      {b.strip.clearance > 0
                        ? `${mm(b.strip.clearance, 2)} at the closest`
                        : "they overlap"}
                    </dd>
                    <dt>A slit is open</dt>
                    <dd>{percent(o.open)} of the time</dd>
                    <dt>Ink contrast</dt>
                    <dd>{readout(b.light.contrast, 2)} of 1</dd>
                    <dt>Whole pictures from</dt>
                    <dd>
                      {o.eyeLow < o.eyeHigh
                        ? `${readout(o.eyeLow, 3)}–${mm(o.eyeHigh)} up`
                        : "no eye height"}
                    </dd>
                  </dl>
                  <p className="note">
                    Worked out from the drum's dimensions. No printed drum has
                    been looked through yet.
                  </p>
                </div>
              )}
            </aside>
            <Stage
              ref={stage}
              b={b}
              period={loop?.period ?? 1}
              study={study}
              held={held}
              inks={inks}
              palette={palette}
              accent={onPaper.derived}
              ready={ready}
              reason={
                loop && !loop.eligible
                  ? loop.reason
                  : !shown && message
                    ? message
                    : undefined
              }
              speedValid={speedValid}
              playing={playing}
              setPlaying={setPlaying}
              exporting={exporting}
              cancelExport={cancelExport}
              present={present}
            />
          </div>
        </FieldErrorContext.Provider>
      </ScalarStatus.Provider>
    </dialog>
  );
}
