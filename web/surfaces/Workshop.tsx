// Make physical for a 3D study's surface patch, level set or framed ribbon
// (docs/spatial-study.md, Make physical): a workshop over the notebook. It
// holds the source frozen as it opened, edits the print's settings (a link
// saves them), prepares the solid in its own worker, one job at a time,
// draws the solid's own triangles standing as they print, with its bases
// in their own ink and markers where a check fails, reports every check,
// and saves the 3MF package. Returning leaves the study exactly as it was.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { WorkspaceHeader, useWorkspaceViewport } from "../Workspace";
import { EngineClient, EngineError } from "../engine-client";
import { saveFile } from "../export-image";
import { CheckSetting, Field, FieldErrorContext, StudyError } from "../Field";
import {
  defaultProfile,
  defaultProfiles,
  profileEdited,
  withPrinter,
  type ProfileLength,
} from "../print-settings";
import { count, mebibytes, percent, plural, readout } from "../number-format";
import { axisInks, plotPalette } from "../palette";
import { createMeshViewer, turnBasis, type Turn } from "../paths/viewer";
import { useQuietFocus } from "../quiet-focus";
import {
  ScalarInput,
  ScalarStatus,
  type ScalarDraft,
  type ScalarState,
} from "../ScalarInput";
import { ShareLink } from "../ShareLink";
import { useTheme } from "../useTheme";
import type { SurfaceWorkshopEntry } from "./Context";
import {
  defaultSurfaceBase,
  surfaceCloses,
  surfaceFileName,
  surfaceHelp,
  surfaceLabel,
  surfaceProblem,
  surfaceRequest,
  type CheckItem,
  type SurfacePhysical,
  type SurfaceSide,
  type SurfaceSolid,
} from "./model";
import { FollowEdge, RibbonAdvice, RibbonControls } from "./RibbonPanel";
import {
  edgeParts,
  nearerSide,
  ribbonHelp,
  ribbonPoses,
  ribbonShape,
  ribbonTrips,
  withRibbon,
  withRibbonRemedy,
  type RibbonRemedy,
} from "./ribbon";
import "../garden/garden.css";
import "../paths/paths.css";
import "./surfaces.css";

type Prepared = {
  key: string;
  solid: SurfaceSolid;
  wall: number;
  worker?: number;
};

const opening: Turn = { yaw: 0.6, pitch: 0.45, zoom: 1 };
const statusText: Record<CheckItem["status"], string> = {
  pass: "Passes",
  fail: "Fails",
  warn: "Note",
  unresolved: "Unresolved",
};
const rgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16) / 255,
  parseInt(hex.slice(3, 5), 16) / 255,
  parseInt(hex.slice(5, 7), 16) / 255,
];
// A printer's name without its process.
const printerName = (name: string) => name.split(", ")[0];
// The checks of the solid itself, whatever the printer.
const solidChecks = new Set([
  "accuracy",
  "chart",
  "seam",
  "offset",
  "bend",
  "overlap",
  "level",
  "mesh",
  "volume",
]);
const minimums: ProfileLength[] = ["wall", "gap"];
const finest: ProfileLength[] = ["xyDetail", "xyGap"];
const sides: { value: SurfaceSide; label: string }[] = [
  { value: "symmetric", label: "Centered on the surface" },
  { value: "outward", label: "Outward" },
  { value: "inward", label: "Inward" },
];
// Fields side by side, two to a row; an odd one out stands alone.
const paired = (fields: ReactNode[]) =>
  fields.filter(Boolean).map((f, i, all) =>
    i % 2 ? null : i + 1 < all.length ? (
      <div className="pair" key={i}>
        {f}
        {all[i + 1]}
      </div>
    ) : (
      f
    ),
  );

