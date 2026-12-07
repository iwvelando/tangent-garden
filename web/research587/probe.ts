// #587 research only (nothing from this branch merges). With ?r587=… in the
// page's address, exports record per-frame stage times, buffer accounting
// and, when asked, a hash of every painted frame, and hand their file to
// the bench instead of downloading it. Without the parameter every hook
// here is inert, and the app behaves as on main.
//
// Variants, comma-separated in ?r587=: "loom-direct" passes the paired
// markup straight to the encoder's image decode; "julia-reuse" computes
// every movie frame into one export-owned set of fields and one image.

export type FrameRecord = {
  // Waiting for the frame's view: its numerical work, less what overlapped
  // the previous frame's drawing.
  wait: number;
  // Preparing the frame: SVG markup (and any DOM round trip), or the
  // palette's pixels for a raster frame.
  draw: number;
  // Decoding the markup and drawing it, or putting the pixels, on the
  // encoder's canvas.
  paint: number;
  // Handing the canvas to the encoder.
  encode: number;
  // The markup's length in UTF-16 units, for an SVG frame.
  markup?: number;
  // Bytes this frame allocated for its fields and pixels (raster frames).
  allocated?: number;
  // Bytes of the workers' step replies this frame received.
  replies?: number;
  hash?: string;
  // Chromium's JS heap after the frame, where the browser offers it.
  heap?: number;
};

export type ExportRecord = {
  variants: string[];
  width: number;
  height: number;
  frames: FrameRecord[];
  started: number;
  finished?: number;
  outcome?: "done" | "aborted" | "error";
  error?: string;
  file?: Blob;
  heapStart?: number;
  heapPeak?: number;
};

export type FamilyRecord = {
  started: number;
  finished?: number;
  estimate: object;
  overEstimate?: string;
  // kept: false when the retained-geometry guard refused the member.
  members: { ms: number; numbers: number; kept: boolean }[];
};

type Research = {
  variants: Set<string>;
  // The latest finite engraving, from planar-family.ts.
  family?: FamilyRecord;
  hashing: boolean;
  exports: ExportRecord[];
  current?: ExportRecord;
  // Set by the frame's own code for the stage the encoder cannot see, and
  // which of the encoder's stages that time was spent within.
  pending: Partial<FrameRecord>;
  within?: "wait" | "paint";
};

const parameter =
  typeof location === "undefined"
    ? null
    : new URLSearchParams(location.search).get("r587");

export const research: Research | undefined =
  parameter === null
    ? undefined
    : {
        variants: new Set(parameter.split(",").filter(Boolean)),
        hashing: false,
        exports: [],
        pending: {},
      };

if (research) (globalThis as unknown as { __r587: Research }).__r587 = research;

export const variant = (name: string) => !!research?.variants.has(name);

const heap = () =>
  (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory
    ?.usedJSHeapSize;

export function begin(width: number, height: number) {
  if (!research) return undefined;
  const record: ExportRecord = {
    variants: [...research.variants],
    width,
    height,
    frames: [],
    started: performance.now(),
    heapStart: heap(),
    heapPeak: heap(),
  };
  research.exports.push(record);
  research.current = record;
  research.pending = {};
  return record;
}

export function note(
  stage: Partial<FrameRecord>,
  within: "wait" | "paint" = "paint",
) {
  if (!research) return;
  research.within = within;
  const p = research.pending;
  for (const [k, v] of Object.entries(stage) as [keyof FrameRecord, number][])
    (p as Record<string, number>)[k] =
      ((p as Record<string, number>)[k] ?? 0) + v;
}

export function frame(
  record: ExportRecord | undefined,
  times: Omit<FrameRecord, "draw"> & { draw?: number },
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
) {
  if (!record || !research) return;
  const pending = research.pending;
  const within = research.within;
  research.pending = {};
  research.within = undefined;
  // The frame's own preparation, taken out of the stage that contained it.
  const drawn = pending.draw ?? 0;
  if (within === "paint") times = { ...times, paint: times.paint - drawn };
  if (within === "wait") times = { ...times, wait: times.wait - drawn };
  const h = heap();
  if (h !== undefined) record.heapPeak = Math.max(record.heapPeak ?? 0, h);
  record.frames.push({
    ...pending,
    ...times,
    draw: (times.draw ?? 0) + drawn,
    ...(h !== undefined && { heap: h }),
    ...(research.hashing && { hash: hashCanvas(canvas, context) }),
  });
}

export function end(
  record: ExportRecord | undefined,
  outcome: ExportRecord["outcome"],
  error?: unknown,
) {
  if (!record) return;
  record.finished = performance.now();
  record.outcome = outcome;
  if (error !== undefined)
    record.error = error instanceof Error ? error.message : String(error);
}

// The file an export saves, kept for the bench rather than downloaded.
export function keep(blob: Blob) {
  if (!research?.current) return false;
  research.current.file = blob;
  return true;
}

// FNV-1a over a copy of the canvas's RGBA bytes: equal frames give equal
// hashes. The export's own canvas is never read back: reading it moves
// Chrome's canvas off the GPU mid-export, which changes the encoder's
// stream description and fails the MP4 (export-sinks.ts).
let copy: { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D };
function hashCanvas(
  canvas: HTMLCanvasElement,
  _context: CanvasRenderingContext2D,
) {
  if (!copy) {
    const c = document.createElement("canvas");
    copy = {
      canvas: c,
      context: c.getContext("2d", { willReadFrequently: true })!,
    };
  }
  if (copy.canvas.width !== canvas.width) copy.canvas.width = canvas.width;
  if (copy.canvas.height !== canvas.height) copy.canvas.height = canvas.height;
  copy.context.drawImage(canvas, 0, 0);
  // In strips of rows, so a phone never holds a whole frame's copy.
  let h = 0x811c9dc5;
  for (let y = 0; y < canvas.height; y += 128) {
    const rows = Math.min(128, canvas.height - y);
    const data = copy.context.getImageData(0, y, canvas.width, rows).data;
    const words = new Uint32Array(
      data.buffer,
      data.byteOffset,
      data.length / 4,
    );
    for (let i = 0; i < words.length; i++)
      h = Math.imul(h ^ words[i], 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}
