import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  canvasFits,
  defaultStill,
  drawingPage,
  pngFile,
  saveFile,
  StillLimit,
  stillFits,
  stillScales,
  stillSize,
  svgFile,
  type Fits,
  type Still,
} from "./export-image";
import { useQuietFocus } from "./quiet-focus";

// A PNG rasterized from vectors needs only a canvas of its size.
const rasterFits: Fits = (size) => canvasFits(size);

type Props = {
  disabled: boolean;
  // A change discards pending built-in image encodings and their errors.
  revision?: unknown;
  kind: string;
  onSave?: (format: string, still: Still) => Promise<void>;
  // The drawing's own page, which every size is a multiple of.
  base?: { width: number; height: number };
  // What the size applies to: the PNG alone where the other formats are
  // vectors, or every format of a page drawn by WebGL.
  sizeLabel?: string;
  // Whether this device can draw a size, asked when the menu opens; kept
  // the same between renders.
  fits?: Fits;
  svgLabel?: string;
  // Further formats a notebook saves itself, listed after SVG.
  extraItems?: { format: string; label: string }[];
  // A drawing made of pixels offers PNGs alone, one per item (as each plane
  // of an escape-time study), each labeled with the chosen size.
  pngItems?: { format: string; label: string }[];
  // Whether the background may be left out; a drawing whose every pixel is
  // colored has no background to leave out.
  transparency?: boolean;
  menuId?: string;
};

export function ExportImageMenu({
  disabled,
  revision,
  kind,
  onSave,
  svgLabel = kind === "attractor"
    ? "SVG · vectors, density as an embedded PNG"
    : "SVG · vector, scalable",
  extraItems = [],
  pngItems,
  transparency = true,
  menuId = "export-image-menu",
  base = drawingPage,
  sizeLabel = "PNG size",
  fits = rasterFits,
}: Props) {
  const [open, setOpen] = useState(false);
  const generation = useRef(0);
  useLayoutEffect(() => {
    generation.current++;
    return () => {
      generation.current++;
    };
  }, [revision]);
  // Settings, kept between exports. The menu stays open while they change.
  const [chosenStill, setStill] = useState<Still>(defaultStill);
  const chosen = transparency
    ? chosenStill
    : { ...chosenStill, transparent: false };
  // Only sizes this device can draw are offered. A chosen size that does
  // not fit is kept, and the largest that does is used meanwhile.
  const scales = useMemo(
    () => (open ? stillFits(fits, base, chosen.transparent) : stillScales),
    [open, fits, base.width, base.height, chosen.transparent],
  );
  const still = {
    ...chosen,
    scale: Math.min(chosen.scale, scales.at(-1)!),
  };
  const png = stillSize(still, base);
  const [error, setError] = useState("");
  // Keep the right-edge anchor where it fits, and clamp wider popups to the
  // viewport when a compact header leaves too little room on either side.
  const [offset, setOffset] = useState(0);
  const popup = useRef<HTMLElement | null>(null);
  const setPopup = (element: HTMLElement | null) => {
    popup.current = element;
  };
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const { quiet, ring, ...via } = useQuietFocus(wrap);
  useLayoutEffect(() => {
    if (!open && !error) return setOffset(0);
    const position = () => {
      if (!popup.current || !wrap.current) return;
      const width = popup.current.getBoundingClientRect().width;
      const left = wrap.current.getBoundingClientRect().right - width;
      setOffset(
        Math.max(
          0,
          Math.min(left, document.documentElement.clientWidth - width),
        ) - left,
      );
    };
    position();
    window.addEventListener("resize", position);
    return () => window.removeEventListener("resize", position);
  }, [open, error]);
  useEffect(() => {
    if (!open) return;
    quiet();
    popup.current?.querySelector("button")?.focus();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  function close() {
    setOpen(false);
    quiet();
    button.current?.focus();
  }
  function keys(e: KeyboardEvent) {
    const list = [...e.currentTarget.querySelectorAll("button")];
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const move = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: -1 }[e.key];
    if (move !== undefined) {
      e.preventDefault();
      list.at(move % list.length)?.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Tab") setOpen(false);
  }
  async function save(format: string) {
    const token = generation.current;
    close();
    setError("");
    if (onSave) {
      try {
        await onSave(format, still);
      } catch (error) {
        setError(
          error instanceof Error ? error.message : "Image export failed.",
        );
      }
      return;
    }
    const svg = document.getElementById("artwork");
    if (!(svg instanceof SVGSVGElement)) return;
    try {
      const blob =
        format === "svg"
          ? svgFile(svg, still.transparent)
          : await pngFile(svg, png.width, png.height, still.transparent);
      if (token !== generation.current) return;
      saveFile(blob, `tangent-garden-${kind}.${format}`);
    } catch (error) {
      if (token !== generation.current) return;
      setError(
        error instanceof StillLimit
          ? error.message
          : "This browser couldn't save the PNG image. SVG export may still work.",
      );
    }
  }
  return (
    <div
      className="export-menu"
      ref={wrap}
      {...via}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) ring();
      }}
    >
      <button
        ref={button}
        className="export"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => {
          setError("");
          setOpen(!open);
        }}
      >
        Export image <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div
          ref={setPopup}
          className="export-image-options"
          style={{ transform: `translateX(${offset}px)` }}
          id={menuId}
          role="menu"
          aria-label="Export image"
          onKeyDown={keys}
        >
          {pngItems?.map((item) => (
            <button
              key={item.format}
              role="menuitem"
              tabIndex={-1}
              onClick={() => void save(item.format)}
            >
              {item.label} · {png.width} × {png.height}
            </button>
          ))}
          {!pngItems && (
            <>
              <button
                role="menuitem"
                tabIndex={-1}
                onClick={() => void save("png")}
              >
                PNG image · {png.width} × {png.height}
                {still.transparent ? ", transparent" : ""}
              </button>
              <button
                role="menuitem"
                tabIndex={-1}
                onClick={() => void save("svg")}
              >
                {svgLabel}
              </button>
            </>
          )}
          {extraItems.map((extra) => (
            <button
              key={extra.format}
              role="menuitem"
              tabIndex={-1}
              onClick={() => void save(extra.format)}
            >
              {extra.label}
            </button>
          ))}
          <div role="separator" />
          <div role="group" aria-label={sizeLabel}>
            <div className="export-menu-heading" aria-hidden="true">
              {sizeLabel}
            </div>
            {scales.map((scale) => {
              const size = stillSize({ ...still, scale }, base);
              return (
                <button
                  key={scale}
                  role="menuitemradio"
                  aria-checked={still.scale === scale}
                  tabIndex={-1}
                  onClick={() => setStill((s) => ({ ...s, scale }))}
                >
                  {size.width} × {size.height}
                </button>
              );
            })}
          </div>
          {transparency && (
            <>
              <div role="separator" />
              <button
                role="menuitemcheckbox"
                aria-checked={still.transparent}
                tabIndex={-1}
                onClick={() =>
                  setStill((s) => ({ ...s, transparent: !s.transparent }))
                }
              >
                Transparent background
              </button>
            </>
          )}
        </div>
      )}
      {error && (
        <p
          ref={setPopup}
          className="export-menu-error"
          style={{ transform: `translateX(${offset}px)` }}
          role="alert"
        >
          {error}
        </p>
      )}
    </div>
  );
}