export function SurfaceWorkshop({
  entry,
  onReturn,
}: {
  entry: SurfaceWorkshopEntry;
  onReturn: (settings: SurfacePhysical, via: "keyboard" | "pointer") => void;
}) {
  const theme = useTheme();
  const dialog = useRef<HTMLDialogElement>(null);
  const quiet = useQuietFocus(dialog);
  const back = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const viewer = useRef<ReturnType<typeof createMeshViewer> | null>(null);
  const source = entry.source;
  const level = source.kind === "implicit";
  const ribbon = source.ribbon;
  const closes = surfaceCloses(source);
  // A ribbon is slighter than the sphere that frames it.
  const opens = ribbon ? { ...opening, zoom: 1.2 } : opening;
  const [settings, setSettings] = useState<SurfacePhysical>(() => {
    const { open: _, ...s } = structuredClone(entry.settings);
    // A level set prints only filled, and offers no Treatment: a shell
    // kept from a sheet the study has since replaced becomes its solid, as a
    // solid's becomes a ribbon's band.
    return level
      ? { ...s, treatment: "solid" }
      : ribbon
        ? { ...s, treatment: "shell" }
        : s;
  });
  const [prepared, setPrepared] = useState<Prepared>();
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<{
    message: string;
    field?: string;
    key: string;
  }>();
  const [turn, setTurn] = useState<Turn>(opens);
  // How far along a ribbon's edge the drawing has followed it, from 0 to 1.
  const [followed, setFollowed] = useState(0);
  const [viewError, setViewError] = useState<string>();
  const job = useRef<EngineClient | null>(null);
  const jobId = useRef(0);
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

  useWorkspaceViewport(dialog);
  useLayoutEffect(() => {
    if (entry.via === "pointer") quiet.onPointerDown();
    dialog.current!.showModal();
    quiet.quiet();
    back.current!.focus();
  }, []);
  useEffect(() => {
    scalarClient.current = new EngineClient();
    return () => {
      // Returning ends any job; its result is never applied.
      jobId.current++;
      job.current?.dispose();
      scalarClient.current?.dispose();
      generation.current++;
    };
  }, []);

  const p = settings;
  const request = useMemo(
    () => surfaceRequest(source, entry.name, p),
    [source, entry.name, p],
  );
  const key = JSON.stringify(request);
  const current = prepared?.key === key;
  const problem = surfaceProblem(p, !!ribbon);
  const scalarError = Object.values(scalars).find((s) => s.error);
  const scalarPending = Object.values(scalars).some((s) => s.pending);
  const engineError = error?.key === key ? error : undefined;
  const blocked = !!problem || !!scalarError || scalarPending;

  // One error under its control: an entry Go cannot read, a required
  // value left empty, then Go's refusal of this request. A refusal of the
  // study's own surface names the study.
  const label = (field?: string) => (field ? surfaceLabel(field) : undefined);
  const shown = scalarError
    ? { label: scalarError.name, message: scalarError.error ?? "" }
    : problem
      ? { label: label(problem.field), message: problem.message }
      : engineError
        ? {
            label: label(engineError.field),
            message:
              engineError.field?.startsWith("source") &&
              !label(engineError.field)
                ? `${entry.name}: ${engineError.message}`
                : engineError.message,
          }
        : undefined;
  const [claimed, setClaimed] = useState(false);
  const claim = useCallback((_: string, on: boolean) => setClaimed(on), []);
  const target = useMemo(
    () =>
      shown && {
        label: shown.label,
        message: shown.message,
        claim,
        touch: () => {},
      },
    [shown?.label, shown?.message, claim],
  );

  async function prepare() {
    if (blocked) return;
    job.current?.dispose();
    const client = new EngineClient();
    job.current = client;
    const id = ++jobId.current;
    const q = request;
    const k = key;
    setRunning(true);
    setError(undefined);
    setStatus("Preparing the solid…");
    const start = performance.now();
    try {
      const { result, timings } = await client.surfaceSolid(q);
      if (id !== jobId.current) return;
      setPrepared({
        key: k,
        solid: result,
        wall: performance.now() - start,
        worker: timings?.prepare,
      });
      // On a phone the drawing sits above the controls: bring the new
      // solid into view.
      requestAnimationFrame(() =>
        viewRef.current?.scrollIntoView({ block: "nearest" }),
      );
      setStatus(
        result.validated
          ? "Prepared and validated: every required check passes."
          : "Prepared, not validated: a required check fails or is unresolved.",
      );
    } catch (e) {
      if (id !== jobId.current) return;
      setStatus("");
      const message = e instanceof Error ? e.message : String(e);
      setError({
        // A ceiling stops the build before its work: say what to change.
        message: / would pass its ceiling$/.test(message)
          ? `Too large to prepare: ${message}. Choose a larger tolerance${level ? " or fewer cells" : ""}.`
          : message,
        field: e instanceof EngineError ? e.field : undefined,
        key: k,
      });
    } finally {
      if (id === jobId.current) {
        setRunning(false);
        client.dispose();
        if (job.current === client) job.current = null;
      }
    }
  }
  function cancel() {
    jobId.current++;
    job.current?.dispose();
    job.current = null;
    setRunning(false);
    setStatus("Canceled; nothing was prepared.");
  }
  // The solid is prepared once on opening, so the print is there to see;
  // later edits wait for Prepare.
  useEffect(() => {
    if (!blocked) void prepare();
  }, []);
  // A remedy is made and prepared in one press, once the entries Go is still
  // reading have settled.
  const [chosen, setChosen] = useState(0);
  useEffect(() => {
    if (chosen) void prepare();
  }, [chosen]);
  const mend = async (m: RibbonRemedy) => {
    await Promise.allSettled([...jobs.current]);
    setSettings((s) => withRibbonRemedy(s, ribbon!, m));
    setChosen((n) => n + 1);
  };
  // The curve's tube opens in this one's place once those entries have settled
  // too, so that the last one typed is kept.
  const [swapping, setSwapping] = useState(false);
  useEffect(() => {
    if (swapping) entry.tube!(settings, entry.via);
  }, [swapping]);
  const swap = async () => {
    await Promise.allSettled([...jobs.current]);
    setSwapping(true);
  };
  const s = prepared?.solid;
  function save() {
    if (!s || !current) return;
    saveFile(
      new Blob([s.package as BlobPart], { type: "model/3mf" }),
      surfaceFileName(entry.name, p, s.validated, !!ribbon),
    );
  }
  const leave = (via: "keyboard" | "pointer") => onReturn(settings, via);

  // The solid's pieces in four inks taken in turn, its bases in the
  // neutral incident ink, a plate apart from every piece's ink.
  const palette = plotPalette(theme.dark, theme.scheme);
  const axes = axisInks(theme.dark, theme.scheme);
  const inks = [palette.base, palette.derived, palette.third, axes[3]];
  useEffect(() => {
    if (!canvas.current) return;
    try {
      viewer.current = createMeshViewer(canvas.current);
    } catch (e) {
      setViewError((e as Error).message);
    }
    return () => viewer.current?.dispose();
  }, []);
  useEffect(() => {
    if (!s || !viewer.current) return;
    if (s.ribbon) {
      // The faces in the piece's ink, the edge ahead in the third, and the base
      // in its own.
      const n = s.ribbon.stations;
      const edge = edgeParts(
        s.parts,
        s.ribbon,
        nearerSide(s, s.ribbon, turnBasis(opening, true).back),
      );
      viewer.current.upload(s.vertices, s.triangles, edge, [], 0, (part) =>
        part === 0
          ? rgb(inks[0])
          : part === 2 * n + 2
            ? rgb(palette.incident)
            : rgb(inks[2]),
      );
      return;
    }
    const pieces = s.mesh.components;
    viewer.current.upload(s.vertices, s.triangles, s.parts, [
      ...Array.from({ length: pieces }, (_, i) => rgb(inks[i % inks.length])),
      rgb(palette.incident),
    ]);
  }, [s, theme.dark, theme.scheme]);
  const paint = () => {
    const r = s?.ribbon;
    const length = r ? r.stations * ribbonTrips(r) : 0;
    viewer.current?.draw(
      turn,
      rgb(palette.bg),
      true,
      undefined,
      false,
      undefined,
      r && followed > 0
        ? {
            trail: {
              to: followed * length,
              head: r.stations / 36,
              ink: rgb(inks[1]),
              headInk: rgb(palette.probe),
            },
          }
        : {},
    );
  };
  useEffect(() => {
    paint();
  });
  useEffect(() => {
    const redraw = () => paint();
    window.addEventListener("resize", redraw);
    return () => window.removeEventListener("resize", redraw);
  });

  // Markers sit over the drawing, projected as the viewer projects.
  const marks = useMemo(() => {
    if (!s || !canvas.current) return [];
    const v = s.vertices;
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < v.length; i += 3)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], v[i + k]);
        hi[k] = Math.max(hi[k], v[i + k]);
      }
    const c = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2);
    const radius = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2;
    const b = turnBasis(turn, true);
    const w = canvas.current.clientWidth,
      h = canvas.current.clientHeight,
      aspect = w / Math.max(1, h);
    const scale = (0.92 * turn.zoom) / radius;
    return s.markers.map((m) => {
      const q = [0, 1, 2].map((k) => m.at[k] - c[k]);
      const dot = (a: number[]) => a[0] * q[0] + a[1] * q[1] + a[2] * q[2];
      const x = (dot(b.right) * scale) / Math.max(aspect, 1),
        y = dot(b.up) * scale * Math.min(aspect, 1);
      return { ...m, x: ((x + 1) / 2) * 100, y: ((1 - y) / 2) * 100 };
    });
  }, [s, turn]);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef(0);
  const spread = () => {
    const [a, b] = [...pointers.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const zoomBy = (f: number) =>
    setTurn((t) => ({ ...t, zoom: Math.max(0.3, Math.min(12, t.zoom * f)) }));

  const update = (change: (p: SurfacePhysical) => SurfacePhysical) =>
    setSettings(change);
  const set = <K extends keyof SurfacePhysical>(k: K, v: SurfacePhysical[K]) =>
    update((s) => ({ ...s, [k]: v }));
  // A length as a constant expression. Empty is NaN, which an optional
  // field takes as the study's.
  const length = (
    field: string,
    value: number | undefined,
    apply: (s: SurfacePhysical, v: number) => SurfacePhysical,
    help?: Parameters<typeof Field>[0]["help"],
  ) => {
    const name = label(field)!;
    return (
      <Field key={field} label={name} help={help}>
        <ScalarInput
          name={name}
          value={value ?? NaN}
          retained={retained.current}
          onChange={(v) => update((s) => apply(s, v))}
        />
      </Field>
    );
  };
  const baseField = (
    k: "thickness" | "sink" | "margin",
    help: Parameters<typeof Field>[0]["help"],
  ) =>
    length(
      `base.${k}`,
      p.base?.[k],
      (s, v) => (s.base ? { ...s, base: { ...s.base, [k]: v } } : s),
      help,
    );
  const profileField = (k: ProfileLength) =>
    length(`profile.${k}`, p.profile[k], (s, v) => ({
      ...s,
      profile: { ...s.profile, [k]: v },
    }));
  const bedField = (i: 0 | 1 | 2) =>
    length(`profile.envelope.${i}`, p.profile.envelope[i], (s, v) => {
      const envelope = [...s.profile.envelope] as [number, number, number];
      envelope[i] = v;
      return { ...s, profile: { ...s.profile, envelope } };
    });
  const printer = defaultProfiles.findIndex((d) => d.id === p.profile.id);
  const shell = p.treatment === "shell";
  const intro = ribbon
    ? "The study's ribbon becomes a band of even thickness, joined only where its ends meet. The drawing is the solid the 3MF file holds, standing as it prints."
    : level
      ? "The level set becomes the solid it encloses, its nested pieces sealed voids. The drawing is the solid the 3MF file holds, standing as it prints."
      : closes
        ? "The surface becomes a shell of even thickness, or the solid it encloses. The drawing is the solid the 3MF file holds, standing as it prints."
        : "The sheet becomes a band of even thickness, its rims the band's own edge. The drawing is the solid the 3MF file holds, standing as it prints.";

  return (
    <dialog
      ref={dialog}
      className="workspace garden paths surfaces"
      aria-labelledby="surfaces-title"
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
            Return to study
          </button>
        }
        eyebrow={<>Make physical · {entry.name}</>}
        title={ribbon ? "A printable ribbon" : "A printable surface"}
        titleId="surfaces-title"
      >
        <ShareLink
          notebook="3d"
          study={() => entry.link({ ...settings, open: true })}
          disabled={blocked}
          label={label}
        />
      </WorkspaceHeader>
      <ScalarStatus.Provider value={scalarStatus}>
        <FieldErrorContext.Provider value={target ?? null}>
          <div className="workspace-body">
            <aside className="workspace-panel">
              <p className="garden-intro">{intro}</p>
              <p className="note garden-gestures">
                Drag to turn; scroll or pinch to zoom. Keys on the drawing:
                arrows, + / −, Home.
              </p>
              <section
                className="paths-controls"
                aria-labelledby="surfaces-solid-title"
              >
                <h3 id="surfaces-solid-title" className="garden-section">
                  The solid
                </h3>
                {ribbon && entry.tube && (
                  <Field label="What prints" help={ribbonHelp.prints}>
                    <select value="ribbon" onChange={() => void swap()}>
                      <option value="ribbon">The ribbon</option>
                      <option value="tube">The curve, as a tube</option>
                    </select>
                  </Field>
                )}
                {ribbon && (
                  <RibbonControls
                    study={ribbon}
                    settings={p}
                    report={s?.ribbon}
                    stale={!current || running}
                    entry={length}
                    onChange={update}
                    onRemedy={(m) => void mend(m)}
                  />
                )}
                {!level && !ribbon && (closes || p.treatment === "solid") && (
                  <Field label="Treatment" help={surfaceHelp.treatment}>
                    <select
                      value={p.treatment}
                      onChange={(e) =>
                        set(
                          "treatment",
                          e.currentTarget.value as SurfacePhysical["treatment"],
                        )
                      }
                    >
                      <option value="shell">Shell</option>
                      <option value="solid">Solid</option>
                    </select>
                  </Field>
                )}
                {shell && !level && !ribbon && (
                  <Field label="Wall side" help={surfaceHelp.side}>
                    <select
                      value={p.side}
                      onChange={(e) =>
                        set("side", e.currentTarget.value as SurfaceSide)
                      }
                    >
                      {sides.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                )}
                {paired([
                  length(
                    "size",
                    p.size,
                    (s, v) => ({ ...s, size: v }),
                    ribbon ? ribbonHelp.size : surfaceHelp.size,
                  ),
                  shell &&
                    !level &&
                    length(
                      "thickness",
                      p.thickness,
                      (s, v) => ({ ...s, thickness: v }),
                      ribbon ? ribbonHelp.thickness : surfaceHelp.thickness,
                    ),
                  length(
                    "tolerance",
                    p.tolerance,
                    (s, v) => ({ ...s, tolerance: v }),
                    ribbon
                      ? ribbonHelp.tolerance
                      : level
                        ? surfaceHelp.tolerance.implicit
                        : surfaceHelp.tolerance.patch,
                  ),
                  level &&
                    length(
                      "cells",
                      p.cells,
                      (s, v) => {
                        if (Number.isNaN(v)) {
                          const { cells: _, ...rest } = s;
                          return rest;
                        }
                        return { ...s, cells: v };
                      },
                      surfaceHelp.cells,
                    ),
                ])}
                {level && p.cells === undefined && (
                  <p className="note">
                    Empty: the study's {count(source.implicit!.cells)} cells.
                  </p>
                )}
                <h3 className="garden-section">On the bed</h3>
                <Field label="Orientation" help={surfaceHelp.orientation}>
                  <select
                    value={p.orientation ?? "study"}
                    onChange={(e) => {
                      const auto = e.currentTarget.value === "auto";
                      update(({ orientation: _, ...s }) =>
                        auto ? { ...s, orientation: "auto" } : s,
                      );
                    }}
                  >
                    <option value="study">As the study: z up</option>
                    <option value="auto">The least overhang</option>
                  </select>
                </Field>
                {s?.ribbon && (
                  <p
                    className="note"
                    data-testid="ribbon-poses"
                    data-stale={!current || undefined}
                  >
                    {ribbonPoses(s.ribbon)} Support leaves rough patches where
                    it touches.
                  </p>
                )}
                <Field label="Base" help={surfaceHelp.base}>
                  <select
                    value={p.base?.kind ?? "none"}
                    onChange={(e) => {
                      const v = e.currentTarget.value;
                      update(({ base, ...s }) =>
                        v === "none"
                          ? s
                          : {
                              ...s,
                              base: {
                                ...(base ?? defaultSurfaceBase),
                                kind: v as "disk" | "ring",
                              },
                            },
                      );
                    }}
                  >
                    <option value="none">None</option>
                    <option value="disk">A disk under each contact</option>
                    <option value="ring">A ring under a rim</option>
                  </select>
                </Field>
                {p.base && (
                  <>
                    {paired([
                      baseField("thickness", surfaceHelp.baseThickness),
                      baseField("sink", surfaceHelp.sink),
                      baseField("margin", surfaceHelp.margin),
                    ])}
                    {ribbon && (
                      <CheckSetting
                        label="Widen it until the piece stands"
                        topic="widening the base"
                        help={ribbonHelp.holds}
                        checked={!!p.ribbon?.holds}
                        onChange={(holds) =>
                          update((s) => withRibbon(s, ribbon, { holds }))
                        }
                      />
                    )}
                  </>
                )}
                {s?.ribbon && (
                  <RibbonAdvice
                    report={s.ribbon}
                    kinds={["base"]}
                    based={!!p.base}
                    stale={!current || running}
                    onRemedy={(m) => void mend(m)}
                  />
                )}
                <Field label="Printer" help={surfaceHelp.printer}>
                  <select
                    value={printer < 0 ? "link" : String(printer)}
                    onChange={(e) => {
                      const d = defaultProfiles[Number(e.currentTarget.value)];
                      if (d)
                        update((s) => ({
                          ...s,
                          profile: withPrinter(s.profile, d),
                        }));
                    }}
                  >
                    {defaultProfiles.map((d, i) => (
                      <option key={d.id} value={i}>
                        {printerName(d.name)}
                      </option>
                    ))}
                    {printer < 0 && (
                      <option value="link">
                        {printerName(p.profile.name) || "From the link"}
                      </option>
                    )}
                  </select>
                </Field>
                <p className="note">
                  Bed {readout(p.profile.envelope[0])} ×{" "}
                  {readout(p.profile.envelope[1])} ×{" "}
                  {readout(p.profile.envelope[2])} mm
                  {profileEdited(p.profile)
                    ? defaultProfile(p.profile.id)
                      ? "; values edited."
                      : "; values from the link."
                    : "."}
                </p>
                <details className="paths-profile">
                  <summary>Minimums the checks use</summary>
                  {paired(minimums.map(profileField))}
                  {paired(finest.map(profileField))}
                  <p className="note">
                    The wall needs the larger of the minimum wall and the finest
                    wall; a gap, the larger of the minimum gap and the finest
                    gap.
                  </p>
                </details>
                <details className="paths-profile">
                  <summary>Printer bed</summary>
                  {paired(([0, 1, 2] as const).map(bedField))}
                </details>
                <div className="animation-buttons">
                  <button
                    type="button"
                    disabled={running || blocked}
                    onClick={() => void prepare()}
                  >
                    {current ? "Prepare again" : "Prepare solid"}
                  </button>
                  <button type="button" disabled={!running} onClick={cancel}>
                    Cancel
                  </button>
                </div>
                <button
                  type="button"
                  className="paths-save"
                  disabled={!current || running}
                  onClick={save}
                >
                  {s && current && !s.validated
                    ? "Save 3MF (not validated) ↓"
                    : "Save 3MF ↓"}
                </button>
                <p className="note" role="status">
                  {status}
                  {prepared && !current && !running
                    ? " Settings changed: prepare again before saving."
                    : ""}
                </p>
                {shown && !claimed && <StudyError message={shown.message} />}
                <p className="note">
                  {p.base
                    ? "The file is the solid drawn and its bases, each a part of one object; the slicer joins them. Supports are the slicer's."
                    : "The file is the solid drawn, with its settings, standing as drawn; supports are the slicer's."}
                </p>
              </section>
              {s && prepared && (
                <Report solid={s} prepared={prepared} stale={!current} />
              )}
            </aside>
            <section className="workspace-stage" aria-label="The solid">
              <div className="workspace-figure">
                <div
                  ref={viewRef}
                  className="garden-view workspace-view paths-view"
                  aria-busy={running}
                >
                  <div className="paths-frame">
                    <canvas
                      ref={canvas}
                      className="paths-canvas"
                      role="img"
                      data-stale={(!!s && !current) || undefined}
                      data-triangles={s?.stats.triangles}
                      aria-label={
                        !s
                          ? "The solid, not yet prepared"
                          : current
                            ? "The prepared solid"
                            : "The solid last prepared, before the settings changed"
                      }
                      tabIndex={0}
                      style={{ touchAction: "none" }}
                      onPointerDown={(e) => {
                        pointers.current.set(e.pointerId, {
                          x: e.clientX,
                          y: e.clientY,
                        });
                        e.currentTarget.setPointerCapture(e.pointerId);
                        if (pointers.current.size === 2)
                          pinch.current = spread();
                      }}
                      onPointerMove={(e) => {
                        const was = pointers.current.get(e.pointerId);
                        if (!was) return;
                        const now = { x: e.clientX, y: e.clientY };
                        pointers.current.set(e.pointerId, now);
                        if (pointers.current.size === 2) {
                          const d = spread();
                          if (pinch.current > 0) zoomBy(d / pinch.current);
                          pinch.current = d;
                          return;
                        }
                        setTurn((t) => ({
                          ...t,
                          yaw: t.yaw - (now.x - was.x) * 0.01,
                          pitch: Math.max(
                            -1.55,
                            Math.min(1.55, t.pitch + (now.y - was.y) * 0.01),
                          ),
                        }));
                      }}
                      onPointerUp={(e) => {
                        pointers.current.delete(e.pointerId);
                        pinch.current = 0;
                      }}
                      onPointerCancel={(e) => {
                        pointers.current.delete(e.pointerId);
                        pinch.current = 0;
                      }}
                      onWheel={(e) => zoomBy(Math.exp(-e.deltaY * 0.0015))}
                      onKeyDown={(e) => {
                        const step = 0.1;
                        const map: Record<string, Partial<Turn>> = {
                          ArrowLeft: { yaw: turn.yaw + step },
                          ArrowRight: { yaw: turn.yaw - step },
                          ArrowUp: { pitch: Math.min(1.55, turn.pitch + step) },
                          ArrowDown: {
                            pitch: Math.max(-1.55, turn.pitch - step),
                          },
                          Home: opens,
                        };
                        if (map[e.key]) {
                          e.preventDefault();
                          setTurn((t) => ({ ...t, ...map[e.key] }));
                        } else if (e.key === "+" || e.key === "=") {
                          e.preventDefault();
                          zoomBy(1.2);
                        } else if (e.key === "-") {
                          e.preventDefault();
                          zoomBy(1 / 1.2);
                        }
                      }}
                    />
                    <svg
                      className="paths-marks"
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                      aria-hidden="true"
                    >
                      {marks.map((m, i) => (
                        <circle
                          key={i}
                          cx={m.x}
                          cy={m.y}
                          r={1.4}
                          className={`paths-mark ${m.kind}`}
                          style={{
                            stroke:
                              ribbon || m.kind === "offset"
                                ? palette.probe
                                : palette.incident,
                          }}
                          vectorEffect="non-scaling-stroke"
                        />
                      ))}
                    </svg>
                    {(!s || viewError) && (
                      <p className="garden-placeholder">
                        {viewError ??
                          (running
                            ? "Preparing the solid…"
                            : "Choose the settings, then prepare the solid.")}
                      </p>
                    )}
                  </div>
                </div>
                <div className="workspace-notes">
                  <div className="workspace-view-row">
                    {s && (
                      <ul className="paths-legend" aria-label="Pieces">
                        <li>
                          <span
                            className="paths-swatch"
                            style={{ background: inks[0] }}
                          />
                          {s.mesh.components - Math.max(0, s.voids) > 1
                            ? "Separate pieces, in alternating inks"
                            : ribbon
                              ? "The strip"
                              : "The solid"}
                        </li>
                        {s.ribbon && (
                          <>
                            <li>
                              <span
                                className="paths-swatch"
                                style={{ background: inks[2] }}
                              />
                              Its edge
                            </li>
                            <li>
                              <span
                                className="paths-swatch"
                                style={{ background: inks[1] }}
                              />
                              The edge followed so far
                            </li>
                          </>
                        )}
                        {s.voids > 0 && (
                          <li>
                            <span
                              className="paths-swatch"
                              style={{ background: inks[1] }}
                            />
                            {s.voids > 1
                              ? "The sealed voids' walls, inside"
                              : "The sealed void's wall, inside"}
                          </li>
                        )}
                        {s.bases.length > 0 && (
                          <li>
                            <span
                              className="paths-swatch"
                              style={{ background: palette.incident }}
                            />
                            {s.bases.length > 1 ? "Bases" : "Base"} · the slicer
                            joins the solid sunk into{" "}
                            {s.bases.length > 1 ? "them" : "it"}
                          </li>
                        )}
                        {s.markers.length > 0 && (
                          <li>
                            <span
                              className="paths-swatch paths-mark-swatch"
                              style={{
                                borderColor: ribbon
                                  ? palette.probe
                                  : palette.incident,
                              }}
                            />
                            Where a check fails
                          </li>
                        )}
                      </ul>
                    )}
                    <button type="button" onClick={() => setTurn(opens)}>
                      Reset view
                    </button>
                  </div>
                  {s?.ribbon && (
                    <FollowEdge
                      report={s.ribbon}
                      progress={followed}
                      onProgress={setFollowed}
                    />
                  )}
                </div>
              </div>
            </section>
          </div>
        </FieldErrorContext.Provider>
      </ScalarStatus.Provider>
    </dialog>
  );
}

function Report({
  solid: s,
  prepared,
  stale,
}: {
  solid: SurfaceSolid;
  prepared: Prepared;
  stale: boolean;
}) {
  const failing = s.checks.filter((c) => c.required && c.status !== "pass");
  const verdict = s.validated
    ? "Validated: every required check passes."
    : `Not validated: ${failing.map((c) => c.label.toLowerCase()).join(", ")}.`;
  const d = s.dimensions;
  const src = s.source;
  const shape = s.ribbon
    ? ribbonShape(s.ribbon)
    : src.kind === "patch"
      ? `${src.closed ? "A closed patch" : "An open patch"}${
          src.seams.length ? `, its ${src.seams.join(" and ")} seam welded` : ""
        }${src.poles ? `, ${plural(src.poles, "pole")}` : ""}`
      : `A level set of ${plural(src.components.length, "piece")}${
          src.components.length
            ? ` (genus ${src.components.map((c) => c.genus).join(", ")})`
            : ""
        }`;
  const bases = s.bases.map((b) =>
    b.kind === "ring"
      ? `a ring ${readout(2 * b.inner, 3)}–${readout(2 * b.outer, 3)} mm across`
      : `a disk ${readout(2 * b.outer, 3)} mm across`,
  );
  return (
    <section
      className="paths-evidence"
      aria-label="Solid report"
      data-stale={stale || undefined}
    >
      <p className={`paths-verdict ${s.validated ? "ok" : "not"}`}>
        {verdict}
        {stale ? " Settings changed since: prepare again." : ""}
      </p>
      <p className="note surfaces-facts">
        {readout(d[0], 4)} × {readout(d[1], 4)} × {readout(d[2], 4)} mm
        {s.treatment === "shell"
          ? `, a ${readout(s.band[1] - s.band[0], 3)} mm wall`
          : ", filled"}
        {s.voids > 0 ? ` with ${plural(s.voids, "sealed void")}` : ""}. {shape}
        {s.ribbon ? " Printed at" : ", at"} {readout(s.scale, 4)} mm per unit of
        the study.{" "}
        {s.orientation.kind === "auto"
          ? `Turned to the least overhang: ${percent(s.orientation.share)} of its surface overhangs.`
          : `As the study stands: ${percent(s.orientation.share)} of its surface overhangs.`}{" "}
        {bases.length
          ? `On ${plural(bases.length, "base")}: ${bases.join(", ")}.`
          : ""}
      </p>
      {(
        [
          [
            "The solid",
            s.checks.filter((c) => c.required && solidChecks.has(c.id)),
          ],
          [
            "Against the printer",
            s.checks.filter((c) => c.required && !solidChecks.has(c.id)),
          ],
          ["Notes", s.checks.filter((c) => !c.required)],
        ] as const
      ).map(
        ([title, checks]) =>
          checks.length > 0 && (
            <div key={title}>
              <h4 className="paths-group">{title}</h4>
              <ul className="paths-checks" aria-label={title}>
                {checks.map((c) => (
                  <li key={c.id} data-status={c.status}>
                    <span className="paths-status">{statusText[c.status]}</span>
                    <span className="paths-check">
                      <strong>{c.label}</strong>: {c.detail}{" "}
                      <span className="paths-evidence-kind">
                        · {c.evidence}
                      </span>
                      {c.hint && c.status !== "pass" && (
                        <span className="paths-hint">{c.hint}</span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ),
      )}
      <details className="paths-work">
        <summary>Construction and work</summary>
        <p className="note paths-stats">
          {src.kind === "patch"
            ? `A print grid of ${count(src.grid[0])} × ${count(src.grid[1])} samples, within ${readout(src.chordError, 3)} mm of the surface; `
            : ""}
          {count(s.stats.triangles)} triangles, {count(s.stats.samples)}{" "}
          samples, {count(s.stats.evaluations)} evaluations,{" "}
          {count(s.stats.pairTests)} triangle pairs and{" "}
          {count(s.stats.rayTests)} ray tests. Prepared in{" "}
          {readout(prepared.wall / 1000, 3)} s
          {prepared.worker !== undefined
            ? ` (${readout(prepared.worker / 1000, 3)} s in the worker)`
            : ""}
          ; the file is {mebibytes(s.stats.packageBytes)}
          {s.stats.memory
            ? `, and the worker's memory reached ${mebibytes(s.stats.memory)}`
            : ""}
          .
        </p>
      </details>
    </section>
  );
}
